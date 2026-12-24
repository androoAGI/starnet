/* A ONE-TIME SCHEDULE THE SPENDING CHECK WOULD REFUSE (0.17 hold). Nobody watches a scheduled run, so while an earlier call has no settled
   charge, or once a spending limit is reached, its first model call is refused (budget.js check). A repeating schedule has a next time; a
   one-time one was used up without any work: its time passed, or it started again after a crash, and the run ended in the refusal.

   It waits instead, still due (cron-driver tick 2a), and the first tick after the charge is settled or the limit has room starts it. Every page
   says so (waits: scheduler-state.js has the words). This only asks what the run itself asks before its first call, for each agent that would
   work on it, so a workflow does not start a step that the next one cannot follow. Nothing is reserved, settled or let through here: the run's
   own check still stands behind it. */
'use strict';
const { runsAsCommand } = require('./routine-identity.js');
const { LIMIT_NAMES } = require('./budget.js');
const BINDING = 'spend';
// what the record keeps of it (cron-driver noteHold): true after the wait is over too
const SAID = { charge: () => 'An earlier call had no settled charge, so it did not run.', record: () => 'StarNet could not check its spending, so it did not run.',
  limit: w => 'The ' + w.limit + ' limit was reached, so it did not run.' };

/* makeSpendWait({ admit, payer, account(provider), routes(job), leased(id), now, onError }): admit = the governor's; payer = cli-payer.js and account =
   the sign-in a run would start on now, for a route that bills per call or by plan depending on it (undefined: any other route); routes =
   [{ provider, agentId, who }], who works on the schedule. Another sign-in that bills per call holds nothing: the run asks for its own alone. */
function makeSpendWait(d) {
  const last = new Map();   // schedule id -> its last answer, kept while a sign-in is asked again
  // a script or a command calls no model and is never refused
  const callsModel = job => job.runsLine === true || !(job.noAgent === true || runsAsCommand(job.prompt, job.script) && !(job.contextFrom && job.contextFrom.length));
  function refusedOn(route) {
    const on = d.account(route.provider), no = d.admit('run', { providerId: route.provider, account: on, agentId: route.agentId, attended: false });
    if (!no) return null;
    if (on !== undefined && !d.payer.known(on)) return { kind: 'asking', done: d.payer.refresh(on) };   // it may be on a plan, which no dollar limit holds
    if (!no.unknown && !(no.unknownUsd > 0)) return { kind: 'limit', limit: LIMIT_NAMES[no.scope] || 'spending', who: no.scope === 'agent' ? route.who : '',
      exit: no.scope === 'agent' ? String(no.exit).replace(/^RESUME it or /, '') : no.exit };   // RESUME is for the station's own limits
    return { kind: no.cause === 'unsettled' || no.cause === 'damaged' || !no.unknown ? 'charge' : 'record', cause: no.cause || 'unsettled', exit: no.exit };
  }
  // what would refuse this schedule's run now, or null. `asking`: not known yet, so neither started nor said.
  function ask(job) {
    if (!job || !job.schedule || job.schedule.kind !== 'once' || job.lastRunAt || !callsModel(job)) return null;
    let found = null;
    try { for (const route of d.routes(job)) { const w = refusedOn(route); if (w && (!found || found.kind === 'asking')) found = w; } }
    catch (e) { d.onError(e); return null; }   // its own check answers
    if (found && found.kind === 'asking') return last.get(job.id) || found;
    if (found) last.set(job.id, found); else last.delete(job.id);
    return found;
  }
  // …as every page says it: only once it is due, or was cut off and starts again. One whose time is still to come may well run then.
  function waits(job) {
    if (!job || job.enabled === false || d.leased(job.id) || !(job.fireClaim != null || Date.parse(job.nextRunAt) <= d.now())) return null;
    const w = ask(job);
    return w && w.kind !== 'asking' ? w : null;
  }
  // …and as the tick keeps it (cron-driver onceHold)
  function hold(job) {
    const w = ask(job);
    return w ? w.kind === 'asking' ? { quiet: true } : { binding: BINDING, say: SAID[w.kind](w) } : null;
  }
  // …and for a RUN NOW, which can wait for that answer
  async function press(job) {
    const w = ask(job);
    if (!w || !w.done) return w;
    await w.done;
    return ask(job);
  }
  return { waits, hold, press };
}
module.exports = { makeSpendWait };
