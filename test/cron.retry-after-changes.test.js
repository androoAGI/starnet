/* node test/cron.retry-after-changes.test.js — NO AUTOMATIC RETRY ONCE THE RUN HAS CHANGED SOMETHING (2026-12-10).

   A scheduled run that fails with a retryable error is fired again 90 s / 4.5 min / 13.5 min later, and that retry is a new
   run from its first turn: whatever the failed attempt had already done, it does again (the message twice, the command
   twice). The rule (sidecar/replay-safety.js): a fire that started a call which is not repeatable gets no automatic retry.

   Three layers, all headless:
     1. replay-safety.js over the REAL declared tool catalogue: what counts as repeatable, and that unknown names do not;
     2. the REAL driver + store: which fires still retry, which are held, what the record then says;
     3. the host wiring in sidecar/index.js (read as text). */
'use strict';
const A = require('./_assert.js');
const { makeClock } = require('../shared/clock-rng.js');
const cron = require('../sidecar/cron.js');
const cronStore = require('../sidecar/cron-store.js');
const { makeCronDriver } = require('../sidecar/cron-driver.js');
const { makeReplaySafety, REPEATABLE_WRITES } = require('../sidecar/replay-safety.js');
const { buildCatalog } = require('../sidecar/tools/catalog.js');
const { readSidecarSource } = require('./helpers/source');

const T0 = 1700000000000, MIN = 60000, HOUR = 60 * MIN;
const iso = ms => new Date(ms).toISOString();
const flush = () => new Promise(r => setImmediate(() => setImmediate(r)));

// the connector half as the host wires it: an observation, a write the ledger dedupes, or neither (a command execution)
const connectorRole = n => /__(get|list|read|search)_/.test(n) ? 'observe' : /__(run_command|exec)$/.test(n) ? '' : 'write';
const safety = makeReplaySafety({ buildCatalog, connectorRole });

(async function () {

  /* ---- 1. what is repeatable ---- */
  {
    const R = safety.repeatable;
    A.eq([R('fs.read'), R('fs_read'), R('web_search'), R('web_fetch'), R('browser_snapshot'), R('routine_list')], [true, true, true, true, true, true], 'reading is repeatable, by dotted and by wire name');
    A.eq([R('fs_write'), R('fs_append'), R('fs_edit'), R('shell_exec'), R('code_run'), R('channel_send'), R('web_request'), R('image_generate'), R('routine_create'), R('browser_click'), R('team_dispatch')],
      [false, false, false, false, false, false, false, false, false, false, false], 'writing, running, sending, spending and clicking are not');
    A.eq([R('todo'), R('deliverable_note'), R('routine.notepad'), R('routine_notepad')], [true, true, true, true], 'the run\'s own checklist and receipt, and the routine\'s own notepad, are');
    A.eq([R('plugin_weather_post'), R('no.such.tool'), R(''), R(null), R(undefined)], [false, false, false, false, false], 'a name nobody declared may have changed something');
    A.eq([R('mcp__crm__get_invoice'), R('mcp__crm__create_invoice'), R('mcp__box__run_command')], [true, true, false], 'a connector read and a ledger-protected connector write are repeatable; a connector command is not');
    A.eq(makeReplaySafety({ buildCatalog }).repeatable('mcp__crm__create_invoice'), false, 'with no ledger answering for it, a connector call is not');

    // census: the write-scope exceptions are exactly the three bookkeeping tools, and each is a real declared write tool
    const reg = buildCatalog();
    for (const name of Object.keys(REPEATABLE_WRITES)) {
      const t = reg.get(name);
      A.ok(t && t.scope === 'write' && t.impact === 'none' && !t.requiresConsent, name + ' is a declared write tool with no outside effect and no consent prompt');
    }
    A.eq(Object.keys(REPEATABLE_WRITES).sort(), ['deliverable_note', 'routine.notepad', 'todo'], 'the exception list is these three and no more (a new one is a decision, not a drift)');
    const wrongly = reg.list().filter(t => t.scope !== 'read' && !REPEATABLE_WRITES[t.name] && R(t.name)).map(t => t.name);
    A.eq(wrongly, [], 'no other write or execute tool is repeatable');
    const reads = reg.list().filter(t => t.scope === 'read');
    A.ok(reads.length >= 40 && reads.every(t => R(t.name)), 'every declared read tool is (' + reads.length + ')');

    // a catalogue that cannot be built: nothing is repeatable, the failure is noted, and the next call tries again
    let fails = 0, built = 0;
    const flaky = makeReplaySafety({ buildCatalog: () => { built++; if (built === 1) throw new Error('catalogue down'); return buildCatalog(); }, onError: () => { fails++; } });
    A.eq([flaky.repeatable('fs_read'), fails], [false, 1], 'no catalogue = not repeatable (fail closed), and it is noted');
    A.eq([flaky.repeatable('fs_read'), built], [true, 2], 'and the failure is not cached');
  }

  /* ---- 2. the real driver + store ---- */
  const rig = (jobs, opts) => {
    opts = opts || {};
    let store = jobs.slice();
    const clock = makeClock(T0);
    const runs = [];
    let n = 0;
    const driver = makeCronDriver(Object.assign({
      getJobs: () => store, setJobs: (j) => { store = j; return true; },
      runOnce: (o) => new Promise((resolve, reject) => { runs.push({ o, resolve, reject }); }),
      emit: () => {}, warn: () => {},
      newId: () => 'rid-' + (++n), newAbort: () => new AbortController(), now: () => clock.now(),
      getKey: () => 'sk', defaultModel: 'm', maxRunMs: 8 * MIN, deliverResult: () => ({ ok: true })
    }, opts.noRule ? {} : { replaySafe: safety.repeatable }, opts.deps || {}));
    const fire = () => { driver.applyTick(clock.now()); return runs[runs.length - 1]; };
    // the run host's own way of failing: the error event, the end event, then the promise settles
    const failTransient = async (run, msg) => {
      run.o.emit('agent.run.error', { runId: run.o.runId, message: msg || 'provider unreachable', transient: true });
      run.o.emit('agent.run.end', { runId: run.o.runId, reason: 'error' });
      run.resolve({ reason: 'error' });
      await flush();
    };
    const call = (run, name, id, extra) => run.o.emit('agent.tool_call', Object.assign({ runId: run.o.runId, callId: id || 'c1', name }, extra || {}));
    const result = (run, id, extra) => run.o.emit('agent.tool_result', Object.assign({ runId: run.o.runId, callId: id || 'c1', ok: true }, extra || {}));
    return { driver, clock, runs, fire, failTransient, call, result, job: id => cronStore.getJob(store, id) };
  };
  const hourly = (id) => cronStore.makeJob({ id, prompt: 'p', schedule: cron.parseSchedule('every 1h', T0) }, { id, now: T0 });
  const due = (r, id) => r.clock.set(Date.parse(r.job(id).nextRunAt));

  // (a) a fire that only READ fails with a retryable error: retried exactly as before
  {
    const r = rig([hourly('reads')]); due(r, 'reads');
    const run = r.fire();
    r.call(run, 'web_search'); r.result(run);
    r.call(run, 'todo', 'c2'); r.result(run, 'c2');
    await r.failTransient(run);
    const j = r.job('reads');
    A.eq([j.retryCount, j.state, j.lastRunAt], [1, 'error', null], 'a fire that only read (and kept its checklist) still takes its automatic retry');
    A.eq(Date.parse(j.nextRunAt) - r.clock.now(), 90000, 'on the same 90 s first rung');
    A.eq(j.lastRetryHeld, undefined, 'and its record carries no held-retry mark');
    A.ok(!/Not retried/.test(String(j.lastError)), 'nor the words');
  }

  // (b) a fire that SENT something, then failed the same way: no retry, and the record says why
  {
    const r = rig([hourly('sent')]); due(r, 'sent');
    const firedAt = r.clock.now();
    const run = r.fire();
    r.call(run, 'web_search'); r.result(run);
    r.call(run, 'channel_send', 'c2'); r.result(run, 'c2');
    r.call(run, 'fs_write', 'c3'); r.result(run, 'c3');
    r.call(run, 'channel_send', 'c4'); r.result(run, 'c4');
    await r.failTransient(run, 'openrouter http 503');
    const j = r.job('sent');
    A.eq([j.retryCount, j.lastStatus, j.consecutiveFailures, j.enabled], [0, 'error', 1, true], 'a fire that already sent something is NOT retried: it settles as one failure and the routine stays on');
    A.eq(Date.parse(j.nextRunAt), firedAt + HOUR, 'its next run is the next scheduled one, not a retry rung');
    A.ok(j.lastRunAt != null, 'the occurrence is finalized');
    A.ok(/openrouter http 503/.test(j.lastError) && /Not retried automatically: this run had already used channel_send, fs_write, and a retry would do that again\./.test(j.lastError), 'the record says what failed and why it was not retried: ' + j.lastError);
    A.eq(j.lastRetryHeld, { runId: run.o.runId, tools: ['channel_send', 'fs_write'] }, 'and carries the tools, each once');
    A.ok(j.finalization && /Not retried automatically/.test(String(j.finalization.error)), 'the failure notice the Commander gets says it too');
    // nothing fires on what would have been the retry rungs
    r.clock.advance(90000); r.driver.applyTick(r.clock.now());
    r.clock.advance(5 * MIN); r.driver.applyTick(r.clock.now());
    A.eq(r.runs.length, 1, 'and no second run starts at 90 s or at 4.5 min');
    // the next scheduled occurrence runs, and a clean run clears the mark
    r.clock.set(Date.parse(j.nextRunAt));
    const run2 = r.fire();
    A.eq(r.runs.length, 2, 'the next scheduled occurrence fires as usual');
    run2.o.emit('agent.run.end', { runId: run2.o.runId, reason: 'done' }); run2.resolve({ reason: 'done' }); await flush();
    A.eq([r.job('sent').lastStatus, r.job('sent').lastRetryHeld, r.job('sent').consecutiveFailures], ['ok', undefined, 0], 'and a clean run clears the mark and the streak');
  }

  // (c) a call a gate REFUSED never ran: the fire still retries
  {
    const r = rig([hourly('refused')]); due(r, 'refused');
    const run = r.fire();
    r.call(run, 'shell_exec'); r.result(run, 'c1', { ok: false, isError: true, summary: 'denied' });
    await r.failTransient(run);
    A.eq([r.job('refused').retryCount, r.job('refused').lastRetryHeld], [1, undefined], 'a refused call changed nothing, so the retry stands');
    // …but the same call id used again for a call that did run is its own call
    const r2 = rig([hourly('reused')]); due(r2, 'reused');
    const b = r2.fire();
    r2.call(b, 'shell_exec', 'c0'); r2.result(b, 'c0');
    r2.call(b, 'shell_exec', 'c0'); r2.result(b, 'c0', { ok: false, isError: true, summary: 'denied' });
    await r2.failTransient(b);
    A.eq([r2.job('reused').retryCount, (r2.job('reused').lastRetryHeld || {}).tools], [0, ['shell_exec']], 'a later refused call with a reused id never takes back one that ran');
  }

  // (d) a one-shot that changed something and failed: it ends failed, visibly, instead of running its work again
  {
    const once = cronStore.makeJob({ id: 'once', prompt: 'p', schedule: cron.parseSchedule('in 5m', T0) }, { id: 'once', now: T0 });
    const r = rig([once]); due(r, 'once');
    const run = r.fire();
    r.call(run, 'shell_exec'); r.result(run);
    await r.failTransient(run);
    const j = r.job('once');
    A.eq([j.enabled, j.state, j.nextRunAt, j.retryCount, j.fireClaim], [false, 'error', null, 0, null], 'a one-shot that changed something is not fired again: it ends failed with its claim cleared');
    r.clock.advance(HOUR); r.driver.applyTick(r.clock.now());
    A.eq(r.runs.length, 1, 'and never re-fires');
  }

  // (e) a reclaimed stale run (the law: reclaim writes markRun transient) keeps its retry only if it changed nothing
  {
    const r = rig([hourly('hung'), hourly('hungread')]);
    due(r, 'hung');
    r.driver.applyTick(r.clock.now());
    const [a, b] = r.runs;                         // fired in the store's order: hung, then hungread
    A.eq(r.runs.length, 2, 'both fire');
    r.call(a, 'shell_exec');                       // …and never returns
    r.call(b, 'web_fetch');                        // the other one hangs inside a read
    r.clock.advance(3 * 8 * MIN + 1);              // past the tool window (3 x the 8 min heartbeat window)
    r.driver.applyTick(r.clock.now());
    await flush();
    const h = r.job('hung'), hr = r.job('hungread');
    A.eq([h.lastReason, h.retryCount, (h.lastRetryHeld || {}).tools], ['stale-lock-reclaimed', 0, ['shell_exec']], 'a run reclaimed while a command was open is not started again on a retry rung');
    A.eq([hr.lastReason, hr.retryCount, hr.lastRetryHeld], ['stale-lock-reclaimed', 1, undefined], 'a run reclaimed inside a read still is');
  }

  // (f) connector calls: a ledger-protected write keeps the retry, a connector command does not
  {
    const r = rig([hourly('crm'), hourly('box')]); due(r, 'crm');
    r.driver.applyTick(r.clock.now());
    const [a, b] = r.runs;
    r.call(a, 'mcp__crm__create_invoice'); r.result(a);
    r.call(b, 'mcp__box__run_command'); r.result(b);
    await r.failTransient(a); await r.failTransient(b);
    A.eq([r.job('crm').retryCount, r.job('box').retryCount], [1, 0], 'a connector write the ledger dedupes keeps the retry (it is not sent twice); a connector command does not');
  }

  // (g) a work line hop's call and a delegated worker's step count too: a retry replays the whole fire
  {
    const r = rig([hourly('hop'), hourly('crew')]); due(r, 'hop');
    r.driver.applyTick(r.clock.now());
    const [a, b] = r.runs;
    a.o.emit('agent.tool_call', { runId: 'hop-run-2', callId: 'h1', name: 'fs_write' });
    a.o.emit('agent.tool_result', { runId: 'hop-run-2', callId: 'h1', ok: true });
    b.o.emit('crew.tool_step', { runId: 'worker-1', parentRunId: b.o.runId, callId: 'w1', name: 'shell_exec', phase: 'call' });
    await r.failTransient(a); await r.failTransient(b);
    A.eq([(r.job('hop').lastRetryHeld || {}).tools, (r.job('crew').lastRetryHeld || {}).tools], [['fs_write'], ['shell_exec']], 'a hop\'s write and a worker\'s command hold the retry as the lead\'s own would');
  }

  // (h) the second attempt of one occurrence: the first only read (retried), the retry then changed something (held)
  {
    const r = rig([hourly('twice')]); due(r, 'twice');
    const firedAt = r.clock.now();
    const run1 = r.fire();
    r.call(run1, 'web_search'); r.result(run1);
    await r.failTransient(run1);
    A.eq(r.job('twice').retryCount, 1, 'attempt 1 only read: retried');
    r.clock.set(Date.parse(r.job('twice').nextRunAt));
    const run2 = r.fire();
    A.eq(r.runs.length, 2, 'the retry fires');
    r.call(run2, 'channel_send'); r.result(run2);
    await r.failTransient(run2);
    const j = r.job('twice');
    A.eq([j.retryCount, j.retryAnchorAt, j.occurrenceScope, (j.lastRetryHeld || {}).tools], [0, null, null, ['channel_send']], 'attempt 2 sent something: the occurrence ends there, its retry state cleared');
    A.eq(Date.parse(j.nextRunAt) > firedAt + 90000 + 1, true, 'and the routine goes back to its schedule');
  }

  // (i) a terminal (non-retryable) failure after changes is unchanged: no retry was due, so nothing is said about one
  {
    const r = rig([hourly('term')]); due(r, 'term');
    const run = r.fire();
    r.call(run, 'channel_send'); r.result(run);
    run.o.emit('agent.run.error', { runId: run.o.runId, message: 'bad request', transient: false });
    run.o.emit('agent.run.end', { runId: run.o.runId, reason: 'error' }); run.resolve({ reason: 'error' }); await flush();
    A.eq([r.job('term').lastError, r.job('term').lastRetryHeld], ['bad request', undefined], 'a failure that was never going to retry gets no "not retried" words');
  }

  // (j) a host that injects no rule (and the STARNET_ROUTINE_RETRY_AFTER_CHANGES=1 switch, which injects none): every retry as before
  {
    const r = rig([hourly('old')], { noRule: true }); due(r, 'old');
    const run = r.fire();
    r.call(run, 'channel_send'); r.result(run);
    await r.failTransient(run);
    A.eq([r.job('old').retryCount, r.job('old').lastRetryHeld], [1, undefined], 'with no rule injected a fire that sent something still retries (the old behaviour, byte for byte)');
  }

  // (k) markRun alone: the rule is the record's, whoever settles (RUN NOW settles through the same call)
  {
    const base = hourly('pure');
    const held = cronStore.getJob(cronStore.markRun([base], 'pure', { runId: 'r1', status: 'error', reason: 'error', error: 'net', transient: true, changed: ['fs_write', '', null, 'x'.repeat(200)] }, { now: T0 + 5 }), 'pure');
    A.eq([held.retryCount, held.lastRetryHeld.tools.length, held.lastRetryHeld.tools[1].length], [0, 2, 80], 'markRun holds the retry on result.changed, dropping empty names and clipping long ones');
    const free = cronStore.getJob(cronStore.markRun([base], 'pure', { runId: 'r1', status: 'error', reason: 'error', error: 'net', transient: true, changed: [] }, { now: T0 + 5 }), 'pure');
    A.eq(free.retryCount, 1, 'an empty list holds nothing');
    const okRun = cronStore.getJob(cronStore.markRun([Object.assign({}, base, { lastRetryHeld: { runId: 'r0', tools: ['fs_write'] } })], 'pure', { runId: 'r2', status: 'ok', reason: 'done', output: 'fine', changed: ['fs_write'] }, { now: T0 + 5 }), 'pure');
    A.eq([okRun.lastStatus, okRun.lastRetryHeld], ['ok', undefined], 'a run that succeeded is never "held", whatever it changed, and an old mark is dropped');
  }

  /* ---- 3. the host wires the rule from the real catalogue and the real ledger, with its off switch ---- */
  {
    const src = readSidecarSource();
    A.ok(/replaySafe: ENV\('ROUTINE_RETRY_AFTER_CHANGES'\) === '1' \? null : require\('\.\/replay-safety\.js'\)\.makeReplaySafety\(\{ buildCatalog: \(\) => ToolCatalog\.buildCatalog\(\)/.test(src), 'the routine driver gets replaySafe from the declared catalogue (off only by STARNET_ROUTINE_RETRY_AFTER_CHANGES=1)');
    A.ok(/connectorRole: \(n\) => idempotencyLedger\.isObserve\(n\) \? 'observe' : idempotencyLedger\.isWrite\(n\) \? 'write' : ''/.test(src), 'and the connector half from the idempotency ledger\'s own classifier');
  }

  A.report('cron.retry-after-changes');
})().catch(e => { console.log('FAIL: unexpected throw — ' + (e && e.stack || e)); process.exit(1); });
