/* node test/key-save-order.test.js — a newer key change always wins (0.17.0 release hold, item 6).

   The desktop shell writes each key on a thread of its own since 0.17, and the page let the next save go after 3 seconds. A
   first save that took longer (a keychain prompt, a busy station) then finished after its correction: the wrong key was in the
   keychain AND in the station's next request, and the window had said "updated" for the right one.

   Loads the WHOLE harness.js (never a slice) beside a stand-in shell that does what commands_keys.rs does (write the
   credential, tell the station, put both back when the station refuses) with a delay per call, and asserts what is LEFT: the
   value in the keychain, the value the station's next request uses, and what each save was told. The shell's own half of the
   rule (src-tauri/src/save_order.rs) has its tests there. No real key: every value is built here and is not vendor-shaped. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const FILE = path.join(__dirname, '..', 'frontend', 'app', 'harness.js');
const harness = fs.readFileSync(FILE, 'utf8');
const flush = async () => { for (let i = 0; i < 60; i++) await new Promise(setImmediate); };

// a clock the test moves by hand: only the page's own timers ride it
function clock() {
  let now = 0, id = 0;
  const due = new Map();
  return {
    setTimeout: (fn, ms) => { due.set(++id, { at: now + (Number(ms) || 0), fn }); return id; },
    clearTimeout: n => { due.delete(n); },
    async pass(ms) {
      const end = now + ms;
      for (;;) {
        await flush();
        const next = [...due].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        due.delete(next[0]); now = next[1].at; next[1].fn();
      }
      now = end; await flush();
    }
  };
}

/* the page with the real harness.js; `shell(cmd, args)` is the desktop's invoke, absent for a browser page */
function page(o) {
  o = o || {};
  const store = o.shared || new Map(Object.entries(o.storage || {})), notes = [], time = clock();
  const reply = (status, body) => ({ ok: status < 300, status, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) });
  const win = { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} };
  if (o.shell) win.__TAURI__ = { core: { invoke: (cmd, args) => o.shell(cmd, args || {}) } };
  const localStorage = {
    getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => { if (o && o.full && o.full(k)) throw new Error('QuotaExceededError'); store.set(k, String(v)); }, removeItem: k => { store.delete(k); },
    key: i => [...store.keys()][i] || null, get length() { return store.size; }
  };
  const scope = {
    window: win, localStorage, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    location: new URL('http://127.0.0.1:19331/'), URL, URLSearchParams, AbortController, TextDecoder, TextEncoder, Headers, Request, Response,
    document: { addEventListener() {}, visibilityState: 'visible', querySelector: () => null, getElementById: () => null },
    navigator: {}, crypto: globalThis.crypto, performance, queueMicrotask,
    setTimeout: time.setTimeout, clearTimeout: time.clearTimeout, setInterval: () => 0, clearInterval() {},
    SK: { providers: { registry: require('../sidecar/providers/registry.js') }, providerReadiness: require('../frontend/app/provider-readiness.js') },
    StationUI: { notify: (text, cls) => { notes.push({ text: String(text), cls }); } },
    U: { bus: { on() {}, emit() {}, off() {} } },
    console: { warn() {}, log() {}, error() {}, info() {} }
  };
  scope.globalThis = scope; win.location = scope.location; win.localStorage = localStorage;
  scope.fetch = win.fetch = async (url, init) => {
    const p = String(url && url.url || url).replace(/^https?:\/\/[^/]+/, '');
    const body = init && init.body ? JSON.parse(init.body) : null;
    const own = o.fetch ? await o.fetch(p, body, reply) : null;
    return own || reply(200, { ok: true, providers: [], credentialVerified: true });
  };
  const api = vm.runInNewContext(harness + '\n;Harness', scope, { filename: 'harness.js' });
  return { api, store, notes, time };
}

/* the shell: one keychain, one station. `slow` holds a call until released; `refuse` makes the station refuse that value. */
function shell(o) {
  o = o || {};
  const keychain = {}, station = {}, order = [], gates = new Map();
  const what = a => a.key !== undefined ? a.key : a.keys !== undefined ? 'pool:' + a.keys.join('+') : a.token !== undefined ? a.token : a.baseUrl;
  const s = {
    keychain, station, order,
    release: v => { const g = gates.get(v); if (!g) throw new Error('nothing waits as ' + v); gates.delete(v); g(); },
    waiting: () => [...gates.keys()],
    async invoke(cmd, args) {
      if (!/^harness_store_/.test(cmd)) return cmd === 'harness_provider_key_status' ? [] : null;
      const slot = cmd === 'harness_store_key' ? 'openrouter' : (args.provider || args.channel) + (args.keys ? ':pool' : ''), v = what(args);
      order.push(cmd.replace('harness_store_', '') + ' ' + slot + ' ' + v);
      if ((o.slow || []).includes(v)) await new Promise(r => gates.set(v, r));
      const before = keychain[slot] || '';
      if (args.key === undefined && args.keys === undefined && args.token === undefined) { station[slot + ' endpoint'] = v; return null; }
      keychain[slot] = v; station[slot] = v;
      if ((o.refuse || []).includes(v)) { keychain[slot] = before; station[slot] = before; throw new Error('the station refused ' + v); }
      return args.keys ? args.keys.length : null;
    }
  };
  return s;
}
const told = p => p.then(r => (r && r.replaced ? 'replaced' : 'saved'), e => 'not saved: ' + e.message);

(async () => {
  // 1. SLOW FIRST: the wrong key hangs well past the old 3 seconds, its correction is saved meanwhile
  {
    const sh = shell({ slow: ['wrong'] }), p = page({ shell: sh.invoke });
    const first = told(p.api.setKey('wrong', 'openai')), second = told(p.api.setKey('right', 'openai'));
    await p.time.pass(5000);
    A.eq(sh.order, ['provider_key openai wrong'], 'the correction is not sent while the first save is still being written');
    A.ok(p.notes.some(n => /still saving/i.test(n.text)), 'and the window says it waits: ' + JSON.stringify(p.notes));
    sh.release('wrong'); await p.time.pass(10);
    A.eq([sh.keychain.openai, sh.station.openai], ['right', 'right'], 'slow first: the correction is what the keychain keeps and what the next request uses');
    A.eq(await second, 'saved', 'the correction is told it was saved');
    A.ok(/^not saved: .*(after it|entered after)/.test(await first), 'the slow first save is never told "saved" for a key that is not the final one: ' + await first);
  }
  // 2. FAILED FIRST: its rollback ends before the correction starts, so the old key never comes back over the new one
  {
    const sh = shell({ slow: ['bad'], refuse: ['bad'] }), p = page({ shell: sh.invoke });
    await p.api.setKey('old', 'openai');
    const first = told(p.api.setKey('bad', 'openai')), second = told(p.api.setKey('right', 'openai'));
    await p.time.pass(4000);
    sh.release('bad'); await p.time.pass(10);
    A.eq([sh.keychain.openai, sh.station.openai], ['right', 'right'], 'failed first: its rollback never lands on the correction');
    A.eq([await first, await second], ['not saved: the station refused bad', 'saved'], 'each save is told what happened to it');
  }
  // 3. a NEWER change that fails leaves the older one standing, and only then is the older one told "saved"
  {
    const sh = shell({ refuse: ['bad'] }), p = page({ shell: sh.invoke });
    const first = told(p.api.setKey('good', 'openai')), second = told(p.api.setKey('bad', 'openai'));
    await p.time.pass(10);
    A.eq([sh.keychain.openai, sh.station.openai, await first, await second], ['good', 'good', 'saved', 'not saved: the station refused bad'], 'a newer save that failed never makes the older one a lie');
  }
  // 4. CLEAR AFTER SAVE, and a key pasted again after a clear
  {
    const sh = shell({ slow: ['key'] }), p = page({ shell: sh.invoke });
    const save = told(p.api.setKey('key', 'openai')), clear = told(p.api.setKey('', 'openai'));
    await p.time.pass(4000); sh.release('key'); await p.time.pass(10);
    A.eq([sh.keychain.openai, sh.station.openai], ['', ''], 'clear after save: the removed key stays removed');
    A.eq(await clear, 'saved', 'the removal is told it happened');
    A.ok(/^not saved: /.test(await save), 'the save it removed is not told "saved"');
    const sh2 = shell({ slow: [''] }), p2 = page({ shell: sh2.invoke });
    const gone = told(p2.api.setKey('', 'openai')), back = told(p2.api.setKey('again', 'openai'));
    await p2.time.pass(4000); sh2.release(''); await p2.time.pass(10);
    A.eq([sh2.keychain.openai, sh2.station.openai, await back, await gone], ['again', 'again', 'saved', 'replaced'], 'a key pasted after a slow removal stays; the removal ends quietly');
  }
  // 5. REPLACE while the first key is still being CHECKED with the provider: the older check answers last and must not store
  {
    const sh = shell(), checks = new Map();
    const p = page({ shell: sh.invoke, fetch: async (url, body, reply) => {
      if (url !== '/api/providers/validate') return null;
      if (body.key === 'slowcheck') await new Promise(r => checks.set('slowcheck', r));
      return body.key === 'rejected' ? reply(200, { error: 'the provider rejected this key' }) : reply(200, { credentialVerified: true });
    } });
    const older = told(p.api.validateAndSetKey('slowcheck', 'openai')), newer = told(p.api.validateAndSetKey('corrected', 'openai'));
    await p.time.pass(10);
    checks.get('slowcheck')(); await p.time.pass(10);
    A.eq([sh.keychain.openai, sh.station.openai], ['corrected', 'corrected'], 'a key whose check answers late never lands on the one entered after it');
    A.eq(await newer, 'saved', 'the newer one is told it was saved');
    A.ok(/^not saved: /.test(await older), 'the late one is told it was not kept: ' + await older);
    // …and when the newer key is refused by the provider, the older good one is stored after all
    const older2 = told(p.api.validateAndSetKey('slowcheck', 'groq')), newer2 = told(p.api.validateAndSetKey('rejected', 'groq'));
    await p.time.pass(10); checks.get('slowcheck')(); await p.time.pass(10);
    A.eq([sh.keychain.groq, await older2, /^not saved: the provider rejected/.test(await newer2)], ['slowcheck', 'saved', true], 'a newer key the provider refuses does not cost the older good one');
  }
  // 6. the SAME key saved twice (a double click) is no contradiction: both were saved
  {
    const sh = shell(), p = page({ shell: sh.invoke });
    const a = told(p.api.setKey('same', 'openai')), b = told(p.api.setKey('same', 'openai'));
    await p.time.pass(10);
    A.eq([await a, await b, sh.keychain.openai], ['saved', 'saved', 'same'], 'a double click says saved, twice');
  }
  // 7. TWO PROVIDERS never wait for each other; spare keys and a bot token follow the same rule
  {
    const sh = shell({ slow: ['stuck', 'pool:one', 'token-1'] }), p = page({ shell: sh.invoke });
    const stuck = told(p.api.setKey('stuck', 'openai'));
    A.eq(await Promise.race([told(p.api.setKey('fine', 'groq')), p.time.pass(0).then(() => 'waited')]), 'saved', 'another provider saves at once beside a slow one');
    A.eq([sh.keychain.groq, sh.keychain.openai], ['fine', undefined], 'while the slow one is still open');
    const pool1 = told(p.api.setKeyPool(['one'], 'mistral')), pool2 = told(p.api.setKeyPool(['two'], 'mistral'));
    const tok1 = p.api.storeChannelToken('telegram', 'token-1'), tok2 = p.api.storeChannelToken('telegram', 'token-2');
    await p.time.pass(5000);
    sh.release('pool:one'); sh.release('token-1'); sh.release('stuck'); await p.time.pass(10);
    A.eq([sh.keychain['mistral:pool'], sh.keychain.telegram, await pool2, await tok2], ['pool:two', 'token-2', 'saved', true], 'spare keys and bot tokens: the later change is what is left');
    A.ok(/^not saved: /.test(await pool1), 'spare keys replaced meanwhile are not told "saved"');
    await tok1; await stuck;
  }
  // 8. A SAVE THE SHELL NEVER ANSWERS: the next one is refused in plain words, never sent past it, and says so while it waits
  {
    const sh = shell({ slow: ['hangs'] }), p = page({ shell: sh.invoke });
    const hung = told(p.api.setKey('hangs', 'openai')), next = told(p.api.setKey('next', 'openai'));
    await p.time.pass(29000);
    A.eq(sh.order.length, 1, 'nothing is sent past a save that has not answered');
    await p.time.pass(2000);
    A.ok(/^not saved: .*still being saved/i.test(await next), 'after half a minute the waiting save is refused in plain words: ' + await next);
    const third = told(p.api.setKey('third', 'openai'));
    await p.time.pass(4000);
    A.eq(sh.order.length, 1, 'the save after a refused one still does not pass the first');
    sh.release('hangs'); await p.time.pass(10);
    A.eq([sh.keychain.openai, sh.station.openai, await third], ['third', 'third', 'saved'], 'it lands when the first one is done, and it is what is left');
    await hung;
    // a bot token refused that way must not travel on as a plain copy: the slow one would land on it later
    const sh2 = shell({ slow: ['t1'] }), p2 = page({ shell: sh2.invoke });
    p2.api.storeChannelToken('discord', 't1');
    const t2 = p2.api.storeChannelToken('discord', 't2').then(v => 'answered ' + v, e => 'refused: ' + e.message);
    await p2.time.pass(31000);
    A.ok(/^refused: .*still being saved/i.test(await t2), 'a bot token waiting on a stuck one is refused, not sent on to be kept in a file: ' + await t2);
  }
  // 9. the window's own endpoint hand-over waits in line without a word on screen
  {
    const sh = shell({ slow: ['wait'] }), p = page({ shell: sh.invoke });
    const k = told(p.api.setKey('wait', 'custom')), u = p.api.setBaseUrl('http://127.0.0.1:19339/v1', 'custom');
    await p.time.pass(4000);
    A.eq(p.notes.length, 0, 'an endpoint waiting its turn raises no notice');
    sh.release('wait'); await p.time.pass(10); await k; await u;
    A.eq(sh.station['custom endpoint'], 'http://127.0.0.1:19339/v1', 'and lands after it');
  }
  // the station's side of a browser page: its real store behind the route's own answers. `late` keys reach it only when released, `slow` ones are answered then
  function station(o) {
    const EC = require('../sidecar/engine-credential.js'), gates = new Map();
    let revs = 0;
    const st = EC.makeEngineKeys({ load: () => undefined, persist: () => true, verify: () => true, newRev: () => 'r' + (++revs) });
    const wait = v => new Promise(r => gates.set(v, r));
    return {
      key: p => (st.get(p) || {}).key || '', release: v => { const g = gates.get(v); gates.delete(v); g(); },
      async fetch(url, body, reply) {
        if (url === '/api/providers/validate') { if ((o.check || []).includes(body.key)) await wait(body.key); return reply(200, { ok: true, credentialVerified: true }); }
        if (url !== '/api/providers/engine-key') return null;
        if ((o.late || []).includes(body.key)) await wait(body.key);
        const r = st.put(body.provider, body, { boot: body.boot === true, ifRev: body.ifRev || '', order: body.order });
        if ((o.slow || []).includes(body.key)) await wait(body.key);
        if (r.stale || r.superseded) return reply(200, Object.assign({ ok: true }, r));
        return reply(200, { ok: true, rev: st.revOf(body.provider), unattendedReady: true });
      }
    };
  }
  // 10. BROWSER page: two saves race to the station; its copy for routines ends on the newer key
  {
    const s = station({ late: ['wrong'] }), p = page({ fetch: s.fetch });
    const first = told(p.api.setKey('wrong', 'openai')), second = told(p.api.setKey('right', 'openai'));
    await p.time.pass(10); s.release('wrong'); await p.time.pass(10);
    A.eq([p.api.getKey('openai'), s.key('openai'), await second], ['right', 'right', 'saved'], 'browser: this page and the station\'s copy both end on the newer key');
    A.ok(/^not saved: /.test(await first), 'browser: the replaced key is not told "saved"');
  }
  // 11. BROWSER page closed while the station still answers an earlier change: a REMOVE or a newer key made meanwhile was waiting its turn
  //     and never left the page, and the next load's own hand-over was refused as old: schedules went on with the earlier key
  for (const last of ['', 'newest']) {
    const s = station({ slow: ['second'] }), p = page({ fetch: s.fetch });
    p.api.setKey('first', 'openai'); await p.time.pass(20);
    p.api.setKey('second', 'openai').catch(() => {}); await flush();
    p.api.setKey(last, 'openai').catch(() => {}); await flush();
    const again = page({ fetch: s.fetch, storage: Object.fromEntries(p.store) });
    again.api.init(); await again.time.pass(100);
    A.eq([again.api.getKey('openai'), s.key('openai')], [last, last], 'browser: ' + (last ? 'a newer key' : 'a REMOVE') + ' made while the station was slow survives a reload, in the page and in the station');
  }
  //     … and one that never reached the station at all (the page closed first) is handed over by the next load
  {
    const s = station({ slow: ['second'], late: ['lost'] }), p = page({ fetch: s.fetch });
    p.api.setKey('first', 'openai'); await p.time.pass(20);
    p.api.setKey('second', 'openai').catch(() => {}); await flush();
    p.api.setKey('lost', 'openai').catch(() => {}); await flush();
    const storage = Object.fromEntries(p.store), next = station({}), again = page({ fetch: (u, b, r) => (b && b.key === 'lost' && !b.boot ? s : next).fetch(u, b, r), storage });
    await next.fetch('/api/providers/engine-key', { provider: 'openai', key: 'zero' }, () => ({}));   // the revision it now holds is not one this page saw
    await next.fetch('/api/providers/engine-key', { provider: 'openai', key: 'second', order: { by: JSON.parse(storage['starnet.byok.order.openai'] || '{}').by, n: 1 } }, () => ({}));
    again.api.init(); await again.time.pass(100);
    A.eq(next.key('openai'), 'lost', 'browser: a change its closing page could not send is made good at the next load');
  }
  // 12. TWO TABS of one browser: the check of an older key answers after a newer key was saved in the other tab
  {
    const s = station({ check: ['older'] }), shared = new Map(), a = page({ fetch: s.fetch, shared }), b = page({ fetch: s.fetch, shared });
    const first = told(a.api.validateAndSetKey('older', 'openai')); await a.time.pass(5);
    const second = told(b.api.validateAndSetKey('newer', 'openai')); await b.time.pass(5);
    s.release('older'); await a.time.pass(10);
    A.eq([a.api.getKey('openai'), s.key('openai'), await second], ['newer', 'newer', 'saved'], 'two tabs: the newer key stays, in the browser and in the station');
    A.eq(await first, 'not saved: This key was not kept: the one you entered after it was saved instead.', 'two tabs: the older one is told so');
    a.api.setKeyPool(['s1'], 'openai'); await a.time.pass(5);
    A.eq(await told(b.api.setKey('last', 'openai')), 'saved', 'two tabs: a change made later in the other tab is kept as usual');
  }
  // 12b. a browser that lost its last writes in a crash counts from behind: its next save is the newest one all the same, and reaches the station
  {
    const s = station({}), p = page({ fetch: s.fetch });
    for (const k of ['one', 'two', 'three']) { p.api.setKey(k, 'openai').catch(() => {}); await p.time.pass(20); }
    const by = JSON.parse(p.store.get('starnet.byok.order.openai')).by;
    const behind = () => page({ fetch: s.fetch, storage: Object.assign(Object.fromEntries(p.store), { 'starnet.byok.order.openai': JSON.stringify({ by, n: 1, key: 1, pool: 0, rev: '' }) }) });
    const back = behind(); A.eq([await told(back.api.setKey('after', 'openai')), back.api.getKey('openai'), s.key('openai')], ['saved', 'after', 'after'], 'after a crash: the new key is the one the station has too');
    //      … also when the storage is full and cannot take the longer count: one more try, not one after another for ever
    let sent = 0; const full = page({ fetch: (u, b, r) => { if (u === '/api/providers/engine-key' && ++sent > 9) throw new Error('it never stops'); return s.fetch(u, b, r); }, full: k => /byok\.order/.test(k),
      storage: Object.assign(Object.fromEntries(p.store), { 'starnet.byok.order.openai': JSON.stringify({ by, n: 1, key: 1, pool: 0, rev: '' }) }) });
    A.eq([await told(full.api.setKey('full', 'openai')), s.key('openai'), sent], ['saved', 'full', 2], 'a count the storage would not take: the key reaches the station with the second try');
    const next = behind(); await told(next.api.setKey('after', 'openai'));
    const old = behind(); old.store.set('skynet.byok.key.openai', 'older'); old.api.init(); await old.time.pass(100);
    A.eq(s.key('openai'), 'after', 'while a page that only opens never pushes its older key over it');
  }
  // 12c. a CUSTOM key and its new address are kept in one step: closing the page in between left the old key with the new address
  {
    const s = station({}), seen = [], p = page({ fetch: (u, b, r) => { if (u === '/api/providers/engine-key') seen.push([b.key, b.baseUrl]); return s.fetch(u, b, r); } });
    await told(p.api.validateAndSetKey('first', 'custom', '', 'http://127.0.0.1:19340/v1')); await p.time.pass(20); seen.length = 0;
    const pairs = new Set(), set = p.store.set.bind(p.store); p.store.set = (k, v) => { const r = set(k, v); queueMicrotask(() => pairs.add(p.api.getKey('custom') + ' ' + p.api.getBaseUrl('custom'))); return r; };
    await told(p.api.validateAndSetKey('second', 'custom', '', 'http://127.0.0.1:19341/v1')); await p.time.pass(20);
    A.eq([[...pairs].filter(x => !/^first .*19340|^second .*19341/.test(x)), seen], [[], [['second', 'http://127.0.0.1:19341/v1']]], 'a new address never stands with the old key, in the browser or on its way to the station');
  }
  // 13. DESKTOP: a CUSTOM key the keychain refuses leaves the previous key with ITS address
  {
    const sh = shell({ refuse: ['bad'] }), p = page({ shell: sh.invoke });
    await p.api.validateAndSetKey('good', 'custom', '', 'http://127.0.0.1:19340/v1');
    const r = told(p.api.validateAndSetKey('bad', 'custom', '', 'http://127.0.0.1:19341/v1')); await p.time.pass(10);
    A.eq([await r, p.api.getBaseUrl('custom'), sh.station['custom endpoint'], sh.keychain.custom], ['not saved: the station refused bad', 'http://127.0.0.1:19340/v1', 'http://127.0.0.1:19340/v1', 'good'], 'a key that was not kept takes its address back with it');
  }
  {   // REMOVE on a key card (frontend/app/stationui.js, its own lines): "removed" is said once it is true
    const ui = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'stationui.js'), 'utf8');
    const from = ui.indexOf("          if (b.dataset.armed) {\n", ui.indexOf('const keylessCustomRm')), to = ui.indexOf('          // Arm: make', from);
    A.ok(from > 0 && to > from, 'the REMOVE branch is found');
    const remove = new Function('b', 'keylessCustomRm', 'h', 'row', 'notify', 'warnIfStationLacksKey', 'provName', 'rerender', 'invalidateProviderHealth', 'sfx', ui.slice(from, to));
    const press = async (answer, custom) => {
      const said = []; let settle; const slow = new Promise((ok, no) => { settle = () => (answer instanceof Error ? no(answer) : ok(answer)); });
      remove({ dataset: { armed: '1' } }, !!custom, { setKey: () => slow, setBaseUrl: () => slow }, { provider: custom ? 'custom' : 'openai' }, (t, tone) => said.push([t, tone]), () => {}, p => p.toUpperCase(), () => {}, () => {}, () => {});
      const early = said.length; settle(); await flush(); return [early, said];
    };
    A.eq(await press({}), [0, [['removed OPENAI key — paste a new one here to reconnect', 'warn']]], 'REMOVE: said after the shell answered, not before');
    A.eq(await press(new Error('the keychain refused')), [0, [['✕ the keychain refused', 'bad']]], 'REMOVE: a removal that failed never reads as removed');
    A.eq(await press({ engine: { ok: false, error: 'the station could not delete its copy' } }), [0, []], 'REMOVE: a station that kept its copy is not told as removed (its own words follow)');
    A.eq(await press({ engine: { ok: true } }), [0, [['removed OPENAI key — paste a new one here to reconnect', 'warn']]], 'REMOVE: one the station confirmed is');
    A.eq(await press({ replaced: true }), [0, []], 'REMOVE: replaced by a newer change, it says nothing');
    A.eq(await press({}, true), [0, [['removed the custom endpoint — add it again anytime from the CUSTOM card', 'warn']]], 'REMOVE: a keyless custom endpoint the same way');
  }
  A.report('key-save-order');
})().catch(e => { console.error(e); process.exit(1); });
