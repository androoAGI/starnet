/* node test/savestore-async.test.js — Wave 2H tests for serialized non-blocking saveAsync()
   over persist.replaceJsonAsync / persist.writeAtomicAsync in sidecar/savestore.js. */
'use strict';
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const A = require('./_assert.js');
const { makeSaveStore } = require('../sidecar/savestore.js');

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function makeDoc(over) {
  return Object.assign({
    schema: 'starnet.save',
    version: 6,
    updatedAt: 100,
    _saveRevision: 0,
    _saveClient: 'win-a',
    agent: { id: 'agent', name: 'NOVA', createdAt: 500 },
    workstreams: [{ id: 'w1', history: [{ role: 'user', content: 'hi' }] }]
  }, over || {});
}

async function main() {
  const roots = [];
  const mkroot = tag => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'savestore-async-' + tag + '-'));
    roots.push(dir);
    return dir;
  };

  try {
    // 1. Basic async round-trip + .bak creation + truthful post-commit state + real fsp path
    {
      const root = mkroot('roundtrip');
      let now = 2000;
      const founded = [];
      let asyncRenames = 0;
      let asyncOpens = 0;
      let stampDuringWrite = null;
      let store = null;

      const wrappedFsp = {
        mkdir: (...a) => fsp.mkdir(...a),
        readFile: (...a) => fsp.readFile(...a),
        unlink: (...a) => fsp.unlink(...a),
        open: async (...a) => {
          asyncOpens++;
          if (store && stampDuringWrite === null) stampDuringWrite = store.stamp('agent');
          return fsp.open(...a);
        },
        rename: async (...a) => {
          asyncRenames++;
          return fsp.rename(...a);
        }
      };

      store = makeSaveStore({
        fs,
        fsp: wrappedFsp,
        pathMod: path,
        root,
        clock: { now: () => ++now },
        onFounded: ev => founded.push(ev.agentId)
      });

      const r1 = await store.saveAsync('agent', makeDoc({ updatedAt: 100, _saveRevision: 0 }), { compareRevision: true });
      A.eq(r1.ok, true, '1: initial saveAsync succeeds');
      A.ok(Number.isInteger(r1.revision) && r1.revision >= 2000, '1: initial saveAsync takes clock revision (' + r1.revision + ')');
      A.eq(stampDuringWrite, '', '1: stamp() stays empty while first async write is still in-flight');
      A.ok(store.stamp('agent').length > 0, '1: stamp() is populated after saveAsync resolves');
      A.eq(store.pendingSaves('agent'), 0, '1: pendingSaves returns 0 immediately after await resolves');
      A.eq(store._internals.inFlightSaves.size, 0, '1: inFlightSaves cleans up on settle');
      A.eq(founded, ['agent'], '1: onFounded fires after commit');
      A.eq(asyncOpens >= 1 && asyncRenames >= 1, true, '1: real async fsp path (open + rename) was used');

      const stamp1 = store.stamp('agent');
      const r2 = await store.saveAsync('agent', makeDoc({
        updatedAt: 200,
        _saveRevision: r1.revision,
        agent: { id: 'agent', name: 'NOVA-2', createdAt: 500 }
      }), { compareRevision: true });
      A.eq(r2.ok, true, '1: second saveAsync succeeds');
      A.eq(r2.revision, r1.revision + 1, '1: revision increments by 1');
      A.ok(store.stamp('agent') !== stamp1, '1: stamp moves after second saveAsync');
      A.eq(store.load('agent').agent.name, 'NOVA-2', '1: main file holds second save');

      const mainFile = path.join(root, 'agent.save.json');
      A.ok(fs.existsSync(mainFile + '.bak'), '1: .bak is created on replace');
      const bak = JSON.parse(fs.readFileSync(mainFile + '.bak', 'utf8'));
      A.eq(bak.doc.agent.name, 'NOVA', '1: .bak holds previous committed save');
      const temps = fs.readdirSync(root).filter(n => n.includes('.tmp'));
      A.eq(temps, [], '1: zero leftover temp files');
    }

    // 2. Revision increment, idempotent replay, compareRevision conflict + conflict snapshot + vouchedHead after restart
    {
      const root = mkroot('cas');
      let now = 5000;
      let store = makeSaveStore({ fs, fsp, pathMod: path, root, clock: { now: () => ++now } });
      const d0 = makeDoc({ updatedAt: 10, _saveRevision: 0, _saveClient: 'win-a' });
      const r0 = await store.saveAsync('agent', d0, { compareRevision: true });
      const rev0 = r0.revision;

      const d1 = makeDoc({ updatedAt: 20, _saveRevision: rev0, _saveClient: 'win-a', workstreams: [{ id: 'a1' }] });
      const r1 = await store.saveAsync('agent', d1, { compareRevision: true });
      A.eq(r1.revision, rev0 + 1, '2: revision advances on matching expected revision');

      // Exact replay is idempotent
      const replay = await store.saveAsync('agent', d1, { compareRevision: true });
      A.eq(replay.ok, true, '2: exact replay returns ok');
      A.eq(replay.revision, rev0 + 1, '2: exact replay keeps same revision');

      // Stale revision from another window conflicts & preserves conflict snapshot
      const staleDoc = makeDoc({ updatedAt: 9999, _saveRevision: rev0, _saveClient: 'win-b', workstreams: [{ id: 'b-stale' }] });
      const conflict = await store.saveAsync('agent', staleDoc, { compareRevision: true });
      A.eq(conflict.ok, false, '2: stale revision refused');
      A.eq(conflict.stale, true, '2: stale flag set on conflict');
      A.eq(conflict.conflict, true, '2: conflict flag set');
      A.eq(conflict.revision, rev0 + 1, '2: conflict reports current head revision');
      A.ok(typeof conflict.recovery === 'string' && fs.existsSync(path.join(root, conflict.recovery)), '2: conflict snapshot written durably');
      A.eq(JSON.parse(fs.readFileSync(path.join(root, conflict.recovery), 'utf8')).workstreams, [{ id: 'b-stale' }], '2: conflict snapshot preserves rejected doc');
      A.eq(store.load('agent').workstreams, [{ id: 'a1' }], '2: station main untouched by conflict');

      // Restart store: vouchedHead lets same window advance over its own unacknowledged head, refuses older timestamp
      store = makeSaveStore({ fs, fsp, pathMod: path, root, clock: { now: () => ++now } });
      const ownNewer = makeDoc({ updatedAt: 50, _saveRevision: rev0, _saveClient: 'win-a', workstreams: [{ id: 'a2' }] });
      const r2 = await store.saveAsync('agent', ownNewer, { compareRevision: true });
      A.eq(r2.ok, true, '2: same window with newer updatedAt advances over vouchedHead after restart');
      A.eq(r2.revision, rev0 + 2, '2: revision advances after ownHead write');

      const ownOlder = makeDoc({ updatedAt: 40, _saveRevision: rev0, _saveClient: 'win-a', workstreams: [{ id: 'a-old' }] });
      const r3 = await store.saveAsync('agent', ownOlder, { compareRevision: true });
      A.eq(r3.ok, false, '2: delayed older request from same window is refused');
      A.eq(r3.conflict, true, '2: delayed older request conflicts');
    }

    // 3. Stale updatedAt refusal (legacy non-compareRevision mode)
    {
      const root = mkroot('legacy-stale');
      let now = 3000;
      const store = makeSaveStore({ fs, fsp, pathMod: path, root, clock: { now: () => ++now } });
      const r1 = await store.saveAsync('agent', makeDoc({ updatedAt: 500, agent: { id: 'agent', name: 'NEW', createdAt: 1 } }));
      A.eq(r1.ok, true, '3: legacy saveAsync accepts initial doc');
      A.eq(r1.updatedAt, 500, '3: legacy saveAsync returns updatedAt');

      const r2 = await store.saveAsync('agent', makeDoc({ updatedAt: 400, agent: { id: 'agent', name: 'OLD', createdAt: 1 } }));
      A.eq(r2, { ok: false, stale: true, updatedAt: 500 }, '3: stale updatedAt refused in legacy mode');
      A.eq(store.load('agent').agent.name, 'NEW', '3: main remains NEW after stale refusal');
    }

    // 4. Concurrent saveAsync calls serialized per agentId without lost updates or torn files
    {
      const root = mkroot('concurrency');
      let now = 10000;
      let activeForAgent = 0;
      let maxConcurrentForAgent = 0;
      const order = [];

      const delayedFsp = {
        mkdir: (...a) => fsp.mkdir(...a),
        readFile: (...a) => fsp.readFile(...a),
        unlink: (...a) => fsp.unlink(...a),
        open: async (p, flags, mode) => {
          const isAgent = String(p).includes('agent.save.json');
          if (isAgent) {
            activeForAgent++;
            if (activeForAgent > maxConcurrentForAgent) maxConcurrentForAgent = activeForAgent;
          }
          const fh = await fsp.open(p, flags, mode);
          return {
            write: (...wa) => fh.write(...wa),
            datasync: async () => {
              if (isAgent) await delay(8);
              return fh.datasync();
            },
            sync: () => fh.sync(),
            close: async () => {
              try { return await fh.close(); }
              finally { if (isAgent) activeForAgent--; }
            }
          };
        },
        rename: async (from, to) => {
          if (String(to).endsWith('agent.save.json')) {
            const parsed = JSON.parse(fs.readFileSync(from, 'utf8'));
            order.push(parsed.doc.seq);
          }
          return fsp.rename(from, to);
        }
      };

      const store = makeSaveStore({ fs, fsp: delayedFsp, pathMod: path, root, clock: { now: () => ++now } });
      // Fire 8 concurrent saves for the same agentId with strictly increasing updatedAt
      const promises = [];
      for (let i = 1; i <= 8; i++) {
        promises.push(store.saveAsync('agent', makeDoc({ updatedAt: 100 + i, seq: i })));
      }
      // Also fire an independent agent concurrently
      const otherPromise = store.saveAsync('beta', makeDoc({ updatedAt: 500, agent: { id: 'beta', name: 'BETA', createdAt: 1 } }));

      A.eq(store.pendingSaves('agent'), 8, '4: pendingSaves reports all 8 queued saves for agent');
      A.eq(store.pendingSaves(), 9, '4: pendingSaves() totals across all agents');

      const results = await Promise.all(promises);
      const otherRes = await otherPromise;
      await store.flushSaves();

      A.ok(results.every(r => r.ok === true), '4: all 8 serialized saves succeeded');
      A.eq(otherRes.ok, true, '4: concurrent save for distinct agentId succeeded');
      A.eq(maxConcurrentForAgent, 1, '4: at most 1 write was ever in-flight for the same agentId');
      A.eq(order, [1, 2, 3, 4, 5, 6, 7, 8], '4: writes committed in strict FIFO order without reordering or lost updates');
      A.eq(store.load('agent').seq, 8, '4: final on-disk file holds the 8th save intact');
      A.eq(store.load('beta').agent.name, 'BETA', '4: second agent saved cleanly');
      A.eq(store.pendingSaves('agent'), 0, '4: pendingSaves is 0 after flushSaves');
      A.eq(store.pendingSaves(), 0, '4: total pendingSaves is 0 after flushSaves');
      A.eq(store._internals.inFlightSaves.size, 0, '4: inFlightSaves map is completely empty (no leaks)');

      // Concurrent compareRevision saves from same window: 2nd sees 1st's committed head via ownHead and advances cleanly
      const base = store.load('agent');
      const rInit = await store.saveAsync('agent', makeDoc({ updatedAt: 1000, _saveRevision: 0, _saveClient: 'win-x', seq: 10 }), { compareRevision: true });
      const [c1, c2] = await Promise.all([
        store.saveAsync('agent', makeDoc({ updatedAt: 1010, _saveRevision: rInit.revision, _saveClient: 'win-x', seq: 11 }), { compareRevision: true }),
        store.saveAsync('agent', makeDoc({ updatedAt: 1020, _saveRevision: rInit.revision, _saveClient: 'win-x', seq: 12 }), { compareRevision: true })
      ]);
      A.eq([c1.ok, c2.ok], [true, true], '4: concurrent saves from same client serialize cleanly');
      A.eq([c1.revision, c2.revision], [rInit.revision + 1, rInit.revision + 2], '4: second concurrent save observes first committed revision');
      A.eq(store.load('agent').seq, 12, '4: final seq is 12 after serialized compareRevision burst');
    }

    // 5. Corrupt main recovery via .bak
    {
      const root = mkroot('corrupt-bak');
      let now = 4000;
      const store = makeSaveStore({ fs, fsp, pathMod: path, root, clock: { now: () => ++now } });
      const r1 = await store.saveAsync('agent', makeDoc({ updatedAt: 100, _saveRevision: 0, agent: { id: 'agent', name: 'V1', createdAt: 10 } }), { compareRevision: true });
      const r2 = await store.saveAsync('agent', makeDoc({ updatedAt: 200, _saveRevision: r1.revision, agent: { id: 'agent', name: 'V2', createdAt: 10 } }), { compareRevision: true });
      A.eq(r2.ok, true, '5: second write creates .bak holding V1');

      const mainFile = path.join(root, 'agent.save.json');
      // Corrupt main file (simulate torn write); .bak still holds V1 at r1.revision
      fs.writeFileSync(mainFile, '{ torn-json', 'utf8');

      // Fresh store (no lastWritten memo) saves against the torn main
      const fresh = makeSaveStore({ fs, fsp, pathMod: path, root, clock: { now: () => ++now } });
      // A stale write behind .bak's revision must still be refused!
      const refused = await fresh.saveAsync('agent', makeDoc({ updatedAt: 999, _saveRevision: 1, _saveClient: 'win-other', agent: { id: 'agent', name: 'STALE', createdAt: 10 } }), { compareRevision: true });
      A.eq(refused.ok, false, '5: stale save against .bak-recovered station is refused');
      A.eq(refused.conflict, true, '5: conflict flag set against .bak recovery');
      A.eq(fresh.recoveryNotice('agent').kind, 'recovered', '5: recovery notice records .bak recovery');

      // Now save with the .bak's actual revision -> succeeds and heals main
      const recovered = fresh.load('agent');
      A.eq(recovered.agent.name, 'V1', '5: load recovers V1 from .bak');
      const healed = await fresh.saveAsync('agent', makeDoc({ updatedAt: 300, _saveRevision: r1.revision, agent: { id: 'agent', name: 'V3', createdAt: 10 } }), { compareRevision: true });
      A.eq(healed.ok, true, '5: valid saveAsync heals corrupt main after .bak recovery');
      A.eq(healed.revision, r1.revision + 1, '5: revision advances from .bak revision');
      A.eq(fresh.load('agent').agent.name, 'V3', '5: healed main reads V3');
      const quarantines = fs.readdirSync(root).filter(n => n.includes('.corrupt-'));
      A.ok(quarantines.length >= 1, '5: corrupt main was quarantined aside');
    }

    // 6. Reset-generation refusal + explicit restore + post-reset re-seed + pre-seed stale client
    {
      const root = mkroot('reset-gen');
      fs.writeFileSync(path.join(root, '.fresh-start.json'), JSON.stringify({
        version: 1, erased: true, at: '7000', acknowledgedRoots: [], quarantine: null, moved: []
      }));
      let now = 12000;
      const store = makeSaveStore({ fs, fsp, pathMod: path, root, clock: { now: () => ++now } });

      // Pre-reset copy refused with reset: true
      const preReset = await store.saveAsync('agent', makeDoc({
        updatedAt: 9000, _saveRevision: 23, _saveClient: 'old-tab',
        agent: { id: 'agent', name: 'PRE', createdAt: 5000 }
      }), { compareRevision: true });
      A.eq(preReset.ok, false, '6: pre-reset copy refused on empty station');
      A.eq(preReset.conflict, true, '6: conflict set on reset refusal');
      A.eq(preReset.reset, true, '6: reset flag set on reset refusal');
      A.eq(store.load('agent'), undefined, '6: station file remains empty after reset refusal');

      // Post-reset copy re-seeds the empty station
      const seeded = await store.saveAsync('agent', makeDoc({
        updatedAt: 9100, _saveRevision: 23, _saveClient: 'new-tab',
        agent: { id: 'agent', name: 'POST', createdAt: 8000 }
      }), { compareRevision: true });
      A.eq(seeded.ok, true, '6: post-reset copy re-seeds empty station');
      A.eq(seeded.seeded, true, '6: seeded flag reported');
      A.ok(seeded.revision >= 12000, '6: seeded revision uses clock revision');

      // Stale copy from before the re-seed gets reseeded: true
      const stalePreSeed = await store.saveAsync('agent', makeDoc({
        updatedAt: 9200, _saveRevision: 5, _saveClient: 'stale-tab',
        agent: { id: 'agent', name: 'STALE', createdAt: 8000 }
      }), { compareRevision: true });
      A.eq(stalePreSeed.ok, false, '6: pre-seed stale copy refused');
      A.eq(stalePreSeed.reseeded, true, '6: reseeded flag set for pre-seed stale copy');

      // Pre-reset copy against post-reset station gets predatesReset: true
      const erased = await store.saveAsync('agent', makeDoc({
        updatedAt: 9300, _saveRevision: 5, _saveClient: 'erased-tab',
        agent: { id: 'agent', name: 'OLD', createdAt: 5000 }
      }), { compareRevision: true });
      A.eq(erased.ok, false, '6: erased-work copy refused');
      A.eq(erased.predatesReset, true, '6: predatesReset flag set');

      // Explicit backup restore bypasses reset-generation refusal on an empty station
      const root2 = mkroot('reset-restore');
      fs.writeFileSync(path.join(root2, '.fresh-start.json'), JSON.stringify({
        version: 1, erased: true, at: '7000', acknowledgedRoots: [], quarantine: null, moved: []
      }));
      const store2 = makeSaveStore({ fs, fsp, pathMod: path, root: root2, clock: { now: () => ++now } });
      const restored = await store2.saveAsync('agent', makeDoc({
        updatedAt: 9000, _saveRevision: 0, _saveRestore: true,
        agent: { id: 'agent', name: 'RESTORED', createdAt: 5000 }
      }), { compareRevision: true });
      A.eq(restored.ok, true, '6: explicit _saveRestore bypasses reset refusal');
      A.eq(Object.prototype.hasOwnProperty.call(store2.load('agent'), '_saveRestore'), false, '6: _saveRestore wire flag stripped from persisted doc');
    }

    // 7. Exact parity between sync save() and async saveAsync()
    {
      const rootSync = mkroot('parity-sync');
      const rootAsync = mkroot('parity-async');
      let tSync = 20000, tAsync = 20000;
      const foundedSync = [], foundedAsync = [];
      const sSync = makeSaveStore({ fs, fsp, pathMod: path, root: rootSync, clock: { now: () => ++tSync }, onFounded: e => foundedSync.push(e.agentId) });
      const sAsync = makeSaveStore({ fs, fsp, pathMod: path, root: rootAsync, clock: { now: () => ++tAsync }, onFounded: e => foundedAsync.push(e.agentId) });

      const steps = [
        [makeDoc({ updatedAt: 10, _saveRevision: 0, _saveClient: 'c1', workstreams: [{ id: 's1' }] }), { compareRevision: true }],
        null, // filled dynamically with rev
        [makeDoc({ updatedAt: 999, _saveRevision: 1, _saveClient: 'c2', workstreams: [{ id: 'conflict' }] }), { compareRevision: true }],
        [makeDoc({ updatedAt: 5, _saveRevision: 0, _saveClient: 'c1' }), {}],
        null  // v7 upgrade step (keeps pre-history-ref copy)
      ];

      const outSync = [];
      const outAsync = [];

      const r0s = sSync.save('agent', steps[0][0], steps[0][1]);
      const r0a = await sAsync.saveAsync('agent', steps[0][0], steps[0][1]);
      outSync.push(r0s); outAsync.push(r0a);

      // Step 2: normal revision increment + replay
      const step2Doc = makeDoc({ updatedAt: 25, _saveRevision: r0s.revision, _saveClient: 'c1', workstreams: [{ id: 's2' }] });
      outSync.push(sSync.save('agent', step2Doc, { compareRevision: true }));
      outAsync.push(await sAsync.saveAsync('agent', step2Doc, { compareRevision: true }));
      // Replay
      outSync.push(sSync.save('agent', step2Doc, { compareRevision: true }));
      outAsync.push(await sAsync.saveAsync('agent', step2Doc, { compareRevision: true }));

      // Step 3: conflict
      outSync.push(sSync.save('agent', steps[2][0], steps[2][1]));
      outAsync.push(await sAsync.saveAsync('agent', steps[2][0], steps[2][1]));

      // Step 4: legacy stale
      outSync.push(sSync.save('agent', steps[3][0], steps[3][1]));
      outAsync.push(await sAsync.saveAsync('agent', steps[3][0], steps[3][1]));

      // Step 5: v6 -> v7 upgrade
      const v7Doc = makeDoc({ version: 7, updatedAt: 40, _saveRevision: outSync[1].revision, _saveClient: 'c1', workstreams: [{ id: 's3' }] });
      outSync.push(sSync.save('agent', v7Doc, { compareRevision: true }));
      outAsync.push(await sAsync.saveAsync('agent', v7Doc, { compareRevision: true }));

      A.eq(outAsync, outSync, '7: every saveAsync result matches sync save() deeply');
      A.eq(sAsync.load('agent'), sSync.load('agent'), '7: persisted doc matches sync save() deeply');
      A.eq(sAsync.head('agent'), sSync.head('agent'), '7: head() matches sync save() deeply');
      A.eq(foundedAsync, foundedSync, '7: onFounded callbacks match sync save()');
      A.eq(
        JSON.parse(fs.readFileSync(path.join(rootAsync, 'agent.save.json'), 'utf8')),
        JSON.parse(fs.readFileSync(path.join(rootSync, 'agent.save.json'), 'utf8')),
        '7: outer wrapper JSON on disk matches sync save() identically'
      );
      A.eq(
        JSON.parse(fs.readFileSync(path.join(rootAsync, 'agent.save.pre-history-ref.json'), 'utf8')),
        JSON.parse(fs.readFileSync(path.join(rootSync, 'agent.save.pre-history-ref.json'), 'utf8')),
        '7: v6->v7 pre-history-ref backup matches sync save() identically'
      );
    }

    // 8. Error handling: write failure leaves prior main intact, does not wedge queue; unreadable refuses; bad args reject cleanly
    {
      const root = mkroot('write-fail');
      let now = 30000;
      let failNextRename = false;
      const flakyFsp = {
        mkdir: (...a) => fsp.mkdir(...a),
        readFile: (...a) => fsp.readFile(...a),
        unlink: (...a) => fsp.unlink(...a),
        open: (...a) => fsp.open(...a),
        rename: async (from, to) => {
          if (failNextRename) {
            failNextRename = false;
            const err = new Error('no space left on device');
            err.code = 'ENOSPC';
            throw err;
          }
          return fsp.rename(from, to);
        }
      };

      const store = makeSaveStore({ fs, fsp: flakyFsp, pathMod: path, root, clock: { now: () => ++now } });
      const ok1 = await store.saveAsync('agent', makeDoc({ updatedAt: 100, _saveRevision: 0, agent: { id: 'agent', name: 'GOOD', createdAt: 1 } }), { compareRevision: true });
      const mainFile = path.join(root, 'agent.save.json');
      const beforeBytes = fs.readFileSync(mainFile, 'utf8');
      const stampBefore = store.stamp('agent');

      failNextRename = true;
      let caught = null;
      try {
        await store.saveAsync('agent', makeDoc({ updatedAt: 200, _saveRevision: ok1.revision, agent: { id: 'agent', name: 'FAILED', createdAt: 1 } }), { compareRevision: true });
      } catch (e) { caught = e; }
      A.ok(!!caught && caught.code === 'ENOSPC', '8: real write error (ENOSPC) propagates cleanly');
      A.eq(fs.readFileSync(mainFile, 'utf8'), beforeBytes, '8: prior main bytes are untouched after write failure');
      A.eq(store.stamp('agent'), stampBefore, '8: stamp() did not advance on failed write');
      A.eq(store.pendingSaves('agent'), 0, '8: failed save still cleans up pendingSaves');
      A.eq(store._internals.inFlightSaves.size, 0, '8: failed save removes slot from inFlightSaves');

      // Queue is NOT wedged — next save succeeds
      const ok2 = await store.saveAsync('agent', makeDoc({ updatedAt: 250, _saveRevision: ok1.revision, agent: { id: 'agent', name: 'RECOVERED', createdAt: 1 } }), { compareRevision: true });
      A.eq(ok2.ok, true, '8: subsequent saveAsync succeeds after an earlier write failure');
      A.eq(ok2.revision, ok1.revision + 1, '8: revision advances cleanly from prior committed revision');
      A.eq(store.load('agent').agent.name, 'RECOVERED', '8: new save persisted after recovery');

      // Invalid args reject cleanly without touching inFlightSaves
      let badDocErr = null;
      try { await store.saveAsync('agent', null); } catch (e) { badDocErr = e; }
      A.ok(!!badDocErr && /doc object is required/.test(badDocErr.message), '8: non-object doc rejects');
      let badIdErr = null;
      try { await store.saveAsync('../escape', makeDoc()); } catch (e) { badIdErr = e; }
      A.ok(!!badIdErr && /bad save agentId/.test(badIdErr.message), '8: traversal agentId rejects');
      A.eq(store._internals.inFlightSaves.size, 0, '8: invalid calls never leak inFlightSaves entries');

      // Unreadable prior main refuses without clobbering
      const lockedFs = new Proxy(fs, {
        get(t, k) {
          if (k === 'readFileSync') return function (f) {
            if (String(f) === mainFile) { const e = new Error('locked'); e.code = 'EBUSY'; throw e; }
            return t.readFileSync.apply(t, arguments);
          };
          const v = t[k];
          return typeof v === 'function' ? v.bind(t) : v;
        }
      });
      const lockedStore = makeSaveStore({ fs: lockedFs, fsp, pathMod: path, root, clock: { now: () => ++now } });
      const refused = await lockedStore.saveAsync('agent', makeDoc({ updatedAt: 999 }), { compareRevision: true });
      A.eq(refused, { ok: false, stale: true, unreadable: true, updatedAt: 0 }, '8: locked main refuses conservatively');
      A.eq(store.load('agent').agent.name, 'RECOVERED', '8: locked main bytes preserved');
    }

    // 9. Graceful fallback when injected fs has NO fs.promises / fsp (in-memory mock fs)
    {
      const files = new Map();
      const memFs = {
        mkdirSync() {},
        existsSync: p => files.has(String(p)),
        readFileSync: p => {
          const k = String(p);
          if (!files.has(k)) { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e; }
          return files.get(k);
        },
        writeFileSync: (p, data) => { files.set(String(p), String(data)); },
        renameSync: (from, to) => {
          const fk = String(from), tk = String(to);
          if (!files.has(fk)) { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e; }
          files.set(tk, files.get(fk));
          files.delete(fk);
        },
        unlinkSync: p => {
          const k = String(p);
          if (!files.has(k)) { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e; }
          files.delete(k);
        }
      };
      let now = 40000;
      const store = makeSaveStore({ fs: memFs, pathMod: path, root: '/mem-ws', clock: { now: () => ++now } });
      const [m1, m2] = await Promise.all([
        store.saveAsync('agent', makeDoc({ updatedAt: 100, agent: { id: 'agent', name: 'M1', createdAt: 1 } })),
        store.saveAsync('agent', makeDoc({ updatedAt: 200, agent: { id: 'agent', name: 'M2', createdAt: 1 } }))
      ]);
      A.eq([m1.ok, m2.ok], [true, true], '9: saveAsync works cleanly on sync-only in-memory fs without fsp');
      A.eq(store.load('agent').agent.name, 'M2', '9: in-memory fs holds final serialized doc');
      A.eq(store.pendingSaves(), 0, '9: in-memory fs cleans up inFlightSaves');
    }
  } finally {
    for (const r of roots) {
      try { fs.rmSync(r, { recursive: true, force: true }); } catch (_) {}
    }
  }
  A.report('savestore-async');
}

main().catch(e => {
  console.error(e && e.stack ? e.stack : e);
  process.exit(1);
});
