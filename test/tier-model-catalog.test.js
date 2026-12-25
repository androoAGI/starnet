'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../frontend/app/stationui.js'), 'utf8');
const picker = fs.readFileSync(require.resolve('../frontend/app/modelpicker.js'), 'utf8');
const { fnBody } = require('./_fnbody');
const start = source.indexOf('  const TIER_MODELS_KEY =');
const wire = fnBody(source, 'function wireTierModels(body)');
assert.ok(start >= 0 && wire && source.indexOf(wire) > start && wire.length < 5000);
const section = source.slice(start, source.indexOf(wire) + wire.length);

// a tiny DOM: enough for ModelPicker.fillOptions (options, optgroups) and the tier selects
function el(tag) {
  const node = {
    tagName: tag, children: [], parent: null, value: '', textContent: '', label: '', title: '', handlers: {},
    appendChild(c) { c.parent = this; this.children.push(c); return c; },
    insertBefore(c, ref) { c.parent = this; const i = ref ? this.children.indexOf(ref) : -1; if (i < 0) this.children.push(c); else this.children.splice(i, 0, c); return c; },
    addEventListener(name, fn) { this.handlers[name] = fn; },
    get firstChild() { return this.children[0] || null; },
    get nextSibling() { if (!this.parent) return null; const s = this.parent.children; return s[s.indexOf(this) + 1] || null; },
    set innerHTML(_) { this.children = []; },
    get options() { const out = []; const walk = n => n.children.forEach(c => (c.tagName === 'option' ? out.push(c) : walk(c))); walk(this); return out; },
    get groups() { return this.children.filter(c => c.tagName === 'optgroup').map(g => g.label); }
  };
  return node;
}

function rig(saved, catalog, active, catalogConfirmed = () => true) {
  const values = new Map([['starnet.tierModels.v1', JSON.stringify(saved)]]);
  const nodes = new Map();
  for (const tier of ['reasoning', 'balanced', 'fast']) nodes.set('#tm-' + tier, el('select'));
  nodes.set('#tm-form', {}); nodes.set('#tm-msg', {});
  const calls = [];
  const norm = p => String(p || '').trim().toLowerCase();
  const ModelDock = {
    catalogConfirmed,
    catalog: o => { calls.push(o); return catalog; },
    labels: { normProvider: norm, orGroup: () => 'MORE', provider: p => norm(p).toUpperCase(), model: m => m.name || m.id },
    efforts: { optionsFor: () => [], label: e => e }, normalizeEffort: e => e
  };
  const context = vm.createContext({
    document: { createElement: el }, Option: function (t, v) { const o = el('option'); o.textContent = t; o.value = v; return o; },
    U: { esc: s => String(s) }, ModelDock,
    localStorage: { getItem: k => values.get(k), setItem: (k, v) => values.set(k, v) },
    Harness: { getProv: () => active || 'claude-cli' }, sfx() {}
  });
  vm.runInContext(picker + '\n' + section + '\nthis.wire = wireTierModels;', context);
  const open = () => context.wire({ querySelector: k => nodes.get(k) });
  return { open, nodes, calls, values };
}
const tick = () => new Promise(resolve => setImmediate(resolve));
const CATALOG = [
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', provider: 'claude-cli' },
  { id: 'openai/gpt-6-astra', name: 'GPT-6 Astra', provider: 'openrouter' },
  { id: 'gpt-6', name: 'GPT-6', provider: 'openai' }
];

test('every connected provider is listed, grouped, and a pick saves its provider', async () => {
  const r = rig({}, Promise.resolve(CATALOG), 'claude-cli');
  r.open(); await tick();
  const sel = r.nodes.get('#tm-balanced');
  assert.deepEqual(sel.groups, ['CLAUDE-CLI', 'OPENROUTER · MORE', 'OPENAI']);
  assert.equal(sel.options[0].value, '');
  assert.equal(sel.options[0].textContent, 'Copy the model of the agent on the line');
  assert.ok(sel.options.some(o => o.value === 'openrouter|openai/gpt-6-astra'), 'a model from a provider that is not the active one is pickable');
  sel.value = 'openrouter|openai/gpt-6-astra'; sel.handlers.change();
  const saved = JSON.parse(r.values.get('starnet.tierModels.v1'));
  assert.equal(saved.balanced, 'openai/gpt-6-astra', 'the model stays a bare string');
  assert.deepEqual(saved.via.balanced, { model: 'openai/gpt-6-astra', provider: 'openrouter' }, 'its provider rides beside it');
  // ROLLBACK: v0.16.0's exact tierModelFor still reads a usable model id from what this build saved
  const v0160 = tier => { const pinned = tier && saved[tier]; return (pinned && String(pinned).trim()) ? String(pinned).trim() : null; };
  assert.equal(v0160('balanced'), 'openai/gpt-6-astra', 'a rollback to v0.16.0 reads the model, never "[object Object]"');
  sel.value = ''; sel.handlers.change();
  const cleared = JSON.parse(r.values.get('starnet.tierModels.v1'));
  assert.equal(cleared.balanced, undefined, 'the inherit row clears the pin');
  assert.equal(cleared.via.balanced, undefined, 'and its provider');
});

test('saved pins (with a provider, older bare strings, stale providers, dev objects) preselect once and survive reopening', async () => {
  const r = rig({
    reasoning: 'gpt-6', balanced: 'claude-opus-5-5', fast: 'claude-opus-5-5',
    via: { reasoning: { model: 'gpt-6', provider: 'openai' }, balanced: { model: 'something-else', provider: 'openai' } }
  }, Promise.resolve(CATALOG), 'claude-cli');
  for (let i = 0; i < 2; i++) {
    r.open(); await tick();
    const deep = r.nodes.get('#tm-reasoning'), mid = r.nodes.get('#tm-balanced'), fast = r.nodes.get('#tm-fast');
    assert.equal(deep.value, 'openai|gpt-6');
    assert.equal(mid.value, 'claude-cli|claude-opus-5-5', 'a provider recorded for a DIFFERENT model (an older build changed the pin) is ignored');
    assert.equal(fast.value, 'claude-cli|claude-opus-5-5', 'an older bare pin reads as a model on the active provider');
    for (const s of [deep, mid, fast]) {
      assert.equal(s.options.filter(o => o.value === s.value).length, 1);
      assert.ok(s.options.every(o => !/not in catalog|unverified/.test(o.textContent)));
    }
  }
  assert.ok(r.calls.length >= 1);
  const dev = rig({ fast: { model: 'gpt-6', provider: 'openai' } }, Promise.resolve(CATALOG), 'claude-cli');
  dev.open(); await tick();
  assert.equal(dev.nodes.get('#tm-fast').value, 'openai|gpt-6', 'a { model, provider } pin from a 12-08 dev build still reads');
});

test('a different provider responding cannot disprove the saved model on an offline provider', async () => {
  const stored = { fast:'saved-model', via:{fast:{model:'saved-model', provider:'openai'}} };
  const r = rig(stored, Promise.resolve([CATALOG[0], {...CATALOG[2], fallback:true}]), 'claude-cli', p => p === 'claude-cli');
  r.open(); await tick();
  const sel = r.nodes.get('#tm-fast');
  assert.equal(sel.value, 'openai|saved-model');
  assert.match(sel.options[1].textContent, /unverified/);
  assert.deepEqual(JSON.parse(r.values.get('starnet.tierModels.v1')), stored);
});

test('catalog failure preserves saved pins without claiming absence; successful absence is labeled', async () => {
  for (const [response, label] of [[Promise.reject(new Error('offline')), /unverified/], [Promise.resolve([]), /not in catalog/]]) {
    const stored = { fast: 'saved-model', via: { fast: { model: 'saved-model', provider: 'openai' } } };
    const r = rig(stored, response); r.open();
    await tick();
    const sel = r.nodes.get('#tm-fast');
    assert.equal(sel.value, 'openai|saved-model');
    assert.match(sel.options[1].textContent, label);
    assert.deepEqual(JSON.parse(r.values.get('starnet.tierModels.v1')), stored, 'opening never rewrites the saved pin');
  }
});

// 0.17.0 hold, OV4: a form that says saved when the write failed, and one that writes back a whole old copy
const pick = (r, tier, value) => { const sel = r.nodes.get('#tm-' + tier); assert.ok(sel.options.some(o => o.value === value), value + ' is in the list'); sel.value = value; sel.handlers.change(); return r.nodes.get('#tm-msg'); };
const stored = r => JSON.parse(r.values.get('starnet.tierModels.v1'));

test('a choice the storage refused is not called saved, and the list goes back to what is stored', async () => {
  const r = rig({ fast: 'gpt-6', via: { fast: { model: 'gpt-6', provider: 'openai' } } }, Promise.resolve(CATALOG), 'claude-cli');
  r.open(); await tick();
  const set = r.values.set; r.values.set = () => { throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' }); };
  const msg = pick(r, 'fast', 'claude-cli|claude-opus-5-5');
  assert.match(msg.textContent, /^Could not save/); assert.equal(msg.className, 'msg', 'said as a failure');
  assert.equal(r.nodes.get('#tm-fast').value, 'openai|gpt-6', 'the list shows the model that is still saved');
  r.values.set = set;
  assert.match(pick(r, 'fast', 'claude-cli|claude-opus-5-5').textContent, /^✓ New FAST agents will use claude-opus-5-5 via claude-cli$/, 'picked again once there is room, it is saved');
  assert.equal(stored(r).fast, 'claude-opus-5-5');
});

test('two windows: a change in one keeps what the other chose since it was opened, and shows it', async () => {
  const left = rig({}, Promise.resolve(CATALOG), 'claude-cli'), right = rig({}, Promise.resolve(CATALOG), 'claude-cli');
  right.values.get = k => left.values.get(k); right.values.set = (k, v) => left.values.set(k, v);
  left.open(); right.open(); await tick();
  pick(left, 'fast', 'openai|gpt-6');
  const msg = pick(right, 'balanced', 'openrouter|openai/gpt-6-astra');
  assert.equal(msg.className, 'msg ok');
  const now = stored(left);
  assert.deepEqual([now.fast, now.via.fast.provider, now.balanced, now.via.balanced.provider], ['gpt-6', 'openai', 'openai/gpt-6-astra', 'openrouter']);
  assert.equal(right.nodes.get('#tm-fast').value, 'openai|gpt-6', 'the other window\'s choice is on the screen too');
  assert.match(pick(right, 'reasoning', 'openai|gpt-6').textContent, /New DEEP agents/, 'a tier is called what its row is called');
  pick(right, 'fast', ''); assert.equal(stored(left).fast, undefined, 'and can be cleared from here'); assert.equal(stored(left).balanced, 'openai/gpt-6-astra');
});
