/* node test/state-ssot-quota.test.js — Slice C: surgical bridge MutationObserver + sidecar-SSOT save recovery
   (GH #201 22-agent Mac SAVE-CACHE / LOCAL RESTORE FAILED class + v1..v7 migration ladder + dead-journal quota reclaim). */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const nodeCrypto = require('node:crypto');

const ROOT = path.join(__dirname, '..');
const src = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function make22AgentSave(version, extra) {
  const agents = [];
  for (let i = 1; i <= 21; i++) {
    agents.push({
      id: 'spec-' + i,
      name: 'SPEC-' + i,
      color: '#6fb3bf',
      model: i % 2 ? 'gpt-5.3-codex' : 'claude-sonnet-4-6',
      provider: i % 2 ? 'codex' : 'openrouter',
      role: 'specialist',
      approvalMode: i <= 6 ? 'full' : 'ask',
      executionProfile: i <= 3 ? 'this-computer' : (i <= 16 ? 'trusted-project' : 'station-gear'),
      purpose: 'Specialist ' + i + ' standing orders',
      skills: [],
      createdAt: 1700000000000 + i
    });
  }
  return Object.assign({
    schema: 'starnet.save',
    version,
    updatedAt: 1732400000000,
    _saveRevision: 14,
    prov: 'codex',
    agent: { id: 'agent', name: 'OVERSEER', model: 'gpt-5.3-codex', provider: 'codex', role: 'orchestrator', onboarded: true, purpose: 'Coordinate 22-agent station', createdAt: 1700000000000 },
    agents,
    workstreams: [
      { id: 'general', title: 'General', agentId: 'agent', kind: 'chat', lane: 'active', history: [{ role: 'user', content: 'status check' }, { role: 'assistant', content: 'all 22 online' }] },
      { id: 'ws-ops', title: 'Station Ops', agentId: 'spec-1', kind: 'chat', lane: 'active', history: [{ role: 'user', content: 'ops note '.repeat(40) }] }
    ],
    activeId: 'general',
    generalId: 'general'
  }, extra || {});
}

// ================================================================================================================
// 1. SURGICAL BRIDGE OBSERVER — never observes the whole #screen-game subtree
// ================================================================================================================
function testSurgicalBridgeObserver() {
  const app = src('frontend/app/app.js');
  const gateBody = A.fnBody(app, '  function beginBridgeAuthorityGate()');
  A.ok(gateBody.length > 200, 'beginBridgeAuthorityGate() is sliced from app.js');
  A.ok(!/observe\(\s*game\b/.test(gateBody) && !/el\(\s*['"]screen-game['"]\s*\)/.test(gateBody),
    'bridgeAuthorityObserver never observes the whole #screen-game subtree');

  const sliceStart = app.indexOf('  let bridgeAuthorityTimer = null');
  const sliceEnd = app.indexOf('  let prefilledKey = ', sliceStart);
  A.ok(sliceStart > 0 && sliceEnd > sliceStart, 'bridge authority block sliced from app.js');

  const observed = [];
  const makeNode = (id, cls) => ({
    id,
    textContent: '',
    className: cls || '',
    childNodes: [{ nodeValue: 'UPLINK ' }],
    _classes: new Set(),
    classList: {
      add(c) { this._parent._classes.add(c); },
      remove(c) { this._parent._classes.delete(c); }
    },
    querySelector: () => null
  });
  const nodes = {
    'screen-game': makeNode('screen-game'),
    'chat-status': makeNode('chat-status', 'dim'),
    'status-pill': makeNode('status-pill', ''),
    'sig': makeNode('sig', ''),
    'chat-log': makeNode('chat-log', 'scrolly')
  };
  for (const n of Object.values(nodes)) n.classList._parent = n;
  const sigBars = { textContent: '▂▄▆█' };
  nodes.sig.querySelector = sel => (sel === 'b' ? sigBars : null);

  let emptyEl = null;
  let observerCb = null;
  let disconnected = false;
  let linked = false;
  let scheduled = [];
  let chatStatusCalls = [];

  class MockMutationObserver {
    constructor(cb) { observerCb = cb; }
    observe(target, opts) { observed.push({ id: target.id || target.className, opts }); }
    disconnect() { disconnected = true; }
    takeRecords() { return []; }
  }

  const ctx = vm.createContext({
    Date, WeakSet, Object,
    MutationObserver: MockMutationObserver,
    el: id => nodes[id] || null,
    document: { querySelector: sel => (sel === '.cmsg-empty-line' ? emptyEl : null) },
    World: { linkState: () => ({ bridged: linked, paused: false, down: false }) },
    Topbar: { _paintSig() {} },
    Chat: { isBusy: () => false, status: s => chatStatusCalls.push(s) },
    agent: { id: 'agent', name: 'NOVA' },
    setTimeout: (fn, ms) => { scheduled.push({ fn, ms }); return scheduled.length; },
    clearTimeout: () => {}
  });
  vm.runInContext(app.slice(sliceStart, sliceEnd) + '\nthis.begin = beginBridgeAuthorityGate;', ctx);
  ctx.begin();

  const ids = observed.map(o => o.id);
  A.ok(!ids.includes('screen-game'), 'live boot never attaches MutationObserver to #screen-game');
  A.ok(ids.includes('chat-status') && ids.includes('status-pill') && ids.includes('sig') && ids.includes('chat-log'),
    'observes the exact four status anchors: ' + ids.join(', '));
  const chatLogObs = observed.find(o => o.id === 'chat-log');
  A.ok(chatLogObs && chatLogObs.opts.childList === true && !chatLogObs.opts.subtree,
    '#chat-log observation is direct childList only (never subtree)');

  // Contradictory paint on status-pill synchronously folds back to CONNECTING
  nodes['status-pill'].textContent = 'ONLINE';
  nodes['status-pill'].className = '';
  observerCb();
  A.eq(nodes['status-pill'].textContent, 'CONNECTING', 'status-pill folds back to CONNECTING synchronously');
  A.eq(nodes['status-pill'].className, 'standby', 'status-pill class folds back to standby');

  // Late-mounted .cmsg-empty-line inside #chat-log gets painted AND observed once
  emptyEl = { className: 'cmsg-empty-line', textContent: 'What would you like to work on?' };
  observerCb();
  A.eq(emptyEl.textContent, 'COMMS connecting…', 'late-mounted .cmsg-empty-line folds to COMMS connecting…');
  A.eq(observed.filter(o => o.id === 'cmsg-empty-line').length, 1, 'late-mounted .cmsg-empty-line is observed once');
  observerCb();
  A.eq(observed.filter(o => o.id === 'cmsg-empty-line').length, 1, 'repeated paints do not double-observe .cmsg-empty-line');

  // Once bridge proves open, observer disconnects and restores ONLINE
  linked = true;
  scheduled[scheduled.length - 1].fn();
  A.eq(disconnected, true, 'observer disconnects once bridge authority is proven');
  A.eq(nodes['status-pill'].textContent, 'ONLINE', 'status-pill transitions to ONLINE');
  A.eq(emptyEl.textContent, 'What would you like to work on?', 'empty line restores ready copy');
  A.eq(chatStatusCalls[chatStatusCalls.length - 1], 'online', 'COMMS status transitions to online');

  // Boot times out before the next 30s snapshot. A draft suppresses starter rerenders.
  let now = 0;
  linked = false;
  ctx.Date = { now: () => now };
  ctx.World.linkState = () => ({ bridged: true, paused: false, down: !linked });
  ctx.begin();
  // A page frozen for 20 s while it draws a big station has not listened for 20 s: that is no proof of a dead link
  now = 20000;
  scheduled.pop().fn();
  A.eq(emptyEl.textContent, 'COMMS connecting…', 'a frozen page keeps CONNECTING, never a false LINK DOWN');
  for (let i = 0; i < 40 && !/unavailable/.test(emptyEl.textContent); i++) { now += 300; scheduled.pop().fn(); }
  A.ok(now >= 31000, 'twelve seconds of listening pass before the link is called down');
  const unavailable = emptyEl.textContent;
  A.ok(/COMMS unavailable/.test(unavailable), 'a stalled initial snapshot explains why COMMS is unavailable');
  Object.assign(ctx, {
    log: ctx.document, activeWs: { id: 'general', history: [] }, input: { value: 'my unsent draft' },
    interview: false, isBusy: () => false, busyPeerFor: () => null, renderAgentBusy() {},
    stopElapsedTimer() {}, updateControls() {}, status: ctx.Chat.status
  });
  vm.runInContext(A.fnBody(src('frontend/app/chat.js'), '  function syncStatus()'), ctx);
  ctx.syncStatus();
  A.eq(emptyEl.textContent, unavailable, 'a failed snapshot keeps the warning');
  linked = true;
  now = 60000;
  ctx.syncStatus();
  A.eq(emptyEl.textContent, 'What would you like to work on?', 'the idle status tick clears a stale boot warning after recovery');
  A.eq(ctx.input.value, 'my unsent draft', 'recovery preserves a draft');
  emptyEl.textContent = 'Another message';
  ctx.syncStatus();
  A.eq(emptyEl.textContent, 'Another message', 'unrelated empty copy is left alone');
}

// ================================================================================================================
// 2. SIDECAR SSOT & QUOTA RECOVERY (GH #201 CLASS)
// ================================================================================================================
function quotaStorage(limitRef, opts = {}) {
  const m = new Map();
  const used = (k, v) => { let n = 0; for (const [kk, vv] of m) if (kk !== k) n += kk.length + vv.length; return n + k.length + v.length; };
  return {
    _map: m,
    getItem(k) {
      if (opts.corruptReadback && k === 'starnet.save' && m.has(k)) return opts.corruptReadback(m.get(k));
      return m.has(k) ? m.get(k) : null;
    },
    setItem(k, v) {
      v = String(v);
      if (limitRef.limit && used(k, v) > limitRef.limit) {
        const e = new Error('The quota has been exceeded.');
        e.name = 'QuotaExceededError';
        throw e;
      }
      m.set(k, v);
    },
    removeItem(k) { m.delete(k); },
    get length() { return m.size; },
    key(i) { return Array.from(m.keys())[i] || null; }
  };
}

function makePage(ls, remoteDoc, extra = {}) {
  const c = vm.createContext(Object.assign({
    console: { warn() {}, info() {}, log() {} },
    queueMicrotask, setTimeout, clearTimeout, AbortController,
    crypto: nodeCrypto,
    localStorage: ls,
    JSON,
    fetch: async (url, init = {}) => {
      const m = (init.method || 'GET').toUpperCase();
      if (m === 'GET' && String(url).startsWith('/api/save')) {
        return { ok: true, status: 200, json: async () => ({ save: remoteDoc }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true, revision: (remoteDoc && remoteDoc._saveRevision) || 1 }) };
    }
  }, extra));
  vm.runInContext(src('frontend/app/workstreams.js'), c);
  vm.runInContext(src('frontend/app/save.js') + '\nthis.Save = Save;', c);
  vm.runInContext(src('frontend/app/cloudsavecore.js'), c);
  vm.runInContext(src('frontend/app/cloudsave.js') + '\nthis.CloudSave = CloudSave;', c);
  return c;
}

async function testSidecarSsotAndQuotaRecovery() {
  // 2a. setItem succeeds (adopted === true), THEN Save.load() fails (eviction/key-drift/readback fault):
  //     Previously skipped Save.fromDoc and returned SAVE-CACHE (unknownSentinel('cache'))!
  {
    const remote22 = make22AgentSave(6);
    const ls = quotaStorage({ limit: 0 });
    const c = makePage(ls, remote22);
    // Simulate Save.load() failing after localStorage.setItem succeeded (e.g. WebKit eviction/read fault)
    c.Save.load = () => null;
    const doc = await vm.runInContext('CloudSave.reconcile(null)', c);
    A.eq(vm.runInContext('CloudSave.isUnknownSentinel', c)(doc), false, '2a: readback failure after setItem never traps in SAVE-CACHE unknownSentinel');
    A.ok(doc && doc.agent && doc.agent.name === 'OVERSEER', '2a: resumed hero from sidecar in memory');
    A.eq(doc.version, 7, '2a: v0.13.3/v0.14.2 schema v6 migrated cleanly to v7');
    A.eq(doc.agents.length, 21, '2a: all 21 specialists (+ Overseer = 22) preserved in memory');
    A.eq(ls.getItem('starnet.save'), null, '2a: broken cache entry removed after falling back to memory');
    const h = vm.runInContext('CloudSave.health()', c);
    A.ok(h.cacheFailed === true && h.cacheFailedConfirmed === true, '2a: save health reports station-file-only confirmed');
    A.eq(h.cacheFailedReason, 'cache-readback-failed', '2a: truthful reason recorded');
  }

  // 2b. Dead-window clean journal occupying WebKit quota is reclaimed BEFORE adopting remote save:
  {
    const bigPad = 'x'.repeat(18000);
    const deadJournal = make22AgentSave(7, { _saveRevision: 10, _saveDirty: false, updatedAt: 1732300000000, workstreams: [{ id: 'general', history: [{ role: 'user', content: bigPad }] }] });
    const remote22 = make22AgentSave(7, { _saveRevision: 14, _saveDirty: false, updatedAt: 1732400000000, workstreams: [{ id: 'general', history: [{ role: 'user', content: bigPad }] }] });
    const oneSize = JSON.stringify(remote22).length;
    // Quota fits ONE copy comfortably, NOT two copies simultaneously
    const limitRef = { limit: Math.round(oneSize * 1.35) };
    const ls = quotaStorage(limitRef);
    ls.setItem('starnet.save.w.dead-window-1', JSON.stringify(deadJournal));
    const c = makePage(ls, remote22, { sessionStorage: { getItem: () => 'starnet.save', setItem() {} } });
    await vm.runInContext('CloudSave.openJournal()', c);
    const doc = await vm.runInContext('CloudSave.reconcile(Save.load())', c);
    A.ok(doc && doc.agent && doc.agents.length === 21, '2b: 22-agent station resumed cleanly');
    A.eq(ls.getItem('starnet.save.w.dead-window-1'), null, '2b: dead clean journal reclaimed BEFORE writing adopted save');
    A.ok(ls.getItem('starnet.save') !== null, '2b: adopted save fits in localStorage once dead journal is reclaimed');
    A.eq(vm.runInContext('CloudSave.health().cacheFailed', c), false, '2b: zero unnecessary QuotaExceededError');
  }

  // 2c. Corrupt/truncated localStorage + tight quota + intact 22-agent v0.13.3 station on sidecar:
  {
    const remote22 = make22AgentSave(6, { workstreams: [{ id: 'general', history: [{ role: 'user', content: 'z'.repeat(25000) }] }] });
    const limitRef = { limit: 4000 }; // way below save size (simulates full 5 MB WebKit cap)
    const ls = quotaStorage(limitRef);
    ls._map.set('starnet.save', '{"schema":"starnet.save","agent":{"id":"agent"'); // corrupt truncated JSON
    const c = makePage(ls, remote22);
    const local = vm.runInContext('Save.load()', c);
    A.eq(local, null, '2c precondition: corrupt cache returns null from Save.load()');
    const doc = await vm.runInContext('CloudSave.reconcile(Save.load())', c);
    A.eq(vm.runInContext('CloudSave.isUnknownSentinel', c)(doc), false, '2c: corrupt cache + full quota + intact sidecar never triggers SAVE-CACHE');
    A.eq(doc.version, 7, '2c: migrated to v7 in memory');
    A.eq(doc.agents.length, 21, '2c: all 22 agents restored from sidecar');
    A.eq(ls.getItem('starnet.save'), null, '2c: corrupt cache entry cleaned up');
  }

  // 2d. Forward-version guard (v8+) still returns futureSentinel even when localStorage readback fails:
  {
    const futureDoc = make22AgentSave(8);
    const ls = quotaStorage({ limit: 100 });
    const c = makePage(ls, futureDoc);
    const res = await vm.runInContext('CloudSave.reconcile(null)', c);
    A.eq(vm.runInContext('CloudSave.isFutureSentinel', c)(res), true, '2d: future save v8 returns futureSentinel even under tight quota');
    A.eq(res.version, 8, '2d: preserves reported version 8');
  }

  // 2e. Full migration ladder v1 -> v2 -> v3 -> v4 -> v5 -> v6 -> v7 (including legacy 'skynet.save' schema):
  {
    const ls = quotaStorage({ limit: 0 });
    const c = makePage(ls, null);
    const Save = c.Save;
    const v1 = {
      schema: 'skynet.save',
      version: 1,
      updatedAt: 1690000000000,
      agent: { id: 'agent', name: 'LEGACY-NOVA' },
      usage: { tokens: 100, cost: 0.02, calls: 2 },
      history: [{ role: 'user', content: 'hi from v1' }, { role: 'assistant', content: 'hello commander' }]
    };
    const m1 = Save.fromDoc(v1);
    A.eq(m1.status, 'ok', '2e: v1 skynet.save migrates cleanly via Save.fromDoc');
    A.eq(m1.doc.version, 7, '2e: v1 arrives at schema v7');
    A.ok(Array.isArray(m1.doc.workstreams) && m1.doc.workstreams.length >= 1, '2e: v1 flat history migrated into workstreams');
    A.ok(m1.doc.agent.stats && m1.doc.stationStats && m1.doc.profile && m1.doc.dossier, '2e: v2->v5 stats/profile/dossier slices seeded');
    A.eq(m1.doc.workstreams[0].titleStrong, false, '2e: v5->v6 titleStrong provenance bit seeded');

    const v5 = make22AgentSave(5);
    const m5 = Save.fromDoc(v5);
    A.eq(m5.status, 'ok', '2e: 22-agent v5 migrates cleanly');
    A.eq(m5.doc.version, 7, '2e: v5 arrives at schema v7');
    A.eq(m5.doc.agents.length, 21, '2e: v5 keeps all 22 agents');
    A.eq(m5.doc.workstreams[0].titleStrong, false, '2e: v5 workstream gets titleStrong=false');

    const v8 = Save.fromDoc(make22AgentSave(8));
    A.eq(v8.status, 'future', '2e: v8 future doc refused untouched');
  }
}

(async () => {
  testSurgicalBridgeObserver();
  await testSidecarSsotAndQuotaRecovery();
  A.report('state-ssot-quota');
})().catch(e => { console.log('FAIL: unhandled ' + ((e && e.stack) || e)); process.exit(1); });
