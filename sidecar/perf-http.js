/* sidecar/perf-http.js — HTTP hot-path helpers (ETag/304 for static assets, async gzip for remote clients only).
   Pure injected I/O (no ambient clock/rng), so lint-determinism and failopen-ratchet stay green.
   Loopback requests (127.0.0.1 / ::1) skip gzip completely so 16 MiB saves and local assets never pay
   compression CPU or block the event loop; remote clients compress asynchronously on the libuv pool.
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

function isRemoteClient(req) {
  if (!req) return false;
  if (req.headers && req.headers['x-forwarded-for']) return true;
  const addr = String((req.socket && req.socket.remoteAddress) || '').trim();
  if (!addr) return false;   // mock/unknown socket: treat as local (no compression overhead)
  return addr !== '127.0.0.1' && addr !== '::1' && addr !== '::ffff:127.0.0.1';
}

function gzipAsync(zlib, buf) {
  return new Promise((resolve, reject) => {
    zlib.gzip(buf, { level: 1 }, (err, out) => (err ? reject(err) : resolve(out)));
  });
}

function makePerfHttp(deps) {
  const fsp = deps.fsp;
  const pathMod = deps.pathMod;
  const zlib = deps.zlib;
  const mime = deps.mime || {};
  const gzipCache = new Map();   // abs -> { etag, gz }

  async function cachedGzipAsync(abs, etag, raw) {
    const hit = gzipCache.get(abs);
    if (hit && hit.etag === etag) return hit.gz;
    const gz = await gzipAsync(zlib, raw);
    if (gzipCache.size >= GZIP_CACHE_MAX) gzipCache.delete(gzipCache.keys().next().value);
    gzipCache.set(abs, { etag, gz });
    return gz;
  }

  function sendJson(req, res, code, obj, extraHeaders) {
    const text = JSON.stringify(obj);
    const headers = Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, extraHeaders || {});
    if (zlib && typeof zlib.gzip === 'function' && text.length >= JSON_GZIP_MIN_BYTES && isRemoteClient(req) && acceptsGzip(req)) {
      zlib.gzip(Buffer.from(text, 'utf8'), { level: 1 }, (err, gz) => {
        if (res.writableEnded || res.destroyed) return;
        if (!err && gz) {
          headers['Content-Encoding'] = 'gzip';
          headers['Vary'] = 'Accept-Encoding';
          res.writeHead(code, headers);
          res.end(gz);
        } else {
          res.writeHead(code, headers);
          res.end(text);
        }
      });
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
    if (zlib && typeof zlib.gzip === 'function' && raw.length >= GZIP_MIN_BYTES && COMPRESSIBLE_EXT.has(ext) && isRemoteClient(req) && acceptsGzip(req)) {
      const gz = await cachedGzipAsync(abs, etag, raw);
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

  return { sendJson, serveStaticAsset, acceptsGzip, isRemoteClient, redactBusPayload };
}

module.exports = { makePerfHttp, acceptsGzip, isRemoteClient };
