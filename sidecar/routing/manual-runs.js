'use strict';
// Manual workflow admission is local to this sidecar. Each accepted job owns
// its own hub, history, stop signal and reply buffer. Old clients have no stop
// address, so their requests still require the whole manual lane to be idle.
const Pipeline = require('../../frontend/app/pipeline.js');
const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{16,96}$/.test(id);

function makeManualRuns() {
  const pending = new Set(), active = new Set(), recent = new Map();
  function remember(id, reason) {
    // Keep early cancels and repeated POSTs from becoming a second execution.
    if (!validId(id)) return;
    recent.set(id, reason);
    if (recent.size > 2048) recent.delete(recent.keys().next().value);
  }
  function begin(run, signal, stop) {
    pending.add(run);
    if (!signal) return;
    if (signal.aborted) stop();
    else {
      signal.addEventListener('abort', stop, { once: true });
      run.off = () => signal.removeEventListener('abort', stop);
    }
  }
  function claim(run, body, plan, line, reached) {
    const requestId = body.requestId;
    if (requestId !== undefined && (!validId(requestId) || !line))
      return { error: 'Choose a workflow and start a fresh run.' };
    if (requestId && recent.has(requestId)) {
      if (recent.get(requestId) === 'cancelled') run.stopRequested = true;
      else return { error: 'This request already ran. Check the result before starting another.' };
    }
    if (run.stopRequested) return null;
    const layer = Pipeline.hasDockLayer(plan) ? Pipeline.dockLayer(plan) : null;
    // reachDock only names intake targets. Reserve downstream operators too,
    // including the same agent assigned to several bays on separate lines.
    const agents = new Set(reached.map(dock => layer ? layer.agentOfDock[dock] : dock));
    for (const [dock,owner] of Object.entries(layer ? layer.lineOfDock : (plan.lineOfAgent || {}))) {
      if (owner === line) agents.add(layer ? layer.agentOfDock[dock] : dock);
    }
    agents.delete(undefined);
    agents.delete('');
    for (const other of active) {
      if (!requestId || !other.requestId)
        return { error: 'A sample job is already riding the line. Wait for it to finish.' };
      if (other.requestId === requestId || other.line === line)
        return { error: 'This workflow is already running. Open it to follow its progress.' };
      for (const id of agents) if (other.agents.has(id))
        return { error: 'Another workflow is using the same agent. Wait for it to finish or choose another agent.' };
    }
    // Commit ownership synchronously immediately before dispatch. No await
    // separates conflict checks, registration and the entry resolution.
    pending.delete(run);
    Object.assign(run,{ requestId, line, agents });
    active.add(run);
    return null;
  }
  function finish(run) {
    run.off?.();
    pending.delete(run);
    if (active.delete(run)) remember(run.requestId, 'finished');
  }
  function target(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
    const { requestId, jobId, line } = body;
    if (requestId === undefined && jobId === undefined) {
      if (Object.keys(body).length) return null;
      return Array.from(active).find(r => !r.requestId) || null;
    }
    if (requestId !== undefined && !validId(requestId)) return null;
    const run = Array.from(active).find(r =>
      (requestId === undefined || r.requestId === requestId) &&
      (jobId === undefined || (jobId && r.jobId === jobId)) &&
      (line === undefined || line === r.line));
    if (!run && requestId && !jobId && !recent.has(requestId)) remember(requestId,'cancelled');
    return run || null;
  }
  function halt(cause) {
    const maps = [];
    for (const run of [...pending,...active]) {
      run.stopRequested = true;
      if (cause) run.stopCause = cause;
      if (run.hub?._internals?.inflight) maps.push(run.hub._internals.inflight);
    }
    return maps;
  }
  function status() {
    return Array.from(active, r => ({ line: r.line, jobId:r.jobId || null, streamId:r.streamId,
      startedAt:r.startedAt, stopping:!!r.stopRequested }));
  }
  return { begin, claim, finish, target, halt, status };
}
module.exports = { makeManualRuns };
