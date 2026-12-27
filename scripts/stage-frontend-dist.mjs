#!/usr/bin/env node
/* stage-frontend-dist.mjs — stage the SHIPPED frontend for the desktop bundle.
 *
 * Tauri embeds application code from `frontend-embed`; media ships once in the
 * `frontend-dist` resource tree shared with the sidecar browser mirror.
 * Previously, Tauri embedded every byte of the staged frontend into the executable. Since the 2026-09 station
 * remaster, `frontend/assets/industrial/` also carries the art SOURCES the remaster was calibrated from
 * (review batches, camera audits, calibration sheets: ~1 GB of 2K PNGs) next to the ~200 MB the app
 * actually loads at runtime. Embedding all of it produced a 926 MB executable and made NSIS fail
 * ("error mmapping file … out of range"); the 0.11.2 executable was 18 MB.
 *
 * This script mirrors `frontend/` into `src-tauri/frontend-dist/` (gitignored, regenerated on every
 * build) and drops ONLY the industrial review/source folders that no runtime code path requests. The
 * kept set is the runtime evidence, not a guess:
 *   · `assets/industrial/*.png` (root)          — industrialtextures.js loads shell/floor/wall packs here
 *   · `assets/industrial/remaster/`              — industrialtextures.js floors/walls/workstation facings
 *   · `assets/industrial/projection-correction/` — propremaster.js default ROOT (DENSITY 6) + manifest
 *   · `assets/industrial/complete-sheet/`        — referenced by projection-correction/manifest.json
 *   · `assets/industrial/calibration/`           — crate.png is required by industrialtextures.js
 *   · every other frontend path unchanged (sprites, brand, fonts, sfx, app/, css/, js/, review pages)
 * Anything else under `assets/industrial/<dir>/` (approved-sheet, batch02, batch03, props-v2, props-v3, catalog-*,
 * camera-audit, scale-calibration, parallel-0914, capability-*, tactical-table-polish,
 * sharpness-restoration, …) is calibration/review material consumed by tests and review pages only.
 * The browser/dev sidecar keeps serving the full `frontend/` tree, so nothing changes outside the
 * packaged desktop app.
 *
 * Usage:  node scripts/stage-frontend-dist.mjs          # stage (rm + copy), print the receipt
 *         node scripts/stage-frontend-dist.mjs --check  # print what would be excluded, write nothing
 */
import { cpSync, rmSync, mkdirSync, existsSync, statSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertBundleSources } from './lib/bundle-source-integrity.mjs';
import { assertEngineFloor } from './lib/engine-floor.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, '..');
export const SRC = join(ROOT, 'frontend');
export const DEST = join(ROOT, 'src-tauri', 'frontend-dist');
export const EMBED = join(ROOT, 'src-tauri', 'frontend-embed');

// industrial subfolders the runtime requests (see header). Root-level files under assets/industrial always ship.
export const KEEP_INDUSTRIAL = Object.freeze(['projection-correction', 'remaster', 'complete-sheet', 'calibration']);

// Non-industrial dev/study folders never requested by the packaged station app.
const DROP_DEV_ASSET_DIRS = Object.freeze(['assets/agent-demo/', 'assets/agent-animation-0914/', 'assets/skin-study-0914/']);
// Superseded v1/v2 industrial PNGs replaced by newer revisions in industrialtextures.js (verified by frontend-dist-staging.test.js).
const SUPERSEDED_INDUSTRIAL = new Set([
  'assets/industrial/shell-insulation.png', 'assets/industrial/shell-insulation-v2.png',
  'assets/industrial/shell-monocoque.png', 'assets/industrial/shell-timber.png', 'assets/industrial/shell-clapboard.png',
  'assets/industrial/shell-shingle.png', 'assets/industrial/shell-brick.png', 'assets/industrial/shell-stone.png',
  'assets/industrial/shell-stucco.png', 'assets/industrial/shell-curtain.png', 'assets/industrial/shell-hedge.png',
  'assets/industrial/shell-thermal.png', 'assets/industrial/shell-heatsink.png', 'assets/industrial/shell-truss.png',
  'assets/industrial/shell-louver.png', 'assets/industrial/shell-ceramic.png',
  'assets/industrial/remaster/shell.png',
  'assets/industrial/remaster/floors/basalt.png', 'assets/industrial/remaster/floors/rubber.png', 'assets/industrial/remaster/floors/soft.png',
  'assets/industrial/remaster/walls/bulkhead.png', 'assets/industrial/remaster/walls/bulkhead-v2.png',
  'assets/industrial/remaster/walls/courses.png', 'assets/industrial/remaster/walls/courses-v2.png',
  'assets/industrial/remaster/walls/panelled.png', 'assets/industrial/remaster/walls/panelled-v2.png',
  'assets/industrial/remaster/walls/pipework.png', 'assets/industrial/remaster/walls/pipework-v2.png',
  'assets/industrial/remaster/walls/ribbed.png', 'assets/industrial/remaster/walls/ribbed-v2.png',
  'assets/industrial/remaster/walls/service.png', 'assets/industrial/remaster/walls/service-v2.png'
]);

/** Should this frontend-relative path (posix separators) be staged into the bundle? */
export function shouldStage(rel) {
  const p = String(rel).split('\\').join('/').replace(/^\/+/, '');
  for (const prefix of DROP_DEV_ASSET_DIRS) if (p === prefix.slice(0, -1) || p.startsWith(prefix)) return false;
  if (SUPERSEDED_INDUSTRIAL.has(p)) return false;
  const m = p.match(/^assets\/industrial\/([^/]+)(\/|$)/);
  if (!m) return true;                       // everything outside assets/industrial ships verbatim
  const first = m[1];
  if (!m[2]) return true;                     // a root-level file (shell.png, wall-*.png, *.md) ships
  // Work and Build request these two endpoints dynamically. Keep the directory
  // traversable without shipping the design sources or previous revisions.
  if (first === 'dispatch-polish') return /^assets\/industrial\/dispatch-polish\/(?:(?:intake|outbox)\.png)?$/.test(p);
  return KEEP_INDUSTRIAL.includes(first);     // a subfolder ships only when the runtime loads from it
}

function walk(dir, rel, onFile) {
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name), r = rel ? rel + '/' + name : name;
    const st = statSync(abs);
    if (st.isDirectory()) walk(abs, r, onFile);
    else onFile(r, st.size);
  }
}

export function plan(src = SRC, shared = join(ROOT, 'shared')) {
  const catalog = join(shared, 'specialties.js');
  if (!existsSync(catalog) || !statSync(catalog).isFile()) throw new Error('shared specialty catalog missing: ' + catalog);
  // Workflow ports are assembled dynamically, so a static URL check won't find
  // them. Match exact case and require the shipped media, even on Windows.
  const required = new Set(['assets/industrial/dispatch-polish/intake.png',
    'assets/industrial/dispatch-polish/outbox.png', 'assets/fonts/vt323.woff2']);
  const kept = { files: 0, bytes: 0 }, dropped = { files: 0, bytes: 0, dirs: new Map() };
  walk(src, '', (rel, size) => {
    if (rel === 'shared/specialties.js') return; // staging replaces any stale copy with the authority
    if (shouldStage(rel)) { if (size) required.delete(rel); kept.files++; kept.bytes += size; return; }
    dropped.files++; dropped.bytes += size;
    const dir = rel.split('/').slice(0, 3).join('/');
    dropped.dirs.set(dir, (dropped.dirs.get(dir) || 0) + size);
  });
  if (required.size) throw new Error('Missing required desktop media: ' + [...required].join(', '));
  kept.files++; kept.bytes += statSync(catalog).size;
  return { kept, dropped };
}

export function stage({ src = SRC, dest = DEST, embed = dest === DEST ? EMBED : dest + '-embed', shared = join(ROOT, 'shared'), log = console.log } = {}) {
  if (!existsSync(src)) throw new Error('frontend source missing: ' + src);
  const catalog = join(shared, 'specialties.js');
  for (const dir of KEEP_INDUSTRIAL) {
    if (!existsSync(join(src, 'assets', 'industrial', dir))) throw new Error('runtime asset folder missing from frontend/assets/industrial: ' + dir);
  }
  const p = plan(src, shared); // dry-run and build share the same preflight and exact byte accounting
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(src, dest, {
    recursive: true,
    filter: (s) => {
      const rel = relative(src, s);
      if (!rel) return true;
      const posix = rel.split(sep).join('/');
      // a dropped FOLDER must not be created empty: ask the rule with a trailing slash so
      // `assets/industrial/batch03` is judged as the subfolder it is, not as a root-level file.
      return shouldStage(statSync(s).isDirectory() ? posix + '/' : posix);
    }
  });
  // Boot data is embedded alongside the page, not fetched from the engine port.
  // Copy from the shared authority on EVERY build; do not maintain a second catalog.
  mkdirSync(join(dest, 'shared'), { recursive: true });
  cpSync(catalog, join(dest, 'shared', 'specialties.js'));
  const embedded = stageEmbedded(dest, embed);
  log(`embedded application: ${embedded.bytes} bytes; loose media: ${embedded.mediaBytes} bytes (one copy)`);
  const mb = (b) => (b / 1048576).toFixed(1) + ' MB';
  log('stage-frontend-dist: ' + p.kept.files + ' file(s) / ' + mb(p.kept.bytes) + ' staged → ' + dest);
  log('  dropped review/source art: ' + p.dropped.files + ' file(s) / ' + mb(p.dropped.bytes));
  for (const [dir, bytes] of [...p.dropped.dirs].sort((a, b) => b[1] - a[1]).slice(0, 12)) log('    - ' + dir + '  ' + mb(bytes));
  return p;
}

// HTML/scripts stay embedded so Tauri still performs its normal CSP/nonces and
// local-origin IPC setup. Large media is read from the SAME resource tree used
// by the browser mirror. The build-time allowlist prevents arbitrary file reads.
export function stageEmbedded(staged = DEST, embed = EMBED) {
  rmSync(embed, { recursive: true, force: true });
  mkdirSync(embed, { recursive: true });
  cpSync(staged, embed, { recursive: true, filter: file => {
    const rel = relative(staged, file).split(sep).join('/');
    return rel !== 'assets' && !rel.startsWith('assets/');
  } });
  const keys = [];
  let mediaBytes = 0, bytes = 0;
  walk(staged, '', (rel, size) => {
    if (rel.startsWith('assets/')) { keys.push('/' + rel); mediaBytes += size; }
    else bytes += size;
  });
  writeFileSync(join(embed, 'loose-assets.json'), JSON.stringify(keys.sort()) + '\n');
  return { bytes, mediaBytes, keys };
}

const isMain = (() => { try { return process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href; } catch { return false; } })();
if (isMain) {
  if (process.argv.includes('--check')) {
    const p = plan();
    const mb = (b) => (b / 1048576).toFixed(1) + ' MB';
    console.log('would stage ' + p.kept.files + ' file(s) / ' + mb(p.kept.bytes) + '; would drop ' + p.dropped.files + ' file(s) / ' + mb(p.dropped.bytes));
    for (const [dir, bytes] of [...p.dropped.dirs].sort((a, b) => b[1] - a[1])) console.log('  - ' + dir + '  ' + mb(bytes));
  } else {
    // every bundle path (desktop:build, desktop:dev, both CI workflows) stages here, before `tauri build` copies the
    // tauri.conf.json resource trees verbatim: an empty or missing module stops the build instead of shipping (85f602c4)
    const integrity = assertBundleSources({ root: ROOT });
    console.log('bundle sources: no empty or missing code file in ' + integrity.trees.join(', ')
      + (integrity.gitChecked ? ' (checked against git)' : ' (git unavailable: empty code files only)')
      + (integrity.thirdParty.length ? '; third-party, not held to the empty-file rule: ' + integrity.thirdParty.join(', ') : ''));
    // the one web-engine floor (scripts/lib/engine-floor.json): a tauri.conf.json minimum or a bootguard.js FLOOR that
    // disagrees with it stops the build, naming the file and the floor's value
    const engine = assertEngineFloor({ root: ROOT });
    console.log('engine floor: Safari ' + engine.safari + ' / macOS ' + engine.macos + ' (tauri.conf.json and bootguard.js agree; probes ' + engine.probes.join(', ') + ')');
    stage();
  }
}
