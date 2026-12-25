/* node test/startup-watch.test.js — gh#203: a station startup that throws or never answers is said, on screen and to the shell.

   frontend/app/app.js used to call init() bare: a step that threw, or waited on something that never answered (a keychain
   read), left the boot screen on "establishing local uplink" for good, with no card and nothing in startup.log after the
   page-boot line. app.js now names each step (BootGuard.step) and hands its startup to BootGuard.watchStartup:
     1. a throw shows the startup card at once (the step, the error's type, the station file + line from a V8 or WebKit
        stack) and the shell gets ONE sanitized report: never the message; a card drawn before the boot check ran shows
        the check's verdict once it has
     2. a step running past STALL_MS shows the card naming the step, the shell hears "stuck", and the card goes away when
        the step moves on; the startup that then finishes reports passed, with the stall counted
     3. a clean startup shows nothing and reports passed with the screen it reached
     4. bounded: one watch per page, at most six shell reports, and the fatal banner (a module that did not load) wins
     5. app.js really hands its startup over and names its steps (the wiring, by source)
   Runs frontend/app/bootguard.js in a vm with a hand-rolled window/document (the module's own dependency budget). */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'frontend', 'app', 'bootguard.js'), 'utf8');
const APP = fs.readFileSync(path.join(ROOT, 'frontend', 'app', 'app.js'), 'utf8');

function fakeEl(tag) {
  const el = { tagName: tag.toUpperCase(), children: [], style: {}, attrs: {}, textContent: '', className: '', id: '', parentNode: null };
  el.appendChild = c => { el.children.push(c); c.parentNode = el; return c; };
  el.removeChild = c => { const i = el.children.indexOf(c); if (i >= 0) el.children.splice(i, 1); c.parentNode = null; return c; };
  el.setAttribute = (k, v) => { el.attrs[k] = v; };
  el.getAttribute = k => el.attrs[k];
  return el;
}
function textOf(el) { return (el.textContent || '') + el.children.map(textOf).join('\n'); }
function find(el, pred) { if (pred(el)) return el; for (const c of el.children) { const f = find(c, pred); if (f) return f; } return null; }

// a page whose every module loaded (readyState complete → BootGuard verifies at once and passes; opts.loading: it verifies
// at DOMContentLoaded, fired by domReady), a desktop shell whose invoke is recorded, and timers the test fires by hand
function page(opts) {
  opts = opts || {};
  const body = fakeEl('body');
  const timers = [];
  const calls = [];
  const listeners = {};
  const document = {
    readyState: opts.loading ? 'loading' : 'complete', body,
    addEventListener: (name, fn) => { (listeners[name] = listeners[name] || []).push(fn); }, createElement: fakeEl,
    querySelector: sel => sel === '.screen.active' ? (opts.screen ? { id: opts.screen } : null) : null
  };
  function HTMLDialogElement() {}
  HTMLDialogElement.prototype.showModal = function () {};
  const sandbox = {
    document, console, HTMLDialogElement,
    location: { href: 'http://127.0.0.1:8787/', reload() { sandbox.__reloaded = (sandbox.__reloaded || 0) + 1; } },
    navigator: { userAgent: 'test-ua' },
    addEventListener() {},
    structuredClone: v => JSON.parse(JSON.stringify(v)),
    crypto: { randomUUID: () => '00000000-0000-4000-8000-000000000000' },
    setTimeout: (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length; },
    clearTimeout: id => { if (timers[id - 1]) timers[id - 1].live = false; },
    __TAURI__: opts.noShell ? undefined : { core: { invoke: (cmd, args) => { calls.push({ cmd, args: JSON.parse(JSON.stringify(args || {})) }); return Promise.resolve(null); } } }
  };
  sandbox.window = sandbox;
  for (const g of ['U', 'Harness', 'Save', 'CloudSave', 'World', 'StationUI', 'Chat', 'Channels', 'Personas', 'Onboarding', 'Tutorial', 'App', 'Topbar']) {
    if (!(opts.missing || []).includes(g)) sandbox[g] = {};
  }
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox, { filename: 'bootguard.js' });
  const guard = sandbox.BootGuard;
  return {
    guard, body, calls, sandbox,
    starts: () => calls.filter(c => c.cmd === 'starnet_start_report').map(c => c.args.report),
    card: () => find(body, e => e.id === 'bootguard-startup'),
    domReady: () => { document.readyState = 'interactive'; (listeners.DOMContentLoaded || []).forEach(fn => fn()); },
    fatal: () => find(body, e => e.id === 'bootguard-fatal'),
    // fire the newest live stall timer (the one armed for the current step)
    stall: () => { const t = timers.filter(x => x.live && x.ms === guard.STALL_MS).pop(); A.ok(!!t, 'a stall timer is armed for the step'); if (t) { t.live = false; t.fn(); } }
  };
}
const tick = () => new Promise(r => setImmediate(r));
// an error the way each engine prints its stack
function v8Error(kind, file, line) {
  const e = new (globalThis[kind] || Error)('the user\'s sk-SECRET key failed');
  e.stack = kind + ': the user\'s sk-SECRET key failed\n    at reconcileWith (http://127.0.0.1:8787/' + file + ':' + line + ':17)\n    at async init (http://127.0.0.1:8787/app/app.js:6702:13)';
  return e;
}

(async () => {
  /* 1 — a throw */
  {
    const t = page({ screen: 'screen-boot' });
    t.guard.step('keys', 'reading your provider connections');
    t.guard.step('save', 'reading your saved station');
    A.eq(t.guard.watchStartup(Promise.reject(v8Error('TypeError', 'app/cloudsave.js', 930))), true, 'the startup is watched');
    await tick(); await tick();
    const card = t.card();
    A.ok(!!card, 'a startup that throws shows the startup card at once');
    const text = card ? textOf(card) : '';
    A.ok(text.includes('STATION FAILED TO START'), 'it says the station failed to start: ' + text.split('\n')[0]);
    A.ok(text.includes('while reading your saved station: TypeError at app/cloudsave.js:930'), 'it names the step and where the error came from');
    A.ok(!text.includes('sk-SECRET') || text.indexOf('sk-SECRET') > text.indexOf('STARNET BOOT GUARD'), 'the lead never carries the message');
    A.ok(!!find(card, e => e.className === 'btn-xl bgf-reload') && !!find(card, e => e.className === 'btn bgf-copy'), 'it offers RELOAD and COPY DIAGNOSTICS (the fatal banner\'s own keys)');
    const reload = find(card, e => e.className === 'btn-xl bgf-reload');
    reload.onclick();
    A.eq(t.sandbox.__reloaded, 1, 'RELOAD reloads the page');
    const r = t.starts();
    A.eq(r.length, 1, 'the shell hears one startup report');
    A.eq([r[0].outcome, r[0].step, r[0].kind, r[0].file, r[0].line], ['failed', 'save', 'TypeError', 'app/cloudsave.js', 930], 'failed, the step, the type, the station file and line');
    A.ok(Number.isInteger(r[0].ms) && r[0].ms >= 0, 'and how long startup ran');
    A.ok(!/SECRET/.test(JSON.stringify(r)), 'never the message');
    A.ok(t.guard.report().includes('startup:        FAILED — TypeError at app/cloudsave.js:930 during step "save" (reading your saved station)'), 'the copied diagnostics say it: ' + t.guard.report().split('\n').find(l => /^startup:/.test(l)));
    A.eq(t.guard.startup().failure, { kind: 'TypeError', at: { file: 'app/cloudsave.js', line: 930 } }, 'startup() reads the same failure');
  }
  {
    // WebKit (the Mac app's engine) prints "fn@url:line:col"; a host path in front never becomes part of the station path
    const cases = [
      ['init@tauri://localhost/app/app.js:6702:13\nglobal code@tauri://localhost/app/app.js:6830:15', { file: 'app/app.js', line: 6702 }],
      ['TypeError: x\n    at f (https://starnetos.com/webapp/app/world.js:1616:9)', { file: 'app/world.js', line: 1616 }],
      ['TypeError: x\n    at f (http://127.0.0.1:8787/node_modules/thing/app.js:1:1)', null],
      ['TypeError: x\n    at f (http://127.0.0.1:8787/app/../secret.js:1:1)', null]
    ];
    for (const [stack, want] of cases) {
      const t = page({});
      t.guard.step('station', 'opening the station');
      const e = new TypeError('x'); e.stack = stack;
      t.guard.watchStartup(Promise.reject(e));
      await tick(); await tick();
      A.eq(t.guard.startup().failure.at, want, 'the station file and line from: ' + stack.split('\n')[0].slice(0, 60));
    }
    const t = page({});
    t.guard.step('keys', 'reading your provider connections');
    t.guard.watchStartup(Promise.reject('a bare string'));
    await tick(); await tick();
    A.eq([t.starts()[0].kind, 'file' in t.starts()[0]], ['Error', false], 'a thrown non-error is an "Error" with no file');
  }
  {
    // a startup that fails before DOMContentLoaded (32 ms in, live): the card is drawn before the boot check has run
    const t = page({ screen: 'screen-boot', loading: true });
    t.guard.step('save', 'reading your saved station');
    t.guard.watchStartup(Promise.reject(v8Error('TypeError', 'app/save.js', 252)));
    await tick(); await tick();
    const pre = t.card() ? find(t.card(), e => e.className === 'bgf-pre') : null;
    A.ok(!!pre && /^boot check:\s+not run yet$/m.test(pre.textContent), 'a card drawn before the boot check says it has not run yet');
    t.domReady();
    const line = pre ? (pre.textContent.split('\n').find(l => /^boot check:/.test(l)) || '') : '';
    A.ok(!!line && !/not run yet/.test(line), 'once the boot check runs, the card shows its verdict: ' + line);
    A.ok(!!pre && pre.textContent.includes('startup:        FAILED — TypeError at app/save.js:252 during step "save"'), '...and still the failure');
    A.eq(t.calls.filter(c => c.cmd === 'starnet_boot_report').length, 1, 'the shell still hears one boot report');
  }

  /* 2 — a stall, then the startup moves on */
  {
    const t = page({ screen: 'screen-game' });
    t.guard.step('keys', 'reading your provider connections');
    let finish;
    t.guard.watchStartup(new Promise(r => { finish = r; }));
    A.ok(!t.card(), 'nothing is shown while a step is inside its bound');
    A.eq(t.guard.STALL_MS, 45000, 'the bound is 45 s: past every wait startup allows (2.5 s pull, 15 s adopt, 20 s readiness)');
    t.stall();
    const card = t.card();
    A.ok(!!card && textOf(card).includes('STATION STARTUP IS STUCK') && textOf(card).includes('has not finished after 45 s: reading your provider connections'), 'a step past its bound shows the card naming the step');
    A.eq(t.starts().map(r => [r.outcome, r.step]), [['stuck', 'keys']], 'the shell hears "stuck" with the step');
    A.ok(t.guard.report().includes('startup:        STUCK — step "keys" (reading your provider connections) for'), 'the diagnostics say STUCK');
    const stuckPre = card ? find(card, e => e.className === 'bgf-pre') : null;
    A.ok(!!stuckPre && stuckPre.textContent.includes('startup:        STUCK — step "keys"'), 'and so does the card\'s own copy of them (drawn with the card, never "running" under a STUCK head)');
    t.guard.step('save', 'reading your saved station');
    A.ok(!t.card(), 'the card goes away when the stuck step moves on');
    finish();
    await tick(); await tick();
    const r = t.starts();
    A.eq(r.length, 2, 'then one more report when startup finishes');
    A.eq([r[1].outcome, r[1].step, r[1].stalls, r[1].screen], ['passed', 'save', 1, 'screen-game'], 'passed, on the screen it reached, with the stall counted');
    A.ok(!t.card(), 'no card on a startup that finished');
  }

  /* 3 — a clean startup */
  {
    const t = page({ screen: 'screen-connect' });
    t.guard.step('keys', 'x'); t.guard.step('resume', 'opening the RESUME screen');
    t.guard.watchStartup(Promise.resolve());
    await tick(); await tick();
    A.ok(!t.card(), 'a clean startup shows nothing');
    A.eq(t.starts().map(r => [r.outcome, r.step, r.stalls, r.screen]), [['passed', 'resume', 0, 'screen-connect']], 'and reports passed with its screen');
    A.ok(/startup:        reached screen-connect after \d+\.\d s$/m.test(t.guard.report()), 'the diagnostics say where it got to');
    const bare = page({ noShell: true });
    bare.guard.watchStartup(Promise.resolve());
    await tick(); await tick();
    A.eq(bare.calls.length, 0, 'a browser (no desktop shell) sends nothing');
    const unwatched = page({});
    A.ok(!/startup:/.test(unwatched.guard.report()), 'a page that never handed a startup over has no startup line it cannot back');
  }

  /* 4 — bounded */
  {
    const t = page({});
    t.guard.step('keys', 'x');
    A.eq(t.guard.watchStartup(new Promise(() => {})), true, 'the first hand-over is watched');
    const second = Promise.reject(new Error('x')); second.catch(() => {});
    A.eq(t.guard.watchStartup(second), false, 'a second one changes nothing');
    for (let i = 0; i < 9; i++) { t.stall(); t.guard.step('s' + i, 'step ' + i); }
    A.eq(t.starts().length, 6, 'at most six startup reports a page load, however many steps stall');
    const f = page({ missing: ['World'] });
    A.ok(!!f.fatal(), 'a page missing a module has the fatal banner');
    f.guard.step('keys', 'x');
    f.guard.watchStartup(Promise.reject(new TypeError('x')));
    await tick(); await tick();
    A.ok(!f.card(), 'the startup card never stands beside the fatal banner');
    const g = page({});
    g.guard.step('keys', 'x');
    g.guard.watchStartup(new Promise(() => {}));
    g.stall();
    A.ok(!!g.card(), 'a stuck card is up');
    g.guard.render();
    A.ok(!!g.fatal() && !g.card(), 'when the fatal banner renders, it takes the startup card down');
  }

  /* 5 — app.js hands its startup over and names its steps */
  {
    A.ok(!/^\s*init\(\);\s*$/m.test(APP), 'init() is no longer called bare');
    A.ok(/const started = init\(\);\s*\n\s*if \(typeof BootGuard !== 'undefined' && BootGuard && BootGuard\.watchStartup\) BootGuard\.watchStartup\(started\);/.test(APP), 'its startup goes to BootGuard.watchStartup');
    const body = APP.slice(APP.indexOf('  async function init() {'), APP.indexOf('  /* STARTUP IS WATCHED (gh#203). init() was called bare'));
    const steps = (body.match(/bootStep\('([a-z-]+)'/g) || []).map(s => s.slice(10, -1));
    A.eq(steps, ['engine', 'keys', 'scripts', 'interface', 'journal', 'save', 'readiness', 'station', 'models', 'station', 'resume', 'first-run'], 'every awaited step of init() names itself, in order');
    A.ok(body.indexOf("bootStep('engine'") < body.indexOf('await window.__STARNET_ENGINE_READY__') && body.indexOf('await window.__STARNET_ENGINE_READY__') < body.indexOf("bootStep('keys'"), 'the desktop engine wait is a named step of its own, before the provider connections');
    A.ok(body.indexOf("bootStep('keys'") < body.indexOf('await Harness.init()') && body.indexOf("bootStep('save'") < body.indexOf('await CloudSave.reconcile(') && body.indexOf("bootStep('readiness'") < body.indexOf('await savedCanResume('), 'each step is named before its wait');
    A.ok(/readyState === 'loading'\) await new Promise\(done => document\.addEventListener\('DOMContentLoaded'/.test(body) && body.indexOf('DOMContentLoaded') < body.indexOf('StationUI.init()'), 'no window opens before every script of the page is there (startup-late-scripts.e2e drives it)');
  }

  A.report('startup-watch.test');
})().catch(e => { console.error(e); process.exit(1); });
