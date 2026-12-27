/* sidecar/app-context.js — Scoped dependency, live-state, and lifecycle container for the StarNet sidecar.

   Wave 0B architectural foundation: replaces repeated 20-to-57-key `deps` bags across route/service factories
   and import-time module intervals with one explicit, testable `AppContext` created at composition time.

   Capabilities:
     ctx.provide(map, opts)           — register named services/helpers/constants once (throws on accidental clash
                                        unless opts.override === true)
     ctx.bindState(name, get, set)    — expose live mutable sidecar state via ctx.state[name] and optional
                                        compat accessors (getName/setName) without hand-wired closure bags
     ctx.sub(extra)                   — create a lightweight child view inheriting all ctx bindings + overrides
     ctx.onStart(fn)                  — register a boot hook executed once by ctx.start() (never at require time)
     ctx.addInterval(name, fn, ms, o) — register a named interval armed on ctx.start() and cleared on ctx.dispose()
     ctx.onDispose(fn)                — register a teardown hook executed by ctx.dispose()
     ctx.start() / ctx.dispose()      — deterministic lifecycle control (idempotent)
     ctx.has(key) / ctx.keys()        — introspection for tests and route factories

   Zero module-level mutable singletons: every createAppContext() call returns a completely isolated instance. */
'use strict';

const RESERVED = new Set([
  'provide', 'bindState', 'sub', 'onStart', 'addInterval', 'onDispose',
  'start', 'dispose', 'has', 'keys', 'state', 'intervals', 'started', 'disposed'
]);

function pascal(name) {
  const s = String(name || '');
  return s ? s[0].toUpperCase() + s.slice(1) : '';
}

function createAppContext(initial) {
  const provided = new Set();
  const state = Object.create(null);
  const startHooks = [];
  const intervalSpecs = [];
  const activeTimers = new Map();
  const disposeHooks = [];
  let started = false;
  let disposed = false;

  const ctx = {
    get started() { return started; },
    get disposed() { return disposed; },
    get state() { return state; },
    intervals() {
      return intervalSpecs.map(spec => ({
        name: spec.name,
        ms: spec.ms,
        active: activeTimers.has(spec.name)
      }));
    },
    has(key) {
      return provided.has(key) || Object.prototype.hasOwnProperty.call(ctx, key);
    },
    keys() {
      return Array.from(provided).sort();
    },
    provide(map, opts) {
      if (!map || typeof map !== 'object') return ctx;
      const override = !!(opts && opts.override === true);
      for (const key of Object.keys(map)) {
        if (RESERVED.has(key)) throw new Error('AppContext: cannot overwrite reserved member "' + key + '"');
        if (!override && provided.has(key)) throw new Error('AppContext: duplicate binding "' + key + '"');
        const desc = Object.getOwnPropertyDescriptor(map, key);
        if (desc && (typeof desc.get === 'function' || typeof desc.set === 'function')) {
          Object.defineProperty(ctx, key, {
            enumerable: true,
            configurable: true,
            get: desc.get,
            set: desc.set
          });
        } else {
          Object.defineProperty(ctx, key, {
            enumerable: true,
            configurable: true,
            writable: true,
            value: map[key]
          });
        }
        provided.add(key);
      }
      return ctx;
    },
    bindState(name, getter, setter, opts) {
      const key = String(name || '').trim();
      if (!key) throw new Error('AppContext.bindState: state name required');
      if (typeof getter !== 'function') throw new Error('AppContext.bindState("' + key + '"): getter must be a function');
      const compat = !opts || opts.compat !== false;
      Object.defineProperty(state, key, {
        enumerable: true,
        configurable: true,
        get: getter,
        set: typeof setter === 'function' ? setter : undefined
      });
      if (compat) {
        const cap = pascal(key);
        const getKey = (opts && opts.getKey) || ('get' + cap);
        const setKey = (opts && opts.setKey) || ('set' + cap);
        const bindings = { [getKey]: getter };
        if (typeof setter === 'function') bindings[setKey] = setter;
        ctx.provide(bindings, { override: !!(opts && opts.override) });
      }
      return ctx;
    },
    sub(extra) {
      const child = Object.create(ctx);
      if (extra && typeof extra === 'object') {
        for (const key of Object.keys(extra)) {
          const desc = Object.getOwnPropertyDescriptor(extra, key);
          if (desc) Object.defineProperty(child, key, desc);
        }
      }
      return child;
    },
    onStart(fn) {
      if (typeof fn !== 'function') throw new Error('AppContext.onStart: hook must be a function');
      startHooks.push(fn);
      if (started && !disposed) fn(ctx);
      return ctx;
    },
    addInterval(name, fn, ms, opts) {
      const label = String(name || '').trim() || ('interval_' + intervalSpecs.length);
      if (typeof fn !== 'function') throw new Error('AppContext.addInterval("' + label + '"): callback must be a function');
      const delay = Math.max(1, Math.floor(Number(ms) || 0));
      const spec = {
        name: label,
        fn,
        ms: delay,
        unref: !opts || opts.unref !== false,
        immediate: !!(opts && opts.immediate === true)
      };
      intervalSpecs.push(spec);
      if (started && !disposed) armInterval(spec);
      return ctx;
    },
    onDispose(fn) {
      if (typeof fn !== 'function') throw new Error('AppContext.onDispose: hook must be a function');
      disposeHooks.push(fn);
      return ctx;
    },
    start() {
      if (started || disposed) return ctx;
      started = true;
      for (const spec of intervalSpecs) armInterval(spec);
      for (const fn of startHooks) fn(ctx);
      return ctx;
    },
    dispose() {
      if (disposed) return ctx;
      disposed = true;
      for (const [, handle] of activeTimers) clearInterval(handle);
      activeTimers.clear();
      for (let i = disposeHooks.length - 1; i >= 0; i--) {
        try { disposeHooks[i](ctx); }
        catch (e) { if (typeof ctx.failNote === 'function') ctx.failNote('appContext.dispose', e); }
      }
      return ctx;
    }
  };

  function armInterval(spec) {
    if (activeTimers.has(spec.name)) return;
    if (spec.immediate) spec.fn();
    const handle = setInterval(spec.fn, spec.ms);
    if (spec.unref && handle && typeof handle.unref === 'function') handle.unref();
    activeTimers.set(spec.name, handle);
  }

  if (initial && typeof initial === 'object') ctx.provide(initial);
  return ctx;
}

module.exports = { createAppContext };
