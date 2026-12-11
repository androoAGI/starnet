#!/usr/bin/env node
/*
 * sync-website-app.mjs — keep website embed metadata & generated registries in sync (`npm run sync:website`)
 *
 * WHY THIS EXISTS. website/app/ used to hold a ~1.47 GB tracked duplicate of frontend/ (17,034 files).
 * scripts/stage-website-deploy.mjs now stages website-deploy/app/ directly from frontend/ at deploy time,
 * so the repo tracks ONLY the two embed-only assets under website/app/ (demo-boot.js, demo.css).
 *
 * What this script still enforces and syncs:
 *   1. frontend/app/provider-registry.js matches sidecar/providers/registry.js (single authority);
 *   2. website/app/demo-boot.js embeds the exact starterDoc() layout + hash from frontend/app/worldmodel.js;
 *   3. embedIndexHtml(frontend/index.html) succeeds — zero third-party font URLs, and demo.css + demo-boot.js
 *      inject cleanly ahead of the first <script src="app/..."> tag;
 *   4. website/app/ contains ONLY the embed-only assets (no stale mirrored frontend/ files lingering).
 *
 * Usage:
 *   node scripts/sync-website-app.mjs           # update generated registry/starter + prune stale mirror files
 *   node scripts/sync-website-app.mjs --check   # verify only; exit 1 if stale or mirrored files linger
 */
import { readFileSync, writeFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { join, dirname, resolve, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'frontend');
const DEST = join(ROOT, 'website', 'app');

// Files that live ONLY in the website embed. Tracked under website/app/, never sourced from frontend/.
export const WEBSITE_ONLY = new Set(['demo-boot.js', 'demo.css']);

export const EMBED_TAGS =
  '<link rel="stylesheet" href="demo.css?v=20260921"><!-- WEBSITE EMBED ONLY: camera viewport without duplicate page glass -->\n' +
  '<script src="demo-boot.js?v=20261014-crew-scene"></script><!-- WEBSITE EMBED ONLY: seeds the captured demo save + DEV seam before any store reads -->';

// Pure transform of frontend/index.html -> staged website-deploy/app/index.html.
export function embedIndexHtml(src) {
  let out = src;

  // 1. Fonts. Public site promises ZERO third-party requests; VT323 ships locally as woff2.
  if (/fonts\.googleapis\.com|fonts\.gstatic\.com/.test(out)) {
    throw new Error('index.html: a third-party font request survived — the public site promises zero third-party requests');
  }

  // 2. Inject the embed tags before the FIRST app script (demo-boot must precede any store read).
  const firstApp = out.indexOf('<script src="app/');
  if (firstApp < 0) {
    throw new Error('index.html: no <script src="app/..."> found — cannot place demo-boot ahead of the first store read');
  }
  out = out.slice(0, firstApp) + EMBED_TAGS + '\n' + out.slice(firstApp);
  return out;
}

function walk(dir, base = dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, base, out);
    else out.push(relative(base, p).split(sep).join('/'));
  }
  return out;
}

function fail(msg) { console.error('sync-website-app: ' + msg); process.exit(1); }

function pruneEmptyDirs(dir, rootDir) {
  if (!existsSync(dir)) return;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) pruneEmptyDirs(join(dir, e.name), rootDir);
  }
  if (dir !== rootDir && readdirSync(dir).length === 0) {
    try { rmSync(dir, { recursive: true }); } catch (_) {}
  }
}

export function runSync({ check = false, root = ROOT } = {}) {
  const srcDir = join(root, 'frontend');
  const destDir = join(root, 'website', 'app');

  // 1. Provider registry mirror (sidecar -> frontend).
  const registrySource = readFileSync(join(root, 'sidecar/providers/registry.js'));
  const registryTarget = join(srcDir, 'app/provider-registry.js');
  let registryCurrent;
  try { registryCurrent = readFileSync(registryTarget); } catch (_) { registryCurrent = null; }
  if (!registryCurrent || !registrySource.equals(registryCurrent)) {
    if (check) { console.error('provider registry copy is stale; run npm run sync:website'); process.exit(1); }
    writeFileSync(registryTarget, registrySource);
  }

  // 2. Embed-only files exist and do not collide with frontend/.
  for (const only of WEBSITE_ONLY) {
    if (!existsSync(join(destDir, only))) fail('website/app/' + only + ' is missing — the embed cannot boot without it');
    if (existsSync(join(srcDir, only))) fail('frontend/' + only + ' collides with a website-only file — rename one of them');
  }

  // 3. Starter layout embedded in website/app/demo-boot.js matches frontend/app/worldmodel.js.
  const require = createRequire(import.meta.url);
  const starter = require(join(srcDir, 'app', 'worldmodel.js')).starterDoc();
  starter.meta.createdAt = 0;
  const demoPath = join(destDir, 'demo-boot.js');
  const demoSource = readFileSync(demoPath, 'utf8');
  const stationAnchor = /  var DEMO_STATION = .*; \/\/ GENERATED STARTER/;
  if (!stationAnchor.test(demoSource)) throw new Error('Missing generated starter anchor in demo-boot.js');
  const starterJson = JSON.stringify(starter);
  const starterRevision = 'starter-' + createHash('sha256').update(starterJson).digest('hex').slice(0, 16);
  const revisionAnchor = /  var DEMO_REV = '[^']+';/;
  if (!revisionAnchor.test(demoSource)) throw new Error('Missing demo revision anchor');
  const expectedDemo = demoSource.replace(stationAnchor,
    '  var DEMO_STATION = ' + starterJson + '; // GENERATED STARTER')
    .replace(revisionAnchor, "  var DEMO_REV = '" + starterRevision + "';");
  let demoUpdated = false;
  if (expectedDemo !== demoSource) {
    if (check) { console.error('website-app-sync: starter layout is stale; run npm run sync:website'); process.exit(1); }
    writeFileSync(demoPath, expectedDemo);
    demoUpdated = true;
  }

  // 4. Verify index.html transforms cleanly for website-deploy/app/index.html.
  try {
    embedIndexHtml(readFileSync(join(srcDir, 'index.html'), 'utf8'));
  } catch (err) {
    fail(err.message);
  }

  // 5. Ensure no mirrored frontend/ files linger inside website/app/ (deploy stages from frontend/ directly).
  const extras = walk(destDir).filter(rel => !WEBSITE_ONLY.has(rel));
  if (extras.length) {
    if (check) {
      console.error('website-app-sync: STALE — unexpected mirrored file(s) in website/app/ (stage-website-deploy.mjs reads frontend/ directly)');
      for (const f of extras.slice(0, 20)) console.error('  unexpected in website/app/: ' + f);
      if (extras.length > 20) console.error('  ...and ' + (extras.length - 20) + ' more');
      console.error('Run: npm run sync:website');
      process.exit(1);
    }
    for (const rel of extras) {
      try { rmSync(join(destDir, rel)); } catch (_) {}
    }
    pruneEmptyDirs(destDir, destDir);
  }

  if (check) {
    console.log('website-app-sync: OK — provider registry, demo-boot starter, and embed transform verified (' + WEBSITE_ONLY.size + ' embed-only files; deploy stages app directly from frontend/)');
  } else {
    console.log('website-app-sync: synced' + (demoUpdated ? ' demo-boot.js' : '') + (extras.length ? ', pruned ' + extras.length + ' stale mirror file(s)' : '') +
      ' (preserved ' + WEBSITE_ONLY.size + ' embed-only files; deploy stages app directly from frontend/)');
  }
}

const isMain = (() => { try { return process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href; } catch { return false; } })();
if (isMain) runSync({ check: process.argv.includes('--check') });
