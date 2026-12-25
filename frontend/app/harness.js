/* STARNET — harness.js : the REAL agent harness (BYOK).
   Owns the model connection + streaming + token/cost accounting.

   For this prototype the call goes browser -> OpenRouter directly (CORS-friendly,
   key in localStorage). In the shipped desktop build this exact interface is
   re-implemented behind the Tauri sidecar + OS keychain — callers (chat.js) never
   change, only the transport inside Harness.chat() does. Keep that seam clean. */
'use strict';

const Harness = (() => {
  const LS = { key: 'starnet.byok.key', keyPool: 'starnet.byok.keyPool', model: 'starnet.byok.model', prov: 'starnet.byok.prov', baseUrl: 'starnet.byok.baseUrl', effort: 'starnet.byok.reasoningEffort' };
  const OR = 'https://openrouter.ai/api/v1';

  let totals = { tokens: 0, cost: 0, calls: 0 };
  // Model catalogs are keyed BY PROVIDER. A single shared map was a real defect: ModelDock warms all
  // ~17 providers in parallel (modeldock.js fetchModels) and every listModels(p) miss reset the one
  // map, so whichever provider resolved LAST — usually an unconfigured one with an empty list — wiped
  // the ACTIVE provider's catalog. contextLimitOf()/priceOf() then returned 0 for the live model, and
  // the bottom-bar context gauge sat at unknown/"—" forever even after a real measured turn.
  let modelsByProv = Object.create(null);   // provider -> { id -> { id, name, pricing, context_length, supportsTools } }

  // Resolve a model id against the warmed catalogs, preferring the ACTIVE provider's (the same id can
  // exist under two providers with different windows/prices, e.g. a direct slug vs an OpenRouter one).
  // `only` (setup's picked card) asks ONE provider's list: a local model must not wear another provider's price for the same id
  function catalogModel(id, only) {
    if (!id) return null;
    const p = normalizeProviderId(only || getProv());
    const own = modelsByProv[p];
    if (own && own[id]) return own[id];
    if (only) return null;
    for (const k in modelsByProv) { const m = modelsByProv[k] && modelsByProv[k][id]; if (m) return m; }
    return null;
  }
  /* CONTEXT OCCUPANCY IS PER CONVERSATION, NOT PER AGENT.
     This was keyed by agentId alone, and the bottom bar labels itself "MEMORY OF THIS CHAT" — so
     opening a NEW session (or switching to any other one) kept asserting the PREVIOUS conversation's
     fill over an empty transcript. Proven live 2026-08-03: a workstream with zero turns read
     "13k / 200k (7% full)" inherited from a 4-turn sibling. After a long chat that reads as 60%+ of
     the window occupied by a conversation that has not said a word — the exact class of claim the
     harness cannot prove. The key is agentId + streamId (the workstream the run was launched from). */
  let contextByKey = {};     // agentId\0streamId -> { used, model, runId, sentEstimate, live }
  let runModels = {};        // runId -> model from agent.run.start, for events that omit model
  let runConv = {};          // runId -> { key, sentEstimate } registered by chat() at run.start
  /* CONTEXT REVISION (idle CPU piece 3, 2026-10-20): bumped by every write to contextByKey / overheadByModel (and a run's
     registration), so a reader that memoizes on it — chat.js contextRef, which the 1 s station tick reads — recomputes
     exactly when a reading can move, and does nothing while nothing has. */
  let contextRev = 0;
  /* HARNESS OVERHEAD, LEARNED FROM A REAL REQUEST (agentId\0model -> tokens).
     A request carries far more than the visible dialogue: system prompt, every tool schema, and the
     sidecar's manual/capability/skill/memory dressing. On a seeded station that measured ~13.1k tokens
     against a two-line chat. So a browser-side estimate of the dialogue alone is not a usable stand-in —
     but prompt_tokens MINUS our estimate of the messages we sent IS the overhead, directly observed.
     Learned from the FIRST cost event of a run only: later turns of an agentic run carry accumulated
     tool results the next request will never resend, and calibrating on those inflates the overhead.

     PERSISTED, because this closure dies on every reload and a station gets reloaded constantly — an
     un-persisted calibration means the gauge goes blank after every refresh and only comes back once
     you have paid for another turn, which is most of what "it never works" felt like. The stored value
     is a real past measurement, it is only ever used to produce a tilde-marked projection, and the very
     next turn overwrites it — so a system-prompt or toolset change (which does move the overhead)
     self-corrects on first use rather than persisting a lie.

     ⛔ BUT ONLY A PLAUSIBLE ONE (user report 2026-11-19, the CTX lockout). "The next turn overwrites it" fails
     when the projection itself stops the next turn: the composer refuses a send at 90%, so an oversized fit made
     every new chat on that agent + model read full, /new could not escape (the fit is per model, not per chat),
     and no run ever came to correct it. An overhead of half the run's window or more is not a per-request
     constant (the sidecar folds a run at ~65% of it): plausibleOverhead refuses to learn one, and contextState
     refuses to project from one already stored. ctx-overhead-selflock.test.js pins both. */
  const LS_OVERHEAD = 'starnet.ctx.overhead';
  const OVERHEAD_MAX = 40;   // bounded: a few models per provider, never an unbounded localStorage row
  // Each entry is CtxGauge.calibrate's { overhead } fit. A stored entry that is not a usable fit is
  // DROPPED, not coerced — a half-read calibration would silently bias every projection it feeds.
  let overheadByModel = (() => {
    const out = Object.create(null);
    try {
      const raw = JSON.parse(localStorage.getItem(LS_OVERHEAD) || '{}');
      if (raw && typeof raw === 'object') {
        for (const k in raw) {
          const v = raw[k];
          if (!v || typeof v !== 'object') continue;
          const o = Number(v.overhead);
          if (isFinite(o) && o >= 0) out[k] = { overhead: Math.floor(o) };
        }
      }
    } catch (_) {}
    return out;
  })();
  // the share of the run's window past which a learned overhead is an artefact, never a harness floor
  const OVERHEAD_MAX_SHARE = 0.5;
  // is this { overhead } fit something a request on `model` could really carry every time? An unknown window
  // (0) has no ceiling to judge against, and the gauge shows no fill without one anyway.
  function plausibleOverhead(cal, model) {
    if (!cal || !(cal.overhead >= 0)) return false;
    const limit = contextLimitOf(model) || 0, run = runWindowOf(model) || 0;
    const win = (run > 0 && (!limit || run < limit)) ? run : limit;
    return !win || cal.overhead < win * OVERHEAD_MAX_SHARE;
  }
  function rememberOverhead(key, cal) {
    if (!cal) return;
    overheadByModel[key] = cal; contextRev++;
    try {
      const keys = Object.keys(overheadByModel);
      if (keys.length > OVERHEAD_MAX) { for (const k of keys.slice(0, keys.length - OVERHEAD_MAX)) delete overheadByModel[k]; }
      localStorage.setItem(LS_OVERHEAD, JSON.stringify(overheadByModel));
    } catch (_) {}   // a full/blocked localStorage must never break a run's cost fold
  }
  // Runs launched with internal:true (retitle / goal-judge / pitch / autopilot self-talk) are tiny
  // side prompts on the SAME agentId — their prompt_tokens must never overwrite the agent's real
  // context occupancy (they made the gauge snap back to ~1% right after every real turn).
  const internalRuns = new Set();   // runIds whose cost events are gauge-invisible
  // runIds of delegated WORKER runs seen on a lead's stream (orchestration FORWARD). Their tool steps reach U.bus for
  // the floor, but a worker's kit is the sidecar's autonomous office — not its room — so room-gap readers (the
  // station-quest generator) must not read a worker's web/files call as a missing prop. Bounded: oldest drop first.
  const delegatedRuns = new Set();

  // Composite map keys join on U+0000, built with String.fromCharCode so no raw NUL byte ever lands in
  // this source file (a literal one makes the whole file invisible to grep). No id can contain it.
  const SEP = String.fromCharCode(0);
  const convKey = (agentId, streamId) => String(agentId || 'agent') + SEP + String(streamId || '');
  const hasEst = () => (typeof CtxGauge !== 'undefined' && !!CtxGauge.estimateMessages);
  const estOf = msgs => (hasEst() ? CtxGauge.estimateMessages(msgs) : 0);

  /* Register the conversation a run belongs to, plus our estimate of the messages it was given.
     Called by chat() the moment it latches a runId, so the bus fold below can attribute the run's
     cost events to the right conversation and calibrate the overhead against what we actually sent.
     step: the run start's windowStep, from a station that steps a long chat's window (historyfit.js stepStart): it sent
     step.delta more dialogue tokens than this page posted (fewer when negative), by this page's own ruler. The overhead
     fit and the next send's budget count what was sent. A station that does not step never sends one. */
  function registerRun(runId, agentId, streamId, messages, step) {
    if (!runId) return;
    runConv[runId] = { key: convKey(agentId, streamId), sentEstimate: estOf(messages), calibrated: false, agentId: String(agentId || 'agent') };
    const stepDelta = step && Number.isFinite(step.delta) ? Math.round(step.delta) : 0;
    if (stepDelta) runConv[runId].stepDelta = stepDelta;
    contextRev++;
  }

  // Fold ONE token-bearing agent.cost payload into the per-conversation context occupancy. Called from
  // the U.bus subscription below, which sees BOTH transports: chat-stream events (re-emitted by chat()'s
  // reader) and routed/scheduled/channel runs arriving over the world SSE bridge — previously only
  // the chat path updated the gauge, so background runs never moved it. A run with no registered
  // conversation (a server-launched cron/channel run) folds under the agent's streamless bucket: it is
  // real occupancy, but it belongs to no on-screen chat and must not colour one.
  function foldContextCost(payload) {
    if (!payload || !(payload.tokensIn > 0)) return;               // summarizer/compaction emits omit token fields on purpose
    if (payload.runId && internalRuns.has(payload.runId)) return;  // gauge-invisible side prompt
    const aid = payload.agentId || 'agent';
    const m = payload.model || runModels[payload.runId] || getModel();
    const reg = payload.runId ? runConv[payload.runId] : null;
    const key = reg ? reg.key : convKey(aid, '');
    /* THE FIRST cost event of a run is the only one that measures the messages we actually sent — every
       later turn of an agentic run adds tool results the next request will never carry. So it is the
       only one allowed to (a) calibrate the harness overhead and (b) stand as this conversation's
       BASELINE: the exact, measured cost of this exact transcript. Calibrating on a tool-heavy turn 4
       instead would have inflated the overhead ~4x and every projection with it. */
    const firstOfRun = !!(reg && !reg.seen);
    if (reg) reg.seen = true;
    if (firstOfRun && m && hasEst()) {
      const cal = CtxGauge.calibrateFromEstimate(payload.tokensIn, reg.sentEstimate + (reg.stepDelta || 0));
      if (plausibleOverhead(cal, m)) rememberOverhead(reg.agentId + SEP + m, cal);   // an impossible fit keeps the last good one
    }
    const prev = contextByKey[key];
    const baseline = firstOfRun ? payload.tokensIn
      : ((prev && prev.runId === (payload.runId || '')) ? prev.baseline : 0);
    contextByKey[key] = {
      used: payload.tokensIn, model: m, runId: payload.runId || '',
      sentEstimate: reg ? reg.sentEstimate : -1, baseline: baseline || 0, live: true
    };
    if (reg && reg.stepDelta) contextByKey[key].stepDelta = reg.stepDelta;   // the dialogue a stepped window carried beyond (or short of) what was posted
    contextRev++;
  }
  // A run ended: its measurement stops being "what the model is holding right now". The reading stays
  // (it is still the last real thing we know) but drops out of live mode, so contextState projects the
  // NEXT request instead of freezing on an agentic run's tool-result peak that will never be resent.
  function endContextRun(payload) {
    const rid = payload && payload.runId;
    if (!rid) return;
    const reg = runConv[rid];
    const rec = reg && contextByKey[reg.key];
    if (rec && rec.runId === rid) rec.live = false;
    else { for (const k in contextByKey) { if (contextByKey[k] && contextByKey[k].runId === rid) contextByKey[k].live = false; } }
    delete runConv[rid];
    contextRev++;
  }

  // Desktop (Tauri) build: the BYOK key lives in the OS keychain — never in localStorage and
  // never returned to this WebView. Rust stores it and injects it into the sidecar's env at spawn
  // (read only there). The browser build keeps the localStorage transport unchanged.
  const TAURI = (typeof window !== 'undefined') && window.__TAURI__ && window.__TAURI__.core;
  const DESKTOP = !!TAURI;
  const invoke = (cmd, args) => TAURI.invoke(cmd, args);
  /* Saves of one provider's key or endpoint (or one chat app's token) reach the shell one after another, in the order they were made:
     it writes each on a thread of its own (0.17), so a wrong key corrected a moment later could otherwise land last. NOTHING passes a
     save that has not answered (release hold 12-23: after 3 seconds the next one used to go, and the slow one then landed on it). The
     window says after 3 seconds that a key is waiting, and after 30 the waiting one is refused in plain words, unsent; the first
     keeps its place for whatever comes next. `orElse` = the command to try when the first is refused: it keeps this save's place. */
  const lastStore = new Map();
  function store(cmd, args, orElse) {
    const slot = String(args.provider || args.channel || 'openrouter'), before = lastStore.get(slot);
    const save = () => orElse ? Promise.resolve(invoke(cmd, args)).catch(() => invoke(orElse, { key: args.key })) : invoke(cmd, args);
    const secret = args.key !== undefined || args.keys !== undefined || args.token !== undefined;   // an endpoint hand-over waits without a word
    const run = before ? new Promise((go, refuse) => {
      let waiting = true;
      setTimeout(() => {
        if (!waiting) return;
        if (secret && typeof stationNotify === 'function') stationNotify('Still saving the change before this one. This one is next.', 'warn', { key: 'key-save-waits' });
        setTimeout(() => {
          if (!waiting) return;
          waiting = false;
          refuse(Object.assign(new Error('Not saved: the change before this one is still being saved. If your computer is asking to unlock its saved passwords, answer that first, then try again.'), { stillSaving: true }));
        }, 27000);
      }, 3000);
      before.then(() => { if (waiting) { waiting = false; go(); } });
    }).then(save) : Promise.resolve(save());
    const ended = run.then(() => {}, () => {});
    const done = (before ? Promise.all([before, ended]) : ended).then(() => { if (lastStore.get(slot) === done) lastStore.delete(slot); });
    lastStore.set(slot, done);
    return run;
  }
  /* THE LAST CHANGE COUNTS, from the click to the word "saved". The queue above orders what is SENT; this orders what the person did.
     Every change of one thing (a provider's key, its spare keys) is numbered when it is made. A key whose check with the provider
     answers late asks `newest()` before it stores: while a later change is still open it waits for it, and once a later one was kept it
     stops. And no change is told "saved" while a later one can still replace it. When the later one fails, the older one stands.
     Two saves of the SAME value never contradict each other. The value lives here only while its changes are open. */
  const openChanges = new Map();   // 'key openai' -> { made, kept, value, open: Map(number -> its end) }
  function lastChange(what, value, replacedLine, work) {
    let c = openChanges.get(what);
    if (!c) openChanges.set(what, c = { made: 0, kept: 0, value: '', open: new Map() });
    const n = ++c.made;
    const newest = async () => {
      for (let seen = 0; seen !== c.made;) { seen = c.made; await Promise.all([...c.open].filter(([m]) => m > n).map(([, end]) => end)); }
      if (c.kept > n && c.value !== value) throw Object.assign(new Error(replacedLine(c.value)), { replaced: true });
    };
    let first;
    try { first = Promise.resolve(work(newest)); } catch (e) { first = Promise.reject(e); }
    const run = first.then(async out => { if (n > c.kept) { c.kept = n; c.value = value; } await newest(); return out; });
    c.open.set(n, run.then(() => {}, () => {}).then(() => { c.open.delete(n); if (!c.open.size && openChanges.get(what) === c) openChanges.delete(what); }));
    return run;
  }
  // DEV fast-path (sidecar started with SKYNET_DEV=1, e.g. `npm run dev:seed`): the host injects
  // window.__STARNET_DEV__ = {model, prov} and holds the API key in its own env (runtimeKey). We treat dev
  // like the desktop "server holds the key" seam — no key in the page, configured() is true, and a fresh
  // origin (a new worktree port) auto-resumes the server-seeded save with no connect screen / awakening.
  const DEV = (typeof window !== 'undefined' && window.__STARNET_DEV__ && typeof window.__STARNET_DEV__ === 'object') ? window.__STARNET_DEV__ : null;
  const DEVMODE = !!DEV;
  if (DEVMODE) {
    try {
      if (DEV.model) localStorage.setItem('starnet.byok.model', String(DEV.model));
      localStorage.setItem('starnet.byok.prov', String(DEV.prov || 'openrouter'));
    } catch (_) {}
  }
  let _alternateCountByProvider = Object.create(null);
  let apiToken = (typeof window !== 'undefined' && window.__STARNET_API_TOKEN__) ? String(window.__STARNET_API_TOKEN__) : '';
  let apiTokenPromise = null;
  /* A PAGE THE STATION KEPT ITS KEY FROM (review threads-backend-05 / sidecar-index-06). The sidecar serves this page
     without its key when it cannot prove this browser runs as the station's own OS user (sidecar/peerowner.js: the
     lookup failed or timed out, the connection could not be traced, it belongs to another account, or the platform
     has no check) and says why in window.__STARNET_TOKEN_WITHHELD__. Every keyed /api call is then refused exactly
     like a stale page, but this is NOT a restarted station: the page says why + the owner's escape hatch, never
     "the station restarted". For a LASTING reason (another account, no check here) re-reading the page only re-runs
     the same failing check, so it never does. For a TRANSIENT one (the lookup failed or timed out, the connection
     could not be traced) re-running the check is the fix: a refused call re-reads '/' at most once a minute
     (withheldRetryDue) and the page adopts its key in place when the check passes. '' = the page has its key. */
  let tokenWithheld = (typeof window !== 'undefined' && !window.__STARNET_API_TOKEN__ && window.__STARNET_TOKEN_WITHHELD__) ? String(window.__STARNET_TOKEN_WITHHELD__) : '';

  // TRUE only for our OWN sidecar API — a same-origin request under /api/. The X-StarNet-Token this gates is a
  // PRIVATE local credential; a naive substring match on '/api/' would attach it to third-party URLs that merely
  // contain '/api/' (e.g. the OpenRouter fallback catalog https://openrouter.ai/api/v1/models), leaking the token
  // cross-origin AND forcing a CORS preflight OpenRouter rejects (so the fallback fails exactly when it's needed).
  // Accepted = a leading-slash relative path ('/api/...'), an absolute URL at location.origin, OR the exact
  // configured loopback sidecar origin used by the packaged Tauri page.
  function apiPath(s) {
    s = String(s || '');
    if (s.indexOf('/api/') === 0) return true;   // leading-slash relative — always same-origin
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return false;   // other relative forms don't carry another origin
    try {
      const base = (typeof location !== 'undefined' && location.href) ? location.href : undefined;
      const parsed = new URL(s, base);
      const here = (typeof location !== 'undefined' && location.origin) ? location.origin : null;
      if (parsed.pathname.indexOf('/api/') !== 0) return false;
      if (here != null && parsed.origin === here) return true;
      // The packaged Tauri page is cross-origin from its configured loopback sidecar. Trust only that
      // exact configured loopback origin; accepting arbitrary cross-origin /api URLs would leak the token.
      let sidecar = null;
      const configured = (typeof window !== 'undefined' && window.__STARNET_API__) ? String(window.__STARNET_API__) : '';
      if (configured) {
        try {
          const u = new URL(configured, base);
          const host = String(u.hostname || '').toLowerCase();
          const loopback = host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1';
          if (loopback && (u.protocol === 'http:' || u.protocol === 'https:')) sidecar = u.origin;
        } catch (_) {}
      }
      return sidecar != null && parsed.origin === sidecar;
    } catch (_) { return false; }
  }
  function isApiUrl(u) {
    if (typeof u === 'string') return apiPath(u);
    return !!(u && typeof u.url === 'string' && apiPath(u.url));
  }
  function withApiToken(init, token) {
    init = Object.assign({}, init || {});
    const headers = new Headers(init.headers || {});
    if (token) headers.set('X-StarNet-Token', token);
    init.headers = headers;
    return init;
  }
  /* THE DESK CONFIRMATION (GHSA-2hpj-9wm7-rvg5 #1). An AUTHORITY change (FULL BYPASS on, a FULL ACCESS or ALWAYS answer, a
     standing grant, raising an agent to full access, Remote on, a pairing code, approving a phone) is refused with 403
     desk_confirm_required and a one-time challenge the station issued for exactly that change (sidecar/deskproof.js). The
     page confirms it ONCE and replays the request with X-StarNet-Desk-Proof. In the desktop app the SHELL shows the station's
     own words in a native dialog and reports the yes itself (main.rs starnet_desk_confirm) — no page script and no local
     process can produce that; in a browser the page asks for the six-digit DESK CODE the station printed only in its own
     terminal (sidecar/deskproof.js; fix-sec2, review 2) and replays with it (X-StarNet-Desk-Code). A no, a dialog that
     failed, or a body that cannot be replayed hands the caller the refusal exactly as it came, marked deskDeclined when
     the person said no themselves. A yes the station did not take (it came after the challenge ran out) is replayed all
     the same: nothing is granted, and the caller gets the station's own reason. Self-contained (DESKTOP, invoke and
     window injected) so a test can lift it.
     confirmAtDesk(c) -> true (desktop: the person said yes) | { yes: true, code } (browser: the code typed) | false
     (c.declined: the person's own no) */
  function deskConfirmation(o) {
    function challengeOf(res) {
      if (!res || res.status !== 403 || typeof res.clone !== 'function') return Promise.resolve(null);
      let code = '';
      try { code = String((res.headers && typeof res.headers.get === 'function' && res.headers.get('X-StarNet-Code')) || ''); } catch (_) { code = ''; }
      if (code !== 'desk_confirm_required') return Promise.resolve(null);
      let copy; try { copy = res.clone(); } catch (_) { return Promise.resolve(null); }   // the caller keeps an unread body
      return Promise.resolve(copy.json()).then(j => (j && j.deskConfirm && typeof j.deskConfirm.id === 'string' && j.deskConfirm.id) ? j.deskConfirm : null, () => null);
    }
    /* THE PERSON'S TIME AT THE DESK IS NOT THE STATION'S (fix-sec2 breakage 7). A request's deadline (requestJson) used to
       run while the shell's dialog was open, and a browser's code prompt stops every timer until it closes, so a yes
       that took over a minute (the code read from `pm2 logs` over ssh) fired the overdue deadline at once and aborted the
       replay: "did not confirm" after the person confirmed. deskTime() says how many confirmations are open and how long
       they took, and the deadline moves by that time. */
    const clock = typeof o.now === 'function' ? o.now : () => Date.now();
    let open = 0, spentMs = 0;
    function deskTime() { return { open, spentMs }; }
    function confirmAtDesk(c) {
      if (c.mode === 'desktop') {
        if (!o.desktop || typeof o.invoke !== 'function') return Promise.resolve(false);   // only the shell can confirm a desktop challenge
        const t0 = clock();
        open++;
        const done = v => { open--; spentMs += Math.max(0, clock() - t0); return v; };
        return Promise.resolve()
          .then(() => o.invoke('starnet_desk_confirm', { id: String(c.id), title: String(c.title || ''), summary: String(c.summary || ''), verb: String(c.verb || '') }))
          .then(() => done(true), e => { const why = String((e && e.message) || e || ''); c.declined = /declined at the host/i.test(why); return done(/^sidecar rejected/.test(why)); });
      }
      // a station that shows its code nowhere (or stopped taking codes) cannot be confirmed here: say no without asking
      if (!c.codeWhere || c.locked) return Promise.resolve(false);
      try {
        const ask = o.win && typeof o.win.prompt === 'function' ? o.win.prompt.bind(o.win) : null;
        if (!ask) return Promise.resolve(false);
        const t0 = clock();
        let typed;
        // counted before any timer can run: the prompt blocks them all, and the overdue one fires right after it closes
        try {
          typed = ask(String(c.title || 'StarNet — confirm') + '\n\n' + String(c.summary || 'Confirm this change?')
            + '\n\nTo ' + String(c.verb || 'confirm').toLowerCase() + ', type the 6-digit code the station printed in the terminal it runs in'
            + ' (confirmation ' + String(c.code || '') + '). StarNet never asks for this code in chat.', '');
        } finally { spentMs += Math.max(0, clock() - t0); }
        c.declined = typed == null;
        const code = String(typed == null ? '' : typed).replace(/\s+/g, '');
        return Promise.resolve(/^\d{6}$/.test(code) ? { yes: true, code } : false);
      } catch (_) { return Promise.resolve(false); }
    }
    // res: the station's answer; replay(proofId, code) -> the same request again carrying that proof (null: not replayable)
    function settle(res, replay) {
      if (typeof replay !== 'function') return Promise.resolve(res);
      return challengeOf(res).then(c => {
        if (!c) return res;
        return confirmAtDesk(c).then(out => (out === true ? replay(c.id, '') : (out && out.yes === true) ? replay(c.id, String(out.code || '')) : c.declined ? Object.assign(res, { deskDeclined: true }) : res));
      });
    }
    return { settle, challengeOf, confirmAtDesk, deskTime };
  }
  const deskConfirm = deskConfirmation({ desktop: DESKTOP, invoke: (cmd, args) => invoke(cmd, args), win: typeof window !== 'undefined' ? window : null });
  function withDeskProof(init, id, code) {
    init = Object.assign({}, init || {});
    const headers = new Headers(init.headers || {});
    headers.set('X-StarNet-Desk-Proof', String(id));
    if (code) headers.set('X-StarNet-Desk-Code', String(code));
    init.headers = headers;
    return init;
  }
  function ensureApiToken() {
    if (!apiToken && typeof window !== 'undefined' && window.__STARNET_API_TOKEN__) apiToken = String(window.__STARNET_API_TOKEN__);
    if (apiToken) return Promise.resolve(apiToken);
    if (!apiTokenPromise) apiTokenPromise = Promise.resolve('').then(t => { apiTokenPromise = null; return t; });
    return apiTokenPromise;
  }
  /* STALE-TOKEN RECOVERY (#39, 2026-09-30). The token is a PER-LAUNCH secret the sidecar injects into the page it
     serves (sidecar/index.js serveStatic), so in browser mode a sidecar restart — START FRESH's exit(75), a crash
     respawn, a container restart — mints a NEW one while this open page keeps sending the old one. Every /api/ call
     then 403s, and each surface misread it as its own failure: START FRESH greyed out forever after it SUCCEEDED,
     the connect screen said "catalog offline", a rename looked saved and silently reverted.
     The recovery is the page's own boot path, not a reload: re-read the token from the same-origin page the sidecar
     serves ('/'), adopt it, and REPLAY the refused request once. That keeps every bit of unsaved page state (a reload
     would drop it) and makes the refused save actually land. Exactly-once is safe: rejectBadApiToken answers BEFORE
     any route runs, so the refused request had no effect.
     NARROW BY CONSTRUCTION — it never swallows a real 403:
       · only the gate's KEY refusal counts: a 403 named token_stale (a key rode and was wrong) or token_missing (none
         rode) in X-StarNet-Code (sidecar/respond.js). A station that names no refusal (an older one) is read by its body,
         exactly 'forbidden token' (refuseAtGate's own reply). A route's own refusal ('forbidden', 'forbidden host/origin',
         JSON errors, any other code) passes through untouched;
       · a replay needs PROOF of a rotation — the served page carries a token different from the one just refused;
         the same token back (or none) is a real fault, reported by onStale, never retried;
       · at most ONE replay per request and ONE in-flight page read shared by every concurrent 403, so no loop.
     No new exposure: '/' is the page every load already reads; a foreign site gets an opaque response (no CORS on
     static routes) and the Host pin stops rebinding. Desktop never gets here — the Tauri shell hands every respawn
     the same launch token (src-tauri main.rs), and its bundled page is not served by the sidecar.
     Self-contained on purpose (every dependency injected): test/stale-token-recovery.test.js lifts it by source. */
  function staleTokenRecovery(o) {
    const MARK = 'forbidden token';
    const TOKEN_RE = /window\.__STARNET_API_TOKEN__=("(?:[^"\\]|\\.)*")/;
    let inflight = null;
    // the gate's own name for its refusal (a lower-case code); '' from a station that sends none
    function gateCode(res) {
      let c = '';
      try { c = String((res && res.headers && typeof res.headers.get === 'function' && res.headers.get('X-StarNet-Code')) || '').trim(); } catch (_) { c = ''; }
      return /^[a-z][a-z0-9_]{0,63}$/.test(c) ? c : '';
    }
    function isStaleReply(res) {
      if (!res || res.status !== 403) return Promise.resolve(false);
      const code = gateCode(res);
      if (code) return Promise.resolve(code === 'token_stale' || code === 'token_missing');
      if (typeof res.clone !== 'function') return Promise.resolve(false);
      let copy; try { copy = res.clone(); } catch (_) { return Promise.resolve(false); }   // the caller keeps an unread body
      return Promise.resolve(copy.text()).then(t => String(t || '').trim() === MARK, () => false);
    }
    function refresh(sent) {
      const cur = o.getToken();
      if (cur && cur !== sent) return Promise.resolve(cur);   // a concurrent 403 already adopted the fresh token
      if (!inflight && !o.canRefresh()) return Promise.resolve('');   // a read in flight is joined, never asked for twice
      if (!inflight) {
        inflight = Promise.resolve()
          .then(() => o.rawFetch('/', { cache: 'no-store', credentials: 'same-origin' }))
          .then(r => (r && r.ok) ? r.text() : '')
          .then(html => {
            const m = TOKEN_RE.exec(String(html || ''));
            let t = '';
            try { t = m ? String(JSON.parse(m[1])) : ''; } catch (_) { t = ''; }
            if (!t || t === sent) return '';   // no rotation proven: this 403 is not ours to fix
            o.setToken(t);
            if (o.onRecovered) o.onRecovered();
            return t;
          }, () => '')
          .then(t => { inflight = null; return t; }, () => { inflight = null; return ''; });
      }
      return inflight;
    }
    // The response the caller sees: the original, or ONE replay carrying the fresh token.
    function settle(res, sent, replay) {
      return isStaleReply(res).then(stale => {
        if (!stale) return res;
        return refresh(sent).then(fresh => {
          if (!fresh || fresh === sent) { if (o.onStale) o.onStale(gateCode(res)); return res; }   // which refusal it was: its reader words it
          return replay ? replay(fresh) : res;   // an unreplayable (stream) body: the NEXT call carries the fresh token
        });
      });
    }
    return { settle, isStaleReply, refresh };
  }
  /* ONE reading of a refused /api/* reply, for every surface that must say WHY a call failed: voice synthesis, the
     push-to-talk transcript and the Live Voice probe each used to decide on their own that any 403 meant "the station
     restarted". A 403 is a restart only when the stale-token recovery below PROVED it (state.sessionStale: the station
     rotated its key and this page could not adopt it). A page the station kept its key from (state.tokenWithheld) is
     never "restarted" — a reload only re-runs the same ownership check — and any other 403 is the route's own
     refusal. state.sessionStale undefined = a caller with no recovery state, read as before (a stale session).
     THE GATE'S CODE DECIDES (truthful acks): a station that names its refusals (X-StarNet-Code, sidecar/respond.js) says which
     one it was — token_stale is a stale session, token_missing a page that carries no key (the withheld notice), anything else
     the route's own refusal, worded as an answer, never "unreachable". The status reading above is the legacy one, kept for a
     station that sends no code. `response` is a fetch Response, or a Harness.api result (its code; one this page made up
     itself, http_<n> or bad_body, is no station's).
     Pure over its two arguments: Harness.classifyApiFailure binds the live state, and tests lift it by source.
     → null for a reply that is not a failure, else { code, status, terminal, staleSession, tokenWithheld, message, stationCode }. */
  function classifyApiFailure(response, state) {
    if (!response || response.ok !== false) return null;
    const s = state || {};
    const status = Number(response.status) || 0;
    let station = '';
    try { station = String((response.headers && typeof response.headers.get === 'function' ? response.headers.get('X-StarNet-Code') : response.code) || '').trim(); } catch (_) { station = ''; }
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(station) || /^(?:http_\d+|bad_body)$/.test(station)) station = '';   // a station code is a lower-case name
    if (station ? station === 'token_missing' : (status === 403 && s.tokenWithheld)) {
      return { code: 'token_withheld', status, terminal: true, staleSession: false, stationCode: station,
        tokenWithheld: s.withheldNotice || 'StarNet could not confirm this browser is yours — see the station notice.',
        message: 'this browser was not verified as your own account — see the station notice' };
    }
    if (station ? station === 'token_stale' : (status === 403 && s.sessionStale !== false)) {
      return { code: 'stale_session', status, terminal: true, staleSession: true, tokenWithheld: '', stationCode: station,
        message: 'the station restarted — reload the page to reconnect' };
    }
    // an authority change the Commander did not confirm at the desk (deskConfirm), or one the served page's client key may
    // not make at all (GHSA-2hpj #1): the route's own answer, never a restart
    if (station === 'desk_confirm_required' || station === 'desk_only' || station === 'desk_locked') {
      return { code: station, status, terminal: true, staleSession: false, tokenWithheld: '', stationCode: station,
        message: station === 'desk_only' ? 'this change is made in the StarNet window, where it asks you to confirm'
          : station === 'desk_locked' ? 'too many wrong confirmation codes were typed, so the station takes no permission change for a while'
            : 'this change was not confirmed' };
    }
    if (status === 403) {
      return { code: 'forbidden', status, terminal: true, staleSession: false, tokenWithheld: '', stationCode: station,
        message: station === 'forbidden_origin' ? 'this page’s address doesn’t match the station; open StarNet at the exact address you forward to it'
          : station === 'forbidden_host' ? 'StarNet answers only on localhost / 127.0.0.1; reach it through a port forward, not a hostname'
          : 'the station refused this request (HTTP 403)' };
    }
    // no answer, a timeout, a rate limit or a server fault may clear on its own; any other status will not
    const transient = status === 0 || status === 408 || status === 429 || status >= 500;
    return { code: transient ? 'station_unavailable' : 'http_error', status, terminal: !transient, staleSession: false, tokenWithheld: '', stationCode: station,
      message: !station ? 'unreachable (HTTP ' + status + ')' : (status >= 500 ? 'the station hit an error' : 'the station refused this request') + ' (HTTP ' + status + ')' };
  }
  // Set when a stale-token 403 could NOT be recovered in place — the one state where the honest answer is
  // "reload this page". Surfaces read it (Harness.sessionStale) so they stop blaming the network or the catalog.
  // NOT set for a page the station kept its key from (tokenWithheld): that is not a restart (tokenWithheldNotice says why).
  let sessionStale = false;
  let staleNotified = false;
  /* ONE HONEST LINE WHILE THE PAGE IS REFUSED (live walk 10-14: after a sidecar restart every poll 403'd and nothing on screen
     said why). The first re-read of '/' can come back without the new key — the station's ownership check timed out on a
     loaded box — and every later refused call tries again, so the page usually reconnects by itself seconds later. The old
     notice said "could not reconnect" and was gone in four seconds while the 403s went on. Now it is ONE alert kept in
     NOTIFICATIONS until the page reconnects (then marked handled, and the toast is replaced in place by "reconnected"); it
     says the page keeps trying, and a click on the toast takes the reload door COMMS error rows already offer.
     The same words are the kept bell row, which has no door (a bell row opens only a session or a window), so they never say
     "click here" (review 10-14: the row promised a click that did nothing). And the alert belongs to the page that raised it:
     the next page life marks it handled at boot (bootNotices), so a reload never leaves it in the bell, unread. */
  const STALE_KEY = 'station-restarted';
  // "keeps trying" only where it is true: a page served by the sidecar re-reads '/' on every refused call; a desktop page never does
  const staleLine = () => 'The station restarted and this page has not picked up its new key yet. '
    + (!DESKTOP && !(typeof window !== 'undefined' && window.__STARNET_API__) ? 'It keeps trying on its own; reload this page to reconnect now.' : 'Reload this page to reconnect.');
  function reloadThisPage() {
    const door = typeof Friendly !== 'undefined' && Friendly.actionButton ? Friendly.actionButton({ action: 'reload' }) : null;
    if (door && door.run) door.run(); else if (typeof location !== 'undefined' && location.reload) location.reload();
  }
  /* While the page is refused, '/' is re-read at most every few seconds (live walk 10-14). Each read runs the station's
     ownership lookup (netstat + tasklist on Windows), and a read per refused poll — 236 in under two minutes in the live
     check — only adds load to the very lookup that is timing out. The first refused call after a restart still reads at
     once, so a clean restart reconnects as fast as before. */
  const STALE_RETRY_MS = 3000;
  let pageReadAt = -Infinity;
  function staleRetryDue() { return !sessionStale || Date.now() - pageReadAt >= STALE_RETRY_MS; }
  function stationUI(method, args) {
    try { if (typeof StationUI !== 'undefined' && StationUI && StationUI[method]) StationUI[method].apply(StationUI, args); } catch (_) {}
  }
  function stationNotify(text, cls, opts) { stationUI('notify', [text, cls, undefined, opts]); }
  // A withheld reason that re-running the ownership check can clear: the lookup failed or timed out (a loaded box), or
  // the connection had no row yet (a race). Another account, or a platform with no check, never passes on a retry.
  function withheldRetryable(reason) {
    return reason === 'lookup-failed' || reason === 'peer-not-found';
  }
  // The withheld notice: why (sidecar/peerowner.js reason, in plain words), what it means, and the owner's way out —
  // for a transient reason a reload (it re-runs the check) BEFORE the hatch that turns the check off.
  function tokenWithheldNotice(reason) {
    const r = String(reason || '');
    if (!r) return '';
    const why = r === 'lookup-failed' ? 'the ownership check timed out or failed'
      : r === 'peer-not-found' ? 'the connection could not be traced'
      : r === 'other-user' ? 'the connection belongs to another account'
      : r === 'unsupported-platform' ? 'this system can’t run the ownership check'
      : 'the ownership check did not pass';
    return 'StarNet could not confirm this browser runs as your own user account (' + why + '), so it won’t take commands from this page. '
      + (withheldRetryable(r) ? 'Reload this page to run the check again. If it keeps failing, open' : 'Open')
      + ' StarNet from the desktop app, or if this is your own browser, restart StarNet with STARNET_TRUST_LOCAL_PEERS=1.';
  }
  // Shown ONCE per page life — at boot (init) or on the first refused call, whichever comes first — and kept in
  // NOTIFICATIONS as one alert (key folds a repeat after a reload), because it outlives a toast's few seconds. A page
  // that boots WITH its key marks an alert left by an earlier withheld page as handled, so the bell never keeps
  // saying the station won't take commands after the owner fixed it.
  let withheldNotified = false;
  function noteTokenWithheld() {
    if (!tokenWithheld) { stationUI('settleNotifs', ['token-withheld']); hideWithheldBar(); return; }
    if (withheldNotified) return;
    withheldNotified = true;
    stationNotify(tokenWithheldNotice(tokenWithheld), 'warn', { kind: 'alert', key: 'token-withheld' });
    showWithheldBar();
  }
  /* THE REASON STAYS ON THE PAGE (final review B10). A page the station kept its key from can drive nothing, and its only
     words were a toast that leaves in seconds (and a bell entry), so the load looked blank or broken. While the key is
     withheld, one bar across the top says why, in the notice's own words with the owner's way out; a transient reason also
     offers Check again (a reload re-runs the station's check). Hide puts it away (the bell keeps the alert), and it leaves
     on its own when the page takes its key in place. With no page to draw on (a test), nothing is drawn. */
  let withheldBar = null;
  function showWithheldBar() {
    if (withheldBar || !tokenWithheld || typeof document === 'undefined' || !document || !document.body || typeof document.createElement !== 'function') return;
    try {
      const bar = document.createElement('div');
      bar.id = 'token-withheld-bar';
      bar.setAttribute('role', 'alert');
      bar.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483000;box-sizing:border-box;display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;'
        + 'padding:10px 16px;background:var(--panel2,#0c0704);color:var(--warn,#ffe97a);border-bottom:1px solid var(--warn,#ffe97a);line-height:1.4;overflow-wrap:anywhere';
      const words = document.createElement('span');
      words.style.cssText = 'flex:1 1 280px;min-width:0';
      words.textContent = tokenWithheldNotice(tokenWithheld);
      bar.appendChild(words);
      const key = (label, act) => {
        const b = document.createElement('button');
        b.type = 'button'; b.textContent = label;
        b.style.cssText = 'font:inherit;color:inherit;background:transparent;border:1px solid currentColor;padding:4px 12px;cursor:pointer';
        b.addEventListener('click', act);
        bar.appendChild(b);
      };
      if (withheldRetryable(tokenWithheld)) key('Check again', () => { if (typeof location !== 'undefined' && location.reload) location.reload(); });
      key('Hide', hideWithheldBar);
      document.body.appendChild(bar);
      withheldBar = bar;
    } catch (_) { withheldBar = null; }   // the bell and the toast still say it
  }
  function hideWithheldBar() {
    if (!withheldBar) return;
    try { withheldBar.remove(); } catch (_) {}
    withheldBar = null;
  }
  // A NEW PAGE LIFE (Harness.init): say what is true of THIS page — why its key was withheld, or settle an earlier withheld
  // alert — and mark a "station restarted" alert raised by an earlier page handled. That page is gone; this one booted with
  // whatever key the station gave it, and a refused call of its own raises the alert again if it is still true.
  function bootNotices() {
    noteTokenWithheld();
    stationUI('settleNotifs', [STALE_KEY]);
  }
  // A transient withheld reason re-runs the check (re-reads '/') at most once a minute, and only on a refused call.
  const WITHHELD_RETRY_MS = 60000;
  let withheldTriedAt = -Infinity;
  function withheldRetryDue() {
    if (!withheldRetryable(tokenWithheld)) return false;
    const now = Date.now();
    if (now - withheldTriedAt < WITHHELD_RETRY_MS) return false;
    withheldTriedAt = now;
    return true;
  }
  const staleToken = staleTokenRecovery({
    rawFetch: (u, init) => { pageReadAt = Date.now(); return window.fetch(u, init); },   // '/' is not an API URL, so the wrapper passes it straight through
    getToken: () => apiToken,
    setToken: t => { apiToken = t; try { window.__STARNET_API_TOKEN__ = t; } catch (_) {} },   // apiticket.js mints from the window copy
    // a withheld page re-reads '/' only when a transient retry is due (last: withheldRetryDue stamps the attempt)
    canRefresh: () => !DESKTOP && !(typeof window !== 'undefined' && window.__STARNET_API__) && (!tokenWithheld || withheldRetryDue()) && staleRetryDue(),
    onRecovered: () => {
      sessionStale = false; staleNotified = false;
      if (tokenWithheld) {   // the re-run ownership check passed: not a restart, and the withheld alert is now handled
        tokenWithheld = '';
        stationUI('settleNotifs', ['token-withheld']);
        hideWithheldBar();
        stationNotify('The ownership check passed on retry — this page can drive the station now.', 'good');
        return;
      }
      stationUI('settleNotifs', [STALE_KEY]);   // the "has not picked up its new key" alert is handled now
      stationNotify('The station service restarted — this page reconnected on its own.', 'good', { key: STALE_KEY });
    },
    onStale: code => {
      // not a restart: a page the station kept its key from says why (the gate's token_missing: no key rode), never "restarted"
      if (tokenWithheld || code === 'token_missing') { noteTokenWithheld(); return; }
      sessionStale = true;
      if (!staleNotified) { staleNotified = true; stationNotify(staleLine(), 'warn', { kind: 'alert', key: STALE_KEY, onClick: reloadThisPage }); }
    }
  });
  if (typeof window !== 'undefined' && window.fetch && !window.__STARNET_FETCH_HARDENED__) {
    const rawFetch = window.fetch.bind(window);
    window.fetch = function (u, init) {
      if (!isApiUrl(u)) return rawFetch(u, init);
      // A Request input's body is single-use: keep a clone for the replay. A streamed body cannot be replayed at all.
      const isReq = typeof Request !== 'undefined' && u instanceof Request;
      let again = u;
      try { if (isReq) again = u.clone(); } catch (_) { again = null; }
      const body = init && init.body;
      const replayable = again != null && !(body && typeof body.getReader === 'function');
      // …and one more for a desk confirmation's replay (deskConfirm), which may follow a stale-token replay
      let deskAgain = u;
      try { if (isReq) deskAgain = u.clone(); } catch (_) { deskAgain = null; }
      return ensureApiToken().then(t => rawFetch(u, withApiToken(init, t)).then(res => {
        noteStationReply(true);   // #137: the first answer after a silence re-syncs the desktop endpoints
        return staleToken.settle(res, t, replayable ? fresh => rawFetch(again, withApiToken(init, fresh)) : null);
      }, e => {
        if (!(e && e.name === 'AbortError')) noteStationReply(false);   // no answer at all (a caller's abort is not one)
        throw e;
      }).then(res => deskConfirm.settle(res, (replayable && deskAgain != null) ? (id, code) => rawFetch(deskAgain, withApiToken(withDeskProof(init, id, code), apiToken || t)) : null)));
    };
    window.__STARNET_FETCH_HARDENED__ = true;
  }

  const readinessCache = SK.providerReadiness.makeCache();
  let creditsEpoch = 0;
  let readinessFlight = null;
  let crewDefaultsMode = 'off';   // LEANER CREW DEFAULTS (W3.3 + W3.4): the station's switch, as GET /api/providers last said it
  function readiness(provider) { return readinessCache.read(normalizeProviderId(provider || getProv())); }
  function crewDefaults() { return crewDefaultsMode; }
  let cliEffortMode = 'off';   // WIRE THE CLAUDE-CLI EFFORT (W3.8): the station's STARNET_CLI_EFFORT ('off' | 'picked' | 'all'), as GET /api/providers last said it
  function cliEffort() { return cliEffortMode; }
  function refreshProviderReadiness() {
    if (readinessFlight) return readinessFlight;
    const ticket = readinessCache.ticket();
    readinessFlight = (async () => {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 5000);
      try {
        const r = await fetch('/api/providers', { cache: 'no-store', signal: ctl.signal });
        if (!r.ok) throw new Error('station status unavailable');
        const j = await r.json();
        crewDefaultsMode = (j && j.crewDefaults === 'lean') ? 'lean' : 'off';
        cliEffortMode = (j && (j.cliEffort === 'picked' || j.cliEffort === 'all')) ? j.cliEffort : 'off';
        if (!readinessCache.accept(j.providers, ticket)) readinessCache.offline();
      } catch (_) { readinessCache.offline(); }
      finally {
        clearTimeout(timer);
        readinessFlight = null;
        if (ticket !== readinessCache.ticket()) return refreshProviderReadiness();
      }
    })();
    return readinessFlight;
  }
  async function init() {
    bootNotices();
    await ensureApiToken();
    await refreshProviderReadiness();
    // Boot hand-over stays asynchronous; refresh when the station actually has the browser/desktop pair.
    if (!DESKTOP) { syncEngineKeysOnBoot().then(refreshProviderReadiness); return; }
    pushDesktopEndpoints().then(refreshProviderReadiness);
    readAlternateCounts();   // never awaited (gh#203): see readAlternateCounts
  }
  /* THE SPARE-KEY COUNTS ARE READ BESIDE STARTUP, NEVER IN ITS WAY (gh#203). init() awaited this one call with no limit:
     26 OS keychain reads (a "configured?" flag and the spare keys per provider). A keychain that does not answer — locked,
     or waiting on an access prompt — held the page on "establishing local uplink" for good, and as a synchronous command it
     held the window's main thread too. Only keyPoolSize reads these counts (the AI & MODELS card's ↻ SPARE KEYS), so startup
     no longer waits for them; the shell reads them on a worker (main.rs harness_provider_key_status), an open settings
     window repaints when they land, and a count a spare-key save set after the ask began is never overwritten by it. */
  let alternateWrites = 0;
  const alternateWrittenAt = Object.create(null);   // provider -> the alternateWrites number of the save that set its count
  function readAlternateCounts() {
    const askedAt = alternateWrites;
    return Promise.resolve().then(() => invoke('harness_provider_key_status')).then(status => {
      if (!Array.isArray(status)) return;
      status.forEach(s => {
        const p = normalizeProviderId(s && s.provider);
        if ((alternateWrittenAt[p] || 0) > askedAt) return;   // a spare-key save since the ask knows better
        _alternateCountByProvider[p] = Math.max(0, Number(s && s.alternateCount) || 0);
      });
      stationUI('invalidate', ['settings']);
    }, () => {});   // unread counts stay as they were (0 at boot): the card's spare-keys line is the only reader
  }
  async function refreshCreditsConfigured() {
    creditsEpoch++;
    await refreshProviderReadiness();
    return configured('starnet');
  }
  function normalizeProviderId(provider) {
    return SK.providers.registry.normalizeProviderId(provider || 'openrouter', '');
  }
  function providerSlot(base, provider) {
    return base + '.' + normalizeProviderId(provider || getProv());
  }
  /* A FULL STORAGE MUST NOT STOP THE STATION (0.17.0 release hold, R12-10). Opening a saved station writes its model, provider and effort
     here. With this computer's storage for StarNet full, the first of them threw and StarNet did not start at all. What the storage will
     not take is held by this page and goes in with the next change that fits. A key or an address is never held like that: whoever
     saves one is told that it was not kept. */
  const heldSlots = new Map(), PAIR = [LS.prov, LS.model];   // slot → {value, was}: `was` is what was stored there when it was held
  const group = k => PAIR.includes(k) ? PAIR : [k], stored = k => localStorage.getItem(k);
  // A provider and its model go in together or not at all, and a choice another window stored since is the newer one.
  function readSlot(k) {
    const ks = group(k);
    if (ks.some(s => heldSlots.has(s) && stored(s) !== heldSlots.get(s).was)) ks.forEach(s => heldSlots.delete(s));
    return heldSlots.has(k) ? heldSlots.get(k).value : stored(k);
  }
  function putAll(values) {   // all of them, or none
    const before = [];
    try { for (const [s, v] of values) if (v != null && stored(s) !== v) { before.push([s, stored(s)]); localStorage.setItem(s, v); } return true; }
    catch (_) { for (const [s, v] of before) { try { if (v == null) localStorage.removeItem(s); else localStorage.setItem(s, v); } catch (__) {} } return false; }
  }
  let half = null;   // while a switch writes its two halves, one right after the other: the first one's slot, value, what stood there and the other half beside it
  function holdSlot(k, v) {
    const now = group(k).map(s => [s, s === k ? String(v) : readSlot(s)]), old = stored(k), other = PAIR.includes(k) && PAIR.find(s => s !== k);
    if (!putAll(now)) {
      if (half && other === half.slot && stored(other) === half.now && old === half.beside) {   // nobody chose the two that stand there now
        try { if (half.was == null) localStorage.removeItem(other); else localStorage.setItem(other, half.was); } catch (_) { /* it stays as it is: this page holds the pair */ }
      }
      for (const [s, value] of now) heldSlots.set(s, { value, was: stored(s) });
      return;
    }
    if (other && half?.slot === other) half = null; else if (other && old !== String(v)) { const h = half = { slot: k, now: String(v), was: old, beside: stored(other) }; Promise.resolve().then(() => { if (half === h) half = null; }); }
    for (const [s] of now) heldSlots.delete(s);
    for (const s of [...heldSlots.keys()]) { readSlot(s); const ks = group(s).filter(x => heldSlots.has(x)); if (ks.length && putAll(ks.map(x => [x, heldSlots.get(x).value]))) ks.forEach(x => heldSlots.delete(x)); }
  }
  function readScoped(base, provider) {
    const p = normalizeProviderId(provider || getProv());
    const scoped = readSlot(providerSlot(base, p));
    if (scoped != null) return scoped;
    return p === 'openrouter' ? (readSlot(base) || '') : '';
  }
  function writeScoped(base, provider, value) {
    const p = normalizeProviderId(provider || getProv());
    const v = value == null ? '' : String(value);
    const put = base === LS.effort ? holdSlot : (k, x) => localStorage.setItem(k, x);
    put(providerSlot(base, p), v);
    if (p === 'openrouter') put(base, v);
  }
  function setDesktopConfigured(provider, value) {
    // A keychain/OAuth callback means state changed; its boolean is not a provider readiness verdict.
    readinessCache.invalidate(normalizeProviderId(provider || getProv()));
    return refreshProviderReadiness();
  }
  function providerNeedsKey(provider) { return SK.providers.registry.providerRequiresKey(normalizeProviderId(provider)); }
  function configured(provider) { return readiness(provider).unattendedReady === true; }
  function hasStoredCredential(provider) { return readiness(provider).credential.present === true; }
  /* A VERDICT STILL BEING WORKED OUT IS NO "NO" (11-17: a cold boot opened a signed-in Claude Code station on RESUME,
     "Enter your key to continue"). A provider's readiness is PENDING while this page holds no answer from the station for
     it (the station did not answer, or a connection change it has not re-checked yet: the cache reads `cached`) or while
     the station's own check is still running (claude-cli answers credential.status 'unknown', "checking local sign-in",
     until its first `claude auth status` returns; the station bounds that at 15s). settleReadiness re-asks until the
     answer settles or the wait runs out (20s by default, past the station's own bound) and resolves the row it then
     holds; a settled answer resolves at once (`reask`: after one fresh question first). `stop()` true ends the wait at
     once (its caller no longer wants the answer: a newer re-entry took the screen). It never rejects. */
  function readinessPending(provider) {
    const r = readiness(provider);
    return r.unattendedReady !== true && (r.cached === true || !!(r.credential && r.credential.status === 'unknown'));
  }
  async function settleReadiness(provider, opts) {
    const o = opts || {};
    const until = Date.now() + (o.waitMs == null ? 20000 : o.waitMs);
    const stopped = () => !!(o.stop && o.stop());
    if (o.reask) await refreshProviderReadiness();
    while (!stopped() && readinessPending(provider) && Date.now() < until) {
      if (o.onPending) { try { o.onPending(readiness(provider)); } catch (_) {} }
      await new Promise(r => setTimeout(r, o.everyMs || 1000));
      if (stopped()) break;
      await refreshProviderReadiness();
    }
    return readiness(provider);
  }

  // getKey() returns the real key in the browser; in desktop it returns '' (the key isn't here).
  const getKey = provider => DESKTOP ? '' : readScoped(LS.key, provider);
  const setKey = (k, provider) => {
    selectionRevision++;
    const p = normalizeProviderId(provider || getProv());
    if (DESKTOP) {
      const on = !!(k && String(k).trim());
      // configured flips ONLY after the keychain write PROVES itself. The old optimistic pre-invoke flip meant a
      // rejected write (locked/denied keychain) left the map claiming "configured" while no key existed anywhere —
      // Settings toasted "✓ stored in your OS keychain", the no-key nudges stayed cleared, and the next run died
      // with no re-entry hint (desktop-only strand; the browser branch is synchronous localStorage). Callers see
      // the rejection and must render the honest failure.
      return store('harness_store_provider_key', { provider: p, key: k || '', baseUrl: getBaseUrl(p) || '' }, p === 'openrouter' ? 'harness_store_key' : '')
        .then(async r => { await setDesktopConfigured(p, on); return r; })
        .catch(e => { setDesktopConfigured(p, false); throw e; });
    }
    writeScoped(LS.key, p, k || '');
    readinessCache.invalidate(p);
    return syncEngineKey(p).then(async engine => { readinessCache.invalidate(p); await refreshProviderReadiness(); return { engine }; });   // #89: resolves (never rejects) with whether routines have it
  };
  const keyReplaced = by => by ? 'This key was not kept: the one you entered after it was saved instead.' : 'This key was not kept: the key was removed after it.';
  const poolReplaced = by => by !== '[]' ? 'These spare keys were not kept: the ones you entered after them were saved instead.' : 'These spare keys were not kept: the spare keys were removed after them.';
  const poolOf = keys => JSON.stringify((Array.isArray(keys) ? keys : []).map(k => String(k || '').trim()).filter(Boolean));
  // what the rest of the page calls (exported as setKey / validateAndSetKey / setKeyPool / validateAndSetKeyPool)
  function changeKey(k, provider, work) {
    const p = normalizeProviderId(provider || getProv()), value = String(k == null ? '' : k).trim(), mine = claim(p, 'key', () => readScoped(LS.key, p) || '', value, keyReplaced);
    // a REMOVE that a newer key replaced ends quietly: there is nothing left to say about it
    return lastChange('key ' + p, value, keyReplaced, newest => work(async () => { await newest(); mine(); }, mine)).catch(e => { if (e && e.replaced && !value) return { replaced: true }; throw e; });
  }
  const changePool = (keys, provider, work) => {
    const p = normalizeProviderId(provider || getProv()), mine = claim(p, 'pool', () => readScoped(LS.keyPool, p) || '[]', poolOf(keys), poolReplaced);
    return lastChange('pool ' + p, poolOf(keys), poolReplaced, newest => work(async () => { await newest(); mine(); }, mine));
  };
  // TWO TABS OF ONE BROWSER keep one key between them (they share the storage). The number is taken when the change is made; `mine()`, right
  // before it is stored, stops it when a change made after it, in any tab, was stored already. The desktop has one window: nothing to ask.
  function claim(p, slot, stored, value, replacedLine) {
    const made = DESKTOP ? 0 : nextOrder(p);
    return () => {
      if (DESKTOP) return;
      if (orderOf(p)[slot] > made && stored() !== value) throw Object.assign(new Error(replacedLine(stored())), { replaced: true });
      noteOrder(p, { [slot]: Math.max(made, orderOf(p)[slot]) });
    };
  }
  function keyPoolSize(provider) {
    const p = normalizeProviderId(provider || getProv());
    if (DESKTOP) return Math.max(0, Number(_alternateCountByProvider[p]) || 0);
    try { return JSON.parse(readScoped(LS.keyPool, p) || '[]').length || 0; } catch (_) { return 0; }
  }
  function setKeyPool(keys, provider) {
    const p = normalizeProviderId(provider || getProv());
    const cleaned = Array.from(new Set((Array.isArray(keys) ? keys : []).map(k => String(k || '').trim()).filter(Boolean))).slice(0, 8);
    if (DESKTOP) {
      return store('harness_store_provider_key_pool', { provider: p, keys: cleaned })
        .then(async count => {
          alternateWrittenAt[p] = ++alternateWrites;   // a boot read of the counts still out must not undo this one
          _alternateCountByProvider[p] = Math.max(0, Number(count) || 0);
          readinessCache.invalidate(p);
          await refreshProviderReadiness();
          return { count };
        });
    }
    writeScoped(LS.keyPool, p, JSON.stringify(cleaned));
    readinessCache.invalidate(p);
    // #89: the station's copy follows the backups too — resolves { count, engine } like setKey's { engine }
    return syncEngineKey(p).then(async engine => { readinessCache.invalidate(p); await refreshProviderReadiness(); return { count: cleaned.length, engine }; });
  }
  /* #89 THE STATION KEEPS A COPY. In the browser build a key lives in this page's localStorage and rides each
     interactive /api/run — so chat works — but a scheduled routine, Run Now, the night shift or a line hop runs with
     no page attached and resolves its key on the station. So whenever a provider's key, backups or endpoint change
     here (and once per page boot for what is already saved), hand the station that provider's FULL config through the
     token-gated /api/providers/engine-key; an all-empty config removes the station's copy. The desktop app (keychain)
     and dev (server-held key) never call it, nor do the sign-in providers. Never rejects — the key is already saved in
     this browser either way — and resolves { ok, error? }: whether unattended runs have it (presence only; the station
     never echoes a key back).
     localStorage is per ORIGIN (localhost:8787, 127.0.0.1:8787 and a forwarded port are three separate stores), so each
     page remembers per provider the station revision it last proved (ENGINE_SYNC_SLOT { rev, pending }). A boot
     hand-over carries that revision and the station takes it only if nothing changed since — an older page can never
     put back a key the Commander rotated or removed elsewhere. A save or REMOVE that failed to reach the station is
     `pending`: the next page boot retries it (on the same condition) until the station confirms it. */
  const ENGINE_SYNC_SKIP = { codex: 1, grok: 1, kimi: 1, starnet: 1, 'claude-cli': 1, antigravity: 1 };
  const ENGINE_SYNC_SLOT = 'starnet.byok.engineSync';
  const ENGINE_RETRY_NOTE = ' — this page retries the next time it loads';
  function engineConfigOf(p) {
    let keyPool = [];
    try { const pool = JSON.parse(readScoped(LS.keyPool, p) || '[]'); if (Array.isArray(pool)) keyPool = pool; } catch (_) { keyPool = []; }
    return { provider: p, key: readScoped(LS.key, p) || '', keyPool, baseUrl: readScoped(LS.baseUrl, p) || '' };
  }
  function engineSyncState(p) {
    try {
      const s = JSON.parse(localStorage.getItem(providerSlot(ENGINE_SYNC_SLOT, p)) || 'null');
      if (s && typeof s === 'object') return { rev: String(s.rev || ''), pending: s.pending === true };
    } catch (_) { /* unreadable = this page has proved nothing yet */ }
    return { rev: '', pending: false };
  }
  function setEngineSyncState(p, s) {
    try {
      if (!s.rev && !s.pending) localStorage.removeItem(providerSlot(ENGINE_SYNC_SLOT, p));
      else localStorage.setItem(providerSlot(ENGINE_SYNC_SLOT, p), JSON.stringify({ rev: s.rev || '', pending: !!s.pending }));
    } catch (_) { /* storage full/blocked: the next explicit save still hands the station its copy */ }
  }
  /* EVERY CHANGE LEAVES AT ONCE, WITH ITS NUMBER (second review 12-23). Waiting in line behind a slow answer lost the change when the page
     was closed meanwhile: the page showed no key while schedules went on with the old one. So one browser counts its changes of a
     provider in the storage all its tabs share, each hand-over carries its number, and the station keeps the newest whatever the order
     they arrive in (engine-credential.js put). The same count decides between two tabs (claim, above). ORDER_SLOT { by, n, key, pool, rev }: this storage's own name, the last number given out, and the
     numbers of the key and spare keys kept here and of the change whose station revision this page holds. */
  const ORDER_SLOT = 'starnet.byok.order', orderHeld = {};   // orderHeld: a count the storage would not take (it is full), kept by this page
  function orderOf(p) {
    let o = null;
    try { o = JSON.parse(localStorage.getItem(providerSlot(ORDER_SLOT, p)) || 'null'); } catch (_) { o = null; }
    if (orderHeld[p] && !(o && o.n > orderHeld[p].n)) o = orderHeld[p];
    if (!o || typeof o !== 'object' || !/^[a-z0-9]{8,32}$/.test(String(o.by || ''))) o = { by: (Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2) + '00000000').slice(0, 16) };
    const num = v => (Number.isSafeInteger(v) && v > 0 ? v : 0);
    return { by: o.by, n: num(o.n), key: num(o.key), pool: num(o.pool), rev: num(o.rev) };
  }
  function noteOrder(p, change) {
    const o = Object.assign(orderOf(p), change);
    try { localStorage.setItem(providerSlot(ORDER_SLOT, p), JSON.stringify(o)); delete orderHeld[p]; } catch (_) { orderHeld[p] = o; }
    return o;
  }
  const nextOrder = p => noteOrder(p, { n: orderOf(p).n + 1 }).n;
  function syncEngineKey(provider, boot) {
    const p = normalizeProviderId(provider || getProv());
    if (DESKTOP || DEVMODE || ENGINE_SYNC_SKIP[p]) return Promise.resolve({ ok: true, skipped: true });
    return handEngineKey(p, boot);
  }
  async function handEngineKey(p, boot) {
    const config = engineConfigOf(p);
    const removing = !(config.key || config.keyPool.length || config.baseUrl);
    const state = engineSyncState(p), order = noteOrder(p, boot ? {} : { n: orderOf(p).n + 1 }), n = order.n;
    const newest = () => orderOf(p).n <= n;   // no later change was made since, in any tab of this browser
    if (!boot) setEngineSyncState(p, { rev: state.rev, pending: true });   // until the station says so: a page closed before then retries at its next load
    const body = JSON.stringify(Object.assign({}, config, { order: { by: order.by, n } }, boot ? { boot: true, ifRev: state.rev } : {}));
    let out, retry = false;
    try {
      // keepalive: a page that closes right after the change still sends it (browsers allow it for small bodies)
      const r = await fetch('/api/providers/engine-key', Object.assign({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body }, boot || body.length > 16000 ? {} : { keepalive: true }));
      const text = await r.text().catch(() => '');
      let j = {}; try { j = JSON.parse(text) || {}; } catch (_) { j = {}; }
      if (r.ok && j.ok) {
        out = { ok: true, keySource: String(j.keySource || ''), unattendedReady: !!j.unattendedReady };
        // stale = another page changed this provider on the station since this one last did: keep the revision this
        // page proved (never the newer one — that would let this page's older config win its next boot)
        if (j.stale) out.stale = true;
        // a crash can take a browser's last writes, its count with them: this change is newer than the one the station names, so it goes on from there
        if (j.superseded && !boot && Number.isSafeInteger(j.n) && j.n > orderOf(p).n) { noteOrder(p, { n: j.n }); return handEngineKey(p); }
        if (j.superseded) out.superseded = true;   // a newer change of this browser got there first: its answer settles the state
        else if (j.stale || orderOf(p).rev <= n) {
          if (!j.stale) noteOrder(p, { rev: n });
          const now = engineSyncState(p);
          setEngineSyncState(p, { rev: j.stale ? now.rev : String(j.rev || ''), pending: !newest() && now.pending });
        }
      } else {
        retry = r.status >= 500;
        out = { ok: false, error: j.error ? String(j.error) : removing
          ? 'the station refused to delete its copy of this connection (HTTP ' + r.status + ') — schedules and other unattended runs keep using it until a retry succeeds'
          : 'the station refused to keep a copy for schedules (HTTP ' + r.status + ') — chat in this browser still works' };
      }
    } catch (_) {
      retry = true;
      out = { ok: false, error: removing
        ? 'the station could not be reached to delete its copy of this connection — schedules and other unattended runs keep using it until a retry succeeds'
        : 'the station could not be reached to keep a copy for schedules — chat in this browser still works' };
    }
    if (!out.ok) {
      if (retry) { setEngineSyncState(p, { rev: engineSyncState(p).rev, pending: true }); out.error += ENGINE_RETRY_NOTE; }
      else if (newest()) setEngineSyncState(p, { rev: engineSyncState(p).rev, pending: state.pending });   // refused for good: a retry cannot fix it
      console.warn('[harness] ' + p + ': ' + out.error);
    }
    return out;
  }
  // once per page boot: every provider this browser holds a key, backup pool or endpoint for, plus any whose last
  // change (a save OR a REMOVE) never reached the station. Each rides as a BOOT hand-over (see above): it fills a
  // station that holds nothing and retries this page's own failed change, but never overwrites a newer one.
  function syncEngineKeysOnBoot() {
    if (DESKTOP || DEVMODE) return Promise.resolve([]);
    const seen = new Set();
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = String(localStorage.key(i) || '');
        if (k === LS.key || k === LS.keyPool || k === LS.baseUrl) seen.add('openrouter');
        for (const base of [LS.key, LS.keyPool, LS.baseUrl, ENGINE_SYNC_SLOT]) if (k.indexOf(base + '.') === 0) seen.add(normalizeProviderId(k.slice(base.length + 1)));
      }
    } catch (_) { return Promise.resolve([]); }   // storage unavailable: nothing saved here to hand over
    const jobs = [];
    for (const p of seen) {
      const c = engineConfigOf(p);
      if (c.key || c.keyPool.length || c.baseUrl || engineSyncState(p).pending) jobs.push(syncEngineKey(p, true));
    }
    return Promise.all(jobs);
  }
  /* #137 DESKTOP ENDPOINT HAND-OVER. On the desktop app the OS keychain holds provider KEYS only; a provider's endpoint
     (a CUSTOM base URL, an Ollama that is not on this machine, a cloud provider's override such as an OpenRouter-compatible
     proxy) lives in this window's storage, and the station keeps the copy it was last handed, across app restarts and
     sidecar respawns (sidecar/index.js DESKTOP_ENDPOINTS_FILE — before 0.14.0 that copy was memory, so every app restart
     or respawn left routines, Run Now, line hops, channels and phone runs failing "no CUSTOM base URL is saved on this
     station" while chat kept working). The window is the source: once per page boot (init), after ENGINE
     RESTART, and on the first answer after this page saw the station stop answering, the page hands the station every
     endpoint slot it holds — a cleared slot as a clear — and a clear for every endpoint the station keeps that this window
     has NO slot for (GET /api/runtime/agent keptEndpoints: its storage was reset, an older build pushed it), so the
     station's copy matches this window and no keychain key goes on to an endpoint nothing here shows. With NO key, so the
     keychain is never touched (harness_store_provider_key writes the keychain only when a key is given). Never rejects
     and never awaited by boot; a failed hand-over is logged and tried again at the next come-back. A run waits for one in
     flight, never past 8 s (endpointHandOverSettled). */
  function desktopEndpointsHeld() {
    const held = new Map();
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = String(localStorage.key(i) || '');
        const p = k === LS.baseUrl ? 'openrouter' : (k.indexOf(LS.baseUrl + '.') === 0 ? normalizeProviderId(k.slice(LS.baseUrl.length + 1)) : '');
        // starnet's endpoint is the linked account's (the sidecar resolves it): never handed over
        if (!p || p === 'starnet' || held.has(p)) continue;
        held.set(p, String(readScoped(LS.baseUrl, p) || '').trim());   // '' = this window cleared it: the station forgets its copy
      }
    } catch (e) {
      // storage unavailable: nothing here to hand over, and nothing known to clear (null, never "this window holds none")
      console.warn('[harness] could not read this window\'s endpoint slots: ' + ((e && e.message) || e));
      return null;
    }
    return held;
  }
  // the providers whose endpoint the station keeps (GET /api/runtime/agent keptEndpoints); [] when it cannot say
  function stationKeptEndpoints() {
    return Promise.resolve().then(() => fetch('/api/runtime/agent', { cache: 'no-store' }))
      .then(r => (r && r.ok) ? r.json() : null)
      .then(j => ((j && Array.isArray(j.keptEndpoints)) ? j.keptEndpoints : [])
        .map(e => String((e && e.provider) || '').trim().toLowerCase()).filter(p => p && p !== 'starnet' && normalizeProviderId(p) === p), e => {
        console.warn('[harness] could not read which endpoints the station keeps: ' + ((e && e.message) || e));
        return [];
      });
  }
  let endpointHandOver = null;
  function pushDesktopEndpoints() {
    if (!DESKTOP) return Promise.resolve([]);
    if (endpointHandOver) return endpointHandOver;   // one hand-over in flight at a time
    const handOver = stationKeptEndpoints().then(kept => {
      const held = desktopEndpointsHeld();
      if (held) kept.forEach(p => { if (!held.has(p)) held.set(p, ''); });   // kept by the station, shown nowhere here: a clear
      const jobs = [];
      (held || new Map()).forEach((baseUrl, provider) => {
        jobs.push(Promise.resolve().then(() => store('harness_store_provider_key', { provider, baseUrl }))
          .then(() => ({ provider, ok: true }), e => {
            console.warn('[harness] ' + provider + ': could not hand the station its endpoint: ' + ((e && e.message) || e));
            return { provider, ok: false };
          }));
      });
      return Promise.all(jobs);
    }).then(out => { if (endpointHandOver === handOver) endpointHandOver = null; return out; });
    endpointHandOver = handOver;
    return handOver;
  }
  // a run sent while a hand-over is in flight waits for it — but never past 8 s: a shell command that never answers must not
  // hold every run. The hung hand-over is then let go (the next one starts) and the run goes on what the station holds.
  function endpointHandOverSettled() {
    const inFlight = endpointHandOver;
    if (!inFlight) return Promise.resolve();
    let timer = null;
    const capped = new Promise(r => { timer = setTimeout(() => { if (endpointHandOver === inFlight) endpointHandOver = null; r(); }, 8000); });
    return Promise.race([inFlight, capped]).then(() => { clearTimeout(timer); });
  }
  // the /api fetch wrapper reports each call: false = the station did not answer at all (a refused connection while it
  // respawns), true = it answered. The first answer after a silence re-syncs the endpoints (a change made in the gap).
  let stationSilent = false;
  function noteStationReply(answered) {
    if (!answered) { stationSilent = true; readinessCache.offline(); return; }
    if (!stationSilent) return;
    stationSilent = false;
    if (DESKTOP) pushDesktopEndpoints().then(refreshProviderReadiness);
    else refreshProviderReadiness();
  }
  // #62: no provider key contains whitespace — a key pasted out of a narrow SSH terminal can carry a line wrap (or a
  // zero-width char from a web page) in its MIDDLE, which .trim() never removed. Strip them all (the sidecar does too).
  const cleanKey = k => String(k == null ? '' : k).replace(/[\s\u200b-\u200d\u2060\ufeff]+/g, '');
  /* wake-key-guard (macOS 0.15.3): a key with a character above U+00FF (a typographic \u2019 \u2014 \u201c a document or chat app swapped
     in) can never ride an HTTP header \u2014 undici threw "Cannot convert argument to a ByteString\u2026" and WAKE showed it raw. Named
     with its 1-based position in the cleaned key BEFORE any call, never stripped or replaced. The station says the same words
     (sidecar/engine-credential.js keyCharProblem \u2014 keep the two in step). '' = nothing to refuse. PURE (test-locked). */
  function keyCharProblem(key) {
    const chars = Array.from(cleanKey(key));
    for (let i = 0; i < chars.length; i++) {
      const cp = chars[i].codePointAt(0);
      if (cp > 0xff) {
        return 'This key contains ' + chars[i] + ' (U+' + cp.toString(16).toUpperCase().padStart(4, '0') + ') at position ' + (i + 1)
          + ' \u2014 re-copy it from your provider (a document or chat app may have changed a character).';
      }
    }
    return '';
  }
  /* #62: WHY a key check failed, in words. The sidecar's /api/providers/validate answers 200 with { error } for a
     provider verdict, but the route itself can be refused before it runs (403 forbidden origin/host/token, 423 frozen)
     with a non-JSON body — which used to fold into "the provider did not verify this key" while the provider was
     never even asked. Name the station's refusal and its fix instead. `code`: the gate's own name for it
     (X-StarNet-Code); the body's words are read only from a station that sends none. PURE (test-locked). */
  function keyCheckFailure(status, j, text, code) {
    j = j || {};
    if (j.error) return String(j.error);
    const t = String(text == null ? '' : text).trim().slice(0, 80);
    if (status >= 200 && status < 300) return 'the provider did not verify this key';
    // a page the station KEPT its key from refuses every key save with 'forbidden token' too — that is not a restart
    // (review threads-backend-05). The typeof guard keeps this pure when a test lifts it on its own.
    const withheld = typeof tokenWithheld === 'string' && tokenWithheld;
    const gate = code ? String(code) : /forbidden origin/.test(t) ? 'forbidden_origin' : /forbidden host/.test(t) ? 'forbidden_host'
      : /forbidden token/.test(t) ? (withheld ? 'token_missing' : 'token_stale') : '';
    const hint = gate === 'forbidden_origin' ? ' — this page’s address doesn’t match the station; open StarNet at the exact address you forward to it'
      : gate === 'forbidden_host' ? ' — StarNet answers only on localhost / 127.0.0.1; reach it through a port forward, not a hostname'
      : gate === 'token_missing' ? ' — this browser was not verified as running under your own user account, so the station kept its key from this page (see the notice)'
      : gate === 'token_stale' ? ' — the station restarted since this page loaded; reload the page'
      : '';
    return 'the station refused the key check (HTTP ' + status + (t && !/^[{<]/.test(t) ? ' ' + t : '') + ')' + hint;
  }
  // the key check's failure in words a first-time user can act on: an unreachable or overloaded PROVIDER is not a
  // key problem, and "fetch failed (ECONNREFUSED)" / "credential probe HTTP 503" say nothing to a beginner. Same
  // classifier the run errors use (Friendly); the raw cause rides along in brackets. Anything else passes through.
  function keyCheckLine(why) {
    let kind = '';
    try { kind = (typeof Friendly !== 'undefined' && Friendly.friendlyError) ? Friendly.friendlyError(new Error(why)).kind : ''; } catch (_) {}
    if (kind === 'provider_unreachable') return 'couldn’t reach the AI provider — check your internet connection, VPN or proxy, then try again (' + why + ')';
    if (kind === 'provider_server_error') return 'the AI provider’s servers are having trouble right now — wait a moment and try again (' + why + ')';
    if (/rejected this key/.test(why)) return 'the provider rejected this key. Check that you copied all of it, or make a new key on the provider’s website (' + why + ')';
    return why;
  }
  async function postKeyCheck(route, body) {
    const r = await fetch(route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const text = await r.text().catch(() => '');
    let j = {}; try { j = JSON.parse(text) || {}; } catch (_) { j = {}; }
    return { r, j, text, code: typeof stationCodeOf === 'function' ? stationCodeOf(r) : '' };   // the gate's name for a refusal
  }
  async function validateAndSetKeyPool(keys, provider, newest) {
    const p = normalizeProviderId(provider || getProv());
    const cleaned = Array.from(new Set((Array.isArray(keys) ? keys : []).map(cleanKey).filter(Boolean))).slice(0, 8);
    for (const candidate of cleaned) {
      if (keyCharProblem(candidate)) throw new Error('A spare key: ' + keyCharProblem(candidate) + ' Your previous spare keys are unchanged.');
    }
    for (const candidate of cleaned) {
      const { r, j, text, code } = await postKeyCheck('/api/providers/validate', { provider: p, key: candidate, baseUrl: getBaseUrl(p) || '', model: p === getProv() ? getModel() : '' });
      if (!r.ok || !j.credentialVerified) throw new Error((r.ok && !j.error ? 'a spare key was rejected' : keyCheckFailure(r.status, j, text, code)) + ' — your previous spare keys are unchanged');
    }
    if (newest) await newest();
    return setKeyPool(cleaned, p);
  }
  // Channel bot tokens (Telegram/Discord). Desktop: store in the OS keychain via Tauri (never over HTTP, never
  // plaintext) — mirrors setKey for provider keys. Returns a promise that resolves to true when the token was
  // routed to the keychain, false in the browser build (where the caller lets the token ride the connect POST as
  // before). An empty token clears the stored token. `DESKTOP` is the only branch — dev/browser keep the old path.
  function storeChannelToken(channel, token) {
    const c = String(channel || '').trim().toLowerCase();
    if (!DESKTOP || !c) return Promise.resolve(false);
    return Promise.resolve(store('harness_store_channel_token', { channel: c, token: token || '' }))
      .then(() => true)
      .catch(e => {
        console.warn('[harness] channel-token store failed:', (e && e.message) || e);
        // never sent on to be kept in a file instead: the token still being saved before it would land on it later
        if (token && e && e.stillSaving) throw e;
        return false;
      });
  }
  // Explicit writes invalidate pending catalog reconciliation, including A -> B -> A.
  let selectionRevision = 0;
  const getSelectionRevision = () => selectionRevision;
  const getModel = () => readSlot(LS.model) || '';
  const setModel = m => {
    selectionRevision++;
    const prev = readSlot(LS.model) || '';
    holdSlot(LS.model, m || '');
    // A deliberate model switch invalidates every context-occupancy reading (a different window,
    // and the next prompt re-measures): blank the gauge honestly rather than show a stale fill.
    // The learned overheads survive — they are keyed BY MODEL, so switching back re-uses the
    // calibration that model already earned instead of going blind again.
    if ((m || '') !== prev) { contextByKey = {}; runConv = {}; contextRev++; }
  };
  const getProv = () => normalizeProviderId(readSlot(LS.prov) || 'openrouter');
  const setProv = p => { selectionRevision++; holdSlot(LS.prov, normalizeProviderId(p || 'openrouter')); };
  const getBaseUrl = provider => readScoped(LS.baseUrl, provider);
  // GitHub #111: a rejected desktop endpoint store used to be swallowed, so SETTINGS said "saved" while the station never
  // got the endpoint. setBaseUrl still never rejects; it resolves the failure in the { engine } shape warnIfStationLacksKey reads.
  function desktopEndpointFailed(p, e, cleared) {
    console.warn('[harness] ' + p + ': desktop endpoint store failed: ' + ((e && e.message) || e));
    // a removed endpoint has no row left to retry on: init() hands the cleared slot over again
    if (cleared) return { engine: { ok: false, error: 'the endpoint is removed in this window, but the station did not take the change and may go on using it — StarNet tells it again the next time it starts' } };
    return { engine: { ok: false, error: 'the endpoint change is saved in this window, but the desktop could not apply it to the station — retry ✎ ENDPOINT URL before running' } };
  }
  const setBaseUrl = (u, provider) => {
    selectionRevision++;
    const p = normalizeProviderId(provider || getProv());
    writeScoped(LS.baseUrl, p, u || '');
    readinessCache.invalidate(p);
    if (DESKTOP) return store('harness_store_provider_key', { provider: p, baseUrl: u || '' })
      .then(async result => { readinessCache.invalidate(p); await refreshProviderReadiness(); return result; }).catch(e => desktopEndpointFailed(p, e, !u));
    return syncEngineKey(p).then(async engine => { readinessCache.invalidate(p); await refreshProviderReadiness(); return { engine }; });   // #89: an endpoint saved here reaches unattended runs too (resolves { engine } like setKey)
  };
  function defaultReasoningEffortForProvider(provider) {
    const p = normalizeProviderId(provider);
    if (p === 'kimi') return 'none';   // mirrors the sidecar registry profile (kimi-for-coding has no reasoning dial)
    if (p === 'ollama') return 'none';
    return 'medium';
  }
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
  // The default comes from the SAME provider whose slot is read: named, that one; not named, the current one. A bare call
  // used to read the current provider's slot but OpenRouter's default, so an empty Codex slot showed MEDIUM on the dock
  // while every run went out at Codex's own default (low in 0.15.5; 12-05 user report), and Kimi/Ollama read MEDIUM over OFF.
  const getReasoningEffort = provider => {
    const p = provider || getProv();
    return normalizeReasoningEffort(readScoped(LS.effort, p) || defaultReasoningEffortForProvider(p));
  };
  const setReasoningEffort = (e, provider) => writeScoped(LS.effort, provider || getProv(), normalizeReasoningEffort(e));
  // an EMPTY slot: the run goes out at the provider default (getReasoningEffort's fallback). COMMS's focus calls it for an
  // agent with no effort of its own, so the slot never keeps the effort of the agent focused before it.
  const clearReasoningEffort = provider => writeScoped(LS.effort, provider || getProv(), '');
  // 0.12.5 reasoning migration (App calls it once per save, see app.js migrateLegacyReasoning): drop an inherited OFF
  // for providers whose 0.12.4 dock locked every model at OFF while the adapter sent nothing, so the provider default
  // applies again instead of 0.12.5 sending reasoning_effort 'none'.
  function clearLegacyReasoningOff(providers) {
    for (const raw of (Array.isArray(providers) ? providers : [])) {
      const p = normalizeProviderId(raw);
      try {
        const stored = localStorage.getItem(providerSlot(LS.effort, p));
        if (stored && normalizeReasoningEffort(stored) === 'none') localStorage.removeItem(providerSlot(LS.effort, p));
      } catch (_) { /* storage unavailable: nothing inherited to clear */ }
    }
  }

  /* per-million pricing for a model id, if known from the catalog */
  function priceOf(id, only) {
    const m = catalogModel(id, only);
    if (!m || !m.pricing) return null;
    const inP = parseFloat(m.pricing.prompt) * 1e6;
    const outP = parseFloat(m.pricing.completion) * 1e6;
    if (!isFinite(inP) || !isFinite(outP)) return null;
    return { in: inP, out: outP };
  }

  /* the model's real max context-window length (tokens) from the catalog, or 0 if unknown.
     The sidecar's model endpoint carries OpenRouter context_length through to the browser; if
     that endpoint is unavailable we fall back to the public OpenRouter catalog. */
  function contextLimitOf(id, only) {
    const m = catalogModel(id, only);
    return (m && m.context_length) || 0;
  }
  // the window a RUN on this route works in (the sidecar's /api/models runWindow: the model's own, stopped at a
  // long-context price tier the spend caps do not price); 0 = the catalog did not say
  function runWindowOf(id) {
    const m = catalogModel(id);
    return (m && m.runWindow) || 0;
  }
  // the share of that window a run folds at (the sidecar's /api/models compactAt, context.js RUN_CONTEXT_DEFAULTS), so the page
  // fits a chat to the line the server folds on (historyfit.js fitModel); 0 = the sidecar did not say (an older one)
  function compactAtOf(id) {
    const m = catalogModel(id);
    return (m && m.compactAt) || 0;
  }

  /* Context-window occupancy for ONE conversation — the question the bottom-bar gauge actually asks
     ("MEMORY OF THIS CHAT"), so it is answered per (agentId, streamId), never per agent alone.

       contextState(agentId, streamId, messages)
         messages — the dialogue this conversation would send next (chat.js historyWindow). Optional;
                    without it the reading falls back to the last measurement, as before.

     Three honest answers, in order of strength:
       1. LIVE      a run is streaming for this conversation right now → the provider's own
                    prompt_tokens for the request in flight. Exact, and the one time the bar should
                    track an agentic run climbing toward the compaction threshold.
       2. PROJECTED the model's learned harness overhead + our estimate of this conversation's
                    dialogue. This is what makes a NEW or RESUMED session readable instead of blank,
                    and what makes the bar move when you paste something big. Marked projected → the
                    renderer prints "~", so it never passes as a measurement.
       3. MEASURED  a settled reading for THIS conversation whose message set has not changed since
                    (used when we have no calibration to project from yet).
     None of those available → measured:false, projected:false: the gauge shows "calibrating" rather
     than a number it cannot stand behind.

     The reading is trusted for the model that PRODUCED it (rec.model — the provider stamped it on the
     reconciled agent.cost), so a mid-run provider failover or a crew agent on an aux model still shows
     its real occupancy against that model's real limit. */
  function contextState(agentId, streamId, messages) {
    const aid = agentId || 'agent';
    const rec = contextByKey[convKey(aid, streamId)] || null;
    const hasRec = !!(rec && rec.used > 0 && rec.model);
    const model = (hasRec && rec.model) || getModel() || '';
    const limit = contextLimitOf(model);
    // runWindow: the window a RUN on this route works in, so the place it folds (runWindowOf: the model's window stopped
    // at a long-context price tier, final-polish 10-23). The gauge measures against it; `limit` stays the model's own
    // window, which composer fit checks keep using (the sidecar folds a run inside the smaller one)
    const run = runWindowOf(model);
    const base = { agentId: aid, streamId: String(streamId || ''), model, limit, runWindow: (run > 0 && limit > 0 && run < limit) ? run : limit };
    // the reading's run was sent a stepped window (registerRun): the dialogue it carried beyond what the page posted rides
    // the state, so the next send's fit takes it off the overhead (historyfit.js fitModel)
    if (hasRec && rec.stepDelta) base.stepDelta = rec.stepDelta;

    // `basis` says what the answer rests on — live | measured (a reading of THIS conversation) | conversation (grown
    // from its own baseline) | model (the model-level overhead only) | none. The composer may hard-block a send on
    // the first three, never on 'model' (chat.js composerContextIssue: the CTX lockout of 2026-11-19).
    // 1. in flight — report what the provider says the model is holding this second
    if (hasRec && rec.live) return Object.assign(base, { used: rec.used, measured: true, projected: false, basis: 'live' });

    const est = Array.isArray(messages) ? estOf(messages) : null;
    // 2. this transcript was itself measured (a run's FIRST turn carried exactly these messages) and
    //    nothing has been added since — an exact reading beats projecting the same thing.
    if (hasRec && rec.baseline > 0 && est !== null && est === rec.sentEstimate) {
      return Object.assign(base, { used: rec.baseline, measured: true, projected: false, basis: 'measured' });
    }
    if (hasRec && est === null) return Object.assign(base, { used: rec.used, measured: true, projected: false, basis: 'measured' });   // caller passed no transcript
    // 3. this conversation HAS a measurement, just not of its current shape: grow from its own
    //    baseline. Better than the model-level fit because that baseline already contains this chat's
    //    real overhead AND anything the sidecar compacted away — neither has to be re-guessed.
    if (hasRec && rec.baseline > 0 && est !== null && hasEst()) {
      return Object.assign(base, { used: CtxGauge.projectFromBaseline(rec.baseline, rec.sentEstimate, messages), measured: false, projected: true, basis: 'conversation' });
    }
    // 4. never measured here — fall back to the model's learned overhead plus this transcript. A stored fit that
    //    could not be a real harness floor (plausibleOverhead) is not projected from: "calibrating" beats a full bar.
    const cal = overheadByModel[aid + SEP + model];
    if (est !== null && cal && hasEst() && plausibleOverhead(cal, model)) {
      return Object.assign(base, { used: CtxGauge.projectFrom(cal, messages), measured: false, projected: true, basis: 'model' });
    }
    if (hasRec) return Object.assign(base, { used: rec.used, measured: true, projected: false, basis: 'measured' });
    return Object.assign(base, { used: 0, measured: false, projected: false, basis: 'none' });
  }

  function normalizeModel(m) {
    const params = Array.isArray(m && m.supported_parameters) ? m.supported_parameters.slice() : [];
    return {
      id: m && m.id,
      name: (m && (m.name || m.id)) || '',
      pricing: (m && m.pricing) || null,
      context_length: (m && +m.context_length) || 0,
      supportsTools: (m && typeof m.supportsTools === 'boolean') ? m.supportsTools : (params.length ? params.indexOf('tools') >= 0 : true),
      // unknown stays unknown (null) — false would lock the model dock to reasoning OFF (sidecar publicModel, same law)
      supportsReasoning: (m && typeof m.supportsReasoning === 'boolean') ? m.supportsReasoning : null,
      supported_parameters: params,
      reasoningEfforts: Array.isArray(m && m.reasoningEfforts) ? m.reasoningEfforts.slice() : [],
      defaultReasoningLevel: (m && m.defaultReasoningLevel) || null,
      reasoningNote: (m && typeof m.reasoningNote === 'string' && m.reasoningNote) || null,
      runWindow: (m && +m.runWindow) || 0,
      // a share of the window, so only (0, 1] is a fold line; anything else reads 0 = unknown, and the fit keeps its former share
      compactAt: (m && +m.compactAt > 0 && +m.compactAt <= 1) ? +m.compactAt : 0
    };
  }

  // The model catalog can proxy a LIVE external fetch (OpenRouter's /models); a slow/blocked upstream must
  // never hang a caller. Bound every catalog fetch with an AbortController timeout so listModels() always
  // settles — a timeout reads as "catalog unavailable" (empty list), exactly like an offline sidecar.
  const MODEL_CATALOG_TIMEOUT_MS = 6000;
  async function fetchModelCatalog(url, field, init) {
    let ctl = null, t = null;
    try { ctl = new AbortController(); t = setTimeout(() => { try { ctl.abort(); } catch (_) {} }, MODEL_CATALOG_TIMEOUT_MS); } catch (_) {}
    try {
      const r = await fetch(url, { cache: 'no-store', signal: ctl ? ctl.signal : undefined, ...(init || {}) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      if (j && j.error) throw new Error(j.error);
      const raw = (j && j[field]) || [];
      return raw.map(m => {
        const item = normalizeModel(m);
        if ((j && j.fallback) || (m && m.fallback)) item.fallback = true;
        return item;
      }).filter(m => m.id);
    } finally { if (t) clearTimeout(t); }
  }

  /* public model catalog (no key required) — populates the connect dropdown.
     GH #208: a CUSTOM endpoint may require its key for /models too (Hermes Agent's API server does). opts.key = a key the
     setup screen holds but has not saved yet: it rides a POST body to the station for this one list (never a URL, never
     stored), so the endpoint's own models list before WAKE. No key: the station's saved key, as before.
     Every provider whose list needs a key is asked the same way (2026-12-23): the setup screen suggests from the
     provider's own list, so it has to read that list with the key just typed. OpenRouter's list is public: no key goes. */
  async function listModels(provider, opts) {
    try {
      let list;
      const p = normalizeProviderId(provider || getProv());
      try {
        if (p === 'antigravity') {
          const reply = await api.get('/api/auth/antigravity/models', { timeoutMs: 45000 });
          return reply && reply.source === 'agy' && Array.isArray(reply.models) ? reply.models : [];
        }
        const typed = p !== 'openrouter' && opts && opts.key ? cleanKey(opts.key) : '';
        const q = (p === 'custom' && getBaseUrl(p)) ? ('?baseUrl=' + encodeURIComponent(getBaseUrl(p))) : '';
        list = typed
          ? await fetchModelCatalog('/api/models/' + encodeURIComponent(p), 'models',
            { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ baseUrl: getBaseUrl(p) || '', key: typed }) })
          : await fetchModelCatalog('/api/models/' + encodeURIComponent(p) + q, 'models');
      } catch (_) {
        if (p === 'openrouter') list = await fetchModelCatalog(OR + '/models', 'data');
        else list = [];
      }
      // OpenRouter's catalog (and the managed one, which passes it through) lists batch-only '<id>:batch' rows that
      // chat/completions refuses with a 404: never offer one (the sidecar route drops them too; the direct fallback above does not)
      if (p === 'openrouter' || p === 'starnet') list = list.filter(m => !/:batch$/i.test(m.id));
      list.sort((a, b) => a.id.localeCompare(b.id));
      // scope the catalog to the provider it was fetched FOR — never to a shared map another
      // provider's warm can overwrite (see modelsByProv above).
      const map = Object.create(null);
      for (const m of list) map[m.id] = m;
      modelsByProv[p] = map;
      return list;
    } catch (e) {
      console.warn('[harness] model list unavailable:', e.message);
      return [];
    }
  }

  // Truthful provider state for Settings. Configuration, credential custody, endpoint reachability and catalog
  // availability are independent facts; callers must never infer one from another. The sidecar performs the
  // round-trip so desktop keychain credentials stay out of the WebView, while browser BYOK can be supplied over
  // the same authenticated loopback seam used by /api/run. A failed probe is data, not an exception-shaped lie.
  async function probeProvider(provider) {
    const p = normalizeProviderId(provider || getProv());
    const baseUrl = getBaseUrl(p) || '';
    const credentialSaved = hasStoredCredential(p);
    const endpointConfigured = readiness(p).endpoint.configured;
    const selected = p === getProv();
    const fallback = { provider: p, credentialSaved, endpointConfigured, reachable: false, catalogAvailable: false, credentialVerified: false, selected, cached: true, readiness: readiness(p), error: 'station unreachable' };
    if (p === 'custom' && !endpointConfigured) return Object.assign({}, fallback, { error: 'endpoint not configured' });
    try {
      const r = await fetch('/api/providers/probe', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: p, key: getKey(p) || '', baseUrl })
      });
      const text = await r.text().catch(() => '');
      let j = {}; try { j = JSON.parse(text) || {}; } catch (_) { j = {}; }
      await refreshProviderReadiness();
      return {
        provider: p, credentialSaved, endpointConfigured,
        readiness: readiness(p), cached: readiness(p).cached,
        reachable: !!(r.ok && j.reachable), catalogAvailable: !!(j && j.catalogAvailable),
        credentialVerified: !!(j && j.credentialVerified), selected,
        refused: !r.ok,   // by the station itself: its words are never put down to the provider
        // a refused probe (403 origin/host/token) names the refusal, never a blank "check failed" (#62)
        error: r.ok ? String((j && j.error) || '') : keyCheckFailure(r.status, j, text, stationCodeOf(r)).replace('key check', 'provider check')
      };
    } catch (_) { return fallback; }
  }

  // Replace a credential as one user-visible operation: prove the candidate first, then commit it. Validation
  // never mutates provider state, so a rejection/timeout leaves the previous working key untouched.
  // `model`: the model the caller is about to run. Onboarding checks the key BEFORE it stores its pick, so the stored
  // pick was the wrong one there (#126: a CUSTOM key was tested on the endpoint's first-listed model and refused).
  async function validateAndSetKey(key, provider, model, baseUrlOverride, newest) {
    const p = normalizeProviderId(provider || getProv());
    const candidate = cleanKey(key);
    if (!candidate) { if (newest) await newest(); return setKey('', p); }
    const hadKey = hasStoredCredential(p);   // a first-time WAKE has no previous key to keep — never claim one
    // a key no header can carry is named here, before the station or the provider is asked (wake-key-guard)
    const badChar = keyCharProblem(candidate);
    if (badChar) throw new Error(badChar + (hadKey ? ' Your previous key is unchanged.' : ' Nothing was saved.'));
    const checkModel = String(model || '').trim() || (p === getProv() ? getModel() : '');
    const checkBase = String(baseUrlOverride || '').trim() || getBaseUrl(p) || '';
    const { r, j, text, code } = await postKeyCheck('/api/providers/validate', { provider: p, key: candidate, baseUrl: checkBase, model: checkModel });
    if (!r.ok || !j.credentialVerified) {
      throw new Error(keyCheckLine(keyCheckFailure(r.status, j, text, code)) + (hadKey ? ' — your previous key is unchanged' : ' — nothing was saved'));
    }
    if (newest) await newest();   // a key entered after this one, while this one was being checked, is the one to keep
    const before = baseUrlOverride ? getBaseUrl(p) || '' : '';
    // the address is kept in the same step as its key and handed over with it: a reload between two saves left the old key with the new address
    if (baseUrlOverride) { selectionRevision++; writeScoped(LS.baseUrl, p, checkBase); readinessCache.invalidate(p); }
    let stored;
    try { stored = await Promise.resolve(setKey(candidate, p)); }
    catch (e) {   // the key was not kept: the previous one goes on with its own address, never with the new one (a save still being written keeps both)
      if (baseUrlOverride && !(e && e.stillSaving) && getBaseUrl(p) === checkBase) await Promise.resolve(setBaseUrl(before, p));
      throw e;
    }
    return Object.assign({}, j, { stored: true }, (stored && stored.engine) ? { engine: stored.engine } : {});
  }

  // PURE (test-locked in harness-internal.test.js): fold a sidecar error-response body into the human tail of
  // the thrown "sidecar HTTP <status> — <detail>" message. JSON envelopes ({error}/{message}, + code when it
  // isn't already in the text) unwrap to their message; anything else passes through. Bounded, never throws.
  function sidecarErrorDetail(text) {
    const t = String(text == null ? '' : text).slice(0, 600).trim();
    if (!t) return '';
    try {
      const j = JSON.parse(t);
      const msg = j && (j.error || j.message);
      if (msg) {
        let out = String(msg);
        if (j.code && out.indexOf(String(j.code)) < 0) out += ' (' + String(j.code) + ')';
        return out.slice(0, 600).trim();
      }
    } catch (_) {}
    return t;
  }

  /* ONE STREAM FOR EVERY RUN THIS PAGE WATCHES (2026-10-21; sidecar/run-streams.js is the station half).
     A browser opens at most six HTTP/1.1 connections to one host — Chromium, WebView2 (the Windows app) and WebKit (the
     Mac app) alike — and every run used to hold one for its whole life: POST /api/run answered with the run's own
     stream, held open through each approval pause. Five paused conversations plus the station's SSE bridge filled the
     pool, and everything else the page asked for queued behind them: the next conversation never started, Approve/Deny
     never left the page, the NEEDS YOU feeds never loaded, and each paused run waited on an answer that was waiting on
     it until the ask timed out to a denial.
     Now the page holds ONE stream (GET /api/run/stream) for all of its runs, opened when a run starts and closed a few
     seconds after the last one ends (an idle page holds no extra connection). A run names it on its POST
     ({ stream: { id, key } }), the POST is answered at once, and the run's lines arrive on the stream tagged with the
     key this page chose for it; chat() reads them through the same reader it always used. Leaving means what it meant:
     the stream closing (a reload, a closed tab, a lost connection) stops every run on it, and a run whose fetch is
     aborted is withdrawn, the station's half of closing that run's own response. A station without the route (404), a
     stream that cannot open, or one held back before its first line (a buffering proxy) leaves runs on their own
     response, as before. */
  const runStream = (() => {
    const IDLE_MS = 4000;     // the stream outlives its last run by this much, so back-to-back runs reuse it
    const READY_MS = 10000;   // a stream whose first line has not arrived by then is being held back (a buffering proxy)
    const SKIP_MS = 120000;   // …and runs keep their own response this long before the page tries a stream again
    const END = ',"end":true}';   // a run's last line is exactly {"k":"<key>","end":true}
    const enc = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
    let cur = null;           // the open (or opening) stream: { id, ready, sinks: Map(key -> sink), ac, dead }
    let idleTimer = null;
    let unsupported = false;  // the station answered 404: runs keep their own response
    let skipUntil = 0;        // a stream that never said ready: runs keep their own response until then
    function newKey() {
      const b = new Uint8Array(16);
      try { crypto.getRandomValues(b); } catch (_) { for (let i = 0; i < b.length; i++) b[i] = Math.floor(Math.random() * 256); }
      return Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
    }
    function abortReason(signal) {
      if (signal && signal.reason !== undefined) return signal.reason;   // what fetch() rejects with for this signal
      try { return new DOMException('The operation was aborted.', 'AbortError'); }
      catch (_) { const e = new Error('The operation was aborted.'); e.name = 'AbortError'; return e; }
    }
    function clearIdle() { if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; } }
    function idleCheck() {
      if (idleTimer || !cur || cur.sinks.size) return;
      const s = cur;
      idleTimer = setTimeout(() => { idleTimer = null; if (cur === s && !s.sinks.size) lost(s, null); }, IDLE_MS);
    }
    // the stream is over: a loss errors every run on it (each chat() reads it as its own stream breaking), a clean end
    // (or the idle close) ends them (a run without its own end line then reads as a reply cut short, as before)
    function lost(s, err) {
      if (s.dead) return;
      s.dead = true;
      if (s.readyTimer) { clearTimeout(s.readyTimer); s.readyTimer = null; }
      if (cur === s) { cur = null; clearIdle(); }
      try { s.reject(err || new Error('the station closed the run stream')); } catch (_) {}
      const sinks = [...s.sinks.values()];
      s.sinks.clear();
      for (const sink of sinks) { if (err) sink.fail(err); else sink.close(); }
      try { s.ac.abort(); } catch (_) {}
    }
    function route(s, line) {
      if (line.charCodeAt(0) !== 123) return;   // not '{': the keepalive's blank line
      if (line.startsWith('{"k":"')) {
        const q = line.indexOf('"', 6);
        const sink = q > 6 ? s.sinks.get(line.slice(6, q)) : null;
        if (!sink) return;   // a run this page no longer reads: its lines go nowhere, as an unread response's did
        if (line.length === q + 1 + END.length && line.endsWith(END)) { s.sinks.delete(sink.key); sink.close(); idleCheck(); }
        else sink.push(line);
        return;
      }
      let j = null;
      try { j = JSON.parse(line); } catch (_) { return; }
      if (j && j.stream === 'ready' && j.id && !s.id) {
        s.id = String(j.id);
        if (s.readyTimer) { clearTimeout(s.readyTimer); s.readyTimer = null; }
        s.resolve(s.id);
      }
    }
    async function pump(s, reader) {
      const dec = new TextDecoder();
      let buf = '';
      try {
        for (;;) {
          const { value, done } = await reader.read();
          buf += done ? dec.decode() : dec.decode(value, { stream: true });
          let nl;
          while ((nl = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, nl);
            buf = buf.slice(nl + 1);
            if (line) route(s, line);
          }
          if (done) break;
        }
        lost(s, null);
      } catch (e) { lost(s, e); }
      try { reader.releaseLock(); } catch (_) {}
    }
    function open() {
      const s = { id: '', sinks: new Map(), ac: new AbortController(), dead: false, resolve: null, reject: null, readyTimer: null };
      s.ready = new Promise((resolve, reject) => { s.resolve = resolve; s.reject = reject; });
      s.ready.catch(() => {});   // each run that joins reads it; a stream nobody waits on must not log an unhandled rejection
      // a stream held back before its first line (a proxy that buffers it) must never hold the runs waiting on it
      s.readyTimer = setTimeout(() => {
        s.readyTimer = null;
        if (s.id || s.dead) return;
        skipUntil = Date.now() + SKIP_MS;
        lost(s, new Error('the station\'s run stream did not open in time'));
      }, READY_MS);
      (async () => {
        let res;
        try { res = await fetch('/api/run/stream', { cache: 'no-store', signal: s.ac.signal }); }
        catch (e) { return lost(s, e); }
        if (res.status === 404) unsupported = true;
        if (!res.ok || !res.body) return lost(s, new Error('sidecar HTTP ' + res.status));
        pump(s, res.body.getReader());
      })();
      return s;
    }
    /* A run joins the page's stream: { key, ready: Promise<stream id>, stream: the run's own ReadableStream, release(),
       drop(), abandon() }. null where the page cannot hold one (no ReadableStream, or a station without the route).
       Aborting `signal` errors the run's stream with what fetch() rejects with and withdraws the run on the station.
       release(): done reading — a run that ended already left; one this page stopped reading early stays (its lines go
       nowhere) until its own end line, so the stream outlives it as that run's unread response would have.
       drop(): the station never took this run (its POST was refused or answered on its own response).
       abandon(): its POST failed on the way, so the station may hold it — withdraw it, as the lost connection did. */
    function join(signal) {
      if (unsupported || Date.now() < skipUntil || !enc || typeof ReadableStream === 'undefined' || typeof AbortController === 'undefined') return null;
      clearIdle();
      if (!cur || cur.dead) cur = open();
      const s = cur, key = newKey();
      let ctrl = null, state = 'open';
      const stream = new ReadableStream({ start(c) { ctrl = c; } });
      const sink = {
        key,
        push(line) { if (state === 'open') { try { ctrl.enqueue(enc.encode(line + '\n')); } catch (_) {} } },
        close() { if (state === 'open') { state = 'closed'; try { ctrl.close(); } catch (_) {} } },
        fail(e) { if (state === 'open') { state = 'failed'; try { ctrl.error(e); } catch (_) {} } },
        detach() { if (state === 'open') state = 'detached'; }
      };
      s.sinks.set(key, sink);
      let withdrawn = false;
      const withdraw = () => {
        if (withdrawn || !s.id || s.dead) return;   // no id yet: its POST was never sent, so nothing waits on the station
        withdrawn = true;
        fetch('/api/run/stream/withdraw', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ stream: s.id, key }, signal && signal.byYou ? { stop: true } : {})) })   // stop: the person's own Stop, not a page that went away
          .catch(e => console.warn('[run-stream] could not withdraw a stopped run:', (e && e.message) || e));
      };
      const onAbort = () => { sink.fail(abortReason(signal)); if (s.sinks.get(key) === sink) s.sinks.delete(key); withdraw(); idleCheck(); };
      const off = () => { if (signal) { try { signal.removeEventListener('abort', onAbort); } catch (_) {} } };
      if (signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true }); }
      const drop = () => { off(); if (s.sinks.get(key) === sink) s.sinks.delete(key); sink.close(); idleCheck(); };
      return {
        key, stream, ready: s.ready, drop,
        release() { off(); if (s.sinks.get(key) === sink) sink.detach(); idleCheck(); },
        abandon() { drop(); withdraw(); }
      };
    }
    // what the page holds right now (diagnostics and the live proof): one stream at most, and how many runs ride it
    function state() { return { open: !!(cur && !cur.dead), id: (cur && cur.id) || '', runs: cur ? cur.sinks.size : 0, unsupported, heldBack: Date.now() < skipUntil }; }
    return { join, state };
  })();

  /* A RUN A BUTTON STARTS — a routine's Run now / Retry, an app's refresh, a workshop build — rides the same ONE stream:
     the POST names it and is answered at once, and the run's lines arrive on the stream (a station that answers with the
     run's own NDJSON stream is read from that response instead). Resolves { ok, status, j, done }:
       ok/status/j  the station's answer to the POST (j: its receipt, or the refusal it answered with)
       done         settles when the run's last line arrives, with that last { name, payload } (a route's *.result line);
                    rejects when the stream breaks first. Read to the end either way, so nothing piles up unread.
     onEvent(name, payload) sees every line as it arrives. Never throws: an unreachable station is { ok:false, status:0 }. */
  async function streamPost(path, body, opts) {
    const o = opts || {}, signal = o.signal;
    const payload = Object.assign({}, body || {});
    let shared = runStream.join(signal);
    if (shared) {
      try { payload.stream = { id: await shared.ready, key: shared.key }; }
      catch (_) { shared.drop(); shared = null; }
    }
    const post = () => fetch(path, { method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    let res;
    try {
      res = await post();
      if (shared && res.status === 409) {   // the stream closed under this POST: refused before any work, so once more on its own response
        let gone = false;
        try { gone = /run_stream_gone/.test(await res.clone().text()); } catch (_) {}
        if (gone) { shared.drop(); shared = null; delete payload.stream; res = await post(); }
      }
    } catch (e) {
      if (shared) shared.abandon();   // the POST may have reached the station: withdraw it (an abort already did)
      const failed = Promise.reject(e); failed.catch(() => {});
      return { ok: false, status: 0, j: { error: 'the station could not be reached: ' + ((e && e.message) || e) }, done: failed };
    }
    if (!res.ok) {
      if (shared) shared.drop();
      let j = {};
      try { j = (await res.json()) || {}; } catch (_) { j = {}; }
      return { ok: false, status: res.status, j, done: Promise.resolve(null) };
    }
    let j = {}, source = res.body || null;
    const type = String((res.headers && typeof res.headers.get === 'function' && res.headers.get('content-type')) || '');
    if (shared && /json/i.test(type)) { try { j = (await res.json()) || {}; } catch (_) { j = {}; } source = shared.stream; }
    else if (shared) { shared.drop(); shared = null; }
    const done = (async () => {
      if (!source) return null;
      const reader = source.getReader(), dec = new TextDecoder();
      let buf = '', last = null;
      try {
        for (;;) {
          const { value, done: end } = await reader.read();
          buf += end ? dec.decode() + '\n' : dec.decode(value, { stream: true });
          let nl;
          while ((nl = buf.indexOf('\n')) >= 0) {
            const s = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!s) continue;
            let ev; try { ev = JSON.parse(s); } catch (_) { continue; }
            if (!ev || typeof ev.name !== 'string') continue;
            last = { name: ev.name, payload: ev.payload || {} };
            if (o.onEvent) { try { o.onEvent(last.name, last.payload); } catch (e) { console.warn('[run-stream] a line handler failed:', (e && e.message) || e); } }
          }
          if (end) break;
        }
      } finally {
        try { reader.releaseLock(); } catch (_) {}
        if (shared) shared.release();
      }
      return last;
    })();
    done.catch(() => {});   // a caller that never awaits it (a fire-and-forget Retry) must not log an unhandled rejection
    return { ok: true, status: res.status, j, done };
  }

  /* Run an agent turn/task through the LOCAL SIDECAR (node sidecar/index.js), which holds the
     real agent loop + tools (web, files). We POST the request and read the response body as a
     stream of newline-delimited JSON events — the FROZEN agent.* U.bus events the harness emits.
     Each event is re-emitted on U.bus (for telemetry) and mapped to the caller's callbacks.
     onToken(delta) per text delta · onNotice(words) for what the station itself says of the run (without it, that comes as a delta) · onToolCall/onToolResult per tool step · onUsage per turn. */
  async function chat({ system, messages, onToken, onNotice, onTerminalReset, onUsage, onToolCall, onToolResult, onRunId, onDeliverable, onPermission, onSummon, agentId, isTask, recurring, signal, streamId, recipeId, questId, workbench, placed, stationPlaced, internal, evidence, keepEffort, oneShot, agyMeeting, projectRoot, taskAction, firstTrial, postconditions, recovery, connectorContinuationOf, goalContinuation, quotesStream, retryUserRunId, voiceTurn, turnId, retryOf, turnAt, clientNow, turnRowId, windowTokens, windowFrom }) {
    const model = getModel(), provider = getProv(), key = getKey(provider), reasoningEffort = getReasoningEffort(provider);
    if (provider === 'antigravity' && internal) return { error: 'This background operation needs a model provider.', text: '', outcome: 'failed', errorCode: 'external_agent_only' };
    // the last look: the agent can move to Antigravity after a goal step was let through (chat.js kickGoal) and before it is sent
    if (provider === 'antigravity' && goalContinuation === true) return { error: "Goals don't work with Antigravity because StarNet can't check its steps.", text: '', outcome: 'failed', errorCode: 'external_agent_only' };
    // Codex authenticates by an OAuth token (server-side); the desktop build keeps the key in the
    // sidecar's env (keychain). Neither needs a key sent from here, nor does a station that says it holds one itself.
    if (providerNeedsKey(provider) && !DESKTOP && !DEVMODE && !key && !hasStoredCredential(provider)) throw new Error('no API key set');
    if (!model) throw new Error('no model selected');

    /* TRANSPORT PROVENANCE (night N2, 2026-10-15 — found by the GH#116 lane). A transport loss is known by WHERE an
       error was thrown, never by its words. Browsers do not agree on those words: when the sidecar dies mid-stream,
       Chromium/WebView2 (the Windows desktop app) rejects the body read with a bare "network error" (its console says
       net::ERR_INCOMPLETE_CHUNKED_ENCODING), which friendlyerror's word list never knew — the drop read as `unknown`
       and the reconnect watch never started. Widening that list is the trap: text the SIDECAR streamed (a provider's
       own "network error") flows through the same classifier, and would arm a probe that then announces "connection
       restored" about a connection that never dropped. So chat() marks the errors raised by its OWN transport — the
       fetch() rejection, the body read rejection, the body ending before the lead's completion — and friendlyError
       reads only that mark (verdict.transport). In-band text arrives as a string and can never carry it. The browser's
       own error object is kept (callers check identity and name); only a value that cannot hold the mark is wrapped.
       (Nested so the tests that execute chat() on its own run it whole.) */
    function transportLoss(e, site) {
      if (e != null && (typeof e === 'object' || typeof e === 'function') && Object.isExtensible(e)) {
        e.starnetTransport = site;
        if (e.starnetTransport === site) return e;
      }
      const wrapped = new Error(String((e && e.message) || e || 'the connection was lost'));
      wrapped.starnetTransport = site;
      wrapped.cause = e;
      return wrapped;
    }
    // a Stop (AbortController) is the Commander's own act, never a transport loss
    function isAbortError(e) { return !!e && e.name === 'AbortError'; }

    let res, shared = null;   // shared: this run's place on the page's ONE run stream (runStream above), when it has one
    try {
      const reqBody = { model, provider, reasoningEffort, system, messages, agentId: agentId || 'agent', isTask: !!isTask, recurring: !!recurring };
      if (recovery && recovery.sourceRunId && recovery.continuationId && recovery.continuationToken) {
        reqBody.recovery = {
          sourceRunId: String(recovery.sourceRunId), continuationId: String(recovery.continuationId),
          continuationToken: String(recovery.continuationToken)
        };
      }
      if (provider !== 'starnet' && getBaseUrl(provider)) reqBody.baseUrl = getBaseUrl(provider);   // StarNet's endpoint is the linked account's
      if (streamId) reqBody.streamId = streamId;   // M-mem.2b: scope this run's memory to the active workstream
      if (connectorContinuationOf) reqBody.connectorContinuationOf = connectorContinuationOf;
      if (retryUserRunId) reqBody.retryUserRunId = String(retryUserRunId);
      // turn identity (TurnMerge.sendIds): the turn this send answers, the retried turn, the row's own time + the page's
      // clock now (the station converts the pair to its own clock), and the bound directive's rowId
      if (turnId) reqBody.turnId = String(turnId);
      if (retryOf) reqBody.retryOf = String(retryOf);
      if (Number.isSafeInteger(turnAt) && Number.isSafeInteger(clientNow)) { reqBody.turnAt = turnAt; reqBody.clientNow = clientNow; }
      if (Number.isSafeInteger(turnRowId) && turnRowId > 0) reqBody.turnRowId = turnRowId;
      if (!recovery && Number.isFinite(windowTokens)) reqBody.windowTokens = windowTokens;
      if (!recovery && windowFrom === 'station') reqBody.windowFrom = 'station';
      if (goalContinuation === true) reqBody.goalContinuation = true;   // a goal-loop step (kind goal-step), never the Commander's wording
      if (quotesStream) reqBody.quotesStream = String(quotesStream).slice(0, 64);   // an internal call composed from this session's words (the retitle, the goal judge): the station stamps what it writes as a quote of it, so a delete of the session takes it too
      // reason-only self-talk (retitle / goal-judge / pitch / autopilot): the sidecar keeps the caller's system
      // prompt VERBATIM (no manual/capability/skill/memory dressing) and never stamps the away clock for it.
      if (internal) reqBody.internal = true;
      if (agyMeeting && provider === 'antigravity' && !internal) reqBody.agyMeeting = agyMeeting;
      // self-talk runs on the cheap aux reasoning effort; keepEffort (work they read, the goal judge, the preflight) keeps theirs
      if (internal && keepEffort) reqBody.keepEffort = true;
      // the session title (W3.5): the station runs it on the small model of the run's provider family, the run model once if unusable
      if (internal && oneShot === 'title') reqBody.oneShot = 'title';
      if (!internal && firstTrial === true) reqBody.firstTrial = true;
      // a SPOKEN reply: the sidecar may answer it on SETTINGS › Models › VOICE CHAT MODEL (this turn only)
      if (voiceTurn && !internal) reqBody.voiceTurn = true;
      /* THE EVIDENCE PACK, for the runs that must GUESS (rec perfection W2). An internal run gets a verbatim
         system prompt — which is right for a strict-format parse, and wrong for the three RECOMMENDATION
         generators, which were asked "what should this Commander do next?" while being handed strictly less
         about the Commander than an ordinary task run receives. `evidence:true` appends the SAME bounded,
         provenance-labelled server-side pack (commander-context.js) an ordinary task gets — nothing else about
         the internal path changes (no manual, no skills, no memory fence, no recall-stat writes). */
      if (evidence) reqBody.evidence = true;
      if (/^(answer|cancel|replace)$/.test(String(taskAction || ''))) reqBody.taskAction = String(taskAction);
      if (postconditions != null) reqBody.postconditions = postconditions;
      if (recipeId) reqBody.recipeId = String(recipeId).slice(0, 60);   // provenance spine: which recipe launched this run (rides to the durable run row)
      if (questId) reqBody.questId = String(questId).slice(0, 80);   // quest plan Phase 4: the quest handed to this agent — the run is bound to it
      // project-anchored session (ref-parity working folder): the sidecar injects the folder context line
      // ONLY when this root is still a standing blessed path grant — an un-blessed root injects nothing.
      if (projectRoot) reqBody.projectRoot = String(projectRoot);
      // THE MOAT (FLOOR-REAL): send the agent's REAL placed capability objects so the sidecar grants exactly what's
      // on the floor (dish→web · cabinet→files · workbench→terminal · …). `placed` supersedes the legacy `workbench`
      // boolean; an old caller passing only `workbench` still grants the terminal.
      // Empty is an authoritative live floor snapshot, distinct from an older client omitting it.
      if (Array.isArray(placed)) reqBody.placed = placed;
      else if (workbench) reqBody.workbench = true;
      // Class Loadouts (shared-gear model): the STATION-WIDE gear the agent draws on under the overseer. Tools stay
      // gated by `placed` (the agent's own desk-room), but a class's SKILL PACKAGE — recipes, not tools — becomes
      // available when the STATION has the required shared gear (a specialist owns only a desk yet still gets its
      // class skills). Sent separately so the tool projection is untouched; the sidecar uses it for skills only.
      if (Array.isArray(stationPlaced) && stationPlaced.length) reqBody.stationPlaced = stationPlaced;
      if (!DESKTOP && !DEVMODE && provider !== 'antigravity' && provider !== 'codex' && provider !== 'grok' && provider !== 'kimi' && provider !== 'gemini-oauth') reqBody.key = key;   // dev/desktop + the OAuth providers keep secrets server-side (custom/ollama may still ride an optional key)
      if (!DESKTOP && !DEVMODE && provider !== 'antigravity') {
        try { const pool = JSON.parse(readScoped(LS.keyPool, provider) || '[]'); if (Array.isArray(pool) && pool.length) reqBody.keyPool = pool; } catch (_) {}
      }
      // ONE STREAM PER PAGE: the run's lines ride the page's shared stream, so this POST does not hold a connection for the
      // run's life. A stream that cannot open leaves this run on its own response, exactly as before.
      shared = (typeof runStream !== 'undefined' && runStream) ? runStream.join(signal) : null;
      if (shared) {
        try { reqBody.stream = { id: await shared.ready, key: shared.key }; }
        catch (_) { shared.drop(); shared = null; }
      }
      // DESKTOP: a run sent while the endpoint hand-over is in flight (a respawn, a boot) waits for it — the station never
      // sends its keychain key to the endpoint this body names, so until the hand-over lands it would run on the provider's
      // default. The hand-over never rejects (each push resolves its own failure); the wait is capped at 8 s.
      if (DESKTOP && endpointHandOver) await endpointHandOverSettled();
      const post = () => fetch('/api/run', {
        method: 'POST', signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reqBody)
      });
      res = await post();
      // the stream closed between opening and this POST (a station restart, a dropped connection): the station refused the
      // run before doing any work, so it goes once more on its own response
      if (shared && res.status === 409) {
        let gone = false;
        try { gone = /run_stream_gone/.test(await res.clone().text()); } catch (_) {}
        if (gone) { shared.drop(); shared = null; delete reqBody.stream; res = await post(); }
      }
    } catch (e) {
      // the POST may have reached the station before it failed: withdraw the run, as the lost connection used to stop it
      // (an abort already withdrew it)
      if (shared) { shared.abandon(); shared = null; }
      // a Stop while connecting keeps today's message, but only a real refused/failed fetch is a transport loss
      const refused = new Error('Cannot reach the station.');
      throw isAbortError(e) ? refused : transportLoss(refused, 'fetch');
    }
    // A pre-stream failure's TRUE reason lives in the response body — runRouteFailure's {"error":"sidecar
    // failure: Not signed in to ChatGPT …"} JSON, handleRun's "missing key/model", the token gate's "forbidden
    // token". The old bare throw discarded it, so the friendly-error ladder never saw the text it classifies on
    // and the RECONNECT CHATGPT / reload doors were lost on this whole path (EL-10/EL-11). Read it (bounded)
    // and carry it in the thrown message. The station's own name for the refusal rides beside the words (stationCode:
    // X-StarNet-Code), so COMMS decides a stale page, a wrong address or a route's refusal from it, never from a bare 403.
    if (!res.ok || !res.body) {
      if (shared) { shared.drop(); shared = null; }
      let detail = '';
      try { detail = sidecarErrorDetail(await res.text()); } catch (_) {}
      const error = Object.assign(new Error('sidecar HTTP ' + res.status + (detail ? ' — ' + detail : '')), { status: res.status, stationCode: typeof stationCodeOf === 'function' ? stationCodeOf(res) : '' });
      if (windowFrom === 'station' && res.status === 503) error.code = 'HISTORY_UNAVAILABLE';
      throw error;
    }
    // the station took the run onto the page's stream (its answer is a small JSON receipt); a station that answered with
    // the run's own NDJSON stream keeps it on this response
    let source = res.body;
    if (!shared && signal && res.headers && typeof res.headers.get === 'function') signal.runId = res.headers.get('X-StarNet-Run') || '';   // its id before its first line: a Stop in between names it (chat.js stop)
    if (shared) {
      const type = String((res.headers && typeof res.headers.get === 'function' && res.headers.get('content-type')) || '');
      if (/json/i.test(type)) { try { await res.json(); } catch (_) {} source = shared.stream; }
      else { shared.drop(); shared = null; }
    }

    const reader = source.getReader();
    const dec = new TextDecoder();
    let buf = '', full = '', lastUsage = null, runId = null, errMsg = null, endReason = null, finishReason = null, completionVerdict = 'not_assessed', effectVerdict = 'no_observed_effects';
    let budgetScope = null, budgetCapUsd = null;   // additive: WHICH spend cap ended a 'budget' run (+ its $ cap)
    let budgetCapIsBalance = false;   // additive: that per-run ceiling was the StarNet balance (sidecar admission clamp)
    let budgetProjected = false;   // additive: the run stopped BEFORE that cap (its family's calls in flight took what was left)
    let budgetPayer = null;   // additive: WHO PAYS for that run ({ cls: 'managed'|'metered', provider }), absent when the station did not say
    // additive: a 'budget' stop at the per-run TOKEN ceiling for a model with no known price (loop.js maxUnpricedTokens).
    // The $ cap never governed it, so COMMS must name the real limit instead of "raise your spend cap".
    let unpricedModel = null, unpricedCapTokens = 0;
    // additive: a 'budget' stop at the per-run SIGN-IN token ceiling (loop.js maxSubscriptionTokens) — a sign-in plan books $0
    // per call, so this is the only ceiling it has; COMMS names it (SIGN-IN TOKEN CEILING) instead of a $ cap.
    let subscriptionModel = null, subscriptionCapTokens = 0;
    // TYPED OUTCOMES (additive): the station's own code for how the lead's run ended, and why it failed — COMMS maps the
    // code to words through one table (friendlyerror.js) instead of re-reading the error's text
    let errorCode = '', outcome = '', errorProvider = '';
    let sawLeadEnd = false;

    try {
    for (;;) {
      let chunk;
      try { chunk = await reader.read(); }
      // a lost trailing connection cannot undo a confirmed end. Otherwise the browser's own rejection is rethrown
      // (identity kept) carrying its provenance: Chromium/WebView2 says only "network error" here (night N2).
      catch (e) { if (sawLeadEnd) break; throw isAbortError(e) ? e : transportLoss(e, 'read'); }
      const { value, done } = chunk;
      // EOF is a transport boundary, never proof the run completed. Flush the decoder and
      // process a final complete JSON record even when the transport omitted its newline.
      buf += done ? dec.decode() + '\n' : dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const s = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!s) continue;
        let ev; try { ev = JSON.parse(s); } catch (_) { continue; }
        if (!ev || typeof ev !== 'object') continue;
        const name = ev.name, payload = ev.payload || {};
        // INTERNAL reason-only calls (the pitch/suggest self-talk) still produce usage events, but must NOT
        // register as delivered tasks: drop their run.start/run.end re-emit so
        // XP / tasksDone / FloorStats products / the quest log / the suggestion cooldown never count the agent
        // thinking to itself (truthful-telemetry + honest-loot). The caller's own promise result is unaffected — the
        // switch below still latches runId/endReason locally from these same events.
        // W3.5: an internal session title's one planned retry on the run model (provider.fallback, reason oneshot_unusable)
        // is that pass's own design, not a failover: no warn toast, REROUTE ticker or floor failover count. Its receipts and
        // agent.cost still name both models.
        const suppressBus = internal && (name === 'agent.run.start' || name === 'agent.run.end' || (name === 'provider.fallback' && payload.reason === 'oneshot_unusable'));
        if (!suppressBus && typeof U !== 'undefined' && U.bus) { try { U.bus.emit(name, payload); } catch (_) {} }
        switch (name) {
          // latch the LEAD's runId on the FIRST run.start only. Stage 2: a delegated worker's run.start/end/error
          // are forwarded onto THIS (the lead's) stream for the floor animation — they still reach U.bus above, but
          // must NOT hijack the lead's runId / endReason / errMsg (keyed below to the lead's runId).
          case 'agent.run.start':
            if (payload.runId && payload.model) runModels[payload.runId] = payload.model;
            if (internal && payload.runId) internalRuns.add(payload.runId);   // this run's cost events must not move the context gauge
            // Bind the run to the CONVERSATION that launched it. Only here do we know both the
            // streamId and the exact message array we sent, and the gauge needs both: the streamId to
            // avoid painting this run's fill onto some other session, the messages to learn what the
            // harness adds on top of them. run.start always precedes agent.cost on this stream, so the
            // bus fold below always finds the registration.
            if (payload.runId && !internal) registerRun(payload.runId, agentId || 'agent', streamId, messages, payload.windowStep);
            if (!runId) { runId = payload.runId; onRunId && onRunId(runId, payload); }
            else if (payload.runId && payload.runId !== runId) { delegatedRuns.add(payload.runId); if (delegatedRuns.size > 400) delegatedRuns.delete(delegatedRuns.values().next().value); }
            break;
          case 'agent.token': if (payload.notice && onNotice) { onNotice(payload.notice); break; } full += payload.delta; onToken && onToken(payload.delta); break;
          // Any prose before a tool call was an in-progress narration segment, not the terminal answer. Keep it
          // visible in the chronological live transcript, but reset every final-output accumulator at this
          // authoritative boundary so returned/persisted/delivered text contains exactly the last assistant turn.
          // a delegated WORKER's tool steps ride this stream too (orchestration FORWARD) for the floor + CREW + DELEGATED
          // readers on U.bus above; they are not the lead's steps, so they never reset its answer or render as its rows.
          /* a delegated WORKER's tool step arrives under its own name (crew.tool_step, see orchestration makeChildEmit): it is
             never the lead's step, so it never touches this run's answer or rows. The page is the one place it turns back into
             agent.tool_call / agent.tool_result — on U.bus only — for the floor tag, the CREW card and the DELEGATED row, which
             key on the WORKER's agentId/runId. The run is recorded as delegated FIRST, so the room-gap quest guard sees it. */
          case 'crew.tool_step': {
            if (payload.runId) { delegatedRuns.add(String(payload.runId)); if (delegatedRuns.size > 400) delegatedRuns.delete(delegatedRuns.values().next().value); }
            if (typeof U === 'undefined' || !U.bus) break;
            const step = { agentId: payload.agentId, runId: payload.runId, callId: payload.callId };
            if (payload.phase === 'call') { step.name = payload.name; if (payload.argsSummary != null) step.argsSummary = payload.argsSummary; }
            else { step.ok = payload.ok !== false; step.isError = payload.isError === true; if (payload.ms != null) step.ms = payload.ms; }
            try { U.bus.emit(payload.phase === 'call' ? 'agent.tool_call' : 'agent.tool_result', step); } catch (e) { console.warn('[harness] crew.tool_step', e); }
            break;
          }
          case 'agent.tool_call': if (runId && payload.runId && payload.runId !== runId) break; full = ''; onTerminalReset && onTerminalReset(); onToolCall && onToolCall(payload); break;
          case 'agent.tool_result': if (runId && payload.runId && payload.runId !== runId) break; onToolResult && onToolResult(payload); break;
          case 'deliverable': onDeliverable && onDeliverable(payload); break;
          // the run is PAUSED on the sidecar awaiting this; the UI shows approve/always/full/deny and answers
          // via Harness.consent(). No more events arrive on this stream until the answer is POSTed.
          case 'permission.prompt': onPermission && onPermission(payload); break;
          // a backend COMMAND: the orchestrator's team.summon tool asks us to create a worker. The handler runs the
          // real summonAgent() and POSTs /api/summon/ack with the new id (Harness.summonAck), resolving the tool.
          case 'crew.summon.request': onSummon && onSummon(payload); break;
          case 'agent.cost':
            totals.tokens += (payload.tokensIn || 0) + (payload.tokensOut || 0);
            totals.cost += payload.usd || 0;
            // The newest prompt_tokens is the live context reading for this event's agent/model. The
            // U.bus subscription (foldContextCost) already saw this payload via the re-emit above;
            // fold directly only when the bus is unavailable (headless/test embeds).
            if (typeof U === 'undefined' || !U.bus) foldContextCost(payload);
            // `model` rides along because it is the SIDECAR's report of what actually served this call —
            // the only model fact a caller can attribute to a run. Additive: existing readers ignore it.
            lastUsage = { total_tokens: (payload.tokensIn || 0) + (payload.tokensOut || 0), cost: payload.usd, model: payload.model || '' };
            onUsage && onUsage(lastUsage); break;
          case 'capdenied': errMsg = errMsg || ('no ' + (payload.need || 'capability') + ' — ' + (payload.reason || '')); break;
          case 'agent.run.error': if (!payload.runId || payload.runId === runId) { errMsg = payload.message; if (payload.failureCode) errorCode = String(payload.failureCode); } break;   // the lead's own error (a worker's rides the tool result)
          case 'agent.run.end':
            if (payload.runId) { delete runModels[payload.runId]; internalRuns.delete(payload.runId); }
            // latch the lead's stop reason AND (Lane 5, additive) WHY it stopped when the provider truncated/
            // filtered it — the caller renders a "cut short" recap instead of a delivered crate for those.
            if (runId && payload.runId === runId && typeof payload.reason === 'string' && payload.reason) {
              sawLeadEnd = true;
              endReason = payload.reason; finishReason = payload.finishReason || null;
              completionVerdict = payload.completionVerdict || 'not_assessed';
              effectVerdict = payload.effectVerdict || 'no_observed_effects';
              // additive budget-stop detail: which cap fired + the effective $ cap (absent on non-budget stops)
              budgetScope = payload.budgetScope || null;
              budgetCapUsd = (typeof payload.budgetCapUsd === 'number' && isFinite(payload.budgetCapUsd)) ? payload.budgetCapUsd : null;
              budgetCapIsBalance = payload.budgetCapIsBalance === true;
              budgetProjected = payload.budgetProjected === true;
              budgetPayer = (payload.budgetPayer === 'managed' || payload.budgetPayer === 'metered') ? { cls: payload.budgetPayer, provider: payload.budgetProvider ? String(payload.budgetProvider) : '' } : null;
              unpricedModel = payload.unpricedModel ? String(payload.unpricedModel) : null;
              unpricedCapTokens = Number(payload.unpricedCapTokens) || 0;
              subscriptionModel = payload.subscriptionModel ? String(payload.subscriptionModel) : null;
              subscriptionCapTokens = Number(payload.subscriptionCapTokens) || 0;
              // the station's stamp, else the same rule over this end's own fields (an older station stamps none)
              outcome = payload.outcome ? String(payload.outcome) : ((typeof RunOutcome !== 'undefined' && RunOutcome.ofEnd) ? RunOutcome.ofEnd(payload).outcome : '');
              if (!errorCode && payload.failureCode) errorCode = String(payload.failureCode); if (payload.failureProvider) errorProvider = String(payload.failureProvider).slice(0, 40);
            }
            break;   // the lead's own end, not a forwarded worker's
        }
      }
      if (done) break;
    }
    } finally {
      reader.releaseLock();
      if (shared) shared.release();
      if (runId) { delete runModels[runId]; internalRuns.delete(runId); }
    }
    totals.calls++;
    // Preserve explicit in-band errors, including setup failures before run.start. Otherwise
    // let COMMS keep the partial reply and reconcile with the durable journal; never retry
    // inference here, since tools may already have executed before the stream was lost.
    if (!sawLeadEnd && !errMsg) throw transportLoss(new Error('Reply stream disconnected before completion was confirmed.'), 'eof');
    // surface the error to the caller (do NOT swallow it just because some text streamed first) —
    // a network/fetch failure still throws below; this is for in-band run errors / capdenied.
    if (errMsg) return { text: full, usage: lastUsage, runId, error: errMsg, errorCode, errorProvider, outcome, endReason, finishReason, completionVerdict, effectVerdict, budgetScope, budgetCapUsd, budgetCapIsBalance, unpricedModel, unpricedCapTokens, subscriptionModel, subscriptionCapTokens, budgetProjected, budgetPayer };
    return { text: full, usage: lastUsage, runId, errorCode, outcome, endReason, finishReason, completionVerdict, effectVerdict, budgetScope, budgetCapUsd, budgetCapIsBalance, unpricedModel, unpricedCapTokens, subscriptionModel, subscriptionCapTokens, budgetProjected, budgetPayer };
  }

  /* Read-only fetch of an agent's notebook (its memory.md) from the sidecar. The agent writes these notes
     itself with the notebook tool during runs; the dossier just surfaces them. Returns [] on any failure. */
  async function notebook(agentId) {
    try {
      const r = await fetch('/api/notebook?agent=' + encodeURIComponent(agentId || 'agent'), { cache: 'no-store' });
      if (!r.ok) return [];
      const j = await r.json();
      return Array.isArray(j.notes) ? j.notes : [];
    } catch (e) { return []; }
  }

  // STOP MEANS STOP (2026-09-04): the answer is the SIDECAR's, never assumed. { ok:true } only when POST /api/cancel
  // came back 2xx; a refused status or a thrown fetch is { ok:false, error, status?, transport? } so the caller keeps
  // the UI in "stopping…" and says so — a swallowed failure here read as a clean stop while the run kept burning.
  async function cancel(runId) {
    if (!runId) return { ok: false, error: 'no run id' };
    try {
      const r = await fetch('/api/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ runId }) });
      if (!r.ok) return { ok: false, error: 'the station refused the stop (http ' + r.status + ')', status: r.status };
      // ADDITIVE (2026-10-14): the station says whether a live run was there to stop. Passed on only when it says so —
      // a body that is not JSON is still a confirmed stop, it just proves nothing more.
      let said = null;
      try { said = typeof r.json === 'function' ? await r.json() : null; } catch (e) { said = null; }
      return said && typeof said.stopped === 'boolean' ? { ok: true, stopped: said.stopped } : { ok: true };
    } catch (e) { return { ok: false, error: (e && e.message) || String(e), transport: true }; }
  }

  // E-STOP: stop EVERY in-flight run on the sidecar in one call — browser runs AND any messaging-hub/Telegram
  // runs. Returns the honest abort total plus the sidecar's durability receipt: current-process stopping and
  // restart persistence are distinct facts, so callers must not collapse a false *HaltPersisted field into success.
  async function haltAll() {
    try {
      const r = await fetch('/api/halt', { method: 'POST', headers: { 'Content-Type': 'application/json' } });
      const j = await r.json().catch(() => ({}));
      // honest total: run controllers (browser/hub/force-fired beats) + cron leases + the driver-path beat —
      // everything the server ACTUALLY aborted, so the HALT toast never under-reports what the E-STOP stopped.
      const n = k => (j && typeof j[k] === 'number') ? j[k] : 0;
      return {
        halted: n('halted') + n('cronAborted') + n('beatAborted'),
        nightshiftHaltPersisted: j.nightshiftHaltPersisted,
        cronHaltPersisted: j.cronHaltPersisted,
        loopsHaltPersisted: j.loopsHaltPersisted,
        // chat messages that waited (an update, a full lane): how many it took back, and whether a restart could still bring them back
        keptStopped: n('keptStopped'),
        keptStopPersisted: j.keptStopPersisted
      };
    } catch (_) { return { halted: 0 }; }
  }

  // answer a live permission.prompt: decision ∈ once|always|full|deny. Resolves the run's paused dispatch so it
  // continues (or denies). Separate request from the open /api/run stream — no deadlock.
  async function consent(runId, promptId, decision) {
    if (!runId || !promptId) return { ok: false, decision: 'deny' };
    try {
      const r = await fetch('/api/consent', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ runId, promptId, decision }) });
      const j = await r.json().catch(() => null);
      return (j && typeof j === 'object') ? j : { ok: false, decision: 'deny' };
    } catch (_) { return { ok: false, decision: 'deny' }; }
  }

  // the WHOLE (redacted) request behind a live consent card — the event only carries the short argsSummary line.
  // { ok:true, tool, args, truncated } while the prompt waits; { ok:false, gone:true, error } once it was answered/expired;
  // { ok:false, error } when the station could not be reached. Never cached: the text exists only while the prompt does.
  async function consentArgs(runId, promptId) {
    if (!runId || !promptId) return { ok: false, gone: true, error: 'This approval is no longer tied to a live run.' };
    try {
      const r = await fetch('/api/consent/args?runId=' + encodeURIComponent(runId) + '&promptId=' + encodeURIComponent(promptId), { cache: 'no-store' });
      const j = await r.json().catch(() => null);
      if (r.ok && j && j.ok && typeof j.args === 'string') return j;
      return { ok: false, gone: r.status === 404, error: (j && j.error) || ('the station refused the request (http ' + r.status + ')') };
    } catch (e) { return { ok: false, error: 'The station could not be reached: ' + ((e && e.message) || String(e)) }; }
  }

  // EL-11 FIX 1c: attest to the sidecar that a live permission.prompt is now RENDERED to a human (the active
  // consent card, or the global background toast + rail marker). Earns the run's paused consent ONE bounded
  // extension of the fail-closed auto-deny timer — a deny on a prompt nobody saw is a consent violation.
  // A stale id is a harmless no-op on the sidecar. The RESULT is honest: { ok:true } only on a 2xx; a refused status
  // or a thrown fetch returns { ok:false, error } so the caller can warn that the extension was NOT earned (the
  // fail-closed auto-deny timer is still running against a card the station cannot prove anyone saw).
  async function consentAck(runId, promptId) {
    if (!runId || !promptId) return { ok: false, error: 'no run/prompt id' };
    try {
      const r = await fetch('/api/consent/ack', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ runId, promptId }) });
      if (!r.ok) return { ok: false, error: 'the station refused the ack (http ' + r.status + ')', status: r.status };
      return { ok: true };
    } catch (e) { return { ok: false, error: (e && e.message) || String(e), transport: true }; }
  }

  // answer a live in-turn clarify card (a brief.ask riding the permission.prompt channel): the answer TEXT
  // resumes the SAME paused turn — deliberately a separate route from consent, whose decisions are a closed
  // enum with grant semantics. Fire-and-forget; a stale id is a harmless no-op (the run fell back to the
  // durable end-run question).
  async function consentAnswer(runId, promptId, answer, receipt, via) {   // via 'window': not the page whose run asked, which is then told
    if (!runId || !promptId || !answer) return;
    try {
      const r=await fetch('/api/consent/answer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ runId, promptId, answer, receipt:receipt===true, ...(via ? { via } : {}) }) });
      if(receipt) return r.ok ? await r.json() : {ok:false};
    } catch (_) { if(receipt) return {ok:false}; }
  }

  // answer a live crew.summon.request: report the new agentId we summoned (or null if we couldn't), which resolves
  // the run's awaiting team.summon tool. Separate request from the open /api/run stream — no deadlock. The summon
  // tool has its own browser-ack timeout, so a dropped ack settles cleanly to "not completed" rather than hanging.
  // `desk` (optional) is the room the new agent's seeded workstation actually landed in — the ONLY reason the
  // tool result may mention a desk at all, so the lead can never announce furniture the floor doesn't have.
  async function summonAck(runId, requestId, agentId, desk) {
    if (!runId || !requestId) return;
    const body = { runId, requestId, agentId: agentId || null };
    if (desk) body.desk = String(desk).slice(0, 60);
    try { await fetch('/api/summon/ack', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); } catch (_) {}
  }

  // Cortex (M-mem.5b): after a run, reflection may PROPOSE durable memories (announced via the memory.proposed
  // SSE event). Fetch the pending candidates WITH content for the Keep/Edit/Discard turn-in beat. [] on failure.
  async function memoryProposals(runId, agentId) {
    try {
      const q = '?agent=' + encodeURIComponent(agentId || 'agent') + (runId ? '&run=' + encodeURIComponent(runId) : '');
      const r = await fetch('/api/memory/proposals' + q, { cache: 'no-store' });
      if (!r.ok) return [];
      const j = await r.json();
      return Array.isArray(j.proposals) ? j.proposals : [];
    } catch (e) { return []; }
  }
  // GROWTH Tier 1: after a salient run a STUDY pass may propose DOSSIER belief updates (goals/pain/style/… ADD or
  // RETIRE). Fetch the pending candidates WITH text for the study turn-in card. Consent is applied locally to the
  // dossier (Keep→DossierStore.upsert / Discard→StudyStore denylist), so there is no server verdict call. [] on failure.
  async function studyProposals(runId, agentId) {
    try {
      const q = '?agent=' + encodeURIComponent(agentId || 'agent') + (runId ? '&run=' + encodeURIComponent(runId) : '');
      const r = await fetch('/api/study/proposals' + q, { cache: 'no-store' });
      if (!r.ok) return [];
      const j = await r.json();
      return Array.isArray(j.proposals) ? j.proposals : [];
    } catch (e) { return []; }
  }
  // USER-STUDY LOOP: the index of every undecided study batch (runs that ended while this window was closed
  // included) — [{ agentId, runId, createdAt, count }], oldest first. [] on any failure.
  async function studyPending() {
    try {
      const r = await fetch('/api/study/pending', { cache: 'no-store' });
      if (!r.ok) return [];
      const j = await r.json();
      return Array.isArray(j.batches) ? j.batches : [];
    } catch (e) { return []; }
  }
  // NS-6: after a salient task run the sidecar MINES threads (ideas the Commander floated but never acted on) into
  // a stash. Fetch the pending candidates for the thread turn-in card. Returns { runId, proposals } — the BATCH
  // runId matters: the turn-in verdict must reference the stash batch (which may be the agent's latest pending
  // batch when the exact run had none). { runId:null, proposals:[] } on any failure (fail-open).
  async function threadProposals(runId, agentId) {
    try {
      const q = '?agent=' + encodeURIComponent(agentId || 'agent') + (runId ? '&run=' + encodeURIComponent(runId) : '');
      const r = await fetch('/api/threads/proposals' + q, { cache: 'no-store' });
      if (!r.ok) return { runId: null, proposals: [] };
      const j = await r.json();
      return { runId: j.runId || null, proposals: Array.isArray(j.proposals) ? j.proposals : [] };
    } catch (e) { return { runId: null, proposals: [] }; }
  }
  // NS-6: submit ONE thread turn-in verdict { agentId, runId, id, verdict:'keep'|'edit'|'discard', title?, spec? }.
  // keep/edit COMMIT an open thread on the ledger (the click IS the consent — stash, never auto-commit); discard
  // permanently denylists the idea's fingerprint. Returns the server's { ok, reason } ({ ok:false } on failure).
  async function threadTurnin(o) {
    try {
      const r = await fetch('/api/threads/turnin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(o || {}) });
      return r.ok ? (await r.json().catch(() => ({ ok: false }))) : { ok: false };
    } catch (e) { return { ok: false }; }
  }
  // submit one turn-in verdict. Keep/Edit commit a real memory (→ memory.write); every verdict → memory.feedback.
  // The sidecar re-broadcasts those over the SSE bus, so XP + the dossier update live without a local emit here.
  async function memoryTurnin(o) {
    try {
      const r = await fetch('/api/memory/turnin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(o || {}) });
      return r.ok ? (await r.json().catch(() => ({ ok: true }))) : { ok: false };
    } catch (e) { return { ok: false }; }
  }
  // SILENT-SAVE UX: undo an auto-saved memory (the one-tap ✕ on a passive receipt). verdict:'veto' removes the
  // saved record (a notebook note, or a skill when kind:'skill') and adds its text to the permanent declined
  // denylist so it's never re-proposed. Server emits memory.forget/feedback over SSE. { ok } on success.
  function memoryVeto(o) {
    return memoryTurninSend(Object.assign({ verdict: 'veto' }, o || {}));
  }
  function memoryTurninSend(o) {
    return fetch('/api/memory/turnin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(o || {}) })
      .then(r => r.ok ? r.json().catch(() => ({ ok: true })) : { ok: false }).catch(() => ({ ok: false }));
  }
  // wipe a hero's SERVER-SIDE memory (notebook/declined/todo) on new-hero commission, so a fresh Commander never
  // inherits a stranger's kept memories or permanently-declined proposals. Fire-and-forget; a fresh hero proceeds
  // regardless (the browser advice stores are already reset locally).
  async function memoryReset(agentId) {
    try { await fetch('/api/memory/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agent: agentId || 'agent' }) }); } catch (e) {}
  }

  // Cortex (M-mem.6) — the Memory Core: the FULL provenance-bearing §5.2 records (kind/sourceRunId/useCount/
  // trust/pinned/timestamps), which the slim /api/notebook view drops. [] on any failure.
  /* The same read, with the OUTCOME kept: { ok, skills }. agentSkills() below collapses every failure to []
     for its existing callers, which is fine for a list that renders "no skills yet" — but a COUNTER must never
     turn an errored read into a confident zero ("you have none" is a different claim from "I could not ask").
     Any surface that states a number reads through this one. */
  async function agentSkillsRead(agentId, opts) {
    opts = opts || {};
    try {
      const q = '?agent=' + encodeURIComponent(agentId || 'agent')
        + (opts.archived ? '&archived=1' : '')
        + (opts.body ? '&body=1' : '');
      const r = await fetch('/api/agent-skills' + q, { cache: 'no-store' });
      if (!r.ok) return { ok: false, skills: [] };
      const j = await r.json();
      if (!j || !Array.isArray(j.skills)) return { ok: false, skills: [] };
      return { ok: true, skills: j.skills };
    } catch (e) { return { ok: false, skills: [] }; }
  }
  async function agentSkills(agentId, opts) {
    return (await agentSkillsRead(agentId, opts)).skills;
  }
  async function agentSkillManage(o) {
    try {
      const r = await fetch('/api/agent-skills/manage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(o || {}) });
      return r.ok ? (await r.json().catch(() => ({ ok: true }))) : { ok: false };
    } catch (e) { return { ok: false }; }
  }
  /* The Commander's review decision on a skill the guard WITHHELD from the model. The approval is
     recorded against the content digest the sidecar just read, so any later edit re-asks. Carries
     the sidecar's refusal text through on failure — a 'block' verdict can never be approved and the
     panel must say why rather than silently fail. */
  async function agentSkillAllow(o) {
    try {
      const r = await fetch('/api/agent-skills/allow', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(o || {}) });
      const j = await r.json().catch(() => null);
      if (r.ok) return j || { ok: true };
      return { ok: false, error: (j && j.error) || 'could not record that decision' };
    } catch (e) { return { ok: false, error: 'the station did not answer' }; }
  }
  async function skillExchangePost(path, body) {
    try {
      const r = await fetch('/api/skill-exchange/' + path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {})
      });
      const j = await r.json().catch(() => null);
      if (r.ok) return j || { ok: true };
      return { ok: false, error: (j && j.error) || 'the skill exchange refused that request' };
    } catch (e) { return { ok: false, error: 'the station did not answer' }; }
  }
  function skillExchangeInspect(url) { return skillExchangePost('inspect', { url }); }
  function skillExchangeRegistry(o) { return skillExchangePost('registry', o); }
  function skillExchangeDiscover(o) { return skillExchangePost('discover', o); }
  async function skillExchangeRegistries(o) {
    if (o) return skillExchangePost('registries', o);
    try { const r = await fetch('/api/skill-exchange/registries', { cache: 'no-store' }); return r.ok ? await r.json() : { ok: false }; }
    catch (_) { return { ok: false, error: 'the station did not answer' }; }
  }
  function skillExchangeImport(envelope) { return skillExchangePost('import', { envelope }); }
  function skillExchangeInstall(o) { return skillExchangePost('install', o); }
  function skillExchangeCheck(o) { return skillExchangePost('check', o); }
  function skillExchangeExport(o) { return skillExchangePost('export', o); }
  function skillExchangePublishHandoff(o) { return skillExchangePost('publish-handoff', o); }
  function skillExchangeGenerations(o) { return skillExchangePost('generations', o); }
  function skillExchangeRollback(o) { return skillExchangePost('rollback', o); }

  async function memoryRecords(agentId) {
    try {
      const r = await fetch('/api/memory/records?agent=' + encodeURIComponent(agentId || 'agent'), { cache: 'no-store' });
      if (!r.ok) return [];
      const j = await r.json();
      return Array.isArray(j.records) ? j.records : [];
    } catch (e) { return []; }
  }
  // the three Memory Core mutations (the user's click IS the consent). { ok } on success.
  function memoryMutate(path, o) {
    return fetch('/api/memory/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(o || {}) })
      .then(r => r.ok ? r.json().catch(() => ({ ok: true })) : { ok: false }).catch(() => ({ ok: false }));
  }
  const memoryPin = o => memoryMutate('pin', o);
  const memoryEdit = o => memoryMutate('edit', o);
  const memoryForget = o => memoryMutate('forget', o);
  // observability: the permanent declined reject-list (what reflection will never re-propose). [] on any failure.
  async function memoryDeclined(agentId) {
    try {
      const r = await fetch('/api/memory/declined?agent=' + encodeURIComponent(agentId || 'agent'), { cache: 'no-store' });
      if (!r.ok) return [];
      const j = await r.json();
      return Array.isArray(j.declined) ? j.declined : [];
    } catch (e) { return []; }
  }
  const memoryRestore = o => memoryMutate('declined/restore', o);   // undo a discard — remove one entry from the reject-list
  // High-stakes proposals still awaiting a verdict, across ALL runs (the durable queue). Unattended runs reflect
  // now, so a credential/PII/standing-instruction belief can be raised by a routine at 3am with nobody watching —
  // this is how it stays answerable instead of quietly evaporating. [] on any failure (never a fabricated deck).
  async function memoryPending(agentId) {
    try {
      const r = await fetch('/api/memory/pending?agent=' + encodeURIComponent(agentId || 'agent'), { cache: 'no-store' });
      if (!r.ok) return [];
      const j = await r.json();
      return Array.isArray(j.pending) ? j.pending : [];
    } catch (e) { return []; }
  }

  /* THE ONE CLIENT FOR THE STATION'S JSON EXCHANGES (the launch token rides via the hardened window.fetch above). Every
     answer is read ONCE, by read(response) -> { ok, status, code, j } (truthful acks, 2026-11-03):
       j     the parsed JSON body, or null — never synthesized
       ok    2xx AND a JSON object AND j.ok !== false: a 200 {ok:false} is a refusal, not a success
       code  '' when ok; else the station's own name for it (X-StarNet-Code, sidecar/respond.js CODES), else j.code, else
             bad_body (a 2xx that is not a JSON object), refused (a 2xx {ok:false}) or http_<status>
       declined  true, and only there at all, when the person said no at the desk themselves (deskConfirmation)
     The shapes:
       get(path)        -> the parsed body of a 2xx JSON answer; else THROWS an Error('http <status>') carrying
                           { status, code, j }. Callers keep their own .catch — silence stays an explicit .catch(() => …).
       post(path, body) -> resolves { ok, status, code, j } for EVERY answer: a refusal is an answer (the gate's plain-text
       del(path)           403, an HTML 5xx and a static 404 included), never "could not reach the station". Rejects only
                           when no answer came (network, abort, deadline). body defaults to {}.
       why(r)           -> the one sentence for a refused result; read(response) for a Response a caller already holds.
     Streaming responses (/api/run, /api/cron/run) and Response-shape consumers must NOT use this. */
  async function requestJson(path, init, options) {
      const controller = new AbortController();
      const signal = options && options.signal;
      const abort = () => controller.abort();
      if (signal) { if (signal.aborted) abort(); else signal.addEventListener('abort', abort, { once: true }); }
      let deadline;
      // the time the person spends confirming at the desk does not count (deskConfirmation deskTime; fix-sec2 breakage 7)
      const deskTime = () => (typeof deskConfirm !== 'undefined' && deskConfirm && typeof deskConfirm.deskTime === 'function' ? deskConfirm.deskTime() : null);
      const desk0 = deskTime();
      let granted = 0;
      try {
        return await Promise.race([
          fetch(path, Object.assign({ cache: 'no-store' }, init, { signal: controller.signal })).then(async r => {
            const out = await readReply(r);
            if (init) return out;
            if (out.status >= 200 && out.status < 300 && out.j !== null) return out.j;
            throw Object.assign(new Error(out.status >= 200 && out.status < 300 ? 'unreadable reply (http ' + out.status + ')' : 'http ' + out.status), { status: out.status, code: out.code, j: out.j });
          }),
          new Promise((_, reject) => {
            const due = () => {
              const t = deskTime();
              if (t && t.open > 0) { deadline = setTimeout(due, 1000); return; }   // a dialog is still open: wait for it
              const owed = t && desk0 ? t.spentMs - desk0.spentMs - granted : 0;
              if (owed > 0) { granted += owed; deadline = setTimeout(due, owed); return; }
              reject(new Error(init ? 'The station did not confirm this change. Check its state before retrying.' : 'The station took too long to respond. Please retry.'));
              abort();
            };
            deadline = setTimeout(due, (options && options.timeoutMs > 0) ? options.timeoutMs : init ? 60000 : 15000);
          })
        ]);
      } finally { clearTimeout(deadline); if (signal) signal.removeEventListener('abort', abort); }
  }
  // the station's own name for a failure (sidecar/respond.js stamps every answer >= 400: a lower-case code); '' from an older station
  function stationCodeOf(response) {
    let c = '';
    try { c = String((response && response.headers && typeof response.headers.get === 'function' && response.headers.get('X-StarNet-Code')) || '').trim(); } catch (_) { c = ''; }
    return /^[a-z][a-z0-9_]{0,63}$/.test(c) ? c : '';
  }
  // ONE reading of an answer, pure over the Response. A body read the caller aborted is no answer: it rejects.
  async function readReply(response) {
    const status = Number(response && response.status) || 0;
    let j = null;
    try { j = await response.json(); } catch (e) { if (e && e.name === 'AbortError') throw e; j = null; }
    if (j === undefined) j = null;
    const object = j !== null && typeof j === 'object';
    const ok = status >= 200 && status < 300 && object && j.ok !== false;
    if (ok) return { ok, status, code: '', j };
    const own = object && typeof j.code === 'string' ? j.code.trim() : '';
    const code = stationCodeOf(response) || own || (status >= 200 && status < 300 ? (object ? 'refused' : 'bad_body') : 'http_' + status);
    return Object.assign({ ok, status, code, j }, response.deskDeclined === true ? { declined: true } : {});
  }
  /* The one sentence for a refused result (lower-case lead, no full stop: callers add their own). The gate's codes name this
     page's own trouble (a key from before a restart, no key at all, a wrong address); any other refusal is the route's,
     in its own words. The typeof guards keep this slice self-contained when a test lifts it on its own. */
  function whyRefused(r) {
    if (!r || r.ok) return '';
    const status = Number(r.status) || 0, code = String(r.code || ''), j = r.j && typeof r.j === 'object' ? r.j : null;
    if (code === 'token_stale') return 'the station restarted — reload the page to reconnect';
    if (code === 'token_missing') {
      const notice = typeof tokenWithheld === 'string' && tokenWithheld && typeof tokenWithheldNotice === 'function' ? tokenWithheldNotice(tokenWithheld) : '';
      return notice ? notice.replace(/\.\s*$/, '') : 'this browser was not verified as your own account — see the station notice';
    }
    if (code === 'forbidden_origin') return 'this page’s address doesn’t match the station; open StarNet at the exact address you forward to it';
    if (code === 'forbidden_host') return 'StarNet answers only on localhost / 127.0.0.1; reach it through a port forward, not a hostname';
    const said = j && [j.error, j.message, j.reason].find(x => typeof x === 'string' && x.trim());
    if (said) return said.trim().replace(/\.\s*$/, '');
    if (code === 'bad_body') return 'the station answered (HTTP ' + status + ') but its reply could not be read';
    return (status >= 500 ? 'the station hit an error' : 'the station refused this') + ' (HTTP ' + status + ')';
  }
  // Finite JSON exchanges only: include body parsing in the deadline, never replay writes.
  // Mutations have a longer budget for connection setup and expose ambiguous completion honestly.
  const api = {
    get: (path, options) => requestJson(path, null, options),
    post: (path, body, options) => requestJson(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body == null ? {} : body) }, options),
    del: (path, options) => requestJson(path, { method: 'DELETE' }, options),
    read: readReply,
    why: whyRefused,
    stationCode: stationCodeOf
  };
  async function turnIdentityCaps() {
    try { return await requestJson('/api/turn-identity', null, { timeoutMs: 4000 }); }
    catch (_) { return null; }
  }

  // ONE fold point for context occupancy: every agent.cost on the bus — chat-stream re-emits AND
  // routed/scheduled/channel runs arriving over the world SSE bridge — updates the gauge. util.js
  // (U.bus) loads before this file; the chat reader keeps a direct-fold fallback for busless embeds.
  if (typeof U !== 'undefined' && U.bus) {
    try { U.bus.on('agent.cost', foldContextCost); } catch (_) {}
    // …and ONE release point: when the run ends its reading stops being "in flight" (see endContextRun).
    try { U.bus.on('agent.run.end', endContextRun); } catch (_) {}
    try { U.bus.on('agent.run.error', endContextRun); } catch (_) {}
  }

  /* IS THE LOCAL ENGINE ACTUALLY UP? (2026-07-29 — the "Can't reach StarNet's local service" misdiagnosis.)
     A dead response stream and a dead sidecar are INDISTINGUISHABLE from the thrown fetch error alone (see the
     long note on isTransportLoss in friendlyerror.js), and the app used to assert the sidecar was gone and tell
     people to restart — sending users chasing a phantom for days when the real drop was the model's stream.
     This is the measurement that turns that guess into proof.

     GET /api/health is the right probe and the only one that works here: it is in apiauth's TOKEN_EXEMPT set, so
     it needs no X-StarNet-Token (a stale-token 403 would otherwise read as "dead" — a second lie), and its
     handler is a bare writeHead(200)/end('ok') that touches no store, so it cannot itself fail for load reasons.
     Bounded by an AbortController, because a socket the sidecar accepted and never answered (the exact
     hung-request bug this fix exists for) would otherwise hang the error row forever. On timeout we return
     `null`, NOT false — an unanswered probe has not proven the engine dead, and under truthful telemetry an
     inconclusive measurement must never be reported as a conclusive one.

     THE 4s BUDGET IS MEASURED, NOT GUESSED (2026-07-29, Chromium/WebView2, dead loopback port, n=13). A REFUSED
     connection does NOT fail in microseconds as you would expect — it is BIMODAL: ~250ms or ~1750-2015ms
     (Chromium appears to retry a dead keep-alive socket with a ~2s backoff before surfacing "Failed to fetch").
     Samples: 249,250,251,251,268,1754,1771,1773,1794,2015 + 251,1778,2030. A 2000ms budget therefore lands
     exactly ON the slow mode and half of all genuinely-dead engines time out into `null` — which is the ONE case
     where "restart StarNet" is the correct advice, so it must not be lost to an impatient probe. 4000ms clears
     the observed tail ~2x. Cost is bounded and rare: the common in-band failure path proves liveness by receipt
     and never calls this at all, and a healthy engine answers /api/health in ~1ms.
     Resolves true | false | null. Never throws, never rejects. */
  function pingEngine(timeoutMs) {
    const budget = (typeof timeoutMs === 'number' && timeoutMs > 0) ? timeoutMs : 4000;
    let ac = null, timer = null;
    try { ac = new AbortController(); } catch (_) { ac = null; }
    let timedOut = false;
    if (ac) timer = setTimeout(() => { timedOut = true; try { ac.abort(); } catch (_) {} }, budget);
    const done = (v) => { if (timer) clearTimeout(timer); return v; };
    let p;
    try {
      p = fetch('/api/health', Object.assign({ cache: 'no-store' }, ac ? { signal: ac.signal } : {}));
    } catch (_) { return Promise.resolve(done(false)); }   // synchronous throw = no request left the page
    return Promise.resolve(p)
      // Any ANSWER at all proves something is listening and serving on the port — even a non-2xx. The claim
      // under test is "can't REACH the local service", so reachability, not the status code, is the verdict.
      .then(() => done(true))
      .catch(() => done(timedOut ? null : false));
  }

  /* ENGINE RECOVERY (link-down 2026-10-07): the in-game LINK DOWN chip and the boot SAVE-UNKNOWN screen share ONE
     reading of why the station service is gone and ONE restart door. Before this the reason probe and the restart
     lived only on the boot screen, so a crash-loop hold after the game loaded showed a red LINK DOWN with no reason
     and no way out ("I could not find where I could quit/restart").
     engineState(timeoutMs) -> { state, reason }, never throws:
       'ok'       /api/health answered 200 — the service is up (a dead link is this window's, not the engine's)
       'degraded' it answered 503 'degraded: …' (crash-loop breaker / workspace-owner hold) — reason is that text VERBATIM
       'silent'   nothing answered inside the budget (a hung service)      'down' the request was refused outright
     For silent/down the desktop guardian's halt (starnet_sidecar_status) is the reason when it has one. Same 4s budget
     as pingEngine and for the same measured reason: a hung service must not leave the probe pending forever.
     restartEngine() -> Promise<bool>: the desktop shell kills and respawns the sidecar (same port, same per-launch
     token — the World bridge reconnects on its own). false in a browser (nothing to restart) or on any failure.
     Single-flight: a double click never fires two restarts. */
  function tauriCoreNow() { return (typeof window !== 'undefined' && window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke) ? window.__TAURI__.core : null; }
  async function engineState(timeoutMs) {
    const budget = (typeof timeoutMs === 'number' && timeoutMs > 0) ? timeoutMs : 4000;
    let ac = null, timer = null, timedOut = false, state = 'down', reason = '';
    try { ac = new AbortController(); } catch (_) { ac = null; }
    try {
      const answer = fetch('/api/health', Object.assign({ cache: 'no-store' }, ac ? { signal: ac.signal } : {})).then(async r => {
        if (r && r.status === 503) { const t = String(await r.text() || '').trim(); if (/^degraded/i.test(t)) return { state: 'degraded', reason: t }; }
        return { state: 'ok', reason: '' };
      });
      const deadline = new Promise((_, reject) => { timer = setTimeout(() => { timedOut = true; try { if (ac) ac.abort(); } catch (_) {} reject(new Error('timeout')); }, budget); });
      ({ state, reason } = await Promise.race([answer, deadline]));
    } catch (_) { state = timedOut ? 'silent' : 'down'; reason = ''; }
    finally { if (timer) clearTimeout(timer); }
    const core = tauriCoreNow();
    if (!reason && state !== 'ok' && core) {
      try { const g = await core.invoke('starnet_sidecar_status'); if (g && g.halted && g.reason) reason = 'station service halted: ' + String(g.reason); } catch (_) {}
    }
    return { state, reason };
  }
  let restartInflight = null;
  function restartEngine() {
    const core = tauriCoreNow();
    if (!core) return Promise.resolve(false);
    if (restartInflight) return restartInflight;
    restartInflight = Promise.resolve().then(() => core.invoke('starnet_restart_sidecar')).then(up => up === true, () => false)
      .then(up => { if (up) pushDesktopEndpoints(); return up; })   // #137: re-sync the endpoints with the restarted station
      .finally(() => { restartInflight = null; });
    return restartInflight;
  }

  // Durable interrupted-run recovery. Listing is read-only; preparation is accepted only when the sidecar's
  // journal proves there is no uncertain dispatched mutation. The returned token is one-shot and consumed by
  // the ordinary /api/run path, so recovery does not create a privileged second execution route.
  // filter (optional): { streamId, agentId } — the sidecar then lists only that conversation's journals, so its
  // interrupted run is found even behind hundreds of others (a plain first page of 100 missed it, perf 10-19)
  async function runRecoveries(filter) {
    let qs = 'limit=100';
    for (const k of ['streamId', 'agentId']) if (filter && filter[k] != null) qs += '&' + k + '=' + encodeURIComponent(String(filter[k]));
    const r = await fetch('/api/run-recoveries?' + qs, { cache: 'no-store' });
    if (!r.ok) throw new Error('recovery list unavailable');
    const j = await r.json();
    return Array.isArray(j && j.recoveries) ? j.recoveries : [];
  }
  // opts.commanderAsked: the Commander said yes to resuming a run that was interrupted again during its own recovery
  // (the sidecar refuses an automatic continuation of such a run without it).
  async function prepareAutomaticRecovery(row, opts) {
    row = row || {};
    const asked = !!(opts && opts.commanderAsked === true);
    const continuationId = row.continuation && row.continuation.state === 'ready'
      ? String(row.continuation.continuationId || '')
      : ((typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : ('auto-' + Date.now()));
    const r = await fetch('/api/run-recoveries/continue', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        runId: String(row.runId || ''), agentId: String(row.agentId || ''),
        recoveryToken: String(row.recoveryToken || ''), continuationId, mode: 'automatic',
        ...(asked ? { commanderAsked: true } : {})
      })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.continuationToken) throw new Error(String(j.error || 'automatic recovery could not be prepared'));
    return {
      sourceRunId: String(row.runId || ''), continuationId,
      continuationToken: String(j.continuationToken)
    };
  }
  async function resolveRunRecovery(row, outcomes) {
    row = row || {};
    const resolutionId = 'review-ui-' + String(row.runId || '').replace(/[^A-Za-z0-9._:-]/g, '').slice(0, 80);
    const r = await fetch('/api/run-recoveries/resolve', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        runId: String(row.runId || ''), agentId: String(row.agentId || ''),
        recoveryToken: String(row.recoveryToken || ''), resolutionId,
        confirmedNoReplay: true, outcomes: Array.isArray(outcomes) ? outcomes : []
      })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.recovery) throw new Error(String(j.error || 'recovery decision could not be saved'));
    return j.recovery;
  }
  async function prepareReviewedRecovery(row) {
    row = row || {};
    const continuationId = row.continuation && row.continuation.state === 'ready'
      ? String(row.continuation.continuationId || '')
      : ('review-continue-' + String(row.runId || '').replace(/[^A-Za-z0-9._:-]/g, '').slice(0, 70));
    const r = await fetch('/api/run-recoveries/continue', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        runId: String(row.runId || ''), agentId: String(row.agentId || ''),
        recoveryToken: String(row.recoveryToken || ''), continuationId,
        confirmedSafeContinuation: true, mode: 'reviewed'
      })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.continuationToken) throw new Error(String(j.error || 'reviewed recovery could not be prepared'));
    return { sourceRunId: String(row.runId || ''), continuationId, continuationToken: String(j.continuationToken) };
  }

  return {
    isDelegatedRun: (id) => delegatedRuns.has(String(id || '')),
    pingEngine, engineState, restartEngine,
    settleReadiness, readinessPending,   // the boot and RETRY resume decision waits out an answer the station is still working out (11-17)
    canRestartEngine: () => !!tauriCoreNow(),
    isDesktop: () => DESKTOP,   // lets the UI tell a desktop keychain-store failure (token saved locally) from a browser no-op
    // a desk challenge the station handed something other than this page's own fetch (a lead's station.power change,
    // stationcommands.js station.desk_confirm): the same confirmation a click on that setting gets
    confirmAtDesk: c => deskConfirm.confirmAtDesk(c),
    getSelectionRevision, getKey, keyPoolSize,
    setKey: (k, provider) => changeKey(k, provider, (_, mine) => { mine(); return setKey(k, provider); }),
    keyCheckLine,
    validateAndSetKey: (k, provider, model, baseUrl) => changeKey(cleanKey(k), provider, newest => validateAndSetKey(k, provider, model, baseUrl, newest)),
    setKeyPool: (keys, provider) => changePool(keys, provider, (_, mine) => { mine(); return setKeyPool(keys, provider); }),
    validateAndSetKeyPool: (keys, provider) => changePool(keys, provider, newest => validateAndSetKeyPool(keys, provider, newest)),
    storeChannelToken, getModel, setModel, getProv, setProv, getBaseUrl, setBaseUrl, getReasoningEffort, setReasoningEffort, clearLegacyReasoningOff, clearReasoningEffort, normalizeReasoningEffort, init, configured, readiness, refreshProviderReadiness, crewDefaults, cliEffort, refreshCreditsConfigured, creditsEpoch: () => creditsEpoch, hasStoredCredential, setDesktopConfigured,
    listModels, probeProvider, keyCharProblem, priceOf, turnIdentityCaps, compactAtOf, contextLimitOf, runWindowOf, contextState, contextRevision: () => contextRev, chat, cancel, haltAll, consent, consentAck, consentArgs, consentAnswer, summonAck, notebook,
    runStreamState: () => runStream.state(),   // the page's ONE run stream: { open, id, runs, unsupported, heldBack }
    streamPost,   // a run a button starts (Run now / Retry / an app refresh / a workshop build), on the page's ONE run stream
    runRecoveries, prepareAutomaticRecovery, resolveRunRecovery, prepareReviewedRecovery,
    memoryProposals, memoryTurnin, memoryVeto, memoryReset, memoryRecords, memoryDeclined, memoryRestore, memoryPending, memoryPin, memoryEdit, memoryForget,
    studyProposals, studyPending,
    threadProposals, threadTurnin,
    agentSkills, agentSkillsRead, agentSkillManage, agentSkillAllow,
    skillExchangeInspect, skillExchangeRegistry, skillExchangeDiscover, skillExchangeRegistries, skillExchangeImport, skillExchangeInstall, skillExchangeCheck,
    skillExchangeExport, skillExchangePublishHandoff, skillExchangeGenerations, skillExchangeRollback,
    api,
    apiToken: ensureApiToken,
    sessionStale: () => sessionStale,   // a stale-token 403 that could not be recovered in place — the answer is "reload this page" (#39)
    tokenWithheld: () => tokenWithheld,   // the station kept its key from this page (peerowner reason) — never "restarted"; '' = it has its key
    tokenWithheldNotice: () => tokenWithheldNotice(tokenWithheld),   // the full withheld sentence ('' = not withheld)
    tokenWithheldRetryable: () => withheldRetryable(tokenWithheld),   // a transient reason: a reload re-runs the check and may pass
    // the ONE reading of a refused /api/* reply (voice synthesis, push-to-talk, the Live Voice probe, the restart polls, group chat,
    // the rating store): the gate's own code decides (token_stale a restart, token_missing a withheld page); from a station that
    // names no refusal, a 403 is a restart only when the stale-token recovery proved it (sessionStale), never for a withheld page
    classifyApiFailure: response => classifyApiFailure(response, { sessionStale, tokenWithheld, withheldNotice: tokenWithheldNotice(tokenWithheld) }),
    apiFetch: (u, init) => ensureApiToken().then(t => fetch(u, withApiToken(init, t))),
    totals: () => totals,
    setTotals: t => { totals = { tokens: t.tokens || 0, cost: t.cost || 0, calls: t.calls || 0 }; },
    resetTotals: () => {
      totals = { tokens: 0, cost: 0, calls: 0 }; contextByKey = {}; runModels = {}; runConv = {};
      overheadByModel = Object.create(null); contextRev++;
      try { localStorage.removeItem(LS_OVERHEAD); } catch (_) {}   // a wipe must clear the persisted calibration too
    }
  };
})();
