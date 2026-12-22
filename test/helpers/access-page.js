'use strict';
/* test/helpers/access-page.js — ONE STARNET WINDOW AND ONE STATION, for what the window says about an agent's access.

   The window is the shipped code: app.js's access functions and its two Crew Access wiring lines, accessslider.js, and
   harness.js's desk confirmation and api client. The station stubs the two routes they call (POST /api/roster and
   GET /api/execution-profiles) with the real sidecar/crew-access.js, sidecar/deskproof.js and index.js deskGate behind
   them, so a challenge, a wrong code and a confirmation that ran out are answered in the station's own words.

     const w = accessPage({ crew, mode: 'desktop' | 'browser', terminal: true })
       w.agent(id)              the window's live agent
       w.config                 { setCrewAccess, readCrewAccess } exactly as app.js wires them
       w.app                    { pushRoster, setAgentApproval, setAgentExecutionProfile, setAgentName, persist }
       w.focus(id)              the agent COMMS is on; w.nextSystem() = the instructions its next message carries
       w.held(id)               the row the station holds; w.station.roster is the whole Map
       w.station.before / after async (method, path, body) hooks: before may return a Response to answer in its place
       w.station.blocked        the station's own refusal of a crew change ('' = none)
       w.desk                   desktop: 'yes' | 'no' | async words => 'yes' | 'no'
       w.types                  browser: (code) => what the person types (null = cancel)
       w.later(ms)              move the station's clock
       w.posts, w.dialogs, w.notes */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { functionSourceIn, liftProp, sidecarTopLevelFunction } = require('./source.js');
const { harnessApi } = require('./harness-api.js');
const { applyCrewAccess } = require('../../sidecar/crew-access.js');
const { makeDeskProof } = require('../../sidecar/deskproof.js');
const respond = require('../../sidecar/respond.js');
const CrewAccess = require('../../frontend/app/accessslider.js');

const read = rel => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');
const APP = read('frontend/app/app.js');
const HARNESS = read('frontend/app/harness.js');
const IPC = 'access-page-ipc-token-' + 'i'.repeat(40);

// every app.js function an access change runs through; one that is not there yet is left out, so an old tree still runs
const APP_FUNCTIONS = ['executionProfileOf', 'approvalClause', 'composeSystemPrompt', 'recomposeAllPrompts', 'recomposeOrchestrators',
  'restateAccess', 'settleClampedProfiles', 'settleRestoredProfiles', 'settleRefusedRaise', 'rosterRefusalWords', 'pushRoster',
  'setAgentApproval', 'setAgentExecutionProfile', 'setAgentName'];
const APP_SRC = APP_FUNCTIONS.map(name => functionSourceIn(APP, name)).filter(Boolean).join('\n');
for (const name of ['approvalClause', 'composeSystemPrompt', 'pushRoster', 'setAgentApproval']) {
  if (!APP_SRC.includes('function ' + name + '(')) throw new Error('access-page helper: ' + name + ' was not found in frontend/app/app.js');
}
const WIRING = ['setCrewAccess', 'readCrewAccess'].map(name => {
  const expr = liftProp(APP, name);
  if (!expr) throw new Error('access-page helper: the ' + name + ' wiring line was not found in frontend/app/app.js');
  return name + ': ' + expr;
}).join(',\n');
const DESK_SRC = functionSourceIn(HARNESS, 'deskConfirmation');
if (!DESK_SRC) throw new Error('access-page helper: deskConfirmation was not found in frontend/app/harness.js');
const makeGate = new Function('CLIENT_TOKEN', 'IN_PROCESS_REQUEST', 'apiauth', 'API_TOKEN', 'deskProof', 'deskWords', 'respondFail',
  sidecarTopLevelFunction('deskGate') + '\nreturn deskGate;');

function reply() {
  let status = 200, headers = {}, body = '';
  return { headersSent: false,
    writeHead(s, h) { status = s; headers = h || {}; this.headersSent = true; },
    end(b) { body = b == null ? '' : String(b); },
    response: () => new Response(body, { status, headers }) };
}

function accessPage({ crew, mode = 'desktop', terminal = true }) {
  const w = { posts: [], dialogs: [], notes: [], desk: 'yes', types: code => code };
  let clock = 1000000, printed = '';
  w.later = ms => { clock += ms; };

  // ---- the station ----
  const roster = new Map(crew.map(a => [a.id, { name: a.name, system: '', approvalMode: a.approvalMode, executionProfile: a.executionProfile, track: '' }]));
  const deskProof = makeDeskProof({ desktop: mode === 'desktop', ipcToken: mode === 'desktop' ? IPC : '', now: () => clock,
    announce: terminal ? note => { if (note.kind === 'code') printed = note.code; } : undefined });
  const gate = makeGate('', Symbol('in process'), { apiTokenOk: () => true }, '', deskProof,
    (action, d) => (d && d.title ? d : { title: 'StarNet — confirm', summary: 'Confirm ' + action + '?', verb: 'Confirm' }), respond.fail);
  const station = w.station = { roster, blocked: '', before: null, after: null };
  const profileRow = ([agentId, r]) => ({ agentId, name: r.name, profile: { id: r.executionProfile, approvalMode: r.approvalMode } });
  // sidecar/index.js handleRoster, cut down to what an access change needs: a raise or a wider reach asks the desk when
  // the push names it, and is kept as it was (clamped) when the push does not
  function takeRoster(req, res, body) {
    const json = (code, obj) => respond.json(res, code, obj);
    const named = key => new Set(Array.isArray(body[key]) ? body[key] : []);
    const raise = named('raise'), reach = named('raiseProfile'), clamped = [], profileClamped = [];
    const rows = body.agents.map(a => Object.assign({}, a));
    const asks = [];
    for (const row of rows) {
      const held = roster.get(row.agentId);
      if (!held) continue;
      if (row.approvalMode === 'full' && held.approvalMode !== 'full') {
        if (raise.has(row.agentId)) asks.push(row.agentId);
        else { row.approvalMode = 'ask'; clamped.push(row.agentId); }
      }
      if (row.executionProfile !== held.executionProfile && !['station-gear', 'safe-cell'].includes(row.executionProfile)) {
        if (reach.has(row.agentId) || raise.has(row.agentId)) asks.push(row.agentId);
        else { row.executionProfile = held.executionProfile; profileClamped.push(row.agentId); }
      }
    }
    if (asks.length && !gate(req, res, 'approval-full', [...new Set(asks)].sort().join(','), {})) return;
    roster.clear();
    for (const row of rows) roster.set(row.agentId, { name: row.name, system: row.system, approvalMode: row.approvalMode, executionProfile: row.executionProfile, track: row.track || '' });
    json(200, Object.assign({ ok: true, count: roster.size }, clamped.length ? { clamped } : {},
      profileClamped.length ? { profileClamped, profilesHeld: Object.fromEntries(profileClamped.map(id => [id, roster.get(id).executionProfile])) } : {}));
  }
  async function stationFetch(url, init) {
    const o = init || {}, method = o.method || 'GET', body = o.body ? JSON.parse(o.body) : null;
    const headers = Object.fromEntries(new Headers(o.headers || {}));
    w.posts.push({ method, path: url, body, proof: headers['x-starnet-desk-proof'] || '' });
    if (station.before) { const early = await station.before(method, url, body); if (early) return early; }
    const res = reply(), req = { headers };
    if (method === 'GET' && url === '/api/execution-profiles') respond.json(res, 200, { agents: [...roster].map(profileRow) });
    else if (method === 'POST' && url === '/api/roster' && body.crewAccess) {
      applyCrewAccess(body.crewAccess, { roster, raw: new Map(), pending: new Set(), save: () => true, blocked: station.blocked, fits: () => true,
        json: (code, obj) => respond.json(res, code, obj), confirm: (scope, words) => gate(req, res, 'crew-access', scope, words),
        fullAccessReach: a => (a.approvalMode !== 'full' && a.executionProfile === 'trusted-project' ? 'this-computer' : a.executionProfile) });
    } else if (method === 'POST' && url === '/api/roster') takeRoster(req, res, body);
    else respond.fail(res, 404, 'not_found', 'no such route');
    const out = res.response();
    if (station.after) await station.after(method, url, body);
    return out;
  }

  // ---- the window ----
  const desk = new Function('return (' + DESK_SRC + ')')()({
    desktop: mode === 'desktop', now: () => clock,
    // main.rs starnet_desk_confirm: a dialog, and on yes the shell's own report to the station
    invoke: async (cmd, args) => {
      w.dialogs.push(args);
      const said = typeof w.desk === 'function' ? await w.desk(args) : w.desk;
      if (said !== 'yes') throw 'desk confirmation declined at the host confirmation';   // eslint-disable-line no-throw-literal
      const r = deskProof.approve(args, IPC);
      if (!r.ok) throw 'sidecar rejected desk confirmation: HTTP ' + (r.reason === 'gone' ? 404 : 409);   // eslint-disable-line no-throw-literal
    },
    win: { prompt: text => { w.dialogs.push({ text }); return w.types(printed); } }
  });
  const pageFetch = (url, init) => stationFetch(url, init).then(res => desk.settle(res, (id, code) => stationFetch(url,
    Object.assign({}, init, { headers: Object.assign({}, init && init.headers, { 'X-StarNet-Desk-Proof': id }, code ? { 'X-StarNet-Desk-Code': code } : {}) }))));
  const agents = new Map(crew.map(a => [a.id, Object.assign({ docs: { identity: 'You are ' + a.name + '.', purpose: 'Help.' } }, a)]));
  let live = '';
  const ctx = vm.createContext({
    console: { info() {}, warn() {}, log() {} }, JSON, Map, Set, Array, Object, Promise, Date, String, Number, Error, Event, RegExp,
    fetch: pageFetch, CrewAccess, agents, agent: agents.values().next().value,
    Harness: { getProv: () => 'openrouter', api: harnessApi(pageFetch, { deskConfirm: desk, fetch: pageFetch }) },
    CloudSave: { revision: () => 1, writerId: () => 'win-1', markDegraded() {} },
    Chat: { setSystem: s => { live = s; }, refreshAgentIdentity() {} },
    StationUI: { setRoster: list => { if (w.onRoster) w.onRoster(list); }, notify: (text, kind) => w.notes.push({ text, kind }) },
    el: () => null, renderRail() {}, syncChannels() {},
    agentDocs: a => a.docs, baseIdentity: name => 'You are ' + name + '.', rosterClause: () => '', foundationClause: () => '',
    liveAgents: () => [...agents.values()], stationDefaultWire: () => ({ provider: 'openrouter' }), rosterRole: () => 'r', rosterTrack: () => '', effortSourceOf: () => ({})
  });
  vm.runInContext('let lastRosterPush = Promise.resolve(); let rosterPushFailed = false; let rosterRefusal = null; let rosterAccepted = new Map();\n' +
    'const pendingRaise = new Set(); const pendingProfileRaise = new Set();\n' +
    'const EXECUTION_PROFILE_IDS = ["station-gear", "safe-cell", "remote-ssh", "trusted-project", "this-computer"];\n' +
    'let saves = 0; function persist() { saves++; if (rosterPushFailed) pushRoster(); return true; }\n' + APP_SRC + '\n' +
    'this.out = { config: {\n' + WIRING + '\n}, app: { pushRoster, setAgentApproval, setAgentExecutionProfile, setAgentName, persist, composeSystemPrompt, approvalClause,\n' +
    '  saves: () => saves, pushed: () => lastRosterPush, focus: id => { agent = agents.get(id); } } };', ctx, { filename: 'app.js (access functions)' });
  Object.assign(w, ctx.out);
  w.agent = id => agents.get(id);
  w.live = agents;
  w.held = id => roster.get(id);
  w.focus = id => { w.app.focus(id); live = agents.get(id).systemPrompt; };
  w.nextSystem = () => live;
  // the boot: every agent's instructions composed, COMMS on the first one, and the crew pushed once
  w.boot = async () => {
    for (const a of agents.values()) a.systemPrompt = w.app.composeSystemPrompt(a);
    w.focus(agents.keys().next().value);
    return w.app.pushRoster();
  };
  w.settle = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r)); };
  return w;
}

module.exports = { accessPage };
