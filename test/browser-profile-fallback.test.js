/* node test/browser-profile-fallback.test.js — a run that loses the durable station profile to the STATION BROWSER
   (the shared browser the Commander has open, sidecar/browser-view.js) browses on a temporary profile. It must not
   error, must not wait out the 8 s profile wait, and must never close the Commander's browser.

   Against another RUN (Andrew's ruling 2026-11-30, SIGNED-OUT FALLBACK): the run waits, then browses in a fresh
   SIGNED-OUT browser on its own temporary profile and is TOLD so. The intent of the old pin stands — two runs never
   silently swap account identity — and is now kept by giving the loser NO identity and saying so, instead of refusing:
     · no cookie or saved sign-in is copied (seedCookies is never the station's), and never the durable folder;
     · the first tool result and every navigate carry the signed-out note;
     · it is the host's opt-in (index.js per-run browsers): without it, and for browser.login, the old refusal stands;
     · once signed out the run stays signed out (no swap back mid-run).
   makeDriver SEAM (not an injected driver) so profileDeps() — and therefore the lease — really runs. */
'use strict';
const A = require('./_assert.js');
const { makeBrowserTools } = require('../sidecar/tools/builtin/browser.js');

const NOTE = /Signed out: the station's signed-in browser was busy with another run, so this ran in a fresh signed-out browser \(no cookies, no saved sign-ins\)\./;

function fakeDriver(extra) {
  return Object.assign({
    navigate: async u => u, snapshot: async () => [], back: async () => '', forward: async () => '',
    getText: async () => 'text', tabs: async () => [{ index: 0, active: true, title: 'blank', url: 'about:blank' }], consoleLog: () => [], networkLog: () => [],
    challengeStatus: async () => ({ challenged: false }),
    usingPersistentProfile: () => false, close: async () => {}
  }, extra || {});
}
const tool = (B, name) => B.tools.find(t => t.name === name);
// a run-private browser as index.js builds it: its own removable folder, and the host's opt-in
const runRig = (extra) => Object.assign({ lookup: null, profileWaitMs: 0, profileDir: 'C:/tmp/starnet-browser-1-runB', cleanupProfile: true, signedOutFallback: true }, extra || {});

(async () => {
  // 1. lost to the station browser → temporary profile, at once
  {
    const built = [];
    const B = makeBrowserTools({
      makeDriver: d => { built.push(d); return fakeDriver(); }, lookup: null,
      persistentProfile: { dir: 'C:/tmp/profile', acquire: () => false, release: () => {}, fallback: () => true }
    });
    const t0 = Date.now();
    await B.session.waitForProfile();
    A.ok(Date.now() - t0 < 1000, 'no 8 s wait when the station browser holds the profile');
    const url = await B.session.navigate('https://example.com/');
    A.eq(url, 'https://example.com/', 'the run browses');
    A.eq(!!built[0].profileIsPersistent, false, 'on a TEMPORARY profile (it never touches the one the Commander has open)');
    A.ok(built[0].profileDir !== 'C:/tmp/profile', 'and never the durable profile directory');
  }
  // 2. lost to another RUN, WITHOUT the host's opt-in (the station's own browser, older hosts) → the refusal stands
  {
    const B = makeBrowserTools({
      makeDriver: () => fakeDriver(), lookup: null, profileWaitMs: 0,
      persistentProfile: { dir: 'C:/tmp/profile', acquire: () => false, release: () => {}, fallback: () => false }
    });
    let err = ''; try { await B.session.navigate('https://example.com/'); } catch (e) { err = e.message; }
    A.ok(/in use by another agent run/.test(err), 'no opt-in: another run holding it → refused, saved logins not replaced');
    let viaTool = ''; try { await tool(B, 'browser.tabs').run({}, {}); } catch (e) { viaTool = e.message; }
    A.ok(/in use by another agent run/.test(viaTool), 'no opt-in: the tool path refuses too');
  }
  // 3. lost to another RUN, run-private browser (the host opted in) → SIGNED OUT, said, nothing copied
  {
    const built = [];
    let acquires = 0;
    let seedAsked = 0;
    const lease = { dir: 'C:/tmp/profile', acquire: () => { acquires++; return false; }, release: () => {}, fallback: () => false,
      seedCookies: () => { seedAsked++; return [{ name: 'session', value: 'secret', domain: 'example.com' }]; } };
    const B = makeBrowserTools(runRig({ makeDriver: d => { built.push(d); return fakeDriver(); }, persistentProfile: lease, seedCookies: () => [{ name: 'x', value: 'y' }] }));
    const first = await tool(B, 'browser.tabs').run({}, {});
    A.eq(built.length, 1, 'the run browses instead of refusing');
    A.eq(built[0].profileIsPersistent, false, 'not on the durable profile');
    A.eq(built[0].profileDir, 'C:/tmp/starnet-browser-1-runB', 'on its OWN per-run folder');
    A.eq(built[0].cleanupProfile, true, 'which is removed when its browser closes');
    A.eq(built[0].seedCookies, null, 'no sign-in is copied in (not even a host-level seedCookies)');
    A.eq(seedAsked, 0, 'the station\'s saved sign-ins are never even read');
    A.ok(NOTE.test(first.content), 'the first result says it ran signed out: ' + first.content);
    const second = await tool(B, 'browser.tabs').run({}, {});
    A.ok(!NOTE.test(second.content), 'said once, not on every read');
    const nav = await tool(B, 'browser.navigate').run({ url: 'https://example.com/' }, {});
    A.ok(NOTE.test(nav.content), 'every navigate repeats it: ' + nav.content);
    A.eq((nav.content.match(/Signed out:/g) || []).length, 1, 'once per navigate, never doubled');
    A.eq(B.session.evalAllowed().ok, true, 'nothing to steal here, so browser.eval is the ordinary-temporary-profile answer');
    const before = acquires;
    await tool(B, 'browser.tabs').run({}, {});
    A.eq(acquires, before, 'sticky: a signed-out run does not wait or reach for the durable profile again');
  }
  // 4. sticky: the lease frees mid-run → the run stays signed out (no swap back), even on a NEW browser
  {
    const built = [];
    let held = true;
    const lease = { dir: 'C:/tmp/profile', acquire: () => !held, release: () => {}, fallback: () => false };
    let alive = true;
    const B = makeBrowserTools(runRig({ makeDriver: d => { built.push(d); return fakeDriver({ alive: () => alive }); }, persistentProfile: lease }));
    await tool(B, 'browser.tabs').run({}, {});
    held = false; alive = false;   // the other run finished, and this run's browser died
    const again = await tool(B, 'browser.tabs').run({}, {});
    A.eq(built.length, 2, 'a new browser started for the dead one');
    A.eq([built[1].profileIsPersistent, built[1].profileDir], [false, 'C:/tmp/starnet-browser-1-runB'], 'still signed out, still its own folder');
    A.ok(NOTE.test(again.content), 'and the new browser says so too');
  }
  // 5. browser.login still refuses while another run holds the profile (a sign-in on a throwaway profile would be lost)
  {
    const built = [];
    const lease = { dir: 'C:/tmp/profile', acquire: () => false, release: () => {}, fallback: () => false };
    const B = makeBrowserTools(runRig({ makeDriver: d => { built.push(d); return fakeDriver(); }, persistentProfile: lease, attendedLogin: { prompt: async () => 'once' } }));
    await tool(B, 'browser.tabs').run({}, {});   // already signed out
    let err = ''; try { await tool(B, 'browser.login').run({ url: 'https://example.com/login' }, {}); } catch (e) { err = e.message; }
    A.ok(/in use by another agent run/.test(err), 'login on a busy profile: refused as before (' + err + ')');
    const unattended = makeBrowserTools(runRig({ makeDriver: () => fakeDriver(), persistentProfile: lease }));
    let err2 = ''; try { await tool(unattended, 'browser.login').run({ url: 'https://example.com/login' }, {}); } catch (e) { err2 = e.message; }
    A.ok(/unattended run cannot open a login window/.test(err2), 'an unattended run: login refused as before');
  }
  // 6. the opt-in never goes signed out onto a folder it cannot own: no per-run folder, or the durable one itself
  {
    const lease = { dir: 'C:/tmp/profile', acquire: () => false, release: () => {}, fallback: () => false };
    for (const [label, extra] of [['no per-run folder', { profileDir: undefined }], ['the durable folder', { profileDir: 'C:/tmp/profile' }], ['a folder it does not remove', { cleanupProfile: false }]]) {
      const B = makeBrowserTools(runRig(Object.assign({ makeDriver: () => fakeDriver(), persistentProfile: lease }, extra)));
      let err = ''; try { await tool(B, 'browser.tabs').run({}, {}); } catch (e) { err = e.message; }
      A.ok(/in use by another agent run/.test(err), label + ': refused, never signed out there');
    }
  }
  // 7. two runs at once, both losing to a third → each completes, each on its own folder, each told
  {
    const lease = { dir: 'C:/tmp/profile', acquire: () => false, release: () => {}, fallback: () => false };
    const builtB = [], builtC = [];
    const Bq = makeBrowserTools(runRig({ makeDriver: d => { builtB.push(d); return fakeDriver(); }, persistentProfile: lease, profileWaitMs: 200, profileDir: 'C:/tmp/run-B' }));
    const Cq = makeBrowserTools(runRig({ makeDriver: d => { builtC.push(d); return fakeDriver(); }, persistentProfile: lease, profileWaitMs: 200, profileDir: 'C:/tmp/run-C' }));
    const [rb, rc] = await Promise.all([tool(Bq, 'browser.tabs').run({}, {}), tool(Cq, 'browser.tabs').run({}, {})]);
    A.ok(NOTE.test(rb.content) && NOTE.test(rc.content), 'both complete, both told they ran signed out');
    A.eq([builtB[0].profileDir, builtC[0].profileDir], ['C:/tmp/run-B', 'C:/tmp/run-C'], 'each on its own folder');
  }
  // 8. free → the durable profile, opt-in or not (unchanged)
  {
    for (const optIn of [false, true]) {
      const built = [];
      const B = makeBrowserTools(Object.assign({
        makeDriver: d => { built.push(d); return fakeDriver(); }, lookup: null,
        persistentProfile: { dir: 'C:/tmp/profile', acquire: () => true, release: () => {}, fallback: () => true }
      }, optIn ? { profileDir: 'C:/tmp/run-A', cleanupProfile: true, signedOutFallback: true } : {}));
      const out = await tool(B, 'browser.navigate').run({ url: 'https://example.com/' }, {});
      A.eq(built[0].profileIsPersistent, true, 'a free profile is taken as before (opt-in ' + optIn + ')');
      A.eq(built[0].profileDir, 'C:/tmp/profile', 'the durable directory');
      A.ok(!/Signed out/.test(out.content), 'and nothing says signed out');
    }
  }
  A.report('browser-profile-fallback.test');
})().catch(e => { console.log('FAIL: browser-profile-fallback.test threw - ' + (e && e.stack || e)); process.exit(1); });
