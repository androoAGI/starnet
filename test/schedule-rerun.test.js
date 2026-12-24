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
  const r = makeScheduleRerun({ scheduleOf: run => (run === 'r1' ? 'c1' : undefined), worked: () => o.worked === true, pressed: () => o.pressed === true, runsOf: () => (o.job || cut).runs, redone: id => id === o.redone, schedule: id => store.getJob(jobs, id), liveRun: () => live, scheduler: () => state })(o.job || cut);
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
for (const [how, r] of Object.entries({ 'an unsettled charge': { reason: 'error', failureCode: 'spend_history_unavailable' }, 'a limit': { reason: 'budget', outcome: 'out_of_budget' }, 'no run was made': { reason: 'context-error' }, 'its words were refused': { reason: 'blocked' }, 'no sign-in': { reason: 'error', failureCode: 'auth' }, 'stopped before its first answer': { status: 'stopped', reason: 'cancelled' } })) {
  const no = store.markRun(claimed, 'c1', Object.assign({ runId: 'r2', status: r.status || 'error', error: 'no' }, r), { now: due + 9 * MIN });
  A.eq(read(no), SAID, how + ': the old words, and SEND IT AGAIN, are right');
  A.eq(read(no, { worked: true })[1], { state: 'ran', at: null }, how + ', but only after a step had worked: it ran');
}

A.eq(read(store.markInterrupted(store.noteOutsideStart(claimed, 'c1', 'r2'), 'c1', { runId: 'r2', startedAt: due + 9 * MIN, closed: true }))[1], { state: 'ran', at: null }, 'an outside agent that was cut off in its turn may have done it: nothing says that the work is undone');
// it did it again: what becomes of the schedule after that takes nothing back
for (const [how, jobs] of Object.entries({ deleted: [], 'made yearly': store.updateJob(ran, 'c1', { schedule: cron.parseSchedule('0 0 2 1 *', now) }, { now: due + 10 * MIN }), 'given a new date': store.updateJob(ran, 'c1', { schedule: cron.parseSchedule('2027-12-24T09:00:00Z', now), enabled: true }, { now: due + 10 * MIN }) }))
  for (const id of ['r1', 'r5']) A.eq(read(jobs, { redone: id, job: Object.assign({}, cut, { runs: [{ runId: 'r5' }] }) }), [OUT + '. Its schedule has run it again since', { state: 'ran', at: null }], how + ' afterwards, by the record of its ' + (id === 'r1' ? 'first' : 'cut-off') + ' step');
// RUN NOW before its date is an extra run: the schedule's own is still to come, and it does not make this one up
A.eq([read(make('2027-12-24T09:00:00Z'), { pressed: true }), read(store.markRun(make('2027-12-24T09:00:00Z'), 'c1', { runId: 'r2', status: 'ok', manual: true, manualAt: due + MIN }, { now: due + 2 * MIN }), { pressed: true })], [SAID, SAID], 'pressed for next year, and once more after that');
// (cut off in its second step: the first step's run is done, and only the run that was cut off says that it was a press)
const step2 = Object.assign({}, cut, { runs: [{ runId: 'r1' }, { runId: 'r5' }] });
A.eq(makeScheduleRerun({ scheduleOf: () => 'c1', worked: () => false, pressed: id => id === 'r5', runsOf: () => undefined, redone: () => false, schedule: () => make('2027-12-24T09:00:00Z')[0], liveRun: () => null, scheduler: () => schedulerState({ enabled: true, jobs: make('2027-12-24T09:00:00Z') }) })(step2).error, SAID[0], 'pressed, and cut off in its second step');
// its own run, turned away the second time and then given another date: that date makes it up, so the chat does not do it as well
const NEXT = { schedule: cron.parseSchedule('2027-12-24T09:00:00Z', now) }, turned = store.markRun(claimed, 'c1', { runId: 'r2', status: 'error', reason: 'error', error: 'no' }, { now: due + 9 * MIN });
const dated = store.updateJob(turned, 'c1', NEXT, { now: due + 10 * MIN });
A.eq([read(dated), read(store.resumeJob(dated, 'c1', { now: due + 10 * MIN }))[1]], [SAID, { state: 'owed', at: '2027-12-24T09:00:00.000Z' }], 'turned away, then given a new date: owed on that date once it is switched on');
// its second run was cut by the time limit in the middle of a command; the run's own record comes after that
const limit = store.markRun(claimed, 'c1', { runId: 'r2', status: 'error', reason: 'error', error: 'timed out', transient: true, changed: ['shell_exec'] }, { now: due + 9 * MIN });
A.eq([limit[0].lastRetryHeld && limit[0].lastRetryHeld.runId, read(limit)[1]], ['r2', { state: 'ran', at: null }], 'the time limit ended it in the middle of a command: it may have been done, so nobody is told to send it again');
// the list of jobs carries no step runs of its own (linejobs.js summary): it reads them, and says what the job's page says
const listed = Object.assign({}, cut); delete listed.runs;
A.eq(makeScheduleRerun({ scheduleOf: () => undefined, worked: () => false, pressed: () => false, runsOf: id => (id === cut.id ? [{ runId: 'r5' }] : []), redone: id => id === 'r5', schedule: () => null, liveRun: () => null, scheduler: () => null })(listed).rerun, { state: 'ran', at: null }, 'a row of the list, whose later step was done again');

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
const run = (jobs, more) => { const state = schedulerState({ enabled: true, jobs, again: j => cron.claimEndsAt(j, limits) }), w = makeScheduleRerun({ scheduleOf: run => (run === 'r1' ? 'c1' : undefined), worked: () => false, pressed: () => false, runsOf: () => undefined, redone: () => false, schedule: id => store.getJob(jobs, id), liveRun: () => null, scheduler: () => state });
  const meta = { runId: 'r1', cronJobId: 'c1', streamId: 'cron-r1', startedAt: due + 5 }, rec = Object.assign({ reason: 'interrupted', error: 'interrupted: StarNet stopped mid-action; an action may already have happened and needs review before continuing' }, meta, more);
  return [(w.ofRun(Object.assign({}, meta, more)) || {}).state, w.row(rec).error.split('; ')[1]]; };
const REVIEW = 'an action may already have happened and needs review before continuing';
A.eq(run(claimed), ['owed', undefined].slice(0, 1).concat('an action may already have happened'), 'owed: the record keeps what it knows');
A.eq(run(store.pauseJob(claimed, 'c1', { now: due + MIN })), [undefined, REVIEW], 'switched off: as it was');
A.eq(run(claimed, { runId: 'r5', cronJobId: '', surface: 'autonomous' }), ['owed', 'an action may already have happened'], 'a later step of its workflow');
A.eq(run(claimed, { runId: 'r5', cronJobId: '', surface: 'interactive' }), [undefined, REVIEW], 'a message somebody typed into its chat');
A.eq(run(claimed, { streamId: 'work-1' }), [undefined, REVIEW], 'a run that is not its fire');
for (const said of [{ trigger: 'manual' }, { pressed: true }]) A.eq(run(make('2027-12-24T09:00:00Z'), Object.assign({ runId: 'r5', cronJobId: '', surface: 'autonomous' }, said)), [undefined, REVIEW], 'the second step of a press for another day, by its ' + (said.pressed ? 'record' : 'journal') + ': chat and record both offer to go on');
A.eq(run(every), [undefined, REVIEW], 'a repeating schedule never makes it up');
// WHAT IS KEPT WHEN IT HAS DONE IT AGAIN (noteRan), on the station's own store of run records
const runs = require('../sidecar/runstore.js').makeRunStore({ io: { load: () => [], append() {} }, clock: { now: () => due + 9 * MIN } });
const w = makeScheduleRerun({ scheduleOf: id => (runs.latest(id) || {}).cronJobId, worked: id => id === 'r2', pressed: () => false, runsOf: () => undefined, redone: id => !!(runs.latest(id) || {}).redoneBy, schedule: id => store.getJob(ran, id), liveRun: () => 'r2', scheduler: () => null });
const put = o => runs.record(Object.assign({ agentId: 'nova', reason: 'interrupted', startedAt: due + 5, spendUnknown: true }, o)), kept = () => runs.all().map(r => [r.runId, r.redoneBy || (r.stoppedAgain ? 'stopped' : '')]);
put({ runId: 'r1', cronJobId: 'c1', streamId: 'cron-r1' }); put({ runId: 'r5', streamId: 'cron-r1', surface: 'autonomous' }); put({ runId: 'r6', streamId: 'cron-r1', surface: 'interactive' }); put({ runId: 'q1', cronJobId: 'c2', streamId: 'cron-q1' });
put({ runId: 'r2', cronJobId: 'c1', streamId: 'cron-r2', reason: 'done', startedAt: due + 8 * MIN }); put({ runId: 'r9', cronJobId: 'c1', streamId: 'cron-r9', startedAt: due + 20 * MIN });
// (the run that ended, its schedule after that: the schedule's fields can belong to another date by then)
const FIRE = { jobId: 'c1', runId: 'r2', status: 'ok', once: true, changed: false, startedAt: due + 8 * MIN }, note = (fire, sched) => { w.noteRan(sched === undefined ? ran[0] : sched, Object.assign({}, FIRE, fire), () => runs.all(), r => runs.record(r)); return kept(); };
const NONE = [['r1', ''], ['r5', ''], ['r6', ''], ['q1', ''], ['r2', ''], ['r9', '']], none = { runId: 'r3', status: 'error' };
A.eq(note({ once: false }), NONE, 'a repeating schedule never makes up a run');
A.eq(note(none), NONE, 'turned away before it did anything: nothing is kept');
A.eq(note({ status: 'error' }, Object.assign({}, ran[0], { retryCount: 1 })), NONE, 'it failed after a step and is tried again: not yet');
A.eq(note({ runId: 'r3', status: 'stopped' }), [['r1', 'stopped'], ['r5', 'stopped'], ['r6', ''], ['q1', ''], ['r2', ''], ['r9', '']], 'stopped before it did anything: the work is undone, and its chat asks first');
const DONE = [['r1', 'r2'], ['r5', 'r2'], ['r6', ''], ['q1', ''], ['r2', ''], ['r9', '']];
A.eq(note({}, store.updateJob(claimed, 'c1', NEXT, { now: due + 8 * MIN + 5 })[0]), DONE, 'done, by a run that was at work when its schedule was given a new date: the run and the later step that were cut off; no message, no other schedule, not the run that did it, none after it');
put({ runId: 'r1', cronJobId: 'c1', streamId: 'cron-r1', recoveryStatus: 'resumable' }); A.eq([runs.latest('r1').redoneBy, runs.latest('r1').stoppedAgain, runs.latest('r1').spendUnknown], ['r2', true, true], 'a later note on that record keeps it');
A.eq(w.ofRun({ runId: 'r1', cronJobId: 'c1', streamId: 'cron-r1', startedAt: due + 5 }).state, 'ran', 'and done outweighs stopped');
put({ runId: 'r7', cronJobId: 'c1', streamId: 'cron-r7' }); note(Object.assign({}, none, { changed: true }), null);
A.eq(runs.latest('r7').redoneBy, 'r3', 'ended in the middle of a command, its schedule deleted meanwhile: it may have been done');
A.report('schedule-rerun.test');
