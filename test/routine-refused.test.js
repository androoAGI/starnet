/* node test/routine-refused.test.js — A FIRE THAT WAS NOT ALLOWED SOME OF ITS ACTIONS IS NO PLAIN OK (2026-11-30).

   A tool call a gate refused or withheld is only a tool error handed back to the model: the run goes on, ends 'done' and its fire
   settled ok, so the ROUTINES row drew "✓ ok", routine.list said lastStatus 'ok' and the HUD toasted "schedule completed" over work
   nobody did (a community report; the real-sidecar proof is test/routine-refused.http.test.js). Here, the pieces:

     1. WHICH STAMPS COUNT (cron-driver notAllowed), and that the family stays closed: every stamp sidecar/skillreview.js sorts as
        held-or-refused is sorted here too, counted or not, so a new gate stamp fails until someone decides.
     2. THE COUNT (cron-driver noteLeaseEvent -> finishFire): the LEAD run's own calls only, on the scheduled fire and on Run Now's
        settle; a delegated worker's or a work-line hop's call (another runId) is not this fire's.
     3. THE RECORD (cron-store markRun lastRefused): bounded, bound to its fire, and ABSENT on a fire with nothing refused — whose
        record and cron.result are exactly what they were. lastStatus, the failure streak, the delivery and the next fire are
        untouched by it (the run itself finished).
     4. THE WORDS (RunOutcome.fireLook / notAllowedSaid): the ROUTINES card, /routine list, the routines tool, the phone host's row
        and the HUD toast say the run finished but N actions were not allowed, and name them.

   LIVENESS: test/routine-fire-look.test.js runs unedited as the control — its LEGACY table renders older records byte-identically. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const { functionSourceIn } = require('./helpers/source.js');

const ROOT = path.join(__dirname, '..');
const RunOutcome = require('../frontend/app/runoutcome.js');
const cron = require('../sidecar/cron.js');
const cronStore = require('../sidecar/cron-store.js');
const cronDriverMod = require('../sidecar/cron-driver.js');
const { makeCronDriver, notAllowed } = cronDriverMod;
const { TaskIntent } = require('../frontend/app/fork.js');
const { makeSlashActions } = require('../sidecar/slash-actions.js');
const { makeRoutineTools } = require('../sidecar/tools/builtin/routines.js');
const { makeRemoteHost } = require('../sidecar/remote/host.js');

const T0 = 1700000000000;
const tick = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r)); };
const plain = html => String(html).replace(/<[^>]+>/g, '');

(async () => {
  /* ---- 1. which stamps count ---- */
  const COUNTED = ['denied', 'capdenied', 'user-control-denied', 'code-nested-denied', 'withheld', 'hook-blocked', 'untrusted-content-lockout',
    'direct-domain-local', 'direct-domain-target-only'];
  // held or refused, but no question of permission (or a fire that settles as something else): never counted as "not allowed"
  const NOT_COUNTED = ['cancelled', 'recovery-replay-blocked', 'held-uncertain', 'tool-budget', 'workspace-busy', 'loop-break', 'output-only', 'read refused:.*', 'skipped\\b.*'];
  const refusedResult = summary => ({ callId: 'c', ok: false, isError: true, ms: 0, summary });
  A.ok(typeof notAllowed === 'function', 'cron-driver exports notAllowed');
  if (typeof notAllowed === 'function') {
    for (const s of COUNTED) A.eq(notAllowed(refusedResult(s)), true, '"' + s + '" is a call the fire was not allowed');
    for (const s of ['cancelled', 'recovery-replay-blocked', 'held-uncertain', 'tool-budget', 'workspace-busy', 'loop-break', 'output-only', 'read refused: too many sessions',
      'skipped — cancelled', 'skipped', 'error', 'unknown-tool', 'timeout', 'strategy-exhausted', 'ok', '', TaskIntent.GATE_HELD]) {
      A.eq(notAllowed(refusedResult(s)), false, '"' + s + '" is not counted as not allowed');
    }
    A.eq(notAllowed({ callId: 'c', ok: true, isError: false, summary: 'denied' }), false, 'the stamp counts only on a result that is an error');
    A.eq([notAllowed(null), notAllowed(undefined), notAllowed({}), notAllowed({ isError: true })], [false, false, false, false], 'no throw, and nothing counted, on a result with no stamp');
    // THE FAMILY STAYS CLOSED: skillreview.js HELD_OR_REFUSED is the list test/skillreview-cause.test.js keeps complete against the host,
    // the registry and the loop. Every alternative of it is sorted above, counted or not.
    const sr = fs.readFileSync(path.join(ROOT, 'sidecar/skillreview.js'), 'utf8');
    const m = /const HELD_OR_REFUSED = \/\^\(\?:(.+)\)\$\/;/.exec(sr);
    A.ok(!!m, 'fixture: skillreview.js HELD_OR_REFUSED is read');
    const family = m ? m[1].split('|') : [];
    A.ok(family.length >= 15 && family.indexOf('withheld') >= 0 && family.indexOf('denied') >= 0, 'fixture: the family holds the stamps (' + family.length + ')');
    A.eq(family.filter(s => COUNTED.indexOf(s) < 0 && NOT_COUNTED.indexOf(s) < 0), [], 'every held-or-refused stamp is sorted: counted as not allowed, or named as not');
    A.eq(COUNTED.concat(NOT_COUNTED).filter(s => family.indexOf(s) < 0), [], 'and nothing sorted here has left the family');
  }

  /* ---- 2 + 3. the count, the record and cron.result, through the real driver ---- */
  // one fire of a due routine; `script(emit, runId)` plays its run's events before the reply and the end
  async function fire(script, opts) {
    const o = opts || {};
    let store = [Object.assign(cronStore.makeJob({ id: 'j1', prompt: 'do it', agentId: 'cron_j1', schedule: cron.parseSchedule('every 1m', T0) }, { id: 'j1', now: T0 }), o.seed || {})];
    const events = []; let n = 0;
    const play = (emit, runId) => {
      if (script) script(emit, runId);
      emit('agent.token', { runId, agentId: 'cron_j1', delta: 'Done. The report is published.' });
      if (o.error) emit('agent.run.error', { runId, agentId: 'cron_j1', message: 'provider 500', failureCode: 'provider_error' });
      emit('agent.run.end', { runId, agentId: 'cron_j1', turns: 2, usd: 0, reason: o.error ? 'error' : 'done' });
    };
    const driver = makeCronDriver({ getJobs: () => store, setJobs: j => { store = j; return true; },
      runOnce: r => { play(r.emit, r.runId); return Promise.resolve({ text: 'Done. The report is published.' }); },
      placeWorkitem: () => {}, settleWorkitem: () => {},
      emit: (name, payload) => events.push({ name, payload }), newId: () => 'cr-' + (++n), newAbort: () => new AbortController(),
      now: () => T0 + 60000, getKey: () => 'sk-test', defaultModel: 'test/model', persona: 'PERSONA', maxRunMs: 480000 });
    if (o.viaRunNow) {
      // Run Now (sidecar/index.js handleCronRun): its own lease, its tee calling noteLeaseEvent with each raw event, then settleRun
      const runId = 'rn-1';
      driver.leases.set('j1', { runId, startedAt: T0, heartbeatAt: T0, ac: new AbortController(), isOnce: false });
      const state = { buf: 'Done. The report is published.', errMsg: null, reason: 'done', end: { runId, reason: 'done' }, transient: false, usd: 0, toolsRan: 0 };
      play((name, payload) => { driver.noteLeaseEvent('j1', runId, name, payload); if (name === 'agent.run.end') state.end = payload; }, runId);
      driver.settleRun('j1', runId, state, null);
    } else driver.applyTick(T0 + 60000);
    await tick();
    return { result: events.filter(e => e.name === 'cron.result').map(e => e.payload).pop() || {}, job: cronStore.getJob(store, 'j1') || {}, store, events };
  }
  const call = (emit, runId, callId, name) => emit('agent.tool_call', { agentId: 'cron_j1', runId, callId, name, argsSummary: '{}' });
  const res = (emit, runId, callId, summary, ok) => emit('agent.tool_result', { agentId: 'cron_j1', runId, callId, ok: !!ok, ms: 1, summary, isError: !ok });
  // the lead's write is refused twice and its shell withheld; one call fails by itself, one is held by the Task Brief, one runs;
  // a delegated worker's and a line hop's refused calls ride the same stream under THEIR runId
  const mixed = (emit, runId) => {
    call(emit, runId, 'c1', 'fs_write'); res(emit, runId, 'c1', 'denied');
    call(emit, runId, 'c2', 'shell_exec'); res(emit, runId, 'c2', 'withheld');
    call(emit, runId, 'c3', 'fs_write'); res(emit, runId, 'c3', 'denied');
    call(emit, runId, 'c4', 'fs_read'); res(emit, runId, 'c4', 'error');
    call(emit, runId, 'c5', 'fs_edit'); res(emit, runId, 'c5', TaskIntent.GATE_HELD);
    call(emit, runId, 'c6', 'fs_list'); res(emit, runId, 'c6', 'ok', true);
    call(emit, 'worker-run', 'w1', 'web_fetch'); res(emit, 'worker-run', 'w1', 'denied');
    call(emit, 'hop-run', 'h1', 'browser_open'); res(emit, 'hop-run', 'h1', 'capdenied');
  };
  const clean = (emit, runId) => { call(emit, runId, 'c1', 'fs_list'); res(emit, runId, 'c1', 'ok', true); };

  for (const viaRunNow of [false, true]) {
    const where = viaRunNow ? 'Run Now' : 'the scheduled fire';
    const r = await fire(mixed, { viaRunNow, seed: { consecutiveFailures: 2 } });
    const c = await fire(clean, { viaRunNow, seed: { consecutiveFailures: 2 } });
    A.eq([r.job.lastStatus, r.job.lastOutcome, r.job.lastReason, r.job.lastError], ['ok', 'succeeded', 'done', null], where + ': a fire whose calls were refused keeps lastStatus ok (the run itself finished)');
    A.eq(r.job.lastRefused, { runId: r.job.lastRunId, count: 3, tools: ['fs_write', 'shell_exec'] },
      where + ': its record keeps the LEAD run\'s refused calls: 3 of them, 2 tools; not the failed one, the held one, the worker\'s or the hop\'s');
    A.eq([r.result.outcome, r.result.runOutcome, r.result.refused, r.result.refusedTools], ['ok', 'succeeded', 3, ['fs_write', 'shell_exec']], where + ': cron.result carries them beside its ok');
    // a fire with nothing refused: no key on the record, no field on the event
    A.ok(!('lastRefused' in c.job), where + ': a fire with nothing refused keeps no lastRefused key');
    A.ok(c.result.outcome === 'ok' && !('refused' in c.result) && !('refusedTools' in c.result), where + ': and its cron.result has no refused fields (got ' + JSON.stringify(c.result) + ')');
    // ...and the refusal changes NOTHING else: the two records and the two events are equal but for it
    const rest = Object.assign({}, r.job); delete rest.lastRefused;
    A.eq(rest, c.job, where + ': but for lastRefused the record is the clean fire\'s (status, streak, delivery, next fire)');
    const restResult = Object.assign({}, r.result); delete restResult.refused; delete restResult.refusedTools;
    A.eq(restResult, c.result, where + ': and but for the two fields cron.result is the clean fire\'s');
    /* THE FAILURE STREAK (decision, 2026-11-30): unchanged. cron-store markRun counts TERMINAL FAILURES in a row and "any ok/silent
       settlement resets it" (its own comment; test/cron.hardening.test.js "an ok settlement RESETS the streak"). A fire that finished
       but was not allowed an action settles ok, as a fire whose work line stopped mid-way does, so both reset it: the streak exists
       to auto-pause a routine that is BROKEN, and this one ran. */
    A.eq([r.job.consecutiveFailures, c.job.consecutiveFailures, r.job.enabled, r.job.state], [0, 0, true, 'scheduled'], where + ': it resets the failure streak like any ok fire, and stays on its schedule');
    A.eq(r.job.finalization && [r.job.finalization.outcome, r.job.finalization.runOutcome], ['ok', 'succeeded'], where + ': its result is delivered as an ok fire\'s');
  }
  // the next fire with nothing refused clears it
  {
    const first = await fire(mixed);
    let store = first.store; const events = []; let n = 10;
    const driver = makeCronDriver({ getJobs: () => store, setJobs: j => { store = j; return true; },
      runOnce: r => { r.emit('agent.token', { runId: r.runId, agentId: 'cron_j1', delta: 'ok' }); r.emit('agent.run.end', { runId: r.runId, agentId: 'cron_j1', turns: 1, usd: 0, reason: 'done' }); return Promise.resolve({ text: 'ok' }); },
      placeWorkitem: () => {}, settleWorkitem: () => {}, emit: (name, payload) => events.push({ name, payload }), newId: () => 'cr-' + (++n), newAbort: () => new AbortController(),
      now: () => T0 + 180000, getKey: () => 'sk-test', defaultModel: 'test/model', persona: 'PERSONA', maxRunMs: 480000 });
    A.ok(!!first.job.lastRefused, 'fixture: the first fire left lastRefused');
    driver.applyTick(T0 + 180000);
    await tick();
    const j = cronStore.getJob(store, 'j1');
    A.ok(j.lastRunId !== first.job.lastRunId && !('lastRefused' in j), 'the next fire, with nothing refused, leaves no lastRefused behind');
  }
  // a fire that FAILED keeps the facts too, and reads as the failure it is
  {
    const f = await fire(mixed, { error: true });
    A.eq([f.job.lastStatus, f.job.lastRefused && f.job.lastRefused.count], ['error', 3], 'a failed fire keeps what it was not allowed beside its error');
    A.eq(RunOutcome.fireLook(f.job).tone, 'failed', 'and reads failed, never "finished"');
  }
  // bounded: every refused call is counted, the distinct names stop at the cap
  {
    const many = (emit, runId) => { for (let i = 0; i < 9; i++) { call(emit, runId, 'c' + i, 'tool_' + i); res(emit, runId, 'c' + i, 'denied'); } };
    const b = await fire(many);
    A.eq([b.job.lastRefused.count, b.job.lastRefused.tools.length, b.result.refused, b.result.refusedTools.length], [9, cronDriverMod.MAX_REFUSED_TOOLS, 9, cronDriverMod.MAX_REFUSED_TOOLS], 'nine refused calls of nine tools: all counted, six named');
    // a result whose call was never seen still counts, with no name invented for it
    const orphan = await fire((emit, runId) => res(emit, runId, 'never-called', 'denied'));
    A.eq(orphan.job.lastRefused, { runId: orphan.job.lastRunId, count: 1, tools: [] }, 'a refused result with no call on the stream is counted and named nothing');
  }
  // markRun's own shape rules
  {
    const base = [cronStore.makeJob({ id: 'j1', prompt: 'do it', agentId: 'a', schedule: cron.parseSchedule('every 1m', T0) }, { id: 'j1', now: T0 })];
    const mark = refused => cronStore.getJob(cronStore.markRun(base, 'j1', { runId: 'r1', status: 'ok', reason: 'done', outcome: 'succeeded', output: 'x', refused }, { now: T0 + 1 }), 'j1');
    A.eq(mark({ count: '2', tools: ['fs_write', 'fs_write', '', null, 7, ' shell_exec '] }).lastRefused, { runId: 'r1', count: 2, tools: ['fs_write', '7', 'shell_exec'] }, 'markRun keeps a whole count and distinct, trimmed names');
    for (const none of [undefined, null, {}, { count: 0, tools: ['fs_write'] }, { count: -1 }, { count: 'x' }, 'text', 5]) {
      A.ok(!('lastRefused' in mark(none)), 'markRun keeps no lastRefused for ' + JSON.stringify(none));
    }
    A.eq(mark({ count: 1, tools: ['x'.repeat(200)] }).lastRefused.tools[0].length, 80, 'a tool name is clipped');
    A.eq(JSON.stringify(mark(undefined)), JSON.stringify(cronStore.getJob(cronStore.markRun(base, 'j1', { runId: 'r1', status: 'ok', reason: 'done', outcome: 'succeeded', output: 'x' }, { now: T0 + 1 }), 'j1')),
      'a settlement that names no refusal writes the record it always wrote');
  }

  /* ---- 4. the words ---- */
  const RAN = '2023-11-14T22:14:20.000Z';
  const mk = (id, extra) => Object.assign(cronStore.makeJob({ id, name: 'job ' + id, agentId: 'agent', prompt: 'do it', schedule: cron.parseSchedule('every 1h', T0) }, { id, now: T0 }),
    { lastRunAt: RAN, lastRunId: 'run-1', lastStatus: 'ok', lastReason: 'done', lastOutcome: 'succeeded' }, extra || {});
  const one = mk('one', { lastRefused: { runId: 'run-1', count: 1, tools: ['fs_write'] } });
  const three = mk('three', { lastRefused: { runId: 'run-1', count: 3, tools: ['fs_write', 'shell_exec'] } });
  A.ok(typeof RunOutcome.notAllowedSaid === 'function', 'RunOutcome exports notAllowedSaid');
  const said = (n, t) => (typeof RunOutcome.notAllowedSaid === 'function' ? RunOutcome.notAllowedSaid(n, t) : '(missing)');
  A.eq([said(1, ['fs_write']), said(3, ['fs_write', 'shell_exec']), said(2, []), said(2)],
    ['1 action was not allowed: fs_write', '3 actions were not allowed: fs_write, shell_exec', '2 actions were not allowed', '2 actions were not allowed'], 'notAllowedSaid: the one sentence');
  A.eq([said(0, ['x']), said(null), said('x'), said(-2)], ['', '', '', ''], 'notAllowedSaid: nothing refused says nothing');
  A.eq(RunOutcome.fireLook(one), { tone: 'problem', word: 'not all allowed', why: 'the run finished, but 1 action was not allowed: fs_write', at: RAN }, 'fireLook: finished, but 1 action was not allowed');
  A.eq(RunOutcome.fireLook(three).why, 'the run finished, but 3 actions were not allowed: fs_write, shell_exec', 'fireLook: three calls, two tools');
  // only the LAST fire's facts speak; a clean or hostile record stays ok
  A.eq(RunOutcome.fireLook(mk('stale', { lastRefused: { runId: 'run-0', count: 1, tools: ['fs_write'] } })).tone, 'ok', 'facts bound to another fire are not this fire\'s verdict');
  for (const none of [null, undefined, {}, 'x', 5, { count: 0, tools: ['fs_write'] }, { runId: 'run-1', count: 'many' }]) {
    let r = null; try { r = RunOutcome.fireLook(mk('none', { lastRefused: none })); } catch (e) { r = { tone: 'threw ' + e }; }
    A.eq(r.tone, 'ok', 'fireLook stays ok on lastRefused ' + JSON.stringify(none));
  }
  // the verdicts that outrank it keep their own words
  A.eq(RunOutcome.fireLook(Object.assign({}, one, { lastLine: { stopped: 'Writer failed' } })).word, 'line stopped', 'a stopped work line is still said as the line stop');
  A.eq(RunOutcome.fireLook(Object.assign({}, one, { inFlight: true })).tone, 'running', 'a fire running now is running');
  A.eq(RunOutcome.fireLook(Object.assign({}, one, { lastHold: { at: '2023-11-14T23:00:00.000Z', binding: 'b', say: 'held' } })).tone, 'held', 'a newer hold is the verdict');
  A.eq(RunOutcome.fireLook(Object.assign({}, one, { lastStatus: 'error', lastOutcome: 'failed', lastError: 'boom' })).tone, 'failed', 'a failure is the verdict');
  A.eq(RunOutcome.fireLook(Object.assign({}, one, { lastStatus: 'stopped', lastOutcome: 'stopped' })).tone, 'stopped', 'a stop is the verdict');

  // the four record readers, each the real module
  const cardOf = (job, src) => {
    const text = src || fs.readFileSync(path.join(ROOT, 'frontend/app/windows/routines.js'), 'utf8');
    const fns = ['failedAs', 'endMark', 'recordOutcome', 'lastResult'].map(n => functionSourceIn(text, n)).filter(Boolean);
    return new Function('esc', 'fmtRel', 'RunOutcome', fns.join('\n') + '\nreturn lastResult;')(v => String(v == null ? '' : v), () => 'just now', RunOutcome)(job);
  };
  A.eq(cardOf(one), '<span style="color:var(--warn)">⚠ not all allowed</span> <span class="dim">just now — the run finished, but 1 action was not allowed: fs_write</span>',
    'the ROUTINES card: the row\'s own warn look, the word, and the sentence naming the tool');
  A.ok(!/✓ ok/.test(plain(cardOf(three))) && /3 actions were not allowed: fs_write, shell_exec/.test(plain(cardOf(three))), 'the ROUTINES card: three calls, two tools, no green ok');
  if (fs.existsSync(path.join(ROOT, 'website/app/app/windows/routines.js'))) {
    A.eq(cardOf(one, fs.readFileSync(path.join(ROOT, 'website/app/app/windows/routines.js'), 'utf8')), cardOf(one), 'the website mirror\'s card says the same');
  }
  {
    const out = await makeSlashActions({ cron: { jobs: () => [one], armed: () => true } }).run('routine', 'list', { agentId: 'agent' });
    const l = ((out && out.lines) || [])[0] || '';
    A.ok(/\]; last not all allowed \(the run finished, but 1 action was not allowed: fs_write\)$/.test(l), '/routine list says it in the problem\'s own word, never "last ok" or "last line stopped" (got ' + l + ')');
    const lineStop = await makeSlashActions({ cron: { jobs: () => [mk('ls', { lastLine: { stopped: 'Writer failed' } })], armed: () => true } }).run('routine', 'list', { agentId: 'agent' });
    A.ok(/\]; last line stopped \(the work line stopped early — Writer failed\)$/.test(((lineStop && lineStop.lines) || [])[0] || ''), '/routine list still says a stopped line as "last line stopped"');
  }
  {
    const out = await makeRoutineTools({ listJobs: () => [one] }).listTool.run({}, { agentId: 'agent' });
    const t = (JSON.parse(out.content).jobs || [])[0] || {};
    A.eq([t.lastStatus, t.look], ['ok', { tone: 'problem', word: 'not all allowed', why: 'the run finished, but 1 action was not allowed: fs_write', at: RAN }], 'routine.list keeps lastStatus as stored and carries the verdict as look');
  }
  {
    const host = makeRemoteHost({ now: () => 1, newId: () => 'x', broadcast: () => {}, roster: () => [], liveRuns: () => [], routines: () => [one] });
    const r = (await host.routines())[0] || {};
    A.eq([r.lastStatus, r.look], ['ok', { tone: 'problem', word: 'not all allowed', why: 'the run finished, but 1 action was not allowed: fs_write' }], 'the phone host\'s row carries the same verdict');
  }

  // the HUD toast: the cron.result listener sliced whole from world.js (test/outcome-family.census.test.js)
  {
    const worldSrc = fs.readFileSync(path.join(ROOT, 'frontend/app/world.js'), 'utf8');
    const at = worldSrc.indexOf("U.bus.on('cron.result', p => {");
    const src = at < 0 ? '' : worldSrc.slice(at, worldSrc.indexOf('\n    });', at) + '\n    });'.length);
    A.ok(!!src, 'fixture: the HUD\'s cron.result listener is lifted from world.js');
    let on = null; const notes = [];
    if (src) new Function('U', 'hudNote', 'RunOutcome', src)({ bus: { on: (n, fn) => { if (n === 'cron.result') on = fn; } } }, (txt, cls, opts, category) => notes.push({ txt, cls: cls || '', opts: opts || null, category: category || '' }), RunOutcome);
    const toast = p => { notes.length = 0; if (on) on(p); return notes[0] || {}; };
    const ok = { jobId: 'j1', runId: 'r1', outcome: 'ok', reason: 'done', runOutcome: 'succeeded' };
    const t = toast(Object.assign({}, ok, { refused: 1, refusedTools: ['fs_write'] }));
    A.eq([t.txt, t.cls, t.category], ['⚠ schedule finished, but 1 action was not allowed: fs_write', 'warn', ''], 'the toast: finished, but 1 action was not allowed, a warning no digest mute hides');
    A.eq(t.opts, { kind: 'alert', go: { ws: 'cron-r1' }, key: 'cron-not-allowed:j1' }, 'it opens the run\'s own session, and a routine keeps one bell entry for it, not one per fire');
    A.eq(toast(Object.assign({}, ok, { refused: 3, refusedTools: ['fs_write', 'shell_exec'] })).txt, '⚠ schedule finished, but 3 actions were not allowed: fs_write, shell_exec', 'the toast: three calls, two tools');
    const plainOk = toast(ok);
    A.eq([plainOk.txt, plainOk.cls, plainOk.opts, plainOk.category], ['◷ schedule completed', 'good', { go: { ws: 'cron-r1' } }, 'cronDigest'], 'a fire with nothing refused toasts exactly what it did');
    A.eq(toast(Object.assign({}, ok, { refused: 0, refusedTools: [] })).txt, '◷ schedule completed', 'a zero count is a clean fire');
    A.eq(toast({ jobId: 'j1', runId: 'r1', outcome: 'silent', reason: 'done', refused: 1, refusedTools: ['fs_write'] }).txt, undefined, 'a silent fire stays silent');
    A.eq(toast({ jobId: 'j1', runId: 'r1', outcome: 'failed', reason: 'error', runOutcome: 'failed', refused: 1, refusedTools: ['fs_write'] }).txt, '✕ schedule failed — error', 'a failed fire is said as the failure');
    A.eq(toast({ jobId: 'j1', runId: 'r1', outcome: 'stopped', reason: 'cancelled', runOutcome: 'stopped', refused: 1, refusedTools: ['fs_write'] }).txt, '■ schedule stopped before it finished', 'a stopped fire is said as the stop');
  }

  // THE RUN NOW BUTTON'S OWN VERDICT (frontend/app/windows/routines.js: the press's stream reader, its inline result and its toast, sliced as
  // test/outcome-family.census.test.js slices them). The stream carries the entry run only, so the press reads the fire's record.
  {
    const btnSrc = fs.readFileSync(path.join(ROOT, 'frontend/app/windows/routines.js'), 'utf8');
    const at = btnSrc.indexOf('            const reader = resp.body.getReader()');
    const body = at < 0 ? '' : btnSrc.slice(at, btnSrc.indexOf('\n', btnSrc.indexOf('notify(', at)));
    A.ok(!!body, 'fixture: the Run Now press is lifted from windows/routines.js');
    async function press(events, record) {
      const bytes = new TextEncoder().encode(events.map(([name, payload]) => JSON.stringify({ name, payload })).join('\n') + '\n');
      let sent = false;
      const reader = { async read() { if (sent) return { done: true }; sent = true; return { done: false, value: bytes }; } };
      const ob = { innerHTML: '' }, toasts = [];
      const Harness = { api: { get: async () => ({ jobs: [Object.assign({ id: 'j1' }, record)] }) } };
      await new Function('resp', 'TextDecoder', 'ob', 'esc', 'notify', 'RunOutcome', 'Harness', 'id', 'return (async () => {\n' + body + '\n})();')(
        { body: { getReader: () => reader } }, TextDecoder, ob, v => String(v == null ? '' : v), (m, k) => toasts.push([m, k]), RunOutcome, Harness, 'j1');
      return { toast: toasts.pop() || [], out: ob.innerHTML };
    }
    const run = [['agent.run.start', { agentId: 'agent', runId: 'rn1', trigger: 'manual' }], ['agent.tool_call', { runId: 'rn1', callId: 'c1', name: 'fs_write' }],
      ['agent.tool_result', { runId: 'rn1', callId: 'c1', ok: false, isError: true, summary: 'denied' }], ['agent.token', { runId: 'rn1', delta: 'Done. The report is published.' }],
      ['agent.run.end', { agentId: 'agent', runId: 'rn1', reason: 'done', outcome: 'succeeded' }]];
    const fire = { runId: 'rn1', outcome: 'succeeded' };
    const refusedPress = body ? await press(run, { lastFire: fire, lastRefused: { runId: 'rn1', count: 1, tools: ['fs_write'] } }) : { toast: [], out: '' };
    A.eq(refusedPress.toast, ['schedule finished, but 1 action was not allowed: fs_write', 'warn'], 'Run Now: a press whose action was not allowed toasts that, as a warning, never a green "routine ran"');
    A.eq(refusedPress.out, '<span style="color:var(--warn)">⚠ schedule finished, but 1 action was not allowed: fs_write</span><div class="dim">Done. The report is published.</div>',
      'Run Now: and says it above the reply in its inline result');
    const cleanPress = body ? await press(run, { lastFire: fire }) : { toast: [], out: '' };
    A.eq([cleanPress.toast, cleanPress.out], [['schedule ran', 'good'], 'Done. The report is published.'], 'Run Now: a press with nothing refused on its record says exactly what it did');
    const otherFire = body ? await press(run, { lastFire: fire, lastRefused: { runId: 'rn0', count: 1, tools: ['fs_write'] } }) : { toast: [] };
    A.eq(otherFire.toast, ['schedule ran', 'good'], 'Run Now: another fire\'s refusal is not this press\'s');
    const stoppedLine = body ? await press(run, { lastFire: { runId: 'rn1', outcome: 'stopped' }, lastRefused: { runId: 'rn1', count: 1, tools: ['fs_write'] } }) : { toast: [] };
    A.eq(stoppedLine.toast, ['schedule stopped before it finished', ''], 'Run Now: a fire whose line was stopped is still said as the stop');
  }

  A.report('routine-refused');
})().catch(e => { console.log('FAIL: threw ' + (e && e.stack || e)); process.exit(1); });
