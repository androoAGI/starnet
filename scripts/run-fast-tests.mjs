#!/usr/bin/env node
/* Compatibility entry point for the canonical fast gate. The generic manifest runner also owns test/http.list,
   so list parsing, filtering, process isolation, failure reporting, and exit propagation cannot drift.
   Options are the runner's (--shard=K/N, --timings=<file>, --deadline=<ms>, --concurrency=<N>); every other
   argument is a substring filter. Defaults to bounded parallel execution (overridable via --concurrency=N or
   STARNET_TEST_CONCURRENCY=N; set =1 for strict sequential runs). */
import { cpus } from 'node:os';
import { parseArgs, parseConcurrency, runList } from './run-test-list.mjs';

let parsed;
try {
  parsed = parseArgs(['test/fast.list'].concat(process.argv.slice(2)));
  if (parsed.concurrency == null) {
    const envVal = process.env.STARNET_TEST_CONCURRENCY;
    parsed.concurrency = envVal != null && String(envVal).trim() !== ''
      ? parseConcurrency(envVal, 'STARNET_TEST_CONCURRENCY')
      : Math.max(1, Math.min(4, Math.floor(((cpus() || []).length || 4) / 2)));
  }
}
catch (error) { console.error(error.message); process.exit(1); }
process.exit(await runList(Object.assign(parsed, { label: 'run-fast-tests' })));
