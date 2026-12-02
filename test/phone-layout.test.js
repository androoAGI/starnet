/* phone-layout.test.js — the station on a phone (Andrew 2026-11-26, on a phone over Tailscale: "it obviously does not
   fit whatsoever and it looks ridiculous"). css/phone.css is the phone's layout: upright one column, on its side two,
   the CREW rail a drawer both ways. The layout itself was proven in a phone-emulated browser; this locks the joints a
   browser run cannot see breaking:
   1. the sheet is linked, before vector.css (vector keeps the paint and stays last, test/vector-identity.test.js);
   2. leftrail.js switches the drawer's behaviour on exactly the query phone.css switches its layout on (a drawer that
      saves its choice into the desk preference, or a column that starts shut, is what a split looks like), and the
      on-its-side grid follows the upright one (a 568x320 phone matches both and must lie down);
   3. the drawer's tap-away scrim, which leftrail.js makes on EVERY device, is display:none outside a phone: inside a
      desk's station grid it would be one more grid item;
   4. AUTO TEXT SIZE is 100 on a phone (a 412x915 phone resolved to 115% and its whole station inflated past the glass),
      and the desk steps are untouched;
   5. a short phone keeps a readable transcript: a flat third for the station view left an iPhone in Safari (390x664)
      100px of conversation and an SE (375x548) 20px, so the view gives way first, down to its floor;
   6. the dock is the desk's transport bar (Andrew 2026-11-26 on the phone dock: "fix this it looks bad"): the groups
      butt together so their bays make one bar, a key never clips its STEP-IN / NOTIFS chip, a dark lamp is not drawn
      (its pocket read as a hole in the key), and a key under a resting finger wears VECTOR's resting body, not the
      backlit hover one a phone otherwise keeps after a tap. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const path = require('node:path');
const raw = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, '');

// 1. linked, and before vector.css
const html = raw('frontend/index.html');
const sheets = [...html.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)].map(m => m[1]);
const iPhone = sheets.indexOf('css/phone.css'), iVector = sheets.indexOf('css/vector.css');
A.ok(iPhone >= 0, 'index.html links css/phone.css');
A.ok(iPhone >= 0 && iVector > iPhone, 'phone.css loads before vector.css');

// 2. one query, two files
const css = strip(raw('frontend/css/phone.css'));
const left = raw('frontend/app/leftrail.js');
const SIDE = '(max-height: 500px) and (max-width: 1000px) and (min-aspect-ratio: 3/2)';
const BOTH = '(max-width: 600px), ' + SIDE;
A.eq((/const PHONE_MQ = '([^']+)'/.exec(left) || [])[1], BOTH, 'leftrail.js runs the drawer on the phone query');
A.ok(/window\.matchMedia\(PHONE_MQ\)/.test(left), 'and that query is the one it matches');
const at = q => css.indexOf('@media ' + q + ' {');
A.ok(at(BOTH) >= 0, 'phone.css lays the shared phone rules out on the same query');
A.ok(at('(max-width: 600px)') >= 0, 'phone.css has the upright grid');
A.ok(at(SIDE) >= 0, 'phone.css has the on-its-side grid');
A.ok(at(SIDE) > at('(max-width: 600px)'), 'the on-its-side grid comes after the upright one');

// 3. the scrim is nothing outside a phone
const outside = (() => {          // phone.css with every @media block cut out
  let out = '', i = 0;
  for (const m of css.matchAll(/@media[^{]*\{/g)) {
    if (m.index < i) continue;
    out += css.slice(i, m.index);
    let j = m.index + m[0].length, depth = 1;
    while (j < css.length && depth) { if (css[j] === '{') depth++; else if (css[j] === '}') depth--; j++; }
    i = j;
  }
  return out + css.slice(i);
})();
A.ok(/(^|\})\s*#crew-scrim\s*\{\s*display:\s*none;?\s*\}/.test(outside), 'the scrim is display:none outside every media block');
A.ok(/createElement\('div'\)[\s\S]{0,80}scrim\.id = 'crew-scrim'/.test(left), 'leftrail.js still makes the scrim (the reason 3 matters)');

// 4. AUTO TEXT SIZE
const ui = raw('frontend/app/stationui.js');
const src = (/function autoTextScale\(\) \{[\s\S]*?\n  \}/.exec(ui) || [])[0];
A.ok(!!src, 'stationui.js keeps autoTextScale');
// a phone's own pointer is a finger (no hover, coarse); a laptop's is a mouse or a pad, whatever its screen size
const FINGER = q => ({ matches: /\(hover:\s*none\)/.test(q) && /\(pointer:\s*coarse\)/.test(q) });
const MOUSE = () => ({ matches: false });
const auto = (w, h, inner, matchMedia) => {
  const win = { screen: { width: w, height: h }, innerWidth: inner || w };
  if (matchMedia !== null) win.matchMedia = matchMedia || MOUSE;
  return new Function('window', src + '\nreturn autoTextScale();')(win);
};
A.eq(auto(412, 915, 0, FINGER), 100, 'a 412x915 phone upright stays at 100');
A.eq(auto(915, 412, 0, FINGER), 100, 'and on its side');
A.eq(auto(390, 844, 0, FINGER), 100, 'an iPhone stays at 100');
// A SMALL LAPTOP SCREEN IS NOT A PHONE (regression hunt 2026-11-28): the short side alone dropped these from 115 to 100
A.eq(auto(960, 540), 115, '1080p at 200% scaling (960x540) is a laptop: it keeps the 115 it had in 0.15.4');
A.eq(auto(911, 512), 115, 'so does 1366x768 at 150%');
A.eq(auto(1024, 576), 115, 'and 720p at 125%');
A.eq(auto(853, 533), 115, 'and 1280x800 at 150%');
A.eq(auto(960, 540, 0, null), 115, 'an engine with no matchMedia is never taken for a phone');
A.eq(auto(1280, 800, 0, FINGER), 115, 'a tablet (short side 600 or more) keeps the laptop steps, as before');
A.eq(auto(1366, 768), 115, 'a 1366x768 laptop still reads at 115');
A.eq(auto(1600, 900), 110, 'a 1600x900 laptop at 110');
A.eq(auto(1920, 1080), 100, 'a 1080p desk at 100');
A.eq(auto(0, 0, 1280), 115, 'no screen readout falls back to the window width, as before');

// 5. a short phone keeps a readable transcript (AUTO text size, --cz 1; the grid is the viewport less 8px of padding)
const upright = (() => {
  let j = css.indexOf('{', at('(max-width: 600px)')) + 1, depth = 1;
  const from = j;
  while (j < css.length && depth) { if (css[j] === '{') depth++; else if (css[j] === '}') depth--; j++; }
  return css.slice(from, j - 1);
})();
const rows = ((/grid-template-rows:\s*([^;]+);/.exec(upright) || [])[1] || '').trim();
const row = /^calc\(46px \* var\(--cz\)\) minmax\(max\(calc\((\d+)px \* var\(--cz\)\), (\d+)px\), min\((\d+)%, calc\(100% - (\d+)px \* var\(--cz\) - (\d+)px\)\)\) minmax\(0, 1fr\) auto$/.exec(rows);
A.ok(!!row, 'the upright station-view row yields to the transcript (got: ' + rows + ')');
if (row) {
  const [floorFrame, floorText, pct, frame, text] = row.slice(1).map(Number);
  const COMMS_CONTROLS = 235;   // COMMS' head, identity bar and composer on a phone, measured 2026-11-26
  const view = H => Math.max(floorFrame, floorText, Math.min(H * pct / 100, H - frame - text));
  const transcript = vh => { const H = vh - 8; return H - frame - view(H) - COMMS_CONTROLS; };
  A.ok(transcript(664) >= 138, 'an iPhone in Safari (390x664) keeps about 140px of transcript, got ' + transcript(664));
  A.ok(transcript(655) >= 138, 'a Galaxy in Chrome (360x655) too, got ' + transcript(655));
  A.ok(transcript(548) >= 75, 'an SE in Safari (375x548) keeps a usable strip, got ' + transcript(548));
  A.eq(Math.round(view(792)), 246, 'a 412x800 phone keeps its station view at a third');
  A.ok(view(540) >= 110, 'the station view never drops below 110px');
}

// 6. the dock: one bar, whole chips, no dark lamp holes, no finger-stuck hover
const both = (() => {
  let j = css.indexOf('{', at(BOTH)) + 1, depth = 1;
  const from = j;
  while (j < css.length && depth) { if (css[j] === '{') depth++; else if (css[j] === '}') depth--; j++; }
  return css.slice(from, j - 1);
})();
const ruleOf = (src, re) => { const m = re.exec(src); return m ? src.slice(m.index + m[0].length, src.indexOf('}', m.index)) : ''; };
A.ok(/column-gap:\s*0 !important/.test(ruleOf(both, /#screen-game #bottombar \{/)), 'the dock groups butt together, so their bays read as one bar');
const key = ruleOf(both, /#bottombar > \.bb-group > \.bb-grp \{/);
A.ok(/margin:\s*0 2px !important/.test(key), 'each key cuts its own channels (2px a side), as on the desk');
A.ok(/overflow:\s*visible/.test(key) && !/overflow:\s*hidden/.test(key), 'a dock key never clips the chip on its corner');
A.ok(/:not\(\.has-active\) > \.bb-grp::before,\s*[^{]*:not\(\.has-active\) > \.bb-grp::after \{\s*content:\s*none;?\s*\}/.test(both),
  'a dark lamp is not drawn on a phone key (the pocket and the lamp come with an open window)');
const flat = s => (/background:\s*([^;]+);/.exec(s) || [])[1]?.replace(/\s+/g, ' ').trim() || null;
const vec = strip(raw('frontend/css/vector.css'));
const restBody = flat(ruleOf(vec, /:not\(\.vx-b\) #screen-game #bottombar#bottombar \.bb-group > \.bb-grp \{/));
A.ok(!!restBody, 'vector.css still paints the resting dock key (section 25)');
A.ok(/@media \(hover: none\) \{[^@]*\.bb-group:not\(\.open\) > \.bb-grp:hover:not\(:focus-visible\) \{/.test(both),
  'on a touch-only phone the finger-stuck hover is answered, an open key and a keyboard focus are not');
A.eq(flat(ruleOf(both, /\.bb-group:not\(\.open\) > \.bb-grp:hover:not\(:focus-visible\) \{/)), restBody,
  'a key under a resting finger wears exactly the resting body vector.css paints');

A.report('phone-layout.test');
