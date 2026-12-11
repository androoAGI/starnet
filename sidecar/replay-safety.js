/* sidecar/replay-safety.js — MAY A FAILED ROUTINE RUN BE STARTED AGAIN FROM ITS FIRST TURN? (2026-12-10)

   THE GAP. A scheduled run that ends in a retryable failure (the provider stayed unreachable past the run's own
   in-run ladder, a reclaimed stale lease) is retried by the scheduler: 90 s, 4.5 min, 13.5 min later the SAME
   occurrence fires again. That retry is a new run from turn 0. Whatever the failed attempt had already done, it
   does again: the message is sent twice, the command runs twice, the file is appended twice. The idempotency
   ledger (idempotency-ledger.js) only stops a connector write whose arguments are byte-identical, and a retry is a
   fresh model run that writes its arguments anew.

   THE RULE. The fire's lease records every tool call that STARTED and is not repeatable (cron-driver
   noteLeaseEvent); a fire that recorded one gets no automatic retry (cron-store markRun): it settles as a failure
   that says so, and the next scheduled occurrence runs as usual. A call is REPEATABLE when doing it a second time
   cannot change anything more:
     - a host tool declared scope 'read' (the declared catalogue, tools/catalog.js: the same declaration the run uses);
     - todo and deliverable_note, whose whole effect is the run's own checklist and receipt;
     - routine.notepad when the call READS the notepad: its arguments, as the run announced them, parse as JSON whose
       own action is "read" (parsed, as the tool parses them: a duplicate key or a nested "action" cannot pass a write
       off as a read; arguments too long to be announced whole do not parse, and are not repeatable). A write changes
       what the retry would then read back;
     - a custom-connector call only when BOTH readings agree it reads: the host's verb classifier says "observe" AND
       the connector's own server declares the tool read-only. Either one alone is a guess (review round 1:
       update_status, confirm_payment_intent and check_out all read as "observe" by verb). This is deliberately narrow:
       a hyphenated verb (get-library-docs), a name the host had to shorten, or a server that declares nothing is not
       repeatable, and a routine that calls one gets no automatic retry.
   A routine that delegates (team.dispatch, team.spawn) or runs code (code.run) is held at that call, whatever the worker
   or the code then did: both are execute-scope. A routine's own pre-check script (job.script) is a command too, run by
   the host before the first model turn and outside the tool loop: the driver counts it from the moment it starts
   (cron-driver 'routine.script.start'), without asking this module.
   Anything else is not repeatable, and so is every name this module does not know (a plugin's tool, a tool added
   without a declaration, a connector that is not up): unknown means "it may have changed something".

   Pure: no clock, no fs.
   makeReplaySafety({ buildCatalog, connectorObserves?, connectorOf?, connectorToolInfo?, onError? }) -> { repeatable(name, argsSummary?) } */
'use strict';

// write-scope host tools that only touch the run's own checklist / receipt
const REPEATABLE_WRITES = { 'todo': 1, 'deliverable_note': 1 };
const CONNECTOR_RE = /^mcp__.+__.+$/i;
function notepadReads(argsSummary) {
  if (typeof argsSummary !== 'string' || !argsSummary) return false;
  let args = null;
  try { args = JSON.parse(argsSummary); } catch (e) { void e; return false; /* not whole JSON (clipped, or not JSON at all): not known to be a read */ }
  return !!args && typeof args === 'object' && !Array.isArray(args) && args.action === 'read';
}
const wireOf = n => String(n).replace(/\./g, '_');

function makeReplaySafety(deps) {
  const d = deps || {};
  const buildCatalog = typeof d.buildCatalog === 'function' ? d.buildCatalog : null;
  const connectorObserves = typeof d.connectorObserves === 'function' ? d.connectorObserves : null;   // (wireName) -> the verb classifier says it observes
  const connectorOf = typeof d.connectorOf === 'function' ? d.connectorOf : null;                     // (wireName) -> connector id
  const connectorToolInfo = typeof d.connectorToolInfo === 'function' ? d.connectorToolInfo : null;   // (id, tool) -> { readOnlyHint } | null
  const onError = typeof d.onError === 'function' ? d.onError : function () {};
  const note = function (e) { try { onError(e); } catch (e2) { void e2; /* the note itself failed: the answer stays the closed one */ } };
  let table = null;

  // name (dotted and wire form) -> 'read' | 'bookkeeping' | 'notepad' | 'changes'. Built once, on first use: the catalogue is the declarations, not a run.
  function names() {
    if (table) return table;
    const m = new Map();
    if (!buildCatalog) return m;
    try {
      const reg = buildCatalog();
      for (const t of reg.list()) {
        if (!t || !t.name) continue;
        const kind = t.scope === 'read' ? 'read' : REPEATABLE_WRITES[t.name] === 1 ? 'bookkeeping' : t.name === 'routine.notepad' ? 'notepad' : 'changes';
        m.set(String(t.name), kind);
        m.set(wireOf(t.name), kind);
      }
    } catch (e) {
      // no catalogue = nothing is known to be repeatable (fail closed), and not cached: the next call tries again
      note(e);
      return new Map();
    }
    table = m;
    return m;
  }

  function connectorReads(n) {
    if (!connectorObserves || !connectorOf || !connectorToolInfo) return false;
    try {
      if (connectorObserves(n) !== true) return false;
      const id = String(connectorOf(n) || '');
      if (!id) return false;
      const info = connectorToolInfo(id, n.slice(n.lastIndexOf('__') + 2));
      return !!(info && info.readOnlyHint === true);
    } catch (e) { note(e); return false; }
  }

  function repeatable(name, argsSummary) {
    const n = String(name == null ? '' : name);
    if (!n) return false;
    if (CONNECTOR_RE.test(n)) return connectorReads(n);
    const kind = names().get(n);
    if (kind === 'read' || kind === 'bookkeeping') return true;
    if (kind === 'notepad') return notepadReads(argsSummary);
    return false;
  }

  return { repeatable: repeatable };
}

module.exports = { makeReplaySafety, REPEATABLE_WRITES };
