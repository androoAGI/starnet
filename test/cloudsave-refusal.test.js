/* node test/cloudsave-refusal.test.js — EL-11 FIX 1 escape test ("the worst lie class").

   The sidecar answers REFUSED writes as HTTP 200 { ok:false, ... } (degraded workspace / stale stamp /
   unreadable prior). Before the fix, cloudsave.js flush() checked only Response.ok, so a refused write
   stamped lastPushOkAt and the save-dot claimed a healthy backup over a write that never landed —
   permanent silent divergence. This locks the truth: a 200 { ok:false } body is a FAILED push, and
   degraded:true latches its own persistent, renderable state.

   Runs cloudsave.js in Node with a stubbed fetch (it requires cloudsavecore.js itself). A.report()
   process.exit()s, so backoff timers armed by the failure path never hang the run. */
'use strict';
const A = require('./_assert.js');

// stub fetch BEFORE requiring cloudsave.js — flush() calls the global.
const responses = [];
global.fetch = () => {
  const r = responses.shift() || { status: 200, body: { ok: true } };
  return Promise.resolve({
    ok: r.status >= 200 && r.status < 300,
    status: r.status,
    json: () => Promise.resolve(r.body)
  });
};

const CloudSave = require('../frontend/app/cloudsave.js');
const doc = (updatedAt) => ({ schema: 'starnet.save', version: 3, updatedAt, agent: { id: 'agent', name: 'NOVA' } });

(async () => {
  // An HTTP 200 is only transport success. An absent/malformed acknowledgement proves no save.
  for (const body of [null, {}, { error: 'disk full' }, { ok: 'yes' }]) {
    responses.push({ status: 200, body });
    CloudSave.push(doc(1));
    A.eq(await CloudSave.flush({ force: true }), false, 'unproven acknowledgement stays pending');
    A.eq(CloudSave.health().lastPushOkAt, 0, 'unproven acknowledgement never claims durability');
  }
  // ---- 1. degraded refusal: HTTP 200 { ok:false, degraded:true } must NOT stamp health OK ----
  responses.push({ status: 200, body: { ok: false, error: 'workspace written by newer StarNet', degraded: true } });
  CloudSave.push(doc(10));
  const landed1 = await CloudSave.flush({ force: true });
  A.eq(landed1, false, 'a 200 { ok:false, degraded:true } body is a FAILED push, not a success');
  let h = CloudSave.health();
  A.ok(h.consecutiveFailures >= 1, 'the refusal is recorded as a push failure');
  A.eq(h.lastPushOkAt, 0, 'lastPushOkAt is NOT stamped on a refused write (the old lie)');
  A.eq(h.degraded, true, 'degraded:true gets its OWN persistent state the save-dot can render');

  // ---- 2. a non-degraded refusal (stale stamp) also fails, and clears the degraded verdict ----
  responses.push({ status: 200, body: { ok: false, stale: true, updatedAt: 999 } });
  CloudSave.push(doc(20));
  const landed2 = await CloudSave.flush({ force: true });
  A.eq(landed2, false, 'a 200 { ok:false, stale:true } body is also a FAILED push');
  h = CloudSave.health();
  A.ok(h.consecutiveFailures >= 2, 'the streak grows across refusals');
  A.eq(h.degraded, false, 'a parsed non-degraded answer re-proves the workspace is not degraded');

  // ---- 3. an ok:true body is a REAL success: health recovers, streak clears ----
  responses.push({ status: 200, body: { ok: true, updatedAt: 30 } });
  CloudSave.push(doc(30));
  const landed3 = await CloudSave.flush({ force: true });
  A.eq(landed3, true, 'a 200 { ok:true } body lands');
  h = CloudSave.health();
  A.eq(h.consecutiveFailures, 0, 'success clears the failure streak');
  A.ok(h.lastPushOkAt > 0, 'success stamps lastPushOkAt');
  A.eq(h.degraded, false, 'success proves the workspace accepts writes');

  // ---- 3b. GH #207: a save the station took only by packing it (it came in over the 16 MiB cap) says so in health, until a save lands without that help ----
  A.eq(h.stationPacked, null, 'an ordinary landed save needed no packing');
  responses.push({ status: 200, body: { ok: true, updatedAt: 31, revision: 31, stationPacked: { rows: 21600, sessions: 180, bytes: 264898 } } });
  CloudSave.push(doc(31));
  A.eq(await CloudSave.flush({ force: true }), true, 'the packed save landed');
  h = CloudSave.health();
  A.ok(h.stationPacked && h.stationPacked.rows === 21600, 'health names that the station had to pack it (the sweep reads this as save pressure)');
  responses.push({ status: 200, body: { ok: true, updatedAt: 32, revision: 32 } });
  CloudSave.push(doc(32));
  A.eq(await CloudSave.flush({ force: true }), true);
  A.eq(CloudSave.health().stationPacked, null, 'a save that lands without the station packing it clears it');
  A.eq(CloudSave.savePressure(), false, 'and with it the save pressure the sweep reads');
  A.eq(CloudSave.pressureOf({ stationPacked: { rows: 1, at: 1 } }), true, 'save pressure: the station packed the last save');
  A.eq(CloudSave.pressureOf({ cause: 'tooLarge', consecutiveFailures: 1 }), true, 'save pressure: the last save was refused as too large');
  A.eq(CloudSave.pressureOf({ cause: 'offline', consecutiveFailures: 4 }) || CloudSave.pressureOf({ cause: 'tooLarge', consecutiveFailures: 0 }) || CloudSave.pressureOf(null), false, 'any other state is no save pressure');
  // the too-large alert stationui's save light raises and settles (GH #207)
  const big = { cause: 'tooLarge', consecutiveFailures: 1, cacheFailed: false };
  const raised = CloudSave.tooLargeAlert(big, false);
  A.ok(raised && raised.raise === true && /NOT being saved/.test(raised.text) && /keeps your last saved state/.test(raised.text), 'a too-large refusal raises the alert, saying what the station file keeps');
  A.ok(/only in this window/.test(CloudSave.tooLargeAlert(Object.assign({}, big, { cacheFailed: true }), false).text), 'with the browser cache full too, it says the changes live only in this window');
  A.eq(CloudSave.tooLargeAlert(big, true), null, 'once up, a continuing streak raises nothing more');
  A.eq(CloudSave.tooLargeAlert(Object.assign({}, big, { degraded: true }), false) || CloudSave.tooLargeAlert(Object.assign({}, big, { conflict: {} }), false), null, 'a degraded or conflicted light speaks first: no too-large alert');
  A.eq(JSON.stringify(CloudSave.tooLargeAlert({ consecutiveFailures: 0, lastPushOkAt: 5 }, true)), JSON.stringify({ raise: false }), 'a save that lands settles it');
  A.eq(CloudSave.tooLargeAlert({ consecutiveFailures: 0, lastPushOkAt: 5 }, false), null, 'nothing to settle when it was never raised');

  // ---- 4. a non-JSON 200 cannot prove durable persistence ----
  responses.push({ status: 200, body: undefined });
  global.fetch = () => Promise.resolve({ ok: true, status: 200, json: () => Promise.reject(new Error('no body')) });
  CloudSave.push(doc(40));
  const landed4 = await CloudSave.flush({ force: true });
  A.eq(landed4, false, 'a non-JSON 200 retains the snapshot for a confirmed retry');

  // ---- 5. HTTP-level failure still fails (pre-existing behavior preserved) ----
  global.fetch = () => Promise.resolve({ ok: false, status: 400, json: () => Promise.resolve({ error: 'EPERM' }) });
  CloudSave.push(doc(50));
  const landed5 = await CloudSave.flush({ force: true });
  A.eq(landed5, false, 'a non-2xx status is still a failed push');
  A.ok(CloudSave.health().consecutiveFailures >= 1, 'the HTTP failure is recorded');

  // ---- 6. update drain must wait for an ordinary flush already in flight ----
  // pending is cleared while fetch runs. Treating that as "nothing pending" lets the installer advance before
  // the only attempted durable write has even settled, and a later rejection re-queues the newest save too late.
  let releaseFirst = null, fetchCalls = 0;
  global.fetch = () => {
    fetchCalls++;
    if (fetchCalls === 1) return new Promise(resolve => { releaseFirst = resolve; });
    return Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({ error: 'still unavailable' }) });
  };
  CloudSave.push(doc(60));
  const ordinaryFlush = CloudSave.flush({ force: true });
  let drainSettled = false;
  const updateDrain = CloudSave.flushForUpdate().then(value => { drainSettled = true; return value; });
  await Promise.resolve();
  A.eq(drainSettled, false, 'update drain waits for the already in-flight durable write');
  releaseFirst({ ok: false, status: 500, json: () => Promise.resolve({ error: 'first write failed' }) });
  await ordinaryFlush;
  const drained = await updateDrain;
  A.eq(drained.ok, false, 'a failed in-flight write cannot be reported safe for update installation');

  // ---- 7. update drain must include flushes that start while it is already waiting ----
  // A newer save can reach its debounce/explicit flush while the first request is still in flight. Snapshotting
  // activeFlushes only once lets the drain return after the older request and race the installer against the newer.
  let releaseOld = null, releaseNew = null, raceCalls = 0;
  // Clear the failed save re-queued by section 6 before constructing the two-request race.
  global.fetch = () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true }) });
  await CloudSave.flush({ force: true });
  global.fetch = () => {
    raceCalls++;
    return new Promise(resolve => { if (raceCalls === 1) releaseOld = resolve; else releaseNew = resolve; });
  };
  CloudSave.push(doc(70));
  const oldFlush = CloudSave.flush({ force: true });
  let raceDrainSettled = false;
  const raceDrain = CloudSave.flushForUpdate().then(value => { raceDrainSettled = true; return value; });
  CloudSave.push(doc(80));
  const newFlush = CloudSave.flush({ force: true });
  releaseOld({ ok: true, status: 200, json: () => Promise.resolve({ ok: true }) });
  await oldFlush;
  await new Promise(resolve => setImmediate(resolve));
  A.eq(raceDrainSettled, false, 'update drain waits for a newer flush that starts during the drain');
  releaseNew({ ok: true, status: 200, json: () => Promise.resolve({ ok: true }) });
  await newFlush;
  A.eq((await raceDrain).ok, true, 'update drain succeeds after every overlapping flush is durable');

  const reserve = step => CloudSave.push({ ...doc(90), workstreams: [{ id: 'a', goalLoop: { status: 'active', pendingStep: step } }] });
  let answer;
  global.fetch = () => new Promise(resolve => { answer = body => resolve({ ok: true, status: 200, json: async () => body }); });
  reserve('one');
  A.eq(await CloudSave.confirmGoalStep('b', 'one'), false, 'another conversation cannot claim the step');
  const missing = CloudSave.confirmGoalStep('a', 'one');
  answer({ ok: true });
  A.eq(await missing, false, 'a response without a station revision cannot launch a step');
  for (const body of [{ ok: 'false', revision: 12 }, { ok: true, revision: -1 }]) {
    reserve('invalid');
    const invalid = CloudSave.confirmGoalStep('a', 'invalid');
    answer(body);
    A.eq(await invalid, false, 'a malformed acknowledgement cannot authorize work or advance the saved revision');
  }
  reserve('two');
  const pending = CloudSave.confirmGoalStep('a', 'two');
  reserve('two'); // a later unrelated station edit carries the same pending marker
  answer({ ok: true, revision: 11 });
  A.eq(await pending, true, 'a confirmed step can launch while an unrelated save is still pending');
  const stale = CloudSave.confirmGoalStep('a', 'two');
  reserve('three');
  answer({ ok: true, revision: 12 });
  A.eq(await stale, false, 'a replaced goal cannot use a late acknowledgement');
  const refused = CloudSave.confirmGoalStep('a', 'three');
  answer({ ok: false });
  A.eq(await refused, false, 'a refused save never authorizes a new work step');
  A.report('cloudsave-refusal');
})().catch(e => { console.log('FAIL: unhandled — ' + (e && e.stack || e)); process.exit(1); });
