/* test/held-key.test.js: a held key is ONE press (0.17 release hold, review OV9).

   In Build a held Delete asked "press Delete again" and its own automatic repeats said yes: the room, its furniture and its links were
   gone in half a second. The same with Backspace, with Ctrl+X, with a dock that a schedule starts, and a held Escape went through every
   layer and left Build. Outside Build the browser clicks a focused key again for every repeat of a held Enter, so every "SURE?" in the
   app answered itself. And Ctrl+0 (text size) was also Build's key 0.
   Driven for real: build.js's own onKey with the live floor model, and armconfirm.js on a small page that treats keys as a browser does. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const APP = path.join(__dirname, '..', 'frontend', 'app');
const WM = require(path.join(APP, 'worldmodel.js'));
const P = require(path.join(APP, 'pipeline.js'));
const Workstation = require(path.join(APP, 'workstation.js'));
const src = fs.readFileSync(path.join(APP, 'build.js'), 'utf8');
const between = (start, end) => {
  const i = src.indexOf(start), j = src.indexOf(end, i);
  if (i < 0 || j < 0) throw new Error('build.js seam moved: ' + start + ' … ' + end);
  return src.slice(i, j);
};

/* ---------- 1. Build: the real keys on a real floor ---------- */
const CODE = between('const cutArmFor = ', 'function duplicateSelected(ev)')
  + between('function doDeleteRoom(', 'function openDoorPicker(')
  + between('const selectionIds = ', 'function setSelection(')
  + between('function cutLinksOf(', 'function duplicateGroup(')
  + between('function wholeLineOf(', 'function selectWholeLine(')
  + between('function clipOfSelection()', 'function duplicateClip(')
  + ['CONNECT_TYPES', 'WORKSTATION_TYPES', 'JUNCTION_TAG_TYPES'].map(n => between('const ' + n + ' = {', '};') + '};\n').join('')
  + between('function deleteSelectedRoom(', 'function nudgeRoom(')
  + between('const HOTBAR = [', '];') + '];\n'
  + between('const ESC_EXIT_WINDOW_MS = ', 'function onKeyUp(ev)');

function floor({ scheduled = false, card = false } = {}) {
  const s = WM.create(); s.projectGeometry();
  for (const y of [0, 14]) A.ok(s.addRoom({ kind: 'hab', rect: { x1: 30, y1: y, x2: 70, y2: y + 12 } }).ok, 'rig: a room');
  const room = s.rooms().find(r => r.rects.some(q => q.x1 === 30 && q.y1 === 14)).id;
  const line = y => {
    const ids = ['intake', 'bay', 'outbox'].map((t, i) => s.addProp({ t, x: [32, 42, 56][i], y, w: 2, h: 2, block: true }).id);
    for (let i = 1; i < 3; i++) A.ok(s.connectBelt(ids[i - 1], ids[i]).ok, 'rig: a belt');
    return ids;
  };
  const a = line(4), b = line(18);
  if (!scheduled) A.ok(s.setSendTo(a[2], b[0]).ok, 'rig: the line above sends its work to the one in the room');
  const cron = { jobs: scheduled ? [{ id: 'daily', dockId: b[0], state: 'scheduled' }] : [] };
  const f = { s, said: [], left: 0, tools: [], moved: 0, clock: 1000 };
  const none = () => {};
  const ctx = {
    Array, Math, String, Set, Map, Object, JSON, console,
    station: s, WorldModel: WM, Pipeline: P, Workstation: { schedules: ids => Workstation.schedules(ids, cron) }, performance: { now: () => f.clock },
    selectedRoomId: null, selectedPropId: null, groupIds: [], selBelts: null, roomDelArmedAt: 0, sendCutArm: null,
    tool: 'select', buildGroup: 'props', drag: null, dragPid: null, lastCopy: null, hand: null, touchArm: null, dropPick: null, connectFrom: null,
    connectTo: null, dupe: null, HAND_PLAN_MODES: {}, hoverPropId: null, hoverHandle: -1, cv: null, spaceHeld: false, altHeld: false,
    cardTop: () => card, cardClose() { card = false; }, WorkflowPanel: { isOpen: () => false }, root: { querySelector: () => null, querySelectorAll: () => [] },
    lineOfProp: () => null, lineNameOf: () => null, keepsHalls: fn => fn(), beltSel: () => null, linkedFloor: () => true, isWorkflowType: () => true,
    linksMemoed: () => s.links(), propRect: p => p, agentHere: () => false, canTurn: () => false, orientEv: () => ({}),
    setSelection(ids) { ctx.selectedPropId = ids[0] || null; }, selectTool(t) { f.tools.push(t); ctx.tool = t; ctx.selectedPropId = null; ctx.groupIds = []; ctx.selectedRoomId = null; },
    toggleHand(t) { f.tools.push('hand ' + t); }, toggleBelt() { f.tools.push('belt'); }, pipette() { f.tools.push('pick up'); }, focusPropSearch() { f.tools.push('search'); },
    fitCamera() { f.tools.push('fit'); }, turnUnderCursor() { f.tools.push('turn'); }, flipUnderCursor() { f.tools.push('flip'); }, duplicateSelected() { f.tools.push('duplicate'); },
    nudgeSelected() { f.moved++; }, pressMovesSelection: () => false, dropPickOff: none, floatHistory: none,
    flashTip: (ev, m) => f.said.push(String(m)), showTip: m => f.said.push(String(m)), hideTip: none, tipTimer: 0, setTimeout: () => 0, clearTimeout: none, close() { f.left++; },
    pushFlash: none, vanishProp: none, flashUndo: none, feedback: none, sfx: none, sfxVanish: none, renderSelection: none, setHint: none, setCursor: none, cursorFor: none
  };
  vm.createContext(ctx); vm.runInContext(CODE, ctx);
  f.ctx = ctx; f.room = room; f.dock = b[0]; f.line = b;
  f.at = () => ({ room: !!s.roomById(room), pieces: b.filter(id => s.propById(id)).length, sends: s.propById(a[2]).sendTo === b[0] });
  f.key = (key, o) => { const e = Object.assign({ key, target: { tagName: 'CANVAS' }, repeat: false, stopped: false, preventDefault() { e.stopped = true; } }, o); ctx.onKey(e); return e; };
  // a real hold: the press, half a second, then a repeat every 50 ms
  f.hold = (key, o, repeats = 20) => { f.key(key, o); f.clock += 500; const all = []; for (let i = 0; i < repeats; i++) { all.push(f.key(key, Object.assign({ repeat: true }, o))); f.clock += 50; } return all; };
  f.tap = (key, o) => { f.key(key, o); f.clock += 120; };
  return f;
}
const whole = { room: true, pieces: 3, sends: true };

for (const key of ['Delete', 'Backspace']) {
  const f = floor(); f.ctx.selectedRoomId = f.room;
  f.hold(key);
  A.eq(f.at(), whole, 'a held ' + key + ' on a room: the room, its pieces and the SEND TO into it still stand');
  A.eq(f.said.length, 1, '…it asked once');
  A.ok(/press Delete again to delete/.test(f.said[0]), '…and the question is there: ' + f.said[0]);
  f.clock += 200; f.tap(key);
  A.ok(/THIS CUTS 1 SEND TO/.test(f.said[1]), 'a new press answers it, and the second question (the SEND TO) is asked');
  f.hold(key);
  A.eq(f.at(), { room: false, pieces: 0, sends: false }, '…and the press after that deletes');
  A.ok(f.s.undo().ok, 'one Undo');
  A.eq(f.at(), whole, '…brings back the room, its pieces and the link');
}
{
  const f = floor(); f.ctx.selectedRoomId = f.room;
  f.tap('Delete'); f.tap('Delete'); f.tap('Delete');
  A.eq(f.at().room, false, 'three quick separate presses delete the room as before');
}
for (const [name, key, o] of [['Delete', 'Delete', {}], ['Backspace', 'Backspace', {}], ['Ctrl+X', 'x', { ctrlKey: true }], ['Cmd+X', 'x', { metaKey: true }]]) for (const scheduled of [true, false]) {
  const what = scheduled ? 'a dock a schedule starts' : 'an INBOX a SEND TO points at';
  const f = floor({ scheduled }); f.ctx.selectedPropId = f.dock;
  const repeats = f.hold(key, o);
  A.ok(!!f.s.propById(f.dock), 'a held ' + name + ' on ' + what + ': it still stands');
  A.eq(f.said.length, 1, '…asked once: ' + f.said[0]);
  A.ok(scheduled ? /schedule may start elsewhere/.test(f.said[0]) : /THIS CUTS 1 SEND TO/.test(f.said[0]), '…with its own warning');
  A.ok(repeats.every(e => e.stopped), '…and the browser does nothing with the repeats either');
  f.key(key, o);
  A.ok(!f.s.propById(f.dock), 'a second press of ' + name + ' takes it');
  A.ok(f.s.undo().ok && !!f.s.propById(f.dock), '…and Undo puts it back');
}
{
  const f = floor({ scheduled: true }); f.ctx.selectedPropId = f.dock;
  f.key('Delete'); f.key('Escape'); A.eq(f.ctx.selectedPropId, null, 'Escape after the warning lets the piece go');
  f.ctx.selectedPropId = f.dock; f.key('Delete');
  A.ok(!!f.s.propById(f.dock) && f.said.length === 2, 'Escape was a no: picking the same piece again and pressing Delete once asks again');
  f.key('Delete'); A.ok(!f.s.propById(f.dock), '…and the second press takes it');
}
{
  const f = floor({ card: true }); f.ctx.selectedRoomId = f.room;
  f.hold('Escape');
  A.eq([f.ctx.cardTop(), f.ctx.selectedRoomId, f.left], [false, f.room, 0], 'a held Escape closes the card and nothing under it');
  f.tap('Escape'); A.eq([f.ctx.selectedRoomId, f.left], [null, 0], 'the next Escape lets the room go');
  f.hold('Escape'); A.eq(f.left, 0, 'held on an empty floor it asks (PRESS ESC AGAIN) and stays');
  A.ok(/PRESS ESC AGAIN TO SAVE & EXIT/.test(f.said[f.said.length - 1]), '…' + f.said[f.said.length - 1]);
  f.tap('Escape'); A.eq(f.left, 1, 'and one more press leaves');
}
{
  const f = floor();
  for (const k of ['q', 'b', '/', 'm', 'r', 'f', '3']) f.hold(k);
  A.eq(f.tools, ['pick up', 'belt', 'search', 'flip', 'turn', 'fit', 'paint'], 'a held tool key picks its tool once, never on and off');
  const g = floor(); g.ctx.buildGroup = 'workflow'; g.hold('2');
  A.eq(g.tools.length, 1, 'the conveyor pieces on 1 to 8 too: ' + g.tools);
  const h = floor(); h.ctx.selectedPropId = h.dock; h.hold('d', { ctrlKey: true });
  A.eq(h.tools, ['duplicate'], 'a held Ctrl+D makes one copy');
}
{
  const f = floor(); f.ctx.selectedPropId = f.dock;
  f.hold('ArrowRight', {}, 10); A.eq(f.moved, 11, 'a held arrow keeps moving the piece');
  let undone = 0; f.s.undo = () => { undone++; return { ok: true }; };
  f.hold('z', { ctrlKey: true }, 10); A.eq(undone, 11, 'a held Ctrl+Z keeps undoing');
}
for (const mod of ['ctrlKey', 'metaKey', 'altKey']) {
  const f = floor(); f.ctx.selectedPropId = f.dock;
  for (const k of ['0', '3', '5', '7', '9', 'f', 'q', 'r', 'm', 'b', '/']) f.key(k, { [mod]: true });
  A.eq([f.tools, f.ctx.selectedPropId, f.ctx.tool], [[], f.dock, 'select'], mod + ' with a tool\'s key is no tool: nothing is picked, turned or let go');
  A.ok(f.key('r', { [mod]: true }).stopped, '…and Ctrl+R does not reload the page under an edit');
  const g = floor(); g.key('0'); g.key('5');
  A.eq(g.tools, ['select', 'reclaim'], 'the plain digits still pick');
}
for (const target of [{ tagName: 'INPUT' }, { tagName: 'TEXTAREA' }, { tagName: 'SELECT' }, { tagName: 'DIV', isContentEditable: true }]) {
  const f = floor(); f.ctx.selectedRoomId = f.room;
  const all = [f.key('Delete', { target }), ...f.hold('Backspace', { target }), ...f.hold('5', { target })];
  A.ok(all.every(e => !e.stopped) && !f.said.length && !f.tools.length, 'typing in a field in Build is untouched: ' + (target.isContentEditable ? 'an editable box' : target.tagName));
}

/* ---------- 2. everywhere else: a page that treats keys as a browser does ---------- */
function page() {
  const win = [], sandbox = { module: undefined, setTimeout: () => 1, clearTimeout() {}, console };
  sandbox.window = { addEventListener: (type, fn, cap) => { if (type === 'keydown' && cap === true) win.push(fn); } };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(APP, 'armconfirm.js'), 'utf8'), sandbox);
  const pg = { ArmConfirm: sandbox.ArmConfirm, focus: null };
  pg.el = (tag, attrs = {}) => {
    const on = { click: [], keydown: [] };
    return { tag, attrs, textContent: attrs.text || '', dataset: {}, isConnected: true, classList: { add() {}, remove() {} },
      // enough of matches() for a list of `tag`, `tag[attr]`, `[attr="x"]` and `[attr^="x"]`
      matches: sel => sel.split(',').map(x => /^\s*([a-z]*)(?:\[(\w+)(?:(\^?=)"([^"]*)")?\])?\s*$/.exec(x)).some(m => (!m[1] || m[1] === tag) && (!m[2] || (attrs[m[2]] !== undefined && (!m[3] || (m[3] === '=' ? attrs[m[2]] === m[4] : attrs[m[2]].startsWith(m[4])))))),
      addEventListener: (t, fn) => { (on[t] = on[t] || []).push(fn); }, removeEventListener() {}, on, click() { on.click.forEach(fn => fn({ preventDefault() {} })); } };
  };
  pg.key = (key, repeat) => {
    const t = pg.focus, e = { key, repeat: !!repeat, target: t, prevented: false, stopped: false, preventDefault() { e.prevented = true; }, stopPropagation() {}, stopImmediatePropagation() { e.stopped = true; } };
    for (const fn of win) { fn(e); if (e.stopped) break; }
    if (!e.stopped) for (const fn of t.on.keydown) fn(e);
    // the browser's own part: Enter on a focused button or link is a click, for every keydown that nobody stopped
    if (!e.prevented && key === 'Enter' && (t.tag === 'button' || t.tag === 'a')) t.click();
    return e;
  };
  pg.hold = key => { pg.key(key); for (let i = 0; i < 20; i++) pg.key(key, true); };
  return pg;
}
{
  const pg = page(), b = pg.el('button', { text: 'DELETE' }); let done = 0;
  pg.ArmConfirm.wire(b, { armedLabel: 'SURE?', onConfirm: () => { done++; } });
  pg.focus = b; pg.hold('Enter');
  A.eq([b.textContent, done], ['SURE?', 0], 'a held Enter on an ArmConfirm key asks and waits');
  pg.key('Enter'); A.eq([b.textContent, done], ['DELETE', 1], 'a second press confirms');
  pg.key('Enter'); pg.key('Enter'); A.eq(done, 2, 'two quick separate presses confirm');
}
{
  // a row menu that asks in its own way, and a first press that puts the keyboard on the answer
  const pg = page(), item = pg.el('button', { role: 'menuitem' }), yes = pg.el('button'), row = pg.el('li', { role: 'button' }); let armed = false, gone = 0, sure = 0;
  item.addEventListener('click', () => { if (armed) { gone++; return; } armed = true; });
  pg.focus = item; pg.hold('Enter'); A.eq([armed, gone], [true, 0], 'a menu\'s own Delete / Confirm delete is not answered by the hold that asked');
  pg.key('Enter'); A.eq(gone, 1, '…and is by the next press');
  yes.addEventListener('click', () => { sure++; });
  row.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pg.focus = yes; } });
  pg.focus = row; pg.hold('Enter'); A.eq([pg.focus === yes, sure], [true, 0], 'a hold that opens a question does not press its yes');
  let turns = 0; const fold = pg.el('div', { role: 'button' }); fold.addEventListener('keydown', e => { if (e.key === ' ') turns++; });
  pg.focus = fold; pg.hold(' '); A.eq(turns, 1, 'a row that listens to the key itself is pressed once');
}
{
  const pg = page(), seen = [];
  for (const [tag, attrs] of [['textarea', {}], ['input', { type: 'text' }], ['div', { tabindex: '0' }], ['div', { role: 'application' }]]) {
    const t = pg.el(tag, attrs); let n = 0; t.addEventListener('keydown', () => { n++; }); pg.focus = t;
    pg.hold('Enter'); pg.hold(' '); seen.push(n);
  }
  A.eq(seen, [42, 42, 42, 42], 'a text field, a list that scrolls and a web page an agent shows still get every repeat');
  const k = pg.el('button'); let arrows = 0; k.addEventListener('keydown', () => { arrows++; }); pg.focus = k; pg.hold('ArrowDown');
  A.eq(arrows, 21, 'and only Enter and Space are held back: an arrow on a key repeats');
}
{
  // Escape goes through layers: the draft's field, the window's UNSAVED question, the window, the one under it
  const pg = page(), said = []; let layer = 0;
  const win = pg.el('div'), box = pg.el('textarea');
  for (const t of [win, box]) t.addEventListener('keydown', e => { if (e.key === 'Escape') { said.push(['left the field', 'asks about the draft', 'DRAFT GONE'][layer++]); pg.focus = win; } });
  pg.focus = box; pg.hold('Escape'); A.eq(said, ['left the field'], 'a held Escape in a draft leaves the field and stops there');
  pg.hold('Escape'); A.eq(said.length, 2, 'held again it asks about the draft, and the same hold does not answer');
  pg.key('Escape'); A.eq(said[2], 'DRAFT GONE', 'the next press answers');
}
{
  const html = fs.readFileSync(path.join(APP, '..', 'index.html'), 'utf8');
  A.ok(html.includes('<script src="app/armconfirm.js"></script>'), 'the page loads it');
}
A.report('held-key.test');
