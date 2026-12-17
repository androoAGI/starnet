/* One explicit Improve request. The host supplies only the saved floor, exact job and
   visible run rows. No tool runner, session writer or preferences enter the handler. */
'use strict';
const budgetCaps = require('../budgetcaps.js');
const { estimateMessages } = require('../context.js').makeContext();
const { note: failNote } = require('../failopen.js');

const refused = error => ({ ok: false, status: 409, error });
const stopped = () => refused('Improve stopped. Check E-STOP and try again when the station is running.');

function makeDeps(d) {
  function readRun(id, agentId) {
    if (!id || !agentId) return null;
    const row = d.visibleRun(id);
    return row && row.runId === id && row.agentId === agentId && !row.identityFallback ? row : null;
  }
  function readTurns(streamId, id, agentId) {
    const run = readRun(id, agentId);
    if (!run || !streamId || run.streamId !== streamId || !run.lineId || !run.dockId) return [];
    return d.prose(run).filter(r => r.streamId === streamId && r.sourceRunId === id && r.agentId === agentId
      && (r.role === 'user' || r.role === 'assistant') && !r.sys && !r.error && !r.toolCalls?.length && typeof r.content === 'string');
  }
  function agentOf(id) {
    const a = d.member(id);
    return a ? { id, name: d.redact(a.name), role: d.redact(a.role) } : null;
  }

  // "Follow station default" is a real roster choice. Never fall through to an
  // environment model, an unknown provider, the focused agent or a browser key.
  function config(id) {
    const member = d.member(id);
    const chosen = member && (member.model ? member : d.member('agent'));
    if (!chosen || !chosen.model?.trim() || !chosen.provider) return null;
    const cfg = d.configFor(id);
    if (!cfg || !cfg.ok || !cfg.configured || !cfg.model || cfg.provider !== chosen.provider
        || cfg.wireSource !== (member.model ? 'agent' : 'station')) return null;
    const profile = d.profileOf(cfg.provider);
    if (!profile || profile.externalHarness) return null;
    return cfg;
  }
  let called = false;
  async function call({ agentId, system, user }, sourceCurrent) {
    if (called) return refused('This Improve request has already been used.');
    called = true;
    if (d.halted() || d.res.destroyed) return stopped();
    const cfg = config(agentId);
    if (!cfg) return refused('Check this agent’s model and connection in Settings. Improve requires a connected text model.');
    // A token refresh can yield. The same wire and credential must still belong
    // to this agent at dispatch, even if the roster changed while we waited.
    const current = () => {
      const fresh = config(agentId);
      return fresh && ['provider', 'model', 'key', 'baseUrl', 'reasoningEffort'].every(k => cfg[k] === fresh[k]);
    };
    return d.oneShot({ agentId, cfg, system: d.redact(system), user: d.redact(user), current, sourceCurrent,
      halted: d.halted, res: d.res }, 'improve');
  }
  const { readBody, respondJson, readStation, readPlan, readJob, redact } = d;
  return { readBody, respondJson, readStation, readPlan, readJob, readRun, readTurns, agentOf, redact, call };
}

// stationOneShot owns provider selection, initial admission, timeout and E-STOP.
// One stream, with its own auxiliary receipt even when it throws or is cut off.
async function complete(prompt, d) {
  const { cfg, agentId, current, halted, res } = prompt;
  const { provider, ctrl, cost, reasoningEffort, runId, meter, credits } = d;
  const { model, provider: providerId } = cfg;
  const signal = ctrl.signal;
  const cancelled = () => signal.aborted || res.destroyed || halted();
  if (cancelled()) return stopped();
  let capUsd = d.perRun();
  if (d.managed) {
    await credits.refresh();
    const pending = credits.pendingRefresh();
    if (pending) await pending;
    const snap = !credits.pendingRefresh() && credits.snapshot();
    capUsd = budgetCaps.managedRunCapUsd(d.perRun(), snap && snap.balanceUsd, d.managedDefault);
    if (!(capUsd > 0)) return refused('Check your StarNet credit balance in Settings before using Improve.');
  }
  if (cancelled()) return stopped();
  const stale = 'The recorded step changed or was removed. Reopen it in Work.';
  try { if (!prompt.sourceCurrent()) return refused(stale); }
  catch { return refused(stale); }
  if (!current() || !d.samePayer()) return refused('The agent or billing account changed. Reopen the step and try again.');
  if (d.governor.admit('oneshot', { providerId, agentId, attended: true })) return refused('Check your spending limits in Settings before using Improve.');

  // Observe the adapter's terminal signal without dropping late usage events.
  let done = false, invalid = false;
  const checked = { ...provider, async *stream(req) {
    for await (const ev of provider.stream(req)) {
      if (ev && ev.type === 'done') {
        invalid ||= done || ev.truncated || !!(ev.finishReason && ev.finishReason !== 'stop');
        done = true;
      } else if (ev && (ev.type === 'error' || /^tool_/.test(ev.type))) invalid = true;
      yield ev;
    }
  } };
  const request = { model, stream: true, reasoningEffort, signal, preStreamRetries: 0, max_tokens: 2048,
    ...(d.managed ? { runId } : {}),
    messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }] };
  // Decline a request projected to exceed the chosen cap or wallet reservation.
  // A provider with no price remains unpriced in the auxiliary receipt.
  if (capUsd > 0 && cost.estimate({ prompt_tokens: estimateMessages(request.messages), completion_tokens: request.max_tokens }, model).usd > capUsd) {
    return refused('This suggestion could exceed the spending limit. Check your balance and limits in Settings.');
  }
  const abort = () => ctrl.abort();
  if (d.managed) {
    const hold = credits.beginRun({ agentId, runId, capUsd });
    if (!hold || !hold.ok || !hold.managed) return refused('StarNet could not reserve credits. Check your balance and try again.');
  }
  let out = '', row;
  try {
    res.once('close', abort);
    out = await meter.stream(checked, request, cost);
  } finally {
    res.removeListener('close', abort);
    const usd = meter.usd(), tokens = meter.tokens();
    try { row = meter.book({ runId, agentId, model }); }
    finally {
      if (d.managed) {
        const result = credits.finishRun({ runId, agentId, usd, tokens, turns: 0, reason: done && !invalid ? 'done' : 'error' });
        if (!result || !result.ok) failNote('improve.credits', new Error('Could not settle Improve spend'));
      }
    }
  }
  if (cancelled()) return stopped();
  if (!done || invalid || !out.trim()) return { ok: false, status: 502, error: 'The agent did not return a complete suggestion. Try again.' };
  return { ok: true, out, usd: row && !row.usageMissing && !row.unpriced ? row.usd : null, model: row?.model || model };
}

module.exports = { makeDeps, complete };
