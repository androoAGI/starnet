/* UPGRADE GATE scenario: a grown 22-agent station (GH #201 scale) + quota-constrained browser restore.

   The state: an Overseer and 21 specialists saved on the release (matching the 22-agent GH #201 report scale) across
   mixed approval modes (full + ask), mixed execution profiles (this-computer, trusted-project, station-gear), two
   models, multi-session agent.save.json carrying all 22 agents, and unattended routines for specialists.
   After the update every one of the 22 agents must still be present in both the roster and save, keep its identity,
   access and reach (never narrowed), restore cleanly into the running version's browser page even when localStorage
   hits the browser's per-site quota (no SAVE-CACHE / LOCAL RESTORE FAILED), and answer turns + routines on its model. */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), nodeCrypto = require('crypto');
const { watchedRun, runNow, requestsFor } = require('../rig.js');

const RANK = { 'safe-cell': 0, 'station-gear': 1, 'remote-ssh': 2, 'trusted-project': 3, 'this-computer': 4 };
const CREW = [
  ['agent', 'Overseer', 'ask', 'trusted-project', 'test/model'],
  ['forge', 'FORGE', 'full', 'this-computer', 'test/model'],
  ['atlas', 'ATLAS', 'full', 'this-computer', 'other/model'],
  ['cypher', 'CYPHER', 'full', 'this-computer', 'test/model'],
  ['vector', 'VECTOR', 'full', 'trusted-project', 'other/model'],
  ['ember', 'EMBER', 'full', 'trusted-project', 'test/model'],
  ['prism', 'PRISM', 'full', 'trusted-project', 'other/model'],
  ['scout', 'SCOUT', 'ask', 'trusted-project', 'other/model'],
  ['quill', 'QUILL', 'ask', 'trusted-project', 'test/model'],
  ['ledger', 'LEDGER', 'ask', 'trusted-project', 'other/model'],
  ['relay', 'RELAY', 'ask', 'trusted-project', 'test/model'],
  ['beacon', 'BEACON', 'ask', 'trusted-project', 'other/model'],
  ['meridian', 'MERIDIAN', 'ask', 'trusted-project', 'test/model'],
  ['cobalt', 'COBALT', 'ask', 'trusted-project', 'other/model'],
  ['solstice', 'SOLSTICE', 'ask', 'trusted-project', 'test/model'],
  ['vertex', 'VERTEX', 'ask', 'trusted-project', 'other/model'],
  ['kestrel', 'KESTREL', 'ask', 'trusted-project', 'test/model'],
  ['halcyon', 'HALCYON', 'ask', 'trusted-project', 'other/model'],
  ['orbit', 'ORBIT', 'ask', 'trusted-project', 'test/model'],
  ['warden', 'WARDEN', 'ask', 'station-gear', 'other/model'],
  ['archive', 'ARCHIVE', 'ask', 'station-gear', 'test/model'],
  ['sentinel', 'SENTINEL', 'ask', 'station-gear', 'other/model']
];
const SAMPLE_IDS = ['agent', 'forge', 'atlas', 'vector', 'scout', 'meridian', 'warden', 'sentinel'];
const rows = () => CREW.map(([agentId, name, approvalMode, executionProfile, model], i) => ({
  agentId, name, system: 'You are ' + name + ', crew member ' + (i + 1) + ' of twenty-two. Standing order ' + agentId + '-22: report clearly.',
  model, provider: 'openrouter', role: i ? 'specialist ' + i : 'orchestrator', approvalMode, executionProfile, skills: [], reasoningEffort: null, track: i ? 'track-' + agentId : ''
}));
const storedRoster = ws => (JSON.parse(fs.readFileSync(path.join(ws, 'agent.roster.json'), 'utf8')).agents || []);
const KEY = id => 'CREW22_' + id.toUpperCase();

async function reconcileUnderTightQuota(treeDir, st) {
  const read = rel => fs.readFileSync(path.join(treeDir, rel), 'utf8');
  const savePath = path.join(treeDir, 'frontend', 'app', 'save.js');
  const csPath = path.join(treeDir, 'frontend', 'app', 'cloudsave.js');
  if (!fs.existsSync(savePath) || !fs.existsSync(csPath)) return { ok: false, detail: 'missing save.js or cloudsave.js' };
  const ls = {
    getItem: () => null,
    setItem() { const e = new Error('The quota has been exceeded.'); e.name = 'QuotaExceededError'; throw e; },
    removeItem() {},
    get length() { return 0; },
    key: () => null
  };
  const c = vm.createContext({
    console: { warn() {}, info() {}, log() {} },
    queueMicrotask, setTimeout, clearTimeout, AbortController,
    crypto: nodeCrypto, localStorage: ls, JSON,
    fetch: async (url, init = {}) => {
      const m = (init.method || 'GET').toUpperCase();
      const r = await st.call(st.API, m, String(url), init.body ? JSON.parse(init.body) : undefined);
      return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body };
    }
  });
  for (const rel of ['frontend/app/workstreams.js', 'frontend/app/save.js', 'frontend/app/cloudsavecore.js', 'frontend/app/cloudsave.js']) {
    if (fs.existsSync(path.join(treeDir, rel))) vm.runInContext(read(rel), c);
  }
  const doc = await vm.runInContext('CloudSave.reconcile(Save.load())', c);
  const unknown = vm.runInContext('CloudSave.isUnknownSentinel', c)(doc);
  const future = vm.runInContext('CloudSave.isFutureSentinel', c)(doc);
  const count = (doc && doc.agent ? 1 : 0) + (doc && Array.isArray(doc.agents) ? doc.agents.length : 0);
  return {
    ok: !unknown && !future && !!(doc && doc.agent) && count === CREW.length,
    detail: unknown ? 'SAVE-CACHE unknownSentinel (' + doc.reason + ')' : future ? 'futureSentinel v' + doc.version : ('resumed ' + count + '/' + CREW.length + ' agents in memory under QuotaExceededError')
  };
}

module.exports = {
  id: 'station-22-agents',
  title: 'A 22-agent station (GH #201 scale) with quota-full browser restore',

  plans() {
    const p = { CREW22_ROUTINE_FORGE: { calls: [] }, CREW22_ROUTINE_WARDEN: { calls: [] } };
    for (const id of SAMPLE_IDS) p[KEY(id)] = { calls: [] };
    return p;
  },

  async seed(st, ctx) {
    const full = CREW.filter(c => c[2] === 'full').map(c => c[0]);
    const wide = CREW.filter(c => c[3] === 'this-computer').map(c => c[0]);
    const push = await st.viaDesk('POST', '/api/roster', { updatedAt: Date.now(), agents: rows(), raise: full, raiseProfile: wide });
    if (push.status !== 200) throw new Error('the release did not save the 22-agent crew: ' + push.status + ' ' + JSON.stringify(push.body).slice(0, 200));
    const stored = storedRoster(ctx.sb.ws);
    if (stored.length !== CREW.length) throw new Error('the release stored ' + stored.length + ' of ' + CREW.length + ' agents');
    ctx.state.crew = stored.map(a => ({ agentId: a.agentId, name: a.name, system: a.system, model: a.model, provider: a.provider, role: a.role, track: a.track, approvalMode: a.approvalMode, executionProfile: a.executionProfile }));

    // Also persist all 22 agents into agent.save.json so browser quota-full restore proves the full crew round-trips
    const cur = await st.call(st.API, 'GET', '/api/save?agent=agent');
    const doc = (cur.body && cur.body.save) || { schema: 'starnet.save', version: 6, agent: { id: 'agent', name: 'Overseer' }, workstreams: [{ id: 'general', title: 'General', agentId: 'agent', history: [] }], activeId: 'general', generalId: 'general' };
    doc.agents = CREW.slice(1).map(([id, name, approvalMode, executionProfile, model], i) => ({
      id, name, color: '#6fb3bf', model, provider: 'openrouter', role: 'specialist ' + (i + 1), approvalMode, executionProfile, createdAt: Date.now() - (i + 1) * 1000
    }));
    doc.updatedAt = Date.now();
    if (cur.body && cur.body.head && Number.isFinite(Number(cur.body.head.revision))) doc._saveRevision = cur.body.head.revision;
    doc._saveClient = 'upgrade-22-window';
    const w = await st.call(st.API, 'POST', '/api/save', doc);
    if (w.status !== 200 || !w.body || w.body.ok === false) throw new Error('the release refused the 22-agent save: ' + w.status + ' ' + JSON.stringify(w.body).slice(0, 200));

    ctx.state.routines = {};
    for (const id of ['forge', 'warden']) {
      const job = await st.viaDesk('POST', '/api/cron', { name: 'Status of ' + id, prompt: 'Report in. PROBE[CREW22_ROUTINE_' + id.toUpperCase() + ']', schedule: 'every 6h', agentId: id });
      if (job.status !== 200 || !job.body.job) throw new Error('the release did not create ' + id + "'s routine: " + job.status);
      ctx.state.routines[id] = job.body.job.id;
    }
  },

  async observe(st, ctx) {
    const out = [], want = ctx.state.crew;
    const listed = (((await st.call(st.API, 'GET', '/api/runtime/agent')).body) || {}).agents || [];
    const stored = storedRoster(ctx.sb.ws);
    const by = (list, id) => list.find(a => a && a.agentId === id) || null;
    const missing = want.filter(w => !by(listed, w.agentId) || !by(stored, w.agentId)).map(w => w.agentId);
    out.push({ id: 'all-22-agents-present', says: 'all twenty-two agents are still on the crew', ok: missing.length === 0 && listed.length >= want.length,
      detail: listed.length + ' listed, ' + stored.length + ' stored' + (missing.length ? '; missing: ' + missing.join(', ') : '') });

    const changed = [];
    for (const w of want) { const s = by(stored, w.agentId) || {}; for (const k of ['name', 'system', 'model', 'provider', 'role', 'track']) if (JSON.stringify(s[k]) !== JSON.stringify(w[k])) changed.push(w.agentId + '.' + k); }
    out.push({ id: 'identities-kept', says: 'every one of the twenty-two keeps its name, persona, model, role and track', ok: changed.length === 0, detail: changed.length ? 'changed: ' + changed.slice(0, 8).join(', ') : 'unchanged' });

    const access = want.filter(w => (by(listed, w.agentId) || {}).approvalMode !== w.approvalMode || (by(stored, w.agentId) || {}).approvalMode !== w.approvalMode)
      .map(w => w.agentId + ' ' + w.approvalMode + '->' + (by(listed, w.agentId) || {}).approvalMode);
    out.push({ id: 'access-kept', says: 'all twenty-two keep their access mode', ok: access.length === 0, detail: access.length ? access.join(', ') : 'unchanged' });

    const narrowed = [];
    for (const w of want) {
      const now = (by(stored, w.agentId) || {}).executionProfile;
      if (!(now in RANK) || RANK[now] < RANK[w.executionProfile]) narrowed.push(w.agentId + ' ' + w.executionProfile + '->' + now);
    }
    out.push({ id: 'reach-not-narrowed', says: 'no agent\'s reach is narrowed across the update', ok: narrowed.length === 0, detail: narrowed.length ? 'narrowed: ' + narrowed.join(', ') : 'none narrowed' });

    const quotaRes = await reconcileUnderTightQuota(ctx.tree.dir, st);
    out.push({ id: 'quota-full-browser-restore', says: 'the page restores all twenty-two agents from the station file even when browser storage is full (no SAVE-CACHE lock)', ok: quotaRes.ok, detail: quotaRes.detail });

    const silent = [];
    for (const id of SAMPLE_IDS) {
      const w = want.find(x => x.agentId === id);
      const r = await watchedRun(st, { agentId: w.agentId, key: KEY(w.agentId), model: w.model, text: 'Report in.' });
      const reqs = requestsFor(ctx.llm, KEY(w.agentId));
      if (r.status !== 200 || !reqs.length) silent.push(w.agentId + ' (status ' + r.status + ')');
      else if (!reqs.every(b => b.model === w.model)) silent.push(w.agentId + ' ran on ' + reqs[0].model + ', not ' + w.model);
    }
    out.push({ id: 'representative-agents-answer', says: 'representative agents across all access/reach tiers answer on their own models', ok: silent.length === 0, detail: silent.length ? silent.join('; ') : 'all ' + SAMPLE_IDS.length + ' tiers answered' });

    const off = [];
    for (const id of Object.keys(ctx.state.routines)) {
      const w = want.find(x => x.agentId === id);
      const fire = await runNow(st, ctx.state.routines[id]);
      const reqs = requestsFor(ctx.llm, 'CREW22_ROUTINE_' + id.toUpperCase());
      if (!reqs.length) off.push(id + ': no model call (Run Now ' + fire.status + ')');
      else if (reqs[0].model !== w.model) off.push(id + ' ran on ' + reqs[0].model + ', not ' + w.model);
      else if (!JSON.stringify(reqs[0].messages || []).includes('Standing order ' + id + '-22')) off.push(id + ' ran without its persona');
    }
    out.push({ id: 'routines-run-as-agent', says: 'specialist routines run unattended on their own model and persona', ok: off.length === 0, detail: off.length ? off.join('; ') : 'both routines ran' });
    return out;
  }
};
