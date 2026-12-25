/* sidecar/apps.js — APPS: describe what you want, get a real app inside StarNet (2026-09-29).

   "I want a habit tracker" / "a dashboard of my crew's week" / "a pomodoro timer that looks like an arcade cabinet" →
   a window in the station that the crew builds from those words. No manifests, approvals, terminals or folders to
   think about: an app is
     · a PAGE the crew writes (HTML with the station kit — served sandboxed, scripts only, NO network),
     · its DATA (a private store the page reads; the crew publishes into it with app.publish),
     · an optional SCHEDULE (an ordinary routine that runs the app's task and publishes the result), for an app
       that should update by itself; you just open the window.
   Changing it is vibe coding: describe the change, the crew rewrites the page.

   WHY NO APPROVAL STEP: an app page can only draw. Its frame is an opaque-origin sandbox with the network switched
   off (connect-src/form-action 'none', no popups — the /plugin-draft/ lockdown), it cannot read the station, its
   token or other apps, and the only data it ever sees is what its own scheduled run published. Anything that
   touches the world (the web research, a write somewhere) happens in an ordinary crew run under the station's
   normal consent and taint rules — never in the page. (Code that runs in the station with full power is what
   plugins are for; apps never have any.)

   makeApps({ fsp, path, dir, store, treeDigest, relPathOk, now, template, cron, notify, statSync? }) -> api */
'use strict';
const SchedulerState = require('./scheduler-state.js');
const { note } = require('./failopen.js');
const { writeAtomicAsync } = require('./persist/write-async.js');
const { isTemp } = require('./persist/names.js');
const LineJobs = require('./routing/linejobs.js');

const ID_RX = /^[a-z0-9][a-z0-9-]{0,47}$/;
const MAX_FILE = 512 * 1024, MAX_FILES = 48, MAX_TOTAL = 6 * 1024 * 1024;
const TEXT_EXT = /\.(?:html?|css|m?js|json|svg|txt|md)$/i;
const META_KEY = '_meta';
const RESULTS_KEY = 'starnet.workflowResults.v1';
const { makeKeyedMutex } = require('./durable-store.js');

function slugify(name) {
  return String(name || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'app';
}
function jsonOr(text) { try { return JSON.parse(text); } catch (_) { return text; } }   // plain text stays text
/* refreshBlock(job, profile, agentName, apps?) -> '' | why — an app's refresh works with the app tools, and an outside agent (Antigravity) has
   none of them: it acts with its own (agy/crew-mcp.js). Such a refresh is not started (cron-driver cannotRun; Run Now asks too). Read
   live, so the reason is gone the moment the agent has another model. Nor is one whose app is gone: before 0.17 a deleted app could leave
   its routine behind, and every run of it was paid for and could reach no app. */
function refreshBlock(job, profile, agentName, apps) {
  const appId = job && job.meta && job.meta.appId;
  if (!appId) return '';
  if (apps && apps.gone(appId)) return 'Its app was deleted, so this refresh does not run. You can delete this schedule.';
  if (!(profile && profile.externalHarness)) return '';
  const who = plain(agentName, 60) || 'Your Overseer';
  return who + ' runs on ' + profile.name + ', which cannot refresh StarNet apps. Give ' + who + ' another model and refreshes start again by themselves.';
}
function plain(s, max) { return String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max); }

function makeApps(deps) {
  const { fsp, path: P, dir, store, treeDigest, relPathOk } = deps;
  if (typeof deps.now !== 'function') throw new Error('apps requires an injected clock { now }');
  const now = deps.now;
  const template = deps.template;          // ({ id, name, description }) -> { 'index.html': text }
  const cron = deps.cron || null;          // { create(spec) -> {ok, job|error}, remove(jobId), get(jobId) -> job|null, armed() -> bool, blocked?(job) -> '' | why }
  const notify = deps.notify || { reload() {}, data() {} };
  // ONE change at a time per app: every one of them reads app.json, changes it and writes it back, so two at once lost the
  // one that was written first (a page written while AUTO-UPDATE was saved dropped the schedule from the record)
  const appWrites = makeKeyedMutex();
  const locked = (id, fn) => { const key = String(id || '').trim(); return appWrites.run(key, () => fn(key)); };
  const appDir = (id) => P.join(dir, id);
  const idOk = (id) => ID_RX.test(String(id || ''));
  /* WHOSE ROUTINE (OV8, 2026-12-24). The routine store is the truth and app.json only remembers it: they are two writes, so either can
     fail and the station can stop between them. Everything an app says or does about its refresh is therefore asked of the routines that
     carry its id (meta.appId, never a job id from app.json alone: that could name anybody's). One the record never learned of is shown
     and can be switched off like any other.
     ownedJobs(id, meta) -> jobs, the one the record names first, then one that is on, then a paused one. */
  function ownedJobs(id, meta) {
    if (!cron) return [];
    const known = (meta && meta.schedule && meta.schedule.jobId) || null;
    const ids = new Set(typeof cron.ownedBy === 'function' ? cron.ownedBy(id) : []);
    if (known) ids.add(known);
    const rank = (j) => (j.id === known ? 0 : j.enabled !== false ? 1 : 2);
    return [...ids].map((j) => cron.get(j)).filter((j) => j && j.meta && j.meta.appId === id).sort((a, b) => rank(a) - rank(b));
  }
  // a routine store that could not be read lists nothing, which proves nothing about what is scheduled
  const unread = () => !!cron && typeof cron.scheduler === 'function' && !!(cron.scheduler() || {}).degraded;
  // how often and what for, from the routine itself: a cadence cron.js reads back, and the task out of the prompt routinePrompt() wrote
  const notedFor = (job, meta) => (meta.schedule && meta.schedule.jobId === job.id ? meta.schedule : {});
  function everyOf(job, meta) {
    const s = job.schedule;
    if (!s || typeof s !== 'object') return String(s || job.scheduleDisplay || '');
    return s.kind === 'cron' ? s.expr : s.kind === 'once' ? notedFor(job, meta).every || new Date(s.runAt).toISOString() : s.display;
  }
  function taskOf(job, meta) {
    const m = /^TASK \([^)\n]*\): (.*)$/m.exec(String(job.prompt || ''));
    return m ? m[1] : notedFor(job, meta).task || '';
  }
  const digests = new Map();   // id -> { rec, at }
  const gens = new Map();      // id -> n, bumped by every write: an in-flight record() must not cache a pre-write digest
  const dirty = (id) => { gens.set(id, (gens.get(id) || 0) + 1); digests.delete(id); };

  // a record that is being written reads as half a file, which is no proof that there is no app: the reader waits for that write, and
  // reads again when one came in between
  const writing = new Map();   // id -> the write in its folder going on
  // beside the file and then in its place: a crash, a forced quit or a full disk while it is saved leaves the page or the record as it was
  async function save(id, file, text) {
    let ended;
    writing.set(id, new Promise((r) => { ended = r; }));   // readers wait for its end; whether it worked is the writer's to say
    try { await writeAtomicAsync({ fsp, path: P }, file, text); }
    finally { writing.delete(id); dirty(id); ended(); }
  }
  async function readMeta(id) {
    for (;;) {
      await writing.get(id);
      const gen = gens.get(id) || 0;
      try { return JSON.parse(await fsp.readFile(P.join(appDir(id), 'app.json'), 'utf8')); }
      catch (_) { if (!writing.has(id) && (gens.get(id) || 0) === gen) return null; }
    }
  }
  const writeMeta = (id, meta) => save(id, P.join(appDir(id), 'app.json'), JSON.stringify(meta, null, 2) + '\n');
  async function need(id) {
    const a = String(id || '').trim();
    if (!idOk(a)) throw new Error('`app` is the app id, like "habit-tracker"');
    const meta = await readMeta(a);
    if (!meta) throw new Error('there is no app "' + a + '" — see the APPS window, or create it with app.create');
    return { id: a, meta };
  }

  /* record(id) -> { id, dir, digest } — the serving record. The digest (of every file) is in the page URL, so a page
     the crew just rewrote is a new URL: the open window reloads onto it, never a stale cached page. */
  async function record(id) {
    if (!idOk(id)) return null;
    const c = digests.get(id);
    if (c && now() - c.at < 1500 && now() >= c.at) return c.rec;
    for (;;) {   // a folder seen in the middle of a save holds the file being written too: its digest would reload the open window for nothing
      await writing.get(id);
      const gen = gens.get(id) || 0;
      const tree = await treeDigest(appDir(id));
      if (writing.has(id) || (gens.get(id) || 0) !== gen) continue;
      const rec = tree.error ? null : { id, dir: appDir(id), digest: tree.digest };
      digests.set(id, { rec, at: now() });
      return rec;
    }
  }

  async function listFiles(id) {
    const base = appDir(id), out = [];
    async function walk(d, rel, depth) {
      if (depth > 6) return;
      let names = [];
      try { names = (await fsp.readdir(d)).sort(); } catch (_) { return; }
      for (const n of names) {
        if (isTemp(n)) continue;   // what a killed save left behind is no file of the app
        const abs = P.join(d, n), r = rel ? rel + '/' + n : n;
        const st = await fsp.lstat(abs);
        if (st.isSymbolicLink()) continue;
        if (st.isDirectory()) await walk(abs, r, depth + 1);
        else if (st.isFile()) out.push({ path: r, bytes: st.size });
      }
    }
    await walk(base, '', 0);
    return out;
  }

  // ---- lifecycle ------------------------------------------------------------------------------------------------
  // The id of a deleted app is never given out again: its old chat still names that id to the agent, so a new app of the same name
  // would be changed by a message meant for the old one. One id per line, beside the app folders.
  const usedFile = P.join(dir, '.deleted-ids');
  async function usedIds() {
    try { return new Set((await fsp.readFile(usedFile, 'utf8')).split('\n').filter(Boolean)); }
    catch (e) { if (e && e.code === 'ENOENT') return new Set(); throw e; }
  }
  // two apps deleted at once: one after the other, or the later list would miss the earlier id (no app can have this key as its id)
  const markUsed = (id) => appWrites.run('.deleted-ids', async () => writeAtomicAsync({ fsp, path: P }, usedFile, [...(await usedIds()).add(id)].join('\n') + '\n'));
  async function create(spec) {
    const name = plain(spec && spec.name, 60);
    if (!name) throw new Error('give the app a name');
    const description = plain(spec && spec.description, 1500);
    await fsp.mkdir(dir, { recursive: true });
    let id = slugify(name), n = 1;
    const used = await usedIds();
    // mkdir WITHOUT recursive claims the id atomically: two creates of the same name can never share a folder
    for (;;) {
      try { if (used.has(id)) throw Object.assign(new Error('the id "' + id + '" was a deleted app\'s'), { code: 'EEXIST' }); await fsp.mkdir(appDir(id)); break; }
      catch (e) { if (!e || e.code !== 'EEXIST' || n > 200 + used.size) throw e; id = slugify(name).slice(0, 44) + '-' + (++n); }
    }
    // it starts with no schedule: a routine an older version left behind for a deleted app of this name is not this app's
    if ((await stopAll(id, null)).left) note('apps.create-leftover', new Error('a routine of an earlier app "' + id + '" may still be there'));
    try {
      const workflowResults = spec.workflowResults === true;
      const files = template({ id, name, description, workflowResults });
      for (const rel of Object.keys(files)) await save(id, P.join(appDir(id), rel), files[rel]);
      const createdAt = now();
      await writeMeta(id, { id, name, description, createdAt, builtAt: workflowResults ? createdAt : null,
        ...(workflowResults ? { workflowResults: true } : {}), schedule: null });
    } catch (e) {
      await fsp.rm(appDir(id), { recursive: true, force: true }).catch((e2) => note('apps.create-cleanup', e2));
      throw e;
    }
    notify.reload(id);   // the station page learns a new app exists (the APPS dock appears, its window opens)
    return { id, name, description };
  }
  const remove = (id) => locked(id, removeLocked);
  async function removeLocked(id) {
    const { meta } = await need(id);
    const { left } = await stopAll(id, meta);
    if (left) throw new Error('The app was not deleted. ' + left);
    await markUsed(id);   // first: a delete cut short here leaves the app, and at worst an id that is not used again
    await fsp.rm(appDir(id), { recursive: true, force: true });
    try { await store.op(id, 'clear'); } catch (e) { note('apps.remove-data', e); }
    dirty(id);
    notify.reload(id);
    return true;
  }
  const rename = (id, name) => locked(id, (key) => renameLocked(key, name));
  async function renameLocked(id, name) {
    const { meta } = await need(id);
    const n = plain(name, 60);
    if (!n) throw new Error('give the app a name');
    meta.name = n;
    await writeMeta(id, meta);
    notify.reload(id);
    return meta;
  }

  // ---- files (the page) ------------------------------------------------------------------------------------------
  async function readFile(id, rel) {
    await need(id);
    const r = String(rel || '').replace(/^\.\//, '');
    if (!relPathOk(r)) throw new Error('`path` must be a file inside the app, like "index.html"');
    const text = await fsp.readFile(P.join(appDir(id), ...r.split('/')), 'utf8');
    return text.length > 64 * 1024 ? text.slice(0, 64 * 1024) + '\n…[truncated at 64 KB]' : text;
  }
  // the WHOLE file (app.check must compile what is really there, never a 64 KB view of it)
  async function readWhole(id, rel) {
    await need(id);
    const r = String(rel || '').replace(/^\.\//, '');
    if (!relPathOk(r)) throw new Error('`path` must be a file inside the app, like "index.html"');
    return fsp.readFile(P.join(appDir(id), ...r.split('/')), 'utf8');
  }
  const writeFile = (id, rel, content) => locked(id, (key) => writeFileLocked(key, rel, content));
  async function writeFileLocked(id, rel, content) {
    const { meta } = await need(id);
    const r = String(rel || '').replace(/^\.\//, '');
    // app.json is the station's (case-insensitive: Windows would let "App.json" overwrite it); 5 folders deep is
    // as far as the file walk (and so the size caps) can see
    if (!relPathOk(r) || r.toLowerCase() === 'app.json' || r.split('/').length > 5) throw new Error('`path` must be a page file inside the app (index.html, style.css, app.js …)');
    if (!TEXT_EXT.test(r)) throw new Error('only text files: .html .css .js .json .svg .txt .md');
    const text = String(content == null ? '' : content);
    const bytes = Buffer.byteLength(text, 'utf8');
    if (bytes > MAX_FILE) throw new Error('a file may be at most 512 KB');
    const files = await listFiles(id);
    if (!files.some(f => f.path === r) && files.length >= MAX_FILES) throw new Error('an app may hold at most ' + MAX_FILES + ' files');
    if (files.reduce((t, f) => t + (f.path === r ? 0 : f.bytes), 0) + bytes > MAX_TOTAL) throw new Error('an app may hold at most 6 MB');
    const abs = P.join(appDir(id), ...r.split('/'));
    await fsp.mkdir(P.dirname(abs), { recursive: true });
    await save(id, abs, text);
    // the crew (or an automated update) has written the page: it is built, and it changed NOW
    meta.changedAt = now(); if (!meta.builtAt) meta.builtAt = meta.changedAt;
    await writeMeta(id, meta);
    const rec = await record(id);
    notify.reload(id, rec && rec.digest);
    return { path: r, bytes };
  }

  // ---- data ------------------------------------------------------------------------------------------------------
  async function publish(id, key, value) {
    await need(id);
    const k = String(key || '');
    if (k === META_KEY || k === RESULTS_KEY) throw new Error('"' + k + '" is kept by the station');
    // Models often send the JSON as TEXT ("{\"items\":[…]}"): the page would then read a string with no .items and
    // show nothing. Text that is a JSON object or array is stored as that value.
    if (typeof value === 'string' && /^\s*[[{]/.test(value)) value = jsonOr(value);
    const r = await store.op(id, 'set', k, value);
    if (!r.ok) throw new Error(String(r.error || 'the data could not be saved').replace(/this plugin/g, 'this app'));
    const m = await store.op(id, 'set', META_KEY, { updatedAt: now(), key: k });
    if (!m.ok) note('apps.publish-meta', new Error(String(m.error)));
    notify.data(id);
    return { key: k };
  }
  async function dataKeys(id) {
    const r = await store.op(id, 'keys');
    return (r.ok ? r.value : []).filter(k => k !== META_KEY);
  }
  async function dataGet(id, key) {
    const r = await store.op(id, 'get', key);
    if (!r.ok) return null;
    if (String(key) === RESULTS_KEY && r.value && r.value.source === RESULTS_KEY) {
      const meta = await readMeta(id);
      if (!meta || !ownedFeed(r.value, meta.createdAt)) return null;
    }
    return r.value;
  }

  // A single reserved value keeps .latest and .items atomic. Never infer
  // custom app schemas or overwrite a pre-existing key with unrelated data.
  function ownedFeed(f, stamp) {
    return !!(f && f.source === RESULTS_KEY && f.appCreatedAt === stamp && Array.isArray(f.items)
      && f.items.length && f.items.length <= 12 && f.items.every(x => x && typeof x.jobId === 'string' && typeof x.output === 'string')
      && f.latest && f.latest.jobId === f.items[0].jobId);
  }
  function refuse(message) { throw Object.assign(new Error(message), { userMessage: message }); }
  function saveWorkflowResult({ appId: id, appCreatedAt }, job, alreadySaved) {
    return locked(id, async () => {
      const meta = await readMeta(id);
      if (!meta || meta.createdAt !== appCreatedAt) refuse('That app was removed or replaced. Choose an app again.');
      const page = await record(id);
      if (!meta.builtAt || !page || !page.digest) refuse('Finish building the app before saving results to it.');
      if (alreadySaved) return;
      const prior = await store.op(id, 'get', RESULTS_KEY);
      if (!prior.ok) refuse('Could not read this app. Retry from Results.');
      const feed = prior.value;
      if (!ownedFeed(feed, appCreatedAt)) {
        const keys = await store.op(id, 'keys');
        if (!keys.ok || feed != null || keys.value.includes(RESULTS_KEY))
          refuse('This app already uses the workflow data key. Choose a different app.');
      }
      let items = feed ? feed.items.slice(0, 12) : [];
      const existing = items.find(x => x.jobId === job.id);
      if (existing) {
        // (its beginning says it: the app may hold it shortened)
        if (existing.line !== job.line || existing.at !== job.endedAt || existing.output.slice(0, LineJobs.MAX_OUTPUT) !== job.output.slice(0, LineJobs.MAX_OUTPUT))
          refuse('The saved result has a different source. Check Results.');
        return;
      }
      const at = now(), valueOf = list => ({ source: RESULTS_KEY, appCreatedAt, updatedAt: at, latest: list[0], items: list });
      items = [{ jobId: job.id, line: job.line, name: job.name, at: job.endedAt, output: job.output }, ...items].slice(0, 12);
      const value = valueOf(LineJobs.fitted(items, list => JSON.stringify(valueOf(list)).length <= 256 * 1024));
      const saved = await store.op(id, 'set', RESULTS_KEY, value);
      if (!saved.ok) refuse('The app could not store this result. Check its storage and retry.');
      const check = await store.op(id, 'get', RESULTS_KEY);
      if (!check.ok || JSON.stringify(check.value) !== JSON.stringify(value))
        refuse('Could not confirm the app update. Retry from Results.');
      try { notify.data(id); } catch (e) { note('apps.workflow-notify', e); }
    });
  }

  // ---- schedule (an ordinary routine; the app remembers which) --------------------------------------------------
  // the crew's app.schedule and the Commander's SAVE take turns with every other change of the app (locked, above)
  const schedule = (id, spec) => locked(id, (key) => scheduleNow(key, spec));
  /* stopAll(id, meta) -> { stopped, left } — end every routine this app owns. left is '' only when a look AFTER the act finds none:
     "Off" and "deleted" are said on that alone. Otherwise it is the sentence that says what holds and what to do. */
  async function stopAll(id, meta) {
    const stopped = ownedJobs(id, meta).length;
    // one try each: every write of the store already waits and tries again by itself
    for (const j of ownedJobs(id, meta)) { try { await cron.remove(j.id); } catch (e) { note('apps.stop-routine', e); } }
    const left = unread() ? 'The station cannot read its saved schedules right now, so this app may still have one that is on. Open WORK › AUTOMATIONS › SCHEDULES to repair them, then try again.'
      : ownedJobs(id, meta).length ? 'Auto-update is still on: the station could not remove its schedule. Try again in a moment.' : '';
    return { stopped, left };
  }
  // why(error, what?) — the store's own words are for its log; a schedule nobody can read, or a prompt that is refused, keeps its sentence
  function why(e, what) {
    const s = String((e && e.message) || e || '');
    if (/ENOSPC|disk is full/.test(s)) return 'the disk is full. Free some space, then try again.';
    return what || !s || /(?:store|file) is busy|read-back|degraded|E(?:BUSY|PERM|ACCES|IO|MFILE|ROFS)\b/i.test(s) ? 'the station could not write ' + (what || 'its schedules') + '. Try again in a moment.' : s;
  }
  async function scheduleNow(id, spec) {
    // a refresh that was stopped (Off stops the one that is running) may still have this call waiting for its turn
    if (spec && spec.signal && spec.signal.aborted) throw new Error('this run was stopped, so the schedule was left as it is');
    const { meta } = await need(id);
    if (!cron) throw new Error('schedules are not available on this station');
    const every = plain(spec && spec.every, 80);
    const task = plain(spec && spec.task, 2000);
    if (!every || /^(?:off|none|never|stop)$/i.test(every)) {
      const { stopped, left } = await stopAll(id, meta);
      if (left) throw new Error(left);
      if (!meta.schedule && !stopped) return { off: true, unchanged: true };   // already off: nothing to write or say
      meta.schedule = null;
      // it IS off, also when this note cannot be written: the old one names a routine that is gone, and the app says that
      try { await writeMeta(id, meta); } catch (e) { note('apps.off-record', e); }
      notify.data(id);
      return { off: true };
    }
    if (!task) throw new Error('say what each refresh should do (`task`), e.g. "gather what the crew finished this week and publish the recap"');
    const mine = ownedJobs(id, meta), cur = mine[0] || null;
    const sameTask = (cur ? taskOf(cur, meta) : meta.schedule && meta.schedule.task) === task;
    // a crew edit that leaves the TASK as it was (only `every` changed) is no rewrite: the routine keeps its exact prompt, so it
    // keeps its grants and the Commander's words stay theirs (review 2026-10-02 — the label alone used to read as a new prompt)
    const crewRewrite = !!(spec && spec.byAgent) && !sameTask;
    const prompt = (spec && spec.byAgent && cur && sameTask && typeof cur.prompt === 'string') ? cur.prompt : routinePrompt(id, meta, task, crewRewrite);
    const name = 'App: ' + meta.name;
    const edit = !!cur && typeof cron.update === 'function';
    let out;
    if (edit) {
      // the app already has its routine: EDIT it in place (its run history, pause and grants stay; a running
      // update is not cancelled)
      out = await cron.update(cur.id, { schedule: every, prompt, name, byAgent: crewRewrite });
      if (!out.ok) {
        const is = cron.get(cur.id);   // the store is asked again: a write can land although its confirmation failed
        if (!is || (is.prompt === cur.prompt && JSON.stringify(is.schedule) === JSON.stringify(cur.schedule))) throw new Error('Auto-update was not changed: ' + why(out.error));
        out = { ok: true, job: is };
      }
    } else {
      try { out = await cron.create({ name, schedule: every, prompt, agentId: 'agent', meta: { appId: id } }); } catch (e) { out = { ok: false, error: (e && e.message) || String(e) }; }
      const landed = out.ok ? null : ownedJobs(id, meta).find((j) => !mine.some((b) => b.id === j.id));   // (as above)
      if (landed) out = { ok: true, job: landed };
      if (!out.ok) throw new Error('Auto-update was not switched on: ' + why(out.error));
      // the routine must be THIS app's own new one — never an existing routine handed back as a "duplicate"
      if (mine.some((j) => j.id === out.job.id) || !out.job.meta || out.job.meta.appId !== id) throw new Error('the schedule could not be created (the station answered with another schedule)');
    }
    meta.schedule = { jobId: out.job.id, every, task };
    try { await writeMeta(id, meta); } catch (e) {
      note('apps.schedule-record', e);
      if (!edit) throw new Error(await takeBack(id, meta, out.job.id, why(e, 'to this app')));
      notify.data(id);
      throw new Error('Auto-update now runs ' + (out.job.scheduleDisplay || every) + ', but the station could not write that down in the app. Save it again in a moment.');
    }
    // every other routine of this app is retired: the one a new routine replaces, or an orphan from an older version
    for (const j of [...mine, ...ownedJobs(id, meta)]) if (j.id !== out.job.id && cron.get(j.id)) { try { await cron.remove(j.id); } catch (e) { note('apps.retire-orphan', e); } }
    notify.data(id);   // the bar's status follows; the page itself is unchanged (app.json is not part of its version)
    if (ownedJobs(id, meta).length > 1) throw new Error('Saved, but an older schedule of this app is still on too: the station could not remove it. Save again in a moment.');
    return { jobId: out.job.id, display: out.job.scheduleDisplay || every, armed: cron.armed() };
  }
  /* takeBack(id, meta, jobId, reason) -> the sentence to fail with. A NEW routine the app could not write down is ended again; one that cannot
     be ended is shown by the app all the same (ownedJobs), and the sentence says that it is on. */
  async function takeBack(id, meta, jobId, reason) {
    try { await cron.remove(jobId); } catch (e) { note('apps.take-back', e); }
    if (!cron.get(jobId)) return 'Auto-update was not switched on: ' + reason;
    notify.data(id);
    return 'Auto-update is on, but the station could not save all of it. Choose Off and save to stop it.';
  }
  function routinePrompt(id, meta, task, crewRewrite) {
    return 'Refresh the StarNet app "' + meta.name + '" (app id: ' + id + ').\n\n' +
      'Today\'s real date is in your [RUNTIME] block — your own sense of the date is out of date; the task is about today.\n\n' +
      (crewRewrite ? 'TASK (what each update should do, as the crew set it up): ' : 'TASK (the Commander\'s own words for every update): ') + task + '\n\n' +
      'Do what the task says. New or current INFORMATION goes in with app.publish (find it with tool.search "app publish"): app "' + id + '", ' +
      'using the SAME key and data shape the app\'s page reads (check with app.read { app: "' + id + '" }). ' +
      'If the task asks the app ITSELF to change — its look, layout, what it shows or how it works — rewrite the page: app.read { app: "' + id + '", path: "index.html" }, then app.write the whole new file, then app.check it; keep everything that already works. ' +
      'For this routine THE APP IS THE DELIVERY: an update that neither publishes nor writes did nothing — the Commander sees only what you publish or write, so never put the result in your reply instead. ' +
      'Your final reply is one short line saying what changed in the app.';
  }

  // ---- listing ---------------------------------------------------------------------------------------------------
  async function describe(id) {
    const meta = await readMeta(id);
    if (!meta) return null;
    const rec = await record(id);
    const m = await dataGet(id, META_KEY);
    const candidate = await dataGet(id, RESULTS_KEY);
    const feed = ownedFeed(candidate, meta.createdAt) ? candidate : null;
    const last = feed && feed.latest;
    let sched = null;
    const own = ownedJobs(id, meta), job = own[0], noted = (cron && meta.schedule && meta.schedule.jobId && meta.schedule) || null;
    if (job || noted) {
      const scheduler = typeof cron.scheduler === 'function' ? cron.scheduler() : SchedulerState.schedulerState({ enabled: cron.armed() === true });
      const nextFireAt = SchedulerState.nextFireOf(scheduler, job), held = SchedulerState.holdOf(scheduler);
      const said = noted ? { jobId: noted.jobId, every: noted.every, task: noted.task || '' } : null;
      sched = job ? {
        jobId: job.id, every: everyOf(job, meta), task: taskOf(job, meta), display: job.scheduleDisplay || everyOf(job, meta),
        blocked: (cron.blocked && cron.blocked(job)) || '',
        enabled: job.enabled !== false, nextRunAt: nextFireAt, nextFireAt, held, lastRunAt: job.lastRunAt || null,
        // a stopped refresh (review r7) reads 'stopped' — an older record kept 'error' beside its outcome 'stopped'
        lastStatus: (job.lastStatus === 'error' && job.lastOutcome === 'stopped') ? 'stopped' : (job.lastStatus || null), lastError: job.lastError || null, armed: cron.armed(),
        ...(own.length > 1 ? { others: own.length - 1 } : {})   // more of them than the one shown (an older version could leave one)
      } : unread() ? { ...said, display: noted.every, blocked: '', enabled: true, nextRunAt: null, nextFireAt: null, held, lastRunAt: null, lastStatus: null, lastError: null, armed: cron.armed() }
        : { ...said, missing: true };
    }
    return {
      id, name: meta.name, description: meta.description || '', createdAt: meta.createdAt || null, builtAt: meta.builtAt || null, changedAt: meta.changedAt || null,
      digest: rec ? rec.digest : null, updatedAt: Math.max(Number(m && m.updatedAt) || 0, Number(feed && feed.updatedAt) || 0) || null, schedule: sched,
      workflowResults: meta.workflowResults === true, workflowResultCount: feed ? feed.items.length : 0,
      latestWorkflowResult: last ? { jobId: last.jobId, line: last.line, name: last.name, at: last.at } : null
    };
  }
  async function list() {
    let names = [];
    try { names = (await fsp.readdir(dir, { withFileTypes: true })).filter(e => e.isDirectory()).map(e => e.name); } catch (_) { return []; }
    const out = [];
    for (const n of names.sort()) { if (!idOk(n)) continue; const d = await describe(n); if (d) out.push(d); }
    return out;
  }

  // there is no app of that id: only a folder that is not there says so, never one that could not be read. At once: refreshBlock asks inside a tick
  function gone(id) {
    if (typeof deps.statSync !== 'function') return false;
    try { deps.statSync(P.join(appDir(String(id)), 'app.json')); return false; } catch (e) { return !!e && e.code === 'ENOENT'; }
  }

  return { create, remove, rename, gone, record, readFile, readWhole, writeFile, listFiles, publish, dataKeys, dataGet, schedule, describe, list, need, META_KEY, RESULTS_KEY, saveWorkflowResult };
}

module.exports = { makeApps, slugify, refreshBlock };
