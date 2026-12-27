/* STARNET — tutorial.js : THE FIRST COMMAND + coachmarks + Field Manual (diegetic onboarding, P0–P3).

   The default station starts furnished with five essential capability props. The
   optional tour explains the workstation, reads the actual equipment in the agent's
   scope, and offers a real file task. It never asks for duplicate prop placements.
   Existing edited stations are described from their current floor, not from the
   starter template. Runtime access and provider availability remain separate facts.
   Bus-timed beats narrate agent.run.start / permission.prompt / agent.run.end.

   Lifecycle: fires once, right after the awakening lands (app.js passes Onboarding.start({ taught })).
   Fully skippable; a self-owned localStorage flag (starnet.tutorial.v1) means it never repeats.
   P2 = just-in-time coachmarks (seen()/markSeen()); P3 = the Field Manual codex + Station Briefing. */
'use strict';

/* DON'T BURY THE MAP — pure geometry, hoisted out of the IIFE so the gate can actually exercise it
   (test/coach-dodge.test.js), the same shape stationui.js uses for clampTerminalSize.

   finishUp() spawns BOTH the FIRST STEPS brief and the ⚑ QUESTS coachmark, and both want the bottom-left:
   the brief clamps against #left/#chat-panel, the coach clamps against the viewport, and neither knew the
   other existed — so at 1280×720 the coach (z 99000) landed square on the checklist (z 1300) the tour had
   just handed over. The brief is the DURABLE surface, so the COACH dodges.

   Four candidates in preference order, and one is only taken if it BOTH clears the brief and fits on
   screen — a fallback that merely "probably" clears is how a short viewport ends up overlapping anyway.
   ABOVE comes first: it keeps the bubble in the same column as the ring it belongs to (these fire on
   bottom-bar anchors) and off COMMS. If nothing clean fits, leave the box where the anchor put it rather
   than fling it somewhere worse. `box` is mutated and returned; `brief` is a visual-px rect. */
function dodgeRect(box, brief, vw, vh) {
  const clears = b => b.left + box.w <= brief.left || b.left >= brief.right || b.top + box.h <= brief.top || b.top >= brief.bottom;
  const fits = b => b.left >= 8 && b.left + box.w <= vw - 8 && b.top >= 8 && b.top + box.h <= vh - 8;
  if (clears(box)) return box;
  const tries = [
    { left: box.left,                top: brief.top - box.h - 12 },   // above — same column as the anchor, clear of COMMS
    { left: brief.right + 12,        top: box.top },                  // right of it
    { left: box.left,                top: brief.bottom + 12 },        // below
    { left: brief.left - box.w - 12, top: box.top }                   // left of it
  ];
  for (const c of tries) if (clears(c) && fits(c)) { box.left = c.left; box.top = c.top; return box; }
  return box;
}

/* ================= LANE 2 — CONNECT YOUR WORLD (the tour's last beat) =================
   Pure (top-level, outside the IIFE like dodgeRect, so the gate can require() it). Topic → connector map. Matching rides TopicMatch.coverage (the ONE matcher every shelf uses) over the
   Commander's GOALS beliefs; each topic is a handful of single-token labels so "run my newsletter" finds
   email and "grow the site" finds website. Order is priority order; the list is capped at 3. With no
   matching goal the generic top-3 (gmail · google-calendar · google-docs) is offered instead. */
const CONNECT_TOPICS = [
  { topic: 'email',    words: ['email', 'emails', 'inbox', 'gmail', 'newsletter', 'mailing'], ids: ['gmail'] },
  { topic: 'website',  words: ['website', 'site', 'landing', 'webflow', 'wix', 'blog'],      ids: ['webflow', 'wix'] },
  { topic: 'calendar', words: ['calendar', 'schedule', 'scheduling', 'meetings', 'booking'], ids: ['google-calendar'] },
  { topic: 'docs',     words: ['docs', 'document', 'documents', 'writing', 'notes', 'drafts'], ids: ['google-docs'] }
];
const CONNECT_GENERIC = ['gmail', 'google-calendar', 'google-docs'];
const CONNECT_LABEL = { gmail: 'Gmail', webflow: 'Webflow', wix: 'Wix', 'google-calendar': 'Google Calendar', 'google-docs': 'Google Docs' };
function wordHits(word, corpus) {
  if (typeof TopicMatch !== 'undefined' && TopicMatch.coverage) return TopicMatch.coverage(word, corpus) > 0;
  return String(corpus || '').toLowerCase().indexOf(String(word).toLowerCase()) !== -1;   // node shim / load-order fallback
}
// pure: goal texts → ordered connector ids (≤3). Exported on the node shim so the gate pins it.
function connectOffers(texts) {
  const corpus = (Array.isArray(texts) ? texts : []).map(t => String(t || '')).join(' ').toLowerCase();
  const out = [];
  if (corpus.trim()) {
    const hit = CONNECT_TOPICS.filter(t => t.words.some(w => wordHits(w, corpus)));
    // every matched topic gets its FIRST connector before any topic gets a second (wix never crowds out calendar)
    for (let rank = 0; rank < 2; rank++) for (const t of hit) {
      const id = t.ids[rank];
      if (id && out.length < 3 && out.indexOf(id) === -1) out.push(id);
    }
  }
  return out.length ? out : CONNECT_GENERIC.slice();
}
// READ-BACK truth: the FIRST STEPS connector step counts only a connector the host lists as `up`.
function connectorUp(list) { return Array.isArray(list) && list.some(c => c && c.state === 'up'); }

const Tutorial = (() => {
  const KEY = 'starnet.tutorial.v1';
  let state = load();
  let active = false, wired = false, finished = false, replayMode = false;
  let agentName = 'AGENT';
  // one-shot latches so a repeated bus event can never double-narrate a beat
  let sawStart = false, sawPermission = false, sawEnd = false, sawDeny = false;
  let cleanRunId = null;   // the demo run's id — captured ONLY on a clean, un-denied finish (it gates the handoff pitch)
  let demoActive = false, demoAgentId = null, demoRunId = null;
  let resumeFirstTask = false;
  const demoPrompts = new Set();
  let stallTimer = null;   // failsafe: if the real run never reaches the bus (sidecar down / bad key), narrate honestly instead of freezing
  // THE KIT-OUT (the floor is REAL): the first lesson is the moat — the Commander PLACES the capability gear
  // (cabinet→FILES · dish→WEB · workbench→TERMINAL · server→MEMORY) and each placement hands the agent a genuine
  // power (heroCaps → the run's real tools), so the first real job runs against tools that actually exist.
  let kitMode = false, kitNeeded = null, kitComplete = false, kitWasOpen = false, kitPollTimer = null;
  let kitHold = false, kitFlashTimer = null, kitFocusKey = null, kitReadyTimer = null;   // kit-out: flash-hold + the current sub-step's spotlight key + the post-flash "ready" timer

  function load() {
    let r = null;
    try { r = JSON.parse(localStorage.getItem(KEY)); } catch (_) {}
    if (!r || r.v !== 1) r = { v: 1 };
    if (typeof r.firstCommandDone !== 'boolean') r.firstCommandDone = false;
    if (!r.seen || typeof r.seen !== 'object') r.seen = {};
    if (!r.brief || typeof r.brief !== 'object') r.brief = {};          // P3 first-steps progress
    if (typeof r.briefDismissed !== 'boolean') r.briefDismissed = false;
    if (typeof r.briefComplete !== 'boolean') r.briefComplete = false;
    return r;
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (_) {} }

  const hasChat = () => typeof Chat !== 'undefined' && Chat.typeLine && Chat.localLine && Chat.choices;
  const seg = (t, cps, hold) => ({ text: t, cps: cps || 46, holdAfter: hold || 0 });
  function say(segs, onDone) {            // an agent line (or lines) in COMMS, via the awakening typewriter
    if (!hasChat()) { if (onDone) onDone(); return; }
    Chat.typeLine(typeof segs === 'string' ? [seg(segs)] : segs, onDone);
  }
  function sfx(n) { try { if (typeof SFX !== 'undefined' && SFX[n]) SFX[n](); } catch (_) {} }

  /* ---- overlay coordinate law: anchor rects are VISUAL px; our overlays (spot/ring/bubble/brief) are
     fixed body children whose style px may or may not be re-scaled by body.style.zoom (TEXT SIZE) —
     engines disagree (Chromium re-multiplies fixed children by the zoom, WebKit renders them 1:1).
     Trusting the zoom VALUE therefore misaims on one engine or the other (the "ring on the wrong
     button" report). So MEASURE the live behavior instead: a hidden fixed probe of style-width 100
     reports its rendered width, and visual/style is exactly the divisor every overlay needs. */
  let scaleProbe = null;
  function overlayScale() {
    if (!scaleProbe || !document.body.contains(scaleProbe)) {
      scaleProbe = document.createElement('div');
      scaleProbe.style.cssText = 'position:fixed;left:0;top:0;width:100px;height:0;visibility:hidden;pointer-events:none;';
      document.body.appendChild(scaleProbe);
    }
    const w = scaleProbe.getBoundingClientRect().width;
    return w > 0 ? w / 100 : 1;
  }

  /* ---- spotlight: a soft scrim with a cut-out hole over the surface being discussed ----
     The hole is a positioned div whose huge box-shadow IS the scrim; pointer-events:none so the
     highlighted control stays fully clickable underneath (chips, the consent buttons, etc.). */
  let spot = null, spotEl = null;
  function place(r) {
    const pad = 6, z = overlayScale();
    spot.style.left = (r.left / z - pad) + 'px'; spot.style.top = (r.top / z - pad) + 'px';
    spot.style.width = (r.width / z + pad * 2) + 'px'; spot.style.height = (r.height / z + pad * 2) + 'px';
  }
  function reposition() { if (spot && spotEl) place(spotEl.getBoundingClientRect()); }
  function spotlight(sel) {
    clearSpot();
    const el = (typeof sel === 'string') ? document.querySelector(sel) : sel;
    if (!el) return;
    spot = document.createElement('div'); spot.className = 'tut-spot';
    spotEl = el; place(el.getBoundingClientRect());
    document.body.appendChild(spot);
    window.addEventListener('resize', reposition);
  }
  function clearSpot() {
    if (spot) { window.removeEventListener('resize', reposition); spot.remove(); spot = null; spotEl = null; }
  }

  /* The floating "skip intro" corner button was REMOVED per Andrew (2026-07-20): it read as
     dev chrome sitting in the titlebar corner, and v0.6.1's law is onboarding-is-never-skipped.
     The in-panel dialogue outs (res.skip → finishUp) remain the bail path — no-gating holds. */

  /* ================= THE FIRST COMMAND ================= */
  // The file task is offered when the actual floor has file equipment. The real
  // preflight, permission settings and run events govern what happens next.
  const TASK = 'create a new file called starnet-welcome.txt containing "starnet online", then read it back and show me. If that file already exists, read it without changing it.';

  // the capability gear the kit-out walks through, in order. `grant` is the power-word grantLabelForProp returns
  // when its prop lands; `prop` is the catalog id we point at. The display LABEL and the CATEGORY tab are resolved
  // from the LIVE catalog at runtime (resolveKit) so the coach can never name a prop or tab that doesn't exist —
  // the root of the old "the CABINET"/"BUILD MODE button" drift. FILES is first so the fs demo that follows is honest.
  // (COMPUTE isn't here — always-on freebie + a synthetic desk; a SEATED workstation is editable so it doesn't
  // fire onPropPlaced, but the WORKBENCH does, which is why TERMINAL can ride the placement loop. Note the
  // workbench lives under WORKSTATIONS, the other three under CAPABILITY — resolveKit carries that, so the loop
  // guides the category switch instead of stranding the Commander.)
  const KIT_SPEC = [
    { grant: 'FILES',    prop: 'war_intelcab',    label: 'INTEL CAB',   power: 'FILES',      got: 'files equipment placed. it supports reading and writing files within your allowed folders.' },
    { grant: 'WEB',      prop: 'comms_dish',      label: 'DISH',        power: 'the WEB',    got: 'web equipment placed. it supports search and browsing; service setup and access settings still apply.' },
    { grant: 'TERMINAL', prop: 'workbench',       label: 'WORKBENCH',   power: 'a TERMINAL', got: 'terminal equipment placed. it supports commands and checks, subject to your access settings.' },
    { grant: 'MEMORY',   prop: 'gigs_servercart', label: 'SERVER CART', power: 'MEMORY',     got: 'memory equipment placed. it supports saving and retrieving notes and procedures.' }
  ];
  let KIT = KIT_SPEC.slice();   // resolveKit() rebuilds this with live labels/categories at kit start

  const hasDialogue = () => typeof Dialogue !== 'undefined';
  // a felt list: ["FILES","WEB","TERMINAL"] -> "FILES, WEB and TERMINAL"
  function listWords(a) { a = (a || []).slice(); if (a.length <= 1) return a[0] || ''; const last = a.pop(); return a.join(', ') + ' and ' + last; }
  // a Dialogue narration beat that no-ops gracefully if the panel is gone (keeps the async chains safe)
  function dsay(text, cps, hold) { return hasDialogue() ? Dialogue.say([seg(text, cps, hold)]) : Promise.resolve(); }

  function firstCommand(opts) {
    // Automatic onboarding is one-shot. The Field Manual may deliberately replay the same real tour.
    if (state.firstCommandDone && !(opts && opts.replay)) return;
    if (!hasChat()) return;
    agentName = (opts && opts.name) || agentName;
    replayMode = !!(opts && opts.replay);
    active = true; finished = false; sawStart = sawPermission = sawEnd = sawDeny = false; cleanRunId = null;   // C1: un-latch finishUp for this fresh run (it's symmetric with the saw-flags; without it a prior agent's completed lesson left finishUp a no-op)
    demoActive = false; demoRunId = null; demoAgentId = null; demoPrompts.clear();
    resumeFirstTask = false;
    kitMode = false; kitComplete = false; kitWasOpen = false; kitNeeded = null;
    wireBus();
    // The handoff from the awakening: the DIALOGUE panel is already open (onboarding's closeOut left it up).
    // Offer the tour EXPLICITLY — a clear "SHOW ME AROUND" vs "dive in myself" choice, not a buried chip. This
    // kills the old rhetorical "where do we begin?" self-answer the Commander found confusing.
    if (!hasDialogue()) { finishOrientation(); return; }
    if (replayMode) { beatShowAround(); return; }
    if (typeof PitchStore !== 'undefined' && PitchStore.offerHandoff) { presentHandoff(true); return; }
    Dialogue.open({ name: agentName, tour: true });
    if (Dialogue.setStage) Dialogue.setStage('FIRST TASK', 'Your station is ready');
    Dialogue.node({
      lines: [seg('let’s take one real burden off your list. give me notes, messages, or an approved folder and i’ll make a useful draft you can review. you can also take the optional station tour.', 44, 0)],
      options: [
        ...(typeof FirstValue !== 'undefined' ? [{ label: '▸ MAKE SOMETHING USEFUL (recommended)', value: 'value' }] : []),
        { label: 'SHOW ME AROUND', value: 'tour' },
        { label: 'CONNECT MY PLATFORMS', value: 'platforms' },
        { label: 'I’ll dive in myself', value: 'skip', skip: true }
      ]
    }).then(res => {
      if (!active) return;
      if (res.preempted) return tourSteppedAside();   // the Commander put another conversation on screen (Dialogue.preempt)
      if (res.value === 'platforms') {
        finishOrientation(true);
        showPlatformConnections();
        return;
      }
      if (res.value === 'value') {
        // A concrete first task owns the handoff: do not overlay the connector pitch or a second coach.
        finishOrientation(true);
        if (FirstValue.open() === false && hasChat()) Chat.localLine('open WORK › TASK LIBRARY to choose a useful first task. the optional tool tour is still in the field manual.');
        return;
      }
      if (res.skip) return finishOrientation();
      beatShowAround();
    });
  }

  async function presentHandoff(tour) {
    const result = await PitchStore.offerHandoff({ tour });
    if (!result) { if (active) finishUp(true, true); return; }
    if (result.action === 'tour') { resumeFirstTask = true; beatShowAround(); return; }
    // the hand-off stepped aside (gh#158): the Commander picked a conversation or sent a turn. Its panel is already gone and the
    // first task stays pending (offered again at the next boot); nothing is said over the conversation they chose.
    if (result.action === 'aside') { if (active) finishUp(true, true); return; }
    if (active) finishUp(true, true);
    else { state.firstCommandDone = true; state.briefDismissed = true; save(); if (hasDialogue() && Dialogue.isOpen()) Dialogue.close(); }
    if (result.action === 'start') {
      if (!PitchStore.startHandoff(result.task) && hasChat()) Chat.localLine('your task is saved. check your model connection or finish the current run, then send it from COMMS.');
    } else if (hasChat()) Chat.localLine('the station is yours. type in COMMS whenever you want to begin. the tour and connection guides are in the field manual.');
  }

  /* Orientation describes the real station without manufacturing a task/activity state. */
  function beatShowAround() {
    if (!active) return;
    try { if (typeof World !== 'undefined' && World.camPushIn) World.camPushIn(); } catch (_) {}
    rpArrived();   // The tour must not manufacture a WORKING state or wait for a pretend run.
  }
  function rpArrived() {
    if (!active) return;
    try { if (World.truthPulse) World.truthPulse(); World.say('tools for the task.'); } catch (_) {}
    beatKitInvite();
  }
  function equipmentInScope() {
    try {
      const caps = World.heroCaps(typeof App !== 'undefined' && App.heroId ? App.heroId() : 'agent');
      return Array.isArray(caps) ? caps.map(c => c && (c.objectType || c)) : null;
    } catch (_) { return null; }
  }
  function beatKitInvite() {
    if (!active) return;
    if (!hasDialogue()) return finishOrientation();
    // heroCaps is room-scoped for an assigned agent, not a station-wide inventory.
    const caps = equipmentInScope();
    const purposes = { cabinet: 'FILES — read and write files', dish: 'WEB — search and browse', workbench: 'TERMINAL — run commands and checks', notebook: 'MEMORY — save and retrieve notes', studio: 'MEDIA — create and analyze images' };
    const placed = Object.keys(purposes).filter(c => caps && caps.includes(c));
    const summary = caps === null ? 'i couldn’t read the equipment in my area. check CONNECT › ABILITIES for current access.'
      : placed.length === 5 ? 'all five essentials are already placed in my area.'
      : placed.length ? 'here’s the equipment currently in my area. this station has been customized; you can start with what’s here.'
      : 'there’s no essential equipment in my area. you can still chat with me; CONNECT › ABILITIES shows current access.';
    Dialogue.open({ name: agentName, tour: true });
    if (Dialogue.setStage) Dialogue.setStage('QUICK TOUR · 1 OF 2', 'Your equipment');
    Dialogue.node({
      lines: [seg(summary + '\n' + placed.map(c => purposes[c]).join('\n') + '\n\nEquipment supports these tools. Connected services and your access settings determine what can run.', 64, 0)],
      options: [{ label: 'NEXT · USING YOUR STATION', value: 'next' }, { label: resumeFirstTask ? 'Back to my first task' : 'Finish tour', value: 'done', skip: true }]
    }).then(res => { if (!active) return; if (res.preempted) return tourSteppedAside(); if (res.skip) return finishOrientation(); beatStationUse(); });
  }
  function beatStationUse() {
    if (!active || !hasDialogue()) return;
    const caps = equipmentInScope();
    if (Dialogue.setStage) Dialogue.setStage('QUICK TOUR · 2 OF 2', 'Start with a task');
    Dialogue.node({
      lines: [seg('Ask for work in COMMS. Review the reply and files.\nChoose BUILD to enter BUILD MODE. Pick a prop, click a clear tile. Press Esc to cancel. Click a placed prop to select it, then drag it to move it.\nPresets build a whole station, and the work ones come with a line ready to staff. To chain agents step by step, open WORK › NEW WORKFLOW. Pick an agent for each step, then run once or save.', 64, 0)],
      options: [
        ...(resumeFirstTask ? [{ label: '▸ CONTINUE MY FIRST TASK', value: 'handoff', yield: true }]   // the tour's way out when a first task is waiting (Dialogue.yieldTour)
          : typeof FirstValue !== 'undefined' ? [{ label: '▸ CHOOSE MY FIRST TASK', value: 'value' }] : []),
        ...(caps && caps.includes('cabinet') ? [{ label: 'TRY A SMALL FILE EXAMPLE', value: 'demo' }] : []),
        ...(!resumeFirstTask ? [{ label: 'Finish tour · I’ll type in COMMS', value: 'done', skip: true }] : [])
      ]
    }).then(res => {
      if (!active) return;
      if (res.preempted) return tourSteppedAside();   // the Commander put another conversation on screen (Dialogue.preempt)
      if (res.value === 'demo') return beatCommand();
      finishOrientation(res.value === 'value');
      if (res.value === 'value' && FirstValue.open() === false && hasChat()) Chat.localLine('type your first task in COMMS whenever you’re ready.');
    });
  }
  /* THE TOUR YIELDS TO THE COMMANDER (comms-owner arbiter). Another conversation went on screen while a tour beat stood over
     COMMS: Dialogue.preempt answered the beat's own way out and marked it `preempted`. The tour ends quietly: no first-task
     re-offer and no line over the conversation they chose. A pending first task is offered again at the next boot, and the
     tour stays in SYSTEM › FIELD MANUAL. */
  function tourSteppedAside() {
    resumeFirstTask = false;
    finishUp(true, true);
  }
  function finishOrientation(quiet) {
    // A finished orientation must not spawn a placement checklist, connector pitch and coachmark.
    // Replay preserves existing progress and preferences.
    const returnToTask = resumeFirstTask && typeof PitchStore !== 'undefined' && PitchStore.handoffPending && PitchStore.handoffPending();
    resumeFirstTask = false;
    if (!replayMode) state.briefDismissed = true;
    finishUp(false, true);
    if (returnToTask) { presentHandoff(false); return; }
    if (!quiet && hasChat()) Chat.localLine('you’re ready to start. type a task in COMMS. replay this tour any time in SYSTEM › FIELD MANUAL.');
  }

  /* ---- THE KIT-OUT: a guided, GLOW-DRIVEN placement loop. One self-rescheduling tick (kitTick) is the whole
     goal system: each pass it reads the live UI and lights exactly the single next control along the real path —
     BUILD ▸ ⚇ PROP ▸ the right CATEGORY tab ▸ the exact gear tile — naming each with the
     REAL catalog label. A category switch, a placement, or closing BUILD MODE all advance it cleanly: no stale copy,
     no covered buttons, no freeze. resolveKit() pins the labels/categories to the live catalog so they can't drift. */
  const q = sel => document.querySelector(sel);
  const CATLABEL = { workstation: 'WORKSTATIONS', workflow: 'WORKFLOW', capability: 'CAPABILITY', isolation: 'ISOLATION' };
  function resolveKit() {
    const cat = (typeof PropSprites !== 'undefined' && PropSprites.CATALOG) ? PropSprites.CATALOG : [];
    const grantOf = id => (typeof WorldModel !== 'undefined' && WorldModel.grantLabelForProp) ? WorldModel.grantLabelForProp(id) : null;
    return KIT_SPEC.map(s => {
      const c = cat.find(x => x.id === s.prop) || cat.find(x => grantOf(x.id) === s.grant) || null;
      return Object.assign({}, s, {
        prop: c ? c.id : s.prop,
        label: c ? c.label : s.label,
        cat: c ? c.cat : 'capability',
        catLabel: c ? (CATLABEL[c.cat] || String(c.cat).toUpperCase()) : 'CAPABILITY'
      });
    });
  }

  function beatKitIntro() {
    if (!active) return;
    if (hasDialogue()) Dialogue.close();              // reveal the bottom bar so the BUILD-dock glow is visible
    kitMode = true; kitComplete = false; kitWasOpen = false; kitHold = false; kitFocusKey = null;
    KIT = resolveKit();
    kitNeeded = new Set(KIT.map(k => k.grant));
    try { if (typeof World !== 'undefined' && World.say) World.say('build me a floor.'); } catch (_) {}
    kitTick();                                        // the loop takes over: glow BUILD ▸ BUILD MODE, then guide inside
  }
  // the goal loop. Catches BUILD MODE open/close from any path; self-clears on finishUp/teardown.
  function kitTick() {
    if (!active || !kitMode) return;
    const open = !!(typeof Build !== 'undefined' && Build.isOpen && Build.isOpen());
    if (open && !kitWasOpen) { kitWasOpen = true; clearSpot(); kitFocusKey = null; }       // just entered BUILD MODE — drop the bottom-bar scrim
    else if (!open && kitWasOpen) { kitWasOpen = false; return kitClosedDuringPlace(); }   // just left BUILD MODE
    if (open) kitInRefit(); else kitGuideToRefit();
    kitPollTimer = setTimeout(kitTick, 180);
  }
  function nextKit() { return kitNeeded ? KIT.find(k => kitNeeded.has(k.grant)) : null; }

  // BUILD opens the builder directly.
  function kitGuideToRefit() {
    kitFocus(q('#bb-build'), 'choose BUILD to place my gear.', 'to-refit-station', { scrim: true, zone: 'bottom' });
  }

  // INSIDE BUILD MODE: compute the single next sub-step and glow exactly that control, named with the REAL label + tab.
  function kitInRefit() {
    if (kitHold) return;                              // a "✓ placed" flash is breathing — don't fight it
    const k = nextKit();
    if (!k) return beatKitReady();
    const tool = (q('.refit-tool.active') || {}).dataset;
    if (!tool || tool.tool !== 'prop')
      return kitFocus(q('.refit-tool[data-tool="prop"]'), 'tap PROPS (key 6) in the build panel — that opens the gear menu.', 'step-prop');
    const abilities = q('[data-prop-section="abilities"]');
    const offerReq = kitNeeded && kitNeeded.size < KIT.length && typeof Build !== 'undefined' && !!Build.requisition;
    if (abilities) {
      if (!abilities.classList.contains('active')) return kitFocus(abilities, 'open ABILITIES — these props add real tools.', 'step-abilities');
      const core = q('.refit-core-card[data-prop="' + k.prop + '"]');
      if (!core) return kitFocus(q('[data-access-cap="' + WorldModel.capForProp(k.prop) + '"]'), 'choose ' + k.power + ' in the core tool access row.', 'step-core-ability');
      return kitFocus(core, 'choose ' + k.power + ' (' + k.label + '), then click a clear tile in my room to place it.', 'step-tile-' + k.prop + (offerReq ? '-req' : ''),
        offerReq ? { action: { label: 'requisition the rest', onClick: runRequisition } } : undefined);
    }
    // all capability + workstation gear is on the ⚙ SYSTEMS tier; if they wandered into ✦ DECOR, bring them back
    const tierActive = q('.refit-tier.active'), tierFn = q('.refit-tier-functional');
    if (tierFn && tierActive && tierActive !== tierFn)
      return kitFocus(tierFn, 'switch to ⚙ SYSTEMS — the gear that grants powers lives here, not in DECOR.', 'step-tier');
    const catA = (q('.refit-propcat.active') || {}).dataset;
    const categoryMenu = q('.refit-category-menu');
    if ((!catA || catA.cat !== k.cat) && categoryMenu && !categoryMenu.open)
      return kitFocus(q('#refit-category-trigger'), 'open CATEGORY, then choose ' + k.catLabel + ' — that’s where ' + k.label + ' lives.', 'step-category-picker');
    if (!catA || catA.cat !== k.cat)
      return kitFocus(q('.refit-propcat[data-cat="' + k.cat + '"]'), 'choose ' + k.catLabel + ' — that’s where ' + k.label + ' lives.', 'step-cat-' + k.cat);
    // right tool, right tier, right tab — light the exact tile, named with its REAL catalog label.
    // COMPRESSION: the first placement teaches the loop; reps 2–4 teach nothing new. Once one needed cap is
    // down, every remaining tile step carries a one-tap "requisition the rest" — the agent places its own
    // remaining gear through the REAL path (Build.requisition), each landing scored by the normal hook.
    return kitFocus(q('.refit-proptile[data-prop="' + k.prop + '"]'),
      'pick ' + k.label + ' (' + k.power + '), then click a spot in my room to drop it in.' + (offerReq ? ' — or say the word and i’ll requisition the rest myself.' : ''),
      'step-tile-' + k.prop + (offerReq ? '-req' : ''),
      offerReq ? { action: { label: 'requisition the rest', onClick: runRequisition } } : undefined);
  }
  // "requisition the rest" — the agent places its own remaining gear through the REAL placement path
  // (Build.requisition → station.addProp at a validated tile). Each landing fires the normal placement hook
  // (build.js → onPropPlaced → kitOnPropPlaced), so the loop scores/flashes/completes exactly as if the
  // Commander dropped it by hand. Staggered so each ✓ + chime reads; a floor with no clear tile for a piece
  // degrades honestly back to hand placement (the tick re-lights that tile).
  function runRequisition() {
    if (!active || !kitMode || !kitNeeded) return;
    const left = KIT.filter(k => kitNeeded.has(k.grant));
    if (!left.length) return;
    clearCoach(); kitFocusKey = null;
    let di = 0;
    for (const k of left) {
      setTimeout(() => {
        if (!active || !kitMode || !kitNeeded || !kitNeeded.has(k.grant)) return;   // hand-placed meanwhile / tour over
        const res = (typeof Build !== 'undefined' && Build.requisition) ? Build.requisition(k.prop) : null;
        if (!res || !res.ok) kitFlash('no clear floor for ' + k.label + ' — drop it by hand wherever you like.');
      }, 260 + (di++) * 820);
    }
  }
  // a placement landed (build.js → onPropPlaced → here). grant is the power-word, or null for inert decor.
  // Forgiving + order-free: any needed cap checks off; a spare or decor just flashes a nudge. The tick re-lights
  // the next step automatically once the flash clears — so this only scores the placement, it never has to re-aim.
  function kitOnPropPlaced(grant) {
    if (!active || !kitMode) return;
    tickBrief('build');
    if (!grant) { kitFlash('decoration placed. to try an ability in this tour, choose equipment with an ability badge.'); return; }
    if (!kitNeeded.has(grant)) {
      kitFlash('another ' + grant + ' prop placed. matching badges are alternatives, so extra copies add no new tools.');
      if (!nextKit()) kitReadyTimer = setTimeout(() => { kitReadyTimer = null; if (active && kitMode) beatKitReady(); }, 1700);
      return;
    }
    kitNeeded.delete(grant);
    const k = KIT.find(x => x.grant === grant);
    kitFlash('✓ ' + (k ? k.power : grant) + ' — ' + (k ? k.got : ''));
    if (!nextKit()) kitReadyTimer = setTimeout(() => { kitReadyTimer = null; if (active && kitMode) beatKitReady(); }, 1700);   // else: the tick lights the next step after the flash
  }
  function beatKitReady() {
    if (!active || !kitMode || kitComplete) return;   // latch: the tick + the post-flash timer both reach here — run once
    kitComplete = true;
    kitFocus(q('#refit-done'), 'that’s the whole kit — files, web, a terminal, memory. hit ✓ DONE up top to step back out.', 'step-done');
    // kitTick sees BUILD MODE close → kitClosedDuringPlace → (all placed) → beatFullyEquipped
  }
  // BUILD MODE closed during the kit-out. The tutorial's COMPLETION CONDITION is "every capability prop placed" —
  // when that's met we celebrate + offer an optional real-job demo, then END. If they closed early we never
  // dead-end (Theme 3): name what's wired vs still dark and offer to keep going or stop here. The Commander's
  // floor, always.
  function kitClosedDuringPlace() {
    if (!active) return;
    clearCoach(); clearSpot();
    clearKitTimers();
    kitHold = false; kitFocusKey = null;
    const allPlaced = kitComplete || (kitNeeded && kitNeeded.size === 0);
    if (allPlaced) { kitMode = false; return beatFullyEquipped(); }
    // closed before the kit is complete — honest accounting, then a path forward (never a trap)
    kitMode = false;
    const placed = KIT.filter(k => kitNeeded && !kitNeeded.has(k.grant)).map(k => k.grant);
    const left = KIT.filter(k => kitNeeded && kitNeeded.has(k.grant)).map(k => k.grant);
    const have = placed.length ? 'you’ve placed equipment for ' + listWords(placed) + '. ' : 'no equipment placed in this tour yet. you can still talk to me in COMMS. ';
    const dark = left.length ? 'remaining tour examples: ' + listWords(left) + '.' : '';
    if (!hasDialogue()) return placed.length ? beatEquippedPartial() : finishUp(true);
    Dialogue.open({ name: agentName, owner: 'tour' });
    Dialogue.node({
      lines: [seg(have + dark + ' continue the optional tour?', 44, 0)],
      options: [
        { label: '▸ CONTINUE THE TOUR', value: 'go' },
        { label: placed.length ? 'That’s enough for now' : 'Skip for now', value: 'skip', skip: true }
      ]
    }).then(res => {
      if (!active) return;
      if (res.preempted) return tourSteppedAside();   // the Commander put another conversation on screen (Dialogue.preempt)
      if (res.skip) return placed.length ? beatEquippedPartial() : finishUp(true);
      if (hasDialogue()) Dialogue.close();
      kitMode = true; kitWasOpen = false; kitHold = false; kitFocusKey = null;   // re-arm; the tick re-lights the path back in
      kitTick();
    });
  }

  /* THE BAIL — the kit-out is opt-IN, so it must be opt-OUT-able at any moment (sandbox law: never a mode the
     Commander can't leave). Before this, the only exits were "place all four" or "open BUILD MODE then close it":
     a Commander who accepted the tour and changed their mind at the very first step — the BUILD-dock glow,
     OUTSIDE BUILD MODE — had no dismiss button and no Esc, just a permanent half-dimmed station.
     Inside BUILD MODE we simply close it and let the tick take the normal exit (BUILD MODE owns Esc there); outside, we
     run the same accounting directly. Either way the Commander lands on kitClosedDuringPlace's honest
     "here's what's wired, here's what's still dark — keep going or stop here" choice, never a dead end. */
  function kitBail() {
    if (!active || !kitMode) return;
    sfx('click');
    if (typeof Build !== 'undefined' && Build.isOpen && Build.isOpen() && Build.close) { Build.close(); return; }   // kitTick sees the close → kitClosedDuringPlace
    kitWasOpen = false;
    kitClosedDuringPlace();
  }

  // FULLY EQUIPPED — the completion beat. Every capability prop is placed; the agent is whole. Offer the
  // optional "watch me actually use it" demo, then hand the Commander the free station. This is where the
  // tutorial ENDS (the user's bar: end the tour when full capability is placed).
  function beatFullyEquipped() {
    if (!active) return;
    sfx('level');
    if (!hasDialogue()) return beatCommand();
    Dialogue.open({ name: agentName, owner: 'tour' });
    Dialogue.node({
      lines: [seg('you’ve tried equipment for files, web, terminal and memory. that’s the placement loop. ABILITIES shows which tools i can use with my current settings. choose what your real tasks need.', 44, 460)],
      options: [
        { label: '▸ Watch me use it on a real job', value: 'demo' },
        { label: 'I’ve got it from here', value: 'done', skip: true }
      ]
    }).then(res => { if (!active) return; if (res.preempted) return tourSteppedAside(); if (res.value === 'demo') return beatCommand(); finishUp(false); });
  }
  // they stopped with SOME gear placed — a real, partial agent. Acknowledge honestly and bow out (no nag).
  function beatEquippedPartial() {
    if (!active) return;
    dsay('you can add equipment in BUILD MODE whenever a task needs it. for now, tell me what you want done in COMMS.', 44, 320).then(() => finishUp(false));
  }

  // Explicitly chosen file example. COMMS owns actual tool output and access prompts.
  function beatCommand() {
    if (!active) return;
    if (hasDialogue()) Dialogue.close();                 // reveal COMMS so the real loop is watchable
    demoPreflight().then(ready => {
      if (!active) return;
      if (!ready.ok) return beatSidecarDown(ready.why);  // can't actually run → own it in words, no scary error, no 8s freeze
      if (Chat.isBusy && Chat.isBusy()) {
        Chat.localLine('COMMS already has work in progress. finish or stop that task before trying the file example.');
        return finishOrientation(true);
      }
      spotlight('#chat-panel');
      say([
        seg('this example asks me to create starnet-welcome.txt and read it back. an existing file will be left unchanged.', 52, 280),
        seg('  you may see an approval prompt depending on your access settings. review the tool activity and result in COMMS.', 52, 0)
      ], () => {
        clearSpot();
        if (!active) return;
        demoAgentId = (typeof App !== 'undefined' && App.currentAgent && App.currentAgent() || {}).id || (typeof App !== 'undefined' && App.heroId ? App.heroId() : 'agent');
        demoActive = true;
        armStall();
        Promise.resolve().then(() => Chat.send(TASK)).catch(() => {
          if (active && demoActive && !sawStart) {
            Chat.localLine('the example could not start. check the message in COMMS before retrying.');
            finishOrientation(true);
          }
        });
      });
    });
  }
  // the demo is a REAL run — only attempt it when it can actually land: a configured brain AND a reachable sidecar.
  // Without both, Chat.send throws a raw "no key" / "cannot reach the STARNET sidecar" line and the run never walks
  // (the user's "the end test fails" report). Preflight, and if it can't run, narrate the truth and teach on.
  function demoPreflight() {
    const model = (typeof Harness !== 'undefined' && Harness.getModel) ? Harness.getModel() : '';
    const prov = (typeof Harness !== 'undefined' && Harness.getProv) ? Harness.getProv() : 'openrouter';
    const cfg = (typeof Harness !== 'undefined' && Harness.configured) ? Harness.configured() : false;
    if (!model || (prov !== 'codex' && !cfg)) return Promise.resolve({ ok: false, why: 'brain' });
    if (typeof fetch === 'undefined') return Promise.resolve({ ok: false, why: 'sidecar' });
    let ctrl = null, to = null;
    try { ctrl = new AbortController(); to = setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, 2500); } catch (_) {}
    // require the literal 'ok' body, not just a 200 — a static host with a catch-all 200 (serving index.html for
    // /api/health) would otherwise pass preflight and then throw the raw "cannot reach the sidecar" on /api/run.
    return fetch('/api/health', ctrl ? { signal: ctrl.signal } : undefined)
      .then(r => (r && r.ok) ? r.text().catch(() => '') : '')
      .then(t => { if (to) clearTimeout(to); return { ok: String(t).trim() === 'ok', why: 'sidecar' }; })
      .catch(() => { if (to) clearTimeout(to); return { ok: false, why: 'sidecar' }; });
  }
  function beatSidecarDown(why) {
    if (!active) return;
    const line = (why === 'brain')
      ? 'the file example hasn’t started. choose a model in COMMS and check its connection in SYSTEM › SETTINGS, then try again. adding more equipment won’t fix a model connection.'
      : 'the file example hasn’t started because the local service isn’t responding. reconnect or restart StarNet, then try again. your station does not need rebuilding.';
    say([seg(line, 52, 0)], () => finishOrientation(true));
  }
  /* ---- the kit-out spotlight: a coach bubble PINNED to a safe zone (.tut-coach.kit — so it can never cover the
     control it points at, the old "guidance covers the buttons" bug) + a pulsing ring on the exact target + an
     optional scrim. Only rebuilds when the sub-step KEY changes; between rebuilds the ring just tracks the live
     element (no per-tick flicker). The live target is re-queried each tick, so a palette re-render can't strand it. */
  function kitFocus(target, text, key, opts) {
    opts = opts || {};
    if (key === kitFocusKey && coach && coach.bubble && coach.kit) { coach.anchor = target || null; return; }   // same step — just retarget the live ring
    kitFocusKey = key;
    clearCoach();
    if (opts.scrim && target) spotlight(target); else clearSpot();
    const bubble = document.createElement('div');
    bubble.className = 'tut-coach kit ' + (opts.zone === 'bottom' ? 'kit-bottom' : 'kit-top') + (reduceMotion() ? ' no-anim' : '');
    bubble.setAttribute('role', 'status'); bubble.setAttribute('aria-live', 'polite');
    const who = document.createElement('div'); who.className = 'tut-coach-who'; who.textContent = agentLabel();
    const body = document.createElement('div'); body.className = 'tut-coach-body'; body.textContent = text;
    bubble.appendChild(who); bubble.appendChild(body);
    // an optional one-tap ACTION in the bubble (the coach is the only UI visible over BUILD MODE) — used by the
    // kit-out's "requisition the rest" offer. Reuses the .tut-coach-ok button styling.
    if (opts.action && opts.action.label) {
      const act = document.createElement('button'); act.className = 'tut-coach-ok'; act.type = 'button'; act.textContent = opts.action.label;
      act.onclick = () => { sfx('click'); try { if (opts.action.onClick) opts.action.onClick(); } catch (_) {} };
      bubble.appendChild(act);
    }
    // THE VISIBLE WAY OUT (see kitBail). Every kit-out step carries it, because the coach is the only UI the
    // Commander can reach over the scrim — without it, accepting the tour was a one-way door.
    const bail = document.createElement('button'); bail.className = 'tut-coach-bail'; bail.type = 'button'; bail.textContent = '✕ not now';
    bail.onclick = kitBail;
    bubble.appendChild(bail);
    document.body.appendChild(bubble);
    let ring = null;
    if (target) { ring = document.createElement('div'); ring.className = 'tut-ring' + (reduceMotion() ? ' no-anim' : ''); document.body.appendChild(ring); }
    // Esc bails too — but only when nothing else claims the key, matching briefKey's guard below. Inside
    // BUILD MODE, build.js's own Esc closes the builder and kitTick reads that close as the very same exit
    // (double-handling would fire kitClosedDuringPlace twice and stack two dialogue nodes); over an open
    // station panel, Esc belongs to the panel — the bottom bar stays live under the scrim, so a Commander
    // really can open one mid-kit-out, and one keypress must not both close it and end the tour.
    const onKey = e => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('.refit-overlay') || document.querySelector('#terms .term')) return;
      kitBail();
    };
    window.addEventListener('keydown', onKey);
    coach = { bubble, ring, anchor: target, raf: 0, onKey, kit: true };
    placeCoach();
    sfx('open');
  }
  // a transient "✓ placed / spare / decor" acknowledgement — pinned top, no ring. Holds the loop for a beat so the
  // win reads before the tick re-lights the next target.
  function kitFlash(text) {
    kitHold = true; kitFocusKey = 'flash';
    clearCoach(); clearSpot();
    const bubble = document.createElement('div');
    bubble.className = 'tut-coach kit kit-top' + (reduceMotion() ? ' no-anim' : '');
    bubble.setAttribute('role', 'status'); bubble.setAttribute('aria-live', 'polite');
    const who = document.createElement('div'); who.className = 'tut-coach-who'; who.textContent = agentLabel();
    const body = document.createElement('div'); body.className = 'tut-coach-body'; body.textContent = text;
    bubble.appendChild(who); bubble.appendChild(body);
    document.body.appendChild(bubble);
    coach = { bubble, ring: null, anchor: null, raf: 0, onKey: null, kit: true };
    sfx('truth');
    if (kitFlashTimer) clearTimeout(kitFlashTimer);
    kitFlashTimer = setTimeout(() => { kitHold = false; kitFocusKey = null; }, 1600);
  }

  /* ---- bus-timed beats: the real run drives the rest of the lesson ----
     util.js's bus has no off(); every handler is guarded by `active` so post-tutorial runs are ignored. */
  function wireBus() {
    if (wired || typeof U === 'undefined' || !U.bus) return;
    wired = true;
    U.bus.on('agent.run.start', p => {
      if (active && demoActive && !sawStart && p && p.agentId === demoAgentId && p.runId) {
        demoRunId = p.runId; sawStart = true; clearStall(); onRunStart();
      }
    });
    U.bus.on('permission.prompt', p => {
      if (active && demoActive && sawStart && !sawEnd && p && p.agentId === demoAgentId) {
        demoPrompts.add(p.promptId);
        if (!sawPermission) { sawPermission = true; onPermission(); }
      }
    });
    U.bus.on('permission.response', p => {
      if (p && ['once', 'always', 'full'].includes(p.decision)) tickBrief('approve');
      // a STOPPED run's ask settles as deny + stopped:true — the run ended, the Commander never said no
      if (active && demoActive && p && demoPrompts.has(p.promptId) && p.decision === 'deny' && !p.stopped) sawDeny = true;
    });
    // FIRST-STEPS "give a command" tracks any CLEAN run (tutorial or not) — outside the active guard so it keeps
    // working for the whole session; gated on reason==='done' so an errored run no longer falsely ticks it.
    // The NARRATION (onRunEnd) is separate, active-guarded, and branches on the real outcome.
    U.bus.on('agent.run.end', p => {
      if (p && (typeof RunOutcome !== 'undefined' ? RunOutcome.ofEnd(p, null).ok : p.reason === 'done')) tickBrief('command');   // (typed-outcomes) a SUCCEEDED run: a provider-cut 'done' is not clean
      if (active && demoActive && demoRunId && p && p.runId === demoRunId && !sawEnd) { sawEnd = true; demoActive = false; clearStall(); onRunEnd(p); }
    });
  }
  function clearStall() { if (stallTimer) { clearTimeout(stallTimer); stallTimer = null; } }
  // armed right after Chat.send(TASK): if neither run.start nor run.end has fired, the run never reached the
  // sidecar (it isn't running, or the key's bad) — so the agent NEVER walked. Own that honestly and finish the
  // lesson in words instead of leaving the Commander staring at a frozen "i'm heading to my station".
  function armStall() {
    clearStall();
    stallTimer = setTimeout(() => {
      stallTimer = null;
      if (!active || sawStart || sawEnd) return;
      sawEnd = true;   // latch so a very-late bus event can't double-narrate
      say([seg('i haven’t received a start confirmation for the example. check COMMS for its status before retrying.', 52, 0)], () => finishOrientation(true));
    }, 8000);
  }

  // the agent is now walking to the desk (chat.js set World.setActivity('task') the instant the chip fired)
  function onRunStart() {
    if (!active) return;
    say([seg('the task has started. follow its tool activity and result in COMMS.', 52, 0)]);
  }
  // the real consent prompt has just appeared in COMMS (harness emits on the bus around when chat.js draws the row).
  // Copy avoids spatial words ("below") so it stays correct under trunk's pinned-reply COMMS ordering after a sync.
  function onPermission() {
    if (!active) return;
    say([
      seg('this action needs your decision. read what it will do, then approve it or deny it. you can finish the tour either way.', 52, 0)
    ]);
  }
  // wrap-up: tell the TRUTH about what actually happened. agent.run.end fires for done/stop/limit/error, and a
  // Deny ends the run without writing anything — so we never assert "ran it and showed you the result" unless it
  // genuinely did. Each path still lands on beatGauge so the lesson completes; only a clean run earns the win.
  function onRunEnd(p) {
    if (!active) return;
    const reason = p && p.reason;
    let line;
    if (sawDeny) {
      line = 'your denied action was blocked. review COMMS for any steps completed before that decision.';
    } else if (p && (typeof RunOutcome !== 'undefined' ? RunOutcome.ofEnd(p, null).ok : p.reason === 'done')) {   // (typed-outcomes) a SUCCEEDED run, never a provider-cut 'done'
      cleanRunId = (p && p.runId) || null;   // a clean, un-denied demo run — the ONLY ticket to the handoff pitch
      line = 'the run finished. check the file contents and tool results in COMMS to confirm the example did what you asked.';
    } else {
      // the run reached the desk but didn't finish clean (error / stopped / limit) — never claim a result we don't have.
      line = 'the example ended before a completed result was confirmed. COMMS shows why it stopped and any steps that ran.';
    }
    setTimeout(() => { if (active) say([seg(line, 52, 0)], () => finishOrientation()); }, 500);
  }
  // every post-run beat early-outs on !active, so a "skip intro" mid-run halts the chain cleanly
  function beatGauge() {
    if (!active) return;
    say([seg('that little bank by my desk is my memory filling up — green fine, red means i’m losing the early stuff.', 42, 0)], beatCrew);
  }
  function beatCrew() {
    if (!active) return;
    spotlight('#left');
    say([
      seg('one honest thing, because i won’t lie to you: right now it’s just me.', 42, 360),
      seg('  the others in that crew list are echoes — minds you haven’t recruited yet. recruit one and it takes a station of its own — and i start handing it the pieces. that’s the real job: i grow the crew, then i point it.', 42, 0)
    ], () => { clearSpot(); beatWork(); });
  }
  // UX audit finding 6 (2026-07-15): the tour taught capabilities/consent/crew/quests but never the WORK
  // vocabulary — recipes, tasks, routines, channels just sat in the dock unexplained. ONE beat, both paths
  // (it runs before the pitch/classic fork so a delivered pitch can't skip it).
  function beatWork() {
    if (!active) return;
    say([
      seg('open WORK in a room to see what you’ve saved. choose NEW WORKFLOW, pick an agent and describe the first step. add another step if you need one.', 42, 360),
      seg('  RUN ONCE tries it. SAVE keeps the steps. choose REPEAT to set a schedule, and RESULTS to read what came back. CONNECT gives me tools and chat channels.', 42, 0)
    ], beatHandoff);
  }
  function beatHandoff() {
    if (!active) return;
    say([seg('that’s the shape of it: ask, i work, i prove it, you stay in control.', 44, 420)], () => {
      if (!active) return;
      // THE GRADUATION HANDOFF. The demo was a real completed task, so if the station also knows enough about
      // its Commander, the agent ends the tour by POINTING — the First Pitch fires right here instead of the
      // dead-end "go on, i'm yours to point" (a beginner has no idea where to point; that's the whole reason
      // the pitch exists). The auto pitch path correctly stood down while the tour's panel was up
      // (dialogue-open guard); this is the tour handing it the stage deliberately at its close. Falls back to
      // the classic close whenever the pitch can't land (skipped/denied/failed demo, cold dossier, no brain,
      // model hiccup) — the tour never stalls on it, and the un-fired pitch stays armed for a later real task.
      if (!replayMode && typeof PitchStore !== 'undefined' && PitchStore.offerHandoff) { finishUp(false); return; }
      const classicClose = () => {
        if (!active) return;
        // (the WORK-dock orientation lives in beatWork() just before this — don't repeat it here.)
        say([seg('you’ve already kitted me out and seen me work. find your next moves in CREW › QUESTS — recruit a specialist, lay a belt, bind a portal. go on. i’m yours to point.', 44, 0)],
          () => Chat.choices([{ label: '▸ START COMMANDING', value: 'done' }], () => finishUp(false)));
      };
      const offered = (cleanRunId && typeof PitchStore !== 'undefined' && PitchStore.offerAtHandoff)
        ? PitchStore.offerAtHandoff(cleanRunId) : Promise.resolve(false);
      Promise.resolve(offered).then(delivered => {
        if (!active) return;
        if (delivered) return finishUp(false);   // the pitch (and any "let's build it" run) IS the handoff
        classicClose();
      }, classicClose);
    });
  }

  // clear every kit-out timer in one place so finishUp/teardown/close can't leak one (the teardown contract).
  function clearKitTimers() {
    if (kitPollTimer) { clearTimeout(kitPollTimer); kitPollTimer = null; }
    if (kitFlashTimer) { clearTimeout(kitFlashTimer); kitFlashTimer = null; }
    if (kitReadyTimer) { clearTimeout(kitReadyTimer); kitReadyTimer = null; }
  }

  function finishUp(skipped, valueHandoff) {
    if (finished) return; finished = true;        // idempotent: a late START-COMMANDING click after a skip can't re-run this
    active = false; demoActive = false; kitMode = false; clearStall(); clearSpot(); clearCoach();
    clearKitTimers();   // drop the kit-out poll + flash + ready timers if they bailed mid-placement
    if (typeof Dialogue !== 'undefined' && Dialogue.isOpen && Dialogue.isOpen()) Dialogue.close();   // reveal COMMS — the tour is over
    // The current tour never changes activity: actual runs retain ownership of the floor state.
    state.firstCommandDone = true;
    if (skipped && !replayMode) state.briefDismissed = true;     // replay never rewrites the saved first-steps preference
    save();
    if (valueHandoff) { replayMode = false; return tourEnded(); }
    if (replayMode) {
      replayMode = false;
      if (hasChat()) Chat.localLine(skipped ? 'quick tour closed — your progress is unchanged.' : 'quick tour complete — your progress is unchanged.');
      return tourEnded();
    }
    // Return to the same first task after the optional tour. Setup help stays in the manual.
    if (typeof PitchStore !== 'undefined' && PitchStore.offerHandoff) presentHandoff(false);
    else if (hasChat()) Chat.localLine('ready when you are. type your first task in COMMS.');
    tourEnded();
  }
  // (org P31 wire) the tour is over (isCoaching() now reads false): the first-hour dock coach (navdock.js) was holding for
  // this — a tour that ended with the Dialogue already closed (the file example) fires no 'starnet:dialogue-closed'.
  function tourEnded() {
    if (typeof document !== 'undefined' && document.dispatchEvent && typeof CustomEvent === 'function') document.dispatchEvent(new CustomEvent('starnet:tutorial-ended'));
  }

  function goalTexts() {
    try {
      if (typeof DossierStore === 'undefined' || !DossierStore.beliefs) return [];
      return (DossierStore.beliefs('goals') || []).map(b => (b && b.text) || '').filter(Boolean);
    } catch (_) { return []; }
  }
  function beatConnect(next) {
    const done = () => { try { next(); } catch (_) {} };
    if (!hasChat() || state.connectOffered) return done();
    state.connectOffered = true; save();                  // one-shot, like every other tour beat
    const ids = connectOffers(goalTexts());
    const items = ids.map(id => ({ label: '⧉ ' + (CONNECT_LABEL[id] || id), value: id }))
      .concat([{ label: 'Show me how to connect platforms', value: 'guide' }, { label: 'not now', value: 'skip', skip: true, quiet: true }]);
    say([seg('choose a service below or open the connection guide. find services in CONNECT › ABILITIES › SERVICES and chat platforms in CONNECT › CHANNELS.', 44, 0)], () => {
      const row = Chat.choices(items, item => {
        if (!item || item.skip) return done();
        if (item.value === 'guide') { showPlatformConnections(); return; }
        // the CLICK proves nothing — the FIRST STEPS connector step ticks only from the read-back (watchConnectors).
        try { if (typeof StationUI !== 'undefined' && StationUI.connectorJump) StationUI.connectorJump(item.value); } catch (_) {}
        watchConnectors();
        done();
      });
      if (row) {
        row.classList.add('comms-connect-beat');
        row.querySelectorAll('.choice').forEach((b, i) => { if (items[i] && !items[i].skip) b.dataset.connector = items[i].value; });
      }
    });
  }
  // READ-BACK: the `platform` step is marked done only when /api/connectors lists a connector the host
  // proved `up` — never from a click or a sign-in popup opening. Bounded poll (a sign-in takes a minute, not
  // an hour), re-armed on every game entry so a connection made later still lands.
  let connPollTimer = null, connPollLeft = 0;
  function watchConnectors(polls) {
    if (briefDone('platform') || typeof Harness === 'undefined' || !Harness.api || !Harness.api.get) return;
    connPollLeft = Number.isFinite(polls) ? polls : 60;   // ~5 min at 5s after a pick; ONE read on game entry
    if (connPollTimer) return;
    const tick = () => {
      connPollTimer = null;
      if (briefDone('platform') || connPollLeft-- <= 0) return;
      Promise.resolve(Harness.api.get('/api/connectors')).then(j => {
        if (connectorUp(j && j.connectors)) { tickBrief('platform'); return; }
        connPollTimer = setTimeout(tick, 5000);
      }, () => { connPollTimer = setTimeout(tick, 5000); });
    };
    tick();
  }

  function seen(key) { return !!state.seen[key]; }
  function markSeen(key) { state.seen[key] = true; save(); }

  /* ================= P2 — JUST-IN-TIME COACHMARKS =================
     One short, agent-voiced hint the first time the Commander touches a surface. Unlike the First
     Command's focused scrim, these DON'T block — a small panel glued to the surface + a soft ring, so
     you keep building while you read. Fired by DIRECT calls (build.js / app.js / xpstore.js), never a
     bus emit, so the owned shared/events.js contract + the lint-emits gate stay untouched. Each fires
     once ever (persisted on show), is suppressed during the First Command, and respects reduced-motion. */

  function reduceMotion() { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return false; } }
  function agentLabel() {                 // the live agent name from the topbar, so a coach reads in-voice
    const e = document.getElementById('gt-agent');
    const n = e && e.textContent && e.textContent.trim();
    return (n && n !== '—') ? n : (agentName !== 'AGENT' ? agentName : 'your agent');
  }

  let coach = null;   // { bubble, ring, anchor, raf, onKey }
  function clearCoach() {
    if (!coach) return;
    if (coach.raf) cancelAnimationFrame(coach.raf);
    if (coach.onKey) window.removeEventListener('keydown', coach.onKey);
    if (coach.ring) coach.ring.remove();
    if (coach.bubble) coach.bubble.remove();
    coach = null;
  }
  // measure the live brief and hand the geometry to the pure dodgeRect above. No-op when no brief is showing.
  function dodgeBrief(box, vw, vh) {
    if (!briefEl || !document.contains(briefEl)) return box;
    const z = overlayScale(), r0 = briefEl.getBoundingClientRect();
    if (!r0.width || !r0.height) return box;
    return dodgeRect(box, { left: r0.left / z, top: r0.top / z, right: r0.right / z, bottom: r0.bottom / z }, vw, vh);
  }
  // glue the bubble (and ring) to the anchor every frame — survives camera/layout shifts and self-clears
  // the moment the surface is gone (e.g. BUILD MODE closed out from under a BUILD MODE coach).
  function placeCoach() {
    if (!coach) return;
    const a = coach.anchor, b = coach.bubble;
    // anchor rects/viewport are visual px; ring+bubble style px convert by the MEASURED overlay scale
    // (not the raw zoom value — engines disagree on whether fixed children re-scale under body zoom).
    const z = overlayScale();
    // kit-out coaches are CSS-pinned to a safe zone (.tut-coach.kit); only the ring tracks the live target, and a
    // momentarily-missing target (palette re-render) just hides the ring rather than tearing down the bubble.
    if (coach.kit) {
      if (coach.ring) {
        if (a && document.contains(a)) {
          const r = a.getBoundingClientRect(), p = 5;
          coach.ring.style.display = '';
          coach.ring.style.left = (r.left / z - p) + 'px'; coach.ring.style.top = (r.top / z - p) + 'px';
          coach.ring.style.width = (r.width / z + p * 2) + 'px'; coach.ring.style.height = (r.height / z + p * 2) + 'px';
        } else { coach.ring.style.display = 'none'; }
      }
      coach.raf = requestAnimationFrame(placeCoach);
      return;
    }
    if (a && !document.contains(a)) { clearCoach(); return; }
    if (a) {
      const r0 = a.getBoundingClientRect();
      const r = { left: r0.left / z, top: r0.top / z, bottom: r0.bottom / z, width: r0.width / z, height: r0.height / z };
      if (coach.ring) { const p = 5; coach.ring.style.left = (r.left - p) + 'px'; coach.ring.style.top = (r.top - p) + 'px'; coach.ring.style.width = (r.width + p * 2) + 'px'; coach.ring.style.height = (r.height + p * 2) + 'px'; }
      const bw = b.offsetWidth || 300, bh = b.offsetHeight || 90, gap = 12;
      const vw = (window.innerWidth || 1280) / z, vh = (window.innerHeight || 800) / z;   // fallback so a 0×0 report can't fling it off-screen
      const left = Math.max(8, Math.min(r.left, vw - bw - 8));               // clamp-min last: never below 8, even in a narrow window
      let top = r.bottom + gap;
      if (top + bh > vh - 8) top = Math.max(8, r.top - bh - gap);            // flip above if it would clip the bottom
      const box = dodgeBrief({ left, top, w: bw, h: bh }, vw, vh);
      b.style.left = box.left + 'px'; b.style.top = box.top + 'px';
    }
    coach.raf = requestAnimationFrame(placeCoach);
  }
  function showCoach(key, anchorSel, text, opts) {
    opts = opts || {};
    if (active || seen(key)) return;     // never during the First Command; once ever
    // Build Mode owns its contextual instructions. Keep progress hooks, but don't
    // interrupt browsing or placement with a second explanation and a dismiss button.
    if ((['build','prop','belt','connector'].includes(key) || key.startsWith('wf-'))
      && document.querySelector('.refit-overlay')) return;
    // don't paint over an open panel (e.g. the Field Manual) — defer (not marked seen) until it's closed.
    // EXCEPT a one-shot whose trigger never re-fires (level-up): show it over the panel rather than lose it forever.
    // Same rule for BUILD MODE's first-run card (.refit-firstrun): it now waits for the tour to finish, so the very
    // open that finally shows it is also the one that fires the 'build' coachmark — defer rather than stack.
    // (.refit-firstrun, not .refit-guide: the bay/workstation/flow/junction/connector editors share that class,
    // and the WORKFLOW coaches fire from commitPropStamp BEFORE openPropEditor runs — suppressing on the bare
    // class would silently kill the whole belt-teach chain.)
    if (!opts.overTerms && (document.querySelector('#terms .term') || document.querySelector('.refit-firstrun'))) return;
    markSeen(key);                       // mark on SHOW so an ignored hint still never repeats
    clearCoach();
    const anchor = anchorSel ? (typeof anchorSel === 'string' ? document.querySelector(anchorSel) : anchorSel) : null;
    const bubble = document.createElement('div');
    bubble.className = 'tut-coach' + (reduceMotion() ? ' no-anim' : '');
    bubble.setAttribute('role', 'status'); bubble.setAttribute('aria-live', 'polite');   // announce the hint to assistive tech
    const who = document.createElement('div'); who.className = 'tut-coach-who'; who.textContent = agentLabel();
    const body = document.createElement('div'); body.className = 'tut-coach-body'; body.textContent = text;
    const ok = document.createElement('button'); ok.className = 'tut-coach-ok'; ok.textContent = opts.ok || '✓ got it';
    ok.onclick = () => { sfx('click'); clearCoach(); };
    bubble.appendChild(who); bubble.appendChild(body); bubble.appendChild(ok);
    document.body.appendChild(bubble);
    let ring = null;
    if (anchor) { ring = document.createElement('div'); ring.className = 'tut-ring' + (reduceMotion() ? ' no-anim' : ''); document.body.appendChild(ring); }
    const onKey = e => { if (e.key === 'Escape') clearCoach(); };
    window.addEventListener('keydown', onKey);
    coach = { bubble, ring, anchor, raf: 0, onKey };
    placeCoach();
    sfx('open');
  }

  /* ---- the catalog: one direct hook per surface (callers guard with typeof Tutorial) ---- */
  function onBuildOpen() {
    if (kitMode) return;   // during the guided kit-out, kitTick drives BUILD MODE — don't stack the generic coachmark on top
    showCoach('build', '#refit-tools',
      'this is BUILD MODE. PROP adds equipment or decoration. ROOMS organize your station. LINES connect agents into repeatable workflows. choose what your work needs — you can already ask for help in COMMS.');
  }
  function onEquipmentInspect() { if (!kitMode) clearCoach(); }
  /* WORKFLOW COACHES (2026-07-05 belt-teach): each routing prop teaches ITS role in the two-trip story the
     first time it's placed — one line, at the moment of need, in the agent's voice. Each has its own
     seen-key so the whole chain gets taught exactly once, piece by piece, never as a wall of text. */
  const WF_COACH = {
    intake: 'work arrives at the INBOX. drag it onto a WORKSTATION to connect them and watch the job ride in.',
    bay: 'a WORKSTATION handles one step. click it to pick the agent and describe the task. one agent can use several workstations and keep one home desk.',
    outbox: 'the OUTBOX is the loading dock — every job we actually FINISH ships a crate here onto the pallet. drag it onto another line’s INBOX to SEND its work on, or hit ▶ TEST to watch the whole loop once.',
    filter: 'a FILTER sorts UNOWNED work by what it is — code down one lane, research down another. work that already belongs to someone rides straight home past it. click it to set the lanes.',
    splitter: 'a SPLITTER spreads unowned work across its lanes — several agents working the same stream in parallel. it needs at least two out-going lanes.',
    // truthful telemetry (2026-07-26 mechanic removal): a merger is a LANE FUNNEL — it never batches or combines
    merger: 'a MERGER is a lane funnel — several lanes converge into one and every crate rides straight on, K in K out. it tidies the lanes; it never combines the jobs riding them.'
  };
  function onPropPlaced(propType) {
    const grant = (typeof WorldModel !== 'undefined' && WorldModel.grantLabelForProp) ? WorldModel.grantLabelForProp(propType) : null;
    if (kitMode) return kitOnPropPlaced(grant);   // the kit-out owns placement while it runs
    if (WF_COACH[propType]) { tickBrief('build'); showCoach('wf-' + propType, '#refit-palette', WF_COACH[propType]); return; }
    tickBrief('build');
    let msg;
    // HONEST (truthful-telemetry): a fresh solo station is COMPUTE-ONLY, so placing a cap-prop genuinely UNLOCKS
    // that power for the hero (heroCaps picks it up) — it did NOT "already come with it". Frame it as a real unlock.
    if (grant === 'COMPUTE') {                   // compute is the always-on freebie; a desk just gives the body a real seat to work at
      msg = 'that’s a workstation — compute’s already mine (i can always think), so this just gives my body a real desk to walk to and work at. other equipment supports files, web, commands and memory. add what your work needs.';
    } else if (grant) {                          // cabinet/dish/workbench/server: a REAL unlock on the solo station
      msg = 'that placed ' + grant + ' equipment. one matching prop covers that ability in its workspace; you don’t need every variant. select it to see who can use it and whether access is already available.';
    } else {                                     // inert decor
      msg = 'nice. the gear that grants a power wears its name — a workbench gives me a TERMINAL, a dish reaches the WEB, a cabinet opens FILES. the rest is yours to decorate.';
    }
    showCoach('prop', '#refit-palette', msg);
  }
  function onBeltPlaced() {
    tickBrief('belt');
    showCoach('belt', '#refit-test',
      'belts show real work moving between us. want to see it without waiting for a message? hit ▶ TEST — i’ll send dummy crates down the line so you can watch them sort.');
  }
  function onConnectorPlaced() {
    tickBrief('build');
    watchConnectors(1);
    showCoach('connector', '#refit-palette',
      'that’s a connector. connect the service in CONNECT › ABILITIES › SERVICES first; placing it does not sign you in. the connection guide is in SYSTEM › FIELD MANUAL › CONNECT PLATFORMS.');
  }
  function onLevelUp() {
    tickBrief('level');
    showCoach('levelup', '#tb-station',
      'my crew level grew from your feedback. your COMMANDER level here tracks recorded progress toward your goals. open QUEST LOG for your journey, or my dossier → GROWTH for my track record.',
      { overTerms: true });   // a level transition fires exactly once — show it even over an open panel rather than drop it
  }

  /* ================= P3 — STATION BRIEFING (first-steps checklist) =================
     A small, dismissible in-game checklist that ticks off REAL first actions. NOT a gate — a soft map,
     skippable, sandbox-friendly. Auto-completes and bows out; reopenable from the Field Manual. */

  const STEPS = [
    { k: 'command',   label: 'Give your agent a command' },
    { k: 'approve',   label: 'Approve a tool request' },
    { k: 'build',     label: 'Place a piece of gear in BUILD MODE' },
    { k: 'belt',      label: 'Lay a conveyor belt' },
    // Keep old portal-placement progress stored, but never reinterpret it as a verified account connection.
    { k: 'platform',  label: 'Connect a work app (CONNECT › ABILITIES › SERVICES)' },
    { k: 'channel',   label: 'Connect a messaging channel (CONNECT › CHANNELS)' },
    { k: 'level',     label: 'Grow a crew member to Level 2' }
  ];
  const briefDone = k => !!state.brief[k];
  const briefCount = () => STEPS.reduce((n, s) => n + (briefDone(s.k) ? 1 : 0), 0);
  const briefAll = () => briefCount() === STEPS.length;

  let briefEl = null, briefDoneTimer = 0, briefResize = null, briefKey = null;
  // sit just RIGHT of the interactive left rail (crew + workstreams), over the stage gutter — never
  // covering the rail's controls. Recomputed on resize. Falls back to a fixed inset if the rail is absent.
  function placeBrief() {
    if (!briefEl) return;
    // rects/innerWidth are visual px; the brief's style px convert by the MEASURED overlay scale.
    const z = overlayScale();
    const rail = document.getElementById('left');
    const railRight = rail && rail.getBoundingClientRect ? rail.getBoundingClientRect().right / z : 0;
    const comms = document.getElementById('chat-panel');
    const vw = (window.innerWidth || 1280) / z;
    const commsLeft = comms && comms.getBoundingClientRect ? comms.getBoundingClientRect().left / z : vw;
    const bw = briefEl.offsetWidth || 246;
    let left = railRight > 0 ? railRight + 12 : 14;
    left = Math.min(left, commsLeft - bw - 12, vw - bw - 12);   // never overlap COMMS or run off the right edge (narrow windows)
    briefEl.style.left = Math.max(8, left) + 'px';
  }
  function renderBrief() {
    if (!briefEl) return;
    briefEl.querySelector('.tut-brief-count').textContent = briefCount() + '/' + STEPS.length;
    const list = briefEl.querySelector('.tut-brief-list');
    list.innerHTML = '';
    for (const s of STEPS) {
      const li = document.createElement('li');
      li.className = 'tut-brief-item' + (briefDone(s.k) ? ' done' : '');
      const box = document.createElement('span'); box.className = 'tut-brief-box'; box.textContent = briefDone(s.k) ? '✓' : '▫';
      const setup = s.k === 'platform' || s.k === 'channel';
      const lbl = document.createElement(setup ? 'button' : 'span'); lbl.textContent = s.label;
      if (setup) { lbl.type = 'button'; lbl.className = 'tut-brief-link'; lbl.onclick = () => openPlatformSetup(s.k === 'platform' ? 'apps' : 'messaging'); }
      li.appendChild(box); li.appendChild(lbl); list.appendChild(li);
    }
  }
  function dismissBrief() { state.briefDismissed = true; save(); sfx('click'); hideBrief(); }
  function showBrief() {
    if (state.briefDismissed || state.briefComplete) return;
    if (document.querySelector('#terms .term')) return;   // don't cover an open panel — onEnterGame re-offers later
    if (briefEl) { renderBrief(); return; }
    const game = document.getElementById('screen-game');
    if (!game || !game.classList.contains('active')) return;   // game room only
    briefEl = document.createElement('div'); briefEl.className = 'tut-brief' + (reduceMotion() ? ' no-anim' : '');
    briefEl.setAttribute('role', 'status'); briefEl.setAttribute('aria-live', 'polite');
    const head = document.createElement('div'); head.className = 'tut-brief-head';
    const title = document.createElement('span'); title.className = 'tut-brief-title'; title.textContent = '▸ FIRST STEPS';
    // scope the live-region to the count so each tick announces "3/6", not a re-read of all six rows
    const count = document.createElement('span'); count.className = 'tut-brief-count'; count.setAttribute('aria-live', 'polite'); count.setAttribute('aria-atomic', 'true');
    const x = document.createElement('button'); x.className = 'tut-brief-x'; x.title = 'dismiss'; x.textContent = '✕';
    x.onclick = dismissBrief;
    head.appendChild(title); head.appendChild(count); head.appendChild(x);
    const list = document.createElement('ul'); list.className = 'tut-brief-list'; list.setAttribute('aria-live', 'off');   // suppress full-list re-read on each tick (the count carries the delta)
    const foot = document.createElement('div'); foot.className = 'tut-brief-foot'; foot.textContent = 'reopen any time from SYSTEM › FIELD MANUAL';
    briefEl.appendChild(head); briefEl.appendChild(list); briefEl.appendChild(foot);
    document.body.appendChild(briefEl);
    placeBrief();
    briefResize = () => placeBrief(); window.addEventListener('resize', briefResize);
    // Esc dismisses (matching the coachmark) — but not while BUILD MODE or another panel owns Esc
    briefKey = e => { if (e.key === 'Escape' && !document.querySelector('.refit-overlay') && !document.querySelector('#terms .term')) dismissBrief(); };
    window.addEventListener('keydown', briefKey);
    renderBrief();
  }
  function hideBrief() {
    if (briefDoneTimer) { clearTimeout(briefDoneTimer); briefDoneTimer = 0; }
    if (briefResize) { window.removeEventListener('resize', briefResize); briefResize = null; }
    if (briefKey) { window.removeEventListener('keydown', briefKey); briefKey = null; }
    if (briefEl) { briefEl.remove(); briefEl = null; }
  }
  function tickBrief(k) {
    if (!state.brief[k]) {
      state.brief[k] = true; save();
      if (briefEl) {
        renderBrief();
        const item = briefEl.querySelectorAll('.tut-brief-item')[STEPS.findIndex(s => s.k === k)];
        if (item && !reduceMotion()) item.classList.add('flash');
        sfx('truth');
      }
    }
    if (briefAll() && !state.briefComplete) {
      state.briefComplete = true; save();
      if (typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify('first steps complete — you’ve got the controls', 'gold');
      if (briefEl) {
        briefEl.classList.add('complete');
        const t = briefEl.querySelector('.tut-brief-title'); if (t) t.textContent = '✓ FIRST STEPS COMPLETE';
        briefDoneTimer = setTimeout(hideBrief, 4200);
      }
    }
  }

  /* ================= P3 — FIELD MANUAL (the reopenable handbook) =================
     SYSTEM dock → stationui window → this chapter renderer. Equipment labels come from
     WorldModel; examples are instructions to try, never badges claiming completed work. */

  const fmEsc = s => (typeof U !== 'undefined' ? U : require('../js/util.js')).esc(s);
  /* THE NAMES THE LINES CHAPTER USES COME FROM BUILD MODE ITSELF (Build.refitNames — tab, tool, button labels and
     live counts), so a renamed tab or a new machine cannot leave the manual describing a UI that is gone
     (2026-09-23 playtest). The fallback is only for a context where build.js is not loaded (headless tests). */
  function refitNames() {
    try { if (typeof Build !== 'undefined' && Build.refitNames) { const r = Build.refitNames(); if (r && r.machines && r.machines.length) return r; } } catch (e) { /* fall back to the static names below */ }
    return { tab: 'CONVEYORS', lines: 'CONVEYOR LINES', belt: 'BELT', lineKey: '9', beltKey: '7', preview: '▶ TEST', lineCount: null, machinesShelf: 'MACHINES',
      machines: [
        { label: 'SPLITTER', purpose: 'one belt into several: every branch gets a copy when a JOINER follows, otherwise jobs take turns', junction: true },
        { label: 'JOINER', purpose: 'waits for every branch, then sends one merged result on', junction: true },
        { label: 'FILTER', purpose: 'sorts by task type (code, research or everything else) onto its own belt', junction: true },
        { label: 'MERGER', purpose: 'lets several belts share one; nothing waits, nothing is combined', junction: true },
        { label: 'LOOP', purpose: 'sends work back for another pass until the reviewer approves it', junction: true }] };
  }
  function fmEntry(tag, title, body) {
    const t = tag ? '<span class="fm-tag">' + tag + '</span>' : '';
    return '<section class="fm-entry">' + t + '<h3 class="fm-entry-h">' + title + '</h3><div class="fm-entry-b">' + body + '</div></section>';
  }
  function fmAction(target, label) {
    return '<button type="button" class="fm-action" data-fm-open="' + target + '">' + label + ' ↗</button>';
  }
  function fmMission(title, text) {
    return '<aside class="fm-mission"><span class="fm-eyebrow">TRY THIS</span><h3>' + title + '</h3><p>' + text + '</p></aside>';
  }
  let manualStartChapter = 'FIRST MISSION';
  let guidedPlatform = null;
  function showPlatformConnections() {
    if (typeof StationUI === 'undefined') return false;
    hideBrief();
    manualStartChapter = 'CONNECT PLATFORMS';
    StationUI.openTerm('manual', 'platforms');
    return true;
  }
  function openPlatformSetup(kind) {
    if (typeof StationUI === 'undefined' || !['apps', 'messaging'].includes(kind)) return false;
    hideBrief();
    guidedPlatform = kind;
    StationUI.closeTerm('manual');
    StationUI.openTerm(kind === 'apps' ? 'connectors' : 'messaging', kind === 'apps' ? 'catalog' : 'overview');
    if (kind === 'apps') watchConnectors();
    return true;
  }
  // Inline help sits in the setup pane, so it never covers the controls or starts authorization itself.
  function platformGuideHTML(kind) {
    const apps = kind === 'apps';
    return '<details class="platform-guide" data-platform-guide="' + kind + '"' + (guidedPlatform === kind ? ' open' : '') + '>'
      + '<summary>' + (apps ? 'Connect a service step by step' : 'Chat from another platform — step by step') + '</summary>'
      + '<p class="fm-note">Find this again: <b>CONNECT › ' + (apps ? 'ABILITIES › SERVICES' : 'CHANNELS') + '</b>.</p>'
      + '<ol><li>' + (apps ? 'Search for a service by name. Its card shows the setup it needs.' : 'Choose your platform in the list. Its setup guide explains where to get the details it needs.') + '</li>'
      + '<li>' + (apps ? 'Use the card’s action. SIGN IN opens account authorization; API key asks for a key from that service. Follow any setup instructions and review the access requested.' : 'Follow that platform’s setup instructions, then use its CONNECT action. Complete pairing if the platform asks for it.') + '</li>'
      + '<li>' + (apps ? 'Check the status beside the service. A saved key is not a tested connection. If setup fails, read the message there before retrying.' : 'Check the platform’s status, then send your agent a message there. Seeing the reply is your end-to-end check.') + '</li></ol>'
      + (apps ? '<p class="fm-note">Once connected, return to COMMS and ask for a small read, such as listing your newest emails. Check the actual reply. You do not need to place a portal to sign in.</p>' : '')
      + '<button class="bb xs" type="button" data-platform-back>BACK TO CONNECTION GUIDE</button></details>';
  }
  function wirePlatformGuide(body) {
    body.querySelectorAll('[data-platform-guide]').forEach(el => {
      el.ontoggle = () => { if (!el.open && guidedPlatform === el.dataset.platformGuide) guidedPlatform = null; };
    });
    body.querySelectorAll('[data-platform-back]').forEach(button => {
      button.onclick = () => showPlatformConnections();
    });
  }
  const FM_TABS = ['FIRST MISSION', 'CONNECT PLATFORMS', 'CONTROLS', 'CREW', 'GEAR', 'LINES', 'PROGRESS', 'HELP'];
  // STATION SYSTEMS: keep the progress link available as systems come online.
  // ONE note, printed in every chapter that names a staged system (FIRST MISSION, CREW, LINES, HELP — org P10).
  const stagedNote = () => ((typeof Systems !== 'undefined' && Systems.staged && Systems.staged()) ? '<p class="fm-note">Find every station system in <b>CREW › QUESTS › PROGRESS</b>.</p>' : '');
  function fmContent(tab) {
    if (tab === 'CONNECT PLATFORMS') {
      return '<p class="fm-lead">What would you like to connect?</p>'
        + '<div class="fm-map">'
        + fmEntry('SERVICES', 'Give your agent access to a service', 'Use your mail, documents, code and other services from COMMS. Browse the current catalog to see what is available.<br><b>CONNECT › ABILITIES › SERVICES</b><div class="fm-actions"><button type="button" class="fm-action" data-platform-start="apps">OPEN SERVICES ↗</button></div>')
        + fmEntry('CHANNELS', 'Chat from another platform', 'Connect a messaging platform so you can chat with your agent there. Each platform has its own setup guide.<br><b>CONNECT › CHANNELS</b><div class="fm-actions"><button type="button" class="fm-action" data-platform-start="messaging">OPEN CHANNELS ↗</button></div>')
        + '</div><p class="fm-note">For example, using Slack as a work tool and chatting with your agent from Slack are different connections. Choose the path for what you want to do.</p>'
        + '<p class="fm-note">You can connect one now or return whenever you need it: <b>SYSTEM › FIELD MANUAL › CONNECT PLATFORMS</b>. Connecting accounts is optional.</p>'
        + fmAction('comms', 'I’LL CONNECT LATER');
    }
    if (tab === 'FIRST MISSION') {
      return '<p class="fm-lead">You command the station. Your crew does real work on your computer. Start with one useful result.</p>'
        + '<div class="fm-route" aria-label="The work cycle"><span>GIVE A JOB</span><i aria-hidden="true">→</i><span>FOLLOW THE RUN</span><i aria-hidden="true">→</i><span>CHECK THE RESULT</span></div>'
        + fmEntry('01', 'Choose your objective', 'Open <b>COMMS</b>, the chat panel, and pick the agent on the line. Say what you want, give the material to work from, and describe the finished result.')
        + fmMission('Turn rough notes into a plan', '<b>“Turn these notes into a checklist for tomorrow. Put the most important task first. Keep it under ten items: [paste your notes].”</b> Replace the bracketed text with your notes, then send. This first job needs no connector or production line.')
        + fmEntry('02', 'Stay on the channel', 'Watch the reply and tool activity in COMMS. If the agent needs context, answer in the conversation. If an approval appears, read the proposed action and choose whether to allow it. Movement around the station accompanies activity; the run details tell you what actually happened.')
        + fmEntry('03', 'Inspect the payoff', 'Read the checklist and ask for a revision if it misses the mark. For jobs that create files or apps, use <b>WORK › RESULTS › FILES &amp; REVIEWS</b> and <b>OPEN</b> the result. A finished run is your cue to inspect the work.')
        + '<div class="fm-actions">' + fmAction('comms', 'GO TO COMMS') + fmAction('deliverables', 'OPEN FILES &amp; REVIEWS') + '</div>'
        + '<p class="fm-note">Need an idea? <b>WORK › TASK LIBRARY</b> has ready-made jobs. Every chapter is available now; read in any order. The quick tour below is optional.</p>'
        + stagedNote();
    }
    if (tab === 'CONTROLS') {
      const keys = [['0', 'Select / inspect'], ['1', 'Room'], ['2', 'Hallway'], ['3', 'Surface'], ['5', 'Delete'], ['6', 'Props'], ['7', 'Belt'], ['8', 'Copy'], ['9', 'Conveyor lines']];
      // keys outside BUILD MODE (org P30): each one is a real handler. F11 fullscreen.js, Ctrl+Shift+H hudmode.js and
      // Ctrl +/-/0 stationui.js TEXT SIZE work from any screen. Esc and Shift+F10 mean what the focused thing makes them
      // mean (P30 review fix): a window's Esc closes it (stationui.js), but in COMMS Esc stops a live turn (chat.js
      // stopActive('esc')), denies a focused approval card and answers a focused question card "use your judgment";
      // Shift+F10 opens a session/project row's actions (app.js) but a crew row's dossier (stationui.js openAgent).
      // P30 polish: the four global keys are a short 2x2 key list; the three focus keys read whole sentences, so they get
      // a one-column list of their own with an aligned key column. A key is only keys ("in COMMS" is the label's
      // context, never inside the chip); ' / ' in a key splits it into separate chips (Ctrl + = and Ctrl + -).
      const anywhere = [['F11', 'Full screen on / off'], ['Ctrl + Shift + H', 'HUD mode on / off'], ['Ctrl + = / Ctrl + -', 'Text size up / down'], ['Ctrl + 0', 'Text size back to AUTO']];
      const onFocus = [['Esc', 'In a window: close it. In a text field the first Esc only leaves the field, so a draft is never lost.'], ['Esc', 'In COMMS: stops the running turn. On a focused approval card: Deny. On a focused question card: answers “use your judgment”.'], ['Shift + F10', 'On a focused row: a session or project row opens its actions; a crew row opens the agent’s dossier.']];
      const keyRows = rows => rows.map(([key, label]) => '<div><dt>' + key.split(' / ').map(k => '<kbd>' + k + '</kbd>').join(' ') + '</dt><dd>' + label + '</dd></div>').join('');
      return '<p class="fm-lead">Start in COMMS or use the shortcuts below. The gear beside the bell opens System.</p>'
        + fmEntry('CHAT', 'Send a command', '<kbd>Enter</kbd> sends. <kbd>Shift + Enter</kbd> adds a line. Type <kbd>/</kbd> to browse slash commands. Use the agent picker in COMMS to choose who receives your message.')
        + '<div class="fm-map fm-dock">'
        + '<div><b>CREW</b><span>Inspect agents, recruit a teammate, edit your profile in You or open Quests.</span></div>'
        + '<div><b>WORK</b><span>Start a workflow, schedule a job or review results.</span></div>'
        + '<div><b>BUILD</b><span>Choose Build beside Cinema to edit rooms and equipment. When the station is tucked away, Build moves to the bottom bar.</span></div>'
        + '<div><b>CONNECT</b><span>Give agents tools and services in Abilities or set up messaging in Channels.</span></div>'
        + '<div><b>APPS</b><span>Describe your first app here. Then open an app or choose + NEW APP.</span></div>'
        + '<div><b>SYSTEM</b><span>Change settings, check for updates or open the Field Manual.</span></div></div>'
        + '<h3 class="fm-subhead">ANYWHERE</h3><p class="fm-note">The first four keys work from any screen. <kbd>Esc</kbd> and <kbd>Shift + F10</kbd> act on what has focus, so read their rows before you press them in COMMS.</p>'
        + '<dl class="fm-keys">' + keyRows(anywhere) + '</dl><dl class="fm-keys fm-keys-wide">' + keyRows(onFocus) + '</dl>'
        + '<h3 class="fm-subhead">BUILD MODE</h3><p class="fm-note">These keys work while BUILD MODE is open and you are not typing in a field. In the <b>Conveyors</b> tab, <kbd>1</kbd>–<kbd>8</kbd> pick a conveyor piece from its hotbar instead (WORKSTATION, INBOX, OUTBOX, SPLITTER, MERGER, JOINER, FILTER, LOOP); <kbd>0</kbd> and <kbd>9</kbd> work in every tab.</p>'
        + '<dl class="fm-keys">' + keyRows(keys) + '</dl>'
        + fmEntry(null, 'Camera &amp; editing', '<kbd>Space + drag</kbd> pans; the scroll wheel zooms. <kbd>F</kbd> fits the station. <kbd>R</kbd> rotates supported props; <kbd>Shift + R</kbd> rotates back; <kbd>M</kbd> mirrors. <kbd>Ctrl / ⌘ + Z</kbd> undoes; add <kbd>Shift</kbd> to redo. <kbd>Esc</kbd> backs out of the current card, placement, or tool before leaving BUILD MODE.')
        + fmEntry(null, 'Select &amp; move', 'Click a piece to select it, or drag any piece to move it, its belts re-laid; a selection of several moves together, one undo. To belt machines, press <kbd>B</kbd> (BELT) and drag from one to the next: the belt finds its own way, wherever the two stand, and let go on open floor it asks what goes on its end. A machine let go right on top of another one belts the two as well (<kbd>Shift + drag</kbd> only ever moves). Click a room to select it, then drag inside it to move it with everything on it (<kbd>Shift + drag</kbd> over a belt in it works too); drag its gold edge handles to resize it. The arrow keys nudge the selection a tile (<kbd>Shift</kbd>: five).')
        + fmEntry(null, 'Select, copy &amp; paste', 'Drag a box across empty floor to select everything it touches, belts included; <kbd>Shift</kbd> adds. Double-click a conveyor piece to select its whole line. <kbd>Ctrl + C</kbd> copies the selection with its belts, settings, names, instructions and crew, <kbd>Ctrl + X</kbd> cuts it, and <kbd>Ctrl + V</kbd> picks the copy up again: it follows your pointer, green where it fits and red where it does not, <kbd>R</kbd> turns it, and a click places it (a pasted INBOX starts a new line). <kbd>Ctrl + D</kbd> duplicates the selection beside itself; <kbd>Del</kbd> removes it.')
        + fmEntry(null, 'The hand', 'Hold a junction and click a belt to insert it. <kbd>Q</kbd> picks up a copy of the piece under the pointer; hold <kbd>Alt</kbd> to inspect line settings and SEND TO arcs. A whole line’s selection card offers COPY LINE and DELETE LINE. <kbd>R</kbd> flips a dragged belt’s corner or turns the paste ghost.')
        + fmMission('Make room for an idea', 'Open BUILD MODE, open the <b>Rooms</b> tab (or press <kbd>1</kbd> from any tab but Conveyors) and drag out a room. Open the <b>Props</b> tab, choose a prop, then click the floor to place it. Use Undo to reverse an edit.')
        + fmAction('refit', 'ENTER BUILD MODE');
    }
    if (tab === 'CREW') {
      return '<p class="fm-lead">Give each crew member a clear role. Pick the right agent for the job, then keep its conversation together.</p>'
        + fmEntry('ROSTER', 'Recruit &amp; configure', '<b>CREW › RECRUIT</b> adds an agent. In <b>CREW › AGENTS</b>, inspect its identity, model, abilities, and configuration. The model belongs to the agent, so changing it affects that agent across its chats.')
        + fmEntry('COMMS', 'Direct messages &amp; group work', 'Choose an agent in COMMS for a direct conversation. <b>Add agents</b> makes a group. Its lead replies, unless you type <b>@name</b> or change <b>Who replies?</b>. For an earlier chat, click its agent in <b>CREW</b> or use Search.')
        + fmEntry('WORK', 'Know where a job lives', '<b>TASKS</b> holds planned board work. Chats, scheduled runs and while-away runs are listed under their agent in <b>CREW</b> and open in COMMS; not every conversation becomes a board task. Find finished files in <b>WORK › RESULTS › FILES &amp; REVIEWS</b>.')
        + fmEntry('VOICE', 'Talk to your crew', 'Use the microphone in COMMS to speak, or the hands-free control for a live conversation. <b>SYSTEM › SETTINGS › LOOK &amp; SOUND</b> configures voice options, including different voices for individual agents.')
        + '<p class="fm-note">Every crew member you recruit is a real, separate agent with its own identity, workspace, memory, and sessions. Specialists own their desk; other equipment is shared through the station’s overseer.</p>'
        + stagedNote()
        + '<div class="fm-actions">' + fmAction('agents', 'INSPECT CREW') + fmAction('tasks', 'OPEN TASKS') + '</div>';
    }
    if (tab === 'GEAR') {
      const gear = [
        ['desk', 'WORKSTATION', 'A desk, console, or pixel rig gives an agent a work position. A routed agent needs its own workstation; the Workflow panel lists what a line still needs.'],
        ['war_intelcab', 'CABINET', 'File tools: read and write within the agent’s configured reach. Includes safes, vaults, racks, and shelves.'],
        ['comms_dish', 'DISH', 'Web search and page access. Uplinks and beacons provide the same capability.'],
        ['gigs_servercart', 'SERVER', 'Persistent notebook and reusable skill procedures. Relay stacks and cores also provide memory.'],
        ['connector_portal', 'CONNECTOR', 'Tools from a connected service. Connect the service in ABILITIES and check its status; placing the piece alone does not sign you in.'],
        ['workbench', 'WORKBENCH', 'Run terminal commands and verification tools under the agent’s configured permissions and reach.'],
        ['studio', 'MEDIA STUDIO', 'Create and read images, record voice clips and build DaVinci Resolve timelines. What runs depends on your providers.'],
        ['jukebox', 'JUKEBOX', 'Spotify search and playback controls. Requires Spotify to be connected in ABILITIES.']
      ];
      return '<p class="fm-lead">Equipment gives the station abilities. Inspect a prop’s capability label before you place it.</p>'
        + '<div class="fm-gear-grid">' + gear.map(([prop, title, text]) => fmEntry(typeof WorldModel !== 'undefined' ? WorldModel.grantLabelForProp(prop) : null, title, text)).join('') + '</div>'
        + fmEntry('DECOR', 'Make the station yours', 'Plants, rugs, and other decoration shape the atmosphere. They do not grant tools. Workflow machines such as workstations and splitters have their own job: see LINES.')
        + fmEntry('ACCESS', 'Equipment &amp; permission are separate', 'A prop grants a CAPABILITY — what an agent can attempt, not blanket consent. Profiles, shared equipment, and Full Access can also supply abilities. Check the agent’s actual tool readout in <b>AGENTS</b> and the settings in <b>ABILITIES</b>. Settings &gt; Permissions decides whether an action asks or runs without another prompt.')
        + fmEntry('FULL ACCESS', 'Choose how much control to hand over', '<b>SETTINGS › PERMISSIONS › CREW ACCESS</b> sets everyone at once. In restricted modes, local file reads and private notebook saves do not prompt. Other actions may ask unless already approved or FULL ACCESS is on. CHECK WITH ME and narrower reach modes retain their restrictions. <b>FULL ACCESS is host-wide</b>: protected files, arbitrary commands, visible apps, and screen/input control are in scope. It does not supply missing credentials, disconnected services, or OS privileges.')
        + fmAction('connectors', 'OPEN ABILITIES');
    }
    if (tab === 'LINES') {
      const R = refitNames(), e = fmEsc;
      const junctions = R.machines.filter(m => m.junction);
      return '<p class="fm-lead">Turn repeatable work into a production line. You can still give ordinary jobs in COMMS without building belts.</p>'
        + '<div class="fm-route"><span>INBOX<small>work arrives</small></span><i aria-hidden="true">→</i><span>WORKSTATION<small>agent + instructions</small></span><i aria-hidden="true">→</i><span>OUTBOX<small>output leaves</small></span></div>'
        + fmEntry('WORK', 'Give the team a job', 'In <b>WORK</b> or <b>BUILD MODE › WORKFLOWS</b>, put this week’s tickets in <b>Inbox</b>. Give each step lasting <b>Instructions</b>, such as “Group tickets by issue and keep the ticket numbers.” You can require Inbox text before a manual run. Check the destination under <b>When done</b>.')
        + fmEntry('OUTPUT', 'Fix a step', 'Choose <b>Output</b> and expand <b>View received data</b> to check the handoff. On supported models, choose <b>Improve</b>, explain the problem, then try <b>Draft instructions</b> and <b>Test</b>. Compare replies before saving. Text tests use model quota and have no tools or delivery. For actual files or an Antigravity assignment, use <b>Run</b>.')
        + fmEntry('01', 'Place the stations', 'In BUILD MODE, open <b>' + e(R.tab) + ' › ' + e(R.machinesShelf) + '</b> and place an INBOX, WORKSTATION and OUTBOX. Click the WORKSTATION to open the <b>Workflow panel</b>. Choose an agent and describe the step. Each agent needs one home desk and can use several workstations.')
        + fmEntry('02', 'Connect the route', 'Press <b>' + e(R.belt) + '</b> (<kbd>B</kbd>), then <b>drag from one machine to the next</b>: the belt lays itself (<kbd>R</kbd> flips its corner). Connect INBOX → WORKSTATION, then WORKSTATION → OUTBOX. Press ' + e(R.belt) + ' again to move pieces: a piece you drag takes its belts with it, and dropped on another machine it is belted to it. Drag the middle of a belt to branch it. Right-click removes a piece or a belt. Inspect the route and fix any flagged breaks.')
        + fmEntry('03', 'Give the line a source', 'Click the INBOX. In its Workflow panel, <b>Send a job</b> runs the line once. <b>Or start it automatically</b> adds a schedule, a channel message, a new Gmail email, a folder or a webhook (<b>CONNECT › CHANNELS</b> connects the platforms; <b>WORK › AUTOMATIONS</b> manages schedules and goals). SEND TO from another line can start it too.')
        + fmEntry('04', 'Hand work to another line', 'Drag a line’s <b>OUTBOX</b> onto another line’s <b>INBOX</b>, or pick a line under <b>SEND TO</b> in the OUTBOX’s Workflow panel. Each job that finishes cleanly starts a separate job on that line, with its own crew and budget; one that can’t go is marked <b>NOT sent on</b>, with the reason. A circle is refused. Pick <b>NOWHERE</b> to stop sending. Copying a line leaves its external SEND TO and project folder behind; set them on the copy if needed.')
        + fmEntry('TEST', 'Rehearse, then test for real', '<b>' + e(R.preview) + '</b> in the BUILD MODE top bar (or in any line’s Workflow panel) opens one TEST with three modes. <b>WATCH IT</b> is free: a crate rides the route and no agent runs. <b>STEP THROUGH</b> runs the real agents one step at a time and pauses at every hand-off so you can read or edit what moves on; nothing is delivered. <b>SEND A REAL JOB</b> runs it end to end and the result lands in the OUTBOX.')
        + fmEntry('BRANCHES', 'Add steps when you need them', junctions.map(m => '<b>' + e(m.label) + '</b>: ' + e(m.purpose) + '.').join(' ') + ' Assign agents at workstations.')
        + fmMission('Start with a layout', 'In BUILD MODE, press <kbd>' + e(R.lineKey) + '</kbd> or open <b>' + e(R.tab) + ' › ' + e(R.lines) + '</b>: ' + (typeof R.lineCount === 'number' ? R.lineCount + ' ' : '') + 'ready-made layouts. Stamp one, then inspect its workstations and feed before running your job.')
        + '<p class="fm-note"><b>Recipes = WHAT.</b> A job to launch. <b>Skills = HOW.</b> Reusable instructions. <b>Schedules = WHEN.</b> Work that runs at its times. <b>Goals = UNTIL.</b> Work repeated until it is done.</p>'
        + stagedNote()
        + fmAction('workflows', 'OPEN WORKFLOWS');
    }
    if (tab === 'PROGRESS') {
      return '<p class="fm-lead">The campaign is your real life. Set a goal, take useful steps, and record what changed.</p>'
        + fmEntry('YOU', 'Commander progress', 'Open <b>CREW › QUESTS</b> to reach the QUEST LOG. Define a life goal and what success means. Record completed actions and metrics as you go. Confirm the outcome when it actually happens: finishing the plan alone does not complete the goal.')
        + fmMission('Name a finish line you can recognize', '<b>Goal:</b> play a song for a friend. <b>Success:</b> play the whole song without stopping. <b>First step:</b> practise the chorus. Record the practice now; confirm the goal after the performance.')
        + fmEntry('CREW', 'Agent experience', 'A thumbs-up on agent work grows that agent’s XP. Your Commander journey and the crew’s track record are separate. Neither level locks capabilities behind a grind.')
        + fmEntry('NEXT STEP', 'Keep the plan useful', 'Use the QUEST LOG to report progress, extend a plan, or defer a suggestion that does not fit. The station can suggest a next action; you decide whether it belongs in your life.')
        + fmAction('quests', 'OPEN QUEST LOG');
    }
    return '<p class="fm-lead">When the station stalls, follow the evidence. Start with the message beside the job.</p>'
      + fmEntry('NO REPLY', 'Check the connection', 'Open <b>SYSTEM › SETTINGS › AI &amp; MODELS</b> and check the selected provider’s sign-in or key. Check the agent’s model in COMMS. Read the error before retrying; a missing connection needs fixing first.')
      + fmEntry('WAITING', 'Look for a decision', 'Look under the agent in <b>CREW</b>. Choose <b>ALL ROOMS</b> to see everyone. The top-right bell lists all requests in <b>NOTIFICATIONS › NEEDS YOU</b>. Open a request to answer a question or approve or deny an action.')
      + fmEntry('MISSING TOOL', 'Check ability &amp; reach', 'Inspect the agent in <b>CREW › AGENTS</b>. In <b>CONNECT › ABILITIES</b>, check its tools and whether each service is connected. Equipment, permissions, service sign-in, and operating-system access each affect what can run.')
      + fmEntry('COLD LINE', 'Check the source, agent and belts', 'In BUILD MODE, check the INBOX source, the agent assigned to each step, each agent’s home desk and the belts. Moving sample crates only test the route.')
      + fmEntry('WHERE IS IT?', 'Find the session or output', 'Click the agent in <b>CREW</b> for the conversation, or use Search above the crew. Open <b>WORK › RESULTS › FILES &amp; REVIEWS</b> for generated files and apps. Check <b>TASKS</b> if it was planned board work.')
      + fmEntry('STOP', 'Interrupt work', 'Use the stop control in COMMS for the current run. <b>Pause Automation (E-STOP)</b> in the tray icon’s menu stops all work at once. Neither undoes what was already done, so check the result before you start again.')
      + stagedNote()
      + '<div class="fm-actions">' + fmAction('settings', 'OPEN SETTINGS') + fmAction('comms', 'RETURN TO COMMS') + '</div>';
  }
  function fillFieldManual(body) {
    if (!body) return;
    let curTab = manualStartChapter;
    manualStartChapter = 'FIRST MISSION';
    body.classList.add('fm-body');
    /* THE FRONT PAGE IS QUESTIONS (2026-12-07, Andrew: beginners "want their questions answered, easy guide"). Opened plain, the
       manual shows the questions a beginner asks, each with a short answer and one door (easy-play.js manualHome). The eight
       chapters below are unchanged and one click away; a deep link to a chapter (CONNECT PLATFORMS) still lands on it. */
    const canAsk = typeof EasyPlay !== 'undefined' && !!EasyPlay.manualHome;
    let ask = canAsk && curTab === 'FIRST MISSION';
    const render = () => {
      const page = FM_TABS.indexOf(curTab);
      body.innerHTML = ask ? EasyPlay.manualHome(FM_TABS) :
        '<header class="fm-cover">' + (canAsk ? '<button type="button" class="fm-action fm-ask-back" data-fm-ask>← QUICK ANSWERS</button>' : '') + '<h2>Your station guide</h2><p>Pick a topic. Find the next step and open the menu you need.</p></header>'
        + '<nav class="fm-tabs" aria-label="Manual chapters">' + FM_TABS.map((t, i) => '<button type="button" class="fm-tab' + (t === curTab ? ' on' : '') + '" aria-pressed="' + (t === curTab ? 'true' : 'false') + '" data-t="' + t + '">' + t + '</button>').join('') +
        '</nav><article class="fm-content" aria-label="' + curTab + '"><div class="fm-chapter"><span class="fm-eyebrow">CHAPTER ' + (page + 1) + ' / ' + FM_TABS.length + '</span><h2>' + curTab + '</h2></div>' + fmContent(curTab)
        + (curTab === 'FIRST MISSION' ? '<button class="fm-action fm-replay" type="button">REPLAY QUICK TOUR</button>' : '')
        + '</article><nav class="fm-pager" aria-label="Chapter navigation">'
        + (page > 0 ? '<button type="button" class="fm-action" data-fm-page="' + (page - 1) + '">← ' + FM_TABS[page - 1] + '</button>' : '<span>YOUR STATION. YOUR PACE.</span>')
        + (page < FM_TABS.length - 1 ? '<button type="button" class="fm-action" data-fm-page="' + (page + 1) + '">' + FM_TABS[page + 1] + ' →</button>' : '') + '</nav>';
      const turn = t => {
        ask = false; curTab = t; sfx('click'); render(); body.scrollTop = 0;
        const selected = body.querySelector('.fm-tab.on');
        if (selected) selected.focus({ preventScroll: true });
      };
      body.querySelectorAll('.fm-tab[data-t]').forEach(b => { b.onclick = () => turn(b.dataset.t); });
      body.querySelectorAll('[data-fm-page]').forEach(b => { b.onclick = () => turn(FM_TABS[Number(b.dataset.fmPage)]); });
      body.querySelectorAll('[data-platform-start]').forEach(b => { b.onclick = () => openPlatformSetup(b.dataset.platformStart); });
      body.querySelectorAll('[data-fm-open]').forEach(b => { b.onclick = () => {
        if (typeof StationUI === 'undefined') return;
        const target = b.dataset.fmOpen;
        StationUI.closeTerm('manual');
        if (target === 'comms') { const input = document.getElementById('chat-input'); if (input) input.focus(); }
        else if (target === 'refit') { const build = document.getElementById('bb-build'); if (build) build.click(); }
        else StationUI.openTerm(target);
      }; });
      const replay = body.querySelector('.fm-replay');
      if (replay) replay.onclick = () => { sfx('click'); replayFirstCommand(); };
      body.querySelectorAll('[data-fm-ask]').forEach(b => { b.onclick = () => { ask = true; sfx('click'); render(); body.scrollTop = 0; }; });
      if (ask && EasyPlay.wireManual) EasyPlay.wireManual(body);
    };
    render();
  }

  function replayFirstCommand() {
    if (active) return false;
    hideBrief(); clearCoach(); clearSpot();
    // The manual is a real floating window; close it before opening the Dialogue tour so it cannot cover the lesson.
    try { if (typeof StationUI !== 'undefined' && StationUI.closeTerm) StationUI.closeTerm('manual'); } catch (_) {}
    // Returning users have no in-memory onboarding name; resolve the current station identity.
    firstCommand({ name: agentLabel(), replay: true });
    return active;
  }

  /* Keep earned progress tracking for returning users without resurfacing the old placement checklist. */
  function onEnterGame() {
    wireBus();
    if (typeof PitchStore !== 'undefined' && PitchStore.handoffPending && PitchStore.handoffPending()) setTimeout(() => { if (!active && !(typeof Onboarding !== 'undefined' && Onboarding.isRunning()) && !(hasDialogue() && Dialogue.isOpen())) presentHandoff(false); }, 900);
    if (state.firstCommandDone) watchConnectors(1);   // a connector wired since last visit ticks the step from the read-back
  }

  // full teardown for DISCONNECT (app.js): drop every body-appended overlay + its loop/listeners so none
  // leak onto the title screen (a live coachmark otherwise keeps a self-rescheduling rAF + a keydown bound).
  function teardown() {
    active = false; kitMode = false; clearStall();
    clearKitTimers();
    if (connPollTimer) { clearTimeout(connPollTimer); connPollTimer = null; }   // the read-back poll can't outlive the session
    clearCoach(); clearSpot(); hideBrief();
    if (typeof Dialogue !== 'undefined' && Dialogue.isOpen && Dialogue.isOpen()) Dialogue.close();
  }

  // A NEW Commander is a new onboarding owner, not a returning user. Clear this module's one-shot key and every
  // in-memory latch after tearing down overlays/listeners, so the fresh hero genuinely receives the tour and
  // first-steps map instead of inheriting the previous Commander's completed tutorial.
  function reset() {
    teardown();
    try { localStorage.removeItem(KEY); } catch (_) {}
    state = load();
    active = false; wired = false; finished = false; replayMode = false; agentName = 'AGENT';
    sawStart = false; sawPermission = false; sawEnd = false; sawDeny = false; cleanRunId = null;
    kitMode = false; kitNeeded = null; kitComplete = false; kitWasOpen = false; kitHold = false; kitFocusKey = null;
    return state;
  }

  // G1c coordination — is the tutorial ACTIVELY coaching right now (a live coach bubble / the kit-out loop /
  // the awakening tour)? The deferred BUILD-dock glow (dockglow.js) checks this and stands down while true —
  // the tutorial's own targeting always wins, so the two never glow different controls at once.
  function isCoaching() { return !!(active || kitMode || coach); }

  return {
    firstCommand, replayFirstCommand, showPlatformConnections, openPlatformSetup, platformGuideHTML, wirePlatformGuide, spotlight, seen, markSeen, _state: () => state,
    onBuildOpen, onEquipmentInspect, onPropPlaced, onBeltPlaced, onConnectorPlaced, onLevelUp, clearCoach,
    onEnterGame, fillFieldManual, showBrief, tickBrief, teardown, reset, isCoaching, watchConnectors
  };
})();

// browser-safe node shim (guarded exactly like stationui.js) so the gate can unit-test the pure geometry
if (typeof module !== 'undefined' && module.exports) module.exports = { dodgeRect, connectOffers, connectorUp };
