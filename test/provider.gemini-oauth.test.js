/* node test/provider.gemini-oauth.test.js — GEMINI OAUTH: the Google sign-in (google-oauth.js), the Code Assist project
   setup (code-assist.js), and the Gemini adapter's codeAssist mode (gemini.js), all fed canned HTTP through injected
   fakes. Zero network, no real listener (the loopback server is an injected fake that hands back its request handler).
     · sign-in: Google's consent URL (Gemini CLI's installed-app client, PKCE S256, loopback redirect, offline access),
       pending until the browser lands, the state check, the code exchange (verifier matches the challenge), the
       listener closing, a cancelled consent, and no secret in any error.
     · refresh: invalid_grant -> re-sign-in; a 5xx -> transient; the refresh token kept when Google omits it.
     · setupUser: an onboarded account's project; a new free-tier account onboarded with NO project and its long-running
       operation polled; Google's ineligible-tier and verification refusals carried in Google's own words.
     · adapter: the cloudcode-pa endpoint, bearer token, {model, project, user_prompt_id, request} envelope, the
       {response:{…}} frame unwrap, one project lookup per adapter, no per-token price, the static roster, and errors
       signed 'gemini oauth http …' (the page's door for this card). */
'use strict';
const A = require('./_assert.js');
const crypto = require('crypto');
const { makeGoogleOAuth, PUBLIC_CLIENT_ID } = require('../sidecar/providers/google-oauth.js');
const codeAssist = require('../sidecar/providers/code-assist.js');
const { makeGeminiProvider } = require('../sidecar/providers/gemini.js');

const json = (obj, status) => new Response(JSON.stringify(obj), { status: status || 200, headers: { 'Content-Type': 'application/json' } });
function recordingFetch(handler) {
  const calls = [];
  const f = async (url, init) => { calls.push({ url: String(url), init: init || {} }); return handler(String(url), init || {}, calls.length - 1); };
  f.calls = calls;
  return f;
}
const formObj = init => Object.fromEntries(new URLSearchParams(init.body));
let seed = 1;
const fakeRandom = n => { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) b[i] = (seed * 31 + i * 7) & 0xff; seed++; return b; };
function fakeListen() {
  const l = { handler: null, closed: 0, port: 8085 };
  l.listen = async (port, onRequest) => { l.handler = onRequest; l.asked = port; return { port: l.port, close: () => { l.closed++; } }; };
  l.hit = (pathAndQuery) => l.handler(new URL(pathAndQuery, 'http://127.0.0.1'));
  return l;
}
const b64url = buf => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const line = obj => 'data: ' + JSON.stringify(obj);
const sse = text => new Response(text, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
async function collect(p, req) { const out = []; for await (const e of p.stream(req)) out.push(e); return out; }

(async () => {
  // ---------------- SIGN-IN ----------------
  {
    const L = fakeListen();
    const g = makeGoogleOAuth({ providerId: 'gemini-oauth', listen: L.listen, randomBytes: fakeRandom });
    const d = await g.startDeviceLogin();
    const u = new URL(d.verification_uri);
    A.eq(u.origin + u.pathname, 'https://accounts.google.com/o/oauth2/v2/auth', 'consent goes to Google\'s authorization endpoint');
    A.eq(u.searchParams.get('client_id'), PUBLIC_CLIENT_ID, 'Gemini CLI\'s public installed-app client');
    A.eq(u.searchParams.get('redirect_uri'), 'http://127.0.0.1:8085/oauth2callback', 'loopback redirect on 127.0.0.1:8085');
    A.eq(L.asked, 8085, 'the listener asks for port 8085 first');
    A.eq(u.searchParams.get('code_challenge_method'), 'S256', 'PKCE S256');
    A.eq(u.searchParams.get('access_type'), 'offline', 'offline access (a refresh token)');
    A.eq(u.searchParams.get('prompt'), 'consent', 'consent prompt (Google re-issues the refresh token)');
    A.ok(/cloud-platform/.test(u.searchParams.get('scope')) && /userinfo\.email/.test(u.searchParams.get('scope')), 'Gemini CLI scopes');
    A.eq(d.user_code, '', 'no code to type: a browser redirect sign-in');
    A.eq(d.device_code, u.searchParams.get('state'), 'the opaque handle is the OAuth state');

    A.eq(await g.pollDeviceLogin({ device_code: d.device_code, now: 1000 }), { pending: true }, 'pending until the browser lands');
    A.eq(L.hit('/oauth2callback?state=wrong&code=x').status, 400, 'a callback with a foreign state is refused');
    A.eq(L.hit('/elsewhere').status, 404, 'only the callback path answers');
    const page = L.hit('/oauth2callback?state=' + encodeURIComponent(d.device_code) + '&code=THE-CODE');
    A.eq(page.status, 200, 'the real callback is accepted');
    A.ok(/Close this tab/.test(page.html) && !/Signed in/.test(page.html), 'the browser is told to close the tab, without claiming a sign-in that has not been exchanged yet');

    const f = recordingFetch((url) => url.indexOf('oauth2.googleapis.com/token') >= 0
      ? json({ access_token: 'AT-1', refresh_token: 'RT-1', expires_in: 3599, token_type: 'Bearer' })
      : json({ email: 'pilot@example.com' }));
    const tokens = await g.pollDeviceLogin({ device_code: d.device_code, now: 1000, fetch: f });
    const ex = formObj(f.calls[0].init);
    A.eq(ex.grant_type, 'authorization_code', 'the code is exchanged');
    A.eq(ex.code, 'THE-CODE', 'with the code Google returned');
    A.eq(ex.redirect_uri, 'http://127.0.0.1:8085/oauth2callback', 'and the same redirect');
    A.eq(b64url(crypto.createHash('sha256').update(ex.code_verifier).digest()), u.searchParams.get('code_challenge'), 'the verifier matches the challenge');
    A.ok(ex.client_secret && ex.client_secret.indexOf('GOCSPX-') === 0, 'the installed-app secret rides the exchange');
    A.eq(tokens.access_token, 'AT-1', 'access token kept');
    A.eq(tokens.refresh_token, 'RT-1', 'refresh token kept');
    A.eq(tokens.expires_at, 1000 + 3599 * 1000, 'expiry from expires_in');
    A.eq(tokens.email, 'pilot@example.com', 'the account address, for Settings');
    A.eq(L.closed, 1, 'the listener closes once the code is used');
    let gone = null; try { await g.pollDeviceLogin({ device_code: d.device_code, now: 2000 }); } catch (e) { gone = e; }
    A.ok(gone && gone.code === 'expired_token', 'a finished sign-in cannot be polled again');
  }
  {
    const L = fakeListen();
    const g = makeGoogleOAuth({ listen: L.listen, randomBytes: fakeRandom });
    const d = await g.startDeviceLogin();
    L.hit('/oauth2callback?state=' + encodeURIComponent(d.device_code) + '&error=access_denied');
    let e = null; try { await g.pollDeviceLogin({ device_code: d.device_code, now: 1 }); } catch (x) { e = x; }
    A.ok(e && e.code === 'access_denied' && !e.reloginRequired, 'a cancelled consent is a plain cancel');
    A.eq(L.closed, 1, 'and its listener closes');
  }
  {
    const L = fakeListen();
    const g = makeGoogleOAuth({ listen: L.listen, randomBytes: fakeRandom });
    const d = await g.startDeviceLogin();
    L.hit('/oauth2callback?state=' + encodeURIComponent(d.device_code) + '&code=SECRET-CODE');
    const f = recordingFetch(() => json({ error: 'invalid_grant', error_description: 'Bad Request' }, 400));
    let e = null; try { await g.pollDeviceLogin({ device_code: d.device_code, now: 1, fetch: f }); } catch (x) { e = x; }
    A.ok(e && /Google refused the sign-in/.test(e.message), 'a refused exchange says so');
    A.ok(e && e.message.indexOf('SECRET-CODE') < 0 && e.message.indexOf('GOCSPX') < 0, 'no code or secret in the error');
  }

  // ---------------- REFRESH ----------------
  {
    const g = makeGoogleOAuth({ randomBytes: fakeRandom, listen: fakeListen().listen });
    const ok = recordingFetch(() => json({ access_token: 'AT-2', expires_in: 3600 }));
    const t = await g.refreshTokens({ refresh_token: 'RT-1', now: 5000, fetch: ok });
    A.eq(formObj(ok.calls[0].init).grant_type, 'refresh_token', 'refresh grant');
    A.eq(t.refresh_token, 'RT-1', 'the refresh token is kept when Google sends none');
    A.eq(t.expires_at, 5000 + 3600000, 'fresh expiry');
    let dead = null; try { await g.refreshTokens({ refresh_token: 'RT-1', now: 1, fetch: async () => json({ error: 'invalid_grant' }, 400) }); } catch (e) { dead = e; }
    A.ok(dead && dead.reloginRequired, 'invalid_grant -> sign in again');
    A.ok(dead && dead.message.indexOf('RT-1') < 0, 'no refresh token in the error');
    let flaky = null; try { await g.refreshTokens({ refresh_token: 'RT-1', now: 1, fetch: async () => json({ error: 'backendError' }, 503) }); } catch (e) { flaky = e; }
    A.ok(flaky && !flaky.reloginRequired, 'a Google 5xx leaves the sign-in standing');
    A.ok(g.accessTokenIsExpiring({ expires_at: 100000 }, 100000 - 30000), 'inside the 60s skew -> refresh');
    A.ok(!g.accessTokenIsExpiring({ expires_at: 100000 }, 100000 - 120000), 'well before expiry -> keep');
  }

  // ---------------- PROJECT SETUP ----------------
  {
    const f = recordingFetch(url => /loadCodeAssist/.test(url) ? json({ currentTier: { id: 'standard-tier', name: 'Standard' }, cloudaicompanionProject: 'proj-123' }) : json({}, 500));
    const r = await codeAssist.setupUser({ fetch: f, token: 'AT' });
    A.eq(r, { projectId: 'proj-123', tierId: 'standard-tier', tierName: 'Standard' }, 'an onboarded account names its project');
    A.eq(f.calls[0].url, 'https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist', 'loadCodeAssist on cloudcode-pa v1internal');
    A.eq(f.calls[0].init.headers.Authorization, 'Bearer AT', 'bearer token');
    A.eq(JSON.parse(f.calls[0].init.body).metadata.pluginType, 'GEMINI', 'Gemini CLI client metadata');
  }
  {
    const f = recordingFetch((url, init) => {
      if (/loadCodeAssist/.test(url)) return json({ allowedTiers: [{ id: 'free-tier', name: 'Free', isDefault: true }] });
      if (/onboardUser/.test(url)) return json({ name: 'operations/op-1', done: false });
      if (/operations\/op-1/.test(url)) return json({ done: true, response: { cloudaicompanionProject: { id: 'managed-9' } } });
      return json({}, 500);
    });
    const r = await codeAssist.setupUser({ fetch: f, token: 'AT', delay: async () => {} });
    A.eq(r.projectId, 'managed-9', 'a new free-tier account is onboarded onto Google\'s managed project');
    const onboard = JSON.parse(f.calls[1].init.body);
    A.eq(onboard.tierId, 'free-tier', 'onboarded on the default tier');
    A.ok(!('cloudaicompanionProject' in onboard), 'the free tier never sends a project (Precondition Failed)');
    A.eq(f.calls[2].init.method, 'GET', 'the long-running operation is polled with GET');
  }
  {
    const f = async () => json({ currentTier: { id: 'free-tier' }, ineligibleTiers: [{ reasonCode: 'INELIGIBLE_ACCOUNT', reasonMessage: 'Gemini Code Assist for individuals is no longer available' }] });
    let e = null; try { await codeAssist.setupUser({ fetch: f, token: 'AT' }); } catch (x) { e = x; }
    A.ok(e && e.code === 'code_assist_ineligible', 'an account Google will not serve is refused');
    A.ok(e && /no longer available/.test(e.message), 'in Google\'s own words');
  }
  {
    const f = async () => json({ allowedTiers: [], ineligibleTiers: [{ reasonCode: 'VALIDATION_REQUIRED', reasonMessage: 'Verify your account', validationUrl: 'https://accounts.google.com/verify' }] , currentTier: { id: 'free-tier' } });
    let e = null; try { await codeAssist.setupUser({ fetch: f, token: 'AT' }); } catch (x) { e = x; }
    A.ok(e && e.code === 'code_assist_validation_required' && /accounts\.google\.com\/verify/.test(e.message), 'account verification carries Google\'s link');
  }
  {
    let e = null; try { await codeAssist.setupUser({ fetch: async () => json({ error: { message: 'The caller does not have permission' } }, 403), token: 'AT' }); } catch (x) { e = x; }
    A.ok(e && e.code === 'code_assist_http_403' && !e.reloginRequired, 'a 403 refuses the account, not the token');
    let e2 = null; try { await codeAssist.setupUser({ fetch: async () => json({ error: { message: 'bad token' } }, 401), token: 'AT' }); } catch (x) { e2 = x; }
    A.ok(e2 && e2.reloginRequired, 'a 401 is a dead token');
  }

  // ---------------- ADAPTER (codeAssist mode) ----------------
  {
    let resolves = 0;
    const text = [
      line({ response: { candidates: [{ content: { parts: [{ text: 'Hel' }] } }] }, traceId: 't' }),
      line({ response: { candidates: [{ content: { parts: [{ text: 'lo' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 2, totalTokenCount: 6 } } }),
      ''
    ].join('\n');
    const f = recordingFetch(() => sse(text));
    const p = makeGeminiProvider({ fetch: f, codeAssist: { token: 'AT', sessionId: 'sess', resolveProject: async () => { resolves++; return 'managed-9'; } } });
    const evs = await collect(p, { model: 'gemini-3-flash', messages: [{ role: 'user', content: 'hi' }] });
    A.eq(evs.filter(e => e.type === 'text').map(e => e.delta).join(''), 'Hello', 'wrapped frames stream as text');
    A.eq(evs.find(e => e.type === 'usage').usage.total_tokens, 6, 'usage read from inside the wrapper');
    A.eq(evs.find(e => e.type === 'done').finishReason, 'stop', 'done');
    A.eq(f.calls[0].url, 'https://cloudcode-pa.googleapis.com/v1internal:streamGenerateContent?alt=sse', 'Code Assist streaming endpoint');
    A.eq(f.calls[0].init.headers.Authorization, 'Bearer AT', 'bearer token, not an API key');
    A.ok(!('x-goog-api-key' in f.calls[0].init.headers), 'no API-key header');
    const body = JSON.parse(f.calls[0].init.body);
    A.eq(body.model, 'gemini-3-flash', 'model named in the envelope');
    A.eq(body.project, 'managed-9', 'project named in the envelope');
    A.eq(body.user_prompt_id, 'sess########1', 'Gemini CLI prompt id shape');
    A.ok(body.request && Array.isArray(body.request.contents) && body.request.contents.length === 1, 'the GenerateContent body rides inside request');
    await collect(p, { model: 'gemini-3-flash', messages: [{ role: 'user', content: 'again' }] });
    A.eq(resolves, 1, 'the project is looked up once per adapter');
    A.eq(JSON.parse(f.calls[1].init.body).user_prompt_id, 'sess########2', 'each prompt gets its own id');
    A.eq(p.priceOf('gemini-3-flash'), null, 'a Google sign-in is never priced per token');
    const models = await p.listModels();
    A.ok(models.length >= 5 && models.every(m => m.context_length === 1048576), 'the static Code Assist roster, 1M windows');
  }
  {
    const p = makeGeminiProvider({ fetch: async () => json({ error: { code: 403, message: 'Gemini Code Assist for individuals is no longer available', status: 'PERMISSION_DENIED' } }, 403),
      codeAssist: { token: 'AT', projectId: 'p' } });
    let e = null; try { await collect(p, { model: 'gemini-3-flash', messages: [{ role: 'user', content: 'x' }] }); } catch (x) { e = x; }
    A.ok(e && /^gemini oauth http 403/.test(e.message), 'errors sign as "gemini oauth http" (the GEMINI (GOOGLE) card\'s door)');
    A.ok(e && /no longer available/.test(e.message), 'Google\'s own sentence survives');
  }
  {
    // the API-key path is untouched
    const f = recordingFetch(() => sse(line({ candidates: [{ content: { parts: [{ text: 'k' }] }, finishReason: 'STOP' }] }) + '\n'));
    const p = makeGeminiProvider({ fetch: f, key: 'KEY' });
    await collect(p, { model: 'gemini-test', messages: [{ role: 'user', content: 'x' }] });
    const gen = f.calls.find(c => /:streamGenerateContent/.test(c.url));   // (the adapter warms its /models list first)
    A.ok(gen && /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-test:streamGenerateContent/.test(gen.url) && gen.init.headers['x-goog-api-key'] === 'KEY', 'a Gemini API key still goes to the public API');
  }

  A.report('provider.gemini-oauth.test');
})().catch(e => { console.error(e); process.exit(1); });
