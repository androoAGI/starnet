/* node test/goalloop.test.js — the PURE GOAL-LOOP state machine (frontend/app/goalloop.js).

   StarNet's "Ralph loop": set a standing goal, judge after each turn, auto-queue a continuation until the judge
   says done / the budget is spent / a user message preempts / the Commander pauses. Deterministic (injected
   clock). An unclear answer pauses without another work step. */
'use strict';
const A = require('./_assert.js');
const L = require('../frontend/app/goalloop.js');

/* 1. Verdict parsing */

let v = L.parseVerdict('{"verdict":"done","reason":"the file was written"}');
A.eq(v.verdict, 'done', 'clean done verdict parses');
A.eq(v.parseFailed, false, 'a clean reply is not a parse failure');
A.ok(v.reason.indexOf('file was written') >= 0, 'the reason survives');

A.eq(L.parseVerdict('{"verdict":"continue","reason":"more to do"}').verdict, 'continue', 'continue verdict parses');
// legacy {done:<bool>} shape
A.eq(L.parseVerdict('{"done":true,"reason":"ok"}').verdict, 'done', 'legacy done:true → done');
A.eq(L.parseVerdict('{"done":false,"reason":"nope"}').verdict, 'continue', 'legacy done:false → continue');
A.eq(L.parseVerdict('{"done":"yes","reason":"x"}').verdict, 'done', 'legacy string done:"yes" → done');
// a code fence + prose around the object
A.eq(L.parseVerdict('```json\n{"verdict":"done","reason":"y"}\n```').verdict, 'done', 'a fenced verdict parses');
A.eq(L.parseVerdict('Sure! {"verdict":"continue","reason":"z"} hope that helps').verdict, 'continue', 'a verdict embedded in prose parses');
A.eq(L.parseVerdict('{"verdict":"maybe","reason":"?"}').parseFailed, true, 'unknown status is ambiguous');
A.eq(L.parseVerdict('').parseFailed, true, 'empty reply is a parse failure');
A.eq(L.parseVerdict('the goal is definitely complete now').parseFailed, true, 'prose (no JSON) is a parse failure');
A.eq(L.parseVerdict('the goal is definitely complete now').parseFailed, true, 'prose has no decision');
A.eq(L.parseVerdict('{broken json').parseFailed, true, 'malformed JSON is a parse failure');
A.eq(L.parseVerdict(null).parseFailed, true, 'null reply is a parse failure');
A.eq(L.parseVerdict('[1,2,3]').parseFailed, true, 'a JSON array (not an object) is a parse failure');

/* ============================ 2. CREATE + NORMALIZE ============================ */

A.eq(L.create('   '), null, 'an empty/whitespace goal makes no loop');
{
  const exact = L.create('x'.repeat(2000));
  A.eq(exact.goal.length, 2000, 'goal fits at the boundary');
  A.eq(L.create(exact.goal + 'y'), null, 'no silently shortened goal');
  A.eq(L.addSubgoal(exact, 's'.repeat(401)), null, 'no silently shortened criterion');
  A.eq(L.addSubgoal(exact, 's'.repeat(400)), 's'.repeat(400), 'criterion fits at the boundary');
  A.eq(exact.subgoals.length, 1, 'only the complete criterion was saved');
}
let s = L.create('ship the release', { now: 1000 });
A.eq(s.status, 'active', 'a new loop is active');
A.eq(s.turnsUsed, 0, 'starts at 0 turns');
A.eq(s.maxTurns, L.DEFAULT_MAX_TURNS, 'default budget applied');
A.eq(s.createdAt, 1000, 'the injected clock stamps createdAt');
A.eq(L.create('x', { maxTurns: 5 }).maxTurns, 5, 'a custom budget is honored');
A.eq(L.create('x', { maxTurns: -3 }).maxTurns, L.DEFAULT_MAX_TURNS, 'a bad budget falls back to the default');

A.eq(L.normalize(null), null, 'normalize(null) → null');
A.eq(L.normalize({ goal: '' }), null, 'normalize of a goal-less row → null');
let n = L.normalize({ goal: 'g', status: 'bogus', turnsUsed: -4, maxTurns: 0, subgoals: ['a', '', 'b'], parseFails: 2 });
A.eq(n.status, 'active', 'a bad status normalizes to active');
A.eq(n.turnsUsed, 0, 'a negative turnsUsed clamps to 0');
A.eq(n.maxTurns, L.DEFAULT_MAX_TURNS, 'a 0 maxTurns falls back to default');
A.eq(n.subgoals.length, 2, 'blank subgoals are dropped on normalize');

/* ============================ 3. SUBGOALS ============================ */

s = L.create('build a dashboard', { now: 0 });
A.eq(L.addSubgoal(s, 'has a dark mode'), 'has a dark mode', 'addSubgoal returns the cleaned text');
A.eq(s.subgoals.length, 1, 'the subgoal is appended');
A.eq(L.addSubgoal(s, '   '), null, 'a blank subgoal is rejected');
A.ok(L.continuationPrompt(s).indexOf('has a dark mode') >= 0, 'the continuation prompt carries the subgoal');
A.ok(L.judgeUser(s, 'reply').indexOf('has a dark mode') >= 0, 'the judge prompt carries the subgoal');
A.ok(L.judgeUser(s, 'reply').indexOf('concrete evidence') >= 0, 'the subgoal judge prompt demands per-criterion evidence');

/* ============================ 4. THE STATE MACHINE ============================ */

// CONTINUE → queues a continuation, increments the turn, message shows turn N/M + reason
s = L.create('write the report', { now: 0 });
let d = L.evaluate(s, { verdict: 'continue', reason: 'draft only', parseFailed: false }, { now: 10 });
A.eq(d.shouldContinue, true, 'a continue verdict fires the next turn');
A.ok(d.continuation && d.continuation.indexOf('write the report') >= 0, 'the continuation prompt carries the goal');
A.eq(s.turnsUsed, 1, 'the turn counter advanced');
A.ok(d.message.indexOf('turn 1/20') >= 0 && d.message.indexOf('draft only') >= 0, 'the localLine shows turn N/M + the judge reason');

// DONE → stops, status done, no continuation
d = L.evaluate(s, { verdict: 'done', reason: 'report shipped', parseFailed: false }, { now: 20 });
A.eq(d.shouldContinue, false, 'a done verdict stops the loop');
A.eq(s.status, 'done', 'the loop is marked done');
A.eq(d.continuation, null, 'no continuation after done');
A.ok(d.message.indexOf('done') >= 0, 'the done message is user-visible');
// a done loop is inert: evaluate again is a no-op
A.eq(L.evaluate(s, { verdict: 'continue', reason: 'x', parseFailed: false }).verdict, 'inactive', 'a finished loop evaluates inactive');

// BUDGET backstop: exhausting maxTurns auto-pauses (resumable)
s = L.create('endless task', { maxTurns: 3 });
L.evaluate(s, { verdict: 'continue', reason: 'a', parseFailed: false });
L.evaluate(s, { verdict: 'continue', reason: 'b', parseFailed: false });
d = L.evaluate(s, { verdict: 'continue', reason: 'c', parseFailed: false });
A.eq(s.status, 'paused', 'the budget backstop pauses the loop');
A.eq(d.shouldContinue, false, 'no continuation once the budget is spent');
A.ok(s.pausedReason.indexOf('budget') >= 0, 'the pause reason names the budget');
A.eq(s.turnsUsed, 3, 'exactly maxTurns turns were counted');

// A malformed or missing check pauses after the first step, even with budget left.
for (const raw of [' ', '{}', 'null', '{"verdict":null}', '{"verdict":"maybe"}', 'unreadable']) {
  const loop = L.create('Write my report');
  const result = L.evaluate(loop, L.review(raw, 'first draft'));
  A.eq([loop.status, loop.turnsUsed, result.shouldContinue, result.continuation], ['paused', 1, false, null], 'no further paid work after ' + raw);
  A.ok(result.message.includes('/goal resume'), 'show the recovery command');
  L.resume(loop);
  A.eq(loop.parseFails, 0, 'explicit resume clears the failed check');
  A.ok(L.evaluate(loop, L.review('{"verdict":"continue","reason":"finish the draft"}', 'draft')).shouldContinue, 'a valid check can continue');
}

/* ============================ 5. PREEMPTION + PAUSE/RESUME/CLEAR ============================ */

// a real user message preempts: PAUSE the loop, judge nothing, queue nothing, don't burn a turn
s = L.create('background goal', { maxTurns: 20 });
d = L.evaluate(s, null, { preempt: true });
A.eq(d.verdict, 'preempted', 'a user message preempts the loop');
A.eq(s.status, 'paused', 'preemption pauses the loop');
A.eq(s.turnsUsed, 0, 'a preempt does NOT burn a turn');
A.eq(d.shouldContinue, false, 'a preempt queues no continuation');

// resume re-arms it with a fresh budget window
L.resume(s);
A.eq(s.status, 'active', 'resume re-activates');
A.eq(s.turnsUsed, 0, 'resume resets the budget window');

// pause then a continue-evaluate is inert until resumed
L.pause(s, 'manual');
A.eq(L.evaluate(s, { verdict: 'continue', reason: 'x', parseFailed: false }).shouldContinue, false, 'a paused loop does not continue');
A.eq(s.turnsUsed, 0, 'a paused loop burns no turns on evaluate');

// clear makes it inert + statusLine reflects "no loop"
L.clear(s);
A.eq(s.status, 'cleared', 'clear marks the loop cleared');
A.ok(L.statusLine(s).indexOf('No session goal') >= 0, 'a cleared loop reads as no session goal');
A.eq(L.hasGoal(s), false, 'a cleared loop has no goal');

// statusLine variants
A.ok(L.statusLine(L.create('sl', { maxTurns: 9 })).indexOf('active') >= 0, 'active status line');

// org P29: /goal is a per-session goal, a different mechanism from AUTOMATE › GOAL LOOPS — every line this state
// machine hands the user (evaluate messages, statusLine) says "session goal", never "goal loop"
{
  const seen = [];
  const st = L.create('msgs', { maxTurns: 2 });
  seen.push(L.statusLine(st));
  seen.push(L.evaluate(st, { verdict: 'continue', reason: 'x', parseFailed: false }).message);
  seen.push(L.evaluate(st, { verdict: 'continue', reason: 'x', parseFailed: false }).message);   // budget spent → auto-pause
  seen.push(L.statusLine(st));
  const pre = L.create('pre', { maxTurns: 9 }); seen.push(L.evaluate(pre, null, { preempt: true }).message);
  const dn = L.create('dn', { maxTurns: 9 }); seen.push(L.evaluate(dn, { verdict: 'done', reason: 'ok', parseFailed: false }).message, L.statusLine(dn));
  const bad = L.create('bad', { maxTurns: 99 }); let m = '';
  for (let i = 0; i < 10 && L.isActive(bad); i++) m = L.evaluate(bad, { verdict: 'continue', reason: 'no verdict', parseFailed: true }).message;
  seen.push(m);
  A.ok(seen.every(x => /session goal/.test(x) && !/goal loop/i.test(x)), 'every GoalLoop user line says session goal: ' + JSON.stringify(seen));
}

// A rejected instruction must never turn into a shorter, executable instruction.
for (const length of [1999, 2000]) {
  const text = 'r'.repeat(length - 2) + '🚀';
  const loop = L.create('  ' + text + '  ');
  A.eq(loop && loop.goal, text, 'preserve all ' + length + ' units including the emoji');
  A.ok(L.continuationPrompt(loop).includes(text), 'last character reaches the worker');
}
A.eq(L.create('g'.repeat(2001)), null, 'refuse a goal one unit too long');
A.eq(L.create('g'.repeat(1999) + '🚀'), null, 'refuse rather than drop a split emoji');
const kept = L.create('Keep the current brief');
for (const length of [399, 400]) {
  const text = 't'.repeat(length - 2) + '🚀';
  A.eq(L.addSubgoal(kept, text), text, 'accept the entire criterion at ' + length);
  A.ok(L.judgeUser(kept, 'reply').includes(text), 'criterion reaches the judge intact');
}
const before = JSON.stringify(kept);
A.eq(L.addSubgoal(kept, 't'.repeat(401)), null, 'refuse oversize subgoal');
A.eq(JSON.stringify(kept), before, 'no change to the prior goal or criteria on refusal');
for (const bad of [{}, {done: []}, {done: {}}, {done: 12}, {verdict: null, done: true}]) {
  const parsed = L.parseVerdict(JSON.stringify(bad));
  A.ok(parsed.parseFailed && parsed.verdict !== 'done', 'unusable verdict cannot complete work or reset the failure guard');
}
for (const verdict of ['blocked', 'ask', 'waiting', 'paused', 'needs_input', 'needs_user_input', 'unanswered']) {
  const awaiting = L.create('Prepare the brief');
  const decision = L.evaluate(awaiting, L.parseVerdict(JSON.stringify({ verdict, reason: 'Which folder?' })));
  A.eq([awaiting.status, decision.shouldContinue, L.continuationPrompt(awaiting)], ['paused', false, null], 'input needed is resumable without an extra turn');
  A.ok(decision.message.includes('Which folder?') && decision.message.includes('/goal resume'), 'preserve the question and show the way back');
  const restored = L.normalize(JSON.parse(JSON.stringify(awaiting)));
  A.eq(restored.status, 'paused', 'reload does not restart a blocked goal');
  L.resume(restored);
  A.ok(L.continuationPrompt(restored).includes('Prepare the brief'), 'explicit resume works on the original goal');
}
A.ok(L.judgeSystem().includes('blocked') && !L.judgeSystem().includes('block as DONE'), 'a genuine block never counts as success');
A.ok(L.judgeUser(kept, 'reply').includes('blocked'), 'criterion prompt allows blocked as well as done and continue');
for (const raw of ['', '{"verdict":"done","reason":"waiting for your answer"}', '{"verdict":"done","evidence":"wrong reply"}']) {
  const goal = L.create('Write an outline');
  const d = L.evaluate(goal, L.review(raw, 'Which folder?'));
  A.eq([goal.status, d.shouldContinue], ['paused', false], 'no unverified completion or paid retry');
}
const report = 'intro '.repeat(900) + 'The outline was saved.';
A.ok(L.judgeUser(kept, report).includes('The outline was saved.'), 'a long response keeps its conclusion');
A.eq(L.review('{"verdict":"done","evidence":"outline was saved"}', report).verdict, 'done', 'accept a supported result');
{
  const goal = L.create('Prepare the brief');
  L.addSubgoal(goal, 'Include costs');
  A.eq(L.normalize(goal).status, 'active', 'an unstarted goal survives a reload');
  goal.pendingStep = 'first';
  const interrupted = L.normalize(JSON.parse(JSON.stringify(goal)));
  A.eq([interrupted.status, interrupted.pausedReason, L.continuationPrompt(interrupted)],
    ['paused', L.INTERRUPTED, null], 'a crash during work or judgment cannot replay that step');
  A.eq(interrupted.subgoals, ['Include costs'], 'recovery keeps criteria');
  L.resume(interrupted);
  A.ok(L.continuationPrompt(interrupted).includes('Include costs') && !interrupted.pendingStep, 'only deliberate resume re-arms the goal');
  L.evaluate(goal, { verdict: 'continue', reason: 'one step left' });
  A.ok(!goal.pendingStep && L.normalize(goal).status === 'active', 'a matching verdict settles the pending step');
  goal.pendingStep = 'second';
  L.pause(goal, 'stopped');
  A.ok(!goal.pendingStep && L.normalize(goal).pausedReason === 'stopped', 'a deliberate stop keeps its own reason');
}
{
  const goal = L.create('Brief');
  A.ok(L.editSubgoals(null, 'first').refused, 'a criterion requires a goal');
  A.ok(L.editSubgoals(goal, 'first').changed, 'append a criterion');
  A.ok(L.editSubgoals(goal, 'second').changed, 'append a second criterion');
  A.eq(L.editSubgoals(goal, '').message, 'Subgoals: 1. first | 2. second', 'both command surfaces list the same criteria');
  A.ok(L.editSubgoals(goal, 'x'.repeat(401)).keepDraft, 'a long criterion stays editable');
  A.ok(L.editSubgoals(goal, 'remove 0').refused, 'an invalid index cannot remove another criterion');
  A.ok(L.editSubgoals(goal, 'REMOVE 1').changed, 'remove by one-based index');
  A.eq(goal.subgoals, ['second'], 'keep the other criterion');
  A.ok(L.editSubgoals(goal, 'clear').changed && !goal.subgoals.length, 'clear criteria');
}
// D6 (0.17): a goal needs a judge after each step, and an outside agent's station cannot answer one. It used to do a finished step twice and
// then pause; now nothing starts, the sentence says what to do instead, and a goal that is already there can still be read or taken off
{
  const no = "Goals don't work with Antigravity because StarNet can't check its steps. Send the task as a normal message.";
  A.eq(['ship the site', 'resume', 'Resume'].map(t => L.inputError('goal', t, 'antigravity')), [no, no, no], 'a new goal and a resumed one are refused up front');
  A.eq(['', 'status', 'pause', 'clear', ' Clear '].map(t => L.inputError('goal', t, 'antigravity')), ['', '', '', '', ''], 'reading, pausing and clearing one are not');
  A.eq([L.inputError('goal', 'ship the site', 'openrouter'), L.inputError('goal', 'ship the site'), L.inputError('subgoal', 'ship', 'antigravity')], ['', '', ''], 'every other agent as before');
  A.eq([L.create('ship the site', { now: 1, provider: 'antigravity' }), !!L.create('ship the site', { now: 1, provider: 'openrouter' })], [null, true], 'and none is made');
}
A.report('goalloop');
