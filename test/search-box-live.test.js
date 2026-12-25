'use strict';
/* test/search-box-live.test.js — a word standing in the search box of a console window leaves the window alone (12-24).
   The review of the wider search found it live: any word in SETTINGS read the access of the crew six times a second and drew
   the crew list again each time, so a click into a field there lost its cursor; a memory vanished on Edit; EDIT on a found
   card threw the person to another page; a door opened an empty page; folds the search had opened stayed open, and a fold
   the person shut sprang open. mountConsole and the listeners run here as they are in stationui.js, with the real
   consolesearch.js and accessslider.js, on the small DOM of test/helpers/page-dom.js. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const A = require('./_assert.js');
const { page, event, MutationObserver } = require('./helpers/page-dom.js');
const { functionSourceIn } = require('./helpers/source.js');
const read = f => fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', f), 'utf8');
const ui = read('stationui.js');
const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));
const between = (from, to) => { const s = ui.indexOf(from), e = ui.indexOf(to, s + from.length); A.ok(s >= 0 && e > s, 'can isolate ' + from.trim().slice(0, 60)); return ui.slice(s, e); };

/* one window body and the real mountConsole on it */
function station(extra) {
  const { document } = page('<div class="term"><div class="term-body"></div></div>');
  const module = { exports: {} };
  const ctx = vm.createContext(Object.assign({ document, console, setTimeout, clearTimeout, MutationObserver, requestAnimationFrame: fn => setTimeout(fn, 0), Promise, Map, Set,
    Event: function (type, o) { return event(type, o); }, consoleSection: {}, SECTION_ALIAS: {}, esc: String, sfx() {}, saveWindowState() {}, topIn: () => 0,
    mkEl: (tag, cls, inner) => { const e = document.createElement(tag); if (cls) e.className = cls; if (inner != null) e.innerHTML = inner; return e; } }, extra));
  const load = (file, name) => { module.exports = {}; vm.runInContext('((module) => {' + read(file) + '\n})', ctx)(module); ctx[name] = module.exports; };
  load('consolesearch.js', 'ConsoleSearch'); load('accessslider.js', 'CrewAccess');
  const run = (src, out) => vm.runInContext('(() => {' + src + '\nreturn ' + out + ';})()', ctx);
  const mount = run(functionSourceIn(ui, 'mountConsole'), 'mountConsole'), body = document.querySelector('.term-body');
  const type = async (q, wait = 0) => { const i = body.querySelector('.con-search-in'); i.value = q; i.dispatchEvent(event('input')); await tick(wait); };
  return { document, ctx, run, mount, body, type, shown: () => body.querySelectorAll('.con-sec').filter(s => !s.classList.contains('con-sec-hidden') && !s.classList.contains('con-sec-nomatch')).map(s => s.dataset.section) };
}
const box = html => el => { el.innerHTML = html; };

(async () => {
  /* ---------- 1. nobody touches anything: nothing is asked and nothing is drawn ---------- */
  {
    let asked = 0, drawn = 0, passes = 0, left = 0;
    const S = station();
    const mark = S.ctx.ConsoleSearch.mark; S.ctx.ConsoleSearch.mark = function () { passes++; return mark.apply(this, arguments); };
    S.ctx.consoleSection.settings = 'providers';
    const host = S.mount(S.body, 'settings', [
      { id: 'providers', label: 'AI & MODELS', build: box('<div class="prov-card">OpenAI</div>') },
      { id: 'permissions', label: 'PERMISSIONS', build: box('<div class="set-row">Crew access</div><div id="crew"></div>') },
      { id: 'appearance', label: 'LOOK & SOUND', build: box('<div class="set-row">Volume</div><span class="lv">Lv 1</span>') }], { search: true });
    // a clock beside it writes the same words again and again
    const clock = setInterval(() => { host.querySelector('.lv').textContent = 'Lv 1'; }, 100);
    // the page as it is in the app: a check answers a moment later and draws the crew list again
    const draw = () => { drawn++; host.querySelector('#crew').innerHTML = '<details class="perm-crew-row"><summary>VESPER</summary><input class="field"></details>'; };
    const refresh = async () => { asked++; await tick(5); draw(); };
    S.ctx.CrewAccess.watchSettings(host.querySelector('[data-section="permissions"]'), refresh, () => { left++; });
    await refresh(); asked = drawn = 0;

    for (const word of ['volume', 'vesper', 'zzqx']) {
      await S.type(word, 400);
      asked = drawn = passes = 0;
      const field = host.querySelector('.field'); field.focus();
      await tick(1500);
      A.eq([asked, drawn, passes], [0, 0, 0], '"' + word + '" stands for a second and a half: no request, no redraw, no new search');
      A.ok(field.isConnected && S.document.activeElement === field, '…and the field keeps the cursor');
    }
    // what arrives late is still looked at, once
    await S.type('quill', 300); passes = 0;
    A.eq(S.shown(), [], 'a word nobody wrote finds nothing');
    const row = S.document.createElement('div'); row.className = 'set-row'; row.textContent = 'QUILL'; host.querySelector('[data-section="providers"] .con-sec-body').appendChild(row);
    await tick(300);
    A.eq(S.shown(), ['providers'], 'a row that arrives later is found');
    A.eq(passes, 3, 'with one look at the three pages');

    clearInterval(clock); passes = 0; host.querySelector('.lv').textContent = 'Lv 2 quill'; await tick(300);
    A.ok(passes === 3 && S.shown().join() === 'providers,appearance', 'words that changed are looked at');

    // access is read when PERMISSIONS comes into view, not at every change of a class
    await S.type('', 50); asked = left = 0;
    const pane = host.querySelector('.con-sec[data-section="permissions"]'), go = async id => { S.body.querySelector('.con-rail-item[data-section="' + id + '"]').click(); await tick(20); };
    await go('permissions'); A.eq([asked, left], [1, 0], 'opening PERMISSIONS reads it once');
    pane.classList.add('x'); await tick(5); pane.classList.remove('x'); await tick(20); A.eq(asked, 1, 'another class on the page reads nothing');
    await go('providers'); A.eq([asked, left], [1, 1], 'leaving it is told once');
    pane.classList.add('y'); await tick(20); A.eq(left, 1, 'and not again');
  }

  /* ---------- SETTINGS > REMOTE looks at the station every 5 s: it draws only what changed ---------- */
  {
    const { document } = page('<div id="pane"></div>'), el = document.querySelector('#pane');
    let poll = null, phones = [{ id: 'p1', name: 'Pixel', fingerprint: 'AB', lastSeenAt: 0 }], drawn = 0;
    const window = {}, ctx = vm.createContext({ window, document, console, Date, setInterval: fn => { poll = fn; return 1; }, clearInterval() {}, U: { esc: String },
      fetch: async () => ({ ok: true, json: async () => ({ ok: true, enabled: true, relay: { state: 'online', url: 'relay.test' }, connected: [], devices: phones }) }) });
    vm.runInContext(read('remote-devices.js'), ctx); window.RemoteDevices.mount(el); await tick(5);
    const key = () => el.querySelector('[data-remove]'), first = key();
    A.ok(first, 'the phone is listed');
    new MutationObserver(seen => { drawn += seen.filter(m => [...m.addedNodes].some(n => n.nodeType === 1)).length; }).observe(el, { childList: true, subtree: true });
    poll(); await tick(5); poll(); await tick(5);
    A.ok(drawn === 0 && key() === first, 'two looks that bring nothing new draw nothing, so REMOVE keeps the focus');
    phones = phones.concat({ id: 'p2', name: 'Tablet', fingerprint: 'CD', lastSeenAt: 0 }); poll(); await tick(5);
    A.ok(drawn === 1 && el.querySelectorAll('.rmt-dev').length === 2, 'a second phone is drawn');
  }

  /* ---------- 2. a row that is being edited stays ---------- */
  {
    const { document } = page('<section class="con-sec"><div class="con-sec-body"><div class="mc-rec" id="a"><div class="mc-body">Likes dark blue</div></div><div class="mc-rec" id="b">Lives in Oslo</div><div class="set-row" id="c"><textarea class="key-input">free words</textarea></div></div></section>');
    const CS = require('../frontend/app/consolesearch.js'), pane = document.querySelector('.con-sec'), $ = s => document.querySelector(s), out = el => el.classList.contains('con-miss');
    CS.mark(pane, 'dark blue', { label: 'MEMORY', trim: true });
    A.ok(!out($('#a')) && out($('#b')), 'the memory is found');
    $('.mc-body').replaceWith(Object.assign(document.createElement('textarea'), { className: 'cf-ta mc-edit', value: 'Likes dark blue' }));
    A.ok(CS.mark(pane, 'dark blue', { label: 'MEMORY', trim: true }) && !out($('#a')) && out($('#b')), 'Edit moves its words into a field: the card stays');
    A.ok(CS.mark(pane, 'zzqx', { label: 'MEMORY', trim: true }) && !out($('#a')), 'also when another word is typed meanwhile');
    A.ok(out($('#c')), 'a field that is always on the page is not an editor');
  }

  /* ---------- 3. a card used among the results: the page that is drawn next is its page ---------- */
  {
    const S = station(), cfOpen = new Map(); S.ctx.cfOpen = cfOpen;
    const group = '<details class="cf-group" id="g" data-cf-group="nova:g"><summary>PURPOSE</summary><div class="cf-group-body"><button data-edit="purpose">EDIT</button></div></details>';
    const build = () => S.mount(S.body, 'agents', [{ id: 'brief', label: 'BRIEF', build: box('<div class="ag-hero">NOVA</div>') }, { id: 'config', label: 'CONFIG', build: box(group) }], { search: true });
    S.ctx.consoleSection.agents = 'brief';
    let host = build(); S.ctx.body = host;
    S.run(between("    body.querySelectorAll('[data-cf-group]').forEach(group => {", "    body.querySelectorAll('[data-edit]')"), '1');
    await S.type('purpose', 20);
    A.ok(host.querySelector('#g').open && S.shown().includes('config'), 'the card is found on CONFIG');
    host.querySelector('[data-edit]').addEventListener('click', () => { build(); });
    host.querySelector('[data-edit]').click(); await tick(10);
    A.eq(S.shown(), ['config'], 'EDIT draws the window again: the person is on CONFIG, not on BRIEF');
    A.eq(cfOpen.get('nova:g'), true, 'with that card open');
    // looking only: Escape brings the person back to the page they came from
    S.ctx.consoleSection.agents = 'brief'; build(); await S.type('purpose', 20);
    S.body.querySelector('.cf-group-body').click(); await S.type('', 10);
    A.eq(S.shown(), ['brief'], 'the search emptied again: back on BRIEF');
  }

  /* ---------- 5. a door clears the search of the window it opens ---------- */
  {
    const S = station(), build = () => S.mount(S.body, 'settings', [{ id: 'appearance', label: 'LOOK', build: box('<div class="set-row">Volume</div>') }, { id: 'permissions', label: 'PERMISSIONS', build: box('<div class="set-row">Crew</div>') }], { search: true });
    build(); await S.type('volume', 20);
    A.ok(S.body.classList.contains('con-searching'), 'a word stands');
    S.ctx.consoleSection.settings = 'permissions'; build();
    A.ok(!S.body.classList.contains('con-searching') && S.shown().join() === 'permissions', 'the window drawn again is not searching any more');
    // half typed words elsewhere in the window are carried along by a door; the word of the search is not
    await S.type('volume', 20);
    const w = S.document.querySelector('.term'), how = []; w.classList.add('console');
    Object.assign(S.ctx, { TERM_ALIAS: {}, BUILDERS: { settings: ['', build] }, open: { settings: w }, suspended: {}, U: { zTop: () => 1 }, syncFamilyTabs() {}, revealInTerm() {},
      windowDirty: () => true, rerender: (k, swap) => how.push(swap, S.body.querySelector('.con-search-in').value) });
    S.run(functionSourceIn(ui, 'openTerm'), 'openTerm')('settings', 'permissions');
    A.eq([how, S.body.querySelector('.con-search-in').value, S.shown()], [[], '', ['permissions']], 'the fields are kept (nothing is drawn again), the search is empty, the page is the one asked for');
  }

  /* ---------- 6. and 8. folds: what the search opens is not the person's, what the person shuts stays shut ---------- */
  {
    const S = station(), rows = ['a', 'b', 'c'].map(id => '<details class="perm-crew-row set-row" data-profile-agent="' + id + '"' + (id === 'c' ? ' open' : '') + '><summary>VESPER ' + id + '</summary><div>Reach and access</div><details class="mc-adv pc-exact" data-exact-agent="' + id + '"><summary>More</summary><div>Remote host</div></details></details>').join('');
    const permCrewOpen = new Set(['c']), permExactOpen = new Set(), provFoldOpen = new Map();
    const host = S.mount(S.body, 'settings', [{ id: 'permissions', label: 'PERMISSIONS', build: box('<div id="crew">' + rows + '</div>') },
      { id: 'providers', label: 'AI & MODELS', build: box('<details class="prov-fold" data-group="g"><summary>API KEYS</summary><div class="prov-card">OpenAI remote host</div></details>') }], { search: true });
    Object.assign(S.ctx, { permCrewOpen, permExactOpen, provFoldOpen, permShut: new Map(), crewList: host.querySelector('#crew'), body: host });
    const wire = () => S.run(between('        // record the open/closed intent', '        // Per-agent presets use'), '1'); wire();
    S.run(/^.*querySelectorAll\('details\.prov-fold'\).*$/m.exec(ui)[0], '1');
    const open = () => host.querySelectorAll('details').filter(d => d.open).map(d => d.dataset.profileAgent || d.dataset.exactAgent + '+' || 'g');
    await S.type('remote host', 30);
    A.eq(host.querySelectorAll('details').filter(d => !d.open).length, 0, 'the search opens every fold that holds the word');
    A.eq([[...permCrewOpen], [...permExactOpen], [...provFoldOpen]], [['c'], [], []], 'and none of them is remembered as opened by the person');

    const [a, b] = host.querySelectorAll('.perm-crew-row'); a.open = false; await tick(10);
    host.querySelector('#crew').appendChild(S.document.createElement('span')); await tick(300);
    A.ok(!a.open && b.open, 'a fold shut by hand stays shut when the page changes a little');
    await S.type('remote', 30); A.ok(a.open, 'the next word opens it again');

    await S.type('', 30);
    A.eq(host.querySelectorAll('details').filter(d => d.open).map(d => d.dataset.profileAgent), ['c'], 'the search emptied: only what the person had open is open');
    A.eq([[...permCrewOpen], [...permExactOpen], [...provFoldOpen]], [['c'], [], []], 'and nothing was remembered as shut by the person either');
    a.open = true; await tick(10); a.open = false; await tick(10); b.open = true; await tick(10);
    A.eq([...permCrewOpen], ['c', 'b'], 'the person\'s own folds are remembered as before');

    // a key pressed in one row draws the whole list again: the row that was shut stays shut, the one that was used is the person's
    permCrewOpen.clear(); const crew = host.querySelector('#crew'), draw = () => { crew.innerHTML = rows.replace(' open>', '>'); crew.querySelectorAll('.perm-crew-row').forEach(r => { r.open = permCrewOpen.has(r.dataset.profileAgent); }); wire(); };
    const row = id => crew.querySelector('[data-profile-agent="' + id + '"]');
    draw(); await tick(10); await S.type('remote', 30);
    A.ok(row('a').open && row('b').open, 'the word opens both rows');
    row('a').open = false; await tick(10); row('b').querySelector('div').click(); draw(); await tick(300);
    A.eq(['a', 'b'].map(id => row(id).open), [false, true], 'drawn again: the row shut by hand is still shut');
    await S.type('', 30); A.eq(['a', 'b', 'c'].map(id => row(id).open), [false, true, false], 'the search emptied: the row that was used stays open');
    await S.type('remote', 30); A.ok(row('a').open, 'the same word typed anew opens it again');
    row('a').open = false; await tick(10); row('a').open = true; await tick(10); await S.type('', 30);
    A.ok(row('a').open, 'shut and opened by hand: the person\'s');
  }
  /* ---------- the arrow keys go on from the lit page, also when a search lit it ---------- */
  {
    const S = station(), tab = id => S.body.querySelector('.con-rail-item[data-section="' + id + '"]'), lit = () => S.body.querySelectorAll('.con-rail-item').filter(t => t.getAttribute('aria-selected') === 'true').map(t => t.dataset.section).join();
    const press = async (id, key) => { tab(id).focus(); tab(id).dispatchEvent(event('keydown', { key })); await tick(10); };
    S.ctx.consoleSection.settings = 'providers';
    S.mount(S.body, 'settings', [['providers', 'OpenAI'], ['autonomy', 'Night'], ['appearance', 'Volume'], ['remote', 'Phone']].map(([id, words]) => ({ id, label: id, build: box('<div class="set-row">' + words + '</div>') })), { search: true });
    await S.type('volume', 30); A.eq(lit(), 'appearance', 'the search lights the page it found');
    await press('appearance', 'ArrowDown'); A.eq(lit(), 'remote', 'down goes to the page under it');
    await S.type('volume', 30); await press('appearance', 'ArrowUp'); A.eq(lit(), 'autonomy', 'up to the page above it');
    await press('autonomy', 'ArrowDown'); A.eq(lit(), 'appearance', 'and without a search as before');
  }
  A.report('search-box-live.test');
})().catch(e => { console.error(e); process.exit(1); });
