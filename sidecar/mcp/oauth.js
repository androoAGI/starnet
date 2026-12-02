/* sidecar/mcp/oauth.js — a GENERIC OAuth 2.1 client for remote MCP connectors (the MCP Authorization spec:
   RFC 9728 protected-resource metadata + RFC 8414 AS metadata + RFC 7591 dynamic client registration + PKCE
   authorization-code, RFC 8707 resource indicator). Verified against the real Notion / Linear / Sentry MCP
   servers, which all implement it identically: an unauthenticated request 401s with
   `WWW-Authenticate: Bearer ... resource_metadata="<url>"`, the PRM lists an `authorization_servers[0]`, and
   its AS metadata exposes authorization/token/registration endpoints with S256 PKCE. ONE flow drives them all —
   no preconfigured per-provider client credentials: the AS dynamically registers either a public PKCE client or,
   where its metadata requires one, a per-install confidential client whose issued secret stays in protected state.

   PURE + injected: every network call takes an injected `fetchImpl`; the current time is an injected `now`; the
   random PKCE bytes are injected by the composition root (sidecar/index.js owns crypto.randomBytes). node:crypto
   is used only for the deterministic SHA-256 of the PKCE challenge, never for randomness here — so this module is
   reproducible and passes lint-determinism, exactly like spotify/pkce.js. An endpoint's host is classified by the
   outbound boundary (sidecar/net/safe-egress.js classifyHost), which holds no clock or randomness either.

   The flow, end to end (the routes layer in index.js orchestrates it):
     1. discover(serverUrl[, wwwAuthenticate]) -> { authorizationServer, authorizationEndpoint, tokenEndpoint,
        registrationEndpoint, codeChallengeMethods, resource }
     2. registerClient(registrationEndpoint, redirectUri) -> { clientId, clientSecret, tokenEndpointAuthMethod }
     3. makeVerifier(randomBytes) + challengeOf(verifier); buildAuthorizeUrl(...) -> open in the browser
     4. exchangeCode(tokenEndpoint, code, redirectUri, client credentials, verifier, resource, now) -> tokens
     5. refreshTokens(tokenEndpoint, refreshToken, client credentials, now) -> tokens   (when needsRefresh) */
'use strict';
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('node:crypto'), require('../net/safe-egress.js'), require('../failopen.js').note);
  else { root.SK = root.SK || {}; (root.SK.mcp = root.SK.mcp || {}).oauth = factory(null, null); }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (nodeCrypto, egress, failNote) {
  'use strict';

  const DEFAULT_TIMEOUT_MS = 15000;
  const MAX_TIMEOUT_MS = 60000;

  /* One deadline primitive for EVERY OAuth network leg. `deadlineAt` is the whole-flow ceiling; `timeoutMs`
     is the per-leg ceiling. An external AbortSignal (user CANCEL / connector removal / request disconnect)
     is composed without AbortSignal.any so the shipped Node floor and injected tests behave identically. */
  async function withDeadline(opts, fn, label) {
    opts = opts || {};
    const external = opts.signal;
    // Whole-flow callers inject a clock alongside deadlineAt. A leg-only timeout needs no wall clock.
    const now = typeof opts.now === 'function' ? opts.now : () => 0;
    const setTimer = opts.setTimeoutImpl || setTimeout;
    const clearTimer = opts.clearTimeoutImpl || clearTimeout;
    let ms = Number(opts.timeoutMs);
    if (!isFinite(ms) || ms <= 0) ms = DEFAULT_TIMEOUT_MS;
    ms = Math.min(ms, MAX_TIMEOUT_MS);
    if (Number(opts.deadlineAt) > 0) ms = Math.min(ms, Math.max(0, Number(opts.deadlineAt) - now()));
    if (ms <= 0) throw new Error((label || 'oauth request') + ' timed out');
    const ctrl = new AbortController();
    let timedOut = false;
    const cancel = () => ctrl.abort();
    if (external && external.aborted) throw new Error((label || 'oauth request') + ' cancelled');
    if (external && typeof external.addEventListener === 'function') external.addEventListener('abort', cancel, { once: true });
    const timer = setTimer(() => { timedOut = true; ctrl.abort(); }, ms);
    if (timer && typeof timer.unref === 'function') timer.unref();
    try { return await fn(ctrl.signal); }
    catch (e) {
      if (timedOut) throw new Error((label || 'oauth request') + ' timed out after ' + ms + 'ms');
      if ((external && external.aborted) || ctrl.signal.aborted) throw new Error((label || 'oauth request') + ' cancelled');
      throw e;
    } finally {
      clearTimer(timer);
      if (external && typeof external.removeEventListener === 'function') external.removeEventListener('abort', cancel);
    }
  }

  function base64url(buf) {
    return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  // PKCE verifier := base64url(random bytes) (43–128 chars). Bytes are INJECTED (ambient randomness stays in index.js).
  function makeVerifier(randomBytes) {
    if (!randomBytes || !randomBytes.length) throw new Error('makeVerifier needs random bytes');
    const v = base64url(randomBytes);
    if (v.length < 43) throw new Error('verifier too short — supply >= 32 random bytes');
    return v.slice(0, 128);
  }
  // challenge := base64url(SHA256(verifier)) (the S256 method every probed server supports).
  function challengeOf(verifier) {
    if (!nodeCrypto) throw new Error('challengeOf requires node:crypto');
    return base64url(nodeCrypto.createHash('sha256').update(String(verifier)).digest());
  }

  // Parse an RFC 9728 pointer out of a `WWW-Authenticate: Bearer realm="OAuth", resource_metadata="…"` header.
  function parseWwwAuthenticate(header) {
    const h = String(header || '');
    const out = {};
    const rm = h.match(/resource_metadata\s*=\s*"([^"]+)"/i); if (rm) out.resourceMetadata = rm[1];
    const rl = h.match(/realm\s*=\s*"([^"]+)"/i); if (rl) out.realm = rl[1];
    const er = h.match(/error\s*=\s*"([^"]+)"/i); if (er) out.error = er[1];
    return out;
  }

  /* SSRF hardening: the discovery/registration/token URLs come partly from a SERVER-supplied WWW-Authenticate pointer
     and PRM body, and the token endpoint is where the authorization code is redeemed, so every endpoint must be https
     on a PUBLIC host. This is the literal check, made wherever a URL is named; the fetch every leg uses
     (mcp/oauth-fetch.js) then applies the boundary's connectorOauth row in full: one DNS answer per leg, every address
     validated, the socket pinned to them. redirect:'manual' turns any 3xx into a non-2xx the callers already reject,
     so a metadata URL can't 302-bounce the fetch to an internal target.
     ONE CLASSIFIER (safe-egress lane, 2026-11-03): this file held the fourth private-range copy. Its intranet-name rule
     "no dot in the host" refused every IPv6 literal, public ones included (no IPv6 literal has a dot), and with it
     every NAT64 endpoint of a public server, while 192.0.0.0/24, multicast, 240/4 and *.home.arpa passed. The host is
     now classified by classifyHost, the one table every outbound consumer shares (an IPv6 form carrying an IPv4 is
     judged by that IPv4, a trailing root dot never hides a name). The https-first order and the words are this
     file's own, as before. */
  function assertSafeUrl(raw, label) {
    const who = label || 'oauth';
    let u; try { u = new URL(raw); } catch (e) { throw new Error(who + ': invalid url ' + raw); }
    if (u.protocol !== 'https:') throw new Error(who + ': url must be https (' + raw + ')');
    if (!egress) throw new Error(who + ': the endpoint check needs the sidecar\'s egress module');
    if (!egress.classifyHost(u.hostname).public) throw new Error(who + ': refusing an endpoint on an internal host (' + egress.normalizeHost(u.hostname) + ')');
    return u;
  }

  // The consumer that stops reading owns the response body. The fetch wrapper
  // returns a live Response and gracefully closes its dispatcher in the background;
  // abandoning an unread body there would keep the socket alive after our deadline.
  async function discardResponse(response) {
    const body = response && response.body;
    if (!body) return;
    try {
      if (typeof body.cancel === 'function') await body.cancel();
      else if (typeof body.destroy === 'function') body.destroy();
    } catch (error) { if (failNote) failNote('connector.oauth.discard-body', error); }
  }

  async function getJson(fetchImpl, url, label, net) {
    assertSafeUrl(url, label);
    try { return await withDeadline(net, async signal => {
      const res = await fetchImpl(url, { headers: { 'Accept': 'application/json', 'MCP-Protocol-Version': '2025-06-18' }, redirect: 'manual', signal });
      if (!res || res.status < 200 || res.status >= 300) {
        await discardResponse(res);
        throw new Error((label || 'fetch') + ' HTTP ' + (res && res.status));
      }
      try { return await res.json(); } catch (e) { throw new Error((label || 'fetch') + ' returned non-JSON'); }
    }, label); }
    catch (e) { throw new Error((label || 'fetch') + ' failed: ' + ((e && e.message) || e)); }
  }

  // The default RFC 9728 metadata URL when the server didn't hand one over: origin + /.well-known/oauth-protected-
  // resource + the resource path (path-suffixed, matching what Notion/Linear/Sentry actually serve).
  function defaultResourceMetadataUrl(serverUrl) {
    const u = new URL(serverUrl);
    const path = u.pathname && u.pathname !== '/' ? u.pathname.replace(/\/$/, '') : '';
    return u.origin + '/.well-known/oauth-protected-resource' + path;
  }
  function asMetadataUrls(authServer) {
    const u = new URL(String(authServer));
    const path = u.pathname && u.pathname !== '/' ? u.pathname.replace(/\/$/, '') : '';
    const base = u.origin + path;
    // RFC 8414 inserts the well-known segment between the authority and an issuer path. This matters for
    // providers such as monday.com, whose protected-resource metadata advertises
    // `https://auth.monday.com/mcp`: its metadata lives at
    // `https://auth.monday.com/.well-known/oauth-authorization-server/mcp`, not below `/mcp/.well-known/`.
    // OIDC discovery keeps its established issuer-relative form as the compatibility fallback.
    return [u.origin + '/.well-known/oauth-authorization-server' + path, base + '/.well-known/openid-configuration'];
  }

  function chooseTokenEndpointAuthMethod(methods) {
    const supported = Array.isArray(methods) ? methods.map(String) : [];
    // Prefer a public PKCE client. A few hosted MCP providers require a dynamically-issued confidential client.
    if (!supported.length || supported.indexOf('none') >= 0) return 'none';
    if (supported.indexOf('client_secret_post') >= 0) return 'client_secret_post';
    if (supported.indexOf('client_secret_basic') >= 0) return 'client_secret_basic';
    throw new Error('authorization server requires an unsupported token endpoint authentication method');
  }

  /* METADATA CHECKS (audit 2026-09-25 #21). The AS metadata is served by the (untrusted) server being connected:
       · issuer (RFC 8414 §3.3): when present it MUST equal the authorization server the resource named, or one
         server's metadata could be substituted for another's (mix-up). Compared exactly, modulo a trailing slash.
         A document with no issuer is tolerated — several hosted MCP servers omit it, and refusing would break them.
       · PKCE: we always send S256. A server that ADVERTISES its methods without S256 is refused up front instead
         of silently receiving a challenge it will ignore. (Absent list = unknown, tolerated, as before.)
       · endpoints: authorization_endpoint is opened in the user's browser, token/registration receive the code
         and client material — all three must be https on a public host, carry no embedded credentials, and the
         authorization endpoint has no fragment (RFC 6749 §3.1). Checked here, for catalog and custom alike. */
  function sameIssuer(a, b) { return String(a || '').replace(/\/+$/, '') === String(b || '').replace(/\/+$/, ''); }
  function assertEndpoint(raw, label) {
    const u = assertSafeUrl(String(raw), label);
    if (u.username || u.password) throw new Error(label + ': url cannot contain embedded credentials');
    return u;
  }
  function checkAuthServerMetadata(asMeta, authServer) {
    if (asMeta.issuer != null && !sameIssuer(asMeta.issuer, authServer)) {
      throw new Error('authorization-server metadata issuer mismatch (expected ' + authServer + ', got ' + String(asMeta.issuer).slice(0, 200) + ')');
    }
    if (Array.isArray(asMeta.code_challenge_methods_supported) && asMeta.code_challenge_methods_supported.map(String).indexOf('S256') < 0) {
      throw new Error('authorization server does not support PKCE S256');
    }
    if (assertEndpoint(asMeta.authorization_endpoint, 'authorization endpoint').hash) throw new Error('authorization endpoint: url cannot contain a fragment');
    assertEndpoint(asMeta.token_endpoint, 'token endpoint');
    if (asMeta.registration_endpoint) assertEndpoint(asMeta.registration_endpoint, 'client registration');
  }

  // DISCOVERY: server URL (+ optional WWW-Authenticate header) -> the AS endpoints the flow needs.
  async function discover(opts) {
    opts = opts || {};
    const fetchImpl = opts.fetchImpl; if (typeof fetchImpl !== 'function') throw new Error('discover: fetchImpl required');
    const serverUrl = String(opts.serverUrl || ''); if (!serverUrl) throw new Error('discover: serverUrl required');
    const parsed = parseWwwAuthenticate(opts.wwwAuthenticate);
    const prmUrl = parsed.resourceMetadata || defaultResourceMetadataUrl(serverUrl);
    const prm = await getJson(fetchImpl, prmUrl, 'protected-resource metadata', opts);
    const servers = prm.authorization_servers || (prm.authorization_server ? [prm.authorization_server] : []);
    if (!servers.length) throw new Error('no authorization_servers in resource metadata');
    const authServer = String(servers[0]);
    let asMeta = null, lastErr = null;
    for (const asUrl of asMetadataUrls(authServer)) {
      try { asMeta = await getJson(fetchImpl, asUrl, 'authorization-server metadata', opts); break; } catch (e) { lastErr = e; }
    }
    if (!asMeta) throw lastErr || new Error('no authorization-server metadata');
    if (!asMeta.authorization_endpoint || !asMeta.token_endpoint) throw new Error('authorization-server metadata missing endpoints');
    checkAuthServerMetadata(asMeta, authServer);
    return {
      authorizationServer: authServer,
      authorizationEndpoint: String(asMeta.authorization_endpoint),
      tokenEndpoint: String(asMeta.token_endpoint),
      registrationEndpoint: asMeta.registration_endpoint ? String(asMeta.registration_endpoint) : '',
      codeChallengeMethods: Array.isArray(asMeta.code_challenge_methods_supported) ? asMeta.code_challenge_methods_supported : ['S256'],
      tokenEndpointAuthMethods: Array.isArray(asMeta.token_endpoint_auth_methods_supported) ? asMeta.token_endpoint_auth_methods_supported : [],
      scopesSupported: Array.isArray(asMeta.scopes_supported) ? asMeta.scopes_supported : null,
      // The protected resource, not the authorization server, is authoritative for the scopes this MCP server
      // needs. Base44 advertises `app:mcp offline` here; omitting them produces a valid-looking consent URL whose
      // token is unusable for the MCP resource.
      resourceScopes: Array.isArray(prm.scopes_supported) ? prm.scopes_supported.map(String) : null,
      resource: serverUrl,                 // RFC 8707 resource indicator = the canonical MCP server URL
      resourceMetadataUrl: prmUrl
    };
  }

  // RFC 7591 DYNAMIC CLIENT REGISTRATION: mint a PKCE client bound to our loopback redirect. Prefer public
  // clients, but retain a provider-issued secret when AS metadata requires confidential token authentication.
  async function registerClient(opts) {
    opts = opts || {};
    const fetchImpl = opts.fetchImpl; if (typeof fetchImpl !== 'function') throw new Error('registerClient: fetchImpl required');
    if (!opts.registrationEndpoint) throw new Error('registerClient: registrationEndpoint required (server has no dynamic registration)');
    if (!opts.redirectUri) throw new Error('registerClient: redirectUri required');
    const requestedAuthMethod = ['none', 'client_secret_post', 'client_secret_basic'].indexOf(String(opts.tokenEndpointAuthMethod || '')) >= 0
      ? String(opts.tokenEndpointAuthMethod) : 'none';
    const body = {
      client_name: opts.clientName || 'StarNet',
      redirect_uris: [opts.redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: requestedAuthMethod,
      application_type: 'native'
    };
    assertSafeUrl(opts.registrationEndpoint, 'client registration');
    try { return await withDeadline(opts, async signal => {
      const res = await fetchImpl(opts.registrationEndpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' }, body: JSON.stringify(body), redirect: 'manual', signal });
      if (!res || res.status < 200 || res.status >= 300) {
        let d = '', text = '';
        try { text = String(await res.text()); } catch (e) { if (failNote) failNote('connector.oauth.dcr-body', e); }   // no body: the status alone is said
        try {
          const j = JSON.parse(text);
          if (j && typeof j.error === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(j.error)) d = j.error;
        } catch (_) {}
        // A vendor that answers registration with a WEB PAGE (a bot check / WAF interstitial: Fiverr, 11-30)
        // refused the app, not the user. Say whose host refused, never the page itself (it is untrusted HTML).
        let ctype = '';
        try { ctype = String((res && res.headers && res.headers.get && res.headers.get('content-type')) || ''); } catch (e) { if (failNote) failNote('connector.oauth.dcr-ctype', e); }
        const webPage = /\btext\/html\b|\bapplication\/xhtml/i.test(ctype) || /^\s*</.test(text);
        const err = webPage
          ? new Error(registrationHost(opts.registrationEndpoint) + ' refused app registration (HTTP ' + (res && res.status) + '; it returned a web page, likely a bot check).')
          : new Error('client registration HTTP ' + (res && res.status) + (d ? ' — ' + d : ''));
        err.code = 'dcr_refused';   // stable for the UI; the message stays the only words a user reads
        err.sanitized = webPage;    // already a whole sentence: the outer catch must not prefix it
        throw err;
      }
      let j; try { j = await res.json(); } catch (e) { throw new Error('client registration returned non-JSON'); }
      if (!j.client_id) throw new Error('client registration response had no client_id');
      const responseMethod = ['none', 'client_secret_post', 'client_secret_basic'].indexOf(String(j.token_endpoint_auth_method || '')) >= 0
        ? String(j.token_endpoint_auth_method) : requestedAuthMethod;
      const clientSecret = responseMethod === 'none' ? '' : (j.client_secret ? String(j.client_secret) : '');
      if (responseMethod !== 'none' && !clientSecret) throw new Error('client registration response had no client_secret for ' + responseMethod);
      return { clientId: String(j.client_id), clientSecret, tokenEndpointAuthMethod: responseMethod, raw: j };
    }, 'client registration'); }
    catch (e) {
      const wrapped = new Error(e && e.sanitized ? e.message : 'client registration failed: ' + ((e && e.message) || e));
      if (e && e.code === 'dcr_refused') wrapped.code = 'dcr_refused';
      throw wrapped;
    }
  }
  // the registration endpoint's host only (no path, query or credentials) for a user-facing refusal line
  function registrationHost(raw) {
    try { return new URL(String(raw)).hostname || 'the service'; } catch (_) { return 'the service'; }
  }

  function buildAuthorizeUrl(o) {
    o = o || {};
    if (!o.authorizationEndpoint) throw new Error('buildAuthorizeUrl needs authorizationEndpoint');
    if (!o.clientId) throw new Error('buildAuthorizeUrl needs clientId');
    if (!o.redirectUri) throw new Error('buildAuthorizeUrl needs redirectUri');
    if (!o.challenge) throw new Error('buildAuthorizeUrl needs a PKCE challenge');
    // the URL the user's browser opens: https, public host, no credentials, no fragment — for every path in
    // (discovered AND catalog staticOauth rows), not only the custom-server one (audit 2026-09-25 #21)
    if (assertEndpoint(o.authorizationEndpoint, 'authorization endpoint').hash) throw new Error('authorization endpoint: url cannot contain a fragment');
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: o.clientId,
      redirect_uri: o.redirectUri,
      code_challenge: o.challenge,
      code_challenge_method: 'S256',
      state: o.state || ''
    });
    if (o.resource) q.set('resource', o.resource);               // RFC 8707 — bind the token to this MCP server
    const scope = Array.isArray(o.scope) ? o.scope.join(' ') : (o.scope || '');
    if (scope) q.set('scope', scope);
    // provider-specific authorize params from catalog staticOauth (e.g. Google's access_type=offline +
    // prompt=consent, without which no refresh token is ever issued). Reserved params can't be overridden.
    if (o.extraParams && typeof o.extraParams === 'object') {
      for (const k of Object.keys(o.extraParams)) {
        if (!q.has(k)) q.set(k, String(o.extraParams[k]));
      }
    }
    const sep = o.authorizationEndpoint.indexOf('?') >= 0 ? '&' : '?';
    return o.authorizationEndpoint + sep + q.toString();
  }

  function tokensFromResponse(resp, fetchedAtMs, priorRefresh) {
    resp = resp || {};
    const expiresInMs = (Number(resp.expires_in) || 3600) * 1000;
    return {
      accessToken: resp.access_token || '',
      refreshToken: resp.refresh_token || priorRefresh || '',
      expiresAt: fetchedAtMs + expiresInMs,
      scope: resp.scope || '',
      tokenType: resp.token_type || 'Bearer'
    };
  }
  // refresh a bit early (skew) so a token never expires mid-request. `now` injected.
  function needsRefresh(expiresAt, now, skewMs) {
    if (!expiresAt) return true;
    return now >= (expiresAt - (skewMs == null ? 60000 : skewMs));
  }

  function formEncode(value) {
    return new URLSearchParams({ v: String(value == null ? '' : value) }).toString().slice(2);
  }

  function authenticateTokenRequest(params, opts) {
    const method = String((opts && opts.tokenEndpointAuthMethod) || 'none');
    const secret = String((opts && opts.clientSecret) || '');
    const headers = {};
    if (['none', 'client_secret_post', 'client_secret_basic'].indexOf(method) < 0) {
      throw new Error('unsupported token endpoint authentication method');
    }
    if (method === 'client_secret_post') {
      if (!secret) throw new Error('token request needs a client secret');
      params.client_secret = secret;
    } else if (method === 'client_secret_basic') {
      if (!secret) throw new Error('token request needs a client secret');
      headers.Authorization = 'Basic ' + Buffer.from(formEncode(params.client_id) + ':' + formEncode(secret)).toString('base64');
      delete params.client_id;
    }
    return headers;
  }

  async function postForm(fetchImpl, tokenEndpoint, params, label, net) {
    assertSafeUrl(tokenEndpoint, label);
    const authHeaders = authenticateTokenRequest(params, net);
    try { return await withDeadline(net, async signal => {
      const res = await fetchImpl(tokenEndpoint, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json' }, authHeaders), body: new URLSearchParams(params).toString(), redirect: 'manual', signal });
      if (!res || res.status < 200 || res.status >= 300) {
        // Token endpoints may echo submitted fields in a free-form error body. Keep a bounded OAuth error code
        // only; descriptions and raw bodies never enter logs, connector status, or model-visible tool results.
        let d = '';
        try {
          const j = JSON.parse(await res.text());
          if (j && typeof j.error === 'string' && /^[a-z0-9_.-]{1,64}$/i.test(j.error)) d = j.error;
        } catch (_) {}
        throw new Error((label || 'token request') + ' HTTP ' + (res && res.status) + (d ? ' — ' + d : ''));
      }
      try { return await res.json(); } catch (e) { throw new Error((label || 'token request') + ' returned non-JSON'); }
    }, label); }
    catch (e) { throw new Error((label || 'token request') + ' failed: ' + ((e && e.message) || e)); }
  }

  async function exchangeCode(o) {
    o = o || {};
    if (!o.fetchImpl) throw new Error('exchangeCode: fetchImpl required');
    const params = {
      grant_type: 'authorization_code',
      code: o.code || '',
      redirect_uri: o.redirectUri || '',
      client_id: o.clientId || '',
      code_verifier: o.verifier || ''
    };
    if (o.resource) params.resource = o.resource;
    const json = await postForm(o.fetchImpl, o.tokenEndpoint, params, 'code exchange', o);
    return tokensFromResponse(json, o.now || 0, '');
  }

  async function refreshTokens(o) {
    o = o || {};
    if (!o.fetchImpl) throw new Error('refreshTokens: fetchImpl required');
    const params = { grant_type: 'refresh_token', refresh_token: o.refreshToken || '', client_id: o.clientId || '' };
    if (o.resource) params.resource = o.resource;
    const json = await postForm(o.fetchImpl, o.tokenEndpoint, params, 'token refresh', o);
    if (json.error || !json.access_token) throw new Error('token refresh failed: ' +
      (/^[a-z0-9_.-]{1,64}$/i.test(json.error || '') ? json.error : 'missing access_token'));
    return tokensFromResponse(json, o.now || 0, o.refreshToken || '');   // keep the old refresh_token if the AS omits a new one
  }

  return {
    base64url, makeVerifier, challengeOf, parseWwwAuthenticate,
    defaultResourceMetadataUrl, discover, registerClient, buildAuthorizeUrl,
    exchangeCode, refreshTokens, tokensFromResponse, needsRefresh, withDeadline, discardResponse, chooseTokenEndpointAuthMethod,
    DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS,
    _internals: { asMetadataUrls, getJson, postForm, authenticateTokenRequest }
  };
});
