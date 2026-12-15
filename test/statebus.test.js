'use strict';
/* node test/statebus.test.js — Wave 0C behavioral tests for frontend/app/statebus.js (StateBus)
   and frontend/app/laneloader.js (LaneRegistry), including browser-global VM loading. */

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const A = require('./_assert.js');

const ROOT = path.resolve(__dirname, '..');
const StateBus = require('../frontend/app/statebus.js');
const { createStateBus } = StateBus;
const LaneRegistry = require('../frontend/app/laneloader.js');
const { createLaneRegistry } = LaneRegistry;

/* ==================== PART 1: StateBus ==================== */

// 1. define / get / has / topics / snapshot / duplicate-define guard
{
  const bus = createStateBus();
  A.eq(bus.get('missing'), undefined, 'get() returns undefined for unregistered topic');
  A.eq(bus.has('missing'), false, 'has() returns false for unregistered topic');

  const ret = bus.define('zeta', 10);
  A.ok(ret === bus, 'define() returns the bus for chaining');
  bus.define('alpha', { count: 0, label: 'init' });

  A.eq(bus.has('alpha'), true, 'has() returns true after define()');
  A.eq(bus.get('zeta'), 10, 'get() returns initial primitive value');
  A.eq(bus.get('alpha'), { count: 0, label: 'init' }, 'get() returns initial object value');
  A.eq(bus.topics(), ['alpha', 'zeta'], 'topics() returns deterministic sorted topic names');
  A.eq(bus.snapshot(), { alpha: { count: 0, label: 'init' }, zeta: 10 }, 'snapshot() returns all current values');

  A.throws(() => bus.define('zeta', 20), /already defined/, 'define() refuses accidental duplicate topic');
  bus.define('zeta', 20, { replace: true });
  A.eq(bus.get('zeta'), 20, 'define(..., { replace: true }) explicitly replaces topic definition');
  A.throws(() => bus.define('*', 1), /reserved/, 'define() rejects "*" wildcard name');
  A.throws(() => bus.define('', 1), /non-empty/, 'define() rejects empty topic name');
}

// 2. set / Object.is dedupe (including NaN and -0/+0) / force
{
  const bus = createStateBus();
  bus.define('num', 0);
  bus.define('nanTopic', NaN);
  const seen = [];
  bus.on('num', (next, prev, meta) => seen.push({ next, prev, meta }));

  A.eq(bus.set('num', 0), false, 'set() with identical value skips notify and returns false');
  A.eq(seen.length, 0, 'listener not called when Object.is(prev, next) is true');

  A.eq(bus.set('num', 1, { source: 'test' }), true, 'set() with changed value returns true');
  A.eq(seen, [{ next: 1, prev: 0, meta: { source: 'test' } }], 'listener receives (next, prev, meta)');

  A.eq(bus.set('num', 1, { force: true, tag: 'forced' }), true, 'set() with { force: true } notifies even when unchanged');
  A.eq(seen.length, 2, 'forced set() fires listener');
  A.eq(seen[1].meta.tag, 'forced', 'forced set() forwards meta');

  // NaN dedupe via Object.is
  let nanCalls = 0;
  bus.on('nanTopic', () => { nanCalls++; });
  A.eq(bus.set('nanTopic', NaN), false, 'Object.is(NaN, NaN) dedupes NaN updates');
  A.eq(nanCalls, 0, 'NaN listener not called on repeated NaN');

  // -0 vs +0 distinguished by Object.is
  bus.set('num', 0);
  seen.length = 0;
  A.eq(bus.set('num', -0), true, 'Object.is(+0, -0) detects signed zero change');
  A.eq(seen.length, 1, 'listener called for +0 -> -0');
}

// 3. patch() shallow merge and no-op key dedupe
{
  const bus = createStateBus();
  bus.define('panel', { open: false, tab: 'runs', count: 0 });
  const events = [];
  bus.on('panel', (next, prev) => events.push({ next, prev }));

  const firstRef = bus.get('panel');
  A.eq(bus.patch('panel', { open: false, tab: 'runs' }), false, 'patch() skips when no key changed');
  A.eq(bus.patch('panel', {}), false, 'patch() skips empty partial');
  A.ok(bus.get('panel') === firstRef, 'no-op patch preserves object identity');
  A.eq(events.length, 0, 'no-op patch triggers zero notifications');

  A.eq(bus.patch('panel', { open: true }), true, 'patch() merges changed keys');
  A.eq(bus.get('panel'), { open: true, tab: 'runs', count: 0 }, 'patch() preserves untouched keys');
  A.ok(bus.get('panel') !== firstRef, 'patch() produces a fresh object reference');
  A.eq(events.length, 1, 'patch() notifies once');
  A.eq(events[0].prev.open, false, 'patch() passes previous object');
  A.eq(events[0].next.open, true, 'patch() passes next object');

  // force on unchanged patch
  A.eq(bus.patch('panel', { open: true }, { force: true }), true, 'patch() respects { force: true }');
  A.eq(events.length, 2, 'forced patch() notifies');

  // type guards
  bus.define('scalar', 42);
  A.throws(() => bus.patch('scalar', { a: 1 }), /plain object/, 'patch() rejects non-object topic');
  A.throws(() => bus.patch('panel', [1, 2]), /plain object/, 'patch() rejects array partial');
}

// 4. validate rejection leaves state intact (predicate, throwing, and { ok: false })
{
  const bus = createStateBus();
  bus.define('volume', 50, { validate: v => typeof v === 'number' && v >= 0 && v <= 100 });
  bus.define('cfg', { mode: 'safe' }, {
    validate: v => {
      if (!v || (v.mode !== 'safe' && v.mode !== 'full')) return { ok: false, error: 'bad mode' };
      return { ok: true };
    }
  });
  bus.define('strict', 'ok', {
    validate: v => { if (typeof v !== 'string') throw new RangeError('must be string'); }
  });

  const hits = [];
  bus.on('volume', v => hits.push(v));
  bus.on('cfg', v => hits.push(v));
  bus.on('strict', v => hits.push(v));

  A.throws(() => bus.set('volume', 150), /validation rejected/, 'predicate validate returning false throws');
  A.eq(bus.get('volume'), 50, 'rejected set() leaves previous state intact');

  A.throws(() => bus.patch('cfg', { mode: 'invalid' }), /bad mode/, '{ ok: false, error } validator rejects patch()');
  A.eq(bus.get('cfg'), { mode: 'safe' }, 'rejected patch() leaves previous object intact');

  A.throws(() => bus.set('strict', 123), /must be string/, 'throwing validator rethrows original error');
  A.eq(bus.get('strict'), 'ok', 'throwing validator leaves previous state intact');
  A.eq(hits, [], 'rejected updates fire zero listeners');

  // define() also validates initial value
  A.throws(() => bus.define('badInit', -5, { validate: v => v >= 0 }), /validation rejected/, 'define() validates initial value');
  A.eq(bus.has('badInit'), false, 'failed define() does not register topic');
}

// 5. on / once / unsubscribe / wildcard '*'
{
  const bus = createStateBus();
  bus.define('a', 0);
  bus.define('b', 0);

  const direct = [];
  const onlyOnce = [];
  const wild = [];

  const offA = bus.on('a', v => direct.push(v));
  const offOnce = bus.once('a', v => onlyOnce.push(v));
  const offWild = bus.on('*', (topic, next, prev) => wild.push({ topic, next, prev }));

  // cancelable once before firing
  const cancelled = [];
  const offCancel = bus.once('b', v => cancelled.push(v));
  offCancel();

  bus.set('a', 1);
  bus.set('a', 2);
  bus.set('b', 9);
  offA();
  offA(); // idempotent double unsubscribe
  offOnce(); // safe after already fired
  bus.set('a', 3);
  offWild();
  bus.set('a', 4);

  A.eq(direct, [1, 2], 'on() receives updates until unsubscribed');
  A.eq(onlyOnce, [1], 'once() fires exactly once');
  A.eq(cancelled, [], 'once() unsubscribe prevents firing');
  A.eq(wild, [
    { topic: 'a', next: 1, prev: 0 },
    { topic: 'a', next: 2, prev: 1 },
    { topic: 'b', next: 9, prev: 0 },
    { topic: 'a', next: 3, prev: 2 }
  ], 'wildcard "*" sees all topics in order until unsubscribed');
}

// 6. nested batch() coalescing, re-entrancy, exception safety, and net-noop dedupe
{
  const bus = createStateBus();
  bus.define('x', 0);
  bus.define('y', 0);
  bus.define('z', 0);

  const log = [];
  bus.on('x', (next, prev, meta) => log.push(['x', next, prev, meta && meta.step]));
  bus.on('y', (next, prev) => log.push(['y', next, prev]));
  bus.on('z', (next, prev) => log.push(['z', next, prev]));
  bus.on('*', (topic, next) => log.push(['*', topic, next]));

  const ret = bus.batch(() => {
    bus.set('x', 1, { step: 1 });
    bus.set('x', 2, { step: 2 });
    bus.batch(() => {
      bus.set('y', 10);
      bus.set('x', 3, { step: 3 });
      // z changes and reverts to initial value inside batch -> net no-op
      bus.set('z', 99);
      bus.set('z', 0);
    });
    // Still inside outer batch — nothing should have fired yet!
    A.eq(log, [], 'nested batch does not flush before outermost batch exits');
    return 'done';
  });

  A.eq(ret, 'done', 'batch() returns callback result');
  A.eq(log, [
    ['x', 3, 0, 3],
    ['*', 'x', 3],
    ['y', 10, 0],
    ['*', 'y', 10]
  ], 'outer batch exit flushes each changed topic once with final value and original prev; net-unchanged z skipped');

  // Re-entrant set() from inside a flushed listener
  const chained = [];
  bus.define('chainA', 0);
  bus.define('chainB', 0);
  bus.on('chainA', v => { chained.push('A:' + v); bus.set('chainB', v * 2); });
  bus.on('chainB', v => { chained.push('B:' + v); });
  bus.batch(() => { bus.set('chainA', 5); });
  A.eq(chained, ['A:5', 'B:10'], 're-entrant set() from a flushed listener delivers cleanly');

  // Exception inside batch still restores batchDepth and flushes committed changes
  const errSeen = [];
  bus.define('afterThrow', 0);
  bus.on('afterThrow', v => errSeen.push(v));
  A.throws(() => {
    bus.batch(() => {
      bus.set('afterThrow', 7);
      throw new Error('boom inside batch');
    });
  }, /boom inside batch/, 'batch() rethrows callback error');
  A.eq(errSeen, [7], 'committed writes before throw still flush on batch exit');
  bus.set('afterThrow', 8);
  A.eq(errSeen, [7, 8], 'subsequent unbatched set() notifies immediately (batchDepth restored)');
}

// 7. listener error isolation (custom onError + default console.warn)
{
  const errors = [];
  const bus = createStateBus({ onError: (err, ctx) => errors.push({ msg: err.message, topic: ctx.topic, wild: ctx.wildcard }) });
  bus.define('status', 'idle');

  const delivered = [];
  bus.on('status', () => { delivered.push('first'); });
  bus.on('status', () => { throw new Error('listener exploded'); });
  bus.on('status', v => { delivered.push('third:' + v); });
  bus.on('*', () => { throw new Error('wildcard exploded'); });
  bus.on('*', (t, v) => { delivered.push('wild:' + t + '=' + v); });

  bus.set('status', 'running');
  A.eq(delivered, ['first', 'third:running', 'wild:status=running'], 'throwing listener never prevents sibling or wildcard listeners from running');
  A.eq(errors, [
    { msg: 'listener exploded', topic: 'status', wild: false },
    { msg: 'wildcard exploded', topic: 'status', wild: true }
  ], 'onError receives isolated errors with topic and wildcard metadata');
}

// 8. reset(topic) and reset() all
{
  const bus = createStateBus();
  bus.define('a', { nested: [1, 2] });
  bus.define('b', 'start');
  const seen = [];
  bus.on('*', (topic, next, prev, meta) => seen.push({ topic, next, prev, reset: !!(meta && meta.reset) }));

  // Mutate and update
  bus.get('a').nested.push(3);
  bus.set('a', { nested: [9] });
  bus.set('b', 'changed');
  seen.length = 0;

  A.eq(bus.reset('unknown'), false, 'reset(unknown) returns false');
  A.eq(bus.reset('b'), true, 'reset(topic) returns true for known topic');
  A.eq(bus.get('b'), 'start', 'reset(topic) restores initial value');
  A.eq(seen.length, 1, 'reset(topic) notifies subscribers with { reset: true }');
  A.eq(seen[0].reset, true, 'reset metadata carries reset: true');

  bus.set('b', 'again');
  seen.length = 0;
  bus.reset();
  A.eq(bus.get('a'), { nested: [1, 2] }, 'reset() restores deep-cloned initial state unaffected by earlier mutation');
  A.eq(bus.get('b'), 'start', 'reset() restores all topics');
  A.eq(seen.map(s => s.topic), ['a', 'b'], 'reset() notifies changed topics cleanly');
}

// 9. bridge(eventBus) forwarding to U.bus-shaped emitter
{
  const bus = createStateBus();
  bus.define('crew', []);
  bus.define('theme', 'amber');

  const emitted = [];
  const fakeEventBus = { emit(ev, data) { emitted.push({ ev, data }); } };

  const unbridge = bus.bridge(fakeEventBus);
  bus.set('crew', ['nova'], { src: 'sync' });
  bus.set('theme', 'green');
  unbridge();
  bus.set('theme', 'amber');

  A.eq(emitted, [
    { ev: 'state:crew', data: { topic: 'crew', value: ['nova'], prev: [], meta: { src: 'sync' } } },
    { ev: 'state:theme', data: { topic: 'theme', value: 'green', prev: 'amber', meta: undefined } }
  ], 'bridge() forwards changes with default "state:" prefix and stops after unbridge()');

  // Filtered + custom prefix bridge
  const filtered = [];
  const off2 = bus.bridge({ emit(ev, data) { filtered.push([ev, data.value]); } }, { prefix: 'ui.', topics: ['theme'] });
  bus.set('crew', ['nova', 'orion']);
  bus.set('theme', 'cyan');
  off2();
  A.eq(filtered, [['ui.theme', 'cyan']], 'bridge() supports custom prefix and topic filter');
}

/* ==================== PART 2: LaneRegistry ==================== */

// 10. register / deterministic (order, registrationIndex) sorting / list / has
{
  const reg = createLaneRegistry();
  A.eq(reg.list('dossier'), [], 'list() returns empty array for unknown window');
  A.eq(reg.has('dossier', 'logbook'), false, 'has() returns false for unregistered lane');

  reg.register('dossier', 'late', () => 'late', 200);
  reg.register('dossier', 'midA', () => 'midA'); // default order = 100
  reg.register('dossier', 'early', () => 'early', 10);
  reg.register('dossier', 'midB', () => 'midB', 100);

  A.eq(reg.has('dossier', 'midA'), true, 'has() returns true for registered lane');
  A.eq(reg.list('dossier').map(l => [l.id, l.order]), [
    ['early', 10],
    ['midA', 100],
    ['midB', 100],
    ['late', 200]
  ], 'list() sorts deterministically by (order, registrationIndex)');
  A.eq(reg.windows(), ['dossier'], 'windows() lists registered window keys');
}

// 11. idempotent replace without duplication + order update + unregister + clear
{
  const reg = createLaneRegistry();
  const unregA = reg.register('automation', 'routines', body => 'r1:' + body, 50);
  reg.register('automation', 'loops', body => 'l1:' + body, 50);

  // Re-registering same (winKey, id) replaces fn cleanly without duplicating and preserves tie-break index
  reg.register('automation', 'routines', body => 'r2:' + body, 50);
  A.eq(reg.list('automation').map(l => l.id), ['routines', 'loops'], 'idempotent replace does not duplicate and preserves tie-break slot');
  A.eq(reg.render('automation', 'X'), ['r2:X', 'l1:X'], 'render() calls replaced fn with forwarded args');

  // Old unregister handle from superseded registration does NOT remove the replacement
  A.eq(unregA(), false, 'stale unregister handle does not remove replaced lane');
  A.eq(reg.has('automation', 'routines'), true, 'replaced lane stays registered');

  // Re-registering with a new order moves it cleanly
  reg.register('automation', 'routines', body => 'r3:' + body, 150);
  A.eq(reg.list('automation').map(l => l.id), ['loops', 'routines'], 'updating order repositions lane deterministically');

  A.eq(reg.unregister('automation', 'loops'), true, 'unregister() removes lane and returns true');
  A.eq(reg.unregister('automation', 'loops'), false, 'unregister() returns false when already absent');
  A.eq(reg.list('automation').map(l => l.id), ['routines'], 'only remaining lane stays listed');

  reg.register('other', 'k', () => 'k', 10);
  reg.clear('automation');
  A.eq(reg.list('automation'), [], 'clear(winKey) clears only that window');
  A.eq(reg.has('other', 'k'), true, 'clear(winKey) leaves other windows intact');
  reg.clear();
  A.eq(reg.windows(), [], 'clear() clears all windows');
}

// 12. render() isolates lane errors and omits nullish returns
{
  const errs = [];
  const reg = createLaneRegistry({ onError: (err, ctx) => errs.push(ctx.winKey + ':' + ctx.id + ':' + err.message) });
  reg.register('abilities', 'good1', (body, extra) => ({ sections: ['s1'], body, extra }), 10);
  reg.register('abilities', 'bad', () => { throw new Error('lane crash'); }, 20);
  reg.register('abilities', 'empty', () => null, 25);
  reg.register('abilities', 'good2', (body, extra) => ({ sections: ['s2'], body, extra }), 30);

  const out = reg.render('abilities', 'BODY', 42);
  A.eq(out, [
    { sections: ['s1'], body: 'BODY', extra: 42 },
    { sections: ['s2'], body: 'BODY', extra: 42 }
  ], 'render() isolates throwing lane, skips nullish results, and forwards all args');
  A.eq(errs, ['abilities:bad:lane crash'], 'onError receives isolated lane failure');
}

// 13. adoptLegacy() incremental migration compatibility (DossierLanes / AbilityLanes / AutomationWindow)
{
  const reg = createLaneRegistry();
  function logbookLane(body) { return { sections: ['logbook:' + body] }; }
  function rewindLane(body) { return { sections: ['rewind:' + body] }; }
  const legacyDossier = [logbookLane, rewindLane];

  A.eq(reg.adoptLegacy('dossier', null), 0, 'adoptLegacy() safely handles null/undefined');
  A.eq(reg.adoptLegacy('dossier', []), 0, 'adoptLegacy() safely handles empty array');

  const firstCount = reg.adoptLegacy('dossier', legacyDossier);
  A.eq(firstCount, 2, 'adoptLegacy() adopts existing legacy functions');
  A.eq(reg.render('dossier', 'B'), [
    { sections: ['logbook:B'] },
    { sections: ['rewind:B'] }
  ], 'adopted legacy lanes preserve array order');

  // Re-calling adoptLegacy() is idempotent (e.g. called on rerender)
  A.eq(reg.adoptLegacy('dossier', legacyDossier), 0, 'repeated adoptLegacy() does not duplicate already-adopted lanes');
  A.eq(reg.list('dossier').length, 2, 'lane count stays exact after repeated adoptLegacy()');

  // Explicit new Wave 3A lane can sort before or after legacy lanes via order
  reg.register('dossier', 'brief', body => ({ sections: ['brief:' + body] }), 10);
  reg.register('dossier', 'footer', body => ({ sections: ['footer:' + body] }), 500);

  // Late push to legacy array is picked up on subsequent adoptLegacy()
  const lateAnon = body => ({ sections: ['late:' + body] });
  legacyDossier.push(lateAnon);
  A.eq(reg.adoptLegacy('dossier', legacyDossier), 1, 'late push to legacy array is adopted cleanly without duplicating prior entries');

  A.eq(reg.render('dossier', 'B').map(r => r.sections[0]), [
    'brief:B',
    'logbook:B',
    'rewind:B',
    'late:B',
    'footer:B'
  ], 'explicit order lanes and adopted legacy lanes interleave deterministically');
}

// 14. Browser global wiring in VM (simulating classic <script> load in frontend/index.html)
{
  const sandbox = { console };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'frontend', 'app', 'statebus.js'), 'utf8'), sandbox, { filename: 'statebus.js' });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'frontend', 'app', 'laneloader.js'), 'utf8'), sandbox, { filename: 'laneloader.js' });

  A.ok(sandbox.window.StateBus && typeof sandbox.window.StateBus.define === 'function' && typeof sandbox.window.StateBus.createStateBus === 'function',
    'browser load exposes window.StateBus singleton and createStateBus');
  A.ok(sandbox.window.LaneRegistry && typeof sandbox.window.LaneRegistry.register === 'function' && typeof sandbox.window.LaneRegistry.adoptLegacy === 'function',
    'browser load exposes window.LaneRegistry singleton and adoptLegacy');

  sandbox.window.StateBus.define('boot.ok', true);
  A.eq(sandbox.window.StateBus.get('boot.ok'), true, 'browser StateBus singleton works end-to-end');
  sandbox.window.LaneRegistry.register('testWin', 'a', () => 'ok', 10);
  A.eq(sandbox.window.LaneRegistry.render('testWin'), ['ok'], 'browser LaneRegistry singleton works end-to-end');
}

A.report('statebus.test');
