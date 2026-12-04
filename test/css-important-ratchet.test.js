/* node test/css-important-ratchet.test.js — CSS !important cascade ratchet (Operation 1.0 Slice D).

   Locks the burned-down !important counts across frontend/css/ after flattening VECTOR's
   334 !important overrides down to the 25 genuinely required rules (inline-style overrides,
   litefx transparency, [hidden]/display guards, readability font-size floor, unseen gold).
   Counts may only go DOWN — never re-enter an !important cascade arms race. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const A = require('./_assert.js');

const CSS_DIR = path.join(__dirname, '..', 'frontend', 'css');

function countImportant(file) {
  const raw = fs.readFileSync(path.join(CSS_DIR, file), 'utf8');
  const stripped = raw.replace(/\/\*[\s\S]*?\*\//g, '');
  return (stripped.match(/!important/gi) || []).length;
}

const CAPS = {
  'vector.css': 25,
  'app.css': 39,
  'pipglass.css': 45,
  'readability.css': 37,
  'workflow-panel.css': 7,
  'workflows-window.css': 1
};
const TOTAL_CAP = 425;

const files = fs.readdirSync(CSS_DIR).filter(f => f.endsWith('.css')).sort();
A.ok(files.length >= 40, 'CSS directory scanned (' + files.length + ' sheets)');

let total = 0;
for (const f of files) {
  const n = countImportant(f);
  total += n;
  if (Object.prototype.hasOwnProperty.call(CAPS, f)) {
    A.ok(n <= CAPS[f], `${f} !important count (${n}) stays at or below ratchet cap (${CAPS[f]})`);
  }
}
A.ok(total <= TOTAL_CAP, `total frontend/css !important count (${total}) stays at or below ratchet cap (${TOTAL_CAP})`);

A.report('css-important-ratchet.test');
