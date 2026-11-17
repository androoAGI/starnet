'use strict';
/* THE TRANSCRIPT NEVER DROPS UNDER ITS READER — the one resolver (frontend/app/tailfloor.js) and its wiring.
   Reports: 2026-11-15 "the chat scrolls up a slight bit" (COMMS: cards fold at a run's end, the log gets shorter under a
   reader at the bottom) and 2026-11-16 the same in the group chat (the "NAME · running" strip under the log goes away, the
   view gets taller while the reply grows less). One floor for both logs; this file pins its behaviour on a log double and
   the wiring that keeps every transcript on it. Live proof lives in the lane's paint-timed probe, not here. */
const A = require('./_assert.js'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const SRC = read('frontend/app/tailfloor.js');

/* a log double: content of `nat` px, a view of clientHeight; the floor marker (--tail-floor) extends the scroll height
   while .tail-hold is on; scrollTop clamps to the end exactly as a browser does */
function world() {
  let now = 100000;
  const handlers = {};
  const win = { innerWidth: 1440, innerHeight: 900, addEventListener() {} };
  const log = {
    nat: 1000, clientHeight: 400, clientWidth: 414, _top: 600, _vars: {}, _cls: new Set(), children: [],
    style: { setProperty(k, v) { log._vars[k] = v; }, removeProperty(k) { delete log._vars[k]; }, getPropertyValue(k) { return log._vars[k] || ''; } },
    classList: { toggle(c, on) { if (on) log._cls.add(c); else log._cls.delete(c); }, contains(c) { return log._cls.has(c); } },
    get scrollHeight() { const f = log._cls.has('tail-hold') ? parseFloat(log._vars['--tail-floor']) || 0 : 0; return Math.max(log.nat, log.clientHeight, f); },
    get scrollTop() { return log._top; },
    set scrollTop(v) { log._top = Math.max(0, Math.min(v, log.scrollHeight - log.clientHeight)); },
    addEventListener(t, fn) { (handlers[t] = handlers[t] || []).push(fn); },
    fire(t, e) { for (const fn of handlers[t] || []) fn(e || { target: null }); },
    clamp() { log.scrollTop = log._top; }   // the browser re-clamping after a layout change
  };
  const ctx = vm.createContext({ window: win, globalThis: {}, Date: { now: () => now }, Math, parseFloat, console });
  ctx.window = win; ctx.globalThis = win;
  vm.runInContext(SRC, ctx);
  const tf = win.TailFloor.watch(log);
  return { log, tf, win, tick: ms => { now += ms; }, KEEP: win.TailFloor.KEEP };
}

{ // COMMS: a run's end folds 50px of cards away under a reader following the end
  const { log, tf } = world();
  log.scrollTop = 600; log.fire('scroll');
  log.nat = 950; log.clamp(); log.fire('scroll');          // the browser clamps first and says so with a scroll event
  A.eq(log.scrollTop, 600, 'a shorter transcript keeps the reader\'s view where it was (no drop)');
  A.ok(log.classList.contains('tail-hold') && log.scrollHeight === 1000, 'the floor holds the scroll height at the old view bottom');
  log.nat = 1100; tf.sync();
  A.eq(log.scrollTop, 700, 'the next rows fill the blank and the follow goes on');
  A.ok(!log.classList.contains('tail-hold'), '…and the floor lets go once real rows reach past it');
}
{ // group chat: the strip under the log goes (view +46px) while the finished reply grows only 23px; paint() pins via follow()
  const { log, tf } = world();
  log.scrollTop = 600; log.fire('scroll');
  log.clientHeight = 446; log.nat = 1023; log.clamp();     // same task: no scroll event before paint() pins
  tf.follow();
  A.eq(log.scrollTop, 600, 'a taller view over a reply that grew less keeps every row still');
  A.eq(log.scrollHeight, 1046, '…held by a floor at the kept top + the new view height');
}
{ // growth is still followed
  const { log, tf } = world();
  log.scrollTop = 600; log.fire('scroll');
  log.nat = 1300; tf.follow();
  A.eq(log.scrollTop, 900, 'new content scrolls a following reader on to the newest line');
}
{ // a reader mid-gesture is never moved; the floor follows their own view
  const { log, tf } = world();
  log.scrollTop = 600; log.fire('scroll');
  log.fire('wheel', { target: null }); log.scrollTop = 350; log.fire('scroll');
  log.nat = 960; tf.sync();
  A.eq(log.scrollTop, 350, 'a reader who scrolled up stays exactly where they are');
  A.ok(!log.classList.contains('tail-hold'), '…and no blank is kept below them (their view ends above the content\'s end)');
}
{ // a press on a control in the log is not a reading gesture
  const { log, tf } = world();
  log.scrollTop = 600; log.fire('scroll');
  log.fire('pointerdown', { target: { closest: () => ({}) } });   // Approve once, inside the log
  log.nat = 940; log.clamp(); tf.sync();
  A.eq(log.scrollTop, 600, 'pressing a key in the log (Approve once) does not drop the view at the run\'s end');
}
{ // the blank is capped: at least KEEP px of real transcript stay on screen
  const { log, tf, KEEP } = world();
  log.scrollTop = 600; log.fire('scroll');
  log.nat = 700; log.clamp(); tf.sync();
  A.eq(log.scrollHeight, 700 + 400 - KEEP, 'a huge collapse keeps at most a view-minus-KEEP blank');
}
{ // a layout change the Commander made (window / seam / EXPAND) lets the floor go
  const { log, tf, win } = world();
  log.scrollTop = 600; log.fire('scroll');
  log.nat = 950; log.clamp(); tf.sync();
  A.ok(log.classList.contains('tail-hold'), 'precondition: a floor is held');
  win.innerHeight = 1060; log.clientHeight = 560; tf.sync();
  A.ok(!log.classList.contains('tail-hold'), 'a window resize drops the floor (no blank kept under the last line)');
  A.eq(log.scrollTop, log.scrollHeight - log.clientHeight, '…and a following reader settles at the real end');
  log.scrollTop = log.scrollHeight; log.fire('scroll');
  log.nat = 930; log.clamp(); tf.sync();
  A.ok(log.classList.contains('tail-hold'), 'the floor holds again for the next run\'s end');
  log.clientWidth = 600; tf.sync();
  A.ok(!log.classList.contains('tail-hold'), 'a new log width (the COMMS seam, EXPAND) drops it too');
}
{ // a whole-log clear starts over: watch() is idempotent per log
  const { log, tf, win } = world();
  A.ok(win.TailFloor.watch(log) === tf, 'watching a log twice returns the same floor');
}

/* ---- the wiring: every transcript is on the one floor ---- */
{
  const chat = read('frontend/app/chat.js'), gc = read('frontend/app/group-chat.js'), css = read('frontend/css/app.css');
  A.ok(/TailFloor\.watch\(log, \{ reading: [^}]*userScrollAt[^}]*following: \(\) => stick \}\)/.test(chat), 'COMMS watches #chat-log through TailFloor with its own reading + follow state');
  A.ok(!/function syncTail|tailView/.test(chat), 'COMMS keeps no private copy of the floor (one resolver)');
  A.ok(/TailFloor\.watch\(transcript\)/.test(gc), 'the group chat watches #gc-log through TailFloor');
  A.ok(/if \(bottom\) \{ if \(log\.__tailFloor\) log\.__tailFloor\.follow\(\);/.test(gc), 'the group chat pins to its end THROUGH the floor (a bare scrollTop = scrollHeight drops the rows)');
  A.ok(/#gc-log\{position:relative;/.test(gc), '#gc-log is positioned, so the floor marker is measured against it');
  A.ok(/:is\(#chat-log, #gc-log\)\.tail-hold::after \{[^}]*position: absolute;[^}]*top: calc\(var\(--tail-floor, 0px\) - 1px\)/.test(css), 'one marker rule serves both logs');
  for (const page of ['frontend/index.html', 'frontend/agent-station-demo.html']) {
    const html = read(page), i = html.indexOf('<script src="app/tailfloor.js"></script>');
    A.ok(i > 0 && i < html.indexOf('<script src="app/group-chat.js"></script>') && i < html.indexOf('<script src="app/chat.js"></script>'), page + ' loads tailfloor.js before both transcripts');
  }
  A.ok(/'transitionrun'/.test(SRC), 'a transition inside the log (a vanishing card easing its margin away) is followed frame by frame');
}
A.report('tail-floor');
