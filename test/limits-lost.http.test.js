/* node test/limits-lost.http.test.js: SAVED SPENDING LIMITS THAT CANNOT BE READ (12-24, first-start test of 0.17.0). On test/http.list.

   A damaged budget.json gave the built-in limits (no limit per run or agent, $25 a day) in place of the ones a person had set, and nothing said
   so: the backup was missing after the first save and one save behind after that. On a real station, with a local fake provider:
     1. one damaged copy: exactly the saved limits come back, nothing is said and nothing waits;
     2. no copy can be read: a chat goes on under the built-in limits, and paid work that nobody watches waits (a schedule, once and repeating,
        RUN NOW, a goal), with the reason and the way out; a restart does not end that;
     3. saving limits, or RESET TO DEFAULTS on purpose, ends it: the schedules run;
     4. a station where nobody ever set a limit is as it was. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 20000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (await fn()) return true; return false; };

(async () => {
  let calls = 0;
  const server = http.createServer((req, res) => {
    if (req.url.includes('/models')) return res.end(JSON.stringify({ data: [{ id: 'test/lost', context_length: 32000, pricing: { prompt: '0', completion: '0' } }] }));
    req.resume(); req.on('end', () => { calls++; res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end('data: ' + JSON.stringify({ choices: [{ delta: { content: 'A measured response.' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 2, cost: 0.01 } }) + '\n\ndata: [DONE]\n\n'); });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port + '/api/v1';
  const f = SidecarFixture.create({ entry: path.resolve(__dirname, '..', 'sidecar', 'index.js'), timeoutMs: 40000, env: { SKYNET_OPENROUTER_BASE: base, STARNET_OPENROUTER_BASE: base, SKYNET_OPENROUTER_KEY: 'lost-fixture',
    SKYNET_DEFAULT_MODEL: 'test/lost', SKYNET_CRON_TICK_MS: '300', STARNET_QUEST_REFRESH_MS: '0', STARNET_REFLECT: '0' } });
  const main = path.join(f.workspace, 'budget.json'), bak = main + '.bak';
  const status = async () => (await f.json('GET', '/api/budget/status')).body, caps = s => ['perRun', 'perAgent', 'perDay', 'global'].map(k => s.caps[k]);
  const job = async id => ((await f.json('GET', '/api/cron')).body.jobs || []).find(j => j.id === id);
  const make = async (name, schedule) => { const r = await f.json('POST', '/api/cron', { name, prompt: 'Say hello', agentId: 'agent', schedule, provider: 'openrouter', model: 'test/lost', arm: true }); A.ok(r.status < 300, name + ' was saved: ' + r.status + ' ' + r.text.slice(0, 160)); return (r.body.job || r.body).id; };
  const chat = () => f.json('POST', '/api/run', { agentId: 'agent', provider: 'openrouter', model: 'test/lost', key: 'lost-fixture', baseUrl: base, isTask: false, messages: [{ role: 'user', content: 'Say hello' }] });
  const lose = () => { fs.writeFileSync(main, Buffer.alloc(60)); fs.writeFileSync(bak, '{"version":1,"ca'); };
  try {
    await f.start();
    A.eq([caps(await status()), (await status()).capsLost], [[0, 0, 25, 0], false], 'nobody ever set a limit: the built-in ones, and nothing is lost');
    const saved = await f.json('POST', '/api/budget/caps', { perRun: 2.5, perAgent: 9, perDay: 7.25 });
    A.eq([saved.status, caps(saved.body)], [200, [2.5, 9, 7.25, 0]], 'limits are set');

    // 1. one copy
    for (const target of [main, bak]) {
      await f.stop(); fs.writeFileSync(target, Buffer.alloc(60)); await f.start();
      const s = await status();
      A.eq([caps(s), s.capsLost], [[2.5, 9, 7.25, 0], false], path.basename(target) + ' damaged: exactly the limits that were set');
    }

    // 2. both
    await f.stop(); lose(); await f.start();
    const lost = await status();
    A.eq([caps(lost), lost.saved, lost.capsLost], [[0, 0, 25, 0], {}, true], 'no copy can be read: the built-in limits, and the station says that saved ones are lost');
    calls = 0; const said = await chat();
    A.ok(calls >= 1 && /A measured response/.test(said.text), 'a chat that a person starts goes on under the built-in limits');
    calls = 0;
    const often = await make('often', 'every 1m'), once = await make('once', 'in 1m'), row = await job(often);
    A.eq([row.waits, row.waitsAt, row.nextFireAt], ['waits for your spending limits', 'USAGE', null], 'a repeating schedule waits');
    A.eq(row.waitsWhy, 'your saved spending limits could not be read, so this schedule does not run: set them again in SETTINGS › USAGE', '...and says why, and the way out');
    A.eq((await job(once)).waits, 'waits for your spending limits', 'a one-time schedule waits too, before its time has come');
    const press = await f.json('POST', '/api/cron/run', { id: often });
    A.ok(press.status === 409 && /saved spending limits could not be read/.test(press.text), 'RUN NOW is refused with the same words: ' + press.status + ' ' + press.text.slice(0, 200));
    await f.json('POST', '/api/loops', { objective: 'find bugs', agentId: 'agent', name: 'goal', provider: 'openrouter', model: 'test/lost' });
    const goal = (await f.json('GET', '/api/loops')).body.loops[0];
    A.eq([goal.wouldFire, goal.bindingDetail], [false, 'your saved spending limits could not be read, so unattended work waits: set them again in SETTINGS › USAGE'], 'a goal stands down, in words');
    A.ok(await until(async () => (await job(often)).lastHold, 80000), 'its time came: the fire is held on its record');
    const held = await job(often);
    A.eq([held.lastHold.binding, held.lastRunAt || null, held.enabled, calls], ['limits-unread', null, true, 0], 'held, no run, still on, and not one paid call');
    A.ok(/your saved spending limits could not be read/.test(held.lastHold.say), 'and its record says what held it');
    await f.restart();
    A.eq([(await status()).capsLost, (await job(once)).waits], [true, 'waits for your spending limits'], 'another start with the damaged copy moved aside: it still says so, and still waits');
    await sleep(1500); A.eq(calls, 0, 'and still no paid call');

    // 3. limits are saved again
    const again = await f.json('POST', '/api/budget/caps', { perRun: 1 });
    A.eq([again.status, again.body.capsLost, again.body.caps.perRun], [200, false, 1], 'limits are saved: nothing is lost any more');
    A.ok(await until(async () => { const j = await job(once); return j && j.lastRunAt && !j.inFlight; }, 40000), 'the one-time schedule that waited runs by itself');
    A.eq([(await job(once)).lastStatus, (await job(often)).waits], ['ok', undefined], 'it worked, and the other one waits for nothing');
    await f.stop(); lose(); await f.start();
    A.eq((await status()).capsLost, true, 'lost again');
    const kept = await f.json('POST', '/api/budget/caps', { perRun: null, perAgent: null, perDay: null, global: null });
    A.eq([kept.status, kept.body.capsLost, caps(kept.body)], [200, false, [0, 0, 25, 0]], 'RESET TO DEFAULTS: the built-in limits, chosen on purpose');
    await f.restart(); A.eq((await status()).capsLost, false, 'and it stays that way');
  } finally { await f.dispose(); server.closeAllConnections(); server.close(); }
  A.report('limits-lost.http.test');
})().catch(e => { console.error(e); process.exit(1); });
