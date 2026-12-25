'use strict';
/* node test/spend-measured-floor.test.js — THE MEASURED FLOOR of an interrupted run (spend floor, 2026-11-30).
   Apple Silicon 0.15.4: the sidecar was lost mid-run, the run's receipt stayed open and its spend read missing, while its
   finished calls had each left a usage receipt. Locks, headless:
     1. usage-receipts.js prices each call the way the run's booking does (cost.js reconcile with the adapter's priceOf, on
        the asked model): a provider-reported cost, else the catalog price; tokens nobody priced -> unpriced, never a figure
     2. ledger.js: given floorOf, an interrupted/evaluation item carries `floor` { usd, source: 'measured', ... }; its bound
        and countAs are byte-identical to a ledger without floorOf (the strict rule and every count are unchanged); a damaged
        line gets none; a settlement 'measured' books attestedAs 'measured' and history is whole again
     3. budget.js: what a limit counts an item at is unchanged by a floor (strict refusal, soft-rail unknownUsd, status);
        only the refusal's words name the measured figure the one-click COUNT AS books
     4. SETTINGS › USAGE (stationui.js paintUnsettled in a vm): "AT LEAST $X MEASURED", the exclusion of unpriced
        calls named with their model, COUNT AS offers the floor and posts mode 'measured' (never a page figure); a row with
        no floor reads exactly as before */
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), crypto = require('node:crypto');
const { makeUsageReceipts } = require('../sidecar/usage-receipts.js');
const { makeLedger } = require('../sidecar/ledger.js');
const { makeBudget } = require('../sidecar/budget.js');

const DAY = 86400000, NOW = 10 * DAY;
const clock = { now: () => NOW };
const near = (a, b) => typeof a === 'number' && Math.abs(a - b) < 1e-9;
const jsonEq = (a, b, msg) => assert.equal(JSON.stringify(a), JSON.stringify(b), msg);   // a vm realm's objects are not deepEqual's

(async () => {
  // ---- 1. each receipt carries its call's price ----
  {
    const R = makeUsageReceipts({ clock });   // in memory
    const priced = { in: 3, out: 15 };   // $ per million
    const adapter = (usage, priceOf) => R.wrap({ priceOf, async *stream() { yield { type: 'usage', usage }; yield { type: 'done' }; } }, { provider: 'openrouter' });
    const drain = async (p, req) => { for await (const _ of p.stream(req)) { /* the call */ } };
    await drain(adapter({ prompt_tokens: 100000, completion_tokens: 1000 }, id => id === 'test/model' ? priced : null), { model: 'test/model', runId: 'r1' });
    await drain(adapter({ prompt_tokens: 1000, completion_tokens: 10, cost: 0.0421 }, () => null), { model: 'free/x', runId: 'r1' });
    await drain(adapter({ prompt_tokens: 500, completion_tokens: 5 }, () => null), { model: 'unknown/model', runId: 'r1' });
    await drain(adapter({ prompt_tokens: 500, completion_tokens: 5 }, undefined), { model: 'no-price-fn', runId: 'r1' });
    await drain(R.wrap({ async *stream() { yield { type: 'text', text: 'cut' }; } }, { provider: 'openrouter' }), { model: 'test/model', runId: 'r1' });
    const recs = R.records();
    assert.equal(recs.length, 5);
    assert.ok(near(recs[0].usd, 100000 * 3 / 1e6 + 1000 * 15 / 1e6) && recs[0].unpriced === undefined, 'a catalog-priced call carries the figure the booking computes: ' + JSON.stringify(recs[0]));
    assert.ok(near(recs[1].usd, 0.0421), 'a provider-reported cost wins, as in the booking: ' + JSON.stringify(recs[1]));
    assert.deepEqual([recs[2].usd, recs[2].unpriced], [undefined, true], 'tokens with no known price are unpriced, never $0: ' + JSON.stringify(recs[2]));
    assert.deepEqual([recs[3].usd, recs[3].unpriced], [undefined, true], 'an adapter with no priceOf is unpriced too');
    assert.deepEqual([recs[4].usd, recs[4].unpriced, recs[4].usageMissing], [undefined, undefined, true], 'a call whose usage never came is usageMissing, no price either way');
    // a sign-in plan or a local model: no charge per call, so no price field at all (never "unpriced", never $0)
    const P = makeUsageReceipts({ clock, metered: pid => pid === 'openrouter' ? true : pid === 'codex' ? false : (() => { throw new Error('policy'); })() });
    const on = (pid) => P.wrap({ priceOf: () => priced, async *stream() { yield { type: 'usage', usage: { prompt_tokens: 1000, completion_tokens: 10 } }; yield { type: 'done' }; } }, { provider: pid });
    for (const pid of ['openrouter', 'codex', 'broken']) await drain(on(pid), { model: 'test/model', runId: 'r2' });
    const pr = P.records();
    assert.ok(near(pr[0].usd, 1000 * 3 / 1e6 + 10 * 15 / 1e6) && pr[0].unpriced === undefined, 'a metered route is priced as before: ' + JSON.stringify(pr[0]));
    assert.ok(!Object.keys(pr[1]).some(k => /usd|price/i.test(k)) && pr[1].uncachedIn === 1000, 'a sign-in plan call keeps its tokens and carries no price field: ' + JSON.stringify(pr[1]));
    assert.ok(near(pr[2].usd, 1000 * 3 / 1e6 + 10 * 15 / 1e6), 'a route the billing rule cannot read is priced as usual (the floor counts it as unpriced or priced by its own read)');
  }

  // ---- 2. the ledger carries the floor beside, never instead of, the bound ----
  const receipts = [
    { runId: 'crashed-capped', agentId: 'agent', ts: NOW - 60000, runCapUsd: 5 },
    { runId: 'crashed-open', agentId: 'agent', ts: NOW - 60000 },
    { runId: 'damaged-x', agentId: 'agent', kind: 'damaged', lineHash: 'a'.repeat(64) },
    { runId: 'crashed-none', agentId: 'agent', ts: NOW - 60000 }
  ];
  const floors = {
    'crashed-capped': { usd: 0.946, calls: 2, unpricedCalls: 0, planCalls: 0, unpricedModels: [] },
    'crashed-open': { usd: 0.01, calls: 1, unpricedCalls: 1, planCalls: 0, unpricedModels: ['unpriced/model', 'unpriced/model'] },
    'damaged-x': { usd: 9, calls: 1, unpricedCalls: 0 }
  };
  const rows = [{ runId: 'prior', agentId: 'agent', usd: 0.5, ts: NOW - 3600000 }];
  const appended = [];
  function ledgerWith(withFloor) {
    const io = { readAll: () => rows.map(r => Object.assign({}, r)), unsettled: () => receipts.map(r => Object.assign({}, r)), append(e) { appended.push(e); }, beginRun() {}, finishRun() {} };
    return makeLedger(Object.assign({ io, clock, nextId: () => crypto.randomUUID() }, withFloor ? { floorOf: id => floors[id] || null } : {}));
  }
  const plain = ledgerWith(false), measured = ledgerWith(true);
  const strip = items => items.map(i => { const o = Object.assign({}, i); delete o.floor; return o; });
  assert.deepEqual(strip(measured.unknownItems()), plain.unknownItems(), 'bound, countAs, kind and time are exactly what a ledger without a floor says');
  const by = id => measured.unknownItems().find(i => i.runId === id);
  assert.deepEqual(by('crashed-capped').floor, { usd: 0.946, source: 'measured', calls: 2, unpricedCalls: 0 });
  assert.deepEqual(by('crashed-capped').bound, { usd: 5, source: 'limit' }, 'the floor never replaces the bound');
  assert.deepEqual(by('crashed-open').floor, { usd: 0.01, source: 'measured', calls: 1, unpricedCalls: 1, unpricedModels: ['unpriced/model'] }, 'the exclusion is named, its model once');
  assert.equal(by('crashed-open').bound, null, 'a run with no limit still has NO bound: a chosen limit still refuses it');
  assert.equal(by('damaged-x').floor, undefined, 'a damaged line is not a run: no floor');
  assert.equal(by('crashed-none').floor, undefined, 'no receipt names the run: no floor');
  assert.deepEqual([measured.health().complete, measured.health().readError], [false, 'UNSETTLED_SPEND'], 'a floor never makes history complete');
  const throwing = makeLedger({ io: { readAll: () => [], unsettled: () => [receipts[0]], append() {} }, clock, floorOf: () => { throw new Error('boom'); } });
  assert.equal(throwing.unknownItems()[0].floor, undefined, 'a floor that cannot be measured is absent, never a refusal');
  // the Commander books the floor: the row says how
  const e = measured.settleUnsettled('crashed-capped', 0.946, 'measured');
  assert.deepEqual([e.attested, e.attestedAs, e.usd], [true, 'measured', 0.946], 'a measured settlement books attestedAs measured');
  assert.deepEqual(measured.attestedFor('crashed-capped'), { usd: 0.946, attestedAs: 'measured' });

  // ---- 3. a limit counts exactly what it counted before; only the refusal's words change ----
  {
    const chosen = () => true, shipped = () => false;
    const strictPlain = makeBudget({ caps: { day: 25 }, ledger: ledgerWith(false), clock, strictScope: chosen }).check('r9', 'agent', 0, NOW, null);
    const strictMeasured = makeBudget({ caps: { day: 25 }, ledger: ledgerWith(true), clock, strictScope: chosen }).check('r9', 'agent', 0, NOW, null);
    assert.deepEqual([strictMeasured.code, strictMeasured.scope, strictMeasured.unknown, strictMeasured.cause], [strictPlain.code, strictPlain.scope, strictPlain.unknown, strictPlain.cause], 'a chosen limit still refuses over unknown spend');
    assert.equal(strictPlain.countAsUsd, 5, 'without a floor the refusal names the one-click limit');
    assert.equal(strictMeasured.countAsUsd, 0.946, 'with one it names the measured figure COUNT AS books: ' + JSON.stringify(strictMeasured));
    assert.match(strictMeasured.exit, /press COUNT AS \$0\.95 or enter its charge/, strictMeasured.exit);
    // the shipped soft rail, watched: the same floor counted, the same verdict
    const softPlain = makeBudget({ caps: { day: 1 }, ledger: ledgerWith(false), clock, strictScope: shipped });
    const softMeasured = makeBudget({ caps: { day: 1 }, ledger: ledgerWith(true), clock, strictScope: shipped });
    const vp = softPlain.check('r9', 'agent', 0, NOW, null, null, { attended: true }), vm2 = softMeasured.check('r9', 'agent', 0, NOW, null, null, { attended: true });
    assert.deepEqual([vm2 && vm2.scope, vm2 && vm2.usd, vm2 && vm2.unknownUsd], [vp && vp.scope, vp && vp.usd, vp && vp.unknownUsd], 'the soft rail counts the same unknown dollars: ' + JSON.stringify([vp, vm2]));
    const sp = softPlain.status(NOW), sm = softMeasured.status(NOW);
    assert.deepEqual([sm.day, sm.global, sm.unknown], [sp.day, sp.global, sp.unknown], 'status pools are identical with and without a floor');
    assert.equal(sm.day.usd, null, 'the known day total stays null');
  }

  // ---- 4. USAGE rows ----
  {
    const text = fs.readFileSync(path.join(__dirname, '..', 'frontend/app/stationui.js'), 'utf8');
    const code = text.slice(text.indexOf('  const BG_KEYS ='), text.indexOf('  // MODELS panel'));
    const tick = () => new Promise(r => setImmediate(r));
    const harness = (status) => {
      const mkNode = tag => { const n = { tag, children: [], attrs: {}, style: {}, classList: { toggle() {} }, value: '', _t: '',
        get textContent() { return this._t + this.children.map(c => c.textContent).join(''); }, set textContent(v) { this._t = String(v); this.children = []; },
        appendChild(c) { this.children.push(c); return c; }, setAttribute(k, v) { this.attrs[k] = String(v); }, addEventListener(k, fn) { this[k] = fn; }, focus() {} }; return n; };
      const nodes = new Map(), node = id => { if (!nodes.has(id)) nodes.set(id, mkNode(id)); return nodes.get(id); };
      const posts = [];
      const parts = {};   // the window's own list of the parts it can repaint (stationui.js sectionsOf)
      vm.runInNewContext(code + ';wireBudget(body)', { sectionsOf: () => parts, AutonomyStore: { keepReading: (el, read) => read(true) }, U: { bus: { on() {}, off() {} } }, body: { querySelector: node }, Harness: { api: { get: async () => status, post: async (u, b) => { posts.push([u, b]); return { ok: true, j: status }; } } },
        fmtUsd: n => '$' + Number(n).toFixed(2), sfx() {}, document: { createElement: mkNode, createTextNode: t => ({ textContent: String(t) }) } });
      assert.equal(typeof parts.budget, 'function', 'a door to this page can make it read its numbers again');
      return { node, posts };
    };
    const base = { caps: { perRun: 5, perAgent: 0, perDay: 25, global: 0 }, saved: {}, envDefaults: { perRun: 0, perAgent: 0, perDay: 25, global: 0 }, spentToday: null, lifetime: null, runs: 0,
      accounting: { complete: false, durable: true, readError: 'UNSETTLED_SPEND', writeError: null, unsettledRuns: 3 }, atLeast: { today: 0.5, lifetime: 0.5, runs: 1 } };
    const capped = { runId: 'crashed-capped', agentId: 'agent', ts: NOW, title: 'Write the report', provider: 'openrouter', model: 'test/model', managed: false, runCapUsd: 5,
      bound: { usd: 5, source: 'limit' }, countAs: { usd: 5, source: 'limit' } };
    const rowsIn = [
      Object.assign({}, capped, { floor: { usd: 0.946, source: 'measured', calls: 2, unpricedCalls: 0 } }),
      { runId: 'crashed-open', agentId: 'agent', ts: NOW, title: 'Mixed run', provider: 'openrouter', model: 'unpriced/model', managed: false, runCapUsd: null,
        bound: null, countAs: { usd: 2, source: 'assumed' }, floor: { usd: 0.01, source: 'measured', calls: 1, unpricedCalls: 1, unpricedModels: ['unpriced/model'] } },
      { runId: 'crashed-unpriced', agentId: 'agent', ts: NOW, title: 'Unpriced run', provider: 'openrouter', model: 'unpriced/model', managed: false, runCapUsd: null,
        bound: null, countAs: { usd: 2, source: 'assumed' }, floor: { usd: 0, source: 'measured', calls: 0, unpricedCalls: 2, unpricedModels: ['unpriced/model'] } }
    ];
    const { node, posts } = harness(Object.assign({}, base, { unsettled: rowsIn })); await tick();
    const [r1, r2, r3] = node('#budget-unsettled').children;
    const what1 = r1.children[0].textContent, tip1 = r1.attrs['data-tip'];
    assert.match(what1, / · ESTIMATE \$5\.00 \(ITS LIMIT\) · AT LEAST \$0\.95 MEASURED$/, 'the row says the measured floor beside its estimate: ' + what1);
    assert.match(tip1, /StarNet measured at least \$0\.95 from the 2 model calls it finished before it stopped\. The call it was in when it stopped is not in it, so the real charge can be higher\./, tip1);
    assert.match(tip1, /Until it is settled your limits count it at \$5\.00 \(ITS LIMIT\)\./, 'and what its limits still count it at: ' + tip1);
    const count1 = r1.children[3];
    assert.equal(count1.textContent, 'COUNT AS $0.95', 'COUNT AS offers the measured floor first');
    assert.match(count1.attrs['data-tip'], /^book it at the \$0\.95 StarNet measured from the calls it finished — the charge is at least that, and the call it stopped in is not in it, so your provider dashboard has the exact charge$/, count1.attrs['data-tip']);
    count1.click(); await tick();
    jsonEq(posts.pop(), ['/api/budget/settle', { runId: 'crashed-capped', mode: 'measured' }], 'it posts mode measured: the server books its own figure');
    const what2 = r2.children[0].textContent, tip2 = r2.attrs['data-tip'];
    assert.match(what2, / · CHARGE UNKNOWN · AT LEAST \$0\.01 MEASURED \(LEAVES OUT 1 UNPRICED CALL\)$/, what2);
    assert.match(tip2, /that figure leaves out 1 call with no known price \(unpriced\/model\)\./, 'the exclusion names the model whose price is unknown: ' + tip2);
    assert.match(r2.children[3].attrs['data-tip'], /\(1 call with no known price is left out\)/, r2.children[3].attrs['data-tip']);
    const what3 = r3.children[0].textContent, tip3 = r3.attrs['data-tip'];
    assert.match(what3, / · CHARGE UNKNOWN · NO PRICE KNOWN FOR ITS 2 CALLS$/, what3);
    assert.match(tip3, /Its 2 finished calls had no known price \(unpriced\/model\), so StarNet could not measure what they cost\./, tip3);
    assert.equal(r3.children[3].textContent, 'COUNT AS $2.00', 'with nothing measured, COUNT AS stays the assumption');
    r3.children[3].click(); await tick();
    jsonEq(posts.pop(), ['/api/budget/settle', { runId: 'crashed-unpriced', mode: 'bound' }]);
    assert.ok(!/\$0\.00/.test(what3 + tip3), 'an unpriced call is never shown as $0');
    // a row with no floor (an older server, or no receipt) reads exactly as before
    const before = harness(Object.assign({}, base, { unsettled: [capped] })); await tick();
    const [r0] = before.node('#budget-unsettled').children;
    assert.match(r0.children[0].textContent, / · ESTIMATE \$5\.00 \(ITS LIMIT\)$/, r0.children[0].textContent);
    assert.match(r0.attrs['data-tip'], /Suggested settlement: \$5\.00 \(ITS LIMIT\)\. This is not a measured charge and does not waive a spending limit you chose\.$/, r0.attrs['data-tip']);
    assert.equal(r0.children[3].textContent, 'COUNT AS $5.00');
    r0.children[3].click(); await tick();
    jsonEq(before.posts.pop(), ['/api/budget/settle', { runId: 'crashed-capped', mode: 'bound' }]);
  }
  console.log('spend-measured-floor: receipts priced, floor beside the bound, limits unchanged, USAGE rows PASS');
})().catch(e => { console.log('FAIL: ' + ((e && e.stack) || e)); process.exit(1); });
