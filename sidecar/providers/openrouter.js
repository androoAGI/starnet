/* sidecar/providers/openrouter.js — the ONLY module that knows the OpenRouter wire format.
   Implements the LLMProvider seam (provider.js): stream(req) -> AsyncIterable<HarnessEvent>,
   plus listModels / contextLimit / priceOf. `fetch` is INJECTED (Node global fetch in the host,
   a fake Response in tests) so the same module is testable headlessly.

   SSE handling (verified against OpenRouter, June 2026): skip ':' keep-alive comments, honor the
   '[DONE]' sentinel, buffer partial reads across chunks, and accumulate tool-call argument
   fragments BY INDEX. We DO send `usage:{include:true}`: a streaming response returns token
   counts by default, but the real billed `cost` field is OPT-IN — without this flag usage.cost is
   absent, so SPEND silently reads $0 (only the token tallies move) for any model not in the warmed
   price catalog. With it, the final chunk carries the authoritative billed cost cost.js prefers. */
'use strict';
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./provider.js'), require('./errorClass.js'), require('./toolschema.js'), require('./cache-ttl.js'));
  else { root.SK = root.SK || {}; root.SK.providers = root.SK.providers || {}; root.SK.providers.openrouter = factory(root.SK.providers.provider, root.SK.providers.errorClass, root.SK.providers.toolschema, root.SK.providers.cacheTtl); }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (provider, errorClass, toolschema, cacheTtl) {
  'use strict';
  // every request body goes out through the one serializer that never sends half an emoji (wire-json.js)
  const wireJson = (typeof require === 'function') ? require('./wire-json.js').wireJson : (v) => JSON.stringify(v);

  const classifyApiError = errorClass.classifyApiError;
  const timeouts = provider.timeouts;
  const BASE = 'https://openrouter.ai/api/v1';

  // The OpenRouter /models catalog is key-independent, so it is shared across every per-run
  // provider instance: warmed once (see warmCatalog), it makes priceOf/contextLimit live for all
  // runs without a per-run /models round-trip. Concurrent loads dedupe on CATALOG_PROMISE.
  let CATALOG = null;
  let CATALOG_PROMISE = null;
  // Catalog re-warm throttle: a boot-time /models failure leaves CATALOG empty, which otherwise stays empty
  // forever (priceOf/contextLimit degrade silently). Kick a non-blocking re-fetch at run setup, at most once
  // per REWARM_MIN_MS so a persistently-offline catalog can't hammer /models on every run. Wall time arrives
  // via the caller-injected clock (determinism law — no ambient Date.now in backend logic); with no clock the
  // throttle degrades to "at most one kick per provider instance" (instances are per-run -> at most once/run).
  let CATALOG_REWARM_AT = 0;
  const REWARM_MIN_MS = 5 * 60 * 1000;
  /* CATALOG AGE (providers/catalog-cache.js, attached once at boot through the factory). A warm CATALOG was never
     refreshed: a model OpenRouter listed after boot stayed unknown (window 0, unpriced) for the whole session. With the
     process cache attached, its clock ages CATALOG: past the TTL, or when a warm list lacks an id asked for (once past
     the failure back-off), ONE background refresh runs and the old list answers until a NON-empty one replaces it.
     Every load also feeds the cache's window facts. Absent = exactly as before. */
  let SHARED = null;
  let CATALOG_AT = 0;          // when CATALOG last loaded, on SHARED's clock
  let CATALOG_TRIED_AT = 0;    // when the last background refresh was kicked
  let CATALOG_REFRESHING = null;
  function attachCatalogCache(cache) {
    SHARED = (cache && typeof cache.now === 'function' && typeof cache.isStale === 'function') ? cache : null;
    return SHARED;
  }
  async function fetchCatalogList(doFetch, baseUrl) {
    try {
      const res = await doFetch(baseUrl + '/models', {});
      const j = await res.json();
      return (j.data || []).map(m => ({
        id: m.id,
        name: m.name || m.id,
        context_length: m.context_length || 0,
        max_completion_tokens: (m.top_provider && m.top_provider.max_completion_tokens) || null,
        pricing: m.pricing,
        supported_parameters: Array.isArray(m.supported_parameters) ? m.supported_parameters.slice() : [],
        // the row's word when it lists its parameters (OpenRouter always does); null when it lists none at all — an
        // OpenAI-shaped list (an OpenRouter-compatible proxy, a gateway) says nothing about tools, and false there refused
        // every task as toolless (openai-compatible.js reads the same silence as unknown)
        supportsTools: Array.isArray(m.supported_parameters) ? m.supported_parameters.indexOf('tools') >= 0 : null,
        supportsReasoning: !!(m.supported_parameters && (m.supported_parameters.indexOf('reasoning') >= 0 || m.supported_parameters.indexOf('reasoning_effort') >= 0 || m.supported_parameters.indexOf('include_reasoning') >= 0)),
        reasoningEfforts: normalizeEffortList(m.reasoningEfforts || m.reasoning_efforts || m.supportedReasoningEfforts || m.supported_reasoning_efforts),
        // architecture.input_modalities: true/false when the catalog says, null when it does not (provider.imageInputOf)
        supportsImages: provider.imageInputOf(m)
      }));
    } catch (e) { return []; }
  }
  function stampCatalog(baseUrl, list) {
    if (!SHARED) return;
    CATALOG_AT = SHARED.now();
    SHARED.noteWindows(baseUrl, list);
  }
  let CATALOG_MISS_GAP = 0;    // a miss refresh's gap: the failure back-off, doubling per miss refresh up to the TTL
  function maybeRefreshCatalog(doFetch, baseUrl, miss) {
    if (!SHARED || !CATALOG || !CATALOG.length || CATALOG_REFRESHING) return;
    const now = SHARED.now();
    if (CATALOG_TRIED_AT && now - CATALOG_TRIED_AT < SHARED.failBackoffMs) return;
    if (miss) {
      const gap = CATALOG_MISS_GAP || SHARED.failBackoffMs;
      if (now - Math.max(CATALOG_AT, CATALOG_TRIED_AT) < gap) return;   // an id OpenRouter never lists cannot keep re-fetching it
      CATALOG_MISS_GAP = Math.min(SHARED.ttlMs, gap * 2);
    } else if (!SHARED.isStale(CATALOG_AT)) return;
    CATALOG_TRIED_AT = now;
    CATALOG_REFRESHING = fetchCatalogList(doFetch, baseUrl).then(list => {
      if (list.length) { CATALOG = list; stampCatalog(baseUrl, list); }
    });
    const done = () => { CATALOG_REFRESHING = null; };
    CATALOG_REFRESHING.then(done, done);
  }

  function isAbort(e, signal) {
    // ONLY a real cancellation — never a loose message match, which would mask a genuine provider
    // error (whose text happens to contain "abort") as a clean, empty, "successful" turn.
    return provider.runtime.isAbort(e, signal);
  }

  /* OpenRouter wraps an upstream refusal as "Provider returned error" and puts the upstream's OWN words in
     error.metadata.raw. Keep them (bounded): they are what tells a region refusal or an upstream rate limit apart
     from a rejected key. The message head stays error.message, so existing routing keeps matching. */
  function errorDetail(e, fallback) {
    const msg = String((e && e.message) || fallback || '');
    const raw = e && e.metadata && e.metadata.raw;
    const rawText = raw == null ? '' : (typeof raw === 'string' ? raw : JSON.stringify(raw));
    return rawText && msg.indexOf(rawText) < 0 ? msg + ' — ' + rawText.slice(0, 400) : msg;
  }

  const RETRY_DELAYS = [400, 1200];   // up to 2 retries (no jitter -> determinism); retryability comes from classifyApiError
  const OPENROUTER_REASONING_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
  const REASONING_EFFORT_ORDER = OPENROUTER_REASONING_EFFORTS;
  const OFF_ONLY_EFFORTS = ['none'];
  function delay(ms, signal) {
    return provider.runtime.abortableDelay(ms, signal);
  }

  // ---- prompt caching: mark the byte-stable system prefix as cacheable for providers that honor explicit
  //      breakpoints (Anthropic via OpenRouter). Anthropic caches everything up to & including the marked block,
  //      so on every turn after the first the system prompt + tool note is a cache HIT (much cheaper input tokens;
  //      the saving surfaces as `cached_tokens` in usage, which cost.js already reconciles). A pure NO-OP for
  //      models without explicit caching — their plain-string content is returned untouched, so the wire body is
  //      byte-identical to before and other providers are unaffected. Returns a new array; never mutates the
  //      loop's messages. (The growing conversation tail is covered by the sliding anchors below — the
  //      "planned follow-up" from the first win shipped 2026-08-17.)
  //      NOTE (verified vs the OpenRouter + Anthropic docs, 2026): this is the exact accepted wire shape and never
  //      errors, but Anthropic only caches a prefix at/above a per-model MINIMUM (~1024 tokens for Opus 4.8 /
  //      Sonnet 4.6; up to 4096 for Opus 4.6/4.5 + Haiku 4.5) — below that it runs UNCACHED with no error. So a
  //      real cache HIT (cached_tokens > 0) requires the actual system prefix to clear that floor; billing stays
  //      honest either way (cost.js reads the provider's real usage.cost + cached_tokens).
  function supportsExplicitCache(model) {
    return /anthropic\/|claude/i.test(String(model || ''));
  }
  /* WHERE A READ CAN LAND AFTER A HISTORY EDIT (W2.1, history-edit.js readFloor): the anchors applyCacheControl stamps for
     `model` — the leading system run anchored whole, the sliding tail, and with cache TTL 'mixed' the end of history —
     or null when it stamps none (a non-Claude model: whatever automatic prefix caching its upstream does). The managed
     route stamps through applyCacheControl too, so the factory hands it this same answer. */
  function cacheAnchorsFor(model) {
    return supportsExplicitCache(model) ? { history: cacheTtl.anchorsHistory(cacheTtl.mode()), system: 'all' } : null;
  }
  /* A PAID FOLD CAN READ THE RUN'S OWN PREFIX ON THIS WIRE FOR A CLAUDE MODEL (W2.7, history-edit.js prefixFold): its
     anchors are explicit, so applyCacheControl can put a fold's exactly where the run's last request put them (prior,
     below) and the read is certain for as long as a tail anchor's entry lives. Any other model is cached, if at all, by
     whichever upstream OpenRouter routes the request to: nothing here can say the prefix is read, so nothing is declared
     and its fold stays chunked. The managed route stamps through applyCacheControl too and gives this same answer. */
  function prefixFoldFor(model) {
    return supportsExplicitCache(model) ? { ttlMs: cacheTtl.tailTtlMs(cacheTtl.mode()) } : null;
  }
  /* prior (W2.7, provider.js prefixReadOf): the wire of the messages the run's last request carried, when this request is
     a fold from the run's own prefix. Those messages are stamped exactly as that request was, by this same function, and
     each anchor is carried over to the same message here when the message is byte-identical: every anchor then sits on
     an entry the run wrote, and the messages after them carry none, so the fold reads the run's cache and writes nothing. */
  function applyCacheControl(messages, model, cacheSystemPrefix, neverReread, prior) {
    if (neverReread === true || !Array.isArray(messages) || !supportsExplicitCache(model)) return messages;
    if (Array.isArray(prior) && prior.length) {
      const stamped = applyCacheControl(prior, model, cacheSystemPrefix, false);
      const out = messages.slice();
      for (let i = 0; i < stamped.length && i < out.length; i++) {
        if (stamped[i] !== prior[i] && JSON.stringify(prior[i]) === JSON.stringify(out[i])) out[i] = stamped[i];
      }
      return out;
    }
    // The tier each anchor asks for (cache-ttl.js, read once per call): the leading system anchors are STABLE, the
    // sliding tail anchors the TAIL. Under the default both are the 5-minute tier: the exact wire from before.
    const ttl = cacheTtl.mode();
    const stable = () => cacheTtl.control('stable', ttl);
    let idx = -1;
    for (let i = 0; i < messages.length; i++) {
      if (messages[i] && messages[i].role === 'system') idx = i; else break;   // last of the LEADING system block
    }
    const out = messages.slice();
    let systemAnchors = 1;
    const first = messages[0];
    const prefixMatches = idx >= 0 && first && typeof first.content === 'string'
      && typeof cacheSystemPrefix === 'string' && cacheSystemPrefix.trim()
      && first.content.startsWith(cacheSystemPrefix);
    const suffix = prefixMatches ? first.content.slice(cacheSystemPrefix.length) : '';
    if (prefixMatches && (suffix.trim() || idx > 0)) {
      const parts = [{ type: 'text', text: cacheSystemPrefix, cache_control: stable() }];
      if (suffix) parts.push(Object.assign({ type: 'text', text: suffix }, idx === 0 ? { cache_control: stable() } : {}));
      out[0] = Object.assign({}, first, { content: parts });
      // Recall may be another leading system message. Anchor its end as well, keeping the
      // stable instruction anchor before all changing runtime/recall bytes.
      systemAnchors = 2;
      if (idx > 0 && typeof messages[idx].content === 'string') {
        out[idx] = Object.assign({}, messages[idx], { content: [{ type: 'text', text: messages[idx].content, cache_control: stable() }] });
      }
    } else if (idx >= 0 && typeof messages[idx].content === 'string') {
      out[idx] = { role: 'system', content: [{ type: 'text', text: messages[idx].content, cache_control: stable() }] };
    }
    /* SLIDING TAIL ANCHORS (ported from the anthropic adapter's Hermes-parity pass). The single system anchor
       caches the static prefix, but the bytes migrate into the CONVERSATION as a run grows — tool results
       re-billed as uncached input on every turn. Mark up to three stampable tail messages (two with a split system): with the system
       anchor that is exactly Anthropic's 4-breakpoint maximum. Three (not one) because a breakpoint only looks
       BACK 20 content blocks for its predecessor, and one wide parallel-tool turn can append more than 20
       blocks — a single trailing anchor then misses the old one and the whole tail re-bills as a cold write.
       Anchors slid off remain valid READ points. Conservative stamping: user/assistant/tool roles only (the
       leading system block already has its anchor; OpenRouter's translation of a MID-array system note is
       undocumented), non-blank text only (Anthropic 400s an empty text block), and copies — never stamps a
       caller's message or part in place. Anthropic-through-OpenRouter only (supportsExplicitCache above);
       every other upstream sees the exact prior wire shape. */
    /* ONE ANCHOR PER USER TURN (lean-prompt, 2026-10-12). Consecutive user messages are ONE turn upstream, and the newest
       one is now routinely preceded by host notes made user-side for Claude (the per-run <run_context>, recall). Stamping
       those notes spent the two tail anchors on bytes no later request repeats, so the PREVIOUS assistant reply — the
       last thing the next message's request shares — was never written, and history was never read back. Only the last
       message of a consecutive user run is stamped; the next anchor slides back to that reply. */
    // KILL SWITCH: STARNET_STABLE_PREFIX=0 (the run-context switch, index.js) restores per-message stamping.
    const oneAnchorPerTurn = String((typeof process !== 'undefined' && process.env && (process.env.STARNET_STABLE_PREFIX != null ? process.env.STARNET_STABLE_PREFIX : process.env.SKYNET_STABLE_PREFIX)) || '').trim() !== '0';
    /* END OF HISTORY (cache TTL 'mixed', W1.13; the anthropic adapter's buildBody does the same on its own wire). One
       anchor stays put on the last stampable message before the newest <run_context> note (made user-side for Claude),
       on the 1-hour tier: the history the conversation's next message reads back after a human-paced gap. The sliding
       anchors then cover only the note's turn and the run's own turns after it, so every 1-hour marker stays before
       every 5-minute one (prompt-caching.md:172). A note right after the system prompt has no history before it. */
    let floor = idx, budget = 4 - systemAnchors;
    if (cacheTtl.anchorsHistory(ttl)) {
      let note = -1;
      for (let i = out.length - 1; i > idx; i--) if (out[i] && out[i].role !== 'system' && opensRunContext(out[i])) { note = i; break; }
      if (note > idx) {
        floor = note - 1;
        for (let i = note - 1; i > idx; i--) {
          if (!out[i] || out[i].role === 'system') continue;
          const s = stampMessage(out[i], stable());
          if (s) { out[i] = s; budget--; break; }
        }
      }
    }
    let stamped = 0;
    for (let i = out.length - 1; i > floor && stamped < budget; i--) {
      const m = out[i];
      if (!m || m.role === 'system') continue;
      if (oneAnchorPerTurn && m.role === 'user' && out[i + 1] && out[i + 1].role === 'user') continue;
      const s = stampMessage(m, cacheTtl.control('tail', ttl));
      if (s) { out[i] = s; stamped++; }
    }
    return out;
  }
  // A copy of message m with `cc` on its content's last text part (string content becomes one text part), or null when
  // there is nothing to stamp: blank text 400s upstream, and only a text part is stamped here. Never stamps in place.
  function stampMessage(m, cc) {
    if (typeof m.content === 'string' && m.content.trim()) return Object.assign({}, m, { content: [{ type: 'text', text: m.content, cache_control: cc }] });
    if (Array.isArray(m.content) && m.content.length) {
      const parts = m.content.slice();
      const last = parts[parts.length - 1];
      if (last && last.type === 'text' && typeof last.text === 'string' && last.text.trim()) {
        parts[parts.length - 1] = Object.assign({}, last, { cache_control: cc });
        return Object.assign({}, m, { content: parts });
      }
    }
    return null;
  }
  // the per-run <run_context> note (provider.js runContextNote), whichever role the projection gave it
  function opensRunContext(m) {
    const c = m && m.content;
    const head = typeof c === 'string' ? c : (Array.isArray(c) && c[0] && typeof c[0].text === 'string' ? c[0].text : '');
    return head.indexOf(provider.RUN_CONTEXT_OPEN) === 0;
  }

  const repairToolPairs = provider.repairToolPairs;

  // A Claude model keeps its continuation placement; every other upstream gets the strict 'chat' shape: one leading
  // system message, host notes and the loop's mid-run host messages user-side, ending on a user or tool turn (provider.js
  // projectRoles via chatRoleProjection — strict upstream chat templates refuse a system message after index 0).
  const chatRoleProjection = provider.chatRoleProjection;

  function normalizeReasoningEffort(value) {
    const key = String(value || 'medium').trim().toLowerCase().replace(/[\s_-]+/g, '');
    const map = {
      off: 'none', none: 'none', no: 'none', disabled: 'none',
      min: 'minimal', minimal: 'minimal',
      low: 'low',
      med: 'medium', mid: 'medium', medium: 'medium',
      high: 'high',
      extra: 'xhigh', xtra: 'xhigh', extrahigh: 'xhigh', xhigh: 'xhigh',
      max: 'max'
    };
    return map[key] || 'medium';
  }
  function modelFamily(model, meta) {
    const id = String((meta && meta.id) || model || '').toLowerCase();
    const name = String((meta && meta.name) || '').toLowerCase();
    if (/^(openai|openai-internal)\//.test(id) || /\bgpt[-\s]?\d|\bgpt\b|codex/.test(id + ' ' + name)) return 'gpt';
    if (/^anthropic\//.test(id) || /claude/.test(id + ' ' + name)) return 'anthropic';
    if (/^google\//.test(id) || /gemini/.test(id + ' ' + name)) return 'google';
    return 'other';
  }
  function normalizeEffortList(list) {
    if (!Array.isArray(list)) return [];
    const seen = new Set(), out = [];
    for (const v of list) {
      const effort = normalizeReasoningEffort(v);
      if (!seen.has(effort)) { seen.add(effort); out.push(effort); }
    }
    return out;
  }
  function modelSupportsReasoning(model, meta) {
    if (meta && meta.supportsReasoning != null) return !!meta.supportsReasoning;
    const params = meta && meta.supported_parameters;
    if (Array.isArray(params)) {
      const set = new Set(params.map(p => String(p).toLowerCase()));
      return set.has('reasoning') || set.has('reasoning_effort') || set.has('include_reasoning');
    }
    const family = modelFamily(model, meta);
    return family === 'gpt' || family === 'anthropic' || family === 'google';
  }
  // `learned` (optional): what the endpoint itself said this model takes, from a refusal (effortRefusal below). It
  // outranks the catalog and the guess — it is the only rung list on this route the model has actually stated.
  function reasoningEffortsForModel(model, meta, learned) {
    if (Array.isArray(learned) && learned.length) return learned.slice();
    const declared = normalizeEffortList(meta && (meta.reasoningEfforts || meta.reasoning_efforts || meta.supportedReasoningEfforts || meta.supported_reasoning_efforts));
    if (declared.length) return declared;
    if (!modelSupportsReasoning(model, meta)) return OFF_ONLY_EFFORTS.slice();
    return OPENROUTER_REASONING_EFFORTS.slice();
  }
  /* EFFORT REFUSALS (10-14). /models never states a model's reasoning levels, so every reasoning model is GUESSED the
     whole ladder above — and many refuse a rung of it. Measured live with the real key: gpt-5-mini, gemini-2.5-pro,
     deepseek-r1, claude-sonnet-5.5, claude-opus-5.5, gemini-3.8-flash, grok-4.7 and glm-5.3-flash answer effort 'none'
     with 400 "Reasoning is mandatory for this endpoint and cannot be disabled." (each took 'minimal'); o4-mini answers
     'none' and 'minimal' with 400 "Provider returned error", the provider's own sentence in error.metadata.raw:
     "Unsupported value: 'none' is not supported with the 'o4-mini-2025-04-16' model. Supported values are: 'low',
     'medium', and 'high'." Either refusal is the endpoint's truth about that model: it is learned (per endpoint + model,
     capability facts only — no key) and the request resent at the nearest rung it keeps (requestWithRetry). Returns
     { refused, supported } or null. Only a refusal of the effort WE sent qualifies; any other 400 stands as-is. */
  const LEARNED_EFFORTS = new Map();   // baseUrl + '\n' + model -> levels the endpoint said it takes
  function effortRefusal(status, errBody, detail, sent) {
    if (!sent || (status !== 400 && status !== 422)) return null;
    const e = errBody && errBody.error;
    const raw = e && e.metadata && typeof e.metadata.raw === 'string' ? e.metadata.raw : '';
    const text = String(detail || '') + '\n' + String((e && e.message) || '') + '\n' + raw;
    const mandatory = sent === 'none' && /reasoning is mandatory|cannot be disabled/i.test(text);
    const unsupported = /reasoning[ ._]?effort/i.test(text) && /unsupported|not supported|invalid value/i.test(text);
    if (!mandatory && !unsupported) return null;
    const m = /supported values are:?\s*([^.\n"]*)/i.exec(text);
    const named = m ? (m[1].match(/'[^']+'/g) || []).map(s => s.slice(1, -1).toLowerCase()).filter(v => REASONING_EFFORT_ORDER.indexOf(v) >= 0) : [];
    return { refused: sent, supported: normalizeEffortList(named) };
  }
  function clampReasoningEffortForModel(model, effort, meta, learned) {
    const allowed = reasoningEffortsForModel(model, meta, learned);
    const normalized = normalizeReasoningEffort(effort);
    if (allowed.indexOf(normalized) >= 0) return normalized;
    const set = new Set(allowed);
    let idx = REASONING_EFFORT_ORDER.indexOf(normalized);
    if (idx < 0) idx = REASONING_EFFORT_ORDER.indexOf('medium');
    for (let i = idx; i >= 0; i--) if (set.has(REASONING_EFFORT_ORDER[i])) return REASONING_EFFORT_ORDER[i];
    for (let i = idx + 1; i < REASONING_EFFORT_ORDER.length; i++) if (set.has(REASONING_EFFORT_ORDER[i])) return REASONING_EFFORT_ORDER[i];
    return allowed[0] || 'none';
  }

  function makeOpenRouterProvider(opts) {
    opts = opts || {};
    const doFetch = opts.fetch || (typeof fetch !== 'undefined' ? fetch : null);
    if (!doFetch) throw new Error('openrouter provider requires fetch (Node 18+) or opts.fetch');
    const key = opts.key;
    const baseUrl = opts.baseUrl || BASE;
    const referer = opts.referer || 'http://127.0.0.1';
    const reasoningEffort = normalizeReasoningEffort(opts.reasoningEffort || 'medium');
    const clock = (opts.clock && typeof opts.clock.now === 'function') ? opts.clock : null;   // injected wall clock (re-warm throttle); absent -> per-instance kick
    let rewarmKicked = false;   // fallback throttle when no clock: kick at most once per instance (= once per run)

    // Non-blocking catalog re-warm: if the catalog never loaded (empty), kick one throttled listModels() so a
    // later run prices/compacts correctly. Fire-and-forget — the CURRENT run never waits on it (it uses whatever
    // is warm, exactly as before). Safe to call every run; the timestamp gate bounds the /models traffic.
    function maybeRewarmCatalog() {
      if (CATALOG && CATALOG.length) { maybeRefreshCatalog(doFetch, baseUrl, false); return; }   // warm: refresh only past its TTL
      if (CATALOG_PROMISE) return;                         // a load is already in flight
      if (clock) {
        const now = clock.now();
        if (now - CATALOG_REWARM_AT < REWARM_MIN_MS) return; // time-throttled across runs
        CATALOG_REWARM_AT = now;
      } else {
        if (rewarmKicked) return;                          // no clock: at most one kick per instance (per run)
        rewarmKicked = true;
      }
      Promise.resolve().then(() => loadCatalog()).catch(() => {});
    }

    // A tool advertised under sanitized property keys gets its args mapped back to the declared names before
    // the loop sees them; with no such tool this is the raw stream itself.
    function stream(req) { return toolschema.withRestoredArgKeys(wireStream(req), req && req.tools); }

    // THE REASONING A REQUEST CARRIES (wireStream and effortAsSent read this one function): the asked effort, else the one
    // this adapter was built with, clamped to the rungs this model takes (the endpoint's own refusal outranks the catalog
    // and the guess); null = the request goes out with no reasoning field (a model whose only rung is none is told nothing).
    function reasoningFor(model, perRequest) {
      const meta = findModel(model), learned = learnedFor(model);
      const allowed = reasoningEffortsForModel(model, meta, learned);
      const effort = clampReasoningEffortForModel(model, perRequest || reasoningEffort, meta, learned);
      return (effort !== 'none' || allowed.length > 1) ? { effort } : null;
    }

    async function* wireStream(req) {
      maybeRewarmCatalog();
      // usage.include asks OpenRouter to return the real billed `cost` in the final usage chunk (opt-in for
      // streaming). Without it tokens still tally but usd stays 0 unless priceOf(model) resolves — so SPEND
      // reads $0 for any custom/uncatalogued slug. cost.js then takes this authoritative cost over the estimate.
      const reasoning = reasoningFor(req.model, req.reasoningEffort);
      // ONE pre-send normalization (provider.js prepareWireMessages) — for this wire, exactly repairToolPairs.
      // Strict upstreams behind OpenRouter must never see StarNet's own bookkeeping keys on a message (ts, streamId,
      // agentId, sourceRunId, error, stopped, attachments) — only Chat Completions message keys leave, projected
      // BEFORE applyCacheControl so its cache_control anchors are stamped inside the content parts of clean copies.
      // A model the catalog (or its own earlier refusal) calls text-only gets each image as a short note instead: OpenRouter
      // refuses the whole request otherwise (404 "No endpoints found that support image input"). Unknown keeps them.
      const sent = supportsImages(req.model) === false ? provider.withoutImageParts(req.messages, req.model) : req.messages;
      // W2.7: a fold from the run's own prefix anchors where the run's last request did (applyCacheControl, prior)
      const read = provider.prefixReadOf(req);
      const prior = read ? provider.chatWireMessages(chatRoleProjection(provider.prepareWireMessages(sent.slice(0, read), 'chat'), req.model)) : null;
      const body = { model: req.model, messages: applyCacheControl(provider.chatWireMessages(chatRoleProjection(provider.prepareWireMessages(sent, 'chat'), req.model)), req.model, req.cacheSystemPrefix, req.neverReread === true && !(req.tools && req.tools.length), prior), stream: true, usage: { include: true } };
      if (reasoning) body.reasoning = reasoning;
      if (req.tools && req.tools.length) {
        // Grammar-safe property keys on every tool (OpenRouter fronts Anthropic/Bedrock, which 400 the whole request
        // on one bad key), and the Moonshot dialect for a moonshotai/* model. A well-formed catalog on any other
        // model is req.tools itself, byte-identical.
        body.tools = toolschema.wireTools(req.tools, { moonshot: toolschema.isMoonshotRoute(req.model) });
        body.tool_choice = 'auto';
        /* parallel_tool_calls is deliberately OMITTED (provider default: enabled). It was forced `false` in the
           MVP "to keep the visualization linear" — a decision made BEFORE the loop grew its concurrent dispatch
           path. The loop now executes an all-read-only batch under Promise.all with call-order-preserving emits
           (loop.js), and the host's parallelSafe predicate (index.js) keeps browser/shell/mcp/consent tools
           serial — so forcing one tool per turn here only bought extra full round trips (a four-file read cost
           four prompt re-sends). Reverses docs/archive/2026-08/harness-runtime-spec.md's MVP position, dated 2026-08-17. */
      }
      let res;
      const onSend = sentBody => effortSent.set(sentKey(req.model, req.reasoningEffort), (sentBody.reasoning && sentBody.reasoning.effort) || null);   // effortAsSent
      try { res = await requestWithRetry(body, req.signal, provider.runtime.preStreamRetries(req, RETRY_DELAYS.length), onSend); }   // retries transient 429/5xx + network errors BEFORE any token streams
      catch (e) { if (isAbort(e, req.signal)) return; throw e; }  // cancel during the POST/backoff -> end cleanly so the loop reports 'cancelled', not 'error'
      // A first image refusal still fails. Only an accepted request that removed image parts reports an omission.
      if (typeof req.onImagesOmitted === 'function' && sent !== req.messages) req.onImagesOmitted();
      // idle watchdog: no bytes for SKYNET_PROVIDER_IDLE_MS -> cancel the reader + throw a `timeout` error (a hung
      // stream must not pin a paid run forever). A user-cancel via req.signal still surfaces as an AbortError below.
      const reader = timeouts.idleGuardedReader(res.body.getReader(), { signal: req.signal, url: res.url || baseUrl });
      const dec = new TextDecoder();
      let buf = '';
      const started = {};   // index -> true once tool_start has been emitted
      let doneEmitted = false;   // exactly one terminal event per stream (see STREAM-END TRUTH below)
      let reasoningSeen = false;   // this stream already said reasoning is streaming (emitFrom)

      // parse ONE raw SSE line into either a control signal or its JSON payload
      function parseLine(line) {
        const t = line.replace(/\r$/, '').trim();
        if (!t || t.charAt(0) === ':') return null;          // blank / keep-alive comment
        if (t.indexOf('data:') !== 0) return null;
        const data = t.slice(5).trim();
        if (data === '[DONE]') return { done: true };
        try { return { json: JSON.parse(data) }; } catch (e) { return null; }
      }
      // one decoded chunk -> 0..n normalized HarnessEvents (shared by the loop + end-of-stream flush)
      let generationId = '';
      function* emitFrom(j) {
        if (!generationId) { generationId = provider.generationId(j && j.id); if (generationId) yield { type: 'generation', id: generationId }; }
        if (j.error) {
          /* IN-BAND ERROR. OpenRouter has already answered 200 (its keep-alives precede the upstream), so a numeric
             error.code here IS the HTTP-equivalent status: say so in the adapter's own sentence, which classifyApiError
             and the browser's friendlyerror both route on. Without it an in-band 401 read `unknown` and was retried for
             ~100 s (sweep/providers 2026-10-20). A string code ('server_error') invents no status. */
          const code = Number(j.error.code);
          const http = Number.isInteger(code) && code >= 400 && code < 600;
          const err = new Error((http ? 'openrouter http ' + code + ' (in-stream) — ' : '') + errorDetail(j.error, 'openrouter stream error'));
          if (http) err.status = code;
          err.body = j;   // the structured error (code, metadata) — errorClass reads it
          err.ownMessage = true;
          throw err;
        }
        const choice = j.choices && j.choices[0];
        if (choice && choice.delta) {
          const d = choice.delta;
          // reasoning (billed output, not shown) streams before the answer: say so once, so a Stop in that phase is a
          // cut call, never a known $0 (80de2a75 review; same rule as openai-compatible emitFrom)
          if (!reasoningSeen && ((typeof d.reasoning === 'string' && d.reasoning) || (typeof d.reasoning_content === 'string' && d.reasoning_content)
            || (Array.isArray(d.reasoning_details) && d.reasoning_details.length))) { reasoningSeen = true; yield { type: 'reasoning' }; }
          if (typeof d.content === 'string' && d.content) yield { type: 'text', delta: d.content };
          if (Array.isArray(d.tool_calls)) {
            for (const tc of d.tool_calls) {
              const idx = (tc.index != null) ? tc.index : 0;
              if (!started[idx] && (tc.id || (tc.function && tc.function.name))) {
                started[idx] = true;
                yield { type: 'tool_start', index: idx, id: tc.id || ('call_' + idx), name: (tc.function && tc.function.name) || '' };
              }
              if (tc.function && typeof tc.function.arguments === 'string' && tc.function.arguments) {
                yield { type: 'tool_args', index: idx, chunk: tc.function.arguments };
              }
            }
          }
        }
        if (j.usage) yield { type: 'usage', usage: generationId ? Object.assign({}, j.usage, { generation_id: generationId }) : j.usage };
        if (choice && choice.finish_reason && !doneEmitted) {
          doneEmitted = true;
          yield provider.chatFinishEvent(choice);
        }
      }

      try {
        let sawSentinel = false;                     // the `data: [DONE]` end-of-stream marker
        while (!sawSentinel) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let nl;
          while ((nl = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
            const p = parseLine(line);
            if (!p) continue;
            if (p.done) { sawSentinel = true; break; }
            yield* emitFrom(p.json);
          }
        }
        // flush a final line that arrived WITHOUT a trailing newline (rare: the closing usage/done chunk)
        if (!sawSentinel) {
          buf += dec.decode();
          if (buf.trim()) {
            const p = parseLine(buf);
            if (p && p.done) sawSentinel = true;
            else if (p && p.json) yield* emitFrom(p.json);
          }
        }
        // STREAM-END TRUTH (truthful-telemetry law): always emit exactly ONE terminal event, and say honestly
        // whether the stream really ENDED or merely stopped arriving. A complete response carries a
        // finish_reason, a `[DONE]` sentinel, or both; a clean mid-generation FIN carries NEITHER, and the loop
        // cannot otherwise tell it apart from a finished answer — so it shipped the fragment as a completed,
        // $0 delivery. Requiring only ONE of the two signals keeps upstreams that send just one reading complete.
        if (!doneEmitted) yield { type: 'done', finishReason: null, truncated: !sawSentinel };
      } catch (e) {
        if (isAbort(e, req.signal)) return;   // cancellation: end the stream cleanly so the loop reports 'cancelled'
        throw e;
      }
    }

    async function loadCatalog() {
      if (CATALOG && CATALOG.length) return CATALOG;   // only a NON-empty catalog is a cache hit
      if (!CATALOG_PROMISE) {
        CATALOG_PROMISE = (async () => {
          const list = await fetchCatalogList(doFetch, baseUrl);
          if (list.length) stampCatalog(baseUrl, list);
          return list;
        })();
      }
      CATALOG = await CATALOG_PROMISE;
      if (!CATALOG.length) CATALOG_PROMISE = null;     // empty (transient failure / no data): allow a later retry, don't pin
      return CATALOG;
    }
    async function listModels() { return (await loadCatalog()).map(m => Object.assign({}, m)); }
    // a run's setup asks for the window before its first request (catalog-cache.js runWindow bounds the wait): warm = at once
    function warmCatalog() { return loadCatalog(); }
    function findModel(id) {
      const m = CATALOG ? CATALOG.find(x => x.id === id) : null;
      if (!m && id) maybeRefreshCatalog(doFetch, baseUrl, true);   // a warm list without this id: a model listed after it loaded
      return m;
    }
    function contextLimit(id) { const m = findModel(id); return (m && m.context_length) || 0; }
    // the catalog's max output for this model (provider.js outputLimit: top_provider.max_completion_tokens); 0 = unknown
    function outputLimit(id) { const m = findModel(id); return (m && Number(m.max_completion_tokens)) || 0; }
    function priceOf(id) {
      // best-effort: null until the catalog is loaded — cost.js then relies on the provider's
      // real `usage.cost` (always returned by OpenRouter), so this never blocks honest accounting.
      const m = findModel(id);
      if (!m || !m.pricing) return null;
      const i = parseFloat(m.pricing.prompt) * 1e6, o = parseFloat(m.pricing.completion) * 1e6;
      return (isFinite(i) && isFinite(o)) ? { in: i, out: o } : null;
    }
    // true/false once the catalog is warm; null = unknown (cold catalog, or a row that lists no parameters) so callers don't false-refuse.
    function supportsTools(id) { const m = findModel(id); return (m && typeof m.supportsTools === 'boolean') ? m.supportsTools : null; }
    // Image input: false once this model refused an image here, else the catalog's word (true/false), else null (unknown).
    function supportsImages(id) {
      if (provider.refusedImages(baseUrl, id)) return false;
      const m = findModel(id);
      return (m && typeof m.supportsImages === 'boolean') ? m.supportsImages : null;
    }
    function reasoningEfforts(id) { return reasoningEffortsForModel(id, findModel(id), learnedFor(id)); }
    function learnedFor(id) { return LEARNED_EFFORTS.get(baseUrl + '\n' + String(id || '')) || null; }
    /* effortAsSent(id, perRequest) -> the reasoning.effort a request for `id` carrying `perRequest` (falsy: none of its own)
       put on the wire: what every station record of an OpenRouter call names (index.js effortAsRun). Read off the body the
       last such request on this adapter actually sent (onSend), so a rung the endpoint refused and the heal resent is named
       as resent, and a first call made before the catalog warmed is named as it went; with no request yet, what one would
       carry (reasoningFor). null = no reasoning field (a model whose only rung is none, or the heal ran out of rungs): it ran
       on the model's own default and the record names no level. */
    const effortSent = new Map();   // sentKey -> the reasoning.effort that request last carried (null: none)
    const sentKey = (id, perRequest) => String(id || '') + '\n' + String(perRequest || '');
    function effortAsSent(id, perRequest) {
      const k = sentKey(id, perRequest);
      if (effortSent.has(k)) return effortSent.get(k);
      const r = reasoningFor(id, perRequest);
      return r ? r.effort : null;
    }

    // POST the chat request, retrying transient failures (429/5xx + network resets) BEFORE the stream
    // starts — safe because no tokens have been emitted yet. Aborts propagate at once. Returns an ok Response.
    // onSend(body) (optional): told each attempt's exact body as it leaves, after any heal rewrote it (effortAsSent)
    async function requestWithRetry(body, signal, maxRetries, onSend) {
      // maxRetries: the loop may LOWER this ladder (req.preStreamRetries = 0 once it owns the pacing — provider.js).
      // `waited` is the backoff actually spent; the exhaustion marker reports it so the loop counts it, not repeats it.
      const retries = (maxRetries == null) ? RETRY_DELAYS.length : maxRetries;
      let waited = 0;
      let lowCreditHealed = false;   // one-shot: a 402 affordability refusal retries ONCE with a clamped max_tokens
      let effortHeals = 0;           // a refused reasoning rung resends at the nearest one kept (each heal drops a rung; capped)
      for (let attempt = 0; ; attempt++) {
        if (signal && signal.aborted) throw abortError();
        let res;
        // Fresh connect guard per attempt; disarmed the instant the fetch settles so the ceiling can't abort
        // the streaming body (a connect expiry rejects as a `timeout`, a user-cancel as AbortError).
        const guard = timeouts.connectGuard(signal);
        if (onSend) onSend(body);
        try {
          res = await doFetch(baseUrl + '/chat/completions', {
            method: 'POST',
            headers: { 'Authorization': 'Bearer ' + (key || ''), 'Content-Type': 'application/json', 'HTTP-Referer': referer, 'X-Title': 'STARNET' },
            body: wireJson(body),
            signal: guard.signal   // caller-cancel + a disarmable connect-timeout ceiling on the POST itself
          });
        } catch (e) {
          if (isAbort(e, signal)) throw e;
          provider.runtime.stampRequestHost(e, baseUrl);   // a TLS/socket cause names no host: say which one we dialled
          // a TLS rejection or a crash in our own request code cannot heal by re-sending: fail fast, unmarked
          const failure = classifyApiError(e, { model: body.model });   // unreachable: one retry (its retryBudget), then name the host
          if (!failure.retryable) throw e;
          if (attempt < provider.runtime.retryLimit(failure, retries)) { const wait = provider.runtime.retryDelay(failure, attempt, RETRY_DELAYS); waited += wait; await delay(wait, signal); continue; }   // network error / connect timeout -> retry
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
        const eb = await provider.runtime.readErrorBody(res, { signal, url: baseUrl, tag: 'providers.openrouter' });
        const errBody = eb.parsed ? eb.data : null;
        let detail = eb.parsed ? ((errBody && errBody.error && errorDetail(errBody.error, '')) || JSON.stringify(errBody)) : (res.statusText || '');
        if (eb.stalled) detail += ' (error body did not finish)';
        // EFFORT SELF-HEAL (400): the model refused the reasoning rung we sent (effortRefusal). Learn what it takes and
        // resend at the nearest rung it keeps — before any token streams, so nothing is billed twice. Does not consume
        // a transient-retry attempt. A refusal that removes nothing new stands as the honest error.
        const refusal = effortHeals < 3 ? effortRefusal(res.status, errBody, detail, body.reasoning && body.reasoning.effort) : null;
        if (refusal) {
          const meta = findModel(body.model);
          const before = reasoningEffortsForModel(body.model, meta, learnedFor(body.model));
          const kept = refusal.supported.length ? refusal.supported : before.filter(x => x !== refusal.refused);
          if (kept.indexOf(refusal.refused) < 0) {
            effortHeals++;
            LEARNED_EFFORTS.set(baseUrl + '\n' + String(body.model || ''), kept.slice());
            const next = kept.length ? clampReasoningEffortForModel(body.model, refusal.refused, meta, kept) : '';
            body = Object.assign({}, body);
            if (next) body.reasoning = { effort: next }; else delete body.reasoning;   // no rung left: the model's own default
            attempt--; continue;
          }
        }
        // LOW-CREDIT SELF-HEAL (402): with max_tokens unset, OpenRouter reserves the model's FULL output
        // ceiling against the account balance — a low-credit account gets "requires more credits, or fewer
        // max_tokens … can only afford N" even though the actual reply needs a fraction of N. That stranded
        // real users (WAKE preflight + every channel run dead on a funded-but-small balance). The refusal
        // names the affordable ceiling, so retry ONCE with max_tokens clamped to 90% of it (floor 1024 —
        // below that the account is genuinely broke and the honest 402 stands, credits URL included).
        if (res.status === 402 && !lowCreditHealed) {
          const m = /can only afford (\d+)/i.exec(detail);
          const afford = m ? Math.floor(Number(m[1]) * 0.9) : 0;
          const cur = Number(body.max_tokens || 0);
          if (afford >= 1024 && (!cur || afford < cur)) {
            lowCreditHealed = true;
            body = Object.assign({}, body, { max_tokens: afford });
            continue;
          }
        }
        // the model refused image input: text-only for this process, so the next request to it goes without the image
        if (errorClass.isImageInputRefusal(detail)) provider.noteImageRefusal(baseUrl, body.model);
        const err = new Error('openrouter http ' + res.status + ' — ' + detail);
        err.status = res.status;
        err.headers = res.headers;   // H6.1: let classifyApiError read Retry-After / X-RateLimit-Reset off the real response
        /* KEEP THE PROVIDER'S ERROR BODY (same law as codex.js): errorClass reads error.code off it (a 429 carrying
           'insufficient_quota' is an empty wallet, not a busy moment). The message stays this adapter's own sentence
           (label + status — what the UI routes on; err.ownMessage tells errorClass so). */
        if (errBody && typeof errBody === 'object') { err.body = errBody; err.ownMessage = true; }
        // an upstream chat template refused the shape (errorClass template_refusal): its sentence names where it was sent
        if (errorClass.isTemplateRefusal(detail)) provider.runtime.stampRequestHost(err, baseUrl);
        const cls = classifyApiError(err, { model: body.model });   // single source of truth for retryability
        err.transient = cls.retryable;                              // keep the field other code reads, now classifier-derived
        if (cls.retryable && attempt < retries) { const wait = Math.min(60000, Math.max(RETRY_DELAYS[attempt], cls.retryAfterMs || 0)); waited += wait; await delay(wait, signal); continue; }   // honor the server-stated wait, capped at 60s
        throw cls.retryable ? provider.runtime.markPreStreamRetriesExhausted(err, { attempts: attempt + 1, waitedMs: waited }) : err;
      }
    }

    function verifyCredential(o) {
      return provider.verifyResponse(doFetch, baseUrl + '/auth/key', { headers: { Authorization: 'Bearer ' + (key || ''), Accept: 'application/json' }, signal: o && o.signal },
        j => j && j.data && typeof j.data === 'object' && !Array.isArray(j.data) ? [{ credential: true }] : [], !!key, classifyApiError);
    }
    return { stream, listModels, verifyCredential, warmCatalog, contextLimit, outputLimit, priceOf, supportsTools, supportsImages, reasoningEfforts, effortAsSent, cacheAnchors: cacheAnchorsFor, prefixFold: prefixFoldFor };
  }

  return { makeOpenRouterProvider, applyCacheControl, cacheAnchorsFor, prefixFoldFor, attachCatalogCache, _internals: { normalizeReasoningEffort, reasoningEffortsForModel, clampReasoningEffortForModel, repairToolPairs } };
});
