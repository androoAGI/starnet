'use strict';
/* sidecar/worker-continuation.js — A BACKGROUND WORKER CONTINUES FROM ITS CHECKPOINT (subagent-crash-resume, 2026-12-09).

   team.resume used to restart a stale worker from its brief, paying again for every turn the interrupted run had already
   made. With STARNET_WORKER_CHECKPOINT_RESUME=1 the subagent manager's resume runner (orchestration.js resumeRunnerFor)
   asks prepare() first: a worker run whose journal the host proves safe to continue on its own (no uncertain dispatched
   mutation, and not itself an interrupted continuation: the 11-20 one automatic retry per chain) is prepared and consumed
   exactly as the page's automatic continuation is (prepareContinuation -> startContinuation), and the resumed generation
   replays that checkpoint (o.recovery). settle() closes the source journal with the outcome, like a page continuation.
   OFF (the default) index.js hands the runner no workerContinuation and every resume is byte-identical to before.

   ONE OWNER PER WORKER RUN. A worker's run belongs to its lead: the lead's team.resume continues it through the subagent
   manager, which keeps its record, its delivery to the lead and its cost under the lead's caps. The page's automatic
   continuation used to see it as one more interrupted run of that worker's conversation and could continue it as a SECOND,
   top-level copy (no lead, no delivery) while the lead resumed the same worker. With the switch on, isWorkerRun() keeps
   such a run out of the page's automatic continuation and the ask-again question, and the continue route refuses an
   automatic one; the Commander's own reviewed Continue stays as before. Only a run the subagent manager owns counts (the
   current generation of a background dispatch or a team.spawn clone): a foreground team.dispatch has no record and no
   team.resume, so the page keeps its run. OFF, nothing changes.

   Everything ambient (the journal, the run tables, the clock, ids) is injected by index.js. */

function makeWorkerContinuation(d) {
  const on = () => !!d.on();

  // -> { ok: true, plan } | { ok: false, why }; every refusal comes before the journal is touched
  function prepare(sourceRunId, agentId, continuedRunId) {
    let current;
    try { current = d.inspect(String(sourceRunId || '')); }
    catch (_) { return { ok: false, why: 'no checkpoint to continue from' }; }   // a worker refused before its journal began has none
    if (String((current.meta && current.meta.agentId) || '') !== String(agentId || '')) return { ok: false, why: 'the checkpoint belongs to another agent' };
    // only a journal whose run is gone (a crash, a restart): an interrupted or stalled generation still unwinding here keeps
    // writing its journal and retires it when it ends, so continuing it now would race it (review 12-09)
    if (d.isLive(String(current.runId || ''))) return { ok: false, why: 'its last run is still settling' };
    if (d.wasContinuation(current)) return { ok: false, why: 'it was interrupted again while it was being recovered' };
    if (!d.canSafelyResume(current)) return { ok: false, why: 'its checkpoint is not provably safe to continue' };
    let plan;
    try { plan = d.automaticPlan(current); }
    catch (e) { return { ok: false, why: String((e && e.message) || e) }; }
    const continuationId = 'worker-' + d.newId();
    let prepared;
    try {
      prepared = d.prepareContinuation(current.runId, {
        continuationId, operator: 'subagent', preparedAt: d.now(), mode: 'automatic',
        blockedFingerprints: plan.blockedFingerprints, context: plan.context
      });
    } catch (e) { return { ok: false, why: 'its continuation could not be prepared: ' + String((e && e.message) || e) }; }
    const accepted = d.consume({ sourceRunId: current.runId, continuationId, continuationToken: d.token(prepared) }, agentId, continuedRunId);
    return accepted.ok ? { ok: true, plan: accepted.plan } : { ok: false, why: String(accepted.error || 'continuation blocked') };
  }

  // the source journal settles with what its continuation did: no result (a refusal or a throw) settles 'error', and a 'done'
  // whose reply was cut short settles as that outcome (the same rule as the page continuation in handleRun)
  function settle(plan, continuedRunId, result) {
    const cr = result || {}, co = d.RunOutcome.resolve({ reason: cr.reason, finishReason: cr.finishReason }); d.settle(plan, continuedRunId, !result ? 'error' : (cr.reason === 'done' && !co.ok ? co.outcome : (cr.reason || 'error')));
  }

  function isWorkerRun(r) {
    if (!on() || !r || !r.runId) return false;
    try { return !!d.ownsRun(String(r.runId)); } catch (e) { d.failNote('run-recovery.worker-owner', e); return false; }
  }

  // the orchestration deps: absent when OFF, so the resume runner is unchanged
  function deps() {
    return on() ? { workerContinuation: { prepare: (q) => prepare(q.sourceRunId, q.agentId, q.continuedRunId), settle } } : {};
  }

  return { on, prepare, settle, isWorkerRun, deps };
}

module.exports = { makeWorkerContinuation };
