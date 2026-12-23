/* node test/station-default-wire.test.js — issue #24: "Follow station default" must follow the STATION, not the
   last pinned agent that was focused. focusAgent writes the focused agent's wire into the one global Harness wire
   every COMMS run reads; an unpinned agent used to keep whatever pin was there, so a specialist summoned on StarNet
   credits and later un-pinned kept sending runs as `starnet` — refused at 0s with "Out of managed credit" on a funded
   OpenRouter station. app.js is not node-loadable, so the wire helpers are lifted from source and run against a fake
   roster, and the call sites that must use them are locked against the source. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const appjs = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'app.js'), 'utf8');

function lift(name) {
  const start = appjs.indexOf('  function ' + name + '(');
  A.ok(start >= 0, name + ' exists in app.js');
  const end = appjs.indexOf('\n  }\n', start);
  return appjs.slice(start, end + 4);
}
const src = ['stationDefaultWire', 'savedStationProv', 'focusWire', 'applyWire'].map(lift).join('\n');
// the wire-pin tracker is two module lines (a `let` + a one-line helper), lifted verbatim
const pinDecl = (appjs.match(/\n  let wirePinOwner = '';\n  function noteWirePin\(a\) \{[^\n]*\}\n/) || [''])[0];
A.ok(pinDecl.length > 0, 'the wire-pin tracker exists in app.js');
function world(agentsList) {
  const agents = new Map(agentsList.map(a => [a.id, a]));
  const state = { prov: '', model: '', effort: '' };
  const Harness = {
    setProv: p => { state.prov = p; }, setModel: m => { state.model = m; }, setReasoningEffort: e => { state.effort = e; }
  };
  const fns = new Function('agents', 'Harness', pinDecl + src + '\nreturn { stationDefaultWire, savedStationProv, savedStationEffort, focusWire, applyWire, noteWirePin };')(agents, Harness);
  return Object.assign(fns, { agents, state });
}

const hero = { id: 'agent', model: 'openai/gpt-6-astra-pro', provider: 'openrouter', reasoningEffort: 'medium' };
const pinned = { id: 'chief', model: 'anthropic/claude-sonnet-5', provider: 'starnet', reasoningEffort: 'high' };
const unpinned = { id: 'researcher', model: null, provider: null, reasoningEffort: null };
const w = world([hero, pinned, unpinned]);

// the reporter's sequence: focus a starnet-pinned specialist, then an unpinned one
w.applyWire(w.focusWire(pinned));
A.eq(w.state.prov, 'starnet', 'a pinned agent still runs on its own pin');
A.eq(w.state.model, 'anthropic/claude-sonnet-5', 'a pinned agent still runs on its own model');
w.applyWire(w.focusWire(unpinned));
A.eq(w.state.prov, 'openrouter', 'an unpinned agent follows the station provider, not the last pin focused (#24)');
A.eq(w.state.model, 'openai/gpt-6-astra-pro', 'an unpinned agent follows the station model, not the last pin focused');
A.eq(w.state.effort, 'medium', 'an unpinned agent follows the station reasoning effort');

// clearing the focused agent's pin re-applies the station default at once
w.applyWire(w.focusWire(pinned));
pinned.model = null; pinned.provider = null; pinned.reasoningEffort = null;
w.applyWire(w.focusWire(pinned));
A.eq(w.state.prov, 'openrouter', 'FOLLOW STATION DEFAULT on the focused agent drops its starnet pin immediately');

// a pinned model with no provider takes the station provider, never a stale global
const legacy = { id: 'old', model: 'openai/gpt-4o-mini', provider: null };
A.eq(w.focusWire(legacy).provider, 'openrouter', 'a legacy pin without a provider rides the station provider');

// saves written while a pinned agent was focused carried its provider as the top-level `prov`
A.eq(w.savedStationProv({ prov: 'starnet', agent: { provider: 'openrouter' } }), 'openrouter', 'a poisoned save resumes on the hero\'s provider');
A.eq(w.savedStationProv({ prov: 'codex', agent: {} }), 'codex', 'an older save without a hero provider still resumes on its top-level prov');
A.eq(w.savedStationProv(null), '', 'no save → no provider');

// the call sites that must route through the station default
const focusBody = appjs.slice(appjs.indexOf('  function focusAgent('), appjs.indexOf('\n  }\n', appjs.indexOf('  function focusAgent(')));
A.ok(/applyWire\(wire\)/.test(focusBody) && /const wire = focusWire\(a\)/.test(focusBody), 'focusAgent applies focusWire (station default for unpinned agents)');
A.ok(!/if \(a\.provider && typeof Harness/.test(focusBody), 'focusAgent no longer writes only the fields an agent happens to carry');
A.ok(/applyWire\(focusWire\(a\)\);\s+\/\/ a CLEARED pin/.test(appjs), 'clearing the focused agent\'s pin re-applies the station default');
A.ok(/const fallbackProv = stationDefaultWire\(\)\.provider \|\|/.test(appjs), 'pushRoster pairs a pinned row\'s bare model with the station provider, not the focused pin');
// run-wire-resolver lane: an UNPINNED crew row carries no provider (it follows the station default on every surface); the
// Overseer's row keeps its provider (the station's provider choice)
A.ok(/provider: \(a\.model \|\| a\.id === 'agent'\) \? \(a\.provider \|\| fallbackProv\) : ''/.test(appjs), 'pushRoster stops stamping a provider onto unpinned crew rows');
A.ok(/const prov = \(hero && hero\.provider\) \|\|/.test(appjs), 'persist saves the station provider, not the focused agent\'s pin');
A.eq((appjs.match(/Harness\.setProv\(saved\.prov\)/g) || []).length, 0, 'no resume path restores the raw top-level saved.prov');
A.eq((appjs.match(/Harness\.setProv\(savedStationProv\(saved\)\)/g) || []).length, 3, 'all three resume paths restore the station provider');
// a /reasoning from the terminal with no app open changes the Overseer's row; the save's own top level still named the old effort, and COMMS ran on that
A.eq([w.savedStationEffort({ reasoningEffort: 'low', agent: { reasoningEffort: 'high' } }), w.savedStationEffort({ reasoningEffort: 'low', agent: {} }), w.savedStationEffort(null)], ['high', 'low', ''], 'the effort is the Overseer\'s own, an older save\'s top level only without one');
A.eq([(appjs.match(/Harness\.setReasoningEffort\(savedStationEffort\(saved\)\)/g) || []).length, (appjs.match(/setReasoningEffort\(saved\.reasoningEffort\)/g) || []).length], [3, 0], 'all three resume paths restore it');

// SETTINGS -> PROVIDERS moves the station default (the Overseer's pin), so unpinned agents follow the switch instead
// of the provider the station just left (a StarNet-credits station switched to a BYOK key kept sending `starnet`).
{
  const calls = [];
  const src2 = pinDecl + ['stationDefaultWire', 'focusWire', 'applyWire', 'setStationProvider'].map(lift).join('\n');
  const wire = { prov: 'starnet', model: 'anthropic/claude-sonnet-5' };
  const H2 = { setProv: p => { wire.prov = p; }, setModel: m => { wire.model = m; }, setReasoningEffort() {}, clearReasoningEffort() {} };
  const roster = new Map([
    ['agent', { id: 'agent', model: 'anthropic/claude-sonnet-5', provider: 'starnet', reasoningEffort: 'medium' }],
    ['scout', { id: 'scout', model: null, provider: null, reasoningEffort: null }],
    ['pinned', { id: 'pinned', model: 'own-model', provider: 'groq', reasoningEffort: 'high' }]
  ]);
  const f = new Function('agents', 'normalizeProviderId', 'pushRoster', 'persist', 'Harness', 'let agent = null;' + src2 + '\nreturn { focusWire, applyWire, setStationProvider, focus: a => { agent = a; applyWire(focusWire(a)); } };')(
    roster, p => String(p).trim().toLowerCase(), () => calls.push('roster'), () => calls.push('persist'), H2);
  A.eq(f.focusWire(roster.get('scout')).provider, 'starnet', 'before the switch an unpinned agent follows the Overseer');
  A.eq(f.setStationProvider('openrouter'), true, 'the Settings pick moves the station default');
  A.eq(f.focusWire(roster.get('scout')).provider, 'openrouter', 'an unpinned agent follows the Settings switch, not the provider the station left');
  A.eq(f.focusWire(roster.get('scout')).model, 'anthropic/claude-sonnet-5', 'the station model is kept (the dock reconciles an invalid one)');
  A.eq(calls, ['roster', 'persist'], 'unpinned roster rows and the save are rewritten');
  A.eq(f.setStationProvider('openrouter'), false, 'a repeat pick is a no-op');
  A.eq(calls.length, 2, '…and writes nothing again');

  // 12-22: the pick moved the provider alone, so schedules, the phone and every follower kept the OLD model under the NEW provider,
  // and with a specialist's chat open the new model landed on that specialist
  f.focus(roster.get('pinned'));
  A.eq([wire.prov, wire.model], ['groq', 'own-model'], 'a specialist with its own model is on the line');
  wire.prov = 'codex';                                   // the card moves the live wire first
  A.eq(f.setStationProvider('codex', 'gpt-6-luna'), true, 'the pick carries the new provider\'s model');
  A.eq([roster.get('agent').provider, roster.get('agent').model], ['codex', 'gpt-6-luna'], 'the Overseer has provider and model together');
  A.eq(f.focusWire(roster.get('scout')).model, 'gpt-6-luna', 'so does every agent that follows the station');
  A.eq([roster.get('pinned').provider, roster.get('pinned').model], ['groq', 'own-model'], 'the specialist on the line keeps its own model');
  A.eq([wire.prov, wire.model], ['groq', 'own-model'], '…and its chat keeps running on it');
  f.focus(roster.get('scout'));
  A.eq([wire.prov, wire.model], ['codex', 'gpt-6-luna'], 'a follower\'s chat runs on the new pair');
  f.setStationProvider('groq', '');
  A.eq([wire.prov, wire.model, roster.get('scout').model], ['groq', '', null], 'a provider without the model leaves none chosen, and pins nothing on the follower');
}
// 2026-10-21 user report: an Overseer with NO model let an unpinned agent keep the last crew pin in the wire (a StarNet
// slug), so runs went to managed credits or the dock cleared it to "no model selected for CLAUDE CODE".
{
  const bare = { id: 'agent', model: '', provider: 'claude-cli', reasoningEffort: '' };
  const starPin = { id: 'custom1', model: 'openai/gpt-6-luna', provider: 'starnet', reasoningEffort: 'high' };
  const free = { id: 'scout', model: null, provider: null, reasoningEffort: null };
  const v = world([bare, starPin, free]);
  v.applyWire(v.focusWire(starPin));
  A.eq(v.state.model, 'openai/gpt-6-luna', 'a crew pin still drives the wire while that agent is focused');
  v.applyWire(v.focusWire(free));
  A.eq(v.state.model, '', 'an unpinned agent never inherits the last crew pin when the Overseer has no model');
  A.eq(v.state.prov, 'claude-cli', 'it takes the station provider');
  v.applyWire(v.focusWire(bare));
  A.eq(v.state.model, '', 'the model-less Overseer does not resurrect the crew pin either');

  // an older station keeps its model only in the wire (hero saved with no model): focusing must NOT wipe it
  const L = world([{ id: 'agent', model: '', provider: 'codex' }, { id: 'r', model: null, provider: null }]);
  L.state.model = 'gpt-6-luna';
  L.applyWire(L.focusWire(L.agents.get('agent')));
  L.applyWire(L.focusWire(L.agents.get('r')));
  A.eq(L.state.model, 'gpt-6-luna', 'a station model that lives only in the wire survives focus changes');

  // a pin written straight to the wire (dock pick / pin editor, not applyWire) is tracked too
  const D = world([{ id: 'agent', model: '', provider: 'codex' }, { id: 'x', model: 'm-x', provider: 'starnet' }, { id: 'y', model: null }]);
  D.state.model = 'm-x'; D.noteWirePin(D.agents.get('x'));
  D.applyWire(D.focusWire(D.agents.get('y')));
  A.eq(D.state.model, '', 'a crew pin set by the dock is cleared when an unpinned agent takes focus');
  D.state.model = 'm-hero'; D.noteWirePin(D.agents.get('agent'));
  D.applyWire(D.focusWire(D.agents.get('y')));
  A.eq(D.state.model, 'm-hero', 'the Overseer is never a crew pin owner');
}
A.eq((appjs.match(/noteWirePin\((a|agent)\);/g) || []).length, 2, 'both direct pin writers (pin editor + dock) note the wire owner');

// FOLLOW STATION DEFAULT on the Overseer itself left the station with no model: phone, schedules and followers all refused to run
{
  const hero2 = { id: 'agent', model: 'm-1', provider: 'openrouter' }, crew = { id: 'scout', model: 'm-2', provider: 'groq' };
  const pin = new Function('agents', 'noteEffortSource', 'pushRoster', 'persist', 'const agent = null;' + lift('setAgentModelPin') + '\nreturn setAgentModelPin;')(
    new Map([['agent', hero2], ['scout', crew]]), () => {}, () => {}, () => {});
  A.eq(pin('agent', '', '', ''), false, 'the Overseer cannot be told to follow the station default: it is the default');
  A.eq([hero2.model, hero2.provider], ['m-1', 'openrouter'], '…and keeps its model');
  A.eq([pin('agent', 'm-3', 'groq', ''), hero2.model, hero2.provider], [true, 'm-3', 'groq'], 'another model is saved as before');
  A.eq([pin('scout', '', '', ''), crew.model], [true, null], 'a crewmate follows the station as before');

  // 12-22: another model saved on the Overseer (its CONFIG card, the Antigravity card) reaches the open chat of an agent that follows
  // the station: its next message used to go out on the old provider until the chat was switched
  const heroF = { id: 'agent', model: 'm-1', provider: 'starnet' }, scout = { id: 'scout', model: null, provider: null }, own = { id: 'own', model: 'm-own', provider: 'groq' };
  const pinF = open => { const wire = { prov: open.provider || 'starnet', model: open.model || 'm-1' };
    const H = { setModel: m => { wire.model = m; }, setProv: p => { wire.prov = p; }, setReasoningEffort() {}, clearReasoningEffort() {} };
    new Function('agents', 'agent', 'Harness', 'noteEffortSource', 'pushRoster', 'persist', 'let wirePinOwner = "";' + ['stationDefaultWire', 'focusWire', 'noteWirePin', 'applyWire', 'setAgentModelPin'].map(lift).join('\n') + '\nreturn setAgentModelPin;')(
      new Map([['agent', heroF], ['scout', scout], ['own', own]]), open, H, () => {}, () => {}, () => {})('agent', 'gemini-3-pro', 'antigravity', null);
    return [wire.prov, wire.model]; };
  A.eq(pinF(scout), ['antigravity', 'gemini-3-pro'], 'an open chat that follows the station takes the Overseer\'s new model at once');
  A.eq(pinF(own), ['groq', 'm-own'], '…and one with its own model keeps it');
}

const stationui = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'stationui.js'), 'utf8');
A.ok(/h\.setProv\(p\);\s*\n\s*\/\/[^\n]*\n\s*if \(typeof App !== 'undefined' && App\.setStationProvider\) App\.setStationProvider\(p\);/.test(stationui),
  'the Settings provider card moves the station default too');
A.ok(/App\.setStationProvider\(p, String\(def\)\);/.test(stationui) && !/\bh\.setModel\(def\)/.test(stationui), 'a sign-in provider\'s model goes to the station, not only to the open chat');
A.ok(/ModelDock\.stationPicked\(p\)/.test(stationui), 'a key provider\'s model is settled on the station');
{ // SETTINGS shows the station's provider and model, whichever agent's chat is open
  const src3 = stationui.slice(stationui.indexOf('  function stationBrain() {'), stationui.indexOf('\n  let codexStatusKnown'));
  // It reads App.agents(), which the app really has (12-22 live: it read a list nobody handed to Settings, so the panel showed the
  // open specialist's provider as ACTIVE while this test handed the list over and stayed green).
  const x = { id: 'x', provider: 'groq', model: 'own' }, follower = { id: 'f', model: null, provider: null };
  const brain = (heroRow, live, open) => new Function('H', 'App', src3 + '\nreturn [stationBrain().provider, stationBrain().model, activeProv()];')(
    () => ({ getProv: () => live[0], getModel: () => live[1] }), heroRow === undefined ? undefined : { agents: () => [x, heroRow], currentAgent: () => open || heroRow });
  A.ok(!/access\.agents/.test(stationui), 'nothing in Settings reads a crew list the app never passes');
  A.ok(/\n    agents: \(\) => liveAgents\(\)\.map\(serializeAgentLite\),/.test(appjs) && /\n    currentAgent: \(\) => agent,/.test(appjs) && /model: a\.model, provider: a\.provider/.test(lift('serializeAgentLite')), 'the app hands out every agent with its model and provider');
  A.ok(!/=== active && [^;]*getModel/.test(stationui), 'ACTIVE asks for the station\'s model, never the open chat\'s');
  A.eq(brain({ id: 'agent', provider: 'codex', model: 'gpt-6-luna' }, ['groq', 'own'], x), ['codex', 'gpt-6-luna', 'codex'], 'the Overseer\'s pair, not the open specialist\'s');
  A.eq(brain({ id: 'agent', provider: 'codex', model: '' }, ['groq', 'own'], x), ['codex', '', 'codex'], 'no model is not another agent\'s model');
  A.eq(brain({ id: 'agent', provider: 'groq', model: '' }, ['groq', 'own'], x), ['groq', '', 'groq'], '…not even when that agent uses the same provider');
  A.eq(brain({ id: 'agent', provider: 'codex', model: '' }, ['codex', 'kept']), ['codex', 'kept', 'codex'], 'an older save that kept its model in the wire still shows it');
  A.eq(brain({ id: 'agent', provider: 'codex', model: '' }, ['codex', 'kept'], follower), ['codex', 'kept', 'codex'], '…with a follower\'s chat open too');
  A.eq(brain(undefined, ['', '']), ['', '', 'openrouter'], 'before there is an Overseer: nothing chosen');
}

{ // A list that is confirmed later drops the station's model: with a follower's chat open that is the Overseer's to correct, not a pin on the follower
  const dock = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'modeldock.js'), 'utf8');
  const cut = n => { const a = dock.indexOf('  function ' + n + '('); return dock.slice(a, dock.indexOf('\n  }\n', a) + 5); };
  const run = open => { const did = [];
    new Function('normalizeProvider', 'catalogState', 'getModel', 'catalogEquivalent', 'clampEffortForModel', 'currentEffort', 'choiceNow', 'providerLabel', 'opts', 'App', 'Harness', cut('reconcileCurrentModel') + cut('settleStation') + '\nreconcileCurrentModel("groq", [{ id: "new" }]);')(
      p => p, { groq: { confirmed: true } }, () => 'gone', () => 'new', e => e, () => 'medium', () => 'medium', p => p, { apply: s => did.push('open agent ' + s.model) },
      { currentAgent: () => open, setStationProvider: (p, m) => did.push('station ' + p + ' ' + m) }, { setProv() {}, setModel() {}, setReasoningEffort() {} });
    return did; };
  A.eq(run({ id: 'scout', model: null }), ['station groq new'], 'a follower on the line: the station\'s model is corrected');
  A.eq(run({ id: 'own', model: 'gone' }), ['open agent new'], 'an agent with its own model: that one is');
  A.eq(run({ id: 'agent', model: 'gone' }), ['open agent new'], 'the Overseer on the line: its own, as before');
}

A.report('station-default-wire.test');
