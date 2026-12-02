/* node test/device-signin-hold.e2e.test.js — a device sign-in the person APPROVED is never lost because the page stopped
   asking (FIX_PLAN_0155 §1.6; an Apple Silicon 0.15.4 report: ChatGPT sign-in finished in the browser, the desktop said
   disconnected after a restart).

   Before this, the station exchanged the device code for tokens ONLY inside the page's /poll call: a closed, hidden or
   throttled window, a stopped poll or a restart right after the approval meant the code was never exchanged. Now the
   station runs ONE poller per device code from /start until the code's deadline, and the page's /poll only reads it.

   Over real sockets, a REAL sidecar (isolated profile + workspace) talks to a local FAKE auth server through a fetch
   preload (test/helpers/fake-auth-fetch.js): no real provider is reached, no real token exists. Proves:
     ChatGPT (codex)
       · the fake approves, the page NEVER polls, /status says connected — and still does after a real restart
       · a page polling hard while the station's own poller runs: exactly ONE token exchange for the code
       · an extra account (subscription stacking) lands with no page poll too
     Grok (RFC 8628 device grant, pending codes held server-side)
       · approved with no page poll -> connected, exactly one token grant
       · a denied second attempt and a provider-expired third attempt end with a truthful error and the WORKING sign-in
         stays connected
       · a code that outlives its deadline ends "expired" and the station stops asking the provider
       · a NEW /start supersedes the pending one: the old code is never asked about again, the new one connects
       · signing out while a code is pending ends that poller: a late approval never signs the person back in */
'use strict';

const A = require('./_assert.js');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');

// forward slashes: NODE_OPTIONS reads a backslash inside quotes as an escape
const PRELOAD = path.join(__dirname, 'helpers', 'fake-auth-fetch.js').split(path.sep).join('/');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const b64u = o => Buffer.from(JSON.stringify(o)).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const fakeJwt = sub => b64u({ alg: 'none' }) + '.' + b64u({ exp: 4102444800, sub, email: sub + '@fixture.invalid' }) + '.c2ln';

/* ---------------- the fake auth server: ChatGPT device auth + Grok RFC 8628, with counters ---------------- */
function startFakeAuth() {
  const codex = new Map();   // device_auth_id -> { state, polls, delayMs }
  const codexExchanges = new Map();   // authorization_code -> exchange count
  const grok = new Map();    // device_code -> { state, polls, grants, expiresIn }
  let seq = 0;
  const unexpected = [];
  const readBody = req => new Promise(resolve => { let s = ''; req.on('data', d => { s += d; }); req.on('end', () => resolve(s)); });
  const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
  const server = http.createServer(async (req, res) => {
    const raw = await readBody(req);
    const p = req.url.split('?')[0];
    if (p === '/openai/api/accounts/deviceauth/usercode') {
      seq++;
      const id = 'dev-' + seq;
      codex.set(id, { state: 'pending', polls: 0, delayMs: 0 });
      return send(res, 200, { device_auth_id: id, user_code: 'CODE-' + seq, interval: 3 });
    }
    if (p === '/openai/api/accounts/deviceauth/token') {
      let b = {}; try { b = JSON.parse(raw || '{}'); } catch (_) { b = {}; }
      const d = codex.get(b.device_auth_id);
      if (!d) return send(res, 404, {});
      d.polls++;
      if (d.state !== 'approved') return send(res, 403, { error: 'authorization_pending' });
      if (d.delayMs) await sleep(d.delayMs);
      return send(res, 200, { authorization_code: 'ac-' + b.device_auth_id, code_verifier: 'cv-' + b.device_auth_id });
    }
    if (p === '/openai/oauth/token') {
      const f = new URLSearchParams(raw);
      if (f.get('grant_type') !== 'authorization_code') return send(res, 400, { error: 'unsupported_grant_type' });
      const code = f.get('code');
      codexExchanges.set(code, (codexExchanges.get(code) || 0) + 1);
      await sleep(200);
      return send(res, 200, { access_token: fakeJwt('user-' + code), refresh_token: 'rt-' + code, id_token: fakeJwt('user-' + code) });
    }
    if (p === '/xai/oauth2/device/code') {
      seq++;
      const dc = 'gdc-' + seq;
      const expiresIn = grok.nextExpiresIn || 900;
      grok.nextExpiresIn = 0;
      grok.set(dc, { state: 'pending', polls: 0, grants: 0 });
      return send(res, 200, { device_code: dc, user_code: 'GROK-' + seq, verification_uri: 'https://fixture.invalid/device', interval: 1, expires_in: expiresIn });
    }
    if (p === '/xai/oauth2/token') {
      const f = new URLSearchParams(raw);
      if (f.get('grant_type') !== 'urn:ietf:params:oauth:grant-type:device_code') return send(res, 400, { error: 'unsupported_grant_type' });
      const d = grok.get(f.get('device_code'));
      if (!d) return send(res, 400, { error: 'invalid_grant' });
      d.polls++;
      if (d.state === 'pending') return send(res, 400, { error: 'authorization_pending' });
      if (d.state === 'denied') return send(res, 400, { error: 'access_denied', error_description: 'The person declined this sign-in.' });
      if (d.state === 'expired') return send(res, 400, { error: 'expired_token' });
      if (d.state === 'granted') return send(res, 400, { error: 'invalid_grant', error_description: 'device code already used' });
      d.state = 'granted'; d.grants++;
      return send(res, 200, { access_token: 'grok-at-' + f.get('device_code'), refresh_token: 'grok-rt-' + f.get('device_code'), expires_in: 3600, token_type: 'Bearer' });
    }
    unexpected.push(req.method + ' ' + p);
    return send(res, 503, { error: 'fixture: not served' });   // a provider API check: transient, never a verdict
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
    server, codex, codexExchanges, grok, unexpected, url: 'http://127.0.0.1:' + server.address().port
  })));
}

async function waitFor(fn, ms, step) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) return v;
    await sleep(step || 250);
  }
}

(async () => {
  const fake = await startFakeAuth();
  const fixture = SidecarFixture.create({ prefix: 'sk-devhold-ws-', env: { SKYNET_DEV: '1' } });
  // the whole OS profile is scratch (HOME/USERPROFILE too), and the child answers device sign-in hosts from the fake
  const nodeOptions = ((process.env.NODE_OPTIONS || '') + ' --require "' + PRELOAD + '"').trim();
  Object.assign(fixture.env, { HOME: fixture.profile, USERPROFILE: fixture.profile, STARNET_TEST_FAKE_AUTH_URL: fake.url, NODE_OPTIONS: nodeOptions });
  const ws = fixture.workspace;
  await fixture.start();
  let B = fixture.baseUrl, H = null;
  const heads = () => { H = { 'Content-Type': 'application/json', 'X-StarNet-Token': fixture.token, Origin: B }; };
  heads();
  const get = async p => (await fetch(B + p, { headers: H })).json();
  const post = async (p, body) => { const r = await fetch(B + p, { method: 'POST', headers: H, body: JSON.stringify(body || {}) }); return Object.assign({ http: r.status }, await r.json()); };
  try {
    /* ===================== ChatGPT (codex): approved, the page never polls again ===================== */
    A.eq((await get('/api/auth/codex/status')).connected, false, 'codex: a fresh station is not signed in');
    const s1 = await post('/api/auth/codex/start');
    A.eq(s1.http, 200, 'codex: /start answers a device code');
    const dev1 = s1.device_auth_id;
    fake.codex.get(dev1).state = 'approved';   // the person approves in their browser; the page is closed/hidden from here
    const c1 = await waitFor(async () => (await get('/api/auth/codex/status')).connected, 15000);
    A.eq(c1, true, 'codex: approved in the browser with NO page poll -> /status says connected');
    A.eq(fake.codexExchanges.get('ac-' + dev1), 1, 'codex: exactly one token exchange for the approved code');
    const pollsAtSettle = fake.codex.get(dev1).polls;
    await sleep(4000);
    A.eq(fake.codex.get(dev1).polls, pollsAtSettle, 'codex: the station stops asking about a settled code');
    const late = await post('/api/auth/codex/poll', { device_auth_id: dev1, user_code: s1.user_code });
    A.eq(late.status, 'connected', 'codex: a page that comes back later reads the poller\'s result: connected');
    A.eq(fake.codexExchanges.get('ac-' + dev1), 1, 'codex: the late page poll did not exchange again');
    const onDisk = JSON.parse(fs.readFileSync(path.join(ws, 'codex', 'tokens.json'), 'utf8'));
    A.ok(onDisk && onDisk.access_token === fakeJwt('user-ac-' + dev1), 'codex: the tokens were stored by the usual store (workspaces/codex/tokens.json)');

    await fixture.restart();
    B = fixture.baseUrl; heads();
    A.eq((await get('/api/auth/codex/status')).connected, true, 'codex: still connected after a real sidecar restart (tokens are on disk)');

    /* ===================== codex: the page polls hard while the station's poller runs ===================== */
    const s2 = await post('/api/auth/codex/start');
    const dev2 = s2.device_auth_id;
    Object.assign(fake.codex.get(dev2), { state: 'approved', delayMs: 1500 });   // a slow provider answer widens the race
    const answers = [];
    const burst = async () => { const r = await post('/api/auth/codex/poll', { device_auth_id: dev2, user_code: s2.user_code }); answers.push(r.status); return r.status; };
    await Promise.all([burst(), burst(), burst(), burst(), burst(), burst()]);
    await waitFor(async () => (await burst()) === 'connected', 15000, 300);
    await Promise.all([burst(), burst(), burst()]);
    A.eq(fake.codexExchanges.get('ac-' + dev2), 1, 'codex: page polls racing the station poller -> exactly ONE token exchange (got ' + fake.codexExchanges.get('ac-' + dev2) + ')');
    A.ok(answers.every(s => s === 'pending' || s === 'connected'), 'codex: every racing page poll reads pending or connected, never an error (' + answers.join(',') + ')');
    A.eq(answers[answers.length - 1], 'connected', 'codex: the racing page ends connected');

    /* ===================== codex: an extra account lands with no page poll ===================== */
    const add = await post('/api/auth/codex/add');
    A.eq(add.http, 200, 'codex: /add answers a device code for a new account');
    fake.codex.get(add.device_auth_id).state = 'approved';
    const two = await waitFor(async () => { const j = await get('/api/auth/codex/accounts'); return j && Array.isArray(j.accounts) && j.accounts.length === 2; }, 15000);
    A.eq(two, true, 'codex: the extra account exists after the approval, with no page poll');
    A.eq(fake.codexExchanges.get('ac-' + add.device_auth_id), 1, 'codex: one exchange for the extra account\'s code');

    /* ===================== Grok: approved with no page poll ===================== */
    const g1 = await post('/api/auth/grok/start');
    A.eq(g1.http, 200, 'grok: /start answers a device code');
    const gdc1 = [...fake.grok.keys()].filter(k => k !== 'nextExpiresIn').pop();
    fake.grok.get(gdc1).state = 'approved';
    A.eq(await waitFor(async () => (await get('/api/auth/grok/status')).connected, 10000), true, 'grok: approved with NO page poll -> connected');
    A.eq(fake.grok.get(gdc1).grants, 1, 'grok: exactly one token grant for the code');
    A.eq((await post('/api/auth/grok/poll', { login_id: g1.login_id })).status, 'connected', 'grok: a late page poll reads connected');
    const grokTokens = () => JSON.parse(fs.readFileSync(path.join(ws, 'grok', 'tokens.json'), 'utf8'));
    A.eq(grokTokens().access_token, 'grok-at-' + gdc1, 'grok: stored by the usual store (workspaces/grok/tokens.json)');

    /* ===================== Grok: a denied second attempt keeps the working sign-in ===================== */
    const g2 = await post('/api/auth/grok/start');
    const gdc2 = [...fake.grok.keys()].pop();
    fake.grok.get(gdc2).state = 'denied';
    const d2 = await waitFor(async () => { const r = await post('/api/auth/grok/poll', { login_id: g2.login_id }); return r.status === 'error' ? r : null; }, 10000);
    A.eq(d2 && d2.code, 'access_denied', 'grok: a denied code ends with a truthful error (access_denied)');
    A.eq((await get('/api/auth/grok/status')).connected, true, 'grok: the working sign-in survives a denied second attempt');
    A.eq(grokTokens().access_token, 'grok-at-' + gdc1, 'grok: the stored sign-in is untouched by the denied attempt');
    const p2 = fake.grok.get(gdc2).polls; await sleep(2500);
    A.eq(fake.grok.get(gdc2).polls, p2, 'grok: the station stops asking about a denied code');

    /* ===================== Grok: a provider-expired third attempt ===================== */
    const g3 = await post('/api/auth/grok/start');
    const gdc3 = [...fake.grok.keys()].pop();
    fake.grok.get(gdc3).state = 'expired';
    const d3 = await waitFor(async () => { const r = await post('/api/auth/grok/poll', { login_id: g3.login_id }); return r.status === 'error' ? r : null; }, 10000);
    A.eq(d3 && d3.code, 'expired_token', 'grok: a provider-expired code ends with a truthful error (expired_token)');
    A.eq((await get('/api/auth/grok/status')).connected, true, 'grok: the working sign-in survives an expired attempt');

    /* ===================== Grok: a code that outlives its deadline ===================== */
    fake.grok.nextExpiresIn = 3;
    const g4 = await post('/api/auth/grok/start');
    const gdc4 = [...fake.grok.keys()].pop();
    const d4 = await waitFor(async () => { const r = await post('/api/auth/grok/poll', { login_id: g4.login_id }); return r.status === 'error' ? r : null; }, 10000);
    A.eq(d4 && d4.code, 'expired_token', 'grok: a code past its own deadline ends expired');
    const p4 = fake.grok.get(gdc4).polls; await sleep(2500);
    A.eq(fake.grok.get(gdc4).polls, p4, 'grok: nothing polls a code past its deadline');
    A.ok(p4 <= 4, 'grok: the poller kept to the provider interval (' + p4 + ' asks in a 3 s life at 1 s)');

    /* ===================== Grok: a NEW /start supersedes the pending one ===================== */
    const g5 = await post('/api/auth/grok/start');
    const gdc5 = [...fake.grok.keys()].pop();
    await sleep(1500);
    const g6 = await post('/api/auth/grok/start');
    const gdc6 = [...fake.grok.keys()].pop();
    const p5 = fake.grok.get(gdc5).polls;
    fake.grok.get(gdc5).state = 'approved';   // the OLD code is approved after it was replaced
    await sleep(2500);
    A.eq(fake.grok.get(gdc5).polls, p5, 'grok: a superseded code is never asked about again');
    A.eq(fake.grok.get(gdc5).grants, 0, 'grok: a superseded code is never exchanged');
    const r5 = await post('/api/auth/grok/poll', { login_id: g5.login_id });
    A.ok(r5.status === 'error' && r5.code === 'superseded', 'grok: the old page poll hears it was replaced (' + r5.status + '/' + r5.code + ')');
    fake.grok.get(gdc6).state = 'approved';
    await waitFor(async () => grokTokens().access_token === 'grok-at-' + gdc6, 10000);
    A.eq(grokTokens().access_token, 'grok-at-' + gdc6, 'grok: the newer sign-in lands');
    A.eq((await post('/api/auth/grok/poll', { login_id: g6.login_id })).status, 'connected', 'grok: the newer page poll reads connected');

    /* ===================== Grok: signing out ends a pending poller ===================== */
    const g7 = await post('/api/auth/grok/start');
    A.eq(g7.http, 200, 'grok: another sign-in starts');
    const gdc7 = [...fake.grok.keys()].pop();
    await sleep(1500);
    A.eq((await post('/api/auth/grok/logout')).connected, false, 'grok: sign out');
    const p7 = fake.grok.get(gdc7).polls;
    fake.grok.get(gdc7).state = 'approved';
    await sleep(2500);
    A.eq(fake.grok.get(gdc7).polls, p7, 'grok: signing out ended the pending poller');
    A.eq((await get('/api/auth/grok/status')).connected, false, 'grok: a late approval after sign-out never signs the person back in');

    A.eq(fake.unexpected.filter(u => /deviceauth|oauth2|oauth\/token/.test(u)), [], 'no sign-in request missed the fake');
  } finally {
    await fixture.dispose();
    fake.server.close();
  }
  A.report('device-signin-hold.e2e.test');
})().catch(e => { console.error('device-signin-hold.e2e.test FAILED:', e); process.exit(1); });
