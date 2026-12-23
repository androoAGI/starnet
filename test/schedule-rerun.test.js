/* node test/schedule-rerun.test.js: A SCHEDULED JOB THE STATION STOPPED UNDER (0.17 hold; sidecar/schedule-rerun.js).

   Its record said "send it again" while its one-time schedule was about to run it again by itself, so doing what it said did the work twice.
   The real store, scheduler rule and job records; what each state of the schedule makes the job say. test/once-cut-short.http.test.js is the
   same on a station that is really stopped. */
'use strict';
const A = require('./_assert.js');
const cron = require('../sidecar/cron.js'), store = require('../sidecar/cron-store.js'), J = require('../sidecar/routing/linejobs.js');
const { schedulerState } = require('../sidecar/scheduler-state.js'), { makeScheduleRerun } = require('../sidecar/schedule-rerun.js');

const MIN = 6e4, now = Date.parse('2026-01-01T09:00:00Z'), due = now + 5 * MIN, limits = { maxRunMs: 8 * MIN, heartbeatStaleMs: 8 * MIN };
const make = spec => store.createJob([], { name: 'Prices', prompt: 'list them', agentId: 'nova', runsLine: true, schedule: cron.parseSchedule(spec, now) }, { now, id: 'c1' });
const claimed = store.claimOnceFire(make('in 5m'), 'c1', { now: due });
const start = o => J.boot(J.start({ jobs: [] }, Object.assign({ id: 'job-aaaaaaaaaaaa', line: 'p10', text: 'list them', entry: 'schedule', streamId: 'cron-r1', at: due + 5 }, o)).state, due + MIN).state;
const cut = J.get(start(), 'job-aaaaaaaaaaaa'), OUT = 'the station stopped while this job was out';
const read = (jobs, o) => { o = o || {};
  const live = o.live || null, state = schedulerState(Object.assign({ enabled: true, jobs, again: j => (live ? null : cron.claimEndsAt(j, limits)) }, o.scheduler));
  const r = makeScheduleRerun({ scheduleOf: run => (run === 'r1' ? 'c1' : undefined), worked: () => o.worked === true, redone: id => id === o.redone, schedule: id => store.getJob(jobs, id), liveRun: () => live, scheduler: () => state })(o.job || cut);
  A.eq(r.stop.why, r.error, 'the reason and the error say one thing');
  return [r.error, r.rerun || null]; };
const end = new Date(due + 8 * MIN).toISOString(), SAID = [OUT + ' — send it again', null];

A.eq([cut.status, cut.error], ['interrupted', SAID[0]], 'the record itself is written as before');
A.eq(read(claimed), [OUT + '. Its schedule runs it again from the start by itself', { state: 'owed', at: end }], 'owed: it says so, and when');
A.eq(cut.error, SAID[0], 'and the stored record is not changed by reading it');
A.eq(read(claimed, { scheduler: { halted: true } }), [OUT + '. Its schedule runs it again from the start once the E-STOP is lifted', { state: 'owed', at: null }], 'the E-STOP is on: no time is promised');
A.eq(read(claimed, { scheduler: { enabled: false } })[0], OUT + '. Its schedule runs it again from the start once scheduling is on again', 'scheduling is off');
A.eq(read(claimed, { live: 'r2' }), [OUT + '. Its schedule is running it again now', { state: 'running', at: null }], 'the second run is going');
const retry = store.markRun(claimed, 'c1', { runId: 'r2', status: 'error', reason: 'error', error: 'offline', transient: true }, { now: due + 9 * MIN });
A.eq([retry[0].fireClaim, read(retry)[1]], [null, { state: 'owed', at: retry[0].nextRunAt }], 'the second try failed for now and is tried once more: still owed');
const ran = store.markRun(claimed, 'c1', { runId: 'r2', status: 'ok' }, { now: due + 9 * MIN });
A.eq(read(ran), [OUT + '. Its schedule has run it again since', { state: 'ran', at: null }], 'it has had its turn: nobody is told to send it');
for (const [w, say] of [[{ kind: 'charge' }, 'once the charge of an earlier call is settled'], [{ kind: 'limit', limit: 'PER DAY' }, 'once its spending limit has room']])
  A.eq(read(claimed, { scheduler: { waits: () => w } }), [OUT + '. Its schedule runs it again from the start ' + say, { state: 'owed', at: null }], 'the spending check would refuse it: not "by itself", and no time');
// its turn was refused before it did anything: it has not run again
for (const [how, r] of Object.entries({ 'an unsettled charge': { reason: 'error', failureCode: 'spend_history_unavailable' }, 'a limit': { reason: 'budget', outcome: 'out_of_budget' }, 'no run was made': { reason: 'context-error' }, 'its words were refused': { reason: 'blocked' }, 'no sign-in': { reason: 'error', failureCode: 'auth' } })) {
  const no = store.markRun(claimed, 'c1', Object.assign({ runId: 'r2', status: 'error', error: 'no' }, r), { now: due + 9 * MIN });
  A.eq(read(no), SAID, how + ': the old words, and SEND IT AGAIN, are right');
  A.eq(read(no, { worked: true })[1], { state: 'ran', at: null }, how + ', but only after a step had worked: it ran');
}

A.eq(read(store.markInterrupted(store.noteOutsideStart(claimed, 'c1', 'r2'), 'c1', { runId: 'r2', startedAt: due + 9 * MIN, closed: true }))[1], { state: 'ran', at: null }, 'an outside agent that was cut off in its turn may have done it: nothing says that the work is undone');
// it did it again: what becomes of the schedule after that takes nothing back
for (const [how, jobs] of Object.entries({ deleted: [], 'made yearly': store.updateJob(ran, 'c1', { schedule: cron.parseSchedule('0 0 2 1 *', now) }, { now: due + 10 * MIN }), 'given a new date': store.updateJob(ran, 'c1', { schedule: cron.parseSchedule('2027-12-24T09:00:00Z', now), enabled: true }, { now: due + 10 * MIN }) }))
  for (const id of ['r1', 'r5']) A.eq(read(jobs, { redone: id, job: Object.assign({}, cut, { runs: [{ runId: 'r5' }] }) }), [OUT + '. Its schedule has run it again since', { state: 'ran', at: null }], how + ' afterwards, by the record of its ' + (id === 'r1' ? 'first' : 'cut-off') + ' step');
// RUN NOW before its date is an extra run: the schedule's own is still to come, and it does not make this one up
A.eq([read(make('2027-12-24T09:00:00Z')), read(store.markRun(make('2027-12-24T09:00:00Z'), 'c1', { runId: 'r2', status: 'ok', manual: true, manualAt: due + MIN }, { now: due + 2 * MIN }))], [SAID, SAID], 'pressed for next year, and once more after that');

// nothing runs it again: the old words are right, and so is SEND IT AGAIN
A.eq(read(store.pauseJob(claimed, 'c1', { now: due + MIN })), SAID, 'the schedule was switched off');
A.eq(read([]), SAID, 'the schedule was deleted');
A.eq(read(store.noteOutsideStart(claimed, 'c1', 'r1')), SAID, 'an outside agent had begun the work: planTick settles it and never fires it again');
A.eq(read(store.markInterrupted(claimed, 'c1', { runId: 'r1', startedAt: due, closed: true })), SAID, 'and once it is settled');
const every = store.markInterrupted(make('every 1h'), 'c1', { runId: 'r1', startedAt: due });
A.eq(cron.planTick(every, due + 30 * MIN, limits).fire, [], 'a repeating schedule goes on to its next time and never makes up the run that was cut off');
A.eq(read(every), SAID, 'so its job still says send it again');
for (const o of [{ entry: 'manual' }, { entry: 'sample', streamId: 'sample-1a2b3c4d' }, { streamId: 'cron-r9' }]) A.eq(read(claimed, { job: J.get(start(o), 'job-aaaaaaaaaaaa') }), SAID, 'not the job of that fire: ' + JSON.stringify(o));
// the run itself, as its chat and its record ask (test/once-cut-chat.http.test.js is the same on a station)
const run = (jobs, more) => { const state = schedulerState({ enabled: true, jobs, again: j => cron.claimEndsAt(j, limits) }), w = makeScheduleRerun({ scheduleOf: run => (run === 'r1' ? 'c1' : undefined), worked: () => false, redone: () => false, schedule: id => store.getJob(jobs, id), liveRun: () => null, scheduler: () => state });
  const meta = { runId: 'r1', cronJobId: 'c1', streamId: 'cron-r1', startedAt: due + 5 }, rec = Object.assign({ reason: 'interrupted', error: 'interrupted: StarNet stopped mid-action; an action may already have happened and needs review before continuing' }, meta, more);
  return [(w.ofRun(Object.assign({}, meta, more)) || {}).state, w.row(rec).error.split('; ')[1]]; };
const REVIEW = 'an action may already have happened and needs review before continuing';
A.eq(run(claimed), ['owed', undefined].slice(0, 1).concat('an action may already have happened'), 'owed: the record keeps what it knows');
A.eq(run(store.pauseJob(claimed, 'c1', { now: due + MIN })), [undefined, REVIEW], 'switched off: as it was');
A.eq(run(claimed, { runId: 'r5', cronJobId: '', surface: 'autonomous' }), ['owed', 'an action may already have happened'], 'a later step of its workflow');
A.eq(run(claimed, { runId: 'r5', cronJobId: '', surface: 'interactive' }), [undefined, REVIEW], 'a message somebody typed into its chat');
A.eq(run(claimed, { streamId: 'work-1' }), [undefined, REVIEW], 'a run that is not its fire');
A.eq(run(every), [undefined, REVIEW], 'a repeating schedule never makes it up');
// WHAT IS KEPT WHEN IT HAS DONE IT AGAIN (noteRan), on the station's own store of run records
const runs = require('../sidecar/runstore.js').makeRunStore({ io: { load: () => [], append() {} }, clock: { now: () => due + 9 * MIN } });
const w = makeScheduleRerun({ scheduleOf: id => (runs.latest(id) || {}).cronJobId, worked: id => id === 'r2', redone: id => !!(runs.latest(id) || {}).redoneBy, schedule: id => store.getJob(ran, id), liveRun: () => 'r2', scheduler: () => null });
const put = o => runs.record(Object.assign({ agentId: 'nova', reason: 'interrupted', startedAt: due + 5, spendUnknown: true }, o));
put({ runId: 'r1', cronJobId: 'c1', streamId: 'cron-r1' }); put({ runId: 'r5', streamId: 'cron-r1', surface: 'autonomous' }); put({ runId: 'r6', streamId: 'cron-r1', surface: 'interactive' }); put({ runId: 'q1', cronJobId: 'c2', streamId: 'cron-q1' });
put({ runId: 'r2', cronJobId: 'c1', streamId: 'cron-r2', reason: 'done', startedAt: due + 8 * MIN });
w.noteRan(ran[0], () => runs.all(), r => runs.record(r));
A.eq(runs.all().map(r => [r.runId, r.redoneBy]), [['r1', 'r2'], ['r5', 'r2'], ['r6', undefined], ['q1', undefined], ['r2', undefined]], 'the run and the later step that were cut off; no message, no other schedule, not the run that did it');
put({ runId: 'r1', cronJobId: 'c1', streamId: 'cron-r1', recoveryStatus: 'resumable' }); A.eq([runs.latest('r1').redoneBy, runs.latest('r1').spendUnknown], ['r2', true], 'a later note on that record keeps it');
A.report('schedule-rerun.test');
