'use strict';
/* node test/full-storage-start.test.js: a full browser storage never stops the station (0.17.0 release hold, R12-10, 12-23).

   Opening a saved station writes its provider, effort and model into this computer's storage for StarNet. With that storage full the first
   of these writes threw, and the window said STATION FAILED TO START: a person with a large station had no way back in. Seen on a real
   practice station in Chromium with its storage filled to the last character; the same writes were there in 0.16.0.
   Runs harness.js's own functions over a storage that refuses to grow, the way a browser's does. */
const A = require('./_assert.js');
const fs = require('fs'), path = require('path'), vm = require('vm');
const harness = fs.readFileSync(path.join(__dirname, '../frontend/app/harness.js'), 'utf8');
const slice = (from, to) => { const a = harness.indexOf(from), b = harness.indexOf(to, a + 1); A.ok(a >= 0 && b > a, 'harness.js still has ' + from.trim().slice(0, 44)); return harness.slice(a, b); };
const code = slice('  function normalizeProviderId(provider) {', '  function providerNeedsKey(provider) {') +
  slice('  let selectionRevision = 0;', '  const getBaseUrl = ') + slice('  function normalizeReasoningEffort(value) {', '  // The default comes from the SAME provider') +
  slice('  const setReasoningEffort = (e, provider)', '  // an EMPTY slot');

function page(store, room) {
  const size = () => [...store].reduce((n, [k, v]) => n + k.length + v.length, 0);
  const scope = {
    SK: { providers: { registry: require('../sidecar/providers/registry.js') } }, JSON, Promise, Set, Map, Array, String, Number, Math, Object, console,
    LS: { key: 'starnet.byok.key', keyPool: 'starnet.byok.keyPool', model: 'starnet.byok.model', prov: 'starnet.byok.prov', baseUrl: 'starnet.byok.baseUrl', effort: 'starnet.byok.reasoningEffort' },
    readinessCache: { invalidate() {} }, refreshProviderReadiness: async () => {}, contextByKey: {}, runConv: {}, contextRev: 0,
    localStorage: {
      getItem: k => store.has(k) ? store.get(k) : null, removeItem: k => { store.delete(k); },
      setItem(k, v) {
        const grows = store.has(k) ? String(v).length - store.get(k).length : k.length + String(v).length;
        if (grows > 0 && size() + grows > room.max) throw Object.assign(new Error('exceeded the quota'), { name: 'QuotaExceededError' });
        store.set(k, String(v));
      }
    }
  };
  return vm.runInNewContext(code + '\n({ getProv, setProv, getModel, setModel, setReasoningEffort, effort: p => readScoped(LS.effort, p), writeScoped, LS })', scope);
}
// what opening a saved station does (app.js, the step "save")
const open = p => { p.setProv('codex'); p.setReasoningEffort('high'); p.setModel('gpt-6-sol'); return [p.getProv(), p.effort('codex'), p.getModel()]; };

{
  const store = new Map([['starnet.save', 'x'.repeat(1000)]]), room = { max: 1012 };
  const p = page(store, room);
  let got = null, threw = '';
  try { got = open(p); } catch (e) { threw = e.name; }
  A.eq([threw, got], ['', ['codex', 'high', 'gpt-6-sol']], 'a full storage does not throw, and the page works with the station\'s own model');
  A.eq([...store.keys()], ['starnet.save'], 'nothing of the saved station was pushed out for it');
  p.setModel('gpt-6-luna');
  A.eq(p.getModel(), 'gpt-6-luna', 'a change made meanwhile counts');
  // room again: everything held goes in with the next change
  room.max = 100000; p.setReasoningEffort('low');
  A.eq([store.get('starnet.byok.prov'), store.get('starnet.byok.model'), store.get('starnet.byok.reasoningEffort.codex')], ['codex', 'gpt-6-luna', 'low'], 'and is kept as soon as there is room');
  A.eq([page(store, room).getProv(), page(store, room).getModel()], ['codex', 'gpt-6-luna'], 'so the next start reads it');
}
{ // a key or an address is never held silently: whoever saves one hears that it was not kept
  const store = new Map([['starnet.save', 'x'.repeat(1000)]]), p = page(store, { max: 1012 });
  for (const what of ['key', 'keyPool', 'baseUrl']) {
    let threw = ''; try { p.writeScoped(p.LS[what], 'openrouter', 'something longer than there is room for'); } catch (e) { threw = e.name; }
    A.eq(threw, 'QuotaExceededError', what + ': the save fails, and says so');
  }
}
A.report('full-storage-start.test');
