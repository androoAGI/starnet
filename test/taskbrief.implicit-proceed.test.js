/* node test/taskbrief.implicit-proceed.test.js — A CLEAR TASK STARTS WITHOUT A SETTLE (model-quality audit 2026-11-30).

   THE COST (live A/B on the Claude sign-in, 11-30): a model that went straight to its first write had it held by the Task
   Brief, settled the brief, and made the same write again: one whole extra full-context request per task, for a brief no
   one had a question about. Behind STARNET_BRIEF_IMPLICIT_PROCEED (off by default) the host settles such a brief on the
   request's own words before the hold is asked.

     A. TaskBriefPolicy.clearToStart: only an open ('ready') brief with no question ever asked and words to settle on.
     B. implicitProceed: settles through the real store's proceed() with the request as the objective, and refuses what
        clearToStart refuses (the store is never asked).
     C. index.js: the switch is read once, through ENV(), off by default; the settle is asked right before each of the two
        hold sites; an asking batch is never settled for; the hold itself is untouched.
   The live half (the real sidecar, both arms) is test/brief-implicit-proceed.e2e.test.js. */
'use strict';

const A = require('./_assert.js');
const Policy = require('../sidecar/taskbrief-policy.js');
const { implicitProceed } = require('../sidecar/taskbrief-tools.js');
const { readSidecarIndex } = require('./helpers/source.js');

(async () => {
  /* ---- A. the rule ---- */
  const brief = over => Object.assign({ id: 'b1', status: 'ready', questions: [], originalDirective: 'Save a note to notes.txt', currentInput: 'Save a note to notes.txt' }, over || {});
  A.eq(Policy.clearToStart(brief()), true, 'A: an open brief with no question is clear to start');
  A.eq(Policy.clearToStart(brief({ status: 'clarifying' })), false, 'A: a brief waiting on an answer is not');
  A.eq(Policy.clearToStart(brief({ status: 'executing' })), false, 'A: a settled brief needs no settle');
  A.eq(Policy.clearToStart(brief({ status: 'done' })), false, 'A: a finished brief is not reopened');
  A.eq(Policy.clearToStart(brief({ status: 'cancelled' })), false, 'A: a cancelled brief is not settled');
  A.eq(Policy.clearToStart(brief({ questions: [{ id: 'q1', answer: 'the team' }] })), false, 'A: a brief that was asked (and answered) is the model\'s to settle');
  A.eq(Policy.clearToStart(brief({ currentInput: '', originalDirective: '  ok ' })), false, 'A: fewer than 4 characters of request is nothing to settle on');
  A.eq(Policy.clearToStart(brief({ currentInput: '' })), true, 'A: the original directive stands in for an empty current input');
  A.eq(Policy.clearToStart(null), false, 'A: no brief, nothing to settle');

  /* ---- B. the settle ---- */
  const calls = [];
  const store = { proceed: async (id, cand, now) => { calls.push({ id, cand, now }); return Object.assign(brief(), { status: 'executing', settled: { objective: cand.objective } }); } };
  const state = { brief: brief() };
  const saved = await implicitProceed(store, state, 1234);
  A.eq(calls.length, 1, 'B: the store is asked once');
  A.eq(calls[0], { id: 'b1', cand: { objective: 'Save a note to notes.txt', assumptions: [] }, now: 1234 }, 'B: the objective is the request itself, with no assumptions');
  A.eq(saved && saved.status, 'executing', 'B: the saved brief comes back');
  A.ok(state.brief === saved, 'B: the run\'s brief is the saved one (the gate reads it next)');
  const asked = { brief: brief({ questions: [{ id: 'q1' }] }) };
  A.eq(await implicitProceed(store, asked, 1), null, 'B: a brief that was asked is not settled');
  A.eq(calls.length, 1, 'B: ...and the store is never asked');
  const refusing = { brief: brief() };
  A.eq(await implicitProceed({ proceed: async () => null }, refusing, 1), null, 'B: a store that refuses settles nothing');
  A.eq(refusing.brief.status, 'ready', 'B: ...and the run\'s brief stays open');

  /* ---- C. the host wiring ---- */
  const idx = readSidecarIndex();
  const readLine = (idx.match(/^function briefImplicitProceed\(\) \{.*\}$/m) || [''])[0];
  const envLine = (idx.match(/^function ENV\(.*\}$/m) || [''])[0];
  A.ok(!!readLine && !!envLine, 'C: index.js has ENV() and briefImplicitProceed()');
  let read = [];
  try {
    const on = env => new Function('process', envLine + '\n' + readLine + '\nreturn briefImplicitProceed();')({ env });   // eslint-disable-line no-new-func
    read = [{}, { STARNET_BRIEF_IMPLICIT_PROCEED: '' }, { STARNET_BRIEF_IMPLICIT_PROCEED: '0' }, { STARNET_BRIEF_IMPLICIT_PROCEED: '1' }, { STARNET_BRIEF_IMPLICIT_PROCEED: 'on' }].map(on);
  } catch (e) { read = 'threw: ' + e.message; }
  A.eq(read, [false, false, false, true, true], 'C: the switch is off unless set on');
  A.eq((idx.match(/ENV\('BRIEF_IMPLICIT_PROCEED'\)/g) || []).length, 1, 'C: the switch is read in one place');
  A.eq((idx.match(/briefImplicitProceed\(\)/g) || []).length, 2, 'C: ...one definition and one call (per run)');
  A.eq((idx.match(/await briefSettleFor\(c, liveTool\);\n\s*const (heldFirst|held) = briefHoldFor\(c, liveTool\);/g) || []).length, 2,
    'C: the settle is asked right before each of the two hold sites');
  A.eq((idx.match(/briefHoldFor\(c, liveTool\)/g) || []).length, 2, 'C: the hold is asked at exactly those two sites');
  const settle = A.fnBody(idx, 'const briefSettleFor = async (c, liveTool) =>');
  A.ok(/if \(!briefImplicitPass \|\| !taskBriefState \|\| briefAskingIds\.has\(String\(c\.id\)\)/.test(settle), 'C: off, no brief, or an asking batch: nothing is settled');
  A.ok(/TaskBriefPolicy\.canMutate\(taskBriefState\.brief, liveTool, c\)\.ok \|\| !TaskBriefPolicy\.clearToStart\(taskBriefState\.brief\)\) return;/.test(settle),
    'C: only a call the gate would hold, only on a clear brief');
  A.ok(/failNote\('taskbrief\.implicit-proceed', e\)/.test(settle), 'C: a failed settle is noted and the hold decides as before');
  A.ok(idx.indexOf("if (briefImplicitPass) briefAskingIds = new Set(calls.some(c => nameOf(c) === 'brief.ask') ? calls.map(c => String(c.id)) : []);") >= 0,
    'C: the latest batch that asks marks every call in it by id (only with the switch on)');
  A.report('taskbrief.implicit-proceed');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
