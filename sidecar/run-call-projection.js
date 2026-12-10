'use strict';
/* WHAT THE NEXT MAIN CALL OF A RUN WILL REALISTICALLY COST, before it goes out (support 12-10: a routine with a $2.00
   PER RUN cap was let through at $1.53 and its next call cost $0.66, ending at $2.19 — the per-run $ check ran only
   BETWEEN calls).

   NOT the worst case. loop.js callBoundUsd prices the most output a call CAN bill (the output ceiling, or the whole
   window): on GPT-5.5 or Opus that term alone is $1.60–$3.84 per call, so stopping a $2.00 run on it would end the run
   after its first turn. That bound stays where it belongs (the spend pool's in-flight reservation, the soft caps).
   This is the per-run stop's measure, modelled on loop.js nextSubscriptionTokens (the sign-in token ceiling's):

     the prompt this boundary sends (the local ruler, the run-start estimate as its floor), its cached share as the
     run's last main call read it, plus the longest answer a main call of this run gave — priced through the run's own
     cost engine (catalog in/out/cache-read rates; on StarNet credit the catalog already carries the margin) — and never
     less than what the last main call cost (a steady loop sends a prompt at least that long).

   0 = no projection: nothing booked yet (THE FIRST CALL IS NEVER REFUSED ON A MEASURE, the sign-in rule's 0.15.5
   lesson), or nothing could price it. What it cannot know: how long the answer will be, or a cache the provider drops
   (a miss bills the whole prompt as fresh input — the call this was written for was one). Pure: no clock, no I/O. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (root.SK = root.SK || {}).runCallProjection = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function num(v) { const n = Number(v); return isFinite(n) && n > 0 ? n : 0; }

  /* One booked main call's shape -> the state the next projection reads. c = a cost.reconcile() result. */
  function noteCall(state, c) {
    const s = state || freshState();
    if (!c) return s;
    const usd = num(c.usd);
    const tokensIn = num(c.tokensIn), tokensOut = num(c.tokensOut);
    if (!(usd > 0) && !(tokensIn + tokensOut > 0)) return s;   // an attempt that billed nothing teaches nothing
    s.calls += 1;
    s.lastCallUsd = usd;
    s.cacheShare = tokensIn > 0 ? Math.min(1, Math.max(0, num(c.cachedTokens) / tokensIn)) : 0;
    if (tokensOut > s.longestOut) s.longestOut = tokensOut;
    return s;
  }
  function freshState() { return { calls: 0, lastCallUsd: 0, cacheShare: 0, longestOut: 0 }; }

  /* o = { state, promptTokens, model, estimate(usage, model) -> { usd }, failNote? } -> dollars (0 = no projection). */
  function projectUsd(o) {
    const s = o && o.state;
    if (!s || !(s.calls > 0)) return 0;
    const prompt = Math.ceil(num(o.promptTokens));
    let est = 0;
    if (prompt > 0 && typeof o.estimate === 'function') {
      const share = Math.min(1, Math.max(0, Number(s.cacheShare) || 0));
      const usage = { prompt_tokens: prompt, completion_tokens: Math.ceil(num(s.longestOut)), prompt_tokens_details: { cached_tokens: Math.floor(prompt * share) } };
      try { const r = o.estimate(usage, o.model); est = num(r && r.usd); }
      catch (e) { est = 0; if (typeof o.failNote === 'function') o.failNote('loop.budget.runProjection', e); }   // the floor below still stands
    }
    return Math.max(est, num(s.lastCallUsd));
  }

  return { freshState, noteCall, projectUsd };
});
