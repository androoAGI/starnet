/* sidecar/cli-payer.js — WHO PAYS A CLAUDE CODE CALL, BEFORE IT IS MADE (support 11-21, "station useless").

   Claude Code is one route with two payers (billing-class.js perCallRoute): a claude.ai subscription sign-in bills nothing
   per call, an API key bills the CLI's reported cost. The payer is known for certain only per call (the init line's
   apiKeySource), so before any call the route classes as 'metered', the strictest. That made every Claude Code run on a
   SUBSCRIPTION wait on the dollar limits: after a crash left an unsettled receipt and the day's recorded spend passed the
   shipped $25 rail, a Commander on a Claude plan could not send one request, though none of it bills per call.

   The CLI answers who it is signed in as for free (`claude auth status`, a local check: no model call). This module keeps
   that answer for a short while and tells the governor (billing-class.js makeGovernor classOfProvider) when a Claude Code
   route is, right now, a subscription:
     - signed in, with the claude.ai method, a plan named (subscriptionType), and no ANTHROPIC_API_KEY the CLI would see
       (a key in its environment is what it bills) -> 'subscription': no dollar limit holds the call;
     - anything else (an API key, a console sign-in, another API provider, no answer, a probe that failed, an answer older
       than ttlMs) -> the route's own class, unchanged. Unknown is never a sign-in.
   A call that bills per call after all (noteCall(false): a key the CLI used) drops the verdict at once, so the next
   admission is metered again without waiting for the answer to age out.

   ONE ANSWER PER SIGN-IN (release audit 11-28). Claude Code can hold several sign-ins (provider-accounts.js: the CLI's own
   default one, and extra accounts a run rotates to when one hits its usage limit). There was ONE answer, the default
   sign-in's, read for whichever account made the call: a subscription default sent a keyed second account's call past the
   daily limit, and a signed-out default held a second account that is on a plan. Every answer here now belongs to one
   account ('' = the CLI's default sign-in, else the extra account's id): it is asked of that account, kept for that account
   and dropped for that account only. An admission names the account that will make its call; when it cannot, it names every
   account that could, and the route is a subscription only when each of them is one right now.

   makeCliPayer({ probe(account) -> Promise<status>, now() -> ms (required: no clock = never fresh), ttlMs? }) ->
     refresh(account)              re-asks that account when its answer is stale; resolves the verdict, never throws
     known(account)                true while that account has a fresh answer of its own, whichever way it went
     subscriptionNow(account)      true only on that account's own fresh subscription answer
     classFor(cls, profile, accounts)   the class admission uses: 'subscription' for a metered per-call route when the account
                                   that will make the call (or EVERY account in a list of those that could) is on a fresh
                                   subscription answer. No account named = the default sign-in; an empty list = no one: metered
     noteCall(subscription, account)   what a real call on that account reported: false = billed per call (drops its answer);
                                   true = billed nothing per call, which keeps its subscription answer fresh (a call's own init
                                   line is newer proof than the probe). It never turns another answer into a subscription,
                                   and never touches another account's.
     verdictOf(status)             the rule above, pure */
'use strict';

const DEFAULT_TTL_MS = 5 * 60 * 1000;

function verdictOf(st) {
  if (!st || st.loggedIn !== true || st.keyed === true) return false;
  if (String(st.authMethod || '') !== 'claude.ai') return false;
  if (!(typeof st.subscription === 'string' && st.subscription.trim())) return false;
  if (st.apiProvider != null && String(st.apiProvider) !== 'firstParty') return false;
  return true;
}

const { perCallRoute } = require('./billing-class.js');   // the one rule for which route has two payers

function makeCliPayer(opts) {
  opts = opts || {};
  const probe = typeof opts.probe === 'function' ? opts.probe : null;
  const now = typeof opts.now === 'function' ? opts.now : null;   // injected clock; without one nothing is ever fresh (metered)
  const ttlMs = Number(opts.ttlMs) > 0 ? Number(opts.ttlMs) : DEFAULT_TTL_MS;
  const answers = new Map();   // account ('' = the CLI's default sign-in) -> { verdict, at, asked, pending }: never shared
  const keyOf = account => String(account == null ? '' : account);
  function answerOf(account) {
    const key = keyOf(account);
    let a = answers.get(key);
    if (!a) { a = { verdict: false, at: 0, asked: false, pending: null }; answers.set(key, a); }
    return a;
  }

  function fresh(a) { return !!now && a.asked && now() - a.at < ttlMs; }
  function known(account) { const a = answers.get(keyOf(account)); return !!a && fresh(a); }
  function subscriptionNow(account) { const a = answers.get(keyOf(account)); return !!a && fresh(a) && a.verdict === true; }
  function refresh(account) {
    const key = keyOf(account), a = answerOf(key);
    if (fresh(a)) return Promise.resolve(a.verdict);
    if (a.pending) return a.pending;
    if (!probe || !now) return Promise.resolve(false);
    a.pending = Promise.resolve()
      .then(() => probe(key))
      .then(st => verdictOf(st), () => false)
      .then(v => { a.verdict = v; a.at = now(); a.asked = true; a.pending = null; return v; });
    return a.pending;
  }
  function classFor(cls, profile, accounts) {
    if (!(cls === 'metered' && perCallRoute(profile))) return cls;
    const who = Array.isArray(accounts) ? accounts : [accounts];
    return (who.length > 0 && who.every(account => subscriptionNow(account))) ? 'subscription' : cls;
  }
  function noteCall(subscription, account) {
    const a = answerOf(account);
    if (subscription === false) { a.verdict = false; a.at = now ? now() : 0; a.asked = true; }
    // A RUN LONGER THAN THE ANSWER (integration audit 11-24): the run asks once, at its start, and the governor is asked
    // before every call. Past ttlMs the answer read as unknown, so the same plan run was held by the dollar limits from
    // its sixth minute on. A call that just billed nothing per call renews a subscription answer; nothing else does.
    else if (subscription === true && now && a.asked && a.verdict === true) a.at = now();
  }
  return { refresh, known, subscriptionNow, classFor, noteCall, verdictOf };
}

module.exports = { makeCliPayer, verdictOf, DEFAULT_TTL_MS };
