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
  const Egress = require('../../net/safe-egress.js');   // the ONE outbound boundary: classifier, one DNS answer, pinned dial
  const { swallow, note: failNote } = require('../../failopen.js');
  const RunPaths = require('../../run-paths.js');   // the run's one path decision: receipts name paths the next tool opens
  const RuntimeInfo = require('../../runtimeinfo.js');   // hostFacts: the platform phrase a tool description may state
  const { deriveReadClient } = require('./browser-workflow.js');
  const Orphans = require('./browser-orphans.js');   // #61: end only the station's OWN orphaned Chromium
  const HandoffReasons = require('../../browser-handoff.js').REASONS.slice();   // STEP-IN: browser.need_human's closed reason list
  // UNTRUSTED-CONTENT FENCE (2026-07-25): page text, snapshots, console rows and dialog messages are all
  // authored by the SITE, not the Commander. web_* has fenced since the web lane; these reads did not, so
  // the most direct "read a hostile page" path arrived raw. Same marker pair as web — one model contract.
  const { fenceExternal } = require('../fence.js');
  const LaunchIdentity = require('./browser/launch-identity.js');
  const {
    CP, CHROME_CANDIDATES, normalizeBrowserLocale, hostBrowserLocale, detectBrowserVersion,
    makeLaunchIdentity, browserVersionFrom, cleanBrandRows, makeCdpIdentity,
    allocateEphemeralPort, clamp, describeResponse, pickRefusal, explainRefusal,
    setExtraChrome, macEditingCommands, pressPlan, profileOwnerPid, needsNoSandbox,
    resolveChrome, findChrome, CdpClient, killTree, buildChromeLaunchArgs
  } = LaunchIdentity;
  const PageScripts = require('./browser/page-scripts.js');
  const {
    settleSource, settleProbeSource, SETTLE_BOOTSTRAP, SETTLE_PROBE,
    makeDownloadLedger, downloadClickReceipt,
    syntheticInputSource, SYNTHETIC_INPUT_BOOTSTRAP,
    internalMarker, jsLiteral, CLIENT_HINTS_PROBE_EXPR
  } = PageScripts;
  const { makeCdpActions } = require('./browser/cdp-actions.js');
  const { makeStreamController } = require('./browser/stream.js');
  const { makeRefTracker } = require('./browser/ref-tracker.js');
  const { makeUploadHandler } = require('./browser/upload-handler.js');

  const MAX_TEXT = 12000;
  const SETTLE_POLL_MS = 40;
  const SETTLE_QUIET_POLLS = 3;         // consecutive unchanged polls (~120ms) before we call it settled
  const SETTLE_NAV_BUDGET_MS = 8000;    // ceiling for a navigation/history move
  const SETTLE_ACTION_BUDGET_MS = 3000; // ceiling after click/type/press/scroll
  const SETTLE_EMPTY_GRACE_MS = 1500;
  const SNAP_DEFAULT = 80;              // node cap shared by browser.snapshot and stale-ref recovery
  const FIND_SCAN_CAP = 200;
  const WAIT_DEFAULT_MS = 10000;
  const WAIT_MAX_MS = 30000;
  const WAIT_POLL_MS = 150;
  const DOWNLOAD_WAIT_MS = 10000;
  const INTERCEPT_TYPES = { image: 'Image', media: 'Media', font: 'Font', stylesheet: 'Stylesheet' };
  const SETTLE_MIN_OBSERVE_MS = 400;
  const DEFAULT_PORT = Number(process.env.STARNET_BROWSER_CDP || process.env.SKYNET_BROWSER_CDP || 9347);

  function headlessRequested(env) {
    env = env || process.env;
    return /^(1|true|yes|on)$/i.test(String(env.STARNET_BROWSER_HEADLESS || env.SKYNET_BROWSER_HEADLESS || ''));
  }

  function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
  // How many browsers this process has started on each profile directory. A close that has to wait before it can remove
  // its directory reads it again after every wait: a later browser on the same directory (the web reader reuses one, and
  // starts its next browser without waiting for the last close) owns it from then on, and the close leaves it alone.
  const PROFILE_LAUNCHES = new Map();

  /* The host, normalized for COMPARISON: lowercase, IPv6 brackets off, and the FQDN root dots off. `http://localhost./`
     is the root spelling of `localhost`, and WHATWG strips that dot only for IP literals, so every name rule was one
     keystroke from a bypass (`localhost.`, `svc.internal.`, `router.lan.`, `wiki.`). The boundary's normalizeHost is
     the one place that rule lives. */
  function hostOf(u) { return Egress.normalizeHost(u.hostname); }
  // one-line delegates kept for the tests that name them: the boundary's classifier decides
  const isPrivateV4 = h => /^\d{1,3}(\.\d{1,3}){3}$/.test(String(h)) && !Egress.classifyHost(String(h)).public;
  const isPrivateV6 = h => String(h).indexOf(':') >= 0 && !Egress.classifyHost(String(h)).public;
  /* A refusal the HOST wrote (never page bytes): it does not taint the run (index.js taint observation), and its row
     says why in a few words instead of "✗ error" (registry toolSummary). */
  function hostRefusal(msg, summary) {
    const e = new Error(msg);
    e.hostAuthored = true;
    if (summary) e.toolSummary = summary;
    return e;
  }
  // the browser's URL rule (POLICIES.browser): http(s) only, and no private, loopback, intranet or metadata host
  function assertSafeUrl(raw) { return Egress.validateUrl(raw, 'browser'); }
  // every validated address ({address, family}), in DNS order; [] for an IP literal or with lookup:null
  async function resolveVerified(u, lookup, origin) {
    const dest = await Egress.resolveValidated(u, { policy: 'browser', lookup, origin });
    return dest.literal ? [] : dest.addresses;
  }
  async function assertResolvedSafe(u, lookup) { return (await resolveVerified(u, lookup))[0]; }
  async function resolveCallerUrl(u, lookup) {
    try { return await resolveVerified(u, lookup); }
    catch (e) { throw Egress.withAnswerExit(e, 'browser'); }
  }
  function proxyGuards(lookup) {
    return { validate: assertSafeUrl, resolve: u => resolveVerified(u, lookup) };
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
    let mainFrameId = null;
    const responses = new Map(), mainRequests = new Map();
    const pageKey = sid => sid || openerSession || '__root__';
    const responseKey = () => pageKey(activeSession);
    // A fragment jump and a back/forward-cache restore can reuse a document
    // without another network response. Remember only observed loader IDs.
    const documents = new Map();
    function documentResponse() {
      const key = responseKey();
      const loader = mainLoaders.get(activeSession || openerSession || '');
      return responses.get(key) || (loader && documents.get(loader)) || null;
    }
    function rememberResponse(key, loader, response) {
      responses.set(key, response);
      if (!loader) return;
      documents.set(loader, response);
      if (documents.size > 64) documents.delete(documents.keys().next().value);
    }
    function mainDocument(p, sid) {
      const frame = !sid || sid === openerSession ? mainFrameId : pageSessions.get(sid);
      return p.type === 'Document' && (!frame || !p.frameId || p.frameId === frame);
    }
    const inflight = new Set();
    const runtimeConsoleSessions = new Set();
    /* REQUEST LOG. `browser.console` already lets the agent see what the page SAID; this is what the
       page DID. Without it "the button did nothing" is unfalsifiable — you cannot tell a 401 from a
       CORS refusal from a request that was never made. Bounded like consoleLog, and deliberately
       header-free: Authorization/Cookie live in headers, and the agent does not need them to debug. */
    const NETLOG_MAX = 200;
    let netLog = [];
    const netById = new Map();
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
      // The preload needs the Page domain on this target too. Queue it
      // before the shim and resume, without waiting on a paused renderer.
      cdp.send('Page.enable', {}, sessionId).catch(e => failNote('browser.tab-page', e));
      installStationIdentity(sessionId).catch(() => {});
      installStationMetrics(sessionId).catch(() => {});
      cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: syntheticInputSource(allowPopups, inputMarker) }, sessionId).catch(() => {});
      cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: settleBootstrap }, sessionId).catch(() => {});
      pageSessions.set(sessionId, targetId);
      cdp.send('Network.enable', {}, sessionId).catch(e => failNote('browser.tab-network', e));
      wakeTabWaiters();
      cdp.send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {
        pageSessions.delete(sessionId);
        mainRequests.delete(sessionId);
        responses.delete(sessionId);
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
            expression: CLIENT_HINTS_PROBE_EXPR,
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
    const killProfileOrphans = dir => LaunchIdentity.killProfileOrphans(dir, spawn === CP.spawn);
    const waitProfileFree = dir => LaunchIdentity.waitProfileFree(dir, deps, spawn === CP.spawn, sleep);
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
      const args = [...buildChromeLaunchArgs({ launchPort, profileDir, networkProxy, chromePath, deps, headed })];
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
            mainRequests.clear(); responses.clear(); documents.clear();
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
              mainRequests.delete(p.sessionId);
              responses.delete(p.sessionId);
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
                  if (initialPageCount > 1) await actions.waitForTabCount(initialPageCount, timeoutMs);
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
            cdp.on('Network.requestWillBeSent', (p, sid) => {
              if (!p || !p.requestId) return;
              if (mainDocument(p, sid)) mainRequests.set(pageKey(sid), { id: p.requestId, loader: p.loaderId });
              // Keep document status per tab. Background traffic must not fill
              // the active page's request log or keep its auto-wait busy.
              if (pageKey(sid) !== responseKey()) return;
              requestsStarted++;
              inflight.add(p.requestId);
              const req = p.request || {};
              netRecord(p.requestId, { method: req.method || 'GET', url: req.url || '', type: p.type || '' });
            });
            cdp.on('Network.loadingFinished', (p, sid) => {
              if (!p || !p.requestId) return;
              inflight.delete(p.requestId);
              if (pageKey(sid) !== responseKey()) return;
              netRecord(p.requestId, { bytes: Math.max(0, Math.round(Number(p.encodedDataLength) || 0)), done: true });
            });
            cdp.on('Network.responseReceived', (p, sid) => {
              if (!p) return;
              const r = p.response || {};
              const key = pageKey(sid);
              if (p.requestId && key === responseKey()) netRecord(p.requestId, { status: Number(r.status) || 0, url: r.url || '', type: p.type || '' });
              if (!mainDocument(p, sid)) return;
              if (p.requestId && mainRequests.has(key) && mainRequests.get(key).id !== p.requestId) return;
              rememberResponse(key, p.loaderId, { status: Number(r.status) || 0, statusText: r.statusText || '', url: r.url || '', mimeType: r.mimeType || '', failure: null });
            });
            cdp.on('Network.loadingFailed', (p, sid) => {
              if (!p) return;
              const key = pageKey(sid);
              if (p.requestId) inflight.delete(p.requestId);
              if (p.requestId && key === responseKey()) netRecord(p.requestId, { failure: p.errorText || 'request failed', done: true });
              // A transport-level failure (DNS, refused, cert) never produces a response at all.
              const request = mainRequests.get(key);
              if (mainDocument(p, sid) && (!request || request.id === p.requestId))
                rememberResponse(key, request?.loader, { status: 0, statusText: '', url: '', mimeType: '', failure: p.errorText || 'request failed' });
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
              const key = pageKey(sid);
              if (p.type === 'BackForwardCacheRestore') {
                mainRequests.delete(key);
                responses.delete(key);
              } else if (documents.has(f.loaderId)) responses.set(key, documents.get(f.loaderId));
              else responses.delete(key);   // a new document cannot inherit the previous page's status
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
    // False once the Chromium WE started has exited (the Commander closed the station browser window, or it crashed),
    // and once no page target is left to drive (tab 0 went away with no other tab to take its place: openerLost).
    function alive() {
      if (proxyFailed || pageLost) return false;
      // our own pinned proxy stopped listening (closed/errored): the browser behind it can load nothing
      if (networkProxy && typeof networkProxy.listening === 'function' && !networkProxy.listening()) return false;
      return !(proc && procExited) && !(cdp && cdp.closed);
    }
    const isolationCheckExpr = `(() => {
      const s=${inputStateExpr};
       if(!s)return {ready:false,error:'missing synthetic input state'};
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
    })()`;
    const actions = makeCdpActions({
      connect, page, pinTab, alive, sleep, deps,
      SETTLE_POLL_MS, WAIT_DEFAULT_MS, WAIT_MAX_MS, WAIT_POLL_MS, INTERCEPT_TYPES, TARGET_GONE,
      stationMetrics, timeoutMs, navTimeoutMs,
      settleQuietPolls, settleNavBudgetMs, settleActionBudgetMs, settleEmptyGraceMs, settleMinObserveMs,
      downloadWaitMs, inputSleep, inputStateExpr, isolationCheckExpr, settleProbe, settleMarker, attachPort,
      initialProfileDir: profileDir,
      getHeaded: () => headed,
      getCdp: () => cdp,
      getNetworkProxy: () => networkProxy,
      setProxyFailed: v => { proxyFailed = v; },
      getDownloadDir: () => downloadDir,
      getDownloads: () => downloads,
      getStationIdentity: () => stationIdentity,
      clearNavTelemetry: () => { responses.delete(responseKey()); mainRequests.delete(responseKey()); netLog = []; netById.clear(); },
      inflight, runtimeConsoleSessions,
      getConsoleLog: () => consoleLog.slice(),
      getDialog: () => dialog,
      setDialog: v => { dialog = v; },
      frameSessions, pageSessions, mainLoaders, tabWaiters, chooserWaits,
      getRequestsStarted: () => requestsStarted,
      getActiveSession: () => activeSession,
      setActiveSession: v => { activeSession = v; },
      getOpenerSession: () => openerSession,
      getPageLost: () => pageLost,
      bumpTabEpoch: () => { tabEpoch++; }
    });
    const stream = makeStreamController({
      page, sleep, deps, stationMetrics,
      getHeaded: () => headed,
      getAttachPort: () => attachPort,
      getCdp: () => cdp,
      getProcExited: () => procExited,
      getActiveSession: () => activeSession,
      getOpenerSession: () => openerSession
    });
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
    // the Chromium we started, while it has not exited — never a number that may have been reused since
    function ownedPid() { return proc && proc.pid && !procExited ? proc.pid : null; }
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
    return Object.assign({}, actions, stream, { chooserEventCount: () => chooserEvents, usingPersistentProfile: onPersistent, holdsSavedSignIns, exportCookies, profileFallback: () => heldFallback, setDownloadDir, alive, ownedPid, close, consoleLog: actions.readConsoleLog, networkLog: () => netLog.map(r => Object.assign({}, r)), lastDialog: () => dialog, lastResponse: documentResponse, tabEpoch: () => tabEpoch, visible, headed, headlessFallback: wantHeaded && binIsHeadlessOnly, attachedPort: () => attachedPort, allowLocal, profileDir, lastOrphanSweep: () => lastOrphanSweep });
  }

  function makeBrowserSession(deps) {
    deps = deps || {};
    let driver = deps.driver || null;
    const injected = !!deps.driver;            // a test-injected driver never mode-switches
    const makeDriver = deps.makeDriver || makeCdpDriver;   // seam so tests can observe the headed flag
    let driverHeaded = null;                    // the REAL driver's current mode (null = none yet)
    let teardownFailure = null;                 // fail-closed latch: a possibly-live headed driver is never reusable
    let version = 0, localMode = false, localOrigin = null;
    /* navEpoch is deliberately NOT `version`. `version` bumps on every snapshot AND every navigation, so it
       cannot distinguish the two — and the difference decides whether a stale ref may be RECOVERED.
       Re-snapshotting the same page only renumbers refs, so re-finding "the Submit button" is the same
       button. A NAVIGATION replaces the document, where the same role+text is a DIFFERENT control on a
       different page — recovering across it would click something the agent never saw. So refs remember
       the epoch they were minted in, and recovery refuses across an epoch change. */
    let navEpoch = 0;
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
    const {
      refs, tabMark, syncTab, markLookedAt, requireReadTab, refFor, withRefRecovery
    } = makeRefTracker({
      getDriver: () => driver,
      getVersion: () => version,
      getNavEpoch: () => navEpoch,
      bumpDoc: () => { version++; navEpoch++; },
      readNodes: limit => readNodes(limit),
      snapDefault: SNAP_DEFAULT
    });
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
      markLookedAt(syncTab());   // the agent asked for this page: it is the one a press or scroll may now land on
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
      markLookedAt(mark);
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
      markLookedAt(mark);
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
      markLookedAt(mark);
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
    // Keep the HTTP diagnostic for the agent. A failed page's text is never source evidence.
    const pageResponse = () => {
      const r = session.lastResponse && session.lastResponse();
      const status = Number(r && r.status) || 0;
      if (status === 304 && !r.failure) return { status, failed: false, text: ' (HTTP 304, cached document)', summary: ' 304' };
      if (status === 204 || status === 205) return { status, failed: true, text: ' (HTTP ' + status + ', no page content)', summary: ' ' + status };
      return { ...describeResponse(r), status, failed: !!r?.failure || (status > 0 && (status < 200 || status >= 300) && status !== 304) };
    };
    const refused = http => http.status >= 400 && http.status < 500;   // the site answered, and may still show a page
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
    const shelfPaths = canSaveShots ? RunPaths.makeResolver({ fsp: shotFsp, pathMod: shotPath, root: shotRoot }) : null;
    const runPathsOf = (ctx) => (shelfPaths ? RunPaths.pathsFor(ctx, shelfPaths, (ctx && ctx.agentId) || 'agent') : null);
    const placeShelf = (ctx, rel) => { const p = runPathsOf(ctx); return p ? p.placeJail(rel) : rel; };
    const uploadHandler = makeUploadHandler({ deps, session, canSaveShots, shotFsp, shotPath, shotRoot, runPathsOf });
    const releaseUploads = uploadHandler.releaseUploads;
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
              summary: 'verification wall' + http.summary, isError: true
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
          const http = pageResponse();
          if (http.failed) {
            // a 401/403/404 often still shows a page (a sign-in form, a page moved to the site's own words): say so, it is still no success
            const shown = refused(http) ? String(await session.getText('').catch(e => { failNote('browser.refused-text', e); return ''; }) || '').trim().length : 0;
            return { content: shown ? 'Browser opened ' + url + http.text + suffix + '. It shows ' + shown + ' characters of text: browser.get_text gives them.' + authHint(challenge) : 'Browser could not load ' + url + http.text,
              summary: 'navigation failed' + http.summary, isError: true };
          }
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
        (a, ctx) => uploadHandler.runUpload(a, ctx)),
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
              summary: 'verification wall', isError: true
            };
          }
          const failedRead = http => ({ content: 'Cannot read this page' + http.text + '. Try another source.', summary: 'read failed' + http.summary, isError: true });
          const before = pageResponse();
          if (before.failed && !refused(before)) return failedRead(before);
          const pageText = clamp(await session.getText(a.selector || ''), MAX_TEXT);
          const after = pageResponse();
          if (after.failed && (before.status !== after.status || !pageText.trim())) return failedRead(after);
          // the warning first, then what the page shows; never a successful read (the summary is what a run is credited by)
          if (after.failed) return { ...failedRead(after), content: 'This page came back as an error' + after.text + '. What it shows:\n' + fenceExternal(pageText, 'page text from the controlled browser') };
          if (!pageText.trim()) return {
            content: a.selector ? 'No visible text matched the selector. Check the page or try reading without a selector.' :
              'The page returned no readable text. Check whether it is still loading.',
            summary: 'no readable text', isError: true
          };
          // The trace outlives this tab. A later read must prove recovery
          // independently of a previous failed navigation on another tab.
          const verified = before.status >= 200 && before.status < 300 && before.status === after.status;
          const stamp = verified ? ' (HTTP ' + after.status + ')' : ' (status unknown)';
          return { content: fenceExternal(pageText, 'page text from the controlled browser'), summary: 'read ' + pageText.length + ' chars' + stamp };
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
    uploadHandler.wrapTools(tools);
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
