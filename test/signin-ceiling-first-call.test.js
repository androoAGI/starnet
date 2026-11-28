'use strict';
/* node test/signin-ceiling-first-call.test.js — the SIGN-IN TOKEN CEILING never refuses a family's FIRST call on a measure.

   The 0.15.5 candidate measures a sign-in call before it goes out (test/signin-ceiling-family.test.js). A run whose
   prompt ESTIMATE is larger than the ceiling (a long thread, the ceiling lowered to 200,000) was then refused before
   anything was sent: 0 tokens used, on every message, under a stop line that says: say "continue". v0.15.4 sent that
   call and counted it at the cached rate (a 210,000-token prompt read 90% from cache counts 40,700), so the user got
   an answer.
   The rule: while nothing has been counted or reserved for the run's family (a lone run's first call, the first call of
   the first member of a team), the measure stops nothing. After that call the accounting is the candidate's, and a
   worker whose family has already used tokens is still measured before its first call (each worker never starts
   with a full ceiling of its own). */
const assert = require('node:assert/strict');
const { makeRunSpendPool } = require('../sidecar/run-spend-pool.js');
const { runAgentLoop } = require('../sidecar/loop.js');
const { makeCostEngine } = require('../sidecar/cost.js');

const noopTool = [{ type: 'function', function: { name: 'noop', parameters: { type: 'object', properties: {} } } }];
const tick = () => new Promise(r => setImmediate(r));
const signin = () => { const c = () => 'subscription'; c.cls = 'subscription'; return c; };

// a sign-in provider. turns: tool-call turns before the final text answer (Infinity = it never finishes)
function signinProvider({ prompt = 1000, cached = 0, out = 0, turns = Infinity } = {}) {
  const p = { calls: 0, priceOf: () => null, contextLimit: () => 0 };
  p.stream = async function* () {
    p.calls++;
    const last = p.calls > turns;
    if (last) yield { type: 'text', delta: 'final answer' };
    else { yield { type: 'tool_start', index: 0, id: 'c' + p.calls, name: 'noop' }; yield { type: 'tool_args', index: 0, chunk: '{}' }; }
    yield { type: 'usage', usage: { prompt_tokens: prompt, completion_tokens: out, total_tokens: prompt + out, cost: 0, subscription: true,
      prompt_tokens_details: { cached_tokens: cached }, cached_tokens: cached } };
    yield { type: 'done', finishReason: last ? 'stop' : 'tool_calls' };
  };
  return p;
}
async function runLoop(p, limits, extra = {}) {
  const evs = [];
  const res = await runAgentLoop(Object.assign({
    messages: [{ role: 'user', content: 'x' }], provider: p, emit: (name, payload) => evs.push({ name, payload }),
    cost: makeCostEngine({ priceOf: () => null }), dispatch: async () => ({ ok: true, content: 'ok' }), tools: noopTool,
    model: 'gpt-5.5', agentId: extra.agentId || 'a', runId: extra.runId || 'r' + Math.random(),
    limits: Object.assign({ maxCostUsd: Infinity, grace: false }, limits), clock: { now: () => 0 }, sleep: async () => {}, random: () => 0.5
  }, extra));
  return { res, end: (evs.find(e => e.name === 'agent.run.end') || {}).payload || {} };
}
// the loop's view of the family pool, bound to one run exactly as the host binds it (sidecar/index.js: admit, booked, settle)
const viewOf = (pool, id) => ({ admit: (u, n) => pool.signinAdmit(id, u, n), booked: u => pool.signinBooked(id, u), settle: u => pool.signinSettle(id, u) });

(async () => {
  // ── the pool's rule ──
  {
    const pool = makeRunSpendPool({ capTokens: 200000 });
    pool.join('lead');
    assert.equal(pool.signinAdmit('lead', 0, 210000), null, 'a lone run\'s first call goes out though its measure is above the ceiling (was a stop at 0 tokens)');
    assert.equal(pool.signinStatus().reservedTokens, 210000, 'it is reserved at its measure');
    pool.signinBooked('lead', 40700);
    assert.equal(pool.signinAdmit('lead', 40700, 40700), null, 'the second call is measured as before: it fits');
    pool.signinBooked('lead', 162800);
    assert.deepEqual(pool.signinAdmit('lead', 162800, 40700), { tokens: 162800, cap: 200000, projected: true },
      'once something is counted, the call that would pass the ceiling stops before it, as before');
  }
  {
    // the first call of the first member of a team; the worker beside it waits, then is measured against what was counted
    const pool = makeRunSpendPool({ capTokens: 200000 });
    pool.join('lead'); pool.join('w1');
    assert.equal(pool.signinAdmit('lead', 0, 210000), null, 'the family\'s first call goes out');
    const held = pool.signinAdmit('w1', 0, 210000);
    assert.ok(held && held.hold, 'a second member is not a first call while the first is in flight: it waits (never two full ceilings)');
    let woke = false; held.hold.then(() => { woke = true; });
    pool.signinBooked('lead', 40700);
    await tick();
    assert.ok(woke, 'the hold ends when the first call books');
    assert.deepEqual(pool.signinAdmit('w1', 0, 210000), { tokens: 40700, cap: 200000, projected: true },
      'a worker\'s first call, in a family that has used tokens, is still stopped before it would pass the ceiling');
    assert.equal(pool.signinAdmit('w1', 0, 100000), null, 'and one that fits under what is left goes out');
  }
  {
    // nothing counted, but a call in flight: reserved is not "nothing"
    const pool = makeRunSpendPool({ capTokens: 1000 });
    pool.join('a'); pool.join('b');
    assert.equal(pool.signinAdmit('a', 0, 400), null);
    assert.ok((pool.signinAdmit('b', 0, 5000) || {}).hold, 'a worker\'s oversized first call beside a call in flight is held, not sent');
    pool.signinSettle('a', 0);   // a's call never booked (it failed, or its run ended)
    assert.equal(pool.signinAdmit('b', 0, 5000), null, 'with still nothing counted and nothing in flight, the family\'s first call goes out');
  }

  // ── the real loop, alone ──
  {
    // a question answered in ONE call; the prompt is larger than the ceiling, 90% of it read from cache
    const p = signinProvider({ prompt: 210000, cached: 189000, out: 800, turns: 0 });
    const { res, end } = await runLoop(p, { maxSubscriptionTokens: 200000 }, { billingClassOf: signin(), approxTokens: 210000 });
    assert.equal(p.calls, 1, 'the call is sent (was 0 calls: refused before anything was sent)');
    assert.equal(end.reason, 'done', 'and the user gets the answer (was budget, 0 tokens)');
    assert.equal(res.text, 'final answer');
  }
  {
    // the same thread on a five-step task: each call counts 40,700 at the cached rate, four fit under 200,000
    const p = signinProvider({ prompt: 210000, cached: 189000, out: 800, turns: 3 });
    const { end } = await runLoop(p, { maxSubscriptionTokens: 200000 }, { billingClassOf: signin(), approxTokens: 210000 });
    assert.equal(p.calls, 4); assert.equal(end.reason, 'done', 'the run works under its ceiling as v0.15.4 did');
  }
  {
    // after the first call the candidate's accounting applies: the fifth call would pass the ceiling, and never goes out
    const p = signinProvider({ prompt: 210000, cached: 189000, out: 800 });
    const { res, end } = await runLoop(p, { maxSubscriptionTokens: 200000 }, { billingClassOf: signin(), approxTokens: 210000 });
    assert.equal(p.calls, 4, 'four calls (162,800), never the fifth');
    assert.equal(end.reason, 'budget'); assert.equal(end.subscriptionTokens, 162800); assert.equal(end.budgetProjected, true);
    assert.match(res.budgetNote, /^stopped: 162,800 subscription tokens/, 'the stop names real work, never 0 tokens');
  }
  {
    // an UNCACHED first call that really passes the ceiling: it is sent, counted, and the run then stops on a ceiling it reached
    const p = signinProvider({ prompt: 210000, out: 800 });
    const { res, end } = await runLoop(p, { maxSubscriptionTokens: 200000 }, { billingClassOf: signin(), approxTokens: 210000 });
    assert.equal(p.calls, 1, 'one call, never a second');
    assert.equal(end.reason, 'budget'); assert.equal(end.subscriptionTokens, 210800);
    assert.notEqual(end.budgetProjected, true, 'the ceiling was really reached: the stop does not say "would pass"');
    assert.match(res.budgetNote, /reached the 200,000-token per-run ceiling/);
  }

  // ── the real loop on the host's pool view (every run the app starts has one, a lone run too) ──
  {
    const pool = makeRunSpendPool({ capTokens: 200000 });
    pool.join('solo');
    const p = signinProvider({ prompt: 210000, cached: 189000, out: 800, turns: 0 });
    const { end } = await runLoop(p, { maxSubscriptionTokens: 200000 }, { billingClassOf: signin(), approxTokens: 210000, signinPool: viewOf(pool, 'solo'), runId: 'solo' });
    assert.equal(p.calls, 1, 'a lone run on its pool: the first call is sent (was 0 calls)');
    assert.equal(end.reason, 'done');
    assert.equal(pool.signinStatus().usedTokens, 40700, 'and counted at the cached rate');
    assert.equal(pool.signinStatus().reservedTokens, 0, 'no reservation outlives the run');
  }
  {
    // a worker whose family has ALREADY used tokens: its first call is still measured (its own count is 0)
    const pool = makeRunSpendPool({ capTokens: 200000 });
    pool.join('lead'); pool.join('w');
    assert.equal(pool.signinAdmit('lead', 0, 30000), null); pool.signinBooked('lead', 30000);
    const p = signinProvider({ prompt: 210000, cached: 189000, out: 800, turns: 0 });
    const { end } = await runLoop(p, { maxSubscriptionTokens: 200000 }, { billingClassOf: signin(), approxTokens: 210000, signinPool: viewOf(pool, 'w'), runId: 'w', agentId: 'w' });
    assert.equal(p.calls, 0, 'the worker\'s oversized first call does not go out: the family is not new');
    assert.equal(end.reason, 'budget'); assert.equal(end.budgetProjected, true);
    assert.equal(pool.signinStatus().usedTokens, 30000, 'the family count is unchanged');
    assert.equal(pool.signinStatus().reservedTokens, 0);
  }
  {
    // a lead and a worker started together on a fresh family: one first call goes out, the other waits and is then measured
    const pool = makeRunSpendPool({ capTokens: 200000 });
    const providers = [];
    const out = await Promise.all(['lead', 'w'].map(id => {
      pool.join(id);
      const p = signinProvider({ prompt: 210000, out: 800, turns: 0 }); providers.push(p);
      return runLoop(p, { maxSubscriptionTokens: 200000 }, { billingClassOf: signin(), approxTokens: 210000, signinPool: viewOf(pool, id), runId: id, agentId: id });
    }));
    assert.equal(providers.reduce((a, p) => a + p.calls, 0), 1, 'exactly ONE oversized first call for the family, never one per member');
    assert.deepEqual(out.map(o => o.end.reason).sort(), ['budget', 'done']);
    assert.equal(pool.signinStatus().reservedTokens, 0);
  }
  console.log('signin-ceiling-first-call: ok');
})().catch(e => { console.error(e); process.exit(1); });
