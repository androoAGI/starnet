'use strict';
/* node test/schedule-binding.http.test.js: a schedule runs the steps it was made for (0.17 release hold, second review).

   Only a schedule whose steps had been changed through the review in Work was tied to its steps. Any other kept the words it was made with:
   after step 1 changed on the floor, its runs asked for the old words with the new step beside them, and SCHEDULES called those words the
   schedule's own request, which nobody wrote. A real station and a stand-in model; what is checked is the request the model gets, the
   schedule on disk, and both again after a restart. */
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { SidecarFixture } = require('./helpers/sidecar-fixture'), { model } = require('./helpers/desk-station'), { publishFloor } = require('./helpers/saved-floor');
const WorldModel = require('../frontend/app/worldmodel'), Pipeline = require('../frontend/app/pipeline'), R = require('../frontend/app/workroutes');
const { saveLineSchedule } = require('../frontend/app/workflowpanel');
const MODEL = 'binding/model', FIRST = 'List the harbour prices.', NEXT = 'List the harbour tides.', THIRD = 'List the harbour ferries.', OWN = 'Leave out Sundays.';

(async () => {
  const fake = await model(MODEL, () => ({ text: 'Done: a short list.' }));
  const server = SidecarFixture.create({ prefix: 'schedule-binding-', env: { SKYNET_OPENROUTER_BASE: fake.base, STARNET_OPENROUTER_BASE: fake.base,
    SKYNET_OPENROUTER_KEY: ['sk', 'or', 'v1', 'mock'].join('-'), STARNET_OPENROUTER_KEY: ['sk', 'or', 'v1', 'mock'].join('-'), SKYNET_DEFAULT_MODEL: MODEL, STARNET_DEFAULT_MODEL: MODEL,
    SKYNET_AUX_BUDGET: '0', STARNET_CLOUD_URL: '', STARNET_LIVE_PRICES: '0', STARNET_REFLECTION: '0', STARNET_STUDY: '0', STARNET_QUEST_REFRESH: '0', SKYNET_CRON_TICK_MS: '500', STARNET_CRON_TICK_MS: '500' } });
  const api = async (url, method = 'GET', body) => { const r = method === 'POST' ? await server.deskJson(method, url, body) : await server.json(method, url, body); return { status: r.status, j: r.body, text: r.text }; };
  try {
    const demo = require('../dev/seed-living-repeat').fixture({ prewired: false }), st = WorldModel.create(demo.save.doc.station), env = { WorldModel, Pipeline };
    const id = 'wf_' + 'c'.repeat(24), dockId = id + '_d0';
    // step 1 with these words on the floor, as an edit in Build Mode or an Undo leaves it: no review, no word to the schedules
    let row = null;
    const floor = async text => {
      const tasks = [{ aid: 'sage', text }, { aid: 'luna', text: 'Make one sentence of it.' }].map((t, i) => row ? { ...t, id: row.tasks[i].id } : t);
      const r = R.change(st, env, { name: 'Harbour', room: demo.rooms.r3, ...(row ? { routeVersion: JSON.stringify(row) } : {}), tasks }, 'saved', id);
      assert.ok(r.ok, r.msg); row = r.row; await publishFloor(server, st.serialize(), { label: text });
    };
    await server.start(); await floor(FIRST);
    const agents = ['agent', 'sage', 'luna', 'orion', 'kai', 'vega'].map(agentId => ({ agentId, name: agentId, provider: 'openrouter', model: MODEL }));
    assert.equal((await server.json('POST', '/api/roster', { updatedAt: Date.now(), agents })).status, 200);
    const make = async spec => { const r = await saveLineSchedule(api, { agentId: 'sage', dockId, tz: 'America/New_York', ...spec }); assert.ok(r.saved, r.error); return r.saved.id; };
    const plain = await make({ name: FIRST, prompt: FIRST, schedule: '0 0 2 1 *', meta: { autoName: FIRST } });
    const own = await make({ name: 'Weekend edition', prompt: OWN, schedule: '0 0 3 1 *' });
    const list = async () => Object.fromEntries((await api('/api/cron')).j.jobs.map(j => [j.id, j]));
    // the words step 1 of the next run gets
    const run = async job => { const n = fake.seen.length, r = await server.json('POST', '/api/cron/run', { id: job }); return { status: r.status, text: String(r.text || ''), asked: JSON.stringify((fake.seen[n] || {}).messages || ''), calls: fake.seen.length - n }; };
    const has = (r, ...t) => t.map(x => r.asked.includes(x));

    const before = await run(plain);
    assert.deepEqual([before.status, ...has(before, FIRST)], [200, true]);

    // step 1 changes on the floor only
    await floor(NEXT);
    const mixed = await run(plain);
    assert.equal(mixed.calls, 0, 'the old words never go out with the new step: ' + mixed.asked.slice(-400));
    assert.match(mixed.text, /Reopen it in Work and review the steps/);
    let now = await list();
    assert.deepEqual([now[plain].stepsChanged, now[own].stepsChanged, now[plain].prompt, now[own].prompt], [true, true, FIRST, OWN], 'both wait, say so, and are as they were');
    assert.deepEqual([now[plain].nextFireAt, now[own].nextFireAt], [null, null], 'and no page, app or phone can name a next run that will not happen');
    assert.deepEqual([now[plain].stepWords, now[own].stepWords], ['step', undefined], 'the station knows whose words they are');

    // the review it names: the words that were step 1's follow step 1, and only a request somebody wrote is asked about
    const edit = workflowEdit => api('/api/cron/update', 'POST', { workflowEdit });
    const review = async requests => {
      const spec = { id, tasks: row.tasks.map(t => ({ id: t.id, aid: t.aid, text: t.text })) }, seen = (await edit({ ...spec, op: 'review' })).j;
      const held = await edit({ ...spec, op: 'hold', stamp: seen.stamp, requests });
      if (!held.j.ticket) return { seen, error: held.j.error };
      const done = await edit({ op: 'finish', ticket: held.j.ticket }); assert.equal(done.status, 200, JSON.stringify(done.j));
      return { seen };
    };
    const first = await review({ [own]: { use: 'own' } });
    assert.ok(first.seen && !first.error, String(first.error));
    assert.deepEqual(first.seen.summary.map(s => [s.id, !!s.custom]).sort(), [[plain, false], [own, true]].sort(), 'only the written request is one: ' + JSON.stringify(first.seen.summary));
    now = await list();
    assert.deepEqual([now[plain].prompt, now[own].prompt, now[plain].stepsChanged, now[own].stepsChanged], [NEXT, OWN, undefined, undefined]);
    const after = await run(plain), kept = await run(own);
    assert.deepEqual([after.status, ...has(after, NEXT, FIRST)], [200, true, false], 'the next run asks for step 1 as it is');
    assert.deepEqual([kept.status, ...has(kept, NEXT, OWN, FIRST)], [200, true, true, false], 'and the written request still goes along');

    // SCHEDULES made before this, whose step 1 was changed on the floor since: the file as the older build left it
    const file = fs.readdirSync(server.workspace).map(f => path.join(server.workspace, f)).find(f => /cron\.jobs\.json$/.test(f));
    // stop() ends the station outright: first let it finish what it writes after a run, or cron.lock stays behind
    const lock = path.join(server.workspace, 'cron.lock'), quiet = () => !fs.existsSync(lock) && Date.now() - fs.statSync(file).mtimeMs > 700;
    for (let i = 0; i < 100 && !quiet(); i++) await new Promise(r => setTimeout(r, 50));
    await server.stop();
    const disk = JSON.parse(fs.readFileSync(file, 'utf8')), jobs = disk.jobs || disk.data?.jobs;
    for (const j of jobs) { for (const k of Object.keys(j)) if (/^workflow[A-Z]/.test(k)) delete j[k]; if (j.id === plain) j.prompt = FIRST; }
    fs.writeFileSync(file, JSON.stringify(disk));
    await server.start();
    now = await list();
    assert.deepEqual([now[plain].prompt, now[own].prompt, now[plain].enabled, now[plain].stepsChanged], [FIRST, OWN, true, undefined], 'the update changes nothing about what they send');
    // tied at the start itself: a step can change before the first run
    const tied = () => { try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); return (d.jobs || d.data.jobs).every(j => j.workflowBinding && j.enabled); } catch (_) { return false; } };
    for (let i = 0; i < 120 && !tied(); i++) await new Promise(r => setTimeout(r, 100));
    assert.ok(tied(), 'both are tied to their steps before anything runs');
    const same = await run(plain);
    assert.deepEqual([same.status, ...has(same, FIRST, NEXT)], [200, true, true], 'the next run is the one it was before the update');
    assert.deepEqual([now[plain].stepWords, now[own].stepWords], ['earlier', undefined], 'and the station does not say that somebody wrote them');
    await floor(THIRD);
    const later = await run(plain);
    assert.deepEqual([later.calls, (await list())[plain].stepsChanged], [0, true], 'from here on a changed step waits for the person');
    const asked = await review();
    assert.match(asked.error || '', /its own request/, 'what an older schedule sends is changed only by a choice');
    const chosen = await review({ [plain]: { use: 'step' }, [own]: { use: 'own' } });
    assert.ok(!chosen.error, chosen.error);
    const last = await run(plain);
    assert.deepEqual([last.status, ...has(last, THIRD, FIRST, NEXT)], [200, true, false, false], 'chosen: step 1 only');

    /* A ONE-TIME schedule whose time comes while it waits for the review (third review, A1): the station's own tick used it up as a failed
       run. It is kept, and the review starts it, once. */
    const pause = ms => new Promise(r => setTimeout(r, ms)), until = async f => { for (let i = 0; i < 150 && !await f(); i++) await pause(100); };
    const due = Date.now() + 2500, once = await make({ name: 'Once', prompt: THIRD, schedule: new Date(due).toISOString() });
    await floor(FIRST);
    let n = fake.seen.length; await until(async () => (await list())[once].lastHold);
    await pause(1500); now = await list();
    assert.deepEqual([fake.seen.length - n, now[once].enabled, now[once].state, now[once].lastRunAt, now[once].lastStatus, now[once].nextFireAt, now[once].waits], [0, true, 'scheduled', null, null, null, 'waits for a review in WORK'], 'its time passed: nothing ran, and nothing failed');
    const overdue = await review({ [own]: { use: 'own' } });
    assert.equal(overdue.seen.summary.find(s => s.id === once).owed, 'now', 'the review says that it starts it');
    await until(async () => (await list())[once].state === 'completed'); await pause(1200); now = await list();
    assert.deepEqual([now[once].state, now[once].lastStatus, fake.seen.length - n], ['completed', 'ok', 2], 'reviewed: it ran, once, both steps');

    /* An UNDO past the making of the workflow (third review, B1): the schedules are there and can never run. */
    const whole = st.serialize(), bare = JSON.parse(JSON.stringify(whole)); bare.meta.workflows = bare.meta.workflows.filter(w => w.id !== id);
    await publishFloor(server, bare, { label: 'gone' }); now = await list();
    assert.deepEqual([now[plain].waits, now[plain].workflowGone, now[plain].stepsChanged, now[plain].nextFireAt], ['its workflow is gone', true, undefined, null], 'the list says so');
    const none = await run(plain);
    assert.equal(none.calls, 0); assert.match(none.text, /not on the station any more\. Press Redo in Build Mode to bring it back, or delete the schedule/, 'and so does the run it refuses');
    await publishFloor(server, whole, { label: 'back' });
    assert.deepEqual([(await list())[plain].waits, (await run(plain)).status], [undefined, 200], 'Redo: it runs again');
    console.log('schedule-binding.http: OK');
  } finally { await server.dispose(); await fake.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
