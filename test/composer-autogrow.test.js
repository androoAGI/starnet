/* node test/composer-autogrow.test.js — the COMMS composer keeps showing the whole message while it is edited.

   v0.16.0 (perf 20789bb2f) cached the last pinned height: a shrink reset the box to height:auto (one row,
   rows="1") and re-pinned only when the measured height CHANGED, so a Backspace that kept the line count
   left the box a one-row sliver over a multi-line message (user report 12-09). chat.js's own _measureGrow and
   autoGrowInput run here against a textarea model that behaves like Chromium's: auto = one row, scrollHeight =
   the wrapped content height, never less than the box.

   0.17 review, E5: one line drew a scrollbar on a laptop-sized window. The box was set to scrollHeight, a whole number, and the line
   it holds is 26.1px: at the text size a small screen gets, the box ended a pixel short of its own words. The second model below
   keeps the fractions and the text size's zoom, and rounds what a script may read as Chromium does. */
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
const boxOf = t => new Function('input', 'el', 'requestAnimationFrame',
  decl[0] + measure + '\n' + grow + '\nfunction updateCharCount() {}\nreturn { autoGrowInput };')(t, () => null, undefined);
const api = boxOf(input);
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

/* ---- a message that fits draws no scrollbar, in any window (E5) ---- */
const MAX = 168;
function chromium(zoom, pad, border, key) {
  const unit = v => Math.floor(v * zoom * 64) / 64, whole = (size, at) => Math.round(at + size) - Math.round(at), read = v => Math.trunc(v / zoom + .01);
  const t = { value: '', style: { height: '' } };
  const lines = () => t.value.split('\n').length, words = n => unit(n * 26.1) + 2 * unit(pad), frame = 2 * (border && Math.floor(border * zoom) || border);   // 18px type at 1.45
  const tall = () => Math.min(unit(MAX), t.style.height && t.style.height !== 'auto' ? unit(parseFloat(t.style.height)) : words(1) + frame);
  const at = () => unit(1) + Math.max(0, unit(key) - tall()) / 2 + frame / 2;   // centred beside the SEND key
  Object.defineProperties(t, { scrollHeight: { get: () => read(whole(Math.max(words(lines()), tall() - frame), at())) },
    clientHeight: { get: () => read(whole(tall() - frame, at())) }, offsetHeight: { get: () => read(whole(tall(), at() - frame / 2)) } });
  return Object.assign(t, { bar: () => whole(words(lines()), at()) > whole(tall() - frame, at()), over: () => words(lines()) + frame - unit(MAX), rest: () => words(1) + frame, tall });
}
/* [window, text size's zoom, padding, SEND's room]: a screen up to 1470px wide reads at 115% (zoom 1.045), up to 1740 at 110% (1.03); laptop.css is the 3px */
const WINDOWS = [['1280x720, 1366x768, 1440x900', 1.045, 3, 31], ['1600x900', 1.03, 7, 50], ['1600x880', 1.03, 3, 31], ['1920x1080', 1, 7, 50], ['COMPACT', .9, 3, 31], ['LARGE', 1.15, 3, 31], ['LARGE, tall', 1.15, 7, 50]];
for (const border of [0, 1]) for (const [name, zoom, pad, key] of WINDOWS) {
  const t = chromium(zoom, pad, border, key), box = boxOf(t), bars = [], say = v => { t.value = v; box.autoGrowInput(); if (t.bar() ? t.over() <= 0 : t.over() > 1) bars.push(v.split('\n').length + (t.bar() ? ' lines draw a bar' : ' lines have none')); };
  say('h'); say('hello there');
  A.eq([bars, t.tall()], [[], t.rest()], name + (border ? ', with a border' : '') + ': one line has no scrollbar, and the box stays the size it was empty');
  for (let n = 2; n < 9; n++) { say(Array(n).fill('line').join('\n')); say(t.value + 's'); }
  for (let n = 8; n > 0; n--) say(Array(n).fill('line').join('\n'));
  A.eq(bars, [], name + (border ? ', with a border' : '') + ': longer messages have one only when they are taller than the box can be');
}

A.report('composer-autogrow.test');
