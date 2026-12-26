#!/usr/bin/env node
/* test/fixtures/fake-agy.js — a stand-in for Google's `agy` CLI, for StarNet's Antigravity crew tests. Zero network.

   Its initialize / session/new answers are the shapes the real agy 1.5.27 gave on 2026-12-09 (a live handshake, no prompt).
   Its prompt behaviour is scripted by words in the prompt:
     "use a tool"   a tool_call, then session/request_permission; the answer decides tool_call_update completed | failed
     "read only"    a tool_call that completes with no permission ask
     "think"        an agent_thought_chunk first
     "wait"         holds the turn until session/cancel, then stopReason cancelled
     "quota"        answers the prompt with a RESOURCE_EXHAUSTED error
     "die"          exits mid-turn
     "push the site"  runs two commands (reported, and logged as run) and then holds the turn, as a job cut off half way; when the file
                    FAKE_AGY_GO names appears, it takes the file away and ends well
     "break halfway"  runs one command and exits, as an agy that fails after acting; "break halfway out loud" says why on stderr first
     "use it up"    runs one command, then answers with the quota error
     "what did I say"  answers with every message this session was sent, so a test can see what agy remembers
     "call <tool> {json}"  starts the session's stdio MCP server (session/new mcpServers, as agy does), lists its tools and
                    calls <tool>; answers "crew tools: a,b · <tool>: <text>" (with " [error]" when the call failed)
     anything else  one agent_message_chunk echoing the prompt, stopReason end_turn
   Subcommands: `--version`, `usage --json` (FAKE_AGY_SIGNED_OUT=1 answers signed out), `acp [--login]`.
   Every argv it was started with is appended to FAKE_AGY_ARGV_LOG when set (one JSON line per start).
   FAKE_AGY_STATE_FILE holds the sign-in: `in`, `out`, `broken` (no readable answer) or `offline` (usage fails, a session has no models).
   FAKE_AGY_NO_START=1: `acp` says why on stderr and exits before it answers anything.
   FAKE_AGY_DID_LOG, when set, gets one JSON line per message it was asked ({asked}) and per command it ran ({ran}). It runs nothing. */
'use strict';
const fs = require('fs');
const argv = process.argv.slice(2);
if (process.env.FAKE_AGY_ARGV_LOG) {
  try { fs.appendFileSync(process.env.FAKE_AGY_ARGV_LOG, JSON.stringify({ argv, cwd: process.cwd(), secretSeen: Object.keys(process.env).filter(k => /KEY|TOKEN|SECRET/i.test(k)) }) + '\n'); } catch (_) { /* a test helper's log */ }
}
if (argv[0] === '--version') { process.stdout.write('1.5.27\n'); process.exit(0); }
const authState = process.env.FAKE_AGY_STATE_FILE;
const did = row => { if (process.env.FAKE_AGY_DID_LOG) fs.appendFileSync(process.env.FAKE_AGY_DID_LOG, JSON.stringify(row) + '\n'); };
const heard = [];   // the messages this session was sent
if (argv[0] === 'usage') {
  const state = authState ? fs.readFileSync(authState, 'utf8') : '';
  if (state === 'offline') { process.stderr.write('Error: retrieving quota summary: failed to get load code assist response: dial tcp: no such host\n'); process.exit(1); }
  if (state === 'broken') { process.stdout.write('invalid response'); process.exit(1); }
  if (state === 'out' || process.env.FAKE_AGY_SIGNED_OUT === '1') { process.stdout.write(JSON.stringify({ status: 'ERROR', error: 'authentication required' }) + '\n'); process.exit(1); }
  process.stdout.write(JSON.stringify({ status: 'SUCCESS', command: { name: 'usage', data: { groups: [
    { name: 'Gemini Models', buckets: [{ id: 'gemini-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 0.84, reset_time: '2026-12-12T22:33:39Z' }, { id: 'gemini-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 0.99, reset_time: '2026-12-10T05:57:50Z' }] },
    { name: 'Claude and GPT models', buckets: [{ id: '3p-weekly', name: 'Weekly Limit Remaining', window: 'weekly', remaining_fraction: 0.9, reset_time: '2026-12-10T03:25:15Z' }, { id: '3p-5h', name: 'Five Hour Limit Remaining', window: '5h', remaining_fraction: 1 }] }
  ] } } }) + '\n');
  process.exit(0);
}
if (argv[0] === 'models') {
  process.stdout.write('gemini-4-neon-high\tGemini 4 Neon (High)\ngemini-4-carbon-high\tGemini 4 Carbon (High)\n');
  process.exit(0);
}
if (argv[0] !== 'acp') { process.stderr.write('fake agy: unknown command\n'); process.exit(2); }
if (argv.includes('--login')) { if (authState) fs.writeFileSync(authState, 'in'); process.stdout.write('Opening your browser to sign in with Google…\n'); setTimeout(() => process.exit(0), 50); return; }

if (process.env.FAKE_AGY_NO_START) { process.stderr.write('starting\nfatal: the settings file is damaged\n', () => process.exit(2)); return; }

const MODELS = ['gemini-4-neon-high', 'gemini-4-carbon-high', 'gemini-4-hydrogen-high', 'claude-opus-5-5-high'].map(id => ({ modelId: id, name: id }));
let buf = '', nextReq = 1000, session = '', current = MODELS[0].modelId, mcpServers = [];
const waiting = new Map();
let cancelTurn = null;
const send = m => process.stdout.write(JSON.stringify(m) + '\n');
const update = u => send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: session, update: u } });
const ask = (method, params) => new Promise(r => { const id = nextReq++; waiting.set(id, r); send({ jsonrpc: '2.0', id, method, params }); });

// one MCP round trip the way agy makes it: start the server it was handed, initialize, tools/list, tools/call
function mcpCall(server, tool, args) {
  return new Promise(resolve => {
    const env = Object.assign({}, process.env);
    for (const e of server.env || []) env[e.name] = e.value;
    const child = require('child_process').spawn(server.command, server.args || [], { env, stdio: ['pipe', 'pipe', 'ignore'] });
    let out = '', n = 0;
    const pending = new Map();
    const rpc = (method, params) => new Promise(r => { const id = ++n; pending.set(id, r); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
    child.stdout.on('data', d => { out += d; let i; while ((i = out.indexOf('\n')) >= 0) { const m = JSON.parse(out.slice(0, i)); out = out.slice(i + 1); const r = pending.get(m.id); if (r) { pending.delete(m.id); r(m); } } });
    (async () => {
      await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fake-agy', version: '1' } });
      const list = await rpc('tools/list', {});
      const called = await rpc('tools/call', { name: tool, arguments: args });
      child.kill();
      resolve({ names: (list.result.tools || []).map(t => t.name), result: called.result || { content: [{ type: 'text', text: JSON.stringify(called.error) }], isError: true } });
    })();
  });
}

async function prompt(id, params) {
  const text = ((params.prompt || [])[0] || {}).text || '';
  did({ asked: text });
  heard.push(text);
  // the last line is the message itself: a first message may carry the recent conversation above it
  // (an away build's order is its title, inside the station's own build instructions)
  const ordered = /deliverable\.json/.test(text) ? text : text.slice(text.lastIndexOf('\n') + 1);
  const runCommand = (callId, command) => {
    update({ sessionUpdate: 'tool_call', toolCallId: callId, title: command, kind: 'execute', status: 'in_progress', rawInput: { CommandLine: command } });
    did({ ran: command });
    update({ sessionUpdate: 'tool_call_update', toolCallId: callId, status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'ok' } }] });
  };
  if (/push the site/i.test(ordered)) {
    runCommand('call_p1', 'git push origin main');
    runCommand('call_p2', 'node send-newsletter.js');
    const go = process.env.FAKE_AGY_GO, watch = go ? setInterval(() => {
      if (!fs.existsSync(go)) return;
      clearInterval(watch); cancelTurn = null; fs.unlinkSync(go);
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Pushed and mailed.' } });
      send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } });
    }, 25) : null;
    cancelTurn = () => { clearInterval(watch); send({ jsonrpc: '2.0', id, result: { stopReason: 'cancelled' } }); };
    return;
  }
  if (/break halfway/i.test(ordered)) {
    runCommand('call_b1', 'node charge-invoice.js');
    if (/out loud/i.test(ordered)) process.stderr.write('Error: the disk is full\n');
    setTimeout(() => process.exit(3), 20);
    return;
  }
  if (/use it up/i.test(ordered)) { runCommand('call_u1', 'node charge-invoice.js'); return send({ jsonrpc: '2.0', id, error: { code: -32000, message: 'RESOURCE_EXHAUSTED: Gemini weekly quota used up' } }); }
  if (/what did I say/i.test(ordered)) { update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'I heard: ' + heard.join(' | ') } }); return send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } }); }
  if (ordered === 'unknown outcome') return send({ jsonrpc: '2.0', id, result: { stopReason: 'unknown' } });
  if (ordered === 'end with no answer') return send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } });
  const crew = /\bcall ([a-z_]+)(?:\s+(\{.*\}))?/i.exec(ordered);
  if (crew) {
    const server = mcpServers.find(x => x.name === 'starnet-crew');
    if (!server) { update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'no crew server' } }); return send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } }); }
    const args = crew[2] ? JSON.parse(crew[2]) : {};
    update({ sessionUpdate: 'tool_call', toolCallId: 'call_m1', title: 'MCP Tool ' + crew[1], kind: 'execute', status: 'pending' });
    // agy 1.5.31 asks before an MCP tool, naming its server and tool in rawInput (live 2026-12-15)
    const res = await ask('session/request_permission', { sessionId: session, toolCall: { toolCallId: 'call_m1', title: 'MCP Tool ' + crew[1], kind: 'execute', rawInput: { Arguments: args, ServerName: server.name, ToolName: crew[1] } },
      options: [{ optionId: 'allow-once', name: 'Allow', kind: 'allow_once' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }] });
    const chosen = res && res.outcome && res.outcome.outcome === 'selected' ? res.outcome.optionId : 'cancelled';
    if (process.env.FAKE_AGY_ARGV_LOG) fs.appendFileSync(process.env.FAKE_AGY_ARGV_LOG, JSON.stringify({ mcpPermission: crew[1], chosen }) + '\n');
    if (chosen !== 'allow-once') {
      update({ sessionUpdate: 'tool_call_update', toolCallId: 'call_m1', status: 'failed' });
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: crew[1] + ': not allowed' } });
      return send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } });
    }
    const r = await mcpCall(server, crew[1], args);
    const said = ((r.result.content || [])[0] || {}).text || '';
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'call_m1', status: r.result.isError ? 'failed' : 'completed' });
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'crew tools: ' + r.names.join(',') + ' · ' + crew[1] + ': ' + said + (r.result.isError ? ' [error]' : '') } });
    return send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } });
  }
  if (/quota/i.test(ordered)) return send({ jsonrpc: '2.0', id, error: { code: -32000, message: 'RESOURCE_EXHAUSTED: Gemini weekly quota used up' } });
  if (/\bdie\b/i.test(ordered)) { update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'starting…' } }); setTimeout(() => process.exit(3), 20); return; }
  if (/\bthink\b/i.test(ordered)) update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'hmm' } });
  if (/read only/i.test(ordered)) {
    update({ sessionUpdate: 'tool_call', toolCallId: 'call_r1', title: 'Read notes.txt', kind: 'read', status: 'pending', locations: [{ path: 'notes.txt' }] });
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'call_r1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'hello from notes' } }] });
  }
  if (/use a tool/i.test(ordered)) {
    update({ sessionUpdate: 'tool_call', toolCallId: 'call_e1', title: 'Write hello.txt', kind: 'edit', status: 'pending', locations: [{ path: 'hello.txt' }], rawInput: { path: 'hello.txt', content: 'hi' } });
    const res = await ask('session/request_permission', { sessionId: session, toolCall: { toolCallId: 'call_e1', title: 'Write hello.txt', kind: 'edit', rawInput: { path: 'hello.txt' } },
      options: [{ optionId: 'allow-once', name: 'Allow', kind: 'allow_once' }, { optionId: 'allow-always', name: 'Always allow', kind: 'allow_always' }, { optionId: 'reject', name: 'Reject', kind: 'reject_once' }] });
    const chosen = res && res.outcome && res.outcome.outcome === 'selected' ? res.outcome.optionId : 'cancelled';
    if (process.env.FAKE_AGY_ARGV_LOG) fs.appendFileSync(process.env.FAKE_AGY_ARGV_LOG, JSON.stringify({ permission: chosen }) + '\n');
    if (chosen === 'allow-once' || chosen === 'allow-always') update({ sessionUpdate: 'tool_call_update', toolCallId: 'call_e1', status: 'completed', content: [{ type: 'diff', path: 'hello.txt', newText: 'hi' }] });
    else update({ sessionUpdate: 'tool_call_update', toolCallId: 'call_e1', status: 'failed', content: [{ type: 'content', content: { type: 'text', text: 'denied by the user' } }] });
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: chosen.startsWith('allow') ? 'Wrote hello.txt.' : 'I was not allowed to write hello.txt.' } });
    return send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } });
  }
  if (/\bwait\b/i.test(ordered)) {
    update({ sessionUpdate: 'tool_call', toolCallId: 'call_w1', title: 'Run a long build', kind: 'execute', status: 'in_progress' });
    cancelTurn = () => send({ jsonrpc: '2.0', id, result: { stopReason: 'cancelled' } });
    return;
  }
  update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'agy heard: ' } });
  update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: text + ' [model ' + current + ']' } });
  send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } });
}

function onMessage(m) {
  if (m.id != null && !m.method) { const r = waiting.get(m.id); if (r) { waiting.delete(m.id); r(m.result); } return; }
  const p = m.params || {};
  if (m.method === 'initialize') return send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, promptCapabilities: { image: true }, mcpCapabilities: { http: true }, _meta: { antigravity: { tier: true, autoReview: true } } }, agentInfo: { name: 'Antigravity ACP Server', version: '1.5.27' }, authMethods: [{ id: 'oauth-personal', name: 'Log in with Google' }] } });
  if (m.method === 'session/new') {
    if (process.env.FAKE_AGY_SIGNED_OUT === '1') return send({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message: 'authentication required' } });
    session = 'sess-' + (Math.floor(Math.random() * 1e9)).toString(36);
    mcpServers = Array.isArray(p.mcpServers) ? p.mcpServers : [];
    if (process.env.FAKE_AGY_ARGV_LOG) fs.appendFileSync(process.env.FAKE_AGY_ARGV_LOG, JSON.stringify({ mcpServers: mcpServers.map(x => ({ name: x.name, command: x.command, args: x.args, env: (x.env || []).map(e => e.name), values: Object.fromEntries((x.env || []).map(e => [e.name, e.value])) })) }) + '\n');
    // no internet: the real agy (1.6.1, 2026-12-26) still opens the session, without a model list
    if (authState && fs.readFileSync(authState, 'utf8') === 'offline') return send({ jsonrpc: '2.0', id: m.id, result: { sessionId: session, modes: { currentModeId: 'default', availableModes: [{ id: 'default' }] } } });
    return send({ jsonrpc: '2.0', id: m.id, result: { sessionId: session, models: { availableModels: MODELS, currentModelId: current }, modes: { currentModeId: 'default', availableModes: [{ id: 'default' }, { id: 'accept-edits' }, { id: 'auto' }, { id: 'plan' }] }, _meta: { antigravity: { tier: { name: 'Google AI Ultra', id: 'g1-ultra-lite-tier' } } } } });
  }
  if (m.method === 'session/set_model') { current = p.modelId; return send({ jsonrpc: '2.0', id: m.id, result: {} }); }
  if (m.method === 'session/prompt') return void prompt(m.id, p);
  if (m.method === 'session/cancel') { if (cancelTurn) { const c = cancelTurn; cancelTurn = null; c(); } return; }
  if (m.id != null) send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'unknown method ' + m.method } });
}
process.stdin.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) onMessage(JSON.parse(line)); } });
process.stdin.on('end', () => process.exit(0));
