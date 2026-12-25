'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), os = require('node:os'), vm = require('node:vm');
const { makeSaveStore } = require('../sidecar/savestore.js');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cloudsave-cas-'));
const store = makeSaveStore({ fs, pathMod: path, root, clock: { now: () => Date.now() } });
const source = fs.readFileSync(path.join(__dirname, '../frontend/app/cloudsave.js'), 'utf8');
const base = { schema: 'starnet.save', version: 6, updatedAt: 1, agent: { id: 'agent' }, workstreams: [] };
store.save('agent', base, { compareRevision: true });
function client({ beforePost = async () => {}, onReload = () => {}, cache = new Map() } = {}) {
  const context = { console, module: { exports: {} }, require: () => require('../frontend/app/cloudsavecore.js'), setTimeout, clearTimeout, AbortController,
    location: { reload: onReload },
    localStorage: { getItem: k => cache.get(k) || null, setItem: (k,v) => cache.set(k,v), removeItem: k => cache.delete(k) },
    Save: { CURRENT: 6, load: () => JSON.parse(cache.get('starnet.save') || 'null') },
    // POST /api/save/adopt (a reopening window's unprovable save merged at boot) is the sidecar's own route, covered by
    // save-adopt-merge.test.js; this store-level mock refuses it, so a reconcile here takes the old preserve-as-conflict path.
    // Likewise a merging window's save (POST /api/save with _saveMerge, sidecar/save-merge.js: save-merge.test.js and
    // save-interleave.seeded.test.js) is refused for good here, so a conflict STANDS and the store's own CAS is what is tested
    fetch: async (url, opts) => { if (/\/adopt$/.test(String(url))) return { ok: true, json: async () => ({ ok: false, mergeRefused: true, error: 'no merge in this mock' }) };
      if (opts?.method === 'POST' && JSON.parse(opts.body)._saveMerge) return { ok: true, json: async () => ({ ok: false, mergeRefused: true, error: 'no merge in this mock' }) };
      if (opts?.method === 'POST') await beforePost(); return { ok: true, json: async () => opts?.method === 'POST' ? store.save('agent', JSON.parse(opts.body), { compareRevision: true }) : { save: structuredClone(store.load('agent')) } }; } };
  vm.runInNewContext(source, context); return context.module.exports;
}
(async () => {
  try {
    const a = client(), b = client();
    const da = await a.reconcile(null), db = await b.reconcile(null);
    da.updatedAt = 2; da._saveDirty = true; da.workstreams.push({ id: 'A' });
    a.push(da); assert.equal(await a.flush({ force: true }), true);
    db.updatedAt = 9000; db._saveDirty = true; db.workstreams.push({ id: 'B' });
    b.push(db); assert.equal(await b.flush({ force: true }), false);
    assert.equal(b.health().conflict.conflict, true);
    assert.equal(store.load('agent').workstreams[0].id, 'A');
    assert.equal(b.localSnapshot().workstreams[0].id, 'B', 'export belongs to this window, not shared localStorage');
    assert.equal((await b.flushForUpdate()).ok, false, 'update cannot hide an unresolved conflict');
    const restarted = client(); await restarted.reconcile(db); await restarted.flush({ force: true });
    assert.equal(restarted.health().conflict.conflict, true, 'offline restart preserves stale edits instead of relabeling them');
    assert.equal(store.load('agent').workstreams[0].id, 'A');
    da.updatedAt = 3; da.workstreams.push({ id: 'A2' }); a.push(da);
    const first = a.flush({ force: true });
    da.updatedAt = 4; da.workstreams.push({ id: 'A3' }); a.push(da);
    const second = a.flush({ force: true });
    await first; assert.equal(await second, true, 'queued own writes use the acknowledged revision');
    assert.equal(store.load('agent').workstreams.length, 3);
    // Two callers ask at once while an older save is still under way. The first one's write carries the change; for the second
    // nothing is left to send, and flush() alone calls that false. The commands an agent gives (stationcommands.js saveLanded)
    // ask the drain instead: a rename that is on disk is not reported as refused.
    da.updatedAt = 5; da.workstreams.push({ id: 'under-way' }); a.push(da); const under = a.flush({ force: true });
    da.updatedAt = 6; da.workstreams.push({ id: 'renamed' }); a.push(da);
    const crossed = await Promise.all([a.flush({ force: true }), a.flush({ force: true }), under]);
    assert.deepEqual(crossed, [true, false, true], 'control: the second of two crossed callers gets false for a save that landed');
    da.updatedAt = 7; da.workstreams.push({ id: 'renamed-again' }); a.push(da);
    const landedSrc = fs.readFileSync(path.join(__dirname, '../frontend/app/stationcommands.js'), 'utf8').match(/async function saveLanded\(\) \{[\s\S]*?\n  \}/)[0];
    const saveLanded = vm.runInNewContext('(' + landedSrc + ')', { CloudSave: a });
    assert.deepEqual(await Promise.all([a.flush({ force: true }), saveLanded(), saveLanded()]), [true, true, true], 'every caller hears that the save landed');
    assert.equal(store.load('agent').workstreams.at(-1).id, 'renamed-again');
    assert.equal(await vm.runInNewContext('(' + landedSrc + ')', { CloudSave: b })(), false, 'a save that stands refused is still reported as refused');
    // a run that ends while an agent's change is being written queues a newer save: that one goes too, and the change is not called refused
    { let newer = null, posts = 0; const e = client({ beforePost: async () => { posts++; const next = newer; newer = null; if (next) next(); } });
      const de = await e.reconcile(null); de.updatedAt = 8; de._saveDirty = true; de.workstreams.push({ id: 'renamed-while-busy' }); e.push(de);
      newer = () => { de.updatedAt = 9; de.workstreams.push({ id: 'run-ended' }); e.push(de); };
      assert.equal(await vm.runInNewContext('(' + landedSrc + ')', { CloudSave: e })(), true, 'a newer save queued meanwhile does not make the change "refused"');
      assert.deepEqual([posts, store.load('agent').workstreams.slice(-2).map(w => w.id)], [2, ['renamed-while-busy', 'run-ended']]);
      await a.reconcile(null); da.workstreams = structuredClone(store.load('agent').workstreams); }
    let release, reloads = 0, hold = true;
    const c = client({ beforePost: () => hold ? new Promise(resolve => { release = resolve; }) : undefined, onReload: () => reloads++ });
    const dc = await c.reconcile(null); dc.updatedAt = 8; dc._saveDirty = true; c.push(dc);
    const reloading = c.reloadCurrent();
    dc.updatedAt = 9; dc.workstreams.push({ id: 'arrived-during-reload' }); c.push(dc);
    hold = false; release();
    await assert.rejects(reloading, /changed while saving/, 'reload cannot discard a newer queued edit');
    assert.equal(reloads, 0);
    assert.equal(await c.flush({ force: true }), true);
    assert.equal(store.load('agent').workstreams.at(-1).id, 'arrived-during-reload');
    let releaseBoot;
    const bootClient = client({ beforePost: () => new Promise(resolve => { releaseBoot = resolve; }) });
    let deadline;
    const resumed = await Promise.race([bootClient.reconcile(db), new Promise((_, reject) => { deadline = setTimeout(() => reject(Error('dirty cache boot waited for POST')), 200); })]);
    clearTimeout(deadline); assert.equal(resumed, db, 'dirty local boot does not await the network save');
    const bootFlush = bootClient.flush({ force: true }); releaseBoot(); await bootFlush;
    // App.persist writes localStorage before CloudSave.push. A queued doc receives the prior ACK's
    // revision in memory; the browser cache must receive its own final ACK too, or restart invents a conflict.
    const cache = new Map(), own = client({ cache });
    const initial = await own.reconcile(null);
    function persistOwn(id, updatedAt) {
      const doc = structuredClone(initial); doc.updatedAt = updatedAt; doc._saveDirty = true;
      doc._saveRevision = own.revision(); doc.workstreams.push({ id });
      cache.set('starnet.save', JSON.stringify(doc)); own.push(doc);
    }
    persistOwn('first-queued', 10001); const writing = own.flush({ force: true });
    persistOwn('newest-queued', 10002); const queued = own.flush({ force: true });
    await writing; assert.equal(await queued, true);
    const landed = JSON.parse(cache.get('starnet.save'));
    assert.equal(landed._saveRevision, store.load('agent')._saveRevision, 'browser cache records the final queued write revision');
    assert.equal(landed._saveDirty, false, 'only the acknowledged newest document becomes clean');
    const resumedOwn = client({ cache }); await resumedOwn.reconcile(landed);
    landed.updatedAt = 10003; landed._saveDirty = true; landed._saveRevision = resumedOwn.revision();
    cache.set('starnet.save', JSON.stringify(landed)); resumedOwn.push(landed);
    assert.equal(await resumedOwn.flush({ force: true }), true, 'ordinary write after restart has no false conflict');
    assert.equal(resumedOwn.health().conflict, null);
    let releaseAck;
    const changedCache = new Map(), changed = client({ cache: changedCache, beforePost: () => new Promise(resolve => { releaseAck = resolve; }) });
    const sending = await changed.reconcile(null); sending.updatedAt = 10004; sending._saveDirty = true;
    changedCache.set('starnet.save', JSON.stringify(sending)); changed.push(sending);
    const saving = changed.flush({ force: true });
    const unsent = structuredClone(sending); unsent.updatedAt = 10005; unsent.workstreams.push({ id: 'not-yet-queued' });
    changedCache.set('starnet.save', JSON.stringify(unsent)); releaseAck(); await saving;
    const untouched = JSON.parse(changedCache.get('starnet.save'));
    assert.equal(untouched._saveDirty, true, 'ACK cannot mark a different newer browser document clean');
    assert.equal(untouched._saveRevision, unsent._saveRevision, 'ACK cannot rebase an unsubmitted edit');
    // Closing can deliver a beacon without receiving its ACK. A new page has a new client ID,
    // but must recognize the identical durable document before its first autosave changes it.
    const beaconCache = new Map(), beaconOwner = client({ cache: beaconCache });
    const beforeBeacon = await beaconOwner.reconcile(null);
    beforeBeacon.updatedAt = 20000; beforeBeacon._saveDirty = true;
    beforeBeacon.workstreams.push({ id: 'saved-on-exit' });
    const lostAckCache = structuredClone(beforeBeacon);
    beaconOwner.push(beforeBeacon); assert.equal(await beaconOwner.flush({ force: true }), true);
    beaconCache.set('starnet.save', JSON.stringify(lostAckCache));
    const afterReload = client({ cache: beaconCache });
    const recovered = await afterReload.reconcile(lostAckCache);
    assert.equal(recovered._saveDirty, false, 'durable matching payload acknowledges a lost unload ACK');
    assert.equal(recovered._saveRevision, store.load('agent')._saveRevision);
    assert.equal((await afterReload.flushForUpdate()).hadPending, false, 'identical payload is not resubmitted under a new client ID');
    recovered.updatedAt++; recovered._saveDirty = true;
    recovered.workstreams.push({ id: 'after-immediate-reload' }); afterReload.push(recovered);
    assert.equal(await afterReload.flush({ force: true }), true, 'next autosave uses the durable revision after immediate reload');
    assert.equal(afterReload.health().conflict, null);
    console.log('cloudsave-concurrency: two clients, conflict export, update refusal, offline restart and queued cache acknowledgements PASS');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
