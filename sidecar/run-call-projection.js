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
     cost engine (catalog in/out rates; on StarNet credit the catalog already carries the margin) — and, where that call
     sent nothing the cache can now hold, never less than what it cost (a steady loop sends a prompt at least that long).

   NEVER A STOP ON A GUESS ABOUT THE CACHE (12-24: every rested chat and every schedule whose first call cost more than
   half its limit was stopped after ONE call with half the money gone; the second call would have cost a tenth). What a
   call pays in full or writes is what the next one reads back at a fraction, so the text a run has already sent counts at
   the full price only when that is MEASURED: a later call, sent minutes after it, that had the chance to read it back and
   did not (noteCall `kept`). Until such a call is booked, all of it may be in the cache. After a first call that read
   nothing (`guess`) only what is sure counts: the text added since then, and the old text at the read price the catalog
   publishes, or at nothing where none is published.

   THE CACHED RATE IS THE ONE THE ROUTE BILLED. The StarNet credit and OpenRouter catalogs publish an input and an output
   price but no cache-read price, so the cost engine prices a cached token there at the full input rate (it books the
   provider's reported cost, so bookings are right; only a projection would be cache-blind and stop a 90%-cached run
   long before its cap). The rate is learned instead from the run's last main call that read the cache: what it cost,
   less its fresh input and its output at catalog prices, over its cached tokens at the full rate (0..1). Only a call that
   read two thirds of its prompt teaches it: in one that wrote more, the write premium would pass for a dear read. With no
   such call yet, the cost engine's own rate stands.

   0 = no projection: nothing booked yet (THE FIRST CALL IS NEVER REFUSED ON A MEASURE, the sign-in rule's 0.15.5
   lesson), or nothing could price it. What it cannot know: how long the answer will be, or a cache the provider drops
   (a miss bills the whole prompt as fresh input — the call this was written for was one).

   ONE MISS IT CAN SEE COMING: a prompt cache lives about five minutes. When the last main call was booked that long ago
   (a tool that timed out, a long wait), the cache has most likely expired and the next call is priced as fresh input
   (cached share 0). Calls closer together keep the measured share, so a normal cached run is never stopped early.
   Pure: the caller hands the times in (its injected clock), no I/O. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (root.SK = root.SK || {}).runCallProjection = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function num(v) { const n = Number(v); return isFinite(n) && n > 0 ? n : 0; }
  const CACHE_LIKELY_EXPIRED_MS = 5 * 60 * 1000;

  /* One booked main call's shape -> the state the next projection reads. c = a cost.reconcile() result. */
  function noteCall(state, c, atMs) {
    const s = state || freshState();
    if (!c) return s;
    const usd = num(c.usd);
    const tokensIn = num(c.tokensIn), tokensOut = num(c.tokensOut);
    if (!(usd > 0) && !(tokensIn + tokensOut > 0)) return s;   // an attempt that billed nothing teaches nothing
    const cached = Math.min(tokensIn, num(c.cachedTokens)), wrote = Math.min(tokensIn - cached, num(c.cacheWriteTokens));
    // could this call read back what the run's last one sent? Not the first, not after the cache's life, not a rewritten (shorter) history
    const measured = s.lastIn > 0 && tokensIn >= s.lastIn && !cacheLikelyExpired(s, atMs);
    // the tokens of THIS prompt the next call can read: what was read and written, or the part of it the vendor gave back last time
    s.kept = measured ? Math.min(tokensIn, Math.max(cached + wrote, tokensIn * Math.min(1, cached / s.lastIn))) : (tokensIn || Infinity);
    s.guess = !measured && !(cached > 0);
    s.calls += 1;
    s.lastCallUsd = usd;
    // its price is a floor for the next call only when next to nothing it paid for can come back from the cache
    s.floorUsd = (!(wrote > 0) && s.kept - cached <= tokensIn / 10) ? usd : 0;
    s.lastIn = tokensIn;
    s.cacheShare = tokensIn > 0 ? cached / tokensIn : 0;
    if (tokensOut > s.longestOut) s.longestOut = tokensOut;
    if (usd > 0 && cached > 0 && cached * 3 >= tokensIn * 2) s.cacheSample = { tokensIn, cached, tokensOut, usd };   // what reading the cache really cost
    s.lastCallAt = num(atMs);   // 0 = no clock: the expiry rule stays off
    return s;
  }
  function freshState() { return { calls: 0, lastCallUsd: 0, floorUsd: 0, lastIn: 0, kept: 0, guess: false, cacheShare: 0, longestOut: 0, lastCallAt: 0, cacheSample: null, reportedIn: 0, rulerAtCall: 0 }; }

  // has the prompt cache most likely expired since the last main call? (both times from the caller's clock; unknown = no)
  function cacheLikelyExpired(s, nowMs) {
    const at = num(s && s.lastCallAt), now = num(nowMs);
    return at > 0 && now > 0 && now - at >= CACHE_LIKELY_EXPIRED_MS;
  }
  /* the cached-token rate the route billed, as a fraction of the full input rate (0..1), from the run's last call that read
     the cache; null = nothing to learn from (no such call, or nothing priced it). price(usage) -> dollars, catalog rates. */
  function learnedCacheRate(sample, price) {
    if (!sample) return null;
    const freshIn = price({ prompt_tokens: sample.tokensIn });
    const perToken = sample.tokensIn > 0 ? freshIn / sample.tokensIn : 0;
    if (!(perToken > 0)) return null;
    const out = sample.tokensOut > 0 ? price({ completion_tokens: sample.tokensOut }) : 0;
    const cachedUsd = sample.usd - (sample.tokensIn - sample.cached) * perToken - out;
    return Math.min(1, Math.max(0, cachedUsd / (sample.cached * perToken)));
  }
  /* o = { state, promptTokens, model, estimate(usage, model) -> { usd }, nowMs?, failNote? } -> dollars (0 = no projection). */
  function projectUsd(o) {
    const s = o && o.state;
    if (!s || !(s.calls > 0)) return 0;
    const prompt = Math.ceil(num(o.promptTokens));
    const expired = cacheLikelyExpired(s, o.nowMs);
    let est = 0;
    if (prompt > 0 && typeof o.estimate === 'function') {
      const share = expired ? 0 : Math.min(1, Math.max(0, Number(s.cacheShare) || 0, (Number(s.kept) || 0) / prompt));
      const longest = (s.guess && !expired) ? 0 : Math.ceil(num(s.longestOut));
      try {
        const price = usage => { const r = o.estimate(usage, o.model); return num(r && r.usd); };
        const fresh = price({ prompt_tokens: prompt });   // the whole prompt at the full input rate (keeps any long-prompt tier)
        let rate = share > 0 ? learnedCacheRate(s.cacheSample, price) : null;
        // no read price learned and none published: what the old text costs is unknown, and an unknown never stops a run
        if (rate == null && share > 0 && !(price({ prompt_tokens: prompt, prompt_tokens_details: { cached_tokens: prompt } }) < fresh)) rate = 0;
        if (rate != null) {
          est = fresh * (1 - share) + fresh * share * rate + (longest > 0 ? price({ completion_tokens: longest }) : 0);
        } else {
          est = price({ prompt_tokens: prompt, completion_tokens: longest, prompt_tokens_details: { cached_tokens: Math.floor(prompt * share) } });
        }
      } catch (e) { est = 0; if (typeof o.failNote === 'function') o.failNote('loop.budget.runProjection', e); }   // the floor below still stands
    }
    return Math.max(est, num(expired ? s.lastCallUsd : s.floorUsd));
  }

  /* ONE RUN'S PROJECTION, as loop.js wires it (kept here so the loop grows by a call, not a block).
     o = { now() -> ms (0 = no clock: the expiry rule is off), family() -> runs sharing the PER RUN cap, failNote? }.
     note(c) books a MAIN call; wouldStop asks before the next one. A run with workers (family > 1) is left to its spend
     pool (run-spend-pool.js admits, reserves and holds the family's calls); the run's first call is never stopped
     (nothing booked: the projection reads 0).
     THE PROMPT IS ANCHORED TO THE PROVIDER'S OWN COUNT. The local ruler is an estimate (characters, images, tool schemas
     it never sees): the next prompt is the last main call's reported input plus what the ruler says the conversation grew
     since that call was asked. With no reported count (or no ruler reading taken for that call) the ruler stands alone,
     and with no ruler at all the reported count does. */
  function forRun(o) {
    const opt = o || {}, state = freshState();
    let askedRuler = 0;   // the ruler reading taken when the call about to be booked was asked
    const fail = (tag, e) => { if (typeof opt.failNote === 'function') opt.failNote(tag, e); };
    const now = () => { try { return typeof opt.now === 'function' ? num(opt.now()) : 0; } catch (e) { fail('loop.budget.projectionNow', e); return 0; } };
    const family = () => { try { return typeof opt.family === 'function' ? (Number(opt.family()) || 1) : 1; } catch (e) { fail('loop.budget.family', e); return 1; } };
    return {
      state,
      note(c) {
        const before = state.calls;
        noteCall(state, c, now());
        if (state.calls > before) { state.reportedIn = num(c && c.tokensIn); state.rulerAtCall = askedRuler; }
        askedRuler = 0;
      },
      // q = { spentUsd, capUsd, promptTokens() -> n, model, estimate }: true when the next MAIN call would take a lone run past its cap
      wouldStop(q) {
        let ruler = 0;
        try { ruler = num(q.promptTokens()); } catch (e) { fail('loop.budget.runProjection', e); }
        askedRuler = ruler;
        if (!(num(q.spentUsd) > 0) || !(Number(q.capUsd) < Infinity) || family() >= 2) return false;
        const prompt = (state.reportedIn > 0 && state.rulerAtCall > 0) ? state.reportedIn + Math.max(0, ruler - state.rulerAtCall) : (ruler || state.reportedIn);
        const next = projectUsd({ state, promptTokens: prompt, model: q.model, estimate: q.estimate, nowMs: now(), failNote: opt.failNote });
        return next > 0 && num(q.spentUsd) + next > Number(q.capUsd);
      }
    };
  }

  return { freshState, noteCall, projectUsd, forRun, cacheLikelyExpired, learnedCacheRate, CACHE_LIKELY_EXPIRED_MS };
});
