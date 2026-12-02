/* sidecar/tools/builtin/browser.js - browser automation tools.
   A small CDP-backed browser surface with an injected-driver seam for tests:
   navigate, snapshot, click, type, scroll, back, press, console, dialog,
   get_text, and vision. Element refs are valid only until the next snapshot.

   SECURITY: browser.navigate refuses private/loopback/intranet URLs before
   navigation and validates the final URL after redirects, through the ONE outbound
   boundary (sidecar/net/safe-egress.js, POLICIES.browser), as do the login window,
   desktop links and the owned browser's network proxy. Mutating actions are
   consent-gated by the same registry/capability path as every other tool. */
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.SK = root.SK || {}; root.SK.tools = root.SK.tools || {}; (root.SK.tools.builtin = root.SK.tools.builtin || {}).browser = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const P = require('node:path');
  const OS = require('node:os');
  const FS = require('node:fs');
  const CP = require('../../child-env.js').guardChildProcess(require('node:child_process'));   // Chrome never inherits station secrets
  const NET = require('node:net');
  const Egress = require('../../net/safe-egress.js');   // the ONE outbound boundary: classifier, one DNS answer, pinned dial
  const { swallow, note: failNote } = require('../../failopen.js');
  const RunPaths = require('../../run-paths.js');   // the run's one path decision: receipts name paths the next tool opens
  const RuntimeInfo = require('../../runtimeinfo.js');   // hostFacts: the platform phrase a tool description may state
  const Challenge = require('./browserchallenge.js');
  const { deriveReadClient } = require('./browser-workflow.js');
  const Orphans = require('./browser-orphans.js');   // #61: end only the station's OWN orphaned Chromium
  const HandoffReasons = require('../../browser-handoff.js').REASONS.slice();   // STEP-IN: browser.need_human's closed reason list
  // UNTRUSTED-CONTENT FENCE (2026-07-25): page text, snapshots, console rows and dialog messages are all
  // authored by the SITE, not the Commander. web_* has fenced since the web lane; these reads did not, so
  // the most direct "read a hostile page" path arrived raw. Same marker pair as web — one model contract.
  const { fenceExternal } = require('../fence.js');

  const MAX_TEXT = 12000;
  /* AUTO-WAIT (2026-07-25). The whole wait vocabulary used to be three fixed sleeps — navigate 900ms,
     back 500ms, connect-retry 250ms — and click/type/press returned with ZERO settle time. So the
     snapshot after a click read the PRE-CLICK DOM, and any SPA that hydrated past 900ms answered an
     empty page, which the agent reported as "no interactive elements". A fixed sleep is wrong in both
     directions: too short for a slow app, wasted latency on a static one.
     Instead the page tells us when it went quiet. A MutationObserver counts DOM changes; we poll that
     counter and proceed as soon as readyState is complete AND the count has held still across
     SETTLE_QUIET_POLLS polls, giving up at a budget. A static page now settles in ~1 poll (FASTER than
     the old 900ms blind wait) and a slow SPA gets the time it actually needs.
     The page keeps a mutation COUNTER, never a timestamp: the determinism law bans ambient time in
     backend logic, and a counter is the better primitive anyway — the sidecar owns the notion of
     "quiet" (counter unchanged across N consecutive polls) and the page just reports what happened. */
  const SETTLE_POLL_MS = 40;
  const SETTLE_QUIET_POLLS = 3;         // consecutive unchanged polls (~120ms) before we call it settled
  const SETTLE_NAV_BUDGET_MS = 8000;    // ceiling for a navigation/history move
  const SETTLE_ACTION_BUDGET_MS = 3000; // ceiling after click/type/press/scroll
  // Paid ONLY when a snapshot came back empty — see the re-read note in snapshot().
  const SETTLE_EMPTY_GRACE_MS = 1500;
  const SNAP_DEFAULT = 80;              // node cap shared by browser.snapshot and stale-ref recovery
  // browser.find scans at the driver's own ceiling (collectNodes clamps to 200) and then filters, so a
  // match on a dense page is found rather than lost past the default cap.
  const FIND_SCAN_CAP = 200;
  /* browser.wait budget. Every ACTION already auto-settles (waitForSettle), so this is not "wait for the
     page to calm down" — it is "wait for a CONDITION the agent can name": a spinner to clear, a result row
     to appear, a redirect to land. Capped because an agent that can ask for an unbounded wait will
     eventually spend a whole run budget sitting on a condition that is never going to be true. */
  const WAIT_DEFAULT_MS = 10000;
  const WAIT_MAX_MS = 30000;
  const WAIT_POLL_MS = 150;
  // A click that starts a download waits for Chromium's terminal download event, but stays below the
  // browser.click tool budget. Ordinary clicks pay none of this budget because we only wait after a
  // Browser.downloadWillBegin event has actually arrived.
  const DOWNLOAD_WAIT_MS = 10000;
  // browser.intercept's vocabulary → CDP resource types. Module-scoped because BOTH layers need it:
  // the session validates the agent's kinds (so a bad kind fails loudly on any driver, including an
  // injected test one) and the driver maps them onto Fetch.enable patterns.
  const INTERCEPT_TYPES = { image: 'Image', media: 'Media', font: 'Font', stylesheet: 'Stylesheet' };
  /* A MINIMUM observation window before quiescence may be declared. DOM quiescence cannot see the
     future: a click handler that renders from a setTimeout leaves the page genuinely still in the
     meantime, so a pure quiet check returns before the work lands. Watching for at least this long
     catches the ordinary handler/animation-frame delay while still being adaptive - a slow page
     keeps waiting well past it, unlike the fixed sleeps this replaced. */
  const SETTLE_MIN_OBSERVE_MS = 400;
  const SETTLE_BOOTSTRAP_TEMPLATE = String.raw`(() => {
    const SLOT = __STARNET_SETTLE_SLOT__;
    if (globalThis[SLOT]) return;
    const s = { n: 0 };
    try { Object.defineProperty(globalThis, SLOT, { value: s, configurable: false, writable: false }); } catch (e) { return; }
    const bump = () => { s.n++; };
    const observe = () => {
      try { new MutationObserver(bump).observe(document.documentElement || document, { childList: true, subtree: true, attributes: true, characterData: true }); } catch (e) {}
    };
    // addScriptToEvaluateOnNewDocument runs before <html> exists, so defer until there is a root.
    try { if (document.documentElement) observe(); else document.addEventListener('readystatechange', observe, { once: true }); } catch (e) {}
    // A resource landing (or a history move) is a change even when it mutates no nodes.
    try { addEventListener('load', bump); addEventListener('popstate', bump); } catch (e) {}
  })()`;
  // Cheap per-poll read: is the document done, and how many mutations has it seen so far?
  const SETTLE_PROBE_TEMPLATE = `(() => { const s = globalThis[__STARNET_SETTLE_SLOT__];
    return { ok: !!s, ready: document.readyState, n: s ? s.n : -1 }; })()`;
  function settleSource(slot) { return SETTLE_BOOTSTRAP_TEMPLATE.replace('__STARNET_SETTLE_SLOT__', JSON.stringify(slot)); }
  function settleProbeSource(slot) { return SETTLE_PROBE_TEMPLATE.replace('__STARNET_SETTLE_SLOT__', JSON.stringify(slot)); }
  const SETTLE_BOOTSTRAP = settleSource('__STARNET_SETTLE__');
  const SETTLE_PROBE = settleProbeSource('__STARNET_SETTLE__');
  const DEFAULT_PORT = Number(process.env.STARNET_BROWSER_CDP || process.env.SKYNET_BROWSER_CDP || 9347);

  /* DOWNLOAD RECEIPTS. Browser.setDownloadBehavior already put bytes in the agent jail, but click()
     returned only "clicked". That made a successful Google Drive export observationally identical to a
     button that did nothing, so an agent kept inspecting the same page. This ledger turns Chromium's
     browser-scoped download events into a receipt only when the named file also exists on disk.

     The suggested filename is page/server metadata. Keep only its basename (no traversal) and fence it
     when it is shown to the model; the trusted host claim is merely that the verified path exists. */
  function makeDownloadLedger(downloadDir) {
    const root = downloadDir ? P.resolve(downloadDir) : '';
    const records = new Map();
    const waiters = new Set();
    let sequence = 0;

    function wake() {
      for (const fn of Array.from(waiters)) { try { fn(); } catch (_) {} }
      waiters.clear();
    }
    function cursor() { return sequence; }
    function begin(event) {
      event = event || {};
      const guid = String(event.guid || 'download-' + (sequence + 1));
      const raw = String(event.suggestedFilename || 'download');
      const filename = P.basename(raw) || 'download';
      const record = {
        guid, sequence: ++sequence, filename, state: 'inProgress',
        receivedBytes: 0, totalBytes: 0
      };
      records.set(guid, record);
      wake();
      return Object.assign({}, record);
    }
    function progress(event) {
      event = event || {};
      const record = records.get(String(event.guid || ''));
      if (!record) return null;
      if (event.state) record.state = String(event.state);
      if (Number.isFinite(Number(event.receivedBytes))) record.receivedBytes = Math.max(0, Number(event.receivedBytes));
      if (Number.isFinite(Number(event.totalBytes))) record.totalBytes = Math.max(0, Number(event.totalBytes));
      wake();
      return Object.assign({}, record);
    }
    function startedAfter(after) {
      let found = null;
      for (const record of records.values()) {
        if (record.sequence > Number(after || 0) && (!found || record.sequence < found.sequence)) found = record;
      }
      return found;
    }
    function verify(record) {
      if (!record) return null;
      if (record.state === 'canceled') return { status: 'canceled' };
      if (record.state !== 'completed') return { status: 'started' };
      if (!root) return { status: 'unverified' };
      const absolute = P.resolve(root, record.filename);
      const inside = absolute === root || absolute.startsWith(root + P.sep);
      if (!inside) return { status: 'unverified' };
      try {
        const stat = FS.statSync(absolute);
        if (!stat.isFile()) return { status: 'unverified' };
        return {
          status: 'completed', absolute, relative: 'downloads/' + record.filename.replace(/\\/g, '/'),
          filename: record.filename, bytes: stat.size
        };
      } catch (_) { return { status: 'unverified' }; }
    }
    async function waitAfter(after, budgetMs) {
      const record = startedAfter(after);
      if (!record) return null;
      const budget = Math.max(0, Number(budgetMs) || 0);
      let expired = false;
      let timer = null;
      if (budget > 0) timer = setTimeout(() => { expired = true; wake(); }, budget);
      try {
        for (;;) {
          const receipt = verify(record);
          if (receipt.status !== 'started' || expired || budget === 0) return receipt;
          await new Promise(resolve => waiters.add(resolve));
        }
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    return { cursor, begin, progress, startedAfter, waitAfter, _records: records };
  }
  /* downloadClickReceipt(receipt, { place, downloadDir }) -> the click's text for a download it started (review M4: the
     contract's fake session used to copy this wording, so the real code was never run). Pure: clickOn calls it with the
     ledger's receipt, and a test drives the very same function. place (the tool layer's run path object) names the
     saved file — and the folder to check later — the way THIS run's fs.* resolve them: jail-relative outside a project,
     absolute inside one (where a relative path means the project). */
  function downloadClickReceipt(receipt, o) {
    const place = o && typeof o.place === 'function' ? o.place : null;
    const downloadDir = o && o.downloadDir ? String(o.downloadDir) : '';
    if (receipt && receipt.status === 'completed') {
      const savedPath = place ? place(receipt.absolute) : receipt.relative;
      const metadata = fenceExternal('Saved path: ' + savedPath + '\nSize: ' + receipt.bytes + ' bytes', 'download filename and metadata reported by the controlled browser');
      return 'clicked\nDownload completed and the host verified the saved file.\n' + metadata
        + '\nRead it with fs.read using the saved path above; Word (.docx) files are extracted automatically.';
    }
    if (receipt && receipt.status === 'canceled') return 'clicked\nDownload canceled. No saved path was claimed.';
    if (receipt && receipt.status === 'unverified') return 'clicked\nChromium reported the download complete, but the host could not verify a readable saved file. Do not claim it was saved.';
    const listDir = place && downloadDir ? place(P.resolve(downloadDir)) : 'downloads';
    return 'clicked\nDownload started but did not complete within the browser action budget. No saved path was claimed. Use fs.list on '
      + (/^(?:[A-Za-z]:|[\\/])/.test(listDir) ? listDir : listDir + '/') + ' later to check for a completed file.';
  }
  // Installed Chrome's "new" headless mode can still enter the platform pointer-lock path after
  // a CDP click. On Windows that path calls ClipCursor and moves the REAL cursor. Install this
  // bootstrap before every navigation so game code observes a faithful logical lock while the
  // browser never reaches native pointer/keyboard lock. CDP Input.* remains fully synthetic.
  const SYNTHETIC_INPUT_TEMPLATE = String.raw`(() => {
    const SLOT = __STARNET_INPUT_SLOT__;
    if (globalThis[SLOT]) return;
    const ALLOW_POPUPS = __STARNET_ALLOW_POPUPS__;
    const state = { pointer: null, fullscreen: null, keyboard: false, ready: false, popupBlocked: false, error: null };
    let request = null, exit = null, fullscreenRequest = null, fullscreenExit = null, blockedOpen = null, keyboardLock = null, keyboardUnlock = null, wakeRequest = null, orientationLock = null, orientationUnlock = null;
    const attestation = {};
    Object.defineProperties(attestation, {
      allowPopups: { get: () => ALLOW_POPUPS },
      pointer: { get: () => state.pointer },
      fullscreen: { get: () => state.fullscreen },
      ready: { get: () => state.ready },
      popupBlocked: { get: () => state.popupBlocked },
      error: { get: () => state.error },
      requestPointerLock: { get: () => request },
      exitPointerLock: { get: () => exit },
      requestFullscreen: { get: () => fullscreenRequest },
      exitFullscreen: { get: () => fullscreenExit },
      blockedOpen: { get: () => blockedOpen },
      keyboardLock: { get: () => keyboardLock },
      keyboardUnlock: { get: () => keyboardUnlock },
      wakeRequest: { get: () => wakeRequest },
      orientationLock: { get: () => orientationLock },
      orientationUnlock: { get: () => orientationUnlock }
    });
    Object.freeze(attestation);
    Object.defineProperty(globalThis, SLOT, { value: attestation, configurable: false, writable: false });
    const fire = (name) => queueMicrotask(() => document.dispatchEvent(new Event(name)));
    try {
      request = function () { state.pointer = this; fire('pointerlockchange'); return Promise.resolve(); };
      exit = function () { state.pointer = null; fire('pointerlockchange'); };
      Object.defineProperty(Document.prototype, 'pointerLockElement', { configurable: false, get() { return state.pointer; } });
      Object.defineProperty(Element.prototype, 'requestPointerLock', { configurable: false, writable: false, value: request });
      Object.defineProperty(Document.prototype, 'exitPointerLock', { configurable: false, writable: false, value: exit });
      for (const name of ['webkitRequestPointerLock','mozRequestPointerLock']) {
        if (name in Element.prototype) Object.defineProperty(Element.prototype, name, { configurable: false, writable: false, value: request });
      }
      for (const name of ['webkitExitPointerLock','mozExitPointerLock']) {
        if (name in Document.prototype) Object.defineProperty(Document.prototype, name, { configurable: false, writable: false, value: exit });
      }
      for (const name of ['webkitPointerLockElement','mozPointerLockElement']) {
        if (name in Document.prototype) Object.defineProperty(Document.prototype, name, { configurable: false, get() { return state.pointer; } });
      }
      fullscreenRequest = function () { state.fullscreen = this; fire('fullscreenchange'); return Promise.resolve(); };
      fullscreenExit = function () { state.fullscreen = null; fire('fullscreenchange'); return Promise.resolve(); };
      Object.defineProperty(Document.prototype, 'fullscreenElement', { configurable: false, get() { return state.fullscreen; } });
      Object.defineProperty(Element.prototype, 'requestFullscreen', { configurable: false, writable: false, value: fullscreenRequest });
      Object.defineProperty(Document.prototype, 'exitFullscreen', { configurable: false, writable: false, value: fullscreenExit });
      for (const name of ['webkitRequestFullscreen','webkitRequestFullScreen','mozRequestFullScreen','msRequestFullscreen']) {
        if (name in Element.prototype) Object.defineProperty(Element.prototype, name, { configurable: false, writable: false, value: fullscreenRequest });
      }
      for (const name of ['webkitExitFullscreen','webkitCancelFullScreen','mozCancelFullScreen','msExitFullscreen']) {
        if (name in Document.prototype) Object.defineProperty(Document.prototype, name, { configurable: false, writable: false, value: fullscreenExit });
      }
      if (navigator.keyboard) {
        keyboardLock = async function () { state.keyboard = true; return undefined; };
        keyboardUnlock = function () { state.keyboard = false; };
        Object.defineProperty(navigator.keyboard, 'lock', { configurable: false, writable: false, value: keyboardLock });
        Object.defineProperty(navigator.keyboard, 'unlock', { configurable: false, writable: false, value: keyboardUnlock });
      }
      if (navigator.wakeLock) {
        wakeRequest = async function (type) {
          let released = false;
          return Object.freeze({ type: String(type || 'screen'), get released() { return released; }, async release() { released = true; }, addEventListener() {}, removeEventListener() {} });
        };
        Object.defineProperty(navigator.wakeLock, 'request', { configurable: false, writable: false, value: wakeRequest });
      }
      if (globalThis.screen && screen.orientation) {
        orientationLock = async function () { return undefined; };
        orientationUnlock = function () {};
        Object.defineProperty(screen.orientation, 'lock', { configurable: false, writable: false, value: orientationLock });
        Object.defineProperty(screen.orientation, 'unlock', { configurable: false, writable: false, value: orientationUnlock });
      }
      /* A popup is a new CDP target and does NOT inherit a target-scoped preload, so it could run
         unshimmed script and reach native pointer/keyboard locks. There are exactly two safe answers:
         (a) block it here, or (b) pause every new page target before its first statement, inject the
         same shim, and only then resume it. (b) is strictly better - it keeps _blank checkouts, SSO
         popups and PDFs reachable - but it depends on browser-level auto-attach being armed, which is
         a DRIVER fact this page cannot verify. So the driver decides and bakes the answer in here;
         when it could not arm adoption it passes false and we fall back to blocking. Fail closed. */
      if (!ALLOW_POPUPS) {
        blockedOpen = function () { return null; };
        Object.defineProperty(globalThis, 'open', { configurable: false, writable: false, value: blockedOpen });
      }
      /* A LINK OR FORM AIMED AT A NEW WINDOW OPENS IN THIS TAB. These used to be cancelled outright (preventDefault +
         stopImmediatePropagation), from before popups could be adopted - so an Etsy result (target="etsy.123") or any
         target=_blank link did nothing at all while browser.click said "clicked". A target that names a frame ON this
         page (<iframe name=pf>, <a target=pf>) is not a new window, so it is left alone.
         TWO MODES, because Chrome reads the target when the default action RUNS, after every page listener:
         - popups ADOPTED: retarget to _self and let the event go on, so the page's own handlers still run. A page that
           sets the target back to _blank only gets a new tab the driver pauses and shims anyway.
         - popups BLOCKED (the page-endpoint fallback): a new window here would be UNSHIMMED, so the event is still
           cancelled before any page listener sees it, and this tab loads the destination itself. Nothing the page does
           afterwards can re-aim it. (A link aimed at an in-page frame then loads in this top frame.) */
      // by the frame ELEMENTS' names, never window[name]: named access also returns any element with that id. Only while
      // popups are adopted - with them blocked, a page that removed the frame mid-click must still not get a new window.
      const inPageFrame = n => ALLOW_POPUPS && !!n && !!document.querySelectorAll && Array.prototype.some.call(document.querySelectorAll('iframe[name],frame[name]'), f => f.name === n);
      const escapesTarget = (el, override) => {
        const base=document.querySelector&&document.querySelector('base[target]');
        const raw=String(override||el&&el.target||base&&base.target||'').trim();
        const t=raw.toLowerCase();
        return !!t && t !== '_self' && t !== '_top' && t !== '_parent' && !inPageFrame(raw);
      };
      // the NATIVE setter, taken before page script runs: a page that no-ops setAttribute must not keep its _blank
      const setAttr = Element.prototype.setAttribute;
      const toSelf = (el, attr) => { if (el && el instanceof Element) setAttr.call(el, attr, '_self'); };
      const nativeSubmit = globalThis.HTMLFormElement ? HTMLFormElement.prototype.submit : null;
      const stop = e => { e.preventDefault(); e.stopImmediatePropagation(); };
      // A download link keeps the old cancel (no page to load), and a javascript: href never runs here.
      const loadHere = el => {
        const href = el.href ? String(el.href) : '';
        if (href && !/^\s*javascript:/i.test(href) && !(el.hasAttribute && el.hasAttribute('download'))) location.assign(href);
      };
      // form.submit() never fires a submit event, so nothing can re-aim it between here and the navigation. It also
      // ignores the submitter, so the button's name=value and form* overrides are carried over for the one call.
      const submitHere = (form, sub) => {
        toSelf(form, 'target');
        const undo = [];
        if (sub && sub.name) {
          const h = document.createElement('input');
          h.type = 'hidden'; h.name = sub.name; h.value = sub.value;
          form.appendChild(h); undo.push(() => h.remove());
        }
        for (const a of ['formaction', 'formmethod', 'formenctype']) {
          if (!sub || !sub.hasAttribute || !sub.hasAttribute(a)) continue;
          const own = a.slice(4), had = form.getAttribute(own);
          form.setAttribute(own, sub.getAttribute(a));
          undo.push(() => had === null ? form.removeAttribute(own) : form.setAttribute(own, had));
        }
        try { if (!escapesTarget(form)) nativeSubmit.call(form); } finally { undo.forEach(f => f()); }
      };
      globalThis.addEventListener('click', e => {
        const p=typeof e.composedPath==='function'?e.composedPath():[];
        const el=p.find(x => x instanceof HTMLAnchorElement || x instanceof HTMLAreaElement);
        if(!escapesTarget(el)) return;
        if(ALLOW_POPUPS) return toSelf(el, 'target');
        stop(e); loadHere(el);
      }, true);
      globalThis.addEventListener('submit', e => {
        const ft=e.submitter&&(e.submitter.formTarget||e.submitter.getAttribute&&e.submitter.getAttribute('formtarget'));
        const escapes=ft?escapesTarget(e.target,ft):escapesTarget(e.target);
        if(!escapes) return;
        if(ALLOW_POPUPS) return ft ? toSelf(e.submitter, 'formtarget') : toSelf(e.target, 'target');
        stop(e);
        if(nativeSubmit && e.target instanceof HTMLFormElement) submitHere(e.target, e.submitter);
      }, true);
      if (nativeSubmit) {
        Object.defineProperty(HTMLFormElement.prototype,'submit',{configurable:false,writable:false,value:function(){
          if(escapesTarget(this)) toSelf(this, 'target');
          // blocked mode: a target that still escapes (a lying getter) is refused, as before - never an unshimmed window
          if(!ALLOW_POPUPS && escapesTarget(this)) return undefined;
          return nativeSubmit.call(this);
        }});
      }
      // When popups are ADOPTED the block is deliberately absent, so it cannot gate readiness.
      // The guarantee moved to the driver: no page target resumes before it is shimmed.
      state.popupBlocked = ALLOW_POPUPS ? false : (globalThis.open === blockedOpen);
      const popupOk = ALLOW_POPUPS || state.popupBlocked;
      const aliasesReady = ['webkitRequestPointerLock','mozRequestPointerLock'].every(n => !(n in Element.prototype) || Element.prototype[n] === request)
        && ['webkitExitPointerLock','mozExitPointerLock'].every(n => !(n in Document.prototype) || Document.prototype[n] === exit);
      const keyboardReady = !navigator.keyboard || (navigator.keyboard.lock === keyboardLock && navigator.keyboard.unlock === keyboardUnlock);
      const fullscreenReady = Element.prototype.requestFullscreen === fullscreenRequest && Document.prototype.exitFullscreen === fullscreenExit;
      const wakeReady = !navigator.wakeLock || navigator.wakeLock.request === wakeRequest;
      const orientationReady = !globalThis.screen || !screen.orientation || (screen.orientation.lock === orientationLock && screen.orientation.unlock === orientationUnlock);
      state.ready = Element.prototype.requestPointerLock === request && Document.prototype.exitPointerLock === exit && aliasesReady && fullscreenReady && keyboardReady && wakeReady && orientationReady && popupOk;
      if (!state.ready) throw new Error('user-control override did not stick');
    } catch (e) {
      state.ready = false;
      state.error = String(e && e.message || e || 'bootstrap failed');
    }
  })();`;
  // Environment-level headless selection. Production runOnce additionally passes forceHeadless,
  // so neither model arguments nor desktop-shell presence can create a window there.
  /* The bootstrap above is a TEMPLATE: __STARNET_ALLOW_POPUPS__ is substituted per run. The exported
     constant keeps the fail-closed (popups blocked) form, which is also what every rig that installs
     the raw string gets. */
  function syntheticInputSource(allowPopups, slot) {
    return SYNTHETIC_INPUT_TEMPLATE
      .replace('__STARNET_ALLOW_POPUPS__', allowPopups === true ? 'true' : 'false')
      .replace('__STARNET_INPUT_SLOT__', JSON.stringify(slot || '__STARNET_SYNTHETIC_INPUT__'));
  }
  const SYNTHETIC_INPUT_BOOTSTRAP = syntheticInputSource(false);

  function internalMarker(seed, purpose) {
    let n = 2166136261;
    for (const ch of String(seed || '') + ':' + String(purpose || '')) {
      n ^= ch.charCodeAt(0); n = Math.imul(n, 16777619) >>> 0;
    }
    return '__' + n.toString(16).padStart(8, '0');
  }

  function headlessRequested(env) {
    env = env || process.env;
    return /^(1|true|yes|on)$/i.test(String(env.STARNET_BROWSER_HEADLESS || env.SKYNET_BROWSER_HEADLESS || ''));
  }
  function playwrightChromes() {
    // ms-playwright caches live under per-user app data with a versioned dir name;
    // scan for them instead of pinning any machine-specific path or revision.
    // Each candidate is tagged headless:true when it is a chrome-headless-shell build
    // (those CANNOT run headed — a headed launch must skip them).
    const roots = [];
    if (process.env.LOCALAPPDATA) roots.push(P.join(process.env.LOCALAPPDATA, 'ms-playwright'));
    roots.push(P.join(OS.homedir(), '.cache', 'ms-playwright'));
    roots.push(P.join(OS.homedir(), 'Library', 'Caches', 'ms-playwright'));
    const out = [];
    for (const root of roots) {
      let dirs = [];
      try { dirs = FS.readdirSync(root); } catch (_) { continue; }
      for (const d of dirs.sort().reverse()) {
        if (/^chromium_headless_shell-\d+$/.test(d)) {
          out.push({ path: P.join(root, d, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'), headless: true });
          out.push({ path: P.join(root, d, 'chrome-headless-shell-linux', 'headless_shell'), headless: true });
        } else if (/^chromium-\d+$/.test(d)) {
          out.push({ path: P.join(root, d, 'chrome-win64', 'chrome.exe'), headless: false });
          out.push({ path: P.join(root, d, 'chrome-linux', 'chrome'), headless: false });
          out.push({ path: P.join(root, d, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'), headless: false });
        }
      }
    }
    return out;
  }
  // Candidate list, each tagged whether it is a headless-only binary. Env overrides and
  // real installed browsers are full Chrome (can run headed or headless).
  const CHROME_CANDIDATES = [
    process.env.STARNET_CHROME && { path: process.env.STARNET_CHROME, headless: false },
    process.env.SKYNET_CHROME && { path: process.env.SKYNET_CHROME, headless: false },
    ...playwrightChromes(),
    { path: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: false },
    { path: 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', headless: false },
    process.env.LOCALAPPDATA && { path: P.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'), headless: false },
    { path: 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', headless: false },
    { path: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: false },
    process.env.LOCALAPPDATA && { path: P.join(process.env.LOCALAPPDATA, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), headless: false },
    { path: '/usr/bin/google-chrome', headless: false },
    { path: '/usr/bin/google-chrome-stable', headless: false },
    { path: '/usr/bin/chromium-browser', headless: false },
    { path: '/usr/bin/chromium', headless: false },
    { path: '/snap/bin/chromium', headless: false },
    { path: '/usr/bin/microsoft-edge', headless: false },
    { path: '/usr/bin/brave-browser', headless: false },
    { path: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: false },
    { path: P.join(OS.homedir(), 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'), headless: false },
    { path: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', headless: false },
    { path: '/Applications/Chromium.app/Contents/MacOS/Chromium', headless: false },
    { path: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser', headless: false }
  ].filter(Boolean);

  function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
  // How many browsers this process has started on each profile directory. A close that has to wait before it can remove
  // its directory reads it again after every wait: a later browser on the same directory (the web reader reuses one, and
  // starts its next browser without waiting for the last close) owns it from then on, and the close leaves it alone.
  const PROFILE_LAUNCHES = new Map();

  function normalizeBrowserLocale(value) {
    const raw = String(value || '').trim().replace(/_/g, '-');
    return /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(raw) ? raw : 'en-US';
  }
  function hostBrowserLocale(deps) {
    if (deps && deps.locale) return normalizeBrowserLocale(deps.locale);
    try { return normalizeBrowserLocale(Intl.DateTimeFormat().resolvedOptions().locale); }
    catch (_) { return 'en-US'; }
  }
  function detectBrowserVersion(chromePath, deps) {
    const injected = String(deps && deps.browserVersion || '').trim();
    if (/^\d+\.\d+\.\d+\.\d+$/.test(injected)) return injected;
    const run = deps && deps.spawnSync || CP.spawnSync;
    try {
      const out = run(chromePath, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 3000 });
      const text = String(out && (out.stdout || out.stderr) || '');
      const hit = text.match(/(\d+\.\d+\.\d+\.\d+)/);
      if (hit) return hit[1];
    } catch (_) {}
    // GUI Chrome on Windows commonly detaches without writing `--version` to stdout. FileVersion is
    // the same installed-binary fact and does not require launching a browser window.
    if (String(deps && deps.platform || process.platform) === 'win32' && chromePath) {
      try {
        const ps = deps && deps.powerShellPath || 'powershell.exe';
        const literal = String(chromePath).replace(/'/g, "''");
        const out = run(ps, ['-NoProfile', '-NonInteractive', '-Command',
          "(Get-Item -LiteralPath '" + literal + "').VersionInfo.ProductVersion"],
        { encoding: 'utf8', windowsHide: true, timeout: 3000 });
        const hit = String(out && (out.stdout || out.stderr) || '').match(/(\d+\.\d+\.\d+\.\d+)/);
        if (hit) return hit[1];
      } catch (_) {}
    }
    return '';
  }
  function makeLaunchIdentity(chromePath, deps) {
    deps = deps || {};
    const locale = hostBrowserLocale(deps);
    const version = detectBrowserVersion(chromePath, deps);
    if (!version) return { locale, version: '', userAgent: '' };
    const platform = String(deps.platform || process.platform);
    const arch = String(deps.arch || process.arch);
    let osToken = 'X11; Linux ' + (arch === 'arm64' ? 'aarch64' : 'x86_64');
    if (platform === 'win32') osToken = 'Windows NT 10.0; Win64; x64';
    else if (platform === 'darwin') osToken = 'Macintosh; Intel Mac OS X 10_15_7';
    return {
      locale, version,
      userAgent: 'Mozilla/5.0 (' + osToken + ') AppleWebKit/537.36 (KHTML, like Gecko) Chrome/' + version + ' Safari/537.36'
    };
  }

  function browserVersionFrom(value) {
    const hit = String(value || '').match(/(?:Headless)?Chrome\/(\d+\.\d+\.\d+\.\d+)|\b(\d+\.\d+\.\d+\.\d+)\b/);
    return hit ? (hit[1] || hit[2]) : '';
  }
  function cleanBrandRows(rows, version, full) {
    const major = String(version || '').split('.')[0];
    const out = [], seen = new Set();
    for (const row of (Array.isArray(rows) ? rows : [])) {
      let brand = String(row && row.brand || '');
      if (!brand) continue;
      if (/headlesschrome/i.test(brand)) brand = 'Chromium';
      if (seen.has(brand)) continue;
      seen.add(brand);
      out.push({ brand, version: brand === 'Chromium' ? (full ? version : major) : String(row.version || '') });
    }
    if (!seen.has('Chromium')) out.unshift({ brand: 'Chromium', version: full ? version : major });
    return out;
  }
  /* Build one CDP-owned identity from the browser's OWN pre-navigation Client Hints, changing only
     the headless product label and matching the UA version. This avoids the worse failure modes of
     hand-invented fingerprint tables: blank high-entropy hints, a Windows UA paired with Linux hints,
     or a Chrome/149 UA paired with HeadlessChrome/149 brands. */
  function makeCdpIdentity(browserInfo, natural, deps) {
    natural = natural || {};
    const hints = natural.hints || {};
    const version = browserVersionFrom(browserInfo && (browserInfo.product || browserInfo.userAgent)) ||
      browserVersionFrom(natural.ua) || detectBrowserVersion(deps && deps.chromePath, deps);
    if (!version) return null;
    const launch = makeLaunchIdentity(deps && deps.chromePath || '', Object.assign({}, deps, { browserVersion: version }));
    const nativeUa = String(natural.ua || '');
    // Preserve the browser family and its native OS token (notably Edge's trailing Edg/* token);
    // replace only Chromium's headless product component with the connected engine version.
    const userAgent = /(?:HeadlessChrome|Chrome)\/\d+(?:\.\d+){0,3}/.test(nativeUa)
      ? nativeUa.replace(/(?:HeadlessChrome|Chrome)\/\d+(?:\.\d+){0,3}/, 'Chrome/' + version)
      : launch.userAgent;
    return {
      userAgent,
      platform: natural.platform || (String(deps && deps.platform || process.platform) === 'win32' ? 'Win32' : ''),
      userAgentMetadata: {
        brands: cleanBrandRows(hints.brands, version, false),
        fullVersionList: cleanBrandRows(hints.fullVersionList, version, true),
        fullVersion: version,
        platform: String(hints.platform || ''),
        platformVersion: String(hints.platformVersion || ''),
        architecture: String(hints.architecture || ''),
        model: String(hints.model || ''),
        mobile: hints.mobile === true,
        bitness: String(hints.bitness || ''),
        wow64: hints.wow64 === true
      }
    };
  }

  /* A private, per-run CDP endpoint plus an explicit automation-signal override.
     `--remote-debugging-port=0` asks Chromium to pick the port, but Chromium's
     content/child/runtime_features.cc special-cases port 0 and calls
     WebRuntimeFeatures::EnableAutomationControlled(true). A non-zero private port avoids that
     specific trigger and prevents cross-run attachment, but the real-browser gauntlet proved current
     headless Chromium can still expose navigator.webdriver. Station-launched browsers therefore also
     disable the AutomationControlled Blink feature. Attached Commander-owned Chrome is never launched
     or modified here. We allocate the private endpoint ourselves: bind 127.0.0.1:0, keep whatever the
     OS hands us, release it, and pass that number to Chromium. */
  function allocateEphemeralPort() {
    return new Promise((resolve, reject) => {
      let srv;
      try { srv = NET.createServer(); } catch (e) { reject(e); return; }
      srv.unref();
      srv.once('error', reject);
      srv.listen(0, '127.0.0.1', () => {
        const addr = srv.address();
        const port = addr && addr.port;
        srv.close(() => {
          if (Number.isInteger(port) && port > 0 && port < 65536) resolve(port);
          else reject(new Error('could not allocate a private CDP port'));
        });
      });
    });
  }
  function clamp(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n).trimEnd() + ' ...' : s; }
  /* Embed an agent-supplied VALUE in a fixed page expression as a string literal. JSON.stringify covers
     quotes/backslashes/control chars; U+2028 and U+2029 are legal in JSON but were line terminators in
     JS before ES2019, so they are escaped explicitly rather than trusted to the engine's edition. */
  function jsLiteral(v) {
    var LS = String.fromCharCode(0x2028), PS = String.fromCharCode(0x2029);
    return JSON.stringify(String(v == null ? '' : v)).split(LS).join('\\u2028').split(PS).join('\\u2029');
  }
  /* Render the main document's real HTTP outcome for the agent. A non-2xx is NOT an error the tool
     throws on — the page may still be worth reading — but the agent must be told, or it will report an
     error page's contents as the answer. A driver that cannot observe the network says nothing. */
  function describeResponse(r) {
    if (!r) return { text: '', summary: '' };
    if (r.failure) return { text: ' — REQUEST FAILED (' + r.failure + ')', summary: ' (failed)' };
    const code = Number(r.status) || 0;
    if (!code) return { text: '', summary: '' };
    if (code >= 200 && code < 300) return { text: ' (HTTP ' + code + ')', summary: ' ' + code };
    return { text: ' — HTTP ' + code + (r.statusText ? ' ' + r.statusText : '') +
             ' (the page below is the server\'s error response, not the content you asked for)', summary: ' ' + code };
  }
  /* The host, normalized for COMPARISON: lowercase, IPv6 brackets off, and the FQDN root dots off. `http://localhost./`
     is the root spelling of `localhost`, and WHATWG strips that dot only for IP literals, so every name rule was one
     keystroke from a bypass (`localhost.`, `svc.internal.`, `router.lan.`, `wiki.`). The boundary's normalizeHost is
     the one place that rule lives. */
  function hostOf(u) { return Egress.normalizeHost(u.hostname); }
  // one-line delegates kept for the tests that name them: the boundary's classifier decides
  const isPrivateV4 = h => /^\d{1,3}(\.\d{1,3}){3}$/.test(String(h)) && !Egress.classifyHost(String(h)).public;
  const isPrivateV6 = h => String(h).indexOf(':') >= 0 && !Egress.classifyHost(String(h)).public;
  /* A refusal the HOST wrote (never page bytes): it does not taint the run (index.js taint observation), and its row
     says why in a few words instead of "✗ error" (registry toolSummary). Live walkthrough 2026-10-13: an agent's
     browser.navigate to its OWN saved file:// page was refused, the refusal latched "outside content", and a later
     shell call was locked with a false reason. The URL guard's refusals come from the boundary, marked the same way
     for the caller's own URL; this one serves the browser's other refusals (the loopback test URL rule). */
  function hostRefusal(msg, summary) {
    const e = new Error(msg);
    e.hostAuthored = true;
    if (summary) e.toolSummary = summary;
    return e;
  }
  // the browser's URL rule (POLICIES.browser): http(s) only, and no private, loopback, intranet or metadata host
  function assertSafeUrl(raw) { return Egress.validateUrl(raw, 'browser'); }
  /* DNS-REBINDING GUARD — the half assertSafeUrl structurally cannot do. Name rules only ever see the STRING; a public
     name that RESOLVES to 127.0.0.1 / RFC-1918 (nip.io, localtest.me, or simply an attacker-controlled A record) walked
     straight through them, and the browser is the tool that then RUNS the page's scripts. The boundary asks DNS ONCE
     and checks every answer; resolution fails closed. The owned browser's proxy checks each of its connections the
     same way (page subresources included) and pins that connection's one answer to its TCP dial. lookup: absent = this
     computer's DNS (read at call time); null = no DNS, only in injected driver tests. origin 'redirect' for a URL the
     site chose: its refusal is never the host's own. */
  // every validated address ({address, family}), in DNS order; [] for an IP literal or with lookup:null
  async function resolveVerified(u, lookup, origin) {
    const dest = await Egress.resolveValidated(u, { policy: 'browser', lookup, origin });
    return dest.literal ? [] : dest.addresses;
  }
  async function assertResolvedSafe(u, lookup) { return (await resolveVerified(u, lookup))[0]; }
  /* The caller's OWN URL (navigate, the login window): validated, and its DNS asked once. Its refusal is the host's own
     (it never taints the run, as web_fetch's never did), and a PUBLIC name answered privately says which setting on
     this computer answered, in explainRefusal's words. */
  async function resolveCallerUrl(u, lookup) {
    try { return await resolveVerified(u, lookup); }
    catch (e) { throw Egress.withAnswerExit(e, 'browser'); }
  }
  /* The owned browser's proxy guards (makeCdpDriver starts the proxy for every Chromium it spawns): the browser's URL
     rule, and every address of ONE validated DNS answer, which the proxy pins to its dial. */
  function proxyGuards(lookup) {
    return { validate: assertSafeUrl, resolve: u => resolveVerified(u, lookup) };
  }
  /* The proxy's refusal behind a tunnel failure: the one for the host this navigation asked for, else the latest (a
     redirect hop, e.g. etsy.com -> www.etsy.com, is refused under ITS name). */
  function pickRefusal(list, url) {
    if (!Array.isArray(list) || !list.length) return null;
    let want = '';
    try { want = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, ''); } catch (e) { failNote('browser.refusal.host', e); }
    for (let i = list.length - 1; i >= 0; i--) if (list[i] && list[i].host === want) return list[i];
    return list[list.length - 1];
  }
  /* What the refusal means on THIS computer, in words a user can act on. The private-address case is the common one:
     a DNS filter (Pi-hole, AdGuard, NextDNS, router parental controls), a VPN, a security app or the hosts file answers
     0.0.0.0 / a private address for a name. A browser with its own secure DNS (DoH) skips that resolver, which is why
     the same site can open in the user's everyday browser. A lookup or dial failure may be passing: the session's one
     retry for NAVIGATION_FAILED covers it. */
  function explainRefusal(r) {
    const reason = String((r && r.reason) || 'refused');
    const host = String((r && r.host) || 'the site');
    const priv = /resolves to private address (\S+)/.exec(reason);
    // the DNS-filter exit lives with the boundary now (web_fetch and web_request say it too), in the browser's voice here
    if (priv) return { code: 'NETWORK_REFUSED', text: Egress.privateAnswerExit(host, priv[1], 'browser') };
    if (/ENOTFOUND|EAI_AGAIN|ESERVFAIL|ETIMEOUT|ECONNREFUSED.*53|getaddrinfo|no verified DNS address/i.test(reason)) {
      return { code: 'NAVIGATION_FAILED', text: 'this computer could not look up ' + host + ' (' + reason + '). Its DNS did not answer for that name; ' +
        'if it keeps failing, check this computer\'s DNS or VPN settings.' };
    }
    if (r && r.code === 'DIAL_FAILED') {
      const every = /^could not reach any of /.test(reason);
      return { code: 'NAVIGATION_FAILED', text: reason + ' from this computer: ' + (every ? 'every address its DNS gave was tried and none answered' : 'the address was found but did not answer') +
        '. A firewall, VPN or security app may be blocking StarNet\'s connection to ' + host + '.' };
    }
    return { code: 'NETWORK_REFUSED', text: 'StarNet\'s browser safety check refused it: ' + reason };
  }
  // Separate from assertSafeUrl: public browsing retains its SSRF boundary. Only the workbench-
  // scoped browser.test_navigate tool may use this validator, and only for an agent's local dev UI.
  function assertLoopbackUrl(raw) {
    let u;
    try { u = new URL(raw); } catch (e) { throw hostRefusal('invalid local test URL: ' + raw, 'invalid URL'); }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw hostRefusal('local browser tests allow http(s) only — they drive a dev server you started, not a saved file. To check a file you saved, fs_read it.', 'not a dev-server address');
    const h = hostOf(u);
    if (h !== 'localhost' && h !== '127.0.0.1' && h !== '::1') {
      throw hostRefusal('local browser tests are restricted to loopback (127.0.0.1/localhost/::1)', 'not a local address');
    }
    return u;
  }
  // Resolve a Chrome binary. Always prefer a full browser: headless-shell exposes a materially
  // different browser surface (no plugins/window.chrome and HeadlessChrome Client Hints) even when
  // its legacy UA is overridden. A shell remains a compatibility fallback when no full build exists.
  // Returns { path, headless } where headless=true means a visible window is impossible.
  /* The Chromium StarNet downloaded itself (sidecar/browser-install.js) for a computer with no Chrome, Edge or
     Chromium installed. The composition root registers the finder; it is used only when nothing installed exists. */
  let extraChrome = () => null;
  function setExtraChrome(fn) { extraChrome = typeof fn === 'function' ? fn : () => null; }
  /* macOS EDITING SHORTCUTS (2026-10-01, proving the Mac). On a Mac, Chrome runs Cmd+A/C/X/Z, Cmd/Option+arrows and
     their deletes in the BROWSER process (AppKit key bindings), which a CDP key event never reaches — Cmd+A would
     select nothing and Cmd+Z undo nothing in the station browser. CDP's `commands` names the editing command instead
     (what Puppeteer does on macOS). Elsewhere Blink runs those shortcuts itself from the key event: nothing is added. */
  const MAC_META_COMMANDS = { a: 'SelectAll', c: 'Copy', x: 'Cut', ArrowLeft: 'MoveToBeginningOfLine', ArrowRight: 'MoveToEndOfLine',
    ArrowUp: 'MoveToBeginningOfDocument', ArrowDown: 'MoveToEndOfDocument', Backspace: 'DeleteToBeginningOfLine' };
  const MAC_ALT_COMMANDS = { ArrowLeft: 'MoveWordLeft', ArrowRight: 'MoveWordRight', Backspace: 'DeleteWordBackward', Delete: 'DeleteWordForward' };
  function macEditingCommands(ev, platform) {
    if ((platform || process.platform) !== 'darwin' || !ev || ev.type !== 'key' || ev.action === 'up') return null;
    const m = Number(ev.modifiers) || 0, alt = m & 1, ctrl = m & 2, meta = m & 4, shift = m & 8;
    const k = String(ev.key || ''), key = k.length === 1 ? k.toLowerCase() : k;
    const moves = /^(Arrow|Backspace|Delete)/.test(k);
    let cmd = null;
    if (meta && !ctrl && !alt) cmd = key === 'z' ? (shift ? 'Redo' : 'Undo') : (MAC_META_COMMANDS[key] || null);
    else if (alt && !ctrl && !meta) cmd = MAC_ALT_COMMANDS[k] || null;
    if (!cmd) return null;
    if (shift && moves && /^Move/.test(cmd)) cmd += 'AndModifySelection';
    return [cmd];
  }
  /* REAL KEY PRESSES (plan 2.3b, 2026-11-30). browser.press used to send a keyDown/keyUp pair carrying only `key`:
     no keyCode, no text, no modifiers. Blink runs its default key actions from the virtual key code and the
     character, so Enter never submitted a form or broke a textarea line, Tab never moved focus, Backspace deleted
     nothing, and "Control+A" was a key named "Control+A" — every one answered "pressed" and did nothing. This turns
     the agent's key name into the events a real keyboard sends (US layout, what Puppeteer and Playwright model):
     each held modifier goes down first, the key carries key/code/windowsVirtualKeyCode and, when it types, its
     text; then everything comes up in reverse. Pure: the platform is passed in. */
  const PRESS_MODIFIERS = {
    alt: { name: 'Alt', bit: 1, code: 'AltLeft', vk: 18 }, option: { name: 'Alt', bit: 1, code: 'AltLeft', vk: 18 },
    control: { name: 'Control', bit: 2, code: 'ControlLeft', vk: 17 }, ctrl: { name: 'Control', bit: 2, code: 'ControlLeft', vk: 17 },
    meta: { name: 'Meta', bit: 4, code: 'MetaLeft', vk: 91 }, cmd: { name: 'Meta', bit: 4, code: 'MetaLeft', vk: 91 },
    command: { name: 'Meta', bit: 4, code: 'MetaLeft', vk: 91 }, win: { name: 'Meta', bit: 4, code: 'MetaLeft', vk: 91 },
    shift: { name: 'Shift', bit: 8, code: 'ShiftLeft', vk: 16 }
  };
  // Control on Windows/Linux, Cmd on a Mac: the "select all / copy / undo" modifier wherever the browser runs
  const PRESS_PLATFORM_MOD = { controlormeta: 1, cmdorctrl: 1, commandorcontrol: 1, mod: 1 };
  const PRESS_NAMED = {};
  [['Enter', 'Enter', 13, '\r'], ['Tab', 'Tab', 9], ['Backspace', 'Backspace', 8], ['Escape', 'Escape', 27], ['Delete', 'Delete', 46],
    ['Insert', 'Insert', 45], ['Home', 'Home', 36], ['End', 'End', 35], ['PageUp', 'PageUp', 33], ['PageDown', 'PageDown', 34],
    ['ArrowLeft', 'ArrowLeft', 37], ['ArrowUp', 'ArrowUp', 38], ['ArrowRight', 'ArrowRight', 39], ['ArrowDown', 'ArrowDown', 40],
    [' ', 'Space', 32, ' '], ['CapsLock', 'CapsLock', 20], ['ContextMenu', 'ContextMenu', 93]]
    .forEach(([key, code, vk, text]) => { PRESS_NAMED[key.toLowerCase()] = { key, code, vk, text: text || '' }; });
  for (let i = 1; i <= 12; i++) PRESS_NAMED['f' + i] = { key: 'F' + i, code: 'F' + i, vk: 111 + i, text: '' };
  Object.entries({ esc: 'escape', return: 'enter', del: 'delete', up: 'arrowup', down: 'arrowdown', left: 'arrowleft', right: 'arrowright',
    space: ' ', spacebar: ' ', pgup: 'pageup', pgdn: 'pagedown', ins: 'insert' }).forEach(([a, k]) => { PRESS_NAMED[a] = PRESS_NAMED[k]; });
  // US-layout printable keys: [unshifted, shifted, code, windowsVirtualKeyCode]
  const PRESS_PRINTABLE = {};
  [['1', '!', 'Digit1', 49], ['2', '@', 'Digit2', 50], ['3', '#', 'Digit3', 51], ['4', '$', 'Digit4', 52], ['5', '%', 'Digit5', 53],
    ['6', '^', 'Digit6', 54], ['7', '&', 'Digit7', 55], ['8', '*', 'Digit8', 56], ['9', '(', 'Digit9', 57], ['0', ')', 'Digit0', 48],
    ['-', '_', 'Minus', 189], ['=', '+', 'Equal', 187], ['[', '{', 'BracketLeft', 219], [']', '}', 'BracketRight', 221],
    [String.fromCharCode(92), '|', 'Backslash', 220], [';', ':', 'Semicolon', 186], ["'", '"', 'Quote', 222], [',', '<', 'Comma', 188],
    ['.', '>', 'Period', 190], ['/', '?', 'Slash', 191], ['`', '~', 'Backquote', 192]]
    .forEach(([lo, hi, code, vk]) => { PRESS_PRINTABLE[lo] = { lo, hi, code, vk, shifted: false }; PRESS_PRINTABLE[hi] = { lo, hi, code, vk, shifted: true }; });
  for (let i = 0; i < 26; i++) {
    const lo = String.fromCharCode(97 + i), hi = lo.toUpperCase(), row = { lo, hi, code: 'Key' + hi, vk: 65 + i };
    PRESS_PRINTABLE[lo] = Object.assign({ shifted: false }, row); PRESS_PRINTABLE[hi] = Object.assign({ shifted: true }, row);
  }
  /* "Enter", "Shift+Tab", "Control+A", "ctrl+shift+z", "Meta+ArrowLeft", "ControlOrMeta+a", "a", "@", "é".
     -> { ok: true, label, modifiers, downs: [CDP params...], ups: [...] } or { ok: false, reason }. */
  function pressPlan(spec, platform) {
    platform = String(platform || process.platform);
    const raw = String(spec == null ? '' : spec);
    if (!raw.length) return { ok: false, reason: 'no key was named' };
    // "+" and "Control++" name the plus key itself
    let parts = raw === '+' ? ['+'] : /.\+\+$/.test(raw) ? raw.slice(0, -2).split('+').concat(['+']) : raw.split('+');
    parts = parts.map(p => p.trim() || p);   // "Control + A" reads as Control+A; a lone " " stays the space key
    if (parts.some(p => p === '')) return { ok: false, reason: '"' + raw + '" is not a key or a chord of keys' };
    const mods = [];
    let bits = 0;
    for (const p of parts.slice(0, -1)) {
      let m = PRESS_MODIFIERS[p.toLowerCase()];
      if (!m && PRESS_PLATFORM_MOD[p.toLowerCase()]) m = platform === 'darwin' ? PRESS_MODIFIERS.meta : PRESS_MODIFIERS.control;
      if (!m) return { ok: false, reason: '"' + p + '" in "' + raw + '" is not a modifier (use Control, Shift, Alt or Meta)' };
      if (bits & m.bit) continue;
      bits |= m.bit; mods.push(m);
    }
    const last = parts[parts.length - 1], lower = last.toLowerCase();
    let k;
    const named = last.length > 1 ? PRESS_NAMED[lower] : (last === ' ' ? PRESS_NAMED[' '] : null);
    const lone = last.length > 1 ? (PRESS_MODIFIERS[lower] || (PRESS_PLATFORM_MOD[lower] ? (platform === 'darwin' ? PRESS_MODIFIERS.meta : PRESS_MODIFIERS.control) : null)) : null;
    if (named) k = { key: named.key, code: named.code, vk: named.vk, text: named.text };
    else if (lone) {
      // a modifier pressed alone ("Shift"): it goes down and up on its own
      if (!(bits & lone.bit)) { bits |= lone.bit; mods.push(lone); }
      k = null;
    } else if (Array.from(last).length === 1) {
      const row = PRESS_PRINTABLE[last];
      if (row) {
        // with a modifier a letter is named by the key it sits on ("Control+A" is Ctrl + the A key); Shift picks its case
        const shift = !!(bits & 8) || (mods.length === 0 && row.shifted);
        const ch = mods.length === 0 || !/^[a-z]$/i.test(last) ? last : (shift ? row.hi : row.lo);
        k = { key: ch, code: row.code, vk: row.vk, text: ch };
      } else k = { key: last, code: '', vk: 0, text: last };   // a character off the US layout (é, ß, 😀): typed as itself
    } else return { ok: false, reason: '"' + last + '" is not a key name (for example Enter, Tab, Escape, Backspace, ArrowDown, F5, a, or a chord such as Control+A)' };
    // any modifier but Shift turns a typing key into a shortcut: no character is typed (what a real keyboard does)
    if (k && (bits & ~8)) k.text = '';
    const downs = [], ups = [];
    let held = 0;
    for (const m of mods) {
      held |= m.bit;
      downs.push({ type: 'rawKeyDown', key: m.name, code: m.code, windowsVirtualKeyCode: m.vk, nativeVirtualKeyCode: m.vk, modifiers: held, location: 1 });
    }
    if (k) {
      const ev = { key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk, modifiers: bits };
      const commands = macEditingCommands({ type: 'key', action: 'down', key: k.key, modifiers: bits }, platform);
      const down = Object.assign({ type: k.text ? 'keyDown' : 'rawKeyDown' }, k.text ? { text: k.text, unmodifiedText: k.text } : {}, ev);
      if (commands) down.commands = commands;
      downs.push(down);
      ups.push(Object.assign({ type: 'keyUp' }, ev));
    }
    for (let i = mods.length - 1; i >= 0; i--) {
      held &= ~mods[i].bit;
      ups.push({ type: 'keyUp', key: mods[i].name, code: mods[i].code, windowsVirtualKeyCode: mods[i].vk, nativeVirtualKeyCode: mods[i].vk, modifiers: held, location: 1 });
    }
    const label = mods.map(m => m.name).concat(k ? [k.key === ' ' ? 'Space' : k.key] : []).join('+');
    return { ok: true, label, modifiers: bits, downs, ups };
  }
  /* WHO HOLDS THIS PROFILE (macOS / Linux). A running Chromium marks its user-data-dir with a SingletonLock symlink
     whose target is "<hostname>-<pid>". A second Chromium started on that profile while the owner is still alive hands
     its command line to the owner and exits ("exited before CDP ownership"). Returns the owner's pid when it is THIS
     machine's and still alive, else null (no lock, a stale lock, or another host's). Pure: every effect is injected. */
  function profileOwnerPid(o) {
    o = o || {};
    let target;
    try { target = String((o.readlink || FS.readlinkSync)(P.join(String(o.dir || ''), 'SingletonLock'))); } catch (_) { return null; }
    const m = /^(.*)-(\d+)$/.exec(target);
    if (!m) return null;
    if (m[1] !== (o.hostname || OS.hostname())) return null;
    const pid = Number(m[2]);
    try { (o.alive || (p => process.kill(p, 0)))(pid); return pid; } catch (_) { return null; }
  }
  /* LINUX + THE DOWNLOADED BROWSER (release review 2026-09-30). Chrome for Testing has no setuid sandbox helper and no
     AppArmor profile; on Ubuntu 23.10+ / 24.04 (kernel.apparmor_restrict_unprivileged_userns = 1) it aborts with
     "No usable sandbox!". An INSTALLED Chrome/Chromium ships the profile that lets it sandbox, so it is never
     affected. Only in that exact case — our own download, on Linux, with the restriction on — the browser starts with
     --no-sandbox (what Playwright does for its bundled Chromium); every other case keeps Chrome's sandbox. */
  function needsNoSandbox(o) {
    o = o || {};
    if ((o.platform || process.platform) !== 'linux' || !o.chromePath) return false;
    let own = null; try { own = o.ownChrome !== undefined ? o.ownChrome : extraChrome(); } catch (_) { own = null; }
    if (!own || P.resolve(String(own)) !== P.resolve(String(o.chromePath))) return false;
    try {
      const read = o.readFile || (p => FS.readFileSync(p, 'utf8'));
      return String(read('/proc/sys/kernel/apparmor_restrict_unprivileged_userns')).trim() === '1';
    } catch (_) { return false; }   // no such setting: user namespaces are not restricted, the sandbox works
  }
  function resolveChrome(wantHeaded, existsSync) {
    existsSync = existsSync || FS.existsSync;
    const exists = (c) => { try { return existsSync(c.path); } catch (_) { return false; } };
    /* A WINDOW THE COMMANDER USES is their own installed Chrome / Edge / Chromium first — a Playwright test build shows
       "Chrome for Testing" banners and is what sign-in pages trust least. Headless work keeps the old order. */
    if (wantHeaded) for (const c of CHROME_CANDIDATES) { if (!c.headless && !/ms-playwright/.test(c.path) && exists(c)) return { path: c.path, headless: false }; }
    for (const c of CHROME_CANDIDATES) { if (!c.headless && exists(c)) return { path: c.path, headless: false }; }
    let own = null; try { own = extraChrome(); } catch (e) { failNote('browser.extra-chrome', e); }
    if (own && exists({ path: own })) return { path: own, headless: false };
    for (const c of CHROME_CANDIDATES) { if (c.headless && exists(c)) return { path: c.path, headless: true }; }
    return null;
  }
  // Back-compat shim (tests/other callers): return just the path of the first existing binary.
  function findChrome(existsSync) {
    const r = resolveChrome(false, existsSync);
    return r ? r.path : '';
  }

  class CdpClient {
    constructor(ws, timeoutMs) {
      this.ws = ws;
      this.timeoutMs = timeoutMs || 15000;
      this.id = 0;
      this.pending = new Map();
      this.handlers = new Map();
      /* A DEAD BROWSER ANSWERS NOTHING. When Chromium exits (the station window closed, a crash) its socket closes,
         and every command in flight used to sit out its whole timeout — and every later command went into a dead
         socket and did the same (measured: 15 s per call after the station window was closed). Now the close fails
         them at once, and `closed` lets the driver report itself dead so the session starts a fresh browser. */
      this.closed = false;
      const gone = () => {
        if (this.closed) return;
        this.closed = true;
        for (const [id, p] of this.pending) { this.pending.delete(id); if (p.timer) clearTimeout(p.timer); p.reject(new Error('CDP connection closed: the browser went away')); }
      };
      ws.addEventListener('close', gone);
      ws.addEventListener('error', gone);
      ws.addEventListener('message', e => {
        let m; try { m = JSON.parse(e.data); } catch (_) { return; }
        if (m.id && this.pending.has(m.id)) {
          const p = this.pending.get(m.id); this.pending.delete(m.id);
          if (p.timer) clearTimeout(p.timer);
          m.error ? p.reject(new Error(m.error.message || 'CDP error')) : p.resolve(m.result || {});
        } else if (m.method) {
          const hs = this.handlers.get(m.method) || [];
          // The sessionId rides along as a second argument: a handler that must REPLY to an event
          // (Fetch.requestPaused) has to answer on the session the event came from, not the active one.
          for (const h of hs) { try { h(m.params || {}, m.sessionId); } catch (_) {} }
        }
      });
    }
    // `timeoutMs` overrides the client default for ONE call. Navigation needs a much larger budget than an
    // ordinary command: Page.navigate does not resolve until the navigation COMMITS, so a slow origin, a
    // redirect chain, or an anti-bot challenge can legitimately outlast a budget sized for Runtime.evaluate.
    send(method, params, sessionId, timeoutMs) {
      const id = ++this.id;
      const budget = timeoutMs || this.timeoutMs;
      return new Promise((resolve, reject) => {
        if (this.closed) { reject(new Error('CDP connection closed: the browser went away')); return; }
        const timer = setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error('CDP timeout: ' + method)); } }, budget);
        if (timer && typeof timer.unref === 'function') timer.unref();
        this.pending.set(id, { resolve, reject, timer });
        const message = { id, method, params: params || {} };
        if (sessionId) message.sessionId = sessionId;
        try { this.ws.send(JSON.stringify(message)); }
        catch (e) { this.pending.delete(id); clearTimeout(timer); reject(new Error('CDP connection closed: ' + ((e && e.message) || e))); }
      });
    }
    on(method, fn) {
      const hs = this.handlers.get(method) || [];
      hs.push(fn); this.handlers.set(method, hs);
    }
    close() { try { this.ws.close(); } catch (_) {} }
  }

  /* What Storage.getCookies returns → what Storage.setCookies takes. A cookie with no expiry stays one; a host-only cookie
     (no leading dot, __Host- among them) stays host-only, which Chromium reads from the domain's shape. */
  const SEED_COOKIES_MS = 15000;
  const STARTUP_TAB_MS = 8000;
  // what a run browsing on the signed-out fallback is told (makeBrowserSession profileDeps, SIGNED-OUT FALLBACK)
  const SIGNED_OUT_NOTE = 'Signed out: the station\'s signed-in browser was busy with another run, so this ran in a fresh signed-out browser (no cookies, no saved sign-ins).';
  function cookieParams(list) {
    const out = [];
    for (const c of (Array.isArray(list) ? list : [])) {
      if (!c || typeof c.name !== 'string' || !c.domain) continue;
      const one = { name: c.name, value: String(c.value == null ? '' : c.value), domain: String(c.domain), path: String(c.path || '/'), secure: !!c.secure, httpOnly: !!c.httpOnly };
      if (c.sameSite) one.sameSite = c.sameSite;
      if (c.priority) one.priority = c.priority;
      if (c.sourceScheme) one.sourceScheme = c.sourceScheme;
      if (Number(c.sourcePort) > 0) one.sourcePort = Number(c.sourcePort);
      if (c.partitionKey) one.partitionKey = c.partitionKey;
      if (c.session !== true && Number(c.expires) > 0) one.expires = Number(c.expires);
      out.push(one);
    }
    return out;
  }
  function makeCdpDriver(deps) {
    deps = deps || {};
    const fetchImpl = deps.fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
    const WebSocketImpl = deps.WebSocketImpl || (typeof WebSocket !== 'undefined' ? WebSocket : null);
    const spawn = deps.spawn || CP.spawn;
    const startPinnedProxy = require('./browser-proxy.js').startPinnedProxy;
    // HEADLESS BY DEFAULT (2026-07-07 direction): research must never open a window on the user's screen.
    // A window appears only when the CALL asked for one (deps.headed — browser.navigate visible:true, i.e.
    // the Commander asked to watch) and no headless env pins it down (CI/soak rigs still win). Legacy
    // deps.headless===true keeps forcing headless for injected test rigs.
    const wantHeaded = deps.forceHeadless !== true && !!deps.headed && !headlessRequested(deps.env) && deps.headless !== true;
    // Resolve the binary honoring the headed preference (skip headless-shell when headed).
    let chromePath = deps.chrome || null, binIsHeadlessOnly = false;
    if (!chromePath) {
      const r = resolveChrome(wantHeaded, deps.existsSync);
      if (r) { chromePath = r.path; binIsHeadlessOnly = r.headless; }
    }
    // Production passes cdpPort 0, meaning "give this run its own private endpoint" — a
    // process-wide port can attach to another agent's browser. We honour that request by
    // allocating a NON-zero ephemeral port ourselves (see allocateEphemeralPort): literal 0
    // reaches Chromium as an automation signal and sets navigator.webdriver.
    const cdpPort = deps.cdpPort == null ? DEFAULT_PORT : Number(deps.cdpPort);
    const privatePort = cdpPort === 0;
    // `let`: a launch the HELD persistent profile defeated moves, once, to a fresh temporary profile (heldFallback below)
    let profileDir = deps.profileDir || P.join(OS.tmpdir(), 'starnet-browser-' + process.pid);
    let heldFallback = null, heldFallbackDir = null, heldFailure = null;
    // the durable station profile is in play only until a held-profile fallback moved this browser off it
    const onPersistent = () => !!deps.profileIsPersistent && !heldFallback;
    /* SAVED SIGN-INS ON A TEMPORARY PROFILE (Etsy report, 2026-11-06: "it keeps on signing me out and my agent keeps on
       asking me to sign in"). A run that loses the durable profile to the open station browser used to browse signed out.
       deps.seedCookies copies the saved sign-ins into this browser before its first page. null = not known yet: that
       counts as holding them, so browser.eval stays refused until the seed has really come back empty. */
    let seededSignIns = null;
    let startupTabs = false;   // the first seconds after a launch: a tab with no opener is the browser's own
    const holdsSavedSignIns = () => typeof deps.seedCookies === 'function' && seededSignIns !== 0;
    async function seedSavedSignIns() {
      if (typeof deps.seedCookies !== 'function') return;
      let list = [];
      let timer;
      try {
        list = await Promise.race([Promise.resolve().then(() => deps.seedCookies()), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('reading the saved sign-ins took too long')), SEED_COOKIES_MS); })]);
      } catch (e) { failNote('browser.seed-cookies.read', e); }
      finally { clearTimeout(timer); }
      const cookies = cookieParams(list);
      let applied = 0;
      if (cookies.length) {
        try { await cdp.send('Storage.setCookies', { cookies }); applied = cookies.length; }
        catch (_) {
          // the whole batch is refused for one bad cookie: every other sign-in still goes in
          for (const one of cookies) { try { await cdp.send('Storage.setCookies', { cookies: [one] }); applied++; } catch (e) { failNote('browser.seed-cookies.one', new Error(String((e && e.message) || e).slice(0, 200))); } }
        }
      }
      seededSignIns = applied;
    }
    /* The durable profile's cookies, for the host to seed another browser. Never a tool: no agent can reach this. */
    async function exportCookies() {
      if (!onPersistent()) return [];
      await connect();
      const r = await cdp.send('Storage.getCookies', {});
      return (r && Array.isArray(r.cookies)) ? r.cookies : [];
    }
    // Page-realm safety/settle state must be readable by the driver, but fixed product-named globals
    // are an avoidable signature. Opaque per-profile slots preserve the contract without publishing
    // `__STARNET_*` on every site.
    const inputMarker = internalMarker(profileDir, 'input');
    const settleMarker = internalMarker(profileDir, 'settle');
    // #104: per tab, the one upload click listening to that tab's Page events (pageFileChooser); a bare endpoint's session is ''
    const chooserWaits = new Map();
    const chooserWaitFor = sid => chooserWaits.get(sid || '') || chooserWaits.get('') || null;
    let chooserEvents = 0, requestsStarted = 0;   // Chrome's own counts: choosers it reported, requests it saw start
    const inputStateExpr = 'globalThis[' + JSON.stringify(inputMarker) + ']';
    const settleBootstrap = settleSource(settleMarker);
    const settleProbe = settleProbeSource(settleMarker);
    const stationMetrics = { width: 1440, height: 900, screenWidth: 1440, screenHeight: 900, deviceScaleFactor: 1, mobile: false };
    // Stale from a previous run on this profile; cleared so nothing can mistake it for live state.
    let activePortFile = P.join(profileDir, 'DevToolsActivePort');
    const timeoutMs = deps.timeoutMs || 15000;
    // Navigation is the one command whose duration is the SITE's to decide, not ours, so it gets its own
    // budget. Derived from timeoutMs (so an injected test rig scales with it) and floored well above it.
    // MUST stay comfortably under the browser.navigate TOOL budget (NAV_TOOL_TIMEOUT_MS below): if the outer
    // tool timeout fired first it would abort the run() mid-flight and the Page.stopLoading recovery would
    // never happen - leaving exactly the wedged session that change exists to prevent.
    const navTimeoutMs = deps.navTimeoutMs || Math.max(timeoutMs * 2, 30000);
    // Auto-wait thresholds are injectable so a test can drive the real settle loop (including the
    // budget-exhausted path) without burning the production ceilings in wall-clock time.
    const settleQuietPolls = deps.settleQuietPolls == null ? SETTLE_QUIET_POLLS : Number(deps.settleQuietPolls);
    const settleNavBudgetMs = deps.settleNavBudgetMs == null ? SETTLE_NAV_BUDGET_MS : Number(deps.settleNavBudgetMs);
    const settleActionBudgetMs = deps.settleActionBudgetMs == null ? SETTLE_ACTION_BUDGET_MS : Number(deps.settleActionBudgetMs);
    const closeExitWaitMs = Number(deps.closeExitWaitMs) > 0 ? Number(deps.closeExitWaitMs) : 8000;
    const settleEmptyGraceMs = deps.settleEmptyGraceMs == null ? SETTLE_EMPTY_GRACE_MS : Number(deps.settleEmptyGraceMs);
    const settleMinObserveMs = deps.settleMinObserveMs == null ? SETTLE_MIN_OBSERVE_MS : Number(deps.settleMinObserveMs);
    const downloadWaitMs = deps.downloadWaitMs == null ? DOWNLOAD_WAIT_MS : Math.max(0, Number(deps.downloadWaitMs));
    const inputSleep = typeof deps.inputSleep === 'function' ? deps.inputSleep : sleep;
    if (!fetchImpl || !WebSocketImpl) throw new Error('browser unavailable: Node WebSocket/fetch is not available');
    /* ATTACH MODE. deps.attachPort names an ALREADY-RUNNING Chrome's DevTools port (the Commander started
       it with --remote-debugging-port). We launch nothing, so we need no Chromium binary of our own — the
       missing-Chromium refusal below would be wrong here and is skipped. Everything downstream is
       identical: the same CDP driver over the same protocol. */
    const attachPort = deps.attachPort == null ? null : Number(deps.attachPort);
    if (attachPort !== null && (!Number.isInteger(attachPort) || attachPort < 1 || attachPort > 65535)) {
      throw new Error('browser attach: port must be an integer 1-65535');
    }
    // No browser on this computer: one is downloaded on first use when the host can (deps.ensureChromium), else refuse.
    if (!chromePath && attachPort === null && typeof deps.ensureChromium !== 'function') throw new Error('browser unavailable: Chromium not found; set STARNET_CHROME');
    // We run headed only if requested AND the chosen binary can actually show a window.
    let headed = wantHeaded && !binIsHeadlessOnly;

    let proc = null, procExited = false, procError = null, procClosePromise = null, cdp = null, consoleLog = [], dialog = null, attachedPort = null;
    let networkProxy = null, proxyFailed = false;
    const proxyCloseResults = new WeakMap();   // retain each proxy's pending/failed cleanup across close callers
    // true once tab 0's target went away and no other tab was left to take its place (see openerLost)
    let pageLost = false;
    const allowedLocalOrigins = new Set();
    function allowLocal(url) {
      allowedLocalOrigins.add(new URL(url).origin);
      if (networkProxy) networkProxy.allowLocal(url);
    }
    // `let`, not const: the station's shared browser outlives a run, and the next agent to drive it must get its
    // downloads in ITS OWN jail (setDownloadDir below). A per-run browser never changes these.
    let downloadDir = deps.downloadDir || null;
    let downloads = downloadDir ? makeDownloadLedger(downloadDir) : null;
    // Owned-browser identity is derived after CDP connects. Windows Chrome GUI binaries often emit
    // nothing for `chrome.exe --version`; launch-time probing alone left their UA as HeadlessChrome.
    // Attached Commander-owned Chrome is intentionally excluded from every override.
    let stationIdentity = null;
    /* NETWORK TRUTH. navigate() used to return only location.href, so a 403, a 404 and a page that
       simply rendered nothing were indistinguishable to the agent — it would "read" an error page and
       report its contents as the answer. The Network domain gives the main document's real status, and
       an in-flight request count that makes auto-wait aware of XHR that has not landed yet. */
    let mainFrameId = null, lastResponse = null;
    const inflight = new Set();
    const runtimeConsoleSessions = new Set();
    /* REQUEST LOG. `browser.console` already lets the agent see what the page SAID; this is what the
       page DID. Without it "the button did nothing" is unfalsifiable — you cannot tell a 401 from a
       CORS refusal from a request that was never made. Bounded like consoleLog, and deliberately
       header-free: Authorization/Cookie live in headers, and the agent does not need them to debug. */
    const NETLOG_MAX = 200;
    let netLog = [];
    const netById = new Map();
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
    for (const ch of String(deps.inputSeed || profileDir)) {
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
    function netRecord(requestId, patch) {
      let row = netById.get(requestId);
      if (!row) {
        row = { id: requestId, method: '', url: '', type: '', status: 0, bytes: 0, failure: null, done: false };
        netById.set(requestId, row);
        netLog.push(row);
        if (netLog.length > NETLOG_MAX) { const drop = netLog.shift(); netById.delete(drop.id); }
      }
      Object.assign(row, patch);
      return row;
    }
    const frameSessions = new Map();   // CDP sessionId -> frameId, for every adopted (out-of-process) iframe
    /* TABS. pageSessions holds every adopted extra page target in the order it appeared. activeSession
       is the CDP session every page-scoped command targets: null means the ORIGINAL tab, so the default
       behaviour of every existing tool is byte-identical until the agent explicitly switches. That
       matters — the failure mode of a multi-target driver is quietly reading the WRONG DOM, so
       switching is never implicit. */
    const pageSessions = new Map();    // CDP sessionId -> targetId, for every adopted extra tab
    /* THE MAIN DOCUMENT EACH TAB SHOWS, as Chrome's own events report it (run-paths-polish, review round 7 minor 4): a
       Page.frameNavigated for a main frame carries the loaderId of the document that just committed in that tab ('' is
       the session-less page endpoint). browser.upload's staged copies ask "is the page I was handed to still there?"
       (uploadDocAlive), and a renderer that is busy answers no command in time; the browser-side event needs none.
       Only events write it (a seeded guess never could tell a later navigation it missed). */
    const mainLoaders = new Map();
    const tabWaiters = new Set();      // bounded observers waiting for popup adoption to become visible
    let activeSession = null;
    /* TAB EPOCH: bumps whenever the tab the driver acts on went away underneath the agent (tab 0 closed while the agent
       was on it - openerLost - or the selected tab closed). Refs carry node x/y, and click/type dispatch at those
       coordinates on whatever tab is current - so a ref minted on the dead tab would land on a page the agent never
       snapshotted. The session compares the epoch a ref was minted in with this one and refuses across a change, and an
       input action in flight stops at the change (pinTab). */
    let tabEpoch = 0;
    function wakeTabWaiters() {
      for (const wake of Array.from(tabWaiters)) {
        try { wake(); } catch (_) {}
      }
    }
    /* POPUP ADOPTION. A popup is only safe to allow if EVERY new page target is paused before its
       first statement and shimmed. That needs auto-attach on the BROWSER connection: measured,
       Target.setAutoAttach sent on a PAGE session covers that page's own subordinate targets
       (out-of-process iframes, workers) and NEVER fires for a popup, even when /json/list proves the
       target exists. So we connect to the browser endpoint; if that fails we fall back to the page
       endpoint with popups BLOCKED, which is the old behaviour. openerSession is the original tab -
       under browser-level auto-attach every command is session-scoped, including tab 0's. */
    let popupsAdopted = false, openerSession = null, openerTargetId = null, resolveOpenerAttach;
    const openerAttach = new Promise(resolve => { resolveOpenerAttach = resolve; });
    function adoptOpenerSession(sessionId, targetId) {
      if (openerSession !== null) return false;
      openerSession = sessionId;
      openerTargetId = targetId || null;
      if (resolveOpenerAttach) {
        resolveOpenerAttach(sessionId);
        resolveOpenerAttach = null;
      }
      return true;
    }
    function prepareAdoptedPage(sessionId, targetId, allowPopups) {
      installStationIdentity(sessionId).catch(() => {});
      installStationMetrics(sessionId).catch(() => {});
      cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: syntheticInputSource(allowPopups, inputMarker) }, sessionId).catch(() => {});
      cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: settleBootstrap }, sessionId).catch(() => {});
      pageSessions.set(sessionId, targetId);
      wakeTabWaiters();
      cdp.send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {
        pageSessions.delete(sessionId);
        wakeTabWaiters();
        if (cdp && targetId) cdp.send('Target.closeTarget', { targetId }).catch(() => {});
      });
    }
    async function preferVisibleAttachedPage() {
      if (attachPort === null || !openerSession || !pageSessions.size) return;
      const candidates = [openerSession].concat(Array.from(pageSessions.keys()));
      const states = await Promise.all(candidates.map(async sid => {
        try {
          const r = await cdp.send('Runtime.evaluate', {
            expression: '({ visibility: document.visibilityState, focused: document.hasFocus() })',
            returnByValue: true
          }, sid);
          return { sid, state: r && r.result && r.result.value };
        } catch (_) { return { sid, state: null }; }
      }));
      // A focused document wins across multiple Chrome windows. If Chrome itself is not foreground,
      // visibility still distinguishes the selected tab in each non-minimized window.
      const chosen = states.find(x => x.state && x.state.focused)
        || states.find(x => x.state && x.state.visibility === 'visible');
      const visible = chosen && chosen.sid;
      if (!visible || visible === openerSession) return;
      const currentTargetId = pageSessions.get(visible) || null;
      const backgroundSession = openerSession;
      const backgroundTargetId = openerTargetId;
      pageSessions.delete(visible);
      openerSession = visible;
      openerTargetId = currentTargetId;
      // The first protocol event was held paused for main-page setup. Once a different, actually visible
      // tab becomes tab 0, prepare and resume that first event as an ordinary background tab instead.
      prepareAdoptedPage(backgroundSession, backgroundTargetId, true);
    }
    /* TAB 0 WENT AWAY (customer, 0.13.1 macOS: every call failed "Session with given id not found" while the browser
       still read as alive). Under browser-level attach even the original tab is a session, and its target can go away
       on its own: the Commander closes the tab or the window (macOS keeps Chrome running with no window), the site
       calls window.close, a crashed or discarded tab detaches. Before this, openerSession kept the dead id forever.
       If another tab is still open on our OWN browser, it becomes tab 0: it was adopted with the shim already in place
       (prepareAdoptedPage), so isolation holds, and a signed-in popup is kept rather than thrown away. Otherwise
       pageLost turns alive() false and the next call starts a fresh browser on the same profile. The Commander's own
       Chrome is never re-pointed at whichever of their other tabs happens to be first: there the loss is reported. */
    function openerLost() {
      const dead = openerSession;
      inflight.clear();   // the dead tab's requests never finish, and waitForSettle would burn its whole budget on them
      const next = attachPort === null ? pageSessions.keys().next() : { done: true };
      if (next.done) {
        tabEpoch++;       // no page left at all: every ref (and any action in flight) is aimed at nothing
        pageLost = true;
        openerSession = null; openerTargetId = null; activeSession = null;
        wakeTabWaiters();
        return;
      }
      /* The epoch moves only when the agent was ON the dead tab (tab 0 not switched away from, or selected as itself).
         An agent on a selected tab whose page is still open - an unrelated tab 0 closing, or its own tab being promoted
         to tab 0 (the same page under a new index) - keeps its refs: refusing them said "the tab that snapshot was taken
         on was closed" about a tab that was not. */
      if (activeSession === null || activeSession === dead) tabEpoch++;
      const sid = next.value, tid = pageSessions.get(sid) || null;
      pageSessions.delete(sid);
      openerSession = sid; openerTargetId = tid;
      // a page target's main frame id is its target id: keeps lastResponse (the HTTP status navigate reports) truthful
      mainFrameId = tid;
      // the promoted tab is tab 0 now (null routes to it), and a selection of the dead tab must never outlive it
      if (activeSession === sid || activeSession === dead) activeSession = null;
      wakeTabWaiters();
      // the screencast follows on its own (streamStart's watch restarts it when castTarget() changes)
      cdp.send('Page.enable', {}, sid).catch(e => failNote('browser.opener-promote', e));
      cdp.send('Network.enable', {}, sid).catch(e => failNote('browser.opener-promote', e));
      cdp.send('DOM.enable', {}, sid).catch(e => failNote('browser.opener-promote', e));
      if (deps.syntheticInputOnly !== false) cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, sid).catch(e => failNote('browser.opener-promote', e));
    }
    async function deriveStationIdentity(sessionId) {
      if (attachPort !== null) return null;
      let browserInfo = null, natural = null;
      try { browserInfo = await cdp.send('Browser.getVersion', {}); } catch (_) {}
      if (!browserVersionFrom(browserInfo && (browserInfo.product || browserInfo.userAgent)) &&
          !/^\d+\.\d+\.\d+\.\d+$/.test(String(deps.browserVersion || ''))) return null;
      for (let attempt = 0; attempt < 10 && !natural; attempt++) {
        try {
          const raw = await cdp.send('Runtime.evaluate', {
            expression: `(async()=>{let hints={};try{hints=navigator.userAgentData?await navigator.userAgentData.getHighEntropyValues(['architecture','bitness','model','platformVersion','uaFullVersion','fullVersionList','wow64']):{};}catch(e){}return{ua:navigator.userAgent,platform:navigator.platform,hints};})()`,
            awaitPromise: true, returnByValue: true
          }, sessionId);
          const value = raw && raw.result && raw.result.value;
          if (value && typeof value === 'object') natural = value;
        } catch (_) {}
        if (!natural) await sleep(40);
      }
      return makeCdpIdentity(browserInfo, natural, Object.assign({}, deps, { chromePath }));
    }
    function installStationIdentity(sessionId) {
      if (!stationIdentity || attachPort !== null) return Promise.resolve();
      return cdp.send('Emulation.setUserAgentOverride', stationIdentity, sessionId);
    }
    function installStationMetrics(sessionId) {
      if (attachPort !== null || headed) return Promise.resolve();
      return cdp.send('Emulation.setDeviceMetricsOverride', stationMetrics, sessionId);
    }
    /* LAUNCH RETRY. Chromium exiting before we own its DevTools endpoint is almost always transient: a profile
       still being released by the previous process, or a start that lost a race on a loaded machine. One failed
       spawn used to fail the whole call (the agent then went hunting for other browsers). Two more tries, spaced
       out, before the error is real. Attach mode never retries: that browser is not ours to start. */
    /* CLEAN START. After a Chromium on this profile ended hard (the Commander closed the station window, a crash, a
       killed sidecar), the next launch RESTORED its old tabs beside ours and was slow to report them: the driver's
       first command then waited out whole CDP timeouts (measured: 2 of 3 relaunches stalled 15 s, one 46 s). The
       browser we launch always starts on one blank tab, so forget the crashed session and mark the last exit clean.
       Cookies, logins and site data live in other files and are untouched. */
    /* ORPHANS ON OUR PROFILE. A Chromium that died at startup (measured on a starved machine: 100% CPU, <1 GB free)
       can leave a helper process holding the profile's files, and every retry then exits at once against that lock
       (EBUSY on Default/Sessions). Before a retry, end whatever still runs with THIS profile directory on its command
       line. The directory is unique to this station/run (the proc ledger uses it as the same identity token), so
       nothing else — never the Commander's own Chrome — can match. Only ever called for a browser we launched. */
    let reclaimed = false;
    // End a Chromium WE started together with its helper processes — instant, no process-table scan (that scan took
    // >15 s on a starved machine). Windows needs /T for the tree; elsewhere the group dies with the browser.
    /* ASYNCHRONOUS (release review 2026-09-30): taskkill (≤10 s) and the PowerShell profile sweep (≤15 s, measured >15 s
       on a starved box) ran as synchronous child calls on the retry / revive / profile-wait paths — exactly when the
       machine is starved — freezing every request and stream of the station for their whole run. */
    function runQuiet(cmd, args, timeout) {
      return new Promise((resolve, reject) => {
        CP.execFile(cmd, args, { timeout, windowsHide: true, maxBuffer: 1024 * 1024 }, err => (err ? reject(err) : resolve()));
      });
    }
    async function killTree(pid) {
      if (!pid) return;
      try {
        if (process.platform === 'win32') await runQuiet('taskkill', ['/T', '/F', '/PID', String(pid)], 10000);
        else process.kill(pid, 'SIGKILL');
      } catch (e) {
        if (e && (e.code === 128 || e.status === 128 || e.code === 'ESRCH')) return;   // 128/ESRCH: already gone
        failNote('browser.kill-tree', e);
        /* Measured 2026-09-30: `taskkill /T /F` can fail part-way through Chromium's tree (a helper exiting under it) and
           leave the BROWSER process itself running — the profile stays locked and close() reports a stuck browser.
           End the browser process directly; its helpers exit with it. */
        try { process.kill(pid, 'SIGKILL'); } catch (e2) { if (!(e2 && e2.code === 'ESRCH')) failNote('browser.kill-tree.direct', e2); }
      }
    }
    async function killProfileOrphans(dir) {
      if (spawn !== CP.spawn || !dir) return;   // a test rig's fake spawn owns no real processes
      const needle = String(dir).replace(/\\/g, '/');
      try {
        if (process.platform === 'win32') {
          const esc = needle.replace(/'/g, "''");
          const ps = "Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.Replace('\\','/') -like '*--user-data-dir=" + esc + "*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }";
          await runQuiet('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], 15000);
        } else {
          await runQuiet('pkill', ['-f', '--', '--user-data-dir=' + needle], 5000);
        }
      } catch (e) { if (!(e && (e.code === 1 || e.status === 1))) failNote('browser.launch-retry.orphans', e); }   // pkill exits 1 when nothing matched
    }
    /* NEVER START ON A PROFILE ANOTHER CHROMIUM STILL HOLDS. Measured 2026-09-30, Andrew's "go to github so i can
       sign in": browser.login relaunches hidden → visible on the SAME profile; the visible one started while the
       hidden one's processes were still letting go, handed off to them and exited — four times — and GitHub never
       opened. On Windows a running Chromium holds `lockfile` in its user-data-dir; it can be removed only once every
       process on the profile is gone. Wait for that (cheap when already free), and if it is still held after ~8 s,
       end whatever runs on this profile (ours by construction) and go. POSIX uses a SingletonLock symlink that a
       dead owner does not pin, so this is Windows-only. */
    async function waitProfileFree(dir) {
      if (!dir) return true;
      if ((deps.platform || process.platform) !== 'win32') {
        /* macOS / Linux: the SingletonLock symlink names the owner. Wait while that owner is alive (a closed window's
           Chromium lingers for seconds), then end what is left on this profile — same rule as the Windows lockfile. */
        for (let waited = 0; waited <= 8000; waited += 200) {
          if (!profileOwnerPid({ dir, readlink: deps.readlinkSync, hostname: deps.hostname, alive: deps.pidAlive })) return true;
          await sleep(200);
        }
        failNote('browser.profile-free', new Error('profile still held after 8 s: ending its processes'));
        await killProfileOrphans(dir);
        await sleep(600);
        return false;
      }
      const lock = P.join(dir, 'lockfile');
      for (let waited = 0; waited <= 8000; waited += 200) {
        try { if (!FS.existsSync(lock)) return true; FS.rmSync(lock, { force: true }); return true; }
        catch (e) { if (!/^(EBUSY|EPERM|EACCES)$/.test(String((e && e.code) || ''))) { failNote('browser.profile-free', e); return true; } }
        await sleep(200);
      }
      failNote('browser.profile-free', new Error('profile still held after 8 s: ending its processes'));
      await killProfileOrphans(dir);
      await sleep(600);
      return false;
    }
    function cleanStart(dir) {
      const d = P.join(dir, 'Default');
      for (const name of ['Sessions', 'Current Session', 'Current Tabs', 'Last Session', 'Last Tabs']) {
        try { FS.rmSync(P.join(d, name), { recursive: true, force: true }); } catch (e) { failNote('browser.clean-start.rm', e); }
      }
      const pf = P.join(d, 'Preferences');
      try {
        // no file: the durable profile's first run ended before Chromium wrote it, and its first sign-in lasts all the same.
        // A brand new profile has no cookies yet and is left for Chromium to set up.
        const fresh = !FS.existsSync(pf);
        if (fresh && !(onPersistent() && FS.existsSync(P.join(d, 'Network', 'Cookies')))) return;
        const j = fresh ? { profile: {} } : JSON.parse(FS.readFileSync(pf, 'utf8'));
        /* A SIGN-IN LASTS (Etsy report, 2026-11-06: "it keeps on signing me out"). Measured on Chrome 155: a login cookie
           with no expiry (a site's "stay signed in" left unticked) is on disk after any exit and is DELETED at the next
           start, unless the last exit reads as a crash. This function used to mark every exit clean, so each relaunch signed
           people out, even of a browser they had closed properly. On the durable profile the exit now always reads as a crash.
           Nothing comes back from that: the saved tabs are gone (above) and --hide-crash-restore-bubble covers the prompt.
           Measured, the alternatives do not work: --restore-last-session reopens every old tab (1, 2, 3 across relaunches)
           and session.restore_on_startup=1 in Preferences has no effect. */
        const wanted = onPersistent() ? 'Crashed' : 'Normal';
        if (j && j.profile && (j.profile.exit_type !== wanted || j.profile.exited_cleanly !== true)) {
          j.profile.exit_type = wanted; j.profile.exited_cleanly = true;
          FS.writeFileSync(pf, JSON.stringify(j));
        }
      } catch (e) { failNote('browser.clean-start.prefs', e); }
    }
    /* SINGLE-FLIGHT. Two callers reaching connect() together (the BROWSER window's picture poll and a navigation, or
       the window's warm-up and a typed address) each launched their OWN Chromium on the same profile; the second
       handed off to the first and exited — "spawned Chromium exited before CDP ownership" while a browser we started
       held the profile — and the retries collided with it. One launch at a time: every concurrent caller awaits it. */
    /* ORPHANED STATION BROWSER (#61, v0.12.5). A sidecar that ended hard (crash, guardian respawn, START FRESH /
       RESTART — all TerminateProcess on Windows) leaves the Chromium it started running on the DURABLE profile, its
       DevTools port open and its network proxy dead with its parent. Every launch on that profile then handed off to
       it and "exited before CDP ownership", and the 8 s lock wait + blind sweep did not reliably clear it. Before a
       launch on the persistent profile: if the profile is held, end exactly the processes on it that this sidecar did
       not start (browser-orphans.js: exact --user-data-dir match, ancestry check, confirmed by re-listing), then
       clear its stale locks. A browser of OURS that is still closing is left to waitProfileFree as before. */
    const orphanSweep = typeof deps.orphanSweep === 'function' ? deps.orphanSweep
      : (spawn === CP.spawn ? (o => Orphans.sweep(o)) : null);
    let lastOrphanSweep = null;
    async function healOrphans() {
      if (!orphanSweep || !onPersistent() || attachPort !== null) return null;
      let held = null;
      try { held = (typeof deps.profileHeld === 'function' ? deps.profileHeld : (d => Orphans.profileHeld(d, { platform: deps.platform, readlink: deps.readlinkSync, hostname: deps.hostname, alive: deps.pidAlive })))(profileDir); }
      catch (e) { failNote('browser.orphans.held', e); held = null; }
      if (!held || !held.held) return null;
      try { lastOrphanSweep = await orphanSweep({ profileDir, platform: deps.platform }); }
      catch (e) { failNote('browser.orphans.sweep', e); lastOrphanSweep = { ok: false, error: String((e && e.message) || e), found: 0, killed: [], survivors: [] }; }
      if (lastOrphanSweep && (lastOrphanSweep.found || lastOrphanSweep.error)) failNote('browser.orphans', new Error(Orphans.describeSweep(lastOrphanSweep)));
      return lastOrphanSweep;
    }
    let connecting = null;
    function connect() {
      if (cdp) return Promise.resolve(cdp);
      if (!connecting) connecting = connectWithRetry().finally(() => { connecting = null; });
      return connecting;
    }
    async function connectWithRetry() {
      if (cdp) return cdp;
      if (heldFailure) throw heldFailure;   // the one held-profile fallback already failed: no relaunch loop on this driver
      if (!chromePath && attachPort === null) {
        const got = await deps.ensureChromium();   // single-flight download of Chrome for Testing
        if (!got) throw new Error('browser unavailable: Chromium not found and none could be downloaded');
        chromePath = got; binIsHeadlessOnly = false; headed = wantHeaded;
      }
      let lastErr = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try { return await connectOnce(); }
        catch (e) {
          lastErr = e;
          if (attachPort !== null || !/exited before CDP ownership|could not attach to Chromium/.test(String((e && e.message) || ''))) throw e;
          failNote('browser.launch-retry', e);
          // our own attempt: its whole tree (a stuck one still holds the profile); a vanished one: sweep its orphans
          if (proc && !procExited) await killTree(proc.pid); else if (spawn === CP.spawn) await killProfileOrphans(profileDir);
          proc = null; procExited = false; procError = null; procClosePromise = null;
          if (networkProxy) { const px = networkProxy; networkProxy = null; try { await px.close(); } catch (e2) { failNote('browser.launch-retry.proxy', e2); } }
          await sleep(700 * (attempt + 1));
        }
      }
      return heldProfileFallback(lastErr);
    }
    /* HELD PROFILE (customer report 2026-10-08, Windows 10, v0.13.1: the station browser never started — "spawned
       Chromium exited before CDP ownership was established", six launch retries, lockfile never free). Some process
       StarNet cannot see by command line (a chrome.exe started as administrator, an antivirus lock) holds the durable
       profile, so every Chromium we start hands off to it and exits; the orphan sweep finds nothing to end. Bounded:
       ONCE per driver, when the launch on the PERSISTENT profile failed by hand-off AND the profile is still held,
       start on a fresh temporary profile (signed out — usingPersistentProfile() turns false and profileFallback() says
       why). If that fails too, the error names the repair. The durable profile itself is never deleted. */
    function persistentHeld() {
      try {
        const fn = typeof deps.profileHeld === 'function' ? deps.profileHeld
          : (d => Orphans.profileHeld(d, { platform: deps.platform, readlink: deps.readlinkSync, hostname: deps.hostname, alive: deps.pidAlive }));
        const h = fn(profileDir);
        return !!(h && h.held);
      } catch (e) { failNote('browser.orphans.held', e); return false; }
    }
    function profileHeldError(cause) {
      const err = new Error('The station browser could not start: another process is holding the station browser\'s profile — '
        + 'open SETTINGS › BROWSER › RESET STATION BROWSER, or end any chrome.exe that StarNet started (one started as '
        + 'administrator can\'t be closed by StarNet), then try again');
      err.code = 'BROWSER_PROFILE_HELD';
      err.cause = cause;
      return err;
    }
    async function heldProfileFallback(lastErr) {
      const handedOff = /exited before CDP ownership|could not attach to Chromium/.test(String((lastErr && lastErr.message) || ''));
      if (attachPort !== null || !deps.profileIsPersistent || heldFallback || !handedOff || !persistentHeld()) throw lastErr;
      try { heldFallbackDir = FS.mkdtempSync(P.join(OS.tmpdir(), 'starnet-browser-' + process.pid + '-held-')); }
      catch (e) { failNote('browser.profile-held-fallback', e); heldFailure = profileHeldError(lastErr); throw heldFailure; }
      heldFallback = 'Saved sign-ins are not available this session: another process is holding the station browser profile, '
        + 'so this browser started on a temporary profile.';
      failNote('browser.profile-held-fallback', new Error('another process is holding the station browser profile ' + profileDir
        + ': relaunching ONCE on a temporary profile, without saved sign-ins (' + String((lastErr && lastErr.message) || lastErr) + ')'));
      profileDir = heldFallbackDir;
      activePortFile = P.join(profileDir, 'DevToolsActivePort');
      try { return await connectOnce(); }
      catch (e) {
        failNote('browser.profile-held-fallback', e);
        if (proc && !procExited) await killTree(proc.pid);
        proc = null; procExited = false; procError = null; procClosePromise = null;
        if (networkProxy) { const px = networkProxy; networkProxy = null; try { await px.close(); } catch (e2) { failNote('browser.launch-retry.proxy', e2); } }
        heldFailure = profileHeldError(e);
        throw heldFailure;
      }
    }
    async function connectOnce() {
      if (cdp) return cdp;
      /* ATTACH: no spawn, no profile dir, no proc ledger entry. `proc` deliberately stays null, which is
         what makes close() safe — it kills `owned`, and a browser we did not start is not ours to kill.
         Shutting the Commander's real Chrome (and every unsaved tab in it) because an agent run ended
         would be indefensible. */
      /* ATTACH MODE skips ONLY the launch. `proc` deliberately stays null, and that is what makes close()
         safe: it kills `owned`, and a browser we did not start is not ours to kill — ending an agent run by
         shutting the Commander's real Chrome, with every unsaved tab in it, would be indefensible. Nothing
         is written to the proc ledger for the same reason: the sweeper must never reap a process we borrowed.
         Execution then falls through into the SAME readiness/attach/setup loop the launch path uses. */
      let launchPort;
      if (attachPort !== null) {
        launchPort = attachPort;
      } else {
      try { FS.mkdirSync(profileDir, { recursive: true }); } catch (_) {}
      if (privatePort) { try { FS.rmSync(activePortFile, { force: true }); } catch (_) {} }
      /* A REVIVED browser (the station window was closed, or Chromium died): whatever still runs on this profile is
         the old one. Measured: after a normal window close the old Chromium lingered >10 s holding the profile, and a
         relaunch waited on it forever; after a crash the first relaunch exited at once against the lock. Clear it
         first, then start one clean browser. */
      if (deps.reclaimProfile === true && !reclaimed) {
        reclaimed = true;
        /* NEVER KILL A NUMBER WE DO NOT OWN (release review 2026-09-30): Windows reuses process ids, so the dead
           browser's pid can belong to an unrelated program by now. reclaimPid is asked NOW, and answers only while
           the old driver still holds that process un-exited (its open handle pins the id). Otherwise the sweep
           matches this browser's unique profile directory, which no other program carries. */
        const ownPid = typeof deps.reclaimPid === 'function' ? deps.reclaimPid() : null;
        if (ownPid) await killTree(ownPid); else await killProfileOrphans(profileDir);
        await sleep(600);
      }
      await healOrphans();
      await waitProfileFree(profileDir);
      cleanStart(profileDir);
      // Allocated here, not by Chromium, so the launch carries no automation flag. Chromium still
      // writes the bound port into this profile's DevToolsActivePort, which stays the readiness proof.
      launchPort = privatePort ? await allocateEphemeralPort() : cdpPort;
      if (spawn === CP.spawn && deps.networkProxy !== false) {
        networkProxy = await startPinnedProxy(proxyGuards(deps.lookup));
        for (const origin of allowedLocalOrigins) networkProxy.allowLocal(origin);
      }
      PROFILE_LAUNCHES.set(profileDir, (PROFILE_LAUNCHES.get(profileDir) || 0) + 1);
      const args = ['--disable-blink-features=AutomationControlled', '--no-first-run', '--no-default-browser-check',
        '--remote-debugging-port=' + launchPort, '--window-size=1440,900',
        '--user-data-dir=' + profileDir];
      if (networkProxy) args.push('--proxy-server=http://127.0.0.1:' + networkProxy.port,
        '--proxy-bypass-list=<-loopback>');
      if (needsNoSandbox({ chromePath })) { args.push('--no-sandbox'); failNote('browser.no-sandbox', new Error('downloaded Chromium on a Linux host that restricts user namespaces: running without the Chromium sandbox')); }
      args.push('--lang=' + hostBrowserLocale(deps));
      if (headed) {
        // Visible window the user can watch (and hear — no --mute-audio in headed mode). No --new-window: on a profile
        // whose last Chrome did not exit cleanly (the window was closed hard, or it crashed) it made Chrome open a second
        // tab beside its startup one, and the driver could bind to the tab that then went away — its first command hung
        // for a full CDP timeout (measured: 2 of 3 relaunches stalled 15 s). Only a crash bubble is disabled on top.
        args.push('--hide-crash-restore-bubble');
        /* A COVERED WINDOW MUST KEEP DRAWING. Measured 2026-09-30 in the desktop app: StarNet's own window sits on top of
           the station's Chrome window, Chrome's native occlusion tracking decides nobody can see it and stops painting,
           and the in-app BROWSER view froze on the old page (0 frames/s) while the agent kept browsing. The BROWSER
           window IS somebody watching, so a covered station window keeps rendering. Only the two flags that fix that:
           background TABS keep Chrome's normal throttling (renderer backgrounding and timer throttling stay ON), so a
           page left animating in another tab does not drain a laptop for hours (release review 2026-09-30). */
        // macOS has its OWN occlusion checker, gated by the MacWebContentsOcclusion feature (read from Chromium's
        // content/app_shim_remote_cocoa/web_contents_occlusion_checker_mac.mm, 2026-10-01): turned off by name too.
        args.push('--disable-features=CalculateNativeWinOcclusion,MacWebContentsOcclusion', '--disable-backgrounding-occluded-windows');
      } else {
        args.push('--headless=new', '--hide-scrollbars', '--mute-audio');
      }
      args.push('about:blank');
      startupTabs = true;
      { const t = setTimeout(() => { startupTabs = false; }, STARTUP_TAB_MS); if (t && t.unref) t.unref(); }
      proc = spawn(chromePath, args, { stdio: 'ignore', windowsHide: !headed });
      procClosePromise = new Promise(resolve => {
        // how it exited rides the launch error (procError): "exited before CDP ownership" alone never said why (user report, 10-28)
        const child = proc;
        if (proc && proc.on) proc.on('close', (code, signal) => {
          if (proc === child && procError === null && (code !== null || signal)) procError = signal ? 'ended by ' + signal : 'exit code ' + code;
          procExited = true; resolve(true);
        });
        else resolve(true);
        if (proc && proc.on) proc.on('error', e => { procError = (e && e.message) || String(e); procExited = true; resolve(true); });
      });
      // proc-ledger: a force-killed sidecar can't run close() — record the browser so the next boot's sweep
      // reaps it. The unique profile dir is the identity token, so PID reuse (or the user's OWN Chrome,
      // same exe) never matches and is never killed.
      try {
        if (deps.ledger && proc && proc.pid) {
          const pid = proc.pid;
          deps.ledger.record({ pid, cmd: chromePath + ' --user-data-dir=' + profileDir, kind: 'browser' });
          if (proc.on) proc.on('close', () => { try { deps.ledger.release(pid); } catch (_) {} });
        }
      } catch (_) {}
      }
      // A real window starts much slower than headless on a loaded machine (measured >10 s at 100% CPU): ~30 s for it.
      // Headless full Chrome (the installed one) also missed ~10 s under a loaded gate (2026-09-30): ~20 s for it.
      const readyTries = (headed && attachPort === null) ? 120 : 80;
      for (let i = 0; i < readyTries; i++) {
        if (attachPort === null && procExited) throw new Error('spawned Chromium exited before CDP ownership was established' + (procError ? ': ' + procError : ''));
        try {
          // We chose launchPort ourselves, so it IS the endpoint — no DevToolsActivePort read-back.
          // (Chromium only writes that file when IT picked the port; installed Chrome launched on an
          // explicit port may never write it, which would strand the loop.) A successful /json/list
          // on our own private port is the readiness proof.
          const port = launchPort;
          // The BROWSER endpoint is what makes popup adoption possible; /json/list is still the
          // readiness proof and the fallback when a rig exposes no browser websocket.
          let wsUrl = null, viaBrowser = false, browserProbeTransient = false;
          if (deps.adoptPopups !== false && deps.syntheticInputOnly !== false) {
            try {
              const v = await (await fetchImpl('http://127.0.0.1:' + port + '/json/version')).json();
              if (v && v.webSocketDebuggerUrl) { wsUrl = v.webSocketDebuggerUrl; viaBrowser = true; }
            } catch (_) { wsUrl = null; browserProbeTransient = true; }
          }
          // Chrome can expose /json/list a scheduler beat before /json/version while starting under load. Falling
          // back to the page websocket on that first transient miss permanently disables popup adoption for the
          // whole run even though the browser endpoint becomes ready milliseconds later. Retry that exact failure
          // within the existing bounded readiness loop; a successful-but-unsupported /json/version response still
          // falls back immediately, and the final iterations preserve page-only compatibility.
          if (!wsUrl && browserProbeTransient && i < 30) {
            await sleep(50);
            continue;
          }
          if (!wsUrl) {
            const r = await fetchImpl('http://127.0.0.1:' + port + '/json/list');
            const targets = await r.json();
            const pg = targets.find(t => t && t.type === 'page');
            wsUrl = pg && pg.webSocketDebuggerUrl;
          }
          if (wsUrl) {
            const ws = new WebSocketImpl(wsUrl);
            await new Promise((resolve, reject) => {
              ws.addEventListener('open', resolve, { once: true });
              ws.addEventListener('error', reject, { once: true });
            });
            cdp = new CdpClient(ws, timeoutMs);
            mainLoaders.clear();   // a new connection: no document of the last one is known to be shown
            attachedPort = port;
            // Browser.* download events are emitted on the root connection, not a page session. Register
            // before enabling downloads so a fast local/file response cannot finish between setup steps.
            cdp.on('Browser.downloadWillBegin', event => { if (downloads) downloads.begin(event); });
            cdp.on('Browser.downloadProgress', event => { if (downloads) downloads.progress(event); });
            if (deps.syntheticInputOnly !== false) {
              // New page targets do not inherit a target-scoped preload. Pause every related
              // target before its scripts run and close popups; inject the same shim into any
              // out-of-process iframe before resuming it.
              /* Auto-attach is armed on BOTH the browser connection (so popups are seen) and the page
                 session (so out-of-process iframes are). A target can therefore be delivered TWICE,
                 once per connection, and the duplicate session is paused like any other — leaving it
                 unresumed wedges the parent renderer, which is the exact failure this driver already
                 fixed once. Adopt the first session for a target; immediately resume any duplicate. */
              const adoptedTargets = new Set();
              cdp.on('Target.attachedToTarget', p => {
                const info = p.targetInfo || {}, sid = p.sessionId;
                if (!sid) return;
                if (info.targetId && adoptedTargets.has(info.targetId)) {
                  Promise.resolve(cdp.send('Runtime.runIfWaitingForDebugger', {}, sid)).catch(() => {});
                  return;
                }
                if (info.targetId) adoptedTargets.add(info.targetId);
                if (info.type === 'page') {
                  if (viaBrowser && openerSession === null) {
                    // The original tab. Its setup is finished by connect() below, which needs to
                    // await it; recording the session is all that happens here.
                    adoptOpenerSession(sid, info.targetId);
                    /* …unless Chromium created it AFTER setAutoAttach: then it arrives PAUSED (waitForDebuggerOnStart),
                       and a paused page never acknowledges Page.* — connect()'s very first Page.enable waited out the
                       whole CDP timeout. Measured on relaunches of the station window after it was closed (a slower
                       start): 2 of 4 stalled 15 s, and a snapshot 46 s. It is still the launch about:blank — nothing to
                       protect yet, and connect() installs the shim before any navigation — so resume it now. */
                    if (p.waitingForDebugger) Promise.resolve(cdp.send('Runtime.runIfWaitingForDebugger', {}, sid)).catch(e => failNote('browser.opener-resume', e));
                    return;
                  }
                  /* ADOPT, don't kill. A target=_blank link or a popup used to be closed outright
                     (Target.closeTarget while still paused), so a checkout that opens in a new tab, a
                     PDF that opens beside the page, or an SSO popup was a dead end with no explanation.
                     The reason for closing was real — a new page target does NOT inherit a
                     target-scoped preload, so it could run unshimmed script — but that is exactly what
                     the iframe path already solves: attach, inject the shim, THEN resume. Runs are
                     forceHeadless, so an adopted tab can never put a window on the user's screen.
                     If the shim fails to install we still close it: fail closed, never unshimmed. */
                  /* A PAUSED PAGE TARGET IS THE MIRROR IMAGE OF A PAUSED IFRAME (both measured):
                       iframe — Page.* acknowledges; Runtime.evaluate has no execution context.
                       page   — Page.* does NOT acknowledge until resumed; Runtime.evaluate works,
                                because a popup starts life on about:blank, which HAS a context.
                     So the preload must be sent WITHOUT awaiting its reply — awaiting deadlocks until
                     the CDP timeout, and the catch would then close the very tab we set out to adopt.
                     It still takes effect; only the acknowledgement is deferred. Wire order is
                     preserved, so it is installed before the resume that triggers the navigation. */
                  /* RESUME IMMEDIATELY. A same-origin popup shares its OPENER's renderer process, so a
                     popup left paused blocks the opener's Runtime.evaluate too - the identical wedge a
                     paused out-of-process iframe caused, just reached from the other side. Measured law:
                     Page.* does not acknowledge on a paused page target, so awaiting the preload here
                     would stall until the CDP timeout and take the opener down with it.
                  The websocket is ordered, so queueing the preloads before the resume is enough for
                     them to apply to the document the popup is about to load - nothing needs awaiting.
                     about:blank is deliberately not shimmed: it has no content to protect, and reaching
                     for it is what made this path block. */
                   // Receiving this event from the browser endpoint is itself proof that popup adoption
                   // is armed, even while setAutoAttach's acknowledgement is still in flight.
                   /* EDGE'S STARTUP PAGE. Measured on Edge: a hidden browser on the durable profile, whose last exit reads as a
                      crash (cleanStart), opens its MSN new-tab page beside the first tab, and the agent then saw and loaded a tab
                      nobody asked for. Nobody can open a tab in a hidden browser, and a page's own popup has an opener, so a tab
                      with none in the first seconds after launch is the browser's own. */
                   if (!headed && attachPort === null && onPersistent() && !info.openerId && startupTabs) {
                     Promise.resolve(cdp.send('Target.closeTarget', { targetId: info.targetId })).catch(e => failNote('browser.startup-tab', e));
                     return;
                   }
                   prepareAdoptedPage(sid, info.targetId, viaBrowser);
                  return;
                }
                if (info.type !== 'iframe') {
                  // Workers have no DOM/input APIs. Resume them untouched so physics/service
                  // workers keep working; only DOM-capable targets need the preload.
                  Promise.resolve(cdp.send('Runtime.runIfWaitingForDebugger', {}, sid)).catch(() => {});
                  return;
                }
                /* AN OUT-OF-PROCESS IFRAME HAS NO EXECUTION CONTEXT WHILE PAUSED.
                   This path used to Runtime.evaluate the bootstrap into a paused OOPIF. That call
                   ALWAYS fails ("Cannot find default execution context") — there is no document yet
                   to evaluate into — so the chain rejected, the catch closed the target, and the frame
                   never resumed. A paused OOPIF blocks its PARENT's renderer, so every subsequent
                   Runtime.evaluate on the top page timed out too: measured, any page carrying a
                   cross-origin iframe (Stripe, Auth0/Okta, reCAPTCHA, a consent wall, an embed) made
                   browser.navigate hang for the full CDP timeout and then throw.
                   The preload is the ONLY thing needed and the only thing that works here:
                   Page.addScriptToEvaluateOnNewDocument DOES acknowledge on a paused OOPIF (~1ms) and
                   applies to the document the frame is about to load. Then resume. */
                Promise.resolve()
                  .then(() => installStationIdentity(sid))
                  .then(() => cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: syntheticInputSource(false, inputMarker) }, sid))
                  .then(() => cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: settleBootstrap }, sid))
                  // Remember the adopted frame. It was already attached and shimmed, but nothing ever
                  // recorded its session, so snapshot/get_text could never look inside it: a login form
                  // in an Auth0/Okta/Stripe iframe, or a consent banner, was simply invisible.
                  .then(() => { if (info.targetId) frameSessions.set(sid, info.targetId); })
                  .then(() => cdp.send('Runtime.runIfWaitingForDebugger', {}, sid))
                  // Fail closed: an unshimmed frame is removed rather than resumed. Leaving it PAUSED
                  // is the one outcome we must never pick — that is what wedged the parent page.
                  .catch(() => {
                    frameSessions.delete(sid);
                    if (cdp && info.targetId) cdp.send('Target.closeTarget', { targetId: info.targetId }).catch(() => {});
                  });
              });
              cdp.on('Target.detachedFromTarget', p => {
              if (!p || !p.sessionId) return;
              frameSessions.delete(p.sessionId);
              pageSessions.delete(p.sessionId);
              mainLoaders.delete(p.sessionId);
              wakeTabWaiters();
              // A closed tab must never leave the driver pointed at a dead session - nor its refs aimed at tab 0.
              if (activeSession === p.sessionId) { activeSession = null; tabEpoch++; }
              // …and that includes tab 0 itself
              if (openerSession && p.sessionId === openerSession) openerLost();
            });
              let initialPageCount = 1;
              if (viaBrowser && attachPort !== null) {
                try {
                  const initial = await cdp.send('Target.getTargets');
                  initialPageCount = Math.max(1, (initial && initial.targetInfos || []).filter(t => t && t.type === 'page').length);
                } catch (_) {}
              }
              await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
              if (viaBrowser) {
                // Auto-attach on the browser connection also attaches the EXISTING tab. Wait on that
                // protocol event, not a fixed scheduler-speed poll: under full-suite load the event can
                // arrive after two seconds, and installing the immutable popup block before it does is
                // permanent for the page. The ordinary CDP timeout keeps this proof bounded and fail-closed.
                await Promise.race([openerAttach, sleep(timeoutMs)]);
                popupsAdopted = openerSession !== null;
                if (popupsAdopted && attachPort !== null) {
                  // Existing Commander tabs arrive as the same attachedToTarget event as future popups,
                  // and protocol order is not UI-focus order. Wait for the initial set, then make the
                  // actually visible/focused page tab 0 before any snapshot or action can run.
                  if (initialPageCount > 1) await waitForTabCount(initialPageCount, timeoutMs);
                  await preferVisibleAttachedPage();
                }
              }
            }
            // Popups are only unblocked once adoption is proven armed. Anything else - no browser
            // endpoint, isolation disabled, the opener never attaching - keeps the old block.
            const shimSource = syntheticInputSource(popupsAdopted, inputMarker);
            const S = openerSession || undefined;   // under browser-level attach, even tab 0 is a session
            await cdp.send('Page.enable', {}, S);
            // Runtime.evaluate does not require Runtime.enable. Leave the observable Runtime domain
            // disabled during ordinary browsing; browser.console enables it lazily for the active tab
            // only when the agent explicitly asks for console diagnostics.
            if (deps.syntheticInputOnly !== false) {
              // Install for all future documents AND the current about:blank. A page click can
              // now satisfy its logical pointer-lock contract without touching Win32 ClipCursor.
              await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: shimSource }, S);
              await cdp.send('Runtime.evaluate', { expression: shimSource, awaitPromise: true }, S);
            }
            // The settle marker is measurement, not a security shim, so it installs UNCONDITIONALLY —
            // auto-wait must still work on a rig that disabled the synthetic-input isolation.
            await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: settleBootstrap }, S);
            await cdp.send('Runtime.evaluate', { expression: settleBootstrap }, S);
            await cdp.send('Network.enable', {}, S);
            await cdp.send('DOM.enable', {}, S);
            // waitForDebuggerOnStart pauses EVERY page target, the original tab included. Its setup is
            // done, so let it run - a tab left paused wedges the whole session.
            if (openerSession && deps.syntheticInputOnly !== false) {
              // Browser-level auto-attach covers TOP-LEVEL targets (that is what makes popups visible);
              // out-of-process IFRAMES hang off the page, so the page session needs its own arming or
              // cross-origin frames stop attaching entirely.
              try { await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, openerSession); } catch (_) {}
            }
            if (openerSession) { try { await cdp.send('Runtime.runIfWaitingForDebugger', {}, openerSession); } catch (_) {} }   // getFrameOwner/getBoxModel, for placing iframe content in the top page
            if (attachPort === null && !headed) {
              /* Client Hints reveal their high-entropy values only in a trustworthy origin. Probe the
                 browser's own loopback DevTools endpoint before any site is visited, then preserve those
                 native values while replacing only the headless brand/legacy-UA label. Network listeners
                 are installed below, so this owned bootstrap navigation never appears as page telemetry. */
              try { await cdp.send('Page.navigate', { url: 'http://127.0.0.1:' + launchPort + '/json/version' }, S, navTimeoutMs); } catch (_) {}
              stationIdentity = await deriveStationIdentity(S);
              await installStationIdentity(S);
              await installStationMetrics(S);
              /* …and LEAVE that page. The pinned network proxy refuses loopback, so the probe tab sat on "Access to
                 127.0.0.1 was denied — HTTP ERROR 403" (the probe only needs the trustworthy ORIGIN, not the body).
                 While browsers were invisible nobody saw it; the station browser SHOWED it to the Commander as the first
                 thing on screen, and an agent reading the fresh page reported a Chrome error. Start on a blank page. */
              try { await cdp.send('Page.navigate', { url: 'about:blank' }, S, navTimeoutMs); } catch (e) { failNote('browser.probe-leave', e); }
            }
            // Identify the top frame so a sub-frame's document response can never be mistaken for the
            // page's own status (an ad iframe 404 must not read as "the page 404'd").
            try {
              const tree = await cdp.send('Page.getFrameTree', {}, S);
              mainFrameId = (tree && tree.frameTree && tree.frameTree.frame && tree.frameTree.frame.id) || null;
            } catch (_) { mainFrameId = null; }
            /* DOWNLOADS INTO THE JAIL. The Chrome profile lives in OS.tmpdir(), outside WORKSPACES, so
               anything the agent downloaded landed where it could not read it back — the bytes were
               unreachable even by accident. Point Chrome at the agent's own downloads/ directory.
               Browser.setDownloadBehavior is browser-scoped and not always accepted on a page
               connection; Page.setDownloadBehavior is the deprecated page-scoped equivalent. Try both. */
            if (downloadDir) {
              try { FS.mkdirSync(downloadDir, { recursive: true }); } catch (_) {}
              const behavior = { behavior: 'allow', downloadPath: downloadDir };
              try { await cdp.send('Browser.setDownloadBehavior', Object.assign({ eventsEnabled: true }, behavior)); }
              catch (_) { try { await cdp.send('Page.setDownloadBehavior', behavior); } catch (_) {} }
            }
            await seedSavedSignIns();   // before anything can load: the first page is already signed in
            /* browser.intercept — every request paused here matched a blocked-type Fetch pattern, so the
               only job is to fail it fast. The reply goes to the SESSION THE EVENT CAME FROM (second
               handler arg): answering on the active session would leave a background tab's paused request
               hanging forever, which wedges that tab's load. The blocked request then surfaces through the
               ordinary Network.loadingFailed path as net::ERR_BLOCKED_BY_CLIENT — browser.network stays
               truthful about what the page lost without any bookkeeping here. */
            cdp.on('Fetch.requestPaused', (p, sid) => {
              if (!p || !p.requestId) return;
              Promise.resolve(cdp.send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' }, sid)).catch(() => {});
            });
            cdp.on('Network.requestWillBeSent', p => {
              if (!p || !p.requestId) return;
              requestsStarted++;
              inflight.add(p.requestId);
              const req = p.request || {};
              netRecord(p.requestId, { method: req.method || 'GET', url: req.url || '', type: p.type || '' });
            });
            cdp.on('Network.loadingFinished', p => {
              if (!p || !p.requestId) return;
              inflight.delete(p.requestId);
              netRecord(p.requestId, { bytes: Math.max(0, Math.round(Number(p.encodedDataLength) || 0)), done: true });
            });
            cdp.on('Network.responseReceived', p => {
              if (!p) return;
              const r = p.response || {};
              if (p.requestId) netRecord(p.requestId, { status: Number(r.status) || 0, url: r.url || '', type: p.type || '' });
              if (p.type !== 'Document') return;
              if (mainFrameId && p.frameId && p.frameId !== mainFrameId) return;
              lastResponse = { status: Number(r.status) || 0, statusText: r.statusText || '', url: r.url || '', mimeType: r.mimeType || '', failure: null };
            });
            cdp.on('Network.loadingFailed', p => {
              if (!p) return;
              if (p.requestId) { inflight.delete(p.requestId); netRecord(p.requestId, { failure: p.errorText || 'request failed', done: true }); }
              // A transport-level failure (DNS, refused, cert) never produces a response at all.
              if (p.type === 'Document') lastResponse = { status: 0, statusText: '', url: '', mimeType: '', failure: p.errorText || 'request failed' };
            });
            cdp.on('Runtime.consoleAPICalled', p => {
              const text = (p.args || []).map(a => a.value != null ? a.value : (a.description || a.type || '')).join(' ');
              consoleLog.push({ type: p.type || 'log', text: clamp(text, 500) });
              if (consoleLog.length > 200) consoleLog = consoleLog.slice(-200);
            });
            // #104: an upload's click owns what its own tab says during that click (chooserWaitFor); nothing else changes
            cdp.on('Page.javascriptDialogOpening', (p, sid) => {
              const w = chooserWaitFor(sid);
              dialog = w ? null : { type: p.type || 'alert', message: p.message || '' };
              if (w) w.dialog(p);
            });
            cdp.on('Page.fileChooserOpened', (p, sid) => { chooserEvents++; const w = chooserWaitFor(sid); if (w) w.chooser(p); });
            cdp.on('Page.frameRequestedNavigation', (p, sid) => { const w = chooserWaitFor(sid); if (w) w.navigation(p); });
            cdp.on('Page.frameNavigated', (p, sid) => {
              const f = p && p.frame;
              if (!f || f.parentId || !f.loaderId || (sid && frameSessions.has(sid))) return;   // a main frame of a page, never an iframe's
              mainLoaders.set(sid || '', String(f.loaderId));
            });
            return cdp;
          }
        } catch (_) {}
        await sleep(250);
      }
      throw new Error('browser unavailable: could not attach to Chromium');
    }
    /* Page-scoped command channel. Every page command (Runtime/Input/DOM/Emulation/Page) goes through
       here so it lands on the ACTIVE tab; browser-scoped commands (Target and Browser) keep using cdp
       directly and are never given a sessionId. An explicit sessionId argument still wins, which is how
       snapshot/get_text reach individual iframe sessions. */
    let pageProxy = null;
    // Chrome's -32001 for a session whose target is gone (CdpClient keeps only the message, not the code)
    const TARGET_GONE = /Session with given id not found|No target with given id/i;
    function tabGone(cause) {
      const err = new Error(pageLost
        ? 'the browser tab was closed and no other tab is open' + (attachPort === null
          ? '; the next browser call starts a fresh browser on the same profile (sign-ins kept)'
          : '; use browser.detach, then browser.attach to drive the tab Chrome is showing now')
        : 'the first browser tab was closed; the next open tab is now tab 0 - take a fresh browser.snapshot');
      err.code = 'TARGET_DETACHED';
      err.cause = cause;
      if (pageLost && attachPort !== null) err.revealTools = ['browser.detach', 'browser.attach'];   // deferred: the hint must make them callable
      return err;
    }
    async function page() {
      const c = await connect();
      if (!pageProxy || pageProxy.__cdp !== c) {
        pageProxy = {
          __cdp: c,
          // NOTE the 4th arg: CdpClient.send takes a per-call timeout (navigation uses it). Dropping it
          // here would silently put navigation back on the 15s budget and re-open the stalled-session wedge.
          send: (method, params, sessionId, timeoutMs) => {
            if (sessionId === undefined && pageLost) return Promise.reject(tabGone(new Error('Session with given id not found')));
            const sid = sessionId !== undefined ? sessionId : (activeSession || openerSession || undefined);
            return c.send(method, params, sid, timeoutMs).catch(e => {
              /* BACKSTOP for a tab 0 that went away without its detach event reaching us. Only a DEFAULT-routed call
                 that landed on tab 0 counts: an explicit iframe session going stale says nothing about the page. */
              if (sessionId !== undefined || !sid || sid !== openerSession || !TARGET_GONE.test(String((e && e.message) || ''))) throw e;
              openerLost();
              throw tabGone(e);
            });
          },
          on: (n, fn) => c.on(n, fn)
        };
      }
      return pageProxy;
    }
    /* PINNED INPUT (review 10-07). An input action is many sends with paced pauses between them, and default routing
       re-picks activeSession || openerSession at EACH send - so when the tab closed part-way (tab 0 promoted, the
       selected tab gone) the rest of the input went to whichever page took its place: a probe typed the first
       character of a password into tab 0 and the other 36 into a promoted tab the agent never read, and the call
       said "typed". pinTab() fixes the action to the session it started on and the tabEpoch at its start. Every send
       goes to that session EXPLICITLY (a dead session fails, it never re-routes), and once the epoch moves the rest is
       refused with REF_TAB_CLOSED. The epoch is read before any await, in the same turn as the session's ref check. */
    function tabClosedMidAction(cause) {
      const err = new Error('the browser tab this action started on was closed part-way through, so the rest of it was '
        + 'NOT sent: nothing reached the page that took its place. Take a fresh browser.snapshot.');
      err.code = 'REF_TAB_CLOSED';
      if (cause) err.cause = cause;
      return err;
    }
    async function pinTab() {
      const epoch = tabEpoch;
      const c = await page();
      if (tabEpoch !== epoch) throw tabClosedMidAction();
      const sid = activeSession || openerSession || undefined;
      return {
        sid,   // the session this action is pinned to (browser.upload records it with the page it handed files to)
        send: (method, params, sessionId, timeoutMs) => {
          if (tabEpoch !== epoch) return Promise.reject(tabClosedMidAction());
          const target = sessionId !== undefined ? sessionId : sid;
          return c.send(method, params, target, timeoutMs).catch(e => {
            if (sessionId !== undefined || !TARGET_GONE.test(String((e && e.message) || ''))) throw e;
            // the proxy's BACKSTOP, for the pinned session: tab 0 died and its detach event has not reached us yet
            if (target && target === openerSession) { openerLost(); throw tabGone(e); }
            if (tabEpoch !== epoch) throw tabClosedMidAction(e);
            throw e;
          });
        },
        on: (n, fn) => c.on(n, fn)
      };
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
      lastResponse = null;   // this navigation's status, never the previous page's
      netLog = []; netById.clear();   // the log describes THIS page, not whatever came before
      /* A stalled navigation used to poison the WHOLE session. Page.navigate blocks until commit, so a slow
         or challenge-walled origin blew the 15s command budget and threw "CDP timeout: Page.navigate" - and
         because nothing ever cancelled it, the renderer stayed busy loading and the NEXT tool call
         (browser.snapshot's Runtime.evaluate) queued behind it and timed out too. A user hit exactly that
         pair on a listing page, which reads as "the browser is broken" rather than "that page did not load".
         Now: navigation gets its own larger budget, and on timeout we ALWAYS Page.stopLoading (best-effort,
         on a short budget of its own) so the session is usable for the very next call. */
      let navResult = null;
      const refusalMark = (networkProxy && typeof networkProxy.refusalMark === 'function') ? networkProxy.refusalMark() : 0;
      try {
        navResult = await c.send('Page.navigate', { url }, undefined, navTimeoutMs);
      } catch (e) {
        if (!/CDP timeout/.test(String(e && e.message))) throw e;
        try { await c.send('Page.stopLoading', {}, undefined, Math.min(timeoutMs, 5000)); } catch (_) {}
        let host = url;
        try { host = new URL(url).host; } catch (e) { failNote('browser.load-fail.host', e); }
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
        const refusal = (attachPort === null && networkProxy && typeof networkProxy.refusalsSince === 'function' &&
          /ERR_TUNNEL_CONNECTION_FAILED/i.test(navError)) ? pickRefusal(networkProxy.refusalsSince(refusalMark), url) : null;
        if (refusal) {
          const why = explainRefusal(refusal);
          const err = new Error('could not load ' + host + ': ' + navError + ' - ' + why.text);
          err.code = why.code;
          err.navigationError = navError;
          err.refusal = refusal.reason;
          throw err;
        }
        const viaProxy = /ERR_PROXY|ERR_TUNNEL_CONNECTION_FAILED|ERR_MANDATORY_PROXY/i.test(navError);
        if (viaProxy && attachPort === null) proxyFailed = true;   // alive() turns false: the session starts a fresh browser + proxy
        const err = new Error('could not load ' + host + ': ' + navError + (viaProxy
          ? ' - the station browser network proxy is not answering' + (attachPort === null ? '; StarNet is restarting the browser' : ' (this browser was started by an earlier StarNet session: run browser.reset)')
          : ''));
        err.code = viaProxy ? 'STATION_PROXY_DOWN' : 'NAVIGATION_FAILED';
        err.navigationError = navError;
        if (viaProxy && attachPort !== null) err.revealTools = ['browser.reset'];   // deferred: the hint must make it callable
        throw err;
      }
      if (deps.syntheticInputOnly !== false) {
        const isolation = await evalJS(`(() => {
          const s=${inputStateExpr};
           const rd=Object.getOwnPropertyDescriptor(Element.prototype,'requestPointerLock');
           const ed=Object.getOwnPropertyDescriptor(Document.prototype,'exitPointerLock');
           const fd=Object.getOwnPropertyDescriptor(Element.prototype,'requestFullscreen');
           const fe=Object.getOwnPropertyDescriptor(Document.prototype,'exitFullscreen');
           const od=Object.getOwnPropertyDescriptor(globalThis,'open');
          const kd=navigator.keyboard&&Object.getOwnPropertyDescriptor(navigator.keyboard,'lock');
          const ku=navigator.keyboard&&Object.getOwnPropertyDescriptor(navigator.keyboard,'unlock');
           const pointerReady=!!(s&&rd&&ed&&rd.value===s.requestPointerLock&&ed.value===s.exitPointerLock&&rd.writable===false&&ed.writable===false&&rd.configurable===false&&ed.configurable===false);
           const fullscreenReady=!!(s&&fd&&fe&&fd.value===s.requestFullscreen&&fe.value===s.exitFullscreen&&fd.writable===false&&fe.writable===false&&fd.configurable===false&&fe.configurable===false);
           const popupReady=(s&&s.allowPopups===true)?true:!!(s&&od&&od.value===s.blockedOpen&&od.writable===false&&od.configurable===false);
           const keyboardReady=!navigator.keyboard||!!(kd&&ku&&kd.value===s.keyboardLock&&ku.value===s.keyboardUnlock&&kd.writable===false&&ku.writable===false&&kd.configurable===false&&ku.configurable===false);
           const wakeReady=!navigator.wakeLock||navigator.wakeLock.request===s.wakeRequest;
           const orientationReady=!globalThis.screen||!screen.orientation||(screen.orientation.lock===s.orientationLock&&screen.orientation.unlock===s.orientationUnlock);
           return {ready:!!(s&&s.ready&&pointerReady&&fullscreenReady&&popupReady&&keyboardReady&&wakeReady&&orientationReady),error:s&&s.error||null};
        })()`);
        if (!isolation || isolation.ready !== true) {
          // Fail closed before the caller can dispatch a click/user gesture. Pointer lock cannot
          // normally activate without that gesture, so an unsuccessful shim never gets driven.
          try { await c.send('Page.navigate', { url: 'about:blank' }); } catch (_) {}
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
    async function collectNodes(c, cap) {
      const expr = snapshotExpr(cap);
      const raw = await evalIn(c, expr);
      const out = Array.isArray(raw) ? raw : [];   // a non-array answer means 'nothing readable', not a crash
      let frameNo = 0;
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
    /* Walks SAME-ORIGIN iframes as well as the top document. An out-of-process (cross-origin) frame
       gets its own CDP session and is handled by frameSessions; a same-origin frame does NOT — it
       shares this execution context, and document.querySelectorAll simply does not descend into it.
       Without this walk a same-origin embedded form is invisible for the same reason a cross-origin
       one was. Offsets accumulate down the tree so every coordinate is in TOP-page space. */
    function snapshotExpr(cap) {
      return `(() => {
        const q = 'a,button,input,textarea,select,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="option"],[role="checkbox"],[role="radio"],[role="switch"],[tabindex]:not([tabindex="-1"]),[onclick],summary,label';
        const out = [];
        const visit = (doc, dx, dy, frame, depth) => {
          if (!doc || depth > 4 || out.length >= ${cap}) return;
          // Framework handlers usually live on DOM properties or delegated listeners, not HTML
          // onclick attributes. A pointer cursor is a candidate hint, not proof a click succeeded.
          // Walk open shadow roots too; querySelectorAll never crosses that boundary by itself.
          for (const el of doc.querySelectorAll('*')) {
            if (out.length >= ${cap}) return;
            if (el.shadowRoot) visit(el.shadowRoot, dx, dy, frame, depth + 1);
            if (out.length >= ${cap}) return;
            const r = el.getBoundingClientRect();
            const x = r.left + dx, y = r.top + dy;
            if (!(r.width > 1 && r.height > 1 && y + r.height >= 0 && x + r.width >= 0 && y <= innerHeight && x <= innerWidth)) continue;
            const view = el.ownerDocument.defaultView;
            const style = view.getComputedStyle(el);
            if (style.visibility === 'hidden' || style.visibility === 'collapse' || style.display === 'none') continue;
            const parent = el.parentElement || (el.getRootNode().host || null);
            const pointer = style.cursor === 'pointer' && (!parent || view.getComputedStyle(parent).cursor !== 'pointer');
            const semantic = el.matches(q);
            if (!semantic && typeof el.onclick !== 'function' && !pointer) continue;
            const tag = el.tagName.toLowerCase();
            const role = el.getAttribute('role') || (tag === 'a' ? 'link' : tag === 'input' || tag === 'textarea' ? 'textbox' : semantic ? tag : 'clickable');
            const text = (el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('title') || '').replace(/\\s+/g, ' ').trim().slice(0, 160);
            const node = { index: out.length, role, text, x: Math.round(x), y: Math.round(y), w: Math.round(r.width), h: Math.round(r.height) };
            if (frame) node.frame = frame;
            out.push(node);
          }
          let n = frame;
          for (const f of doc.querySelectorAll('iframe,frame')) {
            let sub = null;
            try { sub = f.contentDocument; } catch (e) { sub = null; }   // cross-origin: handled via its own CDP session
            if (!sub) continue;
            const fr = f.getBoundingClientRect();
            visit(sub, dx + fr.left, dy + fr.top, (n = (n || 0) + 1), depth + 1);
          }
        };
        visit(document, 0, 0, 0, 0);
        return out;
      })()`;
    }
    // Every mutating action settles before it returns, so the NEXT snapshot/get_text reads the DOM the
    // action produced rather than the one it replaced. This is the fix for the silent corrupter: these
    // three used to return with zero settle time.
    function center(node) {
      return { x: node.x + Math.max(1, Math.floor(node.w / 2)), y: node.y + Math.max(1, Math.floor(node.h / 2)) };
    }
    // Every input action below runs on a pinTab() channel: the tab it started on, or a refusal (see pinTab).
    async function click(node, opts) { return clickOn(await pinTab(), node, opts); }
    async function clickOn(c, node, opts) {
      // opts.place (the tool layer's run path object): names the saved download so THIS run's fs.read opens it
      const place = opts && typeof opts.place === 'function' ? opts.place : null;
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
        const here = Math.max(0, sessions.indexOf(activeSession || openerSession));
        return 'clicked\nThis click opened a NEW tab (index ' + opened + '). You are still on tab ' + here
          + '; use browser.tab_select ' + opened + ' to read it (browser.tabs lists every tab).';
      }
      return 'clicked';
    }
    /* CLEAR + READ-BACK (2026-11-30: a customer on Windows 0.15.4, and GH #189's TikTok caption editor). type() inserts
       at the caret its focusing click left, so 'new' into a field holding 'old' became 'oldnew' and the call still said
       "typed" — the agent could neither replace a prefilled field nor see that it had not. `clear` selects the focused
       field's whole content (select() for an input/textarea, a range over a contenteditable's editing host) so the
       insert REPLACES it; an empty replacement deletes the selection with one Backspace. Every type then reads the
       settled field back. Deep focus is followed through open shadow roots and same-origin frames; a cross-origin
       frame is asked through its own adopted session. A disabled field takes no focus, so the click point names it. */
    function fieldExpr(mode, pt) {
      return `(() => {
        const field = (el) => {
          if (!el || el.nodeType !== 1) return null;
          if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') return el;
          if (!el.isContentEditable) return null;
          let h = el; while (h.parentElement && h.parentElement.isContentEditable) h = h.parentElement;
          return h;
        };
        let el = document.activeElement, cross = false;
        for (let i = 0; i < 12 && el; i++) {
          if (el.shadowRoot && el.shadowRoot.activeElement) { el = el.shadowRoot.activeElement; continue; }
          if (el.tagName !== 'IFRAME' && el.tagName !== 'FRAME') break;
          let d = null; try { d = el.contentDocument; } catch (e) { d = null; }
          if (!d) { cross = true; el = null; break; }
          el = d.activeElement;
        }
        let f = field(el);
        const focused = !!f, pt = ${JSON.stringify(pt || null)};
        if (!f && pt && !cross) {
          let doc = document, x = pt.x, y = pt.y, hit = null;
          for (let i = 0; i < 12; i++) {
            hit = doc.elementFromPoint(x, y);
            for (let j = 0; j < 8 && hit && hit.shadowRoot; j++) { const inner = hit.shadowRoot.elementFromPoint(x, y); if (!inner || inner === hit) break; hit = inner; }
            if (!hit || (hit.tagName !== 'IFRAME' && hit.tagName !== 'FRAME')) break;
            let d = null; try { d = hit.contentDocument; } catch (e) { d = null; }
            if (!d) break;
            const r = hit.getBoundingClientRect(); x -= r.left + hit.clientLeft; y -= r.top + hit.clientTop; doc = d;
          }
          f = field(hit) || (hit && hit.closest ? hit.closest('input,textarea') : null);
        }
        const out = { starnetField: 1, hasFocus: document.hasFocus(), cross, focused };
        if (!f) return out;
        const plain = f.tagName === 'INPUT' || f.tagName === 'TEXTAREA';
        out.kind = plain ? f.tagName.toLowerCase() : 'editable';
        out.disabled = plain && f.matches(':disabled');
        out.readonly = plain && !!f.readOnly;
        if (${JSON.stringify(mode)} === 'select' && focused && !out.disabled && !out.readonly) {
          if (plain) f.select();
          else {
            const root = f.getRootNode(), sel = (root.getSelection && root.getSelection()) || f.ownerDocument.getSelection();
            const r = f.ownerDocument.createRange(); r.selectNodeContents(f); sel.removeAllRanges(); sel.addRange(r);
          }
        }
        const cps = Array.from(String(plain ? f.value : (f.innerText || '')));
        out.length = cps.length;
        if (plain && f.type === 'password') out.password = true;
        else out.preview = cps.slice(0, 200).join('');
        return out;
      })()`;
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
    const PRESS_PROBE = `(() => {
      const s = globalThis[${JSON.stringify(settleMarker)}];
      let el = document.activeElement;
      for (let i = 0; i < 12 && el; i++) {
        if (el.shadowRoot && el.shadowRoot.activeElement) { el = el.shadowRoot.activeElement; continue; }
        if (el.tagName !== 'IFRAME' && el.tagName !== 'FRAME') break;
        let d = null; try { d = el.contentDocument; } catch (e) { d = null; }
        if (!d || !d.activeElement) break;
        el = d.activeElement;
      }
      let focus = null, path = '';
      if (el && el.nodeType === 1 && el !== document.body && el !== document.documentElement) {
        const parts = [];
        for (let n = el, i = 0; n && n.nodeType === 1 && i < 40; i++) {
          const p = n.parentNode;
          parts.push(n.tagName + ':' + (p && p.children ? Array.prototype.indexOf.call(p.children, n) : 0));
          n = p && p.nodeType === 11 ? p.host : p;
        }
        path = parts.join('<');
        const clip = (t) => String(t || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
        const label = clip(el.getAttribute('aria-label')) || clip(el.labels && el.labels[0] && el.labels[0].innerText)
          || clip(el.getAttribute('placeholder')) || clip(el.getAttribute('name')) || clip(el.id)
          || (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' ? '' : clip(el.innerText));
        focus = { element: el.tagName.toLowerCase() + (el.getAttribute('type') ? '[type=' + clip(el.getAttribute('type')) + ']' : '')
          + (el.getAttribute('role') ? '[role=' + clip(el.getAttribute('role')) + ']' : ''), label };
      }
      return { starnetPress: 1, href: String(location.href), t: performance.timeOrigin, n: s ? s.n : -1, focus, path };
    })()`;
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
      const dialogBefore = dialog;
      const before = await pressProbe(c);
      const fieldBefore = before ? await probeField(c, 'read', null, true) : null;
      /* A key handler that opens alert()/confirm() holds Chrome's acknowledgement of that key event until the dialog
         is answered, so awaiting it would hang the call until the CDP timeout. Each event therefore races the
         dialog: once one opens, the rest of the key-ups are still sent (queued behind the dialog, so no key stays
         held) and the answer names the dialog. */
      const dialogOpened = () => !!dialog && dialog !== dialogBefore;
      const dialogLine = () => 'pressed ' + plan.label + '\nThe page opened a JavaScript ' + dialog.type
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
        const here = Math.max(0, sessions.indexOf(activeSession || openerSession));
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
      const lit = jsLiteral(value);
      const r = await evalJS(`(() => {
        const el = document.elementFromPoint(${p.x}, ${p.y});
        const sel = el && (el.tagName === 'SELECT' ? el : el.closest && el.closest('select'));
        if (!sel) return { ok: false, reason: 'no <select> at this ref' };
        const want = ${lit};
        const opts = Array.from(sel.options || []);
        const hit = opts.find(o => o.value === want) || opts.find(o => (o.label || o.text || '').trim() === want);
        if (!hit) return { ok: false, reason: 'no option matching ' + JSON.stringify(want), options: opts.slice(0, 40).map(o => o.value) };
        sel.value = hit.value;
        sel.dispatchEvent(new Event('input', { bubbles: true }));
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        return { ok: true, value: hit.value, label: (hit.label || hit.text || '').trim() };
      })()`, c);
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
        } catch (_) {}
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
          if (attachPort === null && !headed) await c.send('Emulation.setDeviceMetricsOverride', stationMetrics);
          else await c.send('Emulation.clearDeviceMetricsOverride', {});
        } catch (_) {}
        try { await c.send('Emulation.setTouchEmulationEnabled', { enabled: false }); } catch (_) {}
        try { await c.send('Emulation.setUserAgentOverride', stationIdentity || { userAgent: '' }); } catch (_) {}
        try { await c.send('Emulation.setLocaleOverride', {}); } catch (_) {}
        try { await c.send('Emulation.setTimezoneOverride', { timezoneId: '' }); } catch (_) {}
        return;
      }
      if (e.width && e.height) await c.send('Emulation.setDeviceMetricsOverride', { width: e.width, height: e.height, deviceScaleFactor: e.scale || 1, mobile: e.mobile === true });
      if (e.touch != null) { try { await c.send('Emulation.setTouchEmulationEnabled', { enabled: e.touch === true }); } catch (_) {} }
      if (e.userAgent || e.locale) await c.send('Emulation.setUserAgentOverride', Object.assign({ userAgent: e.userAgent || '' }, e.locale ? { acceptLanguage: e.locale } : {}));
      if (e.locale) { try { await c.send('Emulation.setLocaleOverride', { locale: e.locale }); } catch (_) {} }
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
      return evalJS(`(() => {
        const el = document.elementFromPoint(${p.x}, ${p.y});
        if (!el) return { ok: false, reason: 'nothing at this ref (take a fresh browser.snapshot)' };
        const cs = getComputedStyle(el);
        const want = ['display','visibility','opacity','position','color','backgroundColor','fontSize',
          'fontWeight','width','height','zIndex','overflow','pointerEvents','cursor','textAlign','border'];
        const styles = {}; for (const k of want) styles[k] = cs[k];
        const attrs = {}; for (const a of el.attributes) attrs[a.name] = String(a.value).slice(0, 300);
        const data = {}; for (const k of Object.keys(el.dataset || {})) data[k] = String(el.dataset[k]).slice(0, 300);
        const r = el.getBoundingClientRect();
        // Shadow DOM is the other thing the gate cost us; expose its interactive contents, not a handle.
        let shadow = null;
        if (el.shadowRoot) {
          shadow = Array.from(el.shadowRoot.querySelectorAll('a,button,input,textarea,select'))
            .slice(0, 20).map(x => ({ tag: x.tagName.toLowerCase(), type: x.type || '', text: (x.innerText || x.value || '').trim().slice(0, 80) }));
        }
        return { ok: true, tag: el.tagName.toLowerCase(),
          role: el.getAttribute('role') || '', text: (el.innerText || el.value || '').trim().slice(0, 400),
          disabled: !!el.disabled, checked: el.checked === undefined ? null : !!el.checked,
          box: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
          styles, attrs, data, shadow };
      })()`);
    }
    /* PUBLIC PAGE EVAL — allowed only while the EPHEMERAL profile is in use.
       Keeping the loopback-only gate forever costs real capability, but lifting it outright is not
       safe either: browser.login puts REAL signed-in sessions in the persistent profile, so arbitrary
       eval there plus web_request is an account-takeover primitive on a prompt-injected run. The
       honest line is not "eval is dangerous" - it is "eval is dangerous WHERE THE CREDENTIALS ARE".
       So the driver reports which profile is live and the session refuses accordingly.
       Results come back JSON-serialized: an object graph (a Window, a DOM node) would either blow up
       CDP serialization or hand the model a reference it cannot use. */
    async function evalPublic(expression) {
      const lit = jsLiteral(String(expression == null ? '' : expression));
      const r = await evalJS(`(() => {
        try {
          const v = (0, eval)(${lit});
          if (v === undefined) return { ok: true, value: '(undefined)' };
          try { return { ok: true, value: JSON.stringify(v) === undefined ? String(v) : JSON.parse(JSON.stringify(v)) }; }
          catch (e) { return { ok: true, value: String(v) }; }
        } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
      })()`);
      return r;
    }
    /* Tab 0 is always the ORIGINAL target (sessionId null); adopted tabs follow in the order they
       appeared. Switching is explicit and never implicit — a multi-target driver's worst failure is
       silently reading the wrong DOM, so nothing moves the agent between tabs on its own. */
    function tabSessions() { return [openerSession].concat(Array.from(pageSessions.keys())); }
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
      for (let i = 0; i < sessions.length; i++) {
        const sid = sessions[i];
        const info = await evalIn(c, '({ url: location.href, title: document.title })', sid === null ? undefined : sid);
        out.push({
          index: i,
          url: (info && info.url) || '(unknown)',
          title: (info && info.title) || '',
          active: (activeSession || openerSession || null) === sid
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
      activeSession = i === 0 ? null : sessions[i];
      const c = await page();
      /* Intercept and emulation are session-scoped in CDP but run-scoped in intent: a tab adopted
         after they were set (a popup, a target=_blank checkout) has neither. Re-applying on focus is
         what keeps "block images" true on the tab the agent is actually driving. */
      if (interceptKinds.length) { try { await applyIntercept(c); } catch (_) {} }
      if (emulation) { try { await applyEmulation(c); } catch (_) {} }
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
      if (activeSession === sid) { activeSession = null; tabEpoch++; }   // never leave the driver on a dead session (nor its refs aimed at tab 0)
      const c = await connect();
      if (targetId) { try { await c.send('Target.closeTarget', { targetId }); } catch (_) {} }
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
      return require('./browser-upload.js').clickForChooser({ cdp: pinned, node, click: clickOn, graceMs: CHOOSER_GRACE_MS, boundMs: chooserBoundMs,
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
        const receipt = await require('./browser-upload.js').selectFiles({ cdp: pinned, node, paths: absPaths, expected: expectedFiles, openChooser: pageFileChooser, requestsSeen: () => requestsStarted,
          settle: c => waitForSettle(c, { budgetMs: settleActionBudgetMs }) });
        return doc ? Object.assign({}, receipt, { doc }) : receipt;
      } catch (e) {
        // a failed hand-off still names its page, so the tool can empty that page's inputs before it drops the copies (m1)
        if (doc && e && typeof e === 'object') e.uploadDoc = doc;
        throw e;
      }
    }
    // cancel a selection (hand the input an empty FileList) when the staged copy changed around the hand-off
    async function clearUpload(node) { return require('./browser-upload.js').clearFiles({ cdp: await pinTab(), node }); }
    /* the page an upload went into (upload's doc): true while it is still that tab's document; false once it navigated
       or its tab or browser is gone; null when it cannot be told in time. ROBUST (review round 7 minor 4; P1 keeps a
       copy while its page lives, so a wrong "gone" deletes a file the person is about to submit): the browser's own
       facts first (the browser alive, the tab's session open, the main document Chrome last reported for that tab:
       mainLoaders), and only when no event has spoken, the page's renderer, bounded (DOC_READ_MS). A timeout or any
       other failure to read is null, never false. */
    async function uploadDocAlive(doc) {
      if (!doc || !doc.loader) return null;
      if (!cdp || !alive()) return false;
      const sid = doc.sid || undefined;
      if (sid ? (sid !== openerSession && !pageSessions.has(sid)) : pageLost) return false;   // its tab closed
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
      const Up = require('./browser-upload.js');
      const signal = opts && opts.signal;
      if (!doc) return Up.clearFilesHolding({ cdp: await pinTab(), paths, caseless: process.platform === 'win32', signal });
      if (await uploadDocAlive(doc) === false) return { cleared: 0, gone: true };   // that page is gone: no input of it is left
      const sid = doc.sid || undefined;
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
        await evalJS(`(() => {
          const s=${inputStateExpr};
          if(!s||!s.ready) throw new Error('synthetic input isolation is not active');
          const e=new MouseEvent('mousemove',{bubbles:true,clientX:${JSON.stringify(x)},clientY:${JSON.stringify(y)}});
          Object.defineProperty(e,'movementX',{value:${JSON.stringify(dx)}});
          Object.defineProperty(e,'movementY',{value:${JSON.stringify(dy)}});
          (s.pointer||document).dispatchEvent(e);
        })()`);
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
    async function testState(selector) {
      const sel = selector == null ? 'null' : JSON.stringify(String(selector));
      return evalJS(`(() => {
        const s=${inputStateExpr};
        const q=${sel}; const el=q?document.querySelector(q):null;
        let element=null;
        if(q){
          const r=el&&el.getBoundingClientRect();
          element={exists:!!el,tag:el&&el.tagName||null,text:el&&String(el.innerText||el.textContent||'').trim().slice(0,4000),value:el&&'value'in el?String(el.value).slice(0,1000):null,visible:!!(r&&r.width>0&&r.height>0),className:el&&String(el.className||'').slice(0,1000)};
        }
        return {url:location.href,title:document.title,syntheticReady:!!(s&&s.ready),popupBlocked:!!(s&&s.popupBlocked),pointerLockTag:document.pointerLockElement&&document.pointerLockElement.tagName||null,element};
      })()`);
    }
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
      const sel = selector ? jsLiteral(String(selector)) : 'null';
      // Same-origin frames are appended for the same reason snapshot walks them: their content is
      // invisible to a top-document read even though the agent can see it on screen.
      const expr = `(() => {
        const pick = doc => { const el = ${sel} ? doc.querySelector(${sel}) : doc.body; return (el && (el.innerText || el.textContent) || '').replace(/\\s+\\n/g, '\\n').trim(); };
        const parts = [pick(document)];
        let n = 0;
        for (const f of document.querySelectorAll('iframe,frame')) {
          let sub = null;
          try { sub = f.contentDocument; } catch (e) { sub = null; }
          if (!sub) continue;
          const t = pick(sub);
          if (t) parts.push('\\n--- frame ' + (++n) + ' ---\\n' + t);
        }
        return parts.join('').trim();
      })()`;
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
      const pageState = await evalJS(`(() => {
        const vis = el => { try { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; } catch (e) { return false; } };
        const any = sel => { try { return Array.prototype.some.call(document.querySelectorAll(sel), vis); } catch (e) { return false; } };
        return {
          title: String(document.title || '').slice(0, 300),
          text: String(document.body && (document.body.innerText || document.body.textContent) || '').trim().slice(0, 1200),
          password: any('input[type=password]'),
          otp: any('input[autocomplete="one-time-code"],input[name*="otp" i],input[id*="otp" i],input[name*="totp" i],input[name*="2fa" i]')
        };
      })()`);
      const detected = Challenge.detectChallenge(pageState || {});
      const auth = Challenge.detectAuthWall(pageState || {});
      return Object.assign({ title: pageState && pageState.title || '', authWall: auth.wall, authSignal: auth.signal }, detected);
    }
    async function readConsoleLog() {
      const c = await page();
      const sessionKey = activeSession || openerSession || '__root__';
      if (!runtimeConsoleSessions.has(sessionKey)) {
        await c.send('Runtime.enable', {});
        runtimeConsoleSessions.add(sessionKey);
        // Runtime.enable flushes buffered console entries asynchronously. Give that bounded protocol
        // delivery one turn before reading the local ring.
        await sleep(20);
      }
      return consoleLog.slice();
    }

    /* waitFor — poll a NAMED condition until it holds or the budget expires.

       This is the piece that was missing. Every action already auto-settles, but settling answers "has the
       page stopped changing", not "has the thing I am waiting for happened". A result list that arrives
       800ms after an XHR, a spinner that clears, a redirect that lands — the agent's only previous options
       were to re-snapshot in a loop or guess a sleep, and a guessed sleep is why agent browsing is flaky.

       The predicate is BUILT HERE from structured parameters and every model-supplied string goes through
       jsLiteral. The model never supplies the expression — browser.eval is the deliberate, profile-gated
       door for that, and this must not become a second one that bypasses its credential check.

       Returns {ok, hit, ms, url, error} and NEVER throws on a timeout: "the condition did not become true"
       is a real, useful answer that the agent must be able to act on, not a tool failure. */
    async function waitFor(cond, budgetMs) {
      cond = cond || {};
      const sel = cond.selector ? jsLiteral(String(cond.selector)) : null;
      const txt = cond.text != null && cond.text !== '' ? jsLiteral(String(cond.text)) : null;
      const inUrl = cond.urlContains ? jsLiteral(String(cond.urlContains)) : null;
      const gone = cond.gone === true;
      if (!sel && !txt && !inUrl) throw new Error('browser.wait needs one of: selector, text, urlContains');
      /* A "visible" element is not merely present: a display:none node, a zero-box node and a node inside a
         collapsed parent all match querySelector while being invisible to the user. Waiting for presence
         alone is how an agent proceeds into a still-hidden dialog. offsetParent covers the display chain;
         the rect check covers the zero-size case. */
      const expr = `(() => {
        try {
          const vis = el => {
            if (!el) return false;
            const r = el.getBoundingClientRect();
            if (!r || (r.width <= 0 && r.height <= 0)) return false;
            const s = window.getComputedStyle ? getComputedStyle(el) : null;
            if (s && (s.visibility === 'hidden' || s.display === 'none' || s.opacity === '0')) return false;
            return el.offsetParent !== null || (s && s.position === 'fixed');
          };
          let hit = true;
          ${sel ? `hit = hit && Array.prototype.some.call(document.querySelectorAll(${sel}), vis);` : ''}
          ${txt ? `hit = hit && ((document.body ? (document.body.innerText || '') : '').indexOf(${txt}) >= 0);` : ''}
          ${inUrl ? `hit = hit && (location.href.indexOf(${inUrl}) >= 0);` : ''}
          return { ok: true, hit: ${gone ? '!hit' : 'hit'}, url: location.href };
        } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
      })()`;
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
      const d = dialog; dialog = null; return d || { type: 'none', message: '' };
    }
    async function screenshot() {
      const c = await page();
      const r = await c.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      return r.data || '';
    }
    /* STEP-IN SURFACE (2026-09-29). While the Commander holds the wheel, THIS browser — same process, same page,
       same profile — is streamed into a docked station window and driven by the Commander's own pointer and keys.
       Frames go to the handoff host (sidecar/browser-handoff.js) and from there only to the station page; nothing
       here ever returns page pixels or keystrokes to a tool result. Input is CDP Input.* on the page session, the
       same synthetic path browser.test_input uses: it never touches the operating system's real cursor or keyboard.

       WHY A CAPTURE LOOP AND NOT Page.startScreencast (measured 2026-09-29): in headless=new the screencast mixes
       frames of the EMULATED 1440x900 viewport with frames of the hidden window's real content area (1424x749),
       each labelled with its own size — so a click mapped off one frame lands somewhere else on the next.
       Page.captureScreenshot always renders the emulated viewport, i.e. the exact CSS space Input.* coordinates
       live in. The loop is fast right after the Commander acts and backs off when the page is still, and an
       unchanged picture is never re-sent. */
    const CAST_FAST_MS = 140, CAST_IDLE_MS = 700, CAST_IDLE_AFTER = 12;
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
    /* SCREENCAST FIRST (2026-09-30, Andrew: the in-app browser was "SUPER laggy"). The capture loop above polls a
       full screenshot every 140-700 ms. Chrome's screencast PUSHES a frame whenever the page repaints (up to the
       display rate, nothing while still), which is what makes a streamed browser feel live. Each frame carries its
       own CSS size, and — the headless=new trap measured above — a frame whose size is not the page viewport's is
       dropped, never shown with the wrong geometry. If no usable frame arrives, the capture loop takes over. */
    let castRoot = null, castSession, castMode = null, castExpect = null, castGood = 0, castWatch = null;
    const castTarget = () => activeSession || openerSession || undefined;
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
      if (!headed || attachPort !== null || keepShownBusy || !cdp || cdp.closed || procExited) return false;
      keepShownBusy = true;
      try {
        const c = cdp, sid = activeSession || openerSession || undefined;
        const w = await c.send('Browser.getWindowForTarget', {}, sid);
        if (w && w.bounds && w.bounds.windowState === 'minimized') {
          await c.send('Browser.setWindowBounds', { windowId: w.windowId, bounds: { windowState: 'normal' } }, sid);
          return true;
        }
      } catch (e) { failNote('browser.keep-shown', e); }
      finally { keepShownBusy = false; }
      return false;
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
          if (!castOn || gen !== castGen || !cdp || castMode !== 'capture') break;
          try { await shoot(); } catch (_) { await sleep(CAST_IDLE_MS); }
        }
      })();
    }
    async function streamStop() {
      await stopScreencast();
      castOn = false; castHandler = null; castGen++; castMode = null;
      if (castKick) { try { castKick(); } catch (e) { failNote('browser.cast-kick', e); } }
      return true;
    }
    /* Re-point downloads at another agent's jail (the station's shared browser changes hands between runs). Before
       Chrome is connected this only records the folder — connect applies it; after, Chrome is told at once. The
       ledger is replaced with the folder: a receipt is only ever a claim about the CURRENT driver's own jail. */
    async function setDownloadDir(dir) {
      const next = dir ? String(dir) : null;
      if (!next || next === downloadDir) return false;
      downloadDir = next;
      downloads = makeDownloadLedger(next);
      if (!cdp) return true;
      try { FS.mkdirSync(next, { recursive: true }); } catch (e) { failNote('browser.download-dir.mkdir', e); }
      const behavior = { behavior: 'allow', downloadPath: next };
      try { await cdp.send('Browser.setDownloadBehavior', Object.assign({ eventsEnabled: true }, behavior)); }
      catch (e) { failNote('browser.download-dir.browser', e); try { await cdp.send('Page.setDownloadBehavior', behavior); } catch (e2) { failNote('browser.download-dir.page', e2); } }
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
    // False once the Chromium WE started has exited (the Commander closed the station browser window, or it crashed),
    // and once no page target is left to drive (tab 0 went away with no other tab to take its place: openerLost).
    function alive() {
      if (proxyFailed || pageLost) return false;
      // our own pinned proxy stopped listening (closed/errored): the browser behind it can load nothing
      if (networkProxy && typeof networkProxy.listening === 'function' && !networkProxy.listening()) return false;
      return !(proc && procExited) && !(cdp && cdp.closed);
    }
    // the Chromium we started, while it has not exited — never a number that may have been reused since
    function ownedPid() { return proc && proc.pid && !procExited ? proc.pid : null; }
    // Raise the station browser's window (the Commander asked to see it).
    async function bringToFront() { const c = await page(); await c.send('Page.bringToFront'); return true; }
    async function close(opts) {
      const owned = proc, waitForClose = procClosePromise;
      async function exitedWithin(ms) {
        if (!waitForClose) return false;
        let timer;
        try { return await Promise.race([waitForClose, new Promise(resolve => { timer = setTimeout(() => resolve(false), ms); })]); }
        finally { clearTimeout(timer); }
      }
      let closeError = null;
      try {
        // Only OUR persistent browser: a forced kill can lose newly written login cookies. Browser.close
        // flushes Chromium's profile stores. An attached user browser has no owned process and is never closed.
        let exited = false;
        if (owned && cdp && onPersistent()) {
          let timer;
          try {
            await Promise.race([cdp.send('Browser.close').catch(swallow('browser.profile.close')), new Promise(resolve => { timer = setTimeout(resolve, 1500); })]);
          } finally { clearTimeout(timer); }
          exited = await exitedWithin(2000);
        }
        try { cdp && cdp.close(); } catch (_) {}
        // only a process that has NOT exited is still ours to kill: an exited one's id may already be someone else's
        if (owned && !exited && !procExited) { if (process.platform === 'win32' && owned.pid && spawn === CP.spawn) await killTree(owned.pid); else { try { owned.kill('SIGKILL'); } catch (e) { failNote('browser.close.kill', e); } } }
        cdp = null;
        if (owned && waitForClose && !exited) {
          // a force-killed process can take seconds to leave on a busy Windows box (antivirus holding a freshly unpacked
          // browser's files, measured 2026-09-30): wait long enough before calling it stuck. Still bounded at 8 s, so a person's
          // close never hangs. On a box at 100% CPU it can take over a minute (67 s, 2026-11-01): the test fixtures wait that out
          // themselves (browser-close-cleanup.test.js, the upload e2es) instead of making every close wait for it.
          exited = await exitedWithin(closeExitWaitMs);
          if (!exited) throw new Error('owned Chromium did not exit after synthetic test session closed');
        }
        // Retain ownership after a failed close: a later close must still prove exit before deleting the profile.
        proc = null;
      } catch (e) {
        closeError = e;
        throw e;
      } finally {
        // The proxy owns sockets even when Chromium cannot be confirmed closed. Release them without
        // replacing the original shutdown error or reaching profile cleanup on that failed path.
        if (networkProxy) {
          const proxy = networkProxy;
          let closing = proxyCloseResults.get(proxy);
          if (!closing) {
            closing = Promise.resolve().then(() => proxy.close());
            proxyCloseResults.set(proxy, closing);
          }
          try {
            await closing;
            if (networkProxy === proxy) networkProxy = null;
          } catch (e) { if (!closeError) throw e; failNote('browser.close.proxy', e); }
        }
      }
      // keepProfile: a dead browser being replaced — its successor is about to start on this same directory
      // The removal is retried: on Linux and macOS only the browser's main process is killed above, and its children can
      // still be writing the profile when the first pass runs (ENOTEMPTY). One second of retries was not always enough on a
      // loaded machine (a Linux CI run of v0.15.3 left the profile behind), so the removal now keeps trying for about five
      // more seconds, yielding between passes, and stops at the first pass that works. A run's temporary profile holds a
      // copy of the saved sign-ins, so a removal that still fails is said, never swallowed.
      // Only the first pass runs before this close yields. Each later pass first checks that no newer browser was started
      // on this directory while it waited; if one was, the directory is that browser's and is left to it.
      if (deps.cleanupProfile === true && !(opts && opts.keepProfile)) {
        const launches = PROFILE_LAUNCHES.get(profileDir);
        let left = null;
        for (let pass = 0; pass < 11; pass++) {
          try { FS.rmSync(profileDir, { recursive: true, force: true, maxRetries: pass ? 0 : 4, retryDelay: 100 }); left = null; break; }
          catch (e) { left = e; }
          if (pass === 10) break;
          await sleep(500);
          if (PROFILE_LAUNCHES.get(profileDir) !== launches) { left = null; break; }
        }
        if (left) failNote('browser.profile.rm', left);
      }
      // the held-profile fallback's temporary dir is this driver's alone (a successor makes its own): always removed —
      // by its OWN variable, so the durable station profile can never be the one deleted
      if (heldFallbackDir) { try { FS.rmSync(heldFallbackDir, { recursive: true, force: true }); } catch (e) { failNote('browser.profile-held-fallback.rm', e); } }
    }
    // visible() is the TRUTH the model reports: true only if the controlled window is
    // actually on the user's screen. Headless mode, or a headless-only binary fallback in
    // a headed request, both read as not visible.
    function visible() { return headed; }
    return { chooserEventCount: () => chooserEvents, navigate, snapshot, click, type, press, hover, drag, selectOption, viewport, forward, upload, clearUpload, uploadDocAlive, clearStagedInputs, tabs, waitForTabCount, selectTab, closeTab, inspect, evalPublic, waitFor, pdf, intercept, emulate, usingPersistentProfile: onPersistent, holdsSavedSignIns, exportCookies, profileFallback: () => heldFallback, testInput, testEval, testState, scroll, back, getText, challengeStatus, handleDialog, screenshot, streamStart, streamStop, humanInput, pageInfo, setDownloadDir, alive, ownedPid, bringToFront, close, consoleLog: readConsoleLog, networkLog: () => netLog.map(r => Object.assign({}, r)), lastDialog: () => dialog, lastResponse: () => lastResponse, tabEpoch: () => tabEpoch, visible, headed, headlessFallback: wantHeaded && binIsHeadlessOnly, attachedPort: () => attachedPort, allowLocal, profileDir, lastOrphanSweep: () => lastOrphanSweep };
  }

  function makeBrowserSession(deps) {
    deps = deps || {};
    let driver = deps.driver || null;
    const injected = !!deps.driver;            // a test-injected driver never mode-switches
    const makeDriver = deps.makeDriver || makeCdpDriver;   // seam so tests can observe the headed flag
    let driverHeaded = null;                    // the REAL driver's current mode (null = none yet)
    let teardownFailure = null;                 // fail-closed latch: a possibly-live headed driver is never reusable
    let version = 0, seq = 0, localMode = false, localOrigin = null;
    /* navEpoch is deliberately NOT `version`. `version` bumps on every snapshot AND every navigation, so it
       cannot distinguish the two — and the difference decides whether a stale ref may be RECOVERED.
       Re-snapshotting the same page only renumbers refs, so re-finding "the Submit button" is the same
       button. A NAVIGATION replaces the document, where the same role+text is a DIFFERENT control on a
       different page — recovering across it would click something the agent never saw. So refs remember
       the epoch they were minted in, and recovery refuses across an epoch change. */
    let navEpoch = 0;
    const refs = new Map();
    // ATTENDED LOGIN (persistent profile): deps.persistentProfile = { dir, acquire(), release() } names the
    // ONE durable station browser profile (cookies survive run end and sidecar restarts). acquire/release is
    // an in-process single-owner lease supplied by the host — Chrome cannot share a user-data-dir between
    // processes, and one-sidecar-per-save-dir is a hard invariant, so an in-process lease is sufficient.
    // Ordinary tools wait for this profile; contention never changes account identity silently: past the wait a run's
    // own browser goes SIGNED OUT (no identity at all, said in its results) or, where the host does not allow that, refuses.
    let leaseHeld = false;
    /* ATTACH state. Sticky for the life of the session: once a run has driven the Commander's own browser
       it must not be able to quietly drop back to "ordinary headless" and re-open the eval door — the
       credentials it was exposed to do not un-expose themselves. Cleared only by detach(), which tears the
       driver down. */
    let attachedToUserBrowser = false, attachedUserPort = null;
    function acquirePersistent() {
      // While attached to the Commander's own Chrome the station profile is not in play at all; taking its
      // single-owner lease would block a concurrent run from a browser this one is not using.
      if (attachedToUserBrowser) return false;
      const pp = deps.persistentProfile;
      if (!pp || !pp.dir || typeof pp.acquire !== 'function') return false;
      if (leaseHeld) return true;
      try { leaseHeld = pp.acquire() === true; } catch (_) { leaseHeld = false; }
      return leaseHeld;
    }
    /* SIGNED-OUT FALLBACK (Andrew's ruling, 2026-11-30: a scheduled or parallel run used to wait ~8 s for the signed-in
       profile, then refuse). A run whose signed-in profile is held by ANOTHER RUN past the wait now browses in a fresh
       SIGNED-OUT browser on its own temporary profile: no cookies copied, no saved sign-in, nothing it does there kept
       (cleanupProfile removes the folder when the run's browser closes). It is never silent: every navigate and the
       first result after the switch carry SIGNED_OUT_NOTE. The host opts in (deps.signedOutFallback: index.js's per-run
       browsers only, never the station's shared window), and only where the run has its OWN removable folder that is
       not the durable profile. Sticky for the session: a run that went signed out stays signed out (no identity swaps
       mid-run in either direction); only a human-consented browser.login, which still waits and refuses, can take the
       durable profile afterwards. */
    let signedOut = false;
    const signedOutDrivers = new WeakSet();   // the drivers started signed out (the note's truth is per browser)
    const signedOutTold = new WeakSet();      // ...and the ones whose first result already carried the note
    function signedOutAllowed() {
      const pp = deps.persistentProfile;
      return deps.signedOutFallback === true && !!pp && !attachedToUserBrowser && deps.cleanupProfile === true
        && typeof deps.profileDir === 'string' && !!deps.profileDir && deps.profileDir !== pp.dir;
    }
    function profileDeps() {
      // a session that went signed out stays there; seedCookies:null so nothing can copy a sign-in into it
      if (signedOut && !leaseHeld && signedOutAllowed()) return { profileDir: deps.profileDir, cleanupProfile: true, profileIsPersistent: false, seedCookies: null, signedOut: true };
      // cleanupProfile:false is load-bearing — the durable profile must never ride the ephemeral rm on close.
      if (acquirePersistent()) return { profileDir: deps.persistentProfile.dir, cleanupProfile: false, profileIsPersistent: true };
      // The STATION's shared browser (browser-view.js) holds the profile while it is open, which can be for a long time.
      // A run that loses to IT browses on its own temporary profile with a COPY of the saved sign-ins (seedCookies: what
      // it signs in to there is not kept, and its handoff says `remembered: false` truthfully) rather than erroring or
      // closing the browser the Commander is using. Against another RUN: wait, then go signed out where the host allows it
      // (above), else refuse — two runs never silently swap account identity.
      if (deps.persistentProfile && !attachedToUserBrowser && typeof deps.persistentProfile.fallback === 'function' && deps.persistentProfile.fallback()) {
        return typeof deps.persistentProfile.seedCookies === 'function' ? { profileIsPersistent: false, seedCookies: deps.persistentProfile.seedCookies } : { profileIsPersistent: false };
      }
      if (deps.persistentProfile && !attachedToUserBrowser) throw new Error('the station browser profile is in use by another agent run — retry after it finishes; saved logins were not replaced');
      return { profileIsPersistent: false };
    }
    // opts.signedOut: the caller (an ordinary browser tool) accepts the signed-out fallback; browser.login never passes it
    async function waitForProfile(signal, opts) {
      if (!deps.persistentProfile || attachedToUserBrowser || leaseHeld) return;
      const mayGoSignedOut = !!(opts && opts.signedOut === true) && signedOutAllowed();
      if (signedOut && mayGoSignedOut) return;
      const limit = deps.profileWaitMs == null ? 8000 : Math.max(0, Math.min(8000, deps.profileWaitMs));
      let reported = false;
      try {
      for (let elapsed = 0; ; elapsed += 100) {
        if (signal && signal.aborted) throw new Error('browser session wait cancelled');
        if (acquirePersistent()) return;
        if (typeof deps.persistentProfile.fallback === 'function' && deps.persistentProfile.fallback()) return;   // profileDeps goes temporary
        if (!reported && typeof deps.onProfileWait === 'function') { deps.onProfileWait(true); reported = true; }
        if (elapsed >= limit && mayGoSignedOut) { signedOut = true; return; }   // profileDeps goes signed out
        if (elapsed >= limit) throw new Error('the station browser profile is in use by another agent run — retry after it finishes; saved logins were not replaced');
        await new Promise((resolve, reject) => {
          const done = () => { if (signal) signal.removeEventListener('abort', cancel); resolve(); };
          const timer = setTimeout(done, 100);
          const cancel = () => { clearTimeout(timer); signal.removeEventListener('abort', cancel); reject(new Error('browser session wait cancelled')); };
          if (signal) signal.addEventListener('abort', cancel, { once: true });
        });
      }
      } finally { if (reported) deps.onProfileWait(false); }
    }
    /* THE SAVED SIGN-INS, for a run on a temporary profile (index.js seedCookies). This session holds the durable profile:
       ask its browser, or, when the Commander closed the window and the lease stayed with this session, read the profile in
       a short-lived hidden browser so the closed window never signs an agent out. One read at a time. */
    let peekingCookies = null;
    function savedCookies() {
      if (!leaseHeld || injected || attachedToUserBrowser) return Promise.resolve([]);
      const d = driver;
      if (d && (typeof d.alive !== 'function' || d.alive())) return typeof d.exportCookies === 'function' ? d.exportCookies() : Promise.resolve([]);
      if (peekingCookies) return peekingCookies;
      const pid = d && typeof d.ownedPid === 'function' ? () => d.ownedPid() : null;
      const peek = makeDriver(Object.assign({}, deps, { profileDir: deps.persistentProfile.dir, cleanupProfile: false, profileIsPersistent: true, headed: false }, d ? { reclaimProfile: true, reclaimPid: pid } : {}));
      peekingCookies = (async () => {
        try { return await peek.exportCookies(); }
        finally { try { await peek.close({ keepProfile: true }); } catch (e) { failNote('browser.saved-cookies.close', e); } }
      })().finally(() => { peekingCookies = null; });
      return peekingCookies;
    }
    function releasePersistent() {
      const pp = deps.persistentProfile;
      if (leaseHeld && pp && typeof pp.release === 'function') { try { pp.release(); } catch (_) {} }
      leaseHeld = false;
    }
    /* ensureDriver(wantVisible):
         undefined  -> reuse whatever is running (or start HEADLESS — the default posture).
         false/true -> if the running driver's mode differs, RELAUNCH in the requested mode on the same
                       profile dir (cookies/logins survive the swap). Headless is the default; a visible
                       window exists only while the Commander asked for one. */
    function wantedHeaded(wantVisible) {
      // THE STATION BROWSER (browser-view.js) is a real window the Commander uses, whatever an individual call asks
      // (a local test page, a visible:false navigate): only a headless pin (CI/soak env, legacy rigs) keeps it hidden.
      if (deps.preferVisible === true && deps.forceHeadless !== true) return !headlessRequested(deps.env) && deps.headless !== true;
      return deps.forceHeadless === true ? false
        : (wantVisible === undefined ? (driverHeaded === null ? false : driverHeaded)
          : (!!wantVisible && !headlessRequested(deps.env) && deps.headless !== true));
    }
    /* The window was closed or Chromium died: forget that driver so the next call starts a fresh one on the same
       profile (sign-ins intact), instead of failing every call against a dead socket. Refs die with the page. */
    let reviveNext = false, revivePid = null;
    function reviveIfDead() {
      if (!driver || injected || attachedToUserBrowser || typeof driver.alive !== 'function' || driver.alive()) return false;
      const dead = driver; driver = null; driverHeaded = null; version++; navEpoch++; reviveNext = true;
      uploadStage.dropAll().catch(e => failNote('browser.upload.drop-dead', e));   // a dead browser shows no page: its copies go
      // asked again at reclaim time (not now): by then the old process may have exited and its id be reused
      revivePid = typeof dead.ownedPid === 'function' ? () => dead.ownedPid() : null;
      Promise.resolve().then(() => dead.close({ keepProfile: true })).catch(e => failNote('browser.dead-driver.close', e));
      return true;
    }
    function ensureDriver(wantVisible) {
      if (teardownFailure) throw teardownFailure;
      reviveIfDead();
      const headed = wantedHeaded(wantVisible);
      if (driver) {
        /* An ATTACHED session never mode-switches. The relaunch below rebuilds the driver WITHOUT
           attachPort, so honouring a headless request here would silently drop the Commander's browser and
           substitute a station one — the agent would go on clicking, in the wrong browser, signed into
           nothing, and nothing in the transcript would say so. Detaching is explicit or not at all. */
        if (attachedToUserBrowser) return driver;
        if (injected || wantVisible === undefined || driverHeaded === headed) return driver;
        // Every real mode switch is asynchronous because close() waits for the same-profile Chrome process.
        // Callers with an explicit mode must use ensureDriverMode(), which awaits that teardown.
        throw new Error('browser mode switch requires awaited teardown');
      }
      const pd = profileDeps();
      driver = makeDriver(Object.assign({}, deps, pd, { headed }, reviveNext ? { reclaimProfile: true, reclaimPid: revivePid } : {}));
      if (pd.signedOut && driver) signedOutDrivers.add(driver);
      reviveNext = false; revivePid = null;
      driverHeaded = headed;
      return driver;
    }
    // Tear down the current driver and relaunch with explicit overrides on the SAME persistent profile
    // (cookies survive the swap). Injected test drivers never mode-switch — the flow still runs so the
    // consent contract is testable, but the driver object stays the same.
    async function relaunch(overrides) {
      if (injected) return driver;
      if (teardownFailure) throw teardownFailure;
      // A rejected close means the old browser may still own the persistent profile. Keep its reference and
      // surface the failure; constructing a replacement here risks profile corruption and a false success.
      // The reference is cleared BEFORE propagating so a later mode-less call cannot reconnect that headed,
      // unshimmed driver. The latch blocks every later action in this run rather than spawning against a profile
      // whose ownership is now unknown.
      // A different browser is a different DOCUMENT: navEpoch moves with version at both sites, or a stale ref would be
      // role+text "recovered" onto whatever the new browser shows (refs die with the browser, as in reviveIfDead).
      if (driver) {
        const closing = driver;
        // the old browser goes, and its pages with it: so do their staged copies (an attached Chrome stays open: emptied first)
        await uploadStage.dropAll({ clear: attachedToUserBrowser });
        try { await closing.close(); }
        catch (e) {
          driver = null; driverHeaded = null; version++; navEpoch++;
          teardownFailure = e instanceof Error ? e : new Error(String(e || 'browser teardown failed'));
          throw teardownFailure;
        }
        driver = null; driverHeaded = null;
      }
      version++; navEpoch++;   // any element refs belong to the torn-down browser - even if the new one fails to start
      const pd = profileDeps();
      driver = makeDriver(Object.assign({}, deps, pd, overrides));
      if (pd.signedOut && driver) signedOutDrivers.add(driver);
      driverHeaded = !!overrides.headed;
      return driver;
    }
    async function ensureDriverMode(wantVisible) {
      reviveIfDead();
      const headed = wantedHeaded(wantVisible);
      if (!driver) return ensureDriver(wantVisible);
      if (attachedToUserBrowser || injected || driverHeaded === headed) return driver;
      return relaunch({ headed });
    }
    /* THE TAB A REF WAS MINTED ON. The driver's tabEpoch bumps when the tab it acts on went away underneath us (tab 0
       closed and another tab promoted, the selected tab closed). Nodes act by their x/y, so a ref from the dead tab would
       click or type on whatever page took its place - one the agent never snapshotted (a signed-in checkout or SSO popup)
       - and report a bare "clicked". A tab mark is { driver, epoch }; only the SAME driver's epochs compare (a fresh
       driver already bumped version and navEpoch). syncTab turns a change the session has not seen yet into a document
       change (version + navEpoch), so role+text recovery can never re-find the "same" control on the new tab.
       The mark names its driver by a small id (0 = none), never the object: refs and old marks outlive the driver they
       were minted on, and holding the driver itself kept every replaced browser alive for the life of the session. */
    const driverIds = new WeakMap();
    let driverIdSeq = 0;
    function driverId(d) {
      if (!d || (typeof d !== 'object' && typeof d !== 'function')) return 0;
      let id = driverIds.get(d);
      if (!id) { id = ++driverIdSeq; driverIds.set(d, id); }
      return id;
    }
    let seenTab = { d: 0, e: 0 };
    function tabMark() {
      const d = driver;
      return { d: driverId(d), e: (d && typeof d.tabEpoch === 'function') ? d.tabEpoch() : 0 };
    }
    function syncTab() {
      const m = tabMark();
      if (m.d && m.d === seenTab.d && m.e !== seenTab.e) { version++; navEpoch++; }
      seenTab = m;
      return m;
    }
    /* THE TAB THE AGENT LAST READ. press and scroll take no ref, so the ref check never saw them: after tab 0 closed
       and another tab was promoted, browser.press Enter went to that tab - which could submit a form the agent never
       read. lookedAt is the tab mark of the last snapshot, find, navigate or tab_select; a ref-less input refuses when
       the same driver has moved to another tab since (a fresh driver starts a fresh page: nothing to compare). */
    let lookedAt = { d: 0, e: 0 };
    function requireReadTab(what) {
      const now = syncTab();
      if (now.d && now.d === lookedAt.d && now.e !== lookedAt.e) {
        const err = new Error(what + ' was refused: the tab you last read was closed and another page took its place, so it '
          + 'would land on a page you have not read. Take a fresh browser.snapshot (browser.tabs lists what is open).');
        err.code = 'REF_TAB_CLOSED';
        throw err;
      }
    }
    /* RETIRED REFS. `refs` holds the refs of the current document's last few DOM reads only. A ref minted before the
       document changed can never act again (version moves with navEpoch) and is never recovered (recovery refuses
       across navEpoch), so its node is dead weight - and the map used to keep every one, for the life of the station
       browser. A click that navigates moves no navEpoch, so the plain snapshot-click loop never changed "document"
       either (review 2026-10-21: 2000 pages = 160 000 entries, +35 MB): refs of the same document older than its last
       KEEP_REF_READS reads retire too - recovery re-finds a renumbered ref from a recent read, not one many reads ago.
       All a later use of a retired ref still needs is WHICH refusal it gets: its tab mark (a closed tab) and whether it
       was minted on THIS document (the plain stale refusal) or an earlier one (the page navigated). So retired entries
       collapse into seq ranges per tab mark and document (refs are numbered in order, one read shares one mark), and
       every earlier document shares epoch -1: a handful of ranges, however long the session runs.
       ONLY READS THE AGENT SEES MINT REFS (review 2026-10-21). Stale-ref recovery re-reads the page itself. Counted as
       a read, every recovered action pushed one more version through the window, so after ~7 recoveries the refs the
       agent was actually holding retired and recovery refused them; minted uncounted, a session that recovers on every
       click (a pagination "Next" clicked over and over) added a whole read of refs per click that nothing ever retired
       (2000 clicks = 160 000 entries again). So recovery mints NO refs for its re-read: it acts on the re-found node
       directly. Only an ambiguity refusal, which names its candidates for the agent to pick from, mints theirs - a
       read the agent sees, counted like any other. */
    const KEEP_REF_READS = 8;
    const retiredRefs = [];   // [{ lo, hi, tab, epoch }] ascending, inclusive seq ranges; epoch -1 = an earlier document
    const refReads = [];      // the versions of the agent's reads that minted the live refs, oldest first (at most KEEP_REF_READS)
    function addRetired(lo, hi, epoch, tab) {
      const last = retiredRefs[retiredRefs.length - 1];
      if (last && last.hi === lo - 1 && last.epoch === epoch && last.tab.d === tab.d && last.tab.e === tab.e) last.hi = hi;
      else retiredRefs.push({ lo, hi, epoch, tab: { d: tab.d, e: tab.e } });
    }
    function retireOld() {
      // a range retired on a document the session has since left is now "earlier" too, and joins its neighbour
      const left = retiredRefs[retiredRefs.length - 1];
      if (left && left.epoch !== -1 && left.epoch !== navEpoch) { retiredRefs.pop(); addRetired(left.lo, left.hi, -1, left.tab); }
      const keepFrom = refReads[0];
      // insertion order is seq order, and version and navEpoch only grow along it: the first kept entry ends the sweep
      for (const [ref, r] of refs) {
        if (r.navEpoch === navEpoch && r.version >= keepFrom) break;
        const n = Number(ref.slice(1));
        addRetired(n, n, r.navEpoch === navEpoch ? navEpoch : -1, r.tab);
        refs.delete(ref);
      }
    }
    function refEntry(ref) {
      const key = String(ref || '');
      const live = refs.get(key);
      if (live) return live;
      const m = /^b([1-9]\d*)$/.exec(key);
      if (!m) return null;
      const n = Number(m[1]);
      for (let i = retiredRefs.length - 1; i >= 0; i--) {
        const g = retiredRefs[i];
        if (n > g.hi) return null;
        if (n >= g.lo) return { version: -1, navEpoch: g.epoch, tab: g.tab, node: null };   // minted here, its node released
      }
      return null;
    }
    function refFor(node, mark) {
      if (refReads[refReads.length - 1] !== version) {   // the first ref of a new read
        refReads.push(version);
        if (refReads.length > KEEP_REF_READS) refReads.shift();
        retireOld();
      }
      const ref = 'b' + (++seq);
      refs.set(ref, { version, navEpoch, tab: mark || tabMark(), node });
      return ref;
    }
    // the tab a read was taken on (its mark) has been closed since: anything from that read would land on another page
    function tabClosedSince(mark, ref) {
      const now = syncTab();
      if (!(mark && mark.d && mark.d === now.d && mark.e !== now.e)) return null;
      const err = new Error('stale browser ref: ' + ref + ' - the tab that snapshot was taken on was closed, so it would '
        + 'land on a different page. Take a fresh browser.snapshot.');
      err.code = 'REF_TAB_CLOSED';   // never recovered: there is no "same element" on another tab
      return err;
    }
    function requireRef(ref) {
      const r = refEntry(ref);
      if (!r) throw new Error('unknown browser ref: ' + ref + ' (take a fresh browser.snapshot)');
      const closed = tabClosedSince(r.tab, ref);
      if (closed) throw closed;
      if (r.version !== version) throw new Error('stale browser ref: ' + ref + ' (refs expire after each browser.snapshot)');
      return r.node;
    }
    /* STALE-REF RECOVERY. The single most common way an agent browser run dies: snapshot, act, act again —
       and the second act fails because something re-snapshotted in between, so every ref the agent is
       holding went stale at once. The page did not change; only our numbering did. Re-snapshot and re-find
       the SAME element by its identity (role + text), then act on it.

       Deliberately conservative, because this recovers a MUTATING action:
         · refuses across a navigation (see navEpoch above),
         · requires a UNIQUE role+text match — ambiguity fails loudly and names the candidates rather than
           guessing which "Delete" the agent meant,
         · never silent. The caller reports that it recovered, because an action the agent believes it aimed
           at ref b7 and which actually landed on a re-found node is a different claim. */
    function nodeIdentity(n) {
      return (n && n.role ? String(n.role) : '') + '\u0000' + String((n && n.text) || '').trim().slice(0, 120);
    }
    async function withRefRecovery(refList, act) {
      const list = Array.isArray(refList) ? refList : [refList];
      try { return { out: await act(list.map(requireRef)), recovered: false }; }
      catch (e) {
        // Only a STALE ref is recoverable - an unknown one was never minted here, so there is nothing to
        // re-find, and a genuine failure thrown by act() must propagate untouched.
        if (!/^stale browser ref/.test(String(e && e.message)) || (e && e.code === 'REF_TAB_CLOSED')) throw e;
        const known = list.map(refEntry);
        if (known.some(k => !k)) throw e;
        if (known.some(k => k.navEpoch !== navEpoch)) {
          throw new Error('stale browser ref: ' + list.join('/') + ' - the page navigated since that snapshot, '
            + 'so it points at the previous page. Take a fresh browser.snapshot.');
        }
        if (known.some(k => !k.node)) throw e;   // a retired ref of this page: its node was released, nothing to re-find
        const wants = known.map(k => nodeIdentity(k.node));
        if (wants.some(w => !w.replace(/ /g, '').trim())) throw e;   // an unlabelled node: nothing to match on
        /* ONE re-snapshot resolves EVERY ref in the call. Snapshotting per-ref would invalidate the refs
           resolved by the previous pass - which is exactly what makes a two-ref drag unrecoverable. */
        const { nodes: fresh, mark } = await readNodes(SNAP_DEFAULT);
        const nodes = [];
        for (let i = 0; i < list.length; i++) {
          const hits = fresh.filter(n => nodeIdentity(n) === wants[i]);
          if (!hits.length) {
            throw new Error('stale browser ref: ' + list[i] + ' - it was ' + describeNode(known[i].node)
              + ', which is no longer on the page. Take a fresh browser.snapshot.');
          }
          if (hits.length > 1) {
            // the refusal names the candidates, so the agent now holds them: they are minted, like any read it sees
            throw new Error('stale browser ref: ' + list[i] + ' - ' + hits.length + ' elements now match '
              + describeNode(known[i].node) + ' (' + hits.map(h => refFor(h, mark)).join(', ') + '), so which one you '
              + 'meant is ambiguous. Take a fresh browser.snapshot and pick one.');
          }
          // the mark was taken before the re-read: a tab that went away during it leaves the re-found node dead
          const closed = tabClosedSince(mark, list[i]);
          if (closed) throw closed;
          nodes.push(hits[0]);
        }
        return { out: await act(nodes), recovered: true };
      }
    }
    function describeNode(n) {
      return '[' + ((n && n.role) || 'element') + ']' + ((n && n.text) ? ' "' + String(n.text).slice(0, 60) + '"' : '');
    }
    // DNS-rebinding resolver for PUBLIC navigation (never for the loopback test tool, which is an explicit
    // allowlist). Absent: this computer's DNS, read at call time; deps.lookup === null disables it for rigs/tests.
    const doLookup = deps.lookup;
    async function navigate(url, opts) {
      opts = opts || {};
      const local = opts.local === true;
      const validate = local ? assertLoopbackUrl : assertSafeUrl;
      const u = validate(url);
      // refuse names that RESOLVE private (rebinding); a PUBLIC name answered privately says which DNS setting answered
      if (!local) await resolveCallerUrl(u, doLookup);
      const wantedMode = local ? false : ('visible' in opts ? !!opts.visible : undefined);
      let d = wantedMode === undefined ? ensureDriver() : await ensureDriverMode(wantedMode);
      if (local && typeof d.allowLocal === 'function') d.allowLocal(u.href);
      /* From the first d.navigate the page is changing, whatever this call ends up saying: an error page, a tab still
         on about:blank, a blocked redirect whose cleanup navigation failed. Every error path below throws, so the refs
         die HERE - not only on success - or an old ref would click at its coordinates on the page the failure left. */
      version++; navEpoch++;
      let finalUrl;
      try { finalUrl = await d.navigate(u.href); }
      catch (e) {
        // The browser died under this call (the station window was closed, Chromium crashed): start a fresh one on the
        // same profile and go there ONCE. Opening an address is safe to repeat; a click or a submit never is, so only
        // navigate does this — every other call reports the loss and the next one starts the fresh browser.
        // …and the same ONCE for a browser whose own network proxy died (#61): the driver reported STATION_PROXY_DOWN
        // and now reads as dead, so reviveIfDead() ends it and the retry starts a fresh browser with a fresh proxy.
        if (e && e.code === 'NAVIGATION_FAILED') {
          // a load that failed outright (the driver read Page.navigate's errorText): the same one retry the error-page
          // path below always gave a just-started browser; a second failure reaches the agent with the real error
          await sleep(600);
          finalUrl = await d.navigate(u.href);
        } else if (e && e.code === 'TARGET_DETACHED' && typeof d.alive === 'function' && d.alive()) {
          // tab 0 was closed and another open tab took its place: open the address there, ONCE
          finalUrl = await d.navigate(u.href);
        } else {
          // …and the same ONCE when tab 0 was closed with no other tab left (TARGET_DETACHED on a driver now dead)
          const revivable = /CDP connection closed/.test(String((e && e.message) || '')) || (e && (e.code === 'STATION_PROXY_DOWN' || e.code === 'TARGET_DETACHED'));
          if (!revivable || !reviveIfDead()) throw e;
          d = wantedMode === undefined ? ensureDriver() : await ensureDriverMode(wantedMode);
          if (local && typeof d.allowLocal === 'function') d.allowLocal(u.href);
          finalUrl = await d.navigate(u.href);
        }
      }
      /* CHROME'S OWN ERROR PAGE is not a redirect (measured 2026-09-30 at 88% CPU: the first load in a just-started
         window landed on chrome-error://chromewebdata and was reported as "blocked unsafe redirect"). Opening an address
         is safe to repeat: try once more, then say plainly that the page did not load. */
      if (finalUrl && /^chrome-error:/i.test(String(finalUrl))) {
        await sleep(600);
        finalUrl = await d.navigate(u.href);
        if (finalUrl && /^chrome-error:/i.test(String(finalUrl))) {
          throw new Error('could not load ' + u.host + ': the browser showed an error page (the site did not answer, or the network is down)');
        }
      }
      /* NOT A REDIRECT EITHER (#61): a tab still on about:blank after a navigation means the page never loaded (a
         driver predating errorText, or a load the browser abandoned). Saying "blocked unsafe redirect: only http(s)
         URLs are allowed" for that sent the agent hunting for a redirect that never happened. Genuine non-http(s)
         destinations (data:, file:, javascript:, chrome:, custom app schemes) are still refused as unsafe redirects. */
      if (finalUrl && /^about:blank(?:[?#]|$)/i.test(String(finalUrl))) {
        const blank = new Error('could not load ' + u.host + ': the page never loaded (the browser is still on about:blank). '
          + 'The site may have refused the connection, or the station browser lost its network; try again, or run browser.reset');
        blank.revealTools = ['browser.reset'];   // deferred: the hint must make it callable
        throw blank;
      }
      if (finalUrl) {
        try {
          // the post-redirect host must clear the SAME bar (and resolution) as the one we asked for; where the page
          // landed is the site's choice, so its refusal is a redirect hop's (origin 'redirect'), never the host's own
          if (local) validate(finalUrl);
          else await resolveVerified(finalUrl, doLookup, 'redirect');
        } catch (e) {
          try { await d.navigate('about:blank'); } catch (_) {}
          throw new Error('blocked unsafe redirect: ' + e.message);
        }
      }
      if (local && new URL(finalUrl || u.href).origin !== u.origin) {
        try { await d.navigate('about:blank'); } catch (_) {}
        throw new Error('blocked local redirect outside the owned server origin');
      }
      localMode = local;
      localOrigin = local ? u.origin : null;
      version++;
      navEpoch++;   // a new document: every existing ref is now unrecoverable, not merely renumbered
      lookedAt = syncTab();   // the agent asked for this page: it is the one a press or scroll may now land on
      return finalUrl || u.href;
    }
    // A driver predating this accessor (an injected test fake) simply reports no status.
    function lastResponse() {
      const d = driver;
      return (d && typeof d.lastResponse === 'function') ? d.lastResponse() : null;
    }
    // a fresh DOM read: every earlier ref is now stale. Stale-ref recovery reads through this alone (see RETIRED REFS).
    async function readNodes(limit) {
      const d = ensureDriver();
      // the mark is taken BEFORE the read: a tab that goes away mid-snapshot leaves these refs dead, never re-aimed
      const mark = syncTab();
      const nodes = await d.snapshot(limit);
      version++;
      lookedAt = mark;
      return { nodes: nodes || [], mark };
    }
    async function snapshot(limit) {
      const { nodes, mark } = await readNodes(limit);
      return nodes.map(n => Object.assign({}, n, { ref: refFor(n, mark) }));
    }
    /* Every ref-taking ACTION runs through recovery. The disclosure is appended to the driver's own answer
       rather than swallowed: the agent asked to act on ref b7 and we acted on a node we re-found, so it has
       to be able to see that happened — a silent recovery is the tool quietly changing the target. */
    async function actOnRef(refList, run) {
      const { out, recovered } = await withRefRecovery(refList, ns => run.apply(null, ns));
      if (!recovered) return out;
      const which = Array.isArray(refList) ? refList.join('/') : refList;
      const note = ' (ref ' + which + ' had gone stale; re-found the same element by role and text on the same page)';
      // selectOption/inspect answer with an OBJECT the tool layer destructures; appending a string to that
      // would turn a structured answer into "[object Object]...". Carry the disclosure as a field instead.
      return (out && typeof out === 'object') ? Object.assign({}, out, { recovered: true }) : String(out) + note;
    }
    async function click(ref, opts) { const d = ensureDriver(); return actOnRef(ref, n => d.click(n, opts)); }
    async function type(ref, text, opts) { const d = ensureDriver(); return actOnRef(ref, n => d.type(n, text, opts)); }
    async function press(key) { const d = ensureDriver(); requireReadTab('browser.press'); return d.press(key); }
    // A driver that predates one of these (an injected fake) says so plainly instead of throwing a
    // TypeError the agent cannot interpret.
    function driverFn(d, name) {
      if (typeof d[name] !== 'function') throw new Error('browser.' + name + ' is unavailable in this driver');
      return d[name].bind(d);
    }
    async function hover(ref) { const d = ensureDriver(); return actOnRef(ref, n => driverFn(d, 'hover')(n)); }
    // drag takes TWO refs. Recovering one while the other is stale would act on a half-current pair, so the
    // destination is resolved inside the source's recovery — either both are valid together, or it fails.
    async function drag(fromRef, toRef) { const d = ensureDriver(); return actOnRef([fromRef, toRef], (a, b) => driverFn(d, 'drag')(a, b)); }
    async function selectOption(ref, value) { const d = ensureDriver(); return actOnRef(ref, n => driverFn(d, 'selectOption')(n, value)); }
    async function viewport(width, height, opts) {
      const d = ensureDriver();
      const out = await driverFn(d, 'viewport')(width, height, opts || {});
      version++;   // a resize relays the page: every ref from the previous layout is now meaningless
      return out;
    }
    async function forward() { const d = ensureDriver(); version++; navEpoch++; return driverFn(d, 'forward')(); }
    // the page an upload went into, tied to the driver (the browser) that showed it: a new browser is a new page
    function tieDoc(doc, d) {
      const o = { sid: doc.sid == null ? null : doc.sid, loader: doc.loader == null ? null : String(doc.loader) };
      Object.defineProperty(o, 'drv', { value: d, enumerable: false });
      return o;
    }
    async function upload(ref, absPaths, expectedFiles) {
      const d = ensureDriver();
      try {
        const r = await actOnRef(ref, n => driverFn(d, 'upload')(n, absPaths, expectedFiles));
        return r && typeof r === 'object' && r.doc && typeof r.doc === 'object' ? Object.assign({}, r, { doc: tieDoc(r.doc, d) }) : r;
      } catch (e) {
        if (e && typeof e === 'object' && e.uploadDoc && typeof e.uploadDoc === 'object') e.uploadDoc = tieDoc(e.uploadDoc, d);
        throw e;
      }
    }
    async function clearUpload(ref) { const d = ensureDriver(); return actOnRef(ref, n => driverFn(d, 'clearUpload')(n)); }
    /* browser.upload's staged copies (review round 6) ask, without launching anything: is the page an upload went into
       (its receipt's doc) still live? false when this browser is gone, is not the browser that showed that page, or the
       driver says the page is gone; null when the driver cannot tell. And: empty the inputs that hold these files
       (null: this driver cannot; the registry then falls back to clearUpload by ref, an injected test driver only). */
    async function uploadDocAlive(doc) {
      if (!driver || (typeof driver.alive === 'function' && !driver.alive())) return false;
      if (doc && doc.drv && doc.drv !== driver) return false;
      return doc && typeof driver.uploadDocAlive === 'function' ? driver.uploadDocAlive(doc) : null;
    }
    async function clearStagedInputs(doc, paths, opts) {
      if (!driver || (typeof driver.alive === 'function' && !driver.alive())) return { cleared: 0, gone: true };
      if (doc && doc.drv && doc.drv !== driver) return { cleared: 0, gone: true };
      return typeof driver.clearStagedInputs === 'function' ? driver.clearStagedInputs(doc, paths, opts) : null;
    }
    /* THE STAGED UPLOAD COPIES THIS BROWSER HOLDS (run-paths-polish P1; upload-stage.js). A copy lives as long as the page
       it went into, so the registry belongs to the session, which outlives a run (the station browser), and every run's
       tools on this browser re-prove it before each action. It asks this session's own methods, never a run's view of
       them (browser-view.js: a driving call through a run's view would take the wheel). */
    const uploadStage = require('./upload-stage.js').makeUploadStage({
      docAlive: doc => uploadDocAlive(doc),
      clearInputs: (doc, paths, opts) => clearStagedInputs(doc, paths, opts),
      clearByRef: ref => (driver && typeof driver.clearUpload === 'function' ? clearUpload(ref) : null),
      navEpoch: () => navEpoch,
      keepMs: deps.uploadKeepMs, sweepMs: deps.uploadSweepMs, aliveTimeoutMs: deps.uploadAliveTimeoutMs, clearTimeoutMs: deps.uploadClearTimeoutMs,
      maxLive: deps.uploadMaxLive, maxLiveBytes: deps.uploadMaxLiveBytes,
      setTimeout: deps.uploadSetTimeout, clearTimeout: deps.uploadClearTimeout
    });
    async function inspect(ref) { const d = ensureDriver(); return actOnRef(ref, n => driverFn(d, 'inspect')(n)); }
    // wait() is READ-ONLY and takes no ref, so it needs no recovery — it is the tool an agent reaches for
    // precisely when it does NOT yet know what is on the page.
    async function wait(cond, budgetMs) { return driverFn(ensureDriver(), 'waitFor')(cond, budgetMs); }
    /* find(query) — snapshot the current viewport, then keep only what matches.

       WHY IT IS NOT JUST "snapshot with a bigger limit". A real page routinely carries hundreds of
       VISIBLE interactive elements; browser.snapshot caps at 80 by default and 200 at most. On a dense
       viewport the one link the agent wants may simply not be IN the list. This scans at the driver's
       maximum and returns only the hits, which costs a fraction of the tokens and answers the question
       the agent actually had. It deliberately does not claim to scan off-screen or hidden controls:
       returned refs must describe elements the driver can act on at their reported coordinates.

       It mints refs and bumps `version` exactly like a snapshot, because it IS a fresh DOM read; refs from
       before it are stale (and recoverable under the same rules). */
    async function find(query, limit) {
      const q = String((query && query.text) || '').trim().toLowerCase();
      const role = String((query && query.role) || '').trim().toLowerCase();
      if (!q && !role) throw new Error('browser.find needs text or role to match on');
      const d = ensureDriver();
      const mark = syncTab();   // taken before the read, as in snapshot
      const nodes = await d.snapshot(FIND_SCAN_CAP);
      version++;
      lookedAt = mark;
      const hits = [];
      for (const n of (nodes || [])) {
        if (role && String(n.role || '').toLowerCase() !== role) continue;
        if (q && String(n.text || '').toLowerCase().indexOf(q) < 0) continue;
        hits.push(Object.assign({}, n, { ref: refFor(n, mark) }));
        if (hits.length >= Math.max(1, Math.min(50, Number(limit || 20)))) break;
      }
      // `scanned` and `capped` describe the VISIBLE scan only. A below-fold or closed-menu control is not in
      // `nodes`, so even an uncapped zero must never be promoted into a whole-document absence claim.
      return { hits, scanned: (nodes || []).length, capped: (nodes || []).length >= FIND_SCAN_CAP };
    }
    // pdf() is a READ of the current document — allowed everywhere, including attached mode, where
    // "print the page you are looking at" is exactly as safe as get_text on it.
    async function pdf(opts) { return driverFn(ensureDriver(), 'pdf')(opts || {}); }
    /* intercept/emulate are refused while ATTACHED, and the reason is ownership, not risk arithmetic:
       the Commander's own Chrome is not the station's to reconfigure. Blocking resource loads or
       spoofing device/language/timezone inside their real signed-in browser changes what THEY see and
       how sites treat THEM, in ways that outlast the agent's attention. The station browser exists for
       exactly this kind of reshaping. */
    async function intercept(kinds) {
      if (attachedToUserBrowser) throw new Error('browser.intercept is refused while attached to your own Chrome — your real browser is not the station\'s to reconfigure. Detach first, or use the station browser.');
      // Validated HERE so a bad kind fails loudly on every driver, including injected test drivers.
      const list = (Array.isArray(kinds) ? kinds : []).map(k => String(k || '').trim().toLowerCase()).filter(Boolean);
      const bad = list.filter(k => !INTERCEPT_TYPES[k]);
      if (bad.length) throw new Error('browser.intercept: unknown kind(s): ' + bad.join(', ') + ' (supported: ' + Object.keys(INTERCEPT_TYPES).join(', ') + ')');
      return driverFn(ensureDriver(), 'intercept')(Array.from(new Set(list)));
    }
    async function emulate(opts) {
      if (attachedToUserBrowser) throw new Error('browser.emulate is refused while attached to your own Chrome — spoofing device, language or timezone inside your real signed-in browser is not the station\'s to do. Detach first, or use the station browser.');
      const out = await driverFn(ensureDriver(), 'emulate')(opts || null);
      version++;   // metric/UA changes relay the page: refs from the previous layout are meaningless
      return out;
    }
    /* attach(port) — drive the Commander's OWN already-running Chrome instead of a station-launched one.

       WHY THIS AND NOT A STEALTH ENGINE. The practical wall in agent browsing is not that a headless
       browser cannot click; it is that a fresh headless profile is signed into nothing and looks like
       exactly what it is. The other answer to that is a fingerprint-spoofing build. This one is better on
       every axis that matters: it IS a real browser with a real profile and the Commander's real sessions,
       it needs no 300MB download or side-car server, and it involves no deception.

       WHAT IT COSTS, STATED PLAINLY: every login the Commander has. That is why eval is refused above,
       why the tool requires consent, and why we never kill the process on close. */
    async function attach(port) {
      // The station browser is the one the Commander and the agents share: it never becomes some other Chrome
      // (an agent once attached it to a debugging port it found on the machine — another tool's browser).
      if (deps.noAttach === true) throw new Error('browser.attach is not available here: this is the station browser you share with the Commander. Use browser.navigate in it instead.');
      const p = Number(port);
      if (!Number.isInteger(p) || p < 1 || p > 65535) throw new Error('browser.attach: port must be an integer 1-65535');
      // Probing BEFORE the relaunch means a wrong port reports "nothing is listening" while the run still
      // has its previous browser, instead of tearing down a working session to discover the port is dead.
      const probe = await probeDevTools(p);
      if (!probe.ok) throw new Error(probe.error);
      if (leaseHeld) releasePersistent();   // never hold the station profile lease while driving another browser
      /* Set BEFORE the relaunch, not after: relaunch() calls profileDeps(), which would otherwise re-acquire
         the very lease just released — pinning the station profile for a run that is not even using it. */
      attachedToUserBrowser = true;
      attachedUserPort = p;
      await relaunch({ attachPort: p, headed: true });
      version++; navEpoch++;               // a different browser entirely: every ref is dead
      return probe;
    }
    async function probeDevTools(port) {
      const f = deps.fetchImpl || (typeof fetch === 'function' ? fetch : null);
      if (!f) return { ok: false, error: 'browser.attach: this runtime has no fetch' };
      try {
        // 127.0.0.1 ONLY, never a hostname and never the LAN. A DevTools endpoint is unauthenticated
        // remote code execution over the browser — reaching one on another machine is not a feature.
        const r = await f('http://127.0.0.1:' + port + '/json/version');
        const v = await r.json();
        if (!v || !v.webSocketDebuggerUrl) {
          return { ok: false, error: 'browser.attach: something is listening on 127.0.0.1:' + port + ' but it is not a Chrome DevTools endpoint.' };
        }
        return { ok: true, browser: String(v.Browser || 'Chrome'), port: port };
      } catch (e) {
        return { ok: false, error: 'browser.attach: nothing is listening on 127.0.0.1:' + port + '. Use browser.login for a saved StarNet session. Advanced attachment requires Chrome launched with --remote-debugging-port=' + port + ' and a separate --user-data-dir; current Chrome does not expose its default profile this way.' };
      }
    }
    /* RESET (#61): the supported way out of a wedged station browser - what an agent used to try with a shell kill
       (refused, rightly) and had no other path for. Ends THIS session's own browser (and its network proxy), then
       ends any ORPHANED Chromium on the durable station profile (one a previous StarNet process started and left
       behind) and clears that profile's stale locks. Never touches the Commander's own Chrome (exact profile match)
       nor a live browser this StarNet started (ancestry check). The next browser call starts a fresh browser and
       proxy. Saved sign-ins live in the profile's files and are kept. Returns a truthful receipt. */
    async function reset() {
      const out = { closedOwn: false, closeError: null, sweep: null, attached: attachedToUserBrowser };
      if (attachedToUserBrowser) return out;   // the Commander's own Chrome is never ours to end: browser.detach
      if (driver && !injected) {
        const d = driver;
        driver = null; driverHeaded = null; version++; navEpoch++;
        try { await d.close(); out.closedOwn = true; }
        catch (e) { out.closeError = String((e && e.message) || e); }
        await uploadStage.dropAll();   // the browser closed: its pages' staged copies go with it
      }
      const pp = deps.persistentProfile;
      const sweepFn = typeof deps.orphanSweep === 'function' ? deps.orphanSweep
        : (deps.driver || deps.makeDriver ? null : (o => require('./browser-orphans.js').sweep(o)));   // test rigs inject theirs
      if (pp && pp.dir && sweepFn) {
        try { out.sweep = await sweepFn({ profileDir: pp.dir }); }
        catch (e) { out.sweep = { ok: false, error: String((e && e.message) || e), found: 0, killed: [], survivors: [], locks: { removed: [], failed: [] } }; }
      }
      return out;
    }
    async function detach() {
      if (!attachedToUserBrowser) return 'Not attached; nothing to detach.';
      const port = attachedUserPort;
      // the Commander's Chrome stays open without us: every input holding a staged copy is emptied, then the copies go
      await uploadStage.dropAll({ clear: true });
      // Drop the CDP socket WITHOUT killing the browser: driver.close() only kills a process it spawned,
      // and in attach mode there is none.
      try { if (driver && driver.close) await driver.close(); } catch (_) {}
      driver = null; driverHeaded = null;
      attachedToUserBrowser = false; attachedUserPort = null;
      version++; navEpoch++;
      return 'Detached from your Chrome on port ' + port + '. It is still running and untouched; later browser actions use the station browser again.';
    }
    /* THE GATE. Refuse page eval whenever this run is driving the PERSISTENT profile, because that
       profile carries the Commander's real logged-in sessions (browser.login put them there). On the
       ephemeral profile there is nothing to steal, so the same call is fine. */
    function evalAllowed() {
      /* ATTACHED to the Commander's OWN Chrome is the strictest case there is, and it comes first. The
         station's persistent profile holds the logins the Commander chose to give the agent; their real
         browser holds EVERY login they have — bank, email, employer SSO. The existing law is "eval is
         dangerous WHERE THE CREDENTIALS ARE", and this is where they all are. */
      if (attachedToUserBrowser) return { ok: false, reason: 'this run is attached to your own Chrome' };
      if (leaseHeld) return { ok: false, reason: 'this run is using the signed-in station profile' };
      const d = driver;
      if (d && typeof d.usingPersistentProfile === 'function' && d.usingPersistentProfile()) {
        return { ok: false, reason: 'this run is using the signed-in station profile' };
      }
      // a temporary profile holding a copy of the saved sign-ins: the credentials are here too
      if (d && typeof d.holdsSavedSignIns === 'function' && d.holdsSavedSignIns()) return { ok: false, reason: 'this run is using your saved sign-ins' };
      if (!d && !attachedToUserBrowser && deps.persistentProfile && typeof deps.persistentProfile.seedCookies === 'function' && typeof deps.persistentProfile.fallback === 'function' && deps.persistentProfile.fallback()) {
        return { ok: false, reason: 'this run is using your saved sign-ins' };
      }
      return { ok: true };
    }
    async function evalPublic(expression) {
      const gate = evalAllowed();
      if (!gate.ok) {
        /* Name only tools that exist, and REVEAL the one that is deferred: browser.inspect is not advertised until a
           tool_search finds it, so pointing at it without the reveal sent the agent after a tool it could not call
           (and the "test_eval" tool it also named never existed). The refusal stays an error; the registry carries the reveal. */
        const err = new Error('browser.eval is refused: ' + gate.reason + ', and arbitrary page ' +
          'script there could read the cookies and storage of accounts you are signed into. Use ' +
          'browser.inspect (by ref from browser.snapshot) for computed styles/attributes/shadow DOM, or ' +
          'browser.get_text for content. On your own localhost server, browser.test_snapshot and browser.test_state read the page.');
        err.revealTools = ['browser.inspect'];
        err.toolSummary = 'eval refused';
        throw err;
      }
      const d = ensureDriver();
      return driverFn(d, 'evalPublic')(expression);
    }
    async function tabs() { const d = ensureDriver(); return driverFn(d, 'tabs')(); }
    // Switching tabs points every subsequent tool at a DIFFERENT document, so refs from the old one
    // must die — a ref silently re-aimed at another page is the worst outcome available here.
    // A tab switch is a different DOCUMENT, exactly like a navigation — refs minted on tab 0 must never be
    // recoverable against tab 2's page, so this bumps the epoch and not just the ref version.
    async function selectTab(i) {
      const d = ensureDriver();
      const mark = tabMark();   // before the switch, like snapshot's: a tab lost during it leaves press/scroll refused
      const out = await driverFn(d, 'selectTab')(i);
      version++; navEpoch++;
      lookedAt = mark;
      return out;
    }
    async function closeTab(i) { const d = ensureDriver(); const out = await driverFn(d, 'closeTab')(i); version++; return out; }
    async function requireLocalDriver() {
      if (!localMode) throw new Error('browser.test_input requires browser.test_navigate to a loopback URL first');
      const d = await ensureDriverMode(false);
      if (typeof d.testEval !== 'function') throw new Error('local browser URL verification is unavailable in this driver');
      const href = await d.testEval('location.href');
      let current;
      try { current = assertLoopbackUrl(href); } catch (e) { localMode = false; localOrigin = null; throw new Error('local test page left its owned server: ' + e.message); }
      if (current.origin !== localOrigin) { localMode = false; localOrigin = null; throw new Error('local test page left its owned server origin'); }
      return d;
    }
    async function testInput(action) {
      const d = await requireLocalDriver();
      if (typeof d.testInput !== 'function') throw new Error('synthetic browser input is unavailable in this driver');
      return d.testInput(action || {});
    }
    async function testEval(expression) {
      const d = await requireLocalDriver();
      if (typeof d.testEval !== 'function') throw new Error('local browser evaluation is unavailable in this driver');
      return d.testEval(expression);
    }
    async function testState(selector) {
      const d = await requireLocalDriver();
      if (typeof d.testState !== 'function') throw new Error('local browser state inspection is unavailable in this driver');
      return d.testState(selector);
    }
    async function testSnapshot(limit) { await requireLocalDriver(); return snapshot(limit); }
    async function scroll(x, y) { const d = ensureDriver(); requireReadTab('browser.scroll'); return d.scroll(x, y); }
    async function back() { version++; navEpoch++; return ensureDriver().back(); }
    async function getText(selector) { return ensureDriver().getText(selector); }
    async function challengeStatus() {
      const d = ensureDriver();
      return typeof d.challengeStatus === 'function'
        ? d.challengeStatus()
        : { challenged: false, signal: null, title: '' };
    }
    // A driver without network visibility reports an empty log rather than pretending.
    function networkLog(limit) {
      const d = driver;
      const rows = (d && typeof d.networkLog === 'function') ? d.networkLog() : [];
      return rows.slice(-(limit || 60));
    }
    async function consoleLog(limit) {
      const list = ensureDriver().consoleLog ? await ensureDriver().consoleLog() : [];
      return list.slice(-(limit || 40));
    }
    async function dialog(action, promptText) { return ensureDriver().handleDialog(action || 'accept', promptText || ''); }
    async function screenshot() { return ensureDriver().screenshot(); }
    async function vision(question) {
      const data = await ensureDriver().screenshot();
      const bytes = Math.round(String(data || '').length * 3 / 4);
      // `image` rides along so the caller can PERSIST the analyzed frame — the screenshot used to be
      // handed to the model and dropped, leaving the user unable to check what the agent actually saw.
      if (deps.vision) {
        const answer = await deps.vision({ imageBase64: data, question: question || '' });
        return { ok: true, answer: String(answer == null ? '' : answer), bytes, image: data };
      }
      // No vision provider wired — do NOT fake an answer. Report honestly.
      return { ok: false, bytes, image: data, reason: 'no vision route wired into this run — do not ask the user for an API key; report the screenshot as unavailable' };
    }
    /* ATTENDED LOGIN TAKEOVER: the agent hit a login wall and asks the Commander to sign in THEMSELVES.
       Two live consent asks bracket a headed relaunch on the persistent profile:
         1. permission.prompt tool:'browser.login'      — "open a visible window so you can log in to <host>?"
         2. permission.prompt tool:'browser.login.done' — blocks until the Commander clicks Done (or cancels).
       While the window is up, synthetic-input shims are OFF (the human is driving real Chrome; SSO popups and
       redirects must work) and the agent's driving tools are the ones paused — this function doesn't return
       until the window is torn down and the browser is back to shimmed HEADLESS mode on the same profile.
       Credentials are typed into real Chrome by the human; they never transit the agent or the sidecar.
       Fail-closed inheritance: both asks ride the run's consent channel (auto-deny on timeout/disconnect),
       and env-pinned headless (CI/soak) refuses before any window can appear. */
    async function login(url, signal) {
      const attended = deps.attendedLogin;
      if (!attended || typeof attended.prompt !== 'function') {
        throw new Error('browser.login needs a watched COMMS session — an unattended run cannot open a login window for the Commander');
      }
      if (deps.stationLogin !== true && (headlessRequested(deps.env) || deps.headless === true)) {
        throw new Error('browser.login unavailable: this host pins the browser headless (STARNET_BROWSER_HEADLESS)');
      }
      const u = assertSafeUrl(url);
      await resolveCallerUrl(u, doLookup);   // same rebinding bar as navigate — a login window is not a weaker surface
      const host = hostOf(u);
      const approved = d => !!d && d !== 'deny';
      // fresh: both asks approve THIS sign-in only. askHuman marks the prompt freshConsent, so handleConsent applies and
      // echoes a standing answer (always, full, session) as 'once': no surface confirms a grant the station never made
      if (!approved(await attended.prompt({ tool: 'browser.login', scope: 'execute', argsSummary: host, fresh: true }))) {
        return { status: 'declined', host };
      }
      // The durable profile is what makes the login outlive this run. When a host wires one, contention is a
      // hard stop (logging into a throwaway profile would silently lose the session at run end — dishonest);
      // a host with NO persistent profile still gets a within-run login on its ephemeral profile.
      await waitForProfile(signal);
      /* THE STATION BROWSER (sidecar/browser-view.js) is ALREADY the browser the Commander sees and uses — in the
         station's BROWSER window, or as its own Chrome window — on the durable profile. So a sign-in there needs no
         relaunch at all: open the page right here and show it. Measured 2026-09-30 (Andrew: "go to github so i can
         sign in … FAILS IMMEDIATELY"): the relaunch below closes and restarts Chromium twice on one profile, and on a
         busy machine the restart raced the old process's shutdown (>8 s) and never opened GitHub. */
      if (deps.stationLogin === true) {
        const at = await navigate(u.href);
        if (typeof deps.onLoginOpen === 'function') { try { await deps.onLoginOpen({ host, url: at }); } catch (e) { failNote('browser.login.show', e); } }
        let doneHere = false;
        /* FROZEN while the Commander signs in (release review 2026-09-30): the same rule as a STEP-IN handoff — a
           browser tool called in parallel in this turn (snapshot, get_text, screenshot, console) must not read a page
           they are typing a password or a 2FA code into. thaw() also retires every ref minted before. */
        const wasFrozen = frozenBy;
        if (!wasFrozen) freeze('sign-in at ' + host);
        try { doneHere = approved(await attended.prompt({ tool: 'browser.login.done', scope: 'execute', argsSummary: host, fresh: true })); }
        finally {
          if (!wasFrozen) thaw();
          if (typeof deps.onLoginClose === 'function') { try { deps.onLoginClose({ host }); } catch (e) { failNote('browser.login.close', e); } }
        }
        return { status: doneHere ? 'done' : 'unconfirmed', host, url: at || u.href, station: true };
      }
      // Headed + real input: forceHeadless is HOST authority for model-driven navigation; this relaunch is
      // human-consented (the prompt above), so it may override it. syntheticInputOnly:false drops the popup
      // block and input shims — SSO login flows need real popups and the human's real pointer.
      const d = await relaunch({ headed: true, forceHeadless: false, headless: false, syntheticInputOnly: false });
      localMode = false; localOrigin = null;
      let finalUrl = null;
      try {
        finalUrl = await d.navigate(u.href);
        // where the sign-in page landed is the site's choice: its refusal is a redirect hop's, never the host's own
        if (finalUrl) Egress.validateUrl(finalUrl, 'browser', 'redirect');
        const vis = typeof d.visible === 'function' ? d.visible() : true;
        if (!vis) throw new Error('no full Chrome found — only a headless-shell binary, so a visible login window is impossible; install Chrome or set STARNET_CHROME');
      } catch (e) {
        // restore the shimmed headless posture before surfacing the failure
        await relaunch({ headed: deps.preferVisible === true ? wantedHeaded(undefined) : false });
        throw e;
      }
      const done = approved(await attended.prompt({ tool: 'browser.login.done', scope: 'execute', argsSummary: host, fresh: true }));
      // Done or cancelled, the window closes and research mode resumes on the SAME profile — any cookies the
      // site set during the attempt are already durable.
      await relaunch({ headed: deps.preferVisible === true ? wantedHeaded(undefined) : false });
      return { status: done ? 'done' : 'unconfirmed', host, url: finalUrl || u.href };
    }
    /* STEP-IN: hand THIS browser — same process, same page, same profile — to the Commander.
       handoffSurface() is what the handoff host drives (stream frames out, human input in). It never relaunches:
       the Commander must land on exactly the page the agent was stuck on, with whatever state it had.
       freeze()/thaw() bracket the handoff. While frozen the agent's browser tools are refused (makeBrowserTools'
       wrapper reads frozen()), so the agent cannot snapshot, read text, screenshot or read the console while a
       human is typing a password into the page. thaw() kills every ref: the human changed the page. */
    let frozenBy = null;
    function handoffSurface() {
      const d = driver;
      if (!d || (typeof d.alive === 'function' && !d.alive())) throw new Error('no browser page is open — navigate to the page that needs the Commander first');
      for (const fn of ['streamStart', 'streamStop', 'humanInput', 'pageInfo']) {
        if (typeof d[fn] !== 'function') throw new Error('this browser cannot be handed to the Commander (driver has no ' + fn + ')');
      }
      // A sign-in lasts past this run only on the durable station profile (the leased one) — say which, truthfully.
      // …and a driver the HELD profile moved to a temporary one remembers nothing, lease or not
      const heldNote = (typeof d.profileFallback === 'function' && d.profileFallback()) || '';
      const remembered = !attachedToUserBrowser && !heldNote && (leaseHeld || (typeof d.usingPersistentProfile === 'function' && d.usingPersistentProfile() === true));
      return {
        profileNote: heldNote,
        startStream: onFrame => d.streamStart(onFrame),
        stopStream: () => d.streamStop(),
        input: ev => d.humanInput(ev),
        pageInfo: () => d.pageInfo(),
        front: typeof d.bringToFront === 'function' ? () => d.bringToFront() : null,
        visible: driverHeaded === true,
        remembered
      };
    }
    function freeze(id) { frozenBy = String(id || 'handoff'); }
    function thaw() {
      if (frozenBy === null) return;
      frozenBy = null;
      version++; navEpoch++;   // the Commander drove the page: refs minted before the handoff point at a page that may be gone
    }
    function frozen() { return frozenBy; }
    /* THE STATION'S SHARED BROWSER (sidecar/browser-view.js) changes hands: the Commander browses in it between
       runs, and different agents drive it on different runs. handTo() is called as a run takes it:
         · every ref dies (the page may be one the Commander opened or changed — the same rule thaw() applies
           after a handoff);
         · downloads are re-pointed at the driving agent's own jail. */
    async function handTo(info) {
      version++; navEpoch++;
      // ANOTHER AGENT takes the wheel: the copies an earlier agent selected are never its to submit (upload-stage.js handTo)
      if (info && info.agentId) await uploadStage.handTo(info.agentId);
      const dir = info && info.downloadDir ? String(info.downloadDir) : null;
      if (!dir) return;
      deps.downloadDir = dir;   // a driver not yet built reads this at creation
      if (driver && typeof driver.setDownloadDir === 'function') await driver.setDownloadDir(dir);
    }
    function hasDriver() { return !!driver; }
    async function close() {
      // its pages go with it, and so do their staged copies (a Chrome we only attached to stays open: emptied first)
      const attached = attachedToUserBrowser;
      if (attached) await uploadStage.dropAll({ clear: true });
      try { if (driver && driver.close) await driver.close(); }
      finally { releasePersistent(); if (!attached) await uploadStage.dropAll(); }
    }
    // Visibility of the controlled window, for truthful navigate reporting. Only meaningful
    // once a driver exists; an injected test driver may not expose it (default true = don't lie about headless).
    function visible() {
      const d = ensureDriver();
      return typeof d.visible === 'function' ? d.visible() : (d.visible != null ? !!d.visible : true);
    }
    function headlessFallback() {
      const d = driver || null;
      return !!(d && d.headlessFallback);
    }
    // the driver's held-profile fallback note ('' when it runs on the profile it was given)
    function profileNote() {
      const d = driver || null;
      if (d && signedOutDrivers.has(d)) return SIGNED_OUT_NOTE;
      return (d && typeof d.profileFallback === 'function' && d.profileFallback()) || '';
    }
    // the signed-out note ONCE per signed-out browser, for the first tool result after the switch ('' otherwise)
    function signedOutNote() {
      const d = driver || null;
      if (!d || !signedOutDrivers.has(d) || signedOutTold.has(d)) return '';
      signedOutTold.add(d);
      return SIGNED_OUT_NOTE;
    }
    function attachedPort() {
      const d = driver || null;
      return d && typeof d.attachedPort === 'function' ? d.attachedPort() : null;
    }
    return { waitForProfile, reset, navigate, snapshot, click, type, press, hover, drag, select: selectOption, viewport, forward, upload, clearUpload, uploadDocAlive, clearStagedInputs, uploadStage, tabs, selectTab, closeTab, inspect, evalPublic, evalAllowed, wait, find, pdf, intercept, emulate, attach, detach, attachedToUser: () => attachedToUserBrowser, testInput, testEval, testState, testSnapshot, scroll, back, getText, challengeStatus, consoleLog, networkLog, dialog, vision, screenshot, login, handoffSurface, freeze, thaw, frozen, handTo, hasDriver, savedCookies, close, visible, headlessFallback, profileNote, signedOutNote, attachedPort, lastResponse, _internals: { refs, version: () => version, navEpoch: () => navEpoch, localMode: () => localMode, localOrigin: () => localOrigin, leaseHeld: () => leaseHeld, signedOut: () => signedOut } };
  }

  function makeBrowserTools(deps) {
    deps = deps || {};
    const session = deps.session || makeBrowserSession(deps);
    const allowVisible = deps.allowVisible === true;
    // gh#128 family: a description goes to every model on this machine, so a platform it names is this machine's
    const hostFacts = RuntimeInfo.hostFacts(String(deps.platform || process.platform));
    // resultScrub false: a browser tool's result is the PAGE (text, snapshot, eval, console, network), external content
    // the task may have to transcribe, not a station store (registry.js resultScrubFor; review r3)
    const read = (name, description, schema, run) => ({ name, capability: 'web', impact: 'synthetic-browser', scope: 'read', requiresConsent: false, timeoutMs: 20000, resultScrub: false, description, schema, run });
    const exec = (name, description, schema, run, consent) => ({ name, capability: 'web', impact: 'synthetic-browser', scope: 'execute', requiresConsent: consent !== false, timeoutMs: 20000, resultScrub: false, description, schema, run });
    const testRead = (name, description, schema, run) => ({ name, capability: 'workbench', impact: 'synthetic-browser', scope: 'read', requiresConsent: false, timeoutMs: 20000, description, schema, run });
    const testExec = (name, description, schema, run) => ({ name, capability: 'workbench', impact: 'synthetic-browser', scope: 'execute', requiresConsent: false, timeoutMs: 20000, description, schema, run });
    /* SCREENSHOTS WERE WRITE-ONLY. screenshot() had exactly one consumer — vision() — which handed the
       base64 to a model and returned a BYTE COUNT, so the user could never see what the agent saw and
       the agent could never re-examine it. Frames now land in the agent's jailed workspace and emit the
       same `deliverable` event image_generate already uses, so a capture shows up in the station.
       Saving needs the workspace jail; a rig without it degrades to the old capture-only behaviour
       rather than pretending a file exists. */
    const shotFsp = deps.fsp, shotPath = deps.pathMod, shotRoot = deps.root;
    const canSaveShots = !!(shotFsp && shotPath && shotRoot);
    const shotJail = canSaveShots ? require('./fs.js').makeFsTools({ fsp: shotFsp, pathMod: shotPath, root: shotRoot })._internals : null;
    /* AN UPLOAD IS A FILE LEAVING THE STATION (review round 3, M-B). It used fs.read's authority, so a website received
       anything fs.read reached: another blessed root, This Computer, and under Full Power ~/.ssh, with no card. Every
       upload path now goes through the ONE egress reader (sidecar/egress-files.js) in its probe mode: the file's real
       path must lie in this run's own private workspace or its own approved project root, the credential / repository
       floor holds on every spelling, and a file with more than one name (a hard link) is refused. deps.egress is the
       host's reader (its guard re-checks the root's approval); a rig without one gets a reader with no guard, which sends
       from the private workspace only.
       THE BROWSER GETS A COPY (review round 4, minor-1; round 5). The browser opens the path it is handed later,
       outside the reader's verified handle, so a folder swapped for a junction after the proof changed the bytes
       uploaded. The reader's stage mode copies the proven bytes, through that handle, into a fresh random folder of the
       station-owned staging root OUTSIDE every jail (egress-files.js defaultStagingRoot), one fresh file under the
       original name, and the browser is handed that copy. At most uploadMaxBytes (200 MB) a file. THE LIFECYCLE
       (run-paths-polish P1; upload-stage.js, the registry the SESSION keeps): a copy lives while the page it went into
       lives, so the form can still be submitted after the reply ends, and goes when that page navigates away or its tab
       or browser closes, after a bounded TTL (30 min, inputs still holding it emptied), when another agent takes the
       station browser, and at boot for any a crash left behind. The host's run-end release (releaseUploads) keeps a copy
       whose page is alive and drops the rest (live walk W-R7 (b): it used to drop every copy, so the person's later
       Submit failed with ERR_FILE_NOT_FOUND while the input still showed the file). Only the STATION browser outlives
       the run: a run's own browser, and the private one a COMMS run gets while the station is busy, close at the run
       end with their copies, and the receipt says so (outlivesRun below; review round 1).
       THE THREAT MODEL (owner decision, review round 6; egress-files.js header). These checks guard the browser.upload
       TOOL path and accidental leaks. A run with an unsandboxed local shell already has the user's own file and network
       reach, so a hostile same-user shell is out of scope here; its own sandbox and consent govern it. What follows
       makes a swap of the staged copy get caught and refused where it cheaply can be; it does not stop such a shell.
       CHROME READS THE FILE AT SUBMIT (review round 6 BLOCKER, scratchpad rr6-chrome-submit.js). Selection hands the
       input a PATH; the bytes are read when the form is submitted (or page script reads the File), which is a later,
       separate browser action. A copy overwritten in place, or swapped for a hard link to a secret, AFTER browser.upload
       returned was sent. So every staged copy stays registered with its proof (realpath, nlink 1, dev/ino, size and
       the sha256 of the bytes written at stage time), and before EVERY later browser action that can submit or read
       (every tool but the pure observers in OBSERVES below: click, press, type, select, navigate, back, eval, dialog,
       test_input, upload itself, ...) each live copy is re-verified with a bounded streaming re-hash. On any change the
       file input(s) holding it are emptied (clearStagedInputs by the File's own path, else clearUpload by ref), the
       copy is dropped (a submit that still reaches a stale selection finds no file and sends none) and the action is
       refused. After each action a copy whose page is gone (that tab's main document changed, or the tab or browser
       closed; a driver that cannot tell falls back to the session's navigation epoch) is dropped. The page's lifetime
       is used, not "is it still in a file input": a page may keep the File in script after emptying its input (the
       /clears fixture), and would send it at its next click.
       RESIDUAL RISK (review round 7 minor 5): the full re-check runs only before AGENT actions. A swap that lands after
       it and before Chrome or the page has finished reading the file (the whole upload: Chrome reads it for as long as
       the request body takes, and a page's own chunked uploader reads it whenever it likes), a page that submits by
       itself on a timer, and any human input to the station browser (its window, the BROWSER pane, STEP-IN, sign-in,
       a Submit the person clicks after the reply ended) are not re-hashed; the registry's sweep re-checks each copy's
       identity every 15 s, which catches a swapped or resized copy, not an in-place overwrite of the same size.
       FOLLOW-UP (not built): verify at the network boundary with CDP Fetch interception, refusing any multipart part
       whose sha256 is not a proven one. The receipt says only what is true: the file was selected, the copy's lifecycle
       as above, and that it is re-checked before each later browser action. */
    const EgressFiles = require('../../egress-files.js');
    const uploadEgress = deps.egress && typeof deps.egress.readFor === 'function' ? deps.egress
      : (canSaveShots ? EgressFiles.makeEgressReader({ fsp: shotFsp, pathMod: shotPath, workspaces: shotRoot }) : null);
    const uploadMaxBytes = Number(deps.uploadMaxBytes) > 0 ? Number(deps.uploadMaxBytes) : EgressFiles.STAGE_MAX_BYTES;
    // THE STAGED COPIES' REGISTRY is the SESSION's (upload-stage.js: a copy lives as long as its page, and the station
    // browser outlives a run). A copy: { dir, name (bounds the delete), path, size, ino, dev, nlink, sha256, shown (the
    // chat-safe name), ref, agentId, doc (the page it went into), epoch (navigation epoch then), verify(), unstage() }
    const UploadStage = require('./upload-stage.js');
    // #104: only a complete look can say "nothing happened": an ancestor frame this page cannot read leaves it partial
    const pageSilent = r => !!(r && r.pageReaction && !r.pageReaction.partial && !r.pageReaction.domChanges && !r.pageReaction.requests);
    function navEpochNow() {
      const i = session && session._internals;
      return i && typeof i.navEpoch === 'function' ? i.navEpoch() : null;
    }
    let ownStage = null;
    const usedStages = new Set();   // the registries this run's tools touched (the host's run-end release reaches only these)
    const ownCopies = new Set();    // ...and the copies this run's browser.upload put in them (the only ones its end releases)
    function stageNow() {
      let st = null;
      try { st = session.uploadStage; } catch (e) { failNote('browser.upload.stage', e); }
      if (!UploadStage.isUploadStage(st)) {
        // a session with no registry of its own (an injected rig): one for this tool set, over the session's own methods
        if (!ownStage) {
          ownStage = UploadStage.makeUploadStage({
            docAlive: doc => (typeof session.uploadDocAlive === 'function' ? session.uploadDocAlive(doc) : null),
            clearInputs: (doc, paths, opts) => (typeof session.clearStagedInputs === 'function' ? session.clearStagedInputs(doc, paths, opts) : null),
            clearByRef: ref => (typeof session.clearUpload === 'function' ? session.clearUpload(ref) : null),
            navEpoch: navEpochNow, keepMs: deps.uploadKeepMs, sweepMs: deps.uploadSweepMs, maxLive: deps.uploadMaxLive, maxLiveBytes: deps.uploadMaxLiveBytes
          });
        }
        st = ownStage;
      }
      usedStages.add(st);
      return st;
    }
    /* THE HOST'S REPLY / RUN END (index.js runOnceCore). It closes no page: a copy whose page is alive (or cannot be
       read in time) is kept, a copy whose page is gone is dropped, and a copy no page identity was read for is dropped
       after its inputs are emptied (upload-stage.js release). The run's OWN browser closes at run end, and its copies
       go with it (session.close).
       ONLY THIS RUN'S COPIES (polish review round 1, minor 2; coordinator call 2026-10-30). The station's registry is
       shared, and a run whose first browser tool is a test_*, login or need_human call binds it before any take (those
       skip waitForProfile), even when that run then browses privately. Its end used to release every copy in it,
       dropping the driving run's copy mid-reply. A run's end now releases only the copies its own browser.upload
       selected. A copy an earlier reply selected lives on for a later run of the SAME agent while its page does (the
       egress decision was made and proven when it was staged, and it is re-proved before every action); another agent
       taking the station browser drops it (upload-stage.js handTo). */
    async function releaseUploads() { for (const st of Array.from(usedStages)) await st.release(ownCopies); }
    /* DOES THIS BROWSER OUTLIVE THE RUN? The receipt promises a submit after the reply only when it does (review round 1:
       it promised one from every browser that names its page). A tool set's OWN browser (no deps.session: every
       unattended run, and a COMMS run with no station browser) closes at the run end (index.js runOnceCore
       session.close -> upload-stage.js dropAll), and so does the private one a COMMS run gets while another run drives
       the station: that view says outlivesRun false (browser-view.js). A session the caller keeps (the station view)
       outlives the run. */
    const outlivesRun = () => !!deps.session && session.outlivesRun !== false;
    // a refusal the host wrote (no page bytes): it never taints the run, and its tool line shows why (P2)
    const uploadRefusal = msg => Object.assign(new Error(msg), { hostAuthored: true });
    /* THE RECEIPT NAMES A PATH THE NEXT TOOL CAN OPEN (run-paths lane). A frame, a PDF or a download is saved on the
       private shelf and named relative to it. In a project run a relative path means the PROJECT, so fs.read of
       "shots/x.png" looked there and failed. The run's path object places the name: unchanged outside a project, the
       absolute private-workspace path inside one (path trust serves an agent's own workspace by absolute path). */
    const shelfPaths = canSaveShots ? RunPaths.makeResolver({ fsp: shotFsp, pathMod: shotPath, root: shotRoot }) : null;
    const runPathsOf = (ctx) => (shelfPaths ? RunPaths.pathsFor(ctx, shelfPaths, (ctx && ctx.agentId) || 'agent') : null);
    const placeShelf = (ctx, rel) => { const p = runPathsOf(ctx); return p ? p.placeJail(rel) : rel; };
    async function saveShot(ctx, b64) {
      if (!canSaveShots) return null;
      const aid = (ctx && ctx.agentId) || 'agent';
      const buffer = Buffer.from(String(b64 || ''), 'base64');
      if (!buffer.length) return null;
      // Content-addressed name: deterministic (no ambient clock/rng — determinism law) and idempotent,
      // so re-capturing an unchanged viewport reuses one file instead of piling up near-duplicates.
      const h = require('node:crypto').createHash('sha1').update(buffer).digest('hex').slice(0, 12);
      const rel = 'shots/shot-' + h + '.png';
      const { abs } = await shotJail.resolveInside(aid, rel);   // throws on jail escape / abs / '..'
      await shotFsp.mkdir(shotPath.dirname(abs), { recursive: true });
      await shotFsp.writeFile(abs, buffer);
      if (ctx && typeof ctx.emit === 'function') {
        const d = { id: 'shot_' + h, agentId: aid, kind: 'image', title: rel };
        if (ctx.room) d.room = ctx.room;
        ctx.emit('deliverable', d);
      }
      return { rel, abs, shown: placeShelf(ctx, rel), bytes: buffer.length, viewer: '/api/file?agent=' + encodeURIComponent(aid) + '&path=' + encodeURIComponent(rel) };
    }
    // Same jail, same content-addressing, same deliverable event as saveShot — but kind:'file' (a PDF
    // is a document the user opens, not pixels the chat inlines) and its own pdf/ shelf.
    async function savePdf(ctx, b64) {
      if (!canSaveShots) return null;
      const aid = (ctx && ctx.agentId) || 'agent';
      const buffer = Buffer.from(String(b64 || ''), 'base64');
      if (!buffer.length) return null;
      const h = require('node:crypto').createHash('sha1').update(buffer).digest('hex').slice(0, 12);
      const rel = 'pdf/page-' + h + '.pdf';
      const { abs } = await shotJail.resolveInside(aid, rel);
      await shotFsp.mkdir(shotPath.dirname(abs), { recursive: true });
      await shotFsp.writeFile(abs, buffer);
      if (ctx && typeof ctx.emit === 'function') {
        const d = { id: 'pdf_' + h, agentId: aid, kind: 'file', title: rel };
        if (ctx.room) d.room = ctx.room;
        ctx.emit('deliverable', d);
      }
      return { rel, abs, shown: placeShelf(ctx, rel), bytes: buffer.length, viewer: '/api/file?agent=' + encodeURIComponent(aid) + '&path=' + encodeURIComponent(rel) };
    }
    const navProps = { url: { type: 'string' } };
    if (allowVisible) navProps.visible = { type: 'boolean' };
    const localNavRequired = deps.requireOwnedServer === true ? ['url', 'serverId'] : ['url'];
    // browser.navigate outlives the 20s every other browser tool gets: the driver allows a page up to
    // ~30s to commit, and the tool budget must sit ABOVE that so the driver's own timeout fires first and
    // gets to run its Page.stopLoading recovery. An outer abort here would strand the stalled navigation.
    const NAV_TOOL_TIMEOUT_MS = 45000;
    /* STEP-IN hints. A wall or a sign-in form names browser.need_human ONLY when this run can actually hand the
       browser over (a handoff host is wired) — advertising a door that is not there would be the lie. The hint
       never decides for the agent: a login box in a page header is not a reason to stop a research task. */
    const canHandOff = !!(deps.handoff && typeof deps.handoff.request === 'function');
    function stepInHint(reason) {
      return canHandOff ? ' STEP-IN: you may not solve this yourself - call browser.need_human {reason:"' + reason + '"} to hand this browser to the Commander, and continue when they hand it back.' : '';
    }
    function authHint(status) {
      if (!canHandOff || !status || !status.authWall) return '';
      return ' This page shows ' + (status.authSignal || 'a sign-in field') + '. You never type the Commander\'s credentials or codes: if the task needs this account, call browser.need_human {reason:"' + status.authWall + '"} so they can do it in this same browser; otherwise carry on without signing in.';
    }
    const tools = [
      Object.assign(read('browser.navigate', 'Navigate the AGENT-CONTROLLED browser to a public http(s) URL. HEADLESS in ordinary agent runs: it never opens a window or uses the user\'s input. Private, loopback, intranet, and unsafe redirects remain refused; use browser.test_navigate for a local dev server.', { type: 'object', required: ['url'], properties: navProps },
        async a => {
          if (a && a.visible === true && !allowVisible) throw new Error('visible browser mode is disabled: this run is headless-only');
          const url = await session.navigate(a.url, ('visible' in (a || {})) ? { visible: a.visible === true } : undefined);
          const challenge = await session.challengeStatus();
          if (challenge && challenge.challenged) {
            let host = url;
            try { host = new URL(url).host; } catch (e) { failNote('browser.load-fail.host', e); }
            const http = describeResponse(session.lastResponse && session.lastResponse());
            return {
              content: 'Browser reached a human-verification wall at ' + host + http.text + '. This is not page content. If the Commander is available, use browser.attach for their own Chrome or browser.login when sign-in is required; otherwise report the wall plainly.' + stepInHint('captcha'),
              summary: 'verification wall' + http.summary
            };
          }
          let vis = true;
          try { vis = session.visible(); } catch (_) {}
          const suffix = vis
            ? ' (visible window on the user\'s screen)'
            : (session.headlessFallback && session.headlessFallback()
              ? ' (headless fallback — no visible window; no full Chrome found, only a headless-shell binary)'
              : ' (headless — not visible to the user)');
          // HONEST STATUS. Without this the agent cannot tell a 403/404 from a page that simply
          // rendered nothing, and will happily read an error page back as the answer.
          const http = describeResponse(session.lastResponse && session.lastResponse());
          const held = session.profileNote ? session.profileNote() : '';
          return { content: 'Browser navigated to ' + url + http.text + suffix + authHint(challenge) + (held ? ' ' + held : ''), summary: 'navigated' + http.summary };
        }), { timeoutMs: NAV_TOOL_TIMEOUT_MS }),
      testRead('browser.test_navigate', 'Open an agent-owned local dev URL (127.0.0.1/localhost/::1 only) in the HEADLESS CDP browser for UI/game testing. In normal runs serverId must name this agent\'s running shell background server. Physical pointer/keyboard locks are emulated inside the page, so they never reach ' + hostFacts.desktopShort + '.', { type: 'object', required: localNavRequired, properties: { url: { type: 'string' }, serverId: { type: 'string' } } },
        async (a, ctx) => {
          assertLoopbackUrl(a.url);
          if (deps.requireOwnedServer === true) {
            const owns = typeof deps.ownsLocalUrl === 'function' && await deps.ownsLocalUrl({ url: a.url, serverId: String(a.serverId || ''), agentId: ctx && ctx.agentId, runId: ctx && ctx.runId });
            if (!owns) throw new Error('local test URL is not proven to belong to this agent\'s running background server');
          }
          const url = await session.navigate(a.url, { local: true, visible: false });
          return { content: 'Local browser navigated to ' + url + ' (headless, synthetic-input isolated; physical mouse/keyboard untouched)', summary: 'local test navigated' };
        }),
      testRead('browser.test_snapshot', 'Return interactive elements and coordinates from the current browser.test_navigate page. Refs expire after the next snapshot; use the reported coordinates with browser.test_input.', { type: 'object', properties: { limit: { type: 'number' } } },
        async a => {
          const nodes = await session.testSnapshot((a && a.limit) || 80);
          return { content: nodes.length ? nodes.map(n => '[' + n.ref + '] ' + n.role + (n.text ? ' "' + n.text + '"' : '') + ' @ ' + n.x + ',' + n.y + ' ' + n.w + 'x' + n.h).join('\n') : '(no visible interactive elements)', summary: nodes.length + ' local elements' };
        }),
      testExec('browser.test_input', 'Dispatch synthetic input inside the current browser.test_navigate page through CDP/page events. Key down/up supports holds; relative mouse_move supplies movementX/Y for FPS camera tests. This never moves, clicks, confines, or types through the operating system.', {
        type: 'object', required: ['action'], properties: {
          action: { type: 'string', enum: ['key_down', 'key_up', 'key_press', 'mouse_move', 'mouse_down', 'mouse_up', 'click'] },
          key: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' }, dx: { type: 'number' }, dy: { type: 'number' }, button: { type: 'string' }
        }
      }, async a => ({ content: await session.testInput(a), summary: 'synthetic input' })),
      testRead('browser.test_state', 'Read non-mutating state from the current local test page: URL/title, synthetic-isolation status, logical pointer-lock tag, and optional element text/value/visibility/class. Arbitrary page JavaScript and navigation are not exposed.', { type: 'object', properties: { selector: { type: 'string' } } },
        async a => {
          const value = await session.testState(a && a.selector);
          return { content: JSON.stringify(value == null ? null : value), summary: 'local state' };
        }),
      read('browser.snapshot', 'Return a structured snapshot of visible interactive elements. Element refs expire after the next snapshot.', { type: 'object', properties: { limit: { type: 'number' } } },
        async a => {
          const nodes = await session.snapshot(a.limit || 80);
          // The frame marker matters to the agent: an element inside an iframe belongs to a different
          // document (a payment form, an SSO login), and its coordinates are already translated here.
          const lines = nodes.map(n => n.ref + ' [' + n.role + '] ' + (n.text || '(no text)') + ' @ ' + n.x + ',' + n.y + ' ' + n.w + 'x' + n.h + (n.frame ? ' (iframe ' + n.frame + ')' : ''));
          return { content: fenceExternal(lines.join('\n') || 'No visible interactive elements.', 'page snapshot from the controlled browser'), summary: nodes.length + ' ref(s)' + (nodes.some(n => n.frame) ? ' (incl. iframes)' : '') };
        }),
      /* browser.attach ALWAYS costs a consent prompt and can never be defaulted away. Everything else in
         this file drives a browser the station owns; this one drives the Commander's, where every account
         they have is already signed in. The consent card is the only place a human sees that difference
         before it happens, so `false` is never passed for the consent flag here. */
      exec('browser.attach', 'Attach to an explicitly prepared Chrome debugging session. Prefer browser.login for guided sign-in with a reusable StarNet profile. Advanced attachment requires --remote-debugging-port=<port> and a separate --user-data-dir; current Chrome refuses debugging its default profile. Only accounts signed into that separate profile are available. Use this when a task needs a real logged-in session that browser.login cannot supply. browser.eval stays refused while attached. browser.detach lets go without closing their browser.',
        { type: 'object', required: ['port'], properties: { port: { type: 'number' } } },
        async a => {
          const r = await session.attach(a.port);
          return {
            content: 'Attached to your running ' + r.browser + ' on port ' + r.port + '. Actions now drive YOUR browser and YOUR logged-in sessions, in a window you can watch. '
              + 'browser.eval is refused while attached. Take a browser.snapshot to see the current tab, or browser.tabs to list what is open. browser.detach releases it without closing anything.',
            summary: 'attached to your Chrome'
          };
        }),
      exec('browser.detach', 'Stop driving the Commander\'s own Chrome and go back to the station browser. Their browser keeps running and every tab stays open — this only lets go of it.', { type: 'object', properties: {} },
        async () => ({ content: await session.detach(), summary: 'detached' }), false),
      // #61: the supported recovery when the browser is wedged (navigations fail with proxy/connection errors, a new
      // browser "exited before CDP ownership", the profile is locked). An agent never needs a shell kill for this.
      exec('browser.reset', 'Recover a stuck station browser: closes the browser this run started (and its network proxy), ends any ORPHANED StarNet browser left running on the station profile by an earlier StarNet process, and clears that profile\'s stale locks. Use it when pages fail with proxy or connection errors, or a new browser exits before it can be controlled. Never touches the Commander\'s own Chrome. Saved sign-ins are kept. The next browser call starts fresh.', { type: 'object', properties: {} },
        async () => {
          if (typeof session.reset !== 'function') return { content: 'browser.reset is not available for this browser.', summary: 'reset unavailable' };
          const r = await session.reset();
          if (r.attached) return { content: 'This run is attached to the Commander\'s own Chrome, which StarNet never closes. Use browser.detach to let go of it.', summary: 'attached: not reset' };
          const parts = [r.closedOwn ? 'Closed this run\'s browser and its network proxy.' : (r.closeError ? 'Could not close this run\'s browser: ' + r.closeError + '.' : 'This run had no browser open.')];
          parts.push(r.sweep ? 'Station profile: ' + Orphans.describeSweep(r.sweep) + '.' : 'No station profile sweep was available here.');
          const clean = !r.closeError && (!r.sweep || r.sweep.ok);
          parts.push(clean ? 'The next browser call starts a fresh browser.' : 'The browser may still be stuck: the Commander can use Settings > BROWSER > RESET STATION BROWSER, or restart StarNet.');
          return { content: parts.join(' '), summary: clean ? 'browser reset' : 'browser reset incomplete' };
        }, false),
      read('browser.find', 'Find visible elements in the current viewport by text and/or role, and get refs you can click or type into. Prefer it over browser.snapshot on a busy viewport: snapshot lists the first 80 interactive elements; this scans up to 200 and returns only matches. It does not scan below the fold or inside closed menus (scroll or open the menu and retry). Refs from earlier snapshots expire, as after any snapshot.',
        { type: 'object', properties: { text: { type: 'string' }, role: { type: 'string' }, limit: { type: 'number' } } },
        async a => {
          const r = await session.find({ text: a.text, role: a.role }, a.limit);
          const what = [a.text ? 'text containing ' + JSON.stringify(a.text) : '', a.role ? 'role ' + JSON.stringify(a.role) : ''].filter(Boolean).join(' and ');
          if (!r.hits.length) {
            /* Snapshot intentionally filters to visible, actionable geometry. Even an uncapped scan therefore
               proves absence only in the current viewport — never below the fold or inside a closed menu. */
            return {
              content: 'No visible element matches ' + what + ' in the current viewport. Scanned ' + r.scanned + ' visible interactive element(s)'
                + (r.capped ? ' and reached the 200-element scan cap.' : '.')
                + ' The target may be off-screen, inside a closed menu, not loaded yet, or rendered without discoverable interaction semantics. Use browser.get_text or browser.vision to distinguish these; scroll or open the menu and try again, or use browser.wait when content is loading. Do not repeat unchanged searches or screenshots. browser.click requires a discovered ref; browser.test_input is only for owned local test pages, not a coordinate-click fallback for this website. If a fresh read and targeted recovery still cannot expose the target, report the limitation and current page instead of looping.',
              summary: 'no match'
            };
          }
          const lines = r.hits.map(n => n.ref + ' [' + n.role + '] ' + (n.text || '(no text)') + ' @ ' + n.x + ',' + n.y + ' ' + n.w + 'x' + n.h + (n.frame ? ' (iframe ' + n.frame + ')' : ''));
          // Same fence as browser.snapshot: this is PAGE-authored text, and a page can write anything it likes.
          return { content: fenceExternal(lines.join('\n'), 'matching elements from the controlled browser'), summary: r.hits.length + ' match(es) of ' + r.scanned + ' scanned' };
        }),
      /* browser.wait is READ scope and needs no consent: it changes nothing, it only looks. Its whole
         purpose is to replace the guessed sleep, which is the single biggest source of flaky agent
         browsing — and a tool the agent must pay a consent prompt for is a tool it will skip. */
      read('browser.wait', 'Wait until something is true on the page instead of guessing a delay: an element matching a CSS selector becomes visible, some text appears, or the URL contains a string. gone:true waits for it to DISAPPEAR (a spinner, a "Saving..." banner). Every other browser action already waits for the page to settle; use this for a specific thing, like search results loading or a redirect landing. It reports honestly whether the condition became true.',
        { type: 'object', properties: { selector: { type: 'string' }, text: { type: 'string' }, urlContains: { type: 'string' }, gone: { type: 'boolean' }, timeoutMs: { type: 'number' } } },
        async a => {
          const r = await session.wait({ selector: a.selector, text: a.text, urlContains: a.urlContains, gone: a.gone === true }, a.timeoutMs);
          const what = a.selector ? 'selector ' + JSON.stringify(a.selector)
            : a.text ? 'text ' + JSON.stringify(a.text) : 'url containing ' + JSON.stringify(a.urlContains || '');
          if (r && r.ok === false) return { content: 'The wait condition could not be evaluated: ' + (r.error || 'unknown') + '. Check the selector.', summary: 'wait error' };
          if (r && r.hit) {
            return { content: 'Condition met: ' + what + ' ' + (a.gone === true ? 'is gone' : 'is present') + ' after ~' + r.ms + 'ms. Take a fresh browser.snapshot to act on the page.', summary: 'condition met' };
          }
          /* A TIMEOUT IS NOT AN ERROR AND MUST NOT READ LIKE SUCCESS. The agent has to be able to branch on
             it — "the results never loaded" is a finding, and the honest wording is what stops it from
             proceeding as though the element were there. */
          return { content: 'TIMED OUT after ' + (r && r.ms) + 'ms: ' + what + ' never ' + (a.gone === true ? 'went away' : 'appeared') + '. The page may have failed, or the condition may be wrong — browser.get_text and browser.network will say which.', summary: 'timed out' };
        }),
      exec('browser.click', 'Click a visible element by ref from the latest browser.snapshot. If the click downloads a file, the result waits for Chromium and verifies the saved file under downloads/; pass that exact path to fs.read (Word .docx files are extracted automatically).', { type: 'object', required: ['ref'], properties: { ref: { type: 'string' } } },
        async (a, ctx) => {
          const runPaths = runPathsOf(ctx);
          // the host-verified absolute path of a completed download (downloadClickReceipt names it through place): the run's
          // artifact ledger carries it, so a hand-off delivers the downloaded file (crew hand-off lane, 2026-11-30)
          const placed = [];
          const content = await session.click(a.ref, runPaths ? { place: abs => { placed.push(String(abs)); return runPaths.place(abs); } } : undefined);
          // the new-tab note names browser.tab_select / browser.tabs, which are deferred: the hint must make them callable
          if (/opened a NEW tab/.test(content)) return { content, summary: 'clicked, opened a new tab', control: { revealTools: ['browser.tab_select', 'browser.tabs'] } };
          const done = /Download completed/.test(content);
          return { content, summary: done ? 'download completed' : 'clicked', produced: done && placed.length ? [{ kind: 'file', path: placed[0] }] : undefined };
        }),
      exec('browser.type', 'Click/focus an element by ref from the latest browser.snapshot, then type text into it; clear:true empties the field first.', { type: 'object', required: ['ref', 'text'], properties: { ref: { type: 'string' }, text: { type: 'string' }, clear: { type: 'boolean' } } },
        async a => {
          const content = await session.type(a.ref, a.text, a.clear === true ? { clear: true } : undefined);
          return { content, summary: /^not typed/.test(content) ? 'not typed' : 'typed' };
        }),
      exec('browser.scroll', 'Scroll the page by x/y CSS pixels.', { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } } },
        async a => ({ content: await session.scroll(a.x || 0, a.y || 0), summary: 'scrolled' }), false),
      exec('browser.hover', 'Move the pointer over an element by ref from the latest browser.snapshot. Menus, tooltips and disclosure widgets only render their real targets on hover — take a fresh snapshot afterwards to see what appeared.', { type: 'object', required: ['ref'], properties: { ref: { type: 'string' } } },
        async a => ({ content: await session.hover(a.ref), summary: 'hovered' }), false),
      exec('browser.select', 'Choose an option in a <select> dropdown by ref. Pass the option value OR its visible label. A native dropdown cannot be driven by clicking — its popup is browser chrome, not part of the page.', { type: 'object', required: ['ref', 'value'], properties: { ref: { type: 'string' }, value: { type: 'string' } } },
        async a => {
          const r = await session.select(a.ref, a.value);
          if (r && r.ok) return { content: 'Selected "' + (r.label || r.value) + '".', summary: 'selected' };
          const opts = r && r.options && r.options.length ? ' Available values: ' + r.options.join(', ') : '';
          return { content: 'Could not select: ' + ((r && r.reason) || 'unknown') + '.' + opts, summary: 'not selected' };
        }),
      exec('browser.drag', 'Drag one element onto another (both refs from the latest browser.snapshot). Sends the intermediate move events HTML5 drag-and-drop listeners require.', { type: 'object', required: ['from', 'to'], properties: { from: { type: 'string' }, to: { type: 'string' } } },
        async a => ({ content: await session.drag(a.from, a.to), summary: 'dragged' })),
      exec('browser.viewport', 'Resize the page viewport, e.g. to check a mobile layout (375x812) or a wide desktop one. Element refs from earlier snapshots stop being valid — take a fresh browser.snapshot after resizing.', { type: 'object', required: ['width', 'height'], properties: { width: { type: 'number' }, height: { type: 'number' }, mobile: { type: 'boolean' }, scale: { type: 'number' } } },
        async a => ({ content: 'Viewport is now ' + await session.viewport(a.width, a.height, { mobile: a.mobile === true, scale: a.scale }) + ' — take a fresh browser.snapshot.', summary: 'viewport' }), false),
      exec('browser.forward', 'Go forward in browser history (the counterpart of browser.back).', { type: 'object', properties: {} },
        async () => ({ content: 'Browser moved forward to ' + await session.forward(), summary: 'forward' }), false),
      read('browser.tabs', 'List the browser tabs. A popup the page opens (window.open: a checkout, an SSO sign-in, a PDF viewer) becomes a NEW tab — it is listed here, browser.click says when one opened, and browser.tab_select switches to it. A link with target="_blank" opens in the current tab. Tab 0 is the one you started in.', { type: 'object', properties: {} },
        async () => {
          const list = await session.tabs();
          // FENCED: a tab TITLE is `document.title` — fully attacker-controlled, and a popup a hostile page
          // opened can name itself anything. The URL is page-chosen too. This reads like host bookkeeping but
          // it is page content, which is exactly why it needs the marker.
          return {
            content: fenceExternal(list.map(t => '[' + t.index + ']' + (t.active ? ' *' : '  ') + ' ' + (t.title || '(untitled)') + ' — ' + t.url).join('\n'), 'browser tab titles and URLs, authored by the pages themselves'),
            summary: list.length + ' tab(s)'
          };
        }),
      exec('browser.tab_select', 'Switch to a tab by index from browser.tabs. Every later action applies to THAT tab, and element refs from the previous tab stop being valid — take a fresh browser.snapshot.', { type: 'object', required: ['index'], properties: { index: { type: 'number' } } },
        async a => ({ content: 'Now on tab ' + a.index + ': ' + await session.selectTab(a.index) + ' — take a fresh browser.snapshot.', summary: 'tab ' + a.index }), false),
      exec('browser.tab_close', 'Close a tab by index from browser.tabs. Tab 0 cannot be closed.', { type: 'object', required: ['index'], properties: { index: { type: 'number' } } },
        async a => ({ content: await session.closeTab(a.index), summary: 'tab closed' })),
      exec('browser.upload', 'Select files in a page file input and read back the selection. A relative path resolves in this run\'s project, otherwise its private workspace; only a file inside one of those two can be uploaded. "ref" is the file input, its associated label, or the page\'s upload button from the latest browser.snapshot (a control named as an upload control is clicked once to find the input it opens, with no chooser shown; a submit button, a link, or any other control is never clicked, and the only file input near it is used instead). This may trigger the website\'s upload handler, but the receipt proves selection only: inspect its thumbnail/status or network response before claiming the website received the file.', { type: 'object', required: ['ref', 'paths'], properties: { ref: { type: 'string' }, paths: { type: 'array', items: { type: 'string' } } } },
        async (a, ctx) => {
          if (!uploadEgress) throw uploadRefusal('browser.upload needs a workspace; this run has none');
          const aid = (ctx && ctx.agentId) || 'agent';
          const rels = Array.isArray(a.paths) ? a.paths : [a.paths];
          if (!rels.length || rels.some(p => typeof p !== 'string' || !p.trim())) throw uploadRefusal('browser.upload needs at least one non-empty file path');
          const shelf = runPathsOf(ctx) || (ctx && RunPaths.isRunPaths(ctx.paths) ? ctx.paths : null);
          if (!shelf || !shelf.jail) throw uploadRefusal('browser.upload needs a workspace; this run has none');
          const P = shotPath || require('node:path');
          // the staged copy lives in a STATION-OWNED root OUTSIDE this agent's jail (review round 5), under a per-agent
          // subfolder — never <jail>/.upload-staging, a folder a same-run process could find and swap
          const stageDir = typeof uploadEgress.stageDirFor === 'function' ? uploadEgress.stageDirFor(aid) : null;
          if (!stageDir) throw uploadRefusal('browser.upload needs a workspace; this run has none');
          const stage = stageNow();
          // STRICTLY BOUNDED (Codex A3-CAP-01): a selection over the registry's bound (32 files, 1 GB) is refused whole,
          // before a byte is staged when the count says so, else as soon as the staged bytes pass it
          const maxLive = Number(stage.maxLive) > 0 ? Number(stage.maxLive) : Infinity, maxLiveBytes = Number(stage.maxLiveBytes) > 0 ? Number(stage.maxLiveBytes) : Infinity;
          const overBound = typeof stage.boundRefusal === 'function' ? stage.boundRefusal : () => 'too many files at once; nothing was selected or uploaded';
          if (rels.length > maxLive) throw uploadRefusal('browser.upload: ' + overBound(rels.length, 0));
          const abs = [], expected = [], staged = [];
          let stagedBytes = 0;
          try {
            for (const rel of rels) {
              // proven by the egress reader through THIS run's path object, then copied through its verified handle into
              // the station staging root: the browser is handed the staged copy (never the name as written, never a path
              // a later swap can redirect), and its proof (dev/ino, size, sha256 of the bytes written) rides with it so
              // it is re-proven around the hand-off and before every later browser action (review round 6)
              const got = await uploadEgress.readFor(aid, rel, ctx, RunPaths.rootOf(ctx), { stage: { dir: stageDir, maxBytes: uploadMaxBytes }, allowEmpty: true });
              if (!got || !got.ok) throw uploadRefusal('browser.upload: ' + ((got && got.error) || 'that file cannot be uploaded'));
              if (!got.staged) throw uploadRefusal('browser.upload: that file could not be staged for the browser');
              const name = P.basename(got.abs);
              const c = { dir: got.staged, name, path: got.abs, size: got.size, ino: got.ino, dev: got.dev, nlink: got.nlink, sha256: got.sha256,
                shown: got.shown || name, ref: a.ref, agentId: aid, doc: null, epoch: null };
              // the full proof (bytes re-hashed), or with { quick } the copy's identity only (the registry's sweep)
              c.verify = o => uploadEgress.verifyStaged(c.path, o && o.quick ? { size: c.size, ino: c.ino, dev: c.dev } : c);
              c.unstage = () => uploadEgress.unstage(c.dir, c.name);
              staged.push(c);
              abs.push(got.abs); expected.push({ name, size: got.size });
              stagedBytes += Number(got.size) || 0;
              if (stagedBytes > maxLiveBytes) throw uploadRefusal('browser.upload: ' + overBound(rels.length, stagedBytes));
            }
            await stage.add(staged);   // registered BEFORE the hand-off, so a concurrent action re-proves them too
          } catch (e) {   // a refused selection leaves no copy behind (add registers none of a selection it refuses)
            const held = new Set(stage.copies());
            for (const c of staged) { try { if (held.has(c)) await stage.drop([c]); else await c.unstage(); } catch (e2) { failNote('browser.upload.unstage', e2); } }
            if (e && e.code === 'EUPLOADBOUND') throw uploadRefusal('browser.upload: ' + e.message);
            throw e;
          }
          for (const c of staged) ownCopies.add(c);   // this run's own: its end releases them (releaseUploads)
          // RE-PROVE EACH STAGED COPY IS UNCHANGED immediately before the hand-off: a same-run process that found the
          // staging root and swapped a copy (a hard link, a junction, an in-place overwrite) since staging is caught here.
          // Nothing was handed yet, so no input can hold these copies: they are dropped and no input is touched (review
          // round 7 minor 2: emptying "the input at the ref" here destroyed an earlier, valid selection).
          for (const c of staged) {
            const v = await c.verify();
            if (!v.ok) {
              await stage.drop(staged);
              throw uploadRefusal('browser.upload: the file to upload changed before it was selected (' + v.error + '); nothing was selected or uploaded. Select it again; if it keeps changing, something on this computer is rewriting it');
            }
          }
          /* AN EARLIER SELECTION, BEFORE A CLICK: the gate re-proved every live copy when this tool started, but staging above
             can take a while on a big file, and the hand-off may now click a control on the page holding an earlier copy.
             This is a browser action like any other, so those copies are re-proved once more right before it. */
          if (stage.copies().some(c => !staged.includes(c))) {
            try { await stage.recheck('browser.upload', aid); }
            catch (e) { await stage.drop(staged.filter(c => stage.copies().includes(c))); throw e; }
          }
          const epoch = navEpochNow();
          for (const c of staged) c.epoch = epoch;
          let receipt;
          try { receipt = await session.upload(a.ref, abs, expected); }
          catch (e) {
            /* A FAILED HAND-OFF NEVER KEEPS ITS COPIES (review round 7 minor 1). Before the files reached the input (no
               associated input, an ambiguous or disabled one, a one-file input) nothing can hold them, and they are
               dropped. After (e.handed; or the page went away during the readback, e.effectUnknown: a form that submits
               on change had sent them by the time its new page committed) every input of that page holding them is
               emptied by the File's own path, then they are dropped. Every drop re-proves the folder before each unlink. */
            stage.settle(staged, e && e.uploadDoc && typeof e.uploadDoc === 'object' ? e.uploadDoc : null);
            if (e && (e.handed || e.effectUnknown)) await stage.cancel(staged);
            else await stage.drop(staged);
            throw e;
          }
          // the page the copies went into (CDP driver: its main document), so they live while it does (upload-stage.js)
          stage.settle(staged, receipt && receipt.doc && typeof receipt.doc === 'object' ? receipt.doc : null);
          // ...and again right after the hand-off returns. This does NOT cover the read: the browser reads the file at
          // submit, a later action, and the gate before every such action (the registry's recheck) re-proves it then.
          // The inputs holding a changed copy are emptied by the File's own path (review round 7 minor 2), never by ref.
          for (const c of staged) {
            const v = await c.verify();
            if (!v.ok) {
              const r = await stage.cancel(staged);
              throw uploadRefusal('browser.upload: the file to upload changed after it was selected (' + v.error + '); '
                + (r.emptied ? 'the selection was cancelled (its file input was emptied) and nothing was uploaded. Select it again'
                  : 'nothing was uploaded, but its file input could not be emptied: do not submit that form until the file is selected again'));
            }
          }
          if (!receipt || receipt.status !== 'selected' || !Array.isArray(receipt.files)
            || receipt.files.length !== expected.length || receipt.files.some((f, i) => f.name !== expected[i].name || f.size !== expected[i].size)) {
            const r = await stage.cancel(staged);   // m1: an unproven selection keeps no copy
            throw uploadRefusal('browser.upload did not return verified file-selection evidence' + (r.emptied ? '' : ' (and its file input could not be emptied: do not submit that form)') + '; inspect the page before retrying');
          }
          const readback = Object.assign({}, receipt);
          delete readback.doc;   // host bookkeeping (a CDP session and loader id), not the page's readback
          /* HONEST: selected, the copy's lifecycle exactly as the registry runs it (upload-stage.js), and re-checked before
             each later browser action. Never "verified" bytes that can still change. */
          const keep = Math.max(1, Math.round(stage.keepMs / 60000)) + ' min';
          const life = !staged[0].doc
            ? 'This browser cannot name the page, so StarNet keeps that copy only until this reply ends (an input still holding it is then emptied) and re-checks it before each later browser action: submit the form in this reply, or select the file again later. '
            : outlivesRun()
              ? 'StarNet keeps that copy while this page stays open, at most ' + keep + ', so the form can still be submitted after this reply (by you later, or by the person), and re-checks it before each later browser action. '
                + 'When the page navigates away, its tab or the browser closes, another agent takes this browser, or ' + keep + ' pass, the copy is dropped and an input still holding it is emptied. '
              // its browser closes at the run end (upload-stage.js dropAll), and the copy with it: no later submit is promised
              : 'This run browses in its own browser, which closes when this reply ends: StarNet keeps that copy until then (at most ' + keep + ') and re-checks it before each later browser action, so submit the form in this reply; after it, that page and its file are gone. '
                + 'If the page navigates away or its tab closes first, the copy is dropped and an input still holding it is emptied. ';
          return { content: 'File selected for upload: the input was handed a checked copy of it. ' + life
            + (receipt.retained ? 'The input holds the requested ' + (receipt.files.length > 1 ? 'files' : 'file') + ' now. ' : 'The input was cleared, replaced, or no longer retains the selection after a file-selection event. ')
            // #104: how the input was found, and what the page did: never acceptance, but a silent page must not read as a working one
            + (/^position/.test(String(receipt.resolvedBy || '')) ? 'This input was found by position, not because the page opened it, so the page may not be listening on it. ' : '')
            + (receipt.clicked ? 'This control was clicked to look for the page\'s own file chooser. ' : '')
            + (pageSilent(receipt)
              ? 'THE PAGE DID NOT REACT: no page change and no network request appeared during the wait. A plain form that sends on submit looks like this too, but a photo tile or drop zone has probably ignored the selection: check with a screenshot and do not report the file as attached until you see it. ' : '')
            + fenceExternal(JSON.stringify(readback), 'file input readback from the controlled browser')
            + '\nRemote upload/server acceptance is not verified. Inspect the page\'s thumbnail/status or network response before reporting upload success. Submit the form only when the task requires it.',
            summary: 'selected ' + receipt.files.length + ' file(s)' + (pageSilent(receipt) ? '; the page did not react' : '') };
        }),
      exec('browser.back', 'Go back in browser history.', { type: 'object', properties: {} },
        async () => ({ content: 'Browser went back to ' + await session.back(), summary: 'back' }), false),
      exec('browser.press', 'Press a keyboard key in the browser.', { type: 'object', required: ['key'], properties: { key: { type: 'string' } } },
        async a => {
          const content = await session.press(a.key);
          return { content, summary: /^not pressed/.test(String(content)) ? 'not pressed' : 'pressed' };
        }),
      read('browser.console', 'Read recent browser console warnings/errors/logs.', { type: 'object', properties: { limit: { type: 'number' } } },
        async a => {
          const rows = await session.consoleLog(a.limit || 40);
          return { content: fenceExternal(rows.map(r => '[' + r.type + '] ' + r.text).join('\n') || 'No console messages.', 'browser console output from the page'), summary: rows.length + ' console row(s)' };
        }),
      read('browser.inspect', 'Inspect one element by ref from the latest browser.snapshot: computed styles, every attribute, data-* values, aria/role, disabled/checked state, its box, and any shadow-DOM controls inside it. Use this when a page LOOKS wrong or a control will not respond - it answers "why" without running page script.', { type: 'object', required: ['ref'], properties: { ref: { type: 'string' } } },
        async a => {
          const r = await session.inspect(a.ref);
          if (!r || r.ok !== true) return { content: 'Could not inspect: ' + ((r && r.reason) || 'unknown'), summary: 'not inspected' };
          const lines = ['<' + r.tag + '>' + (r.role ? ' role=' + r.role : '') + (r.disabled ? ' DISABLED' : '') + (r.checked === true ? ' CHECKED' : ''),
            'text: ' + (r.text || '(none)'),
            'box: ' + r.box.x + ',' + r.box.y + ' ' + r.box.w + 'x' + r.box.h,
            'styles: ' + Object.keys(r.styles).map(k => k + '=' + r.styles[k]).join('; '),
            'attrs: ' + (Object.keys(r.attrs).length ? Object.keys(r.attrs).map(k => k + '=' + r.attrs[k]).join('; ') : '(none)')];
          if (Object.keys(r.data || {}).length) lines.push('data-*: ' + Object.keys(r.data).map(k => k + '=' + r.data[k]).join('; '));
          if (r.shadow) lines.push('shadow DOM controls: ' + (r.shadow.length ? r.shadow.map(x => x.tag + (x.type ? '[' + x.type + ']' : '') + ' "' + x.text + '"').join(', ') : '(none)'));
          return { content: lines.join('\n'), summary: 'inspected ' + r.tag };
        }),
      exec('browser.eval', 'Run a JavaScript expression in the CURRENT page and get its value back as JSON. Refused while the browser is using your signed-in station profile, because page script there could read the cookies and storage of accounts you are logged into - browser.inspect and browser.get_text work everywhere and cover most of what this is for.', { type: 'object', required: ['expression'], properties: { expression: { type: 'string' } } },
        async a => {
          const r = await session.evalPublic(a.expression);
          if (r && r.ok === false) return { content: 'The expression threw: ' + r.error, summary: 'eval threw' };
          const v = r && r.value;
          return { content: typeof v === 'string' ? v : JSON.stringify(v), summary: 'eval' };
        }),
      read('browser.network', 'List observed requests from the current page. filter matches the URL; failedOnly shows errors. deriveReadClient returns runnable Node.js GET client templates for observed successful Fetch/XHR requests, without capturing credentials or executing traffic. Use this to learn a repeated read-only website lookup; verify the client against the browser before saving it as a skill.', { type: 'object', properties: { limit: { type: 'number' }, filter: { type: 'string' }, failedOnly: { type: 'boolean' }, deriveReadClient: { type: 'boolean' } } },
        async a => {
          let rows = session.networkLog(a.limit || 60);
          if (a.filter) { const f = String(a.filter).toLowerCase(); rows = rows.filter(r => String(r.url).toLowerCase().indexOf(f) >= 0); }
          if (a.failedOnly === true) rows = rows.filter(r => r.failure || (r.status && (r.status < 200 || r.status >= 300)));
          if (a.deriveReadClient === true) {
            const derived = deriveReadClient(rows);
            return { content: fenceExternal(JSON.stringify(derived, null, 2), 'observed website request templates; unverified external data'), summary: derived.candidates.length + ' read-only client candidate(s), unverified' };
          }
          if (!rows.length) return { content: 'No matching network requests were recorded for this page.', summary: '0 requests' };
          const line = r => (r.method || 'GET') + ' ' + (r.status ? r.status : (r.failure ? 'FAILED' : 'pending')) +
            ' ' + clamp(r.url, 200) + (r.type ? ' [' + r.type + ']' : '') +
            (r.bytes ? ' ' + r.bytes + 'B' : '') + (r.failure ? ' — ' + r.failure : '');
          const bad = rows.filter(r => r.failure || (r.status && (r.status < 200 || r.status >= 300))).length;
          // FENCED: every row is derived from what the PAGE chose to request — URLs and transport failure
          // strings are attacker-shaped, and a long crafted URL is a fine place to hide a directive.
          return { content: fenceExternal(rows.map(line).join('\n'), 'network request log from the controlled browser, driven by the page'), summary: rows.length + ' request(s)' + (bad ? ', ' + bad + ' failed' : '') };
        }),
      exec('browser.dialog', 'Accept or dismiss the current JavaScript dialog.', { type: 'object', properties: { action: { type: 'string' }, promptText: { type: 'string' } } },
        async a => {
          const d = await session.dialog(a.action || 'accept', a.promptText || '');
          return { content: 'Dialog ' + (d.type || 'none') + ': ' + fenceExternal(d.message || '', 'javascript dialog text from the page'), summary: 'dialog' };
        }),
      read('browser.get_text', 'Return visible page text, optionally scoped by CSS selector. A detected verification wall is reported as a wall, never returned as page content.', { type: 'object', properties: { selector: { type: 'string' } } },
        async a => {
          const challenge = await session.challengeStatus();
          if (challenge && challenge.challenged) {
            return {
              content: 'The current page is a human-verification wall, not readable page content. Use browser.attach for the Commander\'s own Chrome or browser.login when sign-in is required; otherwise report the wall plainly.' + stepInHint('captcha'),
              summary: 'verification wall'
            };
          }
          return { content: fenceExternal(clamp(await session.getText(a.selector || ''), MAX_TEXT), 'page text from the controlled browser'), summary: 'text' };
        }),
      // ATTENDED LOGIN: requiresConsent stays false because the flow runs its OWN two-phase live consent
      // (open-window ask + done-wait) — the generic broker card would double-prompt. timeoutMs must outlive
      // both consent waits (each fail-closes on its own CONSENT timer + rendered-ack extension), so the only
      // job of this bound is to stop a wedged flow from pinning the run forever.
      {
        name: 'browser.login', capability: 'web', impact: 'synthetic-browser', scope: 'execute', requiresConsent: false, timeoutMs: 60 * 60 * 1000,
        description: 'Ask the Commander to open a VISIBLE browser window and log in to a site THEMSELVES (their password is typed into real Chrome — it never passes through you; never ask for credentials in chat). Blocks until they finish, then returns to headless mode. Verify the signed-in account on the page after Done; confirmation alone does not prove authentication. Cookies persist in the station browser profile, so future runs stay signed in. Use only when a site genuinely requires login; works only in a watched COMMS session.',
        schema: { type: 'object', required: ['url'], properties: { url: { type: 'string' } } },
        run: async (a, ctx) => {
          const r = await session.login(a.url, ctx && ctx.signal);
          if (r.status === 'declined') return { content: 'Commander declined to open a login window for ' + r.host + '. Continue without authentication and say what is blocked.', summary: 'login declined' };
          if (r.status === 'unconfirmed') return { content: 'Login window for ' + r.host + ' closed without a Done confirmation. Any cookies the site set were saved to the station profile; verify with browser.navigate whether you are signed in before relying on it.', summary: 'login unconfirmed' };
          return { content: 'Commander finished logging in at ' + r.host + (r.station ? '. You are on the same page in the same shared browser, signed in on its saved profile.' : '. The browser is back in headless research mode.') + ' Done is a human confirmation, not authentication proof: use browser.navigate to verify the account and access before continuing.', summary: 'login done' };
        }
      },
      /* STEP-IN (2026-09-29): the agent hands its OWN live browser to the Commander and waits. Scope 'read' is the
         truth about the agent's effect — it pauses; it changes nothing itself — and it keeps a stuck agent from
         needing a settled Task Brief just to ask for help. The wait is the handoff host's (own id, 30 minutes,
         restarted when the Commander takes the wheel), never the consent channel's auto-deny. The tool budget sits
         above the longest legal handoff (30 min waiting + 30 min held) so the host, not a tool timeout, ends it. */
      {
        name: 'browser.need_human', capability: 'web', impact: 'synthetic-browser', scope: 'read', requiresConsent: false, timeoutMs: 61 * 60 * 1000,
        // Kept short on purpose: every word here is sent on every turn (test/payload.budget.test.js). The rest of the
        // contract — open the page first, the 30-minute wait — is in the tool's own replies.
        description: 'A page needs a human (sign-in, 2FA, CAPTCHA, payment): hand THIS browser to the Commander; continue when they hand it back. Never type their credentials or solve CAPTCHAs.',
        schema: { type: 'object', required: ['reason', 'note'], properties: {
          reason: { type: 'string', enum: HandoffReasons },
          note: { type: 'string' }
        } },
        run: async (a, ctx) => {
          const host = deps.handoff;
          if (!host || typeof host.request !== 'function') {
            return { content: 'STEP-IN is not available in this run, so the Commander cannot take this browser. Report plainly what the page needs from them (sign-in, verification) and what you could not do.', summary: 'no handoff host' };
          }
          const surface = session.handoffSurface();
          const at = await surface.pageInfo();
          if (!at.url || /^about:/i.test(at.url)) throw new Error('no page is open to hand over - navigate to the page that needs the Commander first');
          const handle = host.request({ reason: a && a.reason, note: a && a.note, url: at.url, title: at.title, remembered: surface.remembered, surface, signal: ctx && ctx.signal });
          session.freeze(handle.id);
          let outcome;
          try { outcome = await handle.done; }
          finally { session.thaw(); }
          if (outcome.state === 'returned') {
            let now = { url: '', title: '' };
            try { now = await surface.pageInfo(); } catch (e) { failNote('browser.handoff-page-info', e); }
            const kept = surface.remembered
              ? ' Their sign-in is kept in the station browser profile, so later runs start signed in.'
              : ' This run uses a temporary browser profile, so the sign-in lasts only for this run.';
            return {
              content: 'The Commander finished and handed the browser back (handoff ' + outcome.id + '). It is now at ' + (now.url || 'an unknown page') + '.'
                + (now.title ? ' ' + fenceExternal('Page title: ' + now.title, 'page title from the controlled browser') : '')
                + ' Every element ref from before the handoff is gone: take a fresh browser.snapshot (browser.test_snapshot on a local test page) before acting. Handing back is a human confirmation, not proof of authentication - check the page shows the signed-in account.' + kept,
              summary: 'handed back'
            };
          }
          if (outcome.state === 'cancelled') {
            return { content: 'The Commander could not complete this step (they pressed CAN\'T DO IT on handoff ' + outcome.id + '). Do not retry the same wall. Take another route, or report exactly what is blocked.', summary: 'human could not' };
          }
          if (outcome.state === 'expired') {
            return { content: 'Nobody took the browser within 30 minutes, so handoff ' + outcome.id + ' expired. Do not try to get around the wall. Report plainly that the page needs the Commander and what you could not finish.', summary: 'handoff expired' };
          }
          return { content: 'The run was stopped while waiting on handoff ' + outcome.id + '.', summary: 'handoff ' + outcome.state };
        }
      },
      read('browser.vision', 'Capture the current viewport and answer a question about what is on screen (vision rides the session\'s own model when no dedicated vision key exists — never ask the user for an API key). If no vision route is available this returns a clear "unavailable" result — it never fabricates a description.', { type: 'object', properties: { question: { type: 'string' } } },
        async (a, ctx) => {
          const r = await session.vision(a.question || '');
          // Save the analyzed frame either way: on success so the user can check the model's reading
          // against the actual pixels, and on failure so the capture is not simply thrown away.
          let shot = null;
          try { shot = await saveShot(ctx, r && r.image); } catch (_) { shot = null; }
          const saved = shot ? '\n\nScreenshot saved to ' + shot.shown + '\nView: ' + shot.viewer : '';
          if (r && r.ok) {
            // the vision answer DESCRIBES attacker-controlled pixels, so it inherits the page's trust level.
            // `saved` stays OUTSIDE the fence: it is host-authored provenance about where we wrote the
            // screenshot, not page content, and burying it inside would tell the model to distrust our own note.
            // The analyzed frame rides back WITH its description: the description is a second model's reading
            // of the pixels, and the run's own model should be able to check it against them.
            return { content: fenceExternal(r.answer || '(vision model returned no text)', 'vision description of the page on screen') + saved, summary: 'vision', images: (r.image ? [{ mime: 'image/png', data: String(r.image) }] : null),
              produced: shot ? [{ kind: 'image', path: shot.abs, bytes: shot.bytes }] : undefined };
          }
          const reason = (r && r.reason) || 'vision model is not configured';
          return { content: 'browser.vision unavailable: ' + reason + ' (captured ' + ((r && r.bytes) || 0) + ' bytes but did not analyze them).' + saved, summary: 'vision unavailable' };
        }),
      read('browser.screenshot', 'Capture the current viewport as a PNG, save it into your workspace, and show it to the user. Use this to prove what a page actually looked like, or to keep a frame you want to refer back to. Returns the saved path; browser.vision is the tool that ANSWERS QUESTIONS about a page.', { type: 'object', properties: {} },
        async (a, ctx) => {
          const data = await session.screenshot();
          if (!data) return { content: 'Screenshot unavailable: this browser driver captured no image.', summary: 'no image' };
          const shot = await saveShot(ctx, data);
          if (!shot) {
            const bytes = Math.round(String(data).length * 3 / 4);
            return { content: 'Captured ' + bytes + ' bytes but this run has no workspace to save into, so the image was discarded.', summary: 'not saved' };
          }
          return {
            content: 'Screenshot saved to ' + shot.shown + ' (' + (shot.bytes / 1024).toFixed(0) + ' KB).\nView: ' + shot.viewer,
            summary: 'shot → ' + shot.rel,
            produced: [{ kind: 'image', path: shot.abs, bytes: shot.bytes }],   // the run's artifact ledger carries it (a hand-off delivers it)
            // THE PIXELS THEMSELVES. Until this rode along, "screenshot" meant the model got a FILE PATH and
            // never saw the screen — it could prove a page to the Commander and remained blind to it itself.
            // The loop fences and attaches these (see loop.js SCREENSHOTS AS PIXELS); a text-only model simply
            // never has the field turned on.
            images: [{ mime: 'image/png', data: String(data) }]
          };
        }),
      read('browser.pdf', 'Render the CURRENT page to a PDF file in your workspace — the whole document, not just the visible viewport. Use it to keep an article, a receipt, a report, or anything the user asked you to save in a form they can open later. Returns the saved path. browser.screenshot is the tool for a quick visual proof of the viewport.', { type: 'object', properties: { landscape: { type: 'boolean' } } },
        async (a, ctx) => {
          let data = null;
          try { data = await session.pdf({ landscape: a && a.landscape === true }); }
          catch (e) {
            // Headed Chrome builds that refuse Page.printToPDF land here; an honest refusal beats a fake file.
            return { content: 'browser.pdf failed: ' + ((e && e.message) || e) + '. If the browser is in a visible window, try again after it returns to headless mode.', summary: 'pdf failed' };
          }
          if (!data) return { content: 'browser.pdf produced no data for this page.', summary: 'no pdf' };
          const doc = await savePdf(ctx, data);
          if (!doc) {
            const bytes = Math.round(String(data).length * 3 / 4);
            return { content: 'Rendered ' + bytes + ' bytes of PDF but this run has no workspace to save into, so it was discarded.', summary: 'not saved' };
          }
          return { content: 'PDF saved to ' + doc.shown + ' (' + (doc.bytes / 1024).toFixed(0) + ' KB).\nView: ' + doc.viewer, summary: 'pdf → ' + doc.rel,
            produced: [{ kind: 'file', path: doc.abs, bytes: doc.bytes }] };
        }),
      exec('browser.intercept', 'Block heavy resource types (image, media, font, stylesheet) in the station browser to make text research faster and cheaper — pages load without downloading what you were never going to read. Pass kinds:[] to turn blocking off. Blocked requests appear in browser.network as ERR_BLOCKED_BY_CLIENT, so nothing is hidden. Blocking "stylesheet" can change layout and hide elements — use it only for pure text scraping. Refused while attached to the Commander\'s own Chrome.', { type: 'object', required: ['kinds'], properties: { kinds: { type: 'array', items: { type: 'string', enum: ['image', 'media', 'font', 'stylesheet'] } } } },
        async a => {
          const active = await session.intercept(a.kinds);
          return {
            content: active.length ? 'Now blocking: ' + active.join(', ') + '. Applies to the tabs of this browsing session; browser.network shows what was blocked. Pass kinds:[] to stop.' : 'Blocking is off — all resource types load again.',
            summary: active.length ? 'blocking ' + active.join(',') : 'blocking off'
          };
        }, false),
      exec('browser.emulate', 'Emulate a device, user agent, language, or timezone in the station browser — for checking a mobile layout, a localized page, or time-dependent rendering. Pass device (iphone | pixel | ipad) for a one-call phone/tablet profile (metrics + touch + matching user agent), or set userAgent / locale (e.g. "de-DE") / timezone (e.g. "Europe/Berlin") individually. Pass reset:true to clear every override. Refs from earlier snapshots expire — take a fresh browser.snapshot. Refused while attached to the Commander\'s own Chrome.', { type: 'object', properties: { device: { type: 'string', enum: ['iphone', 'pixel', 'ipad'] }, userAgent: { type: 'string' }, locale: { type: 'string' }, timezone: { type: 'string' }, reset: { type: 'boolean' } } },
        async a => {
          a = a || {};
          if (a.reset === true) {
            await session.emulate(null);
            return { content: 'Emulation cleared — the browser is back to its real device metrics, user agent, language and timezone. Take a fresh browser.snapshot.', summary: 'emulation off' };
          }
          /* Preset UA strings freeze a browser generation and will age — that is inherent to UA
             emulation, and honest enough for layout testing. They are NOT a stealth feature: the
             station's answer to bot walls is browser.attach (a real browser), never spoofing. */
          const DEVICES = {
            iphone: { width: 390, height: 844, scale: 3, mobile: true, touch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1' },
            pixel: { width: 412, height: 915, scale: 2.625, mobile: true, touch: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36' },
            ipad: { width: 820, height: 1180, scale: 2, mobile: true, touch: true, userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1' }
          };
          const base = a.device ? DEVICES[String(a.device).toLowerCase()] : null;
          if (a.device && !base) throw new Error('browser.emulate: unknown device "' + a.device + '" (supported: iphone, pixel, ipad)');
          const next = Object.assign({}, base || {});
          if (a.userAgent) next.userAgent = String(a.userAgent);
          if (a.locale) next.locale = String(a.locale);
          if (a.timezone) next.timezone = String(a.timezone);
          if (!Object.keys(next).length) throw new Error('browser.emulate needs a device, userAgent, locale, timezone, or reset:true');
          const active = await session.emulate(next);
          const parts = [];
          if (active && active.width) parts.push((active.mobile ? 'mobile ' : '') + active.width + 'x' + active.height + '@' + (active.scale || 1) + 'x');
          if (active && active.userAgent) parts.push('UA set');
          if (active && active.locale) parts.push('locale ' + active.locale);
          if (active && active.timezone) parts.push('timezone ' + active.timezone);
          return { content: 'Emulating: ' + parts.join(', ') + '. Take a fresh browser.snapshot — earlier refs expired. reset:true clears it.', summary: 'emulating ' + (a.device || parts.join(',')) };
        }, false)
    ];
    /* THE STAGED-UPLOAD GATE (review round 6 BLOCKER; the browser.upload comment above). Innermost wrapper, so it runs
       after the frozen and profile checks and as close to the action as it can: before every browser tool that can
       submit a form or let page script read a File (everything but the pure observers below), every live staged copy
       of this BROWSER (whichever run selected it: the registry is the session's) is re-proven or the action is
       refused; after it, a copy whose page is gone is dropped, and what the registry did meanwhile (a TTL drop, a
       swapped copy the sweep caught) is said on the result, only ever about the acting agent's own copies (the station
       registry is shared by every agent that drives it: upload-stage.js WHO IS TOLD). With no staged copy live it
       costs nothing. A NEW browser tool is gated by default; only a tool that dispatches no input, runs no page script
       and navigates nowhere belongs in OBSERVES. */
    const OBSERVES = /^browser\.(snapshot|find|wait|tabs|console|inspect|network|get_text|vision|screenshot|pdf|test_snapshot|test_state|attach|detach|reset|intercept)$/;
    const uploadAgent = ctx => (ctx && ctx.agentId) || 'agent';   // the agent browser.upload files a copy under
    const withUploadNotes = (stage, out, ctx) => {
      const said = stage.takeNotes(uploadAgent(ctx));
      if (said.length && out && typeof out === 'object' && typeof out.content === 'string') out.content += '\n[StarNet, staged uploads] ' + said.join(' ');
      return out;
    };
    for (const tool of tools) {
      if (OBSERVES.test(tool.name)) continue;
      const run = tool.run;
      tool.run = async (args, ctx) => {
        const stage = stageNow();
        await stage.recheck(tool.name, uploadAgent(ctx));
        let out;
        try { out = await run(args, ctx); }
        finally { if (stage.size) await stage.dropGone(); }
        return withUploadNotes(stage, out, ctx);
      };
    }
    // Reserve before driver creation, within the tool's existing abort/timeout budget. Local test tools
    // and explicit attach/detach retain their separate lifecycle; login keeps its human-consent boundary.
    for (const tool of tools) {
      if (/^browser\.(test_|attach$|detach$|login$|need_human$)/.test(tool.name)) continue;
      const run = tool.run;
      tool.run = async (args, ctx) => {
        // { signedOut: true }: past the wait, a run-private browser goes signed out rather than refusing (SIGNED-OUT FALLBACK)
        if (typeof session.waitForProfile === 'function') await session.waitForProfile(ctx && ctx.signal, { signedOut: true });
        const out = await run(args, ctx);
        // never silent: the first result from a signed-out browser says so (navigate repeats it every time via profileNote)
        const note = typeof session.signedOutNote === 'function' ? session.signedOutNote() : '';
        if (!note) return out;
        if (typeof out === 'string') return out.indexOf(note) >= 0 ? out : out + '\n' + note;
        if (out && typeof out === 'object' && typeof out.content === 'string' && out.content.indexOf(note) < 0) out.content += '\n' + note;
        return out;
      };
    }
    /* STEP-IN FROZEN RULE. While the Commander holds this browser (a browser.need_human handoff is live) the agent
       may not touch it: no snapshot, no get_text, no screenshot/vision, no console, no clicks. A parallel tool call
       in the same turn as need_human is the real path to this — refuse it BEFORE the tool runs, so nothing is read
       off a page a human is typing a password into. browser.need_human itself is exempt (it is the wait). */
    for (const tool of tools) {
      if (tool.name === 'browser.need_human') continue;
      const run = tool.run;
      tool.run = async (args, ctx) => {
        const held = typeof session.frozen === 'function' ? session.frozen() : null;
        if (held) throw new Error('FROZEN: the Commander holds this browser (' + (/^sign-in/.test(String(held)) ? String(held) : 'STEP-IN handoff ' + held) + '). No browser tool may read or drive the page until they hand it back.');
        return run(args, ctx);
      };
    }
    return { tools, session, releaseUploads, register(reg) { tools.forEach(t => reg.register(t)); return reg; }, _internals: { assertSafeUrl, assertLoopbackUrl, assertResolvedSafe, isPrivateV4, isPrivateV6, makeBrowserSession, makeCdpDriver, makeDownloadLedger, downloadClickReceipt, findChrome, resolveChrome, headlessRequested, SYNTHETIC_INPUT_BOOTSTRAP, CHROME_CANDIDATES } };
  }

  return { makeBrowserTools, _internals: { CdpClient, assertSafeUrl, assertLoopbackUrl, assertResolvedSafe, resolveVerified, proxyGuards, isPrivateV4, isPrivateV6, makeBrowserSession, makeCdpDriver, makeDownloadLedger, downloadClickReceipt, findChrome, resolveChrome, setExtraChrome, needsNoSandbox, profileOwnerPid, macEditingCommands, pressPlan, headlessRequested, SYNTHETIC_INPUT_BOOTSTRAP, SETTLE_BOOTSTRAP, SETTLE_PROBE, SETTLE_QUIET_POLLS, describeResponse, pickRefusal, explainRefusal, jsLiteral, normalizeBrowserLocale, detectBrowserVersion, makeLaunchIdentity, browserVersionFrom, cleanBrandRows, makeCdpIdentity, CHROME_CANDIDATES } };
});
