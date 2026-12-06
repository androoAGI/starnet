/* node test/effort-save-on-agent.test.js — A PICKED REASONING LEVEL IS SAVED ON THE AGENT (12-05 user report: "my agents
   always run on low even when I set MEDIUM or HIGH", GPT 6 Luna on a ChatGPT subscription, v0.15.5).

   Reproduced live on the 0.15.5 tag against a fake Codex endpoint: HIGH picked on the RESUME screen went out as high, then
   one agent switch and back sent low while the dock still showed MEDIUM lit, and pressing that lit MEDIUM changed nothing.
   Four seams, each run here as the real source:
     E1 Harness.getReasoningEffort() with no provider read the current provider's slot but OpenRouter's default, so an empty
        Codex slot read MEDIUM on the dock while the run (which names its provider) went out at Codex's own default.
     E2 RESUME (onWakeAttempt) stamped the provider and model it had just proved onto the saved Overseer but not the level the
        screen showed, so that level lived only in the per-provider slot and the first agent switch cleared it.
     E3 a press on the dock's LIT level was skipped, so it could never save a level only the slot held onto the agent.
     E4 the CONFIG SAVE of a station follower dropped the level chosen in its effort select with nothing said
        (test/agent-model-select.test.js runs that handler). */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const A = require('./_assert.js');

const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const bounded = (body, src, what) => { A.ok(body.length > 40 && body.length < src.length / 4, what + ': the slice is found and bounded (' + body.length + ' chars)'); return body; };

for (const dir of ['frontend/app/', 'website/app/app/']) {
  // ---- E1: the page's effort read takes its default from the provider whose slot it reads -----------------------------------
  const harness = read(dir + 'harness.js');
  const fns = ['  function defaultReasoningEffortForProvider(provider)', '  function normalizeReasoningEffort(value)', '  const getReasoningEffort = provider =>']
    .map(h => bounded(A.fnBody(harness, h), harness, dir + 'harness.js ' + h.trim()));
  const page = { cur: 'openrouter', slots: {} };
  const H = vm.runInNewContext(fns.join('\n') + '\n({ getReasoningEffort, defaultReasoningEffortForProvider });', {
    LS: { effort: 'starnet.byok.reasoningEffort' },
    normalizeProviderId: p => String(p || 'openrouter'),
    getProv: () => page.cur,
    readScoped: (base, p) => page.slots[p || page.cur] || ''
  });
  for (const p of ['codex', 'kimi', 'ollama', 'openrouter', 'anthropic']) {
    page.cur = p; page.slots = {};
    A.eq(H.getReasoningEffort(), H.getReasoningEffort(p), dir + ' E1: ' + p + ' current, empty slot: a bare read is the named read (' + H.getReasoningEffort(p) + ')');
    A.eq(H.getReasoningEffort(), H.defaultReasoningEffortForProvider(p), dir + ' E1: ' + p + ': an empty slot reads that provider\'s own default');
    page.slots[p] = 'high';
    A.eq(H.getReasoningEffort(), 'high', dir + ' E1: ' + p + ': a set slot reads as set');
  }
  page.cur = 'kimi'; page.slots = {};
  A.eq(H.getReasoningEffort(), 'none', dir + ' E1: Kimi with nothing chosen reads OFF, never OpenRouter\'s MEDIUM');

  // ---- E2: RESUME carries the level the screen showed onto the Overseer ------------------------------------------------------
  const app = read(dir + 'app.js');
  const resume = bounded(A.fnBody(app, '    if (resumingSaved) {\n      const s = resumingSaved; resumingSaved = null;'), app, dir + 'app.js resume branch');
  function wake(saved, shown) {
    const ctx = { resumingSaved: saved, model: 'gpt-6-luna', noted: [], resumed: null };
    ctx.Harness = { getProv: () => 'codex', getReasoningEffort: p => (p === 'codex' ? shown : 'medium') };
    ctx.noteEffortSource = (a, source, pick) => ctx.noted.push([a.id, source, pick]);
    ctx.resumeInto = s => { ctx.resumed = s; };
    const ret = vm.runInNewContext('(function () {\n' + resume + '\n  return false;\n})()', ctx);
    return Object.assign(ctx, { ret });
  }
  const moved = wake({ prov: 'openrouter', reasoningEffort: 'low', agent: { id: 'agent', provider: 'openrouter', model: 'old', reasoningEffort: 'low', effortPicked: true } }, 'high');
  A.eq(moved.ret, true, dir + ' E2: the saved station resumes');
  A.eq([moved.resumed.agent.provider, moved.resumed.agent.model], ['codex', 'gpt-6-luna'], dir + ' E2: the proved provider and model ride on the Overseer, as before');
  A.eq(moved.resumed.agent.reasoningEffort, 'high', dir + ' E2: the level the screen showed rides on the Overseer itself');
  A.eq(moved.resumed.reasoningEffort, 'high', dir + ' E2: …and on the save, so resumeInto puts that level in the slot, never the older one');
  A.eq(moved.noted, [['agent', 'pin', false]], dir + ' E2: a moved level drops a pick mark nobody vouches for (W3.8)');
  const kept = wake({ prov: 'codex', reasoningEffort: 'medium', agent: { id: 'agent', provider: 'codex', model: 'gpt-6-luna', reasoningEffort: 'medium' } }, 'medium');
  A.eq([kept.resumed.agent.reasoningEffort, kept.noted.length], ['medium', 0], dir + ' E2: an unchanged level leaves the marks as they were');
  const blank = wake({ prov: 'codex', agent: { id: 'agent', provider: 'codex', model: 'gpt-6-luna', reasoningEffort: null } }, 'xhigh');
  A.eq(blank.resumed.agent.reasoningEffort, 'xhigh', dir + ' E2: an Overseer that had no level of its own gets the one shown');

  // ---- E3: a press on the dock's LIT level still lands (saves it on the focused agent) ---------------------------------------
  const dock = read(dir + 'modeldock.js');
  const render = bounded(A.fnBody(dock, '  function renderEfforts()'), dock, dir + 'modeldock.js renderEfforts');
  const Dock = require(path.join(__dirname, '..', dir, 'modeldock.js'));
  const I = Dock._internals;
  function node(tag) {
    return { tag, children: [], dataset: {}, attrs: {}, listeners: {}, className: '', textContent: '', title: '', open: false, isConnected: true,
      set innerHTML(v) { this.children = []; }, get innerHTML() { return ''; },
      appendChild(c) { this.children.push(c); return c; }, setAttribute(k, v) { this.attrs[k] = v; },
      addEventListener(t, f) { this.listeners[t] = f; }, querySelector() { return null; }, querySelectorAll() { return []; }, contains() { return false; } };
  }
  const all = n => [n].concat(...(n.children || []).map(all));
  const applied = [];
  const wrap = node('div');
  const item = { id: 'gpt-6-luna', provider: 'codex', reasoningEfforts: ['low', 'medium', 'high', 'xhigh'] };
  vm.runInNewContext(render + '\nrenderEfforts();', {
    advancedEffortsOpen: true,
    el: id => (id === 'model-dock-efforts' ? wrap : null),
    document: { activeElement: null, createElement: node, createTextNode: t => ({ textContent: t, children: [] }) },
    currentModelItem: () => item, ensureCurrentEffort: () => 'medium', currentEffort: () => 'medium',
    reasoningPresetsFor: I.reasoningPresetsFor, reasoningPresetFor: I.reasoningPresetFor, effortForPreset: I.effortForPreset,
    effortOptionsFor: I.effortOptionsFor, dialLess: I.dialLess,
    effortDef: id => ({ id, label: String(id).toUpperCase(), title: id }),
    applyEffort: e => applied.push(e)
  });
  const buttons = all(wrap).filter(n => n.listeners && n.listeners.click);
  const litPreset = buttons.find(b => b.dataset.preset && /\bsel\b/.test(b.className));
  const litExact = buttons.find(b => b.dataset.effort && /\bsel\b/.test(b.className));
  A.ok(!!litPreset && litPreset.dataset.preset === 'medium', dir + ' E3: MEDIUM is the lit preset');
  A.ok(!!litExact && litExact.dataset.effort === 'medium', dir + ' E3: MED is the lit exact level under ADVANCED');
  litPreset.listeners.click();
  A.eq(applied, ['medium'], dir + ' E3: pressing the lit MEDIUM applies it (saved on the agent), never a skipped press');
  litExact.listeners.click();
  A.eq(applied, ['medium', 'medium'], dir + ' E3: pressing the lit exact level applies it too');
  buttons.find(b => b.dataset.preset === 'high').listeners.click();
  A.eq(applied[2], 'high', dir + ' E3: another preset still applies its own level');
}

A.report('effort-save-on-agent.test');
