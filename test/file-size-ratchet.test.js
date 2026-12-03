'use strict';
/* FILE-SIZE RATCHET (organize plan Phase 5 step 1, 2026-12-02).
   The giant files (sidecar/index.js, the 10k+ line frontend files) are where parallel lanes collide most. This
   test fails when a tracked source file over LIMIT lines grows past its recorded length, or when a new file
   crosses LIMIT. Files may only shrink.

   Your lane made a listed file longer? Move code out instead: a route domain into sidecar/routes/<domain>.js, a
   feature into its own frontend file. Only when that is impossible, raise the number in
   test/fixtures/file-size-ratchet.json in the same commit and say why in the commit message.
   A file got shorter? Lower its number (`node test/file-size-ratchet.test.js --update` rewrites the fixture
   to today's lengths for files that shrank; it never raises one). */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const FIXTURE = path.join(__dirname, 'fixtures', 'file-size-ratchet.json');
const LIMIT = 4000;
const SOURCE = /\.(js|mjs|cjs|css|rs|html|py)$/;
// Mirrors and data, not authored source: the website's copy of frontend/, fixtures, vendored or minified bundles,
// generated data files (*-data.js, e.g. the prop catalog).
const SKIP = /^(website\/app\/|test\/fixtures\/|docs\/|art\/|output\/|frontend\/vendor\/|frontend\/assets\/)|\.min\.|-data\.js$/;

function countLines(file) {
  const buf = fs.readFileSync(file);
  let n = 0;
  for (let i = 0; i < buf.length; i++) if (buf[i] === 10) n++;
  if (buf.length && buf[buf.length - 1] !== 10) n++;
  return n;
}

function measure() {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 256e6 })
    .split('\0').filter((f) => f && SOURCE.test(f) && !SKIP.test(f));
  const out = {};
  for (const f of files) {
    const abs = path.join(ROOT, f);
    let st; try { st = fs.statSync(abs); } catch (_) { continue; } // deleted in the working tree
    if (st.size <= LIMIT) continue; // a file cannot have more lines than bytes
    const n = countLines(abs);
    if (n > LIMIT) out[f] = n;
  }
  return out;
}

const recorded = JSON.parse(fs.readFileSync(FIXTURE, 'utf8')).files;
const now = measure();

if (process.argv.includes('--update')) {
  const next = {};
  for (const [f, n] of Object.entries(recorded)) if (now[f] !== undefined) next[f] = Math.min(n, now[f]);
  const body = { limit: LIMIT, note: 'Recorded lengths of source files over the limit. Files may only shrink: see test/file-size-ratchet.test.js.', files: next };
  fs.writeFileSync(FIXTURE, JSON.stringify(body, null, 2) + '\n');
  console.log('file-size-ratchet: fixture lowered to today\'s lengths where files shrank');
  process.exit(0);
}

const problems = [];
for (const [f, n] of Object.entries(now)) {
  const cap = recorded[f];
  if (cap === undefined) problems.push(`${f} is ${n} lines: a new file over ${LIMIT} lines. Split it.`);
  else if (n > cap) problems.push(`${f} grew to ${n} lines (recorded ${cap}). Move code out of it instead of into it (see the header of this test).`);
}
if (problems.length) {
  console.error('file-size-ratchet: FAIL\n  ' + problems.join('\n  '));
  process.exit(1);
}
console.log(`file-size-ratchet.test: OK (${Object.keys(now).length} files over ${LIMIT} lines, none grew)`);
