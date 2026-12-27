/* One explicit Improve request. The host supplies only the saved floor, exact job and
   visible run rows. No tool runner, session writer or preferences enter the handler. */
'use strict';
const budgetCaps = require('../budgetcaps.js');
const { estimateMessages } = require('../context.js').makeContext();
const { note: failNote } = require('../failopen.js');

const refused = error => ({ ok: false, status: 409, error });
const SHORTEST = 2048;        // a spending limit that cannot pay for a reply this long pays for none
const ANY_MODEL = 4096;       // the length to ask for when a limit is needed and the model's own is not listed
const NO_MODEL = 128000;      // the longest reply any listed model writes: money for this much needs no limit
const LONGEST_MS = 600000;    // one reply may take this long: a slow model still writes all a test can show (64,000 characters)
/* A REPLY THAT ENDED EARLY (0.17 review D2). What came was paid for, so it is shown with the reason beside it; a reply that ended
   before its first word says why nothing is there. */
const CUT = {
  length: ['it reached its length limit. Ask for a shorter answer.', 'The reply reached its length limit before the answer began. Ask for a shorter answer, or choose another model for this agent.'],
  spend: ['it reached what your spending limit allows. Ask for a shorter answer, or check your balance and limits in Settings.', 'The reply reached what your spending limit allows before the answer began. Check your balance and limits in Settings.'],
  filter: ['the model’s content filter stopped it.', 'The model’s content filter stopped the reply before the answer began.'],
  lost: ['the model stopped before the end. Try again for a whole answer.', ''],
  slow: ['it took longer than 10 minutes. Ask for a shorter answer.', '']
};
const cutShort = why => 'This reply was cut short: ' + why;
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

/* HOW LONG THE REPLY MAY BE: as long as the model allows, like any run, so no limit is sent. Under a spending limit (or a credit
   hold) it may be as long as the money pays for. -> { send, spend }: the limit to send, and whether it is the money's; or null when
   the money cannot pay for a short reply. */
function lengthFor({ provider, cost, model, capUsd, messages }) {
  const prompt_tokens = estimateMessages(messages);
  const usd = completion_tokens => cost.estimate({ prompt_tokens, completion_tokens }, model).usd;
  const free = { send: {}, spend: false };
  if (!(capUsd > 0)) return free;
  if (usd(SHORTEST) > capUsd) return null;
  const each = (usd(1e6) - usd(0)) / 1e6;
  if (!(each > 0)) return free;   // no price: nothing to hold it to
  const known = f => { try { return Math.floor(Number(typeof provider[f] === 'function' && provider[f](model))) || 0; } catch (e) { failNote('improve.' + f, e); return 0; } };
  const pays = Math.floor((capUsd - usd(0)) / each), limit = known('outputLimit');
  if (pays >= (limit || Math.min(known('contextLimit') || NO_MODEL, NO_MODEL))) return free;
  const max_tokens = limit ? pays : Math.min(pays, ANY_MODEL);
  return { send: { max_tokens }, spend: max_tokens === pays };
}

// stationOneShot owns provider selection, initial admission and E-STOP.
// One stream, with its own auxiliary receipt even when it throws or is cut off.
async function complete(prompt, d) {
  const { cfg, agentId, current, halted, res } = prompt;
  const { provider, ctrl, cost, reasoningEffort, runId, meter, credits } = d;
  const { model, provider: providerId } = cfg;
  const signal = ctrl.signal;
  let late = false;
  const cancelled = () => (signal.aborted && !late) || res.destroyed || halted();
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

  const messages = [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }];
  // Decline a request projected to exceed the chosen cap or wallet reservation.
  // A provider with no price remains unpriced in the auxiliary receipt.
  const length = lengthFor({ provider, cost, model, capUsd, messages });
  if (!length) return refused('This suggestion could exceed the spending limit. Check your balance and limits in Settings.');
  const request = { model, stream: true, reasoningEffort, signal, preStreamRetries: 0, ...length.send,
    ...(d.managed ? { runId } : {}), messages };
  // Observe the adapter's terminal signal without dropping late usage events. The text is kept here as well: the meter's
  // copy goes with a stream that throws.
  let text = '', done = false, invalid = false, cut = '';
  const checked = { ...provider, async *stream(req) {
    for await (const ev of provider.stream(req)) {
      if (ev && ev.type === 'text') text += ev.delta;
      else if (ev && ev.type === 'done') {
        invalid ||= done || ev.finishReason === 'tool_calls';
        const why = ev.finishReason;
        if (why === 'length') cut ||= length.spend ? 'spend' : 'length';
        else if (why === 'content_filter') cut ||= 'filter';
        else if (ev.truncated || why && why !== 'stop') cut ||= 'lost';
        done = true;
      } else if (ev && (ev.type === 'error' || /^tool_/.test(ev.type))) invalid = true;
      yield ev;
    }
  } };
  const abort = () => ctrl.abort();
  if (d.managed) {
    const hold = credits.beginRun({ agentId, runId, capUsd });
    if (!hold || !hold.ok || !hold.managed) return refused('StarNet could not reserve credits. Check your balance and try again.');
  }
  let row;
  const timer = setTimeout(() => { late = true; abort(); }, d.longestMs || LONGEST_MS);
  try {
    res.once('close', abort);
    await meter.stream(checked, request, cost);
  } catch (e) {
    if (invalid || !text.trim() || cancelled()) throw e;
    cut ||= 'lost';   // it broke off after some of the answer had come
  } finally {
    clearTimeout(timer);
    res.removeListener('close', abort);
    const usd = meter.usd(), tokens = meter.tokens();
    try { row = meter.book({ runId, agentId, model }); }
    finally {
      if (d.managed) {
        const result = credits.finishRun({ runId, agentId, usd, tokens, turns: 0, reason: done && !invalid && !cut ? 'done' : 'error' });
        if (!result || !result.ok) failNote('improve.credits', new Error('Could not settle Improve spend'));
      }
    }
  }
  if (cancelled()) return stopped();
  if (late && (cut || !done)) cut = 'slow'; else if (!done) cut ||= 'lost';
  if (invalid || !text.trim()) return { ok: false, status: 502, error: !invalid && cut && CUT[cut][1] || 'The agent did not return a complete suggestion. Try again.' };
  return { ok: true, out: text, ...(cut ? { cut: cutShort(CUT[cut][0]) } : {}), usd: row && !row.usageMissing && !row.unpriced ? row.usd : null, model: row?.model || model };
}

module.exports = { makeDeps, complete, cutShort };
