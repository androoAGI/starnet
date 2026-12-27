/* sidecar/routine-identity.js — WHO a routine run is and WHETHER it runs as a command, for BOTH ways a routine fires: the
   scheduled tick (cron-driver.js fireJob + index.js's cron runOnce wrapper) and Run Now (index.js handleCronRun). (quick win 31)

   Run Now is "test it now": it must be the scheduled fire, pressed by hand. It had drifted on three facts:
     · recipeId — a routine minted from a recipe carries it on every scheduled run row (provenance); Run Now's rows had none;
     · idempotencyScope — a retried/resumed run must not re-send a connector write it already made; the scheduled fire scopes
       that to job + fire time, Run Now passed no scope, so its writes were deduped only per run;
     · the COMMAND rule — a routine whose prompt starts with '/' runs the slash COMMAND, not a model turn, unless it carries a
       pre-check SCRIPT (the scheduled wrapper's `!opts.cronScript`); Run Now redirected every '/' prompt, script or not.
   One definition each, so the two paths cannot drift again.

     routineRunIdentity(job, firedAt) -> { cronJobId, cronJobName, recipeId?, idempotencyScope }
     runsAsCommand(promptText, script) -> bool
     startsAsCommand(job)              -> bool   the same, read off a schedule before it fires: one that takes another schedule's result
                                                 gets it put in front of its prompt, so its '/' is not the first character any more
     isRoutineTrigger(trigger) -> bool — a run the routine fired: 'schedule' (the clock) or 'manual' (Run Now, pressed by hand).
       Run Now labels its runs 'manual' (agent.run.start, the run row) but runs the scheduled fire's real unattended path, so
       every routine-only rule (routine.notepad, the widget publish grant, the images refusal hint, the routine history row)
       asks this, never trigger === 'schedule'. The same 'manual' (the contract's additive agent.run.start value) also
       fulfils the line-job-runner lane's step — a job started by hand on an unattended path says 'manual' too — so that
       lane needs no second enum widening. */
'use strict';

function routineRunIdentity(job, firedAt, occurrenceScope) {
  const j = job || {};
  // A RETRY IS THE SAME OCCURRENCE (GHSA-2hpj #9). The backoff re-arms nextRunAt, so a retry fires at a new time; keyed
  // on that time, every retry minted a new scope and re-sent the connector writes the first attempt already made. The
  // driver hands back the scope the occurrence's first fire used (cron-store keeps it while retries remain), and it is
  // honoured only when it is this job's own.
  // Run Now omits the third argument. During one-shot backoff its press is the next attempt of the
  // same occurrence (cron-store markRun), so use its scope for the writes as well as settlement.
  if (occurrenceScope === undefined && j.schedule && j.schedule.kind === 'once' && !j.lastRunAt && Number(j.retryCount) > 0) {
    occurrenceScope = j.occurrenceScope;
  }
  const own = 'cron:' + String(j.id) + ':';
  const kept = typeof occurrenceScope === 'string' && occurrenceScope.indexOf(own) === 0 && occurrenceScope.length <= 200 ? occurrenceScope : '';
  const out = {
    cronJobId: j.id,
    cronJobName: j.name || '',
    // IDEMPOTENCY SCOPE: the same fire retried/resumed must not re-send a connector write, but the NEXT fire of the same
    // routine legitimately may — so the scope is job + the fire's time (an extra Run Now press is its own fire)
    idempotencyScope: kept || (own + String(firedAt == null ? '' : firedAt))
  };
  // provenance spine (R3 meta bag -> durable run row): undefined for a plain routine
  const recipeId = j.meta && j.meta.recipeId;
  out.recipeId = recipeId ? recipeId : undefined;
  return out;
}

function runsAsCommand(promptText, script) {
  return String(promptText == null ? '' : promptText).charAt(0) === '/' && !script;
}

function startsAsCommand(job) {
  return runsAsCommand(job.prompt, job.script) && !(job.contextFrom && job.contextFrom.length);
}

function isRoutineTrigger(trigger) {
  return trigger === 'schedule' || trigger === 'manual';
}

module.exports = { routineRunIdentity, runsAsCommand, startsAsCommand, isRoutineTrigger };
