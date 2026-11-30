/* sidecar/providers/device-login-poller.js — the station's OWN poller for a device-code sign-in (ChatGPT/Codex, Grok,
   Kimi), so an approval the person gave in their browser is never lost because the page stopped asking.

   Before this, the token exchange ran only inside the page's /poll call: a closed, hidden or throttled window, a stopped
   poll, or a restart right after the approval meant the code was never exchanged and the desktop said "disconnected"
   (FIX_PLAN_0155 §1.6). Now /start begins ONE poller per device code that asks the provider on the provider's own interval
   (a slow_down answer lengthens it) until the code's deadline, and the page's /poll goes THROUGH that poller:

     begin(key, spec)   start polling a device code. spec = { group, intervalS, expiresInS, pollOnce, finish, fail, askNow }
                          pollOnce(intervalS) -> { pending:true, interval? } | { pending:false, value }   (throws = hard end)
                          finish(value, ctl)  -> { http, body }  the exchange + store, run AT MOST ONCE per code;
                                                 ctl.alive() is false once a sign-out asked to end it mid-exchange
                          fail(error)        -> { http, body }   the truthful answer for a hard end
                        A newer begin() in the same group (one provider's primary sign-in, one account) supersedes the
                        pending one: it is never asked about again and never exchanged.
     read(key)          the page's poll: the settled answer; else the in-flight ask's answer; else, once the provider's
                        interval has passed since the last ask, the poller's own next ask brought forward; else pending.
                        It never starts a second call beside the poller's — a page poll and the station poller share one.
     cancel(key) / cancelGroup(group)   end polling (sign-out, a removed account). A settled code keeps its answer.

   Exactly one provider call per code is ever in flight (single-flight), and once a poll resolves with a value the
   poller stops and `finish` runs once. Pure: the clock and timers are injected (lint-determinism). */
'use strict';

function makeDeviceLoginPoller(deps) {
  const d = deps || {};
  const now = d.now;
  const setTimer = d.setTimer;
  const clearTimer = d.clearTimer;
  const note = typeof d.note === 'function' ? d.note : () => {};
  if (typeof now !== 'function' || typeof setTimer !== 'function' || typeof clearTimer !== 'function') {
    throw new Error('device-login-poller needs injected now/setTimer/clearTimer');
  }
  const KEEP_MS = Number(d.keepMs) > 0 ? Number(d.keepMs) : 10 * 60 * 1000;   // how long a settled answer stays readable
  const MIN_INTERVAL_S = Number(d.minIntervalS) > 0 ? Number(d.minIntervalS) : 1;
  const logins = new Map();   // key -> record

  const pendingBody = rec => ({ status: 'pending', interval: rec.intervalS });
  const expiredAnswer = () => ({ http: 200, body: { status: 'error', code: 'expired_token', error: 'The sign-in code expired before it was approved. Start again.' } });
  const supersededAnswer = () => ({ http: 200, body: { status: 'error', code: 'superseded', error: 'A newer sign-in replaced this one.' } });
  const cancelledAnswer = () => ({ http: 200, body: { status: 'error', code: 'cancelled', error: 'This sign-in was cancelled.' } });

  function prune() {
    const t = now();
    for (const [k, rec] of logins) if (rec.settled && t > rec.keepUntil) logins.delete(k);
  }

  function settle(rec, answer) {
    if (rec.settled) return;
    if (rec.timer) { clearTimer(rec.timer); rec.timer = null; }
    rec.settled = answer && answer.body ? answer : { http: 502, body: { status: 'error', code: 'device_code_poll_error', error: 'sign-in failed' } };
    rec.keepUntil = now() + KEEP_MS;
    note(rec.key, rec.settled.body.status, rec.settled.body.code || '');
  }

  function schedule(rec) {
    if (rec.settled) return;
    if (rec.timer) clearTimer(rec.timer);
    const waitMs = Math.max(MIN_INTERVAL_S, Number(rec.intervalS) || 5) * 1000;
    rec.timer = setTimer(() => { rec.timer = null; tick(rec); }, waitMs);
  }

  // ONE provider call at a time per code; a resolved value runs `finish` once and settles the record.
  function tick(rec) {
    if (rec.settled) return Promise.resolve(rec.settled);
    if (rec.inflight) return rec.inflight;
    if (now() >= rec.deadline) { settle(rec, expiredAnswer()); return Promise.resolve(rec.settled); }
    if (rec.timer) { clearTimer(rec.timer); rec.timer = null; }   // asking now: the next ask is scheduled after this one
    rec.lastAskAt = now();
    rec.inflight = (async () => {
      let answer = null;
      try {
        const p = await rec.pollOnce(rec.intervalS);
        if (rec.settled) return rec.settled;   // cancelled/superseded while the provider answered: never exchange
        if (p && p.pending) {
          if (p.interval) rec.intervalS = Math.max(MIN_INTERVAL_S, Number(p.interval) || rec.intervalS);   // slow_down
          if (now() >= rec.deadline) settle(rec, expiredAnswer());
          return null;
        }
        rec.exchanging = true;
        // alive(): false once a sign-out/removal asked to end this code while its exchange ran — finish stores nothing then
        answer = await rec.finish(p ? p.value : undefined, { alive: () => !rec.cancelAsked });
      } catch (e) {
        answer = rec.fail(e);
      }
      settle(rec, answer);
      return rec.settled;
    })().then(r => { rec.inflight = null; if (!rec.settled) schedule(rec); return r; },
      e => { rec.inflight = null; settle(rec, rec.fail(e)); return rec.settled; });
    return rec.inflight;
  }

  function begin(key, spec) {
    prune();
    const s = spec || {};
    const group = String(s.group || key);
    for (const rec of logins.values()) {
      if (rec.group === group && rec.key !== key && !rec.settled && !rec.exchanging) settle(rec, supersededAnswer());
    }
    const old = logins.get(key);
    if (old && !old.settled) settle(old, supersededAnswer());
    const intervalS = Math.max(MIN_INTERVAL_S, Number(s.intervalS) || 5);
    const expiresInS = Number(s.expiresInS) > 0 ? Number(s.expiresInS) : 15 * 60;
    const rec = {
      key, group, intervalS, deadline: now() + expiresInS * 1000,
      pollOnce: s.pollOnce, finish: s.finish,
      fail: typeof s.fail === 'function' ? s.fail : (e => ({ http: 502, body: { status: 'error', code: (e && e.code) || 'device_code_poll_error', error: (e && e.message) || 'sign-in failed' } })),
      meta: s.meta || null,
      timer: null, inflight: null, settled: null, exchanging: false, cancelAsked: false, keepUntil: 0, lastAskAt: null
    };
    logins.set(key, rec);
    // askNow: the page's poll adopted a code this station never started (a restart under a still-polling page): it asks
    // the provider at once, exactly as that page poll did before, then keeps the provider's interval
    if (s.askNow) tick(rec); else schedule(rec);
    return rec;
  }

  // The page's poll: a settled answer, or the in-flight call's answer, or — when the provider's interval has passed since
  // the last ask — the poller's own next ask, brought forward (the timer is re-armed after it). Never a second call.
  async function read(key) {
    prune();
    const rec = logins.get(String(key || ''));
    if (!rec) return null;
    if (rec.settled) return rec.settled;
    if (!rec.inflight && now() >= rec.deadline) { settle(rec, expiredAnswer()); return rec.settled; }
    if (!rec.inflight && (rec.lastAskAt === null || now() - rec.lastAskAt >= rec.intervalS * 1000)) tick(rec);
    if (rec.inflight) await rec.inflight;
    if (rec.settled) return rec.settled;
    return { http: 200, body: pendingBody(rec) };
  }

  // A code mid-exchange cannot be un-asked, but its finish() sees alive() === false and stores nothing.
  function cancelRec(rec) {
    if (!rec || rec.settled) return;
    rec.cancelAsked = true;
    if (!rec.exchanging) settle(rec, cancelledAnswer());
  }
  function cancel(key) { cancelRec(logins.get(String(key || ''))); }
  function cancelGroup(group) { for (const rec of logins.values()) if (rec.group === String(group)) cancelRec(rec); }
  function meta(key) { const rec = logins.get(String(key || '')); return rec ? rec.meta : null; }
  function has(key) { prune(); return logins.has(String(key || '')); }
  function active() { let n = 0; for (const rec of logins.values()) if (!rec.settled) n++; return n; }

  return { begin, read, cancel, cancelGroup, meta, has, active, _tick: key => { const rec = logins.get(key); return rec ? tick(rec) : Promise.resolve(null); } };
}

module.exports = { makeDeviceLoginPoller };
