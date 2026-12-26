/* sidecar/providers/anthropic.js - native Anthropic Messages API adapter.
   Converts the harness's OpenAI-style chat/tool transcript into Anthropic's
   messages wire, then normalizes Anthropic SSE back to HarnessEvent. */
'use strict';
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./provider.js'), require('./errorClass.js'), require('./prices.js'), require('./toolschema.js'), require('./cache-ttl.js'), require('./effort-clamp.js'));
  else { root.SK = root.SK || {}; root.SK.providers = root.SK.providers || {}; root.SK.providers.anthropic = factory(root.SK.providers.provider, root.SK.providers.errorClass, root.SK.providers.prices, root.SK.providers.toolschema, root.SK.providers.cacheTtl, root.SK.providers.effortClamp); }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (provider, errorClass, prices, toolschema, cacheTtl, effortClamp) {
  'use strict';
  // every request body goes out through the one serializer that never sends half an emoji (wire-json.js)
  const wireJson = (typeof require === 'function') ? require('./wire-json.js').wireJson : (v) => JSON.stringify(v);

  const normalizeFinish = provider.normalizeFinish;
  const { note: failNote } = (typeof require === 'function') ? require('../failopen.js') : { note: function (tag, e) { console.warn('[failopen] ' + tag + ':', (e && e.message) || e); } };
  const classifyApiError = errorClass.classifyApiError;
  const timeouts = provider.timeouts;
  const isAbort = provider.runtime.isAbort;
  const delay = provider.runtime.abortableDelay;
  const DEFAULT_BASE = 'https://api.anthropic.com/v1';
  const ANTHROPIC_VERSION = '2023-06-01';
  const RETRY_DELAYS = [400, 1200];
  const REWARM_MIN_MS = 5 * 60 * 1000;
  const FALLBACK_MAX_TOKENS = 32000;   // Anthropic requires max_tokens; when the model's real ceiling is unknown, cap here
                                       // (well above the old 4096 so long deliverables aren't silently truncated) — decided 2026-07-04.
  // resolve the env override once, tolerant of a garbage value (a typo must never wedge generation).
  const ENV_MAX_TOKENS = (function () {
    try {
      const raw = (typeof process !== 'undefined' && process.env) ? process.env.SKYNET_ANTHROPIC_MAX_TOKENS : '';
      const n = Number(String(raw == null ? '' : raw).trim());
      return (Number.isFinite(n) && n > 0) ? Math.floor(n) : 0;
    } catch (_) { return 0; }
  })();
  // Prompt caching is ON by default (see the breakpoint() note below for why it pays). This is the kill
  // switch: it changes what Anthropic BILLS, so there has to be a way to turn it off without a code change.
  const CACHE_OFF = (function () {
    try {
      const raw = (typeof process !== 'undefined' && process.env) ? process.env.SKYNET_ANTHROPIC_CACHE : '';
      return String(raw == null ? '' : raw).trim() === '0';
    } catch (_) { return false; }
  })();
  /* CACHE TTL (2026-07-31, Hermes-parity pass; one resolver since W1.13). Default stays the 5-minute tier. The tier each
     anchor asks for comes from cache-ttl.js, the one reader of SKYNET_ANTHROPIC_CACHE_TTL: '1h' puts every anchor on
     the 1-hour tier, 'mixed' only the stable ones (tools, system, the end of history; see buildBody). A 1h write bills
     2.0x (vs 1.25x), so its break-even moves from two requests to three — the right trade only for human-paced COMMS
     gaps, which is why it is an operator opt-in, not the default. The usage the API reports splits each write by tier
     (normalizeUsage), and cost.js prices each tier at its own rate. */
  // TOOL ANCHOR kill switch (see buildBody): STARNET_ANTHROPIC_TOOL_ANCHOR=0 restores the system-only anchor layout.
  // Read per call, so flipping it takes effect on the next request without a restart.
  function toolAnchorOn() {
    const env = (typeof process !== 'undefined' && process.env) ? process.env : {};
    const raw = env.STARNET_ANTHROPIC_TOOL_ANCHOR != null ? env.STARNET_ANTHROPIC_TOOL_ANCHOR : env.SKYNET_ANTHROPIC_TOOL_ANCHOR;
    return String(raw == null ? '' : raw).trim() !== '0';
  }
  // the block kinds Anthropic documents as legal carriers of cache_control (plus schema-less tool defs)
  const CACHEABLE_BLOCK = { text: 1, image: 1, tool_use: 1, tool_result: 1, document: 1 };

  /* THINKING + EFFORT (2026-07-27). Claude's headline capability, previously unreachable through this adapter:
     reasoningEfforts() returned ['none'] and buildBody emitted no thinking parameter at all, so a Commander on
     their own Anthropic key ran a NON-THINKING Claude while the SAME model reached through OpenRouter got
     `reasoning:{effort}`. Two wire contracts exist and the model decides which:

       MODERN (Claude 4.6 and everything after)  ->  thinking:{type:'adaptive'} + output_config:{effort}
       LEGACY (Claude 3.x / 4.0 / 4.1 / 4.5)     ->  thinking:{type:'enabled', budget_tokens:N}

     UNKNOWN CLAUDE MODELS DEFAULT TO MODERN, with an explicit LEGACY list — the same "default to newest" shape
     resolveMaxTokens already uses. An allowlist of modern versions goes stale the moment Anthropic ships a name
     carrying no recognizable version number, and that failure is SILENT: a new flagship quietly routed down the
     deprecated budget path, which now answers 400 on every model past 4.6.

     A NON-Claude model reached through an Anthropic-compatible baseUrl gets NOTHING. Those endpoints are third
     party and a thinking parameter they never implemented is a hard 400, not a degrade (provider-compat law). */
  /* THE LADDER AND THE CLAMP live in effort-clamp.js (cost audit W3.8): the Claude sign-in route (claude-cli.js) asks the same
     resolver which levels a model takes, so the two routes to one model cannot disagree. Imported, not copied. */
  const { LEGACY_CLAUDE, modelKey, hasAny, isClaude, normalizeEffort, effortsFor, clampEffort } = effortClamp;
  // Legacy manual-thinking budgets. Each must land BELOW max_tokens (the wire rejects budget >= max_tokens)
  // and at or above Anthropic's 1024 floor; applyThinking clamps both ends against the resolved ceiling.
  const LEGACY_BUDGET = { minimal: 1024, low: 4000, medium: 8000, high: 16000, xhigh: 32000, max: 32000 };
  const LEGACY_MIN_BUDGET = 1024;
  /* SONNET 5.5 OFF (#73). `{type:'disabled'}` is a 400 on Sonnet 5.5 ("send {type:'between_tools'} instead"); its OFF
     switch is `{type:'between_tools'}` — NO other field inside `thinking` (no display/budget_tokens/block_binding),
     accepted only at effort `high` or below, so it rides with no effort at all (the server default, high, is
     accepted). Sonnet 5 / Opus 5 still take `disabled` and keep it. */
  const BETWEEN_TOOLS_CLAUDE = ['claude-sonnet-5-5', 'claude-sonnet-5.5'];
  /* PRESERVED THINKING (#73). On these models a thinking block's signature records the conversation prefix that
     produced it (top-level system, the tool set, every earlier message). If that prefix changes between requests —
     a tool.search reveal growing `tools`, a stale screenshot swapped for a placeholder, a compaction fold — replaying
     the block is a hard 400 ("bound to a different conversation") for accounts created on/after 2026-08-31. The
     opt-in recovery is the `thinking-binding-controls-2026-08-01` beta plus
     `thinking.block_binding.prefix_mismatch_behavior:'drop_block'`: the API then drops the mismatched block (and every
     later one) for that request only and reports it in `input_transformations`. It is valid only alongside
     adaptive/enabled thinking, and sending it WITHOUT the beta header is itself a 400 — so the two always travel
     together. Conservative list: the models the docs name as enforcing (Mythos 5.1 accepts it without enforcing).
     Anything else that still answers "bound to a different conversation" is caught by the strip-and-retry rescue in
     wireStream, so an unlisted future model degrades to one extra request, never a dead run.
     Haiku 5.5 runs the same check (claude-api skill, model-migration "Migrating to Claude Haiku 5.5"); its OFF is a
     plain `disabled`, which never carries block_binding (applyThinking returns before adding it). */
  const BINDING_CLAUDE = [
    'claude-fable-5-1', 'claude-fable-5.1', 'claude-mythos-5-1', 'claude-mythos-5.1',
    'claude-fable-5-2', 'claude-fable-5.2', 'claude-mythos-5-2', 'claude-mythos-5.2',
    'claude-opus-5-5', 'claude-opus-5.5', 'claude-sonnet-5-5', 'claude-sonnet-5.5',
    'claude-haiku-5-5', 'claude-haiku-5.5'
  ];
  const BINDING_BETA = 'thinking-binding-controls-2026-08-01';
  /* NATIVE DEFERRAL (W2.4; the loop sends req.nativeDefer only while the host's STARNET_NATIVE_DEFER is on, which is not
     the default). On the old path a reveal pushes the revealed definition into `tools`. Tools render before system, so
     that one push re-writes the prompt so far (about +29k tokens at a 25k prompt) and unbinds every earlier thinking
     block. The API has its own form for a tool that is granted but not loaded. As documented (read 2026-11-14):
       · tool-search-tool, "Custom tool search implementation": every deferred definition is sent in `tools` with
         defer_loading: true ("You still send every tool's full definition ... on every request"; it is declared, not in
         the model's context), and a client tool loads one by returning "a standard tool_result with tool_reference
         blocks in the content array" ({ type:'tool_reference', tool_name }). No beta header. At least one tool must stay
         undeferred; "A tool with defer_loading: true can't also carry cache_control: the API returns a 400".
       · api/messages/create: tool_result.content is an array of text | image | search_result | document |
         tool_reference blocks, so a reference rides beside the result's own text.
       · tool-use-with-prompt-caching: "Deferred tools are not included in the system-prompt prefix ... the definition is
         appended inline as a tool_reference block in the conversation history. The prefix is untouched."
     So, for a model on the list below, on the Anthropic API itself: `tools` is the run's core tools and then EVERY tool
     the run holds deferred, flagged, byte-identical on every request; the cache anchor stays on the last core tool; and
     a reveal is a reference on the tool result that made it (every reveal comes from one: loop.js control.revealTools).
     A revealed tool whose result has left the request (a fold) is declared without the flag, as the old path declares
     it. Everything else is the old path: any other model, any other host, a request with no deferred tool, and any
     model whose request this process has seen answered 400 in these fields' name (deferRefused; wireStream re-sends
     once the old way). One resolver decides it for buildBody and for the loop: deferPlan.
     THE LIST is the tool search page's Model compatibility table ("Claude Opus 4.1 and earlier models don't support the
     tool search tool"), in both spellings like the lists above; a family the table lists whole (Fable, Mythos, Opus 5.x,
     Sonnet 5.x) is matched by its family name. An allowlist on purpose: a model missing from it costs only the old
     path, and a model outside these families is never sent a field its endpoint may not take. */
  const NATIVE_DEFER_CLAUDE = [
    'claude-fable', 'claude-mythos', 'claude-opus-5', 'claude-sonnet-5', 'claude-haiku-5-5', 'claude-haiku-5.5',
    'claude-opus-4-8', 'claude-opus-4.8', 'claude-opus-4-7', 'claude-opus-4.7', 'claude-opus-4-6', 'claude-opus-4.6',
    'claude-opus-4-5', 'claude-opus-4.5', 'claude-sonnet-4-6', 'claude-sonnet-4.6', 'claude-sonnet-4-5', 'claude-sonnet-4.5',
    'claude-haiku-4-5', 'claude-haiku-4.5'
  ];
  const ANTHROPIC_API = /^https:\/\/api\.anthropic\.com(\/|$)/i;
  // endpoint + model of every request this process saw refused for these fields: never tried again until a restart
  const deferRefused = new Set();
  // The mark buildBody puts on a COPY of a revealing tool message (withToolRefs): the names that result loads. A symbol,
  // so it can never come from a stored transcript, and never reaches a wire or the journal (JSON skips it).
  const TOOL_REFS = Symbol('toolRefs');

  function bindsThinking(id) { return isClaude(id) && hasAny(id, BINDING_CLAUDE); }

  function cleanBaseUrl(value) {
    return String(value || DEFAULT_BASE).trim().replace(/\/+$/, '');
  }
  /* #190 A BASE URL WRITTEN THE SDK WAY. This adapter adds /messages and /models to a base that already ends in the API
     version (https://api.anthropic.com/v1). Anthropic's SDKs and Claude Code read ANTHROPIC_BASE_URL as the ROOT and add
     /v1/... themselves (https://api.anthropic.com, https://gateway.example/anthropic), and that variable reaches a station
     started from a Claude Code session: every request then answered HTTP 404 and no key could be saved. Both forms work:
       ends in a version (/v1)   used as written, nothing else is ever asked
       a bare host               the SDK form first (base + /v1), the base as written if that path is not there
       any other path            as written first (a gateway saved in this adapter's form), base + /v1 if that is not there
     The form that ANSWERED OK is kept for the process (rootFound), so a healthy endpoint pays nothing.
     UNTIL A FORM HAS ANSWERED, AN ANSWER THAT IS NOT THE API'S ASKS THE OTHER FORM ONCE (0.15.5 hunt), not only a 404. A
     bare host that serves the API at its ROOT (the one bare-host form v0.15.4 worked with) may answer the unknown /v1 path
     with 401, 403, 405, a 5xx or a 200 page: asking the root only after a 404 failed every run and the key check there, a
     401/403 as a rejected key. So dial() tells THE API ITSELF ANSWERED from SOMETHING IN FRONT OF IT ANSWERED:
       a 2xx carrying JSON or an event stream (apiAnswered)       the API: used, and its form kept
       a refusal in Anthropic's own error envelope, not a 404     the API: its answer is the verdict at once, the other
         (apiRefused: a refused key, a rate limit, an overload)   form is never asked, and nothing is kept
       anything else (a 404, a gateway's own refusal, a page)     not the API: the other form is asked, once
     A 404 never says the API answered: the real API answers a wrong path AND an unknown model with a 404 not_found_error.
     When neither form answers as the API, the FIRST answer stands and both URLs are named.
     FOR THE MODEL LIST, A 2xx IS THE API'S ONLY WHEN IT CARRIES A MODEL LIST (listAnswered, 0.15.5 audit). A gateway that
     serves the API at its root can answer /v1/models with a 2xx JSON of its own (a health object): taken as the API, that
     kept /v1 as the root, so the key check found no models and every run went to a path that is not there. */
  const VERSIONED_BASE = /\/v\d+[a-z0-9]*$/i;
  const BARE_HOST = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]+$/i;
  const rootFound = new Map();   // base as configured -> the root that answered
  function rootCandidates(base) {
    if (VERSIONED_BASE.test(base) || /[?#]/.test(base)) return [base];
    return BARE_HOST.test(base) ? [base + '/v1', base] : [base, base + '/v1'];
  }
  // an answer from the API itself: a 2xx carrying JSON or an event stream. A 2xx that names another type (the page a
  // gateway serves for any path) is not one; a 2xx that names no type is taken as one.
  function apiAnswered(res) {
    if (!res || !res.ok) return false;
    const type = (res.headers && typeof res.headers.get === 'function') ? String(res.headers.get('content-type') || '') : '';
    return !type || /json|event-stream/i.test(type);
  }
  // a model list: an object carrying a `data` array, what the key check reads. The body is read from a COPY, so the
  // answer the caller will read is never consumed (both readers of /models read all of it themselves). An answer that
  // cannot be copied keeps the header's word; the caller's Stop is rethrown, as in apiRefused.
  async function listAnswered(res, signal) {
    if (typeof res.clone !== 'function') return true;
    let j = null;
    try { j = await res.clone().json(); }
    catch (e) { if (isAbort(e, signal)) throw e; return false; }   // not JSON, or a body that never arrived whole
    return !!(j && typeof j === 'object' && Array.isArray(j.data));
  }
  /* THE API'S OWN REFUSAL: a non-2xx that is not a 404 and whose body is Anthropic's error envelope, { type: 'error',
     error: { type } } with one of the types its API documents. The body is read from a COPY, so the answer the caller
     will read is never consumed, and the read is bounded: in bytes (an envelope is a few hundred) and in time between
     chunks (the idle watchdog); the caller's Stop ends the response's own stream, and is rethrown. A body that cannot
     be copied, read or parsed, or that is longer than the bound, is not the API's. */
  const API_ERROR_TYPES = ['authentication_error', 'permission_error', 'invalid_request_error', 'rate_limit_error', 'overloaded_error',
    'api_error', 'request_too_large', 'billing_error', 'timeout_error'];
  const API_ERROR_PEEK_BYTES = 16 * 1024, API_ERROR_PEEK_IDLE_MS = 5000;
  async function apiRefused(res, signal, url) {
    if (!res || res.ok || Number(res.status) === 404 || typeof res.clone !== 'function') return false;
    let text = '';
    try {
      const copy = res.clone();
      if (copy.body && typeof copy.body.getReader === 'function') {
        const raw = copy.body.getReader();
        const reader = timeouts.idleGuardedReader(raw, { url, idleMs: API_ERROR_PEEK_IDLE_MS });
        const decoder = new TextDecoder();
        for (let bytes = 0; ;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          bytes += (chunk.value && chunk.value.byteLength) || 0;
          if (bytes > API_ERROR_PEEK_BYTES) {
            // too long to be the envelope. The copy is one branch of a tee: its cancel settles only once the caller has
            // read or dropped the answer itself, so it is started and never awaited.
            Promise.resolve(raw.cancel()).catch(e => failNote('providers.anthropic.root.copy_cancel', e));
            return false;
          }
          text += decoder.decode(chunk.value, { stream: true });
        }
        text += decoder.decode();
      } else if (typeof copy.text === 'function') text = await copy.text();
    } catch (e) {
      if (isAbort(e, signal)) throw e;   // the caller's Stop (or its connect ceiling) is not an answer
      return false;                      // a copy that cannot be made or read tells nothing: not the API's
    }
    let j = null;
    try { j = JSON.parse(text); } catch (_) { return false; }   // a page, or a refusal in another shape
    return !!(j && typeof j === 'object' && j.type === 'error' && j.error && API_ERROR_TYPES.indexOf(j.error.type) >= 0);
  }
  function headerBag(key, accept, betas) {
    const h = {
      'anthropic-version': ANTHROPIC_VERSION,
      'Content-Type': 'application/json',
      'Accept': accept || 'text/event-stream'
    };
    if (key) h['x-api-key'] = key;
    for (const b of (betas || [])) mergeBeta(h, b);
    return h;
  }
  // anthropic-beta is ONE comma-separated header: a second beta joins the existing value, never replaces it.
  function mergeBeta(h, name) {
    const cur = String(h['anthropic-beta'] || '').split(',').map(s => s.trim()).filter(Boolean);
    if (cur.indexOf(name) < 0) cur.push(name);
    h['anthropic-beta'] = cur.join(',');
    return h;
  }
  // The betas a built body needs on the wire — derived FROM the body so the header and the field it unlocks can
  // never drift apart (block_binding without its beta is a 400 of its own).
  function betasFor(body) {
    return (body && body.thinking && body.thinking.block_binding) ? [BINDING_BETA] : [];
  }
  function safeJson(value, fallback) {
    if (value && typeof value === 'object') return value;
    if (typeof value !== 'string') return fallback;
    try { return JSON.parse(value); } catch (_) { return fallback; }
  }
  function textFromContent(content) {
    if (content == null) return '';
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      const out = [];
      for (const p of content) {
        if (typeof p === 'string') { out.push(p); continue; }
        if (!p || typeof p !== 'object') continue;
        if (typeof p.text === 'string') out.push(p.text);
        else if (typeof p.content === 'string') out.push(p.content);
      }
      return out.join('');
    }
    return String(content);
  }
  function contentToTextBlocks(content) {
    const text = textFromContent(content);
    return text ? [{ type: 'text', text }] : [];
  }
  // USER ATTACHMENTS (COMMS): a user turn may carry image parts alongside its text — the run path expands a
  // Commander's attached photo into an {type:'image_url', image_url:{url}} block before this adapter sees it.
  // Anthropic's native vision shape is {type:'image', source:{type:'base64'|'url', …}}, so map image_url → that.
  // Only USER messages get this (assistant/tool turns never carry images); an unrecognized part degrades to its
  // text or is dropped — never throws.
  function anthImageBlock(url) {
    const s = String(url == null ? '' : url);
    const m = /^data:([^;,]*?)(;base64)?,([\s\S]*)$/.exec(s);
    if (m) {
      const media_type = (m[1] || 'image/png').toLowerCase();
      const data = m[2] ? (m[3] || '') : Buffer.from(decodeURIComponent(m[3] || ''), 'utf8').toString('base64');
      return { type: 'image', source: { type: 'base64', media_type, data } };
    }
    if (/^https?:\/\//i.test(s)) return { type: 'image', source: { type: 'url', url: s } };
    return null;
  }
  function userContentToBlocks(content) {
    if (content == null) return [];
    if (typeof content === 'string') return content ? [{ type: 'text', text: content }] : [];
    if (!Array.isArray(content)) return contentToTextBlocks(content);
    const out = [];
    for (const p of content) {
      if (typeof p === 'string') { if (p) out.push({ type: 'text', text: p }); continue; }
      if (!p || typeof p !== 'object') continue;
      if (p.type === 'text' && typeof p.text === 'string') { if (p.text) out.push({ type: 'text', text: p.text }); continue; }
      if (p.type === 'image_url') { const b = anthImageBlock(p.image_url && (p.image_url.url != null ? p.image_url.url : p.image_url)); if (b) out.push(b); continue; }
      if (p.type === 'image' && p.source) { out.push(p); continue; }   // already a native Anthropic image block
      if (typeof p.text === 'string' && p.text) out.push({ type: 'text', text: p.text });
    }
    return out;
  }
  function appendMessage(out, role, content) {
    if (!content || !content.length) return;
    const last = out[out.length - 1];
    if (last && last.role === role && Array.isArray(last.content)) {
      last.content = last.content.concat(content);
      return;
    }
    out.push({ role, content });
  }
  function extractLeadingSystem(messages) {
    const system = [];
    let i = 0;
    for (; i < (messages || []).length; i++) {
      const msg = messages[i];
      if (!msg || msg.role !== 'system' || provider.isRunContextNote(msg)) break;   // the run-context note rides the user side (provider.js)
      const text = textFromContent(msg.content).trim();
      if (text) system.push(text);
    }
    return { system: system.join('\n\n'), rest: (messages || []).slice(i) };
  }
  function assistantToolBlocks(toolCalls) {
    const blocks = [];
    if (!Array.isArray(toolCalls)) return blocks;
    for (const tc of toolCalls) {
      const fn = (tc && tc.function) || {};
      const name = String(fn.name || '').trim();
      if (!name) continue;
      blocks.push({
        type: 'tool_use',
        id: String((tc && tc.id) || fn.call_id || ('call_' + blocks.length)),
        name,
        input: safeJson(fn.arguments, {})
      });
    }
    return blocks;
  }
  // Replay-safe thinking blocks: only the two shapes the wire defines, only when they carry the field that
  // makes them verifiable. A half-captured block is worse than none (it fails validation and ends the run),
  // so anything unrecognized is dropped rather than guessed at.
  // Each entry carries the wire block plus, when the stream recorded it, WHERE in the turn it was produced (`pos`:
  // text characters and tool_use blocks that preceded it). `pos` never reaches the wire.
  function thinkingEntries(reasoning) {
    if (!Array.isArray(reasoning)) return [];
    const out = [];
    for (const b of reasoning) {
      if (!b || typeof b !== 'object') continue;
      const pos = (b.pos && typeof b.pos === 'object' && Number.isFinite(Number(b.pos.text)) && Number.isFinite(Number(b.pos.tools)))
        ? { text: Math.max(0, Number(b.pos.text)), tools: Math.max(0, Number(b.pos.tools)) } : null;
      if (b.type === 'thinking' && typeof b.signature === 'string' && b.signature) {
        out.push({ block: { type: 'thinking', thinking: String(b.thinking == null ? '' : b.thinking), signature: b.signature }, pos });
        continue;
      }
      if (b.type === 'redacted_thinking' && typeof b.data === 'string' && b.data) out.push({ block: { type: 'redacted_thinking', data: b.data }, pos });
    }
    return out;
  }
  /* REPLAY IN THE ORDER THE MODEL PRODUCED (#73). A thinking block's signature binds everything before it — inside
     its own turn too — so a turn that streamed [text, thinking, tool_use] or [thinking, tool_use, thinking, tool_use]
     must come back in that order; hoisting every thinking block to the front rewrites the prefix of each one that
     was not first. The stream stamps each block's position (`pos`); without positions (older transcripts, other
     adapters) the original thinking-first shape is kept byte-identical. Within a gap, text precedes tool_use —
     the order the model emits them in. */
  function assistantBlocks(msg, skipReasoning) {
    const think = skipReasoning ? [] : thinkingEntries(msg.reasoning);
    const textBlocks = contentToTextBlocks(msg.content);
    const tools = assistantToolBlocks(msg.tool_calls);
    if (!think.length || !think.every(t => t.pos)) return think.map(t => t.block).concat(textBlocks).concat(tools);
    const text = textBlocks.length ? textBlocks[0].text : '';
    const out = [];
    let ti = 0, ui = 0;
    for (const t of think) {
      const tc = Math.min(text.length, Math.max(ti, t.pos.text));
      if (tc > ti) { out.push({ type: 'text', text: text.slice(ti, tc) }); ti = tc; }
      const uc = Math.min(tools.length, Math.max(ui, t.pos.tools));
      while (ui < uc) out.push(tools[ui++]);
      out.push(t.block);
    }
    if (ti < text.length) out.push({ type: 'text', text: text.slice(ti) });
    while (ui < tools.length) out.push(tools[ui++]);
    return out;
  }
  function hasThinking(messages) {
    for (const m of (messages || [])) {
      if (m && m.role === 'assistant' && Array.isArray(m.content) && m.content.some(b => b && (b.type === 'thinking' || b.type === 'redacted_thinking'))) return true;
    }
    return false;
  }
  /* The prefix_binding_mismatch drops of one input_transformations list -> { blocks, first } or null. `first` is the
     earliest dropped block's signature (a redacted block's data), read off the body as sent ("messages.<i>.content.<j>"),
     which is how the loop finds the turn it came from; '' when any such path does not resolve (the loop then strips
     every block, which is always valid). */
  function firstUnbound(tx, messages) {
    let blocks = 0, at = null, blind = false;
    for (const t of (Array.isArray(tx) ? tx : [])) {
      if (!t || t.type !== 'thinking_dropped' || t.reason !== 'prefix_binding_mismatch') continue;
      blocks++;
      const p = /^messages\.(\d+)\.content\.(\d+)$/.exec(String(t.path || ''));
      const i = p ? Number(p[1]) : -1, j = p ? Number(p[2]) : -1;
      const m = p && Array.isArray(messages) ? messages[i] : null;
      const b = m && Array.isArray(m.content) ? m.content[j] : null;
      const key = b ? String((b.type === 'redacted_thinking' ? b.data : b.signature) || '') : '';
      if (!key) { blind = true; continue; }
      if (!at || i < at.i || (i === at.i && j < at.j)) at = { i, j, key };
    }
    return blocks ? { blocks, first: (blind || !at) ? '' : at.key } : null;
  }
  // opts.skipReasoning(arr) -> true drops that turn's thinking blocks (stripped by a rescue, see wireStream).
  // opts.placed (a Set; NATIVE DEFERRAL only): a tool message carrying the TOOL_REFS mark (withToolRefs) sends its text and
  // then one tool_reference per name, and each name sent is added to the set. Absent = the result is its text, as before.
  function messagesToAnthropic(messages, opts) {
    const skip = (opts && typeof opts.skipReasoning === 'function') ? opts.skipReasoning : null;
    const placed = (opts && opts.placed instanceof Set) ? opts.placed : null;
    const picked = extractLeadingSystem(messages || []);
    const out = [];
    for (const msg of picked.rest) {
      if (!msg || typeof msg !== 'object') continue;
      const role = msg.role;
      if (role === 'tool') {
        const text = textFromContent(msg.content);
        const refs = (placed && Array.isArray(msg[TOOL_REFS])) ? msg[TOOL_REFS] : null;
        if (refs) for (const n of refs) placed.add(n);
        appendMessage(out, 'user', [{
          type: 'tool_result',
          tool_use_id: String(msg.tool_call_id || msg.call_id || ''),
          content: (refs && refs.length) ? (text ? [{ type: 'text', text }] : []).concat(refs.map(n => ({ type: 'tool_reference', tool_name: n }))) : text
        }]);
        continue;
      }
      if (role === 'assistant') {
        // THINKING BLOCKS RIDE FIRST, VERBATIM. When thinking is on, Anthropic signs each block and validates
        // that signature on replay — an assistant turn that thought and then called a tool must carry the
        // thinking block AHEAD of the tool_use on the next request, unedited. Dropping them is not a graceful
        // degrade: it fails the ordering/signature check and kills the turn. loop.js parks whatever this
        // adapter emitted on `msg.reasoning`, so a replay is a passthrough, never a reconstruction. Absent
        // (every other provider, every pre-thinking transcript) = byte-identical to the old behavior.
        appendMessage(out, 'assistant', assistantBlocks(msg, !!(skip && skip(msg.reasoning))));
        continue;
      }
      appendMessage(out, 'user', userContentToBlocks(msg.content));
    }
    return { system: picked.system, messages: out };
  }
  // #236. Only wrap a choice that survives normalization at the root. A nested choice is valid
  // on the Messages wire and preserves constraints that flattening into one property bag loses.
  const toolShapes = new WeakMap();
  function toolShape(schema) {
    if (!schema || typeof schema !== 'object') return { input: { type: 'object', properties: {} } };
    const hit = toolShapes.get(schema);
    if (hit) return hit;
    const safe = toolschema.sanitizeKeys(schema);
    const normalized = toolschema.normalize(safe);
    const wrapped = Array.isArray(normalized.anyOf);
    const input = wrapped ? { type: 'object', properties: { arguments: toolschema.nestedChoice(schema) },
      required: ['arguments'], additionalProperties: false } : normalized;
    const shape = { input, wrapped, renamed: safe !== schema };
    toolShapes.set(schema, shape);
    return shape;
  }
  function unpackArgs(schema, text) {
    const input = safeJson(text, null);
    // Never silently drop a sibling or run an empty call for a malformed envelope. MCP tool inputs
    // are object-typed, so null fails the registry's normal argument validation.
    if (!input || Object.keys(input).length !== 1 || !input.arguments ||
        typeof input.arguments !== 'object' || Array.isArray(input.arguments)) return 'null';
    return JSON.stringify(toolschema.restoreArgumentKeys(schema, input.arguments));
  }
  function toAnthropicTools(tools) {
    if (!tools || !tools.length) return null;
    const out = [];
    for (const item of tools) {
      const fn = (item && item.function) || {};
      const name = String(fn.name || '').trim();
      if (!name) continue;
      out.push({
        name,
        description: fn.description || '',
        // sanitizeKeys first: a property key outside ^[a-zA-Z0-9_.-]{1,64}$ 400s the WHOLE request here (the
        // model's args are mapped back to the declared names on the way in — see stream()).
        input_schema: toolShape(fn.parameters).input
      });
    }
    return out.length ? out : null;
  }
  function normalizeUsage(u) {
    u = u || {};
    const uncached = Number(u.input_tokens || 0) || 0;
    const cacheCreate = Number(u.cache_creation_input_tokens || 0) || 0;
    const cacheRead = Number(u.cache_read_input_tokens || 0) || 0;
    const out = Number(u.output_tokens || 0) || 0;
    // cache_creation_tokens is carried alongside cached_tokens so cost.js can price the three buckets at
    // their real rates (~0.1x read, ~1.25x write). prompt_tokens stays the TRUE total — these are a
    // breakdown OF it, never a substitute for it.
    const details = { cached_tokens: cacheRead, cache_creation_tokens: cacheCreate };
    // ...and the write's own split by tier when the API reports one (usage.cache_creation: 5-minute writes bill 1.25x,
    // 1-hour writes 2x). Absent when not reported: no split is ever made up.
    const split = cacheTtl.reportedSplit(u.cache_creation);
    if (split) details.cache_creation = split;
    return {
      prompt_tokens: uncached + cacheCreate + cacheRead,
      completion_tokens: out,
      total_tokens: uncached + cacheCreate + cacheRead + out,
      prompt_tokens_details: details,
      // the thinking share of output_tokens when the API says it (output_tokens_details.thinking_tokens, the field Claude
      // Code's result line carries too); absent = 0 as before
      reasoning_tokens: Math.max(0, Math.min(Number(u.output_tokens_details && u.output_tokens_details.thinking_tokens) || 0, out))
    };
  }
  function normalizeModel(m) {
    const id = (m && (m.id || m.name || m.model)) ? String(m.id || m.name || m.model) : '';
    if (!id) return null;
    return {
      id,
      name: m.display_name || m.name || id,
      // The Models API reports the window as max_input_tokens (1M on every Claude 4.6+; no context_window field). A row
      // that reports none stays unknown (0): an invented 200000 hid the real 1M window from the run on every Claude.
      context_length: Number(m.context_length || m.input_token_limit || m.max_input_tokens || 0) || 0,
      max_completion_tokens: m.max_output_tokens || m.output_token_limit || null,
      // /v1/models reports no pricing, so this comes from the dated list-rate table (prices.js) rather than
      // the wire. Same {prompt, completion} per-token shape every other adapter publishes, so listModels()
      // and priceOf() can never disagree. Unknown model -> null -> honestly 'unpriced'.
      pricing: prices.pricingBlock('anthropic', id),
      // Reasoning is now REAL on this adapter (see the THINKING + EFFORT note above), so the catalog must say
      // so — the model dock renders its effort control off exactly these three fields, and publishing an empty
      // list is what kept the control hidden while the capability sat there unused.
      supported_parameters: isClaude(id) ? ['tools', 'reasoning'] : ['tools'],
      supportsTools: true,
      supportsReasoning: isClaude(id),
      reasoningEfforts: effortsFor(id)
    };
  }

  function makeAnthropicProvider(opts) {
    opts = opts || {};
    const doFetch = opts.fetch || (typeof fetch !== 'undefined' ? fetch : null);
    if (!doFetch) throw new Error('anthropic provider requires fetch (Node 18+) or opts.fetch');
    const key = opts.key || '';
    const baseUrl = cleanBaseUrl(opts.baseUrl);
    // #190: every request goes out through dial(), which finds the API root under this base (rootCandidates)
    const roots = rootCandidates(baseUrl);
    const askedOf = new WeakMap();   // an answer -> the URL(s) asked to get it, in order: the key check names them
    const drop = r => { if (r && r.body && typeof r.body.cancel === 'function') Promise.resolve(r.body.cancel()).catch(e => failNote('providers.anthropic.root.drop', e)); };
    async function dial(suffix, init) {
      const settled = rootFound.get(baseUrl);
      const first = (settled || roots[0]) + suffix;
      const res = await doFetch(first, init);
      askedOf.set(res, [first]);
      if (settled || roots.length < 2) return res;
      const signal = init && init.signal;
      const list = suffix === '/models';   // its 2xx is the API's only when it carries a model list
      if (apiAnswered(res) && (!list || await listAnswered(res, signal))) { rootFound.set(baseUrl, roots[0]); return res; }
      // the API itself refused here (a refused key, a rate limit): that is the answer, and the other form is never asked
      if (await apiRefused(res, signal, first)) return res;
      const second = roots[1] + suffix;
      const other = await doFetch(second, init);
      // the first form did not answer as the API: the other form is the root only if IT does
      if (apiAnswered(other) && (!list || await listAnswered(other, signal))) { askedOf.set(other, [first, second]); rootFound.set(baseUrl, roots[1]); drop(res); return other; }
      // ...and when the API is there and refuses, its refusal is the verdict (only a 2xx settles a root)
      if (await apiRefused(other, signal, second)) { askedOf.set(other, [first, second]); drop(res); return other; }
      // neither did: the first answer stands, and the check names both URLs it asked
      drop(other); askedOf.set(res, [first, second]);
      if (res.ok) rootFound.set(baseUrl, roots[0]);   // a 2xx is kept, as it always was
      return res;
    }
    // an explicit caller default only: an unknown window is 0, so a run's setup waits briefly for the real one
    const defaultContext = Number(opts.defaultContext || 0) || 0;
    // The composition root already resolves this (registry profile `defaultReasoningEffort: 'medium'` for
    // anthropic) and has been handing it to this adapter since the provider seam existed — the adapter simply
    // dropped it on the floor. 'medium' is the fallback for a caller that passes nothing, matching the profile.
    const defaultEffort = normalizeEffort(opts.reasoningEffort || 'medium');
    const clock = (opts.clock && typeof opts.clock.now === 'function') ? opts.clock : null;
    let catalog = null;
    let catalogPromise = null;
    let catalogRewarmAt = 0;
    let rewarmKicked = false;
    // #90: the HTTP status of the last /models answer the API REFUSED (401 bad key, 403 wrong scope …); 0 when the
    // last answer loaded or never arrived. The catalog stays [] either way — only the key check reads this.
    let catalogStatus = 0;
    // and the error of the last /models request that never got an answer (DNS, refused connection, proxy): the key
    // check names THAT cause (#62 wording) instead of blaming the key. null once anything answered.
    let catalogError = null;
    // SHARED CATALOG (providers/catalog-cache.js, attached by the factory): the list this key last loaded from this
    // endpoint (any instance) answers this one synchronously, so a run is sized from max_input_tokens instead of a
    // guess, and a fresh adapter no longer re-fetches /models. The key check's refusal status stays per instance: only
    // this instance's own live read sets it. Absent = as before.
    const shared = (opts.catalogCache && typeof opts.catalogCache.bind === 'function')
      ? opts.catalogCache.bind({ scope: opts.catalogScope, endpoint: baseUrl, fetchList: sharedList }) : null;
    let adoptedVersion = 0;
    function adoptShared() {
      if (!shared || !shared.shared) return;
      const hit = shared.peek();
      if (!hit || hit.version === adoptedVersion) return;
      adoptedVersion = hit.version;
      catalog = hit.models.slice();
    }

    function maybeRewarmCatalog() {
      if (shared && shared.shared) { adoptShared(); shared.ensure(); return; }
      if (catalog && catalog.length) return;
      if (catalogPromise) return;
      if (clock) {
        const now = clock.now();
        if (now - catalogRewarmAt < REWARM_MIN_MS) return;
        catalogRewarmAt = now;
      } else {
        if (rewarmKicked) return;
        rewarmKicked = true;
      }
      Promise.resolve().then(() => loadCatalog()).catch(() => {});
    }

    // The output-token ceiling for this request. Precedence (first defined wins):
    //   explicit per-request max_tokens  →  the model's real catalog max (when the catalog is warm)  →
    //   opts.maxTokens (composition-root override)  →  SKYNET_ANTHROPIC_MAX_TOKENS env  →  32000 fallback.
    // Callers that pass max_tokens explicitly keep working unchanged; everyone else gets the model's true
    // ceiling instead of a silent 4096 truncation.
    function resolveMaxTokens(req) {
      const explicit = Number(req.max_tokens || req.maxTokens || 0);
      if (explicit > 0) return explicit;
      const m = findModel(req.model);   // hoisted decl; null until the catalog warms
      const catMax = Number(m && m.max_completion_tokens);
      if (Number.isFinite(catMax) && catMax > 0) return catMax;
      const optMax = Number(opts.maxTokens || 0);
      if (optMax > 0) return optMax;
      if (ENV_MAX_TOKENS > 0) return ENV_MAX_TOKENS;
      return FALLBACK_MAX_TOKENS;
    }

    /* PROMPT CACHING (2026-07-26). Anthropic renders a request as tools -> system -> messages and caches by
       PREFIX, so ONE breakpoint on the last system block also covers the entire tool catalogue sitting in
       front of it — which is where the bytes actually are. Measured at the wire on a fully placed floor:
       72 tools = 37.7KB = 59.7% of the request, re-sent on every turn of a run.

       What makes it work is that the prefix is stable for a run's lifetime, and that is not an accident of
       this file: loop.js resolves `tools` ONCE (loop.js:162) and re-sends the same array every turn, and
       extractLeadingSystem hoists only the LEADING system run — the mid-run <steering_note>/<loop_guard>/
       <continuation> injections land as user turns at the END, so they never shift the cached prefix.
       BEFORE ADDING ANYTHING TO THE SYSTEM PROMPT: a clock, a turn counter, or a remaining-budget line would
       be a fresh prefix every turn and would silently reduce this to a pure 1.25x surcharge.

       The second breakpoint rides the last message block, extending the cache over the conversation as it
       grows — which is where the bytes migrate late in a long run, once tool results outweigh the schemas.

       Economics: a cache READ bills ~0.1x input, a WRITE ~1.25x, so this pays from the second request on.
       A run that ends in ONE turn pays the 1.25x for nothing — the right trade when the ceiling is 40
       iterations. Under a model's minimum cacheable prefix Anthropic simply declines to cache; that is a
       silent no-op rather than an error, so there is nothing to feature-detect per model. */
    function breakpoint(blocks, cc) {
      if (Array.isArray(blocks) && blocks.length) breakpointAt(blocks, blocks.length - 1, cc);
      return blocks;
    }
    // Stamp block i with the cache_control `cc` (cache-ttl.js control()); true when it did.
    function breakpointAt(blocks, i, cc) {
      if (CACHE_OFF || !Array.isArray(blocks) || !blocks.length) return false;
      const blk = blocks[i];
      if (!blk || typeof blk !== 'object') return false;
      // Only the documented cacheable block kinds may carry cache_control (system text, tool defs, and
      // message text/image/tool_use/tool_result/document). A THINKING block cannot — stamping one 400s the
      // request — and tool DEFINITIONS have no .type at all, which is why absence of .type passes.
      if (blk.type && !CACHEABLE_BLOCK[blk.type]) return false;
      // COPY, never stamp in place: userContentToBlocks passes native image blocks through BY REFERENCE, so
      // mutating the block here would reach back into the CALLER's message array and persist.
      blocks[i] = Object.assign({}, blk, { cache_control: cc });
      return true;
    }
    // END OF HISTORY (cache TTL 'mixed'): the nearest cacheable block before the newest <run_context> note, the last
    // bytes the conversation's next message still shares. The note rides the user side (extractLeadingSystem); a
    // note that opens the messages (a conversation's first message) has no history before it.
    // -> { note: the note's message, m, b: the block to anchor (m -1 when nothing precedes the note) } | null (no note)
    function historyEnd(msgs) {
      let note = null;
      for (let m = 0; m < msgs.length; m++) {
        const c = msgs[m] && msgs[m].content;
        if (!Array.isArray(c)) continue;
        for (let b = 0; b < c.length; b++) if (c[b] && c[b].type === 'text' && typeof c[b].text === 'string' && c[b].text.indexOf(provider.RUN_CONTEXT_OPEN) === 0) note = { m, b };
      }
      if (!note) return null;
      for (let m = note.m, b = note.b - 1; m >= 0; m--, b = (m >= 0 && msgs[m] && Array.isArray(msgs[m].content)) ? msgs[m].content.length - 1 : -1) {
        for (; b >= 0; b--) {
          const blk = msgs[m].content[b];
          if (blk && typeof blk === 'object' && (!blk.type || CACHEABLE_BLOCK[blk.type])) return { note: note.m, m, b };
        }
      }
      return { note: note.m, m: -1, b: -1 };
    }
    /* Put the model's thinking contract on the wire. Per-request `reasoningEffort` wins over the construction
       default, mirroring the openrouter adapter, so a single agent can be dialled without a new provider.
       CACHE NOTE: everything written here is a TOP-LEVEL key. Anthropic renders tools -> system -> messages
       and caches by prefix, so these keys never shift the cached prefix — but they DO invalidate it when they
       CHANGE, which is why effort is resolved once per request from a value that is stable for a run's life
       rather than recomputed per turn. */
    // the level a request for `model` carrying `perRequest` (else the construction default) asks for, on that model's own
    // ladder: applyThinking and effortAsSent read this one function
    function effortFor(model, perRequest) {
      const allowed = effortsFor(model);
      const want = normalizeEffort(perRequest || defaultEffort);
      return (allowed.indexOf(want) >= 0) ? want : clampEffort(want, allowed);
    }
    function applyThinking(body, req, wire) {
      const model = body.model;
      if (!isClaude(model)) return;                        // third-party Anthropic-compatible endpoint: send nothing
      const effort = effortFor(model, req.reasoningEffort);

      if (hasAny(model, LEGACY_CLAUDE)) {
        if (effort === 'none') return;                     // legacy has no disable switch — omitting IS the off state
        const cap = Number(body.max_tokens || 0);
        let budget = LEGACY_BUDGET[effort] || LEGACY_BUDGET.medium;
        // budget_tokens must be strictly BELOW max_tokens, and a budget that eats the whole ceiling starves the
        // answer into a truncation. Three quarters leaves the reply real room on a small-ceiling model.
        if (cap > 0) budget = Math.min(budget, Math.floor(cap * 0.75));
        if (budget < LEGACY_MIN_BUDGET) return;            // no room to think without starving the answer -> don't ask
        body.thinking = { type: 'enabled', budget_tokens: budget };
        return;
      }
      // MODERN. A disable is sent WITHOUT an effort: the wire refuses `{type:'disabled'}` above `high`, and an
      // omitted effort leaves the server default — the one value a disable is always accepted alongside.
      // Sonnet 5.5 has no `disabled`: its OFF is `between_tools`, bare (see BETWEEN_TOOLS_CLAUDE).
      if (effort === 'none') { body.thinking = { type: hasAny(model, BETWEEN_TOOLS_CLAUDE) ? 'between_tools' : 'disabled' }; return; }
      body.thinking = { type: 'adaptive' };
      // Sent on EVERY request (the drop applies to that request only); withheld once this endpoint refused the beta.
      if (bindsThinking(model) && !(wire && wire.noBinding)) body.thinking.block_binding = { prefix_mismatch_behavior: 'drop_block' };
      body.output_config = Object.assign({}, body.output_config, { effort });
    }
    /* NATIVE DEFERRAL: THE ONE SUPPORT CHECK (the note at NATIVE_DEFER_CLAUDE). This model, on the Anthropic API itself,
       and not once a request for it was refused for these fields in this process. */
    const refusalKey = model => baseUrl + '|' + modelKey(model);
    function nativeDefer(model) {
      return ANTHROPIC_API.test(baseUrl) && isClaude(model) && hasAny(model, NATIVE_DEFER_CLAUDE) && !deferRefused.has(refusalKey(model));
    }
    const toolNameOf = def => String((def && def.function && def.function.name) || '').trim();
    /* deferPlan(req) -> null (the old path: the tools array is req.tools), or how this request declares its tools:
         core      the request's tools the run never held deferred (req.tools without the deferred names: the loop still
                   appends a revealed definition to req.tools, for every other route and for its own checks)
         deferred  every definition the run holds deferred, in the order the loop was given them (req.nativeDefer.deferred)
         refs      tool_call_id -> the names that tool result revealed (req.nativeDefer.reveals; a name's first reveal)
         loaded    the revealed names whose tool result is not in req.messages: declared without the flag
       buildBody renders it; deferredToolsKey names it for the loop's request view. */
    function deferPlan(req) {
      const nd = req && req.nativeDefer;
      if (!nd || !Array.isArray(nd.deferred) || !nd.deferred.length || !nativeDefer(req.model)) return null;
      const names = new Set();
      for (const d of nd.deferred) { const n = toolNameOf(d); if (n) names.add(n); }
      const core = (req.tools || []).filter(t => { const n = toolNameOf(t); return n && !names.has(n); });
      if (!names.size || !core.length) return null;   // "At least one tool must have defer_loading=false"
      const refs = new Map(), revealed = new Set();
      for (const r of (Array.isArray(nd.reveals) ? nd.reveals : [])) {
        const id = (r && r.id != null) ? String(r.id) : '';
        for (const raw of ((r && Array.isArray(r.names)) ? r.names : [])) {
          const n = String(raw).trim();
          if (!names.has(n) || revealed.has(n)) continue;
          revealed.add(n);
          if (id) { if (!refs.has(id)) refs.set(id, []); refs.get(id).push(n); }
        }
      }
      const loaded = new Set(revealed);
      if (refs.size) for (const m of (req.messages || [])) {
        if (!m || m.role !== 'tool') continue;
        const list = refs.get(String(m.tool_call_id || m.call_id || ''));
        if (list) for (const n of list) loaded.delete(n);
      }
      return { core, deferred: nd.deferred, refs, revealed, loaded };
    }
    /* deferredToolsKey(req) -> null when this request takes the old path, else what its tools array is made of. The
       loop's request view compares this in place of req.tools (history-edit.js makeRequestView): a reveal that rides its
       tool result leaves it unchanged, so no thinking is stripped for it; a revealed tool that lost its result changes
       it, as it changes the array. */
    function deferredToolsKey(req) {
      const plan = deferPlan(req);
      return plan ? { nativeDefer: true, core: plan.core, deferred: plan.deferred.map(toolNameOf), loaded: Array.from(plan.loaded).sort() } : null;
    }
    // the request's messages with each revealing tool result marked: copies, the loop's own messages are never touched
    function withToolRefs(messages, plan) {
      if (!plan.refs.size) return messages;
      const seen = new Set();
      return messages.map(m => {
        if (!m || m.role !== 'tool') return m;
        const id = String(m.tool_call_id || m.call_id || '');
        const list = plan.refs.get(id);
        if (!list || seen.has(id)) return m;
        seen.add(id);
        return Object.assign({}, m, { [TOOL_REFS]: list });
      });
    }
    // The tools array of a plan: the core tools, then every deferred one. A revealed tool no result carried a reference
    // for (placed) is loaded like any other; every other deferred tool is declared, not loaded. The deferred list is the
    // same array for a run's life (the loop's), so its wire form is converted once and never mutated (stamps copy).
    const deferredWire = (typeof WeakMap === 'function') ? new WeakMap() : null;
    function deferredTools(plan, placed) {
      const core = toAnthropicTools(plan.core) || [];
      let rest = deferredWire ? deferredWire.get(plan.deferred) : null;
      if (!rest) { rest = toAnthropicTools(plan.deferred) || []; if (deferredWire) deferredWire.set(plan.deferred, rest); }
      return core.concat(rest.map(t => ((plan.revealed.has(t.name) && !placed.has(t.name)) ? t : Object.assign({}, t, { defer_loading: true }))));
    }
    // a 400 whose words name the deferral fields, on a body that carried them
    function deferRefusal(e, body) {
      if (!e || Number(e.status) !== 400 || !body || !Array.isArray(body.tools) || !body.tools.some(t => t && t.defer_loading)) return false;
      const b = e.body && e.body.error;
      const msg = String(e.message || '') + ' ' + String((b && (b.message || b.type)) || '');
      return /defer_loading|tool_reference|tool reference|deferred/i.test(msg);
    }
    // wire: { noBinding, skipReasoning } — set only by the rescue in wireStream; absent = the normal request.
    function buildBody(req, wire) {
      // ONE pre-send normalization (provider.js prepareWireMessages): every tool_use gets its tool_result in the
      // next turn (a run that died at the tool boundary left one mid-history), and ids minted by another provider
      // (Kimi's functions.read_file:0) are rewritten into this wire's ^[a-zA-Z0-9_-]+$ grammar, call and result alike.
      // Then the ONE role projection (provider.js projectRoles 'native'): the loop's later system messages are user
      // turns, which messagesToAnthropic merges with their neighbours exactly as it merged them before.
      // NATIVE DEFERRAL: a revealing result is marked BEFORE that normalization (it can rewrite an id), and `placed`
      // collects the references that reached the wire.
      const plan = deferPlan(req);
      const placed = plan ? new Set() : null;
      const converted = messagesToAnthropic(provider.projectRoles(provider.prepareWireMessages(plan ? withToolRefs(req.messages || [], plan) : (req.messages || []), 'anthropic'), 'native'), { skipReasoning: wire && wire.skipReasoning, placed });
      const body = {
        model: req.model,
        max_tokens: resolveMaxTokens(req),
        messages: converted.messages,
        stream: true
      };
      applyThinking(body, req, wire);   // must run BEFORE the breakpoints: it can add top-level keys, never blocks
      const tools = plan ? deferredTools(plan, placed) : toAnthropicTools(req.tools);
      if (tools) body.tools = tools;
      // The loop records declared arguments. Rebuild only these tool_use blocks on the fresh wire
      // projection so subsequent turns (including signed thinking) see the same input again.
      if (wire && wire.wrapped && wire.wrapped.size) for (const msg of converted.messages) {
        if (msg.role !== 'assistant') continue;
        for (const block of msg.content) {
          if (block.type !== 'tool_use' || !wire.wrapped.has(block.name)) continue;
          block.input = { arguments: toolschema.wireArgumentKeys(wire.wrapped.get(block.name), block.input) };
        }
      }
      // A disposable, toolless extraction is never read again. Avoid a cache-write premium without
      // changing any model input or generation setting. Tool loops always retain their reusable cache.
      const stamping = !(req.neverReread === true && !tools);
      // The tier each anchor asks for (cache-ttl.js, read once per request): the static prefix is STABLE, the sliding
      // message anchors are the TAIL. Under the default both are the 5-minute tier, exactly as before.
      const ttl = cacheTtl.mode();
      const stamp = stamping ? blocks => breakpoint(blocks, cacheTtl.control('stable', ttl)) : blocks => blocks;
      const stampTail = stamping ? blocks => breakpoint(blocks, cacheTtl.control('tail', ttl)) : blocks => blocks;
      // THE TOOLS ANCHOR sits on the last tool that is loaded: a deferred definition cannot carry cache_control (a 400),
      // and it is outside the cached prefix anyway. With nothing deferred that is the last tool, as before.
      const stampTools = list => {
        let i = list.length - 1;
        while (i >= 0 && list[i] && list[i].defer_loading) i--;
        if (stamping && i >= 0) breakpointAt(list, i, cacheTtl.control('stable', ttl));
        return list;
      };
      // One breakpoint for the whole static prefix. System is the preferred anchor because it sits AFTER the
      // tools and so caches both; with no system prompt the last tool is the only anchor that covers them.
      let systemAnchors = 1;
      if (converted.system) {
        // Two boundaries preserve both cross-run stable instructions and within-run full context.
        // Keep the exact text and system authority; only the wire blocks/cache markers change.
        const prefix = typeof req.cacheSystemPrefix === 'string' ? req.cacheSystemPrefix.trim() : '';
        const split = prefix && converted.system.startsWith(prefix) && converted.system.slice(prefix.length).trim();
        const texts = split ? [prefix, converted.system.slice(prefix.length)] : [converted.system];
        if (tools && split && toolAnchorOn()) {
          /* TOOL ANCHOR (lean-prompt, 2026-10-12). With a system prompt the tool array carried no breakpoint, so ANY
             system change — a Dossier edit, a persona toggle, a new connector line — re-wrote the ~19k-token catalogue
             sitting in front of it (issue #105: the first message after a relaunch read 0 and wrote 42k). The last tool
             now anchors the catalogue on its own. Budget (the API allows 4): tools 1 + ONE system anchor + the 2 newest
             messages — two message anchors are the minimum that lets the next message READ the previous one's history
             (its last anchor sits on the turn the next request no longer ends with). The one system anchor is the
             STABLE prefix: with the per-run block now on the user side the tail is small, and the prefix is the part
             a new conversation can reuse. Only a SPLIT system (a task run's cacheSystemPrefix + its per-conversation
             tail) takes this layout: an unsplit system has no stable block to keep, so it keeps the old one system
             anchor over the tools + 3 sliding tail anchors. */
          stampTools(tools);
          body.system = texts.map((text, i) => (i === 0 ? stamp([{ type: 'text', text }])[0] : { type: 'text', text }));
          systemAnchors = 2;
        } else {
          systemAnchors = texts.length;
          body.system = texts.map(text => stamp([{ type: 'text', text }])[0]);
        }
      } else if (tools) stampTools(tools);
      /* SLIDING TAIL ANCHORS: up to THREE messages (TWO with a split system) each carry a
         breakpoint — with the static-prefix anchor above, exactly the API's 4-breakpoint maximum.
         One trailing anchor was fragile for a mechanical reason: a breakpoint only looks BACK 20 content
         blocks for its predecessor, and a single agentic turn with parallel tool calls can append more
         than 20 blocks at once — the new anchor then misses the old one and the whole conversation
         re-bills as a cold write. Three sliding anchors keep every gap under the lookback window, and
         the anchors they slide off remain valid READ points as the tail grows.
         END OF HISTORY (cache TTL 'mixed', W1.13): one of those anchors stays put on the last block before the newest
         <run_context> note, on the 1-hour tier — the history the conversation's next message reads back after a
         human-paced gap. The sliding anchors then only cover the newest message and the run's own turns after it, so
         every 1-hour marker stays before every 5-minute one (prompt-caching.md:172). */
      const msgs = converted.messages;
      /* A FOLD FROM THE RUN'S OWN PREFIX READS THE CACHE AND WRITES NOTHING (W2.7, provider.js prefixReadOf). The request is
         the run's own next request with one host message appended. Its message anchors go exactly where the run's last
         request put them: that request's messages are built and stamped again by this same function, and each anchor is
         carried over to the same block here when the block is byte-identical. Every anchor then sits on an entry the run
         wrote, so the prefix up to the last of them is read; the turns after it and the appended message carry no anchor,
         so nothing is written for a run that will never read it (the fold replaces these turns). The static prefix above
         is anchored as always: the run wrote those entries too. */
      const read = stamping ? provider.prefixReadOf(req) : 0;
      if (read) {
        const prior = buildBody(Object.assign({}, req, { messages: req.messages.slice(0, read), prefixRead: 0 }), wire).messages;
        for (let m = 0; m < prior.length && m < msgs.length; m++) {
          const was = prior[m] && prior[m].content, now = msgs[m] && msgs[m].content;
          if (!Array.isArray(was) || !Array.isArray(now) || prior[m].role !== msgs[m].role) continue;
          for (let b = 0; b < was.length && b < now.length; b++) {
            if (!was[b] || !was[b].cache_control || !now[b] || typeof now[b] !== 'object') continue;
            const bare = Object.assign({}, was[b]); delete bare.cache_control;
            if (JSON.stringify(bare) === JSON.stringify(now[b])) now[b] = Object.assign({}, now[b], { cache_control: was[b].cache_control });
          }
        }
        return body;
      }
      let slots = 4 - systemAnchors, from = 0;
      if (stamping && cacheTtl.anchorsHistory(ttl)) {
        const end = historyEnd(msgs);
        if (end) {
          from = end.note;
          if (end.m >= 0 && breakpointAt(msgs[end.m].content, end.b, cacheTtl.control('stable', ttl))) slots--;
        }
      }
      for (let k = Math.max(from, msgs.length - slots); k < msgs.length; k++) {
        if (msgs[k]) stampTail(msgs[k].content);
      }
      return body;
    }

    /* THINKING RESCUE STATE (#73). `bindingRefused` latches when this endpoint rejects the binding beta; the WeakSet
       holds the loop's own `msg.reasoning` arrays a rescue stripped, keyed by identity so the caller's transcript is
       never mutated (the loop re-sends the same assistant objects every turn). */
    let bindingRefused = false;
    const strippedReasoning = (typeof WeakSet === 'function') ? new WeakSet() : null;
    function isStripped(arr) { return !!(strippedReasoning && arr && typeof arr === 'object' && strippedReasoning.has(arr)); }
    function markStripped(messages) {
      if (!strippedReasoning) return;
      for (const m of (messages || [])) if (m && m.role === 'assistant' && Array.isArray(m.reasoning)) strippedReasoning.add(m.reasoning);
    }
    function rescueKind(e, body) {
      if (!e || Number(e.status) !== 400 || !body || !body.thinking) return null;
      const b = e.body && e.body.error;
      const msg = String(e.message || '') + ' ' + String((b && (b.message || b.type)) || '');
      // 'bound' first: its own message names block_binding and the beta header too.
      if (/bound to a different conversation|prefix_binding_mismatch|model_binding_mismatch/i.test(msg)) return hasThinking(body.messages) ? 'bound' : null;
      if (body.thinking.block_binding && (/block_binding/i.test(msg) || msg.indexOf(BINDING_BETA) >= 0 || /anthropic-beta|unknown beta|unsupported beta|invalid beta/i.test(msg))) return 'beta';
      return null;
    }

    function stream(req) {
      const plan = deferPlan(req);
      const tools = plan ? plan.core.concat(plan.deferred) : req && req.tools;
      const wrapped = new Map(), aliases = new Map();
      for (const def of tools || []) {
        const name = toolNameOf(def);
        if (!name) continue;
        const schema = def.function.parameters;
        const shape = toolShape(schema);
        if (shape.wrapped) wrapped.set(name, schema);
        else if (shape.renamed) aliases.set(name, schema);
      }
      const raw = wireStream(req, wrapped);
      const unpacked = wrapped.size ? toolschema.restoreToolArgKeys(raw, wrapped, unpackArgs) : raw;
      return aliases.size ? toolschema.restoreToolArgKeys(unpacked, aliases) : unpacked;
    }

    async function* wireStream(req, wrapped) {
      req = req || {};
      maybeRewarmCatalog();
      const normalWire = { noBinding: bindingRefused, skipReasoning: isStripped, wrapped };
      let body = buildBody(req, normalWire);
      let res, failed = null;
      try { res = await requestWithRetry(body, req.signal, provider.runtime.preStreamRetries(req, RETRY_DELAYS.length)); }
      catch (e) { if (isAbort(e, req.signal)) return; failed = e; }
      /* NATIVE DEFERRAL FALLBACK (W2.4) — ONE resend on the old path, and this model is not asked again in this process
         (deferPlan is null for it from here on, so the rebuilt body carries its revealed tools in `tools` and no
         reference). Like the rescue below, the 400 came before generation: it bills nothing and no event went out.
         A reveal already made was a reference on its tool result; the old path carries it in `tools`, which is the change
         the loop's request view strips thinking for at a reveal (history-edit.js). So on a model that binds its thinking
         a re-send after a reveal strips it too, and remembers it stripped, the way the rescue below does. */
      if (failed && deferRefusal(failed, body)) {
        deferRefused.add(refusalKey(body.model));
        const revealed = !!(req.nativeDefer && Array.isArray(req.nativeDefer.reveals) && req.nativeDefer.reveals.length);
        if (revealed && bindsThinking(body.model)) markStripped(req.messages);
        failNote('providers.anthropic.native_defer', 'http 400 on ' + String(body.model || '') + ' named the deferred-tool fields (' + String(failed.message || '').slice(0, 200)
          + '): resending once with revealed tools appended to the tools array, and not declaring deferred tools up front for this model again until a restart');
        body = buildBody(req, normalWire);
        failed = null;
        try { res = await requestWithRetry(body, req.signal, provider.runtime.preStreamRetries(req, RETRY_DELAYS.length)); }
        catch (e) { if (isAbort(e, req.signal)) return; failed = e; }
      }
      if (failed) {
        const e = failed;
        /* THINKING RESCUE (#73) — ONE resend, never a loop. A 400 is refused before generation, so it bills nothing
           and no event has been yielded yet: the loop sees a single attempt and books a single usage. Two shapes:
             'bound' — a replayed thinking block no longer matches its conversation prefix (a model outside
                       BINDING_CLAUDE, a `between_tools` request that cannot carry block_binding, or drop_block absent);
             'beta'  — this endpoint refused block_binding / the beta itself (third-party gateways): stop sending it
                       for the life of this provider, and strip, since without drop_block the mismatch would 400 next.
           Either way every thinking block in this history is stripped AND remembered as stripped: a later turn that
           brought them back would change the prefix the NEW blocks were signed against and fail the same way. */
        const kind = rescueKind(e, body);
        if (!kind) throw e;
        if (kind === 'beta') bindingRefused = true;
        markStripped(req.messages);
        failNote('providers.anthropic.thinking_rescue', 'http 400 (' + kind + ') on ' + String(body.model || '') + ': resending once with replayed thinking blocks stripped' + (kind === 'beta' ? ' and block_binding off' : ''));
        body = buildBody(req, { noBinding: bindingRefused, skipReasoning: () => true, wrapped });
        try { res = await requestWithRetry(body, req.signal, provider.runtime.preStreamRetries(req, RETRY_DELAYS.length)); }
        catch (e2) { if (isAbort(e2, req.signal)) return; throw e2; }
      }
      const reader = timeouts.idleGuardedReader(res.body.getReader(), { signal: req.signal, url: res.url || baseUrl });
      const dec = new TextDecoder();
      let buf = '';
      const toolIndexOf = new Map();
      // In-flight thinking blocks, keyed by the wire's block index. A thinking block streams as
      // content_block_start -> thinking_delta* -> signature_delta -> content_block_stop, and only the
      // COMPLETED block (text + signature together) is worth handing back — an unsigned fragment fails
      // validation on replay, so it is assembled here and emitted once, at stop.
      const thinkingAt = new Map();
      let nextToolIndex = 0;
      let doneEmitted = false;
      let lastStopReason = '';
      let baseUsage = {};
      // Where each thinking block sits in the turn (see assistantBlocks): text characters and tool_use blocks
      // already streamed when it STARTED. Counted from exactly what is yielded, so it indexes the loop's acc.text.
      let textChars = 0;
      /* input_transformations (message_start), as documented (claude-api model-migration, preserved thinking): an entry
         {type:'thinking_dropped', path, reason} is a drop — reason 'prefix_binding_mismatch' when the history changed
         before that block (drop_block drops it and every later block, for this request only), 'model_binding_mismatch' /
         'organization_binding_mismatch' when this model or account cannot read it. Any other entry (a
         'thinking_mismatch_allowed' block still reached the model; a type added later) is named in the note, never
         counted as a drop. unbound: the prefix drops, for the loop's backstop (history-edit view.unbound). */
      let droppedThinking = 0;
      let unbound = null;

      function parseLine(line) {
        const t = line.replace(/\r$/, '').trim();
        if (!t || t.charAt(0) === ':' || t.indexOf('event:') === 0) return null;
        if (t.indexOf('data:') !== 0) return null;
        const data = t.slice(5).trim();
        if (data === '[DONE]') return { done: true };
        try { return { json: JSON.parse(data) }; } catch (_) { return null; }
      }
      // additive fields on the terminal event; absent when nothing was dropped (byte-identical otherwise)
      function withDrops(ev) {
        if (droppedThinking > 0) ev.thinkingDropped = droppedThinking;
        if (unbound) ev.bindingDropped = unbound;
        return ev;
      }
      let generationId = '';
      function withGeneration(usage) { return generationId ? Object.assign({}, usage, { generation_id: generationId }) : usage; }
      function* emitFrom(ev) {
        if (!ev || typeof ev !== 'object') return;
        if (ev.error) {
          const err = new Error('anthropic stream error: ' + ((ev.error && (ev.error.message || ev.error.type)) || 'unknown'));
          err.body = ev;   // the typed error ({type:'error', error:{type:'overloaded_error'}}) — errorClass reads the type
          err.ownMessage = true;
          throw err;
        }
        switch (ev.type) {
          case 'message_start': {
            if (!generationId) { generationId = provider.generationId(ev.message && ev.message.id); if (generationId) yield { type: 'generation', id: generationId }; }
            baseUsage = Object.assign({}, (ev.message && ev.message.usage) || {});
            const tx = ev.message && ev.message.input_transformations;
            if (Array.isArray(tx) && tx.length) {
              const kinds = {};
              for (const t of tx) {
                if (!t || typeof t !== 'object') continue;
                const k = [t.type || 'unknown', t.reason].filter(Boolean).map(x => String(x).slice(0, 60)).join(' ');   // an API entry's words, not a run's end
                kinds[k] = (kinds[k] || 0) + 1;
                if (t.type === 'thinking_dropped') droppedThinking++;
              }
              unbound = firstUnbound(tx, body.messages);
              failNote('providers.anthropic.thinking_dropped', 'the API dropped ' + droppedThinking + ' replayed thinking block(s) on ' + String(body.model || '') + ' (' + Object.keys(kinds).map(k => k + ' x' + kinds[k]).join(', ') + ')');
            }
            if (ev.message && ev.message.usage) yield { type: 'usage', usage: withGeneration(normalizeUsage(ev.message.usage)) };
            return;
          }
          case 'content_block_start': {
            const block = ev.content_block || {};
            if (block.type === 'thinking') {
              thinkingAt.set(ev.index, { type: 'thinking', thinking: String(block.thinking || ''), signature: String(block.signature || ''), pos: { text: textChars, tools: nextToolIndex } });
              return;
            }
            if (block.type === 'redacted_thinking') {
              // Arrives whole — there are no deltas for an encrypted block.
              if (block.data) thinkingAt.set(ev.index, { type: 'redacted_thinking', data: String(block.data), pos: { text: textChars, tools: nextToolIndex } });
              return;
            }
            if (block.type !== 'tool_use') return;
            const idx = nextToolIndex++;
            toolIndexOf.set(ev.index, idx);
            yield { type: 'tool_start', index: idx, id: block.id || ('call_' + idx), name: block.name || '' };
            if (block.input && Object.keys(block.input).length) yield { type: 'tool_args', index: idx, chunk: JSON.stringify(block.input) };
            return;
          }
          case 'content_block_delta': {
            const d = ev.delta || {};
            if (d.type === 'text_delta' && typeof d.text === 'string' && d.text) {
              textChars += d.text.length;
              yield { type: 'text', delta: d.text };
              return;
            }
            // Reasoning NEVER becomes assistant text. The loop concatenates every 'text' event into the answer
            // it delivers, so routing a thinking_delta there would ship the model's scratchpad as the reply.
            if (d.type === 'thinking_delta' || d.type === 'signature_delta') {
              const acc = thinkingAt.get(ev.index);
              if (acc && acc.type === 'thinking') {
                if (d.type === 'thinking_delta' && typeof d.thinking === 'string') acc.thinking += d.thinking;
                else if (typeof d.signature === 'string' && d.signature) acc.signature += d.signature;
              }
              return;
            }
            if (d.type === 'input_json_delta') {
              const idx = toolIndexOf.get(ev.index);
              if (idx != null && typeof d.partial_json === 'string' && d.partial_json) yield { type: 'tool_args', index: idx, chunk: d.partial_json };
            }
            return;
          }
          case 'content_block_stop': {
            const think = thinkingAt.get(ev.index);
            if (think) {
              thinkingAt.delete(ev.index);
              // An unsigned thinking block cannot be replayed (the wire validates the signature), so it is
              // dropped here rather than handed to the loop to fail on the NEXT turn — a late, confusing error.
              if (think.type === 'redacted_thinking' || think.signature) yield { type: 'reasoning', block: think };
              return;
            }
            const idx = toolIndexOf.get(ev.index);
            if (idx != null) yield { type: 'tool_done', index: idx };
            return;
          }
          case 'message_delta': {
            const d = ev.delta || {};
            if (d.stop_reason) lastStopReason = d.stop_reason;
            if (ev.usage) yield { type: 'usage', usage: withGeneration(normalizeUsage(Object.assign({}, baseUsage, ev.usage))) };
            if (d.stop_reason && !doneEmitted) {
              doneEmitted = true;
              yield withDrops({ type: 'done', finishReason: normalizeFinish(d.stop_reason) });
            }
            return;
          }
          case 'message_stop':
            if (!doneEmitted) {
              doneEmitted = true;
              yield withDrops({ type: 'done', finishReason: normalizeFinish(lastStopReason || 'stop') });
            }
            return;
          default:
            return;
        }
      }

      try {
        let sawSentinel = false;                     // the protocol's own end-of-stream marker
        while (!sawSentinel) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let nl;
          while ((nl = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, nl);
            buf = buf.slice(nl + 1);
            const p = parseLine(line);
            if (!p) continue;
            if (p.done) { sawSentinel = true; break; }
            yield* emitFrom(p.json);
          }
        }
        if (!sawSentinel) {
          buf += dec.decode();
          if (buf.trim()) {
            const p = parseLine(buf);
            if (p && p.done) sawSentinel = true;
            else if (p && p.json) yield* emitFrom(p.json);
          }
        }
        // STREAM-END TRUTH (truthful-telemetry law): always emit exactly ONE terminal event, and say honestly
        // whether the stream really ENDED or merely stopped arriving. A clean mid-generation FIN yields neither
        // a `message_stop` (which sets doneEmitted) nor a sentinel; the loop cannot otherwise tell that apart
        // from a finished answer, so it shipped the fragment as a completed — and $0 — delivery.
        if (!doneEmitted) yield withDrops({ type: 'done', finishReason: null, truncated: !sawSentinel });
      } catch (e) {
        if (isAbort(e, req.signal)) return;
        throw e;
      }
    }

    async function requestWithRetry(body, signal, maxRetries) {
      // maxRetries: the loop may LOWER this ladder (req.preStreamRetries = 0 once it owns the pacing — provider.js).
      // `waited` is the backoff actually spent; the exhaustion marker reports it so the loop counts it, not repeats it.
      const retries = (maxRetries == null) ? RETRY_DELAYS.length : maxRetries;
      let waited = 0;
      for (let attempt = 0; ; attempt++) {
        if (signal && signal.aborted) throw abortError();
        let res;
        // Fresh connect guard per attempt; disarmed the instant the fetch settles so the ceiling can't abort
        // the streaming body (a connect expiry rejects as a `timeout`, a user-cancel as AbortError).
        const guard = timeouts.connectGuard(signal);
        try {
          res = await dial('/messages', {
            method: 'POST',
            headers: headerBag(key, null, betasFor(body)),
            body: wireJson(body),
            signal: guard.signal
          });
        } catch (e) {
          if (isAbort(e, signal)) throw e;
          provider.runtime.stampRequestHost(e, baseUrl);   // a TLS/socket cause names no host: say which one we dialled
          // a TLS rejection or a crash in our own request code cannot heal by re-sending: fail fast, unmarked
          const failure = classifyApiError(e, { model: body.model });   // unreachable: one retry (its retryBudget), then name the host
          if (!failure.retryable) throw e;
          if (attempt < provider.runtime.retryLimit(failure, retries)) { const wait = provider.runtime.retryDelay(failure, attempt, RETRY_DELAYS); waited += wait; await delay(wait, signal); continue; }
          throw provider.runtime.markPreStreamRetriesExhausted(e, { attempts: attempt + 1, waitedMs: waited });
        } finally {
          guard.disarm();
        }
        if (res.ok && res.body) return res;
        // The body is read ONCE, as text, through the idle watchdog and the caller's Stop (provider.runtime.readErrorBody):
        // a stalled error body ignored Stop for up to 300 s. Only a JSON error's own words are quoted. A non-JSON page (a
        // proxy's 503 "... reset reason: connection reset") keeps the status text: the browser's error copy reads
        // transport and policy words before the status (friendlyerror kindFromRaw), so its prose would be told as a
        // dropped connection or a content block the harness cannot prove.
        const eb = await provider.runtime.readErrorBody(res, { signal, url: baseUrl, tag: 'providers.anthropic' });
        const errBody = eb.parsed ? eb.data : null;
        let detail = eb.parsed ? ((errBody && errBody.error && (errBody.error.message || errBody.error.type)) || JSON.stringify(errBody)) : (res.statusText || '');
        if (eb.stalled) detail += ' (error body did not finish)';
        const err = new Error('anthropic http ' + res.status + ' - ' + detail);
        err.status = res.status;
        err.headers = res.headers;
        /* KEEP THE PROVIDER'S ERROR BODY (same law as codex.js). The message above keeps only error.message, but the
           classifier's decisive signal can be the typed error ({error:{type:'overloaded_error'|'rate_limit_error'|…}});
           dropping the body left errorClass reading prose. The message stays the adapter's own sentence (label +
           status — what the UI routes on; err.ownMessage tells errorClass so); the body rides alongside for its type. */
        if (errBody && typeof errBody === 'object') { err.body = errBody; err.ownMessage = true; }
        const cls = classifyApiError(err, { model: body.model });
        err.transient = cls.retryable;
        if (cls.retryable && attempt < retries) { const wait = Math.min(60000, Math.max(RETRY_DELAYS[attempt], cls.retryAfterMs || 0)); waited += wait; await delay(wait, signal); continue; }
        throw cls.retryable ? provider.runtime.markPreStreamRetriesExhausted(err, { attempts: attempt + 1, waitedMs: waited }) : err;
      }
    }

    async function loadCatalog() {
      // ONLY a NON-EMPTY catalog is a cache hit. A failed boot probe stores [], which is TRUTHY — so this
      // returned the empty array forever and maybeRewarmCatalog(), added precisely because "an empty catalog
      // stays empty forever", could never re-fetch through it. One offline launch then permanently zeroed
      // priceOf() (every turn 'unpriced' -> the ledger records $0 and the day/global caps never fire) and
      // contextLimit() (no auto-compaction threshold). openrouter.js has always had this guard.
      if (catalog && catalog.length) return catalog;
      if (!catalogPromise) {
        catalogPromise = (async () => {
          const list = await fetchList(true);
          const version = shared ? shared.share(list) : 0;   // a live list: kept for this key, its windows noted
          if (version) adoptedVersion = version;
          return list;
        })();
      }
      catalog = await catalogPromise;
      if (!catalog.length) catalogPromise = null;
      return catalog;
    }
    // One live /models read. `own` = this instance's read, which keeps the refusal status / network error the key check
    // reports; the cache's background read leaves them alone. [] on any failure.
    async function fetchList(own) {
      let res = null;
      try {
        if (own) { catalogStatus = 0; catalogError = null; }
        res = await dial('/models', { headers: headerBag(key, 'application/json') });
        if (!res.ok) { if (own) catalogStatus = Number(res.status) || 0; return []; }
        const j = await res.json();
        const raw = Array.isArray(j.data) ? j.data : (Array.isArray(j.models) ? j.models : []);
        return raw.map(normalizeModel).filter(Boolean);
      } catch (e) { if (!res && own) catalogError = e; return []; }
    }
    function sharedList() { return fetchList(false); }   // the cache's background load
    async function listModels() { return (await loadCatalog()).map(m => Object.assign({}, m)); }
    function catalogHttpStatus() { return catalogStatus; }
    function catalogFetchError() { return catalogError; }
    function findModel(id) {
      adoptShared();
      const m = catalog ? catalog.find(x => x.id === id) : null;
      // a warm list without this id (a model released after it loaded): one throttled refresh can find it
      if (!m && id && shared && catalog && catalog.length) shared.ensure({ miss: true });
      return m;
    }
    // Learn the window before a run is built (catalog-cache.js runWindow bounds the wait): this key's shared list, else
    // ONE deduped load of it (none while the endpoint is in its failure back-off). Resolves to the catalog it has.
    async function warmCatalog() {
      adoptShared();
      if (catalog && catalog.length) { maybeRewarmCatalog(); return catalog; }
      if (shared && shared.shared) {
        if (shared.inBackoff()) return catalog || [];
        await shared.load();
        adoptShared();
        return catalog || [];
      }
      return loadCatalog();
    }
    // First known source wins, none invented: the catalog row, what this endpoint reported to any instance, an explicit
    // default, 0 (unknown).
    function contextLimit(id) {
      const m = findModel(id);
      if (m && m.context_length) return m.context_length;
      return (shared && shared.windowFact(id)) || defaultContext;
    }
    // Anthropic's API never reports a price, and returning null here left spentUsd at 0.00 for the whole run
    // — which silently disabled the per-run spend ceiling and the day/global pools (loop.js only stops when
    // spentUsd crosses the cap). Resolved off the dated list-rate table, independent of catalog warm state so
    // the cap works from the first turn; an unrecognized model still returns null and stays 'unpriced'.
    function priceOf(id) { return prices.priceOf('anthropic', id); }
    // the most output one call can bill (provider.js outputLimit): the max_tokens this adapter sends a request that names
    // none — Anthropic requires one, so it is always known (the catalog's, a configured one, or the 32000 fallback)
    function outputLimit(id) { return resolveMaxTokens({ model: id }); }
    function supportsTools(id) { const m = findModel(id); return m ? m.supportsTools : true; }
    // Resolved from the model NAME, not the warm catalog: /v1/models publishes no capability data, and the
    // dock asks this before a catalog fetch has necessarily landed.
    function reasoningEfforts(id) { return effortsFor(id); }
    /* effortAsSent(id, perRequest, req?) -> the effort a request for `id` carrying `perRequest` (falsy: none of its own) puts
       on the wire, read off applyThinking itself: what every station record of an Anthropic call names (index.js
       effortAsRun), never the dial (Opus 5.5 always thinks: none and minimal go out as low). Adaptive thinking: its
       output_config.effort; legacy manual thinking: the level its budget was chosen for; OFF: 'none' ({type:'disabled'},
       Sonnet 5.5's {type:'between_tools'}, and a legacy model sent no thinking, its off). null = nothing was sent (a
       non-Claude model on an Anthropic-shaped endpoint): it ran on the endpoint's own default. `req` (optional) carries the
       request's own output ceiling, which can leave a legacy budget no room to think. */
    function effortAsSent(id, perRequest, req) {
      const body = { model: id, max_tokens: resolveMaxTokens(Object.assign({}, req, { model: id })) };
      applyThinking(body, { reasoningEffort: perRequest });
      const t = body.thinking;
      if (!t) return isClaude(id) ? 'none' : null;
      if (t.type === 'adaptive') return body.output_config.effort;
      if (t.type === 'enabled') return effortFor(id, perRequest);
      return 'none';
    }

    // `asked` on the result: the URL(s) this check asked, so a refusal can say where it went (#190)
    async function verifyCredential(o) {
      let mine = [(rootFound.get(baseUrl) || roots[0]) + '/models'];   // what a request that never got an answer was sent to
      const viaRoot = async (url, init) => { const res = await dial('/models', init); mine = askedOf.get(res) || mine; return res; };
      const result = await provider.verifyResponse(viaRoot, baseUrl + '/models', { headers: headerBag(key, 'application/json'), signal: o && o.signal },
        j => (Array.isArray(j.data) ? j.data : []).map(normalizeModel).filter(Boolean), !!key, classifyApiError);
      return Object.assign(result, { asked: mine });
    }
    /* WHERE A READ CAN LAND AFTER A HISTORY EDIT (W2.1, history-edit.js readFloor): every request this adapter caches
       carries explicit breakpoints (buildBody: the static prefix, the sliding tail, and with cache TTL 'mixed' the end of
       history), so a read lands only on one of them. system 'prefix': beside a tool anchor only the cache-stable prefix
       of a split system is anchored (TOOL ANCHOR); 'all': every system block is. Read per call, like the stamping. */
    function cacheAnchors() { return { history: cacheTtl.anchorsHistory(cacheTtl.mode()), system: toolAnchorOn() ? 'prefix' : 'all' }; }
    /* A PAID FOLD CAN READ THE RUN'S OWN PREFIX HERE (W2.7, history-edit.js prefixFold). A request that repeats the run's
       last one and appends to it reads the cache up to the anchors that request wrote (buildBody carries them over), for
       as long as a tail anchor's entry lives; a tool the reply names is only streamed to the caller. Not for a model of a
       third-party Anthropic-compatible endpoint (what it caches is unknown), and not with caching switched off. */
    function prefixFold(model) { return (!CACHE_OFF && isClaude(model)) ? { ttlMs: cacheTtl.tailTtlMs(cacheTtl.mode()) } : null; }
    /* PRESERVED THINKING IS THE LOOP'S TO KEEP CONSISTENT (W1.7): on these models a history edit unbinds every block at or
       after it, so the loop's request view (history-edit.js makeRequestView) strips exactly those, once, instead of
       replaying them into a drop cascade. Asked per model; the rescue below still covers anything this list misses. */
    /* NATIVE DEFERRAL (W2.4): nativeDefer(model) is the support check; deferredToolsKey(req) is what the loop asks before
       each request (null = the old path). Only this adapter declares them: every other route keeps the append. */
    return { stream, listModels, verifyCredential, warmCatalog, catalogHttpStatus, catalogFetchError, contextLimit, outputLimit, priceOf, supportsTools, reasoningEfforts, bindsThinking, effortAsSent, cacheAnchors, nativeDefer, deferredToolsKey, prefixFold };
  }

  return { makeAnthropicProvider, _internals: { messagesToAnthropic, toAnthropicTools, normalizeUsage, normalizeModel, cleanBaseUrl, rootCandidates, rootFound, headerBag, firstUnbound, deferRefused } };
});
