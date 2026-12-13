/* node test/composer-autogrow.test.js — the COMMS composer keeps showing the whole message while it is edited.

   v0.16.0 (perf 20789bb2f) cached the last pinned height: a shrink reset the box to height:auto (one row,
   rows="1") and re-pinned only when the measured height CHANGED, so a Backspace that kept the line count
   left the box a one-row sliver over a multi-line message (user report 12-09). chat.js's own _measureGrow and
   autoGrowInput run here against a textarea model that behaves like Chromium's: auto = one row, scrollHeight =
   the wrapped content height, never less than the box. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const { readFrontendFile } = require('./helpers/frontend-source.js');

const chat = readFrontendFile('frontend/app/chat.js');
const decl = /\n {2}let _growRaf = 0, _growLen = 0, _growNl = 0, _growH = 0;\n/.exec(chat);
A.ok(decl, 'chat.js declares the composer grow cache');
const measure = A.fnBody(chat, '  function _measureGrow(');
const grow = A.fnBody(chat, '  function autoGrowInput(');
A.ok(measure && grow, 'chat.js still defines _measureGrow() and autoGrowInput()');

const LINE = 26, PAD = 14, CHARS_PER_LINE = 30, ROW = LINE + PAD;
function textarea() {
  const t = { value: '', style: { height: '' } };
  const lines = () => Math.max(1, t.value.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / CHARS_PER_LINE)), 0));
  const box = () => (t.style.height && t.style.height !== 'auto') ? parseFloat(t.style.height) : ROW;
  Object.defineProperty(t, 'scrollHeight', { get: () => Math.max(lines() * LINE + PAD, box()) });
  Object.defineProperty(t, 'clientHeight', { get: box });
  t.lines = lines;
  return t;
}
const input = textarea();
const api = new Function('input', 'el', 'requestAnimationFrame',
  decl[0] + measure + '\n' + grow + '\nfunction updateCharCount() {}\nreturn { autoGrowInput };')(input, () => null, undefined);
const type = v => { input.value = v; api.autoGrowInput(); };
const shown = () => Math.floor((input.clientHeight - PAD) / LINE);

const para = 'I want to start a new project today and this paragraph wraps over several lines of the box';
let v = '';
for (const ch of para) { v += ch; type(v); A.eq(shown(), input.lines(), 'typing keeps every line in view at ' + v.length + ' chars'); }
A.ok(input.lines() >= 3, 'the test message wraps to several lines');

type(v.slice(0, -1));
A.eq(shown(), input.lines(), 'a Backspace that keeps the line count keeps every line in view (the v0.16.0 sliver)');
A.ok(input.style.height !== 'auto', 'the box is pinned to a height, never left at one-row auto');
type(v.slice(0, -1) + 'xyz');
A.eq(shown(), input.lines(), 'typing on after the Backspace still shows every line');

type(v.slice(0, CHARS_PER_LINE + 3));
A.eq(shown(), input.lines(), 'deleting whole lines shrinks the box to the message');
type(v.slice(0, CHARS_PER_LINE + 3) + '\nsecond paragraph');
A.eq(shown(), input.lines(), 'a newline grows the box');
type(v.slice(0, CHARS_PER_LINE + 3));
A.eq(shown(), input.lines(), 'removing the newline shrinks it back');

type('');
A.eq(input.style.height, '', 'an empty box rests at its CSS height');
type('hi');
A.eq(shown(), 1, 'a fresh message starts at one line');

A.report('composer-autogrow.test');
