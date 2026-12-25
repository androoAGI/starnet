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
A.ok(/if\(document\.querySelector\('\.ws-rename:not\(\[readonly\]\)'\)\) return;/.test(readFrontendFile('app/crewrail.js')), 'the crew list around the rows waits for the same field');
A.report('rename-under-redraw');
