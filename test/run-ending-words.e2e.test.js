/* node test/run-ending-words.e2e.test.js: HOW A RUN ENDED IS SAID THE SAME WAY WHEREVER IT WAS STARTED (0.17.0 release hold, reread 12-23).
   A booted sidecar, a stand-in model that can stop in the middle of a reply, the real phone client and the real `starnet` command.
     1. a phone's run that was stopped, or failed, ends on the station's own line, on the desk and on the phone, before and after a restart
     2. a Stop pressed before the page knows its run's id is a stop: never "this page closed". A page that did go away still says so
     3. the same Stop in a terminal, on a run that has not begun: the station is asked to stop it by its id, and its chat says how it ended
     4. a phone's run StarNet was killed under says so too */
'use strict';
const A = require('./_assert.js');
const http = require('node:http'), net = require('node:net'), path = require('node:path'), { spawn } = require('node:child_process');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const Phone = require('../relay/app/phone-client.js');
const HOST = '127.0.0.1', sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, HOST, () => { const p = s.address().port; s.close(() => ok(p)); }); });
const until = async (fn, what) => { const end = Date.now() + 25000; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(40); } throw new Error('timed out waiting for ' + what); };
const listen = s => new Promise(ok => s.listen(0, HOST, () => ok(s.address().port)));
const HALF = 'First half,', CLOSED = '■ the run ended when this page closed, reloaded or reconnected before it finished';

(async () => {
  const held = [];
  const model = http.createServer((req, res) => {
    if (/\/models/.test(req.url)) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'test/model', context_length: 8000, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] }] })); }
    let body = ''; req.on('data', d => { body += d; }); req.on('end', () => {
      const said = JSON.parse(body).messages.filter(m => m.role === 'user').map(m => String(m.content)).pop() || '';
      if (/REFUSE/.test(said)) { res.writeHead(400, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ error: { message: 'this request is not one we take' } })); }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (/HANG/.test(said)) { res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: HALF } }] }) + '\n\n'); held.push(res); return; }
      res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'ALL_DONE' } }] }) + '\n\n');
      res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 } }) + '\n\n'); res.end('data: [DONE]\n\n');
    });
  });
  const base = 'http://' + HOST + ':' + await listen(model) + '/api/v1', lanPort = await freePort(), key = ['sk', 'or', 'v1', 'ending', 'words', 'fake'].join('-');
  const fx = new SidecarFixture({ prefix: 'sn-ending-', timeoutMs: 20000, env: { SKYNET_OPENROUTER_BASE: base, STARNET_OPENROUTER_BASE: base, SKYNET_OPENROUTER_KEY: key, STARNET_OPENROUTER_KEY: key,
    SKYNET_DEFAULT_MODEL: 'test/model', STARNET_DEFAULT_MODEL: 'test/model', STARNET_REMOTE_PORT: String(lanPort), STARNET_REMOTE_LAN: '1', STARNET_REMOTE_RELAY: 'off' } });
  let phone = null, proxy = null; const streams = [];
  try {
    await fx.start();
    await fx.json('POST', '/api/roster', { agents: [{ agentId: 'forge', name: 'FORGE', system: 'You are FORGE.', model: 'test/model' }] });
    const chats = ['stopped', 'failed', 'fine', 'killed'].map(n => ({ id: 'ws_' + n, title: n, agentId: 'forge', conversationMode: 'direct', createdAt: 1, lastActiveAt: 1, history: [] }));
    await fx.json('POST', '/api/save', { schema: 'starnet.save', version: 6, agent: { id: 'agent', name: 'ULTRON', createdAt: 1 }, workstreams: chats });
    const desk = async id => (await fx.json('GET', '/api/transcript?stream=' + id + '&limit=200')).body.turns.map(t => t.content);
    const run = async runId => ((await fx.json('GET', '/api/runs?agent=*&limit=50')).body.runs || []).find(r => r.runId === runId && r.reason);

    // 1
    await fx.deskJson('POST', '/api/remote/enable', { on: true });
    const pr = await fx.deskJson('POST', '/api/remote/pair', { name: 'Test phone' }), blob = JSON.parse(Buffer.from(pr.body.pairBlob, 'base64url').toString('utf8'));
    const deviceKey = await Phone.makeDeviceKey(), lan = 'http://' + HOST + ':' + lanPort, paired = await Phone.pair({ base: lan, pairingId: blob.p, code: blob.c, name: 'Test phone', key: deviceKey });
    await fx.deskJson('POST', '/api/remote/activate', { deviceId: paired.deviceId });
    const connect = () => Phone.connect({ base: lan, deviceId: paired.deviceId, stationPub: pr.body.stationPub, key: deviceKey });
    phone = connect();
    const thread = async id => { const r = await phone.call('thread', { streamId: id }); return r.data.map(t => (t.line ? t.line + ': ' : '') + t.content); };
    const send = async (id, text) => { const r = await phone.call('send', { agentId: 'forge', streamId: id, text }); A.eq(r.ok, true, 'the phone sends: ' + JSON.stringify(r)); return r.data.runId; };
    const a = await send('ws_stopped', 'HANG paint it'); await until(() => held.length, 'the first half of the reply'); await sleep(300);
    A.eq((await phone.call('stop', { runId: a })).ok, true, 'the phone stops it');
    const b = await send('ws_failed', 'REFUSE this'), c = await send('ws_fine', 'just do it');
    for (const id of [a, b, c]) await until(() => run(id), 'the record of ' + id);
    const STOPPED = '⏹ stopped before it finished', FAILED = '✕ it hit an error before it finished';
    for (const when of ['at once', 'after a restart']) {
      A.eq([await desk('ws_stopped'), await thread('ws_stopped')], [['HANG paint it', HALF, STOPPED], ['HANG paint it', HALF, 'ended: ' + STOPPED]], when + ': a reply stopped on the phone says so on both');
      A.eq([await desk('ws_failed'), await thread('ws_failed')], [['REFUSE this', FAILED], ['REFUSE this', 'ended: ' + FAILED]], when + ': one that failed says so on both');
      A.eq([await desk('ws_fine'), await thread('ws_fine')], [['just do it', 'ALL_DONE'], ['just do it', 'ALL_DONE']], when + ': one that finished has nothing under it');
      if (when === 'at once') { phone.close(); await fx.restart(); phone = connect(); }
    }

    // 2
    const open = async () => { const s = { ac: new AbortController(), id: '', text: '' }; streams.push(s); const res = await fx.request('/api/run/stream', { signal: s.ac.signal }), rd = res.body.getReader();
      (async () => { try { for (;;) { const { value, done } = await rd.read(); if (done) return; s.text += Buffer.from(value).toString('utf8'); const m = /"stream":"ready","id":"([^"]+)"/.exec(s.text); if (m) s.id = m[1]; } } catch (_) { /* let go */ } })();
      await until(() => s.id, 'the page\'s stream'); return s; };
    const body = (streamId, stream) => Object.assign({ model: 'test/model', provider: 'openrouter', agentId: 'agent', streamId, isTask: true, messages: [{ role: 'user', content: 'HANG write it' }] }, stream && { stream });
    for (const [id, stop, line] of [['ws_early', true, []], ['ws_gone', undefined, [CLOSED]]]) {
      const s = await open(), k = id + '_key_1', went = await fx.json('POST', '/api/run', body(id, { id: s.id, key: k }));
      await fx.json('POST', '/api/run/stream/withdraw', { stream: s.id, key: k, stop });
      const rec = await until(() => run(went.body.runId), 'the record of ' + id);
      A.eq([rec.reason, !!rec.pageClosed, (await desk(id)).filter(t => /■/.test(t))], ['cancelled', !stop, line], id + (stop ? ': a Stop before the run had an id is never told as a page that closed' : ': a page that let go says so'));
    }

    // 3: the terminal, behind a door that holds the run's lines back: to the terminal the run has not begun
    const asked = [];
    proxy = http.createServer((req, res) => {
      const up = http.request({ host: HOST, port: fx.port, method: req.method, path: req.url, headers: Object.assign({}, req.headers, { host: HOST + ':' + fx.port }, req.headers.origin ? { origin: fx.baseUrl } : {}) }, r => {
        res.writeHead(r.statusCode, r.headers); if (/^\/api\/run$/.test(req.url)) { res.flushHeaders(); r.resume(); return; } r.pipe(res);
      });
      up.on('error', () => res.destroy()); res.on('close', () => up.destroy());
      let raw = ''; req.on('data', d => { raw += d; up.write(d); }); req.on('end', () => { if (/^\/api\/cancel/.test(req.url)) asked.push(JSON.parse(raw).runId); up.end(); });
    });
    const port = await listen(proxy), prof = fx.profile || fx.workspace;
    const out = await new Promise(ok => { let said = ''; const child = spawn(process.execPath, [path.join(__dirname, '..', 'bin', 'starnet.js'), '-p', 'HANG in the terminal', '--port', String(port), '--timeout', '3', '--json'],
      { env: Object.assign({}, process.env, { APPDATA: prof, LOCALAPPDATA: prof, XDG_DATA_HOME: prof, STARNET_PORT: '', SKYNET_PORT: '', STARNET_WORKSPACES: '', SKYNET_WORKSPACES: '', STARNET_TOKEN: fx.token, STARNET_API_TOKEN: fx.token }), stdio: ['ignore', 'pipe', 'pipe'] });
      child.stdout.on('data', d => { said += d; }); child.stderr.on('data', d => { said += d; }); child.on('exit', code => ok({ code, said })); });
    const mine = await until(async () => ((await fx.json('GET', '/api/runs?agent=*&limit=50')).body.runs || []).find(r => /in the terminal/.test(r.title || '') && r.reason), 'the terminal run\'s record: ' + JSON.stringify(out));
    A.eq([asked, mine.reason, !!mine.pageClosed], [[mine.runId], 'cancelled', false], 'a run stopped in the terminal before it began is stopped by its id: ' + JSON.stringify(out).slice(0, 600));
    A.eq((await desk(mine.streamId)).slice(-1), [STOPPED], 'and its chat says how it ended');
    const seen = held.length, pipe = http.request({ host: HOST, port: fx.port, method: 'POST', path: '/api/run', headers: { 'Content-Type': 'application/json', 'X-StarNet-Token': fx.token, origin: fx.baseUrl } }); pipe.on('error', () => {}); pipe.on('response', r => r.resume());
    pipe.end(JSON.stringify(Object.assign(body('cli-shut'), { client: 'terminal' }))); await until(() => held.length > seen, 'the reply in the terminal'); await sleep(300); pipe.destroy();
    await until(async () => (await desk('cli-shut')).some(t => /■/.test(t)), 'the line of a closed terminal');
    A.eq((await desk('cli-shut')).slice(-1), ['■ the run ended when its terminal closed or lost the connection before it finished'], 'a terminal that closed is not called a page');

    // 4: StarNet itself is killed under a phone's run
    const before = held.length, k = await send('ws_killed', 'HANG for ever'); await until(() => held.length > before, 'the reply on the phone'); phone.close(); await fx.crash(); await fx.start(); phone = connect();
    await until(() => run(k), 'the record of the killed run');
    const LOST = '⚠ StarNet stopped before it finished';
    A.eq([(await desk('ws_killed')).slice(-1), (await thread('ws_killed')).slice(-1)], [[LOST], ['ended: ' + LOST]], 'a phone\'s run StarNet died under says so on both');
  } catch (e) { A.ok(false, 'threw: ' + (e && e.stack || e)); } finally {
    try { if (phone) phone.close(); } catch (_) { /* already closed */ }
    for (const s of streams) s.ac.abort();
    if (proxy) { proxy.closeAllConnections(); proxy.close(); }
    await fx.dispose(); for (const r of held) r.destroy(); model.closeAllConnections(); model.close();
  }
  A.report('run-ending-words.e2e');
  process.exit(process.exitCode || 0);
})();
