/* sidecar/oauth-core.js — shared OAuth 2.0 / 2.1 primitives for StarNet sidecar modules.

   Consolidates duplicated PKCE (RFC 7636), base64url, CSRF state tokens, authorize URL
   building, skew-aware token expiry, token response normalization, JWT claim decoding,
   XSS-safe callback HTML rendering, and reusable loopback callback listeners.

   Determinism: no ambient Date.now(), new Date(), performance.now(), or Math.random().
   Every time-sensitive function accepts an explicit `nowMs` (or clock), and randomness
   accepts injectable `randomBytes` (Buffer/Uint8Array or `(n) => Buffer`). */
'use strict';

const nodeCrypto = require('node:crypto');
const { note: failNote } = require('./failopen.js');

const DEFAULT_SKEW_MS = 60_000;
const DEFAULT_CALLBACK_TIMEOUT_MS = 120_000;
const DEFAULT_STATE_BYTES = 24;
const DEFAULT_VERIFIER_BYTES = 48;
const LOOPBACK_HOSTS = Object.freeze(['127.0.0.1', 'localhost', '::1']);

function base64UrlEncode(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function resolveRandomBytes(randomBytes, defaultLen) {
  if (typeof randomBytes === 'function') return randomBytes(defaultLen);
  if (Buffer.isBuffer(randomBytes) || ArrayBuffer.isView(randomBytes)) return Buffer.from(randomBytes);
  return nodeCrypto.randomBytes(defaultLen);
}

// RFC 7636 §4.1: code_verifier is 43–128 URL-safe characters.
function makePkceVerifier(randomBytes) {
  if (!randomBytes || !randomBytes.length) throw new Error('makeVerifier needs random bytes');
  const verifier = base64UrlEncode(randomBytes);
  if (verifier.length < 43) throw new Error('verifier too short — supply >= 32 random bytes');
  return verifier.slice(0, 128);
}

// RFC 7636 §4.2: code_challenge = BASE64URL-ENCODE(SHA256(ASCII(code_verifier))).
function pkceChallenge(verifier) {
  return base64UrlEncode(nodeCrypto.createHash('sha256').update(String(verifier)).digest());
}

// Returns { verifier, challenge, method: 'S256' }.
// Accepts optional Buffer/Uint8Array (>= 32 bytes) or `(n) => Buffer` generator for deterministic tests.
function createPkcePair(randomBytes) {
  const bytes = randomBytes === undefined
    ? nodeCrypto.randomBytes(DEFAULT_VERIFIER_BYTES)
    : (typeof randomBytes === 'function' ? randomBytes(DEFAULT_VERIFIER_BYTES) : randomBytes);
  const verifier = makePkceVerifier(bytes);
  const challenge = pkceChallenge(verifier);
  return { verifier, challenge, method: 'S256' };
}

// Generates a URL-safe state nonce. Accepts either `(byteLength?, randomBytes?)` or `(buffer)`.
function createStateToken(bytes, randomBytes) {
  if (Buffer.isBuffer(bytes) || ArrayBuffer.isView(bytes)) {
    if (!bytes.length) throw new Error('createStateToken needs non-empty bytes');
    return base64UrlEncode(bytes);
  }
  const len = bytes === undefined ? DEFAULT_STATE_BYTES : Number(bytes);
  if (!Number.isInteger(len) || len <= 0) throw new Error('createStateToken byte length must be a positive integer');
  const raw = resolveRandomBytes(randomBytes, len);
  if (!raw || !raw.length) throw new Error('createStateToken needs non-empty random bytes');
  return base64UrlEncode(raw);
}

// Cleanly appends non-null/non-undefined query parameters to an authorization base URL.
function buildAuthorizeUrl(baseUrl, params) {
  const base = String(baseUrl || '');
  if (!base) throw new Error('buildAuthorizeUrl needs baseUrl');
  const q = new URLSearchParams();
  if (params && typeof params === 'object') {
    for (const key of Object.keys(params)) {
      const val = params[key];
      if (val === null || val === undefined) continue;
      q.set(key, String(val));
    }
  }
  const qs = q.toString();
  if (!qs) return base;
  const sep = base.indexOf('?') >= 0
    ? (base.endsWith('?') || base.endsWith('&') ? '' : '&')
    : '?';
  return base + sep + qs;
}

// Skew-aware token expiration check. Absent/invalid timestamps fail safe (return true => refresh).
function isTokenExpiring(expiresAtMs, nowMs, skewMs) {
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) return true;
  const exp = Number(expiresAtMs);
  if (!Number.isFinite(exp) || exp <= 0) return true;
  const skew = (skewMs == null || !Number.isFinite(Number(skewMs)))
    ? DEFAULT_SKEW_MS
    : Math.max(0, Number(skewMs));
  return nowMs >= (exp - skew);
}

// Normalizes a standard OAuth 2.0 token JSON body into StarNet's camelCase token shape.
// opts: { priorRefresh?: string, defaultExpiresInSec?: number (default 3600) }
function parseTokenResponse(raw, nowMs, opts) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const o = (opts && typeof opts === 'object') ? opts : {};
  const priorRefresh = typeof o.priorRefresh === 'string' ? o.priorRefresh : '';
  const defaultExpSec = o.defaultExpiresInSec !== undefined ? Number(o.defaultExpiresInSec) : 3600;
  const now = (typeof nowMs === 'number' && Number.isFinite(nowMs)) ? nowMs : 0;

  const accessToken = typeof src.access_token === 'string'
    ? src.access_token
    : (src.access_token != null ? String(src.access_token) : '');
  const refreshToken = (typeof src.refresh_token === 'string' && src.refresh_token)
    ? src.refresh_token
    : priorRefresh;

  const rawExpiresIn = Number(src.expires_in);
  const hasExpiresIn = Number.isFinite(rawExpiresIn) && rawExpiresIn > 0;
  const effectiveSec = hasExpiresIn
    ? rawExpiresIn
    : (Number.isFinite(defaultExpSec) && defaultExpSec > 0 ? defaultExpSec : 0);
  const expiresAt = effectiveSec > 0 ? now + effectiveSec * 1000 : 0;

  const tokenType = (typeof src.token_type === 'string' && src.token_type) ? src.token_type : 'Bearer';
  const scope = typeof src.scope === 'string'
    ? src.scope
    : (Array.isArray(src.scope) ? src.scope.join(' ') : '');

  return {
    accessToken,
    refreshToken,
    expiresAt,
    expiresIn: hasExpiresIn ? rawExpiresIn : null,
    tokenType,
    scope
  };
}

// Decodes the payload claims of an unsigned/signed JWT without verifying the signature.
// Returns {} for opaque or malformed tokens.
function decodeJwtClaims(token) {
  if (typeof token !== 'string' || (token.match(/\./g) || []).length !== 2) return {};
  let payload = token.split('.')[1] || '';
  payload = payload.replace(/-/g, '+').replace(/_/g, '/');
  payload += '='.repeat((4 - (payload.length % 4)) % 4);
  try {
    const json = Buffer.from(payload, 'base64').toString('utf8');
    const claims = JSON.parse(json);
    return (claims && typeof claims === 'object' && !Array.isArray(claims)) ? claims : {};
  } catch (e) {
    return {};
  }
}

// Formats an injected millisecond epoch as second-precision UTC ISO-8601 (`…Z`), or '' if absent.
function isoNow(nowMs) {
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) return '';
  return new Date(nowMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeRedirectUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.toString();
  } catch (e) {
    return '';
  }
}

// Renders an escaped HTML callback page for loopback OAuth completion. Zero XSS injection.
function renderCallbackHtml(opts) {
  const o = (opts && typeof opts === 'object') ? opts : {};
  const ok = o.ok === true;
  const title = escapeHtml(o.title || (ok ? 'Sign-in complete' : 'Sign-in failed'));
  const detail = escapeHtml(o.detail || (ok ? 'You can close this window and return to StarNet.' : 'Please return to StarNet and try again.'));
  const safeRedirect = sanitizeRedirectUrl(o.redirectUrl);
  const accent = ok ? '#7CFF9B' : '#ff8f8f';
  const mark = ok ? '&#10003;' : '&#10005;';
  const refreshMeta = safeRedirect
    ? '<meta http-equiv="refresh" content="2;url=' + escapeHtml(safeRedirect) + '">'
    : '';
  const redirectBlock = safeRedirect
    ? '<p style="margin-top:1rem"><a href="' + escapeHtml(safeRedirect) + '" style="color:' + accent + '">Continue</a></p>'
    : '<p style="color:#6b786f">You can close this window.</p>';
  return '<!doctype html><html><head><meta charset="utf-8">' + refreshMeta +
    '<title>' + title + '</title></head>' +
    '<body style="font-family:system-ui,sans-serif;background:#0b0f0c;color:' + accent + ';padding:2.5rem;line-height:1.5">' +
    '<h2 style="margin:0 0 .5rem">' + mark + ' ' + title + '</h2>' +
    '<p style="color:#b9c7bd">' + detail + '</p>' +
    redirectBlock +
    '</body></html>';
}

// Starts a reusable 127.0.0.1 ephemeral loopback OAuth callback listener with timeout & clean close.
async function startLoopbackCallback(opts) {
  const o = (opts && typeof opts === 'object') ? opts : {};
  const host = String(o.host || '127.0.0.1');
  if (LOOPBACK_HOSTS.indexOf(host) < 0) {
    throw new Error('startLoopbackCallback host must be loopback (127.0.0.1, localhost, or ::1)');
  }
  const requestedPort = o.port == null ? 0 : Number(o.port);
  if (!Number.isInteger(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
    throw new Error('startLoopbackCallback port must be 0..65535');
  }
  const rawPath = String(o.path || '/callback');
  const callbackPath = rawPath.startsWith('/') ? rawPath : '/' + rawPath;
  const timeoutMs = (Number.isFinite(Number(o.timeoutMs)) && Number(o.timeoutMs) > 0)
    ? Number(o.timeoutMs)
    : DEFAULT_CALLBACK_TIMEOUT_MS;
  const expectedState = (o.expectedState !== undefined && o.expectedState !== null)
    ? String(o.expectedState)
    : null;
  const onResult = typeof o.onResult === 'function' ? o.onResult : null;
  const renderHtml = typeof o.renderHtml === 'function' ? o.renderHtml : renderCallbackHtml;
  const httpMod = o.httpMod || require('node:http');
  const setTimer = o.setTimeoutImpl || setTimeout;
  const clearTimer = o.clearTimeoutImpl || clearTimeout;

  const hostForUrl = host === '::1' ? '[::1]' : host;
  let settled = false;
  let closed = false;
  let timer = null;
  let resolveWait = null;
  const waitForCallback = new Promise(resolve => { resolveWait = resolve; });

  let server = null;
  let boundPort = 0;

  function closeServer() {
    if (closed) return Promise.resolve();
    closed = true;
    if (timer) {
      clearTimer(timer);
      timer = null;
    }
    if (!server) return Promise.resolve();
    return new Promise(resolve => {
      try {
        server.close(() => resolve());
        if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      } catch (e) {
        failNote('oauth-core.loopback.close', e);
        resolve();
      }
    });
  }

  function finish(result) {
    if (settled) return;
    settled = true;
    if (timer) {
      clearTimer(timer);
      timer = null;
    }
    if (onResult) {
      try { onResult(result); } catch (e) { failNote('oauth-core.loopback.on-result', e); }
    }
    resolveWait(result);
    closeServer().catch(e => { failNote('oauth-core.loopback.close-async', e); });
  }

  function sendHtml(res, status, html) {
    res.writeHead(status, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Connection': 'close'
    });
    res.end(html);
  }

  server = httpMod.createServer((req, res) => {
    let parsed;
    try {
      parsed = new URL(req.url || '/', 'http://' + hostForUrl + ':' + boundPort);
    } catch (e) {
      sendHtml(res, 400, renderHtml({ ok: false, title: 'Invalid callback', detail: 'Malformed request URL.' }));
      return;
    }
    if (parsed.pathname !== callbackPath) {
      sendHtml(res, 404, renderHtml({ ok: false, title: 'Not found', detail: 'This address only receives an OAuth callback.' }));
      return;
    }
    if (String(req.method || 'GET').toUpperCase() !== 'GET') {
      sendHtml(res, 405, renderHtml({ ok: false, title: 'Method not allowed', detail: 'OAuth callback requires GET.' }));
      return;
    }
    if (settled) {
      sendHtml(res, 410, renderHtml({ ok: false, title: 'Sign-in already completed', detail: 'This sign-in link has already been handled.' }));
      return;
    }

    const params = {};
    for (const [k, v] of parsed.searchParams.entries()) params[k] = v;
    const code = parsed.searchParams.get('code') || '';
    const state = parsed.searchParams.get('state') || '';
    const error = parsed.searchParams.get('error') || '';
    const errorDescription = parsed.searchParams.get('error_description') || '';

    if (expectedState !== null && state !== expectedState) {
      sendHtml(res, 400, renderHtml({
        ok: false,
        title: 'Sign-in failed',
        detail: 'State parameter mismatch. Please start sign-in again.'
      }));
      finish({
        ok: false,
        code: '',
        state,
        error: 'state_mismatch',
        errorDescription: 'OAuth state parameter mismatch.',
        params
      });
      return;
    }

    if (error) {
      sendHtml(res, 400, renderHtml({
        ok: false,
        title: 'Sign-in cancelled',
        detail: errorDescription || error
      }));
      finish({
        ok: false,
        code: '',
        state,
        error,
        errorDescription,
        params
      });
      return;
    }

    if (!code) {
      sendHtml(res, 400, renderHtml({
        ok: false,
        title: 'Sign-in failed',
        detail: 'No authorization code was returned.'
      }));
      finish({
        ok: false,
        code: '',
        state,
        error: 'missing_code',
        errorDescription: 'No authorization code was returned.',
        params
      });
      return;
    }

    sendHtml(res, 200, renderHtml({
      ok: true,
      title: 'Sign-in complete',
      detail: 'You can close this tab and return to StarNet.'
    }));
    finish({
      ok: true,
      code,
      state,
      error: '',
      errorDescription: '',
      params
    });
  });

  await new Promise((resolve, reject) => {
    const onErr = (err) => reject(err);
    server.once('error', onErr);
    server.listen(requestedPort, host, () => {
      server.removeListener('error', onErr);
      const addr = server.address();
      boundPort = addr && typeof addr === 'object' ? addr.port : requestedPort;
      resolve();
    });
  });

  timer = setTimer(() => {
    finish({
      ok: false,
      code: '',
      state: '',
      error: 'timeout',
      errorDescription: 'Timed out waiting for OAuth callback after ' + timeoutMs + 'ms.',
      params: {}
    });
  }, timeoutMs);
  if (timer && typeof timer.unref === 'function') timer.unref();

  const url = 'http://' + hostForUrl + ':' + boundPort + callbackPath;

  async function close() {
    if (!settled) {
      settled = true;
      resolveWait({
        ok: false,
        code: '',
        state: '',
        error: 'closed',
        errorDescription: 'OAuth callback listener closed.',
        params: {}
      });
    }
    await closeServer();
  }

  return {
    host,
    port: boundPort,
    url,
    redirectUri: url,
    waitForCallback,
    close
  };
}

module.exports = {
  DEFAULT_SKEW_MS,
  DEFAULT_CALLBACK_TIMEOUT_MS,
  LOOPBACK_HOSTS,
  base64UrlEncode,
  makePkceVerifier,
  pkceChallenge,
  createPkcePair,
  createStateToken,
  buildAuthorizeUrl,
  isTokenExpiring,
  parseTokenResponse,
  decodeJwtClaims,
  isoNow,
  escapeHtml,
  renderCallbackHtml,
  startLoopbackCallback
};
