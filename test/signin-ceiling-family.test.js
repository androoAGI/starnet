'use strict';
/* node test/signin-ceiling-family.test.js — the SIGN-IN TOKEN CEILING bounds a run AND its workers, before the call
   (support 11-23, Matthew on StarNet 0.15.0, "non-bypassable usage limits across agents").

   Two reports, both reproduced on 0.15.0, 0.15.4 and trunk before this fix:
     1. a run's team.spawn workers each started with their OWN full ceiling: under a 2,500-token ceiling a lead and four
        workers on a ChatGPT sign-in used 6,000 tokens, every run ending "done" (the dollar sibling: bug d3a76db3);
     2. the ceiling was checked only BETWEEN calls, so the call that crossed it still went out: a 200,000-token ceiling
        stopped a run of 22,000-token calls at 220,000, and one of 150,000-token calls at 300,000.
   Fixed: run-spend-pool.js signinAdmit shares the ceiling across the family, and loop.js measures the next sign-in call
   (nextSubscriptionTokens) and stops BEFORE one that would pass it, saying so (budgetProjected), never "used".
   The real sidecar with real team.spawn workers: test/signin-ceiling-family.e2e.test.js (http.list). */
const assert = require('node:assert/strict');
const { makeRunSpendPool, watchHolds } = require('../sidecar/run-spend-pool.js');
const { runAgentLoop } = require('../sidecar/loop.js');
const { makeCostEngine } = require('../sidecar/cost.js');
const { stopSentence } = require('../sidecar/stop-reason.js');

const noopTool = [{ type: 'function', function: { name: 'noop', parameters: { type: 'object', properties: {} } } }];
const tick = () => new Promise(r => setImmediate(r));

// a sign-in provider: every call asks for one more tool call and books perTurn fresh tokens ($0, subscription)
function signinProvider({ perTurn = 1000, delayMs = 0 } = {}) {
  const p = { calls: 0, priceOf: () => null, contextLimit: () => 0 };
  p.stream = async function* () {
    p.calls++;
    if (delayMs) await new Promise(r => setTimeout(r, delayMs));
    yield { type: 'tool_start', index: 0, id: 'c' + p.calls, name: 'noop' };
    yield { type: 'tool_args', index: 0, chunk: '{}' };
    yield { type: 'usage', usage: { prompt_tokens: perTurn, completion_tokens: 0, total_tokens: perTurn, cost: 0, subscription: true } };
    yield { type: 'done', finishReason: 'tool_calls' };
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

(async () => {
  // ── the pool's rules ──
  {
    const pool = makeRunSpendPool({ capTokens: 200000 });
    pool.join('lead');
    assert.equal(pool.signinAdmit('lead', 0, 150000), null, 'a lone run: a call that fits goes out');
    pool.signinBooked('lead', 150000);
    assert.deepEqual(pool.signinAdmit('lead', 150000, 150000), { tokens: 150000, cap: 200000, projected: true },
      'a lone run is decided too: the call that would pass the ceiling never goes out, and the stop is PROJECTED');
    assert.deepEqual(pool.signinAdmit('lead', 200000, 1), { tokens: 200000, cap: 200000, projected: false }, 'a ceiling really reached is not projected');
  }
  {
    const pool = makeRunSpendPool({ capTokens: 50000 });
    pool.join('lead'); pool.join('w1');
    assert.equal(pool.signinAdmit('lead', 0, 30000), null, 'the lead\'s call goes out, reserved at its measure');
    const held = pool.signinAdmit('w1', 0, 30000);
    assert.ok(held && held.hold, 'a worker whose call would pass the ceiling beside the call in flight WAITS for it, never stops on a guess');
    assert.equal(pool.signinStatus().reservedTokens, 30000, 'a held call reserves nothing');
    let woke = false; held.hold.then(() => { woke = true; });
    pool.signinBooked('lead', 30000);
    await tick();
    assert.ok(woke, 'the hold ends when the call in flight books');
    assert.deepEqual(pool.signinAdmit('w1', 0, 30000), { tokens: 30000, cap: 50000, projected: true },
      'with nothing in flight, a worker whose call would pass the FAMILY\'s ceiling stops before it (its own count is 0)');
    assert.equal(pool.signinAdmit('w1', 0, 15000), null, 'a call that fits under the family ceiling still goes out');
    pool.signinSettle('w1', 15000);
    assert.equal(pool.signinStatus().usedTokens, 45000, 'the family count is every member\'s');
    assert.equal(pool.signinStatus().reservedTokens, 0, 'a settled run leaves no reservation');
  }
  {
    const pool = makeRunSpendPool({ capTokens: 0 });
    pool.join('a');
    assert.equal(pool.signinAdmit('a', 5e9, 5e9), null, '0 = no ceiling: nothing is ever stopped');
    assert.equal(makeRunSpendPool({}).capTokens, Infinity, 'a pool minted without a ceiling has none');
  }
  {
    // a held sign-in call is a held call: the clocks watchHolds stops for dollar holds stop for it too
    const pool = makeRunSpendPool({ capTokens: 10 });
    pool.join('a'); pool.join('b');
    let holds = 0, releases = 0;
    const view = watchHolds(pool, { hold() { holds++; }, release() { releases++; } });
    assert.equal(pool.signinAdmit('a', 0, 8), null);
    const r = view.signinAdmit('b', 0, 8);
    assert.ok(r && r.hold, 'held');
    assert.equal(holds, 1, 'the hold stops the worker\'s clocks');
    pool.signinBooked('a', 8);
    await tick(); await tick();
    assert.equal(releases, 1, 'the clocks resume when the call it waited on books');
    assert.equal(typeof view.signinStatus, 'function', 'the watched view keeps the rest of the pool');
  }

  // ── the real loop, alone (report 2) ──
  {
    const p = signinProvider({ perTurn: 22000 });
    const { res, end } = await runLoop(p, { maxSubscriptionTokens: 200000 });
    assert.equal(end.reason, 'budget');
    assert.equal(p.calls, 9, 'nine 22,000-token calls (198,000), never the tenth that passes 200,000 (was 10 calls, 220,000)');
    assert.equal(end.subscriptionTokens, 198000, 'the count the ceiling read');
    assert.equal(end.subscriptionCapTokens, 200000);
    assert.equal(end.budgetProjected, true, 'it stopped BEFORE the ceiling: the stop says so');
    assert.match(res.budgetNote, /next call would pass the 200,000-token per-run ceiling/, 'the note never says it reached a ceiling it did not reach');
  }
  {
    const p = signinProvider({ perTurn: 150000 });
    const { end } = await runLoop(p, { maxSubscriptionTokens: 200000 });
    assert.equal(p.calls, 1, 'a 150,000-token call is measured before the second one goes out (was 2 calls, 300,000)');
    assert.equal(end.subscriptionTokens, 150000);
  }
  {
    // the host names the route's payer before any call. A run's FIRST call is never refused on its measure alone (it used
    // to be: 0 calls, 0 tokens, on every message; v0.15.4 sent it): it goes out, is counted, and the ceiling it reached
    // stops the second (test/signin-ceiling-first-call.test.js)
    const classify = () => 'subscription'; classify.cls = 'subscription';
    const p = signinProvider();
    const { end } = await runLoop(p, { maxSubscriptionTokens: 500 }, { billingClassOf: classify, approxTokens: 2000 });
    assert.equal(p.calls, 1, 'a 2,000-token prompt under a 500-token ceiling: the first call, never a second');
    assert.equal(end.reason, 'budget'); assert.notEqual(end.budgetProjected, true); assert.equal(end.subscriptionTokens, 1000);
    // ...and a metered route is not a sign-in call: this ceiling never measures it
    const metered = () => 'metered'; metered.cls = 'metered';
    const q = signinProvider();
    const m = await runLoop(q, { maxSubscriptionTokens: 500, maxIters: 3 }, { billingClassOf: metered, approxTokens: 2000 });
    assert.equal(m.end.reason, 'max_iters', 'a metered run is bounded by dollars, not by the sign-in ceiling');
  }
  {
    // no ceiling: unchanged
    const p = signinProvider({ perTurn: 500000 });
    const { end } = await runLoop(p, { maxIters: 4 });
    assert.equal(end.reason, 'max_iters'); assert.equal(p.calls, 4);
  }

  // ── a run and its workers, in parallel, on one pool (report 1) ──
  {
    const CAP = 5000, PER = 1000;
    const pool = makeRunSpendPool({ capTokens: CAP });
    const providers = [];
    const runs = ['lead', 'w1', 'w2', 'w3'].map(id => {
      pool.join(id);
      const view = { admit: (u, n) => pool.signinAdmit(id, u, n), booked: u => pool.signinBooked(id, u), settle: u => pool.signinSettle(id, u) };
      const p = signinProvider({ perTurn: PER, delayMs: 5 }); providers.push(p);
      // every member has the same per-run ceiling: alone, each could use all 5,000
      // as the host runs them: the route's payer named before any call, a prompt estimate the size of what it books
      const classify = () => 'subscription'; classify.cls = 'subscription';
      return runLoop(p, { maxSubscriptionTokens: CAP }, { signinPool: view, runId: id, agentId: id, billingClassOf: classify, approxTokens: PER });
    });
    const out = await Promise.all(runs);
    const familyCalls = providers.reduce((a, p) => a + p.calls, 0);
    assert.ok(familyCalls * PER <= CAP, 'the family used ' + familyCalls * PER + ' tokens: never more than the one ' + CAP + '-token ceiling (was up to 4 x ' + CAP + ')');
    assert.ok(familyCalls >= 4, 'the family still used the ceiling (' + familyCalls + ' calls), it did not stop early on a guess');
    assert.ok(out.every(o => o.end.reason === 'budget'), 'every member stopped at the shared ceiling');
    assert.equal(pool.signinStatus().reservedTokens, 0, 'no reservation outlives the runs');
  }

  // ── a lead whose call reported NO usage, then waits on a worker (team.spawn, foreground): the worker is never held on
  //    the lead's finished call (its reservation ends when the call does, not only when it books) ──
  {
    const pool = makeRunSpendPool({ capTokens: 10000 });
    const classify = () => 'subscription'; classify.cls = 'subscription';
    const view = id => ({ admit: (u, n) => pool.signinAdmit(id, u, n), booked: u => pool.signinBooked(id, u), settle: u => pool.signinSettle(id, u) });
    pool.join('lead'); pool.join('w');
    let leadCalls = 0;
    const silentLead = { priceOf: () => null, contextLimit: () => 0, stream: async function* () {
      leadCalls++;
      if (leadCalls === 1) { yield { type: 'tool_start', index: 0, id: 'spawn', name: 'noop' }; yield { type: 'tool_args', index: 0, chunk: '{}' }; yield { type: 'done', finishReason: 'tool_calls' }; return; }
      yield { type: 'text', delta: 'done' }; yield { type: 'done', finishReason: 'stop' };
    } };
    let workerEnd = null;
    const dispatch = async () => {   // the lead's tool runs a worker on the same pool and waits for it
      const w = signinProvider({ perTurn: 1000 });
      workerEnd = (await runLoop(w, { maxSubscriptionTokens: 10000, maxIters: 1 }, { signinPool: view('w'), runId: 'w', agentId: 'w', billingClassOf: classify, approxTokens: 6000 })).end;
      return { ok: true, content: 'worker done' };
    };
    const lead = runLoop(silentLead, { maxSubscriptionTokens: 10000, maxIters: 3 }, { signinPool: view('lead'), runId: 'lead', agentId: 'lead', billingClassOf: classify, approxTokens: 6000, dispatch });
    const timedOut = await Promise.race([lead.then(() => false), new Promise(r => setTimeout(() => r(true), 3000))]);
    assert.equal(timedOut, false, 'the lead and its worker finish: no worker waits forever on the lead\'s call that booked nothing');
    assert.ok(workerEnd && workerEnd.reason === 'max_iters', 'the worker ran its call (' + JSON.stringify(workerEnd) + ')');
  }

  // ── the stop line, server side (channels, routines): never "used" a ceiling it stopped before ──
  {
    const s = stopSentence('budget', { subscriptionModel: 'gpt-5.5', subscriptionCapTokens: 200000, budgetProjected: true });
    assert.match(s, /stopped before its next call would pass the 200,000-token per-run ceiling/);
    assert.match(stopSentence('budget', { subscriptionModel: 'gpt-5.5', subscriptionCapTokens: 200000 }), /it used the 200,000-token/);
  }
  console.log('signin-ceiling-family: ok');
})().catch(e => { console.error(e); process.exit(1); });
