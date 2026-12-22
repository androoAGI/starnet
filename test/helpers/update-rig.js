'use strict';
/* test/helpers/update-rig.js — a station with two real work lines and an update that waits for its agents.

   REAL: the compiled floor (line A: four steps, its OUTBOX sends on to line B: two steps), the run table, the update barrier, the chain,
   the ONE line runner, the job records, the hand-off runner, the trigger runner and the channel hub each fire runs through, and the
   station's own count of live work (updateLiveRunCount, lifted from sidecar/index.js).
   STAND-IN: the model call. runOnce starts every run the way sidecar/index.js does (admit it to the run table, ask the barrier, work,
   release), so a run the barrier refuses is refused here for the same reason.

   The clock is the rig's own. `disk` holds what a restart keeps (triggers, fired files, jobs), next to the chats' own files in the
   workspace: s.restart() is the next process on them. */
const fs = require('node:fs');
const path = require('node:path');
const P = require('../../frontend/app/pipeline.js');
const WM = require('../../frontend/app/worldmodel.js');
const LE = require('../../frontend/app/lineedit.js');
const RunTable = require('../../sidecar/run-table.js');
const LineJobs = require('../../sidecar/routing/linejobs.js');
const Recovery = require('../../sidecar/station-recovery.js');
const { writeFileDurable } = require('../../sidecar/durable-write.js');
const { makeUpdatePreparation } = require('../../sidecar/update-preparation.js');
const { makeChannelHub } = require('../../sidecar/channels/hub.js');
const { makeChannelStore } = require('../../sidecar/channels/store.js');
const { makeChainRunner } = require('../../sidecar/routing/chain.js');
const { makeLineRunner } = require('../../sidecar/routing/line-runner.js');
const { makeHandoffRunner } = require('../../sidecar/routing/handoff-runner.js');
const { makeTriggerRunner, crewedDocksOnLine } = require('../../sidecar/routing/trigger-runner.js');
const { readSidecarSource } = require('./source.js');
const { fnBody } = require('../_fnbody.js');

const tick = () => new Promise(resolve => setImmediate(resolve));
const copy = x => JSON.parse(JSON.stringify(x));

// the floor: agents A1..A4 on line A, B1 and B2 on line B, in step order
let compiled = null;
function floor() {
  if (compiled) return compiled;
  const doc = WM.starterDoc();
  for (const id in doc.rooms) for (const r of doc.rooms[id].rects) { r.x2 = 44; r.y2 = 20; }
  const st = WM.create(doc), at = {};
  for (const [name, blueprint, y] of [['A', 'assembly_line', 4], ['B', 'research_line', 10]]) {
    const r = LE.placeBlueprint(st, blueprint, { x: 8, y });
    if (!r.ok) throw new Error('placeBlueprint ' + JSON.stringify(r));
    const of = t => r.ids.filter(id => st.propById(id).t === t);
    at[name] = { intake: of('intake')[0], bays: of('bay'), outbox: of('outbox')[0] };
    st.setPropLabel(at[name].intake, name);
    at[name].bays.forEach((id, i) => st.assignPropAgent(id, name + (i + 1)));
  }
  if (!st.setSendTo(at.A.outbox, at.B.intake).ok) throw new Error('setSendTo');
  const plan = P.compileRoutingPlan(st.projectGeometry());
  return (compiled = { plan, at, lines: { A: plan.lineOfProp[at.A.intake], B: plan.lineOfProp[at.B.intake] } });
}

/* make(o) — o: { workspace (a real folder for the recovery point and the chats), disk?, clock?, settleMs?, triggers? (extra trigger-runner deps),
   chat? (extra deps of the chat hub) }
   s.during[agent] runs while that agent's step works; s.between[agent] runs once that agent's step is over and before the next begins. */
function make(o) {
  const { plan, lines } = floor();
  const s = { clock: o.clock || 1000, ran: [], texts: {}, refused: [], replies: [], notes: [], emitted: [], during: {}, between: {}, lines, plan, aborted: 0,
    disk: o.disk || { triggers: { triggers: [] }, seen: {}, jobs: { jobs: [] } } };
  let n = 0;
  const newId = () => 'id' + (++make.seq) + 'abcdef0123456789';
  const now = () => s.clock;
  const note = (tag, e) => { s.notes.push(tag + ': ' + ((e && e.message) || e)); };
  const jobsSet = fn => { const x = fn(s.disk.jobs); if (x.job) s.disk.jobs = x.state; return x.job; };
  s.job = id => LineJobs.get(s.disk.jobs, id);
  s.jobsOn = line => s.disk.jobs.jobs.filter(j => j.line === line);
  s.runTable = RunTable.makeRunTable({ now, note });

  // index.js runOnce + the first question runOnceCore asks
  const rows = new Map(), rowsOf = sid => Array.from(rows.values()).filter(r => r.streamId === sid);
  async function runOnce(ro) {
    const run = s.runTable.admit(RunTable.metaOf(ro)), startedAt = ++s.clock;
    try {
      const no = s.prep.refusesRun(ro);
      if (no) { s.refused.push(ro.agentId + ' ' + no.code); throw Object.assign(new Error(no.message), { code: no.code }); }
      run.running();
      s.ran.push(ro.agentId);
      s.texts[ro.agentId] = (ro.messages || []).map(m => m.content).join('\n');
      if (s.during[ro.agentId]) { const during = s.during[ro.agentId]; delete s.during[ro.agentId]; await during(ro); }
      await tick();
      const text = 'work of ' + ro.agentId, ids = { agentId: ro.agentId, runId: ro.runId };
      rows.set(ro.runId, { runId: ro.runId, agentId: ro.agentId, dockId: ro.dockId || null, lineId: ro.lineId || null, reason: 'done', outcome: 'succeeded', failureCode: '', clarifying: false,
        usd: 0, streamId: ro.streamId || '', startedAt, artifacts: [{ kind: 'file', path: ro.agentId + '.md' }] });
      ro.emit('agent.run.start', ids);
      ro.emit('agent.token', Object.assign({ delta: text }, ids));
      ro.emit('agent.run.end', Object.assign({ reason: 'done', outcome: 'succeeded', turns: 1, usd: 0 }, ids));
      return { reason: 'done', outcome: 'succeeded', failureCode: '', clarifying: false, text, turns: 1, usd: 0 };
    } finally { run.release(); }
  }

  const lastStage = (agent, dock) => { const r = P.dockLayer(plan).dockChains[dock]; return !!(r && r.outbox && !r.deadEnd); };
  const chain = makeChainRunner({
    nextAgent: () => null, now, newId, entryDockOf: () => null, lastStage,
    stepDock: (dock, ctx) => {
      const agent = plan.agentOfDock[dock], between = s.between[agent];
      if (between && s.ran.includes(agent)) { delete s.between[agent]; between(); }
      return P.chainStepDock(plan, dock, ctx);
    },
    onShipped: rec => s.handoffRunner.onShipped(rec)
  });
  // the files a step made are read and proved before the next step gets them: the time that takes is the gap between two steps
  const handoffFiles = async (agentId, list) => { for (let i = 0; i < 12; i++) await tick(); return list.map(a => ({ abs: 'C:/made/' + a.path })); };
  s.lineRunner = makeLineRunner({
    chain, runOnce, now, newId, handoffFiles, runRow: id => rows.get(id),
    jobs: { start: rec => jobsSet(st => LineJobs.start(st, rec)), finish: (id, rec) => jobsSet(st => LineJobs.finish(st, id, rec)), get: s.job,
      mark: (id, status) => jobsSet(st => LineJobs.mark(st, id, status)), stage: (id, x) => jobsSet(st => LineJobs.stage(st, id, x)) }
  });
  const hist = new Map();
  const store = { loadHistory: a => (hist.get(a) || []).slice(), appendTurn(a, role, content) { const x = hist.get(a) || []; x.push({ role, content }); hist.set(a, x); return x; }, getChatRecord() { return undefined; } };
  const updating = () => s.prep.isDraining() || s.prep.isFrozen();   // index.js updateHolding
  const hubDeps = {
    runOnce, store, chain, lineRunner: s.lineRunner, classify: () => true, emit: () => {}, newId, now, textBatchWaitMs: 0, bindChats: false,
    lineOriginFor: (agent, dock) => (dock ? plan.lineOfProp[dock] : null) || null, resolveRunConfig: () => ({ key: 'k', model: 'm/x' })
  };
  const entryDock = line => crewedDocksOnLine(plan, line).sort(P.propIdCmp)[0] || null;
  // one hub per trigger or receiving line, built the way index.js makeTriggerHub builds it
  const makeHub = hooks => makeChannelHub(Object.assign({}, hubDeps, {
    channel: 'trigger', maxMessageLength: 4000, agentPrefix: 'trg_', untrustedSenders: false, secrets: () => ({}),
    send: (chatId, text) => { hooks.send(text); return Promise.resolve({ ok: true }); },
    resolveEntryRunConfig: agent => (hooks.entryAllowed(agent) ? { key: 'k', model: 'm/x' } : { ok: false, error: 'no crewed dock' }),
    resolveAgent: () => { const dock = entryDock(hooks.lineId()); return hooks.onRouted(dock ? { agentId: plan.agentOfDock[dock], dockId: dock } : null); },
    onResolved: hooks.onResolved, onLineOutcome: hooks.onLineOutcome, jobEntry: hooks.jobEntry, jobId: hooks.jobId, onJobSettled: hooks.onJobSettled,
    entryTaint: 'line trigger payload', streamId: () => hooks.streamId()
  }));
  const runsFor = sid => rowsOf(sid);
  s.handoffRunner = makeHandoffRunner({
    makeHub, lineRunner: s.lineRunner, handoffFiles, plan: () => plan, emit: () => {}, shipsToOutbox: lastStage, runsFor, now, newId, warn: m => s.notes.push(m),
    jobs: { get: s.job, link: (id, to) => jobsSet(st => LineJobs.link(st, id, to)), latest: line => LineJobs.latest(s.disk.jobs, line), again: (id, at) => jobsSet(st => LineJobs.again(st, id, at)) }
  });
  s.triggerRunner = makeTriggerRunner(Object.assign({
    load: () => copy(s.disk.triggers), save: v => { s.disk.triggers = copy(v); },
    seen: { load: () => copy(s.disk.seen), save: v => { s.disk.seen = copy(v); } },
    makeHub, lineRunner: s.lineRunner, plan: () => plan, dayCap: () => ({ cap: null, spent: 0 }), halted: () => false, closing: () => false,
    updating, runsFor, hasJob: id => !!s.job(id), now, newId, warn: m => s.notes.push(m)
  }, o.triggers));

  // the station's own count of live work, on this rig's runners
  const count = new Function('runTable', 'cronDriver', 'lineRunner', 'triggerRunner', 'handoffRunner', 'failNote',
    fnBody(readSidecarSource(), 'function updateLiveRunCount(') + '\nreturn updateLiveRunCount;')(s.runTable, { leases: new Map() }, s.lineRunner, s.triggerRunner, s.handoffRunner, note);
  s.count = count;
  s.prep = makeUpdatePreparation({
    fs, path, recovery: Recovery, writeDurable: writeFileDurable, workspaceRoot: o.workspace, now, newId: () => 'rig-' + (++make.seq), appVersion: () => '0.17.0',
    liveRuns: () => count(), liveRunList: () => s.runTable.live(), jobUnderWay: (id, at) => LineJobs.underWay(s.disk.jobs, id, at),
    abortRuns: () => { s.aborted++; s.runTable.stopAll('update'); },
    drainSettleMs: o.settleMs == null ? 100 : o.settleMs, drainLeaseMs: 6000000, drainPollMs: 25,
    sleep: () => new Promise(resolve => setImmediate(() => { s.clock += 25; resolve(); }))
  });
  s.wait = extra => s.prep.prepare(Object.assign({ targetVersion: '0.18.0', waitForRuns: true, browserStore: {} }, extra));

  // a job typed at line A's INBOX by the station's owner; resolves when line A has answered
  const door = entryDock(lines.A);
  const hub = makeChannelHub(Object.assign({}, hubDeps, {
    ownerSurface: true, secrets: () => ({ key: 'k', model: 'm/x' }), send: (chatId, text) => { s.replies.push(String(text)); return Promise.resolve({ ok: true }); },
    resolveAgent: () => ({ agentId: plan.agentOfDock[door], dockId: door }), streamId: () => 'inbox-a'
  }));
  s.send = text => hub.onInbound({ channel: 'telegram', chatId: '42', chatType: 'dm', userId: '42', text, messageId: 'm' + (++n), ts: 1 });
  /* A CHAT on the REAL channel store: the messages it was handed and the replies it owes live in <workspace>/channels, so a restart reads
     them back. Line A answers chat 7 (a chat rule may take its messages); the agent 'helper', on no line, answers every other chat.
     s.up() is the channel saying it is connected, s.later() the hub's own 30 s look at what waits. */
  const timers = [];
  const clockwork = { setTimeout: (fn, ms) => { const t = { fn, ms, unref() {} }; timers.push(t); return t; }, clearTimeout: t => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); } };
  s.said = [];
  const chat = makeChannelHub(Object.assign({}, hubDeps, clockwork, {
    channel: 'telegram', store: makeChannelStore({ fs, pathMod: path, root: path.join(o.workspace, 'channels'), clock: { now }, timers: clockwork, holding: () => s.prep.isFrozen(), updating }),
    secrets: () => ({ key: 'k', model: 'm/x', agentId: 'helper' }), send: (chatId, text) => { s.said.push([String(chatId), String(text)]); return Promise.resolve({ ok: true, messageId: 'r' + s.said.length }); },
    resolveAgent: ({ chatId }) => (String(chatId) === '7' ? { agentId: plan.agentOfDock[door], dockId: door } : null), channelTrigger: e => s.triggerRunner.channelTrigger(e)
  }, o.chat));
  s.say = (chatId, text, extra) => chat.onInbound(Object.assign({ channel: 'telegram', chatId: String(chatId), chatType: 'dm', userId: 'u1', text, messageId: 'c' + (++make.seq), ts: 1 }, extra));
  s.up = () => chat.onStatus({ state: 'up' });
  s.later = () => { for (const t of timers.splice(0)) t.fn(); };
  // another agent at work, for the update to wait for. -> let it finish
  s.busy = () => {
    let end; const working = new Promise(resolve => { end = resolve; });
    s.during.busy = () => working;
    const run = runOnce({ agentId: 'busy', runId: newId(), emit() {} });
    return () => { end(); return run; };
  };
  // what worked, without that one
  s.worked = () => s.ran.filter(a => a !== 'busy');
  // the next process: what was saved is all it has, and a job the last one left unfinished is said to be interrupted (index.js boot)
  s.restart = more => {
    chat.close();
    s.disk.jobs = LineJobs.boot(s.disk.jobs, ++s.clock).state;
    return make(Object.assign({}, o, { disk: s.disk, clock: s.clock }, more));
  };
  s.until = async (pred, max) => { for (let i = 0; i < (max || 6000); i++) { if (pred()) return true; await tick(); } return !!pred(); };
  // every line at rest, hand-offs included
  s.quiet = () => s.until(() => count() === 0);
  return s;
}
make.seq = 0;

module.exports = { make, floor, tick };
