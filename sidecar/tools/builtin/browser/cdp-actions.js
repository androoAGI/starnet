/* sidecar/tools/builtin/browser/cdp-actions.js — CDP page actions for makeCdpDriver:
   navigate, auto-wait settle, DOM snapshot/find/inspect/eval, synthetic input (click, type, press,
   hover, drag, select, scroll), tabs, intercept, emulation, file upload bridge, local test driver
   actions, console/wait/dialog/screenshot/pdf. */
'use strict';

const { note: failNote } = require('../../../failopen.js');
const { fenceExternal } = require('../../fence.js');
const Challenge = require('../browserchallenge.js');
const { pickRefusal, explainRefusal, pressPlan } = require('./launch-identity.js');
const {
  downloadClickReceipt,
  snapshotExpr,
  fieldExpr,
  pressProbeExpr,
  selectOptionExpr,
  inspectExpr,
  evalPublicExpr,
  testMouseMoveExpr,
  testStateExpr,
  getTextExpr,
  challengeStatusExpr,
  waitForExpr
} = require('./page-scripts.js');

function makeCdpActions(ctx) {
  const {
    connect, page, pinTab, alive, sleep, deps,
    SETTLE_POLL_MS, WAIT_DEFAULT_MS, WAIT_MAX_MS, WAIT_POLL_MS, INTERCEPT_TYPES, TARGET_GONE,
    stationMetrics, timeoutMs, navTimeoutMs,
    settleQuietPolls, settleNavBudgetMs, settleActionBudgetMs, settleEmptyGraceMs, settleMinObserveMs,
    downloadWaitMs, inputSleep, inputStateExpr, isolationCheckExpr, settleProbe, settleMarker, attachPort, initialProfileDir,
    getHeaded, getCdp, getNetworkProxy, setProxyFailed,
    getDownloadDir, getDownloads, getStationIdentity, clearNavTelemetry,
    inflight, runtimeConsoleSessions, getConsoleLog, getDialog, setDialog,
    frameSessions, pageSessions, mainLoaders, tabWaiters, chooserWaits, getRequestsStarted,
    getActiveSession, setActiveSession, getOpenerSession, getPageLost, bumpTabEpoch
  } = ctx;

  /* INTERCEPT state. The kinds currently blocked (by CDP resource type). Kinds live on the DRIVER,
     not per tab, because "block images" is a statement about the RUN's browsing posture — but CDP's
     Fetch domain is session-scoped, so applyIntercept walks every known tab session and selectTab
     re-applies to tabs adopted later. */
  let interceptKinds = [];
  /* EMULATION state, kept for two reasons: selectTab must re-apply it to a newly-focused tab
     (Emulation.* overrides are per-session too), and the tool must be able to report truthfully
     what is currently being emulated instead of guessing. */
  let emulation = null;

  /* INPUT CADENCE. One deterministic seed per run gives natural-looking bounded paths without
     ambient randomness, flaky tests, or unbounded latency. Long text is grouped into at most 40
     paced inserts, so a large form body cannot turn into minutes of artificial delay. */
  let inputSeed = 2166136261;
  for (const ch of String(deps.inputSeed || initialProfileDir)) {
    inputSeed ^= ch.charCodeAt(0); inputSeed = Math.imul(inputSeed, 16777619) >>> 0;
  }
  function inputRandom() {
    inputSeed ^= inputSeed << 13; inputSeed ^= inputSeed >>> 17; inputSeed ^= inputSeed << 5;
    return (inputSeed >>> 0) / 4294967296;
  }
  function inputBetween(min, max) { return Math.round(min + inputRandom() * (max - min)); }
  async function inputPause(min, max) { await inputSleep(inputBetween(min, max)); }
  let pointer = { x: 720, y: 450 };
  async function movePointer(c, target, button) {
    const start = { x: pointer.x, y: pointer.y };
    const dx = target.x - start.x, dy = target.y - start.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    const steps = Math.max(3, Math.min(9, Math.ceil(dist / 180) + inputBetween(2, 4)));
    const bend = (inputRandom() - 0.5) * Math.min(70, dist * 0.18);
    const nx = dist ? -dy / dist : 0, ny = dist ? dx / dist : 0;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps, eased = t * t * (3 - 2 * t);
      const arc = Math.sin(Math.PI * t) * bend;
      const x = Math.round(start.x + dx * eased + nx * arc);
      const y = Math.round(start.y + dy * eased + ny * arc);
      await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: button || 'none' });
      await inputPause(6, 18);
    }
    pointer = { x: target.x, y: target.y };
  }

  async function evalJS(expression, pinned) {
    const c = pinned || await page();
    const r = await c.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error('page eval failed: ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text || 'exception'));
    return r.result && r.result.value;
  }

  /* Wait for the page to go quiet. Returns true if it genuinely settled, false if the budget ran out
     or the settle marker was unavailable (a page that blocked the bootstrap, or a bare CDP endpoint).
     NEVER throws and NEVER waits past the budget: a wait helper that can hang would be worse than the
     fixed sleeps it replaces. `fallbackMs` is the legacy blind sleep used only when we cannot measure. */
  async function waitForSettle(c, opts) {
    opts = opts || {};
    const quietPolls = opts.quietPolls == null ? settleQuietPolls : opts.quietPolls;
    const budgetMs = opts.budgetMs || settleActionBudgetMs;
    // The budget is a TIMER, not a clock read — determinism law bans ambient time in backend logic,
    // and a timer expresses "stop waiting" just as well.
    let expired = false, observed = settleMinObserveMs <= 0;
    const timer = setTimeout(() => { expired = true; }, budgetMs);
    const minTimer = observed ? null : setTimeout(() => { observed = true; }, settleMinObserveMs);
    try {
      let lastN = null, stable = 0;
      for (;;) {
        let probe = null;
        try {
          const r = await c.send('Runtime.evaluate', { expression: settleProbe, returnByValue: true });
          probe = r && r.result && r.result.value;
        } catch (_) { probe = null; }
        // Marker absent (or a non-object answer from a stub endpoint): we cannot measure quiescence.
        if (!probe || typeof probe !== 'object' || probe.ok !== true) {
          const fb = Number(opts.fallbackMs || 0);
          if (fb > 0) await sleep(fb);
          return false;
        }
        stable = (lastN !== null && probe.n === lastN) ? stable + 1 : 0;
        lastN = probe.n;
        // A quiet DOM is not proof of a quiet page: an XHR can still be in flight with nothing
        // rendered yet. Wait for the network too — but a long-poll/SSE/websocket connection never
        // finishes, so a much longer run of DOM stillness releases us regardless.
        const netIdle = inflight.size === 0;
        if (observed && probe.ready === 'complete' && stable >= quietPolls && (netIdle || stable >= quietPolls * 3)) return true;
        if (expired) return false;                  // spend the budget, then proceed with what we have
        await sleep(SETTLE_POLL_MS);
      }
    } finally { clearTimeout(timer); if (minTimer) clearTimeout(minTimer); }
  }

  async function navigate(url) {
    const c = await page();
    clearNavTelemetry();   // this navigation's status and network log, never the previous page's
    /* A stalled navigation used to poison the WHOLE session. Page.navigate blocks until commit, so a slow
       or challenge-walled origin blew the 15s command budget and threw "CDP timeout: Page.navigate" - and
       because nothing ever cancelled it, the renderer stayed busy loading and the NEXT tool call
       (browser.snapshot's Runtime.evaluate) queued behind it and timed out too. A user hit exactly that
       pair on a listing page, which reads as "the browser is broken" rather than "that page did not load".
       Now: navigation gets its own larger budget, and on timeout we ALWAYS Page.stopLoading (best-effort,
       on a short budget of its own) so the session is usable for the very next call. */
    let navResult = null;
    const networkProxy = getNetworkProxy();
    const refusalMark = (networkProxy && typeof networkProxy.refusalMark === 'function') ? networkProxy.refusalMark() : 0;
    try {
      navResult = await c.send('Page.navigate', { url }, undefined, navTimeoutMs);
    } catch (e) {
      if (!/CDP timeout/.test(String(e && e.message))) throw e;
      try { await c.send('Page.stopLoading', {}, undefined, Math.min(timeoutMs, 5000)); } catch (e2) { failNote('browser.navigate.stop-loading', e2); }
      let host = url;
      try { host = new URL(url).host; } catch (e2) { failNote('browser.load-fail.host', e2); }
      throw new Error('the page did not finish loading within ' + Math.round(navTimeoutMs / 1000) + 's, so the ' +
        'navigation to ' + host + ' was stopped (the browser is still usable). The site may be slow, may be ' +
        'refusing automated browsers, or may be holding a challenge page. Try browser.get_text to see what ' +
        'did load, or reach the site through its API with web_request instead.');
    }
    // Replaces the blind 900ms sleep: wait for the page to actually go quiet, keeping the fixed sleep
    // only as the fallback for a page whose quiescence we cannot measure.
    await waitForSettle(c, { budgetMs: settleNavBudgetMs, fallbackMs: 900 });
    const finalUrl = await evalJS('location.href');
    /* A NAVIGATION THAT NEVER LOADED (#61). Page.navigate reports a network failure in errorText and the tab
       stays where it was — about:blank for a freshly launched browser. That errorText was ignored, so the caller
       read "about:blank" as a redirect and told the agent "blocked unsafe redirect: only http(s) URLs are
       allowed" (the Etsy report) while the real cause — here, a station proxy that had died — stayed hidden. */
    const navError = navResult && navResult.errorText ? String(navResult.errorText) : '';
    if (navError && !/^https?:/i.test(String(finalUrl || ''))) {
      let host = url;
      try { host = new URL(url).host; } catch (e) { failNote('browser.load-fail.host', e); }
      /* A TUNNEL FAILURE IS A REFUSAL, NOT A DEAD PROXY (the Etsy reports, 2026-10-08). Measured with real Chromium:
         ERR_TUNNEL_CONNECTION_FAILED is our LIVE proxy answering the CONNECT with a refusal (its DNS answer was
         private, the lookup failed, the address did not answer). Restarting the browser changes none of that, and
         "not answering" sent users hunting for a VPN or a remote gateway StarNet does not have. Name the reason. */
      const liveProxy = getNetworkProxy();
      const refusal = (attachPort === null && liveProxy && typeof liveProxy.refusalsSince === 'function' &&
        /ERR_TUNNEL_CONNECTION_FAILED/i.test(navError)) ? pickRefusal(liveProxy.refusalsSince(refusalMark), url) : null;
      if (refusal) {
        const why = explainRefusal(refusal);
        const err = new Error('could not load ' + host + ': ' + navError + ' - ' + why.text);
        err.code = why.code;
        err.navigationError = navError;
        err.refusal = refusal.reason;
        throw err;
      }
      const viaProxy = /ERR_PROXY|ERR_TUNNEL_CONNECTION_FAILED|ERR_MANDATORY_PROXY/i.test(navError);
      if (viaProxy && attachPort === null) setProxyFailed(true);   // alive() turns false: the session starts a fresh browser + proxy
      const err = new Error('could not load ' + host + ': ' + navError + (viaProxy
        ? ' - the station browser network proxy is not answering' + (attachPort === null ? '; StarNet is restarting the browser' : ' (this browser was started by an earlier StarNet session: run browser.reset)')
        : ''));
      err.code = viaProxy ? 'STATION_PROXY_DOWN' : 'NAVIGATION_FAILED';
      err.navigationError = navError;
      if (viaProxy && attachPort !== null) err.revealTools = ['browser.reset'];   // deferred: the hint must make it callable
      throw err;
    }
    if (deps.syntheticInputOnly !== false) {
      const isolation = await evalJS(isolationCheckExpr);
      if (!isolation || isolation.ready !== true) {
        // Fail closed before the caller can dispatch a click/user gesture. Pointer lock cannot
        // normally activate without that gesture, so an unsuccessful shim never gets driven.
        try { await c.send('Page.navigate', { url: 'about:blank' }); } catch (e) { failNote('browser.isolation.reset', e); }
        throw new Error('synthetic input isolation failed to install: ' + ((isolation && isolation.error) || 'unknown bootstrap failure'));
      }
    }
    return finalUrl;
  }

  /* Where an adopted iframe sits in the TOP page. Elements inside a frame report coordinates relative
     to that frame, so without this offset every click into an iframe would land somewhere else. If the
     offset cannot be determined the frame's elements are OMITTED rather than offered at coordinates we
     know are wrong — an invisible element is a gap, a mis-aimed one is a wrong action. */
  async function frameOffset(c, frameId) {
    try {
      const owner = await c.send('DOM.getFrameOwner', { frameId });
      if (!owner || !owner.backendNodeId) return null;
      const box = await c.send('DOM.getBoxModel', { backendNodeId: owner.backendNodeId });
      const quad = box && box.model && box.model.content;
      if (!quad || quad.length < 2) return null;
      return { x: Math.round(quad[0]), y: Math.round(quad[1]) };
    } catch (e) {
      if (e && e.code === 'TARGET_DETACHED') throw e;   // tab 0 itself went away: see evalIn
      return null;
    }
  }

  /* A failed read is "nothing readable" (null) - EXCEPT the tab itself going away. That error (the proxy's backstop
     or a page already lost) used to be swallowed here too, so browser.snapshot answered [] - an empty page - for a
     tab that no longer existed. It propagates; every other failure is noted and stays a null. */
  async function evalIn(c, expression, sessionId) {
    try {
      const r = await c.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
      if (r && r.exceptionDetails) return null;
      return r && r.result && r.result.value;
    } catch (e) {
      if (e && e.code === 'TARGET_DETACHED') throw e;
      failNote('browser.eval-in', e);
      return null;
    }
  }

  async function collectNodes(c, cap) {
    const expr = snapshotExpr(cap);
    const raw = await evalIn(c, expr);
    const out = Array.isArray(raw) ? raw : [];   // a non-array answer means 'nothing readable', not a crash
    let frameNo = 0;
    const activeSession = getActiveSession();
    const openerSession = getOpenerSession();
    // Out-of-process frames are tracked per driver, not per tab, so only merge them while the
    // ORIGINAL tab is active — attributing tab 0's frames to tab 2 would be exactly the
    // wrong-DOM failure this design exists to avoid.
    for (const [sid, frameId] of ((activeSession && activeSession !== openerSession) ? [] : frameSessions)) {
      if (out.length >= cap) break;
      frameNo++;
      const off = await frameOffset(c, frameId);
      if (!off) continue;
      const nodes = (await evalIn(c, expr, sid)) || [];
      for (const n of nodes) {
        if (out.length >= cap) break;
        out.push(Object.assign({}, n, { x: n.x + off.x, y: n.y + off.y, frame: frameNo }));
      }
    }
    return out;
  }

  async function snapshot(limit) {
    const c = await page();
    const cap = Math.max(1, Math.min(200, Number(limit || 80)));
    let out = await collectNodes(c, cap);
    /* AUTO-WAIT + RE-READ. DOM quiescence cannot see the future: a page whose framework renders from
       a setTimeout is genuinely STILL at load time, goes quiet, and only then paints. That is exactly
       the reported symptom — an empty snapshot the agent reports as "no interactive elements".
       An empty page is already a dead end, so it is the one case worth paying for: wait a bounded
       grace and look once more. A page that HAS content pays nothing. */
    if (!out.length && settleEmptyGraceMs > 0) {
      await sleep(settleEmptyGraceMs);
      await waitForSettle(c, { budgetMs: settleActionBudgetMs });
      out = await collectNodes(c, cap);
    }
    return out.map((n, i) => Object.assign({}, n, { index: i }));
  }

  // Every mutating action settles before it returns, so the NEXT snapshot/get_text reads the DOM the
  // action produced rather than the one it replaced.
  function center(node) {
    return { x: node.x + Math.max(1, Math.floor(node.w / 2)), y: node.y + Math.max(1, Math.floor(node.h / 2)) };
  }

  /* Tab 0 is always the ORIGINAL target (sessionId null); adopted tabs follow in the order they
     appeared. Switching is explicit and never implicit — a multi-target driver's worst failure is
     silently reading the wrong DOM, so nothing moves the agent between tabs on its own. */
  function tabSessions() { return [getOpenerSession()].concat(Array.from(pageSessions.keys())); }

  // Every input action below runs on a pinTab() channel: the tab it started on, or a refusal (see pinTab).
  async function click(node, opts) { return clickOn(await pinTab(), node, opts); }
  async function clickOn(c, node, opts) {
    // opts.place (the tool layer's run path object): names the saved download so THIS run's fs.read opens it
    const place = opts && typeof opts.place === 'function' ? opts.place : null;
    const downloads = getDownloads();
    const downloadDir = getDownloadDir();
    const downloadCursor = downloads ? downloads.cursor() : 0;
    const tabsBefore = new Set(pageSessions.keys());
    const x = node.x + Math.max(1, Math.floor(node.w / 2));
    const y = node.y + Math.max(1, Math.floor(node.h / 2));
    await movePointer(c, { x, y }, 'none');
    await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await inputPause(35, 90);
    await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    await waitForSettle(c, { budgetMs: settleActionBudgetMs });
    // Do not make every click ten seconds slower. A wait is justified only when Chromium proved this
    // click started a download; then the terminal event plus an on-disk stat produce the receipt.
    if (downloads && downloads.startedAfter(downloadCursor)) {
      // the saved path (or the folder to check) as THIS run's fs.read resolves it (downloadClickReceipt)
      return downloadClickReceipt(await downloads.waitAfter(downloadCursor, downloadWaitMs), { place, downloadDir });
    }
    /* A popup the page opened (window.open: a checkout, SSO, a PDF viewer) is adopted as a NEW tab, and switching is
       never implicit - so "clicked" alone left the agent reading the old page, unaware the result was elsewhere. */
    const sessions = tabSessions();
    const opened = sessions.findIndex((sid, i) => i > 0 && !tabsBefore.has(sid));
    if (opened > 0) {
      const here = Math.max(0, sessions.indexOf(getActiveSession() || getOpenerSession()));
      return 'clicked\nThis click opened a NEW tab (index ' + opened + '). You are still on tab ' + here
        + '; use browser.tab_select ' + opened + ' to read it (browser.tabs lists every tab).';
    }
    return 'clicked';
  }

  // quiet (the read-back): any failure is "nothing to report"; otherwise a closed tab still fails the action
  async function probeField(c, mode, pt, quiet) {
    const ask = async (sid) => {
      try {
        const r = await c.send('Runtime.evaluate', { expression: fieldExpr(mode, sid === undefined ? pt : null), returnByValue: true }, sid, 5000);
        const v = r && !r.exceptionDetails && r.result && r.result.value;
        return v && v.starnetField === 1 ? v : null;
      } catch (e) {
        if (!quiet && e && (e.code === 'REF_TAB_CLOSED' || e.code === 'TARGET_DETACHED')) throw e;
        return null;
      }
    };
    const top = await ask(undefined);
    const activeSession = getActiveSession();
    const openerSession = getOpenerSession();
    // out-of-process frames belong to the ORIGINAL tab only (see collectNodes)
    if (!top || !top.cross || (activeSession && activeSession !== openerSession)) return top;
    for (const [sid] of frameSessions) {
      const f = await ask(sid);
      if (f && f.focused && f.hasFocus) return f;
    }
    return top;
  }

  function fieldLine(f, verb) {
    if (!f || !f.kind) return '';
    const what = (f.kind === 'editable' ? 'the editor ' : 'the field ') + verb + ' ' + f.length + ' character' + (f.length === 1 ? '' : 's');
    if (f.password) return what + ' (a password field: its value is not shown)';
    return what + (f.length > 200 ? ', the first 200 of them: ' : ': ')
      + fenceExternal(JSON.stringify(f.preview), 'field value read back from the controlled browser');
  }

  /* CLEAR + READ-BACK (2026-11-30: a customer on Windows 0.15.4, and GH #189's TikTok caption editor). type() inserts
     at the caret its focusing click left, so 'new' into a field holding 'old' became 'oldnew' and the call still said
     "typed" — the agent could neither replace a prefilled field nor see that it had not. `clear` selects the focused
     field's whole content (select() for an input/textarea, a range over a contenteditable's editing host) so the
     insert REPLACES it; an empty replacement deletes the selection with one Backspace. Every type then reads the
     settled field back. Deep focus is followed through open shadow roots and same-origin frames; a cross-origin
     frame is asked through its own adopted session. A disabled field takes no focus, so the click point names it. */
  async function type(node, text, opts) {
    const clear = !!(opts && opts.clear);
    const c = await pinTab();
    await clickOn(c, node);   // the focusing click rides the SAME pin: one tab for the whole action
    const chars = Array.from(String(text || ''));
    let said = 'typed';
    if (clear) {
      const f = await probeField(c, 'select', center(node));
      if (f && f.kind && (f.disabled || f.readonly)) {
        return 'not typed: the field is ' + (f.disabled ? 'disabled' : 'read-only') + ', so nothing was cleared or typed\n' + fieldLine(f, 'still holds');
      }
      if (!f || !f.kind || !f.focused) {
        return 'not typed: clicking that ref did not put the cursor in a text field, so nothing was cleared or typed. '
          + 'Take a fresh browser.snapshot and target the input itself.';
      }
      if (!chars.length) {
        for (const step of ['rawKeyDown', 'keyUp']) {
          await c.send('Input.dispatchKeyEvent', { type: step, key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8 });
          if (step === 'rawKeyDown') await inputPause(25, 70);
        }
      }
      said = chars.length ? 'typed (replacing what the field held)' : 'typed: cleared the field';
    }
    const paced = Math.min(chars.length, 40);
    let at = 0;
    try {
      for (let i = 0; i < paced; i++) {
        const take = Math.ceil((chars.length - at) / (paced - i));
        await c.send('Input.insertText', { text: chars.slice(at, at + take).join('') });
        at += take;
        if (i + 1 < paced) await inputPause(25, 70);
      }
    } catch (e) {
      // say how much of the text reached the tab it was meant for before that tab went away
      if (e && (e.code === 'REF_TAB_CLOSED' || e.code === 'TARGET_DETACHED')) e.message = at + ' of ' + chars.length + ' characters were typed before the tab closed; ' + e.message;
      throw e;
    }
    await waitForSettle(c, { budgetMs: settleActionBudgetMs });
    const line = fieldLine(await probeField(c, 'read', null, true), 'now holds');
    return line ? said + '\n' + line : said;
  }

  /* What a key press did, as the page shows it (plan 2.3b). The answer names only what was SEEN: the document
     (a new page = a new timeOrigin), its address, whether the DOM changed, and where focus sits (followed through
     open shadow roots and same-origin frames; `path` is a structural position used only to tell "same element"
     from "another one", and is never shown). Page-authored words in the focus description are fenced. */
  const PRESS_PROBE = pressProbeExpr(settleMarker);
  async function pressProbe(c) {
    try {
      const r = await c.send('Runtime.evaluate', { expression: PRESS_PROBE, returnByValue: true }, undefined, 5000);
      const v = r && !r.exceptionDetails && r.result && r.result.value;
      return v && v.starnetPress === 1 ? v : null;
    } catch (e) {
      if (e && (e.code === 'REF_TAB_CLOSED' || e.code === 'TARGET_DETACHED')) throw e;
      return null;
    }
  }

  async function press(key) {
    const plan = pressPlan(key == null || key === '' ? 'Enter' : key, deps.platform);
    if (!plan.ok) return 'not pressed: ' + plan.reason + '. Nothing was sent to the page.';
    const c = await pinTab();
    const tabsBefore = new Set(pageSessions.keys());
    const dialogBefore = getDialog();
    const before = await pressProbe(c);
    const fieldBefore = before ? await probeField(c, 'read', null, true) : null;
    /* A key handler that opens alert()/confirm() holds Chrome's acknowledgement of that key event until the dialog
       is answered, so awaiting it would hang the call until the CDP timeout. Each event therefore races the
       dialog: once one opens, the rest of the key-ups are still sent (queued behind the dialog, so no key stays
       held) and the answer names the dialog. */
    const dialogOpened = () => { const cur = getDialog(); return !!cur && cur !== dialogBefore; };
    const dialogLine = () => 'pressed ' + plan.label + '\nThe page opened a JavaScript ' + getDialog().type
      + ' dialog in answer to the key; it waits for an answer (browser.dialog accept or dismiss) and the page cannot be read until then.';
    const sendRacing = async (ev) => {
      let done = false, failed = null;
      c.send('Input.dispatchKeyEvent', ev).then(() => { done = true; }, e => { done = true; failed = e; });
      while (!done) { if (dialogOpened()) return false; await sleep(30); }
      if (failed) throw failed;
      return true;
    };
    const flushUps = () => { for (const ev of plan.ups) c.send('Input.dispatchKeyEvent', ev).catch(e => failNote('browser.press.key-up-behind-dialog', e)); };
    for (const ev of plan.downs) if (!(await sendRacing(ev))) { flushUps(); return dialogLine(); }
    await inputPause(25, 70);
    for (let i = 0; i < plan.ups.length; i++) {
      if (!(await sendRacing(plan.ups[i]))) {
        for (const ev of plan.ups.slice(i + 1)) c.send('Input.dispatchKeyEvent', ev).catch(e => failNote('browser.press.key-up-behind-dialog', e));
        return dialogLine();
      }
    }
    const lines = ['pressed ' + plan.label];
    if (dialogOpened()) return dialogLine();
    // Enter/Escape routinely submit or dismiss, so a keypress gets a navigation-sized budget.
    await waitForSettle(c, { budgetMs: settleNavBudgetMs });
    if (dialogOpened()) return dialogLine();
    const sessions = tabSessions();
    const opened = sessions.findIndex((sid, i) => i > 0 && !tabsBefore.has(sid));
    if (opened > 0) {
      const here = Math.max(0, sessions.indexOf(getActiveSession() || getOpenerSession()));
      lines.push('This key opened a NEW tab (index ' + opened + '). You are still on tab ' + here + '; use browser.tab_select ' + opened + ' to read it.');
    }
    const after = await pressProbe(c);
    // a page (or a bare CDP endpoint) that cannot be read: the answer claims nothing beyond the key itself
    if (!before || !after) return lines.join('\n');
    const seen = [];
    const newDoc = after.t !== before.t;
    if (newDoc) seen.push('a new page loaded' + (after.href !== before.href ? ' at another address' : ' (same address)'));
    else if (after.href !== before.href) seen.push('the address changed without a new page loading');
    // the settle marker's mutation count: markup only (a field's typed value is not markup; it is read back below)
    else seen.push(before.n < 0 ? 'the address did not change' : after.n !== before.n ? 'the page markup changed' : 'the page markup did not change');
    if (!newDoc) {
      if (!after.focus) seen.push(before.focus ? 'focus left the element it was on (nothing is focused now)' : 'nothing is focused');
      else seen.push(!before.focus ? 'focus moved onto an element' : after.path === before.path ? 'focus stayed on the same element' : 'focus moved to another element');
    } else if (after.focus) seen.push('an element of the new page has focus');
    lines.push('Seen after the key: ' + seen.join('; ') + '.');
    const shown = {};
    if (newDoc || after.href !== before.href) shown.address = after.href;
    if (after.focus) shown.focus = after.focus;
    if (Object.keys(shown).length) lines.push(fenceExternal(JSON.stringify(shown), 'page address and focused element read back from the controlled browser'));
    if (!newDoc) {
      const f = await probeField(c, 'read', null, true);
      if (f && f.kind && f.focused) {
        // "now holds" only when the SAME field's text changed; a field focus moved onto simply "holds"
        const sameField = !!before.focus && after.path === before.path && !!fieldBefore && !!fieldBefore.kind && fieldBefore.focused;
        const sameText = sameField && fieldBefore.length === f.length && fieldBefore.preview === f.preview;
        lines.push(fieldLine(f, !sameField ? 'holds' : sameText ? 'still holds' : 'now holds'));
      }
    }
    return lines.join('\n');
  }

  /* Hover is not a nicety: menus, tooltips and disclosure widgets render their real targets only on
     mouseover, so without it whole navigations are unreachable from a snapshot. */
  async function hover(node) {
    const c = await pinTab();
    const p = center(node);
    await movePointer(c, p, 'none');
    await waitForSettle(c, { budgetMs: settleActionBudgetMs });
    return 'hovered';
  }

  /* HTML5 drag-and-drop needs intermediate move events — a press/release pair at two points is
     ignored by every library that listens for dragover. */
  async function drag(from, to) {
    const c = await pinTab();
    const a = center(from), b = center(to);
    await movePointer(c, a, 'none');
    await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: a.x, y: a.y, button: 'left', clickCount: 1 });
    await inputPause(45, 100);
    await movePointer(c, b, 'left');
    await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b.x, y: b.y, button: 'left', clickCount: 1 });
    await waitForSettle(c, { budgetMs: settleActionBudgetMs });
    return 'dragged';
  }

  /* A <select> cannot be driven by synthetic clicks — the popup is native chrome, outside the page.
     Set the value and fire the events a framework listens for. The agent supplies only a VALUE, never
     code: it is embedded as a JS string literal, so no page script can be composed from tool input. */
  async function selectOption(node, value) {
    const c = await pinTab();
    const p = center(node);
    const r = await evalJS(selectOptionExpr(p, value), c);
    await waitForSettle(c, { budgetMs: settleActionBudgetMs });
    return r;
  }

  /* The viewport was pinned to the launch flag --window-size=1440,900, so mobile layouts and
     responsive breakpoints were simply unreachable. */
  async function viewport(width, height, opts) {
    opts = opts || {};
    const c = await page();
    await c.send('Emulation.setDeviceMetricsOverride', {
      width: Math.max(1, Math.round(Number(width) || 0)),
      height: Math.max(1, Math.round(Number(height) || 0)),
      deviceScaleFactor: Number(opts.scale) > 0 ? Number(opts.scale) : 1,
      mobile: opts.mobile === true
    });
    await waitForSettle(c, { budgetMs: settleActionBudgetMs });
    return Math.round(Number(width) || 0) + 'x' + Math.round(Number(height) || 0);
  }

  /* PDF — Page.printToPDF renders the CURRENT document (whole page, not the viewport crop a
     screenshot gives). It can legitimately take longer than an ordinary command on a long page, so
     it gets the navigation-class budget. Headed Chrome builds that refuse the command reject the
     CDP call; the caller reports that honestly rather than synthesizing an empty file. */
  async function pdf(opts) {
    opts = opts || {};
    const c = await page();
    const r = await c.send('Page.printToPDF', { printBackground: true, landscape: opts.landscape === true }, undefined, navTimeoutMs);
    return (r && r.data) || '';
  }

  /* Fetch.enable's patterns pre-filter by resource type, so only requests of BLOCKED kinds ever
     pause — everything else flows with zero interception overhead. Session-scoped, hence the walk
     over every known tab session; disabling walks the same set so no background tab keeps blocking. */
  async function applyIntercept(c) {
    for (const sid of tabSessions()) {
      const sessionId = sid === null ? undefined : sid;
      try {
        if (!interceptKinds.length) await c.send('Fetch.disable', {}, sessionId);
        else await c.send('Fetch.enable', { patterns: interceptKinds.map(k => ({ urlPattern: '*', resourceType: INTERCEPT_TYPES[k], requestStage: 'Request' })) }, sessionId);
      } catch (e) { failNote('browser.intercept.apply', e); }
    }
  }

  async function intercept(kinds) {
    const list = (Array.isArray(kinds) ? kinds : []).map(k => String(k || '').trim().toLowerCase()).filter(Boolean);
    const bad = list.filter(k => !INTERCEPT_TYPES[k]);
    if (bad.length) throw new Error('browser.intercept: unknown kind(s): ' + bad.join(', ') + ' (supported: ' + Object.keys(INTERCEPT_TYPES).join(', ') + ')');
    interceptKinds = Array.from(new Set(list));
    await applyIntercept(await page());
    return interceptKinds.slice();
  }

  /* EMULATION. Overrides are all-or-nothing per call for the fields given; reset returns an owned
     browser to its station identity (not Chromium's HeadlessChrome default). Attached Chrome still
     clears to its real identity because stationIdentity is intentionally never created there. */
  async function applyEmulation(c) {
    const e = emulation;
    if (!e) {
      try {
        if (attachPort === null && !getHeaded()) await c.send('Emulation.setDeviceMetricsOverride', stationMetrics);
        else await c.send('Emulation.clearDeviceMetricsOverride', {});
      } catch (err) { failNote('browser.emulation.metrics-reset', err); }
      try { await c.send('Emulation.setTouchEmulationEnabled', { enabled: false }); } catch (err) { failNote('browser.emulation.touch-reset', err); }
      try { await c.send('Emulation.setUserAgentOverride', getStationIdentity() || { userAgent: '' }); } catch (err) { failNote('browser.emulation.ua-reset', err); }
      try { await c.send('Emulation.setLocaleOverride', {}); } catch (err) { failNote('browser.emulation.locale-reset', err); }
      try { await c.send('Emulation.setTimezoneOverride', { timezoneId: '' }); } catch (err) { failNote('browser.emulation.tz-reset', err); }
      return;
    }
    if (e.width && e.height) await c.send('Emulation.setDeviceMetricsOverride', { width: e.width, height: e.height, deviceScaleFactor: e.scale || 1, mobile: e.mobile === true });
    if (e.touch != null) { try { await c.send('Emulation.setTouchEmulationEnabled', { enabled: e.touch === true }); } catch (err) { failNote('browser.emulation.touch', err); } }
    if (e.userAgent || e.locale) await c.send('Emulation.setUserAgentOverride', Object.assign({ userAgent: e.userAgent || '' }, e.locale ? { acceptLanguage: e.locale } : {}));
    if (e.locale) { try { await c.send('Emulation.setLocaleOverride', { locale: e.locale }); } catch (err) { failNote('browser.emulation.locale', err); } }
    if (e.timezone) await c.send('Emulation.setTimezoneOverride', { timezoneId: e.timezone });
  }

  async function emulate(next) {
    emulation = next || null;
    const c = await page();
    await applyEmulation(c);
    await waitForSettle(c, { budgetMs: settleActionBudgetMs });
    return emulation ? Object.assign({}, emulation) : null;
  }

  /* INSPECT — the bounded half of "page eval".
     The audit's real complaint about the loopback-only eval gate was concrete: no computed style, no
     data-* attributes, no shadow DOM. Those are READS, and they do not need arbitrary code. This
     returns them as structured data from a FIXED expression, so it is available on any page with no
     eval gate at all - and it can never reach cookies or storage, which is where the risk actually
     lives. */
  async function inspect(node) {
    const p = center(node);
    return evalJS(inspectExpr(p));
  }

  /* PUBLIC PAGE EVAL — allowed only while the EPHEMERAL profile is in use.
     Results come back JSON-serialized: an object graph (a Window, a DOM node) would either blow up
     CDP serialization or hand the model a reference it cannot use. */
  async function evalPublic(expression) {
    return evalJS(evalPublicExpr(expression));
  }

  /* Popup adoption is delivered by Target.attachedToTarget, not by a page mutation. Callers that
     must act on a newly opened tab need a bounded observation of that event; repeatedly sampling
     tabs() guesses at scheduler speed and becomes flaky when the full QA suite is loading Chromium.
     This resolves on the actual state transition and returns false on timeout, so a missing popup is
     still an honest failure rather than an ever-widening sleep. */
  async function waitForTabCount(count, budgetMs) {
    const wanted = Math.max(1, Math.floor(Number(count) || 1));
    const budget = Math.max(250, Math.min(WAIT_MAX_MS, Number(budgetMs || WAIT_DEFAULT_MS)));
    if (tabSessions().length >= wanted) return true;
    return await new Promise(resolve => {
      let timer = null, done = false;
      const finish = ok => {
        if (done) return;
        done = true;
        tabWaiters.delete(wake);
        if (timer) clearTimeout(timer);
        resolve(ok);
      };
      const wake = () => {
        if (tabSessions().length >= wanted) finish(true);
      };
      tabWaiters.add(wake);
      timer = setTimeout(() => finish(tabSessions().length >= wanted), budget);
      wake();
    });
  }

  async function tabs() {
    const c = await page();
    const out = [];
    const sessions = tabSessions();
    const current = getActiveSession() || getOpenerSession() || null;
    for (let i = 0; i < sessions.length; i++) {
      const sid = sessions[i];
      const info = await evalIn(c, '({ url: location.href, title: document.title })', sid === null ? undefined : sid);
      out.push({
        index: i,
        url: (info && info.url) || '(unknown)',
        title: (info && info.title) || '',
        active: current === sid
      });
    }
    return out;
  }

  async function selectTab(index) {
    const sessions = tabSessions();
    const i = Number(index);
    if (!Number.isInteger(i) || i < 0 || i >= sessions.length) throw new Error('no such tab: ' + index + ' (there are ' + sessions.length + ')');
    /* Tab 0 is selected as null ("whatever tab 0 is"), never by its session id: openerLost only clears a selection
       of the PROMOTED tab, so a stored opener id outlived its tab and wedged the driver on a dead session (every
       navigate "Session with given id not found", tabs() with no active tab, snapshot reading as an empty page). */
    setActiveSession(i === 0 ? null : sessions[i]);
    const c = await page();
    /* Intercept and emulation are session-scoped in CDP but run-scoped in intent: a tab adopted
       after they were set (a popup, a target=_blank checkout) has neither. Re-applying on focus is
       what keeps "block images" true on the tab the agent is actually driving. */
    if (interceptKinds.length) { try { await applyIntercept(c); } catch (e) { failNote('browser.tab.apply-intercept', e); } }
    if (emulation) { try { await applyEmulation(c); } catch (e) { failNote('browser.tab.apply-emulation', e); } }
    await waitForSettle(c, { budgetMs: settleActionBudgetMs });
    return (await evalIn(c, 'location.href')) || '(unknown)';
  }

  async function closeTab(index) {
    const sessions = tabSessions();
    const i = Number(index);
    if (i === 0) throw new Error('the first tab cannot be closed');
    if (!Number.isInteger(i) || i < 0 || i >= sessions.length) throw new Error('no such tab: ' + index);
    const sid = sessions[i];
    const targetId = pageSessions.get(sid);
    pageSessions.delete(sid);
    if (getActiveSession() === sid) { setActiveSession(null); bumpTabEpoch(); }   // never leave the driver on a dead session (nor its refs aimed at tab 0)
    const c = await connect();
    if (targetId) { try { await c.send('Target.closeTarget', { targetId }); } catch (e) { failNote('browser.tab.close-target', e); } }
    return 'closed tab ' + i;
  }

  async function forward() {
    await evalJS('history.forward()');
    await waitForSettle(await page(), { budgetMs: settleNavBudgetMs, fallbackMs: 500 });
    return evalJS('location.href');
  }

  /* #104: click a control with the file chooser intercepted, and answer with the input the PAGE opened (a backend node id),
     or null when the click opened none (browser-upload.js clickForChooser). The chooser stays intercepted only for this
     click: no dialog shows, and a later real click behaves as usual. THE GRACE covers a page whose handler opens the
     chooser after a tick, and a loaded box where Chrome's event trails the click's own answer: only a control that
     opens nothing waits it out. ONE CLICK PER TAB: interception is the tab's, so a second upload clicking on the same
     tab would turn it off under the first; it is refused, and uploads on other tabs do not touch each other. */
  const CHOOSER_GRACE_MS = 2000;
  const chooserBoundMs = Math.min(timeoutMs, Math.max(8000, settleActionBudgetMs + 5000));
  function pageFileChooser(pinned, node) {
    const key = pinned.sid || '';
    if (chooserWaits.has(key)) throw Object.assign(new Error('another browser.upload is clicking on this tab; no file was selected. Try again when it has finished'), { notClicked: true });
    return require('../browser-upload.js').clickForChooser({ cdp: pinned, node, click: clickOn, graceMs: CHOOSER_GRACE_MS, boundMs: chooserBoundMs,
      listen: handlers => { chooserWaits.set(key, handlers); return () => { chooserWaits.delete(key); }; } });
  }

  // #104: the pinned tab owns selection and its readback; never guess remote upload completion.
  // a page's own answer about its document is bounded: a busy renderer answers nothing, and "unknown" is the answer then
  const DOC_READ_MS = Math.min(2000, timeoutMs);
  async function upload(node, absPaths, expectedFiles) {
    const pinned = await pinTab();
    /* THE PAGE THE FILES GO INTO (review round 6): its main frame's loaderId, read BEFORE the hand-off (a form that
       submits on change navigates during it). Every new document gets a new loaderId, so the tool layer can tell
       when this page is gone and drop the staged copies it was handed (uploadDocAlive). Bounded (DOC_READ_MS): a page
       that cannot say is a page this driver cannot name, and its copy lives only until the reply ends. */
    let doc = null;
    try {
      const t = await pinned.send('Page.getFrameTree', {}, undefined, DOC_READ_MS);
      const f = t && t.frameTree && t.frameTree.frame;
      if (f && f.loaderId) doc = { sid: pinned.sid || null, loader: String(f.loaderId) };
    } catch (e) { failNote('browser.upload.doc', e); }
    try {
      const receipt = await require('../browser-upload.js').selectFiles({ cdp: pinned, node, paths: absPaths, expected: expectedFiles, openChooser: pageFileChooser, requestsSeen: () => getRequestsStarted(),
        settle: c => waitForSettle(c, { budgetMs: settleActionBudgetMs }) });
      return doc ? Object.assign({}, receipt, { doc }) : receipt;
    } catch (e) {
      // a failed hand-off still names its page, so the tool can empty that page's inputs before it drops the copies (m1)
      if (doc && e && typeof e === 'object') e.uploadDoc = doc;
      throw e;
    }
  }

  // cancel a selection (hand the input an empty FileList) when the staged copy changed around the hand-off
  async function clearUpload(node) { return require('../browser-upload.js').clearFiles({ cdp: await pinTab(), node }); }

  /* the page an upload went into (upload's doc): true while it is still that tab's document; false once it navigated
     or its tab or browser is gone; null when it cannot be told in time. ROBUST (review round 7 minor 4; P1 keeps a
     copy while its page lives, so a wrong "gone" deletes a file the person is about to submit): the browser's own
     facts first (the browser alive, the tab's session open, the main document Chrome last reported for that tab:
     mainLoaders), and only when no event has spoken, the page's renderer, bounded (DOC_READ_MS). A timeout or any
     other failure to read is null, never false. */
  async function uploadDocAlive(doc) {
    if (!doc || !doc.loader) return null;
    const cdp = getCdp();
    if (!cdp || !alive()) return false;
    const sid = doc.sid || undefined;
    if (sid ? (sid !== getOpenerSession() && !pageSessions.has(sid)) : getPageLost()) return false;   // its tab closed
    const shown = mainLoaders.get(sid || '');
    if (shown) return shown === String(doc.loader);
    let t;
    try { t = await cdp.send('Page.getFrameTree', {}, sid, DOC_READ_MS); }
    catch (e) {
      const m = String((e && e.message) || '');
      if (TARGET_GONE.test(m) || /CDP connection closed/.test(m)) return false;
      failNote('browser.upload.doc-alive', e);
      return null;
    }
    const f = t && t.frameTree && t.frameTree.frame;
    return f && f.loaderId ? String(f.loaderId) === String(doc.loader) : null;
  }

  // empty every file input of that page holding one of `paths` (by the File's own path: DOM.getFileInfo), whatever
  // ref, scroll or layout it has now, and only while it still holds those very Files (Codex A3-LIFE-01). opts.signal:
  // the registry stopped waiting, so nothing is changed after it. -> { cleared, gone? }
  async function clearStagedInputs(doc, paths, opts) {
    const Up = require('../browser-upload.js');
    const signal = opts && opts.signal;
    if (!doc) return Up.clearFilesHolding({ cdp: await pinTab(), paths, caseless: process.platform === 'win32', signal });
    if (await uploadDocAlive(doc) === false) return { cleared: 0, gone: true };   // that page is gone: no input of it is left
    const sid = doc.sid || undefined;
    const cdp = getCdp();
    return Up.clearFilesHolding({ cdp: { send: (m, p) => cdp.send(m, p, sid) }, paths, caseless: process.platform === 'win32', signal });
  }

  async function testInput(action) {
    const a = Object.assign({}, action || {});
    const c = await page();
    const kind = String(a.action || '');
    const code = String(a.key || a.code || '');
    const key = code.indexOf('Key') === 0 ? code.slice(3).toLowerCase()
      : code.indexOf('Digit') === 0 ? code.slice(5) : (code || '');
    if (kind === 'key_down' || kind === 'key_up') {
      await c.send('Input.dispatchKeyEvent', { type: kind === 'key_down' ? 'keyDown' : 'keyUp', key, code });
      return kind + ' ' + code;
    }
    if (kind === 'key_press') {
      await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code });
      await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code });
      if (/^Escape$/i.test(code || key)) await evalJS('document.exitPointerLock()');
      return 'key_press ' + code;
    }
    const x = Number(a.x) || 0, y = Number(a.y) || 0;
    const button = String(a.button || 'left');
    if (kind === 'mouse_move' && (a.dx != null || a.dy != null)) {
      // Pointer lock is emulated, so synthesize relative motion in the page realm. The game
      // receives movementX/Y while no platform cursor exists to confine or warp.
      const dx = Number(a.dx) || 0, dy = Number(a.dy) || 0;
      await evalJS(testMouseMoveExpr(inputStateExpr, x, y, dx, dy));
      return 'mouse_move relative ' + dx + ',' + dy;
    }
    if (kind === 'mouse_move') {
      await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
      return 'mouse_move ' + x + ',' + y;
    }
    if (kind === 'mouse_down' || kind === 'mouse_up') {
      await c.send('Input.dispatchMouseEvent', { type: kind === 'mouse_down' ? 'mousePressed' : 'mouseReleased', x, y, button, clickCount: 1 });
      return kind + ' ' + button;
    }
    if (kind === 'click') {
      await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount: 1 });
      await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: 1 });
      return 'click ' + x + ',' + y;
    }
    throw new Error('unsupported synthetic browser input action: ' + kind);
  }

  async function testEval(expression) { return evalJS(String(expression || '')); }
  async function testState(selector) { return evalJS(testStateExpr(inputStateExpr, selector)); }

  // Scrolling is what triggers lazy-load / infinite-scroll, so it settles too — otherwise the very
  // content the scroll was meant to reveal is missing from the next snapshot.
  async function scroll(x, y) {
    const c = await pinTab();
    const totalX = Number(x) || 0, totalY = Number(y) || 0;
    const steps = inputBetween(3, 6);
    let sentX = 0, sentY = 0;
    for (let i = 1; i <= steps; i++) {
      const nextX = Math.round(totalX * i / steps), nextY = Math.round(totalY * i / steps);
      await c.send('Input.dispatchMouseEvent', {
        type: 'mouseWheel', x: pointer.x, y: pointer.y,
        deltaX: nextX - sentX, deltaY: nextY - sentY
      });
      sentX = nextX; sentY = nextY;
      if (i < steps) await inputPause(20, 55);
    }
    await waitForSettle(c, { budgetMs: settleActionBudgetMs });
    return 'scrolled';
  }

  async function back() {
    await evalJS('history.back()');
    await waitForSettle(await page(), { budgetMs: settleNavBudgetMs, fallbackMs: 500 });
    return evalJS('location.href');
  }

  async function getText(selector) {
    // Same-origin frames are appended for the same reason snapshot walks them: their content is
    // invisible to a top-document read even though the agent can see it on screen.
    const expr = getTextExpr(selector);
    const c = await page();
    const parts = [String((await evalIn(c, expr)) || '')];
    // Read adopted iframes too. A consent wall, a payment form or an SSO login is routinely the
    // ONLY meaningful text on the page and lives entirely inside a frame — reading just the top
    // document returns an empty-looking page and the agent concludes there is nothing there.
    let frameNo = 0;
    for (const [sid] of frameSessions) {
      frameNo++;
      const t = String((await evalIn(c, expr, sid)) || '').trim();
      if (t) parts.push('\n--- frame ' + frameNo + ' ---\n' + t);
    }
    return parts.join('').trim();
  }

  async function challengeStatus() {
    // password/otp: does a VISIBLE sign-in or one-time-code field sit on this page? (STEP-IN hint only — booleans,
    // never a field value.)
    const pageState = await evalJS(challengeStatusExpr());
    const detected = Challenge.detectChallenge(pageState || {});
    const auth = Challenge.detectAuthWall(pageState || {});
    return Object.assign({ title: pageState && pageState.title || '', authWall: auth.wall, authSignal: auth.signal }, detected);
  }

  async function readConsoleLog() {
    const c = await page();
    const sessionKey = getActiveSession() || getOpenerSession() || '__root__';
    if (!runtimeConsoleSessions.has(sessionKey)) {
      await c.send('Runtime.enable', {});
      runtimeConsoleSessions.add(sessionKey);
      // Runtime.enable flushes buffered console entries asynchronously. Give that bounded protocol
      // delivery one turn before reading the local ring.
      await sleep(20);
    }
    return getConsoleLog();
  }

  /* waitFor — poll a NAMED condition until it holds or the budget expires.

     The predicate is BUILT HERE from structured parameters and every model-supplied string goes through
     jsLiteral. The model never supplies the expression — browser.eval is the deliberate, profile-gated
     door for that, and this must not become a second one that bypasses its credential check.

     Returns {ok, hit, ms, url, error} and NEVER throws on a timeout: "the condition did not become true"
     is a real, useful answer that the agent must be able to act on, not a tool failure. */
  async function waitFor(cond, budgetMs) {
    cond = cond || {};
    const hasSel = !!cond.selector;
    const hasTxt = cond.text != null && cond.text !== '';
    const hasUrl = !!cond.urlContains;
    if (!hasSel && !hasTxt && !hasUrl) throw new Error('browser.wait needs one of: selector, text, urlContains');
    const expr = waitForExpr(cond);
    const budget = Math.max(250, Math.min(WAIT_MAX_MS, Number(budgetMs || WAIT_DEFAULT_MS)));
    // Timer, not a clock read — the determinism law bans ambient time in backend logic, and elapsed
    // time is reported from the poll count so the number stays honest without reading a clock.
    let expired = false;
    const timer = setTimeout(() => { expired = true; }, budget);
    let polls = 0;
    try {
      for (;;) {
        const c = await page();
        let probe = null;
        try {
          const r = await c.send('Runtime.evaluate', { expression: expr, returnByValue: true });
          probe = r && r.result && r.result.value;
        } catch (e) { probe = null; }
        // A THROWN predicate is a bad selector, not a false condition. Saying so immediately beats
        // burning the whole budget and then reporting a timeout the agent would misread as "not there".
        if (probe && probe.ok === false) return { ok: false, hit: false, ms: polls * WAIT_POLL_MS, error: probe.error };
        if (probe && probe.hit === true) return { ok: true, hit: true, ms: polls * WAIT_POLL_MS, url: probe.url || '' };
        if (expired) return { ok: true, hit: false, ms: budget, url: (probe && probe.url) || '', timedOut: true };
        polls++;
        await sleep(WAIT_POLL_MS);
      }
    } finally { clearTimeout(timer); }
  }

  async function handleDialog(action, promptText) {
    const c = await page();
    await c.send('Page.handleJavaScriptDialog', { accept: action !== 'dismiss', promptText: promptText || '' });
    const d = getDialog(); setDialog(null); return d || { type: 'none', message: '' };
  }

  async function screenshot() {
    const c = await page();
    const r = await c.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    return r.data || '';
  }

  return {
    navigate, snapshot, click, type, press, hover, drag, selectOption, viewport, forward,
    upload, clearUpload, uploadDocAlive, clearStagedInputs,
    tabs, waitForTabCount, selectTab, closeTab,
    inspect, evalPublic, waitFor, pdf, intercept, emulate,
    testInput, testEval, testState, scroll, back, getText, challengeStatus,
    readConsoleLog, handleDialog, screenshot
  };
}

module.exports = { makeCdpActions };
