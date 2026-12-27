'use strict';
/* node test/schedule-failure-follows.test.js: what the chats, NEEDS YOU and the bell say of a schedule's run follows the schedule as it is
   now (12-22, findings 10 to 13 of the use-it-for-real check).

   A run stayed under the agent the schedule had before; a renamed workflow kept its old name on its chats; "schedule failed — error" said
   neither which nor why; and a failure stood in NEEDS YOU after the next run went well or the schedule was deleted, with a RETRY that
   answered "no such schedule". The real autosessions.js, needsyou.js and world.js listener over the real cron store. */
const A = require('./_assert.js');
const fs = require('node:fs'), path = require('node:path');
require('./helpers/frontend-esc.js').installEsc();
const cronStore = require('../sidecar/cron-store.js');
const app = f => path.join(__dirname, '..', 'frontend', 'app', f);
const tick = () => new Promise(r => setTimeout(r, 5));

(async () => {
  // ---- the station: the real store behind GET /api/cron ----
  let jobs = [], degraded = null, posts = [];
  const T = Date.UTC(2026, 11, 22, 12), sched = { kind: 'interval', everyMs: 3600000, display: 'every 1h' };
  const make = (id, name, agentId) => { jobs = cronStore.createJob(jobs, { id, name, prompt: 'Do it.', schedule: sched, agentId }, { id, now: T - 9e6 }); };
  const settle = (id, runId, at, r) => { jobs = cronStore.markRun(jobs, id, { runId, status: 'error', ...r }, { now: at, maxRetries: 0 }); };
  make('news', 'Collect three facts', 'nova'); make('scout', 'Daily scout', 'stuart');
  global.fetch = async (url, init) => {
    if (url === '/api/cron') return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify({ jobs, degraded })) };
    return { ok: true, status: 200, json: async () => ({ turns: [], runs: [], pending: [], plugins: [] }) };
  };

  global.Harness = { streamPost: async (url, body) => { posts.push(url); return jobs.some(j => j.id === body.id) ? { ok: true, status: 200, j: { ok: true } } : { ok: false, status: 404, j: { error: 'no such schedule' } }; } };

  // ---- the page ----
  const sessions = new Map(), on = {}, said = [];
  global.localStorage = { getItem: () => null, setItem() {} };
  global.U = Object.assign(global.U || {}, { bus: { on: (k, f) => (on[k] ||= []).push(f), emit: (k, p) => (on[k] || []).map(f => f(p)) } });
  global.RunOutcome = require(app('runoutcome.js'));
  global.Friendly = require(app('friendlyerror.js'));
  global.Workstreams = { get: id => sessions.get(id) || null, all: () => [...sessions.values()], list: () => [...sessions.values()], activeId: () => '', generalId: () => 'home', unread: () => true, markRead() {},
    adopt: row => { if (!sessions.has(row.id)) sessions.set(row.id, { history: [], titleAuto: true, ...row }); return sessions.get(row.id); }, appendRun() {}, noteRunEnd: (id, _, ok, why) => Object.assign(sessions.get(id), { lastRunOk: ok, lastRunReason: why || '' }) };
  global.Channels = { begin() {}, end() {}, setStatus() {}, start() {}, settle() {}, isBusy: () => false, busyIds: () => [], allPending: () => [] };
  let painted = 0;
  global.App = { persist() {}, refreshRail: () => { painted++; }, agentName: id => id };
  global.StationUI = { notify: t => said.push(t), badges() {} };
  const { AutoSessions } = require(app('autosessions.js')); global.AutoSessions = AutoSessions;
  const I = AutoSessions._internals, NY = require(app('needsyou.js'));
  const failures = () => NY.items(T + 9e6).filter(i => i.kind === 'routine').map(i => i.wsId);

  // ---- the bell's listener, lifted from world.js as the other tests lift it ----
  const world = fs.readFileSync(app('world.js'), 'utf8'), at = world.indexOf("U.bus.on('cron.result', p => {"), notes = [];
  new Function('U', 'hudNote', 'RunOutcome', world.slice(at, world.indexOf('\n    });', at) + 8))({ bus: { on: (_, f) => { on.bell = [f]; } } }, t => notes.push(t), RunOutcome);
  const result = async p => { notes.length = 0; on.bell[0](p); await I.onResult(p); await tick(); };

  await I.loadRoutines();

  // ---- 10: the schedule was given to another agent since this page read the list ----
  jobs = cronStore.updateJob(jobs, 'news', { agentId: 'pixel' }, { now: T });
  I.onFire({ jobId: 'news', runId: 'r1' }); await tick();
  A.eq(sessions.get('cron-r1').agentId, 'pixel', 'a run is under the agent that runs it, not the one before');

  // ---- 12: a failed run says which schedule and the plain reason, in the chat and in the bell; no codes, no key ----
  const raw = 'getaddrinfo ENOTFOUND chatgpt.com', plain = Friendly.friendlyError(raw).userMessage;
  A.ok(plain && !/ENOTFOUND|getaddrinfo/.test(plain), 'fixture: SCHEDULES has plain words for it');
  settle('news', 'r1', T, { reason: 'error', error: raw });
  await result({ jobId: 'news', runId: 'r1', outcome: 'failed', reason: 'error' });
  A.eq(notes, ['✕ schedule “Collect three facts” failed — ' + plain], 'the bell names the schedule and says why');
  const words = JSON.stringify(sessions.get('cron-r1').history);
  A.ok(words.includes(plain.slice(0, 40)) && !/ENOTFOUND/.test(words), 'the chat says the same: ' + words.slice(0, 200));

  // one made elsewhere, that failed before this page had read of it
  make('ping', 'Ping check', 'nova'); settle('ping', 'r7', T, { reason: 'error', error: raw });
  await result({ jobId: 'ping', runId: 'r7', outcome: 'failed', reason: 'error' });
  A.eq(notes, ['✕ schedule “Ping check” failed — ' + plain], 'a schedule this page did not know yet is named too');
  sessions.delete('cron-r7');

  // a fire refused before it began sent no cron.fire: still the schedule's own chat
  settle('scout', 'r0', T, { reason: 'context-error', error: 'Saved routing authority is held: workflow-changed' });
  await result({ jobId: 'scout', runId: 'r0', outcome: 'failed', reason: 'context-error' });
  const refused = sessions.get('cron-r0');
  A.eq([refused.title, refused.agentId], ['Daily scout', 'stuart'], 'and it is under its own name and agent');
  A.ok(notes.length === 1 && !/context-error|authority|held:|workflow-changed/.test(notes[0] + JSON.stringify(refused.history)), 'no internals: ' + notes[0]);

  // a success names its schedule too
  await result({ jobId: 'scout', runId: 'r9', outcome: 'ok' });
  A.eq(notes, ['◷ schedule “Daily scout” completed'], 'a finished one is named');

  // ---- 11: the workflow was renamed (GET /api/cron carries the new name) ----
  sessions.set('cron-mine', { id: 'cron-mine', title: 'My own title', titleAuto: false, agentId: 'nova', history: [], automation: { kind: 'routine', id: 'news', name: 'Collect three facts' } });
  jobs = cronStore.updateJob(jobs, 'news', { name: 'Shop digest' }, { now: T });
  painted = 0; await AutoSessions.refresh();
  A.eq([sessions.get('cron-r1').title, sessions.get('cron-r1').automation.name], ['Shop digest', 'Shop digest'], 'the chat of its run is called by the new name');
  A.eq(sessions.get('cron-mine').title, 'My own title', 'a title you gave a chat stays');
  A.ok(painted > 0, 'and the list is drawn again');
  sessions.delete('cron-mine');

  // ---- 13: WAITING in CREW counts what NEEDS YOU counts, failed work included; a failed job that is not in it stays out ----
  {
    const rail = fs.readFileSync(app('crewrail.js'), 'utf8'), a = rail.indexOf("  let summary='';\n  function updateSummary("), b = rail.indexOf('\n  }\n', a), head = { innerHTML: '' };
    A.ok(a > 0 && b > a, 'fixture: the count in the CREW head');
    new Function('$', rail.slice(a, b + 5) + 'return updateSummary;')(() => head)(new Map([['agent', [{ state: 'needs', need: 'build:1' }, { state: 'working' }]], ['nova', [{ state: 'failed', need: 'routine:1' }, { state: 'failed', need: 'routine:2' }, { state: 'failed' }]]]));
    A.eq(head.innerHTML.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(), '1 LIVE 3 WAITING', 'one question and two failed runs: three');
  }

  // ---- 13: a failure is news until a later run went well, or the schedule is gone ----
  for (const s of sessions.values()) if (s.lastRunOk === false) s.lastActiveAt = T;
  A.eq(failures().sort(), ['cron-r0', 'cron-r1'], 'both failures wait');
  settle('news', 'r2', T + 3600000, { status: 'ok', reason: 'done' });
  A.eq(failures().sort(), ['cron-r0', 'cron-r1'], 'nothing is dropped before the station said so');
  await AutoSessions.refresh();
  A.eq(failures(), ['cron-r0'], 'it ran well since: its row is gone');
  settle('news', 'r3', T + 7200000, { reason: 'error', error: raw });
  await AutoSessions.refresh();
  A.eq(failures(), ['cron-r0'], 'a newer failure does not bring the settled one back');

  // a list the station could not read deletes nothing
  const kept = jobs; jobs = []; degraded = { since: T };
  await AutoSessions.refresh();
  A.eq(failures(), ['cron-r0'], 'an unreadable store is not "every schedule is gone"');
  degraded = null; jobs = kept.filter(j => j.id !== 'scout');

  // RETRY on a schedule deleted elsewhere: plain words, and the row leaves
  sessions.get('cron-r0').lastActiveAt = Date.now();   // act() reads the list on the real clock
  await NY._internals.act('retry', 'routine:cron-r0', null);
  A.eq(posts, ['/api/cron/run'], 'it asked the station');
  A.ok(said.some(t => /its schedule was deleted, so there is nothing to run again/.test(t)) && !said.some(t => /no such schedule/.test(t)), 'plain words: ' + said.join(' | '));
  A.eq(failures(), [], 'and the row is gone');
  Object.assign(sessions.get('cron-r0'), { lastRunOk: null, lastRunReason: 'clarifying' });
  A.eq(NY.items().filter(i => i.kind === 'routine').map(i => i.wsId + ' ' + i.oc), ['cron-r0 asked'], 'a question it asked still waits for you');

  A.report('schedule-failure-follows.test');
  process.exit(process.exitCode || 0);
})().catch(e => { console.error(e); process.exit(1); });
