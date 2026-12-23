/* node test/effort-survives-reopen.test.js: the thinking level a person picked is never changed by the station itself.

   12-22, found on a copy of a real station: each time StarNet was opened, the button said OFF and the next message went out
   with no thinking at all. The dock drew itself before the model list was in, took a model outside the few known families
   for one with no levels, and SAVED the 'none' it had only meant to show. The same 'none' also stuck after a visit to a
   model that has no levels (0.16.0 did both).

   12-23: the level held over such a visit lived in the page's memory only. After a restart HIGH, LOW and OFF all came back as
   MEDIUM. The last choice of each agent is now part of the station's save.

   Laws, on the real dock, the real agent records of app.js and the real effort store of harness.js:
     • before the list is in, drawing the dock saves nothing and shows the level as it is stored;
     • once the list says what the model takes, a level it lacks is moved to one it has, as before;
     • a model without levels runs at 'none', and the next model with levels gets the agent's own last choice back, OFF included,
       however often the station was closed in between and whichever way the model was changed;
     • an agent that never chose a level starts on the usual one, and never on another agent's;
     • a level set since (an older version, a hand) is the choice, not the one kept before it. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs'), path = require('path'), vm = require('vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', f), 'utf8').replace(/\r\n/g, '\n');
const src = read('modeldock.js'), app = read('app.js'), harness = read('harness.js');
const Dock = require('../frontend/app/modeldock.js');
const cut = (from, to, all = src) => { const a = all.indexOf(from), b = all.indexOf(to, a); A.ok(a > 0 && b > a, 'found ' + from.trim().slice(0, 40)); return all.slice(a, b); };
const fn = name => { const body = A.fnBody(app, '  function ' + name + '('); A.ok(body && body.length < 9000, 'found ' + name); return body; };
const DOCK = cut('  const cataloged = item', '  async function fetchProviderModels(') + '\n' + cut('  const hasLevels = item =>', '  // Build the injected chrome');
const APP = ['stationDefaultWire', 'focusWire', 'noteWirePin', 'applyWire', 'setStationProvider', 'setAgentModelPin', 'applyQuickModel', 'serializeAgentLite', 'rehydrateRoster', 'noteEffortSource', 'noteEffortPick', 'effortPickOf'].map(fn).join('\n');
const CHOICE = cut("choice: () => (agent &&", ', identity:', app).slice('choice: '.length);
const STORE = cut('  function defaultReasoningEffortForProvider(provider)', '  // 0.12.5 reasoning migration', harness);

const LEVELS = { id: 'moonshotai/kimi-k3', provider: 'openrouter', reasoningEfforts: ['low', 'high'] };
const OTHER = { id: 'openai/gpt-5', provider: 'openrouter', reasoningEfforts: ['none', 'low', 'medium', 'high'] };
const PLAIN = { id: 'some/plain-model', provider: 'openrouter', supportsReasoning: false };
const GROQ = { id: 'groq/thinker', provider: 'groq', reasoningEfforts: ['none', 'low', 'medium', 'high'] };

/* A station: the page over its saved agents (the Overseer first). close() is what the save holds, as text; opening a station on that
   text is the restart. The page's own per-provider slots do not survive it here: the save alone must be enough. */
function station(saved, models) {
  const rows = JSON.parse(saved), slots = {}, wire = { prov: 'openrouter', model: '' };
  const box = {
    models: models || [LEVELS, OTHER, PLAIN, GROQ], normalizeProvider: Dock.labels.normProvider, normalizeProviderId: p => String(p || ''), normalizeEffort: Dock.normalizeEffort,
    clampEffortForModel: Dock.efforts.clamp, effortOptionsFor: Dock.efforts.optionsFor,
    LS: { effort: 'e' }, readScoped: (k, p) => slots[p] || '', writeScoped: (k, p, v) => { slots[p] = v; }, getProv: () => wire.prov,
    agents: new Map(), agent: null, wirePinOwner: '', DATA: { DEFAULT_SKIN: 'x' }, executionProfileOf: () => 'local', agentDocs() {}, composeSystemPrompt: () => '', registerAgent() {}, crewDefaultsOn: () => false, cliEffortOn: () => true,
    el: () => null, syncChannels() {}, pushRoster() {}, persist() {}, reflect() {}, renderList() {}, renderEfforts() {}, closeDock() {}, providerLabel: String, shortModelLabel: String, effortLabel: String
  };
  vm.runInNewContext(STORE + '\nvar Harness = { getReasoningEffort, setReasoningEffort, clearReasoningEffort, normalizeReasoningEffort };\n' + APP
    + '\nvar opts = { apply: applyQuickModel, choice: ' + CHOICE + ' };\nconst currentEffort = () => Harness.getReasoningEffort();\n' + DOCK
    + '\nvar ModelDock = { moveEffort };\nthis.api = { ensure: ensureCurrentEffort, choose: applyModel, level: applyEffort, pin: setAgentModelPin, provider: setStationProvider, focusWire, applyWire, serializeAgentLite, rehydrateRoster, effortPickOf };', box);
  Object.assign(box.Harness, { getProv: () => wire.prov, setProv: p => { wire.prov = p; }, getModel: () => wire.model, setModel: m => { wire.model = m; } });
  const here = wireNow => box.models.find(m => m.id === wireNow.model && m.provider === wireNow.prov) || { id: wireNow.model, name: wireNow.model, provider: wireNow.prov };
  box.getModel = () => wire.model; box.provider = () => wire.prov; box.currentModelItem = () => here(wire);
  box.agent = rows[0]; box.agents.set('agent', rows[0]);
  box.api.rehydrateRoster(rows);
  const s = {
    on(id) { box.agent = box.agents.get(id); box.api.applyWire(box.api.focusWire(box.agent)); box.api.ensure(); return s; },   // that agent's chat is opened
    level(e) { box.api.level(e); return s; }, model(m) { box.api.choose(m); return s; }, pin: (...a) => { box.api.pin(...a); box.api.ensure(); return s; }, provider: (...a) => { box.api.provider(...a); return s; },
    sends: () => box.Harness.getReasoningEffort(wire.prov),   // what the next message carries (harness.js chat())
    row: id => box.agents.get(id), picked: id => box.api.effortPickOf(box.agents.get(id)).effortPicked === true,
    close: () => JSON.stringify([box.agents.get('agent'), ...[...box.agents.values()].filter(a => a.id !== 'agent').map(box.api.serializeAgentLite)])
  };
  return s.on('agent');
}
const agent = (id, m, more) => ({ id, name: id.toUpperCase(), model: m && m.id, provider: m && m.provider, ...more });
const CREW = JSON.stringify([agent('agent', OTHER, { reasoningEffort: 'medium' }), agent('nova', OTHER, { reasoningEffort: 'medium' }), agent('pixel', OTHER, { reasoningEffort: 'medium' })]);

/* the dock alone over one agent. Opened on the level and model the last one was left on, it is that agent after a restart: it reads
   the record the save holds, not only the level. */
let left = null;
function dock(stored, current, models) {
  const rec = left && left.reasoningEffort === stored && left.model === current.id ? JSON.parse(JSON.stringify(left)) : { reasoningEffort: stored, model: current.id };
  const st = { effort: stored, saved: [], current, models: models || [] };
  const box = {
    st, get models() { return st.models; }, normalizeEffort: Dock.normalizeEffort,
    currentEffort: () => st.effort, clampEffortForModel: Dock.efforts.clamp, effortOptionsFor: Dock.efforts.optionsFor,
    currentModelItem: () => st.models.find(m => m.id === st.current.id) || { id: st.current.id, name: st.current.id, provider: st.current.provider },
    normalizeProvider: Dock.labels.normProvider, provider: () => 'openrouter', getModel: () => st.current.id,
    Harness: { setReasoningEffort: e => { st.saved.push(e); st.effort = e; }, setProv() {}, setModel(id) { st.current = { id, provider: 'openrouter' }; } },
    opts: { apply: sel => { st.effort = sel.effort; left = { reasoningEffort: sel.effort, model: sel.model, effortChoice: sel.choice }; Object.assign(rec, left); }, choice: () => rec.effortChoice || '' }, reflect() {}, renderList() {}, renderEfforts() {}, closeDock() {}
  };
  vm.runInNewContext(DOCK + '\nthis.ensure = ensureCurrentEffort; this.choose = applyModel;', box);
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
  left = null;
  const d = dock('none', PLAIN, [LEVELS, OTHER, PLAIN]);
  A.eq(d.choose(OTHER), 'medium', 'an agent that never chose a level, on a model without levels: the usual level, not a stuck OFF');
}
{
  const d = dock('none', OTHER, [LEVELS, OTHER, PLAIN]);
  A.eq(d.choose(Object.assign({}, OTHER, { id: 'openai/gpt-5-mini' })), 'none', 'OFF the person picked on a model with levels stays OFF');
}

// ---- each agent's last choice, through a model without levels and a restart ----
for (const level of ['high', 'low', 'none']) {
  let s = station(CREW).on('nova').level(level);
  A.eq(s.sends(), level, level + ': chosen on a model that has it');
  s.model(PLAIN);
  A.eq([s.sends(), s.row('nova').reasoningEffort], ['none', 'none'], level + ': a model without levels is sent none');
  A.eq(station(s.close()).on('nova').model(OTHER).sends(), level, level + ': back after a restart');
  s = station(station(s.close()).close()).on('nova');
  A.eq(s.sends(), 'none', level + ': two restarts later the model without levels is still sent none');
  A.eq([s.model(OTHER).sends(), s.row('nova').reasoningEffort], [level, level], level + ': and the choice is what the next message carries, and what the agent holds');
  A.eq(s.on('pixel').sends(), 'medium', level + ': PIXEL keeps its own');
  A.eq(station(s.close()).on('pixel').model(PLAIN).model(OTHER).sends(), 'medium', level + ': also after the same trip');
  // the Overseer is saved whole, by another path
  s = station(CREW).level(level).model(PLAIN);
  A.eq(station(s.close()).model(OTHER).sends(), level, level + ': the Overseer too');
  // /model in the terminal or a chat app, and the CONFIG card's model save on a model without levels
  s = station(CREW).on('nova').level(level).on('pixel').pin('nova', PLAIN.id, PLAIN.provider);
  s = station(s.close()).pin('nova', OTHER.id, OTHER.provider);
  A.eq(s.on('nova').sends(), level, level + ': a model changed from the terminal brings it back');
  A.eq(s.pin('nova', PLAIN.id, PLAIN.provider).pin('nova', OTHER.id, OTHER.provider).sends(), level, level + ': with that agent\'s chat open, on the very next message');
  s = station(CREW).on('nova').level(level).pin('nova', PLAIN.id, PLAIN.provider, '');
  A.eq(s.sends(), 'none', level + ': saved on the CONFIG card with nothing to choose');
  A.eq(station(s.close()).on('nova').model(OTHER).sends(), level, level + ': is no choice of a level');
  // the station's provider is changed and the list there has the model with levels
  s = station(CREW).level(level).model(PLAIN);
  A.eq(station(s.close()).provider('groq', GROQ.id).sends(), level, level + ': another provider in SETTINGS');
}
{   // three agents at once
  let s = station(CREW).on('agent').level('none').on('nova').level('high').on('pixel').level('low');
  for (const id of ['agent', 'nova', 'pixel']) s.on(id).model(PLAIN);
  s = station(s.close());
  A.eq(['pixel', 'agent', 'nova'].map(id => s.on(id).model(OTHER).sends()), ['low', 'none', 'high'], 'each gets its own back');
  const fresh = station(JSON.stringify([agent('agent', OTHER, { reasoningEffort: 'high', effortChoice: 'high' }), agent('nova', PLAIN, { reasoningEffort: 'none' })]));
  A.eq(fresh.on('nova').model(OTHER).sends(), 'medium', 'an agent that never chose one starts on the usual level, not on the Overseer\'s HIGH');
}
{   // Claude is sent a level only when the person picked it: the mark goes with the choice, and is not said of a level the model forced
  let s = station(CREW).on('nova').level('high');
  const seen = [s.picked('nova'), s.model(PLAIN).picked('nova')];
  s = station(s.close()).on('nova');
  A.eq([...seen, s.picked('nova'), s.model(OTHER).picked('nova'), s.on('pixel').model(PLAIN).model(OTHER).picked('pixel')], [true, false, false, true, false], 'picked, then not on the model without levels, and again on the next');
}
{   // a model that has only some levels
  const s = station(CREW).on('nova').level('medium').model(LEVELS);
  A.eq(s.sends(), Dock.efforts.clamp('medium', LEVELS), 'MEDIUM on a model with LOW and HIGH runs at the nearest');
  A.eq(station(s.close()).on('nova').model(OTHER).sends(), 'medium', 'and is MEDIUM again on the next one');
}
{   // set since: StarNet 0.16.0 keeps a field it does not know on the Overseer, and moves the level itself
  const old = level => JSON.stringify([agent('agent', OTHER, { reasoningEffort: level, effortChoice: 'high' })]);
  A.eq(station(old('low')).model(PLAIN).model(OTHER).sends(), 'low', 'LOW set by an older version is the choice now');
  A.eq(station(old('none')).model(PLAIN).model(OTHER).sends(), 'none', 'OFF set by an older version as well');
  A.eq(station(CREW).on('nova').level('high').pin('nova', OTHER.id, OTHER.provider, '').model(PLAIN).model(OTHER).sends(), 'medium', 'AUTO saved on the CONFIG card lets the choice go');
}
{   // an agent that follows the station's model keeps the level it was given by hand; the class's own default is not one
  const rows = JSON.stringify([agent('agent', OTHER, { reasoningEffort: 'low' }), agent('nova', null, { reasoningEffort: 'high', effortChoice: 'high' }), agent('pixel', null, { reasoningEffort: 'high', effortSource: 'class' })]);
  const s = station(rows);
  A.eq(['nova', 'pixel'].map(id => s.on(id).sends()), ['high', 'low'], 'a station follower after a restart');
}

/* ---- the MODEL form on an agent's page (stationui.js, over the real picker): it shows the level that runs, and brings the agent's own
   choice along to the model you pick, by the dock's rule. 12-23: it knew only the level that ran, so HIGH came back as OFF. ---- */
const FORM = cut("    const mSave = body.querySelector('#ag-model-save');", "    const mClear = body.querySelector('#ag-model-clear');", read('stationui.js'));
const select = () => { const on = {}; let kids = [], v = ''; const flat = o => o.kids ? o.kids.flatMap(flat) : [String(o.value)];
  return { on, querySelector: () => null, addEventListener: (t, f) => { on[t] = f; }, appendChild: o => { kids.push(o); }, set innerHTML(h) { kids = h ? [{ value: '' }] : []; v = ''; }, get value() { return v; }, set value(x) { v = kids.flatMap(flat).includes(x) ? x : ''; }, press(x) { this.value = x; on.change(); } }; };
async function form(s, id) {
  const model = select(), effort = select(), save = { addEventListener: (_t, f) => { save.press = f; } }, msg = {};
  const root = { querySelector: q => q === '.mp-model' ? model : q === '.mp-effort' ? effort : null }, parts = { '#ag-model-save': save, '#ag-model-msg': msg, '#ag-model-pick': root };
  const Picker = require('../frontend/app/modelpicker.js'), filled = [];
  const ModelPicker = Object.assign({}, Picker, { populate: (...x) => { const p = Picker.populate(...x); filled.push(p); return p; } });
  new Function('body', 'a', 'access', 'ModelPicker', 'sfx', 'rerender', FORM)({ querySelector: q => parts[q] || null }, s.row(id), { config: { setModel: s.pin, apply: () => true } }, ModelPicker, () => {}, () => {});
  await Promise.all(filled);
  return { shows: () => effort.value, model: m => model.press(m.provider + '|' + m.id), level: e => effort.press(e), save: () => save.press() };
}
(async () => {
  const was = [global.ModelDock, global.document, global.Option];
  const el = () => ({ value: '', kids: null, appendChild(o) { (this.kids = this.kids || []).push(o); } });
  global.document = { createElement: el }; global.Option = function (_t, v) { return Object.assign(el(), { value: v }); };
  global.ModelDock = Object.assign({}, Dock, { catalog: async () => [LEVELS, OTHER, PLAIN, GROQ] });
  try {
    for (const level of ['high', 'low', 'none']) {
      const s = station(station(CREW).on('nova').level(level).model(PLAIN).close()).on('nova'), f = await form(s, 'nova');
      A.eq(f.shows(), 'none', level + ': on a model without levels the form shows OFF, which is what runs');
      f.model(OTHER); A.eq(f.shows(), level, level + ': picked on the page, the next model shows it again');
      f.save(); A.eq([s.sends(), s.row('nova').reasoningEffort, s.row('nova').effortChoice], [level, level, level], level + ': saved, it is what the next message carries');
      A.eq(s.on('pixel').sends(), 'medium', level + ': and PIXEL keeps its own');
    }
    { // a model with some of the levels: the form shows the one that runs, and a save that names no level keeps the choice
      const s = station(CREW).on('nova').level('medium').model(LEVELS), near = Dock.efforts.clamp('medium', LEVELS), f = await form(s, 'nova');
      A.eq(f.shows(), near, 'MEDIUM on a model with LOW and HIGH: the form shows the level that runs');
      f.save(); A.eq([s.sends(), s.model(OTHER).sends()], [near, 'medium'], 'SAVE with nothing changed keeps MEDIUM as the choice');
      const g = await form(s, 'nova'); g.model(LEVELS); A.eq(g.shows(), near, 'the other way round: the form shows the nearest before you save');
      g.save(); A.eq([s.sends(), s.model(OTHER).sends()], [near, 'medium'], 'and MEDIUM is back on the next one');
    }
    { // a level picked in the form is a choice
      const s = station(CREW).on('nova').level('high').model(PLAIN), f = await form(s, 'nova');
      f.model(OTHER); f.level('low'); f.save(); A.eq([s.sends(), s.model(PLAIN).model(OTHER).sends()], ['low', 'low'], 'LOW picked in the form is the choice from then on');
      const g = await form(s, 'nova'); g.level(''); g.save(); A.eq(s.row('nova').reasoningEffort, null, 'AUTO picked in the form lets it go');
      const old = station(JSON.stringify([agent('agent', OTHER, { reasoningEffort: 'low', effortChoice: 'high' })])), h = await form(old, 'agent');
      A.eq(h.shows(), 'low', 'a level set by an older version since is the one it shows');
    }
    { // an agent that never chose one
      const s = station(JSON.stringify([agent('agent', OTHER, { reasoningEffort: 'high' }), agent('nova', PLAIN, { reasoningEffort: 'none' })])).on('nova'), f = await form(s, 'nova');
      f.model(OTHER); A.eq(f.shows(), 'medium', 'an agent that never chose: the usual level, not OFF');
      f.save(); A.eq([s.sends(), s.row('nova').reasoningEffort], ['medium', 'medium'], 'and that is what it runs at');
    }
  } finally { [global.ModelDock, global.document, global.Option] = was; }
  A.report('effort-survives-reopen.test');
})().catch(e => { console.error(e); process.exit(1); });
