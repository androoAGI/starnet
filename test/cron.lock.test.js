/* node test/cron.lock.test.js — G4.3: cross-process / reentrancy exactly-once cron lock.

   Proves cron fires EXACTLY ONCE even when two sidecars (or a boot-reconcile racing the first
   timer tick, or a CRUD save racing an advance) hit the schedule at the same instant. All headless
   with injected fs/clock/nonce — no real timer, no wall-clock or rng read in the logic under test
   (lint-determinism stays green: the lock module takes now()+nonce as injected deps).

   Three load-bearing properties, each red on the pre-fix tree:

     · IN-PROCESS REENTRANCY (tickInFlight): two back-to-back applyTick at the SAME instant produce
       a SINGLE cron.fire — a re-entrant tick is a no-op, never a second launch.

     · STALE-RECLAIM RACE (the TOCTOU bug the file lock exists to prevent): a STALE lockfile (mtime
       older than maxRunMs) is reclaimed by exactly ONE of two distinct holders racing at the same
       now. Reclaim is a SINGLE atomic step (rename the stale lockfile to a holder-stamped name);
       the LOSER of the rename gets ENOENT and NO-OPS. Two applyTick passes over the SAME on-disk
       store, each guarded by a distinct lock holder, fire EXACTLY ONCE TOTAL. An in-process-only
       guard does NOT satisfy this — both holders exercise the real file-lock reclaim path.

     · CRUD SERIALIZATION (re-read-modify-write under the lock): a concurrent CRUD setJobs cannot
       clobber an in-flight advance. The lock serializes the two writers and the CRUD write re-reads
       the freshest on-disk store before applying its delta, so the advanced nextRunAt survives.

   The lock module (sidecar/cron-lock.js) is the testable seam, exactly like durable-write.js — it
   is importable and exercises the REAL acquire/reclaim/release path against a real temp dir. */
'use strict';
const A = require('./_assert.js');
const os = require('node:os');
const realFs = require('node:fs');
const path = require('node:path');
const { makeClock } = require('../shared/clock-rng.js');
const cron = require('../sidecar/cron.js');
const cronStore = require('../sidecar/cron-store.js');
const { makeCronDriver } = require('../sidecar/cron-driver.js');
const { writeFileDurable } = require('../sidecar/durable-write.js');
const { makeCronLock } = require('../sidecar/cron-lock.js');

const T0 = 1700000000000;
const tmpRoot = realFs.mkdtempSync(path.join(os.tmpdir(), 'cron-lock-'));
const cleanup = [];
function tmpFile(name) { const f = path.join(tmpRoot, name); cleanup.push(f); return f; }

(async function () {

  /* ---- 1. IN-PROCESS REENTRANCY (tickInFlight): a re-entrant applyTick at the same instant is a NO-OP ----
     Drive ONE driver whose runOnce, when invoked, synchronously re-enters applyTick at the SAME now (the
     boot-reconcile-racing-the-first-tick shape collapsed into one process). The reentrancy guard must
     SHORT-CIRCUIT that inner pass entirely — it must NOT walk the plan / advance / emit a second cron.tick.
     Without the guard the inner pass runs its full body (the lease then suppresses the duplicate fire, so a
     fired-count assertion alone is vacuous) — so we assert the guard's DISTINCT signal: the inner pass
     returns reentered:true and produces ZERO extra cron.tick pulses. Fired-count stays 1 as a backstop. */
  {
    const period = 10 * 60 * 1000;
    const dueAt = T0 + period;
    const job = cronStore.makeJob({ id: 'iv', prompt: 'tick', agentId: 'cron_iv', schedule: cron.parseSchedule('every 10m', T0) }, { id: 'iv', now: T0 });
    let store = [job];
    const clock = makeClock(dueAt);
    const fired = [];
    const ticks = [];
    let driver = null;
    let innerResult = null;
    let reenterAttempted = false;
    driver = makeCronDriver({
      getJobs: () => store,
      setJobs: (j) => { store = j; },
      // the run host RE-ENTERS applyTick at the same now (a second tick racing the first) before the
      // first launch settles — the reentrancy guard must make that inner pass a no-op.
      runOnce: () => {
        if (!reenterAttempted) { reenterAttempted = true; innerResult = driver.applyTick(clock.now()); }
        return new Promise(() => {});   // never settles -> stays in-flight
      },
      emit: (name, payload) => { if (name === 'cron.fire') fired.push(payload); else if (name === 'cron.tick') ticks.push(payload); },
      newId: () => 'rid', newAbort: () => new AbortController(), now: () => clock.now(),
      getKey: () => 'sk', defaultModel: 'm', maxRunMs: 480000
    });
    driver.applyTick(clock.now());
    A.ok(reenterAttempted, 'the run host re-entered applyTick (the reentrancy path was exercised)');
    A.ok(innerResult && innerResult.reentered === true, 'the re-entrant applyTick SHORT-CIRCUITED (reentered:true) — the tickInFlight guard fired');
    A.eq(innerResult.fired, 0, 'the re-entrant pass launched ZERO runs (it never reached the fire loop)');
    A.eq(ticks.length, 1, 'exactly ONE cron.tick pulse — the re-entrant pass emitted no second tick (guard short-circuit, not just lease-suppressed)');
    A.eq(fired.length, 1, 'exactly one cron.fire across the outer + re-entrant pass');
  }

  /* ---- 2. NAIVE double-tick across the FILE LOCK: two driver passes wrapped in two distinct lock
     holders over the SAME on-disk store at the same now fire exactly once ----
     This is the two-sidecars / boot-reconcile-racing-the-timer case. Each pass takes the cross-process
     lock; whoever wins runs the tick and persists the advance, the loser no-ops (lock held) — but here
     they run SERIALLY (single thread), so holder A acquires, fires, advances+persists+releases; holder
     B then acquires, re-reads the advanced store, finds nothing due -> ZERO fires. */
  {
    const lockfile = tmpFile('cron-A.lock');
    const jobsFile = tmpFile('jobs-A.json');
    const period = 10 * 60 * 1000;
    const dueAt = T0 + period;
    const job = cronStore.makeJob({ id: 'iv', prompt: 'tick', agentId: 'cron_iv', schedule: cron.parseSchedule('every 10m', T0) }, { id: 'iv', now: T0 });
    writeFileDurable({ fs: realFs, path }, jobsFile, JSON.stringify(cronStore.toEnvelope([job])));
    const clock = makeClock(dueAt);
    const fired = [];

    function mkHolder(pid, nonce) {
      const lock = makeCronLock({ fs: realFs, path, lockfile, now: () => clock.now(), maxRunMs: 480000, pid, nonce: () => nonce });
      const driver = makeCronDriver({
        getJobs: () => cronStore.loadEnvelope(realFs.readFileSync(jobsFile, 'utf8')).jobs,
        setJobs: (j) => writeFileDurable({ fs: realFs, path }, jobsFile, JSON.stringify(cronStore.toEnvelope(j))),
        runOnce: () => new Promise(() => {}),
        emit: (name, payload) => { if (name === 'cron.fire') fired.push({ pid, payload }); },
        newId: () => 'rid' + pid, newAbort: () => new AbortController(), now: () => clock.now(),
        getKey: () => 'sk', defaultModel: 'm', maxRunMs: 480000
      });
      return { lock, driver };
    }
    const a = mkHolder(101, 'na');
    const b = mkHolder(202, 'nb');
    a.lock.withLock(() => a.driver.applyTick(clock.now()));
    b.lock.withLock(() => b.driver.applyTick(clock.now()));
    A.eq(fired.length, 1, 'two serial lock-wrapped ticks over the same store fire EXACTLY ONCE (the second re-reads the advanced store)');
  }

  /* ---- 3. STALE-RECLAIM RACE (mandatory — the critic's flag): a STALE lockfile, TWO distinct
     holders BOTH attempting reclaim at the SAME now, exactly ONE acquires, the loser no-ops ----
     Construct a stale lock (old mtime, a crashed holder's pid:nonce). The reclaim must be a SINGLE
     atomic step: the winner renames the stale lockfile to its own stamped name; the loser's rename of
     the (now-gone) stale file gets ENOENT and the loser does NOT acquire. We drive the acquire path
     DIRECTLY for two holders before either releases, then assert exactly one held the lock. */
  {
    const lockfile = tmpFile('cron-stale.lock');
    const clock = makeClock(T0);

    // a crashed holder's lock, written long ago (stale): set its mtime well past maxRunMs.
    realFs.writeFileSync(lockfile, '999:deadbeef');
    const oldMs = (T0 - 60 * 60 * 1000) / 1000;   // 1h ago, in seconds for utimesSync
    realFs.utimesSync(lockfile, oldMs, oldMs);

    const maxRunMs = 8 * 60 * 1000;
    const holderA = makeCronLock({ fs: realFs, path, lockfile, now: () => clock.now(), maxRunMs, pid: 101, nonce: () => 'AAA' });
    const holderB = makeCronLock({ fs: realFs, path, lockfile, now: () => clock.now(), maxRunMs, pid: 202, nonce: () => 'BBB' });

    // Model the TRUE concurrent interleave at the TOCTOU window: BOTH holders observe the SAME stale
    // lock (both pass the stale CHECK) BEFORE either ACTS on it. The atomic claim is the rename of the
    // ORIGINAL stale inode out of the way — exactly one racer can move it; the other gets ENOENT. A
    // non-atomic reclaim (check-then-unlink-then-write) lets BOTH proceed — the bug this test catches.
    A.ok(holderA._internals.isStale(), 'holder A sees the lock as stale');
    A.ok(holderB._internals.isStale(), 'holder B sees the lock as stale (same TOCTOU window — neither has acted yet)');
    // both attempt the SINGLE atomic claim step (rename the original away) BEFORE either recreates —
    // the genuine race point. Exactly one moves the original stale inode.
    const claimA = holderA._internals.claimStaleRename();
    const claimB = holderB._internals.claimStaleRename();

    const wonA = !!claimA, wonB = !!claimB;
    A.ok(wonA !== wonB, 'exactly ONE of two holders moved the stale lock (the other got ENOENT) — A=' + wonA + ' B=' + wonB);
    A.ok((wonA ? 1 : 0) + (wonB ? 1 : 0) === 1, 'exactly one holder claimed (TOCTOU-safe atomic rename — both observed stale, only one moved the original)');
    // the winner finishes the reclaim (O_EXCL recreate under its stamp); the loser no-ops.
    if (claimA) { const mine = holderA._internals.tryCreateOwn(); try { realFs.unlinkSync(claimA); } catch (_) {} A.ok(mine === '101:AAA', 'winner A recreated the lock under its own stamp'); }
    if (claimB) { const mine = holderB._internals.tryCreateOwn(); try { realFs.unlinkSync(claimB); } catch (_) {} A.ok(mine === '202:BBB', 'winner B recreated the lock under its own stamp'); }
    // the lockfile now exists and is stamped with the WINNER's pid:nonce (not the stale 999:deadbeef).
    const held = realFs.readFileSync(lockfile, 'utf8');
    A.ok(held === '101:AAA' || held === '202:BBB', 'lockfile is stamped with the winning holder, not the stale content — got ' + held);
    try { realFs.unlinkSync(lockfile); } catch (_) {}
  }

  /* ---- 3b. STALE-RECLAIM via the DRIVER + lock, end-to-end: a stale lock, two applyTick passes both
     attempting reclaim at the same now, EXACTLY ONE cron.fire total ----
     This is the integration form: the file-lock reclaim path is exercised by two distinct holders
     wrapping two real driver passes over the same due store. */
  {
    const lockfile = tmpFile('cron-stale2.lock');
    const jobsFile = tmpFile('jobs-stale2.json');
    const period = 10 * 60 * 1000;
    const dueAt = T0 + period;
    const job = cronStore.makeJob({ id: 'iv', prompt: 'tick', agentId: 'cron_iv', schedule: cron.parseSchedule('every 10m', T0) }, { id: 'iv', now: T0 });
    writeFileDurable({ fs: realFs, path }, jobsFile, JSON.stringify(cronStore.toEnvelope([job])));
    const clock = makeClock(dueAt);
    const fired = [];

    // a stale lock left by a crashed holder, mtime well past maxRunMs.
    realFs.writeFileSync(lockfile, '999:zombie');
    const oldMs = (dueAt - 60 * 60 * 1000) / 1000;
    realFs.utimesSync(lockfile, oldMs, oldMs);
    const maxRunMs = 8 * 60 * 1000;

    function mkHolder(pid, nonce) {
      const lock = makeCronLock({ fs: realFs, path, lockfile, now: () => clock.now(), maxRunMs, pid, nonce: () => nonce });
      const driver = makeCronDriver({
        getJobs: () => cronStore.loadEnvelope(realFs.readFileSync(jobsFile, 'utf8')).jobs,
        setJobs: (j) => writeFileDurable({ fs: realFs, path }, jobsFile, JSON.stringify(cronStore.toEnvelope(j))),
        runOnce: () => new Promise(() => {}),
        emit: (name, payload) => { if (name === 'cron.fire') fired.push({ pid, payload }); },
        newId: () => 'rid' + pid, newAbort: () => new AbortController(), now: () => clock.now(),
        getKey: () => 'sk', defaultModel: 'm', maxRunMs
      });
      return { lock, driver };
    }
    const a = mkHolder(101, 'AAA');
    const b = mkHolder(202, 'BBB');
    // both reclaim the SAME stale lock at the SAME now; run serially (single thread). Whoever reclaims
    // first fires + advances + releases; the second reclaims the now-free lock, re-reads the advanced
    // store, finds nothing due -> ZERO. Exactly ONE fire total.
    a.lock.withLock(() => a.driver.applyTick(clock.now()));
    b.lock.withLock(() => b.driver.applyTick(clock.now()));
    A.eq(fired.length, 1, 'stale-reclaim end-to-end: exactly ONE cron.fire total across two reclaiming passes');
  }

  /* ---- 4. CRUD SERIALIZATION: a CRUD setJobs re-reads the freshest store under the lock and cannot
     clobber an in-flight advance ----
     Sequence: (1) a tick advances job iv's nextRunAt and persists it under the lock; (2) a CRUD write
     ADDS a new job — done as a re-read-modify-write under the lock, so it re-reads the advanced store
     from disk, appends, and persists. The advance must SURVIVE: the on-disk store has BOTH the advanced
     iv AND the new job. A naive last-write-wins CRUD (operating on a STALE in-memory snapshot taken
     before the advance) would clobber the advance back to the old due time -> double-fire. */
  {
    const lockfile = tmpFile('cron-crud.lock');
    const jobsFile = tmpFile('jobs-crud.json');
    const period = 10 * 60 * 1000;
    const dueAt = T0 + period;
    const job = cronStore.makeJob({ id: 'iv', prompt: 'tick', agentId: 'cron_iv', schedule: cron.parseSchedule('every 10m', T0) }, { id: 'iv', now: T0 });
    writeFileDurable({ fs: realFs, path }, jobsFile, JSON.stringify(cronStore.toEnvelope([job])));
    const clock = makeClock(dueAt);

    const lock = makeCronLock({ fs: realFs, path, lockfile, now: () => clock.now(), maxRunMs: 480000, pid: 101, nonce: () => 'L' });
    const loadDisk = () => cronStore.loadEnvelope(realFs.readFileSync(jobsFile, 'utf8')).jobs;
    const saveDisk = (j) => writeFileDurable({ fs: realFs, path }, jobsFile, JSON.stringify(cronStore.toEnvelope(j)));

    // a CRUD client takes a STALE snapshot of the store BEFORE the advance (the clobber window).
    const staleSnapshot = loadDisk();

    // (1) the tick: advance iv + persist, under the lock (re-read-modify-write).
    const fired = [];
    const driver = makeCronDriver({
      getJobs: loadDisk, setJobs: saveDisk, runOnce: () => new Promise(() => {}),
      emit: (name, payload) => { if (name === 'cron.fire') fired.push(payload); },
      newId: () => 'rid', newAbort: () => new AbortController(), now: () => clock.now(),
      getKey: () => 'sk', defaultModel: 'm', maxRunMs: 480000
    });
    lock.withLock(() => driver.applyTick(clock.now()));
    A.eq(fired.length, 1, 'the tick fired iv and advanced it under the lock');
    const afterTick = loadDisk();
    const advancedIso = afterTick.find(j => j.id === 'iv').nextRunAt;
    A.eq(advancedIso, new Date(dueAt + period).toISOString(), 'iv advanced one period on disk');

    // (2) the CRUD write, done CORRECTLY as a re-read-modify-write UNDER the lock: it must re-read the
    //     advanced store from disk (NOT use staleSnapshot) and append the new job.
    const newJob = cronStore.makeJob({ id: 'cr', prompt: 'new', agentId: 'cron_cr', schedule: cron.parseSchedule('every 30m', dueAt) }, { id: 'cr', now: dueAt });
    lock.withLock(() => {
      const fresh = loadDisk();                  // re-read UNDER the lock — the advance is visible here
      saveDisk(cronStore.createJob(fresh, newJob, { id: 'cr', now: dueAt }));
    });

    const finalStore = loadDisk();
    A.eq(finalStore.length, 2, 'the CRUD add did not drop the advanced job (both jobs on disk)');
    const ivFinal = finalStore.find(j => j.id === 'iv');
    A.ok(!!ivFinal, 'the advanced iv job survived the concurrent CRUD save');
    A.eq(ivFinal.nextRunAt, advancedIso, 'the CRUD re-read-modify-write did NOT clobber the advance (no double-fire) — still ' + advancedIso);
    A.ok(!!finalStore.find(j => j.id === 'cr'), 'the new CRUD job was added');

    // proof of the failure mode being real: a NAIVE CRUD save from the stale snapshot WOULD clobber.
    const naive = cronStore.createJob(staleSnapshot, newJob, { id: 'cr', now: dueAt });
    const naiveIv = naive.find(j => j.id === 'iv');
    A.ok(naiveIv && naiveIv.nextRunAt === new Date(dueAt).toISOString(), 'control: a naive stale-snapshot CRUD save WOULD revert iv to the old due time (the clobber the lock prevents)');
  }

  /* ---- 5. STALE-AGE BREAK ONLY when stale: a FRESH lock held by another holder is NOT reclaimed ----
     A non-stale lock (mtime within maxRunMs) blocks a second holder — withLock's fn does NOT run, so a
     crashed holder past the ceiling is reclaimable but a live holder is respected. */
  {
    const lockfile = tmpFile('cron-fresh.lock');
    const clock = makeClock(T0);
    const maxRunMs = 8 * 60 * 1000;
    // pidAlive: () => true — these holders MODEL genuinely-live cross-process peers (the synthetic pids 101/202
    // don't map to real OS processes, so without this the dead-pid reclaim would treat a "live" holder as dead).
    const holderA = makeCronLock({ fs: realFs, path, lockfile, now: () => clock.now(), maxRunMs, pid: 101, nonce: () => 'AAA', pidAlive: () => true });
    const holderB = makeCronLock({ fs: realFs, path, lockfile, now: () => clock.now(), maxRunMs, pid: 202, nonce: () => 'BBB', pidAlive: () => true });

    A.ok(holderA._internals.acquire(), 'holder A acquires a free lock');
    // B attempts while A holds it FRESH (now is barely past) -> must NOT acquire.
    clock.advance(60 * 1000);   // 1m later, well within maxRunMs
    let bRan = false;
    holderB.withLock(() => { bRan = true; });
    A.ok(!bRan, 'holder B did NOT run while holder A holds a FRESH lock (no premature reclaim)');
    holderA.release ? holderA.release() : holderA._internals.release();

    // once A releases, B can acquire.
    let bRan2 = false;
    holderB.withLock(() => { bRan2 = true; });
    A.ok(bRan2, 'holder B runs once the lock is released');
  }

  /* ---- 6. RE-ENTRANT within one instance: nested withLock keeps the lock until the OUTERMOST release ----
     index.js wraps applyTick in the lock, and applyTick's setJobs calls saveCronJobs which is ALSO
     lock-wrapped — a nested acquire+release must NOT drop the lock mid-tick. We assert the lockfile stays
     present across the inner scope and a SECOND holder cannot acquire while the nested scope runs. */
  {
    const lockfile = tmpFile('cron-reentrant.lock');
    const clock = makeClock(T0);
    const lock = makeCronLock({ fs: realFs, path, lockfile, now: () => clock.now(), maxRunMs: 480000, pid: 101, nonce: () => 'L', pidAlive: () => true });
    const other = makeCronLock({ fs: realFs, path, lockfile, now: () => clock.now(), maxRunMs: 480000, pid: 202, nonce: () => 'O', pidAlive: () => true });
    let innerRan = false, otherRanInside = false;
    let lockPresentAfterInner = false;
    lock.withLock(() => {
      // nested write under the SAME instance's lock (the saveCronJobs-inside-applyTick shape).
      lock.withLock(() => { innerRan = true; });
      // after the INNER release the lock must STILL be held (outer scope) — file present, no other holder.
      lockPresentAfterInner = realFs.existsSync(lockfile);
      other.withLock(() => { otherRanInside = true; });
    });
    A.ok(innerRan, 'the nested (re-entrant) withLock body ran');
    A.ok(lockPresentAfterInner, 'the lockfile is STILL held after the inner (nested) release — re-entrant, not dropped mid-scope');
    A.ok(!otherRanInside, 'a DIFFERENT holder could not acquire while the re-entrant outer scope still holds the lock');
    A.ok(!realFs.existsSync(lockfile), 'the lockfile is released after the OUTERMOST scope exits');
  }

  /* ---- 6b. UNBOUNDED CRITICAL SECTION: recovery-style locks never steal from a live holder by age ---- */
  {
    const lockfile = tmpFile('unbounded-live.lock');
    const clock = makeClock(T0);
    const holder = makeCronLock({ fs: realFs, path, lockfile, now: () => clock.now(), maxRunMs: 480000, pid: 101, nonce: () => 'LIVE', pidAlive: () => true });
    A.ok(holder._internals.acquire(), 'unbounded test holder acquires the parent-level lock');
    clock.advance(9 * 60 * 1000);
    const contender = makeCronLock({
      fs: realFs, path, lockfile, now: () => clock.now(), maxRunMs: 480000,
      pid: 202, nonce: () => 'NEXT', pidAlive: () => true, reclaimByAge: false
    });
    let ran = false;
    A.ok(!contender.withLock(() => { ran = true; }).ran && !ran,
      'reclaimByAge:false refuses an aged lock while its holder pid is alive');
    holder.release();
  }

  /* ---- 6c. PRE-BOOT RECLAIM (the DEAD-END SCREENS pid-reuse law): a lockfile written BEFORE the current
     OS boot cannot have a live holder — every pre-boot process is dead, even when its stamped pid number
     now belongs to some unrelated live process (pid reuse after reboot made kill(pid,0) say ALIVE FOREVER,
     which with reclaimByAge:false bricked recovery with exit 73 on every launch). bootedAt is opt-in. ---- */
  {
    const lockfile = tmpFile('preboot.lock');
    const clock = makeClock(T0);
    // the "crashed pre-reboot" holder: pid probes ALIVE (modeling pid reuse by an unrelated process)
    const ghost = makeCronLock({ fs: realFs, path, lockfile, now: () => clock.now(), maxRunMs: 480000, pid: 313, nonce: () => 'G', pidAlive: () => true });
    A.ok(ghost._internals.acquire(), 'the pre-reboot holder stamps its lock');
    // contender booted AFTER the lockfile was written (real mtime is wall-clock "now"): reclaimable
    const rebooted = makeCronLock({
      fs: realFs, path, lockfile, now: () => clock.now(), maxRunMs: 480000,
      pid: 44, nonce: () => 'RB', pidAlive: () => true, reclaimByAge: false,
      bootedAt: () => Date.now() + 120000
    });
    A.ok(rebooted._internals.deadHolder(), 'a pre-boot lockfile is provably dead even though its pid number probes alive');
    let ranReboot = false;
    A.ok(rebooted.withLock(() => { ranReboot = true; }).ran && ranReboot, 'the post-reboot contender reclaims and runs');
    rebooted.release();
    // control: a bootedAt EARLIER than the lockfile mtime (same-boot holder) must NOT reclaim
    const lockfile3 = tmpFile('sameboot.lock');
    const holder3 = makeCronLock({ fs: realFs, path, lockfile: lockfile3, now: () => clock.now(), maxRunMs: 480000, pid: 314, nonce: () => 'H', pidAlive: () => true });
    A.ok(holder3._internals.acquire(), 'the same-boot holder stamps its lock');
    const sameBoot = makeCronLock({
      fs: realFs, path, lockfile: lockfile3, now: () => clock.now(), maxRunMs: 480000,
      pid: 45, nonce: () => 'SB', pidAlive: () => true, reclaimByAge: false,
      bootedAt: () => Date.now() - 3600000
    });
    A.ok(!sameBoot._internals.deadHolder(), 'a same-boot live-pid lock is still respected');
    let ranSame = false;
    A.ok(!sameBoot.withLock(() => { ranSame = true; }).ran && !ranSame, 'no reclaim from a live same-boot holder');
    holder3.release();
  }

  /* ---- 6d. RECYCLED PID WITHIN ONE BOOT (soak 2026-10-15, review P3): the workspace-recovery lock runs on every
     boot with reclaimByAge:false. A holder hard-killed while holding it, whose PID Windows then handed to an
     unrelated process, made kill(pid,0) say ALIVE forever and every boot exit 73 RECOVERY_LOCK_UNAVAILABLE.
     With an injected processIdentity (opt-in, like bootedAt) a live stamped PID whose CURRENT process was
     created after the lockfile was written is not the holder. Unknown, older, or in-tolerance stays respected. ---- */
  {
    const lockfile = tmpFile('recycled.lock');
    const CMD = 'C:\\Windows\\system32\\cmd.exe';
    realFs.writeFileSync(lockfile, '43136:soak');
    const written = Date.now() - 2 * 3600000;
    realFs.utimesSync(lockfile, written / 1000, written / 1000);
    const stampedAt = realFs.statSync(lockfile).mtimeMs;
    const contender = (pidValue, seen, extra) => makeCronLock(Object.assign({ fs: realFs, path, lockfile, now: () => T0, maxRunMs: 480000,
      pid: pidValue, nonce: () => 'RC' + pidValue, pidAlive: () => true, reclaimByAge: false,
      processIdentity: { probe: p => (p === 43136 ? seen : { ok: false, reason: 'ESRCH' }), self: () => null } }, extra || {}));
    A.ok(!contender(61, { ok: true, startedAt: stampedAt - 1500, executable: 'node.exe' })._internals.deadHolder(),
      'a holder process created before it wrote the lock is respected');
    A.ok(!contender(62, { ok: false, reason: 'EACCES' })._internals.deadHolder(), 'an unreadable process identity is respected');
    A.ok(!contender(63, null, { processIdentity: { probe: () => { throw new Error('probe exploded'); } } })._internals.deadHolder(),
      'a throwing identity probe is respected, never a crash');
    A.ok(!contender(64, { ok: true, startedAt: stampedAt + 31 * 60000, executable: CMD, source: 'cim', toleranceMs: 7200000 })._internals.deadHolder(),
      'a later start inside an approximate reading\'s tolerance is respected (the lock stamps no image to compare)');
    A.ok(!contender(65, null, { processIdentity: undefined })._internals.deadHolder(), 'without processIdentity a live pid is respected (inert default)');
    A.eq(realFs.readFileSync(lockfile, 'utf8'), '43136:soak', 'no respected contender touched the lock');
    const reused = contender(66, { ok: true, startedAt: stampedAt + 31 * 60000, executable: CMD });
    A.ok(reused._internals.deadHolder(), 'a stamped pid whose process was created 31 min after the lock was written is a recycled PID');
    let ranReused = false;
    A.ok(reused.withLock(() => { ranReused = true; }).ran && ranReused, 'the recycled-PID lock is reclaimed and the critical section runs');
    A.eq(realFs.existsSync(lockfile), false, 'and the reclaimed lock is released after the pass');
  }

  /* ---- 7. DEAD-PID RECLAIM: a lock stamped with a pid that is NOT alive is reclaimed IMMEDIATELY, even when
     its mtime is fresh (not yet stale). A crash-killed sidecar leaves a fresh-mtime lock; the mtime break alone
     would mute cron for the whole maxRunMs window. The pid probe (injected here) closes that gap. An ALIVE
     (or unprovable/EPERM) holder must still be RESPECTED — no reclaim. ---- */
  {
    const lockfile = tmpFile('cron-deadpid.lock');
    // stamp a lock by a "dead" pid holder (pid 999) with a FRESH mtime (T0 == now, so isStale() is false).
    const dead = makeCronLock({ fs: realFs, path, lockfile, now: () => T0, maxRunMs: 480000, pid: 999, nonce: () => 'D', pidAlive: () => true });
    A.ok(dead._internals.acquire(), 'the dead-pid holder acquires + HOLDS its lock (fresh mtime, not released)');
    // a NEW instance whose pid probe reports 999 as DEAD reclaims immediately despite the fresh mtime.
    const reclaimer = makeCronLock({ fs: realFs, path, lockfile, now: () => T0, maxRunMs: 480000, pid: 42, nonce: () => 'R', pidAlive: (p) => p !== 999 });
    A.ok(reclaimer._internals.deadHolder(), 'deadHolder() sees the 999-pid lock as reclaimable (proven-dead pid)');
    let ran = false;
    const r = reclaimer.withLock(() => { ran = true; });
    A.ok(r.ran && ran, 'a fresh-mtime lock held by a PROVABLY DEAD pid is reclaimed and acquired immediately');
    reclaimer.release();

    // ALIVE holder is respected: re-stamp, then a reclaimer whose probe says the pid is alive must NOT reclaim.
    const lockfile2 = tmpFile('cron-alivepid.lock');
    const live = makeCronLock({ fs: realFs, path, lockfile: lockfile2, now: () => T0, maxRunMs: 480000, pid: 1234, nonce: () => 'L', pidAlive: () => true });
    live._internals.acquire();   // hold it (do not release), fresh mtime
    const contender = makeCronLock({ fs: realFs, path, lockfile: lockfile2, now: () => T0, maxRunMs: 480000, pid: 77, nonce: () => 'C', pidAlive: () => true });
    A.ok(!contender._internals.deadHolder(), 'deadHolder() respects a lock whose holder pid probes ALIVE');
    let ranAlive = false;
    A.ok(!contender.withLock(() => { ranAlive = true; }).ran && !ranAlive, 'a live-pid holder is NOT reclaimed (no acquire this pass)');
    live.release();

    // EPERM guard: a probe that throws EPERM (exists, other owner) via the DEFAULT probe reads as ALIVE.
    const { _internals: LI } = require('../sidecar/cron-lock.js');
    const savedKill = process.kill;
    try {
      process.kill = function (p, sig) { if (sig === 0) { const e = new Error('eperm'); e.code = 'EPERM'; throw e; } return savedKill.call(process, p, sig); };
      A.ok(LI.defaultPidAlive(424242) === true, 'defaultPidAlive treats EPERM (exists, not ours) as ALIVE');
    } finally { process.kill = savedKill; }
    A.ok(LI.defaultPidAlive(0) === true && LI.defaultPidAlive(-1) === true, 'defaultPidAlive treats a garbage/zero pid conservatively as ALIVE');
  }

  // ---- SELF-LEAKED LOCK RECLAIM (bug-sweep 2026-08-28): our own orphaned stamp never locks us out ----
  // A release whose unlink fails (EBUSY from an AV/indexer — the Windows path this module exists for) left
  // OUR live-pid stamp on disk; the pid probe then said "alive" (it's us!) and cron self-muted for a full
  // maxRunMs. deadHolder now treats own-pid + not-held-by-this-instance as provably leaked.
  {
    const lf = path.join(tmpRoot, 'selfleak.lock');
    cleanup.push(lf);
    const clock = makeClock(T0);
    const lock = makeCronLock({ fs: realFs, path, lockfile: lf, now: () => clock.now(), maxRunMs: 480000, pid: 4242, nonce: () => 'n1' });
    realFs.writeFileSync(lf, '4242:orphaned');            // our own pid, but THIS instance holds nothing
    const r = lock.withLock(() => 'ran');
    A.eq(r, { ran: true, result: 'ran' }, 'an own-pid orphan lockfile is reclaimed immediately (no 8-minute self-mute)');
    A.eq(realFs.existsSync(lf), false, 'the reclaimed lock was released cleanly after the pass');
  }

  // ---- TORN-CREATE CLEANUP (bug-sweep 2026-08-28): a failed stamp write never leaves a blocking orphan ----
  {
    const lf = path.join(tmpRoot, 'torn.lock');
    cleanup.push(lf);
    const clock = makeClock(T0);
    let failWrites = true;
    const tornFs = Object.assign(Object.create(realFs), {
      writeSync: (...a) => { if (failWrites) throw new Error('ENOSPC: fake full disk'); return realFs.writeSync(...a); }
    });
    const lock = makeCronLock({ fs: tornFs, path, lockfile: lf, now: () => clock.now(), maxRunMs: 480000, pid: 555, nonce: () => 'n' });
    A.eq(lock.withLock(() => 'x').ran, false, 'a torn create acquires nothing');
    A.eq(realFs.existsSync(lf), false, 'the created-but-unwritten lockfile is removed, not left to block every acquirer');
    failWrites = false;
    A.eq(lock.withLock(() => 'y'), { ran: true, result: 'y' }, 'the very next pass acquires normally (no maxRunMs outage)');
  }

  // ---- KILLED BETWEEN MAKING THE FILE AND WRITING ITS NAME (12-23: 4 of 109 real kills) ----
  // The file stays empty: no pid to prove dead, and every schedule change was refused for the full maxRunMs.
  {
    const lf = path.join(tmpRoot, 'nameless.lock');
    cleanup.push(lf);
    const clock = makeClock(T0), at = ms => realFs.utimesSync(lf, new Date(ms), new Date(ms));
    const mk = (pid, fs) => makeCronLock({ fs: fs || realFs, path, lockfile: lf, now: () => clock.now(), maxRunMs: 480000, pid, nonce: () => 'n' + pid, pidAlive: () => true });
    realFs.writeFileSync(lf, ''); at(T0 - 1000);
    A.eq(mk(71).withLock(() => 'x').ran, false, 'an empty lock made a second ago may still get its name: it is left alone');
    at(T0 - 6000);
    A.eq(mk(72).withLock(() => 'x'), { ran: true, result: 'x' }, 'one that stayed empty was left by a killed program and is taken over');
    realFs.writeFileSync(lf, 'no name'); at(T0 - 6000);
    A.eq(mk(73).withLock(() => 'x').ran, false, 'a lock with words nobody can read is still respected');
    realFs.unlinkSync(lf);
    // a writer that only slept between the two steps: its name lands in the file that was moved away, and its read-back says so
    let other = null;
    const slow = Object.assign(Object.create(realFs), { writeSync: (...a) => { at(T0 - 6000); if (!other) other = mk(75).withLock(() => mk(76).withLock(() => 'both').ran); return realFs.writeSync(...a); } });
    A.eq(mk(74, slow).withLock(() => 'late').ran, false, 'the late writer does not think that it holds the lock');
    A.eq(other, { ran: true, result: false }, 'only the one that took over ran');
  }

  // ---- NEVER TWO HOLDERS (12-23: 6 of 800 real rounds ended with two) ----
  // A small disk in memory, so that another program can run its whole attempt before any single file call of the first one.
  {
    const E = c => Object.assign(new Error(c), { code: c });
    function world(kind) {
      const w = { t: 1e9, files: new Map(), before: null, calls: 0 }, fds = new Map(); let fd = 3;
      const file = p => { if (!w.files.has(p)) throw E('ENOENT'); return w.files.get(p); };
      const disk = {
        openSync(p) { if (w.files.has(p)) throw E('EEXIST'); const f = { d: '', m: w.t }; w.files.set(p, f); fds.set(++fd, f); return fd; },
        writeSync(n, s) { fds.get(n).d += s; fds.get(n).m = w.t; }, closeSync(n) { fds.delete(n); },
        ftruncateSync(n) { fds.get(n).d = ''; }, futimesSync(n, a, m) { fds.get(n).m = m * 1000; },
        readFileSync(p) { return file(p).d; }, statSync(p) { return { mtimeMs: file(p).m }; },
        renameSync(a, b) { w.files.set(b, file(a)); w.files.delete(a); }, unlinkSync(p) { file(p); w.files.delete(p); },
        linkSync(a, b) { if (w.files.has(b)) throw E('EEXIST'); w.files.set(b, file(a)); }
      };
      w.program = (pid, watched, extra) => {
        const fs = {}; let n = 0;
        for (const k of Object.keys(disk)) fs[k] = (...a) => { if (watched && w.before) w.before(w.calls++, k); return disk[k](...a); };
        return makeCronLock(Object.assign({ fs, path: null, lockfile: 'L', now: () => w.t, maxRunMs: 480000, pid, nonce: () => 'n' + (++n), pidAlive: p => p !== 999, warn() {} }, extra))._internals;
      };
      const left = { empty: ['', 6000], dead: ['999:x', 6000], aged: ['777:x', 500000], deadGuard: ['999:x', 6000] }[kind];
      w.files.set('L', { d: left[0], m: w.t - left[1] });
      if (kind === 'deadGuard') w.files.set('L.break', { d: '999:y', m: w.t });   // killed in the middle of a takeover
      return w;
    }
    // two others at every pair of file calls; then, with everybody gone, a new one must get in
    const two = [], out = []; let tried = 0;
    for (const kind of ['empty', 'dead', 'aged', 'deadGuard']) for (const quick of [false, true]) for (let i = 0; i < 40; i++) for (let j = i; j < 40; j++) {
      const w = world(kind), a = w.program(1, true), b = w.program(2), c = w.program(3); let gotB = false, gotC = false;
      w.before = n => { if (n === i) { gotB = b.acquire(); if (quick && gotB) { b.release(); gotB = false; } } if (n === j) gotC = c.acquire(); };
      const gotA = a.acquire(); w.before = null; tried++;
      if (gotA + gotB + gotC > 1) two.push([kind, quick, i, j].join(' '));
      a.release(); b.release(); c.release(); w.t += 6000;
      if (!w.program(4).acquire()) out.push([kind, quick, i, j].join(' '));
    }
    A.eq(two, [], 'whatever two other programs do between any two file calls of a takeover, one holds the lock (' + tried + ' orders)');
    A.eq(out, [], 'and after every one of them the next program gets in');
    // the first program sleeps six seconds before any single file call, and another one takes over meanwhile
    const slept = [], shut = [];
    for (const links of [true, false]) for (const kind of ['empty', 'dead', 'aged', 'deadGuard']) for (let i = 0; i < 40; i++) {
      const w = world(kind), a = w.program(1, true), b = w.program(2), c = w.program(3); let gotB = false;
      w.before = (n, k) => { if (n === i) { w.t += 6000; gotB = b.acquire(); } if (!links && k === 'linkSync') throw E('EPERM'); };
      const gotA = a.acquire(); w.before = null; const gotC = c.acquire();
      if (gotA + gotB + gotC > 1) slept.push([links, kind, i].join(' '));
      a.release(); b.release(); c.release(); w.t += 6000;
      if (!w.program(4).acquire()) shut.push([links, kind, i].join(' '));
    }
    A.eq(slept, [], 'a program that slept in the middle of a takeover never holds the lock beside the one that overtook it');
    A.eq(shut, [], 'and leaves nothing behind that shuts the next one out');
    // a holder past the age limit lets go in the same moment as another program takes over
    const freed = [];
    for (let i = 0; i < 40; i++) {
      const w = world('dead'), a = w.program(1, true), b = w.program(2), c = w.program(3); let gotB = false;
      a.acquire(); w.t += 500000; w.calls = 0; w.before = n => { if (n === i) gotB = b.acquire(); };
      a.release(); w.before = null;
      if (gotB && c.acquire()) freed.push(i);
    }
    A.eq(freed, [], 'a late release never removes the lock of the program that took over');
  }
  // a creator that slept, and whose name then does not fit on the disk, removes its own file only (the third program used to get in beside the second)
  {
    const lf = path.join(tmpRoot, 'slept.lock'); cleanup.push(lf);
    let t = Date.now(), asleep = true, gotB = false;
    const mk = (pid, fs) => makeCronLock({ fs: fs || realFs, path, lockfile: lf, now: () => t, maxRunMs: 480000, pid, nonce: () => 'n' + pid, pidAlive: () => true });
    const B = mk(82), full = Object.assign(Object.create(realFs), { writeSync: (...a) => { if (!asleep) return realFs.writeSync(...a); asleep = false; t += 6000; gotB = B._internals.acquire(); throw Object.assign(new Error('full'), { code: 'ENOSPC' }); } });
    A.eq([mk(81, full)._internals.acquire(), gotB], [false, true], 'the one that slept gives up, the one that took over holds the lock');
    A.eq(realFs.existsSync(lf) && realFs.readFileSync(lf, 'utf8'), '82:n82', 'whose file is still there');
    A.eq(mk(83).withLock(() => 'x').ran, false, 'so a third program is kept out');
    B.release();
    // nobody took over: what it leaves is free for the next one at once
    asleep = true; const alone = Object.assign(Object.create(realFs), { writeSync: (...a) => { t += 6000; return realFs.writeSync(...a); } });
    A.eq(mk(84, alone).withLock(() => 'x').ran, false, 'a name written six seconds late is not trusted');
    A.eq(mk(85).withLock(() => 'y'), { ran: true, result: 'y' }, 'and the next program does not wait for it');
    A.eq(realFs.readdirSync(tmpRoot).filter(n => /^slept|\.reclaim$|\.break$/.test(n)), [], 'nothing is left on the disk');
  }

  // A FULL DISK IS NOT A BUSY FILE (12-24, first-3): the lock file itself could not be made, and "busy, retry" never helps
  {
    const S = require('./helpers/source.js'), vm = require('node:vm');
    const lf = path.join(tmpRoot, 'full.lock'); cleanup.push(lf);
    const no = code => () => { throw Object.assign(new Error(code + ': no'), { code }); };
    const mk = over => makeCronLock({ fs: Object.assign(Object.create(realFs), over || {}), path, lockfile: lf, now: () => Date.now(), maxRunMs: 480000, pid: 91, nonce: () => 'n91', pidAlive: () => true });
    const words = 'the disk is full. Free some space, then try again';
    A.eq(mk({ openSync: no('ENOSPC') }).withLock(() => 'x'), { ran: false, result: undefined, why: words }, 'a lock file the full disk refused says so');
    A.eq(mk({ writeSync: no('ENOSPC') }).withLock(() => 'x').why, words, 'and so does one whose words did not fit');
    /* EPERM was pinned here as busy (12-24, first-3). It has two meanings: the folder takes no writes, and then no lock file is there; or, on
       Windows, the lock file is just being deleted by its holder, and then it still is. Only the first is no other writer (r6bad-6). */
    const refused = 'the folder of the schedules file refused the write. Check its permissions, then try again';
    for (const code of ['EPERM', 'EACCES', 'EROFS']) A.eq(mk({ openSync: no(code) }).withLock(() => 'x'), { ran: false, result: undefined, why: refused }, code + ' and no lock file: the folder refused the write');
    A.eq(mk({ openSync: no('EPERM'), readFileSync: no('EPERM') }).withLock(() => 'x'), { ran: false, result: undefined }, 'EPERM for a lock file that is just going away is still another writer');
    A.eq(mk({ openSync: no('EMFILE') }).withLock(() => 'x'), { ran: false, result: undefined }, 'any other refusal stays what it was');
    const held = makeCronLock({ fs: realFs, path, lockfile: lf, now: () => Date.now(), maxRunMs: 480000, pid: 92, nonce: () => 'n92', pidAlive: () => true });
    held._internals.acquire(); A.eq(mk().withLock(() => 'x'), { ran: false, result: undefined }, 'and a lock another program holds is still only busy'); held.release();
    const change = async (lock, save) => {
      const c = vm.createContext({ diskWords: require('../sidecar/cron-lock.js').diskWords, cronLock: lock, cronJobs: [], cronDegraded: null, loadCronJobs: () => [], pairCronJobWires: jobs => ({ jobs }), tieSchedules: j => j, saveCronJobs: save || (() => {}), cronStore, CRON_WRITE_RETRIES: 2, CRON_WRITE_RETRY_MS: 0, _sleep: async () => {} });
      vm.runInContext(S.sidecarFunctionSource('withCronWrite'), c);
      try { await c.withCronWrite(j => j); return 'saved'; } catch (e) { return e.message; }
    };
    A.eq(await change(mk({ openSync: no('ENOSPC') })), words, 'DISABLE on a full disk: the person reads that the disk is full');
    A.eq(await change(mk(), no('ENOSPC')), words, 'the same when the lock still fitted and the schedules did not');
    A.eq([await change(mk({ openSync: no('EPERM') })), await change(mk(), no('EACCES'))], [refused, refused], 'DISABLE in a folder that takes no writes: the lock or the schedules, the person reads why');
    A.ok(/busy/.test(await change(mk({ openSync: no('EEXIST') }))), 'another writer is still called one');
    A.eq(await change(mk()), 'saved', 'and with room it saves');
  }

  // tidy up the temp dir (best-effort).
  try { for (const f of cleanup) { try { realFs.unlinkSync(f); } catch (_) {} } realFs.rmdirSync(tmpRoot, { recursive: true }); } catch (_) {}

  A.report('cron.lock');
})().catch(e => { console.error(e); process.exit(1); });
