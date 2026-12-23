/* node test/once-cut-chat.http.test.js: THE CHAT OF A SCHEDULED RUN THE STATION STOPPED UNDER (0.17 hold).

   A chat continues a run that was cut off by itself when it is opened. The one-time schedule of that run starts it again too, so opening its chat
   did the work twice: two mails for one reminder. Only one of them does it now, the schedule, and the record says so. When nothing runs it again
   (the schedule was switched off), the chat still offers what it always did. A real station, stopped while the answer is out. */
'use strict';
const A = require('./_assert.js'), http = require('node:http'), { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const MODEL = 'practice/model', CLAIM = 20000, sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (what, ms, ask) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) { const r = await ask(); if (r) return r; } throw new Error('timed out waiting for ' + what); };

(async () => {
  let calls = 0, hang = true;
  const model = http.createServer((q, s) => {
    if (q.url.includes('/models')) { s.writeHead(200, { 'Content-Type': 'application/json' }); return s.end(JSON.stringify({ data: [{ id: MODEL, context_length: 8000, supported_parameters: ['tools'], pricing: { prompt: '0', completion: '0' } }] })); }
    q.resume(); q.on('end', () => {
      calls++; if (hang) return;
      s.writeHead(200, { 'Content-Type': 'text/event-stream' });
      s.write('data: ' + JSON.stringify({ id: 'x', choices: [{ index: 0, delta: { role: 'assistant', content: 'It opens at seven.' }, finish_reason: null }] }) + '\n\n');
      s.write('data: ' + JSON.stringify({ id: 'x', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 } }) + '\n\n'); s.end('data: [DONE]\n\n');
    });
  });
  await new Promise(r => model.listen(0, '127.0.0.1', r));
  const env = {}, base = 'http://127.0.0.1:' + model.address().port + '/v1';
  for (const [k, v] of Object.entries({ OPENROUTER_BASE: base, OPENROUTER_KEY: ['sk', 'or', 'v1', 'mock'].join('-'), DEFAULT_MODEL: MODEL, AUX_BUDGET: '0', LIVE_PRICES: '0', REFLECTION: '0', STUDY: '0', QUEST_REFRESH: '0', CLOUD_URL: '', BUDGET_PER_DAY: '0',
    CRON_TICK_MS: '1000', CRON_MAX_RUN_MS: String(CLAIM) })) env['SKYNET_' + k] = v;
  const server = SidecarFixture.create({ prefix: 'once-chat-', env }), get = async url => (await server.json('GET', url)).body;
  try {
    await server.start();
    const made = await server.deskJson('POST', '/api/cron', { name: 'Bakery', prompt: 'Say when the bakery opens.', schedule: 'in 3 seconds', tz: 'America/New_York', agentId: 'agent', arm: true }), id = made.body.job && made.body.job.id;
    A.ok(id, 'a one-time schedule: ' + JSON.stringify(made.body).slice(0, 200));
    const row = async () => (await get('/api/cron')).jobs.find(j => j.id === id);
    await until('its call', 30000, () => calls === 1); await sleep(500);
    await server.crash(); hang = false; await server.start();

    const cut = await until('the record of the run', 15000, async () => (await get('/api/runs?agent=*&limit=20')).runs.find(r => r.cronJobId === id && r.reason === 'interrupted')), of = async () => (await get('/api/run-recoveries?streamId=' + encodeURIComponent(cut.streamId))).recoveries.find(r => r.runId === cut.runId);
    const may = r => [r.canAutoContinue, r.canAskToContinue, r.canContinue, r.canResolve, r.operationalState], go = async r => server.deskJson('POST', '/api/run-recoveries/continue', { mode: 'automatic', runId: r.runId, agentId: r.agentId, continuationId: 'test-continue-1', recoveryToken: r.recoveryToken });
    const WORDS = 'interrupted: StarNet stopped before this run finished; its schedule ';
    A.eq([(await row()).runsAgain, cut.error], ['by itself', WORDS + 'runs it again from the start'], 'its schedule owes the run, and the record says so instead of "it can continue"');
    let r = await of();
    A.eq(may(r), [false, false, false, false, 'recovering'], 'so its chat does not continue it and asks nothing');
    const no = await go(r); A.eq([no.status, no.body.error], [409, 'Its schedule runs it again from the start by itself, so it is not continued here too: that would do the work twice.'], 'nor does the station, whoever asks');
    A.eq((await get('/api/cron/history?id=' + id)).runs.find(x => x.runId === cut.runId).error, cut.error, 'HISTORY says the same');

    // switched off: nothing runs it again, so its chat is the way on, as before
    A.eq((await server.deskJson('POST', '/api/cron/update', { id, patch: { enabled: false } })).status, 200, 'switched off'); r = await of();
    A.eq([may(r), (await get('/api/runs?agent=*&runId=' + cut.runId)).runs[0].error], [[true, false, false, false, 'recoverable'], 'interrupted: StarNet stopped before this run finished; it can continue from its last durable step'], 'the schedule is switched off: the chat may continue it');
    A.eq((await server.deskJson('POST', '/api/cron/update', { id, patch: { enabled: true } })).status, 200, 'and on again');

    await until('the second run', CLAIM + 20000, async () => (await row()).lastRunAt); await sleep(500); r = await of();
    A.eq([calls, (await row()).lastStatus], [2, 'ok'], 'it ran again, once');
    A.eq([r ? may(r) : null, (await get('/api/runs?agent=*&runId=' + cut.runId)).runs[0].error], [[false, false, false, false, 'completed'], WORDS + 'has run it again since'], 'opening the old chat afterwards does not do the work a third time');
    await sleep(1500); A.eq(calls, 2, 'and nothing else called the model');
  } finally { await server.dispose(); model.closeAllConnections(); model.close(); }
  A.report('once-cut-chat.http.test');
})().catch(e => { console.error(e.stack || e); process.exitCode = 1; });
