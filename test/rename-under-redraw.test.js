/* node test/rename-under-redraw.test.js: a chat's name being typed survives a redraw of the crew list (12-25).

   The group list is read every 4 s and the list drawn again when something in it moved. The row under the typing hand went with it, the
   browser said "blur" as the field left the page, and the half-typed name was saved. Runs app.js's own functions over a page; the redraw
   takes the focused field away the way a browser does. */
'use strict';
const A = require('./_assert.js');
const Dom = require('./helpers/page-dom.js');
const { readFrontendFile } = require('./helpers/frontend-source.js');
const { functionSourceIn } = require('./helpers/source.js');

const app = readFrontendFile('app/app.js');
function page() {
  const { document } = Dom.page('<ul id="workstreams"></ul><button id="other"></button>'), list = document.getElementById('workstreams');
  // the two things of a real text field the small DOM leaves out
  const make = document.createElement.bind(document); document.createElement = tag => { const e = make(tag); if (tag === 'input') { e.select = () => {}; Object.defineProperty(e, 'readOnly', { get: () => e.hasAttribute('readonly'), set: on => { if (on) e.setAttribute('readonly', ''); else e.removeAttribute('readonly'); } }); } return e; };
  const chats = [{ id: 'w1', title: 'Menu' }, { id: 'w2', title: 'Flyer' }], DRAWS = new Error('past the guard'), seen = { draws: 0, saves: 0 };
  const paint = () => {
    seen.draws++;
    const f = document.activeElement; if (f && list.contains(f) && f.className === 'ws-rename') f.dispatchEvent(Dom.event('blur'));
    list.innerHTML = chats.map(w => '<li class="ws-row" data-id="' + w.id + '"><span class="ws-title">' + w.title + '</span></li>').join('');
  };
  const Workstreams = { activeId: () => { if (seen.drawing) throw DRAWS; return 'w0'; }, generalId: () => 'w0', get: id => chats.find(w => w.id === id), titleOf: w => w.title, active: () => null, rename: (id, v) => { const w = chats.find(x => x.id === id), moved = w.title !== v; w.title = v; return moved; } };
  const rail = new Function('document', 'window', 'el', 'Workstreams', 'SFX', 'persist', 'DRAWS', 'paint', 'seen', `
    ${functionSourceIn(app, 'renderRail').replace('function renderRail', 'function drawRail')}
    function renderRail() { seen.drawing = true; try { drawRail(); } catch (e) { if (e !== DRAWS) throw e; seen.drawing = false; paint(); } seen.drawing = false; }
    const chatRow = () => null;
    ${functionSourceIn(app, 'beginRenameRow')}
    return { renderRail, beginRenameRow };`)(document, {}, id => document.getElementById(id), Workstreams, { click() {} }, () => { seen.saves++; }, DRAWS, paint, seen);
  rail.renderRail();
  const field = () => list.querySelector('.ws-rename'), press = key => field().dispatchEvent(Dom.event('keydown', { key }));
  return { document, list, chats, rail, seen, field, press, shown: () => [...list.querySelectorAll('.ws-title')].map(e => e.textContent), rename: id => rail.beginRenameRow(id), type: text => { field().value = text; } };
}

{
  const p = page(); p.rename('w1'); p.type('Win'); const box = p.field(), draws = p.seen.draws;
  p.chats[1].title = 'Poster'; p.rail.renderRail(); p.rail.renderRail();
  A.eq([p.field() === box, box.isConnected, box.value, p.document.activeElement === box], [true, true, 'Win', true], 'the field, what was typed and the keyboard stay');
  A.eq([p.chats[0].title, p.seen.saves, p.seen.draws - draws], ['Menu', 0, 0], 'nothing was saved, and the list waits');
  p.type('Winter recipes'); p.press('Enter');
  A.eq([p.chats[0].title, p.seen.saves, p.shown()], ['Winter recipes', 1, ['Winter recipes', 'Poster']], 'Enter saves the whole name, and what arrived meanwhile is there');
}
{
  const p = page(); p.rename('w1'); p.type('Win'); p.chats[0].title = 'Autumn'; p.rail.renderRail(); p.press('Escape');
  A.eq([p.shown(), p.seen.saves], [['Autumn', 'Flyer'], 0], 'Escape keeps the name the chat has by now');
}
{
  const p = page(); p.rename('w1'); p.type('Win'); p.field().dispatchEvent(Dom.event('blur'));
  A.eq([p.shown(), !p.field()], [['Win', 'Flyer'], true], 'a click elsewhere saves what stands there, as before');
}
{
  const p = page(); p.rename('w1'); p.chats[0].title = 'Autumn'; p.rail.renderRail(); p.field().dispatchEvent(Dom.event('blur'));
  A.eq(p.shown(), ['Autumn', 'Flyer'], 'nothing typed: leaving the field does not put the old name back');
}
{
  // the row can be folded away while its menu is open: its field then never gets the keyboard, and never says it lost it
  const p = page(), make = p.document.createElement; p.document.createElement = tag => { const e = make(tag); if (tag === 'input') e.focus = () => {}; return e; };
  p.rename('w1'); p.chats[1].title = 'Poster'; p.rail.renderRail();
  A.eq([p.shown(), p.seen.saves], [['Menu', 'Poster'], 0], 'the list is not held by a field nobody can type in');
}
/* THE TEXT OF A TASK (12-25): a card not started yet opens its text with one click. What was rewritten was thrown away when the box was left,
   and the redraw took the START key from under the press that left it. */
const ui = readFrontendFile('app/stationui.js');
function board() {
  const { document } = Dom.page('<div class="kb-card"><div class="kb-title">Write the menu</div><button class="go">START</button></div>');
  const make = document.createElement.bind(document); document.createElement = tag => { const e = make(tag); if (tag === 'textarea') { e.select = () => {}; e.setSelectionRange = () => {}; } return e; };
  const task = { id: 't1', title: 'Write the menu', taskText: 'Write the menu', history: [] }, seen = { syncs: 0, sent: [], later: [] };
  const W = { TASK_MAX: 60, get: () => task, hasUserTurn: () => false, editTask: (id, t) => { task.taskText = task.title = t; return true; }, rename: () => true, switch() {} };
  const api = new Function('document', 'WS', 'persistWS', 'sync', 'setTimeout', 'App', 'Chat', 'workConversation', 'present', 'notify', 'sfx', 'let kbRenaming = null;\n' + functionSourceIn(ui, 'beginCardRename') + '\n' + functionSourceIn(ui, 'assignTask') + '\nreturn { beginCardRename, assignTask, held: () => !!kbRenaming };')(
    document, () => W, () => {}, () => { seen.syncs++; }, fn => { seen.later.push(fn); }, { openWorkstream() {} }, { send: t => seen.sent.push(t) }, () => {}, [], () => {}, () => {});
  const card = document.querySelector('.kb-card'), box = () => card.querySelector('.kb-rename'); api.beginCardRename(card, 't1');
  return { task, seen, api, card, box, leave: t => { if (t != null) box().value = t; box().dispatchEvent(Dom.event('blur')); }, press: key => box().dispatchEvent(Dom.event('keydown', { key })) };
}
{
  const b = board(); b.box().dataset.dirty = '1'; const box = b.box(); b.leave('Write the winter menu');
  A.eq([box.dataset.dirty, box.readOnly], [undefined, true], 'and is no unsaved work any more: TASKS closes without a warning');
  A.eq([b.task.taskText, b.api.held(), !!b.box(), b.seen.syncs], ['Write the winter menu', false, true, 0], 'leaving the box keeps the text, and nothing moves under the press');
  b.api.assignTask('t1', b.card); A.eq(b.seen.sent, ['Write the winter menu'], 'START sends what was just written');
  b.seen.later.forEach(fn => fn()); A.eq(b.seen.syncs, 1, 'the board is drawn right after');
}
{
  const b = board(); b.leave('x'.repeat(61));
  A.eq([b.task.taskText, !!b.box(), b.api.held()], ['Write the menu', true, true], 'a text that is too long stays in its box, which says so');
  b.api.assignTask('t1', b.card); A.eq(b.seen.sent, [], 'and START does not send the old one');
}
A.ok(/if \(!editing\) inp\.maxLength = 80;/.test(ui) && /const live = kbLive; kbRenaming = null;/.test(ui), 'a name cannot get too long for its box, and a new draw of the board is never held by an old one');
for (const [what, go] of [['Escape', b => { b.box().value = 'Other'; b.press('Escape'); }], ['an emptied box', b => b.leave('  ')], ['an untouched box', b => b.leave()]]) {
  const b = board(); go(b); b.seen.later.forEach(fn => fn()); A.eq([b.task.taskText, b.api.held(), b.seen.syncs], ['Write the menu', false, 1], what + ' keeps the task as it was');
}
A.ok(/if\(document\.querySelector\('\.ws-rename:not\(\[readonly\]\)'\)\) return;/.test(readFrontendFile('app/crewrail.js')), 'the crew list around the rows waits for the same field');
A.report('rename-under-redraw');
