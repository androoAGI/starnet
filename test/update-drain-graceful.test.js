/* node test/update-drain-graceful.test.js — THE GRACEFUL DRAIN (sidecar/update-preparation.js, 0.16.1).
   prepare({ waitForRuns: true }) with live runs answers at once and DRAINS: no new run starts, the live ones finish, writes
   stay open, status names what it waits on; once the station is quiet the recovery point is captured exactly as an
   immediate prepare captures it. cancel thaws everything; force aborts the live runs; an unwatched drain ends itself. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Recovery = require('../sidecar/station-recovery.js');
const { writeFileDurable } = require('../sidecar/durable-write.js');
const { makeUpdatePreparation } = require('../sidecar/update-preparation.js');

const tick = () => new Promise(resolve => setImmediate(resolve));
async function until(pred, max) {
  for (let i = 0; i < (max || 4000); i++) { if (pred()) return true; await tick(); }
  return !!pred();
}

(async () => {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-update-drain-'));
  const workspace = path.join(sandbox, 'workspaces');
  fs.mkdirSync(workspace);
  fs.writeFileSync(path.join(workspace, 'agent.save.json'), JSON.stringify({ version: 5, updatedAt: 99, agent: { id: 'agent' } }));

  // one station host per case: a run table the test drives, a clock each drain poll advances
  function host(o) {
    const h = Object.assign({ clock: 1000, rows: [], extra: 0, aborted: 0, events: [], abortClears: true }, o || {});
    h.prep = makeUpdatePreparation({
      fs, path, recovery: h.recovery || Recovery, writeDurable: writeFileDurable, workspaceRoot: workspace,
      now: () => h.clock, newId: () => 'drain-' + (++host.seq), appVersion: () => '0.16.0',
      liveRuns: () => h.rows.length + h.extra,
      liveRunList: () => h.rows.map(r => Object.assign({ source: 'api', startedAt: 900, state: 'running' }, r)),
      abortRuns: () => { h.aborted++; h.events.push('abort'); if (h.abortClears) { h.rows = []; h.extra = 0; } },
      onFreeze: () => h.events.push('freeze'), onThaw: () => h.events.push('thaw'),
      drainSettleMs: h.settleMs != null ? h.settleMs : 100, drainLeaseMs: h.leaseMs || 600000, drainPollMs: 25,
      sleep: () => new Promise(resolve => setImmediate(() => { h.clock += 25; resolve(); }))
    });
    return h;
  }
  host.seq = 0;

  try {
    /* ---- 1. FREEZE: a drain answers at once, refuses new runs, lets the live work finish, keeps writes open ---- */
    {
      const h = host();
      h.rows = [{ runId: 'run-long', agentId: 'scout', lineId: 'line-a' }];
      const t0 = Date.now();
      const r = await h.prep.prepare({ targetVersion: '0.16.1', waitForRuns: true, browserStore: { 'starnet.save': '{"v":1}' } });
      A.ok(Date.now() - t0 < 1000, '(1) the drain answers at once, it never holds the prepare call open');
      A.eq([r.ok, r.draining, r.frozen, r.receipt], [true, true, false, undefined], '(1) the answer is a drain, not a receipt and not a refusal');
      A.eq(r.liveRuns.map(x => [x.runId, x.agentId]), [['run-long', 'scout']], '(1) it names the live run it waits on');
      A.eq(r.liveRunCount, 1, '(1) and the count');
      A.eq([h.prep.isDraining(), h.prep.isFrozen()], [true, false], '(1) soft barrier: draining, not frozen');
      A.eq(h.events, [], '(1) durable writes are NOT frozen while runs are still finishing');
      const newRun = h.prep.refusesRun({ runId: 'run-new', agentId: 'scout' });
      A.eq(newRun && newRun.code, 'UPDATE_DRAINING', '(1) a NEW run is refused while the station drains');
      A.ok(/live runs finish/.test(newRun.message) && /cancelled/.test(newRun.message), '(1) in words that say why and when runs start again');
      A.eq(h.prep.refusesRun({ agentId: 'scout', internal: true }) && h.prep.refusesRun({ agentId: 'scout', internal: true }).code, 'UPDATE_DRAINING', '(1) an anonymous internal run is new work too');
      A.eq(h.prep.refusesRun({ runId: 'run-long', agentId: 'scout' }), null, '(1) the live run itself (a turn queued behind it) still runs');
      A.eq(h.prep.refusesRun({ runId: 'worker-1', parentRunId: 'run-long', agentId: 'research' }), null, '(1) a worker the live run delegates runs');
      A.eq(h.prep.refusesRun({ runId: 'worker-1a', parentRunId: 'worker-1', agentId: 'research' }), null, '(1) and that worker\'s own worker');
      A.eq(h.prep.refusesRun({ runId: 'hop-2', lineId: 'line-a', agentId: 'writer' }), null, '(1) the next stage of the line the live run was walking runs');
      A.eq(h.prep.refusesRun({ runId: 'hop-x', lineId: 'line-b', agentId: 'writer' }).code, 'UPDATE_DRAINING', '(1) another line does not');
      const save = h.prep.beginRequest('POST', '/api/save');
      A.eq(save.ok, true, '(1) HTTP writes stay open (a permission answer, a STOP, the page\'s save)');
      save.release();
      const hook = h.prep.beginRequest('POST', '/api/hooks/trg_abc');
      A.eq([hook.ok, hook.code], [false, 'UPDATE_DRAINING'], '(1) a webhook is told to retry, never accepted into a job the drain would refuse');
      A.notThrows(() => hook.release(), '(1) and its refused ticket can still be released (serveTriggerHook releases in a finally)');
      const backup = await h.prep.createBackup({ dir: sandbox, browserStore: {} });
      A.eq([backup.ok, backup.code], [false, 'UPDATE_DRAINING'], '(1) a recovery bundle waits for the drain');
      const plain = await h.prep.prepare({ targetVersion: '0.16.1', browserStore: {} });
      A.eq([plain.ok, plain.code, plain.draining], [false, 'UPDATE_DRAINING', true], '(1) a plain prepare during a drain is told one is waiting');

      /* ---- 2. REPORT: status names the wait, keeps naming it while the run works ---- */
      for (let i = 0; i < 40; i++) await tick();
      const s = h.prep.status();
      A.eq([s.draining, s.ready, s.frozen, s.receipt], [true, false, false, null], '(2) status: draining, not ready');
      A.eq(s.liveRuns.map(x => x.runId), ['run-long'], '(2) status lists the live run');
      A.eq([s.liveRunCount, s.drain.targetVersion, s.drain.forced], [1, '0.16.1', false], '(2) its count, the target and that nothing was forced');
      A.eq(h.events, [], '(2) still nothing frozen while the run works');

      /* ---- 3. CAPTURE: the run ends, the station settles, the recovery point is captured as an immediate prepare does ---- */
      h.prep.prepare({ targetVersion: '0.16.1', waitForRuns: true, browserStore: { 'starnet.save': '{"v":2}', 'starnet.prefs': '{}' } });
      h.rows = [];
      await tick(); await tick();
      A.eq(h.prep.status().ready, false, '(3) not captured the instant the run ends: the station settles first');
      A.ok(await until(() => h.prep.status().ready), '(3) once quiet, status reports ready');
      const done = h.prep.status();
      A.eq([done.draining, done.frozen, done.lastDrain && done.lastDrain.outcome], [false, true, 'captured'], '(3) the drain ended in a capture');
      A.eq(h.events, ['freeze'], '(3) durable writes froze only after the runs ended');
      A.eq([done.receipt.liveRuns, done.receipt.activeMutations, done.receipt.targetVersion], [0, 0, '0.16.1'], '(3) the receipt is quiescent and bound to the target');
      A.ok(fs.existsSync(done.receipt.snapshot.file) && fs.existsSync(done.receipt.receiptFile), '(3) bundle and receipt are on disk');
      const bundle = Recovery.readBundle(done.receipt.snapshot.file);
      A.eq(bundle.browser.map(b => b.key), ['starnet.prefs', 'starnet.save'], '(3) it carries the window state the page sent LAST, not the state at the drain\'s start');
      A.eq(bundle.files.some(f => f.path === 'agent.save.json'), true, '(3) and the workspace');
      A.eq(h.prep.beginRequest('POST', '/api/roster').code, 'UPDATE_MUTATIONS_FROZEN', '(3) after the capture writes are frozen, as after any prepare');
      A.notThrows(() => h.prep.beginRequest('POST', '/api/hooks/trg_abc').release(), '(3) a frozen refusal can be released too');
      A.eq(h.prep.refusesRun({ runId: 'run-long' }).code, 'UPDATE_MUTATIONS_FROZEN', '(3) and no run starts at all');
      const again = await h.prep.prepare({ targetVersion: '0.16.1', browserStore: {} });
      A.eq([again.ok, again.reused, again.receipt.id], [true, true, done.receipt.id], '(3) a later prepare gets the same receipt');
      h.prep.cancel();
    }

    /* ---- 3b. the quiet must HOLD for the settle window: a run that starts again resets it ---- */
    {
      const h = host({ settleMs: 500 });
      h.rows = [{ runId: 'a', agentId: 'scout' }];
      await h.prep.prepare({ waitForRuns: true, browserStore: {} });
      h.rows = [];
      for (let i = 0; i < 8; i++) await tick();   // 200 ms quiet
      h.extra = 1;                                  // a queued turn (admitted before the drain) begins
      for (let i = 0; i < 40; i++) await tick();
      A.eq(h.prep.status().drain.quietSince, null, '(3b) a live run again clears the quiet clock');
      h.extra = 0;
      A.ok(await until(() => h.prep.status().ready), '(3b) and it captures once quiet for the whole window');
      h.prep.cancel();
    }

    /* ---- 4. CANCEL: thaws cleanly, nothing left half-frozen, the drain never captures later ---- */
    {
      const h = host();
      h.rows = [{ runId: 'run-c', agentId: 'scout' }];
      const r = await h.prep.prepare({ waitForRuns: true, browserStore: {} });
      const c = h.prep.cancel();
      A.eq([c.ok, c.frozen, c.draining], [true, false, false], '(4) cancel answers thawed');
      A.eq([h.prep.isDraining(), h.prep.isFrozen()], [false, false], '(4) no barrier of either kind is left');
      A.eq(h.prep.refusesRun({ runId: 'run-new' }), null, '(4) new runs are allowed again');
      const hook = h.prep.beginRequest('POST', '/api/hooks/trg_abc');
      A.eq(hook.ok, true, '(4) webhooks are accepted again');
      hook.release();
      const s = h.prep.status();
      A.eq([s.lastDrain.outcome, s.lastDrain.id], ['cancelled', r.drain.id], '(4) status says this drain was cancelled');
      h.rows = [];
      for (let i = 0; i < 60; i++) await tick();
      A.eq([h.prep.status().receipt, h.prep.isFrozen()], [null, false], '(4) the cancelled drain never captures when the runs end later');
      A.eq(h.events.includes('freeze'), false, '(4) durable writes were never frozen');
      const backup = await h.prep.createBackup({ dir: path.join(sandbox, 'backups-' + host.seq), browserStore: {} });
      A.ok(backup.code !== 'UPDATE_DRAINING' && backup.code !== 'RECOVERY_BARRIER_BUSY', '(4) the barrier is free for other work (' + (backup.code || 'ok') + ')');
    }

    /* ---- 5. FORCE: INSTALL ANYWAY during a drain aborts the live runs, then the drain captures ---- */
    {
      const h = host();
      h.rows = [{ runId: 'run-f', agentId: 'scout' }, { runId: 'run-g', agentId: 'writer' }];
      await h.prep.prepare({ waitForRuns: true, browserStore: {} });
      A.eq(h.aborted, 0, '(5) waiting aborts nothing');
      const f = await h.prep.prepare({ force: true, browserStore: {} });
      A.eq([f.ok, f.draining, f.drain.forced], [true, true, true], '(5) force answers at once and says it was forced');
      A.eq(h.aborted, 1, '(5) the live runs were aborted on demand');
      A.ok(await until(() => h.prep.status().ready), '(5) the aborted runs settle and the drain captures');
      A.eq(h.events, ['abort', 'freeze'], '(5) abort, settle, THEN freeze');
      h.prep.cancel();
    }

    /* ---- 6. an unwatched drain ends itself: the window that asked was closed ---- */
    {
      const h = host({ leaseMs: 300 });
      h.rows = [{ runId: 'run-l', agentId: 'scout' }];
      await h.prep.prepare({ waitForRuns: true, browserStore: {} });
      for (let i = 0; i < 6; i++) { await tick(); h.prep.status(); }
      A.eq(h.prep.isDraining(), true, '(6) a watched drain keeps waiting');
      A.ok(await until(() => !h.prep.isDraining(), 200), '(6) nobody reads it for the lease: it ends');
      const s = h.prep.status();
      A.eq([s.lastDrain.outcome, s.frozen, s.draining], ['abandoned', false, false], '(6) said as abandoned, everything thawed');
      A.eq(h.prep.refusesRun({ runId: 'run-new' }), null, '(6) new runs start again');
    }

    /* ---- 7. a capture that fails after the drain: thawed and said, never a silent freeze ---- */
    {
      const broken = Object.assign({}, Recovery, { capture: () => { throw Object.assign(new Error('disk said no'), { code: 'EACCES' }); } });
      const h = host({ recovery: broken });
      h.rows = [{ runId: 'run-x', agentId: 'scout' }];
      await h.prep.prepare({ waitForRuns: true, browserStore: { 'starnet.save': '{}' } });
      h.rows = [];
      A.ok(await until(() => !!h.prep.status().lastDrain), '(7) the drain ends');
      const s = h.prep.status();
      A.eq([s.lastDrain.outcome, s.lastDrain.code, s.frozen, s.ready], ['failed', 'EACCES', false, false], '(7) failed, with its code, and thawed');
      A.eq(h.events, ['freeze', 'thaw'], '(7) the freeze it took was given back');
      A.eq(h.prep.refusesRun({ runId: 'run-new' }), null, '(7) runs start again');
    }

    // Desktop owns the last save. Quiet alone cannot freeze the station while the page is absent.
    for (const force of [false, true]) {
      const h = host({ extra: 1 });
      const opts = { targetVersion: '0.17.1', pageFinalize: true, waitForRuns: !force, force };
      const start = await h.prep.prepare(opts);
      A.ok(start.draining && start.drain.id, 'desktop starts a wait even for unnamed runs and forced stops');
      if (!start.draining) { h.prep.cancel(); continue; }
      const finish = { ...opts, force: false, finalize: true, drainId: start.drain.id, browserStore: { 'starnet.final': 'latest' } };
      A.eq((await h.prep.prepare({ ...finish, drainId: 99 })).ok, false, 'stale finalize is refused');
      A.eq((await h.prep.prepare({ ...finish, targetVersion: 'different' })).ok, false, 'wrong target is refused');
      A.eq((await h.prep.prepare(finish)).draining, true, 'early finalization cannot skip the settling period');
      h.extra = 0;
      await until(() => h.prep.status().drain?.canFinalize, 20);
      A.eq(h.prep.isFrozen(), false, 'quiet alone cannot capture');
      const save = h.prep.beginRequest('POST', '/api/save');
      A.eq((await h.prep.prepare(finish)).draining, true, 'outstanding save sends the page back to waiting');
      await tick(); await tick(); // the final HTTP save outlives a drain poll
      save.release();
      A.eq(h.prep.status().drain?.canFinalize, true, 'a slow final save cannot keep restarting the settle period');
      const done = await h.prep.prepare(finish);
      A.ok(done.receipt && done.frozen, 'verified desktop finalization captures once');
      if (done.receipt) A.eq(Recovery.readBundle(done.receipt.snapshot.file).browser.map(x => x.key), ['starnet.final'], 'only the final browser state is captured');
      A.eq(h.prep.cancel(99).ok, false, 'late cancel from another drain cannot thaw this capture');
      h.prep.cancel(start.drain.id);
      A.eq((await h.prep.prepare(finish)).ok, false, 'late finalization after cancel cannot refreeze');
      A.eq(h.prep.isFrozen(), false, 'still writable after late finalization');
    }
    {
      const h = host({ extra: 1, leaseMs: 500 });
      await h.prep.prepare({ waitForRuns: true, pageFinalize: true });
      h.extra = 0;
      await until(() => !h.prep.isDraining());
      A.eq([h.prep.isFrozen(), h.prep.status().lastDrain?.outcome], [false, 'abandoned'], 'unwatched desktop wait expires even when the last run finishes');
    }

    /* ---- 8. waitForRuns on a quiet station is the plain prepare: an immediate receipt ---- */
    {
      const h = host();
      const r = await h.prep.prepare({ targetVersion: '0.16.1', waitForRuns: true, browserStore: {} });
      A.eq([r.ok, r.frozen, !!r.receipt, r.draining], [true, true, true, undefined], '(8) nothing live: captured at once, no drain');
      h.prep.cancel();
      const legacy = await host({ rows: [{ runId: 'z', agentId: 'scout' }] }).prep.prepare({ browserStore: {} });
      A.eq(legacy.code, 'UPDATE_RUNS_ACTIVE', '(8) without waitForRuns live runs still refuse, as before');
    }
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
  A.report('update-drain-graceful.test');
})().catch(e => { console.error(e); process.exit(1); });
