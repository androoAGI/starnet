/* STARNET — bootguard.js : the FIRST app script. Makes a broken boot LOUD instead of silent.

   The audit finding this answers ("first run fails silently by construction"): nothing in frontend/ listened for
   window `error` / `unhandledrejection`, and app.js guards every module with `typeof X !== 'undefined'` — so a
   404'd or syntax-broken module (a bad install, a blocked file, a half-synced mirror) produced a page that loaded,
   painted the void, and did nothing, with zero on-screen evidence of WHICH file failed. Support got a black
   screenshot.

   This module is tiny and dependency-free ON PURPOSE — it must work when everything after it is broken:
     1. installs capture-phase `error` (runtime errors AND station-owned <script> load failures — a resource
        error does not bubble, so capture on window is the only place that sees a 404'd script) +
        `unhandledrejection` listeners and keeps bounded counts/tails since page load. Counts only — no secrets
        are read, ever. Hosting layers may inject unrelated scripts; those cannot define station boot health;
     2. after DOMContentLoaded (every classic <script> has run by then) probes the ~dozen module globals without
        which the station is unusable. The probes are LITERAL `typeof X` expressions: these modules are `const`
        IIFEs (global lexical bindings, invisible on window.*), and the desktop CSP forbids eval/new Function;
     3. only if a critical global is missing OR a <script> failed to load does it render the fatal banner — matte
        CRT chrome in the app's own vocabulary, naming the file, with COPY DIAGNOSTICS + RELOAD. A healthy boot
        never sees it: neither a runtime error in a non-critical module nor a rejected promise trips the banner;
        those are counted and ride the diagnostics report (diagnostics.js appends BootGuard.summaryLine());
     4. shared/ scripts are same-origin boot data (embedded by desktop staging). Older builds fetched
        the catalog from the sidecar port and could fail while the engine was starting. Two customer boots (2026-09-10 Mac,
        2026-09-13 Windows) painted this banner naming shared/specialties.js while RELOAD cleared it. So a
        shared/ load failure is RETRIED with backoff (~27 s, the shell's own port-wait window) before it is
        declared fatal; a successful retry reloads the page ONCE (bounded) so the parser-ordered modules that
        wrap the catalog bind to the real data. app/ and js/ scripts ship inside the bundle and never retry;
     5. EVERY station <script> (app/, js/, shared/) is accounted: it RAN (its load event, seen on the document),
        FAILED TO LOAD (an error event at the element), or THREW WHILE LOADING (an error reported while it was being
        evaluated: its type name and line, never the message). #136: a SyntaxError dropped app/workflowline.js, no
        critical global was missing, and the boot check said "passed". A boot check now reads passed only when every
        station script ran; otherwise DEGRADED, naming each script that did not (the fatal rule in 3 is unchanged:
        a station that mostly works is never taken away by the banner). Once per page load the counts, those paths,
        kinds and lines go to the desktop shell (starnet_boot_report), which writes one "page-boot:" line to
        startup.log for support and the installed acceptance.
     6. CONTINUE ANYWAY IS REMEMBERED. An engine below the floor that ran every module gets the banner with CONTINUE
        ANYWAY; pressed, the choice is kept in localStorage (the floor APIs the engine lacked, and the StarNet version) and
        the banner is not shown again until either changes. It is read at DOMContentLoaded, after every other script has
        run, never before; a banner for a module that did not load is never skipped.
        "EVERY PART LOADED" IS THE ACCOUNTING OF (5), not the critical set (audit 11-28): the banner said every part loaded,
        and kept the choice, on a boot where a station script threw while loading or showed no load event (boot check
        DEGRADED). Such a boot now gets the banner every time, whatever was chosen before; it says how many of the page's
        scripts are confirmed to have loaded, and CONTINUE ANYWAY carries on for that launch only: nothing is kept.
     7. STARTUP IS WATCHED (gh#203, section 4). app.js names each step of its startup (step) and hands the startup here
        (watchStartup): one that throws, or a step that outlives every wait startup allows, gets the startup card (the
        banner's chrome, COPY DIAGNOSTICS + RELOAD) naming the step or the error's type, file and line, and the desktop
        shell logs how startup ended (starnet_start_report → one "page-start:" line in startup.log).

   Exposes `window.BootGuard`: state(), verdict(), summaryLine(), report(), check(), render(), step(), watchStartup(),
   startup(). Node-requirable for tests. */
'use strict';
(function (root, factory) {
  const api = factory(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BootGuard = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  const TAIL = 24;   // bounded tails: diagnostics need the shape of the failure, not an unbounded log
  const state = {
    uncaught: 0, rejections: 0, scriptFailures: 0,
    errors: [], rejected: [], scripts: [], where: [],
    missing: [], checked: false, fired: false, loadedAll: false, startedAt: Date.now(),
    // shared/ catalog retry ledger — see header (4). attempts counts retries scheduled since page load;
    // pending is the retry currently in flight (verify() defers the banner while one is); recovered marks a
    // retry that loaded, after which the page reloads once so every dependent module binds the real catalog.
    retry: { attempts: 0, pending: 0, recovered: 0, exhausted: false, deferred: false, src: '', reloads: 0 },
    // per-script accounting — see header (5). files: station path → { loaded, failed, threw: { kind, line } | null };
    // accounting: the DOMContentLoaded verdict over every station <script> of the page; reported: the shell has it.
    files: Object.create(null), fileCount: 0, loadsSeen: 0, dcl: false, accounting: null, reported: false
  };
  const MAX_FILES = 2048;   // bounds the ledger (the station page loads ~270 scripts)
  const SENT_NOT_RUN = 40;  // at most this many not-run scripts are named to the shell; the counts carry the rest
  // backoff schedule for the shared/ catalog (ms between attempts). ~27 s total: the desktop shell waits up
  // to ~25 s for the sidecar port, so a boot that races the engine settles inside this window.
  const RETRY_WAITS = [800, 2000, 4000, 8000, 12000];
  const RELOAD_KEY = 'starnet.bootguard.autoreload';   // sessionStorage: bounded auto-reloads per tab
  const RELOAD_MAX = 2;                                 // a flapping engine gets the banner, never a reload loop

  /* THE CRITICAL SET — module global → the file that defines it. Chosen from what app.js already guards with
     `typeof X !== 'undefined'`: with any one of these missing the station cannot boot, save, render, or talk.
     Literal typeofs (see header). Adding one here = declaring "the app is unusable without it". */
  const PROBES = [
    ['U',          'js/util.js',           () => typeof U],
    ['Harness',    'app/harness.js',       () => typeof Harness],
    ['Save',       'app/save.js',          () => typeof Save],
    ['CloudSave',  'app/cloudsave.js',     () => typeof CloudSave],
    ['World',      'app/world.js',         () => typeof World],
    ['StationUI',  'app/stationui.js',     () => typeof StationUI],
    ['Chat',       'app/chat.js',          () => typeof Chat],
    ['Channels',   'app/channels.js',      () => typeof Channels],
    ['Personas',   'app/personas.js',      () => typeof Personas],
    ['Onboarding', 'app/onboarding.js',    () => typeof Onboarding],
    ['Tutorial',   'app/tutorial.js',      () => typeof Tutorial],
    ['App',        'app/app.js',           () => typeof App],
    ['Topbar',     'app/topbar.js',        () => typeof Topbar]
  ];

  function push(list, item) { list.push(String(item).slice(0, 300)); if (list.length > TAIL) list.shift(); }
  function shortPath(s) {
    // regex-only (no URL global needed): drop scheme+host, query/hash, leading slashes → 'app/world.js'
    s = String(s || '').replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, '').replace(/[?#].*$/, '');
    return s.replace(/^\/+/, '') || '(inline)';
  }
  function isStationScript(s) {
    // Every authored station module lives below one of these three roots. Public hosts may append their own
    // analytics/challenge scripts (for example Cloudflare's /beacon.min.js); a blocked optional host script is
    // not evidence that StarNet failed to boot. Keep the allowlist structural so real app/shared 404s remain loud.
    return /^(?:app|js|shared)\//.test(shortPath(s));
  }
  // Catalog retry retained for browser/dev service startup; failure does not prove engine health.
  function isSharedScript(s) { return /^shared\//.test(shortPath(s)); }
  function isRetryElement(t) {
    try { return !!(t && typeof t.getAttribute === 'function' && t.getAttribute('data-bootguard-retry')); } catch (_) { return false; }
  }
  // a retry needs a timer and a document to inject into; the node/vm test sandbox has neither, which keeps
  // the classic "failed shared script is fatal" path deterministic there.
  function canRetry() {
    const doc = root.document;
    return typeof root.setTimeout === 'function' && !!doc && typeof doc.createElement === 'function' && !!(doc.head || doc.body);
  }
  function reloadsSoFar() {
    try { const v = root.sessionStorage && root.sessionStorage.getItem(RELOAD_KEY); return v ? (parseInt(v, 10) || 0) : 0; } catch (_) { return state.retry.reloads; }
  }
  function noteReload(n) {
    state.retry.reloads = n;
    try { if (root.sessionStorage) root.sessionStorage.setItem(RELOAD_KEY, String(n)); } catch (_) {}
  }
  function scheduleRetry(src) {
    const r = state.retry;
    if (r.exhausted || r.pending) return false;
    if (r.attempts >= RETRY_WAITS.length) { r.exhausted = true; return false; }
    const wait = RETRY_WAITS[r.attempts];
    r.attempts++; r.pending++; r.src = shortPath(src);
    root.setTimeout(function () {
      try {
        const doc = root.document;
        const el = doc.createElement('script');
        el.setAttribute('data-bootguard-retry', String(r.attempts));
        el.async = false;
        el.onload = function () { r.pending = Math.max(0, r.pending - 1); onRetryLoaded(); };
        el.onerror = function () {
          r.pending = Math.max(0, r.pending - 1);
          if (!scheduleRetry(src)) { r.exhausted = true; if (r.deferred) verify(); }
        };
        el.src = String(src) + (String(src).indexOf('?') > -1 ? '&' : '?') + 'bootguard-retry=' + r.attempts;
        (doc.head || doc.body).appendChild(el);
      } catch (_) {
        r.pending = Math.max(0, r.pending - 1);
        r.exhausted = true; if (r.deferred) verify();
      }
    }, wait);
    return true;
  }
  function onRetryLoaded() {
    const r = state.retry;
    r.recovered++;
    const n = reloadsSoFar();
    if (n < RELOAD_MAX) {
      // the catalog answered late: app/specialties.js already wrapped an empty catalog, so the only honest
      // recovery is a fresh parse — bounded, and only after a PROVEN successful load (never a blind loop).
      noteReload(n + 1);
      try { root.location.reload(); return; } catch (_) {}
    }
    // reload budget spent (a flapping engine): the page is still bound to an empty catalog → say so.
    r.exhausted = true; if (r.deferred) verify();
  }
  // the error's TYPE name ('SyntaxError', 'TypeError', …) or '' — a bare identifier, so it can never carry data
  function errorKind(e) {
    try {
      const n = e && e.error && typeof e.error.name === 'string' ? e.error.name : '';
      if (/^[A-Z][A-Za-z]{0,40}Error$/.test(n)) return n;
      const m = /^(?:Uncaught )?([A-Z][A-Za-z]{0,40}Error)\b/.exec(String((e && e.message) || ''));
      return m ? m[1] : '';
    } catch (_) { return ''; }
  }
  function reasonText(r) {
    if (r == null) return 'unhandled rejection (no reason)';
    if (typeof r === 'object') return String(r.message || r.reason || r.name || (function () { try { return JSON.stringify(r); } catch (_) { return '[object]'; } })());
    return String(r);
  }

  /* ---- 1. the listeners ---- */
  // the ledger entry of one station script (null once the ledger is full)
  function entry(file) {
    let k = state.files[file];
    if (!k) {
      if (state.fileCount >= MAX_FILES) return null;
      k = state.files[file] = { loaded: false, failed: false, threw: null };
      state.fileCount++;
    }
    return k;
  }
  function scriptPath(t) {
    try { return shortPath(t.src || (t.getAttribute && t.getAttribute('src'))); } catch (_) { return ''; }
  }
  // the station script being evaluated when an error was reported: document.currentScript names it (an error in a
  // function it called still means it did not finish); without it, the error's own file while that file has not
  // fired its load event. After DOMContentLoaded no classic station script is still loading.
  function loadingScript(e) {
    try {
      const cur = root.document && root.document.currentScript;
      if (cur && !isRetryElement(cur)) { const f = scriptPath(cur); if (isStationScript(f)) return f; }
    } catch (_) {}
    if (state.dcl) return '';
    const f = shortPath(e && e.filename), k = state.files[f];
    return isStationScript(f) && !(k && k.loaded) ? f : '';
  }
  function onLoad(e) {
    try {
      const t = e && e.target;
      if (!t || !t.tagName || String(t.tagName).toUpperCase() !== 'SCRIPT' || isRetryElement(t)) return;
      const f = scriptPath(t);
      if (!isStationScript(f)) return;
      const k = entry(f);
      if (k && !k.loaded) { k.loaded = true; state.loadsSeen++; }
    } catch (_) {}
  }
  function onError(e) {
    try {
      const t = e && e.target;
      if (t && t !== root && t.tagName) {
        // a RESOURCE failure (capture phase). Only <script> is a boot fault — an <img>/<audio> that 404s is cosmetic.
        const src = t.src || t.getAttribute && t.getAttribute('src');
        if (String(t.tagName).toUpperCase() === 'SCRIPT' && isRetryElement(t)) return;   // a retry's own miss is handled by its onerror
        if (String(t.tagName).toUpperCase() === 'SCRIPT' && isStationScript(src)) {
          state.scriptFailures++;
          push(state.scripts, shortPath(src));
          const k = entry(shortPath(src));
          if (k) k.failed = true;
          if (isSharedScript(src) && canRetry()) scheduleRetry(src);
        }
        return;
      }
      state.uncaught++;
      const at = shortPath(e && e.filename) + (e && e.lineno ? ':' + e.lineno : '');
      push(state.errors, (e && e.message ? e.message : 'error') + ' @ ' + at);
      // WHERE, for the copied diagnostics (#136: "page errors: 1 uncaught error(s)" was all a Mac report could say while a
      // SyntaxError dropped app/workflowline.js). File:line + the error's type name only — never the message, which can
      // carry data — so a module that failed to parse is named by every report, banner or not. Distinct places, FIRST seen
      // kept (a boot-time parse error must not be pushed out by a later error looping in one place), bounded.
      const kind = errorKind(e), w = at + (kind ? ' (' + kind + ')' : '');
      if (state.where.indexOf(w) < 0 && state.where.length < TAIL) state.where.push(w.slice(0, 300));
      // a THROW WHILE LOADING: that station script did not run (header 5): its kind and line, never the message
      const lf = loadingScript(e);
      const k = lf ? entry(lf) : null;
      if (k && !k.threw && !k.failed) {
        const line = shortPath(e && e.filename) === lf ? (parseInt(e && e.lineno, 10) || 0) : 0;
        k.threw = { kind: kind || 'Error', line: line > 0 ? line : 0 };
      }
    } catch (_) {}
  }
  function onRejection(e) {
    try { state.rejections++; push(state.rejected, reasonText(e && e.reason)); } catch (_) {}
  }
  function install() {
    try {
      if (typeof root.addEventListener !== 'function') return false;
      root.addEventListener('error', onError, true);
      root.addEventListener('unhandledrejection', onRejection);
      // a script's load event stops at the document (the DOM never hands a load event on to window), so the
      // accounting listens there, capture phase
      try { const doc = root.document; if (doc && typeof doc.addEventListener === 'function') doc.addEventListener('load', onLoad, true); } catch (_) {}
      return true;
    } catch (_) { return false; }
  }

  /* ---- 2. the boot-integrity check ---- */
  function check(probes) {
    const list = Array.isArray(probes) ? probes : PROBES;
    state.missing = [];
    for (const p of list) {
      let kind = 'undefined';
      try { kind = p[2](); } catch (_) { kind = 'undefined'; }
      if (kind === 'undefined') state.missing.push({ name: p[0], file: p[1] });
    }
    state.checked = true;
    return state.missing.length === 0 && state.scriptFailures === 0;
  }

  /* the per-script verdict at DOMContentLoaded (header 5): every station <script> of the page, deduplicated. Without a
     script list (a stub document) the ledger alone names what it saw fail; a script with neither a load nor an error
     event has no evidence of running. An unavailable load listener must not turn zero observations into a passed boot. */
  function account() {
    const known = state.files, out = { listed: false, total: null, ran: null, seen: 0, notRun: [] };
    let list = null;
    try {
      const doc = root.document;
      if (doc && typeof doc.querySelectorAll === 'function') {
        const els = doc.querySelectorAll('script[src]'), had = Object.create(null);
        list = [];
        for (let i = 0; i < els.length; i++) {
          if (isRetryElement(els[i])) continue;
          const f = scriptPath(els[i]);
          if (!isStationScript(f) || had[f]) continue;
          had[f] = true; list.push(f);
        }
      }
    } catch (_) { list = null; }
    const names = list || Object.keys(known);
    for (let i = 0; i < names.length; i++) {
      const f = names[i], k = known[f] || {};
      if (k.loaded || k.failed) out.seen++;
      if (k.failed) out.notRun.push({ file: f, why: 'load' });
      else if (k.threw) out.notRun.push({ file: f, why: 'threw', kind: k.threw.kind, line: k.threw.line });
      else if (list && !k.loaded) out.notRun.push({ file: f, why: 'never' });
    }
    if (list) { out.listed = true; out.total = list.length; out.ran = list.length - out.notRun.length; }
    state.accounting = out;
    return out;
  }
  // what did not run: the DOMContentLoaded accounting, or (before it) what the ledger has seen fail so far
  function notRunNow() {
    if (state.accounting) return state.accounting.notRun;
    const out = [];
    for (const f of Object.keys(state.files)) {
      const k = state.files[f];
      if (k.failed) out.push({ file: f, why: 'load' });
      else if (k.threw) out.push({ file: f, why: 'threw', kind: k.threw.kind, line: k.threw.line });
    }
    return out;
  }
  function whyNotRun(n) {
    return n.file + ' (' + (n.why === 'load' ? 'failed to load' : n.why === 'never' ? 'no load event' : n.kind + (n.line ? ' at line ' + n.line : '')) + ')';
  }
  function bootVerdict() {
    if (!state.checked) return 'not run yet';
    if (state.missing.length || state.scriptFailures) return 'FAILED';
    return notRunNow().length ? 'DEGRADED' : 'passed';
  }
  function listed(items, max) {
    return items.slice(0, max).map(whyNotRun).join(', ') + (items.length > max ? ' +' + (items.length - max) + ' more' : '');
  }

  /* ---- 3. the report + the banner ---- */
  /* AN OUTDATED WEB ENGINE is not a broken file. macOS 10.15 (Safari 13 WebKit, 2026-10-08 report) parsed the bundle
     into four SyntaxError/TypeErrors and the banner said "a broken or blocked file", which RELOAD can never fix. On
     macOS the app window uses the SYSTEM WebKit, which only updates with Safari / macOS.
     THE FLOOR is scripts/lib/engine-floor.json, the one place it is declared; FLOOR mirrors it (stage-frontend-dist.mjs
     refuses to stage when they disagree, test/engine-floor.test.js holds them equal). An engine is below the floor
     exactly when it lacks one of the APIs the floor is defined by (the table's api features whose since is the floor,
     which the station code uses without a guard). Syntax newer than the floor is banned from the page by
     test/webkit-floor-syntax.test.js, so no probe parses it here. Literal typeofs: the desktop CSP forbids eval. */
  const FLOOR = Object.freeze({ safari: '15.4', macos: '11.0', macosWithFloor: '12.3' });
  const FLOOR_PROBES = [
    ['Object.hasOwn',                         () => typeof Object.hasOwn],
    ['Array.prototype.at',                    () => typeof Array.prototype.at],
    ['structuredClone',                       () => typeof structuredClone],
    // a [SecureContext] API: a page served insecurely (plain http on a LAN address) lacks it on every engine, so there
    // its absence says nothing about the engine's age
    ['Crypto.prototype.randomUUID',           () => root.isSecureContext === false ? 'function' : (typeof crypto === 'undefined' || !crypto ? 'undefined' : typeof crypto.randomUUID)],
    ['HTMLDialogElement.prototype.showModal', () => typeof HTMLDialogElement === 'undefined' || !HTMLDialogElement.prototype ? 'undefined' : typeof HTMLDialogElement.prototype.showModal]
  ];
  const MAC_NAMES = { 11: 'Big Sur', 12: 'Monterey', 13: 'Ventura', 14: 'Sonoma', 15: 'Sequoia' };
  function macName(v) { const s = String(v).replace(/\.0$/, ''); const n = MAC_NAMES[parseInt(s, 10)]; return n ? s + ' ' + n : s; }
  // the floor APIs this engine lacks ([] = at or above the floor)
  function floorMissing() {
    const out = [];
    for (const p of FLOOR_PROBES) {
      let kind = 'undefined';
      try { kind = p[1](); } catch (_) { kind = 'undefined'; }
      if (kind !== 'function') out.push(p[0]);
    }
    return out;
  }
  function belowFloor() { return floorMissing().length > 0; }
  function isMacUA() {
    try { return /Macintosh|Mac OS X/.test(String(root.navigator && root.navigator.userAgent || '')); } catch (_) { return false; }
  }
  function summaryLine() {
    const parts = [];
    if (state.scriptFailures) parts.push(state.scriptFailures + ' script load failure(s): ' + state.scripts.join(', '));
    // the scripts that loaded but did not run (a load failure is named just above)
    const notRun = notRunNow().filter(n => n.why !== 'load');
    if (notRun.length) parts.push(notRun.length + ' station script(s) did not run: ' + listed(notRun, 6));
    if (state.missing.length) parts.push(state.missing.length + ' missing module(s): ' + state.missing.map(m => m.name).join(', '));
    if (state.uncaught) {
      const w = state.where;
      parts.push(state.uncaught + ' uncaught error(s)' + (w.length ? ' at ' + w.slice(0, 4).join(', ') + (w.length > 4 ? ' +' + (w.length - 4) + ' more' : '') : ''));
    }
    if (state.rejections) parts.push(state.rejections + ' unhandled rejection(s)');
    return parts.length ? parts.join(' · ') : 'none recorded since page load';
  }
  function report() {
    const L = [];
    L.push('STARNET BOOT GUARD (page-side — measured by the app window itself)');
    L.push('when:           ' + new Date().toISOString());
    L.push('page:           ' + String((root.location && root.location.pathname) || '/'));
    L.push('boot check:     ' + bootVerdict());
    const a = state.accounting, notRun = notRunNow();
    if (a && a.listed) L.push('scripts:        ' + a.ran + ' of ' + a.total + ' station scripts ran' + (notRun.length ? ' · did not run: ' + listed(notRun, 12) : ''));
    else if (notRun.length) L.push('scripts:        did not run: ' + listed(notRun, 12));
    if (state.missing.length) L.push('missing:        ' + state.missing.map(m => m.name + ' (' + m.file + ')').join(', '));
    if (state.scripts.length) L.push('scripts failed: ' + state.scripts.join(', '));
    if (state.retry.attempts) L.push('shared retry:   ' + state.retry.attempts + ' attempt(s) for ' + state.retry.src + (state.retry.recovered ? ' — recovered (reloaded ' + state.retry.reloads + '×)' : state.retry.exhausted ? ' — script load retries exhausted' : ' — in progress'));
    const below = floorMissing();
    if (below.length) L.push('web engine:     TOO OLD — no ' + below.join(', ') + ' (needs Safari ' + FLOOR.safari + '+ WebKit on macOS)');
    if (start.armed) L.push('startup:        ' + startupLine());
    L.push('page errors:    ' + summaryLine());
    state.errors.forEach(x => L.push('  error:        ' + x));
    state.rejected.forEach(x => L.push('  rejection:    ' + x));
    try { if (root.navigator && root.navigator.userAgent) L.push('webview:        ' + String(root.navigator.userAgent).slice(0, 300)); } catch (_) {}
    return L.join('\n');
  }

  /* CARRY ON, REMEMBERED (2026-11-27). CONTINUE ANYWAY only took the overlay away, so an engine below the floor that runs
     every module (macOS 11.0 to 12.2, an older WebKitGTK: engines 0.15.4 ran with no banner at all) got the full-window
     banner on every launch and every reload. The choice is now kept: the floor APIs this engine lacked and the StarNet
     version it was pressed on. While both hold, the banner is not shown again. The missing set is compared at once. The
     version is the station's to say (the page carries none), so it is asked after the fact, only on an engine below the
     floor (GET /api/version through Harness.api, which exists because every module loaded): another version drops the
     choice and shows the banner; a station that does not answer changes nothing. Storage that cannot be read or written
     leaves the banner exactly as it was: shown each time. */
  const CONTINUE_KEY = 'starnet.bootguard.continue';   // localStorage: { v: StarNet version ('' until known), missing: 'api,api' }
  function readContinue() {
    try {
      const raw = root.localStorage && root.localStorage.getItem(CONTINUE_KEY);
      const rec = raw ? JSON.parse(raw) : null;
      if (!rec || typeof rec !== 'object' || typeof rec.missing !== 'string' || !rec.missing) return null;
      return { v: typeof rec.v === 'string' ? rec.v : '', missing: rec.missing };
    } catch (_) { return null; }
  }
  function writeContinue(rec) {
    try {
      if (!root.localStorage) return false;
      if (rec) root.localStorage.setItem(CONTINUE_KEY, JSON.stringify(rec)); else root.localStorage.removeItem(CONTINUE_KEY);
      return true;
    } catch (_) { return false; }
  }
  // the running StarNet's version, asked of the station once per page load; '' when it cannot be known
  let versionAsked = null;
  function runningVersion() {
    if (versionAsked) return versionAsked;
    versionAsked = new Promise(function (resolve) {
      try {
        if (typeof Harness === 'undefined' || !Harness || !Harness.api || typeof Harness.api.get !== 'function') { resolve(''); return; }
        Harness.api.get('/api/version', { timeoutMs: 10000 }).then(function (j) { resolve(String((j && (j.app || j.harness)) || '').slice(0, 80)); }, function () { resolve(''); });
      } catch (_) { resolve(''); }
    });
    return versionAsked;
  }
  function rememberContinue(missing) {
    const key = missing.join(',');
    if (!key || !writeContinue({ v: '', missing: key })) return;   // at once: a reload before the station answers must not bring it back
    runningVersion().then(function (v) {
      const now = readContinue();
      if (v && now && now.missing === key && !now.v) writeContinue({ v: v, missing: key });
    });
  }
  // true when the Commander already chose to carry on with this engine; its version is checked after the fact (above)
  function continuedBefore() {
    const rec = readContinue();
    if (!rec || rec.missing !== floorMissing().join(',')) return false;
    runningVersion().then(function (v) {
      if (!v) return;
      if (!rec.v) { writeContinue({ v: v, missing: rec.missing }); return; }
      if (rec.v !== v) { writeContinue(null); render(); }
    });
    return true;
  }

  function copyText(text) {
    try { if (typeof Diag !== 'undefined' && Diag && Diag.copyText) return Promise.resolve(Diag.copyText(text)); } catch (_) {}
    try {
      if (root.navigator && root.navigator.clipboard && root.navigator.clipboard.writeText) return root.navigator.clipboard.writeText(text).then(() => true, () => false);
    } catch (_) {}
    return Promise.resolve(false);
  }

  function render() {
    const doc = root.document;
    if (!doc || !doc.body || state.fired) return null;
    state.fired = true;
    dropCard();   // a module that did not load is the cause: the startup card (section 4) never stands beside this banner
    const why = [];
    state.missing.forEach(m => why.push(m.name + ' — ' + m.file));
    state.scripts.forEach(s => { if (!state.missing.some(m => m.file === s)) why.push('script did not load — ' + s); });
    notRunNow().forEach(n => { if (n.why === 'threw') why.push('script threw while loading — ' + whyNotRun(n)); });

    const wrap = doc.createElement('div');
    wrap.id = 'bootguard-fatal'; wrap.className = 'bgf'; wrap.setAttribute('role', 'alert');
    // inline essentials so the banner is visible even if app.css itself failed to arrive
    // top/left/right/bottom, not `inset`: the outdated-engine case below must still cover the window (inset is Safari 14.1+)
    wrap.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;z-index:900;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.88);font-family:VT323,monospace;';

    const card = doc.createElement('div'); card.className = 'bgf-card';
    const head = doc.createElement('div'); head.className = 'bgf-head';
    const below = floorMissing(), old = below.length > 0;
    const mac = isMacUA();
    head.textContent = old ? (mac ? '▮ STARNET NEEDS A NEWER macOS' : '▮ STARNET NEEDS A NEWER WEB ENGINE') : '▮ STATION FAILED TO BOOT';
    const lead = doc.createElement('div'); lead.className = 'bgf-lead';
    lead.textContent = old
      ? (mac
        ? 'this Mac’s built-in web engine is too old to run StarNet. StarNet needs macOS ' + macName(FLOOR.macos) + ' or later with Safari ' + FLOOR.safari + ' or newer — macOS ' + macName(FLOOR.macosWithFloor) + ' or later has it built in. nothing is broken and your station is untouched: update macOS (or Safari) in System Settings, then reopen StarNet.'
        : 'this computer’s web engine is too old to run StarNet (it has no ' + below.join(', ') + '). nothing is broken and your station is untouched: update the system web engine (WebKitGTK on Linux, WebView2 on Windows), then reopen StarNet.')
      : 'the app window loaded, but a required module did not. this is a broken or blocked file, not your station — your saved station has not been changed by this screen.';
    const list = doc.createElement('ul'); list.className = 'bgf-list';
    why.forEach(w => { const li = doc.createElement('li'); li.textContent = w; list.appendChild(li); });
    const pre = doc.createElement('pre'); pre.className = 'bgf-pre'; pre.textContent = report();
    const acts = doc.createElement('div'); acts.className = 'bgf-actions';
    const copyBtn = doc.createElement('button'); copyBtn.type = 'button'; copyBtn.className = 'btn bgf-copy'; copyBtn.textContent = '⧉ COPY DIAGNOSTICS';
    copyBtn.onclick = () => {
      copyBtn.disabled = true; copyBtn.textContent = '⧉ COPYING…';
      const mine = report();
      let extra = Promise.resolve('');
      try { if (typeof Diag !== 'undefined' && Diag && Diag.fetchText) extra = Promise.resolve(Diag.fetchText()).catch(() => ''); } catch (_) {}
      extra.then(t => copyText(mine + (t ? '\n\n' + t : ''))).then(ok => {
        copyBtn.disabled = false;
        copyBtn.textContent = ok ? '✓ DIAGNOSTICS COPIED' : '⧉ COPY FAILED — SELECT THE TEXT ABOVE';
      }, () => { copyBtn.disabled = false; copyBtn.textContent = '⧉ COPY FAILED — SELECT THE TEXT ABOVE'; });
    };
    const reloadBtn = doc.createElement('button'); reloadBtn.type = 'button'; reloadBtn.className = 'btn-xl bgf-reload'; reloadBtn.textContent = '⟳ RELOAD';
    reloadBtn.onclick = () => { try { root.location.reload(); } catch (_) {} };
    acts.appendChild(copyBtn); if (!old) acts.appendChild(reloadBtn);   // RELOAD cannot update a web engine
    if (old && state.loadedAll) {
      // loadedAll is the critical set plus no failed load: a script that threw while loading, or one with no load event,
      // leaves it true (the station mostly works, so the way past stays). Only the accounting says EVERY script ran (header 6)
      const notRun = notRunNow(), a = state.accounting;
      lead.textContent += !notRun.length
        ? ' every part of StarNet loaded, so you can carry on: most of it works, but some windows (like setup’s model picker) may not until you update.'
        : ' ' + (a && a.listed ? 'only ' + a.ran + ' of ' + a.total + ' parts of StarNet are confirmed to have loaded' : notRun.length + ' part(s) of StarNet did not load')
          + ', so some of it may be missing. you can carry on, but some things may not work, and this screen will show again next time.';
      const goBtn = doc.createElement('button'); goBtn.type = 'button'; goBtn.className = 'btn bgf-continue'; goBtn.textContent = '▸ CONTINUE ANYWAY';
      goBtn.onclick = () => { try { wrap.remove(); } catch (_) {} if (!notRun.length) rememberContinue(below); };
      acts.appendChild(goBtn);
    }
    // the reasons box only when there is a reason: an old engine that ran every module has none, and showed an empty gold frame
    card.appendChild(head); card.appendChild(lead); if (why.length) card.appendChild(list); card.appendChild(pre); card.appendChild(acts);
    wrap.appendChild(card);
    doc.body.appendChild(wrap);
    return wrap;
  }

  /* The page's own verdict, for the desktop shell (header 5) and the WebKit floor job (scripts/qa/webkit-floor-boot.mjs). */
  function verdict() {
    const a = state.accounting;
    return {
      checked: state.checked, verdict: bootVerdict(), listed: !!(a && a.listed),
      total: a ? a.total : null, ran: a ? a.ran : null, seen: a ? a.seen : 0,
      notRun: notRunNow().map(n => Object.assign({}, n)), missing: state.missing.map(m => m.name),
      belowFloor: belowFloor(), floorMissing: floorMissing(), floor: FLOOR.safari, fatal: state.fired
    };
  }
  /* ONCE per page load, to the desktop shell: counts, station paths, error type names and line numbers — nothing a
     message could carry. boot_report.rs sanitizes it again and writes one "page-boot:" line to startup.log. No shell
     (a browser, the website demo) sends nothing; an older shell has no such command and its rejection is swallowed. */
  function sendReport() {
    if (state.reported) return;
    state.reported = true;
    refreshCard();   // the boot check has run: a startup card drawn before it shows its verdict now (section 4)
    try {
      const t = root.__TAURI__, core = t && t.core;
      if (!core || typeof core.invoke !== 'function') return;
      const a = state.accounting || account();
      const report = {
        total: a.listed ? a.total : 0,
        ran: a.listed ? a.ran : 0,
        notRun: a.notRun.slice(0, SENT_NOT_RUN).map(n => n.why === 'threw' ? { file: n.file, why: 'threw', kind: n.kind, line: n.line } : { file: n.file, why: n.why }),
        missing: state.missing.slice(0, 32).map(m => m.name),
        belowFloor: belowFloor()
      };
      const p = core.invoke('starnet_boot_report', { report });
      if (p && typeof p.then === 'function') p.then(null, function () {});
    } catch (_) {}
  }
  function verify() {
    try {
      state.dcl = true;
      try { account(); } catch (_) { state.accounting = null; }   // never in the way of the fatal check below
      // BELOW THE FLOOR IS SAID EVEN WHEN EVERY MODULE LOADED (support 11-14, "it will not let me click 'use this model
      // id'"): a WebKit without the floor's APIs can load every script and then fail at the first one it lacks. Setup's
      // model picker is a <dialog>: without showModal it never opens, and an engine that has no <dialog> at all draws
      // its contents inline, where "Use this model ID" does nothing. The banner names the real cause instead.
      const loaded = check();
      if (loaded && !belowFloor()) { sendReport(); return; }
      // every module ran on an engine below the floor: most of StarNet works (it did in 0.15.4), so the banner says why and
      // lets the Commander carry on instead of blocking a station that runs (audit 11-22)
      state.loadedAll = !!loaded;
      // a shared/ retry is still in flight: hold the banner until it loads (→ reload) or gives up (→ render).
      if (state.retry.pending && !state.retry.exhausted) { state.retry.deferred = true; return; }
      // the Commander already pressed CONTINUE ANYWAY for this engine on this StarNet, and every station script ran again:
      // no banner. A boot where one did not run is said each time, and leaves the kept choice as it is (header 6)
      if (state.loadedAll && !notRunNow().length && continuedBefore()) { sendReport(); return; }
      render();
      sendReport();
    } catch (_) {}
  }
  function arm() {
    const doc = root.document;
    if (!doc || typeof doc.addEventListener !== 'function') return;
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', verify);
    else verify();
  }

  /* ---- 4. STARTUP IS WATCHED (gh#203) ----
     Every module can load and the station can still never start. app.js's init() runs a chain of awaited steps (the provider
     connections, the saved station, the provider's readiness) and was called bare: a step that threw, or waited on something
     that never answered, left the boot screen on "establishing local uplink" for good. Nothing said so on screen (a rejection
     is counted, never shown) and startup.log held only the page-boot line, which says whether every module loaded, not
     whether the station started.
     app.js now names each step as it begins (step) and hands its startup here (watchStartup):
       · a startup that throws shows the startup card at once: the step it was on, the error's type name and the station file
         and line it came from;
       · a step still running after STALL_MS, longer than every wait startup allows (the save pull 2.5 s, its adopt 15 s, the
         readiness wait 20 s), shows the card naming that step, and takes it away again if the step finishes after all;
       · the desktop shell hears how startup ended, at most START_REPORTS times a page load (starnet_start_report, one
         "page-start:" line each in startup.log, src-tauri/src/start_report.rs): passed (the screen it reached, how long),
         stuck or failed, with the step's id, the error's type name, station path and line. Never a message: they carry data.
     The card is the fatal banner's (same chrome, COPY DIAGNOSTICS + RELOAD) and never stands beside it: a module that did not
     load is the cause the fatal banner already names. */
  const STALL_MS = 45000;
  const START_REPORTS = 6;
  const STEP_ID = /^[a-z][a-z0-9-]{0,23}$/;
  // stuckSince: the `since` of the step that ran past STALL_MS (STUCK is a fact of that step, whether or not a card shows)
  const start = { armed: false, settled: false, began: 0, settledAt: 0, step: '', text: '', since: 0, stalls: 0, stuckSince: 0,
    timer: 0, card: null, cardKind: '', cardPre: null, failure: null, screen: '', sent: 0 };
  function secondsOf(ms) { return (Math.max(0, ms) / 1000).toFixed(1) + ' s'; }
  function step(id, text) {
    if (start.settled) return;
    start.step = STEP_ID.test(String(id || '')) ? String(id) : 'step';
    start.text = String(text || '').slice(0, 160);
    start.since = Date.now();
    if (!start.began) start.began = start.since;
    if (start.cardKind === 'stuck') dropCard();   // the step that was stuck has moved on
    armStall();
  }
  function armStall() {
    if (!start.armed || start.settled || typeof root.setTimeout !== 'function') return;
    try { if (start.timer) root.clearTimeout(start.timer); } catch (_) {}
    const at = start.since, id = start.step;
    start.timer = root.setTimeout(function () {
      start.timer = 0;
      if (start.settled || start.step !== id || start.since !== at) return;
      start.stalls++;
      start.stuckSince = at;
      showCard('stuck');
      sendStart({ outcome: 'stuck', step: id, ms: Date.now() - at });
    }, STALL_MS);
  }
  // the error's type name ('TypeError' …), or 'Error' for anything else thrown — a bare identifier, never its message
  function thrownKind(err) {
    try { const n = err && typeof err.name === 'string' ? err.name : ''; return /^[A-Z][A-Za-z]{0,40}Error$/.test(n) ? n : 'Error'; } catch (_) { return 'Error'; }
  }
  // the first station file and line in the error's stack (V8 "at f (…/app/app.js:12:3)", WebKit "f@…/app/app.js:12:3")
  function thrownAt(err) {
    try {
      const lines = String((err && err.stack) || '').split('\n');
      for (let i = 0; i < lines.length; i++) {
        // the station path starts the frame's path (after its host, "(", "@" or a space): never the tail of another folder
        const m = /(?:^|[\/(@\s])((?:app|js|shared)\/[A-Za-z0-9_.\/-]{1,150}\.js):(\d{1,8})(?::\d+)?\)?$/.exec(lines[i].trim());
        if (m && !/(^|\/)\.\.?(\/|$)|\/\//.test(m[1])) return { file: m[1], line: parseInt(m[2], 10) || 0 };
      }
    } catch (_) {}
    return null;
  }
  function activeScreen() {
    try {
      const doc = root.document, el = doc && typeof doc.querySelector === 'function' ? doc.querySelector('.screen.active') : null;
      const id = String((el && el.id) || '');
      return /^screen-[a-z0-9-]{1,40}$/.test(id) ? id : '';
    } catch (_) { return ''; }
  }
  function failureText() {
    const f = start.failure;
    if (!f) return 'an error';
    return f.kind + (f.at ? ' at ' + f.at.file + (f.at.line ? ':' + f.at.line : '') : '');
  }
  function startupLine() {
    const label = '"' + start.step + '"' + (start.text ? ' (' + start.text + ')' : '');
    if (start.failure) return 'FAILED — ' + failureText() + ' during step ' + label;
    if (start.settled) return 'reached ' + (start.screen || 'its first screen') + ' after ' + secondsOf((start.settledAt || Date.now()) - start.began) + (start.stalls ? ' (' + start.stalls + ' step' + (start.stalls === 1 ? ' was' : 's were') + ' stuck first)' : '');
    const on = Date.now() - start.since;
    return (start.stuckSince && start.stuckSince === start.since ? 'STUCK' : 'running') + ' — step ' + label + ' for ' + secondsOf(on);
  }
  function sendStart(r) {
    if (start.sent >= START_REPORTS) return;
    start.sent++;
    try {
      const t = root.__TAURI__, core = t && t.core;
      if (!core || typeof core.invoke !== 'function') return;
      const p = core.invoke('starnet_start_report', { report: r });
      if (p && typeof p.then === 'function') p.then(null, function () {});
    } catch (_) {}
  }
  function dropCard() {
    const c = start.card;
    start.card = null; start.cardKind = ''; start.cardPre = null;
    try { if (c && c.parentNode && c.parentNode.removeChild) c.parentNode.removeChild(c); else if (c && c.remove) c.remove(); } catch (_) {}
  }
  // the card's diagnostics are the report as it stood when the card was drawn; a startup can fail before the boot check
  // runs (DOMContentLoaded), so they are drawn again once it has, and never keep saying "not run yet" after it ran
  function refreshCard() {
    try { if (start.cardPre) start.cardPre.textContent = report(); } catch (_) {}
  }
  function showCard(kind) {
    const doc = root.document;
    if (!doc || !doc.body || state.fired) return null;
    dropCard();
    const wrap = doc.createElement('div');
    wrap.id = 'bootguard-startup'; wrap.className = 'bgf'; wrap.setAttribute('role', 'alert');
    wrap.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;z-index:900;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.88);font-family:VT323,monospace;';
    const card = doc.createElement('div'); card.className = 'bgf-card';
    const head = doc.createElement('div'); head.className = 'bgf-head';
    const lead = doc.createElement('div'); lead.className = 'bgf-lead';
    const what = start.text || ('step "' + start.step + '"');
    if (kind === 'failed') {
      head.textContent = '▮ STATION FAILED TO START';
      lead.textContent = 'the app window loaded, but starting the station stopped at an error while ' + what + ': ' + failureText() + '. ' +
        'your saved station has not been changed by this screen.';
    } else {
      head.textContent = '▮ STATION STARTUP IS STUCK';
      lead.textContent = 'the app window loaded, but one step of starting the station has not finished after ' + Math.round(STALL_MS / 1000) + ' s: ' + what + '. ' +
        'starting the station normally takes seconds. your saved station has not been changed by this screen, and this card goes away on its own if the step finishes.';
    }
    const pre = doc.createElement('pre'); pre.className = 'bgf-pre'; pre.textContent = report();
    const acts = doc.createElement('div'); acts.className = 'bgf-actions';
    const copyBtn = doc.createElement('button'); copyBtn.type = 'button'; copyBtn.className = 'btn bgf-copy'; copyBtn.textContent = '⧉ COPY DIAGNOSTICS';
    copyBtn.onclick = () => {
      copyBtn.disabled = true; copyBtn.textContent = '⧉ COPYING…';
      const mine = report();
      let extra = Promise.resolve('');
      try { if (typeof Diag !== 'undefined' && Diag && Diag.fetchText) extra = Promise.resolve(Diag.fetchText()).catch(() => ''); } catch (_) {}
      extra.then(t => copyText(mine + (t ? '\n\n' + t : ''))).then(ok => {
        copyBtn.disabled = false;
        copyBtn.textContent = ok ? '✓ DIAGNOSTICS COPIED' : '⧉ COPY FAILED — SELECT THE TEXT ABOVE';
      }, () => { copyBtn.disabled = false; copyBtn.textContent = '⧉ COPY FAILED — SELECT THE TEXT ABOVE'; });
    };
    const reloadBtn = doc.createElement('button'); reloadBtn.type = 'button'; reloadBtn.className = 'btn-xl bgf-reload'; reloadBtn.textContent = '⟳ RELOAD';
    reloadBtn.onclick = () => { try { root.location.reload(); } catch (_) {} };
    acts.appendChild(copyBtn); acts.appendChild(reloadBtn);
    card.appendChild(head); card.appendChild(lead); card.appendChild(pre); card.appendChild(acts);
    wrap.appendChild(card);
    doc.body.appendChild(wrap);
    start.card = wrap; start.cardKind = kind; start.cardPre = pre;
    return wrap;
  }
  function settle(err) {
    if (start.settled) return;
    start.settled = true;
    start.settledAt = Date.now();
    try { if (start.timer) root.clearTimeout(start.timer); } catch (_) {}
    start.timer = 0;
    const ms = start.settledAt - start.began;
    if (err !== null) {
      start.failure = { kind: thrownKind(err), at: thrownAt(err) };
      showCard('failed');
      const at = start.failure.at;
      sendStart(Object.assign({ outcome: 'failed', step: start.step, ms, kind: start.failure.kind }, at ? { file: at.file, line: at.line } : {}));
      return;
    }
    if (start.cardKind === 'stuck') dropCard();
    start.screen = activeScreen();
    sendStart(Object.assign({ outcome: 'passed', step: start.step, ms, stalls: start.stalls }, start.screen ? { screen: start.screen } : {}));
  }
  // app.js hands its startup here once (a second call changes nothing): settles passed, or failed with what was thrown
  function watchStartup(p) {
    if (start.armed || !p || typeof p.then !== 'function') return false;
    start.armed = true;
    if (!start.began) start.began = Date.now();
    if (!start.since) { start.since = start.began; start.step = 'start'; }
    armStall();
    p.then(function () { settle(null); }, function (e) { settle(e === null || e === undefined ? new Error('startup failed') : e); });
    return true;
  }
  function startupState() {
    return { armed: start.armed, settled: start.settled, step: start.step, stalls: start.stalls, card: start.cardKind,
      failure: start.failure ? { kind: start.failure.kind, at: start.failure.at ? Object.assign({}, start.failure.at) : null } : null,
      screen: start.screen, reports: start.sent };
  }

  const installed = install();
  arm();

  return {
    state: () => state,
    installed, verdict, summaryLine, report, check, render, verify,
    step, watchStartup, startup: startupState, STALL_MS,
    PROBES: PROBES.map(p => ({ name: p[0], file: p[1] })),
    FLOOR, FLOOR_PROBES: FLOOR_PROBES.map(p => p[0]),
    _internals: { belowFloor, floorMissing, account, onError, onLoad, onRejection, shortPath, isStationScript, isSharedScript, reasonText, errorKind, PROBES, RETRY_WAITS, RELOAD_MAX, SENT_NOT_RUN, CONTINUE_KEY }
  };
});
