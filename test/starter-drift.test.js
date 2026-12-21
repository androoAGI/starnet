/* node test/starter-drift.test.js — session ideas are generated once per empty session, not once per context drift.

   The waste (measured live 10-14 + the walk's 35-run session): the ideas key is the whole recent context — every
   message of the agent's last six sessions, each session's busy flag, beliefs, the goal. Any crew run anywhere drifts
   it. While an empty session sat open, the 15 s refresh tick threw the shown ideas away on every drift and asked the
   model again (once a minute, the store's gap), and a generation that FINISHED after a drift was discarded unseen and
   asked for again. Each idea already re-validates its evidence and destination at click time (openStarter), and
   REFRESH SUGGESTIONS asks again on demand — so a finished generation stays up until its TTL.

   Laws under test (the production chat.js functions in a vm, stubbed collaborators):
     • a drift under shown READY ideas does not rebuild the empty state (no new generation);
     • a drift under a cold/error/cooldown state still re-evaluates (the first real grounding still earns ideas);
     • an expired READY state still re-evaluates;
     • a READY result that lands after a drift is rendered, not thrown away and re-asked;
     • a non-ready result after a drift still re-evaluates (old behavior);
     • only PERSONALIZED ideas are kept: the generic starting points (a READY result with no ideas, or every idea
       dismissed) re-evaluate on drift, so real grounding gained elsewhere still upgrades them;
     • a kept generation belongs to one owner — personalization on/off and the agent. PAUSING personalization
       (ProfileStore.setEnabled(false) -> Chat.refreshStarters) or a different agent rebuilds at once, and a READY result
       that lands after either changed is not shown. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const A = require('./_assert.js');
const W = require('../frontend/app/workstreams.js');
const code = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'chat.js'), 'utf8');

function harness(o) {
  const calls = { clear: 0, maybe: 0, render: [], request: 0 };
  let ctxKey = o.ctxKey || 'k1', enabled = o.enabled !== false, agentId = o.agentId || 'agent';
  const d = Object.assign({ isConnected: true, contains: () => false, querySelector: () => ({}) }, o.d || {});
  const scope = vm.createContext({
    Date, JSON, Promise,
    log: { querySelector: sel => (sel === '.cmsg-empty' ? d : null) },
    activeWs: W.create(null), Workstreams: W, starterHost: d, pendingAtts: [], historyLoads: { get: () => ({ ready: true }) }, interview: null, input: { value: '' },
    document: { activeElement: null },
    isBusy: () => false, busyPeerFor: () => false,
    starterContext: () => ({ k: ctxKey, enabled, agentId }), starterOptions: () => ({ system: 's', modelKey: 'm' }),
    clearEmptyState: () => { calls.clear++; }, maybeEmptyState: () => { calls.maybe++; },
    renderStarterIdeas: (dd, hint, result) => { calls.render.push(result.status); },
    RecLedger: { refresh: async () => {} },
    StarterStore: { request: async () => { calls.request++; if (o.duringGeneration) o.duringGeneration(); return o.result || { status: 'ready', ideas: [] }; } },
    requestStarterIdeas: null
  });
  vm.runInContext(A.fnBody(code, 'function starterChannelBusy('), scope);
  vm.runInContext(A.fnBody(code, 'function starterBlank('), scope);
  vm.runInContext(A.fnBody(code, 'function starterOwner('), scope);
  vm.runInContext(A.fnBody(code, 'function refreshStarters('), scope);
  vm.runInContext('async ' + A.fnBody(code, 'function requestStarterIdeas('), scope);
  if (o.driftTo) o.duringGeneration = () => { ctxKey = o.driftTo; if (o.pauseDuring) enabled = false; };   // a crew run elsewhere lands while the model is thinking
  const set = { pause: () => { enabled = false; }, agent: id => { agentId = id; }, drift: k => { ctxKey = k; } };
  return { scope, d, calls, set };
}
const keyOf = (k, enabled, agentId) => JSON.stringify([{ k, enabled: enabled !== false, agentId: agentId || 'agent' }, { system: 's', modelKey: 'm' }]);
const KEPT = 'on:agent';   // a shown READY generation of personalized ideas for the default agent, personalization on

(async () => {
  // ---- a drift under shown READY ideas keeps them (no rebuild, no new generation) ----
  {
    const h = harness({ ctxKey: 'k2', d: { starterKey: keyOf('k1'), keptOwner: KEPT, expiresAt: Date.now() + 3600000 } });
    vm.runInContext('refreshStarters()', h.scope);
    A.eq(h.calls.clear + h.calls.maybe, 0, 'drift under READY ideas does not rebuild the empty state');
  }
  // ---- PAUSING personalization rebuilds at once (review major: the ideas stayed up for the 6 h TTL) ----
  {
    const h = harness({ ctxKey: 'k1', d: { starterKey: keyOf('k1'), keptOwner: KEPT, shownStatus: 'ready', expiresAt: Date.now() + 3600000 } });   // shownStatus: the previous build's field (it kept these)
    h.set.pause();   // ProfileStore.setEnabled(false) -> Chat.refreshStarters()
    vm.runInContext('refreshStarters()', h.scope);
    A.eq(h.calls.maybe, 1, 'pausing personalization rebuilds the empty state (it renders the paused state)');
  }
  // ---- another agent's session rebuilds ----
  {
    const h = harness({ ctxKey: 'k1', d: { starterKey: keyOf('k1'), keptOwner: KEPT, shownStatus: 'ready', expiresAt: Date.now() + 3600000 } });   // shownStatus: the previous build's field (it kept these)
    h.set.agent('cypher');
    vm.runInContext('refreshStarters()', h.scope);
    A.eq(h.calls.maybe, 1, 'ideas generated for one agent are not kept for another');
  }
  // ---- generic starting points (READY with no personalized idea, or all dismissed) are not kept ----
  {
    const h = harness({ ctxKey: 'k2', d: { starterKey: keyOf('k1'), keptOwner: '', shownStatus: 'ready', expiresAt: Date.now() + 3600000 } });
    vm.runInContext('refreshStarters()', h.scope);
    A.eq(h.calls.maybe, 1, 'drift under the generic starting points re-evaluates (real grounding can still earn ideas)');
  }
  // ---- cold / error / cooldown still re-evaluate on drift ----
  for (const status of ['cold', 'error', 'cooldown']) {
    const h = harness({ ctxKey: 'k2', d: { starterKey: keyOf('k1'), keptOwner: '', expiresAt: Date.now() + 3600000 } });
    vm.runInContext('refreshStarters()', h.scope);
    A.eq(h.calls.maybe, 1, 'drift under a ' + status + ' state still re-evaluates (it can earn real ideas)');
  }
  // ---- an expired READY state re-evaluates ----
  {
    const h = harness({ ctxKey: 'k2', d: { starterKey: keyOf('k1'), keptOwner: KEPT, expiresAt: Date.now() - 1 } });
    vm.runInContext('refreshStarters()', h.scope);
    A.eq(h.calls.maybe, 1, 'READY ideas past their TTL are re-evaluated');
  }
  // ---- a READY generation that finishes after a drift is shown, not discarded and re-asked ----
  {
    const h = harness({ ctxKey: 'k1', driftTo: 'k2', d: {}, result: { status: 'ready', ideas: [{ id: 'i1' }] } });
    const p = vm.runInContext('requestStarterIdeas(d0, {}, {}, {}, false)', Object.assign(h.scope, { d0: h.d }));
    await p; await new Promise(r => setTimeout(r, 0));
    A.eq(h.calls.request, 1, 'one generation');
    A.eq(h.calls.render.filter(s => s === 'ready').length, 1, 'its READY ideas are rendered');
    A.eq(h.calls.maybe, 0, 'and the empty state is not rebuilt into a second generation');
  }
  // ---- …but not when personalization was paused while the model was thinking ----
  {
    const h = harness({ ctxKey: 'k1', driftTo: 'k2', pauseDuring: true, d: {}, result: { status: 'ready', ideas: [{ id: 'i1' }] } });
    const p = vm.runInContext('requestStarterIdeas(d0, {}, {}, {}, false)', Object.assign(h.scope, { d0: h.d }));
    await p; await new Promise(r => setTimeout(r, 0));
    A.eq(h.calls.render.filter(s => s === 'ready').length, 0, 'a READY result that lands after the pause is not shown');
    A.eq(h.calls.maybe, 1, 'the empty state re-evaluates into the paused state');
  }
  // ---- …nor a READY result with no personalized idea after a drift ----
  {
    const h = harness({ ctxKey: 'k1', driftTo: 'k2', d: {}, result: { status: 'ready', ideas: [] } });
    const p = vm.runInContext('requestStarterIdeas(d0, {}, {}, {}, false)', Object.assign(h.scope, { d0: h.d }));
    await p; await new Promise(r => setTimeout(r, 0));
    A.eq(h.calls.maybe, 1, 'an empty READY result after a drift re-evaluates against the new context');
  }
  // ---- a non-ready result after a drift still re-evaluates ----
  {
    const h = harness({ ctxKey: 'k1', driftTo: 'k2', d: {}, result: { status: 'error', ideas: [] } });
    const p = vm.runInContext('requestStarterIdeas(d0, {}, {}, {}, false)', Object.assign(h.scope, { d0: h.d }));
    await p; await new Promise(r => setTimeout(r, 0));
    A.eq(h.calls.maybe, 1, 'an error after a drift re-evaluates against the new context');
  }

  // Drive the real idle timer and request through deferred history, feedback and provider replies.
  const deferred = () => { let release; const promise = new Promise(r => { release = r; }); return { promise, release }; };
  const tick = () => new Promise(r => setImmediate(r));
  function openBlank(opts = {}) {
    const h = harness(opts), c = h.scope, calls = h.calls, times = [];
    const read = { ready: !opts.history, promise: opts.history?.promise || Promise.resolve(true) };
    const el = () => ({ isConnected: true, children: [], appendChild(child) { this.children.push(child); },
      querySelector(sel) { return this.children.find(child => '.' + child.className === sel) || null; }, contains: () => false });
    Object.assign(c, {
      log: el(), starterHost: null, document: { createElement: el }, busyPeerFor: () => false, el: () => null,
      setTimeout(fn, ms) { times.push({ fn, ms }); }, historyLoads: { get: () => read },
      RecLedger: { refresh: () => opts.ledger?.promise || Promise.resolve() }
    });
    Object.assign(c.StarterStore, { TTL: 60000, cancel() { calls.cancelled = true; },
      peek() { calls.peek = true; return opts.cached || { status: 'empty' }; },
      async request(ctx, options) { calls.request++; calls.force = options.force; return opts.provider?.promise || { status: 'ready', ideas: [{ id: 'paid' }] }; }
    });
    for (const fn of ['maybeEmptyState', 'retireStarters', 'updateCharCount']) vm.runInContext(A.fnBody(code, 'function ' + fn + '('), c);
    c.maybeEmptyState();
    const d = c.starterHost, runTimer = async () => { await times[0].fn(); await tick(); };
    return { c, calls, times, d, read, runTimer };
  }
  {
    const history = deferred(), h = openBlank({ history, cached: { status: 'ready', ideas: [{ id: 'paid' }] } });
    A.ok(h.times[0].ms > 0 && !h.calls.peek, 'A brief visit to a blank chat cannot show cached ideas');
    const done = h.runTimer(); await tick();
    A.ok(!h.calls.peek && !h.calls.render.length, 'No cache read or flash while the station checks history');
    h.read.ready = true; history.release(true); await done;
    A.eq(h.calls.render, ['ready'], 'A settled blank chat keeps the paid suggestions');
    A.eq(h.calls.request, 0, 'The cache hit does not regenerate');
    await h.c.requestStarterIdeas(h.d, {}, h.c.starterContext(), h.c.starterOptions(), true);
    A.ok(h.calls.force && h.calls.request === 1, 'Manual refresh asks immediately on the settled blank');
  }
  for (const [reason, change] of Object.entries({
    'board task': c => Object.assign(c.activeWs, { kind: 'task', title: 'Check the calculations' }),
    'pinned chat': c => { c.activeWs.pinned = true; },
    'packed transcript': c => { c.activeWs.historyRef = {}; },
    'restored messages': c => { c.activeWs.history.push({ role: 'user', content: 'Quick question' }); },
    'draft': c => { c.input.value = 'Check my arithmetic'; },
    'attachment': c => c.pendingAtts.push({}),
    'busy stream': c => { c.isBusy = () => true; },
    'peer started during delay': c => { c.busyPeerFor = () => ({ id: 'peer' }); },
    'approval arrived during delay': c => { c.Channels = { snapshot: () => ({ pending: { id: 'ask' } }) }; },
    'changed chat': c => { c.activeWs = W.create(null); },
    'unconfirmed history': c => { c.historyLoads.get(c.activeWs).ready = false; }
  })) {
    const h = openBlank(); change(h.c); await h.runTimer();
    A.ok(!h.calls.peek && !h.calls.render.length && !h.calls.request, reason + ' never displays or generates starters');
  }
  {
    const ledger = deferred(), h = openBlank({ ledger });
    await h.runTimer(); h.c.input.value = 'Use this draft'; h.c.updateCharCount();
    h.c.input.value = ''; ledger.release(); await tick();
    A.ok(h.calls.cancelled && !h.calls.request, 'Even a brief draft during hydration retires the pending generation');
  }
  {
    const ledger = deferred(), h = openBlank({ ledger });
    await h.runTimer(); h.c.Channels = { snapshot: () => ({ toolEvents: [{}] }) }; ledger.release(); await tick();
    A.eq(h.calls.request, 0, 'Activity during ledger hydration also cancels inference');
  }
  {
    const provider = deferred(), h = openBlank({ provider });
    await h.runTimer(); h.c.busyPeerFor = () => ({ id: 'peer' });
    provider.release({ status: 'ready', ideas: [{ id: 'late' }] }); await tick();
    A.eq(h.calls.render, ['loading'], 'An active peer also blocks late provider impressions');
  }
  {
    const provider = deferred(), h = openBlank({ provider });
    await h.runTimer(); h.c.input.value = 'New draft'; h.c.updateCharCount();
    provider.release({ status: 'ready', ideas: [{ id: 'stale' }] }); await tick();
    A.eq(h.calls.render, ['loading'], 'A provider ignoring cancellation cannot paint over the draft');
  }
  // ---- the render records what it showed (the state the refresh tick reads) ----
  const render = A.fnBody(code, 'function renderStarterIdeas(');
  A.ok(/d\.keptOwner = \(result\.status === 'ready' && personalized\.length && ctx\) \? starterOwner\(ctx\) : '';/.test(render), 'renderStarterIdeas keeps a generation only when it shows personalized READY ideas for a known owner');
  A.ok(/renderStarterIdeas\(d, hint, result, ctx\)/.test(A.fnBody(code, 'function maybeEmptyState(')), 'the cached path names the context its ideas were made for');
  A.ok(/renderStarterIdeas\(d, hint, \{ status: 'ready', ideas: \[\] \}\)/.test(render), 'dismissing every idea renders the generic points with no owner (not kept)');
  A.report('starter-drift.test');
})().catch(e => { console.error(e); process.exit(1); });
