/* node test/questrefresh-direction.test.js — WHICH GOAL A QUEST REFRESH PLANS FOR: the pure rules (release audit 2026-11-28).

   The Commander can have a goal PATH (a goal planned in steps in the quest log's GOALS view, mirrored to the sidecar)
   and a goal they TYPED (SAVE MY GOAL / CHANGE MY GOAL). The path used to outrank everything: a goal typed over an
   existing path was saved, reported as saved, then replaced by the path's goal on the next planning pass.

   questrefresh.js is pure, so its rules are asserted by execution; the wiring in sidecar/index.js is pinned by source
   (requiring index.js boots a sidecar) and proven end to end in test/questrefresh-direction.e2e.test.js. */
'use strict';
const A = require('./_assert.js');
const QR = require('../sidecar/questrefresh.js');
const { readSidecarIndex } = require('./helpers/source.js');

const NOW = 1764300000000;
const recital = { id: 'g_recital', text: 'Prepare the spring recital', done: 0, total: 3, pct: 0, next: 'Book the hall', milestoneId: 'm1' };
// the path was planned and a refresh ran under it: its goal is the star
const underPath = QR.setNorthStar(QR.fresh(), { text: recital.text, groundedIn: 'the Commander\'s active goal arc', source: 'goal' }, { now: NOW });
A.eq(QR.statedGoal(underPath, recital), null, 'a path the Commander has not spoken over leads the planning');

// CHANGE MY GOAL: the Commander types a different goal while that path is active
const changed = QR.setCommanderGoal(underPath, 'Repair an antique clock', { now: NOW + 1000, arc: recital });
A.eq(QR.normalize(changed).northStar.text, 'Repair an antique clock', 'the typed goal is the north star');
A.eq((QR.statedGoal(changed, recital) || {}).text, 'Repair an antique clock', 'and it outranks the path it was typed over');
const stepDone = Object.assign({}, recital, { done: 1, pct: 33, next: 'Print the programme', milestoneId: 'm2' });
A.eq((QR.statedGoal(changed, stepDone) || {}).text, 'Repair an antique clock', 'the same path moving a step forward does not bring its goal back');
A.eq((QR.statedGoal(JSON.parse(JSON.stringify(changed)), recital) || {}).text, 'Repair an antique clock', 'that survives the state file (a restart)');
A.eq((QR.statedGoal(changed, null) || {}).text, 'Repair an antique clock', 'with no path at all the typed goal is the direction');

// a path the Commander plans or focuses AFTER typing is their newer word: it leads again
const later = { id: 'g_garden', text: 'Open the community garden', done: 0, total: 2, pct: 0, next: 'Sign the lease', milestoneId: 'm1' };
A.eq(QR.statedGoal(changed, later), null, 'a different path, focused afterwards, leads the planning');
const adopted = QR.setNorthStar(changed, { text: later.text, groundedIn: 'the Commander\'s active goal arc', source: 'goal' }, { now: NOW + 2000 });
A.eq(QR.statedGoal(adopted, recital), null, 'and once that path\'s goal is the star, the old typed goal outranks nothing');

// typing the path's own goal changes nothing about who leads; a typed goal with no path present marks nothing
A.eq(QR.statedGoal(QR.setCommanderGoal(underPath, '  prepare the Spring recital ', { now: NOW, arc: recital }), recital), null, 'the path\'s own words typed again leave the path leading');
const alone = QR.setCommanderGoal(QR.fresh(), 'Track nesting kestrels', { now: NOW });
A.eq([(QR.statedGoal(alone, null) || {}).text, QR.statedGoal(alone, recital)], ['Track nesting kestrels', null], 'a goal typed with no path leads until a path is planned');
// an inferred star is never "the Commander's own words"
const guessed = QR.confirmNorthStar(QR.proposeNorthStar(QR.fresh(), { text: 'Become a full-time streamer', groundedIn: 'inferred', source: 'model' }, { now: NOW }), { now: NOW });
A.eq(QR.statedGoal(guessed, null), null, 'a confirmed guess is not a typed goal');
// the status route's star is unchanged in shape for everyone who never typed over a path
A.eq(Object.keys(QR.normalize(alone).northStar).sort(), ['at', 'groundedIn', 'source', 'status', 'text'], 'a typed goal with no path carries no extra field');

/* ---- the wiring in sidecar/index.js (source pins) ---- */
const idx = readSidecarIndex();
const fn = name => { const at = idx.indexOf('function ' + name + '('); return at < 0 ? '' : idx.slice(at, idx.indexOf('\n}\n', at)); };
A.ok(/function questPlanGoal\(\) \{[^\n]*QuestRefresh\.statedGoal\(questRefreshState, arc\)/.test(idx), 'one rule says which goal a refresh plans for');
const cycle = fn('runQuestRefreshCycle');
A.ok(/const capturedGoal = questPlanGoal\(\);/.test(cycle) && !/const capturedGoal = commanderGoals\.get\(\);/.test(cycle), 'a refresh plans for that goal, never the raw path mirror');
A.ok(/const goalNote = capturedGoal \? commanderGoals\.note\(\) : '';/.test(cycle), 'a path that is set aside is not shown to the planner as the ACTIVE GOAL');
A.ok(/setCommanderGoal\(questRefreshState, text, \{ now: Date\.now\(\), arc: commanderGoals\.get\(\) \}\)/.test(fn('handleQuestsRefreshGoal')), 'the save records the path the goal was typed over');
A.ok(!/QuestRefresh\.goalBinding\(commanderGoals\.get\(\)\)/.test(idx), 'no freshness check compares against the raw path mirror');

/* ---- WHAT A PLANNING PASS IS BOUND TO (the real functions, lifted from sidecar/index.js). A pass that planned while the
   direction changed is thrown away. The check read only the goal path, so a goal typed in the quest log could change under
   a running pass unnoticed: the station showed the new goal beside a quest just minted for the old one. ---- */
{
  const crypto = require('node:crypto');
  const { sidecarTopLevelFunction } = require('./helpers/source.js');
  const lifted = ['questPlanGoal', 'questProgressContext', 'questDirectionKey', 'questContextKey'].map(sidecarTopLevelFunction).join('\n');
  const keys = (arc, state) => new Function('commanderGoals', 'QuestRefresh', 'questRefreshState', 'journeyStore', 'questStore', 'crypto', 'questActionable',
    lifted + '\nreturn { direction: questDirectionKey(), context: questContextKey() };')(
    { get: () => arc }, QR, state, { read: () => ({}) }, { list: () => [] }, crypto, () => true);
  const typed = (words, arc, from) => QR.setCommanderGoal(from || QR.fresh(), words, { now: NOW, arc: arc });
  // no goal path: the typed goal IS the direction
  A.ok(keys(null, typed('Track nesting kestrels')).direction !== keys(null, typed('Repair an antique clock')).direction, 'a new typed goal is a new direction for a pass in flight');
  A.eq(keys(null, typed('Track nesting kestrels')).direction, keys(null, typed('Track nesting kestrels')).direction, '(the same typed goal is the same direction)');
  // a goal path in place: typing over it, and typing again over it, each change the direction
  A.ok(keys(recital, underPath).direction !== keys(recital, typed('Track nesting kestrels', recital, underPath)).direction, 'CHANGE MY GOAL over a path changes the direction of a pass planning that path');
  A.ok(keys(recital, typed('Track nesting kestrels', recital, underPath)).direction !== keys(recital, typed('Repair an antique clock', recital, underPath)).direction, 'changing the typed goal again changes it again');
  // a path that leads is bound exactly as before: its goal and step, whatever the star says
  A.eq(keys(recital, QR.fresh()).direction, QR.goalBinding(recital), 'a leading path binds a pass to its goal and step, as before');
  A.eq(keys(recital, underPath).direction, QR.goalBinding(recital), 'and the pass adopting that path\'s goal as the star does not overtake itself');
  A.ok(keys(recital, underPath).direction !== keys(stepDone, underPath).direction, 'the path moving to its next step still overtakes a pass');
  // a goal typed over a path is not disturbed by that path's own progress
  A.eq(keys(recital, changed).direction, keys(stepDone, changed).direction, 'a typed goal\'s pass is not thrown away because the set-aside path moved a step');

  /* the next automatic look plans the new direction: the context key the 5-minute tick compares now carries the typed goal.
     Unchanged, byte for byte, for every station that holds no typed goal (so an update costs no station an extra planning pass). */
  const before0155 = arc => crypto.createHash('sha256').update(JSON.stringify({ goal: arc, progress: QR.progressContext({}, [], arc), resolved: [], deferred: [] })).digest('hex');
  A.eq(keys(null, QR.fresh()).context, before0155(null), 'context key unchanged: nothing known');
  A.eq(keys(recital, underPath).context, before0155(recital), 'context key unchanged: a goal path leads');
  A.eq(keys(null, underPath).context, before0155(null), 'context key unchanged: a star left by a path that ended');
  A.eq(keys(null, guessed).context, before0155(null), 'context key unchanged: a confirmed guess');
  const k1 = keys(null, typed('Track nesting kestrels')).context, k2 = keys(null, typed('Repair an antique clock')).context;
  A.ok(k1 !== k2 && k1 !== before0155(null), 'a typed goal moves the context key, so the next look plans for it');
  A.eq(QR.decide(Object.assign(QR.normalize(typed('Repair an antique clock')), { lastCycleAt: NOW, contextKey: k1 }), { now: NOW + QR.MATERIAL_CHANGE_GAP_MS, openCount: 1, contextKey: k2 }).why, 'progress-changed',
    'the look after the gap fires for the changed goal');
}
const cycleSrc = fn('runQuestRefreshCycle'), mintSrc = fn('mintQuestRecommendations');
A.ok(/const capturedGoalBinding = questDirectionKey\(\);/.test(cycleSrc) && /if \(capturedGoalBinding !== questDirectionKey\(\)\) \{/.test(cycleSrc), 'a pass is checked against the direction it started with when the planner answers');
A.ok(/mintQuestRecommendations\([^\n]*, why, capturedGoal, capturedGoalBinding\)/.test(cycleSrc) && /if \(direction !== questDirectionKey\(\)\) \{/.test(mintSrc), 'and again before each quest is minted');

A.report();
