/* STARNET — statebus.js : lightweight, zero-dependency, deterministic reactive StateBus for frontend stores.

   Wave 0C architectural foundation: gives frontend stores a single predictable state-topic registry with
   validation, Object.is dedupe, shallow object patching, re-entrant batch coalescing, wildcard observation,
   isolated listener error handling, clean reset, and an optional bridge to U.bus.
   Browser global: window.StateBus (and lexical global StateBus). Node/CJS: module.exports = StateBus. */
'use strict';

const StateBus = (() => {
  function isPlainObject(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
    const proto = Object.getPrototypeOf(v);
    return proto === Object.prototype || proto === null;
  }

  function cloneInitial(v, seen) {
    if (v === null || typeof v !== 'object') return v;
    const refs = seen || new WeakMap();
    if (refs.has(v)) return refs.get(v);
    if (Array.isArray(v)) {
      const arr = [];
      refs.set(v, arr);
      for (let i = 0; i < v.length; i++) arr[i] = cloneInitial(v[i], refs);
      return arr;
    }
    if (isPlainObject(v)) {
      const out = Object.getPrototypeOf(v) === null ? Object.create(null) : {};
      refs.set(v, out);
      const keys = Object.keys(v);
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        out[k] = cloneInitial(v[k], refs);
      }
      return out;
    }
    return v;
  }

  function assertTopicName(topic, allowWildcard) {
    if (typeof topic !== 'string' || !topic.length) {
      throw new TypeError('StateBus: topic must be a non-empty string');
    }
    if (!allowWildcard && topic === '*') {
      throw new TypeError('StateBus: "*" is reserved for wildcard listeners');
    }
  }

  function runValidator(topic, validate, next, prev) {
    if (!validate) return;
    const res = validate(next, prev);
    if (res === false) {
      throw new Error('StateBus: validation rejected value for topic "' + topic + '"');
    }
    if (res && typeof res === 'object' && res.ok === false) {
      throw new Error(String(res.error || ('StateBus: validation rejected value for topic "' + topic + '"')));
    }
  }

  function defaultOnError(err, ctx) {
    if (typeof console !== 'undefined' && console && typeof console.warn === 'function') {
      console.warn('[StateBus]', ctx && ctx.topic ? ctx.topic : '', err);
    }
  }

  function createStateBus(opts) {
    const o = opts || {};
    const onError = typeof o.onError === 'function' ? o.onError : defaultOnError;
    const store = new Map();       // topic -> { value, initial, validate }
    const listeners = new Map();   // topic (or '*') -> Set<fn>
    const pending = new Map();     // topic -> { prev, next, meta, forced }
    let batchDepth = 0;

    function reportError(err, ctx) {
      try {
        onError(err, ctx);
      } catch (_) {
        // An error inside the error reporter must never crash the bus or skip remaining listeners.
      }
    }

    function deliver(topic, next, prev, meta) {
      const direct = listeners.get(topic);
      if (direct && direct.size) {
        const snap = Array.from(direct);
        for (let i = 0; i < snap.length; i++) {
          try { snap[i](next, prev, meta); }
          catch (err) { reportError(err, { topic, wildcard: false }); }
        }
      }
      const wild = listeners.get('*');
      if (wild && wild.size) {
        const snap = Array.from(wild);
        for (let i = 0; i < snap.length; i++) {
          try { snap[i](topic, next, prev, meta); }
          catch (err) { reportError(err, { topic, wildcard: true }); }
        }
      }
    }

    function flushPending() {
      if (!pending.size) return;
      const items = Array.from(pending.entries());
      pending.clear();
      for (let i = 0; i < items.length; i++) {
        const topic = items[i][0];
        const entry = items[i][1];
        if (!entry.forced && Object.is(entry.prev, entry.next)) continue;
        deliver(topic, entry.next, entry.prev, entry.meta);
      }
    }

    function define(topic, initial, defOpts) {
      assertTopicName(topic, false);
      const d = defOpts || {};
      if (d.validate !== undefined && d.validate !== null && typeof d.validate !== 'function') {
        throw new TypeError('StateBus.define: validate must be a function');
      }
      if (store.has(topic) && !d.replace) {
        throw new Error('StateBus.define: topic "' + topic + '" is already defined');
      }
      const validate = d.validate || null;
      runValidator(topic, validate, initial, undefined);
      store.set(topic, {
        value: initial,
        initial: cloneInitial(initial),
        validate
      });
      return api;
    }

    function has(topic) {
      return store.has(topic);
    }

    function get(topic) {
      const entry = store.get(topic);
      return entry ? entry.value : undefined;
    }

    function set(topic, next, meta) {
      assertTopicName(topic, false);
      let entry = store.get(topic);
      const prev = entry ? entry.value : undefined;
      if (entry && entry.validate) {
        runValidator(topic, entry.validate, next, prev);
      }
      const force = !!(meta && meta.force);
      if (!force && entry && Object.is(prev, next)) return false;
      if (!force && !entry && next === undefined) return false;
      if (!entry) {
        entry = { value: next, initial: undefined, validate: null };
        store.set(topic, entry);
      } else {
        entry.value = next;
      }
      if (batchDepth > 0) {
        const cur = pending.get(topic);
        pending.set(topic, {
          prev: cur ? cur.prev : prev,
          next,
          meta,
          forced: (cur ? cur.forced : false) || force
        });
      } else {
        deliver(topic, next, prev, meta);
      }
      return true;
    }

    function patch(topic, partial, meta) {
      assertTopicName(topic, false);
      if (!isPlainObject(partial)) {
        throw new TypeError('StateBus.patch: partial must be a plain object');
      }
      const entry = store.get(topic);
      const prev = entry ? entry.value : undefined;
      if (prev !== undefined && prev !== null && !isPlainObject(prev)) {
        throw new TypeError('StateBus.patch: topic "' + topic + '" does not hold a plain object');
      }
      const base = prev == null ? {} : prev;
      const keys = Object.keys(partial);
      const force = !!(meta && meta.force);
      let changed = false;
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (!Object.prototype.hasOwnProperty.call(base, k) || !Object.is(base[k], partial[k])) {
          changed = true;
          break;
        }
      }
      if (!changed && !force) return false;
      const next = Object.assign({}, base, partial);
      return set(topic, next, meta);
    }

    function on(topic, fn) {
      assertTopicName(topic, true);
      if (typeof fn !== 'function') {
        throw new TypeError('StateBus.on: listener must be a function');
      }
      let setForTopic = listeners.get(topic);
      if (!setForTopic) {
        setForTopic = new Set();
        listeners.set(topic, setForTopic);
      }
      setForTopic.add(fn);
      let active = true;
      return function unsubscribe() {
        if (!active) return;
        active = false;
        const s = listeners.get(topic);
        if (!s) return;
        s.delete(fn);
        if (!s.size) listeners.delete(topic);
      };
    }

    function once(topic, fn) {
      assertTopicName(topic, true);
      if (typeof fn !== 'function') {
        throw new TypeError('StateBus.once: listener must be a function');
      }
      let off = null;
      const wrapped = function () {
        if (off) off();
        return fn.apply(null, arguments);
      };
      off = on(topic, wrapped);
      return off;
    }

    function batch(fn) {
      if (typeof fn !== 'function') {
        throw new TypeError('StateBus.batch: callback must be a function');
      }
      batchDepth++;
      try {
        return fn();
      } finally {
        batchDepth--;
        if (batchDepth === 0) flushPending();
      }
    }

    function topics() {
      return Array.from(store.keys()).sort();
    }

    function snapshot() {
      const out = {};
      const keys = topics();
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        out[k] = store.get(k).value;
      }
      return out;
    }

    function reset(topic) {
      if (topic !== undefined) {
        assertTopicName(topic, false);
        const entry = store.get(topic);
        if (!entry) return false;
        set(topic, cloneInitial(entry.initial), { reset: true });
        return true;
      }
      batch(() => {
        const keys = topics();
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i];
          const entry = store.get(k);
          if (entry) set(k, cloneInitial(entry.initial), { reset: true });
        }
      });
      return true;
    }

    function bridge(eventBus, bridgeOpts) {
      if (!eventBus || typeof eventBus.emit !== 'function') {
        throw new TypeError('StateBus.bridge: eventBus must expose emit(event, data)');
      }
      const bo = bridgeOpts || {};
      const prefix = typeof bo.prefix === 'string' ? bo.prefix : 'state:';
      const allow = Array.isArray(bo.topics)
        ? new Set(bo.topics)
        : (bo.topics instanceof Set ? bo.topics : null);
      return on('*', (topic, next, prev, meta) => {
        if (allow && !allow.has(topic)) return;
        eventBus.emit(prefix + topic, { topic, value: next, prev, meta });
      });
    }

    const api = {
      define,
      has,
      get,
      set,
      patch,
      on,
      once,
      batch,
      topics,
      snapshot,
      reset,
      bridge
    };
    return api;
  }

  const singleton = createStateBus();
  singleton.createStateBus = createStateBus;
  singleton.StateBus = singleton;
  return singleton;
})();

if (typeof window !== 'undefined') window.StateBus = StateBus;
if (typeof module !== 'undefined' && module.exports) module.exports = StateBus;
