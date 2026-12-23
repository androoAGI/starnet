/* StarNet — silent, interactive awakening followed by the first conversation.
   The world owns the hold, camera and body. The first words belong to the interview. */
'use strict';

const Onboarding = (() => {
  let commit = null, doneCb = null, notifyFn = null, NAME = 'AGENT';
  let stationsApi = null, purposeSaid = '';   // CHOOSE YOUR STATION: the app's preset seam (opts.stations) + the purpose they gave
  let taughtCb = null;    // fired once the awakening's closing line lands — hands off to the FIRST COMMAND tutorial
  let steps = [], i = 0;
  let running = false;   // true between start() and finish()/stop() — lets other COMMS flows (the intake interview) avoid hijacking the awakening's input handler
  let specialty = null;   // if recruited from the Roster, purpose.md + manual.md are pre-authored — skip those beats
  let role = 'orchestrator';   // the first agent wakes as the station's lead — the ceremony frames it that way
  let getSystem = null;        // accessor for the LIVE system prompt (persona + dossier already folded in) — powers the generated beats
  let beatN = 0, beatTotal = 5;   // truth-beat progress (light/audio arc) — beats vary per path, so count them, don't index steps
  let connectionFailed = false;
  let agyLead = false;
  let docs = null, filed = false;   // the lead's live files (opts.docs) + whether their answers were read back from them
  let turns = [];   // what they said in this talk, in order: { question, answer } (aside = vague words the talk went past, task = one they typed to hand over)
  let later = false;   // the talk offered again on a finished station (offerDeferred): it already has a mission
  let talk = null, save = null;   // the draft of this talk (openTalk, below) + the app's own save (opts.save)

  /* ---- audio arc: a heartbeat that finds its rhythm + a warming pad ----
     Self-scheduling and flag-gated with NO persistent nodes (each voice self-terminates), so teardown
     is just "stop scheduling" — it can never hang or leak. */
  const AU = (() => {
    let beatT = null, padT = null, on = false, warm = 0;
    const has = () => typeof SFX !== 'undefined' && SFX.env && SFX.ctx;
    function heart() {
      if (!on) return;
      if (has()) {
        // A muted pulse with a softer return. Leave the landing transient room.
        const gain = .087 - warm*.036;
        SFX.env(82, {channel:'heartbeat', glideTo:44, attack:.017, hold:.072, release:.38, vol:gain});
        SFX.env(158, {channel:'heartbeat', glideTo:85, attack:.014, hold:.056, release:.23, vol:gain*.38});
        SFX.env(68, {channel:'heartbeat', glideTo:41, when:.205, attack:.025, hold:.04, release:.35, vol:gain*.61});
      }
      beatT = setTimeout(heart, 1740 - 420*warm + 36*Math.random());
    }
    function pad() {
      if (!on) return;
      if (has()) {
        // Narrow beating partials settle towards unison during the interview.
        const drift = 1.6 - warm*1.35;
        SFX.env(82.4-drift, {channel:'hum', glideTo:82.4, attack:1.8, hold:.5, release:4.1, vol:.027});
        SFX.env(164.8+drift, {channel:'hum', glideTo:164.8, attack:2.2, hold:.5, release:4.2, vol:.013});
      }
      padT = setTimeout(pad, 4400);
    }
    function stop() {
      on = false;
      clearTimeout(beatT); clearTimeout(padT);
      beatT = padT = null;
    }
    return {
      start() { stop(); on = true; warm = 0; heart(); pad(); },
      steady(p) { warm = Math.max(0, Math.min(1,p)); },
      stop
    };
  })();

  function seg(text, cps, holdAfter) { return { text: text, cps: cps || 44, holdAfter: holdAfter || 0 }; }

  // Structured setup choices use the dialogue panel; personal questions use an
  // immediately visible answer box. The existing specialist wake remains separate.
  function buildSteps() {
    const all = [
      // a recruited specialist still introduces itself the old way (the station-wide dossier is already
      // known by then, so its wake keeps exactly one beat: who this new mind is for).
      { field: 'context', optional: true, specialtyOnly: true,
        prompt: 'your turn — who are you, and what are you building?',
        options: [{ label: 'Skip for now', value: '', skip: true }],
        custom: true, customLabel: 'tell me about your world', placeholder: 'who you are, what you’re building…',
        build: t => ({ context: t }),
        ack: t => t ? 'noted. i can picture it now.' : 'fine. i’ll read the room as we go.' },

      // AUTONOMY CADENCE — sets the OPENING posture: how much the station runs on its own while you're away. Not a
      // dossier dim and not a .md doc — the picked option's value is a cadence-preset id written straight to
      // AutonomyStore.applyPreset (autonomy.js). Concrete, picture-able choices only (the awakening-question rule);
      // even 'run free' caps Reach at sandbox there. Asked once, at the orchestrator awakening (the posture is
      // station-wide for now), and always retunable from the station SETTINGS panel.
      { posturePreset: true, optional: true,
        prompt: 'while you’re away, how much should i run on my own?',   // never 'one more thing': the station pick can follow (P31 polish)
        options: [
          { label: 'Wait for me', value: 'wait' },
          { label: 'Line up suggestions', value: 'suggest' },
          { label: 'Quietly do small jobs — each in a new chat', value: 'build' },
          { label: 'Run free toward my goals', value: 'free' },
          { label: 'Decide later', value: '', skip: true }
        ],
        build: () => null,
        ack: t => t
          ? 'set — and you can retune that any time in SETTINGS › AUTONOMY.'
          : 'i’ve left your settings as they were. you can change them in SETTINGS › AUTONOMY.' }
    ];
    // Recruited specialists inherit the station posture and keep only their context beat.
    return specialty ? all.filter(s => s.field !== 'purpose' && s.field !== 'manual' && !s.dossierDim && !s.posturePreset) : all.filter(s => !s.specialtyOnly);
  }

  // THE FALLBACK MISSION QUESTION — the classic 5-option purpose picker, kept for when the live read can't
  // land (no brain wired, offline, slow, unparseable, or the Commander shared nothing to read from). It is
  // required: purpose.md is ALWAYS authored by the end of the ceremony, whichever path got there.
  // These are ways into a conversation, never profile answers. The preview
  // is a fictional example the user can explicitly choose for task review.
  const EXPLORING = Dossier.EXPLORING;
  const starters = [
    { label: 'Save time', question: 'what’s one thing you keep doing by hand?', hint: 'A recurring chore, even a small one…',
      sample: 'Turn these sample notes into a checklist with owners and dates. Alex sends the draft on Tuesday. Sam reviews it by Friday.' },
    { label: 'Make something', question: 'what’s something you’d love to make a first version of?', hint: 'A tiny game, a garden, a first newsletter…',
      sample: 'Sketch a tiny game about a lighthouse in a storm. Give me a goal, one rule and a first level.' },
    { label: 'Decide', question: 'what choice have you been going back and forth on?', hint: 'Two options, or just what makes it a hard call…',
      sample: 'Compare a train trip and a road trip for a fictional weekend away. Show which tradeoffs would change the decision.' },
    { label: 'Learn', question: 'what’s something you’ve been curious about lately?', hint: 'A topic, a skill or a question you keep coming back to…',
      sample: 'Explain how the moon changes the tides using one everyday example. Then give me a question to try.' }
  ];
  function unsure(value) {
    const text=String(value || '').toLowerCase().replace(/['’]/g,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
    return /^(?:(?:i |im |i am )?(?:really |still )?(?:not (?:too |quite |really )?sure|unsure|dont know|do not know|have no idea|just curious|just exploring|just looking around|curious|exploring)|idk|dunno|no idea|help me (?:decide|figure (?:it|that) out))(?: yet| where to start)?$/.test(text);
  }

  function fallbackPurposeStep(opening = false) {
    const lead = (role === 'orchestrator');
    return { field: 'purpose', presets: true, optional: later,   // a station that has a mission is never made to replace it
      leadIn: (filed ? 'your answers are in your dossier. ' : '') + 'choose a direction or write your own. we can change it later.',
      prompt: opening ? 'what made you want to set up an agent?' : (lead ? 'what would you like me to help you with?' : 'so — what’d you switch me on to do?'),
      options: [
        { label: 'Code & build', value: 'Help me write, debug, and ship software.' },
        { label: 'Research & brief', value: 'Research hard questions and brief me clearly.' },
        { label: 'Run tasks & ops', value: 'Run tasks, ops, and the day-to-day work.' },
        { label: 'Write & edit', value: 'Write and edit sharp content.' },
        { label: 'A bit of everything', value: 'Be my general-purpose lead across whatever comes up.' },
        { label: 'Just exploring', value: EXPLORING },
        ...(later ? [{ label: 'Keep my current setup', value: '', skip: true }] : [])
      ],
      custom: true, placeholder: 'For example, help me prepare for client meetings…',
      build: t => ({ purpose: t }),
      ack: t => !t ? 'ok. your setup stays as it is.' : t === EXPLORING ? 'we can figure it out together as we go.' : 'i’ll use that as my starting point.' };
  }

  // enterGame has already put the room in darkness + frozen the newborn facing AWAY (World.beginAwakening),
  // so the COLD OPEN is the held dark before anything happens. Then the mind catches fire.
  function start(opts) {
    commit = opts.commit; doneCb = opts.done || null;
    taughtCb = opts.taught || null;
    notifyFn = opts.notify || null; NAME = opts.name || 'AGENT';
    specialty = opts.specialty || null;
    role = opts.role || 'orchestrator';
    stationsApi = opts.stations || null; purposeSaid = '';
    getSystem = opts.getSystem || null; docs = opts.docs || null; filed = false; later = false; save = opts.save || null;
    steps = buildSteps(); i = 0; beatN = 0; connectionFailed = false; running = true;
    agyLead = !!opts.agy;
    if (agyLead && opts.wake) AgyCard.takeIntro(); // The connection check belongs to setup, before the silent arrival.
    // THE COMPOSER IS AN ANSWER BOX (2026-07-20 answer-swallow fix): the input literally says "answer to wake
    // your agent…", so text typed there MUST land on the question on screen. Dialogue.answer() resolves the
    // pending free-text node with the Commander's words (same path as the inline ✎ input) — before this, the
    // handler was a no-op and every composer-typed answer was silently dropped (empty dossier, no digs, thin
    // synthesis). Between questions (monologue/patter, a read gate, option-only picks) it returns false: that text
    // used to be SWALLOWED — box cleared, words gone (sweep/onboarding 2026-10-20) — so it goes back into the
    // composer for the next question instead. It still never reaches the model.
    Chat.beginInterview(text => {
      const took = typeof Dialogue !== 'undefined' && Dialogue.answer ? Dialogue.answer(text) : false;
      if (took === true) return;
      if (String(text == null ? '' : text).trim() && Chat.prefill) Chat.prefill(text);
      if (took && Chat.localLine) Chat.localLine(took);   // too long: why it is back in the box
    });
    if (!opts.wake) return resumeQuestions();
    // enterGame has already checked the configured model. Nothing in this
    // gesture, its timing or the handoff waits on another model request.
    if (World.playArrival && World.playArrival(() => {
      if (running) startQuestions();
    }, () => {
      if (!running) return;
      if (typeof SFX !== 'undefined') SFX.boot?.();
      AU.start();
    })) return;
    resumeQuestions();   // a station without a renderer must still be usable
  }

  // Reopening an unfinished setup goes directly to the interview.
  function resumeQuestions() {
    AU.start(); AU.steady(0.35);
    if (World.setWakeProgress) World.setWakeProgress(0.83);
    if (World.awakenTurn) World.awakenTurn();
    startQuestions();
  }

  function stage(title, detail) {
    if (typeof Dialogue !== 'undefined' && Dialogue.setStage) Dialogue.setStage(title, detail);
  }

  // ===== THE QUESTIONS — run in the focused DIALOGUE panel (dialogue.js) =====
  // One prompt, selectable options + a "✎ say it in my own words" box, then a felt ack. A FLAT async flow:
  // every beat is awaited, so there is no chip-vs-typed-input race and no "anything else?" loop — pick an
  // option or type once, and we move on. This is the fix for the old chat-chip flow that swallowed/looped
  // typed answers. World effects (truth bell, light, camera, warm) still fire per answer.
  //
  // INTERVIEW 2.0 shape: a recruited (specialty) wake keeps the flat scripted loop (runSteps); the
  // ORCHESTRATOR awakening runs a listen-and-extract MEETING (runLeadMeeting) where the agent's reactions
  // and its mission are reasoned by the live model (wakemind.js) — degrading beat-for-beat to the scripted
  // ceremony whenever the mind is quiet (no key, offline, slow, unparseable). Purpose.md ALWAYS lands.

  // These calls run without tools. Keep setup usable when a model is unavailable.
  const PAIN_REPLY_MS = 30000, SYNTHESIS_MS = 40000;   // one wait's ceiling — past it the question comes back with a way on without the model
  const RETRY_WAIT_MS = 6000;   // a retry the station announces this close is waited for; a later one is the person's call
  const brainReady = () => typeof WakeMind !== 'undefined' && typeof Harness !== 'undefined'
    && !!Harness.chat && !!Harness.configured && !!Harness.configured();
  // One bounded wait. The submitted words stay visible while the agent
  // responds instead of being replaced by unrelated narration.
  async function withTimeout(pending, ms) {
    let timer;
    try {
      return await Promise.race([pending,new Promise(resolve=>{timer=setTimeout(()=>resolve(null),ms);})]);
    } catch { return null; }
    finally { if(typeof clearTimeout==='function') clearTimeout(timer); }
  }
  // One follow-up for the short conversation, up to three for the deep one.
  const FOLLOWUP_BUDGET = 3;
  // ONE answer's ceiling. Answers land in context.md, which rides EVERY system prompt, and are quoted into each meeting
  // directive — a pasted 42k-char wall made every later call ~93 KB (sweep/onboarding 2026-10-20). Keep the start.
  const ANSWER_CHARS = 2000;
  // a question they answer in their own words: the panel refuses a longer answer and says so, clipAnswer is only the last guard
  const askWords = cfg => Dialogue.node(Object.assign({ limit: ANSWER_CHARS }, cfg));
  const skipped = value => typeof Interview !== 'undefined' && Interview.isSkipAnswer
    ? Interview.isSkipAnswer(value) : !String(value || '').trim();
  const clipAnswer = t => {   // by code point, never splitting an emoji into a lone surrogate (cf. qa/bugs/d1d77332)
    const cps = Array.from(t);
    return cps.length > ANSWER_CHARS ? cps.slice(0, ANSWER_CHARS - 1).join('').replace(/\s+\S*$/, '') + '…' : t;
  };
  // reason-only + internal — no tools reachable (placed:[]), no run.start/end on the bus (the awakening
  // thinking about you is not a shipped task; XP/telemetry stay honest), cost still counted.
  // `over` = answered, failed or stopped. One that is not over yet can be waited for again (think, below).
  function llmCall(directive) {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const call = { reply: null, runId: '', why: '', over: false, stop() { call.over = true; if (ctl) ctl.abort(); } };
    try {
      // Antigravity only accepts interview turns over its isolated meeting channel.
      call.reply = agyLead ? AgyCard.talk(directive) : Harness.chat({
        system: getSystem ? getSystem() : '',
        messages: [{ role: 'user', content: directive }],
        agentId: 'agent', isTask: false, placed: [], internal: true,
        signal: ctl ? ctl.signal : undefined, onRunId: id => { call.runId = id; }
      });
    } catch (e) { call.reply = Promise.resolve({ error: e }); }
    return call;
  }
  // WHY NO REPLY CAME, in the app's own words (friendlyerror.js, runoutcome.js). Only the clause that says what is wrong: what to
  // press next is on this screen, not in COMMS's advice.
  function whyNoReply(res) {
    let said = '';
    try {
      if (res && res.error) said = Friendly.friendlyError(res.error, null, { engineAlive: res.thrown ? undefined : true, code: res.errorCode, provider: res.errorProvider || Harness.getProv() }).userMessage;
      else if (res) said = RunOutcome.line(res);
    } catch (_) {}
    said = String(said || 'the model didn’t answer').split(' — ')[0].replace(/\.\s[\s\S]*$/, '').replace(/[.\s]+$/, '');
    return said.charAt(0).toUpperCase() + said.slice(1);
  }
  async function awaitPatiently(pending, status, capMs) {
    const show = typeof Dialogue !== 'undefined' && Dialogue.thinking;
    if (show) show(status);
    try { return await withTimeout(pending,capMs); }
    finally { if (show) show(''); }
  }
  // THE FIRST PATH (USER-STUDY LOOP): the mission drafted as ordered steps (GoalStore.proposeDecomposition,
  // started while the cadence beat was asked) is offered here — confirm, edit, or not now — through the same pure
  // resolver the post-run arc confirm uses (Goals.resolveConfirmChoice), so both doors persist identically. A
  // slow/failed/unusable draft simply skips the beat; the post-run arc offer still covers it later.
  async function offerFirstPath(pending) {
    const res = await awaitPatiently(pending, 'breaking the mission into steps', SYNTHESIS_MS);
    if (!running || !res || !res.belief || !Array.isArray(res.texts) || res.texts.length < 3) return;
    if (typeof GoalStore === 'undefined' || typeof Goals === 'undefined' || !Goals.resolveConfirmChoice) return;
    stage('YOUR FIRST PATH', 'Steps toward what you told me');
    const path = res.texts.slice();
    const choice = await Dialogue.node({
      leadIn: 'here’s how i’d start. you can edit the steps before we save them.',
      lines: path.map((t, i) => seg((i ? '\n' : '') + (i + 1) + '. ' + t, 46, 100)),
      options: [{ label: 'Confirm the path', value: 'confirm' }, { label: 'Not now', value: 'other', skip: true }],
      allowCustom: true, customLabel: 'edit the steps', customValue: path.join('\n'), submitLabel: 'Save steps',
      customPlaceholder: 'One step per line…',
      validate: value => Goals.resolveConfirmChoice({custom:true, value},path).action==='confirm' ? '' : 'Keep at least three steps, one per line.'
    });
    if (!running) return;
    const decision = Goals.resolveConfirmChoice(choice, path);
    const goal = decision.action === 'confirm' ? GoalStore.confirm(res.belief, decision.path) : null;
    if (!goal) {
      GoalStore.declineDecomposition(res.belief);   // re-offers only if the mission itself changes (never a nag)
      await Dialogue.say([seg('fine — the mission stays in your dossier. you can plan it any time from QUESTS.', 44, 340)]);
      return;
    }
    bumpTruth();
    // say only what the dial will actually do: at 'propose' or above quest refresh plans the first step on its
    // own; at 'wait' nothing starts until the Commander does.
    const plans = typeof AutonomyStore !== 'undefined' && AutonomyStore.summary && (AutonomyStore.summary() || {}).enabled;
    await Dialogue.say([seg(plans
      ? 'then that’s the path. i’ll line up quests for the first step — they’ll be waiting in QUESTS.'
      : 'then that’s the path. it’s in QUESTS — start the first step whenever you’re ready.', 44, 340)]);
  }
  /* THE GOAL, IN YOUR OWN WORDS (quest plan Phase 2, 2026-11-23). Before this, a station whose Commander skipped or
     declined the first path finished the interview with NO goal the quest refresh could plan toward: it guessed one, staged
     its quests behind a yes/no, and the Commander never saw a quest. So the talk ends on the goal itself — editable text
     prefilled with what they already said (never a yes/no) — and saving it is the one goal record: the sidecar adopts it as
     the north star and starts planning, and the same words stand in the dossier (QuestRefreshStore.setGoal). A confirmed
     first path already IS the goal in their words (its arc steers the refresh), so then nothing is asked. */
  function goalDraft() {
    try {
      const all = (typeof DossierStore !== 'undefined' && DossierStore.beliefs) ? (DossierStore.beliefs('goals') || []) : [];
      const own = all.filter(b => b && String(b.text || '').trim() && (b.weight === 'stated' || b.weight === 'synth'));
      return own.length ? String(own[own.length - 1].text).trim().slice(0, 280) : '';
    } catch (_) { return ''; }
  }
  async function offerGoal() {
    if (typeof QuestRefreshStore === 'undefined' || !QuestRefreshStore.setGoal || typeof Dialogue === 'undefined') return;
    if (typeof GoalStore !== 'undefined' && GoalStore.activeGoal && GoalStore.activeGoal()) return;
    const draft = goalDraft();
    stage('YOUR GOAL', 'What your quests steer toward');
    const res = await askWords({
      lines: [seg(draft
        ? 'should i plan quests for this goal? you can narrow it to one milestone.'
        : 'is there a goal you’d like me to plan quests for?', 44, 0)],
      options: [{ label: 'Not now', value: '', skip: true }],
      allowCustom: true, customFirst: true, customValue: draft,
      customPlaceholder: 'the goal, in your own words…', submitLabel: 'That’s my goal →'
    });
    if (!running) return;
    const text = res && !res.skip && !skipped(res.value) ? clipAnswer(String(res.value).trim()) : '';
    if (text.length < 4) { note({ step: 3 }); await Dialogue.say([seg('fine. you can set it any time in QUESTS.', 44, 300)]); return; }
    const r = await QuestRefreshStore.setGoal(text);
    if (!running) return;
    note({ step: 3 });
    if (r && r.ok) bumpTruth();
    await Dialogue.say([seg(r && r.ok
      ? (r.started ? 'got it. i’ve started planning your first quests; they’ll show up in QUESTS.' : 'got it. it’s your goal in QUESTS now.')
      : 'i couldn’t save that here. you can set it any time in QUESTS.', 44, 340)]);
  }
  /* ONE WAIT FOR THE MODEL → what `parse` makes of its reply (null = a reply the talk can't use: the scripted beat runs), or null
     with call.why set: no reply came, and why. The why is known long before the wait is over (0.17 review B4: a server error was
     known after 2 s, and setup said "thinking" for 31): the station announces every retry, so its reason goes on screen then,
     and a retry that is far off ends the wait. */
  async function mindWait(call, parse, status, capMs) {
    const show = t => { if (typeof Dialogue !== 'undefined' && Dialogue.thinking) Dialogue.thinking(t); };
    const bus = typeof U !== 'undefined' && U.bus && U.bus.off ? U.bus : null;
    let timer = null, end = null, res = null;
    const mine = fn => p => { if (p && call.runId && p.runId === call.runId) fn(p); };
    const onRetry = mine(p => {
      const failed = { error: p.reason, errorCode: p.reason }, secs = Math.max(1, Math.ceil((Number(p.delayMs) || 0) / 1000));
      if (p.delayMs > RETRY_WAIT_MS) { call.stop(); end(failed); }
      else show(whyNoReply(failed) + '. Trying again in ' + secs + (secs === 1 ? ' second.' : ' seconds.'));
    });
    const onSent = mine(p => { if (p.phase !== 'retry_backoff') show(status); });   // the retry went out: that line is over
    call.why = '';
    show(status);
    if (bus) { bus.on('provider.retry', onRetry); bus.on('agent.waiting', onSent); }
    try {
      res = await Promise.race([call.reply, new Promise(resolve => { end = resolve; timer = setTimeout(() => resolve('slow'), capMs); })]);
    } catch (e) { res = { error: e, thrown: true }; }
    finally {
      clearTimeout(timer);
      if (bus) { bus.off('provider.retry', onRetry); bus.off('agent.waiting', onSent); }
      show('');
    }
    if (!running) return null;
    if (res === 'slow') { call.why = 'No reply from the model yet'; return null; }
    call.over = true;
    if (res && !res.error && (!res.outcome || res.outcome === 'succeeded')) {
      try { return parse(res.text || ''); } catch (_) { return null; }
    }
    call.why = whyNoReply(res);
    return null;
  }
  /* NO REPLY NEVER COSTS THEM THE ANSWER (0.17 review B4). One failure used to end the talk, and setup began again without a word
     they had said. The question they just answered comes back instead, with their words in the box, the reason, and two ways on:
     ask the model again, or go on without it. A model that is only slow keeps its request, so waiting on is never paid twice. */
  const askAgain = (turn, before, leadIn, submitLabel) => askStep({
    optional: true, custom: true, previous: before, value: turn.answer, prompt: turn.question, leadIn, submitLabel,
    options: [{ label: 'Keep my answer and go on', value: '', skip: true }], build: () => null
  }, { quietAck: true });
  async function think(turn, before, ask, parse, status, capMs) {
    for (let call = null; ;) {
      if (!call || call.over) call = ask();
      const got = await mindWait(call, parse, status, capMs);
      if (!running) return null;
      if (!call.why) return got;
      stage('GET ACQUAINTED', 'Your work and goals');
      const { text } = await askAgain(turn, before, call.why + '. Your answer is still here.', call.over ? 'Send again →' : 'Keep waiting →');
      if (!running) return null;
      if (!text) {
        call.stop();
        connectionFailed = true;
        setDeferred();
        return null;
      }
      if (text !== turn.answer) { amend(turn, text); call.stop(); }
    }
  }

  /* THEIR OWN WORDS, AS GIVEN (0.17 decision, 2026-12-21): every answer goes into context.md, after whatever it already says,
     and only the file itself, read back, says it is there. The agent's guesses are never among them. */
  const keep = (turn, at) => { turns.push(turn); note(at); if (later) fileAnswers(); return turn; };   // the later talk's mission is already kept, so its answers are filed as they come
  function amend(turn, answer) { turn.answer = answer; note(); if (later) fileAnswers(); }
  const block = words => '\n\n' + String(words || '').trim() + '\n\n';
  const hasGoal = text => typeof DossierStore !== 'undefined' && (DossierStore.beliefs?.('goals') || []).some(b => b.text === text);
  const isGoal = turn => !!turn.task && hasGoal(turn.answer);
  const inFile = turn => block(docs?.context).includes(block(turn.answer)) || isGoal(turn);
  function fileAnswers() {
    const was = block(docs?.context);
    let now = was;
    for (const t of turns) {
      if (t.filed && t.filed !== t.answer) now = now.replace(block(t.filed), () => block(t.answer));   // corrected after it was filed
      if (t.task && !isGoal(t) && typeof DossierStore !== 'undefined' && DossierStore.upsert) DossierStore.upsert('goals', { text: t.answer, source: 'onboarding', weight: 'stated' });
      if (!now.includes(block(t.answer)) && !isGoal(t)) now += t.answer + '\n\n';   // a task too long to be a goal is filed here whole
      t.filed = t.answer;
    }
    if (now !== was && commit) commit({ context: now.trim() });
    filed = turns.length > 0 && turns.every(inFile);
  }
  // what they picked or typed as a first task belongs to whichever mission they end on, like their answers
  function fileTalk() {
    const offer = talk.grabbed && talk.task ? 'Chose this first draft for review: “' + talk.grabbed + '”' : '';   // the agent's own offer: chosen, not said
    if (offer && !hasGoal(offer) && typeof DossierStore !== 'undefined' && DossierStore.upsert) DossierStore.upsert('goals', {text:offer,source:'onboarding',weight:'synth'});
    fileAnswers();
  }

  /* THE DRAFT (same decision): setup closed in the middle opens where it was, with every answer in it. It stands beside the lead's own
     files in the station's save, reaches no prompt, and goes when setup ends. It comes back from a save, so its shape is checked. */
  function openTalk() {
    const was = docs?.interview || {}, words = v => typeof v === 'string' ? v : '', upTo = (max, v) => Number.isInteger(v) ? Math.max(0, Math.min(max, v)) : null;
    return {
      pace: /^(?:quick|loose|deep|guide)$/.test(was.pace) ? was.pace : 'loose',
      step: docs?.purpose && upTo(3, was.step) || 0,   // 1 the mission is saved, 2 the cadence was asked, 3 so was the goal
      turns: (Array.isArray(was.turns) ? was.turns : []).filter(t => t && words(t.question) && words(t.answer).trim()),
      asked: words(was.asked?.ask) ? { ask: was.asked.ask, ack: words(was.asked.ack), hint: words(was.asked.hint) } : null,   // the follow-up still open on the last answer
      left: upTo(FOLLOWUP_BUDGET, was.left),           // follow-ups still allowed (null = none counted yet)
      offered: !!was.offered, grabbed: words(was.grabbed), task: words(was.task)   // the first-task offers were answered, with this
    };
  }
  function note(at) {
    Object.assign(talk, at);
    if (!docs || !save || later) return;
    docs.interview = talk;
    try { save(); } catch (_) {}
  }
  // Words no file took (exploring without a mission files nothing) wait for the talk offered later, which files them.
  function closeTalk() {
    const left = turns.filter(t => !inFile(t));
    if (docs?.interview) { if (left.length) docs.interview = { turns: left }; else delete docs.interview; }
  }

  // a truth clicks into place: rising bell, light lift, body flare, camera creep, heartbeat steadies.
  function bumpTruth() {
    beatN++;
    const p = Math.min(1, beatN / beatTotal);
    if (typeof WakeSound !== 'undefined') WakeSound.reply('truth');
    if (World.setWakeProgress) World.setWakeProgress(p * 0.92);   // lift the light (keep a sliver for the dawn)
    if (World.truthPulse) World.truthPulse();          // the body flares as the truth is written in
    if (World.camCreep) World.camCreep();              // a hair closer
    AU.steady(p);                                      // the heartbeat steadies + the room warms
  }

  // NS VISIBILITY (2026-07-13) — the honest dial-raise line for the AWAKENING cadence beat. The moment the Commander
  // picks a run-on-my-own posture, a build-capable pick ('build'/'free') SILENTLY degrades to reason-only drafts on a
  // cold-start station (no away-workshop grant + a dossier too thin to act) — the exact "it never does anything"
  // invisibility the Settings NIGHT SHIFT panel already fixes but onboarding never did. We push the just-set posture to
  // the server and AWAIT it (AutonomyStore.applyPreset's own sync is fire-and-forget, so a bare status read could see
  // the stale/floor posture), then read /api/nightshift/status back and speak ONE line composed by the pure engine —
  // never a hardcoded claim (truthful telemetry: only what the status route returned). 'wait'/skip promises nothing
  // unattended, so it gets no line; neither does 'suggest' (initiative propose never acts on its own —
  // the status route's binding 'posture' says the same, and postureOutlook returns '' for it). Fail-open: an unreachable route (or missing engine) → '' → the ack stands alone.
  async function nightshiftPostureLine(preset) {
    if (preset === 'wait' || preset === 'suggest' || preset === '' || typeof NightReport === 'undefined' || typeof fetch !== 'function') return '';
    // The cadence writer is awaited before this read; never issue a second,
    // unacknowledged posture write from a presentation helper.
    let status = null;
    try { const r = await fetch('/api/nightshift/status', { cache: 'no-store' }); if (r && r.ok) status = await r.json(); } catch (_) { return ''; }
    try { return NightReport.postureOutlook(status) || ''; } catch (_) { return ''; }
  }

  // ONE scripted beat: ask → commit → effects + ack. Returns { text } ('' when skipped). o.quietAck defers
  // the effects/ack to the caller (used when a GENERATED reaction replaces the canned one).
  async function askStep(s, o) {
    o = o || {};
    while (true) {
      let res = await askWords({
        leadIn: s.leadIn, lines: [seg(s.prompt, 46, 0)], previous: s.previous,
        starters: s.starters, presets: s.presets,
        options: s.options || [],
        allowCustom: !!s.custom,
        customFirst: true, customLabel: s.customLabel,
        customPlaceholder: s.placeholder, customValue: s.value, submitLabel: s.submitLabel,
        skipOnEmpty: !!s.optional
      });
      if (!running) return { text: '' };   // DISCONNECT mid-question — bail without committing or advancing
      if (res.sample && s.starters?.includes(res.sample)) return { text:'', sample:res.sample.sample };
      if (res.help || (s.discover && !res.skip && unsure(res.value))) {
        const unsureWhereToStart = !res.help && !/curious|explor|looking around/i.test(res.value);
        return { text:'', help:true, request:res.help ? '' : clipAnswer(res.value), explicit:!!res.help, unsureWhereToStart };
      }
      // V3 §3/S1: a STEERING chip never answers. Picking one narrows the ask and opens the typed path — only
      // the Commander's OWN words can land (skipping the steer follow-up counts as a skip, writes nothing).
      const steerOpt = (!res.custom && !res.skip && res.label) ? (s.options || []).find(x => x && x.steer && x.label === res.label) : null;
      if (steerOpt) {
        res = await askWords({
          lines: [seg(steerOpt.steer, 46, 0)],
          options: [{ label: 'Skip for now', value: '', skip: true }],
          allowCustom: true, customFirst: true, customLabel: s.customLabel || 'type your answer', customPlaceholder: s.placeholder,
          skipOnEmpty: true
        });
        if (!running) return { text: '' };
      }
      // A TYPED skip is a skip here too — every optional beat offers a "Skip for now" chip, so the word is the
      // vocabulary the flow teaches, and a typed one used to be committed as the Commander's own words at
      // weight 'stated' (and, on a config beat, built into the patch: a purpose of "skip"). Whole-answer match.
      const isSkip = !!res.skip || res.value == null || skipped(res.value) || !!s.presets && noAnswer(res.value);
      if (isSkip && !s.optional) {   // required step: never a dead pause — re-ask gently, never swallow the empty, never pick "exploring" for them
        await Dialogue.say([seg('i need a direction here — even a rough one. “Just exploring” is fine too.', 46, 320)]);
        if (!running) return { text: '' };
        continue;
      }
      const text = isSkip ? '' : clipAnswer(String(res.value).trim());
      // A TYPED MISSION IS THE COMMANDER'S OWN WORDS (41b2d015 review): quick setup, the keyless wake and a talk whose
      // synthesis could not land all ask the fallback mission question, and a typed answer there only committed
      // purpose.md, which the dossier copies in as a 'seed' (never grounds acting). Land it as a 'stated' goals belief
      // BEFORE purpose.md commits, exactly as the synthesis path does (the doc seed then dedupes to nothing). A tapped
      // chip's canned line stays the doc seed: it is the station's wording, not theirs.
      const typedPurpose = !isSkip && s.field === 'purpose' && !s.dossierDim && (!!res.custom || !(s.options || []).some(x => x && x.value === text));
      if (typedPurpose && typeof DossierStore !== 'undefined' && DossierStore.upsert) { DossierStore.upsert('goals', { text, source: 'onboarding', weight: 'stated' }, {purposeAnswer:true}); ink('goals', text); }
      if (!isSkip && commit) { const patch = s.build(text); if (patch) commit(patch); }
      if (!isSkip && s.field === 'purpose') purposeSaid = text;   // the station pick reads what they said they want help with
      // a beat that targets a dossier dimension (not a config .md) writes its answer STRAIGHT to the station-wide
      // dossier — same authoring path the COMMANDER panel uses (recomposes the live prompt + persists at the edge).
      if (!isSkip && s.dossierDim && typeof DossierStore !== 'undefined' && DossierStore.upsert) { DossierStore.upsert(s.dossierDim, { text, source: 'onboarding', weight: 'stated' }); ink(s.dossierDim, text); }   // V3: always the Commander's own words now (steer chips can't write); the ink stamp shows the write landing
      // the autonomy cadence beat writes the chosen OPENING posture straight to AutonomyStore (the option value is a
      // cadence-preset id). Skipping ('Decide later') leaves the new-station default — PROPOSE: suggestions to
      // approve, never an unattended act (Autonomy.fresh).
      if (!isSkip && s.posturePreset && typeof AutonomyStore !== 'undefined' && AutonomyStore.applyPreset) {
        const saved = await AutonomyStore.applyPreset(text);
        if (!saved.ok) { await Dialogue.say([seg(saved.error || 'That setting could not be saved. Please try again.', 44, 360)]); continue; }
      }
      if (s.posturePreset || !isSkip && s.field === 'purpose') note({ step: s.posturePreset ? 2 : 1 });   // answered: a reopened setup goes on after it
      // seed the user-affinity profile from the stated PURPOSE so day-one suggestions aren't blank (the engine
      // ignores this once real usage accrues). Cheap, explicit, no inference.
      if (!isSkip && s.field === 'purpose' && text !== EXPLORING && typeof ProfileStore !== 'undefined' && typeof Classify !== 'undefined') ProfileStore.seed(Classify.getTag(text));
      if (!o.quietAck) {
        bumpTruth();
        const ack = typeof s.ack === 'function' ? s.ack(text) : s.ack;
        await Dialogue.say([seg(ack, 44, 360)]);
        // NS visibility: after the cadence beat RAISED the dial, tell the Commander what that actually means tonight
        // (build vs draft + cold-start readiness), live from the status route. Only for a run-on-my-own pick; skips
        // are silent. Fail-open — a '' line (unreachable route / not build-capable) simply adds nothing.
        if (!isSkip && s.posturePreset) {
          try { const nl = await nightshiftPostureLine(text); if (nl && running) await Dialogue.say([seg(nl, 44, 360)]); } catch (_) {}
        }
      }
      return { text, question:res.question || s.prompt };
    }
  }

  async function runSteps(list) {
    for (i = 0; i < list.length; i++) {
      await askStep(list[i]);
      if (!running) return;
    }
  }

  // THE INK (Andrew, 2026-08-05): every answer that lands in the operating file is SHOWN landing — a quiet
  // stamp under the dialogue line ("» filed · pain: …"). Pure payoff loop, and pure truthful telemetry: it
  // fires ONLY beside a real DossierStore write, carrying the exact text that was stored (clipped for the
  // one-line stamp). Seeds (mechanical notes, weight 'seed') are never inked — nothing was learned.
  const INK_LABEL = { pain: 'pain', ambition: 'ambition', identity: 'identity', goals: 'projects & goals', stack: 'stack', style: 'style', standing_orders: 'standing orders', people: 'people', schedule: 'schedule' };
  function ink(dim, text) {
    try {
      if (typeof Dialogue === 'undefined' || !Dialogue.ink) return;
      const t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
      if (!t) return;
      Dialogue.ink((INK_LABEL[dim] || dim) + ': ' + (t.length > 72 ? t.slice(0, 71).replace(/\s+\S*$/, '') + '…' : t));
    } catch (_) {}
  }

  // Exploration is a sandbox. Only a choice to review a known sample can
  // arm the editable first task. The model never writes the task itself.
  const examples = [
    { id:'steps', title:'Untangle a list', source:'Picnic Friday. Buy food, find out who’s coming, collect food allergies.',
      instruction:'Sort the three tasks into a sensible sequence. Put buying food last. Use arrows between steps.',
      question:'is there a jumble of things i could sort for you?', hint:'A few loose thoughts, or a different kind of help…' },
    { id:'memory', title:'Make a reminder', source:'Tomorrow, take the library book and return the spare key.',
      instruction:'Write a one-line reminder to put by the door. Mention both items.',
      question:'anything you’d like a little help remembering?', hint:'A single thing is enough. It’s fine if nothing comes to mind.' },
    { id:'check', title:'Make a checklist', source:'On the way out, bring the book and spare key. Lock the back door.',
      instruction:'Make a pocket checklist with three short checkboxes in one line.',
      question:'would a list like this help somewhere else?', hint:'A trip, a routine, or something else…' },
    { id:'story', title:'Start a story', source:'A silent lighthouse starts broadcasting a voice.',
      instruction:'Write an eerie first line of fiction with a surprising detail.',
      question:'what would you like to bring to life?', hint:'A character, a scene, or a different idea…' },
    { id:'choice', title:'Compare options', source:'Train for $30 in two hours, or bus for $12 in three hours.',
      instruction:'Show the tradeoff in cost and time, without choosing for me.',
      question:'is there a choice you’d like to see side by side?', hint:'Two options, or a decision that’s been on your mind…' },
    { id:'explain', title:'Explain an idea', source:'Why does a cold glass get wet on the outside?',
      instruction:'Explain it in one sentence using everyday words.',
      question:'what have you been curious about lately?', hint:'A subject, a question, or a different kind of help…' },
    { id:'rewrite', title:'Find the words', source:'Running late. Can we do 4 instead?',
      instruction:'Rewrite this as a friendly text to a friend. Keep it short.',
      question:'is there something you’d like help putting into words?', hint:'An occasion or a rough draft…' }
  ];
  const exploring = text => unsure(text) || (typeof WakeMind !== 'undefined' && WakeMind.openEnded?.(text));
  // Nothing to keep or to act on: a typed skip, "not sure yet", or the question handed back ("surprise me").
  const noAnswer = text => skipped(text) || (typeof WakeMind !== 'undefined' && /^(?:unsure|yours)$/.test(WakeMind.vague?.(text) || ''));
  // VAGUE WORDS ARE STILL THEIRS (0.17 review B5): "less chaos" or "just curious" is kept with the answers while the talk
  // goes on looking for something to work on. Only a request for help is not one.
  const wordsOf = a => a.text || (a.unsureWhereToStart ? '' : a.request) || '';
  const aside = (question, a) => { const answer = wordsOf(a); if (answer && !noAnswer(answer)) keep({ question, answer, aside: true }); };

  // A hint can steer the next illustration without becoming a preference.
  // Keep the thread when the visitor cannot supply an example of their own.
  function exampleOrder(text) {
    if (/\b(forget\w*|rememb\w*|remind\w*|memory)\b/i.test(text)) return ['memory','check','steps'];
    if (/\b(chaos|scattered|mess|overwhelm\w*|organiz\w*|clutter|focus|stress|time|productive)\b/i.test(text)) return ['steps','check','memory'];
    return [];
  }

  async function showExamples(answer, remaining, interviewOnly) {
    const available = examples.slice();
    let previous = answer, order = ['story','choice','rewrite'];
    while (running && available.length && !connectionFailed) {
      const hint = exampleOrder(previous);
      if (hint.length) order = hint;
      const example = order.map(id => available.find(e => e.id === id)).find(Boolean) || available[0];
      const pending = llmCall(WakeMind.buildDiscovery(previous, example));
      const demo = await mindWait(pending, raw => WakeMind.parseDiscovery(raw, example), 'trying a small example', PAIN_REPLY_MS);
      if (!running) return {};
      if (pending.why) { pending.stop(); connectionFailed = true; setDeferred(); }
      if (!demo) {
        // Never pass off a canned output as a live answer. The original
        // selectable samples still work offline and cannot set a goal.
        if (interviewOnly) break;
        stage('GET ACQUAINTED', 'Choose an example');
        const fallback = await Dialogue.node({
          leadIn: pending.why && pending.why + '.',
          lines:[seg('i couldn’t show that one. want a sample to review later?')],
          options:starters.map((s,i)=>({label:s.label, value:String(i)})).concat({label:'No goal yet', skip:true})
        });
        return {sample:!fallback?.skip && starters[Number(fallback?.value)]?.sample};
      }
      available.splice(available.indexOf(example), 1);
      stage('GET ACQUAINTED', 'Try a skill');
      const options = [];
      if (!interviewOnly) options.push({label:'Try this example', value:'review'});
      if (available.length) options.push({label:'Show another', value:'another'});
      options.push({label:'No goal yet', value:'later', skip:true});
      const canReply = remaining > 0;
      const pick = await askWords({
        previous, demo, options,
        lines:[seg(canReply ? example.question : interviewOnly ? 'want to see another example?' : 'want to try one in chat? you can edit it first.')],
        allowCustom:true, customFirst:canReply, customLabel:'I have my own idea', customPlaceholder:example.hint
      });
      if (!running || !pick || pick.skip) break;
      if (pick.custom) {
        const text = clipAnswer(String(pick.value || '').trim());
        if (skipped(text)) break;
        remaining = Math.max(0, remaining - 1);
        const question = canReply ? example.question : 'what would you like to try?';
        if (!exploring(text)) return {text, remaining, question};
        aside(question, {text});
        previous = text;
        continue;
      }
      if (pick.value === 'another') { order = []; previous = ''; continue; }
      if (pick.value === 'review' && !interviewOnly) {
        return {sample:example.instruction + ' Use this fictional example: ' + example.source};
      }
      break;
    }
    return {};
  }

  // Discovery does not require a model or a made-up goal. The chosen
  // example goes to the editable review only, never to context or beliefs.
  async function exploreFirst(postureStep, sample) {
    if (commit) commit({purpose:EXPLORING});
    purposeSaid = '';
    setDeferred();
    note({ step: 1, grabbed: '', task: sample || '' });
    await afterMission(postureStep);
  }
  /* QUICK SETUP COUNTS WHAT IT ASKS (org P31, 2026-10-14): direction, then (when there is a posture step) while-you-are-
     away, then (when the lead's station pick will be offered) the station. The pace label, the greeting and every
     "k of N" read this one count, so "two questions" can never be followed by a third. */
  let quickN = 0, quickTotal = 0;
  function stationPickOffered() {
    const S = stationsApi;
    if (specialty || role !== 'orchestrator' || !S || typeof S.fresh !== 'function' || typeof Dialogue === 'undefined') return false;
    return !!S.fresh() && (S.catalog() || []).some(c => c && c.group === 'work');   // pickStation's own gate
  }
  function quickCount(postureStep) { return 1 + (postureStep ? 1 : 0) + (stationPickOffered() ? 1 : 0); }
  const COUNT_WORD = ['zero', 'one', 'two', 'three'];
  async function runQuickSetup(postureStep) {
    quickTotal = quickCount(postureStep); quickN = talk.step;
    beatTotal = quickTotal;
    if (!talk.step) {
      stage('GET ACQUAINTED', (++quickN) + ' of ' + quickTotal + ' · Your direction');
      await askStep(fallbackPurposeStep(true), { quietAck: true });
      if (!running) return;
      bumpTruth();
    }
    if (postureStep && talk.step < 2) {
      stage('GET ACQUAINTED', (++quickN) + ' of ' + quickTotal + ' · While you are away');
      await askStep(postureStep);
    }
    if (!running) return;
    setDeferred();
  }

  async function runLeadMeeting(options) {

    const postureStep = steps.find(x => x.posturePreset) || null;

    const interviewOnly = later = !!(options && options.interviewOnly);
    talk = openTalk(); turns = talk.turns;
    quickTotal = 0;   // only the quick path numbers its questions
    if (later && turns.length) { fileAnswers(); closeTalk(); if (save) save(); }   // said in setup, when there was no mission to file it with
    if (!later && talk.step) {   // closed after the mission was saved: only what is still open is asked
      purposeSaid = docs.purpose === EXPLORING ? '' : docs.purpose;
      if (postureStep) postureStep.leadIn = 'welcome back.' + (purposeSaid ? ' your mission is saved.' : '');
      return talk.pace === 'quick' ? runQuickSetup(postureStep) : afterMission(postureStep);
    }
    const last = later ? null : turns[turns.length - 1];   // closed in the middle of the talk: the last thing they said
    const quickN0 = quickCount(postureStep);
    const quickSays = (COUNT_WORD[quickN0] || String(quickN0)) + (quickN0 === 1 ? ' question' : ' questions');
    stage('GET ACQUAINTED', 'Choose your pace');
    const pace = last ? { value: talk.pace } : await Dialogue.node({
      lines: [seg(interviewOnly
        ? 'what should i know about your work? we can keep it short or go deeper.'
        : 'i’m ' + NAME + '. we can start with ' + quickSays.replace(/ (question)/, ' setup $1') + ' or find something useful to do together.', 46, 0)],
      guideLabel: !interviewOnly && 'I’m not sure yet. Help me get started',
      options: [
        ...(!interviewOnly ? [{ label: 'Quick setup — ' + quickSays, value: 'quick' }] : []),
        // the pace hint rides IN the label (no sentence under a choice). Only the quick path carries a count: the talks
        // ask the opening, its follow-ups (loose 1, deep FOLLOWUP_BUDGET), the mission and the cadence, so a second
        // "three" there read no longer than quick's three (P31 polish). The labels step up: short, then in depth, each one
        // short enough to stay on one line of its choice key.
        { label: 'A short conversation — your work and goals', value: 'loose' },
        { label: 'Let’s talk it through — your goals, in depth', value: 'deep' }
      ]
    });
    if (!running) return;
    talk.pace = pace.value;
    if (pace.value === 'quick') { await runQuickSetup(postureStep); return; }
    const guided = pace.value === 'guide';
    if (agyLead && !guided) {
      stage('GET ACQUAINTED', 'Talk to your Antigravity Overseer');
      if (last) fileTalk();   // said to another model before the app was closed
      talk.pace = 'quick';    // what is left after its mission is what quick setup asks
      let mission = '';
      const has = later && docs?.purpose && docs.purpose !== EXPLORING;   // offered to add to what they told us: the first answer took the mission's place (12-23)
      await AgyCard.interview({
        depth: pace.value, alive: () => running, send: AgyCard.talk,
        say: text => Dialogue.say([seg(text, 46, 0)]),
        ask: async (question, index) => {
          const step = index === 0 && !has ? fallbackPurposeStep() : {
            optional: true, options: [{ label: index ? 'Finish here' : 'Keep my current setup', value: '', skip: true }], custom: true,
            placeholder: 'Your answer…', build: () => null
          };
          const { text } = await askStep(Object.assign(step, { prompt: question }), { quietAck: true });
          if (!index && !has) mission = text;
          else if (text) { keep({ question, answer: text }); fileAnswers(); }   // more about the mission they just gave ("about forty"), not goals of their own
          return text;
        }
      });
      if (running && mission && postureStep) await askStep(postureStep);   // no mission: they kept the setup they have
      return;
    }
    stage('GET ACQUAINTED', guided ? 'Find a starting point' : 'Your work and goals');

    // S5 BRAIN-BEFORE-INTERVIEW (plan §8): the guided-discovery meeting is a LIVE-MIND activity — a keyless
    // wake gets NO fake scripted interview (asking the deep questions with nothing listening would be the
    // exact fake-listening texture V3 exists to kill). Instead: the honest holding line, the required
    // scripted mission + cadence beats (purpose.md ALWAYS lands), and a persisted IOU — the real interview
    // auto-offers on the first session where the wire is live (offerDeferred). KeyCTA carries the fix path.
    // The create screen runs preflightWire. A dropped connection during the
    // interview gets the same deferred conversation as an offline start.
    if (!brainReady()) {
      beatTotal = 2;
      await Dialogue.say([seg('my wire is dark. i need a working model connection to interview you. we can set up the station now and talk when i’m connected.', 46, 0)]);
      if (!running) return;
      setDeferred();
      if (last) fileTalk();
      const own = await askStep(last ? fallbackPurposeStep() : fallbackPurposeStep(true));
      if (!running || later && !own.text) return;
      note({ pace: 'quick' });   // what is left is what quick setup asks
      if (postureStep) await askStep(postureStep);
      return;
    }

    // Keep the purpose of the question beside it, including while typing.
    const loose = guided || pace.value === 'loose';
    beatTotal = loose ? 4 : 7;   // opening, bounded follow-ups, mission, cadence
    // The short and deep paths share one budget across questions and trials.
    let followupsLeft = loose ? 1 : FOLLOWUP_BUDGET;
    if (last && talk.left != null) followupsLeft = talk.left;

    // Stage the answer locally until the visitor accepts a mission.
    const opening = {
      field: 'context', optional: true, discover:true,
      leadIn: guided ? 'choose a skill or tell me what’s on your mind. examples stay out of your dossier.'
        : 'your answers help me choose work that matters to you. ' + (later ? '' : 'if you keep a mission, ') + 'they’re saved in your dossier, where you can review and change them.',
      prompt: guided ? 'what would you like a hand with?' : 'what made you want to set up an agent?',
      starters: guided ? starters : null,
      options: guided ? [{ label:'Just explore for now', value:'', skip:true }]
        : [{ label: 'Help me figure that out', help: true }, { label: 'Skip for now', value: '', skip: true }],
      custom: true, placeholder: guided ? 'A few words are enough…' : 'A rough idea, something you want to try, or a recent frustration…',
      build: () => null
    };
    // Until a real subject emerges, keep the exchange local to this
    // meeting. Neither a question nor a demonstration describes the user.
    // Reopened, the last answer is back in its box, or the follow-up it led to is asked again. Opening the app sends the model nothing.
    let known = last && talk.asked && { ...talk.asked, ack: 'welcome back. ' + talk.asked.ack };
    let first = known ? {} : last ? await askAgain(last, (turns[turns.length - 2] || {}).answer, 'welcome back. your answer is still here.')
      : await askStep(opening, { quietAck:true });
    if (!running) return;
    if (!last && exploring(wordsOf(first))) aside(opening.prompt, first);
    const finishExploring = sample => interviewOnly ? undefined : exploreFirst(postureStep, sample);
    if (first.help && !first.explicit && first.unsureWhereToStart && !guided) {
      stage('GET ACQUAINTED', 'Find a starting point');
      first = await askStep({
        optional:true, custom:true, discover:true,
        prompt:'what would you like to try?',
        leadIn:'pick a skill to see an example, or tell me what’s on your mind.',
        starters:interviewOnly ? null : starters, placeholder:'A few words are enough…',
        options:[{label:'Skip for now', skip:true}], build:()=>null
      }, {quietAck:true});
      followupsLeft--;
      if (!running) return;
      if (exploring(wordsOf(first))) aside('what would you like to try?', first);
    }
    if (!last && (first.sample || (!first.text && !first.help))) return finishExploring(first.sample);

    let tuesdayT = '', digT = '', previous = '', fromExample = false;
    const conversation = last ? turns.filter(t => !t.aside && !t.task) : [];   // the answers with something to work on: what the model is asked about
    const retell = () => {   // what the model is told they said (an answer can be corrected after a failed reply)
      tuesdayT = conversation[0].answer;
      digT = conversation.slice(1).map(t => 'Question: ' + t.question + '\nAnswer: ' + t.answer).join('\n\n');
    };
    let show = first.help || exploring(first.text), turn = null;   // turn: an answer that is kept already
    if (last) {
      if (!known && !first.text) followupsLeft = 0;   // they went on: nothing more is asked about it
      if (first.text) { if (last.task) talk.grabbed = first.text; amend(last, first.text); }
      if (last.aside && first.text && !show) { last.aside = false; conversation.push(last); }
      show = !!last.aside && show;
      turn = !last.task && conversation.pop() || null;
      if (conversation.length) { retell(); previous = conversation[conversation.length - 1].answer; }
    }
    if (!last || turn || show) while (running) {
      if (show) {
        const attempt = await showExamples(first.text || first.request || '', followupsLeft, interviewOnly);
        if (!running) return;
        if (!attempt.text) return finishExploring(attempt.sample);
        first = attempt;
        fromExample = true;
        followupsLeft = attempt.remaining;
        show = false;
      }
      const question = first.question || opening.prompt;
      const candidate = turn || keep({question, answer:first.text}, {left:followupsLeft, asked:null});
      turn = null;
      const reply = known ? known : followupsLeft && brainReady() ? await think(candidate, previous, () => llmCall(WakeMind.buildDigReply({
        tuesday:tuesdayT || candidate.answer, conversation:[...conversation,candidate], name:NAME, remaining:followupsLeft
      })), WakeMind.parseDigReply, 'thinking it through', PAIN_REPLY_MS) : null;
      if (!running) return;
      if (reply?.explore && !conversation.length) {
        candidate.aside = true;   // the model found nothing to work on in it yet; their words stay
        show = true;
        continue;
      }
      conversation.push(candidate);
      previous = candidate.answer;
      retell();
      bumpTruth();
      if (!reply?.ask || !followupsLeft) break;
      const key = text => String(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      if (conversation.some(t => key(t.question) === key(reply.ask))) break;
      if (!known) note({asked:reply, left:followupsLeft});
      known = null;
      followupsLeft--;
      stage('GET ACQUAINTED', 'A closer look');
      first = await askStep({
        optional:true, discover:true, custom:true, previous,
        prompt:reply.ask, leadIn:reply.ack, placeholder:reply.hint || 'A few words or a recent example…',
        options:[{ label:'Skip for now', value:'', skip:true }], build:()=>null
      }, {quietAck:true});
      if (!running) return;
      const said = wordsOf(first);
      if (!said || WakeMind.vague?.(said) === 'unsure') break;
      if (exploring(said)) {   // "yes", "less stress": a short answer ends the follow-ups, and it counts
        conversation.push(keep({question:reply.ask, answer:said}));
        previous = said;
        retell();
        break;
      }
    }
    if (!running) return;
    note({asked:null, left:0});   // the follow-ups are over
    // the requests below are about the whole talk: if one gets no reply, the last question comes back with its answer
    const thinkOn = async (ask, parse, status) => {
      const n = conversation.length - 1;
      const got = await think(conversation[n], n ? conversation[n - 1].answer : '', () => { retell(); return ask(); }, parse, status, SYNTHESIS_MS);
      previous = conversation[n].answer;
      return got;
    };
    // B7. THE MIRROR (deep + live mind + something real to mirror) — the agent makes concrete OFFERS from
    // their own life: the possibility-space teacher. A grab arms the closing proof beat AND the post-tour
    // first move; a redirect is premium signal (their own words → a stated goals belief). A quiet mind
    // SKIPS this beat entirely — a canned offer would be fake listening.
    let grabbedMove = talk.grabbed, firstTask = talk.task;   // what they chose (the synthesis reads it) · the first task a grabbed offer becomes
    if (!loose && !talk.offered && !connectionFailed && brainReady() && (tuesdayT || digT)) {
      // the agent's REAL hands: live placed caps (object=capability), labeled with the same power-words the
      // palette uses. Empty on a fresh awakening (honest — the kit-out is still ahead, and the mirror's
      // directive now teaches CONDITIONAL offers for that case); populated on a deferred interview whose
      // Commander already wired gear.
      const liveCaps = (() => {
        try {
          const ids = (typeof World !== 'undefined' && World.heroCaps) ? (World.heroCaps('agent') || []) : [];
          const L = (typeof WorldModel !== 'undefined' && WorldModel.CAP_LABEL) ? WorldModel.CAP_LABEL : {};
          return ids.map(c => {
            const id = (c && typeof c === 'object') ? c.objectType : c;
            return id ? { id: String(id), label: L[id] || String(id) } : null;
          }).filter(Boolean);
        } catch (_) { return []; }
      })();
      const mirrorCall = exclude => {
        const mirrorCtx = { tuesday: tuesdayT, dig: digT, capabilities: liveCaps, name: NAME, opening: conversation[0].question };
        return llmCall(WakeMind.buildMirror(exclude ? Object.assign(mirrorCtx, { exclude }) : mirrorCtx));
      };
      let mir = await thinkOn(() => mirrorCall(), WakeMind.parseMirror, 'finding a useful first task');
      if (!running) return;
      let askedElse = false;
      while (mir && mir.offers && mir.offers.length) {
        stage('FIRST TASK', 'Choose a draft');
        const opts = mir.offers.map((o, i) => ({ label: o, value: 'o' + i }));
        if (!askedElse) opts.push({ label: 'what else could you do?', value: 'more' });
        opts.push({ label: 'none of these — i’ll say it', value: 'redirect' });
        opts.push({ label: 'Skip for now', value: '', skip: true });
        const pick = await Dialogue.node({
          previous, lines: [seg('which would help first? you’ll get to review it before anything starts.')], options: opts
        });
        if (!running) return;
        if (pick && /^o\d$/.test(String(pick.value))) {
          // the directive makes every offer the AGENT speaking ("i could …"): store and hand it on as the offer they
          // accepted — verbatim it read "Wants the station to: i could …" and became the Commander's own first task
          const offer = mir.offers[Number(String(pick.value).slice(1))] || '';
          grabbedMove = offer;   // the synthesis reads the offer itself ("the offer of yours they grabbed")
          firstTask = offer ? 'Go ahead with your offer: “' + offer.replace(/[.\s]+$/, '') + '.”' : '';
          bumpTruth();
          // The selected offer stays visible while the read is prepared.
          break;
        }
        if (pick && pick.value === 'more' && !askedElse) {
          askedElse = true;
          const shown = mir, more = await thinkOn(() => mirrorCall(shown.offers), WakeMind.parseMirror, 'considering other ideas');
          if (!running) return;
          mir = connectionFailed ? shown : more;   // no reply came: the offers they already had still stand
          continue;
        }
        if (pick && pick.value === 'redirect') {
          const f = await askWords({
            lines: [seg('what would you actually hand me?', 46, 0)],
            options: [{ label: 'Skip for now', value: '', skip: true }],
            allowCustom: true, customFirst: true, customLabel: 'type your answer', customPlaceholder: 'the task you’d actually hand me…',
            skipOnEmpty: true
          });
          if (!running) return;
          const said = (!f.skip && f.value != null) ? String(f.value).trim() : '';
          // this box bypasses askStep, so it gets askStep's two guards here: a no-word reply is a non-answer, and a wall is clipped
          const t = said && !noAnswer(said) ? clipAnswer(said) : '';
          if (t) {
            grabbedMove = keep({question:'what would you actually hand me?', answer:t, task:true}).answer;
            bumpTruth();
          }
        }
        break;
      }
      if (!running) return;
      note({offered:!connectionFailed || !!grabbedMove, grabbed:grabbedMove, task:firstTask});
    }

    // Only a conversation with a concrete subject reaches mission review.
    let purposeDone = false;
    let pathPending = null;   // USER-STUDY LOOP: the confirmed mission's step plan, drafted while the cadence beat is asked
    const offerDraft = loose && !interviewOnly && typeof PitchStore !== 'undefined' && !!PitchStore.armFirstMove;
    // A concrete request after an example can stand on its own. Offer it
    // once, verbatim, without asking the model to invent a recurring goal.
    const direct = fromExample && offerDraft && !digT && tuesdayT.length <= WakeMind.PURPOSE_CHARS
      && /\b(?:help me|i need help|i want help|can you|could you|i’d like help|i'd like help)\s+\S/i.test(tuesdayT);
    const synPending = !connectionFailed && brainReady() && !direct && conversation.length > 0;
    if (direct || synPending) {
      if (direct) stage('YOUR REQUEST', 'In your words');
      const syn = direct ? {purpose:tuesdayT} : await thinkOn(() => {
        stage('YOUR MISSION', 'What I heard');
        return llmCall(WakeMind.buildSynthesis({ tuesday: tuesdayT, dig: digT, opening:conversation[0].question, grabbed: grabbedMove, offerDraft, name: NAME }));
      }, WakeMind.parseSynthesis, 'putting your answers together');
      if (!running) return;
      if (syn?.explore) {
        const trial = await showExamples(previous, 0, interviewOnly);
        if (!running) return;
        return finishExploring(trial.sample);
      }
      if (syn) {
        const draft = offerDraft && syn.firstTask && !skipped(syn.firstTask) ? syn.firstTask : '';
        const choices = WakeMind.confirmChoices();
        if (direct) choices.unshift({label:'Review once as a first task',value:'once'});
        if (draft) {
          choices[0].label = 'Keep the mission only';
          choices.unshift({label:'Keep the mission and review this draft', value:'draft'});
        }
        choices.push({ label:interviewOnly ? 'Keep my current setup' : 'Keep exploring without a goal', value:'later', skip:true });
        const proposed = syn.purpose;
        const c = await Dialogue.node({
          leadIn: syn.read,
          previous: direct ? proposed : '', mission: direct ? '' : proposed, draft,
          lines: [seg(direct ? 'try this once or keep it as my mission?' :
            draft ? 'review this draft before starting?' : 'is this the mission you want me to keep?')],
          options: choices
        });
        if (!running) return;
        if (direct && c?.value === 'once') return finishExploring(proposed);
        if (!c || !['draft','yes','adjust'].includes(c.value)) return finishExploring();
        if (draft && c.value === 'draft') firstTask = draft;
        let purposeT = proposed;
        // Only pressing the explicit keep key accepts the original in edit
        // mode. A typed "no" or "skip" is not permission to adopt a guess.
        let retry = false;
        while (c && c.value === 'adjust') {
          const own = await askWords({
            lines: [seg(retry ? 'give me a direction in your words, or choose “Keep your version” below.' : 'what should my mission be?', 46, 0)],
            customValue: retry ? '' : proposed, leadIn: retry ? proposed : '', submitLabel: 'Save mission',
            options: [{ label: 'Keep your version', value: 'keep', skip: true }],
            allowCustom: true, customFirst: true, customLabel: 'the mission, in my own words', customPlaceholder: 'what this station is for…'
          });
          if (!running) return;
          if (own && own.skip && own.value === 'keep') break;
          if (own && !own.skip && !noAnswer(own.value)) {
            purposeT = clipAnswer(String(own.value).trim());
            break;
          }
          retry = true;
        }
        // An edited mission is one they kept, so what they said, picked or typed on the way goes with it as it does with
        // the suggested one. Approval is for the agent's guesses: never file hidden model inferences, its questions, or a
        // demonstration as personal facts.
        const accepted = purposeT === proposed;
        fileTalk();
        let missionId;
        if (typeof DossierStore !== 'undefined' && DossierStore.upsert) {
          missionId = DossierStore.upsert('goals', {text:purposeT, source:'onboarding', weight:accepted && !direct?'synth':'stated'}, {purposeAnswer:true});
          ink('goals', purposeT);
        }
        // THE MISSION BECOMES A PLAN (USER-STUDY LOOP). A mission grounded in something the Commander actually
        // said (never a thin seed) is drafted into ordered steps NOW, in parallel with the cadence question, so
        // the path can be confirmed before the meeting ends — quests then have a real step to aim at on day one
        // instead of waiting for a first clean task run. The draft is the existing decomposition (one reason-only
        // call); nothing is saved until the Commander confirms it below.
        if (typeof GoalStore !== 'undefined' && GoalStore.proposeDecomposition && typeof DossierStore !== 'undefined' && DossierStore.beliefs) {
          // A resumed mission keeps its seed id. A fresh answer appends a new goal.
          const goalsNow = DossierStore.beliefs('goals') || [];
          const newest = missionId ? goalsNow.find(g => g.id === missionId) : goalsNow[goalsNow.length - 1];
          const head = s => String(s || '').trim().slice(0, 40);
          const missionBelief = (newest && newest.text && head(newest.text) === head(purposeT)) ? newest : null;
          if (missionBelief) pathPending = Promise.resolve(GoalStore.proposeDecomposition(missionBelief)).catch(() => null);
        }
        if (commit) commit({ purpose: purposeT });
        purposeSaid = purposeT;
        note({step:1, task:firstTask});
        // Profile suggestions follow the confirmed or corrected mission.
        if (typeof ProfileStore !== 'undefined' && typeof Classify !== 'undefined') ProfileStore.seed(Classify.getTag(purposeT));
        bumpTruth();
        // The mission write has its own ink receipt. Move on without a second confirmation.
        if (!running) return;
        purposeDone = true;
      }
    }
    if (!purposeDone) {
      fileTalk();
      const own = await askStep(fallbackPurposeStep());   // the classic mission question — required, unless they already have one
      if (!running || later && !own.text) return;
    }
    await afterMission(postureStep, pathPending);
  }

  // WHAT A MISSION OPENS, one question at a time. Setup reopened here goes on from the first one still unanswered.
  async function afterMission(postureStep, pathPending) {
    // B9. THE CADENCE — unchanged scripted beat.
    if (postureStep && talk.step < 2) {
      stage('AUTONOMY', 'While you are away');
      await askStep(postureStep);
      if (!running) return;
    }

    // B10. THE FIRST PATH — the mission drafted above, offered as ordered steps to confirm or edit.
    if (pathPending) {
      await offerFirstPath(pathPending);
      if (!running) return;
    }

    // B11. THE GOAL, IN YOUR OWN WORDS — the one goal every quest steers toward (added beat; every question above stays).
    if (purposeSaid && purposeSaid !== EXPLORING && talk.step < 3) await offerGoal();
  }

  async function startQuestions() {
    if (typeof Dialogue === 'undefined') return finish();   // panel missing → don't strand the ceremony
    Dialogue.open({ name: NAME, meeting: true });
    stage('GET ACQUAINTED', specialty ? 'Your new crew member' : 'Your direction');
    beatN = 0;
    if (specialty) { beatTotal = Math.max(1, steps.length); await runSteps(steps); }
    else { beatTotal = 6; await runLeadMeeting(); }   // pain, its follow-up, ambition, its follow-up, purpose, cadence
    if (!running) return;
    // Carry the selected proposal into an editable handoff; starting happens there, once.
    const { task: firstTask, grabbed: grabbedMove } = !specialty && talk || {};
    if ((firstTask || grabbedMove) && typeof PitchStore !== 'undefined' && PitchStore.armFirstMove) PitchStore.armFirstMove(firstTask || grabbedMove);
    if (!specialty && role === 'orchestrator') { await pickStation(); if (!running) return; }
    // Only after the last response, dissolve into the working desk. Capture
    // the entire old scene before the stage takes its normal grid dimensions.
    const root = typeof document !== 'undefined' && document.documentElement;
    if (root && document.querySelector('#screen-game.wake-meeting') &&
        typeof document.startViewTransition === 'function' && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      root.classList.add('wake-return');
      const reveal = document.startViewTransition(() => { if (running) finish(); });
      reveal.ready.catch(() => {});   // a window that is not on screen skips the fade: the desk is there, nothing failed
      reveal.finished.finally(() => root.classList.remove('wake-return'));
    } else finish();
  }

  /* CHOOSE YOUR STATION (2026-09-28): the lead's last question, asked while the room is still dark so the dawn reveals
     the station they chose. The recommendation reads the purpose they just gave (StationTemplates.recommend: the five
     purpose chips map one to one onto the five work presets); no clear match recommends one room, never a guess. It
     is offered only over the untouched starter room (stations.fresh()), so a resumed briefing after a pick, or any
     station already built, never has its floor swapped. A deferred interview (offerDeferred) never reaches it. Every
     question stays: this ADDS a beat. The app's seam (opts.stations) builds the preset through the same
     StationTemplates.build + replaceLayout path Build mode's Presets use. */
  const titleCase = s => String(s || '').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
  async function pickStation() {
    const S = stationsApi;
    if (!S || typeof S.fresh !== 'function' || !S.fresh() || typeof Dialogue === 'undefined') return;
    const works = (S.catalog() || []).filter(c => c && c.group === 'work');
    if (!works.length) return;
    const recId = purposeSaid && purposeSaid !== EXPLORING && S.recommend ? S.recommend(purposeSaid) : null, rec = works.find(c => c.id === recId) || null;
    const ordered = rec ? [rec].concat(works.filter(c => c !== rec)) : works;
    // on the quick path the station is its counted last question, so it keeps that stage's name ("GET ACQUAINTED · 3 of 3"):
    // a switch to YOUR STATION read as step 3 of a three-step YOUR STATION run (P31 polish)
    stage(quickTotal ? 'GET ACQUAINTED' : 'YOUR STATION', (quickTotal ? (++quickN) + ' of ' + quickTotal + ' · ' : '') + 'Where the work happens');
    const ask = 'last question: which station feels right? '
      + (rec ? 'i’d try the ' + rec.name.toLowerCase() + '. ' + rec.pitch + '.'
             : 'you can change it later.');
    const res = await Dialogue.node({
      lines: [seg(ask, 46, 0)],
      // each choice names its kind of work in the purpose question's own words ("Software Studio — Code & build")
      options: ordered.map(c => ({ label: titleCase(c.name) + (c.purposeLabel ? ' — ' + c.purposeLabel : '') + (c === rec ? ' (recommended)' : ''), value: c.id }))
        .concat([{ label: 'Start with one room', value: 'default' }])
    });
    if (!running) return;
    const id = res && !res.skip ? String(res.value || '') : '';
    const pick = works.find(c => c.id === id);
    if (!pick) { await Dialogue.say([seg('one room it is. you can pick a station any time in BUILD MODE › Presets.', 44, 360)]); return; }
    let r = null;
    try { r = S.apply(pick.id); } catch (_) { r = null; }
    if (!running) return;
    await Dialogue.say([seg(r && r.ok
      ? 'done. the ' + pick.name.toLowerCase() + ' is built, and its line is waiting for a crew: open WORK and pick the WORKFLOW to assign each step.'
      : 'i couldn’t build that station here, so we’ll keep one room. you can try again in BUILD MODE › Presets.', 44, 360)]);
  }

  // DAWN — the pull-back reveals its whole world, the light blooms, and it speaks its first WHOLE sentences
  // (in the dialogue panel), then HANDS OFF to the tutorial in that same panel — no rhetorical self-answer.
  function finish() {
    running = false;
    if (World.endAwakening) World.endAwakening();      // dissolve the interview while the agent holds your gaze
    if (World.camPullBack) World.camPullBack();
    if (typeof WakeSound !== 'undefined') WakeSound.reply('dawn');
    AU.steady(1);
    setTimeout(() => AU.stop(), 2800);                 // let the swell + steady heartbeat ride the dawn, then tear down
    Chat.endInterview();
    if (notifyFn) notifyFn(NAME + (purposeSaid && purposeSaid !== EXPLORING ? ' is awake — and it knows why.' : ' is awake.'), 'good');
    closeTalk();   // doneCb saves
    if (doneCb) doneCb();
    closeOut();
  }
  // the closing monologue + the handoff, paced one short beat at a time in the panel (the anti-wall-of-text
  // move). The panel STAYS OPEN: taughtCb() runs Tutorial.firstCommand, which opens the next choice node right
  // here — the awakening flows straight into the tour with no seam. No "where do we begin?" self-answer.
  async function closeOut() {
    if (typeof Dialogue === 'undefined') { if (World.releaseAwakening) World.releaseAwakening(); if (taughtCb) taughtCb(); return; }
    Dialogue.open({ name: NAME, meeting: true });
    // ONE header for the hand-off (org P31): the first-task review that follows (PitchStore.offerHandoff) carries the same
    // stage, so the panel never flips READY TO BEGIN → YOUR FIRST TASK between two back-to-back beats.
    stage('YOUR FIRST TASK', 'From getting acquainted to working together');
    const readyLine = role === 'orchestrator'
      ? 'i’m ready. you can change my setup in your dossier.'
      : 'i’m ' + NAME + '. ready for my first assignment. you can change my setup in the agent dossier.';
    await Dialogue.say([seg(readyLine, 46, 0)]);
    if (connectionFailed) {
      await Dialogue.say([seg('the model connection failed during setup. check SETTINGS › AI & MODELS before starting a task; your saved setup is still here.', 46, 0)]);
    }
    if (World.releaseAwakening) World.releaseAwakening();   // hand the agent back to its own autonomous life
    if (taughtCb) taughtCb();                               // → Tutorial.firstCommand opens the tour IN THIS PANEL
  }

  // safety teardown if the awakening is abandoned (e.g. DISCONNECT mid-ceremony) — never leak audio or a freeze.
  function stop() {
    AU.stop();
    running = false;
    if (typeof Dialogue !== 'undefined' && Dialogue.isOpen && Dialogue.isOpen()) Dialogue.close();
    if (World.releaseAwakening) World.releaseAwakening();
    if (typeof Chat !== 'undefined' && Chat.endInterview) Chat.endInterview();
  }

  function isRunning() { return running; }

  /* ==== S5 — THE DEFERRED INTERVIEW (plan §8) ====
     A keyless wake banked an IOU (setDeferred, above). The first session that boots with a LIVE brain
     offers to pay it: one gentle COMMS nudge — accept runs the full guided-discovery meeting (the same
     runLeadMeeting the awakening uses, minus the birth theatre), decline hands the gap to hunt mode.
     ONE-SHOT: the flag is spent on OFFER (never a nag loop); reEnable lives in re-running onboarding.
     THE INTERVIEW ITSELF IS AN OFFER (comms-owner arbiter, review 10-27). It runs on a RETURNING station, mid-game, so it opens as
     an offer like the First Pitch: the panel ends above the message box, and when the Commander picks a conversation, sends a turn
     or an ask reaches them it steps aside, unanswered — the meeting stands down (as stop() makes it) and the IOU is re-armed, so a
     later boot offers it again. Esc is its "not now": the Commander left it, so the IOU stays spent. Answers already given are kept.
     Before this it opened as the awakening's ceremony and held all three over COMMS (the gh#158 shape). */
  const DEFER_KEY = 'starnet.interview.deferred.v1';
  function setDeferred() { try { localStorage.setItem(DEFER_KEY, '1'); } catch (_) {} }
  function deferredPending() { try { return localStorage.getItem(DEFER_KEY) === '1'; } catch (_) { return false; } }
  function clearDeferred() { try { localStorage.removeItem(DEFER_KEY); } catch (_) {} }

  // opts mirror start(): { name, docs, commit, getSystem, persona, notify }. Returns true iff the offer showed.
  function offerDeferred(opts) {
    if (running) return false;
    if (!deferredPending()) return false;
    if (!brainReady()) return false;                                    // still no wire — the IOU keeps waiting
    if (typeof Chat === 'undefined' || !Chat.nudge) return false;
    if (Chat.isBusy && Chat.isBusy()) return false;
    if (typeof Dialogue !== 'undefined' && Dialogue.isOpen && Dialogue.isOpen()) return false;
    opts = opts || {};
    clearDeferred();                                                    // spent on OFFER — declining is answering
    Chat.nudge('Want to add more context to your work profile? We can talk through your work and goals, or keep learning through tasks.', [
      { label: 'do it now', value: 'go' },
      { label: 'not now', value: 'no', skip: true }
    ], async item => {
      if (!item || item.value !== 'go') return;                         // declined → hunt mode owns the gap
      if (running || typeof Dialogue === 'undefined') return;
      try {
        connectionFailed = false; commit = opts.commit || commit;
        notifyFn = opts.notify || notifyFn; getSystem = opts.getSystem || getSystem; docs = opts.docs || null; filed = false; save = opts.save || null;
        NAME = opts.name || NAME;
        agyLead = typeof Harness !== 'undefined' && !!Harness.getProv && Harness.getProv() === 'antigravity';
        specialty = null; role = 'orchestrator';
        steps = buildSteps(); i = 0; beatN = 0; beatTotal = 9; running = true;
        let left = false;
        const leaveInterview = rearm => {
          if (left) return; left = true;
          running = false;                 // the meeting stands down at its next running check, as stop() makes it
          if (rearm) setDeferred();        // stepped aside unanswered: the IOU stands for a later boot
          try { if (Dialogue.isOpen()) Dialogue.close(); } catch (_) {}
        };
        Dialogue.open({ name: NAME, meeting: true, offer: { notNow: () => leaveInterview(false), stepAside: () => leaveInterview(true) } });
        await runLeadMeeting({ interviewOnly: true });
        if (running && Dialogue.isOpen()) Dialogue.close();
        if (turns.length) fileAnswers();   // reads them back: the line below is said of what is there
        if (running && notifyFn && turns.length) notifyFn(filed ? 'you can review your answers in your dossier.' : 'your answers could not be saved to your dossier.', filed ? 'good' : 'bad');
      } catch (_) {
        try { if (Dialogue.isOpen && Dialogue.isOpen()) Dialogue.close(); } catch (__) {}
      } finally {
        running = false;
      }
    });
    return true;
  }

  return { start, stop, isRunning, offerDeferred, _deferredPending: deferredPending };
})();
