/* node test/automation-door-front.test.js — AWAY WORK pressed on a CREW card while the Automation window is already open under it
   changed that window's page and left it behind CREW: the press looked like it did nothing (0.17 hold). A door brings it forward.
   The real windows/automation.js runs; StationUI's openTerm does what it does for a window that is already open: nothing to its place. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs'), path = require('path'), vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'frontend/app/windows/automation.js'), 'utf8');
function station(draftOpen) {
  let top = 50, focused = null;
  const crew = { style: { zIndex: '50' } }, win = { style: { zIndex: '40' }, focus() { focused = win; }, querySelector: () => null, querySelectorAll: () => [] };
  const window = {}, went = [];
  vm.runInNewContext(src, { window, console, setTimeout, clearTimeout, MutationObserver: class { observe() {} disconnect() {} },
    U: { zTop: () => ++top }, document: { querySelector: s => (/^\.automation-win(?:$|\s)/.test(s) ? (/ /.test(s) ? null : win) : null) },
    StationUI: { registerWindow() {}, openTerm: (k, s) => { went.push(k + '/' + s); }, h: { rerender: k => went.push('paint ' + k), resumeDraft: () => draftOpen === true, esc: String, consoleSection: {} } } });
  return { door: window.AutomationWindow, front: () => Number(win.style.zIndex) > Number(crew.style.zIndex), focused: () => focused === win, went };
}
{
  const s = station(); s.door.openAway('agent');
  A.eq(s.went, ['automation/away', 'paint automation'], 'AWAY WORK opens its page');
  A.ok(s.front() && s.focused(), 'and the window comes in front of CREW, with the keyboard');
}
{
  const s = station(); s.door.openDraft({ prompt: 'x' });
  A.ok(s.front(), 'a proposed schedule opens in front too');
}
{
  const s = station(true); s.door.openAway('agent');
  A.eq([s.went, s.front()], [[], false], 'a form with unsaved words is asked about first, as before');
}
A.report('automation-door-front.test');
