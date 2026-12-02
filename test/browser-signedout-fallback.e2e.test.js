/* node test/browser-signedout-fallback.e2e.test.js — the SIGNED-OUT FALLBACK on a REAL Chrome (Andrew's ruling 2026-11-30).

   Scheduled and parallel runs used to wait ~8 s for the station's signed-in browser profile, then REFUSE. Now a run whose
   profile is held by ANOTHER RUN past the wait browses in a fresh signed-out browser and is told so. On real headless Chrome
   against a local "shop" that sets a login cookie and answers /me with the cookies it received (so every assertion is what
   the SITE saw):
     · lease free: the run takes the signed-in profile (unchanged) and the shop sees it signed in;
     · lease busy: two runs at once each complete, signed out (the shop sees no cookie), each on its own temporary folder,
       each told so in its first result; both folders are gone when their browsers close;
     · the holder's open tab and account are untouched throughout: same page, same tab count, still signed in;
     · the durable profile folder is never opened by the signed-out runs (no second Chrome on it).
   Real driver, real session, real tools wrapper. Skipped where this machine has no Chrome. */
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const A = require('./_assert.js');
const { makeBrowserTools, _internals: Browser } = require('../sidecar/tools/builtin/browser.js');
const Orphans = require('../sidecar/tools/builtin/browser-orphans.js');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const NOTE = /Signed out: the station's signed-in browser was busy with another run, so this ran in a fresh signed-out browser \(no cookies, no saved sign-ins\)\./;

function shop() {
  const server = http.createServer((req, res) => {
    if (req.url === '/login') res.setHeader('Set-Cookie', ['session=1; Path=/; HttpOnly', 'lasting=1; Path=/; Max-Age=31536000; HttpOnly']);
    res.setHeader('Content-Type', 'text/plain');
    const seen = String(req.headers.cookie || 'nothing').split('; ').sort().join('; ');
    res.end(req.url === '/login' ? 'signed in' : 'cookies: ' + seen);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ url: p => 'http://127.0.0.1:' + server.address().port + p, close: () => new Promise(r => { server.closeAllConnections(); server.close(r); }) })));
}

(async () => {
  if (!Browser.resolveChrome(false)) { console.log('SKIP: browser-signedout-fallback.e2e (no Chrome on this machine)'); return; }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-signedout-'));
  const s = await shop();
  const durable = path.join(root, 'durable');
  let holder = null;
  // the index.js lease (browserProfileLeaseFor) for runs: no station browser here, so fallback() is never true
  const lease = id => ({
    dir: durable,
    acquire: () => { if (holder && holder !== id) return false; holder = id; return true; },
    fallback: () => false,
    seedCookies: () => { throw new Error('a signed-out run must never read the saved sign-ins'); },
    release: () => { if (holder === id) holder = null; }
  });
  // a run-private browser as index.js builds it (runBrowserDeps): its own folder, removed at close, and the opt-in
  const rig = id => ({ forceHeadless: true, syntheticInputOnly: true, cdpPort: 0, networkProxy: false, lookup: null, timeoutMs: 20000,
    profileDir: path.join(root, 'temp-' + id), cleanupProfile: true, persistentProfile: lease(id), signedOutFallback: true, profileWaitMs: 300 });
  const text = async B => String(await B.session.getText()).trim();
  const getText = B => B.tools.find(t => t.name === 'browser.get_text').run({}, {});
  try {
    // ---- 1. lease free: run A takes the signed-in profile, signs in, and leaves its tab open ----
    const runA = makeBrowserTools(rig('A'));
    await runA.session.waitForProfile(null, { signedOut: true });
    A.eq(holder, 'A', 'lease free: run A holds the signed-in profile');
    await runA.session.navigate(s.url('/login'), { local: true });
    await runA.session.navigate(s.url('/me'), { local: true });
    A.eq(await text(runA), 'cookies: lasting=1; session=1', 'run A is signed in on the durable profile');
    A.ok(!fs.existsSync(path.join(root, 'temp-A')), 'run A is on the durable profile, not a temporary one');
    const tabsA = (await runA.session.tabs()).map(t => t.url);

    // ---- 2. two runs at once while A holds it: each completes, signed out, told, on its own folder ----
    const runB = makeBrowserTools(rig('B'));
    const runC = makeBrowserTools(rig('C'));
    const [firstB, firstC] = await Promise.all([getText(runB), getText(runC)]);
    A.ok(NOTE.test(firstB.content), 'run B ran, and its first result says signed out: ' + firstB.content.slice(-200));
    A.ok(NOTE.test(firstC.content), 'run C ran, and its first result says signed out');
    A.eq(holder, 'A', 'neither took the lease from A');
    await Promise.all([runB.session.navigate(s.url('/me'), { local: true }), runC.session.navigate(s.url('/me'), { local: true })]);
    A.eq(await text(runB), 'cookies: nothing', 'the shop sees run B signed out: no cookie crossed');
    A.eq(await text(runC), 'cookies: nothing', 'the shop sees run C signed out: no cookie crossed');
    A.ok(fs.existsSync(path.join(root, 'temp-B')) && fs.existsSync(path.join(root, 'temp-C')), 'each browses on its own temporary folder');
    const onDurable = Orphans.profileProcesses(await Orphans.makeProcessLister({})(), durable).filter(p => p.browser);
    A.eq(onDurable.length, 1, 'only run A\'s Chrome is on the durable profile');
    // a sign-in made in the signed-out browser stays there and leaves with it
    await runB.session.navigate(s.url('/login'), { local: true });
    await runB.session.navigate(s.url('/me'), { local: true });
    A.eq(await text(runB), 'cookies: lasting=1; session=1', 'run B can sign in to its own throwaway browser');
    await Promise.all([runB.session.close(), runC.session.close()]);
    await sleep(300);
    A.ok(!fs.existsSync(path.join(root, 'temp-B')) && !fs.existsSync(path.join(root, 'temp-C')), 'both temporary folders are removed when the runs end');

    // ---- 3. run A's tab and account are untouched ----
    A.eq((await runA.session.tabs()).map(t => t.url), tabsA, 'run A\'s open tab is where it was, and no tab was added');
    await runA.session.navigate(s.url('/me'), { local: true });
    A.eq(await text(runA), 'cookies: lasting=1; session=1', 'run A is still signed in as itself: nothing run B signed in to reached it');
    await runA.session.close();
    A.eq(holder, null, 'run A let go of the lease');

    // ---- 4. lease free again: the next run is signed in, unchanged ----
    const runD = makeBrowserTools(rig('D'));
    const firstD = await getText(runD);
    A.ok(!NOTE.test(firstD.content), 'a free lease: no signed-out note');
    await runD.session.navigate(s.url('/me'), { local: true });
    A.eq(await text(runD), 'cookies: lasting=1; session=1', 'run D is signed in on the durable profile');
    await runD.session.close();
  } finally {
    await s.close();
    await sleep(500);
    try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) {}
  }
  A.report('browser-signedout-fallback.e2e');
  process.exit(process.exitCode || 0);
})().catch(e => { console.log('FAIL: browser-signedout-fallback.e2e threw - ' + (e && e.stack || e)); process.exit(1); });
