/* test/helpers/route-table.js — the station's routes, read from source across index.js, sidecar/routes/**, and sidecar/http/**.

   mutatingRoutes(root) -> [{ key, method, match, handler, file, body }]
   allRoutes(root)      -> same shape including GET/HEAD/OPTIONS
     · every ROUTES entry in sidecar/index.js plus route modules in sidecar/routes/** and sidecar/http/**
       (supports both legacy `{ m, exact|qsplit|prefix|qprefix|rx|qrx, h }` and Wave 0B declarative
       `{ method, match, auth, handler }` specs), plus lineage-routes.js, browser-view.js, browser-handoff-routes.js,
       and the pre-table line-trigger webhook (serveTriggerHook);
     · key is 'METHOD match' with the match written as in the source (an exact or qsplit path, a prefix, a regex literal);
     · body is the handler's source: a named handler's function body (searched in its own file, other route modules, then index.js),
       or the inline arrow itself.
   Used by test/route-authority.census.test.js. Reads source only; never boots a station. */
'use strict';
const fs = require('fs');
const path = require('path');
const { fnBody } = require('../_fnbody');

const MATCH_KEYS = ['exact', 'qsplit', 'prefix', 'qprefix', 'rx', 'qrx'];
const READ_ONLY = new Set(['GET', 'HEAD', 'OPTIONS']);

// the text of one balanced {...} / [...] / (...) starting at src[at]
function balanced(src, at) {
  const open = src[at], close = open === '{' ? '}' : open === '[' ? ']' : ')';
  let depth = 0, i = at, q = null;
  for (; i < src.length; i++) {
    const c = src[i];
    if (q) {
      if (c === '\\') { i++; continue; }
      if (c === q) q = null;
      continue;
    }
    if (c === '\'' || c === '"' || c === '`') { q = c; continue; }
    if (c === '/' && src[i + 1] === '/') { const nl = src.indexOf('\n', i); i = nl < 0 ? src.length : nl; continue; }
    if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? src.length : e + 1; continue; }
    // a regex literal (after a key colon or a comma/paren): skip it whole
    if (c === '/' && /[:(,=]\s*$/.test(src.slice(Math.max(0, i - 4), i))) {
      let j = i + 1, cls = false;
      for (; j < src.length; j++) {
        const d = src[j];
        if (d === '\\') { j++; continue; }
        if (d === '[') cls = true; else if (d === ']') cls = false;
        else if (d === '/' && !cls) break;
        else if (d === '\n') { j = -1; break; }
      }
      if (j > 0) { i = j; continue; }
    }
    if (c === open) depth++;
    else if (c === close) { depth--; if (depth === 0) return src.slice(at, i + 1); }
  }
  return '';
}

// the entries of one routes array literal: each top-level {...}
function entriesOf(arrayText) {
  const out = [];
  let i = 1;
  while (i < arrayText.length) {
    const c = arrayText[i];
    if (c === '{') { const e = balanced(arrayText, i); out.push(e); i += e.length; continue; }
    if (c === '/' && arrayText[i + 1] === '/') { const nl = arrayText.indexOf('\n', i); i = nl < 0 ? arrayText.length : nl; continue; }
    if (c === '/' && arrayText[i + 1] === '*') { const e = arrayText.indexOf('*/', i + 2); i = e < 0 ? arrayText.length : e + 2; continue; }
    i++;
  }
  return out;
}

// { methods, match, handler, auth } of one entry's text (legacy `{ m, ..., h }` or declarative `{ method, ..., handler }`)
function parseEntry(text) {
  const m = /^\{\s*(?:m|method):\s*(['"]([A-Z]+)['"]|\[([^\]]*)\])/.exec(text);
  if (!m) return null;
  const methods = m[2] ? [m[2]] : m[3].split(',').map(s => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
  let match = null;
  for (const k of MATCH_KEYS) {
    const km = new RegExp(',\\s*' + k + ':\\s*').exec(text);
    if (!km) continue;
    const at = km.index + km[0].length;
    const rest = text.slice(at);
    let v;
    if (rest[0] === '\'' || rest[0] === '"') {
      const q = rest[0];
      v = rest.slice(0, rest.indexOf(q, 1) + 1).replace(/^"|"$/g, '\'');
    } else if (rest[0] === '/') { const e = balancedRegex(rest); v = rest.slice(0, e); }
    else v = /^[A-Za-z0-9_.$]+(\[[^\]]*\])?/.exec(rest)[0];
    match = k + ' ' + v;
    break;
  }
  const hm = /,\s*(?:h|handler):\s*/.exec(text);
  let handler = '';
  if (hm) {
    const rest = text.slice(hm.index + hm[0].length);
    const id = /^[A-Za-z0-9_$.]+(?=\s*[,}\n])/.exec(rest);
    handler = id ? id[0] : rest.replace(/,\s*(?:errorPolicy|auth|bodyLimit):[\s\S]*$/, '').replace(/\s*\}\s*$/, '').trim();
  }
  const am = /,\s*auth:\s*['"]([a-zA-Z0-9_-]+)['"]/.exec(text);
  return { methods, match, handler, auth: am ? am[1] : null };
}
function balancedRegex(s) {
  let j = 1, cls = false;
  for (; j < s.length; j++) {
    const d = s[j];
    if (d === '\\') { j++; continue; }
    if (d === '[') cls = true; else if (d === ']') cls = false;
    else if (d === '/' && !cls) break;
  }
  j++;
  while (/[a-z]/.test(s[j] || '')) j++;
  return j;
}

function bodyOf(handler, files) {
  if (!/^[A-Za-z0-9_$]+$/.test(handler)) return handler;   // an inline arrow: its own text is its body
  for (const src of files) {
    for (const head of ['async function ' + handler + '(', 'function ' + handler + '(']) {
      const b = fnBody(src, head);
      if (b) return b;
    }
    const arrow = new RegExp('(?:const|let)\\s+' + handler + '\\s*=\\s*(?:async\\s*)?\\(').exec(src);
    if (arrow) { const at = src.indexOf('{', arrow.index); return src.slice(arrow.index, at) + balanced(src, at); }
    // a handler built by a factory (`const h = require(...).makeRoute({...})`, `const back = settle(...)`): its statement
    const made = new RegExp('(?:const|let)\\s+' + handler + '\\s*=\\s*[^\\n]*').exec(src);
    if (made) return made[0];
  }
  return '';
}

function routesArray(src, anchor) {
  const at = src.indexOf(anchor);
  if (at < 0) return '';
  return balanced(src, src.indexOf('[', at + anchor.length - 1));
}

function walkRouteJs(root, subdir, out) {
  const dir = path.join(root, subdir);
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = subdir + '/' + entry.name;
    if (entry.isDirectory()) walkRouteJs(root, rel, out);
    else if (entry.isFile() && entry.name.endsWith('.js')) out.push(rel);
  }
  return out;
}

function collectRoutes(root, includeReadOnly) {
  const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
  const idx = read('sidecar/index.js');
  const tables = [{ file: 'sidecar/index.js', text: routesArray(idx, 'const ROUTES = [') }];
  const routeFiles = ['sidecar/lineage-routes.js', 'sidecar/browser-view.js', 'sidecar/browser-handoff-routes.js'];
  walkRouteJs(root, 'sidecar/routes', routeFiles);
  walkRouteJs(root, 'sidecar/http', routeFiles);
  const routeTexts = new Map();
  for (const rel of routeFiles) {
    if (!fs.existsSync(path.join(root, rel))) continue;
    const src = read(rel);
    routeTexts.set(rel, src);
    const t = routesArray(src, 'routes: [') || routesArray(src, 'const ROUTES = [');
    if (t) tables.push({ file: rel, text: t });
  }
  const otherRouteSrcs = [...routeTexts.values()];
  const out = [];
  for (const t of tables) {
    const own = t.file === 'sidecar/index.js' ? idx : routeTexts.get(t.file);
    const searchOrder = t.file === 'sidecar/index.js' ? [idx, ...otherRouteSrcs] : [own, idx, ...otherRouteSrcs];
    for (const e of entriesOf(t.text)) {
      const p = parseEntry(e);
      if (!p || !p.match) continue;
      for (const method of p.methods) {
        if (!includeReadOnly && READ_ONLY.has(method)) continue;
        const row = { key: method + ' ' + p.match, method, match: p.match, handler: p.handler, file: t.file, body: bodyOf(p.handler, searchOrder) };
        if (p.auth) row.auth = p.auth;
        out.push(row);
      }
    }
  }
  // answered before the table: the line-trigger webhook (its own secret, not the station key)
  out.push({ key: 'POST serveTriggerHook', method: 'POST', match: 'TRIGGER_HOOK_RX', handler: 'serveTriggerHook', file: 'sidecar/index.js', body: bodyOf('serveTriggerHook', [idx, ...otherRouteSrcs]) });
  return out;
}

function mutatingRoutes(root) { return collectRoutes(root, false); }
function allRoutes(root) { return collectRoutes(root, true); }

module.exports = { mutatingRoutes, allRoutes, parseEntry, entriesOf, balanced };
