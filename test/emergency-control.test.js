'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('frontend/app/emergency-control.js', 'utf8');
const tick = () => new Promise(r => setImmediate(r));
function element() { return { textContent: '', hidden: false, disabled: false, style: {}, listeners: {}, addEventListener(k, fn) { this.listeners[k] = fn; }, setAttribute(k, v) { this.tip = v; } }; }
function snapshot(halted) { return { halted, subsystems: Object.fromEntries(['cron', 'nightshift', 'loops'].map(k => [k, { halted }])) }; }
(async () => {
  const recovery = element();
  const nodes = { 'automation-resume': recovery };
  let current = snapshot(true), failRead = false, partial = false;
  const calls = [], notices = [], read = [];
  let focus;
  vm.runInNewContext(source, {
    document: { getElementById: id => nodes[id], addEventListener() {}, hidden: false },
    window: { addEventListener(k, fn) { if (k === 'focus') focus = fn; } }, setInterval() {}, AbortSignal,
    U: vm.runInNewContext(fs.readFileSync('frontend/js/util.js', 'utf8') + ';U', {
      AbortSignal: {}, AbortController, DOMException, setTimeout() {}
    }),
    StationUI: { notify: m => notices.push(m) },
    QuerySpine: { invalidate: (key, o) => { read.push(key + ' ' + o.refresh); return Promise.resolve(); } },
    fetch: async (path, opts) => {
      calls.push([path, opts]);
      if (opts.method === 'GET') { if (failRead) throw new Error('offline'); return { ok: true, json: async () => current }; }
      if (path.endsWith('/resume')) {
        current = snapshot(false);
        if (partial) { current.halted = true; current.subsystems.loops.halted = true; }
        return { ok: !partial, json: async () => ({ ...current, ok: !partial, errors: partial ? { loops: 'disk failed' } : {} }) };
      }
      current = snapshot(true);
      return { ok: true, json: async () => ({ cronHaltPersisted: true, nightshiftHaltPersisted: true, loopsHaltPersisted: true }) };
    }
  });
  await tick();
  assert.equal(recovery.textContent, 'RESUME AUTOMATION', 'boot reflects old persisted stops');
  assert.equal(calls.filter(c => c[1].method === 'POST').length, 0, 'hydration never resumes');
  assert.deepEqual(read, [], 'the first answer is no change');
  await recovery.listeners.click();
  assert.deepEqual(read, ['cron true'], 'schedules resumed: what the page says of them is read again at once');
  assert.equal(recovery.textContent, 'RESUME AUTOMATION');
  assert.equal(recovery.style.display, 'none', 'hidden wins over .bb paint');
  assert.equal(calls.at(-1)[1].method, 'GET', 'POST success is rechecked');
  assert.deepEqual(JSON.parse(calls.find(c => c[0].endsWith('/resume'))[1].body), { confirm: true });
  assert.ok(!calls.some(c => /posture|cron\/arm|loops\/control/.test(c[0])), 'no posture or permissions mutation');
  await recovery.listeners.click();
  assert.equal(calls.filter(c => c[1].method === 'POST').length, 1, 'stale recovery clicks never stop healthy automation');
  current = snapshot(true);
  current.subsystems.cron.halted = false;
  await focus();
  assert.equal(recovery.textContent, 'RESUME PAUSED (2/3)');
  assert.match(recovery.tip, /not paused by E-STOP: routines/i);
  assert.equal(calls.filter(c => c[1].method === 'POST').length, 1, 'reading a partial pause cannot resume anything');
  assert.equal(read.length, 1, 'a stop that leaves the schedules alone reads nothing again');
  current = snapshot(true);
  await focus();
  assert.equal(read.length, 2, 'nor does a stop from a chat wait for the next minute');
  partial = true;
  await recovery.listeners.click();
  assert.equal(recovery.textContent, 'RESUME PAUSED (1/3)');
  assert.match(recovery.tip, /Could not resume: loops/);
  assert.match(recovery.tip, /not paused by E-STOP: routines, autonomy/i);
  assert.match(notices.at(-1), /loops/);
  /* E-STOP took back what waited in the chats, and the disk would not keep that (GET /api/halt keptStopPersisted: false): the page says so once
     where it words the stop's result, for as long as it is so (0.17.0 release hold 26b) */
  const told = notices.length;
  current = Object.assign(snapshot(true), { keptStopPersisted: false });
  await focus(); await focus();
  assert.deepEqual(notices.slice(told), ['E-STOP stopped the messages waiting in your chats, but this could not be saved. If StarNet restarts before it can save, they may still run. Check that the disk is not full.'], 'said once, in plain words');
  assert.match(recovery.tip, /^E-STOP stopped the messages waiting in your chats, but this could not be saved\./, 'and on the control while it is so');
  current = Object.assign(snapshot(true), { keptStopPersisted: true });
  await focus();
  assert.doesNotMatch(recovery.tip, /could not be saved/, 'gone once it is saved');
  current = snapshot(true);
  failRead = true;
  await recovery.listeners.click();
  assert.equal(recovery.textContent, 'CHECK AUTOMATION', 'unknown is never described as resumed');
  assert.match(recovery.tip, /Could not verify/);
  const writes = calls.filter(c => c[1].method === 'POST').length;
  await recovery.listeners.click();
  assert.equal(calls.filter(c => c[1].method === 'POST').length, writes, 'unknown-state retry only reads');
  assert.ok(calls.every(c => c[1].method !== 'POST' || c[0] === '/api/halt/resume'), 'recovery never calls global stop');
  /* A SAVED STOP, OR THE SAVED SCHEDULING SWITCH, THAT COULD NOT BE READ (12-24, r6bad-2/3): one line in NEEDS YOU for each, until it is put right */
  {
    const bell = [], key = element(); let answer = snapshot(true), look; answer.switchUnread = true;
    for (const k of ['cron', 'loops']) answer.subsystems[k].unread = true;
    vm.runInNewContext(source, { document: { getElementById: () => key, addEventListener() {}, hidden: false }, window: { addEventListener(k, fn) { if (k === 'focus') look = fn; } }, setInterval() {},
      U: { timeoutSignal: () => undefined }, fetch: async () => ({ ok: true, json: async () => answer }),
      StationUI: { notify: (text, cls, cat, o) => bell.push({ text, ...o }), waitingNotifKeys: k => bell.filter(n => n.key === k && !n.done).map(n => n.key), settleNotifs: k => bell.forEach(n => { if (n.key === k) n.done = true; }) } });
    await tick(); await look(); await tick();
    assert.deepEqual(bell.map(n => [n.text, n.kind, n.go.section]), [
      ['The saved E-STOP could not be read, so StarNet keeps this stopped: schedules, goals. Press RESUME at the top of the screen to go on.', 'needs', 'routines'],
      ['The saved scheduling switch could not be read, so scheduling is off. Turn it on again in SCHEDULES, or nothing runs by itself.', 'needs', 'routines']], 'what could not be read, what the station did, and the key; said once');
    answer = Object.assign(snapshot(false), { switchUnread: true }); await look(); await tick();
    assert.deepEqual(bell.map(n => !!n.done), [true, false], 'resumed: only the switch is left');
    answer = snapshot(false); await look(); await tick();
    assert.deepEqual([bell.length, bell.every(n => n.done)], [2, true], 'and that is gone once scheduling is set again');
  }
  /* A SAVED LIST DAMAGED IN BOTH COPIES (12-24, r6bad-4): said once, also when the page opens again, in the words of what is lost and what is not.
     The entry in the bell was the only memory: cleared, or pushed out by 60 newer ones, it was said again every five seconds until a restart. */
  {
    const bell = [], kept = {}, answer = Object.assign(snapshot(false), { lostLists: { runs: 1700, groups: 1701 } });
    const page = () => { let look; const key = element();
      vm.runInNewContext(source, { document: { getElementById: () => key, addEventListener() {}, hidden: false }, window: { addEventListener(k, fn) { if (k === 'focus') look = fn; } }, setInterval() {}, console: { warn() {} },
        localStorage: { getItem: k => { if (blocked) throw Error('storage blocked'); return kept[k] || null; }, setItem: (k, v) => { if (blocked) throw Error('storage blocked'); kept[k] = String(v); } },
        U: { timeoutSignal: () => undefined }, fetch: async () => ({ ok: true, json: async () => answer }),
        StationUI: { notify: (text, cls, cat, o) => bell.push({ text, ...o }), waitingNotifKeys: () => [], settleNotifs() {} } });   // the bell holds nothing of it: cleared
      return () => look(); };
    let blocked = false; const look = page(); await tick(); await look(); await tick(); page(); await tick();
    assert.deepEqual(bell.map(n => n.kind), ['alert', 'alert'], 'each once: nothing waits on the person');
    assert.match(bell[0].text, /^The list of workflow runs was damaged .* Your workflows are unchanged\. The damaged file is kept\.$/);
    assert.match(bell[1].text, /^The saved group chats were damaged .* messages and shared files .* Your other chats are unchanged\. The damaged file is kept\.$/);
    answer.lostLists = { runs: 1700, groups: 2900 }; await look(); await tick(); page(); await tick();
    assert.deepEqual(bell.map(n => n.key), ['list-lost-runs-1700', 'list-lost-groups-1701', 'list-lost-groups-2900'], 'a second loss is said, once, and the first one is not said again');
    answer.lostLists = {}; page(); await tick(); assert.equal(bell.length, 3, 'nothing lost, nothing said');
    blocked = true; answer.lostLists = { runs: 5000 }; const shut = page(); await tick(); await shut(); await tick();
    assert.equal(bell.length, 4, 'a page that can keep nothing still says it only once');
  }
  /* fix round 5 (2026-10-20): ONE /api/halt READ ON RETURN. GENUINE (executed): the REAL pollgate.js and the REAL
     emergency-control.js in one page, on a fake clock + timer queue, with reads answering after 40 ms. Coming back from
     away, PollGate's wake ran the overdue beat, and this file's own visibilitychange and focus listeners each started
     another refresh() beside it: three reads at once (trunk: two), the first two answers thrown away. */
  {
    let T = 1e6, seq = 0, reads = 0;
    const timers = new Map();
    const docL = {}, winL = {};
    const doc = { hidden: false, visibilityState: 'visible', hasFocus: () => !doc.hidden, getElementById: id => (id === 'automation-resume' ? element() : null),
      addEventListener(k, fn) { (docL[k] = docL[k] || []).push(fn); }, removeEventListener() {} };
    const win = { addEventListener(k, fn) { (winL[k] = winL[k] || []).push(fn); }, removeEventListener() {} };
    const ctx = vm.createContext({ document: doc, window: win, performance: { now: () => T }, console, AbortController,
      setTimeout: (fn, ms) => { const id = ++seq; timers.set(id, { fn, at: T + Math.max(0, ms || 0) }); return id; },
      clearTimeout: id => { timers.delete(id); }, setInterval() { throw new Error('the gated page arms no bare interval'); },
      U: { timeoutSignal: () => undefined },
      fetch: async () => { reads++; return new Promise(res => { const id = ++seq; timers.set(id, { fn: () => res({ ok: true, json: async () => snapshot(false) }), at: T + 40 }); }); } });
    vm.runInContext(fs.readFileSync('frontend/app/pollgate.js', 'utf8'), ctx);
    vm.runInContext(source, ctx);
    const advance = async ms => { const until = T + ms; for (;;) { let nx = null; for (const [id, t] of timers) if (t.at <= until && (!nx || t.at < nx[1].at)) nx = [id, t]; if (!nx) break; timers.delete(nx[0]); T = Math.max(T, nx[1].at); nx[1].fn(); await tick(); } T = until; };
    await advance(100);
    assert.equal(reads, 1, 'fixture: the boot read, once');
    await advance(10000);
    assert.equal(reads, 3, 'fixture: on screen, a read every 5 s');
    doc.hidden = true; doc.visibilityState = 'hidden';
    for (const fn of docL.visibilitychange || []) fn();
    await advance(40000);
    const away = reads;
    assert.ok(away - 3 <= 2, 'fixture: away, the read slows to the 30 s floor (' + (away - 3) + ' in 40 s)');
    // back: the page is shown (visibilitychange), then the window takes focus — what a restore from the tray fires
    doc.hidden = false; doc.visibilityState = 'visible';
    for (const fn of docL.visibilitychange || []) fn();
    for (const fn of winL.focus || []) fn({ type: 'focus' });
    await advance(100);
    assert.equal(reads - away, 1, 'BACK: one /api/halt read on return (PollGate\'s catch-up), not three (wake + visibilitychange + focus): ' + (reads - away));
    // a focus with nothing in flight (alt-tab back to a page that was never away) still reads at once, as before
    await advance(2000);
    const beforeFocus = reads;
    for (const fn of winL.focus || []) fn({ type: 'focus' });
    await advance(50);
    assert.equal(reads - beforeFocus, 1, 'a focus with no read in flight still reads the pause state at once');
  }
  console.log('PASS emergency control: hydrated recovery, explicit action, read-back, partial failure and offline truth');
})().catch(e => { console.error(e); process.exitCode = 1; });
