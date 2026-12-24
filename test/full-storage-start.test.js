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
{ // R12-24: what is held is one window's; another window's newer choice stands, and a provider never goes in without its model
  const store = new Map([['starnet.save', 'x'.repeat(1000)], ['starnet.byok.prov', 'xai'], ['starnet.byok.model', 'grok-4']]), room = { max: 0 }, a = page(store, room), b = page(store, room);
  const pair = p => p.getProv() + ' / ' + p.getModel(), disk = () => store.get('starnet.byok.prov') + ' / ' + store.get('starnet.byok.model');
  a.setProv('anthropic'); a.setModel('claude-opus-5-6');
  A.eq([pair(a), pair(b), disk()], ['anthropic / claude-opus-5-6', 'xai / grok-4', 'xai / grok-4'], 'held here only');
  room.max = 100000; b.setProv('openai'); b.setModel('gpt-6-sol'); a.setReasoningEffort('low');
  A.eq([pair(a), pair(b), disk()], Array(3).fill('openai / gpt-6-sol'), 'the newer choice is not written over by the older held one');
  for (const [prov, model] of [['openrouter', 'z-ai/glm-5-air'], ['xai', 'grok-4-with-a-much-longer-name']]) {   // the provider does not fit but the model does, and the other way round
    store.set('starnet.byok.prov', 'openai'); store.set('starnet.byok.model', prov === 'xai' ? 'gpt-6-sol' : 'gpt-6-sol-with-a-long-name');
    const was = disk(), p = page(store, room); room.max = [...store].reduce((n, [k, v]) => n + k.length + v.length, 0);
    p.setProv(prov); p.setModel(model);
    A.eq([pair(p), disk(), pair(page(store, room))], [prov + ' / ' + model, was, was], prov + ': both or neither, so no other window pairs a provider with another one\'s model');
    room.max = 100000; p.setReasoningEffort('high');
    A.eq(disk(), prov + ' / ' + model, 'and both go in when there is room');
  }
  // R12-33, 34: app.js also names the model first; and a pair that another window made of this page's half is a choice
  const full = () => { room.max = [...store].reduce((n, [k, v]) => n + k.length + v.length, 0); };
  store.set('starnet.byok.prov', 'codex'); store.set('starnet.byok.model', 'gpt-6-sol-large');
  const c = page(store, room); full(); c.setModel('claude-opus-5-6'); c.setProv('claude-cli');
  A.eq([c.getModel(), disk()], ['claude-opus-5-6', 'codex / gpt-6-sol-large'], 'model first: a model that fits does not stay beside the old provider');
  room.max = 100000; store.set('starnet.byok.prov', 'codex'); store.set('starnet.byok.model', 'gpt-6-sol');
  const e = page(store, room), f = page(store, room); e.setProv('ollama'); f.setModel('qwen3:8b'); full(); e.setModel('llama-4-maverick-400b-instruct');
  A.eq([disk(), pair(f)], Array(2).fill('ollama / qwen3:8b'), 'the pair the other window chose stands');
}
(async () => {
  // R13-4: a finished choice is never half of a later one
  const store = new Map([['starnet.byok.prov', 'codex'], ['starnet.byok.model', 'gpt-6-X']]), room = { max: 100000 }, g = page(store, room);
  g.setProv('codex'); g.setModel('gpt-6-luna'); await null;
  room.max = [...store].reduce((n, [k, v]) => n + k.length + v.length, 0); g.setProv('claude-cli'); g.setModel('claude-opus-5-6-long');
  A.eq([store.get('starnet.byok.prov'), store.get('starnet.byok.model'), g.getProv(), g.getModel()], ['codex', 'gpt-6-luna', 'claude-cli', 'claude-opus-5-6-long'], 'the model chosen before stays in the storage, not the one from before that');
  A.report('full-storage-start.test');
})();
