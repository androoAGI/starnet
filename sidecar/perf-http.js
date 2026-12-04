/* sidecar/perf-http.js — HTTP hot-path helpers (ETag/304 + gzip for static assets and large JSON).
   Pure injected I/O (no ambient clock/rng), so lint-determinism and failopen-ratchet stay green.
   App HTML pages bypass serveStaticAsset so their per-response nonce, master token, and
   Cache-Control: no-store contract stay untouched. */
'use strict';

const COMPRESSIBLE_EXT = new Set(['.js', '.mjs', '.css', '.json', '.svg', '.txt', '.md']);
const GZIP_CACHE_MAX = 96;
const GZIP_MIN_BYTES = 1024;
const JSON_GZIP_MIN_BYTES = 4096;

function acceptsGzip(req) {
  const ae = req && req.headers && req.headers['accept-encoding'];
  return typeof ae === 'string' && /\bgzip\b/i.test(ae);
}

function makePerfHttp(deps) {
  const fsp = deps.fsp;
  const pathMod = deps.pathMod;
  const zlib = deps.zlib;
  const mime = deps.mime || {};
  const gzipCache = new Map();   // abs -> { etag, gz }

  function cachedGzip(abs, etag, raw) {
    const hit = gzipCache.get(abs);
    if (hit && hit.etag === etag) return hit.gz;
    const gz = zlib.gzipSync(raw, { level: 1 });
    if (gzipCache.size >= GZIP_CACHE_MAX) gzipCache.delete(gzipCache.keys().next().value);
    gzipCache.set(abs, { etag, gz });
    return gz;
  }

  function sendJson(req, res, code, obj, extraHeaders) {
    const text = JSON.stringify(obj);
    const headers = Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, extraHeaders || {});
    if (zlib && text.length >= JSON_GZIP_MIN_BYTES && acceptsGzip(req)) {
      const gz = zlib.gzipSync(Buffer.from(text, 'utf8'), { level: 1 });
      headers['Content-Encoding'] = 'gzip';
      headers['Vary'] = 'Accept-Encoding';
      res.writeHead(code, headers);
      res.end(gz);
      return;
    }
    res.writeHead(code, headers);
    res.end(text);
  }

  async function serveStaticAsset(req, res, abs, securityHeaders) {
    const st = await fsp.stat(abs);
    if (!st.isFile()) { res.writeHead(404); res.end('not found'); return; }
    const etag = 'W/"' + st.size.toString(36) + '-' + Math.trunc(st.mtimeMs).toString(36) + '"';
    const ext = pathMod.extname(abs).toLowerCase();
    const baseHeaders = Object.assign({
      'Content-Type': mime[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'ETag': etag
    }, securityHeaders || {});
    const inm = req && req.headers && req.headers['if-none-match'];
    if (typeof inm === 'string' && inm.trim() === etag) {
      res.writeHead(304, baseHeaders);
      res.end();
      return;
    }
    const raw = await fsp.readFile(abs);
    if (zlib && raw.length >= GZIP_MIN_BYTES && COMPRESSIBLE_EXT.has(ext) && acceptsGzip(req)) {
      const gz = cachedGzip(abs, etag, raw);
      baseHeaders['Content-Encoding'] = 'gzip';
      baseHeaders['Vary'] = 'Accept-Encoding';
      res.writeHead(200, baseHeaders);
      res.end(gz);
      return;
    }
    res.writeHead(200, baseHeaders);
    res.end(raw);
  }

  // Fast-path redaction for 3-key streaming delta payloads ({ agentId, runId, delta }) where agentId/runId
  // were already redacted once at run start. Every other payload shape runs full redact(payload).
  function redactBusPayload(redact, payload, agentId, runId, safeAid, safeRid) {
    if (payload && payload.agentId === agentId && payload.runId === runId && typeof payload.delta === 'string' && Object.keys(payload).length === 3) {
      return { agentId: safeAid, runId: safeRid, delta: redact(payload.delta) };
    }
    return redact(payload);
  }

  return { sendJson, serveStaticAsset, acceptsGzip, redactBusPayload };
}

module.exports = { makePerfHttp, acceptsGzip };
