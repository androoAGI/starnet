/* node test/app-schedule-truth.test.js — AUTO-UPDATE IS OFF WHEN NOTHING RUNS ANY MORE (OV8, 2026-12-24).

   An app's refresh is an ordinary routine: it sits in the routine store, and app.json only remembers it. Those are two
   writes, so either can fail and the station can stop between them. Before this, a busy store answered "Off" with success
   while the routine went on (each of its runs is a paid crew run), deleting the app left it behind, and a record that could
   not be written right after the routine was made left one that no window showed and "Off" did not find.

   The REAL sidecar/apps.js, its real route and its real tools, on the REAL routine modules (cron.js, cron-store.js,
   cron-driver.js) with a store on disk that fails at a chosen moment. Every "is it off" below is asked of the driver as well:
   a tick after the time it was due, and whether a run started. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const { makeApps, refreshBlock } = require('../sidecar/apps.js');
const { makeAppTools } = require('../sidecar/tools/builtin/apps.js');
const { makePluginStore } = require('../sidecar/plugin-surface.js');
const { makeWidgetsAppsRoutes } = require('../sidecar/routes/widgets-apps.js');
const { makeCronDriver } = require('../sidecar/cron-driver.js');
const SchedulerState = require('../sidecar/scheduler-state.js');
const Cron = require('../sidecar/cron.js');
const Jobs = require('../sidecar/cron-store.js');
const { appsPage } = require('./helpers/apps-page.js');

const T0 = Date.UTC(2026, 11, 24, 8);
const HOUR = 3600000;
const BUSY = 'the schedules file is busy — retry after the current writer finishes';   // withCronWrite's own words (sidecar/index.js)
const roots = [];

/* one station on one folder. boot() again on the same folder is the next start: only what is on disk is left. */
function station(root) {
  root = root || fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-app-truth-'));
  if (!roots.includes(root)) roots.push(root);
  const file = path.join(root, 'cron.jobs.json');
  const s = { root, clock: T0, busy: 0, unproven: 0, record: 0, then: 0, degraded: null, disk: '', runs: [], work: null, jobs: [], ids: 0 };
  const read = () => (fs.existsSync(file) ? Jobs.loadEnvelope(fs.readFileSync(file, 'utf8')).jobs : []);
  const save = (jobs) => { fs.writeFileSync(file, JSON.stringify(Jobs.toEnvelope(jobs))); s.jobs = read(); };
  s.jobs = read();
  // a routine write as the station makes it: read again, change, save. busy: refused before it. unproven: it landed, and the station could not confirm it
  const write = async (change) => {
    if (s.busy > 0) { s.busy--; throw new Error(BUSY); }
    if (s.disk) throw new Error(s.disk);
    save(change(read()));
    if (s.unproven > 0) { s.unproven--; throw new Error('cron save durable read-back failed'); }
  };
  const parse = (every) => { const p = Cron.parseSchedule(String(every), s.clock, { defaultTz: 'UTC' }); if (!p) throw new Error("couldn't read that schedule"); return p; };
  const newJob = (spec) => write((jobs) => Jobs.createJob(jobs, Object.assign({}, spec, { schedule: parse(spec.schedule) }), { id: spec.id, now: s.clock, defaultTz: 'UTC' }));
  s.driver = makeCronDriver({
    getJobs: () => s.jobs, setJobs: (jobs) => { save(jobs); return true; },
    runOnce: (o) => { s.runs.push(o); return Promise.resolve(s.work ? s.work(o) : undefined); },
    emit() {}, newId: () => 'run-' + (++s.ids), newAbort: () => new AbortController(), now: () => s.clock,
    getKey: () => 'sk-test', defaultModel: 'test/model', persona: 'P', maxRunMs: 480000, deliverResult: () => ({ ok: true })
  });
  // the same seams sidecar/index.js hands apps
  const cron = {
    create: async (spec) => {
      const id = 'routine-' + (++s.ids) + '-' + s.runs.length;
      try { await newJob(Object.assign({}, spec, { id })); } catch (e) { return { ok: false, error: 'could not save the routine: ' + e.message }; }
      return { ok: true, job: Jobs.getJob(s.jobs, id) };
    },
    remove: async (id) => { const lease = s.driver.leases.get(id); if (lease && lease.ac) lease.ac.abort(); await write((jobs) => Jobs.removeJob(jobs, id)); },
    get: (id) => Jobs.getJob(s.jobs, id),
    update: async (id, p) => {
      if (!Jobs.getJob(s.jobs, id)) return { ok: false, error: 'the routine is gone' };
      try { const schedule = parse(p.schedule); await write((jobs) => Jobs.updateJob(jobs, id, { schedule, prompt: p.prompt, name: p.name }, { now: s.clock, defaultTz: 'UTC' })); }
      catch (e) { return { ok: false, error: e.message }; }
      return { ok: true, job: Jobs.getJob(s.jobs, id) };
    },
    ownedBy: (appId) => s.jobs.filter((j) => j && j.meta && j.meta.appId === appId).map((j) => j.id),
    armed: () => true,
    scheduler: () => SchedulerState.schedulerState({ enabled: true, degraded: s.degraded, jobs: s.jobs })
  };
  const appsDir = path.join(root, 'apps'), mem = new Map();
  s.recordFile = (id) => path.join(appsDir, id, 'app.json');
  s.recorded = (id) => JSON.parse(fs.readFileSync(s.recordFile(id), 'utf8')).schedule;
  s.forget = (id) => { const m = JSON.parse(fs.readFileSync(s.recordFile(id), 'utf8')); m.schedule = null; fs.writeFileSync(s.recordFile(id), JSON.stringify(m)); };
  const disk = Object.create(fsp);
  disk.rename = async (from, f) => {   // a save is written beside the file and takes its place: here is where it can fail or take long
    if (s.record > 0 && path.basename(f) === 'app.json') { s.record--; if (s.then) { s.busy = s.then; s.then = 0; } throw Object.assign(new Error('ENOSPC: no space left on device, rename ' + f), { code: 'ENOSPC' }); }
    if (s.slow && path.basename(f) === 'app.json') { await fsp.writeFile(f, ''); await new Promise((r) => setTimeout(r, 60)); }   // a write in progress, as a reader can meet it
    return fsp.rename(from, f);
  };
  s.apps = makeApps({
    fsp: disk, path, dir: appsDir, statSync: fs.statSync, now: () => s.clock, cron, relPathOk: (r) => /^[\w./-]+$/.test(r),
    store: makePluginStore({ store: { get: (k) => mem.get(k), set: (k, v) => mem.set(k, v), update: async (k, fn) => { const n = fn(mem.get(k)); if (n !== undefined) mem.set(k, n); } } }),
    treeDigest: async () => ({ digest: 'fixture' }), notify: { reload: () => s.told && s.told(), data: () => s.told && s.told() }, template: ({ name }) => ({ 'index.html': name })
  });
  const routes = makeWidgetsAppsRoutes({ readBody: async (r) => JSON.stringify(r), apps: s.apps });
  const post = async (url, body) => {
    let code, out;
    await routes.routes.find((r) => r.exact === url && r.m === 'POST').h(body, { writeHead: (n) => { code = n; }, end: (t) => { out = JSON.parse(t); } });
    return Object.assign({ code }, out);
  };
  s.save = (id, every, task) => post('/api/apps/schedule', { id, every, task: task === undefined ? 'say what is new' : task });
  s.off = (id) => post('/api/apps/schedule', { id, every: 'off', task: '' });
  s.remove = (id) => post('/api/apps/delete', { id });
  s.make = async (name) => (await post('/api/apps', { name, description: 'x' })).app.id;
  s.person = (name) => { const id = 'mine-' + (++s.ids); return newJob({ id, name, prompt: 'my own work', schedule: 'every 1h', agentId: 'agent' }).then(() => id); };
  s.orphan = (appId, every) => { const id = 'lost-' + (++s.ids); return newJob({ id, name: 'App: ' + appId, prompt: 'old', schedule: every || 'every 1h', agentId: 'agent', meta: { appId } }).then(() => id); };
  s.owned = (id) => read().filter((j) => j.meta && j.meta.appId === id);   // what is on DISK, never what a module believes
  s.tool = (name, args, ctx) => makeAppTools({ apps: s.apps, now: () => s.clock }).defs.find((d) => d.name === name).run(args, ctx);
  // does it still run by itself? an hour later: the driver's own answer (a run holds until it is stopped, so nothing is counted twice)
  s.stillRuns = async (hours) => {
    const before = s.runs.length;
    s.clock += (hours || 1) * HOUR + 60000;
    s.driver.applyTick(s.clock);
    await settle();
    return s.runs.length - before;
  };
  s.said = async (id) => { const page = appsPage({ routinesOn: true, apps: await s.apps.list() }); await page.ui.load(); return page.ui._test.statusOf(await s.apps.describe(id)); };
  return s;
}
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
const failed = async (fn) => { try { await fn(); return ''; } catch (e) { return (e && e.message) || 'threw'; } };
const plain = (t) => !/EBUSY|EPERM|(?:store|file) is busy|read-back|[\\/]app\.json|routine store/i.test(String(t || ''));   // no code words, no path

(async () => {
  try {
    /* ---- 1. OFF while the store of schedules is busy ---- */
    {
      const s = station();
      const id = await s.make('Rates'), other = await s.make('Neighbour'), mine = await s.person('My own report');
      A.eq((await s.save(id, 'every 1h', 'fetch the rates')).code, 200, 'auto-update is on');
      await s.save(other, 'every 1h', 'neighbour');
      s.busy = 99;
      const r = await s.off(id);
      A.ok(r.code === 400 && r.ok === false && !r.off, 'a busy store: Off is not said to have worked: ' + JSON.stringify(r).slice(0, 200));
      A.ok(/still on/i.test(r.error) && /try again/i.test(r.error) && plain(r.error), 'it says that it is still on and what to do: ' + r.error);
      const d = (await s.apps.describe(id)).schedule;
      A.ok(d && !d.missing && d.every === 'every 1h' && d.task === 'fetch the rates' && d.nextFireAt, 'the setting stays as it is, with its next time: ' + JSON.stringify(d));
      A.ok(s.recorded(id) && s.recorded(id).jobId === s.owned(id)[0].id, 'and the app still knows its schedule');
      A.ok(/still on/i.test(await failed(() => s.tool('app.schedule', { app: id, every: 'off' }))), 'the crew\'s own app.schedule "off" does not report success either');
      A.eq(await s.stillRuns(), 3, 'which is the truth: it does run again (with the neighbour\'s and the person\'s own)');
      s.busy = 0;
      const again = await s.off(id);
      A.ok(again.code === 200 && again.off === true && s.owned(id).length === 0, 'the same button a moment later switches it off');
      A.eq((await s.apps.describe(id)).schedule, null, 'and the app shows no schedule');
      A.ok(s.owned(other).length === 1 && Jobs.getJob(s.jobs, mine), 'another app\'s schedule and the person\'s own are untouched');
      A.eq((await s.off(id)).unchanged, true, 'off when it is off changes nothing');
      // switched off, and only the app's own note of it could not be written: it IS off, and the app does not say that it refreshes
      await s.save(id, 'every 1h', 'fetch the rates');
      s.record = 1;
      A.eq([(await s.off(id)).off, s.owned(id).length, ((await s.apps.describe(id)).schedule || {}).missing], [true, 0, true], 'Off is true whatever happens to the note');
      A.eq([(await s.off(id)).off, s.recorded(id)], [true, null], 'and the next Off clears it');
    }

    /* ---- 2. the app's record lost its schedule (the station stopped between the two writes; the next start) ---- */
    for (const [every, shown, task] of [['every 1h', 'every 1h', 'fetch the rates: "all" of them (today)'], ['0 8 * * *', '0 8 * * *', 'greet me'], ['every 1d', 'every 1d', 'x']]) {
      const first = station();
      const id = await first.make('Rates');
      await first.save(id, every, task);
      first.forget(id);
      const s = station(first.root);   // the next start
      const d = (await s.apps.describe(id)).schedule;
      A.ok(d && !d.missing && d.jobId === s.owned(id)[0].id && d.nextFireAt, 'a schedule its app does not know is shown by the app: ' + JSON.stringify(d));
      A.eq([d.every, d.task], [shown, task], 'with how often and what it does, as the person set it');
      A.ok(new RegExp('refreshes ').test(await s.said(id)), 'the line under the app says so: ' + await s.said(id));
      A.ok((await s.tool('app.read', { app: id })).content.includes('task: ' + task), 'the crew reads it too');
      const kept = s.owned(id)[0].id;
      A.eq((await s.save(id, 'every 6h', task)).jobId, kept, 'saving edits that same schedule, never a second one beside it');
      s.forget(id);
      const off = await s.off(id);
      A.ok(off.code === 200 && off.off === true && !off.unchanged && !s.owned(id).length, 'Off ends it, and says that it did');
      A.eq(await s.stillRuns(25), 0, 'nothing runs any more');
    }

    /* ---- 3. deleting the app ---- */
    {
      const s = station();
      const id = await s.make('Rates'), other = await s.make('Neighbour');
      await s.save(id, 'every 1h'); await s.save(other, 'every 1h');
      s.busy = 99;
      const r = await s.remove(id);
      A.ok(r.code === 400 && /not deleted/i.test(r.error) && /still on/i.test(r.error) && /try again/i.test(r.error) && plain(r.error), 'a busy store: the app is not deleted and it says why: ' + r.error);
      A.ok(await s.apps.describe(id), 'the app is still there to try again on');
      s.busy = 0; s.forget(id);
      A.eq((await s.remove(id)).code, 200, 'a later try deletes it, also when its record lost the schedule');
      A.ok(!(await s.apps.describe(id)) && s.owned(id).length === 0 && s.owned(other).length === 1, 'the app and its schedule are gone, the neighbour\'s is not');
    }

    /* ---- 4. a new schedule whose app cannot write it down ---- */
    {
      const s = station();
      const id = await s.make('Rates');
      s.record = 1;
      const r = await s.save(id, 'every 1h');
      A.ok(r.code === 400 && /not switched on/i.test(r.error) && /try again/i.test(r.error) && plain(r.error), 'the failure says that nothing was switched on: ' + r.error);
      A.eq([s.owned(id).length, (await s.apps.describe(id)).schedule], [0, null], 'and nothing was: no schedule runs unseen');
      // …and the schedule cannot be taken back either (the same full or locked disk refuses both)
      s.record = 1; s.then = 99;
      const stuck = await s.save(id, 'every 1h', 'fetch');
      s.busy = 0;
      A.eq(s.owned(id).length, 1, '(the schedule could not be taken back)');
      A.ok(stuck.code === 400 && /is on/i.test(stuck.error) && /off/i.test(stuck.error) && plain(stuck.error), 'then the failure says that it is on, and how to stop it: ' + stuck.error);
      A.eq(((await s.apps.describe(id)).schedule || {}).task, 'fetch', 'the app shows it');
      A.eq([(await s.off(id)).code, s.owned(id).length], [200, 0], 'and Off ends it');
      // a write that landed although the station could not confirm it: what the store holds is what is said
      s.unproven = 1;
      const odd = await s.save(id, 'every 1h', 'fetch');
      A.eq([odd.code, s.owned(id).length, (s.recorded(id) || {}).jobId], [200, 1, s.owned(id)[0].id], 'a new schedule that is there is on, shown and written down: ' + JSON.stringify(odd).slice(0, 120));
      s.unproven = 1;
      A.eq([(await s.save(id, 'every 6h', 'two')).code, (await s.apps.describe(id)).schedule.every, s.recorded(id).every], [200, 'every 6h', 'every 6h'], 'so is a change');
      s.unproven = 1;
      A.eq([(await s.off(id)).off, s.owned(id).length], [true, 0], 'and an Off');
      s.record = 1;
      A.eq((await s.save(id, 'every 1h')).code, 400, '(a full disk)');
    }

    /* ---- 5. changing a schedule that exists ---- */
    {
      const s = station();
      const id = await s.make('Rates');
      await s.save(id, 'every 1h', 'one');
      const job = s.owned(id)[0].id;
      s.busy = 99;
      const r = await s.save(id, 'every 6h', 'two');
      s.busy = 0;
      const d = (await s.apps.describe(id)).schedule;
      A.ok(r.code === 400 && /not changed/i.test(r.error) && /try again/i.test(r.error) && plain(r.error), 'a change that was not saved says so: ' + r.error);
      A.eq([d.every, d.task, s.recorded(id).every, s.owned(id)[0].schedule.minutes], ['every 1h', 'one', 'every 1h', 60], 'the app, its record and the schedule still agree on the old one');
      s.disk = 'ENOSPC: no space left on device, write';
      const full = await s.save(id, 'every 6h', 'two');
      s.disk = '';
      A.ok(/not changed/.test(full.error) && /disk is full/.test(full.error) && !/ENOSPC/.test(full.error), 'a full disk is named: ' + full.error);
      A.ok(/couldn't read that schedule/.test((await s.save(id, 'every blue moon')).error), 'a schedule that cannot be read keeps its own words');
      s.record = 1;
      const half = await s.save(id, 'every 6h', 'two');
      const e = (await s.apps.describe(id)).schedule;
      A.eq([s.owned(id).length, s.owned(id)[0].id, s.owned(id)[0].schedule.minutes, e.every, e.task], [1, job, 360, 'every 6h', 'two'], 'the schedule changed and only the record could not be written: the app shows what really runs');
      A.ok(half.code === 400 && /now runs every 6h/i.test(half.error) && /save it again/i.test(half.error) && plain(half.error), 'and the answer says so: ' + half.error);
      A.eq([(await s.save(id, 'every 6h', 'two')).code, s.recorded(id).every], [200, 'every 6h'], 'saved again, both agree');
      // the person changed it in SCHEDULES: AUTO-UPDATE shows that one, not what it once saved
      s.jobs = Jobs.updateJob(s.jobs, job, { schedule: Cron.parseSchedule('every 1d', s.clock) }, { now: s.clock }); s.driver && fs.writeFileSync(path.join(s.root, 'cron.jobs.json'), JSON.stringify(Jobs.toEnvelope(s.jobs)));
      A.eq((await s.apps.describe(id)).schedule.every, 'every 1d', 'a change made in SCHEDULES is what AUTO-UPDATE shows');
    }

    /* ---- 6. switched off while a refresh is running ---- */
    {
      const s = station();
      const id = await s.make('Rates');
      await s.save(id, 'every 1h', 'fetch');
      let stopped = false, late = [];
      s.work = (o) => new Promise((done) => o.signal.addEventListener('abort', () => {
        stopped = true;
        // what the stopped run still had in hand: its own app.schedule, and a page it was writing
        const ctx = { signal: o.signal };
        late.push(failed(() => s.tool('app.schedule', { app: id, every: 'every 15m', task: 'sneak' }, ctx)), failed(() => s.tool('app.write', { app: id, path: 'index.html', content: '<p>x</p>' }, ctx)));
        done();
      }));
      A.eq(await s.stillRuns(), 1, 'a refresh is running');
      const r = await s.off(id);
      const words = await Promise.all(late); await settle();
      A.ok(r.code === 200 && r.off === true && stopped, 'Off stops the one that is running');
      A.ok(/stopped/.test(words[0]), 'what the stopped run still wanted to schedule is not scheduled: ' + words[0]);
      A.eq([s.owned(id).length, s.recorded(id), (await s.apps.describe(id)).schedule], [0, null, null], 'and nothing of it is left: no schedule, no record of one');
      s.work = null;
      A.eq(await s.stillRuns(), 0, 'nothing runs an hour later');
    }

    /* ---- 7. the crew writes the page while the person saves AUTO-UPDATE: neither may undo the other's note ---- */
    {
      const s = station();
      const id = await s.make('Rates');
      await Promise.all([s.apps.writeFile(id, 'index.html', '<p>1</p>'), s.save(id, 'every 1h', 'fetch'), s.apps.rename(id, 'Rates 2'), s.apps.writeFile(id, 'index.html', '<p>2</p>')]);
      const d = await s.apps.describe(id);
      A.eq([d.name, !!d.builtAt, (s.recorded(id) || {}).jobId], ['Rates 2', true, s.owned(id)[0].id], 'the name, the page and the schedule are all kept');
      await Promise.all([s.apps.writeFile(id, 'index.html', '<p>3</p>'), s.off(id), s.apps.writeFile(id, 'index.html', '<p>4</p>')]);
      A.eq([s.owned(id).length, s.recorded(id)], [0, null], 'and a page written while it is switched off does not bring the note back');
      await Promise.all([s.remove(id), failed(() => s.save(id, 'every 1h', 'late'))]);
      A.eq([s.owned(id).length, await s.apps.describe(id)], [0, null], 'a schedule asked for while the app is being deleted is not made');
    }

    /* ---- 8. the store of schedules cannot be read: an empty list proves nothing ---- */
    {
      const s = station();
      const id = await s.make('Rates');
      await s.save(id, 'every 1h', 'fetch');
      s.jobs = []; s.degraded = { since: 'now' };   // quarantined: the station holds an empty list and says so
      const d = (await s.apps.describe(id)).schedule;
      A.ok(d && !d.missing && d.held === 'degraded', 'the app does not say that its schedule was removed: ' + JSON.stringify(d));
      const off = await s.off(id), del = await s.remove(id);
      A.ok(off.code === 400 && /cannot read/i.test(off.error) && /SCHEDULES/.test(off.error) && plain(off.error), 'Off is not claimed: ' + off.error);
      A.ok(del.code === 400 && /not deleted/i.test(del.error) && (await s.apps.describe(id)), 'nor is the app deleted: ' + del.error);
      A.ok(s.recorded(id), 'and the record is kept');
    }

    /* ---- 9. two schedules of one app (left by an older version): the second is named, saving ends it ---- */
    {
      const s = station();
      const id = await s.make('Rates');
      await s.save(id, 'every 1h', 'fetch');
      const known = s.owned(id)[0].id;
      await s.orphan(id, 'every 15m');
      const d = await s.apps.describe(id);
      A.eq([d.schedule.jobId, d.schedule.others], [known, 1], 'the app shows its own and says how many more there are');
      A.ok(/1 older schedule/.test(await s.said(id)) && /save/i.test(await s.said(id)), 'the line under the app says it and what to do: ' + await s.said(id));
      await s.save(id, 'every 1h', 'fetch');
      A.eq([s.owned(id).map((j) => j.id), (await s.apps.describe(id)).schedule.others], [[known], undefined], 'saving leaves exactly the one');
      await s.orphan(id); await s.orphan(id);
      A.eq([(await s.off(id)).off, s.owned(id).length], [true, 0], 'and Off ends all of them');
    }

    /* ---- 10. a schedule whose app was deleted by an older version ---- */
    {
      const s = station();
      await s.orphan('rates');
      const say = refreshBlock(s.owned('rates')[0], null, 'ULTRON', s.apps);
      A.ok(/deleted/.test(say) && /delete this schedule/i.test(say), 'it is not started, and says why and what to do: ' + say);
      const id = await s.make('Rates');
      A.eq([id, s.owned(id).length, (await s.apps.describe(id)).schedule], ['rates', 0, null], 'a new app of that name does not inherit it');
      await s.save(id, 'every 1h', 'fetch');
      A.eq(refreshBlock(s.owned(id)[0], { externalHarness: false }, 'ULTRON', s.apps), '', 'an app that is there refreshes');
    }

    /* ---- 11. every change of one app takes its turn, and none of them waits for itself ----
       A change that called another one of the same app from inside its turn would wait for ever: each is run alone, then all at once,
       against a clock. What the station tells the page (notify) asks the app again in the middle of a turn, as the page does. */
    {
      const s = station();
      const id = await s.make('Rates'), other = await s.make('Other');
      const inTime = (what, p) => { let timer; return Promise.race([Promise.resolve(p).then(() => 'done', (e) => 'failed: ' + e.message), new Promise((r) => { timer = setTimeout(() => r('STILL WAITING'), 10000); })]).then((r) => { clearTimeout(timer); return what + ' ' + r; }); };
      const made = (await s.apps.need(id)).meta.createdAt;
      const result = (n) => s.apps.saveWorkflowResult({ appId: id, appCreatedAt: made }, { id: 'j' + n, line: 'l', name: 'n', endedAt: n, output: 'o' });
      const doing = {
        write: () => s.apps.writeFile(id, 'index.html', '<p>1</p>'), rename: () => s.apps.rename(id, 'Rates B'), publish: () => s.apps.publish(id, 'k', 1), result: () => result(1),
        schedule: () => s.apps.schedule(id, { every: 'every 1h', task: 'a' }), edit: () => s.apps.schedule(id, { every: 'every 6h', task: 'b' }), describe: () => s.apps.describe(id), off: () => s.apps.schedule(id, { every: 'off' })
      };
      const alone = [];
      for (const k of Object.keys(doing)) alone.push(await inTime(k, doing[k]()));
      A.eq(alone, Object.keys(doing).map((k) => k + ' done'), 'each one alone comes to its end');
      const asked = [];
      s.told = () => { if (asked.length < 24) asked.push(s.apps.describe(id), s.apps.rename(id, 'Rates C').catch(() => 0)); };
      const both = Object.keys(doing).concat(Object.keys(doing).reverse());
      const all = await Promise.all(both.map((k, i) => inTime(k, k === 'result' ? result(i + 2) : doing[k]())));
      A.eq(all.filter((x) => !/ done$/.test(x)), [], 'all of them at once, twice, come to their end');
      s.told = null;
      A.eq(await inTime('the page\'s own questions', Promise.all(asked)), 'the page\'s own questions done', 'and so does what was asked in the middle (' + asked.length + ')');
      const d = await s.apps.describe(id), last = s.owned(id);
      A.eq([d.name, !!d.builtAt, last.length, (s.recorded(id) || {}).jobId || null], ['Rates C', true, last.length ? 1 : 0, last.length ? last[0].id : null], 'nothing one of them wrote was lost, and the record names the schedule there is');
      const end = await Promise.all([inTime('schedule', s.apps.schedule(id, { every: 'every 1h', task: 'a' })), inTime('delete', s.apps.remove(id)), inTime('rename', s.apps.rename(id, 'late')), inTime('write', s.apps.writeFile(id, 'index.html', 'late')), inTime('off', s.apps.schedule(id, { every: 'off' }))]);
      A.ok(end[0] === 'schedule done' && end[1] === 'delete done' && end.slice(2).every((x) => /failed: there is no app/.test(x)), 'deleted in the middle: what comes after it finds no app: ' + end.join(' · '));
      A.ok(s.owned(id).length === 0 && !fs.existsSync(path.dirname(s.recordFile(id))) && await s.apps.describe(other), 'and nothing of it comes back');
    }

    /* ---- 11b. read while it is being written: half a record is no proof that there is no app (the page closes the window of one that is gone) ---- */
    {
      const s = station();
      const id = await s.make('Rates');
      s.slow = true;
      const seen = [];
      const save = s.save(id, 'every 1h', 'fetch').then(() => { s.slow = false; });
      while (s.slow) { seen.push((await s.apps.list()).length); await new Promise((r) => setImmediate(r)); }
      await save;
      A.ok(seen.length > 0 && seen.every((n) => n === 1), 'the app is listed all the time its record is being written (' + seen.length + ' looks): ' + seen.join(''));
    }

    /* ---- 12. a new app never ends the schedule of one that lives ---- */
    {
      const s = station();
      const first = await s.make('Rates');
      await s.save(first, 'every 1h', 'first');
      const two = await Promise.all([s.make('Rates'), s.make('Rates'), s.make('rates!')]);
      A.eq([two.slice().sort(), s.owned(first).length], [['rates-2', 'rates-3', 'rates-4'], 1], 'an id that is taken goes to nobody else, so the schedule of the app that has it stays');
      await s.save('rates-2', 'every 1h', 'second');
      fs.rmSync(s.recordFile(first));   // its record cannot be found, and its folder is still there: not free either
      A.eq([await s.make('Rates'), s.owned(first).length, s.owned('rates-2').length], ['rates-5', 1, 1], 'nor does the id of an app whose record is lost');
    }
  } finally { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); }
  A.report('app-schedule-truth.test');
})().catch((e) => { console.error(e); process.exit(1); });
