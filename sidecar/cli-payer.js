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

   makeCliPayer({ probe() -> Promise<status>, now() -> ms (required: no clock = never fresh), ttlMs? }) ->
     refresh()                     re-asks when the answer is stale; resolves the verdict, never throws
     subscriptionNow()             true only on a fresh subscription answer
     classFor(cls, profile)        the class admission uses: 'subscription' for a metered per-call route on a fresh subscription
     noteCall(subscription)        what a real call reported: false = billed per call (drops the answer); true = billed nothing
                                   per call, which keeps a subscription answer fresh (a call's own init line is newer
                                   proof than the probe). It never turns another answer into a subscription.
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
  let verdict = false, at = 0, asked = false, pending = null;

  function fresh() { return !!now && asked && now() - at < ttlMs; }
  function subscriptionNow() { return fresh() && verdict === true; }
  function refresh() {
    if (fresh()) return Promise.resolve(verdict);
    if (pending) return pending;
    if (!probe || !now) return Promise.resolve(false);
    pending = Promise.resolve()
      .then(() => probe())
      .then(st => verdictOf(st), () => false)
      .then(v => { verdict = v; at = now(); asked = true; pending = null; return v; });
    return pending;
  }
  function classFor(cls, profile) {
    return (cls === 'metered' && perCallRoute(profile) && subscriptionNow()) ? 'subscription' : cls;
  }
  function noteCall(subscription) {
    if (subscription === false) { verdict = false; at = now ? now() : 0; asked = true; }
    // A RUN LONGER THAN THE ANSWER (integration audit 11-24): the run asks once, at its start, and the governor is asked
    // before every call. Past ttlMs the answer read as unknown, so the same plan run was held by the dollar limits from
    // its sixth minute on. A call that just billed nothing per call renews a subscription answer; nothing else does.
    else if (subscription === true && now && asked && verdict === true) at = now();
  }
  return { refresh, subscriptionNow, classFor, noteCall, verdictOf };
}

module.exports = { makeCliPayer, verdictOf, DEFAULT_TTL_MS };
