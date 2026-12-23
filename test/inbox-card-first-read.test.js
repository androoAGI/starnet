'use strict';
/* node test/inbox-card-first-read.test.js: the Inbox card in Build Mode does not move its keys while it loads (0.17 release hold).

   The card opens at once and reads four things after that: the schedules, the channels, the triggers and the projects. Every answer drew
   its rows above the keys of the next start, so ⊕ MESSAGE RULE could be ⊕ WATCH GMAIL by the time the press landed. The automatic starts
   now keep their place until those four have answered once, and come together. The Send box above them is there from the start.
   The panel's own code on a small real page; the station's answers are held back one by one. */
const A = require('./_assert.js');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const APP = path.join(__dirname, '..', 'frontend', 'app');
const m = f => require(path.join(APP, f));
const makePage = require('./helpers/work-window').page;
const later = ms => new Promise(r => setTimeout(r, ms));

async function open() {
  const demo = require('../dev/seed-living-repeat').fixture(), st = m('worldmodel').create(demo.save.doc.station), P = m('pipeline');
  const doc = makePage('<div id="root"></div>'), waiting = {}, timers = [];
  const answers = {
    '/api/cron': { enabled: true, jobs: [1, 2, 3].map(i => ({ id: 'j' + i, name: 'Job ' + i, enabled: true, runsLine: true, state: 'scheduled', agentId: 'orion', scheduleDisplay: 'every 2h', schedule: { kind: 'interval' } })) },
    '/api/channels/status': { ok: true }, '/api/projects': { projects: [] }, '/api/routing/triggers': { triggers: [], hookBase: 'http://127.0.0.1:1/' }
  };
  const geo = () => st.projectGeometry(), plan = () => P.compileRoutingPlan(geo()), comps = () => P.lineComponents(geo());
  const lineOf = id => comps().find(c => [].concat(c.intakes || [], (c.bays || []).map(b => b.propId || b), c.outboxes || []).includes(id)) || comps()[0];
  const intake = st.props().find(p => p.t === 'intake').id;
  for (const j of answers['/api/cron'].jobs) Object.assign(j, { dockId: plan().dockBays[0].propId, agentId: plan().dockBays[0].agentId });
  const own = { root: () => doc.querySelector('#root'), station: () => st, plan, comps, geo, lineOfProp: lineOf, stationKey: () => 'k', agents: () => demo.save.doc.agents, agentLabel: id => id, lineNameOf: () => 'Line A',
    esc: s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]), api: p => p, human: String, valLabel: String, pollFeed: () => Promise.resolve(), sampleState: () => null,
    hasCompute: () => true, lineCycles: () => [], planGate: () => ({ ok: true }), machineDiagram: () => '', machineStill: () => '', workstationStill: () => '' };
  const host = new Proxy(own, { get: (o, k) => k in o ? o[k] : () => null });
  const ctx = vm.createContext({ console, document: doc, window: {}, module: { exports: {} }, localStorage: { getItem: () => null, setItem() {} }, Pipeline: P, WorkflowLine: m('workflowline'), WorldModel: m('worldmodel'),
    requestAnimationFrame: f => setImmediate(f), setInterval: () => 1, clearInterval() {}, clearTimeout, setTimeout: (f, ms) => ms > 1000 ? timers.push(f) : setTimeout(f, ms), getComputedStyle: () => ({ position: '' }),
    fetch: url => new Promise((done, fail) => { waiting[url] = ok => ok === false ? fail(Error('offline')) : done({ status: 200, json: async () => answers[url] || {} }); }) });
  vm.runInContext(fs.readFileSync(path.join(APP, 'workflowpanel.js'), 'utf8'), ctx, { filename: 'workflowpanel.js' });
  ctx.module.exports.open(host, intake, {});
  const $ = q => doc.querySelector(q);
  // every key under the Send box, in order: what a press can hit
  const keys = () => $('#wf-body').querySelectorAll('button').filter(b => !b.closest('.wf-send')).map(b => b.textContent.trim());
  return { $, doc, keys, timers, S: ctx.module.exports._state, answer: async (url, ok) => { A.ok(waiting[url], 'fixture: the card asked for ' + url); waiting[url](ok); await later(8); } };
}
const READS = ['/api/cron', '/api/channels/status', '/api/projects', '/api/routing/triggers'];

(async () => {
  for (const order of [READS, [...READS].reverse()]) {
    const p = await open(), send = p.$('#wf-send-in');
    A.ok(send && p.$('#wf-send'), 'the Send box is there at once');
    A.ok(/Or start it automatically/.test(p.$('#wf-starts').textContent) && /Reading/.test(p.$('#wf-starts').textContent), 'the automatic starts say they are being read');
    const seen = [p.keys()];
    for (const url of order) { await p.answer(url); seen.push(p.keys()); }
    A.eq(seen.slice(0, 4), [[], [], [], []], order[0] + ' first: no key below the Send box can be pressed while one of the four is still out: ' + JSON.stringify(seen.slice(0, 4)).slice(0, 300));
    A.ok(['⊕ ADD A SCHEDULE', '⊕ MESSAGE RULE', '⊕ WATCH GMAIL', '⊕ WATCH A FOLDER', '⊕ ADD A WEBHOOK'].every(k => seen[4].includes(k)) && /Job 3/.test(p.$('#wf-routines').textContent), 'then they come together, with their rows: ' + seen[4].join(' | '));
  }
  // a job being typed when the last answer comes: the words, the field and the cursor stay, and the starts still come
  {
    const p = await open(), send = p.$('#wf-send-in');
    send.focus(); send.value = 'Find the best'; send.dispatchEvent({ type: 'input', target: send }); send.setSelectionRange(4, 7);
    for (const url of READS) await p.answer(url);
    const now = p.$('#wf-send-in');
    A.eq([now.value, p.doc.activeElement === now, now.selectionStart, now.selectionEnd, p.keys().includes('⊕ ADD A SCHEDULE')], ['Find the best', true, 4, 7, true], 'typing goes on, and the starts are there');
  }
  // an answer that fails, or never comes, does not keep the keys away
  {
    const p = await open();
    for (const url of READS) await p.answer(url, url !== '/api/channels/status');
    A.ok(p.keys().includes('⊕ WATCH GMAIL'), 'a failed read counts as an answer');
    const q = await open();
    await q.answer('/api/cron');
    A.ok(!q.keys().length && q.timers.length, 'fixture: three are still out');
    q.timers.forEach(f => f()); await later(8);
    A.ok(q.keys().includes('⊕ ADD A SCHEDULE'), 'one that never comes keeps them away for a few seconds at most');
  }
  A.report('inbox-card-first-read.test');
  process.exit(process.exitCode || 0);
})().catch(e => { console.error(e); process.exit(1); });
