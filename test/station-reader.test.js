/* node test/station-reader.test.js — GH #204: a scheduled routine reads the station (sidecar/station-reader.js).

   A scheduled watch could not read the task board, the station status or the sessions: those tools sat on the orchestrator,
   handed only to a lead run, and task.list / station.status asked the live page, which refuses with no page open. The
   recorded authority move (test/authority-census.test.js) confers a read-only STATION READER on a routine-triggered run,
   served from the saved station. This test holds, without a sidecar:
     1. WHO: exactly a routine-triggered, unattended run with its own routine id; never a lead, a worker, an owner DM, a line
        hop or a watched run; and off whenever TASK DELEGATION is off, Full Access included.
     2. WHAT: the five reads (task.list, station.status, routine.list, session.list, loop.list), consent-free; session.peek,
        station.settings and every write stay out, on ASK and on Full Access.
     3. THE STORE: the reader answers the three page verbs from the save; a save never written is EMPTY, a save that cannot be
        read is UNAVAILABLE; every other verb (session.peek's station.read_session included) is refused.
     4. THE TOOLS say it: an unreadable source reads UNAVAILABLE (unknown), never REFUSED and never "0 task(s)"; the loops
        and routines lists say when their store could not be read, and say nothing more when it could. */
'use strict';
const A = require('./_assert.js');
const path = require('node:path');
const R = require('../sidecar/station-reader.js');
const { makeStationTools } = require('../sidecar/tools/builtin/station.js');
const { makeLoopTools } = require('../sidecar/tools/builtin/loops.js');
const { makeRoutineTools } = require('../sidecar/tools/builtin/routines.js');
const { CAP_REGISTRY } = require('../sidecar/capability/registry.js');
const C = require('./helpers/authority-census.js');

const ROOT = path.resolve(__dirname, '..');
const READS = ['routine.list', 'session.list', 'station.status', 'task.list', 'loop.list'];

(async () => {
  /* ---- 1. WHO is a reader run ---- */
  const cron = { surface: 'autonomous', trigger: 'schedule', cronJobId: 'job1' };
  A.ok(R.isReaderRun(cron, {}), 'a scheduled routine fire is a reader run');
  A.ok(R.isReaderRun(Object.assign({}, cron, { trigger: 'manual' }), {}), '...and so is Run Now on a routine (the scheduled fire, pressed by hand)');
  A.ok(!R.isReaderRun(Object.assign({}, cron, { surface: 'interactive' }), {}), 'a watched run is not');
  A.ok(!R.isReaderRun(Object.assign({}, cron, { cronJobId: '' }), {}), 'a scheduled line hop (no routine of its own) is not');
  A.ok(!R.isReaderRun(Object.assign({}, cron, { trigger: 'event' }), {}), 'a channel or trigger run is not');
  A.ok(!R.isReaderRun(Object.assign({}, cron, { trigger: 'loop' }), {}), 'a loop beat is not');
  A.ok(!R.isReaderRun(cron, { lead: true }), 'a lead is not (it holds the orchestrator)');
  A.ok(!R.isReaderRun(cron, { delegatedBy: 'agent' }), 'a delegated worker is not');
  A.ok(!R.isReaderRun(Object.assign({}, cron, { ownerTrusted: true }), {}), 'an owner DM is not (it holds the orchestrator)');
  A.ok(R.readerConferred(cron, {}, {}), 'conferred while TASK DELEGATION is on');
  for (const off of [{ orchestrator: true }, new Set(['orchestrator']), ['orchestrator']]) {
    A.ok(!R.readerConferred(cron, {}, off), 'never while TASK DELEGATION is off (' + (Array.isArray(off) ? 'array' : off instanceof Set ? 'Set' : 'map') + ' shape)');
  }
  A.ok(R.readerConferred(cron, {}, { web: true }), 'another family switched off does not touch it');

  /* ---- 2. WHAT a reader run is handed: the census projection, ASK and Full Access, the switch on and off ---- */
  A.eq(CAP_REGISTRY.stationreader.map(g => g.tool), READS, 'the stationreader object is exactly the five reads');
  A.ok(CAP_REGISTRY.stationreader.every(g => g.capId === 'orchestrator' && g.scope === 'read' && g.requiresConsent === false && g.network === false),
    '...each a consent-free, offline read under the orchestrator capId (the TASK DELEGATION family)');
  const routine = C.ORIGINS.find(o => o.id === 'routine.schedule');
  const cell = async (posture, facts) => C.projectMatrix(ROOT, { id: 'reader', origin: routine, posture, facts: facts || {} });
  for (const posture of ['ask', 'full']) {
    const on = await cell(posture);
    A.eq(READS.map(n => on.rows[n] && on.rows[n].state), ['advertised', 'advertised', 'deferred', 'advertised', 'advertised'], posture + ': a routine run holds the five reads (station.status deferred, as the lead\'s is)');
    A.ok(READS.every(n => on.rows[n].source === 'stationreader/routine-reader' && on.rows[n].consent === 'none'), posture + ': granted by the routine reader, no consent asked');
    for (const kept of ['session.peek', 'station.settings', 'team.dispatch', 'task.create', 'task.manage', 'routine.create', 'routine.manage', 'session.create', 'session.focus', 'loop.create', 'station.layout', 'team.config']) {
      A.ok(!on.rows[kept] && on.granted.indexOf(kept) < 0, posture + ': ' + kept + ' stays out');
    }
    const off = await cell(posture, { disabledCaps: { orchestrator: true } });
    A.ok(READS.every(n => !off.rows[n] && off.granted.indexOf(n) < 0), posture + ': TASK DELEGATION off -> none of the five' + (posture === 'full' ? ' (Full Access overrides every other switch, not this one)' : ''));
  }
  for (const id of ['desktop.floor', 'channel.guest', 'worker', 'routine.line.hop', 'loop', 'api.v1']) {
    const c = await C.projectMatrix(ROOT, { id, origin: C.ORIGINS.find(o => o.id === id), posture: 'full', facts: {} });
    A.ok(Object.keys(c.rows).every(n => c.rows[n].source !== 'stationreader/routine-reader'), id + '@full: never a reader (the full-power sweep does not hand it out)');
  }

  /* ---- 3. THE STORE: the reader's answers ---- */
  const doc = { updatedAt: Date.UTC(2026, 10, 30, 7, 0, 0), activeId: 's_chat', workstreams: [] };
  const threads = [
    { id: 's_chat', title: 'Research', agentId: 'agent', kind: 'chat', lane: 'todo', lastActiveAt: 5 },
    { id: 't_card', title: 'Renew passport', agentId: 'agent', kind: 'task', lane: 'active', lastActiveAt: 9, projectRoot: null },
    { id: 't_old', title: 'Archived card', kind: 'task', archived: true, lastActiveAt: 1 },
    { id: 'w_worker', title: 'helper', kind: 'chat', worker: true, parentStreamId: 's_chat', lastActiveAt: 8 }
  ];
  let save = { status: 'ok', doc };
  let live = [], waiting = [];
  const reader = R.makeStationReader({ readSave: () => save, threads: () => threads, liveRuns: () => live, waitingRunIds: () => waiting });
  const tasks = await reader.request('station.tasks', {});
  A.ok(tasks.ok, 'station.tasks answers from the save');
  A.eq(tasks.result.tasks.map(t => [t.id, t.title, t.lane]), [['t_card', 'Renew passport', 'active']], '...the live card, no archived card, no chat session');
  A.eq(tasks.result.count, 1, '...counted');
  A.ok(/saved station/.test(tasks.result.source) && tasks.result.savedAt === '2026-11-30T07:00:00.000Z', '...and says where it read and when that was saved');
  const sessions = await reader.request('station.sessions', {});
  A.eq(sessions.result.sessions.map(s => [s.id, s.kind, s.lastFocused]), [['t_card', 'task', false], ['s_chat', 'chat', true]], 'station.sessions: newest first, a worker\'s own thread and archived rows left out, the last focused one marked');
  live = [{ runId: 'r1', streamId: 's_chat' }, { runId: 'r2', streamId: 't_card' }, { runId: 'r3', streamId: 't_card', internal: true }];
  waiting = ['r2'];
  const status = await reader.request('station.status', {});
  A.eq(status.result.workstreams.map(w => [w.id, w.busy, w.approvalRequired]), [['t_card', true, true], ['s_chat', true, false]], 'station.status: busy and waiting on the Commander from the station\'s own run facts');
  A.eq(status.result.lastFocused, 's_chat', '...with the session last focused, named as that');
  {
    const many = [];
    for (let i = 0; i < 20; i++) many.push({ id: 'c' + i, title: 'chat ' + i, kind: 'chat', lastActiveAt: 100 - i });
    const r2 = R.makeStationReader({ readSave: () => ({ status: 'ok', doc: {} }), threads: () => many, liveRuns: () => [{ runId: 'x', streamId: 'c19' }], waitingRunIds: () => ['x'] });
    const st = (await r2.request('station.status', {})).result;
    A.eq(st.workstreams.length, 13, 'the page\'s first 12 sessions, plus a busy or waiting one past them');
    A.ok(st.workstreams.some(w => w.id === 'c19' && w.approvalRequired), '...so a watch never misses what waits on the Commander');
    A.eq(st.moreSessions, 7, '...and the rest are counted, never silently dropped');
  }
  save = { status: 'absent' };
  const empty = await reader.request('station.tasks', {});
  A.ok(empty.ok && empty.result.count === 0 && /no station has been saved yet/.test(empty.result.note), 'a station never saved is EMPTY, and says why');
  for (const st of ['corrupt', 'unreadable']) {
    save = { status: st };
    for (const verb of ['station.tasks', 'station.sessions', 'station.status']) {
      const out = await reader.request(verb, {});
      A.ok(!out.ok && out.unavailable === true && /UNAVAILABLE/.test(out.error) && new RegExp(st).test(out.error), 'a ' + st + ' save makes ' + verb + ' UNAVAILABLE, never empty');
    }
  }
  {
    // a save the store SET ASIDE as unreadable reads 'absent' next time: the store's recovery notice says it was lost
    let aside = { kind: 'quarantined', quarantinedTo: '/ws/agent.save.json.corrupt-1' };
    const lost = R.makeStationReader({ readSave: () => ({ status: 'absent' }), setAside: () => aside, threads: () => [] });
    const out = await lost.request('station.tasks', {});
    A.ok(!out.ok && out.unavailable && /set aside \(agent\.save\.json\.corrupt-1\)/.test(out.error), 'an absent save the store set aside as unreadable is UNAVAILABLE, never "never saved"');
    aside = null;
    A.ok((await lost.request('station.tasks', {})).ok, '...and with no such notice, absent is a station never saved (empty)');
  }
  save = { status: 'ok', doc };
  const thrower = R.makeStationReader({ readSave: () => ({ status: 'ok', doc: {} }), threads: () => { throw new Error('overseer state unreadable'); } });
  const th = await thrower.request('station.tasks', {});
  A.ok(!th.ok && th.unavailable && /overseer state unreadable/.test(th.error), 'a thread store that throws is UNAVAILABLE too');
  for (const verb of ['station.read_session', 'station.new_task', 'station.manage_task', 'station.new_session', 'station.switch_session', 'station.agent_config', 'station.layout', 'station.settings']) {
    const out = await reader.request(verb, { session: 'Research' });
    A.ok(!out.ok && !out.unavailable && /only reads the station/.test(out.error), 'the reader refuses ' + verb);
  }

  /* ---- 4. THE TOOLS over the reader ---- */
  const t = makeStationTools({ station: reader });
  const list = await t.taskListTool.run({});
  A.eq(JSON.parse(list.content).tasks[0].title, 'Renew passport', 'task.list finds the card with no page');
  A.eq(list.summary, '1 board task(s)', '...and counts it');
  save = { status: 'absent' };
  A.eq((await t.taskListTool.run({})).summary, '0 board task(s)', 'an empty board reads as empty');
  save = { status: 'corrupt' };
  for (const tool of [t.taskListTool, t.listTool, t.statusTool]) {
    const out = await tool.run({});
    A.ok(/^UNAVAILABLE: /.test(out.content) && !/REFUSED/.test(out.content) && /never as empty/.test(out.content), tool.name + ': an unreadable save reads UNAVAILABLE (unknown), never REFUSED, never empty');
    A.eq(out.summary, 'unavailable', '...and its summary says so');
  }
  save = { status: 'ok', doc };
  const peek = await t.peekTool.run({ session: 'Research' });
  A.ok(/^REFUSED: /.test(peek.content), 'session.peek through the reader is refused (it is not granted either)');
  // a page that refuses still reads REFUSED: the bridge never sets `unavailable`
  const pageless = makeStationTools({ station: { request: async () => ({ ok: false, error: 'no station page answered — open StarNet to run station commands', unattended: true }) } });
  A.ok(/^REFUSED: no station page answered/.test((await pageless.taskListTool.run({})).content), 'the page bridge\'s own refusal is unchanged');

  // loop.list: a store unreadable at boot is said; a readable one adds nothing (its body is byte-identical to before)
  const loopsOk = makeLoopTools({ listState: () => ({ loops: [], halted: false, armed: true, inFlight: 0 }) });
  const okBody = (await loopsOk.listTool.run({})).content;
  A.eq(okBody, JSON.stringify({ loops: [], halted: false, armed: true, inFlight: 0 }), 'loop.list on a readable empty store: exactly the old body');
  const loopsBad = makeLoopTools({ listState: () => ({ loops: [], halted: false, armed: true, inFlight: 0, unreadable: 'its file is corrupt' }) });
  const bad = await loopsBad.listTool.run({});
  A.ok(/could not be read \(its file is corrupt\)/.test(JSON.parse(bad.content).listUnavailable) && /store UNREADABLE/.test(bad.summary), 'loop.list on an unreadable store says unknown, never empty');

  // routine.list: a DEGRADED routines store says the list may be incomplete; a healthy one adds nothing
  const routinesOf = degraded => makeRoutineTools({ listJobs: () => [], scheduler: () => ({ enabled: true, halted: false, degraded, held: degraded ? 'degraded' : null, nextFireAt: null }) });
  const healthy = await routinesOf(false).listTool.run({});
  A.eq(JSON.parse(healthy.content).listUnavailable, undefined, 'routine.list on a healthy store adds nothing');
  A.eq(healthy.summary, '0 routine(s)', '...and its summary is unchanged');
  const deg = await routinesOf(true).listTool.run({});
  A.ok(/may be missing routines/.test(JSON.parse(deg.content).listUnavailable) && /INCOMPLETE/.test(deg.summary), 'routine.list on a degraded store says the list may be incomplete');

  A.report('station-reader.test');
})().catch(e => { console.error('FAIL: station-reader.test threw — ' + (e && e.stack || e)); process.exit(1); });
