/* sidecar/tools/builtin/browser/page-scripts.js — Injected browser JS templates (settle observer,
   synthetic-input isolation bootstrap, DOM snapshot/field/press/inspect/wait/text expressions)
   plus the download ledger and receipt formatter. */
'use strict';

const P = require('node:path');
const FS = require('node:fs');
const { note: failNote } = require('../../../failopen.js');
const { fenceExternal } = require('../../fence.js');

const SETTLE_BOOTSTRAP_TEMPLATE = String.raw`(() => {
  const SLOT = __STARNET_SETTLE_SLOT__;
  if (globalThis[SLOT]) return;
  const s = { n: 0 };
  try { Object.defineProperty(globalThis, SLOT, { value: s, configurable: false, writable: false }); } catch (e) { return; }
  const bump = () => { s.n++; };
  const observe = () => {
    try { new MutationObserver(bump).observe(document.documentElement || document, { childList: true, subtree: true, attributes: true, characterData: true }); } catch (e) { void e; }
  };
  // addScriptToEvaluateOnNewDocument runs before <html> exists, so defer until there is a root.
  try { if (document.documentElement) observe(); else document.addEventListener('readystatechange', observe, { once: true }); } catch (e) { void e; }
  // A resource landing (or a history move) is a change even when it mutates no nodes.
  try { addEventListener('load', bump); addEventListener('popstate', bump); } catch (e) { void e; }
})()`;

// Cheap per-poll read: is the document done, and how many mutations has it seen so far?
const SETTLE_PROBE_TEMPLATE = `(() => { const s = globalThis[__STARNET_SETTLE_SLOT__];
  return { ok: !!s, ready: document.readyState, n: s ? s.n : -1 }; })()`;

function settleSource(slot) { return SETTLE_BOOTSTRAP_TEMPLATE.replace('__STARNET_SETTLE_SLOT__', JSON.stringify(slot)); }
function settleProbeSource(slot) { return SETTLE_PROBE_TEMPLATE.replace('__STARNET_SETTLE_SLOT__', JSON.stringify(slot)); }
const SETTLE_BOOTSTRAP = settleSource('__STARNET_SETTLE__');
const SETTLE_PROBE = settleProbeSource('__STARNET_SETTLE__');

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
    for (const fn of Array.from(waiters)) { try { fn(); } catch (e) { failNote('browser.download.wake', e); } }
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

/* Embed an agent-supplied VALUE in a fixed page expression as a string literal. JSON.stringify covers
   quotes/backslashes/control chars; U+2028 and U+2029 are legal in JSON but were line terminators in
   JS before ES2019, so they are escaped explicitly rather than trusted to the engine's edition. */
function jsLiteral(v) {
  var LS = String.fromCharCode(0x2028), PS = String.fromCharCode(0x2029);
  return JSON.stringify(String(v == null ? '' : v)).split(LS).join('\\u2028').split(PS).join('\\u2029');
}

const CLIENT_HINTS_PROBE_EXPR = `(async()=>{let hints={};try{hints=navigator.userAgentData?await navigator.userAgentData.getHighEntropyValues(['architecture','bitness','model','platformVersion','uaFullVersion','fullVersionList','wow64']):{};}catch(e){void e;}return{ua:navigator.userAgent,platform:navigator.platform,hints};})()`;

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

function pressProbeExpr(settleMarker) {
  return `(() => {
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
}

function selectOptionExpr(p, value) {
  const lit = jsLiteral(value);
  return `(() => {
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
  })()`;
}

function inspectExpr(p) {
  return `(() => {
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
  })()`;
}

function evalPublicExpr(expression) {
  const lit = jsLiteral(String(expression == null ? '' : expression));
  return `(() => {
    try {
      const v = (0, eval)(${lit});
      if (v === undefined) return { ok: true, value: '(undefined)' };
      try { return { ok: true, value: JSON.stringify(v) === undefined ? String(v) : JSON.parse(JSON.stringify(v)) }; }
      catch (e) { return { ok: true, value: String(v) }; }
    } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
  })()`;
}

function testMouseMoveExpr(inputStateExpr, x, y, dx, dy) {
  return `(() => {
    const s=${inputStateExpr};
    if(!s||!s.ready) throw new Error('synthetic input isolation is not active');
    const e=new MouseEvent('mousemove',{bubbles:true,clientX:${JSON.stringify(x)},clientY:${JSON.stringify(y)}});
    Object.defineProperty(e,'movementX',{value:${JSON.stringify(dx)}});
    Object.defineProperty(e,'movementY',{value:${JSON.stringify(dy)}});
    (s.pointer||document).dispatchEvent(e);
  })()`;
}

function testStateExpr(inputStateExpr, selector) {
  const sel = selector == null ? 'null' : JSON.stringify(String(selector));
  return `(() => {
    const s=${inputStateExpr};
    const q=${sel}; const el=q?document.querySelector(q):null;
    let element=null;
    if(q){
      const r=el&&el.getBoundingClientRect();
      element={exists:!!el,tag:el&&el.tagName||null,text:el&&String(el.innerText||el.textContent||'').trim().slice(0,4000),value:el&&'value'in el?String(el.value).slice(0,1000):null,visible:!!(r&&r.width>0&&r.height>0),className:el&&String(el.className||'').slice(0,1000)};
    }
    return {url:location.href,title:document.title,syntheticReady:!!(s&&s.ready),popupBlocked:!!(s&&s.popupBlocked),pointerLockTag:document.pointerLockElement&&document.pointerLockElement.tagName||null,element};
  })()`;
}

function getTextExpr(selector) {
  const sel = selector ? jsLiteral(String(selector)) : 'null';
  return `(() => {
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
}

function challengeStatusExpr() {
  return `(() => {
    const vis = el => { try { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; } catch (e) { return false; } };
    const any = sel => { try { return Array.prototype.some.call(document.querySelectorAll(sel), vis); } catch (e) { return false; } };
    return {
      title: String(document.title || '').slice(0, 300),
      text: String(document.body && (document.body.innerText || document.body.textContent) || '').trim().slice(0, 1200),
      password: any('input[type=password]'),
      otp: any('input[autocomplete="one-time-code"],input[name*="otp" i],input[id*="otp" i],input[name*="totp" i],input[name*="2fa" i]')
    };
  })()`;
}

function waitForExpr(cond) {
  const sel = cond.selector ? jsLiteral(String(cond.selector)) : null;
  const txt = cond.text != null && cond.text !== '' ? jsLiteral(String(cond.text)) : null;
  const inUrl = cond.urlContains ? jsLiteral(String(cond.urlContains)) : null;
  const gone = cond.gone === true;
  /* A "visible" element is not merely present: a display:none node, a zero-box node and a node inside a
     collapsed parent all match querySelector while being invisible to the user. Waiting for presence
     alone is how an agent proceeds into a still-hidden dialog. offsetParent covers the display chain;
     the rect check covers the zero-size case. */
  return `(() => {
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
}

module.exports = {
  SETTLE_BOOTSTRAP_TEMPLATE,
  SETTLE_PROBE_TEMPLATE,
  settleSource,
  settleProbeSource,
  SETTLE_BOOTSTRAP,
  SETTLE_PROBE,
  makeDownloadLedger,
  downloadClickReceipt,
  SYNTHETIC_INPUT_TEMPLATE,
  syntheticInputSource,
  SYNTHETIC_INPUT_BOOTSTRAP,
  internalMarker,
  jsLiteral,
  CLIENT_HINTS_PROBE_EXPR,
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
};
