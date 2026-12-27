/* sidecar/concurrency.js — the admission gate that bounds how many DISTINCT agents may have paid
   runs in flight at once. Multi-agent's one genuinely new runaway-cost hole: N summoned agents each
   burning tokens concurrently. The cross-run budget pools (budget.js) already cap aggregate $ — this
   caps the FAN-OUT, so a Commander who summons a crew can't accidentally light up ten parallel loops.

   Gate semantics (load-bearing): the cap is on the number of distinct agentIds with ≥1 in-flight run,
   NOT on total runs. A second run of an ALREADY-admitted agent is always allowed (it consumes no new
   slot) — so a single agent's own back-to-back/queued work never self-blocks. Only a NEW agent that
   would push the distinct-agent count over `max` is refused.

   Reserved interactive slots (optional `reserveInteractive`, default 0):
   - Protects interactive chat runs from starvation when background runs (cron/routines, loops,
     nightshift, proactive) saturate the concurrency cap.
   - Clamping: when `max <= 0` (unlimited) or `max === 1`, effective `reserved = 0` (at `max === 1`,
     reserving 1 slot would permanently starve all background work). When `max >= 2`,
     `reserved = Math.min(Math.floor(reserveInteractive), max - 1)` so background always retains at
     least 1 slot (`max - reserved >= 1`).
   - Background admission (`!entryOpts?.interactive`): a new distinct background agent is admitted
     only when `active() < max` AND `activeBackground() < max - reserved`.
   - Interactive admission (`entryOpts?.interactive === true`): a new distinct interactive agent is
     admitted whenever `active() < max` (interactive runs may use both reserved and shared slots).
   - Per-agent `{ total, interactive }` refcounts track mixed concurrent runs on the same agent and
     always drop to 0 when `total` hits 0 (even when `leave(agentId)` is called without `leaveOpts`).
   - Backwards-compatible: 1-arg `tryEnter(agentId)` defaults to `{ interactive: false }`, and when
     `reserveInteractive` is omitted or 0, behavior is identical to the unreserved gate.

   makeConcurrencyGate({ max, reserveInteractive }) -> {
     tryEnter(agentId, entryOpts) -> boolean, // refcount++ for agentId; false if a NEW agent is over cap
     leave(agentId, leaveOpts),               // refcount--; drops the agent's slot at zero
     canAdmit(agentId, entryOpts) -> boolean, // pure read-only preview of tryEnter(agentId, entryOpts)
     active() -> int,                         // distinct agents currently in flight
     activeInteractive() -> int,              // distinct in-flight agents with >= 1 interactive run
     activeBackground() -> int,               // distinct in-flight agents with 0 interactive runs
     inFlight(agentId) -> int,                // this agent's in-flight run count
     max() -> int,                            // 0 = unlimited
     reservedInteractive() -> int             // effective reserved interactive slots (0 if max <= 1 or unset)
   }
   PURE/stateful-local: no clock, no IO, no emit. The host pairs tryEnter (admission) with leave (in a
   finally) so a slot is always released, even on an early-return or a throw. */
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { (root.SK = root.SK || {}).concurrency = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function normId(agentId) {
    return String(agentId == null ? '' : agentId);
  }

  function makeConcurrencyGate(opts) {
    opts = opts || {};
    // 0 / Infinity / absent / non-positive = UNLIMITED (mirrors budget.js capOf: a missing cap never governs).
    const max = (typeof opts.max === 'number' && isFinite(opts.max) && opts.max > 0) ? Math.floor(opts.max) : 0;
    const rawReserved = (typeof opts.reserveInteractive === 'number' && isFinite(opts.reserveInteractive) && opts.reserveInteractive > 0)
      ? Math.floor(opts.reserveInteractive)
      : 0;
    // Clamp: unlimited (max === 0) needs no reservation; max === 1 cannot reserve without starving background;
    // max >= 2 reserves at most max - 1 so background always keeps at least 1 slot.
    const reserved = (max >= 2) ? Math.min(rawReserved, max - 1) : 0;
    const counts = new Map();   // agentId -> { total, interactive } (the slot is the KEY, not the count)

    function active() { return counts.size; }

    function activeInteractive() {
      let n = 0;
      for (const e of counts.values()) if (e.interactive > 0) n++;
      return n;
    }

    function activeBackground() {
      return counts.size - activeInteractive();
    }

    function canAdmit(agentId, entryOpts) {
      const id = normId(agentId);
      if (counts.has(id)) return true;                                          // already admitted → no new slot
      if (!max) return true;                                                    // unlimited
      if (counts.size >= max) return false;                                     // a NEW distinct agent over the cap
      const interactive = Boolean(entryOpts && entryOpts.interactive);
      if (!interactive && reserved > 0 && activeBackground() >= (max - reserved)) return false;
      return true;
    }

    function tryEnter(agentId, entryOpts) {
      const id = normId(agentId);
      const interactive = Boolean(entryOpts && entryOpts.interactive);
      const existing = counts.get(id);
      if (existing) {
        existing.total += 1;
        if (interactive) existing.interactive += 1;
        return true;                                                            // already admitted → no new slot
      }
      if (!canAdmit(id, entryOpts)) return false;
      counts.set(id, { total: 1, interactive: interactive ? 1 : 0 });
      return true;
    }

    function leave(agentId, leaveOpts) {
      const id = normId(agentId);
      const existing = counts.get(id);
      if (!existing) return;                       // unbalanced leave (e.g. a refused run) is a harmless no-op
      if (existing.total <= 1) { counts.delete(id); return; }
      existing.total -= 1;
      if (leaveOpts && leaveOpts.interactive) {
        if (existing.interactive > 0) existing.interactive -= 1;
      }
      if (existing.interactive > existing.total) existing.interactive = existing.total;
    }

    function inFlight(agentId) {
      const existing = counts.get(normId(agentId));
      return existing ? existing.total : 0;
    }

    return {
      tryEnter,
      leave,
      canAdmit,
      active,
      activeInteractive,
      activeBackground,
      inFlight,
      max() { return max; },
      reservedInteractive() { return reserved; }
    };
  }

  return { makeConcurrencyGate };
});
