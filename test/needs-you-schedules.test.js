'use strict';
/* node test/needs-you-schedules.test.js: a schedule that waits for a person is in NEEDS YOU (0.17 reread, 5).

   A workflow's schedule that cannot start (its steps changed, its workflow is gone, a desk is away, step 1 has another agent) is held: no run
   starts, so no cron.result comes, and a missed time no longer reached NEEDS YOU. Before the hold it did, as a failed run. The row comes from
   the station's own word for it (scheduler-state.js waitRow on GET /api/cron), read through the page's one cron read (queryspine.js). */
const A = require('./_assert.js');
require('./helpers/frontend-esc.js').installEsc();
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { waitRow } = require('../sidecar/scheduler-state.js'), later = () => new Promise(r => setTimeout(r, 0));
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const NOW = Date.now(), LINE = 'wf_' + 'a'.repeat(24), opened = [], sessions = [];
const host = { hidden: true, innerHTML: '', classList: { toggle() {}, contains: () => false }, dataset: {}, style: {}, setAttribute() {}, addEventListener() {}, contains: () => false, querySelector: () => null, querySelectorAll: () => [] };
global.document = { addEventListener() {}, getElementById: id => id === 'ws-needs' ? host : null, querySelector: () => null, activeElement: null, hidden: false };
global.localStorage = { getItem: () => null, setItem() {} };
global.Workstreams = { get: id => sessions.find(w => w.id === id) || null, list: () => sessions, unread: () => true, generalId: () => 'home', markRead() {} };
global.App = { agentName: id => ({ nova: 'NOVA', kai: 'KAI' })[id] || id, railView: () => 'sessions' };
global.Chat = { consentPhrase: p => String(p.tool), consentInspect: () => null };
global.Channels = { allPending: () => [] };
let badged = 0; global.StationUI = { badges() { badged++; }, notify() {}, storedWaits: () => [], openTerm: (key, section) => opened.push([key, section]) };
global.WorkflowsWindow = { openLine: k => opened.push(['WORK', k]) };
global.AutomationWindow = { manage: (section, id) => opened.push(['SCHEDULES', section, id]) };
global.Delegated = require('../frontend/app/delegated.js');
const { QuerySpine } = require('../frontend/app/queryspine.js'); global.QuerySpine = QuerySpine;
let answer = { jobs: [] }; QuerySpine._setGetForTest(async p => { A.eq(p, '/api/cron', 'the one read'); if (answer instanceof Error) throw answer; return answer; });
QuerySpine._setTimersForTest(() => 1, () => {});
const NY = require('../frontend/app/needsyou.js');
const job = (id, name, wait, over) => Object.assign({ id, name, agentId: 'nova', dockId: LINE + '_d0', runsLine: true, enabled: true, nextRunAt: new Date(NOW).toISOString() }, waitRow({ enabled: true, waits: () => wait }, { id }), over);
const say = async a => { answer = a; await QuerySpine.invalidate('cron', { refresh: true }).catch(() => {}); await later(); return NY.items(NOW).filter(i => i.kind === 'held' || i.kind === 'routine'); };

(async () => {
  NY.render(); await later(); await later();
  A.eq(NY.items(NOW).length, 0, 'nothing waits');
  const jobs = [job('a', 'Weekly digest', { kind: 'steps' }), job('b', 'Morning post', { kind: 'desk', who: 'KAI' }), job('c', 'Board note', { kind: 'gone' }), job('d', 'Sales', { kind: 'agent', who: 'KAI', was: 'NOVA' }),
    job('e', 'Paused one', { kind: 'steps' }, { enabled: false }), job('f', 'Fine', null)];
  badged = 0; const rows = await say({ enabled: true, jobs });
  A.eq(rows.map(i => [i.who, i.what, i.where]), [
    ['NOVA', 'has a schedule waiting for you: "Weekly digest" (waits for a review in WORK)', 'WORK'],
    ['NOVA', 'has a schedule waiting for you: "Morning post" (KAI needs a desk or computer)', 'WORK'],
    ['NOVA', 'has a schedule waiting for you: "Board note" (its workflow is gone)', 'SCHEDULES'],
    ['NOVA', 'has a schedule waiting for you: "Sales" (step 1 is KAI now, not NOVA)', 'SCHEDULES']], 'one row for each that waits, with the station\'s word and the place of its way out; not one that is paused or fine');
  A.ok(rows[1].tip === jobs[1].waitsWhy && badged > 0, 'its whole sentence is the tip, and the bell follows at once');
  const html = NY._internals.html(rows, NOW);
  A.ok(/<span class="ny-grp-t">Waiting<\/span><span class="ny-grp-n">4<\/span>/.test(html) && /<span class="ny-verb">KAI needs a desk or computer<\/span> · Morning post/.test(html) && !/class="ny-keys"/.test(html), 'under the strip that is there for it, and no new button: ' + html.slice(0, 300));
  // each opens the window its way out is in
  for (const id of ['a', 'b', 'c', 'd']) A.eq(NY.openKey('schedule:' + id), { conversation: false }, 'it opens');
  A.eq(opened, [['WORK', LINE], ['WORK', LINE], ['SCHEDULES', 'routines', 'c'], ['SCHEDULES', 'routines', 'd']], 'WORK on its workflow, or SCHEDULES on its row');
  opened.length = 0; const [charge] = await say({ enabled: true, jobs: [job('g', 'Once', { kind: 'charge', exit: 'press COUNT AS $2.00' }, { runsLine: false, dockId: null })] });
  A.eq([charge.what, charge.where, NY.openKey('schedule:g'), opened], ['has a schedule waiting for you: "Once" (waits for a charge to be settled)', 'USAGE', { conversation: false }, [['settings', 'budget']]], 'one that waits for a charge opens SETTINGS › USAGE');
  A.eq(await say({ enabled: true, jobs: [job('h', 'One', { kind: 'limits', exit: 'x' }), job('i', 'Two', { kind: 'limits', exit: 'x' })] }), [], 'lost spending limits hold every schedule at once: one line in NOTIFICATIONS says it (easy-usage.js), not a row for each');
  // CREW lists it under its agent too
  const ctx = vm.createContext({ Workstreams: { homeOf: () => null, get: () => null }, NeedsYou: NY, App: global.App, RoomScope: { showsAgent: () => true }, String, Map, Set });
  vm.runInContext(read('frontend/app/crewactivity.js') + '\nthis.CrewActivity = CrewActivity;', ctx);
  const crew = ctx.CrewActivity.collect({ sessions: [], needs: rows, jobs: [], agents: ['agent', 'nova'], scope: '' });
  A.eq([...crew].map(([aid, list]) => [aid, [...list].map(r => r.need + ' ' + r.detail)]), [['nova', ['schedule:a waits for a review in WORK', 'schedule:b KAI needs a desk or computer', 'schedule:c its workflow is gone', 'schedule:d step 1 is KAI now, not NOVA']]], 'under the agent, once each');
  A.eq([NY.kindLabel(charge), [...crew.get('nova')].map(r => r.tag)], ['Schedule', Array(4).fill('Schedule')], 'and calls it what it is: a schedule need not have a workflow');
  // ONE row per schedule: its failed run is not a second one, and running it again would be refused
  sessions.push({ id: 'cron-r1', title: 'Weekly digest', agentId: 'nova', lastRunOk: false, lastRunReason: 'error', lastActiveAt: NOW - 60000, automation: { kind: 'routine', id: 'a', name: 'Weekly digest' } },
    { id: 'cron-r2', title: 'Fine', agentId: 'nova', lastRunOk: false, lastRunReason: 'error', lastActiveAt: NOW - 60000, automation: { kind: 'routine', id: 'f', name: 'Fine' } });
  A.eq((await say({ enabled: true, jobs })).map(i => i.key), ['schedule:a', 'schedule:b', 'schedule:c', 'schedule:d', 'routine:cron-r2'], 'the failed run of one that waits is no second row; another schedule\'s failed run is still there');
  // a read that fails keeps the last answer; the next good one ends it
  A.eq((await say(new Error('offline'))).filter(i => i.schedule).length, 4, 'the station does not answer: nothing is claimed to be done');
  A.eq((await say({ enabled: true, jobs: [job('a', 'Weekly digest', null), jobs[1]] })).map(i => i.key), ['schedule:b', 'routine:cron-r1', 'routine:cron-r2'], 'reviewed, or deleted: its row is gone, and what failed is said again');
  A.eq((await say({ enabled: true, jobs: [] })).filter(i => i.schedule), [], 'none left');
  // the floor or WORK changed it: the page asks again at once, not at the next minute
  A.ok(/if \(r\.ok && typeof QuerySpine !== 'undefined'\) QuerySpine\.invalidate\('cron', \{ refresh: true \}\)/.test(read('frontend/app/world.js')), 'a floor the station has taken');
  A.ok(/QuerySpine\.invalidate\('cron', \{ refresh: true \}\)/.test(A.fnBody(read('frontend/app/windows/workflows.js'), 'function pollStarts()')), 'and WORK after its own changes');
  A.report('needs-you-schedules.test');
})().catch(e => { console.error(e); process.exit(1); });
