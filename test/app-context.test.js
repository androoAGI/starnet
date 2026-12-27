/* node test/app-context.test.js — Wave 0B contract tests for sidecar/app-context.js and makeProviderFactory. */
'use strict';
const A = require('./_assert.js');
const { createAppContext } = require('../sidecar/app-context.js');
const providerFactory = require('../sidecar/providers/factory.js');

// 1. Isolation & duplicate-binding guard
{
  const a = createAppContext({ alpha: 1 });
  const b = createAppContext({ alpha: 2 });
  A.eq([a.alpha, b.alpha], [1, 2], 'two AppContext instances stay completely isolated');
  A.eq(a.has('alpha'), true, 'has() reports provided bindings');
  A.eq(a.keys(), ['alpha'], 'keys() lists sorted provided bindings');
  let dupErr = null;
  try { a.provide({ alpha: 3 }); } catch (e) { dupErr = e; }
  A.ok(!!dupErr && /duplicate binding/.test(dupErr.message), 'provide() refuses accidental duplicate bindings');
  a.provide({ alpha: 3 }, { override: true });
  A.eq(a.alpha, 3, 'provide(..., { override: true }) explicitly replaces a binding');
  let resErr = null;
  try { a.provide({ start: () => {} }); } catch (e) { resErr = e; }
  A.ok(!!resErr && /reserved/.test(resErr.message), 'provide() refuses overwriting reserved lifecycle members');
}

// 2. bindState exposes live state + compat getX/setX accessors
{
  let count = 10;
  let halted = false;
  const ctx = createAppContext();
  ctx.bindState('count', () => count);
  ctx.bindState('loopsHalted', () => halted, v => { halted = !!v; });

  A.eq(ctx.state.count, 10, 'ctx.state reads live getter');
  A.eq(ctx.getCount(), 10, 'compat getter mirrors live state');
  count = 42;
  A.eq([ctx.state.count, ctx.getCount()], [42, 42], 'getter tracks external mutations live');

  ctx.setLoopsHalted(true);
  A.eq([halted, ctx.state.loopsHalted, ctx.getLoopsHalted()], [true, true, true], 'compat setter updates live state');
  ctx.state.loopsHalted = false;
  A.eq([halted, ctx.state.loopsHalted, ctx.getLoopsHalted()], [false, false, false], 'ctx.state setter updates live state');
}

// 3. sub() inherits parent bindings without mutating parent
{
  const parent = createAppContext({ shared: 'yes', val: 1 });
  const child = parent.sub({ val: 2, local: 'only-child' });
  A.eq([child.shared, child.val, child.local], ['yes', 2, 'only-child'], 'sub() inherits parent keys and applies overrides');
  A.eq([parent.val, parent.local], [1, undefined], 'sub() never mutates parent');
}

// 4. Lifecycle hooks & intervals stay dormant until start() and tear down on dispose()
{
  const ctx = createAppContext();
  const events = [];
  let ticks = 0;
  ctx.onStart(() => events.push('started'));
  ctx.addInterval('heartbeat', () => { ticks++; }, 50, { immediate: true });
  ctx.onDispose(() => events.push('disposed'));

  A.eq([ctx.started, ctx.disposed, ticks, events.length], [false, false, 0, 0], 'nothing fires before start()');
  A.eq(ctx.intervals(), [{ name: 'heartbeat', ms: 50, active: false }], 'intervals are registered but inactive before start()');

  ctx.start();
  ctx.start();   // idempotent
  A.eq([ctx.started, ticks, events.join(',')], [true, 1, 'started'], 'start() arms intervals (immediate once) and runs start hooks once');
  A.eq(ctx.intervals()[0].active, true, 'interval is active after start()');

  ctx.dispose();
  ctx.dispose(); // idempotent
  A.eq([ctx.disposed, ctx.intervals()[0].active, events.join(',')], [true, false, 'started,disposed'], 'dispose() clears all intervals and runs dispose hooks once');
}

// 5. makeProviderFactory produces isolated scoped factories alongside module-level defaults
{
  A.ok(typeof providerFactory.makeProviderFactory === 'function', 'providers/factory.js exports makeProviderFactory');
  const seenA = [], seenB = [];
  const fA = providerFactory.makeProviderFactory({
    requestScrub: p => Object.assign({}, p, { _tag: 'A' }),
    usageReceipts: { wrap: (p, meta) => { seenA.push(meta.provider); return p; } }
  });
  const fB = providerFactory.makeProviderFactory({
    requestScrub: p => Object.assign({}, p, { _tag: 'B' }),
    usageReceipts: { wrap: (p, meta) => { seenB.push(meta.provider); return p; } }
  });
  const pA = fA.selectProvider({ provider: 'openai', key: 'k-a', fetch: async () => ({ ok: true }) });
  const pB = fB.selectProvider({ provider: 'anthropic', key: 'k-b', fetch: async () => ({ ok: true }) });
  A.eq([pA._tag, pB._tag], ['A', 'B'], 'scoped provider factories apply independent guards');
  A.eq([seenA, seenB], [['openai'], ['anthropic']], 'scoped provider factories keep independent usage receipt sinks');
}

A.report('app-context');
