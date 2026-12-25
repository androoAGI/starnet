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

{ // the plus of New chat: drawn, not typed, so it must take the ink of the keys beside it, which turns light when BRIGHTNESS makes them dark
  const plus = /& \.cf-access #ws-new \{[^{}]*&::before \{([^}]*)\}/.exec(css('crew-metal.css'))[1].replace(/\s+/g, ' ');
  A.ok(/ color: var\(--vx-ink\);/.test(plus) && !/#[0-9a-f]{3,8}/i.test(plus), 'no colour of its own: ' + plus);
}

{ // PURPOSE on BRIEF: its head plate reaches the edges of its card, no further; the tier badges keep air inside their ring
  const easy = css('easy-dossier.css'), pad = /padding: (\d+)px (\d+)px/.exec(one(easy, /\.ag-mission\s*$/, 'the PURPOSE card')), out = /margin: -(\d+)px -(\d+)px/.exec(one(easy, /\.ag-mission > \.ag-mission-lbl\s*$/, 'its head plate'));
  A.deepEqual([out[1], out[2]], [pad[1], pad[2]], 'the plate is pulled out by the card\'s own padding');
  const badge = /& \.bp-box \{([^}]*)\}/.exec(css('quests.css'))[1];
  A.ok(+/padding: 0 (\d+)px/.exec(badge)[1] >= 4, 'T 01 does not touch the ring around it');
}

{ // the pinned foot of the custom class form covers what scrolls under it, and the field with the keyboard is never there
  const market = css('marketplace.css'), foot = one(market, /\.mkt-class-editor \.mkt-save-acts\s*$/, 'the foot of the class form');
  A.ok(/position: sticky/.test(foot) && /background: linear-gradient\(var\(--panel\), var\(--panel\)\), var\(--bg\);/.test(foot), 'the theme\'s see-through panel colour lies on its solid ground');
  A.ok(+/scroll-padding-bottom: (\d+)px/.exec(one(market, /\.mkt-stage\.form:has\(> \.mkt-class-editor\)\s*$/, 'the pane of the form'))[1] >= 64, 'the pane keeps the height of the foot free');
}

{ // a short, wide figure in Work's round window is shown whole; a standing one keeps its framing with the head at the top
  const src = read('frontend/app/agentportraits.js'), cut = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); A.ok(i > 0 && j > i, a); return src.slice(i, j); };
  const drawn = [], node = () => ({ getContext: () => ({ drawImage: (...a) => drawn.push(a) }), toDataURL: () => 'x' });
  const at = (sw, sh, head) => { drawn.length = 0;
    new Function('document', 'cropOf', 'devScale', 'bodyKey', 'a', 'head', 'const thumbs = new Map(), THUMB_FILL = .75;\n' + cut('  function fitPlan(', '  const crops =') + cut('  function thumbURL(', '  const SIL =') + 'return thumbURL(a, 62, 78, head);')(
      { createElement: node }, () => ({ cv: {}, sw, sh }), () => 1, () => 'k', {}, head);
    const [, , , , , x, y, w, h] = drawn.pop(); return { x, y, w, h, foot: y + h }; };
  const short = at(43, 46, true), tall = at(20, 46, true);
  A.ok(short.foot <= 36 && short.y <= 0 && short.y > -6 && short.w <= 40, 'the whole short figure lies in the 31px window: ' + JSON.stringify(short));
  A.ok(tall.y === 2 && tall.h === 74, 'a standing figure is as it was: ' + JSON.stringify(tall));
  A.deepEqual(at(20, 46, false), tall, 'and so is every picture that is not in a round window');
  A.equal(at(43, 46, false).foot, 76, 'where a short figure stands on the floor');
  A.match(read('frontend/app/workflowstrip.js'), /thumb\(a,w\*2,Math\.round\(w\*2\.5\),'ws-portrait',true\)/, 'the step tiles ask for that framing');
  A.match(read('frontend/app/windows/workflows.js'), /thumbHTML\(agentOf\(aid\), w, h, cls, head\)/, 'and the window hands it on');
}

{ // the page behind a workflow's three dots names it, on one left edge, and a run's date has no seconds
  const strip = read('frontend/app/workflowstrip.js'), page = strip.slice(strip.indexOf('    function options(l) {'), strip.indexOf('    function crewInk('));
  A.ok(/<b class="ws-options-name">'\+esc\(title\(l\)\)/.test(page), 'the name of the workflow is on the page');
  A.ok(!/toLocaleString\(\)/.test(page) && /minute:'2-digit'/.test(page) && !/second/.test(page), 'no seconds in the run history');
  A.match(css('workflow-strip.css'), /\.ws-options > \.ws-room-context \{ padding-inline: 0; \}/, 'the room line starts where the others do');
}

{ // the ring of the browser's address lies on its field, the ring of a build's note inside its card, the actions menu over the notices
  const ob = css('outputbrowser.css');
  A.match(ob, /\.ob-addr:has\(> \.ob-url:focus-visible\) \{ outline: 2px solid[^}]*outline-offset: 0/);
  A.match(ob, /\.ob \.ob-addr > \.ob-url:focus-visible \{ outline: none !important; \}/, 'no second ring round the bare words');
  A.match(css('beat-cards.css'), /\.workshop-return \.turnin-edit:focus-visible \{ outline-offset: -2px !important; \}/, 'the card cuts at its edge, so the ring is drawn inside');
  const menu = z(one(css('app-features.css'), /^\s*\.ws-menu\s*$/, 'the actions menu')), all = fs.readdirSync(path.join(__dirname, '../frontend/css')).filter(n => n.endsWith('.css')).map(css).join('\n');
  const notice = +(/--z-toast: *(\d+)/.exec(all) || [])[1];
  A.ok(notice > 0 && menu > notice, 'a notice never lies on "Confirm delete": menu ' + menu + ', notices ' + notice);
}

{ // CREW › CONFIG: AWAY WORK is a strip like the six above it, and a strip has one line
  const { config } = require('../frontend/app/easy-dossier.js');
  const door = { className: 'bb sm', innerHTML: 'AWAY WORK ▸', classList: { contains: c => door.className.split(' ').includes(c) } }, box = { className: 'cf-card', querySelector: () => door };
  config({ querySelectorAll: () => [], querySelector: q => q === ':scope > #ag-away-link' ? box : null });
  A.match(door.innerHTML, /ez-name">AWAY WORK<.*ez-line">What it works on while you are away</, 'it says what is behind it');
  A.deepEqual([box.className, door.className], ['cf-group ez-card ezd-door', 'ez-head'], 'in the shape and the material of the other strips');
  const line = bodies(css('easy-dossier.css'), /ezd-group > summary > \.cf-group-summary\s*$/)[0];
  A.ok(/white-space: nowrap/.test(line) && !/line-clamp/.test(line), 'no second line to stand half faded');
}
console.log('look, small pieces: passed');
