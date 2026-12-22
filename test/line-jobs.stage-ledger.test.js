/* node test/line-jobs.stage-ledger.test.js — A JOB THAT IS OUT NAMES THE STAGE WORKING ON IT (GitHub #191; invariant
   stage-is-written-before-it-runs).

   THE FAMILY. A work line's job kept its stages only in memory until it ended: the saved record said runs: [] while a worker ran, the
   run's recovery journal named no bay, line or job, and a station that died mid-stage left "the station stopped while this job was out"
   over a record that could not say where, or what the finished stages had cost. ONE resolver closes it: LineJobs.stage, written through
   the job book's began() BEFORE a stage's run starts (the hub for the entry run, runLineJob for every hop, the routine seam for a fire)
   and through track() when the run reported back.

   Proven here on the REAL router, chain, LineRunner and LineJobs (test/helpers/line-hold-rig.js: only the provider and the clock are fake):

     1. ORDER. At the moment of every provider call the SAVED record already names that call's run, agent and bay as 'running', beside
        every earlier stage as 'done' with what it cost; the call itself carries the job's id (the run journal's lineJobId).
     2. FAIL CLOSED. A stage whose record cannot be saved is not run: no provider call, and the job stops with that reason.
     3. THE END. A finished job keeps no ledger (its runs are the durable rows); a held job reads its stages off its saved walk.
     4. BOOT. A job the station stopped under names the stage it stopped in (sentence, stop.agentId / dockId), keeps the finished stages
        and their spend, and lists them as its steps; a resumed walk's open intent is 'uncertain' and is named; a record written before
        the ledger says exactly what it always said.
     5. THE PURE RULE. stage() writes nothing on a job that is not running, on a saved walk, or for a run it does not know; a new entry
        attempt replaces one that never reported back.
     6. EVERY DOOR. The hub writes its entry stage before runOnce, the routine seam writes its fire's, the host wires the stage port to
        the verified writer, and the run journal's BEGIN names line, bay, crate and job.

   Red on the code before this lane: LineJobs.stage and the book's began() do not exist (section 1 fails at its first read). */
'use strict';
const A = require('./_assert.js');
const J = require('../sidecar/routing/linejobs.js');
const LineRunner = require('../sidecar/routing/line-runner.js');
const { makeRig, geometry, AFTER } = require('./helpers/line-hold-rig.js');
const Source = require('./helpers/source.js');

const APPROVED = 'fine\nVERDICT: approved', BLOCKED = 'no\nVERDICT: blocked';
const shape = stages => (stages || []).map(s => [s.agentId, s.dockId, s.state]);

// one job down the AFTER floor (INBOX -> drafter p2 -> reviewer p3 -> gate -> publisher p6 -> OUTBOX), entered at the DRAFTER as the hub
// enters it: open, began (the entry stage), the entry "run", track, then the walk
async function send(rig, o) {
  const entryRun = 'run-entry-' + (++send.n), streamId = 'ledger-stream-' + send.n;
  const job = rig.runner.open({ line: rig.lineId, entry: 'sample', text: 'write a post', streamId });
  rig.runner.began(job, { runId: entryRun, agentId: 'drafter', dockId: 'p2', entry: true });
  if (o && o.atEntry) o.atEntry(job, entryRun);
  rig.rows.set(entryRun, { runId: entryRun, streamId, agentId: 'drafter', dockId: 'p2', reason: 'done', outcome: 'succeeded', startedAt: 1, usd: 0.02, projectRoot: rig.dir });
  rig.runner.track(job, entryRun, { text: 'a first draft', usd: 0.02, outcome: 'succeeded', reason: 'done' });
  const line = await rig.runner.runLineJob({ job, seed: { agentId: 'drafter', dockId: 'p2', lineId: rig.lineId, runId: entryRun, streamId, since: 1, text: 'a first draft',
    originalText: 'write a post', entryUsd: 0.02, entryTrusted: true, hostPowerKept: true, origin: {}, taints: [] }, profile: rig.runner.profiles.channel({}) });
  return { job, line, entryRun };
}
send.n = 0;
const floor = () => ({ floor: geometry({ maxIter: 2 }, AFTER), entry: { agentId: 'drafter', dockId: 'p2' } });

(async () => {
  A.ok(typeof J.stage === 'function', 'LineJobs has the stage ledger\'s one mutation');
  if (typeof J.stage !== 'function') return A.report('line-jobs.stage-ledger');

  /* ---- 1. ORDER: the saved record names the stage before its provider call ---- */
  {
    const rig = makeRig(floor());
    A.ok(typeof rig.runner.began === 'function', 'the job book has began()');
    rig.reply = x => x.agentId === 'reviewer' ? APPROVED : 'the post is live';
    const seenAt = [];
    rig.beforeCall = x => { const rec = rig.record(open.job.id); seenAt.push({ call: [x.agentId, x.dockId, x.runId, x.lineJobId], status: rec.status, stages: (rec.stages || []).map(s => Object.assign({}, s)) }); };
    const open = { job: null };
    const ran = await send(rig, { atEntry: (job, entryRun) => {
      open.job = job;
      const rec = rig.record(job.id);
      A.eq([rec.status, shape(rec.stages), rec.stages[0].runId, rec.stages[0].entry], ['running', [['drafter', 'p2', 'running']], entryRun, true], 'the entry stage is on the saved record before its run');
    } });
    A.eq(seenAt.map(s => s.call[0]), ['reviewer', 'publisher'], 'both later stages reached the provider');
    A.eq(seenAt.map(s => [s.status, shape(s.stages)]), [
      ['running', [['drafter', 'p2', 'done'], ['reviewer', 'p3', 'running']]],
      ['running', [['drafter', 'p2', 'done'], ['reviewer', 'p3', 'done'], ['publisher', 'p6', 'running']]]],
    'at each provider call the saved record already names that stage as running, beside every finished one');
    A.ok(seenAt.every(s => s.stages[s.stages.length - 1].runId === s.call[2]), 'the running stage names the very run that is calling the provider');
    A.ok(seenAt.every(s => s.call[3] === ran.job.id), 'and the run carries its job\'s id (the journal\'s lineJobId)');
    A.eq(seenAt[1].stages.slice(0, 2).map(s => [s.outcome, s.usd]), [['succeeded', 0.02], ['succeeded', 0.01]], 'a finished stage keeps how it ended and what it cost');
    A.eq(rig.record(ran.job.id).stages.map(s => s.state), ['done', 'done', 'done'], 'before the settle every stage has reported back');
    /* ---- 3a. THE END: a finished job keeps no ledger ---- */
    const res = rig.settle(ran.job, ran.line), rec = rig.record(ran.job.id);
    A.eq([res.delivered, rec.status, Object.prototype.hasOwnProperty.call(rec, 'stages'), rec.runs.map(r => r.agentId)], [true, 'delivered', false, ['publisher', 'reviewer', 'drafter']], 'delivered: the ledger is gone, the runs are the record');
  }

  /* ---- 1b. A DOOR THAT REPORTS NO ENTRY VERDICT (a routine's fire): the walk itself marks the entry stage done ---- */
  {
    const rig = makeRig(floor());
    rig.reply = x => x.agentId === 'reviewer' ? APPROVED : 'live';
    const entryRun = 'run-fire-1', streamId = 'cron-run-fire-1', seenAt = [];
    const job = rig.runner.open({ line: rig.lineId, entry: 'schedule', text: 'the nightly post', streamId });
    rig.runner.track(job, entryRun);   // the routine seam: the run is tracked with no verdict, then written down as begun
    rig.runner.began(job, { runId: entryRun, agentId: 'drafter', dockId: 'p2', entry: true });
    rig.rows.set(entryRun, { runId: entryRun, streamId, agentId: 'drafter', dockId: 'p2', reason: 'done', outcome: 'succeeded', startedAt: 1, usd: 0.02, projectRoot: rig.dir });
    rig.beforeCall = () => seenAt.push(shape(rig.record(job.id).stages));
    const line = await rig.runner.runLineJob({ job, seed: { agentId: 'drafter', dockId: 'p2', lineId: rig.lineId, runId: entryRun, streamId, since: 1, text: 'a first draft',
      originalText: 'the nightly post', entryUsd: 0.02, origin: rig.facts.schedule(entryRun), taints: [] }, profile: rig.runner.profiles.channel({}) });
    A.eq(seenAt[0], [['drafter', 'p2', 'done'], ['reviewer', 'p3', 'running']], 'when the reviewer calls the provider the fire\'s entry stage already reads done, never still running');
    A.eq(rig.settle(job, line).delivered, true, 'and the routine\'s job delivers as it always did');
  }

  /* ---- 2. FAIL CLOSED: a stage whose record cannot be saved does not run ---- */
  {
    const rig = makeRig(floor());
    rig.reply = () => APPROVED;
    const write = rig.jobs.stage;
    rig.jobs.stage = (id, s) => { if (s.begin && s.agentId === 'reviewer') throw new Error('disk refused'); return write(id, s); };
    const ran = await send(rig), res = rig.settle(ran.job, ran.line), rec = rig.record(ran.job.id);
    A.eq(rig.calls, [], 'no provider call was made for the stage that could not be written down (nor for any after it)');
    A.eq([res.delivered, rec.status, rec.stop && rec.stop.code], [false, 'stopped', 'station_fault'], 'the job stops as a station fault (the station stopped it, nobody failed)');
    A.ok(String(rec.error).includes(LineRunner.STAGE_UNSAVED), 'and says why, in the one sentence a resumed stage uses: ' + rec.error);
    // a host with no stage port (an older host, a test double) runs exactly as before
    const old = makeRig(Object.assign(floor(), { stages: false }));
    old.reply = x => x.agentId === 'reviewer' ? APPROVED : 'live';
    const ranOld = await send(old);
    A.eq([old.calls, old.settle(ranOld.job, ranOld.line).delivered, Object.prototype.hasOwnProperty.call(old.record(ranOld.job.id), 'stages')], [['reviewer', 'publisher'], true, false], 'no stage port: the line runs and delivers as it always did');
  }

  /* ---- 3b. A HELD job reads its stages off its saved walk ---- */
  let heldState = null, heldId = '';
  {
    const rig = makeRig(floor());
    rig.reply = () => BLOCKED;
    const ran = await send(rig);
    rig.settle(ran.job, ran.line);
    const rec = rig.record(ran.job.id);
    A.eq([rec.status, shape(rec.stages), rec.stages.map(s => s.runId)], ['held', [['drafter', 'p2', 'done'], ['reviewer', 'p3', 'done']], rec.continuation.attempts.map(a => a.runId)], 'held: the stages are the saved walk\'s attempts, one ledger');
    heldState = rig.state(); heldId = ran.job.id;
  }

  /* ---- 4. BOOT: the stage the station stopped in ---- */
  {
    const base = { id: 'job-aaaaaaaaaaaa', line: 'L1', text: 'write', streamId: 's1', status: 'running', outcome: 'running', startedAt: 10, entry: 'sample' };
    const out = J.normalizeAll(J.boot(J.normalizeAll({ jobs: [Object.assign({}, base, { stages: [
      { runId: 'run-1', agentId: 'drafter', dockId: 'p2', name: 'Drafter', entry: true, state: 'done', at: 11, endedAt: 12, outcome: 'succeeded', usd: 0.25 },
      { runId: 'run-2', agentId: 'reviewer', dockId: 'p3', name: 'Reviewer', state: 'running', at: 13 }] })] }), 99).state);
    const j = out.jobs[0];
    A.eq([j.status, j.outcome, j.endedAt, j.stop], ['interrupted', 'interrupted', 99, { code: 'restart', why: 'the station stopped while Reviewer was working on this job — send it again', agentId: 'reviewer', dockId: 'p3' }], 'the stop names the stage and the bay the station stopped in');
    A.eq([j.error, shape(j.stages), j.usd], [j.stop.why, [['drafter', 'p2', 'done'], ['reviewer', 'p3', 'interrupted']], 0.25], 'the record keeps what ran, says which stage was cut, and counts what the finished stage cost');
    A.eq(j.runs.map(r => [r.runId, r.agentId, r.dockId, r.outcome, r.usd]), [['run-2', 'reviewer', 'p3', 'interrupted', 0], ['run-1', 'drafter', 'p2', 'succeeded', 0.25]], 'and lists both as its steps, newest first');
    A.eq(JSON.stringify(J.normalizeAll(J.boot(out, 200).state)), JSON.stringify(out), 'a second boot changes nothing');
    // the stage was with an outside agent (sidecar/agy/steps.js, 0.17 A1): the sentence says what it had done, and never "send it again" first
    const cut = J.boot(J.normalizeAll({ jobs: [Object.assign({}, base, { stages: [{ runId: 'run-3', agentId: 'nova', dockId: 'p2', name: 'Nova', state: 'running', at: 11 }] })] }), 99, null,
      id => 'It was not started again. Antigravity had already done: git push origin main (' + id + '). Trying again may repeat that.').state.jobs[0];
    A.eq([cut.status, cut.error], ['interrupted', 'the station stopped while Nova was working on this job. It was not started again. Antigravity had already done: git push origin main (run-3). Trying again may repeat that.'], 'an outside agent\'s stage says what it had done');
    // a record written before the ledger: exactly the old sentence, no stage invented
    const legacy = J.boot(J.normalizeAll({ jobs: [base] }), 99).state.jobs[0];
    A.eq([legacy.stop, legacy.error, legacy.runs, Object.prototype.hasOwnProperty.call(legacy, 'stages')], [{ code: 'restart', why: 'the station stopped while this job was out — send it again' }, 'the station stopped while this job was out — send it again', [], false], 'a record with no ledger says what it always said');
    // a split had two stages out: both are cut, the sentence names the later one
    const split = J.boot(J.normalizeAll({ jobs: [Object.assign({}, base, { stages: [
      { runId: 'run-1', agentId: 'alpha', dockId: 'p2', state: 'running', at: 11 }, { runId: 'run-2', agentId: 'beta', dockId: 'p3', state: 'running', at: 12 }] })] }), 99).state.jobs[0];
    A.eq([split.stages.map(s => s.state), split.stop.agentId], [['interrupted', 'interrupted'], 'beta'], 'two stages out at once are both cut');
    // the held job is left alone
    const kept = J.boot(heldState, 500);
    A.eq([kept.changed, J.get(kept.state, heldId).status], [false, 'held'], 'boot leaves a held job as it is');
  }

  /* ---- 5. THE PURE RULE ---- */
  {
    const started = J.start({ jobs: [] }, { id: 'job-bbbbbbbbbbbb', line: 'L1', text: 't', streamId: 's', at: 5, entry: 'sample' }).state;
    const one = J.stage(started, 'job-bbbbbbbbbbbb', { begin: true, runId: 'run-a', agentId: 'drafter', dockId: 'p2', entry: true, at: 6 });
    A.eq(shape(one.job.stages), [['drafter', 'p2', 'running']], 'begin writes a running stage');
    const retry = J.stage(one.state, 'job-bbbbbbbbbbbb', { begin: true, runId: 'run-b', agentId: 'drafter', dockId: 'p2', entry: true, at: 7 });
    A.eq(retry.job.stages.map(s => s.runId), ['run-b'], 'a new entry attempt replaces the one that never reported back');
    const done = J.stage(retry.state, 'job-bbbbbbbbbbbb', { runId: 'run-b', at: 9, outcome: 'succeeded', usd: 0.5 });
    A.eq(done.job.stages.map(s => [s.state, s.endedAt, s.outcome, s.usd]), [['done', 9, 'succeeded', 0.5]], 'the end marks it done with its outcome and cost');
    A.eq([J.stage(done.state, 'job-bbbbbbbbbbbb', { runId: 'run-b', at: 10, outcome: 'failed', usd: 9 }).job, J.stage(done.state, 'job-bbbbbbbbbbbb', { runId: 'run-zz', at: 10, outcome: 'failed' }).job], [null, null], 'a stage is ended once, and an unknown run ends nothing');
    A.eq(J.stage(done.state, 'job-cccccccccccc', { begin: true, runId: 'run-c', agentId: 'x', at: 1 }).job, null, 'no such job: nothing');
    A.eq(J.stage(done.state, 'job-bbbbbbbbbbbb', { begin: true, runId: 'bad id!', agentId: 'x', at: 1 }).job, null, 'a run id that is not one writes nothing');
    const finished = J.finish(done.state, 'job-bbbbbbbbbbbb', { status: 'delivered', outcome: 'delivered', at: 20, usd: 0.5, output: 'x', runs: [] });
    A.eq([Object.prototype.hasOwnProperty.call(finished.job, 'stages'), J.stage(finished.state, 'job-bbbbbbbbbbbb', { begin: true, runId: 'run-d', agentId: 'x', at: 21 }).job], [false, null], 'a finished job has no ledger and takes no stage');
    A.eq(J.stage(heldState, heldId, { begin: true, runId: 'run-e', agentId: 'x', at: 1 }).job, null, 'a job with a saved walk keeps its own attempts: stage() writes nothing on it');
    const many = Array.from({ length: 60 }, (_, i) => i).reduce((st, i) => J.stage(st, 'job-bbbbbbbbbbbb', { begin: true, runId: 'run-m' + i, agentId: 'drafter', at: 30 + i }).state, started);
    A.eq(J.get(many, 'job-bbbbbbbbbbbb').stages.length, 40, 'the ledger is bounded like the runs: the newest 40 stages');
  }

  /* ---- 6. EVERY DOOR writes its stage, and the journal names where the run works ---- */
  {
    const index = Source.readSidecarIndex(), hub = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'sidecar', 'channels', 'hub.js'), 'utf8');
    A.ok(/stage: \(id, stage\) => lineJobsSet\(state => LineJobs\.stage\(state, id, stage\)\)/.test(index), 'the host wires the stage port to the verified job writer');
    const began = hub.indexOf('lineRunner.began(lineJob, { runId: runId, agentId: agentId, dockId: dockId || null, entry: true })'), ran = hub.indexOf('entryRan = await runOnce({');
    A.ok(began > 0 && ran > began, 'the hub writes the entry stage before the entry run (every chat, Send a Job, a trigger, SEND TO)');
    A.ok(/if \(stageSaved\) try \{\s*entryRan = await runOnce\(/.test(hub), 'and runs nothing when it could not be written');
    A.ok(/lineJobId: lineJob \? lineJob\.id : undefined/.test(hub), 'the entry run carries its job\'s id');
    A.ok(/lineRunner\.began\(job, \{ runId, agentId, dockId: dk \|\| admit\.dockOf\(agentId\) \|\| null, entry: true \}\)/.test(index), 'a routine\'s fire writes its entry stage');
    const begin = index.slice(index.indexOf('runJournal.begin({'), index.indexOf('runJournal.checkpoint(runId, { phase: \'initial\''));
    for (const field of ['lineId:', 'dockId:', 'workitemId:', 'lineJobId:']) A.ok(begin.includes(field), 'the run journal\'s BEGIN names ' + field.slice(0, -1));
  }
  /* ---- 7. THE WORKFLOWS WINDOW says it (the window's own code over the booted record) ---- */
  {
    const { openWindow } = require('./helpers/workflows-window.js');
    const win = openWindow({ present: [{ id: 'drafter', name: 'Drafter' }, { id: 'reviewer', name: 'Reviewer' }] });
    const base = { id: 'job-dddddddddddd', line: 'L1', text: 'write a post', streamId: 's1', status: 'running', outcome: 'running', startedAt: 10, entry: 'sample' };
    const cut = J.normalizeAll(J.boot(J.normalizeAll({ jobs: [Object.assign({}, base, { stages: [
      { runId: 'run-1', agentId: 'drafter', dockId: 'p2', name: 'Drafter', entry: true, state: 'done', at: 11, endedAt: 12, outcome: 'succeeded', usd: 0.25 },
      { runId: 'run-2', agentId: 'reviewer', dockId: 'p3', name: 'Reviewer', state: 'running', at: 13 }] })] }), 99).state).jobs[0];
    const said = win.page(cut);
    A.ok(/INTERRUPTED 2 steps/.test(said) && said.includes('The station stopped while Reviewer was working on this job'), 'the job page names the stage the station stopped in and counts both steps: ' + said.slice(0, 160));
    A.ok(/1 · DRAFTER/i.test(said) && /2 · REVIEWER was interrupted/i.test(said), 'and lists the step that ran and the one that was cut');
    const legacy = J.boot(J.normalizeAll({ jobs: [base] }), 99).state.jobs[0];
    A.ok(/INTERRUPTED 0 steps/.test(win.page(legacy)) && win.page(legacy).includes('The station stopped while this job was out'), 'a record with no ledger reads as it always did');
  }
  A.report('line-jobs.stage-ledger');
})().catch(error => { console.error(error && error.stack || error); process.exitCode = 1; });
