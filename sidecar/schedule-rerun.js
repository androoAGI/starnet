/* A SCHEDULED JOB THE STATION STOPPED UNDER, READ BESIDE ITS SCHEDULE (0.17 hold). The record says "send it again" (routing/linejobs.js boot).
   A one-time schedule still owes that run and starts it again from step 1 by itself (cron.js planTick), so sending it too would do the work
   twice. Whether it is still owed changes after the restart (it runs, it is deleted, paused, given a new time), so it is answered when the
   record is read and never stored:
     rerun { state: 'owed' | 'running' | 'ran', at }   `at` = when it starts again (ISO), or null when no time can be named
   and the record's reason says it in place of the instruction. A repeating schedule goes on to its NEXT time and never makes up the run that
   was cut off (cron-store markInterrupted), so its job is left as it is. Pure: the host hands in every lookup.
   THE RUN ITSELF is asked the same (ofRun, for its record or its journal's begin): opening its chat used to continue it on the spot, and the
   schedule then did the same work a second time. Its record says who does it again (row). */
'use strict';
const SchedulerState = require('./scheduler-state.js');
const { SEND_AGAIN } = require('./routing/linejobs.js');

// Its last run was refused before it did anything: by the spending check, or before a run was made at all. `worked`: the run itself says otherwise.
const refused = (job, worked) => job.lastStatus === 'error' && !worked(job.lastRunId) &&
  (job.lastFailureCode === 'spend_history_unavailable' || job.lastOutcome === 'out_of_budget' || job.lastReason === 'context-error' || job.lastReason === 'blocked');

function makeScheduleRerun(d) {
  function rerunOf(job) {
    const run = job && job.status === 'interrupted' && job.entry === 'schedule' && /^cron-(.+)$/.exec(String(job.streamId || ''));
    const id = run && (job.cronJobId || d.scheduleOf(run[1])), sched = id ? d.schedule(id) : null;   // the schedule whose fire this job was
    if (!sched || !sched.schedule || sched.schedule.kind !== 'once') return null;
    const live = d.liveRun(id);
    if (live && live !== run[1]) return { state: 'running', at: null, say: 'Its schedule is running it again now' };
    if (sched.lastRunAt) return sched.lastRunId !== run[1] && Date.parse(sched.lastRunAt) > job.startedAt && !refused(sched, d.worked) ? { state: 'ran', at: null, say: 'Its schedule has run it again since' } : null;
    // on, never settled, and either between two tries or with a claim that will run out: it owes the run
    const scheduler = d.scheduler(), owes = sched.enabled !== false && (sched.fireClaim == null || SchedulerState.runsAgain(scheduler, sched));
    return owes ? { state: 'owed', at: SchedulerState.nextFireOf(scheduler, sched), say: 'Its schedule runs it again from the start ' + SchedulerState.whenOwed(scheduler, sched) } : null;
  }
  // a later step of a workflow names only the stream of its fire; a message somebody typed into that chat is interactive, and stays theirs
  const ofRun = r => (r && (r.cronJobId || r.surface === 'autonomous') ? rerunOf({ status: 'interrupted', entry: 'schedule', cronJobId: String(r.cronJobId || ''), streamId: r.streamId, startedAt: Number(r.startedAt) || 0 }) : null);
  const CONTINUES = /(; it can continue from its last durable step| and needs review before continuing)$/;   // index.js INTERRUPTED_HISTORY_LINES
  function row(r) {
    const again = r && r.reason === 'interrupted' && CONTINUES.test(String(r.error || '')) ? ofRun(r) : null;
    return again ? Object.assign({}, r, { error: r.error.replace(CONTINUES, again.state === 'ran' ? '; its schedule has run it again since' : '; its schedule runs it again from the start') }) : r;
  }
  return Object.assign(function (job) {
    const r = rerunOf(job);
    if (!r) return job;
    const said = why => { const t = String(why || ''); return (t.endsWith(SEND_AGAIN) ? t.slice(0, -SEND_AGAIN.length) : t.replace(/[.\s]+$/, '')) + '. ' + r.say; };
    return Object.assign({}, job, { rerun: { state: r.state, at: r.at }, error: said(job.error) },
      job.stop ? { stop: Object.assign({}, job.stop, { why: said(job.stop.why) }) } : null);
  }, { ofRun, row });
}
module.exports = { makeScheduleRerun };
