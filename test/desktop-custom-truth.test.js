/* node test/desktop-custom-truth.test.js — the desktop CUSTOM connection tells the truth (GitHub #111).

   Executes the REAL harness.js hasStoredCredential and setBaseUrl in a sandbox:
     · desktop: getKey is '' by design (the key lives in the OS keychain), so a CUSTOM key the keychain reports is a
       stored credential, and a keyless CUSTOM endpoint still is not one
     · browser: unchanged — a CUSTOM row with no key in this browser is never a stored credential
     · desktop: a rejected endpoint store no longer vanishes; it resolves { engine: { ok:false, error } } (the shape
       SETTINGS and onboarding already warn on) and never rejects; a successful store passes its own answer through */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const harness = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'harness.js'), 'utf8');
const slice = (from, to) => {
  const a = harness.indexOf(from), b = harness.indexOf(to, a + 1);
  A.ok(a >= 0 && b > a, 'harness.js still has ' + from.trim().slice(0, 48));
  return harness.slice(a, b);
};
const helpers = slice('  function normalizeProviderId(provider) {', '  function providerNeedsKey(provider) {');
const credential = slice('  function hasStoredCredential(provider) {', '  // getKey() returns the real key in the browser');
const queue = (harness.match(/  const lastStore = new Map\(\);\n  function store\(cmd, args, orElse\) \{[\s\S]*?\n  \}\n/) || [''])[0];
A.ok(queue, 'harness.js saves keys, endpoints and bot tokens through one queue');
const baseUrl = slice('  function desktopEndpointFailed(p, e, cleared) {', '  function defaultReasoningEffortForProvider(provider) {');

const saveKey = slice('  const setKey = (k, provider) => {', '  function keyPoolSize(provider) {');

function sandbox(opts) {
  const store = new Map(Object.entries(opts.storage || {}));
  const invokes = [], warns = [];
  const scope = {
    SK: { providers: { registry: require('../sidecar/providers/registry.js') } },
    JSON, Promise, Map, setTimeout, Set, Array, String, Number, Math, Object,
    DESKTOP: !!opts.desktop, DEVMODE: false, DEV: null, selectionRevision: 0,
    LS: { key: 'starnet.byok.key', baseUrl: 'starnet.byok.baseUrl', prov: 'starnet.byok.prov' },
    readinessCache: require('../frontend/app/provider-readiness.js').makeCache(),
    readiness: p => ({ credential: { present: p !== 'ollama' && !!((opts.configured || {})[p] || (opts.storage || {})['starnet.byok.key.' + p]) } }),
    refreshProviderReadiness: async () => {},
    getProv: () => 'openrouter',
    localStorage: { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => { store.set(k, String(v)); }, removeItem: k => { store.delete(k); } },
    getKey: p => opts.desktop ? '' : (store.get('starnet.byok.key.' + p) || ''),
    syncEngineKey: () => Promise.resolve({ ok: true }), setDesktopConfigured: async () => {}, getBaseUrl: () => '',
    invoke: (cmd, args) => { invokes.push({ cmd, args }); return opts.invoke ? opts.invoke(cmd, args) : Promise.resolve(true); },
    ...(opts.setTimeout ? { setTimeout: opts.setTimeout } : {}),
    console: { warn: m => warns.push(String(m)), log() {} }
  };
  const api = vm.runInNewContext(helpers + queue + credential + baseUrl + saveKey + '\n({ hasStoredCredential, setBaseUrl, setKey })', scope);
  return { api, store, invokes, warns };
}

(async () => {
  // desktop CUSTOM key: the fixture sidecar row is the truth
  A.eq(sandbox({ desktop: true, configured: { custom: true } }).api.hasStoredCredential('custom'), true,
    'desktop: a CUSTOM key the sidecar reports is a stored credential');
  A.eq(sandbox({ desktop: true, configured: { custom: false } }).api.hasStoredCredential('custom'), false,
    'desktop: a keyless CUSTOM endpoint is still not a credential');
  A.eq(sandbox({ desktop: true, configured: {} }).api.hasStoredCredential('custom'), false,
    'desktop: an unknown CUSTOM sidecar state is not a credential');
  // browser: unchanged
  A.eq(sandbox({ desktop: false, storage: { 'starnet.byok.baseUrl.custom': 'http://localhost:1234/v1' } }).api.hasStoredCredential('custom'), false,
    'browser: a keyless CUSTOM endpoint is not a credential');
  A.eq(sandbox({ desktop: false, storage: { 'starnet.byok.key.custom': 'sk-local' } }).api.hasStoredCredential('custom'), true,
    'browser: a CUSTOM key saved in this browser is a credential');
  A.eq(sandbox({ desktop: true, configured: { ollama: true } }).api.hasStoredCredential('ollama'), false,
    'an Ollama endpoint is never a credential');

  // desktop endpoint store failure surfaces instead of vanishing
  {
    const s = sandbox({ desktop: true, invoke: () => Promise.reject(new Error('keychain locked')) });
    let rejected = false, res = null;
    try { res = await s.api.setBaseUrl('http://localhost:1234/v1', 'custom'); } catch (_) { rejected = true; }
    A.eq(rejected, false, 'a failed desktop endpoint store never rejects');
    A.ok(res && res.engine && res.engine.ok === false && /could not apply it to the station/.test(res.engine.error),
      'a failed desktop endpoint store resolves the failure in the { engine } shape SETTINGS warns on');
    A.eq(s.store.get('starnet.byok.baseUrl.custom'), 'http://localhost:1234/v1', 'the endpoint stays saved in this window');
    A.eq(s.invokes.length, 1, 'the desktop store was attempted once');
    A.eq([s.invokes[0].cmd, s.invokes[0].args.provider, s.invokes[0].args.baseUrl], ['harness_store_provider_key', 'custom', 'http://localhost:1234/v1'],
      'the desktop store carries the provider and its endpoint');
    A.ok(s.warns.some(w => /desktop endpoint store failed: keychain locked/.test(w)), 'the failure is logged, never swallowed');
    const cleared = await s.api.setBaseUrl('', 'custom');
    A.ok(cleared.engine.ok === false && !/ENDPOINT URL/.test(cleared.engine.error) && /may go on using it/.test(cleared.engine.error), 'a REMOVE the station refused names no key that is gone with the endpoint: ' + cleared.engine.error);
  }
  {
    const answer = { ok: true };
    const s = sandbox({ desktop: true, invoke: () => Promise.resolve(answer) });
    A.eq(await s.api.setBaseUrl('http://localhost:1234/v1', 'custom'), answer, 'a successful desktop store passes its own answer through');
    A.eq(s.warns.length, 0, 'a successful store warns nothing');
  }
  // the shell writes each save on a thread of its own since 0.17, so the page keeps their order: a correction never lands before the slip
  {
    const done = [];
    const s = sandbox({ desktop: true, invoke: (cmd, args) => new Promise((ok, no) => setTimeout(() => { done.push(args.baseUrl); args.baseUrl === 'http://b/v1' ? no(new Error('refused')) : ok(true); }, args.baseUrl === 'http://a/v1' ? 40 : 1)) });
    const all = ['http://a/v1', 'http://b/v1', 'http://c/v1'].map(u => s.api.setBaseUrl(u, 'custom'));
    await Promise.all(all);
    A.eq(done, ['http://a/v1', 'http://b/v1', 'http://c/v1'], 'three quick saves land in the order they were made, the slow first one included');
    A.eq((await all[1]).engine.ok, false, 'one that failed says so');
    A.eq(await all[2], true, '…and never holds up the next');
    const other = []; let free;
    const timers = [];
    const h = sandbox({ desktop: true, setTimeout: (fn, ms) => { timers.push({ fn, ms }); }, invoke: (cmd, args) => { other.push(args.provider + ' ' + args.baseUrl); return args.baseUrl === 'http://hangs/v1' ? new Promise(r => { free = r; }) : Promise.resolve(true); } });
    const hung = h.api.setBaseUrl('http://hangs/v1', 'custom'); await h.api.setBaseUrl('http://x/v1', 'ollama');
    A.eq(other, ['custom http://hangs/v1', 'ollama http://x/v1'], 'another provider never waits for it');
    // release hold 12-23: three seconds used to be all it waited, and the slow save then landed on the newer one
    const later = h.api.setBaseUrl('http://later/v1', 'custom'); timers.shift().fn(); await new Promise(setImmediate);
    A.eq(other.length, 2, 'nothing passes a save the shell has not answered');
    timers.shift().fn();
    A.eq((await later).engine.ok, false, 'and the one that waited half a minute says it was not applied');
    const last = h.api.setBaseUrl('http://last/v1', 'custom'); free(true); await hung; await last;
    A.eq(other[2], 'custom http://last/v1', 'the next one goes when the first is done');
    // the OpenRouter key's second command keeps the refused save's place: a corrected key never loses to the one it corrected
    const keys = [];
    const o = sandbox({ desktop: true, invoke: (cmd, args) => new Promise((ok, no) => setTimeout(() => { keys.push(cmd.replace('harness_store_', '') + ' ' + args.key); cmd === 'harness_store_provider_key' && args.key === 'wrong' ? no(new Error('refused')) : ok(true); }, 5)) });
    await Promise.all([o.api.setKey('wrong', 'openrouter'), o.api.setKey('right', 'openrouter')]);
    A.eq(keys, ['provider_key wrong', 'key wrong', 'provider_key right'], 'the key saved last is the one that lands last');
  }
  // every save the page makes goes through it
  A.eq((harness.match(/\binvoke\('harness_store_/g) || []).length, 0, 'no key, endpoint or bot token is saved around the queue');
  A.ok((harness.match(/\bstore\('harness_store_/g) || []).length >= 5, 'all of them use it (the OpenRouter key\'s second command rides inside its own save)');
  A.report('desktop-custom-truth.test');
})().catch(e => { console.error(e); process.exit(1); });
