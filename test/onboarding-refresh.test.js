'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '../frontend/app/onboarding.js'), 'utf8');
async function quickRun(answers, stopAt, wake = false, mind = null, receipts = [], extra = {}) {
  const timers = new Map(), prompts = [], stages = [], writes = [], postures = [], beliefs = [], said = [];
  let timerId = 0, done = 0, taught = 0, context;
  const storage = new Map(), calls = [];
  context = vm.createContext({
    console, Promise, Math,
    setTimeout(fn) { const id = ++timerId; timers.set(id, fn); return id; },
    clearTimeout(id) { timers.delete(id); },
    localStorage: { setItem(k,v) { storage.set(k,v); }, getItem(k) { return storage.get(k) || null; }, removeItem(k) { storage.delete(k); } },
    World: {},
    Chat: { typeLine(lines, cb) { cb(); }, beginInterview() {}, endInterview() {} },
    WakeMind: require('../frontend/app/wakemind.js'),
    Dossier: require('../frontend/app/dossier.js'),
    Interview: require('../frontend/app/interview.js'),
    Harness: { configured() { return !!mind; }, chat(request) { calls.push(request.messages[0].content); return Promise.resolve(mind(request.messages[0].content)); } },
    Dialogue: {
      open() {}, close() {}, isOpen() { return false; },
      setStage(title, detail) { stages.push([title, detail]); },
      say(segs) { said.push((segs || []).map(x => x && x.text).join(' ')); return Promise.resolve(); },
      node(cfg) {
        prompts.push(cfg);
        if (prompts.length === stopAt) vm.runInContext('Onboarding.stop()', context);
        const answer=answers.shift();
        return Promise.resolve(typeof answer==='function'?answer(cfg):answer || { value:'',skip:true });
      }
    },
    DossierStore: { upsert(...args) { beliefs.push(args); } },
    AutonomyStore: { async applyPreset(value) { postures.push(value); return receipts.shift() || { ok: true }; } },
    opts: { name:'NOVA', wake, agy:!!extra.agy, docs:{}, stations: extra.stations || null, commit(patch) { writes.push(patch); }, done() { done++; }, taught() { taught++; } },
    ...extra
  });
  vm.runInContext(source, context);
  if (extra.deferred) {
    storage.set('starnet.interview.deferred.v1', '1');
    context.Chat.nudge = (text, options, accept) => accept({value:'go'});
    assert(vm.runInContext('Onboarding.offerDeferred(opts)', context));
  } else vm.runInContext('Onboarding.start(opts)', context);
  for (let turn=0; turn<180; turn++) {
    const pending = [...timers]; timers.clear();
    for (const [, fn] of pending) fn();
    await Promise.resolve(); await Promise.resolve();
    if (taught || stopAt && prompts.length >= stopAt) break;
  }
  vm.runInContext('Onboarding.stop()', context);
  return { prompts, stages, writes, postures, beliefs, done, taught, storage, calls, said };
}
(async () => {
  const result = await quickRun([{value:'quick'}, {value:'Help me prepare weekly client updates.'}, {value:'wait'}]);
  assert.equal(result.prompts.length, 3, 'one pace choice followed by exactly two setup questions');
  assert.equal(result.writes[0].purpose, 'Help me prepare weekly client updates.');
  assert.deepEqual(result.postures, ['wait']);
  // quick setup never invents a profile: the ONE belief it writes is the mission they typed, in their words, as a stated
  // goal (41b2d015 review — a typed mission that only reached purpose.md stayed a seed and never grounded their posture)
  assert.deepEqual(JSON.parse(JSON.stringify(result.beliefs)), [['goals', { text: 'Help me prepare weekly client updates.', source: 'onboarding', weight: 'stated' }, {purposeAnswer:true}]], 'quick setup must not invent a personal profile; it files only the typed mission, as stated');
  const chip = await quickRun([{value:'quick'}, {value:'Help me write, debug, and ship software.', label:'Code & build'}, {value:'wait'}]);
  assert.equal(chip.writes[0].purpose, 'Help me write, debug, and ship software.');
  assert.deepEqual(chip.beliefs, [], 'a tapped purpose chip files nothing: its canned line is the station’s wording (purpose.md alone, a seed)');
  assert.equal(result.done, 1); assert.equal(result.taught, 1);
  assert(result.stages.some(([,detail]) => detail.startsWith('1 of 2')));
  assert(result.stages.some(([,detail]) => detail.startsWith('2 of 2')));
  assert(result.storage.has('starnet.interview.deferred.v1'), 'deeper profile stays available later');
  // org P31: the quick label counts what it really asks — no station pick on offer here, so two questions — and only it
  // carries a count: the talks step up (short, then in depth) instead of a second "three" that read no longer than quick
  assert.deepEqual(Array.from(result.prompts[0].options, o => o.label),
    ['Quick setup — two questions', 'A short conversation — your work and goals', 'Let’s talk it through — your goals, in depth']);
  assert(/start with two setup questions/.test(result.prompts[0].lines[0].text), 'the greeting counts the same two');
  // a fresh starter room offers the lead's station pick, so the quick path is THREE questions, numbered 1-3 of 3
  const stations = { fresh: () => true, recommend: () => 'studio', apply: () => ({ ok: true }),
    catalog: () => [{ id: 'studio', name: 'SOFTWARE STUDIO', group: 'work', pitch: 'code and build', purposeLabel: 'Code & build' }] };
  const three = await quickRun([{value:'quick'}, {value:'Help me build software.'}, {value:'wait'}, {value:'studio'}], null, false, null, [], { stations });
  assert.equal(three.prompts[0].options[0].label, 'Quick setup — three questions');
  assert(/start with three setup questions/.test(three.prompts[0].lines[0].text), 'the greeting says three');
  assert.equal(three.prompts.length, 4, 'pace choice + three setup questions');
  assert.deepEqual(three.stages.map(([, d]) => d).filter(d => / of \d/.test(d)),
    ['1 of 3 · Your direction', '2 of 3 · While you are away', '3 of 3 · Where the work happens']);
  assert.deepEqual([...new Set(three.stages.filter(([, d]) => / of \d/.test(d)).map(([t]) => t))], ['GET ACQUAINTED'],
    'all three counted questions sit under one stage name, the station pick included');
  assert(/^last question: which station/.test(three.prompts[3].lines[0].text), 'the station ask is the last question, not "one more"');
  assert.equal(three.taught, 1);
  const retried = await quickRun([{value:'quick'}, {value:'Help me build software.'}, {value:'wait'}, {value:'wait'}], null, false, null, [{ok:false,error:'Save refused'}, {ok:true}]);
  assert.equal(retried.prompts.length, 4, 'a refused posture save repeats the question before completing setup');
  assert.deepEqual(retried.postures, ['wait', 'wait'], 'retry uses the confirmed writer again');
  assert.equal(retried.done, 1, 'setup completes only after a confirmed retry');
  assert.equal(retried.taught, 1, 'a refused save does not duplicate tutorial handoff');
  const fresh = await quickRun([{value:'quick'}, {value:'Help me build software.'}, {value:'wait'}], null, true);
  assert.equal(fresh.done, 1, 'fresh awakening reaches setup completion');
  assert.equal(fresh.taught, 1, 'fresh awakening hands off once');
  for (const reduced of [false, true]) {
    const document = {documentElement:{}, querySelector:()=>({})};
    if (reduced) document.startViewTransition = () => assert.fail('reduced motion bypasses the dissolve');
    const fallback = await quickRun([{value:'quick'}, {value:'Just exploring'}, {value:'wait'}],
      null, true, null, [], {document, matchMedia:()=>({matches:reduced})});
    assert.equal(fallback.taught, 1, 'older browsers and reduced motion both reach the first task');
  }
  let held = false;
  const silent = await quickRun([{value:'quick'}, {value:'Build a prototype.'}, {value:'wait'}], null, true,
    () => { throw Error('unrequested wake monologue'); }, [], {
      World: { playArrival(open, ignite) { held = true; ignite(); open(); return true; } },
      Chat: { beginInterview() {}, endInterview() {}, typeLine() { throw Error('speech before the first question'); } }
    });
  assert(held && silent.taught === 1 && !silent.calls.length, 'silent wake leads directly into setup with no generation');
  // the question they answered comes back with their words in it, and they choose to go on without the model (0.17 review B4)
  const interrupted = await quickRun([{value:'deep'}, {value:'Make a puzzle.'}, cfg => {
    assert.deepEqual([cfg.lines[0].text, cfg.customValue], ['what made you want to set up an agent?', 'Make a puzzle.']);
    return {skip:true};
  }, {value:'Build a puzzle game.'}, {value:'wait'}], null, true, () => ({error:'Connection lost'}));
  assert.equal(interrupted.calls.length, 1, 'a dropped model connection does not queue more model requests');
  assert.deepEqual(interrupted.writes.map(w => w.context || w.purpose), ['Make a puzzle.', 'Build a puzzle game.'], 'the answer is kept beside the mission they chose');
  assert(interrupted.storage.has('starnet.interview.deferred.v1'));
  assert(interrupted.said.some(line => line.includes('SETTINGS › AI & MODELS')));
  assert.equal(interrupted.taught, 1);
  const offline = await quickRun([{value:'deep'}, {value:'Help me write.'}, {value:'wait'}]);
  assert.equal(offline.prompts.length, 3, 'offline interview falls back to purpose and posture without pretending to learn');
  assert.equal(offline.taught, 1);
  const skipped = await quickRun([{value:'quick'}, {value:'Research hard questions.'}, {value:'',skip:true}]);
  assert.deepEqual(skipped.postures, [], 'decide later preserves the existing autonomy settings');
  assert.equal(skipped.taught, 1);
  const stopped = await quickRun([{value:'quick'}, {value:'Should never be written'}], 2);
  assert.equal(stopped.writes.length, 0, 'abandoning a question does not commit its late answer');
  assert.equal(stopped.taught, 0, 'abandoned setup cannot open the tutorial');
  const mind = directive => ({ text: directive.includes('THE READ')
    ? 'READ: you want help choosing the next feature.\nPURPOSE: Help choose and build useful features.\nSTACK: NONE'
    : directive.includes('THE TUESDAY')
      ? 'ACK: let’s find a useful place to start.\nASK: which project would you like to make progress on?'
      : '' });
  const live = await quickRun([
    {value:'loose'}, {value:'I want help deciding what to build.'},
    {value:'My station onboarding.'}, {value:'yes'}, {value:'wait'}
  ], null, false, mind);
  assert.equal(live.prompts[1].lines[0].text, 'what made you want to set up an agent?');
  assert.equal(live.prompts[1].customFirst, true, 'typing is available immediately');
  assert.equal(live.prompts[2].lines[0].text, 'which project would you like to make progress on?');
  assert.equal(live.prompts[2].leadIn, 'let’s find a useful place to start.', 'the acknowledgement stays with the specific question');
  assert(!live.beliefs.some(([dim]) => dim === 'identity'), 'a pace choice never becomes a personal fact');
  const read = live.prompts.find(p => p.mission);
  assert.equal(read.leadIn, 'you want help choosing the next feature.');
  assert.equal(read.mission, live.writes.find(w => w.purpose).purpose, 'the mission on the confirmation is the exact saved text');
  const correction = await quickRun([
    {value:'loose'}, {value:'Make a small game.'}, {value:'adjust'}, {value:'Build a maze.'}, {value:'wait'}
  ], null, false, d => d.includes('THE READ')
    ? {text:'READ: a shooter.\nPURPOSE: Build a shooter.\nSTACK: Uses Unity\nBELIEF style: Likes shooters.'}
    : {text:'ACK: a game.\nASK: NONE'});
  assert.equal(correction.prompts.find(p => p.customValue).customValue, 'Build a shooter.');
  assert.equal(correction.writes.find(w => w.purpose).purpose, 'Build a maze.');
  assert(!correction.beliefs.some(([dim]) => dim === 'style' || dim === 'stack'), 'rejected read never files guesses');
  assert.equal(live.prompts.filter(p => p.lines[0].text === 'which project would you like to make progress on?').length, 1, 'short path enforces budget even if model keeps asking');
  assert(live.writes.some(w => w.context && w.context.includes('My station onboarding.')), 'exact follow-up survives in context');
  assert(live.calls.some(c => c.includes('My station onboarding.')), 'next model turn sees prior answers');
  assert(!live.beliefs.some(([dim]) => dim === 'pain'), 'reason for creating an agent is not filed as pain');
  assert.equal(live.taught, 1);
  const explore = await quickRun([{value:'loose'}, {help:true}, {value:'I want to learn animation.', custom:true}, {value:'yes'}, {value:'wait'}], null, false,
    d=>d.includes('SHOW AN EXAMPLE')?{text:'SKILL: story\nRESULT: A new light appeared.'}:mind(d));
  assert(explore.calls.some(c => c.includes('SHOW AN EXAMPLE')), 'help action reaches model as a request for guidance');
  assert(!explore.writes.some(w => w.context === 'Help me figure that out'), 'help action is never saved as a personal fact');
  const early = await quickRun([{value:'loose'}, {value:'Teach me animation.'}, {value:'yes'}, {value:'wait'}], null, false,
    d => d.includes('THE TUESDAY') ? {text:'ACK: animation.\nASK: NONE'} : mind(d));
  assert.equal(early.prompts.length, 4, 'ASK NONE skips unnecessary follow-ups');
  const repeated = await quickRun([{value:'deep'}, {value:'Build a game.'}, {value:'A puzzle game.'}, {value:'yes'}, {value:'wait'}], null, false, mind);
  assert.equal(repeated.prompts.filter(p => p.lines[0].text === 'which project would you like to make progress on?').length, 1, 'repeated generated questions are suppressed');
  let nextQuestion = 0;
  const deep = await quickRun([{value:'deep'}, {value:'Build a game.'}, {value:'Browser.'}, {value:'Puzzles.'}, {value:'A playable prototype.'}, {value:'yes'}, {value:'wait'}], null, false,
    d => d.includes('THE TUESDAY') ? {text:'ACK: noted.\nASK: question ' + (++nextQuestion) + '?'} : mind(d));
  assert.equal(deep.prompts.filter(p => /^question \d/.test(p.lines[0].text)).length, 3, 'deep path cannot exceed three follow-ups');
  assert(deep.calls.some(c => c.includes('A playable prototype.')), 'final answer reaches the synthesis');
  /* USER-STUDY LOOP — the confirmed mission is drafted into steps while the cadence beat is asked, then offered. */
  const pathRun = async (pathAnswer, enabled, readAnswers, more, tail) => {
    const confirmed = [], declined = [], proposedFor = [];
    const mission = 'Help choose and build useful features.';
    // a REAL-shaped dossier: upsert appends + trims + caps at 280, and an OLDER identical belief already exists
    const goals = [{ id: 'cd_old', text: mission }];
    const extra = {
      Goals: require('../frontend/app/goals.js'),
      DossierStore: { upsert(dim, b) { if (dim === 'goals') goals.push({ id: 'cd_' + (goals.length + 1), text: String(b.text).trim().slice(0, 280), weight: b.weight }); }, beliefs: dim => dim === 'goals' ? goals.slice() : [] },
      AutonomyStore: { async applyPreset() { return { ok: true }; }, summary: () => ({ enabled }) },
      GoalStore: {
        proposeDecomposition: async b => { proposedFor.push(b && b.id); return { belief: b, texts: ['Shortlist three features', 'Prototype the best one', 'Ship it to five users'] }; },
        confirm: (b, texts) => { confirmed.push([b.id, texts]); return { id: 'g1' }; },
        declineDecomposition: b => declined.push(b.id),
        activeGoal: () => confirmed.length ? { id: 'g1' } : null
      },
      ...(more || {})
    };
    const r = await quickRun([{value:'loose'}, {value:'I want help deciding what to build.'}, {value:'My station onboarding.'}].concat(readAnswers || [{value:'yes'}], [{value:'suggest'}, pathAnswer], tail || []), null, false, mind, [], extra);
    return Object.assign(r, { confirmed, declined, proposedFor, goals });
  };
  const yes = await pathRun({ value: 'confirm' }, true);
  assert.deepEqual(yes.proposedFor, [yes.goals[yes.goals.length - 1].id], 'the belief this meeting just wrote (not an older identical one) is drafted into steps');
  assert.notEqual(yes.proposedFor[0], 'cd_old');
  const pathPrompt = yes.prompts.find(p => p.customLabel === 'edit the steps');
  assert.ok(pathPrompt, 'the path is offered in the meeting with an edit option');
  assert.ok(yes.prompts.indexOf(pathPrompt) > yes.prompts.findIndex(p => (p.options || []).some(o => o.value === 'suggest')), 'the path comes after the cadence beat');
  assert.deepEqual(yes.confirmed, [[yes.proposedFor[0], ['Shortlist three features', 'Prototype the best one', 'Ship it to five users']]], 'confirm persists the drafted path');
  assert.ok(yes.said.some(t => /line up quests for the first step/.test(t)), 'at propose or above it says quests will be lined up');
  assert.equal(yes.taught, 1, 'the meeting still hands off to the tutorial once');
  const edited = await pathRun({ custom: true, value: 'Talk to users; Pick one feature; Ship it' }, false);
  assert.deepEqual(edited.confirmed[0][1], ['Talk to users', 'Pick one feature', 'Ship it'], 'an edited path is what gets saved');
  assert.ok(edited.said.some(t => /start the first step whenever you’re ready/.test(t)) && !edited.said.some(t => /line up quests/.test(t)), 'at wait it never promises quests it will not plan');
  const no = await pathRun({ value: 'other', skip: true }, true);
  assert.deepEqual([no.confirmed.length, no.declined], [0, [no.proposedFor[0]]], 'not now saves nothing and records the decline (re-offers only on change)');
  const longMission = 'Build and launch a local-first newsletter platform for indie game developers ' + 'with weekly issues, reader surveys, and a sponsorship pipeline '.repeat(6);
  const long = await pathRun({ value: 'confirm' }, true, [{ value: 'adjust' }, { value: longMission }]);
  assert.ok(longMission.length > 280, 'precondition: the mission is longer than a belief can hold');
  assert.equal(long.confirmed.length, 1, 'a mission longer than 280 chars (the dossier caps it) still gets its path offered and saved');
  /* THE GOAL, IN YOUR OWN WORDS (quest plan Phase 2, 2026-11-23): a meeting that ends with no confirmed path ends on the
     goal itself — editable text prefilled with what they said, saved as the one goal record — and a confirmed path asks nothing. */
  const savedGoals = [];
  const QRS = { QuestRefreshStore: { async setGoal(t) { savedGoals.push(t); return { ok: true, started: true }; } } };
  const own = await pathRun({ value: 'other', skip: true }, true, null, QRS, [{ custom: true, value: 'Ship one feature five users love' }]);
  const goalPrompt = own.prompts.find(p => p.submitLabel === 'That’s my goal →');
  assert.ok(goalPrompt, 'with no confirmed path the meeting ends on the goal');
  assert.equal(goalPrompt.customFirst, true, 'as editable text, never a yes/no');
  assert.equal(goalPrompt.customValue, 'Help choose and build useful features.', 'prefilled with the mission they just confirmed');
  assert.deepEqual(savedGoals, ['Ship one feature five users love'], 'their own words are what gets saved');
  assert.ok(own.said.some(t => /started planning your first quests/.test(t)), 'and it says planning started only because the station said so');
  assert.equal(own.taught, 1, 'the meeting still hands off once');
  savedGoals.length = 0;
  const pathed = await pathRun({ value: 'confirm' }, true, null, QRS);
  assert.ok(!pathed.prompts.some(p => p.submitLabel === 'That’s my goal →') && !savedGoals.length, 'a confirmed path already is the goal: nothing more is asked');
  const later = await pathRun({ value: 'other', skip: true }, true, null, QRS, [{ value: '', skip: true }]);
  const pass = await pathRun({ value: 'other', skip: true }, true, [{value:'adjust'}, {value:'no'}, {value:'skip'}, {value:'Finish my puzzle game.'}], QRS, [{value:'Skip!'}]);
  assert.equal(pass.writes.find(w => w.purpose).purpose, 'Finish my puzzle game.');
  const keep = await pathRun({value:'confirm'}, true, [{value:'adjust'}, {value:'keep',skip:true}]);
  assert.equal(keep.writes.find(w => w.purpose).purpose, 'Help choose and build useful features.');
  assert.deepEqual(savedGoals, [], 'a typed skip cannot start quest planning');
  assert.ok(!savedGoals.length && later.said.some(t => /set it any time in QUESTS/.test(t)), 'not now saves nothing and says where to set it');
  const noGoalStore = await quickRun([{value:'loose'}, {value:'I want help deciding what to build.'}, {value:'My station onboarding.'}, {value:'yes'}, {value:'wait'}], null, false, mind);
  assert.ok(!noGoalStore.prompts.some(p => p.customLabel === 'edit the steps'), 'without a goal store the meeting is unchanged');
  // Help, uncertainty and a deliberate skip have different consequences.
  const noIdea = [{value:'idk'},{value:'I don’t know yet.'},{value:"I’m not too sure yet"},{value:'No idea!'}];
  for (const opening of noIdea) {
    const unsure = await quickRun([{value:'loose'}, opening, {skip:true},{value:'wait'}],null,false,
      d=>({text:d.includes('THE READ')?'READ: you run a store.\nPURPOSE: Run the store.\nFIRST_TASK: Order supplies.':'ACK: we can start small.\nASK: NONE'}));
    assert(unsure.prompts[2].starters?.length,'standalone uncertainty offers concrete directions');
    assert.equal(unsure.calls.length,0,'no model interpretation of a bare idk or a skip');
    assert(!unsure.writes.some(p=>p.context),'uncertainty and skips never enter personal context');
    assert(unsure.writes.some(p=>p.purpose?.includes('discover what is useful')));
    assert(unsure.beliefs.every(([,b])=>b.weight==='seed'),'no evidence of intent from a request for help');
    assert(!unsure.prompts.some(p=>p.draft));
  }
  const mixed='I don’t know how to get my game in front of players.';
  const named=await quickRun([{value:'loose'},{value:mixed},{skip:true},{value:'yes'},{value:'wait'}],null,false,mind);
  assert(named.writes.some(p=>p.context===mixed),'uncertainty within a substantive answer is preserved');
  // a typed "idk" is not the explore choice: the question is asked again, and only that choice means exploring (0.17 review B5)
  const justLooking=await quickRun([{value:'quick'},{value:'idk',custom:true},cfg=>cfg.options.find(o=>o.label==='Just exploring'),{value:'wait'}]);
  assert.equal(justLooking.prompts.length,4);
  assert.equal(justLooking.prompts[2].lines[0].text,justLooking.prompts[1].lines[0].text);
  assert(!justLooking.beliefs.length && justLooking.writes[0].purpose.includes('discover'));
  const skip=await quickRun([{value:'loose'},{skip:true},{value:'yes'},{value:'wait'}],null,false,mind);
  assert(!skip.calls.some(c=>c.includes('THE TUESDAY')),'a skip is not a request for help');
  const moves=[];
  const review={PitchStore:{armFirstMove:m=>moves.push(m)}};
  const example=await quickRun([{value:'guide'},cfg=>({sample:cfg.starters[1]}),{value:'wait'}],null,false,mind,[],review);
  assert.equal(example.calls.length,0,'samples require no model call');
  assert.equal(example.beliefs.length,0);
  assert(!example.writes.some(p=>p.context));
  assert.deepEqual(moves,[example.prompts[1].starters[1].sample],'only the chosen example is prepared for review');
  const proposal='Make a list of three screen readers to test with.';
  const propose=d=>({text:d.includes('THE READ')
    ? 'READ: you want an accessible menu.\nPURPOSE: Make an accessible game.\nFIRST_TASK: '+proposal
    : 'ACK: that changes how we test.\nASK: which part is hardest to use?\nHINT: One screen is enough.\nBELIEF style: Likes dense menus.'});
  const throughRead=[{value:'guide'},{value:'My game.',question:'what do you want to make?'},{value:'menus'}];
  const withDraft=await quickRun([...throughRead,{value:'draft'},{value:'wait'}],null,false,propose,[],review);
  assert.equal(withDraft.prompts[2].previous,'My game.');
  assert.equal(withDraft.prompts[2].customPlaceholder,'One screen is enough.');
  assert.equal(withDraft.calls.length,2,'no extra model round trip after the last answer');
  assert(withDraft.calls[1].includes('what do you want to make?') && withDraft.calls[1].includes('menus'));
  assert.equal(withDraft.prompts[3].draft,proposal);
  assert.equal(moves[1],proposal);
  const missionOnly=await quickRun([...throughRead,{value:'yes'},{value:'wait'}],null,false,propose,[],review);
  assert.equal(missionOnly.writes.find(p=>p.purpose).purpose,'Make an accessible game.');
  const change=await quickRun([...throughRead,{value:'adjust'},{value:'Use a simple menu.'},{value:'wait'}],null,false,propose,[],review);
  assert(!change.beliefs.some(([dim])=>dim==='style'),'discard early guesses too when the user corrects the read');
  assert.equal(moves.length,2,'neither editing nor accepting the mission alone chooses a task');
  // Discovery is ephemeral even when a provider adds unsolicited facts or goals.
  const trials = ['steps', 'memory', 'check'];
  const unsafe = '\nBELIEF style: Hates planning.\nSTACK: Secret spreadsheets.\nFIRST_TASK: Read my files.';
  const trialMind = d => {
    if (d.includes('SHOW AN EXAMPLE')) {
      return {text:'RESULT: One small example.' + unsafe};
    }
    return {text:'READ: I know your routine.\nPURPOSE: Plan all my days.' + unsafe};
  };
  const skipTrial = {skip:true,value:'later'}, wait = {value:'wait'};
  const typed = value => ({value, custom:true});
  const neutral = 'Help me try small tasks and discover what is useful as we go.';
  const refuseGuess = {
    PitchStore:{armFirstMove:()=>assert.fail('no draft without consent')},
    ProfileStore:{seed:()=>assert.fail('no profile guess')},
    Classify:{getTag:()=>assert.fail('no classifier on a neutral purpose')},
    GoalStore:{proposeDecomposition:()=>assert.fail('no plan from an example')},
    stations:{...stations,recommend:()=>assert.fail('no inferred station')}
  };
  const uncertain = await quickRun([{value:'deep'},typed('I don’t know'),typed('Maybe just feeling less scattered'),
    typed('I keep forgetting little things I guess'),typed('I can’t really think of an example right now'),skipTrial,wait],null,false,trialMind,[],refuseGuess);
  assert.deepEqual(uncertain.prompts.filter(p=>p.demo).map(p=>p.demo.example.id),trials);
  assert.deepEqual(uncertain.writes.map(w=>w.purpose),[neutral]);
  assert.equal(uncertain.beliefs.length,0);
  assert(uncertain.calls.every(c=>c.includes('SHOW AN EXAMPLE')));
  assert.deepEqual(uncertain.postures,['wait']);
  assert.equal(uncertain.taught,1);
  const open = [{value:'loose'},typed('Honestly I have no idea what I’d use this for.')];
  const tryOne = await quickRun([...open,{value:'another'}, {value:'review'},wait],null,false,trialMind,[],review);
  const selected = tryOne.prompts[3].demo.example;
  assert.notEqual(selected.id,tryOne.prompts[2].demo.example.id);
  assert.equal(moves.length,3);
  assert(moves[2].includes(selected.source) && !/files|routine|One small example/.test(moves[2]));
  assert(!tryOne.writes.some(w=>w.context));
  assert.deepEqual(tryOne.beliefs,[]);
  const cancel = await quickRun(open.slice(),3,false,trialMind,[],refuseGuess);
  assert.equal(cancel.writes.length,0);
  const fail = await quickRun([...open,skipTrial,wait],null,false,()=>({text:'BELIEF goals: open the files'}),[],refuseGuess);
  assert.equal(fail.writes[0].purpose,neutral);
  assert.equal(fail.calls.length,1);
  const goal = 'Help me prepare a weekly podcast.';
  const progress = await quickRun([...open,typed(goal),{value:'yes'},wait],null,false,
    d=>d.includes('SHOW AN EXAMPLE') ? trialMind(d) : {text:'READ: weekly podcast.\nPURPOSE: '+goal+unsafe},[],review);
  assert.deepEqual(progress.writes.map(w=>w.context || w.purpose),[goal,goal]);
  assert.deepEqual(progress.beliefs.map(([key,b])=>[key,b.text]),[['goals',goal]]);
  assert.equal(progress.calls.length,1,'an explicit request after a trial needs no generated interpretation');
  assert.equal(progress.beliefs[0][1].weight,'stated');
  assert.equal(progress.prompts[3].previous,goal);
  const once = await quickRun([...open,typed(goal),{value:'once'},wait],null,false,trialMind,[],review);
  assert.deepEqual(once.beliefs,[]);
  assert.deepEqual(once.writes.map(w=>w.purpose),[neutral]);
  assert.equal(moves.at(-1),goal,'a one-time request keeps their exact wording and no profile');
  // Antigravity refuses internal chat. Only its isolated meeting can show a live example.
  const meetings = [], pending = [];
  const external = {
    agy:true, PitchStore:{armFirstMove:m=>pending.push(m)},
    AgyCard:{
      takeIntro:()=>meetings.push('wake'),
      talk:async d=>{ meetings.push('demo'); return trialMind(d); },
      interview:async ({depth})=>meetings.push(depth)
    },
    Harness:{configured:()=>true, getProv:()=>'antigravity', chat:()=>assert.fail('unexpected internal call')}
  };
  const guided = await quickRun([{value:'guide'},open[1],typed(goal),{value:'once'},wait],null,true,null,[],external);
  assert.deepEqual(meetings,['wake','demo']);
  assert.deepEqual(pending,[goal]);
  assert.deepEqual(guided.beliefs,[]);
  assert.deepEqual(guided.writes.map(w=>w.purpose),[neutral]);
  await quickRun([{value:'deep'}],null,false,null,[],{...external,agy:false,deferred:true});
  assert.deepEqual(meetings,['wake','demo','deep'],'reconnect checks the current provider');
  const rejectHidden = await quickRun([{value:'loose'},typed(goal),{value:'yes'},wait],null,false,
    d=>d.includes('THE TUESDAY')?{text:'ACK: sure.\nASK: NONE'+unsafe}:trialMind(d));
  assert.deepEqual(rejectHidden.beliefs.map(([k,b])=>[k,b.text]),[['goals','Plan all my days.']]);
  const decline = await quickRun([{value:'loose'},typed(goal),skipTrial,wait],null,false,
    d=>d.includes('THE TUESDAY')?{text:'ACK: podcast.\nASK: NONE'}:trialMind(d),[],refuseGuess);
  assert.deepEqual(decline.writes.map(w=>w.purpose),[neutral]);
  assert.deepEqual(decline.beliefs,[]);
  const vague = await quickRun([{value:'loose'},typed('Looking to find my feet.'),skipTrial,wait],null,false,
    d=>d.includes('THE TUESDAY')?{text:'EXPLORE: YES'}:trialMind(d),[],refuseGuess);
  assert(vague.prompts[2].demo);
  assert.deepEqual(vague.writes.map(w=>w.purpose),[neutral]);
  console.log('onboarding-refresh: OK (quick setup, exact answers, posture, deferred profile, cancellation, first path)');
})().catch(error => { console.error(error); process.exitCode = 1; });
