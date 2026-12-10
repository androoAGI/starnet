/* node test/subagent-checkpoint-resume.test.js — a crashed background worker continues from its journal checkpoint
   (subagent-crash-resume). team.resume used to restart a stale worker from its brief, paying again for every turn the
   interrupted run had made. With the host's worker continuation on (index.js STARNET_WORKER_CHECKPOINT_RESUME), the
   resume runner asks the host to prepare a continuation of the interrupted run's journal: when the host proves it safe,
   the resumed generation replays that checkpoint (o.recovery) and the source journal settles with the outcome; when it
   does not, the worker restarts from its brief as before, and the record says which. OFF, nothing changes.
   Also pins the one-owner rule: a delegated worker's run is never offered for the page's automatic continuation. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeOrchestrationTools } = require('../sidecar/tools/builtin/orchestration.js');
const { makeSubagentManager } = require('../sidecar/subagents.js');
const { readSidecarIndex } = require('./helpers/source.js');

function fakeRunOnce(impl) {
  const calls = [];
  const fn = async (o) => { calls.push(o); return impl(o); };
  fn.calls = calls;
  return fn;
}
const counter = (p) => { let n = 0; return () => (p || 'child_') + (++n); };
const tick = () => new Promise(resolve => setImmediate(resolve));
const roster = () => new Map([['researcher', { system: 'R' }]]);

// one interrupted background worker on disk (its last run: run_crashed), reloaded as a restarted station sees it
async function staleWorker(root) {
  const file = path.join(root, 'subagents.json');
  const before = makeSubagentManager({ fs, pathMod: path, file, clock: { now: () => 1000 }, emit: () => {}, newId: counter('sub_') });
  const first = before.start({ leadId: 'lead', agentId: 'researcher', prompt: 'write the report', runId: 'run_crashed' }, async () => new Promise(() => {}));
  await tick();
  const after = makeSubagentManager({ fs, pathMod: path, file, clock: { now: () => 2000 }, emit: () => {}, newId: counter('sub_') });
  A.eq(after.get(first.id).status, 'stale', 'a worker running at the crash reads stale after the restart');
  return { id: first.id, subagents: after };
}

const PLAN = {
  sourceRunId: 'run_crashed', continuationId: 'worker-c1', sourceTitle: 'write the report',
  messages: [{ role: 'system', content: 'R' }, { role: 'user', content: 'write the report' },
    { role: 'assistant', content: 'half done' }, { role: 'system', content: '<automatic_recovery>\ncontinue\n</automatic_recovery>' }],
  blockedFingerprints: [], context: 'continue'
};

(async () => {
  // 1. a safe checkpoint: the resumed generation replays it, nothing restarts from the brief, the source settles once
  {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sk-ckpt-resume-'));
    try {
      const { id, subagents } = await staleWorker(root);
      const asked = [], settled = [];
      const workerContinuation = {
        prepare: (q) => { asked.push(q); return { ok: true, plan: PLAN }; },
        settle: (plan, runId, result) => settled.push({ plan, runId, result })
      };
      const ro = fakeRunOnce(async () => ({ reason: 'done', messages: [{ role: 'assistant', content: 'finished' }], usd: 0.01 }));
      const { resumeTool } = makeOrchestrationTools({ runOnce: ro, roster, key: 'k', model: 'm', newId: counter(), subagents, workerContinuation });
      await resumeTool.run({ id }, { agentId: 'lead', runId: 'lead_run_2', emit: () => {} });
      await tick(); await tick();
      A.eq(asked.length, 1, 'the runner asks the host once');
      A.eq(asked[0].sourceRunId, 'run_crashed', 'it asks about the interrupted run, not the new generation');
      A.eq(asked[0].agentId, 'researcher', 'for the worker that ran it');
      A.eq(asked[0].continuedRunId, ro.calls[0].runId, 'naming the run that will continue it');
      A.ok(ro.calls[0].recovery === PLAN, 'the resumed run carries the continuation plan (runOnce replays o.recovery.messages)');
      A.eq(ro.calls[0].messages, PLAN.messages, 'its messages are the checkpoint, not a fresh opening message');
      A.ok(!ro.calls[0].messages.some(m => m.role === 'user' && /HAND-OFF|write the report\n/.test(String(m.content)) && m !== PLAN.messages[1]), 'no new opening message is appended');
      A.eq(settled.length, 1, 'the source journal settles once');
      A.eq(settled[0].runId, ro.calls[0].runId, 'with the continuing run');
      A.eq(settled[0].result && settled[0].result.reason, 'done', 'and its outcome');
      const rec = subagents.get(id);
      A.eq(rec.status, 'done', 'the worker settles done');
      A.eq(rec.resumedFrom, 'checkpoint', 'the record says it continued from its checkpoint');
    } finally { try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) {} }
  }

  // 2. the host refuses (unsafe, interrupted again, no journal): the worker restarts from its brief, as before, and says so
  {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sk-ckpt-restart-'));
    try {
      const { id, subagents } = await staleWorker(root);
      const settled = [];
      const workerContinuation = { prepare: () => ({ ok: false, why: 'it was interrupted again while it was being recovered' }), settle: (...a) => settled.push(a) };
      const ro = fakeRunOnce(async () => ({ reason: 'done', messages: [{ role: 'assistant', content: 'redone' }], usd: 0 }));
      const { resumeTool } = makeOrchestrationTools({ runOnce: ro, roster, key: 'k', model: 'm', newId: counter(), subagents, workerContinuation });
      await resumeTool.run({ id }, { agentId: 'lead', emit: () => {} });
      await tick(); await tick();
      A.ok(!('recovery' in ro.calls[0]), 'a refused checkpoint sends no recovery');
      A.ok(ro.calls[0].messages.some(m => m.role === 'user' && /write the report/.test(String(m.content))), 'it restarts from its brief');
      A.eq(settled.length, 0, 'nothing was prepared, so nothing settles');
      A.eq(subagents.get(id).resumedFrom, 'start', 'the record says it restarted from the brief');
    } finally { try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) {} }
  }

  // 3. a continuation whose run throws still settles its source (as 'error'), exactly once
  {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sk-ckpt-throw-'));
    try {
      const { id, subagents } = await staleWorker(root);
      const settled = [];
      const workerContinuation = { prepare: () => ({ ok: true, plan: PLAN }), settle: (plan, runId, result) => settled.push(result) };
      const ro = fakeRunOnce(async () => { throw new Error('provider down'); });
      const { resumeTool } = makeOrchestrationTools({ runOnce: ro, roster, key: 'k', model: 'm', newId: counter(), subagents, workerContinuation });
      await resumeTool.run({ id }, { agentId: 'lead', emit: () => {} });
      await tick(); await tick();
      A.eq(settled, [null], 'a thrown continuation settles its source once, with no result (index.js settles that as error)');
      A.eq(subagents.get(id).status, 'error', 'the worker reads error');
      A.ok(!('resumedFrom' in subagents.get(id)), 'a continuation that never returned claims no checkpoint (truthful telemetry)');
    } finally { try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) {} }
  }

  // 3b. a SECOND resume: a generation that continued from its checkpoint, then a later one the host runs but that returns nothing —
  // the later record never inherits 'checkpoint' (while it runs, or when it settles); ownsRun names only the current generation
  {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sk-ckpt-twice-'));
    try {
      const { id, subagents } = await staleWorker(root);
      const workerContinuation = { prepare: () => ({ ok: true, plan: PLAN }), settle: () => {} };
      let outcome = { reason: 'error', messages: [{ role: 'assistant', content: 'cut' }], usd: 0 };
      let hold = null;
      const ro = fakeRunOnce(async () => { if (hold) await hold.p; return outcome; });
      const { resumeTool } = makeOrchestrationTools({ runOnce: ro, roster, key: 'k', model: 'm', newId: counter(), subagents, workerContinuation });
      await resumeTool.run({ id }, { agentId: 'lead', emit: () => {} });
      await tick(); await tick();
      A.eq(subagents.get(id).resumedFrom, 'checkpoint', 'generation 2 continued from its checkpoint');
      const gen2Run = subagents.get(id).runId;
      hold = {}; hold.p = new Promise(r => { hold.go = r; });
      outcome = null;   // generation 3: the host refuses (runOnce returns nothing)
      await resumeTool.run({ id }, { agentId: 'lead', emit: () => {} });
      await tick();
      A.ok(!('resumedFrom' in subagents.get(id)), 'while generation 3 runs it shows no resumedFrom of its own yet (not the previous one)');
      A.eq(subagents.ownsRun(gen2Run), false, 'ownsRun: the previous generation run is no longer the record run');
      A.eq(subagents.ownsRun(subagents.get(id).runId), true, 'ownsRun: the current generation run is');
      hold.go(); await tick(); await tick();
      A.ok(!('resumedFrom' in subagents.get(id)), 'a refused generation 3 never inherits the checkpoint of generation 2');
    } finally { try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) {} }
  }

  // 4. OFF (no workerContinuation): byte-for-byte the old resume — no recovery key, no resumedFrom on the record or its view
  {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sk-ckpt-off-'));
    try {
      const { id, subagents } = await staleWorker(root);
      const ro = fakeRunOnce(async () => ({ reason: 'done', messages: [{ role: 'assistant', content: 'resumed' }], usd: 0 }));
      const { resumeTool } = makeOrchestrationTools({ runOnce: ro, roster, key: 'k', model: 'm', newId: counter(), subagents });
      await resumeTool.run({ id }, { agentId: 'lead', emit: () => {} });
      await tick(); await tick();
      A.ok(!('recovery' in ro.calls[0]), 'OFF: no recovery option');
      A.ok(!('resumedFrom' in subagents.get(id)), 'OFF: the view has no resumedFrom field');
    } finally { try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) {} }
  }

  // 5. the host side: sidecar/worker-continuation.js driven with fakes, and its wiring in index.js (read as text)
  const { makeWorkerContinuation } = require('../sidecar/worker-continuation.js');
  const RunOutcome = require('../frontend/app/runoutcome.js');
  function host(over) {
    const log = [];
    const o = Object.assign({
      on: () => true, inspect: id => ({ runId: id, status: 'resumable', meta: { agentId: 'researcher' } }), isLive: () => false,
      wasContinuation: () => false, canSafelyResume: () => true, automaticPlan: () => ({ messages: [], blockedFingerprints: [], context: 'c' }),
      prepareContinuation: (id, x) => { log.push(['prepare', id, x.mode, x.operator]); return { runId: id }; }, token: () => 'tok',
      consume: (req, agentId, cont) => { log.push(['consume', req.sourceRunId, agentId, cont]); return { ok: true, plan: { sourceRunId: req.sourceRunId, continuationId: req.continuationId } }; },
      settle: (plan, runId, reason) => log.push(['settle', runId, reason]), ownsRun: id => id === 'owned-run', RunOutcome,
      failNote: () => {}, newId: () => 'n1', now: () => 5
    }, over || {});
    return { wc: makeWorkerContinuation(o), log };
  }
  let h = host();
  let out = h.wc.prepare('src', 'researcher', 'cont');
  A.ok(out.ok && out.plan.sourceRunId === 'src', 'a safe crashed journal is prepared and consumed');
  A.eq(h.log.map(x => x[0]), ['prepare', 'consume'], 'prepare then consume, as the page continuation');
  A.eq([h.log[0][2], h.log[0][3], h.log[1][3]], ['automatic', 'subagent', 'cont'], 'automatic mode, operator subagent, consumed for the continuing run');
  for (const [label, over, why] of [
    ['a journal whose run is still live here', { isLive: () => true }, /still settling/],
    ['an interrupted continuation (11-20: one automatic retry per chain)', { wasContinuation: () => true }, /interrupted again/],
    ['a checkpoint not provably safe', { canSafelyResume: () => false }, /not provably safe/],
    ['another agent\'s checkpoint', { inspect: id => ({ runId: id, meta: { agentId: 'other' } }) }, /another agent/],
    ['no journal at all', { inspect: () => { throw new Error('missing'); } }, /no checkpoint/]
  ]) {
    h = host(over); out = h.wc.prepare('src', 'researcher', 'cont');
    A.ok(!out.ok && why.test(out.why), label + ' is refused (' + out.why + ')');
    A.eq(h.log.length, 0, label + ': refused before the journal is touched');
  }
  h = host(); h.wc.settle({}, 'cont', null); h.wc.settle({}, 'cont', { reason: 'done', finishReason: 'stop' }); h.wc.settle({}, 'cont', { reason: 'done', finishReason: 'length' });
  A.eq(h.log.map(x => x[2]), ['error', 'done', RunOutcome.resolve({ reason: 'done', finishReason: 'length' }).outcome], 'settle: no result = error; a cut-short done settles as its outcome');
  A.eq([host().wc.isWorkerRun({ runId: 'owned-run' }), host().wc.isWorkerRun({ runId: 'page-run' })], [true, false], 'one owner: only a run the subagent manager owns');
  A.eq(host({ on: () => false }).wc.isWorkerRun({ runId: 'owned-run' }), false, 'OFF, the page keeps every run it had');
  A.eq(Object.keys(host({ on: () => false }).wc.deps()), [], 'OFF, the orchestration deps carry no workerContinuation key at all');
  A.eq(Object.keys(host().wc.deps()), ['workerContinuation'], 'ON, they carry it');
  const index = readSidecarIndex();
  A.ok(/on: \(\) => \/\^\(1\|true\|yes\|on\)\$\/i\.test\(String\(ENV\('WORKER_CHECKPOINT_RESUME'\)/.test(index), 'the switch is STARNET_WORKER_CHECKPOINT_RESUME and is off unless set');
  A.ok(/isLive: id => runJournal\.isOwned\(id\) \|\| activeRunContinuations\.has\(id\) \|\| runTable\.owned\(id\)/.test(index), 'live means the journal is still owned here, or a continuation or run is still running');
  A.ok(/ownsRun: id => subagents\.ownsRun\(id\)/.test(index), 'the owner is the subagent manager');
  A.ok(/\.\.\.WorkerContinuation\.deps\(\),/.test(index), 'the orchestration deps spread WorkerContinuation.deps()');
  A.ok(/canAutoContinue: !WorkerContinuation\.isWorkerRun\(r\) && canAutoContinueRunRecovery\(r\)/.test(index), 'the listing never offers a worker run for automatic continuation');
  A.ok(/canAskToContinue: !WorkerContinuation\.isWorkerRun\(r\) && canAskToContinueRunRecovery\(r\)/.test(index), 'nor for the ask-again question');
  A.ok(/parentRunId: String\(\(r\.meta && r\.meta\.parentRunId\) \|\| ''\),   \/\/ additive/.test(index), 'the listing names the worker run\'s lead run (additive)');
  A.ok(/if \(automatic && WorkerContinuation\.isWorkerRun\(current\)\) return json\(409/.test(index), 'the continue route refuses an automatic continuation of a worker run');
  A.report('subagent-checkpoint-resume');
})().catch(e => { console.error(e); process.exitCode = 1; });
