/* node test/apps.http.test.js — APPS through the REAL sidecar's routes (2026-10-01).

   test/apps.test.js proves sidecar/apps.js with injected parts; this boots the real station so the WIRING is proven
   too — the version digest index.js hands apps (a broken one emptied every app list on 10-01 while the module test
   stayed green), the routes, the served page and the app's own routine:
     - POST /api/apps creates an app; GET /api/apps lists it with a version (digest) and its building page is served
       under /app-ui/ with the kit injected and the network-less sandbox CSP;
     - the version is the PAGE: a schedule change (app.json) keeps it, a page change moves it;
     - POST /api/apps/schedule makes the app's own routine; a second SAVE edits that same routine in place;
       "off" removes it; already off changes nothing;
     - a busy store of schedules (its real lock, held by this test): Off, a change and Delete say what holds, and work later;
     - rename and delete; a deleted app's routine is gone too;
     - BUILD and CHANGE: the chat shows the person's own words, and the model is still sent how an app is built (0.17.0: fifteen
       lines of instructions stood in COMMS under their name). The words are the ones the real apps.js sends. */
'use strict';
const A = require('./_assert.js');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { appsPage } = require('./helpers/apps-page.js');
const { runContextOf, lastUserWords } = require('./helpers/host-notes.js');

/* a model on this computer that answers "ok" and keeps what it was sent */
async function model() {
  const seen = [], server = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    if (req.method === 'GET' || !raw) return res.end(JSON.stringify({ data: [{ id: 'fixture-model', context_length: 200000 }] }));
    seen.push(JSON.parse(raw));
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end('data: ' + JSON.stringify({ choices: [{ delta: { content: 'ok' } }] }) + '\n\ndata: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 9, completion_tokens: 1, total_tokens: 10 } }) + '\n\ndata: [DONE]\n\n');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { seen, server, base: 'http://127.0.0.1:' + server.address().port + '/v1' };
}

(async () => {
  const fx = SidecarFixture.create({ prefix: 'sk-apps-http-' });
  await fx.start();
  try {
    const made = await fx.json('POST', '/api/apps', { name: 'Habit Tracker', description: 'track my habits' });
    A.eq(made.status, 200, 'POST /api/apps creates an app');
    const id = made.body && made.body.app && made.body.app.id;
    A.eq(id, 'habit-tracker', 'the id comes from the name');
    let list = await fx.json('GET', '/api/apps');
    const a0 = (list.body.apps || []).find((a) => a.id === id);
    A.ok(list.status === 200 && a0 && /^[0-9a-f]{64}$/.test(a0.digest || ''), 'GET /api/apps lists it with a page version (digest)');
    // the building page is served sandboxed with the kit (header-token read, as tests and QA do)
    const page = await fx.request('/app-ui/' + id + '/' + a0.digest + '/index.html');
    const html = await page.text();
    const csp = page.headers.get('content-security-policy') || '';
    A.ok(page.status === 200 && /_starnet\/kit\.js/.test(html) && /Not built yet/.test(html), 'the app page is served with the station kit injected');
    A.ok(!/is building/.test(html), 'a page that also stands there after a build that wrote nothing never says that somebody is building it');
    A.ok(/sandbox allow-scripts/.test(csp) && /connect-src 'none'/.test(csp) && /form-action 'none'/.test(csp), 'served under the network-less sandbox: ' + csp.slice(0, 120));
    const stale = await fx.request('/app-ui/' + id + '/' + 'f'.repeat(64) + '/index.html');
    A.eq(stale.status, 410, 'a stale version is refused (410)');

    // the version is the PAGE, never app.json
    const s1 = await fx.json('POST', '/api/apps/schedule', { id, every: 'every 1h', task: 'refresh the habits summary' });
    A.ok(s1.status === 200 && s1.body.ok && s1.body.jobId, 'POST /api/apps/schedule makes the app its own routine: ' + JSON.stringify(s1.body).slice(0, 160));
    list = await fx.json('GET', '/api/apps');
    const a1 = list.body.apps.find((a) => a.id === id);
    A.eq(a1.digest, a0.digest, 'a schedule change does not change the page version (the open window is not reloaded)');
    A.ok(a1.schedule && a1.schedule.jobId === s1.body.jobId && a1.schedule.task === 'refresh the habits summary', 'the listing carries the schedule and its task');
    const s2 = await fx.json('POST', '/api/apps/schedule', { id, every: 'every 6h', task: 'refresh it twice as rarely' });
    A.eq(s2.body.jobId, s1.body.jobId, 'a second SAVE edits the SAME routine in place');
    const cron = await fx.json('GET', '/api/cron');
    const mine = (cron.body.jobs || []).filter((j) => j.meta && j.meta.appId === id);
    A.ok(mine.length === 1 && /6h|6 h/.test(mine[0].scheduleDisplay || JSON.stringify(mine[0].schedule)) && /twice as rarely/.test(mine[0].prompt), 'exactly one routine, now every 6h with the new task');
    // AN OVERSEER ON ANTIGRAVITY (0.17): it has none of the app tools, so the refresh is not started and the app says why, live
    const lead = (provider, model) => fx.json('POST', '/api/roster', { agents: [{ agentId: 'agent', name: 'Ultron', provider, model }], updatedAt: Date.now() });
    const sched = async () => (await fx.json('GET', '/api/apps')).body.apps.find((a) => a.id === id).schedule;
    await lead('antigravity', 'gemini-4-neon-high');
    const why = (await sched()).blocked;
    A.ok(/^Ultron runs on Antigravity, which cannot refresh StarNet apps/.test(why), 'the listing says why this app is not refreshing: ' + why);
    const press = await fx.json('POST', '/api/cron/run', { id: s1.body.jobId, detach: true });
    A.eq([press.status, press.body && press.body.error], [409, why], 'REFRESH is refused with the same words, before a run exists');
    await lead('openrouter', 'test/model');
    const free = await sched();
    A.eq([free.blocked, free.enabled], ['', true], 'another model for the Overseer: the reason is gone and the schedule was never switched off');
    // a real page change moves the version (the window follows)
    const appDir = path.join(fx.workspace, 'apps', id);
    fs.writeFileSync(path.join(appDir, 'index.html'), '<!doctype html><div class="sn-panel">v2</div>');
    await new Promise((r) => setTimeout(r, 1700));   // the station caches a version for 1.5 s (a crew write clears it at once)
    list = await fx.json('GET', '/api/apps');
    A.ok(list.body.apps.find((a) => a.id === id).digest !== a0.digest, 'a page change moves the version');

    /* THE STORE OF SCHEDULES IS BUSY (OV8, 2026-12-24): something else holds the station's own lock on it (this test does), so the
       real write gives up. "Off" and "deleted" are not said then, and the same request works once the lock is gone. */
    const lock = path.join(fx.workspace, 'cron.lock');
    const owned = async () => ((await fx.json('GET', '/api/cron')).body.jobs || []).filter((j) => j.meta && j.meta.appId === id);
    // no process id in the stamp: it counts as a living holder, and the station need not ask Windows about it at each of its tries
    const hold = async () => { for (let i = 0; i < 200; i++) { try { fs.writeFileSync(lock, 'held:apps-http-test', { flag: 'wx' }); return; } catch (_) { await new Promise((r) => setTimeout(r, 5)); } } throw new Error('the lock was never free'); };
    await hold();
    const busyOff = await fx.json('POST', '/api/apps/schedule', { id, every: 'off' });
    const busyEdit = await fx.json('POST', '/api/apps/schedule', { id, every: 'every 15m', task: 'more often' });
    const busyDelete = await fx.json('POST', '/api/apps/delete', { id });
    fs.unlinkSync(lock);
    A.ok(busyOff.status === 400 && !busyOff.body.off && /still on/.test(busyOff.body.error) && /Try again/.test(busyOff.body.error), 'a busy store: Off says that it is still on: ' + JSON.stringify(busyOff.body));
    A.ok(busyEdit.status === 400 && /not changed/.test(busyEdit.body.error), 'a change says that nothing changed: ' + JSON.stringify(busyEdit.body));
    A.ok(busyDelete.status === 400 && /not deleted/.test(busyDelete.body.error), 'and the app is not deleted: ' + JSON.stringify(busyDelete.body));
    const stays = await owned(), shown = (await fx.json('GET', '/api/apps')).body.apps.find((a) => a.id === id).schedule;
    A.eq([stays.length, stays[0].enabled, shown.jobId, shown.every, shown.task], [1, true, s1.body.jobId, 'every 6h', 'refresh it twice as rarely'], 'the schedule and what the app shows of it are as they were');
    // the app's own record lost it (the station stopped between its two writes): shown all the same, and Off still ends it
    const record = path.join(appDir, 'app.json');
    fs.writeFileSync(record, JSON.stringify(Object.assign(JSON.parse(fs.readFileSync(record, 'utf8')), { schedule: null })));
    const found = (await fx.json('GET', '/api/apps')).body.apps.find((a) => a.id === id).schedule;
    A.eq([found && found.jobId, found && found.every, found && found.task], [s1.body.jobId, 'every 6h', 'refresh it twice as rarely'], 'a schedule its app forgot is still shown by the app');

    const off = await fx.json('POST', '/api/apps/schedule', { id, every: 'off' });
    A.ok(off.body.ok && off.body.off, '"off" stops it');
    const after = await fx.json('GET', '/api/cron');
    A.ok(!(after.body.jobs || []).some((j) => j.meta && j.meta.appId === id), 'and its routine is gone');
    const again = await fx.json('POST', '/api/apps/schedule', { id, every: 'off' });
    A.ok(again.body.ok && again.body.unchanged === true, '"off" when already off changes nothing');

    const ren = await fx.json('POST', '/api/apps/rename', { id, name: 'Daily Habits' });
    A.ok(ren.body.ok && ren.body.name === 'Daily Habits', 'rename');
    await fx.json('POST', '/api/apps/schedule', { id, every: 'every 1d', task: 'x' });
    const del = await fx.json('POST', '/api/apps/delete', { id });
    A.ok(del.status === 200, 'delete');
    const gone = await fx.json('GET', '/api/apps');
    const cronGone = await fx.json('GET', '/api/cron');
    A.ok(!gone.body.apps.some((a) => a.id === id) && !(cronGone.body.jobs || []).some((j) => j.meta && j.meta.appId === id), 'a deleted app and its routine are both gone');
    // a refresh whose app is gone (an older version could leave one behind): never started, and it says why
    const lost = (await fx.json('POST', '/api/apps', { name: 'Lost' })).body.app.id;
    const lostJob = (await fx.json('POST', '/api/apps/schedule', { id: lost, every: 'every 1h', task: 'x' })).body.jobId;
    fs.rmSync(path.join(fx.workspace, 'apps', lost), { recursive: true, force: true });
    const run = await fx.json('POST', '/api/cron/run', { id: lostJob, detach: true });
    A.ok(run.status === 409 && /app was deleted/.test(run.body.error), 'the refresh of a deleted app is refused before a run exists: ' + JSON.stringify(run.body));
    A.eq((await fx.json('POST', '/api/apps', { name: 'Lost' })).body.app.schedule, null, 'and a new app of that name does not inherit it');
    // BUILD and CHANGE, from the words of the real page to the request the model gets
    const m = await model();
    try {
      const ask = async (messages) => {
        const from = m.seen.length;
        const r = await fx.request('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: 'custom', baseUrl: m.base, key: 'k', model: 'fixture-model', agentId: 'agent', isTask: true, system: 'You are ULTRON.', messages }) });
        await r.text();
        const req = m.seen.slice(from).find((b) => (b.tools || []).length && lastUserWords(b.messages).trim() === messages[messages.length - 1].content);
        return { words: req ? lastUserWords(req.messages).trim() : 'NOT SENT', note: req ? runContextOf(req.messages) : '' };
      };
      const user = (content) => ({ role: 'user', content }), HOW = [/tool\.search "app"/, /app\.read/, /write index\.html with app\.write/, /app\.check/, /EXACTLY|exactly what/, /match the station/,
        /app\.schedule it FIRST \(before any web research\)/, /REAL content now with app\.publish/, /keep what they enter/, /keep what already works/, /in a sentence what it does/, /Today is /];
      const misses = (note, id) => HOW.concat(new RegExp('app id: ' + id + '\\)')).filter((x) => !x.test(note)).map(String);
      await fx.json('POST', '/api/apps', { name: 'Tide "Board"', description: 'show the tides' });
      const page = appsPage({ apps: (await fx.json('GET', '/api/apps')).body.apps }); await page.ui.load();
      const app = page.ui.list().find((a) => a.name === 'Tide "Board"');
      A.ok(page.ui.change(app.id, 'show the tides').ok, 'BUILD is sent');
      A.eq(page.sent[0], 'Build my new StarNet app "Tide "Board"" (app id: ' + app.id + ').\n\nshow the tides', 'the chat gets what the person asked for, and nothing else');
      const built = await ask([user(page.sent[0])]);
      A.eq([built.words, misses(built.note, app.id)], [page.sent[0], []], 'the model is sent every instruction, the id and the date in the note of the run');
      app.builtAt = 1; page.ui.change(app.id, 'make it blue');
      const later = [user(page.sent[0]), { role: 'assistant', content: 'It shows the tides.' }, user(page.sent[1])];
      A.eq(page.sent[1], 'Change my StarNet app "Tide "Board"" (app id: ' + app.id + '): make it blue', 'CHANGE says what the person typed');
      A.eq(misses((await ask(later)).note, app.id), [], 'a change is sent the instructions too');
      A.eq(misses((await ask(later.concat({ role: 'assistant', content: 'Done.' }, user('make the letters bigger')))).note, app.id), [], 'and so is a later message of the same chat, as when they stood in the first one');
      await fx.json('POST', '/api/apps/rename', { id: app.id, name: 'Sea' });
      A.eq(misses((await ask(later)).note, app.id), [], 'and after a rename');
      // the words of a chat outlive the name they were written with: a second app may carry it by now (12-25: the note then named that one)
      const heir = (await fx.json('POST', '/api/apps', { name: 'Tide "Board"' })).body.app; A.ok(heir.id !== app.id, 'control: another app has the first name now');
      A.eq(misses((await ask(later)).note, app.id), [], 'a message of the first app\'s chat still changes the first app');
      const twin = (await fx.json('POST', '/api/apps', { name: 'Sea' })).body.app;
      const two = appsPage({ apps: (await fx.json('GET', '/api/apps')).body.apps }); await two.ui.load(); two.ui.change(twin.id, 'show ships');
      A.ok(two.sent[0].startsWith('Build my new StarNet app "Sea" (app id: ' + twin.id + ').'), 'two apps of one name: the words say which: ' + two.sent[0]);
      A.eq(misses((await ask([user(two.sent[0])])).note, twin.id), [], 'and so does the note');
      A.eq([/STARNET APP "/.test((await ask([user('Build my new StarNet app "Nowhere" (app id: nowhere).\n\nx')])).note), /STARNET APP "/.test((await ask([user('Write a short list of tides')])).note)], [false, false], 'an app the station does not have, or any other request, gets no such note');
    } finally { m.server.closeAllConnections(); m.server.close(); }
    const bad = await fx.json('POST', '/api/apps/schedule', { id: '../x', every: 'every 1h', task: 't' });
    A.eq(bad.status, 400, 'a bad app id is refused');
  } finally { await fx.dispose(); }
  A.report('apps.http.test');
})().catch((e) => { console.error(e); process.exit(1); });
