/* node test/cron-hold-record.test.js — a HELD scheduled fire leaves a receipt on the routine's record (ops-1115 T1, W6).

   The W3.1 unattended hold returned before markRun, so a held routine's card kept its last green ok and nothing on the
   record said it had been held. Now the held fire writes the additive job.lastHold = { at, binding, say } (cron-store
   markHeld; a one-shot's in the same releaseHeldOnce write), and the next real fire removes it (markRun). lastStatus, the
   failure streak, nextRunAt and NEEDS YOU are untouched: a hold is not a failure.

   Red at 45e7ee302 (no lastHold); green after. The real cron-driver and cron-store, the unattended-hold.test.js tickAt
   shape (admitUnattended returning the host's hold shape). */
'use strict';
const A = require('./_assert.js');
const cron = require('../sidecar/cron.js');
const cronStore = require('../sidecar/cron-store.js');
const { makeCronDriver } = require('../sidecar/cron-driver.js');

const T0 = Date.UTC(2026, 10, 9, 8, 0, 0), MIN = 60000;
const iso = ms => new Date(ms).toISOString();
const HOLD = { ok: false, binding: 'window-reserve', say: 'held: the 5-hour window is at 92%' };
const flush = () => new Promise(r => setImmediate(r));

// ONE driver over `jobs`; tick(at) runs a pass at `at`. hold() decides each fire's admission (null admits).
function rig(jobs, hold, over) {
  const s = Object.assign({ jobs, runs: [], admits: [], writes: 0 }, over);
  let n = 0, at = T0;
  s.hold = hold;
  s.driver = makeCronDriver({
    getJobs: () => s.jobs, setJobs: (j) => { s.writes++; s.jobs = j; return true; },
    runOnce: (o) => { s.runs.push(o); return s.settle ? s.settle(o) : new Promise(() => {}); },
    emit: () => {}, newId: () => 'fire-' + (++n), newAbort: () => new AbortController(), now: () => at,
    getKey: () => 'sk', hasCredential: () => s.keyed !== false, defaultModel: 'm', persona: 'P', maxRunMs: 8 * MIN,
    admitUnattended: (job) => { s.admits.push(job.id); return s.hold ? s.hold(job) : null; },
    cannotRun: (job, route) => (s.cannot ? s.cannot(job, route) : null),
    contextFor: (job) => { if (s.waits && s.waits(job)) throw Object.assign(new Error('review the steps'), { hold: { binding: 'workflow-review', say: 'Its steps had changed, so it did not run.' } }); return ''; },
    maxParallel: s.parallel || 0, advanceChain: s.advance, cutLine: s.cut
  });
  s.tick = (ms) => { at = ms; const w = s.writes; const r = s.driver.applyTick(ms); r.writes = s.writes - w; return r; };
  s.job = (id) => cronStore.getJob(s.jobs, id) || {};
  return s;
}
const hourlyJob = () => cronStore.makeJob({ id: 'hourly', prompt: 'tidy the inbox', agentId: 'agent', schedule: cron.parseSchedule('every 1h', T0) }, { id: 'hourly', now: T0 });
const okRun = (o) => { o.emit('agent.token', { delta: 'tidied' }); o.emit('agent.run.end', { runId: o.runId, reason: 'done', outcome: 'succeeded' }); return Promise.resolve({ text: 'tidied' }); };

(async () => {
  /* ---- RED: a held tick writes lastHold and leaves the routine's result, streak and schedule as the advance left them ---- */
  {
    const seed = Object.assign(hourlyJob(), { lastStatus: 'ok', lastRunAt: iso(T0 - 30 * MIN), consecutiveFailures: 0 });
    const free = rig([seed], () => null);   // the same tick, admitted: the advance-before-run values
    free.tick(T0 + 60 * MIN);
    const held = rig([seed], () => HOLD);
    const r = held.tick(T0 + 60 * MIN);
    A.eq([r.fired, held.admits], [0, ['hourly']], 'the fire was asked and held');
    A.eq(held.job('hourly').lastHold, { at: iso(T0 + 60 * MIN), binding: 'window-reserve', say: 'held: the 5-hour window is at 92%' }, 'the record says it was held, when, and by what');
    A.eq([held.job('hourly').lastStatus, held.job('hourly').consecutiveFailures, held.job('hourly').nextRunAt],
      ['ok', 0, free.job('hourly').nextRunAt], 'lastStatus, the failure streak and nextRunAt are exactly the advance-before-run values');
    A.eq(held.job('hourly').lastRunAt, iso(T0 - 30 * MIN), 'a hold is no run: lastRunAt is untouched');
  }

  /* ---- A FIRE ITS MODEL CANNOT DO (an app's refresh on an outside agent, which has no app tools): held like the unattended hold, a fire
     a person asked for included. No result, no streak (so it never switches the schedule off), and it starts again by itself. ---- */
  {
    const NO = { binding: 'app-tools', say: 'ULTRON runs on Antigravity, which cannot refresh StarNet apps.' };
    const s = rig([Object.assign(hourlyJob(), { lastStatus: 'ok', lastRunAt: iso(T0 - 30 * MIN) })], () => null);
    const routes = [];
    s.cannot = (job, route) => { routes.push(route.provider + '/' + route.model); return NO; };
    s.settle = okRun;
    for (let i = 1; i <= 12; i++) s.tick(T0 + i * 60 * MIN);
    A.eq([s.runs.length, routes.length, routes[0]], [0, 12, 'openrouter/m'], 'a fire its model cannot do never starts, and is asked with the pair it would run on');
    A.eq([s.job('hourly').lastHold && s.job('hourly').lastHold.say, s.job('hourly').enabled, s.job('hourly').lastStatus, s.job('hourly').consecutiveFailures || 0],
      [NO.say, true, 'ok', 0], 'the record carries the reason; twelve of them neither fail the routine nor switch it off');
    s.jobs = cronStore.triggerJob(s.jobs, 'hourly', { now: T0 + 12 * 60 * MIN + MIN, personAsked: true });
    s.tick(T0 + 12 * 60 * MIN + MIN);
    A.eq(s.runs.length, 0, 'a person asking for it does not give the model the tools: not started either');
    const out = rig([hourlyJob()], () => null);
    out.cannot = () => NO; out.keyed = false;
    out.tick(T0 + 60 * MIN);
    A.eq([out.job('hourly').lastHold && out.job('hourly').lastHold.say, out.job('hourly').blockedConfig || null], [NO.say, null], 'signed out as well: still that reason, and no failed setup on the record');
    s.cannot = null;
    s.tick(T0 + 14 * 60 * MIN);
    for (let i = 0; i < 10; i++) await flush();
    A.eq([s.runs.length, s.job('hourly').lastStatus, 'lastHold' in s.job('hourly')], [1, 'ok', false], 'another model: the next fire runs by itself and the reason is gone');
  }

  /* ---- LIVENESS: an identical recurring hold writes once; a different hold writes again ---- */
  {
    const s = rig([hourlyJob()], () => HOLD);
    const a = s.tick(T0 + 60 * MIN), b = s.tick(T0 + 120 * MIN), c = s.tick(T0 + 180 * MIN);
    A.eq([a.writes - b.writes, b.writes - c.writes], [1, 0], 'liveness: the first hold costs one extra write; an identical recheck none (' + [a.writes, b.writes, c.writes] + ')');
    A.eq(s.job('hourly').lastHold.at, iso(T0 + 60 * MIN), 'liveness: an identical hold keeps its first time');
    s.hold = () => ({ ok: false, binding: 'rail', say: 'held: unattended work used its daily allowance' });
    const d = s.tick(T0 + 240 * MIN);
    A.eq(d.writes, a.writes, 'liveness: a different hold is written once more');
    A.eq([s.job('hourly').lastHold.binding, s.job('hourly').lastHold.at], ['rail', iso(T0 + 240 * MIN)], 'liveness: and the record names the new hold');
  }

  /* ---- LIVENESS: a later real fire removes lastHold (the key is absent) ---- */
  {
    const s = rig([hourlyJob()], () => HOLD);
    s.tick(T0 + 60 * MIN);
    A.ok(!!s.job('hourly').lastHold, 'held first');
    s.hold = () => null;
    s.settle = okRun;
    s.tick(T0 + 120 * MIN);
    for (let i = 0; i < 10; i++) await flush();
    A.eq(s.job('hourly').lastStatus, 'ok', 'liveness: the next fire ran and settled ok');
    A.eq(Object.prototype.hasOwnProperty.call(s.job('hourly'), 'lastHold'), false, 'liveness: its settlement removed lastHold (absent, not null)');
  }

  /* ---- LIVENESS: a v0.15.0 job (no lastHold) loads and fires, and its settlement adds no lastHold key ---- */
  {
    const v150 = { version: 1, jobs: [{
      id: 'old', name: 'old routine', prompt: 'summarise', agentId: 'agent', schedule: { kind: 'interval', minutes: 60, display: 'every 1h' },
      scheduleDisplay: 'every 1h', enabled: true, state: 'scheduled', createdAt: iso(T0), nextRunAt: iso(T0 + 60 * MIN),
      lastRunAt: null, lastStatus: null, lastError: null, retryCount: 0, consecutiveFailures: 0, repeat: { times: null, completed: 0 },
      fireClaim: null, heartbeatAt: null, skills: [], unattendedGrants: [], meta: null } ] };
    const loaded = cronStore.loadEnvelope(JSON.stringify(v150));
    A.eq(loaded.jobs.length, 1, 'liveness: the v0.15.0 store loads');
    const s = rig(loaded.jobs, () => null);
    s.settle = okRun;
    const r = s.tick(T0 + 60 * MIN);
    for (let i = 0; i < 10; i++) await flush();
    A.eq(r.fired, 1, 'liveness: it fires');
    A.eq(s.job('old').lastStatus, 'ok', 'liveness: and settles ok');
    A.eq(Object.prototype.hasOwnProperty.call(s.job('old'), 'lastHold'), false, 'liveness: a record that never held carries no lastHold key');
    const back = cronStore.loadEnvelope(JSON.stringify(cronStore.toEnvelope(cronStore.markHeld(s.jobs, 'old', HOLD, { now: T0 + 2 * 60 * MIN }))));
    A.eq(cronStore.getJob(back.jobs, 'old').lastHold.binding, 'window-reserve', 'liveness: lastHold round-trips the store envelope');
  }

  /* ---- LIVENESS: a held ONE-SHOT rechecked on three consecutive minutes writes lastHold once, inside the release write ---- */
  {
    const once = cronStore.makeJob({ id: 'once', prompt: 'write the note', agentId: 'agent', schedule: cron.parseSchedule('in 5m', T0) }, { id: 'once', now: T0 });
    const base = rig([once], () => HOLD);
    const a = base.tick(T0 + 5 * MIN);
    A.eq([a.fired, base.job('once').fireClaim, base.job('once').nextRunAt], [0, null, iso(T0 + 6 * MIN)], 'liveness: the held one-shot is released and rechecked in a minute, as before');
    A.eq(base.job('once').lastHold, { at: iso(T0 + 5 * MIN), binding: 'window-reserve', say: 'held: the 5-hour window is at 92%' }, 'the held one-shot names its hold');
    const b = base.tick(T0 + 6 * MIN), c = base.tick(T0 + 7 * MIN);
    A.eq([a.writes, b.writes, c.writes], [2, 2, 2], 'liveness: each recheck is the claim and the release, no extra write for the receipt');
    A.eq(base.job('once').lastHold.at, iso(T0 + 5 * MIN), 'liveness: three identical holds keep the first time');
  }

  /* ---- A WORKFLOW WHOSE STEPS WAIT FOR A PERSON'S REVIEW (0.17 hold, A1; workflow-edit.js assertReady through contextFor). It was settled as a
     real failed run: a one-time schedule was used up without running, a counted one lost a repeat, and five of them switched it off. ---- */
  {
    const job = (id, when, over) => Object.assign(cronStore.makeJob({ id, prompt: 'list the prices', agentId: 'agent', runsLine: true, schedule: cron.parseSchedule(when, T0) }, { id, now: T0 }), over);
    const s = rig([job('once', 'in 5m'), job('daily', 'every 1h', { repeat: { times: 2, completed: 0 }, lastStatus: 'ok', lastRunAt: iso(T0 - 30 * MIN) })], () => null);
    s.settle = okRun; s.waits = () => true;
    const seen = []; for (let i = 5; i <= 12; i++) seen.push(s.tick(T0 + i * MIN).writes);
    const o = s.job('once');
    A.eq([s.runs.length, o.enabled, o.state, o.nextRunAt, o.fireClaim, o.lastRunAt, o.lastStatus, o.consecutiveFailures || 0, o.repeat.completed], [0, true, 'scheduled', iso(T0 + 5 * MIN), null, null, null, 0, 0], 'a one-time schedule keeps its one run: nothing started, failed or counted');
    A.eq([o.lastHold, seen], [{ at: iso(T0 + 5 * MIN), binding: 'workflow-review', say: 'Its steps had changed, so it did not run.' }, [1, 0, 0, 0, 0, 0, 0, 0]], 'its record says so, written once while it waits');
    for (let i = 1; i <= 7; i++) s.tick(T0 + i * 60 * MIN);
    const d = s.job('daily');
    A.eq([s.runs.length, d.enabled, d.lastStatus, d.consecutiveFailures || 0, d.repeat.completed, d.nextRunAt, d.lastHold && d.lastHold.at], [0, true, 'ok', 0, 0, iso(T0 + 8 * 60 * MIN), iso(T0 + 60 * MIN)], 'a repeating one goes on to its next time: seven refusals neither fail it, use its repeats nor switch it off');
    s.waits = () => false;
    s.tick(T0 + 7 * 60 * MIN + MIN);
    for (let i = 0; i < 10; i++) await flush();
    A.eq([s.runs.length, s.job('once').state, s.job('once').lastStatus, 'lastHold' in s.job('once')], [1, 'completed', 'ok', false], 'reviewed: the first tick starts the one-time run, once');
    s.tick(T0 + 7 * 60 * MIN + 2 * MIN); A.eq(s.runs.length, 1, 'and not a second time');
    // it takes nobody's place: under a cap of one, the others still run
    const q = { parallel: 1 }, r = rig([job('once', 'in 5m'), hourlyJob()], () => null, q);
    r.settle = okRun; r.waits = j => j.id === 'once';
    const t = r.tick(T0 + 60 * MIN); A.eq([t.fired, t.deferred, r.runs.length], [1, [], 1], 'one that waits holds no slot');
    // a retry it takes from a repeating schedule goes with its occurrence: the next one is a new one
    const y = rig([job('daily', 'every 1h', { retryCount: 1, retryAnchorAt: iso(T0 + 60 * MIN), nextRunAt: iso(T0 + 2 * MIN), occurrenceScope: 'cron:daily:1' })], () => null);
    y.waits = () => true; y.tick(T0 + 2 * MIN);
    A.eq([y.job('daily').retryCount, y.job('daily').retryAnchorAt, y.job('daily').occurrenceScope, y.job('daily').nextRunAt], [0, null, null, iso(T0 + 60 * MIN)], 'and is no second try of the one before');
    // the station died during its run and the steps changed: the claim of the dead run stayed for good, and the review was refused for it
    const x = rig([job('once', 'in 5m', { fireClaim: T0 + 5 * MIN, heartbeatAt: T0 + 6 * MIN, lastHold: { at: iso(T0), binding: 'workflow-review', say: 'Its steps had changed, so it did not run.' } })], () => null);
    x.settle = okRun; x.waits = () => true;
    A.eq([x.tick(T0 + 13 * MIN).writes, x.job('once').fireClaim, x.job('once').heartbeatAt], [0, T0 + 5 * MIN, T0 + 6 * MIN], 'a claim that may still be a live run is left alone');
    A.eq([x.tick(T0 + 14 * MIN).writes, x.job('once').fireClaim, x.job('once').heartbeatAt, x.job('once').lastHold.at, x.runs.length], [1, null, null, iso(T0), 0], 'given up as dead: it is let go, in one write, and nothing starts');
    A.eq(x.tick(T0 + 15 * MIN).writes, 0, 'and not written again');
    x.waits = () => false; x.tick(T0 + 16 * MIN); for (let i = 0; i < 10; i++) await flush();
    A.eq([x.runs.length, x.job('once').state], [1, 'completed'], 'reviewed: it runs once');
  }

  /* ---- the workflow is taken off the floor while its first step runs (0.17 hold, A5): the host refuses while it still builds the line's
     seed. That threw past the fire, which never settled: its schedule read as running, with no result, until it was given up as dead. ---- */
  {
    const why = 'this workflow was taken off the station while it ran', cuts = [];
    const over = { advance: () => { throw Object.assign(new Error('Saved routing authority is held'), { held: true, why }); }, cut: (e, id, runId, text) => { cuts.push([id, text]); return { text, usd: 0, hops: [], stopped: e.why, stop: { code: 'stage_incomplete', why: e.why } }; } };
    const s = rig([Object.assign(hourlyJob(), { runsLine: true })], () => null, over); s.settle = okRun;
    s.tick(T0 + 60 * MIN); for (let i = 0; i < 10; i++) await flush();
    const j = s.job('hourly');
    A.eq([j.lastStatus, j.lastLine, cuts.map(c => c[0])], ['ok', { stopped: why, stopCode: 'stage_incomplete' }, ['hourly']], 'the fire settles, keeps what the first step made and says why the rest did not start');
    s.tick(T0 + 120 * MIN); A.eq(s.runs.length, 2, 'and its next time comes as usual');
  }

  /* ---- reducers: markHeld clips, dedupes and leaves other jobs alone ---- */
  {
    const jobs = [hourlyJob(), cronStore.makeJob({ id: 'other', prompt: 'x', agentId: 'agent', schedule: cron.parseSchedule('every 1h', T0) }, { id: 'other', now: T0 })];
    const long = cronStore.markHeld(jobs, 'hourly', { binding: 'b'.repeat(100), say: 's'.repeat(400) }, { now: T0 });
    A.eq([cronStore.getJob(long, 'hourly').lastHold.binding.length, cronStore.getJob(long, 'hourly').lastHold.say.length], [60, 240], 'markHeld clips binding to 60 and say to 240');
    A.eq(Object.prototype.hasOwnProperty.call(cronStore.getJob(long, 'other'), 'lastHold'), false, 'markHeld touches only its job');
    const again = cronStore.markHeld(long, 'hourly', { binding: 'b'.repeat(100), say: 's'.repeat(400) }, { now: T0 + MIN });
    A.ok(cronStore.getJob(again, 'hourly') === cronStore.getJob(long, 'hourly'), 'markHeld returns the job unchanged for the same hold');
  }

  A.report('cron-hold-record');
})().catch(e => { console.error(e); process.exitCode = 1; A.report('cron-hold-record'); });
