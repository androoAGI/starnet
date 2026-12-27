/* sidecar/http/router.js — Declarative + legacy HTTP router for the StarNet sidecar.

   Wave 0B architectural foundation:
     1. Accepts BOTH legacy route descriptors ({ m, exact|qsplit|prefix|qprefix|rx|qrx, h, errorPolicy })
        and declarative descriptors ({ method, match|exact|qsplit|prefix|qprefix|rx|qrx, auth, bodyLimit,
        handler, errorPolicy }).
     2. Fixes the `hasWild` O(1)-lookup freeze bug in legacy dispatchRoute: exact and qsplit routes ALWAYS
        index into O(1) Maps regardless of whether earlier or later routes use prefixes/regexes, while
        preserving 100% identical first-match precedence by only scanning wildcard entries whose registration
        index precedes the matched exact/qsplit index.
     3. Supports declarative route auth guards ('public' | 'api' | 'ipc' | 'desk') and runtime descriptor
        introspection via router.descriptors() so tests/censuses can inspect registered routes directly. */
'use strict';

const { routePrefixMatches } = require('../route-prefix.js');
const respond = require('../respond.js');

const MATCH_KINDS = ['exact', 'qsplit', 'prefix', 'qprefix', 'rx', 'qrx'];

function normalizeMethods(raw) {
  const list = Array.isArray(raw) ? raw : [raw];
  return list.map(m => String(m || '').toUpperCase()).filter(Boolean);
}

function extractMatch(route) {
  const src = (route && route.match && typeof route.match === 'object') ? route.match : route;
  for (const kind of MATCH_KINDS) {
    if (src && src[kind] !== undefined) return { kind, pattern: src[kind] };
  }
  return { kind: 'none', pattern: null };
}

function normalizeRoute(route, index) {
  const methods = normalizeMethods(route.method !== undefined ? route.method : route.m);
  const { kind, pattern } = extractMatch(route);
  const handler = typeof route.handler === 'function' ? route.handler : route.h;
  const auth = typeof route.auth === 'string' ? route.auth : 'api';
  const bodyLimit = Number.isFinite(Number(route.bodyLimit)) && Number(route.bodyLimit) > 0 ? Number(route.bodyLimit) : null;
  const errorPolicy = typeof route.errorPolicy === 'function' ? route.errorPolicy : null;
  const desk = route.desk || null;
  return {
    index,
    methods,
    kind,
    pattern,
    auth,
    bodyLimit,
    desk,
    handler,
    errorPolicy,
    raw: route
  };
}

function compileRoutes(routes) {
  const buckets = Object.create(null);
  const normalized = [];
  const list = Array.isArray(routes) ? routes : [];
  for (let i = 0; i < list.length; i++) {
    const entry = normalizeRoute(list[i], i);
    normalized.push(entry);
    for (let j = 0; j < entry.methods.length; j++) {
      const m = entry.methods[j];
      const b = buckets[m] || (buckets[m] = {
        exact: new Map(),
        qsplit: new Map(),
        wilds: [],
        firstWildIdx: Infinity
      });
      if (entry.kind === 'exact') {
        if (!b.exact.has(entry.pattern)) b.exact.set(entry.pattern, entry);
      } else if (entry.kind === 'qsplit') {
        if (!b.qsplit.has(entry.pattern)) b.qsplit.set(entry.pattern, entry);
      } else {
        if (entry.index < b.firstWildIdx) b.firstWildIdx = entry.index;
        b.wilds.push(entry);
      }
    }
  }
  return { buckets, normalized, source: list, length: list.length };
}

function matchWildcard(entry, url, bare) {
  switch (entry.kind) {
    case 'prefix': return routePrefixMatches(url, entry.pattern) ? { ok: true, gm: null } : { ok: false, gm: null };
    case 'qprefix': return routePrefixMatches(bare, entry.pattern) ? { ok: true, gm: null } : { ok: false, gm: null };
    case 'rx': {
      const gm = url.match(entry.pattern);
      return gm ? { ok: true, gm } : { ok: false, gm: null };
    }
    case 'qrx': return entry.pattern.test(bare) ? { ok: true, gm: null } : { ok: false, gm: null };
    default: return { ok: false, gm: null };
  }
}

function findMatch(compiled, method, url) {
  const b = compiled.buckets[String(method || '').toUpperCase()];
  if (!b) return null;
  const q = url.indexOf('?');
  const bare = q < 0 ? url : url.slice(0, q);
  const ex = b.exact.get(url) || null;
  const qs = b.qsplit.get(bare) || null;
  const direct = ex && qs ? (ex.index < qs.index ? ex : qs) : (ex || qs);

  if (direct && direct.index < b.firstWildIdx) {
    return { entry: direct, gm: null };
  }

  const limit = direct ? direct.index : Infinity;
  for (let i = 0; i < b.wilds.length; i++) {
    const w = b.wilds[i];
    if (w.index >= limit) break;
    const m = matchWildcard(w, url, bare);
    if (m.ok) return { entry: w, gm: m.gm };
  }

  if (direct) return { entry: direct, gm: null };
  return null;
}

function createRouter(opts) {
  const options = opts || {};
  let routes = Array.isArray(options.routes) ? options.routes : [];
  let compiled = compileRoutes(routes);

  function ensureFresh() {
    if (compiled.source !== routes || compiled.length !== routes.length) {
      compiled = compileRoutes(routes);
    }
    return compiled;
  }

  function setRoutes(nextRoutes) {
    routes = Array.isArray(nextRoutes) ? nextRoutes : [];
    compiled = compileRoutes(routes);
    return router;
  }

  function addRoutes(extraRoutes) {
    if (!Array.isArray(extraRoutes) || !extraRoutes.length) return router;
    routes = routes.concat(extraRoutes);
    compiled = compileRoutes(routes);
    return router;
  }

  function match(method, url) {
    return findMatch(ensureFresh(), method, String(url || ''));
  }

  function invokeEntry(entry, req, res, gm) {
    if (entry.auth === 'ipc' && typeof options.ipcTokenOk === 'function') {
      if (!options.ipcTokenOk(req)) {
        return respond.fail(res, 403, 'forbidden', 'forbidden');
      }
    }
    if (entry.auth === 'desk' && entry.desk && typeof options.deskGate === 'function') {
      const cfg = typeof entry.desk === 'function' ? entry.desk(req, gm) : entry.desk;
      if (cfg && !options.deskGate(req, res, cfg.action, cfg.scope, cfg.details || {})) return;
    }
    const out = options.ctx !== undefined
      ? entry.handler(req, res, gm, options.ctx)
      : entry.handler(req, res, gm);
    if (entry.errorPolicy && out && typeof out.catch === 'function') {
      return out.catch(e => entry.errorPolicy(res, e));
    }
    return out;
  }

  function dispatch(req, res) {
    const hit = match(req && req.method, req && req.url);
    if (hit) return invokeEntry(hit.entry, req, res, hit.gm);
    if (typeof options.fallback === 'function') return options.fallback(req, res);
    return undefined;
  }

  function descriptors() {
    return ensureFresh().normalized.map(e => ({
      index: e.index,
      methods: e.methods.slice(),
      kind: e.kind,
      pattern: e.pattern,
      auth: e.auth,
      bodyLimit: e.bodyLimit,
      name: (e.handler && e.handler.name) || ''
    }));
  }

  const router = {
    dispatch,
    match,
    descriptors,
    setRoutes,
    addRoutes,
    get routes() { return routes; }
  };
  return router;
}

module.exports = { createRouter, compileRoutes, findMatch, normalizeRoute };
