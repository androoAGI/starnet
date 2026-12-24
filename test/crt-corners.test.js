'use strict';
/* The curved picture reaches all four corners of its window. The lens map says -1 where a pixel has no source; both paths
   paint those black, and in CINEMA they were bare wedges in the top corners (0.17.0). The curve is the locked look, so the
   overscan is what closes them, and only as far as it must. */
const A = require('node:assert/strict'), fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../frontend/app/world.js'), 'utf8').replace(/\r\n/g, '\n');
const { PHOSPHOR } = require('../frontend/app/worldrenderer.js');
const cut = src.indexOf('  function buildLUT(k, W, H) {'), end = src.indexOf('\n  }\n', cut);
A.ok(cut > 0 && end > cut, 'the lens map is where this test reads it');
const lens = (k, over, W, H) => new Function('overAmt', 'k', 'W', 'H',
  'let _lut = null, _lutKey = "";\n' + src.slice(cut, end + 5) + '\nbuildLUT(k, W, H); return _lut;')(() => over, k, W, H);
const holes = (...a) => lens(...a).reduce((n, v) => n + (v < 0), 0);

const line = /const CRT = \{[^}]*\bcurve: ([\d.]+)[^}]*\bover: ([\d.]+)/.exec(src);
A.ok(line, 'the classic picture names its curve and its overscan');
for (const [name, curve, over] of [['the station picture', PHOSPHOR.curve, PHOSPHOR.over], ['the classic picture', +line[1], +line[2]]]) {
  for (const [w, h] of [[960, 540], [1288, 932], [1720, 720], [683, 384], [593, 658]])
    A.equal(holes(curve, over, w, h), 0, `${name} leaves no black corner at ${w}x${h}`);
  // the smallest step that does it: a hundredth less opens them again, so no more of the edge is given away than needed
  A.ok(holes(curve, over - .01, 1288, 932) > 0, name + ' gives away no more of its edge than it must');
}
A.equal(PHOSPHOR.curve, .064, 'the curve of the station picture is not what closed them');
A.equal(+line[1], .09, 'nor the curve of the classic one');
console.log('crt corners: the curved picture fills all four corners, at the smallest overscan that does it');
