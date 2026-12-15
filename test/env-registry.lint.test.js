'use strict';
/* node test/env-registry.lint.test.js — Wave 5D fast lint guard for sidecar/env-registry.js.
   Walks every .js/.mjs file under sidecar/ (via test/helpers/source.js for .js so index.js is
   never read directly), extracts all static process.env.* / process.env['*'] / ENV('*') /
   envInt('*') / envOf('*') / firstEnv(...) / prefixLaneOn('*') reads, and fails if any read
   is missing from sidecar/env-registry.js. Also verifies the env-registry API and metadata quality. */

const fs = require('node:fs');
const path = require('node:path');
const A = require('./_assert.js');
const S = require('./helpers/source.js');
const REG = require('../sidecar/env-registry.js');
const limitsRegistry = require('../sidecar/limits-registry.js');
const providerRegistry = require('../sidecar/providers/registry.js');

const ROOT = path.resolve(__dirname, '..');
const SIDECAR_DIR = path.join(ROOT, 'sidecar');
const VALID_TYPES = new Set(['string', 'boolean', 'number', 'csv', 'json', 'path', 'url']);
const ENV_FN_FILES = new Set([
  'sidecar/edgetts.js',
  'sidecar/media-service.js',
  'sidecar/credential-store.js'
]);

function walkMjs(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!S.isSkippedDir(entry.name)) walkMjs(path.join(dir, entry.name), out);
    } else if (entry.isFile() && entry.name.endsWith('.mjs')) {
      const abs = path.join(dir, entry.name);
      const rel = path.relative(ROOT, abs).split(path.sep).join('/');
      out.push({ rel, text: fs.readFileSync(abs, 'utf8') });
    }
  }
  return out;
}

// Strip /* */ and // comments while preserving newlines (for accurate line numbers) and string literals.
function stripComments(src) {
  let out = '';
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    const nx = src[i + 1];
    if (ch === '/' && nx === '/') {
      while (i < src.length && src[i] !== '\n') { out += ' '; i++; }
      if (i < src.length) out += '\n';
      continue;
    }
    if (ch === '/' && nx === '*') {
      out += '  ';
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        out += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      if (i < src.length) { out += '  '; i++; }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const q = ch;
      out += ch;
      for (i++; i < src.length; i++) {
        out += src[i];
        if (src[i] === '\\' && i + 1 < src.length) { i++; out += src[i]; continue; }
        if (src[i] === q) break;
      }
      continue;
    }
    out += ch;
  }
  return out;
}

function extractEnvReads(rel, text) {
  const hits = [];
  const codeLines = stripComments(text).split('\n');
  for (let i = 0; i < codeLines.length; i++) {
    const ln = codeLines[i];
    const lineNo = i + 1;
    let m;

    const reDot = /\bprocess\.env\.([A-Za-z_][A-Za-z0-9_]*)\b/g;
    while ((m = reDot.exec(ln))) hits.push({ name: m[1], via: 'process.env.' + m[1], rel, line: lineNo });

    const reParenDot = /(?<![\w$])\(\s*[^()\n]*\|\|\s*process\.env\s*\)\.([A-Za-z_][A-Za-z0-9_]*)\b/g;
    while ((m = reParenDot.exec(ln))) hits.push({ name: m[1], via: '(...|process.env).' + m[1], rel, line: lineNo });

    const reBrk = /\bprocess\.env\[\s*['"]([^'"]+)['"]\s*\]/g;
    while ((m = reBrk.exec(ln))) hits.push({ name: m[1], via: "process.env['" + m[1] + "']", rel, line: lineNo });

    const reIn = /['"]([^'"]+)['"]\s+in\s+process\.env\b/g;
    while ((m = reIn.exec(ln))) hits.push({ name: m[1], via: "'" + m[1] + "' in process.env", rel, line: lineNo });

    const reEnv = /(?<![.\w$])ENV\(\s*['"]([A-Za-z0-9_]+)['"]\s*\)/g;
    while ((m = reEnv.exec(ln))) {
      hits.push({ name: 'STARNET_' + m[1], via: "ENV('" + m[1] + "')", rel, line: lineNo });
      hits.push({ name: 'SKYNET_' + m[1], via: "ENV('" + m[1] + "') alias", rel, line: lineNo });
    }

    const rePrefixLane = /(?<![.\w$])prefixLaneOn\(\s*['"]([A-Za-z0-9_]+)['"]\s*\)/g;
    while ((m = rePrefixLane.exec(ln))) {
      hits.push({ name: 'STARNET_' + m[1], via: "prefixLaneOn('" + m[1] + "')", rel, line: lineNo });
      hits.push({ name: 'SKYNET_' + m[1], via: "prefixLaneOn('" + m[1] + "') alias", rel, line: lineNo });
    }

    const reEnvInt = /\benvInt\(\s*['"]([A-Za-z0-9_]+)['"]/g;
    while ((m = reEnvInt.exec(ln))) hits.push({ name: m[1], via: "envInt('" + m[1] + "')", rel, line: lineNo });

    const reEnvOf = /\benvOf\(\s*['"]([A-Za-z0-9_]+)['"]\s*\)/g;
    while ((m = reEnvOf.exec(ln))) hits.push({ name: m[1], via: "envOf('" + m[1] + "')", rel, line: lineNo });

    const reFirstEnv = /\bfirstEnv\(\s*[^,]+,\s*\[([^\]]+)\]/g;
    while ((m = reFirstEnv.exec(ln))) {
      const inner = m[1];
      let sm;
      const reStr = /['"]([A-Za-z0-9_]+)['"]/g;
      while ((sm = reStr.exec(inner))) hits.push({ name: sm[1], via: "firstEnv(['" + sm[1] + "'])", rel, line: lineNo });
    }

    if (ENV_FN_FILES.has(rel)) {
      const reLocalEnv = /(?<![.\w$])env\(\s*['"]([A-Z0-9_]+)['"]\s*\)/g;
      while ((m = reLocalEnv.exec(ln))) {
        hits.push({ name: 'STARNET_' + m[1], via: "env('" + m[1] + "')", rel, line: lineNo });
        hits.push({ name: 'SKYNET_' + m[1], via: "env('" + m[1] + "') alias", rel, line: lineNo });
      }
    }
  }
  return hits;
}

// ---- 1. Registry structure & API invariants ----
A.ok(Object.isFrozen(REG.ENV_VARS), 'ENV_VARS is frozen');
A.ok(Object.isFrozen(REG.CATEGORIES), 'CATEGORIES is frozen');
A.ok(REG.KNOWN_ENV_NAMES instanceof Set, 'KNOWN_ENV_NAMES is a Set');

const keys = Object.keys(REG.ENV_VARS);
A.ok(keys.length >= 200, 'ENV_VARS catalogs all sidecar env vars (' + keys.length + ' canonical entries)');

const seenDescriptions = new Map();
const dupDescriptions = [];
const badEntries = [];
let aliasCount = 0;

for (const key of keys) {
  const meta = REG.ENV_VARS[key];
  if (!Object.isFrozen(meta)) badEntries.push(key + ': entry not frozen');
  if (meta.name !== key) badEntries.push(key + ': meta.name mismatch (' + meta.name + ')');
  if (!REG.CATEGORIES.includes(meta.category)) badEntries.push(key + ': invalid category ' + meta.category);
  if (!VALID_TYPES.has(meta.type)) badEntries.push(key + ': invalid type ' + meta.type);
  if (typeof meta.description !== 'string' || meta.description.trim().length < 8) {
    badEntries.push(key + ': empty or too-short description');
  } else {
    const norm = meta.description.trim().toLowerCase();
    if (seenDescriptions.has(norm)) dupDescriptions.push(key + ' duplicates ' + seenDescriptions.get(norm));
    else seenDescriptions.set(norm, key);
  }
  if (!REG.KNOWN_ENV_NAMES.has(key)) badEntries.push(key + ': missing from KNOWN_ENV_NAMES');
  if (!REG.isRegisteredEnv(key)) badEntries.push(key + ': isRegisteredEnv(key) returned false');
  if (REG.getEnvMeta(key) !== meta) badEntries.push(key + ': getEnvMeta(key) did not return canonical entry');

  if (meta.legacyAlias) {
    aliasCount++;
    if (!meta.legacyAlias.startsWith('SKYNET_')) {
      badEntries.push(key + ': unexpected legacyAlias ' + meta.legacyAlias);
    }
    if (!REG.KNOWN_ENV_NAMES.has(meta.legacyAlias)) {
      badEntries.push(key + ': legacyAlias missing from KNOWN_ENV_NAMES');
    }
    if (!REG.isRegisteredEnv(meta.legacyAlias)) {
      badEntries.push(key + ': isRegisteredEnv(legacyAlias) returned false');
    }
    if (REG.getEnvMeta(meta.legacyAlias) !== meta) {
      badEntries.push(key + ': getEnvMeta(' + meta.legacyAlias + ') did not resolve to ' + key);
    }
  }
}

A.eq(badEntries, [], 'all ENV_VARS entries are frozen, valid, and resolvable via canonical & legacy aliases');
A.eq(dupDescriptions, [], 'no duplicate descriptions across ENV_VARS');
A.ok(aliasCount >= 100, 'legacy SKYNET_* aliases are mapped for ENV()-backed STARNET_* vars (' + aliasCount + ' aliases)');
A.eq(REG.KNOWN_ENV_NAMES.size, keys.length + aliasCount, 'KNOWN_ENV_NAMES holds exact canonical + alias set');

// Category enumeration & listByCategory
let totalViaCategories = 0;
for (const cat of REG.CATEGORIES) {
  const list = REG.listByCategory(cat);
  A.ok(Array.isArray(list) && list.length > 0, 'category "' + cat + '" is populated (' + list.length + ')');
  A.ok(list.every(item => item.category === cat), 'listByCategory("' + cat + '") contains only matching entries');
  totalViaCategories += list.length;
}
A.eq(totalViaCategories, keys.length, 'listByCategory partitions ENV_VARS completely');
A.eq(REG.listByCategory('not-a-category'), [], 'listByCategory returns [] for unknown category');
A.eq(REG.listByCategory(null), [], 'listByCategory returns [] for non-string input');

// Direct lookup edge cases & secret tagging
A.eq(REG.getEnvMeta('STARNET_PORT').default, 8787, 'getEnvMeta("STARNET_PORT") returns port metadata');
A.eq(REG.getEnvMeta('SKYNET_PORT'), REG.ENV_VARS.STARNET_PORT, 'getEnvMeta("SKYNET_PORT") resolves legacy alias');
A.eq(REG.getEnvMeta('UNREGISTERED_FAKE_VAR_999'), null, 'getEnvMeta returns null for unknown var');
A.eq(REG.getEnvMeta(''), null, 'getEnvMeta returns null for empty string');
A.eq(REG.getEnvMeta(null), null, 'getEnvMeta returns null for null');
A.eq(REG.isRegisteredEnv('UNREGISTERED_FAKE_VAR_999'), false, 'isRegisteredEnv returns false for unknown var');
A.eq(REG.isRegisteredEnv(undefined), false, 'isRegisteredEnv returns false for non-string');

for (const secretName of [
  'STARNET_API_TOKEN',
  'STARNET_IPC_TOKEN',
  'STARNET_CONNECTOR_ENCRYPTION_KEY',
  'STARNET_CREDITS_TOKEN',
  'STARNET_CHANNEL_WEBHOOK_SECRET',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'STARNET_TELEGRAM_TOKEN'
]) {
  const meta = REG.getEnvMeta(secretName);
  A.ok(meta && meta.secret === true, secretName + ' is marked secret: true');
}

// ---- 2. Source scan over sidecar/**/*.js and sidecar/**/*.mjs ----
const sourceFiles = S.sidecarSourceFiles().concat(walkMjs(SIDECAR_DIR, []))
  .filter(f => f.rel !== 'sidecar/env-registry.js');
A.ok(sourceFiles.length > 400, 'scanner inspects the full sidecar tree (' + sourceFiles.length + ' files)');

const missing = [];
const seenMissing = new Set();
let totalReads = 0;

for (const file of sourceFiles) {
  const reads = extractEnvReads(file.rel, file.text);
  totalReads += reads.length;
  for (const r of reads) {
    if (!REG.isRegisteredEnv(r.name)) {
      const key = r.name + '@' + r.rel + ':' + r.line;
      if (!seenMissing.has(key)) {
        seenMissing.add(key);
        missing.push(r.name + ' (' + r.via + ' at ' + r.rel + ':' + r.line + ')');
      }
    }
  }
}

A.ok(totalReads > 300, 'scanner found static env reads across sidecar (' + totalReads + ' reads)');
A.eq(
  missing,
  [],
  'every env var read in sidecar/ must be registered in sidecar/env-registry.js — add missing entries there:\n  ' +
    missing.join('\n  ')
);

// ---- 3. Cross-check limits-registry.js and providers/registry.js ----
const missingLimits = [];
for (const row of limitsRegistry.ROWS) {
  if (!row.env) continue;
  for (const full of ['STARNET_' + row.env, 'SKYNET_' + row.env]) {
    if (!REG.isRegisteredEnv(full)) missingLimits.push(full + ' (limits-registry.js:' + row.key + ')');
  }
}
A.eq(missingLimits, [], 'every limits-registry.js env knob is registered in sidecar/env-registry.js');

const missingProviders = [];
for (const profile of providerRegistry.listProviderProfiles()) {
  for (const [field, val] of Object.entries(profile)) {
    if (!/env/i.test(field)) continue;
    const names = Array.isArray(val) ? val : (typeof val === 'string' ? [val] : []);
    for (const name of names) {
      if (!REG.isRegisteredEnv(name)) missingProviders.push(name + ' (providers/registry.js:' + profile.id + '.' + field + ')');
    }
  }
}
A.eq(missingProviders, [], 'every providers/registry.js env var is registered in sidecar/env-registry.js');

// ---- 4. Extractor self-checks (ensure scanner catches planted reads & ignores comments) ----
const planted = [
  'const a = process.env.STARNET_UNLISTED_FOO;',
  "const b = process.env['STARNET_UNLISTED_BAR'];",
  "const c = ENV('UNLISTED_BAZ');",
  'const d = (env || process.env).STARNET_UNLISTED_PAREN;',
  'const e = helper(o.env || process.env).map(x => x);',
  '// process.env.COMMENTED_OUT_SHOULD_IGNORE',
  '/* ENV("BLOCK_COMMENT_IGNORE") */'
].join('\n');
const plantedNames = extractEnvReads('sidecar/_fixture.js', planted).map(x => x.name);
A.ok(plantedNames.includes('STARNET_UNLISTED_FOO'), 'extractor catches process.env.NAME');
A.ok(plantedNames.includes('STARNET_UNLISTED_BAR'), "extractor catches process.env['NAME']");
A.ok(plantedNames.includes('STARNET_UNLISTED_BAZ') && plantedNames.includes('SKYNET_UNLISTED_BAZ'), "extractor catches ENV('SUFFIX') and its SKYNET_ alias");
A.ok(plantedNames.includes('STARNET_UNLISTED_PAREN'), 'extractor catches (env || process.env).NAME');
A.ok(!plantedNames.includes('map'), 'extractor ignores method calls on fn(o.env || process.env).map');
A.ok(!plantedNames.includes('COMMENTED_OUT_SHOULD_IGNORE'), 'extractor ignores single-line comments');
A.ok(!plantedNames.includes('BLOCK_COMMENT_IGNORE'), 'extractor ignores block comments');

A.report('env-registry.lint.test');
