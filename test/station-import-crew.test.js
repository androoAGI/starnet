'use strict';
/* node test/station-import-crew.test.js — IMPORT STATION BRINGS THE CREW BACK, OR SAYS WHO DID NOT COME (12-24).

   SETTINGS > APP & BACKUP > IMPORT STATION said "imported 6 sections" while the crew of the file never came: the station
   put the rows in its own copy of the crew and counted them, and the page wrote its crew over that at its next push.

   What this runs: the shipped import door (stationui.js's change handler with the real backup.js), the shipped station
   route (sidecar/index.js handleConfigImport over the real configexport.js), and the page's own ways of changing the crew,
   lifted out of app.js: rename, model, purpose, recruit. The stubs are the floor, the drawing and the saving. */
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const A = require('./_assert.js');
const { functionSourceIn, sidecarFunctionSource } = require('./helpers/source.js');
const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const APP = read('frontend/app/app.js'), UI = read('frontend/app/stationui.js');
const configExport = require('../sidecar/configexport.js'), AgentId = require('../frontend/app/agentid.js');
const registry = require('../sidecar/providers/registry.js');

const LIFT = ['applyAgentConfig', 'setAgentModelPin', 'setAgentName', 'liveAgents', 'recomposeAllPrompts', 'recomposeOrchestrators', 'stationDefaultWire', 'focusWire',
  'applySpecialty', 'tierModelMap', 'tierPinFor', 'tierModelFor', 'resolveTierModel', 'crewDefaultsMode', 'crewDefaultsOn', 'leanTierModel', 'noteEffortSource', 'cliEffortOn', 'noteEffortPick',
  'applyLoadout', 'allocAgentId', 'summonAgent', 'needsWorkstation', 'stationGearTypes', 'loadoutSummary', 'rosterRole', 'serializeAgentLite', 'agentDocs', 'baseIdentity'];
const lifted = LIFT.map(name => { const src = functionSourceIn(APP, name); if (!src) throw new Error('app.js has no ' + name); return src; }).join('\n');

const line = (title, tagline) => ({ id: title.toLowerCase(), name: title, tagline, purpose: 'The whole purpose of a ' + title + '.', manual: 'Its standing orders.', persona: null, skills: ['notes'] });
const RESEARCHER = line('Researcher', 'Finds things out and says where from.');
const person = (id, name, more) => Object.assign({ id, name, role: id === 'agent' ? 'orchestrator' : 'specialist', color: '#fff', skin: 'amber', model: 'test/alpha', provider: 'openrouter',
  reasoningEffort: null, personaId: 'plain', approvalMode: 'full', executionProfile: 'this-computer', purpose: 'Write short texts.', skills: ['letters'], createdAt: 1 }, more);

/* one StarNet: the page and the station behind it */
function station({ crew, desks = true, takes = () => true }) {
  const w = { posts: [], notes: [], said: '', cls: '', saves: 0, roster: new Map(), desks: new Map() };
  const agents = new Map(crew.map(a => [a.id, a]));
  const push = () => {
    if (!takes()) return Promise.resolve(false);
    w.roster = new Map([...agents.values()].map(a => [a.id, { name: a.name, model: a.model || '', provider: a.model ? a.provider : '', role: page.rosterRole(a), approvalMode: a.approvalMode, system: 'prompt' }]));
    return Promise.resolve(true);
  };
  const Specialties = { list: () => [RESEARCHER], archetypes: () => [], get: id => [RESEARCHER].find(s => s.id === id) || null, compose: s => ({ purpose: s.purpose || '', manual: s.manual || '' }) };
  const page = vm.createContext({ console: { warn() {}, log() {} }, StationUI: { setRoster() {}, notify: t => w.notes.push(t) }, World: { spawnAgent() {}, relabel() {} }, Date, Set, Map, Object, Array, String, Promise, JSON, AgentId, Specialties, agents, agent: agents.get('agent'),
    SK: { providers: { registry } }, SUITS: ['#111', '#222'], DATA: { DEFAULT_SKIN: 'blank' }, TIER_MODELS_KEY: 'none', EXECUTION_PROFILE_IDS: ['station-gear', 'trusted-project', 'this-computer'],
    composeSystemPrompt: a => 'I am ' + a.name, executionProfileOf: a => a.executionProfile, applyWire() {}, noteWirePin() {}, syncChannels() {}, registerAgent() {}, renderRail() {}, refreshUsage() {}, el: () => null,
    persist: () => { w.saves++; }, lastPush: Promise.resolve(true), window: {}, setTimeout,
    station: { ensureWorkstation: id => { if (!desks) return { ok: false, error: 'FULL' }; w.desks.set(id, 'desk'); return { ok: true }; }, propsByAgent: id => w.desks.has(id) ? [{ t: 'desk' }] : [], capForProp: () => 'computer' } });
  vm.runInContext(lifted + '\nfunction pushRoster() { lastPush = push(); return lastPush; }', Object.assign(page, { push }));
  const App = { agents: () => page.liveAgents().map(page.serializeAgentLite), summonAgent: page.summonAgent, applyConfig: page.applyAgentConfig, needsWorkstation: page.needsWorkstation, configSynced: () => page.lastPush,
    pushRoster: page.pushRoster, agentConfig: { setName: page.setAgentName, setModel: page.setAgentModelPin } };
  Object.assign(global, { App, AgentId, Specialties, SK: page.SK });

  // ---- the station's own import route, over its copy of the crew ----
  const host = vm.createContext({ configExport, JSON, Object, Array, Set, Map, console, readBody: async req => req.body, agentRoster: w.roster, saveAgentRoster: () => true, normalizeProviderId: registry.normalizeProviderId,
    grantsPermanent: new Set(), budgetOverrides: {}, budgetCaps: { cleanOverrides: v => v }, budgetRaisesOf: () => [], commanderDossier: { offer: () => ({ admitted: true }) } });
  vm.runInContext(sidecarFunctionSource('handleConfigImport'), host);
  const post = async (route, payload) => {
    w.posts.push({ route, payload });
    host.agentRoster = w.roster;
    let status = 0, body = null;
    await host.handleConfigImport({ body: JSON.stringify(payload) }, { writeHead: n => { status = n; }, end: t => { body = JSON.parse(t); } });
    return { ok: status === 200, status, j: body };
  };

  // ---- the import door ----
  const Backup = require('../frontend/app/backup.js');
  const body = A.fnBody(UI, "fileIn.addEventListener('change', () => {");
  const install = new Function('fileIn', 'setMsg', 'sfx', 'Backup', 'Harness', 'store', 'notifyDefaults', 'save', 'applySettings', 'rerender', 'document', 'resolveRoomLighting', 'resolveScreenStyle', body + ');');
  const msg = { set textContent(t) { w.said = t; }, get textContent() { return w.said; }, set className(c) { w.cls = c; } };
  w.import = async doc => {
    w.said = '';
    const fileIn = { files: [JSON.stringify(doc)], value: 'x', addEventListener: (ev, fn) => { w.pick = fn; } };
    install(fileIn, t => { w.said = t; }, () => {}, Backup, { api: { post } }, { settings: {} }, () => ({}), () => {}, () => {}, () => {}, { querySelector: () => msg }, v => v, v => v);
    w.pick();
    for (let i = 0; i < 200 && (!w.said || /^importing/.test(w.said)); i++) await new Promise(r => setImmediate(r));
    return w.said;
  };
  w.export = () => configExport.buildExport({ roster: [...w.roster].map(([agentId, a]) => Object.assign({ agentId }, a)) }, { now: 1 });
  w.agent = id => agents.get(id);
  w.names = () => [...agents.values()].map(a => a.name);
  w.remove = id => { agents.delete(id); w.desks.delete(id); return page.pushRoster(); };
  w.page = page; w.App = App;
  page.pushRoster();
  return w;
}
global.FileReader = class { readAsText(t) { this.result = t; Promise.resolve().then(() => this.onload()); } };
const crew = () => [person('agent', 'NOVA', { purpose: 'Run it.' }), person('rhea', 'RHEA'), person('atlas', 'ATLAS', { purpose: 'Read numbers.' }), person('researcher-3', 'SAGE', { specialtyId: 'researcher', model: 'test/beta', provider: 'anthropic' })];
const NOT_IN_FILE = 'Rooms, workflows, schedules, loops, projects, chats, files, memories and what StarNet knows about you do not come back with this file.';

(async () => {
  // ---- 1. a changed agent is as in the file again, on the page and on the station; the rest of it stays ----
  {
    const w = station({ crew: crew() }), file = w.export();
    w.App.agentConfig.setName('rhea', 'changed');
    w.App.agentConfig.setModel('rhea', 'other/model', 'anthropic');
    w.App.applyConfig({ purpose: 'Do nothing.' }, 'rhea');
    A.eq([w.roster.get('rhea').name, w.roster.get('rhea').model], ['CHANGED', 'other/model'], 'setup: the agent was changed');
    const said = await w.import(file), a = w.agent('rhea');
    A.eq([a.name, a.model, a.provider, a.purpose], ['RHEA', 'test/alpha', 'openrouter', 'Write short texts.'], 'the agent on the page has its name, model, provider and purpose from the file');
    A.eq([w.roster.get('rhea').name, w.roster.get('rhea').model, w.roster.get('rhea').role], ['RHEA', 'test/alpha', 'Write short texts.'], 'and the station holds the same after the page\'s own push');
    A.eq([a.approvalMode, a.executionProfile, a.skin, a.skills, a.personaId], ['full', 'this-computer', 'amber', ['letters'], 'plain'], 'its access, look, skills and voice are its own');
    A.eq(said, '✓ imported 1 section. Restored RHEA. ' + NOT_IN_FILE, 'the line names who was restored and what is not in the file');
    A.ok(w.saves > 0, 'the page saved it');
  }

  // ---- 2. a deleted agent is recruited again, once ----
  {
    const w = station({ crew: crew() }), file = w.export();
    file.sections.roster.forEach(r => { r.approvalMode = 'full'; r.executionProfile = 'this-computer'; });   // a file may say it; nobody gets access from it
    await w.remove('atlas'); await w.remove('researcher-3');
    const said = await w.import(file), a = w.agent('atlas'), s = w.agent('researcher-3');
    A.ok(a && s, 'both are in the crew again, with the ids they had');
    A.eq([a.name, a.model, a.purpose, a.approvalMode, a.executionProfile], ['ATLAS', 'test/alpha', 'Read numbers.', 'ask', 'trusted-project'], 'ATLAS has name, model and purpose from the file and the access of every new agent');
    A.eq([s.name, s.specialtyId, s.purpose, s.model, s.provider], ['SAGE', 'researcher', RESEARCHER.purpose, 'test/beta', 'anthropic'], 'SAGE is of its class again, on the model in the file');
    A.ok(w.desks.has('atlas') && w.roster.has('atlas') && w.roster.has('researcher-3'), 'with a desk, and known to the station');
    A.eq(said, '✓ imported 1 section. Recruited ATLAS and SAGE. ' + NOT_IN_FILE, 'the line says who was recruited');
    A.eq(w.notes, [], 'once: no notices beside it');
    await w.import(file);
    A.eq(w.names(), ['NOVA', 'RHEA', 'ATLAS', 'SAGE'], 'the same file again makes no second copy');
  }

  // ---- 3. no desk, a name that is taken, a provider nobody knows, a purpose the file holds only half of, a broken row ----
  {
    const w = station({ crew: crew(), desks: false }), file = w.export();
    await w.remove('atlas');
    w.App.applyConfig({ purpose: 'x'.repeat(300) }, 'rhea');
    file.sections.roster.push({ agentId: 'other', name: 'NOVA', model: 'a/b', provider: 'openrouter', role: '' }, { agentId: 'zed', name: 'ZED', model: 'a/b', provider: 'from-the-future', role: '' }, { name: 'nobody' }, 7);
    const said = await w.import(file);
    A.eq(w.names(), ['NOVA', 'RHEA', 'SAGE', 'ATLAS', 'ZED'], 'who can come comes');
    A.eq([w.agent('zed').model, w.agent('rhea').purpose.length], ['test/alpha', 300], 'an unknown provider changes no model, a longer purpose is not written over with a piece');
    for (const words of ['ATLAS and ZED have no desk yet: place one in BUILD MODE.', 'NOVA was not added: your crew already has an agent with that name.', 'ZED keeps its present model: this StarNet does not know the provider in the file.',
      'RHEA keeps its present purpose: this file holds only the first words of a purpose.', 'Skipped 2 crew rows that name no agent.']) A.ok(said.includes(words), 'the line says: ' + words + ' :: ' + said);
  }

  // ---- 4. an agent that followed the station's model does so again; a row that says nothing about the model changes none ----
  {
    const w = station({ crew: [person('agent', 'NOVA'), person('rhea', 'RHEA', { model: null, provider: null }), person('quill', 'QUILL', { model: null, provider: null, purpose: null })] }), file = w.export();
    A.eq(file.sections.roster[1].model, null, 'setup: the file says it follows the station');
    w.App.agentConfig.setModel('rhea', 'other/model', 'anthropic'); await w.remove('quill');
    await w.import(file);
    A.eq([w.agent('rhea').model, w.agent('quill').model], [null, null], 'both follow the station\'s model');
    A.eq(w.agent('quill').purpose, '', 'and QUILL, which had no purpose, has none');
    w.App.agentConfig.setModel('rhea', 'other/model', 'anthropic');
    await w.import({ starnetExport: 1, sections: { roster: [{ agentId: 'rhea', name: 'RHEA' }] } });
    A.eq(w.agent('rhea').model, 'other/model', 'a row without a model leaves the model alone');
  }

  // ---- 4b. a purpose the file holds only the first words of is not put back as those words ----
  {
    const w = station({ crew: [person('agent', 'NOVA'), person('rhea', 'RHEA', { purpose: 'y'.repeat(300) })] }), file = w.export();
    w.App.applyConfig({ purpose: 'Short.' }, 'rhea');
    A.ok((await w.import(file)).includes('RHEA keeps its present purpose') && w.agent('rhea').purpose === 'Short.', 'RHEA keeps the purpose it has now, and the line says so');
  }

  // ---- 5. a station that does not take the crew: not counted, and said ----
  {
    let up = true;
    const w = station({ crew: crew(), takes: () => up }), file = w.export();
    w.App.agentConfig.setName('rhea', 'changed'); up = false;
    const said = await w.import(file);
    A.ok(/^Partly imported: 0 sections\./.test(said) && said.includes('The station did not save the crew: import the file again.') && w.cls === 'msg', 'no tick, no count: ' + said);
    up = true;
    A.eq(await w.import(file), '✓ imported 1 section. ' + NOT_IN_FILE, 'importing again settles it');
    A.eq(w.roster.get('rhea').name, 'RHEA', 'and the station has the crew');
  }

  // ---- 6. the station route by itself (a caller without a page) claims no crew, and the door asks for no dossier ----
  {
    const w = station({ crew: crew() }), file = w.export();
    file.sections.dossier = { block: 'old', sourceRunIds: [], complete: true };
    await w.import(file);
    A.ok(!w.posts[0].payload.only.includes('dossier'), 'what StarNet knows about you is the page\'s: the door does not ask the station to take an old copy');
  }
  A.report('station-import-crew');
})().catch(e => { A.ok(false, 'threw: ' + (e && e.stack || e)); A.report('station-import-crew'); });
