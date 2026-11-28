/* sidecar/signin-accounts.js — THE ACCOUNT STATE MACHINE for every provider sign-in (ChatGPT, Grok, Kimi, Claude Code).

   GitHub #193 (reproduced on v0.15.4): a ChatGPT sign-in read "SIGNED IN · UNVERIFIED" for as long as no page asked the
   provider, the same account could be stored twice (as the first sign-in and as an extra), and removing the copy made
   the page draw no account at all. Three surfaces each kept half of the truth: the token stores (who is signed in),
   provider-readiness.js (what the provider confirmed, per exact token) and the page (which rows to draw, and a
   same-email guess). This module is the one place that says what an account IS, from facts the station holds. It
   keeps no state, reads no clock, no file and no network: index.js hands it the facts and stores the outcome.

   ONE ACCOUNT, ONE STATE (state(), first match wins):
     signed-out   no token is stored for it
     expired      the provider refused to renew it (the stored dead marker): sign in again
     rejected     the provider answered this exact token with an auth refusal
     duplicate    signed in, and an EARLIER entry of the same provider HOLDS the same account: it adds no usage
     verified     the provider confirmed this exact token
     unverified   signed in, and the provider has not been asked about this exact token yet (or could not be reached)

   WHO AN ACCOUNT IS (identity()): never the folder id, never the row number.
     ChatGPT      the token's own claims: the ChatGPT account (workspace) AND the user in it. One person in two
                  workspaces is two identities (each has its own limits); the same pair twice is one.
     Grok, Kimi   the token's subject claim when the access token is a readable JWT
     Claude Code  the email its CLI reports for that sign-in
     Gemini       the Google address userinfo reported at sign-in (the access token is opaque)
     '' = unknown. An unknown identity is never called a duplicate of anything: no guess.

   WHO HOLDS AN ACCOUNT (holds()): an entry that is signed in, not expired, and not refused by the provider. A refused
   entry is out of every run's account chain (index.js accountLive), so it holds nothing: signing in to its account again
   is the repair, not a copy (0.15.5 hunt: ADD ACCOUNT refused that sign-in as a duplicate of the dead row; v0.15.4
   stored it and ran on it), and the entry that then runs is never called a copy of the refused one.

   THE RULES index.js keeps with it (test/signin-accounts.invariant.test.js walks them at random):
     R1  admit(): a sign-in that would ADD an account another entry holds is refused, and nothing is stored. A sign-in
         that replaces an entry's own account is always admitted, and so is one to an account only a refused or expired
         entry is signed in to.
     R2  removing or signing out one entry changes that entry only: every other entry keeps its token, its identity and
         its place. States are derived, so a copy whose original left becomes verified or unverified on its own.
     R3  'verified' is only ever said of the exact token the provider confirmed. A renewed token starts unverified and
         the station asks again by itself (index.js verifyAccountSoon): it does not wait for a page.
     R4  every entry that is signed in, expired or an extra has exactly one row (rows()): the first sign-in's row does
         not depend on an extra existing.

   project(provider, entries) -> [{ account, index, label, state, duplicateOf, signedIn }]
     entries: [{ account ('' = the first sign-in), hasToken, dead, identity, evidence: 'verified'|'rejected'|'unverified' }]
   admit(provider, entries, identity, replacing) -> { ok: true } | { ok: false, duplicateOf: index, label }
   rows(projected) -> the entries the page draws, in order
   identity(provider, source) -> string           source: a token envelope, or { email } for Claude Code */
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.SK = root.SK || {}; root.SK.signinAccounts = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const STATES = ['signed-out', 'expired', 'rejected', 'duplicate', 'verified', 'unverified'];
  const SIGNED_IN = ['rejected', 'duplicate', 'verified', 'unverified'];

  // a JWT's claims, {} for anything else (an opaque token names nobody)
  function claims(token) {
    const parts = String(token || '').split('.');
    if (parts.length !== 3 || !parts[1]) return {};
    let text = '';
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    try { text = (typeof Buffer !== 'undefined') ? Buffer.from(b64, 'base64').toString('utf8') : decodeURIComponent(escape(atob(b64))); }
    catch (_) { return {}; }   // not base64: an opaque token
    let c = null;
    try { c = JSON.parse(text); } catch (_) { return {}; }   // not JSON: an opaque token
    return (c && typeof c === 'object') ? c : {};
  }
  const low = v => String(v == null ? '' : v).trim().toLowerCase();

  function identity(provider, source) {
    const s = source || {};
    if (provider === 'claude-cli') { const email = low(s.email); return email ? 'claude-cli|' + email : ''; }
    // a Google sign-in's access token is opaque: the address Google's userinfo gave at sign-in (google-oauth.js)
    if (provider === 'gemini-oauth') { const email = low(s.email); return email ? 'gemini-oauth|' + email : ''; }
    const c = claims(s.id_token || s.access_token);
    if (provider === 'codex') {
      const auth = c['https://api.openai.com/auth'] || {}, profile = c['https://api.openai.com/profile'] || {};
      const user = low(auth.chatgpt_user_id || auth.user_id || c.sub || c.email || profile.email);
      return user ? 'codex|' + low(auth.chatgpt_account_id) + '|' + user : '';
    }
    const who = low(c.sub || c.user_id || c.email);
    return who ? provider + '|' + who : '';
  }

  function state(entry, earlierSameAccount) {
    const e = entry || {};
    if (e.dead) return 'expired';
    if (!e.hasToken) return 'signed-out';
    if (e.evidence === 'rejected') return 'rejected';
    if (earlierSameAccount) return 'duplicate';
    return e.evidence === 'verified' ? 'verified' : 'unverified';
  }
  const live = e => !!(e && e.hasToken && !e.dead);
  // holds its account: signed in, not expired, and not refused by the provider (a refused entry runs nothing)
  const holds = e => live(e) && e.evidence !== 'rejected';

  function project(provider, entries) {
    const list = Array.isArray(entries) ? entries : [];
    return list.map((e, i) => {
      let dup = -1;
      if (live(e) && e.identity) for (let j = 0; j < i; j++) if (holds(list[j]) && list[j].identity === e.identity) { dup = j; break; }
      const s = state(e, dup >= 0);
      return { account: String((e && e.account) || ''), index: i, label: 'account ' + (i + 1), state: s,
        duplicateOf: s === 'duplicate' ? dup : -1, signedIn: SIGNED_IN.indexOf(s) >= 0 };
    });
  }

  // R1. `replacing`: the entry this sign-in is FOR ('' the first sign-in, an extra's id), or null for a new account.
  function admit(provider, entries, id, replacing) {
    if (!id) return { ok: true };
    const list = Array.isArray(entries) ? entries : [];
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (replacing != null && String((e && e.account) || '') === String(replacing)) continue;
      if (holds(e) && e.identity === id) return { ok: false, duplicateOf: i, label: 'account ' + (i + 1) };
    }
    return { ok: true };
  }

  // R4. With nothing signed in and no extra there is no account yet: the card's own SIGN IN is the door.
  function rows(projected) {
    const list = Array.isArray(projected) ? projected : [];
    if (list.length <= 1 && !(list[0] && (list[0].signedIn || list[0].state === 'expired'))) return [];
    return list.slice();
  }

  return { STATES, identity, state, project, admit, rows, claims };
});
