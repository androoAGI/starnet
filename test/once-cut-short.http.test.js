/* node test/once-cut-short.http.test.js: A ONE-TIME SCHEDULE THE STATION STOPPED UNDER (0.17 hold).

   A real station with a two-step workflow and a one-time schedule, killed while the second step is out. After the restart the schedule runs the
   whole job again by itself once its claim has run out (cron.js planTick, the rule 0.16.0 has too). Until then the job said "send it again", which
   did the work twice, and the schedule's own row showed a time already gone. The job, its record and the row now say what will happen, and after
   the second run what did. When it runs again is not this test's to change: it is pinned as it was. */
'use strict';
const A = require('./_assert.js');
const http = require('node:http'), path = require('node:path');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js'), { publishFloor } = require('./helpers/saved-floor.js');
const WorldModel = require('../frontend/app/worldmodel.js'), Pipeline = require('../frontend/app/pipeline.js'), Routes = require('../frontend/app/workroutes.js');
const { saveLineSchedule } = require('../frontend/app/workflowpanel.js');
const MODEL = 'practice/model', CLAIM = 20000, sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (what, ms, ask) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) { const r = await ask(); if (r) return r; } throw new Error('timed out waiting for ' + what); };

(async () => {
  let calls = 0, hang = true;
  const model = http.createServer((q, s) => {
    if (q.url.includes('/models')) { s.writeHead(200, { 'Content-Type': 'application/json' }); return s.end(JSON.stringify({ data: [{ id: MODEL, context_length: 8000, supported_parameters: ['tools'], pricing: { prompt: '0', completion: '0' } }] })); }
    q.resume(); q.on('end', () => {
      if (++calls > 1 && hang) return;   // the second step's answer never comes: the station is stopped while it waits
      s.writeHead(200, { 'Content-Type': 'text/event-stream' });
      s.write('data: ' + JSON.stringify({ id: 'x', choices: [{ index: 0, delta: { role: 'assistant', content: 'Done: a short list.' }, finish_reason: null }] }) + '\n\n');
      s.write('data: ' + JSON.stringify({ id: 'x', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 } }) + '\n\n'); s.end('data: [DONE]\n\n');
    });
  });
  await new Promise(r => model.listen(0, '127.0.0.1', r));
  const env = {}, base = 'http://127.0.0.1:' + model.address().port + '/v1';
  for (const [k, v] of Object.entries({ OPENROUTER_BASE: base, OPENROUTER_KEY: ['sk', 'or', 'v1', 'mock'].join('-'), DEFAULT_MODEL: MODEL, AUX_BUDGET: '0', LIVE_PRICES: '0', REFLECTION: '0', STUDY: '0', QUEST_REFRESH: '0', CLOUD_URL: '',
    BUDGET_PER_DAY: '0', CRON_TICK_MS: '1000', CRON_MAX_RUN_MS: String(CLAIM) })) env['SKYNET_' + k] = v;
  const server = SidecarFixture.create({ prefix: 'once-cut-', env });
  const api = async (url, method = 'GET', body) => { const r = method === 'POST' ? await server.deskJson(method, url, body) : await server.json(method, url, body); return { status: r.status, j: r.body }; };
  const row = async id => (await api('/api/cron')).j.jobs.find(j => j.id === id), jobs = async () => (await api('/api/line-jobs')).j.jobs;
  try {
    const demo = require('../dev/seed-living-repeat.js').fixture({ prewired: false }), st = WorldModel.create(demo.save.doc.station), id = 'wf_' + 'c'.repeat(24);
    const made = Routes.change(st, { WorldModel, Pipeline }, { name: 'Harbour', room: demo.rooms.r3, tasks: [{ aid: 'sage', text: 'List the harbour prices.' }, { aid: 'luna', text: 'Make one sentence of it.' }] }, 'saved', id);
    A.ok(made.ok, 'a workflow of two steps: ' + made.msg);
    await server.start(); await publishFloor(server, st.serialize(), { label: 'harbour' });
    await server.json('POST', '/api/roster', { updatedAt: Date.now(), agents: ['agent', 'sage', 'luna'].map(agentId => ({ agentId, name: agentId, provider: 'openrouter', model: MODEL })) });
    const saved = await saveLineSchedule(api, { agentId: 'sage', dockId: id + '_d0', tz: 'America/New_York', prompt: 'List the harbour prices.', name: 'Once', schedule: 'in 5 seconds' });
    A.ok(saved.saved, 'its one-time schedule: ' + saved.error);
    const once = saved.saved.id;
    await until('the second step', 40000, () => calls === 2);
    await sleep(500);
    await server.crash(); hang = false; await server.start();

    const claim = await until('the job of the run that was cut off', 15000, async () => { const j = (await jobs())[0], r = await row(once); return j && j.status === 'interrupted' && { j, r }; });
    const { j, r } = claim, back = Date.parse(r.nextFireAt), began = r.fireClaim;
    A.eq(j.error, 'the station stopped while luna was working on this job. Its schedule runs it again from the start by itself', 'the job says what will happen');
    A.eq([j.stop.why, j.rerun], [j.error, { state: 'owed', at: r.nextFireAt }], 'and when');
    const full = (await api('/api/line-jobs/' + j.id)).j.job;
    A.eq([full.error, full.rerun], [j.error, j.rerun], 'its own page reads the same');
    A.ok(back >= began + CLAIM && back > Date.now() && r.lastRunAt === null, 'the schedule\'s row: a time to come, not the one already gone (' + r.nextFireAt + ')');
    A.eq([r.enabled, r.state, r.runsAgain, r.inFlight, calls], [true, 'scheduled', 'by itself', undefined, 2], 'nothing has run since the restart');

    const second = await until('the second run', 60000, async () => { const l = await jobs(); return l.length === 2 && l[0].status !== 'running' && { l, r: await row(once) }; });
    A.ok(second.l[0].startedAt >= back && second.l[0].startedAt < back + 10000, 'it ran again by itself, at the time that was named: ' + (second.l[0].startedAt - back) + ' ms after it');
    A.eq([second.l[0].status, calls, second.r.lastStatus, second.r.runsAgain], ['delivered', 4, 'ok', undefined], 'both steps, from the first one, and the schedule is done');
    A.eq([second.l[1].id, second.l[1].error, second.l[1].rerun.state], [j.id, 'the station stopped while luna was working on this job. Its schedule has run it again since', 'ran'], 'the job that was cut off says it had its turn');
  } finally { await server.dispose(); model.close(); model.closeAllConnections(); }
  A.report('once-cut-short.http.test');
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => setTimeout(() => process.exit(), 300));
