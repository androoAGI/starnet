/* test/run-name.test.js — a run the station started by itself never shows its internal prompt as its name (RECORD, USAGE,
   the activity list), new rows and rows an older build saved alike; and a job's answer on one row is cut at a whole word. */
'use strict';
const A = require('./_assert.js');
const { runName } = require('../sidecar/run-name.js');
const Autopilot = require('../frontend/app/autopilot.js');
const TurnDirective = require('../sidecar/turn-directive.js');
const { makeRunStore } = require('../sidecar/runstore.js');
const { glance } = require('../sidecar/routing/linejobs.js');

const act = '[NIGHTSHIFT_ACT]\n' + Autopilot.buildDoDirectiveV2({ title: 'Idea filter', grounds: 'g', spec: 's' }, { runId: 'r', dir: 'workshop/r', backlogId: 'b' });
A.eq(runName(act), 'Idea filter', 'the real self-chosen job prompt is named by its job');
A.eq(runName('[WORKSHOP_SHIFT]\nYou are working.\n\nBUILD THIS:\nPrice table\n\nDetails: x'), 'Price table', 'so is an away build');
A.eq(runName('[IMPLEMENT_BUILD]\nx\n\nTHE PLAN YOU WROTE: "Shop plan"\n'), 'Shop plan', 'and a plan being built');
A.eq(runName(act.replace(/\s+/g, ' ').slice(0, 120)), 'Work it picked while you were away', 'a row an older build cut short says what kind of work it was');
A.eq([runName('Fix the [NIGHTSHIFT_ACT] bug'), runName(''), runName(null)], ['Fix the [NIGHTSHIFT_ACT] bug', '', ''], 'anything a person typed stays as typed');
A.eq(TurnDirective.runTitle(act, []), 'Idea filter', 'the title a run records goes through it');
const store = makeRunStore({ io: { readAll: () => [{ runId: 'old', agentId: 'agent', reason: 'done', title: act.replace(/\s+/g, ' ').slice(0, 120), ts: 1 }], append() {} }, clock: { now: () => 2 } });
A.eq(store.list(null, {}).map(r => r.title), ['Work it picked while you were away'], 'a saved row is read back under a plain name');
A.eq([glance('one two three four five six', 14), glance('short', 14)], ['one two three…', 'short'], 'a job\'s answer on a row ends at a whole word');
A.report('run-name');
