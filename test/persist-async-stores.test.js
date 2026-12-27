/* node test/persist-async-stores.test.js — Wave 2H tests for writeAtomicAsync, replaceJsonAsync,
   createJsonStore, createJsonlLedger, and async makeDurableJsonStore. */
'use strict';
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const A = require('./_assert.js');
const persist = require('../sidecar/persist/index.js');
const { makeDurableJsonStore } = require('../sidecar/durable-store.js');

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-persist-async-'));
  try {
    // 1. writeAtomicAsync: real fs write + datasync + rename + no leftover temp
    {
      const target = path.join(tmp, 'atomic.json');
      await persist.writeAtomicAsync({ fs, fsp, path }, target, JSON.stringify({ v: 1 }));
      A.eq(JSON.parse(fs.readFileSync(target, 'utf8')), { v: 1 }, 'writeAtomicAsync writes durable JSON');
      const temps = fs.readdirSync(tmp).filter(n => n.includes('.tmp'));
      A.eq(temps, [], 'writeAtomicAsync leaves zero temp files behind on success');
    }

    // 2. writeAtomicAsync: datasync strictly precedes rename, and EBUSY retries succeed
    {
      const ops = [];
      let renameAttempts = 0;
      const fakeFsp = {
        async open(p, flags, mode) {
          ops.push('open:' + flags + ':' + (mode != null ? mode.toString(8) : 'default'));
          return {
            async write(buf, off, len) { ops.push('write:' + len); return { bytesWritten: len }; },
            async datasync() { ops.push('datasync'); },
            async sync() { ops.push('sync'); },
            async close() { ops.push('close'); }
          };
        },
        async rename() {
          renameAttempts++;
          ops.push('rename:' + renameAttempts);
          if (renameAttempts < 3) {
            const err = new Error('busy');
            err.code = 'EBUSY';
            throw err;
          }
        },
        async unlink() { ops.push('unlink'); }
      };
      await persist.writeAtomicAsync({
        fsp: fakeFsp,
        path,
        sleep: async () => {},
        randomTmpId: () => 'abc123'
      }, path.join(tmp, 'retry.json'), 'hello');
      A.ok(ops.indexOf('datasync') < ops.indexOf('rename:1'), 'datasync runs strictly before rename');
      A.eq(renameAttempts, 3, 'EBUSY rename retries until success');
      A.eq(ops[0], 'open:w:600', 'defaults to private 0600 file mode');
    }

    // 3. writeAtomicAsync: cleans up temp on failure
    {
      let unlinked = null;
      const fakeFsp = {
        async open(p) {
          return {
            async write(buf, off, len) { return { bytesWritten: len }; },
            async datasync() { throw new Error('disk-full'); },
            async close() {}
          };
        },
        async rename() { throw new Error('should not rename after datasync failure'); },
        async unlink(p) { unlinked = p; }
      };
      let failed = null;
      try {
        await persist.writeAtomicAsync({ fsp: fakeFsp, path, randomTmpId: () => 'dead01' }, path.join(tmp, 'fail.json'), 'data');
      } catch (e) { failed = e; }
      A.ok(!!failed && /disk-full/.test(failed.message), 'datasync failure is surfaced');
      A.ok(typeof unlinked === 'string' && unlinked.includes('dead01'), 'failed write unlinks its temp file');
    }

    // 4. createJsonStore: load/saveAsync/update serialization + .bak recovery + signature
    {
      const file = path.join(tmp, 'sub', 'state.json');
      const store = persist.createJsonStore({
        fs, fsp, path, file,
        defaults: () => ({ count: 0, items: [] }),
        normalize: v => ({ count: Number(v && v.count) || 0, items: Array.isArray(v && v.items) ? v.items : [] }),
        tag: 'test-store'
      });
      A.eq(store.exists(), false, 'store reports absent before first save');
      A.eq(store.load(), { count: 0, items: [] }, 'absent store returns normalized defaults');

      await store.saveAsync({ count: 1, items: ['a'] });
      A.eq(store.exists(), true, 'store exists after saveAsync');
      const sig1 = store.signature();
      A.ok(typeof sig1 === 'string' && sig1.length > 0, 'signature returns non-null stat token');

      // 8 concurrent updates must serialize cleanly without losing any increment
      await Promise.all(Array.from({ length: 8 }, (_, idx) =>
        store.update(async cur => ({ count: cur.count + 1, items: cur.items.concat('i' + idx) }))
      ));
      const final = store.load();
      A.eq(final.count, 9, '8 concurrent update() calls preserve every increment');
      A.eq(final.items.length, 9, '8 concurrent update() calls preserve every appended item');
      const sig2 = store.signature();
      A.ok(sig2 !== sig1, 'signature changes after updates');

      // Corrupt main -> recovers cleanly from .bak and quarantines corrupt main
      fs.writeFileSync(file, '{broken-json', 'utf8');
      const recovered = store.load();
      A.ok(recovered.count >= 8, 'corrupt main recovers last-known-good .bak (' + recovered.count + ')');
      const quarantines = fs.readdirSync(path.dirname(file)).filter(n => n.includes('.corrupt-'));
      A.ok(quarantines.length >= 1, 'corrupt main is quarantined aside rather than silently dropped');
    }

    // 5. createJsonlLedger: appendAsync, corrupt tail tolerance, compactAsync trimming
    {
      const file = path.join(tmp, 'ledger', 'events.jsonl');
      const ledger = persist.createJsonlLedger({ fs, fsp, path, file, maxEntries: 3, tag: 'test-ledger' });
      A.eq(ledger.readAll(), [], 'absent ledger reads empty');
      await Promise.all([
        ledger.appendAsync({ n: 1 }),
        ledger.appendAsync({ n: 2 }),
        ledger.appendAsync({ n: 3 }),
        ledger.appendAsync({ n: 4 })
      ]);
      // Simulate truncated crash line at EOF
      fs.appendFileSync(file, '{"n":5, "trun', 'utf8');
      const withStats = ledger.readAll({ withStats: true });
      A.eq(withStats.entries.length, 4, 'readAll recovers all 4 valid entries despite truncated trailing line');
      A.eq(withStats.corruptLines, 1, 'readAll reports 1 corrupt line');
      A.eq(ledger.readAll({ limit: 2 }).length, 2, 'readAll({ limit }) returns tail entries');

      await ledger.compactAsync();
      const compacted = ledger.readAll({ withStats: true });
      A.eq(compacted.corruptLines, 0, 'compactAsync removes corrupt lines');
      A.eq(compacted.entries.length, 3, 'compactAsync trims ledger to maxEntries=3');
    }

    // 6. makeDurableJsonStore with fsp uses non-blocking async writes inside update()
    {
      let asyncWrites = 0;
      const store = makeDurableJsonStore({
        fs, fsp, path,
        fileFor: k => path.join(tmp, 'durable', k + '.json'),
        writeDurableAsync: async (deps, file, data) => {
          asyncWrites++;
          return persist.writeAtomicAsync(deps, file, data);
        }
      });
      await store.setAsync('alpha', { v: 1 });
      await Promise.all([
        store.update('alpha', cur => ({ v: (cur ? cur.v : 0) + 10 })),
        store.update('alpha', cur => ({ v: (cur ? cur.v : 0) + 20 }))
      ]);
      A.eq(store.get('alpha'), { v: 31 }, 'async makeDurableJsonStore serializes concurrent updates');
      A.eq(asyncWrites, 3, 'all 3 writes flowed through writeDurableAsync without sync fsyncSync');
    }

    // 7. createJsonStore honors custom sync writeDurable even when real fs (with fs.promises) is passed
    {
      const file = path.join(tmp, 'custom-sync-writer.json');
      let syncCalls = 0;
      const customWriter = (deps, target, data) => {
        syncCalls++;
        return persist.writeAtomic(deps, target, data);
      };
      const store = persist.createJsonStore({
        fs, path, file,
        tag: 'custom-sync',
        defaults: () => ({ n: 0 }),
        normalize: v => ({ n: Number(v && v.n) || 0 }),
        writeDurable: customWriter
      });
      await store.update(cur => ({ n: cur.n + 5 }));
      await store.saveAsync({ n: 12 });
      A.eq(store.load(), { n: 12 }, 'custom sync writeDurable persists updates and saveAsync');
      A.ok(syncCalls >= 2, 'custom sync writeDurable is never bypassed by fs.promises (' + syncCalls + ' calls)');
    }

    // 8. Migrated Wave 2H stores round-trip and recover from .bak cleanly via createJsonStore
    {
      const { makeProcLedger } = require('../sidecar/procledger.js');
      const { makeLivePrices } = require('../sidecar/providers/liveprices.js');
      const { makeSubUsage } = require('../sidecar/sub-usage.js');
      const { makePersonalizationStore } = require('../sidecar/personalization-store.js');
      const { makeWorkflowTakeoverStore } = require('../sidecar/workflow-takeover.js');
      const { makeIdempotencyLedger } = require('../sidecar/idempotency-ledger.js');
      const { makeThreadsStore } = require('../sidecar/threads-store.js');

      const wdir = path.join(tmp, 'wave2h');
      fs.mkdirSync(wdir, { recursive: true });

      // procledger: atomic write + .bak recovery on corrupt main
      const plFile = path.join(wdir, 'proc-ledger.json');
      const pl = makeProcLedger({ fs, pathMod: path, file: plFile, clock: { now: () => 5000 }, probe: async () => new Map(), killTree: async () => {} });
      pl.record({ pid: 901, cmd: 'node worker.js', kind: 'shell.bg', pin: false });
      pl.record({ pid: 902, cmd: 'node worker2.js', kind: 'shell.bg', pin: false });
      fs.writeFileSync(plFile, '{corrupt', 'utf8');
      const plRecovered = makeProcLedger({ fs, pathMod: path, file: plFile, clock: { now: () => 5000 }, probe: async () => new Map(), killTree: async () => {} });
      A.eq(plRecovered.list().map(r => r.pid), [901], 'procledger recovers last-known-good .bak on corrupt main');

      // liveprices: async atomic save + warm reload
      const lpFile = path.join(wdir, 'liveprices.json');
      const lp = makeLivePrices({ file: lpFile, now: () => 1000, fetchImpl: async () => ({ json: async () => ({ openai: { models: { 'gpt-test': { cost: { input: 2, output: 8 } } } } }) }) });
      A.eq(await lp.refresh(true), true, 'liveprices saves asynchronously via createJsonStore');
      const lp2 = makeLivePrices({ file: lpFile, now: () => 2000 });
      A.eq(lp2.lookup('openai', 'gpt-test'), { in: 2, out: 8 }, 'liveprices reloads persisted cache cleanly');

      // sub-usage: flush + reload
      const suFile = path.join(wdir, 'sub-usage.json');
      const su = makeSubUsage({ file: suFile, clock: { now: () => 3000 } });
      su.observeClaude('primary', { unifiedWindows: { five_hour: { utilization: 0.25, resetsAt: 9000, status: 'allowed' } } });
      su.flush();
      A.eq(makeSubUsage({ file: suFile, clock: { now: () => 3000 } }).get('claude-cli', 'primary').windows[0].usedPct, 25, 'sub-usage round-trips via createJsonStore');

      // personalization + workflow-takeover + idempotency-ledger + threads-store: 3-arg onRecover/onCorrupt preserved
      const recoveredKeys = [];
      const onRecover = (key, f) => recoveredKeys.push(key + ':' + path.basename(f));
      const ps = makePersonalizationStore({ fs, path, workspaces: wdir, onRecover });
      await ps.setEnabled(false, 100);
      await ps.markForgotten(200);
      fs.writeFileSync(path.join(wdir, 'personalization.json'), '{bad', 'utf8');
      A.eq(ps.read().enabled, false, 'personalization-store recovers from .bak');
      A.ok(recoveredKeys.includes('personalization:personalization.json'), 'personalization-store preserves 3-arg onRecover(key, file, r)');

      const wt = makeWorkflowTakeoverStore({ fs, path, workspaces: wdir, onRecover });
      const wid = 'workflow-' + 'a'.repeat(24);
      await wt.decide(wid, 'shown', 1000);
      await wt.decide(wid, 'never', 2000);
      A.eq(wt.read().decisions[0].never, true, 'workflow-takeover persists decisions via createJsonStore');

      const idl = makeIdempotencyLedger({ fs, path, workspaces: wdir, clock: () => 1000, onRecover });
      await idl.record('k1', { scope: 'run:1', runId: 'r1', tool: 'mcp__x__send', summary: 'ok', content: 'done' });
      A.eq(idl.lookup('k1').summary, 'ok', 'idempotency-ledger persists rows via createJsonStore');

      const ts = makeThreadsStore({ fs, path, workspaces: wdir, onRecover });
      await ts.add({ id: 't1', title: 'Automate nightly check' }, 1000);
      A.eq(ts.list().length, 1, 'threads-store persists threads via createJsonStore');

      // quarantineOnRead: false keeps corrupt main intact on disk while still recovering .bak
      const qFile = path.join(wdir, 'no-quarantine-read.json');
      const qStore = persist.createJsonStore({
        fs, path, file: qFile, tag: 'no-q', quarantineOnRead: false,
        defaults: () => ({ v: 0 }), normalize: v => ({ v: Number(v && v.v) || 0 })
      });
      qStore.save({ v: 1 });
      qStore.save({ v: 2 });
      fs.writeFileSync(qFile, '{corrupt', 'utf8');
      const qr = qStore.readTagged();
      A.eq(qr.status, 'recovered', 'quarantineOnRead:false still recovers from .bak');
      A.eq(qr.value, { v: 1 }, 'quarantineOnRead:false returns .bak value');
      A.eq(fs.readFileSync(qFile, 'utf8'), '{corrupt', 'quarantineOnRead:false leaves original corrupt main untouched on read');
    }
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
  }
  A.report('persist-async-stores');
}

main().catch(e => {
  console.error(e && e.stack ? e.stack : e);
  process.exit(1);
});
