/* node test/cron.clock-rewind.test.js — a wall clock that jumped FORWARD and was then corrected back must not strand
   every recurring routine at the bad clock's future (sweep/autonomy 2026-10-20). Pure planTick + store reducers.

   THE HOLE: a boot with a wrong RTC (or a VM resumed with a skewed clock) ticks at "next week": each recurring routine
   fires its one catch-up and advance-before-run persists nextRunAt a period past THAT time. Minutes later NTP puts the
   clock back. planTick only ever asks "is nextRunAt due?", so an hourly routine and a daily 9am routine both went
   silent for the whole week (0 fires in 2 real days, "next in 7d"). A recurring routine whose lastRunAt is in the
   FUTURE is the unambiguous trace of a rewound clock; planTick now re-anchors its next fire from the real now
   (without firing) instead of sleeping until the bad clock catches up. A normal schedule is untouched. */
'use strict';
const A = require('./_assert.js');
const cron = require('../sidecar/cron.js');
const store = require('../sidecar/cron-store.js');

const H = 3600000, D = 24 * H;
const T = Date.UTC(2026, 9, 20, 12, 0);
const iso = ms => new Date(ms).toISOString();

function simulate(spec) {
  let jobs = store.createJob([], { name: spec, prompt: 'p', schedule: cron.parseSchedule(spec, T), agentId: 'agent' }, { id: 'j', now: T, defaultTz: 'UTC' });
  const jumped = T + 7 * D;                                  // the clock reads a week ahead
  const p = cron.planTick(jobs, jumped, { defaultTz: 'UTC' });
  jobs = jobs.map(j => Object.assign({}, j, { nextRunAt: iso(p.next[0].nextAt) }));
  jobs = store.markRun(jobs, 'j', { runId: 'r1', status: 'ok', reason: 'done' }, { now: jumped + 60000, defaultTz: 'UTC' });
  const fires = [];
  for (let t = T + 5 * 60000; t < T + 2 * D; t += 60000) {   // NTP corrected it: two REAL days of 1-minute ticks
    const q = cron.planTick(jobs, t, { defaultTz: 'UTC' });
    for (const nx of q.next) jobs = jobs.map(j => (j.id === nx.jobId ? Object.assign({}, j, { nextRunAt: iso(nx.nextAt) }) : j));
    if (q.fire.length) { fires.push(t); jobs = store.markRun(jobs, 'j', { runId: 'r' + t, status: 'ok', reason: 'done' }, { now: t, defaultTz: 'UTC' }); }
  }
  return { fires, job: store.getJob(jobs, 'j') };
}

{
  const r = simulate('every 1h');
  A.ok(r.fires.length >= 40, 'an hourly routine keeps firing after the clock is corrected back (fired ' + r.fires.length + 'x in 2 real days)');
  A.ok(r.fires[0] - (T + 5 * 60000) <= H + 60000, 'its first fire after the correction is within one period of the real now');
}
{
  const r = simulate('0 9 * * *');
  A.eq(r.fires.map(t => iso(t).slice(11, 16)), ['09:00', '09:00'], 'a daily 9am routine fires each real 9:00 after the correction (not a week later)');
  A.eq(r.fires.length ? iso(r.fires[0]).slice(0, 10) : null, '2026-10-21', 'the first one is the very next real 9:00');
}
// an ordinary routine (lastRunAt in the past) is untouched: a not-due job yields no fire and no rewrite
{
  const jobs = [Object.assign(store.makeJob({ name: 'n', prompt: 'p', schedule: cron.parseSchedule('every 1h', T), agentId: 'agent' }, { id: 'n', now: T }), { lastRunAt: iso(T - 10 * 60000), nextRunAt: iso(T + 50 * 60000) })];
  const q = cron.planTick(jobs, T, {});
  A.eq([q.fire.length, q.next.length], [0, 0], 'a healthy not-yet-due routine is left exactly as it is');
}
// a lastRunAt only slightly ahead (clock skew between settlement and tick) is not treated as a rewind
{
  const jobs = [Object.assign(store.makeJob({ name: 'n', prompt: 'p', schedule: cron.parseSchedule('every 1h', T), agentId: 'agent' }, { id: 'n', now: T }), { lastRunAt: iso(T + 30000), nextRunAt: iso(T + H) })];
  A.eq(cron.planTick(jobs, T, {}).next.length, 0, 'a few seconds of skew is not a rewound clock');
}

/* 12-24, through the driver itself (bench: "Ten minutes, next in 366d", for good). The last run's end is not the only trace, and not always there:
   a run that ended after the correction has an honest one, and a job moved on without a run has none. Each look now writes down when it set a
   next time. A next time that is only far away proves nothing and is left alone. */
(async () => {
  const { makeCronDriver } = require('../sidecar/cron-driver.js'), YEAR = 366 * D, flush = () => new Promise(r => setImmediate(r));
  const station = (specs, over) => {
    let jobs = [], t = T, wait = null; const runs = [], ends = [];
    const make = (spec, at) => { jobs = store.createJob(jobs, { name: spec, prompt: 'p', schedule: cron.parseSchedule(spec, at), agentId: 'a' + jobs.length }, { id: 'j' + jobs.length, now: at, defaultTz: 'UTC' }); };
    specs.forEach(s => make(s, T));
    jobs = jobs.map((j, i) => Object.assign({}, j, (over || [])[i]));
    let n = 0;
    const d = makeCronDriver({ getJobs: () => jobs, setJobs: j => { jobs = j; return true; }, newId: () => 'r' + (++n), newAbort: () => new AbortController(), now: () => t, getKey: () => 'k', defaultModel: 'm', persona: 'p',
      defaultTz: 'UTC', maxRunMs: 480000, deliverResult: () => ({ ok: true }), emit: () => {}, runOnce: async o => { runs.push([o.agentId, t]); if (wait) await wait; if (ends.length) throw ends.shift(); o.emit('agent.run.end', { runId: o.runId, reason: 'done' }); } });
    return { make, runs, ends, job: i => jobs[i], hold: () => { let go; wait = new Promise(r => { go = r; }); return () => { wait = null; go(); }; },
      look: async at => { t = at; d.applyTick(at); await flush(); await flush(); await flush(); }, at: v => { t = v; } };
  };
  const inDays = (j, from) => Math.round((Date.parse(j.nextRunAt) - from) / H) / 24;
  {
    const s = station(['every 1d', '0 9 * * *']), end = s.hold();
    await s.look(T + YEAR); A.eq(s.runs.length, 2, 'fixture: both run in the jump');
    s.at(T + 60000); end(); await flush(); await flush(); await flush();
    A.ok([0, 1].every(i => Date.parse(s.job(i).lastRunAt) === T + 60000), 'fixture: they end after the clock was put right, so their last run is an honest one');
    await s.look(T + 120000);
    A.eq([inDays(s.job(0), T), inDays(s.job(1), T)], [1, 21 / 24], 'a run that began under the wrong clock and ended under the right one: the next time is counted from now');
    A.eq(s.runs.length, 2, 'and nothing is run to catch up');
    await s.look(T + 180000); await s.look(T + 21 * H); A.eq(s.runs.length, 3, 'nine o\'clock comes on the real day');
  }
  {
    const s = station(['every 10m']);
    await s.look(T + YEAR); A.eq([s.runs.length, s.job(0).lastRunAt], [0, null], 'fixture: every ten minutes, late by a year, is moved on without a run');
    s.make('every 1d', T + YEAR);
    await s.look(T + 60000); await s.look(T + 120000);
    A.eq(Date.parse(s.job(0).nextRunAt), T + 60000 + 10 * 60000, 'a schedule moved on without a run comes back too, set once and not pushed along by every look');
    A.eq(inDays(s.job(1), T), 1, 'and so does one made while the clock was wrong');
  }
  {
    const s = station(['every 1h']), end = s.hold(); s.ends.push(Object.assign(new Error('fetch failed'), { transient: true }));
    await s.look(T + YEAR); s.at(T + 60000); end(); await flush(); await flush(); await flush();
    A.eq([s.job(0).retryCount, Date.parse(s.job(0).nextRunAt) < T + 5 * 60000, inDays({ nextRunAt: s.job(0).retryAnchorAt }, T) > 300], [1, true, true], 'fixture: it failed after the correction, a retry waits, and its anchor is a year away');
    const retry = Date.parse(s.job(0).nextRunAt);
    await s.look(T + 90000); A.eq([Date.parse(s.job(0).nextRunAt), s.job(0).retryCount], [retry, 1], 'the back-off stays where it is');
    await s.look(retry); A.eq([s.runs.length, Date.parse(s.job(0).nextRunAt)], [2, retry + H], 'the retry runs, and the time after it is an hour on, not a year');
  }
  {
    const s = station(['every 1h', 'every 1d']);
    await s.look(T + YEAR); await s.look(T + 60000);
    A.eq([s.job(0).lastRunAt, s.job(0).lastOkAt, s.job(0).lastRunClock], [iso(T + 60000), iso(T + 60000), 'wrong'], 'the last run\'s time is not next year: before now is all that is known, and it says so');
    await s.look(T + 60000 + H); A.eq([s.job(0).lastRunAt, 'lastRunClock' in s.job(0)], [iso(T + 60000 + H), false], 'the next run has a time again');
  }
  { // far away on purpose, and small corrections: nothing is touched
    const far = [{ lastRunAt: iso(T - H) }, {}, { retryCount: 2, nextRunAt: iso(T + 50 * 60000), retryAnchorAt: iso(T + 2 * 60000) }, { nextRunAt: iso(T + 9 * D) }, { plannedAt: iso(T + 60000), lastRunAt: iso(T + 45000) }];
    const s = station(['0 9 1 * *', '0 9 25 12 *', 'every 2m', 'every 1d', 'every 1d'], far), was = JSON.stringify([0, 1, 2, 3, 4].map(s.job));
    await s.look(T + 1000);
    A.eq(JSON.stringify([0, 1, 2, 3, 4].map(s.job)), was, 'monthly, yearly, a back-off longer than the schedule, a time someone moved nine days on, and a clock corrected by a minute');
    const fall = Date.UTC(2026, 10, 1, 5, 0), ny = [Object.assign(store.makeJob({ name: 'n', prompt: 'p', schedule: cron.parseSchedule('0 9 * * *', fall), agentId: 'agent' }, { id: 'n', now: fall, defaultTz: 'America/New_York' }), { plannedAt: iso(fall) })];
    A.eq(cron.planTick(ny, fall + 2 * H, { defaultTz: 'America/New_York' }).next.length, 0, 'the night the hour is set back');
    const once = [Object.assign(store.makeJob({ name: 'o', prompt: 'p', schedule: cron.parseSchedule(iso(T + 3 * D), T), agentId: 'agent' }, { id: 'o', now: T + YEAR }), { nextRunAt: iso(T + 3 * D) })];
    A.eq(cron.planTick(once, T, {}).next.length, 0, 'a one-time schedule keeps its date');
  }
  A.report('cron.clock-rewind');
})();
