/* crew-wide.test.js — the crew panel that says more as it is dragged wider (Andrew 2026-12-23: "extended the ability to drag
   the crew panel, in which if its dragged far the user can see more details of the sessions of each agent", and of the mock:
   "We need to do it exactly like this").

   1. the edge (leftrail.js): free up to 430 px, then it lands on a stop; the last free width is never lost; a smaller window
      folds the cards instead of hiding the station
   2. COMMS (chatresize.js): what the panel took comes back as the panel narrows
   3. the cards (crewrail.js): which chats stand where, and which of them fold away
   The real scripts run here. Pixels are checked live. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { functionSourceIn, readFrontendFile } = require('./helpers/frontend-source');
const read = f => fs.readFileSync(path.join(__dirname, '../frontend', f), 'utf8');

/* ---- 1. the edge ---- */
const LEFT = read('app/leftrail.js');
const from = LEFT.indexOf("const WKEY = 'starnet.crewrail.w'"), to = LEFT.indexOf("// SESSIONS / PROJECTS that don't fit");
A.ok(from > 0 && to > from, 'the seam stands in one block of leftrail.js');
const SEAM = LEFT.slice(from, to);
const PAD = 11, GAP = 9, FRAME = 2 * PAD + 2 * GAP;

function desk({ win = 1920, chat = 665, crew = 232, saved = {} } = {}) {
  const env = { win, chat }, store = new Map(Object.entries(saved)), on = {}, winOn = {};
  const node = () => {
    const style = new Map(), classes = new Set(), attrs = {};
    return { attrs, hidden: false, textContent: '', kids: [],
      style: { setProperty: (k, v) => style.set(k, String(v)), removeProperty: k => style.delete(k), getPropertyValue: k => style.get(k) || '' },
      classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c), toggle: (c, f) => (f ? classes.add(c) : classes.delete(c)) },
      setAttribute: (k, v) => { attrs[k] = v; }, getAttribute: k => attrs[k], append(...n) { this.kids.push(...n); }, focus() {}, setPointerCapture() {}, releasePointerCapture() {} };
  };
  const game = node(), seam = node(), body = node();
  seam.addEventListener = (t, fn) => { on[t] = fn; };
  const width = () => parseInt(game.style.getPropertyValue('--crew-w'), 10) || crew;
  const els = { 'crew-resizer': seam, 'screen-game': game,
    left: { getBoundingClientRect: () => ({ width: width() }), getClientRects: () => [{}] }, 'chat-panel': { getBoundingClientRect: () => ({ width: env.chat }) } };
  const window = { get innerWidth() { return env.win; }, addEventListener: (t, fn, capture) => { winOn[t] = { fn, capture }; },
    matchMedia: q => ({ matches: /min-width: 1001px/.test(q) && env.win >= 1001 }) };
  vm.runInNewContext('(() => {' + SEAM + '})()', { window, document: { hidden: true, body, getElementById: id => els[id], createElement: node },
    getComputedStyle: () => ({ paddingLeft: PAD + 'px', paddingRight: PAD + 'px', columnGap: GAP + 'px', getPropertyValue: k => game.style.getPropertyValue(k) }),
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    requestAnimationFrame: () => 1, cancelAnimationFrame() {}, performance: { now: () => 0 } });
  const p = x => ({ button: 0, clientX: x, pointerId: 1, preventDefault() {} });
  return { width, seam, api: window.CrewWidth, saved: () => Object.fromEntries(store),
    unset: () => !game.style.getPropertyValue('--crew-w'),
    drag(w) { const x = width() + 15; on.pointerdown(p(x)); on.pointermove(p(x + w - width())); on.pointerup(p(x + w - width())); return width(); },
    press() { const x = width() + 15; on.pointerdown(p(x)); on.pointermove(p(x + 2)); on.pointerup(p(x + 2)); return width(); },
    key(k) { on.keydown({ key: k, preventDefault() {} }); return width(); },
    dbl() { on.dblclick({}); return width(); },
    resize(w) { env.win = w; A.ok(winOn.resize.capture === true, 'the panel hears a resize before COMMS does'); winOn.resize.fn(); return width(); } };
}
{
  const d = desk(), full = 1920 - FRAME - 665;
  A.eq([232, 300, 415, 430].map(w => d.drag(w)), [232, 300, 415, 430], 'up to 430 the panel stays where it is let go');
  A.eq(d.saved()['starnet.crewrail.w'], '430', 'and that width is kept');
  A.eq([480, 600, 720, 1000, 1150, 3000].map(w => d.drag(w)), [400, 560, 840, 840, full, full], 'past that it lands on the nearest stop');
  A.eq(['starnet.crewrail.w', 'starnet.crewrail.stop'].map(k => d.saved()[k]), ['400', 'full'], 'the stop is kept beside the last free width, never in its place');
  A.eq(d.dbl(), 400, 'a double click comes back to the names');
  A.ok(!d.saved()['starnet.crewrail.stop'], 'and forgets the stop');
  A.eq(d.dbl(), 232, 'a second one goes back to the designed width');
  A.ok(d.unset() && !d.saved()['starnet.crewrail.w'], 'with nothing left set');
}
{
  const d = desk({ saved: { 'starnet.crewrail.w': '307' } });
  A.eq(d.width(), 307, 'a width saved by an older version is restored as it was');
  A.eq(d.press(), 307, 'a press on the edge that never moved changes nothing');
  let shown = 0; d.api.open(() => shown++);
  A.eq([d.width(), shown], [840, 1], 'the overview key lands on the cards with the station still in view, then shows its agent');
  A.eq(d.api.layout(d.width()), 'wide', 'which is the card layout');
  d.api.back();
  A.eq([d.width(), d.saved()['starnet.crewrail.w']], [307, '307'], 'the back key returns to the very width it came from');
  A.eq(['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight'].map(k => d.key(k)), [400, 560, 840, 1215, 1215], 'the arrow keys walk the stops');
  A.eq(['ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft'].map(k => d.key(k)), [840, 560, 400, 232, 232], 'and walk back');
}
{
  const d = desk({ saved: { 'starnet.crewrail.w': '307', 'starnet.crewrail.stop': 'wide', 'starnet.chatw': '665' } });
  A.eq(d.width(), 840, 'the cards are there again after a restart');
  A.eq([1366, 400, 1920].map(w => d.resize(w)), [307, 232, 840], 'a window too small for them shows the names, and the cards come back with the window');
  A.eq(d.saved()['starnet.crewrail.stop'], 'wide', 'a window never rewrites the choice');
  const names = desk({ saved: { 'starnet.crewrail.w': '307' } });
  A.eq([400, 1920].map(w => names.resize(w)), [232, 307], 'a round trip through HUD MODE brings the names back at the width the Commander chose (11-28: 307 came back at 232)');
  const nobody = desk(); nobody.resize(1920);
  A.ok(nobody.unset(), 'a panel nobody sized is left to the grid');
}
for (const [win, chat] of [[1920, 360], [1920, 767], [1920, 1166], [2560, 767], [1536, 522], [1440, 520], [1366, 519], [1280, 486], [1280, 977], [1100, 420]]) {
  const d = desk({ win, chat, saved: { 'starnet.chatw': String(chat) } }), all = win - FRAME;
  const seen = [d.drag(232)];
  for (let i = 0; i < 6; i++) { const w = d.key('ArrowRight'); if (w !== seen[seen.length - 1]) seen.push(w); }
  A.ok(seen.every((w, i) => !i || w - seen[i - 1] > 50) && d.api.layout(seen[seen.length - 1]) === 'wide' && seen[seen.length - 1] <= all - 300,
    win + ' wide with COMMS ' + chat + ': every window reaches the cards and COMMS keeps its 300 (' + seen.join(', ') + ')');
}
{
  const d = desk({ win: 1000, chat: 380, saved: { 'starnet.crewrail.stop': 'full' } });
  A.eq([232, 480, 900].map(w => d.api.layout(w)), ['', '', ''], 'at 1000 px and under there are no columns to widen: the list stays the list');
}
A.eq([399, 469, 470, 679, 680, 1500].map(desk().api.layout), ['', '', 'mid', 'mid', 'wide', 'wide'], 'the width alone picks the layout');

/* ---- 2. COMMS gives way, and takes its own width back ---- */
{
  const CHAT = read('app/chatresize.js');
  const comms = ({ win = 1280, chat = null, dflt = 486 }) => {
    const style = new Map(), observers = [], on = {}; let crew = 232;
    if (chat) style.set('--chat-w', chat + 'px');
    const env = { win };
    const own = () => parseInt(style.get('--chat-w'), 10) || dflt;
    const game = { classList: { contains: () => false, toggle() {} }, style: { setProperty: (k, v) => style.set(k, String(v)), removeProperty: k => style.delete(k) } };
    const left = () => PAD + crew + GAP, stage = () => Math.max(0, env.win - left() - GAP - own() - PAD);
    const els = { 'screen-game': game, left: { getBoundingClientRect: () => ({ width: crew }) }, 'comms-resizer': { addEventListener: (t, fn) => { on[t] = fn; }, setPointerCapture() {}, releasePointerCapture() {} },
      'chat-panel': { getBoundingClientRect: () => ({ width: own() }) },
      'stage-wrap': { getClientRects: () => [{}], getBoundingClientRect: () => ({ left: left(), width: stage() }), get clientWidth() { return stage(); } } };
    const window = { get innerWidth() { return env.win; }, addEventListener: (t, fn) => { (on['w:' + t] = on['w:' + t] || []).push(fn); }, dispatchEvent() {} };
    vm.runInNewContext(CHAT, { window, document: { getElementById: id => els[id] || null, body: { classList: { add() {}, remove() {} } } },
      localStorage: { getItem: () => (chat ? String(chat) : null), setItem() {}, removeItem() {} }, getComputedStyle: el => ({ getPropertyValue: k => (el === game ? style.get(k) || '' : '') }),
      ResizeObserver: class { constructor(cb) { this.cb = cb; } observe() { observers.push(this.cb); } }, requestAnimationFrame: () => 1, cancelAnimationFrame() {} });
    const settle = () => { for (let i = 0; i < 3; i++) observers.forEach(cb => cb([])); };
    settle();
    return { width: own, set: () => style.has('--chat-w'), panel(w) { crew = w; settle(); return own(); }, window(w) { env.win = w; (on['w:resize'] || []).forEach(fn => fn({ type: 'resize' })); settle(); return own(); } };
  };
  const c = comms({ chat: 977 });
  A.eq([690, 560, 232].map(w => c.panel(w)), [1280 - FRAME - 690, 1280 - FRAME - 560, 977], 'a wide COMMS gives the cards their room and has its own width back at the end');
  const plain = comms({});
  A.eq([plain.panel(900), plain.set()], [1280 - FRAME - 900, true], 'a COMMS nobody sized gives way too');
  A.eq([plain.panel(400), plain.set()], [486, false], 'and is left unsized again');
}

/* ---- 3. the cards ---- */
const RAIL = readFrontendFile('app/crewrail.js');
{
  const split = vm.runInNewContext(functionSourceIn(RAIL, 'split') + '\nsplit', { App: { railRowState: w => ({ busy: !!w.busy }), railPendingIds: () => new Set(['g']) } });
  const pool = split([{ id: 'a', lane: 'shipped' }, { id: 'b', archived: true }, { id: 'c', lane: 'shipped', busy: true }, { id: 'd', lane: 'shipped' }, { id: 'e' }, { id: 'f', archived: true }, { id: 'g', archived: true }], [{ wsId: 'd' }, { wsId: 'f' }, { wsId: 'g' }]);
  A.eq(pool.stored.map(w => w.id), ['a', 'b', 'f'], 'the shelf holds what is shipped or archived');
  A.eq(pool.active.map(w => w.id), ['c', 'd', 'e', 'g'], 'a shipped chat that works or waits stays with the live ones, and so does an archived one that asks something');
}
{
  // fold() on a stand-in list: which rows it hides, what the disclosure says, when the free slot shows.
  const row = (id, special) => { const cls = new Set(); return { id, dataset: { id }, cls, classList: { toggle: (c, f) => (f ? cls.add(c) : cls.delete(c)), contains: c => cls.has(c) }, matches: () => !!special, querySelector: () => null }; };
  const run = ({ size, cols = 3, shelf = false, query = '', ids, feed = 0, away = [], tags = [], full = false, open = [] }) => {
    const list = ids.split('').map(id => row(id, open.includes(id))), attrs = {};
    const d = { page: { querySelectorAll: () => list }, feed: { childElementCount: feed }, more: { setAttribute: (k, v) => { attrs[k] = v; } }, plus: {}, away: new Set(away), tags: new Map(tags.map(t => [t, 'Question'])), full };
    const dressed = [];
    vm.runInNewContext(functionSourceIn(RAIL, 'fold') + '\nfold', { size, cols, shelf, query, flat: () => size === 'wide' && (shelf || !!query), setText: (n, v) => { n.text = v; }, dress: (_, rows) => dressed.push(...rows) })(d);
    return { seen: list.filter(r => !r.cls.has('cf-older') && !r.cls.has('cf-away')).map(r => r.id).join(''), more: d.more.hidden ? '' : d.more.text, plus: !d.plus.hidden, dressed: dressed.map(r => r.id).join('') };
  };
  A.eq(run({ size: '', ids: 'abcde' }), { seen: 'abc', more: 'Show 2 more', plus: false, dressed: 'abc' }, 'the names fold after three, as ever');
  A.eq(run({ size: 'wide', cols: 4, ids: 'abcdef' }), { seen: 'abcd', more: 'Show 2 more', plus: false, dressed: 'abcd' }, 'the cards fold after one row of them');
  A.eq(run({ size: 'wide', cols: 4, ids: 'ab' }), { seen: 'ab', more: '', plus: true, dressed: 'ab' }, 'a row with room left offers a new chat');
  A.eq(run({ size: 'wide', cols: 3, ids: 'abcd', feed: 2 }).seen, 'a', 'jobs and decisions take their places in that row first');
  A.eq(run({ size: 'wide', cols: 2, ids: 'abcd', tags: ['d'], open: ['c'] }).seen, 'abcd', 'the open chat and one that waits are never folded away');
  A.eq(run({ size: 'wide', cols: 3, ids: 'abcd', away: ['b'] }), { seen: 'acd', more: '', plus: false, dressed: 'acd' }, 'a shipped chat stands on the shelf, not among the live cards');
  A.eq(run({ size: '', ids: 'abc', away: ['b'] }).seen, 'abc', 'the names list keeps it, as ever');
  A.eq(run({ size: 'wide', cols: 2, query: 'x', ids: 'abcd' }), { seen: 'abcd', more: '', plus: false, dressed: 'abcd' }, 'a search folds nothing away');
  A.eq(run({ size: 'wide', cols: 2, query: 'x', ids: '' }).plus, true, 'an agent found by name, with no chat yet, still offers one');
  A.eq(run({ size: 'wide', cols: 2, shelf: true, ids: 'a' }).plus, false, 'nothing new starts on the shelf');
  // Tab enters the list at one chat you can see, and the arrows and the one-second beat of app.js know the wide panel's rows
  const rows = ['a', 'b', 'c'].map((id, i) => Object.assign(row(id), { tabIndex: i ? -1 : 0 }));
  vm.runInNewContext(functionSourceIn(RAIL, 'fold') + '\nfold', { size: 'wide', cols: 3, shelf: false, flat: () => false, setText() {}, dress() {} })({ page: { querySelectorAll: () => rows }, feed: { childElementCount: 0 }, more: { setAttribute() {} }, plus: {}, away: new Set(['a']) });
  A.eq(rows.map(r => r.tabIndex), [-1, 0, -1], 'Tab never lands on a chat that stands on the shelf');
  const APP = readFrontendFile('app/app.js');
  A.ok(APP.includes("ul.querySelectorAll('.ws-row[data-id]:not(.cf-away)')") && /\['cf-away', 'cf-has', 'cf-asks'\]\.filter\(c => li\.classList\.contains\(c\)\)/.test(APP), 'nor do the arrows, and the beat never undoes the shape of a card');
}
{
  // A group chat stands under each of its members with its picture on every card, and a list drawn again keeps the same picture.
  const made = [], loads = [];
  const card = () => ({ kids: [], cls: new Set(), append(n) { if (n.parentNode) n.parentNode.kids = n.parentNode.kids.filter(x => x !== n); n.parentNode = this; this.kids.push(n); }, classList: { add() {}, remove(c) { this.own.delete(c); }, toggle(c, f) { f ? this.own.add(c) : this.own.delete(c); }, own: new Set() } });
  const env = { pics: new Map(), sync() {}, ContextStrip: { image: f => ({ then(go) { loads.push(f.path); go('blob:' + f.path); return { catch() {} }; } }) },
    document: { createElement: () => { const n = { remove() { if (this.parentNode) this.parentNode.kids = this.parentNode.kids.filter(x => x !== this); this.parentNode = null; }, get isConnected() { return !!this.parentNode; } }; made.push(n); return n; } } };
  const picture = vm.runInNewContext(functionSourceIn(RAIL, 'picture') + '\npicture', env);
  const file = { aid: 'nova', rid: 'r1', path: 'poster.png' }, nova = card(), kai = card();
  const draw = () => { picture(nova, 'nova/g1', file); picture(kai, 'kai/g1', file); };
  draw(); made.forEach(n => n.onload()); draw();
  A.eq([nova.kids.length, kai.kids.length, made.length], [1, 1, 2], 'both members of a group show the picture their chat made');
  const again = card(); picture(again, 'nova/g1', file);
  A.ok(again.kids[0] === made[0] && loads.length === 2, 'and a card that is drawn again takes the same picture along, not a second load');
  picture(again, 'nova/g1', null);
  A.ok(!again.classList.own.has('cf-has'), 'a chat without a picture leaves no empty frame');
  A.ok(/picture\(row,d\.id\+'\/'\+id,m\.file\);/.test(functionSourceIn(RAIL, 'dress')) && /const entry=\{id,root,/.test(functionSourceIn(RAIL, 'drawer')), 'the list asks for it per agent and chat');
}
{
  // A search among the cards finds what the names find, says what the names say and opens what the names open.
  const opened = [], said = {}, worker = { id: 'k1', agentId: 'kai' }, chats = { a: { id: 'a' }, b: { id: 'b' }, k1: worker };
  let packed = false, asked = 0;
  const env = { size: 'wide', shelf: false, setText: (n, v) => { n.text = v; }, name: id => id.toUpperCase(), rows: () => [], choose() {}, said, none: said, seg: {}, flat: () => true,
    RoomScope: { belongsToRoom: () => true, noMatch: () => 'No agents or chats found in LAB.' }, App: { openWorkstream: id => opened.push(id), railHasAgent: () => false },
    Workstreams: { all: () => [{ ...chats.a, historyRef: packed }], get: id => chats[id], searchIncomplete: () => packed,
      search: () => { asked++; return [{ id: 'a', match: 'delegated', workerId: 'k1', snippet: 'the harbor times' }, { id: 'b', match: 'title', snippet: 'title match' }]; } } };
  const at = vm.runInNewContext('let query = "harbor", foundKey = "", found_;' + ['matches', 'activatePreview', 'paintShelf'].map(n => functionSourceIn(RAIL, n)).join('\n') + '\n({ matches, activatePreview, paintShelf })', env);
  const hits = at.matches(); at.matches();
  A.eq([hits.get('a').said, hits.get('b').said, asked], ["KAI's work: the harbor times", '', 1], 'a helper\'s work finds its chat and says whose it was, and the same words are looked up once');
  for (const id of ['a', 'b']) at.activatePreview({ dataset: { session: id }, closest: () => ({ dataset: { owner: 'nova' } }) });
  A.eq(opened, ['k1', 'b'], 'pressed, that card opens on the helper\'s work');
  const line = shown => { at.paintShelf(true, { stored: [], active: [] }, shown, hits); return said.hidden ? '' : said.text; };
  A.eq([line([1]), line([])], ['', 'No agents or chats found in LAB.'], 'an empty search names the room it looked in');
  packed = true;
  A.eq([line([1]), line([])], ['Some chat history hasn’t loaded yet.', 'Some chat history hasn’t loaded yet.'], 'history that is not read yet is said beside results too');
  at.matches(); A.ok(asked === 2, 'and it is searched again once it is');
}
{
  // The head of a row puts that agent's latest chat on screen, or the question it waits with. It never makes one.
  const go = (on, list, asks) => {
    const did = [];
    vm.runInNewContext(functionSourceIn(RAIL, 'latest') + '\nlatest', { Workstreams: { list: () => list, active: () => on }, RoomScope: { belongsToRoom: () => true },
      choose: id => did.push('choose ' + id), sync() {}, rowFor: () => ({ classList: { contains: c => c === 'asking' && !!asks } }), App: { waitingSessionOf: () => asks, railHasAgent: (w, id) => w.agentId === id, openWorkstream: id => did.push('open ' + id) } })('nova');
    return did;
  };
  const list = [{ id: 'old', agentId: 'nova', lastActiveAt: 1 }, { id: 'new', agentId: 'nova', lastActiveAt: 9 }, { id: 'group', agentId: 'nova', lastActiveAt: 12, conversationMode: 'group' }, { id: 'x', agentId: 'kai', lastActiveAt: 20 }];
  A.eq(go(list[3], list), ['choose nova', 'open new'], 'another agent\'s chat gives way to the latest of this one');
  A.eq(go(list[0], list), ['choose nova'], 'a chat of this agent already on screen stays');
  A.eq(go(list[3], [list[3]]), ['choose nova'], 'an agent with no chat gets none made');
  A.eq([go(list[1], list, 'old'), go(list[0], list, 'old')], [['choose nova', 'open old'], ['choose nova']], 'an agent that waits for you opens on its question, as in the names');
}

{
  // An agent the Commander closed is still closed when the panel comes back from the cards.
  const fn = functionSourceIn(RAIL, 'measure');
  A.ok(/if\(current\(\) && !shut\.has\(current\(\)\)\) expanded\.add\(current\(\)\);/.test(fn), 'a closed agent stays closed through a trip to the cards');
  A.ok(!/shut\.(?:delete|clear)|openCard/.test(fn) && !/openCard/.test(functionSourceIn(RAIL, 'latest')), 'and looking at the cards never opens it');
}

{
  // A new chat, a new agent or a chat asked for elsewhere is never left behind a search or on the other side of the shelf.
  const go = (size, call) => {
    const did = [], search = { value: 'menu', dispatchEvent: e => did.push(e.type + ':' + search.value) };
    const at = vm.runInNewContext('let shelf = true, mode = "";' + ['uncover', 'reveal', 'start'].map(n => functionSourceIn(RAIL, n)).join('\n') + '\n' + call + ';shelf', { size, Event: class { constructor(t) { this.type = t; } },
      $: id => (id === 'ws-search' ? search : { click: () => did.push('new'), focus() {} }), RoomScope: { showsAgent: () => true, belongsToRoom: () => true }, openCard: id => did.push('card ' + id), choose() {}, back() {}, rescope() {} });
    return [at, did];
  };
  A.eq([go('wide', 'reveal({ id: "w", agentId: "zed" })'), go('wide', 'start("zed")')], [[false, ['input:', 'card zed']], [false, ['input:', 'card zed', 'new']]], 'among the cards it comes out from behind the search and the shelf');
  A.eq(go('mid', 'start("zed")')[1], ['card zed', 'new'], 'the narrower lists keep their own way of leaving a search');
}

/* ---- the window it replaced is gone, and the page wires the new sheet ---- */
const HTML = read('index.html');
A.ok(!fs.existsSync(path.join(__dirname, '../frontend/app/crewbench.js')) && !/crewbench/.test(HTML), 'the Session Overview window is gone');
A.ok(HTML.indexOf('css/crew-metal.css') > 0 && HTML.indexOf('css/crew-wide.css') > HTML.indexOf('css/crew-metal.css'), 'the wide layout is styled after the panel\'s own look');
const CSS = read('css/crew-wide.css').replace(/\/\*[\s\S]*?\*\//g, '');
A.ok(![...CSS.matchAll(/font(?:-size)?:\s*(\d+(?:\.\d+)?)px/g)].some(m => Number(m[1]) < 16), 'nothing on a card reads under 16 px');
A.ok(!/dashed|dotted|animation/.test(CSS), 'no dashed edge and nothing that moves by itself');
A.report('crew-wide');
