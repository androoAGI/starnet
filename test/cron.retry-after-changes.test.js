/* node test/cron.retry-after-changes.test.js — NO AUTOMATIC RETRY ONCE THE RUN HAS CHANGED SOMETHING (2026-12-10).

   A scheduled run that fails with a retryable error is fired again 90 s / 4.5 min / 13.5 min later, and that retry is a new
   run from its first turn: whatever the failed attempt had already done, it does again (the message twice, the command
   twice). The rule (sidecar/replay-safety.js): a fire that started a call which is not repeatable gets no automatic retry.

   Three layers, all headless:
     1. replay-safety.js over the REAL declared tool catalogue and the REAL connector verb classifier: what counts as
        repeatable, and that unknown names do not;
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
const { connectorOf } = require('../sidecar/idempotency-ledger.js');
const LoopInternals = require('../sidecar/loop.js')._internals;
const { readSidecarSource } = require('./helpers/source');

const T0 = 1700000000000, MIN = 60000, HOUR = 60 * MIN;
const flush = () => new Promise(r => setImmediate(() => setImmediate(r)));

// the connector half as the host wires it: the loop's own verb classifier (what idempotencyLedger.isObserve answers with), the
// ledger's connector-id parser, and a connector manager whose servers declare these tools read-only
const DECLARED_READ_ONLY = { 'crm/get_invoice': 1, 'crm/list_invoices': 1, 'stripe/confirm_payment_intent': 1, 'crm/create_invoice': 1 };
const connectorDeps = {
  connectorObserves: n => LoopInternals.vosExternalRole(n) === 'observe',
  connectorOf,
  connectorToolInfo: (id, tool) => (id === 'down' ? null : { name: tool, readOnlyHint: DECLARED_READ_ONLY[id + '/' + tool] === 1 })
};
const safety = makeReplaySafety(Object.assign({ buildCatalog }, connectorDeps));

(async function () {

  /* ---- 1. what is repeatable ---- */
  {
    const R = safety.repeatable;
    A.eq([R('fs.read'), R('fs_read'), R('web_search'), R('web_fetch'), R('browser_snapshot'), R('routine_list')], [true, true, true, true, true, true], 'reading is repeatable, by dotted and by wire name');
    A.eq([R('fs_write'), R('fs_append'), R('fs_edit'), R('shell_exec'), R('code_run'), R('channel_send'), R('web_request'), R('image_generate'), R('routine_create'), R('browser_click'), R('team_dispatch')],
      [false, false, false, false, false, false, false, false, false, false, false], 'writing, running, sending, spending and clicking are not');
    A.eq([R('todo'), R('deliverable_note')], [true, true], 'the run\'s own checklist and receipt are');
    A.eq([R('routine_notepad', '{"action":"read"}'), R('routine.notepad', '{ "action" : "read" }'), R('routine_notepad', '{"action":"write","text":"last seen 41"}'), R('routine_notepad'), R('routine_notepad', '{"text":"action read"}')],
      [true, true, false, false, false], 'the routine\'s notepad is repeatable only when the call reads it: a write changes what the retry would read back');
    // the action is PARSED as the tool parses it (review round 2): the last duplicate key wins, a nested "action" is not the call's own,
    // and arguments too long to have been announced whole are not known to be a read
    A.eq([R('routine_notepad', '{"action":"read","action":"write","text":"x"}'), R('routine_notepad', '{"text":"x","meta":{"action":"read"},"action":"write"}'), R('routine_notepad', '{"meta":{"action":"read"}}'),
      R('routine_notepad', '{"action":"read","text":"' + 'x'.repeat(80)), R('routine_notepad', '["action","read"]'), R('routine_notepad', { action: 'read' })],
      [false, false, false, false, false, false], 'a write cannot pass as a read through a duplicate key, a nested object, clipped arguments or a non-string');
    A.eq([R('plugin_weather_post'), R('no.such.tool'), R(''), R(null), R(undefined)], [false, false, false, false, false], 'a name nobody declared may have changed something');

    // connectors: BOTH the verb classifier and the server's own declaration must say it reads
    A.eq([R('mcp__crm__get_invoice'), R('mcp__crm__list_invoices')], [true, true], 'a connector read the server also declares read-only is repeatable');
    A.eq(LoopInternals.vosExternalRole('mcp__stripe__confirm_payment_intent'), 'observe', '(the verb classifier alone calls confirm_payment_intent an observation: review round 1)');
    A.eq([R('mcp__github__update_status'), R('mcp__slack__set_status'), R('mcp__shop__check_out'), R('mcp__pg__query'), R('mcp__jira__get_and_close_issue')], [false, false, false, false, false],
      'a mutating connector tool whose name merely reads like an observation is NOT repeatable: its server never declared it read-only');
    A.eq(R('mcp__crm__create_invoice'), false, 'nor is a tool a server declares read-only against its own verb (both must agree)');
    A.eq([R('mcp__gmail__send_email'), R('mcp__box__run_command'), R('mcp__x__bash')], [false, false, false], 'a connector write is never repeatable: the ledger only stops byte-identical arguments, and a retry writes its own');
    A.eq(R('mcp__down__get_invoice'), false, 'a connector that is not up answers for nothing');
    A.eq(makeReplaySafety({ buildCatalog }).repeatable('mcp__crm__get_invoice'), false, 'with no connector lookup wired, no connector call is');
    let noted = 0;
    A.eq([makeReplaySafety({ buildCatalog, connectorObserves: () => true, connectorOf, connectorToolInfo: () => { throw new Error('manager down'); }, onError: () => { noted++; } }).repeatable('mcp__crm__get_invoice'), noted], [false, 1], 'a lookup that throws is a no, and is noted');

    // census: the write-scope exceptions are exactly the two bookkeeping tools, and each is a real declared write tool
    const reg = buildCatalog();
    for (const name of Object.keys(REPEATABLE_WRITES)) {
      const t = reg.get(name);
      A.ok(t && t.scope === 'write' && t.impact === 'none' && !t.requiresConsent, name + ' is a declared write tool with no outside effect and no consent prompt');
    }
    A.eq(Object.keys(REPEATABLE_WRITES).sort(), ['deliverable_note', 'todo'], 'the exception list is these two and no more (a new one is a decision, not a drift)');
    A.ok(reg.get('routine.notepad') && reg.get('routine.notepad').scope === 'write', 'routine.notepad is still the declared write tool the read-only-by-arguments rule names');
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
      getJobs: () => store, setJobs: (j) => { if (opts.persistFails && opts.persistFails()) return false; store = j; return true; },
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
  const heldTools = j => (j.lastRetryHeld || {}).tools;

  // (a) a fire that only READ fails with a retryable error: retried exactly as before
  {
    const r = rig([hourly('reads')]); due(r, 'reads');
    const run = r.fire();
    r.call(run, 'web_search'); r.result(run);
    r.call(run, 'todo', 'c2'); r.result(run, 'c2');
    r.call(run, 'routine_notepad', 'c3', { argsSummary: '{"action":"read"}' }); r.result(run, 'c3');
    r.call(run, 'mcp__crm__get_invoice', 'c4'); r.result(run, 'c4');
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
    r.clock.advance(10 * MIN);   // the run took ten minutes before its provider gave out
    await r.failTransient(run, 'openrouter http 503');
    const j = r.job('sent');
    A.eq([j.retryCount, j.lastStatus, j.consecutiveFailures, j.enabled], [0, 'error', 1, true], 'a fire that already sent something is NOT retried: it settles as one failure and the routine stays on');
    A.eq(Date.parse(j.nextRunAt), firedAt + HOUR, 'its next run is the next one on the schedule\'s own grid: not a retry rung, and not an hour after the ten-minute run ended');
    A.ok(j.lastRunAt != null, 'the occurrence is finalized');
    A.eq(j.lastError, 'openrouter http 503. Not retried automatically: this run had already started channel_send, fs_write, and a retry would do that again.', 'the record says what failed and, as its own sentence, why it was not retried');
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

  // (c) a call the host answered WITHOUT running it changed nothing: the fire still retries
  {
    // each stamp as its producer writes it: the skipped ones carry their reason after the word (loop.js emits an em dash, the registry a hyphen)
    const stamps = [['denied', true], ['withheld', true], ['unknown-tool', true], ['workspace-busy', true], ['tool-budget', true], ['loop-break', true], ['recovery-replay-blocked', true], ['held-uncertain', true], ['idempotent-replay', false],
      ['skipped — terminal evidence', true], ['skipped — cancelled', true], ['skipped - cancelled', true], ['cancelled', true], ['output-only', true]];
    for (const [summary, isError] of stamps) {
      const r = rig([hourly('nr')]); due(r, 'nr');
      const run = r.fire();
      r.call(run, summary === 'unknown-tool' ? 'send_slack' : 'shell_exec'); r.result(run, 'c1', { ok: !isError, isError, summary });
      await r.failTransient(run);
      A.eq([r.job('nr').retryCount, r.job('nr').lastRetryHeld], [1, undefined], 'a call answered "' + summary + '" never ran, so the retry stands and the record names nothing');
    }
    // a plain tool error is NOT proof it did nothing
    const e = rig([hourly('err')]); due(e, 'err');
    const er = e.fire();
    e.call(er, 'shell_exec'); e.result(er, 'c1', { ok: false, isError: true, summary: 'error' });
    await e.failTransient(er);
    A.eq([e.job('err').retryCount, heldTools(e.job('err'))], [0, ['shell_exec']], 'a call that ran and errored may have changed something: held');
    // the host's own sequential batch: the first call proves the request dead, the second is announced and answered "skipped"
    const s = rig([hourly('seq')]); due(s, 'seq');
    const sr = s.fire();
    s.call(sr, 'web_fetch', 'b0'); s.result(sr, 'b0', { ok: false, isError: true, summary: 'error' });
    s.call(sr, 'web_request', 'b1'); s.result(sr, 'b1', { ok: false, isError: true, summary: 'skipped — terminal evidence' });
    await s.failTransient(sr);
    A.eq([s.job('seq').retryCount, s.job('seq').lastRetryHeld], [1, undefined], 'a batch member the host skipped after proving the request dead never ran: the record does not say it started');
    // a look-alike stamp is not a skip
    const k = rig([hourly('look')]); due(k, 'look');
    const kr = k.fire();
    k.call(kr, 'shell_exec'); k.result(kr, 'c1', { ok: false, isError: true, summary: 'skippedish' });
    await k.failTransient(kr);
    A.eq(heldTools(k.job('look')), ['shell_exec'], 'only the word "skipped" itself, with or without its reason, takes a call back');
  }

  // (c3) past the cap nothing more is listed and nothing is taken back: the fire stays held
  {
    const r = rig([hourly('cap')]); due(r, 'cap');
    const run = r.fire();
    for (let i = 0; i < 64; i++) r.call(run, 'fs_write', 'w' + i);
    r.call(run, 'shell_exec', 'over');                                  // the 65th: not listed
    for (let i = 0; i < 64; i++) r.result(run, 'w' + i, { ok: false, isError: true, summary: 'denied' });   // …and every listed one is then refused
    await r.failTransient(run);
    A.eq([r.job('cap').retryCount, heldTools(r.job('cap'))], [0, ['fs_write']], 'once the list overflowed, refusals take nothing back: an unlisted call may have run, so the fire is held');
  }

  // (c2) call ids repeat across turns on some providers (call_0 every turn): a result only answers the call still open
  {
    // the command ran as call_0 in turn 1; turn 2's READ, also call_0, is refused: the command must stay on the list (review round 1)
    const r = rig([hourly('reuse1')]); due(r, 'reuse1');
    const a = r.fire();
    r.call(a, 'shell_exec', 'call_0'); r.result(a, 'call_0');
    r.call(a, 'web_fetch', 'call_0'); r.result(a, 'call_0', { ok: false, isError: true, summary: 'direct-domain-local' });
    await r.failTransient(a);
    A.eq([r.job('reuse1').retryCount, heldTools(r.job('reuse1'))], [0, ['shell_exec']], 'a refused read that reuses the id of a command that ran never takes the command back');
    // the same with a refused non-repeatable call
    const r2 = rig([hourly('reuse2')]); due(r2, 'reuse2');
    const b = r2.fire();
    r2.call(b, 'shell_exec', 'call_0'); r2.result(b, 'call_0');
    r2.call(b, 'fs_write', 'call_0'); r2.result(b, 'call_0', { ok: false, isError: true, summary: 'denied' });
    await r2.failTransient(b);
    A.eq([r2.job('reuse2').retryCount, heldTools(r2.job('reuse2'))], [0, ['shell_exec']], 'and a refused write takes back only itself');
    // a hop's result never answers the lead's call of the same id
    const r3 = rig([hourly('reuse3')]); due(r3, 'reuse3');
    const c = r3.fire();
    r3.call(c, 'shell_exec', 'call_0');
    c.o.emit('agent.tool_result', { runId: 'hop-2', callId: 'call_0', ok: false, isError: true, summary: 'denied' });
    await r3.failTransient(c);
    A.eq(heldTools(r3.job('reuse3')), ['shell_exec'], 'nor does another run\'s result answer this run\'s open call');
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
    A.eq([h.lastReason, h.retryCount, heldTools(h)], ['stale-lock-reclaimed', 0, ['shell_exec']], 'a run reclaimed while a command was open is not started again on a retry rung');
    A.ok(/had already started shell_exec/.test(h.lastError), 'and the words say "started": nobody saw that command finish');
    A.eq([hr.lastReason, hr.retryCount, hr.lastRetryHeld], ['stale-lock-reclaimed', 1, undefined], 'a run reclaimed inside a read still is');
  }

  // (f) connector calls through the driver: a write and a look-alike "observation" hold the retry
  {
    const r = rig([hourly('crm'), hourly('pay')]); due(r, 'crm');
    r.driver.applyTick(r.clock.now());
    const [a, b] = r.runs;
    r.call(a, 'mcp__gmail__send_email'); r.result(a);
    r.call(b, 'mcp__github__update_status'); r.result(b);
    await r.failTransient(a); await r.failTransient(b);
    A.eq([heldTools(r.job('crm')), heldTools(r.job('pay'))], [['mcp__gmail__send_email'], ['mcp__github__update_status']], 'a connector write and a mutating "status" call both hold the retry');
  }

  // (f2) THE ROUTINE'S OWN SCRIPT: the host runs it before the first model turn, outside the tool loop, so no tool call says it ran.
  // The run host says when it starts (o.onCronScriptStart); from then on a retry would run the script a second time.
  {
    const scripted = Object.assign({}, hourly('scr'), { script: 'check.sh' });
    const r = rig([scripted, Object.assign({}, scripted, { id: 'scrnot' }), hourly('noscr')]); due(r, 'scr');
    r.driver.applyTick(r.clock.now());
    const [a, b, c] = r.runs;
    A.eq([a.o.cronScript, typeof a.o.onCronScriptStart, c.o.cronScript], ['check.sh', 'function', null], 'the run is handed the script and the hook that says it started');
    a.o.onCronScriptStart(); a.o.onCronScriptStart();     // the script started (said twice: counted once); then the provider failed before any tool call
    await r.failTransient(a);
    // the same routine, but the run failed BEFORE its script was reached (the hook never fired)
    await r.failTransient(b);
    await r.failTransient(c);
    const j = r.job('scr');
    A.eq([j.retryCount, heldTools(j)], [0, ['its pre-check script']], 'a fire whose script had started is not fired again');
    A.ok(/had already started its pre-check script, and a retry would do that again\.$/.test(j.lastError), 'and the record reads as a sentence: ' + j.lastError);
    A.eq([r.job('scrnot').retryCount, r.job('scrnot').lastRetryHeld], [1, undefined], 'a fire that failed before its script started still retries');
    A.eq([r.job('noscr').retryCount, r.job('noscr').lastRetryHeld], [1, undefined], 'as does a routine with no script');
    // with no rule injected the hook is harmless
    const old = rig([Object.assign({}, scripted, { id: 'scrold' })], { noRule: true }); due(old, 'scrold');
    const o1 = old.fire(); o1.o.onCronScriptStart();
    await old.failTransient(o1);
    A.eq(old.job('scrold').retryCount, 1, 'and with the rule off a scripted fire retries as it always did');
  }

  // (g) a work line hop's call counts too (a retry replays the whole fire), and a delegation is held at the lead's own call:
  // team.dispatch is execute-scope, so nothing needs the worker's steps (this driver names no worker-step event: test/summon-lines)
  {
    const r = rig([hourly('hop'), hourly('crew'), hourly('crewstep')]); due(r, 'hop');
    r.driver.applyTick(r.clock.now());
    const [a, b, c] = r.runs;
    a.o.emit('agent.tool_call', { runId: 'hop-run-2', callId: 'h1', name: 'fs_write' });
    a.o.emit('agent.tool_result', { runId: 'hop-run-2', callId: 'h1', ok: true });
    r.call(b, 'team_dispatch', 'd1'); r.result(b, 'd1');
    c.o.emit('crew' + '.tool_step', { runId: 'worker-1', parentRunId: c.o.runId, callId: 'w1', name: 'shell_exec', phase: 'call' });
    await r.failTransient(a); await r.failTransient(b); await r.failTransient(c);
    A.eq([heldTools(r.job('hop')), heldTools(r.job('crew'))], [['fs_write'], ['team_dispatch']], 'a hop\'s write holds the retry as the lead\'s own would, and a delegation holds it at the dispatch call');
    A.eq([r.job('crewstep').retryCount, r.job('crewstep').lastRetryHeld], [1, undefined], 'a forwarded worker step alone is not read by this driver');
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
    A.eq([j.retryCount, j.retryAnchorAt, j.occurrenceScope, heldTools(j)], [0, null, null, ['channel_send']], 'attempt 2 sent something: the occurrence ends there, its retry state cleared');
    A.eq(Date.parse(j.nextRunAt), firedAt + HOUR, 'and the routine is back on its own grid (the anchor the retry kept), not shifted by the retry');
  }

  // (h2) a short interval whose retries outlast it: the anchor is already behind, so the routine takes the instant the scheduler
  // advanced to when this attempt fired, which is on the grid (review round 2: it re-armed from "now" and left the grid for good)
  {
    const five = cronStore.makeJob({ id: 'five', prompt: 'p', schedule: cron.parseSchedule('every 5m', T0) }, { id: 'five', now: T0 });
    const r = rig([five]); due(r, 'five');
    const g0 = r.clock.now();                                // the grid: g0, g0+5m, g0+10m …
    for (let attempt = 1; attempt <= 2; attempt++) {
      const run = r.fire();
      r.call(run, 'web_search'); r.result(run);
      await r.failTransient(run);
      A.eq(r.job('five').retryCount, attempt, 'attempt ' + attempt + ' only read: retried');
      r.clock.set(Date.parse(r.job('five').nextRunAt));
    }
    A.ok(r.clock.now() > g0 + 5 * MIN, 'the third attempt fires after the anchor (the next grid instant at the first fire) has passed');
    const run3 = r.fire();
    A.eq(r.runs.length, 3, 'it fires');
    r.call(run3, 'channel_send'); r.result(run3);
    r.clock.advance(30000);
    await r.failTransient(run3);
    const j = r.job('five');
    const off = (Date.parse(j.nextRunAt) - g0) % (5 * MIN);
    A.eq([heldTools(j), off, Date.parse(j.nextRunAt) > r.clock.now()], [['channel_send'], 0, true], 'the held fire leaves the routine on its five-minute grid, at an instant still ahead');
  }

  // (h3) a clock-time routine (cron kind) that is held keeps its own next time
  {
    const daily = cronStore.makeJob({ id: 'daily', prompt: 'p', schedule: cron.parseSchedule('0 9 * * *', T0) }, { id: 'daily', now: T0 });
    A.eq(daily.schedule.kind, 'cron', '(a five-field expression is a clock-time schedule)');
    const r = rig([daily]); due(r, 'daily');
    const firedAt = r.clock.now();
    const run = r.fire();
    r.call(run, 'channel_send'); r.result(run);
    r.clock.advance(20 * MIN);
    await r.failTransient(run);
    A.eq([heldTools(r.job('daily')), Date.parse(r.job('daily').nextRunAt) - firedAt], [['channel_send'], 24 * HOUR], 'a held 09:00 routine is due at 09:00 the next day');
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

  // (k) a settlement that could not be saved is retried from its receipt, and still holds the retry
  {
    let failing = false;
    const r = rig([hourly('disk')], { persistFails: () => failing }); due(r, 'disk');
    const run = r.fire();
    r.call(run, 'fs_write'); r.result(run);
    failing = true;
    await r.failTransient(run);
    A.eq(r.job('disk').lastRunId == null || r.job('disk').lastStatus !== 'error', true, 'the settlement did not reach the store');
    failing = false;
    r.driver.applyTick(r.clock.now()); await flush();
    A.eq([r.job('disk').retryCount, heldTools(r.job('disk'))], [0, ['fs_write']], 'the retried settlement still knows what the run had started');
  }

  // (l) markRun alone: the rule is the record's, whoever settles (RUN NOW settles through the same call)
  {
    const base = hourly('pure');
    const pressed = cronStore.getJob(cronStore.markRun([base], 'pure', { runId: 'p1', status: 'error', reason: 'error', error: 'net', transient: true, manual: true, changed: ['channel_send'] }, { now: T0 + 5 }), 'pure');
    A.eq([pressed.retryCount, pressed.lastRetryHeld && pressed.lastRetryHeld.tools, pressed.nextRunAt], [0, ['channel_send'], base.nextRunAt], 'a RUN NOW press that sent something and failed is not retried either, and the routine keeps its own next time');
    const pressedRead = cronStore.getJob(cronStore.markRun([base], 'pure', { runId: 'p2', status: 'error', reason: 'error', error: 'net', transient: true, manual: true }, { now: T0 + 5 }), 'pure');
    A.eq(pressedRead.retryCount, 1, 'while a press that only read keeps the retry an ordinary routine always had');
    const held = cronStore.getJob(cronStore.markRun([base], 'pure', { runId: 'r1', status: 'error', reason: 'error', error: 'net', transient: true, changed: ['fs_write', '', null, 'x'.repeat(200)] }, { now: T0 + 5 }), 'pure');
    A.eq([held.retryCount, held.lastRetryHeld.tools.length, held.lastRetryHeld.tools[1].length], [0, 2, 80], 'markRun holds the retry on result.changed, dropping empty names and clipping long ones');
    const free = cronStore.getJob(cronStore.markRun([base], 'pure', { runId: 'r1', status: 'error', reason: 'error', error: 'net', transient: true, changed: [] }, { now: T0 + 5 }), 'pure');
    A.eq(free.retryCount, 1, 'an empty list holds nothing');
    const okRun = cronStore.getJob(cronStore.markRun([Object.assign({}, base, { lastRetryHeld: { runId: 'r0', tools: ['fs_write'] } })], 'pure', { runId: 'r2', status: 'ok', reason: 'done', output: 'fine', changed: ['fs_write'] }, { now: T0 + 5 }), 'pure');
    A.eq([okRun.lastStatus, okRun.lastRetryHeld], ['ok', undefined], 'a run that succeeded is never "held", whatever it changed, and an old mark is dropped');
    const dots = cronStore.getJob(cronStore.markRun([base], 'pure', { runId: 'r1', status: 'error', reason: 'error', error: 'the stream stopped…', transient: true, changed: ['fs_write'] }, { now: T0 + 5 }), 'pure');
    A.ok(/stopped… Not retried automatically/.test(dots.lastError), 'an error that ends in an ellipsis gets no extra full stop');
    // clearing a blocked config clears the error, and the mark that explained it
    const blocked = Object.assign({}, held, { blockedConfig: { reason: 'no key' }, state: 'blocked_config' });
    const clearedJob = cronStore.getJob(cronStore.clearBlockedConfig([blocked], 'pure'), 'pure');
    A.eq([clearedJob.lastError, clearedJob.lastRetryHeld], [null, undefined], 'clearBlockedConfig drops the held-retry mark with the error');
    // the auto-pause still counts a held fire as one failure (five in a row pause an hourly routine, as five failures always did)
    let jobs = [base];
    for (let k = 0; k < 5; k++) jobs = cronStore.markRun(jobs, 'pure', { runId: 'h' + k, status: 'error', reason: 'error', error: 'net', transient: true, changed: ['fs_write'] }, { now: T0 + k * HOUR });
    A.eq([cronStore.getJob(jobs, 'pure').enabled, cronStore.getJob(jobs, 'pure').disabledReason], [false, 'consecutive-failures'], 'five held fires in a row pause the routine like any five failures');
  }

  /* ---- 3. the host wires the rule from the real catalogue, the real classifier and the real connector manager, with its off switch ---- */
  {
    const src = readSidecarSource();
    A.ok(/replaySafe: ENV\('ROUTINE_RETRY_AFTER_CHANGES'\) === '1' \? null : require\('\.\/replay-safety\.js'\)\.makeReplaySafety\(\{ buildCatalog: \(\) => ToolCatalog\.buildCatalog\(\)/.test(src), 'the routine driver gets replaySafe from the declared catalogue (off only by STARNET_ROUTINE_RETRY_AFTER_CHANGES=1)');
    A.ok(/connectorObserves: \(n\) => idempotencyLedger\.isObserve\(n\), connectorOf: \(n\) => idempotencyLedger\.connectorOf\(n\), connectorToolInfo: \(id, tool\) => connectors\.toolInfo\(id, tool\)/.test(src), 'and the connector half from the ledger\'s classifier AND the connector manager\'s declared read-only hint');
    A.ok(/classify: LoopInternals\.vosExternalRole/.test(src), 'that classifier is the loop\'s verb classifier this test drives');

    // the script hook, RUN (not matched): the real executeCronScript, lifted with stand-in dependencies, calls onStart exactly when
    // the script is about to run, and never for a script it refuses to run
    const { sidecarFunctionSource } = require('./helpers/source');
    const fnSrc = sidecarFunctionSource('executeCronScript');
    A.ok(fnSrc.length > 400, 'executeCronScript is liftable');
    const order = [];
    const mkExec = (over) => {
      const deps = Object.assign({
        authoritySeal: { held: '' }, cronScriptStale: () => false, cronScriptSpec: () => ({ cmd: 'sh check.sh', cwd: '.' }),
        cronScriptTool: { run: async () => { order.push('tool'); return { content: 'new item\n[exit 0]' }; } },
        cronDriverMod: { clipScriptError: m => String(m) }
      }, over || {});
      const names = Object.keys(deps);
      return new Function(...names, "'use strict';\n" + fnSrc + '\nreturn executeCronScript;')(...names.map(n => deps[n]));
    };
    const job = () => ({ id: 'run-1', agentId: 'agent', script: 'check.sh', onStart: () => order.push('start') });
    const ran = await mkExec()(job(), null);
    A.eq([order.slice(), ran && ran.output], [['start', 'tool'], 'new item'], 'the hook fires once, BEFORE the script runs');
    order.length = 0;
    await mkExec({ cronScriptStale: () => true })(job(), null).then(() => order.push('no-throw'), () => order.push('refused'));
    A.eq(order.slice(), ['refused'], 'a script that changed since it was allowed does not run, and the hook says nothing');
    order.length = 0;
    await mkExec({ authoritySeal: { held: 'The station is sealed.' } })(job(), null).then(() => order.push('no-throw'), () => order.push('refused'));
    A.eq(order.slice(), ['refused'], 'nor does a script held by the seal');
    order.length = 0;
    A.eq([await mkExec({ cronScriptSpec: () => null })(job(), null), order.slice()], [null, []], 'nor a routine that has no script to run');
    order.length = 0;
    await mkExec()({ id: 'run-2', agentId: 'agent', script: 'check.sh' }, null);
    A.eq(order.slice(), ['tool'], 'a caller that passes no hook (any run that is not a routine fire) is unchanged');
    // …and both runOnce callers hand the hook on to it
    A.ok(/executeCronScript\(\{ id: runId, agentId, script: o\.cronScript, scriptDigest: o\.cronScriptDigest \|\| null, onStart: o\.onCronScriptStart,/.test(src), 'the run host hands the caller\'s hook to the script runner');
    A.ok(/cronScript: job\.script \|\| null, onCronScriptStart: \(\) => cronDriver\.noteLeaseEvent\(job\.id, runId, 'routine\.script\.start', \{\}\),/.test(src), 'RUN NOW\'s run says so on its lease too');
  }

  A.report('cron.retry-after-changes');
})().catch(e => { console.log('FAIL: unexpected throw — ' + (e && e.stack || e)); process.exit(1); });
