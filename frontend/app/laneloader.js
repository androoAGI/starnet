/* STARNET — laneloader.js : unified, order-independent window/panel lane registry.

   Wave 0C architectural foundation: replaces implicit <script>-order push arrays (window.DossierLanes,
   window.AbilityLanes, AutomationWindow.registerLane) with deterministic (order, registrationIndex)
   sorting, idempotent replacement by (winKey, id), error-isolated rendering, and adoptLegacy() so
   existing consumers can migrate incrementally without a flag-day rewrite.
   Browser global: window.LaneRegistry (and lexical global LaneRegistry). Node/CJS: module.exports = LaneRegistry. */
'use strict';

const LaneRegistry = (() => {
  const DEFAULT_ORDER = 100;

  function assertKey(val, label) {
    if (typeof val !== 'string' || !val.length) {
      throw new TypeError('LaneRegistry: ' + label + ' must be a non-empty string');
    }
  }

  function assertOrder(order) {
    if (order === undefined) return DEFAULT_ORDER;
    if (typeof order !== 'number' || !Number.isFinite(order)) {
      throw new TypeError('LaneRegistry: order must be a finite number');
    }
    return order;
  }

  function defaultOnError(err, ctx) {
    if (typeof console !== 'undefined' && console && typeof console.warn === 'function') {
      console.warn('[LaneRegistry]', ctx && ctx.winKey ? (ctx.winKey + '/' + ctx.id) : '', err);
    }
  }

  function createLaneRegistry(opts) {
    const o = opts || {};
    const onError = typeof o.onError === 'function' ? o.onError : defaultOnError;
    const buckets = new Map();     // winKey -> Map<id, { winKey, id, fn, order, index }>
    const legacySeen = new Map();  // winKey -> WeakMap<fn, id>
    let seq = 0;

    function reportError(err, ctx) {
      try {
        onError(err, ctx);
      } catch (_) {
        // Error reporter failures stay isolated from remaining lanes.
      }
    }

    function register(winKey, id, fn, order) {
      assertKey(winKey, 'winKey');
      assertKey(id, 'id');
      if (typeof fn !== 'function') {
        throw new TypeError('LaneRegistry.register: fn must be a function');
      }
      const ord = assertOrder(order);
      let bucket = buckets.get(winKey);
      if (!bucket) {
        bucket = new Map();
        buckets.set(winKey, bucket);
      }
      const existing = bucket.get(id);
      const index = existing ? existing.index : (++seq);
      bucket.set(id, { winKey, id, fn, order: ord, index });
      return function unregisterHandle() {
        const b = buckets.get(winKey);
        if (!b) return false;
        const cur = b.get(id);
        if (!cur || cur.fn !== fn) return false;
        b.delete(id);
        if (!b.size) buckets.delete(winKey);
        return true;
      };
    }

    function list(winKey) {
      assertKey(winKey, 'winKey');
      const bucket = buckets.get(winKey);
      if (!bucket || !bucket.size) return [];
      const rows = Array.from(bucket.values());
      rows.sort((a, b) => (a.order - b.order) || (a.index - b.index));
      return rows.map(r => ({
        winKey: r.winKey,
        id: r.id,
        fn: r.fn,
        order: r.order,
        index: r.index
      }));
    }

    function render(winKey) {
      assertKey(winKey, 'winKey');
      const args = Array.prototype.slice.call(arguments, 1);
      const lanes = list(winKey);
      const out = [];
      for (let i = 0; i < lanes.length; i++) {
        const lane = lanes[i];
        try {
          const res = lane.fn.apply(null, args);
          if (res !== null && res !== undefined) out.push(res);
        } catch (err) {
          reportError(err, { winKey, id: lane.id, order: lane.order });
        }
      }
      return out;
    }

    function has(winKey, id) {
      assertKey(winKey, 'winKey');
      assertKey(id, 'id');
      const bucket = buckets.get(winKey);
      return !!(bucket && bucket.has(id));
    }

    function unregister(winKey, id) {
      assertKey(winKey, 'winKey');
      assertKey(id, 'id');
      const bucket = buckets.get(winKey);
      if (!bucket || !bucket.has(id)) return false;
      bucket.delete(id);
      if (!bucket.size) buckets.delete(winKey);
      return true;
    }

    function clear(winKey) {
      if (winKey !== undefined) {
        assertKey(winKey, 'winKey');
        buckets.delete(winKey);
        legacySeen.delete(winKey);
        return;
      }
      buckets.clear();
      legacySeen.clear();
      seq = 0;
    }

    function windows() {
      return Array.from(buckets.keys()).sort();
    }

    function adoptLegacy(winKey, legacyArray, adoptOpts) {
      assertKey(winKey, 'winKey');
      if (!Array.isArray(legacyArray) || !legacyArray.length) return 0;
      const ao = adoptOpts || {};
      const baseOrder = assertOrder(ao.baseOrder);
      const prefix = typeof ao.prefix === 'string' && ao.prefix.length ? ao.prefix : 'legacy:';
      let seen = legacySeen.get(winKey);
      if (!seen) {
        seen = new WeakMap();
        legacySeen.set(winKey, seen);
      }
      let adopted = 0;
      for (let i = 0; i < legacyArray.length; i++) {
        const item = legacyArray[i];
        let fn = null;
        let explicitId = null;
        let ord = baseOrder;
        if (typeof item === 'function') {
          fn = item;
        } else if (item && typeof item === 'object' && typeof item.fn === 'function') {
          fn = item.fn;
          if (typeof item.id === 'string' && item.id.length) explicitId = item.id;
          if (item.order !== undefined) ord = assertOrder(item.order);
        } else {
          continue;
        }
        const prevId = seen.get(fn);
        if (prevId && has(winKey, prevId)) continue;
        let id = explicitId || prevId;
        if (!id) {
          const baseName = fn.name ? (prefix + fn.name) : (prefix + 'lane-' + i);
          id = baseName;
          let suffix = 1;
          while (has(winKey, id)) {
            id = baseName + '-' + (suffix++);
          }
        }
        seen.set(fn, id);
        register(winKey, id, fn, ord);
        adopted++;
      }
      return adopted;
    }

    return {
      register,
      list,
      render,
      has,
      unregister,
      clear,
      adoptLegacy,
      windows
    };
  }

  const singleton = createLaneRegistry();
  singleton.createLaneRegistry = createLaneRegistry;
  singleton.LaneRegistry = singleton;
  return singleton;
})();

if (typeof window !== 'undefined') window.LaneRegistry = LaneRegistry;
if (typeof module !== 'undefined' && module.exports) module.exports = LaneRegistry;
