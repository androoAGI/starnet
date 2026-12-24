/* node test/updates-install.test.js — native installer cannot run without drain + snapshot receipt. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const UpdateCore = require('../frontend/app/updatecore.js');

const source = fs.readFileSync(path.join(__dirname, '../frontend/app/updates.js'), 'utf8') + '\n;globalThis.__Updates = Updates;';

function makeCase(opts) {
  const o = opts || {};
  const calls = [];
  const store = new Map([['starnet.save', '{"version":5,"updatedAt":99}']].concat(o.store || []));
  let lastBundle = null;
  let installCalls = 0;
  let cancelCalls = 0;
  let preparedFrozen = false;
  let prepareCalls = 0;
  const prepareForce = [];
  const opened = [];
  class Channel { constructor(fn) { this.fn = fn; } }
  const invoke = async (cmd, args) => {
    calls.push(cmd);
    if (cmd === 'open_external_url') { opened.push(args && args.url); return {}; }
    if (cmd === 'starnet_update_status') return { desktop: true, currentVersion: '1.0.0', pending: null };
    if (cmd === 'starnet_update_check') return { available: true, checkedAt: 10, update: { version: '2.0.0', body: '' } };
    if (cmd === 'starnet_update_install') { installCalls++; o.lose = args.loseUnsaved; if (o.onInstall) o.onInstall(); if (o.installError) throw o.installError; if (o.installFails) throw new Error('native failed'); return {}; }
    return {};
  };
  const fetch = async (url, init) => {
    calls.push(String(url));
    if (url === '/api/update/prepare' && !o.drain) {
      const sent = JSON.parse(init.body);
      prepareCalls++;
      prepareForce.push(sent.force === true);
      lastBundle = sent.browserStore;
      const own = o.journalKey || 'starnet.save';
      A.eq(sent.browserStore[own], store.get(own), 'prepare carries browser-owned save bytes (this window’s journal)');
      if (o.prepareBody && !(o.prepareBodyOnce && prepareCalls > 1)) return { ok: false, status: 409, json: async () => o.prepareBody };
      if (o.prepareFails) return { ok: false, status: 409, json: async () => ({ ok: false, code: 'UPDATE_SNAPSHOT_FAILED' }) };
      preparedFrozen = true;
      return { ok: true, status: 200, json: async () => ({ ok: true, receipt: o.receipt || { id: 'receipt-1' } }) };
    }
    if (url === '/api/update/prepare' && o.drain) {
      // THE GRACEFUL DRAIN fixture: a waitForRuns prepare while runs are live answers with the drain, never a receipt
      const sent = JSON.parse(init.body);
      o.drain.prepares.push({ force: sent.force === true, waitForRuns: sent.waitForRuns === true });
      if (sent.finalize) {
        A.eq([sent.pageFinalize, sent.drainId], [true, 7], 'refresh belongs to this desktop drain');
        if (o.drain.rejectFinal) return { ok: false, status: 409, json: async () => ({ error: 'refresh refused' }) };
        if (o.drain.onFinal) await o.drain.onFinal();
        return { ok: true, status: 200, json: async () => ({ ok: true, receipt: o.receipt || { id: 'receipt-drain' } }) };
      }
      if (sent.force === true) { o.drain.forced = true; return { ok: true, status: 202, json: async () => o.drain.view() }; }
      if (sent.waitForRuns === true && o.drain.runs.length) return { ok: true, status: 202, json: async () => o.drain.view() };
      return { ok: false, status: 409, json: async () => ({ ok: false, code: 'UPDATE_RUNS_ACTIVE', error: 'agent runs are still active' }) };
    }
    if (url === '/api/update/cancel') {
      cancelCalls++;
      if (o.cancelFailsAlways || (o.cancelFailsOnce && cancelCalls === 1)) {
        return { ok: false, status: 503, json: async () => ({ ok: false }) };
      }
      preparedFrozen = false;
      return { ok: true, status: 200, json: async () => ({ ok: true, frozen: false }) };
    }
    throw new Error('unexpected fetch ' + url);
  };
  const context = {
    UpdateCore,
    window: { __TAURI__: { core: { invoke, Channel } }, open() {} },
    localStorage: {
      get length() { return store.size; }, key(i) { return Array.from(store.keys())[i] || null; },
      getItem(k) { return store.has(k) ? store.get(k) : null; }, setItem(k, v) { store.set(k, String(v)); }
    },
    CloudSave: { flushForUpdate: async () => { calls.push('save'); return { ok: o.saveOk !== false }; }, journalKey: () => o.journalKey || 'starnet.save' },
    App: { pushRoster: async () => { calls.push('roster'); return o.rosterOk !== false; } },
    Channels: { busyCount: () => (o.busy | 0) },
    QuitGuard: { unsaved: () => !!o.lost },
    Harness: { api: { get: async (url) => {
      calls.push('GET ' + url);
      if (!o.drain || url !== '/api/update/status') throw new Error('unexpected get ' + url);
      if (o.drain.down) throw new Error('connection refused');
      return o.drain.status();
    } } },
    fetch, console,
    // the drain's status poll (DRAIN_POLL_MS) is driven by hand; every other timer (withTimeout's deadlines) never fires
    setTimeout: (fn, ms) => { if (o.timers && ms === 1500) { o.timers.push(fn); return o.timers.length; } return 1; }, clearTimeout: () => {},
    Date, JSON, Promise, Math, String, Number, Object, Array, RegExp, Error, encodeURIComponent
  };
  require('./helpers/frontend-esc.js').installEsc(context);
  vm.createContext(context);
  vm.runInContext(source, context, { filename: 'updates.js' });
  return {
    updates: context.__Updates, calls, opened,
    installCalls: () => installCalls,
    cancelCalls: () => cancelCalls,
    isPreparedFrozen: () => preparedFrozen,
    prepareForce,
    bundle: () => lastBundle
  };
}

async function ready(c, hooks) { await c.updates.init(hooks); await c.updates.check(true, 'test'); }

// a real recovery point of a small station (sidecar/update-preparation.js), as the page receives its receipt
async function receiptOf(files, over) {
  const os = require('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-left-out-')), ws = path.join(dir, 'workspaces');
  const put = (rel, value) => { const f = path.join(ws, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, value); };
  put('agent.roster.json', '{"version":1,"agents":[{"agentId":"agent"}]}'); put('agent.roster.json.bak', '{"version":1,"agents":[{"agentId":"agent"}]}');
  put('agent.save.json', '{"version":1,"agentId":"agent","updatedAt":1,"doc":{"agent":{"id":"agent"}}}');
  for (const rel of Object.keys(files)) put(rel, files[rel]);
  const locked = Object.assign(Object.create(fs), { readFileSync(p, ...a) {
    if (/agent\.roster\.json$|locked\.db$/.test(String(p)) && String(p).startsWith(ws)) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
    return fs.readFileSync(p, ...a);
  } });
  const R = require('../sidecar/station-recovery.js');
  const prep = require('../sidecar/update-preparation.js').makeUpdatePreparation(Object.assign({ fs, path, workspaceRoot: ws, writeDurable: require('../sidecar/durable-write.js').writeFileDurable,
    recovery: Object.assign({}, R, { capture: o => R.capture(Object.assign({}, o, { fs: locked })) }), now: () => 5000, newId: () => 'left-out', sleep: async () => {} }, over));
  try {
    const made = await prep.prepare({ targetVersion: '2.0.0', browserStore: {} });
    A.eq(made.ok, true, 'fixture: the recovery point is made (' + (made.error || 'ok') + ')');
    return JSON.parse(JSON.stringify(made.receipt));
  } finally {
    const shots = path.join(dir, 'update-snapshots');
    for (const n of fs.existsSync(shots) ? fs.readdirSync(shots) : []) fs.chmodSync(path.join(shots, n), 0o600);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

(async () => {
  // review 10-27: every window of a browser keeps its own whole-station journal (cloudsave.js); only THIS window's rides the
  // update bundle, or two journals of a big station overflow the 16 MiB the prepare route reads
  {
    const c = makeCase({ store: [['starnet.save.w.other-tab', '{"version":6,"big":true}'], ['starnet.ui.rail', 'w400']] });
    await ready(c); await c.updates.install();
    const b = c.bundle() || {};
    A.ok(b['starnet.save'] && !('starnet.save.w.other-tab' in b) && b['starnet.ui.rail'] === 'w400', 'update bundle: this window’s journal and the other station keys, never another window’s journal (' + Object.keys(b) + ')');
  }
  {
    const c = makeCase({ journalKey: 'starnet.save.w.mine', store: [['starnet.save.w.mine', '{"version":6,"mine":true}']] });
    await ready(c); await c.updates.install();
    const b = c.bundle() || {};
    A.ok(b['starnet.save.w.mine'] && !('starnet.save' in b), 'update bundle: a second tab bundles its own journal, not the first window’s (' + Object.keys(b) + ')');
  }
  {
    const c = makeCase({ saveOk: false });
    await ready(c); await c.updates.install();
    A.eq(c.installCalls(), 0, 'failed newest-save flush blocks native installer');
    A.eq(c.calls.includes('/api/update/prepare'), false, 'snapshot is not attempted over an unverified drain');
  }
  {
    const c = makeCase({ prepareFails: true });
    await ready(c); await c.updates.install();
    A.eq(c.installCalls(), 0, 'failed recovery-point creation blocks native installer');
  }
  {
    const c = makeCase({});
    await ready(c); await c.updates.install();
    A.eq(c.installCalls(), 1, 'native installer runs after a verified receipt');
    const order = ['save', 'roster', '/api/update/prepare', 'starnet_update_install'].map(x => c.calls.indexOf(x));
    A.ok(order.every((n, i) => n >= 0 && (i === 0 || n > order[i - 1])), 'drain, receipt, and native install occur in strict order');
  }
  {
    const c = makeCase({ installFails: true });
    await ready(c); await c.updates.install();
    A.eq(c.calls.includes('/api/update/cancel'), true, 'native install failure explicitly unfreezes the sidecar');
    A.eq(c.updates.isInstalling(), false, 'quit guard is restored after native failure');
  }
  {
    const c = makeCase({ installFails: true, cancelFailsOnce: true });
    await ready(c); await c.updates.install();
    A.eq(c.cancelCalls(), 2, 'a rejected thaw response is retried instead of being treated as success');
    A.eq(c.isPreparedFrozen(), false, 'native failure leaves the sidecar writable after a transient thaw failure');
  }
  {
    const c = makeCase({ installFails: true, cancelFailsAlways: true });
    await ready(c); const state = await c.updates.install();
    A.ok(/writes may still be paused/i.test(state.error), 'persistent thaw failure is disclosed instead of reporting only the installer error');
    A.eq(c.isPreparedFrozen(), true, 'persistent thaw failure remains truthfully represented by the frozen fixture');
  }
  {
    // #91: a capture failure is a dead end only if the panel offers nothing — the Update Center error must carry the
    // manual installer door (RELEASES_PAGE), because retrying the in-app update re-runs the same capture.
    const c = makeCase({ prepareBody: { ok: false, frozen: false, code: 'ENOENT', error: "ENOENT: no such file or directory, lstat 'C:\\WORKSPACES\\.checkpoints\\auditor\\git\\tw40mZg'" } });
    await ready(c); const state = await c.updates.install();
    A.eq(c.installCalls(), 0, 'a failed recovery point still blocks the native installer');
    A.ok(/^Pre-update recovery point failed - ENOENT/.test(state.error), 'the capture failure is named on the panel');
    const handlers = {};
    const body = { innerHTML: '', querySelector(sel) {
      const id = sel.replace(/^#/, '');
      if (body.innerHTML.indexOf('id="' + id + '"') < 0) return null;
      return { addEventListener(type, fn) { handlers[id + ':' + type] = fn; } };
    } };
    c.updates.render(body);
    A.ok(body.innerHTML.indexOf('Pre-update recovery point failed') >= 0, 'the error renders in the Update Center');
    A.ok(/class="up-error"[\s\S]*id="up-manual-err"/.test(body.innerHTML), 'the error card carries the manual installer button');
    A.ok(typeof handlers['up-manual-err:click'] === 'function', 'the installer button is wired');
    if (handlers['up-manual-err:click']) handlers['up-manual-err:click']({ preventDefault() {} });
    const page = (fs.readFileSync(path.join(__dirname, '../frontend/app/updates.js'), 'utf8').match(/RELEASES_PAGE = '([^']+)'/) || [])[1];
    A.ok(!!page, 'updates.js declares RELEASES_PAGE');
    A.eq(c.opened, [page], 'the button opens the public releases page (the full installer), nothing invented');
  }
  {
    // The SIDECAR is the authority on live runs. A scheduled routine, a hop or a background worker the floor never lit
    // (busyCount 0) still refuses a plain install: that must land on the GB-4 guard (WAIT / INSTALL ANYWAY), never on a
    // dead-end "recovery point failed" card that offers only the manual installer.
    const c = makeCase({ prepareBodyOnce: true, prepareBody: { ok: false, frozen: false, code: 'UPDATE_RUNS_ACTIVE', error: 'agent runs are still active' } });
    await ready(c); const state = await c.updates.install();
    A.eq(c.installCalls(), 0, 'a sidecar-refused install never reaches the native installer');
    A.eq(state.error, '', 'live runs are not reported as a failed recovery point');
    A.ok((state.confirmRuns | 0) >= 1, 'the guard card is raised from the sidecar refusal even when this window counts no busy agent');
    const handlers = {};
    const body = { innerHTML: '', querySelector(sel) {
      const id = sel.replace(/^#/, '');
      if (body.innerHTML.indexOf('id="' + id + '"') < 0) return null;
      return { addEventListener(type, fn) { handlers[id + ':' + type] = fn; } };
    } };
    c.updates.render(body);
    A.ok(/id="up-install-force"/.test(body.innerHTML) && /id="up-guard-wait"/.test(body.innerHTML), 'the guard offers WAIT FOR AGENTS and INSTALL ANYWAY');
    await handlers['up-install-force:click']();
    A.eq(c.prepareForce, [false, true], 'INSTALL ANYWAY re-asks the sidecar with force');
    A.eq(c.installCalls(), 1, 'and the forced, drained install proceeds');
  }
  /* THE GRACEFUL DRAIN: WAIT FOR AGENTS asks the sidecar to drain; the card shows what its status says; the install runs
     only after the sidecar reports the recovery point; CANCEL thaws; INSTALL ANYWAY forces; an ended drain is said. */
  function drainFixture() {
    const d = { runs: [{ runId: 'run-1', agentId: 'scout', source: 'chat', startedAt: Date.now() - 90000 }], forced: false, captured: false,
      lastDrain: null, prepares: [], down: false };
    d.view = () => ({ ok: true, frozen: false, draining: true, drain: { id: 7, startedAt: 1, forced: d.forced, canFinalize: !!d.settled, quietSince: d.runs.length ? null : 5 }, liveRuns: d.runs.slice(), liveRunCount: d.runs.length });
    d.status = () => d.captured ? { ok: true, draining: false, ready: true, frozen: true, receipt: { id: 'receipt-drain' }, liveRuns: [], liveRunCount: 0, lastDrain: { id: 7, outcome: 'captured' } }
      : d.lastDrain ? { ok: true, draining: false, ready: false, frozen: false, receipt: null, liveRuns: [], liveRunCount: 0, lastDrain: d.lastDrain }
      : Object.assign(d.view(), { ready: false, receipt: null });
    return d;
  }
  async function drive(timers, n) { for (let i = 0; i < (n || 1); i++) { const fn = timers.shift(); if (fn) await fn(); for (let k = 0; k < 5; k++) await Promise.resolve(); } }
  for (const failure of ['saveOk', 'rosterOk', 'refresh', 'unexpectedReceipt', 'cancel']) {
    const drain = drainFixture();
    const opts = { timers: [], drain };
    const c = makeCase(opts);
    await ready(c);
    await c.updates.install({ wait: true });
    if (failure === 'cancel') drain.onFinal = () => renderOf(c).handlers['up-drain-cancel:click']();
    if (failure === 'refresh') drain.rejectFinal = true;
    if (failure === 'unexpectedReceipt') drain.captured = true;
    opts[failure] = false;
    drain.runs = [];
    drain.settled = true;
    await drive(opts.timers);
    drain.captured = true;
    await drive(opts.timers);
    A.eq([c.installCalls(), c.cancelCalls(), c.updates.phase()], [0, 1, 'available'], 'never install after failed or cancelled final proof: ' + failure);
    if (failure !== 'cancel') A.ok(c.updates.snapshot().error, 'show why the update stopped: ' + failure);
  }
  function renderOf(c) {
    const handlers = {};
    const body = { innerHTML: '', querySelector(sel) {
      const id = sel.replace(/^#/, '');
      if (body.innerHTML.indexOf('id="' + id + '"') < 0) return null;
      return { addEventListener(type, fn) { handlers[id + ':' + type] = fn; } };
    } };
    c.updates.render(body);
    return { html: body.innerHTML, handlers };
  }
  {
    const timers = [];
    const drain = drainFixture();
    const c = makeCase({ drain, timers, busy: 1 });
    await ready(c);
    let st = await c.updates.install();
    A.eq(st.confirmRuns, 1, 'drain: a live run still raises the GB-4 guard first');
    const guard = renderOf(c);
    await guard.handlers['up-guard-wait:click']();
    for (let k = 0; k < 10; k++) await Promise.resolve();
    st = c.updates.snapshot();
    A.eq([st.phase, drain.prepares[0]], ['draining', { force: false, waitForRuns: true }], 'drain: WAIT FOR AGENTS asks the sidecar to wait (waitForRuns), not to force');
    A.eq(c.installCalls(), 0, 'drain: nothing is installed while the sidecar drains');
    let card = renderOf(c);
    A.ok(/WAITING FOR 1 RUN TO FINISH - NEW RUNS ARE PAUSED UNTIL THE UPDATE/.test(card.html), 'drain: the card says what it waits on and that new runs are paused');
    A.ok(/<b>SCOUT<\/b><span>chat - running 1m<\/span>/.test(card.html), 'drain: the run the sidecar named, with its source and age');
    A.ok(/id="up-drain-cancel"/.test(card.html) && /id="up-drain-force"/.test(card.html), 'drain: CANCEL UPDATE and INSTALL ANYWAY are offered');
    A.eq(/id="up-install"/.test(card.html), false, 'drain: no second INSTALL UPDATE while waiting');
    await drive(timers);
    A.ok(c.calls.includes('GET /api/update/status'), 'drain: the page follows GET /api/update/status');
    drain.runs = [];                               // the run finished
    await drive(timers);
    A.ok(/ALL RUNS FINISHED - SAVING A RECOVERY POINT/.test(renderOf(c).html), 'drain: quiet is said as quiet, not as installed');
    A.eq(c.installCalls(), 0, 'drain: still nothing installed before the sidecar has a receipt');
    drain.settled = true;
    await drive(timers);
    A.ok(drain.prepares.length >= 2 && drain.prepares.at(-1).waitForRuns === true, 'drain: a finished run makes the page re-prove its save and hand over its fresh state');
    A.eq(c.installCalls(), 1, 'drain: the install runs once the sidecar reports the recovery point');
    A.eq(c.updates.snapshot().preparationReceipt && c.updates.snapshot().preparationReceipt.id, 'receipt-drain', 'drain: with the receipt the sidecar captured');
  }
  {
    const timers = [];
    const drain = drainFixture();
    const c = makeCase({ drain, timers });
    await ready(c);
    await c.updates.install({ wait: true });
    for (let k = 0; k < 10; k++) await Promise.resolve();
    await renderOf(c).handlers['up-drain-cancel:click']();
    const st = c.updates.snapshot();
    A.eq([st.phase, st.drain, c.cancelCalls()], ['available', null, 1], 'drain: CANCEL UPDATE thaws the sidecar and leaves the update offered');
    A.ok(/id="up-install"/.test(renderOf(c).html), 'drain: INSTALL UPDATE is back');
    await drive(timers, 3);
    A.eq(c.calls.filter(x => x === 'GET /api/update/status').length, 0, 'drain: a cancelled drain is not followed any more');
  }
  {
    const timers = [];
    const drain = drainFixture();
    const c = makeCase({ drain, timers });
    await ready(c);
    await c.updates.install({ wait: true });
    for (let k = 0; k < 10; k++) await Promise.resolve();
    await renderOf(c).handlers['up-drain-force:click']();
    A.eq(drain.prepares[drain.prepares.length - 1], { force: true, waitForRuns: false }, 'drain: INSTALL ANYWAY re-asks with force');
    const html = renderOf(c).html;
    A.ok(/STOPPING 1 RUN - THE UPDATE INSTALLS ONCE IT HAS STOPPED/.test(html), 'drain: forcing is said as stopping, until the sidecar says they stopped');
    A.eq(/id="up-drain-force"/.test(html), false, 'drain: no second force key');
    drain.runs = []; drain.settled = true;
    await drive(timers);
    A.eq(c.installCalls(), 1, 'drain: the forced drain installs once the sidecar captured');
  }
  {
    const timers = [];
    const drain = drainFixture();
    const c = makeCase({ drain, timers });
    await ready(c);
    await c.updates.install({ wait: true });
    for (let k = 0; k < 10; k++) await Promise.resolve();
    drain.lastDrain = { id: 7, outcome: 'failed', code: 'EACCES', error: 'disk said no' };
    await drive(timers);
    const st = c.updates.snapshot();
    A.eq([st.phase, c.installCalls()], ['available', 0], 'drain: a drain that ended without a receipt installs nothing');
    A.ok(/^Pre-update recovery point failed - disk said no/.test(st.error), 'drain: and says the sidecar\'s reason');
  }
  {
    const timers = [];
    const drain = drainFixture();
    const c = makeCase({ drain, timers });
    await ready(c);
    await c.updates.install({ wait: true });
    for (let k = 0; k < 10; k++) await Promise.resolve();
    drain.down = true;
    await drive(timers, 3);
    A.eq(c.updates.snapshot().phase, 'draining', 'drain: a missed status read or two keeps waiting');
    await drive(timers);
    const st = c.updates.snapshot();
    A.eq([st.phase, c.installCalls()], ['available', 0], 'drain: a station that stopped answering ends the wait, installs nothing');
    A.ok(/stopped answering/.test(st.error) && /within a minute/.test(st.error), 'drain: and says the sidecar ends its own wait');
  }
  /* THE RECOVERY POINT SAYS WHAT IT IS WITHOUT (0.17 review C12): a file over its size limit, or one that could not be read,
     was only written in the receipt on disk. The screen names it from the moment the recovery point is saved, so before the
     installer runs. A file that could not be read but rides from its last good copy (here agent.roster.json) is in it. */
  {
    const receipt = await receiptOf({ 'agent/film.mov': Buffer.alloc(3 * 1048576, 1), 'agent/notes.md': 'small', 'agent/locked.db': 'x' }, { snapshotBudgetBytes: 1048576 });
    const notes = [];
    let atInstall = '';
    const c = makeCase({ receipt, onInstall: () => { atInstall = renderOf(c).html; } });
    await ready(c, { notify: (text, kind) => notes.push([text, kind]) });
    A.ok(!/RECOVERY POINT SAVED/.test(renderOf(c).html), 'nothing is said about a recovery point before there is one');
    await c.updates.install();
    A.eq(c.installCalls(), 1, 'the update still installs');
    A.ok(/RECOVERY POINT SAVED WITHOUT 2 FILES OR FOLDERS/.test(atInstall), 'before the installer runs, the screen says how much was left out');
    A.ok(/<b>agent\/film\.mov<\/b><span>did not fit, 3\.0 MB<\/span>/.test(atInstall) && /<b>agent\/locked\.db<\/b><span>could not be read<\/span>/.test(atInstall), 'and names each one, with why');
    A.ok(!/agent\/notes\.md|agent\.roster/.test(atInstall), 'and nothing that is in it');
    A.ok(notes.some(n => n[0] === 'Recovery point saved without 2 files or folders (agent/locked.db and 1 more)' && n[1] === 'warn'), 'a window with no Update Center open is told too: ' + JSON.stringify(notes));
  }
  {
    const many = {};
    for (let i = 0; i < 30; i++) many['agent/big' + String(i).padStart(2, '0') + '.bin'] = Buffer.alloc(2048 + i, 1);
    const receipt = await receiptOf(many, { snapshotBudgetBytes: 1024 });
    let atInstall = '';
    const c = makeCase({ receipt, onInstall: () => { atInstall = renderOf(c).html; } });
    await ready(c); await c.updates.install();
    A.ok(/WITHOUT 30 FILES\./.test(atInstall) && (atInstall.match(/did not fit/g) || []).length === 12 && /<li><b>and 18 more<\/b>/.test(atInstall), 'a long list is cut, with the rest counted');
  }
  {
    let atInstall = '';
    const receipt = await receiptOf({ 'agent/notes.md': 'small' });
    const c = makeCase({ receipt, onInstall: () => { atInstall = renderOf(c).html; } });
    await ready(c); await c.updates.install();
    A.ok(atInstall && !/RECOVERY POINT SAVED/.test(atInstall), 'a recovery point that holds everything needs no words');
  }
  {
    const timers = [], notes = [], drain = drainFixture();
    const receipt = await receiptOf({ 'agent/film.mov': Buffer.alloc(4096, 1) }, { snapshotBudgetBytes: 1024 });
    let atInstall = '';
    const c = makeCase({ drain, timers, receipt, onInstall: () => { atInstall = renderOf(c).html; } });
    await ready(c, { notify: (text, kind) => notes.push([text, kind]) });
    await c.updates.install({ wait: true });
    for (let k = 0; k < 10; k++) await Promise.resolve();
    drain.runs = []; drain.settled = true;
    await drive(timers);
    A.eq(c.installCalls(), 1, 'drain: installed after the wait');
    A.ok(/RECOVERY POINT SAVED WITHOUT 1 FILE\./.test(atInstall) && /agent\/film\.mov/.test(atInstall), 'drain: the same words after waiting for agents');
    A.ok(notes.some(n => /recovery point saved without 1 file \(agent\/film\.mov\), installing the update$/.test(n[0]) && n[1] === 'warn'), 'drain: and the notice does not say it is all in there: ' + JSON.stringify(notes.at(-2)));
  }
  {
    // A refused download is the updater working. Tauri rejects the invoke with the plugin's bare Display text
    // (minisign-verify 0.2.5 / reqwest): the Commander must read that NOTHING was installed, not a crypto library error.
    const sig = makeCase({ installError: 'The signature verification failed' });
    await ready(sig); const refused = await sig.updates.install();
    A.ok(/^Update refused: the download did not match the signed StarNet release\./.test(refused.error), 'a bad signature reads as a refusal: ' + refused.error);
    A.ok(/Nothing was installed; your current StarNet is unchanged\./.test(refused.error), 'and says the current install is untouched');
    A.ok(/\(The signature verification failed\)$/.test(refused.error), 'the raw updater text stays as the detail');
    const key = makeCase({ installError: 'The signature was created with a different key than the one provided' });
    await ready(key); A.ok(/^Update refused:/.test((await key.updates.install()).error), 'a wrong-key release is a refusal too');
    const net = makeCase({ installError: 'error decoding response body' });
    await ready(net); const cut = await net.updates.install();
    A.ok(/^The update download did not finish\. Nothing was installed/.test(cut.error), 'a dropped download says nothing was installed: ' + cut.error);
    A.eq(net.isPreparedFrozen(), false, 'and the station is writable again');
    // customer report 2026-11-07 (macOS 0.14.2): the updater's backup rename crossed volumes; Rust io::Error Display text
    const xdev = makeCase({ installError: 'Cross-device link (os error 18)' });
    await ready(xdev); const moved = await xdev.updates.install();
    A.ok(/^StarNet could not replace itself where it is installed/.test(moved.error), 'a cross-volume install says what happened: ' + moved.error);
    A.ok(/Nothing was installed; your current StarNet is unchanged\./.test(moved.error), 'and that the current app is untouched');
    A.ok(/Applications folder/.test(moved.error), 'and what to do about it');
    A.ok(/\(Cross-device link \(os error 18\)\)$/.test(moved.error), 'the raw updater text stays as the detail');
    A.eq(xdev.isPreparedFrozen(), false, 'and the station is writable again');
    const rofs = makeCase({ installError: 'Read-only file system (os error 30)' });
    await ready(rofs); A.ok(/^StarNet could not replace itself/.test((await rofs.updates.install()).error), 'a read-only disk reads the same way');
    // the shell's own up-front refusal (update_staging.rs) is already a sentence, and it says "downloaded": never re-worded
    const own = 'StarNet can\'t update itself from where it is running: macOS opened it from a temporary read-only copy, because it was started from the disk image or the Downloads folder. Nothing was downloaded or changed. Quit StarNet, drag it into your Applications folder, open it from there, and install the update again.';
    const trans = makeCase({ installError: own });
    await ready(trans); A.eq((await trans.updates.install()).error, own, 'the native refusal reaches the card as written');
  }
  {
    // the forward-version gate has no Update Center: it opens the same manual installer through this export
    const c = makeCase({});
    await ready(c);
    A.eq(typeof c.updates.openReleasesPage, 'function', 'Updates exports openReleasesPage');
    c.updates.openReleasesPage();
    A.eq(c.opened.length, 1, 'which opens the releases page');
  }
  {
    // WORDS THIS COMPUTER COULD NOT KEEP (0.17.0 release hold, R12-21): asked about before the restart loses them, whenever they turn up
    const press = async (c, id) => { const on = {}, el = { innerHTML: '', querySelector: s => ({ addEventListener: (t, f) => { on[s] = f; } }) }; c.updates.render(el); A.ok(el.innerHTML.includes('id="' + id + '"'), id + ' is on the card'); return on['#' + id](); };
    const card = c => { const el = { innerHTML: '', querySelector: () => null }; c.updates.render(el); return /UNSAVED WORK COULD NOT BE KEPT/.test(el.innerHTML); };
    const says = (c, re) => { const el = { innerHTML: '', querySelector: () => null }; c.updates.render(el); return re.test(el.innerHTML); };
    const LOST = 'unsaved work could not be kept on this computer';
    let o = { lost: true }, c = makeCase(o);
    await ready(c); await c.updates.install();
    A.eq([c.installCalls(), card(c)], [0, true], 'there from the start: asked first');
    o.lost = false; await c.updates.check(true, 'test');
    A.eq(card(c), false, 'kept since: CHECK NOW shows the card no more');
    // they turn up while the recovery point is saved
    o = { get receipt() { o.lost = true; return { id: 'receipt-late' }; } }; c = makeCase(o);
    await ready(c);
    let s = await c.updates.install();
    A.eq([c.installCalls(), card(c), s.phase, c.isPreparedFrozen()], [0, true, 'available', false], 'while the recovery point was saved: asked, nothing installed, the station writable again');
    // INSTALL ANYWAY is one yes: an install that failed does not carry it over to later words
    o = { lost: true, installFails: true }; c = makeCase(o);
    await ready(c); await c.updates.install(); await press(c, 'up-install-force');
    A.eq([c.installCalls(), o.lose], [1, true], 'INSTALL ANYWAY installs, and the shell is told that a person agreed');
    await c.updates.install();
    A.eq([c.installCalls(), card(c)], [1, true], 'the next install asks again');
    // that yes ends with its install, also when the install never began (R12-30)
    for (const why of ['prepareFails', 'saveFails']) {
      o = { lost: true, prepareFails: why === 'prepareFails', saveOk: why !== 'saveFails' }; c = makeCase(o);
      await ready(c); await c.updates.install(); await press(c, 'up-install-force');
      A.eq(c.installCalls(), 0, why + ': nothing was installed');
      o.prepareFails = false; o.saveOk = true; await c.updates.install();
      A.eq([c.installCalls(), card(c)], [0, true], why + ': the next press asks again');
    }
    // the words came in after the card about the agents: the next card names both, and more agents than it named ask again (R13-3)
    o = { lost: false, busy: 1 }; c = makeCase(o);
    await ready(c); await c.updates.install(); o.lost = true; await press(c, 'up-install-force');
    A.eq([c.installCalls(), card(c), says(c, /1 AGENT IS STILL WORKING/i)], [0, true, true], 'one card names the words and the agent');
    o.busy = 3; await press(c, 'up-install-force');
    A.eq([c.installCalls(), says(c, /3 AGENTS ARE STILL WORKING/i)], [0, true], 'three work by now: nothing is stopped that the card did not name');
    await press(c, 'up-install-force');
    A.eq(c.installCalls(), 1, 'that card was the question');
    // the station knows of a run this window does not: one card names both, one yes covers both
    o = { lost: true, prepareBody: { ok: false, code: 'UPDATE_RUNS_ACTIVE', error: 'agent runs are still active' }, prepareBodyOnce: true }; c = makeCase(o);
    await ready(c); await c.updates.install(); await press(c, 'up-install-force');
    A.eq([c.installCalls(), card(c)], [0, true], 'the card with the working agent names the words too');
    await press(c, 'up-install-force');
    A.eq([c.installCalls(), o.lose], [1, true], 'and then it installs');
    // INSTALL ANYWAY while the update waits for agents: asked before a run is stopped, never after (R12-32)
    const drain = { runs: [{ runId: 'r1', agentId: 'nova', source: 'chat', startedAt: 1 }], prepares: [], view: () => ({ ok: true, draining: true, drain: { id: 7, canFinalize: false }, liveRuns: drain.runs, liveRunCount: drain.runs.length }), status: () => drain.view() };
    o = { drain, timers: [], busy: 1 }; c = makeCase(o);
    await ready(c); await c.updates.install(); await press(c, 'up-guard-wait');
    o.lost = true; await press(c, 'up-drain-force');
    A.eq([!!drain.forced, card(c)], [false, true], 'no run was stopped, and the waiting card names the words');
    await press(c, 'up-drain-force');
    A.eq([drain.forced, card(c)], [true, false], 'the second press is the yes');
    // the shell looks a last time after its download
    o = { installError: LOST }; c = makeCase(o);
    await ready(c); s = await c.updates.install();
    A.eq([c.installCalls(), o.lose, card(c), s.error, c.isPreparedFrozen()], [1, false, true, '', false], 'typed during the download: the same question, not a failed install');
  }
  A.report('updates-install.test');
})().catch(e => { console.error(e); process.exit(1); });
