/* UPGRADE GATE scenario: a lived-in station floor (multi-room layout, desks, capability gear, wired conveyor line,
   saved chat, and scheduled routine) migrating into a new release, verified both in the sidecar AND in a real browser.

   WHY THIS EXISTS (v0.17.0 prep): heavy UI, dock, crew-rail, workflow, and station-builder refits can silently drop
   saved rooms/props/belts, break Pipeline.compile on an older floor document, crash the browser page on boot over a
   prior release's save, or kick an existing Commander back to onboarding. This scenario lets the RELEASE save a real
   multi-room station with a two-stage conveyor line (INBOX -> alpha -> beta -> OUTBOX), capability props, crew, chat,
   and routine, then boots the CANDIDATE on those exact folders and verifies both API authority and real headless Chrome. */
'use strict';
const path = require('node:path');
const { watchedRun, runNow, requestsFor, pageSaveVerdict, openBrowser } = require('../rig.js');

const STREAM = 'sess-floor-migration';
const CREW = [
  { agentId: 'agent', name: 'Overseer', system: 'You are the Overseer.', model: 'test/model', provider: 'openrouter', role: 'orchestrator', approvalMode: 'ask', executionProfile: 'trusted-project' },
  { agentId: 'alpha', name: 'ALPHA', system: 'You are ALPHA, research stage.', model: 'test/model', provider: 'openrouter', role: 'researcher', approvalMode: 'ask', executionProfile: 'trusted-project' },
  { agentId: 'beta', name: 'BETA', system: 'You are BETA, writing stage.', model: 'test/model', provider: 'openrouter', role: 'writer', approvalMode: 'ask', executionProfile: 'trusted-project' }
];

const ACTIVE = `((document.querySelector('.screen.active')||{}).id||'?')`;

async function savedDoc(st) {
  const r = await st.call(st.API, 'GET', '/api/save?agent=agent');
  return (r.body && r.body.save) || null;
}

function buildMigrationStation(treeDir) {
  const WM = require(path.join(treeDir, 'frontend', 'app', 'worldmodel.js'));
  const SF = require(path.join(treeDir, 'test', 'helpers', 'saved-floor.js'));
  const doc = SF.lineStation({ agents: ['alpha', 'beta'] });
  // Add a second named room with capability props + a turned desk so multi-room / prop-geometry preservation is proved too
  const room2Id = 'room-workshop-mig';
  doc.rooms[room2Id] = {
    id: room2Id,
    name: 'WORKSHOP',
    floor: 'metal',
    rects: [{ x1: -2, y1: 12, x2: 14, y2: 20 }]
  };
  if (!doc.order.includes(room2Id)) doc.order.push(room2Id);
  doc.props.push(
    { id: 'mig-wb', t: 'workbench', x: 0, y: 14, w: 1, h: 1 },
    { id: 'mig-safe', t: 'safe', x: 3, y: 14, w: 1, h: 1 },
    { id: 'mig-dish', t: 'comms_dish', x: 6, y: 14, w: 1, h: 1 },
    { id: 'mig-core', t: 'core', x: 9, y: 14, w: 1, h: 1 },
    { id: 'mig-desk', t: 'desk', x: 1, y: 17, w: 1, h: 1, rot: 1, agentId: 'agent' }
  );
  const model = WM.deserialize(doc);
  model.projectGeometry();
  return model.serialize();
}

function compileFloor(treeDir, station) {
  const WM = require(path.join(treeDir, 'frontend', 'app', 'worldmodel.js'));
  const Pipeline = require(path.join(treeDir, 'frontend', 'app', 'pipeline.js'));
  const model = WM.deserialize(station);
  const compiled = Pipeline.compileRoutingPlan(model.projectGeometry());
  return { model, compiled };
}

function lineStagesOf(plan, lineId) {
  if (!plan) return { line: null, agents: [] };
  const lines = Array.isArray(plan.lines) ? plan.lines : [];
  const line = lines.find(l => l && (l.lineId === lineId || l.id === lineId)) || lines[0] || null;
  if (line && Array.isArray(line.stages) && line.stages.length) {
    return { line, agents: line.stages.map(s => s && s.agentId).filter(Boolean) };
  }
  const bays = Array.isArray(plan.bays) ? plan.bays : [];
  const dockBays = Array.isArray(plan.dockBays) ? plan.dockBays : [];
  const rows = (bays.length ? bays : dockBays).filter(b => b && (!line || !b.lineId || b.lineId === (line.lineId || line.id)));
  return { line: line || (rows.length ? { lineId: lineId || 'line-one' } : null), agents: rows.map(b => b.agentId).filter(Boolean) };
}

module.exports = {
  id: 'station-floor-and-workflows',
  title: 'A multi-room station floor, conveyor workflow line, and live browser resume',

  plans() {
    return {
      MIG_CHAT_ALPHA: { calls: [] },
      MIG_ROUTINE_ALPHA: { calls: [] }
    };
  },

  async seed(st, ctx) {
    const push = await st.viaDesk('POST', '/api/roster', { updatedAt: Date.now(), agents: CREW });
    if (push.status !== 200) throw new Error('the release did not save the 3-agent crew: ' + push.status);

    const cur = await st.call(st.API, 'GET', '/api/save?agent=agent');
    const doc = (cur.body && cur.body.save) || { schema: 'starnet.save', version: 6 };
    const station = buildMigrationStation(ctx.tree.dir);
    const { compiled } = compileFloor(ctx.tree.dir, station);
    const { line: lineOne, agents: seedStages } = lineStagesOf(compiled, 'line-one');
    if (!lineOne || seedStages.length !== 2 || seedStages[0] !== 'alpha' || seedStages[1] !== 'beta') {
      throw new Error('the release failed to compile the seeded 2-stage conveyor line: ' + JSON.stringify(compiled).slice(0, 260));
    }

    const at = Date.now();
    doc.agent = Object.assign({}, doc.agent || { id: 'agent', name: 'Overseer' }, { id: 'agent', name: 'Overseer', onboarded: true, model: 'test/model', provider: 'openrouter' });
    doc.agents = CREW.slice(1).map((a, i) => ({
      id: a.agentId, name: a.name, color: i === 0 ? '#6fb3bf' : '#d99b52', model: a.model, provider: a.provider, role: a.role, approvalMode: a.approvalMode, executionProfile: a.executionProfile, createdAt: at - (i + 1) * 1000
    }));
    // A worker chat was open when the prior version closed. Its speaker and founding date
    // differ from the owner whose dock and profile must survive the upgrade.
    doc.agent.createdAt = doc.agent.createdAt || at - 90000;
    doc.agent.docs = { ...doc.agent.docs, purpose: 'Coordinate the station' };
    doc.agents[0].docs = { purpose: 'Inspect the line' };
    doc.station = station;
    doc.workstreams = (doc.workstreams || []).filter(w => w.id !== STREAM).concat([{
      id: STREAM, title: 'Migration baseline thread', agentId: 'alpha', lane: 'active', kind: 'chat', createdAt: at - 60000, lastActiveAt: at,
      history: [{ role: 'user', content: 'Confirm our conveyor line is wired.' }, { role: 'assistant', content: 'Line ONE is wired from INBOX through ALPHA and BETA to OUTBOX.' }]
    }]);
    doc.activeId = STREAM;
    doc.updatedAt = at;
    if (cur.body && cur.body.head && Number.isFinite(Number(cur.body.head.revision))) doc._saveRevision = cur.body.head.revision;
    doc._saveClient = 'upgrade-floor-seed';

    const w = await st.call(st.API, 'POST', '/api/save', doc);
    if (w.status !== 200 || !w.body || w.body.ok === false) {
      throw new Error('the release refused the station floor save: ' + w.status + ' ' + JSON.stringify(w.body).slice(0, 220));
    }

    const SF = require(path.join(ctx.tree.dir, 'test', 'helpers', 'saved-floor.js'));
    const hint = SF.hintFor(station);
    const r = await st.call(st.API, 'POST', '/api/routing', hint);
    if (r.status !== 200) throw new Error('the release refused POST /api/routing for its own saved floor: ' + r.status + ' ' + JSON.stringify(r.body).slice(0, 200));

    const job = await st.viaDesk('POST', '/api/cron', { name: 'Alpha migration check', prompt: 'Check in. PROBE[MIG_ROUTINE_ALPHA]', schedule: 'every 6h', agentId: 'alpha' });
    if (job.status !== 200 || !job.body || !job.body.job) throw new Error('the release did not save alpha routine: ' + job.status);

    const stored = await savedDoc(st);
    const savedSt = stored && stored.station;
    if (!savedSt || !savedSt.rooms || !Array.isArray(savedSt.props)) throw new Error('the release dropped station geometry on save');
    ctx.state.roomIds = Object.keys(savedSt.rooms).sort();
    ctx.state.propIds = savedSt.props.map(p => p.id).sort();
    ctx.state.beltCount = Object.keys(savedSt.belts || {}).length;
    ctx.state.routineId = job.body.job.id;
    ctx.state.lineId = lineOne.lineId || lineOne.id || 'line-one';
  },

  async observe(st, ctx) {
    const out = [];
    const doc = await savedDoc(st);
    let verdict = { status: 'error' };
    try { verdict = pageSaveVerdict(ctx.tree.dir, doc); } catch (e) { verdict = { status: 'threw: ' + (e && e.message) }; }
    const hasThread = !!(verdict.doc && Array.isArray(verdict.doc.workstreams) && verdict.doc.workstreams.some(w => w.id === STREAM));
    out.push({
      id: 'save-reads-whole',
      says: 'the page save loader reads the migrated save cleanly and keeps the station and chat',
      ok: verdict.status === 'ok' && !!(verdict.doc && verdict.doc.station) && hasThread,
      detail: 'status=' + verdict.status + '; station=' + !!(verdict.doc && verdict.doc.station) + '; thread=' + hasThread
    });

    // Floor geometry preservation
    let geomOk = false, geomDetail = 'no station doc', lineOk = false, lineDetail = 'not compiled';
    if (verdict.doc && verdict.doc.station) {
      try {
        const { model, compiled } = compileFloor(ctx.tree.dir, verdict.doc.station);
        const ser = model.serialize();
        const roomsNow = Object.keys(ser.rooms || {}).sort();
        const propsNow = (ser.props || []).map(p => p.id).sort();
        const beltsNow = Object.keys(ser.belts || {}).length;
        const missingRooms = ctx.state.roomIds.filter(id => !roomsNow.includes(id));
        const missingProps = ctx.state.propIds.filter(id => !propsNow.includes(id));
        geomOk = missingRooms.length === 0 && missingProps.length === 0 && beltsNow >= ctx.state.beltCount;
        geomDetail = roomsNow.length + ' rooms, ' + propsNow.length + ' props, ' + beltsNow + ' belts'
          + (missingRooms.length ? '; missing rooms: ' + missingRooms.join(',') : '')
          + (missingProps.length ? '; missing props: ' + missingProps.join(',') : '');

        const { line: lineOne, agents: stageAgents } = lineStagesOf(compiled, ctx.state.lineId);
        lineOk = !!lineOne && stageAgents.length === 2 && stageAgents[0] === 'alpha' && stageAgents[1] === 'beta';
        lineDetail = lineOne ? (lineOne.lineId || lineOne.id) + ' stages=' + stageAgents.join('->') : 'no compiled line';
      } catch (e) {
        geomDetail = 'threw: ' + (e && e.message);
        lineDetail = geomDetail;
      }
    }
    out.push({ id: 'rooms-and-props-kept', says: 'every room, desk, capability prop, conveyor machine, and belt survives intact', ok: geomOk, detail: geomDetail });
    out.push({ id: 'workflow-line-compiles', says: 'the saved two-stage conveyor line still compiles intact', ok: lineOk, detail: lineDetail });

    // Routing authority acceptance on sidecar
    let routeOk = false, routeDetail = '';
    try {
      const SF = require(path.join(ctx.tree.dir, 'test', 'helpers', 'saved-floor.js'));
      const hint = SF.hintFor(verdict.doc.station);
      const r = await st.call(st.API, 'POST', '/api/routing', hint);
      const got = await st.call(st.API, 'GET', '/api/routing/lines/stats');
      const liveLines = (got.body && Array.isArray(got.body.lines)) ? got.body.lines : [];
      routeOk = r.status === 200 && !!(r.body && r.body.matched === true) && got.status === 200 && liveLines.length >= 1;
      routeDetail = 'POST ' + r.status + ' (matched=' + !!(r.body && r.body.matched) + '), stats ' + got.status + ', lines=' + liveLines.length;
    } catch (e) {
      routeDetail = 'threw: ' + (e && e.message);
    }
    out.push({ id: 'routing-authority-accepts', says: 'the sidecar routing authority accepts the saved floor and serves the compiled line', ok: routeOk, detail: routeDetail });

    // Live headless Chrome resume & window-open check
    const b = await openBrowser(ctx.sb);
    try {
      const epoch = String(doc.agent.createdAt);
      const savedProgress = {v:1, epoch, jobs:11, mode:'all', online:[], fresh:[], seenRuns:[]};
      await b.cdp.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `localStorage.setItem('starnet.systems.v1', ${JSON.stringify(JSON.stringify(savedProgress))})`
      });
      await b.goto(st.B + '/');
      const landed = await b.waitFor(`(() => { const a = ${ACTIVE}; return a === 'screen-game' || a === 'screen-connect' || a === 'screen-splash' || a === 'screen-lineage'; })()`, 90000);
      const screen = await b.eval(ACTIVE).catch(() => '?');
      const liveState = screen === 'screen-game' ? await b.eval(`(() => {
        try {
          const stDoc = (typeof Save !== 'undefined' && Save.load) ? Save.load() : null;
          const stRooms = stDoc && stDoc.station && stDoc.station.rooms ? Object.keys(stDoc.station.rooms).length : 0;
          const stProps = stDoc && stDoc.station && Array.isArray(stDoc.station.props) ? stDoc.station.props.length : 0;
          const opened = [];
          if (typeof StationUI !== 'undefined' && StationUI.openTerm) {
            for (const k of ['settings', 'workflows', 'connectors']) {
              try { StationUI.openTerm(k); opened.push(k); } catch (e) { return { ok: false, err: k + ': ' + e.message, stRooms, stProps }; }
            }
            try { if (StationUI.closeTerm) StationUI.closeTerm(); } catch (_) {}
          }
          return { ok: true, stRooms, stProps, opened };
        } catch (e) { return { ok: false, err: e.message }; }
      })()`).catch(e => ({ ok: false, err: e && e.message })) : { ok: false, err: 'screen=' + screen };

      const owner = screen === 'screen-game' ? await b.eval(`(() => {
        const progress = JSON.parse(localStorage.getItem('starnet.systems.v1'));
        return {jobs:progress.jobs, epoch:progress.epoch, chat:Workstreams.active().id,
          goals:DossierStore.serialize().dims.goals.map(g=>g.text), interview:Onboarding.isRunning()};
      })()`).catch(() => null) : null;
      out.push({
        id: 'station-owner-with-crew-chat',
        says: 'an open crew chat preserves the Overseer profile, completed setup and dock progress',
        ok: !!owner && owner.chat === STREAM && !owner.interview && owner.epoch === epoch && owner.jobs === 11 &&
          owner.goals.includes('Coordinate the station') && !owner.goals.includes('Inspect the line'),
        detail: JSON.stringify(owner)
      });
      await b.shot(path.join(ctx.evidence, ctx.phase + '-' + ctx.tree.ref + '.png'));
      out.push({
        id: 'browser-resumes-floor-clean',
        says: 'the live browser boots straight into the migrated station floor and opens core windows with zero uncaught errors',
        ok: landed && screen === 'screen-game' && !!(liveState && liveState.ok) && liveState.stRooms >= ctx.state.roomIds.length && liveState.stProps >= ctx.state.propIds.length && b.exceptions.length === 0,
        detail: 'screen=' + screen + ', rooms=' + (liveState && liveState.stRooms) + ', props=' + (liveState && liveState.stProps)
          + ', opened=' + ((liveState && liveState.opened) || []).join('/') + ', exceptions=' + b.exceptions.length
          + (b.exceptions.length ? ' (' + ctx.cut(b.exceptions[0], 140) + ')' : '')
          + (liveState && liveState.err ? ' (' + liveState.err + ')' : '')
      });
    } finally {
      await b.close();
    }

    // Live direct agent turn (/talk bypasses armed INBOX) & scheduled routine after upgrade
    const chatRes = await watchedRun(st, { agentId: 'agent', key: 'MIG_CHAT_ALPHA', model: 'test/model', text: '/talk Confirm station status.', body: { streamId: STREAM } });
    const chatReqs = requestsFor(ctx.llm, 'MIG_CHAT_ALPHA');
    const routineRes = await runNow(st, ctx.state.routineId);
    const routineReqs = requestsFor(ctx.llm, 'MIG_ROUTINE_ALPHA');
    const chatErr = (chatRes.events || []).find(e => e && e.name === 'agent.run.error');
    out.push({
      id: 'crew-and-routine-run',
      says: 'migrated crew agents still answer turns and saved routines still execute',
      ok: chatRes.status === 200 && chatReqs.length >= 1 && routineRes.status === 200 && routineReqs.length >= 1,
      detail: 'chat=' + chatRes.status + ' (' + chatReqs.length + ' call' + (chatErr ? '; err=' + String(chatErr.payload && chatErr.payload.message).slice(0, 80) : '') + '), routine=' + routineRes.status + ' (' + routineReqs.length + ' call)'
    });

    return out;
  }
};
