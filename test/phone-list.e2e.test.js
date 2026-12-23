/* node test/phone-list.e2e.test.js: A PHONE AND A REAL STATION AGREE ON EVERY CHAT (0.17.0 review, 12-23).
   A booted sidecar with 120 saved chats, a stand-in model and the WebCrypto phone client over the LAN door on this computer.
     1. every chat is in the list with its own last line, before and after a restart
     2. a task, a note its run read, then the desk's /undo, the note left in the save (what 0.16 leaves): the list and the chat show neither
     3. a chat whose save names a row the station does not hold opens, and a message from the phone runs in it
     4. a group chat, an archived chat and a helper's chat are not opened and nothing runs in them */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs'), http = require('node:http'), net = require('node:net'), path = require('node:path');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const Phone = require('../relay/app/phone-client.js');
const HistoryRef = require('../frontend/app/historyref.js');
const { makeSegmentedTranscriptIo } = require('../sidecar/transcript-history.js');
const { makeTranscriptStore } = require('../sidecar/transcriptstore.js');
const HOST = '127.0.0.1', T0 = Date.UTC(2026, 11, 20), sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, HOST, () => { const p = s.address().port; s.close(() => ok(p)); }); });
const until = async (fn, what) => { const end = Date.now() + 25000; while (Date.now() < end) { if (await fn()) return; await sleep(50); } throw new Error('timed out waiting for ' + what); };

(async () => {
  const asked = [];
  const model = http.createServer((req, res) => {
    if (/\/models/.test(req.url)) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'test/model', context_length: 8000, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] }] })); }
    let body = ''; req.on('data', d => { body += d; }); req.on('end', () => {
      asked.push(body); res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'PHONE_ANSWER' } }] }) + '\n\n');
      res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 } }) + '\n\n'); res.end('data: [DONE]\n\n');
    });
  });
  await new Promise(ok => model.listen(0, HOST, ok));
  const base = 'http://' + HOST + ':' + model.address().port + '/api/v1', lanPort = await freePort(), key = ['sk', 'or', 'v1', 'phone', 'list', 'fake'].join('-');
  const fx = new SidecarFixture({ prefix: 'sn-phone-list-', timeoutMs: 20000, env: { SKYNET_OPENROUTER_BASE: base, STARNET_OPENROUTER_BASE: base, SKYNET_OPENROUTER_KEY: key, STARNET_OPENROUTER_KEY: key,
    SKYNET_DEFAULT_MODEL: 'test/model', STARNET_DEFAULT_MODEL: 'test/model', STARNET_REMOTE_PORT: String(lanPort), STARNET_REMOTE_LAN: '1', STARNET_REMOTE_RELAY: 'off' } });
  // the station's own record, written as a station writes it
  const io = makeSegmentedTranscriptIo({ fs, path, root: path.join(fx.workspace, 'transcript-history-v2') }), store = makeTranscriptStore({ io, clock: { now: () => T0 + 9e6 } });
  const write = (streamId, n, role, content, more) => store.appendStrict(Object.assign({ streamId, agentId: 'forge', sourceRunId: 'run-' + streamId + '-' + n, turnId: 'turn_' + streamId + '_00' + n, kind: 'turn', role, content, ts: T0 + n * 60000 + (role === 'user' ? 0 : 1000) }, more));
  const turn = (streamId, n, q, a) => [write(streamId, n, 'user', q, { directive: true }), write(streamId, n, 'assistant', a)];
  const pack = (id, rows) => HistoryRef.pack(rows, { streamId: id, seal: new Map(store.view('display', id, { limit: 200 }).map(r => [HistoryRef.keyOf(id, r.rowId), HistoryRef.snapshotOf(r)])) });
  const chat = (id, history, more) => Object.assign({ id, title: 'Chat ' + id, agentId: 'forge', conversationMode: 'direct', createdAt: T0, lastActiveAt: T0, history }, more);
  const saved = [];
  for (let i = 0; i < 120; i++) saved.push(chat('ws_' + i, pack('ws_' + i, turn('ws_' + i, 1, 'question ' + i, 'answer ' + i)), { lastActiveAt: T0 + i }));
  const kept = turn('ws_undo', 1, 'plan the week', 'planned'), gone = turn('ws_undo', 2, 'UNDONE paint the shed', 'UNDONE painted');
  const note = { role: 'system', sys: true, steerEcho: true, content: '[steering] UNDONE make it blue', sourceRunId: gone[0].sourceRunId, ts: T0 + 120500 };
  const damaged = turn('ws_bad', 1, 'the budget', 'is 40');
  saved.push(chat('ws_undo', [...kept, ...gone, note]), chat('ws_bad', [damaged[0], { role: 'user', content: 'DAMAGED_ROW', rowId: 99999999, ts: T0 + 60500 }, damaged[1]]));
  const hidden = [['ws_group', { conversationMode: 'group', participants: ['forge', 'agent'] }], ['ws_archived', { archived: true }], ['ws_worker', { worker: true }]];
  for (const [id, more] of hidden) saved.push(chat(id, turn(id, 1, 'HIDDEN ' + id, 'x'), more));
  io.close();
  const save = rows => fx.json('POST', '/api/save', { schema: 'starnet.save', version: 6, agent: { id: 'agent', name: 'ULTRON', createdAt: 1 }, workstreams: rows });
  let phone = null;
  try {
    await fx.start();
    await fx.json('POST', '/api/roster', { agents: [{ agentId: 'forge', name: 'FORGE', system: 'You are FORGE.', model: 'test/model' }] });
    const put = await save(saved); A.ok(put.status === 200 && put.body.ok, 'the station holds the saved chats: ' + JSON.stringify(put.body).slice(0, 200));
    await fx.deskJson('POST', '/api/remote/enable', { on: true });
    const pr = await fx.deskJson('POST', '/api/remote/pair', { name: 'Test phone' }), blob = JSON.parse(Buffer.from(pr.body.pairBlob, 'base64url').toString('utf8'));
    const deviceKey = await Phone.makeDeviceKey(), lan = 'http://' + HOST + ':' + lanPort, paired = await Phone.pair({ base: lan, pairingId: blob.p, code: blob.c, name: 'Test phone', key: deviceKey });
    await fx.deskJson('POST', '/api/remote/activate', { deviceId: paired.deviceId });
    const connect = () => Phone.connect({ base: lan, deviceId: paired.deviceId, stationPub: pr.body.stationPub, key: deviceKey });
    phone = connect();
    const list = async () => { const r = await phone.call('threads', { limit: 300 }); if (!r.ok) throw new Error(JSON.stringify(r)); return new Map(r.data.map(t => [t.streamId, t.preview])); };
    const words = async id => { const r = await phone.call('thread', { streamId: id }); return r.ok ? r.data.map(t => t.content) : r.error; };
    const blank = m => Array.from({ length: 120 }, (_, i) => 'ws_' + i).filter(id => m.get(id) !== 'question ' + id.slice(3));

    // 1
    const first = await list();
    A.eq(blank(first), [], 'all 120 chats are listed, each with its own last line');
    A.eq(hidden.filter(([id]) => first.has(id)), [], 'and none the desk keeps to itself');
    // 2
    A.eq(first.get('ws_undo'), 'UNDONE make it blue', 'before the undo the list quotes the note');
    const undo = await fx.json('POST', '/api/turn-identity/retract', { streamId: 'ws_undo', turnId: gone[0].turnId });
    A.eq(undo.status, 200, 'the desk undoes that turn: ' + JSON.stringify(undo.body).slice(0, 200));
    A.eq([(await list()).get('ws_undo'), await words('ws_undo')], ['plan the week', ['plan the week', 'planned']], 'the save still holding all of it, the list and the chat show the turn before');
    await save(saved.map(w => (w.id === 'ws_undo' ? Object.assign({}, w, { history: [...kept, note] }) : w)));
    A.eq([(await list()).get('ws_undo'), await words('ws_undo')], ['plan the week', ['plan the week', 'planned']], 'and the same with only the note left in it, as 0.16 leaves it');
    // 3
    const check = await fx.json('POST', '/api/turn-identity/retractions', { streamId: 'ws_bad', rowIds: [damaged[0].rowId, 99999999] });
    A.eq([check.status, check.body.retracted, check.body.unproved], [200, [], [99999999]], 'the station answers for the rows it holds and names the one it does not');
    A.eq(await words('ws_bad'), ['the budget', 'is 40'], 'the chat with a damaged row opens');
    const sent = await phone.call('send', { agentId: 'forge', streamId: 'ws_bad', text: 'and what is left?' });
    A.eq(sent.ok, true, 'a message goes into it: ' + JSON.stringify(sent));
    await until(async () => (await words('ws_bad')).includes('PHONE_ANSWER'), 'the answer in that chat');
    A.eq([asked.length, /is 40/.test(asked[0]), /DAMAGED_ROW/.test(asked.join())], [1, true, false], 'the model was asked once, with the chat and without the damaged row');
    A.eq((await list()).get('ws_bad'), 'and what is left?', 'and the list has the new line');
    // 4
    for (const [id] of hidden) {
      const no = await phone.call('send', { agentId: 'forge', streamId: id, text: 'hello' });
      A.eq([await words(id), no.ok, no.error], ['This chat cannot be opened from the phone. Open it on your computer.', false, 'This chat cannot be opened from the phone. Open it on your computer. Nothing was sent'], id + ' is neither opened nor sent to');
    }
    A.eq(asked.length, 1, 'and nothing ran there');
    // after a restart nothing is remembered, and the list is the same
    phone.close(); await fx.restart(); phone = connect();
    const again = await list();
    A.eq([blank(again), again.get('ws_undo'), again.get('ws_bad'), hidden.filter(([id]) => again.has(id))], [[], 'plan the week', 'and what is left?', []], 'after a restart the list is the same');
  } catch (e) { A.ok(false, 'threw: ' + (e && e.stack || e)); } finally {
    try { if (phone) phone.close(); } catch (_) { /* already closed */ }
    await fx.dispose(); model.closeAllConnections(); model.close();
  }
  A.report('phone-list.e2e');
  process.exit(process.exitCode || 0);
})();
