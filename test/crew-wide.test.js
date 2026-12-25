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
  vm.runInNewContext('(() => {' + SEAM + '})()', { window, CommsWidth: () => env.chat, document: { hidden: true, body, getElementById: id => els[id], createElement: node },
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

/* ---- 2b. both edges in one window, each with its real script: what one gives the other takes, to the pixel ---- */
{
  const CHAT = read('app/chatresize.js');
  const cab = ({ win = 1280, high = 832, saved = {} } = {}) => {
    const env = { win, high, away: false }, store = new Map(Object.entries(saved)), vars = new Map(), on = { crew: {}, comms: {} }, heard = [], observers = [], classes = new Set();
    // the frame, the crew list and COMMS as app.css and comms-layout.css size them
    const lap = () => env.win <= 1440 || env.high <= 880, pad = () => (lap() ? 6 : 11), gap = () => (lap() ? 5 : 9);
    const slim = () => env.win <= 1440 || env.high <= 740;
    const crew = () => parseInt(vars.get('--crew-w'), 10) || Math.round(slim() ? Math.max(200, Math.min(232, env.win * .176)) : 232);
    const chat = () => parseInt(vars.get('--chat-w'), 10) || Math.round(slim() ? Math.max(360, Math.min(520, env.win * .38)) : 360);
    const gone = () => env.away || classes.has('comms-expanded');
    const stageLeft = () => pad() + (env.away ? 0 : crew() + gap()), stage = () => env.win - stageLeft() - gap() - chat() - pad();
    const body = new Set();
    const node = extra => Object.assign({ hidden: false, textContent: '', style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, setAttribute() {}, getAttribute() {}, append() {}, focus() {}, setPointerCapture() {}, releasePointerCapture() {}, addEventListener() {} }, extra);
    const game = node({ style: { setProperty: (k, v) => vars.set(k, String(v)), removeProperty: k => vars.delete(k) }, classList: { contains: c => classes.has(c), toggle: (c, f) => (f ? classes.add(c) : classes.delete(c)) } });
    const els = { 'screen-game': game, left: node({ getBoundingClientRect: () => ({ width: gone() ? 0 : crew() }), getClientRects: () => (gone() ? [] : [{}]) }), 'chat-panel': node({ getBoundingClientRect: () => ({ width: classes.has('comms-expanded') ? env.win - 2 * pad() : chat() }) }),
      'comms-expand': node({ addEventListener: (t, fn) => { on.expand = fn; } }),
      'stage-wrap': node({ getClientRects: () => (classes.has('comms-expanded') ? [] : [{}]), getBoundingClientRect: () => ({ left: stageLeft(), width: Math.max(0, stage()) }), get clientWidth() { return Math.max(0, stage()); } }),
      'crew-resizer': node({ addEventListener: (t, fn) => { on.crew[t] = fn; } }), 'comms-resizer': node({ addEventListener: (t, fn) => { on.comms[t] = fn; } }) };
    const box = { document: { hidden: true, body: node({ classList: { add: c => body.add(c), remove: c => body.delete(c), contains: c => body.has(c) } }), getElementById: id => els[id] || null, createElement: () => node({ style: {} }) },
      getComputedStyle: el => (el === game ? { paddingLeft: pad() + 'px', paddingRight: pad() + 'px', columnGap: gap() + 'px', getPropertyValue: k => vars.get(k) || '' } : { getPropertyValue: () => '' }),
      localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
      ResizeObserver: class { constructor(cb) { this.cb = cb; } observe(el) { observers.push({ cb: this.cb, el, seen: null }); } },
      requestAnimationFrame: fn => { fn(0); return 0; }, cancelAnimationFrame() {}, performance: { now: () => 0 }, addEventListener: (t, fn, capture) => heard.push({ t, fn, capture: !!capture }), Event: class { constructor(t) { this.type = t; } }, dispatchEvent: () => said(),
      matchMedia: q => ({ matches: /min-width: 1001px/.test(q) ? env.win >= 1001 : /reduced/.test(q) ? true : slim() }) };
    Object.defineProperty(box, 'innerWidth', { get: () => env.win }); Object.defineProperty(box, 'innerHeight', { get: () => env.high });
    box.window = box;
    vm.createContext(box);
    const boxes = () => { for (let i = 0; i < 6; i++) for (const o of observers) { const now = o.el.getBoundingClientRect().width + ''; if (now !== o.seen) { o.seen = now; o.cb([]); } } };
    const said = () => { for (const c of [true, false]) heard.filter(h => h.t === 'resize' && h.capture === c).forEach(h => h.fn({ type: 'resize' })); boxes(); };
    vm.runInContext(CHAT, box); vm.runInContext('(() => {' + SEAM + '})()', box); boxes();
    const p = x => ({ button: 0, clientX: x, pointerId: 1, preventDefault() {} });
    const all = () => env.win - 2 * pad() - 2 * gap();
    return { env, now: () => [crew(), stage(), chat()], fits: () => stage() >= 0 && crew() + stage() + chat() === all(), all,
      open() { box.CrewWidth.open(); boxes(); return this.now(); }, back() { box.CrewWidth.back(); boxes(); return this.now(); },
      key(k) { on.crew.keydown({ key: k, preventDefault() {} }); boxes(); return this.now(); },
      comms(w) { const x = env.win - pad() - chat(); on.comms.pointerdown(p(x)); on.comms.pointermove(p(env.win - pad() - w)); boxes(); on.comms.pointerup(p(env.win - pad() - w)); boxes(); return this.now(); },
      tap() { const x = env.win - pad() - chat(); on.comms.pointerdown(p(x)); on.comms.pointerup(p(x)); boxes(); return this.now(); },
      reset() { this.tap(); this.tap(); on.comms.dblclick({}); boxes(); return this.now(); },
      pull(...at) { const x = pad() + crew() + 4, from = crew(); on.crew.pointerdown(p(x)); for (const w of at) { on.crew.pointermove(p(x + w - from)); boxes(); } on.crew.pointerup(p(x + at[at.length - 1] - from)); boxes(); return this.now(); },
      fold(away) { env.away = away; boxes(); return this.now(); }, expand() { on.expand(); boxes(); on.expand(); boxes(); return this.now(); },
      again() { return cab({ win: env.win, high: env.high, saved: Object.fromEntries(store) }).now(); },
      holds(el, taken) { box.document.activeElement = el; els['crew-resizer'].focus = taken; },
      room() { said(); return this.now(); }, window(w, h = env.high) { env.win = w; env.high = h; said(); return this.now(); }, saved: () => Object.fromEntries(store) };
  };
  { // Whoever is typing goes on typing while the edge is moved. (The words after it went nowhere.)
    const at = { typing: {} }, k = cab(), kept = []; k.holds(at.typing, () => kept.push('taken')); k.pull(330); k.holds(null, () => kept.push('free')); k.pull(300);
    A.eq(kept, ['free'], 'the edge takes the keyboard only when nobody has it');
  }
  const c = cab();
  A.eq(c.now(), [225, 547, 486], 'the app opens 1280 wide: the laptop frame, and nothing sized by anyone');
  A.eq(c.open(), [772, 0, 486], 'Session Overview there covers the station and leaves COMMS its own width (it lost 9 px)');
  A.eq([1, 2, 3].map(() => c.room()), [[772, 0, 486], [772, 0, 486], [772, 0, 486]], 'and choosing rooms never moves either edge (COMMS lost 9 more each time)');
  A.eq(c.back(), [225, 547, 486], 'back is back');
  const hand = cab({ win: 390, high: 844, saved: { 'starnet.crewrail.w': '400', 'starnet.crewrail.stop': 'wide' } });
  hand.open(); A.eq(hand.saved(), { 'starnet.crewrail.w': '400', 'starnet.crewrail.stop': 'wide' }, 'in a window the size of a phone nothing opens wide, and the width of the desk is not touched');
  c.open();
  A.eq([c.window(1300), c.again()].map(v => v[1]), [0, 0], 'it still covers the station in a window that is only a little larger, and after a restart');
  A.eq([c.window(1920, 1032), c.again(), c.window(1280, 832)], [[840, 680, 360], [840, 680, 360], [772, 0, 486]], 'a window with room for both shows the station again, and a small one covers it again');
  const mine = cab(); for (let i = 0; i < 4; i++) mine.key('ArrowRight');
  A.eq([mine.now(), mine.window(1920, 1032)], [[772, 0, 486], [1520, 0, 360]], 'pulled over the station by hand, it covers it in every window');
  A.eq([c.window(1920, 1032), c.back()], [[840, 680, 360], [232, 1288, 360]], 'a larger window gives both edges the widths they have there');
  A.eq([c.window(1280, 832), c.now()].map(v => v[2]), [486, 486], 'and a smaller one again');
  for (const [win, high] of [[1280, 832], [1366, 720], [1440, 860], [1536, 816], [1920, 860], [1920, 1032], [2560, 1400]]) for (const chat of [0, 420, 665, 977]) {
    const d = cab({ win, high, saved: chat ? { 'starnet.chatw': String(chat) } : {} }), first = d.now(), seen = [];
    for (let i = 0; i < 4; i++) { const v = d.key('ArrowRight'); seen.push(v.join('/')); A.ok(d.fits() && v[2] >= 300, win + 'x' + high + ' COMMS ' + chat + ': the three share the window exactly at every stop (' + v + ')'); d.room(); A.eq(d.now(), v, 'and a chosen room moves nothing'); }
    A.eq(d.now()[1], 0, win + 'x' + high + ' COMMS ' + chat + ': the last stop covers the whole station (' + seen.join(', ') + ')');
    d.back(); A.eq(d.now()[2], first[2], 'COMMS has its own width back');
  }
  // COMMS dragged beside the cards
  const s = cab({ win: 1440, high: 900 }); s.open();
  A.eq(s.now(), [690, 208, 520], 'cards beside the station');
  A.eq(s.comms(620), [798, 0, 620], 'a wider COMMS that leaves a sliver of station: the cards cover it');
  A.eq([s.room(), s.window(1440, 900)], [[798, 0, 620], [798, 0, 620]], 'and stay cards at the next click (they fell back to the last replies)');
  const t = cab({ win: 1920, high: 1032, saved: { 'starnet.chatw': '665' } }); t.open();
  A.eq([t.comms(900), t.room()], [[840, 140, 900], [840, 140, 900]], 'a COMMS that leaves the station in view moves nothing else');
  t.key('ArrowRight');
  A.eq([t.now(), t.comms(500), t.room()], [[980, 0, 900], [980, 400, 500], [980, 400, 500]], 'and one that lets the station back in leaves it in view');
  A.eq(t.saved()['starnet.crewrail.stop'], 'wide', 'also in a later window');
  const r = cab({ win: 1280, saved: { 'starnet.chatw': '300' } }); for (let i = 0; i < 4; i++) r.key('ArrowRight');
  A.eq(r.now(), [958, 0, 300], 'full beside the narrowest COMMS');
  A.eq(r.reset(), [772, 0, 486], 'a double click on its edge gives COMMS its width back, inside the window');
  const q = cab({ win: 1280, saved: { 'starnet.chatw': '977' } }); q.open();
  A.eq([q.now(), q.tap(), q.saved()['starnet.chatw']], [[690, 0, 568], [690, 0, 568], '977'], 'a press on the edge that never moved chooses nothing');
  A.eq([q.window(1300)[2], q.back()[2]], [588, 977], 'a COMMS of the Commander’s own width has it back after another window too');
  // The panel folded away while COMMS is dragged: nothing about the panel is chosen by that.
  for (const [saved, chat, back] of [[{ 'starnet.crewrail.w': '400' }, 1500, 665], [{ 'starnet.crewrail.w': '400', 'starnet.crewrail.stop': 'wide' }, 1300, 665], [{ 'starnet.crewrail.w': '400', 'starnet.crewrail.stop': 'full' }, 500, 500], [{}, 1500, 665]]) {
    const d = cab({ win: 1920, high: 1032, saved: { 'starnet.chatw': '665', ...saved } }), was = d.now(), choice = () => ['w', 'stop', 'here'].map(k => d.saved()['starnet.crewrail.' + k]), kept = choice();
    d.fold(true); d.comms(chat); A.eq(choice(), kept, 'a COMMS dragged while the panel is folded away leaves its saved width alone (' + JSON.stringify(saved) + ')');
    d.comms(back); const now = d.fold(false);
    A.eq(now, back === 665 ? was : [1380, 0, 500], 'and the panel comes back as it was'); A.ok(d.fits(), 'inside the window');
  }
  const wide = cab({ win: 1920, high: 1032, saved: { 'starnet.chatw': '665', 'starnet.crewrail.stop': 'wide' } });
  wide.fold(true); wide.comms(1300); const beside = wide.fold(false);
  A.ok(beside[0] < 470 && beside[1] >= 130 && beside[2] === 1300 && wide.fits(), 'cards that no longer fit beside the new COMMS come back as names, with the station in view (' + beside + ')');
  // A pull on the crew edge that springs back gives COMMS back all it took.
  for (const [win, high, chat] of [[1920, 1032, 1648], [1280, 832, 977]]) {
    const d = cab({ win, high, saved: { 'starnet.chatw': String(chat), 'starnet.crewrail.w': '232' } }), was = d.now();
    A.eq([d.pull(260, 350), d.room()], [was, was], win + ': a short pull on the crew edge that springs back leaves COMMS as wide as it was');
  }
  // Beside a COMMS dragged to another width the panel stays, through EXPAND, folding away and a restart.
  for (const [win, high, go, chat] of [[1440, 900, 2, 800], [1440, 900, 3, 300], [1920, 1032, 4, 300], [1920, 1032, 1, 1300]]) {
    const d = cab({ win, high, saved: { 'starnet.chatw': '520' } }); for (let i = 0; i < go; i++) d.key('ArrowRight');
    const w = d.now()[0], now = d.comms(chat);
    A.eq([now[0], d.room(), d.expand(), (d.fold(true), d.fold(false)), d.again()], [w, now, now, now, now], win + ', stop ' + go + ', COMMS ' + chat + ': nothing but a new choice or another window moves the panel (' + now + ')');
    d.window(win - 200, high); A.ok(d.fits(), 'another window fits it anew'); A.eq(d.window(win, high), now, 'and this one again has it as it was left');
    A.eq(d.back()[0] < 470 && !d.saved()['starnet.crewrail.here'], true, 'a new choice forgets it');
  }
  // A pull at an edge that cannot move is no choice either.
  const pull = cab({ win: 1280, saved: { 'starnet.chatw': '977' } }); pull.open();
  A.eq([pull.comms(700), pull.saved()['starnet.chatw'], pull.back()[2]], [[690, 0, 568], '977', 977], 'COMMS pressed by the cards keeps its own width through a pull that moved nothing');
  pull.open(); pull.comms(420); A.eq([pull.saved()['starnet.chatw'], pull.back()[2]], ['420', 420], 'one that did move is a choice');
  const tall = cab({ win: 1920, high: 730 }); for (let i = 0; i < 4; i++) tall.key('ArrowRight');
  A.eq([tall.now()[1], tall.window(1920, 800)[1]], [0, 0], 'a window that only grows taller, and with it a narrower COMMS, still covers the station');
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
  const row = (id, special, mark) => { const cls = new Set(); return { id, dataset: { id }, cls, classList: { toggle: (c, f) => (f ? cls.add(c) : cls.delete(c)), contains: c => cls.has(c) }, matches: () => !!special,
    querySelector: sel => (!mark ? null : sel.includes('.ws-pin') ? mark === 'pin' || null : sel.includes('.' + mark) || null) }; };
  const rootOf = () => { const css = {}; return { css, style: { setProperty: (k, v) => { css[k] = v; }, removeProperty: k => { delete css[k]; } } }; };
  let root = null;
  const run = ({ size, cols = 3, shelf = false, query = '', ids, feed = 0, away = [], tags = [], full = false, open = [], unseen = '', failed = '', pin = '' }) => {
    const list = ids.split('').map(id => row(id, open.includes(id), unseen.includes(id) ? 'unseen' : failed.includes(id) ? 'failed' : pin.includes(id) ? 'pin' : '')), attrs = {};
    const d = { page: { querySelectorAll: () => list }, feed: { childElementCount: feed }, more: { setAttribute: (k, v) => { attrs[k] = v; } }, plus: {}, away: new Set(away), tags: new Map(tags.map(t => [t, 'Question'])), full, root: root = rootOf() };
    const dressed = [];
    vm.runInNewContext(functionSourceIn(RAIL, 'fold') + '\nfold', { size, cols, shelf, query, flat: () => size === 'wide' && (shelf || !!query), setText: (n, v) => { n.text = v; }, dress: (_, rows) => dressed.push(...rows) })(d);
    return { seen: list.filter(r => !r.cls.has('cf-older') && !r.cls.has('cf-away')).map(r => r.id).join(''), more: d.more.hidden ? '' : d.more.text, plus: !d.plus.hidden, dressed: dressed.map(r => r.id).join('') };
  };
  A.eq(run({ size: '', ids: 'abcde' }), { seen: 'abc', more: 'Show 2 more', plus: false, dressed: 'abc' }, 'the names fold after three, as ever');
  A.eq(run({ size: 'wide', cols: 4, ids: 'abcdef' }), { seen: 'abcd', more: 'Show 2 more', plus: false, dressed: 'abcd' }, 'the cards fold after one row of them');
  A.eq(run({ size: 'wide', cols: 4, ids: 'ab' }), { seen: 'ab', more: '', plus: true, dressed: 'ab' }, 'a row with room left offers a new chat');
  A.eq(run({ size: 'wide', cols: 3, ids: 'abcd', feed: 2 }).seen, 'a', 'jobs and decisions take their places in that row first');
  A.eq(run({ size: 'wide', cols: 2, ids: 'abcd', tags: ['d'], open: ['c'] }).seen, 'abcd', 'the open chat and one that waits are never folded away');
  // what must stay in sight past the first row brings the next chats along: no row is left with a hole while others are folded away
  A.eq(run({ size: 'wide', cols: 3, ids: 'abcdefgh', open: ['h'] }), { seen: 'abcdeh', more: 'Show 2 more', plus: false, dressed: 'abcdeh' }, 'an open chat far down stands in a full second row');
  A.eq(run({ size: 'wide', cols: 4, ids: 'abcdefgh', open: ['h'] }), { seen: 'abcdefgh', more: '', plus: false, dressed: 'abcdefgh' }, 'a second row that takes them all leaves nothing to show');
  A.eq(run({ size: 'wide', cols: 3, ids: 'abcdefgh', feed: 1, open: ['h'] }).seen, 'abcdh', 'a decision beside them counts as one of the row');
  A.eq(run({ size: 'wide', cols: 3, ids: 'abcdefgh', open: ['h'], full: true }), { seen: 'abcdefgh', more: 'Show fewer', plus: false, dressed: 'abcdefgh' }, 'the key folds them again');
  // new and failed chats: two rows of cards, and the foot counts what it keeps
  A.eq(run({ size: 'wide', cols: 2, ids: 'abcdefghij', unseen: 'cdefg', failed: 'hi' }), { seen: 'abcd', more: 'Show 6 more · 3 new · 2 failed', plus: false, dressed: 'abcd' }, 'months of unread chats do not push the rest of the crew off the panel');
  A.eq(run({ size: 'wide', cols: 2, ids: 'abcdefgh', unseen: 'h' }), { seen: 'abch', more: 'Show 4 more', plus: false, dressed: 'abch' }, 'one new chat far down is still seen at once');
  A.eq(run({ size: 'wide', cols: 2, ids: 'abcdefgh', pin: 'defgh' }), { seen: 'abcdefgh', more: '', plus: false, dressed: 'abcdefgh' }, 'pinned chats stay, however many');
  // an agent scrolled away is not laid out: the list keeps its room, whole rows of cards of one height and the line under them
  const room = o => { run({ size: 'wide', ...o }); return Object.values(root.css).join(' '); };
  A.eq([room({ cols: 4, ids: 'ab' }), room({ cols: 4, ids: 'abcdef' }), room({ cols: 3, ids: 'abcdefgh', open: ['h'] }), room({ cols: 3, ids: 'abcdefgh', full: true }), room({ cols: 2, ids: 'ab', feed: 1 }), room({ cols: 3, ids: '' })], ['1 0', '1 1', '2 1', '3 1', '1 1', '1 0'], 'the room of an agent out of sight is known without laying it out');
  A.eq([run({ size: '', ids: 'abcdef' }).seen, root.css], ['abc', {}], 'the names are laid out as ever');
  const WIDE = read('css/crew-wide.css'), CARD = /--cw-card: (\d+)px/.exec(WIDE)[1], SKIP = /content-visibility: auto; contain-intrinsic-height: calc\((\d+)px \+ var\(--cf-lines,1\) \* \(var\(--cw-card\) \+ (\d+)px\) \+ var\(--cf-foot,0\) \* 32px\)/.exec(WIDE), CLIP = /repeat\(var\(--cf-cols,3\),minmax\(0,1fr\)\); gap: (\d+)px; align-content: start; padding: (\d+)px/.exec(WIDE);
  A.ok(CARD === '206' && SKIP && CLIP && SKIP[2] === CLIP[1] && +SKIP[1] === 2 * CLIP[2] - CLIP[1], 'that room is counted from the same card, gap and edge the cards are drawn with');
  // d is the newest run of a schedule, e to g its older ones: opened with its key they are all there, at every width
  const runs = (size, open) => { const list = 'abcdefghij'.split('').map(id => row(id)), seen = r => !r.cls.has('cf-older'); list[3].dataset.runs = 'head'; list[3].querySelector = s => s.includes('.ws-runs') && (s.includes('expanded') ? open : true) || null; for (const r of list.slice(4, 7)) r.dataset.runs = 'older';
    vm.runInNewContext(functionSourceIn(RAIL, 'fold') + '\nfold', { size, cols: 2, shelf: false, flat: () => false, setText() {}, dress() {} })({ page: { querySelectorAll: () => list }, feed: { childElementCount: 0 }, more: { setAttribute() {} }, plus: {}, root: rootOf() }); return list.filter(seen).map(r => r.id).join(''); };
  A.eq([runs('', false), runs('', true), runs('wide', false), runs('wide', true)], ['abcd', 'abcdefg', 'abcd', 'abdefg'], 'the runs of a schedule open where its key is pressed');
  const month = (size, cols, fresh) => { const list = Array.from({ length: 40 }, (_, i) => row('r' + i)), more = { setAttribute() {} }; list.forEach((r, i) => { r.dataset.runs = i ? 'older' : 'head'; }); for (const r of list) r.querySelector = s => fresh && /unseen/.test(s) || null; list[0].querySelector = s => s.includes('.ws-runs') || null;
    vm.runInNewContext(functionSourceIn(RAIL, 'fold') + '\nfold', { size, cols, shelf: false, flat: () => false, setText(n, v) { n.text = v; }, dress() {} })({ page: { querySelectorAll: () => list }, feed: { childElementCount: 0 }, more, plus: {}, root: rootOf() }); return [list.filter(r => !r.cls.has('cf-older')).length, more.text]; };
  A.eq([month('', 3), month('wide', 3)], [[7, 'Show 33 more'], [9, 'Show 31 more']], 'a schedule that ran all month opens to its last runs, and the foot has the rest');
  A.eq([month('', 3, true), month('wide', 3, true)], [[7, 'Show 33 more · 33 new'], [9, 'Show 31 more · 31 new']], 'also when nobody read them, and the foot says so');
  { const list = ['a', 'b', 'c', 'd', 'e'].map(n => row(n)); list[1].dataset.runs = 'head'; list[4].dataset.runs = 'older'; list[4].querySelector = s => /unseen/.test(s) || null; const more = { setAttribute() {} };
    vm.runInNewContext(functionSourceIn(RAIL, 'fold') + '\nfold', { size: '', cols: 3, shelf: false, flat: () => false, setText(n, v) { n.text = v; }, dress() {} })({ page: { querySelectorAll: () => list }, feed: { childElementCount: 0 }, more, plus: {}, root: rootOf() });
    A.eq(list.map(r => r.cls.has('cf-older')), [false, false, false, true, false], 'a run that StarNet keeps listed while its schedule is closed stays in sight'); }
  A.eq(run({ size: '', ids: 'abcdefg', unseen: 'fg' }), { seen: 'abcfg', more: 'Show 2 more', plus: false, dressed: 'abcfg' }, 'the names keep every new chat in sight, as ever');
  A.eq(run({ size: 'wide', cols: 3, ids: 'abcd', away: ['b'] }), { seen: 'acd', more: '', plus: false, dressed: 'acd' }, 'a shipped chat stands on the shelf, not among the live cards');
  A.eq(run({ size: '', ids: 'abc', away: ['b'] }).seen, 'abc', 'the names list keeps it, as ever');
  A.eq(run({ size: 'wide', cols: 2, query: 'x', ids: 'abcd' }), { seen: 'abcd', more: '', plus: false, dressed: 'abcd' }, 'a search folds nothing away');
  A.eq(run({ size: 'wide', cols: 2, query: 'x', ids: '' }).plus, true, 'an agent found by name, with no chat yet, still offers one');
  A.eq(run({ size: 'wide', cols: 2, shelf: true, ids: 'a' }).plus, false, 'nothing new starts on the shelf');
  // Tab enters the list at one chat you can see, and the arrows and the one-second beat of app.js know the wide panel's rows
  const rows = ['a', 'b', 'c'].map((id, i) => Object.assign(row(id), { tabIndex: i ? -1 : 0 }));
  vm.runInNewContext(functionSourceIn(RAIL, 'fold') + '\nfold', { size: 'wide', cols: 3, shelf: false, flat: () => false, setText() {}, dress() {} })({ page: { querySelectorAll: () => rows }, feed: { childElementCount: 0 }, more: { setAttribute() {} }, plus: {}, away: new Set(['a']), root: rootOf() });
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
  const here = () => true, draw = () => { picture(nova, 'nova/g1', file, here); picture(kai, 'kai/g1', file, here); };
  draw(); made.forEach(n => n.onload()); draw();
  A.eq([nova.kids.length, kai.kids.length, made.length], [1, 1, 2], 'both members of a group show the picture their chat made');
  const again = card(); picture(again, 'nova/g1', file);
  A.ok(again.kids[0] === made[0] && loads.length === 2, 'and a card that is drawn again takes the same picture along, not a second load');
  picture(again, 'nova/g1', null);
  A.ok(!again.classList.own.has('cf-has'), 'a chat without a picture leaves no empty frame');
  A.ok(/picture\(row,d\.id\+'\/'\+id,m\.file,/.test(functionSourceIn(RAIL, 'dress')) && /const entry=\{id,root,/.test(functionSourceIn(RAIL, 'drawer')), 'the list asks for it per agent and chat');
}
{
  // A search among the cards finds what the names find, says what the names say and opens what the names open.
  const opened = [], said = {}, worker = { id: 'k1', agentId: 'kai' }, chats = { a: { id: 'a' }, b: { id: 'b' }, k1: worker };
  let packed = false, long = '', asked = 0;
  const env = { size: 'wide', shelf: false, setText: (n, v) => { n.text = v; }, name: id => id.toUpperCase(), rows: () => [], choose() {}, said, none: said, seg: { hidden: true }, flat: () => true,
    RoomScope: { belongsToRoom: () => true, strictlyInRoom: () => false, noMatch: () => 'No agents or chats found in LAB.' }, App: { openWorkstream: id => opened.push(id), railHasAgent: w => !!w.id },
    Workstreams: { all: () => [{ ...chats.a, historyRef: packed }], get: id => chats[id], searchIncomplete: () => packed, searchCut: sought => sought({ id: long }),
      search: () => { asked++; return [{ id: 'a', match: 'delegated', workerId: 'k1', snippet: 'the harbor times' }, { id: 'b', match: 'title', snippet: 'title match' }]; } } };
  const at = vm.runInNewContext('let query = "harbor", foundKey = "", found_;' + ['matches', 'activatePreview', 'paintShelf'].map(n => functionSourceIn(RAIL, n)).join('\n') + '\n({ matches, activatePreview, paintShelf })', env);
  const hits = at.matches(); at.matches();
  A.eq([hits.get('a').said, hits.get('b').said, asked], ["KAI's work: the harbor times", '', 1], 'a helper\'s work finds its chat and says whose it was, and the same words are looked up once');
  for (const id of ['a', 'b']) at.activatePreview({ dataset: { session: id }, closest: () => ({ dataset: { owner: 'nova' } }) });
  A.eq(opened, ['k1', 'b'], 'pressed, that card opens on the helper\'s work');
  const line = shown => { at.paintShelf(shown, 0, 0); return said.hidden ? '' : said.text; };
  A.eq([line([1]), line([])], ['', 'No agents or chats found in LAB.'], 'an empty search names the room it looked in');
  long = 'c';
  A.eq([line([1]), line([])], ['Only the newest messages of long chats are searched.', 'No agents or chats found in LAB. Only the newest messages of long chats are searched.'], 'a long chat is searched as far as it is here, and the cards say so as the names do');
  long = 'a';
  A.eq(line([1]), '', 'not about a chat that was found');
  long = ''; packed = true;
  A.eq([line([1]), line([])], ['Some chat history hasn’t loaded yet.', 'Some chat history hasn’t loaded yet.'], 'history that is not read yet is said beside results too');
  at.matches(); A.ok(asked === 2, 'and it is searched again once it is');
}
{
  // The head of a row puts that agent's latest chat on screen, or the question it waits with. It never makes one.
  const go = (on, list, asks, mine = list, room = () => true) => {
    const did = [];
    vm.runInNewContext(functionSourceIn(RAIL, 'latest') + '\nlatest', { shelf: false, drawers: new Map([['nova', { mine }]]), Workstreams: { list: () => list, active: () => on }, RoomScope: { belongsToRoom: w => room(w, did.length > 0) },
      choose: id => did.push('choose ' + id), sync() {}, rowFor: () => ({ classList: { contains: c => c === 'asking' && !!asks } }), App: { waitingSessionOf: () => asks, railHasAgent: (w, id) => w.agentId === id, openWorkstream: id => did.push('open ' + id) } })('nova');
    return did;
  };
  const list = [{ id: 'old', agentId: 'nova', lastActiveAt: 1 }, { id: 'new', agentId: 'nova', lastActiveAt: 9 }, { id: 'group', agentId: 'nova', lastActiveAt: 12, conversationMode: 'group' }, { id: 'x', agentId: 'kai', lastActiveAt: 20 }];
  A.eq(go(list[3], list), ['choose nova', 'open new'], 'another agent\'s chat gives way to the latest of this one');
  A.eq(go(list[0], list), ['choose nova'], 'a chat of this agent already on screen stays');
  A.eq(go(list[3], [list[3]]), ['choose nova'], 'an agent with no chat gets none made');
  A.eq(go(list[3], list, null, [list[0]]), ['choose nova', 'open old'], 'the chat it opens is one of the cards in sight: a newer one that is shipped stands on the shelf');
  A.eq(go(list[3], list, null, list, (w, chosen) => chosen), ['choose nova', 'open new'], 'the first press on the Overseer opens the chat beside it, whatever room is chosen');
  A.eq([go(list[1], list, 'old'), go(list[0], list, 'old')], [['choose nova', 'open old'], ['choose nova']], 'an agent that waits for you opens on its question, as in the names');
}

{
  // An agent the Commander closed is still closed when the panel comes back from the cards.
  const fn = functionSourceIn(RAIL, 'measure');
  const opens = fn.match(/[^\n]*openCard[^\n]*/g);
  A.ok(opens.length === 2 && opens.every(l => /if\(current\(\) && !shut\.has\(current\(\)\)\) openCard\(current\(\)\);/.test(l)), 'a closed agent stays closed through a trip to the cards, and one opened by the drag stands open after a restart');
  A.ok(!/shut\.(?:delete|clear)/.test(fn) && !/openCard/.test(functionSourceIn(RAIL, 'latest')), 'and looking at the cards never opens it');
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

{
  // The two counts, the menu of an agent a chat was found under, and the order keys all go by the agents that are really listed.
  const list = [{ id: 'a', by: ['nova'], room: true }, { id: 'b', by: ['nova', 'kai'], room: true }, { id: 'c', by: ['kai'] }, { id: 'd', by: ['agent'] }, { id: 'e', by: ['zed'], room: true }];
  const head = (agentId, hidden, cls = []) => ({ dataset: { agentId }, hidden, classList: { contains: c => cls.includes(c) } });
  const from = RAIL.indexOf('  const sideOf='), to = RAIL.indexOf('  function measure()');
  const count = (heads, hits) => vm.runInNewContext(RAIL.slice(from, to) + '\n(list, hits) => chatsOn(sideOf(list, new Set(list.filter(w => w.room))), hits)', { rows: () => heads, RoomScope: { showsAgent: id => id !== 'zed' }, App: { railHasAgent: (w, id) => w.by.includes(id) } })(list, hits);
  A.eq(count([head('agent', false), head('nova', false), head('kai', false), head('zed', true)]), 3, 'a group chat counts once, the Overseer brings the whole station, another room brings nothing');
  A.eq(count([head('agent', true), head('nova', false), head('kai', true), head('zed', true)], new Map([['d', {}]])), 3, 'in a search: every chat of an agent found by name, and the matching ones of the others');
  const listed = vm.runInNewContext(RAIL.slice(RAIL.indexOf('  const unlisted='), RAIL.indexOf(';\n', RAIL.indexOf('  const unlisted='))) + '\nunlisted', {});
  A.eq([head('x', false), head('x', true), head('x', true, ['cf-hit']), head('x', false, ['cf-out'])].map(listed), [false, true, false, true], 'an agent is listed by its name or by one of its chats');
  A.ok(/unlisted\(row\)\) \{closeActions\(\);return;\}/.test(functionSourceIn(RAIL, 'placeActions')), 'so its options open there too');
  const ORDER = read('app/crew-order.js'), at = ORDER.indexOf('  const has = (r, c)');
  A.eq([head('x', true), head('x', true, ['cf-hit']), head('x', false, ['cf-out']), head('x', false)].map(vm.runInNewContext(ORDER.slice(at, ORDER.indexOf('  function scroller')) + '\nunlisted', {})), [true, false, true, false], 'and a new place in the crew counts only the agents in sight');
  // Nothing is written where nothing changes: the crew list is measured again whenever a class of it is.
  const dress = functionSourceIn(RAIL, 'dress') + functionSourceIn(RAIL, 'picture') + functionSourceIn(RAIL, 'render');
  A.ok(!/classList\.remove\('cf-(?:hit|out|has|asks)/.test(dress), 'the one-second beat never rewrites the class of a row that stays as it is');
}
{
  // Session Overview hands the keyboard to the agent it was asked for; Down leaves the search for the first agent; + and the floor come out from behind it.
  const over = [], el = { scrollIntoView: () => over.push('in sight'), focus: () => over.push('focus') };
  vm.runInNewContext('let mode = "", shelf = true;' + functionSourceIn(RAIL, 'overview') + '\noverview', { measure: () => over.push('laid out'), CrewWidth: { open: done => done() }, rowFor: () => el, back() {} })('nova');
  A.eq(over, ['laid out', 'in sight', 'focus'], 'the overview key moves the keyboard along, once the cards stand');
  A.ok(/uncover\(\);/.test(functionSourceIn(RAIL, 'talk')) && /if\(b\.id==='ws-new'\) \{\s*if\(a\) openCard\(a\);\s*uncover\(\);/.test(functionSourceIn(RAIL, 'click')), 'a chat opened from the floor or made with + is among the cards in sight');
  A.ok(/browse\('find',true\)/.test(functionSourceIn(RAIL, 'measure')), 'leaving the cards never throws the keyboard into the search');
  const cardsOf = (rows, plus) => { const hit = [], n = (id, seen, sel) => ({ id, getClientRects: () => (seen ? [1] : []), matches: () => !!sel, focus: () => hit.push(id), scrollIntoView() {} });
    vm.runInNewContext(functionSourceIn(RAIL, 'focusCards') + '\nfocusCards', { drawers: new Map([['nova', { root: { querySelectorAll: () => rows.map(r => n(...r)) }, plus: n('plus', plus) }]]) })('nova'); return hit.join(); };
  A.eq([cardsOf([['a', false], ['b', true], ['c', true, true]], false), cardsOf([['a', false], ['b', true]], false), cardsOf([['a', false]], true), cardsOf([], false)], ['c', 'b', 'plus', ''], 'Right from an agent goes to a card that can be seen');
}
{
  // A picture that does not come is asked for again later, and less and less often. Asked through the real road: COMMS keeps a
  // failure for the whole message, so asking for the same thing again never reached the station.
  const CHATJS = read('app/chat.js'), STRIP = read('app/contextstrip.js'), rig = (comes) => {
    let now = 0; const asked = [], nodes = [];
    const soon = v => ({ then(ok, no) { if (v.ok) { ok?.(v.url); return soon({ ok: true }); } if (no) no(); return this; }, catch(no) { if (!v.ok) no(); return this; } });
    const box = vm.createContext({ Map, URL: { revokeObjectURL() {} }, attachAgentId: () => 'agent', fileUrl: path => path, imageBlobUrl: path => { asked.push(now); return soon(comes(now) ? { ok: true, url: 'blob:' + path } : { ok: false }); } });
    vm.runInContext('const fileRefCache = new Map(); let fileRefScope = 0;' + functionSourceIn(CHATJS, 'cachedBlob') + functionSourceIn(CHATJS, 'workspaceFileRefs'), box);
    const image = vm.runInNewContext(functionSourceIn(STRIP, 'image') + '\nimage', { Chat: { workspaceFileRefs: vm.runInContext('workspaceFileRefs', box) } });
    const picture = vm.runInNewContext(functionSourceIn(RAIL, 'picture') + '\npicture', { pics: new Map(), sync() {}, Date: { now: () => now }, ContextStrip: { image },
      document: { createElement: () => { const n = { remove() {}, isConnected: true, set src(v) { n.url = v; n.onload(); } }; nodes.push(n); return n; } } });
    const marks = new Set(), row = { append() {}, classList: { toggle: (c, on) => (on ? marks.add(c) : marks.delete(c)) } };
    return { asked, nodes, marks, until(t) { for (; now <= t; now += 1000) picture(row, 'nova/a', { aid: 'nova', rid: 'r', path: 'a.png' }, () => true); } };
  };
  { // Two hundred pictures in one list (an open shelf, a search): only the cards in sight read theirs, each once, and none is forgotten while it is listed.
    let now = 0; const loads = [], waiting = [];
    const card = i => ({ i, kids: 0, append(n) { this.kids++; n.isConnected = true; n.parentNode = this; }, classList: { toggle() {} } });
    const picture = vm.runInNewContext(functionSourceIn(RAIL, 'picture') + '\npicture', { pics: new Map(), sync() {}, Date: { now: () => now },
      ContextStrip: { image: f => { loads.push(f.path); return { then(go) { waiting.push(() => go('blob:' + f.path)); return { catch() {} }; } }; } },
      document: { createElement: () => ({ remove() {}, isConnected: false, set src(v) { this.onload(); } }) } });
    const list = Array.from({ length: 200 }, (_, i) => card(i)); let far = 100;
    const pass = () => { for (const row of list) picture(row, 'nova/' + row.i, { aid: 'nova', rid: 'r', path: row.i + '.png' }, () => row.i < far); now += 1000; };
    for (let i = 0; i < 4; i++) pass(); waiting.splice(0).forEach(go => go()); for (let i = 0; i < 4; i++) pass();
    A.eq([loads.length, new Set(loads).size, list.filter(r => r.kids).length], [100, 100, 100], 'a hundred cards in sight: a hundred reads and a hundred pictures (it was none, read again and again)');
    far = 200; pass(); waiting.splice(0).forEach(go => go()); pass(); pass();
    A.eq([loads.length, list.every(r => r.kids === 1)], [200, true], 'the others read theirs once they are scrolled to');
  }
  const never = rig(() => false); never.until(200000);
  A.eq(never.asked, [0, 31000, 92000], 'a missing picture is asked of the station again, and not every second');
  const late = rig(t => t >= 10000); late.until(200000);
  A.eq([late.asked, late.nodes.at(-1).url, late.marks.has('cf-has')], [[0, 31000], 'blob:a.png', true], 'one that was late is on its card at the second look, and never asked for again');
}
{
  // A search lists an agent, or it does not. What an agent out of sight waits for is never handed to the ones in sight.
  const ACT = read('app/crewactivity.js'), from = RAIL.indexOf('    const crew=wide && flat()?'), to = RAIL.indexOf('scope});', from) + 'scope});'.length;
  A.ok(from > 0 && to > from, 'the work of the crew is collected in one place');
  const chats = [{ id: 'k', agentId: 'kai' }], head = (id, hidden) => ({ dataset: { agentId: id }, hidden });
  const collect = (shown, flat, room = () => true) => {
    const heads = ['agent', 'kai', 'zed'].map(id => head(id, !shown.includes(id)));
    const activity = vm.runInNewContext(ACT + ';const shown=heads.filter(r=>!r.hidden);' + RAIL.slice(from, to) + '[...activity].map(([id,rows])=>[id,rows.map(r=>r.key).join()])', {
      heads, rows: () => heads, wide: true, mode: '', shelf: false, flat: () => flat, scope: '', side: { room: chats },
      needs: [{ key: 'q', kind: 'question', wsId: 'k', aid: 'kai', what: 'Which port?' }], jobs: [{ key: 'j', jobId: 'j', agentId: 'zed', state: 'working', title: 'Tide table' }],
      RoomScope: { showsAgent: room, strictlyInRoom: () => true, displayId: x => x }, Workstreams: { homeOf: id => id, get: id => chats.find(w => w.id === id), unread: () => false },
      NeedsYou: { kindLabel: () => 'Question' }, App: { sessionDisplayName: w => w.id, railRowState: () => ({ dot: '' }), railHasAgent: () => false }, ContextStrip: { detail: () => '' }, Channels: { runIdOf: () => '', isBusy: () => false } });
    return Object.fromEntries(activity);
  };
  A.eq(collect(['agent'], true), { kai: 'need:q', zed: 'work:j' }, 'found by name, the Overseer shows none of the questions and jobs of the others');
  A.eq(collect(['agent', 'kai', 'zed'], false), { kai: 'need:q', zed: 'work:j' }, 'they stand where they stand without a search');
  A.eq(collect(['agent'], true, id => id !== 'zed'), { kai: 'need:q', agent: 'work:j' }, 'only work of an agent outside the chosen room is the Overseer’s to show, as ever');
}
{
  // Left goes back to the agent whose cards they are, from every kind of list.
  const press = (inList, owner) => {
    const did = [], drawer = owner && { dataset: { owner } }, card = { closest: s => (s === '.cf-drawer' ? drawer : null) };
    const target = { closest: s => (s.includes(inList) ? card : null) };
    vm.runInNewContext(functionSourceIn(RAIL, 'key') + '\nkey', { CHAT: 'chat', mode: '', size: 'wide', expanded: new Set(), current: () => 'nova', rowFor: id => ({ focus: () => did.push(id) }), closeCard() {}, choose() {}, pick() {}, activityKey() {}, chatMenu() {} })({ key: 'ArrowLeft', target, preventDefault() {} });
    return did.join();
  };
  A.eq([press('#workstreams .ws-row', 'nova'), press('.cf-page .ws-row', 'kai'), press('nothing')], ['nova', 'kai', ''], 'Left from a card, also in a search or on the shelf, goes to its own agent');
}
{
  // The history of a chat is read once, and again only when the chat moved on: every card asks every second.
  const STRIP = read('app/contextstrip.js'), from = STRIP.indexOf('  const told=new WeakMap();'), to = STRIP.indexOf('  // COMMS remembers a file that did not come');
  let reads = 0, goal = 'plan the harbor';
  const files = [], chat = { id: 'a', lastActiveAt: 1, history: [1] };
  const card = vm.runInNewContext('const facts = new Map();' + STRIP.slice(from, to) + '\ncard', { Workstreams: { needsHydration: () => false }, App: {}, visual: p => /png$/.test(p), leaf: p => p,
    snapshot: () => ({ rid: 'r', files: files.map(f => ({ ...f })) }), model: () => { reads++; return { goal, files: files.map(f => ({ ...f, root: 'C:/site' })) }; } });
  for (let i = 0; i < 5; i++) card(chat, []);
  A.eq([card(chat, []).said, reads], ['plan the harbor', 1], 'what was asked is read off the history once');
  chat.lastActiveAt = 2; goal = 'plan the pier';
  A.eq([card(chat, []).said, reads], ['plan the pier', 2], 'and again when the chat moved on');
  files.push({ aid: 'agent', path: 'a.png' });
  A.eq([card(chat, []).file.root, card(chat, []).file.root, reads], ['C:/site', 'C:/site', 3], 'a picture whose folder only the history names has it every time');
}

{
  // A reply in one running text: what its layout kept apart stays apart, and no mark of the layout is left.
  const APPJS = read('app/app.js'), TOLD = functionSourceIn(read('app/contextstrip.js'), 'inline'), one = vm.runInNewContext(TOLD + '\ninline', {});
  for (const [from, to] of [
    ['Three are out of date:\n\n- the pricing page\n- the FAQ\n- the footer\n\nWant me to fix them?', 'Three are out of date: the pricing page · the FAQ · the footer · Want me to fix them?'],
    ['Here it is:\n\n| Item | Cost |\n|---|:---:|\n| Rent | 900 |', 'Here it is: Item, Cost · Rent, 900'],
    ['```js\nconst a = b * c;\nrun();\n```\nThat line was wrong.', 'const a = b * c; run(); That line was wrong.'],
    ['# Report\n\nAll **green**, see `my_file_v2.pdf`.\nNothing left.', 'Report · All green, see my_file_v2.pdf. Nothing left.'],
    ['1. Open it\n2. Press __Save__\n   and wait\n\n---\nDone', '1. Open it · 2. Press Save and wait · Done'],
    ['```visual\n<svg><text>Sales</text></svg>\n```\nSales doubled.', 'Sales doubled.'], ['~~~\n# a **comment**\n- x\n~~~', '# a **comment** - x'],
    ['> quoted\n> twice', 'quoted · twice'], ['_yes_ (*really*)', 'yes (really)'], ['5 * 3 = 15', '5 * 3 = 15'], ['', ''], ['---', ''],
    // marks that only look like a fence or a rule, and a rule drawn another way
    ['```npm test``` runs the tests.\nThen push it.', 'npm test runs the tests. · Then push it.'.replace(' · ', ' ')], ['~~~ 5 minutes later\nit worked', '~~~ 5 minutes later it worked'],
    ['Before\n\n***\n\nAfter\n\n_ _ _\nEnd', 'Before · After · End'], ['Run it:\n```bash\nnpm test\n```\nDone.', 'Run it: npm test · Done.'],
    // a block in a block closes where COMMS closes it, so what stands after it is prose again
    ['````markdown\n# Title\n```js\nrun()\n```\nend\n````\nSave **it** now.', '# Title · run() · end · Save it now.'],
    // a drawing longer than any card is stepped over, not run out of
    ['```visual\n' + '<rect/>\n'.repeat(4000) + '```\nSales doubled.', 'Sales doubled.']
  ]) A.eq(one(from), to, 'reads as text: ' + JSON.stringify(from));
  const cards = vm.runInNewContext(TOLD + functionSourceIn(APPJS, 'railExcerpt') + '\n(m, whole) => railExcerpt(m, whole && inline)', {});
  A.eq([cards({ role: 'assistant', content: 'One. Two [here](x).' }), cards({ role: 'assistant', content: 'One. Two [here](x).' }, true), cards({ role: 'user', content: 'go' }, true)], ['One.', 'One. Two here.', 'You: go'], 'the names keep the first sentence, a card has room for the rest');
  A.ok(cards({ role: 'assistant', content: 'x '.repeat(900) }, true).length <= 320, 'and still an end');
  // what COMMS never shows raw, a card and the names' hover line never do either
  const WORDS = "const leaf = p => p.split(/[\\\\/]/).pop();\n" + functionSourceIn(read('app/contextstrip.js'), 'words') + '\nconst ContextStrip = { words };\n';
  const reads = vm.runInNewContext(WORDS + TOLD + functionSourceIn(APPJS, 'railExcerpt') + '\n(m, whole) => railExcerpt(m, whole && inline)', { Fork: require('../frontend/app/fork.js') });
  const agent = (content, whole = true) => reads({ role: 'assistant', content }, whole);
  A.eq([agent('![](shots/a.png)'), agent('![The shop](b.png) is up.'), agent('![](data:image/png;base64,iVBORw0)'), agent('![](https://x.test/i/shop.png?sig=a/b&X=1 "t")'), agent('![](shots/a.png)\n\nHere is the logo.'), agent('![](shots/a.png)\n\nHere is the logo.', false), agent('[](int a) { return a; }', false)], ['a.png', 'The shop is up.', 'Picture', 'shop.png', 'Here is the logo.', 'Here is the logo.', '[](int a) { return a; }'], 'a reply that is only a picture says which, and code with empty brackets keeps them');
  // one odd reply never holds the page up: only what a card can show is read
  for (const odd of ['-'.repeat(3000) + ' x', Array.from({ length: 20000 }, (_, i) => '- item ' + i).join('\n'), '*'.repeat(3000) + 'x', '| - '.repeat(3000) + 'x', '![](data:image/png;base64,' + 'A'.repeat(100000), ('*'.repeat(999) + '\n').repeat(3000)]) { const t = process.hrtime.bigint(); agent(odd); A.ok(Number(process.hrtime.bigint() - t) / 1e6 < 400, 'a reply of ' + odd.length + ' characters is read at once'); }
  const kept = { role: 'assistant', content: 'I checked both.\nTASK_QUESTION: Which headline do you want? || Bigger files | Search, rebuilt' };
  A.eq([reads(kept, true), reads({ ...kept, content: kept.content.split('\n')[1] })], ['I checked both. Which headline do you want? Bigger files · Search, rebuilt', 'Which headline do you want?'], 'an unanswered question reads as its words');
  A.eq(reads({ role: 'assistant', content: 'On it.\n[steering] make it blue\nBlue now. ![shot](a.png)' }, true), 'On it. Blue now. shot', 'a direction sent during the run is not the agent speaking');
  A.eq(reads({ role: 'user', content: 'What does [steering] do?' }, true), 'You: What does [steering] do?', 'the Commander\'s own words stay as typed');
}
{
  // A failed chat wears the word on its card, so its text is the agent's own when it said something about it.
  const STRIP = read('app/contextstrip.js'), say = m => vm.runInNewContext(functionSourceIn(STRIP, 'card') + '\ncard', { reply: () => m.reply, snapshot: () => ({ files: [], ...m }), past: () => ({ goal: '', roots: new Map() }), visual: () => false, leaf: f => f, facts: new Map(), App: { railExcerpt() {} } })({}, []).said;
  A.eq([say({ status: 'last run failed', failed: true, reply: 'Sign in again.' }), say({ status: 'last run failed', failed: true, reply: '' }), say({ status: 'Reading', reply: 'old' })], ['Sign in again.', 'last run failed', 'Reading'], 'the reply of a failed run, else that it failed');
  const card = (m, worded) => vm.runInNewContext(functionSourceIn(STRIP, 'card') + '\ncard', { reply: () => m.reply, snapshot: () => ({ files: [], ...m }), past: () => ({ goal: '', roots: new Map() }), visual: () => false, leaf: f => f, facts: new Map(), App: { railExcerpt() {} } })({}, [], worded).said;
  A.eq(card({ status: 'last run failed', failed: true, reply: 'Sign in again.' }, false), 'last run failed', 'where the word has no place on the card, the text says it');
  A.eq(card({ status: 'Which one?', waiting: 'Which one?', failed: true, reply: 'old' }), 'Which one?', 'a question outranks the reply of the run before it');
  A.eq(['routine', 'failed', 'question', 'approval'].map(kind => card({ status: 'schedule "Mail" failed', waiting: 'schedule "Mail" failed', attn: { kind }, failed: true, reply: 'Sign in again.' })), ['Sign in again.', 'Sign in again.', 'schedule "Mail" failed', 'schedule "Mail" failed'], 'a schedule that failed says why, not a second time that it did; what is asked comes first');
  A.ok(/const worded=!shelf && !matchMedia\('\(hover: none\)'\)\.matches;/.test(functionSourceIn(RAIL, 'dress')) && /ContextStrip\.card\(w,d\.needs \|\| \[\],worded\)/.test(functionSourceIn(RAIL, 'dress')), 'the shelf and a touch screen are such places');
  A.ok(/left\.classList\.toggle\('cf-shelf',shelf\)/.test(RAIL) && /#left:not\(\.cf-shelf\) & > \.ws-dot\.failed ~ \.ws-meta/.test(read('css/crew-wide.css')), 'on the shelf the word is Archived or Shipped');
  A.ok(/\.ws-dot\.failed ~ \.ws-meta \{[^}]*content: 'Failed'/.test(read('css/crew-wide.css')), 'and the card says Failed');
}
{
  // The tip of an edge: beside its grip, never while it is pulled, and not again for the hand that just pressed it.
  const nodes = {}, on = {}, timers = [];
  const el = (id, kids) => { const n = { id, attrs: { 'data-tip': 'Drag wider' }, isConnected: true, style: { setProperty() {} }, classList: { add() {}, remove() {}, toggle() {} }, hidden: false, hasAttribute: k => k in n.attrs, getAttribute: k => (k in n.attrs ? n.attrs[k] : null), setAttribute(k, v) { n.attrs[k] = v; }, removeAttribute(k) { delete n.attrs[k]; },
    closest: s => (s.includes('data-tip]') ? n : null), contains: x => x === n || x === n.grip, querySelector: () => n.grip || null, matches: () => true, getBoundingClientRect: () => n.box, ...kids }; return n; };
  const card = el('tip', { box: { left: 0, top: 0, width: 280, height: 50 } });
  const grip = { getBoundingClientRect: () => ({ left: 400, top: 480, width: 16, height: 88 }) }, seam = el('seam', { box: { left: 400, top: 84, width: 12, height: 880 }, grip });
  const doc = { body: { style: {}, appendChild() {} }, createElement: () => card, addEventListener: (t, f) => (on[t] ||= []).push(f) };
  const Tip = vm.runInNewContext(read('app/tooltip.js') + '\n;Tooltip', { window: { innerWidth: 1920, innerHeight: 1032, addEventListener() {} }, setTimeout: f => timers.push(f), clearTimeout: () => { timers.length = 0; } });
  Tip.init(doc);
  const send = (t, e = {}) => { (on[t] || []).forEach(f => f({ target: seam, buttons: 0, ...e })); timers.splice(0).forEach(f => f()); return card.hidden ? '' : card.style.top; };
  A.eq(send('pointerover'), '421px', 'the tip stands above the grip, not above a seam as tall as the window');
  A.eq([send('pointerdown'), send('focusin'), send('pointerover', { buttons: 1 }), send('pointerover')], ['', '', '', ''], 'pressed, pulled and let go, the edge has nothing to explain');
  send('pointerout', { relatedTarget: null });
  A.eq(send('pointerover'), '421px', 'the next visit does');
}

/* ---- the window it replaced is gone, and the page wires the new sheet ---- */
const HTML = read('index.html');
A.ok(!fs.existsSync(path.join(__dirname, '../frontend/app/crewbench.js')) && !/crewbench/.test(HTML), 'the Session Overview window is gone');
A.ok(HTML.indexOf('css/crew-metal.css') > 0 && HTML.indexOf('css/crew-wide.css') > HTML.indexOf('css/crew-metal.css'), 'the wide layout is styled after the panel\'s own look');
{ // the hover tip: gone where the row says it all, kept where it is the only place that does
  const row = (cut, cf, tip = 'Name — what it is about') => ({ dataset: { cf, tip }, hasAttribute: () => false, closest(q) { return q === '.ws-row' ? this : 'stack'; }, querySelector: () => ({ textContent: 'Name', scrollHeight: cut ? 60 : 20, clientHeight: 20, scrollWidth: 9, clientWidth: 9 }), toggleAttribute(n, on) { this.quiet = on; } });
  const quiet = (size, r, mode = '') => { vm.runInNewContext(functionSourceIn(RAIL, 'quietTip') + '\nquietTip', { size, mode, $: () => 'stack', stack: 'stack' })({ target: r }); return r.quiet; };
  A.eq(['', 'mid', 'wide'].map(size => [quiet(size, row(false)), quiet(size, row(true)), quiet(size, row(false, 'activity'))]), [[false, false, false], [true, false, false], [true, false, true]], 'names keep it; a reply or a card only for a name that is cut; a one-line job at the replies keeps what it is about');
  A.eq([quiet('mid', row(false, 'activity', 'Name')), quiet('mid', row(true, 'activity', 'Name'))], [true, false], 'and has none when it would only say its name again');
  A.eq(quiet('wide', row(false), 'find'), false, 'a list that is being searched keeps it');
  A.ok(RAIL.includes("for(const kind of ['pointerover','focusin']) stack.addEventListener(kind,quietTip);"), 'asked on the list itself, before the page draws the tip, for the pointer and the keyboard');
}
{ // the seam: its tip and its grip
  const SEAM = read('app/leftrail.js');
  A.ok(/id="crew-resizer"[\s\S]{0,400}?col-resizer-grip[^>]*data-tip-host/.test(read('index.html')), 'the tip of the seam stands at its grip');
  A.eq([/at === seam\) \{ seam\.classList\.add\('crew-hand'\); seam\.focus\(/.test(SEAM), (SEAM.match(/classList\.remove\('crew-hand'\)/g) || []).length], [true, 2], 'a grip the hand let go rests, and lights for the keyboard');
  A.ok(/grid-template-columns: calc\(var\(--crew-w, 232px\) \* var\(--cz\)\) minmax\(0,1fr\)/.test(read('css/app.css')), 'a covered station takes no room at all');
}
{ // each extra part of a card takes one line from the reply: the text never runs into the key, the check or the runs under it
  const css = read('css/crew-wide.css'), part = /--said-lines: calc\(5((?: - var\(--took-\w+,0\))+)\)/.exec(css)[1].match(/--took-\w+/g);
  A.eq(part, ['--took-who', '--took-runs', '--took-check', '--took-key'], 'four parts can stand beside the words of a card');
  A.eq(part.map(v => new RegExp('&:has\\(> \\.([\\w-]+)\\) \\{ ' + v + ': 1; \\}').exec(css)?.[1]), ['ws-agent-group', 'ws-runs', 'cf-note', 'cf-go'], 'each is counted by what is really on the card');
  A.eq(css.match(/-webkit-line-clamp: var\(--said-lines\)/g).length, 2, 'for a chat and for a job alike');
}
const CSS = read('css/crew-wide.css').replace(/\/\*[\s\S]*?\*\//g, '');
A.ok(![...CSS.matchAll(/font(?:-size)?:\s*(\d+(?:\.\d+)?)px/g)].some(m => Number(m[1]) < 16), 'nothing on a card reads under 16 px');
A.ok(!/dashed|dotted|animation/.test(CSS), 'no dashed edge and nothing that moves by itself');
A.report('crew-wide');
