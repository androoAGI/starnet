/* node test/launch-overlap.test.js -- LAUNCH OVERLAP (2026-11-30).
   A desktop launch used to run engine boot (~2.3 s warm, 22 s cold), THEN build the window, THEN load the page.
   Now the window builds while the engine boots. This file proves two things:
   1. the desktop setup starts the engine on its own thread before building the window, and the guardian and the
      tray poller start only after that first start (a guardian racing it would spawn a second child);
   2. the REAL init script (extracted from main.rs, run in a vm) holds every engine-bound fetch until the engine
      first answers, passes other fetches straight through, rejects an aborted wait at once, and becomes the old
      pass-through after the first answer; and the page's init() awaits the same promise before Harness.init. */
'use strict';
const { readTauriSource, readTauriMain } = require('./helpers/tauri-source.js');
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const mainOnly = readTauriMain();
const mainRs = readTauriSource();
const appJs = fs.readFileSync(path.join(root, 'frontend', 'app', 'app.js'), 'utf8');

// ---- 1. setup order ----
const setup = mainOnly.slice(mainOnly.indexOf('\nfn main() {'));
const startAt = setup.indexOf('start_engine_beside_window(app.handle().clone(), launched_for_terminal);');
const windowAt = setup.indexOf('build_main_window(app.handle(), None)');
A.ok(startAt > 0, 'setup starts the engine through start_engine_beside_window');
A.ok(windowAt > startAt, 'the engine start is kicked off BEFORE the window is built');
A.ok(!/if !spawn_sidecar_with_retry\(/.test(setup), 'setup no longer blocks on the first engine start');
A.ok(!/spawn_guardian\(/.test(setup) && !/spawn_tray_updater\(/.test(setup), 'setup starts neither the guardian nor the tray poller itself');
const starter = A.fnBody(mainRs, 'fn start_engine_beside_window(');
A.ok(/std::thread::spawn\(move \|\|/.test(starter), 'the first engine start runs on its own thread');
A.ok(/if !spawn_sidecar_with_retry\(&app, &state\) \{[\s\S]*?shutting_down\.load[\s\S]*?return;[\s\S]*?kill_sidecar\(\)[\s\S]*?EXIT_START_CANCELLED[\s\S]*?std::process::exit\(0\)/.test(starter),
  'Cancel stops the engine and exits (terminal starts with EXIT_START_CANCELLED); a quit already under way owns the exit');
const guardianAt = starter.indexOf('spawn_guardian(app.clone())');
const trayAt = starter.indexOf('spawn_tray_updater(app.clone())');
A.ok(guardianAt > starter.indexOf('if !spawn_sidecar_with_retry(') && trayAt > guardianAt, 'the guardian, then the tray poller, start only after the first start came up');
// THE KEYCHAIN NEVER HOLDS THE WINDOW (b9a241fc, gh#203): a Mac can hold a keychain read behind an unlock question. Read in setup
// it left no window and an empty startup.log; read here the window stands, and startup.log says what the start waits on.
A.ok(!/migrate_\w+_from_plaintext\(|keyring|\bread_\w*(key|token)\w*\(/.test(setup.slice(0, windowAt).replace(/\/\/[^\n]*/g, '')), 'setup reads no saved key before the window is built');
const watchAt = starter.indexOf('with_keychain_watch(&state, ||');
A.ok(watchAt > 0 && watchAt < starter.indexOf('migrate_channel_tokens_from_plaintext(&state.workspaces)') &&
  starter.indexOf('migrate_credits_token_from_plaintext(&state.workspaces)') < starter.indexOf('if !spawn_sidecar_with_retry('), 'the one-time token sweeps run on the engine thread, watched, before the engine is given its keys');
A.ok(/with_keychain_watch\(state, \|\| sidecar_command\(state, &entry, &node\)\)/.test(A.fnBody(mainRs, 'pub(crate) fn spawn_sidecar(')), 'and so is every read of the keys an engine is started with');
A.ok(/PageLoadEvent::Started \{\s*note_page_load\(/.test(A.fnBody(mainRs, 'fn build_main_window(')), 'startup.log counts every later load of the page (7f43bdba)');
const retry = A.fnBody(mainRs, 'fn spawn_sidecar_with_retry(');
A.ok(/if listening \{\s*return true;\s*\}[\s\S]{0,600}?shutting_down\.load\(Ordering::SeqCst\)[\s\S]{0,200}?return false;[\s\S]*?show_startup_failure_dialog/.test(retry),
  'a quit while the engine boots never shows the Retry/Cancel box');

// ---- 2. the real init script, run ----
const m = mainRs.match(/fn webview_init_script\(port: u16, api_token: &str\) -> String \{[\s\S]*?let init = format!\(\s*"((?:[^"\\]|\\.)*)"\s*\);/);
A.ok(!!m, 'the init script format string is found');
const PORT = 54321, API = 'http://127.0.0.1:' + PORT;
const script = m[1].replace(/\{port\}/g, String(PORT)).replace(/\{api_token\}/g, 'tok').replace(/\{\{/g, '{').replace(/\}\}/g, '}');

function harness() {
  const calls = [];
  let engineUp = false, silent = false;   // silent: the engine's port takes the question and never answers it
  const timers = [], limits = [];
  let clock = 1000, healthLatency = 0;   // a fake clock: a busy engine's health answer takes `healthLatency` ms
  const sandbox = {
    location: { protocol: 'tauri:', hostname: 'localhost' },
    // the probe's own limit (15 s) is kept apart: it fires only when the test says so, and never moves the clock
    setTimeout: (fn, ms) => { if (ms >= 10000) return { limit: limits.push({ fn, ms, live: true }) - 1 }; timers.push(fn); clock += ms || 0; return timers.length; },
    clearTimeout: id => { if (id && limits[id.limit]) limits[id.limit].live = false; },
    AbortController,
    Date: { now: () => clock },
    String, Promise, Error,
  };
  sandbox.window = sandbox;
  sandbox.fetch = function (u, o) {
    calls.push({ u: typeof u === 'string' ? u : String(u && u.url || u), o });
    const s = typeof u === 'string' ? u : String(u && u.url || u);
    if (s === API + '/api/health' && silent) return new Promise((_, no) => { if (o && o.signal) o.signal.addEventListener('abort', () => no(o.signal.reason)); });
    if (s.indexOf(API) === 0 && !engineUp) return Promise.reject(new TypeError('Failed to fetch'));
    if (s === API + '/api/health') clock += healthLatency;
    return Promise.resolve({ ok: true, url: s });
  };
  vm.createContext(sandbox);
  vm.runInContext(script, sandbox);
  const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  const tick = async () => { await flush(); const run = timers.splice(0); run.forEach(f => f()); await flush(); };
  return { sandbox, calls, limits, setSilent: v => { silent = v; }, runOut: () => limits.filter(l => l.live).forEach(l => { l.live = false; l.fn(); }), setUp: v => { engineUp = v; }, setLatency: ms => { healthLatency = ms; }, now: () => clock, tick, flush };
}

(async () => {
  const h = harness();
  const w = h.sandbox;
  A.eq(w.__STARNET_API__, API, 'the API base is the engine port');
  A.ok(w.__STARNET_ENGINE_READY__ && typeof w.__STARNET_ENGINE_READY__.then === 'function', 'the page gets an engine-ready promise');
  await h.flush();
  A.ok(h.calls.length >= 1 && h.calls[0].u === API + '/api/health' && h.calls[0].o.mode === 'no-cors', 'the probe asks /api/health without CORS (any answer proves the engine)');

  // engine still booting: an engine fetch waits, a non-engine fetch passes
  let settled = false;
  const pending = w.fetch('/api/state').then(r => { settled = r; });
  let other = null;
  await w.fetch('tauri://localhost/assets/x.png').then(r => { other = r; });
  A.ok(other && other.url === 'tauri://localhost/assets/x.png', 'a fetch that is not for the engine passes straight through');
  await h.tick(); await h.tick();
  A.eq(settled, false, 'an engine fetch waits while the engine is not up');
  A.ok(!h.calls.some(c => c.u === API + '/api/state'), 'the waiting fetch has not reached the network yet');

  // an aborted wait rejects at once
  const ac = { aborted: false, reason: new Error('AbortError'), _l: null, addEventListener(t, f) { this._l = f; }, removeEventListener() { this._l = null; } };
  let abortedWith = null;
  const aborted = w.fetch(API + '/api/slow', { signal: ac }).catch(e => { abortedWith = e; });
  ac.aborted = true; ac._l && ac._l();
  await aborted;
  A.ok(abortedWith === ac.reason, 'aborting a waiting engine fetch rejects it with the signal\'s reason');
  let pre = null;
  await w.fetch(API + '/api/x', { signal: { aborted: true, reason: 'gone', addEventListener() {}, removeEventListener() {} } }).catch(e => { pre = e; });
  A.eq(pre, 'gone', 'an already-aborted signal rejects at once');

  // engine comes up: the waiting fetch goes out, rewritten to the engine port
  h.setUp(true);
  await h.tick(); await h.tick();
  await pending;
  A.ok(settled && settled.url === API + '/api/state', 'once the engine answers, the waiting fetch goes out to the engine port');
  A.ok(!h.calls.some(c => c.u === API + '/api/slow'), 'the aborted fetch never went out');
  let ready = false; await w.__STARNET_ENGINE_READY__.then(() => { ready = true; });
  A.ok(ready, 'the engine-ready promise settled');

  // after the first answer: plain pass-through (a later engine restart fails as before, never waits)
  h.setUp(false);
  let later = null;
  await w.fetch('/api/after').catch(e => { later = e; });
  A.ok(later instanceof TypeError, 'after the first answer the shim no longer waits: a down engine fails as before');

  // a Request-like object bound for the engine also waits
  const h2 = harness(); await h2.flush();
  let reqDone = false;
  const req = h2.sandbox.fetch({ url: API + '/api/req' }).then(() => { reqDone = true; });
  await h2.tick();
  A.eq(reqDone, false, 'a Request bound for the engine waits too');
  h2.setUp(true); await h2.tick(); await h2.tick(); await req;
  A.ok(reqDone, 'and goes out once the engine is up');

  // a just-listening engine that is still busy (11-30: a 4.6 s health answer, then the page's 2.5 s save read timed out
  // into the SAVE-UNKNOWN gate): a slow answer is not ready; a prompt one is
  const h3 = harness(); h3.setUp(true); h3.setLatency(1500);
  let busyReady = false; h3.sandbox.__STARNET_ENGINE_READY__.then(() => { busyReady = true; });
  let busyFetch = false; const bf = h3.sandbox.fetch('/api/save').then(() => { busyFetch = true; });
  for (let i = 0; i < 3; i++) await h3.tick();
  A.eq(busyReady, false, 'an engine that answers health slowly (1.5 s) is not ready yet');
  A.eq(busyFetch, false, 'and the save read still waits');
  h3.setLatency(50); await h3.tick(); await h3.tick(); await bf;
  A.ok(busyReady && busyFetch, 'the first prompt answer (50 ms) makes it ready and lets the save read go');
  // a machine that never gets prompt still proceeds: 8 s after the first answer
  const h4 = harness(); h4.setUp(true); h4.setLatency(1500);
  let slowReady = false; h4.sandbox.__STARNET_ENGINE_READY__.then(() => { slowReady = true; });
  await h4.flush(); const firstAt = h4.now();
  for (let i = 0; i < 30 && !slowReady; i++) await h4.tick();
  A.ok(slowReady, 'an engine that is never prompt is still taken as ready');
  A.ok(h4.now() - firstAt >= 8000 - 1500 && h4.now() - firstAt <= 8000 + 1500 + 200, 'and only after ~8 s of slow answers (took ' + (h4.now() - firstAt) + ' ms)');

  // ONE QUESTION THAT IS NEVER ANSWERED ends nothing (b9a241fc, gh#203): a health request the port took and never answered held
  // the engine-ready promise, and with it every call of the page, for good. Each question has a limit and the next one is asked.
  let hungReady = false;
  const held = harness();
  held.setUp(false); held.setSilent(true); await held.tick();   // the first question was refused (not listening yet); the second is taken and never answered
  held.sandbox.__STARNET_ENGINE_READY__.then(() => { hungReady = true; });
  held.setUp(true); held.setSilent(false);
  for (let i = 0; i < 5; i++) await held.tick();
  A.eq(hungReady, false, 'the fixture: the open question holds the page although the engine is well');
  A.eq(held.limits.filter(l => l.live).length, 1, 'the open question has a limit');
  held.runOut(); await held.tick(); await held.tick();
  A.ok(hungReady, 'the limit ends it, the next question is answered and the page goes on');
  A.eq(held.limits.filter(l => l.live).length, 0, 'an answered question leaves no limit running');

  // the page: init() waits for the engine before it asks anything
  const init = A.fnBody(appJs, 'async function init()');
  const waitAt = init.indexOf('await window.__STARNET_ENGINE_READY__');
  A.ok(waitAt > 0 && waitAt < init.indexOf('await Harness.init()'), 'init() awaits the engine before Harness.init (and so before any save read)');

  A.report('launch-overlap');
})();
