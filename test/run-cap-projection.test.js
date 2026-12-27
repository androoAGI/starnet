/* node test/run-cap-projection.test.js — the PER RUN $ cap stops BEFORE a main call projected to pass it (support 12-10:
   a routine with a $2.00 PER RUN cap was let through at $1.53 and its next call cost $0.66, ending at $2.19; the per-run
   check ran only between calls). The projection is REALISTIC (sidecar/run-call-projection.js: the prompt at the last
   call's cached share + the longest answer so far, floored by the last call's cost), never the worst-case max-output
   bound (loop.js callBoundUsd: $1.60–$3.84 a call on GPT-5.5 / Opus, which would end a $2.00 run after one turn), and
   never refuses a run's first call. */
'use strict';
const assert = require('node:assert/strict');
const { runAgentLoop } = require('../sidecar/loop.js');
const { makeCostEngine } = require('../sidecar/cost.js');
const P = require('../sidecar/run-call-projection.js');

// StarNet-credit GPT-5.5 as the catalog serves it (margin included): $7.50/M in, $0.75/M cached read, $45/M out
const PRICE = { in: 7.5, out: 45, cache: { read: 0.1, write: 1 } };
const costEngine = () => makeCostEngine({ priceOf: () => PRICE });
const noopTool = [{ type: 'function', function: { name: 'noop', parameters: { type: 'object', properties: {} } } }];

/* a metered provider: every call asks for one more tool call and reports the dollars the proxy debited (usage.cost),
   as the StarNet proxy does. calls[i] = { usd, in, out, cached } per call; the last repeats. */
function meteredProvider(calls, { outputLimit = 128000, contextLimit = 400000 } = {}) {
  const p = { n: 0, priceOf: () => PRICE, outputLimit: () => outputLimit, contextLimit: () => contextLimit };
  p.stream = async function* () {
    const c = calls[Math.min(p.n, calls.length - 1)]; p.n++;
    yield { type: 'tool_start', index: 0, id: 'c' + p.n, name: 'noop' };
    yield { type: 'tool_args', index: 0, chunk: '{}' };
    yield { type: 'usage', usage: { prompt_tokens: c.in, completion_tokens: c.out, total_tokens: c.in + c.out, cost: c.usd, prompt_tokens_details: { cached_tokens: c.cached || 0 } } };
    yield { type: 'done', finishReason: 'tool_calls' };
  };
  return p;
}
async function runLoop(p, limits) {
  const evs = [];
  const res = await runAgentLoop({
    messages: [{ role: 'user', content: 'x' }], provider: p, emit: (name, payload) => evs.push({ name, payload }),
    cost: costEngine(), dispatch: async () => ({ ok: true, content: 'ok' }), tools: noopTool,
    model: 'gpt-5.5', agentId: 'a', runId: 'r1',
    limits: Object.assign({ maxCostUsd: Infinity, grace: false, maxIters: 20 }, limits), clock: { now: () => 0 }, sleep: async () => {}, random: () => 0.5
  });
  const spent = evs.filter(e => e.name === 'agent.cost').reduce((s, e) => s + (e.payload.usd || 0), 0);
  return { res, spent, calls: p.n, end: (evs.find(e => e.name === 'agent.run.end') || {}).payload || {} };
}

(async () => {
  // ── the measure itself (pure) ──
  {
    const est = makeCostEngine({ priceOf: () => PRICE }).estimate;
    const s = P.freshState();
    assert.equal(P.projectUsd({ state: s, promptTokens: 80000, model: 'm', estimate: est }), 0, 'nothing booked: no projection (the first call is never refused)');
    P.noteCall(s, { usd: 0.10, tokensIn: 40000, tokensOut: 300, cachedTokens: 30000 });
    // billed exactly at catalog rates: 10,500 x 7.5 + 31,500 x 0.75 + 800 x 45 = $0.138375
    P.noteCall(s, { usd: 0.138375, tokensIn: 42000, tokensOut: 800, cachedTokens: 31500 });
    assert.equal(s.calls, 2); assert.equal(s.longestOut, 800, 'the longest answer of the run is kept');
    assert.equal(s.cacheShare, 0.75, 'the cached share is the LAST call\'s');
    // 60,000 prompt at 75% cached: 15,000 x 7.5 + 45,000 x 0.75 = 112,500 + 33,750 = $0.14625; + 800 x 45/M = $0.036
    const v = P.projectUsd({ state: s, promptTokens: 60000, model: 'm', estimate: est });
    assert.ok(Math.abs(v - 0.18225) < 1e-9, 'prompt at the cached share + the longest answer, priced by the catalog: ' + v);
    assert.equal(P.projectUsd({ state: s, promptTokens: 1000, model: 'm', estimate: est }), 0.138375, 'never below what the last call cost');
    assert.equal(P.projectUsd({ state: s, promptTokens: 1000, model: 'm', estimate: () => { throw new Error('x'); }, failNote: () => {} }), 0.138375, 'an estimator that throws leaves the floor');
    P.noteCall(s, { usd: 0, tokensIn: 0, tokensOut: 0 });
    assert.equal(s.calls, 2, 'an attempt that billed nothing teaches nothing');
  }

  // ── a catalog with NO cache price (StarNet credit, OpenRouter): the rate the route billed is learned, never cache-blind ──
  {
    const blind = makeCostEngine({ priceOf: () => ({ in: 7.5, out: 45 }) }).estimate;   // no cache block: cached = full input rate
    const s = P.freshState();
    P.noteCall(s, { usd: 0.138375, tokensIn: 42000, tokensOut: 800, cachedTokens: 31500 });   // the route billed its reads at 0.10x
    assert.ok(Math.abs(P.learnedCacheRate(s.cacheSample, u => blind(u, 'm').usd) - 0.1) < 1e-9, 'the billed read rate is learned: 0.10x');
    const v = P.projectUsd({ state: s, promptTokens: 60000, model: 'm', estimate: blind });
    assert.ok(Math.abs(v - 0.18225) < 1e-9, 'priced at the learned 0.10x, not the cache-blind $0.486: ' + v);
    const miss = P.freshState();
    P.noteCall(miss, { usd: 0.351, tokensIn: 42000, tokensOut: 800, cachedTokens: 0 });   // no cache read yet: nothing to learn
    assert.equal(miss.cacheSample, null, 'a call that read no cache teaches no rate');
  }

  // ── a cache that most likely expired (5+ minutes since the last main call) is priced as fresh input ──
  {
    const est = makeCostEngine({ priceOf: () => PRICE }).estimate;
    const s = P.freshState();
    P.noteCall(s, { usd: 0.066, tokensIn: 40000, tokensOut: 200, cachedTokens: 36000 }, 1000000);   // billed at catalog rates
    const warm = P.projectUsd({ state: s, promptTokens: 40000, model: 'm', estimate: est, nowMs: 1000000 + 4 * 60000 });
    const cold = P.projectUsd({ state: s, promptTokens: 40000, model: 'm', estimate: est, nowMs: 1000000 + 5 * 60000 });
    assert.ok(Math.abs(warm - (4000 * 7.5 + 36000 * 0.75 + 200 * 45) / 1e6) < 1e-9, '4 minutes on: the measured 90% cached share stands: ' + warm);
    assert.ok(Math.abs(cold - (40000 * 7.5 + 200 * 45) / 1e6) < 1e-9, '5 minutes on: the cache most likely expired, the whole prompt is fresh: ' + cold);
    assert.equal(P.projectUsd({ state: s, promptTokens: 40000, model: 'm', estimate: est }), warm, 'no clock: the rule stays off');
  }

  // ── a run that would pass its cap stops BEFORE the call, never after ──
  {
    // steady $0.45 calls under a $2.00 cap: the old between-calls check let the 5th go out and ended at $2.25
    const call = { usd: 0.45, in: 20000, out: 400, cached: 0 };
    const r = await runLoop(meteredProvider([call]), { maxCostUsd: 2 });
    assert.equal(r.res.reason, 'budget', 'the run ends on the spend cap');
    assert.equal(r.calls, 4, 'four calls went out; the fifth was projected past the cap and never sent');
    assert.ok(r.spent <= 2 + 1e-9, 'the run never passed its $2.00 cap: spent $' + r.spent.toFixed(2));
    assert.equal(r.end.budgetScope, 'run'); assert.equal(r.end.budgetCapUsd, 2);
    assert.equal(r.end.budgetProjected, true, 'the stop says "stopped before", never "hit"');
  }

  // ── the first call is never refused on a measure ──
  {
    const r = await runLoop(meteredProvider([{ usd: 0.30, in: 20000, out: 400 }]), { maxCostUsd: 0.10 });
    assert.equal(r.calls, 1, 'the first call went out even though it alone cost more than the cap');
    assert.equal(r.res.reason, 'budget');
    assert.notEqual(r.end.budgetProjected, true, 'a cap really reached is a hit, not a projection');
  }

  // ── not the worst case: a model whose max-output bound alone is above the cap still runs turn after turn ──
  {
    // 128,000 output tokens x $45/M = $5.76 a call worst case, against a $2.00 cap; real calls cost $0.05
    const r = await runLoop(meteredProvider([{ usd: 0.05, in: 20000, out: 300, cached: 18000 }]), { maxCostUsd: 2, maxIters: 10 });
    assert.equal(r.res.reason, 'max_iters', 'the run used its turns: the worst-case bound never stopped it');
    assert.equal(r.calls, 10);
  }

  // ── a run with workers is left to its spend pool (run-spend-pool.js decides the family's calls) ──
  {
    const p = meteredProvider([{ usd: 0.45, in: 20000, out: 400 }]);
    const evs = [];
    const res = await runAgentLoop({
      messages: [{ role: 'user', content: 'x' }], provider: p, emit: (n, pl) => evs.push({ n, pl }), cost: costEngine(),
      dispatch: async () => ({ ok: true, content: 'ok' }), tools: noopTool, model: 'gpt-5.5', agentId: 'a', runId: 'lead',
      budget: { check: () => null, family: () => 3 },
      limits: { maxCostUsd: 2, grace: false, maxIters: 20 }, clock: { now: () => 0 }, sleep: async () => {}, random: () => 0.5
    });
    assert.equal(p.n, 5, 'in a family the loop does not project: its own between-calls stop ends it after the fifth call');
    assert.equal(res.reason, 'budget');
  }

  // ── in the loop: a tool that ran past the cache's life (a timeout) makes the next call price as fresh input ──
  {
    // 50,000-token prompts, 90% cached ($0.077 a call billed); a fresh call would bill $0.393. Cap $0.40.
    const call = { usd: 0.077, in: 50000, out: 300, cached: 45000 };
    let t = 0;
    const run = async (toolMs) => {
      const p = meteredProvider([call]); const evs = []; t = 0;
      const res = await runAgentLoop({
        messages: [{ role: 'user', content: 'x' }], approxTokens: 50000, provider: p, emit: (n, pl) => evs.push({ n, pl }), cost: costEngine(),
        dispatch: async () => { t += toolMs; return { ok: true, content: 'ok' }; }, tools: noopTool, model: 'gpt-5.5', agentId: 'a', runId: 'r',
        limits: { maxCostUsd: 0.40, grace: false, maxIters: 3 }, clock: { now: () => 1e6 + t }, sleep: async () => {}, random: () => 0.5
      });
      return { res, calls: p.n, end: (evs.find(e => e.n === 'agent.run.end') || {}).pl || {} };
    };
    const quick = await run(1000);
    assert.equal(quick.calls, 3, 'tools that answer in a second: the cache holds, three cheap calls go out');
    const slow = await run(6 * 60000);
    assert.equal(slow.calls, 1, 'a tool that took 6 minutes: the next call is priced fresh ($0.077 + ~$0.39 > $0.40) and never sent');
    assert.equal(slow.end.budgetProjected, true);
  }

  // ── the prompt is anchored to the provider's own count: a ruler that overcounts never stops a cheap run ──
  {
    const est = (u) => ({ usd: (Number(u.prompt_tokens) || 0) * 0.001 + (Number(u.completion_tokens) || 0) * 0.001 });   // $1 per 1k tokens
    const fr = P.forRun({});
    assert.equal(fr.wouldStop({ spentUsd: 0, capUsd: 1, model: 'm', promptTokens: () => 3000, estimate: est }), false, 'the first call goes out');
    fr.note({ usd: 0.01, tokensIn: 8, tokensOut: 2 });   // the provider counted 8 input tokens where the ruler read 3,000
    assert.equal(fr.state.reportedIn, 8); assert.equal(fr.state.rulerAtCall, 3000);
    assert.equal(fr.wouldStop({ spentUsd: 0.01, capUsd: 1, model: 'm', promptTokens: () => 3200, estimate: est }), false,
      'next prompt = 8 reported + 200 grown ($0.21), not the ruler reading of 3,200 ($3.20)');
    fr.note({ usd: 0.21, tokensIn: 208, tokensOut: 2 });
    assert.equal(fr.wouldStop({ spentUsd: 0.22, capUsd: 1, model: 'm', promptTokens: () => 4200, estimate: est }), true,
      'a real jump still stops it: 208 + 1,000 grown ($1.21) would pass the cap');
    const bare = P.forRun({});
    bare.wouldStop({ spentUsd: 0, capUsd: 1, model: 'm', promptTokens: () => 0, estimate: est });
    bare.note({ usd: 0.01, tokensIn: 8, tokensOut: 2 });
    assert.equal(bare.wouldStop({ spentUsd: 0.01, capUsd: 1, model: 'm', promptTokens: () => 1500, estimate: est }), true,
      'no ruler reading for the booked call: the ruler stands alone ($1.50)');
  }

  // ── what the run has already sent may all be in the cache: no stop on a guess about it (12-24) ──
  {
    // the vendor's cache as it bills: a new part of the prompt is written at 1.25x, a part it saw the call before is read at 0.1x
    const cachingProvider = (steps, { reports, price }) => {
      const p = { n: 0, seen: 0, bills: [], priceOf: () => price, outputLimit: () => 64000, contextLimit: () => 1000000 };
      p.stream = async function* () {
        const size = 100000 + p.n * 500, read = Math.min(p.seen, size), write = size - read; p.seen = size; p.n++;
        const usd = (write * 1.25 + read * 0.1) * 7.5 / 1e6 + 300 * 45 / 1e6; p.bills.push(usd);
        const last = p.n >= steps;
        if (last) yield { type: 'text', delta: 'Done.' };
        else { yield { type: 'tool_start', index: 0, id: 'c' + p.n, name: 'noop' }; yield { type: 'tool_args', index: 0, chunk: '{}' }; yield { type: 'tool_done', index: 0 }; }
        const usage = { prompt_tokens: size, completion_tokens: 300, total_tokens: size + 300, prompt_tokens_details: { cached_tokens: read, cache_creation_tokens: write } };
        if (reports) usage.cost = usd;
        yield { type: 'usage', usage }; yield { type: 'done', finishReason: last ? 'stop' : 'tool_calls' };
      };
      return p;
    };
    const go = async (p, cap) => {
      const evs = [];
      const res = await runAgentLoop({
        messages: [{ role: 'user', content: 'x' }], provider: p, emit: (n, pl) => evs.push({ n, pl }), cost: makeCostEngine({ priceOf: p.priceOf }),
        dispatch: async () => ({ ok: true, content: 'ok' }), tools: noopTool, model: 'm', agentId: 'a', runId: 'r',
        limits: { maxCostUsd: cap, grace: false, maxIters: 20 }, clock: { now: () => 1e6 }, sleep: async () => {}, random: () => 0.5
      });
      return { reason: res.reason, calls: p.n, spent: p.bills.reduce((a, b) => a + b, 0), end: (evs.find(e => e.n === 'agent.run.end') || {}).pl || {} };
    };
    const own = { in: 7.5, out: 45, cache: { read: 0.1, write: 1.25 } }, flat = { in: 7.5, out: 45 };
    const rested = await go(cachingProvider(5, { reports: false, price: own }), 1.6);   // the first call alone is $0.95 of $1.60, the later ones $0.09
    assert.equal(rested.reason, 'done', 'a rested chat whose first call cost over half its limit is answered, not stopped after one call');
    assert.equal(rested.calls, 5); assert.ok(rested.spent < 1.6);
    const credits = await go(cachingProvider(5, { reports: true, price: flat }), 1.6);
    assert.equal(credits.reason, 'done', 'the same on a catalog that publishes no cache price (StarNet credit)');
    const tight = await go(cachingProvider(9, { reports: true, price: flat }), 1.2);
    assert.equal(tight.reason, 'budget'); assert.equal(tight.end.budgetProjected, true, 'once the later calls are known, the one that would pass the limit is still not sent');
    assert.equal(tight.calls, 3); assert.ok(tight.spent < 1.2, 'the limit was never passed: $' + tight.spent.toFixed(3));
  }
  {
    const est = makeCostEngine({ priceOf: () => ({ in: 10, out: 50, cache: { read: 0.1, write: 1.25 } }) }).estimate;
    const ask = (fr, spentUsd, capUsd, ruler) => fr.wouldStop({ spentUsd, capUsd, model: 'm', promptTokens: () => ruler, estimate: est });
    const started = (first, now) => { const fr = P.forRun({ now: now || (() => 1e6) }); ask(fr, 0, 9, 100000); fr.note(first); return fr; };
    const cold = { usd: 1.0, tokensIn: 100000, tokensOut: 100, cachedTokens: 0 };   // $1.00 fresh, $0.10 read back
    assert.equal(ask(started(cold), 1.0, 1.5, 100500), false, 'one call that read nothing, and no word about writes: the vendor may have cached it all');
    assert.equal(ask(started(cold), 1.0, 1.5, 160000), true, 'the text added since is new for certain: 60,000 tokens more ($0.60) would pass the limit');
    assert.equal(ask(started({ usd: 0.9, tokensIn: 100000, tokensOut: 100, cachedTokens: 12000 }), 0.9, 1.5, 100500), false,
      'a first call that found only the instructions in the cache (another run left them there) says nothing about the rest');
    // a vendor that caches nothing: the second call goes out, and having read nothing back it is the measure of the third
    const never = started(cold); ask(never, 1.0, 2.5, 100500); never.note({ usd: 1.0, tokensIn: 100500, tokensOut: 100, cachedTokens: 0 });
    assert.equal(ask(never, 2.0, 2.5, 101000), true, 'it had the chance to read the first call back and did not: the third is priced in full');
    // 80,000 new tokens came in mid-run: they were paid in full once and are read back from then on
    const big = started({ usd: 0.11, tokensIn: 100000, tokensOut: 100, cachedTokens: 99000 });
    ask(big, 0.11, 2, 180000); big.note({ usd: 0.9, tokensIn: 180000, tokensOut: 100, cachedTokens: 100000 });
    assert.equal(ask(big, 1.01, 1.5, 180500), false, 'the dear call is no measure of the next one ($0.19), which reads that text back');
    // the cache's life ran out during a long tool: the whole prompt is paid again
    let t = 1e6; const slow = started(cold, () => t); t += 6 * 60000;
    assert.equal(ask(slow, 1.0, 1.5, 100500), true, 'after six minutes the next call is priced fresh');
  }

  // ── an uncapped run is untouched ──
  {
    const r = await runLoop(meteredProvider([{ usd: 0.45, in: 20000, out: 400 }]), { maxIters: 6 });
    assert.equal(r.res.reason, 'max_iters'); assert.equal(r.calls, 6, 'no cap, no projection');
  }

  console.log('run-cap-projection: OK');
})().catch(e => { console.error(e); process.exit(1); });
