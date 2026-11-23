/* UPGRADE GATE scenario: a station with a twelve-agent crew.

   The state: an Overseer and eleven specialists the release saved, with the mix a grown station has: Full Access on the
   whole computer, Full Access on the default reach, ask-first on the default reach, ask-first on station gear, two
   models. After the update every one of them must still be there, be who it was, keep its access, keep at least the
   reach it had, and answer a turn on its own model. (A reach may WIDEN across an update: 0.15.5 moves Full Access agents
   off the fenced default by the owner's decision. It may never narrow.) */
'use strict';
const fs = require('fs'), path = require('path');
const { watchedRun, runNow, requestsFor } = require('../rig.js');

const RANK = { 'safe-cell': 0, 'station-gear': 1, 'remote-ssh': 2, 'trusted-project': 3, 'this-computer': 4 };
const CREW = [
  ['agent', 'Overseer', 'ask', 'trusted-project', 'test/model'],
  ['forge', 'FORGE', 'full', 'this-computer', 'test/model'],
  ['atlas', 'ATLAS', 'full', 'this-computer', 'other/model'],
  ['cypher', 'CYPHER', 'full', 'this-computer', 'test/model'],
  ['vector', 'VECTOR', 'full', 'trusted-project', 'other/model'],
  ['ember', 'EMBER', 'full', 'trusted-project', 'test/model'],
  ['scout', 'SCOUT', 'ask', 'trusted-project', 'other/model'],
  ['quill', 'QUILL', 'ask', 'trusted-project', 'test/model'],
  ['ledger', 'LEDGER', 'ask', 'trusted-project', 'other/model'],
  ['relay', 'RELAY', 'ask', 'trusted-project', 'test/model'],
  ['warden', 'WARDEN', 'ask', 'station-gear', 'other/model'],
  ['archive', 'ARCHIVE', 'ask', 'station-gear', 'test/model']
];
const rows = () => CREW.map(([agentId, name, approvalMode, executionProfile, model], i) => ({
  agentId, name, system: 'You are ' + name + ', crew member ' + (i + 1) + ' of twelve. Standing order ' + agentId + '-7: report in plain words.',
  model, provider: 'openrouter', role: i ? 'specialist ' + i : 'orchestrator', approvalMode, executionProfile, skills: [], reasoningEffort: null, track: i ? 'track-' + agentId : '' }));
const storedRoster = ws => (JSON.parse(fs.readFileSync(path.join(ws, 'agent.roster.json'), 'utf8')).agents || []);
const KEY = id => 'CREW_' + id.toUpperCase();

module.exports = {
  id: 'station-12-agents',
  title: 'A station with a twelve-agent crew',

  plans() { const p = { CREW_ROUTINE_FORGE: { calls: [] }, CREW_ROUTINE_SCOUT: { calls: [] } }; for (const [id] of CREW) p[KEY(id)] = { calls: [] }; return p; },

  async seed(st, ctx) {
    const full = CREW.filter(c => c[2] === 'full').map(c => c[0]);
    const wide = CREW.filter(c => c[3] === 'this-computer').map(c => c[0]);
    const push = await st.viaDesk('POST', '/api/roster', { updatedAt: Date.now(), agents: rows(), raise: full, raiseProfile: wide });
    if (push.status !== 200) throw new Error('the release did not save the crew: ' + push.status + ' ' + JSON.stringify(push.body).slice(0, 200));
    const stored = storedRoster(ctx.sb.ws);
    if (stored.length !== CREW.length) throw new Error('the release stored ' + stored.length + ' of ' + CREW.length + ' agents');
    // what the RELEASE itself stored is the state to keep (it may have normalised a field of what was sent)
    ctx.state.crew = stored.map(a => ({ agentId: a.agentId, name: a.name, system: a.system, model: a.model, provider: a.provider, role: a.role, track: a.track, approvalMode: a.approvalMode, executionProfile: a.executionProfile }));
    const fullStored = ctx.state.crew.filter(a => a.approvalMode === 'full').length;
    if (fullStored !== full.length) throw new Error('the release stored ' + fullStored + ' Full Access agents, not the ' + full.length + ' saved at the desk');
    // a routine each for one Full Access and one ask-first specialist: unattended, the station speaks for the agent from its own crew file
    ctx.state.routines = {};
    for (const id of ['forge', 'scout']) {
      const job = await st.viaDesk('POST', '/api/cron', { name: 'Report of ' + id, prompt: 'Report in. PROBE[CREW_ROUTINE_' + id.toUpperCase() + ']', schedule: 'every 6h', agentId: id });
      if (job.status !== 200 || !job.body.job) throw new Error('the release did not create ' + id + "'s routine: " + job.status + ' ' + JSON.stringify(job.body).slice(0, 160));
      ctx.state.routines[id] = job.body.job.id;
    }
  },

  async observe(st, ctx) {
    const out = [], want = ctx.state.crew;
    const listed = (((await st.call(st.API, 'GET', '/api/runtime/agent')).body) || {}).agents || [];
    const stored = storedRoster(ctx.sb.ws);
    const by = (list, id) => list.find(a => a && a.agentId === id) || null;
    const missing = want.filter(w => !by(listed, w.agentId) || !by(stored, w.agentId)).map(w => w.agentId);
    out.push({ id: 'all-agents-present', says: 'all twelve agents are still on the crew', ok: missing.length === 0 && listed.length >= want.length,
      detail: listed.length + ' listed, ' + stored.length + ' stored' + (missing.length ? '; missing: ' + missing.join(', ') : '') });

    const changed = [];
    for (const w of want) { const s = by(stored, w.agentId) || {}; for (const k of ['name', 'system', 'model', 'provider', 'role', 'track']) if (JSON.stringify(s[k]) !== JSON.stringify(w[k])) changed.push(w.agentId + '.' + k); }
    out.push({ id: 'identity-kept', says: 'each keeps its name, persona, model, role and track', ok: changed.length === 0, detail: changed.length ? 'changed: ' + changed.slice(0, 8).join(', ') : 'unchanged' });

    const access = want.filter(w => (by(listed, w.agentId) || {}).approvalMode !== w.approvalMode || (by(stored, w.agentId) || {}).approvalMode !== w.approvalMode)
      .map(w => w.agentId + ' ' + w.approvalMode + '->' + (by(listed, w.agentId) || {}).approvalMode);
    out.push({ id: 'access-kept', says: 'each keeps its access (Full Access stays Full Access, ask-first stays ask-first)', ok: access.length === 0, detail: access.length ? access.join(', ') : 'unchanged' });

    const narrowed = [], widened = [];
    for (const w of want) {
      const now = (by(stored, w.agentId) || {}).executionProfile;
      if (!(now in RANK) || RANK[now] < RANK[w.executionProfile]) narrowed.push(w.agentId + ' ' + w.executionProfile + '->' + now);
      else if (RANK[now] > RANK[w.executionProfile]) widened.push(w.agentId + ' ' + w.executionProfile + '->' + now);
    }
    out.push({ id: 'reach-not-narrowed', says: 'no agent\'s reach is narrowed', ok: narrowed.length === 0, detail: (narrowed.length ? 'narrowed: ' + narrowed.join(', ') : 'none narrowed') + (widened.length ? '; widened: ' + widened.join(', ') : '') });

    const silent = [];
    for (const w of want) {
      const r = await watchedRun(st, { agentId: w.agentId, key: KEY(w.agentId), model: w.model, text: 'Report in.' });
      const reqs = requestsFor(ctx.llm, KEY(w.agentId));
      if (r.status !== 200 || !reqs.length) silent.push(w.agentId + ' (status ' + r.status + ', no model call)');
      else if (!reqs.every(b => b.model === w.model)) silent.push(w.agentId + ' ran on ' + reqs[0].model + ', not ' + w.model);
    }
    out.push({ id: 'every-agent-answers', says: 'each answers a turn on its own model', ok: silent.length === 0, detail: silent.length ? silent.join('; ') : 'all twelve answered' });

    const off = [];
    for (const id of Object.keys(ctx.state.routines)) {
      const w = want.find(x => x.agentId === id);
      const fire = await runNow(st, ctx.state.routines[id]);
      const reqs = requestsFor(ctx.llm, 'CREW_ROUTINE_' + id.toUpperCase());
      if (!reqs.length) off.push(id + ': no model call (Run Now ' + fire.status + ')');
      else if (reqs[0].model !== w.model) off.push(id + ' ran on ' + reqs[0].model + ', not ' + w.model);
      else if (!JSON.stringify(reqs[0].messages || []).includes('Standing order ' + id + '-7')) off.push(id + ' ran without its persona');
    }
    out.push({ id: 'routines-speak-as-their-agent', says: "a specialist's routine still runs unattended on that agent's model, with its persona", ok: off.length === 0, detail: off.length ? off.join('; ') : 'both routines ran as their agent' });
    return out;
  }
};
