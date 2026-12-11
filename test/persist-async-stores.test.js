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
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
  }
  A.report('persist-async-stores');
}

main().catch(e => {
  console.error(e && e.stack ? e.stack : e);
  process.exit(1);
});
