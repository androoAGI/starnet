/* node test/cron.oneshot.test.js — G4.5: one-shot fire-claim idempotency (at-most-once-within-window).

   A NON-recurring (one-shot) routine must fire AT MOST ONCE even if the process crash-restarts
   while its run is still in flight (before markRun stamps lastRunAt). The advance-before-run trick
   that protects recurring jobs (persist the advanced nextRunAt before launch) has no analog for a
   one-shot — a one-shot has no "next" fire to advance. So we stamp a FIRE-CLAIM at fire time and
   persist it BEFORE launching; planTick then treats a one-shot carrying a FRESH claim (claim age <
   maxRunMs, no settlement) as NOT due, so a crash-restart inside the run window does NOT re-fire.

   The three properties, all headless with an injected clock + injected runOnce:

     · CRASH-IN-WINDOW: a one-shot fires (claim stamped + persisted), then a NEW driver over the SAME
       persisted store at a `now` still INSIDE the window fires ZERO (not re-fired); a `now` PAST the
       maxRunMs ceiling (a ZOMBIE claim from a crashed holder) IS reclaimed and re-fireable.

     · IN-FLIGHT vs SETTLED (the critic-flagged correctness hole): markRun CLEARS / supersedes the
       fireClaim on SETTLEMENT — success OR terminal failure OR transient failure — so the not-due
       guard ONLY suppresses re-fire while the run is ACTUALLY in flight. A run that returns a
       TRANSIENT failure inside the window must RE-ARM via the existing backoff path (NOT be
       suppressed by a stale fireClaim). A settled (terminal success/failure) one-shot does not
       re-fire and its claim is cleared.

     · OUTSIDE AGENT (4c): a one-shot whose work was handed to an outside agent is never reclaimed into a second fire; it is
       settled as interrupted, with what that run had done.

     · REGRESSION: recurring jobs (interval / cron) are UNAFFECTED — their advance-before-run path
       is unchanged by the one-shot claim logic. */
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

const T0 = 1700000000000;
const MIN = 60000;
const MAX_RUN = 8 * MIN;                              // the lease / fire-claim ceiling used throughout
const tmpRoot = realFs.mkdtempSync(path.join(os.tmpdir(), 'cron-once-'));
const cleanup = [];
function tmpFile(name) { const f = path.join(tmpRoot, name); cleanup.push(f); return f; }
const iso = ms => new Date(ms).toISOString();

(async function () {

  /* ---- 0. makeJob stamps the additive fireClaim/lastFireAttemptAt fields (null on a fresh job) ---- */
  {
    const once = cronStore.makeJob({ id: 'os0', prompt: 'p', schedule: cron.parseSchedule('in 5m', T0) }, { id: 'os0', now: T0 });
    A.eq(once.fireClaim, null, 'a fresh one-shot has fireClaim:null');
    A.eq(once.lastFireAttemptAt, null, 'a fresh one-shot has lastFireAttemptAt:null');
    A.ok(once.schedule && once.schedule.kind === 'once', 'parsed a once schedule');
  }

  /* ---- 1. planTick suppresses a one-shot carrying a FRESH claim; reclaims a ZOMBIE claim ----
     Pure-math level: no driver, just planTick over a store with a hand-stamped claim. ---- */
  {
    const dueAt = T0 + 5 * MIN;
    const base = cronStore.makeJob({ id: 'osp', prompt: 'p', schedule: cron.parseSchedule('in 5m', T0) }, { id: 'osp', now: T0 });
    A.eq(base.nextRunAt, iso(dueAt), 'one-shot armed at its runAt');

    // (a) NO claim, due -> fires.
    const planNoClaim = cron.planTick([base], dueAt, { maxRunMs: MAX_RUN });
    A.eq(planNoClaim.fire.length, 1, 'an unclaimed due one-shot is planned to fire');

    // (b) FRESH claim (stamped exactly at the fire instant), still inside the window -> NOT due.
    const claimed = Object.assign({}, base, { fireClaim: dueAt, lastFireAttemptAt: iso(dueAt) });
    const insideWindow = dueAt + MAX_RUN - 1;           // claim age = MAX_RUN-1 < ceiling
    const planFresh = cron.planTick([claimed], insideWindow, { maxRunMs: MAX_RUN });
    A.eq(planFresh.fire.length, 0, 'a one-shot with a FRESH claim is NOT re-fired inside the window');

    // (c) ZOMBIE claim past the ceiling -> reclaimed (re-fireable).
    const pastWindow = dueAt + MAX_RUN + 1;             // claim age = MAX_RUN+1 >= ceiling
    const planZombie = cron.planTick([claimed], pastWindow, { maxRunMs: MAX_RUN });
    A.eq(planZombie.fire.length, 1, 'a one-shot with a ZOMBIE claim (age >= maxRunMs) IS reclaimed and re-fires');

    // (d) a SETTLED one-shot (lastRunAt set) is never re-fired regardless of claim state.
    const settled = Object.assign({}, base, { lastRunAt: iso(dueAt), fireClaim: null });
    A.eq(cron.planTick([settled], pastWindow, { maxRunMs: MAX_RUN }).fire.length, 0, 'a settled one-shot (lastRunAt set) never re-fires');
  }

  /* ---- 2. CRASH-IN-WINDOW end-to-end via the REAL driver + durable persistence ----
     The driver fires a due one-shot; the claim is persisted to disk BEFORE the (never-settling) run.
     A NEW driver over the SAME on-disk store at a `now` still inside the window fires ZERO; a NEW
     driver at a `now` past the ceiling (zombie) fires it again. ---- */
  {
    const jobsFile = tmpFile('once-crash.json');
    const dueAt = T0 + 5 * MIN;
    const once = cronStore.makeJob({ id: 'oc', prompt: 'go', agentId: 'cron_oc', schedule: cron.parseSchedule('in 5m', T0) }, { id: 'oc', now: T0 });
    let store = [once];
    const persist = () => writeFileDurable({ fs: realFs, path: path }, jobsFile, JSON.stringify(cronStore.toEnvelope(store)));
    persist();

    const clock = makeClock(dueAt);
    const never = new Promise(() => {});                // run stays in flight -> finishFire/markRun never runs
    const fired = [];
    const mkDriver = () => makeCronDriver({
      getJobs: () => store,
      setJobs: (j) => { store = j; persist(); },        // claim persisted here, BEFORE the run
      runOnce: () => never,
      emit: (name, payload) => { if (name === 'cron.fire') fired.push(payload); },
      newId: () => 'rid', newAbort: () => new AbortController(), now: () => clock.now(),
      getKey: () => 'sk', defaultModel: 'm', maxRunMs: MAX_RUN
    });

    const d1 = mkDriver();
    A.eq(d1.applyTick(clock.now()).fired, 1, 'the due one-shot fires exactly once on the first tick');
    A.eq(fired.length, 1, 'one cron.fire emitted');

    // the fire-claim was persisted to disk BEFORE the never-settling run.
    const onDisk = cronStore.loadEnvelope(realFs.readFileSync(jobsFile, 'utf8')).jobs;
    A.eq(onDisk.length, 1, 'store persisted to disk');
    A.eq(onDisk[0].fireClaim, dueAt, 'the fireClaim (= fire instant ms) was persisted before launch');
    A.eq(onDisk[0].lastFireAttemptAt, iso(dueAt), 'lastFireAttemptAt persisted as the ISO fire instant');
    A.eq(onDisk[0].lastRunAt, null, 'lastRunAt is still null (the run never settled — mid-window crash point)');

    // CRASH-RESTART inside the window: a brand-new driver over the SAME on-disk store -> ZERO fires.
    let restartStore = cronStore.loadEnvelope(realFs.readFileSync(jobsFile, 'utf8')).jobs;
    const insideClock = makeClock(dueAt + MAX_RUN - 1);
    const fired2 = [];
    const d2 = makeCronDriver({
      getJobs: () => restartStore, setJobs: (j) => { restartStore = j; },
      runOnce: () => new Promise(() => {}),
      emit: (name, payload) => { if (name === 'cron.fire') fired2.push(payload); },
      newId: () => 'rid2', newAbort: () => new AbortController(), now: () => insideClock.now(),
      getKey: () => 'sk', defaultModel: 'm', maxRunMs: MAX_RUN
    });
    A.eq(d2.applyTick(insideClock.now()).fired, 0, 'CRASH-RESTART inside the window fires ZERO (fireClaim suppresses re-fire)');
    A.eq(fired2.length, 0, 'no cron.fire on the in-window restart tick');

    // CRASH-RESTART past the ceiling: the claim is a ZOMBIE -> reclaimed and re-fired.
    let zombieStore = cronStore.loadEnvelope(realFs.readFileSync(jobsFile, 'utf8')).jobs;
    const pastClock = makeClock(dueAt + MAX_RUN + 1);
    const fired3 = [];
    const d3 = makeCronDriver({
      getJobs: () => zombieStore, setJobs: (j) => { zombieStore = j; },
      runOnce: () => new Promise(() => {}),
      emit: (name, payload) => { if (name === 'cron.fire') fired3.push(payload); },
      newId: () => 'rid3', newAbort: () => new AbortController(), now: () => pastClock.now(),
      getKey: () => 'sk', defaultModel: 'm', maxRunMs: MAX_RUN
    });
    A.eq(d3.applyTick(pastClock.now()).fired, 1, 'CRASH-RESTART past maxRunMs RE-FIRES (zombie claim reclaimed)');
    A.eq(fired3.length, 1, 'one cron.fire on the zombie restart tick');
  }

  /* ---- 3. IN-FLIGHT vs SETTLED (the critic case): markRun CLEARS the claim on EVERY settlement ----
     Reducer level: prove markRun clears fireClaim for transient, terminal-success, terminal-failure. ---- */
  {
    const dueAt = T0 + 5 * MIN;
    const mk = () => Object.assign(
      cronStore.makeJob({ id: 'ms', prompt: 'p', schedule: cron.parseSchedule('in 5m', T0) }, { id: 'ms', now: T0 }),
      { fireClaim: dueAt, lastFireAttemptAt: iso(dueAt) }
    );

    // (a) TRANSIENT failure -> claim CLEARED, lastRunAt still null, nextRunAt backed off (re-arm via backoff).
    let jt = cronStore.markRun([mk()], 'ms', { runId: 'r', status: 'error', error: 'net', transient: true }, { now: dueAt + MIN, backoffMs: 90000 });
    const tj = cronStore.getJob(jt, 'ms');
    A.eq(tj.fireClaim, null, 'TRANSIENT settlement CLEARS fireClaim (the run is no longer in flight)');
    A.eq(tj.lastRunAt, null, 'transient does NOT finalize the occurrence (lastRunAt still null)');
    A.eq(tj.nextRunAt, iso(dueAt + MIN + 90000), 'transient backs off nextRunAt');
    A.eq(tj.retryCount, 1, 'transient bumps retryCount');

    // (b) the backed-off one-shot is NOT suppressed by a stale claim: at the backoff time it RE-ARMS / fires.
    const reArmAt = dueAt + MIN + 90000;
    const planReArm = cron.planTick([tj], reArmAt, { maxRunMs: MAX_RUN });
    A.eq(planReArm.fire.length, 1, 'a transient-failed one-shot RE-ARMS via backoff (NOT suppressed by a stale fireClaim)');

    // (c) TERMINAL SUCCESS -> claim CLEARED, occurrence finalized (lastRunAt set, completed, disabled).
    let js = cronStore.markRun([mk()], 'ms', { runId: 'r', status: 'ok', reason: 'done' }, { now: dueAt + MIN });
    const sj = cronStore.getJob(js, 'ms');
    A.eq(sj.fireClaim, null, 'TERMINAL SUCCESS clears fireClaim');
    A.ok(sj.lastRunAt != null, 'terminal success stamps lastRunAt');
    A.eq(sj.enabled, false, 'one-shot disabled after success');
    A.eq(sj.state, 'completed', 'one-shot state completed after success');
    A.eq(cron.planTick([sj], dueAt + MIN, { maxRunMs: MAX_RUN }).fire.length, 0, 'a completed one-shot never re-fires');

    // (d) TERMINAL FAILURE (permanent, retries exhausted via non-transient) -> claim CLEARED, finalized.
    let jf = cronStore.markRun([mk()], 'ms', { runId: 'r', status: 'error', error: 'bad model', transient: false }, { now: dueAt + MIN });
    const fj = cronStore.getJob(jf, 'ms');
    A.eq(fj.fireClaim, null, 'TERMINAL FAILURE clears fireClaim');
    A.ok(fj.lastRunAt != null, 'terminal failure stamps lastRunAt (occurrence consumed)');
    A.eq(fj.enabled, false, 'one-shot disabled after a terminal (non-transient) failure');
    A.eq(cron.planTick([fj], dueAt + MIN, { maxRunMs: MAX_RUN }).fire.length, 0, 'a terminally-failed one-shot never re-fires');
  }

  /* ---- 4. END-TO-END transient re-arm through the REAL driver (in-flight -> settled-transient -> re-fire) ----
     Fire a one-shot, settle it transient inside the window via the driver's finishFire path, then advance
     the clock to the backoff time and assert the SAME driver fires it again (the claim did not wedge it). ---- */
  {
    const dueAt = T0 + 5 * MIN;
    const once = cronStore.makeJob({ id: 'e2e', prompt: 'go', agentId: 'cron_e2e', schedule: cron.parseSchedule('in 5m', T0) }, { id: 'e2e', now: T0 });
    let store = [once];
    const clock = makeClock(dueAt);
    const fired = [];
    let runMode = 'transient';                          // first run settles transient, then we re-fire
    const driver = makeCronDriver({
      getJobs: () => store,
      setJobs: (j) => { store = j; },
      runOnce: ({ emit }) => {
        // settle synchronously so finishFire/markRun runs within applyTick's microtask drain.
        if (runMode === 'transient') return Promise.resolve().then(() => { emit('agent.run.error', { message: 'net', transient: true }); emit('agent.run.end', { reason: 'error' }); });
        return Promise.resolve().then(() => { emit('agent.run.end', { reason: 'done' }); });
      },
      emit: (name, payload) => { if (name === 'cron.fire') fired.push(payload); },
      newId: () => 'rid', newAbort: () => new AbortController(), now: () => clock.now(),
      getKey: () => 'sk', defaultModel: 'm', maxRunMs: MAX_RUN, backoffMs: 90000
    });

    driver.applyTick(clock.now());
    await Promise.resolve(); await Promise.resolve();   // drain finishFire's .then chain
    A.eq(fired.length, 1, 'one-shot fires once');
    const afterTransient = cronStore.getJob(store, 'e2e');
    A.eq(afterTransient.fireClaim, null, 'after a transient settle the claim is cleared (driver path)');
    A.eq(afterTransient.lastRunAt, null, 'transient did not finalize the one-shot');
    A.ok(afterTransient.nextRunAt != null && Date.parse(afterTransient.nextRunAt) > dueAt, 'nextRunAt backed off into the future');

    // before the backoff time: still not due, no re-fire.
    A.eq(driver.applyTick(dueAt + MIN).fired, 0, 'not re-fired before the backoff time');

    // at the backoff time: re-arms and fires again (claim cleared -> NOT suppressed).
    runMode = 'ok';
    const reArm = Date.parse(afterTransient.nextRunAt);
    clock.set(reArm);
    A.eq(driver.applyTick(reArm).fired, 1, 'a transient-failed one-shot RE-FIRES at the backoff time via the driver');
    await Promise.resolve(); await Promise.resolve();
    A.eq(fired.length, 2, 'two total fires (initial + backoff retry)');
    const done = cronStore.getJob(store, 'e2e');
    A.ok(done.lastRunAt != null && done.state === 'completed', 'the retry succeeds and finalizes the one-shot');
    A.eq(done.fireClaim, null, 'claim cleared after the successful retry');
  }

  /* ---- 4b. NO-CAPABILITY one-shot: a fire-claim is still stamped (so it backs off ~maxRunMs instead of
     hammering every tick), then a ZOMBIE reclaim past the ceiling lets it retry once capability returns.
     This is the safe, explicit policy — a no-capability one-shot is non-firing either way; the claim just
     converts per-tick re-attempts into a bounded backoff, recovered by the zombie reclaim. ---- */
  {
    const dueAt = T0 + 5 * MIN;
    const once = cronStore.makeJob({ id: 'ncap', prompt: 'go', agentId: 'cron_ncap', schedule: cron.parseSchedule('in 5m', T0) }, { id: 'ncap', now: T0 });
    let store = [once];
    const clock = makeClock(dueAt);
    let hasCap = false;
    const fired = [];
    const driver = makeCronDriver({
      getJobs: () => store, setJobs: (j) => { store = j; },
      runOnce: ({ emit }) => Promise.resolve().then(() => { emit('agent.run.end', { reason: 'done' }); }),
      emit: (name, payload) => { if (name === 'cron.fire') fired.push(payload); },
      newId: () => 'rid', newAbort: () => new AbortController(), now: () => clock.now(),
      // model present but credential absent -> fireJob returns false (no-capability), no run launched.
      getKey: () => '', defaultModel: 'm', hasCredential: () => hasCap, maxRunMs: MAX_RUN
    });

    A.eq(driver.applyTick(clock.now()).fired, 0, 'a no-capability one-shot does not fire (no run launched)');
    A.eq(fired.length, 0, 'no cron.fire for the no-capability one-shot');
    A.eq(cronStore.getJob(store, 'ncap').fireClaim, null, 'blocked_config clears the in-flight claim because no run launched');
    A.eq(cronStore.getJob(store, 'ncap').state, 'blocked_config', 'missing capability is a durable visible configuration block');
    A.eq(Date.parse(cronStore.getJob(store, 'ncap').nextRunAt), dueAt + MIN, 'the blocked one-shot receives a bounded recheck time instead of hammering every tick');

    // next tick INSIDE the window: still claimed -> not re-attempted (bounded backoff, not per-tick hammering).
    clock.set(dueAt + MIN);
    A.eq(driver.applyTick(clock.now()).fired, 0, 'inside the window the no-capability one-shot is not re-attempted (claim holds)');

    // PAST the ceiling, capability now present: zombie reclaim -> it fires.
    hasCap = true;
    clock.set(dueAt + MAX_RUN + 1);
    A.eq(driver.applyTick(clock.now()).fired, 1, 'past maxRunMs with capability restored the one-shot fires (zombie reclaim recovers)');
    await Promise.resolve(); await Promise.resolve();
    A.ok(cronStore.getJob(store, 'ncap').lastRunAt != null, 'the recovered run settles + finalizes the one-shot');
  }

  /* ---- 4c. AN OUTSIDE AGENT HAD THE WORK (0.17 A1, sidecar/agy/steps.js): StarNet cannot tell what that agent did with its own tools,
     so the zombie reclaim of section 2 would do the whole job again. Its claim names the run before the agent is handed anything, and
     past the ceiling the one-shot is settled as interrupted, with what the run had done, never re-fired. ---- */
  {
    const dueAt = T0 + 5 * MIN;
    const mk = () => cronStore.makeJob({ id: 'oa', prompt: 'ship it', agentId: 'cron_oa', schedule: cron.parseSchedule('in 5m', T0) }, { id: 'oa', now: T0 });
    const station = (store, clock, opts) => {
      const s = { store, fired: [], results: [], runs: 0 };
      s.driver = makeCronDriver(Object.assign({
        getJobs: () => s.store, setJobs: (j) => { s.store = j; },
        runOnce: (o) => { s.runs++; o.emit('agent.run.start', { agentId: o.agentId, runId: o.runId, outside: true }); return new Promise(() => {}); },
        emit: (name, payload) => { if (name === 'cron.fire') s.fired.push(payload); if (name === 'cron.result') s.results.push(payload); },
        newId: () => 'run-' + (s.fired.length + 1), newAbort: () => new AbortController(), now: () => clock.now(),
        getKey: () => 'sk', defaultModel: 'm', maxRunMs: MAX_RUN, backoffMs: 90000
      }, opts || {}));
      s.job = () => cronStore.getJob(s.store, 'oa');
      return s;
    };
    const settled = j => [j.enabled, j.nextRunAt, j.fireClaim, j.lastRunId, j.lastReason, j.lastOutcome];
    const crashed = () => { const s = station([mk()], makeClock(dueAt)); A.eq(s.driver.applyTick(dueAt).fired, 1, 'fixture: the one-shot fired, and its agent has the work'); return cronStore.loadEnvelope(JSON.stringify(cronStore.toEnvelope(s.store))).jobs; };

    const left = crashed();
    A.eq([left[0].fireClaim, left[0].claimOutside], [dueAt, 'run-1'], 'the claim on disk names the run an outside agent has');
    const inside = station(left, makeClock(dueAt + MIN), { closedNote: id => 'Interrupted: ' + id });
    A.eq([inside.driver.applyTick(dueAt + MIN).fired, inside.job().fireClaim], [0, dueAt], 'inside the window it waits, like any other');
    const past = station(left, makeClock(dueAt + MAX_RUN + 1), { closedNote: id => 'Interrupted: ' + id + ' had already pushed.' });
    A.eq([past.driver.applyTick(dueAt + MAX_RUN + 1).fired, past.runs], [0, 0], 'past it the dead claim is NOT re-fired');
    A.eq(settled(past.job()), [false, null, null, 'run-1', 'interrupted', 'interrupted'], 'the one-shot is settled as interrupted');
    A.eq(past.job().lastError, 'Interrupted: run-1 had already pushed.', 'and its record says what had been done');
    A.eq([past.driver.applyTick(dueAt + 9 * MAX_RUN).fired, past.runs], [0, 0], 'for good');
    const blind = station(left, makeClock(dueAt + MAX_RUN + 1), { closedNote: () => { throw new Error('unreadable journal'); } });
    blind.driver.applyTick(dueAt + MAX_RUN + 1);
    A.eq([blind.runs, settled(blind.job()), /interrupted: StarNet stopped/.test(blind.job().lastError)], [0, [false, null, null, 'run-1', 'interrupted', 'interrupted'], true], 'a journal that cannot be read costs the words, never the settlement');
    // a new word to run it (the routine made due again since) is the person's, and is honoured
    const again = station(cronStore.triggerJob(left, 'oa', { now: dueAt + MAX_RUN + MIN }), makeClock(dueAt + MAX_RUN + 2 * MIN));
    A.eq(again.driver.applyTick(dueAt + MAX_RUN + 2 * MIN).fired, 1, 'triggered since: it runs, on that word');
    A.eq(cronStore.claimOnceFire(left, 'oa', { now: dueAt + 9 * MAX_RUN })[0].claimOutside, undefined, 'and a new fire starts with a clean claim');

    // the station alive, the agent silent: the sweep's reclaim is final too (it used to be a retry)
    const clock = makeClock(dueAt), quiet = station([mk()], clock);
    quiet.driver.applyTick(dueAt);
    clock.set(dueAt + MAX_RUN + 1); quiet.driver.applyTick(clock.now());
    A.ok(quiet.results.length === 1 && /It was not started again: an outside agent had the job/.test(quiet.job().lastError), 'a silent outside agent is reclaimed once, in plain words: ' + quiet.job().lastError);
    clock.set(dueAt + 9 * MAX_RUN); quiet.driver.applyTick(clock.now());
    A.eq([quiet.runs, quiet.job().enabled], [1, false], 'and never retried');
  }

  /* ---- 5. REGRESSION: recurring (interval) jobs are UNAFFECTED by the one-shot claim logic ----
     A due interval job still fires once + advances; it carries no fireClaim and the claim guard never
     touches it (the guard is one-shot-only). ---- */
  {
    const period = 10 * MIN;
    const dueAt = T0 + period;
    const iv = cronStore.makeJob({ id: 'rv', prompt: 'tick', schedule: cron.parseSchedule('every 10m', T0) }, { id: 'rv', now: T0 });
    A.eq(iv.fireClaim, null, 'interval job also carries the additive fireClaim:null (additive shape is uniform)');
    const plan = cron.planTick([iv], dueAt, { maxRunMs: MAX_RUN });
    A.eq(plan.fire.length, 1, 'a due interval job still fires (claim guard is one-shot-only)');
    A.eq(plan.next.length, 1, 'a due interval job still advances (advance-before-run intact)');
    A.eq(plan.next[0].nextAt, dueAt + period, 'interval advances exactly one period');
  }

  /* ---- 6. NS-0 HEARTBEAT (one-shot crown jewel): a durable FRESH heartbeat suppresses re-fire REGARDLESS of
     wall-clock claim age, so a long one-shot research run that outlives maxRunMs fires EXACTLY ONCE; a STALE
     heartbeat falls through to the zombie reclaim so a crashed holder is still recovered. Pure planTick level. ---- */
  {
    const dueAt = T0 + 5 * MIN;
    const base = cronStore.makeJob({ id: 'hb1', prompt: 'p', schedule: cron.parseSchedule('in 5m', T0) }, { id: 'hb1', now: T0 });
    // claim + a heartbeat renewed WELL past the old maxRunMs ceiling (the run is genuinely still emitting).
    const farPast = dueAt + 5 * MAX_RUN;                 // claim age = 5×maxRunMs (would be a zombie by claim alone)
    const live = Object.assign({}, base, { fireClaim: dueAt, lastFireAttemptAt: iso(dueAt), heartbeatAt: farPast });
    // heartbeatStaleMs defaults to maxRunMs*1; the heartbeat age is 0 here (fresh) -> NOT re-fired.
    A.eq(cron.planTick([live], farPast, { maxRunMs: MAX_RUN }).fire.length, 0,
      'a one-shot with a FRESH heartbeat is NOT re-fired even though its claim is 5×maxRunMs old (long run fires once)');
    // now the heartbeat goes stale (age > staleMs) AND the claim is a zombie -> reclaimed + re-fires.
    const stale = Object.assign({}, base, { fireClaim: dueAt, lastFireAttemptAt: iso(dueAt), heartbeatAt: dueAt });
    A.eq(cron.planTick([stale], dueAt + MAX_RUN + 1, { maxRunMs: MAX_RUN }).fire.length, 1,
      'a one-shot whose heartbeat is STALE (>staleMs) AND claim zombie IS reclaimed and re-fires (crash recovery)');
    // explicit staleMs knob: a bigger staleMs keeps a modestly-old heartbeat alive (env-tunable).
    A.eq(cron.planTick([stale], dueAt + MAX_RUN + 1, { maxRunMs: MAX_RUN, heartbeatStaleMs: 100 * MAX_RUN }).fire.length, 0,
      'a large heartbeatStaleMs keeps the same heartbeat fresh (the staleness knob is honored)');
  }

  /* ---- 7. NS-0 END-TO-END: the driver renews a one-shot's DURABLE heartbeat on run progress, so a long
     one-shot run that outlives maxRunMs is NOT re-fired by a crash-restart driver at the same store. ---- */
  {
    const dueAt = T0 + 5 * MIN;
    const once = cronStore.makeJob({ id: 'hbe2e', prompt: 'go', agentId: 'cron_hbe2e', schedule: cron.parseSchedule('in 5m', T0) }, { id: 'hbe2e', now: T0 });
    let store = [once];
    const clock = makeClock(dueAt);
    let pulse = null;
    const driver = makeCronDriver({
      getJobs: () => store, setJobs: (j) => { store = j; },
      runOnce: (o) => { o.emit('agent.run.start', { agentId: 'a', runId: o.runId, trigger: 'schedule', model: 'm' }); pulse = () => o.emit('agent.token', { delta: '.' }); return new Promise(() => {}); },
      emit: () => {},
      newId: () => 'rid', newAbort: () => new AbortController(), now: () => clock.now(),
      // durableHeartbeatMs 0 so every pulse persists immediately (test determinism, not throttle-gated).
      getKey: () => 'sk', defaultModel: 'm', maxRunMs: MAX_RUN, durableHeartbeatMs: 0
    });
    driver.applyTick(clock.now());                       // fires; run.start already renewed a durable heartbeat
    A.ok(cronStore.getJob(store, 'hbe2e').heartbeatAt != null, 'the driver persisted a durable heartbeat on run progress');
    // advance past maxRunMs, pulsing each step so the durable heartbeat stays fresh on disk.
    for (let k = 0; k < 4; k++) { clock.advance(MAX_RUN - 1); pulse(); driver.applyTick(clock.now()); }
    // a CRASH-RESTART driver over the SAME on-disk store, now far past the claim's maxRunMs age.
    let restart = store.map(j => Object.assign({}, j));  // snapshot the persisted store (incl. the fresh heartbeat)
    const rClock = makeClock(clock.now());
    const fired = [];
    const d2 = makeCronDriver({
      getJobs: () => restart, setJobs: (j) => { restart = j; },
      runOnce: () => new Promise(() => {}),
      emit: (name, payload) => { if (name === 'cron.fire') fired.push(payload); },
      newId: () => 'rid2', newAbort: () => new AbortController(), now: () => rClock.now(),
      getKey: () => 'sk', defaultModel: 'm', maxRunMs: MAX_RUN
    });
    d2.applyTick(rClock.now());
    A.eq(fired.length, 0, 'a crash-restart sees the FRESH durable heartbeat and does NOT re-fire the long one-shot (exactly-once across restart)');
  }

  /* ---- RUN NOW IS AN EXTRA RUN, NOT THE SCHEDULED ONE (2026-12-10) ----
     A press by hand settles through the same driver with the lease handleCronRun writes (manual: true). It used to settle exactly
     like the one-shot's own fire: enabled false, nextRunAt null, so pressing RUN NOW on a one-shot still waiting for its time
     silently cancelled it, and a routine with a repeat limit lost one of its counted runs. Real driver + real store. */
  {
    const rig = (jobs) => {
      let store = jobs.slice();
      const clock = makeClock(T0);
      const fired = [];
      const driver = makeCronDriver({
        getJobs: () => store, setJobs: (j) => { store = j; return true; },
        runOnce: () => new Promise(() => {}),
        emit: (name, payload) => { if (name === 'cron.fire') fired.push(payload.jobId); },
        newId: () => 'rid-' + fired.length, newAbort: () => new AbortController(), now: () => clock.now(),
        getKey: () => 'sk', defaultModel: 'm', maxRunMs: MAX_RUN, deliverResult: () => ({ ok: true })
      });
      const press = (id, runId, state) => {
        driver.leases.set(id, { runId, startedAt: clock.now(), heartbeatAt: clock.now(), ac: new AbortController(), isOnce: false, manual: true, pausedAtStart: cronStore.deliveriesHeld(cronStore.getJob(store, id)) });
        driver.settleRun(id, runId, state, null);
        driver.leases.delete(id);   // handleCronRun's finally releases the press's lease
      };
      return { driver, clock, fired, press, job: id => cronStore.getJob(store, id), edit: change => { store = change(store); } };
    };
    const HOUR = 60 * MIN;
    const once = (id) => cronStore.makeJob({ id, prompt: 'p', schedule: cron.parseSchedule('in 2h', T0) }, { id, now: T0 });

    // (a) a one-shot still waiting for its time: the press runs, and the one-shot is still armed for its own time
    {
      const r = rig([once('wait')]);
      const dueAt = r.job('wait').nextRunAt;
      r.clock.advance(10 * MIN);
      r.press('wait', 'press-1', { reason: 'done', buf: 'pressed by hand' });
      const j = r.job('wait');
      A.eq([j.enabled, j.nextRunAt, j.state], [true, dueAt, 'scheduled'], 'RUN NOW leaves a waiting one-shot armed for its own time');
      A.eq([j.lastStatus, j.lastRunId], ['ok', 'press-1'], 'and the press is on its record as a real run');
      A.eq([j.lastRunAt, j.lastPressAt], [null, iso(T0 + 10 * MIN)], 'recorded as a press: lastRunAt stays the mark of the one-shot\'s own fire');
      A.eq((j.repeat && j.repeat.completed) || 0, 0, 'the press counted no completed run');
      r.clock.set(Date.parse(dueAt));
      r.driver.applyTick(r.clock.now());
      A.eq(r.fired, ['wait'], 'the one-shot still fires at the time it was scheduled for');
    }

    // (b) the same press failing with a retryable error: no retry ladder rides the one-shot's schedule, it stays armed
    {
      const r = rig([once('blip')]);
      const dueAt = r.job('blip').nextRunAt;
      r.press('blip', 'press-2', { reason: 'error', errMsg: 'provider unreachable', transient: true });
      const j = r.job('blip');
      A.eq([j.enabled, j.nextRunAt, j.retryCount || 0], [true, dueAt, 0], 'a failed press takes no automatic retry on a one-shot and moves its time nowhere');
      A.eq(j.lastStatus, 'error', 'the failure is on the record');
    }

    // (c) a one-shot that already finished: a press re-runs it and leaves it finished
    {
      const done = Object.assign(once('done'), { enabled: false, nextRunAt: null, state: 'completed', lastRunAt: iso(T0 - HOUR), repeat: { times: null, completed: 1 } });
      const r = rig([done]);
      r.press('done', 'press-3', { reason: 'done', buf: 'again' });
      const j = r.job('done');
      A.eq([j.enabled, j.nextRunAt, j.state, j.repeat.completed], [false, null, 'completed', 1], 'a press on a finished one-shot leaves it finished and counts nothing');
    }

    // (d) the one-shot's OWN fire is unchanged: it completes and switches off
    {
      const r = rig([once('own')]);
      r.clock.set(Date.parse(r.job('own').nextRunAt));
      r.driver.applyTick(r.clock.now());
      r.driver.settleRun('own', r.driver.leases.get('own').runId, { reason: 'done', buf: 'scheduled' }, null);
      const j = r.job('own');
      A.eq([j.enabled, j.nextRunAt, j.state], [false, null, 'completed'], 'the scheduled fire still completes a one-shot');
    }

    // (e) a repeat limit counts scheduled fires only: a press never uses one up; (f) an uncounted recurring routine keeps its retry
    {
      const limited = Object.assign(cronStore.makeJob({ id: 'rep', prompt: 'p', schedule: cron.parseSchedule('every 1h', T0) }, { id: 'rep', now: T0 }), { repeat: { times: 2, completed: 1 } });
      const plain = cronStore.makeJob({ id: 'plain', prompt: 'p', schedule: cron.parseSchedule('every 1h', T0) }, { id: 'plain', now: T0 });
      const r = rig([limited, plain]);
      r.press('rep', 'press-4', { reason: 'done', buf: 'by hand' });
      A.eq([r.job('rep').repeat.completed, r.job('rep').enabled], [1, true], 'RUN NOW does not count toward a repeat limit');
      r.press('rep', 'press-5', { reason: 'error', errMsg: 'provider unreachable', transient: true });
      A.eq([r.job('rep').retryCount || 0, r.job('rep').repeat.completed, r.job('rep').enabled], [0, 1, true], 'nor does a failed press start a retry that would');
      r.clock.set(Date.parse(r.job('rep').nextRunAt));
      r.driver.applyTick(r.clock.now());
      r.driver.settleRun('rep', r.driver.leases.get('rep').runId, { reason: 'done', buf: 'scheduled' }, null);
      A.eq([r.job('rep').repeat.completed, r.job('rep').enabled], [2, false], 'the scheduled fire still counts, and the limit still ends the routine');
      r.press('plain', 'press-6', { reason: 'error', errMsg: 'provider unreachable', transient: true });
      A.eq(r.job('plain').retryCount, 1, 'a press on an ordinary recurring routine keeps its automatic retry, as before');
    }

    // (h) THE PRESS THAT IS THE ONE-SHOT'S OWN RUN (review round 1): its time came while scheduling was stopped, and the Commander
    // pressed RUN NOW to get it done. Left armed, it ran its work a second time the moment scheduling resumed.
    {
      const r = rig([once('due'), once('duefail')]);
      r.clock.advance(2 * HOUR + 5 * MIN);            // five minutes past its time, and no tick has run (E-STOP, the unattended hold)
      r.press('due', 'press-h1', { reason: 'done', buf: 'pressed after its time' });
      const j = r.job('due');
      A.eq([j.enabled, j.nextRunAt, j.state, j.repeat.completed, j.lastPressAt], [false, null, 'completed', 1, undefined], 'a press on a one-shot whose time has come IS its run: it finishes like its own fire');
      A.ok(j.lastRunAt != null, 'with the run recorded as its run');
      r.press('duefail', 'press-h2', { reason: 'error', errMsg: 'provider unreachable', transient: true });
      const f = r.job('duefail');
      A.eq([f.enabled, f.retryCount, f.lastRunAt], [true, 1, null], 'and one that fails that way takes the one-shot\'s own retry');
      r.driver.applyTick(r.clock.now());
      A.eq(r.fired.indexOf('due'), -1, 'the finished one never fires again when scheduling resumes');
    }

    // (i) a press while a one-shot waits between retries is that occurrence too: it keeps the occurrence's scope instead of wiping it
    {
      const base = once('retrying');
      const mid = Object.assign({}, base, { retryCount: 1, retryAnchorAt: base.nextRunAt, occurrenceScope: 'scope-own-1', nextRunAt: new Date(T0 + 2 * HOUR + 90000).toISOString() });
      const r = rig([mid, Object.assign({}, mid, { id: 'retryok' })]);
      r.clock.advance(2 * HOUR + 30000);              // inside the 90 s backoff
      r.press('retrying', 'press-i1', { reason: 'error', errMsg: 'provider unreachable', transient: true });
      const j = r.job('retrying');
      A.eq([j.retryCount, j.occurrenceScope, j.retryAnchorAt, j.enabled], [2, 'scope-own-1', base.nextRunAt, true], 'a failed press between retries is the next attempt of the same occurrence: count up, scope and anchor kept');
      r.press('retryok', 'press-i2', { reason: 'done', buf: 'done by hand' });
      A.eq([r.job('retryok').enabled, r.job('retryok').state], [false, 'completed'], 'and a press that succeeds finishes the one-shot, so the pending retry never runs it again');
    }

    // (j) a failed press on a repeat-limited interval routine leaves its next time, and a retry it was between, where they were
    {
      const mk = (id) => cronStore.makeJob({ id, prompt: 'p', schedule: cron.parseSchedule('every 1h', T0), repeat: { times: 3 } }, { id, now: T0 });
      const r = rig([mk('lim'), Object.assign({}, mk('limretry'), { retryCount: 1, retryAnchorAt: new Date(T0 + HOUR).toISOString(), occurrenceScope: 'scope-lim-1', nextRunAt: new Date(T0 + 50 * MIN + 90000).toISOString() })]);
      const dueAt = r.job('lim').nextRunAt;
      r.clock.advance(50 * MIN);                      // ten minutes before its time
      r.press('lim', 'press-j1', { reason: 'error', errMsg: 'provider unreachable', transient: true });
      A.eq([r.job('lim').nextRunAt, r.job('lim').retryCount, r.job('lim').repeat.completed], [dueAt, 0, 0], 'a failed press ten minutes early leaves the routine due at its own time (it was moved to fifty minutes past the press)');
      r.press('limretry', 'press-j2', { reason: 'error', errMsg: 'provider unreachable', transient: true });
      const k = r.job('limretry');
      A.eq([k.retryCount, k.occurrenceScope, k.retryAnchorAt, k.nextRunAt], [1, 'scope-lim-1', new Date(T0 + HOUR).toISOString(), new Date(T0 + 50 * MIN + 90000).toISOString()], 'and a routine between retries keeps its retry exactly as it was');
    }

    // (k) OWED IS JUDGED AT THE PRESS: pressed five minutes before its time, the run ends a minute after it. The press was an extra
    // run, so the one-shot is still owed its own fire, however the press ended. Judged at the end, a press that was stopped (STOP,
    // the page closing, a quit) or failed across that instant finished the one-shot for good without its fire ever running.
    {
      for (const [how, state] of [['stopped', { reason: 'cancelled' }], ['failed', { reason: 'error', errMsg: 'bad request' }], ['done', { reason: 'done', buf: 'pressed early' }]]) {
        const r = rig([once('span')]);
        const dueAt = r.job('span').nextRunAt;
        r.clock.advance(2 * HOUR - 5 * MIN);
        r.driver.leases.set('span', { runId: 'press-k', startedAt: r.clock.now(), heartbeatAt: r.clock.now(), ac: new AbortController(), isOnce: false, manual: true, pausedAtStart: false });
        r.clock.advance(6 * MIN);                       // its time passes while the press runs
        A.eq(r.driver.applyTick(r.clock.now()).fired, 0, 'the press\'s lease holds the scheduled fire back (' + how + ')');
        r.driver.settleRun('span', 'press-k', state, null);
        r.driver.leases.delete('span');
        const j = r.job('span');
        A.eq([j.enabled, j.nextRunAt, j.lastRunAt], [true, dueAt, null], 'a press made before its time that ends after it (' + how + ') leaves the one-shot owed its own fire');
        r.driver.applyTick(r.clock.now());
        A.eq(r.fired.filter(id => id === 'span').length, 1, 'which then runs on the next tick');
      }
    }

    /* (l) RUN NOW IS JUDGED BY THE ONE-SHOT'S OWN DATE (0.17 review A6). It was read off nextRunAt, which is not always that date: a
       one-shot moved while it was paused keeps the old one (resume re-anchors it), so once that had passed, a press counted as the run
       and the new date never ran. The other way round, a one-shot moved to an earlier date, or held past its own, ran a second time. */
    {
      const DAY = 24 * HOUR, WEEK = 7 * DAY;
      const move = (id, at) => jobs => cronStore.updateJob(jobs, id, { schedule: { kind: 'once', runAt: at, display: 'once at ' + iso(at) } }, { now: at });
      const pause = id => jobs => cronStore.pauseJob(jobs, id);
      const resume = (r, id) => jobs => cronStore.resumeJob(jobs, id, { now: r.clock.now() });
      const ran = (r, id) => r.fired.filter(x => x === id).length;
      const settle = (r, id) => { r.driver.applyTick(r.clock.now()); if (r.driver.leases.get(id)) r.driver.settleRun(id, r.driver.leases.get(id).runId, { reason: 'done', buf: 'on its date' }, null); };
      // the one-shot runs once on `at`, not before, and is finished after it
      const runsOn = (r, id, at, what) => {
        r.clock.set(at - MIN); settle(r, id);
        const early = ran(r, id);
        r.clock.set(at + MIN); settle(r, id); r.clock.advance(HOUR); settle(r, id);
        A.eq([early, ran(r, id), r.job(id).state], [0, 1, 'completed'], what);
      };

      for (const [how, state] of [['done', { reason: 'done', buf: 'by hand' }], ['failed', { reason: 'error', errMsg: 'provider unreachable', transient: true }], ['stopped', { reason: 'cancelled' }]]) {
        const r = rig([once('later')]), next = T0 + WEEK;
        r.edit(pause('later')); r.edit(move('later', next));
        r.clock.advance(3 * HOUR);                      // its OLD date has passed
        r.press('later', 'press-l1', state); r.press('later', 'press-l2', state);
        const j = r.job('later');
        A.eq([j.enabled, j.state, j.lastRunAt, j.lastPressAt], [false, 'paused', null, iso(T0 + 3 * HOUR)], 'paused, moved to next week, then pressed twice (' + how + '): two extra runs, and it still waits for next week');
        r.edit(resume(r, 'later'));
        A.eq([r.job('later').enabled, r.job('later').nextRunAt], [true, iso(next)], 'ENABLE puts it on its new date (' + how + ')');
        runsOn(r, 'later', next, 'where it runs once (' + how + ')');
      }
      {
        const r = rig([once('later')]), next = T0 + WEEK;
        r.edit(move('later', next)); r.edit(pause('later'));
        r.clock.advance(3 * HOUR);
        r.press('later', 'press-l3', { reason: 'done', buf: 'by hand' });
        r.edit(resume(r, 'later'));
        runsOn(r, 'later', next, 'moved, then paused, then pressed: it runs once on its new date');
      }
      {
        // finished, then given a new date (that leaves it paused, with no nextRunAt at all)
        const r = rig([Object.assign(once('again'), { enabled: false, nextRunAt: null, state: 'completed', lastRunAt: iso(T0 - HOUR) })]), next = T0 + WEEK;
        r.edit(move('again', next));
        r.press('again', 'press-l4', { reason: 'done', buf: 'by hand' });
        r.edit(resume(r, 'again'));
        runsOn(r, 'again', next, 'a finished one-shot given a new date, then pressed: it runs once on that date');
      }
      {
        // the other way round: paused, and moved to an EARLIER date that then passes. The press is its run, so ENABLE has nothing left to run
        const far = once('sooner'); far.schedule = { kind: 'once', runAt: T0 + WEEK, display: 'x' }; far.nextRunAt = iso(T0 + WEEK);
        const r = rig([far]);
        r.edit(pause('sooner')); r.edit(move('sooner', T0 + 10 * MIN));
        r.clock.advance(HOUR);
        r.press('sooner', 'press-l5', { reason: 'done', buf: 'by hand' });
        A.eq([r.job('sooner').state, r.job('sooner').lastRunAt], ['completed', iso(T0 + HOUR)], 'moved to a date that has passed since: the press is its run');
        r.edit(resume(r, 'sooner')); r.clock.set(T0 + WEEK + MIN); settle(r, 'sooner');
        A.eq(ran(r, 'sooner'), 0, 'and it never runs a second time');
      }
      {
        const r = rig([once('now')]);
        r.edit(move('now', T0 - 30000));                // half a minute ago (the route takes up to a minute)
        r.press('now', 'press-l6', { reason: 'done', buf: 'by hand' }); r.press('now', 'press-l7', { reason: 'done', buf: 'again' });
        settle(r, 'now');
        A.eq([r.job('now').state, r.job('now').lastRunId, ran(r, 'now')], ['completed', 'press-l7', 0], 'moved into the past and pressed twice before a tick: the first press is its run, the second an extra one, and no tick adds a third');
      }
      {
        // its time came while unattended work was held: it is looked at again later than its date
        const r = rig([once('held')]);
        r.clock.advance(2 * HOUR + MIN);
        r.edit(jobs => cronStore.releaseHeldOnce(jobs, 'held', { retryAt: r.clock.now() + 15 * MIN, now: r.clock.now() }));
        r.clock.advance(5 * MIN);
        r.press('held', 'press-l8', { reason: 'done', buf: 'by hand' });
        r.clock.advance(HOUR); settle(r, 'held');
        A.eq([r.job('held').state, ran(r, 'held')], ['completed', 0], 'a one-shot held past its date and then pressed ran once, by hand: the later look finds nothing to run');
      }
      {
        // between retries, then moved: the old date's retries end with it
        const base = once('retry'), next = T0 + WEEK;
        const r = rig([Object.assign({}, base, { retryCount: 1, retryAnchorAt: base.nextRunAt, occurrenceScope: 'scope-l', nextRunAt: iso(T0 + 2 * HOUR + 90000) })]);
        r.clock.advance(2 * HOUR + 30000);
        r.edit(move('retry', next));
        A.eq([r.job('retry').retryCount, r.job('retry').nextRunAt], [0, iso(next)], 'a one-shot moved between retries starts its new date with all its retries');
        r.press('retry', 'press-l9', { reason: 'done', buf: 'by hand' });
        runsOn(r, 'retry', next, 'and a press before that date does not use it up');
      }
      {
        // the same record as an older version stored it: the count of the old date's retries still on it
        const r = rig([Object.assign(once('stored'), { retryCount: 2 })]), at = Date.parse(r.job('stored').nextRunAt);
        r.press('stored', 'press-l10', { reason: 'done', buf: 'by hand' });
        runsOn(r, 'stored', at, 'nor on a record moved that way before this rule');
      }
      {
        // asked for sooner (routine.manage run_now): that fire is its run, and a press before the tick takes its place
        const r = rig([once('asked')]);
        r.edit(jobs => cronStore.triggerJob(jobs, 'asked', { now: r.clock.now() }));
        r.press('asked', 'press-l11', { reason: 'done', buf: 'by hand' });
        settle(r, 'asked'); r.clock.advance(3 * HOUR); settle(r, 'asked');
        A.eq([r.job('asked').state, ran(r, 'asked')], ['completed', 0], 'a press on a one-shot already asked to run now is that run, not one more');
      }
      {
        // the same, but that fire failed and waits to try again: the press is its next attempt, although its date is still ahead
        const r = rig([once('again')]);
        r.edit(jobs => cronStore.triggerJob(jobs, 'again', { now: r.clock.now() }));
        r.driver.applyTick(r.clock.now());
        r.driver.settleRun('again', r.driver.leases.get('again').runId, { reason: 'error', errMsg: 'provider unreachable', transient: true }, null); r.driver.leases.delete('again');
        A.eq([r.job('again').retryCount, r.job('again').nextRunAt], [1, iso(T0 + 90000)], 'asked to run now, it failed and waits to try again');
        r.clock.advance(30000);
        r.press('again', 'press-l13', { reason: 'done', buf: 'by hand' });
        r.clock.advance(3 * HOUR); r.driver.applyTick(r.clock.now());
        A.eq([r.job('again').state, ran(r, 'again')], ['completed', 1], 'a press between its retries ends it: no retry and no second run on its date');
      }
      {
        // moved while the press that was its run is still going: the new date stands
        const r = rig([once('mid')]), next = T0 + WEEK;
        r.clock.advance(2 * HOUR + MIN);
        r.driver.leases.set('mid', { runId: 'press-l12', startedAt: r.clock.now(), heartbeatAt: r.clock.now(), ac: new AbortController(), isOnce: false, manual: true, pausedAtStart: false });
        r.clock.advance(MIN); r.edit(move('mid', next));
        r.driver.settleRun('mid', 'press-l12', { reason: 'done', buf: 'by hand' }, null); r.driver.leases.delete('mid');
        runsOn(r, 'mid', next, 'a one-shot moved while its press runs still runs on the new date');
      }
    }

    // (g) both RUN NOW leases say the fire was pressed by hand, and the settlement hands that on
    {
      const { readSidecarSource } = require('./helpers/source');
      const block = (() => { const s = readSidecarSource(); const a = s.search(/async function handleCronRun\(/); return s.slice(a, a + s.slice(a).search(/\/\* POST \/api\/checkpoint\/restore/)); })();
      A.eq((block.match(/cronDriver\.leases\.set\(job\.id, \{[^\n]*manual: true/g) || []).length, 2, 'both RUN NOW leases (the command routine and the model run) carry manual: true');
      A.ok(/manual: lease\.manual === true/.test(realFs.readFileSync(path.resolve(__dirname, '..', 'sidecar', 'cron-driver.js'), 'utf8')), 'the driver hands the lease\'s manual mark to markRun');
      A.ok(/manualAt: lease\.manual === true \? lease\.startedAt : undefined/.test(realFs.readFileSync(path.resolve(__dirname, '..', 'sidecar', 'cron-driver.js'), 'utf8')), 'with the instant of the press');
      A.eq((block.match(/cronDriver\.leases\.set\(job\.id, \{[^\n]*startedAt:[^\n]*manual: true|cronDriver\.leases\.set\(job\.id, \{[^\n]*manual: true[^\n]*startedAt:/g) || []).length, 2, 'and both press leases carry startedAt');
    }
  }

  /* ---- 4d. RUN NOW ON A ONE-OFF, CUT OFF BY A CRASH, ON AN OUTSIDE AGENT (0.17 review): was the cut run the one-off's own? Its own date
     decides (schedule.runAt), as when a run ends: nextRunAt alone started a held or blocked one-off again by itself, and closed one that
     had been given a new date, which then never ran. */
  {
    const T = Date.parse('2026-12-21T10:00:00Z'), M = 60e3, H = 60 * M, D = 24 * H;
    const once = at => ({ kind: 'once', runAt: at, display: 'once' });
    const make = (at, made) => cronStore.createJob([], { id: 'j', agentId: 'agent', prompt: 'p', schedule: once(at), enabled: true }, { id: 'j', now: made });
    const moved = (j, at) => cronStore.updateJob(j, 'j', { schedule: once(at) }, { now: T });
    const failed = (j, at) => cronStore.markRun(j, 'j', { runId: 'r0', status: 'error', transient: true, error: 'net' }, { now: at });
    const cases = [   // what happened, the jobs before the press or the fire, when that run started, was it the one-off's own run?
      ['paused, moved to next week, pressed', () => moved(cronStore.pauseJob(make(T - 2 * D, T - 3 * D), 'j'), T + 7 * D), T + M, false],
      ['finished, given a new date, pressed', () => moved(cronStore.markRun(make(T - 2 * D, T - 3 * D), 'j', { runId: 'r0', status: 'ok' }, { now: T - 2 * D + M }), T + 7 * D), T + M, false],
      ['held past its date, pressed', () => cronStore.releaseHeldOnce(cronStore.claimOnceFire(make(T, T - D), 'j', { now: T }), 'j', { retryAt: T + 15 * M }), T + 5 * M, true],
      ['blocked at its date, pressed', () => cronStore.markBlockedConfig(make(T, T - D), 'j', { fingerprint: 'f', reason: 'x', retryAt: T + 2 * M }, { now: T + M }), T + 80e3, true],
      ['its own scheduled run', () => cronStore.noteOutsideStart(cronStore.claimOnceFire(make(T, T - D), 'j', { now: T }), 'j', 'r'), T + 1e3, true],
      ['set for next week, pressed', () => make(T + 7 * D, T - D), T, false],
      ['set for next week, asked for now', () => cronStore.claimOnceFire(cronStore.triggerJob(make(T + 7 * D, T - D), 'j', { now: T }), 'j', { now: T + 1e3 }), T + 2e3, true],
      ['between two tries, pressed', () => failed(cronStore.claimOnceFire(make(T, T - D), 'j', { now: T }), T + 1e3), T + 2e3, true],
      // two of the station's own: tries spent on the old date do not follow a one-off to its new one, and an old save may hold the date as text
      ['tries spent, then moved to next week, pressed', () => moved(failed(cronStore.claimOnceFire(make(T, T - D), 'j', { now: T }), T + 1e3), T + 7 * D), T + M, false],
      ['a date saved as text, held past it, pressed', () => cronStore.releaseHeldOnce(make(T, T - D), 'j', { retryAt: T + 15 * M }).map(j => Object.assign({}, j, { schedule: once(new Date(T).toISOString()) })), T + 5 * M, true],
      ['a date saved as text, next week, pressed', () => make(T + 7 * D, T - D).map(j => Object.assign({}, j, { schedule: once(new Date(T + 7 * D).toISOString()) })), T, false]
    ];
    const fires = (j, at) => (cron.planTick(j, at, {}).fire || []).length;
    for (const [what, before, startedAt, own] of cases) {
      const cut = cronStore.markInterrupted(before(), 'j', { runId: 'r', startedAt, closed: true, error: 'cut' });
      if (own) {
        const job = cronStore.getJob(cut, 'j');
        A.eq([job.lastRunId, job.enabled, fires(cut, T + H), fires(cut, T + 8 * D)], ['r', false, 0, 0], what + ': that was its run, and it never starts again by itself');
      } else {
        const on = cronStore.getJob(cut, 'j').enabled ? cut : cronStore.resumeJob(cut, 'j', { now: T + H });   // a paused or finished one is switched on by the person
        A.eq([cronStore.getJob(cut, 'j').lastRunAt, fires(cut, T + H), fires(on, T + 6 * D), fires(on, T + 7 * D + M)], [null, 0, 0, 1], what + ': an extra run, and its own date still stands');
      }
    }
  }

  /* ---- 4e. the same press when the run ENDS: an old save may hold the one-off's date as text (0.17 review) */
  {
    const T = Date.parse('2026-12-21T10:00:00Z'), M = 60e3, H = 60 * M, D = 24 * H;
    const saved = (at, asText) => cronStore.createJob([], { id: 'j', agentId: 'agent', prompt: 'p', schedule: { kind: 'once', runAt: at, display: 'once' }, enabled: true }, { id: 'j', now: T - D })
      .map(j => asText ? Object.assign({}, j, { schedule: Object.assign({}, j.schedule, { runAt: new Date(at).toISOString() }) }) : j);
    const fires = (j, at) => (cron.planTick(j, at, {}).fire || []).length;
    for (const asText of [false, true]) {
      for (const [how, end] of [['it worked', { status: 'ok' }], ['it could not start for now', { status: 'error', transient: true, failureCode: 'managed_credit_pending', error: 'wait' }]]) {
        const press = at => cronStore.markRun(saved(at, asText), 'j', Object.assign({ runId: 'r', manual: true, manualAt: T }, end), { now: T + M });
        const what = 'a date saved as ' + (asText ? 'text' : 'a number') + ', RUN NOW, ' + how + ': ', early = press(T + 7 * D), due = press(T - M);
        A.eq([cronStore.getJob(early, 'j').enabled, fires(early, T + H), fires(early, T + 7 * D + M)], [true, 0, 1], what + 'next week\'s run still stands, and nothing runs before it');
        A.eq(cronStore.getJob(due, 'j').enabled, end.status !== 'ok', what + 'one already due was that run');
        const paused = cronStore.markRun(cronStore.pauseJob(saved(T + 7 * D, asText), 'j'), 'j', Object.assign({ runId: 'r', manual: true, manualAt: T }, end), { now: T + M });
        const on = cronStore.resumeJob(paused, 'j', { now: T + 2 * M });
        A.eq([cronStore.getJob(on, 'j').nextRunAt, fires(on, T + H), fires(on, T + 7 * D + M)], [new Date(T + 7 * D).toISOString(), 0, 1], what + 'paused before and switched on after, it runs on its own date');
      }
    }
  }

  /* ---- 4f. A ONE-OFF MOVED TO A NEW TIME WHILE IT RUNS (0.17 hold): the station answered "rescheduled", then the run that was going
     finished the one-off and wiped the new time. The run is settled, and the new time still stands. Through the real driver. */
  {
    const T = Date.parse('2026-12-21T10:00:00Z'), M = 60e3, H = 60 * M;
    const once = at => ({ kind: 'once', runAt: at, display: 'once' });
    const { makeCronDriver } = require('../sidecar/cron-driver.js');
    const ends = [['it worked', {}, 'ok'], ['it failed', { reason: 'error', error: 'net', transient: true }, 'error'], ['someone stopped it', { reason: 'cancelled' }, 'stopped']];
    for (const [how, end, status] of ends) {
      for (const [what, first, change, again] of [
        ['a one-off moved to later', once(T), { schedule: once(T + 2 * H) }, true],
        ['a daily job made a one-off', { kind: 'interval', minutes: 1440, display: 'every 1d' }, { schedule: once(T + 2 * H) }, true],
        ['a one-off given the time it had', once(T), { schedule: once(T) }, false],
        ['a one-off with only its name changed', once(T), { name: 'renamed' }, false]
      ]) {
        let clock = T, n = 0, jobs = cronStore.createJob([], { id: 'j', agentId: 'agent', prompt: 'p', schedule: first, enabled: true }, { id: 'j', now: T - H });
        jobs = jobs.map(j => Object.assign({}, j, { nextRunAt: new Date(T).toISOString() }));
        const runs = [];
        const d = makeCronDriver({ getJobs: () => jobs, setJobs: v => { jobs = v; }, now: () => clock, newId: () => 'r' + (++n), newAbort: () => new AbortController(), emit: () => {}, getKey: () => 'k', defaultModel: 'm', maxRunMs: H,
          runOnce: o => new Promise(done => runs.push(e => { if (e.error) o.emit('agent.run.error', { runId: o.runId, message: e.error, transient: e.transient }); o.emit('agent.run.end', Object.assign({ runId: o.runId, reason: 'done' }, e)); done(); })) });
        clock = T + 1e3; d.applyTick(clock); await new Promise(r => setTimeout(r, 5));
        const name = how + ', ' + what + ': ';
        A.eq(runs.length, 1, name + 'its run is going');
        jobs = cronStore.updateJob(jobs, 'j', change, { now: clock });
        clock = T + 5 * M; runs[0](end); await new Promise(r => setTimeout(r, 10));
        const job = cronStore.getJob(jobs, 'j'), fires = at => (cron.planTick(jobs, at, {}).fire || []).length;
        A.eq([job.lastRunId, job.lastStatus], ['r1', status], name + 'the run is on record');
        if (again) A.eq([job.enabled, job.state, job.nextRunAt, fires(T + H), fires(T + 2 * H + M)], [true, 'scheduled', new Date(T + 2 * H).toISOString(), 0, 1], name + 'the new time still stands, once, and nothing runs before it');
        else if (status === 'ok') A.eq([job.enabled, job.state, job.nextRunAt], [false, 'completed', null], name + 'that was its run');
      }
    }
  }

  // tidy up (best-effort).
  try { for (const f of cleanup) { try { realFs.unlinkSync(f); } catch (_) {} } realFs.rmdirSync(tmpRoot, { recursive: true }); } catch (_) {}

  A.report('cron.oneshot');
})();
