'use strict';
/* The small pieces the round-4 look pass gave the station's own material (12-24): held to what a picture showed wrong.
   The rules are read out of the stylesheets, comments off, by the selector that carries them. */
const A = require('node:assert/strict'), fs = require('fs'), path = require('path');
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8').replace(/\r\n/g, '\n');
const css = p => read('frontend/css/' + p).replace(/\/\*[\s\S]*?\*\//g, '');
/* the bodies of every rule whose selector list matches */
const bodies = (text, sel) => [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(m => sel.test(m[1])).map(m => m[2].replace(/\s+/g, ' ').trim());
const one = (text, sel, what) => { const b = bodies(text, sel); A.equal(b.length, 1, what + ': one rule carries it, found ' + b.length); return b[0]; };
const z = b => +(/z-index: *(\d+)/.exec(b) || [])[1];
const vector = css('vector.css');

{ // a hover note: an opaque plate with nothing in its corner, over everything it can cross, never half there while it comes and goes
  const plate = bodies(vector, /\.station-tip:not\(\.glass-tip\)/)[0] || '';
  A.ok(plate, 'the hover note has the plate of the floating pieces, and Build keeps its own');
  const fill = /background: *([^;]+);/.exec(plate)[1];
  A.ok(!/rgba\(|transparent|var\(/.test(fill), 'nothing runs through a hover note: ' + fill);
  A.ok(!/radial|\dpx \dpx no-repeat|\/ *4px/.test(fill), 'no square of light in its corner');
  A.ok(/border-radius: 8px/.test(plate) && !/border-radius: 0/.test(plate), 'the small radius of the other floating pieces');
  A.ok(+/font-size: (\d+)px/.exec(plate)[1] >= 14, 'readable at TEXT SIZE 100');
  const base = bodies(css('app.css'), /^\s*\.station-tip\s*$/)[0], logo = bodies(css('app.css') + vector, /#logo\b/).map(z).filter(Boolean);
  A.ok(z(base) > Math.max(900, ...logo), 'a note lies over the head bar and its logo, whose letters ran through it');
  A.ok(!/transition:[^;]*opacity/.test(base), 'a note never stands half see-through');
}

{ // the way back to a hidden CREW rail: a knob on the glass, clear of the frame, its words kept for a screen reader
  const key = one(vector, /#screen-game #crew-show:not\(\[hidden\]\)\s*$/, 'the key that brings the CREW rail back');
  A.ok(/background: var\(--vx-knob\)/.test(key) && /border-radius: 50%/.test(key), 'the material of the key that hides the rail');
  A.ok(+/left: (\d+)px/.exec(key)[1] >= 14 && +/ width: (\d+)px/.exec(key)[1] >= 32, 'inside the frame, and big enough to hit');
  A.ok(/font-size: 0/.test(key) && /color: transparent/.test(key), 'its words are not painted, also at TEXT SIZE 145');
  A.match(read('frontend/index.html'), /<button id="crew-show"[^>]*aria-label="Show the crew rail"/, 'the same words for a screen reader');
}

{ // the pinned foot of the custom class form covers what scrolls under it, and the field with the keyboard is never there
  const market = css('marketplace.css'), foot = one(market, /\.mkt-class-editor \.mkt-save-acts\s*$/, 'the foot of the class form');
  A.ok(/position: sticky/.test(foot) && /background: linear-gradient\(var\(--panel\), var\(--panel\)\), var\(--bg\);/.test(foot), 'the theme\'s see-through panel colour lies on its solid ground');
  A.ok(+/scroll-padding-bottom: (\d+)px/.exec(one(market, /\.mkt-stage\.form:has\(> \.mkt-class-editor\)\s*$/, 'the pane of the form'))[1] >= 64, 'the pane keeps the height of the foot free');
}
console.log('look, small pieces: passed');
