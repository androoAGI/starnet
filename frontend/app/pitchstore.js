/* STARNET — pitchstore.js : the browser wiring around the pure First Pitch engine (pitch.js).

   The wiring half of "the agent that points you." It listens (read-only) for the agent finishing its first
   real task, then — once the station knows enough about the Commander — has the agent REASON OUT one tailored,
   buildable suggestion and offers to build it. This is the graduation beat: order-taker → advisor.

   How the pitch is generated without a template: it runs Pitch.buildDirective through the EXISTING model path
   (Harness.chat) as a REASON-ONLY call (placed:[] so it can touch no tools, isTask:false). The agent's live
   system prompt already carries the COMMANDER dossier block (app.js composeSystemPrompt), so the agent reasons
   from what it genuinely knows about the Commander — the pitch is personalized for free, no context re-injection.

   Discipline (mirrors curiositystore.js / dossierstore.js):
   - READ-ONLY citizen of U.bus — it .on()s 'agent.run.end' and NEVER .emit()s (the frozen contract is owned
     elsewhere; lint-emits stays green).
   - Fire-once + anti-nag: self-persists a single {pitched} flag to its OWN localStorage key (no save.js change),
     and a re-entrancy guard means a pitch never doubles up.
   - Honest gate lives in the pure engine (Pitch.shouldPitch); this module only supplies the live inputs.

   All decision logic is in pitch.js (pure, tested). This is just the live glue: the bus hook, the model call,
   the Dialogue beat, and routing "build it" into a real run with no dead gap. node-exportable for its test. */
'use strict';
const PitchStore = (() => {
  const KEY = 'starnet.pitch.v1';
  let state = null;            // { v:1, pitched:bool } — the fire-once flag (self-persisted)
  let deps = {};               // accessors/actions injected by app.js (kept app-private otherwise)
  let firing = false;          // re-entrancy guard while a pitch is mid-flight (a new run.end can't double-fire)

  function load() { try { const raw = localStorage.getItem(KEY); return raw ? JSON.parse(raw) : null; } catch (_) { return null; } }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (_) {} }
  const ready = () => typeof Pitch !== 'undefined' && state;

  function hydrate(raw) {
    const s = (typeof Pitch !== 'undefined') ? Pitch.fresh() : { v: 1, pitched: false };
    if (raw && typeof raw === 'object' && raw.pitched) s.pitched = true;
    if (raw && typeof raw === 'object' && raw.starterDone) s.starterDone = true;   // the tour-close floor fired once already
    if (raw && typeof raw === 'object' && typeof raw.firstMove === 'string' && raw.firstMove) s.firstMove = raw.firstMove;   // V3 B10: the interview-grabbed first move (survives reload)
    if (raw && raw.handoffPending) s.handoffPending = true;
    if (raw && typeof raw.handoffDraft === 'string') s.handoffDraft = raw.handoffDraft;
    return s;
  }

  // V3 B10 (docs/archive/2026-07/ONBOARDING_V3_PLAN.md §3): the awakening's mirror beat ended with the Commander GRABBING
  // one of the agent's offers as its first move. Arm it here so the tour-close floor presents THIS instead
  // of a generated guess — the one starter allowed below the readiness gate, because the Commander chose
  // it themselves (their grab IS the grounding).
  function armFirstMove(move) {
    const t = String(move == null ? '' : move).trim();
    if (!ready() || !t) return;
    // The interview already bounds the text. Keep the complete draft,
    // including conditions at the end of an offer or a typed correction.
    state.firstMove = t; save();
  }

  // opts: { getSystem(), getCaps(), getName(), getRecentTask(), launchRecipe(recipe,values), launchDirective(text) }
  function init(opts) {
    deps = opts || {};
    state = hydrate(load());
    firing = false;
    if (typeof U !== 'undefined' && U.bus && U.bus.on) U.bus.on('agent.run.end', onRunEnd);
  }

  // the GATE (live inputs → the pure engine). Side-effect free so the test can assert it directly. Returns the
  // Pitch.shouldPitch verdict, or an early {go:false,reason} for a wiring-level reason (not the hero, busy, etc.).
  function decide(p) {
    if (!ready()) return { go: false, reason: 'not-ready' };
    if (firing) return { go: false, reason: 'firing' };
    if (state.pitched) return { go: false, reason: 'already-pitched' };
    if (asideThisSession) return { go: false, reason: 'stepped-aside' };   // moved past once this session: never a per-run-end nag
    p = p || {};
    if (!(typeof RunOutcome !== 'undefined' ? RunOutcome.ofEnd(p, null).ok : p.reason === 'done')) return { go: false, reason: 'not-done' };          // only a cleanly completed (SUCCEEDED) task graduates
    if ((p.agentId || 'agent') !== 'agent') return { go: false, reason: 'not-hero' };   // summoned crew never pitch
    // GRADUATION IS EARNED BY REAL WORK, NOT CHATTER. The agent.run.end payload carries no isTask flag, so app.js
    // injects wasTaskRun(runId) (backed by Chat's run-meta ledger). Only a genuine TASK (tools available) graduates
    // the agent from order-taker to advisor — a casual question/answer never triggers the First Pitch. (Back-compat:
    // when the dep is absent — e.g. the pure decide() unit test — the check is skipped and prior behavior holds.)
    if (deps.wasTaskRun && !deps.wasTaskRun(p.runId)) return { go: false, reason: 'not-task' };
    if (typeof Onboarding !== 'undefined' && Onboarding.isRunning && Onboarding.isRunning()) return { go: false, reason: 'onboarding' };
    if (typeof Intake !== 'undefined' && Intake.isRunning && Intake.isRunning()) return { go: false, reason: 'intake' };
    if (typeof Dialogue !== 'undefined' && Dialogue.isOpen && Dialogue.isOpen()) return { go: false, reason: 'dialogue-open' };   // never stomp the awakening/tutorial panel
    // the SHARED session ask budget (one-memory lane): the pitch is a proactive consent ask, so it spends the
    // same bounded budget the spine's channels do. A spent budget defers it — the flag stays un-pitched, and a
    // later run (or the next session) offers it at a quieter moment. Fail-open when Chat isn't loaded (the test).
    try { if (typeof Chat !== 'undefined' && Chat.askBudgetSpent && Chat.askBudgetSpent()) return { go: false, reason: 'ask-budget' }; } catch (_) {}
    const sum = (typeof DossierStore !== 'undefined' && DossierStore.summary) ? DossierStore.summary() : null;
    const known = sum ? sum.known : [];
    const rd = readinessRead();
    return Pitch.shouldPitch({ firstTaskDone: true, alreadyPitched: state.pitched, knownDims: known, ready: rd.ready, readyWhy: rd.why });
  }

  // V3 §6: the shared readiness gate, read live. FAIL-CLOSED: a missing/broken readiness read means the
  // station cannot PROVE it knows its Commander — so it does not advise (never the old guess-and-pitch).
  /* the Commander's goal's NEXT unfinished milestone, or '' (rec perfection W2 — the twin of suggeststore's).
     The server evidence pack carries the GOAL; the milestone tree lives in the browser, so this is the one fact
     the pack structurally cannot supply. Fail-open: no store / no goal / no decomposition → '' → unchanged. */
  function nextMilestone() {
    try {
      const u = (typeof UnderstandingStore !== 'undefined' && UnderstandingStore.read) ? UnderstandingStore.read() : null;
      const nx = u && u.goal && u.goal.next;
      return nx ? String(nx) : '';
    } catch (_) { return ''; }
  }

  function readinessRead() {
    try {
      if (typeof UnderstandingStore !== 'undefined' && UnderstandingStore.readiness) {
        const r = UnderstandingStore.readiness();
        if (r) return { ready: !!r.ready, why: (r.reasons && r.reasons[0]) || '' };
      }
    } catch (_) {}
    return { ready: false, why: 'no-readiness-read' };
  }

  /* THE FIRST PITCH WAITS FOR THE ANSWER TO BE READ (first-hour walk 2026-09-28): it fired seconds after the first
     good answer and its dialogue replaced the whole COMMS column, hiding the listings the Commander had just asked
     for. It now waits until the answer has been on screen for a minute; if the Commander is typing or a new run is
     in flight by then, it steps aside (still un-pitched) and a later run end offers it again. Same dialogue, same
     words — later. */
  const PITCH_SETTLE_MS = 60000;
  let pitchTimer = null, pendingPitch = null;
  function onRunEnd(p) {
    if (!decide(p).go) return;
    pendingPitch = p;
    if (pitchTimer) clearTimeout(pitchTimer);
    pitchTimer = setTimeout(settlePitch, Number.isFinite(deps.settleMs) ? deps.settleMs : PITCH_SETTLE_MS);
  }
  function settlePitch() {
    pitchTimer = null;
    const p = pendingPitch; pendingPitch = null;
    if (!p) return;
    const movedOn = typeof Chat !== 'undefined' && ((Chat.isBusy && Chat.isBusy()) || (Chat.isComposerEngaged && Chat.isComposerEngaged()));
    if (movedOn) return;
    if (decide(p).go) fire(p);
  }

  // run the directive → parse → present the beat → route the choice. Awaitable so the test can drive it. `p` is the
  // triggering agent.run.end payload; its runId lets getRecentTask name the run that ACTUALLY just finished (not
  // whatever workstream happens to be on screen — they differ if the Commander switched streams mid-run).
  /* THE FIRST PITCH IS AN OFFER (comms-owner arbiter, wave 1). It opened with no offer and covered the whole of COMMS, message box
     included, through the model call and the choice. Now it ends above the message box and steps aside, unanswered, when the
     Commander picks a conversation, sends a turn or an ask reaches them: it stays un-pitched and a later run end offers it again,
     and a model call still in flight is aborted. Esc before the pitch is on screen steps aside the same way; Esc on the pitch is
     its own "something else" key.
     NEVER A NAG LOOP (review 10-27): a pitch that stepped aside is not offered again this session (asideThisSession), so it costs
     at most one model call per session until it is answered; one that reached the screen first also spends its unit of the
     shared session ask budget, as an answered one does. */
  const PITCH_ASIDE = { aside: true }, PITCH_NOT_NOW = { notNow: true };
  let asideThisSession = false;
  async function fire(p) {
    if (firing || !ready()) return;
    if (typeof Harness === 'undefined' || !Harness.chat || typeof Dialogue === 'undefined') return;
    firing = true;
    let leave = null, ctl = null;
    const left = new Promise(resolve => { leave = resolve; });
    const until = q => Promise.race([q, left]);
    const away = r => r === PITCH_ASIDE || r === PITCH_NOT_NOW;
    const standDown = () => { asideThisSession = true; try { if (ctl) ctl.abort(); } catch (_) {} try { if (Dialogue.isOpen()) Dialogue.close(); } catch (_) {} };
    try {
      const recipes = (typeof Recipes !== 'undefined' && Recipes.list)
        ? Recipes.list().map(r => ({ id: r.id, name: r.name, tagline: r.tagline })) : [];
      const caps = deps.getCaps ? deps.getCaps() : [];
      const directive = Pitch.buildDirective({ recipes, capabilities: caps, recentTask: deps.getRecentTask ? deps.getRecentTask(p && p.runId) : '', nextMilestone: nextMilestone() });
      const system = deps.getSystem ? deps.getSystem() : '';
      const name = deps.getName ? deps.getName() : 'AGENT';

      if (typeof Chat !== 'undefined' && Chat.clearNudge) Chat.clearNudge();   // retire any stale gentle nudge from a prior run before the focused panel opens over it
      Dialogue.open({ name, offer: { notNow: () => leave(PITCH_NOT_NOW), stepAside: () => leave(PITCH_ASIDE) } });
      const heard = await until(Dialogue.say('give me a second — now that i know you a little, let me think about what would actually be worth building for you…', { auto: true }));   // latency patter — never gate a wait on a click
      if (away(heard)) { standDown(); return; }   // nothing was pitched yet: stays un-pitched
      // evidence:true (W2) — this call ASKS what is worth building for this Commander, so it reasons from the
      // same bounded evidence pack an ordinary task run gets, not from the static dossier block alone.
      try { ctl = typeof AbortController === 'function' ? new AbortController() : null; } catch (_) { ctl = null; }
      const res = await until(Harness.chat({ system, messages: [{ role: 'user', content: directive }], agentId: 'agent', isTask: false, placed: [], internal: true, evidence: true, signal: ctl ? ctl.signal : undefined }));
      if (away(res)) { standDown(); return; }   // stepped aside mid-call: the call is aborted, the pitch stays un-pitched
      ctl = null;
      const parsed = (res && !res.error && (!res.outcome || res.outcome === 'succeeded')) ? Pitch.parsePitch(res.text) : null;   // only a reply whose run SUCCEEDED (review r7: Harness.chat's stamped outcome — a cut, limited or stopped reply's partial text is no complete answer)
      if (!parsed) {   // graceful: no usable pitch (model hiccup / unparseable) → say nothing, stay un-pitched so a later run can retry
        if (Dialogue.isOpen()) Dialogue.close();
        return;
      }
      // G3a seed callout: a pitch that reuses a recipe the Commander SAVED AS A SEED credits it out loud —
      // one appended sentence (a credit line, never a separate beat), only when provenance genuinely links.
      let presented = Pitch.present(parsed);
      if (typeof SeedCredit !== 'undefined' && parsed.build && parsed.build.recipeId && typeof Recipes !== 'undefined' && Recipes.get) {
        const credit = SeedCredit.creditForRecipe(Recipes.get(parsed.build.recipeId));
        if (credit) presented += ' ' + credit;
      }
      if (typeof SFX !== 'undefined' && SFX.idea) { try { SFX.idea(); } catch (_) {} }   // G3a: the pitch beat gets its soft chime (was mute)
      const picked = await until(Dialogue.node({ lines: presented, options: Pitch.choices() }));
      if (picked === PITCH_ASIDE) {   // unanswered: never a decline, offered again in a later session
        try { if (typeof Chat !== 'undefined' && Chat.spendAsk) Chat.spendAsk(); } catch (_) {}   // it DID reach the screen: one unit of the budget
        standDown(); return;
      }
      const choice = picked === PITCH_NOT_NOW ? { value: 'other', label: 'something else' } : picked;   // Esc = its own "something else"
      state.pitched = true; save();   // we DID deliver a pitch — never offer the first one again (a transient error above leaves it un-pitched)
      // a pitch that actually reached the screen spends one unit of the shared session ask budget (never the
      // transient-error path above, which delivered nothing to be budgeted).
      try { if (typeof Chat !== 'undefined' && Chat.spendAsk) Chat.spendAsk(); } catch (_) {}
      if (Dialogue.isOpen()) Dialogue.close();
      if (choice && choice.value === 'build') doBuild(parsed);
      // 'other' → graceful: the panel closes, the Commander stays in control, the dossier keeps learning for sharper future ideas
    } catch (_) {
      try { if (Dialogue.isOpen()) Dialogue.close(); } catch (__) {}
    } finally {
      firing = false;
    }
  }

  // "let's build it" → a real run starts immediately (the no-dead-gap promise). A recipe pitch instantiates the
  // recipe; a workflow pitch is sent as a directive that also asks for the one gap, so the build IS the Commander
  // making it theirs (the intentional-gap beat).
  function doBuild(parsed) {
    try {
      // G1c: the accepted First Pitch becomes a trackable WORK quest (multi-step, rides the QuestState
      // celebration). Minted BEFORE the launch so its store can claim the run the launch kicks off. Additive.
      try { if (typeof WorkQuestStore !== 'undefined' && WorkQuestStore.accept) WorkQuestStore.accept(parsed); } catch (_) {}
      const b = parsed.build || {};
      if (b.kind === 'recipe' && b.recipeId && typeof Recipes !== 'undefined' && Recipes.get) {
        const r = Recipes.get(b.recipeId);
        // launch the recipe directly ONLY if it is fully runnable as-is. If it still needs a required value (its
        // "gap"), or the proposed recipe doesn't exist, fall through to the directive path — which starts a real
        // run AND asks the Commander for the one gap, so the build is genuinely theirs, never an empty template.
        const missing = r ? ((typeof Recipes.requiredMissing === 'function') ? Recipes.requiredMissing(r, {}) : []) : ['_unknown'];
        if (r && deps.launchRecipe && !missing.length) { deps.launchRecipe(r, null); return; }
      }
      const gapLine = parsed.gap ? (' First, ask me: ' + parsed.gap + '.') : '';
      const directive = "Let's build it — " + parsed.title + '.' + gapLine;
      if (deps.launchDirective) deps.launchDirective(directive);
      else if (typeof Chat !== 'undefined' && Chat.send && !Chat.isBusy()) Chat.send(directive);
    } catch (_) {}
  }

  // THE HANDOFF OFFER — the tutorial's demo run ends INSIDE the tour, where the auto path correctly stands
  // down (the dialogue-open guard exists to never stomp a live ceremony). At the tour's close, the tutorial
  // hands the stage over DELIBERATELY: same pure-engine gate + the same earned-work honesty check as the auto
  // path (a skipped demo never graduates — no advice before proof-of-life), minus only the stage-protection
  // guards that no longer apply because the tour is the one offering the stage. Resolves true only when a
  // pitch beat was actually DELIVERED (fire() latches state.pitched exactly then), so the tour knows whether
  // the pitch replaced its classic close; any quiet outcome resolves false and leaves the pitch armed.
  async function offerAtHandoff(runId) {
    try {
      if (!ready() || firing || state.pitched || asideThisSession) return false;
      if (typeof Harness === 'undefined' || !Harness.chat || typeof Dialogue === 'undefined') return false;
      if (!deps.wasTaskRun || !deps.wasTaskRun(runId)) return false;   // stricter than the auto path: the tour MUST prove the run was a real task
      const sum = (typeof DossierStore !== 'undefined' && DossierStore.summary) ? DossierStore.summary() : null;
      const rd = readinessRead();
      const v = Pitch.shouldPitch({ firstTaskDone: true, alreadyPitched: state.pitched, knownDims: sum ? sum.known : [], ready: rd.ready, readyWhy: rd.why });
      if (!v.go) return false;
      await fire({ reason: 'done', agentId: 'agent', runId });
      return !!(state && state.pitched);
    } catch (_) { return false; }
  }

  // THE FLOOR — when the handoff pitch can't fire (skipped/denied demo, cold dossier, no brain), the tour
  // must still end POINTING somewhere. One gentle COMMS nudge: a generated first move when the brain is
  // live (Pitch.buildStarterDirective — honest about a toolless station), the quest-log pointer when it
  // isn't. Fire-once (persisted on offer, so an ignored nudge never re-nags); a delivered First Pitch
  // makes it moot; "run it" starts a real run — whose end is exactly what unlocks the real First Pitch.
  async function offerStarter() {
    try {
      if (!ready() || firing) return false;
      if (state.pitched || state.starterDone) return false;         // a delivered pitch IS the floor; never both, never twice
      if (typeof Chat === 'undefined' || !Chat.nudge) return false;
      if (Chat.isBusy && Chat.isBusy()) return false;                // a live run IS a next thing — don't talk over it
      if (typeof Dialogue !== 'undefined' && Dialogue.isOpen && Dialogue.isOpen()) return false;
      state.starterDone = true; save();                              // mark on OFFER — ignored still means never re-nag
      let text = null, move = null;
      // V3 B10: an interview-grabbed first move outranks everything — the Commander already chose it, so it
      // needs no readiness and no fresh model call. One-shot: consumed on offer (never a recurring nag).
      if (state.firstMove) {
        move = state.firstMove; delete state.firstMove; save();
        text = '✦ the move you picked at my wake — ' + Pitch.titleSentence(move) + ' still want it? i can start right now.';
      }
      // V3 §6: a GENERATED first move is a recommendation — it only fires above the shared readiness gate.
      // Below it (blitzed/skipped interview → thin dossier) the floor is the honest quest-pointer + an
      // invitation to NAME a chore: the Commander directs, the station never guesses a task from nothing.
      else if (readinessRead().ready && typeof Harness !== 'undefined' && Harness.chat && Harness.configured && Harness.configured()) {
        const directive = Pitch.buildStarterDirective({ capabilities: deps.getCaps ? deps.getCaps() : [] });
        const call = Harness.chat({ system: deps.getSystem ? deps.getSystem() : '', messages: [{ role: 'user', content: directive }], agentId: 'agent', isTask: false, placed: [], internal: true, evidence: true }).catch(() => null);
        const res = await Promise.race([call, new Promise(r => setTimeout(() => r(null), 20000))]);   // a late move is a weird move — cap it
        const parsed = (res && !res.error && res.text && (!res.outcome || res.outcome === 'succeeded')) ? Pitch.parseStarter(res.text) : null;   // a succeeded reply only (review r7)
        if (parsed) { move = parsed.move; text = Pitch.presentStarter(parsed); }
      }
      if (!text) text = '✦ your next moves are pinned under ⚑ QUESTS in the ▤ WORK dock. or skip the list — name one real chore and i’ll take it right now.';
      Chat.nudge(text, move ? Pitch.starterChoices() : [{ label: 'got it', value: 'ok', skip: true }], item => {
        if (!item || item.value !== 'run' || !move) return;
        if (deps.launchDirective) deps.launchDirective(move);
        else if (typeof Chat !== 'undefined' && Chat.send && !Chat.isBusy()) Chat.send(move);
      });
      return true;
    } catch (_) { return false; }
  }

  // A durable first-task review. Merely displaying it never spends the handoff.
  // Interview proposals and edits survive a tour/reload; nothing runs until Start.
  /* THE HAND-OFF IS AN OFFER (gh#158). It opened with no offer, so it owned the whole of COMMS, message box included, and
     tutorial.onEnterGame re-shows it on every boot while handoffPending stays set: a v0.14.0 Commander with real conversations
     selected one, the camera moved, and COMMS stayed on YOUR FIRST TASK with no message box. Now it opens as an offer
     (Dialogue armOffer): it ends above the message box, and it steps aside, unanswered, when the Commander picks a conversation
     or sends a turn (Dialogue.stepAside) or presses Esc. Stepping aside is never a decline: handoffPending and the draft stay,
     the draft goes into the message box's ↑ recall at once, and the hand-off is offered again at the next boot. A task the
     Commander sends from COMMS completes it (noteCommsTask). */
  const handoffAside = why => ({ action: 'aside', why: String(why || '') });
  const HELP_CAP_MS = 12000;   // "Help me choose": a late suggestion is a weird one — cap the model call (deps.helpCapMs in tests)
  let helpCtl = null;          // the in-flight "Help me choose" call's AbortController (reset() ends it too)
  function stepHandoffAside(res) {
    try { if (Dialogue.isOpen && Dialogue.isOpen()) Dialogue.close(); } catch (_) {}
    // the draft goes into the ↑ recall when the Commander went elsewhere (a session pick, an ask, Esc) — never on their own turn:
    // they just typed in that box, and ↑ right after a send must bring back what they sent, not the old draft (review 10-27).
    // The draft is still kept for the next offer.
    const draft = String((state && state.handoffDraft) || '').trim();
    if (draft && !(res && res.why === 'turn') && typeof Chat !== 'undefined' && Chat.rememberSent) { try { Chat.rememberSent(draft); } catch (_) {} }
    return res;
  }
  async function offerHandoff(opts) {
    if (!ready() || firing || typeof Dialogue === 'undefined' || !Dialogue.node) return null;
    if (typeof Chat !== 'undefined' && Chat.isBusy && Chat.isBusy()) return null;
    if (state.starterDone && !state.handoffPending) return null;
    firing = true;
    const session = state;
    state.handoffPending = true;
    if (state.handoffDraft == null) state.handoffDraft = state.firstMove || '';
    save();
    let leave = null;
    const left = new Promise(resolve => { leave = resolve; });
    const until = p => Promise.race([p, left]);
    try {
      Dialogue.open({ name: deps.getName ? deps.getName() : 'AGENT', offer: { notNow: () => leave(handoffAside('esc')), stepAside: why => leave(handoffAside(why)) } });
      let note = '';
      while (state === session && state.handoffPending) {
        const purpose = deps.getPurpose ? String(deps.getPurpose() || '').trim() : '';
        if (Dialogue.setStage) Dialogue.setStage('YOUR FIRST TASK', 'From getting acquainted to working together');
        const lines = note || (state.handoffDraft
          ? 'here’s the first task we can begin with. change anything you like, then start when you’re ready.'
          : (purpose ? 'your direction: ' + purpose + '\n\nwhat would you like us to work on first?' : 'what would you like us to make, learn, or figure out first?'));
        const pick = await until(Dialogue.node({ lines: [{ text: lines, cps: 60, holdAfter: 0 }],
          allowCustom: true, customFirst: true, customValue: state.handoffDraft,
          customPlaceholder: 'Describe the first thing you want to work on…', submitLabel: 'Start this task →',
          onCustomInput: text => { if (state === session) { state.handoffDraft = text; save(); } },
          options: [
            { label: 'Help me choose a first task', value: 'help', help: true },
            ...(opts && opts.tour ? [{ label: 'Show me around first', value: 'tour', open: true }] : []),
            { label: 'I’ll explore on my own', value: 'explore', skip: true }
          ] }));
        if (state !== session || !pick) return null;
        if (pick.action === 'aside') return stepHandoffAside(pick);
        if (pick.custom && String(pick.value || '').trim()) {
          state.handoffDraft = String(pick.value).trim(); save();
          return { action: 'start', task: state.handoffDraft };
        }
        if (pick.value === 'tour') return { action: 'tour' };
        if (pick.skip) { state.handoffPending = false; state.starterDone = true; save(); return { action: 'explore' }; }
        if (pick.help) {
          note = 'tell me something you’re curious about, something you’re making, or something you’d like help with. a rough idea is enough.';
          if (typeof Harness !== 'undefined' && Harness.chat && Harness.configured && Harness.configured()) {
            // HELP ME CHOOSE IS CANCELLABLE (comms-owner arbiter). The suggestion is a reason-only model call capped at 12 s; the cap
            // only stopped the WAIT, so a slow model kept running (and spending) after the hand-off had moved on. Its own
            // AbortController now ends the call when the cap passes, when the hand-off steps aside, or when a new hero resets it.
            let timer, ctl = null;
            try { ctl = typeof AbortController === 'function' ? new AbortController() : null; } catch (_) { ctl = null; }
            helpCtl = ctl;
            const stop = () => { try { if (ctl) ctl.abort(); } catch (_) {} };
            try {
              const result = await until(Promise.race([
                Harness.chat({ system: deps.getSystem ? deps.getSystem() : '', messages: [{ role: 'user', content: Pitch.buildStarterDirective({ capabilities: deps.getCaps ? deps.getCaps() : [], purpose, draft: state.handoffDraft }) }], agentId: 'agent', isTask: false, placed: [], internal: true, evidence: true, signal: ctl ? ctl.signal : undefined }),
                new Promise(resolve => { timer = setTimeout(() => { stop(); resolve(null); }, Number.isFinite(deps.helpCapMs) ? deps.helpCapMs : HELP_CAP_MS); })
              ]));
              if (state !== session) { stop(); return null; }
              if (result && result.action === 'aside') { stop(); return stepHandoffAside(result); }
              const proposed = result && !result.error && (!result.outcome || result.outcome === 'succeeded') && Pitch.parseStarter(result.text);   // a succeeded reply only (review r7)
              if (proposed) { state.handoffDraft = proposed.move; save(); note = (proposed.why || 'one possible starting point.') + ' edit the task below to make it yours.'; }
            } catch (_) {} finally { clearTimeout(timer); if (helpCtl === ctl) helpCtl = null; }
          }
        }
      }
      return null;
    } finally { if (state === session) firing = false; }
  }
  function startHandoff(task) {
    if (!ready() || !String(task || '').trim()) return false;
    const sent = !(typeof Chat !== 'undefined' && Chat.isBusy && Chat.isBusy()) &&
      !(typeof Harness !== 'undefined' && Harness.configured && !Harness.configured()) &&
      deps.launchDirective && deps.launchDirective(task, {
        firstTrial: !!(state.firstMove && typeof Dossier !== 'undefined' && deps.getPurpose && deps.getPurpose() === Dossier.EXPLORING)
      });
    if (sent) {
      state.handoffPending = false; state.starterDone = true; delete state.firstMove; save();
      // the first task went out for the Commander, not from the composer: put it in the composer's ArrowUp recall like a
      // typed send, so a first run that fails at the provider never makes a beginner retype it (bug 159d44fc)
      if (typeof Chat !== 'undefined' && Chat.rememberSent) { try { Chat.rememberSent(task); } catch (_) {} }
    }
    else if (typeof Chat !== 'undefined' && Chat.prefill) Chat.prefill(task);
    return !!sent;
  }
  // A TASK THE COMMANDER SENDS FROM COMMS COMPLETES THE HAND-OFF (gh#158). startHandoff completes it for a task sent for them;
  // a task they type into the message box themselves (the one a failed Start put back there, or simply their own first task)
  // is the same first task. Before this the hand-off stayed pending after that send and came back over COMMS on every boot.
  // chat.js calls it only for a task directive the Commander sent from the message box (never a retry or a send made for them).
  // The bar startHandoff sets (review 10-27): a station with no model configured cannot run that task, so the first task stays
  // pending (offered again) instead of being spent on a run that fails. A completed hand-off has no draft left to offer.
  function noteCommsTask(text) {
    if (!ready() || !state.handoffPending || !String(text == null ? '' : text).trim()) return false;
    if (typeof Harness !== 'undefined' && Harness.configured && !Harness.configured()) return false;
    state.handoffPending = false; state.starterDone = true; delete state.firstMove; delete state.handoffDraft; save();
    return true;
  }
  function handoffPending() { return !!(state && state.handoffPending); }

  // S2: a brand-new hero re-earns its First Pitch. Drop the self-persisted flag (Save.clear() only wipes the
  // main save envelope; this store owns its own key, like curiositystore).
  function reset() { asideThisSession = false; if (helpCtl) { try { helpCtl.abort(); } catch (_) {} helpCtl = null; } state = (typeof Pitch !== 'undefined') ? Pitch.fresh() : { v: 1, pitched: false }; firing = false; if (pitchTimer) { clearTimeout(pitchTimer); pitchTimer = null; } pendingPitch = null; try { localStorage.removeItem(KEY); } catch (_) {} }

  // has the one-time First Pitch already fired? (read by the ongoing-suggestion engine — graduation gates it).
  function done() { return !!(state && state.pitched); }

  // _-prefixed handles are exposed for the deterministic node test (harmless in the browser).
  return { init, reset, onRunEnd, done, offerAtHandoff, offerStarter, armFirstMove, offerHandoff, startHandoff, noteCommsTask, handoffPending, _decide: decide, _fire: fire, _settle: settlePitch, _pending: () => pendingPitch, _state: () => state };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = { PitchStore };
