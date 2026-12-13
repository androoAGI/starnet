'use strict';
/* test/helpers/frontend-source.js — read StarNet frontend source as TEXT, wherever the code lives.

   WHY THIS EXISTS (Wave 0A, 2026-12-09): over 1,000 test files directly read frontend/app/stationui.js,
   chat.js, world.js, build.js, app.js, or frontend/css/*.css as raw text. Mirroring test/helpers/source.js
   (which unlocked sidecar/index.js extraction), this helper abstracts file location so Waves 3-5 can extract
   windows, split monoliths, consolidate CSS, and move frontend/app/*.js into domain subdirectories without
   breaking hundreds of source-lock tests on every lane.

   Key exports:
     - frontendSourceFiles()                -> [{ rel, text }] for all runtime frontend JS (sorted)
     - readFrontendSource(options)          -> concatenated runtime JS with per-file markers
     - readFrontendDomain(domain)           -> primary file first + its domain modules ('stationui'|'chat'|'world'|'build'|'app'|'css')
     - locateFrontendFunction(name, domain) -> { rel, index } or null
     - frontendFunctionSource(name, domain) -> sliced function declaration body or ''
     - frontendFileContaining(needle, dom)  -> first matching rel path or null
     - readFrontendFile(rel)                -> reads exact rel, or unique basename match under frontend/app/ */

const fs = require('fs');
const path = require('path');
const {
  functionSourceIn,
  liftProp,
  callRegion,
  liftValues,
  objectProps
} = require('./source.js');

// Captured at load: a later fs mock in a test must never poison source reads.
const readFileSync = fs.readFileSync;
const readdirSync = fs.readdirSync;
const existsSync = fs.existsSync;

const ROOT = path.resolve(__dirname, '..', '..');
const FRONTEND_DIR = path.join(ROOT, 'frontend');
const APP_DIR = path.join(FRONTEND_DIR, 'app');
const JS_DIR = path.join(FRONTEND_DIR, 'js');
const CSS_DIR = path.join(FRONTEND_DIR, 'css');

const SKIPPED_FILES = new Set([
  'frontend/app/prop-catalog-data.js',
  'frontend/app/prop-catalog-fixture.js',
  'frontend/app/authored-surface-calibration.js',
  'frontend/app/authored-machine-review.js',
  'frontend/app/prop-atlas.js',
  'frontend/app/prop-room-review.js'
]);

const APP_CSS_FILES = [
  'frontend/css/app.css',
  'frontend/css/app-features.css',
  'frontend/css/app-windows.css'
];

function isSkippedDir(name) {
  return name === 'node_modules' || name.startsWith('.') || name === 'assets' || name === 'dev';
}

function walkExt(dir, ext, out) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!isSkippedDir(entry.name)) walkExt(abs, ext, out);
    } else if (entry.isFile() && entry.name.endsWith(ext)) {
      const rel = path.relative(ROOT, abs).split(path.sep).join('/');
      if (!SKIPPED_FILES.has(rel)) out.push(rel);
    }
  }
  return out;
}

let jsFilesCache = null;
let cssFilesCache = null;
const textCache = new Map();

function frontendSourceFiles() {
  if (!jsFilesCache) {
    const rels = walkExt(APP_DIR, '.js', []).concat(walkExt(JS_DIR, '.js', [])).sort();
    jsFilesCache = rels.map(rel => ({ rel, text: readFileSync(path.join(ROOT, rel), 'utf8') }));
  }
  return jsFilesCache;
}

function frontendCssFiles() {
  if (!cssFilesCache) {
    const allRels = walkExt(CSS_DIR, '.css', []).sort();
    const indexHtmlPath = path.join(FRONTEND_DIR, 'index.html');
    const ordered = [];
    const seen = new Set();
    if (existsSync(indexHtmlPath)) {
      const html = readFileSync(indexHtmlPath, 'utf8');
      for (const m of html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="(css\/[^"?#]+)/g)) {
        const rel = 'frontend/' + m[1];
        if (!seen.has(rel) && allRels.includes(rel)) { seen.add(rel); ordered.push(rel); }
      }
    }
    for (const rel of allRels) if (!seen.has(rel)) ordered.push(rel);
    cssFilesCache = ordered.map(rel => ({ rel, text: readFileSync(path.join(ROOT, rel), 'utf8') }));
  }
  return cssFilesCache;
}

function marker(rel) {
  return '/* ---- ' + rel + ' ---- */\n';
}

function joinFiles(files) {
  return files.map(f => marker(f.rel) + f.text).join('\n');
}

const DOMAIN_RULES = {
  stationui: {
    primary: ['frontend/app/stationui.js'],
    match: rel => rel.startsWith('frontend/app/windows/') || /^frontend\/app\/(?:ui\/)?easy[^/]*\.js$/.test(rel) || rel === 'frontend/app/stationui.js'
  },
  chat: {
    primary: ['frontend/app/chat.js'],
    match: rel => rel === 'frontend/app/chat.js' || rel.startsWith('frontend/app/comms/') ||
      /^frontend\/app\/(?:chat[-.]|turn|history|voice|group-chat|delegated|needsyou|steering-message|steadyview|beatcard|comms-visual)/.test(rel)
  },
  world: {
    primary: ['frontend/app/world.js'],
    match: rel => rel === 'frontend/app/world.js' || rel.startsWith('frontend/app/world/') ||
      /^frontend\/app\/(?:world|stationbake|propsprites|propremaster|spacebg|terrain|industrialtextures|arrival|toolprops|propanchor|waitanchor)/.test(rel)
  },
  build: {
    primary: ['frontend/app/build.js'],
    match: rel => rel === 'frontend/app/build.js' || rel.startsWith('frontend/app/build/') ||
      /^frontend\/app\/(?:build|stationbuilder|stationdesign|workflowpanel|pipeline|conveyor|line|ghostline|roomstyles|roompresets|planpreview|stationtemplates|communitymaps)/.test(rel)
  },
  app: {
    primary: ['frontend/app/app.js'],
    match: rel => rel === 'frontend/app/app.js' || rel.startsWith('frontend/app/core/') ||
      /^frontend\/app\/(?:app|connect|harness|save|cloudsave|bootguard|legacymigrate|queryspine|apiticket|pollgate)\.js$/.test(rel)
  }
};

function domainFiles(domain) {
  if (!domain) return frontendSourceFiles();
  if (domain === 'css') return frontendCssFiles();
  const rule = DOMAIN_RULES[domain];
  if (!rule) throw new Error('frontend-source: unknown domain "' + domain + '"');
  const all = frontendSourceFiles();
  const matched = all.filter(f => rule.match(f.rel));
  const primarySet = new Set(rule.primary);
  const primaries = rule.primary.map(p => matched.find(f => f.rel === p)).filter(Boolean);
  const rest = matched.filter(f => !primarySet.has(f.rel));
  return primaries.concat(rest);
}

function readFrontendSource(options) {
  const mode = process.env.STARNET_FRONTEND_SOURCE_AUDIT || '';
  const except = (options && options.except ? options.except.slice() : []).sort();
  const files = frontendSourceFiles();
  for (const rel of except) {
    if (!files.some(f => f.rel === rel)) throw new Error('readFrontendSource: except names no frontend file: ' + rel);
  }
  const key = 'all|' + mode + '|' + except.join(',');
  if (textCache.has(key)) return textCache.get(key);
  const kept = files.filter(f => !except.includes(f.rel));
  const text = mode === 'empty' ? '' : joinFiles(kept);
  textCache.set(key, text);
  return text;
}

function readFrontendDomain(domain, options) {
  const except = (options && options.except ? options.except.slice() : []).sort();
  const key = 'dom|' + domain + '|' + except.join(',');
  if (textCache.has(key)) return textCache.get(key);
  const files = domainFiles(domain).filter(f => !except.includes(f.rel));
  const text = joinFiles(files);
  textCache.set(key, text);
  return text;
}

/** Read the modular app*.css family (app.css + app-features.css + app-windows.css) in exact cascade order. */
function readAppCss() {
  const key = 'appCss';
  if (textCache.has(key)) return textCache.get(key);
  const files = APP_CSS_FILES
    .filter(rel => existsSync(path.join(ROOT, rel)))
    .map(rel => ({ rel, text: readFileSync(path.join(ROOT, rel), 'utf8') }));
  const text = joinFiles(files);
  textCache.set(key, text);
  return text;
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function declarationRe(name) {
  const n = escapeRe(name);
  return new RegExp(
    '(?:^|[^\\w$.])((?:async\\s+)?function\\s*\\*?\\s*' + n + '\\s*\\(' +
    '|(?:const|let|var)\\s+' + n + '\\s*=\\s*(?:async\\s+)?(?:function\\b|\\([^)]*\\)\\s*=>|[\\w$]+\\s*=>))', 'm');
}

function locateFrontendFunction(name, domain) {
  const re = declarationRe(name);
  for (const file of domainFiles(domain)) {
    const m = re.exec(file.text);
    if (m) return { rel: file.rel, index: m.index + m[0].indexOf(m[1]) };
  }
  return null;
}

function frontendFunctionSource(name, domain) {
  const at = locateFrontendFunction(name, domain);
  if (!at) return '';
  const file = domainFiles(domain).find(f => f.rel === at.rel);
  return file ? functionSourceIn(file.text, name) : '';
}

function frontendFileContaining(needle, domain) {
  for (const file of domainFiles(domain)) {
    const hit = needle instanceof RegExp
      ? new RegExp(needle.source, needle.flags.replace('g', '')).test(file.text)
      : file.text.includes(needle);
    if (hit) return file.rel;
  }
  return null;
}

/** Resolve a frontend path even after Wave 5 moves frontend/app/<name>.js into frontend/app/<subdir>/<name>.js. */
function readFrontendFile(rel) {
  const norm = String(rel).replace(/\\/g, '/').replace(/^\.\//, '');
  const exact = path.join(ROOT, norm);
  if (existsSync(exact)) return readFileSync(exact, 'utf8');
  const base = path.posix.basename(norm);
  const pool = norm.endsWith('.css') ? frontendCssFiles() : frontendSourceFiles();
  const hits = pool.filter(f => path.posix.basename(f.rel) === base);
  if (hits.length === 1) return hits[0].text;
  throw new Error('readFrontendFile: cannot resolve "' + rel + '" (' + hits.length + ' basename matches)');
}

const PROPSPRITES_PARTS = [
  'frontend/app/propsprites-work.js',
  'frontend/app/propsprites-furniture.js',
  'frontend/app/propsprites-decor.js',
  'frontend/app/propsprites-rooms.js'
];

/** Concatenated PropSprites runtime source in browser load order (painter parts + core shell), for VM tests. */
function readPropSpritesSource() {
  return PROPSPRITES_PARTS.concat(['frontend/app/propsprites.js'])
    .map(rel => readFileSync(path.join(ROOT, rel), 'utf8'))
    .join('\n');
}

module.exports = {
  APP_CSS_FILES,
  frontendSourceFiles,
  frontendCssFiles,
  readFrontendSource,
  readFrontendDomain,
  readAppCss,
  locateFrontendFunction,
  frontendFunctionSource,
  frontendFileContaining,
  readFrontendFile,
  PROPSPRITES_PARTS,
  readPropSpritesSource,
  functionSourceIn,
  liftProp,
  callRegion,
  liftValues,
  objectProps,
  isSkippedDir
};
