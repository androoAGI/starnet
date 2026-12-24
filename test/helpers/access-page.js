'use strict';
/* test/helpers/access-page.js — ONE STARNET WINDOW AND ONE STATION, for what the window says about an agent's access.

   The window is the shipped code: app.js's access functions and its two Crew Access wiring lines, accessslider.js,
   stationui.js's crew access control in Settings and in the dossier (over a stub of the few elements they touch), and
   harness.js's desk confirmation and api client. The station stubs the three routes they call (POST /api/roster,
   GET /api/execution-profiles and GET /api/toolsets) with the real sidecar/crew-access.js, sidecar/deskproof.js,
   effective-toolsets.js and index.js deskGate behind them, so a challenge, a wrong code and a confirmation that ran out
   are answered in the station's own words.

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
       w.later(ms)              move the clock (the station's, and the window's timers)
       w.posts, w.dialogs, w.notes
       w.permissions()          open Settings > Permissions: { word, note, error, asks, range, confirm(), cancel(), pick(i), key(k),
                                slide(pos), hide(), show(), park(), unpark() }; w.dossier(id) opens that agent's dossier, with
                                the same handle, and w.turnTo(id) picks another agent in it
       w.redrawCrew()           what a level gained does: the crew is drawn again, unchanged */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { functionSourceIn, liftProp, sidecarTopLevelFunction } = require('./source.js');
const { harnessApi } = require('./harness-api.js');
const { applyCrewAccess } = require('../../sidecar/crew-access.js');
const { makeDeskProof } = require('../../sidecar/deskproof.js');
const respond = require('../../sidecar/respond.js');
const { effectiveToolsets } = require('../../sidecar/capability/effective-toolsets.js');
const { CAP_REGISTRY } = require('../../sidecar/capability/registry.js');

const read = rel => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');
const APP = read('frontend/app/app.js');
const HARNESS = read('frontend/app/harness.js');
const UI = read('frontend/app/stationui.js');
const SLIDER = read('frontend/app/accessslider.js');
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
/* stationui.js: the Settings pane's crew access control, the dossier's, and the one crew refresh both hang off */
const cut = (from, to) => {
  const a = UI.indexOf(from), b = UI.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error('access-page helper: ' + from.trim() + ' was not found in frontend/app/stationui.js');
  return UI.slice(a, b);
};
const line = start => cut(start, '\n');
const lifted = name => {
  const src = functionSourceIn(UI, name);
  if (!src) throw new Error('access-page helper: ' + name + ' was not found in frontend/app/stationui.js');
  return src + ';\n';
};
const UI_SRC = cut('  const STATION_POSTURES = [', '  // the fallback is the DEFAULT profile by id') + lifted('executionProfileId') + lifted('setRoster') +
  (functionSourceIn(UI, 'recheckAccess') || 'function recheckAccess() {}') + '\n' + cut('  function loadEffectiveAccess(', '  function fileCard(') +
  'function drawDossier(body, a) {\n' + cut("    const accWrap = body.querySelector('#ag-access-chips');", "    body.querySelectorAll('[data-away-open]')") + 'loadEffectiveAccess(body, a);\n}\n' +
  'function openPermissions(postureWrap) {\nlet lastTruth = null, checking = true, readVersion = 0, flipping = false;\nconst paintPolicy = () => {}, repaintPerm = () => paintPostures();\n' +
  lifted('activePosture') + lifted('applyPosture') + line('      const updateAccess = postureWrap && CrewAccess.mount(') + '\n' + lifted('paintPostures') + lifted('refreshExecutionProfiles') +
  line('      repaintPermAgents = refreshExecutionProfiles;') + '\n' + line('      CrewAccess.watchSettings(postureWrap') + '\nrefreshExecutionProfiles();\n}\n';
const makeGate = new Function('CLIENT_TOKEN', 'IN_PROCESS_REQUEST', 'apiauth', 'API_TOKEN', 'deskProof', 'deskWords', 'respondFail',
  sidecarTopLevelFunction('deskGate') + '\nreturn deskGate;');

/* the few parts of an element the two controls touch, and an observer that hears a class or an attribute change */
class Part extends EventTarget {
  constructor(over) {
    super();
    const cls = new Set(), self = this;
    const changed = () => { for (const fn of self.watchers.slice()) queueMicrotask(fn); };
    Object.assign(this, { dataset: {}, attrs: {}, watchers: [], parts: {}, stops: [], style: { setProperty() {} }, textContent: '', isConnected: true, hidden: false,
      classList: { toggle(c, on) { if (on === undefined ? cls.has(c) : !on) cls.delete(c); else cls.add(c); changed(); }, add: c => { cls.add(c); changed(); }, remove: c => { cls.delete(c); changed(); }, contains: c => cls.has(c) },
      setAttribute(k, v) { this.attrs[k] = String(v); changed(); }, removeAttribute(k) { delete this.attrs[k]; changed(); }, hasAttribute(k) { return k in this.attrs; }, focus() {}, replaceChildren() {} }, over);
  }
  set innerHTML(html) { this.html = html; this.parts = {}; this.stops = []; }
  get innerHTML() { return this.html || ''; }
  querySelector(k) { return this.parts[k] || (this.parts[k] = new Part({ ownerDocument: {} })); }
  querySelectorAll(k) { return k === '[data-posture]' ? (this.stops.length ? this.stops : (this.stops = [new Part(), new Part(), new Part()])) : []; }
  fire(type, more) { return this.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), more)); }
}
class Watcher {
  constructor(fn) { this.fn = fn; this.on = []; }
  observe(el) { this.on.push(el); el.watchers.push(this.fn); }
  disconnect() { for (const el of this.on) el.watchers = el.watchers.filter(f => f !== this.fn); this.on = []; }
}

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
  let timers = [];
  w.later = ms => { clock += ms; const due = timers.filter(t => t.at <= clock); timers = timers.filter(t => t.at > clock); for (const t of due) t.fn(); };
  const setTimer = (fn, ms) => { const t = { fn, at: clock + (ms || 0) }; timers.push(t); return t; };
  const clearTimer = t => { timers = timers.filter(x => x !== t); };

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
    else if (method === 'GET' && url.startsWith('/api/toolsets?')) {
      const agentId = new URL(url, 'http://station').searchParams.get('agent');
      if (roster.has(agentId)) respond.json(res, 200, effectiveToolsets({ registry: CAP_REGISTRY, agentId, agent: roster.get(agentId), lead: true }));
      else respond.fail(res, 404, 'unknown_agent', 'unknown agent');
    }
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
  const slider = { module: { exports: {} }, U: { esc: s => String(s) }, RailIcons: { svg: () => '' }, MutationObserver: Watcher, setTimeout: setTimer, clearTimeout: clearTimer, Event };
  vm.runInNewContext(SLIDER, slider, { filename: 'accessslider.js' });
  const CrewAccess = slider.module.exports;
  const agents = new Map(crew.map(a => [a.id, Object.assign({ docs: { identity: 'You are ' + a.name + '.', purpose: 'Help.' } }, a)]));
  let live = '';
  const ctx = vm.createContext({
    console: { info() {}, warn() {}, log() {} }, JSON, Map, Set, Array, Object, Promise, Date, String, Number, Error, Event, RegExp,
    fetch: pageFetch, CrewAccess, agents, agent: agents.values().next().value,
    Harness: { getProv: () => 'openrouter', api: harnessApi(pageFetch, { deskConfirm: desk, fetch: pageFetch }) },
    CloudSave: { revision: () => 1, writerId: () => 'win-1', markDegraded() {} },
    Chat: { setSystem: s => { live = s; }, refreshAgentIdentity() {} },
    StationUI: { setRoster: list => ui.setRoster(list), recheckAccess: () => ui.recheckAccess(), notify: (text, kind) => w.notes.push({ text, kind }) },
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

  // ---- the two access controls ----
  const seen = { term: null, chips: null };
  const settings = { loaded: true };
  const ui = vm.createContext({ CrewAccess, console: ctx.console, access: { config: w.config }, notify: (text, kind) => w.notes.push({ text, kind }), sfx() {}, sayUnread(host, words) { host.textContent = words; }, esc: s => String(s), crewRender() {},
    Harness: ctx.Harness, App: { configSynced: () => w.app.pushed() }, World: { heroCaps: () => [] }, PermissionsStore: { snapshot: () => settings, refresh: async () => settings },
    document: { getElementById: id => (id === 'ag-access-chips' ? seen.chips : null) }, rerender: key => { if (key === 'agents' && seen.term) redraw(); },
    sayUnread: (host, words) => { host.textContent = words; } });
  vm.runInContext('let present = [], sel = 0, repaintPermAgents = null; const open = {};\n' +
    'const EXECUTION_PROFILE_DEFAULT = "station-gear", EXECUTION_PROFILES = ["safe-cell", "remote-ssh", "station-gear", "trusted-project", "this-computer"].map(id => ({ id }));\n' + UI_SRC +
    'Object.assign(this, { openPermissions, drawDossier, crew: list => { present = list; }, shown: () => present[sel], show: id => { sel = present.findIndex(a => a.id === id); open.agents = {}; } });', ui, { filename: 'stationui.js (access controls)' });
  ui.crew([...agents.values()]);
  const place = () => { const term = new Part(), pane = new Part({ closest: () => term }); return { term, pane }; };
  const control = (host, at) => {
    const it = k => host().querySelector(k);
    return { get word() { return it('.access-state').textContent; }, get error() { return it('.access-error').textContent; }, get range() { return it('input'); },
      get note() { return it(Object.keys(host().parts).find(k => /access-note$/.test(k))).textContent; },
      get asks() { return !it('.access-confirm').hidden; },
      pick: i => host().querySelectorAll('[data-posture]')[i].fire('click', { detail: 1 }), slide: pos => { it('input').value = pos; it('input').fire('input'); it('input').fire('change'); },
      key: key => { const e = Object.assign(new Event('keydown', { cancelable: true, bubbles: true }), { key }); host().dispatchEvent(e); return e.defaultPrevented; },
      confirm: () => it('[data-access-confirm]').fire('click'), cancel: () => it('[data-access-cancel]').fire('click'),
      hide: () => at.pane.classList.add('con-sec-hidden'), show: () => at.pane.classList.remove('con-sec-hidden'),
      park: () => at.term.setAttribute('aria-hidden', 'true'), unpark: () => at.term.removeAttribute('aria-hidden') };
  };
  w.redrawCrew = () => ui.setRoster([...agents.values()]);
  w.permissions = () => {
    const at = place(), host = new Part({ closest: k => (k === '.con-sec' ? at.pane : k === '.term' ? at.term : null), ownerDocument: {} });
    ui.openPermissions(host);
    return control(() => host, at);
  };
  function redraw() {
    if (seen.chips) { seen.chips.isConnected = seen.body.isConnected = false; }
    const card = new Part(), text = new Part();
    text.hasAttribute = () => false; text.closest = () => null;
    const chips = seen.chips = new Part({ closest: k => (k === '.con-sec' ? seen.at.pane : k === '.term' ? seen.at.term : card), ownerDocument: {} });
    seen.text = text;
    const body = seen.body = new Part();
    body.querySelector = k => (k === '#ag-access-chips' ? chips : null);
    body.querySelectorAll = k => (k === '[data-access-agent]' ? [text] : []);
    ui.drawDossier(body, ui.shown());
  }
  w.turnTo = id => { ui.show(id); redraw(); };   // another agent picked in the open dossier
  w.dossier = id => {
    seen.at = place(); seen.term = seen.at.term;
    ui.show(id); redraw();
    return Object.defineProperty(control(() => seen.chips, seen.at), 'abilities', { get: () => seen.text.innerHTML || seen.text.textContent });
  };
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
