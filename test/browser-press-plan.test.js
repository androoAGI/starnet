/* node test/browser-press-plan.test.js — the key events browser.press sends (plan 2.3b, 2026-11-30). Pure: no browser.
   pressPlan turns the agent's key name into the CDP key events a real keyboard sends: key/code/windowsVirtualKeyCode,
   the typed text when the key types, and each modifier going down before the key and up after it. The old press sent
   only `key`, which Blink ignores for Enter/Tab/Backspace and for every chord. The live proof is
   browser-press-keys.e2e.test.js; this pins the event shapes, the spellings accepted and the refusals. */
'use strict';
const A = require('./_assert.js');
const { _internals: T } = require('../sidecar/tools/builtin/browser.js');
const plan = (k, p) => T.pressPlan(k, p || 'win32');
const strip = (e) => ({ type: e.type, key: e.key, code: e.code, vk: e.windowsVirtualKeyCode, text: e.text, mods: e.modifiers, cmd: e.commands });

A.eq(typeof T.pressPlan, 'function', 'pressPlan is exported for tests');

// Enter types a carriage return (the keypress Blink turns into a form submit or a textarea newline)
let p = plan('Enter');
A.ok(p.ok, 'Enter is a key');
A.eq(p.downs.map(strip), [{ type: 'keyDown', key: 'Enter', code: 'Enter', vk: 13, text: '\r', mods: 0, cmd: undefined }], 'Enter goes down with keyCode 13 and text \\r');
A.eq(p.ups.map(strip), [{ type: 'keyUp', key: 'Enter', code: 'Enter', vk: 13, text: undefined, mods: 0, cmd: undefined }], 'and comes up once');
A.eq(p.label, 'Enter', 'labelled Enter');
A.eq(plan('return').label, 'Enter', '"return" is Enter');

// keys that type nothing go down raw, with their virtual key code
for (const [name, key, vk] of [['Tab', 'Tab', 9], ['Backspace', 'Backspace', 8], ['Escape', 'Escape', 27], ['esc', 'Escape', 27], ['Delete', 'Delete', 46],
  ['ArrowDown', 'ArrowDown', 40], ['down', 'ArrowDown', 40], ['PageDown', 'PageDown', 34], ['home', 'Home', 36], ['F5', 'F5', 116]]) {
  p = plan(name);
  A.ok(p.ok && p.downs.length === 1 && p.downs[0].type === 'rawKeyDown' && p.downs[0].key === key && p.downs[0].windowsVirtualKeyCode === vk && !p.downs[0].text,
    name + ' -> rawKeyDown ' + key + ' vk ' + vk + ' (' + JSON.stringify(p.downs) + ')');
}

// Space and printable characters type themselves
p = plan('Space');
A.eq(strip(p.downs[0]), { type: 'keyDown', key: ' ', code: 'Space', vk: 32, text: ' ', mods: 0, cmd: undefined }, 'Space types a space');
p = plan('a');
A.eq(strip(p.downs[0]), { type: 'keyDown', key: 'a', code: 'KeyA', vk: 65, text: 'a', mods: 0, cmd: undefined }, '"a" types a');
p = plan('A');
A.eq(strip(p.downs[0]), { type: 'keyDown', key: 'A', code: 'KeyA', vk: 65, text: 'A', mods: 0, cmd: undefined }, '"A" types A');
p = plan('@');
A.eq(strip(p.downs[0]), { type: 'keyDown', key: '@', code: 'Digit2', vk: 50, text: '@', mods: 0, cmd: undefined }, '"@" types @ on the 2 key');
p = plan('é');
A.eq(strip(p.downs[0]), { type: 'keyDown', key: 'é', code: '', vk: 0, text: 'é', mods: 0, cmd: undefined }, 'a character off the US layout is typed as itself');
p = plan('+');
A.ok(p.ok && p.downs[0].key === '+' && p.downs[0].text === '+', '"+" is the plus key');

// chords: modifiers go down first (accumulating), the key carries them, everything comes up in reverse
p = plan('Control+A');
A.eq(p.downs.map(strip), [
  { type: 'rawKeyDown', key: 'Control', code: 'ControlLeft', vk: 17, text: undefined, mods: 2, cmd: undefined },
  { type: 'rawKeyDown', key: 'a', code: 'KeyA', vk: 65, text: undefined, mods: 2, cmd: undefined }], 'Control+A: Control down, then the A key with Ctrl held and NO text');
A.eq(p.ups.map(strip), [
  { type: 'keyUp', key: 'a', code: 'KeyA', vk: 65, text: undefined, mods: 2, cmd: undefined },
  { type: 'keyUp', key: 'Control', code: 'ControlLeft', vk: 17, text: undefined, mods: 0, cmd: undefined }], 'then A up, then Control up');
A.eq(p.label, 'Control+a', 'labelled Control+a');
for (const s of ['ctrl+a', 'CTRL+A', 'Control + a', 'Ctrl+a']) A.eq(plan(s).label, 'Control+a', '"' + s + '" is Control+a');
p = plan('Shift+Tab');
A.ok(p.downs[1].key === 'Tab' && p.downs[1].modifiers === 8 && p.downs[0].key === 'Shift', 'Shift+Tab holds Shift over Tab');
p = plan('Shift+a');
A.ok(p.downs[1].key === 'A' && p.downs[1].text === 'A', 'Shift+a types a capital A');
p = plan('ctrl+shift+z');
A.ok(p.downs[2].key === 'Z' && p.downs[2].modifiers === 10 && !p.downs[2].text, 'Ctrl+Shift+Z carries both modifiers and types nothing');
p = plan('Control++');
A.ok(p.ok && p.downs[1].key === '+' && p.downs[1].modifiers === 2, '"Control++" is Control and the plus key');
p = plan('Alt+Shift+Alt+x');
A.eq(p.downs.length, 3, 'a repeated modifier is pressed once');
p = plan('Shift');
A.ok(p.ok && p.downs.length === 1 && p.ups.length === 1 && p.downs[0].key === 'Shift' && p.label === 'Shift', 'a lone modifier goes down and up on its own');

// ControlOrMeta: Control here, Cmd on a Mac (where Blink cannot run Cmd+A from the key event: the editing command rides along)
A.eq(plan('ControlOrMeta+a', 'win32').label, 'Control+a', 'ControlOrMeta+a is Control+a on Windows');
p = plan('ControlOrMeta+a', 'darwin');
A.eq(p.label, 'Meta+a', 'and Meta+a on a Mac');
A.eq(p.downs[1].commands, ['SelectAll'], 'with the SelectAll editing command on a Mac');
A.eq(plan('Meta+a', 'win32').downs[1].commands, undefined, 'no editing command off a Mac');

// refusals: nothing is sent
for (const bad of ['NotAKey', 'Hyper+a', 'Control+', 'a+b', '']) {
  p = plan(bad);
  A.ok(p.ok === false && typeof p.reason === 'string' && p.reason.length > 0, JSON.stringify(bad) + ' is refused (' + p.reason + ')');
}

A.report('browser-press-plan');
