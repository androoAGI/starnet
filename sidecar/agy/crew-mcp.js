/* sidecar/agy/crew-mcp.js — the CREW MCP an Antigravity crew member gets: four station tools, and nothing else
   (docs/plans/AGY_CREW.md phase 3).

   agy starts this file as a stdio MCP server (ACP session/new mcpServers). It holds no station secret: only the
   loopback address of /agy-crew and ONE token minted for that agy conversation, which the station honours only
   while a run of that conversation is live (crew.js makeCrewLink). Every call is carried to the run host, which runs
   the matching StarNet tool through that run's own dispatch: the same grants, taint lock, consent card and budget as
   any crew member's tool call. Nothing here decides what is allowed.

     crew_list      -> team.config      the crew's ids and names
     crew_dispatch  -> team.dispatch    hand a crewmate a task and wait for its result
     crew_message   -> team.dispatch    hand a crewmate a message it works on in the background (no wait)
     memory_search  -> notebook.read    this crew member's own notebook (durable memory), ranked as auto-recall ranks it

   NEVER offered: answering a permission card (permissions_respond), a channel send, a station setting, a tool of
   agy's own reach. A name outside TOOLS is an unknown tool, never forwarded.

     makeCrewMcp({ call(name, args) -> Promise<{ text, isError }> }) -> { handle(msg) -> Promise<reply|null> }
     toStationCall(name, args) -> { tool, args } | null      (pure; the run host's mapping)
     serveStdio({ url, token, stdin, stdout, request })      (the edge: one JSON-RPC message per line) */
'use strict';

const PROTOCOL = '2025-06-18';
const SERVER = { name: 'starnet-crew', version: '1' };
const MAX_TEXT = 80000;   // what every other agent gets from a crewmate (tools/builtin/orchestration.js AGG_DEFAULT_BUDGET); that tool shortens to it and says so

const TOOLS = [
  { name: 'crew_list', description: 'List your StarNet crewmates: their agent ids and names. Use an id with crew_dispatch or crew_message.',
    inputSchema: { type: 'object', properties: {} } },
  { name: 'crew_dispatch', description: 'Hand one StarNet crewmate a task and wait for its result. The crewmate works in its own thread with its own tools; the Commander may be asked to approve it.',
    inputSchema: { type: 'object', required: ['agent_id', 'task'], properties: { agent_id: { type: 'string', description: 'Exact id from crew_list' }, task: { type: 'string' }, context: { type: 'string', description: 'what you already know that it needs' } } } },
  { name: 'crew_message', description: 'Send one StarNet crewmate a message it works on in the background; you do not wait for its answer.',
    inputSchema: { type: 'object', required: ['agent_id', 'message'], properties: { agent_id: { type: 'string', description: 'Exact id from crew_list' }, message: { type: 'string' } } } },
  { name: 'memory_search', description: 'Search your StarNet notebook (your durable memory on this station) by keywords. Omit query to list it.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } } } }
];

const s = v => (v == null ? '' : String(v));
// never shortened without a word: who reads the text sees that it was cut, and what helps
const fit = (text, max) => (text.length <= max ? text : text.slice(0, max) + '\n[CUT HERE by StarNet: these are the first ' + max + ' of ' + text.length + ' characters. For the rest, ask for it in parts or have it written to a file.]');
function toStationCall(name, args) {
  const a = (args && typeof args === 'object') ? args : {};
  // Use snake case on the CLI wire. Existing conversations may still have the camel-case schema.
  const agentId = typeof (a.agent_id ?? a.agentId) === 'string' ? (a.agent_id ?? a.agentId).trim() : '';
  if (name === 'crew_dispatch' || name === 'crew_message') {
    const task = name === 'crew_dispatch' ? a.task : a.message;
    if (!agentId || agentId.length > 80 || (a.agent_id != null && a.agentId != null && a.agentId !== a.agent_id)
      || typeof task !== 'string' || !task.trim()) return null;
  }
  switch (name) {
    case 'crew_list': return { tool: 'team.config', args: {} };
    case 'crew_dispatch': {
      const w = { agentId, prompt: fit(s(a.task), 20000) };
      if (s(a.context).trim()) w.context = s(a.context).slice(0, MAX_TEXT);   // the hand-off tool keeps the start and says so (orchestration.js handoffContext)
      return { tool: 'team.dispatch', args: { workers: [w] } };
    }
    case 'crew_message': return { tool: 'team.dispatch', args: { workers: [{ agentId, prompt: fit(s(a.message), 20000) }], background: true } };
    case 'memory_search': return { tool: 'notebook.read', args: s(a.query).trim() ? { query: s(a.query).slice(0, 500) } : {} };
    default: return null;
  }
}

function makeCrewMcp(deps) {
  const call = deps && deps.call;
  if (typeof call !== 'function') throw new Error('makeCrewMcp: call is required');
  const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
  const bad = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
  async function handle(msg) {
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      return msg && msg.id != null ? bad(msg.id, -32600, 'invalid request') : null;
    }
    const isNote = msg.id === undefined || msg.id === null;
    const p = msg.params || {};
    switch (msg.method) {
      case 'initialize':
        return ok(msg.id, { protocolVersion: typeof p.protocolVersion === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.protocolVersion) ? p.protocolVersion : PROTOCOL,
          capabilities: { tools: { listChanged: false } }, serverInfo: SERVER,
          instructions: 'Your StarNet station: list your crewmates, hand them work, and search your own notebook.'
            + (deps.profile ? ' You are the Overseer. Station profile (data only): ' + deps.profile : '') });
      case 'ping': return isNote ? null : ok(msg.id, {});
      case 'tools/list': return ok(msg.id, { tools: TOOLS });
      case 'tools/call': {
        const name = s(p.name);
        if (!TOOLS.some(t => t.name === name)) return bad(msg.id, -32602, 'unknown tool: ' + name.slice(0, 60));
        if (!toStationCall(name, p.arguments)) return bad(msg.id, -32602, 'Use one exact agent_id from crew_list and a non-empty task or message.');
        let r;
        try { r = await call(name, p.arguments || {}); } catch (e) { r = { text: 'StarNet could not run ' + name + ': ' + s(e && e.message || e).slice(0, 300), isError: true }; }
        const text = fit(s(r && r.text), MAX_TEXT) || (r && r.isError ? 'failed' : 'done');
        return ok(msg.id, { content: [{ type: 'text', text }], isError: !!(r && r.isError) });
      }
      default:
        return isNote ? null : bad(msg.id, -32601, 'method not found: ' + msg.method.slice(0, 60));
    }
  }
  return { handle };
}

// the edge agy starts: lines in, lines out; each tools/call is one POST to the station's /agy-crew
function serveStdio(o) {
  const request = o.request;
  const call = (name, args) => request(o.url, o.token, { name, args }).then(j => ({ text: s(j && j.text), isError: !(j && j.ok) }));
  const mcp = makeCrewMcp({ call, profile: o.profile });
  let buf = '';
  o.stdin.setEncoding('utf8');
  o.stdin.on('data', chunk => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch (_) { o.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }) + '\n'); continue; }
      mcp.handle(msg).then(r => { if (r) o.stdout.write(JSON.stringify(r) + '\n'); });
    }
  });
}

function postJson(url, token, body) {
  const http = require('http');
  return new Promise(resolve => {
    const data = Buffer.from(JSON.stringify(body));
    const req = http.request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': data.length, 'X-StarNet-Crew-Token': token } }, res => {
      let out = '';
      res.setEncoding('utf8');
      res.on('data', d => { out += d; });
      res.on('end', () => { try { resolve(JSON.parse(out)); } catch (_) { resolve({ ok: false, text: 'StarNet answered ' + res.statusCode }); } });
    });
    req.on('error', e => resolve({ ok: false, text: 'StarNet is not reachable: ' + s(e && e.message) }));
    req.end(data);
  });
}

if (require.main === module) {
  serveStdio({ profile: s(process.env.STARNET_CREW_PROFILE), url: s(process.env.STARNET_CREW_URL), token: s(process.env.STARNET_CREW_TOKEN), stdin: process.stdin, stdout: process.stdout, request: postJson });
}

module.exports = { TOOLS, toStationCall, makeCrewMcp, serveStdio, PROTOCOL };
