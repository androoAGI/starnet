/* sidecar/replay-safety.js — MAY A FAILED ROUTINE RUN BE STARTED AGAIN FROM ITS FIRST TURN? (2026-12-10)

   THE GAP. A scheduled run that ends in a retryable failure (the provider stayed unreachable past the run's own
   in-run ladder, a reclaimed stale lease) is retried by the scheduler: 90 s, 4.5 min, 13.5 min later the SAME
   occurrence fires again. That retry is a new run from turn 0. Whatever the failed attempt had already done, it
   does again: the message is sent twice, the command runs twice, the file is appended twice. The only work a
   retry does not repeat is a custom-connector write, which the idempotency ledger remembers per occurrence
   (idempotency-ledger.js, cron-store occurrenceScope).

   THE RULE. The fire's lease records every tool call that STARTED and is not repeatable (cron-driver
   noteLeaseEvent); a fire that recorded one gets no automatic retry (cron-store markRun): it settles as a failure
   that says so, and the next scheduled occurrence runs as usual. A call is REPEATABLE when doing it a second time
   cannot change anything more:
     - a host tool declared scope 'read' (the declared catalogue, tools/catalog.js: the same declaration the run uses);
     - one of the few write-scope host tools whose whole effect is the run's or the routine's own bookkeeping;
     - a custom-connector call the idempotency ledger already protects on a retry of the same occurrence: an
       observation, or a write (a write that succeeded is answered from the ledger, one that may have landed is held
       until a read verified it). A connector's command execution is NOT protected (the ledger never records it).
   Anything else is not repeatable, and so is every name this module does not know (a plugin's tool, a tool added
   without a declaration): unknown means "it may have changed something".

   Pure: no clock, no fs. makeReplaySafety({ buildCatalog, connectorRole?, onError? }) -> { repeatable(name) } */
'use strict';

// write-scope host tools that only touch the run's own checklist / receipt or the routine's own notepad
const REPEATABLE_WRITES = { 'todo': 1, 'deliverable_note': 1, 'routine.notepad': 1 };
const CONNECTOR_RE = /^mcp__.+__.+$/i;
const wireOf = n => String(n).replace(/\./g, '_');

function makeReplaySafety(deps) {
  const d = deps || {};
  const buildCatalog = typeof d.buildCatalog === 'function' ? d.buildCatalog : null;
  // 'observe' | 'write' (a write the ledger dedupes) | '' (anything else, command execution included)
  const connectorRole = typeof d.connectorRole === 'function' ? d.connectorRole : function () { return ''; };
  const onError = typeof d.onError === 'function' ? d.onError : function () {};
  let table = null;

  // name (dotted and wire form) -> true when repeatable. Built once, on first use: the catalogue is the declarations, not a run.
  function names() {
    if (table) return table;
    const m = new Map();
    if (!buildCatalog) return m;
    try {
      const reg = buildCatalog();
      for (const t of reg.list()) {
        if (!t || !t.name) continue;
        const ok = t.scope === 'read' || REPEATABLE_WRITES[t.name] === 1;
        m.set(String(t.name), ok);
        m.set(wireOf(t.name), ok);
      }
    } catch (e) {
      // no catalogue = nothing is known to be repeatable (fail closed), and not cached: the next call tries again
      try { onError(e); } catch (e2) { /* the note itself failed: the answer below is still the closed one */ void e2; }
      return new Map();
    }
    table = m;
    return m;
  }

  function repeatable(name) {
    const n = String(name == null ? '' : name);
    if (!n) return false;
    if (CONNECTOR_RE.test(n)) { const role = connectorRole(n); return role === 'observe' || role === 'write'; }
    return names().get(n) === true;
  }

  return { repeatable: repeatable };
}

module.exports = { makeReplaySafety, REPEATABLE_WRITES };
