/* APPS › the list is drawn anew under the key that was pressed: where the keyboard goes then (0.17.0).
   Deleting the last app left it on nothing, and Escape no longer closed the window.
   And the message of the form: "Give it a name." stood on while the name was typed, under a chosen example and over the list. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', f), 'utf8');
const apps = read('apps.js');

const doc = { activeElement: null };
const key = name => ({ name, attrs: {}, hidden: false, focus() { doc.activeElement = this; }, setAttribute(k, v) { this.attrs[k] = v; } });
function row(id, open) {
  const parts = { '.app-row-name': key(id + ' open'), '.app-manage': key(id + ' manage'), '.app-actions': key(id + ' actions'), delete: key(id + ' delete') };
  parts['.app-actions'].hidden = !open;
  return { dataset: { app: id }, parts, querySelector: q => parts[q] || null, contains: e => Object.values(parts).includes(e) };
}
const name = key('new app name');
const list = { rows: [], querySelectorAll() { return this.rows; }, closest: () => ({ querySelector: () => name }) };
const keepPlace = new Function('listEl', 'document', A.fnBody(apps, 'function keepPlace(') + '\nreturn keepPlace;')(list, doc);
const redraw = (from, press, to) => { list.rows = from; doc.activeElement = press; const back = keepPlace(); list.rows = to; doc.activeElement = null; if (back) back(); return doc.activeElement && doc.activeElement.name; };

let a = row('a', true), b = row('b');
A.eq(redraw([a, b], a.parts.delete, [row('b')]), 'b open', 'after a delete the keyboard is on the app that took its place');
a = row('a'); b = row('b', true);
A.eq(redraw([a, b], b.parts.delete, [row('a')]), 'a open', 'after the last row is deleted, on the one above');
a = row('a', true);
A.eq(redraw([a], a.parts.delete, []), 'new app name', 'after the last app is deleted, in the form that took the list’s place: Escape closes the window again');
a = row('a', true); const again = row('a');
A.eq(redraw([a, b], a.parts['.app-manage'], [again, row('b')]), 'a manage', 'a rename or another change keeps the same app');
A.ok(again.parts['.app-actions'].hidden === false && again.parts['.app-manage'].attrs['aria-expanded'] === 'true', 'with its Manage keys still open');
doc.activeElement = key('somewhere else'); list.rows = [row('a')];
A.eq(keepPlace(), null, 'a keyboard that is elsewhere is never pulled into the list');
A.ok(/const back = keepPlace\(\);\s*showView\(\);/.test(A.fnBody(apps, 'function rerenderList(')) && /if \(back\) back\(\);/.test(A.fnBody(apps, 'function rerenderList(')), 'the list asks before it is drawn and answers after');
A.ok(/setAttribute\('aria-label', 'Close ' \+ plainTitle\(name\)\)/.test(A.fnBody(read('pluginhost.js'), 'function renameApp(')), 'a renamed app’s window closes under its new name');

/* the real window in the small DOM */
(async () => {
  const { page, event } = require('./helpers/page-dom.js'), p = page('<div id="win"></div>'), document = p.document || p, win = document.querySelector('#win');
  document.readyState = 'complete';
  let build = null;
  const tick = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setTimeout(r, 0)); };
  const box = require('vm').createContext({ console, document, setTimeout, clearTimeout, setInterval() {}, clearInterval() {}, localStorage: { getItem: () => null, setItem() {} },
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true, routinesOn: true, apps: [{ id: 'tides', name: 'Tides', builtAt: 1 }] }) }),
    U: { esc: s => String(s).replace(/[&<>"]/g, '') }, ArmConfirm: { wire() {} }, StationUI: { h: {}, registerWindow: (k, t, fn) => { build = fn; } } });
  require('vm').runInContext(apps, box);
  build(win); await tick();
  const q = s => win.querySelector(s), said = () => q('.apps-msg').textContent, press = s => q(s).click();
  const refuse = async () => { if (q('.apps-new').hidden) press('[data-app-new]'); q('#app-name').value = ''; q('.apps-new').dispatchEvent(event('submit')); await tick(); return said(); };
  A.eq(await refuse(), 'Give it a name.', 'BUILD APP without a name says so');
  q('#app-name').value = 'T'; q('#app-name').dispatchEvent(event('input'));
  A.eq(said(), '', 'and it goes with the first letter');
  await refuse(); press('.apps-chip');
  A.eq([said(), !!q('#app-name').value], ['', true], 'and when an example fills the form');
  await refuse(); press('[data-app-new]');
  A.eq([said(), q('.apps-new').hidden], ['', true], 'and it does not follow to the list');
  A.report('apps-list-focus.test');
})().catch(e => { console.error(e); process.exit(1); });
