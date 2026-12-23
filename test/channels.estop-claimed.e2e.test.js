'use strict';
/* E-STOP AND A MESSAGE WHOSE RUN HAS NOT BEGUN, on a real station (0.17.0 release hold 26b; 2026-12-23): the real sidecar, a stand-in
   Telegram Bot API and a stand-in model on this computer.
     1. a Telegram text is held 350 ms so quick messages can be joined; the stop comes inside that wait
     2. an album's parts are collected for 800 ms; the stop comes inside that wait
     3. a joined message is put back to wait for an update, and the line that says so is still being sent; the stop comes then
     4. a message typed in StarNet is still on its way in when the stop comes
   In each the message never reaches the model, not even later, and the chat is told once. */
const A = require('./_assert.js');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');

const HOST = '127.0.0.1', OWNER = 99;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms, what) { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(10); } throw new Error('timed out waiting for ' + what); }
const jsonOf = req => new Promise(r => { let b = ''; req.on('data', d => { b += d; }); req.on('end', () => { try { r(JSON.parse(b || '{}')); } catch (_) { r({}); } }); });
const GONE = (...t) => '⏹ E-STOP was pressed in the station, so what was waiting here will not run: ' + t.join('; ') + '. Send ' + (t.length > 1 ? 'them' : 'it') + ' again if you still want ' + (t.length > 1 ? 'them' : 'it') + '.';

function model() {
  const asked = [];
  return new Promise(done => {
    const server = http.createServer(async (req, res) => {
      if (req.url.indexOf('/models') >= 0) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'test/model', context_length: 8000, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] }] })); }
      const body = await jsonOf(req), said = JSON.stringify(body.messages || []);
      asked.push(said);
      if (said.indexOf('HOLD-ME') >= 0) return req.socket.once('close', () => {});   // works until it is stopped
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'MODEL ANSWER' } }] }) + '\n\n');
      res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 } }) + '\n\n');
      res.end('data: [DONE]\n\n');
    });
    server.listen(0, HOST, () => done({ server, base: 'http://' + HOST + ':' + server.address().port + '/api/v1', heard: text => asked.some(a => a.indexOf(text) >= 0) }));
  });
}
// an update stays with the platform until a later getUpdates confirms it: `taken` is the station's own word that it has the message
function telegram() {
  const sends = [], waiters = [], log = [];
  let id = 1000, mid = 2000, taken = 0, holdSends = null;
  const answer = (res, result) => { try { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: true, result })); } catch (_) {} };
  const flush = () => { for (const w of waiters.splice(0)) { const due = log.filter(u => u.update_id >= w.offset); if (due.length) answer(w.res, due); else waiters.push(w); } };
  const api = { sends, taken: () => taken, holdSends: () => { let go; holdSends = new Promise(r => { go = r; }); return () => { holdSends = null; go(); }; },
    push(...messages) { for (const m of messages) log.push({ update_id: ++id, message: Object.assign({ message_id: ++mid, date: Math.floor(Date.now() / 1000), chat: { id: OWNER, type: 'private' }, from: { id: OWNER, is_bot: false, first_name: 'Owner' } }, m) }); flush(); return id; },
    to: from => sends.slice(from || 0).map(s => String(s.text || '')) };
  return new Promise(done => {
    const server = http.createServer(async (req, res) => {
      const method = String(req.url || '').split('/').pop(), body = await jsonOf(req);
      if (method === 'getUpdates') {
        if (body.offset === -1) return answer(res, []);
        const offset = Number(body.offset) || 0; if (offset) taken = Math.max(taken, offset - 1);
        waiters.push({ res, offset }); return flush();
      }
      if (method === 'sendMessage') { sends.push(body); if (holdSends) await holdSends; return answer(res, { message_id: ++mid }); }
      if (method === 'getMe') return answer(res, { id: 1, is_bot: true, username: 'halcyonbot', first_name: 'Halcyon' });
      return answer(res, method === 'getFile' ? { file_id: 'f', file_path: 'x.jpg' } : true);
    });
    server.listen(0, HOST, () => done(Object.assign(api, { server, base: 'http://' + HOST + ':' + server.address().port, close() { for (const w of waiters.splice(0)) answer(w.res, []); server.close(() => {}); server.closeAllConnections(); } })));
  });
}

(async () => {
  const llm = await model(), tg = await telegram();
  const fx = SidecarFixture.create({ prefix: 'sk-estop-claimed-', portAllocator: process.env.ESTOP_TEST_PORT ? async () => Number(process.env.ESTOP_TEST_PORT) : undefined, env: {
    SKYNET_OPENROUTER_BASE: llm.base, STARNET_OPENROUTER_BASE: llm.base, SKYNET_OPENROUTER_KEY: 'test-key', STARNET_OPENROUTER_KEY: 'test-key', SKYNET_DEFAULT_MODEL: 'test/model', STARNET_DEFAULT_MODEL: 'test/model',
    SKYNET_TELEGRAM_TOKEN: 'TESTTOKEN', STARNET_TELEGRAM_TOKEN: 'TESTTOKEN', SKYNET_TELEGRAM_API_BASE: tg.base, STARNET_TELEGRAM_API_BASE: tg.base } });
  const halt = async () => { const r = (await fx.json('POST', '/api/halt', {})).body; return { halted: r.halted, keptStopped: r.keptStopped, keptStopPersisted: r.keptStopPersisted }; };
  const work = text => { const ac = new AbortController(); fx.request('/api/run', { method: 'POST', signal: ac.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'test/model', provider: 'openrouter', agentId: 'desk', streamId: 'desk-1', messages: [{ role: 'user', content: text }] }) }).then(r => r.text()).catch(() => ''); return ac; };
  const receipts = () => { try { return JSON.stringify(JSON.parse(fs.readFileSync(path.join(fx.workspace, 'channels', 'delivery.json'), 'utf8')).receipts || []); } catch (_) { return ''; } };
  try {
    await fx.start();
    const pair = await fx.deskJson('POST', '/api/channels/telegram/owner/pair', {});
    tg.push({ text: '/pair ' + pair.body.code }); await until(() => tg.to().some(t => /Owner paired/i.test(t)), 15000, 'the owner pairing');
    tg.push({ text: 'good morning' }); await until(() => tg.to().some(t => /MODEL ANSWER/.test(t)), 30000, 'an ordinary answer (the chat works)');

    let mark = tg.sends.length, last = tg.push({ text: 'delete the old site' });
    await until(() => tg.taken() >= last, 5000, 'the station has the message');
    A.eq(await halt(), { halted: 0, keptStopped: 1, keptStopPersisted: true }, '1. the stop finds the text that is still being joined');
    await until(() => tg.sends.length > mark, 5000, 'the notice'); await sleep(1500);
    A.eq([tg.to(mark), llm.heard('delete the old site')], [[GONE('"delete the old site"')], false], 'the chat is told once and the model never hears of it');

    mark = tg.sends.length; last = tg.push({ caption: 'post these', media_group_id: 'g7', photo: [{ file_id: 'a', width: 1, height: 1 }] }, { media_group_id: 'g7', photo: [{ file_id: 'b', width: 1, height: 1 }] });
    await until(() => tg.taken() >= last, 5000, 'the station has both pictures');
    A.eq(await halt(), { halted: 0, keptStopped: 2, keptStopPersisted: true }, '2. the stop finds the album that is still coming in');
    await until(() => tg.sends.length > mark, 5000, 'the notice'); await sleep(2000);
    A.eq([tg.to(mark), llm.heard('post these')], [[GONE('"post these"', 'a file with no words')], false], 'the chat is told once and nothing runs');

    const desk = work('a long job HOLD-ME'); await until(() => llm.heard('HOLD-ME'), 15000, 'a job an update has to wait for');
    mark = tg.sends.length; const go = tg.holdSends(); last = tg.push({ text: 'buy the domain' });
    await until(() => tg.taken() >= last, 5000, 'the station has the message');
    const asked = await fx.json('POST', '/api/update/prepare', { targetVersion: '9.9.9', waitForRuns: true, browserStore: {} });
    await until(() => tg.to(mark).some(t => /Your message is kept/.test(t)), 8000, 'the kept line leaves (' + JSON.stringify(asked.body).slice(0, 160) + ')');
    A.ok(/"deferred":true/.test(receipts()), 'fixture: the message was put back to wait for the update');
    A.eq(await halt(), { halted: 1, keptStopped: 1, keptStopPersisted: true }, '3. the stop finds it while the line that promises to handle it is still being sent');
    go(); await until(() => tg.to(mark).some(t => /E-STOP was pressed/.test(t)), 8000, 'the notice');
    await fx.json('POST', '/api/update/cancel', {}); desk.abort(); await sleep(2500);
    A.eq([tg.to(mark).length, tg.to(mark)[1], llm.heard('buy the domain')], [2, GONE('"buy the domain"'), false], 'the promise is taken back and the message does not run when the wait is over');

    // the request is in and its last bytes are not
    const body = JSON.stringify({ model: 'test/model', provider: 'openrouter', agentId: 'desk', streamId: 'desk-2', messages: [{ role: 'user', content: 'wipe the archive' }] });
    const typed = new Promise((resolve, reject) => {
      const req = http.request(fx.baseUrl + '/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), Origin: fx.baseUrl, 'X-StarNet-Token': fx.token } }, res => { let out = ''; res.on('data', d => { out += d; }); res.on('end', () => resolve(out)); });
      req.on('error', reject); req.write(body.slice(0, 40)); setTimeout(async () => { try { await halt(); } catch (e) { reject(e); } req.end(body.slice(40)); }, 300);
    });
    const out = await typed;
    A.ok(/"agent\.run\.end"/.test(out) && /"reason":"cancelled"/.test(out), '4. a message typed in StarNet that was still on its way in ends as stopped: ' + out.slice(-300));
    A.eq(llm.heard('wipe the archive'), false, 'and the model never hears of it');

    tg.push({ text: 'good evening' }); await until(() => llm.heard('good evening'), 20000, 'what is sent after the stop runs as always');
    A.ok(true, 'a message sent after the stop runs');
  } catch (e) { A.ok(false, (e && e.stack) || String(e)); console.log(fx.output().split('\n').slice(-40).join('\n')); }
  finally { await fx.dispose(); tg.close(); llm.server.close(); llm.server.closeAllConnections(); }
  A.report('channels.estop-claimed.e2e');
})();
