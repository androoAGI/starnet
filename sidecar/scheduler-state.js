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
  const again = againAt(state, job), at = again == null ? job.nextRunAt : new Date(again).toISOString();
  return typeof at === 'string' && Number.isFinite(Date.parse(at)) && !waitOf(state, job) ? at : null;
}

/* A ONE-TIME SCHEDULE WHOSE RUN NEVER FINISHED (the station stopped under it): it still owes that run and starts it again from step 1, once
   its claim has run out (cron.js claimEndsAt, handed in as the host's `again`: ms, or null for any other schedule and while a run of it is
   going). Until then every page showed "scheduled" with a time already gone. runsAgain = when, in words ('' = it owes no such run);
   whenOwed = the same words for a run it is known to owe. */
function againAt(state, job) {
  const ms = state && typeof state.again === 'function' && job ? state.again(job) : null;
  return Number.isFinite(ms) ? ms : null;
}
const AGAIN = Object.freeze({ halted: 'once the E-STOP is lifted', off: 'once scheduling is on again', degraded: 'once the scheduler storage is recovered',
  steps: 'after the review it waits for in WORK', gone: 'once its workflow is back', agent: 'once the schedule names the right agent',
  desk: 'once every agent of its workflow has a desk or computer', lineDesk: 'once every agent of its line has a desk', crew: 'once every step has an agent', circle: 'once no belts go round in a circle',
  charge: 'once the charge of an earlier call is settled', record: 'once its spending can be checked', limit: 'once its spending limit has room', limits: 'once your spending limits are set again' });
function whenOwed(state, job) { const w = waitOf(state, job); return AGAIN[holdOf(state)] || (w && AGAIN[w.kind]) || 'by itself'; }
function runsAgain(state, job) { return againAt(state, job) == null ? '' : whenOwed(state, job); }

/* A SCHEDULE THAT WAITS FOR A PERSON (a workflow's: workflow-edit.js waitsFor; any one-time one the spending check would refuse:
   spend-wait.js; handed in as the host's `waits`): it is on and has a time, and no run starts. It has no next fire, and every page and tool
   that lists it says why, in these words. say = one line; why = with the way out. */
const UNCHECKED = { damaged: 'a line of the spend record is damaged', write: 'the spend record could not be saved', read: 'the spend record could not be read', check: 'its spending check failed' };
const WAITS = Object.freeze({
  steps: () => ({ say: 'waits for a review in WORK', why: 'the steps of its workflow changed after it was set, so it does not run until a person reviews them: open the workflow in WORK and press Review steps', at: 'WORK' }),
  gone: () => ({ say: 'its workflow is gone', why: 'its workflow is not on the station any more, so it cannot run: press Redo in Build Mode to bring it back, or delete the schedule', at: 'SCHEDULES' }),
  agent: w => ({ say: 'step 1 is ' + w.who + ' now, not ' + w.was, why: 'step 1 of its workflow is ' + w.who + ' now and this schedule still names ' + w.was + ', so it does not run: open MANAGE › EDIT TASK in SCHEDULES and press SAVE CHANGES', at: 'SCHEDULES' }),
  desk: w => ({ say: w.who + (w.many ? ' need' : ' needs') + ' a desk or computer', why: w.who + (w.many ? ' have' : ' has') + ' no desk or computer on the station, so this schedule does not run: open the workflow in WORK, where a button adds one', at: 'WORK' }),
  lineDesk: w => ({ say: w.who + ' needs a desk in its room', why: 'the ' + w.step + ' (' + w.who + ') has no desk in its room, so this schedule does not run: add the desk in Build Mode', at: 'SCHEDULES' }),
  crew: w => ({ say: 'step ' + w.step + ' needs another agent', why: 'the agent of step ' + w.step + ' is not on the station any more, so this schedule does not run: open the workflow in WORK and choose another agent for that step', at: 'WORK' }),
  circle: () => ({ say: 'the belts go round in a circle', why: 'the belts on the station send work round in a circle, so no workflow can run: open Build Mode and cut the circle it marks', at: 'SCHEDULES' }),
  charge: w => ({ say: 'waits for a charge to be settled', why: (UNCHECKED[w.cause] || 'an earlier call has no settled charge') + ', so this schedule does not run: ' + w.exit, at: 'USAGE' }),
  record: w => ({ say: 'waits for its spending check', why: (UNCHECKED[w.cause] || UNCHECKED.check) + ', so this schedule does not run: ' + w.exit, at: 'USAGE' }),
  limits: w => ({ say: 'waits for your spending limits', why: 'your saved spending limits could not be read, so this schedule does not run: ' + w.exit, at: 'USAGE' }),
  limit: w => { const it = 'the ' + w.limit + ' limit ' + (w.who ? 'of ' + w.who + ' ' : '') + 'is reached'; return { say: it, why: it + ', so this schedule does not run until there is room: ' + w.exit, at: 'USAGE' }; }
});
const whyOf = w => { const why = w && WAITS[w.kind] ? WAITS[w.kind](w).why : ''; return why && why.charAt(0).toUpperCase() + why.slice(1) + '.'; };   // a wait as a sentence of its own, for a RUN NOW that is refused
function waitOf(state, job) {
  const w = state && typeof state.waits === 'function' && job ? state.waits(job) : null, words = w && WAITS[w.kind];
  return words ? Object.assign({ kind: w.kind }, words(w)) : null;
}
// …as it rides a schedule's row (GET /api/cron), with the run it still owes: nothing on a schedule that waits for nobody and owes none.
// waitsAt: the window its way out is in
function waitRow(state, job) {
  const w = waitOf(state, job), flag = w && { gone: 'workflowGone', steps: 'stepsChanged', limits: 'limitsUnread' }[w.kind], again = runsAgain(state, job);
  return Object.assign(again ? { runsAgain: again } : {}, w ? Object.assign({ waits: w.say, waitsWhy: w.why, waitsAt: w.at, nextFireAt: null }, flag ? { [flag]: true } : {}) : null);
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
  // not enumerable: a question to ask, never a part of the state that is sent or compared
  for (const ask of ['waits', 'again']) if (typeof source[ask] === 'function') Object.defineProperty(state, ask, { value: source[ask] });
  for (const job of Array.isArray(source.jobs) ? source.jobs : []) {
    const at = nextFireOf(state, job);
    if (at && (!state.nextFireAt || Date.parse(at) < Date.parse(state.nextFireAt))) state.nextFireAt = at;
  }
  return state;
}

module.exports = { schedulerState, nextFireOf, runsAgain, whenOwed, waitOf, waitRow, whyOf, holdOf, doneOf, overSay, DONE_SAY };
