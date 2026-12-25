/* comms-width-fit.test.js — the COMMS width the Commander chose always fits the window it is shown in (Andrew
   2026-11-27, with a screenshot of the installed app: "when u first opened it it was not showing the right side
   entirely as u can see it cuts off at the end. why?").

   The app's window opens 1280 wide. chatresize.js restores the saved COMMS width while the page loads, when
   #screen-game is not .active yet, and a hidden stage reads left 0: the fit allowed the whole window, so a width
   dragged in a maximized window (his was 1166) opened 158px past the right edge, taking the top bar and the dock row
   with it, until the window was resized. The same blind fit ran on any resize while the station screen was hidden.
   And once a smaller window had held COMMS narrower, a larger one never gave the chosen width back.

   This runs the real script against a station grid that has the page's geometry (padding 11, gap 9, rail 232) and
   that, like the page, has no boxes while its screen is hidden. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'frontend/app/chatresize.js'), 'utf8');
const PAD = 11, GAP = 9, KEY = 'starnet.chatw';

function station({ innerWidth, saved = null, shown = false, crew = 232, railOff = false }) {
  const env = { innerWidth, shown, crew, railOff };
  const style = new Map(), classes = new Set(), store = new Map(), observers = [], frames = [];
  const on = { window: {}, handle: {} };
  if (saved != null) store.set(KEY, String(saved));
  const stageLeft = () => PAD + (env.railOff ? 0 : env.crew + GAP);
  const chatW = () => parseInt(style.get('--chat-w') || '360', 10);
  const stageW = () => Math.max(0, env.innerWidth - stageLeft() - GAP - chatW() - PAD);
  const game = {
    classList: {
      contains: c => classes.has(c),
      toggle: (c, force) => { const want = force === undefined ? !classes.has(c) : !!force; if (want) classes.add(c); else classes.delete(c); return want; },
    },
    style: { setProperty: (k, v) => style.set(k, String(v)), removeProperty: k => style.delete(k) },
  };
  const stageWrap = {
    getClientRects: () => (env.shown ? [{}] : []),
    getBoundingClientRect: () => (env.shown ? { left: stageLeft(), width: stageW() } : { left: 0, width: 0 }),
    get clientWidth() { return env.shown ? stageW() : 0; },
  };
  const handle = { addEventListener: (t, fn) => { on.handle[t] = fn; }, setPointerCapture() {}, releasePointerCapture() {} };
  const els = { 'comms-resizer': handle, 'screen-game': game, 'stage-wrap': stageWrap, left: {} };
  const sandbox = {
    document: { getElementById: id => els[id] || null, body: { classList: { add() {}, remove() {}, contains: () => false } } },
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    getComputedStyle: el => ({ getPropertyValue: k => (el === game ? (style.get(k) || '') : '') }),
    ResizeObserver: class { constructor(cb) { this.cb = cb; } observe() { observers.push(this.cb); } },
    requestAnimationFrame: fn => { frames.push(fn); return frames.length; },
    cancelAnimationFrame() {},
  };
  sandbox.window = {
    get innerWidth() { return env.innerWidth; },
    addEventListener: (t, fn) => { (on.window[t] = on.window[t] || []).push(fn); },
    dispatchEvent: e => { (on.window[e.type] || []).forEach(fn => fn(e)); },
  };
  vm.runInNewContext(SRC, sandbox, { filename: 'chatresize.js' });
  const observed = () => observers.forEach(cb => cb([]));
  const frame = () => { while (frames.length) frames.shift()(); };
  const pointer = x => ({ clientX: x, pointerId: 1, preventDefault() {} });
  return {
    env,
    chat: () => (style.has('--chat-w') ? parseInt(style.get('--chat-w'), 10) : null),
    saved: () => (store.has(KEY) ? parseInt(store.get(KEY), 10) : null),
    // px of COMMS past the window's right edge, with the stage already given up entirely
    over: () => Math.max(0, stageLeft() + GAP + chatW() + PAD - env.innerWidth),
    show: () => { env.shown = true; observed(); },
    hide: () => { env.shown = false; observed(); },
    resize: w => { env.innerWidth = w; (on.window.resize || []).forEach(fn => fn({ type: 'resize' })); observed(); },
    // the crew rail hidden / shown, or dragged to a new width: the grid re-lays and the observed boxes report it
    rail: off => { env.railOff = !!off; observed(); },
    crewTo: w => { env.crew = w; observed(); },
    down: x => on.handle.pointerdown(pointer(x)),
    move: x => { on.handle.pointermove(pointer(x)); frame(); },
    up: x => on.handle.pointerup(pointer(x)),
    dbl: () => on.handle.dblclick({}),
  };
}
// the cursor x that asks for a COMMS this wide (COMMS runs from the cursor to the window edge minus the padding)
const xFor = (innerWidth, w) => innerWidth - PAD - w;

// 1. the report: a width from a maximized window, opened in the app's 1280-wide window
{
  const s = station({ innerWidth: 1280, saved: 1166 });
  A.ok(s.chat() <= 1008, 'restored behind a hidden screen, the saved width is not let through at the whole window (got ' + s.chat() + ')');
  s.show();
  A.eq(s.over(), 0, 'the station opens with nothing past the right edge of a 1280 window');
  A.eq(s.chat(), 1008, 'COMMS takes everything right of the rail, and no more');
  A.eq(s.saved(), 1166, 'a fit never rewrites the saved width');

  // 2. the window grows and shrinks: the chosen width comes back whenever it fits
  s.resize(1920);
  A.eq(s.chat(), 1166, 'maximized, the chosen width is back');
  A.eq(s.over(), 0, 'and it fits');
  s.resize(1280);
  A.eq(s.chat(), 1008, 'a smaller window holds it under the choice');
  s.resize(1920);
  A.eq(s.chat(), 1166, 'and a larger one gives it back again');
  A.eq(s.saved(), 1166, 'still the same saved width');
}

// 3. widths that already fit are left alone
{
  const s = station({ innerWidth: 1280, saved: 977 });
  s.show();
  A.eq(s.chat(), 977, 'a saved width that fits a 1280 window is restored as it is');
  A.eq(s.over(), 0, 'with nothing cut');
  const big = station({ innerWidth: 1920, saved: 1166 });
  big.show();
  A.eq(big.chat(), 1166, 'and a maximized window restores a wide COMMS whole');
}

// 4. no saved width: the grid's own default stays in charge
{
  const s = station({ innerWidth: 1280 });
  s.show(); s.resize(1920); s.resize(1280);
  A.eq(s.chat(), null, 'with nothing saved, no width is ever written');
}

// 5. the hidden-screen fit is only a stand-in: the real stage decides once it can be measured
{
  const off = station({ innerWidth: 1280, saved: 1166, railOff: true });
  off.show();
  A.eq(off.chat(), 1166, 'with the crew rail shut there is room for the whole chosen width, and it gets it');
  A.eq(off.over(), 0, 'inside the window');
  const wide = station({ innerWidth: 1280, saved: 1166, crew: 373 });
  wide.show();
  A.eq(wide.chat(), 867, 'beside a 373 rail the fit stops at that rail');
  A.eq(wide.over(), 0, 'inside the window');
}

// 6. a resize while another full screen is up, then back to the station
{
  const s = station({ innerWidth: 1920, saved: 1166 });
  s.show();
  s.hide();
  s.resize(1280);
  s.show();
  A.eq(s.over(), 0, 'a window shrunk while the station was hidden still opens the station inside it');
  A.eq(s.chat(), 1008, 'fitted to the rail it really has');
}

// 7. the seam: where it is let go is the new choice, and a fit never fights a drag
{
  const s = station({ innerWidth: 1920, saved: 1166 });
  s.show();
  s.down(xFor(1920, 1166));
  s.move(xFor(1920, 900));
  A.eq(s.chat(), 900, 'the seam follows the cursor');
  s.resize(1920);
  A.eq(s.chat(), 900, 'a resize in mid-drag does not snap COMMS back to the old choice');
  s.move(xFor(1920, 600));
  s.up(xFor(1920, 600));
  A.eq(s.chat(), 600, 'let go at 600');
  A.eq(s.saved(), 600, 'saved at 600');
  s.resize(1280); s.resize(1920);
  A.eq(s.chat(), 600, 'and 600 is what later windows give back, not the width before it');

  s.dbl();
  A.eq(s.chat(), null, 'a double-click hands the width back to the grid');
  A.eq(s.saved(), null, 'and forgets the saved one');
  s.resize(1280); s.resize(1920);
  A.eq(s.chat(), null, 'which a resize does not bring back');
}

// 8. THE SAME FAMILY, FROM THE RAIL (regression hunt 2026-11-28, measured in the page on 0.15.4 and on the candidate:
//    199px past the edge): COMMS widened while the crew rail is hidden, then the rail is shown again
{
  const s = station({ innerWidth: 1280, railOff: true });
  s.show();
  s.down(xFor(1280, 360)); s.move(xFor(1280, 1239)); s.up(xFor(1280, 1239));
  A.eq(s.chat(), 1239, 'with the rail hidden COMMS can take its room too');
  A.eq(s.over(), 0, 'inside the window');
  s.rail(false);
  A.eq(s.over(), 0, 'the rail coming back does not push COMMS past the right edge');
  A.eq(s.chat(), 1008, 'COMMS gives the rail its room back');
  A.eq(s.saved(), 1239, 'and the chosen width is not rewritten by that');
  // a rail change only ever brings COMMS back inside: it never widens it (the window growing does that)
  s.rail(true);
  A.eq(s.chat(), 1008, 'the rail hidden again does not widen COMMS by itself');
  A.eq(s.over(), 0, 'still inside the window');
  s.resize(1280);
  A.eq(s.chat(), 1239, 'the next fit of the window gives the chosen width back, now that there is room');
  A.eq(s.over(), 0, 'inside the window');
}

// 9. the crew seam dragged wider beside a COMMS that fills its room (32px past the edge on the candidate)
{
  const s = station({ innerWidth: 1280, saved: 1166, crew: 200 });
  s.show();
  A.eq(s.chat(), 1040, 'beside a 200 rail COMMS fills everything right of it');
  s.crewTo(232);
  A.eq(s.over(), 0, 'a wider rail does not push COMMS past the right edge');
  A.eq(s.chat(), 1008, 'COMMS gives up exactly what the rail took');
  s.crewTo(200);
  A.eq(s.chat(), 1008, 'a rail that narrows again does not widen COMMS by itself');
}

// 9b. a window that shrinks beside a WIDE rail keeps the strip of station 0.15.4 kept: the window fits COMMS beside
//     the rail as it stands (373), the rail then gives way to its designed width, and COMMS does not grow into the gap
{
  const s = station({ innerWidth: 1920, saved: 1166, crew: 373 });
  s.show();
  A.eq(s.chat(), 1166, 'maximized beside a 373 rail the chosen width fits');
  s.resize(1280);
  A.eq(s.chat(), 867, 'the smaller window fits COMMS beside the rail it has');
  s.crewTo(232);
  A.eq(s.chat(), 867, 'the rail giving way does not hand its room to COMMS');
  A.eq(s.over(), 0, 'and nothing is past the right edge');
}

// 10. the window shrinks while the seam is held (the candidate left 169px past the edge and SAVED it; 0.15.4 fitted)
{
  const s = station({ innerWidth: 1920, crew: 200 });
  s.show();
  s.down(xFor(1920, 360)); s.move(xFor(1920, 1209));
  A.eq(s.chat(), 1209, 'held at 1209 in a 1920 window');
  s.resize(1280);
  A.eq(s.over(), 0, 'a window that shrinks under a held seam keeps COMMS inside it');
  A.eq(s.chat(), 1040, 'at the most the smaller window can hold');
  s.up(xFor(1280, 1040));
  A.eq(s.saved(), 1040, 'and letting go saves the width that is on screen, not one past the edge');
  A.eq(s.over(), 0, 'nothing is cut after the seam is let go');
}

A.report('comms-width-fit.test');
