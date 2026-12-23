/* One projection of the scheduler's authority. Stored nextRunAt is schedule data; nextFireAt is what may
   actually fire while the current scheduler state stands. Pure: the host supplies all state and jobs. */
'use strict';

function holdOf(state) {
  if (state && state.halted === true) return 'halted';
  if (!state || state.enabled !== true) return 'off';
  if (state.degraded) return 'degraded';
  return null;
}

function nextFireOf(state, job) {
  if (holdOf(state) || !job || job.enabled === false) return null;
  const at = job.nextRunAt;
  return typeof at === 'string' && Number.isFinite(Date.parse(at)) ? at : null;
}

/* A ONE-TIME schedule that is over: 'completed' | 'stopped' | 'failed', the SCHEDULES panel's own three words, else ''. It never fires
   again (cron-store resumeJob leaves it alone), so no surface may call it paused or offer to resume it (0.17 review F7). */
function doneOf(job) {
  if (!job || job.enabled !== false || !job.schedule || job.schedule.kind !== 'once') return '';
  return job.state === 'completed' ? 'completed' : job.state === 'stopped' ? 'stopped' : job.state === 'error' && job.lastRunAt ? 'failed' : '';
}
/* The word for any schedule that is over. One with a set number of repeats ends the same way, and was called "paused", as if someone had
   stopped it (0.17 list). Unlike a one-time one it can be switched on again (each time for one more run), so doneOf stays '' for it. */
const REPEATS_DONE = 'finished its repeats';
function overSay(job) {
  const once = doneOf(job), r = (job && job.repeat) || {};
  if (once || !job || job.enabled !== false) return once;
  return job.disabledReason !== 'consecutive-failures' && ['completed', 'stopped', 'error'].includes(job.state) && r.times != null && Number(r.completed) >= Number(r.times) ? REPEATS_DONE : '';
}
const DONE_SAY = 'this schedule was for one time and that is over, so it cannot be switched on again. RESCHEDULE it at the desk (WORK › AUTOMATIONS › SCHEDULES) to give it a new time';

function schedulerState(input) {
  const source = input || {};
  const state = { enabled: source.enabled === true, halted: source.halted === true,
    degraded: !!source.degraded, held: null, nextFireAt: null };
  state.held = holdOf(state);
  for (const job of Array.isArray(source.jobs) ? source.jobs : []) {
    const at = nextFireOf(state, job);
    if (at && (!state.nextFireAt || Date.parse(at) < Date.parse(state.nextFireAt))) state.nextFireAt = at;
  }
  return state;
}

module.exports = { schedulerState, nextFireOf, holdOf, doneOf, overSay, DONE_SAY };
