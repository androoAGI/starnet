/* node test/estop-sample-hub.test.js — E-STOP reaches the whole-line SAMPLE run (conveyor sweep 2026-09-25).

   The sample hub (POST /api/routing/sample) drives a REAL entry run plus every chained stage inside its own
   inflight record, exactly like a channel hub. handleHalt and the process-fault quiesce both killAll() a list of
   hub inflight maps — and the sample hub was missing from both, so an E-STOP left a running sample spending.
   Locks: both kill sites include the sample hub's inflight map, and killAll really aborts a hub-shaped record. */
'use strict';
const { readSidecarSource } = require('./helpers/source');
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const { killAll } = require('../sidecar/halt.js');

const src = readSidecarSource();
function body(name) {
  const i = src.indexOf('\nfunction ' + name + '(');
  A.ok(i >= 0, name + ' exists');
  const j = src.indexOf('\n}\n', i);
  return src.slice(i, j);
}
const halt = body('handleHalt');
A.ok(halt.includes('const sampleInflights = sampleRuns.halt();'), 'handleHalt gathers every sample hub');
A.ok(/killAll\([^)]*\.\.\.sampleInflights\)/.test(halt), 'handleHalt passes every map to killAll');
const quiesce = body('quiesceForProcessFault');
A.ok(quiesce.includes("contain('sample', () => { const hubs = sampleRuns.halt('fault'); markFaulted(...hubs); killAll(null, ...hubs);"),
  'process-fault containment marks and stops every manual run');
const registry = require('../sidecar/routing/manual-runs').makeManualRuns();
const hub = { _internals:{ inflight:new Map() } }, owned={hub}, checking={};
registry.begin(owned); registry.begin(checking);
A.ok(registry.halt('fault')[0]===hub._internals.inflight && owned.stopRequested && checking.stopRequested &&
  [owned,checking].every(r=>r.stopCause==='fault'),'fault includes preflights and keeps the cause');

// the hub record shape the sample hub keeps ({ runId, abort, endReason }) is what killAll aborts
let aborted = 0;
const rec = { runId: 'r1', abort: { abort: () => { aborted++; } }, endReason: null };
const n = killAll(null, new Map([['sample', rec]]));
A.eq(n, 1, 'killAll counts the sample run');
A.eq(aborted, 1, 'and aborts it');
A.ok(rec.endReason === 'halted', 'the record is marked so the hub abandons its reply');

A.report('estop-sample-hub.test');
