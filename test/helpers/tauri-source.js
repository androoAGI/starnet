/* test/helpers/tauri-source.js — read the Rust desktop shell source across src-tauri/src/**.

   Wave 6A architectural foundation (mirrors test/helpers/source.js for sidecar/ and
   test/helpers/frontend-source.js for frontend/): lets static Rust contract tests survive
   decomposing src-tauri/src/main.rs into cohesive submodules without hardcoding main.rs. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_ROOT = path.resolve(__dirname, '..', '..');

function walkRs(dir, relBase, out) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
  catch (_) { return; }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    const abs = path.join(dir, ent.name);
    const rel = relBase ? relBase + '/' + ent.name : ent.name;
    if (ent.isDirectory()) walkRs(abs, rel, out);
    else if (ent.isFile() && ent.name.endsWith('.rs')) out.push({ rel: 'src-tauri/src/' + rel, abs });
  }
}

function tauriSourceFiles(root) {
  const base = path.join(root || DEFAULT_ROOT, 'src-tauri', 'src');
  const out = [];
  walkRs(base, '', out);
  out.sort((a, b) => {
    if (a.rel === 'src-tauri/src/main.rs') return -1;
    if (b.rel === 'src-tauri/src/main.rs') return 1;
    return a.rel.localeCompare(b.rel);
  });
  return out.map(f => ({ rel: f.rel, abs: f.abs, text: fs.readFileSync(f.abs, 'utf8') }));
}

function readTauriSource(opts) {
  const o = typeof opts === 'string' ? { root: opts } : (opts || {});
  const except = new Set(Array.isArray(o.except) ? o.except : []);
  return tauriSourceFiles(o.root)
    .filter(f => !except.has(f.rel))
    .map(f => f.text)
    .join('\n');
}

function readTauriMain(root) {
  return fs.readFileSync(path.join(root || DEFAULT_ROOT, 'src-tauri', 'src', 'main.rs'), 'utf8');
}

module.exports = { tauriSourceFiles, readTauriSource, readTauriMain };
