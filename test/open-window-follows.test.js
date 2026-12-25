'use strict';
/* node test/open-window-follows.test.js: A WINDOW LEFT OPEN FOLLOWS THE STATION (0.17 live look, 2026-12-22).

   A one-time schedule fired and finished by itself while SCHEDULES was open, and its row went on saying "scheduled, next now, last never
   run" until someone reopened the window. USAGE kept the spend it was opened with, FILES & REVIEWS and RECORD the list they were opened
   with. All four now read the station again when work ends, through one rule (util.js U.follow). What someone is doing in the window (an
   editor, a history, a limit being typed, an open card or transcript, a key asking SURE?, selected text, the keyboard's place) stays. */
const A = require('./_assert.js');
const fs = require('fs'), path = require('path'), vm = require('vm');
const { page } = require('./helpers/page-dom.js');
const { functionSourceIn } = require('./helpers/source.js');
const real = { setTimeout: global.setTimeout, clearTimeout: global.clearTimeout, now: Date.now };
// the page's waits (0.9 s after work, 2 s between tries) pass at once, and the clock moves on by as much; a read's own time limit stays
let clock = 1e6, ahead = 0;
Date.now = () => real.now() + ahead;
global.setTimeout = (f, ms) => ms >= 100 && ms <= 2000 ? real.setTimeout(() => { ahead += ms; f(); }, 1) : real.setTimeout(f, ms);
const U = require('../frontend/js/util.js'), { QuerySpine } = require('../frontend/app/queryspine.js');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const slice = (src, from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a); A.ok(a >= 0 && b > a, 'still there: ' + from.trim().slice(0, 50)); return src.slice(a, b); };
const later = ms => new Promise(r => real.setTimeout(r, ms));
const till = async f => { for (let i = 0; i < 300 && !f(); i++) await later(5); };   // up to 1.5 s for something that must come
const listeners = () => Object.values(U.bus._h).reduce((t, l) => t + l.length, 0);
const fresh = () => { U.bus._h = {}; U._following = []; };

(async () => {
  // THE RULE
  {
    fresh();
    const timers = []; let id = 0;
    const ctx = { module: { exports: {} }, Date: { now: () => clock }, setTimeout: (f, ms) => { timers.push({ id: ++id, at: clock + ms, f }); return id; }, clearTimeout: x => { const i = timers.findIndex(t => t.id === x); if (i >= 0) timers.splice(i, 1); }, console, document: { addEventListener() {} }, window: {} };
    vm.runInNewContext(read('frontend/js/util.js'), ctx);
    const V = ctx.module.exports, pass = ms => { const end = clock + ms; for (;;) { const t = timers.filter(x => x.at <= end).sort((a, b) => a.at - b.at)[0]; if (!t) break; clock = t.at; timers.splice(timers.indexOf(t), 1); t.f(); } clock = end; };
    let reads = 0, busy = false; const el = { isConnected: true };
    V.follow(el, ['a', 'b'], () => { reads++; }, () => busy);
    V.bus.emit('a'); V.bus.emit('b'); pass(800); A.eq(reads, 0, 'it waits a moment: what a run saved is on its way to disk');
    pass(200); A.eq(reads, 1, 'two events close together are one read');
    for (let i = 0; i < 100; i++) { V.bus.emit('a'); pass(100); }
    A.ok(reads >= 2 && reads <= 4, 'ten seconds of work without a pause is read every five, not never and not a hundred times (' + (reads - 1) + ')');
    pass(1000); let ends = 0, read1 = 0; const W = { isConnected: true }; V.follow(W, ['e'], () => { read1 = clock; });
    for (let i = 0; i < 8; i++) { V.bus.emit('e'); ends = clock; pass(700); } pass(3000);
    A.ok(read1 >= ends + 900, 'the last run of a burst is read 0.9 s after it ended, not a moment after (its row is saved after it says it ended)'); W.isConnected = false; V.bus.emit('e');
    busy = true; V.bus.emit('a'); pass(5900); V.bus.emit('a'); busy = false; const early = reads; pass(1500);
    A.eq(reads - early, 2, 'nor when the wait for a reader ends just after a run did: read then, and once more');
    const n = reads; busy = true; V.bus.emit('a'); pass(9000);
    A.eq(reads, n, 'nothing is read under someone who is reading');
    busy = false; pass(2000); A.eq(reads, n + 1, 'and it catches up by itself, without another event');
    el.isConnected = false; V.bus.emit('a');
    A.eq([Object.values(V.bus._h).flat().length, V._following.length, timers.length], [0, 0, 0], 'a closed window stops at the next event');
    const shut = { isConnected: true }; V.follow(shut, ['a'], () => {}); shut.isConnected = false; pass(6000);
    const building = { isConnected: false }; V.follow(building, ['a'], () => {});
    A.eq(V._following.length, 1, 'or as soon as another window opens, so an idle station keeps no closed one');
    V.follow({ isConnected: true }, ['a'], () => {});
    A.eq(V._following.length, 2, 'while one still being built is left alone');
    // a window that is closing is on the page for a moment more: a read that lands then asks again, and nothing may start
    const shutting = { isConnected: true }; let late = 0, f; f = V.follow(shutting, ['z'], () => { late++; f.stop(); f.again(); });
    V.bus.emit('z'); pass(500); V.bus.emit('z'); pass(9000);
    A.eq([late, timers.length], [1, 0], 'what was stopped stays stopped: no timer is left behind by a read that was still on its way');
  }

  // THE WINDOW'S SCOPE: closing stops it at once, building the part again replaces it (the leak check found a closed SCHEDULES still held)
  const owned = {};   // name -> the stop each window below handed over
  const ownLive = (el, name, stop) => { A.ok(el && typeof stop === 'function', name + ' hands its window a way to stop'); if (owned[name]) owned[name](); owned[name] = stop; };
  {
    const ui = read('frontend/app/stationui.js'), ctx = { U, setInterval, clearInterval, setTimeout: global.setTimeout, clearTimeout };
    vm.runInNewContext(slice(ui, '  function makeWindowScope() {', '  function syncBB() {') + '\nthis.make = makeWindowScope; this.ownLive = ownLive;', ctx);
    const w = { _scope: ctx.make() }, el = { closest: () => w }; let first = 0, second = 0, lost = 0;
    ctx.ownLive(el, 'x', () => { first++; }); ctx.ownLive(el, 'x', () => { second++; }); A.eq([first, second], [1, 0], 'a part that is built again stops its earlier self');
    w._scope.dispose(); A.eq([first, second], [1, 1], 'closing the window stops the last one');
    ctx.ownLive(el, 'x', () => { first++; }); A.eq([first, second], [2, 1], 'one handed over after its window closed is stopped at once');
    ctx.ownLive({ closest: () => null }, 'x', () => { lost++; }); A.eq(lost, 0, 'a part built outside any open window is left to the rule itself');
    A.ok(/scopeOf, ownLive, sectionsOf,/.test(ui) && /if \(w\._scope\) w\._scope\.dispose\(\);/.test(ui), 'the windows can reach it, and closeTerm runs the scope');
  }

  // SCHEDULES, its own code on a small page
  {
    fresh(); QuerySpine._resetForTest(); QuerySpine._setTimersForTest(() => 1, () => {});
    const { document } = page('<div id="b"><div id="gate"></div><div id="list"></div></div>'), $ = s => document.querySelector(s);
    const src = read('frontend/app/windows/routines.js'), code = slice(src, '    function repaintAccess(jobs) {', '    // SELF-INITIATION');
    for (const part of ['class="rt-access"', 'class="rt-image-access"', 'class="rt-grants"', 'data-act="toggle"', 'data-act="run"', 'data-act="history"', '<details class="rt-manage">']) A.ok(src.includes(part), 'a row still has ' + part);
    const station = { enabled: true, armSet: true, jobs: [] }; let gets = 0, hold = null, down = false, repaints = 0;
    QuerySpine._setGetForTest(async () => { gets++; const answer = JSON.parse(JSON.stringify(station)); if (hold) await hold; if (down) throw new Error('offline'); return answer; });
    const row = j => '<div class="mc-row" data-id="' + j.id + '" data-on="' + (j.enabled ? 1 : 0) + '"><div class="mc-top"><b>' + j.name + '</b>' + (j.running ? '● running' : j.enabled ? 'scheduled' : '○ paused') + '<span class="rt-grants">' + (j.accessPaused ? '⚠ access paused' : '') + '</span></div><div class="mc-url">last ' + (j.last || 'never run') + '</div><div class="mc-acts">' +
      '<button data-act="run"' + (j.running ? ' disabled' : '') + '>▶ RUN NOW</button><button data-act="toggle">' + (j.enabled ? '⏸ DISABLE' : '▶ ENABLE') + '</button><button data-act="history"' + (j.last ? '' : ' disabled') + '>☰ HISTORY</button>' +
      '<span class="rt-access">' + (j.accessPaused ? '<button data-act="review-access">REVIEW ACCESS</button>' : '') + '</span><details class="rt-manage"><summary>MANAGE</summary><button data-act="edit">✎ EDIT TASK</button><span class="rt-image-access"></span><button data-act="remove">✕ DELETE</button></details></div></div>';
    let picking = null;
    const scope = { document, U: Object.assign(Object.create(U), { selecting: el => !!picking && el.contains(picking) }), QuerySpine, row, console, Map, JSON, Promise, Array, Object, Number, String, body: $('#b'), listEl: $('#list'), gateEl: $('#gate'), listedJobs: [], scheduleLines: [], startLines: () => [], schedulerArmed: false, maxConsecutive: 0, maxPendingDeliveries: 0, esc: String, tickHealthLine: () => '', positionOut() { repaints++; }, notify() {}, sfx() {}, Harness: {}, H: { ownLive } };
    const on = U.bus.on, off = U.bus.off; A.ok(on && off, 'the real event bus');
    vm.runInNewContext(code + '\nthis.refresh = refresh;', scope);
    const job = (id, x) => Object.assign({ id, name: 'Job ' + id, enabled: true }, x);
    const end = async () => { U.bus.emit('cron.result', {}); await later(12); }, key = (id, act) => $('[data-id="' + id + '"] [data-act="' + act + '"]'), text = id => $('[data-id="' + id + '"]').textContent;
    station.jobs = [job('a'), job('b')]; await scope.refresh(); repaints = 0;
    A.ok(/scheduled/.test(text('a')) && key('a', 'history').disabled, 'opened on two schedules that never ran');

    station.jobs[0].last = '✓ just now'; await end();
    A.ok(/✓ just now/.test(text('a')) && !key('a', 'history').disabled && !repaints, 'a schedule that ran by itself shows on its row, and its history can be opened');
    station.jobs[0].enabled = false; key('a', 'toggle').focus(); await end();
    A.eq([/paused/.test(text('a')), key('a', 'toggle').textContent, $('[data-id="a"]').dataset.on], [true, '▶ ENABLE', '0'], 'one the station paused says ENABLE: what the key says is what it does');
    A.ok(document.activeElement === key('a', 'toggle'), 'and the keyboard is still on it');
    station.jobs[1].accessPaused = true; await end();
    A.ok(/access paused/.test(text('b')) && key('b', 'review-access'), 'the "access paused" mark comes with the key that answers it');

    const same = $('[data-id="a"] .mc-top'); await end();
    A.ok($('[data-id="a"] .mc-top') === same, 'a row that did not change is not drawn again');
    picking = same; station.jobs[0].last = '✓ again'; await end(); A.ok($('[data-id="a"] .mc-top') === same, 'nor one whose text someone is selecting');
    picking = null; await end(); A.ok(/✓ again/.test(text('a')), 'that one follows afterwards');

    key('b', 'run').textContent = '… posting line'; key('b', 'run').disabled = true; station.jobs[1].last = 'x'; await end();
    A.eq(key('b', 'run').textContent, '… posting line', 'a RUN NOW still on its way is not handed back to be pressed twice');
    // RUN NOW takes minutes. What was opened and typed meanwhile was thrown away when it ended (0.17 hold): the real press, its real end
    {
      key('b', 'run').textContent = '▶ RUN NOW'; key('b', 'run').disabled = false;
      const out = document.createElement('div'); out.innerHTML = '<div class="rt-out-b"></div>';
      const press = vm.runInContext('(async (btn, rowEl, id) => {' + slice(src, "      if (act === 'run') {\n", '\n      }\n    });').replace("if (act === 'run') {", '{') + '\n}})', Object.assign(scope, { sfx() {}, showRunOut() {}, notify() {}, outEl: out, TextDecoder, Error,
        fetch: async () => { const typing = document.createElement('div'); typing.className = 'rt-edit'; typing.innerHTML = '<textarea>half a sentence</textarea>'; $('[data-id="a"]').after(typing); $('[data-id="a"] .rt-manage').setAttribute('open', ''); station.jobs[1].last = '✓ pressed'; return { ok: true, body: { getReader: () => ({ read: async () => ({ done: true }) }) } }; } }));
      await press(key('b', 'run'), $('[data-id="b"]'), 'b'); await later(12);
      A.eq([$('.rt-edit textarea')?.value ?? $('.rt-edit textarea')?.textContent, $('[data-id="a"] .rt-manage').hasAttribute('open')], ['half a sentence', true], 'a run that ends leaves an open editor, its words and an open MANAGE alone');
      A.eq([/✓ pressed/.test(text('b')), key('b', 'run').textContent, key('b', 'run').disabled], [true, '▶ RUN NOW', false], 'and its own row says how it went');
      await scope.refresh();   // DISABLE or DELETE pressed on another row draws the whole list
      A.eq([$('.rt-edit textarea')?.value ?? $('.rt-edit textarea')?.textContent, $('.rt-edit')?.previousElementSibling?.dataset.id], ['half a sentence', 'a'], 'a press on another row keeps the editor under its own');
      const kept = station.jobs.shift(); await scope.refresh(); A.ok(!$('.rt-edit'), 'its schedule deleted: the editor goes with it'); station.jobs.unshift(kept); await scope.refresh();
      $('.rt-edit')?.remove(); $('[data-id="a"] .rt-manage').removeAttribute('open'); repaints = 0;
    }
    key('b', 'run').textContent = '▶ RUN NOW'; key('b', 'run').disabled = false;

    // two jobs end while a read is under way: the last word is read too
    let go; hold = new Promise(r => { go = r; }); station.jobs[0].running = true; gets = 0; U.bus.emit('cron.fire', {}); await later(6);
    station.jobs[0].running = false; station.jobs[0].last = '✓ done'; U.bus.emit('cron.result', {}); await later(6); go(); hold = null; await till(() => /✓ done/.test(text('a')));
    A.ok(/✓ done/.test(text('a')) && !/running/.test(text('a')) && !key('a', 'run').disabled, 'a result that comes during a read is not lost');
    A.ok(gets <= 3, 'without a storm of reads (' + gets + ')');
    // the rail's own poll set out before the event
    hold = new Promise(r => { go = r; }); QuerySpine.refresh('cron').catch(() => {}); await later(2); const free = go; hold = null; station.jobs[0].last = '✓ newest'; await end(); free(); await later(6);
    A.ok(/✓ newest/.test(text('a')), 'an answer older than the event never has the last word');

    station.jobs.push(job('c')); await end(); A.ok($('[data-id="c"]') && repaints === 1, 'a schedule made elsewhere is listed');
    hold = new Promise(r => { go = r; }); station.jobs.push(job('d')); U.bus.emit('cron.result', {}); await later(4); go(); hold = new Promise(r => { go = r; }); await later(4);
    const editor = document.createElement('div'); editor.className = 'rt-edit'; $('#list').appendChild(editor); go(); hold = null; await later(10);
    A.ok(editor.isConnected && !$('[data-id="d"]'), 'an editor opened while the new list was on its way is not wiped by it');
    editor.remove(); await end(); A.ok($('[data-id="d"]'), 'the list follows once it is closed');
    station.jobs.push(job('e')); down = true; await end(); A.ok($('[data-id="d"]') && !/not answering/.test($("#list").textContent), 'a read that failed behind the scenes changes nothing');
    await scope.refresh(); A.ok(/not answering/.test($("#list").textContent), 'one the person asked for says so');
    down = false; await end(); A.ok($('[data-id="e"]'), 'and the list comes back by itself');
    $('[data-id="a"] .rt-manage summary').focus(); station.jobs.push(job('f')); await end();
    A.ok($('[data-id="f"]') && document.activeElement === $('[data-id="a"] .rt-manage summary'), 'a longer list keeps the keyboard on a closed MANAGE');
    const menu = $('[data-id="a"] .rt-manage'); menu.setAttribute('open', ''); A.ok(/SCHEDULING IS ON/.test($('#gate').textContent), 'scheduling is on');
    station.halted = true; await end(); A.ok(/E-STOP/.test($('#gate').textContent) && !/IS ON/.test($('#gate').textContent), 'an E-STOP shows at once, over an open MANAGE too');
    A.ok($('[data-id="a"] .rt-manage') === menu, 'which stays open');
    owned['schedules-live'](); A.eq([listeners(), QuerySpine._debug('cron').listeners], [0, 0], 'a closed window stops listening');
  }

  // USAGE: the spend line and the calendar, and nothing else on the page
  {
    fresh();
    const text = read('frontend/app/stationui.js'), code = slice(text, '  const BG_KEYS =', '  // MODELS panel');
    const nodes = new Map();
    const node = id => { if (!nodes.has(id)) { const cls = new Set(); nodes.set(id, { value: '', style: {}, isConnected: true, classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)), contains: c => cls.has(c) }, addEventListener(t, f) { this['on' + t] = f; }, appendChild() {} }); } return nodes.get(id); };
    const caps = { perRun: 1, perAgent: 2, perDay: 3, global: 4 };
    let status = { caps, saved: caps, envDefaults: caps, spentToday: 0.5, lifetime: 1, runs: 2, accounting: { complete: true, durable: true } }, wait = null;
    const boards = [];
    vm.runInNewContext(code + ';wireBudget(body)', { sectionsOf: () => ({}), AutonomyStore: { keepReading: (el, read) => read(true) }, ownLive, body: { querySelector: node }, U, EasyUsage: { mount: (h, quiet) => { boards.push(!!quiet); } }, Harness: { api: { get: async () => { const s = status; if (wait) await wait; return s; }, post: async () => ({ ok: true, j: status }) } },
      fmtUsd: n => '$' + n, esc: String, sfx() {}, document: {}, setTimeout: global.setTimeout, clearTimeout });
    await later(5);
    A.ok(/\$0\.5/.test(node('#budget-spend').innerHTML) && boards.length === 1, 'opened with the spend of that moment');
    node('#bg-perRun').value = '7.5';
    status = Object.assign({}, status, { spentToday: 0.9, lifetime: 1.4, runs: 3 });
    U.bus.emit('agent.run.end', {}); U.bus.emit('agent.run.end', {}); await later(12);
    A.ok(/\$0\.9/.test(node('#budget-spend').innerHTML) && /3 runs/.test(node('#budget-spend').innerHTML), 'a run that ended is counted without reopening the page');
    A.eq([boards, node('#bg-perRun').value], [[false, true], '7.5'], 'the calendar is read once for both, quietly, and the limit being typed stays');
    let go; wait = new Promise(r => { go = r; }); U.bus.emit('agent.run.end', {}); await later(4); wait = null;
    status = Object.assign({}, status, { spentToday: 1.1 }); U.bus.emit('agent.run.end', {}); await later(6); go(); await later(4);
    A.ok(/\$1\.1/.test(node('#budget-spend').innerHTML), 'of two reads the newest one is drawn, whichever answers last');
    status = Object.assign({}, status, { spentToday: null, accounting: { complete: false, durable: true } });
    U.bus.emit('agent.run.end', {}); await later(12);
    A.ok(/\$1\.1/.test(node('#budget-spend').innerHTML), 'a total the station cannot vouch for is never drawn as a number');
    owned['usage-live'](); A.eq(listeners(), 0, 'a closed page stops listening');

    const EasyUsage = require('../frontend/app/easy-usage.js'), days = [{ day: '2026-12-22', runs: 2, usd: 0.1, tokens: 10 }], keep = global.Harness;
    const { document } = page('<div id="u"></div>'), host = document.querySelector('#u'), was = global.document; global.document = document;
    let fail = false; global.Harness = { api: { get: async () => { if (fail) throw new Error('offline'); return { ok: true, known: true, today: '2026-12-22', days }; } } };
    try {
      await EasyUsage.mount(host); A.ok(host.querySelector('.uh-grid'), 'the calendar is drawn');
      host.querySelector('[data-uh="tokens"]').focus(); await EasyUsage.mount(host, true);
      A.ok(document.activeElement.isConnected && document.activeElement === host.querySelector('[data-uh="tokens"]'), 'drawn again, the keyboard is still on its key');
      fail = true; await EasyUsage.mount(host, true); A.ok(host.querySelector('.uh-grid'), 'a quiet read that fails leaves the calendar');
      await EasyUsage.mount(host); A.ok(!host.querySelector('.uh-grid') && /unavailable/.test(host.textContent), 'the read a person waits for says so');
    } finally { global.Harness = keep; global.document = was; if (!keep) delete global.Harness; if (!was) delete global.document; }
  }

  // FILES & REVIEWS: the whole library, and never under someone reading a card
  {
    fresh();
    const fetched = [], html = {}, nodes = new Map();
    let items = [], armed = false, open = false, down = false;
    const mk = id => ({ id, value: '', dataset: {}, style: {}, isConnected: true, hidden: false, textContent: '', className: '', _on: {}, classList: { add() {}, remove() {}, toggle() {} },
      set innerHTML(v) { html[id] = String(v); }, get innerHTML() { return html[id] || ''; }, addEventListener(t, f) { this._on[t] = f; }, setAttribute() {}, getAttribute: () => null,
      contains: () => false, querySelector: () => null, querySelectorAll: () => [], appendChild() {} });
    const node = id => { if (!nodes.has(id)) nodes.set(id, mk(id)); return nodes.get(id); };
    const body = mk('body'); body.querySelector = s => (s.includes('data-armed') ? ((A.ok(s.includes('.dlv-head.on'), 'an open card counts too'), armed || open) ? {} : null) : node(s));
    const keep = { U: global.U, fetch: global.fetch, document: global.document, StationUI: global.StationUI };
    global.StationUI = { h: { ownLive } };
    global.U = U; global.document = { activeElement: null, createElement: mk };
    global.fetch = async url => { fetched.push(url); if (down) throw new Error('offline'); return { ok: true, status: 200, json: async () => ({ items, total: items.length, projects: [], kinds: [], summary: { total: items.length, pending: 0, newestAt: 0 } }) }; };
    try {
      const D = require('../frontend/app/deliverables.js');
      D.mount(body); await later(5);
      A.ok(/NOTHING HERE YET/.test(html['#dl-list']) && fetched.length === 1, 'opened on an empty library');
      const row = (id, title) => ({ id, title, authored: true, status: 'produced', kind: 'files', runId: 'r-' + id, agentId: 'agent', files: [{ path: title, size: 5 }], size: 5, createdAt: Date.now() });
      items = [row('1', 'plan.md')]; U.bus.emit('agent.run.end', {}); U.bus.emit('workitem.delivered', {}); await later(12);
      A.ok(/plan\.md/.test(html['#dl-list']) && fetched.length === 2, 'a file a run just saved is listed, read once for both events');
      A.eq(node('#dl-msg').textContent, '', 'without a word in the message line');
      open = true; items = [row('2', 'second.md'), ...items]; U.bus.emit('agent.run.end', {}); await later(12);
      A.ok(!/second\.md/.test(html['#dl-list']) && fetched.length === 2, 'a card being read stays open: nothing is painted under it');
      open = false; armed = true; await later(12); A.eq(fetched.length, 2, 'nor under a key that asks SURE?, whichever key it is');
      armed = false; await later(12);
      A.ok(/second\.md/.test(html['#dl-list']) && fetched.length === 3, 'the list catches up by itself as soon as that is over');
      html['#dl-list'] = 'untouched'; U.bus.emit('agent.run.end', {}); await later(12);
      A.eq([html['#dl-list'], fetched.length], ['untouched', 4], 'an unchanged library is not painted again');
      down = true; U.bus.emit('agent.run.end', {}); await later(12);
      A.eq([html['#dl-list'], node('#dl-msg').textContent], ['untouched', ''], 'a read that failed behind the scenes changes nothing');
      node('#dl-refresh')._on.click?.({}); await later(5);
      if (/Could not load/.test(node('#dl-msg').textContent)) { down = false; U.bus.emit('agent.run.end', {}); await later(12); A.eq(node('#dl-msg').textContent, '', 'and a failure someone was shown is taken back once the library can be read'); }
      else A.ok(false, 'REFRESH says when the library cannot be read');
      owned['files-live'](); A.eq(listeners(), 0, 'a closed window stops listening to all four');
      // a picture preview still being fetched when the window closes ends with it (it went on for up to 30 seconds)
      let signal = null; const host = mk('host'), link = { dataset: { file: '0' }, closest: s => s === 'a[data-file]' ? link : s === '[data-i]' ? { dataset: { i: '0' }, querySelector: () => host } : null };
      Object.assign(items[0].files[0], { preview: 'image', openUrl: '/api/file?agent=agent&path=second.md' }); node('#dl-refresh')._on.click?.({}); await later(5);
      global.fetch = (url, o) => new Promise((ok, no) => { signal = o.signal; o.signal.addEventListener('abort', () => no(new Error('aborted'))); });
      const opened = node('#dl-list')._on.click({ target: link, preventDefault() {}, stopPropagation() {} }); await later(5);
      A.ok(signal && !signal.aborted && /Loading safe preview/.test(html.host), 'a picture is being fetched');
      owned['files-preview']?.(); await opened; A.eq([signal.aborted, node('#dl-msg').textContent], [true, ''], 'closing the window ends that request, without a word about it');
    } finally { Object.assign(global, keep); if (!keep.U) delete global.U; if (!keep.document) delete global.document; if (!keep.StationUI) delete global.StationUI; }
  }

  // RECORD: an agent's run history, never under a transcript being read
  {
    fresh();
    const asked = [], markup = '<div id="lb-list"></div><div id="lb-slag"></div><div id="lb-insights"></div>', { document } = page('<div id="b">' + markup + '</div>'), body = document.querySelector('#b'), $ = s => document.querySelector(s);
    const job = (n, title, x) => Object.assign({ runId: 'r' + n, streamId: 's' + n, title, reason: 'done', toolsOk: 1, turns: 1 }, x);
    let runs = [job(1, 'First job'), job(90, 'Morning schedule', { internal: true, housekeeping: false }), job(91, 'Suggest tasks', { internal: true, housekeeping: true })], fail = false, wait = null, picking = false, clicks = 0;
    document.addEventListener('click', () => { clicks++; });
    const lanes = [], win = { DossierLanes: lanes, getSelection: () => '' }, sel = { present: [{ id: 'agent', name: 'NOVA' }, { id: 'two', name: 'ADA' }], sel: 0 };
    const sayUnread = vm.runInNewContext('(' + functionSourceIn(read('frontend/app/stationui.js'), 'sayUnread') + ')', { document, sfx() {}, mkEl: (t, c, h) => { const e = document.createElement(t); e.className = c || ''; if (h) e.innerHTML = h; return e; } });
    vm.runInNewContext(read('frontend/app/windows/logbook.js'), { window: win, document, TurnKinds: require('../frontend/app/turnkinds.js'), U: Object.assign(Object.create(U), { selecting: () => picking }), console, encodeURIComponent, JSON, Array,
      StationUI: { h: Object.assign({ esc: String, fmtRel: String, ownLive, sfx() {}, sayUnread }, sel) },
      Harness: { api: { get: async url => { asked.push(url); const mine = runs.slice(), w = wait; if (w) await w; if (fail) throw new Error('offline'); return /insights/.test(url) ? { totalRuns: mine.length, byReason: {}, byModel: [] } : /transcript/.test(url) ? { turns: [{ role: 'user', content: 'hello' }] } : { runs: mine }; } } } });
    lanes[0](body).wire(); await later(5);
    const list = () => $('#lb-list').textContent, counts = () => $('#lb-insights').textContent, end = async () => { U.bus.emit('agent.run.end', {}); await later(14); };
    A.ok(/First job/.test(list()) && /3 runs/.test(counts()), 'opened with the runs of that moment');
    A.ok(/Morning schedule/.test(list()) && !/Suggest tasks/.test(list()), 'a scheduled run is the agent\'s work and is listed; the station\'s own errand is not');
    runs = [job(2, 'Second job'), job(3, 'Chat', { toolsOk: 0 }), ...runs]; await end();
    A.ok(/Second job/.test(list()) && /5 runs/.test(counts()), 'a run that ended is in the list and the counts');
    $('#lb-chat-fold').click(); A.ok(!$('#lb-chat-rows').hidden, 'someone unfolds the chat-only list'); clicks = 0;
    $('#lb-chat-fold').focus(); runs = [job(4, 'Third job'), ...runs]; await end();
    A.ok(/Third job/.test(list()) && !$('#lb-chat-rows').hidden && /▾/.test($('#lb-chat-fold').textContent), 'which is still unfolded after the next run');
    A.eq(clicks, 0, 'without a click of its own (that shut the menus open elsewhere and made a sound)');
    A.ok(document.activeElement === $('#lb-chat-fold'), 'and the keyboard is still on its key');
    const kept = $('#lb-list').firstElementChild, counted = $('#lb-insights').firstElementChild; await end();
    A.ok($('#lb-list').firstElementChild === kept && $('#lb-insights').firstElementChild === counted, 'another agent\'s run, which changes nothing here, draws nothing again');
    $('[data-run="r2"] .lb-tx-btn').click(); await later(3); runs = [job(5, 'Fourth job'), ...runs]; await end();
    A.ok(!/Fourth job/.test(list()) && /hello/.test(list()) && /7 runs/.test(counts()), 'a transcript being read stays: the list waits, the counts do not');
    $('[data-run="r2"] .lb-tx-btn').click(); await later(14); A.ok(/Fourth job/.test(list()), 'the list catches up when it is closed');
    picking = true; runs = [job(6, 'Fifth job'), ...runs]; await end(); A.ok(!/Fifth job/.test(list()), 'nor is text someone is selecting taken away');
    picking = false; await later(14); A.ok(/Fifth job/.test(list()), 'and that is caught up too');
    { const before = runs, errand = n => job(1000 + n, 'Errand ' + n, { internal: true, housekeeping: true });
      runs = [...Array.from({ length: 120 }, (_, n) => errand(n)), ...Array.from({ length: 130 }, (_, n) => job(2000 + n, 'Own job ' + n + '.'))]; await end();
      A.ok(/limit=300$/.test(asked.filter(u => /runs\?/.test(u)).pop()) && /Own job 99\./.test(list()) && !/Own job 100\.|Errand/.test(list()), 'a hundred of the agent\'s own runs, however many errands lie between them');
      runs = before; await end(); }
    fail = true; await end(); A.ok(/Fifth job/.test(list()) && !/could not be read/.test(list() + counts()), 'a read that failed behind the scenes changes nothing');
    // the first read is slow, a run ends meanwhile, and the read that replaced the first one fails: the page says so instead of "loading…"
    { fail = false; let free; wait = new Promise(r => { free = r; }); body.innerHTML = markup.replace('"lb-list">', '"lb-list">loading…'); lanes[0](body).wire(); await later(3); wait = null; fail = true; await end(); fail = false; free(); await later(6);
      A.ok(/Past runs could not be read\./.test(list()) && /Insights could not be read\./.test(counts()), 'a page that never had an answer does not stay on "loading…"');
      fail = true; $('#lb-list button').click(); await later(6); A.ok(/could not be read/.test(list()) && $('#lb-list button').textContent === 'TRY AGAIN', 'asked again and still no answer: it can be asked once more');
      fail = false; $('#lb-list button').click(); $('#lb-insights button').click(); await later(6); A.ok(/Fifth job/.test(list()) && /runs/.test(counts()) && !$('#lb-list .mc-unread'), 'TRY AGAIN reads both');
      await end(); A.ok(/Fifth job/.test(list()) && /runs/.test(counts()), 'and shows its runs with the next one'); }
    fail = false; let go; wait = new Promise(r => { go = r; }); runs = [job(7, 'Late job of NOVA'), ...runs]; U.bus.emit('agent.run.end', {}); await later(5); wait = null;
    body.innerHTML = markup; runs = [job(8, 'Job of ADA')]; lanes[0](body).wire(); await later(5); go(); await later(8);
    A.ok(/Job of ADA/.test(list()) && !/NOVA/.test(list()) && /1 run/.test(counts()), 'an answer for the agent left behind is not drawn on the next agent\'s page');
    A.eq(listeners(), 2, 'going from agent to agent leaves only the page on screen listening');
    owned['record-live'](); A.eq(listeners(), 0, 'a closed page stops listening');
  }
  Object.assign(global, { setTimeout: real.setTimeout, clearTimeout: real.clearTimeout }); Date.now = real.now;
  A.report('open-window-follows.test');
})();
