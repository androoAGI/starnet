/* sidecar/providers/codex.js — the ONLY module that knows the OpenAI Codex (ChatGPT-subscription) wire.
   Implements the LLMProvider seam (provider.js): stream(req) -> AsyncIterable<HarnessEvent>, plus
   listModels / contextLimit / priceOf / supportsTools. `fetch` is INJECTED (Node global in the host, a
   fake Response in tests).

   IMPORTANT — this is a DIFFERENT wire than openrouter.js. Inference goes to OpenAI's *Responses* API
   (chatgpt.com/backend-api/codex/responses), not chat/completions. So two things differ:
     · REQUEST: chat-style `messages` are converted to Responses `input[]` items — the system prompt is
       lifted into `instructions`, user/assistant turns become typed-content messages (input_text /
       output_text), assistant tool calls become `function_call` items, and tool results become
       `function_call_output` items. Tools are the Responses function-tool schema.
     · STREAM: the SSE event types are `response.output_text.delta`, `response.function_call_arguments.*`,
       `response.output_item.added/done`, `response.completed`, `response.failed` — NOT `choices[].delta`.
   We normalize both back to the SAME HarnessEvent stream the proven loop already consumes, so nothing
   downstream of the provider seam changes.

   Auth is an OAuth access_token (a JWT), passed as `Authorization: Bearer …` — there is no API key. The
   token's freshness (refresh before expiry) is the sidecar's job; this module uses what it's given, with
   ONE recovery seam: on an HTTP 401 the SERVER is the authority on expiry — the sidecar's local-clock
   check can pass while the token is dead (clock skew, an exp claim we couldn't read), which stranded a
   real user in a "token is expired" loop that Settings still called VERIFIED (2026-08-10). So when the
   caller injects opts.renewToken (async, returns a fresh access_token), a 401 triggers ONE renew+retry
   before the error is surfaced. No renewToken injected = byte-identical to the old behavior. */
'use strict';
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./provider.js'), require('./errorClass.js'), require('./toolschema.js'));
  else { root.SK = root.SK || {}; root.SK.providers = root.SK.providers || {}; root.SK.providers.codex = factory(root.SK.providers.provider, root.SK.providers.errorClass, root.SK.providers.toolschema); }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (provider, errorClass, toolschema) {
  'use strict';
  // every request body goes out through the one serializer that never sends half an emoji (wire-json.js)
  const wireJson = (typeof require === 'function') ? require('./wire-json.js').wireJson : (v) => JSON.stringify(v);

  const normalizeFinish = provider.normalizeFinish;
  const classifyApiError = errorClass.classifyApiError;
  const timeouts = provider.timeouts;
  const isAbort = provider.runtime.isAbort;
  const delay = provider.runtime.abortableDelay;
  // failopen.note — the tagged SYNC swallow (per-tag count + throttled warn): a fail-open catch must never be invisible.
  const { note: failNote } = (typeof require === 'function') ? require('../failopen.js') : { note: function (tag, e) { console.warn('[failopen] ' + tag + ':', (e && e.message) || e); } };
  const BASE = 'https://chatgpt.com/backend-api/codex';

  // The ChatGPT-account Codex backend exposes its OWN model list (DIFFERENT from the public OpenAI API
  // catalog) and the lineup drifts — slugs like gpt-5.1-codex* that the Codex CLI's public catalog still
  // lists are 400-rejected by the OAuth backend ("model is not supported when using Codex with a ChatGPT
  // account"). So the real list is DISCOVERED live (listModels -> GET /models, per the reference harness' codex model discovery); this
  // static list is only the OFFLINE FALLBACK. All
  // Codex models are tool-capable; a subscription is flat-rate, so per-token price is null (cost = $0).
  const CLIENT_VERSION = '1.0.0';   // chatgpt.com/backend-api/codex/models?client_version=…
  // Each of these exposes at least the four levels low/medium/high/xhigh (no 'none', no 'minimal'); a live list says more. The
  // Codex CLI's "Fast mode" is just the 'low' level surfaced as a variant — there is no separate fast slug.
  // Read off a live ChatGPT account's own list on 2026-12-23: names, windows, levels and the level each starts on. It states no
  // output limit; 128000 is the one the rows before these carried. The four before them (gpt-5.5, 5.4, 5.4-mini, 5.3-codex-spark)
  // had left it: OpenAI retired GPT-5.5 for ChatGPT sign-ins on 2026-10-14 (API keys keep it) and names GPT-6.2 Sol instead.
  const CODEX_EFFORT_LIST = ['low', 'medium', 'high', 'xhigh'];
  const STATIC_MODELS = [
    { id: 'gpt-6.2-sol',   displayName: 'GPT-6.2 Sol',   context_length: 500000, max_completion_tokens: 128000, supportsTools: true, reasoningEfforts: CODEX_EFFORT_LIST.slice(), defaultReasoningLevel: 'low' },
    { id: 'gpt-6.3-astra', displayName: 'GPT-6.3 Astra', context_length: 272000, max_completion_tokens: 128000, supportsTools: true, reasoningEfforts: CODEX_EFFORT_LIST.slice(), defaultReasoningLevel: 'medium' },
    { id: 'gpt-6.1-terra', displayName: 'GPT-6.1 Terra', context_length: 500000, max_completion_tokens: 128000, supportsTools: true, reasoningEfforts: CODEX_EFFORT_LIST.slice(), defaultReasoningLevel: 'low' },
    { id: 'gpt-6-luna',    displayName: 'GPT-6 Luna',    context_length: 272000, max_completion_tokens: 128000, supportsTools: true, reasoningEfforts: CODEX_EFFORT_LIST.slice(), defaultReasoningLevel: 'medium' }
  ];
  const DEFAULT_MODEL = 'gpt-6.2-sol';

  const RETRY_DELAYS = [400, 1200];   // up to 2 pre-stream retries (no jitter -> determinism)

  /* THE PROVIDER'S OWN FACTS STAY ON THE FAILURE (#158). "Your ChatGPT plan allowance is used up" was reported while the
     account's page showed 96% and 81% left, and nothing kept could say why: the sentence keeps only error.message, the
     code rides in a body the page never sees, and the usage headers of the refusing answer were read for the meter and
     dropped. A refusal now carries, in the message the diagnostics ring stores: its code, type, plan, stated reset, and
     every x-codex usage figure on that same answer (a per-model meter included, whatever it is named). Allowlisted names
     and slug/number values only: never free text, never the credit balance. friendlyerror.js reads this block.
     THE BLOCK IS CAPPED, AND THE WORST METER SURVIVES IT: the page says "the meters show room" from what is here, so
     when there are too many headers the used-percent figures go in first, fullest first, and the rest fill what is left.
     They are written in the order they arrived. */
  const FACT_SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/;
  const USAGE_HEADER = /^x-codex-([a-z0-9-]{1,60}-(?:used-percent|window-minutes|reset-after-seconds)|active-limit|limit-name)$/;
  const PROVIDER_FACTS_MAX = 16;
  function providerFacts(error, headers) {
    const e = error && typeof error === 'object' ? error : {};
    const facts = [];
    for (const [name, value] of [['code', e.code], ['type', e.type], ['plan', e.plan_type], ['resets_in_seconds', e.resets_in_seconds]]) {
      if ((typeof value === 'string' || typeof value === 'number') && FACT_SLUG.test(String(value)) && String(value) !== 'error') facts.push(name + '=' + value);
    }
    if (headers && typeof headers.forEach === 'function') {
      const usage = [];
      headers.forEach((value, key) => {
        const m = USAGE_HEADER.exec(String(key).toLowerCase());
        if (m && FACT_SLUG.test(String(value))) usage.push({ at: usage.length, fact: m[1] + '=' + value, used: /-used-percent$/.test(m[1]) ? Number(value) : null });
      });
      const rank = u => (u.used == null ? -1 : (isFinite(u.used) ? u.used : Infinity));   // a meter that cannot be read cannot show room
      const kept = usage.slice().sort((a, b) => rank(b) - rank(a) || a.at - b.at).slice(0, Math.max(0, PROVIDER_FACTS_MAX - facts.length));
      for (const u of kept.sort((a, b) => a.at - b.at)) facts.push(u.fact);
    }
    return facts.length ? ' [provider: ' + facts.join('; ') + ']' : '';
  }

  // ---- request building: chat messages -> Responses input items --------------------------------------

  // Multimodal-safe text part. Responses rejects input_text inside an assistant message and output_text
  // inside a user message, so the part type follows the role.
  function textPart(role, text) { return { type: role === 'assistant' ? 'output_text' : 'input_text', text: String(text == null ? '' : text) }; }

  function contentToParts(content, role) {
    if (content == null) return [];
    if (typeof content === 'string') return content ? [textPart(role, content)] : [];
    if (Array.isArray(content)) {
      const out = [];
      for (const p of content) {
        if (typeof p === 'string') { if (p) out.push(textPart(role, p)); continue; }
        if (!p || typeof p !== 'object') continue;
        if (p.type === 'text' || p.type === 'input_text' || p.type === 'output_text') { out.push(textPart(role, p.text || '')); continue; }
        if (p.type === 'image_url' || p.type === 'input_image') {
          const url = (p.image_url && (p.image_url.url || p.image_url)) || p.url || '';
          if (url) out.push({ type: 'input_image', image_url: url });
        }
      }
      return out;
    }
    return [textPart(role, String(content))];
  }

  // Lift the leading system message into `instructions`; return { instructions, rest }.
  function extractInstructions(messages) {
    let instructions = '';
    let rest = messages || [];
    if (rest.length && rest[0] && rest[0].role === 'system') {
      instructions = String(rest[0].content == null ? '' : rest[0].content).trim();
      rest = rest.slice(1);
    }
    return { instructions, rest };
  }

  /* Chat-shaped messages -> Responses input items. The transcript arrives PAIRED: buildBody runs the one shared pre-send
     normalization first (provider.js prepareWireMessages -> repairToolPairs), which gives every call its result directly
     after its batch, turns an orphaned or duplicate result into labelled user text ("[recovered tool result …]"), stubs a
     call whose result never landed ("[interrupted — …]") and mints an id for a call that arrived with none. The Responses
     backend 400s a function_call_output with no function_call ("No tool call found for function call output with call_id
     …", the 2026-08-25 Telegram loop) and a call with no output, and that shared pass is what keeps both out.
     This wire used to run a second pairing pass of its own here (2026-08-25, before the shared pass existed); the
     provider-conformance-suite (2026-10-27) deleted it, and test/provider.codex.pairing.test.js pins the same invariants
     through the whole wire instead. */
  /* KEEP THE MODEL'S REASONING BETWEEN TOOL STEPS (model-quality audit 2026-11-30; STARNET_CODEX_REASONING_REPLAY). The body
     asks for reasoning.encrypted_content, but with store:false the backend keeps nothing: unless the reasoning items come back
     in `input`, every tool step starts the model's thinking over (the Codex CLI hands them back). With the switch on, the stream
     parks each finished reasoning item on its assistant turn (msg.reasoning, a codex_reasoning block: the loop treats it as
     opaque) and the next request replays it right before that turn's message and calls, as the CLI does: type, summary and
     encrypted_content, never the item id (with store:false an id names an item the backend never kept). A block from another
     model is never replayed (a fallback or a model change mid-run). Off (unset, blank, '0'): nothing is captured or sent and
     every body is byte-identical to before. */
  function codexReplayOn(env) {
    const e = env || ((typeof process !== 'undefined' && process.env) ? process.env : {});
    const raw = e.STARNET_CODEX_REASONING_REPLAY != null ? e.STARNET_CODEX_REASONING_REPLAY : e.SKYNET_CODEX_REASONING_REPLAY;
    return /^(1|true|yes|on)$/i.test(String(raw == null ? '' : raw).trim());
  }
  function reasoningItemsOf(msg, model) {
    if (!msg || !Array.isArray(msg.reasoning) || !model) return [];
    const out = [];
    for (const b of msg.reasoning) {
      if (!b || b.type !== 'codex_reasoning' || b.model !== model || typeof b.encrypted_content !== 'string' || !b.encrypted_content) continue;
      out.push({ type: 'reasoning', summary: Array.isArray(b.summary) ? b.summary : [], encrypted_content: b.encrypted_content });
    }
    return out;
  }
  function messagesToInput(messages, replayModel) {
    const input = [];
    for (const msg of (messages || [])) {
      if (!msg || typeof msg !== 'object') continue;
      const role = msg.role;
      if (role === 'tool') {
        input.push({ type: 'function_call_output', call_id: String(msg.tool_call_id || msg.call_id || ''), output: String(msg.content == null ? '' : msg.content) });
        continue;
      }
      if (role === 'assistant') {
        if (replayModel) for (const r of reasoningItemsOf(msg, replayModel)) input.push(r);
        const parts = contentToParts(msg.content, 'assistant');
        if (parts.length) input.push({ role: 'assistant', content: parts });
        if (Array.isArray(msg.tool_calls)) {
          for (const tc of msg.tool_calls) {
            const fn = (tc && tc.function) || {};
            input.push({
              type: 'function_call',
              call_id: String((tc && tc.id) || fn.call_id || ''),
              name: fn.name || '',
              arguments: typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments || {})
            });
          }
        }
        continue;
      }
      // user, and a later leading system message (projectRoles 'native' leaves the leading block system; only the first
      // one is lifted into `instructions`) -> a user message
      input.push({ role: 'user', content: contentToParts(msg.content, 'user') });
    }
    return input;
  }

  function toResponsesTools(tools) {
    if (!tools || !tools.length) return null;
    const out = [];
    for (const item of tools) {
      const fn = (item && item.function) || {};
      const name = fn.name;
      if (typeof name !== 'string' || !name.trim()) continue;
      // sanitizeKeys: property names every wire accepts; the model's args are mapped back on the way in (stream()).
      out.push({ type: 'function', name: name, description: fn.description || '', strict: false, parameters: toolschema.sanitizeKeys(fn.parameters) || { type: 'object', properties: {} } });
    }
    return out.length ? out : null;
  }
  /* PROMPT-CACHE ROUTING (2026-10-17, token-burn audit). The Codex backend serves a cached prefix only to a request
     that names a cache route. Measured live, 4 identical-prefix calls of a 21k-token StarNet request on gpt-5.6-sol:
       no route ............................. 0 cached tokens on every call
       body prompt_cache_key only ........... 0 cached on every call (this backend ignores it)
       session_id header only ............... 20,864 of 21,046 (99%) from call 2
       both (what the Codex CLI sends) ...... 99% from call 2
     So the `session_id` HEADER is the load-bearing half; the body key rides along for parity. Without either, every
     turn of every run was billed as fresh input against the ChatGPT plan.
     The route is a hash of (ChatGPT account + model + the byte-stable system prefix): the turns of a run and the
     next message of a conversation share it. Tool NAMES are not in it, so a tool.search reveal mid-run does not move
     the route, and the per-conversation tail after cacheSystemPrefix does not split it. The account salt keeps a
     fixed background-pass prompt (identical on every install) from sharing one route across accounts.
     req.promptCacheKey, when a caller has a better identity, wins. Carries no content: a 128-bit hash in uuid shape. */
  function hash128(s) {
    let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
    for (let i = 0; i < s.length; i++) {
      const k = s.charCodeAt(i);
      h1 = h2 ^ Math.imul(h1 ^ k, 597399067); h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
      h3 = h4 ^ Math.imul(h3 ^ k, 951274213); h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
    }
    h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067); h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
    h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213); h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
    h1 ^= (h2 ^ h3 ^ h4); h2 ^= h1; h3 ^= h1; h4 ^= h1;
    return [h1, h2, h3, h4].map(h => (h >>> 0).toString(16).padStart(8, '0')).join('');
  }
  // The ChatGPT account a Codex access token belongs to (its JWT's auth claim), '' when it is not a readable JWT.
  function tokenAccount(tok) {
    const parts = String(tok || '').split('.');
    if (parts.length !== 3 || !parts[1]) return '';
    try {
      const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const json = (typeof Buffer !== 'undefined') ? Buffer.from(b64, 'base64').toString('utf8') : decodeURIComponent(escape(atob(b64)));
      const p = JSON.parse(json) || {};
      const auth = p['https://api.openai.com/auth'] || {};
      return String(auth.chatgpt_account_id || auth.chatgpt_user_id || p.sub || '');
    } catch (e) { failNote('codex.cache-account', e); return ''; }   // value default: an unsalted route still caches
  }
  function promptCacheKey(req, body, account) {
    const explicit = req && typeof req.promptCacheKey === 'string' ? req.promptCacheKey.trim() : '';
    // trimmed like body.instructions (extractInstructions): a prefix opening on whitespace never matched, and the route fell back to the
    // whole prompt, learned tail included
    const stable = req && typeof req.cacheSystemPrefix === 'string' ? req.cacheSystemPrefix.trim() : '';
    const prefix = (stable && body.instructions.indexOf(stable) === 0) ? stable : body.instructions;
    const seed = explicit ? 'key\n' + (account || '') + '\n' + explicit
      : 'prefix\n' + (account || '') + '\n' + body.model + '\n' + prefix;
    const h = hash128(seed);
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20, 32);
  }

  const DEFAULT_REASONING_EFFORT = 'medium';   // the Codex CLI's own default (model-quality audit 2026-11-30: at low a model often reasons not at all)
  function normalizeCodexReasoningEffort(value) {
    const key = String(value || DEFAULT_REASONING_EFFORT).trim().toLowerCase().replace(/[\s_-]+/g, '');
    const map = {
      off: 'none', none: 'none', no: 'none', disabled: 'none',
      min: 'low', minimal: 'low',
      low: 'low',
      med: 'medium', mid: 'medium', medium: 'medium',
      high: 'high',
      extra: 'xhigh', xtra: 'xhigh', extrahigh: 'xhigh', xhigh: 'xhigh', max: 'xhigh'
    };
    return map[key] || DEFAULT_REASONING_EFFORT;
  }

  function makeCodexProvider(opts) {
    opts = opts || {};
    const doFetch = opts.fetch || (typeof fetch !== 'undefined' ? fetch : null);
    if (!doFetch) throw new Error('codex provider requires fetch (Node 18+) or opts.fetch');
    let token = opts.token || '';   // mutable: a 401-triggered renew swaps in the fresh access_token
    const renew = (typeof opts.renewToken === 'function') ? opts.renewToken : null;
    const baseUrl = (opts.baseUrl || BASE).replace(/\/$/, '');
    const reasoningEffort = normalizeCodexReasoningEffort(opts.reasoningEffort || DEFAULT_REASONING_EFFORT);
    // read once per adapter (one per run), so a run never changes form midway; opts.reasoningReplay is the tests' override
    const replayReasoning = (opts.reasoningReplay != null) ? opts.reasoningReplay === true : codexReplayOn();
    // WINDOW FACTS (providers/catalog-cache.js, attached by the factory). The account's live list reports each slug's
    // context_window, and a run's adapter never lists: the window the dock's listing saw answers contextLimit instead of
    // a flat 272000. No list is shared (a token is one account), only the window each slug REPORTED. Absent = as before.
    const facts = (opts.catalogCache && typeof opts.catalogCache.bind === 'function')
      ? opts.catalogCache.bind({ scope: null, endpoint: baseUrl }) : null;
    // THE EFFORT A REQUEST CARRIES (buildBody and effortAsSent read this one function): its own, else the one this adapter
    // was built with, in the Responses API's words. Every request on this wire carries a reasoning.effort.
    const effortFor = perRequest => normalizeCodexReasoningEffort(perRequest || reasoningEffort);

    function buildBody(req) {
      // ONE pre-send normalization (provider.js prepareWireMessages): a well-formed transcript is untouched; a malformed
      // one arrives paired (messagesToInput relies on it). Then the ONE role projection (projectRoles 'native').
      const { instructions, rest } = extractInstructions(provider.projectRoles(provider.prepareWireMessages(req.messages || [], 'codex'), 'native'));
      const effort = effortFor(req.reasoningEffort);
      const model = req.model || DEFAULT_MODEL;
      const body = {
        model,
        instructions: instructions || 'You are a helpful assistant.',
        input: messagesToInput(rest, (replayReasoning && effort !== 'none') ? model : ''),
        store: false,
        stream: true,
        reasoning: { effort, summary: 'auto' }
      };
      // Ask the backend to echo encrypted reasoning so multi-turn chains stay coherent when thinking is enabled.
      if (effort !== 'none') body.include = ['reasoning.encrypted_content'];
      const tools = toResponsesTools(req.tools);
      if (tools) { body.tools = tools; body.tool_choice = 'auto'; body.parallel_tool_calls = true; }
      body.prompt_cache_key = promptCacheKey(req, body, tokenAccount(token));
      return body;
    }

    // A tool advertised under sanitized property keys gets its args mapped back to the declared names before
    // the loop sees them; with no such tool this is the raw stream itself.
    function stream(req) { return toolschema.withRestoredArgKeys(wireStream(req), req && req.tools); }

    async function* wireStream(req) {
      const body = buildBody(req);
      let res;
      try { res = await requestWithRetry(body, req.signal, provider.runtime.preStreamRetries(req, RETRY_DELAYS.length)); }
      catch (e) { if (isAbort(e, req.signal)) return; throw e; }
      const reader = timeouts.idleGuardedReader(res.body.getReader(), { signal: req.signal, url: res.url || baseUrl });
      const dec = new TextDecoder();
      let buf = '';

      // Responses streams function calls as discrete output items addressed by `output_index`. Map each
      // index we've seen to a small, dense tool index for the HarnessEvent stream (and remember which
      // were function_call items so we can emit tool_done + compute the finish reason).
      const toolIndexOf = new Map();   // output_index -> harness tool index
      const itemKind = new Map();      // output_index -> 'function_call' | 'message' | 'reasoning'
      const argsLen = new Map();       // output_index -> chars of tool-args already emitted (de-dupe across arg shapes)
      let nextToolIndex = 0;
      let sawToolCall = false;
      let doneEmitted = false;         // exactly one terminal event per stream (see STREAM-END TRUTH below)
      /* WHAT THE SILENT STREAM IS DOING (wait note). Reasoning and tool arguments show the Commander nothing, so the
         wait line read "waiting … (stream open)" whether the model was reasoning or the stream had gone quiet. Each
         change of activity is reported once as a { type:'waiting' } note (the loop's adapter-facts channel) — the
         activity only, never the reasoning summary's text. */
      let activity = '';
      function* noteActivity(next) {
        if (next === activity) return;
        activity = next;
        yield { type: 'waiting', phase: 'streaming', note: next };
      }

      // parse ONE raw SSE line -> a control signal or a JSON event payload. Responses SSE puts the event
      // name on both an `event:` line AND inside `data.type`; we switch on `data.type`.
      function parseLine(line) {
        const t = line.replace(/\r$/, '').trim();
        if (!t || t.charAt(0) === ':') return null;
        if (t.indexOf('data:') !== 0) return null;        // ignore `event:` lines; the type is in the data
        const data = t.slice(5).trim();
        if (data === '[DONE]') return { done: true };
        try { return { json: JSON.parse(data) }; } catch (e) { return null; }
      }

      let generationId = '';
      function withGeneration(usage) { return generationId ? Object.assign({}, usage, { generation_id: generationId }) : usage; }
      function* emitFrom(ev) {
        if (!generationId) { generationId = provider.generationId(ev && ev.response && ev.response.id); if (generationId) yield { type: 'generation', id: generationId }; }
        const type = ev && ev.type;
        if (!type) return;
        switch (type) {
          case 'response.output_text.delta':
            if (typeof ev.delta === 'string' && ev.delta) { yield* noteActivity(''); yield { type: 'text', delta: ev.delta }; }
            return;
          case 'response.output_item.added': {
            const item = ev.item || {};
            const oi = ev.output_index;
            itemKind.set(oi, item.type);
            if (item.type === 'function_call') {
              sawToolCall = true;
              const idx = nextToolIndex++;
              toolIndexOf.set(oi, idx);
              argsLen.set(oi, 0);
              yield { type: 'tool_start', index: idx, id: item.call_id || item.id || ('call_' + idx), name: item.name || '' };
              yield* noteActivity('writing ' + (item.name || 'tool') + ' arguments');
              if (typeof item.arguments === 'string' && item.arguments) { yield { type: 'tool_args', index: idx, chunk: item.arguments }; argsLen.set(oi, item.arguments.length); }
            }
            else if (item.type === 'reasoning') yield* noteActivity('reasoning');
            return;
          }
          case 'response.function_call_arguments.delta': {
            const oi = ev.output_index, idx = toolIndexOf.get(oi);
            if (idx != null && typeof ev.delta === 'string' && ev.delta) { yield { type: 'tool_args', index: idx, chunk: ev.delta }; argsLen.set(oi, (argsLen.get(oi) || 0) + ev.delta.length); }
            return;
          }
          case 'response.function_call_arguments.done': {
            // Some models (e.g. gpt-5.3-codex-spark) SKIP the streaming `.delta` events and deliver the
            // complete arguments only in this terminal event. Emit them iff no fragments were seen — otherwise
            // this is just a stream terminator and re-emitting would duplicate the JSON (-> broken tool call).
            const oi = ev.output_index, idx = toolIndexOf.get(oi);
            if (idx != null && (argsLen.get(oi) || 0) === 0 && typeof ev.arguments === 'string' && ev.arguments) { yield { type: 'tool_args', index: idx, chunk: ev.arguments }; argsLen.set(oi, ev.arguments.length); }
            return;
          }
          case 'response.output_item.done': {
            const oi = ev.output_index;
            // KEEP THE MODEL'S REASONING (STARNET_CODEX_REASONING_REPLAY): a finished reasoning item is parked on this turn
            if (replayReasoning && ev.item && ev.item.type === 'reasoning' && typeof ev.item.encrypted_content === 'string' && ev.item.encrypted_content) {
              yield { type: 'reasoning', block: { type: 'codex_reasoning', model: body.model, summary: Array.isArray(ev.item.summary) ? ev.item.summary : [], encrypted_content: ev.item.encrypted_content } };
              return;
            }
            if (itemKind.get(oi) === 'function_call' && toolIndexOf.has(oi)) {
              const idx = toolIndexOf.get(oi), item = ev.item || {};
              // last-resort fallback: if NOTHING delivered the args (no inline, no delta, no args.done), take
              // them off the completed item so a tool never dispatches with empty arguments.
              if ((argsLen.get(oi) || 0) === 0 && typeof item.arguments === 'string' && item.arguments) { yield { type: 'tool_args', index: idx, chunk: item.arguments }; argsLen.set(oi, item.arguments.length); }
              yield { type: 'tool_done', index: idx };
            }
            return;
          }
          case 'response.completed': {
            const r = ev.response || {};
            if (r.usage) yield { type: 'usage', usage: withGeneration(normalizeUsage(r.usage)) };
            doneEmitted = true;
            yield { type: 'done', finishReason: finishFor(r), truncated: false };
            return;
          }
          case 'response.incomplete': {
            const r = ev.response || {};
            if (r.usage) yield { type: 'usage', usage: withGeneration(normalizeUsage(r.usage)) };
            const reason = (r.incomplete_details && r.incomplete_details.reason) || '';
            doneEmitted = true;
            // an explicit `response.incomplete` is the SERVER stating it stopped early — a known, reported stop
            // (surfaced as finishReason 'length'), not a stream that died in transit.
            yield { type: 'done', finishReason: /max_output_tokens|length/.test(reason) ? 'length' : normalizeFinish('stop'), truncated: false };
            return;
          }
          case 'response.failed': {
            const err = (ev.response && ev.response.error) || ev.error || {};
            const failed = new Error('codex stream failed: ' + (err.message || err.code || 'unknown') + providerFacts(err));
            failed.body = { error: err };   // its code (e.g. usage_limit_reached) is what errorClass decides on
            failed.ownMessage = true;
            throw failed;
          }
          case 'error':
            throw new Error('codex stream error: ' + ((ev.error && ev.error.message) || ev.message || 'unknown') + providerFacts(ev.error || ev));
          default:
            // reasoning summary / reasoning text events: the activity is reported, the text is not
            if (/^response\.reasoning/.test(type)) yield* noteActivity('reasoning');
            return;   // content_part.*, created/in_progress — ignored for the harness stream
        }
      }

      function finishFor(r) {
        if (r && r.status === 'incomplete') {
          const reason = (r.incomplete_details && r.incomplete_details.reason) || '';
          if (/max_output_tokens|length/.test(reason)) return 'length';
        }
        return sawToolCall ? 'tool_calls' : 'stop';
      }

      try {
        let sawSentinel = false;                     // the `data: [DONE]` end-of-stream marker
        while (!sawSentinel) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let nl;
          while ((nl = buf.indexOf('\n')) >= 0) {
            const lineStr = buf.slice(0, nl); buf = buf.slice(nl + 1);
            const p = parseLine(lineStr);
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
        // whether the stream really ENDED or merely stopped arriving. A finished Responses stream carries
        // `response.completed`/`response.incomplete` (both set doneEmitted) and/or the `[DONE]` sentinel; a
        // clean mid-generation FIN carries NEITHER, and the loop cannot otherwise tell it apart from a
        // finished answer — so it shipped the fragment as a completed, $0 delivery.
        if (!doneEmitted) yield { type: 'done', finishReason: null, truncated: !sawSentinel };
      } catch (e) {
        if (isAbort(e, req.signal)) return;
        throw e;
      }
    }

    // POST the responses request, retrying transient failures (429/5xx + network) BEFORE the stream starts.
    // A 401 additionally gets ONE renew+retry through opts.renewToken (see the header comment): the server's
    // "expired" verdict wins over the sidecar's local expiry check. The renew does not consume a transient
    // retry slot — it is a different recovery (new credential, not "wait and hope").
    async function requestWithRetry(body, signal, maxRetries) {
      // maxRetries: the loop may LOWER this ladder (req.preStreamRetries = 0 once it owns the pacing — provider.js).
      // `waited` is the backoff actually spent; the exhaustion marker reports it so the loop counts it, not repeats it.
      const retries = (maxRetries == null) ? RETRY_DELAYS.length : maxRetries;
      let waited = 0;
      let renewed = false;
      for (let attempt = 0; ; attempt++) {
        if (signal && signal.aborted) throw abortError();
        let res;
        // Fresh connect guard per attempt; disarmed the instant the fetch settles so the ceiling can't abort
        // the streaming body (a connect expiry rejects as a `timeout`, a user-cancel as AbortError).
        const guard = timeouts.connectGuard(signal);
        try {
          res = await doFetch(baseUrl + '/responses', {
            method: 'POST',
            headers: {
              'Authorization': 'Bearer ' + token,
              'Content-Type': 'application/json',
              'Accept': 'text/event-stream',
              'OpenAI-Beta': 'responses=experimental',
              'originator': 'codex_cli_rs',
              // the cache route this backend actually honors (measured; see PROMPT-CACHE ROUTING) — the body key alone caches nothing
              ...(body.prompt_cache_key ? { 'session_id': body.prompt_cache_key } : {})
            },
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
        const eb = await provider.runtime.readErrorBody(res, { signal, url: baseUrl, tag: 'providers.codex' });
        const errBody = eb.parsed ? eb.data : null;
        let detail = eb.parsed ? ((errBody && errBody.error && (errBody.error.message || errBody.error.code)) || JSON.stringify(errBody)) : (res.statusText || '');
        if (eb.stalled) detail += ' (error body did not finish)';
        const err = new Error('codex http ' + res.status + ' — ' + detail + providerFacts(errBody && (errBody.error && typeof errBody.error === 'object' ? errBody.error : errBody), res.headers));
        err.status = res.status;
        err.headers = res.headers;
        /* KEEP THE PROVIDER'S ERROR BODY. The message above keeps only error.message, but the classifier's decisive
           signal is error.code: a ChatGPT plan 429 carries code 'usage_limit_reached' — a spent quota that no amount
           of waiting fixes — while its message can read like any rate limit ('Codex quota exceeded'). Dropping the
           body classed it rate_limit, and once the loop's pre-stream ladder rode out transient 429s a spent plan was
           retried for ~100 s before failing. With the body, errorClass reads the code and fails fast (or falls over). */
        // ownMessage: the sentence above (label + status) stays the reported message; the body is read for its code.
        if (errBody && typeof errBody === 'object') { err.body = errBody; err.ownMessage = true; }
        if (res.status === 401 && renew && !renewed) {
          renewed = true;
          try {
            const fresh = await renew(token);
            if (fresh && typeof fresh === 'string') { token = fresh; continue; }
          } catch (renewErr) {
            // A relogin-class renew failure ("Sign in with ChatGPT again") is MORE actionable than the raw
            // 401 — surface it. A transient renew failure (network blip) keeps the honest original 401.
            if (renewErr && renewErr.reloginRequired) throw renewErr;
          }
        }
        const cls = classifyApiError(err, { model: body.model });
        err.transient = cls.retryable;
        if (cls.retryable && attempt < retries) { const wait = Math.min(60000, Math.max(RETRY_DELAYS[attempt], cls.retryAfterMs || 0)); waited += wait; await delay(wait, signal); continue; }
        throw cls.retryable ? provider.runtime.markPreStreamRetriesExhausted(err, { attempts: attempt + 1, waitedMs: waited }) : err;
      }
    }

    function findModel(id) { return STATIC_MODELS.find(m => m.id === id) || null; }

    // The ACCOUNT's real model list — what the Codex backend will actually accept (the whole point: a slug
    // missing here is the one that 400s). GET /models with the bearer token; entries are { slug, visibility,
    // priority, … }. Skip hidden ones, sort by priority (the backend's recommended order), fall back to the
    // curated STATIC_MODELS when offline / no token. Mirrors the reference harness' codex model-fetch flow.
    async function listModels() {
      try {
        let res = await doFetch(baseUrl + '/models?client_version=' + CLIENT_VERSION, {
          headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' }
        });
        // Same 401 recovery seam as requestWithRetry: the server outranks the local expiry check. One renew,
        // one retry; any renew failure just falls through to the curated fallback below (renew errors are
        // surfaced by the RUN path — the catalog must keep its fail-open contract).
        if (res && res.status === 401 && renew) {
          try { const fresh = await renew(token); if (fresh && typeof fresh === 'string') { token = fresh; res = await doFetch(baseUrl + '/models?client_version=' + CLIENT_VERSION, { headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' } }); } }
          catch (_) { /* fall through to the curated fallback */ }
        }
        if (res.ok) {
          const j = await res.json();
          const entries = (j && Array.isArray(j.models)) ? j.models : [];
          const out = [];
          const reported = [];   // only the windows the backend stated (the row's 272000 stand-in teaches nothing)
          for (const it of entries) {
            if (!it || typeof it.slug !== 'string' || !it.slug.trim()) continue;
            const vis = String(it.visibility || '').toLowerCase();
            if (vis === 'hide' || vis === 'hidden') continue;   // backend marks slugs it won't serve to this account
            // Carry the backend's own reasoning-level semantics through so the model dock can render the
            // exact chips (and their descriptions) the account is allowed, not a hardcoded guess.
            const levels = Array.isArray(it.supported_reasoning_levels) ? it.supported_reasoning_levels : [];
            const efforts = [];
            const effortDescriptions = {};
            for (const lv of levels) {
              const eff = lv && typeof lv.effort === 'string' ? lv.effort.trim().toLowerCase() : '';
              if (!eff || efforts.indexOf(eff) >= 0) continue;
              efforts.push(eff);
              if (lv.description) effortDescriptions[eff] = String(lv.description);
            }
            out.push({
              id: it.slug.trim(),
              displayName: it.display_name || undefined,
              description: it.description || undefined,
              context_length: it.context_window || it.max_context_window || 272000,
              max_completion_tokens: it.max_output_tokens || null,
              supportsTools: true, pricing: null,
              reasoningEfforts: efforts.length ? efforts : CODEX_EFFORT_LIST.slice(),
              defaultReasoningLevel: it.default_reasoning_level ? String(it.default_reasoning_level).trim().toLowerCase() : 'medium',
              reasoningLevelDescriptions: Object.keys(effortDescriptions).length ? effortDescriptions : undefined,
              _rank: (typeof it.priority === 'number') ? it.priority : 10000
            });
            reported.push({ id: it.slug.trim(), context_length: Number(it.context_window || it.max_context_window || 0) || 0 });
          }
          if (facts && out.length) facts.noteWindows(reported);
          out.sort((a, b) => (a._rank - b._rank) || a.id.localeCompare(b.id));
          if (out.length) return out.map(({ _rank, ...m }) => m);
        }
      } catch (e) { /* offline / no token -> curated fallback below */ }
      // `fallback: true` is the honesty marker (2026-08-10): these entries prove NOTHING about the account —
      // the live fetch failed. The provider probe reads it so Settings can no longer print VERIFIED off a
      // hardcoded list, and the model dock can label the catalog offline.
      return STATIC_MODELS.map(m => Object.assign({}, m, { pricing: null, fallback: true }));
    }
    // the window the account's live list reported for this slug, else the curated row, else 272000 (the sane default for
    // an unlisted Codex model)
    function contextLimit(id) {
      const live = facts ? facts.windowFact(id) : 0;
      if (live) return live;
      const m = findModel(id);
      return (m && m.context_length) || 272000;
    }
    function priceOf() { return null; }                  // flat-rate subscription -> no per-token price
    function supportsTools(id) { const m = findModel(id); return m ? !!m.supportsTools : true; }   // Codex models are tool-capable; never false-refuse
    // Which reasoning levels a codex model exposes — the static entry's list, or the four-level default.
    function reasoningEfforts(id) { const m = findModel(id); return (m && Array.isArray(m.reasoningEfforts) && m.reasoningEfforts.length) ? m.reasoningEfforts.slice() : CODEX_EFFORT_LIST.slice(); }
    // effortAsSent(id, perRequest) -> the reasoning.effort a request for `id` carrying `perRequest` (falsy: none of its own)
    // puts on the wire: what every station record of a Codex call names (index.js effortAsRun), never the dial it was set to
    // (minimal goes out as low, max as xhigh).
    function effortAsSent(id, perRequest) { return effortFor(perRequest); }

    function verifyCredential(o) {
      return provider.verifyResponse(doFetch, baseUrl + '/models?client_version=' + CLIENT_VERSION,
        { headers: { Authorization: 'Bearer ' + (token || ''), Accept: 'application/json' }, signal: o && o.signal },
        j => (Array.isArray(j.models) ? j.models : []).filter(m => m && typeof m.slug === 'string' && m.slug.trim()).map(m => ({ id: m.slug })), !!token, classifyApiError);
    }
    /* A PAID FOLD CAN READ THE RUN'S OWN PREFIX HERE (W2.7, history-edit.js prefixFold). The Responses backend caches a
       repeated prompt prefix by itself, under the prompt_cache_key every request of a run shares (promptCacheKey: the
       account, the model, the stable instructions), so the run's own request with one message appended reads what its
       last request left; five minutes is the life the vendor documents at the least. A tool the reply names is only
       streamed. What a sign-in plan counts for a cached token is not published: fewer fresh tokens go out, no saving is claimed. */
    function prefixFold() { return { ttlMs: 300000 }; }
    return { stream, listModels, verifyCredential, contextLimit, priceOf, supportsTools, reasoningEfforts, effortAsSent, prefixFold };
  }

  /* #118 (2026-10-15): the ids a listModels() answer proves the ACCOUNT offers, in the backend's priority order. The
     curated offline list (fallback:true) proves nothing about the account, so it yields []. A caller that must name
     a slug this sign-in accepts (the plan's image host, an aux pass) reads this instead of trusting DEFAULT_MODEL. */
  function liveModelIds(models) {
    const out = [];
    for (const m of Array.isArray(models) ? models : []) {
      const id = m && !m.fallback && typeof m.id === 'string' ? m.id.trim() : '';
      if (id && out.indexOf(id) < 0) out.push(id);
    }
    return out;
  }
  // The slug an aux pass names on this sign-in: `pinned` while the account's live list still offers it (an account it
  // already serves never moves to a newer, costlier flagship by itself), the list's top model when the list no longer
  // offers it, and `pinned` again when the list is offline, empty, failed, or silent past timeoutMs (the listing has no
  // abort seam, so a silent one must not hold its caller).
  async function liveDefaultModel(listModels, pinned, timeoutMs) {
    let timer = null;
    const silent = new Promise(resolve => { timer = setTimeout(() => resolve(null), Math.max(1, Number(timeoutMs) || 10000)); });
    try {
      const ids = liveModelIds(await Promise.race([Promise.resolve().then(() => listModels()), silent]));
      return (!ids.length || (pinned && ids.indexOf(pinned) >= 0)) ? pinned : ids[0];
    } catch (e) { failNote('codex.live-default', e); return pinned; }   // value default: the pinned slug is what ran before the live list existed
    finally { clearTimeout(timer); }
  }
  // One live-list read shared by a caller's scope (a run's image host choices). Concurrent asks share the read in
  // flight; only a list that proves something is kept, so a failed read (rejects: the caller records it) or an
  // offline/empty answer is asked again next time.
  function memoLiveModelIds(listModels) {
    let kept = null, pending = null;
    return () => {
      if (kept) return Promise.resolve(kept.slice());
      if (!pending) {
        pending = Promise.resolve().then(() => listModels()).then(models => {
          const ids = liveModelIds(models);
          if (ids.length) kept = ids;
          return ids.slice();
        });
        const clear = () => { pending = null; };
        pending.then(clear, clear);
      }
      return pending;
    };
  }

  // Responses usage uses input_tokens/output_tokens; remap to the prompt_tokens/completion_tokens shape
  // the cost engine + context gauge read. A subscription is flat-rate, so cost is recorded as 0.
  function normalizeUsage(u) {
    u = u || {};
    const inDetails = u.input_tokens_details || {};
    const outDetails = u.output_tokens_details || {};
    const details = { cached_tokens: inDetails.cached_tokens || 0 };
    // input written to the prompt cache, when the response says it (input_tokens_details.cache_write_tokens, GPT-5.6 and
    // later): carried under the adapters' normalized name so the usage receipt counts it. A subscription's cost stays 0.
    const written = Number(inDetails.cache_write_tokens) || 0;
    if (written > 0) details.cache_creation_tokens = written;
    return {
      prompt_tokens: u.input_tokens || 0,
      completion_tokens: u.output_tokens || 0,
      total_tokens: u.total_tokens || ((u.input_tokens || 0) + (u.output_tokens || 0)),
      reasoning_tokens: outDetails.reasoning_tokens || 0,
      prompt_tokens_details: details,
      cost: 0
    };
  }

  return { makeCodexProvider, STATIC_MODELS, DEFAULT_MODEL, DEFAULT_REASONING_EFFORT, liveModelIds, liveDefaultModel, memoLiveModelIds, _internals: { messagesToInput, extractInstructions, toResponsesTools, normalizeUsage, normalizeCodexReasoningEffort, promptCacheKey, tokenAccount } };
});
