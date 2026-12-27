'use strict';
/* node test/agy-dispatch.http.test.js — team.dispatch INTO an Antigravity crew member, on a real sidecar.

   A scripted lead (mock OpenAI-compatible model, ASK posture) dispatches worker-agy, whose brain is ANTIGRAVITY
   (test/fixtures/fake-agy.js as the user's agy). Proves:
     1. the worker's whole task goes to agy as one prompt (a sandboxed, asking agy: the station is in ASK)
     2. agy's permission ask reaches the LEAD's watched approval card, stamped with the worker, and ONCE reaches agy
     3. what agy said comes back to the lead as the dispatch result
     4. the worker books $0 (a plan run). Zero network beyond the local mock, zero real model calls. */
const A = require('./_assert.js');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const { once } = require('node:events');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');

const FAKE = path.join(__dirname, 'fixtures', 'fake-agy.js');
const toolResults = [];
function sse(res, delta, finish) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.write('data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n');
  res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: finish || 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 } }) + '\n\n');
  res.end('data: [DONE]\n\n');
}
const call = (res, id, name, args) => sse(res, { tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, 'tool_calls');
const mock = http.createServer((req, res) => {
  if (req.url.includes('/models')) { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ data: [{ id: 'test/model', context_length: 128000, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] }] })); }
  let raw = ''; req.on('data', d => { raw += d; }); req.on('end', () => {
    let body = {}; try { body = JSON.parse(raw); } catch (_) { /* a malformed fixture request answers plainly */ }
    const msgs = Array.isArray(body.messages) ? body.messages : [];
    const results = msgs.filter(m => m && m.role === 'tool');
    for (const m of results) toolResults.push({ id: m.tool_call_id, content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content) });
    const ids = results.map(m => m.tool_call_id);
    const tools = (Array.isArray(body.tools) ? body.tools : []).map(t => t && t.function && t.function.name);
    const lead = msgs.filter(m => m && m.role === 'user').map(m => typeof m.content === 'string' ? m.content : JSON.stringify(m.content)).join('\n');
    if (/DISPATCH/.test(lead) && tools.indexOf('team_dispatch') >= 0) {
      if (tools.indexOf('brief_proceed') >= 0 && ids.indexOf('bp_1') < 0) return call(res, 'bp_1', 'brief_proceed', { objective: 'have agy write hello.txt', deliverable: 'hello.txt', assumptions: ['worker-agy is on the roster'] });
      if (ids.indexOf('td_1') < 0) return call(res, 'td_1', 'team_dispatch', { workers: [{ agentId: 'worker-agy', prompt: 'please use a tool to write hello.txt' }] });
    }
    return sse(res, { content: 'Lead: done.' });
  });
});

(async () => {
  mock.listen(0, '127.0.0.1'); await once(mock, 'listening');
  const orBase = 'http://127.0.0.1:' + mock.address().port + '/api/v1';
  const fx = SidecarFixture.create({ prefix: 'agy-dispatch-', timeoutMs: 30000, env: {
    SKYNET_OPENROUTER_BASE: orBase, STARNET_OPENROUTER_BASE: orBase,
    SKYNET_OPENROUTER_KEY: 'sk-or-v1-agy-dispatch-fixture', STARNET_OPENROUTER_KEY: 'sk-or-v1-agy-dispatch-fixture',
    SKYNET_DEFAULT_MODEL: 'test/model', STARNET_DEFAULT_MODEL: 'test/model',
    SKYNET_CRON_ENABLED: '0', STARNET_CRON_ENABLED: '0', SKYNET_EDGE_TTS: '0', SKYNET_REFLECT: '0', SKYNET_SKILL_REVIEW: '0', SKYNET_AUX_BUDGET: '0'
  } });
  const argvLog = path.join(fx.workspace, 'agy-argv.log');
  fx.env.STARNET_AGY_BIN = FAKE;
  fx.env.FAKE_AGY_ARGV_LOG = argvLog;
  const logRows = () => (fs.existsSync(argvLog) ? fs.readFileSync(argvLog, 'utf8') : '').split('\n').filter(Boolean).map(l => JSON.parse(l));
  try {
    await fx.start();
    A.eq((await fx.json('POST', '/api/roster', { agents: [
      { agentId: 'agent', name: 'Lead', model: 'test/model', provider: 'openrouter' },
      { agentId: 'worker-agy', name: 'Gemma', model: 'gemini-4-neon-high', provider: 'antigravity' }
    ] })).status, 200, 'fixture: roster saved (the worker\'s brain is ANTIGRAVITY)');

    const prompts = [];
    let leadRunId = '';
    const res = await fx.request('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      model: 'test/model', provider: 'openrouter', agentId: 'agent', isTask: true, streamId: 'agy-dispatch',
      messages: [{ role: 'user', content: 'DISPATCH: have Gemma write hello.txt' }] }) });
    A.eq(res.status, 200, 'fixture: the lead run streams');
    const reader = res.body.getReader(), dec = new TextDecoder();
    const events = [];
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        const ev = JSON.parse(line); events.push(ev);
        if (ev.name === 'agent.run.start' && !leadRunId) leadRunId = ev.payload.runId;
        if (ev.name === 'permission.prompt') {
          prompts.push(ev.payload);
          await fx.json('POST', '/api/consent', { runId: ev.payload.runId || leadRunId, promptId: ev.payload.promptId, decision: 'once' });
        }
      }
    }
    const acp = logRows().filter(r => r.argv && r.argv[0] === 'acp');
    A.eq(acp.length, 1, 'one agy process for the dispatched worker');
    A.ok(acp[0] && acp[0].argv.includes('--sandbox') && !acp[0].argv.includes('--dangerously-skip-permissions'), 'in ASK the worker\'s agy is sandboxed and asks: ' + JSON.stringify(acp[0] && acp[0].argv));
    const agyCard = prompts.find(p => /Antigravity wants to: Write hello\.txt/.test(p.argsSummary || ''));
    A.ok(!!agyCard, 'agy\'s ask reached the lead\'s watched card: ' + JSON.stringify(prompts.map(p => [p.tool, (p.argsSummary || '').slice(0, 80)])));
    A.eq(agyCard && [agyCard.agentId, agyCard.workerAgentId, agyCard.fresh], ['agent', 'worker-agy', true], "the card is the lead's, stamped with the worker that asked, and offers only once or deny");
    A.ok(logRows().some(r => r.permission === 'allow-once'), 'the card\'s ONCE reached agy');
    const back = toolResults.filter(r => r.id === 'td_1').map(r => r.content).join('\n');
    A.ok(/Wrote hello\.txt/.test(back), 'what agy said came back to the lead as the dispatch result: ' + back.slice(0, 300));
    const workerEnd = events.filter(e => e.name === 'agent.run.end' && e.payload && e.payload.agentId === 'worker-agy').pop();
    A.ok(!workerEnd || Number(workerEnd.payload.usd || 0) === 0, 'the worker books $0 (a plan run)');
  } finally { await fx.dispose(); mock.close(); }
  A.report('agy-dispatch.http');
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
