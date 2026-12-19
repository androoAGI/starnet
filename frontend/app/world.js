/* STARNET — world.js : the LIVE station the agent lives inside.

   Renders the player-built WorldModel station (multi-room) with the generalized
   procedural bake (stationbake.js), under a pan/zoom camera. The agent has a
   workstation in its spawn room and ACTUALLY WALKS the rooms + corridors — pathing
   through doors via the model's BFS path() — to reach its seat when given a task,
   then wanders the whole reachable station when idle. Edits made in BUILD MODE build mode
   re-bake the world live (the agent re-homes if the floor under it is reclaimed).

   Coordinate frame: everything here is in the bake's LOCAL tile frame (tile*TILE px);
   the camera maps local→screen. The WorldModel's world/local offset is handled inside
   projectGeometry(); when the station grows north/west the origin shifts and the agent
   is translated to stay put. */
'use strict';

const World = (() => {
  const sceneRenderer = typeof WorldRenderer !== 'undefined' ? WorldRenderer.create({ night: true }) : null;
  let shadowReceiverGeo = null, shadowReceiverPath = null;
  let propShadowLayer = null;
  let T = 12;

  /* ---------- station + bake cache ---------- */
  let station = null, geo = null, cache = null, geoDirty = true, bakeDirty = true, unsub = null;
  let bakeEditPending = true;   // STATIC BAKE: a station edit since the last derive changed what the bake draws
  let desk = null, seat = null, blocked = new Set();   // desk footprint (local tiles) blocks pathing
  let deskPropId = null, deskFace = 'north';           // set when the hero's desk is a PLACED workstation prop assigned to it (its id + the seat's facing)
  let convey = null;   // live conveyor transport sim (boxes riding the belts)
  let ghost = null;    // GHOST PROJECTION (guided workflows Phase 3): its own dedicated engine — never mixes with convey
  let junctions = null;   // splitter/merger/filter routing overrides keyed by tile (rebuilt on geo change)
  let routingPlan = null;                        // compiled RoutingPlan (Pipeline) — drives junctions + the sidecar dispatch
  let beltLiveSet = null;                        // { "x,y": true } belt tiles on a complete INTAKE→bound-BAY route (energized render)
  let beltTileSet = null;                        // Set("x,y") of every belt tile (hover hit-test; rebuilt with the plan)
  let routeTagCache = null;                      // tileKey -> {text, ok} composed hover route tag (invalidated on recompile)
  let hoverBeltTile = null;                      // belt tile under the cursor (hover-glance route tag), or null
  let hoverOutbox = null;                        // stacked OUTBOX under the cursor (hover-glance "N TO REVIEW" tag), or null
  let hoverDesk = null;
  let hoverCap = null;                           // ORG P33: a capability prop under the cursor ({ p, text }) — its GLANCE nameplate, or null
  let routingNags = null;                        // [{x,y,w,h,label,warn}] in-world callouts mirroring the compiler's errors
  let nagLabelBoxes = [];                        // where drawRoutingNags laid its labels last frame (world px) — WOULD-captions yield to them
  let firstShipPulse = null;
  let feedState = { known: false, fed: true };   // server-proven "something feeds the intake" truth (channels/cron); fed=true until proven otherwise
  let startFacts = null;                         // …and the server's own answers it was read from ({ chans, cron, lt }) — what starts ONE line (WorkflowLine.lineStarts)
  let feedNagOn = false;                         // a NO FEED nag is showing → the intake becomes clickable (→ CHANNELS)
  let selectedRoutingTile = null;                // explicit canvas selection; full routing instructions never open on hover

  /* ---------- canvas + camera ---------- */
  let cv, ctx, raf = 0, last = 0, fnow = 0, running = false, ro = null, listenersBound = false;   // listenersBound: init() can run again per new agent — bind canvas/window/doc handlers + the SSE bridge ONCE
  // live-tunable CRT knobs — drawCRT/drawGlows read these every frame so the dev CRT LAB
  // (crtlab.js, dev-gated) can tune them live. These ARE the shipped defaults: bold scanlines,
  // fade off, faint lamp shimmer — the look dialed in and signed off via the lab (2026-06-30).
  /* APERTURE (2026-07-27) — `vig` and `over` govern how much of the panel the picture actually gets, and are
     independent of `curve` (which only decides how hard it bows).
       vig  — strength of the in-canvas radial vignette, 1 − vig·r². This is the DOMINANT darkener of the feed:
              r=1 at the edge midpoints and √2 at the corners, so the shipped 0.55 cut the edges to 45% and
              clamped the corners to literal ZERO, long before any CSS glass was composited on top. Lowering it
              is what actually gives the border back.
       over — output overscan. The warp's inverse ro = rs·(1 − k·rs²) has a maximum reach of (2/3)/√(3k) = 1.283
              at k=0.09, but a rect's corner sits at √2 = 1.414 — so those pixels had NO source to sample and
              both paths hard-filled them black. That is the rounded-oval crop, not a soft vignette. Dividing
              the output radius by ≥ √2/1.283 = 1.103 brings the corners back inside the domain; 1.12 leaves
              margin. The cost is ~11% of edge content, never any change to the curvature.
     Both feed the GL path and the CPU LUT path IDENTICALLY — drawCurveGL's probe compares the two and defects
     to CPU on divergence, so they must never drift apart. */
  const CRT = { scan: 0.38, pitch: 1, fade: 0.25, glow: 0.13, curve: 0.09, vig: 0.30, over: 1.20, dust: 0.5, aberr: 0.2, grain: 0.16, bloom: 0.25, emit: 0.9, mask: 0, bleed: 0, roll: 0 };   // 2026-09-03 'old TV' pass (Andrew: "90s Bandersnatch vibes"): pitch-2 lines, an RGB phosphor mask, colour bleed, more bow + vignette, a faint rolling sync bar. mask/bleed/roll = drawCRT   // bloom = phosphor bloom strength (drawBloom) · emit = prop light-source strength (drawPropLights)
  CRT.film = 0;
  if (typeof WorldRenderer !== 'undefined' && WorldRenderer.enabled()) Object.assign(CRT, WorldRenderer.PHOSPHOR);
  let _warpCv = null, _warpCtx = null;   // the barrel-warp snapshot buffer — see drawCurve()
  let _lut = null, _lutKey = '', _outImg = null;   // CPU per-pixel barrel-warp inverse-map LUT + output buffer — see buildLUT()/drawCurveCPU()
  let _gl = null, _glc = null, _glProg = null, _glTex = null, _glKLoc = null, _glAberrLoc = null, _glVigLoc = null, _glOverLoc = null, _glReady = false, _glFailed = false;
  let _glProbeOk = false, _glProbeTries = 0, _glProbeSkip = 0, _glProbeClean = 0, _glProbeCv = null;
  let _glSharpLoc = null, _glInvWLoc = null, _glInvHLoc = null, _glPostLoc = null, _glNightLoc = null, _glTexW = 0, _glTexH = 0, _glPostDone = false, _glGraded = false, _scanPat = null, _scanPatKey = '', _maskPat = null, _maskPatKey = '';
  function glContextLost(gl) {
    try { return !!(gl && typeof gl.isContextLost === 'function' && gl.isContextLost()); }
    catch (_) { return true; }
  }
  function abandonCurveGL(reason) {
    if (!_glFailed) console.warn('[crt] ' + reason + ' — switching to CPU fallback');
    _glFailed = true; _glReady = false; _glTexW = _glTexH = 0; _glPostDone = false;
    if (_glGraded) { _glGraded = false; try { if (cv && cv.classList) cv.classList.remove('stage-gl-graded'); } catch (_) {} }
    return false;
  }
  // whole-frame per-channel means via a 16×16 GPU downscale (~1KB readback) — the probe's sampler.
  // The downscale is a chain of exact 2:1 bilinear halvings (each one a true 2×2 box average on every
  // backend), never one big drawImage: a single ~45:1 step POINT-samples, so scanlines, grain and fine
  // material texture alias into a biased reading that differs between the raw and the warped frame.
  // (2026-09-23: that alias read a healthy warp as +27% brighter — true means moved +3% — tripped the
  // "implausible magnitude" check and pinned whole sessions to the CPU warp at half frame rate.)
  function probeMeans(src) {
    if (!_glProbeCv) _glProbeCv = [];
    const fit = n => { let s = 16; while (s * 2 <= n) s *= 2; return s; };
    let w = fit(src.width), h = fit(src.height), from = src, fw = src.width, fh = src.height, level = 0, pctx = null;
    for (;;) {
      let c = _glProbeCv[level];
      if (!c) { c = _glProbeCv[level] = document.createElement('canvas'); }
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      pctx = c.getContext('2d', w === 16 && h === 16 ? { willReadFrequently: true } : undefined);
      pctx.imageSmoothingEnabled = true;
      pctx.clearRect(0, 0, w, h); pctx.drawImage(from, 0, 0, fw, fh, 0, 0, w, h);
      if (w === 16 && h === 16) break;
      from = c; fw = w; fh = h; w = Math.max(16, w / 2); h = Math.max(16, h / 2); level++;
    }
    const d = pctx.getImageData(0, 0, 16, 16).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    const n = d.length / 4;
    return [r / n, g / n, b / n];
  }
  let _scanCv = null, _scanKey = '';    // cached SOFT-scanline tile canvas (rebuilt only when scan/pitch/dpr change) — see scanCanvas()
  let _grainCv = null, _grainPat = null;   // cached film-grain noise tile + pattern — see grainPattern()/drawCRT()
  let scale = 2, panX = 0, panY = 0, fitNeeded = true;
  let fitW = 0, fitH = 0;   // canvas size the last fitCamera() framed against — a fit on a hidden/degenerate stage doesn't count as a real view
  const MINZ = 0.5, MAXZ = 6;
  const clampz = (v, a, b) => v < a ? a : v > b ? b : v;
  let drag = null, hoverAgent = null, onClick = null, onArcade = null, onOutbox = null, onMissionBoard = null, onTrophyCase = null, onPluginTerminal = null, onBayAssign = null, onIntakeFeed = null, onIntakeSample = null, onDesk = null, onGear = null, wakeAt = 0;
  let camLerp = null;   // {scale,panX,panY} target — a gentle one-on-one framing for voice conversations
  let arrivalScene = null;
  let meetingStage = null;   // full-size stage through the newborn's interview only
  let wakeDark = 0, wakeDarkTarget = 0, awakeFrozen = false;   // the AWAKENING: a darkness veil that lifts to first light, + a freeze so the newborn holds still during its first meeting
  let camAnim = null;                                          // {fromS,toS,fromX,toX,fromY,toY,t,dur,ease,onEnd} — a scripted awakening camera move
  /* FOLLOW-LOCK + IDLE CINECAM (the GTA-style idle camera). camLock is a CONTINUOUS follow of one body —
     source 'session' = the Commander selected that agent's session (explicit intent, engages immediately);
     source 'cine'    = the idle auto-director cast the shot itself after a hands-off spell.
     Either way ANY user camera input (wheel zoom / drag pan / canvas click) releases the lock instantly and
     re-stamps camUserAt; the director may only take the camera back after cineIdleMs of true hands-off. */
  let camLock = null;                  // {id, sc, source:'session'|'cine'} — the followed body + its target zoom
  let camUserAt = 0;                   // last USER camera act (performance.now clock) — the cinecam idle clock
  const CINE_IDLE_MS = 120000;         // hands-off threshold before the auto-director may take the camera (2 min)
  const CAM_SETTLE_PX = 0.25;          // a follow-lock axis this close to its target (device px) lands ON it — see CAMERA SETTLE in frameBody
  let cineIdleMs = CINE_IDLE_MS;       // live threshold (setCinecamIdle lets DEV/verify shrink it — never shipped-UI-tunable)
  let cineHoldUntil = 0;               // director: when the current shot may be re-cast
  let cineWalkAt = 0;                  // last time the director's subject was actually WALKING (movement grace before a cut)
  let sparkAt = 0, bornAt = 0, dawnAt = 0, truthPulseAt = 0;   // ignition spark / color-into-being / dawn-bloom / per-truth-flare timestamps
  let floodAt = 0, floodEndAt = 0, floodStreams = null;        // THE FLOOD: screen-space data-cascade — start / collapse-trigger / seeded streams
  let firstWakeDone = false;                                   // FIRST LIGHT: once-per-page-life latch — the wake ritual fires at most once (a re-bake/refit never resets it)
  let floorLiveAt = 0;                                         // when this page's world started running — the boot-quiet window the spawn WELCOME waits out (a roster replay spawns every body at once)
  let kindleArmed = false, kindleP = 0, kindleHolding = false, kindlePeak = 0, kindleDone = null;   // THE KINDLING: the user HOLDS to wake the dormant mind; their attention fills kindleP (0..1) → ignition
  // THE VOID backdrop (dense parallax starfield + nebulas) lives in spacebg.js (SpaceBG.draw),
  // shared with BUILD MODE (build.js) so entering/exiting build mode never jumps the sky.

  /* reduced-motion (the warroom honesty floor): heavy motion — pulses/blinks — goes steady when the OS
     asks for less motion. Live-read so a runtime setting change is honored without a reload. */
  const _rmq = (typeof window !== 'undefined' && window.matchMedia) ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const reduceMotion = () => !!(_rmq && _rmq.matches);

  /* ---------- agent + crew ----------
     `agent` is the HERO (crew[0] conceptually): the active agent, with the full state machine — walking,
     awakening, novelty, glances, couch lounging. `crew` is the EXTRA bodies: the OTHER agents bound to BAY
     props, rendered as LIGHT static figures standing at their bays (no pathing/AI — they just receive work
     and light up). Empty crew === today's exact single-agent world; every crew code path is gated so the
     hero behaves byte-for-byte as before. The crew is derived from the RoutingPlan's bays (syncCrewFromPlan). */
  let agent = null, activity = 'idle';
  // B1 (crew-sentience): module-level "current actor" pointer for the reusable sentience engine.
  // DEFAULTS to the hero `agent`; the hero tick runs with self===agent so its path is byte-identical.
  // B2 will temporarily repoint `self` to each crew body, then UNCONDITIONALLY restore self=agent.
  // Engine-core fns read/write the current body via `self.`; hero-identity refs stay on `agent`.
  let self = agent;
  let crew = [];
  // Stage 2 (orchestration): a lead→worker handoff is WATCHABLE — boxes that fly from the lead body to a worker
  // body when the lead delegates. delegateLead/delegateCall track the open team.dispatch window (tool_call→result)
  // so a worker run that starts inside it animates; both are driven purely by existing agent.* bus events.
  const handoffBoxes = [];
  // SUMMON LINES: a delegation stays visible for as long as the worker's run lives — a floor link from the lead
  // body to the worker body (who started whom), a pulse down it on start, the result riding it home on end.
  // Driven only by the same handoff() calls (team.dispatch window + agent.run.start/end), so it can't outlive a run.
  const summonLinks = [];
  // ACTIVITY TAGS: what each live run is doing, read off the bus — its task in words (the lead's settled Task Brief /
  // a worker's dispatch thread), the tool in flight and its target (agent.tool_call argsSummary), and the cost the
  // sidecar REPORTED (cost.estimate / agent.cost; nothing shown until one arrives — an unreported cost is unknown,
  // never $0). One per run, right above the body; it carries the run clock, so the RUN / ▸ TOOL tags stand down for it.
  const PLATES_ON = true;
  const plateByAgent = new Map();
  let delegateLead = null, delegateCall = null;
  // G4 feature 1 — APPROVAL WALK-AND-WAIT. When a HERO run blocks on a permission.prompt the body stops
  // working, stands, and walks to a wait anchor (airlock → mission board → own desk, resolved honestly from
  // the live floor via WaitAnchor) where it visibly WAITS with an "AWAITING APPROVAL" tag. permission.response
  // clears it: the run genuinely resumes (approve) or ends (deny) server-side, so the body returns to its desk
  // and the ongoing/finished run drives activity as usual. awaitPrompt is the live prompt; awaitAnchor is the
  // resolved wait tile; awaitArrived latches once the body reaches it (drives the waiting pose + tag).
  let awaitPrompt = null, awaitAnchor = null, awaitArrived = false;
  // G4 feature 2 — AUTOJOB PIN-TO-BOARD. When the pending-proposal count RISES, the hero (when idle & free)
  // walks to the MISSION BOARD and plays a brief pin flourish, then returns to its business — the walk-and-pin
  // plays once per proposal (keyed to the count high-water mark). pinnedCount is that mark; pinFlourishAt drives
  // the amber pin-burst render; pinTargetTile is the board approach tile the agent walks to.
  let pinnedCount = 0, pinFlourishAt = -1e9, pinTargetTile = null, pinCheckAt = -1e9;
  // TIER D · D5 — THE OVERSEER OVERSEES. The hero (`agent`, the station's OVERSEER — no separate overseer body
  // exists in-world) reads as a supervisor: (2) a rare walk to the MISSION BOARD to survey the queue when it is
  // non-empty (goal 'post', modeled on the 'pin' beat above); it ARMS the D2 station budget on fire but is not
  // itself damp-gated (crewBeatDamp is a no-op for the hero by J1 parity design). `postCd` is its
  // per-hero cooldown; `postTargetTile` the board approach tile it walks to. Beats (1) inspection-rounds and
  // (3) queue-aware idle bias ride existing machinery (maybeRounds / decideIdle) and need no new module state.
  let postCd = 0, postTargetTile = null;
  // (G4.3 "Meeseeks" helper sprites REMOVED 2026-07-30 on Andrew's order — the flickering cyan bar that
  //  hovered beside the lead and rode along when it walked read as floating garbage, not as a helper. The
  //  world draws NO floating marker for background sub-agents; the LIVE HELPERS panel (server-truth
  //  /api/subagents) remains the one honest readout. Do not rebuild a follower sprite for this.)
  // AGENT GROWTH HUD: per-agent Xp.compute() snapshots pushed in by XpStore (drives the hero name-tag "Lv N"
  // chip and any body's gold level-up ripple). The station headline lives in the top-bar STATION chip.
  let xpAgent = null, levelUpAt = 0;
  const xpByAgent = new Map();
  const CREW_COLORS = ['#5ad0ff', '#ff8a5a', '#7df08a', '#e0a0ff', '#ffd45a', '#5affd0', '#ff6a9a'];
  const crewColor = aid => CREW_COLORS[U.hash('' + aid) % CREW_COLORS.length];
  const footOf = (lx, ly) => geo && geo.footPoint ? geo.footPoint(lx, ly) : ({ x: lx * T + T / 2, y: ly * T + T - 1 });
  const tileOf = (px, py) => ({ x: Math.floor(px / T), y: Math.floor(py / T) });
  // Keep the logical foot on the walkable approach, even while sitting in a solid Pod Chair.
  function workPod(b) {
    if (!b.sitting || b.seated || b.usingProp) return null;
    const s = DeskSeats.operator(b);
    return s && bodyAtWorkstationSeat(b,s) ? s.pod : null;
  }
  const bodyPosX = b => b ? (b.seated ? b.seatPx : workPod(b)?.px ?? b.px) : 0;
  const bodyPosY = b => b ? (b.seated ? b.seatPy : workPod(b)?.py ?? b.py) : 0;
  const rposX = () => bodyPosX(agent), rposY = () => bodyPosY(agent);

  /* couch seat reservation (multi-agent seam): "propId:slot" of every taken seat. One agent drives
     world.js today, so this holds at most its own claim — but it's the shared occupancy a second
     agent would consult to take a different cushion (or a different couch). */
  const occupiedSeats = new Set();

  /* ---------- awareness & curiosity ----------
     novelty = freshly placed things the agent should wander over and inspect; seen* track what the
     agent has already taken in (null until the first geo is observed, so a fresh station doesn't
     trigger a boot-time inspection storm). Curiosity remarks are short, apostrophe-free, and only
     ever spoken when no real message bubble is live. */
  let novelty = [], seenProps = null, seenBelts = null;
  let propFoot = new Map();         // id -> {x,y,w,h} of last-seen props, so a REMOVAL knows WHERE it stood (for mourning)
  let pendingMourn = null, mournCd = 0;   // a fond spot was just emptied -> go stand where its thing used to be (grief)
  const NOVELTY_MAX = 4;
  let lastSelfTalk = -1e9;          // global self-talk cooldown — bubbles stay rare, honest thoughts (never a monologue)
  const seenCount = new Map();      // habituation: how many times a prop-id / belt-tile has been studied (novel -> familiar)
  /* ...and how it FADES again (2026-08-08 idle-life pass). Habituation only ever climbed, and planPOI
     drops any prop studied 4+ times, so after ~10 minutes of watching, every machine on the floor was
     permanently "furniture" and the ambient-curiosity beat had nothing left to pick — the station went
     inert exactly when a viewer had settled in to watch it. Interest now decays one step every
     FORGET_MS, so a thing ignored for a while becomes worth a second look. */
  const FORGET_MS = 150000;
  let forgetAt = 0;
  /* ---------- THE CONVEYOR IS NOT A SPECTATOR SPORT (2026-08-17, Andrew: "they all go to the conveyor
     if one is spawned, which is not one of the idle wandering activities") ----------
     Watching a belt go by is the ONE ambient-curiosity target with unlimited supply. planPOI's other
     candidate — study your own workstation — is capped by habituation (seenCount < 4) and by ownership
     (your desk only), so within a few minutes of a station's life the belt is the only thing an idle
     body can ever pick, planPOI is consulted TWICE per idle re-decide (the bored branch and the
     fallback), and every body runs the same engine. Spawn one agent and the routing plan lays belt to
     its bay: the candidate switches on for the whole crew at once and the floor drains toward the line.
     Two bounds, no new behaviour: ONE watcher station-wide at a time (a self-expiring claim, so nothing
     has to remember to release it), and a long per-body cooldown once a body has had its look. */
  const BELT_WATCH_CD_MIN = 180000, BELT_WATCH_CD_MAX = 360000;   // per body, once it has watched the line
  let beltWatch = null;             // { body, until } — the single live claim; validated lazily, never released by hand
  function beltWatchTaken(now) {
    if (!beltWatch) return false;
    const b = beltWatch.body;
    // the claim is only live while the claimant is still actually standing there watching. `until` is the
    // belt-and-suspenders: a body dropped from crew mid-watch keeps goal==='watch' forever, and the claim
    // must not outlive it. Either failure just clears the slot for whoever asks next.
    if (!b || b.unplaced || b.goal !== 'watch' || now > beltWatch.until) { beltWatch = null; return false; }
    return true;
  }
  function decayHabits(now) {
    if (now < forgetAt) return;
    forgetAt = now + FORGET_MS;
    for (const [k, v] of seenCount) { if (v <= 1) seenCount.delete(k); else seenCount.set(k, v - 1); }
  }
  /* THE COMMANDER'S PRESENCE — the agent's sense of "where you are." lastCursor is the cursor's world
     position (cached on mousemove); userReturnUntil is a brief window after you return to the tab; deepLocks
     budgets the rare long "deep lock" to ~1 per session. These feed THE LOOK-UP + the cursor gaze-drift:
     the agent occasionally, silently, turns and looks up at you (eerie-sentient, never chatty). */
  let lastCursor = { wx: 0, wy: 0, t: -1e9 };
  let userReturnUntil = 0;
  let deepLocks = 0;
  /* TIER D · D4 — THE CURSOR IS A CREATURE. `cursorMoveT` is the last time the cursor actually MOVED a
     meaningful distance (not merely present) — THE CHASE only ever considers rolling when the cursor is
     both fresh AND actively moving (a still cursor is presence, not a lure). It's stamped in the mousemove
     handler alongside lastCursor. Distinct from lastCursor.t (which updates on every mousemove, even a
     1-pixel jitter) — this stamps on real displacement so a parked-but-twitching cursor doesn't read as
     "moving". A user INPUT signal (allowed by G6 — never Math.random/Date.now for behavior). */
  let cursorMoveT = -1e9;
  /* TIER D · D1 ATTENTIVE AUDIENCE — which agent the Commander currently has COMMS focus on (chat.js
     announces it via setChatFocus on every load(ws) rebind; null = no conversation / awakening interview).
     The focused body, while idle, drops its wander/quirk/social life and holds its attention on the Commander
     (see the chat-stare beat in decideIdle + the per-tick hold in tick/crewEngineStep). D0 plumbing only. */
  let chatFocusId = null;
  /* TIER D · D1 WARMTH (tune fix 2026-07-02) — COMMS is a PERSISTENT panel: it always has an active
     stream, so setChatFocus fires at boot and never clears. Without a decay the focused (usually hero)
     body would stare FOREVER — "it will just endlessly follow the users mouse." The stare is therefore
     held only while the conversation is WARM: on every genuine engagement (a focus switch/open = setChatFocus;
     typing / sending / a reply-run boundary = chatFocusPing) a FRESH random warmth window (`CHAT_WARM_MIN..MAX`,
     30–90s) is drawn into `chatWarmUntil`, and chatStareHold requires `fnow < chatWarmUntil`. When warmth lapses the hold
     simply stops engaging — the existing self-heal (decideIdle clears stilling on entry) returns the body
     to its normal idle life (quirks/social/chase/wander resume). Re-engaging re-warms it indefinitely. */
  const CHAT_WARM_MIN = 30000, CHAT_WARM_MAX = 90000;  // 30s–90s: a FRESH random window is drawn on each engagement, so the
                                                        // moment the stare loses interest is never predictable (design call: "Less predictable")
  let chatWarmUntil = -1e9;                  // absolute deadline (frame clock, fnow) past which the stare goes cold; -1e9 = never warm
  /* TIER D · D3 SOCIAL ENCOUNTERS — Tier C (gaze-only) grows bounded MOVEMENT beats. ONE live encounter
     station-wide (G4): `socialBeat` is the single slot — null, or {kind, aId, bId, until}. `until` is a HARD
     whole-encounter timeout so the slot ALWAYS frees, even if pathing fails / a body gets stuck / a participant
     despawns. Per-pair long cooldowns (`socialPairCd`, keyed by the sorted id pair) so the same duo never loops
     (K4 no cascade). Every fired encounter also arms the D2 station beat gate (armBeat) so social beats share the
     station calm budget with quirks (G5). Each participant carries its OWN plan on `body.social` (assigned once at
     initiation by startEncounter — the ONE documented cross-body write, K2); per-tick stepping (stepSocial) mutates
     ONLY self.social + self position/facing and reads a partner's position/flags READ-ONLY. All movement targets
     pass the zone clamp (tileInZone(zoneFor(body))) — a body NEVER steps outside its own zone (G3). Determinism:
     U.chance/U.irnd/U.pick/U.hash only. reduceMotion degrades D3 to Tier C glances (no walking). */
  let socialBeat = null;                    // the single live encounter slot (G4)
  const socialPairCd = new Map();           // "idA|idB" (sorted) -> earliest `now` the pair may re-encounter
  /* TIER D · D3 STATION LANE (rate retune 2026-07-02) — social used to select INSIDE the shared quirk gate
     (crewBeatDamp), so it lost the per-decide race to the quirk families (~0.085 vs 0.02) and starved to
     ~1 encounter/25min. It now has its OWN station cooldown lane (like THE CHASE's chaseGateUntil), decoupled
     from the quirk race so the encounter RATE is governed by this cooldown, not by whoever wins the gate — but
     a fired encounter STILL arms the shared gate (armBeat, in startEncounter) so total station calm is preserved
     (we re-slice the pie, we don't grow it). N=1 provably unchanged (a solo floor never has a pair → never
     rolls → never arms this lane).
     W5 (2026-08-14): the lane SPLIT in two — a conversation (huddle/border) and a silent beat (watch/follow)
     no longer draw the same cooldown, because a beat with no talking in it was rate-limiting the one Andrew
     wants to watch. See SOCIAL_STATION_CD_* / SOCIAL_QUIET_CD_* and armSocialBudget. */
  let socialGateUntil = -1e9;               // earliest `now` the next social encounter may be selected (own lane)
  /* TIER D · D4 THE CHASE (the headline, ultra-rare). Exactly ONE chaser station-wide, mutually exclusive
     WITH a live social beat (the same one-noticeable-thing-at-a-time discipline as the social slot). `chaseId`
     is the agentId of the current chaser (null = nobody chasing); the per-body chase plan lives on
     `body.chase = { phase, until, repathAt, faceX, faceY, hardUntil }`. `chaseGateUntil` is the LONG
     station-level cooldown (8-15 min) so most sessions see ZERO chases — rarity is sacred. Every walk target
     is re-clamped to the chaser's zone at EVERY repath (the cursor moves, so a one-time clamp isn't enough).
     Per-body mimic cooldown lives on `body.mimicCd` (quirk-band 45-90s). Both beats ride the goal/hold
     machinery ('mimic'/'chase') rather than a new state family, so summon/chat-focus/social exclusion all
     compose with the existing gates. Determinism: U.* + cursor input only (G6). */
  let chaseId = null;                       // agentId of the one live chaser, or null (station-level, like socialBeat)
  let chaseGateUntil = -1e9;                // earliest `now` the next chase may be considered (drawn LONG, 8-15 min)
  /* First-person self-talk — ONE conscious mind narrating its OWN state to itself. Never crew/colony
     banter (a lie for a solo agent). Every line is gated by curiositySay (no live bubble + global
     cooldown + the chatty trait), so they read as rare honest thoughts tied to the true inner state. */
  const CURIO_NEW_PROP = ['what is that?', 'thats new', 'when did this arrive?', 'let me see this', 'new hardware'];
  const CURIO_NEW_BELT = ['a conveyor!', 'where does this go?', 'a new line', 'that wasnt here before'];
  const CURIO_WATCH = ['cargo moving', 'busy line today', 'steady flow', 'there it goes', 'keep it moving'];
  const CURIO_STUDY = ['how does this run', 'let me look closer', 'curious', 'noted', 'interesting'];
  const CURIO_LOOK = ['hm.', 'all quiet', 'good station', '...', 'just taking it in'];
  const SELF_REST = ['need a breather', 'feet up for a bit', 'recharge', 'easy for a minute', 'resting the circuits'];
  const SELF_STIM = ['too quiet', 'something to do', 'restless', 'let me find something', 'need a spark'];
  const SELF_TEND = ['anything for me?', 'standing by', 'awaiting orders', 'still here, Commander', 'ready when you are'];
  const SELF_ONDUTY = ['on it', 'parsing', 'let me think', 'working it', 'processing'];
  const SELF_NOCOMPUTE = ['no terminal in this room', 'nothing to run on here', 'i need a computer here', 'this room has no compute'];   // G0.7: sat down to work in a room that grants no COMPUTE — said once, then silence
  const SELF_QUIET = ['...', 'cycles to spare', 'so quiet', 'just me and the stars', 'standing by'];
  const SELF_CONTEMPLATE = ['quiet out there', 'so much void', 'just... processing', 'the stars again', 'endless out there'];
  const SELF_DISPATCH = ['sent', 'delivered', 'thats away', 'reply is out', 'done and gone'];
  const SELF_GREET = ['yes, Commander?', 'still here', 'watching', 'at your service', 'go ahead'];
  const SELF_ACK = ['hm?', 'yes?', 'still here', 'watching'];
  /* LEISURE FLAVOUR, keyed by the catalog `use.kind`. Every prop with a `use` descriptor is a real
     destination an idle body walks to, so a line here is a truthful report of where it IS — never a
     claim about work. Kept eerie-not-cute: an agent using a vending machine is an agent noticing it
     does not eat. A kind with no entry simply says nothing, which is why adding a `use` row to the
     catalog never requires touching this table. */
  const USE_LINE = {
    pool: ['the angles are trivial', 'nobody to play', 'i rack them anyway', 'geometry, mostly'],
    poker: ['no one to bluff', 'the odds hold', 'dealt to empty chairs', 'i fold'],
    vend: ['i dont eat', 'the light is nice', 'row C never drops', 'for the company, then'],
    fridge: ['nothing in it for me', 'it hums back', 'cold and honest', 'still humming'],
    fish: ['they dont ask me anything', 'small orbits', 'it is restful', 'round and round'],
    dj: ['nothing queued', 'the room wants a beat', 'someday, a crowd', 'levels are fine'],
    gacha: ['one more', 'what falls out is chance', 'the capsules are empty', 'i like the sound'],
    locker: ['nothing of mine in here', 'someone elses things', 'all empty', 'closed again'],
    coffee: ['a quiet minute', 'just a moment', 'the cup feels warm', 'for the ritual'],
    pet: ['it does not need feeding', 'it follows me', 'made of the same light', 'hello, then'],
    terra: ['sealed and content', 'it grows without us', 'a whole world in there', 'still alive'],
    bed: ['powering down', 'somewhere soft, for once', 'a few cycles', 'wake me if it matters'],
    bookshelf: ['spines i have not read', 'someone kept these', 'paper, still', 'a good shelf'],
    // SEAT LAW: the body STANDS at a beanbag now, so the old "i may not get up" line would be a lie
    beanbag: ['this is undignified', 'it holds the shape of the last one', 'nobody sat here in a while', 'acceptable'],
    pinball: ['tilt', 'the ball obeys physics, not me', 'high score is mine', 'one more ball'],
    seat: ['taking the weight off', 'a seat is a seat', 'i will sit a moment', 'this one is mine for now'],   // stool/chair: the ONE prop a body actually sits on
  };
  /* ---------- USE_BEAT: what USING a prop actually looks like (2026-08-08 idle-life pass) ----------
     Every leisure prop used to resolve to the SAME beat: stand (or sit) on the approach tile, hold
     for a flat 10-22s, fidget on the generic cadence. A pinball table and a bookshelf were the same
     behavior with different pixels behind the body — the props were scenery the agent happened to
     stand near, not things it DID anything with.

     Each row tunes the dials the beat actually has, keyed by the catalog's `use.kind`:
       dwell   [min,max] ms at the prop — how long the thing holds you
       fidget  [min,max] ms between the small look-away flicks (fast = engaged/twitchy, slow = absorbed)
       track   true = while dwelling, keep glancing at the prop's own animation (fish, holo pet,
               the arcade screen) instead of around the room.
     A kind with no row keeps the old generic beat, so adding a `use` row to the catalog never
     requires touching this table (same contract as USE_LINE).

     ⛔ NO GESTURE TRACK HERE. A first cut fired the sets' one-shot `gesture` animation on arrival
     and on a loop at the "active" machines, on the theory that it was a generic arm movement. It is
     not: that track is an arms-up STRETCH, so what shipped was an agent walking up to the arcade
     cabinet and stretching in front of it (Andrew, 2026-08-08: "makes 0 sense... it just walks up to
     the machines and starts stretching"). REUSING AN ANIMATION FOR SOMETHING IT DOES NOT DEPICT
     READS AS A BUG, NOT AS LIFE. A real "playing the machine" pose is new ART, not a flag in this
     table — until that art exists the honest beat is: stand at it, face it, and hold. */
  const USE_BEAT = {
    pinball:   { dwell: [22000, 40000], fidget: [8000, 14000], track: true },   // face the game; at most an occasional slow look away
    arcade:    { dwell: [22000, 40000], fidget: [8000, 14000], track: true },
    pool:      { dwell: [18000, 32000], fidget: [6000, 10000] },                // line up, hold, then move on
    poker:     { dwell: [16000, 28000], fidget: [6000, 10000] },
    dj:        { dwell: [14000, 26000], fidget: [5000, 9000] },
    juke:      { dwell: [6000, 12000],  fidget: [6000, 10000] },                // pick a track and move on
    gacha:     { dwell: [8000, 15000],  fidget: [5000, 9000] },                 // crank, watch, crank
    vend:      { dwell: [5000, 11000],  fidget: [1400, 2800] },
    fridge:    { dwell: [4000, 8000],   fidget: [1400, 2800] },
    coffee:    { dwell: [4000, 9000],   fidget: [1600, 3200] },                // a short stop — the ritual, not the drink
    locker:    { dwell: [5000, 10000],  fidget: [1600, 3200] },
    bookshelf: { dwell: [18000, 34000], fidget: [3000, 6000] },                // the longest, stillest dwell on the floor
    terra:     { dwell: [12000, 22000], fidget: [2600, 5200], track: true },
    fish:      { dwell: [14000, 26000], fidget: [2600, 5200], track: true },   // restful: it just watches
    pet:       { dwell: [9000, 18000],  fidget: [1400, 2800], track: true },
    bar:       { dwell: [12000, 24000], fidget: [7000, 12000] },
    tv:        { dwell: [14000, 26000], fidget: [2600, 5200], track: true },
    beanbag:   { dwell: [12000, 24000], fidget: [2600, 5200] },
    seat:      { dwell: [12000, 26000], fidget: [8000, 14000] },
  };
  /* QUIRKS — rare, gated, deliberately UNPREDICTABLE one-offs that surface an off-screen inner life
     (the "why did it just do that" beats). Eerie via stillness + ambiguity, never spooky one-liners.
     Lines stay sparse and unresolved; the SILENCE is the unsettling part. */
  // quirk/off-beat cooldowns are now PER-BODY (self.quirkCd / self.offbeatCd, seeded on the hero literal + crew init) —
  // J2: a body's gate must never throttle another body. (Module globals removed; maybeQuirk/offbeat read/write self.)
  // B3/D2 STATION RARITY BUDGET (G5): ONE station-wide gate for the CREW's noticeable eerie beats. It is NOT
  // cross-agent awareness (no body perceives another — that is Tier C); it is a rarity governor on the dice only.
  // Rates were tuned for ~1 body; without this, N crew all running the shared engine fire ~Nx the quirks/strolls/
  // off-beats/revisits and read busy/cute — breaking the Pass-7 stillness law. THE FAMILIES it governs: quirks
  // (incl. vigil/stare-entry, via maybeQuirk), stroll double-takes + considered pauses (maybeStrollBeat), off-beat
  // dwell-stretches (offbeat), and haunt revisits (maybeRevisit). MECHANISM: every fired beat (hero or crew) ARMS
  // a shared gate window drawn on the order of the per-family cooldowns (U.irnd 45-90s — the quirkCd range, no new
  // magic numbers); while armed, ALL crew rolls in the four families are hard-gated (multiplier 0). So the CREW's
  // COLLECTIVE noticeable-beat rate is bounded at ~1 per 45-90s regardless of crew count, and hero beats keep crew
  // quiet in their shadow. Monte-Carlo with the real constants (200 runs, 10min, 2s re-rolls): N=1 ≈ 6.9 beats/10min;
  // a 6-7 body floor ≈ 12.5-12.6 total ≈ 1.8x single-agent (was 6-7x undamped; an 8s/x0.35 soft damp only reached
  // ~5.7x) — the station worst case is ~2x N=1 (hero ~1x + crew collectively ~1x), NOT 1x, stated honestly.
  // Ambient TEXTURE (glances, cursor facing-drift, mutual-glance, wander) is deliberately NOT budgeted. N=1 PARITY:
  // crewBeatDamp short-circuits to 1 on self===agent BEFORE reading any gate state, so the HERO's rolls are
  // byte-identical to today at ANY crew count (J1) and a single-body floor (self is only ever agent) is a provable
  // no-op — armBeat's U.irnd draw can't shift outcomes either (U.chance/irnd are independent Math.random wrappers,
  // not a seeded stream). NO STARVATION: the gate is a timestamp vs the advancing U-driven frame clock — it always
  // expires, skipped rolls never mutate per-body cooldowns, and revisit re-considers every idle tick. Deterministic
  // (U.* only, wall-clock-free; J5). Subsumes the old per-quirk lastQuirkAt.
  let crewBeatGateUntil = -1e9;
  // 0 while the station gate holds a CREW roll, else 1; the hero (self===agent) is NEVER damped (parity).
  function crewBeatDamp(now) { return (self !== agent && now < crewBeatGateUntil) ? 0 : 1; }
  function armBeat(now) { crewBeatGateUntil = now + U.irnd(45000, 90000); }   // any fired beat (hero or crew) arms the station gate
  const Q_PONDER = ['hm.', '...', 'i wonder', 'strange', 'thinking'];
  const Q_STARE = ['...', 'are you there?', 'hello.', 'still watching?', 'hm.'];   // mostly it just stares in silence
  const Q_LISTEN = ['did you hear that?', 'something moved', '...', 'who is there'];
  const Q_STARTLE = ['!', 'whoa', 'what was that', 'huh!', 'oh'];   // sudden change right beside it
  const SELF_PLACE = ['there', 'better', 'that belongs here', 'mine now', 'hm, nice'];   // after placing its own decor
  const SELF_ROUNDS = ['all in order', 'good', 'belt is humming', 'as it should be', 'checks out'];   // ownership beat on a caretaker lap
  const SELF_SUPERVISE = ['good work', 'keep at it', 'coming along', 'steady', 'looking sharp', 'carry on'];   // D5: the OVERSEER's over-the-shoulder glance at a working crew body
  const SLEEP_LINE = ['...', 'powering down', 'standby', 'going quiet', 'resting'];   // dormant in the deep wind-down mood
  const MOURN_LINE = ['it was here', 'gone', 'where did it go', '...', 'something is missing', 'it was right here'];   // stands where a fond thing used to be
  const REVISIT_LINE = ['back here again', 'my spot', 'here is good', '...', 'i like it here'];                       // drawn back to a favorite haunt
  // WAKE_FIRST removed — the first-light thought is no longer spoken (no canned one-liners, ever).
  /* AGENT ACTS ON THE STATION (safety-railed): it rarely places its OWN small decor on EMPTY floor, and
     only ever moves/removes things from agentDecor (its own ids) — never the Commander's props. Capped +
     long-cooldown so it stays an Easter-egg "it rearranged its corner" moment, not clutter. NOTE: addProp
     hits the undo stack + persists (the wow: the corner changes between visits); a silent/agent-only
     mutation lane is a future refinement. */
  let placeCd = 0;
  const agentDecor = [];   // ids of decor THIS agent placed — the ONLY props it will ever move or remove
  const ownPlaced = new Set();   // every id it has EVER placed — so it never grieves its own artifacts (survives the agentDecor splice)
  // 1x1, blocks:false (never obstructs the agent or the Commander), and FLOOR-placeable: an agent picks
  // its own tile, so anything needing a wall behind it or a table under it can never be on this list.
  /* what an agent may place for ITSELF, personalising the station over time. Every entry MUST be 1x1
     and placeable on bare deck — emptySpotNear only ever validates a 1x1 footprint, and a 2x1 in here
     would be rejected forever by canPlaceProp and quietly waste the placement roll. Widened 2026-07-29
     past the original three so a long-running station accumulates a corner that looks lived-in rather
     than three plants and a coffee machine. */
  const AGENT_DECOR = ['plant', 'coffee', 'monstera', 'tallplant', 'terrarium', 'bookstack', 'toolbox', 'crt_pile', 'holopet'];
  const specOf = t => (typeof PropSprites !== 'undefined' && PropSprites.spec) ? PropSprites.spec(t) : null;
  const dirToward = (fx, fy, tx, ty) => (Math.abs(tx - fx) > Math.abs(ty - fy)) ? (tx > fx ? 'east' : 'west') : (ty > fy ? 'south' : 'north');

  /* ---------- facing & gait (sprite turn smoothness) ----------
     A walking body's facing used to be a bare `Math.abs(dx) > Math.abs(dy)` snap on the residual-to-waypoint,
     recomputed every frame. Two artefacts fell out of that: near a 45° heading the bucket flipped on velocity
     noise (the body strobed between two poses), and a real turn teleported the pose 90° in a single frame.
     Instead we keep a CONTINUOUS facing angle per body, slew it toward the heading at a capped rate, and bucket
     THAT with hysteresis — a turn reads as a turn, and a bucket boundary can no longer chatter.
     `dir` stays the same 4-value string every other system (glance / sit / OPP / social / dirToward) already
     writes and reads; when one of them sets `dir` directly we resync the angle from it, so a deliberate
     head-turn still wins instantly. `odo` is the walk odometer in world units; assets.js drawBody converts it
     to a frame via a stride DERIVED from each skin's drawn height and frame count, so this stays skin-agnostic. */
  const DIR_A = { east: 0, south: Math.PI / 2, west: Math.PI, north: -Math.PI / 2 };
  const TURN_RATE = 9;       // rad/s CEILING for the facing slew (see the easing in stepGait)
  const TURN_ACCEL_A = 55;   // rad/s² — the facing spins up and brakes instead of slewing flat
  const TURN_FOOT_R = 4.2;   // world units from the pivot axis to the feet: a 90° pivot ≈ one stride
  const DIR_HYST = 0.13;     // rad (~7.5°) a bucket holds PAST its own boundary before handing over
  const ACCEL = 150;         // world units/s² — spools up to hero pace in ~0.23s, and brakes at the same rate
  const CORNER_LOOK = 2.5;   // world units: hand over to the next waypoint this early (see the walk blocks)
  const CORNER_PLANT = 1.95; // rad (~112°): past this a body plants and pivots; below it, it arcs (stepGait)
  const CORNER_ARC = 1.75;   // rad (~100°): the widest heading error still travelled along the facing
  const ARC_MIN_D = 1.5;     // world units: inside this (+ turn radius) of its target a body takes the chord
  const angNorm = a => Math.atan2(Math.sin(a), Math.cos(a));   // wrap to (-π, π]
  function bucketDir(a, cur) {
    if (cur && DIR_A[cur] != null && Math.abs(angNorm(a - DIR_A[cur])) < Math.PI / 4 + DIR_HYST) return cur;
    let best = 'south', bd = Infinity;
    for (const d in DIR_A) { const t = Math.abs(angNorm(a - DIR_A[d])); if (t < bd) { bd = t; best = d; } }
    return best;
  }
  /* ONE call per moving body per frame. Eases the walk speed, advances the facing angle, buckets it to a
     sprite direction, keeps the stride odometer — and returns how far to move THIS frame.
     Speed easing: bodies used to jump 0 → full pace and back in a single frame. Because the walk cycle is
     now DISTANCE-phased (assets.js), easing the speed automatically eases the LEG cycle too — a body visibly
     spools up and settles instead of skating off at full tilt, for free.
     `lastLeg` brakes into the FINAL stop only; intermediate waypoints are taken at pace so the body doesn't
     stutter at every corner. dx,dy = the vector it is stepping along, d = its length. */
  function stepGait(b, dx, dy, d, top, lastLeg, dt, plant) {
    // Art height controls rendering, not travel speed: 19 px skins share the normal station pace.
    const seconds=Math.max(0,Math.min(100,dt))/1000;
    const accel=ACCEL;
    // Another system set b.dir (intent tell, glance, seat). Start from the facing the viewer actually SEES
    // (assets.js eases the standing pose into _rA) rather than snapping to the new cardinal: that snap was
    // the 90° pop at the first step of every walk. The slew below then turns the body onto its heading.
    if(b.faceA==null||b.dir!==b.faceDir){const seen=b._rA,want=DIR_A[b.dir]??Math.PI/2;
      b.faceA=seen!=null&&Math.abs(angNorm(seen-want))<Math.PI/2?seen:want;b.angW=0;}
    const t=typeof performance!=='undefined'?performance.now():Date.now();
    if(b.odo==null)b.odo=0;
    if(t-(b.odoAt||0)>150)b.spd=0;
    b.odoAt=t;
    b._gaitStart ||= {x:b.px,y:b.py,odo:b.odo};b._strideBlocked=false;b._resolvedTravelHeading=null;
    const heading=d>1e-4?Math.atan2(dy,dx):b.faceA;
    const turn=angNorm(heading-b.faceA),remain=Math.abs(turn);
    const target=Math.min(TURN_RATE,Math.sqrt(2*TURN_ACCEL_A*remain));
    const curW=b.angW||0;
    b.angW=curW<target?Math.min(target,curW+TURN_ACCEL_A*seconds):Math.max(target,curW-TURN_ACCEL_A*seconds);
    b.faceA=angNorm(b.faceA+Math.sign(turn)*Math.min(remain,b.angW*seconds));
    // WALK THROUGH CORNERS (2026-09-22, Andrew: "you can see the frames when they turn"). Any turn of 45°+
    // used to halt the body dead, swap it to its single standing frame and pivot it on the spot — every
    // path corner was stop · frozen pose · snap · go. Now the body keeps walking and ARCS: it travels
    // along its eased facing, slowing through the bend (radius ≈ spd/TURN_RATE, ~1-3 units), so the
    // walk cycle keeps running while the 8-way facing sweeps through the diagonal between the legs.
    // Only a genuine about-face (past CORNER_PLANT) still plants and pivots.
    // `plant`: traffic sidesteps keep the old plant-first rule — a yielder that arcs straight back reaches
    // the passer's final tile before the passer does and the two deadlock (hallway-traffic 2-tile hall).
    const error=Math.abs(angNorm(heading-b.faceA)),limit=plant?Math.PI/4:CORNER_PLANT;
    const alignment=error>=limit?0:plant?Math.cos(error*2)**2:Math.cos(error*0.8)**1.5;
    const want=(lastLeg?Math.min(top,Math.sqrt(Math.max(0,d)*2*accel)):top)*alignment;
    const cur=b.spd||0,rate=accel*seconds;
    b.spd=cur<want?Math.min(want,cur+rate):Math.max(want,cur-rate);
    // Speed already eases with alignment. Applying it twice makes every corner drag.
    const step=error>=limit?0:Math.min(d,b.spd*seconds);
    // Arc along the facing only while the leg is long enough to converge on its target; close to a
    // waypoint (or badly misaligned) the chord wins so a body can never orbit what it is walking to.
    const arc=!plant&&step>0&&error<CORNER_ARC&&d>ARC_MIN_D+(b.spd||0)/TURN_RATE;
    b._stepDir=arc?{x:Math.cos(b.faceA),y:Math.sin(b.faceA)}:null;
    // Only translation advances the stride. Rotation used to add almost an entire fake cycle.
    b.odo+=step;b._travelHeading=arc?b.faceA:heading;b._travelStep=step;
    b.dir=b.faceDir=bucketDir(b.faceA,b.dir);
    return step;
  }

  /* Apply stepGait's step. The arc (along the eased facing) is taken only when BOTH the step and the
     remaining leg from where it lands are clear; otherwise the validated chord, exactly as before —
     so a curve can round a corner but never clip a jamb or leave a leg that is no longer walkable. */
  function gaitMove(b, dx, dy, d, step) {
    const u = b._stepDir;
    if (u && step > 0 && geo && geo.clearFootSegment) {
      const nx = b.px + u.x * step, ny = b.py + u.y * step;
      if (geo.clearFootSegment(b.px, b.py, nx, ny, blocked) &&
          geo.clearFootSegment(nx, ny, b.px + dx, b.py + dy, blocked)) { b.px = nx; b.py = ny; return; }
    }
    b._travelHeading = Math.atan2(dy, dx);
    b.px += dx / d * step; b.py += dy / d * step;
  }

  function finishGait(b){
    const start=b._gaitStart;if(!start)return;b._gaitStart=null;
    const dx=b.px-start.x,dy=b.py-start.y,distance=Math.hypot(dx,dy);
    const forward=dx*Math.cos(b._travelHeading)+dy*Math.sin(b._travelHeading);
    // Separation runs after movement. A blocked/shoved body plants instead of cycling forward in reverse.
    b._strideBlocked=!(b._travelStep>0)||distance<.001||forward<=.001;
    b.odo=start.odo+(b._strideBlocked?0:distance);
    if(!b._strideBlocked)b._resolvedTravelHeading=Math.atan2(dy,dx);
  }

  /* ================= furniture (ported v7 sprites.js F.desk / F.chair) ================= */
  const fpx = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };
  const fblink = (p, ph) => ((fnow / p + (ph || 0)) % 1) < 0.5;
  const fscrCols = ['#62ff9e', '#3fd07c', '#7adfb0', '#2fa863'];
  const fscr = (ph) => fscrCols[Math.floor((fnow / 700 + ph) % fscrCols.length)];
  const fsh = (x, y, w) => { ctx.globalAlpha = 0.22; fpx(x, y, w, 2, '#000'); ctx.globalAlpha = 1; };
  const fglow = (x, y, w, h, c, a) => { ctx.globalAlpha = a; fpx(x, y, w, h, c); ctx.globalAlpha = 1; };
  const fbox = (x, y, w, h, c) => {
    fpx(x - 1, y - 1, w + 2, h + 2, '#06090c'); fpx(x, y, w, h, c);
    fpx(x, y, w, 1, U.shade(c, 0.28)); fpx(x, y + h - 1, w, 1, U.shade(c, -0.4));
    fpx(x + w - 1, y + 1, 1, h - 2, U.shade(c, -0.22)); fpx(x, y + 1, 1, h - 2, U.shade(c, 0.08));
  };
  const finset = (x, y, w, h, c) => { fpx(x, y, w, h, U.shade(c, -0.6)); fpx(x + 1, y + 1, w - 2, h - 2, c); fpx(x + 1, y + 1, w - 2, 1, U.shade(c, -0.3)); };
  const fseamH = (x, y, w, c) => { fpx(x, y, w, 1, U.shade(c, -0.45)); fpx(x, y + 1, w, 1, U.shade(c, 0.14)); };
  const frivets = (x, y, w, h, lc, dc) => { fpx(x, y, 1, 1, lc); fpx(x + w - 1, y, 1, 1, lc); fpx(x, y + h - 1, 1, 1, dc); fpx(x + w - 1, y + h - 1, 1, 1, dc); };
  // `>>>` not `>>` — U.hash returns a uint32 and the signed shift went negative for any hash >= 2^31,
  // scattering specks above the rect. Same fix as propsprites.js wear(); keep the two in step.
  const fwear = (x, y, w, h, n, c) => { if (w < 4 || h < 4) return; for (let i = 0; i < n; i++) { const hx = U.hash('w' + x + ',' + y + ',' + i); fpx(x + 1 + (hx % (w - 2)), y + 1 + ((hx >>> 5) % (h - 2)), 1 + (hx % 2), 1, c); } };
  const fscanl = (x, y, w, h, a) => { ctx.globalAlpha = a; for (let j = 1; j < h; j += 2) fpx(x, y + j, w, 1, '#000'); ctx.globalAlpha = 1; };

  function F_desk(x, y, w, h, f) {
    fsh(x + 1, y + h, w - 2);
    fbox(x, y + 3, w, h - 2, '#343e46');
    fpx(x + 1, y + 4, w - 2, h - 4, '#414d56');
    fpx(x + 1, y + 4, w - 2, 1, '#54626c');
    fpx(x + 1, y + 4, 6, 1, '#64727c');
    fseamH(x + 1, y + h - 3, w - 2, '#414d56');
    fpx(x + w - 8, y + h - 2, 3, 1, '#2a343c');
    frivets(x + 1, y + 4, w - 2, h - 5, '#5e6c76', '#222b32');
    fwear(x + 1, y + 4, w - 2, h - 5, 3, '#37424a');
    fpx(x + 5, y + 4, 2, 1, '#1a241e'); fpx(x + 4, y + 5, 4, 1, '#222c26');
    fbox(x + 2, y - 3, 8, 7, '#1a241e'); fpx(x + 3, y - 3, 6, 1, '#2c3a30');
    finset(x + 3, y - 2, 6, 5, '#0d150f');
    if (f.work) {
      fpx(x + 4, y - 1, 4, 3, fscr(f.x)); fpx(x + 4, y - 1, 2, 1, '#dfffe8');
      fpx(x + 4, y + 1, 3, 1, U.shade(fscr(f.x), -0.3));
      if (fblink(180, f.x)) fpx(x + 4, y - 1, 3, 1, '#dfffe8');
      fpx(x + 7, y + 1, 1, 1, fblink(400, f.x) ? '#dfffe8' : '#101a14');
      fscanl(x + 4, y - 1, 4, 3, 0.2);
      fglow(x + 2, y + 4, 8, 2, fscr(f.x), 0.18); fglow(x + 3, y - 2, 6, 5, fscr(f.x), 0.10);
      // G0.3 ACTIVITY HEAT: real token/tool flow burns the screen brighter + shimmers faster; a stalled
      // run cools back to the base glow in ~2s. f.heat is the truthful per-agent heat (heatFor), 0..1.
      if (f.heat > 0) {
        const hshim = 0.72 + 0.28 * Math.sin(fnow / (170 - 110 * f.heat));
        fglow(x + 2, y - 3, 8, 8, fscr(f.x), (0.10 + 0.42 * f.heat) * hshim);
      }
      // G0.2 PROGRESS STRIP: drawn ONLY when a REAL fraction was published (f.prog, from the 'task'
      // bus contract's prog/dur) — a live harness run has no knowable % and never gets a bar.
      if (f.prog != null) {
        const pw = Math.max(1, Math.round(6 * Math.max(0, Math.min(1, f.prog))));
        fpx(x + 2, y - 6, 8, 3, '#06090c');            // strip housing above the monitor
        fpx(x + 3, y - 5, 6, 1, '#12251a');            // dark channel
        fpx(x + 3, y - 5, pw, 1, '#62ff9e');           // the honest fraction
        fglow(x + 3, y - 6, pw, 3, '#62ff9e', 0.35);
      }
    } else {
      fpx(x + 4, y - 1, 4, 3, '#101a14'); fpx(x + 4, y - 1, 1, 1, '#1c2a22');
      fpx(x + 9, y + 2, 1, 1, fblink(1600) ? '#ff9d2e' : '#33241a');
    }
    fpx(x + 9, y + 4, 1, 2, '#222b32');
    finset(x + 13, y + 6, 6, 3, '#262e2a'); fpx(x + 14, y + 7, 4, 1, '#39443e'); fpx(x + 14, y + 7, 2, 1, '#46544a');
    fpx(x + 20, y + 7, 1, 1, '#39443e'); fpx(x + 20, y + 7, 1, 1, '#46544a');
    fpx(x + 2, y + 8, 2, 2, '#3a6a62'); fpx(x + 2, y + 8, 2, 1, '#5aa89c');
    if (f.work && fblink(700)) fpx(x + 3, y + 6, 1, 1, '#8a8a8a');
    fpx(x + 11, y + 5, 2, 2, '#ffe066'); fpx(x + 11, y + 5, 2, 1, '#fff0a8');
  }

  function F_chair(x, y) {
    ctx.globalAlpha = 0.2; fpx(x + 3, y + 9, 6, 2, '#000'); ctx.globalAlpha = 1;
    fpx(x + 3, y + 1, 6, 2, '#3a4a40'); fpx(x + 3, y + 1, 6, 1, '#46584c');
    fpx(x + 3, y + 1, 1, 2, '#41544a'); fpx(x + 8, y + 1, 1, 2, '#2e3c34');
    fpx(x + 4, y + 2, 4, 1, '#33413a');
    fpx(x + 3, y + 3, 6, 6, '#2e3a34');
    fpx(x + 4, y + 4, 4, 2, '#39463f'); fpx(x + 4, y + 4, 4, 1, '#41504a');
    fpx(x + 4, y + 6, 1, 1, '#27322c'); fpx(x + 7, y + 6, 1, 1, '#27322c');
    fpx(x + 3, y + 8, 6, 1, '#242e29');
    fpx(x + 5, y + 9, 2, 1, '#39434b'); fpx(x + 5, y + 9, 1, 1, '#46535c');
    fpx(x + 4, y + 10, 1, 1, '#222'); fpx(x + 7, y + 10, 1, 1, '#222');
    fpx(x + 5, y + 10, 2, 1, '#2a2a2a'); fpx(x + 4, y + 11, 1, 1, '#1a1a1a'); fpx(x + 7, y + 11, 1, 1, '#1a1a1a');
  }

  /* ================= station model + bake ================= */
  function loadStation(st) {
    if (unsub) { unsub(); unsub = null; }
    station = st; geo = null; cache = null; geoDirty = true; bakeDirty = true; fitNeeded = true;
    novelty = []; seenProps = null; seenBelts = null;   // re-learn the scene from scratch (no cross-station novelty)
    beltWatch = null;                                   // ...and the belt-watch claim: this floor's belts are gone, so a claim on them is a ghost holding the slot
    clearDeferredShips();                               // a crate waiting on the OLD floor's handoff must never land on this one
    clearSendCrates();                                  // ...nor a SEND TO hand-off held or flying on the old floor
    dockLineWork.clear();
    // LINE WATCH state is keyed by prop id, and a fresh doc reissues low ids — the old floor's lamps/plates would
    // light this floor's colliding bays. Drop the watch (lazily rebuilt; acks re-read from localStorage) and the
    // stats (re-asked by rederive's lineStatsSoon) so every lamp re-earns its state from THIS floor's events.
    watch = null; lineStats = { known: false, byLine: {}, since: 0 }; firstShipPulse=null; hoverBay = null; hoverCrate = null;
    // …and FIRST SHIP's shipment counts belong to the old floor's lines too: unknown until THIS floor's are read (an older read
    // still in flight can no longer land — shipApplied moves past it)
    shipBase = { known: false, byLine: {} }; shipBaseHash = null; shipApplied = shipSeq; firstShipPending.clear();
    propFoot = new Map(); pendingMourn = null;          // forget where things stood (no cross-station grief)
    agentDecor.length = 0; ownPlaced.clear(); placeCd = 0;   // forget which decor it placed (the new floor is a clean slate)
    if (agent && agent.fond) agent.fond.clear();        // forget the old floor's haunts — the new floor earns its own
    for (const b of crew) if (!b.summoned) seizeFromIdle(b);
    crew = crew.filter(b => b.summoned);                // drop plan-derived crew (rebuilt from the new floor's bays); KEEP summoned crew (app-level, not floor-bound)
    /* STATIC BAKE (2026-10-10, "slower since the new textures"): the deck/wall/light bake reads rooms, walls and doors —
       never props or belts — and on a large industrial station it costs ~2.5 s of frozen main thread. Every edit used to
       re-bake it: placing, moving or turning a prop, giving a desk an agent, labelling a line, each step the station
       builder lays. WorldModel already marks the edits that leave the bake alone (staticBakeUnchanged; airlocks never
       are), exactly as BUILD mode reads them, so the floor now re-bakes only for an edit that changes the bake — or when
       the derived floor's size or origin moved (the bake is drawn in that frame). */
    // STILL: a layout edit (often after an await: a builder step, a restyle, an undo) wakes a still floor — drawn on the next vsync
    if (station && station.onChange) unsub = station.onChange(p => { geoDirty = true; if (!p || !p.staticBakeUnchanged || p.global) bakeEditPending = true; motionWake(); });
    rederive();
  }

  function rederive() {
    if (!station) return;
    const next = station.projectGeometry(typeof StationBake !== 'undefined' ? StationBake.WALL : {});
    const previousGeo = geo;
    const oldOrigin = geo ? geo.origin : null;
    geo = next; T = geo.TILE; if (typeof PropRemaster !== 'undefined' && PropRemaster.ensureProps) PropRemaster.ensureProps(geo.props); if (typeof IndustrialTextures !== 'undefined' && IndustrialTextures.ensureStation) IndustrialTextures.ensureStation(geo);
    computeOkCache.clear();        // G0.7: placements changed — re-answer "can this agent's room actually run?"
    placeDesk();
    compileRouting();              // recompile the RoutingPlan (+ POST to the sidecar) — the single point floor edits flow through
    junctions = buildJunctions();
    // CREW RE-FRAME (agent-in-the-void escape, 2026-07-12): crew bodies live in the same LOCAL pixel
    // frame as the hero, but only the hero got the origin-shift correction below — so any floor edit
    // that moved the station's bounding box (a room added/removed at the north/west edge) left every
    // crew body's px/py in the OLD frame, rendering it offset into the void, with its old-frame path
    // walking it further out. Mirror the hero's treatment for EVERY crew body BEFORE syncCrewFromPlan
    // (whose walkable checks must see new-frame positions): shift the pixels (and the seated render
    // pos + leash home, same frame), then drop the in-flight path so it re-plans in the new frame.
    if (oldOrigin) {
      const cdx = (oldOrigin.tx - geo.origin.tx) * T, cdy = (oldOrigin.ty - geo.origin.ty) * T;
      // riding crates + queued work live in the SAME local tile frame as the crew — an unshifted box
      // reads "belt pulled out" next tick and sinks paid work mid-ride (audit #4, 2026-08-11)
      if (convey && convey.shiftFrame) convey.shiftFrame(oldOrigin.tx - geo.origin.tx, oldOrigin.ty - geo.origin.ty);
      for (const b of crew) {
        invalidateRefitLeisure(b, previousGeo, geo);
        b.workRetryAt = 0;
        if (cdx || cdy) {
          b.px += cdx; b.py += cdy;
          b.seatPx += cdx; b.seatPy += cdy;
          if (b.pendSeat) { b.pendSeat.px += cdx; b.pendSeat.py += cdy; }
          if (b.home) { b.home.x += oldOrigin.tx - geo.origin.tx; b.home.y += oldOrigin.ty - geo.origin.ty; }
        }
        b.pathPts = null; b.target = null;   // the in-flight path is in the OLD frame — re-path fresh
        b.attn = null;                       // the attention anchor is a TILE in the old frame — drop it (same treatment as the in-flight path; a stale anchor would aim strolls at a tile that is now somewhere else entirely)
        if (b.state === 'walk') { b.state = 'idle'; b.idleUntil = 0; }
      }
    }
    reframeSendCrates();           // a held/flying SEND TO crate re-reads its OUTBOX + INBOX in the new frame (after the plan + belts moved)
    syncCrewFromPlan();            // reconcile the light crew bodies with the plan's bound bays
    if (agent) {
      if (agent.unplaced) placeAgent();
      else {
        if (oldOrigin) { const dx = (oldOrigin.tx - geo.origin.tx) * T, dy = (oldOrigin.ty - geo.origin.ty) * T; agent.px += dx; agent.py += dy; }
        agent.pathPts = null; agent.target = null;   // the in-flight path is in the OLD frame — re-path fresh
        agent.attn = null;                           // ditto the attention anchor (a TILE): drop rather than shift, so a refit can never aim a stroll at a stale-frame tile
        if (agent.state === 'walk') { agent.state = 'idle'; agent.idleUntil = 0; }  // target's gone — never leave the agent stuck in the walk pose, or it moonwalks in place forever (tick's idle re-decision is gated on state!=='walk')
        if (agent.goal === 'use' || agent.goal === 'lounge' || agent.goal === 'inspect' || agent.goal === 'watch' || agent.goal === 'tend' || agent.goal === 'gaze' || agent.goal === 'quirk' || agent.goal === 'stare' || agent.goal === 'place' || agent.goal === 'rounds' || agent.goal === 'post' || agent.goal === 'sleep' || agent.goal === 'mourn' || agent.goal === 'revisit' || agent.goal === 'firstwake') { releaseSeat(); agent.goal = null; agent.usingProp = null; agent.watchProp = null; agent.studyKey = null; agent.quirkKind = null; agent.placeTarget = null; agent.removeId = null; agent.roundsQueue = null; agent.wakePhase = 0; agent.glanceCd = 0; agent.sitting = false; }  // the prop/belt list may have changed — drop leisure/observation/quirk/placement/rounds/board-survey/sleep/grief/wake-ritual, re-decide next idle tick (firstWakeDone stays latched, so the ritual never re-arms)
        if (agent.goal === 'work' && !agent.working) agent.goal = null;  // was mid-walk to the desk — drop it so tick's summon logic re-paths in the new frame
        if (agent.working) { agent.sitting = false; agent.workRetryAt = 0; }  // re-path to a moved desk on the next tick; never jump across a sealed boundary
        ensureAgentValid();
      }
    }
    scanNovelty();   // diff props/belts vs last frame — anything new becomes a "go check it out" target
    const frameMoved = !cache || cache.W !== geo.W || cache.H !== geo.H || !cache.origin || !geo.origin
      || cache.origin.tx !== geo.origin.tx || cache.origin.ty !== geo.origin.ty;
    if (bakeEditPending || frameMoved || fixtureAnchorKey(geo) !== bakedAnchorKey) bakeDirty = true;   // STATIC BAKE: a props-only edit keeps the deck it already has
    geoDirty = false; bakeEditPending = false;
  }

  /* STATIC BAKE guard: furniture reaches the bake in exactly one place — WorldSurface.planFixtures puts a wall lamp's light
     sample on clear deck in the 3 rows below its north wall face, skipping past furniture. A props-only edit that changes
     walkability on any of those tiles could move a lamp's light, so it re-bakes; any other props-only edit cannot. */
  let bakedAnchorKey = null;
  function fixtureAnchorKey(g) {
    if (!g || !g.zoneGrid || typeof g.walkable !== 'function') return '';
    const C = g.COLS, R = g.ROWS, zg = g.zoneGrid; let k = '';
    for (let y = 0; y < R; y++) for (let x = 0; x < C; x++) {
      if (zg[y * C + x] == null || (y > 0 && zg[(y - 1) * C + x] != null)) continue;   // a tile with a north wall face
      for (let dy = 1; dy <= 3 && y + dy < R; dy++) k += g.walkable(x, y + dy) ? '1' : '0';
    }
    return k;
  }
  // Build holds unpublished geometry. Render-only work (late art, lighting or a still) must not
  // rederive it: that also posts routing and clears the pending-edit truth. Explicit syncPlan and
  // closing Build still publish through their existing paths.
  function buildHoldsFloor() {
    return !!(station && (geoDirty || !geo) && typeof Build !== 'undefined' && Build.isOpen());
  }
  /* BUILD MODE HANDS ITS FLOOR BACK (2026-10-13, Andrew: "a huge delay in build mode"). SAVE & EXIT after a room edit
     re-baked the whole station here (~2.3 s on the demo station) right after BUILD MODE had painted every chunk of it.
     Build.close() now offers its chunks stitched into one whole-station bake (StationBake.stitchWhole — refused unless
     they cover this exact floor); the rebake that start() runs takes it only for THIS station at THIS edit revision, and
     the offer dies with that first frame either way. */
  let handedBake = null;
  /* THE FLOOR IS BAKED ONCE ON OPEN (2026-11-23, a user: "every time I go on it it doesn't respond for like 10 seconds").
     init() re-bakes when the texture pack lands, for a floor painted before its art arrived. On a warm open the pack has
     landed before the first bake, and its callback still ran right after it: a 13-agent station baked twice in one task,
     1.9 s then 1.6 s, the second painting the same pixels as the first (base, light and interior hashes equal). A bake
     records whether the pack was on when it painted; the callback re-bakes only a floor that was painted without it.
     A floor BUILD MODE handed back is not this function's bake, so it counts as painted without. */
  let bakedWithArt = false;
  function rebake() {
    if (buildHoldsFloor()) { bakeDirty = true; return; }
    if (geoDirty || !geo) rederive();
    if (!geo) return;
    const handed = handedBake; handedBake = null;
    const taken = !!(handed && handed.station === station && handed.seq === station.getSeq() && handed.bake.W === geo.W && handed.bake.H === geo.H &&
      handed.bake.origin && geo.origin && handed.bake.origin.tx === geo.origin.tx && handed.bake.origin.ty === geo.origin.ty);
    cache = taken ? handed.bake : StationBake.bake(geo);
    bakedAnchorKey = fixtureAnchorKey(geo);
    bakedWithArt = !taken && typeof IndustrialTextures !== 'undefined' && IndustrialTextures.enabled();
    for (const d of cache.doorOccluders || []) {
      if (d.image.addEventListener) d.image.addEventListener('contextlost', () => { bakeDirty = true; });
    }
    bakeDirty = false;
    recordBakeProbe();
  }

  /* ---------- CANVAS-LOSS RECOVERY — the station may never silently go black ----------
     Andrew, 2026-08-15, on 0.10.2: "the station randomly went black and the only thing that
     appears is the agents, and the props."

     That symptom names its own cause precisely. Every layer that is NOT redrawn from scratch
     each frame lives in an offscreen <canvas>: the station bake (floors, walls, hull + the
     lightmap), the SpaceBG sky, the Terrain ground. Agents draw from <img> sprite sheets and
     props draw procedurally, so those two are rebuilt on every single frame — and those two
     are exactly what survived.

     A GPU/driver reset — sleep-wake, a display or DPI change, a TDR, the WebView's GPU process
     restarting — zeroes the backing store of every accelerated 2D canvas in the page. The
     canvas OBJECTS survive at full size, their PIXELS do not, and NO exception is thrown. So
     nothing downstream can tell: `cache` is still a well-formed bake, and frameBody blits a
     fully transparent plate over a base fill, every frame, forever. It never heals on its own,
     because a bake only re-runs when the GEOMETRY changes and no geometry changed.

     Two defences, because they fail on different days:
       1. the CONTEXT EVENTS ('contextlost'/'contextrestored', wired in init) — the browser
          telling us directly. Correct and instant when the runtime bothers to fire them.
       2. this WATCHDOG — a pixel the bake painted opaque, re-read at most once a second. It
          needs no cooperation from the runtime, so it also catches a plate that was dropped
          without an event (and any future regression that blanks the bake).
     The probe costs one 1x1 readback a second, against a frame it saves entirely. */
  let bakeProbe = null;        // {x,y} a pixel buildBase painted opaque — the loss sentinel
  let bakeProbePending = false; // transient read failure or an empty rebuild of a known occupied floor
  let bakeExpected = false;
  let bakeProbeSource = null;
  let detailProbes = new WeakMap(); // discarded on rebake; never retain obsolete LOD plates
  let lostDetailLayer = null;
  let probeOff = false;        // getImageData refused (tainted canvas): never retry, never spam
  let lastProbeAt = 0;         // throttle — the sentinel is read a few times a second, not per frame
  let lastRecoverAt = 0;       // when the last recovery ran (only consulted while backing off)
  let futileRecoveries = 0;    // consecutive recoveries that did NOT restore an opaque bake
  let recoveries = 0;
  const PROBE_MS = 250, RECOVER_COOLDOWN_MS = 3000, RECOVER_MAX_COOLDOWN_MS = 60000;

  /* Find one pixel the fresh bake painted OPAQUE. Centre first (on any real station the middle
     of the footprint is deck), then a coarse ring outward — so the common case is a single
     readback and a hole-in-the-middle layout still finds floor. Finding none is not an error:
     it means there is nothing to sentinel (a 1x1 blank bake, or an empty station), and the
     watchdog simply stays inert rather than rebaking a legitimately empty frame forever. */
  function recordBakeProbe() {
    bakeProbe = null;
    bakeProbePending = false;
    const g = typeof geo !== 'undefined' && geo;
    const tile = g && g.TILE, cols = g && g.COLS;
    const occupied = g && g.zoneGrid && tile > 0 && cols > 0 ? g.zoneGrid.findIndex(z => z != null) : -1;
    const floorPoint = occupied >= 0 ? { x: Math.floor((occupied % cols + .5) * tile), y: Math.floor((Math.floor(occupied / cols) + .5) * tile) } : null;
    if (g && g.zoneGrid && tile > 0 && cols > 0) bakeExpected = !!floorPoint;
    else bakeExpected = !!cache && cache.baseCv === bakeProbeSource && bakeExpected;
    bakeProbeSource = cache && cache.baseCv;
    probeBatch = null; // a newly painted bake must never inherit pre-recovery samples
    probeEpoch++; completedProbeBatch = null; pendingProbe = null;
    detailProbes = new WeakMap();
    if (probeOff || !cache || !cache.baseCv) return;
    const c = cache.baseCv, W = c.width, H = c.height;
    if (W < 2 || H < 2) return;
    const pts = [[0.5, 0.5], [0.5, 0.32], [0.5, 0.68], [0.3, 0.5], [0.7, 0.5],
                 [0.3, 0.3], [0.7, 0.3], [0.3, 0.7], [0.7, 0.7]];
    // Thin or disconnected stations can miss every coarse sample. An actual
    // occupied tile supplies a floor witness; nine misses alone prove nothing.
    if (floorPoint && floorPoint.x < W && floorPoint.y < H) pts.unshift([floorPoint.x / W, floorPoint.y / H]);
    try {
      for (const [fx, fy] of pts) {
        const x = Math.min(W - 1, Math.max(0, Math.round(W * fx)));
        const y = Math.min(H - 1, Math.max(0, Math.round(H * fy)));
        if (readAlpha1(c, x, y) > 0) { bakeProbe = { x, y }; bakeExpected = true; detailWentBlank(); return; }   // via the probe canvas — see THE READBACK LAW below
      }
      bakeProbePending = bakeExpected;
    } catch (e) {
      if (e && e.name === 'SecurityError') probeOff = true;
      else { resetLossProbe(); bakeProbePending = true; }
    }
  }

  /* THE READBACK LAW (2026-08-26, lag escape shipped in v0.10.10): NEVER getImageData a canvas
     the frame loop draws — Chromium counts readbacks per canvas and after enough of them silently
     drops that canvas to software rasterization, which is a whole-app lag that builds over minutes
     and resets only on relaunch. Both watchdogs instead blit the ONE pixel they care about into
     this dedicated 1×1 probe canvas (created willReadFrequently, so IT is allowed to be CPU) and
     read THAT. Loss detection is unchanged: a zeroed/dead source blits transparent, and 'copy'
     compositing means a stale opaque probe pixel can never mask a fresh loss. */
  let sentinelCv = null, sentinelCtx = null;
  let probeAtlas = null, probeAtlasCtx = null, probeBatch = null;
  let probeEpoch = 0, pendingProbe = null, completedProbeBatch = null, probeAsyncFailed = false, timedOutProbe = null;
  /* PNG STRIP DECODE (2026-11-22, Andrew: "Starnet feels quite slow … not snappy and smooth"). The async probe's strip
     came back through createImageBitmap(blob) and a draw into the readback canvas, and that draw + getImageData waited on
     the GPU: ~20 ms on the main thread, four times a second, on his real station (a visible hitch at 60 draws/s). The
     strip is a 1-row PNG of N pixels, so its alpha is read from the encoded bytes instead: walk the chunks, inflate IDAT
     (DecompressionStream 'deflate' = zlib), undo the one row's filter (the row above a first row is all zero: Up = None,
     Paeth = Sub, Average = half the left byte). Nothing touches a canvas. Anything unexpected (no DecompressionStream,
     not 8-bit RGBA/RGB, interlaced, another size, a bad stream) answers null and the caller keeps the bitmap path. */
  async function pngAlphaStrip(blob, n) {
    try {
      const Inflate = typeof DecompressionStream === 'function' ? DecompressionStream : null;   // Safari 16.4+: older engines keep the bitmap path
      if (!Inflate || typeof Response !== 'function' || !blob || typeof blob.arrayBuffer !== 'function') return null;
      const b = new Uint8Array(await blob.arrayBuffer());
      const u32 = o => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
      if (b.length < 33 || b[0] !== 137 || b[1] !== 80 || b[2] !== 78 || b[3] !== 71) return null;
      let o = 8, w = 0, h = 0, depth = 0, type = -1, interlace = 0;
      const idat = [];
      while (o + 8 <= b.length) {
        const len = u32(o), d = o + 8, t = String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7]);
        if (d + len > b.length) return null;
        if (t === 'IHDR') { w = u32(d); h = u32(d + 4); depth = b[d + 8]; type = b[d + 9]; interlace = b[d + 12]; }
        else if (t === 'IDAT') idat.push(b.slice(d, d + len));
        else if (t === 'IEND') break;
        o = d + len + 4;
      }
      const ch = type === 6 ? 4 : type === 2 ? 3 : 0;
      if (w !== n || h !== 1 || depth !== 8 || !ch || interlace || !idat.length) return null;
      const raw = new Uint8Array(await new Response(new Blob(idat).stream().pipeThrough(new Inflate('deflate'))).arrayBuffer());
      const f = raw[0];
      if (raw.length < 1 + w * ch || f > 4) return null;
      const px = new Uint8Array(w * ch);
      for (let i = 0; i < px.length; i++) {
        const v = raw[1 + i], left = i >= ch ? px[i - ch] : 0;
        px[i] = f === 1 || f === 4 ? (v + left) & 255 : f === 3 ? (v + (left >> 1)) & 255 : v;
      }
      const alpha = new Uint8Array(w);
      for (let i = 0; i < w; i++) alpha[i] = ch === 4 ? px[i * 4 + 3] : 255;
      return alpha;
    } catch (_) { return null; }
  }
  function resetLossProbe() {
    sentinelCv = sentinelCtx = probeAtlas = probeAtlasCtx = probeBatch = null;
    probeEpoch++; pendingProbe = completedProbeBatch = null;
  }
  function prepareProbeBatch() {
    if(completedProbeBatch){probeBatch=completedProbeBatch;completedProbeBatch=null;return;}
    const now=performance.now(),timedOut=pendingProbe&&now-pendingProbe.started>1000;
    if(pendingProbe&&!timedOut)return;
    if(timedOut){probeAsyncFailed=true;timedOutProbe=pendingProbe;} // at most one stuck encoder job
    pendingProbe=null;
    const requests=[];
    if (cache && cache.baseCv && bakeProbe && !probeOff) {
      const base=cache.baseCv;requests.push([base,bakeProbe.x,bakeProbe.y]);
      if(typeof IndustrialTextures!=='undefined'&&IndustrialTextures.baseLayers)for(const layer of IndustrialTextures.baseLayers(base)){
        const known=detailProbes.get(layer);
        if(known)requests.push([layer,known.x,known.y]);
        else for(const [fx,fy] of [[bakeProbe.x/base.width,bakeProbe.y/base.height],[.5,.5],[.3,.3],[.7,.3],[.3,.7],[.7,.7]])
          requests.push([layer,Math.min(layer.width-1,Math.floor(fx*layer.width)),Math.min(layer.height-1,Math.floor(fy*layer.height))]);
      }
    }
    if(cv && !stageProbeOff)requests.push([cv,0,0]);
    if(!requests.length)return;
    try {
      // Assemble on the GPU first. Reading each plate separately serializes the
      // GPU pipeline several times and caused visible quarter-second hitches.
      // Reusing an exported canvas can make Chromium migrate it to CPU storage.
      // Keep each tiny staging strip fresh so copying GPU sources stays GPU-side.
      if(!probeAsyncFailed || !probeAtlasCtx || probeAtlasCtx.isContextLost?.()){
        probeAtlas=document.createElement('canvas');probeAtlasCtx=probeAtlas.getContext('2d');
      }
      if(probeAtlas.width!==requests.length||probeAtlas.height!==1){probeAtlas.width=requests.length;probeAtlas.height=1;}
      probeAtlasCtx.clearRect(0,0,requests.length,1);
      for(let i=0;i<requests.length;i++){const [c,x,y]=requests[i];probeAtlasCtx.drawImage(c,x,y,1,1,i,0,1,1);}
      const batchOf = alphaAt => {
        const batch=new Map();
        requests.forEach(([c,x,y],i)=>{if(!batch.has(c))batch.set(c,new Map());batch.get(c).set(x+','+y,alphaAt(i));});
        return batch;
      };
      const read = image => {
        if(!sentinelCtx){sentinelCv=document.createElement('canvas');sentinelCtx=sentinelCv.getContext('2d',{willReadFrequently:true});}
        if(sentinelCv.width!==requests.length||sentinelCv.height!==1){sentinelCv.width=requests.length;sentinelCv.height=1;}
        sentinelCtx.globalCompositeOperation='copy';sentinelCtx.drawImage(image,0,0);
        const rgba=sentinelCtx.getImageData(0,0,requests.length,1).data;
        return batchOf(i=>rgba[i*4+3]);
      };
      if(!probeAsyncFailed && probeAtlas.toBlob && typeof createImageBitmap==='function'){
        const job={started:now,epoch:probeEpoch};pendingProbe=job;
        // Encoding the tiny alpha strip requests an asynchronous readback. The
        // animation callback never waits for queued GPU work to complete.
        probeAtlas.toBlob(async blob=>{
          let bitmap,decoded=false;
          try {
            if(!blob)throw Error('probe snapshot unavailable');
            // PNG STRIP DECODE (pngAlphaStrip): the strip's alpha straight from the encoded bytes. Only when that cannot
            // be read does the blob go back through a bitmap and the readback canvas, as before
            const alpha=await pngAlphaStrip(blob,requests.length);
            if(alpha){decoded=true;if(pendingProbe===job&&job.epoch===probeEpoch)completedProbeBatch=batchOf(i=>alpha[i]);}
            else{bitmap=await createImageBitmap(blob);if(pendingProbe===job&&job.epoch===probeEpoch)completedProbeBatch=read(bitmap);}
          }catch(_){/* timeout uses the synchronous backstop if graphics remain unavailable */}
          finally{
            if(bitmap)bitmap.close();
            if((bitmap||decoded)&&timedOutProbe===job){timedOutProbe=null;probeAsyncFailed=false;}
            if(pendingProbe===job&&completedProbeBatch)pendingProbe=null;
          }
        });
      }else probeBatch=read(probeAtlas);
    } catch(_){probeBatch=null;}
  }
  function readAlpha1(src, x, y) {   // alpha 0-255 of src's (x,y); throws propagate to the caller's existing taint/loss handling
    const batch=probeBatch&&probeBatch.get(src),key=x+','+y;
    if(batch&&batch.has(key))return batch.get(key);
    if (sentinelCtx && sentinelCtx.isContextLost?.()) resetLossProbe();
    if (!sentinelCtx) {
      sentinelCv = document.createElement('canvas'); sentinelCv.width = 1; sentinelCv.height = 1;
      sentinelCtx = sentinelCv.getContext('2d', { willReadFrequently: true });
    }
    sentinelCtx.globalCompositeOperation = 'copy';
    sentinelCtx.drawImage(src, x, y, 1, 1, 0, 0, 1, 1);
    return sentinelCtx.getImageData(0, 0, 1, 1).data[3];
  }

  // has the bake's backing store been zeroed under us? (opaque -> transparent is the tell)
  function detailWentBlank() {
    if (typeof IndustrialTextures === 'undefined' || !IndustrialTextures.baseLayers) return false;
    const base = cache.baseCv;
    for (const layer of IndustrialTextures.baseLayers(base)) {
      const known = detailProbes.get(layer);
      if (known) {
        if (readAlpha1(layer, known.x, known.y) === 0) { lostDetailLayer = layer; return true; }
        continue;
      }
      // Confirm an opaque witness independently on each plate: filtered edges
      // need not have the same alpha as the native bake. Empty plates stay inert.
      const points = [[bakeProbe.x / base.width, bakeProbe.y / base.height],
        [.5,.5], [.3,.3], [.7,.3], [.3,.7], [.7,.7]];
      for (const [fx, fy] of points) {
        const x = Math.min(layer.width - 1, Math.floor(fx * layer.width));
        const y = Math.min(layer.height - 1, Math.floor(fy * layer.height));
        if (readAlpha1(layer, x, y) > 0) { detailProbes.set(layer, {x, y}); break; }
      }
    }
    return false;
  }
  function bakeWentBlank() {
    lostDetailLayer = null;
    if (probeOff || !cache || !cache.baseCv) return false;
    if (bakeProbePending) return true;
    if (!bakeProbe) return false;
    try {
      return readAlpha1(cache.baseCv, bakeProbe.x, bakeProbe.y) === 0 || detailWentBlank();
    } catch (e) {
      if (e && e.name === 'SecurityError') { probeOff = true; return false; }
      resetLossProbe(); return true;
    }
  }

  /* Rebuild everything that lives in an offscreen canvas. Only `bakeDirty` is set (never
     `cache = null`): if rederive cannot produce geometry, rebake early-returns and the LAST
     GOOD bake is still better than the honest-but-empty backdrop path. */
  function recoverLostCanvases(now, why) {
    /* BACK OFF ONLY WHEN RECOVERY IS NOT WORKING. A flat cooldown was the obvious guard and it
       was wrong: proved live by wiping the plates five times in a row, where a cooldown earned
       by the FIRST loss made the station sit black through the next one. A recovery that
       restored an opaque bake is proof the GPU is healthy, so the next loss must heal on the
       spot; only a recovery that changed nothing (futile) is evidence of a broken GPU worth
       rate-limiting. Recovering is cheap. Sitting in a black station is not.
       A futile streak waits longer each time (3 s, 6 s, 12 s ... capped at a minute): every retry is a full station bake (~2.5 s
       on a big industrial floor) into a GPU that is not giving canvases back, and a flat 3 s kept the main thread ~80% busy for
       as long as it stayed broken. A restored context or the page coming back starts the streak over. */
    const cooldown = Math.min(RECOVER_MAX_COOLDOWN_MS, RECOVER_COOLDOWN_MS * 2 ** Math.max(0, futileRecoveries - 1));
    if (futileRecoveries > 0 && now - lastRecoverAt < cooldown) return false;
    lastRecoverAt = now; recoveries++;
    try {
      console.warn('[world] cached canvases lost (' + why + ') — rebuilding station + sky + ground (recovery #' + recoveries + ')');
    } catch (_) {}
    bakeDirty = true; bakeProbe = null;
    resetLossProbe();
    try { if (typeof IndustrialTextures !== 'undefined' && IndustrialTextures.restoreMaterials) IndustrialTextures.restoreMaterials(); } catch (_) {}
    // the prop catalog is re-prepared once per loss, not per futile retry: PropRemaster retries its own failed entries, and
    // watchCanvasLoss re-prepares it again once the GPU gives an opaque bake back
    if (!futileRecoveries) restorePropArt();
    try { if (typeof SpaceBG !== 'undefined' && SpaceBG.invalidate) SpaceBG.invalidate(); } catch (_) {}
    try { if (typeof Terrain !== 'undefined' && Terrain.invalidate) Terrain.invalidate(); } catch (_) {}
    return true;
  }
  function restorePropArt() {
    try { if (typeof PropRemaster !== 'undefined' && PropRemaster.restore) PropRemaster.restore(); } catch (_) {}
  }

  /* per-frame (throttled) sentinel read — called from frameBody. Heals in THIS frame: rebake()
     re-records the probe, so whether the fresh plate came back opaque is knowable immediately,
     which is what tells a healthy GPU apart from a broken one. */
  function watchCanvasLoss(now) {
    if (now - lastProbeAt < PROBE_MS) return;
    lastProbeAt = now;
    if (!bakeWentBlank()) { futileRecoveries = 0; return; }
    if (lostDetailLayer && IndustrialTextures.discardBaseLayer) {
      IndustrialTextures.discardBaseLayer(cache.baseCv, lostDetailLayer);
      detailProbes = new WeakMap(); lostDetailLayer = null;
      recoveries++; futileRecoveries = 0;
      return; // native bake is intact; do not stall the frame rebaking the entire station
    }
    const streak = futileRecoveries;
    if (!recoverLostCanvases(now, 'bake sentinel went transparent')) return;
    rebake();
    futileRecoveries = bakeProbe ? 0 : futileRecoveries + 1;
    if (streak && bakeProbe) restorePropArt();   // the GPU is back after a broken spell: prop art prepared during it may be blank too
  }

  /* ---------- STAGE CONTEXT LOSS — the OTHER way the station goes black ----------
     User report, 2026-08-24: the whole viewport black — no agents, no props — HUD alive,
     every 10-20 minutes, permanent until an app restart. The bake watchdog above cannot see
     that mode: it probes the OFFSCREEN bake plate, and in this failure the offscreen caches
     are fine — it is the VISIBLE stage's own 2D context that died. A dead 2D context no-ops
     every draw call silently, so the loop keeps "painting" a canvas that displays nothing.
     preventDefault() on 'contextlost' asks the browser to restore it, but when
     'contextrestored' never arrives (repeated GPU-process resets do this) the page holds the
     only reference to a context that will never work again. The ONLY recovery then is a new
     canvas element with a new context — invalidating caches cannot help.

     Detection is the same philosophy as the bake sentinel: the frame's last act paints ONE
     opaque black pixel at (0,0) (invisible — that corner is vignetted space). A live context
     leaves alpha 255 there; a dead one leaves the transparent void of its zeroed backing
     store. `isContextLost()` is consulted too when the runtime offers it, but the pixel is
     the proof that needs no cooperation. */
  let stageProbeArmed = false;   // set by the first opaque heartbeat read — proof this stage CAN paint (a fresh canvas is transparent and innocent)
  let stageProbeOff = false;     // getImageData refused for SECURITY (tainted) — disable, never spam. Other throws are treated as loss, not taint.
  let stageDeadSince = 0;        // first probe that found the heartbeat gone (0 = healthy); survives a rebuild until a healthy read proves the cure
  let lastStageProbeAt = 0;
  let stageRebuilds = 0;         // total stage rebuilds this session (telemetry for _dbgStageState)
  let stageFutile = 0;           // rebuilds not yet proven by a healthy read — only THIS rate-limits retries (same law as futileRecoveries)
  let lastStageRebuildAt = 0;
  const STAGE_GRACE_MS = 3000;   // give 'contextrestored' its chance first, and absorb innocent one-probe blanks (a resize clears the bitmap mid-frame)

  // the frame's last act: one opaque pixel a dead context cannot fake (see block comment above)
  function paintStageHeartbeat() {
    if (!ctx) return;
    try {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, 1, 1);
    } catch (_) {}
  }

  function stageWentBlank() {
    if (stageProbeOff || !cv || !ctx || cv.width < 2 || cv.height < 2) return false;
    try {
      const a = readAlpha1(cv, 0, 0);   // via the probe canvas — reading the VISIBLE stage directly de-accelerates it (THE READBACK LAW)
      if (a > 0) { stageProbeArmed = true; return false; }
      return stageProbeArmed;   // transparent before the first proven paint is a fresh canvas, not a loss
    } catch (e) {
      if (e && e.name === 'SecurityError') { stageProbeOff = true; return false; }   // tainted: unknowable forever, stand down
      return stageProbeArmed;   // a lost context may THROW on readback — an unreadable stage is no healthier than a blank one
    }
  }

  function watchStageLoss(now) {
    if (now - lastStageProbeAt < PROBE_MS) return;
    lastStageProbeAt = now;
    let lost = false;
    try { lost = !!(ctx && typeof ctx.isContextLost === 'function' && ctx.isContextLost()); } catch (_) {}
    if (!lost && !stageWentBlank()) { stageDeadSince = 0; stageFutile = 0; return; }
    if (!stageDeadSince) { stageDeadSince = now; return; }
    if (now - stageDeadSince < STAGE_GRACE_MS) return;   // the restore window (and the innocent-blank filter)
    /* Same backoff law the bake watchdog earned live: never rate-limit the remedy on a timer,
       rate-limit it on whether it WORKED. A rebuild is proven by the next healthy heartbeat
       read (which clears stageFutile above); until then further attempts wait out the cooldown. */
    if (stageFutile > 0 && now - lastStageRebuildAt < RECOVER_COOLDOWN_MS) return;
    lastStageRebuildAt = now;
    stageFutile++;   // provisional — the first healthy probe after the rebuild clears it
    rebuildStage('context dead ' + Math.round((now - stageDeadSince) / 1000) + 's with no restore');
    // the REST of this frame draws onto the fresh context — detect and heal share one frame, no black flash
  }

  /* The dead canvas is unsalvageable; its replacement must be indistinguishable: same attributes
     (id carries the CSS), same bitmap size, same input wiring (the old node's listeners died with
     it), same ResizeObserver watch. Everything else in the file reaches the stage through the
     closure `cv`/`ctx`, so swapping those two references completes the transplant. */
  function rebuildStage(reason) {
    if (!cv) return false;
    try {
      const old = cv, fresh = document.createElement('canvas');
      for (const a of old.attributes) { try { fresh.setAttribute(a.name, a.value); } catch (_) {} }
      fresh.width = old.width; fresh.height = old.height;
      const g = fresh.getContext('2d');
      if (!g) return false;
      if (old.parentNode) old.parentNode.replaceChild(fresh, old);
      cv = fresh; ctx = g;
      drag = null; hoverAgent = null; hoverBeltTile = null; hoverOutbox = null; hoverCrate = null; hoverBay = null; hoverPlate = null; hoverDesk = hoverCap = null;   // pointer state died with the old node
      wireStageInput();
      try { if (ro) { ro.disconnect(); ro.observe(cv.parentElement || cv); } } catch (_) {}
      resize();
      stageRebuilds++;
      try { console.warn('[world] stage canvas rebuilt (' + reason + ') — rebuild #' + stageRebuilds); } catch (_) {}
      return true;
    } catch (e) { return false; }
  }

  /* ---------- G0.7 empty-room honesty: can this agent's runs actually pass the COMPUTE GATE? ----------
     Only decidable for a BAY-BOUND agent — the bay's room is the capability seam the sidecar resolves
     tools from (station.bayObjects mirrors resolveTools' input, incl. the dedicated-PC rule). The HERO
     gets compute as the interactive freebie (see heroCaps) and a bayless summoned worker runs on lead-
     conferred access — both are always OK here: we never claim a lie we cannot prove. Cached per geo
     generation (computeOkCache cleared in rederive) so the per-frame lit check stays O(1). */
  const computeOkCache = new Map();   // agentId -> bool
  function agentComputeOK(aid) {
    if (!station || !aid || (agent && aid === agent.id)) return true;
    if (typeof station.agentRoomId !== 'function' || typeof station.bayObjects !== 'function') return true;
    if (!station.agentRoomId(aid)) return true;   // no bay -> not room-resolved -> can't honestly call it dark
    const hb = homeBayOf(aid);   // (multi-bay) the room of the agent's HOME bay (its desk room when it has a desk)
    return station.bayObjects(aid, hb ? hb.id : undefined).some(o => (o && typeof o === 'object' ? o.objectType : o) === 'computer');
  }
  function computeOkFor(aid) {
    if (!computeOkCache.has(aid)) computeOkCache.set(aid, agentComputeOK(aid));
    return computeOkCache.get(aid);
  }

  // a PLACED workstation prop lights its screens while the agent assigned to it is working (mirrors the synthetic
  // desk's work-glow + the bay-lit pattern) — so an assigned desk reads as "its agent is here, working".
  // (The agent's desk + seat are resolved by the shared deskPropFor/deskSeat helpers defined further below.)
  function workstationLit(p) {
    if (!p.agentId || !isWorkstationProp(p.t)) return false;
    const b = agent && p.agentId === agent.id ? agent : crew.find(x => x.agentId === p.agentId);
    if (!b?.working || b.operatorPost?.seat) return false;
    if (b === agent) return true;
    // G0.7 EMPTY-ROOM HONESTY: a bay whose room grants no COMPUTE cannot actually run — its screens
    // stay dark even in the working pose (the run dies at the compute gate; capdenied shows why).
    return computeOkFor(p.agentId);
  }

  // Physical presence powers the remastered glass independently of backend work.
  // An assigned agent walking, waiting or seated elsewhere must not wake this CRT.
  function bodyAtWorkstationSeat(body, at) {
    if (!body || body.unplaced || !body.sitting || body.state === 'walk' || body.target || !at) return false;
    const foot = seatFoot(at);
    return Number.isFinite(body.px) && Number.isFinite(body.py) &&
      Math.hypot(body.px-foot.x, body.py-foot.y) <= 1;
  }
  function workstationOccupied(p) {
    if (!p.agentId || !isWorkstationProp(p.t)) return false;
    const body = agent && p.agentId === agent.id ? agent : crew.find(b => b.agentId === p.agentId);
    if(typeof CrewLife !== 'undefined' && (!body || !body.sitting || body.unplaced || body.target || body.state==='walk'))return false;
    const home = deskPropFor(p.agentId);
    return !!(home && home.id === p.id && bodyAtWorkstationSeat(body, deskSeat(p)));
  }

  // the workstation: the hero's ASSIGNED desk if it placed one, else a 2-wide desk on the spawn room's north wall.
  function placeDesk() {
    blocked = new Set();
    // Reserve confirmed footprints only. Drafts draw but never change paths.
    if (typeof FloorRoutes !== 'undefined') for (const p of FloorRoutes.stations?.(station,geo) || []) if (!p.preview)
      for (let y=p.y; y<p.y+p.h; y++) for (let x=p.x; x<p.x+p.w; x++) blocked.add(x+','+y);
    DeskSeats.indexDuty(geo, blocked, T);
    deskPropId = null; deskFace = 'north';
    // 1) the hero's own assigned workstation prop → THAT desk is its seat (it walks here + sits when tasked).
    //    Uses the SAME desk+seat resolver as crew (deskPropFor/deskSeat) so the hero & crew seat identically.
    const home = agent && deskPropFor(agent.id), hs = home && deskSeat(home);
    if (home && hs) {
      desk = { tx: home.x, ty: home.y, w: home.w || 1, h: home.h || 1 }; seat = { tx: hs.tx, ty: hs.ty, cx: hs.cx, cy: hs.cy, face: hs.face };
      deskPropId = home.id; deskFace = hs.face;
      for (let dx = 0; dx < (desk.w || 1); dx++) for (let dy = 0; dy < (desk.h || 1); dy++) blocked.add((desk.tx + dx) + ',' + (desk.ty + dy));
      return;   // the placed prop + its chair are drawn by the render loop (skip the synthetic desk/chair)
    }
    if ((home && PropAnchor.isDuty?.(home)) || geo.homeBays?.[agent?.id]) { desk = seat = null; return; }
    // 2) fallback: the auto workstation on the spawn room's north wall, seat one row below.
    const sid = station.spawnRoomId(), z = sid && geo.zones[sid];
    if (!z || (z.x2 - z.x1) < 1 || (z.y2 - z.y1) < 1) { desk = seat = null; return; }
    let dtx = z.x1 + Math.max(1, Math.floor((z.x2 - z.x1) / 2));
    if (dtx + 1 > z.x2) dtx = Math.max(z.x1, z.x2 - 1);
    const dty = Math.min(z.y1 + 1, z.y2 - 1);
    desk = { tx: dtx, ty: dty, w: 2, h: 1 };
    seat = { tx: dtx, ty: Math.min(dty + 1, z.y2), cx: dtx + 0.5 };   // 2-wide desk -> centre sits on the tile seam
    blocked.add(dtx + ',' + dty); blocked.add((dtx + 1) + ',' + dty);
  }
  // Artwork readiness changes the available desk front, not station geometry. Refresh
  // the hero's cached seat without rederiving the floor or interrupting unrelated trips.
  function refreshWorkstationSeats() {
    if (!geo || !station) return;
    const previous = seat;
    placeDesk();
    const same = previous === seat || (previous && seat
      && ['tx', 'ty', 'cx', 'cy', 'face'].every(k => previous[k] === seat[k]));
    if (!agent || agent.goal !== 'work' || same) return;
    // The old chair may already have been reached while images were loading. Leave
    // the body where it is and let the existing work loop walk to the new front.
    agent.pathPts = null; agent.target = null; agent.sitting = false;
    agent.state = 'idle'; agent.workRetryAt = 0;
  }
  // walk the hero to its work seat (wait in place if unreachable) + enter the 'work' goal — the shared "now sit
  // and work" step, reached EITHER straight from on-duty OR after the conveyor-fetch leg below.
  function goToSeat(now) {
    agent.goal = 'work';
    if (!seat || !setPathTo({ x: seat.tx, y: seat.ty })) {
      agent.pathPts = null; agent.target = null; agent.state = 'idle'; agent.sitting = false;
      agent.working = true; agent.settleUntil = 0; agent.workRetryAt = now + 750;
      // Keep real work visible while the floor is unreachable; retry without fabricating travel.
      return;
    }
    /* ALREADY STANDING ON THE SEAT TILE — sit down NOW instead of waiting for a walk that will never
       happen. geo.path returns [] (truthy!) for a same-tile route, so setPathTo reports "walk armed"
       with ZERO waypoints: nextWaypoint nulls the target, the walk stepper never fires arrive(), and
       `working` (set only by arrive's settle beat) stays false FOREVER. Nothing recovers it — the
       stuck-walker self-heal above only drops the walk POSE, and the desk-trip seize is gated on
       `goal !== 'work'`, which is already 'work'. Same `if (!self.target) arrive(now)` idiom the other
       zero-length callers use (tend / gaze / rounds).
       THE PATH THAT GETS HERE IS THE APPROVAL WALK: team.dispatch requires consent, so DELEGATING
       raises a permission.prompt; resolveWaitAnchor falls back to the hero's OWN desk when the floor
       has no airlock/mission board, so the trip back after permission.response is zero-length. The
       overseer then stood at its desk NOT working for the rest of a provably live run while COMMS and
       the crew panel both said WORKING (2026-07-27). Truthful telemetry cuts both ways: the world may
       no more assert idle over a live run than a panel may assert work over a dead one. */
    agent.workRetryAt = 0;
    if (!agent.target) arrive(now);
  }
  // G4 feature 1: resolve WHERE the permission-blocked hero waits, honestly from the live floor. Reuses the
  // pure WaitAnchor ladder (airlock → mission board → own desk) + PropAnchor's approach-tile law, and clamps
  // the anchor into the agent's zone (wait at the nearest in-zone tile when the anchor is outside its area).
  // Returns { tx, ty, face, source } | null (null → the caller just stands in place at the desk).
  function resolveWaitAnchor() {
    if (typeof WaitAnchor === 'undefined' || !geo) return null;
    const zone = zoneFor(agent);
    // the nearest walkable, in-zone tile to a target — a small expanding-ring scan (no path, just proximity).
    function nearestInZone(tile) {
      if (!tile) return null;
      for (let r = 0; r < 12; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;   // ring shell only
        const tx = tile.tx + dx, ty = tile.ty + dy;
        if (geo.walkable(tx, ty, blocked) && tileInZone(zone, tx, ty)) return { tx, ty };
      }
      return null;
    }
    const home = agent && deskPropFor(agent.id), hs = home && deskSeat(home);
    const fallbackSeat = hs ? { tx: hs.tx, ty: hs.ty, face: 'south' } : (seat ? { tx: seat.tx, ty: seat.ty, face: 'south' } : null);
    return WaitAnchor.resolve({
      props: geo.props || [],
      anchorOf: (prop) => (typeof PropAnchor !== 'undefined' ? PropAnchor.deriveAnchor(prop, geo, { approach: 'south', extra: blocked }) : null),
      seat: fallbackSeat,
      zoneAllows: (tx, ty) => tileInZone(zone, tx, ty),
      nearestInZone
    });
  }
  // Crew approvals are tracked by prompt ID; a waiting body holds position until its last prompt clears.
  function crewIsAwaiting(b) { return !!(b && b.pendingApprovals && b.pendingApprovals.size); }
  function enterCrewAwait(p) {
    const b = p && bodyForAgent(p.agentId);
    if (!b || b === agent || !p.promptId) return;
    if (!b.pendingApprovals) b.pendingApprovals = new Map();
    const now = performance.now();
    if (!crewIsAwaiting(b)) b.awaitResumeWork = !!b.working;
    b.pendingApprovals.set(p.promptId, { at: now, runId: p.runId || null, question: p.tool === 'brief.ask' });
    if(typeof CrewLife !== 'undefined'){deckLife.offDutyCut(b,performance.now(),true);b._addressed=false;}
    seizeFromIdle(b);
    b.working = false; b.sitting = false; b.goal = 'awaiting'; b.state = 'idle';
    b.target = null; b.pathPts = null;
    if (b.say && /working|on it/.test(b.say.text || '')) b.say = { text: '', until: 0 };
  }
  function clearCrewAwait(b, promptId, resume) {
    if (!crewIsAwaiting(b)) return;
    if (promptId) b.pendingApprovals.delete(promptId); else b.pendingApprovals.clear();
    if (crewIsAwaiting(b)) return;
    b.working = resume !== false && !!b.awaitResumeWork && (b.workUntil > performance.now() || agentRunsLive(b.agentId) > 0);
    b.awaitResumeWork = false;
    if (b.goal === 'awaiting') { b.goal = null; b.state = 'idle'; b.idleUntil = 0; }
    b.workRetryAt = 0;
  }
  function reconcileCrewAwaits(prompts) {
    for (const p of prompts) if (p && p.agentId && p.promptId) enterCrewAwait(p);
    for (const b of crew) if (crewIsAwaiting(b)) {
      const live = new Set(prompts.filter(p => p && p.agentId === b.agentId).map(p => p.promptId));
      for (const id of Array.from(b.pendingApprovals.keys())) if (!live.has(id)) clearCrewAwait(b, id, true);
    }
  }

  // The lead keeps its established walk-to-wait-anchor behavior.
  function enterAwait(prompt) {
    if (!agent || agent.unplaced) return;
    if (awaitPrompt && prompt && awaitPrompt.promptId === prompt.promptId) return;
    awaitPrompt = prompt || { promptId: '' };
    awaitStampAt = (typeof performance !== 'undefined') ? performance.now() : fnow;   // E2: stamp the await TTL
    awaitArrived = false;
    awaitAnchor = resolveWaitAnchor();
    if(typeof CrewLife !== 'undefined'){deckLife.offDutyCut(agent,awaitStampAt,true);agent._addressed=false;}
    // seize the body out of the desk pose so tick re-paths it to the anchor (mirrors the summon re-seize)
    releaseSeat();
    agent.goal = 'awaitwalk'; agent.sitting = false; agent.working = false; agent.stilling = false;
    agent.usingProp = null; agent.watchProp = null; agent.target = null; agent.pathPts = null;
    agent.pauseUntil = 0; agent.pauseLook = null; agent.state = 'idle';
    if (awaitAnchor) agent.dir = awaitAnchor.face || 'south';
  }
  // CLEAR the await state (permission.response arrived). The run resumes (approve) or ends (deny) server-side;
  // either way the body leaves the anchor. We drop back to the desk-trip: if the run is still live it re-arms
  // 'task' via its next tool call (chat.js walkToDesk); a denied/ended run flips to idle via run.end.
  function clearAwait() {
    if (!awaitPrompt) return;
    awaitPrompt = null; awaitAnchor = null; awaitArrived = false;
    if (agent && (agent.goal === 'awaitwalk' || agent.goal === 'awaiting')) {
      agent.goal = null; agent.target = null; agent.pathPts = null; agent.state = 'idle'; agent.idleUntil = fnow + 200;
    }
  }
  // G4 feature 2: the MISSION BOARD's approach tile (where the agent stands to pin), via the shared anchor law.
  function boardAnchorTile() {
    if (!geo || !geo.props || typeof PropAnchor === 'undefined') return null;
    const board = geo.props.find(p => p && p.t === 'missionboard');
    if (!board) return null;
    const a = PropAnchor.deriveAnchor(board, geo, { approach: 'south', extra: blocked });
    return a ? { tx: a.tx, ty: a.ty, face: a.face } : null;
  }
  // when the pending-proposal count RISES past the mark, send the idle hero to the board to pin (once per new
  // proposal). Gated to a free, idle hero (never interrupts a task/talk/await/leisure walk) — the pin is a
  // projection, not a gate: if the agent is busy the card still shows on the board; the WALK just plays later.
  function maybePinProposal(now, count) {
    if (now - pinCheckAt < 400) { if ((count | 0) > pinnedCount) noteDue(pinCheckAt + 400, now); return; }   // STILL: a waiting pin walk re-checks on its own vsync
    pinCheckAt = now;
    if (!agent || agent.unplaced) return;
    if ((count | 0) <= pinnedCount) { if ((count | 0) < pinnedCount) pinnedCount = count | 0; return; }   // count dropped (accepted/declined) → lower the mark so a later re-propose re-pins
    // only launch the walk when the hero is genuinely free (idle, not seized, not already pinning)
    if (activity !== 'idle' || awaitPrompt || agent.working || agent.sitting || agent.goal === 'pin') return;
    const tile = boardAnchorTile();
    if (!tile) { pinnedCount = count | 0; return; }   // no reachable board approach → count as pinned (the card still shows), skip the walk
    pinTargetTile = tile;
    agent.goal = 'pin'; agent.usingProp = null; agent.watchProp = null; agent.target = null; agent.pathPts = null;
    agent.sitting = false; agent.working = false; agent.state = 'idle';
    if (!setPathTo({ x: tile.tx, y: tile.ty })) { pinFlourishAt = now; pinnedCount = count | 0; agent.goal = null; }   // unreachable → count it pinned, no walk
  }
  /* TIER D · D5 beat 2 — MISSION-BOARD POST. When the frontend-visible task/mission queue is NON-EMPTY, the board
     is inside the hero's zone, and the hero is idle+free, occasionally (rare, ~2-4 min cooldown) the OVERSEER walks
     to the MISSION BOARD, faces it, and surveys the queue a beat (3-6s) before returning to its business. Rides the
     goal machinery like the 'pin' beat (goal 'post'); it IS a noticeable beat, so it ARMS the D2 station budget on
     fire (armBeat — quieting crew beats in its shadow). It is NOT itself budget-gated: crewBeatDamp returns 1 for
     the hero unconditionally (J1 parity), and this beat is hero-only, so a damp check here would be provably inert
     — its rarity comes from the 2-4 min postCd. Board out-of-zone or absent ⇒ pure no-op (no reach, no exception). The
     queue count is read from missionPinCounts (mpOpen), state the frontend ALREADY holds (QuestStore projection,
     cached 1Hz) — no new bus round-trip (G1). Hero-only: only ever called for `agent`. */
  function maybeBoardPost(now) {
    if (!agent || agent.unplaced) return false;
    if (now < postCd) return false;
    if ((missionPinCounts(now)[0] | 0) <= 0) return false;       // queue empty → the overseer has nothing to survey (no-op; N=1-with-no-queue path draws no further RNG)
    const tile = boardAnchorTile();
    if (!tile) return false;                                     // no board / no reachable approach → no reach (out-of-zone board is caught below via the zone clamp)
    if (!tileInZone(zoneFor(agent), tile.tx, tile.ty)) return false;   // board approach outside the hero's zone → no-op (containment; with crew present the hero may be caged to its own room)
    if (!setPathTo({ x: tile.tx, y: tile.ty })) return false;    // unreachable → skip (leaves postCd untouched; re-considered next idle tick)
    postTargetTile = tile;
    agent.goal = 'post'; agent.usingProp = null; agent.watchProp = null; agent.sitting = false; agent.working = false; agent.stilling = false; agent.state = 'idle';
    // HARD UNTIL (hunt 3): a walk-cap on studyUntil so a board deleted/refit mid-walk (path cleared, arrive never
    // fires) can NEVER strand the 'post' goal — the dwell-release branch frees it by this ceiling even without an
    // arrival. arrive() overwrites this with the real 3-6s survey hold once the board is reached.
    agent.studyUntil = now + 12000;
    postCd = now + U.irnd(120000, 240000);                       // 2-4 min per-hero cooldown
    armBeat(now);                                                // count it against the shared station beat budget (G5)
    if (!agent.target) arrive(now);                             // already standing on the approach tile → survey now
    return true;
  }
  // A selected home workstation anchors personal work without changing routing.
  function homeBayOf(aid) {
    if (!geo || !geo.props || !aid) return null;
    const home = geo.homeBays?.[aid] || (routingPlan && routingPlan.entryDock ? routingPlan.entryDock[aid] : null);
    const bays = geo.props.filter(p => p.t === 'bay' && p.agentId === aid);
    if (!bays.length) return null;
    return (home && bays.find(p => p.id === home)) || bays[0];
  }
  // Jobs own their workstation independently of the current camera focus.
  const operators = typeof Workstation !== 'undefined' && Workstation.operators?.();
  // A freestanding line station is operated in place. Reuse normal movement,
  // collision avoidance and traffic rules. Never fabricate a chair on a belt.
  function stepOperator(b, aid, dt, now) {
    const dock=b.conveyorDockId, post=b.operatorPost;
    const workflow=dock && typeof FloorRoutes!=='undefined' && FloorRoutes.owns(dock);
    const projected=workflow && FloorRoutes.stations?.(station,geo)?.find(p=>!p.preview && p.id===dock && p.agentId===aid);
    const id=(workflow ? projected?.id : dock) || geo.homeBays?.[aid];
    if (!id) { b.operatorPost=null; return false; }
    if (!post || post.geo !== geo || post.id !== id || (!post.seat && now >= b.postRetryAt)) {
      const cur = tileOf(b.px, b.py), hard = movementBlockers(b, blocked);
      const reachable = (x,y) => !!geo.path(cur.x,cur.y,x,y,hard);
      const front=projected?.approach, clear=movementBlockers(b,beltUnion());
      const tile=front && geo.walkable(front.x,front.y,clear) && reachable(front.x,front.y) ? front :
        typeof RoomScope !== 'undefined' && RoomScope.conveyorApproachTile(geo,clear,aid,projected?null:id,projected,reachable);
      const seat = tile ? {tx:tile.x, ty:tile.y, face:tile.face} : null;
      b.operatorPost = {geo, id, seat};
      b.postRetryAt = seat ? 0 : now + 1200;
      if (seat || post?.seat) {
        b.target = b.pathPts = null; b.sitting = false; b.workRetryAt = 0;
        if (b === agent) { releaseSeat(); b.goal = null; }
      }
    }
    const s = b.operatorPost.seat;
    if (!s) return false;    // paired port, missing, or unreachable: use the home computer
    if (b === agent) b.goal = 'operate';
    b.working = true;
    stepCrewToSeat(b, s, dt, now, 48);
    const arrived = b.sitting;
    b.sitting = false;
    if (!arrived && !b.target && (b.workRetryAt > now ||
        tileBlockedFor(movementBlockers(b, blocked),s.tx,s.ty))) b.operatorPost = null;
    return true;
  }

  function spawnTileLocal() {
    const sid = station.spawnRoomId(), z = sid && geo.zones[sid];
    const cx = z ? ((z.x1 + z.x2) >> 1) : (geo.COLS >> 1);
    const cy = z ? ((z.y1 + z.y2) >> 1) : (geo.ROWS >> 1);
    if (geo.walkable(cx, cy, blocked)) return { x: cx, y: cy };
    for (let r = 1; r < 14; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (geo.walkable(cx + dx, cy + dy, blocked)) return { x: cx + dx, y: cy + dy };
    }
    return { x: cx, y: cy };
  }

  function placeAgent() {
    releaseSeat();   // re-homing → drop any couch seat claim + on-couch render
    const t = spawnTileLocal(), f = footOf(t.x, t.y);
    agent.px = f.x; agent.py = f.y; agent.unplaced = false;
    agent.pathPts = null; agent.target = null; agent.sitting = false; agent.working = false; agent.state = 'idle';
    agent.goal = null; agent.usingProp = null; agent.watchProp = null;
  }

  /* TRANSIT READING (the phantom-teleport fix). A standing body's tile is its position; a WALKING body's
     is not. footOf anchors a foot to the BOTTOM edge of its tile (ly*T + T - 1) while tileOf floors py/T,
     so the straight segment between two perfectly legal feet passes through pixel rows that belong to the
     tile BELOW the destination. Walk from foot(8,4) to foot(7,3) and the interpolated body reports
     8,4 → 7,4 → 7,3 — and if 7,4 holds a blocking prop (the seed floor's bar), this backstop read a
     healthy body as off-floor and re-homed it to the spawn tile mid-stride. That is what the "it
     teleported out of nowhere" report was: not a body in the void, a body between two tiles.
     So: never re-home a body that is following a path. This costs NO coverage, because every way a body
     can actually become stranded ALSO clears its path — an origin shift drops pathPts/target in
     rederive's re-frame block, and a floor reclaimed underfoot re-derives and does the same. A body with
     a live target is walking a route that was validated against this very grid when it was laid, so the
     backstop simply waits one tick for the path to be dropped and then does its job as before. */
  function ensureAgentValid() {
    const cur = tileOf(agent.px, agent.py);
    if (geo.walkable(cur.x, cur.y, blocked)) return;
    if (agent.target) return;   // mid-walk — the tile reading is a transit artefact, not a stranded body (see TRANSIT READING)
    placeAgent();   // floor reclaimed under the agent — re-home to the spawn room
  }

  /* ---------- agent lifecycle ---------- */
  function spawn(a) {
    // a fresh hero body owns a fresh floor: drop EVERY crew body left over from a previous agent on this
    // same page (NEW AGENT keeps this module alive — nothing tears it down). Otherwise the prior agent's
    // SUMMONED crew (which loadStation deliberately preserves) would haunt the newborn's "fresh" station.
    // Safe for RESUME: enterGame re-derives plan crew (syncCrewFromPlan) and re-spawns the rehydrated
    // summoned crew (spawnAgent loop) immediately after this call, so a resumed crew is rebuilt, not lost.
    crew = [];
    occupiedSeats.clear();   // W5: couch-cushion CLAIMS live in this module-level Set, NOT on the body objects we just
                             // dropped — so without this a body lounging at switch time leaks its seatKey forever, and a
                             // reissued prop id (worldmodel _nid reseeds low on a fresh station) collides → a brand-new
                             // couch reads "full" over a physically EMPTY cushion. spawn()-only, same rationale as below.
    beltWatch = null;        // the belt-watch claim is the same shape of module-level claim, held by a body we just dropped
    // …and with it every other scrap of the PREVIOUS agent's session that lives on this page. These reset
    // here (the per-agent hero (re)spawn), NOT in loadStation — loadStation also runs on a same-agent BUILD MODE,
    // where the running economy/belts MUST persist. spawn() runs only on wake/resume, so a refit is untouched.
    if (floor) floor.reset();           // W1: factory-floor economy (spend/slag/yield) — no inherited numbers on a new HUD
    if (slaglog) slaglog.reset();       // W1: wasted-spend post-mortems
    if (convey) convey.reset();         // W2: drop the prior agent's in-flight belt crates
    chanQueues.clear(); serverLit.clear();   // W3: no phantom backlog gauge / no body stuck "working" from a prior run
    xpAgent = null; xpByAgent.clear();  // W4: name-tag level chip re-seeds from XpStore on enterGame
    levelUpAt = 0; lastSlagAt = -1e9; lastOutboxFlash = -1e9;   // W4: one-shot beats don't replay into the newborn
    agent = {
      id: a.id, name: a.name, color: a.color || '#5ad0ff', skin: a.skin || DATA.DEFAULT_SKIN,
      px: 0, py: 0, dir: 'south', state: 'idle', sitting: false, working: false, unplaced: true,
      // `phase` MUST stay an INTEGER — phaseOf() uses it as a PHASES[] index (world.js ~2660), so a float
      // there indexes undefined and kills the whole idle/mood engine. `aph` is the separate FLOAT sprite
      // offset: b.phase alone is a whole-frame offset, which left every body ticking its walk cycle on the
      // SAME 100ms boundaries (the crew animated in visible lockstep). A fractional offset de-syncs them.
      phase: U.hash(a.id) % 6, aph: (U.hash(a.id) % 600) / 100, target: null, pathPts: null, pathIdx: 0, idleUntil: 0, goal: null, say: { text: '', until: 0 },
      usingProp: null, useUntil: 0, useFace: 'south', useSit: false,  // idle leisure: which prop the agent is at + dwell timer + pose
      lastFun: null, lastFunUntil: 0,   // recent-choice penalty; a sole recent prop is skipped, a multi-prop room stays non-deterministic
      deskVisitCd: 0, exploreCd: 0,     // stop desk loops; periodically take one bounded trip beyond the current room
      watchProp: null,   // lounge: the TV the couch-sitter is watching (kept lit while it watches)
      // seat-on-couch: logical pos stays on the approach tile, but it RENDERS at seat{Px,Py} ON the couch
      seated: false, seatPx: 0, seatPy: 0, seatKey: null, pendSeat: null,
      // awareness & curiosity: head-turn glance (drawBody reads agent.glance), study/observe dwell, fidget + notice cooldowns
      glance: null, glanceCd: 0, nextFidget: 0, studyUntil: 0, noticeCd: 0, studyKey: null,
      summonGlanceCd: 0,   // Tier C / C-Beat1: per-observer refractory so a summon-glance fires once per event, not every frame (runtime-only)
      neighborGlanceCd: 0, // Tier C / C-Beat2: per-body cooldown so two idle neighbors don't re-roll a mutual glance the instant the last lapses (runtime-only)
      barJoinCd: 0, barJoinUntil: 0,   // rare same-room join at an occupied bar; planSeat still owns the actual sit
      // INNER LIFE: a fixed temperament + three slow-draining needs that drive WHICH goal it pursues
      pers: makePersonality(a.id),
      needs: { rest: U.irnd(72, 92), stim: U.irnd(72, 92), social: U.irnd(72, 92) },   // born content; drifts into wants over the first minute
      lastTaskAt: 0, thinkUntil: 0, settleUntil: 0, trackUntil: 0,   // machine-state timers (think-before-work, settle-before-typing, downtime, body-track)
      quirkKind: null,   // which rare quirk is currently playing (drives the gaze flavor in maybeGlance)
      placeTarget: null, removeId: null,   // pending station edit when goal==='place' (add decor at target, or remove its own)
      roundsQueue: null, roundsCd: 0,   // caretaker-lap stop queue + cooldown
      fond: new Map(), revisitCd: 0,   // SPATIAL MEMORY: tileKey -> affection; builds where it dwells, drives revisit-a-haunt + mourning
      pauseUntil: 0, pauseLook: null, pauseCd: 0, yieldCd: 0, lookBackCd: 0,   // CONSIDERED MOVEMENT: brief mid-stroll holds, belt-yield to cargo, the rare double-take
      attn: null, drive: null, driveUntil: 0,   // CONTINUITY OF ATTENTION: the neighbourhood it is currently occupied with (attn) + the drive it is mid-way through satisfying (drive/driveUntil) — see the CONTINUITY block above decideIdle
      stilling: false,   // STILLNESS: true during a real CONTENT=STILL quiet hold (suppresses the ambient swivel + cargo body-track)
      wakePhase: 0,   // FIRST LIGHT: the wake-ritual sub-beat sequencer (driven by studyUntil; reset on exit + on a BUILD MODE drop)
      quirkCd: 0, offbeatCd: 0   // J2: per-body quirk/off-beat gates (read/written via self in maybeQuirk/offbeat) — uniform with the crew init shape; self===agent keeps the hero byte-identical
    };
    self = agent;   // B1: track the hero from birth so engine helpers called BEFORE the first tick (awakening / mouse handlers via setGlance/releaseSeat) act on the hero — self is restored to agent every tick anyway
    if (geo) placeAgent();
  }

  /* a stable temperament derived from the agent id (no RNG — same agent feels the same across a session).
     pace = walk speed; restless = how fast it re-decides + paces; curious/homebody/chatty bias the idle menu + self-talk. */
  function makePersonality(id) {
    const h = s => U.hash(id + ':' + s);
    return {
      pace: 0.88 + (h('pace') % 30) / 100,       // 0.88 .. 1.17
      restless: 0.55 + (h('restless') % 90) / 100, // 0.55 .. 1.44
      curious: 0.45 + (h('curious') % 75) / 100,  // 0.45 .. 1.19
      homebody: 0.45 + (h('homebody') % 75) / 100, // 0.45 .. 1.19
      chatty: 0.55 + (h('chatty') % 70) / 100,    // 0.55 .. 1.24
    };
  }

  function init(canvas) {
    cv = canvas; ctx = cv.getContext('2d');
    resize();
    camUserAt = performance.now();   // boot / a new agent re-arms the cinecam idle clock — the director never fires into a fresh floor
    // resize() preserves the current view (centre-anchored) — never re-fit here, or every
    // COMMS-seam drag tick / fullscreen toggle snaps the Commander's pan/zoom back to fit-all.
    try { if (ro) ro.disconnect(); ro = new ResizeObserver(() => { resize(); redrawNow(); }); ro.observe(cv.parentElement || cv); } catch (e) {}
    // bind the input/visibility handlers + SSE bridge ONCE — init() re-runs on every NEW AGENT (same canvas
    // element), so without this guard each new agent stacked another full set of listeners and SSE streams.
    if (listenersBound) return;
    listenersBound = true;
    // THE STARNET FONT, ON CANVAS. `font-display: block` (style.css) governs the DOM only —
    // canvas has no equivalent: `ctx.font` resolves against whatever is loaded AT DRAW TIME and
    // silently falls through to the next family in the stack when VT323 has not landed yet.
    // The live frame redraws continuously so it heals itself, but StationBake paints its layers
    // ONCE — a bake that ran a few ms before the face arrived keeps fallback-font text baked into
    // the floor until the geometry happens to change. So: if the face is not ready, wait for it
    // and re-bake. Rejection is ignored on purpose — a missing face is already a hard failure the
    // gate catches (test/font.law.test.js), and there is nothing useful to do about it here.
    try {
      if (document.fonts && !document.fonts.check("16px 'VT323'", 'Station')) {
        document.fonts.load("16px 'VT323'", 'Station')
          .then(() => { bakeDirty = true; redrawNow(); })
          .catch(() => {});
      }
    } catch (e) {}
    if (typeof IndustrialTextures !== 'undefined') IndustrialTextures.ready.then(() => {
      if (IndustrialTextures.enabled()) {
        // Keep the shipped v0.11.2 PHOSPHOR treatment for these PNG props too.
        // Asset readiness must not reduce static, film, scanlines or curvature.
        refreshWorkstationSeats();
        if (!bakedWithArt) bakeDirty = true;   // a floor baked after the pack landed already shows it (rebake)
        redrawNow();
      }
    });
    window.addEventListener('resize', resize);

    wireStageInput();
    // you just came back to the tab → for a few seconds the agent is likelier to look up and notice you
    try { document.addEventListener('visibilitychange', () => { if (!document.hidden) userReturnUntil = performance.now() + 3000; }); } catch (e) {}
    /* A GPU reset usually lands while the app is in the BACKGROUND (the machine slept, the
       display changed, the user switched away), so the first frame back is exactly when the
       damage is visible. Re-arm the sentinel to fire on that frame instead of up to a second
       into it — cheap, since it only clears a throttle. Lives HERE (the listenersBound one-time
       block), NOT in wireStageInput(): that function re-runs on every stage rebuild, and these
       two target document/window — the only listeners in it that would survive the old canvas
       and stack forever (every other handler is cv-scoped and dies with the replaced node). */
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { lastProbeAt = 0; futileRecoveries = 0; } });   // (a sleep/wake GPU reset heals on THIS frame, not after the broken spell's back-off)
    window.addEventListener('focus', () => { lastProbeAt = 0; });
    // RENDER PACING wake-ups (#69): focus, a visible page, or any hand on the window resumes full pace NOW
    window.addEventListener('focus', paceWake);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) paceWake(); });
    for (const ev of ['pointermove', 'pointerdown', 'wheel', 'keydown']) window.addEventListener(ev, userActive, { passive: true, capture: true });
    /* STUCK CAMERA DRAG: a press dragged past the canvas edge and released elsewhere never delivers
       cv's mouseup, so `drag` survived — the bare cursor then panned the camera on every crossing and
       the next real click was swallowed as a "drag" (drag.moved was already true). Same class build.js
       already fixed with releaseDrag()/blur; the stage never got it. Window/document-level, so these
       live HERE in the one-time block — wireStageInput is locked to cv-only binds by ratchet. */
    const releaseStageDrag = () => { if (!drag) return; drag = null; if (cv) cv.style.cursor = 'default'; };
    window.addEventListener('mouseup', releaseStageDrag);
    window.addEventListener('blur', releaseStageDrag);
    document.addEventListener('pointercancel', releaseStageDrag);
    connectChannelBridge();   // open the SSE bridge so real inbound work animates as boxes on the belts
    pollFeedState();          // feed truth (channels/cron) for the NO FEED intake nag — server-proven, refreshed slowly
    pollShipStats();          // SHIPPED TODAY truth (completed runs since local midnight) — reload-proof
    pollAffinity();           // the PROVEN social graph — who the run log says works together (biases idle social beats)
    // through PollGate (idle CPU piece 3, 2026-10-20): the same cadence on screen, a 30 s floor while away (never slower
    // than these already are), a catch-up on return; setInterval when PollGate is absent (node tests)
    const gatedPoll = (fn, ms) => (typeof PollGate !== 'undefined' && PollGate.every) ? PollGate.every(fn, { ms, immediate: false }) : setInterval(fn, ms);
    gatedPoll(pollFeedState, 60000);   // listenersBound guards init's one-time block, so these arm exactly once
    gatedPoll(pollShipStats, 60000);
    gatedPoll(pollAffinity, 300000);   // the graph moves on the timescale of DAYS — a 5min refresh is already generous
  }

  /* Every handler the stage canvas owns, bound to the CURRENT `cv`. Called once from init
     (listenersBound-guarded) and again by rebuildStage() — a replacement canvas arrives with
     no listeners, and the old node's set died with it, so re-wiring can never double-bind.
     Handlers close over `cv`/`ctx` etc. through the module scope, so they follow the swap. */
  function wireStageInput() {
    /* CANVAS CONTEXT LOSS (see recoverLostCanvases). preventDefault() on 'contextlost' is what
       ASKS the browser to restore the context — without it there is no 'contextrestored' and the
       stage stays dead. Both are cheap no-ops on runtimes that never fire them; the watchdog is
       the belt to this pair of braces. */
    try {
      cv.addEventListener('contextlost', ev => {
        try { ev.preventDefault(); } catch (_) {}
        try { console.warn('[world] canvas 2d context lost — awaiting restore'); } catch (_) {}
      }, false);
      cv.addEventListener('contextrestored', () => {
        lastRecoverAt = 0; futileRecoveries = 0;   // an explicit restore always wins the cooldown (and re-prepares the props)
        recoverLostCanvases(performance.now(), 'contextrestored');
        redrawNow();
      }, false);
    } catch (e) {}

    cv.addEventListener('wheel', ev => {
      ev.preventDefault();
      const c = uncurvePoint(toCanvas(ev));
      if (!c) return;
      const wx = (c.x - panX) / scale, wy = (c.y - panY) / scale;
      scale = clampz(scale * Math.exp(-ev.deltaY * 0.0015), MINZ, MAXZ);
      panX = c.x - wx * scale; panY = c.y - wy * scale;
      camLerp = null; camLock = null; camUserAt = performance.now();   // the user is driving the camera — stop any focus ease, release any follow-lock, reset the cinecam idle clock
      cameraMoved();
    }, { passive: false });
    cv.addEventListener('mousedown', ev => { if (kindleArmed) { kindleHolding = true; return; } camLerp = null; camLock = null; camUserAt = performance.now(); const c = toCanvas(ev); drag = { sx: c.x, sy: c.y, moved: false }; });
    cv.addEventListener('mousemove', ev => {
      if (drag) {
        const c = toCanvas(ev);
        // CLICK vs PAN: a real mouse click almost always carries 1–2px of jitter between down and up.
        // Flagging moved on ANY movement made mouseup swallow those as "drags", so prop clicks (OUTBOX,
        // boards, bays) randomly did nothing. A pan only starts once cumulative travel clears ~4px;
        // under that the press stays a click and the camera holds still.
        if (!drag.moved) {
          drag.acc = (drag.acc || 0) + Math.hypot(c.x - drag.sx, c.y - drag.sy);
          if (drag.acc <= 4) { drag.sx = c.x; drag.sy = c.y; return; }
          drag.moved = true;
        }
        panX += c.x - drag.sx; panY += c.y - drag.sy; drag.sx = c.x; drag.sy = c.y;
        cameraMoved();
        cv.style.cursor = 'grabbing'; return;
      }
      const wp = toWorld(ev);
      if (!wp) { hoverAgent = null; hoverBeltTile = null; hoverOutbox = null; hoverCrate = null; hoverBay = null; hoverPlate = null; hoverDesk = hoverCap = null; cv.style.cursor = 'default'; return; }
      const nowMs = performance.now();
      // D4: stamp cursorMoveT only on a REAL displacement (> ~half a tile) — a parked-but-jittering cursor is
      // presence (feeds gaze), not "moving" (which lures THE CHASE). Compared against the PREVIOUS lastCursor.
      if (Math.hypot(wp.x - lastCursor.wx, wp.y - lastCursor.wy) > T * 0.5) cursorMoveT = nowMs;
      lastCursor = { wx: wp.x, wy: wp.y, t: nowMs };   // remember where you are — the agent's sense of your presence (feeds gaze)
      const hit = agentHit(wp);
      // rising edge: the HERO notices the Commander's cursor land on IT and turns to meet you.
      // (crew bodies just raise their nameplate on hover — only the hero self-acknowledges)
      if (agent && hit === agent && hoverAgent !== agent && activity === 'idle' && !agent.working) { setGlance('south', 900, performance.now()); curiositySay(SELF_ACK, 0.3, performance.now()); }
      if (hit !== hoverAgent) hoverAgent = hit;
      // belt under the cursor (and no body over it) → arm the hover-glance route tag for the draw pass
      hoverBeltTile = null;
      if (!hit && beltTileSet) { const bt = tileOf(wp.x, wp.y); if (beltTileSet.has(bt.x + ',' + bt.y)) hoverBeltTile = bt; }
      hoverOutbox = hit ? null : outboxAt(wp);   // arm the hover-glance crate tag (a glance, never a window)
      hoverCrate = (hit || hoverOutbox) ? null : crateAt(wp);                  // LINE WATCH: a riding crate is inspectable
      hoverBay = (hit || hoverOutbox || hoverCrate) ? null : boundBayAt(wp);   // LINE WATCH: a bound bay's lamp glance
      if (hoverCrate) hoverBeltTile = null;   // one voice: the crate's glance replaces the belt's route tag under it
      hoverPlate = (hit || hoverOutbox || hoverCrate || hoverBay) ? null : lwPlateAt(wp);   // LINE WATCH: an INBOX's whole reading
      hoverCap = (hit || hoverOutbox || hoverCrate || hoverBay || hoverPlate) ? null : capPropAt(wp);   // ORG P33: a capability prop's GLANCE nameplate; its click opens STATION GEAR (Andrew's pick, 2026-12-06)
      hoverDesk = onDesk && !hit && !hoverCap && !hoverBay && !hoverOutbox && !hoverCrate && !hoverPlate ? deskAt(wp) : null;
      cv.style.cursor = (hit || (typeof FloorRoutes!=='undefined' && FloorRoutes.hit(wp)) || hoverOutbox || hoverCrate || hoverBay || arcadeAt(wp) || missionBoardAt(wp) || trophyCaseAt(wp) || pluginTerminalAt(wp) || (typeof DisplayProp !== 'undefined' && DisplayProp.hit(geo?.props,wp)) || unboundBayAt(wp) || intakeSampleAt(wp) || intakeFeedAt(wp) || hoverDesk || (onRoomClick && typeof RoomScope !== 'undefined' && RoomScope.signAt?.(wp)) || (onGear && hoverCap)) ? 'pointer' : 'default';   // arcade cabinets + a stacked OUTBOX + the MISSION BOARD + the TROPHY CASE + an unbound BAY + a complete-line INBOX + a starved INTAKE are clickable too
    });
    cv.addEventListener('mouseup', ev => {
      if (kindleArmed) { kindleHolding = false; return; }   // releasing during the kindle lets the spark ebb
      const wasDrag = drag && drag.moved; drag = null; cv.style.cursor = 'default';
      if (wasDrag) return;
      const wp = toWorld(ev);
      if (!wp) return;
      const selectedNag = (routingNags || []).find(n => wp.x >= n.x * T && wp.x < (n.x + n.w) * T && wp.y >= n.y * T - 10 && wp.y < (n.y + n.h) * T + 2);
      selectedRoutingTile = selectedNag ? selectedNag.x + ',' + selectedNag.y : null;
      // A person always opens their conversation, including on a route.
      const hit = agentHit(wp);
      if (hit) {
        if (hit === agent && activity !== 'task') { agent.dir = 'south'; setGlance('south', 1000, performance.now()); curiositySay(SELF_GREET, 0.8, performance.now()); }   // eye contact for the Commander
        if (onClick) onClick(hit.agentId || hit.id);
        return;
      }
      if (typeof FloorRoutes!=='undefined' && FloorRoutes.click(wp)) return;
      // CLICK PRIORITY MIRRORS HOVER PRIORITY (mousemove above: body > OUTBOX > crate > bay): whatever tag the
      // cursor is showing is what the click acts on — a crate riding past an OUTBOX must not steal its click.
      // G2.3: a stacked OUTBOX is the collect tap — clicking it opens the oldest pending run's review
      const ob = outboxAt(wp);
      if (ob && onOutbox) { onOutbox(ob); return; }
      // LINE WATCH: a crate riding a belt opens its station card; a FAILED bay's red lamp is acked by a click
      const crate = crateAt(wp);
      if (crate && openCrate(crate, ev)) return;
      const fb = failedBayAt(wp);
      if (fb && ackBay(fb)) return;
      const arc = arcadeAt(wp);
      if (arc && onArcade) { onArcade(arc); return; }
      // G1b: the MISSION BOARD is the quest log's body — clicking it opens the log (never gated, never dead)
      const mb = missionBoardAt(wp);
      if (mb && onMissionBoard) { onMissionBoard(mb); return; }
      // G3b: the TROPHY CASE opens the trophy surface (honest even when empty — it shows dust, never a dead click)
      const tc = trophyCaseAt(wp);
      if (tc && onTrophyCase) { onTrophyCase(tc); return; }
      if (typeof DisplayProp !== 'undefined' && DisplayProp.openAt(geo?.props,wp)) return;
      const pt = pluginTerminalAt(wp);
      if (pt && onPluginTerminal) { onPluginTerminal(pt); return; }
      const dk = onDesk ? deskAt(wp) : null, machine = boundBayAt(wp);
      if (machine && typeof WorkflowsWindow !== 'undefined' && WorkflowsWindow.openMachine?.(machine.propId || machine.id)) return;
      if (dk) { onDesk({ agentId: dk.agentId, propId: dk.propId, clientX: ev.clientX, clientY: ev.clientY }); return; }
      // STATION GEAR: a desk nobody sits at, or a machine that grants a power, opens the window about it (floorgear.js)
      const gp = onGear ? capPropAt(wp) : null;
      if (gp) { onGear({ propId: gp.p.id, type: gp.p.t }); return; }
      // an UNBOUND bay's nag says CLICK — the click opens the assign flow (BUILD MODE bay picker), closing the loop
      const ub = unboundBayAt(wp);
      if (ub && onBayAssign) { onBayAssign(ub.id); return; }
      // A connected inbox opens the workflow before any feed setup.
      const ismp = intakeSampleAt(wp);
      if (ismp && onIntakeSample) { onIntakeSample({ propId: ismp.id, onMachine: wp.y >= ismp.y * T, fed: feedState.known ? !!feedState.fed : null, schedOff: !!(feedState.known && !feedState.fed && schedOffFor(ismp.id)) }); return; }
      // a NO-FEED intake's nag says CLICK — the click opens the CHANNELS panel (the fix is wiring a feed)
      const inf = intakeFeedAt(wp);
      if (inf && onIntakeFeed) { onIntakeFeed(inf.id); return; }
      if (onRoomClick && typeof RoomScope !== 'undefined' && RoomScope.pickFloorRoom) { if (RoomScope.editSignAt?.(wp)) return; const r = RoomScope.pickFloorRoom(station, RoomScope.signAt?.(wp) || roomOfLocalTile(Math.floor(wp.x / T), Math.floor(wp.y / T)), focusRoomId); if (r !== undefined) onRoomClick(r); }
    });
    cv.addEventListener('mouseleave', () => { if (kindleArmed) kindleHolding = false; hoverAgent = null; hoverBeltTile = null; hoverOutbox = null; hoverCrate = null; hoverBay = null; hoverPlate = null; hoverDesk = hoverCap = null; if (!drag) cv.style.cursor = 'default'; });

    /* TOUCH (a phone, 2026-11-26): the stage's pan and zoom answered only a mouse, so a finger drag did nothing and a
       pinch zoomed the whole PAGE, every panel with it. One finger pans as the mouse drag above does; two fingers zoom
       as the wheel does, about the point between them. A tap is still the browser's tap: it arrives as the mouse
       events above, so every body and prop click is the same click. touch-action:none gives the stage its own
       gestures (no page zoom, no pull-to-refresh across the station view); pointer capture keeps a finger that slides
       off the glass. Per canvas, like every listener here: a rebuilt stage starts with no fingers down. */
    cv.style.touchAction = 'none';
    const fingers = new Map();
    let pinch = null, swipe = null;
    const pairOf = () => { const [a, b] = fingers.values(); return { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
    const takeCamera = () => { camLerp = null; camLock = null; camUserAt = performance.now(); };
    cv.addEventListener('pointerdown', ev => {
      if (ev.pointerType !== 'touch') return;
      try { cv.setPointerCapture(ev.pointerId); } catch (_) {}
      fingers.set(ev.pointerId, toCanvas(ev));
      takeCamera();
      if (fingers.size === 2) { swipe = null; pinch = pairOf(); }
      else if (fingers.size === 1) { const c = fingers.get(ev.pointerId); swipe = { sx: c.x, sy: c.y, acc: 0, moved: false }; }
    });
    cv.addEventListener('pointermove', ev => {
      if (ev.pointerType !== 'touch' || !fingers.has(ev.pointerId)) return;
      const c = toCanvas(ev);
      fingers.set(ev.pointerId, c);
      if (pinch && fingers.size >= 2) {
        const now = pairOf();
        const was = uncurvePoint(pinch) || pinch, at = uncurvePoint(now) || now;
        const wx = (was.x - panX) / scale, wy = (was.y - panY) / scale;
        scale = clampz(scale * now.d / Math.max(1, pinch.d), MINZ, MAXZ);
        panX = at.x - wx * scale; panY = at.y - wy * scale;
        pinch = now; takeCamera(); cameraMoved();
        return;
      }
      if (!swipe) return;
      // CLICK vs PAN, as the mouse: a finger wobbles more than a mouse, so the pan starts past ~8px of travel
      if (!swipe.moved) {
        swipe.acc += Math.hypot(c.x - swipe.sx, c.y - swipe.sy);
        if (swipe.acc <= 8) { swipe.sx = c.x; swipe.sy = c.y; return; }
        swipe.moved = true;
      }
      panX += c.x - swipe.sx; panY += c.y - swipe.sy; swipe.sx = c.x; swipe.sy = c.y;
      takeCamera(); cameraMoved();
    });
    const lift = ev => {
      if (ev.pointerType !== 'touch' || !fingers.delete(ev.pointerId)) return;
      if (fingers.size < 2) pinch = null;
      // the finger left after a pinch keeps panning from where it is
      if (fingers.size === 1) { const c = fingers.values().next().value; swipe = { sx: c.x, sy: c.y, acc: 0, moved: true }; }
      else if (!fingers.size) swipe = null;
    };
    cv.addEventListener('pointerup', lift);
    cv.addEventListener('pointercancel', lift);
  }

  function resize() {
    if (!cv) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    // TEXT SIZE zoom (stationui applySettings sets body.style.zoom): zoom shrinks the canvas's
    // layout px while the painted box stays the same device size, so without this factor the
    // station upscales soft. Multiplying back keeps the bitmap 1:1 with device pixels; mouse
    // mapping is rect-ratio-based (canvasPoint) so it needs no change.
    const uiz = (() => { const z = parseFloat(document.body && document.body.style ? document.body.style.zoom : ''); return z > 0 ? z : 1; })();
    const w = cv.clientWidth || cv.parentElement.clientWidth, h = cv.clientHeight || cv.parentElement.clientHeight;
    const nw = Math.max(1, Math.round(w * dpr * uiz)), nh = Math.max(1, Math.round(h * dpr * uiz));
    if (cv.width === nw && cv.height === nh) return;   // assigning to canvas.width/height WIPES the bitmap even when unchanged — skip the needless clear
    // keep the world point under the canvas centre anchored through the resize (zoom untouched):
    // the view stays put while the stage grows/shrinks around it. Skipped until the first fit
    // has framed the station (fitNeeded) — there's no meaningful view to preserve yet. A fit
    // that landed on a DEGENERATE canvas (boot while the game screen was still hidden → 1px
    // stage) is no view either — re-fit at the first real size instead of anchoring garbage.
    if (!fitNeeded && cache) {
      if (fitW <= 2 || fitH <= 2) fitNeeded = true;
      else { panX += (nw - cv.width) / 2; panY += (nh - cv.height) / 2; }
    }
    cv.width = nw; cv.height = nh;
  }

  // A canvas resize blanks the bitmap, and the repaint only lands on the NEXT rAF — so dragging the
  // COMMS seam (a stream of ResizeObserver hits) strobes the station black. Repaint synchronously in the
  // observer (after layout, before paint) so the new-size frame is on screen this paint, not next. Cancel
  // the queued rAF first so frame()'s own re-schedule doesn't leave two loops running.
  function redrawNow() {
    if (!running || !cache) return;
    cancelScheduled();
    frame(performance.now(), true);   // forced: a resize blanked the bitmap, so the pacer may not skip this one
  }

  let occludedPaused = false;
  function start() {
    occludedPaused = false;
    if (running) return;
    running = true; last = performance.now(); if (!floorLiveAt) floorLiveAt = last;
    try { if (typeof LineWatch !== 'undefined' && typeof fetch !== 'undefined') lineStatsSoon(); } catch (_) {}
    frame(last);
    handedBake = null;
  }
  function stop() { cancelArrival(); running = false; cancelScheduled(); }
  function setStageOccluded(v) {
    if (v && (arrivalScene || meetingStage)) return;   // the grid cell may be narrow while the canvas fills the window
    if (v) { if (running) { occludedPaused = true; stop(); } }
    else if (occludedPaused) { occludedPaused = false; start(); }
  }
  /* FRAME CAP (HUD widget, 2026-09-29): an opt-in ceiling on how often the floor is DRAWN. Frames in between are
     skipped whole; the simulation still reads the real clock, so bodies move at their true speed, just drawn fewer
     times a second. 0 = no caller cap (the station's own RENDER PACING below then decides). */
  let frameCapMs = 0, lastDrawnAt = 0;
  function setFrameCap(ms) { frameCapMs = ms > 0 ? +ms : 0; paceWake(); }
  /* RENDER PACING (#69, 2026-10-06): StarNet stays open all day so routines run, and an uncapped rAF loop drew the
     whole station at the monitor's refresh rate the entire time — 240 draws/s on a 240 Hz panel, a visible-but-
     unfocused window included (rAF only pauses when the page is HIDDEN). Measured on the seeded station: the GPU
     process alone burned ~1.1 cores, the renderer another ~0.7. Only the DRAWING is paced; every event handler and
     the harness state they write keep running in real time, and a throttled draw advances the simulation in real-
     time slices (see simSlices) so nothing walks or rides slower.
       visible, focused or not → at most 60 draws/s (PACE_VISIBLE_MS), rounded to the nearest vsync
       YOU moving the camera (drag, wheel) → up to 144 draws/s (PACE_MOTION_MS) for PACE_MOTION_HOLD_MS after the hand
       hidden/minimized → the browser stops rAF outright (the desktop shell sets the webview not-visible on minimize/tray)
     (Andrew, 2026-10-13, on 0.13.5: "when you're not clicked into StarNet it goes at less than 5 FPS … if it's open on
     screen this should not happen", and the 30 fps cap made every camera move judder on his 239 Hz panel next to
     0.13.1's ~200 draws/s. The 5 fps unfocused tier is gone and the visible pace is 60: still ~4x under the uncapped
     240 Hz loop #69 measured, and the FRAME BUDGET below keeps a slow machine's UI alive either way.) A caller cap
     (setFrameCap — the HUD widget's 48 ms) is that caller's stated intent and wins over the visible pace.
     STILL (Andrew, 2026-10-21, approved: "draw 30/s while nothing on screen moves, snap back to 60 the instant anything
     moves (144 while panning)"). What he was asked: a tier that applies only when nothing but background effects changed —
     no body moved, no camera, crate, hover, input or run event — so the starfield drift, twinkle and light flicker step
     half as often. The installed 0.13.5 idled at 178% of a core and 96% of it was DRAWING an unchanged station 60 times a
     second. A frame whose verdict (stillVerdict, below renderPace) finds nothing on screen changed but those ambient
     effects is redrawn at PACE_STILL_MS (30/s), waiting in a TIMER (no per-vsync rAF spin). It is only how often a still
     scene is REDRAWN: nothing drawn changes, nothing that moves is slowed, a caller cap and a hidden page are untouched.
     The verdict's own rule is "unsure is motion": a prop whose art moves on its clock, a bobbing body, a meteor all keep
     the normal pace (its MOTION / AMBIENT lists name every source). Motion never waits on it:
       · every source that starts motion from outside the frame wakes it (motionWake → paceWake): any input on the
         window, a camera move, a harness event on U.bus, a World API call that changes a body, a bubble or the camera,
         the hero's voice starting or stopping (voice.js → World.voiceChanged), and every async answer that rewrites what
         the floor draws (the line plates and pallets, FIRST SHIP, the snapshot reconcile, feed truth, portals, a crate
         the hand-off grace releases, the link going down or up);
       · a change the frame can see coming lands on its own vsync: stillDue is the earliest one (an idle body's next
         decision, a blink, the next frame of a clock-driven pose or prop, a talk turn, the next meteor, a cinecam cut);
     and the frame that shows any motion is followed at the normal pace (60, or 144 while the hand moves the camera).
     The 10-21 review of the tier found what it still slowed or delayed, all fixed the same evening: ANDROMEDA's meteor and
     bolide had no sky readout (drawn at 30/s); a bubble or nameplate over a body walking OFF screen slides along the canvas
     edge (now motion); an off-screen body's decision clocks were never due, though an initiator past the edge decides for
     an on-screen partner (now due for every placed body); the voice and the async answers above never woke a still floor;
     the SHIPPED pallet pop was not motion; NIGHT CITY's cars were classed as ambient, so a city floor drew them at 30/s
     (they are motion now: a city sky with traffic driving never goes still). And the planted breath was counted as
     motion, so a scene with a standing body never went still — the breath is now drift (see AMBIENT in the STILL VERDICT: sub-pixel, drawn at its true phase).
     The final fixes (10-21): frameReviewRoom's camera cut (and init's resize) wake the floor, and every camera-writing export
     is locked to the wrapper; a due change is met by rAF, never by a timer that can fire a Windows tick late (THE STILL BOOKING); a
     layout edit (station.onChange) wakes; animation start stamps set between frames read the wall clock; the ocean's plate
     steps are due; a body napping in a bunk is rest and one boxing the heavy bag is motion; a dormant focus ease under a lock
     is not camera motion; PropSprites.pulsing reads one stamp. */
  const PACE_VISIBLE_MS = 1000 / 60, PACE_MOTION_MS = 1000 / 144, PACE_MOTION_HOLD_MS = 1200;
  const PACE_STILL_MS = 1000 / 30, INPUT_HOLD_MS = 1200;   // still: 30 draws/s · input: a hand on the window holds the normal pace this long (hover tags, glances)
  const PACE_TIMER_MIN_MS = 100;   // pace intervals at/above this wait in a timer instead of spinning rAF (the still pace does too)
  const SIM_SLICE_MS = 48, SIM_CATCHUP_MAX_MS = 1000;   // a slice stays under frameBody's 64 ms step clamp; past 1 s (a hidden page) the old freeze stands
  let paceTimer = 0, paceLowRate = false, motionUntil = 0, pacedDraws = 0, simMs = 0;   // simMs: total simulated time advanced (renderPace readout)
  let vsyncMs = 0, lastRafAt = 0;   // the display's own frame interval, learned from back-to-back rAF callbacks (rounds the pace to whole vsyncs)
  // STILL state: the last verdict (still?), why not (the first motion source it found), the next known change, input stamp,
  // and when a booked still timer fires (the verdict re-books)
  let stillNow = false, stillWhy = 'boot', stillDue = Infinity, inputAt = -Infinity, paceTimerAt = 0, stillKick = false;
  /* THE STILL BOOKING (Andrew: exactly 30/s while still; a due change on its own vsync). Windows (WebView2) timers can fire up
     to a whole ~15.6 ms system tick late (STILL_TIMER_LATE_MS), so a timer is never aimed AT a draw: it wakes a hair
     (TICK_AFTER_VSYNC_MS) after a vsync and ONE rAF lands the draw. stillBookAt counts vsyncs from the last draw: kT is where
     frame()'s own rule (drawSlackMs: the vsync NEAREST the pace) draws the 30/s tick, kD where a due change draws (stillDue, or
     the visible pace once due). Tick only: the timer wakes at kT - 1. A change due first (kD <= kT): j vsyncs before kD, j =
     what the timers have really been late needs to still land it (1 whenever they are on time, on any panel; a clock a whole
     tick late: 1 at 60 Hz, and above it the last vsyncs ride rAF). A past aim, or none left (kD <= j), is one bare rAF now. So a
     still draw costs one callback, never one per vsync it waited out; stillVerdict re-books from the FRESH verdict (frame() books
     first, from the previous one).
     THE TIMER MARGIN (idle renderer review): j came from the whole tick whatever the timers did, so a 144 Hz panel rode 3
     callbacks and a 239 Hz one 4 for every due draw (P7's rafPerDraw <= 1.25 could not pass there). Each still booking's own
     timer now reports how late it fired (noteTimerLate); the margin is the worst of the last TIMER_LATE_SAMPLES, never more than
     the tick, and it starts AT the tick, so nothing is drawn late before the timers have been seen. A clock that gets worse is
     believed by its first late timer (one draw in flight pays); one that gets better, once the late ones have turned over.
     Only a booked timer measures: a probe armed beside a bare-rAF wait would read the clock while that rAF chain keeps the thread
     awake (a due timer then runs at the next wake, whatever the tick does) and under-read it. So a floor whose every wait rides
     rAF (a change due within j vsyncs of each draw) keeps the margin it has - the tick, until a quieter draw has taught it.
     renderPace: timerLateMs (the margin in use), timerSamples (the timers it has seen). */
  const STILL_TIMER_LATE_MS = 15.6, TICK_AFTER_VSYNC_MS = 0.5, TIMER_LATE_SAMPLES = 32;
  const timerLate = new Array(TIMER_LATE_SAMPLES).fill(STILL_TIMER_LATE_MS);
  let timerLateAt = 0, timerLateMax = STILL_TIMER_LATE_MS, timerSamples = 0;
  function noteTimerLate(ms) {
    timerLate[timerLateAt] = ms >= 0 ? Math.min(STILL_TIMER_LATE_MS, ms) : ms < 0 ? 0 : STILL_TIMER_LATE_MS;   // early: on time · unreadable: the worst case
    timerLateAt = (timerLateAt + 1) % TIMER_LATE_SAMPLES; timerSamples++;
    timerLateMax = Math.max.apply(null, timerLate);
  }
  /* dueWatch: the change the last still verdict waits on; the draw that lands it records how late it came (renderPace: dueDraws,
     dueLate — later than a vsync + 1 ms — dueLatMaxMs, dueLatAvgMs). skippedFrames: callbacks the pace check sent back undrawn. */
  let dueWatch = Infinity, dueDraws = 0, dueLate = 0, dueLatSum = 0, dueLatMax = 0, skippedFrames = 0;
  function noteDueDraw(now) {
    const l = now - dueWatch; dueWatch = Infinity;
    dueDraws++; dueLatSum += l; if (l > dueLatMax) dueLatMax = l;
    if (l > (vsyncMs || 17) + 1) dueLate++;
  }
  function drawSlackMs() { return Math.max(1, Math.min(vsyncMs || 2, 17) / 2); }   // frame()'s own slack: it draws on the vsync NEAREST the pace
  function stillBookAt(pace) {
    const P = vsyncMs || 17, slack = drawSlackMs();
    const kT = Math.max(1, Math.ceil((pace - slack) / P - 1e-9));
    let aimK = kT - 1;
    if (stillDue < Infinity) {
      const kD = Math.max(1, Math.ceil(Math.max(stillDue - lastDrawnAt, Math.max(PACE_VISIBLE_MS, budgetMs()) - slack) / P - 1e-9));
      if (kD <= kT) aimK = kD - Math.max(1, Math.ceil((timerLateMax + TICK_AFTER_VSYNC_MS) / P - 1e-9));
    }
    return aimK > 0 ? lastDrawnAt + aimK * P + TICK_AFTER_VSYNC_MS : 0;
  }
  function pageFocused() {
    try { return typeof document === 'undefined' || typeof document.hasFocus !== 'function' || document.hasFocus(); } catch (_) { return true; }
  }
  /* FRAME BUDGET (2026-10-07, "laggy" reports on 0.13): the floor may hold at most BUDGET_SHARE of the main thread.
     The pace above is only a CEILING on the draw rate. A big station draws slowly (a 26-agent, 200-light station
     took ~22ms a draw on a fast desktop, and a laptop is 2-3x that), so at 30 draws/s the world owned the thread and
     every click, keystroke and COMMS token queued behind it. The interval stretches to drawCost / BUDGET_SHARE
     (never below BUDGET_MIN_FPS) so the UI always keeps the rest; a cheap station never notices (drawCost 10ms ->
     14ms, under the 33ms pace). The simulation reads the real clock and is sliced (simSlices), so nothing moves
     slower. Replaces the 10-04 per-vsync budget (agent/restore-lag), which predates this time-based pacer.
     The floor is LOW on purpose (2026-10-08, CPU throttled 4x on that station: one draw ~140ms): a 12 fps floor could
     not be met anyway (4-6 draws/s) and only kept the thread 100% busy — click waits p50 ~270ms; at 5 fps the same
     4 draws/s leave the UI a third of the thread (65-73% busy, p50 56-103ms). At 2x nothing changes (21 draws/s). */
  const BUDGET_SHARE = 0.7, BUDGET_MIN_FPS = 5, BUDGET_SAMPLE_MAX_MS = 250;
  let drawCostMs = 0;
  function noteDrawCost(ms) {
    if (!(ms >= 0)) return;
    ms = Math.min(BUDGET_SAMPLE_MAX_MS, ms);   // one page-in stall (a restore from minimized) must not park the loop
    drawCostMs = drawCostMs ? drawCostMs * 0.9 + ms * 0.1 : ms;
  }
  function budgetMs() { return Math.min(drawCostMs / BUDGET_SHARE, 1000 / BUDGET_MIN_FPS); }
  /* STRAINED DETAIL (2026-10-10, "1 frame per hour — can't navigate"; see SPRITES.setStrained). The budget above keeps
     the UI alive but cannot make a slow draw fast: a weak machine sat at 5 draws/s and every pan landed 5 times a second.
     While the floor's draw would hold the budget under ~25 fps the crew drops its extra passes (walk in-between, pose
     dissolve, local light). Entering needs a slow floor, not one hitch: the budget over STRAIN_ENTER_MS AND 3 of the last
     5 draws over it (a GC pause, a page-in after a restore or a props-only rederive holds a 22 ms floor's EMA over the
     line ~13 draws, yet it is one slow draw). Leaving needs proof, not a prediction: every STRAIN_PROBE_DRAWS strained
     draws, one draw is made at full detail and timed, and full detail returns after STRAIN_EXIT_PROBES probes in a row
     come in under STRAIN_EXIT_MS. That line sits 10% under the entry line: a 22-25 ms floor (fine at 30 fps) that a long
     stall pushed in must earn its way back (under the old 70% line it stayed strained for the session); three probes in
     a row and the 3-of-5 entry keep a borderline floor from flapping. A healthy station never enters. */
  const STRAIN_ENTER_MS = (1000 / 30) * BUDGET_SHARE * 1.2, STRAIN_EXIT_MS = STRAIN_ENTER_MS * 0.9;   // anchored on 30 fps on purpose: the visible pace is not the strain line
  const STRAIN_SETTLE_DRAWS = 10, STRAIN_PROBE_DRAWS = 45, STRAIN_EXIT_PROBES = 3;   // settle: a boot-time false start is harmless (the probes undo it); a slow one is 15 s of slideshow at 2 draws/s
  let strained = false, strainProbe = false, strainProbeMs = 0, strainPasses = 0, strainDraws = 0, strainSlow = 0, strainForce = null;
  function noteStrain(ms) {
    strainDraws++;
    if (strainForce != null) { strained = strainForce; strainProbe = false; return; }
    if (!strained) {
      strainSlow = ((strainSlow << 1) | (ms > STRAIN_ENTER_MS ? 1 : 0)) & 31;   // the last 5 draws, one bit each: over the line
      let slow = 0; for (let b = strainSlow; b; b &= b - 1) slow++;
      if (strainDraws > STRAIN_SETTLE_DRAWS && drawCostMs > STRAIN_ENTER_MS && slow >= 3) { strained = true; strainDraws = 0; strainPasses = 0; strainSlow = 0; }
      return;
    }
    if (strainProbe) {   // the draw that just finished was the full-detail probe
      strainProbe = false; strainProbeMs = ms;
      strainPasses = ms < STRAIN_EXIT_MS ? strainPasses + 1 : 0;
      if (strainPasses >= STRAIN_EXIT_PROBES) { strained = false; strainDraws = 0; }
      return;
    }
    if (strainDraws % STRAIN_PROBE_DRAWS === 0) strainProbe = true;   // the next draw measures full detail again
  }
  // the still pace applies: the last verdict was still, no caller cap, no hand on the camera, and no known change is due yet
  function stillPaced(now) { return stillNow && !frameCapMs && now >= motionUntil && now < stillDue; }
  function paceMs(now) {
    const base = frameCapMs ? Math.max(frameCapMs, PACE_VISIBLE_MS) : now < motionUntil ? PACE_MOTION_MS : stillPaced(now) ? PACE_STILL_MS : PACE_VISIBLE_MS;
    return Math.max(base, budgetMs());
  }
  function cancelScheduled() {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    if (paceTimer) { clearTimeout(paceTimer); paceTimer = 0; }
  }
  // the ONE place the next frame is booked: rAF at a draw-rate pace, a timer then rAF at a low one or the still pace. The
  // still wait is stillBookAt (THE STILL BOOKING): a timer to just past the vsync before the one that draws, then rAF. A
  // timer-booked callback is not a vsync sample: lastRafAt is cleared so a 33 ms gap can never be learned as the display's
  // frame interval.
  // UI FIRST (2026-10-26): a window opening holds the floor's draws for a moment — see the note in frame()
  const YIELD_MAX_MS = 250;
  let yieldUntil = 0;
  function yieldToUi(ms) {
    const until = performance.now() + Math.max(0, Math.min(YIELD_MAX_MS, ms > 0 ? ms : YIELD_MAX_MS));
    if (until > yieldUntil) yieldUntil = until;
  }
  function yieldWait(now, force) { return force === true || !(now < yieldUntil) ? 0 : yieldUntil - now; }
  function scheduleFrame(pace) {
    if (!running) return;
    const now = performance.now(), still = pace < PACE_TIMER_MIN_MS && stillPaced(now);
    const wait = now < yieldUntil ? yieldUntil - now : pace >= PACE_TIMER_MIN_MS ? lastDrawnAt + pace - now - 2
      : still ? stillBookAt(pace) - now : 0;
    if (wait > 0) {
      lastRafAt = 0; paceTimerAt = still ? now + wait : 0;
      const meant = still && !(now < yieldUntil) ? now + wait : 0;   // a still booking's own timer is the one that tells how late timers run (a hold's is not)
      paceTimer = setTimeout(() => { paceTimer = 0; if (meant) noteTimerLate(performance.now() - meant); if (running && !raf) raf = requestAnimationFrame(frame); }, wait);
    }
    else raf = requestAnimationFrame(frame);
  }
  // focus / input / visible again: drop a pending low-rate wait and draw on the very next vsync
  function paceWake() {
    if (!running || !paceTimer) return;
    clearTimeout(paceTimer); paceTimer = 0;
    if (!raf) raf = requestAnimationFrame(frame);
  }
  // something started moving between frames: the scene is no longer known still, and a pending still wait is dropped, so the
  // next vsync is drawn at the normal pace (that frame then judges itself). Called inside a frame it marks that frame moving.
  function motionWake() { stillNow = false; stillKick = true; if (stillWhy === '') stillWhy = 'wake'; paceWake(); }
  // any hand on the window: you are here, so the idle auto-director stands down (it is for when you are AWAY, not while you
  // type in COMMS), a still or budget-throttled floor redraws now, and INPUT_HOLD_MS of normal pace follows (hover glances)
  function userActive() { camUserAt = inputAt = performance.now(); motionWake(); }
  // you are moving the camera: draw up to PACE_MOTION_MS for a moment so a pan or zoom tracks the hand
  function cameraMoved() { motionUntil = performance.now() + PACE_MOTION_HOLD_MS; motionWake(); }
  /* The simulation's step list for one drawn frame. At draw rate it is the old single step (dt clamped to 64 ms, so a
     long stall never teleports anyone). While the pacer holds a low rate it is the real elapsed time cut into
     <= SIM_SLICE_MS slices, so bodies and crates cover the same ground per wall-second as at 30 fps. */
  function simSlices(gap, now) {
    if (!((paceLowRate || budgetMs() > 64) && gap > 64 && gap <= SIM_CATCHUP_MAX_MS)) return [[Math.min(64, gap), now]];
    const n = Math.ceil(gap / SIM_SLICE_MS), step = gap / n, out = [];
    for (let i = n - 1; i >= 0; i--) out.push([step, now - i * step]);
    return out;
  }
  // a per-frame ease tuned at 60 Hz, held to the same WALL-CLOCK speed at any draw rate (the 30 fps pace, a 240 Hz panel)
  function easeK(k60, dt) { return dt > 0 ? 1 - Math.pow(1 - k60, dt / (1000 / 60)) : 0; }
  function renderPace() {
    const now = performance.now(), pace = running ? paceMs(now) : 0, still = running && stillPaced(now);
    return { running, focused: pageFocused(), motion: now < motionUntil, paceMs: +pace.toFixed(1), vsyncMs: +vsyncMs.toFixed(2),
      mode: !running ? 'stopped' : frameCapMs ? 'capped' : pace < PACE_VISIBLE_MS - 0.5 ? 'motion' : still && pace < PACE_STILL_MS + 0.5 ? 'still'
        : pace > PACE_VISIBLE_MS + 0.5 ? 'budget' : 'visible',
      still: stillNow, stillWhy: stillWhy || null, stillDueMs: stillDue < Infinity ? Math.max(0, Math.round(stillDue - now)) : null,
      stillFrames, stillWhyCounts: Object.assign({}, stillWhyN),   // cumulative: a bench window's still share and what kept it moving
      stillLife, lifeFrames,   // CREW LIFE: crewmates wandering on the last still frame · cumulative still frames drawn with crew life moving
      loopFrames,              // LINE LOOPS: cumulative still frames drawn with the ghost projection riding or live rollers in frame
      // cumulative: the due changes a still floor waited on, how many drew later than a vsync (+1 ms), and how late (THE STILL
      // BOOKING), and the callbacks frame()'s pace check sent back undrawn (skippedFrames: a rAF per draw above ~1 is spin)
      dueDraws, dueLate, dueLatMaxMs: +dueLatMax.toFixed(1), dueLatAvgMs: dueDraws ? +(dueLatSum / dueDraws).toFixed(1) : null, skippedFrames,
      timerLateMs: +timerLateMax.toFixed(1), timerSamples,   // THE TIMER MARGIN: the lateness a still booking allows for (the tick until seen), and the timers it has seen
      drawCostMs: +drawCostMs.toFixed(2), budgetMs: +budgetMs().toFixed(1), strained, strainProbeMs: +strainProbeMs.toFixed(1),
      draws: pacedDraws, simMs: Math.round(simMs), timerWait: !!paceTimer, yieldMs: Math.max(0, Math.round(yieldUntil - now)) };
  }
  /* STILL VERDICT (the tier Andrew approved 2026-10-21 — see RENDER PACING). Runs once at the end of every drawn frame
     (frameBody), on state that frame already computed — no extra scene pass, no allocation. A frame is STILL only when
     nothing on screen changed but ambient effects; the first motion source found is kept as stillWhy (the renderPace
     readout the bench proves it by). The rule it is written to: never slow or delay anything that moves — unsure is motion.
       MOTION — the next frame keeps the normal pace:
         wake   — motionWake ran during the frame (a harness event on U.bus, a World API call)
         camera — pan or zoom moved since the last frame, a scripted move or a focus ease is running, the hand hold
         input  — a hand on the window within INPUT_HOLD_MS (hover tags, nameplates, the gaze that follows the cursor),
                  the hero's mic listening
         body   — (the hero, or a crewmate on harness work or following your cursor: a crewmate's own wandering and chatter
                  is CREW LIFE, 2026-11-23, drawn at the still pace — see crewLife)
                  an on-screen body moved, turned, or changed pose, drawn frame, goal or state; is walking, holds a walk
                  target, pivots or dissolves a pose; is working, speaking or talking; wears a wake ripple, level-up or
                  working glow; or its drawn geometry moves on the clock (SPRITES.drawBody's _renderLive: the idle bob, the
                  speech accent while it shows). Also a decision the very next tick acts on: a social or gather plan still
                  to walk, a chase due to repath, the hero's glance roll pending (maybeGlance rolls every tick)
         speech — a peer-chatter line is up (it rides a talking mouth and fades), or the hero's voice is speaking; or a
                  canvas overlay that follows a body (its speech bubble, the hovered body's nameplate) while that body moves
                  or its drawn head-top does — on screen or off, the overlay is clamped to the canvas edge (a bubble over a
                  body that holds still is static while it is up: its vanishing is a due change, below)
         crate  — a real crate riding or sinking, a queue jam bobbing, a hand-off or SEND TO crate in flight (the GHOST
                  projection's crate looping a half-built line is GHOST LIFE, 2026-11-23: drawn at the still pace)
         prop   — an on-screen prop with live HARNESS content (a lit workstation: run output, a progress strip, heat; a
                  filter scanning; the OUTBOX flare; a lit bay), and the art clock of a drawn prop carrying such a signal
                  (PropSprites.clockNext); a harness pulse decaying (a tool-fire surge, a connector packet, a workbench
                  flash: PropSprites.pulsing). NOT a prop's own art loop with no harness signal behind it — fish, wax,
                  steam, plasma, a wall screen's scan line, the arcade/TV/heavy bag a crewmate uses: that is AMBIENT PROP
                  ART (propsprites.js, 2026-11-22), drawn at its true phase on every still frame
         sky    — a meteor or the bolide crossing, the belt's ember shower or fireball, a city's cars driving (review 10-21:
                  separate objects crossing the screen, never drift), the sky still baking (SpaceBG)
         fx     — a canvas overlay animating: desk and dock flashes, the pin flourish, the FIRST SHIP pulse, a SHIPPED
                  pallet's newest crate popping in, the hero's wake ripple and level surge, the awakening, arrival, kindling
                  and flood, the dawn veil easing, a truth flare, the CRT roll bar sweeping
         (belt  — an ENERGIZED belt tile in frame, its rollers marching with no crate on them, was motion until 2026-11-23:
                  it is a LINE LOOP now, drawn at the still pace like the ghost projection; a real crate on it is crate)
       AMBIENT — never motion, redrawn whole at the still pace: a prop's own art loop (AMBIENT PROP ART, PropSprites.ambientNext:
         wall screens, the TV, a lava lamp, incubators, steam, coffee machines, a crewmate's arcade), the sky's slow layers (star drift and twinkle, the gas
         breathing, ocean swell, a city's clouds and beacons), light flicker (fixture and prop light modulation,
         and the dust motes drifting in the light pools, under a device px per still frame), and alpha-only glow pulses
         (the await tag and its caret, LINK DOWN, bay lamps, routing nags, a prop's lamp/heat/band/hologram/indicator
         glow). Andrew's words named the starfield drift and twinkle, light flicker and glow pulses; the other skies'
         slow layers and the light-pool dust motes are classed with them HERE, by this code, as the same kind of drift.
         A planted body's breath is not motion either (review 10-21, the reviewer's option b): SPRITES.drawBody publishes it
         as _renderDrift, not _renderLive. It is a 0.12 world px swell of the drawn height on a 6.6 s sine, smooth-sampled,
         never snapped — its head-top moves under 0.004 x zoom device px between two still frames (0.023 px at MAXZ), and
         every still frame draws it at its true phase, so 30 or 60 draws/s put the same picture on screen. Counting it
         kept every scene with a standing body (the hero, in the default view) at 60/s: the tier never engaged. What
         rounds to whole px on top of it — the bubble or nameplate over its head — stays motion (speech, above).
     stillDue = the earliest change the frame can see coming: a placed body's inner-life decision clock (BODY_CLOCKS — every
     body's, on screen or off: an off-screen initiator decides for an on-screen partner too); an on-screen body's glance,
     meeting, talk turn, hold, chase or mimic beat ending, its next drawn-frame edge; a speech bubble vanishing, a prop's
     next stepped frame, the next meteor or fireball, the CRT grain's next step, a cinecam cut, an encounter or assembly
     beat (its hold, the overseer's next line, the next gathering roll), a ghost spawn: the pacer draws that vsync instead
     of waiting out the tick. Draw passes add to it too (noteDue); stillBegin clears it at the top of the frame. */
  const STILL_BODY_PAD = 48;      // world px past the canvas edge a body still counts as on screen (a walker is caught well before it shows)
  const STILL_MOVE_EPS = 0.01;    // world px: a body nudged less than this has not moved (float dust from the separation pass)
  // every timestamp the inner life re-decides at (the tick ladder's `now >= x` gates, *Until and *Cd): the earliest future one is due
  const BODY_CLOCKS = Object.freeze(['idleUntil', '_shiftCd', 'thinkUntil', 'settleUntil', 'useUntil', 'studyUntil', 'pauseUntil', 'trackUntil',
    'workUntil', 'workRetryAt', 'postRetryAt', 'spokeUntil', 'chatTrackUntil', 'driveUntil', 'barJoinUntil', 'lastFunUntil', 'hardUntil', 'convergeUntil',
    'glanceCd', 'lookCd', 'noticeCd', 'chatTrackCd', 'neighborGlanceCd', 'mimicCd', 'exploreCd', 'quirkCd', 'offbeatCd', 'ackCd',
    'revisitCd', 'pauseCd', 'beltWatchCd', 'yieldCd', 'summonGlanceCd', 'roundsCd', 'napCd', 'lookBackCd', 'deskVisitCd',
    'cursorGazeCd', 'barJoinCd', 'nextFidget']);
  // the hero's maybeGlance, by goal (see heroGlanceAt): the idle TAIL re-rolls its glance on every tick until one fires; a
  // BRANCH goal rolls once and re-arms glanceCd either way; NONE never glances
  const GLANCE_TAIL = Object.freeze({ inspect: 1, tend: 1, gaze: 1, rounds: 1 });
  const GLANCE_BRANCH = Object.freeze({ lounge: 1, stare: 1, mourn: 1, quirk: 1 });
  const GLANCE_NONE = Object.freeze({ sleep: 1, firstwake: 1, mimic: 1, chase: 1 });
  let stillMark = '', stillCamS = NaN, stillCamX = NaN, stillCamY = NaN, stillDueAcc = Infinity;
  let stillFrames = 0;                         // drawn frames judged still (renderPace readout: a bench window's still share)
  let stillLife = 0, lifeFrames = 0;           // CREW LIFE: life bodies moving on the last still frame · still frames drawn with crew life moving
  let stillLoop = false, loopFrames = 0;       // LINE LOOPS: the ghost rode or live rollers were in frame on the last judged frame · still frames drawn so
  const stillWhyN = {};                        // drawn frames judged moving, by stillWhy (a dozen fixed keys: no growth)
  let liveBeltOf = null, liveBeltFor = null, liveBeltBox = null;   // the energized tiles' bounding box (tile units), re-measured on a new layout or plan
  // frameBody's first act: this frame judges itself, and its draw passes may add due changes (noteDue) from here on
  function stillBegin() { stillNow = false; stillKick = false; stillMark = ''; stillDueAcc = Infinity; }
  function stillMove(why) { if (!stillMark) stillMark = why; }                     // an in-draw motion source (the prop pass, the queue jam, the roll bar)
  function noteDue(t, now) { if (t > now && t < stillDueAcc) stillDueAcc = t; }
  function bodyOnScreen(b) {
    if (!cv) return true;
    const m = STILL_BODY_PAD * scale, x = bodyPosX(b) * scale + panX, y = bodyPosY(b) * scale + panY;
    return x > -m && y > -m && x < cv.width + m && y < cv.height + m;
  }
  /* when the hero's maybeGlance (run every tick) next acts. <= now: it rolls on this very tick — and the idle tail rolls
     again on every tick until a glance fires — so the next frame must come at the tick rate, or every failed roll would
     wait out a still interval. Mirrors maybeGlance's own gates, in its order. */
  function heroGlanceAt(b, now) {
    if (activity === 'talk' || b.state === 'walk' || GLANCE_NONE[b.goal]) return Infinity;   // talk: listening glances ride the mic (input)
    if (b.restSettled && b.stilling) return Infinity;                                         // THE CREW SETTLE: maybeGlance holds a settled hero still until the wake (input / a run)
    const t =Math.max(b.glance ? b.glance.until : 0, b.glanceCd || 0);
    if (b.goal === 'use' || b.working) return Math.max(t, b.nextFidget || 0);
    if (b.goal == null || GLANCE_TAIL[b.goal] || GLANCE_BRANCH[b.goal] || b.stilling) return t;
    // any other goal: only THE LOOK-UP can act (revisit / watch, off task); a box to track is a crate, motion already
    if ((b.goal === 'revisit' || b.goal === 'watch') && activity !== 'task' && !b.working) return Math.max(t, b.lookCd || 0);
    return Infinity;
  }
  // drawBubble's own test: a line to say, up until its time — or past it while the hero's voice is still speaking it
  function bubbleShown(b, now) {
    if (!b.say || !b.say.text) return false;
    if (now <= b.say.until) return true;
    return b === agent && typeof Voice !== 'undefined' && !!Voice.isSpeaking && !!Voice.isSpeaking();
  }
  // '' or why this body is motion; its baseline (position, facing, pose, drawn frame, goal, state) is refreshed whenever it changed
  function bodyStillWhy(b, now) {
    if (!b || b.unplaced) return '';
    const moved = !(Math.abs(b.px - b._stillX) <= STILL_MOVE_EPS && Math.abs(b.py - b._stillY) <= STILL_MOVE_EPS)
      || b.dir !== b._stillDir || b._pose !== b._stillPose || b._renderFrame !== b._stillFrame
      || b.goal !== b._stillGoal || b.state !== b._stillState;   // a decision: what it starts shows on the very next tick
    if (moved) {
      b._stillX = b.px; b._stillY = b.py; b._stillDir = b.dir; b._stillPose = b._pose; b._stillFrame = b._renderFrame;
      b._stillGoal = b.goal; b._stillState = b.state;
    }
    // the inner life's decision clocks are due for EVERY placed body, on screen or off (review 10-21): an initiator just past
    // the edge decides for its partner too — a huddle or watch within SOCIAL_NEAR_RADIUS (wider than the pad), a border meeting
    // in the next room, a mutual glance — and what it starts on screen must land on the vsync it is decided on
    for (let i = 0; i < BODY_CLOCKS.length; i++) noteDue(b[BODY_CLOCKS[i]], now);
    // bubbles are clamped to the canvas, so they count even for a body off screen: a speech bubble on a body that holds still is
    // static while up (its vanishing is a due change); a peer-chatter line rides a talking mouth and fades in and out
    if (b.say && b.say.text) noteDue(b.say.until, now);
    if (b.chatter && now <= b.chatter.until) return 'speech';
    // a canvas overlay that follows its body — its speech bubble (held up while the hero's voice speaks) or the hovered body's
    // nameplate — is anchored to the drawn head-top and clamped to the canvas: a body that moves, or whose drawn geometry moves
    // (_renderLive; _renderDrift, the sub-pixel breath — the overlay rounds to whole px, so it can step), slides it, on screen
    // or along the canvas edge from a body off screen (review 10-21: "a bubble that is visible and moving is motion")
    if (overlaysOn && (moved || b._renderLive || b._renderDrift) && (b === hoverAgent || bubbleShown(b, now))) return 'speech';
    if (!bodyOnScreen(b)) return '';
    if (b._acting) { noteDue(b._acting.start, now); noteDue(b._acting.end, now); }
    if (b.glance) noteDue(b.glance.until, now);
    if (b.meet) noteDue(b.meet.until, now);
    noteDue(b._renderNextAt, now);   // the next blink edge / clock-driven pose frame (SPRITES.drawBody)
    if (moved || b.state === 'walk' || b.target || b.working || b.speaking || b.talking || b._renderLive
      || (b._rW || 0) > 0.05 || b._renderPoseFade != null) return 'body';
    if ((b.wakeAt && now - b.wakeAt < 1500) || (b.levelUpAt && now - b.levelUpAt < 1200) || (b.workUntil && now < b.workUntil)) return 'body';
    // the inner life's beats: one the next tick acts on is motion now; one that holds is due at its next edge
    const pl = b.social;
    if (pl) {
      if (pl.phase === 'walk') return 'body';                    // stepSocial paths it (or settles it) on the next tick
      if (pl.phase === 'hold') {
        noteDue(((socialBeat && socialBeat.lastArrivalAt) || pl.holdAt || 0) + (pl.holdLen || 0), now);   // the hold ends
        if (pl._cueDue) noteDue(pl._cueDue, now); else if (isTalkKind(pl.kind) && socialBeat && socialBeat.startedAt) {   // a talk turn opens or closes (talkTurn's slots)
          const s0 = socialBeat.startedAt, k = Math.floor((now - s0) / TALK_SLOT_MS);
          noteDue(s0 + k * TALK_SLOT_MS + TALK_SPEAK_MS, now); noteDue(s0 + (k + 1) * TALK_SLOT_MS, now);
        }
      }
    }
    if (b.gather && !b.gather.arrived) return 'body';           // stepGather paths it to its assembly tile on the next tick
    const ch = b.chase;
    if (ch) {
      if (ch.phase === 'pursue' && !(ch.repathAt > now)) return 'body';   // stepChase repaths toward the cursor on this tick
      noteDue(ch.until, now); noteDue(ch.endAt, now); noteDue(ch.hardUntil, now); noteDue(ch.repathAt, now);
      noteDue(lastCursor.t + CURSOR_FRESH_MS, now);              // the cursor goes stale: stop and stare
    }
    if (b.mimic) { noteDue(b.mimic.until, now); noteDue(lastCursor.t + CURSOR_FRESH_MS, now); }
    if (b === agent) { const g = heroGlanceAt(b, now); if (g <= now) return 'body'; noteDue(g, now); }
    return '';
  }
  /* CREW LIFE (Andrew, 2026-11-23, "Yes, try 30/s", asked: "drawing the idle crew's wandering and chatting at 30/s, with
     camera moves, your character and real work staying at 60 or more"). His 26-body floor never went still: some crewmate
     was always strolling, turning or mid-huddle, so the 10-21 tier drew the whole station at 60 for crew nobody was steering.
     A CREW body (never the hero) whose motion is its own inner life is now drawn at the still pace: wandering, a turn, a
     blink, a social walk or huddle and its chatter, an assembly. Its walk covers the same ground per second (the sim reads
     the real clock); only the redraw rate halves. Still motion at the normal pace, whatever the crew does:
       · a crewmate on harness work: working or its run live (workUntil), waiting on your approval (pendingApprovals, the
         await goals), or its wake ripple / level-up surge;
       · a crewmate following YOUR cursor (chase, mimic) or under your hover (its nameplate tracks it);
       · the hero, the camera, input, voice, crates, props with harness signal, the sky, fx and belts, all as before.
     A life body's own due changes (its decision clocks, blink and frame edges) are not booked: at 30/s each one lands within
     a still tick. renderPace: stillLife (life bodies moving on the last still frame), lifeFrames (still frames drawn with
     crew life moving). */
  function crewLife(b, now) {
    if (b === agent || b.working || (b.workUntil && now < b.workUntil)) return false;
    if ((b.pendingApprovals && b.pendingApprovals.size) || b.goal === 'awaiting' || b.goal === 'awaitwalk') return false;
    if ((b.wakeAt && now - b.wakeAt < 1500) || (b.levelUpAt && now - b.levelUpAt < 1200)) return false;
    return !(b.chase || b.mimic || (overlaysOn && b === hoverAgent));
  }
  // an energized belt in frame: its rollers march. No plan = every tile draws live (Conveyor's legacy default)
  function liveBeltsInFrame() {
    const belts = geo && geo.belts;
    if (!belts || !belts.length || !cv) return false;
    if (belts !== liveBeltOf || beltLiveSet !== liveBeltFor) {
      liveBeltOf = belts; liveBeltFor = beltLiveSet;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const b of belts) if (!beltLiveSet || beltLiveSet[b.x + ',' + b.y]) { x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x); y1 = Math.max(y1, b.y); }
      liveBeltBox = x0 <= x1 ? [x0, y0, x1 + 1, y1 + 1] : null;
    }
    const bb = liveBeltBox, k = T * scale;
    return !!bb && bb[2] * k + panX >= 0 && bb[0] * k + panX <= cv.width && bb[3] * k + panY >= 0 && bb[1] * k + panY <= cv.height;
  }
  // the floor's own movers and canvas overlays (module state, no per-prop walk). Each is judged on its OWN clock, never on
  // whether its draw pass has pruned it yet (a pass the overlays toggle skips would otherwise read as motion forever).
  function fxStillWhy(now) {
    if ((convey && convey.boxCount() > 0) || handoffBoxes.length) return 'crate';
    for (let i = 0; i < sendCrates.length; i++) {   // a SEND TO crate flies once released; a held one waits (static) for its grace
      const c = sendCrates[i];
      if (c.t0) return 'crate';
      noteDue(c.born + HANDOFF_GRACE_MS, now);
    }
    // LINE LOOPS (2026-11-23, with CREW LIFE): the projection's crate looping a half-built line is a WOULD-demo, never work
    // (ghostline.js: real telemetry owns the belt). While it rides it is drawn at the still pace; its next spawn is due.
    if (ghost && ghost.nextChange && geo && geo.belts) { const g = ghost.nextChange(now); if (g <= now) stillLoop = true; else noteDue(g, now); }   // ticked only where belts are (drawScene)
    if (typeof PropSprites !== 'undefined') {
      if (PropSprites.pulsing && PropSprites.pulsing(now)) return 'prop';   // a tool-fire surge / connector packet / workbench flash decaying
      if (PropSprites.clockNext) { const c = PropSprites.clockNext(); if (c <= now) return 'prop'; noteDue(c, now); }   // this frame's drawn props
    }
    // the sky this frame drew (a landed station draws ground, a still render none): a meteor, the bolide, the belt's shower
    if (!stillPass && typeof SpaceBG !== 'undefined' && SpaceBG.nextChange && !(typeof Terrain !== 'undefined' && Terrain.active())) {
      const s = SpaceBG.nextChange(now); if (s <= now) return 'sky'; noteDue(s, now);
    }
    if (deskFlash.size) for (const f of deskFlash.values()) if (now - f.at < FLASH_MS) return 'fx';
    if (dockFlashes.size) for (const t0 of dockFlashes.values()) if (now - t0 < 1100) return 'fx';
    if (now - pinFlourishAt <= 900 || (firstShipPulse && now - firstShipPulse.at < 1500)) return 'fx';
    // a SHIPPED pallet's newest crate pops in for 900 ms when its line's count rises (drawPallet: the lift steps down, the glint fades)
    if (now - palletPopAt < 900) return 'fx';
    if (camAnim || awakeFrozen || arrivalScene || kindleArmed || kindleP > 0 || floodAt || wakeDark !== wakeDarkTarget) return 'fx';
    if ((dawnAt && now - dawnAt < 1300) || (sparkAt && now - sparkAt < 1200) || (bornAt && now - bornAt < 1000)
      || (truthPulseAt && now - truthPulseAt < 360) || (wakeAt && now - wakeAt < 1500) || (levelUpAt && now - levelUpAt < 1200)) return 'fx';
    return '';
  }
  function stillVerdict(now) {
    let why = stillKick ? 'wake' : stillMark;
    const camMoved = scale !== stillCamS || panX !== stillCamX || panY !== stillCamY;
    stillCamS = scale; stillCamX = panX; stillCamY = panY;
    // a focus ease counts only while it runs — under the ease's own gate: a camLerp left dormant under a follow-lock (or the
    // scripted camera) moves nothing, and holding the tier off for it would draw a still floor at 60
    if (!why && (camMoved || camAnim || (camLerp && !camAnim && !camLock) || now < motionUntil)) why = 'camera';
    if (!why && now - inputAt < INPUT_HOLD_MS) why = 'input';
    if (!why && typeof Voice !== 'undefined') {
      if (Voice.isListening && Voice.isListening()) why = 'input';
      else if (Voice.isSpeaking && Voice.isSpeaking()) why = 'speech';
    }
    // every body every frame, even once a source has decided: a baseline left stale reads as motion later (never as stillness)
    if (agent) { const w = bodyStillWhy(agent, now); if (!why) why = w; }
    let life = 0; stillLoop = false;
    for (let i = 0; i < crew.length; i++) {
      const b = crew[i], due0 = stillDueAcc, w = bodyStillWhy(b, now);
      // CREW LIFE: a crewmate's own wandering and chatting is drawn at the still pace, and its edges ride that pace too
      if (w && crewLife(b, now)) { life++; stillDueAcc = due0; continue; }
      if (!why) why = w;
    }
    stillLife = why ? 0 : life;
    if (!why) why = fxStillWhy(now);
    // LINE LOOPS: an energized line's rollers march whether or not anything rides them — the glow says "a complete route
    // runs here", the march is its loop. Drawn at the still pace; a REAL crate on the belt is crate motion above.
    if (!why && liveBeltsInFrame()) stillLoop = true;
    // the cinecam's next cut (a hold ending, a still subject's 3 s grace, the hands-off takeover), an encounter or assembly beat
    if (camLock && camLock.source === 'cine') noteDue(cineHoldUntil, now);
    noteDue(cineWalkAt + 3000, now); noteDue(camUserAt + cineIdleMs, now);
    if (socialBeat) noteDue(socialBeat.until, now);
    if (gathering) {
      noteDue(gathering.until, now);
      if (gathering.phase === 'converge') noteDue(gathering.convergeUntil, now);
      else if (gathering.phase === 'hold') {
        const h0 = gathering.holdFrom, cyc = GATHER_SPEAK_MS + GATHER_GAP_MS, k = Math.floor((now - h0) / cyc);
        noteDue(h0 + (gathering.holdLen || 0), now);                              // the assembly breaks
        noteDue(h0 + k * cyc + GATHER_SPEAK_MS, now); noteDue(h0 + (k + 1) * cyc, now);   // the overseer's line ends / the next begins
      } else if (gathering.phase === 'breaking') noteDue(gathering.scatterAt + OVERSEER_BREAK_MS, now);
    } else if (!reduceMotion()) {   // maybeGather runs every tick: the roll comes the tick its last gate lapses
      noteDue(gatherGateUntil, now); noteDue(stationBusyAt + GATHER_QUIET_MS, now); noteDue(gatherRollAt, now);
    }
    if (chatFocusId != null) noteDue(chatWarmUntil, now);   // the COMMS stare goes cold (chatStareHold)
    if (!linkStaleDim && lastSseEventAt) noteDue(lastSseEventAt + LINK_STALE_MS, now);   // the link goes stale: LINK DOWN, telemetry dims
    stillWhy = why; stillNow = !why; stillDue = stillDueAcc;
    dueWatch = stillNow ? stillDue : Infinity;   // the draw that lands this change records how late it came
    if (stillNow) { stillFrames++; if (stillLife) lifeFrames++; if (stillLoop) loopFrames++; } else stillWhyN[why] = (stillWhyN[why] || 0) + 1;
    // the next frame was booked before this one ran, from the PREVIOUS verdict (frame() books first, so a throw cannot kill the
    // loop). Moving, or the change already due: a pending still wait must not stand (next vsync, normal pace). Still: book again
    // from THIS verdict, so the one callback left alive lands the earliest drawing vsync (stillBookAt), not a bare rAF that
    // frame() would only skip. (A budget-floor timer is left to the budget, and a capped floor is never re-booked.)
    const booked = performance.now();
    if (!stillNow || !stillPaced(booked)) { if (paceTimer && paceTimerAt) paceWake(); }
    else if (paceTimer ? paceTimerAt : raf) { cancelScheduled(); scheduleFrame(paceMs(booked)); }
  }
  // ---- end STILL VERDICT
  /* OVERLAYS (HUD widget, 2026-09-30): the station's in-world readouts — run clocks, tool tickers, await tags,
     routing callouts, bay names/lamps/plates, hover glances, dock flashes, speech bubbles, nameplates and the
     working pulse at a worker's feet. A surface that says all of that itself (the HUD widget's rows) turns
     them off to show only the world. true = the station's normal frame, byte-identical. */
  let overlaysOn = true;
  function setOverlays(on) { overlaysOn = on !== false; }
  function wakeIn() { wakeAt = performance.now(); }

  /* ---------- THE AWAKENING — a witnessed birth (cinematic camera + spark + dark->dawn) ----------
     The room opens near-black with the newborn frozen and facing AWAY; a scripted camera pushes in as it
     stirs, holds close through the four self-discovery beats, then pulls back to reveal its whole world at
     dawn. All self-contained + gated to the awakening so it never fights the general camera path. */
  const easeInOut = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  const lerpv = (a, b, k) => a + (b - a) * k;
  function camTweenTo(toS, toX, toY, dur, ease, onEnd) {
    camAnim = { fromS: scale, toS: clampz(toS, MINZ, MAXZ), fromX: panX, toX, fromY: panY, toY, t: 0, dur: dur || 1500, ease: ease || easeInOut, onEnd: onEnd || null };
  }
  // a camera target that centers world point (px,py) on screen at zoom sc — 0.46 height leaves headroom above
  function camCenterOn(px, py, sc) { sc = clampz(sc, MINZ, MAXZ); return [sc, cv.width / 2 - px * sc, cv.height * 0.46 - py * sc]; }
  function beginAwakening() {
    // a brand-new birth: wipe any ceremony state a previous agent left on this page so the newborn gets a
    // pristine dark->dawn ritual. Only a real awakening calls this (never a re-bake/refit), so re-arming the
    // once-per-life first-light latch here keeps "a refit never re-arms it" true while fixing NEW AGENT.
    cancelArrival();
    firstWakeDone = false;
    sparkAt = bornAt = dawnAt = truthPulseAt = 0;
    floodAt = floodEndAt = 0; floodStreams = null;
    kindleArmed = false; kindleP = 0; kindleHolding = false; kindlePeak = 0;
    awakeFrozen = true; wakeDark = 0.92; wakeDarkTarget = 0.92; camAnim = null; if (agent) agent.dir = 'north';   // newborn faces AWAY until the Turn
  }
  // setWakeProgress LIFTS the awakening veil — it must never CREATE darkness in a lit room. The deferred
  // interview replays the meeting beats (bumpTruth) during ordinary play, so outside the ceremony
  // (awakeFrozen false) this is a no-op — the veil only moves while a birth/re-wake actually owns the room.
  function setWakeProgress(p) { if (!awakeFrozen) return; p = p < 0 ? 0 : p > 1 ? 1 : p; wakeDarkTarget = Math.min(wakeDarkTarget, 0.92 * (1 - p)); }
  function leaveMeetingStage() {
    if (!meetingStage) return;
    meetingStage.classList.remove('wake-meeting');
    meetingStage.style.removeProperty('--wake-voice');
    meetingStage=null;
    resize();
    if (agent) [scale,panX,panY]=camCenterOn(agent.px,agent.py-12,scale);
  }
  function cancelArrival(keepMeeting) {
    if (!keepMeeting) leaveMeetingStage();
    const a=arrivalScene;
    if(!a)return;
    arrivalScene=null;
    clearTimeout(a.timer);
    a.dispose();
    a.controls.remove();
    cv.parentElement.parentElement.style.removeProperty('--wake-shade');
    if (typeof WakeSound!=='undefined') WakeSound.fade();
    camAnim=null;
    if (!keepMeeting) resize();
  }
  function playArrival(onDone, onIgnite) {
    if(typeof Arrival==='undefined'||!agent||agent.unplaced||!cv)return false;
    cancelArrival(); kindleArmed=false; kindleP=0; sparkAt=0;
    const reduced=reduceMotion();
    const stamp=document.createElement('canvas');
    stamp.width=stamp.height=384;
    const pen=stamp.getContext('2d');
    pen.scale(3,3);
    // The selected suit may still be loading. Cache only a successful draw.
    function stampBody(){
      if(typeof SPRITES==='undefined'||!SPRITES.ready)return false;
      const pose=Object.assign({},agent,{px:64,py:100,state:'idle',dir:'north',seated:false,sitting:false,working:false,
        glance:null,_rA:null,_poseLast:null,_poseFade:null});
      return !!SPRITES.drawBody(pen,pose,performance.now(),{reducedMotion:true,skipGroundShadow:true});
    }
    const controls=document.createElement('div');controls.className='arrival-controls';
    const hold=document.createElement('button');hold.type='button';hold.className='arrival-hold';
    hold.textContent='Hold to awaken';
    const skip=document.createElement('button');skip.type='button';skip.className='bb';
    skip.setAttribute('aria-label','Skip awakening');skip.title='Skip awakening';
    controls.append(hold,skip);document.body.appendChild(controls);
    const a=arrivalScene={at:null,reduced,stamp,stampBody,ready:false,controls,hold,phase:'',timer:null,
      frame:Arrival.frame(0,reduced),sampleAt:performance.now(),progress:0,held:false,started:false,opened:false};
    function startSound(){
      if(a.started)return;
      a.started=true;
      if(onIgnite)onIgnite();
    }
    a.open=()=>{
      if(a.opened)return;
      a.opened=true;
      meetingStage=cv.parentElement.parentElement;
      meetingStage.classList.add('wake-meeting');
      if(onDone)onDone();
    };
    const finish=()=>{
      if(arrivalScene!==a)return;
      startSound();a.open();
      cancelArrival(true);
      meetingStage.style.removeProperty('--wake-voice');
      wakeDark=wakeDarkTarget=.16;
      if(agent){
        agent.dir='south';agent.glance=null;
        const [x,y]=Arrival.framing(cv.width,cv.height);
        scale=reduced?5.35:5.89;
        panX=x*cv.width-agent.px*scale;panY=y*cv.height-(agent.py-12)*scale;
      }
    };
    skip.onclick=ev=>{ if(ev)ev.stopPropagation(); finish(); };
    a.tick=now=>{
      if(arrivalScene!==a||a.at!==null||now<a.sampleAt)return;
      a.progress=Arrival.charge(a.progress,a.held,now-a.sampleAt);
      a.sampleAt=now;
      if(a.progress<1)return;
      a.at=now;hold.hidden=true;
      startSound();
      if(typeof WakeSound!=='undefined') WakeSound.ignite(reduced);
      a.timer=setTimeout(finish,reduced?Arrival.REDUCED:Arrival.DURATION);
    };
    a.dispose=Arrival.bindHold(hold,skip,down=>{
      if(arrivalScene!==a||a.at!==null)return;
      a.tick(performance.now());a.held=down;
      if(a.at===null && typeof WakeSound!=='undefined') WakeSound.hold(down,a.progress);
    });
    camLock=camLerp=camAnim=null;
    resize();
    return true;
  }

  // One uninterrupted shot. Leave room for the interview by moving the camera
  // in world space. There is no change to the canvas bounds or the suit scale.
  function frameArrival(now) {
    const a=arrivalScene;
    a.tick(now);
    const f=a.frame=Arrival.frame(a.at===null?0:now-a.at,a.reduced);
    const k=a.reduced?(f.t>=8.95?1:0):f.reveal;
    const [x,y]=Arrival.framing(cv.width,cv.height);
    const cx=cv.width*(.5+(x-.5)*k),cy=cv.height*(.46+(y-.46)*k);
    if(f.shade>0)cv.parentElement.parentElement.style.setProperty('--wake-shade',String(f.shade));
    if(f.voice>0){
      a.open();
      meetingStage.style.setProperty('--wake-voice',String(f.voice));
    }
    wakeDarkTarget=f.darkness;
    scale=a.reduced?5.35:3.55+.38*a.progress+1.96*f.gather;
    panX=cx-agent.px*scale; panY=cy-(agent.py-12)*scale;
    if(!a.ready && !f.body)a.ready=a.stampBody();
    if(f.t>=6.52 && !a.turned){
      a.turned=true;
      if(a.reduced)agent.dir='south';
      else awakenTurn();
    }
  }
  function drawArrival(now) {
    const a=arrivalScene;
    if(!a||!agent)return;
    Arrival.draw(ctx,{width:cv.width,height:cv.height,x:agent.px*scale+panX,y:agent.py*scale+panY,scale,
      elapsed:a.at===null?0:now-a.at,time:now,waiting:a.at===null,progress:a.progress,
      reduced:a.reduced,sprite:a.ready?a.stamp:null,color:agent.color});
  }
  function igniteSpark() { sparkAt = performance.now(); bornAt = performance.now(); wakeDark = 0.985; wakeDarkTarget = 0.985; kindleArmed = false; kindleP = 0; }   // the mind catches fire — snap to near-total dark so the spark is the ONLY light (and end any kindle)
  /* THE KINDLING — the pre-ignition beat: one dim, almost-dead ember sits where the mind will be, and the
     user must HOLD to bring it to life. Sustained attention fills kindleP; releasing lets it ebb. When it
     fills, onDone() fires the ignition. A gentle push-in makes the ember intimate while you hold. */
  function armKindle(onDone) {
    kindleArmed = true; kindleP = 0; kindleHolding = false; kindlePeak = 0; kindleDone = onDone || null;
    wakeDark = 0.985; wakeDarkTarget = 0.985;
    if (cache && agent && !agent.unplaced) { const [s, x, y] = camCenterOn(agent.px, agent.py - 4, 2.4); camTweenTo(s, x, y, 1400); }
  }
  function kindleHold(down) { if (kindleArmed) kindleHolding = !!down; }
  function camPushIn() { if (!cache || !agent || agent.unplaced) return; const [s, x, y] = camCenterOn(agent.px, agent.py - 4, 3.2); camTweenTo(s, x, y, 2600); }
  function camCreep() { if (!cache || !agent || agent.unplaced || camAnim || !awakeFrozen || reduceMotion()) return; const [s, x, y] = camCenterOn(agent.px, agent.py - 12, scale * 1.035); camTweenTo(s, x, y, 600); }   // preserve the same anchor as the arrival
  function camPunch() { if (!agent || agent.unplaced || camAnim) return; const b = scale; const [s1, x1, y1] = camCenterOn(agent.px, agent.py - 4, b * 1.06); const [s0, x0, y0] = camCenterOn(agent.px, agent.py - 4, b); camTweenTo(s1, x1, y1, 150, t => t, () => camTweenTo(s0, x0, y0, 240)); }   // eyes finding yours
  function camPullBack() { if (!cache) return; const W = cache.W, H = cache.H; const s = clampz(Math.min(cv.width / W, cv.height / H), MINZ, MAXZ); camTweenTo(s, (cv.width - W * s) / 2, (cv.height - H * s) / 2, 1700); }   // recompute fit at fire time -> no jump on release
  // the Turn: the newborn finds the Commander — head leads, then the body pivots north -> side -> south and holds your gaze
  function awakenTurn() {
    if (!agent) return;
    const side = (cache && agent.px > cache.W / 2) ? 'west' : 'east';
    const subject=agent, scene=arrivalScene;
    const current=()=>subject===agent && scene===arrivalScene && awakeFrozen;
    setGlance(side, 650, performance.now());
    setTimeout(() => { if (current()) { agent.dir = side; motionWake(); } }, 240);
    setTimeout(() => { if (current()) { setGlance('south', 700, performance.now()); motionWake(); } }, 760);
    setTimeout(() => { if (current()) { agent.dir = 'south'; motionWake(); } }, 1000);
  }
  function truthPulse() { truthPulseAt = performance.now(); }
  function endAwakening() { leaveMeetingStage(); wakeDarkTarget = 0; dawnAt = performance.now(); wakeIn(); }
  function releaseAwakening() {
    cancelArrival(); awakeFrozen = false; sparkAt = 0; floodAt = 0; floodEndAt = 0; floodStreams = null; kindleArmed = false; kindleP = 0; kindleHolding = false; armFirstWake();   // hand the newborn back to its own autonomous life — and let it have its FIRST LIGHT
    // first-run chrome that must not talk over the arrival (navdock's nav coach, org P31) waits for this beat
    if (typeof document !== 'undefined' && typeof CustomEvent === 'function') document.dispatchEvent(new CustomEvent('starnet:awakening-released'));
  }
  // true while a birth's awakening owns the room (beginAwakening → releaseAwakening)
  function awakeningHeld() { return awakeFrozen; }
  // FIRST LIGHT: arm the once-per-life wake ritual the instant the newborn owns itself. The activity!=='task'
  // guard makes a summon racing the release win cleanly (the ritual simply never arms).
  function armFirstWake() {
    if (firstWakeDone || !agent || agent.unplaced || activity === 'task') return;
    firstWakeDone = true;
    agent.goal = 'firstwake'; agent.wakePhase = 0; agent.dir = 'south'; agent.state = 'idle';
    agent.sitting = false; agent.working = false; agent.stilling = false; agent.usingProp = null; agent.target = null; agent.pathPts = null;
    agent.studyUntil = performance.now() + U.irnd(900, 1400);   // BEAT 0: the held gaze before any motion or words
  }
  /* THE FLOOD — the rush of waking into vast knowledge. A screen-space cascade of streaming phosphor
     tokens (seeded with REAL forming-prompt + capability fragments passed in, padded with glyph noise —
     never fake facts) builds to overwhelming density, then collapseFlood() pulls every glyph inward into
     the newborn's mind. Deterministic per stream after seeding so the frame is stable. */
  const FLOOD_GLYPHS = '01<>/\\{}[]()=+*#%&@|;:.01_-01アイウエオカキクケコ10サシスセソ01';
  function beginFlood(words) {
    floodAt = performance.now(); floodEndAt = 0;
    const pool = (Array.isArray(words) ? words : []).map(s => String(s || '').trim()).filter(Boolean);
    const N = 30, streams = [];
    for (let i = 0; i < N; i++) {
      const len = 9 + Math.floor(Math.random() * 12), toks = [];
      for (let j = 0; j < len; j++) {
        if (pool.length && Math.random() < 0.24) toks.push(pool[Math.floor(Math.random() * pool.length)]);
        else { let s = ''; const gl = 1 + Math.floor(Math.random() * 2); for (let k = 0; k < gl; k++) s += FLOOD_GLYPHS[Math.floor(Math.random() * FLOOD_GLYPHS.length)]; toks.push(s); }
      }
      streams.push({ x: (i + 0.5) / N + (Math.random() - 0.5) * 0.012, speed: 70 + Math.random() * 150, size: 12 + Math.floor(Math.random() * 7), delay: Math.random() * 1100, toks, len });
    }
    floodStreams = streams;
  }
  function collapseFlood() { if (floodAt && !floodEndAt) floodEndAt = performance.now(); }   // pull the cascade inward into the mind
  function refit() { fitNeeded = true; }
  /* The bubble shows a line's first 160 characters, whitespace runs folded. chat.js says the WHOLE reply so far on every
     streamed token, so folding all of it was O(reply) per token — O(n²) per answer (perf p5, 2026-10-20). Only a head that
     already reaches past 160 folded characters decides them; a whitespace-heavy head falls back to folding everything. */
  function bubbleText(text) {
    const s = String(text || '');
    if (s.length > 2048) { const head = s.slice(0, 2048).replace(/\s+/g, ' ').trimStart(); if (head.length > 160) return head.slice(0, 160); }
    return s.replace(/\s+/g, ' ').trim().slice(0, 160);
  }
  function say(text, opts) {
    if (!agent) return;
    const ambient = !!(opts && opts.ambient);
    const t = ambient ? String(text || '').replace(/\s+/g, ' ').trim() : bubbleText(text);
    agent.say = { text: t.slice(0, 160), until: performance.now() + 4200 };
    // ambient station-life remarks are muttered ALOUD too (when the agent has a voice and isn't
    // mid-conversation) so the station feels lived-in. Real replies are spoken by chat.js, not here,
    // so only {ambient:true} lines speak — and pure filler ("...", "hmm") stays a silent bubble.
    if (ambient && typeof Voice !== 'undefined' && Voice.mutter
        && /[a-z]/i.test(t) && !/^h+m+[.…]?$/i.test(t)) {
      Voice.mutter(t);
    }
  }
  /* kind: 'task' (walk to the workstation + work) | 'talk' (face the Commander) | 'idle' (wander the station) */
  /* TIER D · D1 — the Commander's COMMS focus. chat.js calls this with the active stream's agent id on every
     conversation rebind (load(ws)), and null when there's no live conversation. Stores the id ONLY; all the
     stare behavior reads chatFocusId from the idle path. Airtight cleanup: when focus moves off a body (null
     or another id) its next idle decision restores normal wander (decideIdle clears stilling on entry), so no
     stuck stillness / suppressed-forever wander can leak. Unknown / not-yet-spawned id → the resolver no-ops. */
  function setChatFocus(agentId) {
    const next = agentId || null;
    chatFocusId = next;
    // A switch/open IS engagement — warm the (new) focus so the stare holds for a fresh window. When focus
    // moves to another id the old body just lapses (next decideIdle restores its idle life). null → no warmth.
    if (next) warmChatFocus();
  }
  /* D1 WARMTH ping — re-warm the focus so an ACTIVE conversation never goes cold mid-use. Called from chat.js at the
     genuine engagement points (typing at / sending to / a reply-run boundary of the focused stream). Draws a FRESH
     30–90s window (U.irnd — deterministic-lint-safe) so the lose-interest moment stays unpredictable; no-ops when
     there's no live focus (so pinging a closed panel is inert). */
  function warmChatFocus() { chatWarmUntil = fnow + U.irnd(CHAT_WARM_MIN, CHAT_WARM_MAX); }
  function chatFocusPing() { if (chatFocusId) warmChatFocus(); }
  // the body (hero or crew) the Commander is chatting with, or null. bodyForAgent maps 'agent'→hero + crew by id.
  function chatFocusBody() { return chatFocusId ? bodyForAgent(chatFocusId) : null; }
  /* chatHot — THE single predicate for "the chat-stare is actually engaged": a focus is set AND the conversation
     is still WARM. Every call site that means "this body is (or should be) held by the stare" keys on THIS
     (chatStareHold's own gate, the socialEligible/cursorBeatEligible exclusions, encounterBroken, sweepChase) so
     the definition can never drift apart. COMMS focus never clears in practice (persistent panel), so keying any
     of those on focus ALONE would permanently bar the focused body from social/mimic/chase after warmth lapses —
     hot-focus is the real "held" condition. RNG-free: reads module state + `now` only. */
  function chatHot(now) { return chatFocusId != null && now < chatWarmUntil; }

  // Functions are stable. Read the active body and station projection at use time: both can change.
  const deckLife = typeof CrewLife !== 'undefined' && CrewLife.create({
    chatHot, chatFocusBody, crewIsAwaiting, reduceMotion, endEncounter, bodyForAgent, endGathering,
    clearTraffic, seizeFromIdle, propInUse, mayTouchProp, isWorkstationProp, zoneFor, propUse, tileInZone,
    planCouchSit, planSeat, useApproach, setPathTo, arrive, tileOf, deskPropFor, bodyPosX, bodyPosY, losClear,
    dirToward, bodiesInSight, participantBodies, glyphRnd, dialectFor, glyphPhrase, setTalking,
    get T() { return T; }, get self() { return self; }, get geo() { return geo; },
    get agent() { return agent; }, get activity() { return activity; },
    get awaitPrompt() { return awaitPrompt; }, get socialBeat() { return socialBeat; },
    get trafficPlans() { return trafficPlans; }, get blocked() { return blocked; }, get OPP() { return OPP; },
    get TALK_SPEAK_MS() { return TALK_SPEAK_MS; }, get CHATTER_FADE_MS() { return CHATTER_FADE_MS; },
    get allBodies() { return allBodies; }, get roomOfLocalTile() { return roomOfLocalTile; }
  });

  function setActivity(kind) {

    if(typeof CrewLife !== 'undefined' && agent) {
      const now=performance.now();
      if(kind==='talk'||kind==='idle'){
        if((agentRunsLive(agent.id)>0 && (kind==='idle'||activity==='task'||serverLit.has(agent.id))) || (kind==='talk' && awaitPrompt))return;
      }
      if (kind==='talk' && activity!=='talk') deckLife.comeToAttention(agent,now);
      if ((kind==='task'||kind==='thinking') && activity!=='task' && !awaitPrompt) {
        deckLife.offDutyCut(agent,now,true);agent._addressed=false;
        agent.dir='north'; agent._rA=null;
      }
      if(kind==='idle'&&activity!=='idle')deckLife.standDown(agent,now);
    }
    activity = kind;
    if (!agent) return;
    if (kind === 'talk') { releaseSeat(); agent.target = null; agent.pathPts = null; agent.state = 'idle'; agent.sitting = false; agent.working = false; agent.goal = null; agent.usingProp = null; agent.watchProp = null; agent.dir = 'south'; }
  }

  /* ---------- camera helpers ---------- */
  // ease the camera to frame the agent for a one-on-one voice conversation — but only NUDGE: bail if he's
  // already comfortably on-screen and not tiny, so it never fights a deliberate pan/zoom. Self-cancels on
  // manual input (wheel/drag clear camLerp). Called from chat.js when a spoken turn begins.
  function focusAgent(opts) {
    if ((focusRoomId && opts && opts.soft) || !agent || agent.unplaced || !cache) return;
    opts = opts || {};
    const sx = agent.px * scale + panX, sy = agent.py * scale + panY;
    const margin = 48;
    const onScreen = sx > margin && sx < cv.width - margin && sy > margin && sy < cv.height - margin;
    const small = scale < 2.2;
    if (onScreen && !small && !opts.force) return;
    const target = clampz(Math.max(scale, 3), MINZ, MAXZ);
    camLerp = { scale: target, panX: cv.width / 2 - agent.px * target, panY: cv.height * 0.56 - agent.py * target };
  }
  // frame the camera on ANY body (hero or a summoned crew member) — used when COMMS focus switches agents.
  function focusBody(id) {
    const b = bodyForAgent(id) || agent;
    if (focusRoomId || !b || b.unplaced || !cache) return;
    const bx = (b.seated ? b.seatPx : b.px), by = (b.seated ? b.seatPy : b.py);
    const target = clampz(Math.max(scale, 3), MINZ, MAXZ);
    camLerp = { scale: target, panX: cv.width / 2 - bx * target, panY: cv.height * 0.56 - by * target };
  }
  // FOLLOW-LOCK the camera on one agent's body — the SESSION-SELECT camera contract: picking a session with an
  // agent locks the feed onto that agent immediately (no idle wait) and TRAILS it as it moves, until the
  // Commander grabs the camera (wheel/drag/click → the input handlers release the lock). One-shot focusBody
  // stays for programmatic reframes (boot restore, delete-fallback) — lockBody is only armed by a USER selection.
  // zoom (optional, 2026-09-30): the lock's scale for a surface that frames one agent closer (the HUD widget);
  // omitted = the station's own rule (at least 3, never zooming out), byte-identical.
  // opts.seatAt (optional): where a SEATED body's feet sit in the frame (0..1 of its height). A seated worker
  // faces its desk, which stands ABOVE it on screen; a small frame that keeps the default 0.56 cuts the desk
  // and its screen off. Omitted = 0.56 for every body, byte-identical.
  /* A BORROWED CAMERA, HANDED BACK (HUD mode, 2026-09-30): cameraState() is what drives the view right now — a
     session lock (whom, at what zoom) or a free transform, kept as the zoom and the WORLD point at the canvas centre
     (a canvas resize re-anchors on its centre, so that point survives the window changing size in between);
     restoreCamera(state) puts exactly that back: the lock, or the free view (the cinecam re-casts on its own). */
  function cameraState() {
    const w = cv ? cv.width : 0, h = cv ? cv.height : 0;
    return { lockId: camLock && camLock.source === 'session' ? camLock.id : null, lockSc: camLock ? camLock.sc : 0, seatAt: camLock && camLock.seatAt ? camLock.seatAt : 0,
      scale, cx: scale > 0 ? (w / 2 - panX) / scale : 0, cy: scale > 0 ? (h / 2 - panY) / scale : 0 };
  }
  function restoreCamera(st) {
    if (!st || !(st.scale > 0) || camAnim || awakeFrozen) return false;   // the scripted awakening camera owns the transform
    camLerp = null; camLock = null;
    if (st.lockId) { lockBody(st.lockId, st.lockSc, st.seatAt ? { seatAt: st.seatAt } : null); if (camLock) return true; }
    scale = clampz(st.scale, MINZ, MAXZ);
    if (cv) { panX = cv.width / 2 - st.cx * scale; panY = cv.height / 2 - st.cy * scale; }
    return true;
  }
  function lockBody(id, zoom, opts) {
    const b = bodyForAgent(id) || agent;
    if (!b || b.unplaced || !cache || camAnim || awakeFrozen) return;   // nothing to frame yet / the scripted awakening camera owns the transform
    camLerp = null;
    camLock = { id: (b.agentId || b.id), sc: clampz(zoom > 0 ? zoom : Math.max(scale, 3), MINZ, MAXZ), source: 'session' };
    if (opts && opts.seatAt > 0 && opts.seatAt < 1) camLock.seatAt = +opts.seatAt;
  }
  /* ---------- IDLE CINECAM — the security-feed auto-director ----------
     After cineIdleMs of true hands-off the camera starts hunting the floor's own life: it follow-locks a
     WALKING body and trails it; if its subject settles and someone ELSE is moving it cuts there; when nothing
     moves it drifts between the crew in calmer, wider shots. Strictly subordinate: a 'session' lock owns the
     camera outright, any user camera input kills the shot instantly (the input handlers null camLock and
     re-stamp camUserAt), the scripted awakening camera always wins, and reduced-motion users never get a
     self-panning camera. Runs once per frame from the camera block — every branch below is O(bodies). */
  function cinecamTick(now) {
    if (idleRenderer && liveRunCount() > 0) runSeenAt = now;                      // IDLE RENDERER: the station is working (the rest waits CINE_REST_MS after)
    if (camLock && camLock.source !== 'cine') return;                             // an explicit session lock owns the camera
    // NOTE: no document.hidden gate — the rAF loop already pauses in hidden tabs, and embedded webviews
    // (the preview harness, some Tauri states) report hidden while still rendering, which would dead-gate this.
    if ((typeof focusRoomId !== 'undefined' && focusRoomId) || camAnim || awakeFrozen || !cache || reduceMotion() || now - camUserAt < cineIdleMs) {
      if (camLock) camLock = null;                                                // conditions lapsed mid-shot → release; the manual camera resumes untouched
      return;
    }
    if (cineRested(now)) { if (camLock) camLock = null; return; }                 // IDLE RENDERER (flag): truly idle → the director rests where it is
    const cands = [];
    if (agent && !agent.unplaced) cands.push(agent);
    for (const b of crew) if (b && !b.unplaced) cands.push(b);
    if (!cands.length) { if (camLock) camLock = null; return; }
    const walkers = cands.filter(b => b.state === 'walk');
    const cur = camLock ? bodyForAgent(camLock.id) : null;
    if (cur && cur.state === 'walk') cineWalkAt = now;
    // hold the shot while it's alive: the subject exists, its hold window is open, and it hasn't gone still
    // for >3s while someone ELSE moves (movement is the whole point — cut to it)
    const recast = !cur || now >= cineHoldUntil || (cur.state !== 'walk' && now - cineWalkAt > 3000 && walkers.length > 0);
    if (!recast) return;
    // cast the next shot: movement first — prefer a DIFFERENT walker (variety), and the COMMS-focused agent's
    // movement wins the tie. Nothing moving anywhere → a calmer, wider drift onto someone idle.
    const others = walkers.filter(b => b !== cur);
    const pool = others.length ? others : walkers;
    let next = null, moving = false;
    if (pool.length) { next = (chatFocusId && pool.find(b => (b.agentId || b.id) === chatFocusId)) || pool[U.irnd(0, pool.length - 1)]; moving = true; }
    else { const rest = cands.filter(b => b !== cur); const p2 = rest.length ? rest : cands; next = p2[U.irnd(0, p2.length - 1)]; }
    if (!next) return;
    camLerp = null;
    camLock = { id: (next.agentId || next.id), sc: clampz(moving ? U.irnd(26, 30) / 10 : U.irnd(20, 24) / 10, MINZ, MAXZ), source: 'cine' };
    cineWalkAt = now;
    cineHoldUntil = now + (moving ? U.irnd(9000, 16000) : U.irnd(6000, 11000));
  }
  const cameraMode = () => camLock ? (camLock.source === 'cine' ? 'auto' : 'lock') : 'manual';   // HUD/verify truth: what drives the camera RIGHT NOW
  function setCinecamIdle(ms) { cineIdleMs = Math.max(1000, +ms || CINE_IDLE_MS); }               // DEV knob (console/verify only): shrink the hands-off threshold; floor 1s
  /* THE IDLE RENDERER (wave 5: gh#69, gh#114, bug 9256a771, email E55), BEHIND A FLAG until Andrew has A/B'd the look.
     On:  ?idleRenderer=1, or localStorage 'starnet.idleRenderer' = '1' (World.setIdleRenderer(true) writes it).
     Off: the default, and ?idleRenderer=0 wins over the stored value. Off, nothing below changes a single draw. */
  /* THE CINECAM RESTS when the station is TRULY idle. The auto-director is for when the Commander is away and the crew is
     living: it trails walkers and cuts between them, so the floor is never still and draws at the full visible pace for
     as long as the window is left open (perf-idle-ab P6, "the true left-open state"). With the flag on it stands down
     once nobody has touched the window for its takeover time PLUS CINE_REST_MS, and no run has been live and no wake event
     has been heard for CINE_REST_MS (no hand, no live run, no wake event): the camera stays exactly where the last shot left it,
     and the floor falls to the still pace Andrew approved on 10-21 (30 redraws/s of an unchanged scene; every moving thing
     still draws at 60, 144 while panning). Any hand on the window, any live run or any wake event ends the rest: the director
     comes back on its own rules. Nothing caps a frame rate here. */
  const CINE_REST_MS = 5 * 60000;
  let idleRenderer = true, runSeenAt = 0, cineRestMs = CINE_REST_MS;
  function setCinecamRest(ms) { cineRestMs = Math.max(1000, +ms || CINE_REST_MS); }   // DEV knob (perf-idle-ab P7 only), like setCinecamIdle
  try {
    const q = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('idleRenderer') : null;
    idleRenderer = q != null ? (q === '1' || q === 'on') : !(typeof localStorage !== 'undefined' && localStorage.getItem('starnet.idleRenderer') === '0');
  } catch (_) {}
  function liveRunCount() { let n = 0; for (const runs of liveRunsByAgent.values()) n += runs.size; return n; }
  // a pure read (cameraDbg calls it): cinecamTick stamps runSeenAt while a run is live, restWakeOn when a wake event is heard
  function cineRested(now) {
    if (!idleRenderer || liveRunCount() > 0) return false;   // a working station is not idle, whatever the camera says
    return now - camUserAt >= cineIdleMs + cineRestMs && now - runSeenAt >= cineRestMs;
  }
  /* WHAT ELSE ENDS THE REST: news that starts no run. A live run ends the rest by being live (liveRunCount), but a channel
     message the dish only pulses for, a permission prompt, a deliverable or an alert starts none, and on its own it left the
     camera rested and every crew body settled while only the frame pace woke, for one frame. Every event name the world hears
     is listed once below. WAKE ends the rest the way a run does: restWakeOn stamps runSeenAt (the rest returns CINE_REST_MS
     later), wakeSettledCrew hands every settled body its next decision on the same tick, and the motionWake tap beside it draws
     the next vsync. QUIET never does: it is run traffic liveRunCount already owns, housekeeping, or the work of a hand. Tying the
     rest to motionWake itself is wrong: polls, reconciles and an SSE reopen call it all day, and the station would never rest.
     The idle-renderer test walks every U.bus.on in this file, so a new event cannot reach the floor unclassified. */
  const REST_WAKE_EVENTS = new Set([
    'channel.inbound',       // a message arrived (the dish pulses even when no run starts)
    'permission.prompt',     // somebody has to answer
    'deliverable',           // a finished product landed
    'workitem.placed',       // a crate was placed on the line (a summon)
    'cron.result',           // a routine reported in
    'capdenied',             // a capability was refused
    'credits.low',           // an alert about the money
    'budget.threshold',      // an alert about the money
    'agent.run.error'        // a run failed
  ]);
  const REST_QUIET_EVENTS = new Set([
    // run traffic: liveRunCount() holds the rest open while a run lives, and the last live frame stamped runSeenAt
    'agent.run.start',       // the run is live from this event on (liveRunCount)
    'agent.run.end',         // the rest waits CINE_REST_MS after the run's last live frame
    'agent.tool_call',       // work inside a live run
    'agent.tool_result',     // work inside a live run
    'agent.token',           // every token of a live run (chatter)
    'agent.cost',            // a live run's bill
    'cost.estimate',         // a live run's running estimate
    'provider.fallback',     // a live run changed provider
    'taskbrief.settled',     // a live run's brief
    'shell.exec',            // a tool's effect inside a live run
    'verify.result',         // a tool's verdict inside a live run
    'task',                  // progress of a task that is already running
    // housekeeping: counters, receipts and bookkeeping, never news
    'queue.status',          // backlog depth, repeated
    'workitem.superseded',   // a crate replaced by a newer one
    'workitem.delivered',    // the end of work a run owned
    'channel.delivery',      // the receipt of an answer that was news when it was asked
    'memory.recall',         // the memory's own bookkeeping
    'memory.write',          // the memory's own bookkeeping
    'memory.forget',         // the memory's own bookkeeping
    // the work of a hand (camUserAt already ended the rest) or the answer to news
    'checkpoint.restored',   // a hand rewound the station
    'permission.response',   // the answer to a prompt that was news when it came
    // link state
    'channel.connect'        // a connector came or went
  ]);
  function restWakeOn(ev) { if (idleRenderer && REST_WAKE_EVENTS.has(ev)) runSeenAt = performance.now(); }   // the second U.bus.tap (connectChannelBridge)
  /* THE CREW SETTLE (the idle renderer's second half: option A of the 11-02 design note, approved 11-03). A rested camera alone
     left a P7 floor drawing ~47 times a second: the idle crew kept wandering and running their social life on screen, and every
     on-screen body that moves books a full-pace frame. While the station rests (cineRested: ONE rule, so the flag, the hands-off
     time and the no-live-run, no-wake-event window are the camera's), a body reaching its next idle decision starts nothing new
     (no wander, quirk, nap, social beat, chase, mimic, rounds or gathering) and holds still where it stands (standStill: no glance,
     no swivel). Whatever it was doing when the rest began, it finishes first. Blinks and clock-driven pose frames go on as single
     due frames, so the floor falls to the still pace. The first hand on the window, a live run or a wake event (a message that
     starts no run, a prompt, a deliverable, an alert: REST_WAKE_EVENTS) ends the rest, and wakeSettledCrew (run in the tick BEFORE
     any body steps) hands every settled body its next idle decision on that same tick. While the station is in use nothing here
     runs; with the flag off cineRested is never true, so nothing here ever changes a body. */
  const CREW_REST_HOLD_MS = 30000;   // a settled body re-checks the rest this often (a wake never waits for it)
  let crewSettling = false;          // some body may be settled: the wake loop runs only while this is set
  function crewRestGate(now) {       // decideIdle's first word while the station rests (self = the deciding body)
    if (!cineRested(now)) return false;
    standStill(now);
    self.idleUntil = now + CREW_REST_HOLD_MS;
    self.restSettled = true; crewSettling = true;
    return true;
  }
  function wakeSettledCrew(now) {
    if (!crewSettling || cineRested(now)) return;
    crewSettling = false;
    const wake = b => { if (b && b.restSettled) { b.restSettled = false; b.stilling = false; if (b.idleUntil > now) b.idleUntil = now; } };
    wake(agent);
    for (const b of crew) wake(b);
  }
  // cameraDbg readout: bodies holding still for the rest right now
  function crewSettledCount() {
    let n = 0;
    const settled = b => b && b.restSettled && b.stilling && b.goal == null && !b.unplaced;
    if (settled(agent)) n++;
    for (const b of crew) if (settled(b)) n++;
    return n;
  }
  // persist:false (perf-idle-ab's own A/B) changes the live rule without touching the stored opt-in
  function setIdleRenderer(on, persist) {
    idleRenderer = !!on;
    if (persist !== false) try { localStorage.setItem('starnet.idleRenderer', idleRenderer ? '1' : '0'); } catch (_) {}
    motionWake();   // the next frame judges itself under the new rule
    return idleRenderer;
  }
  function fitCamera() {
    if (!cache) return;
    const W = cache.W, H = cache.H;
    scale = clampz(Math.min(cv.width / (typeof HullFittings !== 'undefined' ? cache.W + 28 : W), cv.height / (typeof HullFittings !== 'undefined' ? cache.H + 128 : H)), MINZ, MAXZ);
    panX = (cv.width - W * scale) / 2; panY = (cv.height - H * scale) / 2;
    fitW = cv.width; fitH = cv.height;   // remember the size this fit framed — resize() treats a degenerate-size fit as "never fit"
  }
  function frameReviewRoom(id, memberIds){
    const placement=typeof RoomDisplays!=='undefined' && RoomDisplays.placing();
    const strip=!placement && typeof WorkflowsWindow!=='undefined' && WorkflowsWindow.stripOpen?.();
    if(!cache||!geo||!station||!cv)return false;
    const rooms=id&&station.serialize().rooms, room=id&&rooms[id];
    if(id&&!room)return false;
    camLock=null;camLerp=null;camUserAt=performance.now();
    if(!room){fitCamera();scale=Math.min(scale*.90,cv.height*.76/cache.H);panX=(cv.width-cache.W*scale)/2;panY=cv.height*.57-cache.H*scale/2;}
    else{
      // Aim across the connected floor, but keep the chosen slot in its physical section.
      const group=placement && memberIds?.includes(id) && memberIds.flatMap(key=>rooms[key]?.rects || []);
      const r=(group?.length && group) || (!placement && typeof FloorRoutes!=='undefined' && FloorRoutes.reviewRects?.()) || room.rects,x1=Math.min(...r.map(v=>v.x1)),x2=Math.max(...r.map(v=>v.x2))+1;
      const y1=Math.min(...r.map(v=>v.y1)),y2=Math.max(...r.map(v=>v.y2))+1;
      const left=(x1-geo.origin.tx)*T-10,top=(y1-geo.origin.ty)*T-StationBake.WALL.up-8;
      const w=(x2-x1)*T+20,h=(y2-y1)*T+StationBake.WALL.up+StationBake.WALL.skirt+16;
      const share=strip && typeof FloorRoutes!=='undefined' ? FloorRoutes.reviewShare?.(cv) : null;
      scale=clampz(Math.min(cv.width*.86/w,cv.height*(share ? share*.94 : strip ? .51 : .72)/h),MINZ,MAXZ);
      panX=cv.width/2-(left+w/2)*scale;panY=cv.height*(share ? share/2 : strip ? .285 : placement ? .42 : .56)-(top+h/2)*scale;
    }
    return true;
  }
  function toCanvas(ev) {
    const r = U.pointerRect(cv);   // clientX's px, also on WebKit under TEXT SIZE (U.pointerRect)
    return { x: (ev.clientX - r.left) * (cv.width / r.width), y: (ev.clientY - r.top) * (cv.height / r.height) };
  }
  // Output pixel -> pre-CRT scene pixel. Match the renderer's six-step inverse,
  // including overscan, BEFORE undoing the camera. Drag deltas remain screen-space.
  function uncurvePoint(c) {
    if (CRT.curve <= 0 || document.body.classList.contains('no-scan')) return c;
    const hw = cv.width / 2, hh = cv.height / 2, over = overAmt(), k = Math.max(0, +CRT.curve || 0);
    const nx = (c.x - hw) / hw / over, ny = (c.y - hh) / hh / over;
    const ro = Math.hypot(nx, ny);
    let rs = ro;
    if (ro > 1e-6) for (let it = 0; it < 6; it++) {
      const g = rs * (1 - k * rs * rs) - ro, dg = 1 - 3 * k * rs * rs;
      if (Math.abs(dg) < 1e-9) break;
      rs -= g / dg;
    }
    const s = ro > 1e-6 ? rs / ro : 1;
    const x = hw + nx * s * hw, y = hh + ny * s * hh;
    // The shader paints black outside the source image: that glass cannot hit a body.
    return Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x < cv.width && y >= 0 && y < cv.height ? { x, y } : null;
  }
  function curvePoint(c) {
    if (CRT.curve <= 0 || document.body.classList.contains('no-scan')) return c;
    const hw = cv.width / 2, hh = cv.height / 2;
    const nx = (c.x - hw) / hw, ny = (c.y - hh) / hh;
    const f = (1 - Math.max(0, +CRT.curve || 0) * (nx * nx + ny * ny)) * overAmt();
    return { x: hw + nx * f * hw, y: hh + ny * f * hh };
  }
  function toWorld(ev) {
    const c = uncurvePoint(toCanvas(ev));
    return c ? { x: (c.x - panX) / scale, y: (c.y - panY) / scale } : null;
  }
  // the nearest PLACED body under the cursor — the hero (Overseer) OR any crew/summoned body —
  // returned as the body itself (so the hover nameplate can tag whichever one), else null.
  function agentHit(wp) {
    let best = null, bestD = 14 * 14;
    const consider = b => {
      if (!b || b.unplaced) return;
      const dx = wp.x - bodyPosX(b), dy = wp.y - bodyPosY(b);
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = b; }
    };
    consider(agent);
    for (const b of crew) consider(b);
    return best;
  }

  /* ---------- pathing + behaviour ---------- */
  // A body may start between tile anchors after a pause or separation nudge.
  // Reach its own foot anchor first if the first smoothed leg is unsafe from there.
  function startBodyPath(b, pts) {
    b.pathPts = pts; b.pathIdx = 0; b.state = 'walk';
    if (pts && pts.length && geo && geo.clearFootSegment) {
      const first = footOf(pts[0].x, pts[0].y);
      if (!geo.clearFootSegment(b.px, b.py, first.x, first.y, blocked)) {
        b.pathPts = [tileOf(b.px, b.py), ...pts];
      }
    }
  }
  function canRoundCorner(b) {
    const next = b.pathPts && b.pathPts[b.pathIdx];
    if (!next || !geo || !geo.clearFootSegment) return false;
    const foot = footOf(next.x, next.y);
    return geo.clearFootSegment(b.px, b.py, foot.x, foot.y, blocked);
  }
  function setPathTo(dest) {
    self.pathPts = null; self.target = null; self.glance = null;
    if (!dest || !geo) return false;
    const cur = tileOf(self.px, self.py);
    const blockers = movementBlockers(self, blocked);
    if (tileBlockedFor(blockers, dest.x, dest.y)) return false;
    // prop awareness: prefer a route that steps around walkable machinery/decor (soft no-tread set),
    // fall back to the plain route when the soft set is the only way through (or the dest sits on it)
    const p = geo.path(cur.x, cur.y, dest.x, dest.y, movementBlockers(self, beltUnion()))
      || geo.path(cur.x, cur.y, dest.x, dest.y, blockers);
    if (!p) return false;
    startBodyPath(self, p);
    nextWaypoint();
    intentTell(dest);   // LEGIBILITY: an idle-life walk turns to face where it is going before the first step
    return true;
  }
  function nextWaypoint() {
    if (!self.pathPts || self.pathIdx >= self.pathPts.length) { self.target = null; return; }
    const wp = self.pathPts[self.pathIdx++];
    self.target = footOf(wp.x, wp.y);
    maybeStrollBeat();   // CONSIDERED MOVEMENT: a casual stroll occasionally hesitates / doubles back — not a sprite on rails
  }
  /* ---------- THE INTENT TELL (legibility, NOT a new beat) ----------
     An idle body used to decide and step off in the SAME frame, so the decision was invisible: the viewer saw
     translation, never intent, and a fully-reasoned move (the want engine always has a reason) read as drift.
     Now the instant an idle-life walk commits, the body turns to FACE where it is going and holds a short beat
     before the first step — "it looked at the couch, then went to the couch." It adds NO new behaviour and
     spends NO rarity budget: it reuses the CONSIDERED-MOVEMENT hold (pauseUntil/pauseLook), which both walk
     steppers already honour and which every seize path (summon / refit / await / encounter-break) already
     clears — so nothing can deadlock on it that could not already deadlock on a double-take.
     NEVER on a purposeful walk. A summon, an approval walk, a chase, or a social rendezvous must leave
     INSTANTLY: hesitation there reads as lag, not thought. The exclusions test live plan objects
     (self.social / self.chase) rather than self.goal, because most idle planners set `goal` only AFTER
     setPathTo returns — a goal test here would read the PREVIOUS goal and miss. Determinism: U.irnd only. */
  const NO_TELL = { summon: 1, fetch: 1, work: 1, awaitwalk: 1, awaiting: 1, chase: 1, social: 1, firstwake: 1 };
  function intentTell(dest) {
    if (!self || self.unplaced || self.working || self.social || self.chase) return;
    if (self === agent && (activity !== 'idle' || awaitPrompt)) return;   // hero on task / blocked on approval — go now
    if (NO_TELL[self.goal]) return;
    const now = fnow;
    if (now < (self.pauseUntil || 0)) return;   // a stroll beat (double-take / belt-yield) already owns this hold — never stomp it
    const lookTo=dirToward(self.px, self.py, (dest.x + 0.5) * T, (dest.y + 0.5) * T); if(typeof CrewLife === 'undefined'||reduceMotion())self.dir=lookTo;
    self.pauseUntil = now + U.irnd(240, 480);
    self.pauseLook = 'intent';
    if(typeof CrewLife !== 'undefined' && deckLife.freeForLife(self,now))deckLife.playCue(self,'look',now,Math.max(370,self.pauseUntil-now+130),lookTo);   // the walk steppers only re-aim the facing for 'back'/'cargo', so 'intent' simply HOLDS the facing set above
  }
  const OPP = { north: 'south', south: 'north', east: 'west', west: 'east' };
  // only while casually wandering (never a summon/goal walk): a brief considered pause, or the rare eerie double-take
  function maybeStrollBeat() {
    if (!self || self.goal != null || ((self === agent) && activity !== 'idle') || self.unplaced) return;
    const now = fnow;
    if (now < (self.pauseCd || 0)) return;
    // D2 (G5): station budget — a CREW stroll-beat roll is hard-gated (damp=0) while the station gate holds (no-op for the hero).
    const damp = crewBeatDamp(now);
    // THE DOUBLE-TAKE (rare): stop and turn to look back the way it came, as if something caught its attention
    if (now >= (self.lookBackCd || 0) && U.chance(0.045 * (self.pers ? self.pers.curious : 1) * damp)) {
      self.pauseUntil = now + U.irnd(900, 1700); self.pauseLook = 'back';
      self.pauseDir = OPP[self.dir] || self.dir;   // latch once; never reverse again on each held frame
      self.pauseCd = now + U.irnd(9000, 16000); self.lookBackCd = now + U.irnd(50000, 95000);
      armBeat(now);   // the double-take is a noticeable beat — count it against the station budget
      curiositySay(['hm?', '...', 'did something move', 'thought i saw something'], 0.22, now);
      return;
    }
    // a considered pause mid-stroll: a beat of weight, then on it goes (rarer now — a stroll shouldn't be peppered with stutters)
    if (U.chance(0.07 * damp)) { self.pauseUntil = now + U.irnd(320, 720); self.pauseLook = null; self.pauseCd = now + U.irnd(10000, 18000); armBeat(now); }
  }
  // active cargo passing right in front of it while it walks → wait a beat and let it go by (belt-yield)
  function shouldYieldToCargo() {
    if (!convey || !agent.target) return false;
    const box = nearestBox();
    if (!box) return false;
    // a box is right here (≈1.2 tiles) — either on top of the agent or about to occupy the tile it's stepping toward
    const dxT = box.x - agent.target.x, dyT = box.y - agent.target.y;
    return box.d < 15 || Math.hypot(dxT, dyT) < 15;
  }
  function arrive(now) {
    self.pathPts = null; self.target = null; self.pauseUntil = 0; self.pauseLook = null; self.stilling = false;
    if (self.goal === 'firstwake') { self.state = 'idle'; return; }   // the wake ritual self-drives via stepFirstWake; the rare 'find feet' arrival is a no-op
    // G4 feature 1: reached the WAIT ANCHOR — stand, face the anchor, and latch the waiting pose (the tag + the
    // eerie weight-shift render off awaitArrived). No dwell timer: it waits until permission.response clears it.
    if (self.goal === 'awaitwalk' || self.goal === 'awaiting') { self.goal = 'awaiting'; self.sitting = false; self.working = false; self.state = 'idle'; self.dir = (awaitAnchor && awaitAnchor.face) || 'south'; awaitArrived = true; return; }
    // G4 feature 2: reached the MISSION BOARD to pin a proposal — face it, play the pin flourish, raise the
    // high-water mark (so this proposal never re-triggers the walk), then drift back to wandering.
    if (self.goal === 'pin') {
      self.sitting = false; self.working = false; self.state = 'idle'; self.dir = (pinTargetTile && pinTargetTile.face) || 'north';
      pinFlourishAt = now;
      if (typeof AutoJobStore !== 'undefined' && AutoJobStore.pendingCount) pinnedCount = AutoJobStore.pendingCount();
      self.goal = null; self.idleUntil = now + U.irnd(600, 1400);
      curiositySay(['pinned.', 'left it on the board', 'proposal up', 'for you to weigh'], 0.5, now);
      return;
    }
    // TIER D · D5 beat 2: reached the MISSION BOARD to SURVEY the queue — face it and HOLD 3-6s (a real read of the
    // board, not the pin's instant flourish), then the tick ladder ('post' dwell-release) drifts back to wandering.
    if (self.goal === 'post') {
      self.sitting = false; self.working = false; self.state = 'idle'; self.dir = (postTargetTile && postTargetTile.face) || 'north';
      self.glanceCd = 0; self.studyUntil = now + U.irnd(3000, 6000);
      curiositySay(['reviewing the queue', 'what needs doing', 'the board', 'checking the docket', 'surveying the work'], 0.4, now);
      return;
    }
    const FOND = { lounge: 3, use: 2, gaze: 1.5, tend: 1.5, inspect: 1, watch: 1, rounds: 0.5, revisit: 0.6 };
    if (FOND[self.goal]) { noteFond(now, FOND[self.goal]); noteAttn(now); }

    if(typeof CrewLife !== 'undefined' && (self.goal==='tend'||self.goal==='inspect'||self.goal==='gaze'||self.goal==='watch')&&deckLife.freeForLife(self,now))
      deckLife.playCue(self,self.goal==='gaze'||self.goal==='watch'?'watch':'study',now,1880,self.useFace);   // dwelling somewhere by choice deepens attachment to that tile — and anchors the neighbourhood it is currently occupied with
    // SIT ON THE CHAIR, NOT ON THE TILE. The walk target is the seat's whole TILE (pathing needs one),
    // but on an even-width desk the chair is rendered on the CENTRED fractional x (seat.cx) — so a body
    // that merely finished its walk stands at the tile centre, half a tile off the chair it is supposed
    // to be sitting in. Snap onto seatFoot here, the same anchor drawSeatChair uses, so arriving on foot
    // lands exactly where the teleport-fallback seating already did. Body moves; the chair does not.
    if (self.goal === 'work') { if (self === agent && seat) { const f = seatFoot(seat); self.px = f.x; self.py = f.y; } self.sitting = true; self.working = false; self.dir = deskFace || 'north'; self.state = 'idle'; self.settleUntil = now + U.irnd(450, 900); }   // sit a beat (loading context) before the screens light + typing starts
    else if (self.goal === 'use') {
      self.sitting = self.useSit; self.working = false; self.dir = self.useFace; self.state = 'idle';
      // W2: the prop decides what using it looks like (how long it holds you, how the gaze behaves).
      // No row = the old generic beat. NO gesture here — see the USE_BEAT header.
      const kind = useKindOf(self.usingProp), beat = USE_BEAT[kind] || null;
      self.useUntil = Math.max(now + (beat ? U.irnd(beat.dwell[0], beat.dwell[1]) : U.irnd(10000, 22000)), self.barJoinUntil || 0);
      self.barJoinUntil = 0;
      self.useBeat = beat; self.glanceCd = 0;
      self.nextFidget = now + (beat ? U.irnd(beat.fidget[0], beat.fidget[1]) : U.irnd(2000, 4000));
      takeSeat();
      if(typeof CrewLife !== 'undefined')deckLife.beginBreak(self,now,kind);
      // the prop-specific thought wins over the generic "resting" one — it says something true about
      // WHERE the body is, which the bare rest line cannot. Falls back when the kind has no entry.
      const line = USE_LINE[kind];
      if (line) curiositySay(line, 0.4, now);
      else if (self.useSit && self.needs.rest < 35) curiositySay(SELF_REST, 0.4, now);
    }
    else if (self.goal === 'lounge') {
      // Couch/TV is the one intentional sofa exception to the chair-only sit rule: the body claimed a real
      // cushion in planCouchSit, so render it ON that cushion and let it settle in for a genuine viewing session.
      self.sitting = true; self.working = false; self.dir = self.useFace; self.state = 'idle';
      self.useUntil = Math.max(now + U.irnd(90000, 180000), self.barJoinUntil || 0); self.barJoinUntil = 0;
      self.glanceCd = 0; self.nextFidget = now + U.irnd(1500, 3500);
      takeSeat(); if(typeof CrewLife !== 'undefined')deckLife.beginBreak(self,now); curiositySay(self.needs.rest < 35 ? SELF_REST : CURIO_WATCH, 0.45, now);
    }
    else if (self.goal === 'sleep') {
      // reached a BED (planBedSleep walked it here) — get IN it and power down. `sitting` stays false:
      // this is the LYING pose (see the bed exception on planBedSleep), never the chair-sit pose the
      // seat law bans on a mattress. A bedless power-down (sleep()) still goes dormant standing.
      self.sitting = false; self.working = false; self.dir = self.useFace || 'south'; self.state = 'idle';
      self.glance = null; self.glanceCd = 0;                       // frozen: maybeGlance skips goal==='sleep'
      // GETTING IN is what earns the pose. takeSeat() consumes planBedSleep's anchor and is the only
      // thing that can prove this body actually reached the mattress it claimed, so `lying` — which the
      // renderer draws the body ON the bed by — is set HERE and nowhere earlier. A bedless power-down
      // (sleep(), no seatKey/pendSeat) leaves it false and goes dormant standing, as it always did.
      takeSeat();
      self.lying = !!(self.seated && self.seatKey);
      // A REAL SLEEP, 3-10 minutes (the Commander's number), not the ~1-minute doze a standing power-down
      // takes. It is safe to be this long precisely because every summon path wakes it: activity flipping
      // to task/thinking seizes the body (setActivityFor / the hero's summon-seize in tick), and that runs
      // whether the work came from the Commander typing, a schedule firing, or a channel message.
      self.studyUntil = now + (self.lying ? U.irnd(180000, 600000) : U.irnd(26000, 62000));
      curiositySay(USE_LINE.bed, 0.4, now);
    }
    else if (self.goal === 'inspect' || self.goal === 'watch' || self.goal === 'tend' || self.goal === 'gaze' || self.goal === 'quirk' || self.goal === 'stare') {
      // reached the thing — stand, face it, observe for a spell. Familiar things hold the gaze less (habituation).
      self.sitting = false; self.working = false; self.dir = self.useFace || 'south'; self.state = 'idle';
      self.glanceCd = 0; self.nextFidget = now + U.irnd(700, 1600);
      if (self.goal === 'quirk' || self.goal === 'stare') { const base = self.quirkKind === 'vigil' ? U.irnd(12000, 26000) : U.irnd(4000, 9000); self.studyUntil = now + offbeat(now, base); return; }   // a walked quirk (face-a-wall) or the VIGIL: hold the pose, silent — vigil holds far longer
      const fam = self.studyKey ? (seenCount.get(self.studyKey) || 0) : 0, famK = 1 / (1 + fam * 0.8);
      if (self.studyKey) seenCount.set(self.studyKey, fam + 1);
      if (self.goal === 'tend') { self.studyUntil = now + offbeat(now, U.irnd(3500, 8000)); curiositySay(self.needs.social < 30 ? SELF_TEND : SELF_QUIET, 0.5, now); }
      else if (self.goal === 'gaze') { self.studyUntil = now + offbeat(now, U.irnd(4000, 8000)); curiositySay(SELF_CONTEMPLATE, 0.5, now); }
      else if (self.goal === 'watch') { self.studyUntil = now + U.irnd(6000, 14000) * famK; curiositySay(CURIO_WATCH, 0.5 * famK, now); }
      else {
        // INSPECT: it walked over to a machine to look at it — face the subject and hold the study.
        // (No gesture: the only track available is an arms-up stretch, which is not "examining".)
        self.studyUntil = now + U.irnd(2600, 6000) * famK; curiositySay(self.inspectNovel ? CURIO_NEW_PROP : CURIO_STUDY, (self.inspectNovel ? 0.7 : 0.55) * famK, now);
      }
    }
    else if (self.goal === 'rounds') {
      // a stop on the caretaker lap — face it, a brief ownership beat, then tick advances to the next stop.
      // D5 beat 1: a SUPERVISOR stop (behind a working crew body) gets the same brief 1.5-3s hold (a glance, not
      // the D3 watch's 3-7s study) — the shorter hold IS the supervisor's-glance vs a peer's-watch distinction —
      // with an over-the-shoulder flavor line instead of the ownership beat.
      self.sitting = false; self.working = false; self.dir = self.useFace || 'south'; self.state = 'idle';
      self.glanceCd = 0; self.studyUntil = now + U.irnd(1500, 3000);
      curiositySay(self.roundsSup ? SELF_SUPERVISE : SELF_ROUNDS, 0.4, now);
      self.roundsSup = false;
    }
    else if (self.goal === 'mourn') {
      // stands where its thing used to be — a long, near-silent beat (the off-beat duration is the unsettling part)
      self.sitting = false; self.working = false; self.dir = self.useFace || 'south'; self.state = 'idle';
      self.glanceCd = now + 1500; self.studyUntil = now + U.irnd(11000, 22000); curiositySay(MOURN_LINE, 0.4, now);
    }
    else if (self.goal === 'revisit') {
      // back at a favorite haunt, just being there a while
      self.sitting = false; self.working = false; self.dir = self.useFace || 'south'; self.state = 'idle';
      self.glanceCd = 0; self.studyUntil = now + U.irnd(5000, 11000); curiositySay(REVISIT_LINE, 0.35, now);
    }
    else if (self.goal === 'place') {
      // it acts on the station: drops a piece of its OWN decor on the empty tile, or removes one it placed before
      self.sitting = false; self.working = false; self.state = 'idle'; self.dir = self.useFace || 'south';
      if (self.placeTarget && station.addProp) {
        const tg = self.placeTarget, res = station.addProp({ t: tg.t, x: tg.x, y: tg.y, w: 1, h: 1, block: false });
        if (res && res.ok) { agentDecor.push(res.id); ownPlaced.add(res.id); if (seenProps) seenProps.add(res.id); curiositySay(SELF_PLACE, 0.6, now); }   // suppress self-novelty so it doesn't go inspect its own work
      } else if (self.removeId && station.removeProp) {
        station.removeProp(self.removeId); const i = agentDecor.indexOf(self.removeId); if (i >= 0) agentDecor.splice(i, 1); curiositySay(SELF_PLACE, 0.4, now);
      }
      self.placeTarget = null; self.removeId = null; self.goal = null; self.idleUntil = now + U.irnd(900, 2000);
    }
    else if (self.goal === 'social') { self.state = 'idle'; self.target = null; self.pathPts = null; }   // TIER D · D3: reached a social waypoint — stay on goal='social'; stepSocial enters the hold next tick
    else if (self.goal === 'gather') { self.state = 'idle'; self.target = null; self.pathPts = null; }   // TIER E: reached the formation slot — stay on goal='gather'; stepGather takes over the facing/hold next tick
    else if (self.goal === 'chase') { self.state = 'idle'; self.target = null; self.pathPts = null; }    // TIER D · D4: reached a pursuit leg — stay on goal='chase'; stepChase repaths (or enters the stare) next tick
    else {
      // a plain stroll (wander/pace) with no goal at the end of it. The walk HEADING used to survive
      // as the facing, so a stroll that ended one tile short of a wall left the body nose to the
      // plaster for the whole dwell. Arriving anywhere is a reason to look around.
      self.state = 'idle'; self.idleUntil = now + U.irnd(1600, 3600);
      if (!self.goal && !self.sitting) { const d = lookDir(self); self.dir = d; setGlance(d, U.irnd(500, 900), now); }
    }
  }
  /* ---------- CONTINUITY OF ATTENTION (the anti-aimlessness fix) ----------
     `wander` samples a UNIFORMLY RANDOM tile of the whole zone, and every idle decision re-rolls from
     scratch — so consecutive strolls ping-ponged across the station and the body never appeared to be
     occupied with anything. That, not a shortage of behaviours, is what reads as aimless.
     An ATTENTION ANCHOR fixes it without adding a single beat: whenever the body chooses to dwell
     somewhere (the same moment `fond` accrues — arrive()'s FOND table), it remembers that tile for a
     while. While the anchor is live, a stroll stays in THAT NEIGHBOURHOOD; when it lapses the body is
     free again and relocates. The result is "explores a corner for a bit, then moves on" instead of
     teleport-tier target picking — one place at a time, which is what having a mind looks like.
     Deliberately SHORT (~25-45s) and never refreshed by wandering itself, so it can't become a leash:
     a body that stops choosing to dwell always drifts free. Determinism: U.irnd only. */
  const ATTN_R = 5;   // tiles: the radius of the neighbourhood a live anchor holds a stroll inside
  function noteAttn(now) {
    if (!self) return;
    const t = tileOf(self.px, self.py);
    self.attn = { x: t.x, y: t.y, until: now + U.irnd(25000, 45000) };
  }
  function wander(now) {
    const rects = geo.allRects;
    if (!rects.length) { self.idleUntil = now + 800; return; }
    const cur = tileOf(self.px, self.py);
    const avoid = beltUnion();   // desk footprint + belt tiles: an idle stroll should step AROUND the machinery
    const zone = zoneFor(self);   // P1: a stroll stays inside the body's own zone
    const attn = (self.attn && now < self.attn.until) ? self.attn : null;   // occupied with a neighbourhood? keep the stroll there
    for (let i = 0; i < 24; i++) {
      // While an anchor is live the first two-thirds of the tries sample its neighbourhood; the tail falls
      // back to the free station-wide pick so a walled-in / exhausted anchor can NEVER strand the stroll.
      // Out-of-bounds samples are impossible to act on — geo.walkable range-checks before anything else.
      let x, y;
      if (attn && i < 16) { x = attn.x + U.irnd(-ATTN_R, ATTN_R); y = attn.y + U.irnd(-ATTN_R, ATTN_R); }
      else { const r = rects[U.irnd(0, rects.length - 1)]; x = U.irnd(r.x1, r.x2); y = U.irnd(r.y1, r.y2); }
      if (!tileInZone(zone, x, y)) continue;                 // off-zone target — never stroll out of the body's area
      if (!geo.walkable(x, y, blocked)) continue;
      if (avoid.has(x + ',' + y)) continue;                  // don't stroll to a belt tile
      const avoidLive = movementBlockers(self, avoid);
      const blockedLive = movementBlockers(self, blocked);
      if (tileBlockedFor(blockedLive, x, y)) continue;
      let p = geo.path(cur.x, cur.y, x, y, avoidLive);       // prefer a belt/body-free route
      if (!p) p = geo.path(cur.x, cur.y, x, y, blockedLive); // fall back: a belt bridges the only way across
      if (p && p.length) { self.goal = null; startBodyPath(self, p); nextWaypoint(); return; }
    }
    self.idleUntil = now + 800;
  }

  /* desk footprint ∪ all belt tiles ∪ non-blocking prop footprints — the soft no-tread set.
     Non-blocking props (bays, inbox/outbox chutes, filters, dropped decor) stay WALKABLE — bodies
     dock on bay tiles, airlocks are doors — but a body with prop awareness steps AROUND the
     machinery when any other route exists. Rugs and airlocks are meant to be crossed; skip them. */
  const SOFT_CROSS = new Set(['rug', 'rug_small', 'rug_large', 'airlock']);
  function beltUnion() {
    const s = new Set(blocked);
    const belts = (geo && geo.belts) || [];
    for (const b of belts) s.add(b.x + ',' + b.y);
    const props = (geo && geo.props) || [];
    for (const p of props) {
      if (p.block !== false || SOFT_CROSS.has(p.t)) continue;   // blocking props are already hard-blocked in geo.walkable
      for (let dy = 0; dy < (p.h || 1); dy++) for (let dx = 0; dx < (p.w || 1); dx++) s.add((p.x + dx) + ',' + (p.y + dy));
    }
    return s;
  }

  /* ---------- IDLE ZONE (P1: cage every hero idle picker to the agent's own area) ----------
     A "zone" is the area a body may ROAM while idle, DERIVED on the fly from the room rects +
     props the world already holds (never persisted — shared/events.js/schema.js untouched). It is
     the room enclosing the body's assigned workstation/bay; a leash radius if it sits on open floor;
     null if it has no assignment (then it does not roam). The pure geometry lives in app/zones.js
     (window.Zones), unit-tested headlessly; this thin wrapper just resolves the anchor + room rects
     from `geo` for a given body. Guarded on `typeof Zones` (mirrors the PropAnchor/Conveyor guards)
     so a missing module degrades to "no zone object" rather than a hard error mid-tick.

     INVARIANT I2 (HERO PARITY) / A3 (SOLE OWNERSHIP): when one agent effectively owns the space
     (`soleOwner(body)` — no other bound bay/crew body), its zone WIDENS to the union of every room
     rect (the whole reachable floor = the exact geo.allRects set the pre-change pickers drew from),
     so EVERY previously-valid cross-room target stays in-zone and the 8 sentience passes are
     unchanged — even in a multi-room built-out solo station where the desk room is only ONE room.
     This is the real condition (sole-ownership widening), not "the desk room spans the station"
     (which only holds for a fresh single-room floor). Multi-room lane discipline (caging each body
     to its own room) is the intended NEW behavior ONLY once more than one agent shares the floor.

     anchorFor(body): the body's own workstation/bay foot tile — its STABLE home (never its transient
     px/py, so the zone doesn't drift as it walks). Hero falls back to the module `seat` (its synthetic
     desk) when it has no placed workstation prop; crew resolve purely via deskPropFor/bay (P2/P3). */
  /* The returned tile carries `assigned` for posting semantics, but every PLACED body's STABLE
     anchor may own the same bounded roam radius. A deskless body uses its immutable spawn home,
     so widening it cannot ratchet across the station as it walks. */
  function anchorFor(body) {
    if (!geo) return null;
    const aid = body && body.id;
    const dp = aid && deskPropFor(aid);
    if (dp) return { x: dp.x, y: dp.y, assigned: true };
    if (aid && geo.props) { const bay = homeBayOf(aid); if (bay) return { x: bay.x, y: bay.y, assigned: true }; }
    if (body === agent && seat) return { x: seat.tx, y: seat.ty, assigned: true };   // hero on the synthetic auto-desk
    // A2 leash fallback: a PLACED crew body with no workstation/bay (the common freshly-summoned worker
    // before the user assigns it a PC) anchors on its OWN foot tile, so zoneFor yields a bounded leash
    // around its spawn spot instead of null — keeping it alive (BR-4 'summoned agents move') without
    // letting it roam the whole floor. Unplaced/dormant bodies still return null (A2: no zone, no roam).
    if (body && body.crewBody && !body.unplaced) return body.home ? { x: body.home.x, y: body.home.y } : tileOf(body.px, body.py);
    return null;
  }
  /* soleOwner(body): does this body effectively own the WHOLE station (so its zone must widen to
     the whole floor per A3/I2)? True when no OTHER placed body shares the floor — i.e. every crew
     body is unplaced (dormant at spawn, occupying nothing). The lone hero in a built-out multi-room
     station is the realistic solo case: caging it to its desk room would strip previously-valid
     cross-room idle targets (the I2 regression). When ANY other body is placed, lane discipline
     kicks in and each body is caged to its own room. The hero is the only sole-owner candidate;
     a crew body is, by definition, never alone while the hero is on the floor. */
  function soleOwner(body) {
    if (body !== agent) return false;                 // only the hero can solely own the floor
    if (agent && agent.unplaced) return false;        // an unplaced hero owns nothing
    return crew.every(b => b && b.unplaced);          // no OTHER placed body shares the station
  }
  /* TRUE ROAM RADIUS (2026-08-08 idle-life pass). Every placed body gets one immutable
     desk/spawn-centered distance leash across the station floor. Room plates do not widen or clip
     it; walkability and the existing pathfinder decide which in-radius destinations are reachable. */
  function zoneFor(body) {
    if (typeof Zones === 'undefined' || !geo) return null;
    const a = anchorFor(body);
    return Zones.computeZone({
      rects: geo.allRects, props: geo.props, agentId: body && body.id, anchorTile: a,
      roamR: a ? Zones.ROAM_RADIUS : 0,
      solo: soleOwner(body),
    });
  }
  // membership shorthands — a null zone admits NOTHING (the body has no roam area → fall through to
  // an in-place beat). When Zones is absent the wrapper returns null; treat that as "uncaged" so a
  // module load failure can never freeze the agent — true(in-zone) for every tile.
  function tileInZone(zone, tx, ty) { return (typeof Zones === 'undefined') ? true : Zones.inZone(zone, tx, ty); }

  /* ---------- SIGHTLINE: A WALL IS A WALL (2026-08-17, Andrew: "they talk to each other through walls")
     Every cross-body beat — the glance, the huddle, the border meeting — resolved "can these two see
     each other?" as PROXIMITY plus ZONE MEMBERSHIP, and a zone (zones.js) is a 14-tile Chebyshev radius
     around a desk intersected with the station's floor rects. A radius does not know about plaster: two
     bodies three tiles apart in DIFFERENT ROOMS both sit inside each other's radius and over floor, so
     they read as in sight with a wall between them. The D3 border meeting then made it structural rather
     than accidental — it walks both bodies to their own side of a shared room edge and has them converse
     across it, which on any real floor is across the wall.

     losClear is the honest test and it is the same shape worldmodel's own path-smoother uses: walk the
     tile line between the two feet; every touched tile must be REAL FLOOR (zoneGrid is null on a wall or
     on void) and every hop must satisfy geo.canStep, so a room boundary without a door — and a room
     sealed by an airlock — blocks sight exactly as it already blocks walking.

     PROPS ARE DELIBERATELY NOT OCCLUDERS. `walkable` would also fail on a couch, and a couch between two
     agents does not stop a conversation. This asks one question only: is there a wall in the way.

     Fail-open on a missing module shape, exactly like tileInZone above — a geometry gap must never be
     able to freeze the social engine into permanent silence. */
  /* LOS-PURE-GEOMETRY-BEGIN — losWalk is PURE (Math.* + its own params; both the floor test and the
     seam test are INJECTED), so test/sightline.test.js extracts THIS marked block from the source and
     executes it headlessly — the shipped walk is what's under test, not a copy. Same discipline as the
     D3-PURE-GEOMETRY block below. Keep it self-contained. */
  function losWalk(ax, ay, bx, by, floorFn, stepFn) {
    if (!floorFn(ax, ay) || !floorFn(bx, by)) return false;
    let x = ax, y = ay;
    // Each iteration steps the DOMINANT remaining axis by one tile, so the walk hugs the straight line
    // (a supercover staircase — no tile the line crosses is jumped over) and |dx|+|dy| falls by exactly
    // one every pass, which is what makes the loop provably terminate.
    for (let guard = Math.abs(bx - ax) + Math.abs(by - ay); guard > 0; guard--) {
      const dx = bx - x, dy = by - y;
      let nx = x, ny = y;
      if (Math.abs(dx) >= Math.abs(dy)) nx = x + Math.sign(dx); else ny = y + Math.sign(dy);
      if (!floorFn(nx, ny) || !stepFn(x, y, nx, ny)) return false;
      x = nx; y = ny;
    }
    return x === bx && y === by;
  }
  /* LOS-PURE-GEOMETRY-END */
  function losClear(ax, ay, bx, by) {
    // COLS/ROWS are in the guard on purpose: the bounds test below reads them, and `x < undefined` is
    // FALSE — a geo without them would make every tile "not floor" and silence the whole social engine.
    // The fail-open promise is only kept if the guard covers everything the test touches.
    if (!geo || !geo.zoneGrid || !geo.COLS || !geo.ROWS || typeof geo.idx !== 'function' || typeof geo.canStep !== 'function') return true;
    // BOUNDS FIRST, always: geo.idx is a flat row-major index with no range check, so idx(-1, y) and
    // idx(COLS, y) ALIAS onto the neighbouring ROW — an off-grid coordinate would read a real zone id
    // and report void as floor. Bodies are always on the grid so this can't bite in play, but a probe
    // that scans past the station's edge is exactly how a silent aliasing bug gets shipped.
    const floor = (x, y) => (x >= 0 && y >= 0 && x < geo.COLS && y < geo.ROWS && geo.zoneGrid[geo.idx(x, y)] != null);
    return losWalk(ax, ay, bx, by, floor, geo.canStep);
  }
  // the same test between two BODIES, on their logical foot tiles (a seated body still carries px/py there)
  function bodiesInSight(a, b) {
    if (!a || !b) return false;
    const ta = tileOf(a.px, a.py), tb = tileOf(b.px, b.py);
    return losClear(ta.x, ta.y, tb.x, tb.y);
  }

  function movementBlockers(body, base) {
    const s = new Set(base || []);
    const mark = (b) => {
      if (!b || b === body || b.unplaced) return;
      const t = tileOf(b.px, b.py);
      s.add(t.x + ',' + t.y);
      if (b.target) {
        const tt = tileOf(b.target.x, b.target.y);
        s.add(tt.x + ',' + tt.y);
      }
    };
    mark(agent);
    for (const b of crew) mark(b);
    return s;
  }
  function tileBlockedFor(blockers, tx, ty) {
    return blockers && blockers.has(tx + ',' + ty);
  }

  // Local right-of-way: notice an occupied leg BEFORE separation has to push.
  // A passing agreement belongs to these bodies, targets and geometry only. It
  // never replaces their work/social goals or survives a refit or a new command.
  const trafficPlans = new WeakMap(), trafficRetry = new WeakMap();
  // who each body is holding behind this frame; a stale entry (its body stopped stepping) is ignored
  const followOf = new WeakMap();
  function followLeadsTo(from, target, now) {
    for (let cur = from, hops = 0; cur && hops < 32; hops++) {
      const f = followOf.get(cur);
      if (!f || now - f.at > 100) return false;
      if (f.leader === target) return true;
      cur = f.leader;
    }
    return false;
  }
  function trafficDistance(p, a, b) {
    const dx=b.x-a.x,dy=b.y-a.y,n=dx*dx+dy*dy;
    const t=n ? Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/n)) : 0;
    return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);
  }
  function trafficRoute(b, p, other) {
    const obstacles=new Set(blocked),ot=tileOf(other.px,other.py),start=tileOf(b.px,b.py),end=tileOf(p.x,p.y);
    obstacles.add(ot.x+','+ot.y);
    const clear=(a,c)=>geo.clearFootSegment(a.x,a.y,c.x,c.y,obstacles);
    const origin={x:b.px,y:b.py};
    if(clear(origin,p))return [p];
    const path=geo.path(start.x,start.y,end.x,end.y,obstacles);
    if(!path)return null;
    const points=[footOf(start.x,start.y),...path.map(t=>footOf(t.x,t.y)),p];
    let prev=origin;
    for(const point of points){if(!clear(prev,point))return null;prev=point;}
    return points;
  }
  function trafficPocket(b, passer) {
    const origin={x:b.px,y:b.py},a={x:passer.px,y:passer.py},end=passer.target;
    if(!end)return null;
    const vx=end.x-a.x,vy=end.y-a.y,len=Math.hypot(vx,vy);
    if(len<1)return null;
    const ux=vx/len,uy=vy/len,R=PERSONAL_TILES*T+2,others=allBodies();
    let best=null,bestCost=Infinity;
    // Half-tile shoulders first; if the opening is single-file, search back
    // into the adjoining room. Stable ordering prevents the doorway dance.
    for(const back of [0,T,2*T,3*T,4*T,6*T,8*T])for(const side of [R,-R,2*T,-2*T,3*T,-3*T]){
      const p={x:origin.x+ux*back-uy*side,y:origin.y+uy*back+ux*side};
      const tile=tileOf(p.x,p.y);
      if(!geo.walkable(tile.x,tile.y,blocked)||trafficDistance(p,a,end)<R)continue;
      if(Math.hypot(p.x-origin.x,p.y-origin.y)>=bestCost)continue;
      if(others.some(o=>o!==b&&!o.unplaced&&Math.abs(o.px-p.x)<R&&Math.abs(o.py-p.y)<R&&Math.hypot(o.px-p.x,o.py-p.y)<R))continue;
      const route=trafficRoute(b,p,passer);if(!route)continue;
      let cost=0,prev=origin;for(const point of route){cost+=Math.hypot(point.x-prev.x,point.y-prev.y);prev=point;}
      if(cost<bestCost){bestCost=cost;best={points:route,origin};}
    }
    return best;
  }
  function clearTraffic(plan) {
    for(const b of [plan.yielder,plan.passer])if(trafficPlans.get(b)===plan)trafficPlans.delete(b);
    const b=plan.yielder;
    // A canceled detour can leave us off the old leg. Rejoin through real
    // waypoints, never resume a diagonal through the doorway return.
    if(plan.geo===geo&&b.target===plan.yieldTarget&&b.target&&
      !geo.clearFootSegment(b.px,b.py,b.target.x,b.target.y,blocked)){
      const from=tileOf(b.px,b.py),to=tileOf(b.target.x,b.target.y);
      const path=geo.path(from.x,from.y,to.x,to.y,blocked);
      if(path){const remaining=(b.pathPts||[]).slice(b.pathIdx);startBodyPath(b,[...path,...remaining]);crewNextWaypoint(b);}
      else {b.pathPts=null;b.target=null;b.state='idle';}
    }
  }
  function stepTraffic(b,dt,now) {
    if(!geo||!geo.clearFootSegment)return false;
    let plan=trafficPlans.get(b);
    if(plan&&(plan.geo!==geo||now>plan.until||plan.yielder.unplaced||plan.passer.unplaced||
      plan.yielder.target!==plan.yieldTarget||
      plan.yielder.sitting||plan.yielder.seated||plan.yielder.working!==plan.working)){
      clearTraffic(plan);plan=null;
    }
    // Match a slower walker instead of repeatedly shoving its back. This check
    // runs every frame; the more expensive refuge search below is throttled.
    // FOLLOW RINGS (2026-10-03, Andrew: three crew frozen in a hall "for minutes"): two walkers crossing
    // at an X each see the other "ahead and going my way", so each holds for the other forever — and
    // a holder is 'idle', which jam release never touches. Never wait on a body whose own wait chain
    // leads back to us; the body that closes the ring walks on and the ring is gone next frame.
    let walkers;
    if(!plan&&b.target){
      const dx=b.target.x-b.px,dy=b.target.y-b.py,d=Math.hypot(dx,dy),R=PERSONAL_TILES*T;
      if(d>1)for(const other of (walkers=allBodies())){
        if(other===b||other.unplaced||!other.target)continue;
        if(Math.abs(other.px-b.px)>2*R+3||Math.abs(other.py-b.py)>2*R+3)continue;
        const ox=other.px-b.px,oy=other.py-b.py,ahead=(ox*dx+oy*dy)/d;
        if(ahead>0&&ahead<R+3&&Math.abs(ox*dy-oy*dx)/d<R&&
          (other.target.x-other.px)*dx+(other.target.y-other.py)*dy>0&&
          geo.clearFootSegment(b.px,b.py,other.px,other.py,blocked)&&!followLeadsTo(other,b,now)){
          followOf.set(b,{leader:other,at:now});
          b.state='idle';b.spd=0;return true;
        }
      }
    }
    followOf.delete(b);
    if(!plan&&b.target&&now>=(trafficRetry.get(b)||0)){
      trafficRetry.set(b,now+250);
      const dx=b.target.x-b.px,dy=b.target.y-b.py,d=Math.hypot(dx,dy),R=PERSONAL_TILES*T;
      if(d>1)for(const other of walkers || allBodies()){
        if(other===b||other.unplaced||Math.abs(other.px-b.px)>3*T+R+1||Math.abs(other.py-b.py)>3*T+R+1||trafficPlans.has(other))continue;
        const ox=other.px-b.px,oy=other.py-b.py,ahead=(ox*dx+oy*dy)/d;
        if(ahead<0||ahead>Math.min(d+R,3*T)||Math.abs(ox*dy-oy*dx)/d>R+1)continue;
        if(!geo.clearFootSegment(b.px,b.py,other.px,other.py,blocked))continue;
        // Seats are immovable. Route the walker around the occupied tile,
        // retaining the remainder of its path and the sitter's exact anchor.
        if(other.sitting||other.seated){
          const points=trafficRoute(b,b.target,other);
          if(points&&points.length>1){
            plan={points,origin:{x:b.px,y:b.py},yielder:b,passer:other,geo,yieldTarget:b.target,
              passTarget:null,working:b.working,phase:'back',idx:0,until:now+10000};
            trafficPlans.set(b,plan);break;
          }
          continue;
        }
        // A companion already walking away is followed, not asked to step aside.
        if(other.target&&(other.target.x-other.px)*dx+(other.target.y-other.py)*dy>0)continue;
        const options=other.working ? [[b,other]] : b.working ? [[other,b]] : [[other,b],[b,other]];
        for(const [yielder,passer] of options){
          if(!passer.target||yielder.goal==='awaiting')continue;
          const pocket=trafficPocket(yielder,passer);if(!pocket)continue;
          plan={...pocket,yielder,passer,geo,yieldTarget:yielder.target,passTarget:passer.target,
            working:yielder.working,phase:'out',idx:0,until:now+10000};
          trafficPlans.set(yielder,plan);trafficPlans.set(passer,plan);
          if(typeof CrewLife !== 'undefined' && !yielder.social && deckLife.freeForLife(yielder,now))
            deckLife.playCue(yielder,'look',now,1030,dirToward(yielder.px,yielder.py,passer.px,passer.py));
          break;
        }
        if(plan)break;
      }
    }
    if(!plan)return false;
    if(b===plan.passer){
      if(plan.phase!=='out')return false;
      b.state='idle';b.spd=0;return true;
    }
    if(plan.phase==='hold'){
      const vx=plan.passTarget.x-plan.origin.x,vy=plan.passTarget.y-plan.origin.y,d=Math.hypot(vx,vy)||1;
      // Past the origin is not enough: a passer whose next waypoint lies beside the pocket cannot reach it
      // while the yielder steps back out (personal space holds them apart and both stall until jam recovery
      // drops both routes). Hold the pocket until the passer has ARRIVED or is clear of it by two radii.
      const clearOfPocket=Math.hypot(plan.passer.px-b.px,plan.passer.py-b.py)>2*PERSONAL_TILES*T;
      const passed=!plan.passer.target||clearOfPocket&&(plan.passer.target!==plan.passTarget||((plan.passer.px-plan.origin.x)*vx+(plan.passer.py-plan.origin.y)*vy)/d>PERSONAL_TILES*T);
      if(!passed){b.state='idle';b.spd=0;b.dir=dirToward(b.px,b.py,plan.passer.px,plan.passer.py);return true;}
      // Resume from the shoulder directly where safe; otherwise retrace the
      // validated refuge route before continuing the original waypoint.
      if(!b.target||geo.clearFootSegment(b.px,b.py,b.target.x,b.target.y,blocked)){clearTraffic(plan);return false;}
      plan.points=[...plan.points.slice(0,-1).reverse(),plan.origin];plan.idx=0;plan.phase='back';
    }
    const p=plan.points[plan.idx],dx=p.x-b.px,dy=p.y-b.py,d=Math.hypot(dx,dy);
    if(d<.3){
      plan.idx++;
      if(plan.idx>=plan.points.length){if(plan.phase==='back')clearTraffic(plan);else plan.phase='hold';}
      b.state='idle';return true;
    }
    const step=stepGait(b,dx,dy,d,28,plan.idx===plan.points.length-1,dt,true);
    const nx=b.px+dx/d*step,ny=b.py+dy/d*step;
    if(!geo.clearFootSegment(b.px,b.py,nx,ny,blocked)){clearTraffic(plan);return true;}
    b.px=nx;b.py=ny;b.state='walk';return true;
  }

  /* ---------- BODIES ARE SOLID (2026-08-17, Andrew: "the agents walk through one another") ----------
     They did, and movementBlockers above is exactly why it LOOKED handled: setPathTo plans around the
     other bodies' tiles, but that is a ONE-SHOT SNAPSHOT taken the instant a path is plotted. Nothing
     re-reads it while the legs run, so two bodies crossing the same corridor — or one walking onto a
     tile another has since stopped on — simply interpenetrate, and at T=12 with a ~35px sprite the two
     merge into a single smear.

     This is the SOFT separation backstop. Local right-of-way above handles anticipated encounters;
     overlap can still occur when a body materializes or several paths converge in the same frame.
     Once every body has moved, any pair closer than PERSONAL_TILES is pushed apart, each taking half.
     Separation alone cannot resolve a head-on encounter: its axial push would undo forward progress.

     What is exempt, and why:
       · a SEATED body (sitting/seated — desk chair, couch cushion, bed) is an ANCHOR. Its pose is bound
         to a prop's geometry and the cushion swap is draw-time only, so nudging it would slide the
         sprite off its own seat. It pushes; it is never pushed.
     A first cut also exempted any body on a 'social'/'gather' goal, reasoning that those beats own their
     own spacing. That was WRONG and the live probe caught it: a social beat owns the tiles it ENDS on,
     not the walk in, so two bodies converging on a huddle were exempt from separation for the entire
     approach — the exact moment they cross. The exemption is unnecessary anyway, because PERSONAL_TILES
     is UNDER one tile: every beat that stands two bodies on ADJACENT tiles (huddle, border, the
     gathering ring) is already untouched by construction. Only real overlap is ever resolved.

     Containment is a law here (test/crew-containment.test.js): a nudge that would put a body's feet on
     a tile it may not stand on is dropped, never clamped, so separation can push nobody into a wall. */
  const PERSONAL_TILES = 0.8;      // min centre-to-centre spacing, in tiles. < 1 so adjacent-tile beats never fight it.
  const SEP_JAM_MS = 2500;         // continuously shoved while walking for this long → give up on the leg and re-decide
  const SEP_PASSES = 4;            // relaxation sweeps per frame — a pile of three needs more than one pass to settle
  const STALL_MS = 12000;          // a body with somewhere to go that has not moved STALL_PX in this long is stuck → re-plan
  const STALL_PX = 3;
  function nudgeBody(b, dx, dy) {
    const nx = b.px + dx, ny = b.py + dy;
    const t = tileOf(nx, ny);
    if (!geo.walkable(t.x, t.y, blocked)) return false;   // would leave the floor / enter a blocking prop — drop the push
    if (geo.clearFootSegment && !geo.clearFootSegment(b.px, b.py, nx, ny, blocked)) return false;
    // A sideways shove must not turn the rest of an already-planned leg into
    // a shortcut through the jamb on the following frame.
    const traffic=trafficPlans.get(b),target=traffic&&traffic.yielder===b&&traffic.phase!=='hold' ? traffic.points[traffic.idx] : b.target;
    if (target && geo.clearFootSegment && !geo.clearFootSegment(nx, ny, target.x, target.y, blocked)) return false;
    b.px = nx; b.py = ny;
    return true;
  }
  /* SLIDE, don't stick. A push straight away from the partner can be refused by containment when the
     body is standing against a wall or a desk — and a refused push leaves the overlap unresolved
     forever, which is the bug wearing a hat. So fall back to the two single-axis components: a body
     pinned against a wall can still move ALONG it. One axis only, never both in sequence, or the body
     would travel further than the overlap it is resolving. */
  function pushApart(b, dx, dy) {
    if (nudgeBody(b, dx, dy)) return true;
    if (dx && nudgeBody(b, dx, 0)) return true;
    if (dy && nudgeBody(b, 0, dy)) return true;
    return false;
  }
  function separateBodies(now) {
    if (!geo || typeof geo.walkable !== 'function') return;
    const list = [];
    if (agent && !agent.unplaced) list.push(agent);
    for (const b of crew) if (b && !b.unplaced) list.push(b);
    releaseStalled(list, now);   // every body, even a lone one — see STALL WATCHDOG below
    if (list.length < 2) return;
    const R = PERSONAL_TILES * T, R2 = R * R;
    const anchored = b => !!(b.sitting || b.seated);   // seated only — see the note above: a walk-in is exactly when they cross
    const shoved = new Set();
    /* RELAX, don't single-shot. Resolving pair by pair is only exact for ONE pair: in a pile of three
       (which a huddle walk-in routinely makes) fixing B–C re-breaks A–B, so a single sweep leaves the
       cluster short of the law. A handful of sweeps settles it inside the same frame; the early-out
       means the overwhelmingly common case — nobody overlapping at all — still costs exactly one
       O(N²) scan over a handful of bodies. */
    for (let pass = 0; pass < SEP_PASSES; pass++) {
      let touched = false;
      for (let i = 0; i < list.length; i++) {
        const a = list[i];
        for (let j = i + 1; j < list.length; j++) {
          const b = list[j];
          let dx = b.px - a.px;
          if (dx >= R || dx <= -R) continue;
          let dy = b.py - a.py, d2 = dx * dx + dy * dy;
          if (d2 >= R2) continue;
          const pa = anchored(a), pb = anchored(b);
          if (pa && pb) continue;
          if (d2 < 1e-6) { dx = ((i + j) & 1) ? 0 : 1; dy = ((i + j) & 1) ? 1 : 0; d2 = 1; }   // exactly coincident: a STABLE per-pair axis, never RNG (determinism, I3)
          const d = Math.sqrt(d2), ux = dx / d, uy = dy / d, push = (R - d) / 2;
          // an anchored partner hands its whole half to the body that can actually move
          const sa = pb ? 2 : (pa ? 0 : 1), sb = pa ? 2 : (pb ? 0 : 1);
          const movedA = !!sa && pushApart(a, -ux * push * sa, -uy * push * sa);
          const movedB = !!sb && pushApart(b, ux * push * sb, uy * push * sb);
          // ...and so does a partner whose OWN push containment refused. Without this the pair keeps its
          // overlap indefinitely whenever one of them is standing against a wall — the live soak found a
          // pair holding 9.15px against a 9.6px law for exactly this reason.
          if (movedA && !movedB && sa === 1) pushApart(a, -ux * push, -uy * push);
          if (movedB && !movedA && sb === 1) pushApart(b, ux * push, uy * push);
          if (movedA) { shoved.add(a); touched = true; }
          if (movedB) { shoved.add(b); touched = true; }
        }
      }
      if (!touched) break;   // nothing overlapped this sweep — the floor is already legal
    }
    /* JAM RELEASE. A walker whose destination another body has since parked on would otherwise push in
       and be pushed back forever (arrive() never fires, the legs cycle in place). Continuous shoving
       across SEP_JAM_MS means the leg is not going to complete: drop the path so the next tick re-decides
       — the same self-heal shape the stuck-walker guards in tick/crewEngineStep already use. A body that
       merely squeezed past clears its stamp the first frame it isn't touched, so this only ever fires on
       a genuine standoff. */
    for (const b of list) {
      if (!shoved.has(b)) { b.sepSince = 0; continue; }
      if (b.state !== 'walk') { b.sepSince = 0; continue; }
      /* NOT a body mid-encounter. seizeFromIdle clears `goal` but deliberately does NOT clear `b.social`
         (nothing else needs it to), and encounterBroken tests exactly `social == null` — so releasing a
         social/gather walker here would leave the beat undetectably half-dead, holding the single station
         slot until its hard timeout. It also does not need releasing: stepSocial/stepGather re-path every
         tick and both beats already carry their own hard timeout, so a jam there is bounded anyway. */
      if (b.goal === 'social' || b.goal === 'gather') { b.sepSince = 0; continue; }
      if (!b.sepSince) { b.sepSince = now; continue; }
      if (now - b.sepSince < SEP_JAM_MS) continue;
      b.sepSince = 0;
      seizeFromIdle(b);                                     // drop the in-flight idle goal + any seat claim it had reserved
      b.pathPts = null; b.target = null; b.state = 'idle'; b.idleUntil = now + U.irnd(300, 900);
    }
  }

  /* STALL WATCHDOG (2026-10-03, Andrew: three crew stood in a hall for 30+ minutes). The backstop for
     every hold above and any we have not found yet: a body that WANTS to go somewhere (has a target) but
     has not covered STALL_PX in STALL_MS is not waiting, it is stuck. Every deliberate hold is shorter —
     belt-yield and stroll pauses < 2s, a traffic agreement expires at 10s — and seated, social, gather and
     approval-waiting bodies own their own timers. Drop the leg and re-plan: work re-paths to its seat
     (tick / stepCrewToSeat re-plot a null target, around the bodies standing there now), idle re-decides. */
  function releaseStalled(list, now) {
    for (const b of list) {
      if (!b.target || b.sitting || b.seated || b.goal === 'social' || b.goal === 'gather' || b.goal === 'awaiting') { b.stallAt = 0; continue; }
      if (!b.stallAt || Math.hypot(b.px - b.stallX, b.py - b.stallY) > STALL_PX) { b.stallAt = now; b.stallX = b.px; b.stallY = b.py; continue; }
      if (now - b.stallAt < STALL_MS) continue;
      b.stallAt = 0;
      const plan = trafficPlans.get(b); if (plan) clearTraffic(plan);
      followOf.delete(b);
      if (!(b.working || b.goal === 'work' || b.goal === 'summon' || b.goal === 'fetch')) seizeFromIdle(b);
      b.pathPts = null; b.target = null; b.state = 'idle'; b.idleUntil = now + U.irnd(300, 900);
    }
  }

  /* ---------- crew movement helper ----------
     A crew body walks to its assigned chair when working (stepCrewToSeat below). When NOT working it now runs the
     HERO's full sentience engine per-body (crewEngineStep, Tier B2) instead of the old light crewWander stepper —
     so an idle crew body has needs/temperament/want-engine/quirks, caged to its own zone, not just a random stroll.
     crewNextWaypoint is the path-stepper the working-path (stepCrewToSeat) still uses. */
  function crewNextWaypoint(b) {
    if (!b.pathPts || b.pathIdx >= b.pathPts.length) { b.target = null; return; }
    const wp = b.pathPts[b.pathIdx++];
    b.target = footOf(wp.x, wp.y);
  }
  /* a working crew body walks to the chair in front of its assigned desk and sits facing it — the hero's exact
     desk pose, generalised to crew: foot on the front tile, dir north, sitting (the chair sprite y-sorts behind
     so it reads as sitting IN the chair). Returns once seated; until then it advances along a path to the seat. */
  function stepCrewToSeat(b, s, dt, now, speed = 28) {
    if (stepTraffic(b, dt, now)) return;
    const foot = seatFoot(s);
    if (Math.hypot(foot.x - b.px, foot.y - b.py) < 1.1) {   // arrived → sit at the desk
      b.px = foot.x; b.py = foot.y; b.pathPts = null; b.target = null; b.state = 'idle'; b.sitting = true; b.dir = s.face || 'north'; b.workRetryAt = 0;
      return;
    }
    if (!b.target) {   // plot a fresh path to the chair tile
      if (now < (b.workRetryAt || 0)) return;
      const cur = tileOf(b.px, b.py);
      const blockers = movementBlockers(b, blocked);
      if (tileBlockedFor(blockers, s.tx, s.ty)) { b.state = 'idle'; b.sitting = false; return; }
      // prop awareness: prefer the machinery-avoiding route to the chair; fall back when it's the only way
      const p = geo.path(cur.x, cur.y, s.tx, s.ty, movementBlockers(b, beltUnion()))
        || geo.path(cur.x, cur.y, s.tx, s.ty, blockers);
      if (p && p.length) { startBodyPath(b, p); crewNextWaypoint(b); }
      else if (!p) { b.pathPts = null; b.target = null; b.sitting = false; b.state = 'idle'; b.workRetryAt = now + 750; return; }
      else { b.target = foot; }   // same tile: walk the remaining fraction to the centred seat
    }
    if (b.target) {
      let dx = b.target.x - b.px, dy = b.target.y - b.py, d = Math.hypot(dx, dy);
      let more = !!(b.pathPts && b.pathIdx < b.pathPts.length);
      // Consume reached corners in this frame, then spend its movement step on the next leg.
      while (more && (d < 1e-6 || (d < CORNER_LOOK && canRoundCorner(b)))) {
        crewNextWaypoint(b);
        dx = b.target.x - b.px; dy = b.target.y - b.py; d = Math.hypot(dx, dy);
        more = !!(b.pathPts && b.pathIdx < b.pathPts.length);
      }
      // CORNER LOOKAHEAD: hand over to the next waypoint EARLY, and — critically — do NOT snap onto it.
      // The old code teleported px/py exactly onto every waypoint, which is what made the body pivot on the
      // spot at each tile. Keep that lookahead only when the new leg is clear;
      // tight doorways must reach the waypoint before turning.
      if (more ? (d < 1e-6 || (d < CORNER_LOOK && canRoundCorner(b))) : d < 1.1) {
        if (more) crewNextWaypoint(b);
        else { b.px = b.target.x; b.py = b.target.y; b.target = null; }
      } else {
        const sp = stepGait(b, dx, dy, d, speed, !more, dt);
        gaitMove(b, dx, dy, d, sp); b.state = 'walk'; b.sitting = false;
      }
    }
  }
  /* ---------- per-body sentience engine (Tier B2) ----------
     The HERO's idle/dwell ladder (tick ~1644-1687), generalised to the CURRENT body (`self`). The caller in
     stepCrew sets self=b, calls this, then UNCONDITIONALLY restores self=agent — so every read/write here lands on
     the crew body, and the hero's own run (self===agent) is byte-identical to before (J1). What is DELIBERATELY left
     out vs the hero tick (hero-identity, not idle life): the summon-seize block (crew route through b.working in
     stepCrew, J4), FIRST LIGHT / stepFirstWake (hero-only G2), maybeGlance + the belt-yield shouldYieldToCargo()
     hold (Commander/camera-coupled; shouldYieldToCargo reads agent.target — hero-only). decideIdle's grief/novelty
     reflexes are already self===agent-gated, so a crew body here only consumes its OWN want-engine + quirks. Every
     target picker it can reach is caged to zoneFor(self)=zoneFor(b) (Tier A), so no body leaves its zone (J3). */
  function crewEngineStep(dt, now) {
    if (stepTraffic(self, dt, now)) return;
    const SPEED = 28 * (self.pers ? self.pers.pace : 1);   // a calm background pace (a touch under the hero's 34), tilted by temperament
    // a just-finished task leaves the desk-sit pose (stepCrewToSeat set sitting=true). The engine only keeps sitting
    // for a leisure dwell (goal use/lounge) or a BED sleeper (planBedSleep, which claims a real mattress);
    // any other goal → stand, or the !sitting decideIdle gate freezes it. Omitting 'sleep' here stood every
    // bed sleeper back up on its first tick, which is the whole feature undone one line away from where it is built.
    if (self.sitting && self.goal !== 'use' && self.goal !== 'lounge' && !(self.goal === 'sleep' && self.seatKey)) { self.sitting = false; self.state = 'idle'; self.idleUntil = Math.max(self.idleUntil || 0, now + U.irnd(200, 800)); }
    // self-heal a stuck walker (mirrors the hero tick): walk pose with nowhere to go → drop to idle so this tick re-decides
    if (self.state === 'walk' && !self.target && (!self.pathPts || self.pathIdx >= self.pathPts.length)) { self.state = 'idle'; self.idleUntil = 0; }
    // TIER D · D1 ATTENTIVE AUDIENCE: if the Commander has COMMS focus on THIS crew body and it's idle, hold its
    // attention on you (faces south; rare throttled cursor-follow beat) every tick — crew have no maybeGlance, so the hold drives
    // facing directly. Self-gates OFF while working/walking/mid-goal (b.working is set ABOVE in stepCrew, so a live
    // run never reaches here), so the work-seize always wins (G2). A held body skips the rest of the idle engine.
    if (chatStareHold(now)) return;
    // TIER D · D3: this crew body is in a live social encounter → the guard (hard timeout + partner-broken, G4/K3)
    // then stepSocial ((re)path or hold). Runs BELOW the b.working seize (stepCrew skips this whole fn while working),
    // so a summon always wins (G2). stepSocial (re)establishes self.target; the walk block below then advances it.
    if (self.goal === 'social') { if (!stepSocialGuard(now)) stepSocial(now); }   // may (re)set self.target (walk) or clear goal (ended)
    // TIER E: this crew body is in THE GATHERING. Same position in the order as the social stepper and
    // for the same reason — it sits BELOW the b.working seize (stepCrew skips this fn entirely while
    // working), so work arriving always scatters the assembly rather than being made to wait for it.
    if (self.goal === 'gather') { if (!gathering || !self.gather) { releaseFromGathering(self, now, false); } else stepGather(now); }
    // TIER D · D4: this crew body's cursor-mimic (head-only) / THE CHASE (walk-pursue-stare) steppers. Below the
    // b.working seize (stepCrew skips this whole fn while working), so a summon always wins (G2). stepChase may
    // (re)set self.target (a pursuit leg); the walk block below then advances it.
    if (self.goal === 'mimic') stepMimic(now);
    if (self.goal === 'chase') stepChase(now);
    // W4: someone walking past a standing body gets a look and a raised hand. Consulted every tick
    // (its own scan gap + long cooldown do the throttling) because the passer is only in range for a
    // second or two — waiting for this body's next idle re-decide would miss it. Gaze + emote only.
    maybeAcknowledge(now);
    if (self.target) {
      if (now < (self.pauseUntil || 0)) {
        self.state = 'idle';                                // a deliberate hold mid-walk (maybeStrollBeat's considered pause / double-take)
        if (self.pauseLook === 'back') self.dir = self.pauseDir;
      } else {
        let dx = self.target.x - self.px, dy = self.target.y - self.py, d = Math.hypot(dx, dy);
        let more = !!(self.pathPts && self.pathIdx < self.pathPts.length);
        // Consume reached corners in this frame, then spend its movement step on the next leg.
        while (more && (d < 1e-6 || (d < CORNER_LOOK && canRoundCorner(self)))) {
          nextWaypoint();
          dx = self.target.x - self.px; dy = self.target.y - self.py; d = Math.hypot(dx, dy);
          more = !!(self.pathPts && self.pathIdx < self.pathPts.length);
          if (now < (self.pauseUntil || 0)) break;
        }
        if (now < (self.pauseUntil || 0)) { self.state = 'idle'; }
        else if (more ? (d < 1e-6 || (d < CORNER_LOOK && canRoundCorner(self))) : d < 1.1) {   // early hand-over, no snap — see stepCrewToSeat's note
          if (more) nextWaypoint();
          else { self.px = self.target.x; self.py = self.target.y; arrive(now); }
        } else {
          const s = stepGait(self, dx, dy, d, SPEED, !more, dt);
          gaitMove(self, dx, dy, d, s); self.state = 'walk';
        }
      }
    } else if (self.goal === 'social') {
      // TIER D · D3: in a social encounter with no active target = the HOLD phase (or a between-steps beat). stepSocial
      // above already set the facing/until; this branch just STOPS the ladder from falling through to decideIdle, which
      // would clear stilling + pick a wandering beat and stomp the encounter. The guard/stepSocial own the lifecycle.
      self.state = 'idle';
    } else if (self.goal === 'gather') {
      // TIER E: standing in the assembly with no active target. Same job as the social branch above — stop the
      // ladder reaching decideIdle, which would pick a wander and pull this body out of the formation.
      self.state = 'idle';
    } else if (self.goal === 'mimic' || self.goal === 'chase') {
      // TIER D · D4: mimic (head-only) / chase (stare or between-repaths) with no active target. stepMimic/stepChase
      // above own the facing + lifecycle; this branch just STOPS the fall-through to decideIdle (which would stomp it).
      self.state = 'idle';
    } else if (self.goal === 'use') {
      if (self._acting?.next && now >= self._acting.end) deckLife.advanceBreak(self,now);
      if (now >= self.useUntil) { releaseSeat(); self.goal = null; self.usingProp = null; self.useBeat = null; self.sitting = false; self.state = 'idle'; self.glance = null; self.trackUntil = 0; self.glanceCd = now + U.irnd(5000, 9000); self.idleUntil = now + U.irnd(2500, 4500); }
    } else if (self.goal === 'lounge') {
      if (now >= self.useUntil) { releaseSeat(); self.goal = null; self.usingProp = null; self.watchProp = null; self.sitting = false; self.state = 'idle'; self.glance = null; self.trackUntil = 0; self.glanceCd = now + U.irnd(5000, 9000); self.idleUntil = now + U.irnd(2500, 4500); }
    } else if (self.goal === 'rounds') {
      if (now >= self.studyUntil) roundsNext(now);
    } else if (self.goal === 'sleep') {
      // releaseSeat FIRST: a bed sleeper holds a mattress claim now (planBedSleep), and waking without
      // dropping it would leak the bed forever — the same leak B2 had to fix for couch cushions.
      if (now >= self.studyUntil) { releaseSeat(); self.goal = null; self.usingProp = null; self.sitting = false; self.glanceCd = 0; self.state = 'idle'; self.idleUntil = now + U.irnd(600, 1800); }
    } else if (self.goal === 'inspect' || self.goal === 'watch' || self.goal === 'tend' || self.goal === 'gaze' || self.goal === 'quirk' || self.goal === 'stare' || self.goal === 'mourn' || self.goal === 'revisit') {
      if (now >= self.studyUntil) {
        const back = (self.goal === 'inspect' || self.goal === 'watch') ? self.useFace : null;
        self.goal = null; self.usingProp = null; self.studyKey = null; self.quirkKind = null; self.state = 'idle'; self.idleUntil = now + U.irnd(1400, 3000);
        if (back && U.chance(0.5)) setGlance(back, U.irnd(500, 900), now);
      }
    } else if (self.state !== 'walk' && !self.sitting && now >= self.idleUntil) {
      decideIdle(now);   // the want-engine (wander is its fallback) — caged to zoneFor(self)
    }
  }
  // CONTAINMENT BACKSTOP (agent-in-the-void escape, 2026-07-12): a standing body whose feet are not
  // on real floor is out of the world — whatever re-frame/re-foot path was missed, it must never be
  // RENDERED adrift. Prefer the nearest walkable tile (a prop dropped underfoot stays local); a body
  // truly in the void (no floor within the ring) re-homes to the spawn room like the hero's
  // ensureAgentValid. Seated/desk-sitting poses keep their logical foot on a walkable tile (the
  // cushion swap is draw-time only), so a standing-body check is the complete invariant.
  function containBody(b, now) {
    if (b.seated || b.sitting) return;
    const t = tileOf(b.px, b.py);
    if (geo.walkable(t.x, t.y, blocked)) return;
    if (b.target) return;   // mid-walk — a transit artefact of footOf/tileOf, not a stranded body (see TRANSIT READING above ensureAgentValid)
    seizeFromIdle(b);   // off the floor = every in-flight goal/claim is in a broken frame — drop them
    let f = null;
    for (let r = 1; r <= 6 && !f; r++) for (let dy = -r; dy <= r && !f; dy++) for (let dx = -r; dx <= r && !f; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      if (geo.walkable(t.x + dx, t.y + dy, blocked)) f = footOf(t.x + dx, t.y + dy);
    }
    if (!f) f = workerFoot();
    b.px = f.x; b.py = f.y; b.home = tileOf(f.x, f.y);
    b.pathPts = null; b.target = null; b.state = 'idle'; b.idleUntil = now + U.irnd(400, 1200);
  }
  function stepCrew(dt, now) {
    if (!geo || !crew.length) return;
    for (const b of crew) {
      if (b.unplaced) continue;
      if (operators) operators.sync(b,b.agentId);
      containBody(b, now);   // never step (or render) a body that is off the floor
      if (crewIsAwaiting(b)) { b.working = false; b.sitting = false; b.target = null; b.pathPts = null; b.goal = 'awaiting'; b.state = 'idle'; continue; }
      if (b._addressed && !b.working)continue;
      if (b.working) {
        if (stepOperator(b,b.agentId,dt,now)) continue;
        const dp = deskPropFor(b.agentId), s = dp && deskSeat(dp);
        if (s) stepCrewToSeat(b, s, dt, now, b.taskViaConveyor ? 48 : 28);
        else { b.pathPts = null; b.target = null; b.state = 'idle'; b.sitting = false; }
        continue;                                      // J4: the working seize sits ABOVE the engine — a task always wins
      }
      // PLACED + NON-WORKING → run the full sentience engine on THIS body, caged to its own zone.
      // DESK-STUCK FIX (Andrew escape 2026-07-07): this was gated on `b.summoned`, which starved every
      // PLAN-DERIVED (bay-bound) crew body of the idle engine — so a bay body froze wherever work was last
      // delivered: at its bay when idle ("hidden behind the bays"), and at its workstation seat after a run
      // ended ("walks to its desk and stands there eternally"). crewEngineStep already un-sticks the just-
      // finished desk-sit (its `sitting && goal!==use/lounge → stand + re-decide` line) and every target
      // picker is caged to zoneFor(b) — which anchorFor() resolves to the body's OWN bay tile — so a bay body
      // wanders a bounded area around its bay and is re-seized to it the instant work arrives (b.working above,
      // K3/J4). The `summoned` flag still governs floor-reload retention (it's an app-level, not floor-bound,
      // body), NOT whether a body is alive. Every crew body now has the inner life; none freezes at its post.
      // self=b for the duration, then UNCONDITIONALLY restore self=agent so the next body / the hero tick is clean (J1/J2).
      self = b;
      tickNeeds(dt);          // this body's own meters drain/refill by what IT is doing
      crewEngineStep(dt, now);
      self = agent;           // MANDATORY restore — a single synchronous tick, no re-entrancy once every body restores
    }
  }

  // the catalog `use` descriptor for a placed prop, or null if it isn't a leisure prop
  function propUse(p) {
    if (typeof PropSprites === 'undefined' || typeof PropAnchor === 'undefined') return null;
    const s = PropSprites.spec(p.t);
    return s && s.use ? s.use : null;
  }
  /* the side an agent walks up to, TURNED WITH THE PROP. A catalog `use.approach` was authored back
     when every prop faced south, so it names a side in the prop's OWN frame ("my front is south") —
     turn a lounge chair to face west and that side has to turn with it, or the body stands at the
     chair's flank staring at its armrest. 'auto' (try every side) has no frame to turn, and an
     unturned prop (r absent) resolves byte-identically to the pre-rotation behaviour. */
  function useApproach(use, p) {
    const want = (use && use.approach) || 'south';
    if (want === 'auto' || !p) return want;
    const face=p.r&&PropAnchor.turnSide?PropAnchor.turnSide(want,p.r):want;
    return p.m?(face==='west'?'east':face==='east'?'west':face):face;
  }
  // FLOOR DECAL? (catalog `flat` — rug / cable run / hazard pad). Deck paint with zero rise: it renders
  // in its own pass UNDER every body and prop, because a decal y-sorted with the bodies buries whoever
  // walks across its northern rows (a 4×3 rug sorts at its SOUTH edge, so an agent standing on its top
  // row sorted first and the rug painted straight over the agent — "agents can't walk on the rug").
  /* HUNG HIGH ON THE BACK WALL (2026-11-28, Andrew of the target cafe and lounge: "its the back walls ... that look so perfect"):
     a window is FLAT, so it takes no deck and the low counters and cabinets of the back row stand in front of it, and it is
     drawn this many tiles up the wall face, above their tops, as the windows in his target rooms hang. A sconce hangs beside a
     window at its middle, and its light comes from where it hangs. */
  const WALL_HUNG = { viewport: 1.75, wall_sconce: 2.15, gym_rack: 1.7, pegboard: 1.9, wall_schematic: 1.9, schedule_board: 1.66, briefing_screen: 0.79, wave_scope: 1.75, scoreboard: 1.9,
    // the wall pieces of the work rooms painted for him (round 15, 2026-11-30)
    // (one hung over a tall machine hangs above its top: drawn in the floor pass, anything standing in front covers it)
    waveform_panel: 2.4, surgical_light: 2.35, engine_display: 2.4, gauge_strip: 0.33, socket_board: 2.6,
    pinboard_drawings: 1.75, story_board: 1.6, beacon_strip: 0.6, situation_monitor: 1.34, traffic_monitor: 1.53, chart_screens: 1.6, exchange_board: 0.9, arch_whiteboard: 0.82, build_board: 1.24, plate_shelf: 1.9, /* the space rooms (round 20) */ coolant_valves: 1.95, observation_slit: 2.26, coolant_header: 2.07, manifest_terminal: 1.9, small_viewport: 2.5, cycle_panel: 1.87, nav_relay: 2.33, helm_viewport: 2.42, attitude_panel: 2.2 };
  function isFlatProp(t) {
    if (typeof PropSprites === 'undefined' || !PropSprites.spec) return false;
    const s = PropSprites.spec(t);
    return !!(s && (s.flat || s.recessed));
  }
  // the `use.kind` of a placed prop BY ID (what arrive() has to work with), or null
  function useKindOf(propId) {
    if (!propId || !geo || !geo.props) return null;
    const p = geo.props.find(q => q.id === propId); if (!p) return null;
    const u = propUse(p); return u ? u.kind : typeof CrewLife !== 'undefined' ? deckLife.useKind(p.t) : null;
  }
  // OWNERSHIP: a prop that gets ASSIGNED to an agent for a gamified capability (a PC/workstation, cabinet, dish,
  // notebook, connector, workbench, or a docking bay) is that agent's ALONE — only its assignee walks over to
  // use/inspect it. Leisure + decor (couch/tv/arcade/plant) stay shared. An UNASSIGNED capability prop belongs to
  // no one yet, so no agent is drawn to it either ("...or simply not assigned to them"). This keeps complex
  // multi-agent factory floors legible: agents never wander to another agent's (or an unclaimed) workstation.
  function isOwnableProp(t) { return !!(station && typeof station.capForProp === 'function' && station.capForProp(t)) || t === 'bay'; }
  function mayTouchProp(agentId, p) { return !p || !isOwnableProp(p.t) || p.agentId === agentId; }

  /* ---------- placed workstations = clones of the hero's desk+chair ----------
     A placed PC (any computer-capability prop) is a real workstation: it gets a chair attached in front and
     its ASSIGNED agent walks over and sits in it to work — the exact desk behaviour the hero has at its
     preinstalled desk, just bound to another agent. These three helpers + stepCrewToSeat (below) are the whole
     of that promise; rendering draws F_chair at deskSeat() so the chair lines up with where the body sits. */
  function isWorkstationProp(t) { return !!(station && typeof station.capForProp === 'function' && station.capForProp(t) === 'computer'); }
  // the placed workstation bound to this agent, or null (first match — one PC per agent is the rule)
  const crewDesks=new Map();let deskIndexFor=null;
  function deskPropFor(aid) {
    if(typeof CrewLife !== 'undefined' && geo?.props && aid) {
      if(deskIndexFor!==geo.props){
        deskIndexFor=geo.props;
        crewDesks.clear();
        for(const p of geo.props)if(p.agentId && isWorkstationProp(p.t) && !crewDesks.has(p.agentId))crewDesks.set(p.agentId,p);
      }
      return crewDesks.get(aid)||null;
    }
    if (!geo || !geo.props || !aid) return null;
    for (const p of geo.props) if (p.agentId === aid && isWorkstationProp(p.t)) return p;
    return null;
  }
  // Remastered desk views carry a real front. Legacy and unavailable views keep the
  // south-facing seat contract, even when a save retains a remaster-mode rotation.
  function deskSeat(prop) {
    if (typeof PropAnchor === 'undefined' || !geo || !prop) return null;
    const r = (prop.r | 0) & 3;
    if (PropAnchor.isDuty?.(prop)) return DeskSeats.dutySeat(prop);
    const turned = DeskSeats.turns(prop);
    const effective = !turned && r ? Object.assign({}, prop, { r: 0 }) : prop;
    const painted = turned && r ? DeskSeats.seat(prop, r, T) : null;
    if (painted) {
      // walk to the side tile beside the painted chair (its own row/column first), then sit ON that chair
      const want = painted.side === 'west' || painted.side === 'east' ? { ty: Math.floor(painted.cy + 0.5) } : { tx: Math.floor(painted.cx + 0.5) };
      const tiles = PropAnchor.sideTiles(prop, painted.side).sort((p, q) =>
        (want.ty != null ? Math.abs(p.ty - want.ty) - Math.abs(q.ty - want.ty) : Math.abs(p.tx - want.tx) - Math.abs(q.tx - want.tx)));
      const t = tiles.find(t => geo.walkable(t.tx, t.ty, blocked));
      if (t) return Object.assign({ tx: t.tx, ty: t.ty }, painted);
    }
    const a = PropAnchor.deriveAnchor(effective, geo, { approach: turned ? 'front' : 'south', sit: true, extra: blocked });
    if (!a) return null;
    if (painted) return Object.assign({ tx: a.tx, ty: a.ty }, painted);   // chair side walled off: still sit in it
    const s = { tx: a.tx, ty: a.ty, face: a.face, cx: seatCx(prop, a.tx) };
    if (turned && (a.face === 'east' || a.face === 'west')) {
      s.cx = a.tx;
      s.cy = seatCy(prop, a.ty);
    }
    return s;
  }
  // Fractional centres are render/foot anchors only; pathfinding keeps the actual
  // walkable tile. Never centre more than half a tile away from that safe anchor.
  function seatCx(prop, tx) {
    const c = prop.x + ((prop.w || 1) / 2) - 0.5;
    return Math.abs(c - tx) <= 0.5 ? c : tx;
  }
  function seatCy(prop, ty) {
    const c = prop.y + ((prop.h || 1) / 2) - 0.5;
    return Math.abs(c - ty) <= 0.5 ? c : ty;
  }
  function seatFoot(s) {
    return { x: ((s.cx == null ? s.tx : s.cx) + 0.5) * T,
      y: (s.cy == null ? s.ty : s.cy) * T + T - 1 };
  }

  /* ---------- capability-prop resolution (G0.1: which prop does a firing tool light?) ----------
     geo.props are in the bake's LOCAL frame; station.roomAt speaks WORLD tiles — geo.origin bridges them. */
  const roomOfLocalTile = (lx, ly) => (station && geo && geo.origin) ? station.roomAt(lx + geo.origin.tx, ly + geo.origin.ty) : null;
  // the acting agent's ROOM: its BAY's room first (the capability seam — the room whose props granted the
  // tool), else the room its body stands in (hero/summoned workers have no bay).
  function actingRoomId(aid) {
    if (!station || !geo) return null;
    if (aid && typeof station.agentRoomId === 'function') { const r = station.agentRoomId(aid); if (r) return r; }
    const b = bodyForAgent(aid) || agent;
    if (!b) return null;
    const t = tileOf(b.px, b.py);
    return roomOfLocalTile(t.x, t.y);
  }
  // the placed prop a capability pulse should land on: the agent's OWN assigned prop of that type first,
  // then any matching prop in the acting agent's room, then any matching prop on the floor (null = none
  // placed -> nothing pulses; a tool the floor didn't grant a body never invents one).
  function capPropFor(cap, aid) {
    if (!geo || !geo.props || !cap) return null;
    const match = p => (station && station.capForProp && station.capForProp(p.t) === cap) || p.t === cap;   // t===cap covers catalog types named for the capability itself (e.g. jukebox)
    const cands = geo.props.filter(match);
    if (!cands.length) return null;
    if (aid) { const own = cands.find(p => p.agentId === aid); if (own) return own; }
    const room = actingRoomId(aid);
    // TRUTH: the pulse must land in the ACTING agent's OWN room — a matching prop in some OTHER room did not grant
    // this tool, so lighting it is a lie (the audit's wrong-room surge). If we can resolve the acting room, require
    // the prop be in it; no in-room match → no pulse. cands[0] is only a legitimate fallback when NO room can be
    // resolved at all (a roomless single-agent floor, where the sole floor prop unambiguously granted the tool).
    if (room) { return cands.find(p => roomOfLocalTile(p.x, p.y) === room) || null; }
    return cands[0];
  }

  // A refit invalidates a furniture trip, or a perch whose prop moved/disappeared.
  // Compare WORLD coordinates so growing the station does not evict an unchanged sitter.
  function invalidateRefitLeisure(b, before, after) {
    const ids = [b.usingProp, b.watchProp, b.seatKey && b.seatKey.split(':')[0]].filter(Boolean);
    if (!ids.length) return;
    const changed = ids.some(id => {
      const p = before && before.props.find(p => p.id === id), q = after.props.find(p => p.id === id);
      return !p || !q || p.t !== q.t || p.w !== q.w || p.h !== q.h || (p.r || 0) !== (q.r || 0) || !!p.m !== !!q.m
        || p.x + before.origin.tx !== q.x + after.origin.tx || p.y + before.origin.ty !== q.y + after.origin.ty;
    });
    if (b.target || changed) { seizeFromIdle(b); b.sitting = false; b.state = 'idle'; }
  }

  /* free this agent's claimed seat (idempotent) and drop the on-couch render offset */
  function releaseSeat() {
    if (!self) return;
    if (self.seatKey) occupiedSeats.delete(self.seatKey);
    self.seatKey = null; self.seated = false; self.pendSeat = null; self.barJoinUntil = 0; self.seatLift = 0;
    self.lying = false;   // out of the seat is out of the BED: the covers pose dies with the claim
  }
  /* on arrival, snap the render position onto the claimed stool/chair/couch/bed anchor (logical pos stays
     put). The ELSE branch is load-bearing: it stops a body that left a stool for another destination from
     drawing itself back at the stool. A BODY ALREADY IN BED is the one exemption — pendSeat is consumed on
     the first arrival, so a second arrive() for the same goal (the engine can re-run it; the dev harness
     does) would otherwise stand a sleeper up out of a mattress it still holds the claim to. */
  function takeSeat() {
    if (self.seatKey && self.pendSeat) { self.seated = true; self.seatPx = self.pendSeat.px; self.seatPy = self.pendSeat.py; self.seatLift = self.pendSeat.lift || 0; self.pendSeat = null; }
    else if (!(self.lying && self.seatKey)) { self.seated = false; self.seatLift = 0; }
  }
  /* B2: drop ANY body's idle/leisure latch (couch cushion claim + the engine goal bookkeeping) when a task SEIZES
     it — the crew analogue of the hero summon-seize's releaseSeat()+goal-clear (tick ~1614). Without this, a crew
     body summoned mid-lounge keeps a stale goal='use'/'lounge' and leaks its occupiedSeats cushion claim forever
     (a permanently-blocked seat). Operates on an explicit body (NOT `self`) so setActivityFor/handoff can call it
     without disturbing the actor pointer. Idempotent. */
  function seizeFromIdle(b) {
    if (b) { b._acting = null; b.glance = null; }
    if (!b) return;
    if (b.seatKey) occupiedSeats.delete(b.seatKey);
    b.seatKey = null; b.seated = false; b.pendSeat = null; b.barJoinUntil = 0; b.seatLift = 0; b.lying = false;   // seized out of bed too
    b.goal = null; b.usingProp = null; b.watchProp = null; b.studyKey = null; b.quirkKind = null; b.stilling = false;
    b.useBeat = null; setTalking(b, false);   // a seized body is not mid-leisure and is not talking to anyone
    b.pauseUntil = 0; b.pauseLook = null; b.idleUntil = 0;
    if (chaseId === b.agentId) chaseId = null; b.chase = null; b.mimic = null;   // TIER D · D4: a summon seizes the body → drop any live chase/mimic + free the station chaser lock (G2)
  }

  /* ---------- SEAT LAW (2026-08-04; couch exception restored 2026-08-08) ----------
     A body may be drawn in the SIT pose in exactly two places: its own workstation chair (goal 'work',
     drawSeatChair puts a real chair under it) and a single-tile seat prop — STOOL / CHAIR — which planSeat
     renders the body ON TOP OF. Nothing else. The sit sprite is a chair pose; the old catalog let it fire
     on a beanbag and (worst) a BED, where the body read as parked bolt-upright on the mattress instead of
     lying in it. Those remain walk-to-and-STAND-at destinations. A claimed couch cushion is the narrow
     exception requested by the Commander: planCouchSit supplies a real render anchor and the sofa art
     occludes the legs, restoring the established sit-and-watch-TV behavior without reopening bed sitting. */

  /* v7 couch dwell: a couch is a blocking prop (you can't path onto it), so the agent walks to a tile
     ADJACENT to a free cushion and then renders on it. Cushions are the inner footprint columns (an arm is
     skipped at each end on a wide couch). Each cushion is reserved in occupiedSeats so a second agent
     takes a different one (or, when the couch is full, planProp moves on to another couch) — the claim
     is what keeps two bodies from crowding the same stretch of sofa.
     tvId != null → goal 'lounge' (watch + light the TV); else a plain couch dwell. */
  const LOUNGE_MAXT = 7;
  const SEAT_NB = [[0, 1], [0, -1], [1, 0], [-1, 0]];   // approach a cushion from any walkable neighbour
  /* How many px above the tile's floor line a body PERCHES on each single-tile seat — measured off the
     prop art, not guessed: the stool's pad underside sits at art-row y+4 (foot ring y+8..y+10), the
     chair's front lip at y+7. Lifting the sit sprite this much leaves the stem + base visible UNDER the
     body, which is the entire "on a stool" read. Couches stay 0 (the sofa back occludes instead). */
  /* Tuned DOWN from {stool:6, chair:3} after the all-skin parade: every set's sit master is authored
     feet-planted (squat-like, sit≈stand height), so a lift that lands the FEET on the pad crown reads
     as standing on the stool (Andrew, skeleton). At 4/2 the butt still reaches the pad while the
     drawSeatFront sliver swallows the planted feet/ankles — the legs read as dropping behind the seat. */
  const SEAT_LIFT = { stool: 4, chair: 2 };
  /* ---------- SIDE SEATS (2026-08-17) ----------
     The RECLINER pair is the first seat in the catalog drawn in PROFILE, and the couch's sit render —
     the whole prop sorted IN FRONT of the sitter, so a tall sofa back occludes the legs — hid it
     completely. A sofa is 5 tiles of low back behind a body; a recliner is 19px of chair over a 20px
     seated body, so all that reached the screen was the crown of the head above the backrest (Andrew:
     "the agents do not even sit in it ... they sit behind it").
     A profile seat inverts the sandwich instead: back + cushion UNDER the body, the near arm OVER its
     shins (PropSprites.drawSeatFront), which is what a person in a side-on armchair actually looks
     like. Two things follow from the art (propsprites F.recliner — cushion x+1..x+7, back x+8..x+13,
     near arm rows y+3..y+11) and nothing here is guessed:
       face — a chair points ONE way. The planner's guessed facing ('north' for a lone couch, or at
              whatever TV it paired with) would sit the body sideways in its own seat.
       dx   — px off tile centre toward the cushion, so the body's back rests against the crown
              instead of straddling it.
       lift — the SAME perch mechanism SEAT_LIFT gives a stool, and it is not optional here. A couch
              shows only a head, so nobody could see that a `lift` of 0 makes drawBody anchor a seated
              body by its STANDING foot pad; a profile seat shows the whole body, and every set whose
              sit master carries extra empty rows below the tucked legs (pikachu, xenomorph) then
              floated up onto the backrest. A non-zero lift is what switches drawBody to getTrackPad —
              the sit frame's OWN bottom padding — so all 36 skins land on the cushion. 2px, the
              chair's value, because the cushion sits barely above the near arm's crown. */
  const SIDE_SEAT = { recliner: { face: 'west', dx: -2, lift: 2 }, recliner_r: { face: 'east', dx: 2, lift: 2 } };
  const sideSeat = p => {
    if(p?.t==='booth' && ((p.r|0)&1)) {
      const face=PropAnchor.frontOf(p);
      return {face,dx:face==='west'?-2:2,lift:2};
    }
    const side=p&&SIDE_SEAT[p.t];
    if(!side)return null;
    return p.m ? {...side,face:side.face==='west'?'east':'west',dx:-side.dx} : side;
  };
  function planCouchSit(now, couch, tvId, faceDir, zone) {
    /* STALE-CLAIM RULE: drop whatever seat this body still holds BEFORE claiming a new one. Committing to a
       new destination means it is leaving the old seat regardless, and an inherited `pendSeat` is worse than
       a leaked key — takeSeat() would consume the PREVIOUS seat's cushion on THIS goal's arrival and draw the
       body on furniture it never walked to. Only the two real-seat planners set a pendSeat, so a stale one is
       rare enough to be invisible until it isn't. Safe to release before the plan can fail: every caller is the idle
       decision, which only runs when the body is free to move. */
    releaseSeat();
    const w = couch.w || 1, h = couch.h || 1;
    const vertical = !!((couch.r | 0) & 1), span = vertical ? h : w;
    const lo = span >= 3 ? 1 : 0, hi = span >= 3 ? span - 2 : span - 1;   // skip an arm tile each end when wide
    const slots = [];
    for (let i = lo; i <= hi; i++) if (!occupiedSeats.has(couch.id + ':' + i)) slots.push(i);
    if (!slots.length) return false;                          // couch full → caller tries another couch
    const order = U.irnd(0, slots.length - 1);                // vary which cushion is taken
    for (let k = 0; k < slots.length; k++) {
      const slot = slots[(order + k) % slots.length];
      const sx = couch.x + (vertical ? 0 : slot), sy = couch.y + (vertical ? slot : 0);                // the couch tile the agent will sit on
      if (!tileInZone(zone, sx, sy)) continue;                // P1: the cushion the body RENDERS on must be in-zone (a wide couch can straddle a wall)
      for (const [dx, dy] of SEAT_NB) {
        const ax = sx + dx, ay = sy + dy;
        if (!tileInZone(zone, ax, ay)) continue;              // P1: the approach tile the body WALKS to must be in-zone too
        if (!geo.walkable(ax, ay, blocked)) continue;
        if (!setPathTo({ x: ax, y: ay })) continue;
        occupiedSeats.add(couch.id + ':' + slot); self.seatKey = couch.id + ':' + slot;
        const side = SeatViews.entry(couch) || sideSeat(couch);   // a painted view's own seat (SeatViews), else a profile chair
        self.pendSeat = { px: (sx + 0.5) * T + (side?.dx || 0), py: (vertical ? sy + 1 : couch.y + h) * T - 2 + (side?.dy || 0), lift: side ? side.lift : 0 };   // floor/sort anchor stays at the cushion front
        if (couch.t === 'couch' && slot !== 2) {
          const cushion = SeatViews.entry(couch, slot);
          if (Number.isFinite(cushion?.dx)) self.pendSeat.px += cushion.dx - (side?.dx || 0);
        }
        self.goal = tvId ? 'lounge' : 'use'; self.usingProp = couch.id; self.watchProp = tvId || null;
        self.useSit = true; self.useFace = side?.face || (couch.r && PropAnchor.frontOf ? PropAnchor.frontOf(couch) : (faceDir || 'south'));   // a seat points ONE way
        if (!self.target) arrive(now);                       // already adjacent → settle immediately
        return true;
      }
    }
    return false;
  }

  /* SINGLE-TILE REAL SIT (SEAT LAW): a STOOL / CHAIR. Like a couch it BLOCKS, so
     the body walks to an adjacent tile and then renders on the seat's own tile (pendSeat), which is what
     makes the sit pose honest: there is a seat under the body. One occupant per seat (occupiedSeats),
     released by the same releaseSeat()/seizeFromIdle() paths as every other claim. */
  function planSeat(now, p, zone) {
    if (DeskSeats.reservedPod(p.id)) return false;
    releaseSeat();                                            // STALE-CLAIM RULE (see planCouchSit)
    const key = p.id + ':0';
    if (occupiedSeats.has(key)) return false;                 // taken — planProp tries the next candidate
    if (!tileInZone(zone, p.x, p.y)) return false;            // P1: the seat the body RENDERS on must be in-zone
    for (const [dx, dy] of SEAT_NB) {
      const ax = p.x + dx, ay = p.y + dy;
      if (!tileInZone(zone, ax, ay)) continue;                // P1: and so must the tile it WALKS to
      if (!geo.walkable(ax, ay, blocked)) continue;
      if (!setPathTo({ x: ax, y: ay })) continue;
      occupiedSeats.add(key); self.seatKey = key;
      // foot on the seat tile's floor line: sort key + shadow anchor stay here. The body's PIXELS are
      // raised by `lift` (SEAT_LIFT, drawBody subtracts it) so the hips land on the seat PAD instead of
      // the floor line — without it the sprite planted its butt where the stool's casters are and fully
      // occluded the seat, which read as "standing where a stool used to be", not sitting on one.
      const sv = SeatViews.entry(p); self.pendSeat = { px: (p.x + 0.5) * T + (sv?.dx || 0), py: (p.y + 1) * T - 1 + (sv?.dy || 0), lift: sv ? sv.lift : (SEAT_LIFT[p.t] || 0) };   // a painted view's own perch (SeatViews)
      self.goal = 'use'; self.usingProp = p.id; self.watchProp = null;
      // A STOOL PULLED UP TO SOMETHING FACES IT (2026-08-08, Andrew: "agents should sit on stools
      // facing the opposite direction, so they can sit at the bar"). A stool has no front of its
      // own, so 'south' was a fine default for a stool standing alone — but a stool set against a
      // BAR is furniture for the bar, and a body sitting with its back to the counter it is sitting
      // at reads as a bug. If a counter-ish prop is adjacent, face THAT, even when that means
      // turning its back to the camera.
      // A SEAT THE USER AIMED WINS over the inferred counter: turning a chair to face west is an
      // explicit instruction about which way whoever sits in it looks, and the sit sprite has a frame
      // for every compass direction. An unturned seat (no `r`) resolves exactly as before.
      self.useSit = true;
      self.useFace = (p.r && PropAnchor.frontOf) ? PropAnchor.frontOf(p) : (counterFace(p) || 'south');
      if (!self.target) arrive(now);                          // already adjacent → sit immediately
      return true;
    }
    return false;
  }

  /* The direction from a seat toward the COUNTER it is pulled up to, or null if it stands alone.
     "Counter" = the props you sit AT rather than on: a bar, a long table, a pool/poker table, the
     DJ booth. Derived live from adjacency (nothing in the catalog pairs a stool with a bar), and
     deliberately allows 'north' — sitting at a bar means showing the camera your back. */
  const COUNTER_KINDS = { bar: 1, pool: 1, poker: 1, dj: 1 };
  function isCounterProp(p) {
    if (!p) return false;
    const u = propUse(p);
    return !!((u && COUNTER_KINDS[u.kind]) || p.t === 'longtable');
  }
  function counterForSeat(seat) {
    if (!geo || !geo.props || !seat) return null;
    const sx = seat.x + 0.5, sy = seat.y + 0.5;
    let best = null;
    for (const p of geo.props) {
      if (p === seat || p.id === seat.id) continue;
      if (!isCounterProp(p)) continue;   // longtable has no `use` row but is exactly this
      const w = p.w || 1, h = p.h || 1;
      // nearest point of the prop's footprint to the seat — a 4-wide bar is close along its whole run
      const nx = Math.max(p.x, Math.min(sx, p.x + w)), ny = Math.max(p.y, Math.min(sy, p.y + h));
      const d = Math.abs(nx - sx) + Math.abs(ny - sy);
      if (d > 1.8) continue;                                  // pulled UP to it, not merely in the same room
      if (!best || d < best.d) best = { p, d, nx, ny };
    }
    return best;
  }
  function counterFace(seat) {
    const best = counterForSeat(seat);
    return best ? dirToward((seat.x + 0.5) * T, (seat.y + 0.5) * T, best.nx * T, best.ny * T) : null;
  }

  /* couch + a TV nearby → dwell at the couch and watch it. The pairing is derived live (gen has no
     authored couch/TV pairs): for each couch, the nearest TV within range, faced from the couch. */
  function tryLounge(now) {
    if (funBlocked('lounge', now)) return false;
    const zone = zoneFor(self);   // P1: only lounge on a couch INSIDE the body's zone (the body sits there)
    const pair = loungePair(zone);   // the couch/TV resolution now lives in ONE place (planPlay weighs the same pairing)
    if (!pair) return false;
    if (pair.couch && !tileInZone(zone, pair.couch.x, pair.couch.y)) return false;
    if (!planCouchSit(now, pair.couch, pair.tvId, pair.face, zone)) return false;
    rememberFun('lounge', now);
    return true;
  }

  /* ---------- ENTERTAINMENT: what a BORED agent does (2026-08-08) ----------
     THE DEFECT Andrew reported after living with the floor: "I don't see it interacting with the
     couch and TV I placed." He was right, and it is a gating bug, not a missing feature. planProp
     — the ONLY route to a couch, an arcade, a pinball table, the bar — hung off the REST drive
     (`top === wRest`), i.e. an agent only ever went near the entertainment when it was TIRED. A
     BORED agent (the stim drive, which is what idle downtime actually accumulates) went on a
     caretaker lap, studied a machine, or paced. So a station kitted out as a games room was
     furniture the agent walked past.

     planPlay is the missing pull: when there is something FUN in reach, being bored is a reason to
     go and play with it. It is deliberately a thin wrapper over the existing planProp/tryLounge
     machinery (no new movement, no new goals, no new state) — the only new thing is that leisure is
     now reachable from the drive that actually fires. FUN_KINDS is what "entertainment" means: the
     things a person crosses a room for. Decorative/passive `use` rows remain available to explicit
     systems, but the ambient idle picker does not turn them into staring destinations. */
  const FUN_KINDS = { arcade: 1, pinball: 1, pool: 1, poker: 1, juke: 1, dj: 1, bar: 1, gacha: 1 };
  /* Relative pull. The couch+TV lounge is the single most comfortable thing in the room and it also
     holds the longest dwell, so left equal-weighted it swallows the floor: the first build of this
     just called planProp, whose tryLounge short-circuit meant the measured result was BOTH bodies on
     the couch for 58% of the run and not one visit to the arcade, the pinball table or the bar. It
     is a candidate here, not a shortcut. */
  const FUN_W = { arcade: 3, pinball: 3, pool: 2.5, poker: 2, dj: 2, juke: 1.5, bar: 2.5, gacha: 1.5, lounge: 2.5 };
  const FUN_REPEAT_MIN = 90000, FUN_REPEAT_MAX = 150000;
  /* FUN-REPEAT-PURE-BEGIN — reports whether a choice is still recent. The picker skips a recent
     SOLE option, but only down-weights it when alternatives exist so avoidance never becomes a
     predictable forced rotation. Kept pure for the regression test. */
  function funRecentlyUsed(lastKey, lastUntil, key, now) {
    return !!key && lastKey === key && Number.isFinite(lastUntil) && now < lastUntil;
  }
  /* FUN-REPEAT-PURE-END */
  function funBlocked(key, now) { return funRecentlyUsed(self.lastFun, self.lastFunUntil, key, now); }
  function rememberFun(key, now) {
    self.lastFun = key;
    self.lastFunUntil = now + U.irnd(FUN_REPEAT_MIN, FUN_REPEAT_MAX);
  }
  // Deliberate idle destinations stay intentionally small. Decorative blockers (speaker, plant, shelf)
  // are scenery; a body crosses the room for a game, a real counter, or couch/TV—not to stare at decor.
  function purposefulIdleProp(p) {
    const u = propUse(p); if (!u) return false;
    if (u.kind === 'couch' || FUN_KINDS[u.kind]) return true;
    if (u.kind !== 'seat') return false;
    const counter = counterForSeat(p), kind = counter && counter.p && (propUse(counter.p) || {}).kind;
    return kind === 'bar' || kind === 'pool' || kind === 'poker';
  }
  // the couch/TV pairing (the v7 lounge), resolved as DATA so planPlay can weigh it against the rest
  function loungePair(zone) {
    if (!geo || !geo.props) return null;
    const couches = [], tvs = [];
    for (const p of typeof CrewLife !== 'undefined' ? deckLife.furniture() : geo.props) {
      const u = propUse(p); if (!u) continue;
      if (u.kind === 'couch') couches.push(p);
      else if (u.kind === 'tv') tvs.push({ p, cx: p.x + (p.w || 1) / 2, cy: p.y + (p.h || 1) / 2 });
    }
    if (!couches.length || !tvs.length) return null;
    const order = U.irnd(0, couches.length - 1);
    for (let k = 0; k < couches.length; k++) {
      const couch = couches[(order + k) % couches.length];
      const cx = couch.x + (couch.w || 1) / 2, cy = couch.y + (couch.h || 1) / 2;
      let best = null;
      for (const tv of tvs) { const d = Math.hypot(tv.cx - cx, tv.cy - cy); if (d <= LOUNGE_MAXT && (!best || d < best.d)) best = { tv, d }; }
      if (!best) continue;
      if (zone && !tileInZone(zone, couch.x, couch.y)) continue;
      /* A PROFILE SEAT CANNOT SWIVEL. Every other couch is drawn face-on, so its sitter can be turned
         toward whichever TV the pairing found; a recliner points the ONE way its art points (SIDE_SEAT),
         so pairing it with a TV behind it would light that TV and claim a body was watching it while the
         body sat with its back to the screen. Truthful-telemetry, applied to furniture: it is only a
         lounge seat when the screen is actually on the side it faces. */
      const side = sideSeat(couch);
      if (side && dirToward(cx, cy, best.tv.cx, best.tv.cy) !== side.face) continue;
      return { couch, tvId: best.tv.p.id, face: dirToward(cx, cy, best.tv.cx, best.tv.cy) };
    }
    return null;
  }
  // a FREE stool/chair pulled up to this counter (bar / pool / table), or null — so "go to the bar"
  // means SITTING at it, which is what a bar is for (and what counterFace turns the body toward)
  function stoolAt(counter, zone) {
    if (!geo || !geo.props) return null;
    for (const p of geo.props) {
      const u = propUse(p); if (!u || u.kind !== 'seat') continue;
      if (occupiedSeats.has(p.id + ':0')) continue;
      if (zone && !tileInZone(zone, p.x, p.y)) continue;
      const w = counter.w || 1, h = counter.h || 1;
      const nx = Math.max(counter.x, Math.min(p.x + 0.5, counter.x + w));
      const ny = Math.max(counter.y, Math.min(p.y + 0.5, counter.y + h));
      if (Math.abs(nx - (p.x + 0.5)) + Math.abs(ny - (p.y + 0.5)) <= 1.8) return p;
    }
    return null;
  }
  /* A quiet social reuse, not a second encounter engine: when exactly one other body is already seated at
     a bar in this body's current room, occasionally take another free stool at THAT bar. The long per-body
     cooldown is armed on every eligible look, whether the roll lands or not, and the counter is capped at
     two committed sitters. planSeat owns all pathing, claims, containment and task pre-emption. */
  function maybeJoinBar(now) {
    if (!self || now < (self.barJoinCd || 0) || !geo || !geo.props) return false;
    const here = tileOf(self.px, self.py), room = roomOfLocalTile(here.x, here.y);
    if (!room) return false;
    const zone = zoneFor(self), bodies = allBodies();
    const bars = [];
    for (const other of bodies) {
      if (!other || other === self || other.unplaced || other.goal !== 'use' || !other.sitting || !other.seated) continue;
      const ot = tileOf(other.px, other.py);
      if (roomOfLocalTile(ot.x, ot.y) !== room) continue;
      const seat = geo.props.find(p => p.id === other.usingProp), counter = counterForSeat(seat);
      if (!counter || !counter.p || (propUse(counter.p) || {}).kind !== 'bar') continue;
      const committed = bodies.filter(b => {
        if (!b || b === self || b.unplaced || b.goal !== 'use') return false;
        const bs = geo.props.find(p => p.id === b.usingProp), bc = counterForSeat(bs);
        return !!(bc && bc.p && bc.p.id === counter.p.id);
      });
      if (committed.length !== 1) continue;                    // one host + one joiner, never a crowd
      const stool = stoolAt(counter.p, zone);
      if (stool) bars.push({ other, stool });
    }
    if (!bars.length) return false;
    self.barJoinCd = now + U.irnd(60000, 120000);              // one eligible roll every 1–2 minutes
    if (!U.chance(0.35)) return false;                         // only sometimes, never every bar visit
    const pick = U.pick(bars);
    if (!planSeat(now, pick.stool, zone)) return false;
    const togetherUntil = now + U.irnd(45000, 75000);
    self.barJoinUntil = togetherUntil;
    pick.other.useUntil = Math.max(pick.other.useUntil || 0, togetherUntil);
    return true;
  }
  /* TIRED. The couch is the right answer and stays the first one — but "tired" is the drive that
     refills WHILE you rest, so a body whose rest need re-tops the moment it stands up will re-pick
     the same couch forever: measured, a crew body spent 252 of 457 samples on one couch across 8
     consecutive visits and touched nothing else in the room. So: the couch, unless it just got off
     that couch, in which case anything else fun will do. */
  function planRest(now) {
    if (tryLounge(now)) return true;
    if (planPlay(now)) return true;
    return planProp(now);
  }
  /* OCCUPANCY for standing-use props (2026-08-10). Seats have real claims (occupiedSeats), so two
     bodies never share a stool or a cushion — but an arcade/pinball/gacha is used STANDING, carried
     nothing, and both idle pickers happily sent a second body to a machine someone was already at:
     the two ended up shoulder-to-shoulder on the same approach tile, playing the same cabinet
     (Andrew's live repro). `usingProp` is stamped at PLAN time — the moment a body commits to the
     walk — so checking other bodies' usingProp covers both "using it now" and "already on the way".
     Read-only over the tiny body list; a multi-tile prop (pool, a wide bar) is deliberately NOT
     exempted — one machine, one player, which is also how the real thing works. */
  function propInUse(propId) {
    if (DeskSeats.reservedPod(propId)) return true;
    if (!propId) return false;
    for (const b of allBodies()) {
      if (!b || b === self || b.unplaced) continue;
      if (b.usingProp === propId) return true;
    }
    return false;
  }
  function planPlay(now) {
    if (!geo || !geo.props || !geo.props.length) return false;
    const zone = zoneFor(self), cands = [];
    const lounge = loungePair(zone);
    if (lounge) { const recent = funBlocked('lounge', now); cands.push({ key: 'lounge', w: FUN_W.lounge * (recent ? 0.28 : 1), recent, lounge }); }
    for (const p of typeof CrewLife !== 'undefined' ? deckLife.furniture() : geo.props) {
      const u = propUse(p);
      if (!u || !FUN_KINDS[u.kind]) continue;
      if (!mayTouchProp(self.id, p)) continue;
      if (!tileInZone(zone, p.x, p.y)) continue;
      if (propInUse(p.id)) continue;                       // someone is at (or walking to) this machine — pick something else
      const recent = funBlocked(p.id, now);
      cands.push({ key: p.id, w: (FUN_W[u.kind] || 2) * (recent ? 0.28 : 1), recent, prop: p, kind: u.kind });
    }
    if (!cands.length) return false;                       // nothing fun placed → the bored branch carries on as before
    if (cands.length === 1 && cands[0].recent) return false;   // one prop cannot become permanent parking
    let total = 0; for (const c of cands) total += c.w;
    // draw one, then fall through the rest in a rotated order so an unreachable pick never wastes the beat
    let roll = U.rnd(0, total), start = 0;
    for (let i = 0; i < cands.length; i++) { roll -= cands[i].w; if (roll <= 0) { start = i; break; } }
    for (let k = 0; k < cands.length; k++) {
      const c = cands[(start + k) % cands.length];
      if (c.lounge) {
        if (planCouchSit(now, c.lounge.couch, c.lounge.tvId, c.lounge.face, zone)) { rememberFun('lounge', now); return true; }
        continue;
      }
      // a counter you SIT at: take a stool pulled up to it if one is free (counterFace turns the
      // body to the bar), else stand at the counter itself
      if (c.kind === 'bar' || c.kind === 'pool' || c.kind === 'poker') {
        const stool = stoolAt(c.prop, zone);
        if (stool && planSeat(now, stool, zone)) { rememberFun(c.key, now); return true; }
        if (c.kind === 'bar') continue;                         // a bar without a free stool is not a standing-and-staring destination
      }
      const a = PropAnchor.deriveAnchor(c.prop, geo, { approach: useApproach(propUse(c.prop), c.prop), extra: blocked });
      if (!a || !tileInZone(zone, a.tx, a.ty) || !setPathTo({ x: a.tx, y: a.ty })) continue;
      self.goal = 'use'; self.usingProp = c.prop.id; self.useFace = a.face; self.useSit = false; rememberFun(c.key, now);
      if (!self.target) arrive(now);
      return true;
    }
    return false;
  }

  // idle leisure: pick a reachable interactive prop (couch/tv/arcade/jukebox/bar), walk to
  // its approach tile, and commit to goal='use'. Returns false if none is reachable (→ wander).
  function planProp(now) {
    if (!geo || !geo.props || !geo.props.length) return false;
    if (tryLounge(now)) return true;   // couch + TV nearby → sit ON the couch and watch (the v7 lounge)
    const zone = zoneFor(self);   // P1: only use leisure props the body can reach WITHOUT leaving its zone
    const cands = [];
    for (const p of typeof CrewLife !== 'undefined' ? deckLife.furniture() : geo.props) {
      const use = propUse(p); if (!use || !purposefulIdleProp(p)) continue;
      if (use.kind === 'couch') { if (!funBlocked('lounge', now)) cands.push({ couch: p }); continue; }   // cushion/approach are caged per-slot in planCouchSit (a wide couch can straddle a wall)
      if (use.kind === 'seat') { const counter = counterForSeat(p); if (counter && counter.p && !funBlocked(counter.p.id, now)) cands.push({ seat: p }); continue; }   // only a non-recent purposeful counter seat reaches this branch
      if (use.kind === 'bar') continue;                                  // its adjacent purposeful seat is the destination, never the counter face itself
      if (funBlocked(p.id, now)) continue;
      if (propInUse(p.id)) continue;                                     // occupied (or being walked to) — see propInUse
      const a = PropAnchor.deriveAnchor(p, geo, { approach: useApproach(use, p), sit: !!use.sit, extra: blocked });
      if (a && tileInZone(zone, a.tx, a.ty)) cands.push({ id: p.id, a });   // the APPROACH tile (where the body stands) must be in-zone
    }
    if (!cands.length) return false;
    const start = U.irnd(0, cands.length - 1);   // random offset, but try each prop at most once
    for (let k = 0; k < cands.length; k++) {
      const c = cands[(start + k) % cands.length];
      if (c.couch) { if (planCouchSit(now, c.couch, null, 'north', zone)) { rememberFun('lounge', now); return true; } continue; }   // lone couch → stand at it facing UP (back to the viewer)
      if (c.seat) { if (planSeat(now, c.seat, zone)) return true; continue; }                        // stool/chair → the one honest sit
      if (setPathTo({ x: c.a.tx, y: c.a.ty })) {
        self.goal = 'use'; self.usingProp = c.id; self.useFace = c.a.face; self.useSit = c.a.sit;
        if (!self.target) arrive(now);   // already standing on the approach tile
        return true;
      }
    }
    return false;
  }

  /* ---------- awareness: notice new placements ---------- */
  // diff this frame's props/belts against what the agent has already taken in; queue the additions
  function scanNovelty() {
    const props = (geo && geo.props) || [], belts = (geo && geo.belts) || [];
    const propIds = new Set(props.map(p => p.id));
    const beltKeys = new Set(belts.map(b => b.x + ',' + b.y));
    const foot = new Map();
    for (const p of props) foot.set(p.id, { x: p.x, y: p.y, w: p.w || 1, h: p.h || 1 });
    if (seenProps === null) { seenProps = propIds; seenBelts = beltKeys; propFoot = foot; return; }   // first look: learn the scene, react to nothing
    const zone = zoneFor(agent);   // P1: only queue novelties INSIDE the hero's zone (it won't walk out to inspect)
    for (const p of props) {
      if (seenProps.has(p.id)) continue;
      if (!mayTouchProp(agent && agent.id, p)) continue;   // another agent's (or unclaimed) workstation isn't "novel" to this one — don't walk over
      if (!purposefulIdleProp(p) && !(isWorkstationProp(p.t) && p.agentId === (agent && agent.id))) continue;   // decor is noticed visually, never treated as a destination
      const tx = Math.floor(p.x + (p.w || 1) / 2), ty = Math.floor(p.y + (p.h || 1) / 2);
      if (!tileInZone(zone, tx, ty)) continue;             // out-of-zone placement — noticed, but not walked to
      pushNovelty(tx, ty, 'prop', p.id);
    }
    for (const b of belts) {                       // a long run lands as one tile-flag, not a spam of them
      if (seenBelts.has(b.x + ',' + b.y)) continue;
      if (!tileInZone(zone, b.x, b.y)) continue;            // a new belt outside the zone isn't an inspect target
      pushNovelty(b.x, b.y, 'belt', null); break;
    }
    // REMOVALS -> grief: a prop the Commander deletes, if it stood on a spot this agent loved, is mourned
    for (const id of seenProps) {
      if (propIds.has(id)) continue;               // still there
      if (ownPlaced.has(id)) continue;             // its OWN decor it tidied away — never mourn that
      const f = propFoot.get(id); if (f) maybeMourn(f);
    }
    seenProps = propIds; seenBelts = beltKeys; propFoot = foot;
  }
  /* a prop at footprint f was just removed. Sum the agent's affection for the tiles around where it stood;
     if it loved that spot, queue a quiet grief beat. Rate-limited so tearing down a whole room = one mourn. */
  function maybeMourn(f) {
    if (!agent || !agent.fond || activity === 'task' || agent.unplaced) return;
    if (fnow < (mournCd || 0)) return;
    let sum = 0, bestKey = null, bv = 0;
    for (const [k, v] of agent.fond) {
      const [x, y] = k.split(',').map(Number);
      // radius-2 halo: a BLOCKING prop (couch/machine) pushes the agent's dwell tile up to 2 tiles off its footprint,
      // so affection for "that spot" lands a tile or two away — verified live (a couch sit logs at couch.y+2)
      if (x >= f.x - 2 && x <= f.x + f.w + 1 && y >= f.y - 2 && y <= f.y + f.h + 1) { sum += v; if (v > bv) { bv = v; bestKey = k; } }
    }
    if (sum < 6 || !bestKey) return;               // it never really cared about this corner — let it go unremarked
    if (pendingMourn && pendingMourn.fond >= sum) return;   // keep only the deepest grief if several land at once
    pendingMourn = { tx: Math.floor(f.x + f.w / 2), ty: Math.floor(f.y + f.h / 2), spotKey: bestKey, fond: sum };
    mournCd = fnow + 45000;
    if (activity === 'idle') { if (agent.goal === 'sleep') { seizeFromIdle(agent); agent.goal = null; agent.usingProp = null; agent.sitting = false; } agent.idleUntil = Math.min(agent.idleUntil || 0, fnow + 300); }   // grief stirs it from dormancy — seizeFromIdle drops the BED claim a bed sleeper now holds
  }
  function pushNovelty(tx, ty, kind, pid) {
    novelty = novelty.filter(n => !(n.tx === tx && n.ty === ty));   // dedupe the same tile
    novelty.push({ tx, ty, kind, pid });
    if (novelty.length > NOVELTY_MAX) novelty.shift();
    if (agent && activity === 'idle') {
      if (agent.goal === 'sleep') { seizeFromIdle(agent); agent.goal = null; agent.usingProp = null; agent.sitting = false; agent.glanceCd = 0; agent.studyUntil = 0; }   // a placement stirs it from dormancy — seizeFromIdle drops the BED claim a bed sleeper now holds
      agent.idleUntil = Math.min(agent.idleUntil || 0, fnow + 350);   // react within ~1s (then it walks over to inspect)
      // STARTLE: something materialized right beside it → a sharp snap toward it + a beat, distinct from the calm far-off notice
      if (!agent.working && !agent.unplaced) {
        const d = Math.hypot((tx + 0.5) * T - agent.px, (ty + 0.5) * T - agent.py);
        if (d < 3.4 * T) { const dir = dirToward(agent.px, agent.py, (tx + 0.5) * T, (ty + 0.5) * T); setGlance(dir, 240, fnow); agent.dir = dir; agent.glanceCd = fnow + 600; curiositySay(Q_STARTLE, 0.5, fnow); }
      }
    }
  }

  /* pixel position of the nearest riding belt box, or null (for gaze-tracking cargo) */
  function nearestBox() {
    if (!convey || !convey.peekBoxes) return null;
    const boxes = convey.peekBoxes(T); if (!boxes || !boxes.length) return null;
    let best = null, bd = Infinity;
    for (const b of boxes) {
      if (b.sink > 0) continue;
      const bx = b.wx, by = b.wy;
      const d = Math.hypot(bx - self.px, by - self.py);
      if (d < bd) { bd = d; best = { x: bx, y: by, d }; }
    }
    return best;
  }

  function setGlance(dir, ms, now) { if (self) self.glance = { dir, until: now + ms }; }
  /* ⛔ THERE IS NO ON-DEMAND EMOTE, ON PURPOSE (2026-08-08).
     A first cut of this pass added one: fire the sprite sets' one-shot `gesture` track when
     something happened — reaching for a prop on arrival, a loop at the arcade/pinball so the body
     "worked" the machine, a greeting and parting wave, a hand raised at someone walking past. It
     shipped and it was wrong, because that track is an ARMS-UP STRETCH and nothing else: what you
     actually saw was an agent walk up to the arcade cabinet and stretch at it (Andrew: "makes 0
     sense"). AN ANIMATION REUSED FOR SOMETHING IT DOES NOT DEPICT READS AS A BUG, NOT AS LIFE —
     four call sites, one piece of art, four wrong readings. Playing a machine and waving each need
     their OWN frames; until those exist the honest beat is stance, facing and dwell, which is what
     this engine now does. The ambient once-per-~90-minutes stretch in assets.js is untouched: there
     the art is fired as exactly what it is. */

  /* ================= Tier C (cross-agent awareness) — C0 plumbing =================
     INVIOLABLE RULE: perceive across zones, ACT (move) only within your own. These two helpers are the
     GAZE-ONLY foundation — they READ neighbor positions and turn a head; they NEVER introduce a path,
     target, goal, or any movement (K1). Wired to NO trigger in C0 — this phase changes zero behavior. */

  // Every body = the hero `agent` + the crew[] array. Bounded O(N) (hero + a handful of crew).
  const allBodies = () => (agent ? [agent].concat(crew) : crew.slice());

  // neighborsOf — READ-ONLY. Returns the OTHER bodies within `radius` tiles of `body`, inside the
  // observer's own zone (containment) AND with a real WALL-AWARE SIGHTLINE to it (losClear — see the
  // block above tileInZone: zone membership alone put two bodies in different rooms "in sight" of each
  // other through the wall between them). Reads px/py/tile only, mutates NOTHING.
  // Skips: itself, unplaced bodies. N is tiny, so an O(N) scan gated to the idle cadence is cheap (K4).
  function neighborsOf(body, radius) {
    const out = [];
    if (!body || body.unplaced) return out;
    const rPx = radius * T;                       // compare in pixels (px/py are the canonical coords)
    const zone = zoneFor(body);                   // containment half: the observer's own roam area (read-only)
    for (const other of allBodies()) {
      if (other === body || !other || other.unplaced) continue;
      if (Math.hypot(other.px - body.px, other.py - body.py) > rPx) continue;   // proximity (deterministic)
      const ot = tileOf(other.px, other.py);      // logical tile (seated bodies still carry px/py here)
      if (!tileInZone(zone, ot.x, ot.y)) continue;   // containment: neighbor stands within the observer's zone
      if (!bodiesInSight(body, other)) continue;     // sightline: and there is no WALL between the two of them
      out.push(other);
    }
    return out;
  }

  // glanceAt — turn `self` to FACE otherBody for `dur` ms. Calls ONLY setGlance (head-turn, auto-reverts at
  // render via assets.js). It mutates ONLY self's own glance state — never a path/target/goal/position (K1),
  // never another body (K2). MUST run with `self` pointing at the GLANCING body (Tier B self discipline).
  function glanceAt(self_, otherBody, dur, now) {
    if (!self_ || !otherBody) return;
    const dir = dirToward(self_.px, self_.py, otherBody.px, otherBody.py);
    if (self_ === self) { setGlance(dir, dur, now); return; }   // current actor: reuse setGlance (writes self.glance)
    self_.glance = { dir, until: now + dur };                   // non-current body: direct glance write (no self repoint)
  }

  // bodyIsIdle — READ-ONLY: is `b` free to notice (not tasked, not walking, no active goal)? The hero's busy
  // flag is the module-scope `activity` (HERO-ONLY); crew busyness is per-body (b.working/b.workUntil). Every
  // PLACED crew body now runs the inner life (stepCrew no longer gates the engine on b.summoned — desk-stuck
  // fix), so a free bay-bound body is a first-class idle body here too. Reads only — mutates nothing.
  function bodyIsIdle(b, now) {
    if (b?._addressed)return false;
    if (!b || b.unplaced || b.state === 'walk' || b.working || b.goal != null) return false;
    if (agent && b === agent) return activity === 'idle';                 // hero: the single module-scope busy flag
    return b.workUntil <= now;                                            // crew (summoned OR bay-bound): alive unless mid-run
  }

  /* ================= Tier C — C-Beat1: SUMMON GLANCE =================
     When a body is summoned to a task, each OTHER body that is currently IDLE and within sight has a 50% chance
     to turn its head toward the summoned body for a brief beat, then resume. GAZE-ONLY (glanceAt → setGlance/direct
     .glance write — no path/target/goal/movement, K1). Fires off the summon EVENT only (never off another body's
     glance, K4 no cascade). A short per-observer refractory makes it fire ONCE per event, not every frame. The
     glance is ADDITIVE and NEVER delays the summon — this runs AFTER the work-seize (K3 summon-wins). The summoned
     body itself does NOT glance (it's tasked, excluded as the scan target). Determinism: U.chance(0.5) + U.irnd (K5).
     CRITICAL self-discipline (K2): this runs OUTSIDE the per-body engine loop (from setActivityFor/handoff/bus where
     `self` points at the hero or a stale body), so it writes each observer's glance via glanceAt's DIRECT path —
     it enumerates bodies explicitly and never re-points the module `self`. */
  const SUMMON_GAZE_RADIUS = 7;   // tiles — same zone + within sight; neighborsOf already caps to the observer's zone
  function summonGlance(summonedBody, now) {
    if (!summonedBody) return;
    for (const obs of neighborsOf(summonedBody, SUMMON_GAZE_RADIUS)) {
      if (obs === summonedBody) continue;            // the tasked body goes to work, never glances (defensive; neighborsOf already excludes self)
      if (!bodyIsIdle(obs, now)) continue;           // only free bodies notice (a busy/walking body keeps its task — K3)
      if (now < (obs.summonGlanceCd || 0)) continue; // per-observer refractory: once per summon event, not every frame
      obs.summonGlanceCd = now + U.irnd(1600, 2800); // arm refractory whether or not the roll lands (no re-roll storm)
      if (!U.chance(0.5)) continue;                  // 50% — half notice, half stay absorbed
      glanceAt(obs, summonedBody, U.irnd(650, 1050), now);
      if(typeof CrewLife !== 'undefined' && deckLife.freeForLife(obs,now))deckLife.playCue(obs,'look',now+120,785,obs.glance?.dir);   // brief head-turn toward the summoned, auto-reverts at render
    }
  }

  /* ================= Tier C — C-Beat2: MUTUAL IDLE GLANCE =================
     When `self` (the deciding idle body) has a neighbor that is ALSO idle within sight, occasionally — rarity-gated
     behind a long PER-BODY cooldown (self.neighborGlanceCd) — both bodies turn their heads toward each other for a
     held beat, then the normal glance timeout ENDS it. A quiet, silent "they noticed each other." GAZE-ONLY: glanceAt
     calls setGlance / writes .glance only — no path/target/goal/movement (K1). Each body mutates ONLY its OWN glance
     state — self via setGlance, the neighbor via glanceAt's DIRECT .glance write — never any other field (K2).
     K4 no deadlock: the mutual glance self-terminates by `until` at render (assets.js); nothing re-arms it until the
     cooldown elapses, so two facing idle bodies can't lock into a sustained stare. K4 no cascade: this fires off
     both-idle PROXIMITY + the cooldown ONLY — it reads neighbor px/py/idle-state, NEVER neighbor.glance, so A glancing
     can't make B glance. Called from decideIdle (idle-cadence gated, NOT every frame) with self set to the deciding
     body, so hero (self===agent) and crew (self===b) behave uniformly. Returns true iff a mutual glance was struck.
     Determinism: U.chance / U.irnd / U.pick only (K5). */
  const MUTUAL_GAZE_RADIUS = 4;   // tiles — a near neighbor; neighborsOf already caps to the deciding body's zone
  function maybeMutualGlance(now) {
    if (!self || self.stilling) return false;          // never interrupt a deliberate stilling hold (eerie calm wins — K8)
    if (now < (self.neighborGlanceCd || 0)) return false;   // long per-body cooldown so it's occasional, not busy (K8/K4)
    const cands = [];
    for (const other of neighborsOf(self, MUTUAL_GAZE_RADIUS)) {
      if (!bodyIsIdle(other, now)) continue;           // only a free neighbor can lock eyes back (read-only idle test)
      if (other.stilling) continue;                    // respect the neighbor's deliberate hold too (don't yank it out)
      cands.push(other);
    }
    if (!cands.length) { self.neighborGlanceCd = now + U.irnd(8000, 16000); return false; }   // arm a short re-scan gap even on a miss (no per-frame rescans)
    self.neighborGlanceCd = now + U.irnd(14000, 26000);   // arm the cooldown whether or not the roll lands (no re-roll storm)
    if (!U.chance(0.18)) return false;                 // rare — a quiet noticing, not a constant swivel (K8 eerie restraint)
    const other = U.pick(cands);
    const dur = U.irnd(900, 1500);                      // a HELD beat (longer than an ambient flick) — they regard each other, then break
    glanceAt(self, other, dur, now);                   // self looks at the neighbor (self===self -> setGlance)
    glanceAt(other, self, dur, now);                   // the neighbor looks back — glanceAt's DIRECT .glance write (K2: only its glance)
    // Protect the partner's held look-back the same way decideIdle protects the INITIATOR (idleUntil at the call site):
    // bodyIsIdle ignores idleUntil, so `other` may be at/past its idle hold and re-decide via decideIdle before `dur`
    // elapses — standStill (62%)/lookAround/wander would then stomp other.glance, degrading C-Beat2 to one-sided. Hold
    // its idle past the glance so the mutual beat survives, then ends cleanly by the glance timeout (K4: still self-
    // terminating, no movement — idleUntil/glance/cooldown only, never a path/target/goal — K1/K2 intact).
    other.idleUntil = Math.max(other.idleUntil || 0, now + dur + U.irnd(200, 600));
    other.neighborGlanceCd = now + U.irnd(14000, 26000);   // arm the partner's cooldown too so it doesn't immediately re-initiate
    // Protect the INITIATOR's held glance symmetrically: bodyIsIdle ignores idleUntil, so if self's idle hold expired
    // mid-glance the crew/hero engine would re-enter decideIdle and standStill(62%)/lookAround/wander could stomp self's
    // own still-live glance (degrading C-Beat2 to one-sided on the initiator side). Hold self's idle past dur the same
    // way the partner is held — gaze/timer-only, no path/target/goal (K1/K2 intact, K4 still self-terminating).
    self.idleUntil = Math.max(self.idleUntil || 0, now + dur + U.irnd(200, 600));
    return true;
  }

  /* W4 — THE PASSING ACKNOWLEDGEMENT. The D3 encounter is a whole staged beat: a station-wide slot,
     a rendezvous walk, a hold. It is rare on purpose and always will be. But two agents brushing
     past each other and NOT reacting is its own kind of dead — the cheapest, most human signal on
     the floor is the one that costs nothing: someone walks past where you are standing, you look
     up and raise a hand.

     So this deliberately takes NO slot, arms NO station budget, and moves NOBODY: the stander
     glances + waves (its own gesture track), the passer glances back, and both carry on. It is the
     Tier C gaze pattern (glanceAt's sanctioned two-sided write) plus one emote — no path, target or
     goal is ever touched (K1), and it can never delay or preempt a real encounter or a summon.
     Gated: the WAVER must be standing free (a walking body cannot render the standing gesture art
     anyway) and the other must actually be going past, so it reads as "noticing someone pass",
     never as two idle bodies saluting each other in place. */
  function maybeAcknowledge(now) {
    const me = self;
    if (!me || me.unplaced || reduceMotion()) return false;
    if (now < (me.ackCd || 0)) return false;
    if (now < (me.ackScanAt || 0)) return false;      // cheap re-scan gap: this runs every tick, the scan does not
    me.ackScanAt = now + (typeof CrewLife !== 'undefined' ? (me.sitting?920:545):350);
    if (me.working || (typeof CrewLife === 'undefined' && me.sitting) || me.state === 'walk' || me.social || me.goal === 'social') return false;
    if(typeof CrewLife !== 'undefined' && !deckLife.canGreet(me, now))return false;
    if (me === agent && activity !== 'idle') return false;                 // hero on task — not now
    if (chatHot(now) && me === chatFocusBody()) return false;              // the Commander owns this body's attention
    const rPx = ACK_RADIUS * T;
    for (const other of allBodies()) {
      if (!other || other === me || other.unplaced) continue;
      if (other.state !== 'walk') continue;                                // it must be PASSING — this is not a standing salute
      if (other.working || other.social) continue;
      if(typeof CrewLife !== 'undefined' && (!deckLife.freeForLife(other,now)||now<(other.ackCd||0)))continue;
      if (Math.hypot(other.px - me.px, other.py - me.py) > rPx) continue;
      if (!bodiesInSight(me, other)) continue;                             // ...and it must be passing IN VIEW — this beat has its own scan, so the wall-aware sightline (see losClear) has to be applied here too, or a body waves at someone in the next room
      me.ackCd = now + U.irnd(ACK_CD_MIN, ACK_CD_MAX);
      other.ackCd = Math.max(other.ackCd || 0, now + U.irnd(ACK_CD_MIN, ACK_CD_MAX));   // don't let the pair volley
      if (!U.chance(0.5)) return false;                                    // half the time it just doesn't look up
      const dur = U.irnd(700, 1200);
      if(typeof CrewLife !== 'undefined')return deckLife.greetInPassing(me,other,now,dur);
      glanceAt(me, other, dur, now);                                       // me === self → setGlance
      glanceAt(other, me, dur, now);                                       // the passer looks back (direct glance write, K2)
      me.idleUntil = Math.max(me.idleUntil || 0, now + dur + U.irnd(200, 500));   // hold the beat, exactly as the mutual glance does
      return true;
    }
    return false;
  }

  /* ================= TIER D · D3 — SOCIAL ENCOUNTERS (Tier C grows legs) =================
     Bounded movement beats between idle bodies. The four kinds, in SELECTION order (the first that
     assembles a legal plan wins the single slot, so this order is a priority — see maybeSocial/W5b):
       'huddle'  — TWO OR THREE same-zone bodies converge on adjacent tiles, face one another, take
                   turns talking, hold, break. The conversation. (W5: the third body is optional and
                   is only recruited when a legal third tile exists — see planHuddle.)
       'border'  — two ADJACENT-zone bodies each walk to the nearest tile of their shared edge (each INSIDE its
                   own zone), face each other across the line, talk, hold, break.
       'watch'   — SILENT. An idle body stands ~2 tiles behind a WORKING body in its own zone, faces the desk, holds.
       'follow'  — SILENT. An idle body notices a walking body passing nearby, half-follows 2-4 tiles (zone-clamped),
                   then loses interest and STOPS. It NEVER completes the follow — the incompleteness is the design.
     The two SILENT kinds are deliberately last and draw a SHORTER lane cooldown than the talking
     ones: they are what happens when there is nobody available to actually talk to (W5a).
     INVARIANTS (each is a named review hunt): containment (every target zone-clamped, G3/K1); work seizes
     instantly (any participant summoned → abandons; the survivor releases within the hard timeout, G2/K3);
     one live encounter (the `socialBeat` slot + hard `until`, G4); no deadlock/cascade (idle-cadence selection off
     neighborsOf, per-pair cooldowns, a beat never spawns another, K4); station rarity (consult crewBeatDamp + arm
     via armBeat, G5); Tier B self-discipline (startEncounter is the ONE cross-body write; stepSocial mutates only
     self, K2); chat-stare exclusion (a chatFocus body never joins). */
  const SOCIAL_SEL_ROLL = 0.25;             // per idle re-decide, when a candidate pair exists + the social LANE is open (the lane cooldown — not this roll — sets the rate; this only sets how fast an OPEN lane gets consumed)
  /* W4 (2026-08-08): the lane was 5-8 MINUTES station-wide, one encounter at a time — which is why
     nobody had ever actually watched two agents meet: on a floor you look at for a few minutes, the
     expected number of encounters was under one. The beat is also no longer a silent stand-off (it
     now carries a greeting, a turn-taking exchange and a parting wave), so it is worth seeing.

     W5 (2026-08-14, Andrew: "it seems to very very rarely happen"). W4 halved the wait and it was
     still rare, because the LANE NUMBER was never the whole story — four independent governors
     multiply, and three of them were invisible in the tuning:

       (a) the lane is shared with the beats that DON'T talk. A 'watch' or a 'follow' fires
           armSocialBudget too, so a body idly tailing a walker burned the entire 90-150s
           conversation budget on a beat with no conversation in it. Split: a talking beat draws the
           CONVERSATION lane, a quiet one draws a much shorter QUIET lane (see armSocialBudget).
       (b) the kinds were TRIED in the order watch → huddle → follow → border, so whenever a
           neighbour happened to be working, the non-talking 'watch' won the race and (a) then shut
           the lane. The talking kinds are now tried FIRST (see maybeSocial).
       (c) SOCIAL_NEAR_RADIUS 5 is small against a real station: two agents at their own desks are
           usually further apart than five tiles, so the candidate set was empty on most re-decides
           and the roll was never even reached. 8 still means "in the same part of the room".
       (d) the hold was 3-7s. Even when it all lined up, the conversation was over before you looked
           at it. 9-20s is long enough to notice, watch, and record.

     What is NOT relaxed: the single live slot (G4), containment (G3), work-seizes-instantly (G2/K3),
     the shared calm budget (armBeat/G5) and the hard timeout. Still one thing at a time. */
  const SOCIAL_STATION_CD_MIN = 30000, SOCIAL_STATION_CD_MAX = 60000;    // CONVERSATION lane (huddle/border) — the rate governor for the beat Andrew actually wants to see
  const SOCIAL_QUIET_CD_MIN = 12000, SOCIAL_QUIET_CD_MAX = 25000;        // QUIET lane (watch/follow) — a beat with no conversation in it must not spend the conversation budget (W5a)
  const SOCIAL_HOLD_MIN = 9000, SOCIAL_HOLD_MAX = 20000;  // the face-each-other hold — long enough to READ as a conversation and be watched (W5d)
  const SOCIAL_HARD_MS = 55000;             // whole-encounter hard timeout — the slot ALWAYS frees by this (G4). Must exceed walk + SOCIAL_HOLD_MAX or the cap, not the hold, would end every talk.
  const SOCIAL_PAIR_CD_MIN = 75000, SOCIAL_PAIR_CD_MAX = 165000;   // per-pair cooldown so a duo never loops (K4) — still longer than the lane, so a 3-crew floor rotates partners rather than replaying one pair
  const SOCIAL_NEAR_RADIUS = 8;             // tiles — huddle/watch candidate proximity (within the observer's zone via neighborsOf). 5 was smaller than the distance between two desks (W5c).
  const SOCIAL_FOLLOW_MIN = 2, SOCIAL_FOLLOW_MAX = 4;   // half-follow distance (tiles) — bounded, never completes
  /* ---------- W5: A THIRD BODY CAN JOIN (2026-08-14) ----------
     "maybe even 3 of them just start communicating." A huddle was hard-wired to exactly two bodies
     (the slot carried aId/bId and nothing else). The slot now carries `ids` — the full participant
     list, aId/bId retained as its first two entries so every existing reader keeps working — and a
     huddle recruits a third eligible neighbour when one is standing there. Turn-taking generalises
     to N speakers by round-robin (myTurnN), so three bodies rotate the floor exactly the way two
     alternate: at most ONE mouth moving at any instant, which is the property that makes it read as
     a conversation rather than a crowd. A trio is deliberately the ceiling — four sprites cannot
     ring one tile without one of them talking to a back. */
  const SOCIAL_TRIO_CHANCE = 0.45;          // when a huddle has a third eligible body in reach, how often it becomes a trio
  const SOCIAL_MAX_PARTY = 3;               // hard ceiling on one encounter's participants
  /* Read-only selection counters. A trio needs FOUR things to line up (a huddle is planned at all, a
     second candidate survives both pair cooldowns, the roll passes, a third tile resolves) and when
     no trio appears in a live soak the interesting question is WHICH one failed — a rate this rare
     cannot be diagnosed by watching. Counters only; nothing here steers a decision. */
  const huddleStats = { planned: 0, candCounts: {}, noThirdCandidate: 0, trioRolled: 0, trioTileFail: 0, trioFired: 0 };
  /* ---------- W4: THEY TALK, AND THEY WAVE (2026-08-08) ----------
     A meeting between two agents used to be two sprites standing a tile apart, silent, motionless,
     for three to seven seconds. Read cold it is indistinguishable from two stuck pathfinds. Both
     halves of the fix are art the sets ALREADY ship and the engine already knew how to draw:

       TALKING — `b.speaking` swaps to the set's `talk` track (5 of 38 sets) or, on every other set,
       to a livelier bob + a 1px head bounce. That is enough to read as "these two are talking"
       without a single line of dialogue — which is the right register anyway: this station's beats
       are silent by design (curiositySay has been a no-op since the Thronglet pass), and the COMMS
       transcript is where words belong. TURN-TAKING is what sells it: the two must not flap in
       unison, so each derives its turn from the encounter's OWN start clock (socialBeat.startedAt,
       stamped once by the coordinator) and its own side of the pair (a === first speaker). Reading
       a shared READ-ONLY origin, not writing shared turn state, is what keeps K2 intact.

     (A greeting/parting WAVE was built here too and then removed — the only gesture art in the
     project is an arms-up stretch, and a stretch is not a wave. See the emote() note above.)

     Only the two-sided kinds (huddle/border) talk: a 'watch' subject is working and a 'follow'
     never completes, so neither is a conversation. */
  const TALK_SLOT_MS = 1700;                // one speaking turn + the beat of silence after it
  const TALK_SPEAK_MS = 1150;               // how much of a turn is actually mouth-moving
  const ACK_RADIUS = 2.4;                   // tiles — a passing acknowledgement is arm's length, not across the room
  const ACK_CD_MIN = 45000, ACK_CD_MAX = 90000;   // per-body: a wave is a greeting, not a tic

  /* armSocialBudget — the two station-level side-effects EVERY fired encounter must do, at ALL fire sites
     (startEncounter for huddle/border, and the one-sided planWatch/planFollow which set the slot inline):
     (1) armBeat — count it against the SHARED station calm budget so quirks stay quiet in its shadow (total
     station beat rate is preserved — G5), and (2) draw the dedicated social LANE cooldown so the encounter
     RATE is governed here, decoupled from the quirk-gate race. Kept as one helper so a new social beat can
     never forget one half (a lane-arm-without-armBeat would grow the total rate; the reverse would let
     social loop).

     W5a — WHICH lane depends on whether the beat is a CONVERSATION. The two are not interchangeable:
     'watch' (stand behind a working peer) and 'follow' (tail a walker and lose interest) are silent
     by construction — talkTurn refuses them — yet they used to draw the same 90-150s cooldown as a
     talk. On any floor where somebody is working, the silent kinds fire first and often, so the
     conversation Andrew wants to see was being rate-limited by beats that contain no conversation.
     They now draw the short QUIET lane; only a real exchange spends the conversation budget. */
  function isTalkKind(kind) { return kind === 'huddle' || kind === 'border'; }
  function armSocialBudget(now, kind) {
    armBeat(now);
    socialGateUntil = now + (isTalkKind(kind)
      ? U.irnd(SOCIAL_STATION_CD_MIN, SOCIAL_STATION_CD_MAX)
      : U.irnd(SOCIAL_QUIET_CD_MIN, SOCIAL_QUIET_CD_MAX));
  }

  /* ---- COMPANIONS (2026-08-16): agents drift toward the agents they actually work with ----

     Andrew's ask: "users will notice some agents around specific other agents frequently."
     The pull is real or it is nothing — every bond here is DERIVED by the sidecar from the durable
     run log (GET /api/agents/affinity: a shared run tree, or runs reached for in the same stretch
     of work) and never assigned here. So when the station reads as "those two are always together",
     that is a true statement about how the Commander works, not decoration. An agent pair the log
     can't vouch for has strength 0 and gets exactly the old uniform treatment.

     THE BIAS MUST NOT BECOME A LOCK. Two things keep the station from collapsing into fixed duos:
       (a) weight is 1 + BOND_PULL*strength, so a stranger's weight is never zero — every pair stays
           possible, best buds are just likelier. Variety is the feature; favouritism is the accent.
       (b) the per-pair cooldown still applies (shortened, floored), so even a top bond cannot loop.
     Both matter: without (a) the floor turns into disjoint cliques, and without (b) one pair would
     eat the station's whole conversation budget and the other agents would look dead. */
  let affinityPairs = new Map();            // "idA|idB" (sorted) -> strength 0..1. Empty until the poll answers.
  const BOND_PULL = 4;                      // a proven companion is ~4x likelier to be chosen than a stranger (weight 1 -> ~4.1 at the strongest bond seen on a real log)
  const BOND_CD_RELIEF = 0.55;              // best buds serve at most 55% off the per-pair cooldown, so they come back to each other sooner
  const BOND_CD_FLOOR = 45000;              // ...but never so soon that a duo could re-fire as the immediate next beat
  const BOND_TRIO_BONUS = 0.35;             // a third body bonded to BOTH others turns a pair into the friend GROUP more often ("sometimes groups of 3")

  /* the proven bond between two agents, 0 when the run log can't back one. 0 is "no bond" — it must
     never be read as a weak bond, which is why every consumer adds it to a baseline of 1. */
  function bondOf(aId, bId) {
    if (aId == null || bId == null) return 0;
    return affinityPairs.get(pairKey(aId, bId)) || 0;
  }

  /* BOND-WEIGHT-PURE-BEGIN — sliced out of THIS source and executed by test/agent-affinity-weight.test.js,
     so the shipped selection maths is under test rather than a copy of it. Keep it pure: no module state,
     no RNG, no DOM, no U.* — the bond lookup is INJECTED for exactly that reason.

     bondMean — mean bond from a candidate to EVERY anchor. One anchor = "who does this body gravitate
       to"; two anchors = "who belongs with this pair", which is what makes a trio read as a friend GROUP
       rather than a pair plus a bystander: a body bonded to only one of the two scores half as hard as
       one bonded to both.
     bondWeights — the selection weights. THE LOAD-BEARING PROPERTY IS THE `1 +`: a stranger's weight is
       1, never 0, so no pairing is ever impossible and the floor cannot fracture into fixed cliques.
       Bonds are an accent on a uniform draw, not a replacement for it. A future "optimisation" that
       drops the baseline to make favourites stronger would turn the station into disjoint duos — that
       is the regression this block is extracted to prevent. */
  function bondMean(anchorIds, id, bondLookup) {
    const ids = Array.isArray(anchorIds) ? anchorIds : [anchorIds];
    if (!ids.length) return 0;
    let sum = 0;
    for (const anchor of ids) sum += (bondLookup(anchor, id) || 0);
    return sum / ids.length;
  }
  function bondWeights(anchorIds, ids, bondLookup, pull) {
    return ids.map(id => 1 + pull * bondMean(anchorIds, id, bondLookup));
  }
  /* BOND-WEIGHT-PURE-END */

  /* weighted choice over `list` from the anchors' point of view. Falls back to U.pick's exact uniform
     behaviour whenever there is nothing to bias with (no graph yet), so an unreachable or empty
     affinity endpoint changes nothing at all about how the station behaves. */
  function pickByBond(anchorIds, list) {
    if (!Array.isArray(list) || list.length < 2) return list && list.length ? list[0] : null;
    if (!affinityPairs.size) return U.pick(list);
    const w = bondWeights(anchorIds, list.map(o => o && o.id), bondOf, BOND_PULL);
    let total = 0; for (const x of w) total += x;
    if (!(total > 0)) return U.pick(list);
    let r = Math.random() * total;
    for (let i = 0; i < list.length; i++) { r -= w[i]; if (r <= 0) return list[i]; }
    return list[list.length - 1];
  }

  /* GET /api/agents/affinity — refreshed slowly (the graph moves over days). Fail-quiet by design:
     any error keeps the last known graph rather than dropping to uniform mid-session, and a first
     failure just leaves the map empty, which IS the old behaviour. */
  function pollAffinity() {
    if (typeof fetch === 'undefined') return;
    try {
      fetch(apiUrl('/api/agents/affinity'), { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(d => {
          if (!d || !Array.isArray(d.pairs)) return;   // nothing answered — keep the last known graph
          const next = new Map();
          for (const p of d.pairs) {
            if (!p || p.a == null || p.b == null) continue;
            const s = Number(p.strength);
            if (Number.isFinite(s) && s > 0) next.set(pairKey(p.a, p.b), Math.min(1, s));
          }
          affinityPairs = next;
        })
        .catch(() => {});
    } catch (_) {}
  }

  // stable sorted-pair key for the per-pair cooldown map
  function pairKey(aId, bId) { return (String(aId) < String(bId)) ? (aId + '|' + bId) : (bId + '|' + aId); }
  function pairOnCd(aId, bId, now) { return now < (socialPairCd.get(pairKey(aId, bId)) || 0); }
  /* COMPANIONS: a bonded pair serves a SHORTER cooldown, so it comes back around to itself sooner.
     This half is not optional garnish — the base cooldown (75-165s) is deliberately longer than the
     conversation lane (30-60s) precisely so a duo can't repeat, which is a rotation force pulling
     exactly against the bond. Without this relief the weighted pick would keep choosing best buds
     and the cooldown would keep vetoing them. Floored so even the strongest bond can never re-fire
     as the immediate next beat — friendship, never a loop. */
  function armPairCd(aId, bId, now) {
    const base = U.irnd(SOCIAL_PAIR_CD_MIN, SOCIAL_PAIR_CD_MAX);
    const relief = 1 - BOND_CD_RELIEF * bondOf(aId, bId);
    socialPairCd.set(pairKey(aId, bId), now + Math.max(BOND_CD_FLOOR, Math.round(base * relief)));
  }

  // is body `b` a valid social participant right now? idle, placed, not chat-focused, not already in a beat.
  // Reuses bodyIsIdle (the Tier C read-only idle test) — so it excludes tasked/walking/mid-goal/mid-run bodies.
  function socialEligible(b, now) {
    if (!b || b.unplaced || b.social) return false;              // already in an encounter, or nobody
    if (b.gather || gathering) return false;                     // TIER E: the assembly owns the whole floor while it lasts — no ordinary huddle may start inside one, or pull a body out of the formation
    if (b.stilling) return false;                                // don't yank a deliberate stillness hold (eerie calm wins)
    if (chatHot(now) && b === chatFocusBody()) return false;     // chat-stare exclusion (D1): never recruit the HOT-focused body (cold focus = the body is living its life — fully eligible)
    return bodyIsIdle(b, now);                                   // idle, not tasked/walking/mid-goal (hero: activity idle; crew: summoned+free)
  }

  /* participantIds — the encounter's full roster. W5 added `ids` (2 for a pair, 3 for a trio); the
     `|| [aId, bId]` fallback is not defensive noise, it is the compatibility hinge: aId/bId remain
     the first two entries at every fire site, so a slot written by any older path still reads back
     as a complete roster here. Every teardown walks THIS list, never [a, b] — the whole point of a
     trio is that the third body must be released by the same code that releases the other two. */
  function participantIds(s) { return (s && s.ids && s.ids.length) ? s.ids : (s ? [s.aId, s.bId] : []); }
  function participantBodies(s) { return participantIds(s).map(bodyForAgent).filter(Boolean); }

  // free the whole encounter + clear EVERY participant's plan. Idempotent. Called on: hard timeout, partner-gone,
  // a participant seized by work, or a clean natural end. NEVER leaves the slot occupied (G4).
  function endEncounter(now, armCd) {
    const s = socialBeat; socialBeat = null;
    if (!s) return;
    for (const body of participantBodies(s)) {
      // W6 SAFETY, same shape as the pose below: the speech bubble dies WITH the encounter. A line
      // left hanging over a body that is no longer in a conversation is the same lie as a mouth
      // left moving at nobody — and unlike the pose it would keep asserting it for a full second.
      if (body) body.chatter = null;
      if (body?._acting?.duet) body._acting = null;
      // W4 SAFETY: the conversation pose is dropped for EVERY participant on ANY end, even one whose
      // plan was already torn down elsewhere (a seize clears .social first) — a body left mouth-moving
      // at nobody is exactly the kind of state this project calls a lie.
      if (body && !body.social) setTalking(body, false);
      if (!body || !body.social) continue;
      // W4: drop the conversation pose as the encounter ends. (The parting WAVE was removed with
      // the rest of the gesture-track misuse — see the emote() header: that art is a stretch.)
      setTalking(body, false);
      body.social = null;
      if (body.goal === 'social') { body.goal = null; body.state = 'idle'; body.pathPts = null; body.target = null; body.idleUntil = Math.max(body.idleUntil || 0, now + U.irnd(300, 900)); }
    }
    // arm the per-pair cooldown on any end (so a loop can't restart it). W5: a trio arms all THREE
    // pairs — otherwise the two bodies who happened not to be aId/bId would be free to re-huddle
    // instantly and the encounter would replay with the same faces.
    if (armCd !== false) {
      const ids = participantIds(s).filter(id => id != null);
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) armPairCd(ids[i], ids[j], now);
    }
  }

  // has the encounter been pulled apart (a participant seized by work / despawned / chat-focused)? ⇒ tear down so
  // the survivor releases (K3). READ-ONLY on the bodies. TWO-SIDED beats (huddle/border) give BOTH bodies a plan —
  // either losing its plan or being seized breaks it. ONE-SIDED beats (watch/follow) give only the OBSERVER (aId) a
  // plan; the passive subject (bId) just needs to still EXIST — a WATCH subject working / a FOLLOW subject walking is
  // the whole point, not a break. Chat-focus on either body breaks it (the Commander now owns that body's attention).
  function encounterBroken(now) {
    const s = socialBeat; if (!s) return true;
    const ids = participantIds(s);
    const bodies = ids.map(bodyForAgent);
    if (bodies.some(x => !x || x.unplaced)) return true;                   // a participant despawned
    const a = bodies[0];
    const oneSided = (s.kind === 'watch' || s.kind === 'follow');
    // the OBSERVER (aId, always ids[0]) always carries the plan — its loss/seizure always breaks the beat.
    if (typeof CrewLife !== 'undefined' && !oneSided) {
      for (const b of bodies) {
        if (b._addressed || b.goal !== 'social' || (b === agent ? activity !== 'idle' : b.workUntil > now)) return true;
      }
    }
    if (a.social == null) return true;                                     // observer's plan cleared out from under us
    if (a.working) return true;                                            // observer's crew run seized it
    if (a === agent && activity === 'task') return true;                   // observer (hero) got summoned
    if (chatHot(now)) { const f = chatFocusBody(); if (f && bodies.indexOf(f) >= 0) return true; }   // ANY participant pulled into a LIVE (hot) chat-stare — a cold focus doesn't seize, so it doesn't break the beat
    if (!oneSided) {
      // TWO-SIDED: every OTHER participant must also still be holding its own plan and not seized.
      // W5: this loop is what makes a trio safe — a third body that gets summoned tears the whole
      // encounter down on the very next tick rather than leaving two bodies talking at a gap where
      // somebody used to be. Work seizing instantly (G2/K3) outranks the conversation, always.
      for (let i = 1; i < bodies.length; i++) {
        const o = bodies[i];
        if (o.social == null) return true;
        if (o.working) return true;
        if (o === agent && activity === 'task') return true;
      }
    }
    return false;
  }

  /* startEncounter — THE ONE coordinator (K2). Assigns each body its OWN plan on `body.social` at initiation
     (this is the sanctioned cross-body write, done once, explicitly, here). Each plan is fully self-contained so
     per-tick stepSocial(self) mutates only self. Every walk target is zone-clamped to the MOVER's own zone (G3).
     Returns true iff an encounter was armed (⇒ caller should not fall through to a normal idle beat).

     W5: `extras` is an optional list of [{ body, plan }] for the third body of a trio. a and b stay
     the named pair so aId/bId keep their meaning for every existing reader (the source lock, the
     one-sided beats, the soak); the roster the teardown and the turn-taker walk is `ids`. Each body
     is given `partnerIds` — everyone ELSE in the encounter — so a body faces the group it is
     standing in rather than one arbitrarily-chosen member of it. */
  function startEncounter(a, b, kind, now, planA, planB, extras) {
    if (socialBeat) return false;                                         // G4: one live encounter station-wide
    const party = [{ body: a, plan: planA }, { body: b, plan: planB }].concat(extras || []).slice(0, SOCIAL_MAX_PARTY);
    const ids = party.map(p => p.body.id);
    if (typeof CrewLife !== 'undefined' && isTalkKind(kind)) {
      if (party.some(({ body }) => !body || body.unplaced || body.working || body._addressed || (body===agent ? !!awaitPrompt : crewIsAwaiting(body)) ||
          (body === agent ? activity !== 'idle' : body.workUntil > now))) return false;
      for (let i = 0; i < party.length; i++) {
        const {body, plan} = party[i];
        plan._seat = i; plan._index = 0;
        body._acting = null; body.glance = null;
      }
    }
    for (const { body, plan } of party) {
      body.social = plan;
      plan.kind = kind;
      plan.partnerId = (body === a) ? b.id : a.id;                        // the one named partner (kept: the one-sided beats and older readers use it)
      plan.partnerIds = ids.filter(id => id !== body.id);                 // everyone else — what facePartner actually aims at
      body.goal = 'social';
      // drop any in-flight idle state so the social plan owns each body cleanly (does NOT touch working/task — those
      // paths are excluded by socialEligible, so every member of the party is genuinely idle here).
      body.stilling = false; body.usingProp = null; body.sitting = false; body.pauseUntil = 0; body.pauseLook = null; body.studyKey = null;
    }
    socialBeat = { kind, aId: a.id, bId: b.id, until: now + SOCIAL_HARD_MS, startedAt: now, ids: ids };   // startedAt: the ONE clock every turn-taker reads (see talkTurn)
    armSocialBudget(now, kind);                                           // G5 shared-gate arm + the CONVERSATION lane draw (total calm preserved; rate governed by the lane)
    return true;
  }

  /* stepSocial — per-tick stepper for the CURRENT body (self) while self.goal === 'social'. Mutates ONLY self
     (self.social, self position/facing via the existing walk/arrive machinery) and reads the partner READ-ONLY
     (position/tile only). Phases per plan:
       plan = { phase:'walk'|'hold', tx,ty, faceTile:{x,y}|'partner', until, followLeft }
     'walk': path toward (tx,ty) (already zone-clamped at plan time; re-derive path via setPathTo, reusing the
             existing pather). On arrival → face the target and enter 'hold'. For 'follow', decrement followLeft
             and re-target the next step toward the (still-moving) partner, zone-clamped; when followLeft hits 0 or
             the partner stops/leaves the zone, it just STOPS (never completes).
     'hold': stand still, face the partner (or the fixed faceTile), until `plan.until`; then the encounter ends.
     The whole-encounter hard timeout + the partner-broken check are enforced by the caller (stepSocialGuard) BEFORE
     this runs, so stepSocial only handles the happy path. Determinism: U.* only. */
  function stepSocial(now) {
    const pl = self.social; if (!pl) return;
    // face resolution
    /* W5: face the GROUP, not one nominated member of it. With two bodies the centroid of "everyone
       else" IS the partner, so a pair is unchanged; with three it is the point between the other two,
       which is what standing in a circle looks like. Falls back to the single partnerId so the
       one-sided beats (watch/follow), which never carry partnerIds, keep their exact behaviour. */
    const facePartner = () => {
      const others = (pl.partnerIds || [pl.partnerId]).map(bodyForAgent).filter(p => p && !p.unplaced);
      if (!others.length) return;
      let sx = 0, sy = 0;
      for (const p of others) { sx += p.px; sy += p.py; }
      self.dir = dirToward(self.px, self.py, sx / others.length, sy / others.length);
    };
    if (pl.phase === 'walk') {
      if (self.state === 'walk' || self.target) return;   // still walking — the walk machinery in tick/crewEngineStep drives it
      const cur = tileOf(self.px, self.py);
      if (pl.kind === 'follow') {
        // half-follow: take bounded steps toward the (moving) partner, zone-clamped; NEVER complete.
        const p = bodyForAgent(pl.partnerId);
        if (!p || (pl.followLeft || 0) <= 0) { enterHold(now, pl); return; }          // lost interest / budget spent / partner gone → stop + a brief stare, then end
        const zone = zoneFor(self);
        const pt = tileOf(p.px, p.py);
        const stepX = Math.sign(pt.x - cur.x), stepY = Math.sign(pt.y - cur.y);       // one tile toward the partner's CURRENT tile
        let stepped = false;
        for (const [dx, dy] of [[stepX, stepY], [stepX, 0], [0, stepY]]) {
          if (!dx && !dy) continue;
          const tx = cur.x + dx, ty = cur.y + dy;
          if (tileInZone(zone, tx, ty) && geo.walkable(tx, ty, blocked) && setPathTo({ x: tx, y: ty })) {
            pl.tx = tx; pl.ty = ty; pl.followLeft = (pl.followLeft || 0) - 1; self.goal = 'social'; stepped = true; break;
          }
        }
        if (!stepped) enterHold(now, pl);                                             // can't advance in-zone → stop where it is
        return;
      }
      // huddle / watch / border: a single fixed walk target. `started` distinguishes "not yet en route" (→ path to
      // it) from "arrived / path exhausted" (→ hold). Without it, a freshly-armed plan with no path would read as
      // "already arrived" on tick 1 and hold in place without ever walking.
      if (cur.x === pl.tx && cur.y === pl.ty) { enterHold(now, pl); return; }         // standing on it already → hold
      if (pl.started) { enterHold(now, pl); return; }                                 // was en route, now stopped (arrived or path ran out) → hold where it is
      if (setPathTo({ x: pl.tx, y: pl.ty })) { pl.started = true; self.goal = 'social'; }   // begin the walk (path set → walk block advances it next)
      else enterHold(now, pl);                                                        // unreachable → hold in place (never strand the slot)
      return;
    }
    if (pl.phase === 'hold') {
      self.state = 'idle'; self.sitting = false;
      if (typeof CrewLife !== 'undefined' && isTalkKind(pl.kind) && socialBeat) {
        if (!socialBeat.exchange) return;  // only the early arrivals are standing here
        if (deckLife.playExchange(self, now, pl, socialBeat)) endEncounter(now);
        return;
      }
      if (pl.faceTile === 'partner') facePartner();
      else if (pl.faceTile) self.dir = dirToward(self.px, self.py, (pl.faceTile.x + 0.5) * T, (pl.faceTile.y + 0.5) * T);
      talkTurn(self, now, pl);                                                        // W4: take (or yield) this body's turn in the exchange
      // W5: measure from the LAST arrival (see enterHold) so a late third body is not cut out of the
      // conversation it just walked into. Falls back to this body's own arrival when the slot carries
      // no mark (a one-sided beat, or a slot torn down under us this tick).
      const holdFrom = (socialBeat && socialBeat.lastArrivalAt) || pl.holdAt || 0;
      if (now >= holdFrom + (pl.holdLen || 0)) endEncounter(now);                     // natural end → free the slot + arm the pair cooldowns
    }
  }
  /* W4/W5 — one body's turn in a talking encounter (2 or 3 participants). Every body reads the SAME
     encounter clock and its OWN seat in the roster, so they take turns without any of them writing to
     the others or to shared turn state (K2). A body only mouth-moves for the first TALK_SPEAK_MS of
     its own slot, so there is a real beat of silence between turns — the pause is what makes it read
     as listening rather than as sprites vibrating. */
  /* The turn phase MUST come from the ENCOUNTER's clock (socialBeat.startedAt), not from each
     body's own arrival. Each body stamps pl.holdAt when IT settles, and the two rarely arrive
     together — the first live soak caught them 2s apart, which put both of them in "slot 0" and
     printed a sample with BOTH bodies talking. `holdAt` still gates whether this body has arrived
     at all; the shared origin is what makes the two alternate. */
  function talkTurn(b, now, pl) {
    if (!b || !pl) return;
    if (!isTalkKind(pl.kind) || !socialBeat || !socialBeat.startedAt || !pl.holdAt) { setTalking(b, false); return; }
    /* W5: the body's SEAT in the roster replaces "am I the first speaker", and the roster length
       replaces the hard-coded 2. Both come from the slot, which is written once by the coordinator
       and only ever READ here — the property that keeps this K2-clean (no body writes another's
       turn state) survives the generalisation unchanged. An id missing from the roster (a torn-down
       encounter racing this tick) yields -1, which myTurnN answers with silence rather than a lie. */
    const ids = participantIds(socialBeat);
    setTalking(b, myTurnN(now - socialBeat.startedAt, ids.indexOf(b.id), ids.length, TALK_SLOT_MS, TALK_SPEAK_MS));
  }
  /* TALK-TURN-PURE-BEGIN — the turn-taking decision, extracted PURE (arguments only; no module
     state, no RNG, no clock, no DOM) so the alternation is unit-testable headlessly. WHY headless:
     an encounter is rare, tick-driven and needs two bodies to meet, so "do they take turns rather
     than flap in unison" is not something a live soak can assert at every millisecond — but it is
     the one property that decides whether this reads as a conversation.

     myTurnN — the N-speaker form (W5, so three bodies can hold one conversation):
       elapsed  ms since the ENCOUNTER started (every participant reads the SAME clock)
       idx / n  this body's seat in the roster, and how many seats there are. The seat is the ONLY
                thing that distinguishes one participant from another — no shared mutable turn
                state, so no body ever writes another's turn (K2). Out-of-roster ⇒ silent.
       slotMs   one turn + the silence after it · speakMs how much of the turn is mouth-moving
     Round-robin on the slot index means exactly one seat holds the floor at a time for ANY n, which
     is the property that scales: with three bodies the risk is not silence, it is a crowd all
     mouthing at once, and `% n` makes that unrepresentable rather than merely unlikely.

     myTurn is the n=2 case (idx 0 = the pair's FIRST speaker, socialBeat.aId) kept as a named
     function: it is the shape test/talk-turn.test.js sweeps, and a pair must stay byte-identical
     to the W4 behaviour that was tuned and shipped.

     The gap (slotMs - speakMs) is load-bearing: without it the speakers swap instantly and it reads
     as sprites vibrating rather than one listening while another speaks. */
  function myTurnN(elapsed, idx, n, slotMs, speakMs) {
    if (!(elapsed >= 0) || !(slotMs > 0) || !(n > 0)) return false;
    if (!(idx >= 0) || idx >= n) return false;              // not in the roster ⇒ silent (never guess a turn)
    const mine = (Math.floor(elapsed / slotMs) % n) === idx;
    return mine && (elapsed % slotMs) < speakMs;
  }
  function myTurn(elapsed, first, slotMs, speakMs) {
    return myTurnN(elapsed, first ? 0 : 1, 2, slotMs, speakMs);
  }
  /* TALK-TURN-PURE-END */

  /* ---------- W6: THE STATION HAS ITS OWN TONGUE (2026-08-16) ----------
     Two sprites mouthing at each other only read as "a conversation" if you already know the
     rule. Andrew asked for the missing half — a speech bubble over whoever holds the floor,
     carrying "language that can't be transcripted".

     THE UNREADABILITY IS THE HONEST PART, NOT A GAG. A social beat is ambient station LIFE, not
     a harness event: no message crossed the bus, no run happened, nothing was actually said. A
     bubble of English would therefore be the app asserting content it cannot prove — the exact
     class of lie this project bans everywhere else. A script that is not a language asserts
     only what IS true: these two are talking to each other, right now. WORDS live in COMMS.

     So the glyphs are not text and never can be: no font, no codepoint, no string anywhere on
     the path. A rune is a list of strokes on a 4x6 lattice, painted as pixel rects. It cannot
     be copied, pasted, translated or screen-read, because there is nothing there to copy. (Two
     more reasons it has to be geometry and not characters: VT323 ships no symbol glyphs, so any
     exotic codepoint silently falls back to a different font at a different advance — see the
     icon-vocabulary measurements — and drawn rects stay pixel-crisp at every zoom, which a
     scaled glyph font does not.)

     DIALECT: the rune subset a body draws from is seeded off its own id, so one agent's speech
     looks consistently unlike another's and a trio reads as three speakers rather than one
     noise source. */
  /* GLYPH-SPEECH-PURE-BEGIN — the tongue itself, extracted PURE (arguments only; no module
     state, no ambient RNG, no clock, no DOM) so the alphabet and the phrase builder are
     testable headlessly, the way the turn-taking above is. The invariants that matter:
       • a rune is GEOMETRY, never a character — nothing on this path can be transcribed
       • every stroke stays inside its own cell, so a glyph can never paint over its neighbour
       • strokes are horizontal / vertical / true 45° ONLY (any other slope is a fuzzy staircase
         at 1px, and this is pixel art)
       • one seed ⇒ one phrase, always — a line is rolled once per turn and must not shimmer */
  const RUNE_W = 3, RUNE_H = 5;              // lattice EXTENT: points 0..3 across, 0..5 down (a 4x6 cell)
  // An angular technical script: spines with marks, a few closed forms. Each rune is a list of
  // [x1,y1,x2,y2] strokes. Kept deliberately small — a 40-glyph alphabet reads as noise, ~18
  // repeats often enough that the eye starts to believe it could be read.
  const RUNES = [
    [[1, 0, 1, 5], [1, 0, 3, 0]],                              // spine, crowned
    [[1, 0, 1, 5], [1, 2, 3, 2]],                              // spine, waisted
    [[1, 0, 1, 5], [1, 1, 3, 1], [1, 3, 3, 3]],                // ladder
    [[1, 0, 1, 5], [1, 3, 3, 1]],                              // rising stroke
    [[1, 0, 1, 5], [1, 2, 3, 4]],                              // falling stroke
    [[1, 0, 1, 5], [1, 5, 3, 5], [3, 3, 3, 5]],                // footed hook
    [[1, 0, 1, 5], [0, 2, 3, 2]],                              // full cross
    [[0, 1, 3, 1], [0, 4, 3, 4], [0, 1, 0, 4], [3, 1, 3, 4]],  // closed cell
    [[0, 3, 1, 2], [1, 2, 2, 3], [0, 5, 3, 5]],                // chevron on a bar
    [[0, 0, 0, 5], [3, 0, 3, 5], [0, 2, 3, 2]],                // bridged pair
    [[1, 0, 1, 5], [0, 1, 1, 0], [1, 0, 2, 1]],                // arrowed spine
    [[0, 5, 3, 2], [1, 1, 3, 1]],                              // barred diagonal
    [[0, 0, 3, 0], [3, 0, 1, 2], [1, 2, 1, 5]],                // switchback
    [[2, 0, 2, 5], [0, 0, 2, 0], [0, 0, 0, 2]],                // left hook
    [[0, 1, 3, 1], [0, 3, 3, 3], [1, 1, 1, 5]],                // stacked bars
    [[0, 3, 2, 1], [2, 1, 3, 2], [3, 2, 1, 4], [1, 4, 0, 3]],  // lens
    [[1, 0, 1, 5], [2, 1, 3, 1], [2, 3, 3, 3], [2, 5, 3, 5]],  // comb
    [[0, 1, 2, 1], [0, 1, 0, 4], [0, 4, 2, 4], [2, 4, 3, 5]]   // tailed cup
  ];
  const DIALECT_SIZE = 9;                                      // how many of the 18 any one speaker uses
  const PHRASE_WORDS_MIN = 1, PHRASE_WORDS_MAX = 3;
  const WORD_RUNES_MIN = 2, WORD_RUNES_MAX = 4;
  /* xorshift32 — a SEEDED stream, so the same turn always yields the same line (Math.random here
     would re-roll the phrase every frame and the bubble would shimmer instead of speak).

     The seed is FINALISED (murmur3 fmix32) before it becomes state. Raw xorshift seeded with a
     small or sequential integer has a strongly correlated FIRST output — measured: 2000 nearby
     seeds every one of which opened below 1/3, so every phrase came out exactly one word long.
     The bug is invisible in the shipped call (U.hash is already an avalanche) and obvious the
     moment anything else seeds it, which is precisely the kind of latent trap worth killing. */
  function glyphRnd(seed) {
    let s = (seed >>> 0) || 0x9e3779b9;
    s ^= s >>> 16; s = Math.imul(s, 0x85ebca6b) >>> 0;
    s ^= s >>> 13; s = Math.imul(s, 0xc2b2ae35) >>> 0;
    s ^= s >>> 16; s = (s >>> 0) || 0x9e3779b9;
    return function () { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  }
  // a speaker's own alphabet: a stable shuffled subset of the runes, chosen by its id
  function glyphDialect(seed) {
    const pool = [];
    for (let i = 0; i < RUNES.length; i++) pool.push(i);
    const r = glyphRnd((seed >>> 0) ^ 0x5bf03635);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1)), t = pool[i];
      pool[i] = pool[j]; pool[j] = t;
    }
    return pool.slice(0, DIALECT_SIZE).sort(function (a, b) { return a - b; });
  }
  /* WHEN A TURN'S BUBBLE MUST BE GONE — derived from the TURN, never from when the speaker
     happened to start.

     THE BUG THIS EXISTS TO KILL (found by running the live probe five times, not once; the fifth
     run showed two bubbles up together). A bubble used to live a fixed 1410ms from its own stamp.
     That is correct only for a body that starts speaking exactly on its slot boundary. A body
     that ARRIVES LATE joins its turn already in progress — myTurnN puts it straight on the floor
     mid-slot — so its bubble was still fading 500ms into the NEXT speaker's turn, and two mouths
     appeared to be talking at once. Exactly the shape of the W5 hold-clock defect one section
     up: a per-body clock where the encounter's own clock was the truth.

     So the window is anchored to the SLOT: whichever body holds turn k, its bubble is gone at
     k*slot + speak + fade — the instant the mouth stops, plus the fade. Late joiners get a
     shorter bubble, which is right: their turn really is nearly over. Two consecutive windows
     cannot overlap as long as speak + fade <= slot, which is a property of the tuning and is
     locked as such in test/glyph-speech.test.js. */
  function chatterWindow(startedAt, elapsed, slotMs, speakMs, fadeMs) {
    const turn = Math.floor(Math.max(0, elapsed) / slotMs);
    return { turn: turn, until: startedAt + turn * slotMs + speakMs + fadeMs };
  }
  // one utterance: a few short words, all drawn from the speaker's own dialect
  function glyphPhrase(seed, dialect) {
    if (!dialect || !dialect.length) return [];
    const r = glyphRnd(seed);
    const nw = PHRASE_WORDS_MIN + Math.floor(r() * (PHRASE_WORDS_MAX - PHRASE_WORDS_MIN + 1));
    const out = [];
    for (let w = 0; w < nw; w++) {
      const nr = WORD_RUNES_MIN + Math.floor(r() * (WORD_RUNES_MAX - WORD_RUNES_MIN + 1));
      const word = [];
      for (let i = 0; i < nr; i++) word.push(dialect[Math.floor(r() * dialect.length)]);
      out.push(word);
    }
    return out;
  }
  /* GLYPH-SPEECH-PURE-END */

  const CHATTER_FADE_MS = 260;                          // the bubble's fade-out tail
  const CHATTER_MS = TALK_SPEAK_MS + CHATTER_FADE_MS;   // it lives exactly as long as the mouth moves, plus that tail
  const glyphDialects = new Map();                      // agent id -> its rune subset (stable for the session)
  function dialectFor(b) {
    const id = String(b.id == null ? (b.agentId || 'agent') : b.id);
    let d = glyphDialects.get(id);
    if (!d) { d = glyphDialect(U.hash(id)); glyphDialects.set(id, d); }
    return d;
  }
  /* Roll THIS turn's line — once, on the rising edge of the body's turn, never in the draw path.
     Refuses any body that is not actually in a two-sided conversation: a 'watch'/'follow' beat is
     silent by construction and a bubble over one would claim a talk that isn't happening.

     ⛔ THE SEED IS THE TURN'S ABSOLUTE INSTANT, NOT ITS INDEX. `w.turn` counts from the start of
     the ENCOUNTER, so it resets to 0 every time — seeding on (id, turn) made every agent replay
     the identical script in every conversation it ever had: same opening line, same second line,
     for the life of the station. `w.until` is an absolute clock deadline, so it identifies THIS
     turn of THIS encounter and nothing else, which is what makes a fresh conversation a fresh
     one. It is still fully deterministic — same encounter, same turn, same line — so the phrase
     holds still for as long as it is on screen, which is the property that matters for the draw.

     What deliberately does NOT vary is the speaker's DIALECT (dialectFor): an agent keeps its own
     9 runes for life, so it sounds like itself and a trio reads as three voices rather than one
     noise source. Varying that too would make the whole floor read as static. */
  function startChatter(b) {
    if (!b || !b.social || !isTalkKind(b.social.kind) || !socialBeat || !socialBeat.startedAt) { if (b) b.chatter = null; return; }
    if (b.social._line) { b.chatter = b.social._line; b.social._line = null; return; }
    const w = chatterWindow(socialBeat.startedAt, fnow - socialBeat.startedAt, TALK_SLOT_MS, TALK_SPEAK_MS, CHATTER_FADE_MS);
    b.chatter = { at: fnow, until: w.until, words: glyphPhrase(U.hash(String(b.id) + '@' + Math.round(w.until)), dialectFor(b)) };
  }
  // `talking` is the world's own reason for the speaking pose; the hero ORs it with Voice in
  // drawAgent (which recomputes `speaking` every frame), crew carry it directly.
  function setTalking(b, on) {
    if (!b) return;
    const rising = !!on && !b.talking;
    b.talking = !!on;
    if (b !== agent) b.speaking = !!on;
    if (rising) startChatter(b);   // W6: this turn's line is rolled HERE, once — see startChatter
  }
  /* Enter the face-each-other hold (varied duration). Each body enters its own hold independently as
     it arrives.

     W5 — THE CLOCK RUNS FROM THE LAST ARRIVAL, NOT THE FIRST. This used to end the encounter as soon
     as ANY participant reached its own `until`, which was survivable with two bodies (they arrive
     seconds apart, and the loser still got most of the exchange) but is a real defect with three:
     the live probe caught a run where the third body was still walking when the first one's timer
     expired, so it reached the huddle and got ZERO turns — the encounter it had been recruited into
     ended in its face. Stamping the latest arrival on the SLOT and measuring from there means a late
     arrival extends the conversation rather than being cut out of it.

     Bounded on both sides, so this cannot hang: it can only ever push the end LATER, and
     SOCIAL_HARD_MS still ends everything regardless (stepSocialGuard). A body that never arrives at
     all never stamps, so the ones who did arrive still finish on time — the encounter is not held
     hostage by a body that cannot reach it. Writing this one monotonic timestamp on the station slot
     is not a K2 break: K2 forbids a body writing ANOTHER BODY's state, and the slot is already
     coordinator-owned (startEncounter writes it, endEncounter clears it). */
  function enterHold(now, pl) {
    pl.phase = 'hold';
    pl.holdLen = U.irnd(SOCIAL_HOLD_MIN, SOCIAL_HOLD_MAX);
    pl.until = now + pl.holdLen;                        // kept: the per-body deadline older readers expect
    pl.holdAt = now;                                    // W4: THIS body has arrived (the turn PHASE comes from socialBeat.startedAt — see talkTurn)
    if (socialBeat) socialBeat.lastArrivalAt = Math.max(socialBeat.lastArrivalAt || 0, now);   // W5: the shared "everyone who is coming is here" mark
    self.pathPts = null; self.target = null; self.state = 'idle'; self.goal = 'social';
    if (typeof CrewLife !== 'undefined' && socialBeat && isTalkKind(pl.kind)) {
      const s = socialBeat, partner = bodyForAgent(pl.partnerId);
      if (partner) self.dir = dirToward(self.px, self.py, partner.px, partner.py);
      s.arrived = (s.arrived || 0) + 1;
      if (s.arrived === s.ids.length) {
        s.exchange = deckLife.crewExchange(s, now);
        if (!s.exchange) endEncounter(now);
      }
    }
    // (The GREETING wave that used to fire here is gone with the rest of the gesture-track misuse:
    // the only such art in the project is an arms-up stretch, and a stretch is not a wave. What
    // remains is what the bodies actually do — turn to face each other and take turns.)
  }

  /* stepSocialGuard — called every tick for a body whose goal==='social', BEFORE stepSocial. Enforces the two
     global safety nets: (1) whole-encounter hard timeout (G4 — the slot frees no matter what), and (2) the
     partner-broken check (K3 — if the OTHER party was seized/despawned/chat-focused, the survivor releases now
     rather than waiting forever at a rendezvous). Returns true if it handled (ended) the beat this tick. */
  function stepSocialGuard(now) {
    if (!socialBeat) { setTalking(self, false); if (self.social) { self.social = null; if (self.goal === 'social') { self.goal = null; self.state = 'idle'; self.idleUntil = now + 300; } } return true; }
    if (now >= socialBeat.until || encounterBroken(now)) { endEncounter(now); return true; }
    return false;
  }

  /* maybeSocial — SELECTION hook, called from decideIdle at the existing idle cadence with self = the deciding
     idle body (K4: never triggered by observing another encounter — only off neighborsOf at re-decide time). Rolls
     (SOCIAL_SEL_ROLL) and only when: the station gate is open (crewBeatDamp — shared G5 budget), no encounter
     is live (G4), self is eligible, and a concrete candidate pair exists. Tries the beats in PRIORITY order (see
     the W5b note below); the first that assembles a zone-legal plan wins. reduceMotion → no walking beats
     (degrade to Tier C: return false, let the normal gaze life run). Returns true iff an encounter was started
     (⇒ decideIdle stops).
     NOTE the roll is NOT the rate governor — the lane cooldown is. The roll only decides how quickly an
     already-open lane gets spent, which is why raising it does not multiply the encounter count. */
  function maybeSocial(now) {
    if (typeof CrewLife !== 'undefined' && floorLiveAt && now - floorLiveAt < 6500)return false;
    if (reduceMotion()) return false;                                    // reduceMotion: no walking social beats (Tier C glances only)
    if (socialBeat) return false;                                        // G4: one live encounter
    if (chaseId != null) return false;                                   // TIER D · D4: mutual exclusion — no social beat while THE CHASE is live (one noticeable station-level thing at a time, from EITHER body's decideIdle)
    if (self.social) return false;                                       // already in one (defensive)
    if (!socialEligible(self, now)) return false;
    if (now < socialGateUntil) return false;                             // TIER D · D3 LANE: social has its OWN station cooldown (W5: conversation 30-60s, silent beats 12-25s) — decoupled from the quirk-gate race so the RATE is governed here, not by whoever wins the shared gate. RNG-free (N=1 parity preserved). A fired encounter STILL arms the shared gate (armBeat) so total station calm holds.
    // in-sight SAME-ZONE neighbors (Tier C read-only scan) + whether ANY other placed body exists (adjacent-zone
    // border candidates aren't same-zone, so the border precheck scans allBodies). CRITICAL N=1 PARITY (hunt 6):
    // the U.chance roll is gated BEHIND candidate existence — a solo floor (no other body) returns here BEFORE the
    // roll, so it consumes ZERO extra RNG draws and stays byte-identical to pre-D3 (U.* are independent Math.random
    // wrappers, so a skipped draw shifts nothing). No candidate ⇒ no roll ⇒ provable no-op.
    const near = neighborsOf(self, SOCIAL_NEAR_RADIUS);
    const anyOther = allBodies().some(b => b !== self && !b.unplaced);   // is there any OTHER placed body at all (border candidates aren't same-zone)?
    if (!near.length && !anyOther) return false;                         // no same-zone neighbor AND no other placed body → not a candidate; skip the roll (N=1 parity: solo floor never rolls)
    if (!U.chance(SOCIAL_SEL_ROLL)) return false;                        // only reached when a real candidate could exist
    /* ORDER MATTERS, AND IT USED TO BE BACKWARDS (W5b). The kinds are tried in sequence and the first
       that assembles a legal plan wins the single slot — so the order is a PRIORITY, not a list. It
       ran watch → huddle → follow → border, which put the two SILENT kinds ahead of the conversation:
       on any floor where somebody was working, 'watch' won the race almost every time, and (before
       W5a split the lanes) it then shut the social lane for minutes on a beat with no talking in it.
       The talking kinds now go first. The silent ones still happen — they are the fallback when there
       is nobody to actually talk to, which is exactly what they should be. */
    // 1) HUDDLE: eligible same-zone idle neighbours → converge and talk (a trio if a third is in reach).
    const idleCands = near.filter(o => socialEligible(o, now) && !pairOnCd(self.id, o.id, now));
    if (idleCands.length && planHuddle(self, idleCands, now)) return true;
    // 2) BORDER MEETING: an eligible idle body in an ADJACENT zone with a shared edge → meet at the border and talk.
    if (planBorderMeeting(self, now)) return true;
    // 3) WATCH-A-PEER-WORK (silent): a WORKING neighbor in my zone → stand ~2 tiles behind it, face its desk.
    for (const w of near) {
      if (!(w.working)) continue;
      if (pairOnCd(self.id, w.id, now)) continue;
      if (planWatch(self, w, now)) return true;
    }
    // 4) HALF-FOLLOW (silent): a WALKING body passing nearby (may be tasked/idle-walking) → half-follow its path.
    for (const w of near) {
      if (w.state !== 'walk') continue;
      if (pairOnCd(self.id, w.id, now)) continue;
      if (planFollow(self, w, now)) return true;
    }
    return false;
  }

  // ---- per-kind plan builders (each returns true iff it armed a zone-legal encounter) ----

  /* HUDDLE: pick a walkable in-zone tile for each body that is ADJACENT to the others' approach, so they end up
     facing one another a tile apart. Simplest robust form: each walks to a tile near the midpoint, inside its
     OWN zone. We resolve concrete tiles so every plan is fixed at initiation (K2 — no mid-tick partner reads for
     the target).

     W5 — `cands` is now the whole eligible neighbour LIST, not one pre-picked body, because the third
     body of a trio has to be chosen HERE: only this function knows whether a legal third tile exists,
     and a recruit that cannot be given a tile must not be recruited at all. Order of business:
       1. pick the partner (unchanged: one uniform pick over the candidates)
       2. resolve the pair's two tiles — if that fails there is no huddle at all, trio or not
       3. only then roll for a third, and only among candidates that are ALSO eligible with the partner
          (pair cooldown both ways) and can be given a third distinct tile in their OWN zone
     Failing the third is never fatal: it falls back to the pair that was already legal. This ordering
     is what stops the trio from being able to COST encounters — the feature can only ever add a body
     to a huddle that was going to happen anyway. */
  function planHuddle(a, cands, now, forceTrio) {
    const list = Array.isArray(cands) ? cands : [cands];
    if (!list.length) return false;
    huddleStats.planned++;
    huddleStats.candCounts[list.length] = (huddleStats.candCounts[list.length] || 0) + 1;
    // COMPANIONS: the partner is drawn with a pull toward `a`'s proven companions (was a uniform
    // U.pick). Every candidate keeps a non-zero weight, so this shifts WHO tends to be picked over
    // many encounters without ever making a pairing impossible.
    const b = pickByBond(a.id, list);
    if (!b) return false;
    const zA = zoneFor(a), zB = zoneFor(b);
    const ca = tileOf(a.px, a.py), cb = tileOf(b.px, b.py);
    const mx = Math.round((ca.x + cb.x) / 2), my = Math.round((ca.y + cb.y) / 2);
    // A passing exchange can begin where they already are. Otherwise
    // prefer lateral spacing over stacking the helmets on a vertical axis.
    const close = typeof CrewLife !== 'undefined' && Math.abs(ca.x - cb.x) >= 1 && Math.abs(ca.x - cb.x) <= 2 &&
      Math.abs(ca.y - cb.y) <= 1 && tileInZone(zA, ca.x, ca.y) && tileInZone(zB, cb.x, cb.y) &&
      geo.walkable(ca.x, ca.y, blocked) && geo.walkable(cb.x, cb.y, blocked);
    const ta = close ? ca : nearestWalkableInZone(zA, mx, my, ca, 4);
    if (!ta) return false;
    // b aims for a tile adjacent to a's target, still in b's own zone (so they end up ~1 tile apart, facing)
    let tb = close ? cb : null;
    if (typeof CrewLife !== 'undefined' && !tb) {
      const sign = cb.x >= ca.x ? 1 : -1;
      for (const dx of [sign * 2, sign, -sign]) {
        const x = ta.x + dx, y = ta.y;
        if (Math.abs(dx) === 2 && !geo.walkable(ta.x + sign, y, blocked)) continue;
        if (tileInZone(zB, x, y) && geo.walkable(x, y, blocked) && losClear(ta.x, ta.y, x, y)) {
          tb = {x, y}; break;
        }
      }
    }
    if (!tb) tb = nearestWalkableInZone(zB, ta.x, ta.y, cb, 4, ta);   // exclude a's exact tile
    if (!tb) return false;
    // ...and the two meeting tiles must SEE each other (2026-08-17). Each tile is resolved inside its own
    // body's zone, so when the pair straddles a room boundary the "adjacent" tiles can land on opposite
    // sides of the wall — a huddle held through the plaster. No sightline, no huddle.
    if (!losClear(ta.x, ta.y, tb.x, tb.y)) return false;
    const planA = { phase: 'walk', tx: ta.x, ty: ta.y, faceTile: 'partner' };
    const planB = { phase: 'walk', tx: tb.x, ty: tb.y, faceTile: 'partner' };
    // ---- the third body (W5) ----
    const extras = [];
    const rest = list.filter(o => o !== b && !pairOnCd(b.id, o.id, now));
    if (!rest.length) huddleStats.noThirdCandidate++;
    // COMPANIONS: a candidate bonded to BOTH bodies makes the trio likelier to fire, and is likelier
    // to be the one recruited — so the groups of three that form are the friend group, not a random
    // third. The bonus rides the existing roll (it can only ADD trios, never cost the pair a huddle).
    let bestGroupBond = 0;
    for (const o of rest) bestGroupBond = Math.max(bestGroupBond, bondMean([a.id, b.id], o && o.id, bondOf));
    if (rest.length && (forceTrio || U.chance(SOCIAL_TRIO_CHANCE + BOND_TRIO_BONUS * bestGroupBond))) {
      huddleStats.trioRolled++;
      const c = pickByBond([a.id, b.id], rest);
      const cc = tileOf(c.px, c.py);
      // a third tile near the SAME meeting point, in c's own zone (G3), distinct from both taken tiles.
      if(typeof CrewLife !== 'undefined' && ta.y===tb.y){
        const zone=zoneFor(c),x=Math.round((ta.x+tb.x)/2);
        for(const dy of [-2,2,-1,1]){
          const y=ta.y+dy;
          if(tileInZone(zone,x,y) && geo.walkable(x,y,blocked) && losClear(x,y,ta.x,ta.y) && losClear(x,y,tb.x,tb.y)){
            extras.push({ body: c, plan: { phase: 'walk', tx:x, ty:y, faceTile:'partner' } });
            break;
          }
        }
      }
      if (!extras.length) {
        const tc = nearestWalkableInZone(zoneFor(c), ta.x, ta.y, cc, 4, ta, tb);
        // the third body has to see BOTH of the other two — a trio round a corner is one body talking to a wall
        if (tc && losClear(tc.x, tc.y, ta.x, ta.y) && losClear(tc.x, tc.y, tb.x, tb.y)) extras.push({ body: c, plan: { phase: 'walk', tx: tc.x, ty: tc.y, faceTile: 'partner' } });
        else huddleStats.trioTileFail++;
      }
    }
    if (extras.length) huddleStats.trioFired++;
    return startEncounter(a, b, 'huddle', now, planA, planB, extras);
  }

  // WATCH-A-PEER-WORK: stand ~2 tiles behind the worker (on the side away from its desk facing), inside the
  // observer's zone, and face the worker's desk. Only the observer moves; the worker keeps working untouched.
  function planWatch(obs, worker, now) {
    if (pairOnCd(obs.id, worker.id, now)) return false;
    const zone = zoneFor(obs);
    const wt = tileOf(worker.px, worker.py);
    // "behind" = the direction from the worker back toward the observer (so it approaches from where it already is)
    const dx = Math.sign(obs.px - worker.px) || 0, dy = Math.sign(obs.py - worker.py) || 0;
    const cands = [];
    for (const dist of [2, 3, 1]) cands.push({ x: wt.x + dx * dist, y: wt.y + dy * dist });
    cands.push({ x: wt.x + 2, y: wt.y }, { x: wt.x - 2, y: wt.y }, { x: wt.x, y: wt.y + 2 }, { x: wt.x, y: wt.y - 2 });
    const oc = tileOf(obs.px, obs.py);
    for (const c of cands) {
      if (!tileInZone(zone, c.x, c.y) || !geo.walkable(c.x, c.y, blocked)) continue;
      if (c.x === wt.x && c.y === wt.y) continue;
      // observer-only encounter: the worker has NO social plan (it keeps working). Use a one-sided beat: give the
      // worker a null plan but still register the slot so no other encounter starts. endEncounter tolerates a
      // partner with no social plan (it just won't tear anything down for it).
      if (socialBeat) return false;
      obs.social = { phase: 'walk', tx: c.x, ty: c.y, faceTile: { x: wt.x, y: wt.y }, kind: 'watch', partnerId: worker.id };
      obs.goal = 'social'; obs.stilling = false; obs.usingProp = null; obs.sitting = false; obs.pauseUntil = 0; obs.pauseLook = null; obs.studyKey = null;
      socialBeat = { kind: 'watch', aId: obs.id, bId: worker.id, until: now + SOCIAL_HARD_MS, startedAt: now, ids: [obs.id, worker.id] };
      armSocialBudget(now, 'watch');   // shared-gate arm + the SHORT quiet lane (W5a: a silent beat must not spend the conversation budget)
      return true;
    }
    return false;
  }

  // HALF-FOLLOW: begin trailing the walking body. The observer gets a 'follow' plan with a step budget; stepSocial
  // takes it 2-4 tiles toward the (moving) partner, zone-clamped, then STOPS (never completes). One-sided: the
  // walker has no plan (it's just passing through / on its own task).
  function planFollow(obs, walker, now) {
    if (socialBeat) return false;
    const zone = zoneFor(obs);
    const oc = tileOf(obs.px, obs.py), wc = tileOf(walker.px, walker.py);
    // first step toward the walker, in-zone
    const sx = Math.sign(wc.x - oc.x), sy = Math.sign(wc.y - oc.y);
    let first = null;
    for (const [dx, dy] of [[sx, sy], [sx, 0], [0, sy]]) {
      if (!dx && !dy) continue;
      const tx = oc.x + dx, ty = oc.y + dy;
      if (tileInZone(zone, tx, ty) && geo.walkable(tx, ty, blocked)) { first = { x: tx, y: ty }; break; }
    }
    if (!first) return false;
    obs.social = { phase: 'walk', tx: first.x, ty: first.y, faceTile: 'partner', kind: 'follow', partnerId: walker.id, followLeft: U.irnd(SOCIAL_FOLLOW_MIN, SOCIAL_FOLLOW_MAX) };
    obs.goal = 'social'; obs.stilling = false; obs.usingProp = null; obs.sitting = false; obs.pauseUntil = 0; obs.pauseLook = null; obs.studyKey = null;
    if (!setPathTo({ x: first.x, y: first.y })) { obs.social = null; obs.goal = null; return false; }
    obs.social.followLeft -= 1;
    socialBeat = { kind: 'follow', aId: obs.id, bId: walker.id, until: now + SOCIAL_HARD_MS, startedAt: now, ids: [obs.id, walker.id] };
    armSocialBudget(now, 'follow');   // shared-gate arm + the SHORT quiet lane (W5a)
    return true;
  }

  /* BORDER MEETING: find an eligible idle body in an ADJACENT zone (a shared rect edge exists), then send each body
     to the nearest walkable tile of the shared edge INSIDE ITS OWN zone (never a crossing — G3 staged, not hidden).
     Shared-edge geometry is computed directly from the two zone rects (no zones.js API change). A zone that isn't a
     single rect ('leash'/'multi') can't cleanly express a shared edge → those pairs simply aren't border candidates
     (documented skip, not a zones.js edit). */
  function planBorderMeeting(a, now) {
    const zA = zoneFor(a);
    const ra = zoneRect(zA); if (!ra) return false;                      // only single-rect (room) zones border-meet
    for (const b of allBodies()) {
      if (b === a) continue;
      if (!socialEligible(b, now) || pairOnCd(a.id, b.id, now)) continue;
      const zB = zoneFor(b); const rb = zoneRect(zB); if (!rb) continue;
      const edge = sharedEdge(ra, rb); if (!edge) continue;              // no shared edge → not a border pair
      // each body walks to the nearest tile of the shared line INSIDE its own rect
      const walk = (x, y) => geo.walkable(x, y, blocked);   // injected so borderTileFor stays pure (headless-testable)
      const ta = borderTileFor(ra, edge, tileOf(a.px, a.py), walk);
      const tb = borderTileFor(rb, edge, tileOf(b.px, b.py), walk);
      if (!ta || !tb) continue;
      if (!tileInZone(zA, ta.x, ta.y) || !tileInZone(zB, tb.x, tb.y)) continue;   // belt-and-suspenders containment
      /* AND THEY MUST BE ABLE TO SEE EACH OTHER ACROSS THE LINE (2026-08-17). This beat is the reason
         "they talk through walls" was a designed behaviour and not a near-miss: two rects that ABUT are
         separated on a real floor by the wall between them, so both bodies dutifully walked to their own
         side of it and held a conversation through the plaster. The shared edge is still the right idea —
         it is just only a MEETING when the two tiles can actually see one another, which on a walled
         boundary means the pair resolved onto a doorway. Everything else is skipped, and the loop simply
         tries the next candidate. */
      if (!losClear(ta.x, ta.y, tb.x, tb.y)) continue;
      return startEncounter(a, b, 'border', now,
        { phase: 'walk', tx: ta.x, ty: ta.y, faceTile: 'partner' },
        { phase: 'walk', tx: tb.x, ty: tb.y, faceTile: 'partner' });
    }
    return false;
  }
  // the single normalized rect of a 'room' zone, else null (leash/multi don't express a clean shared edge)
  function zoneRect(zone) { return (zone && zone.kind === 'room' && zone.rect) ? zone.rect : null; }
  /* D3-PURE-GEOMETRY-BEGIN — sharedEdge + borderTileFor are PURE (no module state, no RNG, no DOM; the walkable
     test is injected). test/social-border.test.js extracts THIS marked block from the source and executes it
     headlessly (the world IIFE itself can't load under node), so the shipped code — not a copy — is what's under
     test. Keep this block self-contained: only Math.* + its own params. Also exposed read-only on the World API
     as _dbgSocialGeom for the in-browser dev harness. */
  // shared edge between two inclusive rects that are ADJACENT (abut along a full or partial line). Returns
  // { axis:'v'|'h', line, lo, hi } — a vertical shared edge at column `line` spanning rows lo..hi (or horizontal).
  // Adjacency = the rects touch along one line (one's right edge == the other's left edge (±0/1), overlapping span).
  function sharedEdge(ra, rb) {
    // vertical edge: ra is left of rb (ra.x2 abuts rb.x1) or vice-versa
    const vpairs = [[ra, rb], [rb, ra]];
    for (const [l, r] of vpairs) {
      if (Math.abs(l.x2 - r.x1) <= 1 || l.x2 + 1 === r.x1 || l.x2 === r.x1) {
        const lo = Math.max(l.y1, r.y1), hi = Math.min(l.y2, r.y2);
        if (hi >= lo && (l.x2 + 1 === r.x1 || l.x2 === r.x1 || Math.abs(l.x2 - r.x1) <= 1)) return { axis: 'v', line: l.x2, lo, hi, lx: l.x2, rx: r.x1 };
      }
    }
    // horizontal edge: l above r (l.y2 abuts r.y1)
    for (const [t, b] of [[ra, rb], [rb, ra]]) {
      if (t.y2 + 1 === b.y1 || t.y2 === b.y1 || Math.abs(t.y2 - b.y1) <= 1) {
        const lo = Math.max(t.x1, b.x1), hi = Math.min(t.x2, b.x2);
        if (hi >= lo) return { axis: 'h', line: t.y2, lo, hi, ty: t.y2, by: b.y1 };
      }
    }
    return null;
  }
  // nearest walkable tile of `rect` along the shared edge (inside rect), closest to the body's current tile.
  // `walkableFn(x,y)` is injected so the function stays pure (callers pass the live geo.walkable+blocked).
  function borderTileFor(rect, edge, cur, walkableFn) {
    const cands = [];
    if (edge.axis === 'v') {
      // the column of THIS rect that sits on the shared edge: rect.x2 if rect is the left one, else rect.x1
      const col = (rect.x2 === edge.lx) ? rect.x2 : ((rect.x1 === edge.rx) ? rect.x1 : (Math.abs(rect.x2 - edge.line) <= 1 ? rect.x2 : rect.x1));
      for (let y = edge.lo; y <= edge.hi; y++) cands.push({ x: col, y });
    } else {
      const row = (rect.y2 === edge.ty) ? rect.y2 : ((rect.y1 === edge.by) ? rect.y1 : (Math.abs(rect.y2 - edge.line) <= 1 ? rect.y2 : rect.y1));
      for (let x = edge.lo; x <= edge.hi; x++) cands.push({ x, y: row });
    }
    cands.sort((p, q) => (Math.abs(p.x - cur.x) + Math.abs(p.y - cur.y)) - (Math.abs(q.x - cur.x) + Math.abs(q.y - cur.y)));
    for (const c of cands) if (walkableFn(c.x, c.y)) return c;
    return null;
  }
  /* D3-PURE-GEOMETRY-END */
  // nearest walkable in-zone tile to (tx,ty), searching a small ring; `cur` biases toward reachability; `excl` an
  // optional tile to skip (so a huddle partner doesn't target the same tile). Deterministic ring scan (no RNG).
  function nearestWalkableInZone(zone, tx, ty, cur, radius, ...excl) {
    const taken = excl.filter(Boolean);   // W5: variadic — a trio has TWO tiles already spoken for, not one
    for (let r = 0; r <= radius; r++) {
      const ring = [];
      for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;   // only the ring at Chebyshev distance r
        ring.push({ x: tx + dx, y: ty + dy });
      }
      ring.sort((p, q) => (Math.abs(p.x - cur.x) + Math.abs(p.y - cur.y)) - (Math.abs(q.x - cur.x) + Math.abs(q.y - cur.y)));
      for (const c of ring) {
        if (taken.some(e => c.x === e.x && c.y === e.y)) continue;
        if (tileInZone(zone, c.x, c.y) && geo.walkable(c.x, c.y, blocked)) return c;
      }
    }
    return null;
  }

  /* ================= TIER E · THE GATHERING — the station assembles, and pretends it didn't ==========

     THE ASK, verbatim: "every so often if the station is quiet, they will all be gathered into an
     area big group, and then the overseer who is by himself, looking at the agents, and talking in
     his language... they all scatter like cockroaches when the user comes back, and they pretend
     like everything's normal. That's the whole idea." Reference: the security guard in Planet of the
     Apes noticing the apes gathered around their leader.

     WHY THIS IS ITS OWN BEAT AND NOT A BIG HUDDLE. The D3 social system is built on one encounter
     slot and a HARD ceiling of three bodies, because four sprites cannot hold a legible conversation
     (see SOCIAL_MAX_PARTY). This is not a conversation: nobody converses, one body speaks and the
     rest are an audience. That removes turn-taking entirely — which is exactly why the ceiling does
     not apply and why this is cheap to stage. It is a formation plus one speaker.

     ⛔⛔⛔ THE ROAM LEASH IS SUSPENDED HERE, DELIBERATELY, AND NOWHERE ELSE.
     Every body is normally caged to Zones.ROAM_RADIUS (14 tiles) around its OWN desk, and every
     social target is zone-clamped (G3). A station-wide assembly is by definition bodies leaving
     their own areas, so the gathering resolves its tiles against `geo.walkable` + the containment
     backstop ONLY. That is the one rule this beat breaks, it is bounded to the beat's lifetime, and
     every body is restored to ordinary leashed idle life on dissolve. Do not "fix" this by
     re-adding tileInZone: on a real floor no single tile is inside every body's leash, so the
     gathering would silently never assemble — which is the failure mode that looks like nothing.

     ⛔⛔ THE INTERRUPT IS THE PRIMARY EXIT, NOT THE EDGE CASE. The trigger requires ~30 minutes of
     quiet, which means it fires precisely when nobody is driving. So the overwhelmingly likely way
     any gathering ends is the Commander coming back and moving the mouse. Scatter is therefore the
     path that gets the care, not the timer.

     TRUTHFUL TELEMETRY. The station never acknowledges this: no COMMS beat, no toast, no event, no
     log line, nothing persisted. That is not an omission to fix later — a gathering the harness
     could prove would stop being unsettling, and asserting the agents "held a meeting" would be
     claiming coordination that never happened. They are sprites standing in a room. */
  let gathering = null;                    // the single live assembly, or null. Station-wide, like socialBeat.
  let gatherRollAt = -1e9;                 // next instant the hourly roll is allowed
  let gatherGateUntil = -1e9;              // earliest a NEXT gathering may begin (long, after one ends)
  let stationBusyAt = -1e9;                // last instant the station had work or a present Commander

  const GATHER_QUIET_MS = 30 * 60 * 1000;  // the station must have been unattended this long ("if the station is quiet")
  const GATHER_ROLL_EVERY_MS = 15 * 60 * 1000;  // roll every 15 min while quiet — hourly made it near-unseeable (~3h expected wait)
  const GATHER_CHANCE = 0.25;              // ...and even then it usually does not happen (~1 quiet hour expected to first assembly)
  const GATHER_MIN_BODIES = 3;             // two agents standing together is a huddle, not an assembly
  const GATHER_CONVERGE_MS = 45000;        // walking-in budget; late bodies simply hold where they got to
  const GATHER_HOLD_MIN = 300000, GATHER_HOLD_MAX = 600000;   // 5-10 min — long enough to be CAUGHT; the return-scatter is the payoff
  const GATHER_HARD_MS = 720000;           // whole-beat hard timeout — the slot ALWAYS frees; must exceed converge + max hold
  const GATHER_AFTER_CD = 90 * 60 * 1000;  // it must stay rare even on a station left running for days
  const GATHER_SPEAK_MS = 2600, GATHER_GAP_MS = 1500;         // the overseer's line, then a real beat of silence
  const OVERSEER_BREAK_MS = 900;           // ⛔ the overseer holds AFTER everyone else bolts — see endGathering
  const GATHER_STAND_R = 5;                // audience packs within this radius of the assembly point
  const GATHER_OVERSEER_GAP = 4;           // ...and the overseer stands this far off, alone, facing them

  function gatherBodies() { return (agent && !agent.unplaced ? [agent] : []).concat(crew.filter(b => b && !b.unplaced)); }
  function gatherIds() { return gathering ? gathering.ids.slice() : []; }
  function gatherBodiesLive() { return gatherIds().map(bodyForAgent).filter(Boolean); }

  /* Is the station unattended RIGHT NOW? Work of any kind, a summoned hero, a live chat stare, or a
     Commander who is actually moving the cursor all count as attended and re-stamp the clock. */
  function stationAttended(now) {
    if (activity === 'task') return true;
    if (chatHot(now)) return true;
    if (crew.some(b => b && b.working)) return true;
    if (socialBeat) return false;                                   // ordinary idle life is not attendance
    return false;
  }
  function cursorPresent(now) {
    if (!lastCursor || !lastCursor.t) return false;
    return (now - cursorMoveT) < CURSOR_MOVING_MS || (now - lastCursor.t) < CURSOR_FRESH_MS;
  }
  function pageVisible() { try { return typeof document === 'undefined' || !document.hidden; } catch (_) { return true; } }

  /* THE FORMATION IS RESOLVED UP FRONT, ONE SLOT PER BODY (K2, same law startEncounter follows).
     Sending everyone "toward a room" and letting them sort it out is how a dozen bodies deadlock on
     each other's tiles; a fixed distinct target per body cannot. Returns null when the floor cannot
     seat the whole party — better no gathering than half of one standing in a doorway. */
  function planGathering(bodies) {
    if (!geo || bodies.length < GATHER_MIN_BODIES) return null;
    let sx = 0, sy = 0;
    for (const b of bodies) { const t = tileOf(b.px, b.py); sx += t.x; sy += t.y; }
    const cx = Math.round(sx / bodies.length), cy = Math.round(sy / bodies.length);
    // the assembly point: nearest walkable tile to the crew's centroid
    let center = null;
    for (let r = 0; r <= 10 && !center; r++) {
      for (let dy = -r; dy <= r && !center; dy++) for (let dx = -r; dx <= r && !center; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        if (geo.walkable(cx + dx, cy + dy, blocked)) center = { x: cx + dx, y: cy + dy };
      }
    }
    if (!center) return null;
    // the overseer stands apart. Try each cardinal at the gap distance and take the first walkable
    // one — "by himself, looking at the agents" only reads if he is clear of the crowd.
    let over = null;
    for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
      const c = { x: center.x + dx * GATHER_OVERSEER_GAP, y: center.y + dy * GATHER_OVERSEER_GAP };
      if (geo.walkable(c.x, c.y, blocked)) { over = c; break; }
    }
    if (!over) return null;
    // audience slots: walkable tiles near the centre, nearest-to-the-overseer first, so the crowd
    // packs FACING him instead of trailing away behind the assembly point.
    const slots = [];
    const seen = new Set([over.x + ',' + over.y]);
    for (let r = 0; r <= GATHER_STAND_R; r++) {
      const ring = [];
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const c = { x: center.x + dx, y: center.y + dy };
        const k = c.x + ',' + c.y;
        if (seen.has(k) || !geo.walkable(c.x, c.y, blocked)) continue;
        seen.add(k);
        ring.push(c);
      }
      ring.sort((p, q) => (Math.abs(p.x - over.x) + Math.abs(p.y - over.y)) - (Math.abs(q.x - over.x) + Math.abs(q.y - over.y)));
      for (const c of ring) slots.push(c);
    }
    // the overseer is the hero when it is on the floor (it is the station's own agent); otherwise the
    // body standing nearest the chosen spot takes the part. Never invent a body that is not there.
    const overseer = (agent && !agent.unplaced && bodies.indexOf(agent) >= 0) ? agent
      : bodies.slice().sort((p, q) => (Math.abs(tileOf(p.px, p.py).x - over.x) + Math.abs(tileOf(p.px, p.py).y - over.y))
                                    - (Math.abs(tileOf(q.px, q.py).x - over.x) + Math.abs(tileOf(q.px, q.py).y - over.y)))[0];
    const audience = bodies.filter(b => b !== overseer);
    if (slots.length < audience.length) return null;                 // the floor cannot seat them — stage nothing
    // greedy nearest-slot assignment, closest body first, so nobody crosses the crowd to reach a seat
    const free = slots.slice(), plan = [];
    for (const b of audience.slice().sort((p, q) => (Math.abs(tileOf(p.px, p.py).x - center.x) + Math.abs(tileOf(p.px, p.py).y - center.y))
                                                  - (Math.abs(tileOf(q.px, q.py).x - center.x) + Math.abs(tileOf(q.px, q.py).y - center.y)))) {
      const t = tileOf(b.px, b.py);
      let bi = 0, bd = Infinity;
      for (let i = 0; i < free.length; i++) {
        const d = Math.abs(free[i].x - t.x) + Math.abs(free[i].y - t.y);
        if (d < bd) { bd = d; bi = i; }
      }
      plan.push({ body: b, slot: free.splice(bi, 1)[0], role: 'audience' });
    }
    plan.push({ body: overseer, slot: over, role: 'overseer' });
    return { center, plan, overseer };
  }

  /* maybeGather — the station-level selection hook (NOT a per-body decideIdle roll: this is one
     station-wide event, so it is decided once per tick from the tick itself). */
  function maybeGather(now) {
    if (gathering || socialBeat) return false;                       // one station-level thing at a time
    if (reduceMotion()) return false;                                // no station-wide walking beat under reduce-motion
    if (now < gatherGateUntil) return false;
    if (!pageVisible()) return false;                                /* ⛔ "quiet" correlates with "nobody is
       watching": an hourly roll gated only on idleness fires all night into an empty room, and the one
       feature whose entire point is being SEEN would go weeks unwitnessed. Visible-only is what makes it land. */
    if (cursorPresent(now)) return false;                            // the Commander is right there
    if (now - stationBusyAt < GATHER_QUIET_MS) return false;         // not unattended long enough
    if (now < gatherRollAt) return false;
    gatherRollAt = now + GATHER_ROLL_EVERY_MS;                       // roll at most hourly, win or lose
    if (!U.chance(GATHER_CHANCE)) return false;
    return startGathering(now);
  }

  /* startGathering — THE ONE coordinator (mirrors startEncounter): resolves the whole formation, then
     writes each body's own self-contained plan exactly once. Per-tick stepGather mutates only self. */
  function startGathering(now) {
    const bodies = gatherBodies().filter(b => bodyIsIdle(b, now) && !b.social && !b.working);
    if (bodies.length < GATHER_MIN_BODIES) return false;
    const staged = planGathering(bodies);
    if (!staged) return false;
    gathering = {
      phase: 'converge', startedAt: now,
      convergeUntil: now + GATHER_CONVERGE_MS,
      holdLen: U.irnd(GATHER_HOLD_MIN, GATHER_HOLD_MAX),
      holdFrom: 0, until: now + GATHER_HARD_MS,
      overseerId: staged.overseer.id, center: staged.center,
      ids: staged.plan.map(p => p.body.id), scatterAt: 0,
    };
    for (const p of staged.plan) {
      p.body.gather = { tx: p.slot.x, ty: p.slot.y, role: p.role, started: false, arrived: false, spokeUntil: 0 };
      p.body.goal = 'gather';
      p.body.stilling = false; p.body.usingProp = null; p.body.sitting = false;
      p.body.pauseUntil = 0; p.body.pauseLook = null; p.body.studyKey = null;
    }
    armBeat(now);                                                    // the station's shared calm budget still applies
    return true;
  }

  /* gatheringBroken — the scatter trigger, and the beat's most important predicate. ANY of: work
     arriving on any participant, the hero summoned, a live chat stare, or the Commander simply
     MOVING THE CURSOR. That last one is the Planet of the Apes shot: the guard walks in and the room
     stops being what it was. */
  function gatheringBroken(now) {
    if (!gathering) return true;
    if (cursorPresent(now)) return true;                             // ⛔ THE PRIMARY EXIT — the Commander came back
    if (!pageVisible()) return true;
    if (activity === 'task') return true;
    if (chatHot(now)) return true;
    const bodies = gatherBodiesLive();
    if (bodies.length < GATHER_MIN_BODIES) return true;              // too few left to be an assembly
    for (const b of bodies) { if (b.working || b.unplaced || b.gather == null) return true; }
    return false;
  }

  /* endGathering — teardown. `scatter` distinguishes the two exits, and they must LOOK different.

     ⛔⛔⛔ THE OVERSEER BREAKS LAST. Everyone else drops their plan on this tick and walks off; the
     overseer keeps his for OVERSEER_BREAK_MS, still facing where the crowd was, and only then turns
     away. That single delayed body is what converts "weird animation" into "that thing was in charge
     and it knows you saw it". Removing the delay does not break a test — it just quietly deletes the
     beat everything else here exists to serve. */
  function endGathering(now, scatter) {
    const g = gathering; if (!g) return;
    const overseerId = g.overseerId;
    for (const b of gatherBodiesLive()) {
      if (b.id === overseerId && scatter) continue;                  // the overseer is released below, late
      releaseFromGathering(b, now, scatter);
    }
    if (scatter) {
      // keep the slot alive purely to hold the overseer a beat longer; stepGatheringStation finishes it
      g.phase = 'breaking'; g.scatterAt = now; gathering = g;
      gatherGateUntil = now + GATHER_AFTER_CD;
      return;
    }
    const over = bodyForAgent(overseerId);
    if (over) releaseFromGathering(over, now, false);
    gathering = null;
    gatherGateUntil = now + GATHER_AFTER_CD;
  }
  function releaseFromGathering(b, now, scatter) {
    if (!b) return;
    b.chatter = null; b.talking = false; if (b !== agent) b.speaking = false;
    if (!b.gather) return;
    b.gather = null;
    if (b.goal === 'gather') {
      b.goal = null; b.state = 'idle'; b.pathPts = null; b.target = null;
      /* SCATTER IS MOVEMENT, NOT A STATE FLIP. Snapping every body back to an idle pose in one frame
         reads as a render bug; the dread is in SEEING them disperse. A near-zero idle hold means the
         idle engine re-decides on the very next tick and they walk off immediately, together. */
      b.idleUntil = scatter ? now : Math.max(b.idleUntil || 0, now + U.irnd(300, 900));
    }
  }

  /* stepGatheringStation — the station-level phase machine, ticked once per frame (not per body). */
  function stepGatheringStation(now) {
    if (!gathering) return;
    if (gathering.phase === 'breaking') {                            // the overseer's last beat, then gone
      if (now - gathering.scatterAt >= OVERSEER_BREAK_MS) {
        const over = bodyForAgent(gathering.overseerId);
        if (over) releaseFromGathering(over, now, true);
        gathering = null;
      }
      return;
    }
    if (now >= gathering.until) { endGathering(now, false); return; }
    if (gatheringBroken(now)) { endGathering(now, true); return; }
    if (gathering.phase === 'converge') {
      const bodies = gatherBodiesLive();
      const allIn = bodies.every(b => b.gather && b.gather.arrived);
      if (allIn || now >= gathering.convergeUntil) {                 // late bodies just hold where they got to
        gathering.phase = 'hold';
        gathering.holdFrom = now;
      }
      return;
    }
    if (gathering.phase === 'hold' && now >= gathering.holdFrom + gathering.holdLen) endGathering(now, false);
  }

  /* gatherSpeak — the overseer talking in his own tongue. Deliberately NOT routed through
     setTalking/startChatter: those require a live `socialBeat` + `b.social` and would null the line.
     ⛔ Seeds on the ABSOLUTE deadline (`until`), never a turn index — a turn counter resets every
     encounter and made every agent replay one identical script for the life of the station (the
     glyph-speech escape). Same law, same fix, applied here on purpose. */
  function gatherSpeak(b, now) {
    if (!b || !b.gather || !gathering) return;
    const cycle = GATHER_SPEAK_MS + GATHER_GAP_MS;
    const t = Math.max(0, now - gathering.holdFrom);
    const k = Math.floor(t / cycle);
    const phase = t - k * cycle;
    if (phase >= GATHER_SPEAK_MS) { b.talking = false; if (b !== agent) b.speaking = false; b.chatter = null; return; }
    /* The address is LONGER than one conversational line, and the renderer hard-kills any bubble at
       CHATTER_MS (drawChatter's age cap) — a single line spanning the whole window would leave the
       overseer mouth-moving WORDLESS for its tail, which is the "mouth moving at nobody" lie. So the
       window is spoken as CONSECUTIVE CHATTER-length lines, each with its own glyphs: it reads as a
       longer address, and a bubble is on screen for every ms the mouth moves. Every quantity here
       derives from the encounter clock (holdFrom + constants) — an earlier draft mixed `fnow` into
       the dedup key and float jitter near a bucket boundary re-rolled the phrase mid-line. */
    const windowStart = gathering.holdFrom + k * cycle;
    const j = Math.floor(phase / CHATTER_MS);
    const until = Math.min(windowStart + (j + 1) * CHATTER_MS, windowStart + GATHER_SPEAK_MS);
    if (b.gather.spokeUntil !== Math.round(until)) {                 // one roll per line — deterministic, jitter-free
      b.gather.spokeUntil = Math.round(until);
      // seeded on the line's ABSOLUTE deadline (the glyph-speech law): unique to THIS line of THIS
      // gathering, so no meeting ever replays another's script — yet stable while it is on screen.
      b.chatter = { at: fnow, until: until, words: glyphPhrase(U.hash(String(b.id) + '@' + Math.round(until)), dialectFor(b)) };
    }
    b.talking = true; if (b !== agent) b.speaking = true;
  }

  // read-only view of the live assembly for the dev harness — never a re-derivation, so a green read
  // means THAT formation is the one the engine is holding.
  function gatherStateSnapshot() {
    if (!gathering) return null;
    return {
      phase: gathering.phase, overseerId: gathering.overseerId, center: gathering.center,
      holdLen: gathering.holdLen,
      bodies: gatherBodiesLive().map(b => ({
        id: b.id, role: b.gather ? b.gather.role : null, goal: b.goal,
        slot: b.gather ? { x: b.gather.tx, y: b.gather.ty } : null,
        arrived: !!(b.gather && b.gather.arrived), talking: !!b.talking,
        chatter: !!b.chatter, tile: tileOf(b.px, b.py), dir: b.dir,
      })),
    };
  }

  /* stepGather — per-tick stepper for the CURRENT body (self) while self.goal === 'gather'.
     Mutates ONLY self, exactly like stepSocial. Walk targets are NOT zone-clamped (see the header). */
  function stepGather(now) {
    const pl = self.gather; if (!pl) return;
    if (!pl.arrived) {
      if (self.state === 'walk' || self.target) return;              // the walk machinery is driving it
      const cur = tileOf(self.px, self.py);
      if (cur.x === pl.tx && cur.y === pl.ty) { pl.arrived = true; }
      else if (pl.started) { pl.arrived = true; }                    // path ran out — hold where it got to, never strand
      else if (setPathTo({ x: pl.tx, y: pl.ty })) { pl.started = true; self.goal = 'gather'; return; }
      else { pl.arrived = true; }                                    // unreachable → stand here and face in anyway
    }
    self.state = 'idle'; self.sitting = false;
    if (pl.role === 'overseer') {
      // face the crowd he is addressing (their centroid), not the assembly tile
      const crowd = gatherBodiesLive().filter(b => b.gather && b.gather.role === 'audience');
      if (crowd.length) {
        let sx = 0, sy = 0; for (const b of crowd) { sx += b.px; sy += b.py; }
        self.dir = dirToward(self.px, self.py, sx / crowd.length, sy / crowd.length);
      }
      if (gathering && gathering.phase === 'hold') gatherSpeak(self, now);
    } else {
      const over = bodyForAgent(gathering ? gathering.overseerId : null);
      if (over) self.dir = dirToward(self.px, self.py, over.px, over.py);   // every face turned to him
    }
  }

  /* ================= TIER D · D4 — THE CURSOR IS A CREATURE (mimic + THE CHASE) =================
     Both beats build on the EXISTING Commander-presence stack (lastCursor + cursorMoveT) — NO second cursor
     tracker. They ride the goal/hold machinery ('mimic'/'chase'), not a new state family, so summon-seize,
     chat-focus, and social exclusion all compose. Cursor freshness = lastCursor.t within 8s; cursor MOVING =
     cursorMoveT within 1.5s (real displacement, not mere presence). All U.* + cursor input only (G6). */
  const CURSOR_FRESH_MS = 8000;           // shared freshness window (matches ambientGazeDir / THE LOOK-UP)
  const CURSOR_MOVING_MS = 1500;          // "actively moving" = a real displacement stamped within this window

  // eligible to be pulled into a D4 cursor beat right now? idle, placed, not chat-focused, not already in a
  // social/mimic/chase hold. Reuses bodyIsIdle (excludes tasked/walking/mid-goal). Read-only.
  function cursorBeatEligible(b, now) {
    if (!b || b.unplaced || b.social || b.chase) return false;
    if (b.goal != null) return false;                              // any held goal suppresses it (never yank a deliberate beat)
    if (chatHot(now) && b === chatFocusBody()) return false;       // chat-stare exclusion (D1): HOT focus only — a cold-focused body may mimic/chase (it's living its life)
    return bodyIsIdle(b, now);
  }

  /* ---- BEAT 2 — CURSOR-MIMIC (head-only follow; rare, quirk-band) ----
     An IDLE body TRACKS the moving cursor with continuously-updated FACING for 3-6s (a follow, not one glance),
     then snaps away and resumes. No movement — facing only (rides self.goal='mimic', stepped every tick). Cursor
     must be fresh at start AND stay fresh (stale mid-beat → end early). Per-body cooldown in the quirk band
     (45-90s); consults + arms the D2 station gate (crewBeatDamp/armBeat) so it shares the calm budget. reduceMotion
     → degrade to a single glance. Selected from decideIdle at the idle cadence (self = the deciding body). */
  const MIMIC_MIN_MS = 3000, MIMIC_MAX_MS = 6000;
  const MIMIC_CD_MIN = 45000, MIMIC_CD_MAX = 90000;   // quirk-cooldown band (per-body)
  const MIMIC_SEL_ROLL = 0.03;                        // rare (a quirk-band beat), only rolled when cursor is fresh + body eligible
  function maybeMimic(now) {
    if (!cursorBeatEligible(self, now)) return false;
    if (now < (self.mimicCd || 0)) return false;                  // per-body quirk-band cooldown
    if ((now - lastCursor.t) >= CURSOR_FRESH_MS) return false;    // cursor must be fresh at START
    if (crewBeatDamp(now) === 0) return false;                    // G5: station calm budget (no-op for hero)
    if (reduceMotion()) {                                          // reduceMotion: degrade the follow to ONE glance toward you
      const dir = dirToward(self.px, self.py, lastCursor.wx, lastCursor.wy);
      setGlance(dir === 'north' ? 'south' : dir, U.irnd(600, 1000), now);
      self.mimicCd = now + U.irnd(MIMIC_CD_MIN, MIMIC_CD_MAX);
      armBeat(now);
      return true;
    }
    if (!U.chance(MIMIC_SEL_ROLL)) { self.mimicCd = now + U.irnd(8000, 16000); return false; }   // miss → short re-scan gap (no per-tick re-roll storm)
    self.goal = 'mimic'; self.stilling = false; self.usingProp = null; self.sitting = false; self.state = 'idle';
    self.mimic = { until: now + U.irnd(MIMIC_MIN_MS, MIMIC_MAX_MS) };
    self.mimicCd = now + U.irnd(MIMIC_CD_MIN, MIMIC_CD_MAX);
    self.trackUntil = 0; self.glance = null;                      // attention is on YOU — drop any in-flight box-track / head-turn
    armBeat(now);                                                 // a noticeable beat — count it against the station budget (G5)
    stepMimic(now);                                               // face you THIS tick (no one-frame lag)
    return true;
  }
  // per-tick stepper for goal==='mimic': keep facing the cursor while it's fresh; end (snap away) on time or staleness.
  function stepMimic(now) {
    const pl = self.mimic; if (!pl) { if (self.goal === 'mimic') { self.goal = null; self.state = 'idle'; } return; }
    const stale = (now - lastCursor.t) >= CURSOR_FRESH_MS;
    if (now >= pl.until || stale) { endMimic(now, !stale); return; }   // time up (snap away) or cursor gone (just release)
    let dir = dirToward(self.px, self.py, lastCursor.wx, lastCursor.wy);
    if (dir === 'north') dir = 'south';                           // never turn its back on you — the face is the point (mirrors THE LOOK-UP)
    self.dir = dir; self.state = 'idle';
  }
  // end the mimic: on a natural time-up, SNAP AWAY to a cardinal that isn't the cursor (the "it looked, then
  // dismissed you" beat); on a stale-cursor end, just release. Clears the plan + goal → idle.
  function endMimic(now, snap) {
    const pl = self.mimic; self.mimic = null;
    if (snap && pl) { const away = U.pick(['east', 'west', 'north']); self.dir = away; setGlance(away, U.irnd(400, 800), now); }
    if (self.goal === 'mimic') { self.goal = null; self.state = 'idle'; self.idleUntil = now + U.irnd(600, 1400); }
  }

  /* ---- BEAT 3 — THE CHASE (the headline; ultra-rare) ----
     An idle body breaks toward the cursor and PURSUES it (repathing ~1/s so it lags like a real pursuer) for
     3-6s, then STOPS and stares at where the cursor was (2-4s), then walks off as if nothing happened. Rarity
     is sacred: a LONG station cooldown (8-15 min), one chaser EVER (chaseId), mutually exclusive with a live
     social beat (socialBeat), only considered when the D2 gate is open + cursor fresh AND actively MOVING. If
     the cursor leaves the chaser's zone mid-chase → halt at the clamped boundary tile and stare across the
     border, then release. reduceMotion → no chase (degrade to the mimic's single glance). */
  const CHASE_MIN_MS = 3000, CHASE_MAX_MS = 6000;         // pursuit duration (hard cap)
  const CHASE_STARE_MIN = 2000, CHASE_STARE_MAX = 4000;   // the held stare at where the cursor was
  const CHASE_HARD_MS = 15000;                            // absolute whole-beat timeout (belt-and-suspenders)
  const CHASE_REPATH_MS = 1000;                           // low repath cadence → it LAGS the cursor (a real pursuer)
  const CHASE_GATE_MIN = 480000, CHASE_GATE_MAX = 900000; // 8-15 min station cooldown between chases (RARITY IS SACRED)
  // roll THE CHASE. Selected from decideIdle at the idle cadence with self = the deciding idle body. Returns true
  // iff a chase was armed (⇒ decideIdle stops). Most sessions return false forever — that is correct.
  function maybeChase(now) {
    if (reduceMotion()) return false;                            // reduceMotion → no chase (mimic already gave a single glance)
    if (chaseId != null) return false;                          // one chaser EVER (station-level)
    if (socialBeat) return false;                              // mutually exclusive with a live social beat (one noticeable thing at a time)
    if (now < chaseGateUntil) return false;                    // LONG station cooldown — the rarity backbone
    if (crewBeatDamp(now) === 0) return false;                 // only when the D2 station gate is open (G5)
    if (!cursorBeatEligible(self, now)) return false;          // idle, placed, goal==null, not chat-focused, not already in a beat
    if ((now - lastCursor.t) >= CURSOR_FRESH_MS) return false; // cursor must be FRESH
    if ((now - cursorMoveT) >= CURSOR_MOVING_MS) return false; // AND actively MOVING (recent real displacement, not mere presence)
    // arm the chase. Draw the LONG station cooldown NOW (from chase start) so nothing re-rolls for minutes.
    chaseId = self.id; chaseGateUntil = now + U.irnd(CHASE_GATE_MIN, CHASE_GATE_MAX);
    self.goal = 'chase'; self.stilling = false; self.usingProp = null; self.sitting = false; self.state = 'idle';
    self.chase = { phase: 'pursue', endAt: now + U.irnd(CHASE_MIN_MS, CHASE_MAX_MS), hardUntil: now + CHASE_HARD_MS, repathAt: now, faceX: lastCursor.wx, faceY: lastCursor.wy, border: false };
    self.trackUntil = 0; self.glance = null;
    armBeat(now);                                               // a noticeable beat (G5)
    return true;
  }
  // per-tick stepper for goal==='chase'. Repaths toward the cursor's CURRENT tile at a low cadence (re-clamping
  // to the chaser's zone EVERY repath — the cursor moves, so a one-time clamp isn't enough), then STOP + stare.
  function stepChase(now) {
    const pl = self.chase; if (!pl) { if (self.goal === 'chase') { self.goal = null; self.state = 'idle'; } return; }
    if (now >= pl.hardUntil) { endChase(now); return; }                         // absolute cap — always frees
    const stale = (now - lastCursor.t) >= CURSOR_FRESH_MS;
    if (pl.phase === 'pursue') {
      if (stale) { pl.phase = 'stare'; pl.until = now + U.irnd(CHASE_STARE_MIN, CHASE_STARE_MAX); self.pathPts = null; self.target = null; self.state = 'idle'; return; }   // cursor gone → immediate stop + stare (at its last spot)
      if (now >= pl.endAt) { pl.phase = 'stare'; pl.until = now + U.irnd(CHASE_STARE_MIN, CHASE_STARE_MAX); pl.faceX = lastCursor.wx; pl.faceY = lastCursor.wy; self.pathPts = null; self.target = null; self.state = 'idle'; return; }   // pursuit done → stop + stare at where you were
      if (self.state === 'walk' || self.target) return;                          // still walking a leg — let the walk machinery advance it
      if (now < pl.repathAt) { self.state = 'idle'; return; }                     // between repaths → stand a beat (lags the cursor)
      pl.repathAt = now + CHASE_REPATH_MS;
      const zone = zoneFor(self);
      const cur = tileOf(self.px, self.py);
      const ct = tileOf(lastCursor.wx, lastCursor.wy);                            // the cursor's CURRENT world tile
      pl.faceX = lastCursor.wx; pl.faceY = lastCursor.wy;                         // remember the live cursor spot for the eventual stare
      if (tileInZone(zone, ct.x, ct.y) && geo.walkable(ct.x, ct.y, blocked)) {
        pl.border = false;
        if (!(cur.x === ct.x && cur.y === ct.y)) setPathTo({ x: ct.x, y: ct.y }); // in-zone → chase the real tile
      } else {
        // cursor is OUTSIDE the chaser's zone → clamp to the nearest in-zone walkable tile toward it (the border),
        // then STOP there and stare out across the boundary (the containment beat again).
        const clamp = nearestWalkableInZone(zone, ct.x, ct.y, cur, 6);
        if (clamp && !(cur.x === clamp.x && cur.y === clamp.y)) { pl.border = true; pl.borderTx = clamp.x; pl.borderTy = clamp.y; setPathTo({ x: clamp.x, y: clamp.y }); }
        else { pl.phase = 'stare'; pl.until = now + U.irnd(CHASE_STARE_MIN, CHASE_STARE_MAX); self.pathPts = null; self.target = null; self.state = 'idle'; }   // already at the boundary → stare out now
      }
      return;
    }
    // phase 'stare': stand at where it stopped, face where the cursor was (or its actual position for a border
    // stare — face toward the real cursor across the line), hold, then release to normal idle.
    self.state = 'idle'; self.sitting = false;
    self.dir = dirToward(self.px, self.py, pl.faceX, pl.faceY);
    if (now >= (pl.until || 0)) endChase(now);
  }
  // free THE CHASE: clear the station chaser lock + this body's plan/goal → idle. Idempotent. The long station
  // cooldown was drawn at chase START (maybeChase), so endChase does NOT re-draw it.
  function endChase(now) {
    if (chaseId != null && self && self.id === chaseId) chaseId = null;
    if (self) { self.chase = null; if (self.goal === 'chase') { self.goal = null; self.state = 'idle'; self.pathPts = null; self.target = null; self.idleUntil = now + U.irnd(800, 1800); } }
  }
  // STATION-LEVEL CHASE SWEEP (mirrors the social slot sweep) — run every tick from the hero tick(), independent
  // of the chaser's own stepper, so a summoned / despawned / chat-focused chaser ALWAYS frees the lock same-tick.
  // Reads only; the actual clear happens by re-pointing self to the chaser (endChaseFor) so the plan is torn down.
  function sweepChase(now) {
    if (chaseId == null) return;
    const c = bodyForAgent(chaseId);
    let broken = false;
    if (!c || c.unplaced) broken = true;                                          // despawned
    else if (c.goal !== 'chase' || !c.chase) broken = true;                       // plan cleared out from under us
    else if (c.working) broken = true;                                            // crew run seized it
    else if (c === agent && activity === 'task') broken = true;                   // hero got summoned
    else if (chatHot(now) && c === chatFocusBody()) broken = true;                // pulled into a LIVE (hot) chat-stare — a warm re-engage mid-chase seizes attention; a cold focus does NOT break the chase (the body is living its life)
    if (!broken) return;
    // tear the chaser's plan down on the correct body (endChase mutates `self`); restore self after.
    const keep = self; self = c || agent; endChase(now); self = keep;
    if (!c || c.unplaced) chaseId = null;                                          // despawn: force-clear the lock even if the body is gone
  }

  // CURSOR GAZE-DRIFT: a slice of the ambient idle glances drift toward the Commander's cursor — the quiet
  // Petz "it knows where you are". RETUNED 2026-07-02 (design call: "not constantly following the mouse, only so
  // often"): at the old shares (hero 0.32 / crew 0.15) an actively-moving cursor stayed fresh continuously, so
  // roughly a third of ALL ambient glances (which re-fire every ~4-11s) pointed at the mouse — it read as
  // tracking, not noticing. Now a cursor-directed ambient glance is (a) rarer per roll (0.12 / 0.06) and
  // (b) throttled by a per-body cooldown (one cursor glance per ~20-45s at most), so even under constant mousing
  // it's an occasional flick of attention. The deliberate follow moments stay where they belong: the rare D4
  // cursor-mimic beat and the HOT chat-stare (both separately gated).
  function ambientGazeDir(now) {
    // Crew keep a smaller share than the hero (the hero stays the most Commander-attuned). This is the ONLY
    // spot crew ambient facing is randomized (via lookAround/standStill), so it never fights a held goal, a
    // glance, a chat-stare, or work facing (those don't route through here). Ambient TEXTURE, not a noticeable
    // beat → NOT gated by the D2 station budget (G5). cursorGazeCd is undefined on fresh bodies → `|| 0` = ready.
    const drift = self === agent ? 0.12 : 0.06;
    if ((now - lastCursor.t) < 8000 && now >= (self.cursorGazeCd || 0) && U.chance(drift)) {
      self.cursorGazeCd = now + U.irnd(20000, 45000);
      return dirToward(self.px, self.py, lastCursor.wx, lastCursor.wy);
    }
    return lookDir(self);   // LOOK AT SOMETHING (see lookDirFrom) — never a blind cardinal into a wall
  }

  /* ================= SUBJECT-FACING (2026-08-08 idle-life pass) =================
     THE DEFECT: every ambient facing in this engine was `U.pick(['east','west','south','north'])`
     — a blind cardinal. In a walled station with no windows, roughly half of those point the body
     at bare wall a tile from its nose, and the "eerie contemplation" beats (gaze-out at the room
     EDGE facing OUTWARD, face-a-wall, the vigil) pointed at wall BY CONSTRUCTION. Andrew's read
     was the correct one: it isn't contemplative, it's a character with nothing to look at.

     THE RULE: a body may hold any pose it likes, but it must be looking AT something. lookDirFrom
     ray-marches each cardinal from a stand tile and scores what the line of sight actually
     contains — depth of open floor, a prop the ray runs into, a conveyor belt, another body, a
     doorway through to the next room. A direction whose very first tile is wall scores ~zero and
     effectively never wins. The winner is drawn WEIGHTED-random from the scores, so the choice
     stays unpredictable (the engine's whole character) while never being blind.

     Pure-ish: reads geo + bodies, mutates nothing, draws one U.rnd. Degrades to the old blind pick
     when geo is missing, so a boot-order gap can never freeze a body's head. */
  const LOOK_REACH = 10;                       // how far down a line of sight we care to look (tiles)
  const LOOK_DIRS = [['north', 0, -1], ['south', 0, 1], ['east', 1, 0], ['west', -1, 0]];
  // the prop occupying a tile, or null (props are blockers, so this answers "did my line of sight
  // stop at a THING or at bare wall" — the whole distinction this pass turns on)
  function propAtTile(tx, ty) {
    const props = (geo && geo.props) || [];
    for (const p of props) {
      const w = p.w || 1, h = p.h || 1;
      if (tx >= p.x && tx < p.x + w && ty >= p.y && ty < p.y + h) return p;
    }
    return null;
  }
  function beltAtTile(tx, ty) {
    const belts = (geo && geo.belts) || [];
    for (const b of belts) if (b.x === tx && b.y === ty) return b;
    return null;
  }
  function bodyAtTile(tx, ty, except) {
    for (const b of allBodies()) {
      if (!b || b === except || b.unplaced) continue;
      const t = tileOf(b.px, b.py);
      if (t.x === tx && t.y === ty) return b;
    }
    return null;
  }
  /* score one cardinal from (tx,ty): how much is there to see this way?
     A wall at range 1 scores 0.15 (never quite impossible — a body CAN turn to a wall, it just
     stops being the default), and every subject found along the ray adds, discounted by distance
     so the near thing wins over the far one. */
  function lookScore(tx, ty, dx, dy, except) {
    let score = 0, x = tx, y = ty;
    for (let d = 1; d <= LOOK_REACH; d++) {
      x += dx; y += dy;
      const walk = geo.walkable(x, y, blocked);
      const near = 1 / (1 + d * 0.35);                       // near things dominate far ones
      const body = bodyAtTile(x, y, except);
      if (body) score += 4.0 * near;                          // ANOTHER AGENT is the best thing to look at
      if (beltAtTile(x, y)) score += 2.2 * near;              // cargo moving past
      if (!walk) {
        const p = propAtTile(x, y);
        if (p) score += 2.6 * near;                           // the ray ran into a THING — that's a subject
        else if (d === 1) return 0.15;                        // bare wall right at the nose — the defect this pass exists to kill
        else score += 0.15;                                   // bare wall further off: the room simply ends here
        return score + Math.min(d, 6) * 0.28;                 // + credit for the open floor it looked across
      }
      score += 0.28;                                          // open floor: depth is itself worth looking down
      if (geo.doorDefs && isDoorTile(x, y)) score += 2.4 * near;   // a threshold — looking THROUGH to the next room
    }
    return score;
  }
  // is this tile part of a threshold (a doorway between two zones)? doorDefs are [x1,y1,x2,y2] seam pairs.
  function isDoorTile(tx, ty) {
    const defs = (geo && geo.doorDefs) || [];
    for (const d of defs) if ((d[0] === tx && d[1] === ty) || (d[2] === tx && d[3] === ty)) return true;
    return false;
  }
  /* the facing to adopt from a stand tile: weighted-random over the four scored cardinals.
     opts.exclude — a direction to leave out (e.g. don't just look back the way you came).
     opts.away    — bias AWAY from the Commander (the 'ponder'/'turn your back' flavor) by halving
                    the south score, WITHOUT ever letting the body pick a wall instead. */
  function lookDirFrom(tx, ty, opts) {
    opts = opts || {};
    if (!geo || typeof geo.walkable !== 'function') return U.pick(['east', 'west', 'south', 'north']);
    const scored = [];
    let total = 0;
    for (const [dir, dx, dy] of LOOK_DIRS) {
      if (opts.exclude === dir) continue;
      let s = lookScore(tx, ty, dx, dy, opts.except || null);
      if (opts.away && dir === 'south') s *= 0.35;
      scored.push({ dir, s }); total += s;
    }
    if (!scored.length || total <= 0) return U.pick(['east', 'west', 'south', 'north']);
    let roll = U.rnd(0, total);
    for (const c of scored) { roll -= c.s; if (roll <= 0) return c.dir; }
    return scored[scored.length - 1].dir;
  }
  /* WHAT IS ACTUALLY IN FRONT OF A BODY — one tile ahead of its live facing:
     'body' | 'belt' | 'open' | 'prop' | 'wall'. This is the metric the whole W1 pass turns on, so
     it is exposed read-only through bodies() and measured in a live soak: an idle body reading
     'wall' is a body with its nose against the plaster, which is the thing we removed. */
  function subjectAt(b, x, y) {
    if (bodyAtTile(x, y, b)) return 'body';
    if (beltAtTile(x, y)) return 'belt';
    if (geo.walkable(x, y, blocked)) return 'open';
    return propAtTile(x, y) ? 'prop' : 'wall';
  }
  function facingDetail(b) {
    if (!geo || !b || typeof geo.walkable !== 'function') return null;
    const t = tileOf(bodyPosX(b), bodyPosY(b));
    const d = (b.glance && b.glance.until > fnow) ? b.glance.dir : (b.dir || 'south');
    const v = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] }[d] || [0, 1];
    const x = t.x + v[0], y = t.y + v[1];
    return { subject: subjectAt(b, x, y), prop: propAtTile(x, y), tile: { x, y } };
  }
  /* THE CONTROL for that metric: how many of the FOUR cardinals from where this body stands are
     bare wall. A blind `U.pick` of a cardinal — which is exactly what this engine used to do — would
     face wall at wallDirs/4. Sampled alongside `facing`, it gives the soak an in-sample baseline to
     compare the real facing rate against, instead of an unfalsifiable "looks better now". */
  function wallDirsAt(b) {
    if (!geo || !b || typeof geo.walkable !== 'function') return null;
    const t = tileOf(bodyPosX(b), bodyPosY(b));
    let n = 0;
    for (const [, dx, dy] of LOOK_DIRS) if (subjectAt(b, t.x + dx, t.y + dy) === 'wall') n++;
    return n;
  }
  // shorthand: what should THIS body be looking at from where it stands
  function lookDir(body, opts) {
    const b = body || self;
    if (!b) return 'south';
    const t = tileOf(bodyPosX(b), bodyPosY(b));
    return lookDirFrom(t.x, t.y, Object.assign({ except: b }, opts || {}));
  }

  // go inspect the freshest queued placement (pops the queue; tries each until one is reachable)
  function planInspect(now) {
    const zone = zoneFor(self);   // P1: never walk OUT of the zone to inspect (defensive even though the queue is zone-filtered at enqueue)
    while (novelty.length) {
      const n = novelty.pop();
      let foot = { x: n.tx, y: n.ty, w: 1, h: 1 };
      if (n.kind === 'prop' && n.pid && geo.props) { const p = geo.props.find(q => q.id === n.pid); if (!p || !mayTouchProp(self.id, p) || (!purposefulIdleProp(p) && !(isWorkstationProp(p.t) && p.agentId === self.id))) continue; foot = p; }
      const extra = n.kind === 'belt' ? beltUnion() : blocked;   // for a belt, stand beside it — not on the machinery
      const a = PropAnchor.deriveAnchor(foot, geo, { approach: 'auto', extra });
      if (a && tileInZone(zone, a.tx, a.ty) && setPathTo({ x: a.tx, y: a.ty })) {
        self.goal = 'inspect'; self.useFace = a.face; self.usingProp = null; self.inspectNovel = true;
        self.studyKey = n.kind === 'belt' ? ('belt:' + n.tx + ',' + n.ty) : n.pid;
        if (!self.target) arrive(now);
        return true;
      }
    }
    return false;
  }

  // ambient curiosity (no fresh placement): study a machine or watch a belt go by
  function planPOI(now) {
    const zone = zoneFor(self);   // P1: study/watch only kit reachable inside the zone
    const cands = [];
    const belts = (geo && geo.belts) || [];
    // pick a belt tile that is itself in-zone (the body stands BESIDE it, but an in-zone belt keeps the approach in-zone).
    // BOUNDED (see THE CONVEYOR IS NOT A SPECTATOR SPORT, top of file): only if this body is off its own
    // belt cooldown AND nobody else currently holds the station's single watcher claim. Both checks are
    // reads — the claim/cooldown are ARMED below, only once a watch actually commits.
    const beltOk = now >= (self.beltWatchCd || 0) && !beltWatchTaken(now);
    const inBelts = beltOk ? belts.filter(b => tileInZone(zone, b.x, b.y)) : [];
    if (inBelts.length) { const b = inBelts[U.irnd(0, inBelts.length - 1)]; cands.push({ kind: 'watch', key: 'belt:' + b.x + ',' + b.y, foot: { x: b.x, y: b.y, w: 1, h: 1 }, extra: beltUnion() }); }
    const props = (geo && geo.props) || [];
    // A deliberate prop study means checking THIS body's assigned workstation. Decorative blockers are
    // scenery, not "machines" to walk over and stare at; leisure is handled by planPlay/planProp.
    const machines = props.filter(p => isWorkstationProp(p.t) && p.agentId === self.id && (seenCount.get(p.id) || 0) < 4 && tileInZone(zone, p.x, p.y));
    if (machines.length) { const p = machines[U.irnd(0, machines.length - 1)]; cands.push({ kind: 'inspect', key: p.id, foot: p, extra: blocked }); }
    if (cands.length === 2 && U.chance(0.5)) cands.reverse();
    for (const c of cands) {
      const a = PropAnchor.deriveAnchor(c.foot, geo, { approach: 'auto', extra: c.extra });
      if (a && tileInZone(zone, a.tx, a.ty) && setPathTo({ x: a.tx, y: a.ty })) {
        self.goal = c.kind; self.useFace = a.face; self.usingProp = null; self.inspectNovel = false; self.studyKey = c.key;
        // a belt watch COMMITTED: take the station's single watcher claim and arm this body's own cooldown.
        // `until` only has to outlast walk + the longest watch dwell (arrive() caps it at ~14s) — it exists
        // so an abandoned claim expires on its own rather than needing a release call on every exit path.
        if (c.kind === 'watch') { beltWatch = { body: self, until: now + 45000 }; self.beltWatchCd = now + U.irnd(BELT_WATCH_CD_MIN, BELT_WATCH_CD_MAX); }
        if (!self.target) arrive(now);
        return true;
      }
    }
    return false;
  }

  // pan the gaze around without moving — "taking the place in"
  function lookAround(now) {
    const dir = ambientGazeDir(now);
    setGlance(dir, U.irnd(600, 1100), now); self.dir = dir;
    self.idleUntil = now + U.irnd(2200, 4200);
    if (U.chance(0.15)) curiositySay(CURIO_LOOK, 1, now);
  }
  // CONTENT = STILL: the calm default — just be here, holding the facing, genuinely motionless for a long beat.
  // maybeGlance's `stilling` early-out suppresses the ambient swivel AND the cargo body-track, so it's true stillness.
  function standStill(now) {
    self.goal = null; self.stilling = true; self.usingProp = null; self.state = 'idle';
    self.glance = null; self.trackUntil = 0;   // drop any in-flight head-turn / box-track so nothing bleeds into the hold
    self.idleUntil = now + offbeat(now, U.irnd(4500, 9000));

    if(typeof CrewLife !== 'undefined' && deckLife.freeForLife(self,now) && !self.restSettled && now>=(self._shiftCd||0)){
      const h=deckLife.aptitudes(self);
      self._shiftCd=now+U.irnd(20000,46000);
      const kind=h.style==='kit'||h.style==='arcade'?'check':h.style==='horizon'?'watch':'settle';
      deckLife.playCue(self,kind,now+U.irnd(800,1650),Math.round(1690*h.pace),null);
    }
  }
  /* TIER D · D1 ATTENTIVE AUDIENCE — the chat-stare hold. While the Commander has COMMS focus on THIS body
     (self === chatFocusBody()) and the body is genuinely idle, it drops its wander/quirk/social life, stands
     genuinely still (reusing the CONTENT=STILL `stilling` machinery — same as standStill), and HOLDS its
     attention on the Commander: facing south, drifting toward lastCursor while the cursor is fresh (<8s) so it
     tracks you around the screen. ONE tracker — reuses the existing dirToward(→lastCursor) pattern, no second
     cursor sampler. Called TWO ways: (a) as an early-out from decideIdle so the body never CHOOSES to wander
     while held, and (b) every tick as a HOLD from the hero tick / crewEngineStep idle branch so the facing keeps
     tracking the cursor between idle decisions (crew have no maybeGlance, so the hold drives facing directly).
     Returns true when it took/holds the body. G2: reachable ONLY while free (never while activity==='task' /
     working / walking / mid-goal) — it sits BELOW the summon-seize, which the callers gate for us. */
  /* CHAT-STARE-TRACK-PURE-BEGIN — the chat-stare follow-beat throttle, extracted PURE (params + injected rnd
     only; no module state / RNG / DOM) so its cadence is unit-testable headlessly. WHY headless: the game tick is
     rAF-driven and a backgrounded CDP/preview tab freezes rAF to 0fps, so "mostly faces the Commander, only rarely
     follows the cursor" cannot be observed live — test/chat-stare-throttle.test.js extracts THIS marked block from
     source and executes it (same spirit as the D3-PURE-GEOMETRY block). Decides the chat-stare facing SOURCE —
     'commander' (face south, at the Commander) vs 'cursor' (turn to the live cursor) — and advances the per-body
     follow schedule on `b`: b.chatTrackCd = earliest time the next follow beat may open; b.chatTrackUntil = end of
     the currently-open beat. `fresh` = cursor seen within the freshness window; `reduce` = reduceMotion. rnd(lo,hi)
     is injected (U.irnd in prod) so the block carries no RNG token and stays deterministic-lint clean. */
  function chatStareTrack(b, now, fresh, reduce, rnd) {
    if (reduce) return 'commander';                                              // motion-sensitive: hold the gaze on the Commander, never chase the cursor
    if (b.chatTrackCd == null) { b.chatTrackCd = now + rnd(8000, 20000); return 'commander'; }   // first beat is delayed too — don't pounce on the cursor the instant COMMS warms
    if (fresh && now < (b.chatTrackUntil || 0)) return 'cursor';                 // mid-beat: keep following the live cursor for this short window
    if (fresh && now >= b.chatTrackCd) {                                         // cooldown elapsed + a fresh cursor → open a brief follow beat...
      b.chatTrackUntil = now + rnd(1200, 2500);
      b.chatTrackCd = b.chatTrackUntil + rnd(16000, 34000);                      // ...then a long cooldown before it may follow the cursor again
      return 'cursor';
    }
    return 'commander';                                                          // the steady state: attention on the Commander, not the mouse
  }
  /* CHAT-STARE-TRACK-PURE-END */
  function chatStareHold(now) {
    if (!self || !chatHot(now) || self !== chatFocusBody()) return false; // not the HOT-focused body → normal life. chatHot = focus set + warm (the ONE shared predicate — same definition the socialEligible/cursorBeatEligible exclusions, encounterBroken, and sweepChase key on). Cold → stop holding; the body falls to normal idle (decideIdle clears stilling on entry) and its quirks/social/mimic/chase/wander ALL resume (the exclusions key on hot too)
    if (self === agent && activity !== 'idle') return false;            // G2: working-at-desk (task) wins; and a live VOICE conversation ('talk') keeps its own listening-glances (maybeGlance) — the stare is an IDLE beat only
    if (self.working || self.unplaced) return false;                    // a live run owns the body (crew) — never stare mid-work
    if (self.state === 'walk' || self.target) return false;             // let an in-flight walk finish before holding
    if (self.goal != null && self.goal !== 'stare-chat') return false;  // don't yank it out of a deliberate goal (leisure/inspect/etc.) — it'll fall to the hold on its NEXT free decision
    // hold: genuine stillness + attention on the Commander (reuse the stilling latch so maybeGlance's stilling
    // branch and the cargo body-track stay suppressed for the hero; crew facing is driven directly below).
    self.goal = 'stare-chat'; self.stilling = true; self.usingProp = null; self.state = 'idle'; self.sitting = false;
    self.trackUntil = 0;                                                 // drop any in-flight box-track — attention is on YOU, not cargo
    // ATTENTION, NOT TRACKING (2026-07-08): the warm hold is a STEADY gaze at the Commander (south = facing YOU),
    // punctuated by the RARE cursor-follow beat — never continuous mouse-tracking. Before, any fresh cursor pointed
    // the body at it on EVERY 400ms re-affirm (and the hero re-affirms EVERY tick), so an actively-moving mouse made
    // the focused body follow the cursor for the whole 30–90s warm window, re-warmed on every message — the "it
    // follows the mouse every single time I talk to it" complaint. chatStareTrack now throttles that to a brief
    // beat (~1.2–2.5s) behind a per-body cooldown (~16–34s): under constant mousing it's an occasional flick, per
    // the gaze-drift design call ("not constantly following the mouse, only so often"). Time-based (no per-tick
    // dice), so the hero's every-tick cadence and the crew's ~400ms cadence land in the same rhythm.
    const fresh = (now - lastCursor.t) < 8000;
    const face = chatStareTrack(self, now, fresh, reduceMotion(), U.irnd);   // 'commander' (south, at YOU) vs a rare 'cursor' follow beat; advances self.chatTrackCd / self.chatTrackUntil
    self.dir = face === 'cursor' ? dirToward(self.px, self.py, lastCursor.wx, lastCursor.wy) : 'south';
    if (self.dir === 'north') self.dir = 'south';                       // never turn its back on the Commander — the face is the point (mirrors THE LOOK-UP)
    self.glance = null;                                                 // the whole body faces you; no lingering head-turn bleeding through
    self.idleUntil = now + 400;                                         // re-affirm the hold soon so the cursor beat stays live (cheap; no motion)
    return true;
  }
  // OFF-BEAT HOLD: rarely (and on its own long cooldown) stretch a single dwell to ~2.2x-3.0x — a learned rhythm that
  // suddenly refuses to end. Skipped under reduceMotion so motion-sensitive users keep the normal cadence.
  function offbeat(now, ms) {
    if (reduceMotion()) return ms;
    // J2: per-body off-beat gate — a crew dwell-stretch must NOT throttle hero/siblings (was the shared module global).
    // D2 (G5): a CREW roll is also hard-gated by the station budget (no-op for the hero); a fire arms the station gate.
    if (now >= (self.offbeatCd || 0) && U.chance(0.09 * crewBeatDamp(now))) { self.offbeatCd = now + U.irnd(70000, 140000); armBeat(now); return Math.round(ms * (220 + U.irnd(0, 80)) / 100); }
    return ms;
  }
  /* FIRST LIGHT — the newborn's first autonomous act: hold the gaze, take one slow look at the room it now
     owns, then a single dry first thought, then it just gets on with existing. Driven by studyUntil; every
     phase finite; terminates in goal=null -> decideIdle. maybeGlance is hard-gated off so the sweep is the
     ONLY head motion, and a summon seizes it (the seize block runs before this branch in the tick ladder). */
  function stepFirstWake(now) {
    if (now < agent.studyUntil) return;
    if (agent.wakePhase === 0) {
      if (U.chance(0.15)) {   // rare "finding its feet": one bounded step to an adjacent walkable tile (may no-op)
        const c = tileOf(agent.px, agent.py);
        for (const [ax, ay] of SEAT_NB) { if (geo.walkable(c.x + ax, c.y + ay, blocked)) { setPathTo({ x: c.x + ax, y: c.y + ay }); break; } }
      }
      agent.wakePhase = 1; agent.studyUntil = now + U.irnd(700, 1100); setGlance(U.pick(['east', 'west']), U.irnd(700, 1100), now); return;
    }
    if (agent.wakePhase === 1) { agent.wakePhase = 2; agent.studyUntil = now + U.irnd(700, 1100); setGlance(U.pick(['west', 'east', 'north']), U.irnd(700, 1100), now); return; }
    if (agent.wakePhase === 2) { agent.wakePhase = 3; agent.dir = 'south'; setGlance('south', U.irnd(600, 1000), now); agent.studyUntil = now + U.irnd(500, 800); return; }
    // phase 3: settle, then the one first thought, then dissolve into ordinary life (seeding the birth tile as its first haunt)
    sayFirstThought(now); noteFond(now, 1.2);
    agent.goal = null; agent.quirkKind = null; agent.wakePhase = 0; agent.state = 'idle'; agent.idleUntil = now + U.irnd(800, 1600);
  }
  // FIRST LIGHT is SILENT by design — the newborn takes in the room and says NOTHING out loud. The
  // look-around sweep (wakePhases above) carries the beat; silence is eerier and honours "no idle one-liners".
  function sayFirstThought() { /* no spoken wake line — removed */ }

  /* ---------- inner life: needs + temperament decide WHICH goal it pursues ---------- */
  // the desk-seat tile of the CURRENT body (self): the hero falls back to its synthetic module `seat`; a crew body
  // resolves its OWN assigned workstation's chair (deskSeat(deskPropFor(self.id))) — never the hero's seat, so the
  // social-refill tether (nearDesk) + the lonely planner (planSeekDesk) measure/path to each body's own desk (J2/J3).
  // null when the body has no desk (a deskless crew body simply never gets the desk-proximity social refill).
  function seatFor(body) {
    if (body === agent) return seat;
    const dp = body && deskPropFor(body.id);
    return dp ? deskSeat(dp) : null;
  }
  // is the agent loitering near its desk (its tether to the Commander)?
  function nearDesk() {
    const s = seatFor(self);
    if (!s) return false;
    const c = tileOf(self.px, self.py);
    return Math.abs(c.x - s.tx) <= 2 && Math.abs(c.y - s.ty) <= 2;
  }
  // three slow meters decay/refill by what the agent is doing; clamped 0..100. O(1), every tick.
  function tickNeeds(dt) {
    const s = dt / 1000, n = self.needs;
    const sitLeisure = self.goal === 'lounge' || (self.goal === 'use' && self.sitting);
    const observing = self.goal === 'inspect' || self.goal === 'watch' || self.goal === 'lounge' || self.goal === 'gaze';
    n.rest = U.clamp(n.rest + (self.working ? -2.1 : sitLeisure ? 3.4 : 0.35) * s, 0, 100);
    n.stim = U.clamp(n.stim + (observing ? 2.6 : self.working ? 0.6 : self.state === 'walk' ? 0.2 : -1.25) * s, 0, 100);
    n.social = U.clamp(n.social + (((self === agent) && (activity === 'task' || activity === 'talk')) ? 2.2 : (self.goal === 'tend' || nearDesk()) ? 1.6 : -0.45) * s, 0, 100);
  }
  // lonely → drift to a tile by the desk and face south (its window to the Commander); refills social
  function planSeekDesk(now) {
    if (now < (self.deskVisitCd || 0)) return false;   // checking in is useful; bouncing back after every other activity is not
    const seat = seatFor(self);   // the CURRENT body's own desk (hero → synthetic `seat`; crew → its workstation chair) — never the hero's seat for a crew body (J2/J3)
    if (!seat) return false;
    const zone = zoneFor(self);   // J3: the desk spots derive from the seat with +2 south / ±1 offsets; clamp them to the body's OWN zone like every sibling picker
    const spots = [[seat.tx, seat.ty + 1], [seat.tx - 1, seat.ty], [seat.tx + 1, seat.ty], [seat.tx, seat.ty]];
    for (const [tx, ty] of spots) {
      if (!tileInZone(zone, tx, ty)) continue;   // J3: never tether OUT of the body's zone (hero whole-floor 'multi' zone admits its own spots → byte-parity)
      if (!geo.walkable(tx, ty, blocked)) continue;
      if (setPathTo({ x: tx, y: ty })) { self.goal = 'tend'; self.useFace = 'south'; self.usingProp = null; self.studyKey = null; self.deskVisitCd = now + U.irnd(60000, 120000); if (!self.target) arrive(now); return true; }
    }
    return false;
  }
  /* After a real stretch of downtime, take one trip beyond the current room when the existing zone
     permits it. This is not free station roaming: zoneFor still limits the destination to the stable
     home/spawn radius, and setPathTo owns the normal collision-safe, reachable walk. */
  function planExplore(now) {
    if (!self || !geo || !geo.allRects || !geo.allRects.length) return false;
    // Spread the first stroll over 45 seconds instead of making every newly-idle body leave at once.
    if (!self.exploreCd) {
      self.exploreCd = now + U.irnd(1, 45000);
      return false;
    }
    if (now < self.exploreCd) return false;
    const cur = tileOf(self.px, self.py), here = roomOfLocalTile(cur.x, cur.y), zone = zoneFor(self);
    if (!here || !zone) return false;
    const rects = geo.allRects.filter(r => {
      const room = roomOfLocalTile((r.x1 + r.x2) >> 1, (r.y1 + r.y2) >> 1);
      return room && room !== here;
    });
    if (!rects.length) return false;
    for (let i = 0; i < 36; i++) {
      const r = rects[U.irnd(0, rects.length - 1)];
      const tx = U.irnd(r.x1, r.x2), ty = U.irnd(r.y1, r.y2);
      if (!tileInZone(zone, tx, ty) || !geo.walkable(tx, ty, blocked)) continue;
      const there = roomOfLocalTile(tx, ty);
      if (!there || there === here) continue;
      if (!setPathTo({ x: tx, y: ty })) continue;
      self.goal = null; self.usingProp = null; self.stilling = false; self.attn = null;
      self.drive = null; self.driveUntil = 0;
      self.exploreCd = now + U.irnd(120000, 210000);
      return true;
    }
    self.exploreCd = now + U.irnd(30000, 60000);   // retry calmly if nearby geometry has no reachable sample this beat
    return false;
  }
  // restless → short back-and-forth hops near the current tile (paces in place instead of strolling far off)
  function pace(now) {
    const cur = tileOf(self.px, self.py), dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const zone = zoneFor(self);   // P1: pace in place, but never a hop OUT of the zone
    for (let i = 0; i < 5; i++) {
      const d = dirs[U.irnd(0, 3)], step = U.irnd(1, 2), tx = cur.x + d[0] * step, ty = cur.y + d[1] * step;
      if (tileInZone(zone, tx, ty) && geo.walkable(tx, ty, blocked) && setPathTo({ x: tx, y: ty })) { self.goal = null; curiositySay(SELF_STIM, 0.4, now); return true; }
    }
    return false;
  }
  /* deep downtime → take up a VANTAGE and look out over the station (long quiet dwell).
     WAS planGazeOut: it walked to the outermost EDGE tile of the zone and faced OUTWARD — i.e. it
     walked to a wall and stared at it, which in a windowless station is exactly what it looked
     like. Same beat, same goal ('gaze'), same dwell: the body now walks to a tile with a real LINE
     OF SIGHT (a doorway it can look through, a long open run, a machine, the belt) and faces the
     thing. The contemplation survives; the drywall doesn't. */
  function planVantage(now) {
    if (!geo || !geo.allRects || !geo.allRects.length) return false;
    const zone = zoneFor(self);   // P1: a vantage inside the OWN zone — clamped, exactly as the edge-gaze was
    const cur = tileOf(self.px, self.py);
    const seen = new Set(), cands = [];
    const add = (tx, ty) => {
      const k = tx + ',' + ty;
      if (seen.has(k)) return; seen.add(k);
      if (!tileInZone(zone, tx, ty) || !geo.walkable(tx, ty, blocked)) return;
      if (tx === cur.x && ty === cur.y) return;                  // a vantage you are already standing on is not a walk
      let best = 0, face = 'south';
      for (const [dir, dx, dy] of LOOK_DIRS) { const s = lookScore(tx, ty, dx, dy, self); if (s > best) { best = s; face = dir; } }
      cands.push({ tx, ty, face, s: best });
    };
    // the standing spots BESIDE each threshold — the honest "looking through into the next room"
    for (const d of (geo.doorDefs || [])) { add(d[0], d[1]); add(d[2], d[3]); }
    // plus a sample of open floor, so the vantage isn't always the same doorway
    for (let i = 0; i < 22; i++) {
      const r = geo.allRects[U.irnd(0, geo.allRects.length - 1)];
      add(U.irnd(r.x1, r.x2), U.irnd(r.y1, r.y2));
    }
    if (!cands.length) return false;
    cands.sort((a, b) => b.s - a.s);
    const top = cands.slice(0, 5);                               // the best few, then one at random — a favourite spot, not THE spot
    for (let i = top.length - 1; i > 0; i--) { const j = U.irnd(0, i), t = top[i]; top[i] = top[j]; top[j] = t; }
    for (const c of top) {
      if (setPathTo({ x: c.tx, y: c.ty })) { self.goal = 'gaze'; self.useFace = c.face; self.usingProp = null; self.studyKey = null; if (!self.target) arrive(now); return true; }
    }
    return false;
  }

  /* ---------- rhythm: a free-running mood that re-weights the idle menu over minutes ----------
     Repeated watching reveals structure — it is clearly 'in a different mode' than ten minutes ago.
     Never overrides a summon (decideIdle only runs while idle); just tilts what it gravitates to. */
  const PHASES = [
    { tag: 'focus', rest: 0.8, stim: 0.9, soc: 1.25, restless: 1.25 },   // hovers near the desk, antsy for work
    { tag: 'roam', rest: 0.8, stim: 1.4, soc: 0.9, restless: 1.15 },     // wants to wander + study
    { tag: 'ease', rest: 1.4, stim: 0.85, soc: 1.0, restless: 0.7 },     // gravitates to the couch
    { tag: 'drift', rest: 1.2, stim: 0.7, soc: 0.85, restless: 0.55 },   // sleepy, sparse, long dwells
  ];
  // B3 DISTINCTNESS: the hero keeps the exact original clock (skew 0 → self===agent byte-parity, J1). Crew bodies
  // get a deterministic per-body TIME skew (0..PHASE_MS, from U.hash on the stable id) so their phase TRANSITIONS
  // desync — without it every body flips mood at the same now/210000 boundary (offset-but-lockstep). Now a floor of
  // N agents is in genuinely different modes AND changes mode at different instants — distinct minds, not a swarm (G3).
  const PHASE_MS = 210000;
  function phaseOf(now) {
    if (!self) return PHASES[Math.floor(now / PHASE_MS) % PHASES.length];
    const skew = self === agent ? 0 : (U.hash('ph:' + self.id) % PHASE_MS);   // hero unchanged (J1); crew time-shifted
    return PHASES[(Math.floor((now + skew) / PHASE_MS) + self.phase) % PHASES.length];   // ~3.5 min per phase, offset + skewed per body
  }

  /* ---------- quirks: rare, gated, UNPREDICTABLE one-offs — the off-screen inner life surfacing ----------
     Eerie through stillness + ambiguity (the "why did it just do that"), never spooky one-liners. */
  function maybeQuirk(now) {
    if (now < (self.quirkCd || 0)) return false;   // J2: per-body cooldown — a crew quirk must NOT throttle the hero or siblings (was the shared module global)
    let p = 0.085 * (0.6 + self.pers.restless * 0.4);
    // B3/D2: the hero's probability is UNCHANGED (J1 byte-parity). A CREW body's roll is hard-gated (p*=0) while the
    // station-wide beat gate holds — any noticeable beat anywhere on the floor (a quirk OR a D2-budgeted stroll/
    // off-beat/revisit) armed it — so the floor never beats in unison and the crew's COLLECTIVE rate stays bounded
    // (G3/G5). Not awareness: the body learns nothing about the other; it's a global rarity governor on the dice only.
    p *= crewBeatDamp(now);
    if (!U.chance(p)) return false;
    self.quirkCd = now + U.irnd(45000, 90000);    // quirks stay special — even rarer now, so each lands with weight
    armBeat(now);                                 // D2 (G5): arm the floor-wide governor — a quirk is a noticeable beat, so it also damps the NEXT crew quirk AND the station's stroll/off-beat/revisit budget (subsumes the old per-quirk lastQuirkAt)
    const r = U.irnd(0, 999);
    if (r < 320) return quirkListen(now);    // 32% — freeze + snap toward a sound only it heard
    if (r < 520) return quirkScan(now);      // 20% — one slow, deliberate subject-facing look
    if (r < 680) return quirkPonder(now);    // 16% — stops, faces away, lost in thought
    if (r < 790) return planVantage(now);    // 11% — drifts to a vantage and looks out over the station
    if (r < 870) return quirkDoorway(now) || quirkScan(now);  //  8% — stands in a doorway looking through; no threshold falls back to one calm look
    if (r < 945 && quirkVigil(now)) return true;   // ~7.5% — the VIGIL: dead-center, faces one wall, holds (falls through to the stare if no center is free)
    return quirkStare(now);                  // ~5.5% — the long stare straight at YOU (rarest, eeriest)
  }
  function startQuirk(now, kind, ms, face) {
    self.goal = 'quirk'; self.quirkKind = kind; self.usingProp = null; self.studyKey = null;
    self.sitting = false; self.working = false; self.state = 'idle'; self.studyUntil = now + ms; self.glanceCd = 0;
    if (face) { self.dir = face; setGlance(face, U.irnd(300, 600), now); }
    return true;
  }
  function quirkListen(now) { const d = lookDir(self); startQuirk(now, 'listen', U.irnd(2200, 4500), d); setGlance(d, 260, now); curiositySay(Q_LISTEN, 0.22, now); return true; }   // it snaps toward a sound — down a line of sight, not into the wall behind it
  function quirkScan(now) {
    const d = lookDir(self);
    startQuirk(now, 'scan', U.irnd(3200, 4600), d);   // one meaningful direction; never spin through all four cardinals
    return true;
  }
  function quirkPonder(now) { startQuirk(now, 'ponder', U.irnd(4000, 7000), lookDir(self, { away: true })); curiositySay(Q_PONDER, 0.4, now); return true; }   // lost in thought, turned away from you — but turned toward SOMETHING
  /* WAS quirkFaceWall — "walks to a wall and just faces it, no explanation". The unexplained detour
     is good; the wall was the problem (it read as a broken pathfind, not an inner life). It now
     walks to a THRESHOLD and stands in the doorway looking through into the next room — the same
     unexplained, silent, held beat, aimed at somewhere it isn't. */
  function quirkDoorway(now) {
    if (!geo || !geo.doorDefs || !geo.doorDefs.length) return false;
    const zone = zoneFor(self), cur = tileOf(self.px, self.py);
    const spots = [];
    for (const d of geo.doorDefs) {
      for (const [tx, ty, ox, oy] of [[d[0], d[1], d[2], d[3]], [d[2], d[3], d[0], d[1]]]) {
        if (!tileInZone(zone, tx, ty) || !geo.walkable(tx, ty, blocked)) continue;
        if (tx === cur.x && ty === cur.y) continue;
        spots.push({ tx, ty, face: dirToward((tx + 0.5) * T, (ty + 0.5) * T, (ox + 0.5) * T, (oy + 0.5) * T) });   // stand this side, look THROUGH
      }
    }
    if (!spots.length) return false;
    for (let i = spots.length - 1; i > 0; i--) { const j = U.irnd(0, i), t = spots[i]; spots[i] = spots[j]; spots[j] = t; }
    for (const s of spots.slice(0, 6)) {
      if (!setPathTo({ x: s.tx, y: s.ty })) continue;
      self.goal = 'quirk'; self.quirkKind = 'doorway'; self.useFace = s.face; self.usingProp = null; self.studyKey = null;
      if (!self.target) arrive(now);
      return true;
    }
    return false;
  }
  function quirkVigil(now) {   // walks to a room's center, holds dead still — the held emptiness (silent)
    if (!geo || !geo.allRects || !geo.allRects.length) return false;
    const zone = zoneFor(self);   // P1: the vigil stands at a rect-center INSIDE the zone (a solo whole-station zone admits every center)
    for (let t = 0; t < 24; t++) {
      const r = geo.allRects[U.irnd(0, geo.allRects.length - 1)];
      const tx = (r.x1 + r.x2) >> 1, ty = (r.y1 + r.y2) >> 1;
      if (!tileInZone(zone, tx, ty)) continue;
      if (!geo.walkable(tx, ty, blocked)) continue;
      if (!setPathTo({ x: tx, y: ty })) continue;
      self.goal = 'quirk'; self.quirkKind = 'vigil'; self.useFace = lookDirFrom(tx, ty, { except: self }); self.usingProp = null; self.studyKey = null;   // the stillness is the beat; it still has to be LOOKING at something
      if (!self.target) arrive(now);
      return true;
    }
    return false;
  }
  function quirkStare(now) {   // turns to the Commander and holds eye contact, mostly in silence
    self.goal = 'stare'; self.quirkKind = 'stare'; self.usingProp = null; self.studyKey = null;
    self.sitting = false; self.working = false; self.state = 'idle'; self.studyUntil = now + U.irnd(14000, 34000); self.glanceCd = now + 1200;
    self.dir = 'south'; setGlance('south', 700, now); curiositySay(Q_STARE, 0.18, now);   // mostly silent — the stillness is the unsettling part
    return true;
  }

  /* ---------- the agent ACTS ON the station: place / rearrange its OWN decor (rare, safety-railed) ---------- */
  function emptySpotNear() {
    if (!geo || !station || !station.canPlaceProp) return null;
    const cur = tileOf(self.px, self.py);
    const belts = new Set(((geo && geo.belts) || []).map(b => b.x + ',' + b.y));
    for (let tries = 0; tries < 40; tries++) {
      const x = cur.x + U.irnd(-5, 5), y = cur.y + U.irnd(-5, 5);
      if (Math.abs(x - cur.x) + Math.abs(y - cur.y) < 2) continue;
      if (!geo.walkable(x, y, blocked)) continue;                 // free floor (no blocking prop / desk / chamfer)
      if (belts.has(x + ',' + y)) continue;                       // not on a belt
      if (seat && x === seat.tx && y === seat.ty) continue;       // not the work seat
      const t = AGENT_DECOR[U.irnd(0, AGENT_DECOR.length - 1)];
      if (!station.canPlaceProp(t, x, y, 1, 1).ok) continue;      // model: on a deck, no prop overlap (never the Commander's stuff)
      for (const [ax, ay] of SEAT_NB) if (geo.walkable(x + ax, y + ay, blocked) && !belts.has((x + ax) + ',' + (y + ay))) return { x, y, t, ax: x + ax, ay: y + ay };
    }
    return null;
  }
  function maybePlace(now) {
    if (now < placeCd || !station || !station.addProp || !geo) return false;
    if (!U.chance(0.5)) return false;                              // even when eligible, only sometimes
    if (agentDecor.length >= 3) {                                  // at cap -> sometimes REARRANGE: remove one of ITS OWN (a fresh one may return later)
      if (!U.chance(0.5) || !station.removeProp) return false;
      const id = agentDecor[U.irnd(0, agentDecor.length - 1)];
      const p = geo.props && geo.props.find(q => q.id === id);
      if (!p) { const i = agentDecor.indexOf(id); if (i >= 0) agentDecor.splice(i, 1); return false; }
      let ap = null; for (const [ax, ay] of SEAT_NB) if (geo.walkable(p.x + ax, p.y + ay, blocked)) { ap = { x: p.x + ax, y: p.y + ay }; break; }
      if (!ap || !setPathTo({ x: ap.x, y: ap.y })) return false;
      placeCd = now + U.irnd(120000, 240000);
      self.goal = 'place'; self.placeTarget = null; self.removeId = id; self.useFace = dirToward(ap.x * T, ap.y * T, (p.x + 0.5) * T, (p.y + 0.5) * T);
      if (!self.target) arrive(now);
      return true;
    }
    // Floor-wide decor cap. Counts BY TYPE rather than by what this session placed, because that is the
    // only form that survives a reload (ownPlaced does not) — the trade is that the Commander's own
    // plants count too. Raised 5 -> 8 alongside the wider AGENT_DECOR list: with three types a cap of 5
    // meant "a couple of each", with nine it would have meant most of them never appear at all.
    if ((geo.props || []).filter(p => AGENT_DECOR.indexOf(p.t) >= 0).length >= 8) return false;
    const spot = emptySpotNear();
    if (!spot || !setPathTo({ x: spot.ax, y: spot.ay })) return false;
    placeCd = now + U.irnd(120000, 240000);
    self.goal = 'place'; self.placeTarget = spot; self.removeId = null; self.useFace = dirToward(spot.ax * T, spot.ay * T, (spot.x + 0.5) * T, (spot.y + 0.5) * T);
    if (!self.target) arrive(now);
    return true;
  }

  /* ---------- power-down: go dormant in a BED if one is reachable, else where it stands ---------- */
  /* A BED is the one leisure prop a dormant body should actually occupy, and until 2026-07-29 nothing
     ever did: sleep() powered down on the spot even with a bunk two tiles away, because the bed had no
     `use` row and sleep() had no walk. This claims the mattress the same way planCouchSit claims a
     cushion (occupiedSeats), so two bodies never stack on one bed and the claim is released by the same
     releaseSeat() paths. Returns false when there is no reachable in-zone bed, which is what keeps the
     standing fallback intact.

     SEAT LAW / THE BED EXCEPTION (2026-08-10, Commander's call): the body now goes IN the bed. This is
     NOT the sit pose the seat law bans — a bolt-upright chair pose parked on a mattress was the exact
     bug that law was written against. It is a third pose (`lying`): the body renders on the mattress
     clipped to the bed's top plane, and the QUILT is painted over it (PropSprites.drawOver), so all you
     see is a head on the pillow and the swell of a body under the covers. The claim, the walk and the
     one-sleeper-per-bed rule are unchanged; only the pose and the dwell are. */
  /* WHERE A SLEEPER DRAWS. The head belongs on the pillow — the bed's own art puts that at the top of
     the 2×2 footprint — so the anchor is derived DOWN from the head, not up from the feet: a body draws
     from its feet, and skins differ in height by several pixels, so a fixed foot offset lands short
     bodies with their faces in the quilt. `visTopPy` is the top of the sprite as it was ACTUALLY drawn
     last frame (drawAgent records it); the first frame after lying down uses the 15px fallback body's
     height and the next frame corrects it. Clamped so a corrupt/absent read can never fling the body
     off the mattress. */
  const BED_HEAD_TOP = 1;   // px below the bed's top edge where the head-top rests (on the pillow's lit crown)
  function bedAnchor(bed, who) {
    const bodyH = (who && who.visTopPy != null && who.seatPy != null)
      ? Math.max(8, Math.min(30, who.seatPy - who.visTopPy)) : 15;
    return { px: (bed.x + (bed.w || 1) / 2) * T, py: bed.y * T + BED_HEAD_TOP + bodyH };
  }
  /* the BED a body is actually dormant in, or null. Derived from live state every time it is asked
     (goal + the claimed prop + the catalog's use row) rather than trusted from the `lying` flag alone,
     so a bed reclaimed mid-nap can never leave a body posed on a mattress that is no longer there. */
  function lyingBed(b) {
    if (!b || !b.lying || b.goal !== 'sleep' || !b.usingProp || !geo || !geo.props) return null;
    const p = propById(b.usingProp);
    return (p && (propUse(p) || {}).kind === 'bed') ? p : null;
  }
  /* ONE WALK, NOT ONE PER PROP (perf, 2026-10-20). The prop pass asked, for EVERY prop, which body sleeps in it and which
     sits on it — a crew.find per prop, each lyingBed a geo.props.find — O(props² × bodies) per frame: ~1.5 ms on a
     furnished 300-prop station with sleepers, 12 ms at 600. propById reads the floor's props through an id index (the
     FIRST prop with an id, as props.find answered), rebuilt whenever the projected prop list is replaced or resized —
     rederive hands over a fresh array on every edit and nothing mutates it in place. bodyPropIndex() walks [agent,
     ...crew] once per frame and keeps the FIRST body per bed and per seat: the hero, then the crew in order — exactly
     what `(agent && … === p) ? agent : crew.find(…)` picked. */
  let propIndexOf = null, propIndexLen = -1, propIndex = null;
  function propById(id) {
    const props = geo && geo.props;
    if (!props) return undefined;
    if (props !== propIndexOf || props.length !== propIndexLen) {
      propIndex = new Map();
      for (const q of props) if (!propIndex.has(q.id)) propIndex.set(q.id, q);
      propIndexOf = props; propIndexLen = props.length;
    }
    return propIndex.get(id);
  }
  function bodyPropIndex() {
    const sleeper = new Map(), sitter = new Map();   // bed prop -> the body dormant in it · prop id -> the body seated on it
    for (const b of [agent, ...crew]) {
      if (!b) continue;
      const bed = lyingBed(b);
      if (bed && !sleeper.has(bed)) sleeper.set(bed, b);
      if (b.seated && !b.lying && !sitter.has(b.usingProp)) sitter.set(b.usingProp, b);
    }
    return { sleeper, sitter };
  }
  function planBedSleep(now, reviewBedId = null, reviewZone = null) {
    if (!geo || !geo.props || !geo.props.length) return false;
    releaseSeat();                                             // STALE-CLAIM RULE (see planCouchSit)
    const zone = reviewZone || zoneFor(self);
    const beds = geo.props.filter(p => { const u = propUse(p); return u && u.kind === 'bed' && (!reviewBedId || p.id===reviewBedId); });
    if (!beds.length) return false;
    const order = U.irnd(0, beds.length - 1);
    for (let k = 0; k < beds.length; k++) {
      const bed = beds[(order + k) % beds.length];
      if (occupiedSeats.has(bed.id + ':0')) continue;              // one sleeper per bed — it is not a couch
      const w = bed.w || 1;
      const sx = bed.x + ((w - 1) >> 1), sy = bed.y;               // the mattress tile the walk is anchored to
      if (!tileInZone(zone, sx, sy)) continue;                     // P1: render tile must be in-zone
      for (const [dx, dy] of SEAT_NB) {
        const ax = sx + dx, ay = sy + dy;
        if (!tileInZone(zone, ax, ay)) continue;                   // P1: and so must the tile it walks to
        if (!geo.walkable(ax, ay, blocked)) continue;
        if (!setPathTo({ x: ax, y: ay })) continue;
        occupiedSeats.add(bed.id + ':0'); self.seatKey = bed.id + ':0';
        // IN the bed: pendSeat is the render anchor takeSeat() consumes ON ARRIVAL. The exact head
        // position is re-derived every frame from the drawn sprite (bedAnchor — skins differ in height),
        // so this is only the seed; what matters here is that a mattress claim now carries a pose.
        // `lying` is NOT set here, and must never be: it is what the renderer draws the body on the
        // mattress by, so setting it at PLAN time teleported the body into the bed the instant it
        // decided to nap — the walk across the room never rendered ("I clicked the bed and the agent
        // transferred into it"). The pose is earned by arriving; arrive() sets it after takeSeat().
        self.pendSeat = bedAnchor(bed, self);
        self.goal = 'sleep'; self.usingProp = bed.id; self.studyKey = null; self.quirkKind = null;
        self.useSit = false; self.useFace = 'south'; self.working = false;
        if (!self.target) arrive(now);                             // already beside the bed → power down now
        return true;
      }
    }
    return false;
  }
  function sleep(now) {
    if (planBedSleep(now)) return true;                    // a bed is always preferred to the deck
    releaseSeat();   // going dormant ON FOOT: whatever seat this body still held, it is not in it now (a stale claim here would block that cushion/mattress for the session)
    self.goal = 'sleep'; self.usingProp = null; self.studyKey = null; self.quirkKind = null;
    self.sitting = false; self.working = false; self.state = 'idle';   // dormant STANDING where it stands — never seated: a sit pose on a chairless tile reads as "sitting on air"; the sit anim is reserved for an actual seat (SEAT LAW: the desk chair, or a stool/chair prop)
    self.glance = null;                                      // frozen: maybeGlance skips goal==='sleep', so no lingering cooldown to leak
    self.studyUntil = now + U.irnd(20000, 55000);
    curiositySay(SLEEP_LINE, 0.3, now);
    return true;
  }

  /* ---------- caretaker rounds: a deliberate 2-3 stop lap of the station, an ownership beat at each ----------
     TIER D · D5 beat 1 — INSPECTION ROUNDS: for the HERO (the OVERSEER) only, when crew are WORKING in the hero's
     zone, the rounds prefers a supervisor stop ~2 tiles behind each working crew body (reusing the D3 watch-a-peer
     stand-point geometry) with a shorter FACE-THE-WORKER hold than a D3 social watch (a glance, not a study). With
     no working crew in-zone (incl. every N=1 floor), rounds behave EXACTLY as before — the worker scan appends
     nothing, draws no RNG, and the shuffle/pick run over the identical stop list. */
  // D5 beat 1: the supervisor stand-point ~2 tiles behind a working body, inside the observer's zone, facing the
  // worker. Same "behind" geometry as planWatch (approach from where the observer already is), returned as a
  // ready {tx,ty,face} stand so it slots straight into the rounds queue. null if no in-zone stand-tile resolves.
  function supStandBehind(obs, worker) {
    const zone = zoneFor(obs);
    const wt = tileOf(worker.px, worker.py);
    const dx = Math.sign(obs.px - worker.px) || 0, dy = Math.sign(obs.py - worker.py) || 0;
    const cands = [];
    for (const dist of [2, 3, 1]) cands.push({ x: wt.x + dx * dist, y: wt.y + dy * dist });
    cands.push({ x: wt.x + 2, y: wt.y }, { x: wt.x - 2, y: wt.y }, { x: wt.x, y: wt.y + 2 }, { x: wt.x, y: wt.y - 2 });
    for (const c of cands) {
      if (!tileInZone(zone, c.x, c.y) || !geo.walkable(c.x, c.y, blocked)) continue;
      if (c.x === wt.x && c.y === wt.y) continue;
      return { tx: c.x, ty: c.y, face: dirToward((c.x + 0.5) * T, (c.y + 0.5) * T, (wt.x + 0.5) * T, (wt.y + 0.5) * T), sup: true };
    }
    return null;
  }
  function maybeRounds(now) {
    if (now < (self.roundsCd || 0) || !geo || typeof PropAnchor === 'undefined') return false;
    const zone = zoneFor(self);   // P1: a caretaker lap stays inside the zone (no straddling into the next room)
    const cur = tileOf(self.px, self.py), stops = [];
    for (const p of (geo.props || [])) if (isWorkstationProp(p.t) && p.agentId === self.id && tileInZone(zone, p.x, p.y) && (Math.abs(p.x - cur.x) + Math.abs(p.y - cur.y)) <= 11) stops.push({ prop: p });   // desk check, never a tour of decorative blockers
    const belts = (geo.belts || []).filter(b => tileInZone(zone, b.x, b.y)); if (belts.length) stops.push({ belt: belts[U.irnd(0, belts.length - 1)] });
    // D5 beat 1 (HERO-ONLY): fold in a supervisor stop behind each crew body WORKING in the hero's zone. Guarded on
    // self===agent so crew rounds are byte-identical (crew never scan crew — zero crew-side diff); the whole block is
    // skipped (no RNG) when there are no working crew in-zone, so an N=1 floor is unchanged.
    if (self === agent) {
      for (const b of crew) {
        if (!b || !b.working || b === self) continue;
        const bt = tileOf(b.px, b.py);
        if (!tileInZone(zone, bt.x, bt.y)) continue;   // only supervise crew inside the hero's own zone (containment)
        const stand = supStandBehind(self, b);
        if (stand) stops.push({ sup: stand });
      }
    }
    if (stops.length < 2) return false;
    for (let i = stops.length - 1; i > 0; i--) { const j = U.irnd(0, i), t = stops[i]; stops[i] = stops[j]; stops[j] = t; }   // shuffle
    const q = [];
    for (const st of stops.slice(0, U.irnd(2, 3))) {
      if (st.sup) { q.push(st.sup); continue; }   // D5: a ready supervisor stand — already {tx,ty,face,sup} + zone-checked
      const foot = st.belt ? { x: st.belt.x, y: st.belt.y, w: 1, h: 1 } : st.prop;
      const a = PropAnchor.deriveAnchor(foot, geo, { approach: 'auto', extra: st.belt ? beltUnion() : blocked });
      if (a && tileInZone(zone, a.tx, a.ty)) q.push({ tx: a.tx, ty: a.ty, face: a.face });   // the stand-tile of each stop stays in-zone too
    }
    if (q.length < 2) return false;
    self.roundsQueue = q; self.roundsCd = now + U.irnd(60000, 130000);
    return roundsNext(now);
  }
  function roundsNext(now) {
    while (self.roundsQueue && self.roundsQueue.length) {
      const s = self.roundsQueue.shift();
      if (setPathTo({ x: s.tx, y: s.ty })) { self.goal = 'rounds'; self.useFace = s.face; self.roundsSup = !!s.sup; if (!self.target) arrive(now); return true; }
    }
    self.goal = null; self.roundsQueue = null; self.idleUntil = now + U.irnd(400, 1400); return true;   // lap complete -> back to the menu
  }

  /* SPATIAL MEMORY — affection accrues at a tile each time the agent chooses to dwell there. Over a long
     watch one or two haunts emerge: it starts drifting back to them, and grieves if one is taken away. */
  function noteFond(now, amt) {
    if (!self || !self.fond) return;
    const t = tileOf(self.px, self.py), k = t.x + ',' + t.y;
    self.fond.set(k, Math.min(40, (self.fond.get(k) || 0) + amt));   // cap so a haunt can fade and shift over time
    if (self.fond.size > 28) { let lo = Infinity, lk = null; for (const [kk, v] of self.fond) if (v < lo) { lo = v; lk = kk; } if (lk) self.fond.delete(lk); }
  }
  // the one haunt that clearly leads the pack, or null (so revisits read as a real favorite, not random)
  function favTile() {
    if (!self || !self.fond) return null;
    let best = null, bv = 0, second = 0;
    for (const [k, v] of self.fond) { if (v > bv) { second = bv; bv = v; best = k; } else if (v > second) second = v; }
    if (bv < 8 || bv < second + 3) return null;
    const [x, y] = best.split(',').map(Number); return { x, y, score: bv };
  }
  // rarely, drawn back to its favorite spot just to be there a while (gated by a long cooldown + a real favorite)
  function maybeRevisit(now) {
    if (now < (self.revisitCd || 0)) return false;
    // D2 (G5): station budget — a CREW body skips a haunt-revisit while the station gate holds, so N crew don't all
    // drift to their favorites at once (no-op for the hero → N=1 parity). A skip leaves revisitCd untouched, so the
    // beat simply re-considers on the next idle tick once the gate expires — no starvation.
    if (crewBeatDamp(now) < 1) return false;
    const f = favTile(); if (!f) return false;
    if (!tileInZone(zoneFor(self), f.x, f.y)) return false;   // P1: a remembered haunt outside the new zone isn't revisited (a zone change must not strand revisit — it just no-ops this beat)
    const cur = tileOf(self.px, self.py);
    if (cur.x === f.x && cur.y === f.y) { self.revisitCd = now + U.irnd(40000, 80000); return false; }
    if (!geo.walkable(f.x, f.y, blocked) || !setPathTo({ x: f.x, y: f.y })) return false;
    self.goal = 'revisit'; self.useFace = lookDirFrom(f.x, f.y, { except: self }); self.usingProp = null; self.studyKey = null;   // back at the haunt, looking at whatever made it a haunt
    self.revisitCd = now + U.irnd(60000, 120000);
    armBeat(now);   // D2 (G5): a haunt-revisit walk is a noticeable beat — count it against the station budget
    if (!self.target) arrive(now);
    return true;
  }
  // grief walk: return to the very spot it used to stand and face where its thing was, then let go
  function planMourn(now) {
    if (!pendingMourn) return false;
    const m = pendingMourn; const [sx, sy] = m.spotKey.split(',').map(Number);
    let dest = null;
    if (geo.walkable(sx, sy, blocked)) dest = { x: sx, y: sy };
    else { const a = PropAnchor.deriveAnchor({ x: m.tx, y: m.ty, w: 1, h: 1 }, geo, { approach: 'auto', extra: blocked }); if (a && geo.walkable(a.tx, a.ty, blocked)) dest = { x: a.tx, y: a.ty }; }
    if (!dest) { pendingMourn = null; return false; }
    // P1 (A1): grief never walks OUT of the zone. The mourned spot is normally in-zone already (fond
    // accrues where the body dwells, which is in-zone), but a cross-zone removal is released unmourned
    // rather than dragging the body across the floor — containment outranks the singleton grief beat.
    if (!tileInZone(zoneFor(self), dest.x, dest.y)) { self.fond.delete(m.spotKey); pendingMourn = null; return false; }
    const cur = tileOf(self.px, self.py), here = cur.x === dest.x && cur.y === dest.y;
    if (!here && !setPathTo({ x: dest.x, y: dest.y })) { pendingMourn = null; return false; }
    self.goal = 'mourn'; self.usingProp = null; self.studyKey = null;
    self.useFace = dirToward((dest.x + 0.5) * T, (dest.y + 0.5) * T, (m.tx + 0.5) * T, (m.ty + 0.5) * T);
    self.fond.delete(m.spotKey);                  // grieve it, then release it — don't loop on an empty tile forever
    pendingMourn = null;
    if (here || !self.target) arrive(now);        // already standing on the spot? grieve in place
    return true;
  }

  // THE WANT ENGINE — replaces the flat dice roll. Whichever drive is most unmet (tilted by temperament,
  // the current mood phase, + how long since real work) leads; novelty + rare quirks interrupt. The SAME
  // planners run, but now there is a legible reason behind every move so it stops reading as aimless.
  function decideIdle(now) {
    if(typeof CrewLife !== 'undefined' && (self._addressed || (self===agent && activity!=='idle')))return;
    self.stilling = false;                            // every fresh decision starts clean (standStill re-sets it)
    if (chatStareHold(now)) return;                   // TIER D · D1: the Commander has COMMS focus on this body → give it your attention, don't choose to wander (G2: chatStareHold self-gates OFF while activity==='task'/working, so a summon still wins)
    if (crewRestGate(now)) return;                    // THE CREW SETTLE (idle renderer, flag): the station rests → start nothing new, hold still where it stands
    // The grief + novelty reflexes read the MODULE pendingMourn/novelty queues, which are the HERO's awareness
    // (scanNovelty/maybeMourn only run for the hero). A crew body must NOT consume the hero's queue (J2) — gate
    // both reflexes to self===agent so only the hero acts on them. Crew get their idle life from the want-engine below.
    if (self === agent) {
      if (pendingMourn && planMourn(now)) return;      // grief reflex: a beloved spot was just emptied — go stand where it was
      if (novelty.length && planInspect(now)) return;  // curiosity reflex: a fresh placement always wins
      if (maybeBoardPost(now)) return;                 // TIER D · D5 beat 2: OVERSEER surveys the MISSION BOARD when the queue is non-empty (rare, 2-4min cd, board in-zone; ARMS the station budget on fire — not damp-gated, crewBeatDamp is a hero no-op). HERO-ONLY. Draws ZERO RNG when the queue is empty / cd unexpired ⇒ a no-queue floor is byte-identical.
    }
    if(typeof CrewLife !== 'undefined' && self._returnVisit && deckLife.freeForLife(self,now) && deckLife.resumeBreak(now))return;
    if (maybeQuirk(now)) return;                       // rare unpredictable detour — the eerie inner life surfacing
    // AUTONOMOUS PROP PLACEMENT — REMOVED (Thronglet direction). The agent no longer drops
    // plant/coffee/cans/poster on random floor tiles (it read as nonsensical clutter). It still
    // USES the Commander's placed props (couch/TV/arcade) via planProp below — that stays.
    const n = self.needs, p = self.pers, ph = phaseOf(now), idleAge = now - (self.lastTaskAt || now);
    /* THE NAP (2026-08-10). A placed BED was mostly furniture: the only route into it was the drift-mood
       power-down below, which is mood-gated AND rest-gated and so almost never fired. This lane is the
       bed's own: a body with nothing to do for two minutes goes and gets in one. It is bounded on three
       sides — the idle stretch, a per-body cooldown (7-15 min, so it reads as an occasional nap and not
       a habit), and planBedSleep itself, which returns false unless there is a free, in-zone, reachable
       bed. No bed on the floor ⇒ this costs one filter and nothing changes.
       Waking is NOT this lane's job and must never be: every summon path already seizes a dormant body
       (setActivityFor for crew, the activity==='task' summon-seize in tick for the hero), which covers a
       typed prompt, a schedule firing, a channel message and a delegation alike. */
    if (idleAge > 120000 && now >= (self.napCd || 0) && U.chance(0.5) && planBedSleep(now)) { self.napCd = now + U.irnd(420000, 900000); return; }
    if (ph.tag === 'drift' && idleAge > 45000 && n.rest > 50 && U.chance(0.22) && sleep(now)) return;   // deep downtime in the wind-down mood -> power down where it stands
    if (idleAge > 60000 && planExplore(now)) return;                                  // after a while, deliberately visit another reachable room inside the stable home range
    /* TIER D SELECTION (hoisted 2026-07-02 — live-soak fix): these three used to sit INSIDE the `top < 28`
       CONTENT branch below, but contentment is correct-but-rare in practice (stim/social decay while idle —
       the Pass-7 note), so chase/social/mimic were almost never even CONSULTED and the observed live rate was
       ~zero despite correctly-tuned lanes. They now run at EVERY idle re-decide (matching the rate model the
       D3/D4 constants were calibrated against). Safe to hoist: each maybe* is fully self-gated (the 8-15min
       chase gate + cursor fresh/moving, the 5-8min social lane + slot + pair cooldowns, the mimic per-body
       cooldown + cursor gate + D2 station budget, and all the eligibility/goal==null checks) — consulting more
       often changes WHEN they're considered, never their budgets; the lanes remain the rate governors. Position
       preserves every existing precedence: chat-stare > hero reflexes > quirk > sleep > chase > social > mimic
       > the want-engine — identical RNG draw ORDER on the old (content) reachable passes, and on quiet paths
       (stale cursor / no pair / lanes closed) all three no-op BEFORE any roll, so N=1 unattended stays
       byte-identical. */
    if (maybeChase(now)) return;         // TIER D · D4 THE CHASE: ultra-rare (8-15 min station cooldown, one chaser ever, mutually exclusive with a live social beat, cursor fresh+MOVING) — breaks toward the cursor, pursues, stops+stares, walks off. Rolled FIRST but hardest-gated: most idle decisions never even reach the roll.
    if (maybeSocial(now)) return;        // TIER D · D3: a rare SILENT social encounter (huddle/watch/border/half-follow) between idle neighbors — bounded movement, one live station-wide, zone-clamped, per-pair cooldown (G3/G4/G5); selected here at the idle cadence off neighborsOf (K4 — never off observing another encounter)
    if (maybeMimic(now)) return;         // TIER D · D4 CURSOR-MIMIC: a rare quirk-band head-only follow of the moving cursor (3-6s, per-body 45-90s cooldown, station-gated); reduceMotion → a single glance
    if(typeof CrewLife !== 'undefined' && deckLife.freeForLife(self,now) && deckLife.takeFive(now))return;
    if (maybeJoinBar(now)) return;       // rare, same-room reuse: join exactly one existing bar sitter on another stool
    /* FOLLOW-THROUGH (continuity of attention, drive half). The three drives were re-raced from scratch on
       every re-decide, so PARTLY satisfying one could flip the winner and send the body off to an unrelated
       category mid-thought — the same incoherence `attn` fixes spatially. The drive that most recently took
       the wheel now keeps a small edge (x1.25) for a short window, so a thought gets finished before the next
       one starts. It is a NUDGE, never a lock: the hold is only armed when the winner CHANGES (never extended
       by winning again), so it always lapses and the body is re-raced free — and 1.25 is far too small to
       out-argue a genuinely unmet need. */
    const held = (now < (self.driveUntil || 0)) ? self.drive : null;
    const HOLD = 1.25;
    const wRest = (100 - n.rest) * (0.7 + 0.6 * p.homebody) * ph.rest * (held === 'rest' ? HOLD : 1);
    const wStim = ((100 - n.stim) * (0.7 + 0.6 * p.curious) + Math.min(35, idleAge / 4500) * p.restless) * ph.stim * (held === 'stim' ? HOLD : 1);   // boredom climbs with downtime
    const wSoc = (100 - n.social) * ph.soc * (held === 'soc' ? HOLD : 1);
    const top = Math.max(wRest, wStim, wSoc);
    if (top < 28) {                                                                    // content -> mostly STILL (the eerie calm); the old 100%-motion calm read as restless
      // (chase/social/mimic selection HOISTED above — see the TIER D SELECTION block — so it runs on every
      // idle re-decide, not only the rare content pass. This branch keeps its CONTENT=STILL character.)
      if (maybeMutualGlance(now)) return;  // C-Beat2: a quiet noticing between two idle neighbors — gaze-only; maybeMutualGlance holds self.idleUntil past its own glance so the beat stays two-sided, then ends by timeout
      if (U.chance(0.10) && maybeRevisit(now)) return;                                 //   occasionally drift back to its favorite spot
      const r = U.irnd(0, 99);
      if (r < 62) standStill(now);                                                      //   62% just stand and be here
      else if (r < 84) lookAround(now);                                                 //   22% a slow look around
      else wander(now);                                                                 //   16% a short stroll
      return;
    }
    // a drive is about to LEAD (the content branch above returned, so none of this arms while merely content):
    // arm the follow-through window if — and only if — the wheel has changed hands. Ties keep the branch
    // ladder's own precedence below (rest > soc > stim) so the two can never disagree about who won.
    const win = top === wRest ? 'rest' : top === wSoc ? 'soc' : 'stim';
    if (win !== held) { self.drive = win; self.driveUntil = now + U.irnd(12000, 22000); }
    if (top === wRest) { if (U.chance(0.7) && planRest(now)) return; }                  // tired usually rests; sometimes it simply carries on living
    else if (top === wSoc) { if (U.chance(0.65) && planSeekDesk(now)) return; }         // desk check is meaningful, not the mandatory half of a loop
    else {                                                                             // bored / restless
      // TIER D · D5 beat 3 — QUEUE-AWARE IDLE BIAS: while the visible task/mission queue is non-empty, the OVERSEER
      // (hero only) leans harder into a purposeful caretaker lap (which visits desks / belts / the board — the
      // work-adjacent points) rather than an aimless beat — a WEIGHT shift (x1.5, never absolute), not new movement.
      // The multiplier derives from missionPinCounts (cached, no RNG) so the U.chance draw count is UNCHANGED; a
      // no-queue floor keeps the exact 0.3 (byte-identical), and crew (self!==agent) always use 0.3.
      // ENTERTAINMENT FIRST (2026-08-08). Bored, and there is a games room in reach? Go and play.
      // This is the branch idle downtime actually lands in, and until now it could not reach a
      // single leisure prop (see planPlay) — the whole reason a station full of arcade machines
      // read as scenery. Ahead of the caretaker lap on purpose: a lap is what you do when there is
      // nothing better, and the Commander placing a pinball table is them saying there is.
      if (U.chance(0.55) && planPlay(now)) return;                                      //   bored + something fun placed -> often play, never always
      const roundsBias = (self === agent && (missionPinCounts(now)[0] | 0) > 0) ? 0.4 : 0.12;
      if (U.chance(roundsBias) && maybeRounds(now)) return;                             //   do a deliberate caretaker lap (purpose, not aimless)
      if (n.stim < 42 && planPOI(now)) return;                                         //   study a machine / watch a belt
      // the vantage beat is a PUNCTUATION MARK, not a pastime. At 0.35 after 30s it became the most
      // common thing the hero did (measured: 98 of 259 idle samples) and the floor read as a body
      // wandering off to stare at nothing every few seconds. Rarer, and only after a long quiet.
      if (idleAge > 60000 && U.chance(0.12) && planVantage(now)) return;                //   long quiet -> take up a vantage and look out over the station
      if (p.restless * ph.restless > 1.0 && pace(now)) return;                          //   antsy -> pace in place
    }
    // graceful fallbacks so it never freezes
    if (U.chance(0.45 * p.curious) && planPOI(now)) return;
    if (U.chance(0.18 * p.homebody) && planProp(now)) return;
    if (U.chance(0.45)) lookAround(now); else wander(now);
  }

  // head-turns that sell "alive": track passing cargo, fidget at the desk, glance at new kit, look around
  function maybeGlance(now) {
    if (!agent || agent.unplaced) return;
    if (activity === 'talk') {
      // a voice conversation: don't let the gaze wander, but if he's actively LISTENING to the Commander,
      // give small acknowledging looks (mostly toward the camera) so he reads as engaged, not frozen.
      const lst = typeof Voice !== 'undefined' && Voice.isListening && Voice.isListening();
      if (lst && agent.state !== 'walk' && now >= (agent.glanceCd || 0) && !(agent.glance && agent.glance.until > now)) {
        setGlance(U.pick(['south', 'south', 'east', 'west']), U.irnd(450, 850), now);
        agent.glanceCd = now + U.irnd(1400, 2800);
      }
      return;
    }
    if (agent.state === 'walk') return;                              // walking owns the facing
    if (agent.goal === 'sleep') return;                             // dormant: hold dead still (no head-turns)
    if (agent.restSettled && agent.stilling) return;                // THE CREW SETTLE: held still for the station's rest — no look-up, no swivel, until the wake
    if (agent.goal === 'firstwake') return;                        // FIRST LIGHT: stepFirstWake is the SOLE facing driver — no random flicks polluting the deliberate sweep
    if (agent.goal === 'mimic' || agent.goal === 'chase') return;   // TIER D · D4: stepMimic/stepChase is the SOLE facing driver — no cargo-track/ambient flick hijacking the cursor follow / pursuit-stare
    if (agent.glance && agent.glance.until > now) return;
    if (now < (agent.glanceCd || 0)) return;
    // ── THE LOOK-UP ───────────────────────────────────────────────────────────────────────────────────
    // The eerie centerpiece (Thronglet direction): rarely, while idle, the agent STOPS, turns to face you —
    // tracking your cursor, never showing its back — holds the gaze a beat too long, then turns back and
    // carries on as if nothing happened. Silent. The self-interruption + the held stare is what reads as
    // "it chose to look at ME," not animation. setGlance alone turns the whole sprite then auto-reverts, so
    // it resumes cleanly. A long hard floor (agent.lookCd) means look-ups never cluster; the chance jumps
    // right after you do something (cursor hovering near it, or you just returned to the tab).
    if (activity !== 'task' && !agent.working && now >= (agent.lookCd || 0)
        && (agent.stilling || agent.goal == null || agent.goal === 'inspect' || agent.goal === 'tend'
            || agent.goal === 'gaze' || agent.goal === 'rounds' || agent.goal === 'revisit'
            || agent.goal === 'watch' || agent.goal === 'lounge')) {
      let p = 0.03;                                                                 // ambient: ~one look-up every few minutes
      if ((now - lastCursor.t) < 4000 && Math.hypot(lastCursor.wx - agent.px, lastCursor.wy - agent.py) < 3.2 * T) p = 0.30;   // you're hovering near it
      if (now < userReturnUntil) p = Math.max(p, 0.30);                             // you just came back to the tab
      if (U.chance(p)) {
        const stale = (now - lastCursor.t) > 8000;
        let dir = stale ? 'south' : dirToward(agent.px, agent.py, lastCursor.wx, lastCursor.wy);
        if (dir === 'north') dir = 'south';                                         // never turn its back for the look-up — the face is the point
        let hold;
        if (deepLocks < 1 && U.chance(0.12)) { hold = U.irnd(2000, 2500); deepLocks++; }   // the rare long "deep lock" (~1 per session)
        else hold = U.irnd(650, 1200);                                              // the common micro look-up — a beat too long
        agent.trackUntil = 0;                                                       // drop any in-flight cargo body-track
        setGlance(dir, hold, now);                                                  // glance only → turns to you, then auto-reverts (clean resume)
        agent.glanceCd = now + hold + U.irnd(500, 1100);                            // a quiet beat before normal glancing resumes
        agent.lookCd = now + U.irnd(90000, 130000);                                 // HARD FLOOR: look-ups never cluster
        return;
      }
    }
    // watching a belt → follow the nearest box
    if (agent.goal === 'watch') {
      const box = nearestBox();
      if (box && box.d < 80) { setGlance(dirToward(agent.px, agent.py, box.x, box.y), U.irnd(500, 900), now); agent.glanceCd = now + U.irnd(700, 1400); return; }
    }
    // lounging on the couch: eyes settle on the TV (base facing), with the odd glance around the room
    if (agent.goal === 'lounge') {
      if (U.chance(0.25)) { setGlance(lookDir(agent, { exclude: agent.useFace }), U.irnd(400, 800), now); agent.glanceCd = now + U.irnd(2600, 5200); }   // eyes off the screen for a beat — at something, not at the wall behind the couch
      else agent.glanceCd = now + U.irnd(1200, 2400);
      return;
    }
    // THE LONG STARE: hold the gaze on the Commander, only the rare slow head-tilt — the stillness is the point
    if (agent.goal === 'stare') {
      if (U.chance(0.15)) { setGlance(U.pick(['south', 'east', 'west']), U.irnd(500, 1100), now); agent.glanceCd = now + U.irnd(2200, 4500); }
      else { agent.dir = 'south'; agent.glanceCd = now + U.irnd(1600, 3200); }
      return;
    }
    // GRIEF: hold the gaze on the empty spot, only the rarest slow shift — the stillness carries it
    if (agent.goal === 'mourn') {
      if (U.chance(0.08)) { setGlance(agent.useFace, U.irnd(600, 1200), now); agent.glanceCd = now + U.irnd(3000, 6000); }
      else { agent.glanceCd = now + U.irnd(1600, 3200); }
      return;
    }
    // a quirk in progress: the calm scan already chose one subject; the others mostly hold with a rare flick
    if (agent.goal === 'quirk') {
      if (agent.quirkKind === 'vigil') { agent.glanceCd = now + 6000; return; }   // the VIGIL holds dead still — zero head-turns, the held emptiness
      if (agent.quirkKind !== 'scan' && U.chance(0.3)) setGlance(lookDir(agent), U.irnd(400, 800), now);
      agent.glanceCd = now + U.irnd(1200, 2600);
      return;
    }
    // AT A PROP (W2): the prop's own fidget cadence. An absorbing thing with something moving on it
    // (a tank, a screen, a holo pet) holds the gaze and is only rarely looked away from; everything
    // else gets the busier "using it while taking the room in" rhythm. The look-away always has a
    // subject (lookDir), and never doubles back onto the prop the body is already facing.
    if (agent.goal === 'use') {
      const b = agent.useBeat, span = b ? b.fidget : [2000, 4000];
      if (now < (agent.nextFidget || 0)) return;
      agent.nextFidget = now + U.irnd(span[0], span[1]);
      if (U.chance(b && b.track ? 0.08 : 0.25)) { setGlance(lookDir(agent, { exclude: agent.useFace }), U.irnd(600, 1000), now); agent.glanceCd = now + U.irnd(3000, 5000); }
      return;
    }
    // working at the desk: glance at a freshly placed thing nearby, else fidget-look up from the screen
    if (agent.working) {
      if (novelty.length) {
        const n = novelty[novelty.length - 1], nx = (n.tx + 0.5) * T, ny = (n.ty + 0.5) * T;
        if (Math.hypot(nx - agent.px, ny - agent.py) < 130) {
          setGlance(dirToward(agent.px, agent.py, nx, ny), U.irnd(700, 1200), now); agent.glanceCd = now + U.irnd(3000, 5000);
          curiositySay(n.kind === 'belt' ? CURIO_NEW_BELT : CURIO_NEW_PROP, 0.4, now); return;
        }
      }
      if (now > (agent.nextFidget || 0)) { setGlance(U.pick(['east', 'west', 'south']), U.irnd(500, 950), now); agent.nextFidget = now + U.irnd(9000, 20000); agent.glanceCd = now + 3000; }
      return;
    }
    // a true quiet hold (CONTENT=STILL): suppress BOTH the cargo body-track below AND the ambient swivel — only a rare slow shift breaks it
    if (agent.stilling) {
      if (now < (agent.glanceCd || 0)) return;
      if (U.chance(0.18)) { setGlance(ambientGazeDir(now), U.irnd(450, 800), now); agent.glanceCd = now + U.irnd(6000, 11000); }
      else agent.glanceCd = now + U.irnd(5000, 9000);
      return;
    }
    // a box trundles past an idle agent → turn the WHOLE BODY to track it (held by trackUntil in tick), not just the eyes
    if (U.chance(0.6)) { const box = nearestBox(); if (box && box.d < 56) { const bd = dirToward(agent.px, agent.py, box.x, box.y); setGlance(bd, U.irnd(500, 1000), now); agent.dir = bd; agent.trackUntil = now + U.irnd(1200, 2600); agent.glanceCd = now + U.irnd(3000, 5500); return; } }
    // idle / studying / tending / gazing / on a rounds stop: occasional ambient look around
    if ((agent.goal === 'inspect' || agent.goal === 'tend' || agent.goal === 'gaze' || agent.goal === 'rounds' || agent.goal == null) && U.chance(0.32)) { setGlance(ambientGazeDir(now), U.irnd(450, 850), now); agent.glanceCd = now + U.irnd(4500, 8000); }
  }

  // IDLE CHATTER — REMOVED (Thronglet direction). The agent no longer narrates itself with random
  // one-liners while idle: the sentient/eerie read now comes from GAZE and STILLNESS, not captions.
  // Kept as a no-op so every existing call site stays valid without edits. say() is untouched, so real
  // task replies AND the one-shot FIRST-LIGHT thought (which routes through say() directly) still speak.
  function curiositySay() { /* silenced by design — the stillness is the point */ }

  function tick(dt, now) {
    for(const body of [agent,...crew].filter(Boolean)){body._gaitStart={x:body.px,y:body.py,odo:body.odo||0};body._travelStep=0;body._resolvedTravelHeading=null;}
    if (!agent || agent.unplaced || !geo || awakeFrozen) return;   // frozen during the awakening: the newborn holds still, facing the Commander
    self = agent;                                                  // B1: the hero tick runs with self===agent (engine core reads the current body via self) — byte-identical hero path
    if (!agent.lastTaskAt) agent.lastTaskAt = now;                 // anchor downtime at the first live tick
    // TIER D · D3 — STATION-LEVEL SLOT SWEEP (G4): the whole-encounter hard timeout + broken-participant check run
    // here EVERY tick, independent of any body's own stepper — so even if BOTH participants get seized in the same
    // tick (neither runs its per-body guard), the slot ALWAYS frees. self===agent here (set below/above), and
    // endEncounter is idempotent; this is the belt-and-suspenders that makes the slot un-leakable.
    if (socialBeat && (now >= socialBeat.until || encounterBroken(now))) endEncounter(now);
    /* TIER E — THE GATHERING, at station level for the same belt-and-suspenders reason as the sweep
       above: the phase machine, the hard timeout and the SCATTER check must run even on a tick where
       no participant's own stepper does, or a seized assembly could hold the floor. Stamping
       `stationBusyAt` here (rather than in an event handler) keeps "is the station attended" a single
       read of live state instead of a second bookkeeping surface that could drift out of date. */
    if (stationAttended(now) || cursorPresent(now)) stationBusyAt = now;
    stepGatheringStation(now);
    wakeSettledCrew(now);                                         // THE CREW SETTLE: the rest just ended → every settled body decides again on THIS tick (before stepCrew and the hero below)
    if (!gathering && !cineRested(now)) maybeGather(now);         // ...and a resting station calls no new gathering (one in progress runs out on its own rules)
    sweepChase(now);                                              // TIER D · D4: station-level chase sweep (G4) — a seized/despawned/chat-focused chaser ALWAYS frees the lock same-tick, independent of its own stepper
    decayHabits(now);                                             // habituation fades (see FORGET_MS) — a floor watched for an hour must not run out of things worth looking at
    tickNeeds(dt);                                              // the inner meters drain/refill by what it is doing
    if (!agent.sitting && !agent.seated) ensureAgentValid();       // CONTAINMENT BACKSTOP (2026-07-12): a standing hero off the floor re-homes NOW, not at the next refit (rederive was the only caller — any missed frame-shift left it adrift until then)
    stepCrew(dt, now);                                             // the OTHER agents wander the station while idle (the hero is below)
    const SPEED = 34 * (agent.pers ? agent.pers.pace : 1);         // temperament: each agent walks at its own pace
    // settle: a beat of sitting (loading context) before the screens light + typing latches on
    if (agent.goal === 'work' && !agent.working && agent.settleUntil && now >= agent.settleUntil) { agent.working = true; agent.settleUntil = 0; }
    // body-track: keep the torso turned to a tracked box for a beat after the glance (whole-body attention, eased by glanceCd)
    if (agent.goal == null && agent.state !== 'walk' && agent.trackUntil > now) { const box = nearestBox(); if (box && box.d < 90) agent.dir = dirToward(agent.px, agent.py, box.x, box.y); }
    // self-heal a stuck walker: the walk pose with nowhere to go (target + path both gone —
    // e.g. a BUILD MODE re-bake cleared the in-flight path, or a path came back empty). The idle
    // re-decision below is gated on state !== 'walk', so without this the legs cycle in place
    // forever (moonwalk). Drop to idle and let this same tick re-path / re-summon.
    if (agent.state === 'walk' && !agent.target && (!agent.pathPts || agent.pathIdx >= agent.pathPts.length)) {
      agent.state = 'idle'; agent.idleUntil = 0;
    }
    // G4 feature 1 — THE AWAIT INVARIANT (runs ABOVE the desk-trip): while blocked on a permission.prompt the
    // hero is seized to its WAIT ANCHOR instead of its desk. It walks there, then holds an eerie waiting pose
    // (drawn as 'awaiting'). This overrides the desk-trip (gated on !awaitPrompt below) so a run that blocks
    // mid-task visibly leaves the desk and waits — the honest "needs you" body. Cleared by permission.response.
    if (awaitPrompt) {
      if (awaitArrived) {
        // WAITING: stand at the anchor, facing it, shifting weight (a slow, patient, unsettling stillness).
        agent.sitting = false; agent.working = false; agent.state = 'idle';
        if (awaitAnchor && awaitAnchor.face) agent.dir = awaitAnchor.face;
      } else if (!awaitAnchor) {
        // no anchor resolvable (walled-in board, no seat) — wait in place, standing, facing the camera.
        agent.goal = 'awaiting'; agent.sitting = false; agent.working = false; agent.state = 'idle'; agent.dir = 'south'; awaitArrived = true;
      } else if (agent.goal === 'awaitwalk' && agent.state !== 'walk' && (!agent.pathPts || agent.pathIdx >= agent.pathPts.length)) {
        // start (or, if already at the tile, finish) the walk to the anchor.
        const cur = tileOf(agent.px, agent.py);
        if (cur.x === awaitAnchor.tx && cur.y === awaitAnchor.ty) { agent.goal = 'awaiting'; awaitArrived = true; agent.dir = awaitAnchor.face || 'south'; }
        else if (!setPathTo({ x: awaitAnchor.tx, y: awaitAnchor.ty })) { agent.goal = 'awaiting'; awaitArrived = true; agent.dir = awaitAnchor.face || 'south'; }   // unreachable → wait where it stands
      }
      maybeGlance(now);   // the occasional camera glance while waiting rides the existing glance system
    }
    // THE DESK-TRIP INVARIANT: while activity==='task' the agent is seized HERE — this block runs ABOVE every
    // idle/leisure branch in the tick ladder, and all of those are gated on activity==='idle', so the agent
    // walks to the workstation and STAYS seated working until activity flips off 'task' (the branch below then
    // stands it up). Never add a branch that moves the body while activity==='task'. NOTE: chat.js now ARMS
    // 'task' REACTIVELY — the moment a run makes its first real tool call (walkToDesk), not the instant the
    // Commander sends a message — so a question answered from memory never triggers this. Once armed it holds
    // for the rest of the run. The talk/task mapping still lives in classify.js (stanceFor) + classify.test.js.
    if (operators) operators.sync(agent,agent.id);
    if (!awaitPrompt && activity === 'task' && stepOperator(agent,agent.id,dt,now)) return;
    // Start the desk trip on the same tick that summons the body.
    if (!awaitPrompt && activity === 'task' && agent.goal !== 'work') {
      if (agent.goal !== 'summon') { releaseSeat(); if (chaseId === agent.id) chaseId = null; agent.chase = null; agent.mimic = null; agent.goal = 'summon'; agent.sitting = false; agent.working = false; agent.stilling = false; agent.usingProp = null; agent.watchProp = null; agent.target = null; agent.pathPts = null; agent.pauseUntil = 0; agent.pauseLook = null; agent.state = 'idle'; agent.dir = 'north'; agent.thinkUntil = typeof CrewLife !== 'undefined' ? now : now + U.irnd(400, 1200); curiositySay(SELF_ONDUTY, 0.9, now); }
      if (agent.goal === 'summon' && now >= agent.thinkUntil) goToSeat(now);
    }
    if (!awaitPrompt && activity === 'task' && agent.goal === 'work' && !agent.sitting && !agent.target && now >= (agent.workRetryAt || 0)) goToSeat(now);
    if (activity !== 'task' && (agent.goal === 'work' || agent.goal === 'summon' || agent.goal === 'operate')) {
      agent.goal = null; agent.sitting = false; agent.working = false; agent.thinkUntil = 0; agent.settleUntil = 0; agent.pathPts = null; agent.target = null; agent.state = 'idle'; agent.idleUntil = now + (typeof CrewLife !== 'undefined'?1050:200); agent.lastTaskAt = now; agent.taskViaConveyor = false;   // just finished real work → relaxed, downtime clock resets
    }
    // freshly placed thing + free to roam → divert and go check it out (even mid-stroll), throttled
    if (activity === 'idle' && novelty.length && agent.goal === null && !agent.working && !agent.sitting && now >= (agent.noticeCd || 0)) {
      if (planInspect(now)) agent.noticeCd = now + 1500;
    }
    maybeGlance(now);   // head-turns over the top of whatever else the agent is doing
    chatStareHold(now); // TIER D · D1: if the Commander has COMMS focus on the hero + it's idle, hold its attention on you (faces south; rare throttled cursor-follow beat) — runs AFTER maybeGlance so the stare owns the final facing. Self-gates OFF while activity==='task'/mid-goal/walking, so the summon-seize above always wins (G2)
    // TIER D · D3: a live social encounter drives the body (walk-to-rendezvous → hold → break). The guard enforces
    // the whole-encounter hard timeout + the partner-broken check EVERY tick (G4/K3), then stepSocial (re)paths or
    // holds. It sits BELOW the summon-seize block above (which flips goal off 'social' via encounterBroken → the
    // survivor releases this tick, K3), so work always wins (G2). Only runs while genuinely idle+on the social goal.
    if (activity === 'idle' && agent.goal === 'social') { if (!stepSocialGuard(now)) stepSocial(now); }
    // TIER E: the hero is usually THE OVERSEER, so it needs the same stepper the crew get, at the same
    // depth — below the summon-seize, gated on genuinely idle, so a summon scatters the assembly.
    if (activity === 'idle' && agent.goal === 'gather') { if (!gathering || !agent.gather) releaseFromGathering(agent, now, false); else { const keep = self; self = agent; try { stepGather(now); } finally { self = keep; } } }
    // TIER D · D4: the hero's cursor-mimic (head-only) / THE CHASE (walk-pursue-stare) steppers. Both sit BELOW the
    // summon-seize block (which flips goal off 'mimic'/'chase') so work always wins (G2). Only while genuinely idle.
    if (activity === 'idle' && agent.goal === 'mimic') stepMimic(now);
    if (activity === 'idle' && agent.goal === 'chase') stepChase(now);
    // W4: the hero side of the passing acknowledgement (see maybeAcknowledge — gaze + a raised hand,
    // no slot, no movement). Self-gated on activity==='idle' inside, so a summoned hero never waves.
    maybeAcknowledge(now);
    if (stepTraffic(agent, dt, now)) {
      // Traffic holds only the walk; harness state and the current goal stay intact.
    } else if (agent.target) {
      // belt-yield: about to cross a belt with cargo bearing down → pause and let it pass (only on a casual stroll)
      if (now >= (agent.pauseUntil || 0) && now >= (agent.yieldCd || 0) && agent.goal == null && shouldYieldToCargo()) {
        agent.pauseUntil = now + U.irnd(450, 850); agent.pauseLook = 'cargo'; agent.yieldCd = now + 2600;
      }
      if (now < (agent.pauseUntil || 0)) {
        // a deliberate hold mid-walk: stand, and (for a look-back / yield) turn toward what stopped it
        agent.state = 'idle';
        if (agent.pauseLook === 'back') agent.dir = agent.pauseDir;
        else if (agent.pauseLook === 'cargo') { const b = nearestBox(); if (b) agent.dir = dirToward(agent.px, agent.py, b.x, b.y); }
      } else {
        let dx = agent.target.x - agent.px, dy = agent.target.y - agent.py, d = Math.hypot(dx, dy);
        let more = !!(agent.pathPts && agent.pathIdx < agent.pathPts.length);
        // Consume reached corners in this frame, then spend its movement step on the next leg.
        while (more && (d < 1e-6 || (d < CORNER_LOOK && canRoundCorner(agent)))) {
          nextWaypoint();
          dx = agent.target.x - agent.px; dy = agent.target.y - agent.py; d = Math.hypot(dx, dy);
          more = !!(agent.pathPts && agent.pathIdx < agent.pathPts.length);
          if (now < (agent.pauseUntil || 0)) break;
        }
        if (now < (agent.pauseUntil || 0)) { agent.state = 'idle'; }
        else if (more ? (d < 1e-6 || (d < CORNER_LOOK && canRoundCorner(agent))) : d < 1.1) {   // early hand-over, no snap — see stepCrewToSeat's note
          if (more) nextWaypoint();
          else { agent.px = agent.target.x; agent.py = agent.target.y; arrive(now); }
        } else {
          const s = stepGait(agent, dx, dy, d, SPEED, !more, dt);
          gaitMove(agent, dx, dy, d, s); agent.state = 'walk';
        }
      }
    } else if (agent.goal === 'use') {
      // lounging at a prop: hold the pose until the dwell timer ends, then drift back to wandering
      if (agent._acting?.next && now >= agent._acting.end) deckLife.advanceBreak(agent,now);
      if (now >= agent.useUntil) { releaseSeat(); agent.goal = null; agent.usingProp = null; agent.useBeat = null; agent.sitting = false; agent.state = 'idle'; agent.idleUntil = now + U.irnd(400, 1200); }
    } else if (agent.goal === 'lounge') {
      // sitting on the couch watching the TV: maybeGlance animates the gaze; clear both props when done
      if (now >= agent.useUntil) { releaseSeat(); agent.goal = null; agent.usingProp = null; agent.watchProp = null; agent.sitting = false; agent.state = 'idle'; agent.idleUntil = now + U.irnd(400, 1200); }
    } else if (agent.goal === 'rounds') {
      if (now >= agent.studyUntil) roundsNext(now);   // ownership pause done -> walk to the next stop (or end the lap)
    } else if (agent.goal === 'sleep') {
      // releaseSeat like the 'use'/'lounge' arms above — a BED sleeper holds a mattress claim (planBedSleep)
      // and waking without dropping it would block that bed for the rest of the session.
      if (now >= agent.studyUntil) { releaseSeat(); agent.goal = null; agent.usingProp = null; agent.sitting = false; agent.glanceCd = 0; agent.state = 'idle'; agent.idleUntil = now + U.irnd(600, 1800); }   // wakes naturally from dormancy
    } else if (agent.goal === 'inspect' || agent.goal === 'watch' || agent.goal === 'tend' || agent.goal === 'gaze' || agent.goal === 'quirk' || agent.goal === 'stare' || agent.goal === 'mourn' || agent.goal === 'revisit' || agent.goal === 'post') {
      // observing / tending / gazing / a quirk / the long stare / grief / a haunt revisit / D5 board-survey: hold until the dwell ends (maybeGlance animates it), then re-decide
      if (now >= agent.studyUntil) {
        const back = (agent.goal === 'inspect' || agent.goal === 'watch') ? agent.useFace : null;   // a glance back at what it studied as it turns away
        agent.goal = null; agent.usingProp = null; agent.studyKey = null; agent.quirkKind = null; agent.state = 'idle'; agent.idleUntil = now + U.irnd(1400, 3000);
        if (back && U.chance(0.5)) setGlance(back, U.irnd(500, 900), now);
      }
    } else if (agent.goal === 'firstwake') {
      stepFirstWake(now);   // FIRST LIGHT ritual sequencer (sits BELOW the summon-seize block, so a summon always wins)
    } else if (agent.goal === 'social') {
      // TIER D · D3: hero in a social encounter with no active target = the HOLD phase. The guard/stepSocial (run
      // above, before `if (agent.target)`) own the facing + lifecycle; this branch only STOPS the ladder from
      // reaching decideIdle, which would stomp the encounter with a wandering beat.
      agent.state = 'idle';
    } else if (agent.goal === 'gather') {
      // TIER E: the overseer standing before the crowd. Same job — keep the ladder off decideIdle.
      agent.state = 'idle';
    } else if (agent.goal === 'mimic' || agent.goal === 'chase') {
      // TIER D · D4: mimic (head-only follow) / chase (stare phase, or a between-repaths beat) with no active
      // target. stepMimic/stepChase (run above) own the facing + lifecycle; this branch only STOPS the ladder
      // from reaching decideIdle, which would stomp the beat with a wandering pick.
      agent.state = 'idle';
    } else if (activity === 'idle' && agent.state !== 'walk' && !agent.sitting && now >= agent.idleUntil) {
      decideIdle(now);
    }
    // BODIES ARE SOLID: last thing in the tick, once stepCrew (above) and the hero's own walk block have
    // both committed this frame's positions — resolve any pair that ended up inside each other. Position
    // is the ONLY thing it touches, so it can't reorder or pre-empt a single decision made above it.
    separateBodies(now);
    if(agent)finishGait(agent);for(const body of crew)finishGait(body);
  }

  /* ---------- render ----------
     frame() is a CRASH-GUARD WRAPPER around frameBody(): it schedules the NEXT rAF FIRST (so a throw in the
     render body can never permanently kill the loop), then runs the body in try/catch. A throwing frame is
     logged ONCE per distinct message (no per-frame spam); after RENDER_FAULT_LIMIT consecutive throws it paints
     an honest "RENDER FAULT" overlay while still attempting frames, and a single clean frame resets the counter.
     frameBody() therefore never ADDS a callback — the wrapper owns scheduling, so exactly one is ever alive
     (double-scheduling was the old early-out bug). The one swap: stillVerdict, last in the body, cancels that
     booking and books again from its fresh verdict. */
  let renderFaults = 0;         // consecutive throwing frames
  let lastFaultMsg = '';        // de-dupe console spam: only log a NEW error message
  const RENDER_FAULT_LIMIT = 30;

  /* The backdrop the station floats in — THE VOID by default, or whichever the commander picked
     (SpaceBG owns the registry + the selection; StationUI's appearance section sets it). Base
     fill included, so callers never pre-fill. `cam` lets finite-distance layers parallax; the
     fallback exists because a missing SpaceBG must still leave a black stage, not a stale frame. */
  function drawBackdrop(now, cam) {
    // A LANDED station has no sky to draw: the ground layer covers the whole frame in world
    // space below, so building and blitting a starfield underneath it would be pure waste.
    if (typeof Terrain !== 'undefined' && Terrain.active()) {
      ctx.fillStyle = Terrain.baseColor(); ctx.fillRect(0, 0, cv.width, cv.height);
      return;
    }
    if (typeof SpaceBG !== 'undefined') SpaceBG.draw(ctx, cv.width, cv.height, now, cam);
    else { ctx.fillStyle = '#040302'; ctx.fillRect(0, 0, cv.width, cv.height); }
    if (sceneRenderer?.night) { ctx.fillStyle = 'rgba(2,7,15,.11)'; ctx.fillRect(0, 0, cv.width, cv.height); }
  }
  const reviewPerformance = { enabled:false, samples:[] };
  let reviewParts = null, reviewStamp = 0;
  function reviewMark(name) {
    if (!reviewParts) return;
    const t=performance.now();reviewParts[name]=(reviewParts[name]||0)+t-reviewStamp;reviewStamp=t;
  }
  function frame(now, force) {
    raf = 0;
    if (paceTimer) { clearTimeout(paceTimer); paceTimer = 0; }   // exactly one booking alive (redrawNow / start call in directly)
    const pace = paceMs(now);
    { const d = now - lastRafAt; if (lastRafAt && d > 2 && d < 50) vsyncMs = !vsyncMs || d < vsyncMs ? d : vsyncMs + (d - vsyncMs) * 0.02; lastRafAt = now; }
    /* UI FIRST (2026-10-26, Andrew: "laggy … especially when opening windows … it should never lag"). Opening a window is
       the heaviest thing the page does in one go — build its content, style and lay it out, seat it on the dock — and on a big
       station a floor draw is ~30 ms, so a draw landing in the same frames pushed the window's first paint out by a frame or
       more (measured on a copy of his station, 11 windows: click → window on screen, median 168 ms → 102 ms with the floor held
       while the window opens; the worst, SETTINGS, 631 → 431). A window opening asks the floor to stand aside for a moment:
       no draw until the hold ends (at most YIELD_MAX_MS — the sheet's rise is ~220 ms), then the normal pace. The simulation
       reads the real clock, so nothing is lost but those frames; a forced draw (a resize blanked the bitmap) still draws. */
    if (yieldWait(now, force) > 0) { scheduleFrame(pace); return; }   // scheduleFrame books the first vsync after the hold
    paceLowRate = pace >= PACE_TIMER_MIN_MS;
    // RENDER PACING: not this vsync. Half a vsync of slack draws on the vsync NEAREST the pace (never a whole one late)
    if (force !== true && now - lastDrawnAt < pace - Math.max(1, Math.min(vsyncMs || 2, 17) / 2)) { skippedFrames++; scheduleFrame(pace); return; }
    lastDrawnAt = now; pacedDraws++;
    if (dueWatch <= now) noteDueDraw(now);   // STILL: this draw lands the change the still floor waited on (the dueWatch readout)
    scheduleFrame(pace);   // schedule next frame FIRST — a throw below can't kill the loop
    const drawStart = performance.now(), bakedBefore = cache;   // only rebake() (and loadStation) replace the bake
    const reviewStart=reviewPerformance.enabled?drawStart:0;
    reviewParts=reviewPerformance.enabled?{}:null;reviewStamp=reviewStart;
    try {
      frameBody(now);
      if (renderFaults) { renderFaults = 0; lastFaultMsg = ''; }   // a clean frame clears the fault state
    } catch (e) {
      renderFaults++;
      const msg = (e && e.message) || String(e);
      if (msg !== lastFaultMsg) { lastFaultMsg = msg; try { console.error('[world] render frame threw (x' + renderFaults + '):', e); } catch (_) {} }
      if (renderFaults >= RENDER_FAULT_LIMIT) { try { drawRenderFault(); } catch (_) {} }
    } finally {
      // a frame that baked the station paid a one-off cost (~2.5 s on a big floor), not the floor's steady draw: it must neither
      // seed the budget nor tip a healthy floor into STRAINED DETAIL, which only full-detail probes under the exit line undo
      if (cache === bakedBefore) {
        noteDrawCost(performance.now() - drawStart);   // FRAME BUDGET: what this draw really cost the main thread
        noteStrain(performance.now() - drawStart);     // STRAINED DETAIL: the same cost, raw (a probe is judged on its own draw)
      }
      if(reviewPerformance.enabled && reviewPerformance.samples.length<3600)reviewPerformance.samples.push({t:now,ms:performance.now()-reviewStart,parts:reviewParts});
      reviewParts=null;
    }
  }

  // an honest fault overlay: the station render loop is faulting, and the app SAYS SO rather than freezing on a
  // stale frame (truthful telemetry). Screen-space, VT323 + phosphor glow, drawn on the raw device pixels.
  function drawRenderFault() {
    if (!ctx || !cv) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.imageSmoothingEnabled = false;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const cx = cv.width / 2, cy = cv.height / 2;
    ctx.font = Math.round(28 * (window.devicePixelRatio || 1)) + 'px VT323, monospace';
    ctx.shadowColor = 'rgba(255,80,60,0.9)'; ctx.shadowBlur = 12 * (window.devicePixelRatio || 1);
    ctx.fillStyle = '#ff5a3c';
    ctx.fillText('RENDER FAULT', cx, cy);
    ctx.font = Math.round(14 * (window.devicePixelRatio || 1)) + 'px VT323, monospace';
    ctx.shadowBlur = 6 * (window.devicePixelRatio || 1);
    ctx.fillStyle = '#ffb0a0';
    ctx.fillText('the station render loop is faulting — reload if this persists', cx, cy + Math.round(26 * (window.devicePixelRatio || 1)));
    ctx.shadowBlur = 0; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  }

  let linkStaleDim = false;   // E1: set once per frame — dims the live-telemetry draws when the SSE bridge is down
  let lastTtlSweepAt = 0;     // E2: throttle the paired-state TTL sweep to once per second (never per-frame)
  // Conservative render-only culling. Keep a generous margin for raised bodies,
  // labels and projected shadows; state and light-source collection still run.
  function propOnScreen(p) {
    const x=p.x*T,y=p.y*T,w=(p.w||1)*T,h=(p.h||1)*T,pad=64;
    return (x+w+pad)*scale+panX>=0 && (x-pad)*scale+panX<=cv.width &&
      (y+h+pad)*scale+panY>=0 && (y-pad)*scale+panY<=cv.height;
  }

  // Door occluders share the base material's detail plate, then re-enter the
  // same painter order. The original canvas remains the geometry/fallback source.
  function drawDoorSurface(ctx, d) {
    if (!(typeof IndustrialTextures !== 'undefined' && typeof IndustrialTextures.drawBase === 'function'
      && IndustrialTextures.drawBase(ctx, d.image, d.x, d.y))) ctx.drawImage(d.image, d.x, d.y);
  }
  const TAGGED_PROPS = { outbox: 1, missionboard: 1, trophycase: 1, airlock: 1 };   // the props propremaster.js approvedState tags
  /* a tagged prop's room, side walls included: the tag stays centred under its prop while it overhangs no further than the
     wall's own thickness, and is nudged in only where it would run past the hull's outer face. (Clamped to the floor itself,
     the walker's OUTBOX-by-the-wall tag slid under the next bay's name plate, which hid its count.) */
  function tagRoomOf(p) {
    const r = lwRoomBox(p.x, p.y); if (!r) return null;
    const side = ((typeof StationBake !== 'undefined' && StationBake.WALL && StationBake.WALL.side) || 0) + 2;   // + lwRoomBox's 2px inset
    return { x: r.x - side, y: r.y, w: r.w + side * 2, h: r.h };
  }
  // Keep the saved geometry and routing plan untouched. Use the original
  // y-sort, roster, lights and armature for every visible operator station.
  function visibleOperators() {
    const bays=typeof FloorRoutes!=='undefined' && FloorRoutes.stations?.(station,geo);
    return bays?.length ? bays.filter(b=>!b.hidden) : [];
  }
  function drawLitProp(p, work, live) {
    PropSprites.draw(p, work, live);
    if (!sceneRenderer || !PropSprites.canLightResponse || !PropSprites.canLightResponse(p)) return;
    // Sample the physical footprint, not elevated sprite pixels inside the
    // projected wall. The response stays in this item's existing depth slot.
    const light = sceneRenderer.sampleLight((p.x + (p.w || 1) / 2) * T,
      (p.y + (p.h || 1) * .65) * T);
    PropSprites.drawLightResponse(p, light);
  }

  function paintPropShadows(g, worldRes) {
    g.save();
    try {
      if (worldRes > 0) g.setTransform(worldRes,0,0,worldRes,0,0); else g.setTransform(scale,0,0,scale,panX,panY);
      g.imageSmoothingEnabled=false;
      if(typeof Path2D!=='undefined'&&geo&&geo.zoneGrid){
        if(shadowReceiverGeo!==geo){
          shadowReceiverGeo=geo;shadowReceiverPath=new Path2D();
          for(let yy=0;yy<geo.ROWS;yy++)for(let xx=0;xx<geo.COLS;){
            if(geo.zoneGrid[yy*geo.COLS+xx]==null){xx++;continue;}
            const start=xx;while(xx<geo.COLS&&geo.zoneGrid[yy*geo.COLS+xx]!=null)xx++;
            shadowReceiverPath.rect(start*T,yy*T,(xx-start)*T,T);
          }
        }
        g.clip(shadowReceiverPath);
      }
      sceneRenderer?.shadeDeck?.(g, geo, worldRes > 0 ? null : propOnScreen);
      PropSprites.setCtx(g);
      if(typeof PropRemaster!=='undefined')PropRemaster.paintDeck?.(g,geo,station,worldRes>0?null:propOnScreen);
      if(geo&&geo.props)for(const p of geo.props)if(worldRes>0||propOnScreen(p))PropSprites.drawShadow(p,station&&station.mountOf?station.mountOf(p):null);
      if(desk&&!deskPropId)PropSprites.drawShadow({t:'desk',x:desk.tx,y:desk.ty,w:desk.w,h:desk.h},null);
    } finally {g.restore();PropSprites.setCtx(ctx);}
  }

  function invalidatePropShadows() { if (propShadowLayer) propShadowLayer.stamp = null; }
  function drawPropShadows() {
    if(typeof PropSprites==='undefined'||!PropSprites.drawShadow)return;
    if(!propShadowLayer){
      const image=document.createElement('canvas'),g=image.getContext('2d');
      if(!g){paintPropShadows(ctx,0);return;}
      propShadowLayer={image,g,stamp:null};
      image.addEventListener('contextlost',()=>{propShadowLayer=null;},{once:true});
    }
    const layer=propShadowLayer;
    const maxDim=geo?Math.max(geo.W||0,geo.H||0):0;
    const worldRes=maxDim>0?Math.min(4,Math.max(1,Math.min(Math.ceil(scale||1),Math.floor(4096/maxDim)))):0;
    if(worldRes>0&&geo.W*worldRes<=4096&&geo.H*worldRes<=4096){
      const stamp=['w',worldRes,geo.W,geo.H,deskPropId,desk&&desk.tx,desk&&desk.ty,desk&&desk.w,desk&&desk.h].join('|');
      if(layer.stamp!==stamp||layer.geo!==geo||layer.bake!==cache){
        const iw=Math.ceil(geo.W*worldRes),ih=Math.ceil(geo.H*worldRes);
        if(layer.image.width!==iw||layer.image.height!==ih){layer.image.width=iw;layer.image.height=ih;}
        layer.g.setTransform(1,0,0,1,0,0);layer.g.clearRect(0,0,iw,ih);paintPropShadows(layer.g,worldRes);
        layer.stamp=stamp;layer.geo=geo;layer.bake=cache;
      }
      ctx.save();if(typeof PropRemaster!=="undefined" && PropRemaster.isProjection?.())ctx.imageSmoothingEnabled=true;
      try{ctx.drawImage(layer.image,0,0,geo.W,geo.H);}finally{ctx.restore();}
      return;
    }
    const stamp=[scale,panX,panY,cv.width,cv.height,deskPropId,desk&&desk.tx,desk&&desk.ty,desk&&desk.w,desk&&desk.h].join('|');
    if(layer.stamp!==stamp||layer.geo!==geo||layer.bake!==cache){
      if(layer.image.width!==cv.width||layer.image.height!==cv.height){layer.image.width=cv.width;layer.image.height=cv.height;}
      layer.g.clearRect(0,0,cv.width,cv.height);paintPropShadows(layer.g,0);
      layer.stamp=stamp;layer.geo=geo;layer.bake=cache;
    }
    ctx.save();
    try{ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(layer.image,0,0);}finally{ctx.restore();}
  }

  let cameraHudNodes = null, cameraHudAt = -Infinity;
  function updateCameraHud(now) {
    if (now - cameraHudAt < 250 || typeof WorldRenderer === 'undefined') return;
    cameraHudAt = now;
    if (!cameraHudNodes) {
      const root = document.querySelector('.cam-hud'); if (!root) return;
      cameraHudNodes = { root, label: root.querySelector('.cam-label'), rec: root.querySelector('.cam-rec'), feed: root.querySelector('.cam-feed') };
    }
    const subject = camLock ? bodyForAgent(camLock.id) : null;
    const readout = WorldRenderer.cameraReadout({geo,
      viewport: WorldRenderer.visibleRect({scale,panX,panY,width:cv.width,height:cv.height}),
      subject: subject && !subject.unplaced ? {name:subject.name,px:bodyPosX(subject),py:bodyPosY(subject)} : null,
      linked: !!chanES && chanES.readyState === 1 && !linkDown(now), paused: bridgePaused});
    const n=cameraHudNodes;
    for (const [node,text] of [[n.label,readout.label],[n.rec,readout.indicator],[n.feed,readout.feed]])
      if(node && node.textContent!==text)node.textContent=text;
    if(n.root.getAttribute('data-feed')!==readout.state)n.root.setAttribute('data-feed',readout.state);
  }
  function frameBody(now) {
    stillBegin();   // STILL: this frame judges itself (stillVerdict, after the scene) — a throw below leaves it not-still
    const gap = now - last, dt = Math.min(64, gap); last = now; fnow = now;
    const slices = simSlices(gap, now);   // RENDER PACING: one step at draw rate; real-time slices while the pacer holds a low rate
    linkStaleDim = linkDown(now);   // recompute the honest link state before any telemetry is drawn this frame
    if (now - lastTtlSweepAt >= 1000) { lastTtlSweepAt = now; try { sweepStaleStates(now); } catch (_) {} }   // E2: degrade any paired state whose end-event was lost
    if (wakeDark !== wakeDarkTarget) { wakeDark += (wakeDarkTarget - wakeDark) * Math.min(1, dt / 260); if (Math.abs(wakeDark - wakeDarkTarget) < 0.002) wakeDark = wakeDarkTarget; }
    if (kindleArmed) {   // THE KINDLING: the user's hold fills the spark; release lets it ebb; full → ignite
      kindleP = kindleHolding ? Math.min(1, kindleP + dt / 1500) : Math.max(0, kindleP - dt / 900);
      if (kindleP > kindlePeak) kindlePeak = kindleP;
      wakeDarkTarget = 0.985 - 0.05 * kindleP;   // the room hints awake as it kindles (still dark until ignition)
      if (kindleP >= 1) { kindleArmed = false; kindleHolding = false; const cb = kindleDone; kindleDone = null; if (cb) cb(); }
    }
    if (camAnim) {   // the scripted awakening camera owns {scale,panX,panY} while a move runs
      camAnim.t = Math.min(1, camAnim.t + dt / camAnim.dur);
      const k = camAnim.ease(camAnim.t);
      scale = lerpv(camAnim.fromS, camAnim.toS, k); panX = lerpv(camAnim.fromX, camAnim.toX, k); panY = lerpv(camAnim.fromY, camAnim.toY, k);
      if (camAnim.t >= 1) { const oe = camAnim.onEnd; camAnim = null; if (oe) oe(); }
    }
    if (geoDirty) rederive();
    if (bakeDirty || !cache) rebake();
    if(now-lastProbeAt>=PROBE_MS||now-lastStageProbeAt>=PROBE_MS)prepareProbeBatch();
    if(probeBatch)try {
      watchCanvasLoss(now);   // a zeroed bake plate heals here, BEFORE it can paint a black station
      if (bakeDirty || !cache) rebake();
      watchStageLoss(now);    // a DEAD stage context heals here too — the rest of this frame draws onto the replacement
    } finally {probeBatch=null;}
    reviewMark('recovery');
    for (const [d] of slices) simMs += d;
    if (slices.length === 1) tick(dt, now);
    else { for (const [d, t] of slices) { fnow = t; tick(d, t); } fnow = now; }
    reviewMark('simulation');

    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.imageSmoothingEnabled = false;
    if (!cache) {
      // no bake yet — still paint the backdrop so the stage is never a blank rect. No camera to
      // parallax against here (the settle block below is what resolves it), so pass none.
      drawBackdrop(now, null);
      return;   // wrapper frame() already scheduled the next rAF — never double-schedule here
    }
    if (fitNeeded && !camAnim) { fitCamera(); fitNeeded = false; }   // the scripted awakening camera owns the transform while it runs
    cinecamTick(now);   // the idle auto-director: may cast/re-cast a 'cine' follow-lock (never touches a 'session' lock; inert while the Commander is active)
    if (camLock && !camAnim) {   // FOLLOW-LOCK: continuously trail the locked body (session select or the idle cinecam)
      const lb = bodyForAgent(camLock.id);
      if (!lb || lb.unplaced) camLock = null;   // subject despawned / off-floor → release (the director re-casts next frame if it owns the camera)
      else {
        const fy = (camLock.seatAt && (lb.seated || lb.sitting)) ? camLock.seatAt : 0.56;   // desk = `sitting`, couch/bench = `seated`
        const ts = camLock.sc, lx = cv.width / 2 - bodyPosX(lb) * ts, ly = cv.height * fy - bodyPosY(lb) * ts;
        const k = easeK(0.08, dt);   // softer than the one-shot focus ease (0.16): a trailing, cinematic follow of a moving body
        scale += (ts - scale) * k; panX += (lx - panX) * k; panY += (ly - panY) * k;
        /* CAMERA SETTLE (perf, 2026-10-20 — "it eats my PC's resources"). A geometric ease never reaches its target: in
           float64 each cine shot's zoom crept for ~400 frames (6.6 s; a pan near 0 for 150 s), and every cache keyed on the
           camera — the belt atlas, the prop shadow layer — was dropped and rebuilt on each of them, all day while idle.
           Each axis lands on its own once its remaining motion is under CAM_SETTLE_PX device px — the zoom measured at
           the on-screen pixel it would move farthest, (sx - panX) * Δscale / scale at a screen edge: a walking subject
           keeps panning, but its zoom still lands. Not camLerp's joint rule — that waits for scale AND pan, which never
           happens on a walking body, and its 1px/0.01 snap can pop ~4px at the edge. */
        const reach = Math.max(Math.abs(panX), Math.abs(cv.width - panX), Math.abs(panY), Math.abs(cv.height - panY));
        if (Math.abs(ts - scale) / scale * reach < CAM_SETTLE_PX) scale = ts;
        if (Math.abs(lx - panX) < CAM_SETTLE_PX) panX = lx;
        if (Math.abs(ly - panY) < CAM_SETTLE_PX) panY = ly;
      }
    }
    if (camLerp && !camAnim && !camLock) {   // gently ease toward a conversation framing (set by focusAgent); the awakening camera + a follow-lock win
      const k = easeK(0.16, dt);
      scale += (camLerp.scale - scale) * k; panX += (camLerp.panX - panX) * k; panY += (camLerp.panY - panY) * k;
      if (Math.abs(camLerp.scale - scale) < 0.01 && Math.abs(camLerp.panX - panX) < 1 && Math.abs(camLerp.panY - panY) < 1) {
        scale = camLerp.scale; panX = camLerp.panX; panY = camLerp.panY; camLerp = null;
      }
    }
    /* THE BACKDROP — what the station floats in (SpaceBG). Drawn AFTER the camera settle block
       above so its parallax reads THIS frame's pan: sampling the camera before camAnim/camLock/
       camLerp ran would leave every finite-distance layer a frame behind the station, which is
       exactly the "picture behind a picture" tell the parallax exists to kill. Still screen
       space, still under the identity transform, still first — nothing has drawn yet. */
    if (arrivalScene && agent) frameArrival(now);
    else if (meetingStage && agent && !agent.unplaced) {
      const [x,y]=Arrival.framing(cv.width,cv.height);
      panX=x*cv.width-agent.px*scale; panY=y*cv.height-(agent.py-12)*scale;
    }
    drawScene(now, dt, slices);
    stillVerdict(now);   // STILL: did anything but ambient effects change? (sets the next frame's pace — see RENDER PACING)
  }

  /* THE SCENE PASS — the station drawn once onto whatever {cv, ctx, scale, panX, panY} currently are. The frame
     loop runs it on the stage every frame; renderStill() runs it once on an offscreen canvas. Everything that
     belongs to the live stage alone (the backdrop, bloom, the curve, scanlines, the heartbeat pixel, the camera
     readout) is skipped for a still. */
  const effects = typeof WorldEffects !== 'undefined';
  function drawScene(now, dt, slices) {
    if (!slices) slices = [[dt, now]];
    if (typeof PropSprites !== 'undefined' && PropSprites.clockBegin) PropSprites.clockBegin();   // STILL: this pass's props report their clocks afresh
    if (stillPass) { ctx.fillStyle = stillPass.fill; ctx.fillRect(0, 0, cv.width, cv.height); }
    else drawBackdrop(now, { panX, panY, scale });

    ctx.setTransform(scale, 0, 0, scale, panX, panY); ctx.imageSmoothingEnabled = false;

    /* THE GROUND — only when the station is landed. Drawn HERE, inside the world transform and
       before the bake, which is the entire reason it works: pan, zoom and the station's own
       coordinate frame are already applied, so ground at the station's plane needs no parallax
       maths at all. A backdrop must never zoom; the ground must always zoom. Same picker,
       opposite requirement — which is why they are two layers and not one.
       The bake occupies world rect (0,0,baseCv.w,baseCv.h), so that IS the station footprint. */
    if (typeof Terrain !== 'undefined' && Terrain.active()) {
      Terrain.draw(ctx, { scale, panX, panY }, cv.width, cv.height,
        { x: 0, y: 0, w: cache.baseCv.width, h: cache.baseCv.height });
    }

    if (typeof HullFittings !== 'undefined') HullFittings.draw(ctx,geo,scale,panX,panY,cv.width,cv.height);
    if (sceneRenderer) {
      sceneRenderer.begin({ geo, cache, hung: WALL_HUNG, now, scale, panX, panY, width: cv.width, height: cv.height, reducedMotion: reduceMotion() });
      sceneRenderer.drawBase(ctx);
    } else ctx.drawImage(cache.baseCv, 0, 0);

    // conveyor belts (floor machinery) + the live transport sim — local frame, under entities
    if (geo && geo.belts && typeof Conveyor !== 'undefined') {
      if (!convey) convey = Conveyor.create({ onDeliver: onWorkitemDeliver });
      // stops = bound-bay hookup tiles (crate-physics truth: an inbound crate is CONSUMED at its dock,
      // never riding past it toward the outbox — an addressed crate stops only at its OWNER's dock)
      // (multi-bay) stops name the DOCK too: a crate addressed to bay C rides past the same agent's bay A
      const stops = routingPlan ? dockStops() : null;
      for (const [d, t] of slices) convey.tick(d, t, geo.belts, junctions, stops);
      /* GHOST PROJECTION (Phase 3): stands down while the tutorial coaches and the INSTANT any
         real crate rides (real telemetry owns the belt); resumes when the line goes incomplete
         again. Same belts + junction decisions as the real sim, on its own dedicated engine. */
      if (ghost) {
        const coaching = !!(typeof Tutorial !== 'undefined' && Tutorial.isCoaching && Tutorial.isCoaching());
        for (const [d, t] of slices) ghost.tick(d, t, geo.belts, junctions, { blocked: coaching || convey.boxCount() > 0,
          feed: { known: feedState.known, fed: feedState.fed }, fedLines: knownFedLines() });
      }
      convey.drawBelts(ctx, now, T, geo.belts, beltLiveSet);
      if (typeof FloorRoutes!=='undefined') FloorRoutes.draw(ctx,station,geo,T,scale,now,reduceMotion());
      if(firstShipPulse) {
        const age=now-firstShipPulse.at;
        if(age>=1500)firstShipPulse=null;
        else { ctx.save();ctx.strokeStyle='#fff0bf';ctx.lineWidth=1/scale;ctx.globalAlpha=reduceMotion()?0.55:0.75*(1-age/1500);
          for(const key of Object.keys(firstShipPulse.tiles||{})){const [x,y]=key.split(',').map(Number);ctx.strokeRect(x*T+1,y*T+1,T-2,T-2);}ctx.restore(); }
      }
    }

    const items = [], decals = [], propLights = [], bayLabels = [];   // decals = the flat floor pass, painted under every item (see isFlatProp) · propLights = this frame's emissive sources
    const rig = typeof WorkstationArt !== 'undefined' && WorkstationArt.frame(ctx, T, routingPlan, null, stillPass ? null : convey, reduceMotion() ? null : now);
    const projected=visibleOperators();
    if (geo?.props && (geo.props.length || projected.length) && typeof PropSprites !== 'undefined') {
      PropSprites.setCtx(ctx); PropSprites.setNow(now);
      if(PropSprites.setSurfaceLayout)PropSprites.setSurfaceLayout(geo.props,geo);
      const leisureProps = new Set();
      for (const body of [agent, ...crew]) if (body) { if (body.usingProp) leisureProps.add(body.usingProp); if (body.watchProp) leisureProps.add(body.watchProp); }
      // Scan only a real transport item occupying a filter's tile. Ghost/tutorial
      // projections and agent work elsewhere cannot make the optical reader scan.
      const scanningTiles = new Set();
      if (convey && convey.peekBoxes && typeof PropRemaster !== 'undefined' && PropRemaster.enabled('filter')) {
        for (const box of convey.peekBoxes()) if (!(box.sink > 0)) scanningTiles.add(box.x + ':' + box.y);
      }
      if (PropSprites.setOutboxCrates) PropSprites.setOutboxCrates(outboxCrateMap());   // G2.3: each chute stacks only ITS line's uncollected results (10-03)
      if (PropSprites.setMissionPins) { const mp = missionPinCounts(now); PropSprites.setMissionPins(mp[0], mp[1], mp[2], mp[3]); maybePinProposal(now, mp[3]); }   // G1b/G1c: open quests pin to the MISSION BOARD; a station-gap keeps it breathing; a jammed routine flags an amber JAM stub; G4: pending proposals + the walk-and-pin body
      if (PropSprites.setTrophyCount) PropSprites.setTrophyCount(trophyCount(now));   // G3b: earned trophies stand behind glass in the TROPHY CASE
      if (PropSprites.setJourneyStage) {
        let journeyStage = 0;
        try {
          const journey = (typeof JourneyStore !== 'undefined' && JourneyStore.status) ? JourneyStore.status() : null;
          journeyStage = Math.max(0, Number(journey && journey.evolution && journey.evolution.stage) | 0);
        } catch (_) {}
        PropSprites.setJourneyStage(journeyStage);   // one proven goal = one physical beacon on the TROPHY CASE crown
      }
      const outboxLit = now - lastOutboxFlash < 600;   // the OUTBOX flares for 600ms after a reply dispatches
      const occupants = bodyPropIndex();   // who lies in / sits on each prop, one walk for the whole pass (ONE WALK, NOT ONE PER PROP)
      for (const p of projected.length ? geo.props.concat(projected) : geo.props) {
        if (p.t === 'podchair' && DeskSeats.reservedPod(p.id)) continue;   // drawn once with its console
        // FLOOR DECALS never enter the y-sort: they are paint on the deck, so they go in the floor pass
        // and everything else — props, crates, bodies — is drawn ON them. Decals carry no seat/mount/live
        // state (no `use` row, nothing stands on them), so this branch skips work the decal cannot use.
        if (isFlatProp(p.t)) {
          decals.push(p);
          // (a flat piece that gives light, a wall sconce or a deck light, lights the room from where it is drawn)
          if (PropSprites.EMIT && PropSprites.EMIT[p.t] && PropSprites.lightOf) {
            const hung = Object.assign({}, p, { y: p.y - (WALL_HUNG[p.t] || 0) }), lt = PropSprites.lightOf(hung, false, reduceMotion(), null);
            if (lt) propLights.push(Object.assign({}, lt, { originX: (p.x + (p.w || 1) / 2) * T, originY: (hung.y + (p.h || 1) / 2) * T }));
          }
          continue;
        }
        const harnessWork = (p.t === 'outbox' && outboxLit) || (p.t === 'bay' && bayLit(p, now)) || workstationLit(p);
        const work = harnessWork || leisureProps.has(p.id);
        // G0.2/G0.3 live desk truth: a LIT assigned workstation carries its agent's real activity heat
        // (token/tool-driven, heatFor) + a task-progress fraction ONLY when a real one was published
        // (deskProgFor — a live harness run has none and renders none).
        let live = (p.agentId && workstationLit(p)) ? { heat: heatFor(p.agentId), prog: deskProgFor(p.agentId) } : null;
        if (isWorkstationProp(p.t)) live = Object.assign({ heat: 0, prog: null }, live, {
          occupied: workstationOccupied(p), still: reduceMotion(), harnessWork,
          panelRole: typeof MeridianPlate !== 'undefined' ? MeridianPlate.panelRole?.(geo, p) : ''
        });
        if (p.t === 'filter') live = Object.assign({}, live, { scanning: scanningTiles.has(p.x + ':' + p.y), still: reduceMotion() });
        // STILL: live HARNESS content on screen — run output, a progress strip, heat, a scan, a flare, a lit bay — is motion.
        // A crewmate's leisure use (the arcade, the TV, the heavy bag, a couch) is not: its art loop is AMBIENT PROP ART
        // (propsprites.js), drawn at its true phase on every still frame, and the body using it is judged as a body
        // (Andrew 2026-11-22: an idle station must not redraw at the full pace because a crewmate plays the arcade)
        if (!stillMark && (harnessWork || (live && (live.heat > 0 || live.prog != null || live.scanning)))
          && propOnScreen(p)) stillMove('prop');
        // A stool/chair sorts just BEHIND its sitter; a couch sorts just IN FRONT so the tall sofa back
        // occludes the sitter's lower body. Beds/beanbags never set `seated` and never enter this branch.
        // A BODY IS IN THIS BED (lyingBed): the bed paints in TWO passes around it — frame + pillow under
        // the sleeper, quilt over it — so the head shows on the pillow and the rest is under the covers.
        const sleeper = occupants.sleeper.get(p) || null;
        // a sleeper is `seated` (it holds a mattress claim with a render anchor) but it is NOT a sitter:
        // the sitter branch pulls the prop's sort key onto the body, which is right for a stool and wrong
        // for a bed, whose frame must keep its own footprint key with the body sorted INSIDE it.
        const sitter = occupants.sitter.get(p.id);
        const sitterUse = sitter ? propUse(p) : null;
        // a SIDE SEAT sorts BEHIND its sitter like a stool, not in front like a sofa: its near arm
        // comes back over the body as the seat-front overlay below, so the sitter shows through the
        // middle of the chair instead of being buried under all 19px of it (SIDE_SEAT).
        const sitterSide = sitter ? (SeatViews.entry(p) || sideSeat(p)) : null;   // a painted seat view (SeatViews) sorts behind its sitter too
        let sy = sitter ? sitter.seatPy + (sitterUse && sitterUse.kind === 'couch' && !sitterSide ? 1 : -1) : (p.y + (p.h || 1)) * T;
        // Resolve the mount every frame so reclaiming the table drops its objects to the deck.
        const mounted = (station && station.mountOf) ? station.mountOf(p) : null;
        let dp = mounted ? Object.assign({}, p, { mount: mounted }) : p;
        // A far-row child on a deep table must sort after the WHOLE host, not just its own row.
        if (mounted === 'surface') {
          const placement = PropSprites.surfacePlacement ? PropSprites.surfacePlacement(dp) : null;
          sy = placement && placement.authored && Number.isFinite(placement.sortY) ? placement.sortY : sy + 0.5;
        }
        // a bound BAY reads the live roster, including renames and reassignments.
        if (p.t === 'bay' && p.agentId) {
          const db = bodyForAgent(p.agentId);
          if (db && db.name) dp = Object.assign(dp === p ? Object.assign({}, p) : dp, { dockName: db.name });
          if (propOnScreen(dp)) bayLabels.push(rig ? WorkstationArt.label(dp, T) : dp);
        }
        // a prop that wears a small state tag under it ("1 pending", "3 quests") is told its room's extent, so the tag never runs
        // past the hull into space (review 10-14)
        if (TAGGED_PROPS[p.t]) dp = Object.assign(dp === p ? Object.assign({}, p) : dp, { tagRoom: tagRoomOf(p) });
        // OCCUPIED BED: the base pass holds the quilt back so the sleeper can be drawn between the
        // frame and the covers (drawOver, below). Same copy-on-write idiom as the nameplate above.
        if (sleeper) dp = Object.assign(dp === p ? Object.assign({}, p) : dp, { sleeper: true });
        // a prop lit only by a crewmate's leisure use: PropSprites reports its art loop as AMBIENT, never motion (copy-on-write:
        // the station's own prop record is never written)
        if (work && !harnessWork) dp = Object.assign(dp === p ? Object.assign({}, p) : dp, { leisureUse: true });
        // Keep off-screen emitters in the light pass without allocating a paint closure for each one.
        if (propOnScreen(dp)) items.push({ y: sy, draw: () => {
          if (dp.deskId && rig) rig.mount(dp, watch && watch.status(dp.id, lwNow()));
          else drawLitProp(dp, work, dp.t === 'bay' ? { ...live, rig, stationStatus:!dp.preview && watch && watch.status(dp.id,lwNow()) } : live);
          if (dp.t === 'inspect_bench' && dp.agentId && typeof MeridianPlate !== 'undefined')
            MeridianPlate.bench(ctx, dp, bodyForAgent(dp.agentId), live);
        } });
        if (PropSprites.lightOf) {
          const lt = (typeof MeridianPlate !== 'undefined' && ((live?.occupied && dp.t === 'inspect_bench' && MeridianPlate.pool(dp)) || (sitter && MeridianPlate.rest(dp)))) || PropSprites.lightOf(dp, work, reduceMotion(), live);
          if (lt) propLights.push(Object.assign({}, lt, { originX: (p.x + (p.w || 1) / 2) * T, originY: (p.y + (p.h || 1) / 2) * T }));
        }
        // SEAT-FRONT SLIVER: a stool/chair's pad front rim redraws just IN FRONT of its (lifted) sitter,
        // so the body's lap tucks INTO the pad — the couch trick, at single-seat scale. Sorted a hair
        // past the body's own key (sitter.seatPy) and well short of the next tile row.
        // (the sliver repaints rows of the SOUTH art, so a seat the user has TURNED gets none — the
        // turned view's pad front is a different set of rows and a stale copy would ghost a second
        // seat. `!p.r` guards every route below, including the side-seat one: a profile recliner is
        // never turned, so this costs it nothing.)
        if (sitter && PropSprites.drawSeatFront && (sitterSide?.band || (!p.r && ((sitterUse && sitterUse.kind === 'seat') || sitterSide))))
          items.push({ y: sitter.seatPy + 0.5, draw: () => PropSprites.drawSeatFront(dp) });
        // the COVERS, after the body (bodySortY puts a sleeper at sy + 0.5). Keyed off the same live
        // `sleeper` read as the base pass, so the quilt is never held back with nobody under it.
        if (sleeper && PropSprites.drawOver) items.push({ y: sy + 0.75, draw: () => PropSprites.drawOver(dp) });
        // Pull in the Pod Chair only when the assigned operator is actually sitting here.
        if (p.agentId && PropAnchor.isDuty(p)) {
          const pod = DeskSeats.dutySeat(p)?.pod;
          if (pod) items.push({ y: pod.sort - .5, draw: () => drawLitProp(live.occupied ? pod.pulled : pod.chair, false) });
        } else if (p.agentId && isWorkstationProp(p.t) && DeskSeats.chairDrawn(p)) { const s = deskSeat(p); if (s) items.push(s.chx != null
          ? { y: seatFoot(s).y - 0.25, draw: () => drawSeatChair(s.tx, s.ty, s.chx, s.chy, s.face) }
          : { y: seatFoot(s).y + 1, draw: () => drawSeatChair(s.tx, s.ty, s.cx, s.cy, s.face) }); }
        // a TURNED desk with its agent seated redraws the desk in front of the sitter after the body (DeskSeats)
        if (p.agentId && ((p.r | 0) & 3) && DeskSeats.turns(p) && PropSprites.drawSeatFront && workstationOccupied(p)) {
          const s = deskSeat(p);
          if (s) items.push({ y: seatFoot(s).y + 1.5, draw: () => { if (propOnScreen(dp)) PropSprites.drawSeatFront(dp); } });
        }
      }
    }
    // one chair art everywhere: seats route through the canonical prop renderer (old F_chair = fallback)
    function drawSeatChair(tx, ty, cx, cy, face) {
      const sx = (cx == null ? tx : cx), sy = (cy == null ? ty : cy);
      /* A WORKSTATION SEAT USES ITS OWN ART. 'seatchair' is the glow-up chair; it is not in the CATALOG,
         so the PLACEABLE chair prop keeps its shipped art. Falls back to 'chair' if absent, which is what
         every station saved before this existed still renders. */
      const seatT = (typeof PropSprites !== 'undefined' && PropSprites.has('seatchair')) ? 'seatchair'
                  : (typeof PropSprites !== 'undefined' && PropSprites.has('chair')) ? 'chair' : null;
      if (seatT) {
        PropSprites.setCtx(ctx); PropSprites.setNow(now);
        const chair = { t: seatT, x: sx, y: sy, w: 1, h: 1 };
        if (typeof IndustrialTextures !== 'undefined' && IndustrialTextures.isRemaster && IndustrialTextures.isRemaster()) {
          const r = { south: 0, west: 1, north: 2, east: 3 }[face || 'north'];
          if (r != null) chair.r = r;
        }
        drawLitProp(chair, false);
      } else F_chair(sx * T, sy * T);
    }
    if (desk && !deskPropId) items.push({ y: (desk.ty + desk.h) * T, draw: () => {   // skip the synthetic desk when a PLACED workstation prop is the hero's desk (the prop draws itself)
      // one desk art everywhere: the synthetic auto-desk routes through the canonical prop renderer,
      // carrying the truthful G0.2/G0.3 live data (heat + published progress) into the prop desk
      const work = !!(agent && agent.working);
      const live = { heat: work ? heatFor(agent.id) : 0, prog: work ? deskProgFor(agent.id) : null,
        occupied: bodyAtWorkstationSeat(agent, seat), still: reduceMotion() };
      if (typeof PropSprites !== 'undefined' && PropSprites.has('desk')) {
        PropSprites.setCtx(ctx); PropSprites.setNow(now);
        drawLitProp({ t: 'desk', x: desk.tx, y: desk.ty, w: desk.w, h: desk.h }, work, live);
      } else F_desk(desk.tx * T, desk.ty * T, desk.w * T, desk.h * T, { x: desk.tx, work, heat: live ? live.heat : 0, prog: live ? live.prog : null });
    } });
    if (desk && !deskPropId && typeof PropSprites !== 'undefined' && PropSprites.lightOf) {   // the auto-desk's CRT lights the deck while the hero works, like any placed workstation
      const lt = PropSprites.lightOf({ t: 'desk', x: desk.tx, y: desk.ty, w: desk.w, h: desk.h }, !!(agent && agent.working), reduceMotion(), { occupied: bodyAtWorkstationSeat(agent, seat) });
      if (lt) propLights.push(Object.assign({}, lt, { originX: (desk.tx + desk.w / 2) * T, originY: (desk.ty + desk.h / 2) * T }));
    }
    if (seat && !deskPropId) items.push({ y: seatFoot(seat).y + 1, draw: () => drawSeatChair(seat.tx, seat.ty, seat.cx, seat.cy, deskFace) });
  // a PLACED hero desk's chair is drawn by the workstation loop above; draw here only for the synthetic auto-desk
    /* a body dormant IN a bed sorts INSIDE its bed — after the frame + pillow, before the quilt — which
       is the whole two-pass trick. Everything else keeps the old key exactly (cushion pos when seated,
       feet otherwise). Drawn through drawSleeper so the sprite is clipped to the mattress. */
    const bodyItem = (b, fallbackY) => {
      const bed = lyingBed(b);
      return bed ? { y: (bed.y + (bed.h || 1)) * T + 0.5, draw: () => drawSleeper(now, b, bed) }
                 : { y: workPod(b)?.sort ?? fallbackY, draw: () => drawAgent(now, b) };
    };
    const crewInScene = !(stillPass && stillPass.noBodies);   // a crew-free still: the phone draws the crew itself, live
    if (crewInScene && agent && !agent.unplaced && (typeof CrewLife === 'undefined'||stillPass||bodyOnScreen(agent))) items.push(bodyItem(agent, rposY()));
    if (crewInScene) for (const b of crew) if(typeof CrewLife === 'undefined'||stillPass||bodyOnScreen(b))items.push(bodyItem(b, (b.seated ? b.seatPy : b.py)));   // the other agents, at their bays (seated → sort by the cushion pos like the hero's rposY, so a couch-lounging crew body tucks just behind the back-facing couch panel, head over the cap)
    // A raised doorway stands in front of a body until its feet clear the wall.
    // Use the baked surfaces in the same depth order as props and agents; leaving
    // them only in baseCv made every body paint through the solid jambs.
    for (const d of cache.doorOccluders || []) {
      if ((d.x + d.w) * scale + panX < 0 || d.x * scale + panX > cv.width ||
          (d.y + d.h) * scale + panY < 0 || d.y * scale + panY > cv.height) continue;
      items.push({ y: d.sortY, draw: () => drawDoorSurface(ctx, d) });
    }
    // THE FLOOR PASS — every decal, in doc order, before anything that stands on the deck. This is what
    // lets a body walk across a rug: the rug is already down when the sorted items paint over it.
    if (decals.length && typeof PropSprites !== 'undefined') {
      PropSprites.setCtx(ctx); PropSprites.setNow(now);
      for (const p of decals) if (propOnScreen(p)) PropSprites.draw(WALL_HUNG[p.t] ? Object.assign({}, p, { y: p.y - WALL_HUNG[p.t] }) : p, false);
    }
    /* THE SHADOW PASS — every standing prop's cast shadow, on the deck (over the rugs), before any item
       paints. One pass rather than per-item so a shadow can never land on a neighbour's body: the props
       and bodies are y-sorted and paint OVER this. The synthetic auto-desk casts one too. */
    reviewMark('sceneSetup');
    if (sceneRenderer) sceneRenderer.prepareLight(propLights, { ambient: StationBake.LIGHT.ambient, emission: CRT.emit });
    drawPropShadows();
    for (const p of projected) if (propOnScreen(p)) PropSprites.drawShadow?.(p,null);
    if (sceneRenderer && crewInScene) sceneRenderer.drawGrounding(ctx, [agent, ...crew].filter(b => b && !b.unplaced && !b.seated && !b.lying)
      .map(b => ({ x: bodyPosX(b), y: bodyPosY(b), width: 7, height: 20, opacity: .16 })));
    reviewMark('shadows');
    const strainBodies = strained && !strainProbe && !stillPass && typeof SPRITES !== 'undefined' && SPRITES.setStrained;   // a still (phone, renderStill) always draws full detail
    if (strainBodies) SPRITES.setStrained(true);
    try {
      if (sceneRenderer) {
        sceneRenderer.drawEntities(ctx, items);
      } else {
        items.sort((a, b) => a.y - b.y);
        for (const it of items) it.draw();
      }
    } finally { if (strainBodies) SPRITES.setStrained(false); }
    // a LAYOUT-ONLY still (a community map's picture) shows the station as built: none of this station's live work
    const liveWork = !(stillPass && stillPass.layoutOnly);
    if (bayLabels.length && PropSprites.drawBayNames) {
      PropSprites.setCtx(ctx);
      if (rig) WorkstationArt.drawNames(ctx, PropSprites, bayLabels, scale, window.devicePixelRatio || 1);
      else PropSprites.drawBayNames(bayLabels, scale, window.devicePixelRatio || 1);
    }
    if (rig && liveWork && !stillPass && !reduceMotion() && projected.length) FloorRoutes.lift?.(rig);
    const drawArms = () => { if (rig && rig.parked()) stillMove('prop'); };
    if (convey && liveWork) convey.drawBoxes(ctx, now, T, rig && !reduceMotion() ? rig.lift : null, drawArms); else drawArms();
    // Training projections would obscure the operator and real cargo.
    if (ghost && liveWork && !(operators && operators.busy())) {
      // the projection + its WOULD-captions (NAG_FONT size). A caption never prints over a line's plate (2026-09-28 retest:
      // the dock caption moved UNDER its tile — the plates own the space above docks — where an INBOX plate can sit). The
      // plate is the resting truth and the caption only a projection, so a caption that would collide sits that pass out.
      const plates = lwDrawOff ? [] : lwPlateBoxes();
      const onPlate = bx => plates.some(p => p.box && bx.x < p.box.x + p.box.w && bx.x + bx.w > p.box.x && bx.y < p.box.y + p.box.h && bx.y + bx.h > p.box.y);
      // (2026-09-30) the caption plate is set at a reading size ON SCREEN — 14px, by pixel ratio and TEXT SIZE — whatever the camera
      // zoom: at the shared 8 world px a plate grew to twice the NO FEED nag at a close zoom and covered the machines it spoke of
      const capPx = 14 * (window.devicePixelRatio || 1) * ((typeof U !== 'undefined' && U.uiZoom && U.uiZoom()) || 1) / (scale || 1);
      ghost.draw(ctx, now, T, capPx, plates.length ? (bx, paint) => { if (onPlate(bx)) return false; paint(); return true; } : null, (bx, n) => captionInStation(bx, n, plates));
    }
    if (liveWork) {
    drawSummonLinks(now);    // SUMMON LINES: lead→worker floor links for as long as each delegated run lives
    drawHandoffBoxes(now);   // Stage 2: lead→worker delegation boxes fly over the entities
    drawSendCrates();        // SEND TO: a line's product crate flies from its OUTBOX to the next line's INBOX
    drawQueueJam(now);   // the live backlog as a physical jam of waiting crates at the INTAKE (world-space, under the lightmap)
    drawShippedPallet(now);   // SHIPPED TODAY: completed jobs stack as product crates at the OUTBOX (server-truth count)
    }

    reviewMark('entities');
    const nextLight = sceneRenderer && sceneRenderer.drawLight(ctx, propLights, { ambient: StationBake.LIGHT.ambient, emission: CRT.emit });
    if (!nextLight) {
      ctx.drawImage(cache.lightCv, 0, 0);
      ctx.save();
      try {
        clipInteriorLight();
        drawGlows(now);
        drawPropLights(now, propLights);
      } finally { ctx.restore(); }
    }
    reviewMark('lighting');
    if (!arrivalScene && !meetingStage && typeof RoomScope !== 'undefined' && RoomScope.drawRoomFocus) RoomScope.drawRoomFocus(ctx, station, geo, T, scale, focusRoomId, sceneRenderer?.night);
    if (!(sceneRenderer && sceneRenderer.drawAtmosphere(ctx, { dust: CRT.dust }))) effects && WorldEffects.drawDust(now, ctx, cache, CRT, reduceMotion());
    if (liveWork) drawDeskFlashes(now);   // G0.4/G0.8: red distress strobe over a desk whose run just died (additive, with the glows)
    if (arrivalScene && arrivalScene.frame.reveal) {
      ctx.save(); ctx.globalAlpha *= arrivalScene.frame.reveal;
      effects && WorldEffects.drawAwakenLight(now, ctx, agent, null, awakeFrozen, dawnAt, sparkAt, wakeDark, truthPulseAt);
      ctx.restore();
    } else effects && WorldEffects.drawAwakenLight(now, ctx, agent, arrivalScene, awakeFrozen, dawnAt, sparkAt, wakeDark, truthPulseAt);
    // the AWAKENING veil — now a SPOTLIGHT on the newborn (center light, corners dark) that warms cold->dawn,
    // drawn UNDER the speech bubble so its first words still glow while the room is dark.
    if (wakeDark > 0.002) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const prog = Math.max(0, Math.min(1, 1 - wakeDark / 0.92));
      const tr = Math.round(2 + prog * 12), tg = Math.round(3 + prog * 5), tb = Math.round(8 - prog * 4);   // cold blue-black -> warm ember
      if (agent && !agent.unplaced) {
        const ax = agent.px * scale + panX, ay = (agent.py - 8) * scale + panY;
        const r0 = 22 * scale, r1 = Math.max(r0 + 12, Math.min(cv.width, cv.height) * 0.62);
        const g = ctx.createRadialGradient(ax, ay, r0, ax, ay, r1);
        g.addColorStop(0, 'rgba(' + tr + ',' + tg + ',' + tb + ',' + (wakeDark * 0.16).toFixed(3) + ')');
        g.addColorStop(1, 'rgba(' + tr + ',' + tg + ',' + tb + ',' + wakeDark.toFixed(3) + ')');
        ctx.fillStyle = g;
      } else {
        ctx.fillStyle = 'rgba(' + tr + ',' + tg + ',' + tb + ',' + wakeDark.toFixed(3) + ')';
      }
      ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.setTransform(scale, 0, 0, scale, panX, panY);
    }
    if (kindleArmed || kindleP > 0) effects && WorldEffects.drawKindle(now, ctx, cv, agent, kindleArmed, kindleP, kindleHolding, kindlePeak, scale, panX, panY);   // THE KINDLING — dormant ember + hold prompt + awareness bar (pre-ignition)
    if (arrivalScene) drawArrival(now);
    if (awakeFrozen && agent && !agent.unplaced && !reduceMotion() && typeof Arrival !== 'undefined'
      && typeof Dialogue !== 'undefined' && Dialogue.meetingPulse) {
      const pulse = Dialogue.meetingPulse(now);
      if (pulse != null) Arrival.drawEcho(ctx, now, agent.px*scale+panX, agent.py*scale+panY, scale, agent.color, pulse, truthPulseAt, arrivalScene ? arrivalScene.frame.voice : 1);
    }
    if (floodAt && effects && WorldEffects.drawFlood(now, ctx, cv, agent, floodAt, floodEndAt, floodStreams, scale, panX, panY)) { floodAt = 0; floodEndAt = 0; floodStreams = null; }   // THE FLOOD — the cascade of knowledge streaming in, over the dark room
    if (dawnAt && now - dawnAt < 1300) effects && WorldEffects.drawDawnBloom(now, ctx, cv, dawnAt, scale, panX, panY);   // the room takes its first breath of light
    if (liveWork && typeof FloorRoutes!=='undefined') FloorRoutes.overlay(ctx);
    if (overlaysOn) {
    drawRunClocks(now);   // G0.2: the honest elapsed-time tag at every desk with a live run (world-space, over the lightmap)
    drawWorkGlyphs(now);  // stage-ticker STRETCH: the "▸ TOOL" tag at a desk with a real tool in flight (one line below the run clock)
    if (PLATES_ON) drawActivityPlates(now);
    drawAwaitTag(now);    // the existing lead wait anchor
    for (const b of crew) if (crewIsAwaiting(b)) drawAwaitTag(now, b);
    drawRoutingNags(now); // BELT LEGIBILITY: the compiled plan's errors as in-world callouts on the broken piece
    reviewMark('overlays');
    drawBayLamps(now);    // LINE WATCH: every bound bay's status lamp, on its name plate
    drawLinePlates(now); if (typeof RoomScope !== 'undefined' && RoomScope.drawLocator) RoomScope.drawLocator(ctx, station, geo, T, scale);
    if (onDesk && !arrivalScene && !meetingStage && typeof RoomScope !== 'undefined') RoomScope.drawDeskSigns?.(ctx, geo, T, scale, focusRoomId, bodyForAgent, hoverDesk?.propId);
    if (typeof RoomDisplays !== 'undefined') RoomDisplays.draw(ctx,geo,T,scale);
    drawSendPlates();     // SEND TO: an OUTBOX that hands its line's work on says where (the compiled plan's sendTo)
    drawBayGlance(now);   // LINE WATCH: hover a bay → one tiny glance plate (never a window)
    drawCrateGlance(now); // LINE WATCH: hover a crate → what it is + CLICK
    drawPlateGlance(now); // LINE WATCH: hover an INBOX → the line's whole reading today
    reviewMark('lineWatch');
    drawBeltHoverTag(now);// BELT LEGIBILITY: hover a belt tile → where does this line flow (a glance, never a window)
    drawOutboxHoverTag(now);// OUTBOX LEGIBILITY: hover the stacked chute → what the crates are + what a click does
    drawCapHoverTag(now);   // ORG P33: hover a capability prop → 'INTEL CAB · FILES' (a glance, never a window)
    drawDockFlashes(now); // LONE-BAY dock arrival: the bay visibly catches work when no belt line exists
    drawPinFlourish(now); // G4.2: the amber pin-burst at the board the instant a proposal is pinned
    if (agent && !agent.unplaced) drawBubble(now);
    for (const b of crew) drawBubble(now, b);   // crew speech and useful status messages
    if (hoverAgent && !hoverAgent.unplaced) drawNameplate(now, hoverAgent);
    }   // overlaysOn
    // FLOOR-STATS OVERLAY REMOVED (2026-07-09 decision): the YIELD/RUNS/CACHE/SLAG/THRU/DWELL box no
    // longer floats over the world sim. The FloorStats engine stays live (event-fed) so any panel or
    // widget consumer keeps honest numbers — only the floating canvas readout is gone.
    if (stillPass) { if (sceneRenderer) sceneRenderer.finish(); return; }   // a still ends here: no stage chrome, no post-processing
    if (linkStaleDim) drawLinkDown(now);   // E1: honest "the live telemetry is not live" marker in the chrome
    // (station growth headline now lives in the top bar's STATION chip — see xpstore.pushTopbar)
    effects && WorldEffects.drawBloom(now, ctx, cv, CRT); // phosphor bloom: the bright things in the frame haze outward (screen-space, before the warp so it bows with the picture)
    drawCurve(now); // barrel-warp the whole feed IN-CANVAS — the original (dot-matrix-era) curve, no dots
    reviewMark('postProcess');
    drawCRT(now);   // scanlines + fade, painted in-canvas at device-px OVER the warped feed (no moiré)
    paintStageHeartbeat();   // the frame's last act: the one opaque pixel a dead stage context cannot fake (see watchStageLoss)
    reviewMark('static');
    updateCameraHud(now);
    if (sceneRenderer) sceneRenderer.finish();
    // NOTE: the next rAF is scheduled by the frame() crash-guard wrapper, BEFORE this body runs — never here.
  }

  /* A STILL OF THE WHOLE STATION, for a surface that is not this window (StarNet Remote's phone view).
     It is the same scene pass the stage gets — floor, walls, props, crew where they really stand, light — aimed
     at an offscreen canvas framed on the full station. It never reads the live stage canvas. Returns
     { canvas, width, height, bodies:[{ agentId, name, x, y, working }] } with bodies in still pixels, or null
     when there is no honest picture to give (no bake yet, the awakening is still playing). */
  let stillPass = null;
  function renderStill(maxPx, opts) {
    if (buildHoldsFloor()) return null;
    // A window that has not drawn a frame yet (opened behind other tabs: the browser runs no frames there) has not
    // built its station either. Build it here, exactly as the first frame would, so the phone still gets a picture.
    if (!stillPass && station && geo !== undefined) {
      try { if (geoDirty) rederive(); if (bakeDirty || !cache) rebake(); } catch (e) { try { console.error('[world] still could not build the station:', e); } catch (_) {} }
    }
    if (stillPass || !cache || !cv || !ctx || !geo || camAnim || kindleArmed || arrivalScene || wakeDark > 0.002) return null;
    const W = cache.baseCv.width, H = cache.baseCv.height;
    if (!(W > 1 && H > 1)) return null;
    // opts.crop { x, y, w, h } in station pixels draws only that part (the lead builder's close look at a room); absent = the whole station
    const cr = (opts && opts.crop) ? (() => { const c = opts.crop, x = Math.max(0, Math.floor(c.x)), y = Math.max(0, Math.floor(c.y));
      const w = Math.min(W, Math.ceil(c.x + c.w)) - x, h = Math.min(H, Math.ceil(c.y + c.h)) - y; return w > 1 && h > 1 ? { x, y, w, h } : null; })() : null;
    if (opts && opts.crop && !cr) return null;
    const CW = cr ? cr.w : W, CH = cr ? cr.h : H;
    const cap = Math.max(320, Math.min(2400, Number(maxPx) || 1600));
    const s = Math.max(1, Math.min(6, cap / Math.max(CW, CH)));   // never draw the pixel art below 1:1 (that crushes it); a big station is shrunk smoothly afterwards
    const off = document.createElement('canvas');
    off.width = Math.max(1, Math.round(CW * s)); off.height = Math.max(1, Math.round(CH * s));
    const g = off.getContext('2d');
    if (!g) return null;
    const keep = { cv, ctx, scale, panX, panY, overlaysOn };
    const landed = typeof Terrain !== 'undefined' && Terrain.active();
    let drawn = false;
    cv = off; ctx = g; scale = s; panX = cr ? -cr.x * s : 0; panY = cr ? -cr.y * s : 0; overlaysOn = false;
    stillPass = { fill: landed ? Terrain.baseColor() : '#040302', noBodies: !!(opts && opts.noBodies), layoutOnly: !!(opts && opts.layoutOnly) };
    // the wall clock, never the last frame's time: a hidden or minimized window stops its frames, and a stale
    // clock froze every timed effect (a failed run's red desk flash stayed lit in every still)
    try { drawScene(performance.now(), 0); drawn = true; }
    catch (e) { try { console.error('[world] station still failed:', e); } catch (_) {} }
    finally {
      stillPass = null;
      cv = keep.cv; ctx = keep.ctx; scale = keep.scale; panX = keep.panX; panY = keep.panY; overlaysOn = keep.overlaysOn;
      if (typeof PropSprites !== 'undefined') PropSprites.setCtx(ctx);
    }
    if (!drawn) return null;
    let out = off, k = 1;
    if (Math.max(off.width, off.height) > cap) {
      k = cap / Math.max(off.width, off.height);
      out = document.createElement('canvas');
      out.width = Math.max(1, Math.round(off.width * k)); out.height = Math.max(1, Math.round(off.height * k));
      const og = out.getContext('2d');
      if (!og) return null;
      og.imageSmoothingEnabled = true; og.imageSmoothingQuality = 'high';
      og.drawImage(off, 0, 0, out.width, out.height);
    }
    const ox = cr ? cr.x : 0, oy = cr ? cr.y : 0;
    const bodies = [agent, ...crew].filter(b => b && !b.unplaced).map(b => ({
      agentId: String(b.agentId || b.id || ''), name: String(b.name || ''),
      x: Math.round((bodyPosX(b) - ox) * s * k), y: Math.round((bodyPosY(b) - oy) * s * k), working: !!b.working
    }));
    return { canvas: out, width: out.width, height: out.height, bodies, scale: s * k };
  }

  /* A STILL OF SOME OF THE STATION'S OWN TILES (the lead builder's station.map { look: a room }): renderStill cropped to
     world tiles x1..x2, y1..y2, one tile of margin round them and the wall faces above the top row. Null when no still. */
  function renderStillOfTiles(t, maxPx, opts) {
    if (buildHoldsFloor()) return null;
    if (!t || !station) return null;
    try { if (geoDirty) rederive(); if (bakeDirty || !cache) rebake(); } catch (_) { return null; }
    if (!geo || !geo.origin) return null;
    const up = (typeof StationBake !== 'undefined' && StationBake.WALL && StationBake.WALL.up) || T;
    const x = (t.x1 - geo.origin.tx - 1) * T, y = (t.y1 - geo.origin.ty - 1) * T - up;
    return renderStill(maxPx, Object.assign({}, opts, { crop: { x, y, w: (t.x2 - t.x1 + 3) * T, h: (t.y2 - t.y1 + 3) * T + up } }));
  }

  /* THE CREW AS THE STAGE LAST DREW THEM, for a surface that draws them itself (the phone's live station view):
     each body's sprite track + frame and the exact rectangle drawBody put it in, in world pixels. Read-only:
     it reports what was drawn and decides nothing. A body not drawn yet is left out. */
  function crewFrames() {
    const out = [];
    for (const b of [agent, ...crew]) {
      const p = b && !b.unplaced ? b._poseLast : null;
      if (!p || !p.key) continue;
      out.push({ agentId: String(b.agentId || b.id || ''), key: p.key, idx: b._renderFrame | 0,
        x: p.x, y: p.y, w: p.w, h: p.h, at: p.at || 0, walking: b.state === 'walk', working: !!b.working });
    }
    return out;
  }

  // ---- CRT SCANLINES + FADE (screen-space, drawn last, OVER the curved feed) --------
  // Runs AFTER drawCurve, so the scanlines sit straight on TOP of the already-warped picture and are
  // painted at EXACT device pixels (integer pitch/line) — no resampling, so no moiré. (The earlier CSS
  // overlay rasterised the line gradient against the display grid and beat into wide stripes; in-canvas
  // device-px lines, the proven desktop look, don't.) Honors body.no-scan.
  // SOFT scanline pattern — a smooth raised-cosine darkening per period, NOT hard on/off bars. Hard bars
  // carry sharp edges (lots of high-frequency harmonics) that beat into diagonal moiré stripes the moment
  // the canvas is resampled (display scaling, any non-1:1 mapping). A pure-sine profile carries only its
  // fundamental, so when scaled down it averages into gentle uniform dimming instead of striping, and at
  // 1:1 it still reads as CRT lines. Cached; rebuilt only when scan/pitch/dpr change.
  function scanCanvas(scan, pitch, dpr) {
    const P = Math.max(2, Math.round(pitch * dpr));
    const key = scan.toFixed(3) + '|' + P;
    if (_scanKey === key && _scanCv) return _scanCv;
    const pc = document.createElement('canvas'); pc.width = 1; pc.height = P;
    const pctx = pc.getContext('2d'), id = pctx.createImageData(1, P);
    for (let y = 0; y < P; y++) {
      const a = scan * (0.5 + 0.5 * Math.cos(2 * Math.PI * y / P));   // darkest at the line, smoothly transparent between
      id.data[y * 4] = 0; id.data[y * 4 + 1] = 0; id.data[y * 4 + 2] = 0; id.data[y * 4 + 3] = Math.round(a * 255);
    }
    pctx.putImageData(id, 0, 0);
    _scanCv = pc; _scanKey = key;
    return _scanCv;
  }
  // The station's own CRT is NOT user-optional — the feed is a tube, and the Appearance dial only
  // thins the screen-space glass over the HTML (style.css body.crt-dull). `no-scan` remains the one
  // and only suppressor here, and it is internal: scripts/verify-stars2.mjs sets it to flatten the
  // feed for star-pixel checks. Do not wire a settings class into this pass.
  function drawCRT(now) {
    if (!cv || document.body.classList.contains('no-scan')) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = cv.width, H = cv.height;
    if (!_glPostDone) {
      if (CRT.bleed > 0.001) {
        ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = Math.min(1, CRT.bleed);
        ctx.drawImage(cv, Math.max(1, Math.round(dpr)), 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      }
      if (CRT.scan > 0) {
        ctx.globalCompositeOperation = 'source-over';
        const sc = scanCanvas(CRT.scan, CRT.pitch, dpr);
        if (!_scanPat || _scanPatKey !== _scanKey) { _scanPat = ctx.createPattern(sc, 'repeat'); _scanPatKey = _scanKey; }
        ctx.fillStyle = _scanPat; ctx.fillRect(0, 0, W, H);
      }
      if (CRT.mask > 0.001) {
        ctx.globalCompositeOperation = 'multiply'; ctx.globalAlpha = Math.min(1, CRT.mask);
        const mc = maskCanvas(dpr);
        if (!_maskPat || _maskPatKey !== _maskKey) { _maskPat = ctx.createPattern(mc, 'repeat'); _maskPatKey = _maskKey; }
        ctx.fillStyle = _maskPat; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1;
      }
    }
    if (CRT.roll > 0.001 && !reduceMotion()) {
      const PER = 16800, SWEEP = 2600, t = now % PER;
      if (t < SWEEP) stillMove('fx'); else noteDue(now - t + PER, now);   // STILL: a sweeping band is motion; the next sweep is due
      if (t < SWEEP) {
        const y = (t / SWEEP) * (H + 80) - 40, hh = 34 * dpr;
        const g = ctx.createLinearGradient(0, y - hh, 0, y + hh);
        const a = (CRT.roll * 0.35).toFixed(3);
        g.addColorStop(0, 'rgba(255,250,240,0)'); g.addColorStop(0.5, 'rgba(255,250,240,' + a + ')'); g.addColorStop(1, 'rgba(255,250,240,0)');
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = g; ctx.fillRect(0, y - hh, W, hh * 2);
      }
    }
    if (!_glPostDone && CRT.film > 0) {
      ctx.globalCompositeOperation = 'multiply'; ctx.globalAlpha = Math.min(.5, CRT.film);
      ctx.drawImage(cv, 0, 0); ctx.globalAlpha = 1;
    }
    if (!_glPostDone && CRT.fade > 0) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = 'rgba(' + Math.round(11 * CRT.fade) + ',' + Math.round(12 * CRT.fade) + ',' + Math.round(15 * CRT.fade) + ',1)';
      ctx.fillRect(0, 0, W, H);
    }
    const staticLevel = Number.isFinite(CRT.staticLevel) ? Math.max(0, Math.min(2, CRT.staticLevel)) : 1;
    const grain = CRT.grain * staticLevel;
    if (grain > 0.001) {
      const fi = reduceMotion() ? 0 : Math.floor(now / 66);
      if (!reduceMotion()) noteDue((fi + 1) * 66, now);   // STILL: the static steps every 66 ms — each step lands on its own vsync
      const jx = (fi * 53) % GRAIN_S, jy = (fi * 97) % GRAIN_S;
      ctx.globalCompositeOperation = 'overlay'; ctx.globalAlpha = Math.min(.65, grain);
      ctx.setTransform(dpr, 0, 0, dpr, jx * dpr, jy * dpr);
      ctx.fillStyle = grainPattern();
      ctx.fillRect(-jx, -jy, Math.ceil(W / dpr), Math.ceil(H / dpr));
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1;
    }
    ctx.globalCompositeOperation = 'source-over';
  }
  // A larger tile avoids a visible repeat across the station. A triangular
  // distribution keeps most speckles fine, with occasional stronger static.
  // Its mean is the exact overlay neutral (127.5), so no fog layer is added.
  const GRAIN_S = 512;
  // the aperture-grille tile: R, G, B columns, each one device px wide, at mid-grey so 'multiply' only tints
  let _maskCv = null, _maskKey = '';
  function maskCanvas(dpr) {
    const u = Math.max(1, Math.round(dpr)), key = 'm' + u;
    if (_maskCv && _maskKey === key) return _maskCv;
    const c = document.createElement('canvas'); c.width = 3 * u; c.height = 1;
    const g = c.getContext('2d');
    const cols = ['#ff9a9a', '#9aff9a', '#9a9aff'];
    for (let i = 0; i < 3; i++) { g.fillStyle = cols[i]; g.fillRect(i * u, 0, u, 1); }
    _maskCv = c; _maskKey = key;
    return c;
  }
  function grainPattern() {
    if (_grainPat) return _grainPat;
    const S = GRAIN_S;
    _grainCv = document.createElement('canvas'); _grainCv.width = S; _grainCv.height = S;
    const gctx = _grainCv.getContext('2d'), id = gctx.createImageData(S, S);
    for (let i = 0; i < S * S; i++) {
      const v = Math.round((Math.random() + Math.random()) * 127.5);
      id.data[i * 4] = v; id.data[i * 4 + 1] = v; id.data[i * 4 + 2] = v; id.data[i * 4 + 3] = 255;
    }
    gctx.putImageData(id, 0, 0);
    _grainPat = ctx.createPattern(_grainCv, 'repeat');
    return _grainPat;
  }

  // ---- BARREL CURVE — bows the whole feed like a CRT tube --------------------------------------
  // Per-pixel inverse mapping avoids diagonal mesh seams. Both paths share
  // the same aperture settings for the barrel curve and edge vignette.
  function vigAmt() { if (CRT.curve <= 0) return 0; const v = +CRT.vig; return Number.isFinite(v) ? (v < 0 ? 0 : v > 1 ? 1 : v) : 0.30; }
  function overAmt() { if (CRT.curve <= 0) return 1; const o = +CRT.over; return Number.isFinite(o) && o >= 1 ? (o > 1.6 ? 1.6 : o) : 1; }
  function sharpAmt() { return typeof WorldRenderer !== 'undefined' ? Math.max(0, Math.min(.6, +CRT.sharpen || 0)) : 0; }

  function buildLUT(k, W, H) {
    const over = overAmt();
    // Overscan changes the inverse map, so include it in the CPU cache key.
    const key = k.toFixed(4) + '|' + over.toFixed(4) + '|' + W + 'x' + H;
    if (_lutKey === key && _lut) return;
    const hw = W / 2, hh = H / 2, lut = new Int32Array(W * H);
    for (let oy = 0; oy < H; oy++) {
      const ny = (oy + 0.5 - hh) / hh / over;
      for (let ox = 0; ox < W; ox++) {
        const nx = (ox + 0.5 - hw) / hw / over, ro = Math.sqrt(nx * nx + ny * ny);
        let scale = 1;
        if (ro > 1e-6) {                    // invert ro = rs·(1 - k·rs²) for rs (Newton); source dir = output dir
          let rs = ro;
          for (let it = 0; it < 6; it++) {
            const g = rs * (1 - k * rs * rs) - ro, dg = 1 - 3 * k * rs * rs;
            if (Math.abs(dg) < 1e-9) break;
            rs -= g / dg;
          }
          scale = rs / ro;
        }
        const sx = (hw + nx * scale * hw) | 0, sy = (hh + ny * scale * hh) | 0;
        lut[oy * W + ox] = (sx >= 0 && sx < W && sy >= 0 && sy < H) ? (sy * W + sx) : -1;
      }
    }
    _lut = lut; _lutKey = key;
  }
  function drawCurve(now) {
    _glPostDone = false;
    if (!cv || (CRT.curve <= 0 && !sharpAmt()) || document.body.classList.contains('no-scan')) {
      if (_glGraded) { _glGraded = false; if (cv && cv.classList) cv.classList.remove('stage-gl-graded'); }
      return;
    }
    const k = Math.max(0, +CRT.curve || 0), W = cv.width, H = cv.height;
    if (!_glFailed && drawCurveGL(k, W, H)) return;
    if (_glGraded) { _glGraded = false; if (cv && cv.classList) cv.classList.remove('stage-gl-graded'); }
    drawCurveCPU(k, W, H);
  }

  function initGL(W, H) {
    if (_glReady || _glFailed) return _glReady;
    try {
      _glc = document.createElement('canvas'); _glc.width = W; _glc.height = H;
      _glc.addEventListener('webglcontextlost', ev => {
        try { ev.preventDefault(); } catch (_) {}
        abandonCurveGL('WebGL context lost');
      }, false);
      _gl = _glc.getContext('webgl', { premultipliedAlpha: false, preserveDrawingBuffer: false }) ||
            _glc.getContext('experimental-webgl', { premultipliedAlpha: false, preserveDrawingBuffer: false });
      if (!_gl) throw new Error('no webgl');
      const gl = _gl;
      const vs = 'attribute vec2 aPos; varying vec2 vUv; void main(){ vUv = aPos*0.5+0.5; gl_Position = vec4(aPos,0.0,1.0); }';
      const fs = 'precision highp float; varying vec2 vUv; uniform sampler2D uTex; uniform float uK; uniform float uAberr; uniform float uVig; uniform float uOver; uniform float uSharp; uniform float uInvW; uniform float uInvH; uniform vec4 uPost;\n' +
        (typeof WorldRenderer !== 'undefined' ? WorldRenderer.DETAIL_GLSL : 'vec3 detailAt(vec2 uv,vec3 col){return col;}\n') +
        'void main(){\n' +
        '  vec2 n = (vUv-0.5)*2.0/uOver; float ro = length(n); float rs = ro;\n' +
        '  for(int i=0;i<6;i++){ float g = rs*(1.0-uK*rs*rs)-ro; float dg = 1.0-3.0*uK*rs*rs; rs = rs - g/dg; }\n' +
        '  float scale = ro>1e-5 ? rs/ro : 1.0; vec2 sUv = n*scale*0.5+0.5;\n' +
        '  vec3 col = vec3(0.0);\n' +
        '  if(sUv.x>=0.0&&sUv.x<=1.0&&sUv.y>=0.0&&sUv.y<=1.0){\n' +
        '    if(uAberr>0.0001){\n' +
        '      vec2 dir = ro>1e-5 ? n/ro : vec2(0.0);\n' +
        '      vec2 offs = dir * (uAberr * (0.008 + uK*0.06) * ro*ro);\n' +
        '      col = vec3(texture2D(uTex, sUv + offs).r, texture2D(uTex, sUv).g, texture2D(uTex, sUv - offs).b);\n' +
        '    } else { col = texture2D(uTex, sUv).rgb; }\n' +
        '    col = detailAt(sUv,col) * clamp(1.0-uVig*ro*ro, 0.0, 1.0);\n' +
        '  }\n' +
        '  if(uPost.w>0.5){\n' +
        '    if(uPost.x>0.0){ float py = floor((1.0 - vUv.y) / uInvH); float a = uPost.x * (0.5 + 0.5 * cos(6.2831853 * mod(py, uPost.w) / uPost.w)); col *= (1.0 - a); }\n' +
        '    if(uPost.y>0.0){ col = mix(col, col*col, min(0.5, uPost.y)); }\n' +
        '    if(uPost.z>0.0){ col = min(vec3(1.0), col + vec3(0.043137, 0.047059, 0.058824) * uPost.z); }\n' +
        '    float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));\n' +
        '    col = clamp(((mix(vec3(luma), col, 1.14) - 0.5) * 1.08 + 0.5) * 0.94, 0.0, 1.0);\n' +
        '  }\n' +
        '  gl_FragColor = vec4(col, 1.0);\n' +
        '}';
      const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(s)); return s; };
      const prog = gl.createProgram();
      gl.attachShader(prog, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(prog, mk(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(prog));
      gl.useProgram(prog);
      const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, 'aPos'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      _glTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, _glTex);
      for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, axis, gl.CLAMP_TO_EDGE);
      for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, filter, gl.NEAREST);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.uniform1i(gl.getUniformLocation(prog, 'uTex'), 0);
      _glKLoc = gl.getUniformLocation(prog, 'uK'); _glAberrLoc = gl.getUniformLocation(prog, 'uAberr');
      _glVigLoc = gl.getUniformLocation(prog, 'uVig'); _glOverLoc = gl.getUniformLocation(prog, 'uOver');
      _glSharpLoc = gl.getUniformLocation(prog, 'uSharp');
      _glInvWLoc = gl.getUniformLocation(prog, 'uInvW'); _glInvHLoc = gl.getUniformLocation(prog, 'uInvH');
      _glPostLoc = gl.getUniformLocation(prog, 'uPost'); _glNightLoc = gl.getUniformLocation(prog, 'uNight');
      _glProg = prog; _glReady = true; _glTexW = _glTexH = 0;
      return true;
    } catch (e) { _gl = null; return abandonCurveGL('WebGL curve unavailable: ' + ((e && e.message) || String(e))); }
  }
  function drawCurveGL(k, W, H) {
    try {
      if (!initGL(W, H)) return false;
      const gl = _gl;
      if (glContextLost(gl)) return abandonCurveGL('WebGL context lost before draw');
      const bw = Math.max(_glc.width, Math.ceil(W / 256) * 256), bh = Math.max(_glc.height, Math.ceil(H / 256) * 256);
      if (_glc.width !== bw || _glc.height !== bh) { _glc.width = bw; _glc.height = bh; }
      if (glContextLost(gl)) return abandonCurveGL('WebGL context lost during resize');
      const probing = !_glProbeOk && _glProbeTries < 30 && (_glProbeSkip++ % 45) === 0;
      let pre = null;
      if (probing) { try { pre = probeMeans(cv); } catch (_) { _glProbeTries = 30; pre = null; } }
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const fuse = _glProbeOk && !pre && CRT.bleed <= 0.001 && CRT.mask <= 0.001 && CRT.roll <= 0.001;
      gl.viewport(0, 0, W, H);
      gl.bindTexture(gl.TEXTURE_2D, _glTex);
      if (_glTexW !== W || _glTexH !== H) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv); _glTexW = W; _glTexH = H; }
      else { gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, cv); }
      gl.uniform1f(_glKLoc, k);
      if (_glAberrLoc) gl.uniform1f(_glAberrLoc, Math.max(0, CRT.aberr || 0));
      if (_glVigLoc) gl.uniform1f(_glVigLoc, vigAmt());
      if (_glOverLoc) gl.uniform1f(_glOverLoc, overAmt());
      if (_glSharpLoc) gl.uniform1f(_glSharpLoc, sharpAmt());
      if (_glInvWLoc) gl.uniform1f(_glInvWLoc, 1 / W);
      if (_glInvHLoc) gl.uniform1f(_glInvHLoc, 1 / H);
      if (_glPostLoc) gl.uniform4f(_glPostLoc, fuse ? Math.max(0, +CRT.scan || 0) : 0, fuse ? Math.max(0, +CRT.film || 0) : 0, fuse ? Math.max(0, +CRT.fade || 0) : 0, fuse ? Math.max(2, Math.round((CRT.pitch || 1) * dpr)) : 0);
      const night = sceneRenderer?.night && _glNightLoc;
      if (night) gl.uniform1f(night, pre ? 0 : 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (glContextLost(gl)) return abandonCurveGL('WebGL context lost during draw');
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-over';
      ctx.clearRect(0, 0, W, H); ctx.drawImage(_glc, 0, _glc.height - H, W, H, 0, 0, W, H);
      _glPostDone = fuse;
      if (fuse !== _glGraded) { _glGraded = fuse; if (cv && cv.classList) cv.classList.toggle('stage-gl-graded', fuse); }
      if (pre) {
        const post = probeMeans(cv);   // cv now holds the blitted GL output
        const preSum = pre[0] + pre[1] + pre[2], postSum = post[0] + post[1] + post[2];
        const fail = why => {
          console.warn('[crt] WebGL warp output diverges from its source (in ' + pre.map(v => v.toFixed(0))
            + ' → out ' + post.map(v => v.toFixed(0)) + ', ' + why
            + ') — platform GL bug; switching to the identical CPU warp');
          _glFailed = true;   // this frame already blitted; every following frame takes drawCurveCPU
        };
        if (preSum >= 15) {   // a lit frame carries full judgment; each consumes one bounded try
          _glProbeTries++;
          const spr = m => { const s = m[0] + m[1] + m[2]; if (s <= 0) return 0; return (Math.max(m[0], m[1], m[2]) - Math.min(m[0], m[1], m[2])) / s; };
          // a healthy warp DARKENS a little (vignette) and never invents chroma; the failure class
          // seen in the wild is a wildly brighter/saturated wash, so judge magnitude + minted tint,
          // plus channel-ratio drift when the source frame carries real chroma to compare.
          const plausibleMag = postSum >= preSum * 0.35 - 8 && postSum <= preSum * 1.15 + 12;
          const mintedTint = spr(post) > spr(pre) + 0.15;
          let ratioDrift = false;
          if (spr(pre) >= 0.04 && postSum > 0) {
            const ri = pre.map(v => v / preSum), ro = post.map(v => v / postSum);
            ratioDrift = (Math.abs(ri[0] - ro[0]) + Math.abs(ri[1] - ro[1]) + Math.abs(ri[2] - ro[2])) > 0.08;
          }
          if (!plausibleMag || mintedTint || ratioDrift) fail(!plausibleMag ? 'implausible magnitude' : mintedTint ? 'minted tint' : 'channel-ratio drift');
          else if (++_glProbeClean >= 3) _glProbeOk = true;   // three clean readings — trust this GL stack for the session
        } else if (postSum > preSum * 1.15 + 45) {
          // the reported mac scenario: a wash during the dark awakening. Check
          // for brightening without consuming the lit-frame probe budget.
          fail('bright output minted from a dark input');
        }
        // The platform probe must see a neutral warp. Reuse its upload for
        // the displayed frame so sampling never flashes an ungraded image.
        if (night && !_glFailed) {
          gl.uniform1f(night, 1); gl.drawArrays(gl.TRIANGLES, 0, 3);
          ctx.drawImage(_glc, 0, _glc.height - H, W, H, 0, 0, W, H);
        }
      }
      return true;
    } catch (e) { return abandonCurveGL('WebGL curve draw failed: ' + ((e && e.message) || String(e))); }
  }
  function drawCurveCPU(k, W, H) {
    const hw = W / 2, hh = H / 2;
    if (!_warpCv) { _warpCv = document.createElement('canvas'); _warpCtx = _warpCv.getContext('2d', { willReadFrequently: true }); }
    if (_warpCv.width !== W || _warpCv.height !== H) { _warpCv.width = W; _warpCv.height = H; }
    _warpCtx.setTransform(1, 0, 0, 1, 0, 0); _warpCtx.clearRect(0, 0, W, H); _warpCtx.drawImage(cv, 0, 0);
    buildLUT(k, W, H);
    const src = _warpCtx.getImageData(0, 0, W, H), s32 = new Uint32Array(src.data.buffer);
    if (!_outImg || _outImg.width !== W || _outImg.height !== H) _outImg = ctx.createImageData(W, H);
    const d32 = new Uint32Array(_outImg.data.buffer), lut = _lut, BLACK = 0xFF000000;
    const sharp = sharpAmt();
    if (sceneRenderer?.night) {
      for (let i = 0; i < d32.length; i++) { const s = lut[i]; d32[i] = s < 0 ? BLACK : WorldRenderer.nightPixel(WorldRenderer.sharpenSample(s32, s, W, H, sharp)); }
    } else if (sharp) {
      for (let i = 0; i < d32.length; i++) { const s = lut[i]; d32[i] = s < 0 ? BLACK : WorldRenderer.sharpenSample(s32, s, W, H, sharp); }
    } else {
      for (let i = 0; i < d32.length; i++) { const s = lut[i]; d32[i] = s < 0 ? BLACK : s32[s]; }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.putImageData(_outImg, 0, 0);
    // Match the GPU vignette: gradient fraction t gives ro = t * sqrt(2) / over,
    // so the CPU darkening alpha is vig * ro^2.
    ctx.save(); ctx.globalCompositeOperation = 'source-over'; ctx.translate(hw, hh); ctx.scale(hw, hh);
    const vAmt = vigAmt(), o2 = overAmt() * overAmt();
    const vAlpha = t => Math.max(0, Math.min(1, vAmt * 2 * t * t / o2)).toFixed(4);
    const vg = ctx.createRadialGradient(0, 0, 0, 0, 0, Math.SQRT2);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(0.5, 'rgba(0,0,0,' + vAlpha(0.5) + ')');       // r²≈0.5
    vg.addColorStop(0.707, 'rgba(0,0,0,' + vAlpha(0.707) + ')');   // r²≈1 (edge midpoints)
    vg.addColorStop(1, 'rgba(0,0,0,' + vAlpha(1) + ')');           // r²≈2 (corners)
    ctx.fillStyle = vg; ctx.fillRect(-Math.SQRT2, -Math.SQRT2, 2 * Math.SQRT2, 2 * Math.SQRT2);
    ctx.restore();
  }

  function clipInteriorLight() {
    if (cache && cache.interiorPath) ctx.clip(cache.interiorPath);
  }

  // Fixture halos stay anchored and steady. Reuse the gradient until a rebake
  // replaces its lamp object; no gradient allocation or brightness beat per frame.
  const _fixtureGlow = new WeakMap();
  function drawGlows(now) {
    if (!cache || !cache.flickers) return;
    ctx.globalCompositeOperation = 'lighter';
    for (const f of cache.flickers) {
      let g = _fixtureGlow.get(f);
      if (!g) {
        g = ctx.createRadialGradient(f.x, f.y, 1, f.x, f.y, f.r * 0.7);
        const rgb = f.rgb || '238,218,184';
        g.addColorStop(0, 'rgba(' + rgb + ',1)'); g.addColorStop(1, 'rgba(' + rgb + ',0)');
        _fixtureGlow.set(f, g);
      }
      ctx.globalAlpha = Math.max(0, Math.min(1, CRT.glow * 0.55));
      ctx.fillStyle = g; ctx.fillRect(f.x - f.r * 0.7, f.y - f.r * 0.7, f.r * 1.4, f.r * 1.4);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  /* ---- PROP LIGHT SOURCES (world overhaul, 2026-09-03) ----
     The baked lightmap knows only the ceiling fixtures. A lit screen, a plasma core, a kiln or a desk lamp
     is a light source too, and PropSprites.lightOf says what each emits this frame (colour, reach, strength,
     flicker). Painted ADDITIVELY over the lightmap, so the deck under a screen takes its phosphor, a body at a
     lamp takes its warmth, and the source itself glows — the same 'lighter' pass the lamp shimmer uses.
     One radial gradient per source, cached by (position, radius, colour): the gradient never changes, only
     the alpha it is painted at, so a busy station costs one fillRect per source per frame and no allocation.
     CRT.emit scales the whole pass (0 = off = the pre-overhaul deck). */
  const _emitGrad = new Map();
  function drawPropLights(now, lights) {
    const k = +CRT.emit;
    if (!lights || !lights.length || !(k > 0.001)) return;
    ctx.globalCompositeOperation = 'lighter';
    for (const l of lights) {
      const key = l.x + ',' + l.y + ',' + l.r + ',' + l.c[0] + ',' + l.c[1] + ',' + l.c[2];
      let g = _emitGrad.get(key);
      if (!g) {
        if (_emitGrad.size > 600) _emitGrad.clear();   // a station is rebuilt, not grown, past this — never let the cache grow unbounded
        g = ctx.createRadialGradient(l.x, l.y, 1, l.x, l.y, l.r);
        const rgb = l.c[0] + ',' + l.c[1] + ',' + l.c[2];
        g.addColorStop(0, 'rgba(' + rgb + ',1)'); g.addColorStop(0.3, 'rgba(' + rgb + ',0.55)');
        g.addColorStop(0.65, 'rgba(' + rgb + ',0.18)'); g.addColorStop(1, 'rgba(' + rgb + ',0)');
        _emitGrad.set(key, g);
      }
      ctx.globalAlpha = Math.max(0, Math.min(1, l.a * k));
      ctx.fillStyle = g; ctx.fillRect(l.x - l.r, l.y - l.r, l.r * 2, l.r * 2);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  /* A BODY ASLEEP IN A BED. Two things make the pose read, and both live here rather than in drawAgent
     (which must stay the one path every normal body draws through):
       1. the render anchor is refreshed from the LAST drawn frame (bedAnchor) so the head lands on the
          pillow whatever skin this body wears;
       2. the sprite is CLIPPED to the bed's top plane, so a body taller than the mattress cannot hang
          out past the foot of the bed. Everything from the chest down is then buried by the quilt,
          which the item after this one paints (PropSprites.drawOver).
     The clip is a rect in world space — the same transform the props draw under — and is released
     before anything else paints. */
  function drawSleeper(now, who, bed) {
    const a = bedAnchor(bed, who);
    who.seated = true; who.seatPx = a.px; who.seatPy = a.py;   // the claim already exists; this is only WHERE it draws
    ctx.save();
    ctx.beginPath();
    ctx.rect(bed.x * T, bed.y * T - 3, (bed.w || 1) * T, (bed.h || 1) * T - 5);   // the top plane (frame rim to the south face)
    ctx.clip();
    drawAgent(now, who);
    ctx.restore();
  }
  function drawAgent(now, who) {
    who = who || agent;   // default = the hero; a crew body passes itself. Hero path is byte-identical (who===agent).
    // voice cues animate the body while the HERO is actually speaking + a "listening" foot-pulse when the mic is
    // live (drawBody/drawFallback read who.speaking). Crew bodies don't use Voice, so these are hero-only.
    const listening = (who === agent) && (typeof Voice !== 'undefined' && Voice.isListening && Voice.isListening());
    // W4: `speaking` is no longer only the hero's VOICE — a body taking its turn in a silent
    // exchange sets `talking` (see talkTurn), and the hero must OR the two or its own conversation
    // pose would be stomped back to false every frame by the Voice read below.
    if (who === agent) who.speaking = (typeof Voice !== 'undefined' && Voice.isSpeaking && Voice.isSpeaking()) || !!who.talking;
    // while seated on a couch the agent draws on the cushion, not its (adjacent) logical tile — swap
    // px/py for the draw and restore after, so movement/pathing keep using the real logical position.
    const ox = who.px, oy = who.py, lift = who.seatLift, pod = workPod(who);
    if (who.seated) { who.px = who.seatPx; who.py = who.seatPy; }
    else if (pod) { who.px = pod.px; who.py = pod.py; who.seatLift = pod.lift; }
    try {
      // color-into-being: the body fades up from a faint silhouette to full as the spark blooms (HERO only)
      let bornA = 1;
      if (who === agent && bornAt && now - bornAt < 1000) bornA = 0.16 + 0.84 * ((now - bornAt) / 1000);
      if(who===agent&&arrivalScene)bornA=arrivalScene.frame.body;
      const prevA = ctx.globalAlpha;
      if (bornA < 1) ctx.globalAlpha = prevA * bornA;
      let geom = null;
      const bodyLight = sceneRenderer && sceneRenderer.sampleLight(who.px, who.py);
      if (typeof SPRITES !== 'undefined' && SPRITES.ready) geom = SPRITES.drawBody(ctx, who, now,
        bodyLight ? { reducedMotion: reduceMotion(), light: bodyLight,
          skipGroundShadow: !who.seated && !who.lying } : undefined);
      // Do not flash the cyan procedural body while the real default skin is actively loading.
      // A genuine load failure still clears `loading` and gets the honest fallback on the next frame.
      if (!geom && !(typeof SPRITES !== 'undefined' && SPRITES.loading)) drawFallback(now, who);
      if (!geom) who._renderLive = !who.sitting;   // STILL: the procedural fallback body bobs while it stands (drawFallback)
      // remember the visible head-top (world px) so overlays (nameplate, speech bubble) anchor
      // above the ACTUAL drawn sprite — skins are taller than the old 15px assumption, which
      // parked bubbles over the face. Fallback bodies keep the legacy 15px estimate (null).
      who.visTopPy = geom ? geom.top : null;
      ctx.globalAlpha = prevA;
      // the wake ripple — a triple-ringed sonar pulse of first breath, in the suit color (hero's awakening
      // uses the module wakeAt; a crew body uses its own per-body wakeAt set when it receives work)
      const wa = (who === agent) ? wakeAt : (who.wakeAt || 0);
      if (wa && now - wa < 1500) {
        ctx.save(); ctx.strokeStyle = who.color;
        for (let k = 0; k < 3; k++) {
          const tk = (now - wa) / 1300 - k * 0.18;
          if (tk <= 0 || tk >= 1) continue;
          ctx.globalAlpha = (1 - tk) * 0.6 * (1 - k * 0.22); ctx.lineWidth = Math.max(0.5, 1.5 - tk);
          ctx.beginPath(); ctx.ellipse(who.px, who.py, 4 + tk * 22, 2 + tk * 9, 0, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.restore();
      }
      // SUMMONED-WORKER "working" glow — a soft sustained pulse at the feet of a crew body while ITS real run
      // is in flight (workUntil set by setActivityFor). The honest "this agent is actually working" cue for a
      // deskless summoned worker; hero-exempt (the hero shows work at its desk).
      if (overlaysOn && who !== agent && !crewIsAwaiting(who) && who.workUntil && now < who.workUntil) {
        const wp = 0.35 + 0.25 * Math.sin(now / 360);
        ctx.save(); ctx.globalAlpha = wp * 0.7; ctx.strokeStyle = who.color; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.ellipse(who.px, who.py, 7 + 1.5 * Math.sin(now / 360), 3, 0, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
      }
      // the LEVEL-UP surge: a brief GOLD phosphor bloom localized to this body — a bloom pulse behind the
      // sprite + the same sonar ring as waking. Time-limited (~1.2s), driven by who.levelUpAt (set in
      // pulseLevelUp); piggybacks this render pass (no rAF added). Under reduced motion the moving ring is
      // dropped and only a brief steady bloom remains (an honest "it happened" cue without strobe/travel).
      const lva = (who && who.levelUpAt) || ((who === agent) ? levelUpAt : 0);
      if (lva && now - lva < 1200) {
        const lt = (now - lva) / 1200;                    // 0..1 across the surge window
        // the phosphor BLOOM: a soft radial gold glow that swells early then fades — the "surge" itself
        const bloom = Math.sin(Math.min(1, lt * 1.9) * Math.PI);   // 0→1→0, peaks ~mid
        if (bloom > 0.01) {
          ctx.save();
          ctx.shadowBlur = 16 * bloom; ctx.shadowColor = '#ffd45a';
          ctx.globalAlpha = 0.30 * bloom; ctx.fillStyle = '#ffd45a';
          ctx.beginPath(); ctx.ellipse(who.px, who.py - 5, 6 + 4 * bloom, 8 + 5 * bloom, 0, 0, Math.PI * 2); ctx.fill();
          ctx.restore();
        }
        if (!reduceMotion()) {
          ctx.save(); ctx.strokeStyle = '#ffd45a';
          for (let k = 0; k < 3; k++) {
            const tk = (now - lva) / 1300 - k * 0.18;
            if (tk <= 0 || tk >= 1) continue;
            ctx.globalAlpha = (1 - tk) * 0.7 * (1 - k * 0.2); ctx.lineWidth = Math.max(0.5, 1.6 - tk);
            ctx.beginPath(); ctx.ellipse(who.px, who.py, 5 + tk * 26, 2.5 + tk * 11, 0, 0, Math.PI * 2); ctx.stroke();
          }
          ctx.restore();
        }
      }
      // a soft "I'm listening to you" pulse at the feet — an in-world cue the mic is open and he's hearing
      // you (distinct from just standing facing the Commander). Only while the mic is actually live (hero).
      if (listening) {
        const lp = 0.4 + 0.35 * Math.sin(now / 320);
        ctx.save(); ctx.globalAlpha = lp * 0.7; ctx.strokeStyle = who.color; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.ellipse(who.px, who.py, 8 + 2 * Math.sin(now / 320), 3.5, 0, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
      }
    } finally { who.px = ox; who.py = oy; if (pod) who.seatLift = lift; }
  }

  function drawFallback(now, who) {
    const a = who || agent, x = Math.round(a.px), y = Math.round(a.py), h = 13;
    const step = a.state === 'walk' ? (Math.floor(now / 140) % 2) : 0;
    const bob = (a.state !== 'walk' && !a.sitting)
      ? Math.round(a.speaking ? Math.sin(now / 170 + a.phase) * 1.1 : Math.sin(now / 600 + a.phase) * 0.7) : 0;
    // same pooled contact shadow the sprite bodies get (SPRITES.groundShadow needs no loaded
    // assets, so the fallback — which runs precisely when they FAILED to load — still gets it).
    if (typeof SPRITES !== 'undefined' && SPRITES.groundShadow) SPRITES.groundShadow(ctx, x, y, 5, { lift: -bob });
    else { ctx.globalAlpha = 0.3; ctx.fillStyle = '#000'; ctx.fillRect(x - 4, y - 1, 8, 2); ctx.globalAlpha = 1; }
    const top = y - h + bob;
    ctx.fillStyle = a.color; ctx.fillRect(x - 3, top + 3, 6, h - 6);
    ctx.fillStyle = '#f0e6c0'; ctx.fillRect(x - 2, top, 5, 4);
    ctx.fillStyle = U.shade(a.color, -0.45);
    if (a.sitting) ctx.fillRect(x - 3, y - 3, 6, 2);
    else { ctx.fillRect(x - 3 + (step ? 1 : 0), y - 2, 2, 2); ctx.fillRect(x + 1 - (step ? 1 : 0), y - 2, 2, 2); }
  }

  /* ---------- hover nameplate: a compact terminal tag for the agent under the cursor ----------
     Screen-space (always sharp — not the zoom-blurred world-space sliver it replaced): a slim CRT
     plate in the station's own VT323 face (the same font stack the DOM uses, so it matches whether
     VT323 is loaded or falls back to Courier), with a faint phosphor glow + scanlines. Codename,
     level, and the 1px XP-to-next sliver along the bottom all share the suit color — one tiny extra.
     Anchored just above the head, clamped to the viewport. Intentionally small: a glance, not a window. */
  const PLATE_FONT = '"VT323","Courier New",monospace';   // the station terminal face (mirrors the body font stack)
  function floorDisplayName(who) {
    const raw = String((who && who.name) || '');
    const key = raw.trim().toUpperCase();
    const bodies = [agent].concat(crew || []).filter(Boolean);
    const duplicate = key && bodies.filter(b => String(b.name || '').trim().toUpperCase() === key).length > 1;
    return duplicate ? raw + ' [' + String(who.id || who.agentId || '') + ']' : raw;
  }
  function drawNameplate(now, who) {
    who = who || agent;
    if (!cache || !who) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.imageSmoothingEnabled = false;
    const Wc = cv.width / dpr, Hc = cv.height / dpr;
    const suit = who.color || '#ffaa33';
    const name = floorDisplayName(who);
    // per-body XP: the hero keeps its exact xpByAgent-or-xpAgent fallback; a crew body reads its own snapshot
    const xp = xpByAgent.get(who.id) || (who === agent ? xpAgent : null);
    const lvl = (xp && xp.level) ? ('Lv ' + xp.level) : null;
    const frac = (xp && typeof xp.frac === 'number') ? Math.max(0, Math.min(1, xp.frac)) : 0;

    const nameSz = 17, lvlSz = 16;
    ctx.font = nameSz + 'px ' + PLATE_FONT; const nameW = ctx.measureText(name).width;
    ctx.font = lvlSz + 'px ' + PLATE_FONT;  const lvlW = lvl ? ctx.measureText(lvl).width : 0;
    const padX = 8, gap = lvl ? 9 : 0, h = 21, barH = 2;
    const w = Math.round(padX * 2 + nameW + gap + lvlW);

    // anchor centered just above the head, crisp + clamped to the canvas
    const ax = (bodyPosX(who) * scale + panX) / dpr, ay = (bodyPosY(who) * scale + panY) / dpr;
    // same head-top anchor as drawBubble: real drawn geometry when known, legacy 15px estimate otherwise
    const topY = (who.visTopPy != null) ? (who.visTopPy * scale + panY) / dpr : ay - 15 * scale / dpr;
    const x = Math.round(Math.max(4, Math.min(Wc - w - 4, ax - w / 2)));
    const y = Math.round(Math.max(4, Math.min(Hc - h - 4, topY - 9 - h)));

    // plate: dark CRT glass + scanlines + an amber structural frame with a suit accent along the top
    ctx.fillStyle = 'rgba(6,5,4,0.92)'; ctx.fillRect(x, y, w, h);
    ctx.globalAlpha = 0.13; ctx.fillStyle = '#000';
    for (let sy = y + 2; sy < y + h - 1; sy += 3) ctx.fillRect(x + 1, sy, w - 2, 1);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#b9791c'; ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    ctx.globalAlpha = 0.6; ctx.fillStyle = suit; ctx.fillRect(x + 1, y, w - 2, 1); ctx.globalAlpha = 1;

    // codename (suit) + level (gold) in VT323, with a faint phosphor bloom (mirrors the DOM text-shadow)
    const tcy = y + Math.round((h - barH) / 2) + 1;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.shadowBlur = 4; ctx.shadowColor = suit;
    ctx.font = nameSz + 'px ' + PLATE_FONT; ctx.fillStyle = suit; ctx.fillText(name, x + padX, tcy);
    if (lvl) {
      // LEVEL-UP GLINT: right after a level gain the "Lv N" ticks to a gold bloom and settles back to the
      // suit colour over ~1.2s — the plate number itself catches the light. Piggybacks this draw; no timer.
      const lva = who.levelUpAt || (who === agent ? levelUpAt : 0) || 0;
      const gt = lva ? (now - lva) / 1200 : 1;   // now is the shared render clock (fnow); >=1 → settled
      if (gt >= 0 && gt < 1) {
        const glint = Math.sin(Math.min(1, gt * 1.7) * Math.PI);   // 0→1→0 over the window
        ctx.shadowBlur = 4 + 8 * glint; ctx.shadowColor = '#ffd45a';
        // the number catches the light: the suit hue lifted toward a bright gold-white at the glint peak
        ctx.fillStyle = (U && U.shade) ? U.shade(suit, 0.55 * glint) : suit;
      } else {
        ctx.shadowColor = suit; ctx.fillStyle = suit;
      }
      ctx.font = lvlSz + 'px ' + PLATE_FONT; ctx.fillText(lvl, x + padX + nameW + gap, tcy);
    }
    ctx.shadowBlur = 0; ctx.shadowColor = 'transparent';

    // the one tiny useful extra: a hairline XP-to-next bar along the bottom inside edge (honest — hidden at 0)
    if (frac > 0) {
      const bx0 = x + 1, bw0 = w - 2, byb = y + h - barH - 1;
      ctx.fillStyle = '#140c03'; ctx.fillRect(bx0, byb, bw0, barH);
      ctx.fillStyle = suit; ctx.fillRect(bx0, byb, Math.max(1, Math.round(bw0 * frac)), barH);
    }
  }

  /* ---------- the RUN CLOCK (G0.2): tiny elapsed-time tag at each working desk ----------
     A live harness run has NO knowable percent, so the desk shows the one thing that IS knowable:
     how long the run has actually been going (agent.run.start -> .end, runStartByAgent). World-space,
     the station's VT323 terminal face with a faint phosphor bloom — a glance, never a window. */
  const RUN_FONT = "7px 'VT323','Courier New',monospace";
  /* NEIGHBOURING CLOCKS NEVER RUN TOGETHER (live walk 2026-10-14: two crew at side-by-side desks read "RUN 2:54 RUN 2:14" as
     one string — each tag starts at its desk's right edge, so it spans the next desk's crown up to that desk's own tag). A tag
     that would touch one already drawn this frame steps up a line until it stands clear. */
  function clearOfTags(placed, x, y, w) {
    const GAP = 4, LINE = 9;   // world px: the space a tag keeps from its neighbour, and one 7px line of VT323 plus air
    for (let step = 0; step < 6; step++) {
      if (!placed.some(t => Math.abs(t.y - y) < LINE && x < t.x + t.w + GAP && t.x < x + w + GAP)) break;
      y -= LINE;
    }
    return y;
  }
  function drawRunClocks(now) {
    if (!runStartByAgent.size) return;
    ctx.save();
    if (linkStaleDim) ctx.globalAlpha = 0.3;   // E1: link down → these clocks are last-known, not live; dim them
    const placed = [];   // this frame's tags, for clearOfTags
    for (const [aid, t0] of runStartByAgent) {
      const b = bodyForAgent(aid);
      if (!b || b.unplaced || crewIsAwaiting(b)) continue;
      if (typeof PLATES_ON !== 'undefined' && PLATES_ON && plateByAgent.has(aid)) continue;   // its ACTIVITY PLATE carries this clock
      // only at a desk that is honestly in the working pose — a talk-only run never grows a clock
      const working = (b === agent) ? !!agent.working : !!(b.working || (b.workUntil && now < b.workUntil));
      if (!working) continue;
      /* ONE CLOCK PER RUN (rc walk #21 #27): CREW and the DELEGATED row read CrewClock — the same run with every wait on the
         Commander excluded — while this tag counted wall time from run start, so a run that waited 2 min on an approval read
         RUN 6:05 here and 3:43 in CREW. It reads the same clock; the run's own start is the fallback when CREW has no live run. */
      // (CrewClock is wall-clock ms; this frame's `now` is the rAF timestamp: CrewClock.frameNow turns it into the frame's one wall
      // instant — the instant CREW paints its turn from in this same frame, so the two never straddle a second)
      const wallNow = (typeof CrewClock !== 'undefined' && CrewClock && typeof CrewClock.frameNow === 'function') ? CrewClock.frameNow(now) : Date.now();
      const crewMs = (typeof CrewClock !== 'undefined' && CrewClock && typeof CrewClock.elapsedOf === 'function') ? CrewClock.elapsedOf(aid, wallNow) : null;
      const sec = Math.max(0, Math.floor((typeof crewMs === 'number' && isFinite(crewMs) ? crewMs : (now - t0)) / 1000));
      const mm = Math.floor(sec / 60), ss = String(sec % 60).padStart(2, '0');
      const label = 'RUN ' + (mm >= 60 ? Math.floor(mm / 60) + ':' + String(mm % 60).padStart(2, '0') + ':' + ss : mm + ':' + ss);
      // anchor beside the desk's crown (placed workstation, or the hero's synthetic desk), else above the body
      let ax, ay;
      const dp = deskPropFor(aid);
      if (dp) { ax = (dp.x + (dp.w || 1)) * T + 1; ay = dp.y * T + 3; }
      else if (b === agent && desk) { ax = (desk.tx + desk.w) * T + 1; ay = desk.ty * T + 3; }
      else { ax = b.px + 7; ay = b.py - 16; }
      ctx.save();
      ctx.font = RUN_FONT; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      const tw = ctx.measureText(label).width;
      ay = clearOfTags(placed, ax, ay, tw);
      placed.push({ x: ax, y: ay, w: tw });
      ctx.shadowBlur = 3; ctx.shadowColor = '#62ff9e';
      ctx.fillStyle = '#9adcb0';
      ctx.fillText(label, ax, ay);
      ctx.restore();
    }
    ctx.restore();   // E1: close the link-stale dim wrapper
  }

  /* ---------- ACTIVITY TAGS (Andrew 10-26, "fantastic, perfect"): right above each working agent, in WORLD px so they
     zoom with the station and never grow when the camera pulls back; inked in the user's own theme phosphor with each
     agent's suit colour as its name and edge. Plain VT323 glyphs only (▸ and "…" are fallback faces / a flat bar: a
     long line FADES instead). The clock is the RUN clock's own (CrewClock first), so the two can never disagree. */
  const ACT_PLATE_FONT = "5px 'VT323','Courier New',monospace";   // WORLD px: it zooms with the station, never grows on zoom-out
  const ACT_TAG_W = 22;     // characters in a one-line tag (name + the task, faded at the edge)
  const ACT_PLATE_W = 30;   // characters per line (the task line needs the room)
  function plateTarget(raw) {
    const s = String(raw || '');
    const m = /"(?:url|path|file_path|filePath|file|query|q|command|cmd|pattern|title|name|to|id)"\s*:\s*"([^"]{1,200})/.exec(s);
    let v = m ? m[1] : '';
    v = v.replace(/^https?:\/\/(www\.)?/, '').replace(/\\\\/g, '/');
    if (/[\/]/.test(v) && !/\s/.test(v) && !/^[a-z0-9-]+\.[a-z]{2,}/i.test(v)) v = v.split('/').filter(Boolean).pop() || v;   // a file path → its basename
    return v.replace(/\s+/g, ' ').trim();
  }
  function plateClock(aid, t0, now) {
    const wallNow = (typeof CrewClock !== 'undefined' && CrewClock && typeof CrewClock.frameNow === 'function') ? CrewClock.frameNow(now) : Date.now();
    const crewMs = (typeof CrewClock !== 'undefined' && CrewClock && typeof CrewClock.elapsedOf === 'function') ? CrewClock.elapsedOf(aid, wallNow) : null;
    const sec = Math.max(0, Math.floor((typeof crewMs === 'number' && isFinite(crewMs) ? crewMs : (now - t0)) / 1000));
    const mm = Math.floor(sec / 60), ss = String(sec % 60).padStart(2, '0');
    return mm >= 60 ? Math.floor(mm / 60) + ':' + String(mm % 60).padStart(2, '0') + ':' + ss : mm + ':' + ss;
  }
  // a delegated worker's task in words: the title of the thread its lead filed it under (the DELEGATED row's own line),
  // only a thread filed for THIS run (made no earlier than a minute before it started). Looked up at most once a second.
  function workerTaskFor(aid, wallStart) {
    if (typeof Workstreams === 'undefined' || !Workstreams.list) return '';
    let best = null;
    for (const w of Workstreams.list({ includeArchived: true, includeWorkers: true })) {
      if (!w || w.worker !== true || w.agentId !== aid || !w.title) continue;
      if ((+w.createdAt || 0) < wallStart - 60000) continue;
      if (!best || (+w.createdAt || 0) > (+best.createdAt || 0)) best = w;
    }
    return best ? String(best.title) : '';
  }
  // the plate speaks in the STATION's phosphor (Andrew's hue 216 = the same blue as every desk screen), not a fixed
  // green/amber that belongs to no theme. Read off <body> (stationui writes --ph-rgb / --ph-bright-rgb there).
  let plateInk = null, plateInkAt = -1e9;
  function plateTheme(now) {
    if (plateInk && now - plateInkAt < 1000) return plateInk;
    plateInkAt = now;
    let ph = [154, 220, 176], br = [214, 245, 226];
    try {
      const cs = getComputedStyle(document.body);
      const p = String(cs.getPropertyValue('--ph-rgb') || '').split(',').map(Number), q = String(cs.getPropertyValue('--ph-bright-rgb') || '').split(',').map(Number);
      if (p.length >= 3 && p.every(isFinite)) ph = p.slice(0, 3);
      if (q.length >= 3 && q.every(isFinite)) br = q.slice(0, 3);
    } catch (e) { plateInk = plateInk || null; }
    const rgba = (c, a) => 'rgba(' + c.join(',') + ',' + a + ')';
    plateInk = { ph: rgba(ph, 1), dim: rgba(ph, 0.62), faint: rgba(ph, 0.35), bright: rgba(br, 0.95), glow: rgba(ph, 0.9) };
    return plateInk;
  }
  // word-wrap to at most n lines of w monospace chars; the last line keeps the overflow (fadeText fades it)
  function wrapChars(t, w, n) {
    const out = []; let line = '';
    for (const word of String(t).split(' ')) {
      if (out.length === n - 1) { line = line ? line + ' ' + word : word; continue; }
      if ((line ? line.length + 1 : 0) + word.length > w && line) { out.push(line); line = word; } else line = line ? line + ' ' + word : word;
    }
    if (line) out.push(line);
    return out.slice(0, n);
  }
  // VT323's "…" is a flat bar: a line that runs out of room FADES its last glyphs instead (one VT323 advance each)
  function fadeText(t, x, y, maxW, cw) {
    const n = Math.floor(maxW / cw);
    if (t.length <= n) { ctx.fillText(t, x, y); return; }
    const keep = t.slice(0, Math.max(0, n - 3)), a0 = ctx.globalAlpha;
    ctx.fillText(keep, x, y);
    for (let i = 0; i < 3; i++) { ctx.globalAlpha = a0 * (0.62 - i * 0.22); ctx.fillText(t.charAt(keep.length + i), x + (keep.length + i) * cw, y); }
    ctx.globalAlpha = a0;
  }
  const labelledBodies=new Set();
  function drawActivityPlates(now) {
    labelledBodies.clear();
    if (!plateByAgent.size) return;
    // The hovered agent and the one in COMMS keep their full cards.
    // A desk light can stand in for a background workflow's short tag.
    const live = [];
    for (const [aid, k] of plateByAgent) {
      const t0 = runStartByAgent.get(aid);
      const b = bodyForAgent(aid);
      if (t0 == null || !b || b.unplaced || crewIsAwaiting(b)) continue;
      const working = (b === agent) ? !!agent.working : !!(b.working || (b.workUntil && now < b.workUntil));
      if (!working) continue;
      labelledBodies.add(b);
      const full = b === hoverAgent || (chatFocusId != null && aid === chatFocusId);
      if (!full && typeof FloorRoutes !== 'undefined' && FloorRoutes.quietRun?.(k.runId)) continue;
      // only a DELEGATED worker's run reads its dispatch thread's title — any other run of a crew agent (its own chat, a
      // routine) has no such thread, and a recent worker thread of that agent must never be passed off as this run's task
      if (!k.task && aid !== 'agent' && k.runId && typeof Harness !== 'undefined' && Harness.isDelegatedRun && Harness.isDelegatedRun(k.runId) && now - (k.taskTry || 0) > 1000) { k.taskTry = now; k.task = workerTaskFor(aid, k.wallStart || 0); }
      live.push({ aid, k, b, t0, full });
    }
    if (!live.length) return;
    live.sort((p, q) => Number(q.full) - Number(p.full));
    const placed = lwPlateBoxes().map(p => p.box).filter(Boolean), drawn = [];
    ctx.save();
    ctx.font = ACT_PLATE_FONT; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    const cw = ctx.measureText('M').width, PAD = 1.5, LH = 5, ink = plateTheme(now);
    for (const p of live) {
      const { aid, k, b, t0, full } = p;
      const nm = String(b.name || aid).toUpperCase();
      const task = String(k.task || '').replace(/\s+/g, ' ').trim().replace(/\s*(…|\.\.\.)$/, '');
      const what = k.name ? tickerTool(k.name).toLowerCase() + (k.target ? ' ' + k.target : '') : 'thinking';
      // the full card: NAME · clock · cost / the task (two lines) / the live tool. The tag: NAME + the task (or, before
      // a task is known, what it is doing), one line, sized to its words.
      const taskLines = full ? (task ? wrapChars(task, ACT_PLATE_W, 2) : []) : [];
      const rows = full ? 1 + taskLines.length + 1 : 1;
      const tagText = task || what;
      const chars = full ? ACT_PLATE_W : Math.min(ACT_TAG_W, nm.length + 2 + tagText.length + 1);
      const w = cw * chars + PAD * 2 + (full ? 0 : 4), H = LH * rows + 2, hx = bodyPosX(b);
      let top = (b.visTopPy != null ? b.visTopPy : bodyPosY(b) - 18) - 3;
      const deck=b.operatorPost?.seat ? {props:geo.props.concat(visibleOperators())} : geo;
      if (typeof WorkstationArt !== 'undefined') top = WorkstationArt.above(deck, aid, T, hx, top);
      const desk=b.sitting&&deskPropFor(aid);
      if(desk&&workstationOccupied(desk))top=Math.min(top,desk.y*T-16);
      const sw = cache ? cache.W : Infinity, vx0 = Math.max(-panX / scale + 2, T * 2), vx1 = Math.min((cv.width - panX) / scale - w - 2, sw - T * 2 - w), vy0 = -panY / scale + 2, vy1 = (cv.height - panY) / scale - H - 2;   // inside the view AND the station hull
      const clampX = v => Math.round(Math.max(vx0, Math.min(vx1, v)));
      const hits = (x, y) => (b.operatorPost?.seat && typeof FloorRoutes!=='undefined' && FloorRoutes.coversRoute?.(x,y,w,H)) || placed.some(q => x < q.x + q.w + 2 && q.x < x + w + 2 && y < q.y + q.h + 1 && q.y < y + H + 1);
      // RIGHT ABOVE THE HEAD (Andrew 10-26): centred over the agent; when a neighbour's tag is already there it steps up
      // one row (twice at most), never sideways — so every tag stays over its own agent.
      let x = clampX(hx - w / 2), y = Math.max(vy0, top - H);
      for (let step = 0; step < 3 && hits(x, y); step++) y -= H + 1;
      y = Math.round(Math.max(vy0, Math.min(vy1, y)));   // never off the top or bottom of the view
      // A second row can be immediately above this one. Keep its screen
      // readable by tucking the readout beside the standing operator.
      if (b.operatorPost?.seat && !b.target && deck.props.some(q => q.t === 'bay' &&
          x < (q.x+q.w)*T && x+w > q.x*T && y < (q.y+q.h)*T && y+H > q.y*T-10)) {
        const beside = Math.round(Math.max(vy0, Math.min(vy1, bodyPosY(b)-H)));
        for (const candidate of [clampX(hx+6),clampX(hx-6-w)]) {
          if ((candidate >= hx+5 || candidate+w <= hx-5) && !hits(candidate,beside)) {
            x=candidate; y=beside; break;
          }
        }
      }
      placed.push({ x, y, w, h: H });
      drawn.push({ p, nm, task, taskLines, what, w, H, x, y, hx, top });
    }
    if (linkStaleDim) ctx.globalAlpha = 0.3;   // link down → last-known, not live
    const a0 = ctx.globalAlpha;
    // tags first, the full card last (on top)
    for (const d of drawn.slice().reverse()) {
      const { p, nm, task, taskLines, what, w, H, x, y, hx, top } = d;
      const { aid, k, b, t0, full } = p;
      const suit = b.color || ink.ph;
      ctx.globalAlpha = a0 * 0.55; ctx.fillStyle = ink.ph;
      const sx = Math.round(Math.max(x + 2, Math.min(x + w - 2, hx)));
      ctx.fillRect(sx, y + H - 1, 0.6, Math.max(0, top + 2 - (y + H - 1)));   // a stem down to its own head
      // IDENTITY: a dark, slightly see-through plate (the deck shows through), the suit colour as its edge and its name
      ctx.globalAlpha = a0 * (full ? 0.78 : 0.66); ctx.fillStyle = '#04070b'; ctx.fillRect(x - 1, y - 1, w + 2, H);
      ctx.globalAlpha = a0 * 0.9; ctx.fillStyle = suit; ctx.fillRect(x - 1, y - 1, 0.75, H);
      ctx.globalAlpha = a0;
      const base = y + LH - 1, tx = x + PAD + 4;
      ctx.fillStyle = k.live ? ink.bright : suit; ctx.fillRect(x + PAD, base - 3.5, 2, 2);   // the run lamp: lit on a live tool
      ctx.shadowBlur = 2;
      if (!full) {
        ctx.shadowColor = suit; ctx.fillStyle = suit; ctx.fillText(nm, tx, base);
        const nx = tx + ctx.measureText(nm).width + cw;
        ctx.shadowColor = ink.glow; ctx.fillStyle = task ? ink.bright : (k.live ? ink.ph : ink.faint);
        fadeText(task || what, nx, base, x + w - PAD - nx, cw);
        continue;
      }
      const clock = plateClock(aid, t0, now);
      // a cost only when it is REAL: priced and above zero. An unpriced, subscription or local-model run shows no $ at all —
      // never a bare "$0.000" (truthful telemetry: an unreported cost is unknown, never $0)
      const usd = (k.usd == null || k.unpriced || !(k.usd > 0)) ? '' : (k.est ? '~$' : '$') + (k.usd < 0.01 ? k.usd.toFixed(3) : k.usd.toFixed(2));
      const right = clock + (usd ? ' · ' + usd : '');
      ctx.globalAlpha = a0 * 0.3; ctx.fillStyle = ink.ph; ctx.fillRect(x + PAD, y + LH + 0.25, w - PAD * 2, 0.4); ctx.globalAlpha = a0;
      ctx.shadowColor = ink.glow; ctx.fillStyle = ink.dim; ctx.textAlign = 'right'; ctx.fillText(right, x + w - PAD, base);
      ctx.textAlign = 'left'; ctx.shadowColor = suit; ctx.fillStyle = suit;
      fadeText(nm, tx, base, w - PAD * 2 - 4 - ctx.measureText(right).width - cw, cw);
      let ly = base + LH;
      ctx.shadowColor = ink.glow;
      for (const tl of taskLines) { ctx.fillStyle = ink.bright; fadeText(tl, x + PAD, ly, w - PAD * 2, cw); ly += LH; }
      const caret = k.live && Math.floor(now / 420) % 2 ? '_' : '';
      ctx.fillStyle = k.live ? ink.ph : ink.faint; fadeText((k.live ? '> ' : '. ') + what + caret, x + PAD, ly, w - PAD * 2, cw);
    }
    ctx.restore();
  }

  /* ---------- the DESK WORK-GLYPH (stage ticker STRETCH): a tiny "▸ TOOL" tag at a desk while that agent has
     a tool in flight (agent.tool_call → its tool_result, tracked in glyphByAgent). Complements the RUN clock
     (which sits at the crown, y+3) by sitting one line BELOW it (y+13) so the two never collide. World-space,
     VT323 amber phosphor like drawRunClocks; event-driven state, zero cost when nothing is in flight. */
  const GLYPH_FONT = "8px 'VT323','Courier New',monospace";
  function drawWorkGlyphs(now) {
    if (!glyphByAgent.size) return;
    for (const [aid, g] of glyphByAgent) {
      const b = bodyForAgent(aid);
      if (!b || b.unplaced || crewIsAwaiting(b)) continue;
      const working = (b === agent) ? !!agent.working : !!(b.working || (b.workUntil && now < b.workUntil));
      if (!working) continue;
      if (typeof PLATES_ON !== 'undefined' && PLATES_ON && plateByAgent.has(aid)) continue;   // its ACTIVITY PLATE names the tool
      const label = '▸ ' + tickerTool(g && g.name);
      // anchor beside the same desk the run clock uses, but one line lower (RUN clock is at dp.y*T+3).
      let ax, ay;
      const dp = deskPropFor(aid);
      if (dp) { ax = (dp.x + (dp.w || 1)) * T + 1; ay = dp.y * T + 13; }
      else if (b === agent && desk) { ax = (desk.tx + desk.w) * T + 1; ay = desk.ty * T + 13; }
      else { ax = b.px + 7; ay = b.py - 6; }
      ctx.save();
      ctx.font = GLYPH_FONT; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.shadowBlur = 4; ctx.shadowColor = '#ffae3a';
      ctx.fillStyle = '#ffc978';
      ctx.fillText(label, ax, ay);
      ctx.restore();
    }
  }

  /* ---------- the AWAIT tag (G4 feature 1): a tiny amber "AWAITING APPROVAL" plate above the blocked hero.
     World-space, VT323 with an amber phosphor bloom (the consent-warning colour), a slow blink so it reads as
     a live pending state — a glance, never a window. Only while the hero is genuinely blocked (awaitPrompt). */
  const AWAIT_FONT = "8px 'VT323','Courier New',monospace";
  function drawAwaitTag(now, body) {
    if (body ? (!crewIsAwaiting(body) || body.unplaced) : (!awaitPrompt || !agent || agent.unplaced)) return;
    const x = body ? bodyPosX(body) : rposX(), y = body ? bodyPosY(body) : rposY();
    const pulse = 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(now / 380));   // slow breathing so it never looks frozen
    // a QUESTION (brief.ask) waits on your answer, never on an approval (live walk 2026-10-14: a question read AWAITING
    // APPROVAL) — the words COMMS uses. A crew body says answer only while every one of its waits is a question.
    const question = body ? ![...body.pendingApprovals.values()].some(p => !(p && p.question)) : !!awaitPrompt.question;
    const label = question ? 'AWAITING YOUR ANSWER' : 'AWAITING APPROVAL';
    ctx.save();
    ctx.font = AWAIT_FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    const tw = ctx.measureText(label).width, ty = y - 22, pad = 3;
    // a small dark plate behind the text so it stays legible over any floor
    ctx.globalAlpha = 0.72; ctx.fillStyle = '#160d02';
    ctx.fillRect(x - tw / 2 - pad, ty - 9, tw + pad * 2, 12);
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 5; ctx.shadowColor = '#ffae3a';
    ctx.fillStyle = `rgba(255,201,120,${pulse.toFixed(3)})`;
    ctx.fillText(label, x, ty);
    // a tiny blinking caret so the "still waiting" read is unmistakable
    if (Math.sin(now / 300) > 0) { ctx.fillStyle = '#ffd9a3'; ctx.fillRect(x + tw / 2 + pad + 1, ty - 7, 1, 8); }
    ctx.restore();
  }

  /* ---------- the PIN FLOURISH (G4 feature 2): a brief amber pin-burst at the MISSION BOARD the instant the
     agent pins a proposal there. World-space, over the board; a short expanding ring of amber motes + a "PINNED"
     phosphor tick. Self-expires (~900ms). A juicy confirmation that the proposal now has a body. */
  function drawPinFlourish(now) {
    const DUR = 900;
    if (now - pinFlourishAt > DUR || !geo || !geo.props) return;
    const board = geo.props.find(p => p && p.t === 'missionboard');
    if (!board) return;
    const cx = (board.x + (board.w || 1) / 2) * T, cy = (board.y) * T + 4;
    const t = (now - pinFlourishAt) / DUR, e = 1 - Math.pow(1 - t, 2), a = (1 - t);
    ctx.save();
    ctx.globalAlpha = 0.9 * a;
    // expanding amber ring
    ctx.strokeStyle = '#ffc24a'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(cx, cy, 3 + e * 12, 0, Math.PI * 2); ctx.stroke();
    // a few motes flung outward
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2, r = 2 + e * 14;
      ctx.fillStyle = i % 2 ? '#ffdc8a' : '#ff9a3a';
      ctx.fillRect(Math.round(cx + Math.cos(ang) * r), Math.round(cy + Math.sin(ang) * r), 1, 1);
    }
    // the phosphor confirmation tick
    ctx.globalAlpha = a; ctx.shadowBlur = 4; ctx.shadowColor = '#ffae3a';
    ctx.fillStyle = '#ffd9a3'; ctx.font = "7px 'VT323','Courier New',monospace";
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillText('PINNED', cx, cy - 6 - e * 4);
    ctx.restore();
  }

  /* ---------- the SPEECH BUBBLE: what a body is saying right now (a muttered
     aside, an error line, a LEVEL tick). Rendered in screen-space with no
     smoothing so VT323 stays crisp: quiet dark glass, a fine neutral frame,
     a small suit-colour accent, restrained phosphor bloom, and a small tail
     pointing down at the head. A glance, never a window (hover law). */
  const BUBBLE_MAXW = 168;   // CSS px — compact remarks, not floating panels
  function drawBubble(now, who) {
    who = who || agent;
    if (!cache || !who) return;
    const s = who.say;
    // keep the HERO's caption up while it's still SPEAKING (a streamed neural reply can outlast the bubble's
    // fixed timer) — so the on-screen line and the voice stay in phase. Crew bodies just follow the timer.
    const speakingNow = (who === agent) && typeof Voice !== 'undefined' && Voice.isSpeaking && Voice.isSpeaking();
    // One anchor per agent. Real speech takes precedence over peer chatter.
    if (!s.text || (s.until < now && !speakingNow)) { drawChatterBubble(now, who); return; }
    if (s.text === 'working…' && PLATES_ON && labelledBodies.has(who)) return;

    const operator = who === agent ? who.id : who.agentId;
    if (s.text === 'working…' && PLATES_ON && plateByAgent.has(operator) && runStartByAgent.has(operator) && geo?.props?.some(p => p.t === 'bay' && p.agentId === operator)) return;
    // draw in SCREEN space (mirrors drawNameplate): pixel-snapped, unsmoothed VT323 that reads cleanly at any
    // zoom, then it rides the same barrel-curve/scanline pass the rest of the feed does. All geometry is CSS px.
    ctx.save();
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.imageSmoothingEnabled = false;
    const Wc = cv.width / dpr, Hc = cv.height / dpr;
    const suit = who.color || '#ffaa33';

    // Wrap to <=3 lines; ellipsize overflow, including unbroken identifiers.
    const fontSz = 16, lh = 17, padX = 6, padY = 5, tailW = 4, tailH = 5;
    const raw = String(s.text);
    const tag = raw.match(/^(working|error|blocked):\s*/i);
    const label = tag ? tag[1].toUpperCase() : '';
    const labelH = label ? 13 : 0;
    ctx.font = fontSz + 'px ' + PLATE_FONT; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    const words = (tag ? raw.slice(tag[0].length) : raw).split(/\s+/), lines = []; let line = '', truncated = false;
    for (const w of words) {
      const test = line ? line + ' ' + w : w;
      if (ctx.measureText(test).width > BUBBLE_MAXW && line) {
        lines.push(line); line = w;
        if (lines.length >= 3) { truncated = true; break; }
      } else line = test;
      // An unbroken URL or identifier must stay inside the card too.
      if (ctx.measureText(line).width > BUBBLE_MAXW) {
        while (line && ctx.measureText(line + '…').width > BUBBLE_MAXW) line = line.slice(0, -1);
        truncated = true; break;
      }
    }
    if (line && lines.length < 3) lines.push(line);
    else if (line) truncated = true;
    if (truncated && lines.length) {
      let last = lines[lines.length - 1];
      while (last && ctx.measureText(last + '…').width > BUBBLE_MAXW) last = last.slice(0, -1);
      lines[lines.length - 1] = last.replace(/\s+$/, '') + '…';
    }
    const textW = lines.length ? Math.max.apply(null, lines.map(l => ctx.measureText(l).width)) : 1;
    const bw = Math.round(Math.max(label ? 72 : 28, Math.min(BUBBLE_MAXW, textW) + padX * 2));
    const bh = lines.length * lh + padY * 2 + labelH;

    // anchor centered above the head, crisp + clamped to the canvas (same body->screen math as the nameplate)
    const ax = (bodyPosX(who) * scale + panX) / dpr;
    const head = who.visTopPy ?? bodyPosY(who) - 15;
    const topY = ((typeof WorkstationArt !== 'undefined' ? WorkstationArt.above(geo, operator, T, bodyPosX(who), head) : head) * scale + panY) / dpr;
    const cx = Math.round(Math.max(bw / 2 + 4, Math.min(Wc - bw / 2 - 4, ax)));
    const bx = Math.round(cx - bw / 2);
    const by = Math.round(Math.max(4, Math.min(Hc - bh - tailH - 4, topY - 6 - tailH - bh)));
    const tx = Math.round(Math.max(bx + tailW + 1, Math.min(bx + bw - tailW - 1, ax)));   // tail apex tracks the head, kept inside the box

    bubbleChrome(bx, by, bw, bh, tx, tailW, tailH, suit, 1);

    // Separate provenance from message content; keep the message itself calm and readable.
    ctx.font = fontSz + 'px ' + PLATE_FONT; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.shadowBlur = 1; ctx.shadowColor = suit;
    ctx.fillStyle = '#eee8db';
    lines.forEach((l, i) => ctx.fillText(l, bx + padX, by + padY + labelH + lh * (i + 1) - 4));
    if (label) {
      ctx.shadowBlur = 0; ctx.font = '12px ' + PLATE_FONT;
      ctx.fillStyle = suit; ctx.globalAlpha = 0.8;
      ctx.fillText(label, bx + padX, by + padY + 9);
    }
    ctx.restore();
  }

  /* The bubble's MATERIAL, content-free: dark glass, a quiet frame, the
     tail poured into the same surface, a small suit accent. Shared so the spoken-line
     bubble and the peer-chatter bubble are physically the SAME object and can never drift into two
     looks. `a` scales every alpha so a caller can fade the whole card. */
  function bubbleChrome(bx, by, bw, bh, tx, tailW, tailH, suit, a) {
    a = (a == null) ? 1 : a;
    ctx.globalAlpha = a;
    ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 8; ctx.shadowOffsetY = 3;
    ctx.fillStyle = 'rgba(13,17,19,0.97)'; ctx.fillRect(bx, by, bw, bh);
    ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    // the pointing tail (glass, so box + tail read as one poured surface)
    ctx.beginPath(); ctx.moveTo(tx - tailW, by + bh); ctx.lineTo(tx + tailW, by + bh); ctx.lineTo(tx, by + bh + tailH); ctx.closePath(); ctx.fill();
    ctx.globalAlpha = a;

    // Fine structural frame and tail edges; re-glass the seam so the tail
    // opens into the box instead of being fenced off by the box's bottom stroke
    ctx.strokeStyle = 'rgba(173,190,187,0.3)'; ctx.lineWidth = 1;
    ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
    ctx.beginPath(); ctx.moveTo(tx - tailW, by + bh - 0.5); ctx.lineTo(tx, by + bh + tailH); ctx.lineTo(tx + tailW, by + bh - 0.5); ctx.stroke();
    ctx.fillStyle = 'rgba(13,17,19,0.97)'; ctx.fillRect(tx - tailW + 1, by + bh - 1, tailW * 2 - 1, 2);
    // Suit colour is a small identity accent, leaving the message as the brightest element.
    ctx.globalAlpha = 0.8 * a; ctx.fillStyle = suit; ctx.fillRect(bx + 1, by + 6, 2, Math.min(16, bh - 12)); ctx.globalAlpha = a;
  }

  /* ---------- W6: THE PEER-CHATTER BUBBLE — the untranscribable line over whoever holds the floor.
     Same card as the spoken bubble (bubbleChrome), filled with drawn RUNES instead of text: see the
     GLYPH-SPEECH block above for why it has to be geometry and why unreadable is the honest answer.

     It exists only while `chatter` does, and `chatter` is stamped once per turn by setTalking and
     cleared by endEncounter — so the bubble is on screen exactly when a mouth is moving in a real
     two-sided encounter, and never a frame longer. It cannot outlive its conversation even if a
     frame is dropped: the window is bounded by CHATTER_MS off its own stamp. */
  const RUNE_PX = 2;                                            // lattice unit -> CSS px (a rune is 8x12)
  const RUNE_ADV = (RUNE_W + 2) * RUNE_PX;                      // rune cell + the gap to the next rune
  const WORD_GAP = 3 * RUNE_PX;                                 // the extra breath between words
  function drawChatterBubble(now, who) {
    const ch = who.chatter;
    if (!ch || !ch.words || !ch.words.length) return;
    const age = now - ch.at;
    // The turn's own deadline ends it (see chatterWindow). CHATTER_MS stays as a hard backstop so a
    // clock jump or a missed teardown can never leave a line hanging — belt AND braces, on purpose.
    if (age < 0 || age > CHATTER_MS || now > ch.until) { who.chatter = null; return; }
    // envelope: a quick rise so it lands with the mouth, a hold, then the fade tail. Never a hard pop.
    const a = Math.min(1, age / 110) * Math.min(1, Math.max(0, (ch.until - now) / CHATTER_FADE_MS));
    if (a <= 0.01) return;

    /* HAND THE CONTEXT BACK EXACTLY AS RECEIVED. Measured live (dev/glyphdiag.mjs): the shipped
       bubble leaves `fillStyle` sitting on its phosphor, and the next frame's early 1px motes —
       which set globalAlpha but not their own colour — were being painted in it. Rare enough to
       have gone unseen while only a routed line raised a bubble; a conversation raises one every
       1.7s, so the leak would have become the normal state of the frame. save/restore is the fix
       that cannot be got wrong later, and it is scoped HERE so the spoken-line path stays byte-
       identical to what shipped. */
    ctx.save();
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.imageSmoothingEnabled = false;
    const Wc = cv.width / dpr, Hc = cv.height / dpr;
    const suit = who.color || '#ffaa33';
    const padX = 6, padY = 5, tailW = 5, tailH = 6;

    // the phrase's own width — bounded by construction (<=3 words of <=4 runes), so unlike the text
    // bubble there is nothing to wrap or ellipsize: a line that cannot overflow needs no truncation.
    let inkW = 0;
    for (const word of ch.words) inkW += word.length * RUNE_ADV + WORD_GAP;
    inkW = Math.max(0, inkW - WORD_GAP - RUNE_PX);   // no trailing word gap; the last rune contributes ink, not advance
    const bw = Math.round(Math.max(26, inkW + padX * 2));
    const bh = (RUNE_H + 1) * RUNE_PX + padY * 2;

    // same body->screen anchor as the spoken bubble (head-top when the sprite reported one)
    const ax = (bodyPosX(who) * scale + panX) / dpr, ay = (bodyPosY(who) * scale + panY) / dpr;
    const topY = (who.visTopPy != null) ? (who.visTopPy * scale + panY) / dpr : ay - 15 * scale / dpr;
    const cx = Math.round(Math.max(bw / 2 + 4, Math.min(Wc - bw / 2 - 4, ax)));
    const bx = Math.round(cx - bw / 2);
    const by = Math.round(Math.max(4, Math.min(Hc - bh - tailH - 4, topY - 6 - tailH - bh)));
    const tx = Math.round(Math.max(bx + tailW + 1, Math.min(bx + bw - tailW - 1, ax)));

    bubbleChrome(bx, by, bw, bh, tx, tailW, tailH, suit, a);

    // the runes, in the same warm phosphor the spoken line uses
    ctx.shadowBlur = 3; ctx.shadowColor = suit;
    ctx.fillStyle = '#ffe0b0';
    let gx = bx + padX;
    const gy = by + padY;
    for (const word of ch.words) {
      for (const idx of word) { drawRune(RUNES[idx], gx, gy, RUNE_PX); gx += RUNE_ADV; }
      gx += WORD_GAP;
    }
    ctx.restore();
  }
  /* One rune, as pixel rects. Orthogonal strokes are a single rect; a 45° stroke walks the lattice
     one square at a time (Bresenham is unnecessary — the alphabet admits no other slope, which is
     exactly why it stays crisp at any zoom instead of becoming a fuzzy staircase). */
  function drawRune(strokes, ox, oy, u) {
    if (!strokes) return;
    for (const s of strokes) {
      const x1 = s[0], y1 = s[1], x2 = s[2], y2 = s[3];
      if (y1 === y2) { ctx.fillRect(ox + Math.min(x1, x2) * u, oy + y1 * u, (Math.abs(x2 - x1) + 1) * u, u); continue; }
      if (x1 === x2) { ctx.fillRect(ox + x1 * u, oy + Math.min(y1, y2) * u, u, (Math.abs(y2 - y1) + 1) * u); continue; }
      const dx = x2 > x1 ? 1 : -1, dy = y2 > y1 ? 1 : -1, n = Math.abs(x2 - x1);
      for (let i = 0; i <= n; i++) ctx.fillRect(ox + (x1 + dx * i) * u, oy + (y1 + dy * i) * u, u, u);
    }
  }

  function setOnClick(fn) { onClick = fn; }
  function setOnArcade(fn) { onArcade = fn; }
  function setOnOutbox(fn) { onOutbox = fn; }
  function setOnBayAssign(fn) { onBayAssign = fn; }   // click an UNBOUND bay → open the assign flow (app wires to BUILD MODE's picker)
  function setOnIntakeFeed(fn) { onIntakeFeed = fn; } // click a NO-FEED intake → open the CHANNELS panel (app wires it)
  function setOnIntakeSample(fn) { onIntakeSample = fn; } // click an INBOX on a COMPLETE line → the sample-job card (guided workflow Phase 4)

  /* ---------- BELT LEGIBILITY: the floor teaches its own routing ----------
     The single failure this layer kills: a user lays belts, sees crates or dead machinery, and cannot tell
     WHY the line isn't doing anything. Three glances answer it, all derived from the SAME compiled plan the
     sidecar dispatches by (never a parallel guess):
       1. dead-vs-live tiles (drawBelts liveSet — wired in compileRouting above);
       2. in-world nags on the broken piece (this section — the compiler's own errors, made physical);
       3. a hover route tag on any belt tile ("▸ CODER" / "DEAD END").
     All world-space VT323 phosphor, drawRunClocks idiom. A glance, never a window (hover law). */
  const NAG_FONT = "8px 'VT323','Courier New',monospace";
  // compiler error code -> the in-world callout. Wording says what to DO, not what went wrong internally.
  // Every label NAMES THE FIX, never just the fault ("NO LINE FROM INTAKE", not the old "NO ROUTE IN").
  // A finding only exists when it's true: a lone assigned bay is a COMPLETE build and gets no callout;
  // a bay->OUTBOX ship-out lane is valid and GLOWS instead of nagging (the 2026-07-05 playtest bug class).
  /* PARITY IS A LAW, NOT A HABIT (2026-08-07 conveyor audit). buildRoutingNags does `if (!label) continue`,
     so a compiler code missing from this table is a finding the live world SILENTLY DROPS — the Commander
     sees a dead line and no reason anywhere on the floor. ORPHAN_JUNCTION was exactly that: BUILD MODE's
     VAL_LABEL named it, the world said nothing. Every VAL_LABEL key must have an entry here (the wording
     may differ — BUILD MODE can spell out a gesture the world has no room for); locked by
     test/routing-nag-parity.test.js, which reads both tables out of the two source files. */
  const NAG_LABEL = {
    UNBOUND_BAY: 'NO AGENT — CLICK', ORPHAN_BAY: 'NOT ON A LINE — BELT INTO IT', ORPHAN_SOURCE: 'NO BELT OUT',
    BAY_NOT_FED: 'NOT FED — BELT THROUGH THE JUNCTION', BAY_TOO_CLOSE: 'TOO CLOSE — MOVE 1 TILE', CYCLE: 'LOOP!', FILTER_NO_DEFAULT: 'NO DEFAULT LANE', SPLIT_CREW: 'PLACE A DESK — TOOLS FOLLOW THE DOCK',
    SPLIT_ONE_LANE: 'SPLITTER — BELT THROUGH IT, 2 OUT', CHAIN_CYCLE: 'WORK LINE LOOPS',
    JOIN_ONE_LANE: 'JOINER — NEEDS 2 BELTS IN', LOOP_NO_DONE: 'LOOP — NO DONE LANE OUT', LOOP_NO_BACK: 'LOOP — NO BACK LANE',
    BELT_BURIED: 'PROP ON THE LINE — MOVE IT',
    ORPHAN_JUNCTION: 'NOT ON A BELT — BELT INTO IT',
    LINE_TOO_LONG: 'TOO LONG — RAISE THE LINE BUDGET',
    LINE_BUDGET_SHADOWED: 'BUDGET NOT USED — SEE FIRST INBOX',
    SEND_TO_MISSING: 'SENDS NOWHERE — PICK A LINE', SEND_TO_SELF: 'SENDS TO ITSELF — PICK ANOTHER LINE',
    SEND_TO_LOOP: 'SENDS IN A CIRCLE — CUT ONE SEND TO'
  };
  // project the compiled plan's error list onto floor rectangles once per recompile (zero per-frame walk)
  // a line another line SENDS TO is fed; its own run count never is (a SEND IT A JOB / a test starts nothing — 2026-10-12)
  const knownFedLines = plan => typeof Pipeline !== 'undefined' && Pipeline.fedLineIds ? Pipeline.fedLineIds(plan || routingPlan) : {};
  let feedNagIds = new Set();
  function buildRoutingNags() {
    feedNagIds = new Set();
    const out = [];
    feedNagOn = false;
    if (!routingPlan || !routingPlan.errors || !geo || !geo.props) return out;
    const byId = {};
    for (const p of geo.props) byId[p.id] = p;
    for (const e of routingPlan.errors) {
      let label = NAG_LABEL[e.code];
      if (!label) continue;
      // a ROLE-carrying unbound dock names WHO it wants ("RESEARCHER — DIGS SOURCES… — CLICK") instead
      // of the bare NO AGENT (guided workflows Phase 1; same WorldModel.BAY_ROLES source BUILD MODE reads).
      if (e.code === 'UNBOUND_BAY' && e.propId) {
        const rp = byId[e.propId];
        const ri = (rp && rp.role && !rp.agentId && typeof WorldModel !== 'undefined' && WorldModel.bayRoleInfo) ? WorldModel.bayRoleInfo(rp.role) : null;
        if (ri) label = rp.role + ' — ' + ri.desc.toUpperCase() + ' — CLICK';
      }
      if (e.tile) out.push({ x: e.tile.x, y: e.tile.y, w: 1, h: 1, label, warn: !!e.warn });
      else { const p = e.propId != null && byId[e.propId]; if (p) out.push({ x: p.x, y: p.y, w: p.w || 1, h: p.h || 1, label, warn: !!e.warn }); }
    }
    // beyond the compiler — two silent failure modes the floor must also confess:
    // (a) a BOUND bay whose room grants no computer: routed work arrives and the run can't act (the compute
    //     gate stays shut). Same bayObjects check as BUILD MODE's NO COMPUTE ghost, now visible in the live world.
    //     Walks dockBays (EVERY bound bay, belt-hooked or standalone) — a lone dock deserves the same truth.
    if (routingPlan.dockBays && station && typeof station.bayObjects === 'function') {
      for (const b of routingPlan.dockBays) {
        let objs = [];
        try { objs = station.bayObjects(b.agentId, b.propId) || []; } catch (_) {}   // THIS dock's room (multi-bay)
        if (objs.indexOf('computer') >= 0) continue;
        out.push({ x: b.x, y: b.y, w: b.w || 1, h: b.h || 1, label: 'NO COMPUTE — ADD A PC', warn: true });
      }
    }
    // Keep missing-feed advice on ordinary lines. An attached workstation accepts jobs directly.
    if (feedState.known && !feedState.fed && beltLiveSet && Object.keys(beltLiveSet).length) {
      for (const p of geo.props) {
        if (p.t !== 'intake' || knownFedLines()[routingPlan.lineOfProp[p.id]]) continue;
        if (!schedOffFor(p.id) && typeof RoomScope !== 'undefined' && RoomScope.directIntake?.(routingPlan, geo, p.id)) continue;
        feedNagIds.add(p.id);
        out.push({ x: p.x, y: p.y, w: p.w || 1, h: p.h || 1, label: schedOffFor(p.id) ? 'SCHEDULE OFF — CLICK' : 'NO FEED — CLICK', warn: true });
        feedNagOn = true;
      }
    }
    return out;
  }
  /* FEED TRUTH: is anything actually wired to drop work onto this floor? ANY registry channel configured
     (the bulk /api/channels/status covers telegram/discord/slack/matrix/signal — polling only the first two
     falsely nagged a slack/matrix/signal-only floor), or the cron scheduler armed with at least one enabled
     routine, or an armed LINE TRIGGER (a watched folder / a webhook the server reports enabled with nothing
     blocking it — GET /api/routing/triggers blockedBy). Server-proven only — `fed` stays true until a real
     response says otherwise, so a fetch hiccup can never fire the nag. */
  /* SCHEDULE OFF is a fact about ONE line (2026-09-28 retest): the floor-wide flag labelled every INBOX "SCHEDULE OFF",
     even a line that has no schedule at all (that one is simply unfed). A waiting routine belongs to the line its dock
     sits on — or, for a routine addressed to an agent, the dock work addressed to that agent enters at. */
  function schedOffFor(intakeId, plan) {
    const pl = plan || routingPlan;   // BUILD MODE passes ITS plan: a line stamped this session is not in the frozen world's yet
    if (!feedState.schedOff || !intakeId || !pl || !pl.lineOfProp) return false;
    const line = pl.lineOfProp[intakeId]; if (!line) return false;
    const entry = pl.entryDock || {};
    return (feedState.offJobs || []).some(j => { const d = j.dockId || (j.agentId && entry[j.agentId]) || null; return !!d && pl.lineOfProp[d] === line; });
  }
  function pollFeedState() {
    if (typeof fetch === 'undefined') return;
    // each read has a 15 s deadline like every other bounded poll: one the sidecar accepts and never answers must not hold
    // this beat (PollGate awaits it) or a connection slot to the sidecar for good; a timed-out read is "no answer"
    const deadline = () => ((typeof U !== 'undefined' && U.timeoutSignal) ? U.timeoutSignal(15000) : undefined);
    const get = u => { try { return fetch(apiUrl(u), { signal: deadline() }).then(r => (r.ok ? r.json() : null)).catch(() => null); } catch (_) { return Promise.resolve(null); } };
    return Promise.all([get('/api/channels/status'), get('/api/cron'), get('/api/routing/triggers')]).then(([chans, cron, trg]) => {
      if (!chans && !cron && !trg) return;   // nothing answered — keep the last known truth
      const chan = !!(chans && typeof chans === 'object' && Object.keys(chans).some(id => chans[id] && chans[id].configured));
      const jobs = (cron && Array.isArray(cron.jobs)) ? cron.jobs : [];
      const cronFeeds = !!(cron && cron.enabled && jobs.some(j => j && j.enabled !== false));
      const trgFeeds = !!(trg && Array.isArray(trg.triggers) && trg.triggers.some(t => t && t.enabled && !t.blockedBy));
      // a schedule is SAVED but scheduling is off (2026-09-27 audit R3): the INBOX of THAT line says so instead of
      // "NO FEED" (offJobs names where each waiting routine lands — see schedOffFor)
      const offJobs = (cron && !cron.enabled) ? jobs.filter(j => j && j.enabled !== false).map(j => ({ dockId: j.dockId || null, agentId: j.agentId || null })) : [];
      const schedOff = offJobs.length > 0;
      const next = { known: true, fed: chan || cronFeeds || trgFeeds, schedOff, offJobs };
      // the answers themselves, per fact (one that did not answer keeps its last answer — a hiccup never unsays a start): BUILD MODE's
      // FINISH THE LINE reads what starts ONE line from these, never the station-wide `fed` (wave 2 repair, build-12)
      const was = startFacts || {};
      startFacts = { chans: (chans && typeof chans === 'object') ? chans : (was.chans || null), cron: (cron && Array.isArray(cron.jobs)) ? cron : (was.cron || null),
        lt: (trg && Array.isArray(trg.triggers)) ? trg : (was.lt || null) };
      const offSig = s => (s.offJobs || []).map(j => j.dockId + '|' + j.agentId).join(',');
      const changed = next.known !== feedState.known || next.fed !== feedState.fed || next.schedOff !== feedState.schedOff || offSig(next) !== offSig(feedState);
      feedState = next;
      if (changed) { routingNags = buildRoutingNags(); motionWake(); }   // feed truth changed → refresh the callouts (STILL: drawn on the next vsync)
    });
  }
  /* hit-test: an INBOX (intake) on a floor with a COMPLETE line — an energized intake→bound-bay route exists
     (beltLiveSet is derived from the SAME compiled plan the sidecar routes by, so "clickable" here means the
     sample genuinely has a line to ride). Its click offers the RUN-A-SAMPLE-JOB card. Checked BEFORE
     intakeFeedAt in the click handler; the card itself carries the CHANNELS door when the feed is missing,
     so the NO-FEED nag's promised click-through stays one tap away. */
  function intakeSampleAt(wp) {
    if (!onIntakeSample || !geo || !geo.props || !beltLiveSet || !Object.keys(beltLiveSet).length) return null;
    const signed = overlaysOn && !lwDrawOff && typeof RoomScope !== 'undefined' && RoomScope.inboxSignAt?.(lwPlateBoxes(), wp);
    if (signed) return signed;
    for (const p of geo.props) {
      if (p.t !== 'intake') continue;
      const x0 = p.x * T, y0 = p.y * T - 10, x1 = (p.x + (p.w || 1)) * T, y1 = (p.y + (p.h || 1)) * T + 2;
      if (wp.x >= x0 && wp.x < x1 && wp.y >= y0 && wp.y < y1) return p;
    }
    return null;
  }
  // hit-test: an INTAKE currently showing the NO FEED nag (its click-through opens the CHANNELS panel)
  function intakeFeedAt(wp) {
    if (!feedNagOn || !geo || !geo.props) return null;
    for (const p of geo.props) {
      if (p.t !== 'intake' || !feedNagIds.has(p.id)) continue;
      const x0 = p.x * T, y0 = p.y * T - 10, x1 = (p.x + (p.w || 1)) * T, y1 = (p.y + (p.h || 1)) * T + 2;
      if (wp.x >= x0 && wp.x < x1 && wp.y >= y0 && wp.y < y1) return p;
    }
    return null;
  }
  // hit-test: an UNBOUND bay under a world-space point (its nag says CLICK, so the footprint must be clickable)
  function unboundBayAt(wp) {
    if (!geo || !geo.props) return null;
    for (const p of geo.props) {
      if (p.t !== 'bay' || p.agentId) continue;
      const x0 = p.x * T, y0 = p.y * T - 10;   // the nag text floats above the crown — keep it clickable too
      const x1 = (p.x + (p.w || 1)) * T, y1 = (p.y + (p.h || 1)) * T + 2;
      if (wp.x >= x0 && wp.x < x1 && wp.y >= y0 && wp.y < y1) return p;
    }
    return null;
  }
  // the hover answer for one belt tile, cached until the next recompile. ok=true → the flow reaches a bound bay.
  function routeTagFor(tx, ty) {
    if (!routingPlan || typeof Pipeline === 'undefined' || !Pipeline.routeFrom) return null;
    const k = tx + ',' + ty;
    if (routeTagCache && routeTagCache[k] !== undefined) return routeTagCache[k];
    const r = Pipeline.routeFrom(routingPlan, tx, ty);
    let tag;
    if (r.agents.length) {
      const names = r.agents.map(a => { const b = bodyForAgent(a); return ((b && b.name) ? String(b.name) : String(a).slice(0, 8)).toUpperCase(); });
      tag = { text: '▸ ' + names.join(' · ') + (r.deadEnd ? ' +DEAD END' : ''), ok: !r.deadEnd };
    }
    else if (r.outbox) tag = { text: '▸ OUTBOX — SHIPS OUT', ok: !r.deadEnd };   // a pure outbound lane is a WORKING lane
    else if (r.unbound) tag = { text: '▸ STEP — PICK AGENT', ok: false };
    else tag = { text: '▸ DEAD END', ok: false };
    (routeTagCache = routeTagCache || {})[k] = tag;
    return tag;
  }
  // amber (warn) / red (blocker) corner brackets + a one-line instruction over the broken piece, gently pulsing
  // label collision (2026-07-11): neighboring nags on one row — or two nags on the SAME prop (e.g.
  // BAY_NOT_FED + NO COMPUTE) — used to print on a shared baseline and mash into garble. Each label
  // claims a bounded box. Overview aggregates by room; selection reveals full detail.
  // Pure layout: low zoom aggregates actual findings; selection retains their exact
  // wording. Bounds are a real room rectangle intersected with the visible canvas.
  function layoutRoutingNagLabels(nags, options) {
    const { tile, zoom, viewport, containerFor, selected, measure } = options;
    const groups = new Map(), result = [], pad = 2, line = 9;
    const intersect = (a, b) => ({ x: Math.max(a.x, b.x), y: Math.max(a.y, b.y),
      w: Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x),
      h: Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) });
    const overlap = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
    const fitText = (text, width) => {
      const chars = Array.from(text);
      if (measure(text) <= width) return text;
      while (chars.length && measure(chars.join('') + '…') > width) chars.pop();
      return measure('…') <= width ? chars.join('') + '…' : '';
    };
    for (const n of nags) {
      const prop = { x: n.x * tile, y: n.y * tile, w: n.w * tile, h: n.h * tile };
      if (!overlap(prop, viewport)) continue;
      const key = n.x + ',' + n.y, detail = key === selected;
      const room = containerFor(n) || prop;
      const bounds = intersect(room, viewport);
      const groupKey = detail ? 'selected:' + key : zoom < 1.5 ? JSON.stringify(room) : key;
      let group = groups.get(groupKey);
      if (!group) groups.set(groupKey, group = { nags: [], prop, bounds, detail });
      group.nags.push(n);
    }
    // Reserve selected detail first. It may use the available screen when a tiny
    // prop/room cannot contain its full instruction; other labels stay on deck.
    for (const g of [...groups.values()].sort((a, b) => Number(b.detail) - Number(a.detail))) {
      const bounds = g.detail ? viewport : g.bounds;
      const unit = g.detail ? Math.max(1, 1.5 / zoom) : 1;
      const rowHeight = line * unit, padding = pad * unit;
      const widthOf = text => measure(text) * unit;
      if (bounds.w < 12 || bounds.h < rowHeight + padding * 2) continue;
      const maxWidth = Math.min(bounds.w - padding * 2, g.detail ? 240 / zoom : zoom < 1.5 ? 80 : 96);
      if (maxWidth < widthOf('M')) continue;
      let lines;
      if (g.detail) {
        lines = [];
        for (const n of g.nags) {
          let row = '';
          // Character wrapping also handles user-authored roles without spaces.
          for (const char of Array.from(n.label)) {
            if (row && widthOf(row + char) > maxWidth) { lines.push(row); row = ''; }
            row += char;
          }
          if (row) lines.push(row);
        }
      } else {
        const text = zoom < 1.5 ? g.nags.length + (g.nags.length === 1 ? ' ISSUE' : ' ISSUES')
          : g.nags[0].label.split(' — ')[0] + (g.nags.length > 1 ? ' +' + (g.nags.length - 1) : '');
        lines = [fitText(text, maxWidth)];
      }
      const capacity = Math.max(1, Math.floor((bounds.h - padding * 2) / rowHeight));
      // Extreme authored descriptions keep their full text in the existing BUILD MODE
      // selection card. The on-canvas detail explicitly indicates truncation.
      if (lines.length > capacity) lines = lines.slice(0, capacity - 1).concat([fitText('… SELECT IN BUILD MODE', maxWidth / unit)]);
      const w = Math.min(bounds.w, Math.max(...lines.map(widthOf)) + padding * 2), h = lines.length * rowHeight + padding * 2;
      const x = Math.max(bounds.x, Math.min(bounds.x + bounds.w - w, g.prop.x + g.prop.w / 2 - w / 2));
      let y = Math.max(bounds.y, Math.min(bounds.y + bounds.h - h, g.prop.y - h - 2));
      let box = { x, y, w, h };
      if (result.some(b => overlap(box, b))) {
        let found = false;
        for (y = bounds.y; y + h <= bounds.y + bounds.h; y += rowHeight + 1) {
          box = { x, y, w, h };
          if (!result.some(b => overlap(box, b))) { found = true; break; }
        }
        if (!found) continue; // the prop's warning brackets remain, even in a full room
      }
      result.push({ ...box, lines, font: 8 * unit, padding, rowHeight, detail: g.detail, count: g.nags.length, warn: g.nags.every(n => n.warn) });
    }
    return result;
  }
  function drawRoutingNags(now) {
    if (!routingNags || !routingNags.length) { nagLabelBoxes = []; return; }
    const pulse = 0.55 + 0.35 * Math.sin(now / 280);
    for (const n of routingNags) {
      const X = n.x * T, Y = n.y * T, Wd = n.w * T, Hd = n.h * T;
      const col = n.warn ? '#ffbe3c' : '#ff5046';
      const L = Math.max(3, Math.floor(T / 3));
      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.strokeStyle = col; ctx.lineWidth = 1;
      ctx.beginPath();   // corner brackets, not a full box — a machinery callout, not a selection
      ctx.moveTo(X + .5, Y + .5 + L); ctx.lineTo(X + .5, Y + .5); ctx.lineTo(X + .5 + L, Y + .5);
      ctx.moveTo(X + Wd - .5 - L, Y + .5); ctx.lineTo(X + Wd - .5, Y + .5); ctx.lineTo(X + Wd - .5, Y + .5 + L);
      ctx.moveTo(X + .5, Y + Hd - .5 - L); ctx.lineTo(X + .5, Y + Hd - .5); ctx.lineTo(X + .5 + L, Y + Hd - .5);
      ctx.moveTo(X + Wd - .5, Y + Hd - .5 - L); ctx.lineTo(X + Wd - .5, Y + Hd - .5); ctx.lineTo(X + Wd - .5 - L, Y + Hd - .5);
      ctx.stroke();
      ctx.restore();
    }
    ctx.save();
    ctx.font = NAG_FONT; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    const viewport = { x: (4 - panX) / scale, y: (4 - panY) / scale,
      w: Math.max(0, (cv.width - 8) / scale), h: Math.max(0, (cv.height - 8) / scale) };
    const labels = layoutRoutingNagLabels(routingNags, {
      tile: T, zoom: scale / (window.devicePixelRatio || 1), viewport, selected: selectedRoutingTile,
      measure: text => ctx.measureText(text).width,
      containerFor: n => {
        const id = roomOfLocalTile(n.x, n.y), room = id && station.roomById && station.roomById(id);
        const ox = geo.origin.tx, oy = geo.origin.ty;
        const r = room && room.rects.find(r => n.x + ox >= r.x1 && n.x + ox <= r.x2 && n.y + oy >= r.y1 && n.y + oy <= r.y2);
        return r ? { x: (r.x1 - ox) * T + 2, y: (r.y1 - oy) * T + 2,
          w: (r.x2 - r.x1 + 1) * T - 4, h: (r.y2 - r.y1 + 1) * T - 4 } : null;
      }
    });
    nagLabelBoxes = labels.map(b => ({ x: b.x, y: b.y, w: b.w, h: b.h }));
    for (const box of labels) {
      ctx.shadowBlur = 0; ctx.fillStyle = '#111812'; ctx.fillRect(box.x, box.y, box.w, box.h);
      ctx.fillStyle = box.warn ? '#ffbe3c' : '#ff5046'; ctx.shadowColor = ctx.fillStyle; ctx.shadowBlur = 2;
      ctx.font = box.font + "px 'VT323','Courier New',monospace";
      box.lines.forEach((text, i) => ctx.fillText(text, box.x + box.padding, box.y + box.padding + i * box.rowHeight));
    }
    ctx.restore();
  }
  // the hover-glance tag over a clickable OUTBOX: names what the stacked boxes ARE and what the click does (the
  // 2026-07-16 confusion: "boxes showing output but I can't see it"). THIS chute's line only (10-03): its own waiting
  // results, else its line's results; a chute on no line says so. A glance, never a window (hover law).
  function drawOutboxHoverTag(now) {
    if (!hoverOutbox) return;
    const onLine = !!(routingPlan && routingPlan.lineOfProp && routingPlan.lineOfProp[hoverOutbox.id]);
    const n = onLine ? (outboxCrateMap()[hoverOutbox.id] | 0) : 0;
    const text = !onLine ? 'NOT ON A WORKFLOW' : n > 0 ? (n + ' TO REVIEW — CLICK') : 'THIS LINE’S RESULTS — CLICK';
    ctx.save();
    ctx.font = NAG_FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.shadowBlur = 3; ctx.shadowColor = n > 0 ? '#ffd88a' : '#62ff9e';
    ctx.fillStyle = n > 0 ? '#ffe9bd' : '#9adcb0';
    ctx.fillText(text, (hoverOutbox.x + (hoverOutbox.w || 1) / 2) * T, hoverOutbox.y * T - 40);
    ctx.restore();
  }
  /* ORG P33 — STARTER-ROOM MACHINES SHOW WHAT THEY ARE. On a station where every object is a capability, the first room's
     INTEL CAB / SERVER CART / DISH / WORKBENCH / STUDIO were silent to the cursor. Hovering any capability prop now raises a
     GLANCE nameplate — its catalog label and the one power word it grants (WorldModel.grantLabelForProp, the same owned
     source the BUILD palette and placement toast read), e.g. 'INTEL CAB · FILES'. A glance only: no window, no new click
     (what a click does is Andrew's open pick). Workstations and plugin terminals keep their own click + glance. */
  function capPropAt(wp) {
    if (!geo || !geo.props || typeof WorldModel === 'undefined' || !WorldModel.grantLabelForProp) return null;
    for (const p of geo.props) {
      const cap = station && station.capForProp ? station.capForProp(p.t) : null;
      if (!cap || cap === 'plugin' || (cap === 'computer' && p.agentId && bodyForAgent(p.agentId))) continue;   // an occupied desk opens its DESK SCREEN; a plugin terminal its window
      const x0 = p.x * T, y0 = p.y * T - 6;
      const x1 = (p.x + (p.w || 1)) * T, y1 = (p.y + (p.h || 1)) * T + 4;
      if (!(wp.x >= x0 && wp.x < x1 && wp.y >= y0 && wp.y < y1)) continue;
      const spec = (typeof PropSprites !== 'undefined' && PropSprites.spec) ? PropSprites.spec(p.t) : null;
      const label = spec && spec.label ? String(spec.label) : '';
      const grant = WorldModel.grantLabelForProp(p.t);
      if (!label || !grant) continue;   // never a hardcoded name: no catalog label = no plate
      return { p, text: label.toUpperCase() + ' · ' + String(grant).toUpperCase() };
    }
    return null;
  }
  function drawCapHoverTag(now) {
    if (!hoverCap || hoverAgent) return;
    const p = hoverCap.p;
    ctx.save();
    ctx.font = NAG_FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    const cx = (p.x + (p.w || 1) / 2) * T, ty = p.y * T - 8, tw = ctx.measureText(hoverCap.text).width, pad = 3;
    // a small dark plate behind the letters (the AWAITING tag's idiom) so the name never crosses busy sprite pixels
    ctx.globalAlpha = 0.78; ctx.fillStyle = '#04100a';
    ctx.fillRect(Math.round(cx - tw / 2 - pad), Math.round(ty - 7), Math.round(tw + pad * 2), 9);
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 3; ctx.shadowColor = '#62ff9e';
    ctx.fillStyle = '#9adcb0';
    ctx.fillText(hoverCap.text, cx, ty);
    ctx.restore();
  }
  // the hover-glance route tag over the belt tile under the cursor (green = flows to a bound bay, amber = doesn't)
  function drawBeltHoverTag(now) {
    if (!hoverBeltTile) return;
    const tag = routeTagFor(hoverBeltTile.x, hoverBeltTile.y);
    if (!tag) return;
    ctx.save();
    ctx.font = NAG_FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.shadowBlur = 3; ctx.shadowColor = tag.ok ? '#62ff9e' : '#ffbe3c';
    ctx.fillStyle = tag.ok ? '#9adcb0' : '#ffd9a3';
    ctx.fillText(tag.text, (hoverBeltTile.x + 0.5) * T, hoverBeltTile.y * T - 4);
    ctx.restore();
  }
  function setOnMissionBoard(fn) { onMissionBoard = fn; }   // G1b: click a placed MISSION BOARD → open the quest log
  function setOnTrophyCase(fn) { onTrophyCase = fn; }   // G3b: click a placed TROPHY CASE → open the trophy surface
  function setOnPluginTerminal(fn) { onPluginTerminal = fn; }   // click a placed PLUGIN TERMINAL → that plugin's window (or why not)
  function setOnGear(fn) { onGear = fn; }   // STATION GEAR: click an empty desk or a capability prop → the window about it (floorgear.js)
  let focusRoomId = null, onRoomClick = null; function setOnRoomClick(fn) { onRoomClick = fn; }
  function setFocusRoom(rid, opts) { focusRoomId = rid || null; if (!opts || opts.pan === false) return; if (!focusRoomId) { camLerp = null; camLock = null; camUserAt = performance.now(); refit(); return; } const tgt = (typeof RoomScope !== 'undefined' && RoomScope.roomCamTarget) ? RoomScope.roomCamTarget(geo, cv, T, clampz, MINZ, MAXZ, focusRoomId) : null; if (tgt) { camLock = null; camLerp = tgt; } }
  function setOnDesk(fn) { onDesk = fn; }   // DESK SCREEN: click an agent's workstation → that agent's live work (deskscreen.js)
  // G2.3 — the live uncollected-crate count (ReturnStore's pending ledger); 0 when the store isn't loaded (headless tests).
  function returnCrates() {
    try { return (typeof ReturnStore !== 'undefined' && ReturnStore.pendingCount) ? (ReturnStore.pendingCount() | 0) : 0; } catch (_) { return 0; }
  }
  /* PER-OUTBOX CRATES (Andrew 10-03: an OUTBOX shows only ITS conveyor's output). A pending row belongs to a line only
     when a line-job record PROVES it: the row's run stream is a job sent down that line (/api/line-jobs streamId → line).
     Routines, chats and while-away runs are no conveyor's output — they wait in DELIVERABLES › TO REVIEW, never on a
     chute. Memoized on (ledger revision, stream join, plan) so the per-frame read stays cheap: the revision moves on every
     ReturnStore write (perf, 2026-10-20 — the pending COUNT it used to key on cost a ledger hydrate per frame, and a
     resolve plus a fold between two frames kept the count and left a crate on the old line's chute). A store without
     revision() keys on the count, as before. */
  function returnRevision() {
    try { return (typeof ReturnStore !== 'undefined' && ReturnStore.revision) ? ReturnStore.revision() : undefined; } catch (_) { return undefined; }
  }
  let lineJobStream = {};   // job streamId -> line key, from the server's line-job records (refreshed with the line plates)
  let crateMemo = null, crateKey = null;
  function outboxCrateMap() {
    const n = returnCrates(), rev = returnRevision(), key = [rev, rev === undefined ? n : 0, lineJobStream, routingPlan];
    if (crateKey && crateKey.every((v, i) => v === key[i])) return crateMemo;
    const by = {}, outOf = {};
    try {
      if (n > 0 && routingPlan && routingPlan.lineOfProp && geo && geo.props) {
        for (const p of geo.props) if (p.t === 'outbox') { const l = routingPlan.lineOfProp[p.id]; if (l && !outOf[l]) outOf[l] = p.id; }
        for (const r of ReturnStore.pendingRows()) {
          const l = r && r.streamId ? lineJobStream[r.streamId] : null, ob = l ? outOf[l] : null;
          if (ob) by[ob] = (by[ob] | 0) + 1;
        }
      }
    } catch (_) {}
    crateMemo = by; crateKey = key;
    return by;
  }
  function pollLineJobStreams() {
    try {
      fetch(apiUrl('/api/line-jobs?limit=100'), { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(j => {
          if (!j || !Array.isArray(j.jobs)) return;   // no answer — keep the last known join
          const m = {};
          for (const x of j.jobs) if (x && x.streamId && x.line) m[x.streamId] = x.line;
          lineJobStream = m;
          motionWake();   // STILL: a crate joined to its chute is drawn there on the next vsync
        }).catch(() => {});
    } catch (_) {}
  }
  // hit-test: the OUTBOX chute under a world-space point — ALWAYS clickable while placed: the click opens THIS
  // OUTBOX's own line in WORKFLOWS (its newest result, its last jobs — 10-03), and an OUTBOX on no line says so,
  // so the affordance is never dead, mirroring the MISSION BOARD. The stacks spill above AND below the footprint, so the box extends both ways.
  function outboxAt(wp) {
    if (!geo || !geo.props) return null;
    for (const p of geo.props) {
      if (p.t !== 'outbox') continue;
      const x0 = p.x * T, y0 = p.y * T - 34;
      const yBot = (p.y + (p.h || 1)) * T;
      const x1 = (p.x + (p.w || 1)) * T, y1 = yBot + 12;
      // the SHIPPED pallet draws WIDER than the chute (4 crate columns ≈ 42px vs a 24px footprint) and
      // sits below it — clicking an outer crate used to be a dead click. Below the bottom edge the hit
      // box widens to the pallet's real span; above it stays the footprint so a neighbouring bay/board
      // click is never shadowed.
      const pad = wp.y >= yBot ? 12 : 0;
      if (wp.x >= x0 - pad && wp.x < x1 + pad && wp.y >= y0 && wp.y < y1) return p;
    }
    return null;
  }
  /* ---------- G1b MISSION BOARD: the quest log's body ----------
     missionPinCounts — the board's truthful readout, recomputed at most once a second (the projection walk
     is too heavy for every frame): [how many quests are OPEN in the visible log, whether a station-gap
     fix-it is among them]. Zeroes when the quest stores aren't loaded (headless tests / title screen). */
  let mpAt = -1e9, mpOpen = 0, mpHot = false, mpJam = false, mpProp = 0;
  function missionPinCounts(t) {
    if (t - mpAt > 1000) {
      mpAt = t;
      try {
        const v = (typeof QuestStore !== 'undefined' && QuestStore.view) ? QuestStore.view() : null;
        const all = (v && Array.isArray(v.quests)) ? v.quests : [];
        const vis = (typeof QuestStateStore !== 'undefined' && QuestStateStore.visible) ? QuestStateStore.visible(all) : all;
        mpOpen = vis.filter(q => q && q.status !== 'done').length;
        mpHot = (typeof StationQuestStore !== 'undefined' && StationQuestStore.openCount) ? StationQuestStore.openCount() > 0 : false;
        // G1c: a repeatedly-skipped routine reads as a JAM — an amber stub pins on the board (pure Factorio).
        mpJam = (typeof MaintQuestStore !== 'undefined' && MaintQuestStore.jammedJobs) ? (MaintQuestStore.jammedJobs().length > 0) : false;
        // G4 feature 2: pending autojob PROPOSAL cards the agent pinned to the board.
        mpProp = (typeof AutoJobStore !== 'undefined' && AutoJobStore.pendingCount) ? AutoJobStore.pendingCount() : 0;
      } catch (_) { mpOpen = 0; mpHot = false; mpJam = false; mpProp = 0; }
    }
    return [mpOpen, mpHot, mpJam, mpProp];
  }
  // hit-test: a placed MISSION BOARD under a world-space point. Always clickable while placed — the click
  // opens the QUEST LOG, which always has content, so the affordance is never dead (unlike the OUTBOX,
  // whose click needs crates). The wall lugs + casing spill above the footprint; extend the box up.
  function missionBoardAt(wp) {
    if (!geo || !geo.props) return null;
    for (const p of geo.props) {
      if (p.t !== 'missionboard') continue;
      const x0 = p.x * T, y0 = p.y * T - 6;
      const x1 = (p.x + (p.w || 1)) * T, y1 = (p.y + (p.h || 1)) * T + 4;
      if (wp.x >= x0 && wp.x < x1 && wp.y >= y0 && wp.y < y1) return p;
    }
    return null;
  }
  /* ---------- G3b TROPHY CASE: the station's achievements made permanent ----------
     trophyCount — the case's truthful readout, recomputed at most once a second (the trophy walk is heavy):
     how many REAL trophies are earned (completed quests + earned milestones, via the Trophies projection over
     the live quest view + durable QuestState memory). Zero when the surface isn't loaded (headless / title). */
  let tcAt = -1e9, tcWon = 0;
  function trophyCount(t) {
    if (t - tcAt > 1000) {
      tcAt = t;
      try {
        const v = (typeof QuestStore !== 'undefined' && QuestStore.view) ? QuestStore.view() : null;
        const quests = (v && Array.isArray(v.quests)) ? v.quests : [];
        const stateOf = (typeof QuestStateStore !== 'undefined' && QuestStateStore.stateOf) ? (id => QuestStateStore.stateOf(id)) : (() => null);
        const surf = (typeof Trophies !== 'undefined' && Trophies.build) ? Trophies.build({ quests, stateOf }) : null;
        tcWon = surf ? surf.earned : quests.filter(q => q && q.status === 'done').length;
      } catch (_) { tcWon = 0; }
    }
    return tcWon;
  }
  // Screen and terminal hit tests include raised artwork.
  function pluginTerminalAt(wp) {
    if (!geo || !geo.props) return null;
    for (const p of geo.props) {
      if (p.t !== 'plugin_terminal') continue;
      const x0 = p.x * T, y0 = p.y * T - 2;
      const x1 = (p.x + (p.w || 1)) * T, y1 = (p.y + (p.h || 2)) * T + 4;
      if (wp.x >= x0 && wp.x < x1 && wp.y >= y0 && wp.y < y1) return p;
    }
    return null;
  }
  function trophyCaseAt(wp) {
    if (!geo || !geo.props) return null;
    for (const p of geo.props) {
      if (p.t !== 'trophycase') continue;
      const x0 = p.x * T, y0 = p.y * T - 2;
      const x1 = (p.x + (p.w || 1)) * T, y1 = (p.y + (p.h || 1)) * T + 4;
      if (wp.x >= x0 && wp.x < x1 && wp.y >= y0 && wp.y < y1) return p;
    }
    return null;
  }
  // Resolve the visible desk sign, then a staffed computer or the hero's fallback monitor.
  function deskAt(wp) {
    if (!geo || !geo.props) return null;
    const sign = overlaysOn && typeof RoomScope !== 'undefined' && RoomScope.deskSignAt?.(wp, geo, focusRoomId);
    if (sign && bodyForAgent(sign.agentId)) return { agentId: sign.agentId, propId: sign.id };
    const inside = (x, y, w, h, above) => wp.x >= x * T && wp.x < (x + w) * T && wp.y >= y * T - above && wp.y < (y + h) * T + 2;
    for (const p of geo.props) {
      if (!p.agentId || (!p.deskId && !isWorkstationProp(p.t)) || !bodyForAgent(p.agentId)) continue;
      const s = specOf(p.t) || {};
      const above = p.deskId && typeof WorkstationArt !== 'undefined' ? p.y * T - WorkstationArt.nameBox(p, T).top + 3.5 : 8;
      if (inside(p.x, p.y, p.w || s.w || 1, p.h || s.h || 1, above)) return { agentId: p.agentId, propId: p.deskId || p.id };
    }
    return agent && desk && !deskPropId && inside(desk.tx, desk.ty, desk.w, desk.h, 6) ? { agentId: agent.id, propId: null } : null;
  }
  // hit-test: the arcade cabinet prop under a world-space point (null if none). The cabinet
  // art spills a few px below its tile footprint, so extend the box down to keep it clickable.
  function arcadeAt(wp) {
    if (!geo || !geo.props) return null;
    for (const p of geo.props) {
      const s = specOf(p.t);
      if (!s || !s.use || s.use.kind !== 'arcade') continue;
      const x0 = p.x * T, y0 = p.y * T - 2;
      const x1 = (p.x + (p.w || s.w || 1)) * T, y1 = (p.y + (p.h || s.h || 1)) * T + 8;
      if (wp.x >= x0 && wp.x < x1 && wp.y >= y0 && wp.y < y1) return p;
    }
    return null;
  }

  /* ---------- work-item pipeline: the conveyor carries REAL inbound work to the agent ----------
     A real admitted message (Telegram) arrives over the SSE bridge as `workitem.placed`; we drop a
     box at the INTAKE prop so it rides the player-laid belts to the desk. Pure visualization — if no
     INTAKE/belt path exists, nothing rides (the sidecar already ran the work either way). */
  const chanQueues = new Map();   // queueId -> depth (from queue.status) — drives the backpressure HUD
  const serverLit = new Set();    // agentIds lit by an AUTONOMOUS run (cron/channel) — its run.end clears them
  /* ---------- per-agent ACTIVITY HEAT (G0.3) ----------
     A truthful "how hard is this run streaming RIGHT NOW" scalar per agent: every real agent.token /
     agent.tool_call bumps it, and it decays exponentially (~2s time-constant) between bumps — so a
     hot-streaming run burns visibly brighter at the desk than a stalled one, with zero invented signal.
     Read lazily (decay computed at read time) so an idle map entry costs nothing per frame. */
  const heatByAgent = new Map();  // agentId -> { v, at } (v = heat at time `at`; decays exp(-(now-at)/TAU))
  const HEAT_TAU = 2000;
  function heatBump(aid, inc) {
    const id = aid || (agent && agent.id) || 'agent';
    const now = (typeof performance !== 'undefined') ? performance.now() : fnow;
    const h = heatByAgent.get(id);
    const v = h ? h.v * Math.exp(-(now - h.at) / HEAT_TAU) : 0;
    heatByAgent.set(id, { v: Math.min(1, v + inc), at: now });
  }
  function heatFor(aid) {
    const h = heatByAgent.get(aid || (agent && agent.id) || 'agent');
    if (!h) return 0;
    const v = h.v * Math.exp(-(fnow - h.at) / HEAT_TAU);
    return v < 0.01 ? 0 : v;
  }
  /* ---------- honest desk activity (G0.2): two truth sources, never conflated ----------
     deskProg — a REAL task-progress fraction, if some producer published one on the 'task' bus event
     (t.prog/t.dur — the crew-task sim's contract). The strip renders ONLY from this map; a live
     harness run publishes no fraction and so gets NO bar — it shows elapsed time + heat instead.
     runStartByAgent — when each agent's live run actually started (agent.run.start/end), driving the
     tiny elapsed-time tag at the desk. Time is knowable; percent is not; we show exactly what is. */
  const deskProg = new Map();        // agentId -> 0..1 (real published fraction only)
  const runStartByAgent = new Map(); // agentId -> performance.now() at agent.run.start
  const deskProgFor = aid => deskProg.has(aid) ? deskProg.get(aid) : null;
  /* ---------- Lane E2 — paired-state TTLs (the second net under reconnect reconciliation) ----------
     A run clock / work pose / await-prompt is asserted off a START event and cleared off its matching END event.
     If the END event is LOST (sidecar crash mid-run, a dropped SSE frame), the frontend would assert "RUN 47:12"
     forever — the app lying about state. As an independent net, every reinforcing event (run.start/token/tool_call)
     stamps a last-seen time; a once-per-second sweep degrades any paired state with no reinforcement for its TTL to
     cleared/unknown rather than asserted-forever. Kept cheap: one Map of timestamps, swept once per second (never
     per-frame). Reconnect reconciliation (snapshot fetch, below) is the PRIMARY correction; this TTL is the
     belt-and-suspenders that also covers the no-snapshot-endpoint case. */
  const runLastSeenByAgent = new Map();          // agentId -> performance.now() of the last reinforcing run event
  const RUN_TTL_MS = 300000;                     // 5m of NO token/tool/start event ⇒ the run clock degrades to unknown
  const AWAIT_TTL_MS = 660000;                   // consent max (600s) + grace ⇒ a stuck await clears if its response was lost
  let awaitStampAt = 0;                           // performance.now() when the current awaitPrompt was last reinforced
  function stampRun(aid, rid) {
    if (!aid) return;
    const now = (typeof performance !== 'undefined') ? performance.now() : fnow;
    runLastSeenByAgent.set(aid, now);
    // per-RUN reinforcement: a leaked runId (lost run.end) must go stale on ITS OWN clock — the agent-level
    // stamp above stays fresh as long as ANY run of this agent emits, which used to keep a leaked refcount
    // alive forever on a busy agent (the crew panel then asserted WORKING between every run).
    if (rid) { const s = liveRunsByAgent.get(aid); if (s && s.has(rid)) s.set(rid, now); }
  }
  /* OVERLAP-SAFE RUN REFCOUNT (the black-screen-while-working fix). The work pose, serverLit set and the
     run clock are all AGENT-keyed, but an agent's runs can OVERLAP (a scheduled routine ending while a chat
     run streams, two channel runs, a background workstream). Extinguishing on the FIRST run.end used to
     tear the desk pose + darken the workstation screens of an agent that was still genuinely working — the
     app asserting idle while the harness could prove a live run (truthful-telemetry violation, inverted).
     So every live run registers by runId here, and only the LAST live run's end may extinguish agent-keyed
     state. noteRunEnd is IDEMPOTENT per runId (Set.delete), so every run.end consumer can call it and read
     the remaining count without depending on listener registration order. */
  const liveRunsByAgent = new Map();   // agentId -> Map(runId -> lastSeen ms), every live run regardless of trigger
  /* SNAPSHOT/EVENT RACE NET: a /api/state/snapshot response captured BEFORE a run ended can land AFTER the
     run.end event already cleared it locally. reconcileFromSnapshot would then read that run as an ORPHAN
     (liveRunsByAgent no longer tracks it) and re-light the agent — sat back down, "working…", WORKING badge —
     for up to a full poll interval, for a run the harness already proved finished. Remember locally-observed
     ends briefly so a stale snapshot can never resurrect one. */
  const recentRunEnds = new Map();     // runId -> performance.now() at the locally-observed run.end
  // Covers one full poll cycle (30s) + response latency: long enough that a snapshot ISSUED before the
  // run ended cannot re-light it, short enough that the server's authority resumes on the NEXT poll —
  // a veto that outlives the in-flight window would let one spurious run.end hide a genuinely live run.
  const RECENT_END_TTL_MS = 35000;
  function noteRunStart(aid, rid) { if (!aid || !rid) return; recentRunEnds.delete(rid); let s = liveRunsByAgent.get(aid); if (!s) { s = new Map(); liveRunsByAgent.set(aid, s); } s.set(rid, (typeof performance !== 'undefined') ? performance.now() : fnow); }
  function noteRunEnd(aid, rid) {
    if (typeof operators !== 'undefined' && operators) operators.end(aid, rid);
    if (rid) {
      const now = (typeof performance !== 'undefined') ? performance.now() : fnow;
      recentRunEnds.set(rid, now);
      for (const [k, t] of recentRunEnds) if (now - t > RECENT_END_TTL_MS) recentRunEnds.delete(k);   // cheap prune — the map only ever holds a poll window's worth of ends
    }
    const s = aid ? liveRunsByAgent.get(aid) : null; if (!s) return 0;
    if (rid) s.delete(rid); else s.clear();   // a runId-less end can't be matched — treat it as agent-terminal (old behavior)
    if (!s.size) liveRunsByAgent.delete(aid);
    // the hero's LAST live run ended: no run of it can still be waiting on you, so its AWAITING plate goes now — a STOPPED
    // stream loses its run.end and the station's response, and the plate used to stand over an idle hero until the TTL
    if (!s.size && agent && aid === agent.id && awaitPrompt) clearAwait();
    return s.size;
  }
  // the floor just forgot aid's run (a sweep, a reconcile, a STOP, the last run.end): its activity tag goes, and every summon
  // link to or from it ends (fades home) — so neither can outlive the run it stood for
  function releaseActivity(aid, now) {
    if (!aid) return;
    plateByAgent.delete(aid);
    const t = now || ((typeof performance !== 'undefined') ? performance.now() : fnow);
    for (const L of summonLinks) if (!L.tEnd && (L.toId === aid || (L.fromId || (agent && agent.id)) === aid)) L.tEnd = t;
  }
  // chat.js retires a run whose stream ENDED here (a finished turn, or a STOP whose run.end was lost with the stream)
  function dropRunFromPage(aid, rid) {
    const left = noteRunEnd(aid, rid);
    const leading = summonLinks.some(L => !L.tEnd && (L.fromId || (agent && agent.id)) === aid);
    if (!left && aid) {
      if (leading) for (const L of summonLinks) if (!L.tEnd && (L.fromId || (agent && agent.id)) === aid) L.tEnd = (typeof performance !== 'undefined') ? performance.now() : fnow;
      // the workers it led: the SERVER says whether they still run — ask now (and once more as the cancel cascade lands)
      if (leading && typeof setTimeout === 'function') { setTimeout(fetchSnapshot, 1500); setTimeout(fetchSnapshot, 5000); }
    }
    return left;
  }
  function agentRunsLive(aid) { const s = aid ? liveRunsByAgent.get(aid) : null; return s ? s.size : 0; }
  /* the once-per-second TTL sweep (E2). Degrades paired states whose reinforcing event was lost:
       • a run clock with no token/tool/start event for RUN_TTL_MS ⇒ clear runStartByAgent (+ its work pose,
         glyph, serverLit, and any leftover crew workUntil for that agent) so no eternal RUN clock is asserted.
       • an awaitPrompt with no reinforcement for AWAIT_TTL_MS (consent-max + grace) ⇒ clearAwait(), since a
         lost permission.response would otherwise strand the hero at the wait anchor forever.
     Cheap: iterates only the (usually tiny) live maps, once per second. */
  function sweepStaleStates(now) {
    if (runStartByAgent.size) {
      for (const aid of Array.from(runStartByAgent.keys())) {
        const seen = runLastSeenByAgent.get(aid) || runStartByAgent.get(aid) || 0;
        if (now - seen > RUN_TTL_MS) {
          runStartByAgent.delete(aid); runLastSeenByAgent.delete(aid); releaseActivity(aid, now);
          liveRunsByAgent.delete(aid);                    // a leaked refcount (lost run.end) degrades with the clock
          glyphByAgent.delete(aid);                       // the in-flight tool glyph is just as stale
          if (serverLit.has(aid)) { serverLit.delete(aid); setActivityFor(aid, 'idle'); }   // drop an autonomous body out of the working pose
          const b = bodyForAgent(aid); if (b && b !== agent && b.workUntil) b.workUntil = 0;  // clear a stuck crew work pose
        }
      }
    }
    // per-RUN sweep: a single leaked runId (its run.end lost) on an otherwise BUSY agent never trips the
    // agent-level clock above — its siblings keep runLastSeenByAgent fresh forever. Each tracked run now
    // carries its own last-reinforced stamp; one that has gone RUN_TTL_MS silent is dropped individually.
    // When that empties an agent's set, release the same agent-keyed state the agent-level branch does.
    for (const [aid, s] of Array.from(liveRunsByAgent)) {
      for (const [rid, seen] of Array.from(s)) if (now - seen > RUN_TTL_MS) s.delete(rid);
      if (!s.size) {
        liveRunsByAgent.delete(aid);
        runStartByAgent.delete(aid); runLastSeenByAgent.delete(aid); glyphByAgent.delete(aid); releaseActivity(aid);
        if (serverLit.has(aid)) { serverLit.delete(aid); setActivityFor(aid, 'idle'); }
        const b = bodyForAgent(aid); if (b && b !== agent && b.workUntil) b.workUntil = 0;
      }
    }
    if (typeof operators !== 'undefined' && operators) operators.prune((aid,id) => liveRunsByAgent.get(aid)?.has(id));
    // a serverLit entry whose agent has NO live run and NO run clock is a leftover from an overlap window
    // (the scheduled run ended while a chat run kept the pose; the chat teardown owned the extinguish) — drop it.
    for (const aid of Array.from(serverLit)) if (!agentRunsLive(aid) && !runStartByAgent.has(aid)) serverLit.delete(aid);
    for (const b of crew) if (crewIsAwaiting(b)) for (const [id, p] of Array.from(b.pendingApprovals)) if (now - p.at > AWAIT_TTL_MS) clearCrewAwait(b, id, false);
    if (awaitPrompt && awaitStampAt && (now - awaitStampAt > AWAIT_TTL_MS)) clearAwait();   // a lost permission.response never strands the hero
  }
  /* Lane E2 — reconnect reconciliation (the PRIMARY correction). On every SSE (re)open, ask the sidecar for the
     authoritative live state and rebuild the paired-state maps to match, CLEARING anything the server no longer
     reports (a run that ended during the outage, a prompt already answered). Backend endpoint GET /api/state/snapshot
     MUST be consumed 404/failure-tolerantly: on any non-OK / malformed response we do nothing and lean on the TTL
     net above. The server's real shape (sidecar handleStateSnapshot) is
       { ts, runs:[{runId, agentId, startedAt, source}], prompts:[{runId, agentId, promptId}], summons:[], queues:[] }
     with startedAt in epoch ms — normalizeSnapshot() maps it onto the internal shape below (all fields optional):
       { activeRuns:[{agentId, startedMsAgo?}], pendingPrompts:[{promptId, agentId}], inflightTools:[{agentId, name, callId}],
         serverLitAgents:[agentId] }
     A row the sidecar marks `internal` is the harness's own self-talk (session ideas, a title, a goal plan): live, its
     run.start/run.end never reach the bus, so it never lights the floor — and the snapshot must not either. Read as an
     active run it lit NOVA's CREW card WORKING with a RUN clock after a reload (live walk 10-13); it is not the agent
     working for the Commander (test/internal-run-not-working.test.js). */
  function normalizeSnapshot(snap) {
    if (!snap || typeof snap !== 'object' || snap.activeRuns) return snap;   // already internal-shaped (dbg/test paths)
    if (!Array.isArray(snap.runs) && !Array.isArray(snap.prompts)) return snap;
    const ts = +snap.ts || 0;
    const out = Object.assign({}, snap);
    // the harness's own SELF-TALK (a title, a session recommendation, a judge — row.internal) is never the agent at work:
    // read as an orphan live run it sat NOVA at its desk WORKING with a RUN clock, and its leaked refcount kept NOVA working
    // past a STOP of its real run until the next reconcile (live walk 2026-10-14). HUD mode skips these rows the same way.
    if (Array.isArray(snap.runs)) out.activeRuns = snap.runs.map(r => r && r.agentId && !r.internal ? {
      agentId: r.agentId,
      runId: r.runId || null,
      ...(r.dockId ? {dockId:r.dockId} : {}),
      startedMsAgo: (ts && +r.startedAt) ? Math.max(0, ts - (+r.startedAt)) : 0
    } : null).filter(Boolean);
    if (Array.isArray(snap.prompts)) out.pendingPrompts = snap.prompts;
    return out;
  }
  function reconcileFromSnapshot(snap, atRequest) {
    snap = normalizeSnapshot(snap);
    if (!snap || typeof snap !== 'object') return;
    const now = (typeof performance !== 'undefined') ? performance.now() : fnow;
    // ---- active runs: keep/refresh reported ones, DROP any run clock the server no longer knows about ----
    if (Array.isArray(snap.activeRuns)) {
      const live = new Set(), liveIds = new Set();
      for (const r of snap.activeRuns) {
        if (!r || !r.agentId) continue;
        // A snapshot captured before this run ended still lists it; the locally-observed run.end is the
        // NEWER truth — but only BRIEFLY. The age check lives HERE, at the read (review pass: a bare
        // has() never expired on an idle page, so a spurious early run.end could veto the authoritative
        // snapshot forever — the reconcile exists precisely to let the server correct local drift, and a
        // run the server still reports live after the in-flight window must win again).
        const endedAt = r.runId ? recentRunEnds.get(r.runId) : undefined;
        if (endedAt !== undefined && now - endedAt < RECENT_END_TTL_MS) continue;
        live.add(r.agentId);
        liveIds.add(r.runId);
        if (typeof operators !== 'undefined' && operators) operators.begin(r);
        const startedAgo = Math.max(0, +r.startedMsAgo || 0);
        if (!runStartByAgent.has(r.agentId)) runStartByAgent.set(r.agentId, now - startedAgo);
        // ORPHAN RUN → WORK POSE: the server proves this run live but no local stream ever saw it start
        // (app reloaded mid-run, or the run belongs to another client). Nothing will ever drive this body —
        // chat.js only poses runs it launched, and the schedule/event listener only fires on the live bus
        // event — so the crew panel would honestly say "working at the terminal" over a standing sprite.
        // Light it through the existing autonomous-work channel (serverLit), whose extinguish paths
        // (run.end refcount, TTL sweep, this reconcile's ended-during-outage branch) already release it.
        const tracked = liveRunsByAgent.get(r.agentId);
        const orphan = !!(r.runId && !(tracked && tracked.has(r.runId)));
        noteRunStart(r.agentId, r.runId);   // rebuild the overlap refcount from the authoritative live set
        stampRun(r.agentId, r.runId);
        if (orphan && !serverLit.has(r.agentId)) { serverLit.add(r.agentId); setActivityFor(r.agentId, 'task'); }
      }
      // A poll already in flight when a job started cannot disprove it. The next poll can.
      if (atRequest) for (const [aid, ids] of liveRunsByAgent) for (const id of ids.keys()) {
        if (!atRequest.has(id)) { live.add(aid); liveIds.add(id); }
      }
      if (typeof operators !== 'undefined' && operators) operators.prune((aid,id) => liveIds.has(id));
      // Retire a missed end even if a sibling is still running on another workstation.
      for (const [aid,ids] of liveRunsByAgent) if (live.has(aid)) {
        for (const id of ids.keys()) if (!liveIds.has(id)) ids.delete(id);
      }
      for (const aid of Array.from(runStartByAgent.keys())) if (!live.has(aid)) {   // ended during the outage
        runStartByAgent.delete(aid); runLastSeenByAgent.delete(aid); glyphByAgent.delete(aid); liveRunsByAgent.delete(aid); releaseActivity(aid);
        if (serverLit.has(aid)) { serverLit.delete(aid); setActivityFor(aid, 'idle'); }
        const b = bodyForAgent(aid); if (b && b !== agent && b.workUntil) b.workUntil = 0;
      }
      if (!snap.activeRuns.some(r => r && r.agentId && !r.runId)) {
        const w = lineWatch(); if (w) w.reconcileLive([...liveIds], now, 15000);   // LINE WATCH
      }
    }
    // ---- inflight tool glyphs: authoritative rebuild ----
    if (Array.isArray(snap.inflightTools)) {
      const liveTool = new Set();
      for (const t of snap.inflightTools) { if (t && t.agentId && t.name) { glyphByAgent.set(t.agentId, { name: t.name, callId: t.callId || null }); liveTool.add(t.agentId); } }
      for (const aid of Array.from(glyphByAgent.keys())) if (!liveTool.has(aid)) glyphByAgent.delete(aid);
    }
    // ---- serverLit (autonomous run pose): reconcile to the reported set ----
    if (Array.isArray(snap.serverLitAgents)) {
      const want = new Set(snap.serverLitAgents.filter(Boolean));
      for (const aid of Array.from(serverLit)) if (!want.has(aid)) { serverLit.delete(aid); setActivityFor(aid, 'idle'); }
      for (const aid of want) if (!serverLit.has(aid)) { serverLit.add(aid); setActivityFor(aid, 'task'); }
    }
    // ---- pending permission prompt: enter it if the server still has one for the hero, else clear a stale await ----
    if ('pendingPrompts' in snap) {
      const prompts = Array.isArray(snap.pendingPrompts) ? snap.pendingPrompts : [];
      reconcileCrewAwaits(prompts);
      const mine = prompts.find(p => p && (!p.agentId || (agent && p.agentId === agent.id)));
      if (mine) enterAwait({ promptId: mine.promptId || '', agentId: mine.agentId || (agent && agent.id), question: mine.tool === 'brief.ask' });
      else if (awaitPrompt) clearAwait();   // the prompt was answered during the outage
    }
    // ---- delegation window: the server no longer reports an open dispatch we tracked ----
    if (Array.isArray(snap.activeRuns)) {
      // if no reported run belongs to the tracked delegate lead, the delegation window is stale
      if (delegateLead && !snap.activeRuns.some(r => r && r.agentId === delegateLead)) { delegateLead = null; delegateCall = null; }
    }
  }
  /* ---------- desk DISTRESS flash (G0.4 capdenied / G0.8 run-error) ----------
     A brief red warning strobe over the acting agent's desk when its run genuinely dies — the floor's
     honest "something just went wrong HERE" beat. Additive light over the entities (drawn with the
     glow pass); goes steady (no strobe) under prefers-reduced-motion, like every other pulse. */
  const deskFlash = new Map();       // agentId -> { at, color }
  const FLASH_MS = 950;
  function flashDesk(aid, color) {
    const id = aid || (agent && agent.id) || 'agent';
    deskFlash.set(id, { at: (typeof performance !== 'undefined') ? performance.now() : fnow, color: color || '#ff4a3d' });
  }
  function drawDeskFlashes(now) {
    if (!deskFlash.size) return;
    for (const [aid, f] of deskFlash) {
      const k = 1 - (now - f.at) / FLASH_MS;
      if (k <= 0) { deskFlash.delete(aid); continue; }
      // the desk rect (placed workstation / the hero's synthetic desk), else the body's own spot
      let x, y, w, h;
      const b = bodyForAgent(aid), dp = deskPropFor(aid);
      if (dp) { x = dp.x * T; y = dp.y * T; w = (dp.w || 1) * T; h = (dp.h || 1) * T; }
      else if (b === agent && desk) { x = desk.tx * T; y = desk.ty * T; w = desk.w * T; h = desk.h * T; }
      else if (b) { x = b.px - 8; y = b.py - 14; w = 16; h = 16; }
      else { deskFlash.delete(aid); continue; }
      const strobe = reduceMotion() ? 0.8 : ((Math.floor((now - f.at) / 130) % 2 === 0) ? 1 : 0.45);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.38 * k * strobe;
      ctx.fillStyle = f.color; ctx.fillRect(x - 3, y - 6, w + 6, h + 9);
      ctx.globalAlpha = 0.7 * k * strobe;
      ctx.strokeStyle = f.color; ctx.lineWidth = 1; ctx.strokeRect(x - 3.5, y - 6.5, w + 7, h + 10);
      ctx.restore();
    }
  }
  let bridged = false, lastOutboxFlash = -1e9;
  // N1/N2/N3: the channel SSE stream + the connector poll are "opened once" but used to be NEVER released —
  // after a DISCONNECT they kept polling /api/connectors every 5s and the EventSource self-reconnected forever
  // from the title screen. Hoisted here so pauseBridge() (on disconnect) can release them and resumeBridge()
  // (on re-entry) can re-arm them. The U.bus.on(...) subscriptions stay put (idempotent under `bridged`).
  // E6f — API base consistency: the SSE bridge already prefixes window.__STARNET_API__ (the sidecar's loopback
  // origin) so it resolves in the desktop build, where the page origin is the Tauri asset host, NOT the sidecar.
  // Bare /api/* fetches (routing POST, connectors poll) skipped that prefix and would hit the wrong origin there.
  // apiUrl() is the single source of truth so all three use the same base. (Auth token is attached by harness.js's
  // window.fetch monkey-patch for /api/ URLs; the SSE path can't send a header so it presents a single-use ApiTicket.sseUrl ticket.)
  function apiBase() { return (typeof window !== 'undefined' && window.__STARNET_API__) ? window.__STARNET_API__ : ''; }
  function apiUrl(path) { return apiBase() + path; }
  let chanES = null, connPollTimer = null, connPollFn = null, connOpenFn = null, bridgePaused = false;
  let bridgeCursor = '', bridgeRecovering = false;
  let spotifyPollTimer = null, spotifyPollFn = null;   // JUKEBOX dead-vs-live poll (shares the bridge pause/resume lifecycle)
  // LINK-DOWN HONESTY (Lane E1): the live station telemetry (queue gauges, run clocks) is only truthful while
  // the SSE bridge is actually delivering events. Track the last DATA event's wall-clock and the socket's
  // readyState so a dead/stalled link renders an honest degraded state instead of freezing the last-known truth.
  // The server sends a keep-alive COMMENT (`: ka`) every 25s (see index.js handleChannelEvents) — comment lines
  // do NOT surface to EventSource.onmessage, so a healthy-but-quiet stream can legitimately look silent for up to
  // 25s. LINK_STALE_MS sits comfortably above that so a quiet stream is never mislabelled down; the readyState
  // check is the primary, fast signal (a truly dropped socket flips to CONNECTING/CLOSED within the retry window).
  let lastSseEventAt = 0;              // performance.now() of the last DATA frame actually received over chanES
  const LINK_STALE_MS = 40000;         // 40s: keep-alive is 25s; only flag stale well beyond one missed keep-alive
  // link is DOWN when the bridge is meant to be live (not deliberately paused to the title screen) and EITHER the
  // socket is not OPEN, OR it has gone stale (no data for > LINK_STALE_MS AND not currently OPEN). Never "down"
  // when bridgePaused (the user disconnected on purpose) or before the bridge was ever opened (no chanES yet AND
  // never stamped) — an un-opened bridge shows nothing rather than a false alarm.
  function linkDown(now) {
    if (bridgePaused) return false;                                   // deliberately disconnected — not a fault
    if (!bridged) return false;                                       // bridge never set up yet (pre-entry)
    if (bridgeRecovering) return true;                                // bytes alone do not prove recovered state
    const open = !!(chanES && typeof EventSource !== 'undefined' && chanES.readyState === EventSource.OPEN);
    if (!open) return true;                                           // socket missing / connecting / closed → down
    if (lastSseEventAt && (now - lastSseEventAt) > LINK_STALE_MS) return true;   // half-open: bytes stopped flowing
    return false;
  }
  function pauseBridge() {
    bridgePaused = true;
    if (connPollTimer) { if (connPollTimer.stop) connPollTimer.stop(); else clearInterval(connPollTimer); connPollTimer = null; }   // a PollGate loop or a bare interval
    if (spotifyPollTimer) { if (spotifyPollTimer.stop) spotifyPollTimer.stop(); else clearInterval(spotifyPollTimer); spotifyPollTimer = null; }
    if (chanES) { try { chanES.close(); } catch (_) {} chanES = null; }
  }
  // E1: the ONE public read of the SSE bridge health — the SAME predicate the canvas dims its live
  // telemetry with (linkStaleDim). Chrome instruments outside world.js (topbar #sig / #status-pill,
  // widget rail, model dock) read this so a dead sidecar reads as down everywhere, not just on the
  // canvas. `down` is the honest fault; `paused` = user deliberately disconnected (title screen);
  // `bridged` = the bridge was ever opened (pre-entry, both are false — instruments show a neutral
  // "not yet live" state, never a false alarm).
  function linkState() {
    const now = (typeof performance !== 'undefined') ? performance.now() : fnow;
    return { down: linkDown(now), paused: bridgePaused, bridged: bridged };
  }
  function resumeBridge() {
    if (!bridged) return;                 // never set up yet (no agent has entered) — connectChannelBridge will open it
    bridgePaused = false;
    const gated = typeof PollGate !== 'undefined' && PollGate.every;   // idle CPU piece 3: 5 s on screen, 30 s floor while away
    if (!connPollTimer && connPollFn) { connPollFn(); connPollTimer = gated ? PollGate.every(connPollFn, { ms: 5000, immediate: false }) : setInterval(connPollFn, 5000); }
    if (!spotifyPollTimer && spotifyPollFn) { spotifyPollFn(); spotifyPollTimer = gated ? PollGate.every(spotifyPollFn, { ms: 5000, immediate: false }) : setInterval(spotifyPollFn, 5000); }
    if (!chanES && connOpenFn) connOpenFn();
  }
  let floor = null, lastSlagAt = -1e9;   // FloorStats: the factory-floor economy fold + a fresh-slag pulse clock
  let slaglog = null, lastCacheFrac = null;   // SlagLog: wasted-spend post-mortems + the last reconciled cache ratio (for the diagnosis)
  const slagErrText = new Map();              // runId -> its agent.run.error { message, failureCode }, read (and dropped) at that run's end

  // a belt tile on/adjacent to a footprint (its tiles + a 1-tile ring), used as a box spawn point (local frame)
  function beltTileNear(tx, ty, tw, th) {
    if (!geo || !geo.belts || !geo.belts.length) return null;
    const beltSet = new Set(geo.belts.map(b => b.x + ',' + b.y));
    for (let yy = ty - 1; yy <= ty + th; yy++)
      for (let xx = tx - 1; xx <= tx + tw; xx++)
        if (beltSet.has(xx + ',' + yy)) return { x: xx, y: yy };
    return null;
  }
  function intakeTile() {
    // the compiled plan's first feed mouth — on a linked floor an INBOX feeds only down its own links, so a loose belt
    // beside it is never a spawn point (conveyor-links phase B); a floor with no compiled source keeps the old reading
    const src = routingPlan && routingPlan.sources && routingPlan.sources[0];
    if (src && src.tile) return { x: src.tile.x, y: src.tile.y };
    const intake = geo && geo.props && geo.props.find(p => p.t === 'intake');
    return intake ? beltTileNear(intake.x, intake.y, intake.w || 1, intake.h || 1) : null;
  }
  /* compile the floor into a RoutingPlan and push it to the sidecar. ONE compiler (pipeline.js) feeds BOTH
     the visual junctions below AND the server's autonomous dispatch, so "the box you watch ride to a bay" and
     "the agent that actually runs" can never drift. The plan is derived from the same local-frame geo the
     conveyor animates. If Pipeline isn't loaded, routingPlan stays null and buildJunctions() falls back. */
  function compileRouting() {
    routingPlan = (typeof Pipeline !== 'undefined' && geo) ? Pipeline.compileRoutingPlan(geo) : null;
    // the energized-belt set: derived from the SAME plan the sidecar routes by, so a glowing line always
    // means "a complete route runs here" and a cold line always means the chain is incomplete
    beltLiveSet = (routingPlan && Pipeline.liveTiles) ? Pipeline.liveTiles(routingPlan) : null;
    beltTileSet = new Set(((geo && geo.belts) || []).map(b => b.x + ',' + b.y));
    routeTagCache = null; hoverBeltTile = null; selectedRoutingTile = null;   // the floor changed — cached positions and answers are stale
    routingNags = buildRoutingNags();
    // Only show practice crates on lines that still need setup.
    if (typeof GhostLine !== 'undefined' && typeof Pipeline !== 'undefined' && Pipeline.lineComponents && geo) {
      ghost = ghost || GhostLine.create();
      const comps = Pipeline.lineComponents(geo).filter(c => typeof RoomScope === 'undefined' || !RoomScope.directIntake?.(routingPlan, geo, c.intakes?.[0]));
      ghost.setContext({ plan: routingPlan, comps, offset: { tx: 0, ty: 0 } });
    }
    // B5: enrich each bay with the capability objectTypes in its room, so the sidecar can isolate that agent's
    // tools to exactly what the floor placed there (the bay->agent binding decides WHO; the room decides WHAT).
    // dockBays too — a LONE bay (no belt) is a complete dock and isolates identically (sense pass 2026-07-05).
    if (routingPlan && station && typeof station.bayObjects === 'function') {
      // PER DOCK (multi-bay, 2026-09-22): each bay record carries ITS room's objects (a deskful agent's desk room
      // on every one of its bays — worldmodel.bayObjects prefers the desk), so a hop runs with the room of the
      // bay it is AT, never the union of the agent's bays.
      for (const b of (routingPlan.bays || [])) b.objects = station.bayObjects(b.agentId, b.propId);
      for (const b of (routingPlan.dockBays || [])) b.objects = station.bayObjects(b.agentId, b.propId);
    }
    postRoutingPlan(routingPlan);
    lineStatsSoon();   // LINE WATCH: the floor's lines changed — re-ask their numbers once the plan has landed
  }
  /* PLAN-POSTER-BEGIN (extraction marker — test/plan-poster.test.js and test/routing.page-publication.test.js eval this block with
     injected deps; keep it PURE: params + locals only, no module state, no direct fetch/console/setTimeout).

     PUBLICATION of the drawn floor to /api/routing, with the hash committed ONLY on a server answer — the old
     fire-and-forget committed the dedupe hash BEFORE the fetch and swallowed every failure, so one dropped
     POST left the sidecar routing by a STALE floor forever while the world drew the new one (audit 2026-08-04).

     THE SAVED FLOOR IS THE ROUTING AUTHORITY (lane saved-floor-routing-authority). The sidecar routes by the floor the user SAVED,
     so this post installs nothing: it is a HINT, {version:1, plan, compilerLinks} (JSON drops the compiler's non-enumerable
     links, so they ride beside the plan), and it asks "is this exactly the floor you hold?". Two consequences:
       • the SAVE comes first. deps.saved() resolves true only when the station file holds this window's newest save
         (floorSaved below). A save that did not land posts nothing, keeps the floor stale and warns; the retry asks the save
         again. flush() — World.syncPlan — therefore resolves only after the save AND the station's verdict.
       • a 409 is "not yet": the station holds some other floor (this change has not landed, or does not match it).
     Semantics:
       • 200 → the station holds exactly this floor and it routes: commit the hash (dedupe as before: the same floor, caps,
         briefs, budget and SEND TO never re-post), clear staleness.
       • 422 → the station holds exactly this floor and the compiler REFUSES it (cycle/orphan) — re-posting the same hash is
         pointless, so commit it and record the refusal. Not stale: nothing routes from a refused floor and the floor
         already draws the same compiler errors as nags — live truth on both sides.
       • 409 → NOT YET (pending): never committed, `stale` stays true, the hash is recorded as unsavedHash, and delivery is
         retried like a failure (bounded), because the save that makes it true may still be on its way.
       • a save that did not land / network failure / any other status (503 = the saved floor is held) → do NOT commit;
         bounded fixed-delay retries, then give up until the next offer (rederive re-offers the uncommitted hash). `stale`
         stays true — server-side routing may not match the drawn floor — and each failure warns via deps.warn.
     A newer offer supersedes any pending retry (seq guard: a late stale response can never commit). */
  // the body of a publication: the hint envelope. The compiler's links are a NON-ENUMERABLE property of its plan, which JSON
  // drops, so they travel beside it (the saved floor's own projection keeps them the same way)
  function envelopeOf(plan) { return { version: 1, plan: plan, compilerLinks: (plan && plan.links) || null }; }
  /* The dedupe key of a floor: everything an edit can change that the station has to be told again. The compiled plan's hash is
     the dispatch topology and nothing else, so the rest rides the key. */
  function routingKeyOf(plan) {
    if (!plan) return '';
    // dedupe on topology hash + per-bay caps, so equipping a bay (a capability change with no belt change) still re-POSTs
    const objKey = o => (o && typeof o === 'object') ? (o.objectType + '#' + (o.connectorId || '')) : o;   // connector objs carry a binding; stringify it so a re-bind re-POSTs
    // dockBays BRIEFS ride the key too (step editor): a belt-hooked bay's brief already moves plan.hash
    // (it compiles into `bays`), but a LONE dock's brief lives only in dockBays — outside the hash — and
    // editing it must still reach the sidecar's copy or stageBrief() serves a stale duty line.
    return (plan.hash || '') + '|' + (plan.bays || []).map(b => b.agentId + ':' + ((b.objects || []).map(objKey).join(','))).join(';')
      + '|' + (plan.dockBays || []).map(b => b.workflow ? JSON.stringify([b.propId,b.agentId,b.objects,b.brief]) : b.propId + ':' + (b.brief || '')).join(';')
      // LINE BUDGET rides the key too (2026-08-21): limits live on `lines`, outside plan.hash (policy, not
      // topology — splitter balance must survive a cap edit), but the sidecar's copy must re-read them.
      + '|' + JSON.stringify(plan.lineLimits || {}) + '|' + JSON.stringify((plan.lines || []).map(l => [l.lineId, l.projectRoot || '', l.name || '', ...(l.appId ? [l.appId,l.appCreatedAt] : [])]))
      // SEND TO rides the key too (2026-10-10): plan.sendTo is outside plan.hash (a hand-off is not dispatch topology), but the
      // sidecar's handoff runner reads the posted copy — an edited SEND TO that never re-posted would hand work to the old line
      + '|' + JSON.stringify(plan.sendTo || {});
  }
  /* The SAVE STEP of a publication (deps.saved is this, over CloudSave): a promise of true when the station file holds this window's
     newest save — or nothing was waiting — and of false when that save was refused or could not be sent. CloudSave.flush() cannot say
     which: it answers false both for "nothing pending" and for "the write failed". flushForUpdate() answers { ok, hadPending,
     flushed }, and ok is exactly "the station file holds everything this window queued" (a standing conflict or a degraded station
     is not ok). It runs one turn late on purpose: the app queues a change's persist with queueMicrotask (app.js watchStationSave),
     and a page that publishes in the very turn it changed the floor (World.syncPlan after a build) must find that save queued, not
     post before it. No CloudSave has nothing to wait for. A flush that rejects rejects this too: the poster reads a save that did
     not land. */
  function floorSaved(cloud) {
    return Promise.resolve().then(() => (cloud && typeof cloud.flushForUpdate === 'function')
      ? cloud.flushForUpdate().then(r => !!(r && r.ok))
      : true);
  }
  function makePlanPoster(deps) {
    const MAX_RETRIES = 3, RETRY_MS = 4000;   // bounded + fixed-delay (deterministic-friendly); rederive re-offers after
    let lastHash = null;      // last hash the server ANSWERED (200 committed / 422 refused) — never committed on a guess
    let refusedHash = null;   // the hash of the last 422-refused plan (refusal state, inspectable)
    let pendingHash = null;   // the hash currently being delivered (in flight or awaiting a retry tick)
    let unsavedHash = null;   // the hash whose save did not land, or that the station answered 409 (pending) for: drawn here, not held there yet
    let inflight = false, timer = null, seq = 0;
    let sendingHash = null;   // the hash of the POST on the wire right now
    let queued = null;        // the NEWEST floor offered while a POST was on the wire — sent the moment it settles
    let stale = false;        // honest flag: the sidecar may still route by an older floor than the one drawn
    let waiters = [];         // flush() callers awaiting the NEXT server answer (run-now ordering, 2026-08-22)
    function state() { return { lastHash: lastHash, refusedHash: refusedHash, pendingHash: pendingHash, unsavedHash: unsavedHash, inflight: inflight, retryPending: timer != null, stale: stale }; }
    function settle() { const w = waiters; waiters = []; const s = state(); for (const f of w) { try { f(s); } catch (_) {} } }
    /* flush(): a promise of the poster's state once the in-flight delivery has a verdict — resolved at once
       when nothing is pending. A run trigger (sample / RUN NOW) awaits THIS before dispatching so the sidecar
       routes the line the user just drew, not the last one it heard about. The delivery stays in flight while its
       save is awaited, so this resolves only after the save AND the station's verdict. A failed attempt resolves
       too (stale=true, retries continue in the background): the caller refuses rather than running a stale floor. */
    function flush() { return new Promise(resolve => { if (!inflight && timer == null) resolve(state()); else waiters.push(resolve); }); }
    /* ONE POST AT A TIME, IN ORDER (2026-10-08). Two POSTs on separate connections can ARRIVE out of order: the
       sidecar then kept the OLDER floor while this page committed the newer hash and believed it delivered — a
       built line read READY TO RUN while the router said "no armed work line" (station-builder e2e, intermittent
       under load). While a POST is on the wire, the newest offer waits in `queued` and goes out when it settles. */
    function offer(plan, hash) {
      if (inflight) {
        if (hash === sendingHash) { queued = null; return false; }           // the floor on the wire IS the newest again
        queued = { plan: plan, hash: hash }; pendingHash = hash; stale = true; return true;
      }
      if (hash === lastHash) return false;                                   // server already answered this exact floor
      if (hash === pendingHash && (inflight || timer != null)) return false; // same floor already being delivered
      if (timer != null) { deps.cancel(timer); timer = null; }               // a different floor supersedes the pending retry
      pendingHash = hash; unsavedHash = null;
      send(plan, hash, 0, ++seq);
      return true;
    }
    function send(plan, hash, attempt, mySeq) {
      const fail = (why, unsaved) => {
        if (mySeq !== seq) return;   // superseded — the newer offer owns delivery (and the flags) now
        inflight = false; sendingHash = null;
        if (drainQueued()) return;   // a NEWER floor was offered meanwhile: deliver it instead of retrying this one
        stale = true; unsavedHash = unsaved ? hash : null;
        deps.warn('[routing] plan post failed (' + why + ') — sidecar routing may be stale' +
          (attempt < MAX_RETRIES ? '; retrying in ' + RETRY_MS + 'ms' : '; will retry on the next floor change'));
        if (attempt < MAX_RETRIES) timer = deps.delay(() => { timer = null; send(plan, hash, attempt + 1, mySeq); }, RETRY_MS);
        settle();
      };
      // the hint goes out once the save it asks about has landed
      const post = () => {
        let p = null;
        try { p = deps.post(envelopeOf(plan)); } catch (_) { fail('exception'); return; }
        Promise.resolve(p).then(res => {
          if (mySeq !== seq) return;   // superseded — never let a stale response commit or clear flags
          inflight = false; sendingHash = null;
          if (res && res.ok) { lastHash = hash; refusedHash = null; unsavedHash = null; if (drainQueued()) return; pendingHash = null; stale = false; settle(); return; }
          if (res && res.status === 422) { lastHash = hash; refusedHash = hash; unsavedHash = null; if (drainQueued()) return; pendingHash = null; stale = false; settle(); return; }
          if (res && res.status === 409) { fail('floor not saved yet', true); return; }   // the station holds another floor: not yet, never a commit
          fail('http ' + (res ? res.status : '?'));
        }, () => fail('network'));
      };
      inflight = true; sendingHash = hash;
      if (typeof deps.saved !== 'function') { post(); return; }   // a page with no durable save has nothing to wait for
      let landed = null;
      try { landed = deps.saved(); } catch (_) { fail('save did not land', true); return; }
      Promise.resolve(landed).then(ok => {
        if (mySeq !== seq) return;   // superseded while the save was awaited
        if (ok === true) post(); else fail('save did not land', true);
      }, () => fail('save did not land', true));
    }
    // the wire is free: send the newest floor offered while it was busy (unless the server already holds it)
    function drainQueued() {
      const q = queued; queued = null;
      if (!q) return false;
      if (q.hash === lastHash) { pendingHash = null; return false; }
      if (timer != null) { deps.cancel(timer); timer = null; }
      pendingHash = q.hash; stale = true; unsavedHash = null;
      send(q.plan, q.hash, 0, ++seq);
      return true;
    }
    return { offer: offer, state: state, flush: flush };
  }
  /* PLAN-POSTER-END */
  // one poster for the module; on transient failure it warns and keeps `stale` true. No new UI surface:
  // an unreachable sidecar already raises the LINK DOWN chrome (linkDown/linkState — the one honest
  // connectivity signal), and _dbgBeltLegibility exposes planSync for the verify harness.
  const planPoster = makePlanPoster({
    // the station answers from the floor it SAVED, so this window's save lands before the hint is asked about
    saved: () => floorSaved(typeof CloudSave !== 'undefined' ? CloudSave : null),
    // the poster hands over the hint envelope: JSON carries its links beside the plan
    post: body => fetch(apiUrl('/api/routing'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    warn: m => { try { console.warn(m); } catch (_) {} },
    delay: (fn, ms) => setTimeout(fn, ms),
    cancel: id => clearTimeout(id)
  });
  // publish the drawn floor to /api/routing when it actually changed (key dedupe — rederive() also runs on pure camera/agent
  // moves). The station answers from its SAVED floor and installs nothing from the post: a floor it cannot route (cycle/orphan) is
  // refused there, so a broken floor disables routed-mode rather than stalling work.
  function postRoutingPlan(plan) {
    if (typeof fetch === 'undefined') return;
    planPoster.offer(plan, routingKeyOf(plan));
  }
  // junction props (splitter/filter/merger) keyed by tile — derived from the compiled plan so the VISUAL engine
  // animates filters + mergers (not just splitters) using the SAME config the dispatch router routes by.
  function buildJunctions() {
    if (routingPlan && routingPlan.junctions) {
      let j = null;
      // enrich each junction with its lanes' reachable OWNERS so addressed crates ride home (a shallow
      // copy — never mutate the plan object itself; the sidecar-posted plan/hash stays untouched)
      const owners = (typeof Pipeline !== 'undefined' && Pipeline.junctionLaneOwners) ? Pipeline.junctionLaneOwners(routingPlan) : {};
      // …and by DOCK (multi-bay): a crate addressed to ONE bay of a multi-dock agent steers to THAT bay
      const docks = (typeof Pipeline !== 'undefined' && Pipeline.junctionLaneDocks) ? Pipeline.junctionLaneDocks(routingPlan) : {};
      for (const k in routingPlan.junctions) {
        const extra = {};
        if (owners[k]) extra.owners = owners[k];
        if (docks[k]) extra.ownerDocks = docks[k];
        (j = j || new Map()).set(k, Object.keys(extra).length ? Object.assign({}, routingPlan.junctions[k], extra) : routingPlan.junctions[k]);
      }
      return j;
    }
    // fallback (Pipeline unavailable): the original splitter-only scan keeps belts animating
    let j = null;
    if (geo && geo.props) for (const p of geo.props) {
      if (p.t === 'splitter') (j = j || new Map()).set(p.x + ',' + p.y, { kind: 'split' });
    }
    return j;
  }
  // a real inbound message arrived — drop a box at the INTAKE so it rides the belts to the desk. The box carries
  // a CONTENT TAG (the same getTag the sidecar routes by) so a FILTER junction visibly sorts it toward the
  // matching agent's bay — frontend sort == backend dispatch.
  // Personal COMMS skips the conveyor. A routed job can name a real dock even without a lineId.
  /* OVERLAP-SAFE (2026-08-11 audit #5): liveRunsByAgent means one dock can have SEVERAL runs in
     flight, so a single latched value per agentId is a lie under overlap — the newest work-item
     overwrote whose-line-is-this for a run that started earlier. Each dock now keeps a bounded FIFO
     of placed work-items' line identity; the ship decision consumes the OLDEST entry (runs end in
     roughly placement order — the same pairing basis the queue gauge runs on). */
  /* (multi-bay, 2026-09-22) each entry also remembers WHICH bay the work-item landed at (the crate's additive
     dockId), so the run it pairs with ships its product from THAT bay — quill's run at bay C leaves bay C,
     not quill's first bay. */
  const dockLineWork = new Map();   // agentId -> [{ workitemId|null, lineId|null, dockId|null }, ...] per placed work-item
  function dockLineTake(aid) {
    const q = dockLineWork.get(aid);
    if (!q || !q.length) return null;
    const v = q.shift();
    if (!q.length) dockLineWork.delete(aid);
    return v;
  }
  const lineOfWork = w => (w && w.lineId) || null;
  function dockWorkPeek(aid) { const q = dockLineWork.get(aid); return (q && q.length) ? q[0] : null; }
  function dockWorkForRun(p) {
    const rec = p && p.runId && typeof watch !== 'undefined' && watch && watch.run(p.runId);
    return rec && rec.agentId === p.agentId ? rec : dockWorkPeek(p && p.agentId);
  }
  function dockLineTakeMatching(aid, work) {
    const q = dockLineWork.get(aid);
    if (!q || !work) return;
    const i = work.workitemId ? q.findIndex(w => w.workitemId === work.workitemId)
      : q.findIndex(w => w === work || (w.dockId === work.dockId && lineOfWork(w) === lineOfWork(work)));
    if (i < 0) return;   // an exact observed run must never consume an unrelated placement
    q.splice(i, 1);
    if (!q.length) dockLineWork.delete(aid);
  }
  /* conveyor stops by DOCK: { "x,y": { agentId, dockId } } — rebuilt only when the plan object changes */
  let stopsFor = null, stopsMap = null;
  function dockStops() {
    if (!routingPlan) return null;
    if (stopsFor === routingPlan) return stopsMap;
    const byTile = routingPlan.bayTileToAgent || {}, dockAt = routingPlan.bayTileToDock || {};
    const m = {};
    for (const k in byTile) m[k] = dockAt[k] ? { agentId: byTile[k], dockId: dockAt[k] } : byTile[k];
    stopsFor = routingPlan; stopsMap = m;
    return m;
  }
  function intakeMessage(payload) {
    const p = payload || {};
    // Cancel deferred shipping before any early return, even on a floor with no belts.
    if (p.kind === 'chain' && p.from) cancelDeferredShip(String(p.from));
    // SEND TO: the hand-off crate is titled by the line it came FROM, as the floor names that line — the sidecar knows only a name
    // typed on it, so an unnamed line's work rode in as 'FROM ANOTHER LINE' while its plate said LINE C. Re-worded here, before
    // LINE WATCH (registered after this) keeps the crate's title; a line no longer on the floor keeps the sidecar's words.
    if (p.kind === 'handoff' && p.fromLine) { const nm = lineNameOf(p.fromLine); if (nm) p.preview = ('FROM ' + nm).slice(0, 40); }
    if (!convey) return;
    if (p.kind === 'directive') return;   // personal COMMS never feeds the conveyor
    // tag the box with its content kind (the same getTag the sidecar routes by) so a FILTER sorts it visibly
    if (p.agentId) {
      const q = dockLineWork.get(p.agentId) || [];
      q.push({ workitemId: p.workitemId ? String(p.workitemId) : null, lineId: p.lineId ? String(p.lineId) : null, dockId: p.dockId ? String(p.dockId) : null });
      if (q.length > 8) q.shift();                          // bounded like every floor latch
      dockLineWork.set(p.agentId, q);
    }
    if (!p.tag && typeof Classify !== 'undefined' && Classify.getTag) p.tag = Classify.getTag(p.preview || p.text || '');
    if (typeof FloorRoutes!=='undefined' && FloorRoutes.placed(p)) return;
    // All incoming work starts as the same raw material.
    p.box = 'ore';
    if (p.weight == null) p.weight = 0.3;
    // SEND TO: the next line's work arrives as the sending line's product, carried over from that line's OUTBOX (drawSendCrates)
    if (p.kind === 'handoff' && placeSendCrate(p)) return;
    // WHERE does this work ENTER the floor? (multi-network law, 2026-07-05 — Andrew's two-room bug):
    //  • addressed channel/cron work enters through the INBOX whose line actually REACHES its agent's dock
    //    (Pipeline.sourceFor — each room's INBOX feeds its own network, never another room's outbox);
    //  • unaddressed work takes the first INBOX (unchanged);
    //  • no reaching line → the work lands directly at the agent's BAY dock (a lone bay is a complete build).
    /* A HANDOFF DOES NOT ENTER THROUGH THE FRONT DOOR. A `chain` work-item is stage N of a work line: it was
       produced at the UPSTREAM dock and rides that dock's lane to this one. Spawning it at an INTAKE would
       draw a lie — the station never received anything, one of its own agents did. The upstream dock is the
       event's `from` (the PRODUCER — the chain runner names it since 2026-08-04); an old event without it
       falls back to the plan heuristic (alphabetically-first dock whose chain reaches this agent). The crate
       is PRODUCT, not ore, because that is exactly what it is; `fromAgentId` rides the payload so the
       conveyor's dock-delivery physics can refuse to eat a dock's own output (a dock never consumes what it
       produced — see conveyor.js tick / pipeline.js chain layer). */
    if (p.kind === 'chain' && routingPlan && routingPlan.chains) {
      p.box = 'product';
      // (multi-bay) the producing BAY rides the event (additive fromDock): the crate leaves THAT bay's ship
      // tile and carries fromDockId so the conveyor never feeds it back into the bay that made it
      const dChains = routingPlan.dockChains || {};
      const fromDockRec = (p.fromDock && dChains[p.fromDock]) ? dChains[p.fromDock] : null;
      const upAid = (p.from && routingPlan.chains[p.from]) ? p.from
        : Object.keys(routingPlan.chains).filter(a => (routingPlan.chains[a].next || []).indexOf(p.agentId) >= 0).sort()[0];
      const from = fromDockRec || (upAid ? routingPlan.chains[upAid] : null);
      if (upAid) p.fromAgentId = upAid;
      if (fromDockRec) p.fromDockId = String(p.fromDock);
      if (from && from.tile) { convey.enqueueAt(from.tile.x, from.tile.y, p); return; }
      dockArrival(p); return;                                       // no drawn lane between them — land it at the dock
    }
    const t = (p.agentId && routingPlan && typeof Pipeline !== 'undefined' && Pipeline.sourceFor)
      ? Pipeline.sourceFor(routingPlan, p.agentId, p.dockId || undefined) : intakeTile();
    if (t) convey.enqueueAt(t.x, t.y, p);
    else dockArrival(p);
    // ANTICIPATE: an idle agent senses work on the line and perks up toward the door it ACTUALLY entered
    // (the chosen entry tile — on a multi-inbox floor the first-intake glance pointed at the wrong door).
    if (agent && !agent.unplaced && activity === 'idle' && !agent.working) {
      const at = t || (geo && geo.props && geo.props.find(q => q.t === 'intake'));
      if (at) setGlance(dirToward(agent.px, agent.py, (at.x + 0.5) * T, (at.y + 0.5) * T), 1100, fnow);
      curiositySay(['incoming?', 'work inbound', 'something is coming', 'heads up'], 0.6, fnow);
      if (agent.goal == null) agent.idleUntil = Math.min(agent.idleUntil || 0, fnow + 200);
    }
  }
  /* LONE-BAY DOCK ARRIVAL: with no intake/belt route, work addressed to an agent still lands VISIBLY at its
     bay through a dock flash and wake reaction. This is what makes a single
     assigned BAY a complete, working build (belts become the upgrade for watching work travel, never a
     prerequisite). Purely visual: the sidecar already ran the work either way (belt-is-never-a-gate law). */
  const dockFlashes = new Map();   // bay propId -> flash t0 (drawn by drawDockFlashes, ~1.1s decay)
  function dockArrival(p) {
    const aid = p && p.agentId;
    const docks = (routingPlan && routingPlan.dockBays) || [];
    // ADDRESSED work flashes ONLY its own agent's dock — never another agent's (that's a wrong-agent
    // reaction, the exact confusion this lane kills). Only UNADDRESSED work falls back to the first dock.
    // (multi-bay) the crate names its bay: flash THAT one, never the agent's other bay
    const dock = aid ? ((p.dockId && docks.find(d => d.propId === p.dockId && d.agentId === aid)) || docks.find(d => d.agentId === aid)) : docks[0];
    if (!dock) return;                                             // no (matching) bay → nothing to show (today's behavior)
    // STILL: the wall clock, never the last frame's fnow (the deskFlash.set pattern): work lands between frames, and a still
    // floor's fnow is up to 33 ms old — the flash and the ripple would start part-way through
    const t0 = (typeof performance !== 'undefined') ? performance.now() : fnow;
    dockFlashes.set(dock.propId, t0);
    if(typeof CrewLife !== 'undefined')deckLife.noticeMachine(aid,t0,dock.propId);
    const body = bodyForAgent(aid);
    if (body && body !== agent) { body.wakeAt = t0; if (!(body.workUntil > fnow + 5000)) body.workUntil = fnow + 4000; }
    else if (agent && !agent.unplaced) { wakeIn(); }
  }
  // the dock catching a delivery: a bright ring + rim flash over the bay, ~1.1s, additive (with the glows)
  function drawDockFlashes(now) {
    if (!dockFlashes.size || !routingPlan || !routingPlan.dockBays) return;
    for (const [pid, t0] of dockFlashes) {
      const k = 1 - (now - t0) / 1100;
      if (k <= 0) { dockFlashes.delete(pid); continue; }
      const d = routingPlan.dockBays.find(b => b.propId === pid);
      if (!d) { dockFlashes.delete(pid); continue; }
      const X = d.x * T, Y = d.y * T, Wd = (d.w || 1) * T, Hd = (d.h || 1) * T;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.5 * k;
      ctx.strokeStyle = '#e8c860'; ctx.lineWidth = 1.5;
      const grow = (1 - k) * 5;
      ctx.strokeRect(X - grow, Y - grow, Wd + grow * 2, Hd + grow * 2);   // the expanding catch ring
      ctx.globalAlpha = 0.35 * k; ctx.fillStyle = '#e8c860';
      ctx.fillRect(X, Y, Wd, 2);                                          // hot rim on the dock's crown
      ctx.restore();
    }
  }
  /* ---------- LINE WATCH (2026-09-23, owner-approved): "watch your factory work" ----------
     Three read-outs on the LIVE floor, every one a fold of real harness state (linewatch.js holds the rules):
       • a status LAMP on every bound bay — IDLE / WORKING (only once agent.run.start confirms a run AT that dock) /
         WAITING (a crate queued there) / FAILED (last run there died; until the next success or a click) /
         PAUSED (a step-through test is paused after this dock). Hover = a tiny glance plate; never a window.
       • CRATE INSPECT — click a crate riding a belt: a small station card (cratecard.js) with what the harness
         proved about it (job, line, route, the run working it, its outcome), plus the logbook / Workflow doors.
       • a per-line PLATE at each line's INBOX — today's runs / shipped / failed, $ today vs the line's daily cap,
         median time per run — straight from GET /api/routing/lines/stats, reconciled on the SHIPPED counter's
         60 s cadence and re-asked (never ticked) shortly after a line run ends.
     The lamp is a DRAWN lens in a housing on the bay's name plate (a glow is not an edge): the halo is secondary. */
  let watch = null;
  let lineStats = { known: false, byLine: {}, since: 0 };
  let lineStatsTimer = 0, stepPollTimer = 0;
  let hoverBay = null, hoverCrate = null;
  let lwDrawOff = false;   // verify-only A/B switch (_dbgLineWatch().setDraw) for the frame-cost measurement — never user-facing
  const LW_ACK_KEY = 'starnet.linewatch.acked';
  function lineWatch() {
    if (!watch && typeof LineWatch !== 'undefined') {
      watch = LineWatch.create({ entryDock: aid => (routingPlan && routingPlan.entryDock) ? (routingPlan.entryDock[aid] || null) : null });
      try { const a = JSON.parse(localStorage.getItem(LW_ACK_KEY) || '[]'); if (Array.isArray(a)) watch.setAcked(a); } catch (_) { /* per-viewer convenience only */ }
    }
    return watch;
  }
  const lwNow = () => ((typeof performance !== 'undefined') ? performance.now() : fnow);
  function watchEvent(name, p) {
    const w = lineWatch(); if (!w) return;
    w.onEvent(name, p, lwNow());
    // a LINE run just ended: re-ask the server for the line's numbers (a reconcile, never an optimistic tick)
    if (name === 'agent.run.end' && p && p.runId) {
      const r = w.run(p.runId);
      if (r && r.lineId) lineStatsSoon();
      if (r && r.steptest) setTimeout(pollStepTest, 600);   // a step-test hop ended: the session is paused/done NOW — ask once
    }
    if (name === 'workitem.placed' && p && p.steptest) pollStepTest();   // a step-test crate: learn the session (its 4 s poll runs only while live)
    // FIRST SHIP: a job is starting on a line with no shipment count yet (a line built a moment ago) — read it NOW, before the job can ship
    if ((name === 'workitem.placed' || name === 'agent.run.start') && p) {
      const lid = name === 'workitem.placed' ? p.lineId : ((w.run(p.runId) || {}).lineId);
      if (lid && !hasCount(String(lid))) refreshShipBase();
    }
  }
  function pollLineStats() {
    if (typeof fetch === 'undefined' || typeof LineWatch === 'undefined') return;
    pollLineJobStreams();   // the per-OUTBOX crate join rides the line plates' cadence (60 s + shortly after a line run)
    if (shipBaseStale()) refreshShipBase();   // FIRST SHIP's counts: a reload or a new line on the posted floor reads them (once per plan)
    const since = LineWatch.localMidnight(Date.now());
    try {
      fetch(apiUrl('/api/routing/lines/stats?since=' + since), { cache: 'no-store' })
        .then(r => {
          if (r.ok) return r.json();
          /* the server ANSWERED and said it cannot read the numbers (runtime audit 2026-10-12): the plates, the pallets and the
             panel's TODAY row stop showing the last ones — jobs and spend go on, so a kept number would freeze into a lie */
          lineStats = { known: false, byLine: {}, since: 0 };
          routingNags = buildRoutingNags();
          motionWake();   // STILL: the plates and pallets go — drawn on the next vsync, never a still tick later
          return null;
        })
        .then(j => {
          if (!j || !Array.isArray(j.lines)) return;   // no answer (a network drop) — keep the last server answer: the link-down dim marks it last-known
          const by = {};
          for (const l of j.lines) if (l && l.lineId) by[l.lineId] = l;
          lineStats = { known: true, byLine: by, since };
          routingNags = buildRoutingNags();
          const w = lineWatch(); if (w) w.seedOutcomes(j.docks);
          motionWake();   // STILL: a risen SHIPPED count pops its pallet's newest crate on the frame that draws it — the next vsync
        }).catch(() => {});
    } catch (_) { /* offline: the plate keeps its last server answer */ }
  }
  function lineStatsSoon() {
    if (lineStatsTimer) return;
    lineStatsTimer = setTimeout(() => { lineStatsTimer = 0; pollLineStats(); }, 1500);
  }
  /* the step-through session: asked on the SHIPPED counter's 60 s cadence (piggyback) and pushed by the Workflow
     panel's own poll while it shows a session; polled faster ONLY while a session is live (running/paused). */
  function pollStepTest() {
    if (typeof fetch === 'undefined') return;
    try {
      fetch(apiUrl('/api/routing/steptest'), { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(j => { if (j && j.ok === true) { noteStepTest(j.session || null); motionWake(); } })   // STILL: the PAUSED lamp, on the next vsync
        .catch(() => {});
    } catch (_) { /* the seam may be absent on an older sidecar — no lamp claims PAUSED then */ }
  }
  function noteStepTest(s) {
    const w = lineWatch(); if (w) w.setStepTest(s);
    const live = !!(s && (s.state === 'running' || s.state === 'paused'));
    if (live && !stepPollTimer) stepPollTimer = setInterval(() => { if (!bridgePaused) pollStepTest(); }, 4000);
    else if (!live && stepPollTimer) { clearInterval(stepPollTimer); stepPollTimer = 0; }
  }
  // The name plate on a bound bay, including the smaller workstation recess.
  function bayPlateBox(d) {
    if (typeof WorkstationArt !== 'undefined' && (d.workflow && Number.isFinite(d.x) || WorkstationArt.rise(geo, d))) return WorkstationArt.nameBox(d, T);
    const width = Math.max(12, (d.w || 1) * T - 1), cx = (d.x + (d.w || 1) / 2) * T;
    return { left: cx - width / 2, top: d.y * T + 1 - 5.5, width, h: 11, cx, rise: 0 };
  }
  // review 9.3: UNFINISHED (a refusal, a spend cap, a step limit the bay holds) is the warn lamp, steady — FAILED's red blink is a failure's alone
  const LAMP = { idle: '#2e443b', working: '#ffb23e', waiting: '#cdb46a', failed: '#ff4a3d', unfinished: '#ffe97a', paused: '#62d6e3' };
  function drawBayLamps(now) {
    if (lwDrawOff) return;
    const w = lineWatch();
    if (!w || !routingPlan || !routingPlan.dockBays || !routingPlan.dockBays.length) return;
    const rm = reduceMotion(), t = lwNow();
    ctx.save();
    ctx.shadowBlur = 0;
    const projected=visibleOperators();
    for (const dock of routingPlan.dockBays) {
      const p=dock.workflow && projected.find(b=>!b.preview && b.id===dock.propId && b.agentId===dock.agentId);
      const d=p ? {...dock,...p} : dock;
      if (!d.agentId || (dock.workflow && !p) || !propOnScreen(d)) continue;
      const status = w.status(d.propId, t);
      const s = status.state === 'idle' && operators && operators.at(d.agentId,d.propId) ? {...status,state:'working'} : status;
      if (focusRoomId && typeof Workstation !== 'undefined' && geo.props.some(p => p.t === 'bay' && p.id === d.propId && RoomScope.displayId(roomOfLocalTile(p.x, p.y)) === focusRoomId)) {
        const note = Workstation.portNote(w, d.propId, s.state, t);
        if (note && (s.state !== 'idle' || !bayLit({agentId:d.agentId, id:d.propId}))) screenTag(note.text, note.color, (d.x + 1) * T, (d.y + 3.2) * T, true);
      }
      const b = bayPlateBox(d);
      const hx = b.left + b.width - 7.5, hy = b.top - 2.4;   // the housing sits on the plate's top rail, right end
      ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
      ctx.fillStyle = '#070a0b'; ctx.fillRect(hx, hy, 5.5, 3);
      ctx.strokeStyle = '#56626a'; ctx.lineWidth = 0.35; ctx.strokeRect(hx, hy, 5.5, 3);
      // WORKING pulses; FAILED snaps on the caret cadence but never to zero (a flashing control never flashes out)
      let k = 1;
      if (s.state === 'working' && !rm) k = 0.5 + 0.5 * (0.5 + 0.5 * Math.sin(now / 240));
      else if (s.state === 'failed' && !rm) k = (Math.floor(now / 700) % 2) ? 0.5 : 1;
      ctx.globalAlpha = k; ctx.fillStyle = LAMP[s.state] || LAMP.idle;
      ctx.fillRect(hx + 1, hy + 0.8, 3.5, 1.4);
      if (s.state !== 'idle') {
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 0.16 * k; ctx.fillRect(hx - 0.6, hy - 0.8, 6.7, 4.6);
      }
    }
    ctx.restore();
  }
  // hit-test: a BOUND bay (footprint + its name plate) under a world point
  function boundBayAt(wp) {
    if (!routingPlan || !routingPlan.dockBays) return null;
    for (const d of routingPlan.dockBays) {
      if (!d.agentId) continue;
      const x0 = d.x * T, y0 = bayPlateBox(d).top - 3.5, x1 = (d.x + (d.w || 1)) * T, y1 = (d.y + (d.h || 1)) * T;
      if (wp.x >= x0 && wp.x < x1 && wp.y >= y0 && wp.y < y1) return d;
    }
    return null;
  }
  // a bay whose lamp holds a dead end for you — FAILED, or UNFINISHED (review 9.3) — clears on a click
  function failedBayAt(wp) {
    const d = boundBayAt(wp), w = lineWatch();
    const st = d && w ? w.status(d.propId, lwNow()).state : '';
    return (st === 'failed' || st === 'unfinished') ? d : null;
  }
  function ackBay(d) {
    const w = lineWatch(); if (!w || !w.ack(d.propId)) return false;
    try { localStorage.setItem(LW_ACK_KEY, JSON.stringify(w.ackedIds())); } catch (_) { /* per-viewer convenience only */ }
    return true;
  }
  const lwSecs = ms => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? s + 's' : Math.floor(s / 60) + 'm' + String(s % 60).padStart(2, '0') + 's'; };
  function bayGlanceText(d) {
    const w = lineWatch(); if (!w) return null;
    const s = w.status(d.propId, lwNow());
    if (s.state === 'idle' && d.agentId && operators && operators.at(d.agentId, d.propId)) return { text: 'WORKING', col: LAMP.working };
    if (s.state === 'working') return { text: 'WORKING · ' + lwSecs(lwNow() - s.since) + (s.usd > 0 ? ' · ' + U.usd(s.usd) : ''), col: LAMP.working };
    if (s.state === 'waiting') return { text: 'WAITING · ' + s.queued + (s.queued === 1 ? ' CRATE' : ' CRATES') + ' QUEUED', col: LAMP.waiting };
    if (s.state === 'failed') return { text: 'FAILED · ' + String(s.reason || 'error').toUpperCase().replace(/_/g, ' ') + ' — CLICK TO CLEAR', col: LAMP.failed };
    // review 9.3: a refusal, a spend cap or a step limit did not finish: its own word (RunOutcome.look) in the warn lamp, never "FAILED · BUDGET"
    if (s.state === 'unfinished') return { text: 'DID NOT FINISH · ' + String(typeof RunOutcome !== 'undefined' ? RunOutcome.look(s.outcome).word : (s.outcome || 'unfinished')).toUpperCase().replace(/_/g, ' ') + ' — CLICK TO CLEAR', col: LAMP.unfinished };
    if (s.state === 'paused') return { text: 'PAUSED · STEP TEST WAITS HERE', col: LAMP.paused };
    return { text: 'IDLE', col: '#9fb0a8' };
  }
  // the hover glance: ONE tiny screen-space plate over the bay (the agent nameplate's language, smaller)
  function drawBayGlance(now) {
    if (lwDrawOff || !hoverBay || hoverAgent) return;
    // one voice per anchor: a bay already carrying a routing callout keeps that voice
    if (routingNags && routingNags.some(n => n.x === hoverBay.x && n.y === hoverBay.y)) return;
    const g = bayGlanceText(hoverBay); if (!g) return;
    const b = bayPlateBox(hoverBay);
    screenTag(g.text, g.col, b.cx, b.rise ? b.top - 4 : b.top + b.h + 1, !b.rise);
  }
  function screenTag(text, col, wx, wy, below) {
    const dpr = window.devicePixelRatio || 1;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.imageSmoothingEnabled = false;
    ctx.font = '15px ' + PLATE_FONT;
    const tw = ctx.measureText(text).width, h = 17, w = Math.round(tw + 12);
    const Wc = cv.width / dpr, Hc = cv.height / dpr;
    const ax = (wx * scale + panX) / dpr, ay = (wy * scale + panY) / dpr;
    const x = Math.round(Math.max(4, Math.min(Wc - w - 4, ax - w / 2))), y = Math.round(Math.max(4, Math.min(Hc - h - 4, below ? ay + 2 : ay - h)));
    ctx.fillStyle = 'rgba(6,5,4,0.92)'; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = '#6b5a33'; ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    ctx.globalAlpha = 0.7; ctx.fillStyle = col; ctx.fillRect(x + 1, y, w - 2, 1); ctx.globalAlpha = 1;
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.shadowBlur = 3; ctx.shadowColor = col; ctx.fillStyle = col;
    ctx.fillText(text, x + 6, y + h / 2 + 1);
    ctx.restore();
  }
  // hit-test: a real crate (a payload-carrying box, never the ghost engine's) riding a belt under a world point
  function crateAt(wp) {
    if (!convey || !convey.peekBoxes) return null;
    let best = null, bd = 7.5;
    for (const bx of convey.peekBoxes(T)) {
      if (!bx.payload || bx.payload.ghost || bx.sink > 0) continue;
      const cx=bx.wx, cy=bx.wy-1;
      const dd = Math.hypot(wp.x - cx, wp.y - cy);
      if (dd < bd) { bd = dd; best = Object.assign({ cx, cy }, bx); }
    }
    return best;
  }
  function drawCrateGlance(now) {
    if (lwDrawOff || !hoverCrate || hoverAgent || typeof LineWatch === 'undefined') return;
    const card = LineWatch.crateCard(hoverCrate.payload, crateCtx(hoverCrate.payload));
    screenTag(card.kind + ' — CLICK TO INSPECT', '#e8c860', hoverCrate.cx, hoverCrate.cy - 7);
  }
  // names the card may print: live roster names, the bay's ROLE + crew, the line's INBOX label
  function lwDockName(dockId) {
    const p = geo && geo.props ? geo.props.find(q => q.id === dockId) : null;
    const aid = p && p.agentId;
    const b = aid ? bodyForAgent(aid) : null;
    const who = (b && b.name) ? String(b.name).toUpperCase() : (aid ? String(aid).toUpperCase() : 'NO AGENT');
    return (p && (p.label || p.role) ? String(p.label || p.role).toUpperCase() : 'STEP') + ' · ' + who;
  }
  // a line as every surface names it — the ONE naming rule (worldmodel.lineName: its first named INBOX, else LINE <its first
  // INBOX's letter>), never the label of whichever prop keys the line (final floor lane M17/M23). A lineId is a KEY: read the
  // compiled line record (a key an edit retired resolves through that prop's current line; one whose prop is gone says so),
  // then name that record by the station's rule — the record's own name + INBOX letter only where no station rule is loaded.
  function lwLineName(lineId) {
    const ls = routingPlan && Array.isArray(routingPlan.lines) ? routingPlan.lines : [];
    const moved = routingPlan && routingPlan.lineOfProp ? routingPlan.lineOfProp[lineId] : null;
    const rec = ls.find(l => l && l.lineId === lineId) || (moved ? ls.find(l => l && l.lineId === moved) : null);
    if (!rec) return 'a line since edited';
    const ruled = station && station.lineName ? station.lineName(rec.lineId) : null;
    if (ruled) return ruled;
    const iid = rec.intakes && rec.intakes[0], letter = iid && station && station.lineLetter ? station.lineLetter(iid) : null;
    return Pipeline.lineWord(rec.name, letter ? 'LINE ' + letter : 'UNNAMED LINE');
  }
  function lwAgentName(aid) { const b = bodyForAgent(aid); return (b && b.name) ? String(b.name).toUpperCase() : String(aid || '?').toUpperCase(); }
  function crateCtx(payload) {
    const w = lineWatch(), p = payload || {};
    const run = w ? (p.runId ? w.run(p.runId) : (p.workitemId ? w.runOfWorkitem(p.workitemId) : null)) : null;
    return { run, row: null, nowMs: lwNow(), agentName: lwAgentName, dockName: lwDockName, lineName: lwLineName, usd: n => U.usd(n) };
  }
  function openCrate(bx, ev) {
    if (typeof CrateCard === 'undefined' || typeof LineWatch === 'undefined') return false;
    const payload = bx.payload;
    CrateCard.open({
      clientX: ev ? ev.clientX : 0, clientY: ev ? ev.clientY : 0,
      payload, api: apiUrl,
      agentOf: aid => bodyForAgent(aid),   // the RUN row's skin thumb draws this body's own skin
      // the card re-resolves on every refresh: the run record grows (start, cost, end) while the card is open
      resolve: row => { const c = crateCtx(payload); c.row = row || null; return LineWatch.crateCard(payload, c); },
      runIdOf: () => { const c = crateCtx(payload); return (c.run && c.run.runId) || payload.runId || null; },
      runEnded: () => { const c = crateCtx(payload); return !!((c.run && c.run.ended) || payload.outbound); },
      openRun: a => { if (!a || !a.agentId) return; if (onClick) onClick(a.agentId); if (typeof StationUI !== 'undefined' && StationUI.openTerm) StationUI.openTerm('logbook'); },
      openWorkflow: f => { if (!f || typeof Build === 'undefined') return; try { if (!Build.isOpen()) Build.open(); if (f.dockId && Build.openAssign) Build.openAssign(f.dockId); } catch (_) { /* BUILD MODE absent: nothing to open */ } }
    });
    return true;
  }
  /* A WOULD-caption stays ON the station (walk 10-14 #13: "THE RESULT WOULD SHIP OUT HERE" crossed the hull into space and
     past the stage frame, "NO FEED — CLICK" sat on "A MESSAGE WOULD ARRIVE HERE"). GhostLine.onStation holds the law BUILD
     MODE shares: in its own room, every part over the station, beside the machine its "HERE" names. Here it also stays on
     the visible stage (a spot above or below the stage is refused, never slid onto a machine it is not about), and a spot
     on a routing callout, a line plate or a bay's name plate answers null, so ghostline.js tries the caption's next spot —
     with none clear, the projection sits that pass out. */
  function captionInStation(b, n, plates) {
    const v = { x: (4 - panX) / scale, y: (4 - panY) / scale, w: Math.max(0, (cv.width - 8) / scale), h: Math.max(0, (cv.height - 8) / scale) };
    const onStage = bx => {
      if (bx.w <= v.w) bx.x = Math.max(v.x, Math.min(v.x + v.w - bx.w, bx.x));
      return !(bx.h <= v.h && (bx.y < v.y || bx.y + bx.h > v.y + v.h));
    };
    if (!GhostLine.onStation(b, n, stationRoomBoxes(), T, onStage)) return null;
    const hit = o => !!o && b.x < o.x + o.w && b.x + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y;
    if (nagLabelBoxes.some(hit) || (plates || []).some(p => hit(p.box))) return null;
    // a bay's name plate is its agent's name: a caption never covers it either
    for (const d of (routingPlan && routingPlan.dockBays) || []) { if (!d.agentId) continue; const q = bayPlateBox(d); if (hit({ x: q.left, y: q.top, w: q.width, h: q.h })) return null; }
    return b;
  }
  // the station's rooms in local px (GhostLine.roomBoxes): what "on the station" means for a world caption
  let roomBoxMemo = [], roomBoxGeo = null;
  function stationRoomBoxes() {
    if (!geo || !geo.allRects || !geo.allRects.length || typeof GhostLine === 'undefined') return [];
    if (roomBoxGeo !== geo) { roomBoxGeo = geo; roomBoxMemo = GhostLine.roomBoxes(geo.allRects, T, 0, 0, (typeof StationBake !== 'undefined' && StationBake.WALL && StationBake.WALL.up) || 0); }
    return roomBoxMemo;
  }
  // the floor rectangle of the room a local tile sits in (the nag layout's containerFor, reused)
  function lwRoomBox(tx, ty) {
    if (!station || !station.roomById || !geo || !geo.origin) return null;
    const id = roomOfLocalTile(tx, ty), room = id && station.roomById(id);
    const ox = geo.origin.tx, oy = geo.origin.ty;
    const rr = room && room.rects.find(q => tx + ox >= q.x1 && tx + ox <= q.x2 && ty + oy >= q.y1 && ty + oy <= q.y2);
    return rr ? { x: (rr.x1 - ox) * T + 2, y: (rr.y1 - oy) * T + 2, w: (rr.x2 - rr.x1 + 1) * T - 4, h: (rr.y2 - rr.y1 + 1) * T - 4 } : null;
  }
  // The INBOX plate names a focused workflow. Counts appear only after the server answers for this line.
  // Hover for its whole reading. Laid out so it never covers a bay's name plate/lamp, a routing callout or
  // another line's plate (one voice per anchor) — a plate with no clear spot is not drawn; the hover glance still is.
  const lwPlateW = new Map();
  let lwPlateMemo = null, lwPlateKey = null;
  function lwPlateBoxes() {
    if (!routingPlan || !Array.isArray(routingPlan.lines) || !geo || !geo.props || typeof LineWatch === 'undefined') return [];
    const key = [routingPlan, lineStats, routingNags, geo, focusRoomId];
    if (lwPlateKey && lwPlateKey.every((v, i) => v === key[i])) return lwPlateMemo;
    const out = [], taken = [];
    const hit = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
    for (const d of (routingPlan.dockBays || [])) { if (!d.agentId) continue; const b = bayPlateBox(d); taken.push({ x: b.left, y: b.top - 3, w: b.width, h: b.h + 3 }); }
    for (const n of (routingNags || [])) taken.push({ x: n.x * T - 24, y: n.y * T - 16, w: n.w * T + 48, h: 15 });
    for (const bt of (geo.belts || [])) taken.push({ x: bt.x * T, y: bt.y * T + 2, w: T, h: T - 4 });   // never over a belt: crates ride there
    ctx.save();
    ctx.font = "5.5px 'VT323','Courier New',monospace";
    for (const l of routingPlan.lines) {
      const s = lineStats.known ? lineStats.byLine[l.lineId] : null;
      const ip = geo.props.find(q => q.id === (l.intakes && l.intakes[0])); if (!ip) continue;
      const room = lwRoomBox(ip.x, ip.y), reading = LineWatch.plateLines(s), linked = typeof RoomScope !== 'undefined' && !!RoomScope.directIntake?.(routingPlan, geo, ip.id);
      const lines = l.name && typeof RoomScope !== 'undefined' && RoomScope.inboxPlate && (focusRoomId ? RoomScope.displayId(roomOfLocalTile(ip.x, ip.y)) === focusRoomId : linked)
        ? RoomScope.inboxPlate(l.name, s, reading, room, text => ctx.measureText(text).width, linked) : reading;
      if (!lines) continue;
      let tw = lwPlateW.get(lines[0]);
      if (tw == null) { tw = ctx.measureText(lines[0]).width; if (lwPlateW.size > 64) lwPlateW.clear(); lwPlateW.set(lines[0], tw); }
      const w = tw + 6, h = 8, cx = (ip.x + (ip.w || 1) / 2) * T;
      const clampX = x => room ? Math.max(room.x, Math.min(room.x + room.w - w, x)) : x;   // an INBOX at a wall must not hang into the void
      // only spots that stay ON the INBOX's column: a plate drifting across the floor would read as another line's
      // numbers. Above it, above its callout, one row higher; else right under it — centred, or flush to either side.
      const ys = [ip.y * T - 2 - h, ip.y * T - 17 - h, ip.y * T - 26 - h, (ip.y + (ip.h || 1)) * T + 1];
      const xs = [clampX(cx - w / 2), clampX(ip.x * T), clampX((ip.x + (ip.w || 1)) * T - w)];
      let box = null;
      for (const y of ys) {
        if (room && (y < room.y || y + h > room.y + room.h)) continue;
        for (const x of xs) { const b = { x, y, w, h }; if (!taken.some(t => hit(t, b))) { box = b; break; } }
        if (box) break;
      }
      const entry = { lineId: l.lineId, ip, s: s || {}, lines, box, linked, exit: linked && geo.props.find(p => p.t === 'outbox' && p.id === l.outboxes[0]) };
      if (box) taken.push(box);
      out.push(entry);
    }
    ctx.restore();
    lwPlateMemo = out; lwPlateKey = key;
    return out;
  }
  function drawLinePlates(now) {
    if (lwDrawOff) return;
    const plates = lwPlateBoxes(); if (!plates.length) return;
    ctx.save();
    ctx.font = "5.5px 'VT323','Courier New',monospace"; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.shadowBlur = 0;
    ctx.globalAlpha = linkStaleDim ? 0.35 : 1;   // link down → last-known numbers, dimmed like the SHIPPED pallet
    if (typeof RoomScope !== 'undefined') RoomScope.drawPortNames?.(ctx, plates, T, scale);
    for (const p of plates) {
      const b = p.box; if (!b || !propOnScreen(p.ip)) continue;
      if (hoverPlate && !hoverAgent && hoverPlate.lineId === p.lineId) continue;   // the glance says it all while hovered — never two plates
      ctx.fillStyle = '#0d1311'; ctx.fillRect(b.x, b.y, b.w, b.h);
      ctx.strokeStyle = '#3f4c47'; ctx.lineWidth = 0.35; ctx.strokeRect(b.x, b.y, b.w, b.h);
      ctx.strokeStyle = '#4f7f6c'; ctx.lineWidth = 0.5; ctx.beginPath(); ctx.moveTo(b.x + 2, b.y + b.h - 0.8); ctx.lineTo(b.x + b.w - 2, b.y + b.h - 0.8); ctx.stroke();
      ctx.fillStyle = (p.s.failed | 0) > 0 ? '#e7b3a6' : '#b9cfc4';
      ctx.fillText(p.lines[0], b.x + b.w / 2, b.y + b.h / 2 - 0.3);
    }
    ctx.restore();
  }
  /* SEND TO PLATES (2026-10-10) — an OUTBOX whose line hands its finished work on says where, at rest: "SENDS TO LINE B". Read
     from the COMPILED plan's sendTo (the very map the sidecar's handoff runner reads), so a SEND TO the compiler turned off — a
     circle, an INBOX that is gone — shows no plate (its nag says why). Placed in the line plates' own pass: never over a stat
     plate, a nag, a bay plate or a belt; above the OUTBOX first (the SHIPPED pallet owns the floor in front of it). */
  let sendPlateKey = null, sendPlateMemo = [];
  function sendPlateBoxes() {
    if (!routingPlan || !routingPlan.sendTo || !Array.isArray(routingPlan.lines) || !geo || !geo.props) return [];
    const stat = lwPlateBoxes();
    // (an empty stat list is a FRESH [] each call until the server's numbers are known — keyed as null, or this pass re-ran per frame)
    const key = [routingPlan, routingNags, geo, stat.length ? stat : null];
    if (sendPlateKey && sendPlateKey.every((v, i) => v === key[i])) return sendPlateMemo;
    const out = [], taken = [];
    const hit = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
    for (const d of (routingPlan.dockBays || [])) { if (!d.agentId) continue; const b = bayPlateBox(d); taken.push({ x: b.left, y: b.top - 3, w: b.width, h: b.h + 3 }); }
    for (const n of (routingNags || [])) taken.push({ x: n.x * T - 24, y: n.y * T - 16, w: n.w * T + 48, h: 15 });
    for (const bt of (geo.belts || [])) taken.push({ x: bt.x * T, y: bt.y * T + 2, w: T, h: T - 4 });
    for (const s of stat) if (s.box) taken.push(s.box);
    ctx.save();
    ctx.font = "5.5px 'VT323','Courier New',monospace";
    for (const obId of Object.keys(routingPlan.sendTo)) {
      const st = routingPlan.sendTo[obId], ob = geo.props.find(q => q.id === obId);
      if (!st || !ob) continue;
      const text = 'SENDS TO ' + ((station && station.lineName ? station.lineName(st.toLine) || station.lineName(st.intakeId) : null) || 'ANOTHER LINE');   // (the one line name)
      const w = ctx.measureText(text).width + 6, h = 8, cx = (ob.x + (ob.w || 1) / 2) * T;
      const room = lwRoomBox(ob.x, ob.y);
      const clampX = x => room ? Math.max(room.x, Math.min(room.x + room.w - w, x)) : x;
      const ys = [ob.y * T - 2 - h, ob.y * T - 17 - h, ob.y * T - 26 - h, (ob.y + (ob.h || 1)) * T + 9];
      const xs = [clampX(cx - w / 2), clampX(ob.x * T), clampX((ob.x + (ob.w || 1)) * T - w)];
      let box = null;
      for (const y of ys) {
        if (room && (y < room.y || y + h > room.y + room.h)) continue;
        for (const x of xs) { const b = { x, y, w, h }; if (!taken.some(t => hit(t, b))) { box = b; break; } }
        if (box) break;
      }
      if (box) taken.push(box);
      out.push({ obId, ob, text, box, toIntake: st.intakeId, toLine: st.toLine });
    }
    ctx.restore();
    sendPlateMemo = out; sendPlateKey = key;
    return out;
  }
  function drawSendPlates() {
    if (lwDrawOff) return;
    const plates = sendPlateBoxes(); if (!plates.length) return;
    ctx.save();
    ctx.font = "5.5px 'VT323','Courier New',monospace"; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.shadowBlur = 0;
    ctx.globalAlpha = linkStaleDim ? 0.35 : 1;
    for (const p of plates) {
      const b = p.box; if (!b || !propOnScreen(p.ob)) continue;
      ctx.fillStyle = '#0d1311'; ctx.fillRect(b.x, b.y, b.w, b.h);
      ctx.strokeStyle = '#3f4c47'; ctx.lineWidth = 0.35; ctx.strokeRect(b.x, b.y, b.w, b.h);
      ctx.strokeStyle = '#57bd8b'; ctx.lineWidth = 0.5; ctx.beginPath(); ctx.moveTo(b.x + 2, b.y + b.h - 0.8); ctx.lineTo(b.x + b.w - 2, b.y + b.h - 0.8); ctx.stroke();
      ctx.fillStyle = '#9adcb0';
      ctx.fillText(p.text, b.x + b.w / 2, b.y + b.h / 2 - 0.3);
    }
    ctx.restore();
  }
  /* THE HAND-OFF CRATE (SEND TO, 2026-10-10). The sidecar places the NEXT line's work as workitem.placed kind:'handoff'
     { fromOutbox, toIntake } once the sending line's job left its line clean. Drawn as what it is: that line's PRODUCT, lifted out
     of its OUTBOX and carried over to the next line's INBOX on an arc, where it drops in and rides the line as work (ore). Never
     before the sending line's own crate has sunk into that OUTBOX — the placement usually arrives while that crate is still on
     the belt — and never NEITHER: if that crate never comes (no lane drawn, a reload mid-run) the hand-off flies after the same
     grace the dock hand-offs use. Exactly one crate either way; nothing here touches the doc or the plan. */
  const SEND_FLY_MS = 1300;
  const sendCrates = [];             // { p, ob, ib, born, t0 } — t0 = 0 while held
  const outboxSunk = new Map();      // outbox propId -> fnow its last product crate sank
  function placeSendCrate(p) {
    if (!geo || !geo.props || !p.fromOutbox || !p.toIntake) return false;
    const ob = geo.props.find(q => q.id === p.fromOutbox), ib = geo.props.find(q => q.id === p.toIntake);
    if (!ob || !ib) return false;
    p.box = 'product';
    sendCrates.push({ p, ob, ib, born: fnow, t0: 0 });
    if (sendCrates.length > 12) sendCrates.shift();
    return true;
  }
  function clearSendCrates() { sendCrates.length = 0; outboxSunk.clear(); }   // loadStation: the old floor's crates and (recycled) ids
  /* Props live in the local tile frame and each edit derives new prop objects: a crate re-reads its OUTBOX and INBOX by id, so an
     origin shift (a room added at the north/west edge) or a moved prop carries the arc with it. A crate whose OUTBOX or INBOX is
     gone is not dropped — the sidecar really placed that work — it lands now, the way any work the floor cannot arc in does. */
  function reframeSendCrates() {
    if (!sendCrates.length || !geo || !geo.props) return;
    const gone = [];
    for (let i = 0; i < sendCrates.length; i++) {
      const c = sendCrates[i], ob = geo.props.find(q => q.id === c.ob.id), ib = geo.props.find(q => q.id === c.ib.id);
      if (ob && ib) { c.ob = ob; c.ib = ib; } else gone.push(c);
    }
    for (const c of gone) { sendCrates.splice(sendCrates.indexOf(c), 1); landSendCrate(c); }
  }
  function noteOutboxSink(x, y) {
    if (!geo || !geo.props) return;
    for (const q of geo.props) if (q.t === 'outbox' && x >= q.x - 1 && x <= q.x + (q.w || 1) && y >= q.y - 1 && y <= q.y + (q.h || 1)) outboxSunk.set(q.id, fnow);
  }
  const sendArcPts = (c) => {
    const ax = (c.ob.x + (c.ob.w || 1) / 2) * T, ay = (c.ob.y + (c.ob.h || 1) / 2) * T, bx = (c.ib.x + (c.ib.w || 1) / 2) * T, by = (c.ib.y + (c.ib.h || 1) / 2) * T;
    return { ax, ay, bx, by, mx: (ax + bx) / 2, my: Math.max(ay, by) + 1.6 * T };
  };
  function landSendCrate(c) {
    const p = c.p;
    p.box = 'ore';
    const t = (p.agentId && routingPlan && typeof Pipeline !== 'undefined' && Pipeline.sourceFor) ? Pipeline.sourceFor(routingPlan, p.agentId, p.dockId || undefined) : null;
    if (t && convey) convey.enqueueAt(t.x, t.y, p); else dockArrival(p);
    if (typeof SFX !== 'undefined' && SFX.ship) { try { SFX.ship(); } catch (_) { /* a sound never breaks the floor */ } }
  }
  function drawSendCrates() {
    if (!sendCrates.length) return;
    for (let i = sendCrates.length - 1; i >= 0; i--) {
      const c = sendCrates[i];
      if (!c.t0) {   // held until the sending line's own crate sinks at that OUTBOX (or the grace runs out)
        const sunk = outboxSunk.get(c.ob.id);
        if ((sunk != null && sunk >= c.born - 3000) || fnow - c.born >= HANDOFF_GRACE_MS) c.t0 = fnow;
        else continue;
      }
      const k = (fnow - c.t0) / SEND_FLY_MS;
      if (k >= 1) { sendCrates.splice(i, 1); landSendCrate(c); continue; }
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2, u = 1 - e, a = sendArcPts(c);
      const x = u * u * a.ax + 2 * u * e * a.mx + e * e * a.bx, y = u * u * a.ay + 2 * u * e * a.my + e * e * a.by;
      ctx.save();
      ctx.globalAlpha = 0.45; ctx.strokeStyle = '#57bd8b'; ctx.lineWidth = 0.6; ctx.setLineDash([2, 2]);
      ctx.beginPath(); ctx.moveTo(a.ax, a.ay); ctx.quadraticCurveTo(a.mx, a.my, a.bx, a.by); ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 1;
      if (typeof Conveyor !== 'undefined' && Conveyor.drawCrate) Conveyor.drawCrate(ctx, Math.round(x), Math.round(y), 'product');
      else { ctx.fillStyle = '#57bd8b'; ctx.fillRect(Math.round(x) - 2, Math.round(y) - 2, 4, 4); }
      ctx.restore();
    }
  }
  // hover: an INBOX (or its plate) shows the full line reading
  function lwPlateAt(wp) {
    for (const p of lwPlateBoxes()) {
      const ip = p.ip, b = p.box;
      if (wp.x >= ip.x * T && wp.x < (ip.x + (ip.w || 1)) * T && wp.y >= ip.y * T && wp.y < (ip.y + (ip.h || 1)) * T) return p.linked && intakeSampleAt(wp)?.id === ip.id ? { ...p, inbox: true } : p;
      if (b && wp.x >= b.x && wp.x < b.x + b.w && wp.y >= b.y && wp.y < b.y + b.h) return p;
    }
    return null;
  }
  let hoverPlate = null;
  function drawPlateGlance(now) {
    if (lwDrawOff || !hoverPlate || hoverAgent) return;
    const p = hoverPlate, b = p.box;
    screenTag(p.inbox && !p.s.failed && !p.s.unfinished ? 'INBOX  ·  CLICK TO ADD A JOB' : p.lines[2], (p.s.failed | 0) > 0 ? '#e7b3a6' : '#b9cfc4', b ? b.x + b.w / 2 : (p.ip.x + 0.5) * T, b ? b.y - 1 : p.ip.y * T - 2);
  }
  // a belt tile to ship an outbound box from — beside the PRODUCING agent's own bay, not always the hero's.
  // The hero ships from its desk (byte-identical); a crew/summoned agent ships from a belt tile beside ITS
  // body; an unknown agent falls back to the hero desk. (WIRING_AUDIT P3: kill the single-hero-desk assumption.)
  function outboundBeltTile(aid, dockId) {
    if (typeof FloorRoutes!=='undefined' && FloorRoutes.owns(dockId)) return null;
    // 1) the PRODUCING agent's own BAY hookup — finished work leaves from the dock, riding the bay→OUTBOX
    //    lane exactly like a ▸ TEST crate (2026-07-05 fix: the old desk-first order meant a hero with a
    //    belted BAY never shipped a riding crate, because no belt runs to the desk by design).
    //    (multi-bay) from the bay the run was AT when one is known, else the agent's home dock.
    if (aid && routingPlan && routingPlan.bays) {
      const home = routingPlan.entryDock ? routingPlan.entryDock[aid] : null;
      const b = (dockId && routingPlan.bays.find(x => x.agentId === aid && x.propId === dockId))
        || (home && routingPlan.bays.find(x => x.agentId === aid && x.propId === home))
        || routingPlan.bays.find(x => x.agentId === aid);
      const cand = b ? ((b.tiles && b.tiles.length) ? b.tiles : (b.tile ? [b.tile] : [])) : [];
      // a dock can touch several lanes (inbound + outbound): prefer the hookup whose ONWARD flow ships
      // to an OUTBOX — probe from the tile past it, since the hookup itself reads as the bay
      if (cand.length && typeof Pipeline !== 'undefined' && Pipeline.routeFrom && routingPlan.belts) {
        const DV = { E: [1, 0], W: [-1, 0], S: [0, 1], N: [0, -1] };
        for (const c of cand) {
          const d = routingPlan.belts[c.x + ',' + c.y], v = d && DV[d];
          if (!v) continue;
          const nx = c.x + v[0], ny = c.y + v[1];
          if (!routingPlan.belts[nx + ',' + ny]) continue;
          const r = Pipeline.routeFrom(routingPlan, nx, ny);
          if (r && r.outbox) return c;
        }
      }
      if (cand.length) return cand[0];
    }
    // 2) a crew body ships from a belt tile beside where it stands
    if (aid && agent && aid !== agent.id) {
      const b = bodyForAgent(aid);
      if (b && b !== agent) { const tt = tileOf(b.px, b.py); return beltTileNear(tt.x, tt.y, 1, 1); }
      // a CREW agent with no bay and no body has NO honest spawn point — no crate beats a crate
      // materializing on the HERO's lane (wrong-agent reaction; 2026-07-06 audit).
      return null;
    }
    // 3) legacy fallback (HERO only): a belt beside the hero's desk
    return desk ? beltTileNear(desk.tx, desk.ty, desk.w, desk.h) : null;
  }
  /* A COMPLETED RUN SHIPS A CRATE — BUT ONLY IF IT ACTUALLY WORKED (crate-honesty, Andrew's ruling
     2026-07-05): reason 'done' alone is NOT success — a run that ends by politely explaining it couldn't
     do the job is 'done' too. A crate (and the SHIPPED count) requires PROVEN work: ≥1 successful tool
     result or a produced deliverable during the run, tracked from the same bus events the tickers ride.
     Only agent.run.end issues product. A workstation can also carry a text receipt as data. */
  /* Keyed per RUN, not per agent (overlap-safe, 2026-08-11 audit #5): every runtime event carries
     runId, so two overlapping runs at one dock each keep their own proven-work tally — the old
     per-agent slot let run 2's start wipe run 1's tools, and run 1's end delete run 2's tally, so a
     productive overlapped run shipped nothing. `deliverable` is the one event WITHOUT a runId; it
     attributes to the agent's OLDEST live run (same FIFO pairing basis as dockLineWork). */
  const runWork = new Map();         // runId (or agentId when the event has none) -> { agentId, tools, dels }
  const liveRunOrder = new Map();    // agentId -> [runWork keys, oldest first] — attribution for runId-less events
  const runKey = p => (p && (p.runId || p.agentId)) || 'agent';
  function oldestLiveRun(aid) { const l = liveRunOrder.get(aid || 'agent'); return (l && l.length) ? l[0] : null; }
  const shippedRunIds = new Set();   // dedup: run.end can be observed twice (local harness + SSE echo)
  // runId -> summed RECONCILED usd (folded from agent.cost, whose contract requires reconciled:true).
  // This is the ONLY source the product crate's mass may read — never cost.estimate, never run.end's usd
  // (crate-mass honesty: the crate that leaves the line weighs what the run actually cost). Bounded like
  // shippedRunIds; entries are dropped at run.end after the ship decision reads them.
  const runUsdRecon = new Map();
  function runWorked(p) {
    const w = runWork.get(runKey(p));
    return !!(w && (w.tools > 0 || w.dels > 0));
  }
  /* NEVER NEITHER (2026-08-07 conveyor audit). The suppression below is right when the handoff crate
     really comes — but it was unconditional, and the handoff is decided by the SIDECAR, later, against a
     plan that may have been re-posted in between (a floor edit mid-run re-keys the line; the chain gate
     then refuses to advance). Outcome: no handoff crate ever placed, the dock's own crate suppressed, and
     a run the Commander PAID for left no mark on the floor at all — the floor asserting "nothing happened"
     about work that did. So the suppression is now a WAIT, not a drop: hold the dock's crate for the grace
     window, cancel it the moment the upstream handoff is actually placed (intakeMessage cancels on the
     chain item's `from`), and ship it if the handoff never arrives. Exactly one crate either way. */
  const HANDOFF_GRACE_MS = 8000;   // generous: the hop is a real model run being dispatched, not a tick
  /* A dock may hold SEVERAL waits at once (overlapping runs, audit #5): the old single-timer slot made
     run 2's defer CANCEL run 1's held crate outright — paid work erased from the floor. Each wait is
     its own entry; a real handoff cancels the OLDEST (the handoff the sidecar places first belongs to
     the run that ended first), and an expiring wait removes only itself. K waits in, K crates out. */
  const deferredShip = new Map();  // producing agentId -> [{ t: timerId }, ...] oldest first
  function cancelDeferredShip(aid) {
    const q = aid && deferredShip.get(aid);
    if (q && q.length) { clearTimeout(q.shift().t); if (!q.length) deferredShip.delete(aid); }
  }
  function clearDeferredShips() { for (const q of deferredShip.values()) for (const e of q) clearTimeout(e.t); deferredShip.clear(); joinedProducts.clear(); releasedJoinItems.clear(); }
  // A JOINER-capable line can choose different paths through a FILTER. Hold its productive runs
  // until the executor names the actual OUTBOX and the exact runs/work-items in that completed job.
  // Wall-clock time, another job at the same join, and a guessed content tag prove no delivery.
  const joinedProducts = new Map();   // runId -> captured productive work
  const releasedJoinItems = new Set();
  function lineNeedsRelease(dockId, lineId) {
    const plan = routingPlan;
    if (!dockId || !lineId || !plan || typeof Pipeline === 'undefined' || !Pipeline.chainStepDock) return false;
    for (const d of Object.keys(plan.lineOfDock || {})) {
      if (plan.lineOfDock[d] !== lineId) continue;
      for (const tag of ['general', 'code', 'research']) {
        const step = Pipeline.chainStepDock(plan, d, { lineId, tag }, () => 0);
        if (step && (step.join || step.afterJoin)) return true;
      }
    }
    return false;
  }
  function holdJoinedProduct(aid, spec, work, productive = true) {
    // The completion listener clears its tally/cost. Its later SSE echo is not new evidence and
    // must never replace the first completion's productive flag, work-item identity or spend.
    if (!spec.runId || joinedProducts.has(spec.runId)) return;
    dockLineTakeMatching(aid, work);
    const lineId = lineOfWork(work);
    const usd = runUsdRecon.get(spec.runId);
    joinedProducts.set(spec.runId, { spec, lineId, productive, usd: typeof usd === 'number' && isFinite(usd) && usd > 0 ? usd : 0 });
    if (joinedProducts.size > 400) joinedProducts.delete(joinedProducts.keys().next().value);
  }
  function releaseJoinedProduct(p) {
    if (!p || p.box !== 'line-output' || !p.workitemId || !p.outboxId || !p.lineId) return;
    if (releasedJoinItems.has(p.workitemId)) return;
    releasedJoinItems.add(p.workitemId);
    if (releasedJoinItems.size > 400) releasedJoinItems.delete(releasedJoinItems.values().next().value);
    const ids = new Set(Array.isArray(p.workitemIds) ? p.workitemIds : []);
    let worked = false, usd = 0;
    for (const [runId, rec] of joinedProducts) {
      if (rec.lineId !== p.lineId || (runId !== p.entryRunId && !ids.has(rec.spec.workitemId))) continue;
      worked = worked || rec.productive; usd += rec.usd; joinedProducts.delete(runId);
    }
    if (!worked || !convey || !routingPlan) return;   // unseen/talk-only jobs never invent product
    const out = (routingPlan.outs || []).find(o => o.propId === p.outboxId);
    if (!out || !out.tile || (routingPlan.lineOfProp || {})[p.outboxId] !== p.lineId) return;
    const weight = typeof Conveyor !== 'undefined' && Conveyor.weightForUsd ? Conveyor.weightForUsd(usd) : 0;
    // Start at the proven OUTBOX inlet: replaying a guessed route from the last bay can take the
    // other FILTER exit or pass a JOINER twice. The receipt proves this final belt tile was reached.
    convey.enqueueAt(out.tile.x, out.tile.y, { outbound: true, box: 'product', weight,
      workitemId: p.workitemId, agentId: p.agentId || '', dockId: p.dockId || null, lineId: p.lineId });
  }
  /* FIRST SHIP (2026-10-12): the gold toast, the milestone and the line's pulse say a line SHIPPED for the first time, so they
     answer to the record the plate's SHIPPED counts: the sidecar's shipment receipts (line-shipments — a clean, PRODUCTIVE job of
     that line reached its OUTBOX, counted once). Never this browser's memory alone, never today's count: a line that shipped
     before this page loaded, while this window slept, in another window or under an older build has had its FIRST SHIP.
       • shipBase — each line's SHIPPED over everything the record keeps (?since=1: the stats route reads its whole kept window),
         from a read made BEFORE the receipt. A line with no count there is UNKNOWN, never 0, and nothing is claimed for it; the
         count is re-read when the floor gains a line, a line's job starts, the stream reconnects, or the station changes.
       • the executor's terminal receipt (workitem.delivered box 'line-output': THAT line reached THAT OUTBOX) asks. A line whose
         FIRST SHIP is spent (Build.lineShipSpent — said here, learned from the record, or delivered on under an older build) or
         whose count was already above 0 reads nothing; a line at 0 reads once more, and FIRST SHIP is said only when the record
         now holds a shipment for it (0 -> 1+ across this receipt). A talk-only job reaches the OUTBOX and mints nothing, so it
         says nothing; a crate sinking at a chute — a direct COMMS order rides one too — never asks at all.
     Once per receipt (the SSE echo delivers it twice); Build says first; a read that fails announces nothing. Returns the
     check's promise (null when nothing is read) for the test seam. */
  /* A LINE'S NAME off the floor (2026-10-12) — for the surfaces that name a line by its id away from the floor: DELIVERABLES › TO
     REVIEW, a hand-off crate's title, FIRST SHIP. ONE rule, the floor's: a line is called by its first NAMED INBOX, else LINE <the
     letter of its first INBOX>. The station's own resolver says it when the station carries one (station.lineName); until then the
     compiled plan says the same (compileRoutingPlan's rec.name IS the first named INBOX's label) — nothing is compiled per call.
     null = no line with an INBOX has that id on this floor (the caller keeps its own fallback). */
  function lineNameOf(lineId) {
    if (lineId == null || lineId === '') return null;
    const id = String(lineId);
    if (station && typeof station.lineName === 'function') { try { return station.lineName(id) || null; } catch (e) { return null; } }
    const rec = routingPlan && Array.isArray(routingPlan.lines) ? routingPlan.lines.find(l => l && String(l.lineId) === id) : null;
    const iid = rec && Array.isArray(rec.intakes) ? rec.intakes[0] : null;
    if (!iid) return null;
    if (rec.name && typeof Pipeline !== 'undefined' && Pipeline.lineWord) return Pipeline.lineWord(rec.name, null);
    const letter = station && typeof station.lineLetter === 'function' ? station.lineLetter(iid) : null;
    return letter ? 'LINE ' + letter : null;
  }
  const firstShipSeen = new Set();
  const firstShipPending = new Set();   // lines whose post-receipt read is in flight: a count read meanwhile leaves their FIRST SHIP to it
  let shipBase = { known: false, byLine: {} };
  let shipSeq = 0, shipApplied = 0, shipBaseReading = false, shipBaseHash = null;
  const hasCount = (id) => shipBase.known && Object.prototype.hasOwnProperty.call(shipBase.byLine, id);
  function readShipCounts() {
    const seq = ++shipSeq;
    return fetch(apiUrl('/api/routing/lines/stats?since=1'), { cache: 'no-store' })
      .then(r => (r && r.ok ? r.json() : null))
      .then(j => {
        if (!j || !Array.isArray(j.lines)) return null;
        const by = {};
        // a line whose SHIPPED the sidecar could not read (null: an unreadable record) stays unknown — never 0
        for (const l of j.lines) if (l && l.lineId && typeof l.shipped === 'number' && isFinite(l.shipped)) by[String(l.lineId)] = l.shipped;
        if (seq > shipApplied) {   // a read answering late never overwrites a newer one
          shipApplied = seq; shipBase = { known: true, byLine: by };
          // a line the record shows SHIPPED has spent its FIRST SHIP — quietly (no toast for a shipment this page did not see)
          if (typeof Build !== 'undefined' && Build.markLineShipped) for (const id of Object.keys(by)) if (by[id] > 0 && !firstShipPending.has(id)) Build.markLineShipped(id);
        }
        return by;
      })
      .catch(() => null);   // (offline / a refused read: the counts stay as they were)
  }
  function refreshShipBase() {
    if (shipBaseReading || typeof fetch === 'undefined') return;
    shipBaseReading = true; shipBaseHash = routingPlan ? routingPlan.hash || '' : null;
    readShipCounts().then(() => { shipBaseReading = false; });
  }
  // does the posted floor have a line with no count yet (a new line, a reload)? — then the counts are read again (once per plan)
  function shipBaseStale() {
    if (!shipBase.known) return true;
    const lines = routingPlan && Array.isArray(routingPlan.lines) ? routingPlan.lines : [];
    return lines.some(l => l && l.lineId && !hasCount(String(l.lineId))) && shipBaseHash !== (routingPlan.hash || '');
  }
  /* the channel stream (re)connected and finished its replay (the bridge's open(): stream 'ready'): a line may have shipped while the
     stream was down (a receipt the server no longer replays) — this page's counts are no baseline any more; read them again before
     the next receipt is judged. Its own function, called AFTER the bridge's authoritative snapshot: FIRST SHIP's bookkeeping never
     stands between a replay and the state refresh it owes (conveyor-final repair: inlined ahead of fetchSnapshot inside the
     bridge's catch-all, any throw here silently skipped the reconciliation — test/channels.sse). */
  function forgetShipBase() {
    shipBase = { known: false, byLine: {} }; shipApplied = shipSeq; shipBaseReading = false; refreshShipBase();
  }
  function noteFirstShip(p) {
    if (!p || p.box !== 'line-output' || !p.lineId || !p.outboxId || !p.workitemId || firstShipSeen.has(p.workitemId)) return null;
    firstShipSeen.add(p.workitemId);
    if (firstShipSeen.size > 400) firstShipSeen.delete(firstShipSeen.values().next().value);
    if (typeof Build === 'undefined' || !Build.noteLineShipped || typeof fetch === 'undefined') return null;
    const id = String(p.lineId);
    if (Build.lineShipSpent && Build.lineShipSpent(id)) return null;   // said, learned, or delivered on before: nothing to read
    if (!hasCount(id)) { refreshShipBase(); return null; }             // no count from before this receipt: no claim
    if (shipBase.byLine[id] > 0) { if (Build.markLineShipped) Build.markLineShipped(id); return null; }   // it shipped before
    firstShipPending.add(id);
    return readShipCounts().then(by => {
      firstShipPending.delete(id);
      const now = by ? by[id] : undefined;
      if (typeof now !== 'number' || !(now > 0)) return;   // unknown, or this job minted nothing: no claim
      const receipt = Build.noteLineShipped(p.outboxId, id);
      if (!receipt || !receipt.first) return;
      firstShipPulse = { at: (typeof performance !== 'undefined') ? performance.now() : fnow, tiles: receipt.tiles };   // the wall clock: this answer lands between frames
      motionWake();   // STILL: the FIRST SHIP pulse starts on the next vsync (this answer lands between frames)
      if (typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify('FIRST SHIP · ' + (lineNameOf(id) || receipt.name), 'gold');
      if (typeof SFX !== 'undefined' && SFX.milestone) SFX.milestone();
    });
  }
  // the crate's MASS must be read NOW: run.end drops runUsdRecon the instant this returns, so a deferred
  // ship that re-read it later would weigh every crate 0 (crate-mass honesty).
  function productCrateSpec(p) {
    const w = (typeof Conveyor !== 'undefined' && Conveyor.weightForUsd) ? Conveyor.weightForUsd(runUsdRecon.get((p && p.runId) || '')) : 0;
    // LINE WATCH (additive): the run it came from, so the crate card can show its recorded outcome
    return { outbound: true, box: 'product', weight: w, workitemId: (p && p.workitemId) || (runWork.get(runKey(p)) || {}).workitemId || '', runId: (p && p.runId) || '', agentId: (p && p.agentId) || '' };
  }
  function emitProductCrate(aid, spec, dockId) {
    if (!convey) return;
    if (dockId && spec && !spec.dockId) spec.dockId = dockId;   // LINE WATCH: the bay it ships from (card route)
    const t = outboundBeltTile(aid, dockId);
    if (t) { convey.enqueueAt(t.x, t.y, spec); motionWake(); }   // STILL: a crate released by the hand-off grace timer rides from the next vsync
  }
  function shipProductCrate(p) {
    if (!convey) return;
    // A NON-TERMINAL STAGE SHIPS NOTHING OUT — *WHEN ITS WORK IS THE LINE'S*. If this dock's output hands off
    // to another dock, its product IS the handoff crate (drawn when the sidecar places the next stage's
    // work-item) — also spawning a ship-out crate here would draw the same work leaving twice, once toward a
    // door it never went through.
    // BUT a DIRECT ORDER at the same dock hands off to nobody (work belongs to a line, 2026-08-07): no chain
    // crate is coming, so suppressing this one would erase real, delivered work from the floor. The dock's
    // belts still say "hands off to X"; what decides is whether THIS run's work belonged to X's line.
    const cAid = (p && p.agentId) || '';
    const rid = (p && p.runId) || '';
    // dedup FIRST (run.end is observed twice — local harness + SSE echo) so an echo can't arm two waits
    if (rid) { if (shippedRunIds.has(rid)) return; shippedRunIds.add(rid); if (shippedRunIds.size > 400) shippedRunIds.clear(); }
    // MASS = the run's real reconciled cost (cargoProduct's contract) — the old hardcoded 0.3 drew every
    // crate mid-weight regardless of spend. Conveyor.weightForUsd maps reconciled usd -> 0..1; a run with
    // no reconciled cost ships weight 0 (the back-compat light look), never an estimate.
    const spec = productCrateSpec(p);
    // LineWatch pairs starts to their exact placement. Two runs by one agent can finish out of order;
    // use that recorded bay/line, falling back to the legacy queue only when no run record exists.
    const work = dockWorkForRun(p);
    if (!work || !(work.dockId || work.lineId)) return;
    const runDock = work && work.dockId ? work.dockId : null;
    if (work && !lineOfWork(work)) {
      dockLineTakeMatching(cAid, work);
      emitProductCrate(cAid, spec, runDock);
      return;
    }
    const dch = (runDock && routingPlan && routingPlan.dockChains) ? routingPlan.dockChains[runDock] : null;
    const ch = dch || ((cAid && routingPlan && routingPlan.chains) ? routingPlan.chains[cAid] : null);
    const hasNext = !!(ch && ch.next && ch.next.length);
    if (lineNeedsRelease(runDock, lineOfWork(work))) { holdJoinedProduct(cAid, spec, work); return; }
    // consume THIS run's placement entry (oldest first) — never cancel a sibling run's held crate
    if (hasNext && lineOfWork(dockLineTake(cAid))) {
      const q = deferredShip.get(cAid) || [];
      const entry = {};
      entry.t = setTimeout(() => {
        const l = deferredShip.get(cAid);
        if (l) { const i = l.indexOf(entry); if (i >= 0) l.splice(i, 1); if (!l.length) deferredShip.delete(cAid); }
        emitProductCrate(cAid, spec, runDock);
      }, HANDOFF_GRACE_MS);
      q.push(entry);
      deferredShip.set(cAid, q);
      return;
    }
    if (!hasNext && runDock) dockLineTake(cAid);   // a terminal BAY's run consumes its entry too (multi-bay)
    emitProductCrate(cAid, spec, runDock);
  }
  // an unproductive run produced no deliverable — ride a red-hot SLAG crate off the PRODUCING agent's bay
  // carrying its post-mortem one-liner, so the failed outcome is visible leaving the line.
  function enqueueSlag(diag, aid, run) {
    if (!convey) return;
    // LINE WATCH: the bay this dead run was AT is known from its confirmed start (linewatch pairing); the oldest
    // placement entry is the fallback (it can be a stale entry left by an earlier failed run)
    const lr = (watch && run && run.runId) ? watch.run(run.runId) : null;
    const w = lr || dockWorkPeek(aid);
    if (!w || !(w.dockId || w.lineId)) return;
    const t = outboundBeltTile(aid, w && w.dockId ? w.dockId : null);
    const clean = s => String(s || '').replace(/\bspend\b/ig, 'run resources').replace(/\bdollars?\b/ig, 'limits');
    if (t) convey.enqueueAt(t.x, t.y, { outbound: true, box: 'slag', postmortem: (diag && (clean(diag.title) + ' - ' + clean(diag.fix))) || 'unproductive run',
      runId: (run && run.runId) || '', agentId: aid || '', dockId: (w && w.dockId) || '', lineId: (w && w.lineId) || '', reason: (run && run.reason) || '' });   // LINE WATCH: the card resolves the dead run
  }
  /* ---------- crew bodies (the OTHER agents, standing at their bays) ---------- */
  // a LIGHT body: the full agent field-shape (so SPRITES.drawBody/drawFallback never choke) but STATIC —
  // it never ticks/paths. It only receives work (a say bubble + a wake ripple + a bay work-glow).
  function makeCrewBody(aid, name, color, fx, fy, skin) {
    return {
      id: aid, agentId: aid, name: name || aid, color: color || '#5ad0ff', skin: skin || DATA.DEFAULT_SKIN, crewBody: true,
      // P2 STABLE HOME: the spawn foot tile, pinned ONCE here. anchorFor's deskless leash-fallback reads this
      // (never the live px/py) so a wandering body's leash stays CENTRED ON ITS SPAWN SPOT and does not ratchet
      // across the floor in DEFAULT_LEASH hops as it strolls (A2 'bounded leash' / world.js anchor note: stable home).
      home: tileOf(fx, fy),
      px: fx, py: fy, dir: 'south', state: 'idle', sitting: false, working: false, unplaced: false,
      // `phase` stays an INTEGER (phaseOf indexes PHASES[] with it); `aph` is the FLOAT sprite offset — see the hero's note.
      phase: U.hash('' + aid) % 6, aph: (U.hash('' + aid) % 600) / 100, target: null, pathPts: null, pathIdx: 0, idleUntil: 0, goal: null, say: { text: '', until: 0 },
      usingProp: null, useUntil: 0, useFace: 'south', useSit: false, watchProp: null,
      lastFun: null, lastFunUntil: 0,
      deskVisitCd: 0, exploreCd: 0,
      seated: false, seatPx: 0, seatPy: 0, seatKey: null, pendSeat: null,
      glance: null, glanceCd: 0, nextFidget: 0, studyUntil: 0, noticeCd: 0, studyKey: null,
      summonGlanceCd: 0,   // Tier C / C-Beat1: per-observer refractory (mirrors the hero literal) — runtime-only
      neighborGlanceCd: 0, // Tier C / C-Beat2: per-body mutual-glance cooldown (mirrors the hero literal) — runtime-only
      barJoinCd: 0, barJoinUntil: 0,
      wakeAt: 0, workUntil: 0,
      // B0 — FULL ENGINE STATE SHAPE (additive, runtime-only): mirror the hero literal (spawn ~346-367) so a
      // crew body reads real meters/temperament when Tier B2 routes the sentience engine through it (stepCrew →
      // crewEngineStep, with self=b). Every field is per-body: a FRESH needs object and a NEW fond Map (never a
      // shared reference) so no body ever
      // reads/mutates another's state (J2). Determinism: needs seeded via U.irnd, temperament via makePersonality
      // (U.hash, no RNG) — no Math.random/Date.now (J5).
      pers: makePersonality(aid),
      needs: { rest: U.irnd(72, 92), stim: U.irnd(72, 92), social: U.irnd(72, 92) },   // born content (same init as the hero)
      lastTaskAt: 0, thinkUntil: 0, settleUntil: 0, trackUntil: 0,
      quirkKind: null,
      placeTarget: null, removeId: null,
      roundsQueue: null, roundsCd: 0,
      fond: new Map(), revisitCd: 0,   // SPATIAL MEMORY: a NEW Map per body — never shared
      pauseUntil: 0, pauseLook: null, pauseCd: 0, yieldCd: 0, lookBackCd: 0,
      attn: null, drive: null, driveUntil: 0,   // CONTINUITY OF ATTENTION — per-body like every sibling field (never shared)
      stilling: false,
      inspectNovel: null, lookCd: 0,   // lazily-read engine fields (arrive/planInspect/maybeGlance) seeded so first read isn't undefined
      // per-body cooldown gates the engine reads via self (quirkCd/offbeatCd are now per-body in maybeQuirk/offbeat —
      // no swarm-wide lockstep; placeCd/mournCd seeded for the same per-body discipline as B3 generalizes those gates).
      quirkCd: 0, offbeatCd: 0, placeCd: 0, mournCd: 0
    };
  }
  // reconcile `crew` with the plan's bound bays: one light body per bay (except the hero's own), standing at
  // the bay prop's foot. Reuses existing bodies by agentId so a re-bake doesn't wipe a live say bubble.
  function syncCrewFromPlan() {
    // No bound bays (or no geo yet): drop the plan-derived crew, but KEEP summoned bodies — a summoned-but-unbound
    // agent has no bay, so an empty plan must NOT wipe it (else it vanishes on the next rederive, e.g. a build toggle).
    if (!routingPlan || !routingPlan.bays || !routingPlan.bays.length || !geo) {
      for (const b of crew) if (!b.summoned) seizeFromIdle(b);
      crew = crew.filter(b => b.summoned);
      if (geo) refootStranded();   // the no-bays plan used to SKIP the stranded re-foot entirely — a summoned body off the floor (pre-geo {0,0} park, a refit) stayed in the void forever (2026-07-12)
      sweepAgentMaps(); return;
    }
    const want = new Map();
    // ONE BODY PER AGENT, AT ITS HOME DOCK (multi-bay, 2026-09-22): a multi-dock agent stands at its entry dock
    // (the plan's entryDock) — it used to be "the last bay wins"; its other bays never pull the body over.
    const homeOf = aid => (routingPlan.entryDock && routingPlan.entryDock[aid]) || null;
    for (const bay of routingPlan.bays) {
      if (agent && bay.agentId === agent.id) continue;                 // the hero already represents its own bay
      const h = homeOf(bay.agentId);
      if (h && routingPlan.bays.some(x => x.propId === h)) { if (bay.propId !== h) continue; }   // stand at HOME
      else if (want.has(bay.agentId)) continue;                        // no hooked home: the first bay
      const p = geo.props && geo.props.find(pp => pp.id === bay.propId);
      if (!p) continue;
      // foot IN FRONT of the bay (south approach, PropAnchor side-fallback) — never inside the bay's own
      // footprint: a body footed on the bay's bottom tile sits one pixel above the bay's y-sort line, so the
      // taller bay sprite draws OVER it and the agent reads as missing (the every-relaunch "agents hiding
      // behind their bay" bug, 2026-07-07). A walled-in bay / missing module falls back to the old
      // bottom-centre foot so the body still exists somewhere rather than nowhere.
      let f = null;
      if (typeof PropAnchor !== 'undefined') {
        const a = PropAnchor.deriveAnchor(p, geo, { approach: 'south', extra: blocked });
        if (a) f = footOf(a.tx, a.ty);
      }
      want.set(bay.agentId, f || { x: (p.x + (p.w > 1 ? 1 : 0)) * T + T / 2, y: (p.y + (p.h || 1) - 1) * T + T - 1 });
    }
    for (const b of crew) if (!b.summoned && !want.has(b.agentId)) seizeFromIdle(b);
    crew = crew.filter(b => b.summoned || want.has(b.agentId));        // drop plan bodies whose bay is gone; KEEP summoned crew
    for (const [aid, pos] of want) {
      const b = crew.find(x => x.agentId === aid && !x.summoned);
      if (b) { b.px = pos.x; b.py = pos.y; }
      else if (!crew.some(x => x.agentId === aid)) crew.push(makeCrewBody(aid, aid, crewColor(aid), pos.x, pos.y));
    }
    refootStranded();   // a refit may have moved the floor under a summoned body — re-foot any that no longer stand on a walkable tile.
    sweepAgentMaps();   // E6b: an agent dropped from the roster leaves per-agent map entries — evict them here
  }
  // re-foot every SUMMONED body that no longer stands on a walkable tile (plan-derived bodies are
  // re-set at their bay foot by syncCrewFromPlan itself; a deliberately-fallback bay foot may sit on
  // the bay footprint, so they are excluded). Re-pins the leash home too: the spawn spot genuinely
  // moved (A2 stays centred on the new home). Seated/desk-sitting bodies legitimately render on a
  // prop tile — never evict those.
  function refootStranded() {
    if (!geo) return;
    for (const b of crew) {
      if (!b.summoned || b.seated || b.sitting) continue;
      const t = tileOf(b.px, b.py);
      if (!geo.walkable(t.x, t.y, blocked)) { const f = workerFoot(); b.px = f.x; b.py = f.y; b.home = tileOf(f.x, f.y); }
    }
  }
  /* Lane E6b — roster-change map sweep. The per-agent maps (heat/deskProg/xp/computeOk) and the pairwise social
     cooldown accumulate an entry per agent id that appears; a roster removal (a bay unbound, a summoned worker
     retired) used to leave those entries behind to grow unbounded on a 24/7 station. Called from the one place
     roster membership is reconciled (syncCrewFromPlan), it clears entries for ids no longer present (hero + live
     crew are always kept). NOTE: `seenCount` is deliberately EXCLUDED — it is keyed by prop-id/belt studyKey, not
     agentId (see its set/get sites), so sweeping it here by agent id would wrongly drop prop-familiarity state. */
  function sweepAgentMaps() {
    const live = new Set();
    if (agent && agent.id) live.add(agent.id);
    for (const b of crew) if (b && b.agentId) live.add(b.agentId);
    for (const m of [heatByAgent, deskProg, xpByAgent, computeOkCache]) {
      for (const k of Array.from(m.keys())) if (!live.has(k)) m.delete(k);
    }
    for (const k of Array.from(socialPairCd.keys())) {      // "idA|idB" — drop the pair if EITHER side is gone
      const parts = String(k).split('|');
      if (!live.has(parts[0]) || !live.has(parts[1])) socialPairCd.delete(k);
    }
  }
  // the body that runs a given agentId: the hero, a crew body, or null (caller falls back to the hero)
  function bodyForAgent(aid) {
    if (!aid) return null;
    if (agent && aid === agent.id) return agent;
    return crew.find(b => b.agentId === aid) || null;
  }

  /* ---------- summoned workers (real, independent crew bodies) ----------
     A SUMMONED agent (App.summonAgent) has no routing-plan bay, so it isn't a plan-derived crew body — it's
     an app-level worker that stands at its own spot in the spawn room and visibly WORKS (lit + typing pose)
     while its REAL run is in flight. It reuses the crew render path entirely; the hero is never touched. */
  // a distinct walkable standing spot, fanned out from the spawn-room centre so summoned crew don't stack.
  function workerFoot(aid) {
    const desk = aid && typeof deskPropFor === 'function' && deskPropFor(aid), seat = desk && deskSeat(desk), t = seat ? { x: seat.tx, y: seat.ty + 1 } : spawnTileLocal();
    const ring = [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2], [2, 2], [-2, -2], [3, 1], [-3, 1], [1, 3], [-1, -3], [3, -2]];
    const seen = new Set(crew.filter(b => b.summoned).map(b => { const tt = tileOf(b.px, b.py); return tt.x + ',' + tt.y; }));
    // Reserve the hero's tile so a specialist never spawns under another body.
    if (agent && !agent.unplaced) { const ht = tileOf(bodyPosX(agent), bodyPosY(agent)); seen.add(ht.x + ',' + ht.y); }
    for (let i = 0; i < ring.length; i++) {
      const tx = t.x + ring[i][0], ty = t.y + ring[i][1];
      if (geo && geo.walkable(tx, ty, blocked) && !seen.has(tx + ',' + ty)) return footOf(tx, ty);
    }
    return footOf(t.x, t.y);
  }
  // give a summoned agent a real floor body (idempotent). Static like crew, but flagged `summoned` so the
  // floor-reset paths (loadStation / syncCrewFromPlan) preserve it, and lit by setActivityFor on a real run.
  function spawnAgent(a) {
    if (!a || !a.id || (agent && a.id === agent.id)) return;
    // already on the floor as a plan-derived bay body (loadStation's rederive runs before this on boot):
    // REHYDRATE its inner life instead of bailing. `summoned` is runtime-only, so across a relaunch a
    // bay-bound roster agent otherwise freezes at its bay foot (stepCrew gates the sentience engine on the
    // flag) and VANISHES outright if its bay is later deleted (syncCrewFromPlan keeps only summoned bodies
    // when a bay disappears) — while the manifest/dossier still list it. The law this restores: a roster
    // agent ALWAYS has a live floor body; its bay decides where it homes, never whether it exists (2026-07-07).
    const ex = crew.find(b => b.agentId === a.id);
    if (ex) {
      ex.summoned = true;
      // loadStation derives bay-bound bodies from the floor plan before App replays the saved roster. The plan
      // knows only the agent id, so that provisional body carries the default skin/id label/synthetic color.
      // Rehydrate the roster-owned display identity here too; returning with only `summoned` restored made every
      // bay-bound agent LOOK reset after relaunch even though its dossier still held the chosen skin.
      if (a.name) ex.name = a.name;
      if (a.color) ex.color = a.color;
      if (a.skin && typeof DATA !== 'undefined' && DATA.SKINS && DATA.SKINS[a.skin]) ex.skin = a.skin;
      return;
    }
    const f = geo ? workerFoot(a.id) : { x: 0, y: 0 };                        // pre-geo: parked at origin, re-footed on first syncCrewFromPlan
    const b = makeCrewBody(a.id, a.name || a.id, a.color || crewColor(a.id), f.x, f.y, a.skin);
    b.summoned = true; b.wakeAt = (typeof performance !== 'undefined') ? performance.now() : fnow;   // a small materialize ripple (the wall clock: a spawn lands between frames)
    b.idleUntil = fnow + U.irnd(1400, 3200);                              // hold a beat after materializing, then it strolls
    crew.push(b);
    greetNewcomer(b, fnow);                                               // somebody on the floor goes over to say hello
  }
  /* THE WELCOME (2026-08-08, Andrew: "agents should greet one another when a new one is spawned,
     perhaps they will walk up to one another and wave"). A body materializing on the floor is an
     EVENT, so this fires off the event rather than waiting for the ambient social lane — the same
     shape as the Tier C summon-glance, which also fires off an event instead of a dice roll.

     It reuses the D3 huddle wholesale: the greeter walks over, both wave as they settle, they take
     turns in the silent exchange, and they part with a wave. So it costs one function, inherits
     every existing safety property (one encounter station-wide, zone-clamped targets, work seizes
     instantly, the hard timeout), and CANNOT stack — if an encounter is already live, the newcomer
     simply arrives unremarked, which is honest. The station LANE cooldown is deliberately bypassed
     (a welcome is not ambient chatter) but the fired encounter still arms it, so a burst of spawns
     produces ONE welcome, not one per body. */
  function greetNewcomer(newBody, now) {
    if (!newBody || newBody.unplaced || !geo || socialBeat || reduceMotion()) return false;
    // Not during BOOT: replaying a saved roster spawns every body at once, and nobody welcomes a
    // floor that is still materializing. (This deliberately does NOT key on firstWakeDone — that
    // latch only ever fires for a brand-new agent's awakening ceremony, so on every resumed save it
    // stays false forever and would have silently disabled the welcome for good.)
    if (!agent || agent.unplaced || agent.goal === 'firstwake') return false;
    if (!floorLiveAt || (now - floorLiveAt) < 8000) return false;
    const keep = self;
    try {
      let best = null;
      for (const other of allBodies()) {
        if (!other || other === newBody || other.unplaced) continue;
        self = other;                                                     // socialEligible/zoneFor read the CURRENT body
        if (!socialEligible(other, now)) continue;
        if (!bodiesInSight(other, newBody)) continue;                     // greeter must be able to SEE the arrival: this scan is its own (not neighborsOf), and planHuddle's sightline gate would otherwise just fail the plan and produce no welcome at all rather than picking someone who can
        const d = Math.hypot(other.px - newBody.px, other.py - newBody.py);
        if (!best || d < best.d) best = { body: other, d };
      }
      if (!best) return false;
      self = best.body;
      return planHuddle(best.body, newBody, now);                         // walks, waves, exchanges turns, parts
    } finally { self = keep; }                                            // MANDATORY restore (B1) — spawnAgent runs outside the engine loop
  }
  // rename a placed body (hero or crew) so its floor nameplate follows a dossier rename. DISPLAY-ONLY: the
  // agentId that keys crew/anchors/engine-state never changes, so this can't disturb any body's identity.
  function relabel(id, name) {
    const nm = String(name || '').trim();
    if (!id || !nm) return false;
    if (agent && agent.id === id) { agent.name = nm; return true; }
    const b = crew.find(x => x.agentId === id);
    if (b) { b.name = nm; return true; }
    return false;
  }
  // DOSSIER › DELETE AGENT: pull a summoned crew body off the floor for real. Only ever removes a CREW body —
  // the hero (agent) is never a crew entry and can't be reached here (guarded by the caller too). Idempotent:
  // returns true if a body was removed. Any transient locks referencing the body (a chase, a social encounter)
  // self-heal next tick because their partner-broken checks already treat a missing/absent body as torn.
  function despawnAgent(agentId) {
    if (!agentId || (agent && agentId === agent.id)) return false;   // never the hero
    const i = crew.findIndex(b => b.agentId === agentId);
    if (i < 0) return false;
    if (chaseId === agentId) chaseId = null;   // drop any active chase lock addressed to the gone body (sweepChase would clear it next tick anyway)
    seizeFromIdle(crew[i]);   // release its furniture reservation before the body becomes unreachable
    crew.splice(i, 1);
    return true;
  }
  // DOSSIER › CHANGE SKIN: repoint a live body's sprite set. Display-only — the agentId, position, engine state
  // and foot-anchor are untouched; only which DATA.SKINS entry drawBody looks up changes, so the LOCKED
  // pixelation + foot-padding rules still apply (we change WHICH skin, not how a skin renders). Works for the
  // hero and for a summoned crew body.
  function setSkin(agentId, skin) {
    const sk = String(skin || '').trim();
    if (!sk || (typeof DATA === 'undefined' || !DATA.SKINS || !DATA.SKINS[sk])) return false;
    const b = bodyForAgent(agentId);
    if (!b) return false;
    b.skin = sk;
    return true;
  }
  // per-agent activity: the HERO routes to setActivity (byte-identical single-agent path); a summoned crew
  // body lights + takes the working pose while its run is live, and extinguishes when it ends.
  function setActivityFor(agentId, kind) {
    motionWake();   // STILL: a body summoned or released (a poll's reconcile, the TTL sweep, a bus handler) moves on the next vsync
    const now0 = (typeof performance !== 'undefined') ? performance.now() : fnow;
    if (!agentId || (agent && agentId === agent.id)) {
      setActivity(kind);                                                  // HERO: byte-identical single-agent path (the seize itself is in tick)
      if (kind === 'task' || kind === 'thinking') summonGlance(agent, now0);
      if(typeof CrewLife !== 'undefined' && kind==='task' && agent && !awaitPrompt)deckLife.noticeMachine(agent.id,now0);
      return;
    }
    const b = crew.find(x => x.agentId === agentId);
    if (!b) return;                                                       // not yet spawned (e.g. summon mid-flight) — nothing to animate
    // In-place casual "hello" while working a walk-up conveyor BAY: keep working at the BAY instead of teleporting back to desk
    if (kind === 'talk' && b.working && b.taskViaConveyor) { b.dir = 'south'; return; }
    const working = (kind === 'task' || kind === 'thinking');

    if(typeof CrewLife !== 'undefined'){
      if(kind==='talk') {
        if(!b.working && !crewIsAwaiting(b) && (!b._addressed || b.seated || b.social))deckLife.comeToAttention(b,now0);
        return;
      }
      if(working){
        if(b.working&&!crewIsAwaiting(b)){b.workUntil=now0+3600000;return;}
        if(!crewIsAwaiting(b))deckLife.offDutyCut(b,now0,true);
        b._addressed=false;
      }else{
        if(agentRunsLive(b.agentId)>0)return;
        if(b._addressed||b.working)deckLife.standDown(b,now0);
      }
    }
    b.working = working; b.sitting = false; b.dir = working ? 'north' : 'south';   // face away = "at work"; stepCrew seats it at its desk if it has one, else it stands here
    b.workRetryAt = 0;
    if (working) { b.target = null; b.pathPts = null; seizeFromIdle(b); }   // drop any in-flight stroll AND any couch/leisure latch so stepCrew re-paths straight to the chair (J4)
    const now = now0;
    if (working) { b.workUntil = now + 3600000; if (!b.wakeAt || now - b.wakeAt > 1500) b.wakeAt = now; sayAt(b, 'working…'); }
    else { b.workUntil = 0; clearCrewAwait(b, null, false); if (b.say && /working/.test(b.say.text || '')) b.say = { text: '', until: 0 }; }
    if (working && crewIsAwaiting(b)) { b.awaitResumeWork = true; b.working = false; b.say = { text: '', until: 0 }; }
    if (working) gripeNoCompute(b);      // G0.7: sat down to work in a computeless room — one honest complaint, then silence
    if (working) summonGlance(b, now);
    if(typeof CrewLife !== 'undefined' && working && !crewIsAwaiting(b))deckLife.noticeMachine(b.id,now);
  }

  // the WATCHABLE HANDOFF: the lead delegated to worker `toId`. 'spawned' lights the worker (chat.js does NOT
  // drive a DELEGATED worker — its run rides the lead's stream) and flies a box from the lead body to it; 'done'
  // dims it. A direct lerp (no belts needed) so the handoff always reads. No-op for the hero / an unknown body.
  function handoff(fromId, toId, phase) {
    const to = bodyForAgent(toId);
    if (!to || to === agent) return;
    const now = (typeof performance !== 'undefined') ? performance.now() : fnow;
    if (phase === 'done') {
      if (typeof CrewLife !== 'undefined' && agentRunsLive(to.agentId) === 0) deckLife.standDown(to, now);
      if (typeof CrewLife === 'undefined' || !agentRunsLive(to.agentId)) { to.working = false; to.workUntil = 0; to.dir = 'south'; }
      const L = summonLinks.find(k => k.toId === toId && !k.tEnd);
      if (L) L.tEnd = now;
      return;
    }
    if(typeof CrewLife !== 'undefined'){if(!to.working)deckLife.offDutyCut(to,now,true);to._addressed=false;}
    to.working = true; to.sitting = false; to.dir = 'north'; to.target = null; to.pathPts = null; seizeFromIdle(to);   // re-path straight to its desk if it has one (stepCrew), else stand; drop any leisure latch (J4)
    to.workUntil = now + 3600000; if (!to.wakeAt || now - to.wakeAt > 1500) to.wakeAt = now;
    if (!PLATES_ON) sayAt(to, 'on it…');
    gripeNoCompute(to);   // G0.7: a delegated worker in a computeless room complains once too
    const from = bodyForAgent(fromId) || agent;
    if (from && from !== to) {
      handoffBoxes.push({ fromX: from.px, fromY: from.py - 6, toX: to.px, toY: to.py - 6, t0: now, color: to.color || '#5ad0ff' });
      for (let i = summonLinks.length - 1; i >= 0; i--) if (summonLinks[i].toId === toId) summonLinks.splice(i, 1);
      summonLinks.push({ fromId: fromId, toId, t0: now, tEnd: 0 });
    }
    summonGlance(to, now);   // C-Beat1: a delegated worker just started — OTHER idle in-sight bodies 50% glance at it (AFTER its seize, K3)
  }
  // SUMMON LINES — the floor link lead→worker (an elbow: down from the lead's feet, across to the worker's).
  // It grows in (GROW), carries a summon pulse while the worker is on its way, idles as a slow dashed flow while
  // the run lives, then on run end carries the result HOME and fades (BACK + FADE). Bodies are re-read every
  // frame, so the link follows a walking worker to its desk.
  function summonLinkPts(a, b) {
    const ax = bodyPosX(a), ay = bodyPosY(a), bx = bodyPosX(b), by = bodyPosY(b);
    return [{ x: ax, y: ay }, { x: ax, y: by }, { x: bx, y: by }];
  }
  function polyAt(pts, f) {
    let L = 0; for (let i = 1; i < pts.length; i++) L += Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].y - pts[i - 1].y);
    let d = L * Math.max(0, Math.min(1, f));
    for (let i = 1; i < pts.length; i++) {
      const s = Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].y - pts[i - 1].y);
      if (d <= s || i === pts.length - 1) { const k = s ? Math.min(1, d / s) : 1; return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * k, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * k }; }
      d -= s;
    }
    return pts[pts.length - 1];
  }
  function strokePartial(pts, f) {
    let L = 0; for (let i = 1; i < pts.length; i++) L += Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].y - pts[i - 1].y);
    let left = L * f; ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length && left > 0; i++) {
      const s = Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].y - pts[i - 1].y);
      const k = s ? Math.min(1, left / s) : 1;
      ctx.lineTo(pts[i - 1].x + (pts[i].x - pts[i - 1].x) * k, pts[i - 1].y + (pts[i].y - pts[i - 1].y) * k);
      left -= s;
    }
    ctx.stroke();
  }
  function drawSummonLinks(now) {
    if (!summonLinks.length) return;
    const GROW = 450, PULSE = 900, BACK = 900, FADE = 700;
    for (let i = summonLinks.length - 1; i >= 0; i--) {
      const k = summonLinks[i];
      const from = k.fromBayId ? RoomScope.bayLinkOrigin(geo, T, k) : k.fromId ? (bodyForAgent(k.fromId) || agent) : agent, to = bodyForAgent(k.toId);
      const age = now - k.t0, endAge = k.tEnd ? now - k.tEnd : 0;
      if (!from || !to || (k.tEnd && endAge > BACK + FADE)) { summonLinks.splice(i, 1); continue; }
      if (!k.tEnd && age > 5000 && !runStartByAgent.has(k.toId)) k.tEnd = now;   // the worker is no longer running: never a line to nothing
      const pts = summonLinkPts(from, to);
      const col = to.color || '#5ad0ff';
      const alpha = k.tEnd && endAge > BACK ? 1 - (endAge - BACK) / FADE : 1;
      ctx.save();
      ctx.lineCap = 'square'; ctx.lineJoin = 'miter';
      ctx.globalAlpha = 0.5 * alpha; ctx.strokeStyle = '#000'; ctx.lineWidth = 2.2; strokePartial(pts, Math.min(1, age / GROW));   // the floor channel
      ctx.globalAlpha = 0.85 * alpha; ctx.strokeStyle = k.tEnd ? (k.endCol || '#7fd6a4') : col; ctx.lineWidth = 0.8;
      ctx.setLineDash([2, 2]); ctx.lineDashOffset = -now / 160; strokePartial(pts, Math.min(1, age / GROW)); ctx.setLineDash([]);
      // the summon pulse: lead → worker, right after the link lands
      const pt = (age - GROW * 0.5) / PULSE;
      if (pt > 0 && pt < 1) { const p = polyAt(pts, pt); ctx.globalAlpha = alpha; ctx.fillStyle = '#e8f2ff'; ctx.fillRect(Math.round(p.x) - 1.5, Math.round(p.y) - 1.5, 3, 3); ctx.strokeStyle = col; ctx.lineWidth = 0.6; ctx.strokeRect(Math.round(p.x) - 2.5, Math.round(p.y) - 2.5, 5, 5); }
      // the result riding home: worker → lead
      if (k.tEnd && endAge < BACK) { const p = polyAt(pts, 1 - endAge / BACK), rc = k.endCol || '#7fd6a4'; ctx.globalAlpha = 1; ctx.fillStyle = rc; ctx.fillRect(Math.round(p.x) - 2, Math.round(p.y) - 2, 4, 4); ctx.fillStyle = U.shade(rc, 0.45); ctx.fillRect(Math.round(p.x) - 2, Math.round(p.y) - 2, 4, 1); }
      ctx.restore();
    }
  }
  // draw the in-flight handoff boxes (world space, over the entities). A small arced lerp that self-expires.
  function drawHandoffBoxes(now) {
    if (!handoffBoxes.length) return;
    const DUR = 720;
    for (let i = handoffBoxes.length - 1; i >= 0; i--) {
      const b = handoffBoxes[i];
      const t = (now - b.t0) / DUR;
      if (t >= 1) { handoffBoxes.splice(i, 1); continue; }
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;   // easeInOutQuad
      const x = Math.round(b.fromX + (b.toX - b.fromX) * e);
      const y = Math.round(b.fromY + (b.toY - b.fromY) * e - Math.sin(t * Math.PI) * 7);   // a little arc
      ctx.save();
      ctx.globalAlpha = 0.28; ctx.fillStyle = '#000'; ctx.fillRect(x - 2, Math.round(b.toY), 4, 1);   // ground shadow at the destination
      ctx.globalAlpha = 0.92; ctx.fillStyle = b.color; ctx.fillRect(x - 2, y - 2, 4, 4);
      ctx.fillStyle = U.shade(b.color, 0.45); ctx.fillRect(x - 2, y - 2, 4, 1);
      ctx.restore();
    }
  }
  function sayAt(body, text) {
    if (!body) return;
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    body.say = { text: t.slice(0, 160), until: performance.now() + 4200 };
  }
  // G0.7: the one-time "I need a computer here" complaint — spoken the first time a body takes the
  // working pose while its bay room grants no COMPUTE (screens stay dark; the run dies at the gate).
  // The latch resets if the room is later fixed, so a re-broken room earns exactly one fresh gripe.
  function gripeNoCompute(b) {
    if (!b || !b.agentId) return;
    if (computeOkFor(b.agentId)) { b.noComputeGriped = false; return; }
    if (b.noComputeGriped) return;
    b.noComputeGriped = true;
    sayAt(b, U.pick(SELF_NOCOMPUTE));
  }
  // is a BAY prop's bound agent actively working (so the bay lights up)?
  function bayLit(p) {
    if (p.preview) return false;
    if (p.agentId && geo?.homeBays?.[p.agentId]===p.id) {
      const body=bodyForAgent(p.agentId);
      if (body?.working && body.operatorPost?.id===p.id && body.operatorPost.seat) return true;
    }
    return !!p.agentId && (operators ? !!operators.at(p.agentId, p.id) : !!watch && watch.status(p.id, lwNow()).state === 'working');
  }
  // a payload box reached an open end: route it to the bound agent's bay (the SAME bay the box rode to, per the
  // plan) and light THAT body. No bay / unrouted -> the hero receives it, exactly as before (never stalls).
  function onWorkitemDeliver(bx) {
    const p = (bx && bx.payload) || {};
    if (p.outbound) {
      lastOutboxFlash = fnow;   // box reached the OUTBOX -> flash the chute
      noteOutboxSink(bx.x, bx.y);   // SEND TO: a hand-off held for this OUTBOX's crate may fly now
      // A crate sinking here is a picture. Only a recorded line result counts as shipped.
      // slag is NOT a satisfying delivery — skip the relaxed exhale; the post-mortem already fired at run.end
      if (p.box !== 'slag' && agent && !agent.unplaced && activity === 'idle') {   // EXHALE: watch the reply leave, satisfied, then relax (downtime clock resets)
        const ob = geo && geo.props && geo.props.find(q => q.t === 'outbox');
        if (ob) setGlance(dirToward(agent.px, agent.py, (ob.x + 0.5) * T, (ob.y + 0.5) * T), 1100, fnow);
        curiositySay(SELF_DISPATCH, 0.7, fnow); agent.lastTaskAt = fnow;
      }
      return;
    }
    // INBOUND: prefer the agentId the box CARRIES — cron/channel address it explicitly to the run's agent, so the
    // wake reaction lands on exactly the body that runs (server-authoritative; no re-derivation drift). Fall
    // back to the landing tile, then resolveTarget(tag), for an unaddressed box. The work POSE itself is owned by
    // the run-lifecycle binding above, so delivery only wakes the body and NEVER cuts short
    // an already-working body (an active run's glow must outlast this 4s pulse).
    const landed = (routingPlan && routingPlan.bayTileToAgent) ? routingPlan.bayTileToAgent[bx.x + ',' + bx.y] : null;
    const aid = p.agentId || landed || ((typeof Pipeline !== 'undefined' && routingPlan) ? Pipeline.resolveTarget(routingPlan, { tag: p.tag }) : null);
    const body = bodyForAgent(aid);
    // STILL: the ripple starts on the wall clock, as the hero's (wakeIn) does — never a still floor's stale fnow
    if (body && body !== agent) { body.wakeAt = (typeof performance !== 'undefined') ? performance.now() : fnow; if (!(body.workUntil > fnow + 5000)) body.workUntil = fnow + 4000; }
    else { wakeIn(); }   // the hero (or an unrouted box)
  }
  /* ---------- the CAM-HUD ACTIVITY TICKER (stage narration) ----------
     A single diegetic security-camera line at the bottom of the .cam-hud overlay that names WHAT the station
     is doing RIGHT NOW, driven purely by real harness events (agent.run.* / agent.tool_call|result /
     provider.fallback). Truthful telemetry law: nothing shows unless the harness actually emitted it.
     Event-driven only — no rAF loop. Rapid bursts coalesce to ~2 updates/sec, always ending on the latest
     event; after IDLE_MS with no events the line fades to a clean frame. Page reload starts empty. */
  let tickerEl = null;              // the <span class="cam-ticker"> in .cam-hud (created lazily, once)
  let tickerReady = false;          // DOM was set up (or setup was attempted + the overlay was missing)
  let tickerPending = null;         // coalescing buffer: the latest {text, cls} not yet painted
  let tickerLastPaint = 0;          // performance.now() of the last DOM write (throttle floor)
  let tickerCoalesceT = 0;          // setTimeout id for the trailing-edge flush
  let tickerFadeT = 0;              // setTimeout id for the idle fade-out
  const TICKER_MIN_MS = 500;        // ≤ ~2 updates/sec
  const TICKER_IDLE_MS = 7000;      // clean frame after 7s of no activity
  // tool-in-flight state for the STRETCH desk glyph: agentId -> { name, callId } while a tool_call is open.
  const glyphByAgent = new Map();

  // codename for an agentId (hero or crew body), else a short id fallback — never throws.
  function tickerName(aid) {
    const b = bodyForAgent(aid);
    if (b && b.name) return String(b.name);
    return aid ? String(aid).slice(0, 8) : 'AGENT';
  }
  // suit colour for an agentId (inline colour is the established exception for suit tint), else null.
  function tickerSuit(aid) {
    const b = bodyForAgent(aid);
    return (b && b.color) ? String(b.color) : null;
  }
  // tool name → terse HUD glyph: mcp__foo__bar → FOO::BAR, web.search → WEB.SEARCH, else UPPERCASED.
  function tickerTool(name) {
    let n = String(name || '').trim();
    if (!n) return 'TOOL';
    const m = /^mcp__(.+?)__(.+)$/.exec(n);
    if (m) n = m[1] + '::' + m[2];
    return n.replace(/[_-]+/g, '.').toUpperCase();
  }
  function tickerClip(s, max) {
    s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    return s.length > max ? s.slice(0, max - 1) + '…' : s;
  }

  // create the ticker span inside the existing .cam-hud overlay (never touches index.html). Idempotent.
  function setupTicker() {
    if (tickerReady) return;
    tickerReady = true;
    if (typeof document === 'undefined') return;
    const host = document.querySelector('.cam-hud');
    if (!host) return;
    const el = document.createElement('span');
    el.className = 'cam-ticker';
    el.setAttribute('aria-hidden', 'true');   // the SR summary (#stage-summary) is the accessible channel; this is decorative HUD dressing
    host.appendChild(el);
    tickerEl = el;
  }

  // paint one line NOW (bypasses coalescing) — sets HTML (name span may carry a suit tint), tint class, and
  // arms the CRT blip + idle fade. transform/opacity only; instant swap under reduced motion.
  function paintTicker(text, cls, suit) {
    if (!tickerEl) return;
    const now = (typeof performance !== 'undefined') ? performance.now() : Date.now();
    tickerLastPaint = now;
    // structure: "<name> ▸ <rest>" — split on the first " ▸ " so only the codename gets the suit tint.
    let html;
    const sep = ' ▸ ';
    const i = text.indexOf(sep);
    const esc = s => U.esc(s == null ? '' : s);   // one complete impl (escapes & < > " ' — quote-safe if this ever moves into an attr)
    if (i > 0) {
      const nm = esc(text.slice(0, i)), rest = esc(text.slice(i + sep.length));
      const style = suit ? ' style="color:' + esc(suit) + '"' : '';
      html = '<b class="ct-name"' + style + '>' + nm + '</b><span class="ct-sep"> ▸ </span>' + rest;
    } else {
      html = esc(text);
    }
    tickerEl.innerHTML = html;
    // review 9.3: a run's END wears its outcome's own tone (RunOutcome.look: ok · ask · stop · warn · bad) — the ticker had two, so a refusal, a
    // cut reply and every limit painted the failure's red while a stop and a question painted a success's plain line
    for (const t of TICKER_TONES) tickerEl.classList.toggle('cam-ticker--' + t, cls === t);
    // CRT blip: retrigger the one-step enter transition unless the OS asked for less motion.
    tickerEl.classList.remove('cam-ticker--on', 'cam-ticker--blip');
    if (!reduceMotion()) { void tickerEl.offsetWidth; tickerEl.classList.add('cam-ticker--blip'); }
    tickerEl.classList.add('cam-ticker--on');
    // (re)arm the idle fade — a fresh event resets the 7s clock.
    if (tickerFadeT) clearTimeout(tickerFadeT);
    tickerFadeT = setTimeout(() => { if (tickerEl) tickerEl.classList.remove('cam-ticker--on', 'cam-ticker--blip'); tickerFadeT = 0; }, TICKER_IDLE_MS);
  }

  const TICKER_TONES = ['ok', 'ask', 'stop', 'warn', 'bad'];   // RunOutcome.look's tones, each its own .cam-ticker--<tone> (style.css)
  // public entry: queue a line, coalescing bursts to ≤ ~2/sec and always ending on the latest event.
  function pushTicker(text, cls, suit) {
    if (!text) return;
    setupTicker();
    if (!tickerEl) return;
    const now = (typeof performance !== 'undefined') ? performance.now() : Date.now();
    const since = now - tickerLastPaint;
    if (since >= TICKER_MIN_MS && !tickerCoalesceT) { paintTicker(text, cls, suit); return; }
    // inside the throttle window: stash as the pending trailing-edge line and (re)arm one flush timer.
    tickerPending = { text, cls, suit };
    if (!tickerCoalesceT) {
      const wait = Math.max(0, TICKER_MIN_MS - since);
      tickerCoalesceT = setTimeout(() => {
        tickerCoalesceT = 0;
        if (tickerPending) { const q = tickerPending; tickerPending = null; paintTicker(q.text, q.cls, q.suit); }
      }, wait);
    }
  }

  // one app-level EventSource: re-emit validated channel/work-item events onto U.bus, and react in-world
  function connectChannelBridge() {
    if (bridged || typeof U === 'undefined' || !U.bus) return;
    bridged = true;
    // STILL: every harness event that reaches a listener (SSE-bridged or the in-app run stream) wakes a still floor, so what
    // it starts — a body summoned, a crate placed, a desk lighting — is drawn on the next vsync
    if (typeof U.bus.tap === 'function') U.bus.tap(motionWake);
    if (typeof U.bus.tap === 'function') U.bus.tap(restWakeOn);   // IDLE RENDERER (flag): and the few events that are news (REST_WAKE_EVENTS) end the rest as a run does; chatter never does
    setupTicker();   // join the .cam-hud overlay (starts empty — no fake backfill)
    // ── CAM-HUD ACTIVITY TICKER: narrate the latest REAL harness event as one diegetic camera line. ──
    U.bus.on('agent.run.start', p => {
      if (!p || !p.agentId) return;
      const trig = String(p.trigger || '').toLowerCase();
      const tag = (trig === 'schedule') ? ' · ROUTINE' : (trig === 'manual') ? ' · RUN NOW' : (trig === 'event') ? ' · EVENT' : (trig === 'nightshift') ? ' · AUTONOMY' : '';
      pushTicker(tickerName(p.agentId) + ' ▸ RUN INITIATED' + tag, '', tickerSuit(p.agentId));
    });
    U.bus.on('agent.tool_call', p => {
      if (!p || !p.name) return;
      const arg = tickerClip(p.argsSummary, 48);
      pushTicker(tickerName(p.agentId) + ' ▸ ' + tickerTool(p.name) + (arg ? ' · ' + arg : ''), '', tickerSuit(p.agentId));
    });
    // NO per-tool failure tick (2026-07-31). This used to push a red '✗ <summary>' line for every errored
    // tool call — and since successes tick nothing, failure was the ONLY outcome the HUD ever narrated: a
    // research run probing a few blocked sites read as a station-wide malfunction. A negative tool result
    // is the agent working, and the next agent.tool_call line already shows it moving; the COMMS chips
    // keep the per-call truth one click away. Red on this HUD now means one thing: the run itself died.
    // Review 9.3: the error's own CODE first (RunOutcome.ofEnd(null, error)). A provider safety block or a model refusal ends the run REFUSED: it
    // declined the request, it did not break — "RUN DECLINED" in the warn tone, never "RUN FAULT" in the failure red (the end says it ended refused)
    U.bus.on('agent.run.error', p => {
      if (!p) return;
      const declined = typeof RunOutcome !== 'undefined' && RunOutcome.ofEnd(null, p).outcome === 'refused';
      pushTicker(tickerName(p.agentId) + (declined ? ' ▸ RUN DECLINED · ' : ' ▸ RUN FAULT · ') + tickerClip(p.message || 'error', 40).toUpperCase(), declined ? 'warn' : 'bad', tickerSuit(p.agentId));
    });
    U.bus.on('agent.run.end', p => {
      if (!p) return;
      const turns = (p.turns | 0);
      const usd = +p.usd;
      // RUN COMPLETE only for a run that SUCCEEDED (review r7): a stopped, cut, limited, empty or refused run raised no error event and
      // read "RUN COMPLETE"; a failed one read "RUN FAULT" and then "RUN COMPLETE". Any other end says how it ended (RunOutcome.line).
      const oc = typeof RunOutcome !== 'undefined' ? RunOutcome.ofEnd(p, null) : { ok: p.reason === 'done', outcome: p.reason === 'done' ? 'succeeded' : 'failed', failureCode: '' };
      let line = tickerName(p.agentId) + ' ▸ ' + (oc.ok ? 'RUN COMPLETE' : 'RUN ENDED · ' + (typeof RunOutcome !== 'undefined' ? RunOutcome.line(oc) : String(p.reason || 'ended')).toUpperCase());
      if (turns > 0) line += ' · ' + turns + ' TURN' + (turns === 1 ? '' : 'S');
      if (isFinite(usd) && usd > 0) line += ' · ' + U.usd(usd);
      // a DONE run that PROVABLY WORKED (tool result / deliverable) is a shipped job: bump the pallet
      // + tell the day's score in the same breath. A clean-but-workless finish is just RUN COMPLETE.
      // (typed-outcomes) only a SUCCEEDED run ships: a provider-cut 'done' is not a shipped job
      if (oc.ok && runWorked(p)) line += ' · ' + bumpShipped() + ' SHIPPED TODAY';
      // review 9.3: the end's own tone (RunOutcome.look), never 'bad' for every run that did not finish and the success's plain line for a stop
      pushTicker(line, typeof RunOutcome !== 'undefined' ? RunOutcome.look(oc).tone : (oc.ok ? 'ok' : 'bad'), tickerSuit(p.agentId));
    });
    // PROVEN-WORK tracker (crate-honesty): what did the CURRENT run actually do? Reset on run.start;
    // successful tool results + deliverables accumulate; run.end consumers read it, then it's dropped.
    U.bus.on('agent.run.start', p => {
      if (!p || !p.agentId) return;
      const k = runKey(p);
      runWork.set(k, { agentId: p.agentId, workitemId: p.workitemId || '', tools: 0, dels: 0 });
      if (runWork.size > 200) runWork.delete(runWork.keys().next().value);   // bounded (a missed run.end must not leak forever)
      const l = liveRunOrder.get(p.agentId) || [];
      if (l.indexOf(k) < 0) l.push(k);
      liveRunOrder.set(p.agentId, l);
    });
    U.bus.on('agent.tool_result', p => {
      if (!p || p.isError) return;
      const w = runWork.get(runKey(p)) || runWork.get(oldestLiveRun(p.agentId));
      if (w) w.tools++;
    });
    // deliverable carries no runId — credit the agent's OLDEST live run (FIFO, same pairing as dockLineWork)
    U.bus.on('deliverable', p => { const w = runWork.get(oldestLiveRun(p && p.agentId)); if (w) w.dels++; });
    U.bus.on('provider.fallback', p => {
      if (!p || !p.toModel) return;
      const to = String(p.toModel).split('/').pop();
      pushTicker('STATION ▸ REROUTE · ' + tickerClip(to, 32).toUpperCase(), '', null);
    });
    // ── STRETCH: desk work-glyph state — a tool in flight (tool_call → its tool_result) marks the agent;
    //    the render pass (drawWorkGlyphs) draws a tiny tag at that desk. run.end clears any stale mark. ──
    U.bus.on('agent.tool_call', p => { if (p && p.agentId && p.name) glyphByAgent.set(p.agentId, { name: p.name, callId: p.callId || null }); });
    U.bus.on('agent.run.start', p => { if (p && p.agentId) plateByAgent.set(p.agentId, { runId: String(p.runId || ''), wallStart: Date.now(), task: '', taskTry: 0, model: String(p.model || ''), name: '', target: '', live: false, callId: null, usd: null, est: null, unpriced: false }); });
    // a tag reads only ITS OWN run's events: a second run of the same agent (another session, a routine, internal self-talk
    // whose cost still reaches the bus) never mixes its steps or spend into this card
    const plateFor = p => { const k = p && p.agentId && plateByAgent.get(p.agentId); return k && (!p.runId || !k.runId || String(p.runId) === k.runId) ? k : null; };
    // the lead's task in words = its settled Task Brief objective (the COMMS "MY READ" line) — never a guess
    U.bus.on('taskbrief.settled', p => { const k = p && p.agentId && plateByAgent.get(p.agentId); if (k && (!p.runId || !k.runId || p.runId === k.runId) && p.objective) k.task = String(p.objective); });
    U.bus.on('agent.tool_call', p => { const k = plateFor(p); if (k && p.name) Object.assign(k, { name: p.name, target: plateTarget(p.argsSummary), live: true, callId: p.callId || null }); });
    U.bus.on('agent.tool_result', p => { const k = plateFor(p); if (k && (!p.callId || !k.callId || k.callId === p.callId)) k.live = false; });
    U.bus.on('cost.estimate', p => { const k = plateFor(p); if (k && isFinite(+p.usd) && k.est !== false) { k.usd = +p.usd; k.est = true; } });
    // agent.cost arrives once per model call: the tag shows the run's running SUM (an estimate stands until the first one).
    // The loop flags an unpriced model (unpriced:true, usd 0) once per run: from then on this run has NO proven $ to show.
    U.bus.on('agent.cost', p => { const k = plateFor(p); if (k && isFinite(+p.usd)) { k.usd = (k.est === false ? k.usd : 0) + (+p.usd); k.est = false; if (p.unpriced) k.unpriced = true; } });
    U.bus.on('agent.run.end', p => { const k = plateFor(p); if (k) plateByAgent.delete(p.agentId); });
    // the summon link's result packet says how the worker's run REALLY ended: delivered (green), failed (red), stopped short (amber)
    U.bus.on('agent.run.end', p => {
      if (!p || !p.agentId) return;
      const L = summonLinks.filter(k => k.toId === p.agentId && !k.endCol).pop();
      const SUMMON_END_COL = { ok: '#7fd6a4', ask: '#ffd34a', stop: '#9aa3ad', warn: '#d9a95b', bad: '#e06a5f' };
      // (typed-outcomes) by the run's OUTCOME: delivered only when it succeeded; a failure, a refusal or an empty reply red; any other stop amber
      const oc = typeof RunOutcome !== 'undefined' ? RunOutcome.ofEnd(p, null) : null;
      // review r8: by RunOutcome.look's tone — a question (gold) and a stop (grey) no longer share the amber of a run that did not finish
      if (L) L.endCol = oc ? SUMMON_END_COL[RunOutcome.look(oc).tone] : (p.reason === 'done' ? '#7fd6a4' : /^(error|refusal|empty)$/.test(String(p.reason || '')) ? '#e06a5f' : '#d9a95b');
    });
    U.bus.on('agent.tool_result', p => {
      if (!p || !p.agentId) return;
      const g = glyphByAgent.get(p.agentId);
      if (g && (!p.callId || !g.callId || g.callId === p.callId)) glyphByAgent.delete(p.agentId);
    });
    U.bus.on('agent.run.end', p => { if (p && p.agentId) glyphByAgent.delete(p.agentId); });
    U.bus.on('workitem.placed', p => intakeMessage(p));
    // LINE WATCH: the bay lamps + crate cards fold the same run/crate events the floor animates (linewatch.js)
    for (const n of ['workitem.placed', 'workitem.superseded', 'agent.run.start', 'agent.cost', 'agent.run.error', 'agent.run.end']) U.bus.on(n, p => watchEvent(n, p));
    // Ordinary stage deliveries do not spawn duplicates. The executor's exact terminal receipt
    // releases productive work held for a JOINER-capable line, once the job reached its OUTBOX.
    U.bus.on('workitem.delivered', p => { releaseJoinedProduct(p); noteFirstShip(p); });
    // Text packets travel only after a verified delivery.
    U.bus.on('workitem.delivered', p => {
      const packet = typeof Workstation !== 'undefined' && Workstation.delivered(p, routingPlan, geo, watch, shippedRunIds);
      if (packet) { dockLineTakeMatching(packet.agentId, watch.run(packet.runId)); emitProductCrate(packet.agentId, packet, packet.dockId); }
    });
    U.bus.on('workitem.superseded', p => { if (p && p.workitemId && convey) convey.dropWorkitem(p.workitemId); });
    // queue.status drives BOTH the numeric backpressure gauge (chanQueues) and the FloorStats backlog fold.
    U.bus.on('queue.status', p => { if (p && p.queueId != null) chanQueues.set(p.queueId, Math.max(0, p.depth | 0)); if (floor) floor.onEvent('queue.status', p); });
    // THE FLOOR ECONOMY — fold the harness's real cost/outcome events into FloorStats (the floating
    // canvas readout was removed 2026-07-09; the fold stays for panel/widget consumers). harness.js
    // re-emits every sidecar event onto U.bus, and routed/crew runs arrive the same way over the SSE
    // bridge, so these tally the WHOLE station's spend->yield, not just the hero.
    if (!floor && typeof FloorStats !== 'undefined') floor = FloorStats.create();
    if (!slaglog && typeof SlagLog !== 'undefined') slaglog = SlagLog.create();
    U.bus.on('agent.cost', p => {
      if (floor) floor.onEvent('agent.cost', p, Date.now());
      // crate-mass fold: sum this run's RECONCILED spend (agent.cost is reconciled by contract) so the
      // product crate that ships at run.end can weigh what the run really cost. Bounded map.
      if (p && p.runId && typeof p.usd === 'number' && isFinite(p.usd) && p.usd > 0) {
        runUsdRecon.set(p.runId, (runUsdRecon.get(p.runId) || 0) + p.usd);
        if (runUsdRecon.size > 400) runUsdRecon.delete(runUsdRecon.keys().next().value);
      }
      // remember the most recent RECONCILED cache ratio — the smelter temperature a slag diagnosis reads
      if (p && (p.tokensIn | 0) > 0) lastCacheFrac = Math.max(0, Math.min(1, (p.cachedTokens || 0) / p.tokensIn));
      // E2 + Stage 2: a cost event reinforces the run TTL. A DELEGATED worker's stream is lifecycle+cost
      // ONLY (orchestration forwards no token/tool events), so without this the worker's sprite decayed to
      // idle at RUN_TTL while its run was still genuinely working (2026-07-07 escape: "the researcher just
      // stopped"). Cost fires every completed worker turn — the honest per-turn heartbeat we do have.
      if (p && p.agentId && runStartByAgent.has(p.agentId)) stampRun(p.agentId, p.runId);
    });
    // H3.1: a mid-run model/credential FAILOVER was invisible (provider.fallback had no consumer). Fold it into
    // the floor stats AND surface a LOGBOOK line so the operator sees the harness rerouting around a bad provider.
    U.bus.on('provider.fallback', p => {
      if (floor) floor.onEvent('provider.fallback', p, Date.now());
      if (p && typeof StationUI !== 'undefined' && StationUI.notify) {
        const how = p.rotate ? 'rotated credential' : 'switched model';
        // subscription stacking: a hop between connected sign-ins keeps the model — name the account it moved to
        StationUI.notify(p.toAccount
          ? '⤳ failover (' + (p.reason || 'error') + ') · continued on ' + p.toAccount + ' · ' + (p.toModel || '?')
          : '⤳ failover (' + (p.reason || 'error') + ') · ' + how + ': ' + (p.fromModel || '?') + ' → ' + (p.toModel || '?'), 'warn');
      }
    });
    // THROUGHPUT + DWELL: pair each work-item's placement with its delivery (a reliable Date.now() clock,
    // since the box's belt-ride spans real wall-clock seconds) to fold items/min + time-on-line.
    U.bus.on('workitem.placed', p => { if (floor) floor.onEvent('workitem.placed', p, Date.now()); });
    U.bus.on('workitem.delivered', p => { if (floor) floor.onEvent('workitem.delivered', p, Date.now()); });
    // the run's own error text (agent.run.error lands before its run.end), so the post-mortem can name a KNOWN
    // cause (empty provider wallet, unavailable model, …) instead of "send it again, report it if it repeats". Its failure code
    // rides with it (typed-outcomes): the code decides the kind, as COMMS reads it — a Codex 429 the station classed as a rate
    // limit is never re-read from its words as a spent ChatGPT plan
    U.bus.on('agent.run.error', p => {
      if (!p || !p.runId) return;
      slagErrText.set(p.runId, { message: String(p.message || ''), failureCode: String(p.failureCode || '') });
      if (slagErrText.size > 64) slagErrText.delete(slagErrText.keys().next().value);
    });
    U.bus.on('agent.run.end', p => {
      if (floor) floor.onEvent('agent.run.end', p, Date.now());
      const r = p && p.reason;
      const runErr = (p && p.runId) ? slagErrText.get(p.runId) : undefined;
      if (p && p.runId) slagErrText.delete(p.runId);
      // A clean finish that PROVABLY WORKED ships: one product crate leaves the producing agent's bay
      // and rides to the OUTBOX. A done-but-workless run ("I couldn't do that") ships NOTHING.
      // TYPED OUTCOMES: "clean" is the run's OUTCOME (RunOutcome.ofEnd, paired with its own error): a reply the provider cut, or a
      // 'done' end an error the run raised outranks, never rides to the OUTBOX as a product crate
      const oc = (p && typeof RunOutcome !== 'undefined') ? RunOutcome.ofEnd(p, runErr ? { failureCode: runErr.failureCode } : null) : null;
      if ((oc ? oc.ok : r === 'done') && runWorked(p)) shipProductCrate(p);
      else if (r === 'done') {
        const work = dockWorkForRun(p), lineId = lineOfWork(work);
        // A talk-only sibling contributes observed cost, never proof that a job produced work.
        if (lineNeedsRelease(work && work.dockId, lineId)) holdJoinedProduct(p.agentId, productCrateSpec(p), work, false);
      }
      if (p) {                                          // the run is over — drop ITS tally (and only its), either way
        const k = runKey(p);
        runWork.delete(k);
        const l = p.agentId && liveRunOrder.get(p.agentId);
        if (l) { const i = l.indexOf(k); if (i >= 0) l.splice(i, 1); if (!l.length) liveRunOrder.delete(p.agentId); }
      }
      if (p && p.runId) runUsdRecon.delete(p.runId);   // the ship decision above has read it — drop the cost fold
      // the dead ends: a step limit, a spending limit, an error, a refusal — and a 'done' end whose run failed (the error it raised)
      const dead = (r === 'max_iters' || r === 'budget' || r === 'error' || r === 'refusal') ? r : ((oc && oc.outcome === 'failed') ? 'error' : '');
      if (!dead) return;
      // UNPRODUCTIVE RUN: pulse the SLAG cell, then turn the failed outcome into a lesson — a real post-mortem in the
      // notifications panel + a red-hot slag crate that rides off the line (if a desk belt exists). The
      // lesson lands regardless of belts; the belt only shows it.
      lastSlagAt = performance.now();
      if (!slaglog) return;
      let error = null;
      // the code decides the kind (as COMMS reads it): the run's error carries it, or — a stop that raised no error event (the
      // compute gate's capdenied) — the run's own end does
      const errCode = (runErr && runErr.failureCode) || (p && p.failureCode) || '';
      const errWords = (runErr && runErr.message) || errCode;
      if (dead === 'error' && errWords && typeof Friendly !== 'undefined' && Friendly.friendlyError) {
        try { const v = Friendly.friendlyError(new Error(errWords), null, { code: errCode }); error = v ? { kind: v.kind, msg: v.userMessage } : null; } catch (_) { error = null; }
      }
      const diag = slaglog.record(dead, { cacheFrac: lastCacheFrac, turns: p && p.turns, usd: p && p.usd, error, agentId: p && p.agentId, atBalance: !!(p && p.budgetCapIsBalance === true), projected: !!(p && p.budgetProjected === true), ceiling: (p && p.unpricedModel) ? 'unpriced' : (p && p.subscriptionModel) ? 'signin' : '' });
      // an 'error' run has ALREADY announced itself (⚠ error row, its own toast, the RUN FAULT tick,
      // the desk strobe) — a simultaneous SLAG toast made ONE failure read as two (2026-07-31). The
      // post-mortem record + slag crate below still happen for every dead reason; only the duplicate
      // toast is skipped. Budget/step-limit/refusal deaths keep it: nothing else announces those.
      if (typeof StationUI !== 'undefined' && StationUI.notify && dead !== 'error') {
        const clean = s => String(s || '').replace(/\bspend\b/ig, 'run resources').replace(/\bdollars?\b/ig, 'limits');
        StationUI.notify('⚠ a run ended with nothing to show · ' + clean(SlagLog.line(diag)), 'warn', undefined, { kind: 'alert', go: { term: 'agents', section: 'record' } });
      }
      enqueueSlag(diag, p && p.agentId, p);
    });
    // Stage 2: WATCH the lead delegate. A team.dispatch tool call opens a delegation window (until its tool_result);
    // any WORKER run that starts inside it flies a box lead→worker + lights the worker. Contract-free — rides the
    // existing agent.tool_call / agent.run.* events (the delegated child's lifecycle is forwarded onto the lead's stream).
    U.bus.on('agent.tool_call', p => { if (p && /^team[._]dispatch$/.test(p.name || '')) { delegateLead = p.agentId; delegateCall = p.callId; } });
    // only the LEAD's own result closes it: a worker's step can carry the same synthesized id ('call_0' on providers with no
    // tool-call ids) and used to close the window mid-dispatch, leaving later workers unlit and unlinked
    U.bus.on('agent.tool_result', p => { if (p && p.callId && p.callId === delegateCall && (!p.agentId || p.agentId === delegateLead)) { delegateLead = null; delegateCall = null; } });
    // OVERLAP REFCOUNT: register every live run by runId (any trigger) BEFORE the extinguish consumers below —
    // only the LAST live run's end may darken an agent's pose/screens (see noteRunStart/noteRunEnd).
    U.bus.on('agent.run.start', p => { if (p && p.agentId) noteRunStart(p.agentId, p.runId); });
    U.bus.on('agent.run.start', p => { if (p && delegateLead) { const b = bodyForAgent(p.agentId); if (b && b !== agent) handoff(delegateLead, p.agentId, 'spawned'); } });
    U.bus.on('agent.run.end', p => { if (p) { const b = bodyForAgent(p.agentId); if (b && b !== agent && !noteRunEnd(p.agentId, p.runId)) handoff(null, p.agentId, 'done'); } });
    // AUTONOMOUS WORK (cron / channel / night shift): a server-initiated run has no in-app chat driving its body,
    // so bind its run lifecycle to the work pose HERE — the agent goes to its workstation and works for the run's
    // REAL duration, then stands when it ends. This is what makes an unattended run VISIBLE: the conveyor box rides
    // in (kind 'cron'/'telegram') AND the agent actually runs to its PC and types until done. Interactive chat
    // (trigger 'directive') drives its own body via chat.js and is excluded; a delegated worker (also 'directive')
    // is handled by the handoff bindings above — so this never double-drives a body. Any OTHER trigger is by
    // construction server-initiated (schedule/event/nightshift today) and takes the pose — the old
    // schedule|event whitelist silently dropped trigger 'nightshift', so a self-initiated task ran while the
    // body wandered idle (2026-07-18: the app asserting idle over a provably live run).
    U.bus.on('agent.run.start', p => {
      if (!p?.agentId || !p.trigger || p.trigger === 'directive' || p.internal) return;
      serverLit.add(p.agentId);
      if (operators) operators.begin(p);
      if (typeof RoomScope !== 'undefined') RoomScope.markConveyorRun?.(p, null, null, true, summonLinks);
      setActivityFor(p.agentId, 'task');
    });
    U.bus.on('agent.run.end', p => { if (p && p.agentId && !noteRunEnd(p.agentId, p.runId) && serverLit.has(p.agentId)) { serverLit.delete(p.agentId); setActivityFor(p.agentId, 'idle'); } });
    // M-mem.4 → notification diet (2026-08-18): auto-compaction no longer toasts — it is loop plumbing,
    // not news. The bottom-bar CTX gauge still flashes its mint "compacted" echo (StationUI listens to
    // agent.compact directly), which is the honest, glanceable trace of the same event.
    // ── consume-side telemetry that was already validated + SSE-broadcast but had NO frontend listener
    //    (the wiring-honesty pass: render the events already on the bus so the floor reflects real activity). ──
    const hudNote = (txt, cls, opts, category) => { try { if (typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify(txt, cls || '', category, opts); } catch (_) {} };
    // Notification diet (2026-08-18): cron.fire no longer toasts — "fired" then "completed" seconds later
    // read as two events for one routine, and the conveyor box + work pose already make the fire visible.
    // cron.result outcomes (cron-driver.js finishFire): 'failed' warns (always — a failure needs eyes);
    // 'ok' celebrates under the muteable 'cronDigest' category (P1-8); 'silent' stays silent BY DESIGN —
    // it means a clean run whose reply was exactly the [SILENT] marker (the routine chose to report nothing).
    U.bus.on('cron.result', p => {
      if (!p) return;
      // (2026-10-09) the notification opens the run ITSELF — its session holds the result — never the routines list,
      // where the result was one more click (and opening the session never settled the notification)
      const ses = p.runId ? { ws: 'cron-' + p.runId } : { term: 'automation', section: 'routines' };
      // a stop someone made (Stop, pausing the routine mid-run, deleting it, E-STOP, a STOP on its work line) settles its fire 'stopped':
      // no verdict, as its session keeps it (review 6.2) — never "routine failed". Review r7: cron.result says 'stopped' and carries the
      // fire's own code (runOutcome); an older station said 'failed' beside a reason whose LEADING word is the stop's ('cancelled', or
      // 'cancelled (stale-lease)' — resolving the whole suffixed string read it as no run reason at all and toasted a failure)
      const why = String(p.reason || '');
      const lead = why.split(' (')[0];
      const stopped = p.outcome === 'stopped' || p.runOutcome === 'stopped'
        || (p.outcome === 'failed' && !p.runOutcome && typeof RunOutcome !== 'undefined' && RunOutcome.resolve({ reason: lead }).outcome === 'stopped');
      // the auto-pause rides its own field (pausedAfter): said as the pause, beside the failure's own reason
      const pausedAfter = Number(p.pausedAfter) || 0;
      const failedWhy = pausedAfter > 0 ? why.replace(/ \(paused: consecutive-failures x\d+\)/, '') + ' — paused after ' + pausedAfter + ' failures in a row' : why;
      // review r8: cron.result's 'failed' covers every fire that did not succeed — its runOutcome (an older station's: the reason's leading word)
      // says which. A question is no failure (it toasted "✕ routine failed — clarifying"), a cut reply or a limit did not finish, and only a
      // FAILED fire is "✕ routine failed"; an auto-pause rides beside each, as itself
      const fireOc = stopped || p.outcome !== 'failed' || typeof RunOutcome === 'undefined' ? '' : RunOutcome.isOutcome(p.runOutcome) ? p.runOutcome : RunOutcome.ofWord(lead).outcome;
      const pausedNote = pausedAfter > 0 ? ' — paused after ' + pausedAfter + ' fires in a row that did not succeed' : '';
      if (stopped) hudNote('■ routine stopped before it finished', '', { go: ses }, 'cronDigest');
      else if (fireOc === 'asked') hudNote('▲ routine asked a question — answer it in its session' + pausedNote, 'warn', { kind: 'needs', go: ses });
      else if (fireOc && fireOc !== 'failed') hudNote('⚠ routine did not finish — ' + RunOutcome.line({ outcome: fireOc, failureCode: p.failureCode || '' }) + pausedNote, 'warn', { kind: 'alert', go: ses });
      // B1 carry-over (stabilization plan C0-5): a fire StarNet's spend check paused or refused (failureCode spend_history_unavailable: spend
      // history incomplete) is no broken routine. It stays on its schedule (cron-store markRun), so every fire ends here until the spend item
      // is settled, and "✕ routine failed — error" named neither the pause nor its way out: it says both (COUNT AS, and where it is)
      else if (p.outcome === 'failed' && p.failureCode === 'spend_history_unavailable') hudNote('✕ routine failed — paused by the spend check: StarNet’s spend history is incomplete. Settle it with COUNT AS in SETTINGS › USAGE; the routine stays on its schedule', 'warn', { kind: 'alert', go: ses });
      else if (p.outcome === 'failed') hudNote('✕ routine failed' + (failedWhy ? ' — ' + failedWhy : ''), 'warn', { kind: 'alert', go: ses });
      // (2026-11-30) a fire that FINISHED but was not allowed some of its actions (cron.result's refused / refusedTools: the lead run's calls a
      // gate refused or withheld, cron-driver finishFire) is no "routine completed": it says how many and which, in the words its ROUTINES row
      // uses (RunOutcome.notAllowedSaid), as a warning that always shows; one bell entry per routine (key), not one per fire
      else if (p.outcome === 'ok' && Number(p.refused) > 0 && typeof RunOutcome !== 'undefined' && typeof RunOutcome.notAllowedSaid === 'function') hudNote('⚠ routine finished, but ' + RunOutcome.notAllowedSaid(p.refused, p.refusedTools), 'warn', { kind: 'alert', go: ses, key: 'cron-not-allowed:' + String(p.jobId || '') });
      // its result is in the routine's own session (and HISTORY under AUTOMATE › ROUTINES), never in DELIVERABLES › TO REVIEW
      else if (p.outcome === 'ok') hudNote('◷ routine completed', 'good', { go: ses }, 'cronDigest');
    });
    // REWIND: the rare, important "we rolled the workspace back" beat. checkpoint.created is frequent + quiet
    // (the workbench already pulses on shell), so only the restore is toasted.
    U.bus.on('checkpoint.restored', () => hudNote('↶ rewound to an earlier restore point', 'warn'));
    // G0.6 CHANNEL ARRIVAL MADE VISIBLE: a real Telegram/Discord message just reached the station
    // (hub.js emits { channel, chatId, agentId, kind } on every admitted inbound) — the receiving
    // agent's DISH fires (the web/comms on-ramp lighting up). The riding crate + queue gauge still
    // come from workitem.*/queue.status.
    U.bus.on('channel.inbound', p => {
      const dish = capPropFor('dish', p && p.agentId);
      if (dish && PropSprites.pulseProp) PropSprites.pulseProp(dish.id, 'dish');
      // NO hudNote (notification diet, 2026-08-18): on a connected channel EVERY message toasted — the dish
      // pulse + chime + the COMMS transcript already show traffic; a per-message bell entry is pure clutter.
    });
    // G0.6 CHANNEL REPLY MADE VISIBLE: the outbound side of the same on-ramp. hub.js emits channel.delivery
    // { channel, chatId, runId, ok, chunks, reason, agentId? } on every reply-send. Mirror the inbound copy
    // (pulse the DISH), only on a genuine successful send — a failed delivery isn't a reply out.
    U.bus.on('channel.delivery', p => {
      if (!p || !p.ok) return;   // honesty: only confirm a reply that actually left
      // agentId (additive 2026-07-06) names WHICH agent replied. On a multi-agent floor, pulse ONLY that agent's
      // dish: its own dish, else a dish in its room. If the acting agent has NO dish in its room, pulse NOTHING —
      // it is a lie to strobe an unrelated agent's dish (do NOT fall back to any/cands[0]). Legacy sends with no
      // agentId keep the old any-dish behavior so a single-agent station still lights.
      let dish;
      if (p.agentId) {
        dish = (geo && geo.props) ? geo.props.filter(pr => (station && station.capForProp && station.capForProp(pr.t) === 'dish') || pr.t === 'dish')
          .find(pr => pr.agentId === p.agentId) : null;
        if (!dish) {
          const room = actingRoomId(p.agentId);
          if (room && geo && geo.props) dish = geo.props.filter(pr => (station && station.capForProp && station.capForProp(pr.t) === 'dish') || pr.t === 'dish')
            .find(pr => roomOfLocalTile(pr.x, pr.y) === room);
        }
        if (!dish) return;   // acting agent has no dish in reach -> no pulse (truthful telemetry, no wrong-dish strobe)
      } else {
        dish = capPropFor('dish', null);   // legacy/command send (no attribution): any dish, single-agent floor
      }
      if (dish && PropSprites.pulseProp) PropSprites.pulseProp(dish.id, 'dish');
      // NO hudNote (notification diet): same law as channel.inbound — the dish pulse IS the confirmation.
    });
    // EL-11 #11 CHANNEL TROUBLE MADE VISIBLE: transport health (channel.connect) used to be seen ONLY inside the open
    // CHANNELS panel. A drop/fatal-token that happens while you're anywhere else in the station now surfaces a single
    // honest HUD line naming the channel + state — so a silently-dead channel can't swallow your messages unnoticed.
    // Enum is FROZEN to ['up','down','error'] (shared/events.js). Recovery replaces the active outage card under
    // one stable toast key, so the HUD never keeps asserting DOWN after the self-healing poller has proven UP.
    const unhealthyChannels = new Set();
    U.bus.on('channel.connect', p => {
      if (!p || !p.channel) return;
      const state = String(p.state || '').toLowerCase();
      // 'telegram:<botId>' (an agent-bound bot instance) reads as 'TELEGRAM BOT' — platform truth without leaking ids.
      const raw = String(p.channel);
      const name = raw.indexOf(':') >= 0 ? (raw.split(':')[0].toUpperCase() + ' BOT') : raw.toUpperCase();
      const toastKey = 'channel-connect:' + raw;
      if (state === 'up') {
        if (!unhealthyChannels.delete(raw)) return;   // initial/steady health stays quiet
        hudNote('✓ ' + name + ' reconnected', 'good', { key: toastKey });
        try { if (StationUI.settleNotifs) StationUI.settleNotifs(toastKey); } catch (_) {}   // the outage entry is handled
        return;
      }
      if (state !== 'down' && state !== 'error') return;
      unhealthyChannels.add(raw);
      const why = p.detail ? ' — ' + String(p.detail) : '';
      hudNote((state === 'error' ? '⚠ ' + name + ' connection needs attention' : '⚠ ' + name + ' connection down') + why, 'bad', { key: toastKey, kind: 'alert', go: { term: 'messaging' } });
    });
    // G0.5 BUDGET MADE VISIBLE: budget.threshold was alarm-audio only. The payload is the frozen
    // { scope: run|day|global, usd, cap } triple (sidecar/budget.js, one emit per scope+band crossing
    // per run) — the band isn't carried, so derive it from the numbers: at/over cap = stopped.
    U.bus.on('budget.threshold', p => {
      if (!p || !isFinite(+p.usd) || !isFinite(+p.cap) || +p.cap <= 0) return;
      const usd = +p.usd, cap = +p.cap;
      const scopeWord = p.scope === 'run' ? 'this run' : (p.scope === 'day' ? 'today' : 'the global pool');
      const money = v => U.usd(v);
      if (usd >= cap) hudNote('■ budget cap hit for ' + scopeWord + ' — ' + money(usd) + ' of ' + money(cap), 'warn', { kind: 'alert', key: 'budget:' + p.scope, go: { term: 'settings', section: 'budget' } });
      else hudNote('⚠ budget warning for ' + scopeWord + ' — ' + money(usd) + ' of ' + money(cap) + ' (' + Math.round(usd / cap * 100) + '%)', 'warn', { kind: 'alert', key: 'budget:' + p.scope, go: { term: 'settings', section: 'budget' } });
    });
    // LOW CREDITS MADE VISIBLE (2026-07-25): the balance the user BOUGHT is running out. Distinct from
    // budget.threshold above — that is spend against a cap they set; this is money running down. Fired once
    // per crossing by credits.js, so this can be a plain note without any de-dup of its own.
    // Says the real number and what happens next; never a percentage bar (a balance has no denominator).
    U.bus.on('credits.low', p => {
      if (!p || !isFinite(+p.balanceUsd)) return;
      const bal = U.usd(+p.balanceUsd);
      if (p.exhausted) hudNote('■ out of credits — ' + bal + ' left; managed runs will refuse until you add more', 'warn', { kind: 'alert', key: 'credits', go: { term: 'settings', section: 'providers' } });
      else hudNote('⚠ credits running low — ' + bal + ' left, under the ' + U.usd(+p.thresholdUsd) + ' a run can reserve', 'warn', { kind: 'alert', key: 'credits', go: { term: 'settings', section: 'providers' } });
    });
    // G0.4 CAPDENIED MADE VISIBLE: the run genuinely STOPPED at the capability gate (loop.js emits this
    // before ending the run) — flash the acting agent's desk red + say it plainly. Today this was
    // audio-only; the fix-it quest generator built on it is G1b's, not ours.
    U.bus.on('capdenied', p => {
      flashDesk(p && p.agentId, '#ff4a3d');
      const need = (p && p.need) || 'capability';
      hudNote('■ run blocked — ' + (need === 'compute' ? 'no computer in its room' : ('missing ' + need)), 'warn', { kind: 'alert' });
    });
    // G0.8 RUN-ERROR DISTRESS: the run died mid-flight (model call / dispatcher / loop guard). The chat
    // panel already prints the message; now the FLOOR reacts too — the red desk strobe + one short flat
    // line (eerie, never chatty; never stomps a live bubble). The stand-up itself rides the
    // agent.run.end (reason 'error') that loop.js guarantees after every run.error — consumed by the
    // serverLit / handoff run.end bindings above, so no body is ever left typing at a dead run.
    const ERROR_LINE = ['it broke', 'lost the thread', 'error state', 'something failed', '...no.'];
    // Review 9.3: a REFUSAL (the error's code: a provider safety block, a model refusal) declined the request; it did not die. The desk flashes the
    // warn tone and the agent says it declined, never the failure's red strobe and "something failed"
    const DECLINED_LINE = ['declined', 'not that one', 'won’t do that one'];
    U.bus.on('agent.run.error', p => {
      const declined = !!p && typeof RunOutcome !== 'undefined' && RunOutcome.ofEnd(null, p).outcome === 'refused';
      flashDesk(p && p.agentId, declined ? '#ffe97a' : '#ff4a3d');
      const b = bodyForAgent(p && p.agentId);
      if (b && !(b.say && b.say.text && b.say.until > performance.now())) sayAt(b, U.pick(declined ? DECLINED_LINE : ERROR_LINE));
    });
    // MEMORY: a recall fence was injected into this run's prompt — surface the count so recall feels ALIVE, not silent.
    U.bus.on('memory.recall', p => { const c = p && (p.count | 0); if (c > 0) hudNote('◈ recalled ' + c + ' memor' + (c === 1 ? 'y' : 'ies'), 'good'); });
    // MEMORY WRITE: a durable memory was just committed (notebook tool or a Keep/Edit turn-in). Light the acting
    // agent's NOTEBOOK — the prop that grants the memory rung, same room-lookup the tool-family pulses use — and
    // say it plainly. { agentId, runId, id, kind, scope } (shared/events.js) — guard the agentId like neighbours.
    U.bus.on('memory.write', p => {
      const nb = capPropFor('notebook', p && p.agentId);
      if (nb && PropSprites.pulseProp) PropSprites.pulseProp(nb.id, 'notebook');
      hudNote('✎ memory saved', 'good');
    });
    // MEMORY FORGET: a memory was dropped (user discard / decay). A quiet HUD line, no pulse — nothing lit up.
    U.bus.on('memory.forget', () => hudNote('✕ memory forgotten', 'warn'));
    // G4 feature 1 — APPROVAL WALK-AND-WAIT. The run PAUSED on the sidecar awaiting a human yes/no (permission.prompt,
    // {promptId, agentId}). For the HERO, walk the body off its desk to the wait anchor and hold the waiting pose;
    // permission.response ({promptId, decision}) resumes (approve) or ends (deny) the run server-side, so we clear
    // the await and let the ongoing/finished run drive the body back to work or idle. Crew pauses hold position with the same amber tag; prompt IDs isolate overlapping approvals.
    // a delegated worker's ask rides its lead's run but names the worker (workerAgentId): the WORKER's body waits, not the lead's
    U.bus.on('permission.prompt', p => { if (p && p.workerAgentId) { enterCrewAwait(Object.assign({}, p, { agentId: p.workerAgentId })); return; } if (p && (!p.agentId || (agent && p.agentId === agent.id))) enterAwait({ promptId: p.promptId || '', agentId: p.agentId || (agent && agent.id), question: p.tool === 'brief.ask' }); else enterCrewAwait(p); });
    U.bus.on('permission.response', p => {
      if (p && awaitPrompt && (!p.promptId || p.promptId === awaitPrompt.promptId)) clearAwait();
      if (p && p.promptId) for (const b of crew) clearCrewAwait(b, p.promptId, true);
    });
    U.bus.on('agent.run.end', p => {
      if (!p || !p.agentId) return;
      const b = bodyForAgent(p.agentId);
      if (!b || b === agent) return;
      if (!agentRunsLive(p.agentId)) clearCrewAwait(b, null, false);
      else if (crewIsAwaiting(b)) for (const [id, prompt] of Array.from(b.pendingApprovals)) if (prompt.runId && prompt.runId === p.runId) clearCrewAwait(b, id, true);
    });
    // CONNECTOR PORTALS — make the external on-ramp LIVE: poll each configured server's state so a placed
    // portal glows green/amber/red, and pulse it when ITS tools fire (an mcp__<connectorId>__* tool call).
    const connIds = []; let _lastConnSig = null, _lastSpotConn = null;
    function pollConnectors() {
      if (typeof fetch === 'undefined' || typeof PropSprites === 'undefined') return;
      fetch(apiUrl('/api/connectors')).then(r => { if (!r.ok) throw new Error('http ' + r.status); return r.json(); }).then(j => {
        const list = (j && j.connectors) || []; connIds.length = 0; let sig = '';
        for (const c of list) {
          const st = c.state === 'up' ? 'connected' : (c.state === 'error' ? 'error' : 'offline');
          connIds.push(c.id); sig += c.id + ':' + st + ':' + (c.toolCount || 0) + ';';
          PropSprites.setConnectorState(c.id, st, c.toolCount);
        }
        if (sig !== _lastConnSig) { _lastConnSig = sig; if (PropSprites.reconcileConnectors) PropSprites.reconcileConnectors(connIds); motionWake(); }
      }).catch(() => {});
    }
    connPollFn = pollConnectors; pollConnectors(); connPollTimer = (typeof PollGate !== 'undefined' && PollGate.every) ? PollGate.every(pollConnectors, { ms: 5000, immediate: false }) : setInterval(pollConnectors, 5000);
    function pollSpotify() {
      if (typeof fetch === 'undefined' || typeof PropSprites === 'undefined' || !PropSprites.setSpotifyConnected) return;
      fetch(apiUrl('/api/spotify/status')).then(r => { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
        .then(j => { const on = !!(j && j.connected); if (on !== _lastSpotConn) { _lastSpotConn = on; PropSprites.setSpotifyConnected(!!(j && j.connected)); motionWake(); } })
        .catch(() => {});
    }
    spotifyPollFn = pollSpotify; pollSpotify(); spotifyPollTimer = (typeof PollGate !== 'undefined' && PollGate.every) ? PollGate.every(pollSpotify, { ms: 5000, immediate: false }) : setInterval(pollSpotify, 5000);
    // TRUTH (audit T1 finding 5): the per-prop capability SURGE must reflect the tool's REAL OUTCOME, not the
    // mere attempt. agent.tool_call fires BEFORE the capability/consent gate (loop.js), so a denied or errored
    // call emits a tool_call identically to a success — pulsing the granting prop green on tool_call was a lie.
    // We now DEFER the surge to agent.tool_result: success → the green capability surge; error → a distinct RED
    // failure cue (the workbench verify-red model). agent.tool_result carries no `name`, so we correlate it back
    // to the call via callId (surgeCall). Heat/run-TTL still stoke on tool_call — a call WAS made + tokens flowed,
    // which is real activity regardless of the gate's verdict; only the object=capability SURGE waits for truth.
    const surgeCall = new Map();   // callId -> { cap, agentId } captured at tool_call, consumed at tool_result
    U.bus.on('agent.tool_call', p => {            // chat.js re-emits the hero's tool calls here; routed agents arrive via SSE
      const n = p && p.name;
      if (!n) return;
      heatBump(p.agentId, 0.35);                  // G0.3: any real tool fire is activity — stoke the desk heat
      stampRun(p.agentId, p.runId);               // E2: a tool fire reinforces the run TTL (its own run's clock too)
      if (typeof PropSprites === 'undefined') return;   // E6e: prop layer not loaded — heat still stoked, no throw
      if (n.indexOf('mcp__') === 0) {             // connector portals: pulse the BOUND portal (fires a packet on call — its LIVE/error glow is polled separately)
        if (!PropSprites.pulseConnector) return;
        for (const cid of connIds) if (n.indexOf('mcp__' + cid + '__') === 0) { PropSprites.pulseConnector(cid); break; }
        return;
      }
      // map the firing tool to the capability prop that GRANTS it (toolprops.js: fs.*→cabinet · web/browser→dish ·
      // notebook/skill/recall/todo→notebook · image_*→studio · spotify_*→jukebox). shell/verify keep their dedicated
      // workbench events below — the mapper returns null for them, so nothing ever double-fires. STASH it for the
      // result to resolve the surge; the callId join keeps a denied call from ever lighting the prop green.
      const cap = (typeof ToolProps !== 'undefined') ? ToolProps.toolPropType(n) : null;
      if (cap && p.callId) surgeCall.set(p.callId, { cap: cap, agentId: p.agentId });
    });
    U.bus.on('agent.tool_result', p => {
      if (!p || typeof PropSprites === 'undefined' || !PropSprites.pulseProp) return;
      const rec = p.callId ? surgeCall.get(p.callId) : null;
      if (!rec) return;                           // not a capability-prop tool (or no callId join) — nothing to surge
      surgeCall.delete(p.callId);
      const tgt = capPropFor(rec.cap, rec.agentId);   // the granting prop in the ACTING agent's OWN room (or none)
      if (tgt && !p.held) PropSprites.pulseProp(tgt.id, rec.cap, !p.isError);   // green on success, RED on error/denied — none for a call the Task Brief held (it never ran)
    });
    // bound the correlation map: a run ending drops any of its still-open calls so a lost tool_result never leaks.
    U.bus.on('agent.run.end', () => { if (surgeCall.size > 64) surgeCall.clear(); });
    // workbench pulse: a shell command running glows the bench green; a verify result glows green/red by outcome.
    // ROOM-SCOPED: resolve the ACTING agent's OWN workbench (both events carry agentId) so only that bench glows —
    // not every placed bench on the floor. A roomless fallback (no resolvable target) uses the global pulse.
    const pulseWb = (agentId, ok) => {
      if (typeof PropSprites === 'undefined' || !PropSprites.pulseWorkbench) return;
      const tgt = capPropFor('workbench', agentId);
      if (tgt) PropSprites.pulseWorkbench(ok, tgt.id);
      else PropSprites.pulseWorkbench(ok);   // roomless single-bench floor — global fallback
    };
    U.bus.on('shell.exec', p => pulseWb(p && p.agentId, true));
    U.bus.on('verify.result', p => pulseWb(p && p.agentId, !!(p && p.passed)));
    // G0.3 TOKEN HEAT: every streamed token stokes the acting agent's desk heat —
    // the working screens burn by REAL token flow, never a faked flicker.
    U.bus.on('agent.token', p => { heatBump(p && p.agentId, 0.06); stampRun(p && p.agentId, p && p.runId); });   // E2: a token reinforces the run TTL (its own run's clock too)
    // G0.2 RUN CLOCK: elapsed-time bookkeeping keyed to the REAL run lifecycle (a run.error is always
    // followed by run.end reason 'error', so end is the one cleanup point). Internal reason-only runs
    // never reach U.bus (harness.js suppresses their start/end), so no clock ever shows for self-talk.
    U.bus.on('agent.run.start', p => { if (p && p.agentId) { if (!runStartByAgent.has(p.agentId)) runStartByAgent.set(p.agentId, performance.now()); stampRun(p.agentId); } });   // an overlapping start keeps the EARLIEST clock (the agent has been running since then)
    U.bus.on('agent.run.end', p => { if (p && p.agentId && !noteRunEnd(p.agentId, p.runId)) { runStartByAgent.delete(p.agentId); runLastSeenByAgent.delete(p.agentId); releaseActivity(p.agentId); } });
    // G0.2 SIM-TASK PROGRESS: store a desk fraction ONLY when a producer publishes a real prog/dur pair
    // on the 'task' event (subagent status events carry none and store none). Terminal states clear it.
    U.bus.on('task', t => {
      if (!t || !t.agentId) return;
      if (t.status && t.status !== 'active' && t.status !== 'running' && t.status !== 'queued') { deskProg.delete(t.agentId); return; }
      const prog = +t.prog, dur = +t.dur;
      if (isFinite(prog) && isFinite(dur) && dur > 0) deskProg.set(t.agentId, Math.max(0, Math.min(1, prog / dur)));
    });
    if (typeof EventSource === 'undefined') return;
    let backoff = 1000;
    let retryTimer = null;
    const open = () => {
      if (bridgePaused) return;   // disconnected to the title screen — do not (re)open
      /* ONE STREAM, ALWAYS. onerror nulls chanES and arms a retry timer, and resumeBridge re-opens on
         !chanES — so a re-entry INSIDE the backoff window (DATA › IMPORT → reentry → enterGame →
         resumeBridge) created stream #1 and the pending timer then overwrote chanES with #2. #1 was never
         closed, and its onmessage closure (`U.bus.emit(m.name, m.payload)`) references no state that could
         stop it, so every server event was re-emitted onto the bus forever: two crates per inbound message,
         doubled HUD notes, desk heat firing twice. Each further re-entry added another. Cancelling the
         pending retry here is the other half — without it the timer still fires and replaces a healthy
         stream (the orphan's own onerror closes the module-level chanES, not itself). */
      if (retryTimer) { try { clearTimeout(retryTimer); } catch (_) {} retryTimer = null; }
      if (chanES) return;
      try {
        // EventSource can't send the custom auth header, so it presents a SINGLE-USE, 2-minute SSE ticket
        // (ApiTicket.sseUrl — never the master token in a URL). Every (re)connect goes through open(), so each
        // attempt mints a fresh ticket; the absolute sidecar base is prefixed on desktop (Tauri origin).
        chanES = new EventSource(ApiTicket.sseUrl('cursor=' + encodeURIComponent(bridgeCursor)));
      } catch (_) { return; }
      const source = chanES;
      bridgeRecovering = true;
      source.onopen = () => { if (chanES !== source) return; backoff = 1000; lastSseEventAt = (typeof performance !== 'undefined') ? performance.now() : fnow; motionWake(); };   // STILL: the link state is drawn on the next vsync
      source.onmessage = ev => {
        if (chanES !== source || bridgePaused) return;
        lastSseEventAt = (typeof performance !== 'undefined') ? performance.now() : fnow;
        try {
          const m = JSON.parse(ev.data);
          if (m && m.stream === 'ready') {
            bridgeCursor = String(m.cursor || '');
            // Snapshot reconciliation is also needed after a complete replay: it repairs any
            // pre-existing local drift without pretending an expired history was delivered.
            fetchSnapshot();
            // FIRST SHIP: a line may have shipped while the stream was down — its counts are read again (forgetShipBase), only
            // AFTER the authoritative refresh above, which nothing of FIRST SHIP's may stand in the way of
            forgetShipBase();
            return;
          }
          if (m && m.name) {
            const id = String(ev.lastEventId || '');
            const split = id.lastIndexOf(':'), prior = bridgeCursor.lastIndexOf(':');
            if (id && split > 0 && prior > 0 && id.slice(0, split) === bridgeCursor.slice(0, prior)
              && Number(id.slice(split + 1)) <= Number(bridgeCursor.slice(prior + 1))) return;
            U.bus.emit(m.name, m.payload);
            if (id) bridgeCursor = id;
          }
        } catch (_) {}
      };
      source.onerror = () => { if (chanES !== source) return; try { source.close(); } catch (_) {} chanES = null; bridgeRecovering = true; motionWake(); if (bridgePaused) return; if (retryTimer) { try { clearTimeout(retryTimer); } catch (_) {} } retryTimer = setTimeout(() => { retryTimer = null; open(); }, backoff); backoff = Math.min(15000, backoff * 2); };
    };
    connOpenFn = open;
    open();
    // E2+ (2026-07-16): the snapshot reconcile used to fire ONLY on SSE (re)open, so a lost run.end inside a
    // HEALTHY link waited out the full 5m TTL before the floor/panel stopped asserting WORKING. Poll the same
    // authoritative snapshot on a slow cadence: truth converges within ~30s in BOTH directions (a dead run is
    // cleared; a genuinely live one is re-stamped, which also keeps the per-run TTL from biting a long quiet
    // run, e.g. one paused on a consent prompt). Paused bridge = deliberate silence — no polling.
    // idle CPU piece 3 (2026-10-20): through PollGate — 30 s on screen and away alike, plus a catch-up read on return
    if (typeof PollGate !== 'undefined' && PollGate.every) PollGate.every(() => { if (!bridgePaused) fetchSnapshot(); }, { ms: 30000, immediate: false });
    else setInterval(() => { if (!bridgePaused) fetchSnapshot(); }, 30000);
  }
  /* E2: fetch the authoritative live-state snapshot on every SSE (re)open and reconcile the paired-state maps.
     404/failure-tolerant: the endpoint is owned by the lifecycle lane and may not exist here — any non-OK/throw
     just falls through to the TTL net. Uses apiUrl() (desktop-origin safe) + the harness fetch monkey-patch adds
     the auth header for /api/ URLs, matching every other frontend fetch. */
  function fetchSnapshot() {
    if (typeof fetch === 'undefined') return;
    const source = chanES, atRequest = new Set();
    for (const runs of liveRunsByAgent.values()) for (const id of runs.keys()) atRequest.add(id);
    try {
      fetch(apiUrl('/api/state/snapshot'), { cache: 'no-store' })
        .then(r => { if (!r.ok) return null; return r.json(); })
        .then(snap => {
          if (!snap || source !== chanES || bridgePaused) return;
          try { reconcileFromSnapshot(snap, atRequest); bridgeRecovering = false; } catch (_) {}
          motionWake();   // STILL: run clocks, glyphs, queues and lit bodies the snapshot rewrote are drawn on the next vsync
          // a background worker's ask this page never heard (a reload, a dropped bridge) is filed from the same snapshot
          try { if (typeof Chat !== 'undefined' && Chat.reconcileBackgroundAsks) Chat.reconcileBackgroundAsks(snap); } catch (e) { console.warn('[bridge] background asks reconcile failed', e); }
        })
        .catch(() => {});   // endpoint absent / offline: TTL net covers it
    } catch (_) {}
  }
  // the live backlog total — FloorStats owns it (tested), with the chanQueues sum as a fallback if
  // FloorStats isn't loaded. Both the numeric gauge and the physical jam read this one source.
  function queueDepthNow() {
    if (floor) return floor.snapshot().queueDepth | 0;
    let d = 0; for (const v of chanQueues.values()) d += v; return d;
  }
  // (the bottom-right screen-space "INBOX n" queue-depth gauge was REMOVED 2026-07-12 — the CRT
  //  barrel warp skewed it into a "glitched panel" floating in the void at the canvas corner. The
  //  backlog stays visible through the physical crate jam at the INTAKE (drawQueueJam), which
  //  reads the same queueDepthNow() truth.)

  /* LINK DOWN marker (E1) — the honest "the live station telemetry has gone dark" chrome tag. Screen-space,
     top-center in the canvas chrome (never over a desk), VT323 + red phosphor bloom + a slow breathing blink so
     it reads as a live fault, not a frozen label. A glance, never a window (hover law). Only drawn while the SSE
     bridge is genuinely down (linkStaleDim) — clears itself the frame the link recovers. */
  const LINK_FONT = "13px 'VT323','Courier New',monospace";
  function drawLinkDown(now) {
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.imageSmoothingEnabled = false;
    const W = cv.width / dpr;
    const pulse = 0.6 + 0.4 * (0.5 + 0.5 * Math.sin(now / 300));   // slow breathing so it never looks stuck
    const label = '⚠ LINK DOWN';
    ctx.save();
    ctx.font = LINK_FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    const tw = ctx.measureText(label).width, cx = Math.round(W / 2), y = 6, padX = 6, padY = 3;
    ctx.fillStyle = 'rgba(20,6,4,0.82)'; ctx.fillRect(cx - tw / 2 - padX, y - padY, tw + padX * 2, 18);
    ctx.strokeStyle = 'rgba(255,80,60,0.55)'; ctx.lineWidth = 1;
    ctx.strokeRect(cx - tw / 2 - padX + 0.5, y - padY + 0.5, tw + padX * 2 - 1, 17);
    ctx.shadowColor = 'rgba(255,80,60,0.9)'; ctx.shadowBlur = 6 * dpr;
    ctx.globalAlpha = pulse; ctx.fillStyle = '#ff6a4c';
    ctx.fillText(label, cx, y);
    ctx.restore();
  }

  /* THE JAM — the live backlog made PHYSICAL: park N amber "waiting" crates climbing off the INTAKE so
     the jam's LENGTH is the real queue depth (straight from queue.status). World-space, lit with the floor
     like the riding crates. Honest: it shows the backend's pending-work count, never a guessed frontend hold. */
  function drawQueueJam(now) {
    const depth = queueDepthNow();
    if (depth <= 0 || !geo || !geo.props) return;
    const intake = geo.props.find(p => p.t === 'intake');
    if (!intake) return;
    // MAXVIS 3 (was 6): a deep backlog made a six-crate tower that dominated the room —
    // the pile stays a short glanceable jam and the '+N' counter carries the real depth.
    const MAXVIS = 3, shown = Math.min(depth, MAXVIS);
    const cx = (intake.x + (intake.w || 1) / 2) * T;       // centered on the intake footprint
    const top = intake.y * T - 3;                          // crates climb upward off the intake's top edge
    ctx.save();
    if (linkStaleDim) ctx.globalAlpha = 0.3;   // E1: link down → this jam length is last-known, not live; dim it
    stillMove('crate');   // STILL: waiting crates bob — the backlog is motion while it stands
    for (let i = 0; i < shown; i++) drawWaitCrate(cx, top - i * 6 + Math.sin(now / 360 + i * 0.7) * 0.6);   // gentle idle bob
    if (depth > MAXVIS) {
      ctx.fillStyle = '#e8c860'; ctx.font = "7px 'VT323','Courier New',monospace"; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('+' + (depth - MAXVIS), cx, top - shown * 6 - 3);
    }
    ctx.restore();
  }
  // one parked amber crate (waiting work) — the SAME crate that rides the belts (Conveyor.drawCrate), so a job is one object
  function drawWaitCrate(cx, cy) {
    if (typeof Conveyor !== 'undefined' && Conveyor.drawCrate) Conveyor.drawCrate(ctx, Math.round(cx), Math.round(cy), 'ore');
  }

  /* SHIPPED TODAY — the production pride display. Every job completed today stacks a green PRODUCT
     crate on a pallet in front of the OUTBOX, with a VT323 counter above ("SHIPPED 14"). The count is
     SERVER truth: completed runs (reason 'done') since LOCAL midnight via /api/runs — bumped
     optimistically on agent.run.end and reconciled by a 60s poll, so a page reload never zeroes the
     day. No OUTBOX on the floor → no pallet (the outbox IS the shipping surface); nothing draws until
     the server has actually answered (known), so it can never flash a fake number.
     EACH OUTBOX STACKS ONLY ITS OWN LINE (Andrew 10-03: the outbox is that conveyor's, never the whole station's): the pallet
     is the line plate's own SHIPPED (/api/routing/lines/stats — jobs that left through THAT line's OUTBOX today), so the
     pallet and the INBOX plate can never disagree. An OUTBOX on no line ships nothing and stacks nothing. shipStats stays
     the station-wide day count the run ticker reads ("· N SHIPPED TODAY"). Clicking an OUTBOX opens its line's results. */
  let shipStats = { day: '', done: 0, known: false };
  const shipDay = () => { const d = new Date(); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); };
  const shipMidnight = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
  function pollShipStats() {
    if (typeof fetch === 'undefined') return;
    pollLineStats(); pollStepTest();   // LINE WATCH rides the SAME cadence: the INBOX plates + the PAUSED lamp
    try {
      fetch(apiUrl('/api/runs?agent=*&limit=500&since=' + shipMidnight()))
        .then(r => (r.ok ? r.json() : null))
        .then(j => {
          if (!j || !Array.isArray(j.runs)) return;   // no answer — keep the last known truth
          // SHIPPED = done AND provably worked (successful tools or artifacts on the server's run row).
          // Rows older than the toolsOk field count only via artifacts — under-claiming, never over.
          // A STEP TEST is not a shipment (2026-09-28 retest: the pallet said SHIPPED 1 after a test the panel said
          // "is not put in the OUTBOX") — the same rule the line plates keep (line-stats: stepTest rows are TESTS).
          shipStats = { day: shipDay(), done: j.runs.filter(r => r && (typeof RunOutcome !== 'undefined' ? RunOutcome.ofRow(r).ok : r.reason === 'done') && r.stepTest !== true && (((r.toolsOk | 0) > 0) || (Array.isArray(r.artifacts) && r.artifacts.length > 0))).length, known: true };
        }).catch(() => {});
    } catch (_) {}
  }
  // optimistic bump the moment a run lands (the 60s poll reconciles); returns the fresh count for the ticker
  function bumpShipped() {
    const day = shipDay();
    if (shipStats.day !== day) shipStats = { day, done: 0, known: shipStats.known };
    shipStats.done++;
    return shipStats.done;
  }
  const palletSeen = new Map();   // outbox propId -> { done, at }: the line's last drawn count (a rise pops the newest crate)
  let palletPopAt = -1e9;         // the latest pop's start, any pallet (STILL: a crate popping in is motion for its 900 ms)
  function drawShippedPallet(now) {
    if (!lineStats.known || !routingPlan || !routingPlan.lineOfProp || !geo || !geo.props) return;
    for (const ob of geo.props) {
      if (ob.t !== 'outbox') continue;
      const lid = routingPlan.lineOfProp[ob.id], s = lid ? lineStats.byLine[lid] : null;
      // SHIPPED unknown (the shipment history could not be read): no count is drawn — never 0, never a stale one — and the last
      // drawn count is held, so the history coming back does not pop a crate for work that shipped before
      if (s && s.shipped == null) continue;
      const done = s ? (s.shipped | 0) : 0;
      const seen = palletSeen.get(ob.id);
      if (!seen || seen.done !== done) {
        const rose = !!seen && done > seen.done;
        palletSeen.set(ob.id, { done, at: rose ? now : -1e9 });
        if (rose) palletPopAt = now;
      }
      if (done > 0) drawPallet(ob, done, now - palletSeen.get(ob.id).at);
    }
  }
  function drawPallet(ob, done, since) {
    const PERROW = 4, MAXVIS = 12, shown = Math.min(done, MAXVIS);
    const baseX = (ob.x + (ob.w || 1) / 2) * T;
    const baseY = (ob.y + (ob.h || 1)) * T + 6;   // the pallet sits on the floor in front of the chute
    ctx.save();
    if (linkStaleDim) ctx.globalAlpha = 0.3;   // E1: link down → this count is last-known, not live
    for (let i = 0; i < shown; i++) {
      const row = (i / PERROW) | 0, col = i % PERROW;
      const pop = (i === shown - 1 && since < 900) ? 1 - since / 900 : 0;
      drawShipCrate(baseX + (col - (PERROW - 1) / 2) * 10, baseY - row * 6, pop);
    }
    ctx.font = NAG_FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.shadowBlur = 3; ctx.shadowColor = '#62ff9e'; ctx.fillStyle = '#9adcb0';
    ctx.fillText('SHIPPED ' + done, baseX, baseY - (((shown + PERROW - 1) / PERROW) | 0) * 6 - 4);
    ctx.shadowBlur = 0;
    ctx.restore();
  }
  // one banked PRODUCT crate — the SAME green-lidded crate the outbound result rode in on (Conveyor.drawCrate)
  function drawShipCrate(cx, cy, pop) {
    const lift = pop > 0 ? Math.round(pop * 3) : 0;
    const x = Math.round(cx), y = Math.round(cy) - lift;
    if (typeof Conveyor !== 'undefined' && Conveyor.drawCrate) Conveyor.drawCrate(ctx, x, y, 'product');
    if (pop > 0.4) { const a = ctx.globalAlpha; ctx.globalAlpha = a * (pop - 0.4); ctx.fillStyle = '#c9ffe0'; ctx.fillRect(x - 3, y - 4, 7, 6); ctx.globalAlpha = a; }   // arrival glint
  }


  // E2 verification hooks (dev/test only): seed a run clock, force-age it past the TTL, or drive a reconcile with a
  // synthetic snapshot — so the paired-state TTL + reconnect reconciliation can be proven without a 5-minute wait or
  // the real /api/state/snapshot endpoint. Read-only paths (dbg()) already expose ttl counts.
  const _dbgSeedRun = (aid) => { if (!aid) return; runStartByAgent.set(aid, (typeof performance !== 'undefined') ? performance.now() : fnow); stampRun(aid); };
  const _dbgAgeRun = (aid, ms) => { const t = runLastSeenByAgent.get(aid); if (t != null) runLastSeenByAgent.set(aid, t - (+ms || 0)); const s = runStartByAgent.get(aid); if (s != null) runStartByAgent.set(aid, s - (+ms || 0)); const m = liveRunsByAgent.get(aid); if (m) for (const [rid, tt] of m) m.set(rid, tt - (+ms || 0)); };
  const _dbgReconcile = (snap) => { try { reconcileFromSnapshot(snap); } catch (_) {} };
  // SEND TO verification (the hidden preview tab fires no rAF): the hand-off crates in hand + the OUTBOX plates, read-only
  const _dbgSendTo = () => ({ crates: sendCrates.map(c => ({ fromOutbox: c.ob.id, toIntake: c.ib.id, lineId: c.p.lineId || null, fromLine: c.p.fromLine || null, held: !c.t0, ageMs: Math.round(fnow - c.born) })),
    plates: sendPlateBoxes().map(p => ({ outbox: p.obId, text: p.text, placed: !!p.box })) });
  const _dbgSweep = () => { sweepStaleStates((typeof performance !== 'undefined') ? performance.now() : fnow); };   // drive the TTL sweep directly (rAF is throttled in a headless preview tab)
  /* LEISURE verification: the power-down and prop-dwell planners are gated behind a mood phase, an idle
     age and a 22% roll, so they cannot be observed on demand from the outside. These drive them directly
     on the HERO and report the resulting latch — the same pattern as _dbgSweep, for the same reason
     (rAF is throttled in a headless preview tab, and a random gate is not a test). Read-only otherwise. */
  const _dbgSleep = () => {
    const t = (typeof performance !== 'undefined') ? performance.now() : fnow;
    const prev = self; self = agent;
    try { sleep(t); } finally { self = prev; }
    return _dbgLeisure();
  };
  const _dbgUseProp = () => {
    const t = (typeof performance !== 'undefined') ? performance.now() : fnow;
    const prev = self; self = agent;
    let ok = false;
    try { ok = planProp(t); } finally { self = prev; }
    return Object.assign({ planned: ok }, _dbgLeisure());
  };
  /* run the ARRIVAL beat for the hero's CURRENT goal right now, skipping the walk. _dbgSleep/_dbgUseProp
     only prove the PLAN; the pose (sitting/seated + where the body renders) is decided in arrive(), and a
     verify script cannot wait for the walk when the rAF loop is frozen (an undisplayed tab composites no
     frames, so the engine never ticks). Same code path the engine runs on arrival — no pose is faked. */
  const _dbgArrive = () => {
    if (!agent) return _dbgLeisure();
    const t = (typeof performance !== 'undefined') ? performance.now() : fnow;
    const prev = self; self = agent;
    try { agent.target = null; agent.pathPts = null; arrive(t); } finally { self = prev; }
    return _dbgLeisure();
  };
  const _dbgLeisure = () => ({
    goal: agent ? agent.goal : null,
    usingProp: agent ? agent.usingProp : null,
    useKind: agent ? useKindOf(agent.usingProp) : null,
    sitting: !!(agent && agent.sitting),
    lying: !!(agent && agent.lying),          // IN a bed, under the covers (never the chair-sit pose)
    seatKey: (agent && agent.seatKey) || null,
    seated: !!(agent && agent.seated),
    useMs: agent ? Math.max(0, Math.round((agent.useUntil || 0) - ((typeof performance !== 'undefined') ? performance.now() : fnow))) : 0,
    watchProp: (agent && agent.watchProp) || null,
    // where the body actually DRAWS: seated bodies render on the claimed seat tile, everyone else on their own
    renderPx: agent ? (agent.seated ? { x: agent.seatPx, y: agent.seatPy } : { x: agent.px, y: agent.py }) : null,
    walkingTo: (agent && agent.target) ? { x: agent.target.x, y: agent.target.y } : null,
    seats: [...occupiedSeats],
  });
  /* CDP-verify hook: CLIENT (mouse-event) coordinates for the centre of the first prop of type `t` — the
     exact inverse of toWorld/toCanvas, so a shot script can dispatch a REAL canvas click on a prop (the
     sample-card INBOX proof) instead of faking the handler call. Read-only; null when absent/unbaked. */
  const _dbgPropClientPoint = (t) => {
    const p = geo && geo.props && geo.props.find(q => q.t === t);
    if (!p || !cv) return null;
    const wx = (p.x + (p.w || 1) / 2) * T, wy = (p.y + (p.h || 1) / 2) * T;
    const r = U.pointerRect(cv);
    const c = curvePoint({ x: wx * scale + panX, y: wy * scale + panY });
    return {
      id: p.id,
      clientX: r.left + c.x * (r.width / cv.width),
      clientY: r.top + c.y * (r.height / cv.height)
    };
  };
  // CDP-verify hook (DESK SCREEN): CLIENT coordinates for the centre of agent `aid`'s workstation (its assigned
  // computer prop, or the hero's synthetic fallback desk) — so a verify script dispatches a REAL canvas click on it.
  const _dbgDeskClientPoint = (aid) => {
    if (!cv) return null;
    const p = deskPropFor(aid);
    let wx, wy;
    if (p) { const s = specOf(p.t) || {}; wx = (p.x + (p.w || s.w || 1) / 2) * T; wy = (p.y + (p.h || s.h || 1) / 2) * T; }
    else if (agent && aid === agent.id && desk && !deskPropId) { wx = (desk.tx + desk.w / 2) * T; wy = (desk.ty + desk.h / 2) * T; }
    else return null;
    const r = U.pointerRect(cv);
    const c = curvePoint({ x: wx * scale + panX, y: wy * scale + panY });
    return { propId: p ? p.id : null, clientX: r.left + c.x * (r.width / cv.width), clientY: r.top + c.y * (r.height / cv.height) };
  };
  // E1 verification: report the live link predicate, and force the real chanES closed (a genuine dropped socket)
  // so the DOWN branch can be observed against a real non-OPEN readyState without killing the whole process.
  const _dbgLinkState = () => ({ es: !!chanES, readyState: (chanES ? chanES.readyState : -1), lastEventMsAgo: (lastSseEventAt ? Math.round(((typeof performance !== 'undefined') ? performance.now() : fnow) - lastSseEventAt) : null), linkDown: linkDown((typeof performance !== 'undefined') ? performance.now() : fnow) });
  const _dbgDropBridge = () => { if (chanES) { try { chanES.close(); } catch (_) {} } return _dbgLinkState(); };
  // Deterministic live regression seam for the offscreen CRT warp. It invokes the browser-standard
  // WEBGL_lose_context extension on the exact production context, then exposes only renderer health + a
  // bounded whole-frame brightness sample so the test can prove the SAME visible feed stayed alive.
  const _dbgCurveState = () => {
    let means = null;
    try { if (cv) means = probeMeans(cv); } catch (_) {}
    return {
      path: _glFailed ? 'cpu' : (_glReady ? 'webgl' : 'uninitialized'),
      ready: _glReady, failed: _glFailed, lost: glContextLost(_gl),
      frameSum: means ? Math.round(means[0] + means[1] + means[2]) : null
    };
  };
  const _dbgLoseCurveContext = () => {
    if (!_gl || !_glReady) return { ok: false, reason: 'WebGL curve is not active' };
    let ext = null;
    try { ext = _gl.getExtension('WEBGL_lose_context'); } catch (_) {}
    if (!ext || typeof ext.loseContext !== 'function') return { ok: false, reason: 'WEBGL_lose_context unavailable' };
    ext.loseContext();
    return { ok: true };
  };
  /* Simulate a GPU/driver reset for verify scripts + test/canvas-loss-recovery.test.js: zero the
     backing store of every cached plate WITHOUT touching the objects or their sizes — which is
     precisely what the browser does and precisely why nothing downstream notices. There is no JS
     API to lose a 2D context on demand (unlike WEBGL_lose_context above), so reproducing the
     black station means reproducing its EFFECT. `sky`/`ground` reach into the other two cache
     owners, so one call reproduces the whole reported frame, not just the floor. */
  const _dbgLoseCanvases = (mode = 'all') => {
    const wipe = c => {
      try { const g = c.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height); return true; }
      catch (_) { return false; }
    };
    let bake = 0, detail = 0, materials = 0;
    // Arm witnesses before simulating loss, including newly allocated zoom LODs.
    if (bakeProbe && !probeOff) bakeWentBlank();
    if (cache && typeof IndustrialTextures !== 'undefined' && IndustrialTextures.baseLayers) {
      const layers = IndustrialTextures.baseLayers(cache.baseCv);
      for (const c of (mode === 'lod' ? layers.slice(1) : layers)) if (wipe(c)) detail++;
    }
    if (mode === 'all' && cache) for (const k of ['baseCv', 'lightCv']) if (cache[k] && wipe(cache[k])) bake++;
    if (mode === 'all' && typeof IndustrialTextures !== 'undefined' && IndustrialTextures._dbgLoseMaterials) materials = IndustrialTextures._dbgLoseMaterials();
    let sky = 0, ground = 0;
    try { if (mode === 'all' && typeof SpaceBG !== 'undefined' && SpaceBG._dbgLosePixels) sky = SpaceBG._dbgLosePixels(); } catch (_) {}
    try { if (mode === 'all' && typeof Terrain !== 'undefined' && Terrain._dbgLosePixels) ground = Terrain._dbgLosePixels(); } catch (_) {}
    return { bake, detail, materials, sky, ground, probe: bakeProbe ? { x: bakeProbe.x, y: bakeProbe.y } : null };
  };
  // what the watchdog currently knows — lets a test assert recovery happened, not just that pixels returned
  const _dbgCanvasLoss = () => ({
    probe: bakeProbe ? { x: bakeProbe.x, y: bakeProbe.y } : null,
    probeOff, recoveries, blank: bakeWentBlank()
  });
  /* STAGE-DEATH REPRO (the 2026-08-24 fully-black report). There is no JS API to lose a 2D
     context on demand, so reproduce its EFFECT on the live context instance: every draw call
     no-ops and the backing store is gone, while getImageData keeps answering (with the zeros
     a dead stage really reads). The watchdog cannot tell this from the real thing — which is
     the point. Recovery swaps the whole canvas, so the patched context is discarded with it. */
  const _dbgKillStageContext = () => {
    if (!cv || !ctx) return false;
    for (const k of ['drawImage', 'fillRect', 'strokeRect', 'clearRect', 'fill', 'stroke', 'fillText', 'strokeText', 'putImageData']) {
      try { ctx[k] = () => {}; } catch (_) {}
    }
    try { cv.width = cv.width; } catch (_) {}   // zero the visible bitmap, as the lost backing store does
    return true;
  };
  // the stage watchdog's current knowledge — lets a verify script assert the REBUILD, not just returned pixels
  const _dbgStageState = () => ({
    armed: stageProbeArmed, probeOff: stageProbeOff, deadSince: stageDeadSince,
    rebuilds: stageRebuilds, futile: stageFutile,
    lost: (() => { try { return !!(ctx && typeof ctx.isContextLost === 'function' && ctx.isContextLost()); } catch (_) { return false; } })()
  });
  // belt-legibility readout for CDP verify scripts: the EXACT state the renderer draws from (never a re-derivation)
  const _dbgBeltLegibility = () => ({
    beltCount: beltTileSet ? beltTileSet.size : 0,
    liveCount: beltLiveSet ? Object.keys(beltLiveSet).length : 0,
    liveKeys: beltLiveSet ? Object.keys(beltLiveSet).sort() : [],
    nags: routingNags ? routingNags.map(n => n.label) : [],
    planSync: planPoster.state(),   // plan delivery truth: lastHash committed ONLY on a server answer; stale=true while the sidecar may route by an older floor
    feed: { known: feedState.known, fed: feedState.fed, nagOn: feedNagOn },
    ship: { known: shipStats.known, day: shipStats.day, done: shipStats.done },
    boxes: convey ? convey.peekBoxes() : [],   // the crates riding RIGHT NOW (id/tile/dir/payload)
    ghost: ghost ? ghost.peek() : null,        // the projection's own state (never mixed into `boxes` — dedicated engine)
    work: (() => { const o = {}; for (const v of runWork.values()) { const k = v.agentId || 'agent'; const c = o[k] || (o[k] = { tools: 0, dels: 0 }); c.tools += v.tools; c.dels += v.dels; } return o; })(),   // proven-work tally per agent, summed over ITS live runs (runWork is per-run since audit #5)
    routeAt: (x, y) => routeTagFor(x, y),
    outboundAt: aid => outboundBeltTile(aid),   // where would this agent's product crate spawn (verify hook)
    sourceAt: aid => (routingPlan && typeof Pipeline !== 'undefined' && Pipeline.sourceFor) ? Pipeline.sourceFor(routingPlan, aid) : null,   // which INBOX would an addressed item enter through (verify hook)
    pollFeed: () => pollFeedState(),
    pollShip: () => pollShipStats()
  });
  /* STILL WAKE (2026-10-21): a call from outside that changes what the floor shows — a body's activity or skin, a bubble, a
     camera move, a spawn, a ceremony beat, a debug drive — wakes a still floor after it runs, so it lands on the next vsync and
     never waits out a 33 ms still interval. Reads (renderPace, cameraState, dbg, ...) stay unwrapped: a poll must not keep a
     still floor at full pace. Every `_dbg*` hook is wrapped (dev only; a wake costs one draw). Every export that writes the
     camera (scale, pan, a lock, an ease, a scripted move) is here — frameReviewRoom's cut (the builder frames what it built
     from a timer) waited out a still interval until the final fixes; test/render-still.test.js walks the source and fails a
     new camera API left out. */
  const WAKE_API = new Set(['init', 'setStageOccluded', 'frameReviewRoom', 'loadStation', 'spawn', 'spawnAgent', 'despawnAgent', 'setSkin', 'relabel', 'setActivityFor', 'dropRun',
    'focusBody', 'lockBody', 'restoreCamera', 'setOverlays', 'setChatFocus', 'chatFocusPing', 'setActivity', 'wakeIn',
    'beginAwakening', 'playArrival', 'cancelArrival', 'setWakeProgress', 'igniteSpark', 'armKindle', 'kindleHold', 'camPushIn',
    'camCreep', 'camPunch', 'camPullBack', 'awakenTurn', 'truthPulse', 'beginFlood', 'collapseFlood', 'endAwakening',
    'releaseAwakening', 'say', 'focusAgent', 'refit', 'resumeBridge', 'rebake', 'invalidatePropShadows', 'setXp', 'pulseLevelUp',
    'noteStepTest', 'setFocusRoom']);
  function wakeOnCall(api) {
    for (const k of Object.keys(api)) {
      const f = api[k];
      if (typeof f !== 'function' || !(WAKE_API.has(k) || k.startsWith('_dbg'))) continue;
      api[k] = function () { try { return f.apply(this, arguments); } finally { motionWake(); } };
    }
    return api;
  }
  return wakeOnCall({ init, rebake, invalidatePropShadows, setStageOccluded, frameReviewRoom, renderStill, renderStillOfTiles, crewFrames, crt: CRT, renderPace, slagLog: () => (slaglog ? slaglog.recent() : []),
    // STILL WAKE: voice.js flips Voice.isSpeaking / isListening from audio and STT callbacks between frames (the hero's talk
    // track, the listening ring, a voice-held bubble) — it calls this on every flip so the change lands on the next vsync
    voiceChanged: () => { motionWake(); },
    // LINE WATCH: the Workflow panel pushes the step-test session it polls; reads today's numbers for a line
    noteStepTest, lineStatsFor: id => (lineStats.known ? (lineStats.byLine[id] || null) : null), pollLineStats,
    // a bay's live state — the lamp's own fold (WORKING only once the sidecar confirmed the run), with how long it has held
    bayLive: id => { const w = lineWatch(); if (!w || !id) return null; const t = lwNow(), s = w.status(id, t); return Object.assign({}, s, { forMs: s.since != null ? Math.max(0, t - s.since) : null }); },
    _dbgLineWatch: () => ({ setDraw: on => { lwDrawOff = !on; return !lwDrawOff; }, watch: watch ? watch.snapshot() : null, stats: lineStats, status: id => (watch ? watch.status(id, lwNow()) : null),
      crates: () => (convey ? convey.peekBoxes(T).filter(b => b.payload && !b.payload.ghost).map(b => { const wx=b.wx, wy=b.wy-1; return { id: b.id, box: b.payload.box || null, workitemId: b.payload.workitemId || null, runId: b.payload.runId || null, sx: wx * scale + panX, sy: wy * scale + panY }; }) : []),
      bays: () => (routingPlan && routingPlan.dockBays ? routingPlan.dockBays.filter(d => d.agentId).map(d => { const b = bayPlateBox(d); return { propId: d.propId, agentId: d.agentId, sx: b.cx * scale + panX, sy: (d.y + (d.h || 1) / 2) * T * scale + panY, lampX: (b.left + b.width - 4.75) * scale + panX, lampY: (b.top - 0.9) * scale + panY }; }) : []),
      plates: () => (routingPlan && routingPlan.lines && geo ? routingPlan.lines.map(l => { const ip = geo.props.find(q => q.id === (l.intakes && l.intakes[0])); return ip ? { lineId: l.lineId, sx: (ip.x + (ip.w || 1) / 2) * T * scale + panX, sy: ip.y * T * scale + panY } : null; }).filter(Boolean) : []),
      dpr: window.devicePixelRatio || 1 }),
    // BUILD MODE freezes this world and can display its already-painted station.
    // Identity and both invalidation flags prevent borrowing another save or a
    // pre-edit bake. The editor replaces its reference on its first real edit.
    refitBake: st => st === station && !geoDirty && !bakeDirty && cache && geo
      ? { cache, geo } : null,
    // ...and the way back (see handedBake): BUILD MODE's stitched floor, for the rebake its close() starts
    adoptBuildBake: (st, bake) => { handedBake = st && st === station && bake && typeof st.getSeq === 'function' ? { station: st, seq: st.getSeq(), bake } : null; return !!handedBake; },
    // FEED TRUTH accessor (guided workflows): the exact server-proven state the NO FEED nag keys on —
    // BUILD MODE's finish-the-line card reads THIS, never a parallel poll, so the two can never disagree.
    fedLines: knownFedLines,
    // a line's name by its id, by the floor's one rule (lineNameOf) — DELIVERABLES › TO REVIEW names a SEND TO's ends with it
    lineName: lineNameOf,
    feedState: () => ({ known: feedState.known, fed: feedState.fed }),
    // the server answers that feed truth was read from ({ chans, cron, lt } | null until one answered) — what starts ONE line
    startFacts: () => startFacts,
    // does this INBOX's line wait on a routine saved while scheduling is off? (the floor's SCHEDULE OFF — CLICK) — BUILD MODE's
    // finish card asks it with ITS OWN compiled plan (plan param), so a line stamped this session answers too
    schedOffFor: (intakeId, plan) => schedOffFor(intakeId, plan),
    // FEED RE-CHECK on demand (2026-08-22): the INBOX card's CREATE ROUTINE path awaits this so the card, the
    // NO FEED nag and the finish checklist flip on the server's answer NOW, not on the next 60s poll / reload.
    pollFeed: () => pollFeedState(),
    /* PLAN SYNC on demand (run-now ordering, 2026-08-22): BUILD MODE freezes the sim (world.stop), so a floor edit
       sets geoDirty but the recompile + POST only ran at the NEXT frame — i.e. on BUILD MODE close. A sample / RUN
       NOW fired mid-session therefore ran the LAST POSTED line. Every run trigger awaits THIS first: recompile
       now if the floor is dirty, then resolve with the poster's verdict + the compiled plan's BLOCKING errors
       (the same codes the floor nags with), so the caller can refuse instead of running a stale or broken line. */
    syncPlan: () => {
      if (station && (geoDirty || !geo)) rederive();
      const errors = (routingPlan && routingPlan.errors ? routingPlan.errors : []).filter(e => !e.warn);
      return planPoster.flush().then(s => Object.assign({ errors: errors, hash: routingPlan ? routingPlan.hash : null }, s));
    },
    /* PLAN SYNC, READ-ONLY (station.layout, 2026-09-28): the facts syncPlan resolves with — the poster's verdict +
       the compiled plan's BLOCKING errors — plus `pending` (the floor changed since its last compile, e.g. while
       BUILD MODE holds the world frozen), WITHOUT recompiling or posting: a read must never be what sends a half-built
       floor to the router. `station: false` = no floor loaded (nothing is known). */
    displayPoint: toWorld, planStatus: () => Object.assign({ station: !!station, pending: !!(station && (geoDirty || !geo)),
      errors: (routingPlan && routingPlan.errors ? routingPlan.errors : []).filter(e => !e.warn), hash: routingPlan ? routingPlan.hash : null }, planPoster.state()),
    loadStation, spawn, spawnAgent, despawnAgent, setSkin, relabel, setActivityFor, agentRunsLive, dropRun: dropRunFromPage, focusBody, lockBody, cameraMode, cameraState, restoreCamera, setFrameCap, yieldToUi, setOverlays, setCinecamIdle, setCinecamRest, setIdleRenderer, idleRendererOn: () => idleRenderer, setChatFocus, chatFocusPing, start, stop, setActivity, wakeIn, beginAwakening, playArrival, cancelArrival, setWakeProgress, igniteSpark, armKindle, kindleHold, camPushIn, camCreep, camPunch, camPullBack, awakenTurn, truthPulse, beginFlood, collapseFlood, endAwakening, releaseAwakening, awakeningHeld, say, focusAgent, getActivity: () => activity, getUse: () => (agent ? agent.usingProp : null), setOnClick, setOnArcade, setOnOutbox, setOnMissionBoard, setOnTrophyCase, setOnPluginTerminal, setOnRoomClick, setFocusRoom, setOnDesk, setOnGear, setOnBayAssign, setOnIntakeFeed, setOnIntakeSample, refit, pauseBridge, resumeBridge, linkState, _dbgSeedRun, _dbgAgeRun, _dbgReconcile, _dbgSweep, _dbgSendTo, _dbgLinkState, _dbgDropBridge, _dbgCurveState, _dbgLoseCurveContext, _dbgLoseCanvases, _dbgCanvasLoss, _dbgKillStageContext, _dbgStageState, _dbgBeltLegibility, _dbgPropClientPoint, _dbgDeskClientPoint, _dbgSleep, _dbgUseProp, _dbgArrive, _dbgLeisure,
    // AGENT GROWTH: XpStore pushes pre-computed Xp.compute() snapshots here; pulseLevelUp fires
    // the addressed body's gold ring. The colony headline is the top-bar STATION chip.
    setXp: (agentId, a) => {
      if (a === undefined && (agentId == null || typeof agentId === 'object')) { a = agentId; agentId = agent && agent.id; }   // old one-arg shape
      const id = agentId || (agent && agent.id) || 'agent';
      if (a) xpByAgent.set(id, a); else xpByAgent.delete(id);
      xpAgent = agent ? (xpByAgent.get(agent.id) || null) : null;
    },
    pulseLevelUp: (agentId, level) => {
      if (level === undefined && typeof agentId === 'number') { level = agentId; agentId = agent && agent.id; }   // old one-arg shape
      const now = performance.now();   // one clock read so the ripple + caption share an origin
      const b = bodyForAgent(agentId || (agent && agent.id)) || (!agentId ? agent : null);
      if (!b) return;
      b.levelUpAt = now;
      if (b === agent) levelUpAt = now;
      // a brief "LEVEL N" caption rides the gold ripple — but never stomp a live, NON-EMPTY (real) message bubble
      if (level != null && !(b.say && b.say.text && b.say.until > now)) b.say = { text: 'LEVEL ' + level, until: now + 2600 };
    },
    // read-only introspection for live verification of idle behavior (no side effects)
    dbg: () => agent && { goal: agent.goal, quirkKind: agent.quirkKind, sitting: agent.sitting, state: agent.state, stilling: !!agent.stilling, firstWakeDone, wakePhase: agent.wakePhase, moving: !!agent.target, paused: fnow < (agent.pauseUntil || 0), pauseLook: agent.pauseLook, dir: agent.dir, attn: (agent.attn && fnow < agent.attn.until) ? { x: agent.attn.x, y: agent.attn.y, inMs: Math.round(agent.attn.until - fnow) } : null, drive: (fnow < (agent.driveUntil || 0)) ? agent.drive : null, tile: tileOf(agent.px, agent.py), idleUntil: Math.round((agent.idleUntil || 0) - fnow), quirkCd: Math.round(Math.max(0, (agent.quirkCd || 0) - fnow)), offbeatCd: Math.round(Math.max(0, (agent.offbeatCd || 0) - fnow)), fond: [...agent.fond.entries()], pendingMourn: pendingMourn && { tx: pendingMourn.tx, ty: pendingMourn.ty, fond: pendingMourn.fond }, decor: agentDecor.length, crew: crew.length, spendUsd: floor ? (floor.snapshot().spendUsd || 0) : 0, boxes: convey ? convey.boxCount() : 0, queueDepth: queueDepthNow(), bridge: { paused: bridgePaused, es: !!chanES, poll: !!connPollTimer, readyState: (chanES ? chanES.readyState : -1), lastEventMsAgo: (lastSseEventAt ? Math.round((typeof performance !== 'undefined' ? performance.now() : fnow) - lastSseEventAt) : null), linkDown: linkDown((typeof performance !== 'undefined') ? performance.now() : fnow) }, ttl: { runClocks: runStartByAgent.size, glyphs: glyphByAgent.size, serverLit: serverLit.size, runTtlMs: RUN_TTL_MS, awaitTtlMs: AWAIT_TTL_MS }, await: awaitPrompt ? { promptId: awaitPrompt.promptId, arrived: awaitArrived, source: awaitAnchor ? awaitAnchor.source : null, anchor: awaitAnchor ? { tx: awaitAnchor.tx, ty: awaitAnchor.ty } : null } : null, proposalsPinned: pinnedCount, social: socialBeat && { kind: socialBeat.kind, aId: socialBeat.aId, bId: socialBeat.bId }, chase: chaseId != null && { id: chaseId, phase: (bodyForAgent(chaseId) && bodyForAgent(chaseId).chase && bodyForAgent(chaseId).chase.phase) || null }, chaseGateIn: Math.round(Math.max(0, chaseGateUntil - fnow)), cursorFresh: (fnow - lastCursor.t) < CURSOR_FRESH_MS, cursorMoving: (fnow - cursorMoveT) < CURSOR_MOVING_MS },
    // read-only camera truth for the DEV verify harness (+ the war-room HUD chip): who drives the camera
    // ('manual' | 'lock' = session follow | 'auto' = idle cinecam), which body is locked, and how long the
    // Commander has been hands-off. Pure read, no side effects — the testapi idiom.
    cameraDbg: () => ({ mode: cameraMode(), lockId: camLock ? camLock.id : null, source: camLock ? camLock.source : null, idleMs: Math.round(performance.now() - camUserAt), idleRenderer, cineRested: cineRested(performance.now()), crewSettled: crewSettledCount(), thresholdMs: cineIdleMs, scale: +scale.toFixed(3), panX: Math.round(panX), panY: Math.round(panY), gates: { anim: !!camAnim, frozen: awakeFrozen, cache: !!cache, reduceMotion: reduceMotion() } }),
    // TEST/DEBUG ONLY — the D3 border-meeting pure geometry (sharedEdge/borderTileFor), exposed read-only for the
    // DEV harness. No world state touched (both are pure; borderTileFor takes an injected walkable predicate).
    // The headless coverage lives in test/social-border.test.js (extracts the D3-PURE-GEOMETRY block from source).
    _dbgSocialGeom: { sharedEdge: (ra, rb) => sharedEdge(ra, rb), borderTileFor: (rect, edge, cur, walkableFn) => borderTileFor(rect, edge, cur, walkableFn) },
    /* TEST/DEBUG ONLY — the 2026-08-17 pass: bodies are solid, walls block sight, the belt is bounded.
       All three are properties of a LIVE floor over TIME (an overlap lasts a few frames; a through-wall
       conversation needs two bodies in two rooms), so none of them can be proven by a source read. These
       are the read-only probes a soak samples. Nothing here mutates world state.
         _dbgLos      — ask the shipped sightline test about any two tiles (walls/doors of the real bake)
         _dbgSpacing  — the CLOSEST pair of placed bodies right now, in px + tiles, against the law's
                        threshold. `min >= personalPx` sampled every frame IS the no-overlap proof.
         _dbgBeltWatch— who (if anyone) holds the station's single conveyor-watch claim, and every body's
                        remaining cooldown: the readout that tells a congregation from a coincidence. */
    _dbgLos: (ax, ay, bx, by) => losClear(ax | 0, ay | 0, bx | 0, by | 0),
    _dbgSpacing: () => {
      const list = allBodies().filter(b => b && !b.unplaced);
      let min = Infinity, pair = null;
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const d = Math.hypot(list[i].px - list[j].px, list[i].py - list[j].py);
        if (d < min) { min = d; pair = [list[i].id, list[j].id]; }
      }
      return { bodies: list.length, minPx: list.length > 1 ? +min.toFixed(2) : null, minTiles: list.length > 1 ? +(min / T).toFixed(2) : null, personalPx: +(PERSONAL_TILES * T).toFixed(2), pair };
    },
    _dbgBeltWatch: () => {
      const now = (typeof performance !== 'undefined') ? performance.now() : fnow;
      return {
        belts: (geo && geo.belts) ? geo.belts.length : 0,
        held: beltWatchTaken(now) ? (beltWatch.body.id || null) : null,
        watching: allBodies().filter(b => b && !b.unplaced && b.goal === 'watch').map(b => b.id),
        cooldownsMs: allBodies().filter(b => b && !b.unplaced).map(b => ({ id: b.id, ms: Math.max(0, Math.round((b.beltWatchCd || 0) - now)) })),
      };
    },
    // TEST/DEBUG ONLY — is this prop type freely crossable, or does prop awareness route bodies around
    // it? A rug missing from SOFT_CROSS still places, renders and stays walkable — the ONLY visible
    // symptom is bodies stepping around it — so this is the one seam that needs a live readout.
    _dbgSoftCross: (t) => SOFT_CROSS.has(String(t)),
    // TEST/DEBUG ONLY — containment harness: raw-place a body (bypassing every walkable-checked picker)
    // so the per-tick containment backstop (containBody / hero ensureAgentValid) is provable live.
    // read-only proof hook (summon lines): how many links are still live and which agents wear a tag right now
    _dbgActivity: () => ({ liveLinks: summonLinks.filter(L => !L.tEnd).map(L => (L.fromId || 'agent') + '>' + L.toId), tags: Array.from(plateByAgent.keys()) }),
    _dbgTeleport: (aid, px, py) => { const b = bodyForAgent(aid); if (!b) return false; b.pathPts = null; b.target = null; b.sitting = false; b.seated = false; b.px = +px; b.py = +py; return true; },
    // Local review controls use the real navigation path, including obstacle clearance.
    _dbgReviewWalk: (aid, tx, ty) => {
      const b=bodyForAgent(aid);if(!b||!geo||!Number.isInteger(tx)||!Number.isInteger(ty))return false;
      const keep=self;self=b;
      try{releaseSeat();b.sitting=false;b.seated=false;b.usingProp=null;b.goal='wander';return setPathTo({x:tx,y:ty});}
      finally{self=keep;}
    },
    _dbgReviewSeat: (aid, propId) => {
      const b=bodyForAgent(aid),p=geo&&geo.props.find(p=>p.id===propId);
      const kind=p&&propUse(p)?.kind;if(!b||!p||!['seat','couch'].includes(kind))return false;
      // Fixture scope: let the borrowed actor review a seat outside its usual roam radius.
      // Occupancy, collision, approach path, arrival and rendering remain the real mechanisms.
      const keep=self;self=b;
      try{
        releaseSeat();b.sitting=false;b.seated=false;b.pathPts=null;b.target=null;
        for(const [dx,dy] of SEAT_NB){if(geo.walkable(p.x+dx,p.y+dy,blocked)){const f=footOf(p.x+dx,p.y+dy);b.px=f.x;b.py=f.y;break;}}
        const zone={kind:'leash',cx:p.x,cy:p.y,r:Math.max(p.w,p.h)+4};
        const now=performance.now(),ok=kind==='couch'?planCouchSit(now,p,null,'north',zone):planSeat(now,p,zone);
        if(ok&&b.pendSeat)arrive(now); // already-adjacent plans may have arrived themselves
        return ok;
      }finally{self=keep;}
    },
    _dbgStrain: on => { strainForce = on == null ? null : !!on; if (strainForce == null) { strained = strainProbe = false; strainDraws = 0; } return renderPace(); },   // perf A/B: force STRAINED DETAIL on/off, null = automatic
    _dbgReviewPerformance: enabled => {
      const samples=reviewPerformance.samples.slice();
      if(typeof enabled==='boolean'){reviewPerformance.enabled=enabled;reviewPerformance.samples=[];}
      return {samples,renderFaults,props:geo?.props.length||0,scale,canvas:cv?[cv.width,cv.height]:null,crtBackend:_glFailed?'cpu':_glReady?'webgl':'uninitialized',probeBackend:probeAsyncFailed?'sync-backstop':'async'};
    },
    // Local catalog audit: real geometry, routing, approach, claim and arrival
    // functions. Actor positioning/arrival are controlled fixture setup, not
    // evidence that the idle scheduler selected these props autonomously.
    _dbgReviewProp: (aid, propId, action='inspect') => {
      const b=bodyForAgent(aid),p=geo?.props.find(p=>p.id===propId);
      if(!b||!p)return null;
      const s=PropSprites.spec(p.t),u=propUse(p),f=PropSprites.footprintAt(p.t,p.r||0);
      const front={x:Math.floor(p.x+p.w/2),y:p.y+p.h},back={x:front.x,y:p.y-1};
      const walkable=q=>geo.walkable(q.x,q.y,blocked);
      const route=walkable(front)&&walkable(back)?geo.path(front.x,front.y,back.x,back.y,blocked):null;
      const anchor=isWorkstationProp(p.t)?deskSeat(p):u&&PropAnchor.deriveAnchor(p,geo,{approach:useApproach(u,p),sit:!!u.sit,extra:blocked});
      const out={id:p.id,type:p.t,r:p.r||0,mirror:!!p.m,footprint:[p.w,p.h],canonical:[f.w,f.h],mount:station.mountOf(p),
        kind:u?.kind||null,workstation:isWorkstationProp(p.t),front:walkable(front),back:walkable(back),route:route?route.length:null,
        floorFront:front,anchor:anchor||null,side:sideSeat(p),flat:!!s.flat,interaction:'none',motion:{spd:b.spd,odo:b.odo,odoAge:performance.now()-(b.odoAt||0),paused:fnow<(b.pauseUntil||0),frozen:awakeFrozen,activity,bodies:allBodies().length}};
      out.result={seated:!!b.seated,sitting:!!b.sitting,lying:!!b.lying,dir:b.dir,usingProp:b.usingProp||null,px:b.px,py:b.py,seatLift:b.seatLift||0,seatKey:b.seatKey||null};
      if(action==='inspect')return out;
      if(action==='use'&&isWorkstationProp(p.t)){
        // The generated working chair belongs to an assigned desk. Exercise
        // that real ownership path so the fixture never sits on a bare tile.
        for(const q of geo.props)if(q.agentId===aid&&isWorkstationProp(q.t))station.assignPropAgent(q.id,'');
        station.assignPropAgent(p.id,aid);rederive();
      }
      const keep=self;self=b;
      try{
        releaseSeat();seizeFromIdle(b);b.sitting=false;b.seated=false;b.lying=false;b.pathPts=null;b.target=null;b.goal=null;b.usingProp=null;
        if(action==='walk' && route){
          Object.assign(b,{px:footOf(front.x,front.y).x,py:footOf(front.x,front.y).y,goal:'wander',idleUntil:performance.now()+60000});
          out.destination=footOf(back.x,back.y);out.planned=setPathTo(back);return out;
        }
        let start=walkable(front)?front:anchor&&{x:anchor.tx,y:anchor.ty};
        if(action==='live' && walkable({x:front.x,y:front.y+2}))start={x:front.x,y:front.y+2};
        if(start){const pt=footOf(start.x,start.y);b.px=pt.x;b.py=pt.y;}
        const zone={kind:'leash',cx:p.x,cy:p.y,r:Math.max(p.w,p.h)+8},now=performance.now();
        if(u?.kind==='seat'||u?.kind==='couch'){
          out.interaction='seat';out.planned=u.kind==='seat'?planSeat(now,p,zone):planCouchSit(now,p,null,'north',zone);
          if(action!=='live'&&out.planned&&b.pendSeat){b.target=null;b.pathPts=null;arrive(now);}
        }else if(u?.kind==='bed'){
          out.interaction='bed';out.planned=planBedSleep(now,p.id,zone);
          if(action!=='live'&&out.planned&&b.pendSeat){b.target=null;b.pathPts=null;arrive(now);}
        }else if(isWorkstationProp(p.t)&&anchor){
          out.interaction='workstation';const pt=seatFoot(anchor);b.px=pt.x;b.py=pt.y;stepCrewToSeat(b,anchor,16,now);out.planned=!!b.sitting;
        }else if(u&&anchor){
          out.interaction='approach';out.planned=setPathTo({x:anchor.tx,y:anchor.ty});
          if(out.planned){b.goal='use';b.usingProp=p.id;b.useFace=anchor.face;b.useSit=!!anchor.sit;b.target=null;b.pathPts=null;const pt=footOf(anchor.tx,anchor.ty);b.px=pt.x;b.py=pt.y;arrive(now);}
        }
        if(action==='use' && b.seated)b.useUntil=now+60000; // manual visual review holds the real pose
        out.result={seated:!!b.seated,sitting:!!b.sitting,lying:!!b.lying,dir:b.dir,usingProp:b.usingProp||null,px:b.px,py:b.py,seatLift:b.seatLift||0};
        return out;
      }finally{self=keep;}
    },
    // TEST/DEBUG ONLY — read the huddle SELECTION counters (see huddleStats). Answers "why was there
    // no trio" without a second instrumented build: planned vs. how many candidates each huddle saw
    // vs. roll vs. tile failure. Read-only snapshot; the caller cannot mutate the live object.
    _dbgHuddleStats: () => JSON.parse(JSON.stringify(huddleStats)),
    /* TEST/DEBUG ONLY — COMPANIONS readout + selection sampler.
       A real social beat fires once every 30-60s and picks ONE partner, so waiting for the bias to
       show up on its own is not a verification, it is a vigil — and a rare surface that never gets
       forced is exactly how this project has shipped broken beats before. So this drives the SHIPPED
       pickByBond (not a re-derivation) `n` times over a candidate list and reports where it landed.
       A green read means the real selection maths, fed the real polled graph, actually favours the
       agents the run log proved. `graph` is the loaded bond map, so a zero-bias result can always be
       told apart from an empty graph. */
    /* TEST/DEBUG ONLY — TIER E THE GATHERING. A beat gated on 30 minutes of unattended quiet plus an
       hourly roll cannot be observed by waiting: that is a vigil, and a surface that never renders on
       the dev box is invisible to every live-verify pass. So `_dbgGatherNow` bypasses the FREQUENCY
       gates ONLY (quiet window, hourly roll, chance, cooldown) — exactly the discipline trioprobe's
       `force` follows. Every legality gate still runs inside startGathering: enough placed idle
       bodies, and a formation the floor can actually seat. A staged pass must never be able to print
       success for an assembly the real trigger could not have produced. */
    _dbgGatherNow: () => {
      const now = (typeof performance !== 'undefined') ? performance.now() : fnow;
      if (gathering) return { ok: false, err: 'a gathering is already live' };
      gatherGateUntil = -1e9;                                     // frequency only
      const keep = self;
      try { self = agent; return { ok: !!startGathering(now), state: gatherStateSnapshot() }; }
      finally { self = keep; }
    },
    // read-only snapshot of the live assembly — roles, slots, who has actually arrived, and the phase.
    _dbgGatherState: () => gatherStateSnapshot(),
    /* Which gate is actually holding the gathering back (or tearing it down)? gatheringBroken is an OR
       of six conditions and a live station gives no clue which one fired — the first probe run saw the
       assembly scatter within one tick and the only honest way to find out was to read them apart. */
    _dbgGatherGates: () => {
      const now = (typeof performance !== 'undefined') ? performance.now() : fnow;
      const bodies = gatherBodiesLive();
      return {
        cursorPresent: cursorPresent(now), pageVisible: pageVisible(),
        heroTasked: activity === 'task', chatHot: chatHot(now),
        attended: stationAttended(now), quietMs: Math.round(now - stationBusyAt),
        live: !!gathering, phase: gathering ? gathering.phase : null,
        party: bodies.length, planless: bodies.filter(b => b.gather == null).map(b => b.id),
        working: bodies.filter(b => b.working).map(b => b.id),
        unplaced: bodies.filter(b => b.unplaced).map(b => b.id),
        broken: gathering ? gatheringBroken(now) : null,
      };
    },
    /* Drive the SCATTER through the real predicate rather than a staged teardown: stamping the cursor
       is precisely what "the Commander came back" means to gatheringBroken, so this proves the shipped
       exit path (and the overseer's late break) instead of a copy of it. */
    _dbgGatherReturn: () => {
      const now = (typeof performance !== 'undefined') ? performance.now() : fnow;
      if (!lastCursor) lastCursor = { wx: 0, wy: 0, t: 0 };   // shape matches the module's own tracker
      lastCursor.t = now; cursorMoveT = now;
      return { broken: gatheringBroken(now) };
    },
    _dbgAffinity: (anchorIds, ids, n) => {
      const list = (Array.isArray(ids) ? ids : []).map(id => ({ id: id }));
      const anchors = Array.isArray(anchorIds) ? anchorIds : [anchorIds];
      const sample = {};
      for (const o of list) sample[o.id] = 0;
      const runs = Math.max(0, Math.min(20000, n | 0));
      for (let i = 0; i < runs; i++) { const p = pickByBond(anchors, list); if (p) sample[p.id]++; }
      return {
        graph: Array.from(affinityPairs.entries()).map(([k, v]) => ({ pair: k, strength: v })),
        weights: bondWeights(anchors, list.map(o => o.id), bondOf, BOND_PULL),
        sample: sample, runs: runs
      };
    },
    /* TEST/DEBUG ONLY — W6 peer-chatter readout: which bodies are carrying a live glyph line right
       now, straight off the SAME `chatter` objects the renderer draws from (never a re-derivation,
       so a green read cannot mean anything but "that bubble is on screen"). `words` is the rune-
       INDEX shape, which is all there is — there is no text on this path to report. */
    _dbgChatter: () => {
      const now = (typeof performance !== 'undefined') ? performance.now() : fnow;
      const all = (agent ? [agent] : []).concat(crew);
      return {
        beat: socialBeat ? { kind: socialBeat.kind, ids: participantIds(socialBeat).slice() } : null,
        alphabet: RUNES.length, holdMs: CHATTER_MS,
        live: all.filter(b => b && b.chatter && (now - b.chatter.at) <= CHATTER_MS && now <= b.chatter.until).map(b => ({
          id: b.id, talking: !!b.talking, ageMs: Math.round(now - b.chatter.at), leftMs: Math.round(b.chatter.until - now),
          words: b.chatter.words.map(w => w.slice()), dialect: dialectFor(b).slice()
        }))
      };
    },
    /* TEST/DEBUG ONLY — assemble a huddle from named bodies through the REAL planHuddle path (same
       borrowed-actor discipline as _dbgSit/greetNewcomer: set `self`, restore in finally). A trio is
       rare by design — it needs three eligible bodies standing together AND a roll AND a legal third
       tile — so waiting for the idle engine's dice is not a way to prove the three-body conversation
       WORKS. `force` bypasses the frequency roll ONLY; every legality gate (zone containment, pair
       cooldowns, the tile resolver, the single-slot rule) is untouched, so what this proves is the
       real thing and not a staged one. Returns the roster that was actually armed. */
    _dbgHuddle: (ids, force) => {
      if (!geo || !Array.isArray(ids) || ids.length < 2) return { ok: false, err: 'need >= 2 ids' };
      const bodies = ids.map(bodyForAgent);
      if (bodies.some(b => !b || b.unplaced)) return { ok: false, err: 'a body is missing or unplaced' };
      if (socialBeat) return { ok: false, err: 'an encounter is already live' };
      const keep = self, now = (typeof performance !== 'undefined') ? performance.now() : fnow;   // the same clock the tick hands every social function
      try {
        self = bodies[0];
        const ok = planHuddle(bodies[0], bodies.slice(1), now, !!force);
        return { ok: !!ok, roster: socialBeat ? participantIds(socialBeat).slice() : null, kind: socialBeat ? socialBeat.kind : null };
      } finally { self = keep; }
    },
    // TEST/DEBUG ONLY — deterministically seat a body on a single-tile seat prop (stool/chair) through the
    // REAL planSeat path (claim + pendSeat + lift + counterFace), so the perch render is provable live
    // without waiting on the idle engine's dice. Same borrowed-actor discipline as spawnAgent (B1 restore).
    _dbgSit: (aid, propId) => {
      const b = bodyForAgent(aid); if (!b || !geo || !geo.props) return false;
      const p = geo.props.find(q => q.id === propId); if (!p) return false;
      // park the body on a walkable neighbour FIRST (geo frame, not doc coords — the local-pixel-frame
      // trap) so the plan is position/zone-independent: a roam-anchored zone across the map would
      // otherwise fail planSeat's in-zone check and the proof would be testing the caller's teleport math.
      for (const [dx, dy] of SEAT_NB) {
        const ax = p.x + dx, ay = p.y + dy;
        if (geo.walkable(ax, ay, blocked)) { b.pathPts = null; b.target = null; b.sitting = false; b.seated = false; b.px = (ax + 0.5) * T; b.py = (ay + 0.5) * T; break; }
      }
      const keep = self; self = b;
      try { return planSeat(performance.now(), p, zoneFor(b)); }
      finally { self = keep; }
    },
    // TEST/DEBUG ONLY — the same deterministic seating for a COUCH-kind prop (sofa, recliner) through the
    // REAL planCouchSit path (cushion claim + pendSeat + the side-seat perch), so the cushion render is
    // provable live. Separate from _dbgSit because the two planners are separate: a couch claims a numbered
    // cushion slot and can carry a TV to watch, a stool claims the whole prop.
    _dbgCouchSit: (aid, propId, tvId, face) => {
      const b = bodyForAgent(aid); if (!b || !geo || !geo.props) return false;
      const p = geo.props.find(q => q.id === propId); if (!p) return false;
      for (const [dx, dy] of SEAT_NB) {                     // park adjacent first — same reason as _dbgSit
        const ax = p.x + dx, ay = p.y + dy;
        if (geo.walkable(ax, ay, blocked)) { b.pathPts = null; b.target = null; b.sitting = false; b.seated = false; b.px = (ax + 0.5) * T; b.py = (ay + 0.5) * T; break; }
      }
      const keep = self; self = b;
      try { return planCouchSit(performance.now(), p, tvId || null, face || 'north', zoneFor(b)); }
      finally { self = keep; }
    },
    // read-only body snapshot for the DEV test harness (window.__SKYNET_TEST__) — the Tier A/B/C substrate.
    // Pure read, no side effects: the hero + every crew body, each with tile/zone/glance/goal/moving so the
    // floor invariants (idle stays in-zone · awareness is gaze-only · summoned walks to its OWN workstation)
    // can be auto-asserted instead of eyeballed. Mirrors dbg()'s clock (fnow) and helpers (tileOf/zoneFor).
    bodies: () => {
      const snap = (b, hero) => {
        if (!b) return null;
        const t = tileOf(b.px, b.py);
        const rt = tileOf(bodyPosX(b), bodyPosY(b));
        const z = zoneFor(b);
        const fd = facingDetail(b), fp = fd && fd.prop;
        return {
          id: b.id, name: b.name, hero: !!hero,
          tile: t, renderTile: rt, px: Math.round(b.px), py: Math.round(b.py), dir: b.dir, state: b.state,
          goal: b.goal || null, moving: !!b.target, working: !!b.working, sitting: !!b.sitting,
          waitingApproval: b === agent ? !!awaitPrompt : crewIsAwaiting(b),
          seated: !!b.seated, unplaced: !!b.unplaced, summoned: !!b.summoned,   // summoned = carries the idle inner life (roster bodies must, post-relaunch too)
          visTopPy: (b.visTopPy != null) ? Math.round(b.visTopPy) : null,       // drawn head-top (world px) — the overlay anchor drawBubble/drawNameplate use
          say: (b.say && b.say.text && b.say.until > fnow) ? b.say.text : null,
          target: b.target ? { tile: tileOf(b.target.x, b.target.y), x: Math.round(b.target.x), y: Math.round(b.target.y) } : null,
          glance: b.glance ? { dir: b.glance.dir, ms: Math.max(0, Math.round((b.glance.until || 0) - fnow)) } : null,
          zone: z, inOwnZone: tileInZone(z, t.x, t.y),
          // idle-life (2026-08-08) instrumentation — read-only, no side effects:
          facing: fd ? fd.subject : null,                               // what is one tile ahead of its RENDERED position ('wall' is the defect)
          facingProp: fp ? { id: fp.id, type: fp.t, useKind: (propUse(fp) || {}).kind || null } : null,
          facingCounter: !!(fp && isCounterProp(fp)),                   // truthful bar-stool proof: the actual prop in front is counter-ish
          wallDirs: wallDirsAt(b),                                      // control: how many of the 4 cardinals here ARE wall (a blind pick would hit wall wallDirs/4 of the time)
          quirkKind: b.quirkKind || null,
          useKind: b.usingProp ? useKindOf(b.usingProp) : null,         // WHICH prop it is using (the per-kind beat)
          usingProp: b.usingProp || null,                               // ...and the exact prop id — the one-machine-one-player proof keys on collisions here
          emote: !!(b.emote && b.emote.until > fnow),                   // the ambient stretch is playing (assets.js owns it; nothing in the idle engine fires it)
          talking: !!b.talking,                                         // W4: taking its turn in a silent exchange
          pose: b._pose || null,                                        // the sprite track it was LAST DRAWN in (assets.js records it) — render truth, not a re-derivation
          socialKind: (b.social && b.social.kind) || null,              // which encounter it is in, and
          socialPhase: (b.social && b.social.phase) || null,            // whether it is still walking to it or holding
          inHomeRoom: !!(z && z.kind === 'room' && typeof Zones !== 'undefined' && Zones.rectHas(z.rect, t.x, t.y))   // false + inOwnZone = it walked into another room on its roam radius
        };
      };
      return [snap(agent, true), ...crew.map((b) => snap(b, false))].filter(Boolean);
    },
    // does this agent have a WORKBENCH placed (-> shell.exec + verify.run)? An equipped BAY governs; with no bay
    // (simple single-agent floor) any placed workbench grants it. The run client sends this so the hero's run
    // gains shell ADDITIVELY on top of its default office (the room layout is the permission system, for the hero too).
    heroWorkbench: (agentId) => {
      if (!station) return false;
      const viaBay = (station.bayObjects && agentId) ? station.bayObjects(agentId) : [];
      if (viaBay && viaBay.length) return viaBay.indexOf('workbench') >= 0;
      return !!(station.propsByType && station.propsByType('workbench').length);
    },
    // THE MOAT (FLOOR-REAL): the agent's REAL placed capability set — the EARNED reach the run client sends so the
    // sidecar grants exactly what's on the floor (dish→web · cabinet→files · workbench→terminal · notebook→memory ·
    // studio→image · jukebox→spotify). COMPUTE is the harness FREEBIE (always granted to an interactive agent, so it
    // is never a dead wall) and CONNECTORS are account-level (added server-side), so both are excluded here — this is
    // purely the placed-on-top set. An equipped BAY governs; with no bay (the simple single-agent floor) every distinct
    // cap-prop placed anywhere is the hero's. Returns [{objectType}] room-object entries the sidecar appends as extras.
    // QUEST-LOG read: honest floor counts for the station-arc quests (belts laid, portals placed). A pure
    // projection of the live station doc — read-only, no caching, gates nothing.
    stationCounts: () => {
      if (!station || !station.doc) return { belts: 0, connectors: 0, liveRoute: 0 };
      const d = station.doc() || {};
      return {
        belts: d.belts ? Object.keys(d.belts).length : 0,
        connectors: d.props ? d.props.filter(p => p && p.t === 'connector_portal').length : 0,
        // tiles on a COMPLETE intake→bound-bay route (the same energized set the renderer draws) — the
        // st:belt quest completes on THIS, not on belts laid, so it can never reward a dead line.
        // A saved, fitted route connects real workstations too. Drafts, one-off
        // handoffs, archived lines and workflows waiting for space do not count.
        liveRoute: (beltLiveSet ? Object.keys(beltLiveSet).length : 0) ||
          (d.meta?.workflows?.length && typeof WorkRoutes !== 'undefined' && typeof Pipeline !== 'undefined' &&
           WorkRoutes.routes(station,Pipeline).some(r=>r.row.mode==='saved' && r.fits) ? 1 : 0)
      };
    },
    // the live station document (read-only) — the station-quest generator reads props[] to detect the
    // OUTBOX / MISSION-BOARD standing gaps and to resolve a placement. Null when no station is loaded (headless).
    stationDoc: () => (station && station.doc ? station.doc() : null),
    renderStats: () => sceneRenderer ? sceneRenderer.stats() : { generation: 'classic' },
    // G1c — the live SlagLog ring (read-only): the most-recent wasted-spend post-mortems the floor has diagnosed.
    // The maintenance-quest generator (maintqueststore.js) tallies these by cause; a recurring cause mints a
    // fix-it quest. Returns a fresh copy (slaglog owns the ring); [] when the log isn't loaded (headless/title).
    slagPostmortems: () => { try { return (slaglog && slaglog.recent) ? slaglog.recent() : []; } catch (_) { return []; } },
    // DEV/proof read surface (pure, no side effects — the testapi idiom): where a placed prop of type `t`
    // sits ON SCREEN (CSS px), derived from the live camera + the local-frame geometry. Lets a headless
    // driver dispatch a REAL mouse click at the MISSION BOARD instead of faking the seam. Null when absent.
    propScreenRect: (t) => {
      if (!cv || !geo || !geo.props) return null;
      const p = geo.props.find(q => q.t === t);
      if (!p) return null;
      const r = U.pointerRect(cv);
      const kx = r.width / cv.width, ky = r.height / cv.height;
      const toScr = (wx, wy) => { const c = curvePoint({ x: wx * scale + panX, y: wy * scale + panY }); return { x: r.left + c.x * kx, y: r.top + c.y * ky }; };
      const a = toScr(p.x * T, p.y * T), b = toScr((p.x + (p.w || 1)) * T, (p.y + (p.h || 1)) * T);
      const c = toScr((p.x + (p.w || 1) / 2) * T, (p.y + (p.h || 1) / 2) * T);
      return { left: a.x, top: a.y, right: b.x, bottom: b.y, cx: c.x, cy: c.y };
    },
    heroCaps: (agentId) => {
      if (!station) return [];
      const viaBay = (station.bayObjects && agentId) ? station.bayObjects(agentId) : [];
      const norm = o => (o && typeof o === 'object') ? o.objectType : o;   // bayObjects entries are strings or {objectType}
      // bayObjects() returns [] both for no bay and for a real but empty assigned room. The latter is still
      // authoritative: use agentRoomId to preserve its empty scope instead of falling back station-wide.
      let hasBay = false;
      if (station.agentRoomId && agentId) {
        try { hasBay = !!station.agentRoomId(agentId); } catch (_) { return []; }
      }
      const src = (hasBay || (viaBay && viaBay.length))
        ? viaBay.map(norm)
        : ((station.doc && station.doc().props) || []).map(p => (station.capForProp ? station.capForProp(p.t) : null));
      const out = [], seen = {};
      for (const cap of src) {
        if (!cap || cap === 'computer' || cap === 'connector' || cap === 'plugin') continue;   // compute = freebie; connectors = added server-side; plugins below
        if (seen[cap]) continue; seen[cap] = true;
        out.push({ objectType: cap });
      }
      // PLUGIN TERMINALS are per-instance (like connector portals) and carry WHICH plugin they are: same room scope
      // as above — the agent's room when it has one, else the station — one entry per bound plugin.
      const terminals = (hasBay || (viaBay && viaBay.length))
        ? viaBay.filter(o => o && typeof o === 'object' && o.objectType === 'plugin' && o.pluginId).map(o => o.pluginId)
        : ((station.doc && station.doc().props) || []).filter(p => p && p.t === 'plugin_terminal' && p.pluginId).map(p => p.pluginId);
      for (const pluginId of terminals) {
        if (seen['plugin:' + pluginId]) continue; seen['plugin:' + pluginId] = true;
        out.push({ objectType: 'plugin', pluginId });
      }
      return out;
    },
    // STATION-WIDE gear (Class Loadouts shared-gear model): every capability objectType placed ANYWHERE on the
    // station, deduped — the shared gear any agent draws on under the overseer, regardless of whose desk it is in.
    // Used for SKILL availability only (a class's recipes need the station to have the gear, not the agent's own
    // room). Tool reach stays room-scoped via heroCaps. Returns [{objectType}] like heroCaps; [] on any hiccup.
    stationCaps: () => {
      if (!station) return [];
      const props = (station.doc && station.doc().props) || [];
      const out = [], seen = {};
      for (const p of props) {
        const cap = station.capForProp ? station.capForProp(p.t) : null;
        if (!cap || cap === 'computer' || cap === 'connector') continue;   // compute = freebie; connectors = server-side
        if (seen[cap]) continue; seen[cap] = true;
        out.push({ objectType: cap });
      }
      return out;
    }
  });
})();
