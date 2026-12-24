'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const src = fs.readFileSync(require.resolve('../frontend/app/stationui.js'), 'utf8');
const start = src.indexOf('  function defaults() {');
const end = src.indexOf('  /* ---------- CUSTOM PHOSPHOR', start);
let fail = true, writes = 0;
const warnings = [];
const ctx = vm.createContext({ KEY: 'settings', window: {},
  localStorage: { getItem: () => null, setItem() { if (fail) throw new Error('quota'); writes++; } },
  notify: (...args) => warnings.push(args), clearTimeout() {}, setTimeout: () => 1 });
vm.runInContext(src.slice(start, end) + '\nthis.api = { save, flashSaved };', ctx);
const elm = { textContent: '', className: '', isConnected: true };
assert.equal(ctx.api.save(), false);
ctx.api.flashSaved(elm);
assert.match(elm.textContent, /Could not save/); assert.equal(elm.className, 'msg bad');
assert.equal(warnings.length, 1);
ctx.api.save(); assert.equal(warnings.length, 1, 'repeat write failures do not flood notifications');
ctx.api.flashSaved(elm, undefined, true); assert.equal(elm.textContent, '✓ saved', 'independent OS preference acknowledgement has its own truth');
fail = false; assert.equal(ctx.api.save(), true); ctx.api.flashSaved(elm);
assert.equal(writes, 1); assert.equal(elm.textContent, '✓ saved');

// Two windows on one storage (0.17.0 hold): a window opened earlier wrote its whole old copy over a setting changed in the other one.
{
  const disk = new Map();
  const open = () => { const c = vm.createContext({ KEY: 'settings', window: {}, notify() {}, clearTimeout() {}, setTimeout: () => 1, localStorage: { getItem: k => disk.has(k) ? disk.get(k) : null, setItem: (k, v) => disk.set(k, v) } });
    vm.runInContext(src.slice(start, end) + '\nthis.api = { save, s: store.settings, store };', c); return c.api; };
  const stored = () => JSON.parse(disk.get('settings'));
  const left = open(), right = open();
  left.s.theme = 'green'; left.s.notifyPrefs.sound = false; left.save();
  right.s.sessionRow = 'inbox'; right.s.notifyPrefs.cronDigest = false; right.store.termPos.settings = { x: 5 }; assert.equal(right.save(), true);
  assert.deepEqual([stored().settings.theme, stored().settings.sessionRow], ['green', 'inbox'], 'both windows keep their change');
  assert.deepEqual([stored().settings.notifyPrefs.sound, stored().settings.notifyPrefs.cronDigest], [false, false], 'also inside the notification choices');
  assert.equal(right.s.theme, 'green', 'the older window now holds the newer setting'); assert.deepEqual(stored().termPos, { settings: { x: 5 } });
  right.s.theme = 'amber'; right.save(); left.s.hints = false; left.save();
  assert.deepEqual([stored().settings.theme, stored().settings.hints, stored().settings.sessionRow], ['amber', false, 'inbox'], 'the last choice of one setting wins, in either direction');
  disk.set('settings', '{cut off'); left.save(); assert.equal(stored().settings.sessionRow, 'inbox', 'a damaged store is replaced by what this window holds');
  disk.delete('settings'); left.save(); assert.equal(stored().settings.theme, 'amber', 'so is an empty one');
  // a save from before a setting had numbers is read the same way by both sides: nothing counts as changed elsewhere
  disk.set('settings', JSON.stringify({ v: 1, settings: { roomLighting: 'high', theme: 'green' } })); const old = open(); old.s.hints = false; old.save();
  assert.deepEqual([stored().settings.roomLighting, stored().settings.theme, stored().settings.hints], [30, 'green', false]);
}
console.log('local settings: storage failure is visible; retry and independent persistence are truthful');
