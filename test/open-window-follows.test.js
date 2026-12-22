'use strict';
/* node test/open-window-follows.test.js: A WINDOW LEFT OPEN FOLLOWS THE STATION (0.17 live look, 2026-12-22).

   A one-time schedule fired and finished by itself while SCHEDULES was open, and its row went on saying "scheduled, next now, last never
   run" until someone reopened the window. USAGE kept the spend it was opened with, however many runs ended after that. Both now read the
   station again when a fire or a run ends. What someone is doing in the window (an editor, a history, a limit being typed) must stay. */
const A = require('./_assert.js');
const fs = require('fs'), path = require('path'), vm = require('vm');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const slice = (src, from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a); A.ok(a >= 0 && b > a, 'still there: ' + from.trim().slice(0, 50)); return src.slice(a, b); };
const makeBus = () => { const on = {}; return { on: (n, f) => { (on[n] = on[n] || []).push(f); }, off: (n, f) => { on[n] = (on[n] || []).filter(x => x !== f); }, emit: (n, p) => (on[n] || []).slice().forEach(f => f(p)), count: () => Object.values(on).reduce((t, l) => t + l.length, 0) }; };
const later = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  // SCHEDULES: which paint a new read gets
  {
    const live = slice(read('frontend/app/windows/routines.js'), '    const paintKey = j =>', '    let refreshId = 0, fullRead = false;');
    const bus = makeBus(), did = [], station = { enabled: true, jobs: [{ id: 'a' }] };
    let listener = null, stopped = 0;
    const scope = { U: { bus }, Map, JSON, listEl: { isConnected: true, editor: false, querySelector(s) { did.sel = s; return this.editor ? {} : null; } },
      refresh: () => did.push('all'), repaintFacts: jobs => did.push('rows ' + jobs.length), listedJobs: [], fullRead: false,
      QuerySpine: { subscribe: (k, f, o) => { A.eq([k, o.immediate, o.refresh], ['cron', false, false], 'it shares the one read of the scheduler'); listener = f; return () => { stopped++; }; },
        refresh: async () => { listener({ data: JSON.parse(JSON.stringify(station)), error: null }); } } };
    vm.runInNewContext(live + '\nthis.paintedAs = j => { painted = paintKey(j); };', scope);
    scope.paintedAs(station);
    bus.emit('cron.fire', {}); bus.emit('cron.result', {}); await later(0);
    A.eq(did.splice(0), ['rows 1', 'rows 1'], 'a fire that starts and one that ends change the row, not the whole list');
    station.jobs.push({ id: 'b' }); bus.emit('cron.result', {}); await later(0);
    A.eq(did.splice(0), ['all'], 'a schedule made elsewhere is listed');
    scope.listEl.editor = true; bus.emit('cron.result', {}); await later(0);
    A.eq(did.splice(0), ['rows 2'], 'but never over an open editor, history or MANAGE');
    for (const cls of ['.rt-edit', '.rt-resched', '.rt-hist', '.rt-manage[open]']) A.ok(did.sel.includes(cls), 'which counts ' + cls);
    scope.listEl.editor = false; scope.fullRead = true; bus.emit('cron.result', {}); await later(0);
    A.eq(did.splice(0), [], 'a full paint already on its way is left to finish (its own read would start another one, without end)');
    scope.fullRead = false; listener({ data: station, error: new Error('offline') });
    A.eq(did.splice(0), [], 'a failed read changes nothing');
    station.halted = true; bus.emit('cron.result', {}); await later(0);
    A.eq(did.splice(0), ['all'], 'an E-STOP shows too');
    scope.listEl.isConnected = false; bus.emit('cron.result', {}); await later(0);
    A.eq([did.splice(0), stopped, bus.count()], [[], 1, 0], 'a closed window stops listening');
  }

  // USAGE: the spend line and the calendar, and nothing else on the page
  {
    const text = read('frontend/app/stationui.js'), code = slice(text, '  const BG_KEYS =', '  // MODELS panel');
    const bus = makeBus(), nodes = new Map();
    const node = id => { if (!nodes.has(id)) { const cls = new Set(); nodes.set(id, { value: '', style: {}, isConnected: true, classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)), contains: c => cls.has(c) }, addEventListener() {}, setAttribute() {}, appendChild() {} }); } return nodes.get(id); };
    const caps = { perRun: 1, perAgent: 2, perDay: 3, global: 4 };
    let status = { caps, saved: caps, envDefaults: caps, spentToday: 0.5, lifetime: 1, runs: 2, accounting: { complete: true, durable: true } };
    let boards = 0;
    vm.runInNewContext(code + ';wireBudget(body)', { body: { querySelector: node }, U: { bus }, EasyUsage: { mount: () => { boards++; } }, Harness: { api: { get: async () => status, post: async () => ({ ok: true, j: status }) } },
      fmtUsd: n => '$' + n, esc: String, sfx() {}, document: {}, setTimeout: (f) => setTimeout(f, 0), clearTimeout });
    await later(5);
    A.ok(/\$0\.5/.test(node('#budget-spend').innerHTML) && boards === 1, 'opened with the spend of that moment');
    node('#bg-perRun').value = '7.5';
    status = Object.assign({}, status, { spentToday: 0.9, lifetime: 1.4, runs: 3 });
    bus.emit('agent.run.end', {}); bus.emit('agent.run.end', {}); await later(10);
    A.ok(/\$0\.9/.test(node('#budget-spend').innerHTML) && /3 runs/.test(node('#budget-spend').innerHTML), 'a run that ended is counted without reopening the page');
    A.eq([boards, node('#bg-perRun').value], [2, '7.5'], 'the calendar is read once for both, and the limit being typed stays');
    status = Object.assign({}, status, { spentToday: null, accounting: { complete: false, durable: true } });
    bus.emit('agent.run.end', {}); await later(10);
    A.ok(/\$0\.9/.test(node('#budget-spend').innerHTML), 'a total the station cannot vouch for is never drawn as a number');
    node('#budget-form').isConnected = false; bus.emit('agent.run.end', {});
    A.eq(bus.count(), 0, 'a closed page stops listening');
  }

  // FILES & REVIEWS: the whole library, and never under someone reading a card
  {
    const bus = makeBus(), fetched = [], html = {}, nodes = new Map();
    let items = [], armed = false, open = false;
    const mk = id => ({ id, value: '', dataset: {}, style: {}, isConnected: true, hidden: false, textContent: '', className: '', _on: {}, classList: { add() {}, remove() {}, toggle() {} },
      set innerHTML(v) { html[id] = String(v); }, get innerHTML() { return html[id] || ''; }, addEventListener(t, f) { this._on[t] = f; }, setAttribute() {}, getAttribute: () => null,
      contains: () => false, querySelector: () => null, querySelectorAll: () => [], appendChild() {} });
    const node = id => { if (!nodes.has(id)) nodes.set(id, mk(id)); return nodes.get(id); };
    const body = mk('body'); body.querySelector = s => (s.includes('data-armed') ? ((A.ok(s.includes('.dlv-head.on'), 'an open card counts too'), armed || open) ? {} : null) : node(s));
    const keep = { U: global.U, fetch: global.fetch, document: global.document, setTimeout: global.setTimeout };
    global.U = { bus, esc: String }; global.document = { activeElement: null, createElement: mk };
    global.fetch = async url => { fetched.push(url); return { ok: true, status: 200, json: async () => ({ items, total: items.length, projects: [], kinds: [], summary: { total: items.length, pending: 0, newestAt: 0 } }) }; };
    global.setTimeout = (f) => keep.setTimeout(f, 0);
    try {
      const D = require('../frontend/app/deliverables.js');
      D.mount(body); await later(5);
      A.ok(/NOTHING HERE YET/.test(html['#dl-list']) && fetched.length === 1, 'opened on an empty library');
      const row = (id, title) => ({ id, title, authored: true, status: 'produced', kind: 'files', runId: 'r-' + id, agentId: 'agent', files: [{ path: title, size: 5 }], size: 5, createdAt: Date.now() });
      items = [row('1', 'plan.md')]; bus.emit('agent.run.end', {}); bus.emit('workitem.delivered', {}); await later(10);
      A.ok(/plan\.md/.test(html['#dl-list']) && fetched.length === 2, 'a file a run just saved is listed, read once for both events');
      A.eq(node('#dl-msg').textContent, '', 'without a word in the message line');
      open = true; items = [row('2', 'second.md'), ...items]; bus.emit('agent.run.end', {}); await later(10);
      A.ok(!/second\.md/.test(html['#dl-list']) && fetched.length === 2, 'a card being read stays open: nothing is painted under it');
      open = false; armed = true; bus.emit('agent.run.end', {}); await later(10);
      A.eq(fetched.length, 2, 'nor under a key that asks SURE?');
      armed = false; html['#dl-list'] = 'same'; bus.emit('agent.run.end', {}); await later(10);
      A.ok(/second\.md/.test(html['#dl-list']), 'the next chance shows it');
      html['#dl-list'] = 'untouched'; bus.emit('agent.run.end', {}); await later(10);
      A.eq([html['#dl-list'], fetched.length], ['untouched', 4], 'an unchanged library is not painted again');
      global.fetch = async () => { throw new Error('offline'); }; bus.emit('agent.run.end', {}); await later(10);
      A.eq([html['#dl-list'], node('#dl-msg').textContent], ['untouched', ''], 'a read that failed behind the scenes changes nothing');
      node('#dl-list').isConnected = false; bus.emit('agent.run.end', {}); 
      A.eq(bus.count(), 0, 'a closed window stops listening to all four');
    } finally { Object.assign(global, keep); if (!keep.U) delete global.U; if (!keep.document) delete global.document; }
  }

  // RECORD: an agent's run history, never under a transcript being read
  {
    const bus = makeBus(), asked = [], html = {};
    let runs = [{ runId: 'r1', title: 'First job', reason: 'done', toolsOk: 1, turns: 1 }], unfolded = false, clicked = 0, transcript = false, fail = false;
    const foldKey = { addEventListener() {}, click() { clicked++; } };
    const mk = id => ({ isConnected: true, set innerHTML(v) { html[id] = String(v); }, get innerHTML() { return html[id] || ''; }, querySelectorAll: () => [],
      querySelector: q => (q === '#lb-chat-fold[aria-expanded="true"]' ? (unfolded ? foldKey : null) : q === '#lb-chat-fold' ? (/lb-chat-fold/.test(html[id] || '') ? foldKey : null) : null) });
    const nodes = { '#lb-list': mk('list'), '#lb-slag': mk('slag'), '#lb-insights': mk('insights') };
    const body = { querySelector: q => (q === '#lb-list .tx-open' ? (transcript ? {} : null) : nodes[q] || null) };
    const lanes = [], win = { DossierLanes: lanes };
    vm.runInNewContext(read('frontend/app/windows/logbook.js'), { window: win, U: { bus }, console, encodeURIComponent, clearTimeout, setTimeout: f => setTimeout(f, 0),
      StationUI: { h: { esc: String, fmtRel: String, present: [{ id: 'agent', name: 'NOVA' }], sel: 0 } },
      Harness: { api: { get: async url => { asked.push(url); if (fail) throw new Error('offline'); return /insights/.test(url) ? { totalRuns: runs.length, byReason: {}, byModel: [] } : { runs }; } } } });
    lanes[0](body).wire(); await later(5);
    A.ok(/First job/.test(html.list) && /1 run</.test(html.insights), 'opened with the runs of that moment');
    runs = [{ runId: 'r2', title: 'Second job', reason: 'done', toolsOk: 1 }, { runId: 'r3', title: 'Chat', reason: 'done' }, ...runs]; unfolded = true;
    bus.emit('agent.run.end', {}); await later(10);
    A.ok(/Second job/.test(html.list) && /3 runs</.test(html.insights), 'a run that ended is in the list and the counts');
    A.eq(clicked, 1, 'and the chat-only list someone unfolded is unfolded again');
    transcript = true; runs = [{ runId: 'r4', title: 'Third job', reason: 'done', toolsOk: 1 }, ...runs]; bus.emit('agent.run.end', {}); await later(10);
    A.ok(!/Third job/.test(html.list) && /4 runs</.test(html.insights), 'a transcript being read stays: the list waits, the counts do not');
    transcript = false; fail = true; bus.emit('agent.run.end', {}); await later(10);
    A.ok(/Second job/.test(html.list) && !/offline/.test(html.list + html.insights), 'a read that failed behind the scenes changes nothing');
    nodes['#lb-list'].isConnected = false; bus.emit('agent.run.end', {});
    A.eq(bus.count(), 0, 'a closed page stops listening');
  }
  A.report('open-window-follows.test');
})();
