'use strict';
/* node test/panel-schedule-request.test.js: Build Mode shows what a schedule asks for (0.17 release hold, second review).

   A schedule of a line drawn in Build Mode sends the job somebody typed for it, along with the instructions of the step it starts. The Inbox
   card named the schedule, its time and its agent, and the step's card said nothing: the instructions could be changed with no sign that
   every run still asks for the old job. The panel's own code on a small real page.
   A workflow made in WORK has no card in Build Mode: its schedule's request is in SCHEDULES and in the review, schedule-own-request.test.js. Only
   such a schedule waits for a review of its steps, so no row here can be waiting; UNDO says when it stops one, build-undo-schedule.test.js. */
const A = require('./_assert.js');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const APP = path.join(__dirname, '..', 'frontend', 'app'), m = f => require(path.join(APP, f));
const { floorOf } = require('./helpers/saved-floor'), makePage = require('./helpers/work-window').page, later = ms => new Promise(r => setTimeout(r, ms));
const JOB = 'Leave out Sundays.\nAnd <b>holidays</b>.', SHOWN = '“Leave out Sundays. And <b>holidays</b>.”';

async function open(jobs, part = 'inbox') {
  const P = m('pipeline'), WM = m('worldmodel'), bay = (id, x, agentId, brief) => ({ id, t: 'bay', x, y: 0, w: 1, h: 1, agentId, brief });
  const st = WM.deserialize(floorOf({ props: [{ id: 'i', t: 'intake', x: 0, y: 0, w: 1, h: 1 }, bay('b1', 3, 'ada', 'List the harbour prices.'), bay('b2', 6, 'bo', 'Make one sentence of it.'), { id: 'o', t: 'outbox', x: 9, y: 0, w: 1, h: 1 }],
    belts: [1, 2, 4, 5, 7, 8].map(x => ({ x, y: 0, dir: 'E' })) }, { equip: ['computer'] }));
  const doc = makePage('<div id="root"></div>'), geo = () => st.projectGeometry(), plan = () => P.compileRoutingPlan(geo()), comps = () => P.lineComponents(geo());
  const lineOf = q => comps().find(c => [].concat(c.intakes || [], (c.bays || []).map(b => b.propId || b), c.outboxes || []).includes(q)) || comps()[0];
  A.eq(plan().dockBays.map(d => d.propId), ['b1', 'b2'], 'fixture: a line of two steps');
  const answers = { '/api/cron': { enabled: true, jobs: jobs.map((j, i) => ({ id: 'j' + i, enabled: true, runsLine: true, state: 'scheduled', agentId: 'ada', dockId: 'b1', scheduleDisplay: 'every 2h', schedule: { kind: 'interval' }, ...j })) },
    '/api/channels/status': { ok: true }, '/api/projects': { projects: [] }, '/api/routing/triggers': { triggers: [], hookBase: 'http://127.0.0.1:1/' } };
  const own = { root: () => doc.querySelector('#root'), station: () => st, plan, comps, geo, lineOfProp: lineOf, stationKey: () => 'k', agents: () => [{ id: 'ada', name: 'Ada' }, { id: 'bo', name: 'Bo' }], agentLabel: a => a, lineNameOf: () => 'Harbour',
    esc: s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]), api: p => p, human: String, valLabel: String, pollFeed: () => Promise.resolve(), sampleState: () => null,
    hasCompute: () => true, lineCycles: () => [], planGate: async () => null, machineDiagram: () => '', machineStill: () => '', workstationStill: () => '' };
  const host = new Proxy(own, { get: (o, k) => k in o ? o[k] : () => null });
  const ctx = vm.createContext({ console, document: doc, window: {}, module: { exports: {} }, localStorage: { getItem: () => null, setItem() {} }, Pipeline: P, WorkflowLine: m('workflowline'), WorldModel: WM, Intl,
    requestAnimationFrame: f => setImmediate(f), setInterval: () => 1, clearInterval() {}, clearTimeout, setTimeout: (f, ms) => ms > 1000 ? 0 : setTimeout(f, ms), getComputedStyle: () => ({ position: '' }),
    fetch: async url => ({ status: 200, json: async () => answers[url] || {} }) });
  vm.runInContext(fs.readFileSync(path.join(APP, 'workflowpanel.js'), 'utf8'), ctx, { filename: 'workflowpanel.js' });
  const $ = q => doc.querySelector(q), at = { inbox: 'i', step1: 'b1', step2: 'b2' };
  ctx.module.exports.open(host, at[part], {}); await later(20);
  const flat = n => n.textContent.replace(/\s+/g, ' ');
  return { $, text: () => flat($('#wf-body')), rows: () => [...$('#wf-routines').querySelectorAll('.trg-row')].map(flat) };
}

(async () => {
  // ---- the Inbox card: the row of each schedule ----
  {
    const p = await open([{ name: 'Harbour — List the boats.', prompt: 'List the boats.' }, { name: 'Weekend', prompt: JOB }, { name: 'Long', prompt: 'word '.repeat(400) }, { name: 'Alone', prompt: 'Look around.', runsLine: false }]);
    const [named, own, long, alone] = p.rows();
    A.ok(/fires at/.test(named) && !/Asks for/.test(named), 'its name already says the whole job: ' + named);
    A.ok(own.includes('Asks for: ' + SHOWN) && !p.$('#wf-routines .trg-row-meta b b'), 'and otherwise its row does, as plain text: ' + own);
    A.ok(/Asks for: “word .*…”/.test(long) && long.length < 420, 'a long one is cut: ' + long.length);
    A.ok(!/Asks for/.test(alone), 'a schedule that runs only its agent is not this workflow\'s: ' + alone);
  }
  // ---- what a row says of a run: from which step, or what it waits for ----
  {
    const p = await open([{ name: 'A', prompt: 'x' }, { name: 'B', prompt: 'x', waits: 'waits for your review' }, { name: 'C', prompt: 'x', enabled: false, state: 'paused' }, { name: 'D', prompt: 'x', agentId: 'bo', dockId: 'b2' }, { name: 'E', prompt: 'x', runsLine: false }]);
    const says = p.rows().map(r => [/runs the whole line/, /waits for your review/, /paused/, /mid-line step/, /runs only that agent/].map(q => q.test(r) ? 1 : 0).join(''));
    A.eq(says, ['10000', '01000', '00100', '00010', '00001'], 'one true thing each: a waiting or paused schedule of step 1 does not run from a mid-line step: ' + p.rows().join(' | '));
  }
  // ---- the step's card, where its instructions are changed ----
  {
    const p = await open([{ name: 'Weekend', prompt: JOB }], 'step1');
    A.ok(p.$('#wf-does') && p.text().includes('Along with these instructions, the schedule “Weekend” asks for: ' + SHOWN), 'beside the instructions of step 1: what its schedule asks for: ' + p.text().slice(-500));
    A.ok(!/the schedule/.test((await open([{ name: 'Weekend', prompt: JOB }], 'step2')).text()), 'a later step does not get it');
    A.ok(!/the schedule/.test((await open([], 'step1')).text()), 'no schedule, no words');
    A.ok(!/the schedule/.test((await open([{ name: 'Once', prompt: JOB, enabled: false, state: 'completed', schedule: { kind: 'once' } }], 'step1')).text()), 'nor for one that is over');
    A.ok((await open([{ name: 'Weekend', prompt: JOB, enabled: false, state: 'paused' }], 'step1')).text().includes('the schedule “Weekend” asks for:'), 'a paused one can be switched on again: it is named');
    const many = (await open([1, 2, 3, 4, 5].map(i => ({ name: 'S' + i, prompt: 'Only ' + i + '.' })), 'step1')).text();
    A.eq([(many.match(/asks for:/g) || []).length, /and 2 more schedules start this step\./.test(many)], [3, true], 'many: three, and how many more: ' + many.slice(-400));
  }
  // ---- which schedules can wait for a review: not one of these rows ----
  {
    const work = { name: 'Weekly sales', prompt: 'Weekly sales', dockId: 'wf_' + 'a'.repeat(24) + '_d0', stepsChanged: true };
    A.eq((await open([work, { name: 'Weekend', prompt: JOB }])).rows().map(r => /Weekly sales/.test(r)), [false], 'a schedule of a workflow made in WORK is in no card here, its agent on this line or not');
    const Edit = require('../sidecar/workflow-edit'), plan = text => ({ dockBays: [{ propId: 'b1', agentId: 'ada', brief: text, lineId: 'i' }] }), read = () => ({ status: 'ok', doc: {} });
    const [drawn] = Edit.bind([{ id: 'j', agentId: 'ada', dockId: 'b1', runsLine: true, enabled: true, state: 'scheduled', prompt: JOB }], read, () => plan('List the harbour prices.'));
    A.ok(!drawn.workflowBinding && !Edit.stepsChanged(() => plan('Something else.'))(drawn), 'a drawn workflow\'s schedule is never tied: its instructions change here and it does not wait');
    A.notThrows(() => Edit.assertReady(drawn, read, Date.now()), 'it runs on');
  }
  A.report('panel-schedule-request.test');
  process.exit(process.exitCode || 0);
})().catch(e => { console.error(e); process.exit(1); });
