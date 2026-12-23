/* A SCHEDULED JOB THE STATION STOPPED UNDER, READ BESIDE ITS SCHEDULE (0.17 hold). The record says "send it again" (routing/linejobs.js boot).
   A one-time schedule still owes that run and starts it again from step 1 by itself (cron.js planTick), so sending it too would do the work
   twice. Whether it is still owed changes after the restart (it runs, it is deleted, paused, given a new time), so it is answered when the
   record is read and never stored:
     rerun { state: 'owed' | 'running' | 'ran', at }   `at` = when it starts again (ISO), or null when no time can be named
   and the record's reason says it in place of the instruction. A repeating schedule goes on to its NEXT time and never makes up the run that
   was cut off (cron-store markInterrupted), so its job is left as it is. Pure: the host hands in every lookup.
   Once the schedule HAS done it again, the cut-off run's own record keeps that (redoneBy, noteRan): the schedule can be deleted, made
   yearly or given a new date after that, and none of it makes the work undone. That is judged by the run that just ended (`fire`, from
   cron-driver.js finishFire), not by the schedule's fields: those belong to the new date when one was given while it ran.
   A second run that was STOPPED before it did anything leaves the work undone, and somebody stopped it: its chat asks first (stoppedAgain).
   THE RUN ITSELF is asked the same (ofRun, for its record or its journal's begin): opening its chat used to continue it on the spot, and the
   schedule then did the same work a second time. Its record says who does it again (row). */
'use strict';
const SchedulerState = require('./scheduler-state.js'), cron = require('./cron.js');
const { SEND_AGAIN } = require('./routing/linejobs.js');

// A run that did nothing: turned away (a limit, no sign-in, no connection, or no run was made at all), or stopped before its first answer. The
// work is still undone. `changed`: it had begun a step that a second run would do again; its own record can come after its end (a time limit).
// `closed`: an outside agent that was cut off in its turn, which may have done it.
const undone = (fire, worked) => (fire.status === 'error' || fire.status === 'stopped') && !fire.closed && !fire.changed && !worked(fire.runId);
const lastFire = job => ({ runId: job.lastRunId, status: job.lastStatus, closed: job.lastReason === 'interrupted', changed: !!job.lastRetryHeld && job.lastRetryHeld.runId === job.lastRunId });
// Pressed by hand before its own date, and never started by the schedule: that was an extra run, and the schedule's own is still to come.
// (Only a press: the schedule's own run, cut off and then given another date, is what that date makes up.)
const extra = (sched, at) => cron.onceAt(sched.schedule) > at && sched.fireClaim == null && !sched.cutOffAt && !sched.retryAnchorAt && !sched.lastRunAt;

const RAN = Object.freeze({ state: 'ran', at: null, say: 'Its schedule has run it again since' });

function makeScheduleRerun(d) {
  function rerunOf(job) {
    const run = job && job.status === 'interrupted' && job.entry === 'schedule' && /^cron-(.+)$/.exec(String(job.streamId || ''));
    const ids = run ? [run[1], job.runId].concat((job.runs || d.runsOf(job.id) || []).map(r => r.runId)).filter(Boolean) : [];   // the run, or the steps of the job
    if (ids.some(id => d.redone(id))) return RAN;
    const id = run && (job.cronJobId || d.scheduleOf(run[1])), sched = id ? d.schedule(id) : null;   // the schedule whose fire this job was
    if (!sched || !sched.schedule || sched.schedule.kind !== 'once' || ((job.pressed || ids.some(id => d.pressed(id))) && extra(sched, job.startedAt))) return null;
    const live = d.liveRun(id);
    if (live && live !== run[1] && live !== sched.lastRunId) return { state: 'running', at: null, say: 'Its schedule is running it again now' };
    if (sched.lastRunAt) return sched.lastRunId !== run[1] && Date.parse(sched.lastRunAt) > job.startedAt && !undone(lastFire(sched), d.worked) ? RAN : null;
    // on, never settled, and either between two tries or with a claim that will run out: it owes the run
    const scheduler = d.scheduler(), owes = sched.enabled !== false && (sched.fireClaim == null || SchedulerState.runsAgain(scheduler, sched));
    return owes ? { state: 'owed', at: SchedulerState.nextFireOf(scheduler, sched), say: 'Its schedule runs it again from the start ' + SchedulerState.whenOwed(scheduler, sched) } : null;
  }
  // a later step of a workflow names only the stream of its fire; a message somebody typed into that chat is interactive, and stays theirs
  const ofRun = r => (r && (r.cronJobId || r.surface === 'autonomous') ? rerunOf({ status: 'interrupted', entry: 'schedule', runId: r.runId, cronJobId: String(r.cronJobId || ''), streamId: r.streamId, startedAt: Number(r.startedAt) || 0, pressed: r.trigger === 'manual' || r.pressed === true }) : null);
  const CONTINUES = /(; it can continue from its last durable step| and needs review before continuing)$/;   // index.js INTERRUPTED_HISTORY_LINES
  const scheduleIdOf = r => String(r.cronJobId || (/^cron-(.+)$/.test(String(r.streamId || '')) && d.scheduleOf(r.streamId.slice(5))) || '');
  function row(r) {
    const again = r && r.reason === 'interrupted' && CONTINUES.test(String(r.error || '')) ? ofRun(r) : null;
    return again ? Object.assign({}, r, { error: r.error.replace(CONTINUES, again.state === 'ran' ? '; its schedule has run it again since' : '; its schedule runs it again from the start') }) : r;
  }
  /* A one-time schedule's run is settled (fire: jobId, runId, status, once, changed, startedAt): the runs of it that were cut off before
     keep, on their own records, that it did their work, or that it was stopped before it did. One that failed and is tried again says nothing yet. */
  function noteRan(sched, fire, rows, write) {
    if (!fire.once || (fire.status === 'error' && sched && sched.retryCount > 0)) return;
    const left = undone(fire, d.worked);
    if (left && fire.status !== 'stopped') return;
    for (const r of rows()) if (r.reason === 'interrupted' && !r.redoneBy && r.runId !== fire.runId && r.startedAt < fire.startedAt && scheduleIdOf(r) === fire.jobId && (r.cronJobId || r.surface === 'autonomous'))
      write(Object.assign({}, r, left ? { stoppedAgain: true } : { redoneBy: fire.runId }, { ts: undefined }));
  }
  return Object.assign(function (job) {
    const r = rerunOf(job);
    if (!r) return job;
    const said = why => { const t = String(why || ''); return (t.endsWith(SEND_AGAIN) ? t.slice(0, -SEND_AGAIN.length) : t.replace(/[.\s]+$/, '')) + '. ' + r.say; };
    return Object.assign({}, job, { rerun: { state: r.state, at: r.at }, error: said(job.error) },
      job.stop ? { stop: Object.assign({}, job.stop, { why: said(job.stop.why) }) } : null);
  }, { ofRun, row, noteRan });
}
module.exports = { makeScheduleRerun };
