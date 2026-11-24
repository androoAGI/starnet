/* sidecar/providers/google-oauth.js — SIGN IN WITH GOOGLE for Gemini through the Code Assist backend.

   This is the sign-in Google's own Gemini CLI uses, done the way Hermes Agent's `google-gemini-cli` provider did it:
   an OAuth 2.0 Authorization Code grant with PKCE (S256) for Gemini CLI's public INSTALLED-APP client, redirected to
   a loopback listener on this machine (http://127.0.0.1:8085/oauth2callback, an ephemeral port when 8085 is taken).
   Google treats an installed app's client secret as non-confidential (it ships in Gemini CLI's open-source code); the
   proof of possession is the one-time PKCE verifier, which never leaves the sidecar.

   It speaks the SAME four-verb interface oauth-device.js gives the Grok/Kimi device sign-ins, so the host's whole
   sign-in machinery (oauthProviders, the /api/auth/<id>/start|poll|status|models|logout routes, the browser's shared
   sign-in engine, subscription stacking, the dead-sign-in marker) carries it unchanged:

     1. startDeviceLogin()  -> { device_code, user_code:'', verification_uri, verification_uri_complete, interval, expires_in }
        Binds the loopback listener and returns Google's consent URL. `device_code` is the OPAQUE handle the host keeps
        SERVER-SIDE (its pending-login map) — here it names the listener + the PKCE verifier held in this module.
     2. pollDeviceLogin({ device_code, now })  -> { pending } until the browser lands on the listener, then the code
        is exchanged at Google's token endpoint and the normalized token envelope comes back (and the listener closes).
     3. refreshTokens({ refresh_token, now })  -> a fresh access token (Google rarely rotates the refresh token).
     4. accessTokenIsExpiring(tokens, now)      -> refresh within REFRESH_SKEW_SECONDS of expires_at.

   Everything that would be ambient is INJECTED (determinism lint): `now` on every call that needs a time, `randomBytes`
   for the verifier and state, `fetch` per call, and `listen` (the loopback server) at construction. Errors are
   authError() instances carrying { provider, code, reloginRequired }; no token, code or verifier is ever placed in an
   error message.

   TERMS: Google's Gemini CLI terms name third-party use of this sign-in ("directly accessing the services powering
   Gemini CLI") as grounds for suspending the account, and since 2026-06-18 the backend no longer serves free or
   Google AI Pro/Ultra personal accounts. The host surfaces Google's own refusal verbatim (code-assist.js setupUser)
   rather than guessing. */
'use strict';

// tagged fail-open: a swallowed error stays visible (per-tag count + throttled warn)
const { note: failNote } = require('../failopen.js');

const PUBLIC_CLIENT_ID = '681255809395-oo8ft2oprdrnp9e3aqf6av3hmdib135j.apps.googleusercontent.com';
// Gemini CLI's installed-app client secret — published in google-gemini/gemini-cli packages/core/src/code_assist/oauth2.ts,
// "not treated as a secret" for an installed application (Google's own comment there) — hence the inline scanner allow.
const PUBLIC_CLIENT_SECRET = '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'; // gitleaks:allow
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const USERINFO_URL = 'https://www.googleapis.com/oauth2/v1/userinfo?alt=json';
const SCOPES = [
  'https://www.googleapis.com/auth/cloud-platform',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile'
].join(' ');
const REDIRECT_HOST = '127.0.0.1';
const DEFAULT_PORT = 8085;
const CALLBACK_PATH = '/oauth2callback';
/* A Google access token lives ~1 hour. Refresh once it has under 5 minutes left: the adapter reads the token afresh
   before every turn (gemini.js ensureCaToken), so this is the margin ONE turn gets, not a whole run. */
const REFRESH_SKEW_SECONDS = 5 * 60;
const LOGIN_TTL_S = 10 * 60;   // an abandoned sign-in's listener is closed after this long

function authError(providerId, message, code, relogin) {
  const e = new Error(message);
  e.provider = providerId;
  e.code = code || 'google_oauth_error';
  e.reloginRequired = !!relogin;
  return e;
}
function base64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function isoNow(nowMs) {
  return typeof nowMs === 'number' ? new Date(nowMs).toISOString().replace(/\.\d{3}Z$/, 'Z') : '';
}
// Each leg is a short POST — capped by the shared provider connect timeout (SKYNET_PROVIDER_CONNECT_MS, default 30s).
function timeoutSignal() {
  try {
    const v = process.env.SKYNET_PROVIDER_CONNECT_MS;
    const n = v != null && String(v).trim() !== '' ? parseInt(v, 10) : NaN;
    const ms = (isFinite(n) && n > 0) ? n : 30000;
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms);
  } catch (e) { failNote('google-oauth.timeout-signal', e); }
  return undefined;
}
function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function page(title, line) {
  return '<!doctype html><html><head><meta charset="utf-8"><title>StarNet — ' + escapeHtml(title) + '</title>' +
    '<style>body{font:16px/1.5 system-ui,sans-serif;margin:12vh auto;max-width:32rem;text-align:center;background:#0b0f14;color:#cfd8e3}' +
    'h1{font-size:20px;color:#e8eef5}</style></head><body><h1>' + escapeHtml(title) + '</h1><p>' + escapeHtml(line) + '</p></body></html>';
}

/* The real loopback listener (node:http). `onRequest(url) -> { status, html }`. Resolves { port, close }. Port 8085
   first (what Gemini CLI's client is used with), else an ephemeral port — Google accepts any loopback port for an
   installed-app client. Bound to 127.0.0.1 only: nothing off this machine can reach it. */
function nodeListen(preferredPort, onRequest) {
  const http = require('http');
  function bind(port) {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        let out;
        try { out = onRequest(new URL(req.url, 'http://' + REDIRECT_HOST)); } catch (_) { out = { status: 400, html: page('Sign-in failed', 'Bad request.') }; }
        res.writeHead(out.status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(out.html);
      });
      server.once('error', reject);
      server.listen(port, REDIRECT_HOST, () => {
        server.removeListener('error', reject);
        resolve({ port: server.address().port, close: () => { try { server.close(); } catch (e) { failNote('google-oauth.listener-close', e); } } });
      });
    });
  }
  return bind(preferredPort).catch(() => bind(0));
}

function makeGoogleOAuth(config) {
  config = config || {};
  const providerId = String(config.providerId || 'gemini-oauth');
  const clientId = String(config.clientId || PUBLIC_CLIENT_ID);
  const clientSecret = String(config.clientSecret != null ? config.clientSecret : PUBLIC_CLIENT_SECRET);
  const listen = typeof config.listen === 'function' ? config.listen : nodeListen;
  const randomBytes = typeof config.randomBytes === 'function' ? config.randomBytes : null;
  const preferredPort = Number(config.port) >= 0 ? Number(config.port) : DEFAULT_PORT;
  const refreshSkewSeconds = Number(config.refreshSkewSeconds) >= 0 ? Number(config.refreshSkewSeconds) : REFRESH_SKEW_SECONDS;
  const logins = new Map();   // state -> { verifier, redirectUri, listener, code, error, timer }

  function pickFetch(opts) {
    const f = (opts && opts.fetch) || (typeof fetch !== 'undefined' ? fetch : null);
    if (!f) throw new Error('google-oauth requires fetch (Node 18+) or opts.fetch');
    return f;
  }
  function closeLogin(state) {
    const l = logins.get(state);
    if (!l) return;
    logins.delete(state);
    if (l.timer) clearTimeout(l.timer);
    if (l.listener) l.listener.close();
  }

  async function startDeviceLogin() {
    if (!randomBytes) throw authError(providerId, 'Google sign-in needs a random source.', 'google_oauth_no_rng');
    const verifier = base64url(randomBytes(48)).slice(0, 128);
    const challenge = base64url(require('crypto').createHash('sha256').update(verifier).digest());
    const state = base64url(randomBytes(24));
    // ONE sign-in at a time per listener: an older unfinished attempt is abandoned (its listener closed).
    for (const k of Array.from(logins.keys())) closeLogin(k);
    const login = { verifier, redirectUri: '', listener: null, code: '', error: '', timer: null };
    logins.set(state, login);
    let listener;
    try {
      listener = await listen(preferredPort, (url) => {
        if (url.pathname !== CALLBACK_PATH) return { status: 404, html: page('Not found', 'This address only finishes a StarNet sign-in.') };
        const l = logins.get(url.searchParams.get('state') || '');
        if (!l) return { status: 400, html: page('Sign-in expired', 'Start the Google sign-in again from StarNet.') };
        const err = url.searchParams.get('error');
        const code = url.searchParams.get('code');
        if (err) { l.error = err; return { status: 400, html: page('Sign-in cancelled', 'Google said: ' + err + '. You can close this tab.') }; }
        if (!code) { l.error = 'no_code'; return { status: 400, html: page('Sign-in failed', 'Google sent no authorization code.') }; }
        l.code = code;
        return { status: 200, html: page('Back to StarNet', 'Google answered. Close this tab: StarNet finishes the sign-in and shows the result.') };
      });
    } catch (e) {
      logins.delete(state);
      throw authError(providerId, 'Could not open the local sign-in listener: ' + ((e && e.message) || e), 'google_oauth_listen_failed');
    }
    login.listener = listener;
    login.redirectUri = 'http://' + REDIRECT_HOST + ':' + listener.port + CALLBACK_PATH;
    login.timer = setTimeout(() => closeLogin(state), LOGIN_TTL_S * 1000);
    if (login.timer && typeof login.timer.unref === 'function') login.timer.unref();
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: login.redirectUri,
      response_type: 'code',
      scope: SCOPES,
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      access_type: 'offline',
      prompt: 'consent'
    });
    const url = AUTH_URL + '?' + params.toString();
    return { device_code: state, user_code: '', verification_uri: url, verification_uri_complete: url, interval: 2, expires_in: LOGIN_TTL_S };
  }

  async function readTokenPayload(resp, nowMs) {
    let t; try { t = await resp.json(); } catch (_) { throw authError(providerId, 'Google token response was not valid JSON.', 'google_oauth_invalid_json', true); }
    const access_token = String((t && t.access_token) || '').trim();
    if (!access_token) throw authError(providerId, 'Google token response was missing an access_token.', 'google_oauth_no_access', true);
    const out = { access_token, last_refresh: isoNow(nowMs) };
    const refresh_token = String(t.refresh_token || '').trim();
    if (refresh_token) out.refresh_token = refresh_token;
    const expires_in = parseInt(t.expires_in, 10);
    if (isFinite(expires_in) && expires_in > 0 && typeof nowMs === 'number') out.expires_at = nowMs + expires_in * 1000;
    if (t.token_type) out.token_type = String(t.token_type);
    return out;
  }
  async function readErr(resp) {
    let code = '', desc = '';
    try {
      const j = await resp.json();
      if (j && typeof j.error === 'string') { code = j.error; desc = String(j.error_description || ''); }
      else if (j && j.error && typeof j.error === 'object') { code = String(j.error.status || j.error.code || ''); desc = String(j.error.message || ''); }
    } catch (e) { failNote('google-oauth.error-body', e); }
    return { code: code.toLowerCase(), desc };
  }
  async function postToken(doFetch, fields) {
    const body = new URLSearchParams(Object.assign({ client_id: clientId }, clientSecret ? { client_secret: clientSecret } : {}, fields)).toString();
    return doFetch(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json' }, body, signal: timeoutSignal() });
  }

  async function pollDeviceLogin(opts) {
    opts = opts || {};
    const state = String(opts.device_code || '');
    const login = logins.get(state);
    if (!login) throw authError(providerId, 'This Google sign-in expired before it finished. Start again.', 'expired_token');
    if (login.error) {
      closeLogin(state);
      const denied = login.error === 'access_denied';
      throw authError(providerId, denied ? 'Google sign-in was cancelled.' : 'Google sign-in failed (' + login.error + ').', denied ? 'access_denied' : 'google_oauth_authorization_failed');
    }
    if (!login.code) return { pending: true };
    const doFetch = pickFetch(opts);
    const code = login.code, redirectUri = login.redirectUri, verifier = login.verifier;
    closeLogin(state);   // the code is single-use: the listener's job is done whatever the exchange says
    let resp;
    try { resp = await postToken(doFetch, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectUri }); }
    catch (e) { throw authError(providerId, 'Could not reach Google to finish signing in: ' + ((e && e.message) || e), 'google_oauth_exchange_failed'); }
    if (resp.status !== 200) {
      const { code: ecode, desc } = await readErr(resp);
      throw authError(providerId, 'Google refused the sign-in' + (desc ? ': ' + desc : ' (HTTP ' + resp.status + ').'), ecode || 'google_oauth_exchange_failed');
    }
    const tokens = await readTokenPayload(resp, opts.now);
    // best-effort: the account's address, so Settings can say WHICH Google account is signed in (never required)
    try {
      const u = await doFetch(USERINFO_URL, { headers: { Authorization: 'Bearer ' + tokens.access_token }, signal: timeoutSignal() });
      if (u && u.ok) { const j = await u.json(); if (j && typeof j.email === 'string' && j.email) tokens.email = j.email; }
    } catch (e) { failNote('google-oauth.userinfo', e); }
    return tokens;
  }

  async function refreshTokens(opts) {
    opts = opts || {};
    const refresh_token = opts.refresh_token;
    if (typeof refresh_token !== 'string' || !refresh_token.trim()) {
      throw authError(providerId, 'The Google sign-in is missing its refresh token. Sign in again.', 'oauth_missing_refresh_token', true);
    }
    const doFetch = pickFetch(opts);
    let resp;
    try { resp = await postToken(doFetch, { grant_type: 'refresh_token', refresh_token: refresh_token.trim() }); }
    catch (e) { throw authError(providerId, 'Google token refresh failed: ' + ((e && e.message) || e), 'oauth_refresh_failed', false); }
    if (resp.status === 429) throw authError(providerId, 'Google is rate-limiting token refresh (HTTP 429). The sign-in is still valid; try again in a minute.', 'oauth_rate_limited', false);
    if (resp.status !== 200) {
      const { code, desc } = await readErr(resp);
      // invalid_grant = the refresh token was revoked or expired (a re-sign-in helps); a 5xx is Google's own trouble.
      const relogin = code === 'invalid_grant' || code === 'invalid_token' || resp.status === 401;
      throw authError(providerId, 'Google token refresh failed' + (desc ? ': ' + desc : ' (HTTP ' + resp.status + ').'), code || 'oauth_refresh_failed', relogin);
    }
    const out = await readTokenPayload(resp, opts.now);
    if (!out.refresh_token) out.refresh_token = refresh_token.trim();
    return out;
  }

  function accessTokenIsExpiring(tokens, nowMs) {
    if (typeof nowMs !== 'number') return true;
    const expAt = Number(tokens && tokens.expires_at) || 0;
    if (!expAt) return true;   // no expiry recorded: refresh (fail safe)
    return nowMs >= expAt - refreshSkewSeconds * 1000;
  }

  // the sidecar is going away: no listener outlives it
  function closeAll() { for (const k of Array.from(logins.keys())) closeLogin(k); }

  return { startDeviceLogin, pollDeviceLogin, refreshTokens, accessTokenIsExpiring, closeAll, providerId, refreshSkewSeconds };
}

module.exports = { makeGoogleOAuth, PUBLIC_CLIENT_ID, AUTH_URL, TOKEN_URL, SCOPES, CALLBACK_PATH, DEFAULT_PORT };
