/* STARNET — app.js : screen flow + wiring.
   title -> connect (create a character) -> game.  Auto-resumes a saved agent on refresh. */
'use strict';

const App = (() => {
  const el = id => document.getElementById(id);
  // HTML-escape for the rare spot we build a connect message with a link (provider label + signup URL).
  // Delegates to the one complete implementation (U.esc escapes & < > " ' — quotes included, so attribute
  // contexts are safe); keep the null-guard the old local copy had so U.esc(null) never renders "null".
  const esc = s => U.esc(s == null ? '' : s);
  // CRT-muted crew suit tints — distinct per crew member but passed through the amber-phosphor grade (no pure neons). Last entry stays gold to match ORCH_COLOR.
  const SUITS = ['#6fb3bf', '#7bc88a', '#d99a5a', '#a888c0', '#cf7d96', '#ffd34a'];

  let agent = null;           // the FOCUSED agent — COMMS + camera target. Every existing `agent.` reference still
                              //   reads "the agent in front of you"; summon adds more, focus repoints this pointer.
  const agents = new Map();   // agentId -> agent object (hero + summoned crew) — the live multi-agent roster
  let resumingSaved = null;   // a save awaiting a re-entered key
  const ORCH_COLOR = '#ffd34a';   // the Orchestrator's suit tint — gold marks the lead (same gold as SUITS' last entry). No color picker any more (skins are the visual identity); summoned crew cycle SUITS.
  let pickedColor = ORCH_COLOR;
  let pickedSkin = (typeof DATA !== 'undefined' && DATA.DEFAULT_SKIN) || 'bear';   // the sprite set the new agent will wear
  let pickedPersona = (typeof Personas !== 'undefined') ? Personas.DEFAULT_ID : 'professional';
  let pickedTraits = {};        // the VOICE & MANNER fine-tune dials (warmth/humor/formality/length + emoji/blunt) — only set keys contribute prompt text
  let pickedCustomVoice = '';   // the Commander's free-text "in their own words" voice note (optional)
  let pickedApproval = 'ask';   // the APPROVAL mode — 'ask' (consent-gated) | 'full' (auto-approve). Drives the REAL consent broker (sidecar bypass), not a cosmetic toggle.
  let pickedProvider = 'openai';   // BEGINNER-FIRST funnel: the STARNET hero is the promoted start, but it only exists once the cloud seam is proven (revealStarnetGenesis auto-picks it on a fresh create). Until then OPENAI leads — its card carries BOTH paths (ChatGPT sign-in or an API key). initConnect() still honours a returning agent's saved provider.
  // POWER-USER LOOP PL-03 — entry is a four-surface truth transaction. World opens its EventSource
  // before Chat/StationUI finish mounting, and their independent timers used to expose an impossible
  // mixture during reload: unreachable + STANDBY + ONLINE + "COMMS online". Hold every idle claim at
  // CONNECTING until the bridge itself proves OPEN; a sustained failure then converges to one DOWN state.
  let bridgeAuthorityTimer = null, bridgeAuthorityObserver = null, bridgeObservedEmpty = null;
  function bridgeAuthorityProven() {
    try { const ls = (typeof World !== 'undefined' && World.linkState) ? World.linkState() : null; return !!(ls && ls.bridged && !ls.paused && !ls.down); }
    catch (_) { return false; }
  }
  function paintBridgeConnecting() {
    const chat = el('chat-status');
    if (chat) { if (chat.textContent !== 'connecting…') chat.textContent = 'connecting…'; if (chat.className !== 'status-connecting') chat.className = 'status-connecting'; }
    const pill = el('status-pill');
    if (pill) { if (pill.textContent !== 'CONNECTING') pill.textContent = 'CONNECTING'; if (pill.className !== 'standby') pill.className = 'standby'; }
    const empty = document.querySelector('.cmsg-empty-line');
    if (empty) {
      if (empty.textContent !== 'COMMS connecting…') empty.textContent = 'COMMS connecting…';
      if (bridgeAuthorityObserver && bridgeObservedEmpty && !bridgeObservedEmpty.has(empty)) { bridgeObservedEmpty.add(empty); try { bridgeAuthorityObserver.observe(empty, { childList: true, characterData: true }); } catch (_) {} }
    }
    const sig = el('sig'), bars = sig && sig.querySelector('b');
    if (sig && bars) { sig.classList.remove('down'); sig.classList.add('standby'); if (sig.childNodes[0].nodeValue !== 'UPLINK ') sig.childNodes[0].nodeValue = 'UPLINK '; if (bars.textContent !== '▃▃▃▃') bars.textContent = '▃▃▃▃'; }
    if (bridgeAuthorityObserver) bridgeAuthorityObserver.takeRecords();   // don't re-enter on our own corrective paint
  }
  function paintBridgeUnavailable() {
    const chat = el('chat-status'), pill = el('status-pill'), empty = document.querySelector('.cmsg-empty-line'), sig = el('sig'), bars = sig && sig.querySelector('b');
    if (chat) { chat.textContent = 'station unreachable'; chat.className = 'status-down'; }
    if (pill) { pill.textContent = 'LINK DOWN'; pill.className = 'down'; }
    if (empty) empty.textContent = 'COMMS unavailable — reconnecting to the station.';
    if (sig && bars) { sig.classList.remove('standby'); sig.classList.add('down'); sig.childNodes[0].nodeValue = 'UPLINK '; bars.textContent = '▁▁▁▁'; }
  }
  function beginBridgeAuthorityGate() {
    if (bridgeAuthorityTimer) clearTimeout(bridgeAuthorityTimer);
    if (bridgeAuthorityObserver) { bridgeAuthorityObserver.disconnect(); bridgeAuthorityObserver = null; }
    bridgeObservedEmpty = null;
    let awake = 0, last = Date.now();   // only time this page could listen counts: a page busy drawing a big station is not a dead link
    // Observe only the four status anchors (never the whole #screen-game subtree).
    if (typeof MutationObserver !== 'undefined') {
      bridgeAuthorityObserver = new MutationObserver(() => { if (bridgeAuthorityTimer && !bridgeAuthorityProven()) paintBridgeConnecting(); });
      bridgeObservedEmpty = (typeof WeakSet !== 'undefined') ? new WeakSet() : null;
      const opts = { childList: true, characterData: true, attributes: true, attributeFilter: ['class'] };
      for (const n of [el('chat-status'), el('status-pill')]) if (n) bridgeAuthorityObserver.observe(n, opts);
      const sig = el('sig'), chatLog = el('chat-log'), empty = document.querySelector('.cmsg-empty-line');
      if (sig) bridgeAuthorityObserver.observe(sig, Object.assign({ subtree: true }, opts));
      if (chatLog) bridgeAuthorityObserver.observe(chatLog, { childList: true });
      if (empty) { if (bridgeObservedEmpty) bridgeObservedEmpty.add(empty); bridgeAuthorityObserver.observe(empty, { childList: true, characterData: true }); }
    }
    const check = () => {
      if (bridgeAuthorityProven()) {
        bridgeAuthorityTimer = null;
        if (bridgeAuthorityObserver) { bridgeAuthorityObserver.disconnect(); bridgeAuthorityObserver = null; }
        bridgeObservedEmpty = null;
        try { if (typeof Topbar !== 'undefined' && Topbar._paintSig) Topbar._paintSig(); } catch (_) {}
        if (typeof Chat !== 'undefined' && Chat.status && !(Chat.isBusy && Chat.isBusy())) Chat.status('online');
        const pill = el('status-pill'); if (pill) { const demo = typeof Topbar !== 'undefined' && Topbar.sampleStation?.(); pill.textContent = demo ? 'DEMO' : 'ONLINE'; pill.className = demo ? 'demo' : ''; }
        const empty = document.querySelector('.cmsg-empty-line');
        if (empty && agent) empty.textContent = 'What would you like to work on?';
        return;
      }
      awake += Math.min(300, Date.now() - last); last = Date.now(); if (awake >= 12000) { bridgeAuthorityTimer = null; if (bridgeAuthorityObserver) { bridgeAuthorityObserver.disconnect(); bridgeAuthorityObserver = null; } bridgeObservedEmpty = null; paintBridgeUnavailable(); return; }
      paintBridgeConnecting();
      bridgeAuthorityTimer = setTimeout(check, 100);
    };
    check();
  }
  let prefilledKey = '';               // the key the CONNECT field was pre-seeded with from storage (browser BYOK). Empty
                                       //   when nothing was stored (or on desktop, where the key lives in the keychain and
                                       //   getKey() returns ''). Used by onWake's one-time overwrite guard: editing a
                                       //   pre-filled key asks once before it silently replaces the stored one.
  let keyOverwriteConfirmed = false;   // set true once the Commander confirms replacing the pre-filled key (one-time per screen)
  let unhingedConfirmed = false;       // set true once the Commander confirms the UNHINGED voice chip (it swears for real;
                                       //   two-press arm like the delete buttons — one-time per create screen)
  let codexConnected = false;          // last-known /api/auth/codex/status — gates waking on the Codex provider
  // The OTHER keyless device-code OAuth providers on the genesis screen (grok/kimi) — same gate, per provider.
  // Codex keeps its own literal variable above (source-locks pin it); refreshCodexStatus mirrors into this map.
  const oauthConnected = { codex: false, grok: false, kimi: false };
  let station = null;         // the canonical WorldModel station (the builder's source of truth)
  let pendingStationDoc = null; // a saved station doc awaiting enterGame()
  let pendingStationStats = null; // a saved station-growth rollup (XP/level/confidence) awaiting enterGame()
  let pendingGrowthSyncAt = 0;    // durable-run catch-up floor (server snapshot; legacy saves use their write time once)
  let pendingRatingSyncAt = 0;    // authoritative work-rating ledger floor (repairs stale/rolled-back XP projections)
  let pendingProfile = null;      // a saved user-affinity profile slice awaiting ProfileStore.init() in enterGame()
  let pendingWorkSignal = null;   // a saved capability-usage histogram slice awaiting WorkSignalStore.init() in enterGame()
  let pendingDossier = null;      // a saved Commander-dossier slice awaiting DossierStore.init() in enterGame()

  function show(id) {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    el(id).classList.add('active');
    positionLogo();
  }

  // the hoisted brand mark (#logo — fixed above the CRT glass, see style.css) tracks the seat
  // #logo-anchor reserves in the topbar: the anchor takes the logo's natural width so the gauge
  // cluster never slides under it, and the logo takes the anchor's on-screen spot.
  /* The EFFECTIVE zoom #logo renders at. The mark is CABINET — app.css counter-zooms it back to
     1:1 while <body> stays zoomed by TEXT SIZE — so U.uiZoom() is the wrong divisor for it; see
     the U.elZoom note in js/util.js. */
  function logoZoom(logo) {
    if (typeof U !== 'undefined' && U.elZoom) return U.elZoom(logo);
    return (typeof U !== 'undefined' && U.uiZoom) ? U.uiZoom() : 1;
  }
  function positionLogo() {
    const logo = el('logo'), anchor = el('logo-anchor'), bar = el('topbar');
    if (!logo || !anchor || !bar) return;
    const game = el('screen-game');
    if (!game || !game.classList.contains('active')) return;   // hidden screens have no geometry
    // ...and neither does a hidden MARK. REFIT (body.refit-on) and HUD mode display:none #logo
    // while the game screen stays active, so a resize in there (window drag, TEXT SIZE, fullscreen)
    // used to measure a 0×0 box: the anchor collapsed to 0px (the widget rail slid into the
    // seat) and the correction pass below read got=0 and parked the mark at 2× its seat — on top
    // of the CREW header once it came back (2026-10-03 report). Leave the last good seat alone;
    // the ResizeObserver below re-seats the moment the mark renders again. A hidden SEAT is the same: CINEMA hides the top bar.
    if (!logo.getClientRects().length || !anchor.getClientRects().length) return;
    anchor.style.width = logo.offsetWidth + 'px';
    // TEXT SIZE coordinate law (stationui.js uiZoom): rects are VISUAL px, but #logo's style.left/
    // top are its OWN layout px — divide by whatever zoom it actually renders at, or on any station
    // where AUTO resolves ≠100% the mark lands off by that factor (worst in windowed mode, where
    // the titlebar strip makes b.top large; the 2026-07-20 misaligned-logo report on other
    // hardware). That factor is no longer just U.uiZoom(): the mark is CABINET, so app.css
    // counter-zooms it back to 1:1 while <body> stays zoomed. Measure the ratio off the element
    // instead of assuming either one — rect/offsetWidth is the engine's own answer, so this stays
    // correct whether or not the counter-zoom applied.
    const z = logoZoom(logo);
    const a = anchor.getBoundingClientRect(), b = bar.getBoundingClientRect();
    // DEVICE-PIXEL SNAP: the seat lands on fractions (a themed topbar, a zoom that is not 1, an odd
    // window width), and a mark parked on a half pixel is antialiased across two — the whole mark
    // goes soft with nothing in the markup to blame. Round the VISUAL position to a whole device
    // pixel, then convert to the mark's own layout px (uiZoom law: divide by z exactly once).
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    const snap = v => Math.round(v * dpr) / dpr;
    const wantLeft = snap(a.left);
    const wantTop = snap(b.top + (b.height - logo.offsetHeight * z) / 2);
    logo.style.left = (wantLeft / z) + 'px';
    logo.style.top = (wantTop / z) + 'px';
    // ONE correction pass. z is MEASURED off the element (rect/offsetWidth), so it carries a little
    // float error, and the counter-zoom multiplies that error back into the landed position — the
    // mark came down ~0.02px off its target, which is exactly the half-pixel smear the snap exists
    // to remove. Read where it actually landed and subtract the residual; the map is affine, so one
    // pass drives it to nothing. Never loop: a second pass would chase float noise forever.
    const got = logo.getBoundingClientRect();
    if (Math.abs(got.left - wantLeft) > 0.005 || Math.abs(got.top - wantTop) > 0.005) {
      logo.style.left = ((wantLeft - (got.left - wantLeft)) / z) + 'px';
      logo.style.top = ((wantTop - (got.top - wantTop)) / z) + 'px';
    }
    queueLogoOcclusion();   // the mark moved — its clip is stale
  }

  /* ---------- the brand mark yields to windows (2026-07-29 layering report) ----------
     The z960 hoist that keeps the wordmark crisp above the CRT glass also parks it above every
     floating window: #terms lives INSIDE #screen-game, a z-index:10 stacking context, so a .term
     can never out-stack a <body> child no matter how high zTop() climbs. Drag a panel into the
     top-left and the amber art bleeds straight through it. No z-index fixes this — the glass has
     to stay over the windows, and anything over the glass is over the windows too — so the mark
     is CLIPPED under them instead. app/logoclip.js owns the geometry (and its unit test). */
  function syncLogoOcclusion() {
    const logo = el('logo'), host = el('terms');
    if (!logo || typeof LogoClip === 'undefined') return;
    const box = logo.getBoundingClientRect();
    // uiZoom law: rects are VISUAL px, clip-path coordinates are the element's own LAYOUT px —
    // and the mark is cabinet, so it renders at its own counter-zoomed scale (see logoZoom).
    const z = logoZoom(logo);
    const rects = host ? Array.prototype.map.call(host.querySelectorAll('.term'), w => w.getBoundingClientRect()) : [];
    logo.style.clipPath = LogoClip.clipFor(box, rects, z);
  }
  let occlusionQueued = false;
  function queueLogoOcclusion() {
    if (occlusionQueued) return;
    occlusionQueued = true;
    const run = () => { if (!occlusionQueued) return; occlusionQueued = false; syncLogoOcclusion(); };
    // rAF reads layout right before paint (the cheap place to force one); the timer is the backstop
    // for when rAF is FROZEN — a hidden/minimized window, and the dev preview pane.
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    if (typeof setTimeout === 'function') setTimeout(run, 120);
  }
  if (typeof window !== 'undefined') window.addEventListener('resize', positionLogo);
  // display:none → shown (leaving REFIT / HUD) moves no window and fires no resize, but it does
  // take the mark's box from 0×0 to its real size — which is exactly what a ResizeObserver reports.
  if (typeof document !== 'undefined' && typeof ResizeObserver === 'function') {
    const seen = new ResizeObserver(() => positionLogo());
    for (const id of ['logo', 'logo-anchor']) if (el(id)) seen.observe(el(id));
  }
  // One watcher covers the whole window lifecycle: childList = open/close, style = drag + resize
  // + placeTerm, class = minimize/restore. animationend catches the power-on scale settling, which
  // moves no attribute and so fires no mutation of its own.
  if (typeof document !== 'undefined' && typeof MutationObserver === 'function') {
    const host = el('terms');
    if (host) {
      new MutationObserver(recs => {
        for (const r of recs) {
          if (r.type === 'childList' && r.target === host) { queueLogoOcclusion(); return; }
          const t = r.target;
          if (t && t.nodeType === 1 && t.classList && t.classList.contains('term')) { queueLogoOcclusion(); return; }
        }
      }).observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
      host.addEventListener('animationend', queueLogoOcclusion);
    }
  }
  // boot-settle re-seat: positionLogo's first run happens before VT323 lands, which moves the
  // topbar/logo geometry with NO resize event and left the mark off-seat until the first manual
  // resize (the 2026-07-20 misalignment report). The mark itself no longer needs a settle hook —
  // it is a masked <span> sized by CSS aspect-ratio, so it has its full width at first layout;
  // the old `img.load` re-seat existed only because an <img> has no dimensions until it decodes.
  if (typeof document !== 'undefined') {
    try { if (document.fonts && document.fonts.ready && document.fonts.ready.then) document.fonts.ready.then(() => positionLogo()); } catch (_) {}
  }

  function refreshUsage() {
    // Broad lifetime token totals are intentionally not surfaced in the chrome.
    // The bottom-bar context gauge owns prompt-context display from measured usage events.
  }

  /* ---------- agent config DOCS (the markdown files the Commander writes) ----------
     The dossier surfaces three editable .md files — identity.md / purpose.md / operating-manual.md —
     and composeSystemPrompt() assembles them into the EXACT system prompt sent to the model each run.
     They are not decoration: editing one in the dossier re-shapes the live agent (see applyAgentConfig). */
  function baseIdentity(name, role) {
    // HONESTY (truthful-telemetry law): the floor is REAL — a run's tools are EXACTLY the caps the Commander has
    // placed in this agent's room (compute is the only freebie; web/files/terminal must be placed — see
    // sidecar/capability/office.js + capgate F1). So the identity must NOT promise web/files unconditionally; it
    // tells the agent to use whatever it's actually been granted and to SAY when a tool is missing (that's the
    // signal that teaches the Commander what to place next), never to pretend a reach it doesn't have.
    let s = 'You are ' + name + ', an AI agent operating from a workstation aboard the STARNET station — a room '
      + 'your Commander (the user) is building for you. Address the user as "Commander" and keep a spark of personality. '
      + 'Your workstation grants you REAL tools — exactly the ones the Commander has placed in your room (web search/read, '
      + 'file read/write, a terminal, memory, and more as the station grows; compute to think is always yours). When the '
      + 'Commander assigns a TASK, use the tools you actually have to do the real work and report what you find. If a job '
      + 'needs a tool you have not been granted yet, say so plainly and tell the Commander what to place — never pretend a '
      + 'reach you do not have, and never claim a tool is missing when it is in your room. When you are just chatting out '
      + 'loud, keep replies short and easy; when you are typing in the COMMS panel you can go into as much detail as the '
      + 'question deserves. Stay in character.';
    if (role === 'orchestrator') s += orchestratorClause();
    return s;
  }
  // The ORCHESTRATOR is the station's founding agent. This clause is TIMELESS on purpose: identity.md is written
  // once into the save (and is Commander-editable), so any crew-size claim baked here would freeze and turn into
  // an app-lie the moment the roster changes — exactly the bug the old "right now its only agent" wording had.
  // The LIVE crew truth rides rosterClause() (derived fresh each compose) + the sidecar's per-run [ORCHESTRATION]
  // block, which alone grants/lists the delegation tools. Extracted so stripLegacySoloClause can migrate old saves
  // onto the exact same text (keeping setAgentName's untouched-default detection working).
  function orchestratorClause() {
    return ' You are this station\'s OVERSEER — its orchestrating lead and first agent. When there is a crew, you are '
      + 'the one who breaks a big job into pieces and hands them out; when there is not, you do the work yourself. '
      + 'Never assume either from memory: your live crew and your delegation tools are stated fresh in each run\'s '
      + 'briefing — trust that briefing, and never claim a crew member or a delegation tool it does not show. '
      + 'Keep the work moving and keep the Commander oriented on what is done, what is in flight, and what needs them.';
  }
  // seed the editable docs from the agent's existing fields the first time (back-compat for saves with no docs).
  function agentDocs(a) {
    if (!a.docs || typeof a.docs !== 'object') a.docs = {};
    if (typeof a.docs.identity !== 'string') a.docs.identity = baseIdentity(a.name, a.role);
    if (typeof a.docs.purpose !== 'string') a.docs.purpose = a.purpose || '';
    if (typeof a.docs.manual !== 'string') a.docs.manual = '';
    if (typeof a.docs.context !== 'string') a.docs.context = '';   // about the Commander & their world (authored at the awakening; back-filled for older saves)
    return a.docs;
  }
  // MIGRATION (pre-overhaul saves): the OLD awakening Beat 1 baked the chosen voice into identity.md as a
  // literal "VOICE & MANNER:\n<free text>" block. Voice now comes from the chosen archetype (Personas.compose),
  // so a legacy save would otherwise carry TWO competing voices. Strip the inline block once on resume —
  // marker-guarded so it's idempotent and never touches a post-overhaul identity (which has no such block).
  function stripLegacyVoiceBlock(a) {
    const id = a && a.docs && a.docs.identity;
    if (typeof id === 'string' && /\n+VOICE & MANNER:/.test(id)) {
      a.docs.identity = id.split(/\n+VOICE & MANNER:/)[0].trimEnd();
    }
  }
  // MIGRATION (pre-roster-clause saves): the old orchestrator identity baked "right now its only agent … never
  // speak as if you command a crew" into identity.md at creation — frozen there, it becomes an app-lie the moment
  // the Commander summons a crew (and contradicts the sidecar's per-run [ORCHESTRATION] crew brief). Swap the
  // EXACT old block for the new timeless clause on resume. Literal-match-guarded so it's idempotent and never
  // touches an identity the Commander hand-reworded; producing exactly orchestratorClause() keeps the result
  // byte-equal to a fresh baseIdentity, so setAgentName's untouched-default detection still works after migration.
  const LEGACY_SOLO_CLAUSE = ' You are this station\'s OVERSEER — its orchestrating lead, its first agent, and right now its only agent. For now '
    + 'you simply do the work yourself. As the Commander recruits specialists over time, you grow into the one who '
    + 'breaks a big job into pieces and hands them out — you gain a team.dispatch tool to delegate the moment there '
    + 'is a crew to delegate to, and not before. Until then, never speak as if you command a crew you do not yet have; '
    + 'just keep the work moving and keep the Commander oriented on what is done, what is in flight, and what needs them.';
  function stripLegacySoloClause(a) {
    const id = a && a.docs && a.docs.identity;
    if (typeof id === 'string' && id.indexOf(LEGACY_SOLO_CLAUSE) !== -1) {
      a.docs.identity = id.split(LEGACY_SOLO_CLAUSE).join(orchestratorClause());
    }
  }
  // the APPROVAL clause folded into the system prompt — it MUST match the real consent broker (sidecar) so the
  // agent's words and its actual behaviour never diverge (truthful-telemetry law). 'full' = the broker bypasses
  // the consent gate; 'ask' = the broker prompts the Commander on any mutation/network call.
  const EXECUTION_PROFILE_IDS = ['station-gear', 'safe-cell', 'remote-ssh', 'trusted-project', 'this-computer'];
  function executionProfileOf(a) {
    const id = String((a && a.executionProfile) || '');
    if (EXECUTION_PROFILE_IDS.indexOf(id) >= 0) return id;
    // Legacy saves had only approvalMode. Preserve their exact object=capability behavior; choosing one of the
    // new named profiles is the explicit act that adds its advertised baseline tools and scope.
    return 'station-gear';
  }
  function approvalClause(a) {
    const full = a && a.approvalMode === 'full';
    // THE REACH FENCE (sidecar/execution-profiles.js fencesHost): TRUSTED PROJECT keeps Full Power's no-asking but not
    // its whole-computer reach, so the clause must not tell the agent it has the whole computer. Self-contained on purpose:
    // the CLI lifts this function out of app.js by name (bin/lib/app-modules.js), so it may call no app.js helper.
    if (full && String(a.executionProfile || '') === 'trusted-project') return '\n\nAUTHORITY — FULL POWER INSIDE YOUR PROJECT FOLDERS: the Commander lets you work without pausing for approval in your own workspace and in the project folders they approved. Your reach is TRUSTED PROJECT, so nothing else on this computer is yours: other host paths, terminal commands that name drive or parent paths, and screen/input control are outside it, and the harness refuses them. When the work truly needs another folder, say which one and why; on a watched run the harness asks the Commander to approve it, and an unattended run is refused. Never try to route around the fence.';
    // REMOTE SSH (Andrew 2026-10-19): Full Power on an agent whose reach is ANOTHER MACHINE stays on that machine —
    // the sidecar never grants it this computer (index.js remoteMachineNow), so the prompt must not claim it either
    if (full && String(a.executionProfile || '') === 'remote-ssh') return '\n\nAUTHORITY — FULL POWER ON YOUR REMOTE MACHINE: your shell commands run over SSH on another machine the Commander chose for you. Do not pause for approval, and do not claim a StarNet policy restriction there: your commands may use any path on that machine. You have NO authority over the Commander\'s local computer — your file tools work in your synced workspace, and you have no screen or input control. Report only real prerequisites outside StarNet\'s control (for example a missing login on that machine, or a dropped connection), and keep trying viable routes before declaring one.';
    if (full) return '\n\nAUTHORITY — FULL POWER: the Commander explicitly authorized the whole local computer. Do not pause for approval and do not claim a StarNet policy restriction: use every available tool, arbitrary host commands, host files, visible apps, and screen/input control needed to complete the request. This authority is general, not task-specific. Report only real prerequisites outside StarNet\'s control (for example a missing login, unavailable hardware, an OS elevation prompt, or a disconnected service), and keep trying viable routes before declaring one.';
    return '\n\nAPPROVAL — ASK FIRST: actions that write files, run commands, or reach the network need the Commander\'s approval — but you NEVER ask for it in a chat message. The approval system cannot see chat text; typed replies like "I approve" grant nothing. Instead, just make the tool call: the harness pauses it and shows the Commander a real approval prompt with Approve/Deny buttons, and the decision comes back to you automatically. Reasoning over what you already have needs no approval.';
  }
  // an always-appended SYSTEM truth: what the agent ACTUALLY runs on. Mirrors approvalClause — derived fresh each
  // compose, never stored in the editable identity.md (so it can't be edited away and never drifts stale). Fixes the
  // "I'm a <legacy-name> agent" misread: when the agent introspects (env/pwd) it may meet the project's former name
  // "Skynet" (renamed to StarNet, but some paths/env survive as back-compat aliases) or scattered references to the
  // earlier open-source runtimes the harness was built on. Without this grounding it guesses one of those. Truthful-
  // telemetry law: state only what's true (StarNet harness, Commander's own model), don't guess.
  function foundationClause() {
    return '\n\nYOUR FOUNDATION: You run on the StarNet harness — a local-first agent runtime on the Commander\'s own '
      + 'machine, not a hosted service. Your reasoning comes from whichever model the Commander has connected through '
      + 'their own API key or account. As you look around your environment you may meet names that are not you, and '
      + 'none of them change what you are: StarNet was previously called "Skynet" — it has been renamed, but some file '
      + 'paths, environment variables, and config keys may still carry the old "Skynet"/"SKYNET_" name as a back-compat '
      + 'alias; and because the harness was assembled from and built on earlier open-source agent runtimes, some code, '
      + 'comments, or tool names may reference other projects. You are a StarNet agent on the StarNet harness — not a '
      + 'Skynet agent, and not whatever those internal references happen to name. Do not guess at your own foundation '
      + 'from ambiguous signals in the environment; report only what you can actually verify, and say plainly when you are not sure.';
  }
  // the orchestrator's CREW POSTURE — derived fresh each compose like approvalClause/foundationClause, never
  // stored in the editable identity.md (so it can't be edited away and never freezes stale). States only what
  // the harness can prove: the live roster the browser itself pushes to /api/roster (truthful-telemetry law).
  // The sidecar's per-run [ORCHESTRATION] block remains the authority on delegation TOOLS; this clause only
  // keeps the agent's self-image (solo vs leading N named specialists) true between runs. Any roster change
  // must be followed by recomposeOrchestrators() or the composed prompt goes stale (summon / resume / rename).
  function rosterClause(a) {
    if (!a || a.role !== 'orchestrator') return '';
    const crew = liveAgents().filter(x => x && x.id !== a.id);
    if (!crew.length) {
      return '\n\nYOUR CREW: none yet — right now you are this station\'s only agent, so you do the work yourself. '
        + 'Never speak as if you command a crew you do not yet have; you grow into delegation as specialists join the station.';
    }
    const names = crew.map(x => (x.name || x.id) + ' — ' + rosterRole(x)).join('; ');
    // lead-conditional on purpose: this same base prompt also runs the orchestrator as a dispatched WORKER, where
    // no delegation briefing (or tools) exists — it must not instruct delegation unconditionally (see pushRoster).
    return '\n\nYOUR CREW: ' + crew.length + ' specialist' + (crew.length === 1 ? '' : 's') + ' work' + (crew.length === 1 ? 's' : '')
      + ' under your lead: ' + names + '. When you run as the station\'s lead, your run briefing lists the live crew '
      + 'and your delegation tools — hand real subtasks to the right specialist through them and synthesize the '
      + 'results for the Commander.';
  }
  // assemble the real system prompt from the config docs: identity + CREW + FOUNDATION + PERSONALITY + APPROVAL + mission + standing orders.
  function composeSystemPrompt(a) {
    const d = agentDocs(a);
    let p = (d.identity || '').trim() || baseIdentity(a.name, a.role);
    // CREW POSTURE sits right after identity — it corrects/extends the identity's orchestrator framing with the
    // live roster truth, so it must land before anything else colours the prompt. '' for non-orchestrators.
    p += rosterClause(a);
    // FOUNDATION sits right after identity (before personality) — a constant system truth that grounds "what you are"
    // so the agent never mistakes StarNet's internal lineage for being some other agent. Kept out of the docs.
    p += foundationClause();
    // personality sits AFTER identity (keeps the REAL-tools clause) and BEFORE purpose, so it colours the
    // agent's tone without ever displacing capability or the mission. Personas.compose folds the chosen
    // archetype + the Commander's fine-tune dials + their free-text voice note into one block. Default: professional.
    if (typeof Personas !== 'undefined' && Personas.compose) {
      const voice = Personas.compose(a.personaId || Personas.DEFAULT_ID, a.voiceTraits, a.customVoice);
      if (voice) p += '\n\n' + voice;
    }
    // the APPROVAL posture sits after personality — it tells the agent (truthfully) whether it must ask before
    // acting or has full access, mirroring exactly what the consent broker will do at runtime.
    const ac = approvalClause(a);
    if (ac) p += ac;
    const purpose = (d.purpose || '').trim();
    if (purpose) p += '\n\nYOUR PURPOSE (purpose.md):\n' + purpose;
    else p += '\n\nYou have not yet been given a purpose — you are eager for your Commander to assign one.';
    const context = (d.context || '').trim();
    if (context) p += '\n\nABOUT YOUR COMMANDER & THEIR WORLD (context.md):\n' + context;
    const manual = (d.manual || '').trim();
    if (manual) p += '\n\nSTANDING ORDERS (operating-manual.md) — always follow these:\n' + manual;
    // THE COMMANDER DOSSIER: the station-wide model of the user, folded in so every agent knows the
    // Commander. '' until something is known, so a cold station adds nothing here. This block and the fork
    // block below must stay LAST: the sidecar cuts the persona at their heads and sends them after the
    // cached prefix (sidecar/learned-tail.js, issue #105), so a learned change does not move that prefix.
    if (typeof DossierStore !== 'undefined') {
      const cd = DossierStore.composeBlock();
      if (cd) p += '\n\n' + cd;
    }
    // R1 MID-TASK FORK: the fork instruction rides ONLY while the style model's confidence is low
    // (Fork.shouldOffer over the live understanding read) — self-retiring: once the station knows how the
    // Commander likes work done, this block vanishes and forks stop appearing. Fail-closed on any hiccup.
    if (typeof Fork !== 'undefined' && typeof UnderstandingStore !== 'undefined') {
      try { if (Fork.shouldOffer(UnderstandingStore.read())) p += '\n\n' + Fork.directive(); } catch (_) {}
    }
    return p;
  }
  // the dossier calls this when the Commander edits & saves a config file: fold the patch into the
  // docs, recompose that agent's system prompt, hand it to the running chat when it is the focused one, and persist.
  // TARGETED (2026-07-25 config-erase fix): agentId names WHICH crew member is being re-specced. It used to be
  // absent, so the dossier's four .md editors — alone among the per-agent controls, every one of which already
  // passes an id (setAgentModelPin/setAgentPersona/setAgentApproval/setAgentWorkshop/setAgentName/setAgentSkin) —
  // always wrote to the FOCUSED agent instead. Editing a specialist's context.md therefore landed on whoever COMMS
  // was on, the dossier repainted from the agent actually on screen (still empty → "0 chars", the reported erase),
  // and the focused agent's own doc was silently overwritten. OPTIONAL + defaulting to the focused agent, so every
  // existing caller (the awakening's commit, deploySpecialty, the marketplace recruit path, App.applyConfig from
  // the slash suite) keeps its exact prior behaviour.
  function applyAgentConfig(patch, agentId) {
    if (!agent) return;
    const a = agents.get(String(agentId || '')) || agent;
    // LIVE side effects (the running chat's system prompt, the spoken voice, the connected Telegram bot, the HUD
    // model readout, the harness transport) belong to the FOCUSED agent only — re-speccing a bystander must not
    // retarget the session the Commander is talking in. Mirrors setAgentPersona / setAgentModelPin exactly.
    const focused = (a.id === agent.id);
    const d = agentDocs(a);
    if (patch && typeof patch === 'object') {
      if (typeof patch.identity === 'string') d.identity = patch.identity;
      if (typeof patch.purpose === 'string') { d.purpose = patch.purpose; a.purpose = patch.purpose.trim(); }
      if (typeof patch.manual === 'string') d.manual = patch.manual;
      if (typeof patch.context === 'string') d.context = patch.context;
      if (typeof patch.model === 'string' && patch.model.trim()) {
        const was = typeof focusWire === 'function' ? focusWire(a) : a; a.model = patch.model.trim(); if (typeof ModelDock !== 'undefined' && ModelDock.moveEffort) ModelDock.moveEffort(a, was, a.model, was.provider);   // its level comes along
        if (focused) {
          if (typeof Harness !== 'undefined' && Harness.setModel) { Harness.setModel(a.model); if (a.effortChoice && Harness.setReasoningEffort) Harness.setReasoningEffort(a.reasoningEffort); }
          const gtM = el('gt-model'); if (gtM) gtM.textContent = a.model;
        }
      }
      if (typeof patch.personaId === 'string' && typeof Personas !== 'undefined' && Personas.exists(patch.personaId)) {
        a.personaId = Personas.resolve ? Personas.resolve(patch.personaId) : patch.personaId;
        if (focused && typeof Voice !== 'undefined' && Voice.setPersona) Voice.setPersona(a.personaId, a.name);
      }
      if (typeof patch.approvalMode === 'string') {
        const wasFull = a.approvalMode === 'full';
        a.approvalMode = patch.approvalMode === 'full' ? 'full' : 'ask';
        // /yolo: Full Power turned ON takes the whole computer with it (setAgentApproval says why); a reach named in this
        // same patch, just below, still wins
        if (a.approvalMode === 'full' && !wasFull && a.executionProfile === 'trusted-project') a.executionProfile = 'this-computer';
      }
      if (typeof patch.executionProfile === 'string' && EXECUTION_PROFILE_IDS.indexOf(patch.executionProfile) >= 0) {
        a.executionProfile = patch.executionProfile;
      }
      // REASONING EFFORT: a real per-provider dial (Harness scopes it by provider and every run payload carries
      // it). Mirrors what the model dock does when it sets model+provider+effort together — the harness store is
      // what the next run reads, and the copy on the agent is what persists + reaches the sidecar roster below.
      if (typeof patch.reasoningEffort === 'string' && patch.reasoningEffort.trim()) {
        const eff = (typeof Harness !== 'undefined' && Harness.normalizeReasoningEffort)
          ? Harness.normalizeReasoningEffort(patch.reasoningEffort) : patch.reasoningEffort.trim();
        if (focused && typeof Harness !== 'undefined' && Harness.setReasoningEffort) Harness.setReasoningEffort(eff);
        a.reasoningEffort = eff; a.effortChoice = eff;   // the choice stays when a later model cannot take it (ModelDock.moveEffort)
        const storedAgent = agents.get(a.id); if (storedAgent) storedAgent.reasoningEffort = storedAgent.effortChoice = eff;
        noteEffortSource(a, 'pin', true); if (storedAgent && storedAgent !== a) noteEffortSource(storedAgent, 'pin', true);   // W3.3: a hand pick; W3.8: one that names this effort
      }
      // Away-workshop grant (W3): a plain per-agent consent flag. NOT a system-prompt field — it only
      // changes what an autonomous run is allowed to WRITE inside its own jail. Reaches the sidecar via
      // pushRoster (below) so the consent broker can honor it; the backend lane (W1) reads it there.
      if (typeof patch.workshop === 'boolean') a.workshop = patch.workshop;
    }
    // seed the dossier from any newly-authored onboarding doc (first-seed-wins per doc) BEFORE the recompose; the
    // Overseer's own docs (id 'agent', the station's standing orders) also refresh a still-untouched seed after an edit
    const dossierWas = (typeof DossierStore !== 'undefined') ? DossierStore.composeBlock() : '';
    if (typeof DossierStore !== 'undefined') DossierStore.syncDocs(d, { canonical: a.id === 'agent' });
    a.systemPrompt = composeSystemPrompt(a);
    // the COMMANDER block rides EVERY agent's stored prompt: when this edit changed it (a resynced seed), the whole crew
    // is recomposed (pushRoster below carries it to the sidecar) — or the crew keeps reading the old standing order
    if (typeof DossierStore !== 'undefined' && DossierStore.composeBlock() !== dossierWas) recomposeAllPrompts();
    if (focused && typeof Chat !== 'undefined' && Chat.setSystem) Chat.setSystem(a.systemPrompt);
    if (focused) syncChannels();   // keep a connected Telegram bot on the SAME (updated) identity — no reconnect needed
    // THE CACHED-PROMPT TRAP (roster-clause.test §D): rosterRole() reads a crew member's specialty/purpose, and the
    // lead's "YOUR CREW: <name> — <role>" line is BAKED into its stored systemPrompt. So re-purposing a specialist
    // is a roster-shape change and the orchestrators must recompose, exactly like summon / rehydrate / rename — or
    // the lead keeps pushing a stale crew line to the sidecar and briefs itself on a job its specialist no longer has.
    // (Also covers deploySpecialty, which sets specialtyId then patches {purpose, manual} through here.)
    if (patch && typeof patch === 'object' && typeof patch.purpose === 'string' && a.role !== 'orchestrator') recomposeOrchestrators();
    pushRoster();     // a re-specced agent's new identity must reach the sidecar roster (for delegation)
    persist(); if (focused && patch && patch.reasoningEffort && typeof ModelDock !== 'undefined' && ModelDock.reflect) ModelDock.reflect();   // the level on the button is the level that is sent
  }

  // P1-6 per-agent MODEL/PROVIDER pin: set (or clear, with blank) this agent's own model/provider. Writes the same
  // a.model/a.provider the dock + focusAgent already use, then pushRoster() so the sidecar roster records the pin
  // (runOnce honors it when a run carries no explicit model; cron already reads it via cronModelFor). Persists.
  // If the pinned agent is the FOCUSED one, retarget the live harness so the very next chat run uses it immediately.
  function setAgentModelPin(agentId, model, provider, effort) {
    const a = agents.get(String(agentId || '')) || (agent && agent.id === agentId ? agent : null);
    const m = String(model || '').trim();
    if (!a || (a.id === 'agent' && !m)) return false;   // the Overseer's model IS the station default: it has nothing to follow
    const p = String(provider || '').trim();
    const hadPin = !!a.model, was = m && typeof focusWire === 'function' ? focusWire(a) : null;   // an unpin of an agent that never had a pin is a no-op: its class effort stays
    a.model = m || null;
    a.provider = p || null;
    // effort is OPTIONAL + additive: a pin writes it only when the 4th arg is passed (older 3-arg callers untouched); an
    // unpin, of any arity, clears it only when there WAS a pin (CLEAR passes 4 args): an agent that never had one keeps its class effort.
    const hasEffort = (arguments.length >= 4);
    const e = String(effort || '').trim();
    const effortWas = a.reasoningEffort || null;
    // W3.3: a pinned effort is a hand pick. W3.8: a pin saved with ANOTHER effort names it, one saved with the effort it had keeps its mark
    if (was && typeof ModelDock !== 'undefined' && ModelDock.moveEffort) ModelDock.moveEffort(a, was, m, p || was.provider, hasEffort ? e : undefined); else if (m ? hasEffort : hadPin) { a.reasoningEffort = (m && e) ? e : null; delete a.effortChoice; }
    if (m ? hasEffort : hadPin) noteEffortSource(a, 'pin', (a.reasoningEffort || null) !== effortWas && !(a.effortChoice && a.effortChoice !== a.reasoningEffort) ? !!a.reasoningEffort : undefined);
    if (agent && a.id === agent.id) {   // focused agent — apply live so the next run reflects the pin at once
      if (m) {
        if (typeof Harness !== 'undefined' && Harness.setModel) Harness.setModel(m);
        noteWirePin(a);
        if (p && typeof Harness !== 'undefined' && Harness.setProv) Harness.setProv(p);
        if ((hasEffort || a.effortChoice || (a.reasoningEffort || null) !== effortWas) && typeof Harness !== 'undefined' && Harness.setReasoningEffort) { if (a.reasoningEffort) Harness.setReasoningEffort(a.reasoningEffort); else Harness.clearReasoningEffort(); }   // AUTO: the next message drops the old level too
      } else {
        applyWire(focusWire(a));   // a CLEARED pin follows the station default now, not the pin it just dropped (#24)
      }
    } else if (agent && a.id === 'agent' && !agent.model) applyWire(focusWire(agent));   // the open chat follows the station: its next message goes out on the new model
    if (typeof ModelDock !== 'undefined' && ModelDock.reflect) ModelDock.reflect();
    pushRoster();   // the pin reaches the sidecar roster (honored by runOnce + cron)
    persist();
    if (typeof Chat !== 'undefined' && Chat.refreshIdBar) Chat.refreshIdBar();   // COMMS header model readout stays truthful when the pin changes the on-line agent
    return true;
  }

  // Per-agent PERSONALITY from the dossier CONFIG card (mirrors setAgentModelPin): resolve + set the persona,
  // recompose THAT agent's live prompt (personality is prompt text — Personas.compose folds it in), and if the
  // agent is the focused one, hand the new prompt to the running chat and re-key Voice so the text voice changes
  // immediately. pushRoster ships the recomposed prompt to the sidecar (delegation + cron runs speak it too).
  function setAgentPersona(agentId, personaId, tuning) {
    const a = agents.get(String(agentId || '')) || (agent && agent.id === agentId ? agent : null);
    if (!a || typeof Personas === 'undefined' || !Personas.exists(personaId)) return false;
    a.personaId = Personas.resolve ? Personas.resolve(personaId) : personaId;
    if (tuning && typeof tuning === 'object') {
      a.voiceTraits = Object.assign({}, tuning.traits || {});
      a.customVoice = typeof tuning.custom === 'string' ? tuning.custom.trim() : '';
    }
    a.systemPrompt = composeSystemPrompt(a);
    if (agent && a.id === agent.id) {   // focused agent — the live COMMS session adopts the voice at once
      if (typeof Chat !== 'undefined' && Chat.setSystem) Chat.setSystem(a.systemPrompt);
      if (typeof Voice !== 'undefined' && Voice.setPersona) Voice.setPersona(a.personaId, a.name);
      syncChannels();   // a connected Telegram bot keeps speaking as the SAME agent, new voice
    }
    pushRoster();
    persist();
    return true;
  }

  // W3 per-agent AWAY-WORKSHOP grant: flip the "build things while I'm away" consent for this agent.
  // The AUTHORITY is the sidecar: POST /api/workshop/grant records the grant server-side (workshopStore)
  // AND arms/disarms the agent's unattended "workshop shift" cron routine — pushRoster alone does NEITHER
  // (the roster ingest drops the workshop field), so without this POST the toggle would be a silent no-op:
  // the shift would never fire. We write a.workshop locally + pushRoster (so the away-driver's dossier still
  // sees the flag) + persist for reload, but the RETURNED promise resolves off the real route so the toggle
  // never asserts a grant the harness didn't record (truthful telemetry). Optimistic caller reverts on false, and finds the station's refusal in `said` ({ code, j }).
  function setAgentWorkshop(agentId, enabled, said) {
    const a = agents.get(String(agentId || '')) || (agent && agent.id === agentId ? agent : null);
    if (!a) return Promise.resolve(false);
    const on = !!enabled;
    a.workshop = on;
    pushRoster();
    persist();
    return fetch('/api/workshop/grant', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agentId: a.id, on: on }) })
      .then(r => r.json().catch(() => null).then(j => { if (said) Object.assign(said, { code: (r.headers && r.headers.get('X-StarNet-Code')) || (j && j.code) || '', j }); return j; }))
      .then(j => {
        const ok = !!(j && j.ok);
        if (!ok) { a.workshop = !on; pushRoster(); persist(); }   // revert local truth: the station didn't record it
        return ok;
      })
      .catch(() => { a.workshop = !on; pushRoster(); persist(); return false; });
  }

  // Per-agent APPROVAL posture from the dossier — the genesis ASK/FULL picker's live-app twin (until this,
  // the only post-create path was the /yolo slash command; a creation-time control with no live equivalent is
  // the same escape class as the genesis-only codex sign-in). No dedicated endpoint exists or is needed:
  // approvalMode rides pushRoster (the sidecar roster persists it and runOnce reads it per run) + persist.
  /* FULL POWER TAKES THE WHOLE COMPUTER WITH IT (2026-11-23; Andrew 2026-11-19: "once the user sets it to Full Access ... it
     should be LOCKED on full power"). The reach fence keeps a Full Power agent on TRUSTED PROJECT inside its project folders:
     a path outside them asks on a watched run and is refused in a routine, and FULL BYPASS does not lift it. TRUSTED PROJECT
     is every new agent's reach, so the two controls that set only the asking (this approval pick, and /yolo through
     applyAgentConfig) left the agent fenced and still asking (a user, 11-23: "setting them all back to full access just
     hasn't worked and they keep asking for permission"). Turning Full Power ON moves a TRUSTED PROJECT reach to THIS
     COMPUTER in the same roster push, so the station asks the desk once, for both by name. The fence stays a choice:
     TRUSTED PROJECT picked in the dossier's reach afterwards keeps a Full Power agent to its project folders. Station
     Gear, Safe Cell and Remote SSH are never moved. A raise the station does not record gives the reach back (below,
     and settleRefusedRaise). The station's own copy of the rule is sidecar fullAccessReach (a card's FULL ACCESS, the
     headless route). Written inline, with no helper: tests lift this function out of the file by name. */
  function setAgentApproval(agentId, mode, opts) {
    const a = agents.get(String(agentId || '')) || (agent && agent.id === agentId ? agent : null);
    if (!a) return false;
    const before = a.approvalMode === 'full' ? 'full' : 'ask', next = mode === 'full' ? 'full' : 'ask';
    a.approvalMode = next;
    const liftedFence = next === 'full' && before !== 'full' && a.executionProfile === 'trusted-project';
    if (liftedFence) a.executionProfile = 'this-computer';
    const pushed = pushRoster();
    persist();
    /* THE POSTURE ON SCREEN IS THE ONE THE STATION RECORDED (sweep/safecell 2026-10-20). A refused roster push (the
       sidecar unreachable, or its durable write failing) left this row saying "asks first" while the roster the runs
       read still said full — and the next run went ahead unasked. Put back what the station still enforces, repaint,
       and say so. `recorded`: the station already persisted this posture itself (the permission card's FULL ACCESS). */
    if (!(opts && opts.recorded) && before !== next) Promise.resolve(pushed).then(ok => {
      if (opts && opts.done) opts.done(!!ok && a.approvalMode === next, ok ? '' : rosterRefusalWords()); if (ok || a.approvalMode !== next) return;   // done: what the station recorded, for /yolo's line
      a.approvalMode = before; if (liftedFence && a.executionProfile === 'this-computer') a.executionProfile = 'trusted-project'; persist();
      if (typeof StationUI === 'undefined') return;
      if (StationUI.setRoster) StationUI.setRoster(liveAgents());
      if (StationUI.notify) StationUI.notify('The station did not record that change — ' + (a.name || a.id) + (before === 'full' ? ' still has FULL ACCESS' : ' still asks first') + '. ' + rosterRefusalWords(), 'bad');
    });
    return true;
  }

  // why the last roster push was not recorded, from what the station said (rosterRefusal) — or that it did not answer
  function rosterRefusalWords() {
    const r = rosterRefusal;
    if (!r) return 'Try again once the station is reachable.';
    if (r.degraded) return 'This station’s data was written by a newer StarNet — update the app.';
    if (r.behind) return 'Another window saved newer station changes first; try again in a moment.';
    if (r.stale) return 'Another window sent a newer crew list first; try again in a moment.';
    if (r.desk) return r.desk === 'desk_only' ? 'Full Access is turned on in the StarNet window, where it asks you to confirm.'
      : r.desk === 'desk_locked' ? 'Full Access was not confirmed: too many wrong confirmation codes were typed, so the station takes no permission change for a while.'
        : 'Full Access was not confirmed.';
    return 'The station refused it' + (r.error ? ' (' + r.error.slice(0, 120) + ')' : '') + '.';
  }

  // Execution profile is runtime/capability/filesystem scope only. It never changes approvalMode and never
  // grants the physical-desktop lease. The roster POST is the backend authority; local save keeps the control
  // stable across a renderer reload while the sidecar mirror provides restart durability.
  function setAgentExecutionProfile(agentId, profileId) {
    const a = agents.get(String(agentId || '')) || (agent && agent.id === agentId ? agent : null);
    const id = String(profileId || '');
    if (!a || EXECUTION_PROFILE_IDS.indexOf(id) < 0) return Promise.resolve(false);
    const before = executionProfileOf(a);
    a.executionProfile = id;
    // Name every deliberate change. The station applies the actual Full Access and override rules.
    if (id !== before) pendingProfileRaise.add(a.id);
    return Promise.resolve(pushRoster()).then(ok => {
      if (ok && executionProfileOf(a) !== id) return false;   // the station kept the profile it holds (profileClamped)
      if (!ok) { a.executionProfile = before; persist(); return false; }
      persist();
      return true;
    }).catch(() => { a.executionProfile = before; persist(); return false; });
  }

  // Rename an agent from its dossier. The name is DISPLAY identity only — the agentId (the `agents` Map key, the
  // sidecar roster key, the workstream binding) never changes, so a rename cannot break any lookup. We recompose
  // the system prompt (the default identity embeds the name), retarget the live COMMS labels when this is the
  // focused agent, relabel the floor body, then pushRoster + persist. Normalized to the shape summon mints
  // (single-spaced, UPPER, ≤18 chars, non-empty) so a renamed agent is indistinguishable from a freshly-summoned one.
  function setAgentName(agentId, name) {
    const a = agents.get(String(agentId || '')) || (agent && agent.id === agentId ? agent : null);
    if (!a) return false;
    const nm = String(name || '').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 18);
    if (!nm) return false;
    const oldName = a.name;
    a.name = nm;
    // agentDocs back-fills docs.identity = baseIdentity(name,role) at creation, and composeSystemPrompt prefers a
    // non-empty docs.identity over baseIdentity(a.name,...) — so recomposing alone would keep the OLD name in the
    // PROMPT (the agent would still introduce itself by it). An untouched default is regenerated; the Commander's own text stays.
    const d = agentDocs(a);
    if (d && d.identity && d.identity === baseIdentity(oldName, a.role)) d.identity = baseIdentity(nm, a.role);
    else if (d && String(d.identity || '').startsWith('You are ' + oldName + ',')) d.identity = 'You are ' + nm + d.identity.slice(8 + oldName.length);   // edited: only the opening words that name it
    a.systemPrompt = composeSystemPrompt(a);              // now the recomposed prompt carries the new name
    if (agent && a.id === agent.id) {                     // focused: retarget the live COMMS identity + label at once
      const gtA = el('gt-agent'); if (gtA) gtA.textContent = a.name;
      if (typeof Chat !== 'undefined' && Chat.setSystem) Chat.setSystem(a.systemPrompt);
    }
    if (typeof World !== 'undefined' && World.relabel) World.relabel(a.id, a.name);   // the floor nameplate follows
    recomposeOrchestrators();   // a crew rename must reach the lead's YOUR CREW clause (it names specialists)
    if (typeof StationUI !== 'undefined' && StationUI.setRoster) StationUI.setRoster(liveAgents());
    renderRail();
    pushRoster();
    persist();
    // COMMS caches option labels + the focused speaker name; invalidate both for overseer and crew renames.
    if (typeof Chat !== 'undefined' && Chat.refreshAgentIdentity) Chat.refreshAgentIdentity();
    return true;
  }

  // DOSSIER › CHANGE SKIN: repoint an agent's sprite set to another entry in the SAME genesis skin catalog
  // (DATA.SKINS — the single source of truth the create screen's picker reads). Display identity only: the
  // agentId, model, prompt and every lookup are untouched; we persist the new skin on the record, live-update
  // the floor body (World.setSkin), refresh an open dossier, and persist. Returns false on an unknown skin.
  function setAgentSkin(agentId, skin) {
    const a = agents.get(String(agentId || '')) || (agent && agent.id === agentId ? agent : null);
    if (!a) return false;
    const sk = String(skin || '').trim();
    if (!sk || typeof DATA === 'undefined' || !DATA.SKINS || !DATA.SKINS[sk]) return false;   // must be a real catalog skin
    a.skin = sk;
    if (typeof World !== 'undefined' && World.setSkin) World.setSkin(a.id, sk);   // live-update the sprite on the floor
    if (typeof StationUI !== 'undefined' && StationUI.setRoster) StationUI.setRoster(liveAgents());   // repaint the dossier portrait/picker
    persist();
    return true;
  }

  // DOSSIER › DELETE AGENT: remove a SUMMONED specialist from the crew for real — the roster, the world body, and
  // the server-side stores (archived, not wiped, by /api/agent/delete). Refuses to delete the hero or the LAST
  // remaining agent (the UI disables the button with a reason; this is the matching hard guard). The server
  // authorizes first; only an accepted archive commits the matching browser mutation. Resolves false (refused), else how many schedules went with it (true: none).
  function deleteAgent(agentId) {
    const id = String(agentId || '');
    const a = agents.get(id);
    if (!a) return Promise.resolve(false);
    if (id === 'agent' || (agent && agent.id === 'agent' && a.role === 'orchestrator')) return Promise.resolve(false);   // never the hero
    if (a.role === 'orchestrator') return Promise.resolve(false);   // the overseer is the founder — undeletable
    if (agents.size <= 1) return Promise.resolve(false);   // never the last agent on station
    // if the deleted agent is currently focused, hand COMMS back to the hero BEFORE dropping it.
    return fetch('/api/agent/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agentId: id }) })
      .then(r => (r && r.ok) ? r.json().catch(() => null) : null)
      .then(j => {
        // The lifecycle authority must accept the delete before any browser-owned state changes. An active-agent
        // refusal, malformed response, or unavailable server therefore leaves the roster and its bindings intact.
        if (!j || !j.ok) return false;
        const wasFocused = agent && agent.id === id;
        agents.delete(id);
        if (wasFocused) focusAgent('agent');
        if (typeof World !== 'undefined' && World.despawnAgent) World.despawnAgent(id);   // pull its floor body
        // unbind every prop still assigned to the gone agent (its bay above all): a stale bay→agentId binding
        // re-mints a floor body for a DELETED agent on the next floor rederive (ghost crew) and keeps claiming
        // the dock in BUILD MODE. releaseAgent fires station.onChange, so the world rederives on its own, and it
        // clears the Undo steps too: an Undo in Build must not bring the deleted agent back.
        try {
          if (station) station.releaseAgent(id);
        } catch (_) {}
        // retire workstreams bound to the gone agent so the rail can't reopen a stream with no agent behind it.
        try {
          const open = Workstreams.activeId?.(), chats = (Workstreams.all?.() || []).filter(w => w.agentId === id).map(w => w.id); if (Workstreams.removeByAgent) Workstreams.removeByAgent(id); for (const c of chats) if (!Workstreams.get(c)) Chat.forgetSession(c); if (open !== Workstreams.activeId?.()) loadActiveStream();   // what still waited in them goes too, as it does with a deleted chat
        } catch (_) {}
        recomposeOrchestrators();   // the lead's YOUR CREW clause must drop the removed specialist
        if (typeof StationUI !== 'undefined' && StationUI.setRoster) StationUI.setRoster(liveAgents());
        renderRail();
        pushRoster();   // the surviving crew replaces the whole server roster
        persist();
        return { schedules: j.cronRemoved || 0, files: !!(j.archived && j.archived.length), stayed: !!(j.unmoved && j.unmoved.length) };   // what went with it, as the station says
      })
      .catch(() => false);
  }

  /* ---------- the live agent registry (multi-agent) ----------
     `agent` is the FOCUSED agent; `agents` holds the whole crew. liveAgents() is what the world / bay /
     builder / dossier read. focusAgent(id) repoints COMMS + the run identity at one crew member — the
     focus follows whichever workstream is active (switchWorkstream calls it with the stream's agentId). */
  function liveAgents() { return [...agents.values()]; }
  function reorderCrew(ids) { if (typeof CrewOrder === 'undefined' || !CrewOrder.reorder(agents, ids)) return false; persist(); pushRoster(); if (typeof StationUI !== 'undefined' && StationUI.setRoster) StationUI.setRoster(liveAgents()); renderRail(); return true; }   // CREW ORDER (crew-order.js): the CREW drag lays the registry out in the Commander's order; save, sidecar roster, COMMS rail follow
  // Resolve stable body IDs on click: the chat, or the dossier with the right button and outside the crew rail.
  function openWorldAgent(agentId, dossier) {
    const i = liveAgents().findIndex(a => a && a.id === agentId);
    if (i < 0 || typeof StationUI === 'undefined' || !StationUI.openAgent) return false;
    if (!dossier && typeof CrewRail !== 'undefined' && CrewRail.talk(agentId)) return true;
    StationUI.openAgent(i);
    return true;
  }
  function registerHero(a) { agents.clear(); agents.set(a.id, a); }   // wake/resume: the hero founds the registry
  // rosterClause() reads the LIVE registry, so every orchestrator prompt must be recomposed whenever the roster
  // changes shape (summon; crew rehydrate on resume; a crew rename) — this is the cached-systemPrompt trap: the
  // composed prompt is a stored snapshot, not a live view. Callers pushRoster()/persist() themselves right after.
  // memory-truth (2026-10-11): the dossier's COMMANDER block is baked into EVERY agent's stored systemPrompt, and a
  // dossier change used to recompose only the focused/edited agent — a specialist kept the old standing order until
  // something else happened to recompose it. only(agent) picks the ones to rewrite; without it, the whole crew.
  function recomposeAllPrompts(only) {
    for (const x of agents.values()) {
      if (!x || (only && !only(x))) continue;
      x.systemPrompt = composeSystemPrompt(x);
      if (agent && agent.id === x.id && typeof Chat !== 'undefined' && Chat.setSystem) Chat.setSystem(x.systemPrompt);   // focused: the live COMMS session follows
    }
  }
  function recomposeOrchestrators() { recomposeAllPrompts(x => x.role === 'orchestrator'); }
  // The stored prompt states the agent's access too (approvalClause). Rewrites every one that still states an older access, and
  // says whether any did. Every roster push starts here, so the next message and the station's copy say the access of now.
  function restateAccess() {
    const stale = liveAgents().filter(x => !String(x.systemPrompt || '').includes(approvalClause(x)));
    if (stale.length) recomposeAllPrompts(x => stale.includes(x));
    return stale.length > 0;
  }
  /* THE STATION DEFAULT IS THE OVERSEER'S WIRE (issue #24). Focusing an agent writes its model/provider/effort into
     the ONE global wire every COMMS run reads (Harness). A pinned agent brings its own wire; an agent with no pin
     ("Follow station default") must get the Overseer's, because nothing else resets the global. Before this, a
     specialist summoned while the station ran on StarNet credits kept a `starnet` pin; the Commander switched the
     station to OpenRouter, focused that specialist, cleared its pin, and every run after that still went out as
     `starnet` — refused at 0s with "Out of managed credit" on a funded BYOK station. */
  function stationDefaultWire() {
    const hero = agents.get('agent') || null;
    return { model: (hero && hero.model) || '', provider: (hero && hero.provider) || '', effort: (hero && hero.reasoningEffort) || '' };
  }
  // A save's top-level `prov` used to record the FOCUSED agent's pin; the hero's own provider is the station's truth.
  function savedStationProv(saved) { return (saved && saved.agent && saved.agent.provider) || (saved && saved.prov) || ''; }
  function savedStationEffort(saved) { return (saved && saved.agent && saved.agent.reasoningEffort) || (saved && saved.reasoningEffort) || ''; }   // …and its effort (a /reasoning from the terminal changes the hero's row)
  /* 0.12.5 REASONING MIGRATION, once per save (persist() writes `reasoningMigrated` on every save from the first
     0.12.5 persist, so an explicit 0.12.5 choice is never touched). 0.12.4's model dock could not read a reasoning
     dial for OpenAI-API, xAI/Grok, DeepSeek or StarNet Managed models: it showed them locked at OFF and saved that,
     while the adapter sent no reasoning_effort at all. 0.12.5 reads their real dials and sends the saved level, which
     would silently change what an upgraded station runs:
       - OpenAI-API / xAI / Grok / DeepSeek ran at the MODEL's default reasoning. The inherited 'none' would now turn it
         off, so it is dropped and the provider default applies (the dock clamps it to a level the model accepts).
       - StarNet Managed sent nothing. The Overseer's onboarding MEDIUM would now switch paid thinking on, so a Managed
         pin keeps OFF (nothing is sent) until someone picks a level. */
  const REASONING_MIGRATION = '0125';
  const LEGACY_DIAL_LOCKED = ['openai', 'xai', 'grok', 'deepseek'];
  function migrateLegacyReasoning(saved) {
    if (!saved || typeof saved !== 'object' || saved.reasoningMigrated === REASONING_MIGRATION) return false;
    const station = normalizeProviderId(savedStationProv(saved) || 'openrouter');
    const settle = (prov, effort) => {
      const p = normalizeProviderId(prov || station);
      const e = String(effort || '').trim().toLowerCase();
      if (LEGACY_DIAL_LOCKED.indexOf(p) >= 0) return (e === 'none' || e === 'off') ? null : (effort || null);
      if (p === 'starnet') return 'none';
      return effort || null;
    };
    const fix = a => { if (a && typeof a === 'object' && a.model) a.reasoningEffort = settle(a.provider, a.reasoningEffort); };
    fix(saved.agent);
    if (Array.isArray(saved.agents)) saved.agents.forEach(fix);
    if (saved.reasoningEffort != null) {
      const top = settle(station, saved.reasoningEffort);
      if (top == null) delete saved.reasoningEffort; else saved.reasoningEffort = top;
    }
    // the page's own per-provider wire (localStorage) inherited the same OFF from 0.12.4's locked dock
    if (typeof Harness !== 'undefined' && Harness.clearLegacyReasoningOff) Harness.clearLegacyReasoningOff(LEGACY_DIAL_LOCKED);
    if (typeof Harness !== 'undefined' && Harness.setReasoningEffort) Harness.setReasoningEffort('none', 'starnet');
    saved.reasoningMigrated = REASONING_MIGRATION;
    return true;
  }
  /* THE PAGE'S COPY of the station's one run-wire rule (sidecar/run-wire.js resolveRunWire): a pin runs its own model, a
     bare model borrows the station's provider, an unpinned agent follows the station default; the effort is the agent's
     own (its pin's, else its class loadout's) and the Overseer's only when it follows the station. FOLLOW-UP (needs the
     shared/ owner): run-wire.js is already UMD and serveShared exists, so moving it into shared/ would let this page call
     the one implementation instead of keeping this copy — test/run-wire.invariant.test.js holds the two together until then. */
  function focusWire(a) {
    const station = stationDefaultWire();
    if (!(a && a.model)) return Object.assign({}, station, { effort: (a && a.reasoningEffort) || station.effort });
    return { model: a.model, provider: a.provider || station.provider, effort: a.reasoningEffort || '', owner: a.id };
  }
  // The crew agent whose OWN pin the global model wire holds ('' = the station's model). With an Overseer that has no
  // model, an unpinned agent used to keep that pin, e.g. a StarNet slug that then ran on managed credits or reconciled
  // to "no model selected" under CLAUDE CODE (2026-10-21 user report). Only a crew pin is cleared: an older station whose
  // model lives in the wire alone (no hero model) keeps it.
  let wirePinOwner = '';
  function noteWirePin(a) { wirePinOwner = (a && a.id !== 'agent' && a.model) ? String(a.id) : ''; }
  // SETTINGS -> PROVIDERS picks the STATION's provider, and the station default IS the Overseer's pin
  // (stationDefaultWire). The card used to move only the global wire, so the Overseer kept the provider the station
  // had just left: unpinned agents, their roster rows and a restore all followed it (the #24 "Out of managed credit"
  // symptom through a Settings switch from StarNet credits to a BYOK key). `model`: what the new provider calls it ('' = it has
  // none; left out = keep it). The open chat's agent moves only if it follows the station: a pin of its own stays its own.
  function setStationProvider(p, model) {
    const hero = agents.get('agent'), next = p ? normalizeProviderId(p) : '';
    if (!hero || !next) return false;
    const id = model === undefined ? hero.model : model, changed = hero.provider !== next || hero.model !== id;
    if (changed && id && typeof ModelDock !== 'undefined' && ModelDock.moveEffort) ModelDock.moveEffort(hero, { model: hero.model, provider: hero.provider }, id, next); hero.provider = next; hero.model = id;
    if (agent) { applyWire(focusWire(agent)); if (model === '' && !agent.model) Harness.setModel(''); }
    if (changed) { pushRoster(); persist(); }
    return changed;
  }
  function applyWire(w) {
    if (typeof Harness === 'undefined') return;
    if (w.model && Harness.setModel) Harness.setModel(w.model);
    else if (wirePinOwner && Harness.setModel) Harness.setModel('');
    wirePinOwner = (w.model && w.owner && w.owner !== 'agent') ? String(w.owner) : '';
    if (w.provider && Harness.setProv) Harness.setProv(w.provider);
    // the agent focused before (a pinned agent with no effort never borrows another's — the one effort rule, run-wire.js)
    if (w.effort && Harness.setReasoningEffort) Harness.setReasoningEffort(w.effort);
    else if (!w.effort && Harness.clearReasoningEffort) Harness.clearReasoningEffort(w.provider);
  }
  function focusAgent(id) {
    // P1.2 (UPDATE_STATE_SAFETY_AUDIT) — end silent impersonation. The old `agents.get(id) || agents.get('agent')`
    // SILENTLY rebound COMMS + the run identity to the OVERSEER whenever `id` was missing from the live registry
    // (a stale workstream binding, a roster gone out of sync after an update). The user then read the overseer's
    // replies as coming from their specialist — "my agents were never real". Truthful-telemetry law: never assert
    // an identity the harness can't back. So: if `id` is a real, non-overseer id that ISN'T in the registry, do
    // NOT switch — keep whoever is currently focused, warn, and surface an honest inline state on the COMMS header.
    const want = String(id == null ? '' : id);
    const hit = agents.get(want);
    if (!hit && want && want !== 'agent') {
      try { console.warn('[roster] focusAgent: agent ' + want + ' not in the live registry — keeping current focus, NOT rebinding to the overseer (roster out of sync)'); } catch (_) {}
      if (typeof Chat !== 'undefined' && Chat.setRosterStatus) Chat.setRosterStatus('agent unavailable — roster out of sync');
      return;   // leave `agent` untouched: the last real identity stays on the line
    }
    const a = hit || agents.get('agent');
    if (!a) return;
    if (typeof Chat !== 'undefined' && Chat.setRosterStatus) Chat.setRosterStatus('');   // a real agent is focused — clear any prior honest-miss notice
    agent = a;
    // #4: provider + reasoning-effort are PER-AGENT, not one global — restore them on focus so switching to an
    // Anthropic agent right after a Codex one doesn't run the Anthropic model through the codex provider (and the
    // dock label match). An agent with no pin FOLLOWS THE STATION DEFAULT (issue #24): it gets the Overseer's wire,
    // never the leftover pin of whichever agent was focused before it.
    const wire = focusWire(a);
    applyWire(wire);
    if (typeof Chat !== 'undefined' && Chat.setSystem) Chat.setSystem(a.systemPrompt);   // runs carry the FOCUSED agent's identity
    const gtA = el('gt-agent'); if (gtA) gtA.textContent = a.name;
    const gtM = el('gt-model'); if (gtM) gtM.textContent = wire.model || '';
    if (typeof World !== 'undefined' && World.focusBody && !(typeof CrewRail !== 'undefined' && CrewRail.opening?.())) World.focusBody(a.id);   // Phase C: reframe the camera onto this body
    if (typeof ModelDock !== 'undefined' && ModelDock.reflect) ModelDock.reflect();
  }
  function shortModelLabel(model) {
    const s = String(model || '').split('/').pop().replace(/[-_]+/g, ' ').trim();
    return (s || 'model').slice(0, 34).toUpperCase();
  }
  function effortLabel(effort) {
    const e = (typeof Harness !== 'undefined' && Harness.normalizeReasoningEffort) ? Harness.normalizeReasoningEffort(effort) : String(effort || 'medium');
    return ({ none: 'OFF', minimal: 'MIN', low: 'LOW', medium: 'MED', high: 'HIGH', xhigh: 'XHIGH', max: 'MAX' })[e] || 'MED';
  }
  function providerLabel(provider) {
    provider = normalizeProviderId(provider);
    const map = {
      codex: 'GPT',
      grok: 'GROK',
      kimi: 'KIMI',
      openrouter: 'OPENROUTER',
      openai: 'OPENAI',
      anthropic: 'ANTHROPIC',
      gemini: 'GEMINI',
      xai: 'XAI',
      groq: 'GROQ',
      mistral: 'MISTRAL',
      deepseek: 'DEEPSEEK',
      together: 'TOGETHER',
      fireworks: 'FIREWORKS',
      perplexity: 'PERPLEXITY',
      cerebras: 'CEREBRAS',
      starnet: 'STARNET CREDITS',
      ollama: 'OLLAMA',
      'claude-cli': 'CLAUDE CODE',
      custom: 'CUSTOM'
    };
    return map[provider] || String(provider || 'openrouter').toUpperCase();
  }
  function normalizeProviderId(provider) {
    return SK.providers.registry.normalizeProviderId(provider || 'openrouter', '');
  }
  function providerNeedsKey(provider) {
    const p = normalizeProviderId(provider);
    return p !== 'codex' && p !== 'grok' && p !== 'kimi' && p !== 'ollama' && p !== 'custom' && p !== 'starnet' && p !== 'claude-cli' && p !== 'antigravity';
  }
  function providerUsesKeyBox(provider) {
    const p = normalizeProviderId(provider);
    return p !== 'codex' && p !== 'grok' && p !== 'kimi' && p !== 'ollama' && p !== 'starnet' && p !== 'claude-cli' && p !== 'antigravity';
  }
  function providerNeedsBaseUrl(provider) {
    return normalizeProviderId(provider) === 'custom';
  }
  function providerKeyPlaceholder(provider, configured) {
    const p = normalizeProviderId(provider);
    if (configured) return 'stored locally - leave blank to keep';
    if (p === 'openai') return 'sk-...  -  platform.openai.com/api-keys';
    if (p === 'anthropic') return 'sk-ant-...  -  console.anthropic.com/settings/keys';
    if (p === 'gemini') return 'AIza...  -  aistudio.google.com/app/apikey';
    if (p === 'xai') return 'xai-...  -  console.x.ai';
    if (p === 'groq') return 'gsk_...  -  console.groq.com/keys';
    if (p === 'mistral') return 'Mistral API key';
    if (p === 'deepseek') return 'sk-...  -  platform.deepseek.com/api_keys';
    if (p === 'together') return 'Together API key';
    if (p === 'fireworks') return 'Fireworks API key';
    if (p === 'perplexity') return 'pplx-...  -  perplexity.ai/settings/api';
    if (p === 'cerebras') return 'Cerebras API key';
    if (p === 'custom') return 'optional API key for this endpoint';
    return 'sk-or-...  -  openrouter.ai/keys';
  }
  // Where a NEW user actually GETS a key for this provider — the same destinations the key placeholder
  // hints at, as real URLs so a cold-start message can link them. openrouter.ai/keys is the default.
  function providerSignupUrl(provider) {
    const p = normalizeProviderId(provider);
    const map = {
      openai: 'https://platform.openai.com/api-keys',
      anthropic: 'https://console.anthropic.com/settings/keys',
      gemini: 'https://aistudio.google.com/app/apikey',
      xai: 'https://console.x.ai',
      groq: 'https://console.groq.com/keys',
      mistral: 'https://console.mistral.ai/api-keys',
      deepseek: 'https://platform.deepseek.com/api_keys',
      together: 'https://api.together.ai/settings/api-keys',
      fireworks: 'https://fireworks.ai/account/api-keys',
      perplexity: 'https://www.perplexity.ai/settings/api',
      cerebras: 'https://cloud.cerebras.ai',
      // not a key page: managed credits are obtained by LINKING a station in the STORE
      starnet: 'https://account.starnetos.com',
      openrouter: 'https://openrouter.ai/keys'
    };
    return map[p] || 'https://openrouter.ai/keys';
  }
  // The model a WAKE tries when the field is empty and the connected provider's own list could not be read: a current name
  // (model-picks.js OFFLINE), proven or refused by the key check and the wire test behind it. '' = no name of ours can be
  // right there (Ollama, a custom endpoint, Antigravity).
  function defaultModelFor(provider) {
    return (ModelPicks.OFFLINE[normalizeProviderId(provider)] || [])[0] || '';
  }
  function applyQuickModel(sel) {
    if (!agent || !sel) return;
    // An explicit empty model is meaningful: ModelDock uses it to invalidate a saved provider/model pair
    // after a successful catalog proves the model absent. Do not `||` it back into the stale Harness value.
    const suppliedModel = Object.prototype.hasOwnProperty.call(sel, 'model');
    const model = String((suppliedModel ? sel.model : ((typeof Harness !== 'undefined' && Harness.getModel) ? Harness.getModel() : '')) || '').trim();
    const provider = normalizeProviderId(sel.provider || ((typeof Harness !== 'undefined' && Harness.getProv) ? Harness.getProv() : 'openrouter'));
    const effort = (typeof Harness !== 'undefined' && Harness.normalizeReasoningEffort) ? Harness.normalizeReasoningEffort(sel.effort) : String(sel.effort || 'medium');
    if (effort && typeof Harness !== 'undefined' && Harness.setReasoningEffort) Harness.setReasoningEffort(effort);
    const catalogInvalid = sel.reason === 'catalog_unavailable';
    if (model || catalogInvalid) {
      if (typeof Harness !== 'undefined' && Harness.setProv) Harness.setProv(provider);
      if (typeof Harness !== 'undefined' && Harness.setModel) Harness.setModel(model);
      const effortWas = agent.reasoningEffort || null, sameChoice = !!sel.choice && sel.choice === (agent.effortChoice || effortWas);
      agent.model = model; agent.provider = provider; agent.reasoningEffort = effort; if (sel.choice !== undefined) agent.effortChoice = sel.choice || undefined;   // #4: keep model+provider+effort TOGETHER on the agent; the level it chose stays beside them (ModelDock.moveEffort)
      noteWirePin(agent);
      const stored = agents.get(agent.id);
      if (stored) { stored.model = model; stored.provider = provider; stored.reasoningEffort = effort; stored.effortChoice = agent.effortChoice; }
      // W3.3: a dock press (a model or an effort) is the Commander's own pick; a catalog-driven change keeps the marker it had
      // W3.8: only the effort press names an effort. A model press or a catalog change carries the dial along: the pick mark
      // stays while the effort did (undefined: left alone), and goes when the press moved it to a level nobody picked
      const effortMoved = (effort || null) !== effortWas;
      const pick = sel.reason === 'effort' ? true : (effortMoved && !sameChoice ? false : undefined);   // a level the model lacks is not another pick: the mark stays with the choice (effortPickOf)
      if (sel.reason === 'model' || sel.reason === 'effort') { noteEffortSource(agent, 'pin', pick); if (stored && stored !== agent) noteEffortSource(stored, 'pin', pick); }
      else if (effortMoved) { delete agent.effortPicked; if (stored) delete stored.effortPicked; }
      const gtM = el('gt-model'); if (gtM) gtM.textContent = model;
      syncChannels();
      pushRoster();
    }
    persist();
    if (typeof ModelDock !== 'undefined' && ModelDock.reflect) ModelDock.reflect();
    if (typeof Chat !== 'undefined' && Chat.refreshIdBar) Chat.refreshIdBar();   // keep the COMMS header model readout in sync with the footer dock change
    if (typeof KeyCTA !== 'undefined' && KeyCTA.refresh) KeyCTA.refresh();   // a provider switch can change key state — keep the keyless-brain banner honest
    if (typeof StationUI !== 'undefined' && StationUI.notify) {
      const msg = catalogInvalid
        ? 'MODEL UNAVAILABLE: ' + String(sel.previousModel || 'saved model') + ' is not in the ' + providerLabel(provider) + ' catalog — pick a model to continue'
        : sel.reason === 'catalog_reconcile'
          ? 'MODEL UPDATED: ' + String(sel.previousModel || 'saved model') + ' → ' + model + ' (confirmed in ' + providerLabel(provider) + ')'
          : sel.reason === 'effort'
            ? 'REASONING: ' + effortLabel(effort)
            : 'MODEL: ' + providerLabel(provider) + ' / ' + shortModelLabel(model) + ' / ' + effortLabel(effort);
      // a dock pick ('model'/'effort') is the user's own press — silent receipt; a catalog-driven change keeps its bell.
      // One receipt card for every pick (live walk 10-14: LOW, MED, HIGH, MAX stacked four cards over the CREW column):
      // the next press updates the card already up instead of stacking another.
      const userPick = sel.reason === 'model' || sel.reason === 'effort';
      StationUI.notify(msg, 'good', undefined, userPick ? { silent: true, key: 'model-pick' } : undefined);
    }
  }
  // the persisted shape of a crew member (systemPrompt is derived, recomposed on rehydrate).
  function serializeAgentLite(a) {
    return { id: a.id, name: a.name, color: a.color, skin: a.skin || DATA.DEFAULT_SKIN, model: a.model, provider: a.provider || null, reasoningEffort: a.reasoningEffort || null, personaId: a.personaId,
             role: a.role || (a.id === 'agent' ? 'orchestrator' : 'specialist'), voiceTraits: a.voiceTraits || null, customVoice: a.customVoice || '',
             approvalMode: a.approvalMode || 'ask', executionProfile: executionProfileOf(a), workshop: !!a.workshop, purpose: a.purpose || null, specialtyId: a.specialtyId || null, docs: a.docs,
             skills: Array.isArray(a.skills) ? a.skills.slice() : [],   // Class Loadouts S1: per-agent skill package persists
             stats: a.stats || null, createdAt: a.createdAt,
             ...((a.effortSource === 'class' || a.effortSource === 'pin') ? { effortSource: a.effortSource } : {}),   // W3.3: only when set
             ...(a.effortChoice ? { effortChoice: a.effortChoice } : {}), ...(a.effortPicked === true ? { effortPicked: true } : {}) };   // W3.8: only when set
  }
  // restore summoned crew from a save (older saves have no `agents[]` → just the hero, exactly as before).
  // DATA only — world bodies are spawned in enterGame once World.init has run.
  function rehydrateRoster(savedAgents) {
    if (!Array.isArray(savedAgents)) return;
    for (const s of savedAgents) {
      if (!s || !s.id || s.id === 'agent' || agents.has(s.id)) continue;   // hero already registered; skip dups (so the 'specialist' default below is always correct here — the orchestrator never routes through this path)
      // An empty model is the durable "Follow station default" choice, not a missing pin
      // to replace with a snapshot of the hero. Preserve it across reload/provider changes.
      const a = { id: s.id, name: s.name,
                  // a saved suit tint lands in style attrs: hex only, else a palette suit (security audit 2026-09-23)
                  color: /^#[0-9a-f]{3,8}$/i.test(String(s.color || '')) ? String(s.color) : (typeof SUITS !== 'undefined' ? SUITS[agents.size % SUITS.length] : '#6fb3bf'),
                  skin: s.skin || DATA.DEFAULT_SKIN, model: s.model || null,
                  provider: s.model ? (s.provider || (agent && agent.provider) || null) : null,
                  reasoningEffort: s.model ? (s.reasoningEffort || (agent && agent.reasoningEffort) || null) : ((s.effortChoice || s.effortPicked === true) && s.reasoningEffort) || null,   // a station follower keeps the level it was given by hand
                  personaId: (typeof Personas !== 'undefined' ? Personas.resolve(s.personaId) : s.personaId), role: s.role || 'specialist', voiceTraits: s.voiceTraits || null, customVoice: s.customVoice || '',
                  approvalMode: s.approvalMode || 'ask', executionProfile: executionProfileOf(s), workshop: !!s.workshop, purpose: s.purpose || null, specialtyId: s.specialtyId || null,
                  skills: Array.isArray(s.skills) ? s.skills.slice() : [],   // Class Loadouts S1: restore the per-agent skill package
                  docs: s.docs, stats: (s.stats && typeof s.stats === 'object') ? s.stats : null, createdAt: s.createdAt || Date.now() };
      if (s.reasoningEffort && a.reasoningEffort === s.reasoningEffort && (s.effortSource === 'class' || s.effortSource === 'pin')) a.effortSource = s.effortSource;   // W3.3
      if (s.reasoningEffort && a.reasoningEffort === s.reasoningEffort && s.effortPicked === true) a.effortPicked = true;   if (s.effortChoice) a.effortChoice = String(s.effortChoice);   // W3.8
      agentDocs(a);
      a.systemPrompt = composeSystemPrompt(a);
      agents.set(a.id, a);
      registerAgent(a.id, a.color);   // sprite tint shim
    }
    if (typeof CrewOrder !== 'undefined') CrewOrder.laySaved(agents, savedAgents);   // CREW ORDER: the saved roster order, the hero included
  }

  /* ---------- THE RECRUITMENT BAY (in-game) ----------
     Open the marketplace against the LIVE agent: DEPLOY a specialty (re-specs purpose + standing orders
     through the very same applyAgentConfig path the dossier uses) or SAVE this agent as a reusable
     specialty. Voice + spend are left untouched — deploy re-shapes the job, not the personality. */
  function openDeployBay(startTab) {
    if (typeof Marketplace === 'undefined' || !agent) return;
    if (typeof Systems !== 'undefined') Systems.opened(startTab === 'recipes' ? 'mywork' : 'recruit');   // door law (RECIPES is a MY WORK tab)
    SFX.click();
    Marketplace.open({
      intent: (startTab === 'recipes') ? 'recipes' : 'respec',   // the door's intent (Marketplace BAY_INTENTS, gh#117)
      mode: 'deploy',
      tab: (startTab === 'recipes') ? 'recipes' : 'agents',   // the bay opens on this tab (RECIPES = the mission library)
      agentName: agent.name,
      // R3 MAKE ROUTINE targets the CURRENT run's agent so a scheduled recipe fires as the same agent the
      // Commander is working with. Falls back to 'agent' (the default cron agentId) if no active stream.
      agentId: ((typeof Workstreams !== 'undefined' && Workstreams.active && Workstreams.active()) || {}).agentId || 'agent',
      currentSpecialtyId: agent.specialtyId || null,   // lets the bay flag which card is already DEPLOYED
      notify: (typeof StationUI !== 'undefined') ? StationUI.notify : null,
      draftFromAgent: () => (typeof Specialties !== 'undefined') ? Specialties.fromAgent(agent) : null,
      onDeploy: deploySpecialty,
      onLaunch: launchRecipe   // the RECIPES tab hands a filled mission back here to run
    });
  }
  // lane D deep-link: open the bay's RECIPES tab straight INTO one recipe's launch form (optionally in routine
  // mode) — the routine-nudge accept lands here, so scheduling stays PROPOSE-AND-CONFIRM: the Commander sees the
  // filled form (LaunchMemory prefills the params), the cadence preview, and the outbound warning before anything
  // is scheduled. Same ctx as openDeployBay so onLaunch/agentId wire identically; the bay consumes ctx.launchSeed
  // one-shot (maybeConsumeLaunchSeed).
  function openRecipeLaunch(recipeId, mode) {
    if (typeof Marketplace === 'undefined' || !agent || !recipeId) return;
    SFX.click();
    Marketplace.open({
      intent: 'recipe-launch',
      mode: 'deploy',
      tab: 'recipes',
      agentName: agent.name,
      agentId: ((typeof Workstreams !== 'undefined' && Workstreams.active && Workstreams.active()) || {}).agentId || 'agent',
      currentSpecialtyId: agent.specialtyId || null,
      notify: (typeof StationUI !== 'undefined') ? StationUI.notify : null,
      draftFromAgent: () => (typeof Specialties !== 'undefined') ? Specialties.fromAgent(agent) : null,
      onDeploy: deploySpecialty,
      onLaunch: launchRecipe,
      launchSeed: { id: String(recipeId), mode: mode === 'routine' ? 'routine' : 'run' }
    });
  }
  function deploySpecialty(spec, opts) {
    if (!agent || typeof Specialties === 'undefined') return;
    opts = opts || {};
    // opt-in: also adopt the specialty's recommended VOICE. Set personaId BEFORE the recompose so the new
    // voice folds into the live prompt; we deliberately don't re-init Voice (that would drop hands-free mode) —
    // the spoken TTS timbre catches up on the next load, the text voice changes immediately.
    if (opts.adoptVoice && spec.persona && typeof Personas !== 'undefined' && Personas.exists(spec.persona)) agent.personaId = spec.persona;
    agent.specialtyId = spec.id;
    const patch = Specialties.compose(spec);
    if (patch) applyAgentConfig(patch);   // folds purpose + manual (+ any new persona) into the live prompt, persists, syncs channels
    if (typeof StationUI !== 'undefined' && StationUI.invalidate) StationUI.invalidate('agents', null, { fresh: true });   // refresh an open dossier next frame; its editor shows the new purpose, not the old draft
  }

  /* ---------- SUMMON: wake a NEW live agent onto the crew ----------
     The backend already runs any agentId concurrently and isolates its notebook / fs / cost / caps; the
     missing piece was a frontend that mints more than one. summonAgent does exactly that: a conforming
     agentId, a composed identity (reusing the hero's model/provider in Stage 1), and its own workstream.
     Summoning does not steal COMMS; the Commander keeps talking to the overseer unless they switch streams. */
  // fold a specialty's preset purpose + standing orders into an agent's docs — the ONE composer shared by
  // both the wake path and summon, so a recruited identity is assembled identically everywhere.
  function applySpecialty(a, spec) {
    if (!spec || typeof Specialties === 'undefined') return;
    const patch = Specialties.compose(spec);
    if (!patch) return;
    agentDocs(a);
    a.docs.purpose = patch.purpose; a.docs.manual = patch.manual;
    a.purpose = (patch.purpose || '').trim();
    a.specialtyId = spec.id;
  }

  /* ---------- LOADOUT (Class Loadouts S1): a class is model tier + effort + skill package + kit ----------
     Defaults, never locks (sandbox law): summon APPLIES these to the agent record; the Commander overrides
     any of them per-agent afterward. */
  // Resolve a specialty's model TIER ('reasoning'|'balanced'|'fast') to a CONCRETE model id. A tier pinned in SETTINGS ›
  // New agent defaults (localStorage TIER_MODELS_KEY) wins; an unset tier ('(station default)') falls back to the base model
  // the summon already inherits, so the class changes the model only when the Commander pinned that tier on purpose.
  const TIER_MODELS_KEY = 'starnet.tierModels.v1';   // { reasoning?, balanced?, fast? } -> concrete model id (shared with stationui SETTINGS)
  function tierModelMap() {
    try {
      if (typeof localStorage === 'undefined') return {};
      const m = JSON.parse(localStorage.getItem(TIER_MODELS_KEY) || '{}');
      return (m && typeof m === 'object') ? m : {};
    } catch (_) { return {}; }
  }
  // the New agent defaults pin for a tier, or null (summon + the bay's MODEL helper). The model stays a bare string (0.16.0 reads
  // it on a rollback); its provider (12-08) rides in .via[tier] while .via names that same model, else the recruit keeps its copy.
  function tierPinFor(tier) {
    const m = tierModelMap(), raw = tier && m[tier], v = (raw && typeof raw === 'object') ? raw : { model: raw };
    const model = String(v.model || '').trim(), via = (m.via && typeof m.via === 'object' && m.via[tier]) || {};
    return model ? { model, provider: String(v.provider || (via.model === model ? via.provider : '') || '').trim() || null } : null;
  }
  function tierModelFor(tier) { const pin = tierPinFor(tier); return pin ? pin.model : null; }
  function resolveTierModel(tier, baseModel, baseProvider) {
    const pinned = tierModelFor(tier);
    if (pinned) return pinned;
    const lean = leanTierModel(tier, baseModel, baseProvider);   // W3.4: off (the default) = null, so this is exactly as before
    if (lean) return lean;
    return baseModel || ((typeof Harness !== 'undefined' && Harness.getModel) ? Harness.getModel() : null) || null;
  }
  /* LEANER CREW DEFAULTS (W3.3 + W3.4, frontend/app/crewdefaults.js; ships off): on only while the station's switch is
     (STARNET_CREW_DEFAULTS, read by the sidecar and reported on GET /api/providers). Harness.init reads it before the crew
     is restored; a station that could not answer leaves the rows unmarked (the rule keeps their effort) until a later push. */
  function crewDefaultsMode() { return (typeof Harness !== 'undefined' && Harness.crewDefaults) ? Harness.crewDefaults() : 'off'; }
  function crewDefaultsOn() { return typeof CrewDefaults !== 'undefined' && CrewDefaults.isOn(crewDefaultsMode()); }
  // W3.4: the model a summon of this class tier preselects when SETTINGS pins none: the base model's family mid-tier (balanced)
  // or small (fast) model, from the catalog the base model's provider listed (ModelDock.catalogIds: never this page's offline
  // seed). The base pair is the one the new agent would copy (an unpinned row runs on the station default's provider, the
  // pushRoster rule). null = keep today's choice (the switch is off, a reasoning class, an unknown family, no such tier).
  function leanTierModel(tier, baseModel, baseProvider) {
    if (!crewDefaultsOn()) return null;
    const H = typeof Harness !== 'undefined' ? Harness : null;
    const base = baseModel || (H && H.getModel ? H.getModel() : '');
    const prov = (baseModel && baseProvider) || stationDefaultWire().provider || (H && H.getProv ? H.getProv() : '');
    const ids = (base && prov && typeof ModelDock !== 'undefined' && ModelDock.catalogIds) ? ModelDock.catalogIds(prov) : null;
    return ids ? CrewDefaults.tierPick({ mode: crewDefaultsMode(), tier, base, catalog: ids }) : null;
  }
  // the summon card's view of that pick for the agent on the line (the model summonAgent copies), or null
  function leanTierModelFor(tier) { return (agent && !tierModelFor(tier)) ? leanTierModel(tier, agent.model, agent.provider) : null; }
  // W3.3: where an agent's effort came from: 'class' (applyLoadout wrote the class default) or 'pin' (a hand pick). Written
  // only while the switch is on. While it is off, a call here (a hand pick, a loadout) drops THIS agent's marker, so a push
  // while on re-derives it (effortSourceOf: an effort equal to the class default reads as 'class'); a marker an earlier lean
  // period wrote on another agent stays on it and in the save, and effortSourceOf sends none while off
  // `pick` (W3.8, THE EFFORT PICK below): true = this hand action named the effort, false = the effort moved without one,
  // left out = the pick mark stays as it is
  function noteEffortSource(a, source, pick) {
    if (!a) return;
    if (source && a.reasoningEffort && crewDefaultsOn()) a.effortSource = source;
    else if (a.effortSource) delete a.effortSource;
    if (pick !== undefined) noteEffortPick(a, pick);
  }
  /* W3.8 (STARNET_CLI_EFFORT): THE EFFORT PICK. On the Claude sign-in route the station sends a run's effort to the CLI only
     when the Commander set it THEMSELVES (the sidecar's effortPickedFor reads this mark off the roster row). The mark is
     written at the hand action that names an effort: the dock's effort press, /reasoning and /fast (applyConfig), a pin
     saved with another effort, the summon card's own effort. It is NOT the W3.3 marker above: 'pin' there means "not
     written by the class" and also covers an effort a model press carried along, one copied from the Overseer at summon,
     and one guessed for an agent from before that switch. Those are not picks, and neither is a class default. Written
     only while the switch is on; while it is off a call here drops this agent's mark (nobody vouches for it any more).
     The hand actions say it through noteEffortSource's third argument, the one function they already call. */
  function cliEffortOn() { return typeof Harness !== 'undefined' && !!Harness.cliEffort && Harness.cliEffort() !== 'off'; }
  function noteEffortPick(a, picked) {
    if (!a) return;
    if (picked && a.reasoningEffort && cliEffortOn()) a.effortPicked = true;
    else if (a.effortPicked) delete a.effortPicked;
  }
  // the mark a roster row carries to the sidecar, only while the switch is on and only when set (it rides effortSourceOf)
  function effortPickOf(a) { return (a && a.effortPicked === true && a.reasoningEffort && (!a.effortChoice || a.effortChoice === a.reasoningEffort) && cliEffortOn()) ? { effortPicked: true } : {}; }
  // the marker a roster row carries to the sidecar's crew effort rule, only while the switch is on: an agent's own marker, else
  // (an agent from before the switch) an effort equal to its class default is the class's and anything else is a pin
  // (Andrew 2026-11-08). The Overseer's effort is the Commander's own dial: never a class default.
  // W3.8: the row's pick mark rides with it (effortPickOf), so the roster push spreads one function, as before.
  function effortSourceOf(a) { return Object.assign(crewEffortSourceOf(a), effortPickOf(a)); }
  function crewEffortSourceOf(a) {
    if (!a || !a.reasoningEffort || !crewDefaultsOn()) return {};
    if (a.effortSource === 'class' || a.effortSource === 'pin') return { effortSource: a.effortSource };
    const spec = (a.id !== 'agent' && a.specialtyId && typeof Specialties !== 'undefined' && Specialties.get) ? Specialties.get(a.specialtyId) : null;
    const norm = e => String(e || '').trim().toLowerCase();
    return { effortSource: (spec && spec.reasoningEffort && norm(spec.reasoningEffort) === norm(a.reasoningEffort)) ? 'class' : 'pin' };
  }
  // fold the class loadout (model tier + effort + skills) onto an agent record. A class's `kit` is NOT placed
  // per-agent — it names the shared STATION gear the class draws on under the overseer (informational, shown in
  // the dossier). The only per-agent object is the agent's own desk; capabilities are station-level shared gear.
  function applyLoadout(a, spec, pin) {
    if (!a || !spec) return;
    // an EXPLICIT creation-time pick (bay modelPin) beats the class-tier default — the class supplies
    // defaults, never locks; it must not clobber a model/effort the Commander chose by hand at summon.
    if (!(pin && pin.model)) {
      const m = resolveTierModel(spec.model, a.model, a.provider), tp = tierPinFor(spec.model);
      if (m) a.model = m;
      if (tp && tp.provider && m === tp.model) a.provider = tp.provider;   // a tier pin runs on ITS provider, not the copied one
    }
    if (spec.reasoningEffort && !(pin && pin.effort)) a.reasoningEffort = spec.reasoningEffort;   // applied default; user can re-tune per agent
    // W3.3: the class's default, or a pick (the bay's, or the copied one). W3.8: only the summon card's own effort is an effort
    // pick (never the class's, never the copied one)
    noteEffortSource(a, (spec.reasoningEffort && !(pin && pin.effort)) ? 'class' : 'pin', !!(pin && pin.effort));
    // per-agent skills: the class package. Recorded on the agent + pushed in the roster (sidecar unions them
    // ADD-only over the global prefs). Deduped copy so the frozen catalog array is never shared/mutated.
    if (Array.isArray(spec.skills) && spec.skills.length) {
      const seen = {}, out = [];
      for (const s of spec.skills) { const v = String(s || '').trim(); if (v && !seen[v]) { seen[v] = true; out.push(v); } }
      a.skills = out;
    }
  }
  // a backend-valid, collision-free agentId for a summon (never the hero's reserved 'agent').
  function allocAgentId(spec) {
    const seed = (spec && (spec.agentId || spec.id || spec.name)) || 'agent';   // agentId: the one it had (Backup.restoreCrew)
    return (typeof AgentId !== 'undefined') ? AgentId.alloc(seed, agents) : ('summon-' + (agents.size + 1));
  }
  function summonAgent(spec, opts) {
    opts = opts || {};
    if (!agent) return null;                                   // need a base context (model/provider): a woken hero
    const id = allocAgentId(spec);
    // OPTIONAL per-agent model chosen in the bay (spec.modelPin = { model, provider, effort }); falls back to the
    // hero's transport. Kept on a DISTINCT key so it never collides with the specialty's own `spec.model` clearance
    // TIER hint (reasoning/balanced/fast) shown on the class card. Setting provider+effort alongside the model also
    // fixes the prior gap where a summoned agent inherited only the hero's model, leaving provider/effort unset.
    const pin = (spec && spec.modelPin) || null;
    // NAME: an explicit creation-time pick (bay spec.agentName — a DISTINCT key so the class name spec.name keeps
    // driving specialty/id derivation) beats the class-name default. Normalized to the exact shape setAgentName
    // mints (single-spaced, UPPER, ≤18) so a named-at-summon agent is indistinguishable from a renamed one.
    const requestedName = String((spec && spec.agentName) || '');
    const requestedIssue = requestedName && typeof AgentId !== 'undefined' ? AgentId.nameIssue(requestedName) : '';
    const nm = requestedName && !requestedIssue
      ? AgentId.normalizeName(requestedName)
      : AgentId.allocName((spec && spec.name) || 'AGENT', liveAgents());
    const a = {
      id, name: nm, role: 'specialist',   // summoned crew are specialists under the Orchestrator
      color: SUITS[agents.size % SUITS.length], skin: (spec && spec.skin) || DATA.DEFAULT_SKIN,
      model: (pin && pin.model) || agent.model,
      provider: (pin && pin.provider) || agent.provider || null,
      reasoningEffort: (pin && pin.effort) || agent.reasoningEffort || null,
      personaId: (spec && spec.persona && typeof Personas !== 'undefined' && Personas.exists(spec.persona)) ? spec.persona : agent.personaId,
      approvalMode: 'ask', executionProfile: 'trusted-project',
      purpose: null, createdAt: Date.now()
    };
    agentDocs(a);
    applySpecialty(a, spec);
    applyLoadout(a, spec, pin);   // Class Loadouts S1: class model tier + effort + skill package onto the record (before compose/roster); explicit bay pin wins
    a.systemPrompt = composeSystemPrompt(a);
    agents.set(id, a);
    registerAgent(id, a.color);                                // sprite tint shim
    // ITS DESK COMES WITH IT (opts.desk): a specialist created because the Commander ASKED for one has
    // nowhere to sit, so it stands where work is delivered instead of walking to a workstation — the
    // "you also have to go build it a desk" step nobody asked for. When the summon is the answer to a
    // direct request (the overseer's team.summon), seed the ONE per-agent prop the same way the hero's
    // starter desk is seeded (ensureWorkstation: idempotent, spawn room first, real placed prop). This is
    // NOT a general "the agent can place props" power — only this one desk, only on this one path, and
    // only for the agent being created. Deliberately BEFORE World.spawnAgent so the desk exists as the
    // body arrives (containBody re-homes the body next tick in the rare case the two pick the same tile).
    const desk = (opts.desk === true && station && typeof station.ensureWorkstation === 'function')
      ? station.ensureWorkstation(id) : null;
    const deskRoom = (desk && desk.ok && desk.roomId && station.roomById) ? ((typeof RoomScope !== 'undefined' && RoomScope.nameRecord ? RoomScope.nameRecord(station, desk.roomId) : station.roomById(desk.roomId)) || {}).name : null;
    if (opts.desk === true && !(desk && desk.ok)) console.warn('[summon] no desk seeded for', id, desk && desk.error);
    const _spawned = (typeof World !== 'undefined' && !!World.spawnAgent);
    if (_spawned) World.spawnAgent(a);                          // Phase C: a real floor body
    else console.warn('[summon] World.spawnAgent missing — no floor body for', id);
    if (typeof StationUI !== 'undefined' && StationUI.setRoster) StationUI.setRoster(liveAgents());
    else console.warn('[summon] StationUI.setRoster missing — crew manifest not refreshed');
    try { if (window.__STARNET_DEV__) console.log('[summon]', JSON.stringify({ id, name: a.name, skin: a.skin, hadHero: !!agent, worldSpawn: _spawned, crew: (typeof World !== 'undefined' && World.crewCount) ? World.crewCount() : '?', roster: agents.size })); } catch (e) {}
    // ORG P25 — FEWER EMPTY SESSIONS: a session is made only when someone is going to talk in it. An ACTIVATED summon (the
    // bay's RECRUIT: "talk to this specialist now") opens its own session; a background hire (the overseer's team.summon,
    // a workflow RECRUIT) makes NONE — it only grows the crew. Its first session is minted when it is first needed:
    // ON THE LINE (selectAgent's "a specialist that has no stream yet gets a fresh one"), the narrowed rail's START ONE,
    // a delegation's own worker thread. Every reader takes "no session yet" (waitingSessionOf walks pending asks, the
    // HUD falls back to selectAgent, channels are keyed by session id, group add is by agent id).
    const activate = opts.activate === true;
    const ws = (activate && typeof Workstreams !== 'undefined') ? Workstreams.create(a.name, { agentId: id, activate }) : null;
    // the COMMS "who you're talking to" selector reads App.agents() but only rebuilds inside renderIdBar —
    // without this, a summon leaves the selector stale (missing the new agent) until some other stream
    // switch happens, while the toast says "switch to its stream". Refresh it the moment the roster grows.
    if (typeof Chat !== 'undefined' && Chat.refreshIdBar) Chat.refreshIdBar();
    if (activate) {
      focusAgent(id);
      if (ws && typeof Chat !== 'undefined' && Chat.load) Chat.load(ws);
    }
    recomposeOrchestrators();   // the lead's YOUR CREW clause must include the new worker before the roster push
    refreshUsage(); renderRail(); if (ws && typeof CrewRail !== 'undefined') CrewRail.arrived(ws, id); persist();
    pushRoster();   // the new worker is now delegatable by the lead
    const _notify = opts.quiet ? () => {} : (typeof StationUI !== 'undefined' && StationUI.notify) ? StationUI.notify : (m) => console.log('[summon]', m);   // quiet: the caller says who came (IMPORT STATION's line)
    if (activate) {
      // ACTIONABLE FOLLOW-UP (audit B-1): a summoned specialist can't take FLOOR work until it has its own DESK
      // (a seated workstation). The old copy buried this required step in a passing remark ("give it its OWN PC")
      // with no way to act. Now the agent says it plainly — "desk", never "OWN PC" — and a chip opens BUILD MODE with
      // desk placement teed up. FINALE (Lane D): the toast is ONE line now — the desk requirement + its door move
      // into the diegetic line + chip below (the standing record no longer duplicates the whole instruction).
      _notify(a.name + ' recruited — type to task it now.', 'good');
      // WHERE THAT LINE COMES FROM (2026-08-03): the Chat.load(ws) above opened the new agent's session, and the
      // desk prompt is now a property of THAT SESSION (chat.js maybeDeskPrompt → App.needsWorkstation), not a
      // one-shot printed here. It used to be printed once, DOM-only: the first stream switch (or any reload) wiped
      // the only place the required step was ever stated, and a live beat could drop it outright — leaving a brand
      // new agent's session showing nothing but the generic starter hint. Re-derived from the live floor on every
      // open instead, so it stands until the desk actually exists, and it never fires when the desk came with the
      // agent (opts.desk) — "nowhere to sit" would then be a lie about the floor.
      // land the cursor in the COMMS composer so "type to task it now" is literal. Deferred a tick so it wins over
      // the bay's close() focus-restore (which runs synchronously right after this returns, sending focus to the
      // RECRUIT dock button). Guarded on visibility so a closed COMMS panel is a no-op.
      setTimeout(() => { const ci = el('chat-input'); if (ci && ci.offsetParent !== null) { try { ci.focus(); } catch (_) {} } }, 0);
    } else {
      // say WHERE its desk landed when one was seeded — the Commander needs to be able to go look at it (and
      // move it in BUILD MODE). Only claimed when the placement actually returned ok; a failed seed says nothing.
      // "took the free desk" vs "desk placed": ensureWorkstation may ADOPT an unbound workstation instead of
      // building one, and saying "placed" for a desk that was already there is a small lie about the floor.
      const deskLine = (desk && desk.ok) ? ((desk.adopted ? 'took the free desk' : 'desk placed') + (deskRoom ? ' in ' + deskRoom : '') + '. ') : '';
      _notify(a.name + ' recruited — ' + deskLine + 'pick it ON THE LINE in COMMS to talk to it, or let the overseer delegate.', 'good');
    }
    // ONE loadout beat: the STATION GEAR the class draws on that is not on the station (shared under the overseer,
    // NOT per-agent props). Nothing missing, or a plain persona-only class: no beat. The skills and the effort it came
    // with stand on its page; read out here beside the desk question in COMMS, twenty words went by in three seconds
    // and the one that asks for something was the last of them (12-24).
    const lo = loadoutSummary(a, spec);
    if (lo) _notify(a.name + ' ' + lo, 'info');
    return a;
  }
  // DOES THIS CREW MEMBER STILL HAVE NOWHERE TO SIT? A truthful read of the LIVE FLOOR, never a flag: a
  // specialist owns exactly one prop — its workstation (capForProp === 'computer') — so "no such prop bound to
  // it" IS "no desk". Re-derived every time it's asked, which is what lets the COMMS prompt stand until the desk
  // exists and then vanish for good, in the same tick the Commander places it. Excludes the hero (its starter
  // desk is seeded at wake, and its stream owns the first-run hint) and any id that isn't on the live roster.
  // Fails CLOSED on a missing station: the app must never claim a floor state it cannot prove.
  function needsWorkstation(agentId) {
    const id = String(agentId || '');
    if (!id || id === 'agent' || !agents.has(id)) return false;
    if (!station || typeof station.propsByAgent !== 'function' || typeof station.capForProp !== 'function') return false;
    try { if (station.homeWorkstation?.(id)) return false; return !station.propsByAgent(id).some(p => station.capForProp(p.t) === 'computer'); } catch (_) { return false; }
  }
  // OPEN BUILD MODE WITH DESK PLACEMENT TEED UP — the target of the post-summon "PLACE ITS DESK" chip. Opens the
  // builder (the same door the ⚒ BUILD dock opens) and, once its DOM is up, drives it to the PROP tool on the
  // WORKSTATIONS category so the very next floor-click drops a desk (a workstation is editable, so it can't be
  // auto-requisitioned — it opens the agent-binding picker on placement; the Commander places + binds it by hand,
  // which is the honest one desk-per-agent path). Degrades safely: if any control isn't found we still leave BUILD MODE
  // open on its default tool, which is already a real improvement over the old unclickable "Open BUILD MODE" sentence.
  function openDeskPlacement(agentId) {
    if (typeof Build === 'undefined' || !Build.open) return;
    // (2026-10-07) BUILD MODE arms the desk FOR this agent: the next floor click drops it and seats them there —
    // no CONFIGURE step. The DOM drive below stays only as the fallback for a Build without placeDeskFor.
    if (agentId && Build.placeDeskFor) { try { if (Build.placeDeskFor(agentId)) return; } catch (_) {} }
    try { if (!Build.isOpen || !Build.isOpen()) Build.open(); } catch (_) { return; }
    // BUILD MODE builds its palette synchronously in open()->buildDOM, but retarget across a couple of rAFs to be safe
    // against any deferred render. Each pass clicks only what isn't already active, so it's idempotent + cheap.
    let tries = 0;
    const arm = () => {
      const q = sel => document.querySelector(sel);
      const propTool = q('.refit-tool[data-tool="prop"]');
      if (propTool && !propTool.classList.contains('active')) propTool.click();
      const fnTier = q('.refit-tier-functional'), curTier = q('.refit-tier.active');
      if (fnTier && curTier && curTier !== fnTier) fnTier.click();
      const wsCat = q('.refit-propcat[data-cat="workstation"]');
      if (wsCat && !wsCat.classList.contains('active')) wsCat.click();
      const armed = wsCat && wsCat.classList.contains('active') && propTool && propTool.classList.contains('active');
      if (!armed && ++tries < 8) requestAnimationFrame(arm);
    };
    requestAnimationFrame(arm);
  }
  // The capability objectTypes the STATION currently has placed anywhere (station-wide shared gear), deduped.
  // Under Andrew's model a specialist owns only its desk and uses these shared caps under the overseer — so a
  // class's declared gear is checked against the whole station, never the agent's own room. Reads the same live
  // station-wide source the run's skill availability uses (World.stationCaps); [] on any hiccup (never throws).
  function stationGearTypes() {
    try {
      const caps = (typeof World !== 'undefined' && World.stationCaps) ? World.stationCaps() : [];
      return caps.map(c => (typeof c === 'string' ? c : c && c.objectType)).filter(Boolean);
    } catch (_) { return []; }
  }
  // Compose that beat: the gear the class draws on that the station is MISSING, by the names BUILD MODE gives it
  // (EquipmentHelp), and where to add it. Present gear needs no callout (it just works). Returns '' when there is
  // nothing to say.
  function loadoutSummary(a, spec) {
    const gear = (spec && Array.isArray(spec.kit)) ? spec.kit : [];
    const have = new Set(stationGearTypes());
    const names = (typeof EquipmentHelp !== 'undefined' && EquipmentHelp.ABILITY_NAMES) || {};
    const missing = gear.filter(g => !have.has(g)).map(g => names[g] || String(g).toUpperCase());
    if (!missing.length) return '';
    const last = missing.pop();
    return 'works best with ' + (missing.length ? missing.join(', ') + ' and ' : '') + last + ': add ' + (missing.length ? 'them' : 'it') + ' in BUILD MODE.';
  }
  // THE one recruit door: the bay opens in SUMMON mode (pick-mode specialist grid → summonAgent),
  // and ALSO carries the deploy context so each class dossier offers the second verb — DEPLOY TO
  // <current agent> (deploySpecialty). The old split (ROSTER=deploy door, SUMMON=new-agent door)
  // was two dock buttons opening the same screen; the verbs now live on the card, not the dock.
  let recruitLimitRequest = null;
  // Crew’s Recruit tab and class links use the same bay, with the agent and limits supplied here.
  function openSummonBay() { openSummonBayWith(null); }
  // INTENT OFFER deep-link: open the same bay already focused on ONE class's dossier (the class a COMMS offer
  // named). Without this the accept dumps the Commander on the roster's default card and they have to hunt for
  // the class that was just offered to them — the exact friction the offer exists to remove.
  function openClassDossier(classId) {
    if (!classId) return openSummonBay();
    openSummonBayWith({ id: String(classId) });
  }
  function openSummonBayWith(classSeed) {
    if (typeof Marketplace === 'undefined' || !agent) return;
    if (typeof Systems !== 'undefined') Systems.opened('recruit');   // door law: whoever opened the bay, RECRUIT is online
    SFX.click();
    // The limit is supplemental. Never leave a Crew tab empty waiting on the server.
    if (!recruitLimitRequest) recruitLimitRequest = fetch('/api/limits')
      .then(r => r.ok ? r.json() : null)
      .then(j => j && Number.isInteger(j.maxConcurrentAgents) ? j.maxConcurrentAgents : null)
      .catch(() => null).finally(() => { recruitLimitRequest = null; });
    Marketplace.open({
      intent: 'recruit',   // the door's intent: this bay RECRUITS (RE-SPEC … INSTEAD is its second verb) — gh#117
      mode: 'pick', summon: true, capReady: recruitLimitRequest,
      classSeed: classSeed || null,   // one-shot: the bay focuses this class's dossier on open (maybeConsumeClassSeed)
      notify: (typeof StationUI !== 'undefined') ? StationUI.notify : null,
      onPick: summonAgent,
      // deploy-to-current context (the merged ROSTER verb): who the current agent is + what it
      // already runs as, so the bay can flag DEPLOYED and re-spec honestly.
      onDeploy: deploySpecialty,
      agentName: agent.name,
      currentSpecialtyId: agent.specialtyId || null,
      nextAgentName: className => AgentId.allocName(className, liveAgents()),
      nameConflict: name => AgentId.nameConflict(name, liveAgents()),
      displayNameLimit: AgentId.NAME_MAX
    });
  }

  // LAUNCH a recipe (from the Recipe library's RECIPES tab): mint a fresh workstream named after the mission, then
  // Chat.send the param-filled directive so the agent picks it up. A recipe sends WORK to whatever agent is deployed
  // — it never re-specs identity (that is what the AGENTS tab / deploy is for), so it never touches the agent's
  // purpose or specialtyId. Chat.send classifies it as a real task AND folds its interest tag into the profile, so
  // launching missions also sharpens future recommendations. Returns true once the run is kicked off, false on a
  // no-op (no agent / empty directive) so the bay can report success honestly. Mirrors newWorkstream() + the send.
  function launchRecipe(recipe, values, source) {
    if (!agent || typeof Recipes === 'undefined' || !recipe) return false;
    const text = Recipes.fillTask(recipe, values || {});
    if (!text) return false;                                              // nothing to send → report the no-op honestly
    // HONESTY GATE (release polish): if the agent is mid-run the send below would silently no-op — that used to
    // mint a dead empty workstream, count a launch that never ran (inflating the FOR-YOU rank + the routine
    // nudge's "launched N times"), and still return true. A launch that can't kick off is a no-op: report false
    // so the bay says so, and leave the counters truthful.
    if (!(typeof Chat !== 'undefined' && Chat.send && !Chat.isBusy())) return false;
    const ws = (typeof Workstreams !== 'undefined') ? Workstreams.create(recipe.name || 'Mission', { kind: 'task' }) : null;   // a recipe mission is a board task
    if (ws && source && source.root && Workstreams.setProjectRoot) Workstreams.setProjectRoot(ws.id, source.root);
    if (ws && Chat.load) Chat.load(ws);   // make the new stream the compose target before sending
    refreshUsage(); renderRail();
    // engagement loop (scout lane 5): count the REAL launch — feeds the FOR-YOU rank + the drafting hint.
    try { if (!(source && source.direct) && typeof ProspectStore !== 'undefined' && ProspectStore.noteLaunch) ProspectStore.noteLaunch(recipe); } catch (_) {}
    // fromRecipe marks this run as recipe-launched so R5 "Bottle a run" never offers to re-bottle a recipe (it
    // already IS one). chat.js records it into RUN_META at onRunId; BottleStore reads it via runBottleInfo below.
    // recipeId is the provenance SPINE: it rides RUN_META → the /api/run body → the durable run row, so the
    // outcome loop (rate-the-work → recipe rank) can attribute a rating to the recipe that launched the run.
    // SOP recipes: the recipe's typed acceptance rows (tokens filled) ride the run body as `postconditions` — the
    // host evaluates them when the run ends (sidecar/task-postconditions.js); null when the recipe declares none.
    const postconditions = Recipes.postconditionsFor ? Recipes.postconditionsFor(recipe, values || {}) : null;
    Chat.send(text, { fromRecipe: !(source && source.direct), recipeId: source && source.direct ? undefined : recipe.id, postconditions: postconditions || undefined });   // kicks off the run on the fresh stream
    persist();
    return true;
  }

  // R5 "BOTTLE A RUN" — the honest facts BottleStore gates on for a given run, read from chat.js's RUN_META (the
  // directive + isTask + recipe provenance recorded at run start) plus Chat.runDidWork (real tool-work / delivery).
  // A run with no meta (unknown id) reports nothing bottle-worthy. cron/unattended runs never flow through the
  // interactive rateWork path, so cron:false here is honest — the guard is belt-and-braces for a future caller.
  function runBottleInfo(runId) {
    const m = (typeof Chat !== 'undefined' && Chat.runMeta) ? Chat.runMeta(runId) : null;
    if (!m) return null;
    return {
      isTask: !!m.isTask,
      fromRecipe: !!m.fromRecipe,
      cron: false,
      directive: m.directive || m.title || '',
      didWork: (typeof Chat !== 'undefined' && Chat.runDidWork) ? Chat.runDidWork(runId) : false
    };
  }
  // R5 — open the R2 recipe editor PRE-FILLED with a bottled-run proposal (Recipes.mintFromRun draft). Nothing
  // auto-saves; the user confirms/edits/saves in the editor. Routes through the RECIPES tab of the bay, seeding the
  // mint via ctx.recipeMint (the additive seed the marketplace editor reads on open).
  function openBottleEditor(proposal) {
    if (typeof Marketplace === 'undefined' || !agent || !proposal) return;
    SFX.click();
    Marketplace.open({
      intent: 'recipe-mint',
      mode: 'deploy',
      tab: 'recipes',
      recipeMint: proposal,                 // ← the R2 editor opens pre-filled from this draft (additive ctx seed)
      agentName: agent.name,
      notify: (typeof StationUI !== 'undefined') ? StationUI.notify : null,
      onLaunch: launchRecipe
    });
  }

  // P3.1 "RUN IT AGAIN?" — the honest facts ResummonStore gates on, read from chat.js's RUN_META (directive +
  // isTask + the run's agent, recorded at run start) plus Chat.runDidWork (real tool-work / delivery). Adds the
  // agent's display NAME (resolved from the roster) so the beat can address it by name. A run with no meta reports
  // nothing re-runnable. cron/unattended runs never flow through the interactive rateWork path (cron:false honest).
  function runResummonInfo(runId) {
    const m = (typeof Chat !== 'undefined' && Chat.runMeta) ? Chat.runMeta(runId) : null;
    if (!m) return null;
    const aid = m.agentId || 'agent';
    const a = agents.get(aid);
    return {
      isTask: !!m.isTask,
      cron: false,
      directive: m.directive || m.title || '',
      didWork: (typeof Chat !== 'undefined' && Chat.runDidWork) ? Chat.runDidWork(runId) : false,
      agentId: aid,
      agentName: (a && a.name) || (aid === 'agent' && agent ? agent.name : '') || ''
    };
  }
  // P3.1 — PRE-FILL a fresh run from a re-summoned one: switch to (or mint) the run's AGENT stream, then seed the
  // composer with its directive. NOTHING auto-runs — the Commander edits and hits send (Chat.prefill only scaffolds
  // the input). Mirrors the COMMS agent-selector hand-off (selectAgent → switchWorkstream → Chat.load), then prefill.
  function prefillResummon(opts) {
    opts = opts || {};
    const aid = String(opts.agentId || 'agent');
    const directive = String(opts.directive || '');
    if (!directive.trim()) return;
    try { if (aid && aid !== 'agent' && agents.has(aid)) selectAgent(aid); } catch (_) {}   // hero runs stay on the current/General stream
    try { if (typeof SFX !== 'undefined' && SFX.click) SFX.click(); } catch (_) {}
    try { if (typeof Chat !== 'undefined' && Chat.prefill) Chat.prefill(directive); } catch (_) {}
  }

  // push the live agent identity (the run agentId + composed system prompt) to the sidecar so any connected
  // messaging channel (Telegram) runs as the SAME agent. Fire-and-forget; a no-op if no channel is connected.
  function syncChannels() {
    try {
      if (!agent) return;
      const ws = (typeof Workstreams !== 'undefined' && Workstreams.active) ? Workstreams.active() : null;
      const provider = (typeof Harness !== 'undefined' && Harness.getProv) ? Harness.getProv() : 'openrouter';
      const reasoningEffort = (typeof Harness !== 'undefined' && Harness.getReasoningEffort) ? Harness.getReasoningEffort() : 'medium';
      const body = {
        agentId: (ws && ws.agentId) || 'agent',
        system: agent.systemPrompt || '',
        agentName: agent.name || '',
        model: (typeof Harness !== 'undefined' && Harness.getModel) ? Harness.getModel() : '',
        provider,
        reasoningEffort
      };
      const key = (typeof Harness !== 'undefined' && Harness.getKey) ? Harness.getKey(provider) : '';
      if (key) body.key = key;
      const baseUrl = (typeof Harness !== 'undefined' && Harness.getBaseUrl) ? Harness.getBaseUrl(provider) : '';
      if (baseUrl) body.baseUrl = baseUrl;
      // every connectable channel gets the same identity push; the sidecar's sync handler no-ops quietly for
      // any channel that isn't configured, so this stays a cheap fan-out (telegram/discord/slack/matrix/signal).
      for (const ch of ['telegram', 'discord', 'slack', 'matrix', 'signal']) {
        fetch('/api/channels/' + ch + '/sync', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        }).catch(() => {});
      }
    } catch (_) {}
  }

  // Stage 2: push the LIVE crew identities to the sidecar so a lead's team.dispatch can run a worker AS itself
  // (its composed system prompt + model) and the lead's prompt can list the crew. Fire-and-forget; called at the
  // few roster-change points (summon / wake / resume / config edit). Base prompts only — the lead's [YOUR CREW]
  // block is injected server-side, so workers never carry a delegate instruction.
  function rosterRole(a) {
    const spec = (a.specialtyId && typeof Specialties !== 'undefined' && Specialties.get) ? Specialties.get(a.specialtyId) : null;
    if (spec) return String(spec.tagline || spec.name || '').slice(0, 120);
    return String(a.purpose || 'general specialist').slice(0, 120);
  }
  // the most recent /api/roster POST. A backend-initiated summon must AWAIT this before acking, so the lead's
  // immediate team.dispatch sees the new worker in agentRoster (the POST is otherwise fire-and-forget → a race).
  let lastRosterPush = Promise.resolve();
  // like the cloudsave mirror, a roster POST used to swallow every failure silently. Lighter treatment than
  // the full backoff loop (the roster is re-derivable from local state and re-pushed constantly): track a
  // single failed flag, warn EXACTLY once on the healthy→failing edge, and let the next persist re-attempt.
  let rosterPushFailed = false;
  // what the station said when it last refused a roster push ({ degraded, stale, behind, error }), null when no answer came —
  // so a reverted control says what actually happened, never "try again once the station is reachable" when it answered
  let rosterRefusal = null;
  // Last accepted roster (agentId -> JSON) for row-by-row merging of pushes from a page behind the station.
  let rosterAccepted = new Map();
  // agents this page means to RAISE to full access on its next roster push although the station never saw them ask-first
  // (onboarding's FULL ACCESS pick: the first push has no accepted row to compare with). GHSA-2hpj #1: see pushRoster.
  const pendingRaise = new Set();
  // fix-sec2 review 7: rows whose wider execution profile the next push asks the desk to confirm (setAgentExecutionProfile)
  const pendingProfileRaise = new Set();
  /* THE STATION KEPT THESE AGENTS ASK-FIRST (GHSA-2hpj #1): a raise it was never asked to confirm (a page booting from a save
     that says FULL ACCESS the station does not hold), or one the Commander did not confirm at the desk. This page's copy
     says so too, so the dossier never shows FULL ACCESS that the runs do not have. */
  /* THE PERMISSION FILES' SEAL (GHSA-2hpj #3): GET /api/permissions carries the station's notices about it (sealed
     once on the upgrade; a file changed outside StarNet and not obeyed). Each one is shown once per page. */
  const shownSealNotices = new Set();
  function showSealNotices(r) {
    const notices = r && r.authoritySeal && Array.isArray(r.authoritySeal.notices) ? r.authoritySeal.notices : [];
    for (const n of notices) {
      const id = String(n && n.kind) + '|' + String(n && n.name || '') + '|' + String(n && n.at || '');
      if (!n || typeof n.text !== 'string' || !n.text || shownSealNotices.has(id)) continue;
      shownSealNotices.add(id);
      // the one-time upgrade notice names every agent whose Full Access was not carried over: a 4-second toast cut at 400
      // characters lost most of the names, and the station holds its notices only until it restarts. So it is shown whole
      // and also kept in the bell (one entry, keyed), where it survives the toast and the restart (2026-11-14).
      const upgrade = n.kind === 'migrated';
      if (typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify(n.text.slice(0, upgrade ? 4000 : 400), (n.kind === 'migrated' || n.kind === 'info') ? 'info' : 'warn',
        undefined, upgrade ? { kind: 'result', key: 'authority-seal-upgrade-' + String(n.at || '') } : undefined);
    }
  }
  // a wider profile a roster push did not ask for: the station kept its own, and so does this page (fix-sec2 review 7)
  function settleClampedProfiles(body, rows) {
    const names = [];
    for (const id of body.profileClamped) {
      const a = agents.get(String(id)) || (agent && agent.id === id ? agent : null);
      const held = (body.profilesHeld && typeof body.profilesHeld[String(id)] === 'string') ? body.profilesHeld[String(id)] : 'station-gear';
      if (a) { a.executionProfile = held; names.push(a.name || a.id); }
      try { const row = JSON.parse(rows.get(String(id))); row.executionProfile = held; rows.set(String(id), JSON.stringify(row)); } catch (_) { /* not a row this push carried */ }
    }
    if (!names.length) return;
    persist();
    if (typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify(names.join(', ') + ' keep' + (names.length === 1 ? 's' : '') + ' the narrower profile — a wider one is chosen in the dossier, where StarNet asks you to confirm it.', 'warn');
  }
  /* THE STATION RESTORED A FULL ACCESS AGENT'S REACH (sidecar restoreFullAccessReach, owner decision 2026-11-20). This page's
     saved copy still said TRUSTED PROJECT; the station kept THIS COMPUTER and named the agent in profilesRestored. Take it:
     the reach, the instructions that state it (approvalClause), the accepted row, and say so once. */
  function settleRestoredProfiles(restored, rows) {
    const names = [];
    for (const id of Object.keys(restored || {})) {
      const to = String(restored[id] || '');
      const a = agents.get(String(id)) || (agent && agent.id === id ? agent : null);
      if (!a || EXECUTION_PROFILE_IDS.indexOf(to) < 0) continue;
      a.executionProfile = to;
      try { a.systemPrompt = composeSystemPrompt(a); if (agent && agent.id === a.id && typeof Chat !== 'undefined' && Chat.setSystem) Chat.setSystem(a.systemPrompt); } catch (_) { /* the next boot recomposes it */ }
      try { const row = JSON.parse(rows.get(String(id))); row.executionProfile = to; rows.set(String(id), JSON.stringify(row)); } catch (_) { /* not a row this push carried */ }
      names.push(a.name || a.id);
    }
    if (!names.length) return;
    persist();
    if (typeof StationUI !== 'undefined') {
      if (StationUI.setRoster) StationUI.setRoster(liveAgents());
      // kept in the bell too (audit 11-22): a 4-second toast is gone before a Commander who looked away reads it, and this
      // changes what an agent may do (the seal upgrade notice moved to the bell for the same reason, 2026-11-14)
      if (StationUI.notify) StationUI.notify(names.join(', ') + (names.length === 1 ? ' reaches' : ' reach') + ' the whole computer again, as Full Access did before 0.15.3. To keep ' + (names.length === 1 ? 'it' : 'one') + ' to its project folders, pick TRUSTED PROJECT in its dossier.', 'info',
        undefined, { kind: 'result', key: 'reach-restored-' + names.join(',') });
    }
    pushRoster();   // the recomposed instructions, and the reach this page now holds
  }
  function settleRefusedRaise(ids, why) {
    const names = [];
    for (const id of (ids || [])) {
      const a = agents.get(String(id)) || (agent && agent.id === id ? agent : null);
      if (a && a.approvalMode === 'full') {
        a.approvalMode = 'ask'; names.push(a.name || a.id);
        // the reach a Full Power pick carried goes back with it (setAgentApproval): the last row the station accepted says
        // what it was. A raise the station clamped inside an accepted push has had its reach settled already (profileClamped).
        try { const row = JSON.parse(rosterAccepted.get(String(id)) || 'null'); if (row && row.executionProfile === 'trusted-project' && a.executionProfile === 'this-computer') a.executionProfile = 'trusted-project'; } catch (_) { /* no accepted row: nothing to put back */ }
      }
    }
    if (!names.length) return;
    persist();
    if (typeof StationUI === 'undefined') return;
    if (StationUI.setRoster) StationUI.setRoster(liveAgents());
    if (StationUI.notify) StationUI.notify(names.join(', ') + (names.length === 1 ? ' still asks' : ' still ask') + ' first — ' + why, 'warn');
  }
  /* S3 — MAKE THE METERS LOAD-BEARING (without gating anything).
     Until now every reader of an agent's stats was a display surface: the level chip, the dossier, /whoami.
     Nothing in the station ACTED on them, so a TRUSTED veteran and a stranger were identical to delegation —
     which is what made the whole leveling system feel cosmetic. This publishes each agent's EARNED track
     record onto the roster, where the sidecar renders it on the lead's team.dispatch briefing, so the lead
     picks a worker on evidence instead of on nothing.

     It INFORMS, it never GATES: no level threshold blocks a dispatch, an unproven agent is simply described
     without a track line (Xp.credential returns '' until something is actually earned), and the Commander can
     still hand any work to anyone. The sandbox law holds.

     WHY HERE AND NOT IN THE CACHED SYSTEM PROMPT: the plan originally aimed this at rosterClause(), but that
     line is baked into the stored a.systemPrompt and needs a recomposeOrchestrators() to refresh — the
     documented cached-prompt trap (see the note above rosterClause). The sidecar's [ORCHESTRATION] briefing is
     rebuilt from the roster on EVERY run instead, so it is the same list the lead actually picks from with
     none of the staleness risk. Duplicating a slow-moving copy into the cached prompt as well would buy
     nothing and add a second thing to keep in sync, so it is deliberately not done. */
  function rosterTrack(a) {
    if (!a || typeof Xp === 'undefined' || !Xp.credential || !a.stats) return '';
    try { return Xp.credential(a.stats).text || ''; } catch (_) { return ''; }
  }
  function pushRoster() {
    try { if (typeof restateAccess === 'function') restateAccess();
      // A PINNED row with no provider of its own pairs its model with the STATION DEFAULT's provider (the Overseer's, the
      // focusWire rule), never the global wire — that is the focused agent's pin, and stamping it sent other agents' runs to
      // it (#24). An UNPINNED crew row (no model) carries NO provider: it follows the station default on every surface, and a
      // stamped provider only went stale the moment the station switched (run-wire-resolver lane; sidecar/run-wire.js). The
      // Overseer's row always keeps its provider: that IS the station's provider choice, model or not.
      const fallbackProv = stationDefaultWire().provider || ((typeof Harness !== 'undefined' && Harness.getProv) ? Harness.getProv() : 'openrouter');
      const list = liveAgents().map(a => ({ agentId: a.id, system: a.systemPrompt || '', name: a.name || a.id, model: a.model || '', provider: (a.model || a.id === 'agent') ? (a.provider || fallbackProv) : '', role: rosterRole(a), approvalMode: (a.approvalMode === 'full' ? 'full' : 'ask'), executionProfile: executionProfileOf(a),
        track: rosterTrack(a),    // S3: this agent's EARNED track record, so the lead's dispatch briefing can pick on evidence (see rosterTrack)
        workshop: !!a.workshop,   // W3: the away-build grant travels with the roster so the consent broker can honor it
        skills: Array.isArray(a.skills) ? a.skills : [], reasoningEffort: a.reasoningEffort || null, ...(a.effortChoice ? { effortChoice: a.effortChoice } : {}), ...effortSourceOf(a) }));   // #4: each agent's OWN provider; Class Loadouts S1: per-agent skill package + applied effort; W3.3: its marker (switch on only)
      // P1.1 (UPDATE_STATE_SAFETY_AUDIT): stamp a freshness `updatedAt` so the sidecar can refuse a STALE push (a
      // background tab / out-of-sync frontend whose roster is older than what the store already accepted). The
      // sidecar records the stamp of the last accepted write and 200s { ok:false, stale:true } on an older one;
      // a legacy stamp-less push still writes as before (backward compatible). Date.now() is monotonic-enough for
      // this last-write anti-clobber (mirrors save.js's own updatedAt stamp).
      // saveRevision/saveClient (save-latch-kill): the station revision this crew view is built on and the window it writes as,
      // so the station refuses a roster from a window behind it (another window or a merge wrote since) instead of letting
      // the newest page clock win (sidecar handleRoster's revision check)
      // rosterBase: the rows of the last accepted push and the ones changed since — a page behind the station is merged with it
      const rows = new Map(list.map(r => [r.agentId, JSON.stringify(r)]));
      const rosterBase = { known: Array.from(rosterAccepted.keys()), changed: list.filter(r => rosterAccepted.get(r.agentId) !== rows.get(r.agentId)).map(r => r.agentId) };
      const base = (typeof CloudSave !== 'undefined' && CloudSave.revision && CloudSave.writerId) ? { saveRevision: CloudSave.revision(), saveClient: CloudSave.writerId(), rosterBase } : {};
      /* RAISING AN AGENT TO FULL ACCESS (GHSA-2hpj #1): a row this page last pushed ask-first and now pushes FULL ACCESS (or one
         onboarding picked FULL ACCESS for) is a raise this page asks for by name (`raise`); the station refuses it until the
         Commander confirms it at the desk, which the hardened fetch (harness.js) shows and replays. A push that names no raise
         cannot raise anyone: the station keeps those agents ask-first and names them in `clamped` (settleRefusedRaise). */
      const wasFull = id => { const row = rosterAccepted.get(id); try { return !!row && JSON.parse(row).approvalMode === 'full'; } catch (_) { return false; } };
      const raise = list.filter(r => r.approvalMode === 'full' && (pendingRaise.has(r.agentId) || (rosterAccepted.has(r.agentId) && !wasFull(r.agentId)))).map(r => r.agentId);
      pendingRaise.clear();
      const raiseProfile = list.filter(r => pendingProfileRaise.has(r.agentId)).map(r => r.agentId);
      pendingProfileRaise.clear();
      /* KEEPING FULL ACCESS THROUGH AN EDIT (fix-sec2 review2 #6): the station keeps a FULL ACCESS agent at Full Access through a
         change to what drives it (its instructions, model, provider, skills) only when the push asks and the Commander
         confirms at the desk; otherwise it asks first from then on. A FULL ACCESS row this page changed since its last
         accepted push (or its first push, after an update that changed how prompts are composed) asks; the station asks the
         desk only when what drives the agent really changed, never for the crew line or what it learned. */
      const keepFull = list.filter(r => r.approvalMode === 'full' && raise.indexOf(r.agentId) < 0
        && (!rosterAccepted.has(r.agentId) || (wasFull(r.agentId) && rosterBase.changed.indexOf(r.agentId) >= 0))).map(r => r.agentId);
      lastRosterPush = fetch('/api/roster', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ agents: list, updatedAt: Date.now() }, base, raise.length ? { raise } : {}, raiseProfile.length ? { raiseProfile } : {}, keepFull.length ? { keepFull } : {})) })
        .then(async r => {
          // the station's own name for its refusal (X-StarNet-Code): an unconfirmed raise is the desk's answer, never a lost station
          let deskCode = '';
          try { deskCode = String((r && r.headers && typeof r.headers.get === 'function' && r.headers.get('X-StarNet-Code')) || ''); } catch (_) { deskCode = ''; }
          if (deskCode === 'desk_confirm_required' || deskCode === 'desk_only' || deskCode === 'desk_locked') {
            let refusal = null;
            try { refusal = await r.clone().json(); } catch (_) { refusal = null; }
            rosterRefusal = { desk: deskCode, error: String((refusal && refusal.error) || '') };
            // only the agents the dialog asked about go back to ask-first. The station keeps a Full Access agent through
            // every window change and ignores keepFull (0.15.4), so a refusal is never about those: lowering them here took
            // Full Access from an agent the Commander was not asked about (the 0.15.4 audit, S5).
            settleRefusedRaise(raise, rosterRefusalWords()); if (typeof restateAccess === 'function') restateAccess();
            throw new Error('roster refused: desk confirmation');
          }
          if (r && r.ok === false) throw new Error('roster HTTP ' + r.status);
          // EL-11: even HTTP 200 can be a refusal (degraded workspace or stale stamp). Retry a failed push
          // on the next persist with a fresh stamp and latch the degraded verdict for the save dot.
          let body = null;
          try { body = await r.json(); } catch (_) { body = null; }
          if (body && typeof body === 'object' && body.ok === false) {
            if (body.degraded === true && typeof CloudSave !== 'undefined' && CloudSave.markDegraded) CloudSave.markDegraded();
            rosterRefusal = { degraded: body.degraded === true, behind: body.behind === true, stale: body.stale === true, error: String(body.error || '') };
            throw new Error('roster refused: ' + (body.error || (body.stale ? 'stale push' : 'unknown')));
          }
          rosterAccepted = rows; rosterRefusal = null;
          if (body?.ok && (rosterBase.changed.length || rosterBase.known.length !== rows.size))
            globalThis.document?.getElementById?.('rt-list')?.dispatchEvent?.(new Event('starnet:roster-saved'));
          if (body && Array.isArray(body.clamped) && body.clamped.length) {
            for (const id of body.clamped) { try { const row = JSON.parse(rows.get(String(id))); row.approvalMode = 'ask'; rows.set(String(id), JSON.stringify(row)); } catch (_) {} }
            settleRefusedRaise(body.clamped, 'Full Access is turned on in the dossier, where StarNet asks you to confirm it.');
          }
          if (body && Array.isArray(body.profileClamped) && body.profileClamped.length) settleClampedProfiles(body, rows);
          if (body && body.profilesRestored && typeof body.profilesRestored === 'object') settleRestoredProfiles(body.profilesRestored, rows);
          if (rosterPushFailed) { rosterPushFailed = false; try { console.info('[roster] sidecar roster sync recovered.'); } catch (_) {} if (typeof StationUI !== 'undefined' && StationUI.recheckAccess) StationUI.recheckAccess(); }
          if (typeof restateAccess === 'function' && restateAccess()) pushRoster(); return true;   // the station kept a narrower access than this push stated
        })
        .catch(e => {
          if (!/^roster refused/.test(String(e && e.message))) rosterRefusal = null;   // no answer: nothing the station said
          if (!rosterPushFailed) { rosterPushFailed = true; try { console.warn('[roster] sidecar roster sync failed; will retry on next persist. Local roster is intact.'); } catch (_) {} }
          return false;
        });
      return lastRosterPush;
    } catch (_) { return Promise.resolve(false); }
  }

  // BACKEND-INITIATED SUMMON (crew.summon.request): the orchestrator's team.summon tool asked the station to
  // create a worker for the Commander. Run the SAME summonAgent() the Recruitment Bay uses (single source of
  // truth — sprite, workstream, system prompt, roster push), resolving the new id ONLY AFTER the roster POST
  // lands so the lead's immediate team.dispatch finds the worker. Returns null if it couldn't summon.
  async function summonForRequest(ev) {
    ev = ev || {};
    // a known built-in class id (researcher/engineer/…) seeds the full specialty (purpose + manual + skin); a
    // freeform name makes a custom specialist. Event fields always win over the class defaults.
    let base = (ev.specId && typeof Specialties !== 'undefined' && Specialties.get) ? Specialties.get(ev.specId) : null;
    const spec = Object.assign({}, base || {}, {
      id: ev.specId || (base && base.id) || undefined,
      name: ev.name || (base && base.name) || undefined,
      skin: ev.skin || (base && base.skin) || undefined,
      persona: ev.persona || (base && base.persona) || undefined,
      purpose: ev.purpose || (base && base.purpose) || undefined
    });
    // desk:true — this summon IS the answer to "create me an agent", so the worker arrives with the one
    // per-agent prop it needs to sit and work. See summonAgent: the seed is that agent's desk and nothing
    // else; the Commander can move or reclaim it in BUILD MODE like any placed prop.
    let a = null;
    // W3.4: a lean summon's tier pick reads the base provider's cached catalog: warm it first (a no-op while the switch is off)
    if (crewDefaultsOn() && typeof ModelDock !== 'undefined' && ModelDock.catalog) { try { await ModelDock.catalog(); } catch (_) {} }
    try { a = summonAgent(spec, { activate: false, desk: true }); } catch (_) { a = null; }
    if (!a) return null;
    let rosterLanded = false;
    try { rosterLanded = (await lastRosterPush) === true; } catch (_) {}
    if (!rosterLanded) return null;   // fail closed: never tell the Commander it can dispatch an unregistered worker
    // READ BACK what actually landed, so the ack can tell the lead where the desk is. Deliberately a PURE
    // read (propsByAgent), never a second ensureWorkstation call: re-running the seeder here could place a
    // desk AFTER summonAgent's persist() — a floor change that would not be saved until the next write.
    // Blank when nothing was placed, and the tool then says nothing about a desk.
    let deskWhere = '';
    try {
      const mine = (station && station.propsByAgent) ? station.propsByAgent(a.id) : [];
      const seat = mine.find(p => station.capForProp && station.capForProp(p.t) === 'computer');
      if (seat) { const at = station.roomAt(seat.x, seat.y), rm = typeof RoomScope !== 'undefined' && RoomScope.nameRecord ? RoomScope.nameRecord(station, at) : station.roomById ? station.roomById(at) : null; deskWhere = (rm && rm.name) ? String(rm.name) : 'the station'; }
    } catch (_) { deskWhere = ''; }
    return { agentId: a.id, desk: deskWhere };
  }

  /* THE IDLE HYDRATION PASS (save v7, history by reference). A session saved with runs it names by row id boots holding only the reference.
     Opening one reads its rows back (Chat.load → hydrateHistory); this reads the rest in the background, the most recently active first,
     HYDRATE_PER_TICK sessions a tick, so the rail, search and every command meet whole conversations without anyone opening them. It never
     competes with work: while ANY run is live on this page it reads nothing and a run that begins mid-tick ends the tick after the session
     in hand. A session the station could not return all of is not asked again at once (5 s, then a doubling wait: a station still settling after a restart kept a chat out of search for a minute), so it cannot starve the sessions
     behind it, and a station that does not answer pauses the whole pass. It stops itself when nothing is left packed. */
  const HYDRATE_PER_TICK = 20, HYDRATE_BACKOFF_MS = 5000, HYDRATE_BACKOFF_MAX_MS = 15 * 60000, HYDRATE_PAUSE_MS = 30000;
  const hydrationRetry = new Map();   // session id -> { at, wait }: when a session the station could not return all of may be asked for again
  let hydrationLoop = null, hydrationWorked = true, hydrationPausedUntil = 0, hydrationTicking = false;
  async function hydrateTick() {
    if (hydrationTicking || typeof Workstreams === 'undefined' || !Workstreams.pendingHydration || typeof Chat === 'undefined' || !Chat.hydrateHistory) return false;   // (PollGate abandons a beat past its deadline and starts the next: a slow tick is never joined by a second)
    const live = () => typeof Channels !== 'undefined' && Channels.anyBusy && Channels.anyBusy();
    const now = Date.now();
    if (live() || now < hydrationPausedUntil) return false;
    const due = Workstreams.pendingHydration().filter(id => { const r = hydrationRetry.get(id); return !r || r.at <= now; }).slice(0, HYDRATE_PER_TICK);
    let read = 0;
    hydrationTicking = true;
    try {
      for (const id of due) {
        if (live()) break;
        const w = Workstreams.get(id);
        if (!w || !Workstreams.needsHydration(w)) continue;
        const got = await Chat.hydrateHistory(w, { windowMs: 20000 });
        read++;
        if (got.complete || got.stale) hydrationRetry.delete(id);
        else {
          const prior = hydrationRetry.get(id), wait = Math.min(HYDRATE_BACKOFF_MAX_MS, prior ? prior.wait * 2 : HYDRATE_BACKOFF_MS);
          hydrationRetry.set(id, { at: Date.now() + wait, wait });
        }
        if (got.silent) { hydrationPausedUntil = Date.now() + HYDRATE_PAUSE_MS; break; }   // the station is not answering: ask nothing more for a while
      }
    } finally { hydrationTicking = false; }
    if (read && typeof renderRail === 'function') renderRail();
    if (read && typeof renderSessionSearch === 'function' && el('ws-search')?.value.trim()) renderSessionSearch();
    return read > 0;
  }
  function armHistoryHydration() {
    armSealSweep();   // the other idle pass: a page that has just read a save proves nothing until it asks (below)
    if (hydrationLoop || typeof Workstreams === 'undefined' || !Workstreams.pendingHydration || !Workstreams.pendingHydration().length) return false;
    const beat = async () => {
      hydrationWorked = await hydrateTick();
      if (!Workstreams.pendingHydration().length && hydrationLoop) { hydrationLoop.stop(); hydrationLoop = null; }
    };
    const ms = () => hydrationWorked ? 1500 : 10000;
    if (typeof PollGate !== 'undefined' && PollGate.every) hydrationLoop = PollGate.every(beat, { ms, gap: true, immediate: false });
    else { let timer = setInterval(beat, 5000); hydrationLoop = { stop: () => clearInterval(timer) }; }
    return true;
  }

  /* THE SEAL SWEEP (save v7, history by reference). A save names a row instead of repeating it only for a row this page has PROVED the
     station holds, and a page that has just read a save has proved nothing: its seals are page memory. The rows a session saved inline
     (every row of a v6 save, a last run's rows) are proved the way a hydration reads packed ones — by asking the station for them
     (POST /api/transcript/rows) — SWEEP_IDS ids across at most SWEEP_STREAMS sessions a tick, the most recently active first. It runs only
     while the page is idle (nothing while ANY run is live), keeps no cursor (every tick asks the page what is still unproven, so a reload
     resumes where the page left off and nothing is stored), changes no conversation (a row that no longer equals what the station holds
     simply stays inline) and saves once it has proved something, so the shorter save lands. A row with no row id is never asked about:
     nothing is matched by content. It stops itself when nothing is left to ask. */
  const SWEEP_IDS = 1000, SWEEP_STREAMS = 50, SWEEP_PAUSE_MS = 30000, SWEEP_SAVE_MS = 10000;
  let sweepLoop = null, sweepWorked = true, sweepPausedUntil = 0, sweepTicking = false, sweepSavedAt = 0;
  const sweepLeft = () => typeof Workstreams !== 'undefined' && !!Workstreams.sealCandidates && Workstreams.sealCandidates({ any: true }).length > 0;
  async function sealSweepTick() {
    if (sweepTicking || typeof Workstreams === 'undefined' || !Workstreams.sealCandidates || typeof Chat === 'undefined' || !Chat.sealRows) return false;
    const live = () => typeof Channels !== 'undefined' && Channels.anyBusy && Channels.anyBusy();
    if ((live() && !(typeof CloudSave !== 'undefined' && CloudSave.savePressure && CloudSave.savePressure())) || Date.now() < sweepPausedUntil) return false;   // GH #207: under save pressure (cloudsave.js pressureOf) it runs while runs are live
    const batch = Workstreams.sealCandidates({ maxIds: SWEEP_IDS, maxStreams: SWEEP_STREAMS });
    if (!batch.length) return false;
    sweepTicking = true;
    let got;
    try { got = await Chat.sealRows(batch); } finally { sweepTicking = false; }
    if (got.silent) sweepPausedUntil = Date.now() + SWEEP_PAUSE_MS;   // the station is not answering: ask nothing more for a while
    if (got.sealed && typeof persist === 'function' && (Date.now() - sweepSavedAt >= SWEEP_SAVE_MS || !sweepLeft())) { sweepSavedAt = Date.now(); persist(); }
    return got.asked > 0;
  }
  function armSealSweep() {
    if (sweepLoop || !sweepLeft()) return false;
    const beat = async () => {
      sweepWorked = await sealSweepTick();
      if (!sweepLeft() && sweepLoop) { sweepLoop.stop(); sweepLoop = null; }
    };
    const ms = () => sweepWorked ? 1500 : 10000;
    if (typeof PollGate !== 'undefined' && PollGate.every) sweepLoop = PollGate.every(beat, { ms, gap: true, immediate: false });
    else { let timer = setInterval(beat, 5000); sweepLoop = { stop: () => clearInterval(timer) }; }
    return true;
  }

  let unsubscribeStationSave = null;
  let stationSaveQueued = false;
  function watchStationSave() {
    if (unsubscribeStationSave) unsubscribeStationSave();
    const watched = station;
    unsubscribeStationSave = watched.onChange(() => {
      if (stationSaveQueued) return;
      stationSaveQueued = true;
      // Coalesce the synchronous mutations of one gesture (e.g. place + assign a desk),
      // but save before the next browser event. Do not wait for SAVE & EXIT or a chat turn.
      queueMicrotask(() => {
        stationSaveQueued = false; persist();
        // a desk that just landed (a WHO SITS HERE chip, PLACE ITS DESK, the overseer's station op) retires the open
        // COMMS "nowhere to sit" line now, not only when BUILD MODE closes: it is a derived floor claim (chat.js re-reads it)
        if (typeof Chat !== 'undefined' && Chat.retireDeskPrompt) { try { Chat.retireDeskPrompt(); } catch (_) {} }
      });
    });
  }

  /* THE MERGE NOTICES, worded only from what the station answered (cloudsave mergeNotice / onMerged):
     • inSession — another window saved past this one while it was open; its saves are merged three-way into the station file
       (sidecar/save-merge.js): what it changed lands, what only the other window changed stays, and turns both windows added
       to one session are all kept (mergeHistory); a counter keeps both additions and a stamp the later, but where both
       changed the same setting, name or crew field this window's change wins (merge3 `overrode`, which is not named; the
       crew's growth stats come from the newer side, so the notice says 'you changed'). Its view does not show the other
       window's changes until it is reloaded. Changes the station could not take (a session or crew member another window
       deleted) are named, with the copy of this window's save kept beside the station.
     • reentered — the same, for a window whose base was not known: merged on the boot merge's rules (sessions only) and
       reopened on the station file — its crew, settings and floor changes are NOT in the station file, only in the kept copy.
     • otherwise the boot merge of a reopening window's unsent save (cloudsave reconcile → POST /api/save/adopt). */
  let mergeListenerWired = false;
  function mergeNoticeLine(merge) {
    const count = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
    const n = count(merge.added) + count(merge.extended) + count(merge.copied), s = k => k === 1 ? '' : 's';
    if (merge.inSession) {
      const lost = Array.isArray(merge.lost) ? merge.lost : [];
      const head = merge.first
        ? 'Another window also saved. Where you changed the same setting, name or crew detail in both, this window’s version is used. What only the other window changed stays, and messages added in both are all kept. Reload to see its changes.'
        : '';
      if (!lost.length) return head;
      const names = lost.slice(0, 3).map(x => '“' + String(x.name || x.id).slice(0, 40) + '”').join(', ') + (lost.length > 3 ? ' and ' + (lost.length - 3) + ' more' : '');
      return lost.length + ' change' + s(lost.length) + ' from this window could not go into the station file, because another window deleted ' + names + '.'
        + (merge.kept ? ' This window’s whole save is kept beside the station as ' + merge.kept + '.' : '') + (head ? ' ' + head : '');   // what was lost first: a long card is cut at its end
    }
    if (merge.threeWay) {
      // a reopening window's unsent save merged three-way from its journal's own merge description (cloudsave writeSide)
      const lost = Array.isArray(merge.lost) ? merge.lost : [];
      const names = lost.slice(0, 3).map(x => '“' + String(x.name || x.id).slice(0, 40) + '”').join(', ') + (lost.length > 3 ? ' and ' + (lost.length - 3) + ' more' : '');
      return (merge.unchanged ? '' : 'Your unsent changes from last time were merged into the station file.')
        + (lost.length ? (merge.unchanged ? '' : ' ') + lost.length + ' change' + s(lost.length) + ' from last time could not go into the station file, because another window deleted ' + names + '.' + (merge.kept ? ' This window’s whole save is kept beside the station as ' + merge.kept + '.' : '') : '');
    }
    if (merge.reentered) {
      return merge.base === 'window'
        ? 'Another window saved station changes while this one was open. This window’s newest changes are in the station file' + (n ? ', with ' + n + ' session' + s(n) + ' only the station file held' : '') + ', and it reopened on it. The station file from before is kept as ' + (merge.backup || 'a backup beside it') + '.'
        : 'Another window saved station changes while this one was open, so this window reopened on the station file' + (n ? ' with ' + n + ' session' + s(n) + ' from this window added' : '') + '. Its other unsent changes (crew, settings, floor, renames) are not in the station file' + (merge.kept ? ': this window’s whole save is kept beside it as ' + merge.kept : '') + '.';
    }
    return merge.late
      ? 'Your unsent changes from last time were merged into the station file before this window opened. The station file from before is kept beside it.'
      : merge.base === 'window'
      ? 'Your newest changes from last time had not reached the station file; they are in it now' + (n ? ', with ' + n + ' session' + s(n) + ' only the station file held' : '') + '. The station file from before is kept as ' + (merge.backup || 'a backup beside it') + '.'
      : 'The station file was kept over this window’s unsent changes from last time' + (n ? ', with ' + n + ' session' + s(n) + ' from this window added' : '') + '. This window’s whole save is kept beside it' + (merge.kept ? ' as ' + merge.kept : '') + '.';
  }

  let saveFailureNotified = false;
  function persist() {
    if (!agent) return false;
    // the save ROOT is ALWAYS the hero ('agent'), never the transiently-FOCUSED crew member — otherwise a
    // persist while a summoned agent is focused would overwrite the hero identity and corrupt resume.
    const hero = agents.get('agent') || agent;
    const stationStats = (typeof XpStore !== 'undefined') ? XpStore.stationStats() : undefined;
    // persist the provider so a codex agent resumes without a key prompt after a wipe/origin-reset. Like the root, it is
    // the STATION's (the hero's), never the focused crew member's pin — a saved pin reloaded as the station provider (#24).
    const prov = (hero && hero.provider) || ((typeof Harness !== 'undefined' && Harness.getProv) ? Harness.getProv() : undefined);
    const reasoningEffort = agent !== hero ? hero.reasoningEffort || undefined :
      (typeof Harness !== 'undefined' && Harness.getReasoningEffort) ? Harness.getReasoningEffort() : undefined;
    const profile = (typeof ProfileStore !== 'undefined') ? ProfileStore.serialize() : undefined;
    const worksignal = (typeof WorkSignalStore !== 'undefined') ? WorkSignalStore.serialize() : undefined;   // the capability-usage histogram (adaptive recruitment)
    const roster = liveAgents();
    const dossier = (typeof DossierStore !== 'undefined') ? DossierStore.serialize() : undefined;   // the station-wide Commander model
    // _saveClient: the window whose work this is (CloudSave.writerId), in the browser cache too, so a reopened window can
    // prove a cached save left behind by a crash is that window's newer work (cloudsave reconcile)
    const saveState = Object.assign({ _saveDirty: true, _saveRevision: typeof CloudSave !== 'undefined' && CloudSave.revision ? CloudSave.revision() : 0, _saveClient: typeof CloudSave !== 'undefined' && CloudSave.writerId ? CloudSave.writerId() : undefined, agent: hero, agents: roster.length > 1 ? roster.map(serializeAgentLite) : undefined, usage: Harness.totals(), prov, reasoningEffort, reasoningMigrated: '0125' /* = REASONING_MIGRATION; a literal so persist() also runs when lifted alone */, station: station ? station.serialize() : undefined, stationStats, profile, worksignal, dossier }, Workstreams.serialize());
    // #121 WRITE-THROUGH: build the envelope ONCE and always queue it for the station file. The browser cache holds the
    // whole save under one key and refuses it past the browser's per-site cap; gating the station file on that write
    // froze BOTH copies at the first failure, so every restart reverted the station.
    const envelope = Save.envelope ? Save.envelope(saveState) : saveState;
    const doc = Save.write(envelope);
    // raw: the exact string Save.write just produced for this envelope, so CloudSave clones it with one parse instead of a
    // second whole-save stringify (idle CPU piece 3, 2026-10-20)
    const raw = Save.takeWriteRaw ? Save.takeWriteRaw() : null;
    if (typeof CloudSave !== 'undefined') CloudSave.push(doc || envelope, { cacheFailed: !doc, cacheError: doc ? null : (Save.writeError ? Save.writeError() : null), raw });   // durable write-through to the sidecar (debounced, best-effort)
    if (rosterPushFailed) pushRoster();   // a prior roster POST failed — retry it opportunistically on this persist
    if (!doc) {
      // #121: the cache refused this save (the browser's per-site cap). It was queued for the station file above; the save
      // light tracks the station file's confirmation. Freeing disk space never helps, so the notice no longer asks for it.
      const why = (!Save.writeQuotaFull || Save.writeQuotaFull()) ? 'Browser storage for this window is full (a browser limit — freeing disk space will not help).' : 'Browser storage refused this window’s save.';
      if (!saveFailureNotified && typeof StationUI !== 'undefined') StationUI.notify(why + ' Station changes now go to the station file only; the ● save light in the top bar says whether your latest change is confirmed there.', 'warn', undefined, { kind: 'alert', key: 'save-failed' });
      saveFailureNotified = true;
      // repaint the light NOW (no green flash: nothing reached the cache) — waiting for its 1 s tick left "autosave" or
      // "confirmed in the station file" showing for a change the station file has not confirmed yet (live proof 10-15)
      if (typeof StationUI !== 'undefined' && StationUI.refreshSave) StationUI.refreshSave();
      return false;
    }
    saveFailureNotified = false;
    if (typeof StationUI !== 'undefined') StationUI.flashSave();
    return true;
  }

  /* ---------- connect screen ---------- */
  // Only the selected provider supplies the visible catalog. Mark offline suggestions explicitly.
  let genesisModels = [];
  let genesisOffline = false;
  // A refreshed catalog can replace the untouched default, never a user choice.
  let genesisAutoFill = '';
  // The newest list asked for owns the field, the count and the chips: the OPENAI card can have two in flight (the API's and
  // the ChatGPT account's), and the slower one used to paint over the other.
  let genesisLoad = 0;
  // What the newest list was asked with: the card, and the key or address in its box ("codex" = the ChatGPT sign-in).
  let genesisFrom = '';
  const genesisRoute = () => onChatGPT() ? 'codex' : [pickedProvider, el('in-key') ? el('in-key').value.trim() : '', el('in-base-url') ? el('in-base-url').value.trim() : ''].join(' ');
  // A list is asked for. A name setup filled in from another route's list (a key pasted since, a sign-in finished) goes now, not
  // when the answer lands: a WAKE pressed meanwhile finds the field empty and reads this route's list (modelForWake).
  function askList(route) {
    const inp = el('in-model');
    if (inp.value && inp.value === genesisAutoFill && genesisFrom !== route) { inp.value = genesisAutoFill = ''; updateHint(); }
    genesisFrom = route;
    return ++genesisLoad;
  }
  /* Can this provider be asked for its models yet? Before it can, StarNet names none: it would be this build's word, and it
     ages (the OPENAI card offered GPT-5.5 for ten weeks after OpenAI retired it for ChatGPT sign-ins). */
  function modelsReadable(provider, typedKey) {
    const p = normalizeProviderId(provider);
    if (p === 'starnet') return starnetLinked;
    if (isOAuthProviderId(p)) return !!oauthConnected[p];
    if (p === 'custom') return !!(el('in-base-url') && el('in-base-url').value.trim());   // its address is what connects it
    return p === 'openrouter' || !providerNeedsKey(p) || !!typedKey || !!(Harness.hasStoredCredential && Harness.hasStoredCredential(p));
  }
  // The OPENAI card has two doors: a typed key lists the API's models, a ChatGPT sign-in that account's own. The same
  // order WAKE uses to choose the route.
  const onChatGPT = () => pickedProvider === 'openai' && codexConnected && !(el('in-key') && el('in-key').value.trim());
  // what an empty catalog says, in the dialog and under the field
  const noModelsLine = () => !genesisOffline ? 'loading your models…' : pickedProvider === 'ollama' ? 'no models found in Ollama'
    : modelsReadable(pickedProvider, el('in-key') ? el('in-key').value.trim() : '') ? 'type a model name' : 'your models are listed once you connect';
  function loadPickedModels() {
    if (isOAuthProviderId(pickedProvider)) return loadOAuthModels(pickedProvider);
    return onChatGPT() ? loadCodexModels() : loadModels(pickedProvider);
  }
  /* Why this page's keyed /api calls are refused, in one short phrase ('' = they are not, as far as the page knows).
     A page the station KEPT its key from (Harness.tokenWithheld: it could not prove this browser runs as the owner's OS
     user, sidecar/peerowner.js) is checked FIRST: it is not a restarted station (review threads-backend-05 /
     sidecar-index-06). A reload re-runs the check, so it is offered only for a transient reason
     (Harness.tokenWithheldRetryable: the lookup failed or the connection could not be traced), before the hatch that
     turns the check off; for another account it would re-run the same failing check, so it is never offered. */
  function refusedPageLine() {
    if (Harness.tokenWithheld && Harness.tokenWithheld()) {
      return 'this browser was not verified as running under your own user account, so StarNet won’t take commands from it — '
        + (Harness.tokenWithheldRetryable && Harness.tokenWithheldRetryable() ? 'reload this page to run the check again; if it keeps failing and it is yours, ' : 'if it is yours, ')
        + 'restart StarNet with STARNET_TRUST_LOCAL_PEERS=1';
    }
    if (Harness.sessionStale && Harness.sessionStale()) return 'the station restarted; reload this page';
    return '';
  }
  /* #39: did the station's GATE refuse this page's key — one from before a restart that Harness's in-place recovery could not
     replace, or none at all? Read through the ONE reading of a refused reply (Harness.classifyApiFailure: the gate's own code;
     the bare status only from a station that names no refusal). A route's own 403 is not one. Only then is a reload this
     page's way back: the boot path re-reads its key and re-runs every gate. */
  function gateRefusedPage(reply) {
    const f = Harness.classifyApiFailure ? Harness.classifyApiFailure(reply) : null;
    return !!(f && (f.staleSession || f.tokenWithheld));
  }
  let agyCatalog = 0;
  async function loadModels(provider) {
    const p = normalizeProviderId(provider || pickedProvider);
    if (p !== normalizeProviderId(pickedProvider)) return;   // a sign-in that finished after the Commander moved on asks for nothing
    const ticket = p === 'antigravity' ? ++agyCatalog : 0, turn = askList(genesisRoute());
    const countEl = el('model-count'), inp = el('in-model');
    el('model-hint').textContent = 'loading model catalog…';
    // StarNet credit's picks are read from the cloud's tier list (modelPicksFor). It is asked for BESIDE the catalog and
    // read after it: the sidecar answers within its own 4s bound and never errors, so it cannot strand the catalog.
    const tiersAsked = p === 'starnet' ? loadGenesisTiers() : null;
    const typedKey = providerUsesKeyBox(p) && el('in-key') ? el('in-key').value.trim() : '';   // GH #208: the list may need the key WAKE has not saved yet
    const list = await Harness.listModels(p, typedKey ? { key: typedKey } : undefined);
    const tiers = tiersAsked ? await tiersAsked : null;
    if (turn !== genesisLoad || p !== normalizeProviderId(pickedProvider)) return;
    // Only use the connected account’s live list for Antigravity.
    if (p === 'antigravity' && ticket !== agyCatalog) return;
    const picks = modelPicksFor(p, list, tiers);
    // an empty field, or one still holding the default an earlier load filled (genesisAutoFill): never a model the
    // Commander picked, typed or saved
    const fillable = !inp.value || inp.value === genesisAutoFill;
    let defId = (picks[0] && picks[0].id) || ModelPicks.first(p, list);
    if (p === 'antigravity' && list.length) defId = list[0].id;
    // A LOCAL catalog is exactly what is installed: a name of ours prefilled over it woke the agent on a model that does
    // not exist and failed its first run. Default to an installed model — one Ollama says can call tools.
    if (p === 'ollama' && list.length) {
      const usable = list.find(m => m && m.supportsTools !== false) || list[0];
      if (usable && usable.id) defId = usable.id;
    }
    // A CUSTOM endpoint's live catalog is likewise exactly what it serves (GH #208: Hermes Agent lists only hermes-agent).
    if (p === 'custom' && list.length) {
      const served = list.find(m => m && m.fallback !== true && m.supportsTools !== false) || list.find(m => m && m.fallback !== true);
      if (served && served.id) defId = served.id;
    }
    if (list.length) {
      genesisModels = list; genesisOffline = false;
      countEl.textContent = '(' + list.length + (p === 'antigravity' ? ' on your plan)' : ' in catalog)');
      if (fillable) inp.value = genesisAutoFill = defId;   // DEFAULT-FILL from the provider's own list (matches the Codex path)
      // Retire the "loading models…" placeholder once the catalog resolves — a default-filled field must not keep
      // asserting "loading" as its accessible name.
      inp.placeholder = p === 'antigravity' ? 'Search Antigravity models' : defId ? 'search models — e.g. ' + defId : 'search models';
    } else if (p === 'antigravity') {
      genesisModels = []; genesisOffline = true;
      countEl.textContent = '(no models available)';
      inp.placeholder = 'Check your Antigravity connection';
    } else {
      // No list, so no suggestion: the field stays empty and no chip is drawn. Not connected yet = there is nothing to
      // read, and the row says so. Connected but unreadable (offline, or a refused key) = the offline names,
      // MARKED, are there to browse; any name can still be typed, and WAKE reads the list once more before it falls back to
      // one (modelForWake).
      showNoModels(p, modelsReadable(p, typedKey), fillable);
    }
    // the chip row was drawn before this catalog arrived: draw it from the picks the field was just filled from (an
    // offline catalog is an empty list here, so there is no row)
    buildModelPicks(list, tiers);
    if (el('model-pop') && !el('model-pop').hidden) renderModelPop();   // live-refresh an open popover after a provider switch
    // OLLAMA status = the catalog truth for this machine: a non-empty live list IS "ollama detected"; an empty one
    // is the same answer for "not installed", "not running" and "no model pulled", so its line claims none of the three.
    if (p === 'ollama' && pickedProvider === 'ollama') {
      const os = el('ollama-status');
      if (os) {
        os.textContent = list.length
          ? '● ollama detected on this machine · ' + list.length + ' local model' + (list.length === 1 ? '' : 's') + ' ready'
          : '○ no ollama models found yet — start ollama and pull a model, and it will show up here. not installed? get it from ollama.com';
      }
    }
    updateHint();
  }

  // The setup screen with no list to suggest from (see loadModels). `readable` = the provider is connected and its list failed.
  function showNoModels(p, readable, fillable) {
    const inp = el('in-model'), refused = refusedPageLine();
    genesisModels = readable ? (ModelPicks.OFFLINE[p] || []).map(id => ({ id, name: id, fallback: true })) : [];
    genesisOffline = true;
    // Ollama answers the same empty list for "none installed" and "not running"; a provider with a key does for "offline" and
    // "refused", so the line names the one thing to check (WAKE's key check then says which it was)
    const unread = p === 'ollama' ? '(no models found in Ollama)' : p === 'custom' ? '(this address lists no models — type one)' : providerNeedsKey(p) ? '(your models could not be read — check the key)' : '(your models could not be read — type or pick one)';
    // #39: a refused page (a stale token after a sidecar restart, or a key the station withheld) is NOT an offline
    // catalog — say the one thing that fixes it.
    el('model-count').textContent = refused ? '(' + refused + ')' : readable ? unread : '(connect first to see your models)';
    if (fillable) inp.value = genesisAutoFill = '';
    inp.placeholder = readable ? 'type a model name' : 'connect first, then choose a model';
  }

  /* STARNET CREDIT'S PICKS FOLLOW STARNET'S OWN TIER LIST (2026-11-30). Commanders on StarNet credits reported the app
     "recommending really old models". It did: this row was a list written into the build (GPT-5.5, Sonnet 4.6, Opus 4.8,
     Gemini 2.5 Pro), so it aged with every model release, and its first entry, the model a new Commander's empty field is
     filled with, was one the cloud's own tier list ranks at the bottom. The cloud already publishes that list (GET
     /api/model-tiers, the linked cloud's /v1/tierlist: the model picker's "S · agent" badges read it) and its ids are the
     managed catalog's ids, so the row is READ from it: the first two S-tier picks of its "agent" board in the cloud's
     order, then its first S-tier "cheap" pick. Three chips: four of the catalog's names wrap the row onto a second line,
     and the list's own advice is to start on the first and move up only when a desk needs it; every other placement is
     one search away in the list above the row. A pick is offered ONLY when the live catalog this page just loaded lists
     that exact id (the cloud places a model before it launches), and it is named as that catalog names it. The
     placements are the cloud's
     opinion and none is invented here: no tier list (the cloud did not answer), no live catalog (a station that is not
     linked yet, or the offline seed), or none of its S-tier agent picks listed, and the row is the shared rule's
     (model-picks.js: the newest of each line in the live catalog; no live catalog, no row). */
  const TIER_PICKS_AGENT_MAX = 2;
  function tierPicksFrom(tiers, catalog) {
    const boards = (tiers && tiers.ok !== false && Array.isArray(tiers.boards)) ? tiers.boards : [];
    const live = new Map();
    for (const m of (Array.isArray(catalog) ? catalog : [])) if (m && m.id && m.fallback !== true) live.set(String(m.id), m);
    if (!boards.length || !live.size) return [];
    const top = key => {
      const b = boards.find(x => x && x.key === key);
      const s = (b && Array.isArray(b.tiers)) ? b.tiers.find(t => t && String(t.tier).toUpperCase() === 'S') : null;
      return ((s && Array.isArray(s.models)) ? s.models : []).filter(m => m && m.id && live.has(String(m.id)));
    };
    const pick = (m, board, tag) => {
      const id = String(m.id), name = String(live.get(id).name || '');
      // the catalog's name without its vendor prefix ("Anthropic: Claude Sonnet 5.5"); a row with no name of its own is its id's tail
      const label = (name && name !== id) ? name.replace(/^[^:/]{1,40}:\s+/, '').trim() : '';
      return { label: label || id.split('/').pop(), id, tag, note: 'S-tier ' + board + (m.note ? ': ' + String(m.note) : '') };
    };
    const agent = top('agent').slice(0, TIER_PICKS_AGENT_MAX).map(m => pick(m, 'agent', ''));
    if (!agent.length) return [];
    return agent.concat(top('cheap').filter(m => !agent.some(a => a.id === String(m.id))).slice(0, 1).map(m => pick(m, 'cheap', 'cheap')));
  }
  // The cloud's tier list for this screen: null when it cannot be read (the cloud did not answer, or the answer names
  // no board). The sidecar keeps its own copy (10 min) and bounds the cloud call, so this is one cheap local request.
  async function loadGenesisTiers() {
    try {
      const j = await Harness.api.get('/api/model-tiers', { timeoutMs: 6000 });
      return (j && j.ok !== false && Array.isArray(j.boards) && j.boards.length) ? j : null;
    } catch (_) { return null; }
  }
  // ONE rule, read by the prefill (loadModels, loadCodexModels) and by the chip row (buildModelPicks), so the first chip is
  // always the model the field was filled with. It reads the live list only and never a model someone already chose.
  function modelPicksFor(provider, catalog, tiers) {
    const ranked = provider === 'starnet' ? tierPicksFrom(tiers, catalog) : [];
    return ranked.length ? ranked : ModelPicks.newest(provider, catalog);
  }
  /* ---------- PHOSPHOR tint picker (the console-wide theme, surfaced at commission) ----------
     The station already ships four CRT phosphors (style.css body.theme-*) persisted by StationUI. We
     surface that choice up-front so the Commander sets the whole station's colour the moment they build
     it — picking a swatch recolours live AND writes through StationUI.setTheme so it survives enterGame
     and stays in lockstep with the in-game Settings panel. No new state, no fakery. */
  const PHOSPHOR = Object.freeze([['amber', '#ffaa33'], ['green', '#3dff70'], ['blue', '#46c8ff'], ['purple', '#b46bff'], ['red', '#ff4136'], ['white', '#e8f0e8']]);
  // THE APPROVAL MODE — the crucial pick for the everything-orchestrator: how much it can do on its own. This is
  // NOT cosmetic — it drives the REAL consent broker in the sidecar (full → bypass the gate; ask → prompt on any
  // mutation/network call), threaded through pushRoster → /api/roster. `np` is the nameplate readout.
  const APPROVAL = Object.freeze([
    Object.freeze({ id: 'ask',  label: 'ASK FOR APPROVAL', icon: '◇', desc: 'stops to check with you before it writes, runs, or reaches out', np: 'asks for approval' }),
    Object.freeze({ id: 'full', label: 'FULL ACCESS', icon: '◆', desc: 'never asks; reaches the whole local computer unless its reach is TRUSTED PROJECT', np: 'full access' })
  ]);
  const approvalById = id => APPROVAL.find(a => a.id === id) || APPROVAL[0];
  function applyTheme(t) {
    document.body.classList.remove('theme-amber', 'theme-green', 'theme-blue', 'theme-purple', 'theme-red', 'theme-white', 'theme-custom');
    document.body.classList.add('theme-' + t);
    // 'custom' carries no palette in CSS — its derived vars are inline on <body>, set by
    // StationUI.applySettings at init and cleared by StationUI.setTheme when a preset is picked here.
  }
  function buildPhosphor() {
    const wrap = el('phosphor-swatches'); if (!wrap) return;
    let cur = 'amber';
    try { if (typeof StationUI !== 'undefined' && StationUI.getTheme) cur = StationUI.getTheme() || 'amber'; } catch (_) {}
    applyTheme(cur);   // reflect a previously-saved tint on the create screen too (StationUI hasn't entered yet)
    wrap.innerHTML = '';
    PHOSPHOR.forEach(([t, c]) => {
      const b = document.createElement('button'); b.type = 'button';
      b.className = 'swatch' + (t === cur ? ' sel' : ''); b.dataset.t = t;
      b.style.setProperty('--sw', c); b.title = t.toUpperCase() + ' phosphor'; b.setAttribute('aria-label', t + ' phosphor');
      b.setAttribute('aria-pressed', String(t === cur));
      b.onclick = () => {
        applyTheme(t);
        try { if (typeof StationUI !== 'undefined' && StationUI.setTheme) StationUI.setTheme(t); } catch (_) {}   // persist + keep Settings in sync
        SFX.click();
        [...wrap.children].forEach(x => { const on = x === b; x.classList.toggle('sel', on); x.setAttribute('aria-pressed', String(on)); });
      };
      wrap.appendChild(b);
    });
  }

  // THE APPROVAL PICKER — two wide cards (ask vs full access). The pick rides on agent.approvalMode and drives
  // the real consent broker; 'ask' is pre-selected (the safe default), so it never blocks WAKE.
  function buildApproval() {
    const wrap = el('approval-picker'); if (!wrap) return;
    wrap.innerHTML = '';
    APPROVAL.forEach(m => {
      const c = document.createElement('button'); c.type = 'button';
      c.className = 'ov-card' + (pickedApproval === m.id ? ' sel' : '');
      c.dataset.a = m.id; c.title = m.desc; c.setAttribute('aria-pressed', String(pickedApproval === m.id));
      const pk = document.createElement('span'); pk.className = 'ov-card-pick'; pk.textContent = '◆';
      const ic = document.createElement('div'); ic.className = 'ov-card-ic'; ic.textContent = m.icon;
      const nm = document.createElement('div'); nm.className = 'ov-card-nm'; nm.textContent = m.label;
      const ds = document.createElement('div'); ds.className = 'ov-card-ds'; ds.textContent = m.desc;
      c.appendChild(pk); c.appendChild(ic); c.appendChild(nm); c.appendChild(ds);
      c.onclick = () => {
        pickedApproval = m.id;
        [...wrap.children].forEach(x => { const on = x === c; x.classList.toggle('sel', on); x.setAttribute('aria-pressed', String(on)); });
        SFX.click(); updateNameplate();
      };
      wrap.appendChild(c);
    });
    updateNameplate();
  }

  // the live nameplate under the agent: NAME (from the input) + the approval-posture readout.
  function updateNameplate() {
    const np = el('np-name'); if (np) np.textContent = ((el('in-name') && el('in-name').value.trim()) || 'OVERSEER').toUpperCase();
    const nm = el('np-mode'); if (nm) nm.textContent = approvalById(pickedApproval).np;
  }

  // catalog: the live catalog loadModels just loaded for the picked provider (none on the first draw, before it arrives)
  // tiers: the cloud's tier list loadModels read beside it (StarNet credit only; none on the first draw)
  function buildModelPicks(catalog, tiers) {
    const wrap = el('model-picks'); if (!wrap) return;
    wrap.innerHTML = '';
    if (isOAuthProviderId(pickedProvider)) return;   // Grok and Kimi: the account's own list, no chip row
    modelPicksFor(pickedProvider, catalog, tiers).forEach(m => {
      const b = document.createElement('button'); b.type = 'button';
      // a pick read from the cloud's tier list says where the cloud placed it and why (the dock's row tip, same words)
      b.className = 'mp-chip'; b.dataset.id = m.id; b.title = m.note ? m.id + ' · ' + m.note : m.id;
      b.appendChild(document.createTextNode(m.label || m.id.split('/').pop()));
      if (m.tag) { const t = document.createElement('b'); t.textContent = ' · ' + m.tag; b.appendChild(t); }
      b.onclick = () => { genesisAutoFill = ''; el('in-model').value = m.id; SFX.click(); updateHint(); window.OverseerSetup?.modelPicked(); };
      wrap.appendChild(b);
    });
    syncModelPicks();
  }
  function syncModelPicks() {
    const wrap = el('model-picks'); if (!wrap) return;
    const cur = el('in-model').value.trim();
    [...wrap.children].forEach(b => b.classList.toggle('sel', b.dataset.id === cur));
  }

  /* ---------- themed grouped model popover (#model-pop) ----------
     Replaces the native <datalist> (an unstyleable OS dropdown that rendered ~370 raw slugs flat). A CRT listbox
     under #in-model, GROUPED BY VENDOR (OpenRouter's slug prefix, else the provider) with human display names +
     context window + $/M pricing where the catalog knows them. Reuses ModelDock's label vocabulary (modelLabel /
     openRouterGroupName) so the two model surfaces read identically. Keyboard: ↑/↓ move, Enter picks, Esc closes
     the popover only. */
  let modelPopRows = [];   // flat {id, el} for the current filtered view (keyboard nav)
  let modelPopIdx = -1;    // highlighted row index, or -1 for none
  let modelPopQ = '';      // the SEARCH query — '' on a fresh focus (browse the whole catalog), the typed text while filtering
  const mdLabel = it => (typeof ModelDock !== 'undefined' && ModelDock.labels && ModelDock.labels.model) ? ModelDock.labels.model(it) : ((it && (it.name || it.id)) || '');
  function modelGroupOf(it) {
    if (pickedProvider === 'openrouter' && typeof ModelDock !== 'undefined' && ModelDock.labels && ModelDock.labels.orGroup) return ModelDock.labels.orGroup(it);
    return providerLabel(pickedProvider);
  }
  // compact per-M price, e.g. $3 / $0.75 — from the catalog Harness.priceOf populated on listModels()
  function usdPerM(n) { if (!isFinite(n)) return ''; if (n >= 1) return '$' + (Math.round(n * 10) / 10); if (n > 0) return '$' + (Math.round(n * 100) / 100); return '$0'; }
  function modelMetaStr(id) {
    const parts = [];
    const lim = Harness.contextLimitOf ? Harness.contextLimitOf(id, pickedProvider) : 0;
    if (lim) { const fmt = (typeof CtxGauge !== 'undefined' && CtxGauge.fmtTokens) ? CtxGauge.fmtTokens : (n => String(n)); parts.push(fmt(lim)); }
    const pr = Harness.priceOf ? Harness.priceOf(id, pickedProvider) : null;
    if (pr) parts.push(usdPerM(pr.in) + '/' + usdPerM(pr.out));
    return parts.join('  ·  ');
  }
  let modelPopReposition = null;
  // #model-pop is position:fixed (to escape the .ov-grid overflow clip), so app.js anchors it to #in-model —
  // opening downward, or flipping above when the field sits low in the console.
  function positionModelPop() {
    const pop = el('model-pop'), inp = el('in-model'); if (!pop || pop.hidden || !inp) return;
    if (el('ov-model-dialog')?.open) return;
    // rect/innerHeight are visual px, style px on the fixed pop are body-zoomed (TEXT SIZE) — divide once.
    const z = U.uiZoom(), r0 = inp.getBoundingClientRect(), gap = 4, vh = window.innerHeight / z;
    const r = { left: r0.left / z, top: r0.top / z, bottom: r0.bottom / z, width: r0.width / z };
    const below = vh - r.bottom - gap, above = r.top - gap;
    const openUp = below < 220 && above > below;
    pop.style.left = r.left + 'px';
    pop.style.width = r.width + 'px';
    pop.style.maxHeight = Math.max(140, Math.min(306, (openUp ? above : below) - 6)) + 'px';
    if (openUp) { pop.style.top = 'auto'; pop.style.bottom = (vh - r.top + gap) + 'px'; }
    else { pop.style.bottom = 'auto'; pop.style.top = (r.bottom + gap) + 'px'; }
  }
  function openModelPop() {
    const pop = el('model-pop'); if (!pop) return;
    if (pop.hidden) {
      pop.hidden = false; el('in-model').setAttribute('aria-expanded', 'true');
      modelPopReposition = () => positionModelPop();
      window.addEventListener('scroll', modelPopReposition, true);   // capture so the .ov-grid scroll re-anchors it
      window.addEventListener('resize', modelPopReposition);
    }
    renderModelPop();
    positionModelPop();
    if (modelPopIdx < 0) { const sel = pop.querySelector('.ov-mdl-row.sel'); if (sel) sel.scrollIntoView({ block: 'nearest' }); }   // browse-open lands on the current pick
  }
  function closeModelPop() {
    const pop = el('model-pop'); if (!pop || pop.hidden) return;
    pop.hidden = true; el('in-model').setAttribute('aria-expanded', 'false'); el('in-model').removeAttribute('aria-activedescendant'); modelPopIdx = -1;
    if (modelPopReposition) { window.removeEventListener('scroll', modelPopReposition, true); window.removeEventListener('resize', modelPopReposition); modelPopReposition = null; }
  }
  function setModelPopIdx(i) { modelPopIdx = i; modelPopRows.forEach((r, k) => r.el.classList.toggle('hi', k === i));
    const cur = modelPopRows[i];
    if (cur) { el('in-model').setAttribute('aria-activedescendant', cur.el.id); cur.el.scrollIntoView({ block: 'nearest' }); }
  }
  function pickModelFromPop(id) { const inp = el('in-model'); genesisAutoFill = ''; inp.value = id; closeModelPop(); SFX.click(); updateHint(); if (window.OverseerSetup?.modelPicked()) return; inp.focus(); }
  function renderModelPop() {
    const pop = el('model-pop'); if (!pop) return;
    const cur = el('in-model').value.trim();   // the committed selection (drives the highlighted ✓ row)
    const q = modelPopQ.toLowerCase();          // '' = browse the whole catalog; the typed text while filtering
    pop.innerHTML = ''; modelPopRows = []; el('in-model').removeAttribute('aria-activedescendant');
    const list = genesisModels.filter(m => !q || (m.id + ' ' + mdLabel(m) + ' ' + modelGroupOf(m)).toLowerCase().indexOf(q) >= 0);
    if (!list.length) {
      const none = document.createElement('div'); none.className = 'ov-mdl-none';
      none.setAttribute('role', 'status');
      none.textContent = pickedProvider === 'antigravity' ? 'No matching model. Try another search.' : genesisModels.length ? ('no match — “' + modelPopQ + '” will be used as typed') : noModelsLine();
      pop.appendChild(none); modelPopIdx = -1; return;
    }
    let group = '';
    const frag = document.createDocumentFragment();
    for (const m of list) {
      const g = modelGroupOf(m);
      if (g !== group) {
        group = g;
        const h = document.createElement('div'); h.className = 'ov-mdl-group'; h.setAttribute('role', 'presentation'); h.textContent = g;
        // honest label when these rows are a built-in seed list (the live catalog was unreachable), never a lie
        if (m.fallback || genesisOffline) { const off = document.createElement('i'); off.className = 'ov-mdl-off'; off.textContent = ' · catalog offline'; h.appendChild(off); }
        frag.appendChild(h);
      }
      const row = document.createElement('div'); row.id = 'ov-model-option-' + modelPopRows.length;
      row.className = 'ov-mdl-row' + (m.id === cur ? ' sel' : '');
      row.setAttribute('role', 'option'); row.setAttribute('aria-selected', String(m.id === cur)); row.dataset.id = m.id; row.title = m.id;
      const name = document.createElement('span'); name.className = 'ov-mdl-name'; name.textContent = mdLabel(m);
      const meta = document.createElement('span'); meta.className = 'ov-mdl-meta'; meta.textContent = modelMetaStr(m.id);
      row.appendChild(name); row.appendChild(meta);
      const idx = modelPopRows.length;
      row.addEventListener('mousedown', e => e.preventDefault());
      row.addEventListener('click', () => pickModelFromPop(m.id));   // mousedown+preventDefault: the pick lands before the input blurs
      row.addEventListener('mousemove', () => setModelPopIdx(idx));
      frag.appendChild(row); modelPopRows.push({ id: m.id, el: row });
    }
    pop.appendChild(frag);
    if (modelPopIdx >= modelPopRows.length) modelPopIdx = modelPopRows.length - 1;
    if (modelPopIdx >= 0) setModelPopIdx(modelPopIdx);
  }
  // Wire #in-model as a search-as-you-type combobox over #model-pop. Enter picks the highlighted (or first) row
  // when the popover is open; with the popover closed, Enter still commits WAKE (the field's original behavior).
  function wireModelField() {
    const inp = el('in-model'); if (!inp) return;
    inp.oninput = () => { genesisAutoFill = ''; modelPopQ = inp.value.trim(); openModelPop(); updateHint(); };
    inp.onfocus = () => { if (!inp.readOnly) { modelPopQ = ''; openModelPop(); } };   // fresh focus browses the whole catalog
    inp.onblur = () => setTimeout(() => { if (document.activeElement !== inp && !el('ov-model-dialog')?.open) closeModelPop(); }, 130);
    inp.onkeydown = e => {
      const open = !el('model-pop').hidden;
      if (e.key === 'ArrowDown') { if (!open) { modelPopQ = ''; openModelPop(); } else setModelPopIdx(Math.min(modelPopIdx + 1, modelPopRows.length - 1)); e.preventDefault(); return; }
      if (e.key === 'ArrowUp') { if (open) { setModelPopIdx(Math.max(modelPopIdx - 1, 0)); e.preventDefault(); } return; }
      if (e.key === 'Escape') { if (el('ov-model-dialog')?.open) { window.OverseerSetup.cancelModel(); e.preventDefault(); e.stopPropagation(); return; } if (open) { closeModelPop(); e.preventDefault(); e.stopPropagation(); } return; }
      if (e.key === 'Enter' && !e.isComposing) {
        if (open && modelPopRows.length) { const pick = modelPopRows[modelPopIdx >= 0 ? modelPopIdx : 0]; if (pick) { pickModelFromPop(pick.id); e.preventDefault(); return; } }
        e.preventDefault(); if (el('ov-model-dialog')?.open) { if (pickedProvider !== 'antigravity') window.OverseerSetup.modelPicked(); return; } onWake();
      }
    };
  }

  function updateHint() {
    const id = el('in-model').value.trim(), hint = el('model-hint'), plan = pickedProvider === 'openai' && codexConnected && !el('in-key').value.trim();
    window.OverseerSetup?.reflectModel(genesisModels.find(m => m.id === id) || { id, name: id }, plan ? 'codex' : pickedProvider, genesisModels, noModelsLine());
    if (pickedProvider === 'antigravity') { hint.textContent = !genesisModels.length ? '' : !id ? 'Choose a model from your Google plan.' : genesisModels.some(m => m.id === id) ? 'Uses your Antigravity plan' : 'Model unavailable. Choose a model on this plan.'; return; }
    syncModelPicks();   // keep the recommended-chip highlight in lockstep with whatever's in the field
    if (isOAuthProviderId(pickedProvider)) { hint.textContent = 'included in your ' + OAUTH_GENESIS[pickedProvider].sub.replace(/ subscription$/, '') + ' subscription'; return; }
    if (!id) { hint.textContent = genesisModels.length ? 'pick or type a model name' : noModelsLine(); return; }
    // the PICKED card's own catalog row (genesisModels = Harness.listModels(pickedProvider)): the Harness lookups prefer
    // the station's stored provider, which only WAKE sets, and two routes can list one id with different run windows
    // (StarNet credits work in a 200k tier, OpenRouter in the whole window) — final-polish 10-23
    const row = genesisModels.find(m => m && m.id === id) || null;
    const limit = (row && +row.context_length) || (Harness.contextLimitOf ? Harness.contextLimitOf(id, pickedProvider) : 0);
    const price = !plan && Harness.priceOf ? Harness.priceOf(id, pickedProvider) : null;   // a ChatGPT plan is flat rate: the API's price for the same name is not theirs
    const noTools = !!row && row.supportsTools === false;
    if (limit || price || noTools) {
      // the catalog knows this model — surface BOTH context window and $/M in/out (previously ctx only)
      const fmt = (typeof CtxGauge !== 'undefined' && CtxGauge.fmtTokens) ? CtxGauge.fmtTokens : (n => String(n || 0));
      const bits = noTools ? ['can’t use tools here, so it can chat but not run tasks'] : [];
      // a route that bills a dearer rate past a prompt size runs in a window stopped at it (the picked row's runWindow, the
      // sidecar's runWindow): name THAT window and why, never the 1M a 200k-tier run folds inside (final-polish 10-23). The
      // tier belongs to the ROUTE: an id the picked catalog does not list names none (only another route's catalog has it)
      const run = row ? (Number(row.runWindow) || 0) : 0;
      if (limit && run > 0 && run < limit) bits.push('remembers up to ' + fmt(run) + ' tokens of chat (the model can hold ' + fmt(limit) + ', but it bills a higher rate for a prompt over ' + fmt(run) + ')');
      else if (limit) bits.push('remembers up to ' + fmt(limit) + ' tokens of chat');
      if (price) bits.push('costs ' + usdPerM(price.in) + ' in · ' + usdPerM(price.out) + ' out per million tokens (a token ≈ ¾ of a word)');
      hint.textContent = bits.join('  ·  ');
      return;
    }
    // the catalog has NO data for this slug — split the honest reasons instead of one vague "custom model slug":
    if (genesisOffline) { hint.textContent = 'price and memory size unknown for this model — it will still run'; return; }
    if (genesisModels.some(m => m.id === id)) { hint.textContent = plan ? 'included in your ChatGPT subscription' : 'custom model — not priced in the catalog'; return; }
    hint.textContent = 'not in the catalog — double-check the slug, or it runs as a custom model';
  }

  /* ---------- provider toggle + ChatGPT (Codex OAuth) sign-in ---------- */
  // The ChatGPT account's real list is fetched per account from /api/auth/codex/models (loadCodexModels): its lineup drifts,
  // and a slug it no longer serves is 400-rejected by the backend, so the menu is never written here.

  // The genesis screen's keyless device-code OAuth providers. Codex keeps its literal path below (source-locks
  // pin refreshCodexStatus/startCodexSignIn); grok/kimi ride ONE generic path parameterized by this copy table —
  // the same split stationui.js uses (codex literal + OAUTH_EXTRA shared), so the two surfaces stay twins.
  const OAUTH_GENESIS = Object.freeze({
    codex: Object.freeze({ name: 'ChatGPT', sub: 'ChatGPT subscription' }),
    grok:  Object.freeze({ name: 'Grok',    sub: 'SuperGrok / X Premium+ subscription' }),
    kimi:  Object.freeze({ name: 'Kimi',    sub: 'Kimi subscription' })
  });
  function isOAuthProviderId(p) { return !!OAUTH_GENESIS[normalizeProviderId(p)]; }

  // fold/unfold the provider row's long tail. Expanding never hides the active pick; collapsing while a
  // tail provider is selected is refused (the selected chip must stay visible — no phantom selection).
  function setProviderRowExpanded(expand) {
    const row = document.querySelector('.provider-row'), more = el('prov-more');
    if (!row || !more) return;
    if (!expand) {
      const selBtn = row.querySelector('.prov.sel');
      if (selBtn && selBtn.classList.contains('tail')) expand = true;
    }
    row.classList.toggle('collapsed', !expand);
    more.setAttribute('aria-expanded', String(expand));
    more.textContent = expand ? '－ FEWER' : '＋ ' + row.querySelectorAll('.prov.tail').length + ' MORE';
  }

  function selectProviderUI(p) {
    const was = pickedProvider; pickedProvider = normalizeProviderId(p);
    // ChatGPT/Codex has no chip of its own on this screen anymore — it lives INSIDE the OPENAI card
    // (two paths, one card). A returning codex agent therefore lands on OPENAI, whose card shows the
    // live ChatGPT sign-in status; WAKE re-derives codex from that sign-in (see onWakeAttempt).
    if (pickedProvider === 'codex') pickedProvider = 'openai';
    genesisModels = []; genesisOffline = false; el('model-count').textContent = '';   // the card just left keeps its list to itself while this one's loads
    // switching provider is the user ACTING on a wake-validation message — clear the stale line
    { const m = el('connect-msg'); if (m) m.textContent = ''; } if (waking && pickedProvider !== was) { doorSeq++; waking = false; wakeBtnBusy(false); clearWakeDraft(); }   // ONE DOOR: a WAKE still being checked was for the card just left; its answer says nothing here
    document.querySelectorAll('.provider-row .prov').forEach(b => { const on = b.dataset.prov === pickedProvider; b.classList.toggle('sel', on); b.setAttribute('aria-pressed', String(on)); });
    // a saved/selected tail provider must never be invisibly selected behind the fold
    { const sb = document.querySelector('.provider-row .prov.sel'); if (sb && sb.classList.contains('tail')) setProviderRowExpanded(true); }
    const isOAuth = isOAuthProviderId(pickedProvider);
    const keyBlock = el('key-block'), keyInput = el('in-key');
    const baseBlock = el('base-url-block'), baseInput = el('in-base-url');
    // DEV auto-resume eligibility is not proof of a credential for the chosen provider.
      const configured = !!(Harness.hasStoredCredential && Harness.hasStoredCredential(pickedProvider));
    keyBlock.classList.toggle('hidden', !providerUsesKeyBox(pickedProvider));
    if (keyInput) {
      keyInput.value = Harness.getKey ? Harness.getKey(pickedProvider) : '';
      keyInput.placeholder = providerKeyPlaceholder(pickedProvider, configured && !keyInput.value);
      // A key typed or cleared re-reads the list with it, so what is suggested comes from the provider's own models. GH #208:
      // a CUSTOM key waits for its URL. OpenRouter's list is public and already loaded.
      keyInput.onchange = () => { if (pickedProvider !== 'openrouter' && (pickedProvider !== 'custom' || (Harness.getBaseUrl && Harness.getBaseUrl('custom')))) loadPickedModels(); };
    }
    if (baseBlock) baseBlock.classList.toggle('hidden', !providerNeedsBaseUrl(pickedProvider));
    if (baseInput) {
      baseInput.value = (Harness.getBaseUrl && Harness.getBaseUrl(pickedProvider)) || '';
      baseInput.onchange = () => {
        if (Harness.setBaseUrl) Harness.setBaseUrl(baseInput.value.trim(), pickedProvider);
        loadModels(pickedProvider);
      };
      baseInput.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (genesisFrom !== genesisRoute()) baseInput.onchange(); onWake(); } };   // the change itself: the list is read from the SAVED address
    }
    // The OPENAI card is a TWO-PATH card: ChatGPT sign-in (device-code, no key) or an API key. The shared
    // sign-in block shows there alongside the key box; grok/kimi keep it as their only path.
    const isOpenAI = pickedProvider === 'openai';
    el('codex-block').classList.toggle('hidden', !(isOAuth || isOpenAI));
    // STARNET MANAGED wears its own link block (the codex-block twin) — visible only while picked.
    const isStarnet = pickedProvider === 'starnet';
    { const sb = el('starnet-block'); if (sb) sb.classList.toggle('hidden', !isStarnet); }
    // OLLAMA (the free local path) wears its own honest block — visible only while picked; its status line is
    // repainted by loadModels() from the sidecar's live catalog for 127.0.0.1:11434.
    const isOllama = pickedProvider === 'ollama';
    { const ob = el('ollama-block'); if (ob) ob.classList.toggle('hidden', !isOllama); }
    const isAgy = pickedProvider === 'antigravity';
    if (typeof AgyCard !== 'undefined') AgyCard.setup(isAgy, connected => {
      if (connected) return loadModels('antigravity');
      ++agyCatalog; genesisModels = [];
      el('model-count').textContent = '';
      updateHint();
    }, openExternalUrl);
    const isClaudeCli = pickedProvider === 'claude-cli';
    { const cb = el('claude-cli-block'); if (cb) cb.classList.toggle('hidden', !isClaudeCli); }
    if (isClaudeCli) refreshClaudeCliStatus(); else stopClaudeCliTimer();   // an in-flight sign-in resumes on re-pick
    // the BYOK note talks about your key on 127.0.0.1 / the OS keychain — irrelevant and contradictory on the
    // keyless subscription paths (no key at all), so hide the whole disclosure there. On BYOK it stays collapsed
    // behind its toggle (progressive disclosure) — the note's own .hidden is owned by #byok-toggle, not this switch.
    { const bd = el('byok-disclose'); if (bd) bd.classList.toggle('hidden', isOAuth || isStarnet || isOllama || isClaudeCli || isAgy); }   // ollama: no key exists to ask about
    // Switching providers must drop any OTHER provider's in-flight device-code poll — a code minted for the
    // previous pick has no business connecting the new one's block. The active pick's own poll survives a re-click.
    cancelOAuthPolls(isOpenAI ? 'codex' : pickedProvider);   // the OPENAI card's sign-in IS the codex poll — keep it alive
    if (!isStarnet) stopStarnetLinkPoll();
    if (isStarnet) refreshStarnetGenesisStatus();
    if (isOAuth) {
      applyOAuthBlockCopy(pickedProvider);   // the shared #codex-block speaks the picked provider's language
      loadOAuthModels(pickedProvider);
      // signed in, known only now, and the list still unread: say that, not "connect first"
      const pid = pickedProvider; refreshOAuthGenesisStatus(pid).then(() => { if (oauthConnected[pid] && genesisOffline) loadOAuthModels(pid); });
    } else if (isOpenAI) {
      applyOAuthBlockCopy('codex');          // the OPENAI card's sign-in half speaks ChatGPT
      // The catalog follows the path the user actually has: a live ChatGPT sign-in reads the codex lineup,
      // otherwise the OpenAI API catalog. refreshCodexStatus resolves async, so re-aim the catalog once known.
      refreshCodexStatus().then(() => { if (onChatGPT()) loadCodexModels(); });
      loadPickedModels();
    } else if (!isAgy) {
      loadModels(pickedProvider);
    }
    buildModelPicks();        // no list yet, no chips: the load that was just asked for draws them
    if (typeof OverseerSetup !== 'undefined') OverseerSetup.reflectProvider(pickedProvider);
  }

  // The model list with EXACTLY the slugs the connected account's Codex backend accepts, so the user can't pick a
  // 400-rejected one. The rows it falls back to when that list cannot be read (marked `fallback`) prove nothing about the
  // account: they are never suggested, never fill the field, and say they are offline.
  async function loadCodexModels() {
    // the OPENAI card's own: not once the Commander moved on, nor over a typed key's list (WAKE takes the key's route then)
    if (pickedProvider !== 'openai' || (el('in-key') && el('in-key').value.trim())) return;
    const turn = askList('codex');
    let rows = [], top = '';
    try {
      // Entries may be bare id strings (old shape) or rich {id, displayName, …} objects (new shape) — handle both.
      const r = await fetch('/api/auth/codex/models'); const j = await r.json();
      rows = (Array.isArray(j.models) ? j.models : []).map(m => (typeof m === 'string' ? { id: m } : m)).filter(m => m && m.id && !m.fallback);
      top = String(j.default || '');
    } catch (_) {}
    if (turn !== genesisLoad || pickedProvider !== 'openai') return;   // a newer list (a typed key's), or another card, owns the screen
    fillFromAccount('codex', rows, top, '(ChatGPT subscription)', true);   // only ever asked for a signed-in account
    buildModelPicks(rows);
    updateHint();
  }
  // One account's own list on the setup screen (ChatGPT, Grok, Kimi): its newest model fills an empty field, and replaces a
  // model the account does not offer. An unreadable list suggests nothing (showNoModels).
  function fillFromAccount(pid, rows, top, label, signedIn) {
    const inp = el('in-model'), untouched = !inp.value || inp.value === genesisAutoFill;
    if (rows.length) {
      // feed the themed popover (not a datalist): carry displayName through as .name so modelLabel renders it.
      genesisModels = rows.map(m => ({ id: m.id, name: m.displayName || m.name || m.id }));
      genesisOffline = false;
      el('model-count').textContent = label;
      const def = ModelPicks.first(pid, rows) || (rows.some(m => m.id === top) ? top : rows[0].id);
      if (untouched || !rows.some(m => m.id === inp.value)) inp.value = genesisAutoFill = def;
      inp.placeholder = 'search models — e.g. ' + def;   // retire "loading models…" here too, so the field's accessible name matches the loaded catalog
    } else showNoModels(pid, signedIn, untouched);
    if (el('model-pop') && !el('model-pop').hidden) renderModelPop();
  }

  // GET /api/auth/codex/status -> reflect connected/not into the sign-in block (never touches the tokens).
  async function refreshCodexStatus() {
    const statusEl = el('codex-status'), signinBtn = el('btn-codex-signin'), logoutBtn = el('btn-codex-logout');
    // a FAILED read is unknown, never "disconnected": keep the last-known state + paint, ask again with backoff (§1.6)
    const j = await AuthStatusRead.get('/api/auth/codex/status');
    if (!j) { AuthStatusRead.retryLater('genesis:codex', () => refreshCodexStatus().then(() => { if (onChatGPT() && genesisOffline) loadCodexModels(); })); return; }
    AuthStatusRead.ok('genesis:codex');
    codexConnected = !!j.connected;
    oauthConnected.codex = codexConnected;   // the generic wake gate reads the map; codex keeps its literal too
    // keep Harness.configured('codex') truthful the moment sign-in state is known (codex is NOT a keychain
    // provider, so nothing else ever flips this on desktop — the bug that killed every live awakening beat
    // for ChatGPT-sign-in installs; see harness.js init's codex probe for the boot-time half).
    if (typeof Harness !== 'undefined' && Harness.setDesktopConfigured) Harness.setDesktopConfigured('codex', codexConnected);
    if (codexConnected) {
      // Truthful telemetry: if the sidecar signed in but could NOT prove the (rotated) token reached disk, say so —
      // the session works now, but a restart may require re-signing in. Never claim durable state the harness can't prove.
      if (j.persistError) {
        statusEl.innerHTML = '<span class="conn-dot"></span>connected to ChatGPT — but the sign-in could not be saved to disk; you may need to re-sign in after a restart';
        statusEl.className = 'codex-status warn';
      } else {
        statusEl.innerHTML = '<span class="conn-dot"></span>connected to ChatGPT — your agents can run on your subscription';
        statusEl.className = 'codex-status ok';
      }
      signinBtn.textContent = '↻ RE-SIGN IN';
      logoutBtn.classList.remove('hidden');
    } else if (j.expired) {
      // the stored refresh token is KNOWN-dead (e.g. consumed by another Codex client) — say so honestly
      // instead of a generic "not connected"; DISCONNECT stays offered to drop the dead credentials.
      statusEl.textContent = '⚠ your ChatGPT sign-in expired — ' + (j.reason || 'sign in again to reconnect');
      statusEl.className = 'codex-status bad';
      signinBtn.textContent = '⏼ RE-SIGN IN WITH CHATGPT ▸';
      logoutBtn.classList.remove('hidden');
    } else {
      statusEl.textContent = 'not connected — sign in to use your ChatGPT subscription';
      statusEl.className = 'codex-status';
      signinBtn.textContent = '⏼ SIGN IN WITH CHATGPT ▸';
      logoutBtn.classList.add('hidden');
    }
  }

  function openExternalUrl(url) {
    try {
      const invoke = window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke;
      if (invoke) {
        invoke('open_external_url', { url }).catch(() => {
          try { window.open(url, '_blank', 'noopener'); } catch (_) {}
        });
        return;
      }
    } catch (_) {}
    try { window.open(url, '_blank', 'noopener'); } catch (_) {}
  }

  // Kick off the device-code flow: request a code, show it + open the verification page, then poll until done.
  // The flow itself (start → poll → connected) lives in the shared CodexSignIn module (codexsignin.js) so the
  // Settings→PROVIDERS RE-SIGN-IN action drives the exact same engine; this function only paints THIS screen.
  function startCodexSignIn() {
    SFX.click();
    const statusEl = el('codex-status'), codeEl = el('codex-code'), openBtn = el('btn-codex-open');
    CodexSignIn.start({
      onRequesting: () => { statusEl.textContent = 'requesting a sign-in code…'; statusEl.className = 'codex-status'; },
      onError: msg => { statusEl.textContent = msg; statusEl.className = 'codex-status bad'; },
      onCode: c => {
        codeEl.textContent = c.user_code; codeEl.classList.remove('hidden');
        openBtn.classList.remove('hidden');
        // DISPLAY the bare address, OPEN the code-carrying one (open_uri) — see codexsignin.js.
        openBtn.onclick = () => openExternalUrl(c.open_uri || c.verification_uri);
        statusEl.innerHTML = 'enter this code at <b>' + esc(c.verification_uri) + '</b> (opening it now)…';
        openExternalUrl(c.open_uri || c.verification_uri);
      },
      onTimeout: () => { statusEl.textContent = 'sign-in timed out — start again'; statusEl.className = 'codex-status bad'; },
      onConnected: () => { codeEl.classList.add('hidden'); openBtn.classList.add('hidden'); SFX.open(); if (!waking) el('connect-msg').textContent = ''; refreshCodexStatus(); loadCodexModels(); }
    });
  }
  function stopCodexPoll() { cancelOAuthPolls(); }
  // drop every genesis device-code poll except (optionally) one provider's — leaving the screen kills all.
  function cancelOAuthPolls(exceptPid) {
    Object.keys(OAUTH_GENESIS).forEach(pid => {
      if (pid === exceptPid) return;
      if (pid === 'codex') { CodexSignIn.cancel(); return; }
      if (typeof OAuthSignIn !== 'undefined') OAuthSignIn.for(pid).cancel();
    });
  }

  async function codexLogout() {
    SFX.click();
    el('codex-code').classList.add('hidden'); el('btn-codex-open').classList.add('hidden');
    await CodexSignIn.logout();   // also cancels any in-flight device-code poll
    await refreshCodexStatus();
    if (!codexConnected && pickedProvider === 'openai') loadPickedModels();   // the account's list and its suggestion go with it
  }

  /* ---------- the OTHER keyless device-code providers on the genesis screen (grok/kimi) ----------
     One generic path parameterized by provider id, sharing the SAME #codex-block DOM the codex path paints —
     only one provider is ever picked at a time, so the block is a single shared surface whose copy
     (applyOAuthBlockCopy) and state (refreshOAuthGenesisStatus) follow the pick. Engine = OAuthSignIn.for(pid),
     the exact driver Settings→PROVIDERS uses, hitting /api/auth/<pid>/{start,poll,status,models,logout}. */
  function applyOAuthBlockCopy(pid) {
    const c = OAUTH_GENESIS[pid]; if (!c) return;
    const signinBtn = el('btn-codex-signin'), hint = el('codex-hint');
    if (signinBtn) signinBtn.textContent = '⏼ SIGN IN WITH ' + c.name.toUpperCase() + ' ▸';
    if (hint) {
      hint.textContent = (pid === 'codex')
        ? 'Uses the ChatGPT Plus/Pro account you already have — no API key, no billing setup. Prefer a key? Paste an OpenAI API key above instead.'
        : 'Uses the ' + c.sub + ' you already have — no API key, no billing setup. Prefer a key? Go back to All providers and pick one that takes a key.';
    }
    paintKimiRegion(pid);
    // a stale code/status from the previously picked provider must never dress this one's block
    const codeEl = el('codex-code'), openBtn = el('btn-codex-open');
    if (codeEl) codeEl.classList.add('hidden');
    if (openBtn) openBtn.classList.add('hidden');
    const statusEl = el('codex-status');
    if (statusEl) { statusEl.textContent = 'checking…'; statusEl.className = 'codex-status'; }
  }

  // KIMI ACCOUNT REGION (#70): shown only while Kimi is picked. The pick is what the NEXT sign-in sends (the shared
  // engine reads KimiRegion.get()); the sidecar stores it with the credential and routes refresh + inference to it.
  function paintKimiRegion(pid) {
    const box = el('kimi-region');
    if (!box) return;
    const on = pid === 'kimi' && typeof KimiRegion !== 'undefined';
    box.classList.toggle('hidden', !on);
    if (!on) return;
    const cur = KimiRegion.get();
    box.querySelectorAll('[data-kimi-region]').forEach(b => {
      b.setAttribute('aria-pressed', String(b.dataset.kimiRegion === cur));
      b.onclick = () => { if (KimiRegion.set(b.dataset.kimiRegion)) { SFX.click(); paintKimiRegion('kimi'); } };
    });
  }

  // GET /api/auth/<pid>/status → paint the shared sign-in block for THIS provider (mirrors refreshCodexStatus,
  // which stays literal for codex — source-locked). Also feeds Harness.setDesktopConfigured so brainReady() and
  // the awakening see a live brain the moment sign-in state is known (same law as the codex fix, 2026-07-19).
  async function refreshOAuthGenesisStatus(pid) {
    const c = OAUTH_GENESIS[pid]; if (!c || pid === 'codex') return refreshCodexStatus();
    // a FAILED read is unknown, never "disconnected": keep the last-known state + paint, ask again with backoff (§1.6)
    const j = await AuthStatusRead.get('/api/auth/' + pid + '/status');
    if (!j) { AuthStatusRead.retryLater('genesis:' + pid, () => refreshOAuthGenesisStatus(pid).then(() => { if (oauthConnected[pid] && pickedProvider === pid && genesisOffline) loadOAuthModels(pid); })); return; }
    AuthStatusRead.ok('genesis:' + pid);
    oauthConnected[pid] = !!j.connected;
    if (typeof Harness !== 'undefined' && Harness.setDesktopConfigured) Harness.setDesktopConfigured(pid, oauthConnected[pid]);
    if (pid === 'kimi' && j.region && typeof KimiRegion !== 'undefined') KimiRegion.noteSignedIn(j.region);   // #70: default the next sign-in to the stored one's region
    if (pickedProvider !== pid) return;   // the pick moved on while we awaited — never paint another provider's block
    if (pid === 'kimi') paintKimiRegion('kimi');
    const statusEl = el('codex-status'), signinBtn = el('btn-codex-signin'), logoutBtn = el('btn-codex-logout');
    if (!statusEl || !signinBtn || !logoutBtn) return;
    if (oauthConnected[pid]) {
      if (j.persistError) {
        statusEl.innerHTML = '<span class="conn-dot"></span>connected to ' + esc(c.name) + ' — but the sign-in could not be saved to disk; you may need to re-sign in after a restart';
        statusEl.className = 'codex-status warn';
      } else {
        statusEl.innerHTML = '<span class="conn-dot"></span>connected to ' + esc(c.name) + (pid === 'kimi' && j.region && typeof KimiRegion !== 'undefined' ? ' (' + esc(KimiRegion.label(j.region)) + ')' : '') + ' — your agents can run on your subscription';
        statusEl.className = 'codex-status ok';
      }
      signinBtn.textContent = '↻ RE-SIGN IN';
      logoutBtn.classList.remove('hidden');
    } else if (j.expired) {
      statusEl.textContent = '⚠ your ' + c.name + ' sign-in expired — ' + (j.reason || 'sign in again to reconnect');
      statusEl.className = 'codex-status bad';
      signinBtn.textContent = '⏼ RE-SIGN IN WITH ' + c.name.toUpperCase() + ' ▸';
      logoutBtn.classList.remove('hidden');
    } else {
      statusEl.textContent = 'not connected — sign in to use your ' + c.sub;
      statusEl.className = 'codex-status';
      signinBtn.textContent = '⏼ SIGN IN WITH ' + c.name.toUpperCase() + ' ▸';
      logoutBtn.classList.add('hidden');
    }
  }

  // GET /api/auth/<pid>/models — the account's real catalog when signed in, else the registry's static roster
  // (same endpoint answers both, flagging errors); mirrors loadCodexModels for the shared model popover.
  async function loadOAuthModels(pid) {
    const c = OAUTH_GENESIS[pid]; if (!c || pid === 'codex') return loadCodexModels();
    if (pickedProvider !== pid) return;
    const turn = askList(genesisRoute());
    let rows = [], top = '';
    try {
      const r = await fetch('/api/auth/' + pid + '/models'); const j = await r.json();
      rows = (Array.isArray(j.models) ? j.models : []).map(m => (typeof m === 'string' ? { id: m } : m)).filter(m => m && m.id && !m.fallback);
      top = String(j.default || '');
    } catch (_) {}
    if (turn !== genesisLoad || pickedProvider !== pid) return;   // pick moved on — don't clobber the current provider's catalog
    fillFromAccount(pid, rows, top, '(' + c.sub + ')', !!oauthConnected[pid]);
    updateHint();
  }

  // device-code sign-in for grok/kimi through the SAME shared engine Settings uses (OAuthSignIn.for), painting
  // the shared block — the literal codex twin is startCodexSignIn above.
  function startOAuthSignIn(pid) {
    const c = OAUTH_GENESIS[pid]; if (!c || pid === 'codex') return startCodexSignIn();
    if (typeof OAuthSignIn === 'undefined') return;
    SFX.click();
    const statusEl = el('codex-status'), codeEl = el('codex-code'), openBtn = el('btn-codex-open');
    OAuthSignIn.for(pid).start({
      onRequesting: () => { statusEl.textContent = 'requesting a sign-in code…'; statusEl.className = 'codex-status'; },
      onError: msg => { statusEl.textContent = msg; statusEl.className = 'codex-status bad'; },
      onCode: cc => {
        codeEl.textContent = cc.user_code || ''; codeEl.classList.toggle('hidden', !cc.user_code);
        openBtn.classList.remove('hidden');
        // DISPLAY the bare address, OPEN the code-carrying one (open_uri) — kimi's page REQUIRES ?user_code=.
        openBtn.onclick = () => openExternalUrl(cc.open_uri || cc.verification_uri);
        // a browser-redirect sign-in (GEMINI OAUTH) has no code to type: Google sends the browser back here by itself
        statusEl.innerHTML = cc.user_code ? 'enter this code at <b>' + esc(cc.verification_uri) + '</b> (opening it now)…' : 'finish signing in to Google in your browser (opening it now)…';
        openExternalUrl(cc.open_uri || cc.verification_uri);
      },
      onTimeout: () => { statusEl.textContent = 'sign-in timed out — start again'; statusEl.className = 'codex-status bad'; },
      onConnected: () => { codeEl.classList.add('hidden'); openBtn.classList.add('hidden'); SFX.open(); if (!waking) el('connect-msg').textContent = ''; refreshOAuthGenesisStatus(pid).then(() => loadOAuthModels(pid)); }
    });
  }

  async function oauthGenesisLogout(pid) {
    if (pid === 'codex' || !OAUTH_GENESIS[pid]) return codexLogout();
    SFX.click();
    el('codex-code').classList.add('hidden'); el('btn-codex-open').classList.add('hidden');
    if (typeof OAuthSignIn !== 'undefined') await OAuthSignIn.for(pid).logout();   // also cancels any in-flight poll
    await refreshOAuthGenesisStatus(pid);
    if (!oauthConnected[pid] && pickedProvider === pid) loadPickedModels();
  }

  /* ---------- CLAUDE CLI on the genesis screen ----------
     SIGN IN WITH CLAUDE, as smooth as the ChatGPT/Grok doors without StarNet ever holding the credential: the
     sidecar runs the user's own `claude auth login` (it opens the browser and keeps the token) and this tile only
     paints /api/auth/claude-cli/* truth. States:
       checking · missing (install command + guide; re-checks itself, so installing flips the tile on its own)
       · signedout (SIGN IN) · signing (browser opened; OPEN SIGN-IN PAGE + paste-a-code fallback; CANCEL)
       · connected — said ONLY after `claude auth status` proved it · offline/error (the fix, never a dead end). */
  let claudeCliState = null;   // last /status answer from the sidecar
  let claudeCliFlow = null;    // { login_id, url } while a sign-in child runs
  let claudeCliTimer = null, claudeCliSeq = 0;
  const CLAUDE_INSTALL_GUIDE = 'https://code.claude.com/docs/en/setup';
  function claudeCliInstallCommand() {
    const ua = String(navigator.userAgent || '') + ' ' + String(navigator.platform || '');
    if (/Win/i.test(ua)) return { shell: 'PowerShell', cmd: 'irm https://claude.ai/install.ps1 | iex' };
    return { shell: 'Terminal', cmd: 'curl -fsSL https://claude.ai/install.sh | bash' };
  }
  function stopClaudeCliTimer() { if (claudeCliTimer) { clearTimeout(claudeCliTimer); claudeCliTimer = null; } }
  // a WAKE refusal ('sign in with Claude first') is answered the moment the Commander acts on it
  function clearClaudeWakeMsg() { const m = el('connect-msg'); if (m && /Claude/.test(m.textContent)) { m.textContent = ''; m.className = 'msg'; } }
  function paintClaudeCli(mode, text) {
    const st = el('claude-cli-status'); if (!st) return;
    const show = (id, on) => { const n = el(id); if (n) n.classList.toggle('hidden', !on); };
    st.textContent = text;
    st.className = 'codex-status' + (mode === 'connected' ? ' ok' : (mode === 'error' || mode === 'offline') ? ' bad' : '');
    show('claude-cli-install', mode === 'missing');
    show('btn-claude-copy', mode === 'missing');
    show('btn-claude-guide', mode === 'missing');
    show('btn-claude-recheck', mode === 'missing' || mode === 'offline');
    show('btn-claude-signin', mode === 'signedout' || mode === 'error');
    show('btn-claude-open', mode === 'signing' && !!(claudeCliFlow && claudeCliFlow.url));
    show('btn-claude-cancel', mode === 'signing');
    show('claude-cli-code-row', mode === 'signing');
    if (mode === 'missing') {
      const ic = claudeCliInstallCommand();
      const c = el('claude-cli-install-cmd'); if (c) c.textContent = ic.cmd;
      const sh = el('claude-cli-shell'); if (sh) sh.textContent = ic.shell;
    }
  }
  async function claudeCliCall(verb, body) {
    try {
      const r = await fetch('/api/auth/claude-cli/' + verb, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      return await r.json();
    } catch (_) { return null; }
  }
  function claudeCliWho(j) {
    if (j.authMethod === 'api_key' || j.authMethod === 'apiKey') return ' with an Anthropic API key';
    const plan = j.subscription ? ' (' + String(j.subscription).charAt(0).toUpperCase() + String(j.subscription).slice(1) + ')' : '';
    return (j.email ? ' as ' + j.email : '') + plan;
  }
  async function refreshClaudeCliStatus() {
    const seq = ++claudeCliSeq;
    stopClaudeCliTimer();
    if (!claudeCliState) paintClaudeCli('checking', 'checking for Claude Code on this computer…');
    const j = await claudeCliCall('status');
    if (seq !== claudeCliSeq || pickedProvider !== 'claude-cli') return claudeCliState;
    if (!j || typeof j.installed !== 'boolean') { paintClaudeCli('offline', '○ couldn’t check Claude Code right now — press CHECK AGAIN.'); return null; }
    claudeCliState = j;
    resumeReask();
    if (claudeCliFlow && j.signingIn) { paintClaudeCli('signing', '◐ finish signing in in the browser window Claude Code opened…'); pollClaudeCli(); return j; }
    claudeCliFlow = null;
    if (!j.installed) {
      paintClaudeCli('missing', '○ Claude Code isn’t installed on this computer yet.');
      claudeCliTimer = setTimeout(refreshClaudeCliStatus, 5000);   // installing it flips this tile on its own
      return j;
    }
    // an UNCERTAIN answer (the CLI did not answer `claude auth status` within the station's bound, or answered nothing
    // readable) is no "signed out": the station records it as unavailable (noteAccountAuth's rule), and so does this tile
    if (!j.loggedIn && j.error && j.code !== 'provider_not_configured') { paintClaudeCli('offline', '○ Claude Code didn’t answer its sign-in check — press CHECK AGAIN.'); return j; }
    if (!j.loggedIn) { paintClaudeCli('signedout', '○ Claude Code is installed — sign in with your Claude account.'); return j; }
    paintClaudeCli('connected', '● Signed in to Claude' + claudeCliWho(j) + ' — pick a model and WAKE.');
    return j;
  }
  // THE STATUS IS THE TRUTH: before any sign-in error is painted, ask the CLI. A sign-in that already landed (the
  // browser callback beat a paste, or a second press found the first flow finished) reads as connected, never 'not running'.
  async function claudeCliProvenSignedIn() {
    const st = await claudeCliCall('status');
    if (st && st.loggedIn && pickedProvider === 'claude-cli') { onClaudeCliConnected(st); return true; }
    return false;
  }
  function onClaudeCliConnected(j) {
    claudeCliFlow = null; stopClaudeCliTimer();
    claudeCliState = Object.assign({ installed: true, loggedIn: true, signingIn: false }, j);
    SFX.open(); clearClaudeWakeMsg();
    paintClaudeCli('connected', '● Signed in to Claude' + claudeCliWho(claudeCliState) + ' — pick a model and WAKE.');
    loadModels('claude-cli');   // the catalog was offline while signed out; it is live now
    resumeReask();
  }
  async function startClaudeSignIn() {
    SFX.click(); stopClaudeCliTimer(); clearClaudeWakeMsg();
    claudeCliFlow = null;
    paintClaudeCli('starting', '◐ starting Claude sign-in…');
    const j = await claudeCliCall('start', {});
    if (pickedProvider !== 'claude-cli') return;
    if (!j) { paintClaudeCli('error', '○ couldn’t start the Claude sign-in — press SIGN IN WITH CLAUDE to try again.'); return; }
    if (j.status === 'connected') { onClaudeCliConnected(j); return; }
    if (j.status !== 'pending') {
      if (j.code === 'not_installed') { claudeCliState = null; refreshClaudeCliStatus(); return; }
      paintClaudeCli('error', '○ ' + (j.error || 'Claude sign-in failed') ); return;
    }
    claudeCliFlow = { login_id: j.login_id, url: j.url || '' };
    paintClaudeCli('signing', '◐ finish signing in in the browser window Claude Code just opened…');
    pollClaudeCli();
  }
  function pollClaudeCli() {
    stopClaudeCliTimer();
    claudeCliTimer = setTimeout(async () => {
      claudeCliTimer = null;
      const f = claudeCliFlow; if (!f || pickedProvider !== 'claude-cli') return;
      const j = await claudeCliCall('poll', { login_id: f.login_id });
      if (claudeCliFlow !== f || pickedProvider !== 'claude-cli') return;
      if (!j || j.status === 'pending') { pollClaudeCli(); return; }   // a transient network blip keeps polling
      claudeCliFlow = null;
      if (j.status === 'connected') { onClaudeCliConnected(j); return; }
      if (await claudeCliProvenSignedIn()) return;   // a flow that ended on a finished sign-in is not an error
      paintClaudeCli('error', '○ ' + (j.error || 'Claude sign-in did not finish — press SIGN IN WITH CLAUDE to try again.'));
    }, 1500);
  }
  async function cancelClaudeSignIn() {
    SFX.click();
    const f = claudeCliFlow; claudeCliFlow = null; stopClaudeCliTimer();
    if (f) await claudeCliCall('cancel', { login_id: f.login_id });
    refreshClaudeCliStatus();
  }
  async function submitClaudeCode() {
    const inp = el('in-claude-code'); const f = claudeCliFlow;
    const code = inp ? inp.value.trim() : '';
    if (!f || !code) return;
    SFX.click();
    const j = await claudeCliCall('code', { login_id: f.login_id, code });
    if (claudeCliFlow !== f) return;
    const st = el('claude-cli-status');
    if (j && j.ok) { if (inp) inp.value = ''; if (st) { st.textContent = '◐ checking the code with Claude…'; st.className = 'codex-status'; } pollClaudeCli(); }
    else if (await claudeCliProvenSignedIn()) return;
    else if (st) { st.textContent = '○ ' + ((j && j.error) || 'that code didn’t go through — try pasting it again.'); st.className = 'codex-status bad'; }
  }
  function copyClaudeInstall() {
    const cmd = claudeCliInstallCommand().cmd, btn = el('btn-claude-copy');
    const done = ok => { if (!btn) return; btn.textContent = ok ? '✓ COPIED' : 'SELECT IT ABOVE'; setTimeout(() => { btn.textContent = '⧉ COPY INSTALL COMMAND'; }, 2000); };
    // the one clipboard (Clipboard API, then the execCommand fallback a locked-down WebView still allows): COPIED only on its true
    U.copyText(cmd).then(done);
  }
  function wireClaudeCliTile() {
    const on = (id, fn) => { const n = el(id); if (n) n.onclick = fn; };
    on('btn-claude-signin', startClaudeSignIn);
    on('btn-claude-cancel', cancelClaudeSignIn);
    on('btn-claude-open', () => { if (claudeCliFlow && claudeCliFlow.url) openExternalUrl(claudeCliFlow.url); });
    on('btn-claude-recheck', () => { SFX.click(); claudeCliState = null; refreshClaudeCliStatus(); });
    on('btn-claude-guide', () => openExternalUrl(CLAUDE_INSTALL_GUIDE));
    on('btn-claude-copy', copyClaudeInstall);
    on('btn-claude-code', submitClaudeCode);
    const ci = el('in-claude-code');
    if (ci) ci.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submitClaudeCode(); } };
  }

  /* ---------- STARNET MANAGED on the genesis screen ----------
     The subscription path for people who never want to see an API key: buy on starnetos.com, then the
     connect screen links this station to that account with ONE confirmed code — the same sidecar engine
     the STORE uses (/api/credits/link/*), painted into #starnet-block. The chip itself stays HIDDEN
     until the sidecar reports a cloud seam (linked or linkable): a build with no cloud must not offer
     a subscription it cannot link, so a CLOUD_LIVE=false install keeps a starnet-free connect screen. */
  let starnetLinked = false;          // last /api/credits truth — the WAKE gate reads this
  // last known managed balance (null = the service hasn't reported one) + where to buy. WAKE runs a REAL call
  // through managed admission, which refuses a $0 wallet before any model is reached — so a linked-but-empty
  // account must be said HERE, with the fix one button away, never as "your model didn't answer" (2026-08-22:
  // a first-time user signed in without buying credits and kept switching models trying to fix it).
  let starnetBalanceUsd = null, starnetPurchaseUrl = '', starnetLinkStatus = '';
  let _starnetBalancePoll = null;
  function stopStarnetBalancePoll() { if (_starnetBalancePoll) { clearInterval(_starnetBalancePoll); _starnetBalancePoll = null; } }
  function starnetOutOfCredit() { return starnetLinked && typeof starnetBalanceUsd === 'number' && !(starnetBalanceUsd > 0); }
  let userPickedProvider = false;     // a real chip click — the auto-promote below must never override it
  let _starnetLinkPoll = null, _starnetLinkPollBusy = false, _starnetLinkStarting = false, _starnetLinkGeneration = 0, _starnetStatusSeq = 0;
  function stopStarnetLinkPoll() {
    _starnetLinkGeneration++;
    _starnetLinkPollBusy = false;
    _starnetLinkStarting = false;
    if (_starnetLinkPoll) { clearInterval(_starnetLinkPoll); _starnetLinkPoll = null; }
  }
  async function revealStarnetGenesis(autoPick) {
    let linked = false, linkable = false;
    // the same wait as WAKE's status read below: the first read can be the one that self-heals the link (~16s)
    try { const j = await Harness.api.get('/api/credits?history=0', { timeoutMs: 20000 }); linked = !!(j && j.configured); } catch (_) {}
    if (!linked) { try { const j = await Harness.api.get('/api/credits/linkable'); linkable = !!(j && j.available); } catch (_) {} }
    starnetLinked = linked;
    const b = document.querySelector('.provider-row .prov[data-prov="starnet"]');
    if (b) b.classList.toggle('hidden', !(linked || linkable));
    // THE PROMOTED START: on a fresh create (never a resume, never over a real click) the revealed
    // hero becomes the default pick — the subscription path leads the funnel the moment it exists.
    if (autoPick && (linked || linkable) && !userPickedProvider && pickedProvider !== 'starnet') selectProviderUI('starnet');
    else if (pickedProvider === 'starnet') refreshStarnetGenesisStatus();
    return linked || linkable;
  }
  async function refreshStarnetGenesisStatus() {
    const statusEl = el('starnet-status'), linkBtn = el('btn-starnet-link'), switchBtn = el('btn-starnet-switch');
    if (!statusEl) return { answered: false, linked: starnetLinked, balanceUsd: null, linkStatus: 'unavailable' };
    let j = null;
    let answered = false;
    const seq = ++_starnetStatusSeq;
    const priorLinked = starnetLinked, priorPurchaseUrl = starnetPurchaseUrl;
    let timeout = null;
    try {
      // The wait must outlast the sidecar's own bounded worst case, so its answer always lands first: a link
      // self-heal retry's /v1/whoami (8s) + one /v1/balance read (8s). 10s used to lose that race on WAKE.
      // api.get's OWN deadline (15s by default) is the one that fires, so it carries the 20s (E29, 10-07); the race
      // below is only a backstop at the same bound, for an api.get that ever loses its deadline.
      j = await Promise.race([
        Harness.api.get('/api/credits?history=0', { timeoutMs: 20000 }),
        new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('credits status timeout')), 20000); })
      ]);
      answered = !!(j && typeof j.configured === 'boolean');
    }
    catch (e) {
      // /api/credits deliberately 404s when no account is linked. That is a definitive "not linked", not a
      // balance outage; preserve the one-button LINK guidance. Every other failure remains unavailable.
      if (/http 404\b/.test(String((e && e.message) || e))) { j = { configured: false }; answered = true; }
    }
    finally { if (timeout) clearTimeout(timeout); }
    // A slower old request must never repaint a newer account/balance answer. The caller gets UNKNOWN and may
    // retry; it never gets an old zero that could deny a funded account.
    if (seq !== _starnetStatusSeq) return { answered: false, linked: starnetLinked, balanceUsd: null, linkStatus: 'unavailable' };
    if (!answered) j = { configured: priorLinked, linkStatus: 'unavailable', purchaseUrl: priorPurchaseUrl };
    starnetLinked = !!(j && j.configured);
    starnetLinkStatus = (j && (j.linkStatus || j.reason)) ? String(j.linkStatus || j.reason) : '';
    starnetBalanceUsd = (starnetLinked && typeof j.balanceUsd === 'number' && isFinite(j.balanceUsd)) ? j.balanceUsd : null;
    starnetPurchaseUrl = (starnetLinked && j.purchaseUrl) ? String(j.purchaseUrl) : '';
    const result = () => ({ answered, linked: starnetLinked, balanceUsd: starnetBalanceUsd, linkStatus: starnetLinkStatus });
    const creditsBtn = el('btn-starnet-credits');
    if (pickedProvider !== 'starnet') { stopStarnetBalancePoll(); return result(); }   // pick moved on — don't repaint another provider's block
    if (starnetLinked && starnetLinkStatus === 'unavailable') {
      stopStarnetBalancePoll();
      statusEl.textContent = 'link saved on this station, but StarNet could not verify it right now — check your connection and try again.';
      statusEl.className = 'codex-status bad';
      if (linkBtn) linkBtn.classList.add('hidden');
      if (creditsBtn) creditsBtn.classList.add('hidden');
      if (switchBtn) switchBtn.classList.remove('hidden');
    } else if (starnetLinked && starnetOutOfCredit()) {
      // linked, wallet empty: the one state WAKE can never fix. Say it, offer the store, and keep polling the
      // balance so the moment the purchase lands this line flips green without a restart.
      statusEl.innerHTML = '<span class="conn-dot"></span>linked to your StarNet account — <b>no credits yet</b>. Waking your agent uses credits right away, so add some first.';
      statusEl.className = 'codex-status bad';
      if (linkBtn) linkBtn.classList.add('hidden');
      if (switchBtn) switchBtn.classList.remove('hidden');
      if (creditsBtn) { creditsBtn.classList.remove('hidden'); creditsBtn.onclick = () => { SFX.click(); if (starnetPurchaseUrl) openExternalUrl(starnetPurchaseUrl); }; }
      if (!_starnetBalancePoll) _starnetBalancePoll = setInterval(() => { if (pickedProvider === 'starnet' && starnetOutOfCredit()) refreshStarnetGenesisStatus(); else stopStarnetBalancePoll(); }, 10000);
    } else if (starnetLinked) {
      stopStarnetBalancePoll();
      const bal = (starnetBalanceUsd == null) ? '' : ' · $' + starnetBalanceUsd.toFixed(2) + ' available';
      statusEl.innerHTML = '<span class="conn-dot"></span>linked to your StarNet account' + esc(bal) + ' — your agents run on your subscription';
      statusEl.className = 'codex-status ok';
      if (linkBtn) linkBtn.classList.add('hidden');
      if (creditsBtn) creditsBtn.classList.add('hidden');
      if (switchBtn) switchBtn.classList.remove('hidden');
    } else {
      stopStarnetBalancePoll();
      if (creditsBtn) creditsBtn.classList.add('hidden');
      if (switchBtn) switchBtn.classList.add('hidden');
      statusEl.textContent = starnetLinkStatus === 'revoked' || starnetLinkStatus === 'link_revoked'
        ? 'this station’s previous link was removed from your account — link it again to reconnect your credits.'
        : 'not linked — connect the subscription you bought on starnetos.com (takes one click + a code)';
      statusEl.className = 'codex-status' + (starnetLinkStatus === 'revoked' || starnetLinkStatus === 'link_revoked' ? ' bad' : '');
      if (linkBtn) linkBtn.classList.remove('hidden');
    }
    return result();
  }
  // A station can be linked to a DIFFERENT StarNet login than the browser account that owns the purchase.
  // Genesis used to auto-recognize that old device and offer only ADD CREDITS, trapping a paid beginner on
  // the wrong account. Switching clears both credential halves, re-reads provider truth, and starts the normal
  // pairing flow immediately — no Terminal, logs, reinstall, or trip through Settings required.
  async function switchStarnetAccount() {
    SFX.click();
    stopStarnetLinkPoll(); stopStarnetBalancePoll(); _starnetStatusSeq++;
    const statusEl = el('starnet-status'), switchBtn = el('btn-starnet-switch');
    if (switchBtn) switchBtn.disabled = true;
    if (statusEl) { statusEl.textContent = 'disconnecting this account so you can link the one with your credits…'; statusEl.className = 'codex-status'; }
    try {
      const invoke = window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke;
      if (invoke) await invoke('harness_clear_credits_token');
      const response = await Harness.api.post('/api/credits/unlink', {});
      if (!response || !response.ok || !response.j || response.j.ok !== true || response.j.unlinked !== true) throw new Error('unlink refused');
      if (Harness.refreshCreditsConfigured) await Harness.refreshCreditsConfigured();
      starnetLinked = false; starnetBalanceUsd = null; starnetPurchaseUrl = ''; starnetLinkStatus = '';
      if (switchBtn) { switchBtn.classList.add('hidden'); switchBtn.disabled = false; }
      startStarnetLink();
    } catch (_) {
      if (statusEl) { statusEl.textContent = 'could not disconnect this account safely — try again.'; statusEl.className = 'codex-status bad'; }
      if (switchBtn) switchBtn.disabled = false;
    }
  }
  // Mint a pairing code, open the browser to confirm it, poll until linked. The device token never enters
  // this WebView: the sidecar holds it, and on desktop Rust immediately moves it into the OS keychain.
  function startStarnetLink() {
    if (_starnetLinkStarting) return;
    SFX.click();
    stopStarnetLinkPoll();
    _starnetLinkStarting = true;
    _starnetStatusSeq++; // an older status read cannot replace the active connection message
    const generation = _starnetLinkGeneration;
    const statusEl = el('starnet-status'), codeEl = el('starnet-code'), openBtn = el('btn-starnet-open');
    const progress = el('connect-msg');
    if (progress) { progress.className = 'msg info'; progress.textContent = 'Opening your StarNet account…'; }
    const fail = t => { statusEl.textContent = t; statusEl.className = 'codex-status bad'; codeEl.classList.add('hidden'); openBtn.classList.add('hidden'); if (progress) { progress.className = 'msg bad'; progress.textContent = t; } };
    statusEl.textContent = 'requesting a link code…'; statusEl.className = 'codex-status';
    // A failure keeps WHAT failed (Friendly.linkStartFailure words it): the station's own POST never answering is a
    // local-engine fault, not "the link service"; a sidecar reply carries its classification of the cloud failure.
    const startFail = info => Object.assign(new Error('start failed'), { linkStart: info });
    Harness.api.post('/api/credits/link/start', { deviceName: 'StarNet Station' })
      .then(r => { if (generation !== _starnetLinkGeneration) return null; if (!r || !r.ok) throw startFail({ status: r && r.status, j: r && r.j, why: r ? Harness.api.why(r) : '' }); return r.j; },
        () => { throw startFail({ local: true }); })
      .then(j => {
        if (generation !== _starnetLinkGeneration) return;
        if (!j || !j.code) throw new Error('no code');
        codeEl.textContent = j.code; codeEl.classList.remove('hidden');
        if (progress) progress.textContent = 'Confirm the code in your browser to connect.';
        openBtn.classList.remove('hidden');
        openBtn.onclick = () => openExternalUrl(j.verifyUrl);
        statusEl.textContent = 'confirm this code in your browser (opening the link page now)…';
        openExternalUrl(j.verifyUrl);
        const expiresAt = Number(j.expiresAt) || 0;
        const tick = () => {
          if (generation !== _starnetLinkGeneration || _starnetLinkPollBusy) return;
          if (expiresAt && Date.now() > expiresAt) { stopStarnetLinkPoll(); fail('that code expired — start again'); return; }
          _starnetLinkPollBusy = true;
          Harness.api.post('/api/credits/link/poll', { code: j.code })
            .then(r2 => (r2 && r2.ok) ? r2.j : {})
            .then(p => {
              if (generation !== _starnetLinkGeneration) return;
              if (p && p.linked) {
                stopStarnetLinkPoll(); SFX.open();
                if (progress) progress.textContent = 'StarNet connected.';
                codeEl.classList.add('hidden'); openBtn.classList.add('hidden');
                // desktop: move the fresh token file → OS keychain NOW (Rust reads + moves; the token
                // never passes through here), then teach Harness the credential exists so
                // configured('starnet') answers true without a restart.
                const invoke = window.__TAURI__ && window.__TAURI__.core && window.__TAURI__.core.invoke;
                const adopt = invoke ? Promise.resolve(invoke('harness_adopt_credits_token')).catch(() => false) : Promise.resolve(false);
                // The poll response is the first authoritative statement about the account that was JUST
                // confirmed. Seed the screen from it immediately, then re-read /api/credits after keychain
                // adoption. An older linked account's cached $0 must never survive across this boundary.
                starnetLinked = true;
                starnetBalanceUsd = (typeof p.balanceUsd === 'number' && isFinite(p.balanceUsd)) ? p.balanceUsd : null;
                starnetLinkStatus = p.balanceVerified === false ? 'unavailable' : 'valid';
                adopt
                  .then(() => (Harness.refreshCreditsConfigured ? Harness.refreshCreditsConfigured() : null))
                  .then(() => { refreshStarnetGenesisStatus(); loadModels('starnet'); });
                return;
              }
              if (p && (p.status === 'expired' || p.status === 'consumed' || p.status === 'unknown' || p.status === 'invalid')) {
                stopStarnetLinkPoll(); fail('that code is no longer valid — start again');
              }
            })
            .catch(() => {})
            .finally(() => { if (generation === _starnetLinkGeneration) _starnetLinkPollBusy = false; });
        };
        _starnetLinkPoll = setInterval(tick, 2000);
      })
      .catch(e => {
        if (generation !== _starnetLinkGeneration) return;
        fail((typeof Friendly !== 'undefined' && Friendly.linkStartFailure) ? Friendly.linkStartFailure(e && e.linkStart) : 'could not reach the link service — try again');
      })
      .finally(() => { if (generation === _starnetLinkGeneration) _starnetLinkStarting = false; });
  }

  // the SKIN picker: choose which sprite set (teddy bear, pepe, …) the new agent wears. The chosen
  // id rides on agent.skin and is read by the sprite engine (assets.js drawBody → DATA.SKINS).
  // A live preview STAGE on the right (shared SkinStage) plays the picked (or hovered) skin's real
  // walk cycle big enough to actually read — a 40px still of a chunky sprite is unidentifiable.
  function buildSkins() {
    const wrap = el('skin-picker'); if (!wrap || typeof DATA === 'undefined' || !DATA.SKINS) return;
    wrap.innerHTML = '';
    if (!DATA.SKINS[pickedSkin]) pickedSkin = DATA.DEFAULT_SKIN;
    // DEFAULT-FIRST ordering: the default skin leads, followed by its near-identical recolor family (grouped so
    // they read as variants of ONE skin), then the distinct characters — instead of the default sitting buried
    // 10th behind nine characters. Data order (data-shim.js) is untouched; this is purely the render order.
    const def = DATA.DEFAULT_SKIN;
    const inFamily = id => id === def || id.indexOf(def + '_') === 0;
    const ids = Object.keys(DATA.SKINS);
    const ordered = [def, ...ids.filter(id => id !== def && inFamily(id)), ...ids.filter(id => !inFamily(id))].filter(id => DATA.SKINS[id]);
    // stage handle (assigned by the mount below): drive THIS stage, not the module-level shortcut, which
    // belongs to whichever picker mounted last once more than one is on screen.
    let stage = null;
    ordered.forEach(id => {
      const sk = DATA.SKINS[id];
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'skin-thumb' + (id === pickedSkin ? ' sel' : '');
      b.title = sk.name || id; b.setAttribute('aria-pressed', String(id === pickedSkin));
      const img = document.createElement('img');
      img.src = 'assets/sprites/' + sk.set + '/rot_south.png';
      img.alt = sk.name || id; img.draggable = false;
      b.appendChild(img);
      b.onclick = () => {
        pickedSkin = id;
        [...wrap.children].forEach(x => { const on = x === b; x.classList.toggle('sel', on); x.setAttribute('aria-pressed', String(on)); });
        if (stage) stage.show(id);
        SFX.click();
      };
      // hover scrubs the stage so you can compare without committing; leaving snaps back to the pick
      b.onmouseenter = () => { if (stage) stage.show(id); };
      wrap.appendChild(b);
    });
    wrap.onmouseleave = () => { if (stage) stage.show(pickedSkin); };
    if (typeof SkinStage !== 'undefined') stage = SkinStage.mount(el('skin-stage-img'), el('skin-stage-name'), pickedSkin, {root:wrap});
  }

  /* ---------- VOICE & MANNER (the create-screen personality system) ----------
     A grounded archetype is the base; the FINE-TUNE dials + a free-text note tune it past the preset.
     pickedPersona/pickedTraits/pickedCustomVoice flow onto the agent at onWake and into the prompt via
     Personas.compose. Each card shows a sample line so choosing a voice is fun; a live preview echoes
     how the picked voice (plus any tuning) actually sounds. */
  function buildVoice() {
    const wrap = el('voice-archetypes'); if (!wrap || typeof Personas === 'undefined') return;
    if (!Personas.exists(pickedPersona)) pickedPersona = Personas.DEFAULT_ID;
    pickedPersona = Personas.resolve(pickedPersona);   // collapse any legacy id to its grounded archetype
    wrap.innerHTML = '';
    const personalityHelp = el('ov-personality-help');
    const helpText = 'Fine-tune later in your Overseer’s settings.';
    if (personalityHelp) personalityHelp.textContent = helpText;
    let armedChip = null;   // the UNHINGED chip while it awaits its second press (house two-press confirm)
    const disarm = () => { if (personalityHelp) personalityHelp.textContent = helpText; if (armedChip) { armedChip.textContent = armedChip.dataset.name; armedChip.classList.remove('arm'); armedChip = null; } };
    Personas.list().forEach(p => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'ov-vchip' + (p.id === pickedPersona ? ' sel' : '');
      chip.title = p.vibe;
      chip.textContent = p.name;
      chip.dataset.name = p.name;
      chip.setAttribute('aria-pressed', String(p.id === pickedPersona));
      if (personalityHelp) chip.setAttribute('aria-describedby', 'ov-personality-help');
      chip.onclick = () => {
        // UNHINGED curses for real, so its chip arms first (same two-press pattern as the delete buttons):
        // press one names what it means, press two selects. Once confirmed, it's a normal chip this screen.
        if (p.id === 'unhinged' && Personas.effective(p.id, pickedTraits).profanity > 0 && pickedPersona !== 'unhinged' && !unhingedConfirmed && armedChip !== chip) {
          disarm();
          armedChip = chip;
          chip.classList.add('arm');
          if (personalityHelp) personalityHelp.textContent = 'Uses profanity. Select Unhinged again to confirm.';
          else chip.textContent = 'UNHINGED — SURE? it swears, for real';
          SFX.click();
          return;
        }
        if (p.id === 'unhinged') unhingedConfirmed = true;
        disarm();
        pickedPersona = p.id;
        [...wrap.children].forEach(x => { const on = x === chip; x.classList.toggle('sel', on); x.setAttribute('aria-pressed', String(on)); });
        SFX.click(); renderVoicePreview();
      };
      wrap.appendChild(chip);
    });
    renderVoicePreview();
  }

  // Voice fine-tune UI (trait dials / extras toggles / free-text note) REMOVED from the create screen
  // (2026-07-09 decision): the archetype chip is the whole genesis voice choice. pickedTraits /
  // pickedCustomVoice remain as state so RESUMED agents keep the voiceTraits/customVoice they already
  // carry — Personas.compose still honors them; a fresh create simply never sets them.

  // The sample-reply quote is GONE from personality selection (Andrew, 2026-07-20): the chip's name +
  // vibe tooltip are the whole pitch. This block now renders ONLY the legacy "tuned:" readout for
  // resumed agents that still carry voiceTraits (fine-tune UI removed 2026-07-09); a fresh create
  // renders nothing here.
  function renderVoicePreview() {
    const pv = el('voice-preview'); if (!pv || typeof Personas === 'undefined') return;
    const p = Personas.get(pickedPersona);
    const tweaks = [];
    if (Personas.TRAITS) Personas.TRAITS.forEach(t => {
      const v = pickedTraits[t.key];
      if (v != null && v !== t.neutral) tweaks.push(t.ends[v > t.neutral ? 1 : 0]);
    });
    if (Personas.TOGGLES) Personas.TOGGLES.forEach(g => { if (pickedTraits[g.key]) tweaks.push(g.label.toLowerCase()); });
    pv.innerHTML = '';
    if (!tweaks.length) return;
    const m = document.createElement('div'); m.className = 'vp-meta';
    m.textContent = p.name + ' · tuned: ' + tweaks.join(', ');
    pv.appendChild(m);
  }

  // Recovery locks identity and prefills the saved provider and model.
  function initConnect(prefillName, isRecovery, savedAgent) {
    const recovery = !!isRecovery && !!savedAgent;
    el('in-key').value = Harness.getKey();
    // remember what the field was pre-seeded with (browser BYOK: a real stored key; desktop keychain: '') so
    // onWake can ask ONCE before an edited value silently replaces a stored key. Reset the confirm latch for
    // this fresh screen. (An empty prefill means there's nothing to overwrite — the guard stays dormant.)
    prefilledKey = el('in-key').value || '';
    keyOverwriteConfirmed = false;
    unhingedConfirmed = false;   // each fresh create screen re-arms the UNHINGED two-press confirm
    // desktop: the key lives in the OS keychain (getKey returns ''); show that it's already set.
    if (Harness.configured && Harness.configured() && !el('in-key').value) {
      el('in-key').placeholder = '•••••••• stored in keychain — leave blank to keep';
    }
    // RESUME pre-fills the saved agent's model; a fresh screen carries the last-used model.
    genesisAutoFill = '';   // a SAVED model, never a default this screen filled: no later catalog load may replace it
    el('in-model').value = recovery ? (savedAgent.model || Harness.getModel()) : Harness.getModel();
    if (prefillName) el('in-name').value = prefillName;
    // a fresh create screen carries no stale voice picks — reset the module-level state so fine-tune
    // dials / a custom-voice note from an abandoned create session never ride onto the next agent.
    // In RESUME the saved agent's own identity is authoritative — seed the pickers FROM it so the read-only
    // view shows the real skin/voice/approval (and onWake, were it ever reached, wouldn't downgrade them).
    if (recovery) {
      pickedTraits = Object.assign({}, savedAgent.voiceTraits || {});
      pickedCustomVoice = savedAgent.customVoice || '';
      pickedPersona = savedAgent.personaId || ((typeof Personas !== 'undefined') ? Personas.DEFAULT_ID : 'professional');
      pickedApproval = (savedAgent.approvalMode === 'full') ? 'full' : 'ask';
      pickedSkin = savedAgent.skin || pickedSkin;
    } else {
      pickedTraits = {}; pickedCustomVoice = ''; pickedPersona = (typeof Personas !== 'undefined') ? Personas.DEFAULT_ID : 'professional';
      pickedApproval = 'ask';   // a fresh create screen defaults to the safe posture (color is fixed: the lead's gold)
    }
    buildPhosphor();
    buildSkins();
    buildVoice();
    buildApproval();
    // the hero nameplate tracks the name field live; picking an approval mode updates the second line.
    if (el('in-name')) el('in-name').oninput = updateNameplate;
    updateNameplate();
    applyRecoveryMode(recovery, savedAgent);
    // fresh screen: release any stale WAKE latch and drop the WAKING… label stash (applyRecoveryMode set the real
    // label just above), so a re-entry after an errored attempt has a live, correctly-labelled WAKE button.
    waking = false; { const wb = el('btn-wake'); if (wb) { wb.disabled = false; delete wb.dataset.idleLabel; } }
    el('btn-back').onclick = onConnectBack;
    el('btn-wake').onclick = onWake;
    // Enter commits from ANY of the core text fields (name / key / model), not just the name — so a Commander
    // who fills the key or types a model slug and hits Enter wakes the agent instead of nothing happening.
    const enterWakes = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (!e.repeat) onWake(); } };   // a held Enter never answers "press WAKE again"
    el('in-name').onkeydown = enterWakes;
    // Enter reaches WAKE before the box says it changed: a key just typed asks for its list first (the click on WAKE leaves the box, which does)
    el('in-key').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing && !e.repeat && genesisFrom !== genesisRoute() && el('in-key').onchange) el('in-key').onchange(); enterWakes(e); };
    wireModelField();   // #in-model is a search combobox over #model-pop; it owns its keydown (Enter picks a row, else WAKEs)
    // provider toggle + ChatGPT sign-in wiring; selectProviderUI() also loads the right model catalog.
    // Clear the model on a real USER switch so the new provider's own newest model fills it instead of a
    // cross-provider slug (a bare ChatGPT id bleeding onto OpenRouter, which needs its vendor prefix). The programmatic call
    // below (resume) keeps the saved model — it never routes here.
    document.querySelectorAll('.provider-row .prov').forEach(b => { b.onclick = () => {
      if (b.dataset.prov === 'starnet' && _starnetLinkStarting) return;
      SFX.click(); userPickedProvider = true;
      if (b.dataset.prov !== pickedProvider) { el('in-model').value = ''; window.OverseerSetup?.reflectModel({ id: '', name: '' }, b.dataset.prov, null); }   // the model button too: a slow list left the last card's model on it
      selectProviderUI(b.dataset.prov);
      window.OverseerSetup?.beginConnection();
      // The explicit StarNet card click starts account connection; automatic selection never opens a window.
      if (b.dataset.prov === 'starnet' && !starnetLinked) startStarnetLink();

    }; });
    // the long-tail providers start folded behind ＋ MORE so a first-run user faces 6 chips, not 15.
    // selectProviderUI() unfolds the row itself whenever the active provider lives in the tail.
    const provRow = document.querySelector('.provider-row'), provMore = el('prov-more');
    if (provRow && provMore) {
      setProviderRowExpanded(false);   // collapse the tail + COMPUTE the "＋ N MORE" label from the live tail count (never hardcoded)
      provMore.onclick = () => { SFX.click(); setProviderRowExpanded(provRow.classList.contains('collapsed')); };
    }
    // the sign-in block is SHARED by every keyless OAuth provider — dispatch on the current pick.
    // On the merged OPENAI card the sign-in half IS ChatGPT/codex.
    const codexHere = () => pickedProvider === 'codex' || pickedProvider === 'openai';
    el('btn-codex-signin').onclick = () => (codexHere() ? startCodexSignIn() : startOAuthSignIn(pickedProvider));
    wireClaudeCliTile();
    el('btn-codex-logout').onclick = () => (codexHere() ? codexLogout() : oauthGenesisLogout(pickedProvider));
    // STARNET MANAGED: reveal the hero only when this station actually has a cloud seam, and wire its link
    // flow. On a fresh create the revealed hero also becomes the default pick (the promoted easiest start);
    // a resume keeps the agent's saved provider.
    userPickedProvider = false;
    { const sl = el('btn-starnet-link'); if (sl) sl.onclick = () => startStarnetLink(); }
    { const ss = el('btn-starnet-switch'); if (ss) ss.onclick = () => switchStarnetAccount(); }
    revealStarnetGenesis(!recovery);
    // BYOK key-safety note: collapsed by default, expanded by its own disclosure toggle (progressive disclosure).
    { const bt = el('byok-toggle'), bn = el('byok-note');
      if (bt && bn) {
        bn.classList.add('hidden'); bt.setAttribute('aria-expanded', 'false'); bt.textContent = '▸ where does my key go?';
        bt.onclick = () => { const open = !bn.classList.toggle('hidden'); bt.setAttribute('aria-expanded', String(open)); bt.textContent = (open ? '▾' : '▸') + ' where does my key go?'; SFX.click(); };
      } }
    // RESUME/recovery honours the agent's saved provider; a FRESH create screen leads with the beginner-first
    // default (pickedProvider = 'codex' — sign in with ChatGPT, no API key), the top of the zero-to-value funnel.
    selectProviderUI(recovery ? Harness.getProv() : pickedProvider);
    if (typeof OverseerSetup !== 'undefined') OverseerSetup.init(recovery, { refreshModel: updateHint, closeModel: closeModelPop });
    // INITIAL FOCUS: fresh create → the name field (the natural first action); RESUME → the credential control the
    // Commander must act on (the ChatGPT sign-in button on the keyless Codex path, else the key box). NEVER the
    // model field (focusing it springs the popover open) and never the phosphor swatches (the old Tab-start bug).
    setTimeout(() => {
      try {
        if (!recovery) { const n = el('in-name'); if (n) n.focus(); }
        else if (resumeUnsettled(Harness.readiness(Harness.getProv()))) { const b = el('btn-back'); if (b) b.focus(); }   // the banner says press RETRY AUTO-RESUME
        else if (pickedProvider === 'starnet') { const c = el('btn-starnet-link'); if (c) c.focus(); }
        else if (isOAuthProviderId(pickedProvider)) { const c = el('btn-codex-signin'); if (c) c.focus(); }
        else { const k = el('in-key'); if (k && el('key-block') && !el('key-block').classList.contains('hidden')) k.focus(); else { const c = el('btn-codex-signin'); if (c) c.focus(); } }
      } catch (_) {}
    }, 0);
  }

  // Use the station’s live readiness to distinguish an unsettled check from missing credentials.
  function resumeUnsettled(r) {
    const st = r && r.credential ? r.credential.status : '';
    return !r || r.cached === true || st === 'unknown' || st === 'unavailable';
  }
  function resumeAskLine(provider) {
    const p = normalizeProviderId(provider);
    const r = (typeof Harness !== 'undefined' && Harness.readiness) ? Harness.readiness(p) : null;
    if (resumeUnsettled(r)) return providerLabel(p) + ' has not confirmed its connection yet — press RETRY AUTO-RESUME.';
    if (r.unattendedReady === true) return providerLabel(p) + ' is ready — press RETRY AUTO-RESUME.';
    if (providerNeedsKey(p)) return 'Enter your key to continue.';
    return 'Reconnect ' + providerLabel(p) + ' below to continue.';
  }
  // The RESUME banner, re-painted from the station's latest answer (applyRecoveryMode, each answer watchResume reads, a WAKE
  // that bounced, and each answer the screen's own Claude Code tile hears). It speaks for the SAVED provider, the one RETRY
  // AUTO-RESUME resumes: a WAKE that bounced has already switched the station to the provider it tried (third review).
  function paintResumeBanner() {
    const banner = el('cc-recovery'); if (!banner || banner.classList.contains('hidden')) return;
    banner.innerHTML = 'RESUMING <b>' + U.esc(banner.dataset.agentName || 'your agent') + '</b> — your agent is safe. ' + U.esc(resumeAskLine((resumingSaved && savedStationProv(resumingSaved)) || Harness.getProv()));
  }
  // The Claude Code tile just heard `claude auth status` (which feeds the station): while RESUME shows, re-ask the station and
  // re-paint the banner from its answer, so the banner never contradicts the tile beside it (second review).
  function resumeReask() {
    if (!resumingSaved || !el('screen-connect').classList.contains('active')) return;
    Promise.resolve(Harness.refreshProviderReadiness()).then(() => paintResumeBanner(), () => {});
  }
  /* RESUME KEEPS ASKING (11-17 review): RESUME that opened on an answer the station had not settled (none within the boot's
     wait, or Claude Code's sign-in check ran past the station's own bound) keeps asking the station, bounded (every 2s for
     60s). Each answer re-paints the banner, so it never goes stale under a tile that has since confirmed; a READY answer on
     a screen the Commander has not touched resumes exactly as RETRY AUTO-RESUME would (the screen's own Claude Code tile
     runs a fresh `claude auth status`, which feeds the station). ANY touch of the screen ends it: the Commander's own click,
     key or edit anywhere on RESUME (a provider or model picked, the model catalog opened — it lives inside the screen —, a
     key typed, RESTORE BACKUP), as do a re-entry, a WAKE and a restore (second review: it resumed under an open model
     catalog, over a model just picked, and beside a restore). A modifier key on its own is not a touch (third review: Alt
     on the way to another window, or a screenshot chord, ended the asking). */
  const RESUME_IDLE_KEYS = /^(Shift|Control|Alt|AltGraph|Meta|OS|CapsLock|NumLock|ScrollLock|Fn|FnLock|PrintScreen)$/;
  let resumeWatch = 0, resumeTouchWired = false;
  function watchResume(provider) {
    const screen = el('screen-connect'), dialog = el('ov-model-dialog');
    if (!resumeTouchWired && screen.addEventListener) {
      resumeTouchWired = true;
      ['pointerdown', 'keydown', 'input', 'change'].forEach(t => screen.addEventListener(t, e => { if (e.isTrusted && !(e.type === 'keydown' && RESUME_IDLE_KEYS.test(e.key || ''))) resumeWatch++; }, true));
    }
    const mine = ++resumeWatch, ticket = doorSeq, p = normalizeProviderId(provider), until = Date.now() + 60000;
    const untouched = () => mine === resumeWatch && ticket === doorSeq && !waking && !!resumingSaved && !(dialog && dialog.open)
      && screen.classList.contains('active') && screen.classList.contains('recovery')
      && normalizeProviderId(pickedProvider) === p && (el('in-key').value || '') === prefilledKey;
    (async () => {
      while (Date.now() < until) {
        await new Promise(r => setTimeout(r, 2000));
        if (!untouched()) return;
        await Harness.refreshProviderReadiness();
        if (!untouched()) return;
        paintResumeBanner();
        if (Harness.configured(p)) { reentry(); return; }
        if (!resumeUnsettled(Harness.readiness(p))) return;   // a settled "no" (signed out, a key refused) waits for the Commander
      }
    })().catch(() => {});
  }
  function applyRecoveryMode(recovery, savedAgent) {
    const screen = el('screen-connect');
    if (screen) screen.classList.toggle('recovery', recovery);
    // EXPORT is only meaningful when there's a saved agent to back up — surface it in RESUME mode (the title
    // screen that used to host it is gone), hide it on a fresh first run where there's nothing yet.
    const exp = el('btn-export'); if (exp) exp.classList.toggle('hidden', !recovery);
    // BACK only exists in RESUME (it re-runs auto-resume). On a fresh first run the create screen is the
    // root — a dead BACK button that does nothing only teaches "buttons here may not work". Hide it.
    const back = el('btn-back'); if (back) back.classList.toggle('hidden', !recovery);
    const banner = el('cc-recovery');
    const title = el('cc-title'), sub = el('cc-sub'), mode = el('cc-mode');
    const wake = el('btn-wake');
    // the identity fields resume must NOT let the Commander re-spec — visually muted, kept in the DOM so onWake
    // (if ever reached) still reads the seeded values rather than blanks.
    const locked = ['in-name', 'skin-picker', 'voice-archetypes', 'voice-preview',
                    'approval-picker', 'phosphor-swatches'];
    if (recovery) {
      const nm = (savedAgent && savedAgent.name) || 'your agent';
      if (banner) {
        banner.classList.remove('hidden');
        banner.dataset.agentName = nm;
        paintResumeBanner();
      }
      if (resumeUnsettled(Harness.readiness(Harness.getProv()))) watchResume(Harness.getProv());
      if (title) title.textContent = 'RESUME ' + nm.toUpperCase();
      if (sub) sub.innerHTML = 'your station is intact — this only re-connects the <b>brain</b>. Identity stays as you left it.';
      if (mode) mode.textContent = 'RESUME';
      if (wake) wake.textContent = '⏼ RESUME STATION ▸';
      // BACK here doesn't go "back" — onConnectBack() re-runs auto-resume (a fresh credential check may now pass
      // straight into the station). Label it for what it does so it doesn't read as a dead retreat button.
      if (back) back.textContent = '↻ RETRY AUTO-RESUME';
      locked.forEach(id => { const n = el(id); if (n) { n.classList.add('field-locked'); n.setAttribute('aria-disabled', 'true'); } });
      const nameIn = el('in-name'); if (nameIn) { nameIn.readOnly = true; nameIn.tabIndex = -1; }
    } else {
      if (banner) { banner.classList.add('hidden'); banner.innerHTML = ''; }
      if (title) title.textContent = 'Create your Overseer';
      if (sub) sub.textContent = 'One mind to run your station. Build your crew from here.';
      if (mode) mode.textContent = 'GENESIS';
      if (wake) wake.textContent = '⏼ WAKE OVERSEER ▸';
      locked.forEach(id => { const n = el(id); if (n) { n.classList.remove('field-locked'); n.removeAttribute('aria-disabled'); } });
      const nameIn = el('in-name'); if (nameIn) { nameIn.readOnly = false; nameIn.removeAttribute('tabindex'); }
    }
  }

  // BACK from the connect screen. With the title screen gone there's nowhere to retreat TO, so BACK is a
  // context move: in RESUME it re-runs auto-resume (a fresh credential check may now pass straight in); on a
  // fresh first run it's a no-op beyond dropping any in-flight codex poll (the create screen is the root).
  async function onConnectBack() {
    if (restoring) return;   // a restored backup is being written: it re-enters with the restored save itself
    SFX.click(); stopCodexPoll();
    const saved = resumableSave().doc;   // #121: the in-memory save when the browser cache could not hold it
    if (saved && saved.agent) {
      // RETRY must re-ask, not re-read. A StarNet station's "configured" flag is read ONCE at boot; when the
      // account service was down then (issue #76), retry kept consulting that stale false and bounced straight
      // back to this screen even after the link was healthy again. Re-read the sidecar's live answer first.
      if (savedStationProv(saved) === 'starnet' && Harness.refreshCreditsConfigured) {
        const back = el('btn-back'); if (back) back.disabled = true;
        const ticket = doorSeq;
        try { await Harness.refreshCreditsConfigured(); } catch (_) {}
        finally { if (back) back.disabled = false; }
        if (ticket !== doorSeq) return;   // ONE DOOR: a WAKE or another re-entry entered while the link was re-read
      }
      reentry(); return;
    }
    // fresh first run — nothing behind the create screen; just stay put.
  }

  // The single re-entry point that replaces the old title screen for any "leave the game / lost creds" path
  // (disconnect, recovery, back). Preserves the agent ALWAYS: if creds are in hand it resumes straight into the
  // station; otherwise it shows the connect screen in RESUME mode. Only a genuine no-save state falls through
  // to a fresh creation.
  // #121: the save a re-entry resumes. Normally the browser cache. When the cache could not hold this station (the
  // browser's per-site storage cap), the cache is stale or already removed and the newest save lives in memory:
  // the envelope this page last queued for the station file, or the station file's copy that boot resumed.
  // Never read the cache then — it would revert the station, or (removed) open a brand-new creation over it.
  function resumableSave() {
    const mem = (typeof CloudSave !== 'undefined' && CloudSave.memorySave) ? CloudSave.memorySave() : null;
    if (mem && mem.agent) return { doc: mem, memory: true };
    return { doc: Save.has() ? Save.load() : null, memory: false };
  }

  /* THE RESUME DECISION, one for boot and every re-entry: a saved station goes straight back in when a key is in hand, on
     codex (its tokens live on the station; a dead one surfaces as a run error that asks for a new sign-in), or when the
     STATION says the saved provider is ready. An answer the station is still working out (Harness.settleReadiness: no
     answer yet, or Claude Code's first sign-in check still running) is waited for, bounded, before RESUME is chosen:
     11-17 a cold boot showed a signed-in Claude Code station "Enter your key to continue" because the station's first
     `claude auth status` had not returned yet. */
  async function savedCanResume(opts) {
    if (Harness.getKey() || Harness.getProv() === 'codex' || Harness.getProv() === 'antigravity') return true;
    if (Harness.settleReadiness) await Harness.settleReadiness(Harness.getProv(), opts);
    return !!(Harness.configured && Harness.configured());
  }
  // The boot veil says what that wait is for, in the station's own words: "checking CLAUDE CODE sign-in" only while the
  // station's fresh answer reports its check running (credential 'unknown'; the cache's no-answer row reads 'unknown' too,
  // but `cached`); with no answer from the station yet, "establishing local uplink".
  function bootVeilLine(row) {
    const line = document.querySelector('#screen-boot .boot-line'); if (!line) return;
    const dots = line.querySelector('.boot-dots');
    line.textContent = (row && row.cached === false && row.credential && row.credential.status === 'unknown')
      ? 'checking ' + providerLabel(row.provider) + ' sign-in' : 'establishing local uplink';
    if (dots) line.appendChild(dots);
  }

  /* ONE DOOR (11-17 review). RESUME has two ways in, and both wait on the station: WAKE (onWake: the station re-checks the
     sign-in, one real call, then resume) and a re-entry (RETRY AUTO-RESUME, a restored backup: reentry re-asks, then
     resumes or re-renders RESUME). Their answers can land in either order, so `doorSeq` decides who acts: each re-entry
     takes a ticket when it starts, whoever ENTERS the station takes one as it enters, and an answer that lands holding an
     older ticket stands down (no screen change, no entry). Before it, RETRY pressed during a WAKE resumed the station and
     the WAKE then fell through to its new-Overseer path over it (the saved Overseer's memory wiped), or entered twice.
     A RESTORED BACKUP replaces the very save the others would resume, so it takes the door as it starts writing, holds
     WAKE and RETRY (`restoring`) until it re-enters with the restored save, and never starts beside a WAKE in flight or
     under a running station (second review: the old save resumed, then the restore entered over it). */
  let doorSeq = 0, restoring = false;
  async function reentry() {
    const seq = ++doorSeq;
    const current = () => seq === doorSeq;
    const resumable = resumableSave();
    // FORWARD-VERSION GATE (P0.3): a re-entry (disconnect / back / recovery) must not fall through to a fresh
    // create when the stored save is from a NEWER build — Save.load() returns null for it, which would look like
    // "no save" and clobber it on first persist(). Stop at the honest update gate; the save stays untouched.
    if (!resumable.memory && Save.isFuture && Save.isFuture()) { showFutureSaveGate(Save.loadStatus().version); return; }
    const saved = resumable.doc;
    if (saved && saved.agent) {
      migrateLegacyReasoning(saved);   // before any saved effort reaches the wire (0.12.5 reasoning migration)
      if (savedStationProv(saved) && Harness.setProv) Harness.setProv(savedStationProv(saved));
      if (savedStationEffort(saved) && Harness.setReasoningEffort) Harness.setReasoningEffort(savedStationEffort(saved));
      // RETRY re-asks, never re-reads (#76's rule, for every provider); an answer still being worked out holds the boot veil
      // (only while this re-entry still holds the door: a superseded one never covers the screen its successor chose)
      const ready = await savedCanResume({ reask: true, stop: () => !current(),
        onPending: row => { if (!current()) return; if (!el('screen-boot').classList.contains('active')) show('screen-boot'); bootVeilLine(row); } });
      if (!current()) return;   // a newer re-entry, or a WAKE that entered meanwhile, owns the outcome
      if (ready) {
        doorSeq++; resumingSaved = null; resumeInto(saved); return;   // entering takes the door: a WAKE still testing its wire stands down
      }
      doorSeq++;   // re-rendering RESUME takes the door too: a WAKE pressed while this re-entry was asking (it holds this ticket) stands down, so the re-armed button never runs a second attempt beside it (third review)
      resumingSaved = saved;
      show('screen-connect'); initConnect(saved.agent.name, true, saved.agent);
      el('connect-msg').textContent = '';
      return;
    }
    startCreation();
  }

  // WAKE is a ONE-SHOT: a double-click, or Enter-then-click, must never run enterGame twice (that would
  // double-spawn the hero and double-reset every store). `waking` latches for the whole attempt; a validation
  // bounce releases it so the Commander can fix the input and retry (NEVER blocking entry — sandbox law), while a
  // real wake keeps it latched (the screen transitions away regardless).
  let waking = false;
  function wakeBtnBusy(busy) {
    const b = el('btn-wake'); if (!b) return;
    if (busy) { if (b.dataset.idleLabel == null) b.dataset.idleLabel = b.textContent; b.textContent = '⏼ WAKING…'; b.disabled = true; }
    else { if (b.dataset.idleLabel != null) { b.textContent = b.dataset.idleLabel; delete b.dataset.idleLabel; } b.disabled = false; }
  }
  async function onWake() {
    if (waking || restoring) return;   // one attempt at a time; a restored backup being written re-enters by itself
    waking = true;
    resumeWatch++;   // a WAKE ends RESUME's own asking: this attempt asks the station for itself
    // ONE DOOR: this attempt may act only while no re-entry has taken the screen since it began; entering takes the door
    // and keeps it (a bounce after its own entry is still its own to release)
    let ticket = doorSeq;
    const door = { open: () => ticket === doorSeq, enter: () => { ticket = ++doorSeq; } };
    try {
      const entered = await onWakeAttempt(door);
      // a validation bounce (absent/edited key or model) releases the latch so the user can retry, and the RESUME banner
      // takes the station's answer this attempt read. An attempt a re-entry overtook leaves the screen to that re-entry
      // (it re-renders RESUME, re-arming WAKE, or enters): it never resets the button of a newer WAKE.
      // (an attempt that ends before its wire test keeps no draft: a later start must not restore a check that never ran)
      if (!entered && door.open()) { clearWakeDraft(); waking = false; wakeBtnBusy(false); paintResumeBanner(); }
    } catch (e) {
      if (!door.open()) return;   // overtaken: the error belongs to a screen this attempt no longer owns
      clearWakeDraft();
      waking = false; wakeBtnBusy(false);
      // #39: after a sidecar restart the refusal surfaced as "Failed to fetch", which reads like the user's own network.
      const refused = refusedPageLine();
      const msg = el('connect-msg'); if (msg) { msg.className = 'msg bad'; msg.textContent = 'could not start — ' + (refused || ((e && e.message) || 'try again')); }
    }
  }
  // Prove the actual route before starting the ceremony.
  async function preflightWire() {
    try {
      if (typeof Harness === 'undefined' || !Harness.chat) return { ok: false, why: 'the harness is not loaded (reload the app)' };
      if (Harness.getProv && Harness.getProv() === 'antigravity') return AgyCard.wake(el('in-name').value);
      // Prove native models on the same effort the awakening will use.
      const call = Harness.chat({ system: '', messages: [{ role: 'user', content: 'Reply with exactly: OK' }], agentId: 'agent', isTask: false, placed: [], internal: true, keepEffort: true })
        .catch(e => ({ error: true, text: String((e && e.message) || e) }));
      const res = await Promise.race([call, new Promise(r => setTimeout(() => r(null), 30000))]);
      if (!res) return { ok: false, why: 'no reply within 30 seconds (network or provider stall)' };
      // Harness.chat reports a refusal as a STRING in res.error with text '' (the run never produced output)
      // — read that first, or every up-front refusal (billing, sign-in, concurrency) collapses to the
      // useless "the provider returned an error" and the real reason never reaches the screen.
      const reason = (typeof res.error === 'string' && res.error.trim()) ? res.error : String(res.text || '');
      const creditLine = res.error && typeof Friendly !== 'undefined' && Friendly.wakeCreditLine && Friendly.wakeCreditLine(reason, 'WAKE again');
      if (creditLine) return { ok: false, why: creditLine, credit: true };
      // review 7.2: only a reply whose run SUCCEEDED proves the wire. Harness.chat hands back a reply the provider cut, a limit or a
      // STOP ended, or a filter refused as { text, outcome } with no error, so a cut or stopped "OK" passed and the awakening began
      // on it; the terminal's wire test (bin/lib/awaken.js over stationIO.chat) already refused it, in the same words
      const unfinished = !res.error && res.outcome && res.outcome !== 'succeeded'
        ? 'the reply did not finish: ' + (typeof RunOutcome !== 'undefined' && RunOutcome.line ? RunOutcome.line({ outcome: res.outcome, failureCode: res.errorCode }) : String(res.outcome)) : '';
      // review r8: the unfinished reply's OUTCOME rides beside its words (wireTestLine: a stop or a spending limit is no dead model)
      if (res.error || (res.outcome && res.outcome !== 'succeeded') || !String(res.text || '').trim()) return Object.assign({ ok: false, why: unfinished || (reason.trim() ? reason.replace(/\s+/g, ' ').slice(0, 160) : 'the provider returned an error') }, unfinished ? { outcome: String(res.outcome) } : null);
      return { ok: true };
    } catch (e) { return { ok: false, why: String((e && e.message) || e).slice(0, 140) }; }
  }

  /* #181 (Mac, 0.15.0: Claude sign-in -> WAKE -> "testing the wire..." -> back to PRESS ANY KEY). macOS stopped the page's web
     content process during the wire test and the desktop host reloaded the page; a first run has no save yet, so the reload
     landed on the title and every choice was gone. For the length of a wire test the setup choices are kept here, and a page
     that comes back while one was running returns to the connect screen with them, saying what happened. Kept: name,
     provider, model, endpoint, character and voice. Never a key (keys live in the keychain and the sidecar), and never FULL
     approval, which has its own two-press confirm: a restored setup asks again at the safe default. The host logs the stop in
     startup.log and marks its reload #webview-recovered (src-tauri main.rs on_web_content_terminated). A page that is leaving
     (pageLeaving) keeps the draft: any reload cuts the wire test's own request, and that read as a failed test and cleared it. */
  const WAKE_DRAFT_KEY = 'starnet.wakeDraft.v1', WAKE_DRAFT_MS = 15 * 60 * 1000, WEBVIEW_RECOVERED_FRAGMENT = 'webview-recovered';
  let pageRecoveredByHost = false, pageLeaving = 0; if (typeof addEventListener === 'function') for (const type of ['beforeunload', 'pagehide']) addEventListener(type, () => { pageLeaving = Date.now(); });
  function takeRecoveryMarker() {
    try { if (location.hash !== '#' + WEBVIEW_RECOVERED_FRAGMENT) return false;
      history.replaceState(null, '', location.pathname + location.search);
      return true;
    } catch (_) { return false; }
  }
  function saveWakeDraft(model, baseUrl) {
    try {
      localStorage.setItem(WAKE_DRAFT_KEY, JSON.stringify({ at: Date.now(), name: String(el('in-name').value || '').slice(0, 18),
        provider: pickedProvider, model: String(model || '').slice(0, 200), baseUrl: String(baseUrl || '').slice(0, 2048),
        skin: pickedSkin, persona: pickedPersona, traits: pickedTraits, customVoice: String(pickedCustomVoice || '').slice(0, 2000) }));
    } catch (_) {}
  }
  function clearWakeDraft() { if (Date.now() - pageLeaving < 5000) return; try { localStorage.removeItem(WAKE_DRAFT_KEY); } catch (_) {} }
  // read once and gone: a draft older than WAKE_DRAFT_MS (or from the future) is a stale leftover, not a setup in progress
  function takeWakeDraft(now) {
    let d = null;
    try { d = JSON.parse(localStorage.getItem(WAKE_DRAFT_KEY) || 'null'); } catch (_) { d = null; }
    clearWakeDraft();
    const t = Date.now(), at = d && Number(d.at);
    if (!d || typeof d !== 'object' || Array.isArray(d) || !Number.isFinite(at) || at > (now || t) + 60000 || (now || t) - at > WAKE_DRAFT_MS) return null;
    return d;
  }
  // a dial is a whole step 0-3 (personas.js TRAITS, PROFANITY) and a toggle is on or off: nothing else, and no text, comes back
  function wakeDraftTraits(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const k of Object.keys(raw).slice(0, 24)) {
      const v = raw[k];
      if (/^[a-z][a-zA-Z0-9_]{0,31}$/.test(k) && (typeof v === 'boolean' || (Number.isInteger(v) && v >= 0 && v <= 3))) out[k] = v;
    }
    return out;
  }
  function restoreWakeDraft(d, recovered) {   // kept for three more stops (its 15 minutes run on): the page can be stopped again before the next WAKE
    const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : ''), back = Math.floor(Number(d.back)) || 0; if (back < 3) try { localStorage.setItem(WAKE_DRAFT_KEY, JSON.stringify(Object.assign({}, d, { back: back + 1 }))); } catch (_) {}
    // the input event keeps the nameplate and the 18-character counter in step, as typing does
    if (str(d.name, 18) && el('in-name')) { el('in-name').value = str(d.name, 18); el('in-name').dispatchEvent(new Event('input')); }
    if (str(d.skin, 64)) pickedSkin = str(d.skin, 64);         // buildSkins falls back to the default for an unknown id
    if (str(d.persona, 64)) pickedPersona = str(d.persona, 64);  // buildVoice does the same for an unknown persona
    pickedTraits = wakeDraftTraits(d.traits);
    pickedCustomVoice = str(d.customVoice, 2000);
    pickedApproval = 'ask';
    buildSkins(); buildVoice(); buildApproval(); updateNameplate();
    const prov = str(d.provider, 40);
    const chip = prov && Array.from(document.querySelectorAll('.provider-row .prov')).find(b => b.dataset.prov === prov);
    if (chip) { userPickedProvider = true; selectProviderUI(prov); }
    if (str(d.baseUrl, 2048) && el('in-base-url')) el('in-base-url').value = str(d.baseUrl, 2048);
    if (str(d.model, 200) && el('in-model')) { genesisAutoFill = ''; el('in-model').value = str(d.model, 200); updateHint(); }
    if (typeof OverseerSetup !== 'undefined') {
      if (OverseerSetup.showStep) OverseerSetup.showStep('brain', false);
      if (chip && OverseerSetup.beginConnection) OverseerSetup.beginConnection();
    }
    const msg = el('connect-msg');
    if (msg) {
      msg.className = 'msg';
      msg.textContent = (recovered
        ? 'macOS stopped StarNet’s display while it tested the wire, and StarNet reloaded it. '
        : 'StarNet stopped before the wire test finished. ')
        // R3-D2: approval is the one choice a restore never brings back (pickedApproval above: FULL POWER keeps its own confirm), so
        // the message says so, and how to choose it again: its picker is on the Your Overseer step, which this restore does not open
        + 'Your choices are kept, except Working style: it is back to ASK FOR APPROVAL. To use FULL ACCESS, choose it again under Your Overseer › Working style. '
        + 'Then press WAKE to try again. If it happens again, restart StarNet; startup.log has the details.';
    }
  }

  // The model for a WAKE pressed with an empty field: the newest one on the provider's own list; when a connected provider's
  // list cannot be read, a current name, which the key check and the wire test then prove or refuse in their own words.
  // '' = said on screen what is missing, or `door` (onWakeAttempt's) closed during a read: a newer attempt owns the screen, so
  // nothing is written on it.
  async function modelForWake(msg, door) {
    const inp = el('in-model'), card = pickedProvider;
    msg.className = 'msg info'; msg.textContent = 'reading your models…';
    if (isOAuthProviderId(card) && !oauthConnected[card]) { await Harness.refreshProviderReadiness(); if (door && !door.open()) return ''; if (!Harness.readiness(card).unattendedReady && !oauthConnected[card]) { msg.className = 'msg'; msg.textContent = pickedProvider === card ? 'sign in with ' + OAUTH_GENESIS[card].name + ' first, then WAKE.' : ''; return ''; } }   // no account, no list: no name is filled in
    // a sign-in answering meanwhile starts a newer load, which owns the field: wait for that one instead
    for (let i = 0; i < 3; i++) {
      const turn = genesisLoad + 1; await loadPickedModels();
      if (door && !door.open()) return '';
      if (pickedProvider !== card) { msg.className = 'msg'; msg.textContent = ''; return ''; }   // another card was picked meanwhile: this WAKE was not for it
      if (turn === genesisLoad) break;
    }
    msg.className = 'msg'; msg.textContent = '';
    if (!inp.value.trim() && genesisOffline) { inp.value = genesisAutoFill = defaultModelFor(onChatGPT() ? 'codex' : pickedProvider); updateHint(); }
    if (!inp.value.trim()) {
      msg.textContent = pickedProvider === 'ollama' ? 'no models found in Ollama. start Ollama or pull a model, then WAKE.'
        : pickedProvider === 'custom' ? 'type the model name your endpoint serves above, then WAKE.' : 'choose a model above, then WAKE.';
    }
    return inp.value.trim();
  }

  // Returns TRUE once it commits to entering the station (WAKING latched), FALSE on any validation bounce. `door` (onWake's
  // ONE DOOR ticket): an attempt a re-entry overtook while it waited on the station stands down, returning TRUE so it never
  // releases a latch or writes a line on the screen that re-entry now owns.
  async function onWakeAttempt(door) {
    SFX.boot(); if (typeof WakeSound !== 'undefined') WakeSound.reply('click');
    // single funnel for agent.name → honor the 18-char design cap (covers the roster-pick path too).
    // A blank/sentinel name mints a station codename (never the bland 'AGENT'), matching the awakening
    // speaker — dialogue.js owns the generator so both surfaces stay consistent.
    let rawName = el('in-name').value.trim();
    if (typeof Dialogue !== 'undefined' && Dialogue.isUnnamed && Dialogue.isUnnamed(rawName)) rawName = Dialogue.codename();
    const name = (rawName || 'AGENT').toUpperCase().slice(0, 18);
    const msg = el('connect-msg'); msg.className = 'msg'; msg.textContent = ''; wakeBtnBusy(true);   // the last refusal is over; onWake frees the key on every bounce
    // PL-08: provider prerequisites outrank the asynchronously refreshed model catalog. A rapid
    // CUSTOM → WAKE can still have the prior Codex slug in #in-model for one turn; that stale value
    // must never be coached onto an unrelated /v1 endpoint.
    const baseUrl = el('in-base-url') ? el('in-base-url').value.trim() : '';
    if (providerNeedsBaseUrl(pickedProvider) && !baseUrl) {
      msg.textContent = 'enter your Custom /v1 base URL.';
      return false;
    }
    let model = el('in-model').value.trim();
    if (pickedProvider === 'antigravity' && !genesisModels.some(m => m.id === model)) {
      msg.textContent = OverseerSetup.agyModelRequired;
      el('agy-actions')?.querySelector('button')?.focus();
      return false;
    }
    // #181, from the attempt's first wait (wake-key-guard): a page that dies during the model or credit read, the endpoint save or the
    // KEY check comes back to these choices too, not only one that dies during the wire test (never a key: saveWakeDraft)
    if (!resumingSaved) saveWakeDraft(model, baseUrl);
    // COLD-START: an empty field is filled from the provider's own list, read here if it was not read yet. A provider that is
    // not connected has none: the checks below name the missing key or link first, before any model is used.
    const typedKey = el('in-key').value.trim();
    if (!model && (isOAuthProviderId(pickedProvider) || onChatGPT() || modelsReadable(pickedProvider, typedKey))) {
      model = await modelForWake(msg, door);
      if (door && !door.open()) return true;
      if (!model) return false;
    }
    // Identify the selected sign-in or API key in any failure.
    let wireVia = '';
    if (pickedProvider === 'starnet') {
      // MONEY TRUTH MUST BE FRESH AT THE DECISION. The screen's painted balance can predate a purchase or a
      // relink; using that cached $0 here stranded a funded customer even though /v1/balance already held the
      // credits. GET /api/credits performs an awaited authoritative refresh for the ACTIVE linked account.
      // Only a successful finite zero may deny WAKE. A failed/unknown read is unavailable, never "$0".
      msg.className = 'msg info'; msg.textContent = 'checking your StarNet credits…';
      const creditState = await refreshStarnetGenesisStatus();
      // ONE DOOR, after EVERY wait: an attempt a re-entry overtook (RETRY resumed the station, or re-rendered RESUME) paints
      // nothing and writes no model or provider: the live wire is the station's, never this stale screen's (second review)
      if (door && !door.open()) return true;
      if (!creditState || !creditState.answered || (creditState.linked && creditState.balanceUsd == null)) {
        msg.className = 'msg bad';
        msg.textContent = 'StarNet couldn’t confirm your credit balance right now. Your credits are safe — try WAKE again in a moment.';
        return false;
      }
      if (!creditState.linked) { if (typeof OverseerSetup !== 'undefined' && OverseerSetup.pointAt) OverseerSetup.pointAt('btn-starnet-link'); msg.className = 'msg bad'; msg.textContent = 'link your StarNet account first — press CONNECT STARNET ACCOUNT above.'; return false; }
      if (!(creditState.balanceUsd > 0)) { if (typeof OverseerSetup !== 'undefined' && OverseerSetup.pointAt) OverseerSetup.pointAt('btn-starnet-credits'); msg.className = 'msg bad'; msg.textContent = 'your StarNet account has no credits yet — waking your agent uses credits right away. Press ＄ ADD CREDITS above, then WAKE again.'; return false; }
      if (!model) {   // the account was linked after this screen last looked: its models can be read now
        model = await modelForWake(msg, door);
        if (door && !door.open()) return true;
        if (!model) return false;
      }
      Harness.setModel(model); Harness.setProv('starnet');
    } else if (pickedProvider === 'antigravity') {
      Harness.setModel(model); Harness.setProv('antigravity');
      wireVia = 'your Antigravity plan';
    } else if (pickedProvider === 'claude-cli') {
      await refreshClaudeCliStatus();   // collect local status; the common row below decides eligibility (including extra accounts)
      if (door && !door.open()) return true;
      Harness.setModel(model); Harness.setProv('claude-cli');
      wireVia = 'your Claude sign-in';
    } else if (isOAuthProviderId(pickedProvider)) {
      Harness.setModel(model); Harness.setProv(pickedProvider);
    } else if (pickedProvider === 'openai' && !el('in-key').value.trim() && codexConnected) {
      // MERGED OPENAI CARD, ChatGPT half: a LIVE sign-in with no key TYPED rides codex. A typed key wins
      // (explicit beats ambient); a key merely STORED does NOT — the green card is what the Commander sees,
      // this screen can't remove a stored key, and it stranded a Plus subscriber on an API 429 (09-16).
      Harness.setModel(model); Harness.setProv('codex');
      wireVia = 'your ChatGPT sign-in';
    } else {
      const key = el('in-key').value.trim();
      // #89 (browser build): each save also hands the station its copy for routines; when it could not, the same
      // warning SETTINGS shows says so — the wake goes on (chat carries its key), but routines would not have it
      const warnStation = res => { if (typeof StationUI !== 'undefined' && StationUI.warnIfStationLacksKey) StationUI.warnIfStationLacksKey(res); };
      if (providerNeedsBaseUrl(pickedProvider) && Harness.setBaseUrl && !(pickedProvider === 'custom' && key && Harness.validateAndSetKey)) {
        const endpoint = await Harness.setBaseUrl(baseUrl, pickedProvider);
        if (door && !door.open()) return true;
        warnStation(endpoint);
      }
      // DEV auto-resume eligibility is not proof of a credential for the chosen provider.
      const configured = !!(Harness.hasStoredCredential && Harness.hasStoredCredential(pickedProvider));
      if (providerNeedsKey(pickedProvider) && !key && !configured) {
        // COLD-START guidance: a new user has no key AND no idea where to get one. Name the provider and link
        // the exact page that mints a key (from providerSignupUrl — same destinations the placeholder hints at).
        // The merged OPENAI card has a second door — say both, in the order the card shows them.
        const url = providerSignupUrl(pickedProvider);
        const host = String(url).replace(/^https?:\/\//, '').replace(/\/$/, '');
        msg.innerHTML = (pickedProvider === 'openai' ? 'sign in with ChatGPT, or ' : '')
          + 'enter your ' + esc(providerLabel(pickedProvider)) + ' API key — get one at '
          + '<a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer" class="connect-link">' + esc(host) + '</a>.';
        { const door = el(pickedProvider === 'openai' ? 'btn-codex-signin' : 'in-key'); if (door && door.scrollIntoView) door.scrollIntoView({ block: 'nearest' }); } return false;
      }
      // OVERWRITE GUARD: the field was pre-filled from a stored key, and the Commander edited it to a DIFFERENT
      // value — saving would silently replace the stored key. Ask once (inline, no modal) before that happens.
      // Only fires when there genuinely was a stored key to lose (prefilledKey non-empty), the value actually
      // changed, and it hasn't already been confirmed this screen. An untouched pre-fill saves the same key
      // (a no-op replace) so it never trips; a blank field keeps the stored key (handled below) so it never trips.
      // a key no HTTP header can carry (a typographic ’ — “ swapped in by a document or chat app) is named here, before any check
      // or store: it reached the provider header and WAKE said "could not start — Cannot convert argument to a ByteString…"
      const keyBad = key && Harness.keyCharProblem ? Harness.keyCharProblem(key) : '';
      if (keyBad) { msg.className = 'msg bad'; msg.textContent = keyBad + ' Nothing was saved.'; return false; }
      if (prefilledKey && key && key !== prefilledKey && !keyOverwriteConfirmed) {
        keyOverwriteConfirmed = true;   // arm: this same WAKE press now goes through; a second press confirms
        msg.textContent = 'this replaces the key already stored on this station. press WAKE again to confirm — or restore the old key to keep it.';
        return false;
      }
      // Only (re)store when a key was actually typed — desktop keeps the existing keychain key on blank.
      // setKey is async in desktop (writes the keychain + pushes it to the sidecar); await so the run has it.
      if (key) {
        const stored = await (Harness.validateAndSetKey ? Harness.validateAndSetKey(key, pickedProvider, model, pickedProvider === 'custom' ? baseUrl : '') : Harness.setKey(key, pickedProvider));
        if (door && !door.open()) return true;
        warnStation(stored);
      }
      Harness.setModel(model); Harness.setProv(pickedProvider);
      if (pickedProvider === 'openai') wireVia = key ? 'the OpenAI API key you typed' : 'the OpenAI API key stored on this station';
    }

    // V3 LAW — THE WIRE IS PROVEN AT THE DOOR (Andrew, 2026-07-19): the awakening AUTHORS this agent's whole
    // future from live-model beats, and the full onboarding is MANDATORY — so no wake proceeds on an unproven
    // wire. One real round-trip to the chosen provider+model, RIGHT NOW — not "configured", not "signed in":
    // ANSWERED. A dead wire keeps the Commander at the console with the honest reason; there is no world where
    // the ceremony silently degrades because the model never actually spoke.
    await Harness.refreshProviderReadiness();
    if (door && !door.open()) return true;   // ONE DOOR: a re-entry took the screen meanwhile (no wire call on its behalf)
    const readiness = Harness.readiness(Harness.getProv());
    if (!readiness.unattendedReady) {
      msg.className = 'msg bad';
      msg.textContent = readiness.reason + (readiness.cached ? ' (cached station status)' : '') + '. check this connection before WAKE.';
      return false;
    }
    wakeBtnBusy(true);
    const agy = pickedProvider === 'antigravity';
    msg.className = 'msg info'; msg.textContent = agy ? 'Waiting for your Overseer to introduce itself…' : 'testing the wire — one real call to ' + model + '…';
    if (agy) el('in-name').value = name;
    const wire = await preflightWire();
    clearWakeDraft();
    // ONE DOOR: RETRY / a restored backup re-entered while the wire was tested. That re-entry resumed the station or
    // re-rendered RESUME; this attempt must not resume a second time, nor fall through to the new-Overseer path below.
    if (door && !door.open()) return true;
    if (!wire.ok) {
      wakeBtnBusy(false);
      msg.className = 'msg bad';
      if (wire.credit) { msg.textContent = wire.why; refreshStarnetGenesisStatus(); return false; }
      // a BILLING refusal is not a model failure: managed admission refused the run before any model was
      // reached. Name the real cause and the real fix; "your model didn't answer" sends people model-hopping.
      if (/managed credit|Managed credits/i.test(wire.why)) {
        // the account REFUSED this station's link: retrying can't fix it and the wallet isn't empty — relink is the
        // door (friendlyerror's managed_credit_link; `.?` because a quote in a regex mis-slices the fnBody test helper)
        if (/refused this station.?s link|relink/i.test(wire.why)) { if (pickedProvider === 'starnet' && typeof OverseerSetup !== 'undefined' && OverseerSetup.pointAt) OverseerSetup.pointAt('btn-starnet-link');
          msg.textContent = 'your StarNet account no longer accepts this station’s link (it was unlinked, or belongs to another account) — your credits are safe. '
            + (pickedProvider === 'starnet' ? 'Press CONNECT STARNET ACCOUNT above, then WAKE again.' : 'Relink this station to your StarNet account, or use your own provider key.');
          refreshStarnetGenesisStatus();
          return false;
        }
        // the balance is HELD by this station's own running StarNet runs (friendlyerror's managed_credit_held, audit
        // B11): it reads $0 but it was read, so it is neither "no credits" nor "couldn't read" — waiting frees it
        if (/Managed credits are held|balance is held by/i.test(wire.why)) {
          msg.textContent = 'your StarNet balance is held by runs still working on this station — each refunds what it doesn’t spend. Wait for them to finish, then WAKE again'
            + (pickedProvider === 'starnet' ? ' (or press ＄ ADD CREDITS above).' : ', or use your own provider key.');
          refreshStarnetGenesisStatus();
          return false;
        }
        msg.textContent = /Out of managed credit/i.test(wire.why)
          ? 'your StarNet account has no credits — waking your agent uses credits right away. Press ＄ ADD CREDITS above, then WAKE again.'
          : 'StarNet couldn’t read your credit balance right now — try WAKE again in a moment, or use your own provider key.';
        refreshStarnetGenesisStatus();
        return false;
      }
      /* THE WIRE TEST'S HEADLINE (review r8; its terminal twin is bin/lib/awaken.js wireTestLine, word for word): a test that did not FINISH
         is said as how it ended. A STOP or a spending limit is no dead model, and "fix it here" sent the Commander to the provider form for
         either; a cut, limited or refused "OK" did not finish; only a failed or empty reply (or none) is "your model didn't answer". */
      if (wire.outcome === 'stopped') { msg.textContent = 'the wire test was stopped before it finished — nothing is wrong with your model. WAKE again when you’re ready.'; return false; }
      if (wire.outcome === 'out_of_budget') { msg.textContent = 'the wire test hit a spending limit — your model is not the problem. raise the spending limit (or wait for it to reset), then WAKE again.'; return false; }
      if (wire.outcome && wire.outcome !== 'failed' && wire.outcome !== 'empty') { msg.textContent = 'the wire test did not finish — ' + wire.why + '. fix it here, then WAKE again; the awakening won’t start on an unproven wire.'; return false; }
      const said = String(wire.why).replace(/\.+$/, ''), refused = /\b401\b/.test(said) ? 'the provider did not accept this key or sign-in (' + said + ')' : said;   // twin: wireTestLine
      msg.textContent = 'your model didn’t answer' + (wireVia ? ' (via ' + wireVia + ')' : '') + ' — ' + refused + '. fix it here, then WAKE again; the awakening won’t start on a dead wire.';
      return false;
    }
    msg.textContent = '';

    wakeBtnBusy(true);   // COMMIT POINT: past every validation gate — show WAKING… and hold the latch through enterGame
    // leaving the connect screen ends a sign-in or link code still waiting. Not before: a WAKE that bounces leaves the code on screen, and approving it must still be noticed
    stopCodexPoll(); stopStarnetLinkPoll(); stopStarnetBalancePoll();
    if (door) door.enter();   // ONE DOOR: entering takes the door (a re-entry still waiting on the station stands down)
    if (resumingSaved) {
      const s = resumingSaved; resumingSaved = null;
      // Resume with the provider that just passed preflight (OpenAI may resolve to Codex).
      s.prov = Harness.getProv();
      const was = { model: s.agent.model, provider: s.agent.provider }; s.agent.provider = s.prov; s.agent.model = model;   // …and the level this screen showed rides on the Overseer too (#4: model+provider+effort TOGETHER on the agent): left only in the per-provider slot, resumeInto put the save's older level back and the first agent switch cleared it to the provider default (12-05 user report: picked HIGH, ran low).
      const shown = Harness.getReasoningEffort ? Harness.getReasoningEffort(s.prov) : '', effortWas = s.agent.reasoningEffort || null;
      if (s.agent.effortChoice && typeof ModelDock !== 'undefined' && ModelDock.moveEffort) { ModelDock.moveEffort(s.agent, was, model, s.prov); s.reasoningEffort = s.agent.reasoningEffort; }   // a level the Overseer chose comes along to the model picked here
      else if (shown) { s.agent.reasoningEffort = s.reasoningEffort = shown; if (shown !== effortWas && typeof noteEffortSource === 'function') noteEffortSource(s.agent, 'pin', false); }
      resumeInto(s); return true;
    }

    // LOCK DOWN before the NEW hero or any of its local stores are committed. A failed durable revoke rejects,
    // leaves the prior station intact, and keeps its confirmed grant visible instead of commissioning a fresh
    // Commander who silently inherited cabinet:write. Saved-station resume returns above and keeps its grants.
    if (typeof PermissionsStore !== 'undefined') await PermissionsStore.reset();
    if (typeof AutonomyStore !== 'undefined') {
      const autonomyReset = await AutonomyStore.reset();
      if (!autonomyReset.ok) { wakeBtnBusy(false); msg.className = 'msg bad'; msg.textContent = autonomyReset.error; return false; }
    }
    const newCommanderEpoch = Date.now();
    if (typeof JourneyStore !== 'undefined' && JourneyStore.reset) {
      const journeyResetResult = await JourneyStore.reset(newCommanderEpoch);
      if (!journeyResetResult || !journeyResetResult.ok) {
        wakeBtnBusy(false);
        msg.className = 'msg bad';
        msg.textContent = 'the prior Commander journey could not be cleared safely. retry WAKE before commissioning this agent.';
        return false;
      }
    }

    // the FIRST agent is always the station's OVERSEER — the orchestrating lead the Commander commissions before
    // any specialist. Its voice is the archetype + fine-tune dials + free-text note; its APPROVAL mode (ask vs
    // full access) drives the real consent broker, while the mission/context/orders are authored in the awakening.
    agent = { id: 'agent', name, role: 'orchestrator', color: pickedColor, skin: pickedSkin || DATA.DEFAULT_SKIN, model,
              provider: (typeof Harness !== 'undefined' && Harness.getProv) ? Harness.getProv() : 'openrouter',   // #4: stamp the chosen provider+effort onto the hero so a later agent-switch can restore them
              reasoningEffort: (typeof Harness !== 'undefined' && Harness.getReasoningEffort) ? Harness.getReasoningEffort() : 'medium',
              personaId: pickedPersona, voiceTraits: Object.assign({}, pickedTraits), customVoice: pickedCustomVoice.trim(),
              approvalMode: (pickedApproval === 'full' ? 'full' : 'ask'), executionProfile: (pickedApproval === 'full' ? 'this-computer' : 'trusted-project'), purpose: null, onboarded: false, createdAt: newCommanderEpoch };   // legacy approval choice seeds an honest host profile; the two axes are independently changeable in the dossier
    agentDocs(agent);                              // seed identity.md (overseer-aware) / purpose.md / operating-manual.md
    registerHero(agent);   // found the multi-agent registry with the hero BEFORE composing — rosterClause reads the registry, and a same-session re-wake must not see the prior crew
    if (agent.approvalMode === 'full') pendingRaise.add(agent.id);   // the first roster push asks the desk to confirm the FULL ACCESS pick (GHSA-2hpj #1)
    agent.systemPrompt = composeSystemPrompt(agent);
    Harness.resetTotals();
    Workstreams.reset();   // a fresh General stream for the new agent
    if (typeof Tutorial !== 'undefined' && Tutorial.reset) Tutorial.reset();   // a NEW Commander re-earns the one-shot tour + FIRST STEPS state (own key)
    if (typeof PitchStore !== 'undefined') PitchStore.reset();   // a brand-new hero re-earns its First Pitch (own key)
    if (typeof StarterStore !== 'undefined') StarterStore.reset();
    if (typeof SuggestStore !== 'undefined') SuggestStore.reset();   // …and a fresh ongoing-suggestion cadence
    if (typeof SeedStore !== 'undefined') SeedStore.reset();   // …and a fresh seed-offer budget
    if (typeof LaunchMemory !== 'undefined') LaunchMemory.reset();   // …and no inherited last-used recipe inputs (own key)
    if (typeof CuriosityStore !== 'undefined') CuriosityStore.reset();   // …no inherited waved-off dimensions (own key)
    if (typeof RecQualityStore !== 'undefined') RecQualityStore.reset();   // …and no inherited recommendation-quality history (own key)
    if (typeof StudyStore !== 'undefined') StudyStore.reset();   // …and a fresh STUDY state — a new Commander never inherits the prior hero's studyDeclined denylist / ignore tallies / rating streaks (own key)
    if (typeof ThreadStore !== 'undefined') ThreadStore.reset();   // …and a fresh THREAD turn-in gate — a new Commander never inherits the prior hero's resolved/ignored mined ideas (the ledger itself is server-side, station-wide)
    try { localStorage.removeItem('starnet.battlepass.v1'); } catch (_) {}   // …and no inherited battle-pass CLAIM marks — a new Commander claims their own tiers (stationui THE PASS)
    if (typeof QuestStateStore !== 'undefined') QuestStateStore.reset();   // …and a fresh quest memory — a new Commander never inherits dismissed/completed quest history (own key)
    if (typeof QuestLedgerStore !== 'undefined') QuestLedgerStore.reset();  // …and a clean ledger cache — the sidecar ledger is station-wide, but the session cache/notify set starts empty
    if (typeof QuestRefreshStore !== 'undefined') QuestRefreshStore.reset();  // …and a clean refresh-status cache — the engine state is station-wide/server-side, but the session cache starts empty
    if (typeof StationQuestStore !== 'undefined') StationQuestStore.reset();   // …and no inherited station-gap fix-it quests — a new Commander never sees the prior hero's capdenied backlog / dismissals (own key)
    if (typeof WorkQuestStore !== 'undefined') WorkQuestStore.reset();   // …and no inherited accepted-build work quests — a new Commander never inherits the prior hero's in-flight builds (own key)
    if (typeof GoalStore !== 'undefined') GoalStore.reset();   // …and a fresh goal tree — a new Commander never inherits the prior hero's goals/milestones/progress (own key)
    if (typeof UnderstandingStore !== 'undefined' && UnderstandingStore.reset) UnderstandingStore.reset();   // …and no inherited rating corroboration — a new Commander never inherits the prior hero's 👍/👎 confidence signal (own key)
    if (typeof MaintQuestStore !== 'undefined') MaintQuestStore.reset();   // …and no inherited maintenance quests — a new Commander never sees the prior hero's slag/jam backlog (own key)
    if (typeof MintStore !== 'undefined') MintStore.reset();   // …no inherited recurring-task shapes — these feed the seed shelf, so a leak would offer a prior Commander's chores (own key)
    if (typeof AutoJobStore !== 'undefined') AutoJobStore.reset();   // …and re-arm the one-time standing-jobs proposal (own key; server-side routines are separate)
    if (typeof AutopilotStore !== 'undefined') AutopilotStore.reset();   // …and a fresh idle autopilot (no inherited idle/armed state — its decision is re-earned by the new Commander's posture + dossier)
    if (typeof Briefing !== 'undefined') Briefing.reset();
    if (typeof ReturnStore !== 'undefined') ReturnStore.reset();   // …and no inherited return-ritual trail — a fresh Commander gets no prior hero's pending OUTBOX crates or attendance stamp (own key)
    if (typeof NightDraftNudge !== 'undefined') NightDraftNudge.reset();   // …and no inherited night-shift seen-stamp / spent nudge — a fresh Commander re-earns the unseen-drafts nudge (own key)
    if (typeof WorkshopStore !== 'undefined') WorkshopStore.reset();   // W3: no inherited "later" list or seen-ledger for a fresh Commander (own key)
    if (typeof PrideStore !== 'undefined') PrideStore.reset();   // …and a brand-new station record — a fresh Commander founds their OWN colony, inheriting no prior hero's lifetime tasks/deliverables/routines/founding-date (own key)
    if (typeof SeedReuseStore !== 'undefined') SeedReuseStore.reset();   // …and no inherited seed-usage tally — a fresh Commander's living-tools shelf starts empty; the 5×/week callout is re-earned (own key)
    if (typeof ConfBeats !== 'undefined') ConfBeats.reset();   // …and both confidence narrative moments re-arm — a fresh hero's meter starts over, so its calibration/TRUSTED beats must be re-earned, never inherited (own key)
    if (typeof BottleStore !== 'undefined') BottleStore.reset();   // …and R5's per-run bottle-decision denylist clears — a fresh hero re-earns every "bottle it?" offer (own key)
    if (typeof ResummonStore !== 'undefined') ResummonStore.reset();   // …and P3.1's per-run re-summon-decision denylist clears — a fresh hero re-earns every "run it again?" offer (own key)
    if (typeof TrustStore !== 'undefined') TrustStore.reset();   // GROWTH Tier 3: …and a fresh EARNED-AUTONOMY track record — a new Commander never inherits the prior hero's earned rungs / declined-offer state / streak (own key); the earned dial rung must be re-earned from scratch
    if (typeof Harness !== 'undefined' && Harness.memoryReset) Harness.memoryReset(agent.id);   // …and wipe SERVER-SIDE memory (notebook/declined/todo) so no prior Commander's kept or rejected beliefs bleed into the fresh hero
    pendingStationDoc = null;   // a brand-new station (one shabby starter room) for a new agent
    pendingStationStats = null; // fresh growth meters — XpStore.init seeds them on enterGame
    pendingGrowthSyncAt = 0;
    pendingRatingSyncAt = 0;
    enterGame({ awaitingPurpose: true, wake: true });   // the Orchestrator authors its mission in the awakening (no pre-spec)
    persist();   // so a refresh mid-onboarding resumes to the purpose step
    return true;
  }

  /* ---------- resume ---------- */
  function resumeInto(saved) {
    agent = saved.agent;
    // A legacy hero without createdAt already belongs to growth epoch 1 on the sidecar.
    // Resuming is not founding a new station: inventing a timestamp here rejects every crew rating
    // until the debounced save lands, and can strand existing epoch-1 feedback on another generation.
    // Keep the missing date unknown. Only onWake creates a new Commander identity.
    if (!agent.role) agent.role = 'orchestrator';  // older hero saves predate the role field — the first agent is the lead
    agentDocs(agent);                              // seed config docs for older saves that predate them
    stripLegacyVoiceBlock(agent);                  // one-time: drop the old awakening's inline VOICE & MANNER so it doesn't double up with the archetype layer
    stripLegacySoloClause(agent);                  // one-time: swap the frozen "right now its only agent" identity block for the timeless clause (crew truth now rides rosterClause)
    // a saved hero tint lands in style attributes (crew list, dossier, GROWTH gauge): hex only, else the Orchestrator's
    // gold — the SAME rule rehydrateRoster applies to the crew. Inline (no module const): fixtures lift this function alone.
    if (!/^#[0-9a-f]{3,8}$/i.test(String(agent.color || ''))) agent.color = (typeof ORCH_COLOR !== 'undefined') ? ORCH_COLOR : '#ffd34a';
    agent.systemPrompt = composeSystemPrompt(agent);
    registerHero(agent);                           // found the registry with the hero…
    rehydrateRoster(saved.agents);                 // …then restore any summoned crew (older saves: no-op)
    recomposeOrchestrators();                      // …and only NOW does the hero's YOUR CREW clause see them (composing above sees an empty registry)
    if (savedStationProv(saved) && Harness.setProv) Harness.setProv(savedStationProv(saved));   // keep the provider with the agent (codex vs openrouter)
    if (savedStationEffort(saved) && Harness.setReasoningEffort) Harness.setReasoningEffort(savedStationEffort(saved));
    if (!agent.provider && saved.prov) agent.provider = saved.prov;   // #4: older hero saves stored provider only at the top level — stamp it onto the hero object so focusAgent restores it
    if (!agent.reasoningEffort && saved.reasoningEffort) agent.reasoningEffort = saved.reasoningEffort;
    Harness.setModel(agent.model || Harness.getModel());
    Harness.setTotals(saved.usage || { tokens: 0, cost: 0, calls: 0 });
    Workstreams.init({ workstreams: saved.workstreams, activeId: saved.activeId, generalId: saved.generalId, sessionUndo: saved.sessionUndo, deletedIds: saved.deletedIds, forgetIds: saved.forgetIds });
    pendingStationDoc = saved.station || null;   // restore the built station (if any)
    pendingStationStats = saved.stationStats || null;   // restore the station-growth rollup (XP/level/confidence)
    pendingGrowthSyncAt = Math.max(0, Number((saved.stationStats && saved.stationStats.runSyncAt) || saved.updatedAt || 0));
    // A legacy/stale projection with no dedicated rating watermark must replay this station generation from
    // its beginning. Using save.updatedAt here can skip a rating that the server accepted before that stale
    // local document was written (the exact multi-tab clobber this ledger exists to repair).
    pendingRatingSyncAt = Math.max(1, Number(saved.stationStats && saved.stationStats.ratingSyncAt) || 1);
    pendingProfile = saved.profile || null;   // restore the learned user-affinity profile
    pendingWorkSignal = saved.worksignal || null;   // restore the capability-usage histogram (adaptive recruitment)
    pendingDossier = saved.dossier || null;   // restore the station-wide Commander dossier
    // gate the awakening on the explicit onboarded flag (new saves), falling back to the old !purpose heuristic
    // for pre-flag saves. This fixes the strand where a refresh AFTER the first (purpose) answer — which persists
    // agent.purpose immediately — used to skip the rest of the awakening (context/manual/dawn/tutorial never ran).
    const needsAwakening = (agent.onboarded === undefined) ? !agent.purpose : !agent.onboarded;
    enterGame({ awaitingPurpose: needsAwakening, wake: false });
    persist();   // lock any v1->v2 migration to disk now (don't re-migrate every load)
    armHistoryHydration();   // a save that names its rows by id: read the sessions nobody opens back in the background (save v7)
  }

  function enterGame(opts) {
    const lead = agent;   // station owner stays fixed when COMMS restores a crew conversation
    registerAgent(agent.id, agent.color);
    el('gt-agent').textContent = agent.name;
    el('gt-model').textContent = agent.model;
    refreshUsage();
    show('screen-game');
    SPRITES.init();
    World.init(el('stage'));
    World.spawn(agent);
    World.setOnClick(openWorldAgent);
    World.setOnArcade(() => { if (typeof StationUI !== 'undefined' && StationUI.openArcade) StationUI.openArcade(); });   // click a cabinet → BREACH PROTOCOL
    // A FLOOR OUTBOX IS ITS OWN LINE'S (Andrew 10-03): the click opens the workflow that ships into THAT OUTBOX — its
    // newest result, its last jobs — never DELIVERABLES (every finished run on the station) and never another line's work.
    if (World.setOnOutbox) World.setOnOutbox(ob => { if (typeof WorkflowsWindow !== 'undefined' && WorkflowsWindow.openOutbox) WorkflowsWindow.openOutbox(ob && ob.id); });
    if (World.setOnMissionBoard) World.setOnMissionBoard(() => { if (typeof StationUI !== 'undefined' && StationUI.openTerm) StationUI.openTerm('quests'); });   // G1b: click the MISSION BOARD → the QUEST LOG (the board is a projection, never a gate)
    if (World.setOnTrophyCase) World.setOnTrophyCase(() => { if (typeof StationUI !== 'undefined' && StationUI.openTerm) StationUI.openTerm('trophies'); });   // G3b: click the TROPHY CASE → the TROPHY surface (a projection of real completions, never a gate)
    // a PLUGIN TERMINAL is the plugin's body: a click opens its window. An unbound or turned-off one says so and opens
    // EXTENSIONS, where plugins are approved — never a dead click.
    if (World.setOnPluginTerminal) World.setOnPluginTerminal(async (p) => {
      const pid = p && p.pluginId;
      const host = typeof PluginHost !== 'undefined' ? PluginHost : null;
      if (pid && host) { try { await host.refresh(); } catch (_) { /* open() below still uses the last known list */ } }
      if (pid && host && host.open(pid)) return;
      if (typeof StationUI === 'undefined') return;
      const info = pid && host ? host.list().find(x => x.id === pid) : null;
      const say = !pid ? 'This terminal is not bound to a plugin yet. Bind it in BUILD MODE, or create a plugin in CONNECT › ABILITIES › EXTENSIONS.'
        : !info ? 'This terminal\'s plugin was removed. Rebind it in BUILD MODE or remove the terminal.'
        : !info.active ? (info.name || pid) + ' is off' + (info.pending ? ' — it changed since you approved it' : '') + '. Turn it on in CONNECT › ABILITIES › EXTENSIONS.'
        : (info.name || pid) + ' has no window. Its tools are available to agents in this room.';
      if (StationUI.notify) StationUI.notify(say, info && info.active ? 'good' : 'warn');
      if (!(info && info.active) && StationUI.openTerm) StationUI.openTerm('connectors', 'extensions');
    });
    // DESK SCREEN: click an agent's workstation → the DESK SCREEN window (docked from the bottom like every window) on
    // that agent's computer. The fold starts here so a desk opened mid-run already holds every step this page has seen.
    if (typeof DeskScreen !== 'undefined' && World.setOnDesk) {
      DeskScreen.init({
        // the run's own conversation when this page launched it, else the agent's (selectAgent never rebinds a thread with content)
        openChat: (aid, wsId) => { if (wsId && Workstreams.get(wsId)) openWorkstream(wsId); else selectAgent(aid); }
      });
      World.setOnDesk(o => DeskScreen.open(o.agentId));
    }
    if (typeof RoomScope !== 'undefined') RoomScope.init({ station: () => station, agentIds: () => Array.from(agents.keys()), renderRail: () => { renderRail(); renderSessionSearch(); }, getAgentFilter: () => railAgentFilter, clearAgentFilter: () => { railAgentFilter = null; }, world: typeof World !== 'undefined' ? World : null });
    if (typeof FloorGear !== 'undefined') FloorGear.init();   // STATION GEAR: an empty desk, a bay or a machine answers a click with its own window
    if (World.setOnBayAssign) World.setOnBayAssign(pid => { if (typeof FloorGear !== 'undefined') FloorGear.open(pid); else if (typeof Build !== 'undefined' && Build.openAssign) Build.openAssign(pid); });   // belt legibility: click an unbound BAY's "NO AGENT" nag → BUILD MODE opens straight into its agent picker
    if (World.setOnIntakeFeed) World.setOnIntakeFeed(() => { if (typeof StationUI !== 'undefined' && StationUI.openTerm) StationUI.openTerm('messaging'); });   // belt legibility: click a starved INTAKE's "NO FEED" nag → the CHANNELS panel (wire a real feed)
    if (World.setOnIntakeSample) World.setOnIntakeSample(o => { if (typeof WorkflowsWindow !== 'undefined' && WorkflowsWindow.openInbox && WorkflowsWindow.openInbox(o)) return; if (typeof Chat !== 'undefined' && Chat.sampleCard) Chat.sampleCard(o); });
    if (opts.awaitingPurpose) World.beginAwakening();        // wake in darkness — the awakening lifts the room to first light (set BEFORE start so there's no flash of the lit room)
    else if (opts.wake) { World.wakeIn(); SFX.level(); }
    // the canonical station the builder edits — restored from the save, or a fresh starter room. LOAD it
    // BEFORE World.start() so the first painted frame renders THIS agent's floor — a NEW AGENT must never
    // flash the previous agent's built station (start() paints synchronously off the live geo/cache).
    // MOUNT RULES: teach the station model which prop types hang on a wall / stand on a table, and which
    // types ARE tables. The model deliberately never imports the catalog, so this injection is the single
    // seam between the two — installed before the station exists so the very first placement is validated.
    if (typeof PropSprites !== 'undefined' && WorldModel.setPropRules) {
      // ruleFor keeps a player-made prop (user_…) even before its art registers, so a slow boot fetch can never
      // prune paid work out of the save; retired built-in types still come back null and are dropped.
      WorldModel.setPropRules((t) => PropSprites.ruleFor(t));
    }
    // STATION IDENTITY: did the save we are loading already carry one? (worldmodel stamps meta.createdAt
    // at create AND backfills it on migrate — a stamp that is never SAVED would re-roll on every reload,
    // and every per-station BUILD MODE latch keyed on it would be lost. Read before deserialize mutates it.)
    const hadStationId = !!(pendingStationDoc && pendingStationDoc.meta && pendingStationDoc.meta.createdAt);
    station = (pendingStationDoc && pendingStationDoc.rooms) ? WorldModel.deserialize(pendingStationDoc) : WorldModel.create(WorldModel.starterDoc());
    pendingStationDoc = null;
    watchStationSave();
    // THE OVERSEER'S DESK IS A REAL PROP: materialize the starter workstation the world used to merely
    // DRAW (synthetic auto-desk) as a real hero-assigned desk in the doc, BEFORE the world derives its
    // floor — so bayObjects/BUILD MODE/dossier see the same PC the player sees (kills the fresh-install
    // "NO COMPUTE beside the visible PC" lie). Idempotent per load; world keeps its synthetic fallback
    // only for the pathological no-space floor.
    if (agent && agent.id && typeof station.ensureWorkstation === 'function') {
      const seeded = station.propsByAgent?.(agent.id)?.some(p=>p.t==='bay') ? null : station.ensureWorkstation(agent.id);
      station.startHistory?.(1 + Math.random() * 1e6);   // the desk came with the station: BUILD MODE's UNDO starts after it. The number: this window's own new ids (two windows)
      // a real floor change, OR a save that just received its station id: the doc on disk is now behind, and the id MUST be durable (see hadStationId)
      if (!hadStationId || (seeded && seeded.ok && !seeded.existing)) persist();
    }
    if (typeof World.loadStation === 'function') World.loadStation(station);   // the live world IS the built station
    // give resumed summoned crew their real floor bodies now that the station/geo is loaded (no-op for a
    // single-agent save; summon-during-game spawns its own body directly).
    for (const a of liveAgents()) if (a.id !== agent.id && typeof World.spawnAgent === 'function') World.spawnAgent(a);
    World.start();
    if (World.resumeBridge) World.resumeBridge();   // re-arm the channel SSE + connector poll if a prior disconnect released them (no-op on first entry)
    if (typeof Build !== 'undefined') {
      // agents: the live multi-agent roster the BAY agent-picker / builder offer. The bay->agent binding
      // persists via station.serialize (prop.agentId round-trips), so the routing floor is saved per agent.
      Build.init({ getStation: () => station, persist: persist, world: World,
        agents: () => liveAgents().map(a => ({ id: a.id, name: a.name, color: a.color, model: a.model, skin: a.skin || DATA.DEFAULT_SKIN, provider: a.provider, approvalMode: a.approvalMode })),   // skin: the Workflow panel shows each agent by its body
        // A workstation can be placed while its owning COMMS stream stays open. Reconcile the derived
        // "nowhere to sit" row after BUILD MODE commits so the transcript cannot outlive the floor truth.
        onClose: () => { if (typeof Chat !== 'undefined' && Chat.retireDeskPrompt) Chat.retireDeskPrompt(); } });
      const bbBuild = el('bb-build');
      if (bbBuild) {
        let seenBuild = false; try { seenBuild = !!localStorage.getItem('starnet.refit.seen'); } catch (e) {}
        if (!seenBuild) bbBuild.classList.add('refit-nudge');   // pulse the dock button until first opened
        bbBuild.onclick = () => { SFX.click(); bbBuild.classList.remove('refit-nudge'); if (typeof Systems !== 'undefined') Systems.opened('refit'); Build.toggle(); if (typeof Tutorial !== 'undefined' && Tutorial.onBuildOpen && Build.isOpen && Build.isOpen()) Tutorial.onBuildOpen(); };
      }
    }
    // WORK › AUTOMATE › WORKFLOWS (2026-09-30) is its own docked window (frontend/app/windows/workflows.js, data-term="workflows"): the dock binds it
    // like every other window — it no longer opens Build Mode. The full editor is that window's EDIT WORKFLOW key.
    const bbMissions = el('bb-missions');
    if (bbMissions) bbMissions.onclick = () => openDeployBay('recipes');   // straight to the RECIPES (mission) library tab
    if (typeof StationUI !== 'undefined') {
      StationUI.enter(liveAgents(), {
        totals: () => Harness.totals(),
        // CONTEXT is a property of the conversation ON SCREEN, not of the primary agent: ask Chat which
        // workstream is open and hand the gauge that stream's own agent + message array. Binding this to
        // `agent.id` alone is what made a fresh session inherit the previous chat's fill, and made a crew
        // member's chat report the overseer's occupancy. Falls back to the old shape if Chat isn't up yet.
        context: () => {
          const ref = (typeof Chat !== 'undefined' && Chat.contextRef) ? Chat.contextRef() : null;
          return ref ? Harness.contextState(ref.agentId, ref.streamId, ref.messages)
            : Harness.contextState(agent ? agent.id : 'agent');
        },
        activity: () => (World.getActivity ? World.getActivity() : 'idle'),
        config: { apply: applyAgentConfig, setModel: setAgentModelPin, setPersona: setAgentPersona, setName: setAgentName, setWorkshop: setAgentWorkshop, setApproval: setAgentApproval, setExecutionProfile: setAgentExecutionProfile, setSkin: setAgentSkin, deleteAgent: deleteAgent, crewCount: () => agents.size,
          setCrewAccess: (crew, choice, single) => CrewAccess.applyCrew(crew, choice, { api: Harness.api, liveAgents, accepted: () => rosterAccepted, persist: () => { pushRoster(); return persist(); }, single }),
          readCrewAccess: (crew, valid) => CrewAccess.readCrew(crew, valid, { api: Harness.api, liveAgents, accepted: () => rosterAccepted, synced: () => lastRosterPush, restate: restateAccess }) },
        comms: { openWorkstream: openWorkstream }   // the while-you're-away card's "review" jumps straight to a deliverable's session (2026-07-15)
      });
    }
    // Dock progress belongs to the station's founding date.
    if (typeof Systems !== 'undefined' && Systems.init) {
      try { Systems.init({ epoch: agent && agent.createdAt != null ? agent.createdAt : 'legacy', fresh: !!(opts && opts.awaitingPurpose), crewCount: () => agents.size }); } catch (e) { console.warn('[systems] init failed', e); }
    }
    // AGENT GROWTH: subscribe XP/Level/Confidence to the real run-outcome bus. Seeds agent.stats +
    // the station rollup, pushes the live numbers to the world HUD, and fires level-up celebrations.
    // S3: onCredential fires only on a coarse track-record change (tier crossing / band flip), and re-pushes
    // the roster so the lead's next dispatch briefing describes its crew truthfully. Rare by construction.
    // S4: `agents` lets the boot-time trophy reconcile reach every specialist's case, not just the hero's.
    if (typeof XpStore !== 'undefined') { XpStore.init({ getAgent: (id) => agents.get(id || 'agent') || null, agents: () => Array.from(agents.values()), station: pendingStationStats, syncSince: pendingGrowthSyncAt, syncRatingsSince: pendingRatingSyncAt, persist: persist, onCredential: () => pushRoster() }); pendingStationStats = null; pendingGrowthSyncAt = 0; pendingRatingSyncAt = 0; }
    // PERSONALIZATION: the local user-affinity profile — folds the interest tag of each task + shipped work
    // into a tiny histogram (profile.js engine). Resume the saved slice, else start fresh + seed cold-start
    // from the agent's deployed specialty domain so day-one suggestions aren't blank.
    if (typeof ProfileStore !== 'undefined') {
      ProfileStore.init({ profile: pendingProfile, persist: persist }); pendingProfile = null;
      if (agent.specialtyId && typeof Specialties !== 'undefined' && typeof Classify !== 'undefined') {
        const sp = Specialties.get(agent.specialtyId);
        if (sp) ProfileStore.seed(Classify.getTag((sp.purpose || '') + ' ' + (sp.tagline || '')));
      }
    }
    // ADAPTIVE RECRUITMENT: the capability-usage histogram — folds the LANE (dish/cabinet/workbench/…) of each
    // real hero tool fire, plus the run's interest tag, into a decayed per-lane read (worksignal.js engine). Shares
    // the profile's learning-enabled flag (one glass-box switch governs both) so PAUSE stops all local learning at
    // once. getRunTag resolves the run's interest tag from RUN_META (else the active workstream title).
    if (typeof WorkSignalStore !== 'undefined') {
      WorkSignalStore.init({
        signal: pendingWorkSignal, persist: persist,
        learningOn: () => (typeof ProfileStore !== 'undefined' && ProfileStore.enabled) ? ProfileStore.enabled() : true,
        getRunTag: (runId) => {
          if (typeof Classify === 'undefined' || !Classify.getTag) return null;
          let title = '';
          try { const m = (runId && typeof Chat !== 'undefined' && Chat.runMeta) ? Chat.runMeta(runId) : null; if (m && m.title) title = m.title; } catch (_) {}
          if (!title) { try { const ws = (typeof Workstreams !== 'undefined' && Workstreams.active) ? Workstreams.active() : null; title = ws ? (ws.title || '') : ''; } catch (_) {} }
          return title ? Classify.getTag(title) : null;
        }
      });
      pendingWorkSignal = null;
    }
    // AUTO-MINT: watch for recurring task shapes so the bay can propose saving them as one-tap missions. Self-
    // persists to its own localStorage key (rides the backup prefix), so init just hydrates from there. One learning
    // switch: reconcile mint to the PROFILE's enabled flag (the source of truth) so a partial restore can't leave the
    // glass-box PAUSE and the SUGGESTED shelf disagreeing.
    if (typeof MintStore !== 'undefined') {
      MintStore.init();
      if (typeof ProfileStore !== 'undefined' && ProfileStore.enabled && MintStore.setEnabled) MintStore.setEnabled(ProfileStore.enabled());
    }
    // COMMANDER DOSSIER: the one station-wide model of the user (dossier.js engine). Resume the saved slice,
    // seed it once from the onboarding docs the Commander authored, and fold it into EVERY agent's system
    // prompt so a freshly-deployed agent already knows the Commander. A panel edit recomposes the live prompt.
    if (typeof DossierStore !== 'undefined') {
      DossierStore.init({
        dossier: pendingDossier, docs: agentDocs(agent), canonical: !!(agent && agent.id === 'agent'), persist: persist,
        // a dossier edit reaches EVERY agent's stored prompt (and the sidecar roster), not only the focused one
        onMutate: () => { if (!agent) return; recomposeAllPrompts(); pushRoster(); persist(); }
      });
      pendingDossier = null;
      agent.systemPrompt = composeSystemPrompt(agent);   // include the dossier block before Chat.init reads it below
    }
    // GROWTH Tier 1 — STUDY (dossier Phase B): after a salient run, the station proposes DOSSIER belief updates
    // (goals/pain/style/… ADD or RETIRE), consented at the turn-in beat. Self-persists its own key (declined
    // denylist + per-belief ignore tallies + per-archetype rating streaks). Init AFTER DossierStore (its accept()
    // folds into it); the per-session shown-cap resets here.
    if (typeof StudyStore !== 'undefined') StudyStore.init({ now: () => Date.now() });
    // NS-6 — THREAD turn-in: after a mined task run, the station offers ideas the Commander floated but never
    // acted on for Keep/Edit/Discard at the turn-in beat (chat.js). Self-persists its own key (resolved
    // fingerprints + per-idea ignore tallies); the per-session shown-cap resets here.
    if (typeof ThreadStore !== 'undefined') ThreadStore.init({ now: () => Date.now() });
    // CURIOSITY: the gentle one-per-session "tell me about X" nudge (curiosity.js). Self-persists its
    // dismissals to its own key (rides the backup prefix); init just hydrates + resets the session budget.
    if (typeof CuriosityStore !== 'undefined') CuriosityStore.init();
    // THE RECOMMENDATION QUALITY LOOP (outcome attribution): per-channel EWMA weights over what the station's
    // accepted offers actually PRODUCED — read by the spine's scorer, moved only by real attributed outcomes
    // (a clean run, the Commander's 👍/👌/👎, an explicit decline). Self-persists its own key; read-only bus
    // citizen. Init here, alongside the other proactive-channel stores, so the first pass already sees it.
    if (typeof RecQualityStore !== 'undefined') RecQualityStore.init({ now: () => Date.now() });
    // ONE RECOMMENDATION MEMORY: the spine's wire into the durable cross-surface ledger every other recommendation
    // surface already writes and reads. Its init fires the one read (declined titles + the learned preference
    // model) the ranking consults; every step of it fails open, so a cold or unreachable ledger simply leaves the
    // spine ranking exactly as it did before this existed.
    if (typeof RecLedger !== 'undefined') RecLedger.init({ now: () => Date.now() });
    // ENVIRONMENT DISCOVERY: the bay's read of the sidecar's blessed-roots scan shelf (findings whose citations
    // are the repo's own lines). Fail-open like its siblings — no server read yet means no shelf, never a guess.
    if (typeof DiscoveryStore !== 'undefined') DiscoveryStore.init({ now: () => Date.now() });
    // QUEST MEMORY (G1a): durable quest state — firstSeenAt/completedAt per quest + dismissed-forever — and
    // the open→done completion celebration (quest sting + gold toast + row flourish; NEVER XP). Self-persists
    // to its own key. Init AFTER XpStore/DossierStore so its first fold sees the real projection as a quiet
    // baseline (a resumed save backfills already-done quests without a celebration storm).
    if (typeof QuestStateStore !== 'undefined') QuestStateStore.init();
    // QUEST V2 §C — the harness-owned quest LEDGER's frontend citizen: polls /api/quests (throttled on the 1s
    // tick), merges the sidecar ledger into the QUEST LOG projection, and owns the attest confirm/dismiss writes.
    // Init AFTER QuestStateStore so the ledger's already-done quests fold in as a quiet baseline on a resume.
    if (typeof QuestLedgerStore !== 'undefined') QuestLedgerStore.init();
    // QUEST V3 — the standing quest-REFRESH engine's frontend citizen: polls /api/quests/refresh (throttled on
    // the tick) for the north star + attempt ledger + due state, and owns the manual REFRESH QUESTS write.
    if (typeof QuestRefreshStore !== 'undefined') QuestRefreshStore.init();
    // COMMANDER JOURNEY: the durable sidecar-owned loop connecting goal metrics + verified outcomes to
    // agent-domain mastery, visible adaptation receipts, and expressive station evolution. Separate from XP;
    // never grants capabilities. Init before GoalStore so a just-folded milestone can post immediately.
    if (typeof JourneyStore !== 'undefined') JourneyStore.init({ epoch: () => lead && lead.createdAt });
    // G1b STATION-QUEST GENERATOR: subscribe to agent.tool_call and mint a fix-it quest when an agent reaches
    // for a tool its room can't grant (capdenied → playable direction). Init AFTER World.loadStation (its gap
    // check + resolution read World.heroCaps / the live floor) and after QuestStateStore so a resumed save's
    // already-closed gaps are a quiet baseline. Self-persists to its own key; never emits on U.bus.
    if (typeof StationQuestStore !== 'undefined') StationQuestStore.init();
    // G1c WORK-QUEST GENERATOR: an accepted pitch/idea ("build it") becomes a trackable multi-step build,
    // completing on the launched run finishing (rides QuestState's celebration). Subscribes to run.start/end;
    // self-persists (own key); never emits. Init AFTER QuestStateStore so its completion folds cleanly.
    if (typeof WorkQuestStore !== 'undefined') WorkQuestStore.init();
    // GROWTH Tier 2 — GOAL MODEL + QUEST ARCS: a goals-dim belief decomposes into a confirmed, persisted milestone
    // tree; the next open milestone surfaces as an actionable quest that routes through the work-quest path, so
    // completing the REAL work advances an honest progress meter and chains the next step. Self-persists (own key)
    // + mirrors the active goal to the sidecar for cron. Init AFTER DossierStore (reads goals beliefs) + StudyStore
    // (drift) + WorkQuestStore (binds/reconciles milestone builds) + QuestStateStore (its arc-step completion folds
    // through QuestState's celebration). getSystem/launchDirective reuse the advice plumbing composed just below.
    if (typeof GoalStore !== 'undefined') GoalStore.init({
      now: () => Date.now(),
      getSystem: () => agent ? agent.systemPrompt : '',
      // UNION of two same-day fixes: title = deriveTitle(directive) (every milestone card used to read the
      // literal 'Goal milestone', so three goals were three identical cards; the derived placeholder rides the
      // normal model-title upgrade ladder) — AND returns TRUE only when a run really kicked off, because a
      // mid-run send silently no-ops and callers that record a launch (the outcome loop's attribution stamp)
      // must never count one that never happened.
      launchDirective: (text) => { const ws = (typeof Workstreams !== 'undefined') ? Workstreams.create((Workstreams.deriveTitle && Workstreams.deriveTitle(text)) || 'Goal milestone', { kind: 'task' }) : null; if (ws && typeof Chat !== 'undefined' && Chat.load) Chat.load(ws); let sent = false; if (typeof Chat !== 'undefined' && Chat.send && !Chat.isBusy()) { Chat.send(text); sent = true; } persist(); return sent; },
      getRunSummary: (runId) => { const m = (runId && typeof Chat !== 'undefined' && Chat.runMeta) ? Chat.runMeta(runId) : null; return (m && m.title) ? m.title : ''; }
    });
    // UNDERSTANDING: the one honest, adaptive "how well the station understands the Commander" read
    // (understanding.js engine) composed from the live dossier beliefs + work-observation count + active goal.
    // No surface of its own — it AIMS the earned curiosity question at the weakest dimension and upgrades the
    // COMMANDER panel's familiarity meter. Init AFTER DossierStore/ProfileStore/GoalStore (it reads all three).
    if (typeof UnderstandingStore !== 'undefined') UnderstandingStore.init({ now: () => Date.now() });
    // R1: the fork directive is BAKED into every agent's stored systemPrompt, so a gate flip (style confidence
    // crossing the floor — e.g. the first banked fork answer grounds the style model) must recompose the whole
    // crew and re-push the roster, or the directive would never retire for a worker. The sidecar keeps the block
    // out of the cached prefix (learned-tail.js), so a flip costs no prefix re-write.
    if (typeof UnderstandingStore !== 'undefined' && typeof Fork !== 'undefined' && UnderstandingStore.subscribe) {
      let forkGate = null;
      UnderstandingStore.subscribe(u => {
        const g = Fork.shouldOffer(u);
        if (forkGate === g) return;
        const first = forkGate === null;
        forkGate = g;
        if (first || !agent) return;   // the initial read only sets the baseline (the boot's final recompose reads it too)
        recomposeAllPrompts();
        pushRoster();
        persist();   // mirror applyAgentConfig: the recomposed prompt is part of the agent's persisted truth
      });
    }
    // G1c MAINTENANCE-QUEST GENERATOR: recurring slag causes (World.slagPostmortems ring) + a jammed routine
    // (cron.skipped streak) become fix-it quests, clearing when the signal clears. Init AFTER World.loadStation
    // (it reads the live SlagLog ring) and after QuestStateStore. Self-persists (own key); never emits.
    if (typeof MaintQuestStore !== 'undefined') MaintQuestStore.init();
    if (typeof SeedStore !== 'undefined') SeedStore.init();   // SELF-GROWING SEED: reset the one-offer-per-session budget
    if (typeof AutonomyStore !== 'undefined') AutonomyStore.init();   // AUTONOMY POSTURE: hydrate the "alive between sessions" dial (own key; the awakening cadence beat + the station dial are its writers)
    // FIRST PITCH: once the agent has done one real task and knows enough about the Commander, it proactively
    // proposes ONE buildable thing to make next (pitch.js engine). Read-only bus citizen; self-persists its own
    // fire-once flag (no save.js change). It reasons the pitch from the LIVE system prompt (which already carries
    // the COMMANDER dossier block), so the suggestion is personalized with no context re-injection.
    // shared accessors/actions for the proactive-advice stores (First Pitch + ongoing suggestions): both reason
    // from the LIVE system prompt (it carries the dossier block) + the real recipe/capability envelope, and route
    // a "build it" into a real run. SuggestStore is the recurring counterpart that fires as the dossier grows.
    const adviceDeps = {
      getSystem: () => agent ? agent.systemPrompt : '',
      getPurpose: () => agent ? ((agent.docs && agent.docs.purpose) || agent.purpose || '') : '',
      getName: () => agent ? agent.name : 'AGENT',
      getCaps: () => ((typeof World !== 'undefined' && World.heroCaps) ? World.heroCaps('agent') : []).map(c => (typeof c === 'string' ? { id: c, label: c } : c)),
      // was the run that just ended a REAL task (tools available), not casual chat? Chat's run-meta ledger records
      // this at run start (the bus run.end payload doesn't carry it). Gates the First Pitch on earned work.
      wasTaskRun: (runId) => { const m = (typeof Chat !== 'undefined' && Chat.runMeta) ? Chat.runMeta(runId) : null; return !!(m && m.isTask); },
      // the title of the run that just finished — prefer the ENDED run's recorded title (so a mid-run stream switch
      // can't mislabel it), falling back to the active workstream when the runId is unknown (e.g. a direct call).
      getRecentTask: (runId) => { const m = (runId && typeof Chat !== 'undefined' && Chat.runMeta) ? Chat.runMeta(runId) : null; if (m && m.title) return m.title; const ws = (typeof Workstreams !== 'undefined' && Workstreams.active) ? Workstreams.active() : null; return ws ? (ws.title || '') : ''; },
      launchRecipe: launchRecipe,
      /* THE EVIDENCE POOL the suggestion's quote is vetoed against (rec perfection W2). The SAME shape and the
         same dimensions AutoJobStore reads for its own grounding veto — one accessor idiom, so the two channels
         can never disagree about what the station "knows". A cold dossier returns {}, which grounds nothing:
         fail-closed is the point (the failure it replaces was quoting the Commander words they never said). */
      getBeliefs: () => {
        const out = {};
        if (typeof DossierStore === 'undefined' || !DossierStore.beliefs) return out;
        for (const k of ['goals', 'pain', 'ambition', 'stack', 'standing_orders']) {
          const arr = (DossierStore.beliefs(k) || []).map(b => b && b.text).filter(Boolean);
          if (arr.length) out[k] = arr;
        }
        return out;
      },
      launchDirective: (text, options) => { if (typeof Chat === 'undefined' || !Chat.send || Chat.isBusy()) return false;
        const ws = (typeof Workstreams !== 'undefined') ? Workstreams.create((Workstreams.deriveTitle && Workstreams.deriveTitle(text)) || 'First build', { kind: 'task' }) : null;
        if (ws && Chat.load) Chat.load(ws);
        const sent = !Chat.isBusy(); if (sent) Chat.send(text, options); persist(); return sent; }
    };
    if (typeof PitchStore !== 'undefined') PitchStore.init(adviceDeps);
    if (typeof SuggestStore !== 'undefined') SuggestStore.init(adviceDeps);
    // ADAPTIVE RECRUITMENT — the SCOUT CLIENT: the prospect/recipe drafting moved SERVER-SIDE (sidecar scout —
    // persisted across sessions, real cadence, visible attempt ledger). This init wires the token fetch plus the
    // browser-only dedup context the server can't see (custom classes/recipes, the worksignal read, the
    // recruiter's top pick). The bay's shelves read the store's cached server truth.
    if (typeof ProspectStore !== 'undefined') {
      const worksignalSummaryText = () => {
        try {
          const s = (typeof WorkSignalStore !== 'undefined' && WorkSignalStore.summary) ? WorkSignalStore.summary() : null;
          if (!s || !s.dominant) return '';
          const lanes = Object.keys(s.laneTags || {}).map(l => l + ' (' + s.laneTags[l] + ')').join(', ');
          return 'dominant lane: ' + s.dominant + '; ' + s.samples + ' completed task-runs; lanes worked: ' + (lanes || s.dominant);
        } catch (_) { return ''; }
      };
      ProspectStore.init({
        fetch: (u, o) => (typeof Harness !== 'undefined' && Harness.apiFetch) ? Harness.apiFetch(u, o) : fetch(u, o),
        setLearningEnabled: (on) => { if (typeof ProfileStore !== 'undefined' && ProfileStore.setEnabled) ProfileStore.setEnabled(on); if (typeof MintStore !== 'undefined' && MintStore.setEnabled) MintStore.setEnabled(on); },
        getWorksignalSummary: worksignalSummaryText,
        getCustomClasses: () => { try { return (typeof Specialties !== 'undefined' && Specialties.customs) ? (Specialties.customs() || []).map(s => ({ name: s.name, tagline: s.tagline })) : []; } catch (_) { return []; } },
        getCustomRecipes: () => { try { return (typeof Recipes !== 'undefined' && Recipes.customs) ? (Recipes.customs() || []).map(r => ({ name: r.name, tagline: r.tagline })) : []; } catch (_) { return []; } },
        getTopRecommendation: () => { try { const t = (typeof RecruiterStore !== 'undefined' && RecruiterStore.topPick) ? RecruiterStore.topPick() : null; return t ? t.classId : ''; } catch (_) { return ''; } }
      });
    }
    // lane D ROUTINE NUDGE: "you keep launching this recipe — schedule it?" — reads the scout launch counters +
    // the cron jobs list (read-only), shares the one post-run beat slot in chat.js, deep-links into the SCHEDULE IT
    // form on accept (openRecipeLaunch below). init warms its cron cache; unknown cache = the nudge stands down.
    if (typeof RoutineNudgeStore !== 'undefined') RoutineNudgeStore.init();
    // G3a CONFIDENCE NARRATIVE: two fire-once spoken moments in the hero's reliability arc (calibration
    // complete + TRUSTED). Init AFTER XpStore so its memory.feedback hook sees an already-folded meter.
    if (typeof ConfBeats !== 'undefined') ConfBeats.init({ getStats: () => { const a = agents.get('agent'); return a ? a.stats : null; } });
    // R5 "BOTTLE A RUN": the post-run offer to save a 👍-rated interactive run as a custom recipe. Fed a DIRECT
    // verdict from chat.js rateWork (like ConfBeats); reads each run's honest facts via runBottleInfo and opens the
    // R2 editor pre-filled on "bottle it". Shares the one post-run beat slot (Chat.nudge) — never stacks an ask.
    if (typeof BottleStore !== 'undefined') BottleStore.init({ openEditor: openBottleEditor, runInfo: runBottleInfo });
    // P3.1 "RUN IT AGAIN?": the post-run offer to re-run a 👍-rated run's shape. Fed the SAME direct verdict from
    // chat.js rateWork; reads the run's honest facts via runResummonInfo and, on accept, PRE-FILLS a fresh run
    // (selects the run's agent stream + seeds the composer with its directive) — never auto-running. Shares the one
    // post-run beat slot; chat.js gates it so it never co-fires with a bottle offer on the same run.
    if (typeof ResummonStore !== 'undefined') ResummonStore.init({ runInfo: runResummonInfo, prefillRun: prefillResummon });
    // SELF-INITIATION (Slice 2): the agent proposes recurring standing JOBS grounded in the dossier → the Commander
    // approves → each becomes a scheduled cron routine (POST /api/cron, the same endpoint the ROUTINES panel uses).
    if (typeof AutoJobStore !== 'undefined') AutoJobStore.init({
      getSystem: () => agent ? agent.systemPrompt : '',
      getName: () => agent ? agent.name : 'AGENT',
      readiness: () => (typeof UnderstandingStore !== 'undefined' && UnderstandingStore.readiness) ? UnderstandingStore.readiness() : null,
      getBeliefs: () => {
        const out = {};
        if (typeof DossierStore === 'undefined' || !DossierStore.beliefs) return out;
        for (const k of ['goals', 'pain', 'ambition', 'stack', 'standing_orders']) {
          const arr = (DossierStore.beliefs(k) || []).map(b => b && b.text).filter(Boolean);
          if (arr.length) out[k] = arr;
        }
        return out;
      },
      getExistingJobs: () => (typeof QuerySpine !== 'undefined' && QuerySpine.refresh ? QuerySpine.refresh('cron') : Promise.reject(new Error('cron query unavailable')))
        .then(q => (((q && q.hasData && q.data) || {}).jobs || []).map(x => x && x.name).filter(Boolean)).catch(() => []),
      // W6: surface the server's `duplicate` flag so the store retires a proposal the mint gate refused (rather than
      // treating it as a plain success and re-offering). Only an explicit persisted-job receipt confirms it.
      scheduleJob: (body) => Harness.api.post('/api/cron', body).then(r => {
        const j = r.j;
        const ok = !!(r.ok && j && j.ok === true && !j.error && j.job && j.job.id);
        return { ok, duplicate: ok && j.duplicate === true };
      }).then(out => {
        if (out.ok && typeof QuerySpine !== 'undefined' && QuerySpine.invalidate) QuerySpine.invalidate('cron');
        return out;
      }).catch(() => ({ ok: false })),
      // G4 feature 2: is a MISSION BOARD placed? When it is, a proposal gets a BODY (agent walks + pins an amber
      // card on the board) instead of the inline Dialogue approval. No board → the Dialogue flow is untouched.
      boardPlaced: () => { try { const d = World.stationDoc && World.stationDoc(); return !!(d && d.props && d.props.some(p => p && p.t === 'missionboard')); } catch (_) { return false; } }
    });
    // PERMISSIONS (autonomy Stage B / B1): the Permissions Panel store. It reads/sets the standing capability
    // grants over the token-gated /api/permissions routes (harness.js hardens window.fetch to attach the token, so
    // a plain fetch carries it — exactly like the cron calls above) and drives the posture half of a level through
    // AutonomyStore. The level chooser ties grant + posture so the Commander dials never→fully-autonomous.
    if (typeof PermissionsStore !== 'undefined') PermissionsStore.init({
      getPosture: () => (typeof AutonomyStore !== 'undefined' && AutonomyStore.summary) ? AutonomyStore.summary() : null,
      applyPreset: async (id) => {
        if (typeof AutonomyStore === 'undefined' || !AutonomyStore.applyPreset) return { ok: false };
        const result = await AutonomyStore.applyPreset(id);
        if (!result.ok) return result;
        // GROWTH Tier 3: a permissions-LEVEL change is a NON-DIAL posture writer — reconcile the earned-rung record
        // against the rung the preset just set (a diverged record retires; user override wins), so a stale record
        // can never later demote FROM a rung the dial isn't at (the silent-escalation blocker).
        try { if (typeof TrustStore !== 'undefined' && TrustStore.onManualInitiative && typeof AutonomyStore !== 'undefined' && AutonomyStore.get) TrustStore.onManualInitiative((AutonomyStore.get() || {}).initiative); } catch (_) {}
        return result;
      },
      api: {
        load: () => Harness.api.get('/api/permissions').then(r => { showSealNotices(r); return r; }),
        grant: key => Harness.api.post('/api/permissions/grant', { key }).then(r => r.ok ? r.j : { ok: false, reason: (r.j && r.j.reason) || 'permission grant failed' }),
        revoke: key => Harness.api.post('/api/permissions/revoke', { key }).then(r => r.ok ? r.j : { ok: false, reason: (r.j && r.j.reason) || 'permission revoke failed' }),
        bypass: on => Harness.api.post('/api/permissions/bypass', { on: on === true }).then(r => r.ok ? r.j : { ok: false, reason: (r.j && r.j.reason) || 'bypass switch failed' })
      }
    });
    // GROWTH Tier 3 — EARNED AUTONOMY (track record → trust): folds the SAME run outcomes xpstore folds into a
    // track record that, once earned, mints a CONSENT-gated offer to raise the autonomy dial one rung (or pre-bless
    // a GRANTABLE capability). Accept applies THROUGH the existing plumbing (AutonomyStore.setInitiative /
    // PermissionsStore.grant) with provenance; a sustained bad streak DEMOTES the earned rung back (never below the
    // Commander's own manual floor) with an explicit notice. Level is its gate (offers fire at L≥3 / L≥5); XP purity
    // is untouched. Self-persists its own key; read-only bus citizen. Init AFTER XpStore/AutonomyStore/PermissionsStore
    // (it reads their live state + applies through their writers). grantable = the sidecar's curated GRANTABLE list.
    if (typeof TrustStore !== 'undefined') TrustStore.init({
      now: () => Date.now(),
      getStats: () => { const a = agents.get('agent'); return (a && a.stats && typeof Xp !== 'undefined' && Xp.compute) ? Xp.compute(a.stats) : (a ? a.stats : null); },
      getPosture: () => (typeof AutonomyStore !== 'undefined' && AutonomyStore.summary) ? AutonomyStore.summary() : null,
      setInitiative: async (level) => { if (typeof AutonomyStore === 'undefined' || !AutonomyStore.setInitiative) return false; const result = await AutonomyStore.setInitiative(level); if (result.ok) persist(); return result; },
      // the ONLY capabilities a grant offer may pre-bless — the sidecar's curated GRANTABLE (cabinet:write today).
      grantable: (typeof SK !== 'undefined' && SK.permgrants && Array.isArray(SK.permgrants.GRANTABLE)) ? SK.permgrants.GRANTABLE.slice() : (typeof Permissions !== 'undefined' && Permissions.grantableKeys ? Permissions.grantableKeys() : ['cabinet:write']),
      getGrants: () => { try { return (typeof PermissionsStore !== 'undefined' && PermissionsStore.snapshot) ? (PermissionsStore.snapshot().grants || []) : []; } catch (_) { return []; } },
      grant: (key) => (typeof PermissionsStore !== 'undefined' && PermissionsStore.grant) ? PermissionsStore.grant(key) : false,
      notify: (text, kind) => { if (typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify(text, kind || 'warn'); }
    });
    // Restore the saved speaker only after the station has loaded its own profile and progress.
    const open = Workstreams.active();
    if (open && open.agentId && open.agentId !== lead.id) {
      if (opts.awaitingPurpose) {
        const home = Workstreams.get(Workstreams.generalId());
        if (home && (home.agentId || 'agent') === lead.id && home.conversationMode !== 'group') Workstreams.switch(home.id);
        else Workstreams.create(lead.name, { agentId: lead.id });
      } else if (agents.has(open.agentId)) focusAgent(open.agentId);
    }
    Chat.init({ system: agent.systemPrompt, name: agent.name, ws: Workstreams.active(), onTurn: persist }); if (typeof ProjectHome !== 'undefined' && projScope) ProjectHome.resume(projScope);
    beginBridgeAuthorityGate();   // Chat mounted the four boot claims; hold them together until the bridge proves itself
    // Return and night-shift reports mount after Chat and stay quiet during the interview.
    if (typeof ReturnStore !== 'undefined') ReturnStore.init({ enabled: !opts.awaitingPurpose });
    // NS-4 MORNING REPORT: once per session (never during the awakening), on a genuine return, fetch the night-shift
    // status + autonomy ledger + drafts and surface ONE honest COMMS digest — the acts fired AND the declined half
    // (which gate held them back), or the one plain "did nothing and why" sentence. Own durable away-stamp so it and
    // ReturnStore never race one value; rides Chat.nudge (one-beat-at-a-time + vanish()). Init AFTER Chat.init.
    if (typeof NightReportStore !== 'undefined') NightReportStore.init({ enabled: !opts.awaitingPurpose, agentId: lead.id });
    // NS VISIBILITY (live-session unseen-drafts nudge): the morning report only fires on app-CLOSURE absence; an app
    // left OPEN while away accumulates reason-only drafts the Commander never sees. This polls the drafts while the
    // app is open and, when N+ are unseen, surfaces ONE gentle "review?" nudge that opens the NIGHT SHIFT panel. Rides
    // Chat.nudge (one-beat-at-a-time) + a shared durable seen-stamp with the morning report. Init AFTER Chat.init.
    if (typeof NightDraftNudge !== 'undefined') NightDraftNudge.init({ enabled: !opts.awaitingPurpose, agentId: lead.id });
    // W3 AWAY-WORKSHOP RETURN CARD: on attach (once per session, never during the awakening) poll
    // /api/workshop/pending and hand the oldest undecided manifest to Chat.workshopReturn — the same
    // one-post-run-beat slot the digest rides. Keep/Later/Discard route back through WorkshopStore.decide.
    // Init AFTER Chat.init so the beat can render.
    if (typeof WorkshopStore !== 'undefined') WorkshopStore.init({ enabled: !opts.awaitingPurpose, agents: liveAgents, agentIds: () => liveAgents().map(a => a.id) });
    // CRON SESSIONS: surface each unattended routine run as a readable session — cron.fire adds a busy rail row
    // (no focus-steal), cron.result folds the run's durable 'cron-<runId>' transcript into it, and a boot backfill
    // recovers sessions for routines that finished while the browser was closed. Read-only on U.bus. Init AFTER
    // Chat.init + App is fully formed (this returns App) so the module's App.refreshRail/persist bridges resolve.
    if (typeof AutoSessions !== 'undefined') AutoSessions.init();
    // THE ONE RETURN REPORT: boot + the first input after a real absence ask the sidecar for ONE briefing of every
    // unattended outcome (routines, builds, loops, drafts, failures) and deliver it into ONE pinned session. The
    // older per-surface return beats (digest, morning report, drafts nudge, workshop reveal) stand down while it is live.
    if (typeof Briefing !== 'undefined') Briefing.init({ enabled: !opts.awaitingPurpose, agentId: lead.id });
    if (typeof RemoteView !== 'undefined') RemoteView.init();   // the station picture a paired phone sees (drawn only while one is looking)
    if (typeof RemoteSessions !== 'undefined') RemoteSessions.init();   // phone conversations show up as desk sessions
    // Delegated-session recovery: if no page received the live delivery (or another open page won the ACK race
    // with a divergent local id), fold the durable run envelope into the matching named session exactly once.
    if (typeof StationCommands !== 'undefined' && StationCommands.reconcile) StationCommands.reconcile();
    // G3a PRIDE LAYER: arm the durable lifetime STATION RECORD — folds real completed runs / delivered
    // work-items / fired routines / summed run durations into counters that persist across sessions (own key,
    // read-only on the bus). The COMMANDER DOSSIER panel renders snapshot() as the STATION RECORD block.
    if (typeof PrideStore !== 'undefined') PrideStore.init();
    // G3b SEED-REUSE AGGREGATE: arm the durable per-seed run tally (own key). The digest feeds it the
    // provenance-matched while-away rows; it powers the TROPHY CASE's living-tools shelf + the once-per-window
    // "your seed ran 5× this week" callout. ReturnStore's digest is delayed (setTimeout), so this synchronous
    // init lands before the first digest can feed it — the first while-away digest is tallied.
    if (typeof SeedReuseStore !== 'undefined') SeedReuseStore.init();
    // AUTOPILOT (autonomy Slice A — the idle self-direction driver): when the Commander goes idle with autonomy
    // enabled, the station either EARNS context (asks one gentle get-to-know-you question — A1) or, once the dial
    // permits acting AND the dossier is hot AND today's leash has budget, it ACTS — runs the anti-slop pipeline as
    // two SILENT reason-only runs (no tools → safe) and leaves a draft on the desk (A2). The decision is pure
    // (autopilot.js); this is the edge — the live clock, the activity listeners + idle tick (installed once), the
    // curiosity hand-off, the model runs, and the desk delivery. It reads the posture + the (confirmed-only)
    // dossier, never writes either. Reach stays sandbox — nothing is auto-sent or auto-applied (Stage B raises it).
    if (typeof AutopilotStore !== 'undefined') AutopilotStore.init({
      now: () => Date.now(),
      getPosture: () => (typeof AutonomyStore !== 'undefined' && AutonomyStore.summary) ? AutonomyStore.summary() : null,
      getDossier: () => (typeof DossierStore !== 'undefined' && DossierStore.summary) ? DossierStore.summary() : null,
      getBeliefs: (dim) => (typeof DossierStore !== 'undefined' && DossierStore.beliefs) ? DossierStore.beliefs(dim) : [],
      offerCuriosity: () => (typeof Chat !== 'undefined' && Chat.offerCuriosity) ? Chat.offerCuriosity() : false,
      getSystem: () => agent ? agent.systemPrompt : '',
      getName: () => agent ? agent.name : 'AGENT',
      // the autopilot's reason-only runs: no `placed` (no tools) + internal (silent) → safe + uncounted by construction.
      chat: (o) => (typeof Harness !== 'undefined' && Harness.chat) ? Harness.chat(o) : Promise.resolve({ error: 'no-harness' }),
      // B2 — the real-write hand-off. canWriteFiles = the cabinet:write CONSENT (PermissionsStore); hasCabinet = the
      // cabinet CAPABILITY actually placed (World.heroCaps — object=capability); BOTH required (Autopilot.canWrite).
      // writeFile = the token-gated, consent-broker-gated, checkpointed server write (/api/autonomy/write). A failed
      // or denied write just degrades to a desk draft (the act() branch handles the fallback); a refusal carries the station's
      // own code and sentence (Harness.api), never a bare {ok:false} that reads like an empty answer.
      canWriteFiles: () => { try { return (typeof PermissionsStore !== 'undefined' && PermissionsStore.snapshot) ? (PermissionsStore.snapshot().grants || []).indexOf('cabinet:write') >= 0 : false; } catch (_) { return false; } },
      hasCabinet: () => { try { return (typeof World !== 'undefined' && World.heroCaps) ? (World.heroCaps((agent && agent.id) || 'agent') || []).some(c => (c && (c.objectType || c)) === 'cabinet') : false; } catch (_) { return false; } },   // heroCaps returns [{objectType}]: an indexOf('cabinet') never matched
      writeFile: (req) => Harness.api.post('/api/autonomy/write', { agentId: (agent && agent.id) || 'agent', path: req.path, content: req.content })
        .then(r => r.ok ? r.j : { ok: false, code: r.code, error: Harness.api.why(r) }, e => ({ ok: false, code: 'no_answer', error: (e && e.message) || 'the station did not answer' })),
      // leave the result on the Commander's desk: a persistent toast + the live "working" cue + a gentle COMMS beat
      // that, on accept, posts the work into the feed. If it WROTE a real file (B2) the copy says so + names the path;
      // otherwise it's a desk draft. Either way nothing is sent/published/spent.
      present: (d) => {
        const didWrite = !!(d && d.wrote && d.wrote.path);
        // ONE SURFACE PER MOMENT (beat-fat trim 2026-07-03): the COMMS nudge below is the announcement — an
        // actionable beat sitting in the feed. The toast only fires as the FALLBACK when the nudge can't render
        // (no Chat yet), so the same draft is never announced twice (toast + nudge was the "pushy" double).
        // World.say stays: an ambient in-world cue, not a popup. The return digest recaps everything anyway.
        const canNudge = typeof Chat !== 'undefined' && Chat.nudge;
        if (!canNudge && typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify((didWrite ? 'wrote a file while you were away: ' : 'drafted while you were away: ') + d.title, 'gold', 'cronDigest', { go: { term: 'automation', section: 'away' } });   // P1-8 category: autonomous run
        if (typeof World !== 'undefined' && World.say) World.say(didWrite ? '✦ saved a file to your workspace' : '✦ left a draft on your desk');
        if (canNudge) Chat.nudge(
          didWrite
            ? ('✦ while you were away i wrote “' + d.title + '” to your workspace (' + d.wrote.path + '). want to see it?')
            : ('✦ while you were away i drafted “' + d.title + '”. want to see it?'),
          [{ label: 'show me', value: 'yes' }, { label: 'not now', value: 'no', skip: true }],
          item => {
            if (!item || item.value !== 'yes') return;
            if (typeof Chat.localLine === 'function') { Chat.localLine((didWrite ? '✎ ' : '▤ ') + d.title + (didWrite ? '  ·  ' + d.wrote.path : '')); Chat.localLine(d.body); }
            // LEARN HOOK (A3): a one-tap useful/not on the work it just showed → AutopilotStore.rate re-weights selection per Commander.
            if (typeof Chat.nudge === 'function') Chat.nudge('was that worth doing?',
              [{ label: 'useful', value: 'up' }, { label: 'not really', value: 'down', skip: true }],
              r => { if (typeof AutopilotStore !== 'undefined' && AutopilotStore.rate) AutopilotStore.rate(d.archetype, !!(r && r.value === 'up')); });
          }
        );
      },
      // the WELCOME-BACK digest (A3): on the first interaction after a real absence, one gold beat truthfully
      // recapping what the station did while away — composed from the draft log, no new events.
      digest: (info) => {
        const mins = Math.max(1, Math.round(info.awayMs / 60000));
        // B3 — report what was WRITTEN vs drafted, and offer a one-tap UNDO. The headline + the ✎/▸ lines compose
        // ENTIRELY from the draft log (no new events). Undo = restore the EARLIEST write's pre-snapshot, which rolls
        // the WHOLE workspace back to before any away-write — so the copy says exactly that (honest, not per-file).
        const sum = (typeof Autopilot !== 'undefined' && Autopilot.digestSummary) ? Autopilot.digestSummary(info.drafts) : { wroteCount: 0, draftCount: (info.drafts || []).length, undoSnapshot: null };
        const headline = (typeof Autopilot !== 'undefined' && Autopilot.digestHeadline) ? Autopilot.digestHeadline(sum) : ((info.drafts || []).length + ' on your desk');
        const lines = (info.lines && info.lines.length) ? '\n' + info.lines.join('\n') : '';
        const canUndo = !!(sum.wroteCount && sum.undoSnapshot);
        const restore = (snap) => fetch('/api/checkpoint/restore', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agentId: (agent && agent.id) || 'agent', snapshotId: snap }) }).then(r => r.ok).catch(() => false);
        // TRANSPARENCY LAW — the digest must be able to SHOW the work, not just count it. "show me" prints every
        // fresh draft's full body (and the real path of anything written) straight into the feed from the draft
        // log — the Commander never has to take "1 draft on your desk" on faith.
        const reveal = () => {
          if (typeof Chat === 'undefined' || typeof Chat.localLine !== 'function') return;
          for (const d of (info.drafts || [])) {
            if (!d || !d.title) continue;
            const wrotePath = d.wrote && d.wrote.path;
            Chat.localLine((wrotePath ? '✎ ' : '▤ ') + String(d.title).trim() + (wrotePath ? '  ·  ' + wrotePath : ''));
            if (d.body) Chat.localLine(String(d.body));
            else Chat.localLine(wrotePath ? '(the full text is in the file above)' : '(this draft has no saved body — it may predate the draft log)');
          }
        };
        const showBeat = () => {
          if (typeof Chat === 'undefined' || !Chat.nudge) return;
          const opts = [{ label: 'show me', value: 'show' }, { label: 'got it', value: 'ok', skip: true }];
          if (canUndo) opts.push({ label: 'undo the writes', value: 'undo' });
          Chat.nudge(
            '✦ welcome back — while you were away (' + mins + 'm): ' + headline + lines + (canUndo ? '\n(undo rolls your workspace back to before i wrote them)' : ''),
            opts,
            item => {
              if (!item) return;
              if (item.value === 'show') return reveal();
              if (item.value !== 'undo' || !canUndo) return;
              restore(sum.undoSnapshot).then(ok => {
                if (typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify(ok ? 'rolled back the files i wrote while you were away' : 'could not roll back — the snapshot is gone', ok ? 'gold' : 'warn');
                if (ok && typeof World !== 'undefined' && World.say) World.say('✦ rolled back my away-writes');
              });
            });
        };
        // ONE SURFACE PER MOMENT (beat-fat trim 2026-07-03): the welcome-back nudge (showBeat) IS the digest —
        // richer than a toast (show me / undo) and it fires at the same instant the toast used to, saying the
        // SAME sentence. The toast is now only the FALLBACK when the nudge can't render (no Chat), so the
        // Commander's first interaction back is greeted once, not twice.
        if ((typeof Chat === 'undefined' || !Chat.nudge) && typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify('while you were away (' + mins + 'm): ' + headline, 'gold', 'cronDigest', { go: { term: 'deliverables', section: 'review' } });   // P1-8 category: autonomous digest
        // DEFERRED a beat: this fires from the capture phase of the Commander's first pointerdown/keydown back.
        // Posting the nudge synchronously would clearNudge()/clearChoices() an in-flight answer on a live beat
        // (e.g. the per-draft "show me" chip) mid-press — the very tap that woke the digest would be eaten.
        setTimeout(showBeat, 400);
      },
      // RETURN RE-PRESENT (2026-07-14): the digest above composes from the LOCAL draft log, which the
      // server-owned night-shift act path never writes — so a build that landed while away was announced
      // to an empty room and never re-offered ("I sat here for hours and it never told me what it did").
      // On a genuine return, re-offer the oldest still-UNDECIDED workshop deliverable as the return card
      // (Chat.workshopReturn defers behind the digest nudge/live beats, so the one-beat law holds).
      onReturn: () => { try { if (typeof WorkshopStore !== 'undefined' && WorkshopStore.presentOnReturn) WorkshopStore.presentOnReturn(); } catch (_) {} }
    });
    if (typeof Voice !== 'undefined') Voice.init({ name: agent.name, personaId: agent.personaId, resumeCue: !opts.awaitingPurpose });   // mic + this agent's per-persona voice; offer hands-free resume except during the awakening
    if (typeof ModelDock !== 'undefined') ModelDock.init({ apply: applyQuickModel, choice: () => (agent && (agent.effortChoice || (agent.reasoningEffort !== 'none' && agent.reasoningEffort))) || '', identity: () => (agent && agent.id) || '', agentName: () => (agent && agent.name) || '' });
    // ONE BOOT COMPOSE (issue #105): crew members rehydrate before the dossier and the understanding read exist, and only the
    // focused agent was recomposed after them. Each relaunch therefore pushed a worker's prompt with no dossier and the fork
    // block its confidence had not earned. Recomposing the whole crew once they are all up means same inputs, same prompts.
    recomposeAllPrompts();
    syncChannels();   // if a Telegram bot auto-started from saved config, refresh it to THIS agent's live identity
    pushRoster();     // Stage 2: seed the sidecar with the live crew so the lead can delegate (no-op for a solo station)
    renderRail();
    el('ws-new').onclick = newWorkstream;
    wireRailSearch();
    // NS-5c SESSIONS ↔ PROJECTS toggle + ADD-a-project wiring
    { const ts = el('ws-tab-sessions'); if (ts) ts.onclick = () => setRailView('sessions'); }
    { const tp = el('ws-tab-projects'); if (tp) tp.onclick = () => setRailView('projects'); }
    // the projects head action is contextual (see updateProjHeadAction): overview = bless a folder,
    // entered project = start a session anchored to it.
    { const ap = el('ws-addproject'); if (ap) ap.onclick = () => { beginAddProject(); }; }
    if (opts.awaitingPurpose && typeof Onboarding !== 'undefined') {
      // A rail click during the interview can change focus. Keep every answer with the Overseer.
      const met = lead;
      Onboarding.start({
        name: met.name, agy: met.provider === 'antigravity',
        role: met.role || 'orchestrator', docs: agentDocs(met), save: persist, wake: !!opts.wake,
        persona: (typeof Personas !== 'undefined') ? Personas.get(met.personaId) : null,
        specialty: opts.specialty || null,                   // (reserved) a pre-specced wake skips re-asking the mission; the orchestrator authors it live
        commit: patch => applyAgentConfig(patch, met.id),    // each answer folds a real doc into the met agent's prompt + persists
        /* CHOOSE YOUR STATION (2026-09-28): the awakening's last question builds a work preset over the UNTOUCHED
           starter room, through the same StationTemplates.build + replaceLayout path Build mode's Presets use
           (true = setup: on an untouched floor UNDO starts after it; the lead keeps its desk). fresh() = still the one-room starter no preset has built. */
        stations: (typeof StationTemplates !== 'undefined' && typeof WorldModel !== 'undefined' && typeof PropSprites !== 'undefined') ? {
          catalog: () => StationTemplates.catalog,
          recommend: text => (StationTemplates.recommend ? StationTemplates.recommend(text) : null),
          fresh: () => { const d = station && station.doc(); return !!d && !(d.meta && d.meta.templateId) && station.rooms().filter(r => r.kind !== 'corridor').length === 1; },
          apply: id => {
            try { return station.replaceLayout(StationTemplates.build(id, WorldModel, PropSprites, station.doc()._nid + 100), true); }
            catch (e) { return { ok: false, msg: e && e.message }; }
          }
        } : null,
        getSystem: () => met.systemPrompt || '',             // Interview 2.0: the generated beats (wakemind.js) reason on the met agent's LIVE prompt (persona + dossier already folded in)
        done: () => { met.onboarded = true; persist(); if (typeof KeyCTA !== 'undefined' && KeyCTA.arm) KeyCTA.arm(); },   // the awakening landed — mark onboarded so a later refresh resumes into the game, not back into the ceremony; arm the keyless-brain CTA (shows only if no key is truly stored)
        notify: (typeof StationUI !== 'undefined') ? StationUI.notify : null,
        // FIRST COMMAND — once the awakening lands, the agent itself teaches the Commander the one real loop (tutorial.js)
        taught: () => { if (typeof Tutorial !== 'undefined' && Tutorial.firstCommand) Tutorial.firstCommand({ name: met.name }); }
      });
    }
    // A returning (already-onboarded) hero skips the awakening, so its `done` callback never re-fires — arm the
    // keyless-brain CTA here so a station saved without a key still surfaces the honest "add a key" banner on boot.
    // (It's a pure state projection: it stays hidden when a key IS stored.) The awakening path arms it in `done`.
    if (!opts.awaitingPurpose && typeof KeyCTA !== 'undefined' && KeyCTA.arm) KeyCTA.arm();
    // V3 S5: a keyless wake banked an interview IOU — the first session that boots with a LIVE brain offers
    // to pay it (one gentle nudge; declining hands the gap to hunt mode). Delayed so COMMS settles first.
    if (!opts.awaitingPurpose && typeof Onboarding !== 'undefined' && Onboarding.offerDeferred) {
      // the deferred interview is the lead's, whoever is on the line by the time it is offered or answered (support 11-21)
      setTimeout(() => { try { const lead = agents.get('agent') || agent; Onboarding.offerDeferred({
        name: lead ? lead.name : 'AGENT',
        docs: lead ? agentDocs(lead) : null, save: persist,
        commit: patch => applyAgentConfig(patch, lead && lead.id),
        getSystem: () => lead ? lead.systemPrompt : '',
        persona: (typeof Personas !== 'undefined' && lead) ? Personas.get(lead.personaId) : null,
        notify: (typeof StationUI !== 'undefined') ? StationUI.notify : null
      }); } catch (_) {} }, 4000);
    }
    // P3: arm the first-steps briefing's bus ticks; re-offer the checklist to a returning user mid-progress
    if (typeof Tutorial !== 'undefined' && Tutorial.onEnterGame) Tutorial.onEnterGame();
    // G1c: the deferred BUILD-dock glow — a soft standing hint on the BUILD dock while a station quest is open
    // (the fix is one click away). Stands down while the tutorial is coaching (tutorial wins). Started here so
    // it only ever runs on the floor; disconnect() stops it.
    if (typeof DockGlow !== 'undefined' && DockGlow.start) DockGlow.start();
  }

  // (the single-question purpose interview was replaced by the AWAKENING — Onboarding authors purpose.md
  //  and the other config docs through applyAgentConfig; see onboarding.js + enterGame.)

  /* ---------- workstreams rail (left) ---------- */
  // A rail row is ONE LINE — exactly as compact as before — but now carries LIVE STATE: the dot pulses while a run
  // is in flight on that stream (gold when it's paused awaiting your approval), and a right-aligned time token
  // reads the live elapsed while busy or a relative "last worked" stamp when idle. The busy signal is read
  // straight from Channels (channels.js) — the same per-workstream run-state the COMMS header trusts — so it's
  // honest by construction and needs no new backend wiring: the rail already re-renders at run start + finish, and
  // a 1s ticker keeps the seconds moving. The full status word ("working…"/"awaiting your approval…") lives in the
  // row's hover tooltip so the one-line layout never has to spell it out.
  let railTicker = 0;
  let railShowArchived = false;   // when true the rail also lists archived (put-away) sessions, dimmed
  let railFocusId = null;         // roving-tabindex cursor: one rail stop regardless of session count
  let railLineObserver = null;    // re-fits each group row's names line when its room changes (fitRailAgentLines)
  let railAttentionKey = '';
  // View-only filter includes delegated work and shared conversations.
  let railAgentFilter = null;
  function railHasAgent(w, id) {
    return Workstreams.hasAgent(w, id, typeof GroupChat !== 'undefined' ? GroupChat.membersOf : null);
  }
  function setRailAgentFilter(id,keepChat=false) {
    id = id && agents.has(String(id)) ? String(id) : null;
    if (id && id === railAgentFilter) id = null;   // the same crew row again = back to every session
    railAgentFilter = id;
    if (!keepChat && id === 'agent' && typeof RoomScope !== 'undefined' && RoomScope.activeRoomId()) openWorkstream(Workstreams.generalId());
    if (id && railView !== 'sessions') setRailView('sessions', { keepAgentFilter: true });
    renderSessionSearch();   // a typed search draws again with the rail; it always covers every agent
    renderRail();
    if (typeof StationUI !== 'undefined' && StationUI.refreshCrew) StationUI.refreshCrew();
    return railAgentFilter;
  }
  // the chip under the rail head names whose sessions are showing; clicking it shows every session again
  function syncRailAgentChip(count) {
    let chip = el('ws-agent-filter');
    if (!chip) {
      const anchor = el('ws-needs'); if (!anchor) return;
      chip = document.createElement('button');
      chip.id = 'ws-agent-filter'; chip.type = 'button'; chip.className = 'ws-agent-filter';
      chip.onclick = () => { SFX.click(); setRailAgentFilter(null); };
      anchor.parentNode.insertBefore(chip, anchor);
    }
    const a = railAgentFilter && agents.get(railAgentFilter);
    const hide = !a || railView !== 'sessions';
    if (chip.hidden !== hide) chip.hidden = hide;
    if (!a) return;
    const name = a.name || a.id, key = railAgentFilter + '|' + name + '|' + count;
    if (chip.dataset.key === key) return;
    chip.dataset.key = key;
    const thumb = typeof AgentPortraits !== 'undefined' && AgentPortraits.thumbHTML ? AgentPortraits.thumbHTML(a, 18, 22, 'waf-thumb') : '';
    chip.innerHTML = thumb + '<span class="waf-name" style="color:' + U.esc(a.color || '') + '">' + U.esc(name) + '</span>'
      + '<span class="waf-count">' + count + '</span><span class="waf-clear" aria-hidden="true">✕</span>';
    chip.setAttribute('aria-label', 'Showing ' + name + "'s " + count + ' session' + (count === 1 ? '' : 's') + '. Show all sessions');
    chip.setAttribute('data-tip', 'Showing only ' + name + "'s sessions — click to show all");
  }
  // Pending consent belongs to a session. Multiple sessions on one agent remain distinct;
  // deleted/orphaned channels cannot contribute a count with nowhere to open.
  function railPendingIds() {
    const ids = typeof Channels === 'undefined' ? [] : Channels.pendingIds().filter(id => Workstreams.get(id));
    // a GROUP waiting on the Commander (a question, an approval that expires in 5 minutes) — read off the backend's
    // group list (group-chat.js watch), since group runs never pass through Channels
    if (typeof GroupChat !== 'undefined' && GroupChat.attentionIds) for (const id of GroupChat.attentionIds()) if (Workstreams.get(id) && !ids.includes(id)) ids.push(id);
    return new Set(ids);
  }
  /* where an agent is WAITING on the Commander (an approval or a question) — the crew card's "needs your OK" opens
     it in one click instead of narrowing the rail and leaving you to find it (2026-10-09). The pending prompt names
     its agent (a delegated worker's ask can surface in the conversation that dispatched it); else the session's own
     agent/members. null = nothing waiting for that agent. */
  function waitingSessionOf(agentId) {
    if (!agentId || typeof Workstreams === 'undefined') return null;
    for (const id of railPendingIds()) {
      const w = Workstreams.get(id); if (!w) continue;
      const asks = typeof Channels === 'undefined' ? [] : (Channels.pendingAllOf ? Channels.pendingAllOf(id) : [Channels.pendingOf ? Channels.pendingOf(id) : null]).filter(Boolean);
      // Participation finds past work, but an attention shortcut must name the agent who is asking now.
      if (asks.some(p => (p.workerAgentId || p.agentId || w.agentId) === agentId)) return id;
      if (!asks.length && w.conversationMode === 'group' && railHasAgent(w, agentId)) return id;
    }
    return null;
  }
  // NEEDS YOU (needsyou.js, 2026-10-11) replaced the "Waiting for you" filter: one pinned list of every ask and failure
  // on the station, each with its own action. It lives in the SESSIONS view only.
  /* station.show 'needs-you' (org P01): put the SESSIONS view (where NEEDS YOU lives) in front and bring the list into view.
     open = the rail is on screen (BUILD MODE or a hidden crew rail is not); waiting = how many rows it holds right now. */
  function showNeedsYou() {
    if (railView !== 'sessions') setRailView('sessions');
    if (typeof NeedsYou !== 'undefined' && NeedsYou.render) NeedsYou.render();
    if (typeof CrewRail !== 'undefined') CrewRail.attention();
    const left = el('left'), host = el('ws-needs');
    const railShown = !!(left && left.getClientRects && left.getClientRects().length);
    const waiting = typeof NeedsYou !== 'undefined' && NeedsYou.items ? NeedsYou.items().length : 0;
    if (railShown && host && !host.hidden && host.scrollIntoView) host.scrollIntoView({ block: 'nearest' });
    return { open: railShown, key: 'needs-you', waiting };
  }
  function syncRailAttention(pending) {
    railAttentionKey = [...pending].sort().join('\n');
    const host = el('ws-needs'); if (!host) return;
    if (railView !== 'sessions') { host.hidden = true; return; }
    if (typeof NeedsYou !== 'undefined' && NeedsYou.render) NeedsYou.render();
  }
  let railKind = 'all';
  const railExpanded = new Set();
  try {
    const saved = JSON.parse(localStorage.getItem('skynet.session-view') || '{}');
    // the ALL / AUTOMATED switch was removed (Andrew 10-01): the rail always shows every session; a saved
    // 'automated' view is ignored so nobody is left on a filter they can no longer change
    if (Array.isArray(saved.expanded)) saved.expanded.slice(0, 200).forEach(k => { if (typeof k === 'string') railExpanded.add(k); });
  } catch (_) {}
  function saveRailView() {
    try { localStorage.setItem('skynet.session-view', JSON.stringify({ kind: railKind, expanded: [...railExpanded].slice(-200) })); } catch (_) {}
  }
  function railFmtElapsed(ms) {
    const s = Math.floor((ms < 0 ? 0 : ms) / 1000);
    if (s < 60) return s + 's';
    const m = Math.floor(s / 60), r = s % 60;
    return m + ':' + (r < 10 ? '0' : '') + r;   // 4s · 42s · 1:05
  }
  function railRelTime(ms) {                     // compact right-edge stamp: now · 2m · 1h · 3d
    if (!ms) return '';
    const d = Date.now() - ms;
    if (d < 60000) return 'now';                 // under a minute reads "now" (never "0m")
    const m = Math.floor(d / 60000);
    if (m < 60) return m + 'm';
    const h = Math.floor(m / 60);
    if (h < 24) return h + 'h';
    return Math.floor(h / 24) + 'd';
  }
  // The session lamp reads only recorded activity and the session's own live channel.
  // Approval/reply outrank working, then failure, unread and read. Connection latency is
  // distinct from confirmed work, and elapsed excludes the Commander's approval pauses.
  function railRowState(w) {
    const pending = typeof Channels !== 'undefined' && Channels.pendingOf(w.id);
    if (pending) {
      const question = pending.tool === 'brief.ask';
      return { dot: question ? 'ws-dot needsyou reply' : 'ws-dot needsyou approval', meta: question ? 'Reply needed' : 'Approval needed', busy: Channels.isBusy(w.id), attn: true, status: question ? 'waiting for your answer' : 'awaiting your approval' };
    }
    // a GROUP's runs live in the group coordinator, not Channels: its row reads the backend group state instead
    const gs = w.conversationMode === 'group' && typeof GroupChat !== 'undefined' && GroupChat.stateOf ? GroupChat.stateOf(w.id) : null;
    if (gs && (gs.approvals || gs.questions)) {
      const ask = !gs.approvals;
      return { dot: ask ? 'ws-dot needsyou reply' : 'ws-dot needsyou approval', meta: ask ? 'Reply needed' : 'Approval needed', busy: !!gs.busy, attn: true, status: ask ? 'waiting for your answer' : 'awaiting your approval' };
    }
    if (gs && gs.busy) return { dot: 'ws-dot working', meta: 'Working', busy: true, attn: false, status: 'agents are working in this group' };
    if (typeof Channels !== 'undefined' && Channels.isBusy(w.id)) {
      if (!Channels.runIdOf(w.id)) {
        return { dot: 'ws-dot connecting', meta: 'Connecting', busy: true, attn: false, status: 'connecting to the model' };
      }
      const status = Channels.statusOf(w.id);
      const started = Channels.startedAtOf(w.id);
      return { dot: 'ws-dot working', meta: started ? railFmtElapsed(Channels.elapsedOf(w.id, Date.now())) : '…', busy: true, attn: false, status };
    }
    // its delegated crew still at work (a background worker outlives the reply that started it). Workers' own threads
    // are not in SESSIONS, so the asking conversation's lamp carries it — from the durable ledger, never a guess.
    const ov = typeof Overseer !== 'undefined' && Overseer.snapshot ? Overseer.snapshot() : null;
    const crew = ((ov && ov.workers) || []).filter(x => x && x.status === 'running' && x.parentStreamId === w.id).length;
    // …a ledger the station has stopped answering for cannot vouch that they still run: say unknown, never "working"
    if (crew && Overseer.fresh && !Overseer.fresh()) return { dot: 'ws-dot', meta: 'crew · unknown', busy: false, attn: false, status: 'station unreachable — crew state unknown' };
    if (crew) return { dot: 'ws-dot working', meta: crew + ' working', busy: true, attn: false, status: crew + ' of the crew working on what you delegated' };
    // A settled failure uses the crossed lamp until its schedule ran well since; only a live approval/question earns the action row.
    if (w.lastRunOk === false && !(typeof AutoSessions !== 'undefined' && AutoSessions.overtaken && AutoSessions.overtaken(w))) return { dot: 'ws-dot failed', meta: railRelTime(w.lastActiveAt), busy: false, attn: false, status: 'last run failed — open to inspect' };
    // a DELIVERY session ('workshop-<runId>' — idle-built work) that hasn't been reviewed is a decision the
    // Commander owes: its lamp is unseen like any new reply, and its hover/label says what is waiting. The row
    // itself keeps the time — a "⚒ REVIEW" tag there read as clutter (Andrew 10-27).
    if (String(w.id).indexOf('workshop-') === 0 && Workstreams.unread(w)) {
      return { dot: 'ws-dot unseen', meta: railRelTime(w.lastActiveAt), busy: false, attn: false, status: 'a build is waiting for your review' };
    }
    // UNSEEN vs SEEN is the whole idle axis now. `unread` is two real stored timestamps
    // (lastActiveAt > lastReadAt) and is never true for the stream you have open, so the dot goes
    // faded the instant you actually look at it — which is what makes a glance down the rail mean
    // something. The build branch above keeps its own status wording: a BUILD waiting is a different
    // errand from a reply waiting, even though both are "unseen".
    if (Workstreams.unread(w)) return { dot: 'ws-dot unseen', meta: railRelTime(w.lastActiveAt), busy: false, attn: false, status: 'unread activity' };
    return { dot: 'ws-dot seen', meta: railRelTime(w.lastActiveAt), busy: false, attn: false, status: 'read' };
  }
  /* ---------- INBOX row extras (SESSION ROWS = inbox) + shared group identity ----------
     Both spans are rendered ALWAYS; CSS keeps group identity visible in every row layout, so switching is a pure repaint —
     no re-render, no lost rail focus/scroll, and updateRailLive keeps working untouched.
     Every value is a read of state that already exists; nothing here is derived or guessed. */
  function railAgentName(w) {
    // a group row names everyone in it (lead first), since the per-agent view lists it under each of them
    const members = w.conversationMode === 'group' && typeof GroupChat !== 'undefined' && GroupChat.membersOf ? GroupChat.membersOf(w.id) : null;
    if (members && members.length > 1) {
      const ids = [w.agentId].concat(members.filter(id => id !== w.agentId)).filter(id => members.includes(id));
      return ids.map(id => { const m = agents.get(id); return (m && m.name) || id; }).join(' + ');
    }
    const a = agents.get(w.agentId);                      // the live registry, same one the world reads
    return (a && a.name) ? a.name : (w.agentId || 'AGENT');
  }
  // a group row: its lead, then the first other member in the CREW order (Andrew 11-27), and a count of the rest in its own span ("ULTRON, CYPHER +3": the +N never ellipsizes)
  function railAgentLine(w) {
    const members = w.conversationMode === 'group' && typeof GroupChat !== 'undefined' && GroupChat.membersOf ? GroupChat.membersOf(w.id) : null;
    if (!members || members.length < 2) return U.esc(railAgentName(w));
    const crewAt = [...agents.keys()], ids = [w.agentId].concat(members.filter(id => id !== w.agentId).sort((x, y) => (crewAt.indexOf(x) + 1 || 1e9) - (crewAt.indexOf(y) + 1 || 1e9))).filter(id => members.includes(id));   // inline: tests lift this alone
    const names = ids.slice(0, 2).map(id => { const m = agents.get(id); return (m && m.name) || id; }).join(', ');
    const more = ids.length - 2;
    return '<span class="ws-agent-names">' + U.esc(names) + '</span>' + (more > 0 ? '<span class="ws-agent-more">+' + more + '</span>' : '');
  }
  /* A GROUP SHOWS ITS CREW (Andrew 10-27: the names alone, "ULTRON, CYPHER", read as a line of text, not a group). The
     first three members' own skin thumbs, lead first — the same portraits their CREW cards show — ahead of the names
     line; the names and the +N stay as they are. '' for a one-on-one row or an unknown membership. */
  function railAgentFaces(w) {
    const members = w.conversationMode === 'group' && typeof GroupChat !== 'undefined' && GroupChat.membersOf ? GroupChat.membersOf(w.id) : null;
    if (!members || members.length < 2 || typeof AgentPortraits === 'undefined' || !AgentPortraits.thumbHTML) return '';
    const crewAt = [...agents.keys()], ids = [w.agentId].concat(members.filter(id => id !== w.agentId).sort((x, y) => (crewAt.indexOf(x) + 1 || 1e9) - (crewAt.indexOf(y) + 1 || 1e9))).filter(id => members.includes(id)).slice(0, 3);   // the names line's order (railAgentLine)
    return '<span class="ws-faces" aria-hidden="true">' + ids.map(id => AgentPortraits.thumbHTML(agents.get(id) || null, 20, 24, 'ws-face')).join('') + '</span>';
  }
  /* WHOLE NAMES (walk 10-14 #6): the row gives the names line its whole first line (app.css / pipglass.css), and this
     picks the reading that fits it — "ULTRON, CYPHER +3", else "ULTRON +4" — so a name is never cut mid-word
     ("ULTRON, CYP… +3", "ULTR… +3"). The full reading rides data-full, so a wider rail or the COMPACT/INBOX switch
     brings the second name back. A line that is not laid out is left alone (a zero measure is not "too narrow").
     A names line that WRAPS at a space (the glass INBOX headline, pipglass.css — rc walk 10-14) already shows every
     name whole on its own lines: it keeps the full reading and never folds. */
  function fitRailAgentLine(line) {
    const names = line && line.querySelector ? line.querySelector('.ws-agent-names') : null;
    if (!names || !line.getClientRects().length) return;
    if (names.dataset.full == null) {
      const more0 = line.querySelector('.ws-agent-more');
      names.dataset.full = names.textContent;
      names.dataset.more = String(more0 ? (parseInt(more0.textContent.replace('+', ''), 10) || 0) : 0);
    }
    const full = names.dataset.full, extra = +names.dataset.more || 0, parts = full.split(', ');
    const show = (text, n) => {
      if (names.textContent !== text) names.textContent = text;
      let more = line.querySelector('.ws-agent-more');
      if (n > 0) {
        if (!more) { more = document.createElement('span'); more.className = 'ws-agent-more'; line.appendChild(more); }
        if (more.textContent !== '+' + n) more.textContent = '+' + n;
      } else if (more) more.remove();
    };
    const nowrap = typeof getComputedStyle !== 'function' || getComputedStyle(names).whiteSpace === 'nowrap';
    show(full, extra); if (!nowrap) return;
    if (parts.length > 1 && names.scrollWidth > names.clientWidth + 1) show(parts[0], extra + parts.length - 1);
  }
  function fitRailAgentLines() {
    const lines = document.querySelectorAll('#workstreams .ws-agent-group');
    lines.forEach(fitRailAgentLine);
    // the rail's width and the row layout (COMPACT/INBOX) change the room without a re-render: re-fit on resize
    if (typeof ResizeObserver === 'undefined') return;
    if (!railLineObserver) railLineObserver = new ResizeObserver(entries => { for (const e of entries) fitRailAgentLine(e.target); });
    railLineObserver.disconnect();
    lines.forEach(l => railLineObserver.observe(l));
  }
  // the INBOX row names its agent in that agent's own colour, exactly as its CREW card does (a group row: the lead's)
  function railAgentColorAttr(w) {
    const a = agents.get(w.agentId);
    return a && a.color ? ' style="color:' + U.esc(a.color) + '"' : '';
  }
  // Compact excerpt of the latest visible turn; never an invented completion claim.
  // Share search/export filtering so hidden tool/system chatter stays hidden.
  // The rail's 1s heartbeat asks this twice per row (the receipt line and the hover tip): read the newest message
  // from the end of the history and re-excerpt only when that message's text changed (a 26-agent station spent
  // ~18ms of every second copying whole histories and re-running these regexes over the same text).
  const railExcerpts = new WeakMap();
  function railReceipt(w) {
    const latest = Workstreams.latestVisibleMessage ? Workstreams.latestVisibleMessage(w)
      : (Workstreams.visibleMessages ? Workstreams.visibleMessages(w) : []).slice().reverse().find(m => m.content.trim());
    if (!latest) return Workstreams.needsHydration && Workstreams.needsHydration(w) ? '' : 'No messages yet';   // rows named by a saved history, not read back yet: no line beats a false one
    const memo = railExcerpts.get(latest);
    if (memo && memo.content === latest.content && memo.role === latest.role) return memo.out;
    const out = railExcerpt(latest);
    railExcerpts.set(latest, { content: latest.content, role: latest.role, out });
    return out;
  }
  function railExcerpt(latest, whole) {   // whole = how a card of the wide crew panel tells all of it (contextstrip.js); the names have one sentence
    // a goal-loop step is the station's line, never "You:" + the internal continuation prompt (org P29-sys wiring)
    const step = (typeof GoalLoop !== 'undefined' && GoalLoop.stepOfTurn) ? GoalLoop.stepOfTurn(latest) : null;
    if (step != null) {
      const g = step.replace(/\s+/g, ' ').trim();
      return '↻ Goal step: ' + (g.length > 147 ? g.slice(0, 146).trimEnd() + '…' : g);
    }
    const words = typeof ContextStrip !== 'undefined' && ContextStrip.words ? ContextStrip.words(latest) : latest.content.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
    const text = whole ? whole(words) : words
      .replace(/(^|\n)\s{0,3}(?:#{1,6}\s+|[-*+]\s+|>\s*)/g, ' ')
      .replace(/[*_\x60]/g, '')
      .replace(/\s+/g, ' ').trim();
    const sentence = text.match(/^.*?[.!?](?:\s|$)/);
    const excerpt = sentence && !whole ? sentence[0].trim() : text, cap = whole ? 320 : 160;
    const short = excerpt.length > cap ? excerpt.slice(0, cap - 3).trimEnd() + '…' : excerpt;
    return (latest.role === 'user' ? 'You: ' : '') + short;
  }
  function railModelFull(w) { return (w.lastModel || '').trim(); }
  function railRowLabel(w, st, project = false) {
    const title = Workstreams.titleOf(w), name = railAgentName(w);
    return title + (w.conversationMode === 'group' ? ' group chat' : ' session') + (name === title ? '' : ', ' + name) + (st.status ? ', ' + st.status : '')
      + (Workstreams.unread(w) && !st.dot.includes('unseen') ? ', unread activity' : '')
      + (project ? '; Enter to open' : '; Enter to open; Shift+F10 for actions');
  }
  function railRowTip(w, st, project = false) {
    const full = railModelFull(w);
    if (!project && typeof CrewRail !== 'undefined' && CrewRail.nested()) return Workstreams.titleOf(w);
    const latest = !project && typeof railReceipt === 'function' ? railReceipt(w) : '';
    return Workstreams.titleOf(w) + (latest ? ' — ' + latest : '') + (w.archived ? ' · archived' : '') + (st.status ? ' · ' + st.status : '')
      + (Workstreams.unread(w) && !st.dot.includes('unseen') ? ' · unread activity' : '')
      + (w.kind === 'task' ? ' · board: ' + w.lane : '')
      + (full ? ' · last run on ' + full : '')
      + (project ? ' — open this session' : ' — Shift+F10 or right-click for actions');
  }
  /* a routine's rows on the rail, head first: its NEWEST run carries the runs key, the rest list under it as older.
     Workstreams.list sorts pinned rows first, so a pinned OLDER run arrived first, took the head and the key, and the
     newest run was drawn set in under it as "older" (delta review 10-15). Equal times keep the order they came in. */
  function railRunRows(visible) {
    const head = visible.reduce((a, b) => (+b.lastActiveAt || 0) > (+a.lastActiveAt || 0) ? b : a);
    return [head].concat(visible.filter(w => w !== head));
  }
  function rowClass(w, st, activeId) {
    return 'ws-row' + (w.id === activeId ? ' sel' : '') + (st.busy ? ' busy' : '') + (st.attn ? ' attn' : '')
      + (w.pinned ? ' pinned' : '') + (w.archived ? ' archived' : '')
      + (Workstreams.unread(w) ? ' unread' : '');   // real unseen activity (lastActiveAt > lastReadAt, never the open stream)
  }
  // Only use a displayed disambiguation while its base still matches the live title.
  let railShownNames = new Map();
  function sessionDisplayName(w) {
    if (!w || typeof Workstreams === 'undefined') return '';
    const base = Workstreams.titleOf(w), hit = railShownNames.get(w.id);
    return hit && hit.base === base ? hit.shown : base;
  }
  function renderRail() {
    const ul = el('workstreams');
    if (!ul || typeof Workstreams === 'undefined' || document.querySelector('.ws-rename:not([readonly])')) return;   // a chat's name is being typed: the list is drawn when that is done (finish, below)
    const activeId = Workstreams.activeId();
    const oldFocus = document.activeElement && document.activeElement.closest ? document.activeElement.closest('.ws-row[data-id]') : null;
    const restoreFocus = !!(oldFocus && ul.contains(oldFocus));
    if (oldFocus && oldFocus.dataset.id) railFocusId = oldFocus.dataset.id;
    const pending = railPendingIds();
    syncRailAttention(pending); if (typeof RoomScope !== 'undefined' && RoomScope.sync) RoomScope.sync();
    if (railAgentFilter && !agents.has(railAgentFilter)) railAgentFilter = null;   // that agent left the station
    const allRows = Workstreams.list({ includeArchived: true }).filter(w =>
      (typeof RoomScope === 'undefined' || RoomScope.belongsToRoom(w)) && (!railAgentFilter || railHasAgent(w, railAgentFilter))
      && (!w.archived || railShowArchived || pending.has(w.id)));
    syncRailAgentChip(allRows.length);
    const grouped = Workstreams.railGroups(allRows, { view: railKind, activeId, expanded: [...railExpanded], urgent: allRows.filter(w => railRowState(w).busy || pending.has(w.id)).map(w => w.id) });
    const headers = new Map();
    // delegated workers' threads are never rows (Workstreams.list hides them): their work is on the asking
    // conversation's delegation card, and a running crew shows on that conversation's own lamp (railRowState reads the ledger)
    const olderRuns = new Set();   // a routine's runs listed under its newest one, while its history is open
    const rows = grouped.flatMap(item => {
      if (item.type === 'session') return [item.w];
      const runs = railRunRows(item.visible);
      headers.set(runs[0].id, item);
      runs.slice(1).forEach(w => olderRuns.add(w.id));
      return runs;
    });
    const filters = el('ws-kind-filter');
    if (filters) filters.querySelectorAll('[data-ws-kind]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.wsKind === railKind));
      button.onclick = () => { railKind = button.dataset.wsKind; saveRailView(); renderRail(); };
    });
    if (!rows.some(w => w.id === railFocusId)) railFocusId = rows.some(w => w.id === activeId) ? activeId : (rows[0] && rows[0].id);
    ul.setAttribute('role', 'listbox');
    ul.setAttribute('aria-label', 'Sessions');
    // two untitled sessions both read "New chat" and could not be told apart: a repeated untitled name carries
    // whose session it is ("New chat · MIRA"), and a number when the same agent has more than one.
    const baseTitles = rows.map(w => Workstreams.titleOf(w));
    const untitledName = (w, t) => !w.title && baseTitles.filter(x => x === t).length > 1 ? t + ' · ' + railAgentName(w) : t;
    const shownTitles = rows.map((w, i) => untitledName(w, baseTitles[i]));
    const seenTitle = new Map();
    const titles = shownTitles.map((t, i) => {
      if (rows[i].title || shownTitles.filter(x => x === t).length < 2) return t;
      const n = (seenTitle.get(t) || 0) + 1; seenTitle.set(t, n);
      return n === 1 ? t : t + ' ' + n;
    });
    // ONE name per session on every surface (org D12 x P26 x P25): the COMMS title and the busy row read the name this pass
    // printed (sessionDisplayName), so a disambiguated "New chat · NOVA" is never a bare "New chat" over the transcript
    railShownNames = new Map(rows.map((w, i) => [w.id, { base: baseTitles[i], shown: titles[i] }]));
    if (typeof Chat !== 'undefined' && Chat.paintTitle) Chat.paintTitle();   // ORG P26: a rename / auto-title / group change renames the COMMS title too
    ul.innerHTML = rows.map((w, i) => {
      const title = titles[i];   // only the General home reads "General"; an untitled other session is a "New chat"
      const st = railRowState(w);
      const group = headers.get(w.id);
      // a routine is ONE row (Andrew 10-15: a header over its own newest run said the name twice, in an older style): its
      // newest run, with the run count as its fold key; its older runs list under it, set in, while the history is open
      const open = !!group && railExpanded.has(group.key), runs = group ? group.rows.length : 0;
      const runsKey = group && runs > 1 ? '<button type="button" class="ws-runs" data-ws-group="' + U.esc(group.key) + '" aria-expanded="' + open + '" aria-label="' + U.esc((open ? 'Hide the older runs of ' : 'Show every run of ') + group.name) + '">' + runs + ' runs</button>' : '';
      const runAttr = group ? ' data-runs="head"' : olderRuns.has(w.id) ? ' data-runs="older"' : '';
      const tip = railRowTip(w, st);
      return '<li class="' + rowClass(w, st, activeId) + '" data-id="' + U.esc(w.id) + '"' + runAttr + ' tabindex="' + (w.id === railFocusId ? '0' : '-1') + '" role="option" aria-selected="' + (w.id === activeId ? 'true' : 'false') + '" aria-posinset="' + (i + 1) + '" aria-setsize="' + rows.length + '" aria-label="' + U.esc(railRowLabel(w, st)) + '" aria-keyshortcuts="Shift+F10" title="' + U.esc(tip) + '">' +
        '<span class="' + st.dot + '" aria-hidden="true"></span>' +
        (w.pinned ? '<span class="ws-pin" aria-hidden="true">' + rowMenuIcon('pin') + '</span>' : '') +
        '<span class="ws-agent' + (w.conversationMode === 'group' ? ' ws-agent-group' : '') + '" aria-hidden="true"' + railAgentColorAttr(w) + '>' + railAgentFaces(w) + (w.conversationMode === 'group' && typeof GroupChat !== 'undefined' && title === GroupChat.namesOf(w) ? '' : railAgentLine(w)) + '</span>' +   // (a group nobody named: its members are its title, one line up)
        '<span class="ws-title">' + U.esc(title) + '</span>' + runsKey +
        '<span class="ws-meta">' + U.esc(st.meta) + '</span>' +
        '<span class="ws-receipt" aria-hidden="true">' + U.esc(railReceipt(w)) + '</span>' +
        '<button class="ws-kebab" tabindex="-1" aria-label="Chat options" title="Chat options">⋯</button>' +
        '</li>';
    }).join('');
    if (!rows.length && railAgentFilter) {
      const a = agents.get(railAgentFilter), name = U.esc((a && (a.name || a.id)) || railAgentFilter);
      // an agent whose sessions are all ARCHIVED has had sessions: never "yet" above "▸ 2 archived" (QA 2026-10-02)
      let archivedHere = 0; for (const w of Workstreams.list({ includeArchived: true })) if (w.archived && railHasAgent(w, railAgentFilter)) archivedHere++;
      ul.innerHTML = '<li class="proj-empty ws-agent-empty" role="presentation"><span role="status">No '
        + (railKind === 'automated' ? 'automation ' : '') + (archivedHere ? 'open sessions with ' + name + ' — ' + archivedHere + ' archived below.' : 'sessions with ' + name + ' yet.') + '</span>'
        + '<button type="button" class="btn ws-agent-start">START ONE</button></li>';
      const start = ul.querySelector('.ws-agent-start'); if (start) start.onclick = () => newWorkstream();
    } else if (!rows.length && railKind === 'automated') {
      ul.innerHTML = '<li class="proj-empty" role="presentation"><span role="status">No automation sessions yet.</span></li>';
    }
    fitRailAgentLines();
    ul.querySelectorAll('[data-ws-group]').forEach(button => {
      button.onclick = e => {
        e.stopPropagation();   // the key sits on the routine's row: folding its runs never also opens that run
        const key = button.dataset.wsGroup;
        if (railExpanded.has(key)) railExpanded.delete(key); else railExpanded.add(key);
        saveRailView();
        renderRail();
        Array.from(ul.querySelectorAll('[data-ws-group]')).find(b => b.dataset.wsGroup === key)?.focus();
      };
    });
    ul.querySelectorAll('.ws-row').forEach(li => {
      const id = li.dataset.id;
      li.onclick = () => switchWorkstream(id);
      li.onkeydown = (e) => {
        if (e.target !== li) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); switchWorkstream(id); return; }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
          e.preventDefault();
          const items = Array.from(ul.querySelectorAll('.ws-row[data-id]:not(.cf-away)'));   // not the ones the wide panel keeps on its shelf
          const at = items.indexOf(li);
          let next = at;
          if (e.key === 'Home') next = 0;
          else if (e.key === 'End') next = items.length - 1;
          else next = Math.max(0, Math.min(items.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)));
          const target = items[next];
          if (target && target !== li) {
            for (const row of items) if (row !== target && row.tabIndex === 0) row.tabIndex = -1;   // also the row Tab came in by
            target.tabIndex = 0; railFocusId = target.dataset.id;
            if (typeof CrewRail !== 'undefined') CrewRail.reach(target);   // a folded row takes no focus: unfold first
            target.focus(); if (target.scrollIntoView) target.scrollIntoView({ block: 'nearest' });
          }
          return;
        }
        if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
          e.preventDefault();
          const r = li.getBoundingClientRect();
          openWsMenu(id, r.left, r.bottom + 2, li);
        }
      };
      // right-click OR the hover ⋯ button opens the same actions menu (rename · pin · archive · delete)
      li.oncontextmenu = (e) => { e.preventDefault(); openWsMenu(id, e.clientX, e.clientY, li); };
      const keb = li.querySelector('.ws-kebab');
      if (keb) keb.onclick = (e) => { e.preventDefault(); e.stopPropagation(); const r = keb.getBoundingClientRect(); openWsMenu(id, r.left, r.bottom + 2, keb); };
    });
    if (restoreFocus && railFocusId) {
      const target = Array.from(ul.querySelectorAll('.ws-row[data-id]')).find(li => li.dataset.id === railFocusId);
      if (target) target.focus({ preventScroll: true });
    }
    updateArchivedToggle();
    if (typeof CrewRail !== 'undefined') CrewRail.sync();
    armRailTicker();
    if (typeof StationUI !== 'undefined' && StationUI.refreshBoard) StationUI.refreshBoard();
  }
  // ONE always-on 1s heartbeat keeps the rail truthful while in-game: the busy elapsed counts up AND the idle
  // "last worked" stamps age (2m → 3m) even when nothing is running. It's cheap — every write is change-detected,
  // so a quiet rail does a handful of string compares a second and touches no DOM. It self-stops the moment the
  // rail is gone or the station screen is left (and disconnect() stops it outright); renderRail re-arms on re-entry.
  // Refreshes each row IN PLACE (no innerHTML rebuild) so a click or the scroll position is never reset; the
  // pulsing dot itself is pure CSS — this only swaps the dot CLASS, the right-edge time token, and the row classes.
  function updateRailLive() {
    const ul = el('workstreams'); const game = el('screen-game');
    if (!ul || typeof Workstreams === 'undefined' || !game || !game.classList.contains('active')) { stopRailTicker(); return; }
    const pending = railPendingIds();
    if ([...pending].sort().join('\n') !== railAttentionKey) { renderRail(); return; }
    if (railView === 'sessions' && typeof NeedsYou !== 'undefined' && NeedsYou.render) NeedsYou.render();   // ages tick, failures arrive
    if (typeof CrewRail !== 'undefined') CrewRail.sync();
    if (typeof StationUI !== 'undefined' && StationUI.badges) StationUI.badges();   // org P01: the bell adds the live NEEDS YOU count, in every rail view
    const activeId = Workstreams.activeId();
    document.querySelectorAll('#workstreams .ws-row,#projects .proj-sess-full').forEach(li => {
      if (li.querySelector('.ws-rename')) return;   // leave a row alone while its title is being edited in place
      const project = li.classList.contains('proj-sess-full');
      const w = Workstreams.get(project ? li.dataset.ws : li.dataset.id); if (!w) return;
      const st = railRowState(w);
      const dot = li.querySelector('.ws-dot'); if (dot && dot.className !== st.dot) dot.className = st.dot;
      const meta = li.querySelector('.ws-meta'); if (meta && meta.textContent !== st.meta) meta.textContent = st.meta;
      // Refresh the latest visible message without rebuilding the row or disturbing focus/scroll.
      const rec = li.querySelector('.ws-receipt');
      if (rec) { const next = railReceipt(w); if (rec.textContent !== next) rec.textContent = next; }
      const cls = rowClass(w, st, activeId) + (project ? ' proj-sess-full' : '') + ['cf-away', 'cf-has', 'cf-asks'].filter(c => li.classList.contains(c)).map(c => ' ' + c).join('') + (li.classList.contains('cf-older') ? ' cf-older' : ''); if (li.className !== cls) li.className = cls;   // CrewRail folds and shapes its rows: this beat never undoes either
      const label = railRowLabel(w, st, project); if (li.getAttribute('aria-label') !== label) li.setAttribute('aria-label', label);
      // CrewRail.sync owns the nested preview, including the open tooltip. Keep updating project and browse rows here.
      if (!project && typeof CrewRail !== 'undefined' && CrewRail.nested()) return;
      const tip = railRowTip(w, st, project), tipAttr = li.hasAttribute('title') ? 'title' : 'data-tip';
      if (li.getAttribute(tipAttr) !== tip) li.setAttribute(tipAttr, tip);
      const card = el('station-tip');
      if (card && !card.hidden && li.getAttribute('aria-describedby') === 'station-tip' && card.textContent !== tip) card.textContent = tip;
    });
  }
  // through PollGate (idle CPU piece 3, 2026-10-20): 1 s while the rail can be seen, a 30 s floor while the Commander is
  // away, one beat at once on return (the visibilitychange renderRail below also snaps every row back to truth)
  function armRailTicker() { if (!railTicker) railTicker = (typeof PollGate !== 'undefined' && PollGate.every) ? PollGate.every(updateRailLive, { ms: 1000, immediate: false }) : setInterval(updateRailLive, 1000); }
  function stopRailTicker() { if (railTicker) { if (railTicker.stop) railTicker.stop(); else clearInterval(railTicker); railTicker = 0; } }
  // A backgrounded tab FREEZES/intensively-throttles its timers, so the live clock stalls while you're away. The
  // instant the station is visible again, snap every row back to truth (and re-arm the heartbeat) so the elapsed
  // and "last worked" stamps are never caught stale — they jump straight to correct, not after the next tick.
  // Registered once for the page lifetime; the in-game guard keeps it inert on the title/connect screens.
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      const game = el('screen-game');
      if (game && game.classList.contains('active')) renderRail();
    });
  }
  /* THE COMMANDER PICKED A CONVERSATION (gh#158, review 10-27). Chat.load steps an offer over COMMS aside when ANOTHER conversation
     goes on screen; a pick that lands on the one already there (its rail row, + NEW over an untouched blank, the crew member whose
     session is open) is the same explicit act, so it asks the arbiter too (Dialogue.preempt: an offer steps aside, the quick tour
     yields, the awakening holds). Called only from the Commander's pick paths below, never from Chat.load's re-syncs. */
  function yieldCommsToPick() { try { if (typeof Dialogue !== 'undefined' && Dialogue.preempt) Dialogue.preempt('session'); } catch (_) {} }
  // switching mid-run is fine now: each workstream keeps its own run-state in Channels (channels.js) and
  // Chat.load re-renders the in-flight stream on switch — the run you left keeps streaming in the background.
  function switchWorkstream(id) {
    if (typeof StationUI !== 'undefined' && StationUI.seenSession) StationUI.seenSession(id);   // you're in it now: its notifications are read
    // a delegated worker's thread is not a conversation: opening it (a search hit, a deliverable, a desk screen) lands on
    // the conversation that asked, with that worker's work unfolded on its card
    const home = Workstreams.homeOf ? Workstreams.homeOf(id) : id;
    if (home !== id) { switchWorkstream(home); if (typeof Delegated !== 'undefined' && Delegated.reveal) Delegated.reveal(id); return; }
    if (typeof ProjectHome !== 'undefined') ProjectHome.onSession(id);
    if (id === Workstreams.activeId()) { yieldCommsToPick(); return; }   // re-picked the one on screen: the panel over it steps aside
    const ws = Workstreams.switch(id); if (!ws) return;
    // opened from elsewhere (a notification, the COMMS picker, the HUD) onto a session the narrowed rail
    // doesn't list: show every session again, so the open one is never missing from the rail
    if (railAgentFilter && !railHasAgent(ws, railAgentFilter)) { railAgentFilter = null; if (typeof StationUI !== 'undefined' && StationUI.refreshCrew) StationUI.refreshCrew(); }
    SFX.click();
    focusAgent(ws.agentId || 'agent');   // the focused agent follows the stream's binding (multi-agent COMMS)
    if (typeof World !== 'undefined' && World.lockBody && !(typeof RoomScope !== 'undefined' && RoomScope.activeRoomId()) && !(typeof CrewRail !== 'undefined' && CrewRail.opening?.())) World.lockBody(ws.agentId || 'agent');   // Commander PICKED this session → the camera follow-locks its agent (any wheel/drag releases it)
    Chat.load(ws); refreshUsage(); renderRail(); persist();
    if (typeof StationCommands !== 'undefined' && StationCommands.reconcile) StationCommands.reconcile(id);
    if (railView === 'projects') renderProjects();   // keep the entered-project selection truthful
  }
  function openWorkstream(id) { switchWorkstream(id); }
  function newWorkstream() {
    yieldCommsToPick();
    const opts = typeof RoomScope !== 'undefined' ? RoomScope.sessionOptions(railAgentFilter) : {};
    let ws = Workstreams.startSession(opts);
    const pick = opts.agentId || (railAgentFilter && agents.has(railAgentFilter) ? railAgentFilter : null), f = pick || 'agent';   // nobody picked: the lead, as the key says
    if (ws && (ws.agentId || 'agent') !== f && (ws.id === Workstreams.generalId() || !Workstreams.setAgent(ws.id, f))) {
      ws = Workstreams.create(null, { agentId: f });
    }
    if (ws && !isGroupWs(ws)) focusAgent(ws.agentId || 'agent');   // the crew card, the floor and the model picker show whose chat this is, picked or not
    if (pick && ws) { if (!opts.roomId && typeof World !== 'undefined' && World.lockBody) World.lockBody(f); }
    SFX.open(); Chat.load(ws); refreshUsage(); renderRail(); persist();
  }
  /* Rail search + per-session export — what survived the SESSION TOOLS window (retired 2026-07-17).
     Search lives directly on the sessions rail (the one capability no other surface covered); export
     moved into the row ⋯ actions menu so it always names its exact target. The pure store
     (workstreams.js) still owns the search/export/scrub invariants; this layer only renders + downloads. */
  function sessionDownload(bundle) {
    if (!bundle || !bundle.text) return Promise.resolve({ ok: false, line: 'nothing to export in this session' });
    return U.saveFile({ name: bundle.filename || 'starnet-conversation.txt', text: bundle.text, mime: bundle.mime || 'text/plain' });
  }
  // Export ONE named session from its row menu — never an implicit "the active one".
  async function exportSession(id, format) {
    const w = Workstreams.get(id), group = !!w && w.conversationMode === 'group' && typeof GroupChat !== 'undefined';
    // a session whose rows are still packed is read back before it is written out: a file of the rows the page happens to hold would be a quiet partial copy
    if (w && !group && Workstreams.needsHydration(w) && typeof Chat !== 'undefined' && Chat.hydrateHistory) await Chat.hydrateHistory(w, { windowMs: 20000 });
    // the station's DISPLAY view of the session, all of it (what it still shows after any delete); the page's copy is the fallback only
    // for a session the station never held. A group is written from its own record, which names who said what.
    let read = null;
    try { read = w && (group ? await GroupChat.exportBundle(id, format) : await Workstreams.readForExport(w, url => Harness.api.get(url))); }
    catch (_) { read = null; }
    const unread = !!w && !read && (group || Workstreams.needsHydration(w)), bundle = group ? read : w && !unread && Workstreams.exportConversation(id, format, read || undefined);
    const receipt = unread ? { ok: false, line: 'conversation history could not be restored' } : await sessionDownload(bundle); if (receipt.ok) SFX.click(); else SFX.bad();
    if (typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify(receipt.line + (receipt.ok ? ' — hidden data and secrets excluded' : ''), receipt.ok ? '' : 'warn', undefined, { transient: true });
  }
  function renderSessionSearch() {
    const input = el('ws-search'), out = el('ws-search-results'), sessions = el('workstreams'); if (!input || !out) return;
    const focused = document.activeElement?.closest?.('.ws-search-hit')?.dataset.id;
    if (out.querySelector?.('.cf-naming')) return;   // a chat's name is being typed in its result
    const q = input.value.trim(); out.innerHTML = ''; out.setAttribute('data-room', String((typeof RoomScope !== 'undefined' && RoomScope.activeRoomObj && RoomScope.activeRoomObj() || {}).name || '').toUpperCase());
    // Results replace ordinary sessions while searching.
    if (sessions) sessions.hidden = railView !== 'sessions' || !!q;
    const agentHits = typeof StationUI !== 'undefined' && StationUI.filterCrew(q);
    if (!q) return;
    const inScope = w => w && (typeof RoomScope === 'undefined' || RoomScope.belongsToRoom(w));
    const hits = Workstreams.search(q).filter(hit => inScope(Workstreams.get(hit.id)));
    for (const hit of hits) {
      const li = document.createElement('li'); li.className = 'ws-search-hit'; li.tabIndex = 0; li.dataset.id = hit.id; li.dataset.match = hit.match;
      const worker = hit.match === 'delegated' && hit.workerId ? Workstreams.get(hit.workerId) : null;
      const title = document.createElement('b'); title.textContent = hit.title + (worker ? ' · ' + (((agents.get(worker.agentId) || {}).name) || worker.agentId) + '\'s work' : '');
      const snippet = document.createElement('small'), w = Workstreams.get(hit.id); snippet.innerHTML = (hit.id === Workstreams.generalId() ? 'General' : '<span' + railAgentColorAttr(w) + '>' + railAgentLine(w) + '</span>') + ' · ' + U.esc(hit.snippet);   // whose chat it is, named as its row names it: the box searches the whole crew
      li.append(title, snippet);
      const open = () => { switchWorkstream(hit.id); if (worker && typeof Delegated !== 'undefined' && Delegated.reveal) Delegated.reveal(worker.id); input.value = ''; renderSessionSearch(); if (typeof CrewRail !== 'undefined') CrewRail.found(hit.id); };
      li.onclick = open; li.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } };
      out.appendChild(li);
      if (focused === hit.id) li.focus({ preventScroll: true });
    }
    const partial = Workstreams.searchIncomplete(inScope), cut = !partial && Workstreams.searchCut(w => inScope(w) && !hits.some(hit => hit.id === w.id));   // cut: a long chat without a hit, of which only the newest messages are here
    if (partial || cut || (!hits.length && !agentHits)) {
      const li = document.createElement('li'); li.className = 'ws-search-empty';
      li.textContent = partial ? 'Some chat history hasn’t loaded yet.' : [!hits.length && !agentHits && ((typeof RoomScope !== 'undefined' && RoomScope.noMatch?.()) || 'No agents or chats found.'), cut && 'Only the newest messages of long chats are searched.'].filter(Boolean).join(' '); out.appendChild(li);
    }
  }
  function wireRailSearch() {
    const q = el('ws-search'); if (!q || q.__wired) return;
    q.__wired = true;
    q.oninput = () => { renderSessionSearch(); };
    q.onkeydown = e => { if (e.key === 'Escape') { e.preventDefault(); q.value = ''; renderSessionSearch(); q.blur(); } };
  }
  // COMMS AGENT SELECTOR: put the Commander on the line with agent <agentId>. Selecting an agent must never
  // silently rebind an existing conversation to a different agent (that would corrupt whose transcript it is);
  // instead we switch to the agent's most-recent live workstream, or MINT a fresh one bound to that agentId
  // (the same Workstreams.create({agentId}) seam summon uses). switchWorkstream then repoints the focused agent
  // (its model/provider/effort) + Chat.load. Returns the target workstream id, or null for an unknown agent.
  // a 1:1 agent pick never lands in (or rebinds) a GROUP that agent happens to lead: a group's agentId is only its lead
  function isGroupWs(w) { return !!w && w.conversationMode === 'group'; }
  function selectAgent(agentId) {
    const id = String(agentId || '');
    const a = agents.get(id); if (!a) return null;
    yieldCommsToPick();   // an agent pick can land on the session already on screen (rebind, "already here"): still a pick
    // A BRAND-NEW empty session is a blank line the Commander just opened: picking an agent puts THAT agent
    // on THIS line instead of teleporting to the agent's latest old stream (the Commander keeps the freedom
    // to start a fresh chat with anyone). Rebinding a blank stream corrupts no transcript — the no-rebind
    // law above only protects conversations with content. General (the hero's home) and any stream with
    // history / runs / a live run keep their binding and fall through to the switch-or-mint path.
    const cur = Workstreams.active();
    if (cur && cur.id !== Workstreams.generalId() && !isGroupWs(cur) && (cur.agentId || 'agent') !== id && !(Workstreams.hasUnsent && Workstreams.hasUnsent(cur))   // words typed for the agent it is with stay with that agent
        && !(cur.history && cur.history.length) && !(Workstreams.needsHydration && Workstreams.needsHydration(cur)) && !(cur.runIds && cur.runIds.length)
        && !(typeof Channels !== 'undefined' && Channels.isBusy(cur.id))
        && Workstreams.setAgent(cur.id, id)) {
      focusAgent(id); if (typeof World !== 'undefined' && World.lockBody) World.lockBody(id);   // explicit agent pick → camera follow-lock
      if (railAgentFilter && railAgentFilter !== id) { railAgentFilter = null; if (typeof StationUI !== 'undefined' && StationUI.refreshCrew) StationUI.refreshCrew(); }   // the open line must stay on the rail
      Chat.load(cur); refreshUsage(); renderRail(); persist();
      return cur.id;
    }
    // prefer this agent's existing streams (most-recently-active first — Workstreams.list() is already sorted
    // pinned>recent); the General default stream (title==null) is only NOVA/hero's home, so a specialist that
    // has no stream yet gets a fresh one titled with its name (mirrors summon's Workstreams.create).
    const mine = Workstreams.list().filter(w => (w.agentId || 'agent') === id && !isGroupWs(w));
    let ws = mine[0] || null;
    if (!ws) ws = Workstreams.create(a.name, { agentId: id, activate: false });
    if (!ws) return null;
    if (ws.id === Workstreams.activeId()) { focusAgent(id); if (typeof World !== 'undefined' && World.lockBody) World.lockBody(id); Chat.load(ws); }   // already here: re-affirm focus/labels + camera follow-lock
    else switchWorkstream(ws.id);
    return ws.id;
  }

  /* ---------- session (workstream) row actions: rename · pin · archive · delete ----------
     Reached by right-click OR the hover ⋯ on any rail row. A floating menu drawn in the phosphor
     chrome (no native context menu / no window.prompt / no window.confirm): rename is edited IN
     PLACE in the row, delete is a two-step arm/confirm (the terminal idiom for anything destructive),
     and every mutation goes through the Workstreams store — which already guards General from being
     archived or deleted — then re-renders + persists. Archived streams are hidden by default; the
     ARCHIVED toggle in the rail head reveals them so they can be restored or deleted. */
  let wsMenuEl = null, wsMenuReturnEl = null;
  function closeWsMenu(restoreFocus) {
    if (!wsMenuEl) return;
    const returnEl = wsMenuReturnEl;
    wsMenuEl.remove(); wsMenuEl = null;
    wsMenuReturnEl = null;
    document.removeEventListener('pointerdown', onWsMenuOutside, true);
    document.removeEventListener('keydown', onWsMenuKey, true);
    window.removeEventListener('blur', closeWsMenu);
    window.removeEventListener('resize', closeWsMenu);
    const rail = el('left'); if (rail) rail.removeEventListener('scroll', closeWsMenu, true);
    if (restoreFocus === true && returnEl) { const row = returnEl(); if (row.isConnected) row.focus(); }
  }
  function onWsMenuOutside(e) { if (wsMenuEl && !wsMenuEl.contains(e.target)) closeWsMenu(); }
  function onWsMenuKey(e) { rowMenuKey(e, wsMenuEl, closeWsMenu); }
  // One keyboard for both row menus: Escape closes the menu and nothing behind it, the arrows walk through its entries,
  // and a held Enter is one press (it asked "Confirm delete" and answered itself).
  function rowMenuKey(e, menu, close) {
    if (e.repeat && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); return; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); return; }
    const all = Array.from(menu.querySelectorAll('.ws-menu-item')), at = all.indexOf(document.activeElement);
    const to = { ArrowDown: at + 1, ArrowUp: at < 1 ? all.length - 1 : at - 1, Home: 0, End: all.length - 1 }[e.key];
    if (to === undefined || !all.length) return;
    e.preventDefault(); e.stopPropagation(); all[to % all.length].focus();
  }
  /* THE ROW MENUS' ICONS (old-UI review 10-26 #2): drawn on the dock menus' 16px grid (glass-demo.js menuPaths), so each sits on
     its label's line. The ✎ ★ ⤓ ⇲ ✕ they replace were fallback-font symbols on another baseline, and both exports shared one. */
  const ROW_MENU_PATHS = {
    rename: 'M3 13l1-3 7-7 2 2-7 7zM9.5 4.5l2 2',
    pin: 'M9.5 1.8l4.7 4.7-1.9.4-3.2 3.2-.3 2.8-5.7-5.7 2.8-.3 3.2-3.2zM6 10l-4.2 4.2',
    unpin: 'M9.5 1.8l4.7 4.7-1.9.4-3.2 3.2-.3 2.8-5.7-5.7 2.8-.3 3.2-3.2zM6 10l-4.2 4.2M2 2l12 12',
    markdown: 'M3 2h7l3 3v9H3zM10 2v3h3M5 8h6M5 11h4',
    json: 'M6 2H5L4 3v3.5L3 8l1 1.5V13l1 1h1M10 2h1l1 1v3.5L13 8l-1 1.5V13l-1 1h-1',
    archive: 'M2 3h12v3H2zM3 6v8h10V6M6 9h4',
    unarchive: 'M2 3h12v3H2zM3 6v8h10V6M8 13V8.5M6 10.5l2-2 2 2',
    open: 'M2 8h8M7 5l3 3-3 3M11 2h3v12h-3',
    comms: 'M2 3h12v9H7l-3 2v-2H2zM5 6h6M5 9h4',
    delete: 'M2 4h12M6 4V2h4v2M4 4l.6 10h6.8l.6-10M6.6 7v4M9.4 7v4'
  };
  const rowMenuIcon = name => '<span class="ws-menu-glyph" aria-hidden="true"><svg viewBox="0 0 16 16" focusable="false"><path d="' + (ROW_MENU_PATHS[name] || '') + '"/></svg></span>';
  function openWsMenu(id, x, y, returnEl) {
    closeWsMenu();
    const w = Workstreams.get(id); if (!w) return;
    const isGeneral = (id === Workstreams.generalId());
    const menu = document.createElement('div');
    menu.className = 'ws-menu'; menu.setAttribute('role', 'menu');
    const item = (act, label, icon, cls) =>
      '<button class="ws-menu-item' + (cls ? ' ' + cls : '') + '" role="menuitem" data-act="' + act + '">' +
      rowMenuIcon(icon) + U.esc(label) + '</button>';
    let html = item('rename', 'Rename', 'rename') + item('pin', w.pinned ? 'Unpin' : 'Pin to top', w.pinned ? 'unpin' : 'pin')
      + item('export-md', 'Export .md', 'markdown') + item('export-json', 'Export .json', 'json');
    if (!isGeneral) {
      html += item('archive', w.archived ? 'Unarchive' : 'Archive', w.archived ? 'unarchive' : 'archive') +
        '<div class="ws-menu-sep"></div>' + item('delete', 'Delete', 'delete', 'danger');
    }
    menu.innerHTML = html;
    document.body.appendChild(menu);
    // clamp to the viewport so a row near an edge still shows the whole menu.
    // x/y/rect/innerWidth are visual px; style px on the body-child menu are zoomed (TEXT SIZE) — /z once.
    const z = U.uiZoom(), r = menu.getBoundingClientRect();
    const vw = (window.innerWidth || document.documentElement.clientWidth) / z;
    const vh = (window.innerHeight || document.documentElement.clientHeight) / z;
    menu.style.left = Math.max(6, Math.min(x / z, vw - r.width / z - 6)) + 'px';
    menu.style.top = Math.max(6, Math.min(y / z, vh - r.height / z - 6)) + 'px';
    wsMenuEl = menu;
    wsMenuReturnEl = returnEl && returnEl.focus ? () => chatRow(id, returnEl) || returnEl : null;
    menu.querySelectorAll('.ws-menu-item').forEach(btn => {
      const act = btn.dataset.act;
      if (act === 'delete') {   // destructive → arm on first click, act on a second within 4s
        btn.addEventListener('click', () => {
          if (btn.dataset.armed) { closeWsMenu(); deleteWorkstream(id); return; }
          btn.dataset.armed = '1'; btn.classList.add('armed');
          btn.innerHTML = rowMenuIcon('delete') + 'Confirm delete';
          SFX.bad();
          setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.classList.remove('armed'); btn.innerHTML = rowMenuIcon('delete') + 'Delete'; } }, 4000);
        });
      } else {
        btn.addEventListener('click', () => { closeWsMenu(true); wsMenuAction(act, id, returnEl); });
      }
    });
    document.addEventListener('pointerdown', onWsMenuOutside, true);
    document.addEventListener('keydown', onWsMenuKey, true);
    window.addEventListener('blur', closeWsMenu);
    window.addEventListener('resize', closeWsMenu);
    const rail = el('left'); if (rail) rail.addEventListener('scroll', closeWsMenu, true);
    menu.querySelector('.ws-menu-item').focus();
    SFX.click();
  }
  async function wsMenuAction(act, id, from) {
    const w = Workstreams.get(id); if (!w) return;
    if (act === 'rename') { beginRenameRow(id, from); return; }
    if (act === 'pin') { Workstreams.pin(id, !w.pinned); SFX.click(); renderRail(); persist(); return; }
    if (act === 'export-md') { exportSession(id, 'markdown'); return; }
    if (act === 'export-json') { exportSession(id, 'json'); return; }
    if (act === 'archive') {
      const wasActive = (id === Workstreams.activeId());
      const nowArchived = !w.archived, label = Workstreams.titleOf(w);
      if (nowArchived && w.conversationMode === 'group' && typeof GroupChat !== 'undefined') {
        try { await GroupChat.pause(id); } catch (e) { StationUI.notify(e.message, 'bad'); return; }
      }
      if (!Workstreams.archive(id, nowArchived)) { SFX.bad(); return; }
      SFX.close();
      if (wasActive && Workstreams.activeId() !== id) loadActiveStream();   // archiving the OPEN stream falls back to General
      if (nowArchived && railAgentFilter && !railHasAgent(w, railAgentFilter) && agents.has(w.agentId || 'agent')) railAgentFilter = w.agentId || 'agent';   // its line "1 archived" stands under its own agent
      renderRail(); persist();
      if (typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify((nowArchived ? 'archived ' : 'restored ') + '“' + label + '”', '', undefined, { transient: true });
    }
  }
  /* SESSION CONTROL for the lead's station.control: the rail's ⋯ menu without the clicks. Same store calls, the same
     group-chat pause/rename/remove first, the same busy guard on delete, then the rail repaints and the save persists.
     Each returns true only when the store accepted the change; the caller proves it durable by reading the save back. */
  async function renameSession(id, title) {
    const w = Workstreams.get(id); if (!w) return false;
    const v = String(title || '').trim().slice(0, 80);
    if (!v) return false;
    if (w.conversationMode === 'group' && typeof GroupChat !== 'undefined') await GroupChat.rename(id, v);
    if (!Workstreams.rename(id, v)) return false;
    persist();
    if (id === Workstreams.activeId() && typeof Chat !== 'undefined' && Chat.load) { const a = Workstreams.active(); if (a) Chat.load(a); }
    renderRail();
    return true;
  }
  function pinSession(id, pinned) {
    const w = Workstreams.get(id); if (!w) return false;
    if (!!w.pinned !== !!pinned) Workstreams.pin(id, !!pinned);
    renderRail(); persist();
    return true;
  }
  async function archiveSession(id, archived) {
    const w = Workstreams.get(id); if (!w || id === Workstreams.generalId()) return false;
    if (!!w.archived === !!archived) return true;
    const wasActive = (id === Workstreams.activeId());
    if (archived && w.conversationMode === 'group' && typeof GroupChat !== 'undefined') await GroupChat.pause(id);
    if (!Workstreams.archive(id, !!archived)) return false;
    if (wasActive && Workstreams.activeId() !== id) loadActiveStream();
    renderRail(); persist();
    return true;
  }
  async function removeSession(id) {
    const w = Workstreams.get(id); if (!w || id === Workstreams.generalId()) return false;
    if (w.conversationMode === 'group' && typeof GroupChat !== 'undefined') { await GroupChat.remove(id); return deleteWorkstream(id, true); }
    return deleteWorkstream(id);
  }
  function deleteWorkstream(id, groupDeleted) {
    const w = Workstreams.get(id); const label = w ? Workstreams.titleOf(w) : '';
    if (w && w.conversationMode === 'group' && !groupDeleted && typeof GroupChat !== 'undefined') {
      GroupChat.remove(id).then(() => deleteWorkstream(id, true)).catch(e => StationUI.notify(e.message, 'bad'));
      return false;
    }
    const agentId = w ? (w.agentId || 'agent') : 'agent';
    // Recheck after the destructive-confirmation click: a session may have started while its menu was open.
    if (w && typeof Channels !== 'undefined' && Channels.isBusy && Channels.isBusy(id)) {
      SFX.bad();
      if (typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify('stop this chat before deleting it', 'bad');
      return false;
    }
    const wasActive = (id === Workstreams.activeId());
    // what the page itself holds of this session, read BEFORE the delete takes the rows: the runs it held and the uploads its messages name
    let doomedRuns = [], doomedFiles = [];
    try { doomedRuns = Workstreams.runIdsOf(id); doomedFiles = Workstreams.attachmentRefs(id); } catch (e) { console.warn('[delete] could not list the derived copies of the session:', (e && e.message) || e); }
    // the Commander's Delete of a conversation: the sidecar forgets it (forget: true — qa/bugs/3e926b6a). DELETE AGENT's
    // removeByAgent and a task card's remove only hide rows.
    if (!Workstreams.del(id, { forget: true })) { SFX.bad(); return false; }
    // commit 16: the page's own derived copies go with it - the beliefs learned from its runs (the dossier block and the snapshot are pushed
    // again, complete), its run records and SEND NOW lines, and the uploads no other session names (the sidecar's purge pass is the net)
    try { if (typeof DossierStore !== 'undefined' && DossierStore.purgeRuns) DossierStore.purgeRuns(doomedRuns); } catch (e) { console.warn('[delete] dossier purge failed:', (e && e.message) || e); }
    try { if (typeof Chat !== 'undefined' && Chat.forgetSession) Chat.forgetSession(id, { runIds: doomedRuns, files: doomedFiles.filter(f => !Workstreams.attachmentInUse(f.path, f.agent)) }); } catch (e) { console.warn('[delete] session copies not dropped:', (e && e.message) || e); }
    SFX.bad();
    if (wasActive) loadActiveStream();   // deleting the OPEN stream falls back to General
    renderRail(); persist();
    // a deliverable session ('workshop-<runId>'): deleting it is the Commander's final verdict on the
    // build too — discard the still-pending deliverable server-side so it can't return next restart.
    // The Workstreams tombstone already guarantees the ROW never re-forms even if this write fails.
    if (String(id).indexOf('workshop-') === 0 && typeof WorkshopStore !== 'undefined' && WorkshopStore.discardIfPending) {
      WorkshopStore.discardIfPending(agentId, String(id).slice('workshop-'.length)).catch(() => {});
    }
    if (typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify('deleted “' + label + '”', 'warn', undefined, { transient: true });
    return true;
  }
  // re-open whatever the store now treats as active (after archive/delete bumps the open stream to General)
  function loadActiveStream() {
    const a = Workstreams.active(); if (!a) return;
    focusAgent(a.agentId || 'agent'); Chat.load(a); refreshUsage();
  }
  // the row a chat's menu was opened on, also when it was drawn again meanwhile: a search result, or a chat under its agent
  const chatRow = (id, from) => from && from.matches && from.matches('[data-session],.ws-search-hit') && ((from.isConnected && from) || document.querySelector(
    (from.matches('.ws-search-hit') ? '.ws-search-hit[data-id="' : '#cf-stack .cf-page > button.ws-row[data-session="') + ((window.CSS && CSS.escape) ? CSS.escape(id) : id) + '"]'));
  // RENAME in place: the row title becomes an input. Enter / blur commits, Esc cancels. An empty commit
  // on a normal stream is treated as cancel (so it can never collapse into a stray second "General"); the
  // real General stays title=null. rename() locks titleAuto so the one-shot auto-title can't later stomp it.
  function beginRenameRow(id, from) {
    const ul = el('workstreams'), w = Workstreams.get(id); if (!ul || !w) return;
    const sel = (window.CSS && CSS.escape) ? CSS.escape(id) : id;
    // under another agent's card the chat is one button, which cannot hold a text field: a stand-in keeps its place while the name is typed
    // (a search result is named where it stands too)
    const card = chatRow(id, from);
    const stand = card && Object.assign(document.createElement('div'), { className: card.className + ' cf-naming', innerHTML: card.innerHTML.replace(/<(\/?)button\b/g, '<$1div') });
    if (stand) stand.style.cssText = card.style.cssText;
    if (stand) card.replaceWith(stand);
    const li = stand || ul.querySelector('.ws-row[data-id="' + sel + '"]'); if (!li) return;
    const titleSpan = li.querySelector('.ws-title') || (li.matches('.ws-search-hit') && li.querySelector('b')); if (!titleSpan || li.querySelector('.ws-rename')) return;
    const input = document.createElement('input');
    input.type = 'text'; input.className = 'ws-rename'; input.maxLength = 80;
    const was = input.value = w.title || ''; input.placeholder = Workstreams.titleOf(w);
    li.classList.add('renaming');
    titleSpan.replaceWith(input);
    input.focus(); input.select();
    let done = false;
    const finish = async (save, byKey) => {   // ended with a key: the keyboard stays on the chat it named
      if (done) return; done = input.readOnly = true;   // from here on the list may be drawn again
      if (stand) stand.replaceWith(card);
      let changed = false;
      if (save) {
        const v = (input.value === was ? w.title || '' : input.value).trim();   // nothing typed: a name that arrived meanwhile stays
        if (v && w.conversationMode === 'group' && typeof GroupChat !== 'undefined') {
          try { await GroupChat.rename(id, v); } catch (e) { StationUI.notify(e.message, 'bad'); renderRail(); return; }
        }
        if (v || id === Workstreams.generalId()) changed = Workstreams.rename(id, v);   // empty on a normal stream = cancel
      }
      if (changed) {
        SFX.click(); persist();
        if (id === Workstreams.activeId() && typeof Chat !== 'undefined' && Chat.load) { const a = Workstreams.active(); if (a) Chat.load(a); }   // refresh the COMMS header title
      }
      renderRail(); if (byKey) { const at = card ? chatRow(id, card) || card : ul.querySelector('.ws-row[data-id="' + sel + '"]'); at?.focus({ preventScroll: true }); }
    };
    input.addEventListener('click', e => e.stopPropagation());   // don't switch the stream while editing its name
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); finish(true, true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false, true); }   // it ends the naming, not the window behind it
    });
    input.addEventListener('blur', () => finish(true));
    if (document.activeElement !== input) finish(false);   // its row is folded away meanwhile: a field nobody can type in must not hold the list
  }
  // the archived reveal: a QUIET footer line at the END of the sessions list (the rail head stays
  // SESSIONS/PROJECTS + NEW, nothing else). Shown only when ≥1 stream is archived; flips the rail
  // between hiding and revealing them (revealed rows are dimmed and offer Unarchive in their menu).
  // It lives inside #workstreams, so the PROJECTS view hides it for free.
  function updateArchivedToggle() {
    const ul = el('workstreams'); if (!ul) return;
    const old = ul.querySelector('.ws-arch-row'); if (old) old.remove();
    // narrowed to one agent, count only that agent's archived sessions — "1 archived" must open onto one
    let n = 0; for (const w of Workstreams.list({ includeArchived: true })) if (w.archived && (!railAgentFilter || railHasAgent(w, railAgentFilter))) n++;
    if (!n) { if (!railAgentFilter) railShowArchived = false; return; }
    const li = document.createElement('li');
    li.className = 'ws-arch-row' + (railShowArchived ? ' on' : '');
    li.textContent = railShowArchived ? 'hide archived' : n + ' archived';   // the arrow is drawn, as on "4 runs"
    li.title = railShowArchived ? 'hide archived chats' : 'show ' + n + ' archived chat' + (n === 1 ? '' : 's');
    li.tabIndex = 0; li.setAttribute('role', 'button'); li.onclick = toggleArchived; li.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleArchived(); el('workstreams').querySelector('.ws-arch-row')?.focus(); } };
    ul.appendChild(li);
  }
  function toggleArchived() { railShowArchived = !railShowArchived; SFX.click(); renderRail(); }

  /* ---------- PROJECTS rail view (NS-5c → ref-parity drill-in): SESSIONS ↔ PROJECTS toggle ----------
     The same rail, a second face — and its OWN organizational space, never a launcher that bounces you back to
     SESSIONS. Two levels, mirroring the reference harness's project scope:
       · OVERVIEW (projScope null): every blessed project root (GET /api/projects joined against the live grant),
         each with a session-count chip + compact preview sub-rows. Clicking a project ENTERS it — no session
         opens, no tab flips.
       · ENTERED (projScope = root): a breadcrumb back-row, then the project's sessions as FULL rail rows (same
         dot/busy/unread vocabulary as the sessions rail — they are real workstreams). + NEW starts a session
         ANCHORED to this project (projectRoot rides every run as the working folder); opening a session keeps
         the rail right here. A blessed:false row still renders as REVOKED, never hidden (truthful telemetry).
     ADD (overview) blesses a typed/picked folder through the SAME machinery as conversational trust. */
  let railView = 'sessions';   // 'sessions' | 'projects'
  // the entered-project scope (null = overview). Persisted like the reference harness's projectScope, so a reload lands back
  // inside the project you were organizing — pure view state, deliberately outside the world save.
  let projScope = null;
  // Last response the sidecar actually confirmed. A failed refresh must never become an authoritative empty
  // ledger or erase an entered scope; keep rendering this snapshot with an explicit stale warning instead.
  let lastConfirmedProjects = null;
  // A remembered project root is not necessarily still trusted. Default false on reload/entry and only
  // enable scoped session creation after GET /api/projects proves the current row is still blessed.
  let projScopeBlessed = false;
  try { projScope = localStorage.getItem('starnet.projscope') || null; } catch (_) {}
  function setProjScope(root, blessed) {
    projScope = root || null;
    projScopeBlessed = !!(projScope && blessed === true);
    try { if (root) localStorage.setItem('starnet.projscope', root); else localStorage.removeItem('starnet.projscope'); } catch (_) {}
    updateProjHeadAction();
  }
  // the projects-view head action is contextual: overview blesses a folder (+ ADD), an entered project starts
  // a session in it (+ NEW) — one slot, two labelled truths, same as the reference harness's scoped "+".
  function updateProjHeadAction() {
    const b = el('ws-addproject'); if (!b) return;
    if (projScope && typeof ProjectHome === 'undefined') {
      b.textContent = '+ NEW';
      b.setAttribute('aria-label', 'New project chat');
      b.disabled = !projScopeBlessed;
      b.title = projScopeBlessed ? 'start a new chat in this project' : 're-add this project before starting new work';
    } else {
      b.textContent = '+ ADD';
      b.disabled = false;
      b.title = 'Add a project folder';
      b.setAttribute('aria-label', 'Add a project folder');
    }
  }
  function setRailView(view, opts) {
    view = (view === 'projects') ? 'projects' : 'sessions';
    // the SESSIONS tab is also the way back from one agent's sessions to the full list
    if (railAgentFilter && !(opts && opts.keepAgentFilter)) {
      railAgentFilter = null;
      if (typeof StationUI !== 'undefined' && StationUI.refreshCrew) StationUI.refreshCrew();
      if (view === railView) { SFX.click(); renderRail(); renderSessionSearch(); return; }
      syncRailAgentChip(0);
    }
    if (view === railView) return;
    railView = view;
    if (typeof CrewRail !== 'undefined') CrewRail.sync();
    syncRailAttention(railPendingIds());
    SFX.click();
    const pan = (typeof Projects !== 'undefined') ? Projects.panels(view) : { sessionsList: view === 'sessions', projectsList: view === 'projects', newBtn: view === 'sessions', addBtn: view === 'projects' };
    const set = (id, show) => { const e = el(id); if (e) e.hidden = !show; };
    const search = el('ws-search'), searchActive = view === 'sessions' && !!(search && search.value.trim());
    set('ws-rail-search', pan.sessionsList);   // search is a SESSIONS-view affordance; PROJECTS hides it with the list
    set('workstreams', pan.sessionsList && !searchActive);
    set('projects', pan.projectsList);
    set('ws-new', pan.newBtn);
    set('ws-addproject', pan.addBtn);
    { const ts = el('ws-tab-sessions'), tp = el('ws-tab-projects');
      if (ts) { ts.classList.toggle('on', view === 'sessions'); ts.setAttribute('aria-selected', view === 'sessions'); }
      if (tp) { tp.classList.toggle('on', view === 'projects'); tp.setAttribute('aria-selected', view === 'projects'); } }
    closeProjectMenu();
    if (view === 'projects') { updateProjHeadAction(); renderProjects(); }
    else { if (typeof ProjectHome !== 'undefined') ProjectHome.close(); updateArchivedToggle(); }   // sessions view: ARCHIVED button re-asserts its own "≥1 archived" gate
  }
  function enterProject(root, blessed) {
    setProjScope(root, blessed); SFX.click();
    if (typeof ProjectHome !== 'undefined') ProjectHome.open(root).then(() => {
      if (railView === 'projects' && projScope === root && !ProjectHome.owns()) renderProjects();
    });
    renderProjects();
  }
  function exitProjectScope() { if (typeof ProjectHome !== 'undefined') ProjectHome.close(); setProjScope(null, false); SFX.click(); renderProjects(); }
  // the live dot class + git badge for one project row (pure read of the shaped row)
  function projDot(r) { return 'ws-dot ' + (!r.blessed ? 'proj-plain' : (r.isGitRepo ? 'proj-git' : 'proj-plain')); }
  function renderProjectRows(ul, rows) {
    // A remembered folder is not an open conversation after Back, a failed open, or a session switch.
    if (projScope && typeof ProjectHome !== 'undefined' && !ProjectHome.owns()) setProjScope(null);
    if (projScope) {
      // entered scope: the project may have been forgotten/renamed under us — fall back to the overview
      // honestly instead of rendering a ghost. This runs only against a confirmed server snapshot.
      const row = rows.filter(r => Projects.sameRoot && Projects.sameRoot(r.root, projScope))[0] || null;
      if (!row) { setProjScope(null); return renderProjectsOverview(ul, rows); }
      projScopeBlessed = row.blessed === true;
      updateProjHeadAction();
      return typeof ProjectHome !== 'undefined' ? renderProjectsOverview(ul, rows) : renderProjectEntered(ul, row);
    }
    renderProjectsOverview(ul, rows);
  }
  function renderProjectsUnavailable(ul) {
    if (!lastConfirmedProjects) {
      ul.innerHTML = '<li class="proj-empty" role="status">Could not load projects. Reload to reconnect.</li>';
      return;
    }
    try { renderProjectRows(ul, lastConfirmedProjects); }
    catch (e) {
      // A renderer failure must not throw again from the promise rejection handler.
      console.error('[projects] could not render saved list', e);
      ul.innerHTML = '<li class="proj-empty" role="status">Could not display projects. Reload to retry. Your saved data has not been changed.</li>';
      return;
    }
    const warning = document.createElement('li');
    warning.className = 'proj-empty';
    warning.setAttribute('role', 'status');
    warning.textContent = 'Could not refresh projects — showing the last confirmed list. Reload to reconnect.';
    ul.insertBefore(warning, ul.firstChild);
  }
  function renderProjects() {
    const ul = el('projects'); if (!ul) return;
    // Keep the current rows (and any unfinished Add form) on screen during a background refresh.
    const refresh = ul.projectRefresh = {};
    if (!lastConfirmedProjects && !ul.querySelector?.('.proj-add')) ul.innerHTML = '<li class="proj-empty">Loading projects…</li>';
    const paint = draw => {
      const add = ul.querySelector?.('.proj-add');
      const active = document.activeElement;
      const focusedRoot = active?.closest?.('#projects > .proj-row')?.dataset.root;
      draw();
      if (add) ul.insertBefore(add, ul.firstChild);
      if (add?.contains(active)) active.focus({ preventScroll: true });
      if (focusedRoot) Array.from(ul.querySelectorAll('.proj-row')).find(li => li.dataset.root === focusedRoot)?.focus({ preventScroll: true });
    };
    fetch('/api/projects', { cache: 'no-store' })
      .then(r => { if (!r.ok) throw new Error('projects unavailable'); return r.json(); })
      .then(j => {
        if (railView !== 'projects' || ul.projectRefresh !== refresh) return;
        if (!j || !Array.isArray(j.projects)) throw new Error('invalid projects response');
        const rows = (typeof Projects !== 'undefined') ? Projects.toRows(j.projects, Date.now()) : [];
        paint(() => renderProjectRows(ul, rows));
        lastConfirmedProjects = rows;
      })
      .catch(() => { if (railView === 'projects' && ul.projectRefresh === refresh) paint(() => renderProjectsUnavailable(ul)); });
  }
  // sessions attached to one project — the REAL stored w.projectRoot link, never a title guess.
  function projSessionsOf(root) {
    try { return (Projects.sessionsFor ? Projects.sessionsFor(root, Workstreams.all(), Date.now()) : []); } catch (_) { return []; }
  }
  /* OVERVIEW: one row per blessed root (+ count chip + compact preview sub-rows). Click = ENTER the project. */
  function renderProjectsOverview(ul, rows) {
    if (!rows.length) {
      // plain words at a readable size (old-UI review 10-26 #11): the line was ~10px, centred and dim, and "blesses" was internal jargon
      ul.innerHTML = '<li class="proj-empty proj-empty-hero"><span class="pe-glyph" aria-hidden="true"><svg viewBox="0 0 16 16" focusable="false"><path d="M2 4h4l1.5 1.5H14v8H2z"/></svg></span>' +
        '<b>No projects yet</b>' +
        '<span>Press + to add a folder, or ask an agent to work in one.</span></li>';
      return;
    }
    const activeId = Workstreams.activeId();
    ul.innerHTML = rows.map(r => {
      const sess = typeof ProjectHome !== 'undefined' ? [] : projSessionsOf(r.root);
      const icon = typeof RailIcons !== 'undefined' ? '<span class="proj-folder">' + RailIcons.svg('folder') + '</span>' : '<span class="' + projDot(r) + '"></span>';
      return Projects.overviewRow(r, { selected: projScope === r.root, sess, activeId, icon, esc: U.esc });
    }).join('');
    // preview sub-row click: open the session AND follow it into its project scope — the rail stays in PROJECTS.
    // The overflow "▸ N more" row just enters the project (where every session renders as a full row).
    ul.querySelectorAll('.proj-sess').forEach(li => {
      li.onclick = (e) => {
        e.stopPropagation();
        const id = li.dataset.ws;
        if (id) {
          if (id !== Workstreams.activeId()) switchWorkstream(id);
          SFX.open();
        }
        const row = rows.find(x => Projects.sameRoot && Projects.sameRoot(x.root, li.dataset.root));
        enterProject(li.dataset.root, !!(row && row.blessed));
      };
      li.onkeydown = (e) => { if (e.target === li && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); li.click(); } };
    });
    ul.querySelectorAll('.proj-row').forEach(li => {
      const row = rows.find(x => x.root === li.dataset.root);
      if (typeof ProjectHome !== 'undefined' && projScope === row.root) li.setAttribute('aria-current', 'page');
      li.onclick = () => enterProject(row.root, row.blessed);
      li.onkeydown = (e) => {
        if (e.target !== li) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); enterProject(row.root, row.blessed); return; }
        if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); const b = li.getBoundingClientRect(); openProjectMenu(row, b.left, b.bottom + 2, li); }
      };
      li.oncontextmenu = (e) => { e.preventDefault(); openProjectMenu(row, e.clientX, e.clientY); };
      const keb = li.querySelector('.ws-kebab');
      if (keb) keb.onclick = (e) => { e.preventDefault(); e.stopPropagation(); const b = keb.getBoundingClientRect(); openProjectMenu(row, b.left, b.bottom + 2, keb); };
    });
  }
  /* ENTERED: breadcrumb back-row + project header + this project's sessions as FULL rail rows (they are real
     workstreams — dot/busy/attn/unread reuse the sessions rail's own state readers, truthful by construction).
     Opening a session keeps the rail here; + NEW (head action) starts a session anchored to this folder. */
  function renderProjectEntered(ul, row) {
    const activeId = Workstreams.activeId();
    const sess = projSessionsOf(row.root);
    const byId = {}; try { for (const w of Workstreams.all()) byId[w.id] = w; } catch (_) {}
    let html =
      '<li class="proj-crumb"><button class="proj-back" title="back to all projects">◂ ALL PROJECTS</button></li>' +
      '<li class="ws-row proj-row proj-head' + (row.blessed ? '' : ' proj-revoked') + '" data-root="' + U.esc(row.root) + '" tabindex="0" role="button" aria-label="' + U.esc(row.name + ' project actions; Enter to open actions') + '" aria-keyshortcuts="Shift+F10" title="project actions">' +
        '<span class="' + projDot(row) + '"></span>' +
        '<span class="proj-main">' +
          '<span class="proj-line">' +
            '<span class="ws-title">' + U.esc(row.name) + '</span>' +
            (row.blessed && row.isGitRepo ? '<span class="proj-git-badge" aria-hidden="true">git</span>' : '') +
            (row.blessed ? '' : '<span class="proj-tag">REVOKED</span>') +
            '<button class="ws-kebab" tabindex="-1" aria-label="project actions" title="project actions">⋯</button>' +
          '</span>' +
          '<span class="proj-path">' + U.esc(row.path) + '</span>' +
        '</span>' +
      '</li>';
    if (!sess.length) {
      html += row.blessed
        ? '<li class="proj-empty">No sessions in this project yet — <b>+ NEW</b> starts one working in this folder.</li>'
        : '<li class="proj-empty">Access revoked — re-add this project before starting new work. Existing sessions remain browseable.</li>';
    } else {
      html += sess.map(s => {
        const w = byId[s.id];
        const st = w ? railRowState(w) : { dot: 'ws-dot', meta: s.rel, busy: false, attn: false };
        const cls = w ? rowClass(w, st, activeId) : ('ws-row' + (s.id === activeId ? ' sel' : ''));
        return '<li class="' + cls + ' proj-sess-full" data-ws="' + U.esc(s.id) + '" tabindex="0" role="button" aria-label="' + U.esc(w ? railRowLabel(w, st, true) : s.title + ' session; Enter to open') + '"' + (s.id === activeId ? ' aria-current="true"' : '') + ' title="' + U.esc(w ? railRowTip(w, st, true) : s.title + ' — open this session') + '">' +
          '<span class="' + st.dot + '" aria-hidden="true"></span>' +
          '<span class="ws-title">' + U.esc(s.title) + '</span>' +
          '<span class="ws-meta">' + U.esc(st.meta || s.rel) + '</span>' +
          '</li>';
      }).join('');
    }
    ul.innerHTML = html;
    { const back = ul.querySelector('.proj-back'); if (back) back.onclick = exitProjectScope; }
    { const head = ul.querySelector('.proj-head');
      if (head) {
        head.onkeydown = (e) => {
          if (e.target !== head) return;
          if (e.key === 'Enter' || e.key === ' ' || e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); const b = head.getBoundingClientRect(); openProjectMenu(row, b.left, b.bottom + 2, head); }
        };
        head.oncontextmenu = (e) => { e.preventDefault(); openProjectMenu(row, e.clientX, e.clientY); };
        const keb = head.querySelector('.ws-kebab');
        if (keb) keb.onclick = (e) => { e.preventDefault(); e.stopPropagation(); const b = keb.getBoundingClientRect(); openProjectMenu(row, b.left, b.bottom + 2, keb); };
      } }
    ul.querySelectorAll('.proj-sess-full').forEach(li => {
      li.onclick = () => {
        const id = li.dataset.ws;
        if (id !== Workstreams.activeId()) switchWorkstream(id);
        SFX.open();
        renderProjects();   // stay HERE — the rail keeps the project scope, only the selection moves
      };
      li.onkeydown = (e) => { if (e.target === li && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); li.click(); } };
    });
  }
  // + NEW inside an entered project: a fresh untitled session ANCHORED to the project (projectRoot rides every
  // run as the working folder; the title auto-mints from the first message, same as the sessions rail's + NEW).
  function newSessionInProject(root) {
    if (typeof ProjectHome !== 'undefined') { enterProject(root, projScopeBlessed); return; }
    if (!root || !projScopeBlessed) return;
    const ws = Workstreams.startSession({ activate: false, projectRoot: root });
    if (!ws) return;
    switchWorkstream(ws.id);
    SFX.open();
    renderProjects();   // the new row appears under its project; the rail stays in the entered scope
  }
  // the project row actions menu (reuses the .ws-menu phosphor chrome): Jump in · Remove (revoke trust, arm/confirm).
  let projMenuEl = null, projMenuReturn = null;
  function closeProjectMenu(returnFocus) {
    if (!projMenuEl) return;
    projMenuEl.remove(); projMenuEl = null;
    document.removeEventListener('pointerdown', onProjMenuOutside, true);
    document.removeEventListener('keydown', onProjMenuKey, true);
    window.removeEventListener('blur', closeProjectMenu);
    window.removeEventListener('resize', closeProjectMenu);
    const rail = el('left'); if (rail) rail.removeEventListener('scroll', closeProjectMenu, true);
    if (returnFocus === true && projMenuReturn && projMenuReturn.isConnected) projMenuReturn.focus();
    projMenuReturn = null;
  }
  function onProjMenuOutside(e) { if (projMenuEl && !projMenuEl.contains(e.target)) closeProjectMenu(); }
  function onProjMenuKey(e) { rowMenuKey(e, projMenuEl, closeProjectMenu); }
  function openProjectMenu(r, x, y, origin) {
    closeProjectMenu();
    if (!r) return;
    projMenuReturn = origin || null;
    const menu = document.createElement('div');
    menu.className = 'ws-menu'; menu.setAttribute('role', 'menu');
    const item = (act, label, icon, cls) =>
      '<button class="ws-menu-item' + (cls ? ' ' + cls : '') + '" role="menuitem" data-act="' + act + '">' +
      rowMenuIcon(icon) + U.esc(label) + '</button>';
    let html = '';
    if (r.blessed) {
      if (!projScope || !(Projects.sameRoot && Projects.sameRoot(r.root, projScope))) html += item('open', 'Open project', 'open');
      html += item('newsess', typeof ProjectHome !== 'undefined' ? 'Open project COMMS' : 'New chat here', 'comms');
    }
    html += (r.blessed ? '<div class="ws-menu-sep"></div>' : '') + item('remove', r.blessed ? 'Remove (revoke trust)' : 'Forget (already revoked)', 'delete', 'danger');
    menu.innerHTML = html;
    document.body.appendChild(menu);
    // same visual→zoomed-space conversion as openWsMenu (TEXT SIZE).
    const z = U.uiZoom(), rect = menu.getBoundingClientRect();
    const vw = (window.innerWidth || document.documentElement.clientWidth) / z;
    const vh = (window.innerHeight || document.documentElement.clientHeight) / z;
    menu.style.left = Math.max(6, Math.min(x / z, vw - rect.width / z - 6)) + 'px';
    menu.style.top = Math.max(6, Math.min(y / z, vh - rect.height / z - 6)) + 'px';
    projMenuEl = menu;
    menu.querySelectorAll('.ws-menu-item').forEach(btn => {
      const act = btn.dataset.act;
      if (act === 'remove') {   // destructive → arm on first click, act on a second within 4s
        btn.addEventListener('click', () => {
          if (btn.dataset.armed) { closeProjectMenu(); removeProject(r); return; }
          btn.dataset.armed = '1'; btn.classList.add('armed');
          btn.innerHTML = rowMenuIcon('delete') + 'Confirm remove';
          SFX.bad();
          setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.classList.remove('armed'); btn.innerHTML = rowMenuIcon('delete') + (r.blessed ? 'Remove (revoke trust)' : 'Forget (already revoked)'); } }, 4000);
        });
      } else if (act === 'newsess') {
        btn.addEventListener('click', () => { closeProjectMenu(); setProjScope(r.root, r.blessed); newSessionInProject(r.root); });
      } else {
        btn.addEventListener('click', () => { closeProjectMenu(); enterProject(r.root, r.blessed); });
      }
    });
    document.addEventListener('pointerdown', onProjMenuOutside, true);
    document.addEventListener('keydown', onProjMenuKey, true);
    window.addEventListener('blur', closeProjectMenu);
    window.addEventListener('resize', closeProjectMenu);
    const rail = el('left'); if (rail) rail.addEventListener('scroll', closeProjectMenu, true);
    { const first = menu.querySelector('.ws-menu-item'); if (first) first.focus(); }
    SFX.click();
  }
  // REMOVE has two explicit stages: a blessed row revokes its standing path:<root> grant, while a row whose trust
  // is already revoked hard-forgets only its projects-store metadata. The server refuses to forget a still-blessed
  // row, so neither endpoint silently does both jobs and every success message describes the state actually changed.
  function removeProject(r) {
    if (!r) return;
    const isForget = !r.blessed;
    const endpoint = isForget ? '/api/projects/forget' : '/api/permissions/revoke';
    const body = isForget ? { root: r.root } : { key: 'path:' + r.root };
    // a refusal is the station's answer, said in its own words (Harness.api.why); only no answer at all says so
    const failure = isForget ? 'could not forget “' : 'could not revoke trust for “';
    const say = (text, tone) => { if (typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify(text, tone); };
    Harness.api.post(endpoint, body)
      .then(res => {
        SFX.bad();
        const success = isForget ? 'forgot “' : 'trust revoked for “';
        say(res.ok ? success + r.name + '”' : failure + r.name + '”: ' + Harness.api.why(res), res.ok ? 'warn' : 'bad');
        renderProjects();
      }, () => { say(failure + r.name + '”: the station did not answer', 'bad'); renderProjects(); });
  }
  // ADD A PROJECT: an inline editor row at the top of the projects list — a typed absolute-path field (the honest
  // fallback everywhere) plus a 📁 browse button that opens the REAL OS folder chooser. The picker is served by the
  // sidecar (POST /api/projects/pickfolder — local-first: the sidecar runs on the user's machine, browser and desktop
  // alike); a Tauri starnet_pick_folder command is tried first if the shell ever ships one. Picking fills the input
  // only — Submitting POSTs /api/projects/bless, which blesses through the SAME path-grant machinery as conversational
  // trust (the Add click stays the consent). If no picker exists (headless host), the honest reason lands in the hint
  // and the typed path remains the fallback.
  function tauriCore() { return (typeof window !== 'undefined' && window.__TAURI__ && window.__TAURI__.core) ? window.__TAURI__.core : null; }
  // one shared "open the native folder chooser" helper -> Promise<string|null> (null = cancelled/unavailable).
  // onErr(reason) fires ONLY for a real failure/unavailability, never for a user cancel.
  function pickFolderNative(onErr) {
    const core = tauriCore();
    const viaSidecar = () =>
      fetch('/api/projects/pickfolder', { method: 'POST' })
        .then(res => res.json().then(j => ({ ok: res.ok, j })).catch(() => ({ ok: false, j: null })))
        .then(({ ok, j }) => {
          if (ok && j && j.ok && j.path) return String(j.path);
          if (ok && j && j.ok && j.cancelled) return null;
          if (typeof onErr === 'function') onErr((j && j.reason) || 'no folder picker available — type the path instead');
          return null;
        })
        .catch(() => { if (typeof onErr === 'function') onErr('could not reach the station'); return null; });
    if (core && core.invoke) {
      return Promise.resolve(core.invoke('starnet_pick_folder', {}))
        .then(dir => (dir ? String(dir) : null))
        .catch(viaSidecar);   // shell has no picker command — the sidecar's OS dialog is the real path
    }
    return viaSidecar();
  }
  function beginAddProject() {
    if (railView !== 'projects') setRailView('projects');
    const ul = el('projects'); if (!ul) return;
    if (ul.querySelector('.proj-add')) { const inp = ul.querySelector('.proj-add input'); if (inp) inp.focus(); return; }
    const li = document.createElement('li'); li.className = 'proj-add';
    li.innerHTML =
      '<div class="proj-add-head">' +
        '<span class="proj-add-lbl">ADD PROJECT FOLDER</span>' +
        '<button class="proj-add-cancel" title="cancel" aria-label="cancel">✕</button>' +
      '</div>' +
      '<input type="text" spellcheck="false" placeholder="C:\\Users\\you\\project" aria-label="project folder path">' +
      '<div class="proj-add-row">' +
        '<button class="proj-add-pick" title="browse for a folder with the system dialog">BROWSE…</button>' +
        '<button class="proj-add-discover" title="scan common project folders; grants nothing">DISCOVER</button>' +
        '<button class="proj-add-go">ADD</button>' +
      '</div>' +
      '<div class="proj-discover-results" hidden></div>' +
      '<div class="proj-add-hint" hidden></div>';
    ul.insertBefore(li, ul.firstChild);
    const input = li.querySelector('input');
    const hint = li.querySelector('.proj-add-hint');
    const discovered = li.querySelector('.proj-discover-results');
    const showHint = (msg, isErr) => { hint.hidden = !msg; hint.textContent = msg || ''; hint.classList.toggle('err', !!isErr); };
    const cancel = () => { li.remove(); };
    const submit = () => {
      const p = String(input.value || '').trim();
      if (!p) { showHint('enter a folder path', true); input.focus(); return; }
      showHint('Adding folder…', false);
      Harness.api.post('/api/projects/bless', { path: p })
        .then(r => { const j = r.j;
          if (r.ok && j.ok) { cancel(); SFX.open(); if (typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify('added “' + (j.root || p) + '”', '', undefined, { transient: true }); renderProjects(); }
          else if (r.declined) showHint('The folder was not confirmed. Press ADD to try again.', false);   // their own No is no error
          else { showHint((j && j.reason) || 'could not add that folder: ' + Harness.api.why(r), true); SFX.bad(); }
        })
        .catch(() => { showHint('could not reach the station', true); SFX.bad(); });
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } else if (e.key === 'Escape') { e.preventDefault(); cancel(); } });
    { const g = li.querySelector('.proj-add-go'); if (g) g.onclick = submit; }
    { const c = li.querySelector('.proj-add-cancel'); if (c) c.onclick = cancel; }
    { const pk = li.querySelector('.proj-add-pick');
      if (pk) pk.onclick = () => {
        if (pk.disabled) return;
        pk.disabled = true;
        showHint('folder picker open — choose in the system dialog…', false);
        pickFolderNative(reason => showHint(reason, true))
          .then(dir => {
            if (dir) { input.value = dir; showHint('', false); }
            else if (!hint.classList.contains('err') || hint.hidden) showHint('', false);   // cancel: clear the "open…" note, keep any real error
          })
          .finally(() => { if (pk.isConnected) pk.disabled = false; input.focus(); });
      };
    }
    { const db = li.querySelector('.proj-add-discover');
      if (db) db.onclick = () => {
        if (db.disabled) return;
        db.disabled = true; showHint('scanning common project folders…', false);
        fetch('/api/projects/discover', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
          .then(res => res.json().then(j => ({ ok: res.ok, j })).catch(() => ({ ok: false, j: null })))
          .then(({ ok, j }) => {
            if (!ok || !j || !j.ok) { showHint((j && j.reason) || 'could not discover projects', true); return; }
            const rows = (j.candidates || []).filter(x => x && x.root && !x.blessed).slice(0, 24);
            if (!rows.length) {
              discovered.hidden = true; discovered.innerHTML = '';
              showHint('No ungranted projects found in the common folders. Browse or type a path instead.', false);
              return;
            }
            discovered.innerHTML = rows.map(x => '<button type="button" class="proj-discover-pick" data-path="' + U.esc(x.root) + '"><b>' + U.esc(x.name || x.root) + '</b><span>' + U.esc(x.root) + '</span><em>' + U.esc(x.kind || 'project') + '</em></button>').join('');
            discovered.hidden = false;
            discovered.querySelectorAll('.proj-discover-pick').forEach(b => { b.onclick = () => { input.value = b.dataset.path || ''; showHint('Candidate selected. ADD grants this folder to StarNet.', false); input.focus(); }; });
            showHint('Found ' + rows.length + ' candidate' + (rows.length === 1 ? '' : 's') + '. Select one, then ADD to grant access.' + (j.truncated ? ' Search stopped at its safety limit.' : ''), false);
          })
          .catch(() => showHint('could not reach the station', true))
          .finally(() => { if (db.isConnected) db.disabled = false; });
      };
    }
    input.focus();
    SFX.click();
  }

  // disconnect() — the teardown path: tears down the live game but NEVER wipes data and NEVER lands on a dead
  // title screen — it persists, then re-enters via reentry(): straight back into the station if creds are still
  // in hand, otherwise the RESUME-mode connect screen. The agent is always preserved. (The old user-facing ⏏
  // DISCONNECT topbar button was removed; recovery / resume / error paths still reuse this teardown.)
  function disconnect() { if (typeof Onboarding !== 'undefined' && Onboarding.stop && Onboarding.isRunning && Onboarding.isRunning()) Onboarding.stop(); if (typeof Tutorial !== 'undefined' && Tutorial.teardown) Tutorial.teardown(); if (typeof DockGlow !== 'undefined' && DockGlow.stop) DockGlow.stop(); if (typeof Intake !== 'undefined' && Intake.stop) Intake.stop(); SFX.close(); Chat.abort(); stopRailTicker(); World.stop(); if (World.pauseBridge) World.pauseBridge(); persist(); if (typeof StationUI !== 'undefined') StationUI.leave(); reentry(); }

  /* ---------- first-boot splash ---------- */
  // The key-art boot card: shown ONLY from init()'s first-run branch (no save anywhere), never on
  // resume/recovery/re-entry — a returning Commander must land in their station, not a title card.
  // Any key / click / tap advances into CREATE YOUR OVERSEER. The starfield is a tiny self-owned
  // canvas loop that stops the moment the screen is left (no orphan rAF behind the game).
  let splashRaf = 0;
  function startSplashStars() {
    const cv = el('sp-stars'); if (!cv || !cv.getContext) return;
    const ctx = cv.getContext('2d');
    let W = 0, H = 0, stars = [];
    const rgb = () => (getComputedStyle(document.body).getPropertyValue('--ph-rgb').trim() || '255,140,40');
    // draw() is the paint step, deliberately SEPARATE from the rAF loop: it's called directly on seed and on
    // resize so a static starfield is always on screen even when requestAnimationFrame is paused (a
    // backgrounded tab, or a resize that lands before the first frame). rAF only layers the twinkle on top.
    const draw = t => {
      if (!W || !H) return;
      const c = rgb();
      ctx.clearRect(0, 0, W, H);
      for (const st of stars) {
        const a = .22 + .58 * Math.abs(Math.sin(st.p + t * .001 * st.s));
        ctx.fillStyle = 'rgba(' + c + ',' + a.toFixed(3) + ')';
        ctx.fillRect(st.x, st.y, st.r, st.r);
      }
    };
    const seed = () => {
      W = cv.width = cv.clientWidth || window.innerWidth || 1280;
      H = cv.height = cv.clientHeight || window.innerHeight || 720;
      const n = Math.max(90, Math.round((W * H) / 16000));
      stars = Array.from({ length: n }, () => ({
        x: Math.random() * W, y: Math.random() * H,
        r: Math.random() < .88 ? 1 : 2,                        // mostly single-pixel points, a few brights
        p: Math.random() * Math.PI * 2,                        // twinkle phase
        s: .5 + Math.random() * 1.4                            // twinkle speed
      }));
      draw(0);   // setting canvas.width cleared the bitmap — repaint immediately so the field never blanks
    };
    seed();
    // re-seed on resize AND when the tab returns to the foreground (rAF was paused while hidden, and a
    // resize that happened meanwhile left the canvas cleared — repaint on the way back so it isn't blank).
    const onResize = () => seed();
    const onVis = () => { if (!document.hidden) seed(); };
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVis);
    cv._spCleanup = () => { window.removeEventListener('resize', onResize); document.removeEventListener('visibilitychange', onVis); };
    const tick = t => { draw(t); splashRaf = requestAnimationFrame(tick); };
    tick(0);   // kicks the twinkle loop; draw(0) already left a static field up for the paused-rAF case
  }
  function stopSplashStars() {
    if (splashRaf) { cancelAnimationFrame(splashRaf); splashRaf = 0; }
    const cv = el('sp-stars'); if (cv && cv._spCleanup) { cv._spCleanup(); cv._spCleanup = null; }
  }
  function showSplash() {
    const screen = el('screen-splash');
    if (!screen) { startCreation(); return; }
    show('screen-splash');
    startSplashStars();
    let advanced = false;
    const advance = e => {
      // ignore pure modifier presses so ctrl/alt/cmd chords (devtools, screenshots) don't consume the splash
      if (e && e.type === 'keydown' && ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
      if (e && e.type === 'keydown' && !e.ctrlKey && !e.metaKey && /^(Enter| )$/.test(e.key)) e.preventDefault();   // Enter here also pressed the provider card focused next
      if (advanced) return; advanced = true; window.removeEventListener('keydown', advance, true);
      screen.removeEventListener('pointerdown', advance);
      stopSplashStars();
      startCreation();
    };
    window.addEventListener('keydown', advance, true);
    screen.addEventListener('pointerdown', advance);
  }

  /* ---------- creation ---------- */
  // Guarded: a genuine FRESH start (no save) wipes any stale resume pointer and opens CREATE YOUR OVERSEER.
  // But if a resume is mid-flight (resumingSaved set, e.g. recovery), do NOT clear it from here — the connect
  // screen must keep its RESUME binding so a key re-entry continues the saved agent rather than re-speccing one.
  function startCreation() {
    // #121: a station this page holds only in memory (resumed from the station file because the browser cache could not
    // take it) is never replaced by a new creation: re-enter it. reentry() resumes that save and never comes back here.
    if (typeof CloudSave !== 'undefined' && CloudSave.memorySave && CloudSave.memorySave()) { reentry(); return; }
    SFX.boot(); SFX.open();
    const hasSave = !!resumableSave().doc;
    if (!resumingSaved || !hasSave) resumingSaved = null;
    show('screen-connect'); initConnect();
  }

  // FORWARD-VERSION GATE (P0.3). Raised when the save on this machine (or an adopted durable remote) was written
  // by a NEWER StarNet than this build can read. This is a HARD STOP: it shows the blocking gate screen and
  // returns; NOTHING here calls persist()/Save.write(), so the newer save is never re-stamped or clobbered. The
  // only action re-checks/opens the desktop Update Center when the native updater is present; otherwise it states
  // how to update. gateActive latches so a stray timer/beacon can't route back into a resume/persist path.
  let gateActive = false;
  function showFutureSaveGate(version) {
    gateActive = true;
    try { Chat.abort(); } catch (_) {}
    try { if (World && World.stop) World.stop(); } catch (_) {}
    const v = Number(version) || 0;
    const sub = el('future-sub');
    if (sub) sub.textContent = v ? ('saved format v' + v + ' · this build reads up to v' + Save.CURRENT) : '';
    const msg = el('future-msg');
    const btn = el('btn-future-update');
    const hasUpdater = (typeof Updates !== 'undefined') && (typeof window !== 'undefined' && window.__TAURI__ && window.__TAURI__.core);
    // #91: Updates.install() PAUSES by RETURNING its snapshot (a failed pre-update recovery point, an unverified save,
    // an agent still working) instead of throwing, and the Update Center is unreachable from this gate. Name the pause
    // here; when the in-app path failed, offer the full installer beside UPDATE STARNET (reinstalling keeps the station).
    const offerInstaller = () => {
      let dl = el('btn-future-download');
      if (!dl && btn && btn.parentNode) {
        dl = document.createElement('button');
        dl.id = 'btn-future-download'; dl.className = 'btn-xl'; dl.textContent = 'DOWNLOAD LATEST ▸';
        btn.parentNode.appendChild(dl);
      }
      if (dl) dl.onclick = () => { SFX.click && SFX.click(); try { Updates.openReleasesPage(); } catch (_) {} };
    };
    const installOutcome = (snap, thrown) => {
      if (!msg) return;
      const runs = (snap && snap.confirmRuns) | 0;
      if (thrown || (snap && snap.error)) {
        msg.textContent = 'the update could not install' + (snap && snap.error ? ' — ' + snap.error : '') + '. Download the full installer instead: reinstalling over the top keeps your station.';
        offerInstaller();
      } else if (runs > 0) msg.textContent = (runs === 1 ? '1 agent is' : runs + ' agents are') + ' still working — installing now would kill ' + (runs === 1 ? 'its run' : 'their runs') + '. Try again when ' + (runs === 1 ? 'it finishes.' : 'they finish.');
      else if (snap && /^(downloading|installing|restarting)$/.test(String(snap.phase || ''))) msg.textContent = 'installing the update — StarNet restarts on its own when it is done.';
      else msg.textContent = 'the update did not start — try again in a moment.';
    };
    if (btn) {
      btn.onclick = async () => {
        SFX.click && SFX.click();
        if (hasUpdater) {
          if (msg) msg.textContent = 'checking for an update…';
          try {
            const snap = await Updates.check(true, 'future-save-gate');
            const phase = (snap && snap.phase) || '';
            // ⛔ ONLY `current` MEANS "NOTHING NEWER IS PUBLISHED". Everything that is not 'available' used to
            // collapse into that one reassuring line — including 'error' (the check FAILED and we told the
            // Commander all was well), 'unsupported' (this build has no updater at all), and 'checking' (a
            // re-click while a check is in flight returns the busy snapshot immediately). This gate is a HARD
            // STOP on a save this build cannot read: a false "check back shortly" strands the user with no
            // idea that the one action on the screen didn't work. Name each state for what it is.
            if (phase === 'available') { let after = null, thrown = false; try { after = await Updates.install(); } catch (e) { thrown = true; } installOutcome(after, thrown); }
            else if (phase === 'current') { if (msg) msg.textContent = 'no newer build is published yet — check back shortly.'; }
            else if (phase === 'error') { if (msg) msg.textContent = 'the update check failed' + (snap && snap.error ? ' — ' + snap.error : '') + '. Check your connection and try again.'; }
            else if (phase === 'checking' || phase === 'downloading' || phase === 'installing' || phase === 'restarting') { if (msg) msg.textContent = 'an update check is already running — one moment…'; }
            else if (msg) msg.textContent = 'this build cannot check for updates — download the latest StarNet from starnetos.com, then reopen.';
          } catch (_) { if (msg) msg.textContent = 'update check failed — try again in a moment.'; }
        } else if (msg) {
          msg.textContent = 'Update StarNet to the latest version (in the desktop app: SYSTEM › UPDATES), then reopen.';
        }
      };
    }
    show('screen-future');
  }

  // EL-11 FIX 2 — DAMAGED-SAVE DISCLOSURE GATE: the sidecar quarantined an UNRECOVERABLE durable save (main +
  // .bak both bad) and no usable save exists anywhere else. Without this, boot silently presents the pristine
  // first-run ceremony — weeks of state gone with zero disclosure (the worst kind of app lie). Blocking, honest,
  // and names the forensic copy's path; the single action acks the notice and continues into a fresh station.
  function showSaveRecoveryGate(rec) {
    gateActive = true;
    try { if (World && World.stop) World.stop(); } catch (_) {}
    const p = el('recovery-quarantine-path');
    if (p) p.textContent = (rec && rec.quarantinedTo) ? String(rec.quarantinedTo) : 'the StarNet workspaces folder (look for *.save.json.corrupt-*)';
    const btn = el('btn-recovery-continue');
    if (btn) {
      btn.onclick = async () => {
        SFX.click && SFX.click();
        try { if (typeof CloudSave !== 'undefined' && CloudSave.ackRecovery) await CloudSave.ackRecovery(); } catch (_) {}
        gateActive = false;
        startCreation();
      };
    }
    show('screen-recovery');
  }

  // SAVE-UNKNOWN GATE: no local cache AND the durable mirror could not be READ (sidecar unreachable, or the
  // per-launch auth token was refused). A first-run ceremony here would assert "no save exists" over a
  // possibly-intact durable save (the July-19 "my save got deleted" incident — a 403'd pull rendered genesis
  // over a healthy 200KB save.json). HARD STOP: gate, auto-retry the reconcile until the sidecar answers
  // definitively, then reload so the whole boot (token injection included) starts clean. Never times out into
  // creation — the exits are a definitive answer or the explicit, quarantined START COMPLETELY FRESH path.
  function showSaveUnreachableGate(reason) {
    gateActive = true;
    try { if (World && World.stop) World.stop(); } catch (_) {}
    const sub = el('unreachable-sub'), code = el('unreachable-code');
    // BROWSER MODE (no desktop shell, see below): the subtitle says so on every repaint, not only the first
    const core = tauriCore();
    const notAnswering = 'station service not answering' + (core ? '' : ' (browser mode)');
    let diagnosis;
    // A retry can reach a different failure boundary; keep the screenshot and copied report current.
    const paintDiagnosis = reason => {
      if (sub) sub.textContent = reason === 'forbidden' ? 'station service refused this window (stale session) — a relaunch usually clears it' : notAnswering;
      if (sub && reason === 'unreadable') sub.textContent = 'saved station temporarily unreadable — retry without resetting';
      if (sub && reason === 'cache') sub.textContent = 'saved station could not be restored into this window — retry without resetting';
      // Screenshot-readable diagnosis for a stranded beginner: support can distinguish an alive sidecar refusing
      // stale window auth from a fetch that died after the page loaded without asking for Terminal logs.
      diagnosis = reason === 'forbidden'
        ? { code: 'SAVE-403 · STALE WINDOW SESSION', text: 'the station service is running, but it refused this app window' }
        : reason === 'unreadable'
          ? { code: 'SAVE-READ · STATION FILE UNAVAILABLE', text: 'the station service is running, but could not read the saved station; your existing files are preserved' }
          : reason === 'cache'
            ? { code: 'SAVE-CACHE · LOCAL RESTORE FAILED', text: 'the saved station was received, but this window could not store or read it; the durable station is preserved' }
            : { code: 'SAVE-NET · SAVE REQUEST LOST', text: 'the app loaded, but its saved-station request did not return' };
      if (code) code.innerHTML = '<b>RECOVERY CODE: ' + diagnosis.code + '</b><br>' + diagnosis.text + '. Send a screenshot of this code to support.';
    };
    paintDiagnosis(reason);
    const reportBtn = el('btn-unreachable-report'), reportHost = el('unreachable-report');
    if (reportBtn) reportBtn.onclick = () => {
      SFX.click && SFX.click();
      if (typeof Diag === 'undefined' || !Diag.copy) { if (status) status.textContent = '＋ recovery details unavailable — send a screenshot of ' + diagnosis.code; return; }
      reportBtn.disabled = true; reportBtn.textContent = '⧉ COPYING…';
      // No engineAlive here: this page is bundled into the desktop shell, so the gate rendering proves nothing about
      // the sidecar. Left unset, the report MEASURES /api/health (Harness.pingEngine) instead of always printing
      // "REACHABLE" — a 10-08 support report claimed a live engine while its crash ledger was still being written.
      Diag.copy({ notify: false, context: { kind: diagnosis.code, error: diagnosis.text }, onDone: (ok, text) => {
        reportBtn.disabled = false; reportBtn.textContent = ok ? '✓ RECOVERY DETAILS COPIED' : '⧉ RECOVERY DETAILS SHOWN BELOW';
        if (!ok && reportHost && Diag.showBlock) Diag.showBlock(reportHost, { text });
      } });
    };
    const status = el('unreachable-status');
    let attempts = 0, timer = null, checking = false, resetting = false, browserResetBlocked = false, preservedReset = null;
    const setStatus = m => { if (status) status.textContent = '＋ ' + m; };
    // DEGRADED TRUTH (2026-09-03 crash-loop breaker). A sidecar that is ALIVE but holding itself degraded — the
    // crash-loop breaker tripped, or the workspace owner claim is unavailable — answers GET /api/health with 503
    // and a verbatim reason. Show THAT reason on this screen instead of the generic "not answering": the text is
    // produced by the sidecar from its own ledger, so it is proof, not a guess. Likewise, if the desktop guardian
    // has HALTED respawns (starnet_sidecar_status.halted), say so — the retry poll can never heal that on its own.
    // The reading itself is shared with the in-game LINK DOWN chip (Harness.engineState): the same verbatim 503 text
    // or guardian halt, now bounded so a hung service cannot leave the probe pending.
    const probeDegraded = async () => {
      let reason = '';
      try { reason = String(((await Harness.engineState()) || {}).reason || ''); } catch (_) { reason = ''; }
      // Reapply a persistent degraded verdict after the retry refreshed its save-request diagnosis.
      if (sub) { if (reason) sub.textContent = reason; else if (/^(degraded|station service halted)/i.test(sub.textContent)) sub.textContent = notAnswering; }
      if (reason) {
        diagnosis = { code: /owner unavailable/i.test(reason) ? 'SAVE-OWNER · WORKSPACE OWNED BY ANOTHER PROCESS' : /crash-loop/i.test(reason) ? 'SAVE-LOOP · STATION SERVICE CRASH LOOP' : 'SAVE-DEGRADED · STATION SERVICE DEGRADED', text: reason };
        if (code) code.innerHTML = '<b>RECOVERY CODE: ' + diagnosis.code + '</b><br>' + esc(diagnosis.text) + '<br>Send a screenshot of this code to support.';
      }
      return reason;
    };
    // BROWSER MODE (no desktop shell): there is no sidecar to restart and no workspace to quarantine, so this
    // screen used to offer nothing but the 5s poll — a dead end (audit: "first run fails silently"). Say plainly
    // where the service lives, on the subtitle (paintDiagnosis) AND on every poll line, so the exit is never a mystery.
    const BROWSER_HINT = 'the station service isn\'t answering. if you launched with `npm start`, check that terminal; otherwise open the desktop app.';
    if (!core) {
      if (reason === 'cache') setStatus('Your durable save is untouched. Retry after browser storage becomes available.');
      else if (reason === 'unreadable') setStatus('Your save is untouched. Retry when the station file becomes readable.');
      else setStatus(BROWSER_HINT);
    }
    probeDegraded().then(r => { if (r) setStatus(r); });   // a live-but-degraded sidecar names its reason before the first poll
    const attempt = async () => {
      if (checking || resetting || browserResetBlocked) return;
      checking = true;
      attempts++;
      setStatus('checking… (attempt ' + attempts + ')');
      let r = null;
      try { r = await CloudSave.reconcile(Save.load()); } catch (_) { r = null; }
      // Definitive answer = anything but the unknown sentinel: a real save, a future-save sentinel, or a
      // proven-empty null. Reload rather than resume in place — a stale/refused auth token can only be
      // re-injected by a fresh page load, and reload re-runs every gate in order.
      if (!CloudSave.isUnknownSentinel(r)) {
        if (timer) clearInterval(timer);
        setStatus('reconnected — resuming…');
        try { location.reload(); } catch (_) {}
        return;
      }
      paintDiagnosis(r.reason);
      const degraded = await probeDegraded();
      const unreadable = r.reason === 'unreadable', cacheFailed = r.reason === 'cache';
      setStatus((degraded ? degraded + ' — ' : unreadable ? 'saved station still unreadable — ' : cacheFailed ? 'local restore still unavailable — ' : 'still unreachable — ') + 'retrying every 5s (attempt ' + attempts + '). Your save is untouched.' + (core || unreadable || cacheFailed ? '' : ' ' + BROWSER_HINT));
      checking = false;
    };
    const btn = el('btn-unreachable-retry');
    if (btn) btn.onclick = () => { SFX.click && SFX.click(); attempt(); };
    // RESTART STATION SERVICE — the desktop shell kills and respawns the sidecar on the same port. This is
    // the exit the retry loop can never reach on its own: a sidecar that is alive-but-wedged, or one that
    // exits before listening on every spawn, answers no poll ever (a macOS user sat at attempt 15+ with no
    // way out, 2026-08-22). Browser mode (no shell) has nothing to restart; the button stays hidden there.
    const restartBtn = el('btn-unreachable-restart');
    let restarting = false;
    const restart = async (auto) => {
      if (restarting || resetting || browserResetBlocked || !core || !core.invoke) return;
      restarting = true;
      if (restartBtn) restartBtn.disabled = true;
      setStatus((auto ? 'still unreachable — ' : '') + 'restarting the station service…');
      let up = false;
      try { up = await Harness.restartEngine(); } catch (_) { up = false; }   // the same single-flight door the LINK DOWN chip uses
      if (up) { setStatus('station service restarted — reconnecting…'); attempt(); }
      else setStatus('the station service could not be restarted — quit StarNet fully (Cmd+Q / tray → Quit) and open it again. Your save is untouched.');
      restarting = false;
      if (restartBtn) restartBtn.disabled = false;
    };
    if (restartBtn) {
      if (core && core.invoke) { restartBtn.hidden = false; restartBtn.onclick = () => { SFX.click && SFX.click(); restart(false); }; }
      else restartBtn.hidden = true;
    }
    // START COMPLETELY FRESH — unlike the sidecar-backed lineage action, this must work when NO HTTP
    // route answers. The native shell first moves the entire workspace generation to quarantine, seals
    // the new generation against legacy re-migration, and respawns with the same keychain credentials.
    // Only after that durable move succeeds does FreshStart clear browser-owned StarNet state. Two clicks.
    const freshBtn = el('btn-unreachable-fresh');
    if (freshBtn) {
      let armed = false;
      if (core && core.invoke && typeof FreshStart !== 'undefined') {
        freshBtn.hidden = false;
        freshBtn.onclick = async () => {
          SFX.click && SFX.click();
          if (resetting) return;
          const retryingBrowserClear = browserResetBlocked && preservedReset;
          if (!retryingBrowserClear && !armed) {
            armed = true;
            freshBtn.textContent = '✦ CONFIRM — START COMPLETELY FRESH';
            setStatus('your old local station will be moved to a quarantine folder. Your StarNet account link and purchased credits are not removed. Press again to confirm.');
            setTimeout(() => {
              if (armed && !resetting) { armed = false; freshBtn.textContent = '✦ START COMPLETELY FRESH'; }
            }, 12000);
            return;
          }
          armed = false;
          resetting = true;
          freshBtn.disabled = true;
          if (btn) btn.disabled = true;
          if (restartBtn) restartBtn.disabled = true;
          setStatus(retryingBrowserClear ? 'retrying the browser-state clear; the preserved station will not be moved again…' : 'preserving the old station and preparing a clean one…');
          try {
            // Once native preservation has succeeded, a browser-clear retry must reuse that exact receipt.
            // Running the native transaction again would quarantine the new empty generation and obscure the
            // path containing the user's real old station.
            const result = retryingBrowserClear
              ? FreshStart.retryBrowserClear(preservedReset)
              : await FreshStart.resetDesktop(core);
            const where = result.quarantine ? ' Old files were preserved in ' + result.quarantine + '.' : '';
            if (!result.browserDataCleared) {
              resetting = false;
              browserResetBlocked = true;
              preservedReset = result;
              freshBtn.disabled = false;
              freshBtn.textContent = '✦ START COMPLETELY FRESH';
              if (btn) btn.disabled = true;
              if (restartBtn) restartBtn.disabled = true;
              setStatus('the old station was safely preserved, but this window could not clear its browser data. Do not reload. Press START COMPLETELY FRESH again to retry.' + where);
              return;
            }
            browserResetBlocked = false;
            preservedReset = null;
            // the carry rule's native half: an account link that could not be carried stayed with the old station, and is said
            const account = result.creditsLeftAside
              ? ' Your account link could not be carried over, so it stayed with the old station: link your account again. Purchased credits stay on your account.'
              : ' Your account link and purchased credits were kept.';
            if (result.listening) {
              setStatus('clean station ready — reopening now.' + account + where);
              if (result.creditsLeftAside) setTimeout(() => { try { location.reload(); } catch (_) {} }, 8000);
              else try { location.reload(); } catch (_) {}
            } else {
              setStatus('clean station prepared, but the station service is still blocked. Fully quit StarNet and reopen it.' + account + where);
            }
          } catch (error) {
            resetting = false;
            freshBtn.disabled = false;
            freshBtn.textContent = '✦ START COMPLETELY FRESH';
            if (btn) btn.disabled = browserResetBlocked;
            if (restartBtn) restartBtn.disabled = browserResetBlocked;
            setStatus((browserResetBlocked ? 'the clean station is still protected from the uncleared window cache — retry START COMPLETELY FRESH. ' : 'nothing was reset — ') + String(error && error.message || error));
          }
        };
      } else if (!core && typeof FreshStart !== 'undefined' && FreshStart.clearBrowserState) {
        // BROWSER MODE exit — START FRESH scoped to what this window actually owns. This gate only opens when the
        // local cache is ALREADY empty (Save.load() null) and the durable side could not be read, so the only
        // StarNet state left in this browser is stale bookkeeping (prefs, a dead session token, a dev fault flag);
        // clearing it cannot lose a save. The sidecar's own files are never touched from here — the copy says so.
        // Two clicks, same arm/confirm shape as the desktop path. Honest label: it is NOT the desktop quarantine.
        const LABEL = '✦ START FRESH (CLEAR BROWSER STATE)';
        freshBtn.hidden = false;
        freshBtn.textContent = LABEL;
        freshBtn.onclick = () => {
          SFX.click && SFX.click();
          if (resetting) return;
          if (!armed) {
            armed = true;
            freshBtn.textContent = '✦ CONFIRM — CLEAR BROWSER STATE';
            setStatus('this clears only this browser\'s StarNet state (cached settings, any stale session) and reloads. The station service\'s own save files are not touched. Press again to confirm.');
            setTimeout(() => { if (armed && !resetting) { armed = false; freshBtn.textContent = LABEL; } }, 12000);
            return;
          }
          armed = false;
          resetting = true;
          freshBtn.disabled = true;
          if (btn) btn.disabled = true;
          try {
            const n = FreshStart.clearBrowserState();
            setStatus('cleared ' + n + ' browser key(s) — reloading…');
            try { location.reload(); } catch (_) {}
          } catch (error) {
            resetting = false;
            freshBtn.disabled = false;
            if (btn) btn.disabled = false;
            freshBtn.textContent = LABEL;
            setStatus('nothing was cleared — ' + String(error && error.message || error));
          }
        };
      } else freshBtn.hidden = true;
    }
    // one automatic restart after the polls have clearly failed (≈30s), so the common case heals itself
    // without the user needing to know the button exists. Exactly once — a restart that didn't help must
    // not loop; the copy then tells them what to do.
    let autoRestarted = false;
    timer = setInterval(() => {
      attempt();
      if (!autoRestarted && !resetting && !browserResetBlocked && attempts >= 6 && core && core.invoke) { autoRestarted = true; restart(true); }
    }, 5000);
    show('screen-unreachable');
  }

  // PRIOR-INSTALL LINEAGE GATE: both active save sources are definitively empty, yet the sidecar found bounded
  // evidence in a legacy workspace, a pending migration, the current profile, or a verified update snapshot.
  // This is read-only Recovery Mode: no path reaches startCreation(), and therefore onboarding cannot create a
  // replacement station while prior state remains unaccounted for. Restore uses the existing validated backup
  // importer; retry reloads the entire boot chain after an external/manual recovery.
  function showPriorStateGate(lineage) {
    gateActive = true;
    try { if (World && World.stop) World.stop(); } catch (_) {}
    const rows = lineage && Array.isArray(lineage.evidence) ? lineage.evidence : [];
    const recovery = lineage && lineage.recovery && typeof lineage.recovery === 'object' ? lineage.recovery : {};
    const candidates = Array.isArray(recovery.candidates) ? recovery.candidates : [];
    let selected = recovery.automaticCandidateId || null;
    const box = el('lineage-evidence');
    if (box) {
      const evidenceHtml = rows.slice(0, 8).map(row => {
        const kind = String(row && row.kind || 'prior-state').replace(/-/g, ' ').toUpperCase();
        const root = String(row && row.root || 'local StarNet storage');
        const examples = Array.isArray(row && row.examples) && row.examples.length ? ' · ' + row.examples.slice(0, 4).join(', ') : '';
        return '<div><b>' + U.esc(kind) + '</b> — <code>' + U.esc(root) + '</code>' + U.esc(examples) + '</div>';
      }).join('') || '<div><b>PRIOR STATE MARKER</b> — local StarNet storage</div>';
      const candidateHtml = candidates.map(row => {
        const when = row && row.updatedAt ? new Date(row.updatedAt).toLocaleString() : 'time unavailable';
        const size = row && row.bytes ? Math.max(1, Math.ceil(row.bytes / 1024)) + ' KB' : 'size unavailable';
        // the preview that tells two stations apart (fix plan 0.15.5 §1.5): its crew (when a roster was readable) and its id
        const crew = row && Number.isInteger(row.crewCount) ? 'crew ' + row.crewCount + ' · ' : '';
        const sid = row && row.stationId ? 'id ' + String(row.stationId).slice(0, 24) + ' · ' : '';
        const on = !!(row && row.id === selected);
        return '<button class="lineage-candidate' + (on ? ' on' : '') + '" data-candidate-id="' + U.esc(row && row.id || '') + '" aria-pressed="' + (on ? 'true' : 'false') + '"' + (row && row.recoverable ? '' : ' disabled') + '>' +
          '<b>' + U.esc(row && row.stationName || 'Prior station') + '</b>' +
          '<span>' + U.esc(row && row.displayRoot || 'local StarNet storage') + '</span>' +
          '<small>' + U.esc(row && row.recoverable ? crew + sid + when + ' · ' + size : row && row.reason || 'unreadable save') + '</small></button>';
      }).join('');
      box.innerHTML = evidenceHtml + (candidateHtml ? '<div class="lineage-candidates" aria-label="Recoverable stations">' + candidateHtml + '</div>' : '');
    }
    const status = el('lineage-status');
    const recover = el('btn-lineage-recover');
    const validCandidates = candidates.filter(row => row && row.recoverable);
    const refreshRecover = () => {
      if (!recover) return;
      recover.hidden = validCandidates.length === 0;
      recover.disabled = !selected;
      // an explicit-only candidate (an MSIX package copy) is never the automatic one: the Commander picks it, and the label says so
      recover.textContent = validCandidates.length === 1 && recovery.automaticCandidateId ? '⟳ RECOVER AUTOMATICALLY' : '⟳ RECOVER SELECTED STATION';
    };
    if (box) Array.from(box.querySelectorAll('.lineage-candidate')).forEach(btn => {
      btn.onclick = () => {
        selected = btn.getAttribute('data-candidate-id') || null;
        Array.from(box.querySelectorAll('.lineage-candidate')).forEach(other => {
          const on = other === btn; other.classList.toggle('on', on); other.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        refreshRecover();
      };
    });
    refreshRecover();
    if (recover) recover.onclick = async () => {
      if (!selected || recover.disabled) return;
      recover.disabled = true;
      if (status) status.textContent = '＋ staging verified recovery; the prior source will be preserved';
      try {
        const response = await fetch('/api/lineage/recover', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ candidateId: selected })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.ok) throw new Error(result.error || 'recovery request refused');
        if (status) status.textContent = result.desktopWillRestart
          ? '＋ recovery accepted — station service restarting now…'
          : '＋ recovery accepted — restart StarNet; this screen continues by itself';
        const timer = setInterval(async () => {
          try {
            const probe = await fetch('/api/save?agent=agent', { cache: 'no-store' });
            // #39: the gate's refusal of this page's key that survives Harness's in-place token recovery means only a reload
            // can reconnect — and the recovery itself is already done. Reload once (the timer dies here, so it can never loop).
            if (gateRefusedPage(probe)) { clearInterval(timer); location.reload(); return; }
            const body = probe.ok ? await probe.json() : null;
            if (body && body.save && body.save.agent) { clearInterval(timer); location.reload(); }
          } catch (_) {}
        }, 1500);
      } catch (error) {
        recover.disabled = false;
        if (status) status.textContent = '＋ recovery paused — ' + String(error && error.message || error);
      }
    };
    const report = el('btn-lineage-report');
    if (report) report.onclick = async () => {
      report.disabled = true;
      if (status) status.textContent = '＋ preparing redacted recovery report…';
      try {
        const response = await fetch('/api/lineage/report', { cache: 'no-store' });
        if (!response.ok) throw new Error(refusedPageLine() || 'report unavailable');
        const receipt = await U.saveFile({ name: 'starnet-recovery-report.json', ext: 'json', text: await response.text() });
        if (status) status.textContent = receipt.line + (receipt.ok ? ' — no credentials or save contents included' : '');
      } catch (error) {
        if (status) status.textContent = '＋ report export failed — ' + String(error && error.message || error);
      } finally { report.disabled = false; }
    };
    const retry = el('btn-lineage-retry');
    // RETRY re-runs the gate. With nothing recoverable a bare reload lands on this same screen and reads as a dead
    // button (#39 minor), so ask the sidecar first and only reload when its answer changed; otherwise SAY so.
    if (retry) retry.onclick = async () => {
      SFX.click && SFX.click();
      if (validCandidates.length) { try { location.reload(); } catch (_) {} return; }
      retry.disabled = true;
      if (status) status.textContent = '＋ checking again…';
      try {
        const response = await fetch('/api/lineage', { cache: 'no-store' });
        const body = response.ok ? await response.json().catch(() => null) : null;
        const next = body && body.lineage;
        const nextRec = next && next.recovery && Array.isArray(next.recovery.candidates) ? next.recovery.candidates : [];
        if (next && (next.priorInstallEvidence === false || nextRec.some(row => row && row.recoverable))) { location.reload(); return; }
        if (status) status.textContent = next
          ? '＋ checked again — still nothing recoverable here. START FRESH sets the leftovers aside; RESTORE BACKUP loads a backup file.'
          : '＋ could not check again — ' + (refusedPageLine() || 'the station service did not answer');
      } catch (_) {
        if (status) status.textContent = '＋ could not check again — the station service did not answer';
      }
      retry.disabled = false;
    };
    const restore = el('btn-lineage-restore');
    if (restore) restore.onclick = () => {
      SFX.click && SFX.click();
      const input = el('file-import');
      if (input) { input.value = ''; input.click(); }
    };
    // START FRESH — the third exit. When nothing here is recoverable (a first run whose overseer never woke,
    // then a manual reset — 2026-08-22 report) RESTORE is dead and RETRY loops forever; this is the way out.
    // Sidecar-backed: this click only asks. As the station service restarts, the whole generation is MOVED to a
    // quarantine folder (never deleted), external evidence is acknowledged, and the boot lands in clean onboarding.
    // If that boot could not set it aside, lineage.lastFresh says why and the button re-arms. Two clicks, never one.
    const freshBtn = el('btn-lineage-fresh');
    if (freshBtn) {
      let armed = false;
      const freshFailed = last => '＋ could not start fresh — ' + String(last.error || 'the station service refused it') + (last.holder ? ' It is held by ' + last.holder + '.' : '');
      // the gate may open on a request that did not finish (a reload outran the poll below)
      if (status && lineage && lineage.lastFresh && lineage.lastFresh.ok === false) status.textContent = freshFailed(lineage.lastFresh);
      freshBtn.onclick = async () => {
        SFX.click && SFX.click();
        if (!armed) {
          armed = true;
          freshBtn.textContent = '✦ CONFIRM — START A NEW STATION';
          if (status) status.textContent = validCandidates.length
            ? '＋ a recoverable station exists above — START FRESH sets this workspace aside in a quarantine folder (nothing is deleted), including the sign-ins, channel bots and connectors it holds. Press again to confirm.'
            : '＋ nothing here is recoverable. START FRESH sets this workspace aside in a quarantine folder (nothing is deleted), including the sign-ins, channel bots and connectors it holds, and opens a new station. Press again to confirm.';
          setTimeout(() => { if (armed) { armed = false; freshBtn.textContent = '✦ START FRESH'; } }, 12000);
          return;
        }
        armed = false;
        freshBtn.disabled = true;
        if (status) status.textContent = '＋ closing the station browser…';
        try {
          const response = await fetch('/api/lineage/start-fresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
          const result = await response.json().catch(() => ({}));
          if (!response.ok || !result.ok) throw new Error(result.error || 'start-fresh request refused');
          if (status) status.textContent = result.desktopWillRestart
            ? '＋ station service restarting — the old station is set aside as it comes back, then your new station opens…'
            : '＋ restart StarNet — the old station is set aside as it starts, and this screen continues by itself';
          // poll until the respawned sidecar answers, then reload: boot re-runs every gate and, with the
          // evidence gone, lands on the first-run ceremony. A newer lastFresh is that boot's own word on the request.
          const timer = setInterval(async () => {
            try {
              const probe = await fetch('/api/lineage', { cache: 'no-store' });
              // #39: this poll used to swallow a 403 as "not ready yet" — but START FRESH's own restart mints a new token,
              // so the poll could never answer and the button greyed out forever after a SUCCESS. Harness now re-reads
              // the token and replays; the gate's refusal of this page's key that still gets here means only a reload can
              // reconnect, and the work is already done — reload once (the timer dies here, so it can never loop).
              if (gateRefusedPage(probe)) { clearInterval(timer); location.reload(); return; }
              const body = probe.ok ? await probe.json() : null;
              const next = body && body.lineage;
              if (!next) return;
              const last = next.lastFresh && Number(next.lastFresh.at) >= Number(result.requestedAt) ? next.lastFresh : null;
              if (next.priorInstallEvidence !== false && !last) return;   // the old service, still going down
              clearInterval(timer);
              if (next.priorInstallEvidence !== false && last.ok === false) {
                freshBtn.disabled = false; freshBtn.textContent = '✦ START FRESH';
                if (status) status.textContent = freshFailed(last);
                return;
              }
              // the sidecar door's half of the carry rule: an account link that could not be carried is said before the reload
              if (last && last.creditsLeftAside) {
                if (status) status.textContent = '＋ clean station ready — your account link could not be carried over, so it stayed with the old station. Link your account again; purchased credits stay on your account.';
                setTimeout(() => location.reload(), 6000);
                return;
              }
              location.reload();
            } catch (_) {}
          }, 1500);
        } catch (error) {
          freshBtn.disabled = false; freshBtn.textContent = '✦ START FRESH';
          if (status) status.textContent = '＋ could not start fresh — ' + String(error && error.message || error);
        }
      };
    }
    show('screen-lineage');
  }

  /* ---------- boot ---------- */
  // STARTUP IS WATCHED (gh#203): each step of init() names itself to BootGuard, which shows the step a startup that is
  // stuck or failed stopped at (and tells the desktop shell's startup.log). An id for the log, words for the screen.
  function bootStep(id, text) {
    try { if (typeof BootGuard !== 'undefined' && BootGuard && BootGuard.step) BootGuard.step(id, text); } catch (_) {}
  }
  async function init() {
    pageRecoveredByHost = takeRecoveryMarker();   // #181: read (and strip) the host's recovery mark before anything else
    // LAUNCH OVERLAP (11-30): the desktop window opens while its engine still boots; the scripts load meanwhile.
    // Nothing below asks the station anything before it answers promptly (a cold engine takes ~22 s, under STALL_MS).
    if (typeof window !== 'undefined' && window.__STARNET_ENGINE_READY__) {
      bootStep('engine', 'waiting for the local engine to start');
      await window.__STARNET_ENGINE_READY__;
    }
    bootStep('keys', 'reading your provider connections');
    if (Harness.init) await Harness.init();   // desktop: load the keychain "configured?" flag first
    bootStep('scripts', 'loading the rest of the station'); if (document.readyState === 'loading') await new Promise(done => document.addEventListener('DOMContentLoaded', done, { once: true })); bootStep('interface', 'setting up the station’s windows');   // the scripts below this one may still be loading: a module that is not there yet would be skipped without a word (no scheduled runs, return report or phone chats until a reload)
    if (typeof StationUI !== 'undefined') StationUI.init();   // applies saved theme/CRT settings, wires the bottom bar
    if (typeof Updates !== 'undefined' && typeof StationUI !== 'undefined') Updates.init({ notify: StationUI.notify, rerender: key => StationUI.invalidate(key, null, { fresh: true }) });   // the Update Center repaints next frame, its controls showing the new state

    /* EXTENSIONS AWAITING APPROVAL. Hooks and plugins are opt-in by design: an unapproved one is silently
       inert. That is the correct security posture and the worst possible UX if it is never surfaced — the
       Commander writes a hook, nothing happens, and there is nothing on screen that says why. So the gate
       announces itself through the SAME channel an agent's approval prompt uses (category 'needsApproval', so
       the existing mute honors it), and clicking lands directly on the tab that resolves it. Fire-and-forget:
       a station with no extensions is the common case and must stay completely silent. */
    (async () => {
      try {
        const [h, p] = await Promise.all([
          fetch('/api/hooks').then(r => r.ok ? r.json() : null).catch(() => null),
          fetch('/api/plugins').then(r => r.ok ? r.json() : null).catch(() => null)
        ]);
        const waiting = ((h && h.pending) || []).length + (((p && p.plugins) || []).filter(x => x && x.pending).length);
        if (!h || !p || typeof StationUI === 'undefined' || !StationUI.notify) return;   // a failed read says nothing either way
        if (!waiting) { if (StationUI.settleNotifs) StationUI.settleNotifs('extensions-pending'); return; }   // approved since: it leaves NEEDS YOU
        StationUI.notify(
          waiting + ' extension' + (waiting === 1 ? '' : 's') + ' awaiting your approval — click to review',
          'warn', 'needsApproval',
          { kind: 'needs', key: 'extensions-pending', go: { term: 'connectors', section: 'extensions' } }
        );
      } catch (_) { /* a station that cannot answer is a station with nothing to approve yet */ }
    })();
    Harness.api.get('/api/budget/status').then(st => EasyUsage.limitsLost(st)).catch(() => {});   // saved spending limits that could not be read: NEEDS YOU holds it until they are set again
    // (the title screen — RESUME / NEW STATION / the destructive NEW AGENT wipe — is gone; boot auto-resumes,
    //  see the three-way at the foot of init(). Re-entry is handled by reentry()/startCreation().)

    // data portability — the safety net for the localStorage-fragile agent. Export bundles nonsecret
    // starnet.* records + a memory snapshot into one file; import restores them on any browser.
    // (the prior-install gate has its own RESTORE BACKUP on the same file input, and #data-status is hidden while that gate
    //  is up: there the line also goes to the gate's own status, so a refused or failed restore is never only a beep)
    const dataStatus = m => {
      const n = el('data-status'); if (n) n.textContent = m || '';
      const gate = el('screen-lineage'), gateLine = el('lineage-status');
      if (m && gate && gateLine && gate.classList.contains('active')) gateLine.textContent = m;
    };
    el('btn-export').onclick = async () => {
      SFX.click(); dataStatus('exporting…');
      const r = await Backup.exportAll();
      dataStatus(r && r.ok
        ? r.line + ' — secrets excluded; ' + r.records + ' records' + (r.notes ? ' + ' + r.notes + ' memories' : '') + (r.groupsNote || '')
        : (r && r.line || 'export failed'));
    };
    const fileImport = el('file-import');
    el('btn-import').onclick = () => { SFX.click(); resumeWatch++; fileImport.value = ''; fileImport.click(); };
    fileImport.onchange = async () => {
      const f = fileImport.files && fileImport.files[0];
      if (!f) return;
      // ONE DOOR (second review): a restore replaces the save every other way in would resume. Never under a station that
      // already opened (the file chooser can outlast a WAKE that entered), never beside a WAKE still connecting; otherwise it
      // takes the door before the save is replaced (a RETRY still waiting on the station stands down) and holds WAKE and
      // RETRY until the restored save has re-entered (third review: through its re-entry's own question to the station, not
      // only the import). One restore at a time: a second backup picked meanwhile is not started.
      if (el('screen-game').classList.contains('active')) return;
      if (restoring) { dataStatus('a backup is still being restored — wait for it to finish'); SFX.bad(); return; }
      if (waking) { dataStatus('the station is still connecting — wait for it to finish, then pick the backup again'); SFX.bad(); return; }
      doorSeq++;   // the restore takes the door (this also ends RESUME's own asking: the watch holds a ticket)
      restoring = true;
      let r;
      try { r = await Backup.importFile(f); }
      catch (e) { r = { ok: false, error: (e && e.message) || 'the backup could not be read' }; }
      // bad(), not a bespoke error() — that cue never existed, so the `&&` guard silently swallowed
      // the only audible signal a restore had failed. bad() is the station's negative-outcome voice.
      if (!r.ok) {
        restoring = false;
        dataStatus('import failed — ' + r.error); SFX.bad();
        // a RETRY this restore overtook may have left its veil up: settle the screen the way that RETRY would have (only
        // then: a restore that failed on RESUME, or on the prior-install gate's own RESTORE BACKUP, stays where it was)
        if (el('screen-boot').classList.contains('active')) reentry();
        return;
      }
      SFX.boot();
      const mem = (typeof r.memoriesRestored === 'number') ? r.memoriesRestored
        : (r.memories ? r.memories + ' in file' : 0);
      const restoredLine = 'restored ' + (r.agentName || 'agent') + ' — ' + (r.records == null ? r.keys : r.records) + ' records'
        + (mem ? ' + ' + mem + ' memories' : '')
        // a memory the Commander forgot is not resurrected by an old backup (Memory Core › declined can restore it)
        + (r.memoriesForgotten ? ' · ' + r.memoriesForgotten + ' forgotten ' + (r.memoriesForgotten > 1 ? 'memories' : 'memory') + ' left out' : '') + (r.groupsNote || '');
      dataStatus(restoredLine);
      gateActive = false;
      // resume straight into the restored agent (or its RESUME screen if creds are still missing); WAKE and RETRY stay held
      // until that re-entry has landed, so neither can resume the save this restore just replaced. A second backup refused
      // meanwhile wrote "still being restored": once this restore is done the line says what it restored again.
      try { await reentry(); } finally { restoring = false; dataStatus(restoredLine); }   if (r.groupsNote && el('screen-game').classList.contains('active')) StationUI.notify(r.groupsNote.slice(2), 'info', undefined, { kind: 'result' });   // the station opened over that line; the bell keeps it
    };

    // FORWARD-VERSION GATE (P0.3), step 1 — the LOCAL cache. Save.load() returns null for a future save (so no
    // call site can adopt/re-save it), which would otherwise look like "no save" here and fall through to a fresh
    // create that clobbers the newer save on first persist(). Check the honest status BEFORE reconcile and stop:
    // the gate returns without ever touching the stored doc.
    // THIS WINDOW'S CRASH JOURNAL first (cloudsave openJournal, save-latch-kill): the local save read below is this window's
    // own — a dead window's it continues, never another live tab's — and every other dead window's unsent work is merged in
    bootStep('journal', 'opening this window’s save journal');
    try { if (typeof CloudSave !== 'undefined' && CloudSave.openJournal) await CloudSave.openJournal(); } catch (_) {}
    bootStep('save', 'reading your saved station');
    const localStatus = Save.loadStatus ? Save.loadStatus() : { status: (Save.load() ? 'ok' : 'none'), version: 0 };
    if (localStatus.status === 'future') { showFutureSaveGate(localStatus.version); return; }

    if (typeof CloudSave !== 'undefined') CloudSave.installUnloadFlush();
    const localDoc = localStatus.doc !== undefined ? localStatus.doc : Save.load();
    const saved = (typeof CloudSave !== 'undefined') ? await CloudSave.reconcile(localDoc) : localDoc;
    // FORWARD-VERSION GATE (P0.3), step 2 — a durable REMOTE from a newer build. reconcile() refuses to adopt it
    // into the cache and hands back a future-save sentinel instead of a resumable doc. Same hard stop: gate, return,
    // nothing persists.
    if (typeof CloudSave !== 'undefined' && CloudSave.isFutureSentinel && CloudSave.isFutureSentinel(saved)) {
      showFutureSaveGate(saved.version); return;
    }
    // SAVE-UNKNOWN GATE — no local cache and the durable side could not be read. NEVER fall through to the
    // first-run ceremony on an unproven "no save"; hold at the reconnecting gate until the sidecar answers.
    if (typeof CloudSave !== 'undefined' && CloudSave.isUnknownSentinel && CloudSave.isUnknownSentinel(saved)) {
      showSaveUnreachableGate(saved.reason); return;
    }
    // EL-11 FIX 2/3 — the sidecar's save store quarantined a damaged durable save, or restored one from .bak.
    // The user must LEARN that (reconcile()'s pull captured the persisted marker). Two honesty tiers:
    //   • no usable save anywhere + an unrecoverable quarantine → BLOCKING disclosure BEFORE any genesis ceremony;
    //   • a usable save exists (local cache intact / .bak recovery) → one non-blocking notice after boot, then ack.
    const recovery = (typeof CloudSave !== 'undefined' && CloudSave.recoveryNotice) ? CloudSave.recoveryNotice() : null;
    if (recovery && recovery.kind === 'quarantined' && !(saved && saved.agent)) {
      showSaveRecoveryGate(recovery); return;
    }
    if (recovery) {
      const line = (recovery.kind === 'recovered')
        ? 'Recovered your save from its backup copy — the main save file was damaged. Nothing to do; this is just the honest record.'
        : 'The durable backup of your save was damaged and could not be recovered — a copy was kept at ' +
          (recovery.quarantinedTo || 'the workspaces folder') + '. Your local save is intact and is re-seeding the backup now.';
      // after the station is up (resume/connect below) so the notice lands in the real NOTIFICATIONS record.
      setTimeout(() => {
        try { if (typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify(line, recovery.kind === 'recovered' ? 'warn' : 'bad'); } catch (_) {}
        try { if (typeof CloudSave !== 'undefined' && CloudSave.ackRecovery) CloudSave.ackRecovery(); } catch (_) {}
      }, 1500);
    }
    // A REOPENING WINDOW'S UNSENT SAVE WAS MERGED into the station file (cloudsave reconcile → POST /api/save/adopt): say so
    // once, with where the copies from before the merge are kept. Never claims more than the station's answer.
    const merge = (typeof CloudSave !== 'undefined' && CloudSave.mergeNotice) ? CloudSave.mergeNotice() : null;
    if (merge) setTimeout(() => { try { if (typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify(mergeNoticeLine(merge), 'warn'); } catch (_) {} }, 1500);
    // ANOTHER WINDOW SAVED PAST THIS ONE while it is open (cloudsave `merging`): its saves are merged into the station file from
    // then on. Said once, and every change the station could not take is named once, with where this window's save is kept.
    if (typeof CloudSave !== 'undefined' && CloudSave.onMerged && !mergeListenerWired) {
      mergeListenerWired = true;
      CloudSave.onMerged(note => { try { if (typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify(mergeNoticeLine(note), note && note.lost && note.lost.length ? 'bad' : 'warn'); } catch (_) {} });
    }
    // a window's refused save left on the station may hold sessions this station lacks: offer them back once it is up
    // (held in 0.14.0; back in 0.14.1 — a copy the station could not read this instant is never settled as empty, and
    // "Not now" stays the review's watermark: no copy saved at or before the declined one is offered again)
    if (saved && saved.agent) setTimeout(() => { try { if (typeof StationUI !== 'undefined' && StationUI.offerPreservedSaves) StationUI.offerPreservedSaves(); } catch (_) {} }, 2500);
    // restore the provider BEFORE the credential check so a codex agent (tokens server-side) jumps straight
    // in after a wipe/origin-reset instead of being misrouted to an OpenRouter key prompt.
    if (saved && saved.agent) migrateLegacyReasoning(saved);   // before any saved effort reaches the wire (0.12.5 reasoning migration)
    if (saved && savedStationProv(saved) && Harness.setProv) Harness.setProv(savedStationProv(saved));
    if (savedStationEffort(saved) && Harness.setReasoningEffort) Harness.setReasoningEffort(savedStationEffort(saved));
    if (saved && saved.agent) {
      // AUTO-RESUME: a saved station goes STRAIGHT back into the world when creds are available — an OpenRouter
      // key in hand, the desktop keychain holds one (configured, incl. the DEV fast-path), OR the Codex provider
      // (OAuth tokens live server-side; a missing/expired one surfaces as a run error that prompts re-sign-in).
      // NEVER gate reaching the floor on the model catalog: listModels() proxies a LIVE external OpenRouter fetch
      // and if that is slow/blocked, awaiting it here strands boot on the connect screen forever (the seeded DEV
      // shoot regression). The catalog is cosmetic for resume (dropdown/pricing/context gauge), so fire it in the
      // BACKGROUND and enter the station immediately — pricing fills in a beat later, the floor never waits.
      bootStep('readiness', 'waiting for the station to confirm your AI provider');
      const canResume = await savedCanResume({ onPending: bootVeilLine });   // waits out a verdict the station is still working out (11-17)
      if (canResume) {
        if (Harness.getProv && Harness.getProv() !== 'codex' && Harness.listModels) { Promise.resolve(Harness.listModels()).catch(() => {}); }
        bootStep('station', 'opening the station');
        resumeInto(saved); return;
      }
      // saved station, but the credentials are gone (cache/origin wipe). RESUME-mode recovery screen: a banner,
      // the model pre-filled, identity locked read-only — the agent is preserved, only the brain re-connects.
      // Here the model dropdown DOES want the catalog, but bound the wait so a hung network can't strand the
      // recovery screen either — a timeout just yields an empty dropdown the Commander can still type a slug into.
      bootStep('models', 'loading the model list');
      if (Harness.getProv && Harness.getProv() !== 'codex' && Harness.listModels) await Harness.listModels();
      // the station's first answer after a silent boot can land READY while the catalog loads: then it resumes, never RESUME
      if (Harness.configured && Harness.configured()) { bootStep('station', 'opening the station'); resumeInto(saved); return; }
      bootStep('resume', 'opening the RESUME screen');
      resumingSaved = saved;
      show('screen-connect'); initConnect(saved.agent.name, true, saved.agent);
      return;
    }
    bootStep('first-run', 'opening the first-run screens');
    // A definitive empty active save is not automatically a first run. If the host proves prior-install
    // lineage elsewhere, hold in read-only Recovery Mode. This check is immediately before showSplash(), so
    // every onboarding path is structurally dominated by it.
    const lineage = (typeof CloudSave !== 'undefined' && CloudSave.lineage) ? CloudSave.lineage() : null;
    if (lineage && lineage.priorInstallEvidence === true) {
      showPriorStateGate(lineage); return;
    }
    // #181: a page that came back while a wire test was running returns to its connect screen with the choices it had
    const draft = takeWakeDraft();
    if (draft) { startCreation(); if (document.getElementById('screen-connect')) restoreWakeDraft(draft, pageRecoveredByHost); return; }
    // FIRST RUN (no save) — the key-art boot splash, then PRESS ANY KEY → CREATE YOUR OVERSEER.
    showSplash();
  }
  /* STARTUP IS WATCHED (gh#203). init() was called bare: a step that threw, or waited on something that never answered,
     left the boot screen on "establishing local uplink" for good, with nothing on screen and nothing in startup.log after
     the page-boot line (sent before startup runs). BootGuard now watches it: a throw shows the startup card at once with the
     error's type, file and line; a step that outlives every wait startup allows shows it naming that step (and takes it away
     if the step finishes after all); the desktop shell logs how startup ended. A page whose BootGuard did not load (its own
     banner cannot say so) still logs a startup that throws. */
  {
    const started = init();
    if (typeof BootGuard !== 'undefined' && BootGuard && BootGuard.watchStartup) BootGuard.watchStartup(started);
    else started.catch(e => { try { console.error('[startup] the station did not start', e); } catch (_) {} });
  }

  // crewCount: the live crew size (hero + summoned minds) — read by the quest log's station arc.
  // agentName/heroId (G1b): the station-quest generator names the acting agent from the LIVE roster
  // (never an id in the UI) and keys its standing candidates against the focused hero.
  // currentAgent/agents/applyConfig (slash-plan): the slash-command suite reads/writes the live roster
  // and per-agent config (/agents, /model, /personality, …).
  return { show, refreshUsage, persist, pushRoster, refreshRail: renderRail, sessionDisplayName, openWorkstream, focusAgent, waitingSessionOf, launchRecipe, summonAgent, summonForRequest, crewCount: () => agents.size,
    resumeReask,   // gh#203: a key the terminal saved (stationcommands provider.key) re-paints the RESUME banner from the station's answer
    tierModelFor,   // org P22 fix: the bay's MODEL helper names a SETTINGS tier pin instead of promising a copy
    leanTierModelFor,   // W3.4: the summon card names the tier model a lean summon preselects (null while the switch is off)
    // a team.spawn clone ('sub-<id>', never on the roster) is a HELPER: its raw id was the name on its approval card and NEEDS
    // YOU once its ask could outlive the lead's turn (live walk 2026-10-14); the sidecar says "a helper" for it too
    agentName: id => { const a = agents.get(id); return a ? (a.name || a.id) : (/^sub-/.test(String(id || '')) ? 'HELPER' : null); },
    // WORK LINES: a downstream stage runs as ANOTHER agent, so the chat host needs THAT agent's composed
    // prompt — never the focused one's. Read-only; null for an id that is not on the live roster.
    systemFor: id => { const a = agents.get(id); return a ? (a.systemPrompt || '') : null; },
    heroId: () => (agent ? agent.id : 'agent'),
    currentAgent: () => agent,
    agents: () => liveAgents().map(serializeAgentLite),
    selectAgent: selectAgent,   // COMMS top-bar agent selector: switch to (or mint) a workstream bound to agentId
    // PER-AGENT THREADS: the CREW roster narrows the SESSIONS rail to one agent (same id again / null = all); CREW ORDER: the rows' drag reorders it
    filterRailByAgent: setRailAgentFilter, reorderCrew, railRowState, sessionMenu: openWsMenu, railHasAgent, railRunRows, railPendingIds, railReceipt, railExcerpt, railRelTime, setRailView,
    showNeedsYou: showNeedsYou,   // station.show 'needs-you' (app/places.js)
    // NEEDS YOU lives in the SESSIONS view only: needsyou.js reads this before it shows its block (a build landing, a STEP-IN,
    // a dismiss from NOTIFICATIONS re-render it from any view, and must never un-hide it above PROJECTS)
    railView: () => railView,
    railAgentFilter: () => railAgentFilter,
    // NEEDS YOU names a group chat that waits on you by the SAME line its session row reads ("ULTRON, CYPHER +3")
    railAgentLine,
    // THE POST-SUMMON DESK STEP, owned by the session (chat.js maybeDeskPrompt): the read that decides whether a
    // stream still owes its agent a workstation, and the door its chip opens (BUILD MODE, armed on WORKSTATIONS).
    needsWorkstation: needsWorkstation,
    openDeskPlacement: openDeskPlacement,
    openRecipes: () => openDeployBay('recipes'),   // WORK › MY WORK › RECIPES tab (stationui FAMILIES)
    openSummonBay: openSummonBay,   // adaptive-recruitment beat: accepting the recruit nudge deep-links into the bay's summon flow
    openClassDossier: openClassDossier,   // intent-offer beat: accepting a class offer opens the bay ON that class's dossier
    openRecipeLaunch: openRecipeLaunch,   // routine-nudge beat (lane D): accepting deep-links into the recipe's SCHEDULE IT form
    applyConfig: applyAgentConfig,
    // Model-facing edits wait for the same roster write used by the Dossier UI.
    configSynced: () => lastRosterPush,
    // The live WorldModel station, for model-facing READS of the floor (station.layout). Readers never mutate it.
    station: () => station,
    setApproval: setAgentApproval,
    setExecutionProfile: setAgentExecutionProfile,
    setStationProvider: setStationProvider,
    // station.control (the lead changes the station for the Commander): the Dossier CONFIG card's own setters and the
    // session rail's ⋯ menu, so a change asked for in chat takes the exact path the buttons take
    agentConfig: { setModel: setAgentModelPin, setPersona: setAgentPersona, setName: setAgentName, setSkin: setAgentSkin, setWorkshop: setAgentWorkshop, deleteAgent: deleteAgent },
    sessionControl: { rename: renameSession, pin: pinSession, archive: archiveSession, remove: removeSession } };
})();
