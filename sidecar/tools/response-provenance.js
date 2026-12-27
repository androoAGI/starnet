/* Host-only web_request response provenance (GH #166). A private Symbol cannot be supplied by JSON tool
   arguments or third-party bodies. It is enumerable so the host's Object.assign result decorations preserve
   it; JSON and model-facing string projections omit it. Registry reconstruction carries it explicitly, and
   runJournal.toolResult persists ledgerEntry(result) into the SHA-256 hash-chained run journal. */
'use strict';
const crypto = require('node:crypto');
const RESPONSE = Symbol('web response provenance');
const SHA256_RE = /^[a-f0-9]{64}$/i;

function sha256Hex(value) {
  const buf = Buffer.isBuffer(value) ? value : Buffer.from(String(value == null ? '' : value), 'utf8');
  return crypto.createHash('sha256').update(buf).digest('hex');
}

// Strip query string, hash, and userinfo so auth.in:"query" keys or credentials never enter ledgers.
function sanitizeUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.origin.toLowerCase() + u.pathname;
  } catch (_) {
    return '';
  }
}

function buildRecord(url, meta) {
  if (!meta || typeof meta !== 'object') return null;
  const responseSha256 = SHA256_RE.test(String(meta.responseSha256 || '')) ? String(meta.responseSha256).toLowerCase() : null;
  const fencedSha256 = SHA256_RE.test(String(meta.fencedSha256 || '')) ? String(meta.fencedSha256).toLowerCase() : null;
  const status = Number.isInteger(meta.status) ? meta.status : null;
  const redirects = Number.isInteger(meta.redirects) && meta.redirects >= 0 ? meta.redirects : 0;
  const responseBytes = Number.isInteger(meta.responseBytes) && meta.responseBytes >= 0 ? meta.responseBytes : 0;
  return Object.freeze({
    method: String(meta.method || '').toUpperCase().slice(0, 16),
    requestUrl: sanitizeUrl(meta.requestUrl || url),
    responseUrl: sanitizeUrl(meta.responseUrl || url),
    status,
    redirects,
    responseSha256,
    fencedSha256,
    responseBytes,
    truncated: !!meta.truncated,
    selected: !!meta.selected
  });
}

function stamp(result, url, meta) {
  let origin = '';
  try { const u = new URL(url); if (u.protocol === 'https:') origin = u.origin.toLowerCase(); } catch (_) { origin = ''; } // invalid provenance fails closed
  const record = buildRecord(url, meta);
  Object.defineProperty(result, RESPONSE, { value: Object.freeze({ origin, record }), enumerable: true });
  return result;
}

function originOf(result) {
  const slot = result && Object.prototype.hasOwnProperty.call(result, RESPONSE) ? result[RESPONSE] : null;
  return slot ? slot.origin : '';
}

function recordOf(result) {
  const slot = result && Object.prototype.hasOwnProperty.call(result, RESPONSE) ? result[RESPONSE] : null;
  return (slot && slot.record) ? slot.record : null;
}

function ledgerEntry(result) {
  const rec = recordOf(result);
  if (!rec) return null;
  const parkedPath = result && typeof result.parkedPath === 'string' && result.parkedPath ? result.parkedPath : null;
  return Object.freeze(parkedPath ? Object.assign({}, rec, { parkedPath }) : Object.assign({}, rec));
}

function carry(from, to) {
  if (from && Object.prototype.hasOwnProperty.call(from, RESPONSE)) {
    Object.defineProperty(to, RESPONSE, { value: from[RESPONSE], enumerable: true });
  }
  return to;
}

// Independently verify a journal webProvenance entry against raw body / fenced output / parked file bytes.
function verifyProvenance(entry, opts) {
  opts = opts || {};
  const checks = {};
  if (!entry || typeof entry !== 'object') return { ok: false, checks: { entry: false } };
  let ok = true;
  if (opts.body !== undefined) {
    const match = SHA256_RE.test(String(entry.responseSha256 || '')) && sha256Hex(opts.body) === String(entry.responseSha256).toLowerCase();
    checks.body = match;
    if (!match) ok = false;
  }
  if (opts.fenced !== undefined) {
    const match = SHA256_RE.test(String(entry.fencedSha256 || '')) && sha256Hex(opts.fenced) === String(entry.fencedSha256).toLowerCase();
    checks.fenced = match;
    if (!match) ok = false;
  }
  if (opts.parkedBytes !== undefined) {
    const match = SHA256_RE.test(String(entry.fencedSha256 || '')) && sha256Hex(opts.parkedBytes) === String(entry.fencedSha256).toLowerCase();
    checks.parked = match;
    if (!match) ok = false;
  }
  if (!Object.keys(checks).length) return { ok: false, checks: { none: false } };
  return { ok, checks };
}

module.exports = { sha256Hex, sanitizeUrl, stamp, originOf, recordOf, ledgerEntry, carry, verifyProvenance };
