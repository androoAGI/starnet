/* node test/effort-survives-reopen.test.js: the thinking level a person picked is never changed by the station itself.

   12-22, found on a copy of a real station: each time StarNet was opened, the button said OFF and the next message went out
   with no thinking at all. The dock drew itself before the model list was in, took a model outside the few known families
   for one with no levels, and SAVED the 'none' it had only meant to show. The same 'none' also stuck after a visit to a
   model that has no levels (0.16.0 did both).

   Laws, on the real dock:
     • before the list is in, drawing the dock saves nothing and shows the level as it is stored;
     • once the list says what the model takes, a level it lacks is moved to one it has, as before;
     • a model without levels runs at 'none', and the next model with levels gets the level held before it back;
     • OFF picked by the person on a model that has levels stays OFF on the next model. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs'), path = require('path'), vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'modeldock.js'), 'utf8').replace(/\r\n/g, '\n');
const Dock = require('../frontend/app/modeldock.js');
const cut = (from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a); A.ok(a > 0 && b > a, 'found ' + from.trim().slice(0, 40)); return src.slice(a, b); };
const ensure = cut('  const cataloged = item', '  async function fetchProviderModels(');
const pick = cut('  const heldEffort = new Map();', '  function applyEffort(id)');

const LEVELS = { id: 'moonshotai/kimi-k3', provider: 'openrouter', reasoningEfforts: ['low', 'high'] };
const OTHER = { id: 'openai/gpt-5', provider: 'openrouter', reasoningEfforts: ['none', 'low', 'medium', 'high'] };
const PLAIN = { id: 'some/plain-model', provider: 'openrouter', supportsReasoning: false };

function dock(stored, current, models) {
  const st = { effort: stored, saved: [], current, models: models || [] };
  const box = {
    st, get models() { return st.models; },
    currentEffort: () => st.effort, clampEffortForModel: Dock.efforts.clamp, effortOptionsFor: Dock.efforts.optionsFor,
    currentModelItem: () => st.models.find(m => m.id === st.current.id) || { id: st.current.id, name: st.current.id, provider: st.current.provider },
    normalizeProvider: Dock.labels.normProvider, provider: () => 'openrouter',
    Harness: { setReasoningEffort: e => { st.saved.push(e); st.effort = e; }, setProv() {}, setModel(id) { st.current = { id, provider: 'openrouter' }; } },
    opts: { apply: sel => { st.effort = sel.effort; }, identity: () => st.who || 'nova' }, reflect() {}, renderList() {}, closeDock() {}
  };
  vm.runInNewContext(ensure + '\n' + pick + '\nthis.ensure = ensureCurrentEffort; this.choose = applyModel;', box);
  return { st, ensure: () => box.ensure(), choose: m => { box.choose(m); return st.effort; } };
}

for (const level of ['high', 'low', 'medium', 'none']) {
  const d = dock(level, LEVELS);
  A.eq([d.ensure(), d.st.saved, d.st.effort], [level, [], level], 'the list is not in yet: ' + level + ' is shown and nothing is saved');
}
{
  const guess = Object.assign({}, LEVELS, { reasoningEfforts: undefined, fallback: true, unverifiedCurrent: true });
  const d = dock('high', LEVELS, [guess]);
  A.eq([d.ensure(), d.st.saved], ['high', []], 'the list failed and holds only our own stand-in for the model: still nothing saved');
}
{
  const d = dock('medium', LEVELS, [LEVELS]);
  A.eq([d.ensure(), d.st.saved.length], [Dock.efforts.clamp('medium', LEVELS), 1], 'the list says the model has no MEDIUM: moved to one it has, and saved');
  A.ok(d.st.effort !== 'none', 'and that is never OFF');
}
{
  const d = dock('high', OTHER, [LEVELS, OTHER, PLAIN]);
  A.eq(d.choose(PLAIN), 'none', 'a model without levels runs at none');
  A.eq(d.choose(LEVELS), 'high', 'the next model with levels gets HIGH back');
}
{
  const d = dock('none', PLAIN, [LEVELS, OTHER, PLAIN]);
  A.eq(d.choose(OTHER), 'medium', 'nothing held (the station was just opened on a model without levels): the usual level, not a stuck OFF');
}
{
  const d = dock('none', OTHER, [LEVELS, OTHER, PLAIN]);
  A.eq(d.choose(Object.assign({}, OTHER, { id: 'openai/gpt-5-mini' })), 'none', 'OFF the person picked on a model with levels stays OFF');
  d.st.effort = 'none'; d.st.current = OTHER;
  A.eq([d.choose(PLAIN), d.choose(OTHER)], ['none', 'none'], 'also across a model without levels');
}
{   // the level held for one agent never reaches another (12-23)
  const d = dock('high', OTHER, [LEVELS, OTHER, PLAIN]);
  A.eq(d.choose(PLAIN), 'none', 'NOVA goes to a model without levels, HIGH is held for that agent');
  d.st.who = 'pixel'; d.st.effort = 'none'; d.st.current = PLAIN;
  A.eq(d.choose(OTHER), 'medium', 'PIXEL, who never chose a level, starts on the usual one, not on NOVA\'s HIGH');
  d.st.who = 'nova'; d.st.effort = 'none'; d.st.current = PLAIN;
  A.eq(d.choose(OTHER), 'high', 'and NOVA still gets that own level back');
}
A.report('effort-survives-reopen.test');
