/* node test/remote-desk-live.e2e.test.js — #205: a reply shows live on EVERY paired device, not only the one that started it.

   A real booted sidecar, a mock model (zero spend), and relay/app/phone-client.js as the phone. Before this lane a run
   started at the desk (POST /api/run) streamed only to the desk page: a phone looking at the same conversation saw
   nothing until it opened the thread again. What this proves:
     1. a desk conversation run reaches a listening phone as the run.* frames the phone already reads for its own runs
        (run.started → run.text/run.delta while the reply is still being written → run.ended), carrying the conversation
        id, exactly one copy of each, and the reply it assembles is the reply the desk got;
     2. NO push notification for it (a phone run, the control, still pushes: the negative is not vacuous);
     3. a second session of the same phone opened mid-run gets no replay of what it missed (no second run.started) and
        exactly one run.ended; a revoked phone gets nothing;
     4. only a conversation the phone's thread list shows: no group chat, no archived session, no background lane, no
        run outside a conversation, no internal self-talk;
     5. the desk page's own stream is unchanged (it still gets the run's lifecycle), and the phone thread holds the reply once;
     6. an E-STOP at the desk while a phone's picture is still on its way holds that message: no agent starts, and sent again it goes. */
'use strict';
const A = require('./_assert.js');
const http = require('http');
const net = require('net');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { userWords } = require('./helpers/host-notes.js');
const Phone = require('../relay/app/phone-client.js');

const HOST = '127.0.0.1';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function waitUntil(fn, ms, label) { const t = Date.now() + ms; while (Date.now() < t) { if (await fn()) return; await sleep(30); } throw new Error('timed out waiting for ' + label); }
function freePort() { return new Promise((resolve, reject) => { const s = net.createServer(); s.on('error', reject); s.listen(0, HOST, () => { const p = s.address().port; s.close(() => resolve(p)); }); }); }

// "desk live proof": the first three characters, then holds until release(); anything else: a short answer at once
function startMockModel() {
  const gate = { held: null, release() { const r = gate.held; gate.held = null; if (r) r(); } };
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      if (req.url.indexOf('/models') >= 0) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ data: [{ id: 'test/model', context_length: 8000, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] }] }));
      }
      if (req.url.indexOf('/chat/completions') < 0) { res.writeHead(404); return res.end(); }
      let body = '';
      req.on('data', d => { body += d; });
      req.on('end', async () => {
        let parsed = {}; try { parsed = JSON.parse(body); } catch (_) {}
        const msgs = parsed.messages || [];
        const lastUser = [...msgs].reverse().find(m => m && m.role === 'user');
        const text = lastUser ? userWords(lastUser) : '';
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        const say = async (answer, hold) => {
          res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: answer.slice(0, 3) } }] }) + '\n\n');
          if (hold) await new Promise(r => { gate.held = r; });
          res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: answer.slice(3) } }] }) + '\n\n');
          res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 } }) + '\n\n');
          res.end('data: [DONE]\n\n');
        };
        if (/desk live proof/i.test(text)) return say('DESK_LIVE_REPLY', true);
        if (/phone push control/i.test(text)) return say('PHONE_CONTROL_DONE');
        return say('QUIET_OK');
      });
    });
    server.listen(0, HOST, () => resolve({ server, gate, base: 'http://' + HOST + ':' + server.address().port + '/api/v1' }));
  });
}

// a stand-in push service: every push the station tries is one connection here (the TLS hello never completes, so the
// push itself fails, which is fine: what is counted is that the station TRIED)
function startPushCounter() {
  const hits = [];
  const server = net.createServer(sock => { hits.push(Date.now()); sock.destroy(); });
  return new Promise(resolve => server.listen(0, HOST, () => resolve({ server, hits, port: server.address().port })));
}

(async () => {
  const llm = await startMockModel();
  const push = await startPushCounter();
  const lanPort = await freePort();
  const fx = new SidecarFixture({ prefix: 'sn-remote-desk-live-', timeoutMs: 20000, env: {
    SKYNET_OPENROUTER_BASE: llm.base, STARNET_OPENROUTER_BASE: llm.base,
    SKYNET_OPENROUTER_KEY: 'sk-or-v1-remote-fake', STARNET_OPENROUTER_KEY: 'sk-or-v1-remote-fake',
    SKYNET_DEFAULT_MODEL: 'test/model', STARNET_DEFAULT_MODEL: 'test/model',
    STARNET_REMOTE_PORT: String(lanPort), STARNET_REMOTE_LAN: '1', STARNET_REMOTE_RELAY: 'off',
    STARNET_REMOTE_PUSH_HOSTS: '127.0.0.1'
  } });
  const lan = 'http://' + HOST + ':' + lanPort;
  const clients = [];
  // a desk run, read the way a script reads /api/run (this response IS the run's stream): its NDJSON lines, and its run id
  async function deskRun(fields) {
    const r = await fx.request('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(60000),
      body: JSON.stringify(Object.assign({ key: 'sk-or-v1-remote-fake', model: 'test/model', agentId: 'forge', isTask: false }, fields)) });
    A.eq(r.status, 200, 'the desk run was accepted: ' + JSON.stringify(fields).slice(0, 80));
    const lines = [];
    const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
    for (;;) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value, { stream: true }); let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue; try { lines.push(JSON.parse(line)); } catch (_) {} } }
    const start = lines.find(l => l.name === 'agent.run.start');
    return { lines, runId: start && start.payload.runId };
  }
  async function pairPhone(name) {
    const pr = await fx.deskJson('POST', '/api/remote/pair', { name });
    A.eq(pr.status, 200, name + ': pairing code issued');
    const key = await Phone.makeDeviceKey();
    const paired = await Phone.pair({ base: lan, pairingId: pr.body.pairingId, secret: pr.body.secret, name, key });
    A.eq((await fx.deskJson('POST', '/api/remote/activate', { deviceId: paired.deviceId })).status, 200, name + ': approved at the desk');
    return { deviceId: paired.deviceId, stationPub: pr.body.stationPub, key };
  }
  // one sealed session per phone: opened by a call first, THEN its event stream on that same session (as the phone app does)
  async function openPhone(dev, label) {
    const client = Phone.connect({ base: lan, deviceId: dev.deviceId, stationPub: dev.stationPub, key: dev.key });
    const events = [];
    client.onEvent(e => events.push(e));
    clients.push(client);
    A.eq((await client.call('status')).ok, true, label + ' has a session');
    return { client, events, listening: client.listen() };
  }
  const liveSinks = async () => (await fx.json('GET', '/api/remote')).body.connected.filter(c => c.live).length;
  const ofRun = (events, runId) => events.filter(e => e && e.runId === runId);
  const assembled = (events, runId) => {
    let text = '';
    for (const e of ofRun(events, runId)) {
      if (e.type === 'run.text') text = e.text;
      else if (e.type === 'run.delta' && text.length === e.at) text += e.add;
    }
    return text;
  };
  try {
    await fx.start();
    A.eq((await fx.json('POST', '/api/roster', { agents: [{ agentId: 'forge', name: 'FORGE', system: 'You are FORGE, a builder.', model: 'test/model' }] })).status, 200, 'roster saved');
    const saved = await fx.json('POST', '/api/save', { schema: 'starnet.save', version: 6, agent: { id: 'agent', name: 'ULTRON', createdAt: 1 }, workstreams: [
      { id: 'ws_live', title: 'Live both ways', agentId: 'forge', conversationMode: 'direct', lane: 'active', kind: 'chat', archived: false, lastActiveAt: Date.now() - 5000, history: [] },
      { id: 'ws_group', title: 'Group', agentId: 'forge', conversationMode: 'group', lane: 'active', kind: 'chat', archived: false, lastActiveAt: Date.now() - 6000, history: [] },
      { id: 'ws_old', title: 'Old', agentId: 'forge', conversationMode: 'direct', lane: 'active', kind: 'chat', archived: true, lastActiveAt: Date.now() - 7000, history: [] }
    ] });
    A.ok(saved.status === 200 && saved.body && saved.body.ok !== false, 'desk sessions saved');
    A.eq((await fx.deskJson('POST', '/api/remote/enable', { on: true })).body.enabled, true, 'Remote switched on');

    const devA = await pairPhone('Phone A');
    const devB = await pairPhone('Phone B');
    const a = await openPhone(devA, 'phone A'), b = await openPhone(devB, 'phone B');
    await waitUntil(async () => (await liveSinks()) >= 2, 8000, 'both phones listening');

    // phone A turns notifications on, pointed at the counting stand-in
    const crypto = require('crypto');
    const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
    const sub = { endpoint: 'https://127.0.0.1:' + push.port + '/push/a', keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } };
    A.eq((await a.client.call('pushOn', sub)).ok, true, 'phone A subscribes to notifications');

    // CONTROL: a run the phone started does push when it ends (so "no push" below is a real observation)
    const ctl = await a.client.call('send', { agentId: 'forge', streamId: 'ws_live', text: 'phone push control' });
    A.eq(ctl.ok, true, 'control: phone A starts a run');
    await waitUntil(() => a.events.some(e => e.type === 'run.ended' && e.runId === ctl.data.runId), 20000, 'control run end on phone A');
    await waitUntil(() => push.hits.length >= 1, 8000, 'control push attempt');
    A.ok(push.hits.length >= 1, 'control: a phone run\'s end pushes a notification (' + push.hits.length + ')');
    A.eq(ofRun(b.events, ctl.data.runId).filter(e => e.type === 'run.started').length, 1, 'control: a phone run already reaches every paired phone (phone B saw it start)');
    await sleep(800);
    const pushesBefore = push.hits.length;

    // 1-3. a desk run in the shared conversation, watched by phone A (and, from mid-run, a second session of phone A)
    const desk = deskRun({ streamId: 'ws_live', messages: [{ role: 'user', content: 'desk live proof' }] });
    await waitUntil(() => !!llm.gate.held, 20000, 'the model holding the desk reply');
    let deskRunId = null;
    await waitUntil(() => { const s = a.events.find(e => e.type === 'run.started' && e.streamId === 'ws_live' && e.runId !== ctl.data.runId); deskRunId = s && s.runId; return !!deskRunId; }, 8000, 'run.started for the desk run on phone A');
    await waitUntil(() => assembled(a.events, deskRunId) === 'DES', 5000, 'the partial reply on phone A while the desk run is still writing');
    A.ok(!ofRun(a.events, deskRunId).some(e => e.type === 'run.ended'), 'the phone has the reply so far while the run is still going (live, not at the end)');
    // revoke phone B before the reply goes on: a revoked phone gets nothing more
    A.eq((await fx.json('POST', '/api/remote/revoke', { deviceId: devB.deviceId })).status, 200, 'phone B revoked');
    const bSeen = ofRun(b.events, deskRunId).length;
    // a second session of phone A opens mid-run (an app reopened, a network change)
    const a2 = await openPhone(devA, 'phone A (a second session, opened mid-run)');
    await waitUntil(async () => (await liveSinks()) >= 2, 8000, 'phone A second session listening');
    llm.gate.release();
    const deskDone = await desk;
    A.eq(deskDone.runId, deskRunId, 'the frames on the phone carry the desk run\'s own id');
    await waitUntil(() => ofRun(a.events, deskRunId).some(e => e.type === 'run.ended') && ofRun(a2.events, deskRunId).some(e => e.type === 'run.ended'), 8000, 'run.ended on both phone A sessions');
    await sleep(1500);   // anything late (a second end, a push) has had time to arrive

    const aRun = ofRun(a.events, deskRunId), a2Run = ofRun(a2.events, deskRunId);
    const started = aRun.filter(e => e.type === 'run.started');
    A.eq(started.length, 1, 'exactly one run.started for the desk run');
    A.eq([started[0].agentId, started[0].streamId, started[0].source], ['forge', 'ws_live', 'desk'], 'naming its agent, its conversation and where it was started');
    A.eq(assembled(a.events, deskRunId), 'DESK_LIVE_REPLY', 'the reply the phone assembled is the whole reply');
    const ends = aRun.filter(e => e.type === 'run.ended');
    A.eq(ends.length, 1, 'exactly one run.ended for the desk run');
    A.eq([ends[0].streamId, ends[0].agentId, ends[0].outcome, ends[0].error, ends[0].tone], ['ws_live', 'forge', 'succeeded', null, 'ok'], 'the end carries the conversation, the agent and the typed outcome');
    A.eq(a2Run.filter(e => e.type === 'run.started').length, 0, 'a session opened mid-run gets no replay of a frame it missed');
    A.eq(a2Run.filter(e => e.type === 'run.ended').length, 1, 'and exactly one end');
    A.eq(ofRun(b.events, deskRunId).length, bSeen, 'a revoked phone gets nothing more of the run');
    A.eq(push.hits.length, pushesBefore, 'NO notification for a desk run (' + (push.hits.length - pushesBefore) + ' push attempts)');
    A.ok(deskDone.lines.some(l => l.name === 'agent.run.end' && l.payload.runId === deskRunId) && deskDone.lines.some(l => l.name === 'agent.token'), 'the desk page still gets the run on its own stream');
    const th = await a.client.call('thread', { streamId: 'ws_live' });
    A.eq(th.data.filter(t => t.role === 'assistant' && /DESK_LIVE_REPLY/.test(t.content)).length, 1, 'the phone thread holds the desk reply once');

    // 4. never outside the conversations a phone lists
    const quiet = [];
    for (const fields of [{ streamId: 'ws_group' }, { streamId: 'ws_old' }, { streamId: 'cron-nightly' }, {}, { streamId: 'ws_live', internal: true }]) {
      const r = await deskRun(Object.assign({ messages: [{ role: 'user', content: 'quiet run' }] }, fields));
      A.ok(!!r.runId && r.lines.some(l => l.name === 'agent.run.end'), 'the desk run ran: ' + JSON.stringify(fields));
      quiet.push(r.runId);
    }
    await sleep(800);
    for (const [i, label] of ['a group chat', 'an archived session', 'a background lane', 'a run outside any conversation', 'internal self-talk'].entries()) {
      A.eq(ofRun(a.events, quiet[i]).length + ofRun(a2.events, quiet[i]).length, 0, 'no frames to a phone for ' + label);
    }
    A.eq(push.hits.length, pushesBefore, 'and still no notification');

    // 6. Send with a picture uploads first: a stop pressed meanwhile holds the message
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), cut = 30;
    const picture = async (upload, between) => {
      const part = (n, bytes, last) => a.client.call('attach', { agentId: 'forge', upload, part: n, data: bytes.toString('base64'), last, name: 'late.png', mime: 'image/png' });
      A.eq((await part(0, png.subarray(0, cut), false)).ok, true, 'the first part of the picture arrives');
      if (between) await between();
      const r = await part(1, png.subarray(cut), true);
      A.eq(r.ok, true, 'and the rest: ' + JSON.stringify(r));
      return a.client.call('send', { agentId: 'forge', streamId: 'ws_live', text: 'look at this', attachments: [r.data.path] });
    };
    const starts = () => a.events.filter(e => e.type === 'run.started').length, before = starts();
    const held = await picture('uplate1', async () => A.eq((await fx.json('POST', '/api/halt', {})).status, 200, 'E-STOP at the desk'));
    await sleep(1500);
    A.ok(!held.ok && /E-STOP was pressed while your picture was on its way/.test(held.error || ''), 'the phone is told nothing was sent: ' + JSON.stringify(held));
    A.eq(starts(), before, 'and no agent started after the stop');
    const again = await picture('uplate2');
    A.eq(again.ok, true, 'sent again by hand it goes: ' + JSON.stringify(again));
    await waitUntil(() => a.events.some(e => e.type === 'run.ended' && e.runId === again.data.runId), 20000, 'the run sent after the stop');
  } catch (e) {
    A.ok(false, 'threw: ' + (e && e.stack || e) + '\n--- sidecar output tail ---\n' + String(fx.output ? fx.output() : '').slice(-3000));
  } finally {
    for (const c of clients) { try { c.close(); } catch (_) {} }
    llm.gate.release();
    await fx.dispose();
    llm.server.close();
    push.server.close();
  }
  A.report('remote desk live');
})();
