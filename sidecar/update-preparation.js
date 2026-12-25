/* sidecar/update-preparation.js — fail-closed pre-installer mutation barrier + verified recovery point (whenever there is
   station data to protect: see NOTHING TO PROTECT below). */
'use strict';
const { note: failNote } = require('./failopen.js');
const { localStamp } = require('./backupfile.js');

/* A pre-update bundle is one JSON string (every payload base64 inside it); V8 caps a string at ~536.8M chars, which a
   station with ~400 MB of included files used to exceed, so the in-app update could never pass this step. The capture
   is bounded twice: 256 MiB of file contents, and the bundle's whole JSON text at station-recovery's BUNDLE_MAX_CHARS
   (each file row's framing is charged too, so a station of 500k small node_modules files fits as well). What does not
   fit is listed in the bundle (report.skipped: the largest 1000 by name, the rest per folder) and in the receipt
   (tooLarge). This only governs updates made FROM a build carrying it: 0.13.x prepares with its own, unbounded copy. */
const SNAPSHOT_BUDGET_BYTES = 256 * 1024 * 1024;

/* PRE-UPDATE RECOVERY POINTS ARE PRUNED (bug 31db37b0). Every INSTALL UPDATE attempt — retries and failed installs too —
   wrote another whole-station bundle into update-snapshots and nothing ever removed one (670 MB in 7 bundles on one
   station). After a verified prepare and once at boot, the newest KEEP_SNAPSHOTS bundles (+ their receipts) stay and
   the older ones go. Only `pre-*.starnet-backup.json` files this module wrote and their `.receipt.json` are ever touched;
   the bundle a prepare just verified (`protect`) is never removed. They are read-only (0o400), so each is made writable
   first. A file that cannot be removed is reported and left; pruning never fails the update. */
const KEEP_SNAPSHOTS = 3;
const SNAPSHOT_BUNDLE = /^pre-.+\.starnet-backup\.json$/i;

/* NOTHING TO PROTECT, NOTHING WRITTEN (the gh#123 family). Every build's onboarding gate reads a bundle in update-snapshots
   as a prior install, so an update prepared BEFORE onboarding (an empty workspace) trapped the next boot in Recovery Mode.
   The bundle is skipped only when there is nothing for it to recover, which takes BOTH: the workspace holds no station
   data (the host's holdsStationData(): no founded station, no save or roster, nothing the frozen fallback calls station
   state) AND the page's browser store holds no station-save journal (a starnet.save* key with a value: the page's own
   copy of a station the workspace may not have yet). Then no bundle and no receipt file are written, and the receipt
   lives in memory: { station: 'none', snapshot: null }. The barrier (freeze, drain, quiescence) is unchanged. A host
   that injects no holdsStationData, or a check that cannot answer, always captures. */
const SAVE_JOURNAL = /^(?:starnet|skynet)\.save(?:\.|$)/i;   // the window journals, their merge notes, the pre-migrate backup
function holdsSaveJournal(store) {
  return Object.keys(store).some(key => SAVE_JOURNAL.test(key) && store[key] != null && String(store[key]).length > 0);
}
function pruneSnapshots(o) {
  const fs = o.fs, path = o.path, dir = o.dir;
  const keep = Number.isFinite(o.keep) ? Math.max(1, o.keep) : KEEP_SNAPSHOTS;
  const key = f => path.resolve(f).toLowerCase();
  const protect = new Set((o.protect || []).filter(Boolean).map(key));
  const removed = [], errors = [];
  let names;
  try { names = fs.readdirSync(dir); }
  catch (e) { return { removed, errors: e && e.code === 'ENOENT' ? errors : [{ file: dir, code: (e && e.code) || String(e) }] }; }
  const bundles = [];
  for (const name of names) {
    if (!SNAPSHOT_BUNDLE.test(name)) continue;
    const file = path.join(dir, name);
    let st = null;
    try { st = fs.statSync(file); } catch (e) { errors.push({ file, code: (e && e.code) || String(e) }); }
    if (st && st.isFile()) bundles.push({ file, mtime: Number(st.mtimeMs) || 0, name });
  }
  // newest first; the name carries the prepare's clock, so it breaks an mtime tie
  bundles.sort((a, b) => b.mtime - a.mtime || (a.name < b.name ? 1 : a.name > b.name ? -1 : 0));
  let slots = keep - bundles.filter(b => protect.has(key(b.file))).length;
  for (const b of bundles) {
    if (protect.has(key(b.file))) continue;
    if (slots > 0) { slots--; continue; }
    // the receipt first: a bundle left without one is still found (and retried) next time; an orphan receipt never is
    let ok = true;
    for (const file of [b.file + '.receipt.json', b.file]) {
      if (!ok) break;
      try {
        if (!fs.existsSync(file)) continue;
        fs.chmodSync(file, 0o600);
        fs.unlinkSync(file);
        removed.push(file);
      } catch (e) { ok = false; errors.push({ file, code: (e && e.code) || String(e) }); }
    }
  }
  return { removed, errors };
}

/* A process stopped mid-write leaves <bundle>.tmp-<pid>-<nonce> beside where the bundle was going: a whole station in readable
   text, in Downloads, that nobody knows about. At boot the ones this feature names, and only those, go. A live writer's stays. */
const BACKUP_TEMP = /^starnet-recovery-[0-9-]+\.starnet-recovery\.json\.tmp-(\d+)-[A-Za-z0-9]+$/;
function sweepBackupTemps(o) {
  const fs = o.fs, path = o.path, dir = o.dir;
  const alive = typeof o.pidAlive === 'function' ? o.pidAlive : pid => { try { process.kill(pid, 0); return true; } catch (e) { return !!(e && e.code === 'EPERM'); } };
  const removed = [], errors = [];
  let names;
  try { names = fs.readdirSync(dir); } catch (_) { return { removed, errors }; }
  for (const name of names) {
    const m = BACKUP_TEMP.exec(name);
    if (!m || alive(Number(m[1]))) continue;
    const file = path.join(dir, name);
    try { fs.unlinkSync(file); removed.push(file); } catch (e) { errors.push({ file, code: (e && e.code) || String(e) }); }
  }
  return { removed, errors };
}

function makeUpdatePreparation(deps) {
  const d = deps || {};
  const fs = d.fs;
  const path = d.path;
  const recovery = d.recovery;
  const writeDurable = d.writeDurable;
  const workspaceRoot = path.resolve(String(d.workspaceRoot || ''));
  const now = typeof d.now === 'function' ? d.now : function () { return 0; };
  const newId = typeof d.newId === 'function' ? d.newId : function () { return String(now()); };
  const sleep = typeof d.sleep === 'function' ? d.sleep : function (ms) { return new Promise(resolve => setTimeout(resolve, ms)); };
  const liveRuns = typeof d.liveRuns === 'function' ? d.liveRuns : function () { return 0; };
  // the rows behind that count the host can name ({ runId, agentId, source, startedAt, state, lineId?, delegated? }):
  // what a drain says it waits on, and the run ids it lets finish
  const liveRunList = typeof d.liveRunList === 'function' ? d.liveRunList : function () { return []; };
  // jobUnderWay(lineJobId, at) -> bool: that saved workflow job came in before `at`, or a workflow handed it on (linejobs.js underWay)
  const jobUnderWay = typeof d.jobUnderWay === 'function' ? d.jobUnderWay : function () { return false; };
  const drainPollMs = Number.isFinite(d.drainPollMs) && d.drainPollMs > 0 ? d.drainPollMs : 250;
  const drainSettleMs = Number.isFinite(d.drainSettleMs) && d.drainSettleMs >= 0 ? d.drainSettleMs : 3000;
  const drainLeaseMs = Number.isFinite(d.drainLeaseMs) && d.drainLeaseMs > 0 ? d.drainLeaseMs : 60000;
  const abortRuns = typeof d.abortRuns === 'function' ? d.abortRuns : function () {};
  const appVersion = typeof d.appVersion === 'function' ? d.appVersion : function () { return 'unknown'; };
  const onFreeze = typeof d.onFreeze === 'function' ? d.onFreeze : function () {};
  const onThaw = typeof d.onThaw === 'function' ? d.onThaw : function () {};
  const holdsStationData = typeof d.holdsStationData === 'function' ? d.holdsStationData : function () { return true; };
  const snapshotBudget = Number.isFinite(d.snapshotBudgetBytes) && d.snapshotBudgetBytes >= 0 ? d.snapshotBudgetBytes : SNAPSHOT_BUDGET_BYTES;
  // the bundle's JSON-text limit: station-recovery's own default unless a test scales it down
  const snapshotBudgetChars = Number.isFinite(d.snapshotBudgetChars) && d.snapshotBudgetChars > 0 ? d.snapshotBudgetChars : undefined;
  const keepSnapshots = Number.isFinite(d.keepSnapshots) ? Math.max(1, d.keepSnapshots) : KEEP_SNAPSHOTS;
  const snapshotsDir = path.join(path.dirname(workspaceRoot), 'update-snapshots');
  if (!fs || !path || !recovery || typeof recovery.capture !== 'function' || typeof writeDurable !== 'function') {
    throw new Error('update-preparation: fs, path, recovery, and writeDurable are required');
  }

  let frozen = false;
  let activeMutations = 0;
  let completedMutations = 0;
  let receipt = null;
  let generation = 0;   // bumped by every prepare and every cancel: a prepare whose generation moved on was cancelled
  let backingUp = false;   // the barrier is up for a recovery bundle: it comes down by itself, unlike a prepare's
  /* THE GRACEFUL DRAIN (0.16.1). prepare({ waitForRuns: true }) with runs live no longer refuses UPDATE_RUNS_ACTIVE: it
     raises a SOFT barrier and returns at once. While `draining` is set:
       - no NEW run starts (refusesRun: the host's run admission asks it), and the background launchers stand down
         (isDraining feeds the host's updateHolding); a run that was live when the drain began, a turn already queued
         behind one, a worker it delegates (parentRunId) and what is left of a workflow under way (its later steps, a job
         it hands on to another line, a job already accepted) still run, so the live work finishes the way it would have
         without an update;
       - HTTP writes stay OPEN: a live run's permission answer, a STOP, the page's saves, the run's own finalizers;
       - status() names what it waits on (liveRuns rows + the count), and each status read renews the drain's lease.
     Once the station has been quiet (no live run, no in-flight write) for drainSettleMs, the drain hands over to the
     same capture an immediate prepare runs (drain before freeze, freeze, capture, read back, receipt) and status
     reports the receipt (ready). cancel() ends the drain at any point and thaws everything; prepare({ force: true })
     during a drain aborts the live runs (INSTALL ANYWAY) and the drain then captures once they have settled. A drain
     nobody reads for drainLeaseMs (the window that asked was closed or reloaded) cancels itself: the station never
     stays half-frozen for an update no one is waiting to install. Its end is kept in lastDrain for the page to read. */
  let draining = null;   // { id, startedAt, targetVersion, browserStore, forced, admitted, quietSince, watchedAt }
  let lastDrain = null;  // { id, outcome: 'captured' | 'failed' | 'cancelled' | 'abandoned', code?, error?, at }

  function isControl(url) {
    const bare = String(url || '').split('?')[0];
    return bare === '/api/update/prepare' || bare === '/api/update/cancel' || bare === '/api/update/status' || bare === '/api/recovery/backup';
  }

  function isHookCancel(verb, url) {
    const u = String(url || '');
    return (verb === 'DELETE' && /^\/api\/hooks\/[^/]+\/jobs\/[^/?#]+(?:\?.*)?$/.test(u))
      || (verb === 'POST' && /^\/api\/hooks\/[^/]+\/jobs\/[^/?#]+\/(?:cancel|stop)(?:\?.*)?$/.test(u));
  }

  function beginRequest(method, url) {
    const verb = String(method || '').toUpperCase();
    if (verb === 'GET' || verb === 'HEAD' || verb === 'OPTIONS' || isControl(url)) return { ok: true, tracked: false, release: function () {} };
    // a refusal still carries release(): serveTriggerHook releases its ticket in a finally, refused or not
    if (frozen) return { ok: false, tracked: false, code: 'UPDATE_MUTATIONS_FROZEN', release: function () {} };
    // a line-trigger webhook fire starts new work: during a drain it is told to retry (its 503), never accepted
    // into a durable job the drain would then refuse to run; an authenticated job cancel (GH #97) stays open as a STOP
    if (draining && /^\/api\/hooks\//.test(String(url || '')) && !isHookCancel(verb, url)) return { ok: false, tracked: false, code: 'UPDATE_DRAINING', release: function () {} };
    activeMutations++;
    let released = false;
    return { ok: true, tracked: true, release: function () {
      if (released) return;
      released = true;
      activeMutations = Math.max(0, activeMutations - 1);
      completedMutations++;
    } };
  }

  async function waitForQuiescence(timeoutMs) {
    const deadline = now() + Math.max(250, Number(timeoutMs) || 5000);
    while (activeMutations > 0 || Number(liveRuns()) > 0) {
      if (now() >= deadline) return false;
      await sleep(25);
    }
    return true;
  }

  // { files, bytes, paths } of what the budget left out. The bundle lists the largest left-out files by name and folds
  // the rest into one row per folder ({ path: 'agent/webapp/**', files, bytes }); the receipt keeps the 200 largest rows
  const TOO_LARGE = String(recovery.BUDGET_SKIP_REASON || 'too large for the pre-update recovery point');
  function tooLargeSummary(bundle) {
    const rows = (bundle && bundle.report && Array.isArray(bundle.report.skipped) ? bundle.report.skipped : []).filter(s => s && s.reason === TOO_LARGE);
    rows.sort((a, b) => (Number(b.bytes) || 0) - (Number(a.bytes) || 0));
    return {
      reason: TOO_LARGE, files: rows.reduce((n, s) => n + (Number(s.files) || 1), 0), bytes: rows.reduce((n, s) => n + (Number(s.bytes) || 0), 0),
      paths: rows.slice(0, 200).map(s => Number(s.files) > 0
        ? { path: String(s.path), bytes: Number(s.bytes) || 0, files: Number(s.files) }
        : { path: String(s.path), bytes: Number(s.bytes) || 0 })
    };
  }

  /* WHAT THE RECOVERY POINT IS WITHOUT: every file a person would miss after going back to it, for the update screen to name
     before it installs. Not here: what is never in one (sign-ins, key files, locks), a torn store kept as it was, and a store
     that could not be read but rides from its last good .bak. The ones that could not be saved first, then the largest. */
  const LEFT_OUT = [['unreadable', /^(?:unreadable|omitted): /], ['size', /^too large for /], ['name', /^unportable name: /],
    ['damaged', /^torn: .*left out/], ['link', /^symbolic links /]];
  function leftOutSummary(bundle) {
    const skipped = (bundle && bundle.report && Array.isArray(bundle.report.skipped) ? bundle.report.skipped : []).filter(Boolean);
    const inIt = new Set(skipped.filter(s => /^promoted: /.test(String(s.reason))).map(s => String(s.path).replace(/\.bak$/, '')));
    const rows = [];
    for (const s of skipped) {
      const kind = LEFT_OUT.find(k => k[1].test(String(s.reason))), path = String(s.path), folder = Number(s.files) > 0;
      if (!kind || (!folder && inIt.has(path))) continue;
      if (!folder) inIt.add(path);   // unreadable, and then too large for its .bak too: one file, one row
      rows.push(Object.assign({ path: path, why: kind[0] }, Number(s.bytes) > 0 && { bytes: Number(s.bytes) }, folder && { files: Number(s.files) }));
    }
    const sized = r => (r.why === 'size' ? 1 : 0);
    rows.sort((a, b) => sized(a) - sized(b) || (b.bytes || 0) - (a.bytes || 0) || a.path.localeCompare(b.path));
    return { files: rows.reduce((n, r) => n + (r.files || 1), 0), paths: rows.slice(0, 200) };
  }

  function safeTarget(value) { return String(value || 'unknown').replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 80) || 'unknown'; }
  // only a definite "no station data" skips the bundle; an unanswerable check captures
  function nothingToProtect(browserStore) {
    if (holdsSaveJournal(browserStore)) return false;
    try { return holdsStationData() === false; }
    catch (e) { return false; }
  }

  async function prepare(opts) {
    const o = opts || {};
    // A late desktop reply must never begin another preparation or reuse an unrelated receipt.
    if (o.finalize || o.drainId != null) {
      if (!draining || !draining.pageFinalize || o.drainId !== draining.id || o.targetVersion !== draining.targetVersion) {
        return { ok: false, frozen, code: 'UPDATE_WAIT_CHANGED', error: 'The update wait changed. Check for updates again.' };
      }
      if (o.finalize) {
        const dr = draining;
        if (!canFinalize(dr)) return drainReply(dr);
        if (!o.browserStore || typeof o.browserStore !== 'object' || Array.isArray(o.browserStore)) {
          return { ok: false, frozen, code: 'UPDATE_MISSING_WINDOW_STATE' };
        }
        dr.browserStore = o.browserStore;
        return captureDrain(dr);
      }
      return drainAgain(o);
    }
    if (o.pageFinalize && (draining || frozen)) return { ok: false, frozen, code: 'UPDATE_BUSY', error: 'Another update or backup is already in progress.' };
    if (frozen && receipt) return { ok: true, frozen: true, receipt: receipt, reused: true };
    if (frozen) return { ok: false, frozen: true, code: 'UPDATE_PREPARATION_IN_PROGRESS' };
    if (draining && draining.pageFinalize) return { ok: false, frozen, code: 'UPDATE_DRAINING', error: 'An update is waiting for this station.' };
    if (draining) return drainAgain(o);
    if (o.pageFinalize && o.force && Number(liveRuns()) > 0) return startDrain(o);
    // the page asked to WAIT for live runs: a soft barrier now, the capture once the station is quiet (THE GRACEFUL DRAIN)
    if (o.waitForRuns === true && !o.force && Number(liveRuns()) > 0) return startDrain(o);
    frozen = true;   // the HTTP + new-run barrier: nothing NEW starts from here
    const gen = ++generation;
    try {
      const live = Number(liveRuns());
      if (live > 0 && !o.force) throw Object.assign(new Error('agent runs are still active'), { code: 'UPDATE_RUNS_ACTIVE' });
      if (live > 0) abortRuns();   // INSTALL ANYWAY
      return await freezeAndCapture(o, gen, live);
    } catch (e) {
      return prepareFailed(e, gen);
    }
  }

  // a prepare's failure: the barrier comes down, unless a cancel already took it (or a newer prepare now owns it)
  function prepareFailed(e, gen) {
    // cancelled mid-drain: cancel() already thawed, and the barrier may now belong to a NEWER prepare — never touch it
    if (gen !== generation) return { ok: false, frozen: frozen, code: 'UPDATE_PREPARATION_CANCELLED', error: 'the update was cancelled' };
    frozen = false;
    receipt = null;
    try { onThaw(); } catch (_) {}
    return { ok: false, frozen: false, code: (e && e.code) || 'UPDATE_SNAPSHOT_FAILED', error: (e && e.message) || String(e) };
  }

  // the hard barrier is already up (frozen) under generation `gen`: drain what is in flight, freeze durable writes,
  // capture, read back, write the receipt. Throws on any unproven step; the caller brings the barrier down.
  async function freezeAndCapture(o, gen, live) {
    const stillOurs = () => {
      if (gen !== generation) throw Object.assign(new Error('the update was cancelled'), { code: 'UPDATE_PREPARATION_CANCELLED' });
    };
    {
      // DRAIN BEFORE FREEZE, on every path: a run's finalizer (aborted or not) and an in-flight mutation (a /v1 run is
      // only a mutation) book their spend through the freezing writer. Freezing first made that write throw and
      // stranded the settlement receipt across the upgrade ("Spend history is unavailable" on the next boot).
      const drained = await waitForQuiescence(o.timeoutMs);
      stillOurs();
      if (!drained) {
        throw Object.assign(new Error(live > 0 ? 'aborted agent runs did not finish before the update deadline'
          : 'workspace did not become quiescent before the update deadline'), { code: 'UPDATE_QUIESCENCE_TIMEOUT' });
      }
      onFreeze();
      const quiet = await waitForQuiescence(o.timeoutMs);
      stillOurs();
      if (!quiet) throw Object.assign(new Error('workspace did not become quiescent before the update deadline'), { code: 'UPDATE_QUIESCENCE_TIMEOUT' });

      const createdAt = Number(now());
      const id = String(createdAt) + '-' + String(newId()).replace(/[^A-Za-z0-9_-]+/g, '').slice(0, 80);
      const browserStore = o.browserStore && typeof o.browserStore === 'object' ? o.browserStore : {};
      const receiptHead = () => ({
        schema: 'starnet.update-preparation', version: 1, id: id,
        createdAt: createdAt, fromVersion: String(appVersion() || 'unknown'), targetVersion: String(o.targetVersion || ''),
        frozen: true, activeMutations: activeMutations, liveRuns: Number(liveRuns()),
        completedMutation: 'http:' + completedMutations
      });
      // decided under the freeze, after the drain: nothing can found a station behind this check
      if (nothingToProtect(browserStore)) {
        receipt = Object.assign(receiptHead(), { station: 'none', snapshot: null });
        return { ok: true, frozen: true, receipt: receipt, pruned: 0 };
      }
      const dir = path.join(path.dirname(workspaceRoot), 'update-snapshots');
      const bundleFile = path.join(dir, 'pre-' + safeTarget(o.targetVersion) + '-' + id + '.starnet-backup.json');
      let bundle = recovery.capture({
        workspaceRoot: workspaceRoot,
        browserStore: browserStore,
        now: createdAt,
        appVersion: appVersion(),
        lastCompletedMutation: 'http:' + completedMutations,
        maxBytes: snapshotBudget,
        maxChars: snapshotBudgetChars
      });
      const written = recovery.writeBundleAtomic({ bundle: bundle, file: bundleFile, allowIncomplete: true });
      bundle = null;   // the read-back below holds a second whole copy: never keep both alive at once
      const readBack = recovery.readBundle(bundleFile);
      const fingerprint = recovery.semanticFingerprint(readBack);
      if (readBack.manifestSha256 !== written.manifestSha256) throw new Error('snapshot manifest read-back mismatch');

      const receiptFile = bundleFile + '.receipt.json';
      const nextReceipt = Object.assign(receiptHead(), {
        snapshot: { file: bundleFile, bytes: written.bytes, sha256: written.sha256, manifestSha256: written.manifestSha256 },
        semanticFingerprint: fingerprint,
        requirements: readBack.report && readBack.report.requirements || [],
        // entries the capture could not read (#91: vanished/locked/unresolvable) — the receipt never implies a byte-complete station
        unreadable: (readBack.report && Array.isArray(readBack.report.skipped) ? readBack.report.skipped : []).filter(s => /^unreadable: /.test(String(s && s.reason))),
        // files left out because the recovery point is one bounded JSON string (largest agent workspace files first)
        tooLarge: tooLargeSummary(readBack),
        leftOut: leftOutSummary(readBack),
        browserKeys: Array.isArray(readBack.browser) ? readBack.browser.length : 0
      });
      writeDurable({ fs: fs, path: path }, receiptFile, JSON.stringify(nextReceipt, null, 2) + '\n');
      const receiptBack = JSON.parse(fs.readFileSync(receiptFile, 'utf8'));
      if (!receiptBack || receiptBack.id !== id || receiptBack.snapshot.manifestSha256 !== written.manifestSha256) {
        throw new Error('update receipt read-back mismatch');
      }
      // Integrity hashes are authoritative; read-only mode adds a practical guard against accidental rewrites.
      try { fs.chmodSync(bundleFile, 0o400); } catch (_) {}   // owner-only: the bundle holds the whole station (0o444 was world-readable)
      try { fs.chmodSync(receiptFile, 0o400); } catch (_) {}
      nextReceipt.receiptFile = receiptFile;
      receipt = nextReceipt;
      // only now that this recovery point is verified on disk do the older ones go
      const pruned = pruneSnapshots({ fs: fs, path: path, dir: dir, keep: keepSnapshots, protect: [bundleFile] });
      return { ok: true, frozen: true, receipt: nextReceipt, pruned: pruned.removed.length };
    }
  }

  // the live runs the host can name, in a fixed shape (a host that cannot list them yields [] and a note, never a throw)
  function listLive() {
    let rows;
    try { rows = liveRunList(); } catch (e) { failNote('update-preparation.live-list', e); rows = []; }
    if (!Array.isArray(rows)) return [];
    return rows.filter(r => r && typeof r === 'object').slice(0, 50).map(r => {
      const row = { runId: String(r.runId || ''), agentId: String(r.agentId || 'agent'), source: String(r.source || ''),
        startedAt: Number.isFinite(r.startedAt) ? r.startedAt : null, state: String(r.state || '') };
      if (r.lineId) row.lineId = String(r.lineId);
      if (r.delegated) row.delegated = true;
      if (r.internal) row.internal = true;
      return row;
    });
  }
  // Desktop waits for the final page save. Other clients keep the original automatic capture.
  function canFinalize(dr) {
    return !!(dr.pageFinalize && dr.quietSince && Number(now()) - dr.quietSince >= drainSettleMs &&
      Number(liveRuns()) === 0 && activeMutations === 0);
  }
  function drainView(dr) {
    return { id: dr.id, startedAt: dr.startedAt, targetVersion: dr.targetVersion, forced: dr.forced,
      canFinalize: canFinalize(dr), quietSince: dr.quietSince || null, settleMs: drainSettleMs, leaseMs: drainLeaseMs };
  }
  function drainReply(dr) {
    return { ok: true, frozen: false, draining: true, drain: drainView(dr), liveRuns: listLive(), liveRunCount: Number(liveRuns()) || 0 };
  }

  function startDrain(o) {
    const gen = ++generation;
    const rows = listLive();
    const t = Number(now());
    const dr = {
      id: gen, startedAt: t, targetVersion: String(o.targetVersion || ''),
      browserStore: o.browserStore && typeof o.browserStore === 'object' ? o.browserStore : {},
      pageFinalize: o.pageFinalize === true, forced: o.force === true, quietSince: 0, watchedAt: t,
      // what may still run: the runs live now, then whatever they delegate (restOfWorkflow below: and the workflows under way)
      admitted: new Set(rows.map(r => r.runId).filter(Boolean))
    };
    draining = dr;
    if (dr.forced) {
      try { abortRuns(); }
      catch (e) { draining = null; return prepareFailed(e, gen); }
    }
    lastDrain = null;
    Promise.resolve().then(() => runDrain(dr)).catch(e => failNote('update-preparation.drain', e));
    return drainReply(dr);
  }

  // a prepare while a drain is waiting: INSTALL ANYWAY aborts the live runs (the drain captures once they settled);
  // another WAIT refreshes the window state the capture will carry; a plain prepare is told a drain is in the way
  function drainAgain(o) {
    const dr = draining;
    if (o.force === true) {
      dr.forced = true;
      dr.quietSince = 0;
      abortRuns();
      return drainReply(dr);
    }
    if (o.waitForRuns === true) {
      if (o.browserStore && typeof o.browserStore === 'object') dr.browserStore = o.browserStore;
      dr.watchedAt = Number(now());
      return drainReply(dr);
    }
    return Object.assign(drainReply(dr), { ok: false, code: 'UPDATE_DRAINING', error: 'an update is already waiting for live runs to finish' });
  }

  async function runDrain(dr) {
    while (draining === dr) {
      if (Number(now()) - dr.watchedAt > drainLeaseMs) {
        // nobody is reading this drain any more: end it as a cancel would, and say why
        generation++;
        draining = null;
        lastDrain = { id: dr.id, outcome: 'abandoned', at: Number(now()) };
        try { onThaw(); } catch (e) { failNote('update-preparation.drain-thaw', e); }
        return;
      }
      // The desktop proof writes its own save and roster. They must finish before capture
      // (canFinalize), but restarting the settle timer on those writes can loop forever.
      if (Number(liveRuns()) === 0 && (dr.pageFinalize || activeMutations === 0)) {
        if (!dr.quietSince) dr.quietSince = Number(now());
        if (!dr.pageFinalize && Number(now()) - dr.quietSince >= drainSettleMs) break;
      } else dr.quietSince = 0;
      await sleep(drainPollMs);
    }
    if (draining !== dr) return;   // cancelled (cancel() recorded it) while it slept
    return captureDrain(dr);
  }

  async function captureDrain(dr) {
    // QUIET: the hard barrier goes up in the same tick the soft one comes down, so nothing starts between them
    draining = null;
    frozen = true;
    try {
      const result = await freezeAndCapture({ targetVersion: dr.targetVersion, browserStore: dr.browserStore, timeoutMs: 8000 }, dr.id, 0);
      lastDrain = { id: dr.id, outcome: 'captured', at: Number(now()) };
      return result;
    } catch (e) {
      const r = prepareFailed(e, dr.id);
      lastDrain = r.code === 'UPDATE_PREPARATION_CANCELLED'
        ? { id: dr.id, outcome: 'cancelled', at: Number(now()) }
        : { id: dr.id, outcome: 'failed', code: r.code, error: r.error, at: Number(now()) };
      return r;
    }
  }

  /* What is left of a workflow that was under way when the wait began. A LATER STEP always is: the line runner alone marks one (lineHop),
     and the job's first step came through here itself. Asked of the step, never of what is live at the moment WAIT is pressed: between two
     steps nothing of the workflow runs. A FIRST STEP is only when its saved job came in before the wait or was handed on by a workflow that
     is finishing; a new job on the same line waits like any other. INSTALL ANYWAY (forced) lets no further step start. */
  function restOfWorkflow(r, since) {
    if (r.lineHop === true) return true;
    if (!r.lineJobId) return false;
    try { return jobUnderWay(String(r.lineJobId), since) === true; }
    catch (e) { failNote('update-preparation.job-under-way', e); return false; }
  }

  /* The host's run admission asks this before a run starts (runOnceCore): null = it may run, else { code, message }.
     Under the hard barrier nothing starts. During a drain only the live work finishing may: a run admitted before the
     drain began (a queued turn included), a worker one of those delegates, and the rest of a workflow under way; each
     run let through joins that set, so its own workers may run too. */
  function refusesRun(opts) {
    if (frozen) return { code: 'UPDATE_MUTATIONS_FROZEN', message: 'StarNet is frozen at a verified pre-update recovery point.' };
    const dr = draining;
    if (!dr) return null;
    const r = opts && typeof opts === 'object' ? opts : {};
    const id = String(r.runId || ''), parent = String(r.parentRunId || '');
    if ((id && dr.admitted.has(id)) || (parent && dr.admitted.has(parent)) || (!dr.forced && restOfWorkflow(r, dr.startedAt))) {
      if (id) dr.admitted.add(id);
      return null;
    }
    return { code: 'UPDATE_DRAINING', message: 'StarNet is letting live runs finish before it installs an update, so no new run starts now. New runs start after the update, or as soon as the update is cancelled.' };
  }

  /* THE RECOVERY BUNDLE A PERSON ASKS FOR (#119, SETTINGS > APP & BACKUP). The same barrier as an update (drain, freeze,
     capture, read back) with two differences: it always comes down again, and nothing is forced. A live run refuses it,
     because stopping someone's work is not what "back up" means. The credentials are excluded exactly as they are from
     a pre-update bundle. A locked connector store does not cost the person the rest of the station: it is left out and
     said so. Only the one-string cap applies, so a large agent workspace is listed as left out, not fatal.
     Never overwrites and never writes inside the station: the folder comes from the host, the name from here. */
  async function createBackup(opts) {
    const o = opts || {};
    if (frozen) return { ok: false, frozen: true, code: receipt ? 'UPDATE_PREPARED' : 'RECOVERY_BARRIER_BUSY', error: 'An update or another backup is using the station right now. Try again when it has finished.' };
    if (draining) return { ok: false, frozen: false, code: 'UPDATE_DRAINING', error: 'An update is waiting for live runs to finish. Try again when it has finished or has been cancelled.' };
    if (!o.dir) return { ok: false, frozen: false, code: 'BACKUP_NO_FOLDER', error: 'no folder to save the bundle into' };
    frozen = true;
    backingUp = true;
    const gen = ++generation;
    const stillOurs = () => {
      if (gen !== generation) throw Object.assign(new Error('the backup was cancelled'), { code: 'BACKUP_CANCELLED' });
    };
    let file = null, committed = false;
    // a failure after the file landed must not leave a whole station behind under a line saying nothing was written
    const unproven = () => {
      if (!committed) return {};
      try { fs.chmodSync(file, 0o600); } catch (e) { failNote('update-preparation.unproven-chmod', e); }
      try { fs.unlinkSync(file); return {}; } catch (_) { return { leftFile: file }; }
    };
    try {
      const live = Number(liveRuns());
      if (live > 0) throw Object.assign(new Error(live + (live === 1 ? ' agent run is' : ' agent runs are') + ' still working. Let them finish or stop them, then create the bundle.'), { code: 'BACKUP_RUNS_ACTIVE' });
      const drained = await waitForQuiescence(o.timeoutMs);
      stillOurs();
      if (!drained) throw Object.assign(new Error('the station did not become quiet in time. Try again in a moment.'), { code: 'BACKUP_QUIESCENCE_TIMEOUT' });
      onFreeze();
      const quiet = await waitForQuiescence(o.timeoutMs);
      stillOurs();
      if (!quiet) throw Object.assign(new Error('the station did not become quiet in time. Try again in a moment.'), { code: 'BACKUP_QUIESCENCE_TIMEOUT' });

      const dir = path.resolve(String(o.dir));
      const inside = path.relative(workspaceRoot, dir);
      if (inside === '' || (!path.isAbsolute(inside) && inside !== '..' && inside.indexOf('..' + path.sep) !== 0)) {
        throw Object.assign(new Error('a recovery bundle cannot be saved inside the station it backs up'), { code: 'BACKUP_FOLDER_INSIDE_STATION' });
      }
      const createdAt = Number(now());
      const at = localStamp(createdAt), base = 'starnet-recovery-' + at.day.replace(/-/g, '') + '-' + at.time;
      for (let i = 1; i <= 99 && !file; i++) {
        const candidate = path.join(dir, base + (i === 1 ? '' : '-' + i) + '.starnet-recovery.json');
        if (!fs.existsSync(candidate)) file = candidate;
      }
      if (!file) throw Object.assign(new Error('too many bundles with the same name in ' + dir), { code: 'BACKUP_NAME_TAKEN' });
      let bundle = recovery.capture({
        workspaceRoot: workspaceRoot,
        browserStore: o.browserStore && typeof o.browserStore === 'object' ? o.browserStore : {},
        now: createdAt,
        appVersion: appVersion(),
        lastCompletedMutation: 'http:' + completedMutations,
        maxChars: snapshotBudgetChars || recovery.BUNDLE_MAX_CHARS,
        budgetReason: recovery.EXPLICIT_BUDGET_REASON,
        omitUnavailableCredentialStores: true
      });
      const written = recovery.writeBundleAtomic({ bundle: bundle, file: file, allowIncomplete: true, noOverwrite: true });
      committed = true;
      bundle = null;   // the read-back below holds a second whole copy: never keep both alive at once
      const readBack = recovery.readBundle(file);
      if (readBack.manifestSha256 !== written.manifestSha256) throw new Error('recovery bundle read-back mismatch');
      try { fs.chmodSync(file, 0o600); } catch (e) { failNote('update-preparation.bundle-chmod', e); }   // owner-only: it holds the whole station
      const report = readBack.report || {};
      const gaps = recovery.integrityGaps(report);
      return {
        ok: true, frozen: false, file: file, bytes: written.bytes, sha256: written.sha256, manifestSha256: written.manifestSha256,
        createdAt: createdAt, appVersion: readBack.appVersion, files: readBack.files.length, browserKeys: readBack.browser.length,
        complete: !!report.complete, requirements: recovery.trustedRequirements(readBack), integrity: recovery.bundleIntegrity(readBack),
        gate: recovery.restoreGate(readBack),
        gaps: gaps.slice(0, 200), gapsTotal: gaps.length,
        reauthentication: (report.reauthentication || []).slice(0, 200)
      };
    } catch (e) {
      if (gen !== generation) return Object.assign({ ok: false, frozen: frozen, code: 'BACKUP_CANCELLED', error: 'the backup was cancelled' }, unproven());
      return Object.assign({ ok: false, frozen: false, code: (e && e.code) || 'BACKUP_FAILED', error: (e && e.message) || String(e) }, unproven());
    } finally {
      backingUp = false;
      if (gen === generation) { frozen = false; try { onThaw(); } catch (e) { failNote('update-preparation.thaw', e); } }
    }
  }

  function cancel(drainId) {
    if (drainId != null && Number(drainId) !== generation) {
      return { ok: !frozen && !draining, frozen, draining: !!draining };
    }
    const dr = draining;
    generation++; frozen = false; receipt = null; draining = null;
    if (dr) lastDrain = { id: dr.id, outcome: 'cancelled', at: Number(now()) };
    try { onThaw(); } catch (_) {}
    return { ok: true, frozen: false, draining: false };
  }
  // what the barrier is doing now; a read while a drain waits renews its lease (the window is still watching)
  function status() {
    const out = { frozen: frozen, activeMutations: activeMutations, completedMutations: completedMutations, receipt: receipt,
      draining: !!draining, ready: !!(frozen && receipt), liveRuns: listLive(), liveRunCount: Number(liveRuns()) || 0 };
    if (draining) { draining.watchedAt = Number(now()); out.drain = drainView(draining); }
    if (lastDrain) out.lastDrain = Object.assign({}, lastDrain);
    return out;
  }

  // the boot-time pass (index.js): the live receipt's bundle, if any, is never a candidate
  function pruneOld() {
    return pruneSnapshots({ fs: fs, path: path, dir: snapshotsDir, keep: keepSnapshots, protect: receipt && receipt.snapshot ? [receipt.snapshot.file] : [] });
  }

  return { beginRequest: beginRequest, prepare: prepare, createBackup: createBackup, cancel: cancel, status: status, pruneSnapshots: pruneOld, refusesRun: refusesRun,
    isFrozen: function () { return frozen; }, isDraining: function () { return !!draining; }, isBackingUp: function () { return backingUp; } };
}

module.exports = { makeUpdatePreparation: makeUpdatePreparation, SNAPSHOT_BUDGET_BYTES: SNAPSHOT_BUDGET_BYTES, KEEP_SNAPSHOTS: KEEP_SNAPSHOTS, pruneSnapshots: pruneSnapshots, sweepBackupTemps: sweepBackupTemps };
