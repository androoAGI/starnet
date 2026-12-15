/* sidecar/agy/crew.js — the ANTIGRAVITY crew member inside the station (Andrew 12-09, docs/plans/AGY_CREW.md).

   One object the run host holds: the user's own `agy` found by host.js, its runs by runner.js, the ANTIGRAVITY card's
   routes by routes/agy-auth.js. runOnceCore hands an externalHarness profile's whole run to run() below and keeps nothing
   else of agy in sidecar/index.js.

     makeAgyCrew({ fs, path, workspaces, now, respondJson, failNote, onUsage?, host? })
       -> { routes, status(force), peek(), run(r), shutdown() }
     peekLatest() -> the newest crew's peek(), or null before one exists (provider readiness reads it with no boot-order hazard)

   run(r) is ONE prompt to agy, which works with its OWN tools. StarNet's loop, tools, system prompt and transcript never
   reach it (Antigravity terms §6: never "a raw model proxy for an external agent loop"). r carries the run host's own
   facts, never a guess made here:
     owner      the run may use the Commander's posture: not outside content started, not a group or non-owner sender,
                not a remote machine, not taste-withheld (the run host computes it from its run policy)
     wholeHost  unrestrictedHostNow(): FULL ACCESS that reaches the whole computer
     fullPower  fullPowerNow(): FULL ACCESS at all (a trusted project folder is then agy's fence)
     root       the run's project folder ('' = none: agy works in the agent's own workspace folder)
     consent    THIS run's consent broker; humanCard the watched surface's card (o.loginPrompt), or null
   The reach fence is StarNet's own posture: host-wide FULL ACCESS = agy never asks; FULL ACCESS fenced to a project = agy
   sandboxed with that folder; anything else, and every run that is not the owner's = ASK. An owner run's asks go through
   its consent broker as FRESH asks (once or deny, never a stored grant), so they follow the watched COMMS card, a delegated
   worker's ask on its lead's card (attributeAsks), and an unattended run's silence denying. A run that may not skip never
   meets that bypass: a human card, or deny. */
'use strict';
const { makeAgyHost } = require('./host.js');
const { makeAgyRunner } = require('./runner.js');
const { makeAgyAuthRoutes } = require('../routes/agy-auth.js');

function fenceOf(r) {
  if (r.owner && r.wholeHost) return { mode: 'host' };
  if (r.owner && r.fullPower && r.root) return { mode: 'project', dirs: [r.root] };
  return { mode: 'ask' };
}

let latest = null;
function peekLatest() { return latest ? latest.peek() : null; }

function makeAgyCrew(deps) {
  const d = deps || {};
  const failNote = d.failNote || (() => {});
  const host = d.host || makeAgyHost();
  const runner = makeAgyRunner({ host, now: d.now });
  const auth = makeAgyAuthRoutes({ host, now: d.now, respondJson: d.respondJson, failNote, onUsage: d.onUsage });

  function askOf(r) {
    const card = typeof r.humanCard === 'function'
      ? fields => r.humanCard(Object.assign({}, fields, { fresh: true }), { timeoutDecision: 'timeout', abortDecision: 'cancelled' }) : null;
    return fields => {
      if (!r.owner) return card ? card(fields) : 'deny';
      const call = { name: fields.tool, args: { request: 'Antigravity wants to: ' + fields.title, files: fields.locations, input: fields.input } };
      return Promise.resolve(r.consent(call, { scope: fields.scope, capability: 'antigravity', freshConsent: true }))
        .then(a => (a && a.allow === true) ? 'once' : (a && a.timedOut) ? 'timeout' : 'deny');
    };
  }

  async function run(r) {
    let cwd = r.root || '';
    if (!cwd) {
      cwd = d.path.join(d.workspaces, String(r.agentId));
      try { d.fs.mkdirSync(cwd, { recursive: true }); } catch (e) { failNote('agy.workspace', e); }
    }
    const result = await runner.run({ agentId: r.agentId, runId: r.runId, model: r.model, trigger: r.trigger, messages: r.messages, cwd,
      fence: fenceOf(r), signal: r.signal, emit: r.emit, ask: askOf(r), sessionKey: String(r.agentId) + '|' + String(r.streamId || 'default') });
    // what the plan has left after this run, as agy itself says it (SETTINGS › USAGE): never blocks the run's end
    auth.status(true).catch(e => failNote('agy.usage.after-run', e));
    // an external harness's run is never a learning pass's input (no reflection, no failure review: AGY_CREW.md)
    return Object.assign({}, result, { externalHarness: true });
  }

  function shutdown() { auth.shutdown(); runner.closeAll(); }

  latest = { routes: auth.routes, status: auth.status, peek: auth.peek, run, shutdown };
  return latest;
}

module.exports = { makeAgyCrew, fenceOf, peekLatest };
