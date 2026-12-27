/* test/key-hover-words.test.js — a key's words stay readable under the pointer (0.17: SAVE SCHEDULE, BUILD APP and every chosen
   filter went dark with dark words when pointed at, because the hover rule outranked the lit key by one step of weight).
   1. the lit key of a panel outranks that panel's hover rule. 2. no hot cap keeps the resting ink. */
'use strict';
const fs = require('fs'), path = require('path');
const A = require('./_assert.js');
const css = fs.readFileSync(path.join(__dirname, '../frontend/css/vector.css'), 'utf8').replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '');

// weight of one selector as [ids, classes, types]: :is/:not count their heaviest argument, :where counts nothing
function split(list) { const out = []; let d = 0, cur = ''; for (const c of list) { if (c === '(' || c === '[') d++; if (c === ')' || c === ']') d--; if (c === ',' && !d) { out.push(cur); cur = ''; } else cur += c; } out.push(cur); return out.map(s => s.trim()).filter(Boolean); }
const heavier = (a, b) => (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) >= 0 ? a : b;
function weight(sel) {
  const w = [0, 0, 0]; let i = 0;
  while (i < sel.length) {
    const rest = sel.slice(i), fn = /^:(is|not|has|where)\(/.exec(rest);
    if (fn) { let d = 1, j = i + fn[0].length; const from = j; while (d) { if (sel[j] === '(') d++; if (sel[j] === ')') d--; j++; }
      if (fn[1] !== 'where') { const m = split(sel.slice(from, j - 1)).map(weight).reduce(heavier, [0, 0, 0]); for (let k = 0; k < 3; k++) w[k] += m[k]; }
      i = j; continue; }
    let m;
    if ((m = /^#[\w-]+/.exec(rest))) w[0]++;
    else if ((m = /^(\.[\w-]+|\[[^\]]*\]|:[\w-]+)/.exec(rest)) && !/^::/.test(rest)) w[1]++;
    else if ((m = /^(::)?[a-zA-Z][\w-]*/.exec(rest))) w[2]++;
    else { i++; continue; }
    i += m[0].length;
  }
  return w;
}
A.eq(weight('html body.vx:not(.hud-mode) #a .t :is(.bb, .s > button):where(:hover)'), [1, 4, 3], 'the weight sum is right');

const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m, i) => ({ sel: m[1].trim(), body: m[2], i }));
const hot = rules.filter(r => /background: var\(--vx-cap-hot\)/.test(r.body)), lit = rules.filter(r => /background: var\(--vx-cap-on\)/.test(r.body));
A.ok(hot.length > 20 && lit.length > 10, 'the sheet still paints hot and lit keys (' + hot.length + ', ' + lit.length + ')');
const PANEL = '#screen-game #terms .term:not(.pw) :is(.bb, .settings-jumps > button';
const h = hot.find(r => r.sel.includes(PANEL)), l = lit.find(r => r.sel.includes('#terms .term:not(.pw) :is(.bb:is(.active'));
A.ok(h && l, 'a window\'s hot key and its lit key are both found');
const wh = weight(h.sel), wl = split(l.sel).map(weight).reduce(heavier);
A.ok(heavier(wl, wh) === wl && l.i > h.i, 'the lit key outranks the hover rule, so SAVE SCHEDULE stays lit under the pointer: ' + wl + ' over ' + wh);

const dull = hot.filter(r => /(^|[;\s])color: var\(--vx-core\)/.test(r.body)).map(r => r.sel.slice(-90));
A.eq(dull, [], 'no hot cap keeps the resting ink (its glow would swallow the words)');
A.report('key-hover-words');
