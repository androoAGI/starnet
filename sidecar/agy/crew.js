/* sidecar/agy/crew.js — the ANTIGRAVITY crew member inside the station (Andrew 12-09, docs/plans/AGY_CREW.md).

   One object the run host holds: the user's own `agy` found by host.js, its runs by runner.js, the ANTIGRAVITY card's
   routes by routes/agy-auth.js. runOnceCore hands an externalHarness profile's whole run to run() below and keeps nothing
   else of agy in sidecar/index.js.

     makeAgyCrew({ fs, path, workspaces, now, respondJson, failNote, onUsage?, host? })
       -> { routes, status(force), peek(), run(r), serveCrew(req, res) -> handled?, shutdown() }
       + randomToken(), port(), nodeBin? to give agy the crew link (r.crewTool on each run)
     peekLatest() -> the newest crew's peek(), or null before one exists (provider readiness reads it with no boot-order hazard)

   run(r) is ONE prompt to agy, which works with its OWN tools. StarNet's loop, tools and system prompt never
   reach it (Antigravity terms §6: never "a raw model proxy for an external agent loop"); the words of the conversation do,
   once, above the first message of a new agy session (recap.js). r carries the run host's own facts, never a guess made here:
     owner      the run may use the Commander's posture: not outside content started, not a group or non-owner sender,
                not a remote machine, not taste-withheld (the run host computes it from its run policy)
     wholeHost  unrestrictedHostNow(): FULL ACCESS that reaches the whole computer
     fullPower  fullPowerNow(): FULL ACCESS at all (a trusted project folder is then agy's fence)
     root       the run's project folder ('' = none: agy works in the agent's own workspace folder)
     consent    THIS run's consent broker; humanCard the watched surface's card (o.loginPrompt), or null
     onStep     keeps what agy reports doing (steps.js), so a run that is cut off can say what had already run
     recap      what a new agy session is told beside the run's messages (recap.js); asked for only when one starts
     wholeTurn  the prompt already holds all it needs (a group chat's turn brings the chat, a workflow's later step its instruction):
                it gets an agy session of its own, ended with it. In a kept session every turn would add the whole chat again, and
                each later answer would be paid for with all the copies before it
   The reach fence is StarNet's own posture: host-wide FULL ACCESS = agy never asks; FULL ACCESS fenced to a project = agy
   sandboxed with that folder; anything else, and every run that is not the owner's = ASK. An owner run's asks go through
   its consent broker as FRESH asks (once or deny, never a stored grant), so they follow the watched COMMS card, a delegated
   worker's ask on its lead's card (attributeAsks), and an unattended run's silence denying. A run that may not skip never
   meets that bypass: a human card, or deny.

   THE CREW LINK (phase 3). agy gets ONE MCP server of StarNet's: crew-mcp.js, four station tools (crew_list,
   crew_dispatch, crew_message, memory_search) and never a permission answer or a channel send. It reaches the station
   at the loopback path /agy-crew with a token minted for its conversation; the token is honoured only while a run of
   that conversation is live, and each call runs as r.crewTool(tool, args): the run host's own dispatch, so the run's
   grants, taint lock, consent card and budget decide it. No crewTool (a test, an old caller) = no MCP server at all.

     makeCrewLink({ randomToken, nodeBin, script, port }) -> { servers(key), arm(key, exec) -> disarm, serve(req, res) -> bool } */
'use strict';
const { makeAgyHost } = require('./host.js');
const { makeAgyRunner } = require('./runner.js');
const { lastPass } = require('./recap.js');
const { makeAgyAuthRoutes } = require('../routes/agy-auth.js');
const nodeCrypto = require('crypto');
const CrewMcp = require('./crew-mcp.js');

const CREW_PATH = '/agy-crew';
const CREW_BODY_MAX = 64 * 1024;

function makeCrewLink(o) {
  const tokens = new Map();   // sessionKey -> token (one per agy conversation)
  const live = new Map();     // token -> one prompt's binding, including while a request body is arriving
  const tokenFor = key => { if (!tokens.has(key)) tokens.set(key, String(o.randomToken())); return tokens.get(key); };
  function servers(key, profile) {
    const env = [{ name: 'STARNET_CREW_URL', value: 'http://127.0.0.1:' + o.port() + CREW_PATH }, { name: 'STARNET_CREW_TOKEN', value: tokenFor(key) }];
    if (profile) env.push({ name: 'STARNET_CREW_PROFILE', value: profile });
    return [{ name: 'starnet-crew', command: o.nodeBin, args: [o.script], env }];
  }
  function arm(key, exec, signal) {
    const t = tokenFor(key);
    const binding = { exec, signal };
    live.set(t, binding);
    return () => { if (live.get(t) === binding) live.delete(t); };
  }
  function forget(key) {
    live.delete(tokens.get(key));
    tokens.delete(key);
  }
  function execOf(given) {
    const g = Buffer.from(String(given || ''));
    let hit = null;
    for (const [t, exec] of live) {
      const b = Buffer.from(t);
      if (b.length === g.length && nodeCrypto.timingSafeEqual(b, g)) hit = exec;
    }
    return hit && hit.signal && hit.signal.aborted ? null : hit;
  }
  function answer(res, code, body) {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  }
  // the one door agy's crew-mcp.js uses: never a page's (a browser always sends Origin), never without a live run's token
  function serve(req, res) {
    const url = String(req.url || '');
    if (url !== CREW_PATH && url.indexOf(CREW_PATH + '?') !== 0) return false;
    if (req.method !== 'POST') { answer(res, 405, { ok: false, text: 'POST only' }); return true; }
    if (req.headers.origin) { answer(res, 403, { ok: false, text: 'not for pages' }); return true; }
    const token = req.headers['x-starnet-crew-token'];
    const binding = execOf(token);
    const expired = () => answer(res, 403, { ok: false, text: 'no StarNet run is live for this crew link' });
    if (!binding) { expired(); return true; }
    let size = 0, body = '', over = false;
    req.setEncoding('utf8');
    req.on('data', d => { size += d.length; if (size > CREW_BODY_MAX) over = true; else body += d; });
    req.on('end', () => {
      if (over) return answer(res, 413, { ok: false, text: 'too large' });
      let m = null;
      try { m = JSON.parse(body); } catch (_) { return answer(res, 400, { ok: false, text: 'not JSON' }); }
      const call = CrewMcp.toStationCall(String(m && m.name || ''), m && m.args);
      if (!call) return answer(res, 404, { ok: false, text: 'unknown crew tool' });
      // The same warm conversation can already be on another turn. Do not let a delayed request
      // execute under either run's grants, or carry a late answer forward into a different run.
      const reply = body => execOf(token) === binding ? answer(res, 200, body) : expired();
      Promise.resolve().then(() => execOf(token) === binding ? binding.exec(call.tool, call.args, binding.signal) : null).then(
        r => reply({ ok: !(r && r.isError), text: String((r && r.text) || '') }),
        e => reply({ ok: false, text: 'StarNet could not run it: ' + String(e && e.message || e).slice(0, 300) }));
    });
    return true;
  }
  return { servers, arm, serve, forget };
}

function fenceOf(r) {
  if (r.owner && r.wholeHost) return { mode: 'host' };
  if (r.owner && r.fullPower && r.root) return { mode: 'project', dirs: [r.root] };
  return { mode: 'ask' };
}

let latest = null;
function peekLatest() { return latest ? latest.peek() : null; }
function closeStream(id) { if (latest && id) latest.closeStream(id); }
// this turn of the agent's conversation goes to another model: agy's own session would miss it, so the next one starts told (recap.js)
function elsewhere(agentId, streamId) { if (latest && streamId) latest.elsewhere(sessionKeyOf(agentId, streamId)); }
const sessionKeyOf = (agentId, streamId) => JSON.stringify([agentId, streamId]);

function makeAgyCrew(deps) {
  const d = deps || {};
  const failNote = d.failNote || (() => {});
  const host = d.host || makeAgyHost();
  const auth = makeAgyAuthRoutes({ host, now: d.now, respondJson: d.respondJson, failNote, onUsage: d.onUsage });
  const link = typeof d.randomToken === 'function' && typeof d.port === 'function'
    ? makeCrewLink({ randomToken: d.randomToken, port: d.port, nodeBin: d.nodeBin || process.execPath, script: d.path.join(__dirname, 'crew-mcp.js') })
    : null;
  const runner = makeAgyRunner({ host, now: d.now, cascadeCancelToWorkers: d.cascadeCancelToWorkers, link });

  // agy's OWN ask to call one of the crew link's tools: never a second card. The tool runs as a StarNet tool of this run,
  // whose own gate asks exactly where it would ask for any crew member (team.dispatch's consent card; crew_list and
  // memory_search are reads it never asks for). Only while this run carries the link, and only a tool the link offers.
  const crewAsk = (r, fields) => !!(link && typeof r.crewTool === 'function' && fields && fields.input
    && fields.input.ServerName === 'starnet-crew' && CrewMcp.TOOLS.some(t => t.name === fields.input.ToolName));

  function askOf(r) {
    const card = typeof r.humanCard === 'function'
      ? fields => r.humanCard(Object.assign({}, fields, { fresh: true }), { timeoutDecision: 'timeout', abortDecision: 'cancelled' }) : null;
    return fields => {
      if (fields && fields.input && fields.input.ServerName === 'starnet-crew') return crewAsk(r, fields) ? 'once' : 'deny';
      if (!r.owner) return card ? card(fields) : 'deny';
      const call = { name: fields.tool, args: { request: 'Antigravity wants to: ' + fields.title, files: fields.locations, input: fields.input } };
      return Promise.resolve(r.consent(call, { scope: fields.scope, capability: 'antigravity', freshConsent: true }))
        .then(a => (a && a.allow === true) ? 'once' : (a && a.timedOut) ? 'timeout' : 'deny');
    };
  }

  async function run(r) {
    // A visible first-run introduction or interview turn has no access to the crew link, project, or approval shortcuts.
    if (r.agyMeeting) {
      const key = 'onboarding|' + r.runId;
      const cwd = d.path.join(d.workspaces, '.agy-onboarding');
      d.fs.mkdirSync(cwd, { recursive: true });
      try {
        const result = await runner.run({ agentId: r.agentId, runId: r.runId, model: r.model, trigger: r.trigger,
          messages: r.messages, cwd, fence: { mode: 'ask' }, signal: r.signal, emit: r.emit,
          ask: () => 'deny', sessionKey: key, mcpServers: [] });
        return Object.assign({}, result, { externalHarness: true });
      } finally { runner.close(key); }
    }
    let cwd = r.root || '';
    if (!cwd) {
      cwd = d.path.join(d.workspaces, String(r.agentId));
      try { d.fs.mkdirSync(cwd, { recursive: true }); } catch (e) { failNote('agy.workspace', e); }
    }
    // Without a conversation id there is no safe context to resume on the next task. A goal's pass brings its own objective, folder and
    // ledger every time, so in one kept session the passes would pile up at the cost of the person's plan.
    const goal = r.trigger === 'loop', alone = !r.streamId || r.wholeTurn === true || goal;
    const sessionKey = alone ? 'task|' + r.runId : sessionKeyOf(r.agentId, r.streamId);
    let result;
    try {
      result = await runner.run({ agentId: r.agentId, runId: r.runId, model: r.model, trigger: r.trigger, entryBrief: r.entryBrief, messages: goal ? lastPass(r.messages) : r.messages, cwd,
        fence: fenceOf(r), signal: r.signal, emit: r.emit, ask: askOf(r), sessionKey, streamId: r.streamId, crewTool: r.crewTool, crewProfile: r.crewProfile, onStep: r.onStep, recap: goal && r.recap ? () => ({ runs: (r.recap() || {}).runs }) : r.recap });
    } finally { if (alone) runner.close(sessionKey); }
    // what the plan has left after this run, as agy itself says it (SETTINGS › USAGE): never blocks the run's end
    auth.status(true).catch(e => failNote('agy.usage.after-run', e));
    // an external harness's run is never a learning pass's input (no reflection, no failure review: AGY_CREW.md)
    return Object.assign({}, result, { externalHarness: true });
  }

  function shutdown() { auth.shutdown(); runner.closeAll(); }

  const serveCrew = (req, res) => (link ? link.serve(req, res) : false);
  latest = { routes: auth.routes, status: auth.status, peek: auth.peek, run, serveCrew, shutdown, closeStream: runner.closeStream, elsewhere: runner.elsewhere };
  return latest;
}

module.exports = { makeAgyCrew, makeCrewLink, fenceOf, peekLatest, closeStream, elsewhere, CREW_PATH };
