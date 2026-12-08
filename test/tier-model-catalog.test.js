'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../frontend/app/stationui.js'), 'utf8');
const picker = fs.readFileSync(require.resolve('../frontend/app/modelpicker.js'), 'utf8');
const section = source.slice(source.indexOf("  const TIER_MODELS_KEY ="), source.indexOf('  // P1-8 NOTIFICATION'));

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

function rig(saved, catalog, active) {
  const values = new Map([['starnet.tierModels.v1', JSON.stringify(saved)]]);
  const nodes = new Map();
  for (const tier of ['reasoning', 'balanced', 'fast']) nodes.set('#tm-' + tier, el('select'));
  nodes.set('#tm-form', {}); nodes.set('#tm-msg', {});
  const calls = [];
  const norm = p => String(p || '').trim().toLowerCase();
  const ModelDock = {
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
  assert.equal(sel.options[0].textContent, '(station default)');
  assert.ok(sel.options.some(o => o.value === 'openrouter|openai/gpt-6-astra'), 'a model from a provider that is not the active one is pickable');
  sel.value = 'openrouter|openai/gpt-6-astra'; sel.handlers.change();
  assert.deepEqual(JSON.parse(r.values.get('starnet.tierModels.v1')).balanced, { model: 'openai/gpt-6-astra', provider: 'openrouter' });
  sel.value = ''; sel.handlers.change();
  assert.equal(JSON.parse(r.values.get('starnet.tierModels.v1')).balanced, undefined, 'the inherit row clears the pin');
});

test('saved pins (new shape and older bare strings) preselect once and survive reopening', async () => {
  const r = rig({ reasoning: { model: 'gpt-6', provider: 'openai' }, fast: 'claude-opus-5-5' }, Promise.resolve(CATALOG), 'claude-cli');
  for (let i = 0; i < 2; i++) {
    r.open(); await tick();
    const deep = r.nodes.get('#tm-reasoning'), fast = r.nodes.get('#tm-fast');
    assert.equal(deep.value, 'openai|gpt-6');
    assert.equal(fast.value, 'claude-cli|claude-opus-5-5', 'an older bare pin reads as a model on the active provider');
    for (const s of [deep, fast]) {
      assert.equal(s.options.filter(o => o.value === s.value).length, 1);
      assert.ok(s.options.every(o => !/not in catalog|unverified/.test(o.textContent)));
    }
  }
  assert.ok(r.calls.length >= 1);
});

test('catalog failure preserves saved pins without claiming absence; successful absence is labeled', async () => {
  for (const [response, label] of [[Promise.reject(new Error('offline')), /unverified/], [Promise.resolve([]), /not in catalog/]]) {
    const r = rig({ fast: { model: 'saved-model', provider: 'openai' } }, response); r.open();
    await tick();
    const sel = r.nodes.get('#tm-fast');
    assert.equal(sel.value, 'openai|saved-model');
    assert.match(sel.options[1].textContent, label);
    assert.deepEqual(JSON.parse(r.values.get('starnet.tierModels.v1')).fast, { model: 'saved-model', provider: 'openai' });
  }
});
