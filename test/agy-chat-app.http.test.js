'use strict';
/* node test/agy-chat-app.http.test.js — an Antigravity agent in a chat app, through one REAL sidecar: a fake Bot API on one side,
   test/fixtures/fake-agy.js on the other (it logs every message it is asked and every command it runs). Zero network, zero real model calls.

   B12 (0.17): a message sent while the agent is still working was answered "Added to the task that is already running", and the agent
   never got it. Now it is told it waits, the job is left alone, and it goes once, as the next message, after the first answer; if the
   station dies first, one notice names it beside the job that was cut off, and nothing runs by itself. The desk page's note to such a
   run (POST /api/run/steer) is held for the next message, and a note nobody would send later is refused with the reason. */
const A = require('./_assert.js');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { sseQuery } = require('./_httpToken.js');
const Reg = require('../frontend/app/provider-registry.js');

const HOST = '127.0.0.1', CHAT = '4242';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const json = (res, body) => { try { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); } catch (e) { console.warn(e.message); } };
const listen = server => new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, HOST, () => resolve('http://' + HOST + ':' + server.address().port)); });

// the Bot API: long polls answer when a message is typed, every send is kept in order
function botApi() {
  const said = [], typed = [], polls = [];
  let update = 0, sent = 100;
  const hand = () => { while (typed.length && polls.length) { const p = polls.shift(); clearTimeout(p.timer); json(p.res, { ok: true, result: [typed.shift()] }); } };
  const server = http.createServer((req, res) => {
    let raw = ''; req.on('data', d => { raw += d; }); req.on('end', () => {
      const method = req.url.split('?')[0].split('/').pop(), f = /^\{/.test(raw) ? JSON.parse(raw) : {};
      if (method === 'getMe') return json(res, { ok: true, result: { id: 42, is_bot: true, username: 'station_bot', first_name: 'Station' } });
      if (method !== 'getUpdates') { if (method === 'sendMessage') said.push(String(f.text)); return json(res, { ok: true, result: /^send/.test(method) ? { message_id: ++sent, chat: { id: Number(f.chat_id) } } : true }); }
      if (f.offset === -1) return json(res, { ok: true, result: [] });
      const p = { res, timer: setTimeout(() => { polls.splice(polls.indexOf(p), 1); json(res, { ok: true, result: [] }); }, 500) };
      polls.push(p); hand();
    });
  });
  const type = text => { typed.push({ update_id: ++update, message: { message_id: 5000 + update, date: Math.floor(Date.now() / 1000), chat: { id: Number(CHAT), type: 'private' }, from: { id: Number(CHAT), is_bot: false, first_name: 'Ana' }, text } }); hand(); };
  return { server, said, type };
}
// the Overseer's model is never asked anything that matters here
const model = http.createServer((req, res) => {
  if (!req.url.includes('/chat/completions')) return json(res, { data: [{ id: 'test/model', context_length: 32000, supported_parameters: ['tools'], pricing: { prompt: '0', completion: '0' } }] });
  req.resume(); res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.end('data: ' + JSON.stringify({ choices: [{ delta: { content: 'Noted.' } }] }) + '\n\ndata: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }) + '\n\ndata: [DONE]\n\n');
});

(async () => {
  const bot = botApi(), botBase = await listen(bot.server), modelBase = await listen(model) + '/api/v1';
  const env = {};
  for (const profile of Reg.listProviderProfiles({ public: false })) for (const name of [...(profile.keyEnv || []), ...(profile.baseUrlEnv || [])]) for (const pre of ['', 'STARNET_', 'SKYNET_']) env[pre + name] = '';
  const both = (name, value) => { env['STARNET_' + name] = value; env['SKYNET_' + name] = value; };
  both('TELEGRAM_API_BASE', botBase); both('OPENROUTER_BASE', modelBase); both('OPENROUTER_KEY', 'sk-or-v1-agy-chat-app-fixture'); both('DEFAULT_MODEL', 'test/model'); both('FULL_ACCESS', '');
  for (const off of ['AUX_BUDGET', 'SKILL_REVIEW', 'SKILL_CURATOR', 'QUEST_REFRESH', 'REFLECT', 'EDGE_TTS']) both(off, '0');
  const fx = SidecarFixture.create({ prefix: 'agy-chat-app-', env });
  const didLog = path.join(fx.workspace, 'agy-did.log'), go = path.join(fx.workspace, 'agy-go');
  Object.assign(fx.env, { STARNET_AGY_BIN: path.join(__dirname, 'fixtures', 'fake-agy.js'), FAKE_AGY_DID_LOG: didLog, FAKE_AGY_GO: go });
  const did = () => (fs.existsSync(didLog) ? fs.readFileSync(didLog, 'utf8') : '').split('\n').filter(Boolean).map(l => JSON.parse(l));
  const asked = () => did().filter(x => x.asked).map(x => x.asked), ran = () => did().filter(x => x.ran).length;
  const until = async (test, ms, what) => {
    for (const end = Date.now() + ms; Date.now() < end; await delay(50)) { const v = await test(); if (v) return v; }
    throw new Error('timed out waiting for ' + what + '\nchat: ' + JSON.stringify(bot.said, null, 1) + '\nagent: ' + JSON.stringify(did()));
  };
  const since = n => bot.said.slice(n), up = async () => { const s = (await fx.json('GET', '/api/channels/telegram/status')).body; return s && s.connected && s.state === 'up'; };
  const crates = [];
  const feed = async () => {   // the floor's crates: what happened to each message's box
    const res = await fx.request('/api/channels/events?' + sseQuery(fx.token)), dec = new TextDecoder();
    let buf = '';
    try { for await (const chunk of res.body) { buf += dec.decode(chunk, { stream: true }); let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); const m = l.startsWith('data:') ? JSON.parse(l.slice(5)) : {}; if (/^workitem\./.test(m.name || '')) crates.push(m.name.slice(9)); } } }
    catch (e) { /* the station it watched is gone */ void e; }
  };
  try {
    await fx.start();
    await fx.json('POST', '/api/roster', { agents: [{ agentId: 'agent', name: 'Lead', provider: 'openrouter', model: 'test/model' }, { agentId: 'nova', name: 'Nova', provider: 'antigravity', model: 'gemini-4-neon-high' }], updatedAt: Date.now() });
    A.eq((await fx.deskJson('POST', '/api/channels/telegram/connect', { token: '123456:TESTTOKEN', key: 'sk-or-v1-agy-chat-app-fixture', model: 'test/model', provider: 'openrouter', agentId: 'agent', agentName: 'Lead', system: 'You are Lead.' })).status, 200, 'fixture: Telegram connects');
    await until(up, 20000, 'Telegram to report up');
    bot.type('/pair ' + (await fx.deskJson('POST', '/api/channels/telegram/owner/pair', {})).body.code);
    await until(() => bot.said.some(t => /Owner paired/i.test(t)), 15000, 'the owner to be paired');
    bot.type('/talk Nova');
    await until(() => bot.said.some(t => /Now talking to Nova/.test(t)), 15000, 'the chat to be Nova\'s');
    void feed();

    // ---- a second message while it works ----
    let n = bot.said.length;
    bot.type('push the site and send the newsletter');
    await until(() => ran() === 2, 20000, 'the job to be at work');
    bot.type('also write a thank-you page for the customers');
    await until(() => since(n).length >= 1, 15000, 'the second message to be answered');
    A.eq(since(n), ['↪ Antigravity is still working on the message before this one. It gets this one when that is done.'], 'the chat is told it waits (was: "it picks this up at its next step", which never came)');
    const live = (await fx.json('GET', '/api/state/snapshot')).body.runs.filter(r => r.agentId === 'nova');
    A.eq([live.length, asked().length], [1, 1], 'the job goes on, and nothing else has started');

    // the desk's own note to that run
    const steer = body => fx.json('POST', '/api/run/steer', Object.assign({ runId: live[0].runId }, body));
    const held = await steer({ text: 'make it blue', noteId: 'sn1' }), loose = await steer({ text: 'make it blue' });
    A.eq([held.status, held.body.next], [200, true], 'the page\'s note is held for its next message, and the page is told so');
    A.eq([loose.status, loose.body.outside, /reads nothing while it works/.test(loose.body.error)], [409, 'Antigravity', true], 'a note nobody would send later is refused, with the reason');

    fs.writeFileSync(go, '');
    await until(() => since(n).length >= 3, 20000, 'both answers');
    A.eq([since(n)[1], /^agy heard: .*also write a thank-you page for the customers/s.test(since(n)[2]), since(n).length], ['Pushed and mailed.', true, 3], 'the first answer, then the second message\'s own');
    A.eq(asked().map(t => /push the site/.test(t) ? 1 : /thank-you page/.test(t) ? 2 : 0), [1, 2], 'the agent got each message once, in order');
    const note = (await fx.json('GET', '/api/run/steer?runId=' + encodeURIComponent(live[0].runId))).body;
    A.eq([note.live, Object.keys(note.notes), note.notes.sn1 === 'applied'], [false, ['sn1'], false], 'and the desk\'s note is known and was never read, so the page sends or gives back its words');
    await until(() => crates.filter(x => x === 'delivered').length === 2, 10000, 'both crates to be delivered: ' + JSON.stringify(crates)).catch(e => A.ok(false, e.message.split('\n')[0]));
    A.eq(crates.filter(x => x === 'superseded'), [], 'on the floor neither message is shown as replaced by the other');

    // ---- D6: small talk is a message like any other, and a goal it cannot work is not started ----
    // (with Full Access there are no approval buttons, and that is the chat whose small talk was refused)
    const raised = await fx.deskJson('POST', '/api/roster', { agents: [{ agentId: 'agent', name: 'Lead', provider: 'openrouter', model: 'test/model' }, { agentId: 'nova', name: 'Nova', provider: 'antigravity', model: 'gemini-4-neon-high', approvalMode: 'full', executionProfile: 'this-computer' }], raise: ['nova'], updatedAt: Date.now() });
    A.eq(raised.status, 200, 'fixture: Full Access, given at the desk');
    n = bot.said.length;
    bot.type('thanks!');
    await until(() => since(n).length >= 1, 20000, 'small talk to be answered');
    A.ok(/^agy heard: /.test(since(n)[0]) && /thanks!/.test(since(n)[0]), 'small talk gets the agent\'s answer (was: "This background operation needs a model provider."): ' + since(n)[0].slice(0, 200));
    n = bot.said.length;
    const before = asked().length;
    bot.type('/goal ship the site');
    await until(() => since(n).length >= 1, 20000, 'the goal to be answered');
    await delay(1500);
    A.eq([since(n).length, asked().length - before], [1, 0], 'a goal typed in a chat app starts nothing: ' + JSON.stringify(since(n)));

    // ---- the station dies while one waits ----
    n = bot.said.length;
    bot.type('push the site again and send the newsletter');
    await until(() => ran() === 4, 20000, 'the second job to be at work');
    bot.type('then write to the customers who asked for it');
    await until(() => since(n).length === 1, 15000, 'it to wait');
    await fx.crash();
    await fx.start();
    await until(() => since(n).length >= 2, 40000, 'the notice');
    await delay(2500);   // a second start, or a second notice, would show now
    A.eq(asked().length, 4, 'nothing ran by itself: neither the job that was cut off nor what waited behind it');
    A.eq(since(n).slice(1), ['⚠ "push the site again and send the newsletter" was cut off. StarNet stopped while Antigravity was working on this. It was not started again. Antigravity had already done: git push origin main; node send-newsletter.js. Trying again may repeat that.'
      + ' Your follow-up was never sent: "then write to the customers who asked for it". Send that again if you still want it.'], 'one notice says what was done and what was never sent');
  } catch (e) { e.message += '\n' + fx.output().slice(-3000); throw e; }
  finally {
    await fx.dispose();
    for (const s of [bot.server, model]) { s.closeAllConnections(); await new Promise(r => s.close(r)); }
  }
  A.report('agy-chat-app');
})().catch(e => { console.error(e.stack || e); process.exit(1); });
