/* sidecar/providers/factory.js - provider profile to concrete LLMProvider adapter.
   runOnce() asks for selectProvider({ provider, ... }) and then drives the returned seam.
   Adding an OpenAI-compatible provider is now a registry entry; adding a new wire format
   is one adapter case here. */
'use strict';
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory(
      () => require('./openrouter.js'),
      () => require('./codex.js'),
      () => require('./openai-compatible.js'),
      () => require('./anthropic.js'),
      () => require('./gemini.js'),
      require('./registry.js'),
      () => require('./claude-cli.js')
    );
  } else {
    root.SK = root.SK || {};
    root.SK.providers = root.SK.providers || {};
    root.SK.providers.factory = factory(root.SK.providers.openrouter, root.SK.providers.codex, root.SK.providers.openaiCompatible, root.SK.providers.anthropic, root.SK.providers.gemini, root.SK.providers.registry, root.SK.providers.claudeCli);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (openrouterSrc, codexSrc, openaiCompatibleSrc, anthropicSrc, geminiSrc, registry, claudeCliSrc) {
  'use strict';

  function lazyMod(src) {
    let mod = typeof src === 'function' ? null : src;
    return function get() { if (!mod && typeof src === 'function') mod = src(); return mod; };
  }
  const getCodex = lazyMod(codexSrc);
  const getOpenAICompatible = lazyMod(openaiCompatibleSrc);
  const getAnthropic = lazyMod(anthropicSrc);
  const getGemini = lazyMod(geminiSrc);
  const getClaudeCli = lazyMod(claudeCliSrc);
  const PROVIDER_IDS = registry.providerIds();

  function makeProviderFactory(initial) {
    const init = (initial && typeof initial === 'object') ? initial : {};
    const getOpenRouterRaw = lazyMod(openrouterSrc);
    let openrouterLoaded = typeof openrouterSrc !== 'function' ? openrouterSrc : null;
    let catalogCache = null;
    function getOpenRouter() {
      if (!openrouterLoaded) {
        openrouterLoaded = getOpenRouterRaw();
        if (catalogCache && openrouterLoaded && typeof openrouterLoaded.attachCatalogCache === 'function') {
          openrouterLoaded.attachCatalogCache(catalogCache);
        }
      }
      return openrouterLoaded;
    }

  /* PROACTIVE RATE-LIMIT ACCOUNTING (providers/ratelimits.js). Every adapter takes its fetch by INJECTION and
     every adapter's success path is `if (res.ok && res.body) return res` — so the quota headers were dropped
     five times over, and quota was only ever learned by hitting a 429.

     Wrapping the injected fetch here instruments all five adapters at one seam. Deliberately NOT a per-adapter
     edit: a sixth adapter added later would have to remember, and the sixth adapter never remembers. Attached
     once at boot rather than threaded through selectProvider's ~10 call sites, all of which pass the same
     globalThis.fetch. Absent = every adapter behaves byte-identically to before. */
  let rateLimits = null;
  /* SUBSCRIPTION USAGE (sub-usage.js): what a subscription says of its own windows, per sign-in. Attached once at boot
     like the quota tracker; opts.usageAccount names the sign-in an adapter runs on ('' = the provider's own). ChatGPT
     says it in its response headers (the fetch is read, never changed); Claude Code in a line of its run's stream. */
  let subUsage = null;
  function attachSubUsage(tracker) { subUsage = (tracker && typeof tracker.wrapFetch === 'function') ? tracker : null; return subUsage; }
  function attachRateLimits(tracker) {
    rateLimits = (tracker && typeof tracker.wrapFetch === 'function') ? tracker : null;
    return rateLimits;
  }

  /* SHARED MODEL CATALOG (providers/catalog-cache.js). A run builds a fresh adapter, and each adapter kept its /models
     list on that instance: the run's context was sized from a COLD catalog (131072 assumed for a 1M Gemini, for a
     65536 Ollama) and every fresh adapter re-fetched the list on its first stream. Attached once at boot, like the
     rate-limit tracker. A keyed adapter gets a scope per (provider, base URL, credential fingerprint), so one key's
     list never answers for another; an OAuth adapter (codex, grok, kimi) gets no list scope, because its token
     rotates and accounts must never share a list, and reads only the key-independent window facts. Absent = every
     adapter behaves exactly as before. */
  function attachCatalogCache(cache) {
    catalogCache = (cache && typeof cache.bind === 'function' && typeof cache.scopeOf === 'function') ? cache : null;
    const or = getOpenRouter();
    if (or && typeof or.attachCatalogCache === 'function') or.attachCatalogCache(catalogCache);
    return catalogCache;
  }
  function catalogFor(id, baseUrl, credential, keyed) {
    if (!catalogCache) return {};
    return { catalogCache, catalogScope: keyed ? catalogCache.scopeOf(id, baseUrl, credential) : null };
  }

  // Ollama's default port, or a host named for it (a reverse proxy like ollama.lan). Anything else stays generic.
  function looksLikeOllama(baseUrl) {
    try { const u = new URL(String(baseUrl || '')); return u.port === '11434' || /ollama/i.test(u.hostname); }
    catch (_) { return false; }
  }
  function resolveMaxOutputTokens(profile, field = 'maxOutputTokens') {
    if (!profile) return 0;
    const envName = String(profile[field + 'Env'] || '');
    const fromEnv = (envName && typeof process !== 'undefined' && process.env) ? Math.floor(Number(process.env[envName])) : 0;
    if (Number.isFinite(fromEnv) && fromEnv > 0) return fromEnv;
    const declared = Math.floor(Number(profile[field]));
    return Number.isFinite(declared) && declared > 0 ? declared : 0;
  }

  /* REQUEST SCRUB (prompt-scrub.js guardRequest, context-key-redact 2026-10-28). The last line before a prompt leaves
     the process: every adapter this factory builds — runs, fallbacks, extra accounts, aux one-shots, compaction,
     vision, probes — streams through the attached guard, which removes the secret values the station holds from the
     request's text. One seam for the same reason as the rate-limit tracker: a seventh adapter never remembers.
     Attached once at boot; absent = every adapter behaves byte-identically to before. */
  let requestScrub = null;
  function attachRequestScrub(fn) { requestScrub = typeof fn === 'function' ? fn : null; return requestScrub; }
  function guarded(provider) { return requestScrub ? requestScrub(provider) : provider; }

  /* USAGE RECEIPTS (usage-receipts.js, cost audit 2026-11-08): one record per model call — fresh input, cache read,
     cache write, output, reasoning, and the window reading the call saw — so the station can prove what it spent.
     Every adapter selectProvider returns streams through it, for the same reason as the scrub guard: the adapter added
     later never remembers. It sits under the guard (it sees the call exactly as it goes out) and over the deferred
     sign-in wrapper (one receipt per call, whichever account's token the call took). test/usage-receipts.invariant
     locks that no production code builds an adapter anywhere else. Absent = every adapter behaves byte-identically. */
  let usageReceipts = null;
  function attachUsageReceipts(r) { usageReceipts = (r && typeof r.wrap === 'function') ? r : null; return usageReceipts; }
  function receipted(provider, opts) {
    if (!usageReceipts) return provider;
    return usageReceipts.wrap(provider, { provider: registry.normalizeProviderId(opts.provider, registry.DEFAULT_PROVIDER_ID), account: opts.usageAccount || '' });
  }

  /* CLAUDE-CLI SWITCHES. The host's cost switches for the Claude sign-in route are read by the host (index.js, through its
     one env reader) and asked here each time a claude-cli adapter is built, so every adapter this factory builds (runs,
     extra accounts, aux one-shots, probes) follows the same switch and none reads the environment itself.
       compactTools() -> true: tools ride as signatures instead of JSON Schemas (claude-cli.js COMPACT TOOL TEXT)
       effortMode()   -> 'off' | 'picked' | 'all': whether a run's effort reaches the CLI as --effort (claude-cli.js THE EFFORT
                         A CHILD IS GIVEN). The adapter is handed the effort it is built with (opts.reasoningEffort, as every
                         HTTP adapter is) and the host's word that the Commander picked it (opts.effortPicked); it sends
                         neither while the mode is 'off', so every caller's argv is the one it always was.
     Attached once at boot; absent, or a reader that is not a function = every adapter is built exactly as before. */
  let claudeCliSwitches = null;
  function attachClaudeCli(readers) { claudeCliSwitches = (readers && typeof readers === 'object') ? readers : null; return claudeCliSwitches; }
  function claudeCliSwitch(name) {
    const read = claudeCliSwitches && claudeCliSwitches[name];
    return typeof read === 'function' ? read() : undefined;
  }

  function selectProvider(opts) {
    opts = opts || {};
    // Configured OAuth fallbacks need metadata at admission, but authentication only if used.
    // Cache a successful activation for this run. Failed activation stays retryable, and a
    // cancelled caller never starts refresh/inference. No credential is shared across wrappers.
    // The deferred wrapper is the one thing guarded: its metadata and live adapters are built unguarded, so a request
    // is scrubbed exactly once, against one held-list snapshot.
    if (typeof opts.tokenProvider === 'function') {
      const base = Object.assign({}, opts); delete base.tokenProvider;
      const metadata = buildAdapter(base);
      let active = null, live = null;
      const activate = () => {
        if (!active) {
          active = Promise.resolve().then(() => opts.tokenProvider()).then(token => {
            live = buildAdapter(Object.assign({}, base, { token, headers: typeof opts.headersProvider === 'function' ? opts.headersProvider() : base.headers }));
            return live;
          });
          active.catch(() => { active = null; });
        }
        return active;
      };
      const deferred = Object.assign({}, metadata);
      // After activation, metadata must follow the same adapter/catalog as inference.
      // Otherwise a freshly discovered context window or reasoning setting would stay stale.
      for (const name of Object.keys(metadata)) {
        if (typeof metadata[name] === 'function') deferred[name] = (...args) => (live || metadata)[name](...args);
      }
      if (metadata.listModels) deferred.listModels = async (...args) => (await activate()).listModels(...args);
      if (metadata.verifyCredential) deferred.verifyCredential = async (...args) => (await activate()).verifyCredential(...args);
      deferred.stream = async function* (req) {
        if (req && req.signal && req.signal.aborted) return;
        // Token refresh can be shared/cached independently of this run. Let Stop release this
        // caller immediately without cancelling a refresh another caller may still need.
        const signal = req && req.signal;
        let provider;
        if (signal) {
          let cancel;
          const cancelled = new Promise(resolve => {
            cancel = () => resolve(null);
            signal.addEventListener('abort', cancel, { once: true });
            if (signal.aborted) cancel();
          });
          try { provider = await Promise.race([activate(), cancelled]); }
          finally { signal.removeEventListener('abort', cancel); }
        } else provider = await activate();
        if (!provider) return;
        if (req && req.signal && req.signal.aborted) return;
        yield* provider.stream(req);
      };
      return guarded(receipted(deferred, opts));
    }
    return guarded(receipted(buildAdapter(opts), opts));
  }

  // the concrete adapter for one provider profile (unguarded: selectProvider is the only caller)
  function buildAdapter(opts) {
    const id = registry.normalizeProviderId(opts.provider, registry.DEFAULT_PROVIDER_ID);
    const profile = registry.getProviderProfile(id);
    if (!profile) throw new Error('unknown provider: ' + (opts.provider || ''));
    if (rateLimits && typeof opts.fetch === 'function') opts = Object.assign({}, opts, { fetch: rateLimits.wrapFetch(id, opts.fetch) });
    if (subUsage && profile.adapter === 'codex' && typeof opts.fetch === 'function') opts = Object.assign({}, opts, { fetch: subUsage.wrapFetch(id, opts.usageAccount || '', opts.fetch) });

    if (profile.adapter === 'codex') {
      return getCodex().makeCodexProvider(Object.assign({
        fetch: opts.fetch,
        token: opts.token,
        renewToken: opts.renewToken,   // optional 401-recovery seam — the host's force-refresh (see codex.js header)
        baseUrl: opts.baseUrl || profile.baseUrl,
        reasoningEffort: opts.reasoningEffort
      }, catalogFor(id, opts.baseUrl || profile.baseUrl, null, false)));
    }
    if (profile.adapter === 'openrouter') {
      return getOpenRouter().makeOpenRouterProvider({
        fetch: opts.fetch,
        clock: opts.clock,
        key: opts.key,
        baseUrl: opts.baseUrl || profile.baseUrl,
        referer: opts.referer,
        reasoningEffort: opts.reasoningEffort
      });
    }
    if (profile.adapter === 'openai-compatible') {
      // Device-OAuth providers (grok/kimi) authenticate the OpenAI-compatible endpoint with their OAuth ACCESS
      // TOKEN riding in AS the Bearer key (opts.token). Static per-provider wire headers (e.g. kimi's X-Msh-*)
      // merge UNDER any caller-supplied runtime headers (e.g. the dynamic X-Msh-Device-Id / X-Msh-Os-Version).
      const isDeviceOAuth = profile.authType === 'oauth_device_code';
      // Endpoint truth: the adapter no longer defaults an empty base URL to api.openai.com (it used to,
      // which silently rerouted an unlinked starnet run — credential included — to OpenAI and produced that
      // vendor's "invalid model ID"; 2026-08-25 stranded-user incident). Refuse HERE, where the provider id
      // is known, so the error names the actual remedy instead of a generic construction failure.
      if (!(opts.baseUrl || profile.baseUrl)) {
        throw new Error(id === 'starnet'
          ? 'STARNET is not linked on this station — link it in SETTINGS to run on credits (relink if you recently unlinked or reinstalled)'
          : 'provider ' + id + ' has no endpoint configured (base URL missing)');
      }
      /* An Ollama server added as a CUSTOM OpenAI-compatible endpoint (http://…:11434/v1) got none of the Ollama
         profile's wire fixes: /v1 runs it at the server's default window (4k) and silently cuts a ~21k-token task
         prompt to its tail, so a local Qwen lead never even saw team.dispatch (2026-10-11 user report). Such an
         endpoint borrows the Ollama profile's WIRE (native /api/chat + sized window, output ceiling, model-load
         timeout); the native path still drops back to /v1 by itself when the server has no /api/chat. */
      const wire = (id === 'custom' && looksLikeOllama(opts.baseUrl || profile.baseUrl) && registry.getProviderProfile('ollama')) || profile;
      const mergedHeaders = (profile.extraHeaders || opts.headers)
        ? Object.assign({}, profile.extraHeaders || {}, opts.headers || {})
        : undefined;
      const orCache = profile.explicitCache === 'openrouter' ? getOpenRouter() : null;
      const agentApi = id === 'perplexity' && typeof require === 'function' && typeof process !== 'undefined' && process.env.STARNET_PERPLEXITY_AGENT === '1'
        ? require('./perplexity-agent.js') : null;
      return getOpenAICompatible().makeOpenAICompatibleProvider(Object.assign({
        fetch: opts.fetch,
        clock: opts.clock,
        // device-OAuth errors must carry the provider's NAME (e.g. "Grok (xAI) http 401 - …") so a mid-run
        // token death classifies to the ⏼ RECONNECT door, mirroring the pre-run oauthLabel() wrap. Keyed
        // openai-compatible providers keep the generic label (their recovery door is the key field either way).
        label: isDeviceOAuth ? (profile.name || profile.id) : undefined,
        // the routed-catalog hint is for a VENDOR's own API; a user-run endpoint's ids are legitimately vendor/model (#126)
        routedIdHint: id !== 'custom' && id !== 'ollama',
        key: isDeviceOAuth ? (opts.token || opts.key) : opts.key,
        baseUrl: opts.baseUrl || profile.baseUrl,
        chatPath: agentApi ? (/\/v1\/?$/.test(opts.baseUrl || profile.baseUrl) ? '/responses' : '/v1/responses') : profile.chatPath,
        agentApi,
        modelsPath: profile.modelsPath,
        modelsRequireAuth: profile.modelsRequireAuth !== false && id !== 'custom',
        reasoningEffort: opts.reasoningEffort,
        // profile wire hints: does this endpoint document `reasoning_effort`, and is tool support
        // asserted/denied at the provider level (fallback when the catalog carries no capability data)?
        sendReasoningEffort: !agentApi && profile.wireReasoningEffort === true,
        // per-model levels the profile documents where the catalog publishes none (openai), the OFF value an
        // endpoint documents outside its declared lists (deepseek 'none'), and DeepSeek's reasoning_content replay
        reasoningModels: profile.reasoningModels,
        reasoningOffEffort: profile.reasoningOffEffort,
        replayReasoningContent: profile.replayReasoningContent === true,
        supportsTools: typeof profile.supportsTools === 'boolean' ? profile.supportsTools : null,
        // wireStreamOptions:false = endpoint rejects/lacks stream_options (usage streams by default there)
        includeUsage: profile.wireStreamOptions === false ? false : opts.includeUsage,
        staticModels: profile.staticModels,
        // prices.js family for endpoints whose /models carries no pricing (null = stays honestly unpriced)
        priceFamily: (typeof profile.priceFamily === 'string') ? profile.priceFamily : null,
        // an endpoint that relays to OpenRouter (the managed proxy) takes OpenRouter's cache breakpoints verbatim
        cacheControl: orCache ? orCache.applyCacheControl : null,
        cacheAnchors: orCache ? orCache.cacheAnchorsFor : null,   // where those breakpoints let a read land
        prefixFold: orCache ? orCache.prefixFoldFor : null,   // ...and whether a fold can read the run's own prefix through them (W2.7)
        // Local runtimes may need to load a model before returning headers. Hosted providers retain the
        // shared 30s connect ceiling; only profiles that prove a different need override it (an env override wins).
        connectTimeoutMs: resolveMaxOutputTokens(wire, 'connectTimeoutMs') || undefined,
        // Output ceiling: only profiles that declare one (Ollama) send max_tokens; an env override wins.
        maxTokens: resolveMaxOutputTokens(wire),
        maxChatTokens: resolveMaxOutputTokens(wire, 'maxChatOutputTokens'),
        // Ollama: chat on the native /api/chat with a request-sized window (registry `nativeOllama`); an env pin or
        // ceiling wins over the profile's, the same way the output ceilings above resolve.
        nativeOllama: wire.nativeOllama === true,
        // ...and whether that native wire was only BORROWED on the URL's look (a CUSTOM card): a server that then proves
        // it is not Ollama is StarNet's wrong guess, so the turn moves to /v1 instead of blaming the user's card.
        nativeOllamaBorrowed: wire !== profile && wire.nativeOllama === true,
        numCtx: resolveMaxOutputTokens(wire, 'numCtx'),
        maxCtx: resolveMaxOutputTokens(wire, 'maxCtx'),
        // ...and the window the user gave Ollama itself, as far as StarNet's own environment knows it (Ollama's own variable;
        // the adapter applies it only to a server on this computer and never asks past it)
        hostCtx: wire.nativeOllama === true ? resolveMaxOutputTokens({ hostCtxEnv: 'OLLAMA_CONTEXT_LENGTH' }, 'hostCtx') : 0,
        waitNoteMs: resolveMaxOutputTokens(wire, 'waitNoteMs'),   // native Ollama: when an unanswered request names its placement (#99)
        /* LOCAL RUNTIME PROFILE: a CUSTOM card on its own /v1 wire (not one that borrowed Ollama's native wire). The adapter
           applies these only when the endpoint's host is on this computer or this network (endpoint-facts scope); a public
           host is sent exactly what it was before. */
        localSilence: id === 'custom' && wire === profile,
        localConnectTimeoutMs: (id === 'custom' && wire === profile) ? resolveMaxOutputTokens(profile, 'localConnectTimeoutMs') : 0,
        localWaitNoteMs: (id === 'custom' && wire === profile) ? resolveMaxOutputTokens(profile, 'localWaitNoteMs') : 0,
        localConnectEnv: (id === 'custom' && wire === profile) ? String(profile.localConnectTimeoutMsEnv || '') : '',
        defaultContext: opts.defaultContext,
        headers: mergedHeaders,
        // run attribution header (starnet only — the profile names it; see openai-compatible requestHeaders)
        runIdHeader: typeof profile.runIdHeader === 'string' ? profile.runIdHeader : undefined
      }, catalogFor(id, opts.baseUrl || profile.baseUrl, opts.key, !isDeviceOAuth)));
    }
    if (profile.adapter === 'anthropic') {
      return getAnthropic().makeAnthropicProvider(Object.assign({
        fetch: opts.fetch,
        clock: opts.clock,
        key: opts.key,
        baseUrl: opts.baseUrl || profile.baseUrl,
        reasoningEffort: opts.reasoningEffort
      }, catalogFor(id, opts.baseUrl || profile.baseUrl, opts.key, true)));
    }
    if (profile.adapter === 'gemini') {
      /* GEMINI OAUTH: a Google sign-in rides Google's Code Assist backend (gemini.js codeAssist mode) with its access
         token (opts.token). The host's codeAssistFor(token) names that sign-in's stored project and the one-shot
         resolver that finds it (code-assist.js setupUser). Like every OAuth adapter, it gets no keyed catalog scope. */
      const signIn = profile.authType === 'oauth_device_code';
      return getGemini().makeGeminiProvider(Object.assign({
        fetch: opts.fetch,
        clock: opts.clock,
        key: signIn ? '' : opts.key,
        baseUrl: opts.baseUrl || profile.baseUrl,
        reasoningEffort: opts.reasoningEffort,
        codeAssist: signIn ? Object.assign({ token: opts.token || '' }, typeof opts.codeAssistFor === 'function' ? opts.codeAssistFor(opts.token || '') : {}) : undefined
      }, catalogFor(id, opts.baseUrl || profile.baseUrl, signIn ? null : opts.key, !signIn)));
    }
    if (profile.adapter === 'claude-cli') {
      // A local child process, not HTTP: no fetch/key/baseUrl — the CLI's own sign-in is the credential.
      // configDir = an extra connected account (subscription stacking); absent = the CLI's default sign-in.
      return getClaudeCli().makeClaudeCliProvider({ clock: opts.clock, configDir: opts.configDir || undefined,
        onRateLimit: subUsage ? info => subUsage.observeClaude(opts.usageAccount || '', info) : undefined,
        compactTools: claudeCliSwitch('compactTools') === true,
        reasoningEffort: opts.reasoningEffort, effortPicked: opts.effortPicked === true, effortMode: claudeCliSwitch('effortMode') });
    }
    if (profile.adapter === 'agy') return externalHarnessAdapter(profile);
    throw new Error('provider adapter is not wired: ' + profile.adapter);
  }

  if (init.rateLimits) attachRateLimits(init.rateLimits);
  if (init.subUsage) attachSubUsage(init.subUsage);
  if (init.catalogCache) attachCatalogCache(init.catalogCache);
  if (init.requestScrub) attachRequestScrub(init.requestScrub);
  if (init.usageReceipts) attachUsageReceipts(init.usageReceipts);
  if (init.claudeCli) attachClaudeCli(init.claudeCli);

  /* AN EXTERNAL HARNESS IS NOT A MODEL (Antigravity terms §6: never "a raw model proxy for an external agent loop").
     The run host hands an antigravity crew member's whole run to sidecar/agy/runner.js; this adapter only answers the
     metadata the host reads on the way (catalog, prices, limits). Its stream() refuses, so a pass that would call the
     route as a bare brain (reflection, a title, a summary fold) fails loudly instead of quietly proxying agy. */
  function externalHarnessAdapter(profile) {
    const models = (profile.staticModels || []).map(m => Object.assign({ pricing: { prompt: '0', completion: '0' } }, m));
    const ctx = id => { const m = models.find(x => x.id === String(id || '')); return (m && m.context_length) || 1000000; };
    return {
      externalHarness: true,
      async *stream() {   // eslint-disable-line require-yield
        throw Object.assign(new Error(profile.name + ' runs as a crew member with its own tools; it is never called as a bare model'), { code: 'external_harness', status: 400 });
      },
      listModels: async () => models.map(m => Object.assign({}, m)),
      verifyCredential: async () => ({ ok: true, credentialVerified: false, status: 'external_harness', reachable: true }),
      contextLimit: ctx,
      outputLimit: () => 0,
      priceOf: () => ({ in: 0, out: 0 }),
      supportsTools: () => true,
      release() {}
    };
  }

  return {
    selectProvider,
    PROVIDER_IDS,
    getProviderProfile: registry.getProviderProfile,
    listProviderProfiles: registry.listProviderProfiles,
    normalizeProviderId: registry.normalizeProviderId,
    providerUsesCodex: registry.providerUsesCodex,
    providerUsesDeviceOAuth: registry.providerUsesDeviceOAuth,
    defaultReasoningEffortForProvider: registry.defaultReasoningEffortForProvider,
    providerRequiresKey: registry.providerRequiresKey,
    providerRequiresBaseUrl: registry.providerRequiresBaseUrl,
    attachRateLimits: attachRateLimits,
    attachSubUsage: attachSubUsage,
    attachCatalogCache: attachCatalogCache,
    attachRequestScrub: attachRequestScrub,
    attachUsageReceipts: attachUsageReceipts,
    attachClaudeCli: attachClaudeCli
  };
  }

  const defaultFactory = makeProviderFactory();
  return Object.assign({ makeProviderFactory }, defaultFactory);
});
