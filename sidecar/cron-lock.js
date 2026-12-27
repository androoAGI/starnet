/* sidecar/cron-lock.js — the cross-process advisory lock that makes cron fire EXACTLY ONCE (G4.3).

   The problem (mirrors the reference harness' .tick.lock / .jobs.lock): the in-process tickInFlight guard
   (cron-driver.applyTick) stops a re-entrant tick in ONE process, but two sidecars sharing one
   WORKSPACES dir — or a second sidecar booting and running its resume-reconcile while the first's
   timer fires — would BOTH read the same due store and BOTH launch the run (double-fire), and a CRUD
   save in one process can clobber an advance persisted by the other (last-write-wins on the jobs
   mirror). This module serializes every cron WRITE (applyTick AND each CRUD saveCronJobs/setJobs)
   behind one advisory lockfile so at most one writer is ever in the critical section.

   Windows has NO flock, so this is the PORTABLE O_EXCL + pid:nonce + READ-BACK-VERIFY path with an
   mtime-based stale break (mirrors the cron lease ceiling) so a crashed holder never wedges cron
   forever:

     ACQUIRE
       1. open(lockfile, 'wx')  — O_EXCL create. If it succeeds, write our `pid:nonce`, close, then
          READ IT BACK and verify it is byte-for-byte ours (defends against a torn write / a racer
          that O_EXCL-won between our create and our read). Verified -> we hold it.
       2. EEXIST -> the lock is held. stat it: if mtimeMs is within maxRunMs the holder is LIVE ->
          we do NOT acquire (the caller's tick/write is a no-op this pass). If it is STALE (older than
          maxRunMs, a crashed holder), RECLAIM it atomically:

       ATOMIC RECLAIM (the TOCTOU bug this lock exists to prevent — a SINGLE atomic step, the loser
       no-ops): rename(lockfile -> lockfile + '.' + pid + '.' + nonce + '.reclaim'). renameSync over
       an existing source is atomic and exactly ONE of two racers can move the ORIGINAL stale file —
       the loser's rename gets ENOENT (the file is already gone) and NO-OPS (returns not-acquired).
       The winner then O_EXCL-creates the fresh lockfile with our pid:nonce, reads it back, verifies,
       and unlinks the stamped reclaim file.

       The rename alone was not enough (12-23: 6 of 800 real rounds ended with two holders): it moves
       whatever carries the name by then, and that can be the lock of the program that took over first.
       So three things stand around it: only the holder of lockfile + '.break' (the same lock once more,
       held for a few file calls) may move a lock away; it reads the lock again before it does; and it
       compares what it moved with what it judged, and puts a lock it did not judge back under its name.

     RELEASE  — unlink the lockfile, but ONLY if it still carries OUR pid:nonce (a later stale sweep
       may have reclaimed+replaced it; we must not unlink a successor's lock).

   Determinism: pure injected I/O. now() and the nonce are INJECTED (the nonce defaults to a lazy
   node:crypto only when not supplied), pid is injected-or-process.pid — there is NO Date.now /
   new Date() / Math.random literal here, so it passes lint-determinism.js (same shape as
   durable-write.js).

   makeCronLock({ fs, path, lockfile, now, maxRunMs, pid?, nonce?, reclaimByAge? }) -> { withLock(fn), release, _internals }
     fs       : node:fs (needs openSync/writeSync/closeSync/readFileSync/statSync/renameSync/unlinkSync;
                uses ftruncateSync/futimesSync/linkSync where they are there).
     path     : node:path (unused today; accepted for symmetry / future dir work).
     lockfile : absolute path to the advisory lockfile (e.g. WORKSPACES/cron.lock).
     now      : () -> ms wall clock — used only for the stale-age comparison against statSync mtime.
     maxRunMs : a lock older than this is STALE and reclaimable (mirror the cron lease ceiling).
     reclaimByAge: defaults true for bounded cron work. Set false for an unbounded critical section
                (workspace recovery) where a live holder must NEVER be stolen merely because it is old.
     pid      : optional holder id (defaults to process.pid). nonce: optional ()->string (defaults
                to a crypto random hex) — pid:nonce is the holder stamp written + read-back-verified. */
'use strict';
const { judgeReuse } = require('./process-identity.js');

function defaultNonce() {
  try { return require('node:crypto').randomBytes(8).toString('hex'); }
  catch (_) { try { return require('crypto').randomBytes(8).toString('hex'); } catch (__) { return 'x'; } }
}

// isPidAlive — default liveness probe: process.kill(pid, 0) throws ESRCH when the pid is gone (reclaimable),
// but EPERM means the process EXISTS under another owner (alive — do NOT reclaim). A non-numeric/zero/self pid,
// or any environment without process.kill, is treated conservatively as ALIVE so we never steal a live lock.
function defaultPidAlive(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return true;               // no/garbage pid stamp -> can't prove dead -> alive
  if (typeof process === 'undefined' || typeof process.kill !== 'function') return true;
  if (typeof process.pid === 'number' && n === process.pid) return true;   // our own pid is obviously alive
  try { process.kill(n, 0); return true; }                        // signal 0 = existence probe; no throw -> alive
  catch (e) {
    return !(e && e.code === 'ESRCH');                          // only absence proves death; unknown errors stay busy
  }
}

const DISK_FULL = 'the disk is full. Free some space, then try again';   // the words apps.js uses too
const REFUSED = 'the folder of the schedules file refused the write. Check its permissions, then try again';
// why a write failed when no other writer is to blame, for a person; '' for any other failure
const diskWords = e => { const code = (e && e.code) || ''; return code === 'ENOSPC' ? DISK_FULL : ['EPERM', 'EACCES', 'EROFS'].includes(code) ? REFUSED : ''; };
function makeCronLock(deps) {
  const d = deps || {};
  const fs = d.fs;
  const lockfile = d.lockfile;
  const now = typeof d.now === 'function' ? d.now : function () { return 0; };
  const maxRunMs = d.maxRunMs || (8 * 60 * 1000);
  const reclaimByAge = d.reclaimByAge !== false;
  const pid = (d.pid != null) ? d.pid : (typeof process !== 'undefined' && process.pid) || 0;
  // injected-or-console diagnostic line (a release that cannot unlink must never be silent).
  const warn = typeof d.warn === 'function' ? d.warn : function (m) { try { console.warn('[cron-lock] ' + m); } catch (_) {} };
  const nonceFn = typeof d.nonce === 'function' ? d.nonce : defaultNonce;
  /* bootedAt: wall-clock ms of the current OS boot — OPT-IN, exactly like workspace-owner.js (the factory
     default is inert so injected fake clocks in tests are never compared against the real machine's boot).
     WHY THIS EXISTS (the DEAD-END SCREENS law, 2026-08-22: PIDs RESET AT BOOT): with reclaimByAge:false the
     pid probe was the ONLY reclaim path, and after crash + reboot the stamped pid usually belongs to some
     unrelated live process — kill(pid,0) then says ALIVE FOREVER, the lock never breaks, and the recovery
     caller exits 73 on every launch. A lockfile whose mtime predates this boot cannot have a live holder
     (every pre-boot process is dead by definition), torn/malformed stamps included. 60s slack absorbs
     os.uptime() skew so a holder that locked seconds after boot is never misjudged. */
  const bootedAt = typeof d.bootedAt === 'function' ? d.bootedAt : function () { return 0; };
  const BOOT_SLACK_MS = 60 * 1000;
  function predatesBoot() {
    const b = Number(bootedAt()) || 0;
    if (!(b > 0)) return false;
    try {
      const st = fs.statSync(lockfile);
      const m = (st && typeof st.mtimeMs === 'number') ? st.mtimeMs : (st && st.mtime ? st.mtime.getTime() : 0);
      return m > 0 && m < (b - BOOT_SLACK_MS);
    } catch (_) { return false; }
  }
  // injected for tests; defaults to the process.kill(pid,0) probe. Returns true when the holder pid is (or may be)
  // alive, false only when we can PROVE the holder process is gone.
  const pidAlive = typeof d.pidAlive === 'function' ? d.pidAlive : defaultPidAlive;
  /* processIdentity: { probe(pid) } from sidecar/process-identity.js — OPT-IN exactly like bootedAt (only the
     workspace-recovery lock passes the host's). WHY (soak 2026-10-15, review P3): within ONE boot Windows hands a
     hard-killed holder's PID to an unrelated process, kill(pid,0) then says ALIVE, and with reclaimByAge:false the
     recovery lock never broke: every boot exited 73 RECOVERY_LOCK_UNAVAILABLE, before the crash-loop breaker
     could even record it. The stamp carries no time of its own, but the holder wrote the lockfile, so its mtime
     is when the stamp was made; judgeReuse proves the PID's CURRENT process was created after that. Unknown,
     older, in-slack or in-tolerance stays a live holder. */
  const identity = d.processIdentity && typeof d.processIdentity.probe === 'function' ? d.processIdentity : null;
  function pidReused(holderPid) {
    if (!identity) return false;
    let writtenAt = 0;
    try {
      const st = fs.statSync(lockfile);
      writtenAt = (st && typeof st.mtimeMs === 'number') ? st.mtimeMs : (st && st.mtime ? st.mtime.getTime() : 0);
    } catch (e) { warn('could not stat ' + lockfile + ' for the holder identity check (' + ((e && e.code) || e) + ') — holder treated as live'); return false; }
    if (!(writtenAt > 0)) return false;
    let seen = null;
    try { seen = identity.probe(holderPid); }
    catch (e) { warn('identity probe for holder pid ' + holderPid + ' failed (' + ((e && (e.code || e.message)) || e) + ') — holder treated as live'); return false; }
    return judgeReuse({ startedAt: writtenAt }, seen).verdict === 'reused';
  }
  if (!fs || typeof fs.openSync !== 'function' || typeof fs.renameSync !== 'function') {
    throw new Error('cron-lock: an injected fs with openSync/renameSync is required');
  }
  if (!lockfile) throw new Error('cron-lock: a lockfile path is required');

  // our holder stamp for the CURRENT acquisition (set on acquire, cleared on the OUTERMOST release).
  let heldStamp = null;
  // re-entrancy depth: nested withLock/acquire+release pairs in the SAME instance (e.g. applyTick wrapped
  // in the lock calling setJobs -> saveCronJobs, itself lock-wrapped) must NOT drop the lock until the
  // OUTERMOST release. Each acquire that finds the lock already held bumps the depth; each release decrements
  // and only the one that hits zero unlinks. This makes the lock a re-entrant mutex within one process.
  let depth = 0;

  function stamp(n) { return pid + ':' + n; }

  // The text of a lock file; null when there is none, and a text no stamp can have when it is there but cannot be read.
  function textOf(file) {
    try { return String(fs.readFileSync(file, 'utf8')); }
    catch (e) { return e && e.code === 'ENOENT' ? null : '\0' + ((e && e.code) || 'unreadable'); }
  }

  /* An EMPTY lock is taken over after EMPTY_MS (stayedEmpty, below). A creator that needed longer than half of that to write its stamp can
     therefore not know whether the file still carries the name: it does not hold the lock, and the name is not its to remove any more. */
  const EMPTY_MS = 5000;

  let refused = '';   // diskWords of the last try: the disk itself refused it, no other program has the lock
  // O_EXCL-create the lockfile with our stamp, then READ IT BACK and verify it's ours. Returns the
  // stamp on success, null if the create lost the race (EEXIST) or the read-back is not ours.
  function tryCreateOwn() {
    const n = nonceFn();
    const mine = stamp(n);
    const began = now();
    let fd = null, torn = null;
    try {
      fd = fs.openSync(lockfile, 'wx');     // O_EXCL | O_CREAT | O_WRONLY — fails EEXIST if present
      fs.writeSync(fd, mine);
    } catch (e) {
      // Windows answers EPERM for a name that is just being deleted too: then the file is still there, and that is another writer
      refused = diskWords(e); if (refused === REFUSED && fd == null && textOf(lockfile) !== null) refused = '';
      if (fd == null) return null;          // EEXIST (someone holds it) or the file could not be made -> not ours
      torn = e;
    }
    const slept = now() - began > EMPTY_MS / 2;
    if (torn || slept) {
      // The O_EXCL create SUCCEEDED (fd is ours) but the stamp write failed (ENOSPC/EIO) or came too late: the file on
      // disk is OUR orphan. Leaving it blocked every acquirer for a full maxRunMs — and FOREVER for reclaimByAge:false
      // callers. Through the handle it is ours wherever it was moved to: emptied and dated back, anybody may take it over
      // at once. By NAME it is removed only while nobody can have taken it over yet: after a sleep that name can be
      // another holder's lock (12-23: the old unlink here let a third program in beside it).
      try { fs.ftruncateSync(fd, 0); fs.futimesSync(fd, 1, 1); } catch (e) { warn('could not empty own torn lockfile (' + ((e && e.code) || e) + ')'); }
      try { fs.closeSync(fd); } catch (_) {}
      if (!slept) try { fs.unlinkSync(lockfile); } catch (e2) { warn('could not remove own torn lockfile (' + ((e2 && e2.code) || e2) + ') — own-pid reclaim will recover it'); }
      return null;
    }
    try { fs.closeSync(fd); } catch (_) {}
    // READ-BACK VERIFY: confirm the bytes on disk are exactly ours (no torn write / no racer clobber).
    let back = '';
    try { back = String(fs.readFileSync(lockfile, 'utf8')); } catch (_) { return null; }
    return back === mine ? mine : null;
  }

  // Is the existing lockfile STALE (older than maxRunMs)? A missing file is treated as not-stale here
  // (the EEXIST branch only runs when the create saw it present); a stat error is conservatively
  // treated as NOT stale so we never reclaim a lock we cannot prove is dead.
  function isStale() {
    try {
      const st = fs.statSync(lockfile);
      const mtime = (st && typeof st.mtimeMs === 'number') ? st.mtimeMs : (st && st.mtime ? st.mtime.getTime() : 0);
      return (now() - mtime) > maxRunMs;
    } catch (_) { return false; }
  }

  /* stayedEmpty — tryCreateOwn makes the file and writes its stamp in two steps a few microseconds apart. A program killed between them
     leaves an EMPTY file: no pid to prove dead, so every schedule change was refused for the full maxRunMs (12-23: 4 of 109 real kills).
     A live holder never leaves it empty. One that only slept there is safe too: tryCreateOwn gives up by its own clock long before this. */
  function stayedEmpty() {
    try { return now() - fs.statSync(lockfile).mtimeMs > EMPTY_MS; } catch (e) { return false; }
  }

  // deadHolder — is the CURRENT lockfile held by a pid we can prove is no longer alive? Reads the stamp
  // (pid:nonce), parses the pid, and probes it. A missing/unreadable/malformed lockfile, OR a live/unprovable
  // pid, returns false (fall back to the mtime stale break — never reclaim a lock we can't prove is dead).
  // This closes the gap where a crash-killed sidecar's lock would otherwise mute cron for the full maxRunMs.
  function deadHolder() {
    if (predatesBoot()) return true;                // a pre-boot lockfile's holder is gone by definition (torn stamp included)
    let raw = '';
    try { raw = String(fs.readFileSync(lockfile, 'utf8')); } catch (_) { return false; }
    if (raw === '') return stayedEmpty();
    const i = raw.indexOf(':');
    if (i <= 0) return false;                       // no pid segment -> can't prove dead
    const holderPid = Number(raw.slice(0, i));
    if (!Number.isInteger(holderPid) || holderPid <= 0) return false;
    // OUR OWN pid stamped while THIS instance believes it holds nothing = a leaked self-lock (a release whose
    // unlink failed — EBUSY from an AV/indexer is live on the Windows path this module exists for). Without
    // this the pid probe says "alive" (it's us!) and we lock OURSELVES out of cron for a full maxRunMs.
    // Safe: one lock instance per lockfile per process (the composition root), so no live acquisition of
    // this file can exist in-process while heldStamp is null.
    if (holderPid === Number(pid) && !heldStamp) return true;
    if (!pidAlive(holderPid)) return true;          // proven-dead pid -> reclaimable NOW (don't wait for mtime)
    return pidReused(holderPid);                    // a live pid whose CURRENT process postdates the stamp (opt-in)
  }

  // condemned — the exact text of a lock that may be taken over, or null. Read before AND after the file's time and holder are
  // judged, so that the age belongs to this text and an empty file was still empty at the end of its five seconds.
  function condemned() {
    const seen = textOf(lockfile);
    // Bounded cron work may reclaim at its explicit age ceiling; unbounded callers disable that path.
    // Every caller may reclaim a PROVABLY dead holder immediately. With reclaimByAge:false, a LIVE or
    // unprovable holder is respected forever rather than risking concurrent entry.
    if (seen === null || !((reclaimByAge && isStale()) || deadHolder())) return null;
    return textOf(lockfile) === seen ? seen : null;
  }

  /* guard — the same lock once more, beside this one: only its holder may move a lock away or, past the age limit, release one. Held for a
     few file calls, so five seconds are its age limit; one left by a killed program is free at once by its dead pid. Its own takeover has
     no further guard: two programs can pass it only by sleeping five seconds between two file calls, and holds() and the comparison in
     claimStaleRename stand behind it for that. */
  const guard = d.guard === false ? null : makeCronLock(Object.assign({}, d, { lockfile: lockfile + '.break', maxRunMs: EMPTY_MS, reclaimByAge: true, processIdentity: null, guard: false }));
  function holds() { return !!heldStamp && textOf(lockfile) === heldStamp; }

  // putBack — we moved a lock we did not judge: it goes back under its name. Neither way can replace a newer lock.
  function putBack(from, text) {
    try { fs.linkSync(from, lockfile); }
    catch (e) {
      if (!(e && e.code === 'EEXIST') && /^\d+:/.test(text || '')) {      // no hard links on this disk: the same text in a new file
        try { const fd = fs.openSync(lockfile, 'wx'); try { fs.writeSync(fd, text); } finally { fs.closeSync(fd); } }
        catch (e2) { warn('could not put back the lock of another program (' + ((e2 && e2.code) || e2) + ')'); }
      }
    }
    try { fs.unlinkSync(from); } catch (e) { warn('could not remove ' + from + ' (' + ((e && e.code) || e) + ')'); }
  }

  // claimStaleRename — the SINGLE atomic mutual-exclusion step of a stale reclaim: rename the stale
  // lockfile OUT of the way to OUR uniquely-stamped reclaim name. renameSync of the ORIGINAL stale
  // inode can succeed for exactly ONE racer; every other racer's rename of that same source gets ENOENT
  // (it is already gone) and returns null (no-op). This is the TOCTOU-safe claim: two processes that
  // BOTH passed the stale check can NOT both move the original — only the winner gets a reclaim path.
  // `judged` is the text the caller condemned (left out: judged here). A stamp is unique, so the same text is the same lock; an empty
  // or unreadable one says nothing about itself and is judged once more.
  function claimStaleRename(judged) {
    const seen = judged === undefined ? condemned() : judged;
    if (seen === null || (seen.indexOf(':') > 0 ? textOf(lockfile) : condemned()) !== seen) return null;
    if (guard && guard._internals.holding() && !guard._internals.holds()) return null;   // we slept and the guard passed to another program
    const reclaimPath = lockfile + '.' + pid + '.' + nonceFn() + '.reclaim';
    try {
      fs.renameSync(lockfile, reclaimPath);   // <-- the one atomic step; the loser hits ENOENT
    } catch (e) {
      return null;                            // lost the race (the original was already moved) -> no-op
    }
    const moved = textOf(reclaimPath);
    if (moved === seen) return reclaimPath;
    putBack(reclaimPath, moved);
    return null;
  }

  // tryReclaimStale — claim the stale lock atomically (above), then, ONLY as the rename winner, O_EXCL-
  // create a fresh lock under our stamp (read-back-verified) and drop the stamped stale file. Returns
  // our stamp on success, null if we lost the rename race OR the fresh create itself lost a brand-new
  // race (caller no-ops either way).
  function tryReclaimStale(judged) {
    if (guard && !guard._internals.acquire()) return null;   // another program is taking it over right now
    try {
      const reclaimPath = claimStaleRename(judged);
      if (!reclaimPath) return null;          // we did NOT move the original stale inode -> no-op
      const mine = tryCreateOwn();            // O_EXCL fresh lock; a concurrent recreate serializes here
      try { fs.unlinkSync(reclaimPath); } catch (_) {}   // best-effort cleanup of the stamped stale file
      return mine;
    } finally { if (guard) guard.release(); }
  }

  // acquire() -> true if we now hold the lock (heldStamp set), false otherwise (caller no-ops this pass).
  // Re-entrant: a second acquire by the SAME instance that already holds it bumps the depth and succeeds.
  function acquire() {
    if (heldStamp) { depth++; return true; }   // already held by this instance -> re-entrant (depth-counted)
    refused = '';
    let mine = tryCreateOwn();
    if (!mine) {
      const judged = condemned();
      if (judged !== null) mine = tryReclaimStale(judged);
    }
    if (mine) { heldStamp = mine; depth = 1; return true; }
    return false;
  }

  // release() -> decrement the re-entrancy depth; only the OUTERMOST release (depth -> 0) actually drops the
  // lock, and only if it still carries OUR stamp (a stale sweep may have reclaimed+replaced it with a
  // successor's — never unlink that).
  function release() {
    if (!heldStamp) return;
    if (depth > 1) { depth--; return; }   // an inner (nested) release — keep the lock for the outer scope
    const mine = heldStamp;
    heldStamp = null; depth = 0;
    // Past its age another program may be taking this lock over between our look and our unlink: then it is released under the guard, and
    // a busy guard means that they are at it (a lock they leave after all is free by its age and by our own pid).
    const contested = !!guard && reclaimByAge && isStale();
    if (contested && !guard._internals.acquire()) return;
    try {
      if (textOf(lockfile) !== mine) return;         // already gone, or a stale sweep replaced it — never unlink a successor's lock
      fs.unlinkSync(lockfile);
    } catch (e) {
      // A FAILED unlink is the OPPOSITE of "nothing to release": our own live-pid stamp stays on disk and
      // blocks every later acquire (self-heals via the own-pid deadHolder branch, but say it out loud —
      // silent here meant "ticks stopped for 8 minutes" with no log line explaining why).
      warn('cron-lock: release could not unlink ' + lockfile + ' (' + ((e && e.code) || e) + ') — own-pid reclaim will recover it');
    } finally { if (contested) guard.release(); }
  }

  // withLock(fn) — acquire, run fn() if acquired (else NO-OP this pass), always release on the way out.
  // Returns { ran:bool, result } so callers can tell an executed write from a no-op (lock-held) pass. `why` is there when no other
  // writer is to blame: a full disk or a folder that takes no writes refused the lock file itself, and "busy, retry" sent a person round in circles (12-24).
  function withLock(fn) {
    if (!acquire()) return refused ? { ran: false, result: undefined, why: refused } : { ran: false, result: undefined };
    let result, threw = null;
    try { result = (typeof fn === 'function') ? fn() : undefined; }
    catch (e) { threw = e; }
    finally { release(); }
    if (threw) throw threw;
    return { ran: true, result: result };
  }

  return { withLock: withLock, release: release, _internals: { acquire: acquire, release: release, tryCreateOwn: tryCreateOwn, claimStaleRename: claimStaleRename, tryReclaimStale: tryReclaimStale, isStale: isStale, deadHolder: deadHolder, holds: holds, holding: function () { return !!heldStamp; } } };
}

module.exports = { makeCronLock, diskWords, _internals: { defaultPidAlive } };
