/* node test/signin-accounts.invariant.test.js — THE ACCOUNT STATE MACHINE, walked at random (GitHub #193).

   #193 on v0.15.4: a ChatGPT sign-in read SIGNED IN · UNVERIFIED until a page asked, one account could be stored twice,
   and removing the copy made the page draw no account. sidecar/signin-accounts.js now says what an account is; this
   test holds its four rules over the REAL pieces, not a model of them:
     - index.js's own handleOAuthAccounts (accounts / add / account-start / account-poll / remove), signinEntries,
       accountRows and refuseDuplicateAccount, lifted from source, over the real provider-accounts.js folder store,
       the real token store, the real provider-readiness.js evidence, and codex-auth-state.js;
     - the page's own stackRowHtml and oauthAccountsHtml, lifted from frontend/app/stationui.js.
   Only the issuer is a fake (the device sign-in answers the identity the walk chose), and the first sign-in's three
   lines of handleCodexPoll are the fixture's `primary()` (they assign module variables a lifted function cannot own).

   Each seed is a fixed walk of sign-ins, additions, renewals, checks, removals and sign-outs. After EVERY step:
     R1  an addition (or an extra signed in again) of an account another entry HOLDS is refused 409 account_duplicate
         and stores nothing: no folder, no token, every row as it was. An entry holds its account while it is signed in
         and the provider has not refused it: a refused entry runs nothing, so signing in to its account again is the
         repair and is admitted (v0.15.4 stored it and ran on it; the 0.15.5 candidate refused it as a copy of the dead
         row). So two extras hold one account only where a refused entry was repaired and then came back.
     R2  a removal takes exactly that entry: every other entry keeps its token, its email and its order, and the
         first sign-in is untouched.
     R3  a row is 'verified' only while the provider confirmed its CURRENT token; a renewed token is not.
     R4  the page draws exactly one row per entry whenever the first sign-in is signed in or expired, or an extra
         exists, each row carrying its state's words; a copy names the row it copies.
   Plus identity(): who a token says it is, and what is never guessed. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { sidecarFunctionSource } = require('./helpers/source');
const S = require('../sidecar/signin-accounts.js');
const registry = require('../sidecar/providers/registry.js');

const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
// an access token of ChatGPT user `who` in workspace `acct`; n makes each issued token distinct (a renewal, a second sign-in)
let issued = 0;
const jwt = (who, acct) => 'h.' + b64({ exp: 4102444800, n: ++issued, 'https://api.openai.com/profile': { email: who + '@example.test' },
  'https://api.openai.com/auth': { chatgpt_account_id: acct || 'ws-' + who, chatgpt_user_id: 'user-' + who } }) + '.s';

// ================= identity(): who a token says it is =================
{
  const a = { access_token: jwt('ann') }, a2 = { access_token: jwt('ann') };
  A.ok(S.identity('codex', a) && S.identity('codex', a) === S.identity('codex', a2), 'two tokens of one ChatGPT user in one workspace are one identity');
  A.ok(S.identity('codex', a) !== S.identity('codex', { access_token: jwt('ann', 'ws-team') }), 'the same person in another workspace is another identity (its own limits)');
  A.ok(S.identity('codex', a) !== S.identity('codex', { access_token: jwt('bob', 'ws-ann') }), 'another user of the same workspace is another identity');
  A.eq(S.identity('codex', { access_token: 'opaque-token' }), '', 'an opaque token names nobody');
  A.eq(S.identity('grok', { access_token: 'GROK-A' }), '', 'an opaque Grok token names nobody');
  A.eq(S.identity('grok', { access_token: 'h.' + b64({ sub: 'U1' }) + '.s' }), 'grok|u1', 'a Grok JWT is named by its subject');
  A.eq(S.identity('claude-cli', { email: ' Ann@Example.test ' }), 'claude-cli|ann@example.test', 'a Claude Code sign-in is named by the email its CLI reports');
  A.eq(S.identity('claude-cli', {}), '', 'a Claude Code sign-in with no email names nobody');
  // an unknown identity is never a duplicate, and never refused
  const unknown = [{ account: '', hasToken: true, identity: '' }, { account: 'aa', hasToken: true, identity: '' }];
  A.eq(S.project('grok', unknown).map(r => r.state), ['unverified', 'unverified'], 'two sign-ins nobody can name are not called copies');
  A.eq(S.admit('grok', unknown, '', null), { ok: true }, 'a sign-in nobody can name is admitted');
  // WHO HOLDS AN ACCOUNT: a refused or expired entry holds nothing, so its account can be signed in to again (the repair)
  const who = S.identity('codex', a);
  const held = (evidence, dead) => [{ account: '', hasToken: true, dead: dead || null, identity: who, evidence }];
  A.eq(S.admit('codex', held('verified'), who, null), { ok: false, duplicateOf: 0, label: 'account 1' }, 'an account a verified entry holds is not added again');
  A.eq(S.admit('codex', held('unverified'), who, null), { ok: false, duplicateOf: 0, label: 'account 1' }, 'nor one an unverified entry holds');
  A.eq(S.admit('codex', held('rejected'), who, null), { ok: true }, 'an account only a REFUSED entry is signed in to is admitted: that is its repair');
  A.eq(S.admit('codex', held('verified', { code: 'invalid_grant' }), who, null), { ok: true }, 'and so is one only an expired entry is signed in to');
  A.eq(S.admit('codex', held('rejected').concat([{ account: 'x1', hasToken: true, identity: who, evidence: 'unverified' }]), who, null), { ok: false, duplicateOf: 1, label: 'account 2' },
    'once repaired, the account is held again: a third sign-in to it is refused, naming the entry that holds it');
  A.eq(S.admit('codex', held('rejected').concat([{ account: 'x1', hasToken: true, identity: 'codex|ws-bob|user-bob', evidence: 'verified' }]), who, 'x1'), { ok: true },
    'an extra signed in again as the account a refused entry is signed in to is admitted too');
  const repaired = S.project('codex', held('rejected').concat([{ account: 'x1', hasToken: true, identity: who, evidence: 'unverified' }]));
  A.eq(repaired.map(r => [r.state, r.duplicateOf]), [['rejected', -1], ['unverified', -1]], 'the entry that repairs a refused one is never called its copy: it is the one that runs');
  const back = S.project('codex', held('verified').concat([{ account: 'x1', hasToken: true, identity: who, evidence: 'verified' }]));
  A.eq(back.map(r => [r.state, r.duplicateOf]), [['verified', -1], ['duplicate', 0]], 'a copy of an entry that holds its account is still a copy');
  // every state, first match wins
  const st = (e, dup) => S.state(e, dup);
  A.eq([st({}), st({ hasToken: true, dead: { code: 'x' } }), st({ hasToken: true, evidence: 'rejected' }, true), st({ hasToken: true, evidence: 'verified' }, true),
    st({ hasToken: true, evidence: 'verified' }), st({ hasToken: true })], ['signed-out', 'expired', 'rejected', 'duplicate', 'verified', 'unverified'], 'state(): one state, in order');
  A.eq(S.rows(S.project('codex', [{ account: '', hasToken: false }])), [], 'nothing signed in: no row, the card\'s SIGN IN is the door');
  A.eq(S.rows(S.project('codex', [{ account: '', hasToken: true }])).length, 1, 'one sign-in: its row');
}

// ================= the station: index.js's own functions over real stores =================
const LIFT = ['oauthLabel', 'oauthAccountEntry', 'saveAccountTokens', 'accountEmailOf', 'oauthPrimaryStatus', 'signinEntries', 'accountCheckMark',
  'accountRows', 'refuseDuplicateAccount', 'handleOAuthAccounts', 'accountLive',
  // §1.6: an account sign-in is driven by the station's own device poller; account-poll goes through it
  'beginAccountLogin', 'codexDevicePoll', 'cancelledSignIn'];
const LIFTED = LIFT.map(n => { const s = sidecarFunctionSource(n); A.ok(s.length > 40, 'fixture: ' + n + ' is lifted from the sidecar'); return s; });
const ui = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'stationui.js'), 'utf8');
function liftPage(name) {
  const at = ui.indexOf('  function ' + name + '(');
  A.ok(at >= 0, 'fixture: the page defines ' + name);
  return ui.slice(at, ui.indexOf('\n  }\n', at) + 5);
}
const pageSrc = liftPage('stackRowHtml') + '\n' + liftPage('oauthAccountsHtml') + '\nreturn oauthAccountsHtml;';
const URL_ = 'https://codex.test/backend-api/codex';

function station() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-signin-inv-'));
  const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } };
  const c = {
    console: { log() {}, warn() {}, error() {} }, URL, crypto, path, Date, JSON, Object, String, Math, Promise,
    codexTokens: null, codexAuthDead: null, codexPersistError: '',
    oauthProviders: {}, OAUTH_PENDING_TTL_MS: 16 * 60 * 1000,
    oauthAccountEntries: new Map(), accountLogins: new Map(), accountAuthSeen: new Map(), accountChecks: new Map(),
    signinAccounts: S, codexAuthState: require('../sidecar/providers/codex-auth-state.js'), oauthTokenStore: require('../sidecar/providers/oauth-token-store.js'),
    kimiRegion: require('../sidecar/providers/kimi-region.js'), kimiPrimaryRegion: () => '', oauthDevice: null, oauthDeviceConfig: () => null, oauthStartRegion: () => ({ region: '' }),
    providerAccounts: require('../sidecar/provider-accounts.js').makeProviderAccounts({ root: path.join(root, 'accounts') }),
    providerVerification: require('../sidecar/provider-readiness.js').makeProviderReadiness({ now: () => 1000, digest: s => crypto.createHash('sha256').update(s).digest('hex') }),
    providerRuntimeBaseUrl: () => URL_, getProviderProfile: registry.getProviderProfile,
    loadResilient: f => readJson(f), saveResilient: (f, o) => { fs.writeFileSync(f, JSON.stringify(o)); return true; },
    credPool: { coolingUntil: () => 0 }, noteAccountAuth() {}, settleAccountChecks: async () => {}, redact: String,
    // the real device poller; its timer never fires here, so each account-poll is the one ask (as the page's was)
    deviceLogins: require('../sidecar/providers/device-login-poller.js').makeDeviceLoginPoller({ now: () => Date.now(), setTimer: () => 0, clearTimer() {} }),
    readBody: async req => req.body,
    // the issuer: a started sign-in completes as whatever identity the walk chose for it
    next: null,
    codexAuth: {
      decodeJwtClaims: require('../sidecar/providers/codex-auth.js').decodeJwtClaims,
      startDeviceLogin: async () => ({ user_code: 'CODE', verification_uri: 'https://issuer.test/device', device_auth_id: 'dev-' + (++issued), interval: 5, expires_in: 900 }),
      pollDeviceLogin: async () => ({ pending: false, authorization_code: 'ac', code_verifier: 'cv' }),
      exchangeCode: async () => ({ access_token: c.next, refresh_token: 'r-' + (++issued), last_refresh: '', auth_mode: 'chatgpt' })
    }
  };
  vm.createContext(c);
  for (const s of LIFTED) vm.runInContext(s, c);
  const call = async (verb, body, query) => {
    let status = 0, out = '';
    await c.handleOAuthAccounts({ body: JSON.stringify(body || {}), url: '/api/auth/codex/' + verb + (query || '') },
      { writeHead: s => { status = s; }, end: t => { out = String(t || ''); } }, 'codex', verb);
    return { status, body: JSON.parse(out || '{}') };
  };
  const render = new Function('esc', 'stackClock', 'oauthAcctState', 'OAuthAccounts', 'provName', pageSrc);
  return {
    c, root, call,
    // handleCodexPoll's own three lines for a completed first sign-in
    primary(token) { c.codexTokens = token ? { access_token: token, refresh_token: 'r-' + (++issued), last_refresh: '', auth_mode: 'chatgpt' } : null; c.codexAuthDead = null; },
    async rows() { const r = await call('accounts'); A.eq(r.status, 200, 'the accounts read answers'); return r.body.accounts; },
    async add(token) { const s = await call('add'); c.next = token; return call('account-poll', { device_auth_id: s.body.device_auth_id }); },
    async signInAgain(id, token) { const s = await call('account-start', { account: id }); c.next = token; return call('account-poll', { device_auth_id: s.body.device_auth_id }); },
    remove(id) { return call('remove', { account: id }); },
    tokenOf(id) { return id ? ((c.oauthAccountEntries.get('codex:' + id) || c.oauthAccountEntry('codex', id) || {}).tokens || null) : c.codexTokens; },
    renew(id) {   // the same account, a new token: what refreshCodexTokensOnce / ensureAccountAccessToken store
      const t = this.tokenOf(id); if (!t || !t.access_token) return false;
      const cl = c.codexAuth.decodeJwtClaims(t.access_token), who = cl['https://api.openai.com/profile'].email.split('@')[0];
      const next = Object.assign({}, t, { access_token: jwt(who, cl['https://api.openai.com/auth'].chatgpt_account_id) });
      if (id) { const e = c.oauthAccountEntry('codex', id); e.tokens = next; c.saveAccountTokens(e, next); } else c.codexTokens = next;
      return true;
    },
    expire(id) {
      const marker = { reason: 'refresh refused', code: 'invalid_grant', at: '2026-11-22T00:00:00Z' };
      if (id) { const e = c.oauthAccountEntry('codex', id); if (!e || !e.tokens) return false; e.authDead = marker; } else { if (!c.codexTokens) return false; c.codexAuthDead = marker; }
      return true;
    },
    check(id, verdict) {   // the provider's answer about that account's CURRENT token, as verifyProviderPair notes it
      const t = this.tokenOf(id); if (!t || !t.access_token) return false;
      const slot = 'codex@' + (id || 'primary');
      c.providerVerification.sync(slot, t.access_token, URL_);
      c.providerVerification.note(slot, t.access_token, URL_, verdict === 'ok' ? { credentialVerified: true, reachable: true, httpStatus: 200, status: 'verified' }
        : { credentialVerified: false, reachable: true, httpStatus: 401, status: 'rejected' });
      return true;
    },
    page(list) {
      const html = render(s => String(s), () => '', () => ({ list: { accounts: list, max: 8 }, box: null }), { for: () => ({ active: () => false }) }, () => 'ChatGPT')('codex');
      return html.split('class="key-row prov-acct').slice(1);
    },
    folders: () => { try { return fs.readdirSync(path.join(root, 'accounts', 'codex')).sort(); } catch (_) { return []; } },
    inRunChain: id => c.accountLive('codex', id),   // index.js's own test of which accounts a run may open on
    done() { fs.rmSync(root, { recursive: true, force: true }); }
  };
}

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const WORDS = { verified: '● SIGNED IN · VERIFIED', unverified: '● SIGNED IN · UNVERIFIED', rejected: 'THE PROVIDER REFUSED IT', duplicate: 'SAME ACCOUNT AS', expired: 'SIGN-IN EXPIRED', 'signed-out': 'NOT SIGNED IN' };
const PEOPLE = ['ann', 'bob', 'cy', 'dee'];

async function walk(seed, steps) {
  const st = station(), rand = rng(seed), pick = list => list[Math.floor(rand() * list.length)];
  const proven = new Map();   // account id -> the token the provider confirmed (the walk's own record of every 'ok' check)
  const at = step => 'seed ' + seed + ' step ' + step + ': ';
  let counts = { refused: 0, added: 0, removed: 0, repaired: 0 };
  const repairedIds = new Set();   // accounts signed in to again while only a REFUSED entry was signed in to them
  const refusedHas = (rows, id, except) => rows.some(r => r.connected && r.state === 'rejected' && r.account !== except && S.identity('codex', st.tokenOf(r.account)) === id);
  try {
    for (let step = 0; step < steps; step++) {
      const before = await st.rows(), foldersBefore = st.folders();
      const extras = before.slice(1), who = pick(PEOPLE), roll = rand();
      const idOf = r => S.identity('codex', st.tokenOf(r.account));
      // who HOLDS which account now, in row order (signed in, and not refused by the provider): a refusal names the FIRST
      const held = before.filter(r => r.connected && r.state !== 'rejected').map(r => [idOf(r), r]);
      const holderOf = (id, except) => (held.find(([k, r]) => k === id && r.account !== except) || [])[1] || null;
      let did = '';
      if (roll < 0.14) { did = 'the first sign-in signs in as ' + who; st.primary(jwt(who)); }
      else if (roll < 0.34 && before.length < 8) {
        const token = jwt(who), addId = S.identity('codex', { access_token: token }), holder = holderOf(addId, null);
        const r = await st.add(token);
        did = 'add ' + who;
        if (holder) {   // R1
          counts.refused++;
          A.eq([r.status, r.body.code, r.body.duplicateOf], [409, 'account_duplicate', holder.label], at(step) + 'adding an account ' + holder.label + ' holds is refused, naming it');
          A.ok(new RegExp(holder.label.toUpperCase()).test(r.body.error) && /nothing was added/.test(r.body.error), at(step) + 'the refusal says which account and that nothing was added: ' + r.body.error);
          A.eq(st.folders(), foldersBefore, at(step) + 'a refused addition leaves no folder');
          A.eq(await st.rows(), before, at(step) + 'a refused addition changes no row');
        } else {
          counts.added++;
          if (refusedHas(before, addId, null)) { counts.repaired++; repairedIds.add(addId); }   // the repair of a refused entry: admitted
          A.eq([r.status, r.body.status], [200, 'connected'], at(step) + 'an account nobody holds is added (' + JSON.stringify(r.body) + ')');
          A.eq(st.folders().length, foldersBefore.length + 1, at(step) + 'exactly one folder is created');
        }
      } else if (roll < 0.44 && extras.length) {
        const x = pick(extras), token = jwt(who), id = S.identity('codex', { access_token: token });
        const holder = holderOf(id, x.account);
        const kept = JSON.stringify(st.tokenOf(x.account));
        const r = await st.signInAgain(x.account, token);
        did = 'sign ' + x.label + ' in again as ' + who;
        if (holder) {
          counts.refused++;
          A.eq([r.status, r.body.code], [409, 'account_duplicate'], at(step) + 'an extra signed in again as an account ' + holder.label + ' holds is refused');
          A.eq(JSON.stringify(st.tokenOf(x.account)), kept, at(step) + 'and keeps the token it had');
        } else {
          if (refusedHas(before, id, x.account)) { counts.repaired++; repairedIds.add(id); }
          A.eq([r.status, r.body.status, r.body.account], [200, 'connected', x.account], at(step) + 'an extra signs in again in place');
        }
      } else if (roll < 0.56 && extras.length) {   // R2
        const x = pick(extras);
        const others = before.filter(r => r.account !== x.account), tokens = others.map(r => JSON.stringify(st.tokenOf(r.account))), first = st.c.codexTokens;
        const r = await st.remove(x.account);
        counts.removed++; proven.delete(x.account);
        did = 'remove ' + x.label;
        A.eq([r.status, r.body.ok], [200, true], at(step) + 'the removal answers ok');
        const after = await st.rows();
        const core = r => [r.account, r.primary, r.email, r.connected, r.expired];
        A.eq(after.map(core), others.map(core), at(step) + 'removing ' + x.label + ' leaves every other entry as it was, in order');
        A.eq(others.map(r => JSON.stringify(st.tokenOf(r.account))), tokens, at(step) + 'and every other token untouched');
        A.ok(st.c.codexTokens === first, at(step) + 'the first sign-in is the same object: a removal never reaches it');
        A.eq(st.folders().length, foldersBefore.length - 1, at(step) + 'exactly one folder is gone');
        const again = await st.remove(x.account);
        A.eq(again.status, 404, at(step) + 'the same removal again finds nothing (it removed one, not the next)');
      }
      else if (roll < 0.66) { const x = pick(before); if (st.renew(x.account)) did = 'renew ' + x.label; }
      else if (roll < 0.86) { const x = pick(before), v = rand() < 0.8 ? 'ok' : 'no'; if (st.check(x.account, v)) { did = 'check ' + x.label + ' ' + v; if (v === 'ok') proven.set(x.account, st.tokenOf(x.account).access_token); else proven.delete(x.account); } }
      else if (roll < 0.93) { const x = pick(before); if (st.expire(x.account)) did = 'expire ' + x.label; }
      else { did = 'the first sign-in signs out'; st.primary(null); }

      // ---- the rules, after every step ----
      const rows = await st.rows(), where = at(step) + '(' + (did || 'nothing') + ') ';
      A.eq(rows.map(r => r.label), rows.map((r, i) => 'account ' + (i + 1)), where + 'rows are numbered in order');
      A.ok(rows.length >= 1 && rows[0].primary && rows[0].account === '' && rows.slice(1).every(r => !r.primary && r.account), where + 'one first sign-in, then the extras');
      A.ok(rows.every(r => S.STATES.indexOf(r.state) >= 0), where + 'every row has exactly one known state: ' + rows.map(r => r.state).join(','));
      A.ok(rows.every(r => r.connected === (['verified', 'unverified', 'duplicate', 'rejected'].indexOf(r.state) >= 0)), where + 'signed in is said of exactly the signed-in states');
      A.ok(!JSON.stringify(rows).includes('h.eyJ'), where + 'no token in the rows');
      // R1: no two EXTRAS hold one account (a copy can only be the first sign-in's, which always wins its own sign-in),
      // except an account that was repaired while a refused entry was signed in to it, when that entry came back
      const holding = rows.slice(1).filter(r => r.connected && r.state !== 'rejected').map(r => S.identity('codex', st.tokenOf(r.account)));
      const twice = holding.filter((id, i) => holding.indexOf(id) !== i);
      A.ok(twice.every(id => repairedIds.has(id)), where + 'no two extras hold the same account, but one repaired after a refusal: ' + JSON.stringify(twice));
      // a row that is signed in, not refused, and behind an entry that holds the same account is always NAMED a copy
      rows.forEach((r, i) => {
        if (!r.connected || r.state === 'rejected') return;
        const id = S.identity('codex', st.tokenOf(r.account));
        const first = rows.slice(0, i).find(x => x.connected && x.state !== 'rejected' && S.identity('codex', st.tokenOf(x.account)) === id);
        A.eq([r.state === 'duplicate', r.duplicateOf], [!!first, first ? first.label : ''], where + r.label + ' is a copy exactly when an earlier entry holds its account');
      });
      for (const r of rows) {
        if (r.state === 'duplicate') {
          const orig = rows.find(x => x.label === r.duplicateOf);
          A.ok(orig && orig.connected && orig.state !== 'rejected' && rows.indexOf(orig) < rows.indexOf(r) && S.identity('codex', st.tokenOf(orig.account)) === S.identity('codex', st.tokenOf(r.account)),
            where + r.label + ' is called a copy only of an earlier, signed-in row that HOLDS the same account (never of a refused one)');
          A.ok(orig && (orig.primary || repairedIds.has(S.identity('codex', st.tokenOf(r.account)))), where + 'and that row is the first sign-in, or an entry that came back after its account was repaired');
        } else A.eq(r.duplicateOf, '', where + r.label + ' names no row it copies');
        // R3
        if (r.state === 'verified') A.ok(proven.get(r.account) === st.tokenOf(r.account).access_token, where + r.label + ' is verified only for the token the provider confirmed');
      }
      // R4: the page
      const drawn = st.page(rows), expectRows = (rows.length > 1 || rows[0].connected || rows[0].expired) ? rows.length : 0;
      A.eq(drawn.length, expectRows, where + 'the page draws one row per entry (' + rows.map(r => r.state).join(',') + ')');
      drawn.forEach((html, i) => {
        A.ok(html.includes(WORDS[rows[i].state]), where + 'row ' + (i + 1) + ' says its state (' + rows[i].state + ')');
        if (rows[i].state === 'duplicate') A.ok(html.includes('SAME ACCOUNT AS ' + rows[i].duplicateOf.toUpperCase()), where + 'a copy names the row it copies');
        if (rows[i].email && rows[i].connected) A.ok(html.includes(rows[i].email), where + 'a signed-in row shows which account it is');
      });
    }
  } finally { st.done(); }
  return counts;
}

(async () => {
  const total = { refused: 0, added: 0, removed: 0, repaired: 0 };
  for (let seed = 1; seed <= 24; seed++) { const c = await walk(seed, 70); for (const k of Object.keys(total)) total[k] += c[k]; }
  // the walks must have exercised the rules they claim to hold
  A.ok(total.refused >= 20 && total.added >= 20 && total.removed >= 20, 'the walks refused, added and removed accounts many times: ' + JSON.stringify(total));
  A.ok(total.repaired >= 3, 'and repaired an account a refused entry was signed in to: ' + JSON.stringify(total));

  // #193, spelled out once: the copy is refused; a station that already holds one shows it, and removing it keeps the first
  const st = station();
  try {
    st.primary(jwt('ann'));
    const refused = await st.add(jwt('ann'));
    A.eq([refused.status, refused.body.code], [409, 'account_duplicate'], '#193: the account that is already signed in cannot be added again');
    A.ok(refused.body.error.includes('ann@example.test') && refused.body.error.includes('ACCOUNT 1'), '#193: the refusal names the account: ' + refused.body.error);
    A.eq(st.folders(), [], '#193: nothing was stored');
    // a station an older build left with a copy: seeded the way provider-accounts.js writes it
    const dir = path.join(st.root, 'accounts', 'codex', 'abcdef12');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'account.json'), JSON.stringify({ id: 'abcdef12', seq: 1 }));
    fs.writeFileSync(path.join(dir, 'tokens.json'), JSON.stringify({ access_token: jwt('ann'), refresh_token: 'legacy' }));
    st.check('', 'ok');
    let rows = await st.rows();
    A.eq(rows.map(r => [r.label, r.state, r.duplicateOf]), [['account 1', 'verified', ''], ['account 2', 'duplicate', 'account 1']], '#193: an existing copy is a copy of account 1');
    A.eq(st.page(rows).length, 2, '#193: both rows are drawn');
    await st.remove('abcdef12');
    rows = await st.rows();
    A.eq(rows.map(r => [r.label, r.state, r.connected, r.email]), [['account 1', 'verified', true, 'ann@example.test']], '#193: removing the copy leaves the first sign-in signed in and verified');
    const drawn = st.page(rows);
    A.ok(drawn.length === 1 && drawn[0].includes('● SIGNED IN · VERIFIED') && drawn[0].includes('ann@example.test'), '#193: and its row is still on the page');
  } finally { st.done(); }

  // THE REPAIR, spelled out once (0.15.5 hunt): the provider refused account 1, and ADD ACCOUNT signs in to it again
  const rs = station();
  try {
    rs.primary(jwt('ann'));
    rs.check('', 'no');   // the provider answered this exact token with an auth refusal
    A.eq((await rs.rows()).map(r => [r.label, r.state]), [['account 1', 'rejected']], 'repair: account 1 reads refused');
    A.eq(rs.inRunChain(''), false, 'repair: and no run opens on it');
    const again = await rs.add(jwt('ann'));
    A.eq([again.status, again.body.status, again.body.code], [200, 'connected', undefined], 'repair: the same account is admitted through ADD ACCOUNT (was 409 account_duplicate): ' + JSON.stringify(again.body));
    A.eq(rs.folders().length, 1, 'repair: the new sign-in is stored');
    let rows = await rs.rows();
    A.eq(rows.map(r => [r.label, r.state, r.duplicateOf, r.connected]), [['account 1', 'rejected', '', true], ['account 2', 'unverified', '', true]], 'repair: the new sign-in is its own row, never a copy of the refused one');
    A.eq([rs.inRunChain(''), rs.inRunChain(rows[1].account)], [false, true], 'repair: a run opens on the new sign-in, never on the refused one');
    let drawn = rs.page(rows);
    A.ok(drawn.length === 2 && drawn[0].includes('THE PROVIDER REFUSED IT') && drawn[1].includes('● SIGNED IN · UNVERIFIED') && !drawn[1].includes('ADDS NO USAGE'), 'repair: the page never says the working sign-in adds no usage');
    rs.check(rows[1].account, 'ok');
    rows = await rs.rows();
    A.eq(rows.map(r => r.state), ['rejected', 'verified'], 'repair: the provider confirms the new sign-in');
    const third = await rs.add(jwt('ann'));
    A.eq([third.status, third.body.code, third.body.duplicateOf], [409, 'account_duplicate', 'account 2'], 'repair: the account is held again, so a third sign-in to it is refused, naming the entry that holds it');
    A.eq(rs.folders().length, 1, 'repair: and nothing more is stored');
    rs.check('', 'ok');   // the first sign-in comes back: the second is now the copy, and says so
    rows = await rs.rows();
    A.eq(rows.map(r => [r.state, r.duplicateOf]), [['verified', ''], ['duplicate', 'account 1']], 'repair: when the refused entry comes back, the later one is named its copy');
    drawn = rs.page(rows);
    A.ok(drawn[1].includes('SAME ACCOUNT AS ACCOUNT 1'), 'repair: and the page says which row it copies');
  } finally { rs.done(); }

  A.report('signin-accounts.invariant.test');
})().catch(e => { console.error(e); process.exitCode = 1; });
