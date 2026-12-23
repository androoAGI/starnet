/* node test/auth-status-hold.test.js — a FAILED sign-in status read never paints a working sign-in as disconnected
   (FIX_PLAN_0155 §1.6). The brain screen's refreshCodexStatus used to treat any failed /api/auth/codex/status read as
   connected:false and never asked again; Settings → PROVIDERS turned a non-2xx answer into { connected:false } too.

   Drives the REAL page code: AuthStatusRead from frontend/app/codexsignin.js, and refreshCodexStatus /
   refreshOAuthGenesisStatus (app.js) and refreshCodexConnectionStatus / refreshOAuthStatus (stationui.js) lifted from
   source into a sandbox, over a stubbed fetch:
     · get(): a 2xx status answer resolves; a network error, a 500, an HTML page or a non-status body resolve null
     · backoff: 2 s doubling to a 60 s ceiling
     · connected, then a failed read: still connected (state, paint and the wake gate), and it asks again by itself
     · the retry's answer is what lands — a real "signed out" answer still paints signed out */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { functionSourceIn } = require('./helpers/source.js');
const { readFrontendFile } = require('./helpers/frontend-source.js');

let answer = null;   // what the stubbed station answers next: 'throw' | { status, body } | { status, text }
const asked = [];
global.fetch = async (url) => {
  asked.push(url);
  if (answer === 'throw') throw new TypeError('Failed to fetch');
  const a = answer;
  return { ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => (a.text !== undefined ? JSON.parse(a.text) : a.body) };
};
const { AuthStatusRead } = require('../frontend/app/codexsignin.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ROOT = path.join(__dirname, '..');
const appSrc = readFrontendFile('frontend/app/app.js');
const uiSrc = readFrontendFile('frontend/app/stationui.js');

function fakeEl() {
  const cls = new Set();
  return { textContent: '', innerHTML: '', className: '', classList: { add: c => cls.add(c), remove: c => cls.delete(c), contains: c => cls.has(c) } };
}

(async () => {
  /* ---------- AuthStatusRead.get ---------- */
  answer = { status: 200, body: { connected: true, expired: false } };
  A.eq(await AuthStatusRead.get('/api/auth/codex/status'), { connected: true, expired: false }, 'a 2xx status answer resolves');
  answer = { status: 200, body: { connected: false, expired: false } };
  A.eq((await AuthStatusRead.get('/x')).connected, false, 'a real "not signed in" answer resolves (it is an answer)');
  for (const [why, a] of [['a network error', 'throw'], ['a 500', { status: 500, body: { error: 'boom' } }], ['a 403', { status: 403, body: { error: 'forbidden' } }],
    ['an HTML page', { status: 200, text: '<!doctype html>' }], ['a body that is not a status', { status: 200, body: { error: 'x' } }]]) {
    answer = a;
    A.eq(await AuthStatusRead.get('/x'), null, why + ' is unknown (null), never "disconnected"');
  }
  A.eq([1, 2, 3, 4, 5, 6, 7, 20].map(AuthStatusRead.delayFor), [2000, 4000, 8000, 16000, 30000, 60000, 60000, 60000], 'backoff: 2 s doubling to a 60 s ceiling');

  /* ---------- brain screen: refreshCodexStatus (app.js) ---------- */
  {
    const src = functionSourceIn(appSrc, 'refreshCodexStatus');
    A.ok(src.length > 200, 'fixture: refreshCodexStatus lifted from app.js');
    const els = { 'codex-status': fakeEl(), 'btn-codex-signin': fakeEl(), 'btn-codex-logout': fakeEl() };
    const configured = [];
    const c = { AuthStatusRead, fetch: global.fetch, el: id => els[id], codexConnected: false, oauthConnected: {}, Harness: { setDesktopConfigured: (p, v) => configured.push([p, v]) },
      onChatGPT: () => c.codexConnected, genesisOffline: true, lists: 0, loadCodexModels: () => { c.lists++; } };
    vm.createContext(c);
    vm.runInContext(src, c);
    answer = { status: 200, body: { connected: true, expired: false } };
    await c.refreshCodexStatus();
    A.ok(c.codexConnected === true && /connected to ChatGPT/.test(els['codex-status'].innerHTML), 'brain screen: a signed-in answer paints connected');
    const n0 = asked.length;
    answer = { status: 502, body: { error: 'bad gateway' } };
    await c.refreshCodexStatus();
    A.eq(c.codexConnected, true, 'brain screen: a failed read keeps the sign-in connected');
    A.eq(c.oauthConnected.codex, true, 'brain screen: the wake gate still sees a live brain');
    A.ok(/connected to ChatGPT/.test(els['codex-status'].innerHTML) && els['codex-status'].className === 'codex-status ok', 'brain screen: the paint still says connected');
    A.ok(!configured.some(([p, v]) => p === 'codex' && v === false), 'brain screen: setDesktopConfigured never heard false from a read error');
    answer = { status: 200, body: { connected: true, expired: false } };
    await sleep(2300);
    A.ok(asked.length > n0 + 1, 'brain screen: it asked again by itself after the failed read');
    A.eq(c.lists, 1, 'brain screen: the sign-in read on the second try asks for the account\'s models, which the failed read left unread');
    c.genesisOffline = false; answer = 'throw';
    await c.refreshCodexStatus();
    answer = { status: 200, body: { connected: true, expired: false } };
    await sleep(2300);
    A.eq(c.lists, 1, 'brain screen: ...and a list already on screen is not read again');
    // a real signed-out answer still lands (the hold is for read errors only)
    answer = { status: 200, body: { connected: false, expired: false } };
    await c.refreshCodexStatus();
    A.ok(c.codexConnected === false && /not connected/.test(els['codex-status'].textContent), 'brain screen: a real signed-out answer paints signed out');
  }

  /* ---------- brain screen: refreshOAuthGenesisStatus (grok/kimi) ---------- */
  {
    const src = functionSourceIn(appSrc, 'refreshOAuthGenesisStatus');
    const els = { 'codex-status': fakeEl(), 'btn-codex-signin': fakeEl(), 'btn-codex-logout': fakeEl() };
    const c = { AuthStatusRead, fetch: global.fetch, el: id => els[id], oauthConnected: {}, pickedProvider: 'grok', OAUTH_GENESIS: { grok: { name: 'Grok', sub: 'SuperGrok subscription' } },
      Harness: { setDesktopConfigured() {} }, esc: s => String(s), refreshCodexStatus() {}, paintKimiRegion() {},
      genesisOffline: true, lists: [], loadOAuthModels: pid => { c.lists.push(pid); } };
    vm.createContext(c);
    vm.runInContext(src, c);
    answer = { status: 200, body: { connected: true, expired: false } };
    await c.refreshOAuthGenesisStatus('grok');
    answer = 'throw';
    await c.refreshOAuthGenesisStatus('grok');
    A.eq(c.oauthConnected.grok, true, 'grok on the brain screen: a failed read keeps it connected');
    A.ok(/connected to Grok/.test(els['codex-status'].innerHTML), 'grok on the brain screen: the paint still says connected');
    answer = { status: 200, body: { connected: true, expired: false } };
    await sleep(2300);
    A.eq(c.lists, ['grok'], 'grok on the brain screen: the second read asks for its models');
  }

  /* ---------- Settings → PROVIDERS: refreshCodexConnectionStatus + refreshOAuthStatus (stationui.js) ---------- */
  {
    const names = ['refreshCodexConnectionStatus', 'codexConnected', 'codexExpired', 'refreshOAuthStatus', 'oauthProvConnected', 'oauthProvExpired'];
    const src = names.map(n => { const s = functionSourceIn(uiSrc, n); A.ok(s.length > 40, 'fixture: ' + n + ' lifted from stationui.js'); return s; }).join('\n');
    let repaints = 0;
    const c = { AuthStatusRead, fetch: global.fetch, codexConnectionChecking: false, codexStatusKnown: null, oauthStatus: { grok: null, kimi: null }, oauthChecking: { grok: false, kimi: false },
      scheduleSettingsRepaint: () => { repaints++; }, H: () => null, KimiRegion: { noteSignedIn() {} } };
    vm.createContext(c);
    vm.runInContext(src, c);
    const settle = () => sleep(30);
    answer = { status: 200, body: { connected: true, expired: false } };
    c.refreshCodexConnectionStatus(); await settle();
    A.eq(c.codexConnected(), true, 'settings: the codex row reads connected');
    answer = { status: 500, body: { error: 'boom' } };
    c.refreshCodexConnectionStatus(); await settle();
    A.eq(c.codexConnected(), true, 'settings: a 500 status read keeps the codex row connected (it used to become connected:false)');
    c.refreshOAuthStatus('grok'); await settle();
    A.eq(c.oauthStatus.grok, null, 'settings: a failed grok read leaves the last-known state alone');
    answer = { status: 200, body: { connected: true, expired: false } };
    c.refreshOAuthStatus('grok'); await settle();
    A.eq(c.oauthProvConnected('grok'), true, 'settings: grok reads connected');
    answer = 'throw';
    c.refreshOAuthStatus('grok'); await settle();
    A.eq(c.oauthProvConnected('grok'), true, 'settings: a network error keeps grok connected');
    const n1 = asked.length;
    answer = { status: 200, body: { connected: true, expired: false } };
    await sleep(2300);
    A.ok(asked.length > n1, 'settings: the failed reads are asked again by themselves');
    A.eq(c.codexConnected(), true, 'settings: still connected after the retry');
  }
  A.report('auth-status-hold.test');   // exits: pending backoff timers are not the test's business once it has reported
})().catch(e => { console.error('auth-status-hold.test FAILED:', e); process.exit(1); });
