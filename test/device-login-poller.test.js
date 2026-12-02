/* node test/device-login-poller.test.js — the station's own device-code poller (sidecar/providers/device-login-poller.js),
   on a fake clock and fake timers (FIX_PLAN_0155 §1.6). Proves the rules the sign-in routes lean on:
     · it asks on the provider's interval, and a slow_down answer lengthens it
     · once the code resolves, `finish` runs exactly once — however many page polls race the poller
     · a page poll never adds a provider call inside the interval; past it, it brings the poller's ask forward
     · a code past its deadline ends "expired" and nothing asks again
     · a hard provider answer (denied) ends it with that answer
     · a newer begin() in the same group supersedes the pending code; a cancel ends it; a cancel during the
       exchange lets the exchange finish but finish() sees alive() === false (stores nothing)
     · a settled answer stays readable, then is pruned */
'use strict';
const A = require('./_assert.js');
const { makeDeviceLoginPoller } = require('../sidecar/providers/device-login-poller.js');

function rig() {
  let t = 1000000;
  const timers = new Map();
  let seq = 0;
  const P = makeDeviceLoginPoller({
    now: () => t,
    setTimer: (fn, ms) => { const id = ++seq; timers.set(id, { at: t + ms, fn }); return id; },
    clearTimer: id => { timers.delete(id); },
    keepMs: 60000
  });
  // advance the clock, firing due timers in order, letting promise chains settle between them
  async function advance(ms) {
    const end = t + ms;
    for (;;) {
      let next = null;
      for (const [id, tm] of timers) if (tm.at <= end && (!next || tm.at < next[1].at)) next = [id, tm];
      if (!next) break;
      t = next[1].at; timers.delete(next[0]); next[1].fn();
      await flush();
    }
    t = end;
    await flush();
  }
  return { P, advance, now: () => t, timers };
}
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function provider(script) {
  const calls = [];
  let finishes = 0;
  const api = {
    calls, get finishes() { return finishes; },
    pollOnce: async (intervalS) => { calls.push(intervalS); const s = script.length ? script.shift() : { pending: true }; if (s.throw) throw s.throw; return s; },
    finish: async (value, ctl) => { finishes++; await Promise.resolve(); return { http: 200, body: { status: ctl.alive() ? 'connected' : 'cancelled-in-flight', value } }; }
  };
  return api;
}

(async () => {
  /* ---------- interval + slow_down + one finish ---------- */
  {
    const { P, advance } = rig();
    const pv = provider([{ pending: true }, { pending: true, interval: 10 }, { pending: true }, { pending: false, value: 'TOKENS' }]);
    P.begin('k1', { group: 'g', intervalS: 5, expiresInS: 900, pollOnce: pv.pollOnce, finish: pv.finish });
    await advance(4999); A.eq(pv.calls.length, 0, 'nothing asks before the provider interval');
    await advance(1); A.eq(pv.calls.length, 1, 'the first ask lands at the interval');
    await advance(5000); A.eq(pv.calls.length, 2, 'the second ask one interval later');
    await advance(9999); A.eq(pv.calls.length, 2, 'slow_down: the interval grew to 10 s, so no ask at 5 s');
    await advance(1); A.eq(pv.calls.length, 3, 'slow_down: the next ask lands 10 s later');
    A.eq(pv.calls[2], 10, 'the lengthened interval is what the next ask carries');
    await advance(10000); A.eq(pv.calls.length, 4, 'the resolving ask');
    A.eq(pv.finishes, 1, 'finish ran once');
    const r = await P.read('k1');
    A.eq(r.body, { status: 'connected', value: 'TOKENS' }, 'a page that reads later gets the poller\'s answer');
    await advance(60000); A.eq(pv.calls.length, 4, 'nothing asks after the code settled');
    A.eq(P.active(), 0, 'no poller left running');
  }

  /* ---------- page polls racing the poller: one exchange ---------- */
  {
    const { P, advance } = rig();
    let release;
    const gate = new Promise(r => { release = r; });
    const calls = []; let finishes = 0;
    P.begin('k2', { group: 'g', intervalS: 5, expiresInS: 900,
      pollOnce: async () => { calls.push(1); await gate; return { pending: false, value: 'T' }; },
      finish: async () => { finishes++; return { http: 200, body: { status: 'connected' } }; } });
    await advance(5000);   // the station's own ask is now in flight (held by the gate)
    const reads = [P.read('k2'), P.read('k2'), P.read('k2'), P.read('k2'), P.read('k2')];
    release();
    const out = await Promise.all(reads);
    A.eq(calls.length, 1, 'five page polls during the station\'s ask add no provider call');
    A.eq(finishes, 1, 'exactly one exchange');
    A.ok(out.every(r => r.body.status === 'connected'), 'every racing page poll reads connected');
  }

  /* ---------- a page poll inside the interval adds nothing; past it, it asks (once) ---------- */
  {
    const { P, advance } = rig();
    const pv = provider([{ pending: true }, { pending: true }, { pending: true }]);
    P.begin('k3', { group: 'g', intervalS: 5, expiresInS: 900, pollOnce: pv.pollOnce, finish: pv.finish });
    const first = await P.read('k3');
    A.eq(pv.calls.length, 1, 'the first page poll asks at once (nothing asked yet), as the page\'s poll always did');
    A.eq(first.body.status, 'pending', 'and reads pending');
    await P.read('k3'); await P.read('k3');
    A.eq(pv.calls.length, 1, 'page polls inside the interval add no ask');
    await advance(5000);
    A.eq(pv.calls.length, 2, 'the station\'s timer asks one interval after the last ask');
    await advance(2000); await P.read('k3');
    A.eq(pv.calls.length, 2, 'a page poll 2 s after an ask adds nothing');
    await advance(3000);
    A.eq(pv.calls.length, 3, 'the timer keeps the cadence');
  }

  /* ---------- deadline ---------- */
  {
    const { P, advance } = rig();
    const pv = provider([]);
    P.begin('k4', { group: 'g', intervalS: 1, expiresInS: 3, pollOnce: pv.pollOnce, finish: pv.finish });
    await advance(10000);
    const r = await P.read('k4');
    A.eq(r.body.code, 'expired_token', 'a code past its deadline ends expired');
    A.ok(pv.calls.length <= 3, 'it asked at most once per second of its life (' + pv.calls.length + ')');
    const n = pv.calls.length; await advance(10000);
    A.eq(pv.calls.length, n, 'nothing asks after the deadline');
    A.eq(pv.finishes, 0, 'an expired code is never exchanged');
  }

  /* ---------- denied ---------- */
  {
    const { P, advance } = rig();
    const denied = Object.assign(new Error('Sign-in was denied.'), { code: 'access_denied' });
    const pv = provider([{ pending: true }, { throw: denied }]);
    P.begin('k5', { group: 'g', intervalS: 1, expiresInS: 900, pollOnce: pv.pollOnce, finish: pv.finish,
      fail: e => ({ http: 502, body: { status: 'error', code: e.code, error: e.message } }) });
    await advance(2000);
    const r = await P.read('k5');
    A.eq([r.http, r.body.status, r.body.code], [502, 'error', 'access_denied'], 'a denied code ends with the provider\'s own answer');
    await advance(5000); A.eq(pv.calls.length, 2, 'nothing asks after a denial');
  }

  /* ---------- supersede + cancel ---------- */
  {
    const { P, advance } = rig();
    const old = provider([]), neu = provider([{ pending: true }, { pending: false, value: 'NEW' }]);
    P.begin('old', { group: 'codex:primary', intervalS: 1, expiresInS: 900, pollOnce: old.pollOnce, finish: old.finish });
    await advance(1000);
    P.begin('new', { group: 'codex:primary', intervalS: 1, expiresInS: 900, pollOnce: neu.pollOnce, finish: neu.finish });
    const n = old.calls.length;
    await advance(5000);
    A.eq(old.calls.length, n, 'a superseded code is never asked about again');
    A.eq((await P.read('old')).body.code, 'superseded', 'its page hears it was replaced');
    A.eq((await P.read('new')).body.status, 'connected', 'the newer code connects');
    A.eq(old.finishes + neu.finishes, 1, 'only the newer code was exchanged');

    const other = provider([]);
    P.begin('k6', { group: 'grok:primary', intervalS: 1, expiresInS: 900, pollOnce: other.pollOnce, finish: other.finish });
    await advance(1000);
    P.cancelGroup('grok:primary');
    const m = other.calls.length; await advance(5000);
    A.eq(other.calls.length, m, 'a cancelled code is never asked about again');
    A.eq((await P.read('k6')).body.code, 'cancelled', 'its page hears it was cancelled');
    A.ok(P.read('nope') instanceof Promise, 'read is async');
    A.eq(await P.read('nope'), null, 'an unknown code reads null (the route answers login_not_found)');
  }

  /* ---------- cancel DURING the exchange: finish runs, alive() is false ---------- */
  {
    const { P, advance } = rig();
    let release; const gate = new Promise(r => { release = r; });
    let alive = null;
    P.begin('k7', { group: 'kimi:primary', intervalS: 1, expiresInS: 900,
      pollOnce: async () => ({ pending: false, value: 'T' }),
      finish: async (v, ctl) => { await gate; alive = ctl.alive(); return { http: 200, body: { status: alive ? 'connected' : 'error', code: alive ? undefined : 'cancelled' } }; } });
    await advance(1000);
    P.cancelGroup('kimi:primary');   // the person signs out while the token grant is on the wire
    release(); await flush();
    A.eq(alive, false, 'finish sees the sign-out (alive() === false) and stores nothing');
    A.eq((await P.read('k7')).body.code, 'cancelled', 'the answer says cancelled');
  }

  /* ---------- a settled answer is kept, then pruned ---------- */
  {
    const { P, advance } = rig();
    const pv = provider([{ pending: false, value: 'T' }]);
    P.begin('k8', { group: 'g', intervalS: 1, expiresInS: 900, pollOnce: pv.pollOnce, finish: pv.finish });
    await advance(1000);
    A.eq((await P.read('k8')).body.status, 'connected', 'settled');
    await advance(59000); A.ok(P.has('k8'), 'kept while the page may still read it');
    await advance(2000); A.ok(!P.has('k8'), 'pruned after the keep window');
  }

  A.throws(() => makeDeviceLoginPoller({}), 'the clock and timers are injected (no ambient time)');
  A.report('device-login-poller.test');
})().catch(e => { console.error('device-login-poller.test FAILED:', e); process.exit(1); });
