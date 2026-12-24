/* node test/switch-knob.test.js — a switch moves its knob once, and CINEMA always has a place for the station.

   motion.css draws every checkbox in a .set-row (also in .mkt and .ws-required) as a switch and moves its knob with translateX. Some windows
   draw a switch of their own and move the knob with `left`. Where both met, the knob moved twice and stood outside its track, on the words
   beside it (AWAY WORK, "Build while I'm away"). So whoever moves a knob with `left` says `transform: none`.
   CINEMA lays the screen out as three columns, the outer two 0 wide. It took the names of the places from whatever layout was up: with the CREW
   rail hidden, or in a narrow window, the station's name stood in the first column and nothing of it was seen. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs'), path = require('path');
const dir = path.join(__dirname, '../frontend/css');
const rules = [];
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.css'))) {
  const css = fs.readFileSync(path.join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of css.matchAll(/([^{};]+)\{([^{}]*)\}/g)) rules.push({ f, sel: m[1].trim().replace(/\s+/g, ' '), body: m[2] });
}
const has = (r, re) => re.test(r.body), knobs = rules.filter(r => /:checked::after/.test(r.sel));
A.ok(knobs.some(r => r.f === 'motion.css' && has(r, /transform:\s*translateX\(/)), 'the shared switch moves its knob with a transform');
const own = knobs.filter(r => has(r, /(^|[;\s])left:/));
A.ok(own.length >= 7, 'the windows with a switch of their own: ' + own.length);
for (const r of own) A.ok(has(r, /transform:\s*none/), r.f + ': ' + r.sel + ' moves its knob once');

const cine = rules.filter(r => /^#screen-game\.cinema\.active$/.test(r.sel));
A.ok(cine.length === 1 && has(cine[0], /grid-template-columns:\s*0 1fr 0 !important/), 'CINEMA gives the middle column everything');
A.ok(cine.length === 1 && has(cine[0], /grid-template-areas:\s*"\. \. \." "\. center \." "\. \. \." !important/), 'and names that column for the station itself, whatever layout was up');
A.report('switch-knob');
