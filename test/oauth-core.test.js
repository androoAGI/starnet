/* node test/oauth-core.test.js — unit + loopback socket tests for sidecar/oauth-core.js.
   Covers RFC 7636 Appendix B PKCE vector, state token generation, authorize URL building,
   skew-aware expiry, token response normalization, JWT claim decoding, XSS-safe callback HTML,
   and real 127.0.0.1 loopback HTTP callback receive / state-mismatch / provider-error / timeout / close. */
'use strict';

const http = require('node:http');
const A = require('./_assert.js');
const O = require('../sidecar/oauth-core.js');
const spotifyPkce = require('../sidecar/spotify/pkce.js');
const mcpOauth = require('../sidecar/mcp/oauth.js');
const codexAuth = require('../sidecar/providers/codex-auth.js');
const oauthDevice = require('../sidecar/providers/oauth-device.js');

function httpRequest(url, method) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method: method || 'GET' }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8')
      }));
    });
    req.on('error', reject);
    req.end();
  });
}

(async () => {
  // ---- 1. base64UrlEncode ----
  {
    A.eq(O.base64UrlEncode(Buffer.from([0xfb, 0xff, 0xfe])), '-__-', 'base64UrlEncode maps + to - and / to _');
    A.eq(O.base64UrlEncode(Buffer.from([0xff])), '_w', 'base64UrlEncode strips trailing = padding');
    A.eq(O.base64UrlEncode(new Uint8Array([0x00, 0x01, 0x02])), 'AAEC', 'base64UrlEncode accepts Uint8Array');
    A.eq(O.base64UrlEncode('hello'), 'aGVsbG8', 'base64UrlEncode accepts string input');
  }

  // ---- 2. RFC 7636 Appendix B PKCE test vector ----
  {
    const RFC_BYTES = Buffer.from([
      116, 24, 223, 180, 151, 153, 224, 37, 79, 250, 96, 125, 216, 173, 187, 186,
      22, 212, 37, 77, 105, 214, 191, 240, 91, 88, 5, 88, 83, 132, 141, 121
    ]);
    const RFC_VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    const RFC_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

    const pair = O.createPkcePair(RFC_BYTES);
    A.eq(pair.verifier, RFC_VERIFIER, 'createPkcePair matches RFC 7636 Appendix B verifier');
    A.eq(pair.challenge, RFC_CHALLENGE, 'createPkcePair matches RFC 7636 Appendix B S256 challenge');
    A.eq(pair.method, 'S256', 'createPkcePair reports method S256');

    const pairFromFn = O.createPkcePair(() => RFC_BYTES);
    A.eq(pairFromFn.verifier, RFC_VERIFIER, 'createPkcePair accepts injectable randomBytes function');
    A.eq(pairFromFn.challenge, RFC_CHALLENGE, 'createPkcePair function form produces identical challenge');

    const fresh = O.createPkcePair();
    A.ok(fresh.verifier.length >= 43 && fresh.verifier.length <= 128, 'default createPkcePair verifier length in 43..128');
    A.ok(/^[A-Za-z0-9_-]+$/.test(fresh.verifier), 'default createPkcePair verifier is URL-safe');
    A.eq(O.pkceChallenge(fresh.verifier), fresh.challenge, 'default createPkcePair challenge matches pkceChallenge');

    A.eq(O.makePkceVerifier(Buffer.alloc(120, 0x41)).length, 128, 'makePkceVerifier clamps to RFC 7636 max 128 chars');
    A.throws(() => O.makePkceVerifier(Buffer.alloc(0)), 'makePkceVerifier rejects empty bytes');
    A.throws(() => O.makePkceVerifier(Buffer.alloc(16, 1)), 'makePkceVerifier rejects fewer than 32 bytes');

    // Cross-module delegation parity on RFC 7636 vector
    A.eq(spotifyPkce.makeVerifier(RFC_BYTES), RFC_VERIFIER, 'spotify/pkce delegates makeVerifier to oauth-core');
    A.eq(spotifyPkce.challengeOf(RFC_VERIFIER), RFC_CHALLENGE, 'spotify/pkce delegates challengeOf to oauth-core');
    A.eq(mcpOauth.makeVerifier(RFC_BYTES), RFC_VERIFIER, 'mcp/oauth delegates makeVerifier to oauth-core');
    A.eq(mcpOauth.challengeOf(RFC_VERIFIER), RFC_CHALLENGE, 'mcp/oauth delegates challengeOf to oauth-core');
  }

  // ---- 3. createStateToken ----
  {
    const st = O.createStateToken();
    A.eq(st.length, 32, 'default createStateToken (24 bytes) encodes to 32 base64url chars');
    A.ok(/^[A-Za-z0-9_-]+$/.test(st), 'default createStateToken is URL-safe');

    const det = O.createStateToken(16, n => Buffer.alloc(n, 0xab));
    A.eq(det, O.base64UrlEncode(Buffer.alloc(16, 0xab)), 'createStateToken uses injected randomBytes function');
    A.eq(O.createStateToken(Buffer.from([1, 2, 3, 4])), 'AQIDBA', 'createStateToken accepts direct Buffer');

    A.throws(() => O.createStateToken(0), 'createStateToken rejects 0 bytes');
    A.throws(() => O.createStateToken(-4), 'createStateToken rejects negative byte length');
    A.throws(() => O.createStateToken(Buffer.alloc(0)), 'createStateToken rejects empty Buffer');
  }

  // ---- 4. buildAuthorizeUrl ----
  {
    const u1 = O.buildAuthorizeUrl('https://auth.example/authorize', {
      response_type: 'code',
      client_id: 'cid-1',
      scope: null,
      resource: undefined,
      state: 'st-1'
    });
    const p1 = new URL(u1);
    A.eq(p1.origin + p1.pathname, 'https://auth.example/authorize', 'buildAuthorizeUrl preserves base URL');
    A.eq(p1.searchParams.get('response_type'), 'code', 'buildAuthorizeUrl writes string params');
    A.eq(p1.searchParams.get('client_id'), 'cid-1', 'buildAuthorizeUrl writes client_id');
    A.eq(p1.searchParams.get('state'), 'st-1', 'buildAuthorizeUrl writes state');
    A.eq(p1.searchParams.has('scope'), false, 'buildAuthorizeUrl skips null values');
    A.eq(p1.searchParams.has('resource'), false, 'buildAuthorizeUrl skips undefined values');

    const u2 = O.buildAuthorizeUrl('https://auth.example/authorize?tenant=acme', { client_id: 'cid-2' });
    A.eq(u2, 'https://auth.example/authorize?tenant=acme&client_id=cid-2', 'buildAuthorizeUrl appends with & when base URL already has query');

    const u3 = O.buildAuthorizeUrl('https://auth.example/authorize', { a: null, b: undefined });
    A.eq(u3, 'https://auth.example/authorize', 'buildAuthorizeUrl returns bare base URL when all params omitted');

    A.throws(() => O.buildAuthorizeUrl('', { a: '1' }), 'buildAuthorizeUrl throws when baseUrl is empty');
  }

  // ---- 5. isTokenExpiring ----
  {
    A.eq(O.isTokenExpiring(200_000, 100_000), false, 'isTokenExpiring false outside default 60s skew');
    A.eq(O.isTokenExpiring(160_000, 100_000), true, 'isTokenExpiring true right at default 60s skew boundary');
    A.eq(O.isTokenExpiring(150_000, 100_000), true, 'isTokenExpiring true inside default 60s skew');
    A.eq(O.isTokenExpiring(150_000, 100_000, 10_000), false, 'isTokenExpiring honors custom smaller skew');
    A.eq(O.isTokenExpiring(100_000, 100_000, 0), true, 'isTokenExpiring true at exact expiry with 0 skew');
    A.eq(O.isTokenExpiring(0, 100_000), true, 'isTokenExpiring fails safe when expiresAtMs is 0');
    A.eq(O.isTokenExpiring(NaN, 100_000), true, 'isTokenExpiring fails safe when expiresAtMs is NaN');
    A.eq(O.isTokenExpiring(200_000, undefined), true, 'isTokenExpiring fails safe when nowMs is absent');
    A.eq(O.isTokenExpiring(200_000, NaN), true, 'isTokenExpiring fails safe when nowMs is NaN');
  }

  // ---- 6. parseTokenResponse ----
  {
    const t1 = O.parseTokenResponse({
      access_token: 'at-1',
      refresh_token: 'rt-1',
      expires_in: 1800,
      token_type: 'MAC',
      scope: 'read write'
    }, 5_000);
    A.eq(t1.accessToken, 'at-1', 'parseTokenResponse normalizes access_token');
    A.eq(t1.refreshToken, 'rt-1', 'parseTokenResponse normalizes refresh_token');
    A.eq(t1.expiresAt, 5_000 + 1800 * 1000, 'parseTokenResponse computes expiresAt from nowMs + expires_in');
    A.eq(t1.expiresIn, 1800, 'parseTokenResponse preserves numeric expiresIn');
    A.eq(t1.tokenType, 'MAC', 'parseTokenResponse normalizes token_type');
    A.eq(t1.scope, 'read write', 'parseTokenResponse normalizes scope');

    const t2 = O.parseTokenResponse({ access_token: 'at-2', scope: ['a', 'b'] }, 1_000, { priorRefresh: 'rt-old' });
    A.eq(t2.refreshToken, 'rt-old', 'parseTokenResponse preserves priorRefresh when omitted');
    A.eq(t2.expiresAt, 1_000 + 3600 * 1000, 'parseTokenResponse defaults missing expires_in to 3600s');
    A.eq(t2.expiresIn, null, 'parseTokenResponse marks omitted expiresIn as null');
    A.eq(t2.tokenType, 'Bearer', 'parseTokenResponse defaults tokenType to Bearer');
    A.eq(t2.scope, 'a b', 'parseTokenResponse joins array scope');

    const t3 = O.parseTokenResponse({ access_token: 'at-3' }, 1_000, { defaultExpiresInSec: 0 });
    A.eq(t3.expiresAt, 0, 'parseTokenResponse sets expiresAt 0 when defaultExpiresInSec is 0 and expires_in absent');

    const t4 = O.parseTokenResponse(null, 0);
    A.eq(t4.accessToken, '', 'parseTokenResponse handles null input safely');
  }

  // ---- 7. decodeJwtClaims + isoNow ----
  {
    // Payload containing URL-safe base64 chars (- and _) to verify base64url decoding
    const payloadObj = { sub: 'user>1?2', exp: 1700000000, note: '>>>???' };
    const jwt = O.base64UrlEncode('{"alg":"none"}') + '.' + O.base64UrlEncode(JSON.stringify(payloadObj)) + '.sig';
    const claims = O.decodeJwtClaims(jwt);
    A.eq(claims.sub, 'user>1?2', 'decodeJwtClaims decodes base64url JWT claims');
    A.eq(claims.exp, 1700000000, 'decodeJwtClaims preserves numeric exp');
    A.eq(codexAuth.decodeJwtClaims(jwt).sub, 'user>1?2', 'codex-auth delegates decodeJwtClaims to oauth-core');
    A.eq(oauthDevice.decodeJwtClaims(jwt).sub, 'user>1?2', 'oauth-device delegates decodeJwtClaims to oauth-core');
    A.eq(O.decodeJwtClaims('opaque'), {}, 'decodeJwtClaims returns {} for opaque token');
    A.eq(O.decodeJwtClaims('a.' + O.base64UrlEncode('[1,2]') + '.c'), {}, 'decodeJwtClaims rejects JSON array payload');

    A.eq(O.isoNow(Date.UTC(2026, 11, 13, 1, 2, 3, 456)), '2026-12-13T01:02:03Z', 'isoNow formats ms epoch without millis');
    A.eq(O.isoNow(undefined), '', 'isoNow returns empty string for non-number');
  }

  // ---- 8. renderCallbackHtml (XSS protection) ----
  {
    const xssTitle = '<script>alert("t")</script>';
    const xssDetail = '<img src=x onerror="alert(1)"> & \'quote\'';
    const htmlBadRedirect = O.renderCallbackHtml({
      ok: false,
      title: xssTitle,
      detail: xssDetail,
      redirectUrl: 'javascript:alert(document.cookie)'
    });
    A.ok(!/<script>/i.test(htmlBadRedirect), 'renderCallbackHtml never emits raw <script> tag');
    A.ok(!/<img\b/i.test(htmlBadRedirect), 'renderCallbackHtml never emits raw <img> tag');
    A.ok(!/javascript:/i.test(htmlBadRedirect), 'renderCallbackHtml strips javascript: redirectUrl');
    A.ok(htmlBadRedirect.indexOf('&lt;script&gt;alert(&quot;t&quot;)&lt;/script&gt;') >= 0, 'renderCallbackHtml escapes title HTML entities');
    A.ok(htmlBadRedirect.indexOf('&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;quote&#39;') >= 0, 'renderCallbackHtml escapes detail HTML entities');

    const htmlDataRedirect = O.renderCallbackHtml({
      ok: true,
      title: 'OK',
      detail: 'Done',
      redirectUrl: 'data:text/html,<script>alert(1)</script>'
    });
    A.ok(!/data:text\/html/i.test(htmlDataRedirect), 'renderCallbackHtml strips data: redirectUrl');

    const htmlGoodRedirect = O.renderCallbackHtml({
      ok: true,
      title: 'Connected',
      detail: 'Returning to StarNet',
      redirectUrl: 'http://127.0.0.1:8787/?ok=1&tab=connectors'
    });
    A.ok(htmlGoodRedirect.indexOf('http-equiv="refresh"') >= 0, 'renderCallbackHtml includes meta refresh for safe http redirect');
    A.ok(htmlGoodRedirect.indexOf('href="http://127.0.0.1:8787/?ok=1&amp;tab=connectors"') >= 0, 'renderCallbackHtml HTML-escapes redirect URL in href');
  }

  // ---- 9. startLoopbackCallback: validation + real HTTP receive / state-mismatch / error / timeout / close ----
  {
    let hostRejected = false;
    try { await O.startLoopbackCallback({ host: '0.0.0.0' }); } catch (e) { hostRejected = /loopback/.test(e.message); }
    A.eq(hostRejected, true, 'startLoopbackCallback refuses non-loopback bind host 0.0.0.0');

    // 9a. Happy path: ignores /favicon.ico (404) & POST (405), accepts matching GET /cb
    let cbSeen = null;
    const srv1 = await O.startLoopbackCallback({
      path: '/cb',
      expectedState: 'state-ok-1',
      timeoutMs: 5000,
      onResult: r => { cbSeen = r; }
    });
    A.ok(srv1.port > 0, 'startLoopbackCallback allocates an ephemeral port');
    A.eq(srv1.url, 'http://127.0.0.1:' + srv1.port + '/cb', 'startLoopbackCallback builds exact loopback URL');

    const fav = await httpRequest('http://127.0.0.1:' + srv1.port + '/favicon.ico', 'GET');
    A.eq(fav.status, 404, 'unrelated path returns 404 without closing listener');

    const postResp = await httpRequest(srv1.url + '?code=abc&state=state-ok-1', 'POST');
    A.eq(postResp.status, 405, 'non-GET callback returns 405 without closing listener');

    const okResp = await httpRequest(srv1.url + '?code=AUTH_CODE_9&state=state-ok-1&scope=read', 'GET');
    A.eq(okResp.status, 200, 'valid callback returns HTTP 200');
    A.ok(/text\/html/.test(okResp.headers['content-type'] || ''), 'callback response is text/html');
    const res1 = await srv1.waitForCallback;
    A.eq(res1.ok, true, 'waitForCallback resolves ok:true on valid callback');
    A.eq(res1.code, 'AUTH_CODE_9', 'waitForCallback captures authorization code');
    A.eq(res1.state, 'state-ok-1', 'waitForCallback captures matching state');
    A.eq(res1.params.scope, 'read', 'waitForCallback preserves extra query params');
    A.eq(cbSeen && cbSeen.code, 'AUTH_CODE_9', 'onResult callback receives the resolved result');
    await srv1.close(); // idempotent after auto-close

    // 9b. State mismatch
    let mismatchSeen = null;
    const srv2 = await O.startLoopbackCallback({
      path: '/cb',
      expectedState: 'expected-secret-state',
      timeoutMs: 5000,
      onResult: r => { mismatchSeen = r; }
    });
    const badStateResp = await httpRequest(srv2.url + '?code=STOLEN&state=wrong-state', 'GET');
    A.eq(badStateResp.status, 400, 'state mismatch returns HTTP 400');
    const res2 = await srv2.waitForCallback;
    A.eq(res2.ok, false, 'state mismatch settles ok:false');
    A.eq(res2.error, 'state_mismatch', 'state mismatch reports error=state_mismatch');
    A.eq(res2.code, '', 'state mismatch discards authorization code');
    A.eq(mismatchSeen && mismatchSeen.error, 'state_mismatch', 'onResult observes state_mismatch');

    // 9c. Provider error param with XSS payload
    const srv3 = await O.startLoopbackCallback({
      path: '/cb',
      expectedState: 'st-err',
      timeoutMs: 5000
    });
    const errResp = await httpRequest(
      srv3.url + '?error=access_denied&error_description=' + encodeURIComponent('<script>evil()</script>') + '&state=st-err',
      'GET'
    );
    A.eq(errResp.status, 400, 'provider error callback returns HTTP 400');
    A.ok(!/<script>/i.test(errResp.body), 'provider error callback escapes HTML in error_description');
    A.ok(errResp.body.indexOf('&lt;script&gt;evil()&lt;/script&gt;') >= 0, 'escaped error_description rendered safely');
    const res3 = await srv3.waitForCallback;
    A.eq(res3.ok, false, 'provider error settles ok:false');
    A.eq(res3.error, 'access_denied', 'provider error preserves OAuth error code');

    // 9d. Missing code
    const srv4 = await O.startLoopbackCallback({
      path: '/cb',
      expectedState: 'st-nc',
      timeoutMs: 5000
    });
    const noCodeResp = await httpRequest(srv4.url + '?state=st-nc', 'GET');
    A.eq(noCodeResp.status, 400, 'missing code returns HTTP 400');
    const res4 = await srv4.waitForCallback;
    A.eq(res4.ok, false, 'missing code settles ok:false');
    A.eq(res4.error, 'missing_code', 'missing code reports error=missing_code');

    // 9e. Timeout
    let timeoutSeen = null;
    const srv5 = await O.startLoopbackCallback({
      path: '/cb',
      timeoutMs: 40,
      onResult: r => { timeoutSeen = r; }
    });
    const res5 = await srv5.waitForCallback;
    A.eq(res5.ok, false, 'timeout settles ok:false');
    A.eq(res5.error, 'timeout', 'timeout reports error=timeout');
    A.eq(timeoutSeen && timeoutSeen.error, 'timeout', 'onResult receives timeout result');

    // 9f. Explicit close before callback
    const srv6 = await O.startLoopbackCallback({ path: '/cb', timeoutMs: 5000 });
    await srv6.close();
    await srv6.close(); // second close is a safe no-op
    const res6 = await srv6.waitForCallback;
    A.eq(res6.ok, false, 'explicit close settles ok:false');
    A.eq(res6.error, 'closed', 'explicit close reports error=closed');
  }

  A.report('oauth-core.test');
})().catch(e => {
  console.error('oauth-core.test FAILED:', e && e.stack || e);
  process.exit(1);
});
