/* node test/signin-error-names-account.test.js — every sign-in error names the account it was for, and the service asked.

   GitHub #193 ("similar unverified and duplicate-account behaviour appears with other AI providers … I cannot reliably
   run my agents") and #190's ask ("say in the error which base URL was used and where it came from"): a station can hold
   eight sign-ins per provider, and "Token exchange returned status 403." or "ChatGPT sign-in needed: Codex token refresh
   failed" said neither which one failed nor who refused it. (The key check's half, the URL asked and where the base URL
   came from, is test/anthropic-sdk-base-url.test.js; the probe's "checked … account N" is test/signin-account-states.e2e.)

   Locks, on index.js's own functions lifted from source over the real registry and the real account folder store:
     1. signInWhere(): the provider, the account by its Settings number ('new account' for one being added), the host of
        the sign-in service; never an email, never a credential in the URL;
     2. an extra account that is not signed in, and one whose renewal the issuer refused, say WHICH account in the error
        a run reads, while the stored dead marker keeps the issuer's own words;
     3. every sign-in route's failure answer and both run-time "sign-in needed" refusals go through signInWhere(). */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { sidecarFunctionSource, readSidecarSource } = require('./helpers/source');
const registry = require('../sidecar/providers/registry.js');

const LIFT = ['oauthLabel', 'kimiMshHeaders', 'oauthDeviceConfig', 'accountLabelOf', 'signInWhere', 'signInServiceOf', 'oauthRefreshSuperseded', 'saveAccountTokens', 'ensureAccountAccessToken'];
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-signin-where-'));
const refresh = { fail: null };
const c = {
  console: { log() {}, warn() {}, error() {} }, os, Date, Error, Object, String, Promise,
  getProviderProfile: registry.getProviderProfile,
  kimiRegion: require('../sidecar/providers/kimi-region.js'),
  codexAuthState: require('../sidecar/providers/codex-auth-state.js'),
  oauthTokenStore: require('../sidecar/providers/oauth-token-store.js'),
  providerAccounts: require('../sidecar/provider-accounts.js').makeProviderAccounts({ root }),
  oauthAccountEntries: new Map(),
  loadResilient: f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } },
  saveResilient: (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(o)); return true; },
  verifyAccountSoon: async () => null, swallow: () => () => {},
  codexAuth: {
    CODEX_ISSUER: require('../sidecar/providers/codex-auth.js').CODEX_ISSUER, REFRESH_SKEW_SECONDS: 120,
    accessTokenIsExpiring: () => true,
    refreshTokens: async () => { throw refresh.fail; }
  }
};
vm.createContext(c);
for (const n of LIFT) { const s = sidecarFunctionSource(n); A.ok(s.length > 30, 'fixture: ' + n + ' is lifted from the sidecar'); vm.runInContext(s, c); }

(async () => {
  try {
    // ---- 1. the words ----
    const a2 = c.providerAccounts.add('codex').id, a3 = c.providerAccounts.add('codex').id;
    A.eq(c.accountLabelOf('codex', ''), 'account 1', 'the first sign-in is account 1');
    A.eq([c.accountLabelOf('codex', a2), c.accountLabelOf('codex', a3)], ['account 2', 'account 3'], 'extras follow, oldest first, as Settings numbers them');
    A.eq(c.signInWhere('codex', '', 'https://auth.openai.com'), ' · CHATGPT (CODEX) account 1 · asked auth.openai.com', 'the first sign-in and its service');
    A.eq(c.signInWhere('codex', a3, c.signInServiceOf('codex')), ' · CHATGPT (CODEX) account 3 · asked auth.openai.com', 'an extra by its number');
    A.eq(c.signInWhere('grok', null, c.signInServiceOf('grok')), ' · GROK OAUTH new account · asked auth.x.ai', 'an account being added has no number yet');
    A.eq(c.signInWhere('kimi', '', c.signInServiceOf('kimi', 'global')), ' · KIMI OAUTH account 1 · asked auth.kimi.ai', 'Kimi names the region\'s own service');
    A.ok(/asked auth\.kimi\.com$/.test(c.signInWhere('kimi', '', c.signInServiceOf('kimi', 'cn'))), 'and the other region\'s');
    A.eq(c.signInWhere('codex', '', 'https://user:secret@proxy.test:8443/path?token=abc'), ' · CHATGPT (CODEX) account 1 · asked proxy.test:8443', 'only the host: no user, password, path or query');
    A.eq(c.signInWhere('codex', ''), ' · CHATGPT (CODEX) account 1', 'no service known: the account alone');
    A.ok(!/@/.test(c.signInWhere('codex', a2, 'https://auth.openai.com')), 'never an email');

    // ---- 2. an extra account's own keeper ----
    const dir = c.providerAccounts.dir('codex', a3);
    let entry = { pid: 'codex', id: a3, file: path.join(dir, 'tokens.json'), tokens: null, authDead: null, persistError: '', refreshInFlight: null };
    c.oauthAccountEntries.set('codex:' + a3, entry);
    let err = null;
    try { await c.ensureAccountAccessToken(entry); } catch (e) { err = e; }
    A.ok(err && /^This CHATGPT \(CODEX\) account \(account 3\) is not signed in/.test(err.message) && err.reloginRequired === true, 'an extra that is not signed in says which one: ' + (err && err.message));

    entry.tokens = { access_token: 'old', refresh_token: 'r1' };
    refresh.fail = Object.assign(new Error('Codex token refresh failed: Your refresh token has been revoked.'), { code: 'invalid_grant', reloginRequired: true, provider: 'openai-codex' });
    err = null;
    try { await c.ensureAccountAccessToken(entry); } catch (e) { err = e; }
    A.eq(err && err.message, 'Codex token refresh failed: Your refresh token has been revoked. · CHATGPT (CODEX) account 3 · asked auth.openai.com', 'a refused renewal says which account and who refused');
    A.ok(entry.authDead && /revoked/.test(entry.authDead.reason) && !/account 3|asked/.test(entry.authDead.reason), 'the stored dead marker keeps the issuer\'s own words: ' + JSON.stringify(entry.authDead));
    A.ok(err.code === 'invalid_grant' && err.reloginRequired === true, 'the error keeps its code and its relogin verdict');
    // a transient failure is named too, and marks nothing dead
    entry = { pid: 'codex', id: a2, file: path.join(c.providerAccounts.dir('codex', a2), 'tokens.json'), tokens: { access_token: 'old', refresh_token: 'r2' }, authDead: null, persistError: '', refreshInFlight: null };
    c.oauthAccountEntries.set('codex:' + a2, entry);
    refresh.fail = Object.assign(new Error('Codex token refresh failed: fetch failed'), { code: 'codex_refresh_failed', reloginRequired: false });
    err = null;
    try { await c.ensureAccountAccessToken(entry); } catch (e) { err = e; }
    A.ok(err && / · CHATGPT \(CODEX\) account 2 · asked auth\.openai\.com$/.test(err.message) && !entry.authDead, 'a transient failure names the account and marks nothing dead: ' + (err && err.message));

    // ---- 3. every sign-in failure goes through signInWhere ----
    const src = readSidecarSource();
    const fn = n => sidecarFunctionSource(n);
    // §1.6: a poll's failure is answered by the station's device poller (begin*Login's fail); the page's poll relays it
    for (const [name, n, mark] of [['handleCodexStart', 1, 'json(502,'], ['beginCodexPrimaryLogin', 1, 'http: 502,'], ['handleOAuthStart', 1, 'json(502,'], ['beginOAuthPrimaryLogin', 1, 'http: 502,']]) {
      const body = fn(name), failures = body.split(mark).slice(1).map(x => x.split('\n')[0]);
      A.ok(failures.length >= n && failures.every(x => x.includes('signInWhere(')), name + ': every failure answer names the account (' + failures.length + ' site(s))');
    }
    const accounts = fn('beginAccountLogin');
    A.ok(/accountLogins\.delete\(id\);\n\s+return \{ http: 502, body: \{ status: 'error', error: \(\(e && e\.message\) \|\| \(label \+ ' sign-in failed'\)\) \+ signInWhere\(pid, p\.account \|\| null,/.test(accounts), 'an extra account\'s failed sign-in names it (or "new account")');
    A.ok(/'ChatGPT sign-in needed: ' \+ \(\(e && e\.message\) \|\| e\) \+ signInWhere\('codex', ''\)/.test(src), 'a run refused for the ChatGPT sign-in names the account');
    A.ok(/oauthLabel\(providerId\) \+ ' sign-in needed: ' \+ \(\(e && e\.message\) \|\| e\) \+ signInWhere\(providerId, ''\)/.test(src), 'a run refused for a Grok / Kimi sign-in names the account');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
  A.report('signin-error-names-account.test');
})().catch(e => { console.error(e); process.exitCode = 1; });
