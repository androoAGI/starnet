/* STARNET quitguard.js
   GB-4 quit half: closing the desktop window kills every live provider stream mid-run.
   Intercept close-requested (titlebar X routes through appWindow.close(), Alt+F4 and the
   taskbar land here too) and, when agents are working, make the kill an EXPLICIT choice —
   never a side effect of a click. Count comes from Channels.busyCount(): sidecar-CONFIRMED
   runs only (truthful telemetry), so the guard can never block on a phantom.
   The shell hides the window the moment the X is pressed and then decides. When the station says agents are working and
   nothing else would keep it running, the shell brings the window back and asks for this same card (SHELL_ASKS), with the
   station's own count: a run this page never started (a phone, a routine run by hand) is counted too.
   WORDS NOBODY COULD KEEP (0.17.0 release hold, R12-3): a window whose unsaved words this computer would not take (its storage
   is full) says so here (hold). The same card then asks before they are lost, the shell is told in advance because it decides a
   close without the page, and a browser tab asks in the browser's own words.
   Browser preview has no __TAURI__ → install() no-ops and the page behaves as before. */
'use strict';

(function (root, factory) {
  const api = factory(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.QuitGuard = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  function liveRunCount(channels) {
    try {
      const c = channels || (typeof root.Channels !== 'undefined' ? root.Channels : null);
      return (c && typeof c.busyCount === 'function') ? c.busyCount() : 0;
    } catch (_) { return 0; }
  }

  // key → a look at whether that owner still holds words that exist on this page only
  const holds = new Map();
  let tellShell = null, leaving = false;
  function hold(key, on, look) {
    const had = holds.size > 0;
    if (on) holds.set(key, look || (() => true)); else holds.delete(key);
    if (had !== holds.size > 0 && tellShell) tellShell(holds.size > 0);
  }
  function unsaved() {
    for (const look of [...holds.values()]) { try { if (look()) return true; } catch (_) { return true; } }
    return false;
  }
  function askBeforeUnload(ev) {
    if (leaving || updateInstalling() || !unsaved()) return;
    ev.preventDefault(); ev.returnValue = '';
  }

  function tauriWindow(win) {
    const api = win && win.__TAURI__;
    if (!api || !api.window) return null;
    const w = api.window;
    if (typeof w.getCurrentWindow === 'function') return w.getCurrentWindow();
    if (w.Window && typeof w.Window.getCurrent === 'function') return w.Window.getCurrent();
    return null;
  }

  // Last-breath state flush before the webview dies, bounded so a dead sidecar can never
  // wedge the close. Reuses Updates.preInstallDrain (CloudSave force-flush + roster push) —
  // destroy() skips beforeunload on some platforms, so relying on it would silently drop
  // the newest ~1.2s of world changes on every quit.
  async function drainState(deps) {
    const updates = (deps && deps.updates) || (typeof root.Updates !== 'undefined' ? root.Updates : null);
    if (updates && typeof updates.preInstallDrain === 'function') {
      try { await updates.preInstallDrain(3000); } catch (_) {}
    }
  }

  let overlay = null;
  function removeOverlay() {
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    overlay = null;
  }

  const LOST = 'UNSAVED WORK COULD NOT BE KEPT ON THIS COMPUTER - CLOSING STARNET LOSES IT.';
  function showConfirm(doc, n, onCloseAnyway, lost) {
    removeOverlay();
    overlay = doc.createElement('div');
    overlay.className = 'quit-guard-backdrop';
    overlay.innerHTML =
      '<div class="quit-guard-card" role="alertdialog" aria-label="' + (n ? 'Agents still working' : 'Unsaved work') + '">' +
      (n ? '<div class="up-guard">' +
      (n === 1 ? '1 AGENT IS STILL WORKING' : n + ' AGENTS ARE STILL WORKING') +
      ' - CLOSING STARNET KILLS ' + (n === 1 ? 'ITS RUN' : 'THEIR RUNS') + '.</div>' : '') +
      (lost ? '<div class="up-guard">' + LOST + '</div>' : '') +
      '<div class="up-actions">' +
      '<button class="bb sm" id="qg-stay">STAY</button>' +
      '<button class="bb sm danger" id="qg-close">CLOSE ANYWAY</button>' +
      '</div></div>';
    overlay.addEventListener('click', ev => { if (ev.target === overlay) removeOverlay(); });
    overlay.querySelector('#qg-stay').addEventListener('click', removeOverlay);
    overlay.querySelector('#qg-close').addEventListener('click', () => { removeOverlay(); onCloseAnyway(); });
    doc.body.appendChild(overlay);
  }

  /* The shell's "ask them" (window_ops.rs CLOSE_ASK_EVENT, { working, unsaved }). The page answers that the card is up
     (starnet_close_asked): a page that cannot draw it never answers, and the shell lets the next close through. */
  const SHELL_ASKS = 'starnet-close-asks';
  function handleShellAsks(payload, deps) {
    const lost = !!(payload && payload.unsaved);
    const n = Math.max(lost ? 0 : 1, Math.floor(Number(payload && payload.working)) || 0);
    (deps.show || showConfirm)(deps.doc || root.document, n, () => { if (typeof deps.destroy === 'function') deps.destroy(); }, lost);
    if (typeof deps.asked === 'function') deps.asked();
  }

  // The close-requested decision, dependency-injected so tests can drive it without Tauri.
  // deps: { channels, updates, doc, destroy, confirmed, show } — `confirmed` = CLOSE ANYWAY
  // already clicked; `destroy` performs the real window teardown; `show` renders the card
  // (defaults to the real overlay; tests inject a spy).
  // Is an update install committed? Then this close IS the updater's restart (macOS/Linux end
  // install with app.restart(), which can emit close-requested). Blocking it would swap the files
  // but never relaunch the app — the user already consented to the update, so let it through.
  function updateInstalling(deps) {
    try {
      const u = (deps && deps.updates) || (typeof root.Updates !== 'undefined' ? root.Updates : null);
      return !!(u && typeof u.isInstalling === 'function' && u.isInstalling());
    } catch (_) { return false; }
  }

  async function keepsRunningAfterClose(deps) {
    try {
      return !!(deps && typeof deps.keepsRunning === 'function' && await deps.keepsRunning());
    } catch (_) { return false; }
  }

  async function handleCloseRequested(ev, deps) {
    deps = deps || {};
    const doc = deps.doc || root.document;
    if (deps.confirmed && deps.confirmed()) { await drainState(deps); return; } // allow: API destroys
    if (updateInstalling(deps)) { await drainState(deps); return; }              // allow: update restart
    // If the native supervisor proves this close only HIDES the window (the explicit close-to-tray preference,
    // or armed background work), there is no run-kill to warn about. Flush browser state and let Rust hide it.
    if (await keepsRunningAfterClose(deps)) {
      await drainState(deps);
      // Tauri's JS onCloseRequested wrapper destroys the webview window unless this event is
      // prevented. Rust already intercepted the native close and hid the window; keep the
      // `main` window registered so tray Open and a second launch can reveal it again.
      ev.preventDefault();
      return;
    }
    const n = liveRunCount(deps.channels), lost = (deps.unsaved || unsaved)();
    if (!n && !lost) {
      // Nothing live: flush state, then STILL prevent the JS-side default. Tauri's onCloseRequested
      // wrapper destroys the webview window when the event is un-prevented — but the native
      // supervisor already intercepted this close (hid the window) and owns the outcome: full quit
      // (process exit tears everything down) or tray residency (the window MUST survive so tray
      // Open / a second launch can reveal it). Destroying here while the supervisor chose residency
      // left a windowless, unrevealable background process (the 0.10.x zombie).
      await drainState(deps);
      ev.preventDefault();
      return;
    }
    ev.preventDefault();                                                          // block; ask first
    (deps.show || showConfirm)(doc, n, () => { if (typeof deps.destroy === 'function') deps.destroy(); }, lost);
  }

  async function install(win) {
    win = win || root;
    const appWindow = tauriWindow(win);
    if (!appWindow || typeof appWindow.onCloseRequested !== 'function') return false; // browser preview
    if (win.__STARNET_QUITGUARD_WIRED__) return false;
    win.__STARNET_QUITGUARD_WIRED__ = true;
    let confirmed = false;
    const deps = {
      confirmed: () => confirmed,
      keepsRunning: async () => {
        const lifecycle = root && root.Lifecycle;
        if (!lifecycle || typeof lifecycle.status !== 'function') return false;
        const state = await lifecycle.status();
        return !!(state && state.supervised && (state.closeToTray || state.armed));
      },
      destroy: async () => {
        confirmed = leaving = true;
        await drainState(null);
        // destroy() tears the window down directly (close() would loop back through this
        // guard); the drain above already ran, and the guard card was an explicit consent.
        try { await appWindow.destroy(); } catch (_) { try { appWindow.close(); } catch (__) {} }
      }
    };
    try {
      const api = win.__TAURI__;
      deps.asked = () => { try { Promise.resolve(api.core.invoke('starnet_close_asked')).catch(() => {}); } catch (_) {} };
      tellShell = on => { try { Promise.resolve(api.core.invoke('starnet_unsaved_work', { unsaved: on })).catch(() => {}); } catch (_) {} };
      tellShell(holds.size > 0);   // also after a reload: what the page before this one said no longer holds
      if (api.event && typeof api.event.listen === 'function') await api.event.listen(SHELL_ASKS, e => handleShellAsks(e && e.payload, deps));
    } catch (_) {}   // no shell event: the card this page draws itself still stands
    try {
      // Never let a guard failure make the window unclosable: any error in the handler
      // falls through WITHOUT preventDefault, so the close proceeds.
      await appWindow.onCloseRequested(async ev => {
        try { await handleCloseRequested(ev, deps); } catch (_) {}
      });
      return true;
    } catch (_) { return false; }
  }

  if (root && root.document) {
    if (typeof root.addEventListener === 'function') root.addEventListener('beforeunload', askBeforeUnload);
    if (root.document.readyState === 'loading') {
      root.document.addEventListener('DOMContentLoaded', () => { install(root); }, { once: true });
    } else {
      install(root);
    }
  }

  return { hold, unsaved, askBeforeUnload, liveRunCount, keepsRunningAfterClose, handleCloseRequested, handleShellAsks, SHELL_ASKS, install, _removeOverlay: removeOverlay };
});
