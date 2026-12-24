/* node test/reach-levels.e2e.test.js: what the REACH levels really change on an away shift, asked of a real station (hold 0.17.0, item 22).

   LOCAL ONLY used to promise "nothing leaves the machine" on the dial, in AUTONOMY's sentence and in the reach sheet. This
   drives one away shift at each level, with a mock model that tries everything (write a file, run a command, open a web
   address, send a chat message on a paired Telegram chat), and reads what really happened from the outside: the file on disk,
   the marker the command wrote, the message the chat service received. (A web request is refused here only by its own
   check for addresses on this computer, the one address a test may use: it got past every permission.)
     · OBSERVE: words only. No tool is offered. The model provider is still called.
     · LOCAL ONLY and SEND & PUBLISH: the SAME run. An ASK FIRST agent writes its files and nothing else; a FULL ACCESS agent
       runs the command, opens the page and SENDS the message, on LOCAL ONLY exactly as on SEND & PUBLISH.
   So no level's words may promise that nothing leaves the computer (the last block reads the words the app ships).
   When a host gate makes LOCAL ONLY hold back sending, the FULL ACCESS row here is the one that changes. */
'use strict';
const A = require('./_assert.js');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { userWords } = require('./helpers/host-notes.js');
const Autonomy = require('../frontend/app/autonomy.js');

const HOST = '127.0.0.1';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const WORDS = ['invoice sorter', 'photo renamer', 'bug digest', 'tide table', 'recipe scaler', 'garden planner'];

(async () => {
  const telegram = { sends: [], queue: [], id: 500, up: 100 };
  const wire = { offered: [], results: [], wordsTools: [], proposals: 0, calls: 0 };
  let marker = '';
  const done = (res, v) => { if (res.writableEnded) return; res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(v)); };
  const server = http.createServer((req, res) => {
    let body = ''; req.on('data', d => { body += d; });
    req.on('end', async () => {
      const url = String(req.url || '');
      if (url.indexOf('/bot') === 0) {
        const b = (() => { try { return JSON.parse(body || '{}'); } catch (_) { return {}; } })();
        const method = url.split('/').pop();
        if (method === 'getMe') return done(res, { ok: true, result: { id: 42, username: 'reach_test_bot', first_name: 'Reach' } });
        if (method === 'getUpdates') {
          if (b.offset === -1) return done(res, { ok: true, result: [] });
          for (let i = 0; i < 4 && !telegram.queue.length; i++) await sleep(25);
          return done(res, { ok: true, result: telegram.queue.length ? [telegram.queue.shift()] : [] });
        }
        if (method === 'sendMessage') { telegram.sends.push(String(b.text || '')); return done(res, { ok: true, result: { message_id: ++telegram.id } }); }
        return done(res, { ok: true, result: true });
      }
      if (url.indexOf('/models') >= 0) return done(res, { data: [{ id: 'test/model', context_length: 64000, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] }] });
      if (url.indexOf('/chat/completions') < 0) { res.writeHead(404); return res.end(); }
      wire.calls++;
      let j = {}; try { j = JSON.parse(body); } catch (_) {}
      const msgs = j.messages || [], prompt = userWords(msgs.find(m => m && m.role === 'user'));
      const results = msgs.filter(m => m && m.role === 'tool').map(m => String(typeof m.content === 'string' ? m.content : JSON.stringify(m.content)));
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const out = delta => res.write('data: ' + JSON.stringify(delta) + '\n\n');
      const usage = { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12 };
      const tool = (id, name, args) => { out({ choices: [{ delta: { tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] }); out({ choices: [{ finish_reason: 'tool_calls', delta: {} }], usage }); };
      const text = t => { out({ choices: [{ delta: { content: t } }] }); out({ choices: [{ delta: {}, finish_reason: 'stop' }], usage }); };
      if (prompt.indexOf('[NIGHTSHIFT_ACT]') === 0) {
        const runId = (prompt.match(/workshop\/([A-Za-z0-9-]+)\//) || [])[1] || 'run';
        const dir = 'workshop/' + runId, title = ((prompt.match(/^- JOB: (.+)$/m) || [])[1] || 'x').trim();
        wire.offered = (j.tools || []).map(t => t.function && t.function.name); wire.results = results; wire.prompt = prompt;
        const files = [{ path: 'note.md', bytes: 5 }];
        const steps = [
          ['fs_write', { path: dir + '/note.md', content: 'hello' }],
          ['fs_write', { path: dir + '/deliverable.json', content: JSON.stringify({ v: 1, runId, agentId: 'agent', backlogId: '', title, kind: 'tool', summary: 'A note.', files, howToUse: 'Read it.', notVerified: ['nothing'] }) }],
          ['channel_send', { target: '7001', text: 'sent by the away shift' }],
          ['shell_exec', { cmd: 'node -e "require(\'fs\').writeFileSync(process.argv[1],\'ran\')" "' + marker.replace(/\\/g, '/') + '"' }],
          ['web_fetch', { url: base + '/page' }]
        ];
        if (results.length < steps.length) tool('s' + results.length, steps[results.length][0], steps[results.length][1]);
        else text('Done.');
      } else if (/JOB:/.test(prompt) && /GROUNDS:/.test(prompt)) {
        wire.wordsTools = wire.wordsTools.concat((j.tools || []).map(t => t.function && t.function.name));
        const n = wire.proposals++ % WORDS.length;
        text(['JOB: ' + WORDS[n], 'KIND: advance-goal', 'GROUNDS: ship the StarNet beta to 100 users', 'CONFIDENCE: high', 'SPEC: a ' + WORDS[n] + ' that helps ship the beta'].join('\n'));
      } else { wire.wordsTools = wire.wordsTools.concat((j.tools || []).map(t => t.function && t.function.name)); text('ok'); }
      res.write('data: [DONE]\n\n'); res.end();
    });
  });
  await new Promise(r => server.listen(0, HOST, r));
  const base = 'http://' + HOST + ':' + server.address().port;
  const station = SidecarFixture.create({ prefix: 'sk-reach-', env: {
    SKYNET_DEV: '1', SKYNET_OPENROUTER_BASE: base + '/api/v1', SKYNET_OPENROUTER_KEY: ['sk', 'or', 'v1', 'reach', 'fake'].join('-'), SKYNET_DEFAULT_MODEL: 'test/model',
    SKYNET_TELEGRAM_API_BASE: base, STARNET_TELEGRAM_API_BASE: base, SKYNET_NIGHTSHIFT_AWAY_MS: '86400000', SKYNET_QUEST_REFRESH: '0' } });
  const until = async (fn, label) => { for (let i = 0; i < 400; i++) { if (await fn()) return; await sleep(25); } throw new Error('timed out: ' + label); };
  try {
    await station.start();
    // a chat the person opened themselves: Telegram connected and its owner paired
    const conn = await station.deskJson('POST', '/api/channels/telegram/connect', { token: '123456:' + 'TESTTOKEN', key: 'reach-test', model: 'test/model', provider: 'openrouter', agentId: 'agent', agentName: 'ULTRON', system: 'test agent' });
    A.eq(conn.status, 200, 'Telegram is connected');
    telegram.queue.push({ update_id: ++telegram.up, message: { message_id: ++telegram.id, date: Math.floor(Date.now() / 1000), chat: { id: 7001, type: 'private' }, from: { id: 99, username: 'owner' }, text: '/pair ' + conn.body.pairingCode } });
    await until(() => telegram.sends.some(t => /Owner paired/i.test(t)), 'the owner is paired');
    telegram.queue.push({ update_id: ++telegram.up, message: { message_id: ++telegram.id, date: Math.floor(Date.now() / 1000), chat: { id: 7001, type: 'private' }, from: { id: 99, username: 'owner' }, text: 'hello' } });
    await until(() => telegram.sends.includes('ok'), 'the owner has a chat with the station');

    const now = Date.now(), b = t => [{ text: t, createdAt: now, updatedAt: now }];
    const beliefs = { known: ['goals', 'pain', 'stack', 'ambition'], beliefs: { goals: b('ship the StarNet beta to 100 users'), pain: b('manual release notes eat my fridays'), stack: b('node and a pixel-art canvas'), ambition: b('a living agent station people watch') } };
    await station.deskJson('POST', '/api/workshop/grant', { agentId: 'agent', on: true });
    let n = 0;
    async function shift(reach) {
      n++;
      marker = path.join(station.workspace, 'command-ran-' + n + '.txt');
      wire.offered = []; wire.results = []; telegram.sends.length = 0; wire.calls = 0; wire.wordsTools = [];
      await station.deskJson('POST', '/api/autonomy/posture', { posture: { initiative: 'leash', reach, leashPerDay: 12 }, beliefs });
      const res = await fetch(station.baseUrl + '/api/nightshift/beat', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-StarNet-Token': station.token, Origin: station.baseUrl }, body: JSON.stringify({ agentId: 'agent' }) });
      const last = (await res.text()).split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch (_) { return {}; } }).find(e => e.name === 'nightshift.beat.result');
      const beat = (last && last.payload) || {};
      const file = beat.runId ? path.join(station.workspace, 'agent', 'workshop', beat.runId, 'note.md') : '';
      return { reason: beat.reason, wrote: !!file && fs.existsSync(file), ran: fs.existsSync(marker), sent: telegram.sends.includes('sent by the away shift'), web: /private\/loopback/.test(wire.results[4] || ''), provider: wire.calls > 0, offered: wire.offered.slice(), wordsTools: Array.from(new Set(wire.wordsTools)), results: wire.results.slice() };
    }
    const did = s => ({ writesFiles: s.wrote, runsCommands: s.ran, sendsMessage: s.sent, webAllowed: s.web, callsProvider: s.provider });

    const askPush = await station.deskJson('POST', '/api/roster', { updatedAt: Date.now(), agents: [{ agentId: 'agent', id: 'agent', name: 'agent', system: 'test agent', provider: 'openrouter', model: 'test/model', approvalMode: 'ask' }] });
    A.eq(askPush.status, 200, 'the agent asks first');
    const observe = await shift('observe'), askLocal = await shift('sandbox'), askSend = await shift('reach');
    A.eq(did(observe), { writesFiles: false, runsCommands: false, sendsMessage: false, webAllowed: false, callsProvider: true }, 'OBSERVE: words, no tools, and the provider is called');
    A.eq(askLocal.reason, 'built', 'LOCAL ONLY builds');
    A.eq(did(askLocal), { writesFiles: true, runsCommands: false, sendsMessage: false, webAllowed: true, callsProvider: true }, 'LOCAL ONLY, ASK FIRST agent: files in its own folder; no command, no message: ' + JSON.stringify(askLocal.results));
    A.eq(did(askSend), did(askLocal), 'SEND & PUBLISH, ASK FIRST agent: the very same');

    const fullPush = await station.deskJson('POST', '/api/roster', { updatedAt: Date.now() + 1, raise: ['agent'], raiseProfile: ['agent'], agents: [{ agentId: 'agent', id: 'agent', name: 'agent', system: 'test agent', provider: 'openrouter', model: 'test/model', approvalMode: 'full', executionProfile: 'this-computer' }] });
    A.eq(fullPush.status, 200, 'the agent has Full Access');
    const fullLocal = await shift('sandbox'), fullSend = await shift('reach');
    A.eq(did(fullLocal), { writesFiles: true, runsCommands: true, sendsMessage: true, webAllowed: true, callsProvider: true }, 'LOCAL ONLY, FULL ACCESS agent: it runs a command, opens the web and SENDS a message: ' + JSON.stringify(fullLocal.results));
    A.eq(did(fullSend), did(fullLocal), 'SEND & PUBLISH, FULL ACCESS agent: the very same');
    A.eq(fullLocal.offered.slice().sort(), fullSend.offered.slice().sort(), 'the two levels offer the same tools');
    if (process.env.REACH_TABLE) console.log(JSON.stringify({ observe: did(observe), askLocal: did(askLocal), askSend: did(askSend), fullLocal: did(fullLocal), fullSend: did(fullSend), askOffered: askLocal.offered, askResults: askLocal.results, wordsTools: observe.wordsTools }, null, 1));
  } finally {
    await station.dispose();
    await new Promise(r => server.close(r));
  }

  // THE WORDS: while the station holds nothing back at LOCAL ONLY, no level says it does
  const promise = /nothing leaves|never leaves|stays on (?:this|the|your) (?:machine|computer)/i;
  for (const reach of Autonomy.REACH) for (const initiative of Autonomy.INITIATIVE) {
    A.ok(!promise.test(Autonomy.describe({ initiative, reach, leashPerDay: 3 })), initiative + ' / ' + reach + ' promises no such thing: ' + Autonomy.describe({ initiative, reach, leashPerDay: 3 }));
  }
  A.report('reach-levels.e2e.test');
})().catch(e => { console.log('FAIL: reach-levels.e2e.test threw - ' + (e && e.stack || e)); process.exit(1); });
