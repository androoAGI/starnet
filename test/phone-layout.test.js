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
      and the desk steps are untouched. */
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
const auto = (w, h, inner) => {
  const win = { screen: { width: w, height: h }, innerWidth: inner || w };
  return new Function('window', src + '\nreturn autoTextScale();')(win);
};
A.eq(auto(412, 915), 100, 'a 412x915 phone upright stays at 100');
A.eq(auto(915, 412), 100, 'and on its side');
A.eq(auto(390, 844), 100, 'an iPhone stays at 100');
A.eq(auto(1366, 768), 115, 'a 1366x768 laptop still reads at 115');
A.eq(auto(1600, 900), 110, 'a 1600x900 laptop at 110');
A.eq(auto(1920, 1080), 100, 'a 1080p desk at 100');
A.eq(auto(0, 0, 1280), 115, 'no screen readout falls back to the window width, as before');

A.report('phone-layout.test');
