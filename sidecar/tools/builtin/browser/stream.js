/* sidecar/tools/builtin/browser/stream.js — STEP-IN streaming surface (CDP screencast + fallback
   capture loop), minimized-window un-minimize guard, human input dispatch, and page info. */
'use strict';

const { swallow, note: failNote } = require('../../../failopen.js');
const { macEditingCommands } = require('./launch-identity.js');

const CAST_FAST_MS = 140;
const CAST_IDLE_MS = 700;
const CAST_IDLE_AFTER = 12;

function makeStreamController(ctx) {
  const { page, sleep, deps, stationMetrics, getHeaded, getAttachPort, getCdp, getProcExited, getActiveSession, getOpenerSession } = ctx;

  let castOn = false, castHandler = null, castGen = 0, castKick = null, castSame = 0;
  /* the generation the screencast was LAST started for. The frame listener below is attached once per connection and
     outlives every start, so it must read the CURRENT generation, never one it captured (release review 2026-09-30:
     it kept the first start's, so after any restart every screencast frame was dropped and the view fell back to the
     slow capture loop — the "laggy" picture again). */
  let castLiveGen = 0;

  async function castSize(c) {
    try {
      const m = await c.send('Page.getLayoutMetrics', {});
      const v = (m && (m.cssVisualViewport || m.visualViewport)) || {};
      if (v.clientWidth > 0 && v.clientHeight > 0) return { width: Math.round(v.clientWidth), height: Math.round(v.clientHeight) };
    } catch (e) { failNote('browser.cast-size', e); }
    return { width: stationMetrics.width, height: stationMetrics.height };
  }

  /* SCREENCAST FIRST (2026-09-30, Andrew: the in-app browser was "SUPER laggy"). The capture loop polls a
     full screenshot every 140-700 ms. Chrome's screencast PUSHES a frame whenever the page repaints (up to the
     display rate, nothing while still), which is what makes a streamed browser feel live. Each frame carries its
     own CSS size, and — the headless=new trap — a frame whose size is not the page viewport's is
     dropped, never shown with the wrong geometry. If no usable frame arrives, the capture loop takes over. */
  let castRoot = null, castSession, castMode = null, castExpect = null, castGood = 0, castWatch = null;
  const castTarget = () => getActiveSession() || getOpenerSession() || undefined;

  async function startScreencast(c, gen) {
    const root = c.__cdp;
    if (castRoot !== root) {
      castRoot = root;
      root.on('Page.screencastFrame', (p, sid) => {
        // ACK every frame on the session that sent it, or Chrome stops sending
        root.send('Page.screencastFrameAck', { sessionId: p.sessionId }, sid).catch(swallow('browser.cast-ack'));
        if (!castOn || castMode !== 'screencast' || castLiveGen !== castGen || (sid || undefined) !== castSession) return;
        const m = p.metadata || {};
        const w = Math.round(m.deviceWidth || 0), h = Math.round(m.deviceHeight || 0);
        if (!(w > 0 && h > 0) || !p.data) return;
        if (castExpect && (Math.abs(w - castExpect.width) > 2 || Math.abs(h - castExpect.height) > 2)) return;
        castGood++;
        try { if (castHandler) castHandler({ data: p.data, mime: 'image/jpeg', width: w, height: h }); } catch (e) { failNote('browser.cast-frame', e); }
      });
    }
    castLiveGen = gen;
    castSession = castTarget();
    castExpect = await castSize(c);
    await root.send('Page.startScreencast', { format: 'jpeg', quality: 70, maxWidth: castExpect.width, maxHeight: castExpect.height, everyNthFrame: 1 }, castSession);
  }

  async function stopScreencast() {
    if (castWatch) { clearInterval(castWatch); castWatch = null; }
    if (castMode !== 'screencast' || !castRoot) return;
    try { await castRoot.send('Page.stopScreencast', {}, castSession); } catch (e) { failNote('browser.cast-stop', e); }
  }

  /* A MINIMIZED STATION WINDOW IS A DEAD PICTURE (Andrew 2026-10-02: "I can't interact with the browser whatsoever from
     the built in browser, I have to manually 'show window' and then I can control it"). Measured: with the station's
     Chrome window minimized the page is hidden and renders nothing — the in-app picture sat at 0 frames/s while the
     Commander's clicks and keys DID land, so the BROWSER window looked like a frozen mirror; SHOW WINDOW un-minimized
     it, which is why it then "worked". While the in-app picture is in use (a stream runs, or the Commander clicks into
     it) a minimized window is put back to normal — Windows keeps it behind the active app (no focus steal) and it
     renders again. Only our own headed window; never an attached browser. */
  let keepShownBusy = false;
  async function keepWindowShown() {
    // only over the connection that is already open: this must NEVER start (revive) a browser the Commander closed
    const c = getCdp();
    if (!getHeaded() || getAttachPort() !== null || keepShownBusy || !c || c.closed || getProcExited()) return false;
    keepShownBusy = true;
    try {
      const sid = getActiveSession() || getOpenerSession() || undefined;
      const w = await c.send('Browser.getWindowForTarget', {}, sid);
      if (w && w.bounds && w.bounds.windowState === 'minimized') {
        await c.send('Browser.setWindowBounds', { windowId: w.windowId, bounds: { windowState: 'normal' } }, sid);
        return true;
      }
    } catch (e) { failNote('browser.keep-shown', e); }
    finally { keepShownBusy = false; }
    return false;
  }

  function stopScreencastSafe() { if (castRoot) castRoot.send('Page.stopScreencast', {}, castSession).catch(swallow('browser.cast-stop')); }

  async function startCaptureLoop(c, gen) {
    castMode = 'capture';
    let last = '';
    // the first frame is taken before we return, so the window never opens on a blank screen
    const shoot = async () => {
      const size = await castSize(c);
      const r = await c.send('Page.captureScreenshot', { format: 'jpeg', quality: 72, captureBeyondViewport: false });
      if (!r || !r.data || !castOn || gen !== castGen) return;
      if (r.data === last) { castSame++; return; }
      last = r.data; castSame = 0;
      try { if (castHandler) castHandler({ data: r.data, mime: 'image/jpeg', width: size.width, height: size.height }); } catch (e) { failNote('browser.cast-frame', e); }
    };
    await shoot();
    (async () => {
      while (castOn && gen === castGen) {
        await new Promise(resolve => { const t = setTimeout(resolve, castSame >= CAST_IDLE_AFTER ? CAST_IDLE_MS : CAST_FAST_MS); castKick = () => { clearTimeout(t); resolve(); }; });
        castKick = null;
        if (!castOn || gen !== castGen || !getCdp() || castMode !== 'capture') break;
        try { await shoot(); } catch (_) { await sleep(CAST_IDLE_MS); }
      }
    })();
  }

  async function streamStart(onFrame) {
    const c = await page();
    await keepWindowShown();
    castHandler = typeof onFrame === 'function' ? onFrame : null;
    await stopScreencast();
    castOn = true; castSame = 0; castGood = 0;
    const gen = ++castGen;
    if (deps.screencast !== false) {
      try {
        castMode = 'screencast';
        await startScreencast(c, gen);
        // the tab can change under the stream (a popup adopted, a tab selected): follow it; and if the screencast
        // gives nothing usable within ~1.5 s, fall back to the capture loop rather than show a frozen picture
        let ticks = 0;
        castWatch = setInterval(() => {
          if (!castOn || gen !== castGen) { clearInterval(castWatch); castWatch = null; return; }
          ticks++;
          if (ticks % 3 === 0) keepWindowShown().catch(e => failNote('browser.keep-shown', e));   // minimized while watched (~1.5 s)
          if (castTarget() !== castSession) startScreencast(c, gen).catch(e => failNote('browser.cast-retarget', e));
          if (ticks === 3 && castGood === 0) { failNote('browser.cast-fallback', new Error('no screencast frames')); clearInterval(castWatch); castWatch = null; castMode = null; stopScreencastSafe(); startCaptureLoop(c, gen); }
        }, 500);
        return true;
      } catch (e) { failNote('browser.cast-start', e); castMode = null; }
    }
    await startCaptureLoop(c, gen);
    return true;
  }

  async function streamStop() {
    await stopScreencast();
    castOn = false; castHandler = null; castGen++; castMode = null;
    if (castKick) { try { castKick(); } catch (e) { failNote('browser.cast-kick', e); } }
    return true;
  }

  // One sanitized event from the handoff host (browser-handoff.js sanitizeInput owns the vocabulary).
  async function humanInput(ev) {
    const c = await page();
    ev = ev || {};
    // the Commander just acted: show the result at the fast cadence, starting now
    castSame = 0;
    if (castKick && !(ev.type === 'mouse' && ev.action === 'move')) { const k = castKick; castKick = null; setTimeout(k, 60); }
    if (ev.type === 'mouse') {
      if (ev.action === 'down') await keepWindowShown();   // clicking into the picture of a minimized window: show it first
      const type = ev.action === 'move' ? 'mouseMoved' : ev.action === 'down' ? 'mousePressed' : 'mouseReleased';
      const button = ev.action === 'move' ? (ev.button || 'none') : (ev.button || 'left');
      const buttons = button === 'left' ? 1 : button === 'right' ? 2 : button === 'middle' ? 4 : 0;
      await c.send('Input.dispatchMouseEvent', { type, x: ev.x, y: ev.y, button, buttons: ev.action === 'up' ? 0 : buttons, clickCount: ev.clickCount || 0, modifiers: ev.modifiers || 0 });
      return true;
    }
    if (ev.type === 'wheel') {
      await c.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: ev.x, y: ev.y, deltaX: ev.dx || 0, deltaY: ev.dy || 0, modifiers: ev.modifiers || 0 });
      return true;
    }
    if (ev.type === 'key') {
      const base = { key: ev.key, code: ev.code, windowsVirtualKeyCode: ev.keyCode || 0, nativeVirtualKeyCode: ev.keyCode || 0, modifiers: ev.modifiers || 0 };
      const commands = macEditingCommands(ev, deps.platform);
      if (commands) base.commands = commands;
      if (ev.action === 'up') await c.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base));
      else if (ev.text) await c.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyDown', text: ev.text, unmodifiedText: ev.text }, base));
      else await c.send('Input.dispatchKeyEvent', Object.assign({ type: 'rawKeyDown' }, base));
      return true;
    }
    if (ev.type === 'text') { await c.send('Input.insertText', { text: String(ev.text || '') }); return true; }
    throw new Error('unsupported handoff input');
  }

  // Where the page is, for the handoff header and the agent's resume line — browser history, not page script.
  async function pageInfo() {
    const c = await page();
    try {
      const h = await c.send('Page.getNavigationHistory', {});
      const cur = h && Array.isArray(h.entries) ? h.entries[h.currentIndex] : null;
      if (cur) return { url: String(cur.url || ''), title: String(cur.title || '') };
    } catch (e) { failNote('browser.page-info', e); }
    return { url: '', title: '' };
  }

  // Raise the station browser's window (the Commander asked to see it).
  async function bringToFront() { const c = await page(); await c.send('Page.bringToFront'); return true; }

  return { streamStart, streamStop, humanInput, pageInfo, bringToFront };
}

module.exports = { makeStreamController };
