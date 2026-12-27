/* A finished line can send its exact, persisted output to one named app.
   No runOnce, model tools, schedule creation, custom store keys or network. */
'use strict';
const Jobs = require('./routing/linejobs.js');
const { makeKeyedMutex } = require('./durable-store.js');

function makeWorkflowDelivery({ getPlan, get, record, apps, now, failNote }) {
  const byJob = makeKeyedMutex(), queued = new Set();
  const same = (a, b) => a && b && a.appId === b.appId && a.appCreatedAt === b.appCreatedAt;

  // This is only an assertion about the saved plan. A caller cannot add an app
  // to a job or replace the destination read by admit().
  function matches(plan, lineId, expected) {
    const line = plan?.lines?.find(l => l.lineId === lineId && l.workflow);
    if (!line) return false;
    if (expected === null) return !line.appId && line.appCreatedAt == null;
    const target = Jobs.appDestination(expected);
    return !!target && same(line, target);
  }

  function admit(rec) {
    // Capture the host's admitted plan before any step runs. Never trust a
    // caller-supplied receipt or re-resolve a changed workflow at completion.
    const admitted = { ...rec };
    delete admitted.appDelivery;
    if (!/^wf_[a-f0-9]{24}$/.test(rec.line) || rec.entry === 'steptest') return admitted;
    const plan = getPlan();
    const line = plan && plan.lines.find(l => l.lineId === rec.line && l.workflow);
    if (line && line.appId) {
      const target = Jobs.appDestination(line);
      if (!target) throw new Error('Choose the workflow app again before running.');
      admitted.appDelivery = { ...target, state: 'pending' };
    }
    return admitted;
  }

  async function deliver(request) {
    const id = request && request.jobId, target = Jobs.appDestination(request);
    if (typeof id !== 'string' || !Jobs.isId(id) || !target) throw new Error('Choose a finished result and an app.');
    return byJob.run(id, async () => {
      const job = get(id);
      if (!Jobs.canDeliverToApp(job)) throw new Error('Only a finished, approved result can be sent to an app.');
      if (job.appDelivery && job.appDelivery.state === 'pending' && !same(job.appDelivery, target))
        throw new Error('The first app update is still saving.');
      const prior = (job.appSaves || []).find(x => same(x, target));
      if (!prior && (job.appSaves || []).length >= 64) throw new Error('This result has reached its app limit.');
      let receipt;
      try {
        await apps.saveWorkflowResult(target, job, !!prior);
        receipt = prior || { ...target, state: 'saved', at: now() };
      } catch (e) {
        failNote('apps.workflow-write', e);
        const error = e && e.userMessage || 'Could not save to this app. Retry from Results.';
        record(id, { ...target, state: 'failed', at: now(), error });
        throw new Error(error);
      }
      if (!prior || !same(job.appDelivery, target) || job.appDelivery.state !== 'saved') {
        const saved = record(id, receipt);
        if (!saved || !same(saved.appDelivery, target) || saved.appDelivery.state !== 'saved')
          throw new Error('Could not confirm the app update. Retry from Results.');
      }
      return receipt;
    });
  }

  function observe(job) {
    // Called only after the job file was verified, including on restart. A
    // missing acknowledgement is retried against the same app and job id.
    const d = job && job.appDelivery;
    if (d && d.state === 'pending' && Jobs.canDeliverToApp(job) && !queued.has(job.id)) {
      queued.add(job.id);
      deliver({ jobId: job.id, ...d }).catch(e => failNote('apps.workflow-delivery', e))
        .finally(() => queued.delete(job.id));
    }
    return job;
  }
  return { admit, deliver, observe, matches };
}

module.exports = { makeWorkflowDelivery };
