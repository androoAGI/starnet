/* node test/archived-line-keys.test.js: the line "1 archived" at the end of a chat list answers the keyboard (12-24).

   It was a list item with a click and nothing else: Tab went past it, so without a mouse an archived chat could only be found by searching
   for it. Runs app.js's own function over a page. */
'use strict';
const A = require('./_assert.js');
const Dom = require('./helpers/page-dom.js');
const { readFrontendFile } = require('./helpers/frontend-source.js');
const { functionSourceIn } = require('./helpers/source.js');

const app = readFrontendFile('app/app.js'), { document } = Dom.page('<ul id="workstreams"></ul>');
const list = document.getElementById('workstreams');
const rail = new Function('document', 'el', 'Workstreams', 'SFX', `let railShowArchived = false; const railAgentFilter = null, railHasAgent = () => true;
  ${functionSourceIn(app, 'updateArchivedToggle')}
  ${functionSourceIn(app, 'toggleArchived')}
  function renderRail() { el('workstreams').innerHTML = ''; updateArchivedToggle(); }
  renderRail(); return { shown: () => railShowArchived };`)(document, id => document.getElementById(id), { list: () => [{ archived: true }, { archived: false }] }, { click() {} });
const line = () => list.querySelector('.ws-arch-row'), press = key => { const ev = Dom.event('keydown', { key }); line().dispatchEvent(ev); return ev.defaultPrevented; };

A.eq([line().textContent, line().tabIndex, line().getAttribute('role')], ['1 archived', 0, 'button'], 'Tab stops at it, and it is named as something to press');
line().focus();
A.eq([press('Enter'), rail.shown(), line().textContent], [true, true, 'hide archived'], 'Enter shows the archived chats');
A.ok(document.activeElement === line(), 'and the keyboard is still on the line, drawn anew');
A.eq([press(' '), rail.shown(), line().textContent], [true, false, '1 archived'], 'the space bar puts them away again');
A.eq([press('a'), rail.shown()], [false, false], 'any other key is not its own');
A.report('archived-line-keys');
