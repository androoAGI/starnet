/* node test/harness-key-status.test.js — gh#203: startup never waits on the OS keychain's spare-key counts.

   Harness.init() awaited invoke('harness_provider_key_status') with no limit: 26 keychain reads (a synchronous Tauri command,
   so on the window's main thread). A keychain that did not answer held the page on "establishing local uplink" for good.
   The counts feed only keyPoolSize (the AI & MODELS card's ↻ SPARE KEYS), so init() no longer waits for them:
     1. init() resolves while the keychain read is still out
     2. the counts land when it answers, and an open settings window is told to repaint
     3. a spare-key save made while the read was out is never overwritten by the older read
     4. a read that fails leaves the counts as they were
   Lifts init(), readAlternateCounts() and setKeyPool() from frontend/app/harness.js into a vm with a hand-rolled shell. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'harness.js'), 'utf8');
function slice(from, to) {
  const a = SRC.indexOf(from), b = SRC.indexOf(to, a + 1);
  A.ok(a >= 0 && b > a, 'harness.js still has ' + from.trim().slice(0, 40));
  return SRC.slice(a, b);
}
const initSrc = slice('  async function init() {', '  async function refreshCreditsConfigured() {');
const queueSrc = slice('  const lastStore = new Map();', '  // DEV fast-path');   // key saves go to the shell one after another
const poolSrc = slice('  function setKeyPool(keys, provider) {', '  /* #89 THE STATION KEEPS A COPY.');

function page(shell) {
  const asked = [], repaints = [];
  const scope = {
    Promise, Object, Array, Math, Number, String, JSON, Set, Map, setTimeout,
    DESKTOP: true,
    _alternateCountByProvider: Object.create(null),
    bootNotices() {}, ensureApiToken: async () => 'tok', refreshProviderReadiness: async () => {},
    syncEngineKeysOnBoot: async () => {}, pushDesktopEndpoints: async () => [],
    normalizeProviderId: p => String(p || 'openrouter').toLowerCase(), getProv: () => 'openrouter',
    readinessCache: { invalidate() {} }, writeScoped() {}, LS: {}, syncEngineKey: async () => null,
    stationUI: (m, args) => repaints.push([m, args]),
    invoke: (cmd, args) => { asked.push(cmd); return shell(cmd, args); }
  };
  const api = vm.runInNewContext(initSrc + queueSrc + poolSrc + '\n({ init, setKeyPool, counts: () => _alternateCountByProvider, keyPoolSize: p => Math.max(0, Number(_alternateCountByProvider[p]) || 0) })', scope);
  return { api, asked, repaints };
}
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(r => setImmediate(r)); };
const within = (p, ms) => Promise.race([p.then(() => true), new Promise(r => setTimeout(() => r(false), ms))]);

(async () => {
  /* 1 + 2 */
  let answer;
  let t = page(cmd => cmd === 'harness_provider_key_status' ? new Promise(r => { answer = r; }) : Promise.resolve(3));
  A.eq(await within(t.api.init(), 500), true, 'init() resolves while the keychain read never answers');
  A.ok(t.asked.includes('harness_provider_key_status'), 'the read is still asked for');
  A.eq(t.repaints.length, 0, 'nothing repaints before it answers');
  answer([{ provider: 'openrouter', configured: true, alternateCount: 2 }, { provider: 'groq', configured: false, alternateCount: 0 }]);
  await settle();
  A.eq([t.api.keyPoolSize('openrouter'), t.api.keyPoolSize('groq')], [2, 0], 'the counts land when it answers');
  A.eq(t.repaints, [['invalidate', ['settings']]], 'and an open settings window is told to repaint');

  /* 3 */
  t = page(cmd => cmd === 'harness_provider_key_status' ? new Promise(r => { answer = r; }) : Promise.resolve(3));
  await t.api.init();
  await t.api.setKeyPool(['a', 'b', 'c'], 'openrouter');
  A.eq(t.api.keyPoolSize('openrouter'), 3, 'a spare-key save made while the read was out sets its count');
  answer([{ provider: 'openrouter', configured: true, alternateCount: 1 }, { provider: 'groq', configured: true, alternateCount: 4 }]);
  await settle();
  A.eq([t.api.keyPoolSize('openrouter'), t.api.keyPoolSize('groq')], [3, 4], 'the older read never overwrites the save; the other providers still land');

  /* 4 */
  t = page(cmd => cmd === 'harness_provider_key_status' ? Promise.reject(new Error('the keychain read could not finish')) : Promise.resolve(3));
  A.eq(await within(t.api.init(), 500), true, 'a failed read does not fail startup');
  await settle();
  A.eq([t.api.keyPoolSize('openrouter'), t.repaints.length], [0, 0], 'and leaves the counts as they were');

  // the shape the desktop handover test also locks (the endpoints hand-over stays un-awaited right before it)
  A.ok(!/await invoke\('harness_provider_key_status'\)/.test(SRC), 'no await on the keychain read anywhere in harness.js');

  A.report('harness-key-status.test');
})().catch(e => { console.error(e); process.exit(1); });
