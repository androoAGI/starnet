// GH #97: authenticated external cancel for webhook-created LineJobs.
'use strict';
const A = require('./_assert.js');
const { readSidecarSource } = require('./helpers/source.js');
const { matchTriggerHook, ownedByTrigger, cancelTriggerJob } = require('../sidecar/routing/trigger-cancel.js');

const TRG_A = 'trg_aaaaaaaa1111';
const TRG_B = 'trg_bbbbbbbb2222';
const JOB_1 = 'job-1234567890ab';

// 1. Narrow pre-gate route matcher: opens only fire + explicit owned-job cancel shapes.
A.eq(matchTriggerHook('POST', '/api/hooks/' + TRG_A), { kind: 'fire', triggerId: TRG_A, jobId: null }, 'POST fire matches');
A.eq(matchTriggerHook('POST', '/api/hooks/' + TRG_A + '?key=abc'), { kind: 'fire', triggerId: TRG_A, jobId: null }, 'POST fire with ?key matches');
A.eq(matchTriggerHook('DELETE', '/api/hooks/' + TRG_A + '/jobs/' + JOB_1), { kind: 'cancel', triggerId: TRG_A, jobId: JOB_1 }, 'DELETE job cancel matches');
A.eq(matchTriggerHook('DELETE', '/api/hooks/' + TRG_A + '/jobs/' + JOB_1 + '?key=abc'), { kind: 'cancel', triggerId: TRG_A, jobId: JOB_1 }, 'DELETE job cancel with ?key matches');
A.eq(matchTriggerHook('POST', '/api/hooks/' + TRG_A + '/jobs/' + JOB_1 + '/cancel'), { kind: 'cancel', triggerId: TRG_A, jobId: JOB_1 }, 'POST .../cancel matches');
A.eq(matchTriggerHook('POST', '/api/hooks/' + TRG_A + '/jobs/' + JOB_1 + '/stop?key=abc'), { kind: 'cancel', triggerId: TRG_A, jobId: JOB_1 }, 'POST .../stop matches');

for (const [method, url, label] of [
  ['GET', '/api/hooks/' + TRG_A, 'GET on trigger hook stays blocked'],
  ['DELETE', '/api/hooks/' + TRG_A, 'DELETE on trigger hook root stays blocked'],
  ['GET', '/api/hooks/' + TRG_A + '/jobs/' + JOB_1, 'GET on hook job stays blocked'],
  ['POST', '/api/hooks/' + TRG_A + '/jobs/' + JOB_1, 'bare POST on hook job stays blocked'],
  ['PATCH', '/api/hooks/' + TRG_A + '/jobs/' + JOB_1, 'PATCH on hook job stays blocked'],
  ['POST', '/api/hooks/allow', 'neighboring /api/hooks/allow stays blocked'],
  ['DELETE', '/api/hooks/' + TRG_A + '/jobs/not-a-job-id', 'malformed jobId stays blocked'],
  ['POST', '/api/hooks/' + TRG_A + '/jobs/' + JOB_1 + '/decision', 'decision verb stays blocked']
]) {
  A.eq(matchTriggerHook(method, url), null, label);
}

// 2. Ownership guard: only jobs durably delivered by that exact trigger match.
const ownedJob = (over) => Object.assign({
  id: JOB_1,
  entry: 'trigger',
  status: 'running',
  outcome: 'running',
  text: 'secret internal brief that must never leak',
  runs: [{ agentId: 'writer', path: '/private/station/path' }],
  delivery: { triggerId: TRG_A, reservationId: 'a'.repeat(64), fingerprint: 'b'.repeat(64) }
}, over);

A.eq(ownedByTrigger(ownedJob(), TRG_A), true, 'owned trigger job matches its trigger');
A.eq(ownedByTrigger(ownedJob(), TRG_B), false, 'other trigger does not own trigger A job');
A.eq(ownedByTrigger(ownedJob({ entry: 'user' }), TRG_A), false, 'non-trigger entry is not owned');
A.eq(ownedByTrigger(ownedJob({ delivery: null }), TRG_A), false, 'folder/undelivered job without delivery is not owned');
A.eq(ownedByTrigger(null, TRG_A), false, 'missing job is not owned');

// 3. cancelTriggerJob behavior across all lifecycle states and failure modes.
{
  const r = cancelTriggerJob({ triggerId: TRG_A, jobId: JOB_1, getJob: () => null, storageIssue: () => false });
  A.eq(r.status, 404, 'missing job answers 404');
}
{
  const r = cancelTriggerJob({ triggerId: TRG_A, jobId: JOB_1, getJob: () => null, storageIssue: () => true });
  A.eq(r.status, 503, 'storage issue with missing job answers 503');
}
{
  let stopCalled = 0;
  const r = cancelTriggerJob({
    triggerId: TRG_B, jobId: JOB_1,
    getJob: () => ownedJob(),
    lineRunner: { stop() { stopCalled++; return true; } }
  });
  A.eq([r.status, stopCalled], [404, 0], 'cross-trigger cancel answers 404 without calling stop');
}
{
  let state = ownedJob();
  const r = cancelTriggerJob({
    triggerId: TRG_A, jobId: JOB_1,
    getJob: () => state,
    lineRunner: { stop(id, reason) { A.eq([id, reason], [JOB_1, 'user'], 'stop receives exact jobId and user reason'); state = ownedJob({ status: 'stopped', outcome: 'stopped' }); return true; } }
  });
  A.eq(r.status, 200, 'immediately settled stop answers 200');
  A.eq(r.body, { ok: true, stopRequested: true, jobId: JOB_1, status: 'stopped', outcome: 'stopped' }, 'external response omits internal job fields');
  A.eq(r.body.text, undefined, 'internal prompt text is never leaked');
  A.eq(r.body.runs, undefined, 'internal runs/paths are never leaked');
}
{
  const state = ownedJob();
  const r = cancelTriggerJob({
    triggerId: TRG_A, jobId: JOB_1,
    getJob: () => state,
    lineRunner: { stop: () => true }
  });
  A.eq([r.status, r.body.stopRequested, r.body.status], [202, true, 'running'], 'in-flight async stop answers 202');
}
{
  const state = ownedJob({ status: 'delivered', outcome: 'delivered' });
  let stopCalled = 0;
  const r = cancelTriggerJob({
    triggerId: TRG_A, jobId: JOB_1,
    getJob: () => state,
    lineRunner: { stop() { stopCalled++; return true; } }
  });
  A.eq([r.status, r.body.stopRequested, r.body.outcome, stopCalled], [200, false, 'delivered', 0], 'terminal job cancel is idempotent 200 with stopRequested:false');
}
{
  const state = ownedJob({ status: 'held', outcome: 'held', continuation: { revision: 3 } });
  let resumeArgs = null;
  const r = cancelTriggerJob({
    triggerId: TRG_A, jobId: JOB_1,
    getJob: () => state,
    lineResume: {
      resume(id, payload) {
        resumeArgs = { id, payload };
        return { ok: true, code: 202, stopped: true, job: ownedJob({ status: 'stopped', outcome: 'stopped' }) };
      }
    }
  });
  A.eq(resumeArgs, { id: JOB_1, payload: { action: 'stop', token: 'delete-' + JOB_1 + '-r3', revision: 3, note: '' } }, 'held job cancel reuses canonical STOP decision token');
  A.eq([r.status, r.body.ok, r.body.stopRequested, r.body.outcome], [200, true, true, 'stopped'], 'held job stop settles cleanly without leaking internal job');
  A.eq(r.body.job, undefined, 'held job stop does not return raw internal job object');
}
{
  const state = ownedJob({ status: 'interrupted', outcome: 'interrupted' });
  let closed = 0;
  const r = cancelTriggerJob({
    triggerId: TRG_A, jobId: JOB_1,
    getJob: () => state,
    isStuck: () => true,
    lineResume: { closeStuck(id) { closed++; A.eq(id, JOB_1, 'closeStuck receives jobId'); return { ok: true, code: 200, stopped: true, job: ownedJob({ status: 'stopped', outcome: 'stopped' }) }; } }
  });
  A.eq([r.status, r.body.stopRequested, closed], [200, true, 1], 'stuck interrupted job delegates to closeStuck');
}
{
  const notes = [];
  const r = cancelTriggerJob({
    triggerId: TRG_A, jobId: JOB_1,
    getJob: () => ownedJob(),
    lineRunner: { stop() { throw Object.assign(new Error('disk EIO'), { code: 'EIO' }); } },
    failNote: (tag, err) => notes.push({ tag, code: err.code })
  });
  A.eq([r.status, r.body.ok, notes.length, notes[0].tag], [503, false, 1, 'triggers.hook.cancel'], 'durable stop failure returns explicit 503 and notes failure');
}
{
  const r = cancelTriggerJob({
    triggerId: TRG_A, jobId: JOB_1,
    getJob: () => ownedJob(),
    isStuck: () => false,
    lineRunner: { stop: () => false }
  });
  A.eq([r.status, r.body.ok], [409, false], 'missing live owner returns 409');
}

// 4. Sidecar wiring check: secretMatches runs BEFORE cancelTriggerJob inside serveTriggerHook.
{
  const src = readSidecarSource();
  const fnStart = src.indexOf('async function serveTriggerHook(');
  A.ok(fnStart >= 0, 'serveTriggerHook exists in sidecar/index.js');
  const slice = src.slice(fnStart, fnStart + 1400);
  const secretAt = slice.indexOf('secretMatches(');
  const cancelAt = slice.indexOf('cancelTriggerJob(');
  A.ok(secretAt > 0 && cancelAt > secretAt, 'serveTriggerHook checks trigger secret before invoking cancelTriggerJob');
}

A.report('trigger-webhook-cancel-97');
