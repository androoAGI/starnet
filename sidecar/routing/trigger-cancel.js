/* sidecar/routing/trigger-cancel.js — authenticated external cancel for webhook-created LineJobs (GH #97).

   A webhook caller that received a durable 202 { jobId } from POST /api/hooks/trg_<id> holds the trigger's
   secret, not the local station launch token, and may call through a public tunnel. This module matches the
   narrow pre-gate webhook surface and executes cancel ONLY for jobs whose durable delivery proves ownership
   by that exact trigger (job.entry === 'trigger' && job.delivery.triggerId === triggerId).

   PURE / DI: no fs, no timers, no ambient clock/rng — passes lint-determinism and is unit-testable headless. */
'use strict';

const TRIGGER_HOOK_RX = /^\/api\/hooks\/(trg_[a-z0-9]{8,24})(?:\?.*)?$/;
const TRIGGER_CANCEL_DELETE_RX = /^\/api\/hooks\/(trg_[a-z0-9]{8,24})\/jobs\/(job-[a-z0-9]{8,24})(?:\?.*)?$/;
const TRIGGER_CANCEL_POST_RX = /^\/api\/hooks\/(trg_[a-z0-9]{8,24})\/jobs\/(job-[a-z0-9]{8,24})\/(?:cancel|stop)(?:\?.*)?$/;

function matchTriggerHook(method, url) {
  const m = String(method || '').toUpperCase();
  const u = String(url || '');
  if (m === 'POST') {
    const fire = TRIGGER_HOOK_RX.exec(u);
    if (fire) return { kind: 'fire', triggerId: fire[1], jobId: null };
    const cancel = TRIGGER_CANCEL_POST_RX.exec(u);
    if (cancel) return { kind: 'cancel', triggerId: cancel[1], jobId: cancel[2] };
    return null;
  }
  if (m === 'DELETE') {
    const cancel = TRIGGER_CANCEL_DELETE_RX.exec(u);
    if (cancel) return { kind: 'cancel', triggerId: cancel[1], jobId: cancel[2] };
  }
  return null;
}

function ownedByTrigger(job, triggerId) {
  return !!(job && job.entry === 'trigger' && job.delivery && job.delivery.triggerId === triggerId);
}

// External callers see only minimal job lifecycle fields — never station paths, transcripts, or briefs.
function externalJobFields(job, fallbackId) {
  return {
    jobId: (job && job.id) || fallbackId,
    status: (job && job.status) || null,
    outcome: (job && job.outcome) || null
  };
}

function externalResumeBody(r, fallbackJob, fallbackId) {
  const job = (r && r.job) || fallbackJob;
  const out = Object.assign({ ok: !!(r && r.ok), stopRequested: !!(r && r.ok) }, externalJobFields(job, fallbackId));
  for (const k of ['error', 'refused', 'replayed', 'stopped']) {
    if (r && r[k] !== undefined && r[k] !== null) out[k] = r[k];
  }
  return out;
}

function cancelTriggerJob(deps) {
  const { triggerId, jobId, getJob, storageIssue, lineRunner, lineResume, isStuck, failNote } = deps;
  const noteFail = (err) => { if (typeof failNote === 'function') failNote('triggers.hook.cancel', err); };
  const job = getJob(jobId);
  if (!job && typeof storageIssue === 'function' && storageIssue()) {
    return { status: 503, body: { ok: false, error: 'Line job storage could not be verified.', jobId } };
  }
  if (!ownedByTrigger(job, triggerId)) {
    return { status: 404, body: { ok: false, error: 'no such job' } };
  }
  const closeStuck = () => {
    try {
      const r = lineResume.closeStuck(jobId);
      return { status: r.code, body: externalResumeBody(r, job, jobId) };
    } catch (e) {
      noteFail(e);
      return { status: 503, body: { ok: false, error: 'The stop could not be confirmed durably. Retry the cancel request.', jobId } };
    }
  };
  if (job.status === 'held') {
    try {
      const rev = job.continuation && job.continuation.revision;
      const r = lineResume.resume(jobId, { action: 'stop', token: 'delete-' + jobId + '-r' + rev, revision: rev, note: '' });
      return { status: r.code === 202 ? 200 : r.code, body: externalResumeBody(r, job, jobId) };
    } catch (e) {
      noteFail(e);
      return { status: 503, body: { ok: false, error: 'The stop could not be confirmed durably. Retry the cancel request.', jobId } };
    }
  }
  if (job.status === 'interrupted' && typeof isStuck === 'function' && isStuck(job)) return closeStuck();
  if (job.status !== 'running' && job.status !== 'paused') {
    return { status: 200, body: Object.assign({ ok: true, stopRequested: false }, externalJobFields(job, jobId)) };
  }
  try {
    if (!lineRunner.stop(jobId, 'user')) {
      if (typeof isStuck === 'function' && isStuck(job)) return closeStuck();
      return { status: 409, body: Object.assign({ ok: false, error: 'This job has no live stop owner.' }, externalJobFields(job, jobId)) };
    }
    const current = getJob(jobId) || job;
    return {
      status: current && current.status === 'stopped' ? 200 : 202,
      body: Object.assign({ ok: true, stopRequested: true }, externalJobFields(current, jobId))
    };
  } catch (e) {
    noteFail(e);
    return { status: 503, body: { ok: false, error: 'The stop could not be confirmed durably. Retry the cancel request.', jobId } };
  }
}

module.exports = {
  TRIGGER_HOOK_RX,
  TRIGGER_CANCEL_DELETE_RX,
  TRIGGER_CANCEL_POST_RX,
  matchTriggerHook,
  ownedByTrigger,
  cancelTriggerJob
};
