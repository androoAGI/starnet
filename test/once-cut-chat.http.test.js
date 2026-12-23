/* node test/once-cut-chat.http.test.js: THE CHAT OF A SCHEDULED RUN THE STATION STOPPED UNDER (0.17 hold).

   A chat continues a run that was cut off by itself when it is opened. The one-time schedule of that run starts it again too, so opening its chat
   did the work twice: two mails for one reminder. Only one of them does it now, the schedule, and the record says so, whatever becomes of the
   schedule after that. When nothing runs it again, the chat still offers what it always did: the schedule was switched off, its second run was
   turned away, or it was RUN NOW on a schedule for another day. When its second run was stopped by hand it asks first. A real station, stopped while the answers are out. */
'use strict';
const A = require('./_assert.js'), http = require('node:http'), fs = require('node:fs'), path = require('node:path'), { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const MODEL = 'practice/model', CLAIM = 20000, sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (what, ms, ask) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) { const r = await ask(); if (r) return r; } throw new Error('timed out waiting for ' + what); };

(async () => {
  let calls = 0, others = 0, hang = true;
  const model = http.createServer((q, s) => {
    if (q.url.includes('/models')) { s.writeHead(200, { 'Content-Type': 'application/json' }); return s.end(JSON.stringify({ data: [{ id: MODEL, context_length: 8000, supported_parameters: ['tools'], pricing: { prompt: '0', completion: '0' } }] })); }
    let asked = ''; q.on('data', d => { asked += d; }); q.on('end', () => {
      const florist = asked.includes('florist'), locksmith = asked.includes('locksmith'); if (florist || locksmith || asked.includes('dentist')) others++; else calls++;
      if (hang || locksmith) return;
      if (florist) { s.writeHead(401, { 'Content-Type': 'application/json' }); return s.end('{"error":{"message":"No auth credentials found","code":401}}'); }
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
    const add = async (name, schedule) => (await server.deskJson('POST', '/api/cron', { name, prompt: 'Say when the ' + name + ' opens.', schedule, tz: 'America/New_York', agentId: 'agent' })).body.job.id;
    const away = await add('florist', 'in 3 seconds'), halted = await add('locksmith', 'in 3 seconds'), press = await add('dentist', '2031-12-24T09:00:00Z');
    server.deskJson('POST', '/api/cron/run', { id: press }).catch(() => {});   // it is cut off too
    const row = async (it = id) => (await get('/api/cron')).jobs.find(j => j.id === it);
    await until('the four calls', 30000, () => calls === 1 && others === 3); await sleep(500);
    await server.crash(); hang = false;
    // meanwhile one schedule's date is damaged on the disk, as a station of 0.16.0 can hold it: RUN NOW still runs it
    const broken = path.join(server.workspace, 'cron.jobs.json'), saved = JSON.parse(fs.readFileSync(broken, 'utf8')), all = saved.jobs || (saved.doc && saved.doc.jobs) || saved;
    A.ok(Array.isArray(all) && all.some(j => j.id === press), 'the saved schedules: ' + Object.keys(saved)); all.push(Object.assign({}, all.find(j => j.id === press), { id: 'damaged-1', name: 'Library', prompt: 'Say when the dentist library opens.', schedule: null, nextRunAt: null, fireClaim: null }));
    fs.writeFileSync(broken, JSON.stringify(saved)); await server.start();

    const cutOf = it => until('the record of the run', 15000, async () => (await get('/api/runs?agent=*&limit=20')).runs.find(r => r.cronJobId === it && r.reason === 'interrupted')), cut = await cutOf(id);
    const of = async (c = cut) => (await get('/api/run-recoveries?streamId=' + encodeURIComponent(c.streamId))).recoveries.find(r => r.runId === c.runId), says = async c => (await get('/api/runs?agent=*&runId=' + c.runId)).runs[0].error;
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
    const OFFER = [[true, false, false, false, 'recoverable'], 'interrupted: StarNet stopped before this run finished; it can continue from its last durable step'];
    const gone = await cutOf(away); await until('the refused run', CLAIM + 20000, async () => (await row(away)).lastRunAt);
    A.eq([(await row(away)).lastStatus, may(await of(gone)), await says(gone)], ['error', ...OFFER], 'its second run was turned away (no sign-in): the work is undone, and the chat may continue it');
    // its second run is stopped by hand before it said anything: nobody did the work, and somebody stopped it, so the chat asks and does not start
    const second = await until('the second run to stop', CLAIM + 20000, async () => { const w = await row(halted); return w.lastRunAt ? 'over' : w.inFlightRunId; });
    A.ok(second !== 'over' && (await server.deskJson('POST', '/api/cancel', { runId: second })).status === 200, 'the second run is stopped by hand');
    await until('its end', 15000, async () => (await row(halted)).lastRunAt); await sleep(500);
    const ASK = [[false, true, false, false, 'recoverable'], OFFER[1]], by = await cutOf(halted); let h = await of(by);
    A.eq([(await row(halted)).lastStatus, h.stoppedAgain, may(h), await says(by)], ['stopped', true, ...ASK], 'its second run was stopped before it did anything: the chat asks first');
    const unasked = await go(h); A.eq([unasked.status, unasked.body.askFirst, unasked.body.error], [409, true, 'Its schedule ran this again and that run was stopped, so StarNet will not retry it on its own. Ask before continuing it.'], 'and the station starts nothing without that yes');
    A.eq((await server.deskJson('POST', '/api/cron/remove', { id: halted })).status, 200, 'its schedule is deleted'); h = await of(by);
    A.eq(may(h), ASK[0], 'which changes nothing about that');
    A.eq((await server.deskJson('POST', '/api/run-recoveries/continue', { mode: 'automatic', commanderAsked: true, runId: h.runId, agentId: h.agentId, continuationId: 'test-continue-2', recoveryToken: h.recoveryToken })).status, 200, 'with a yes it goes on');
    const extra = await cutOf(press); A.eq([(await row(press)).enabled, may(await of(extra)), await says(extra)], [true, ...OFFER], 'RUN NOW on a schedule for 2031: that run is not made up then, so its chat may continue it');
    A.eq((await server.deskJson('POST', '/api/cron/update', { id, patch: { schedule: '2031-12-24T09:00:00Z' } })).status, 200, 'the finished schedule is given a new date'); r = await of();
    A.eq([r ? may(r) : null, await says(cut)], [[false, false, false, false, 'completed'], WORDS + 'has run it again since'], 'which does not make its work undone');
    await server.crash(); await server.start(); await sleep(1500);
    A.eq((await server.deskJson('POST', '/api/cron/remove', { id })).status, 200, 'after a restart it is deleted'); r = await of();
    A.eq([r ? may(r) : null, await says(cut), (await go(r)).status], [[false, false, false, false, 'completed'], WORDS + 'has run it again since', 409], 'nor does that');
    const was = others, ran = await server.deskJson('POST', '/api/cron/run', { id: 'damaged-1' }).then(r => r.status, e => String(e)); await sleep(1500);
    A.eq([ran, others - was, ((await row('damaged-1')).lastFire || {}).outcome], [200, 1, 'succeeded'], 'RUN NOW on the schedule whose date is damaged');
    A.eq(calls, 2, 'and nothing else called the model');
  } finally { await server.dispose(); model.closeAllConnections(); model.close(); }
  A.report('once-cut-chat.http.test');
})().catch(e => { console.error(e.stack || e); process.exitCode = 1; });
