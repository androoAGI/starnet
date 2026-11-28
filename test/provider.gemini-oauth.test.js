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
    A.ok(g.accessTokenIsExpiring({ expires_at: 1000000 }, 1000000 - 120000), 'two minutes left is inside the 5-minute margin -> refresh (a turn never starts on a token about to die)');
    A.ok(!g.accessTokenIsExpiring({ expires_at: 1000000 }, 1000000 - 400000), 'well before expiry -> keep');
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
  // REVIEW 11-23 #1: an account NOT yet onboarded that Google refuses hears Google's reason, and is never onboarded
  // onto a tier Google did not offer (the 2026-06-18 personal-account case: no allowed tier, an ineligible one).
  {
    const f = recordingFetch(() => json({ allowedTiers: [], ineligibleTiers: [{ reasonCode: 'INELIGIBLE_ACCOUNT', reasonMessage: 'Gemini Code Assist for individuals is no longer available' }] }));
    let e = null; try { await codeAssist.setupUser({ fetch: f, token: 'AT', delay: async () => {} }); } catch (x) { e = x; }
    A.ok(e && e.code === 'code_assist_ineligible' && /no longer available/.test(e.message), 'no current tier + no offered tier + an ineligible one -> Google\'s own refusal');
    A.eq(f.calls.length, 1, 'and no onboardUser on a made-up tier');
  }
  {
    const f = recordingFetch(() => json({ allowedTiers: [{ id: 'free-tier', isDefault: true }], ineligibleTiers: [{ reasonCode: 'VALIDATION_REQUIRED', reasonMessage: 'Verify your account', validationUrl: 'https://accounts.google.com/verify' }] }));
    let e = null; try { await codeAssist.setupUser({ fetch: f, token: 'AT', delay: async () => {} }); } catch (x) { e = x; }
    A.ok(e && e.code === 'code_assist_validation_required' && e.validationUrl === 'https://accounts.google.com/verify', 'an account that must verify itself gets Google\'s link before any onboarding');
    A.eq(f.calls.length, 1, 'no onboardUser before verification');
  }
  {
    const f = recordingFetch(url => /loadCodeAssist/.test(url) ? json({ allowedTiers: [{ id: 'standard-tier' }] })
      : /onboardUser/.test(url) ? json({ done: true, response: { cloudaicompanionProject: { id: 'p-legacy' } } }) : json({}, 500));
    const r = await codeAssist.setupUser({ fetch: f, token: 'AT', delay: async () => {} });
    A.eq(JSON.parse(f.calls[1].init.body).tierId, 'legacy-tier', 'tiers offered but none default -> the legacy tier (Gemini CLI getOnboardTier)');
    A.eq(r.projectId, 'p-legacy', 'and its project');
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
  // REVIEW 11-23 #3: the bearer token is read afresh before EVERY turn (the host's refresh), never held for the
  // adapter's life; the project lookup uses that current token.
  {
    let n = 0; const seenByResolve = [];
    const f = recordingFetch(() => sse(line({ response: { candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] } }) + '\n'));
    const p = makeGeminiProvider({ fetch: f, codeAssist: { token: 'AT-built', getToken: async () => 'AT-fresh-' + (++n),
      resolveProject: async (tok) => { seenByResolve.push(tok); return 'proj'; } } });
    await collect(p, { model: 'gemini-3-flash', messages: [{ role: 'user', content: 'a' }] });
    await collect(p, { model: 'gemini-3-flash', messages: [{ role: 'user', content: 'b' }] });
    A.eq(f.calls.map(c => c.init.headers.Authorization), ['Bearer AT-fresh-1', 'Bearer AT-fresh-2'], 'each turn sends the token the host hands it then');
    A.eq(seenByResolve, ['AT-fresh-1'], 'the project lookup runs once, with the current token');
    const kf = recordingFetch(() => sse(line({ response: { candidates: [{ content: { parts: [{ text: 'x' }] }, finishReason: 'STOP' }] } }) + '\n'));
    const keep = makeGeminiProvider({ fetch: kf, codeAssist: { token: 'AT-built', projectId: 'p', getToken: async () => '' } });
    await collect(keep, { model: 'gemini-3-flash', messages: [{ role: 'user', content: 'c' }] });
    A.eq(kf.calls[0].init.headers.Authorization, 'Bearer AT-built', 'an empty answer from the host keeps the token the adapter was built with');
  }

  // REVIEW 11-23 #2 #4 #5: the host asks Google's verdict on a FINISHED sign-in before the tokens replace anything,
  // for the primary sign-in AND an added account; a 401/408/429/network failure is not a verdict on the account.
  {
    const src = require('./helpers/source.js').readSidecarSource();
    const re = src.match(/const GEMINI_REFUSAL_RE = (\/.+\/);/);
    const fn = src.match(/async function geminiCheckSignIn\(tokens, label\) \{[\s\S]*?\n\}\n/);
    A.ok(re && fn, 'the sign-in verdict lives in one place (geminiCheckSignIn)');
    const build = (setupUser) => new Function('codeAssist', 'process', 'console', 'const GEMINI_REFUSAL_RE = ' + re[1] + ';\n' + fn[0] + '\nreturn geminiCheckSignIn;')(
      { setupUser }, { env: {} }, { warn() {} });
    const refuse = code => build(async () => { const e = new Error('Google said no (' + code + ')'); e.code = code; throw e; });
    for (const code of ['code_assist_ineligible', 'code_assist_validation_required', 'code_assist_project_required', 'code_assist_numeric_project', 'code_assist_http_400', 'code_assist_http_403', 'code_assist_http_404']) {
      const r = await refuse(code)({ access_token: 'AT' }, 'Gemini OAuth');
      A.ok(r.refused && r.refused.code === code && !r.tokens, code + ' refuses the account: nothing to store');
    }
    for (const code of ['code_assist_http_401', 'code_assist_http_408', 'code_assist_http_429', 'code_assist_network_error']) {
      const r = await refuse(code)({ access_token: 'AT' }, 'Gemini OAuth');
      A.ok(!r.refused && r.tokens && r.tokens.access_token === 'AT', code + ' keeps the sign-in (its first run asks again)');
    }
    const ok = await build(async () => ({ projectId: 'proj-7', tierId: 'standard-tier', tierName: 'Standard' }))({ access_token: 'AT', email: 'a@b' }, 'x');
    A.eq(ok.tokens, { access_token: 'AT', email: 'a@b', project_id: 'proj-7', tier: 'standard-tier', tier_name: 'Standard' }, 'an answered setup is stamped on the tokens before they are stored');
    const pollAt = src.indexOf('async function handleOAuthPoll(');
    const poll = src.slice(pollAt, pollAt + 4000);
    A.ok(poll.indexOf('geminiCheckSignIn(signedIn') > 0 && poll.indexOf('geminiCheckSignIn(signedIn') < poll.indexOf('entry.tokens = signedIn'),
      'the primary sign-in hears the verdict BEFORE its tokens replace a working sign-in');
    A.ok(!/clearOAuthTokens\(id\); entry\.tokens = null/.test(poll), 'a refused re-sign-in never erases the sign-in that was there');
    const acctAt = src.indexOf("if (verb === 'account-poll')");
    const acct = src.slice(acctAt, acctAt + 4000);
    A.ok(acct.indexOf('geminiCheckSignIn(tokens') > 0 && acct.indexOf('geminiCheckSignIn(tokens') < acct.indexOf('providerAccounts.add(pid)'),
      'an added Google account hears the same verdict before its folder exists');
    // REVIEW 11-23 #3 (host half): the adapter gets the sign-in's own refresh path
    A.ok(/getToken = !found \? null[\s\S]{0,200}ensureOAuthAccessToken\('gemini-oauth'\)[\s\S]{0,80}ensureAccountAccessToken\(found\.entry\)/.test(src), 'getToken refreshes through the primary or the account single-flight');
    // REVIEW 11-23 #7: no listener outlives a logout, a removed account or the station
    const shutAt = src.indexOf('function gracefulShutdown(');
    A.ok(/closeGeminiSignInListeners\(\)/.test(src.slice(shutAt, src.indexOf('\nfunction ', shutAt + 10))), 'shutdown closes every Google sign-in listener');
    const outAt = src.indexOf('function handleOAuthLogout(');
    A.ok(/closeGeminiSignInListeners\(\)/.test(src.slice(outAt, outAt + 900)), 'logout closes them');
    // REVIEW 11-23 #8: the stored Google address is what Settings shows
    const em = src.match(/function accountEmailOf\(tokens\) \{[\s\S]*?\n\}\n/);
    const accountEmailOf = new Function('codexAuth', em[0] + '\nreturn accountEmailOf;')({ decodeJwtClaims: () => null });
    A.eq(accountEmailOf({ access_token: 'ya29.opaque', email: 'me@gmail.com' }), 'me@gmail.com', 'a Google sign-in shows the address read at sign-in');
    A.eq(accountEmailOf({ access_token: 'ya29.opaque' }), '', 'and nothing when it has none');
  }
  // MERGE 11-23: trunk's R1 (the same account twice adds no usage) knows a Google account by the address read at sign-in
  {
    const SA = require('../sidecar/signin-accounts.js');
    A.eq(SA.identity('gemini-oauth', { access_token: 'ya29.opaque', email: 'Me@Gmail.com' }), 'gemini-oauth|me@gmail.com', 'a Google sign-in is its address');
    A.eq(SA.identity('gemini-oauth', { access_token: 'ya29.opaque' }), '', 'no address = unknown, never a duplicate of anything');
    const entries = [{ account: '', hasToken: true, dead: false, identity: 'gemini-oauth|me@gmail.com', evidence: 'verified' }];
    A.ok(!SA.admit('gemini-oauth', entries, 'gemini-oauth|me@gmail.com', null).ok, 'adding the same Google account again is refused');
    A.ok(SA.admit('gemini-oauth', entries, 'gemini-oauth|other@gmail.com', null).ok, 'a different Google account is admitted');
  }
  // REVIEW 11-23 #6: a dead token at the Code Assist project setup routes to the GEMINI (GOOGLE) re-sign-in door
  {
    const FE = require('../frontend/app/friendlyerror.js');
    const v = FE.friendlyError('Google Code Assist refused loadCodeAssist (HTTP 401): Request had invalid authentication credentials.');
    A.ok(v && v.kind === 'oauth' && v.provider === 'gemini-oauth', 'a setup 401 is the Gemini sign-in\'s door, not a generic error');
    const v2 = FE.friendlyError('Google Code Assist refused loadCodeAssist (HTTP 403): The caller does not have permission');
    A.ok(!(v2 && v2.kind === 'oauth'), 'a 403 refusal keeps Google\'s sentence, never a reconnect door');
  }
  {
    // the API-key path is untouched
    const f = recordingFetch(() => sse(line({ candidates: [{ content: { parts: [{ text: 'k' }] }, finishReason: 'STOP' }] }) + '\n'));
    const p = makeGeminiProvider({ fetch: f, key: 'KEY' });
    await collect(p, { model: 'gemini-test', messages: [{ role: 'user', content: 'x' }] });
    const gen = f.calls.find(c => /:streamGenerateContent/.test(c.url));   // (the adapter warms its /models list first)
    A.ok(gen && /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-test:streamGenerateContent/.test(gen.url) && gen.init.headers['x-goog-api-key'] === 'KEY', 'a Gemini API key still goes to the public API');
  }

  /* 0.15.5 audit: THE KEY CHECK'S DEADLINE REACHES THE PROJECT SETUP. The host gives a sign-in's check 15 s
     (verifyProviderPair). The setup's requests took no signal: a Google that answered late kept the check pending past
     its deadline, and its answer then turned the check into "verified". */
  const aborted = () => Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });
  const PROJECT = { currentTier: { id: 'standard-tier', name: 'Standard' }, cloudaicompanionProject: 'late-project' };
  // a Google that answers `ms` from now, on a connection that dies with the request's signal (as fetch's does)
  const slowGoogle = (ms, log) => (url, init) => new Promise((resolve, reject) => {
    const t = setTimeout(() => { if (log) log.push('answered'); resolve(json(PROJECT)); }, ms);
    if (init && init.signal) init.signal.addEventListener('abort', () => { clearTimeout(t); if (log) log.push('stopped'); reject(aborted()); }, { once: true });
  });
  // a transport that does not hear the signal: its answer lands 20 ms AFTER the Stop (200 ms from now when it got none)
  const deafGoogle = () => (url, init) => new Promise(resolve => {
    const answer = () => resolve(json(PROJECT));
    if (init && init.signal) init.signal.addEventListener('abort', () => setTimeout(answer, 20), { once: true });
    else setTimeout(answer, 200);
  });
  {
    // every request of the setup carries the signal; a setup with none sends the request it always sent
    const stop = new AbortController();
    const f = recordingFetch(url => /loadCodeAssist/.test(url) ? json({ allowedTiers: [{ id: 'free-tier', isDefault: true }] })
      : /onboardUser/.test(url) ? json({ name: 'operations/op-1', done: false }) : json({ done: true, response: { cloudaicompanionProject: { id: 'managed-9' } } }));
    const r = await codeAssist.setupUser({ fetch: f, token: 'AT', delay: async () => {}, signal: stop.signal });
    A.eq(r.projectId, 'managed-9', 'a setup that is not stopped names its project as before');
    A.eq(f.calls.map(c => c.init.signal === stop.signal), [true, true, true], 'loadCodeAssist, onboardUser and the poll each carry the caller\'s signal');
    const plain = recordingFetch(() => json(PROJECT));
    await codeAssist.setupUser({ fetch: plain, token: 'AT' });
    A.ok(!('signal' in plain.calls[0].init), 'a setup with no signal sends the request it always sent');
  }
  {
    // stopped before Google answers: the setup ends with the Stop, as a request that never arrived
    const stop = new AbortController(), log = [];
    setTimeout(() => stop.abort(), 30);
    let e = null, r = null; try { r = await codeAssist.setupUser({ fetch: slowGoogle(300, log), token: 'AT', signal: stop.signal }); } catch (x) { e = x; }
    A.ok(e && e.code === 'code_assist_network_error' && !e.reloginRequired, 'a stopped setup is a failure to reach Google, never a verdict on the account (got ' + JSON.stringify(r || (e && e.message)) + ')');
    A.eq(log, ['stopped'], 'the request ended with the Stop, before Google answered');
  }
  {
    // an answer that lands after the Stop names no project
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 30);
    let e = null, r = null; try { r = await codeAssist.setupUser({ fetch: deafGoogle(), token: 'AT', signal: stop.signal }); } catch (x) { e = x; }
    A.ok(e && e.code === 'code_assist_network_error', 'an answer that arrives after the Stop is not a project (got ' + JSON.stringify(r || (e && e.message)) + ')');
  }
  {
    // the wait between two polls ends with the Stop: no poll is sent after it
    const stop = new AbortController();
    const f = recordingFetch(url => /loadCodeAssist/.test(url) ? json({ allowedTiers: [{ id: 'free-tier', isDefault: true }] })
      : /onboardUser/.test(url) ? json({ name: 'operations/op-1', done: false }) : json({ done: true, response: { cloudaicompanionProject: { id: 'managed-9' } } }));
    let e = null, r = null;
    try { r = await codeAssist.setupUser({ fetch: f, token: 'AT', signal: stop.signal, delay: () => { setTimeout(() => stop.abort(), 30); return new Promise(done => setTimeout(done, 300)); } }); } catch (x) { e = x; }
    A.ok(e && e.code === 'code_assist_network_error', 'a Stop during the wait for onboarding ends the setup (got ' + JSON.stringify(r || (e && e.message)) + ')');
    A.eq(f.calls.length, 2, 'and the operation is not polled after it');
  }
  {
    // the adapter hands the key check's signal to the project lookup; a run's own lookup passes none
    const seen = [];
    const stop = new AbortController();
    const p = makeGeminiProvider({ fetch: recordingFetch(() => sse(line({ response: { candidates: [{ content: { parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] } }) + '\n')),
      codeAssist: { token: 'AT', resolveProject: async (tok, signal) => { seen.push(signal); return 'proj'; } } });
    await collect(p, { model: 'gemini-3-flash', messages: [{ role: 'user', content: 'a' }] });
    const v = await p.verifyCredential({ signal: stop.signal });
    A.eq([v.ok, v.status], [true, 'verified'], 'a sign-in Google names a project for verifies');
    A.eq([seen.length, seen[0] === undefined, seen[1] === stop.signal], [2, true, true], 'the key check\'s signal reaches the project lookup; a run passes none');
  }
  {
    // THE HOST'S CHECK, as shipped: index.js selectProvider + verifyProviderPair + geminiCodeAssistFor +
    // geminiSetupProject, the real factory, adapter and setupUser. Only Google, the stores and the length of the
    // deadline (40 ms for the host's own 15000) are fixtures.
    const { readSidecarSource, functionSourceIn } = require('./helpers/source.js');
    const sidecar = readSidecarSource();
    const factory = require('../sidecar/providers/factory.js'), registry = require('../sidecar/providers/registry.js');
    const hold = setInterval(() => {}, 1000);   // the host's deadline timer is unref'd: keep the loop open while a check waits on it
    const station = (google, adapter) => {
      const notes = [], saved = [], signals = [];
      const oauthProviders = { 'gemini-oauth': { tokens: { access_token: 'AT' }, pending: new Map() } };
      const readiness = require('../sidecar/provider-readiness.js').makeProviderReadiness({ now: () => 1000, digest: s => crypto.createHash('sha256').update(s).digest('hex') });
      const deps = {
        getProviderProfile: registry.getProviderProfile, registryProviderUsesCodex: registry.providerUsesCodex,
        registryProviderUsesDeviceOAuth: registry.providerUsesDeviceOAuth, providerRequiresKey: registry.providerRequiresKey,
        providerRequiresBaseUrl: registry.providerRequiresBaseUrl, normalizeProvider: registry.normalizeProviderId,
        selectProviderRaw: factory.selectProvider, codeAssist, oauthProviders, oauthAccountEntries: new Map(), geminiSessionId: 'sess',
        saveOAuthTokens: (id, t) => saved.push(t.project_id), saveAccountTokens() {},
        ensureOAuthAccessToken: async () => 'AT', ensureAccountAccessToken: async () => 'AT', ensureCodexAccessToken: async () => 'AT',
        orderedAccountChain: () => [{ id: '' }], oauthAccountEntry: () => null, oauthPrimaryStatus: id => oauthProviders[id],
        providerRuntimeKey: () => '', providerRuntimeBaseUrl: () => '',
        credStore: { endpointOf: () => ({}), syncReadiness() {}, urlSecretParts: () => [], maskedUrl: u => u },
        providerVerification: Object.assign({}, readiness, { note: (slot, key, url, result, row) => { notes.push(result.status); return readiness.note(slot, key, url, result, row); } }),
        providerLabelOf: () => 'Gemini', accountLabelOf: () => 'account 1', kimiMshHeaders: () => ({}), oauthInferenceHeaders: () => ({}),
        kimiRegion: { resolveBaseUrl: (region, base) => base }, kimiPrimaryRegion: () => '', googleRelayGuard: () => ({ guardProvider: p => p }),
        redact: s => s, providerReadiness: () => ({ configured: true }), failNote: (tag, e) => { throw e; }, process: { env: {} },
        globalThis: { fetch: (url, init) => { signals.push(init && init.signal); return google(url, init); } },
        setTimeout: (fn, ms) => setTimeout(fn, ms === 15000 ? 40 : ms)
      };
      const lifted = ['geminiOAuthEntryForToken', 'geminiSetupProject', 'geminiCodeAssistFor', 'cleanProviderKey', 'checkedWhere', 'verifyProviderPair'];
      if (adapter) deps.selectProvider = () => adapter; else lifted.unshift('selectProvider');
      const verifyProviderPair = new Function(...Object.keys(deps), lifted.map(n => functionSourceIn(sidecar, n)).join('\n') + '\nreturn verifyProviderPair;')(...Object.values(deps));
      return { notes, saved, signals, row: () => readiness.evidence('gemini-oauth@primary', 'AT', '').status, check: () => verifyProviderPair('gemini-oauth', { provider: 'gemini-oauth' }, false) };
    };
    const timedOut = (r, what) => {
      A.eq([r.ok, r.credentialVerified, r.reachable], [false, false, false], what + ': the check is not verified (got ' + JSON.stringify([r.verificationStatus, r.error]) + ')');
      A.ok(/^credential validation timed out after 15s · checked Gemini account 1$/.test(r.error || ''), what + ': it ends as timed out, naming the account: ' + r.error);
    };

    // Google answers after the deadline: the check ends AT the deadline, timed out, and its request is dropped
    let log = [];
    let s = station(slowGoogle(400, log));
    let r = await s.check();
    timedOut(r, 'Google answers after the deadline');
    A.eq(log, ['stopped'], 'the setup request ended with the deadline, before Google answered');
    A.eq([s.signals.length, !!(s.signals[0] && s.signals[0].aborted)], [1, true], 'the host\'s own deadline signal is the one the setup request carried');
    A.ok(!s.notes.includes('verified') && s.row() !== 'verified', 'nothing is recorded as verified: ' + JSON.stringify([s.notes, s.row()]));
    A.eq(s.saved, [], 'and no project is stamped on the sign-in by a check that timed out');

    // a transport that does not hear the signal: its late answer never becomes "verified", and names no project
    s = station(deafGoogle());
    r = await s.check();
    timedOut(r, 'a late answer on a transport that ignores the signal');
    A.ok(!s.notes.includes('verified') && s.row() !== 'verified', 'a late answer is never recorded as verified: ' + JSON.stringify([s.notes, s.row()]));
    A.eq(s.saved, [], 'a late answer stamps no project');

    // the host's own rule, for ANY adapter: an answer that lands after the deadline proves nothing
    s = station(null, { verifyCredential: o => new Promise(resolve => o.signal.addEventListener('abort',
      () => setTimeout(() => resolve({ ok: true, credentialVerified: true, status: 'verified', reachable: true, httpStatus: 200, models: [{ id: 'm' }] }), 20), { once: true })) });
    r = await s.check();
    timedOut(r, 'an adapter that answers "verified" after the deadline');
    A.eq([r.catalogAvailable, r.modelCount, r.verificationStatus], [false, 0, 'unreachable'], 'its late models are not reported either');
    A.ok(!s.notes.includes('verified') && s.row() !== 'verified', 'and it is never recorded as verified: ' + JSON.stringify([s.notes, s.row()]));

    // inside the deadline nothing changes: the sign-in verifies and its project is stored
    s = station(async () => json(PROJECT));
    r = await s.check();
    A.eq([r.ok, r.credentialVerified, r.verificationStatus, r.error], [true, true, 'verified', undefined], 'an answer inside the deadline verifies the sign-in');
    A.eq([s.saved, s.row()], [['late-project'], 'verified'], 'and its project and its verdict are stored');
    clearInterval(hold);
  }

  A.report('provider.gemini-oauth.test');
})().catch(e => { console.error(e); process.exit(1); });
