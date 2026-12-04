'use strict';
/* node test/boot-33-agents-stress.http.test.js — GH #203 live 33-agent station boot, uplink & CLI /connect stress proof.
   Seeds a real 33-agent station on disk (Overseer + 32 specialists + 33 sessions + agent.roster.json + agent.save.json)
   BEFORE booting a real desktop-mode sidecar, then proves:
     1. Boot + GET /api/health complete promptly (no 33-agent startup deadlock).
     2. GET /api/runtime/agent serves all 33 agents with intact identities, access, and profiles.
     3. GET /api/save?agent=agent serves the full 33-agent save cleanly and quickly.
     4. Desktop start-screen SSE feed (/api/channels/events?stage=start) opens live and CLI /connect saves a key cleanly.
     5. Watched runs on Overseer AND specialist #33 succeed against a loopback mock model. */
const A = require('./_assert.js');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const apitickets = require('../sidecar/apitickets.js');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');

const IPC = 'boot-33-stress-ipc-token-0123456789abcdef';
const WINDOW_KEY = 'boot-33-stress-window-key-0123456789abcdef0123';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function startMockModel() {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    if (req.method === 'GET' && req.url.includes('/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'test/model', supported_parameters: ['tools'], pricing: { prompt: '0', completion: '0' } }] }));
    }
    if (req.url.includes('/chat/completions')) {
      try { seen.push(JSON.parse(raw)); } catch (_) {}
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      return res.end('data: ' + JSON.stringify({ choices: [{ delta: { content: '33-agent-ready' }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 4 } }) + '\n\ndata: [DONE]\n\n');
    }
    res.writeHead(404); res.end();
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
    seen,
    url: 'http://127.0.0.1:' + server.address().port,
    close: () => { server.closeAllConnections(); return new Promise(r => server.close(r)); }
  })));
}

function seed33AgentStation(ws) {
  const now = Date.now();
  const roster = [];
  const saveAgents = [];
  const workstreams = [];
  for (let i = 0; i < 33; i++) {
    const id = i === 0 ? 'agent' : 'spec-' + String(i).padStart(2, '0');
    const name = i === 0 ? 'OVERSEER' : 'AGENT-' + String(i).padStart(2, '0');
    const approvalMode = i > 0 && i <= 8 ? 'full' : 'ask';
    const executionProfile = i > 0 && i <= 4 ? 'this-computer' : (i <= 26 ? 'trusted-project' : 'station-gear');
    roster.push({
      agentId: id, name, system: 'You are ' + name + ' on a 33-agent station.',
      model: 'test/model', provider: 'openrouter', role: i === 0 ? 'orchestrator' : 'specialist',
      approvalMode, executionProfile, skills: [], reasoningEffort: null, track: i ? 'track-' + id : ''
    });
    if (i > 0) {
      saveAgents.push({ id, name, color: '#6fb3bf', model: 'test/model', provider: 'openrouter', role: 'specialist', approvalMode, executionProfile, createdAt: now - (33 - i) * 1000 });
    }
    workstreams.push({
      id: i === 0 ? 'general' : 'ws-' + id,
      title: i === 0 ? 'General' : 'Ops ' + name,
      agentId: id, kind: 'chat', lane: 'active',
      createdAt: now - (33 - i) * 1000, lastActiveAt: now - i * 10,
      history: [
        { role: 'user', content: 'Check-in for ' + name },
        { role: 'assistant', content: name + ' online and reporting.' }
      ]
    });
  }
  fs.writeFileSync(path.join(ws, 'agent.roster.json'), JSON.stringify({ updatedAt: now, agents: roster }, null, 2));
  const saveDoc = {
    schema: 'starnet.save', version: 7, updatedAt: now, _saveRevision: 22,
    prov: 'openrouter',
    agent: { id: 'agent', name: 'OVERSEER', model: 'test/model', provider: 'openrouter', role: 'orchestrator', onboarded: true, createdAt: now - 60000 },
    agents: saveAgents,
    workstreams,
    activeId: 'general',
    generalId: 'general'
  };
  fs.writeFileSync(path.join(ws, 'agent.save.json'), JSON.stringify({ version: 1, savedAt: now, revision: 22, doc: saveDoc }, null, 2));
  return { roster, saveDoc };
}

function listenStartStage(fixture, onCommand) {
  const ticket = apitickets.mint(WINDOW_KEY, 'sse', apitickets.SCOPE_SSE, { now: Date.now() });
  let opened = false;
  const req = http.request({
    host: '127.0.0.1', port: fixture.port,
    path: '/api/channels/events?stage=start&ticket=' + encodeURIComponent(ticket),
    method: 'GET',
    headers: { Accept: 'text/event-stream', Origin: fixture.baseUrl }
  }, res => {
    if (res.statusCode === 200) opened = true;
    res.setEncoding('utf8');
    let buf = '';
    res.on('data', d => {
      buf += d;
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, idx); buf = buf.slice(idx + 2);
        const data = block.split('\n').filter(l => l.startsWith('data: ')).map(l => l.slice(6)).join('\n');
        if (!data) continue;
        try { const j = JSON.parse(data); if (j && j.name === 'station.command') onCommand(j.payload || {}); } catch (_) {}
      }
    });
  });
  req.on('error', () => {});
  req.end();
  return { opened: () => opened, close: () => { try { req.destroy(); } catch (_) {} } };
}

(async () => {
  const llm = await startMockModel();
  const fixture = SidecarFixture.create({
    prefix: 'gh203-33agents-',
    timeoutMs: 30000,
    env: {
      STARNET_DESKTOP_SHELL: '1', SKYNET_DESKTOP_SHELL: '1',
      STARNET_IPC_TOKEN: IPC, SKYNET_IPC_TOKEN: IPC,
      STARNET_API_TOKEN: WINDOW_KEY, SKYNET_API_TOKEN: WINDOW_KEY,
      SKYNET_OPENROUTER_BASE: llm.url, STARNET_OPENROUTER_BASE: llm.url,
      SKYNET_OPENROUTER_KEY: 'fixture-or-key', STARNET_OPENROUTER_KEY: 'fixture-or-key',
      SKYNET_DEFAULT_MODEL: 'test/model', STARNET_DEFAULT_MODEL: 'test/model',
      SKYNET_AUX_BUDGET: '0', STARNET_REMOTE_RELAY: 'off', SKYNET_REMOTE_RELAY: 'off',
      SKYNET_CRON_ENABLED: '0', STARNET_CRON_ENABLED: '0'
    }
  });
  try {
    seed33AgentStation(fixture.workspace);
    const t0 = Date.now();
    await fixture.start();
    const bootMs = Date.now() - t0;
    const asWindow = { headers: { 'X-StarNet-Token': WINDOW_KEY } };

    // 1. Health responds promptly on a 33-agent station
    const tHealth = Date.now();
    const health = await fixture.json('GET', '/api/health', undefined, asWindow);
    const healthMs = Date.now() - tHealth;
    A.eq(health.status, 200, '1: /api/health returns 200 on 33-agent station (boot ' + bootMs + ' ms, health ' + healthMs + ' ms)');
    A.ok(healthMs < 5000, '1: /api/health responds promptly (' + healthMs + ' ms)');

    // 2. Runtime agent list holds all 33 agents with exact identities
    const rt = await fixture.json('GET', '/api/runtime/agent', undefined, asWindow);
    const agents = (rt.body && rt.body.agents) || [];
    A.eq(rt.status, 200, '2: GET /api/runtime/agent answers 200');
    A.eq(agents.length, 33, '2: all 33 agents loaded and listed (got ' + agents.length + ')');
    A.ok(agents.some(a => a.agentId === 'agent' && a.name === 'OVERSEER') && agents.some(a => a.agentId === 'spec-32' && a.name === 'AGENT-32' && a.approvalMode === 'ask'), '2: Overseer and specialist #33 intact');

    // 3. Save endpoint serves full 33-agent envelope cleanly
    const tSave = Date.now();
    const saveRes = await fixture.json('GET', '/api/save?agent=agent', undefined, asWindow);
    const saveMs = Date.now() - tSave;
    A.eq(saveRes.status, 200, '3: GET /api/save answers 200 (' + saveMs + ' ms)');
    const doc = saveRes.body && saveRes.body.save;
    A.ok(doc && doc.agent && Array.isArray(doc.agents) && doc.agents.length === 32 && Array.isArray(doc.workstreams) && doc.workstreams.length === 33,
      '3: 33-agent save + 33 sessions served cleanly');

    // 4. Start-screen SSE uplink opens live & CLI /connect succeeds on 33-agent desktop station
    const feed = listenStartStage(fixture, async cmd => {
      if (cmd.verb !== 'provider.key') return;
      const taken = await fixture.json('POST', '/api/providers/connect/take', { slot: cmd.args.slot }, asWindow);
      if (taken.status === 200) {
        await fixture.json('POST', '/api/station/ack', { id: cmd.id, ok: true, result: { provider: taken.body.provider, store: 'keychain', verified: true, endpointOnly: false } }, asWindow);
      }
    });
    for (let i = 0; i < 40 && !feed.opened(); i++) await sleep(50);
    A.eq(feed.opened(), true, '4: desktop start-screen SSE uplink opened cleanly');
    const conn = await fixture.json('POST', '/api/providers/connect', { provider: 'groq', key: 'gsk_33agent-stress-fixture-key-123456' });
    A.eq([conn.status, conn.body && conn.body.ok, conn.body && conn.body.store], [200, true, 'keychain'], '4: CLI /connect reaches desktop window on 33-agent station');
    feed.close();

    // 5. Real runs on Overseer AND specialist #33 succeed cleanly
    for (const id of ['agent', 'spec-32']) {
      const r = await fixture.json('POST', '/api/run', { provider: 'openrouter', model: 'test/model', agentId: id, messages: [{ role: 'user', content: 'ping ' + id }] }, asWindow);
      const events = String(r.text || '').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean);
      const end = events.filter(e => e.name === 'agent.run.end' && e.payload.agentId === id).at(-1);
      A.eq(end && end.payload && end.payload.reason, 'done', '5: ' + id + ' completes a real run on the 33-agent station');
    }
  } catch (e) {
    A.ok(false, 'threw: ' + ((e && e.stack) || e));
  } finally {
    await fixture.dispose().catch(() => {});
    await llm.close().catch(() => {});
  }
  A.report('boot-33-agents-stress.http');
  process.exit(process.exitCode || 0);
})();
