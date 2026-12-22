/* A workstation keeps its personal computer and its real conveyor port.
   Only the builder may join them. A nearby legacy bay is never a pairing. */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.Workstation = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function available(st, agentId, roomId) {
    if (!agentId || !roomId) return null;
    const own = st.props().filter(p => p.agentId === agentId);
    // Existing lines keep their intake, identity and dispatch precedence.
    if (own.some(p => p.t === 'bay')) return null;
    const computers = own.filter(p => st.capForProp(p.t) === 'computer');
    const d = computers.length === 1 && computers[0];
    return d && /^(desk|desk2)$/.test(d.t) && !d.r && d.w === 2 && d.h === 1 &&
      st.roomAt(d.x, d.y) === roomId ? d : null;
  }

  // Run by StationBuilder both on a private probe and in its live transaction.
  // Reuse the shelf template's role, ends and order. The belt passes behind
  // the monitor, leaving the row south of the keyboard free for the chair.
  function stamp(st, spec, bp) {
    const { ox, oy, deskId, roomId } = spec;
    const desk = st.propById(deskId);
    if (!desk || available(st, desk.agentId, roomId) !== desk || bp.id !== 'front_desk' ||
        (spec.steps || []).some(s => s.agentId !== desk.agentId))
      return { ok: false, msg: 'The selected desk is no longer available.' };
    const mid = bp.props.find(p => p.t === 'bay');
    const move = st.moveProp(desk.id, ox + mid.x - desk.x, oy + 1 - desk.y);
    if (!move.ok) return move;
    const ids = [];
    for (const part of bp.props) {
      const port = part === mid;
      const a = st.addProp({ t: part.t, x: ox + part.x, y: oy, w: part.w, h: port ? 1 : part.h,
        deskId: port ? deskId : null });
      if (!a.ok) return a;
      ids.push(a.id);
      if (port) {
        const role = st.setPropRole(a.id, part.role);
        if (!role.ok) return role;
      }
    }
    for (let i = 1; i < ids.length; i++) {
      const linked = st.connectBelt(ids[i - 1], ids[i]);
      if (!linked.ok) return linked;
    }
    return { ok: true, ids };
  }

  // A manually runnable workstation has a real inlet, a single assigned
  // operator and an exact exit. Never suppress advice on a broken line.
  function single(plan, geo, intakeId) {
    if (!plan || !geo || !intakeId || !Array.isArray(plan.lines)) return null;
    const l = plan.lines.find(x => x.intakeId === intakeId);
    if (!l || l.intakes?.length !== 1 || l.outboxes?.length !== 1 || l.propIds?.length !== 3) return null;
    const port = geo.props.find(p => p.t === 'bay' && p.agentId && l.propIds.includes(p.id));
    const chain = port && plan.dockChains && plan.dockChains[port.id];
    return chain && chain.outbox && !chain.deadEnd && plan.reachDock?.[port.id] ? port : null;
  }

  // The executor releases line-output only after delivery. A text-only result
  // travels as a data packet. Product crates and shipment totals keep their
  // existing verified tool/deliverable rule. Never replay old results on load.
  const receipts = new WeakSet();
  function delivered(p, plan, geo, watch, seen) {
    if (!p || p.box !== 'line-output' || !p.entryRunId || !p.workitemId || !p.lineId || !p.outboxId ||
        !plan || !watch || seen.has(p.entryRunId)) return null;
    const run = watch.run(p.entryRunId);
    if (!run || !run.ended || run.ended.failed || run.ended.outcome !== 'succeeded' || run.steptest ||
        run.agentId !== p.agentId || run.lineId !== p.lineId || !run.dockId || (p.dockId && p.dockId !== run.dockId)) return null;
    const l = (plan.lines || []).find(x => x.lineId === p.lineId && x.outboxes?.includes(p.outboxId));
    const port = l && single(plan, geo, l.intakeId);
    if (!port || port.id !== run.dockId || port.agentId !== run.agentId) return null;
    if (seen.size >= 400) seen.delete(seen.values().next().value);
    seen.add(run.runId);
    receipts.add(run);
    return { outbound: true, box: 'data', runId: run.runId, workitemId: p.workitemId,
      agentId: run.agentId, dockId: run.dockId, lineId: run.lineId };
  }

  // Shipped counts file and tool work. A returned text result has its own
  // terminal receipt and never increments that counter. Forget it with the run.
  function portNote(watch, id, state, now) {
    const queued = watch.queueAt(id, now).queued;
    if (queued) return { text: queued + ' QUEUED', color: '#ffcd74' };
    if (state !== 'idle') return null;
    const last = watch.lastOutcome(id);
    if (!last || !receipts.has(watch.run(last.runId)) || now - last.at > 5200) return null;
    return { text: 'TEXT DELIVERED', color: '#85dcd0' };
  }

  // Editing the floor does not delete an automation. Old schedules may
  // fall back to the agent's first dock, so surface a real affected job
  // before a destructive change and require the same gesture again.
  function schedules(ids, cron) {
    const jobs = cron?.jobs || (typeof World !== 'undefined' && World.startFacts?.()?.cron?.jobs);
    if (!Array.isArray(jobs)) return [];
    return jobs.filter(j => j.dockId && ids.includes(j.dockId) && j.state !== 'completed');
  }
  let pending;
  function reassignment(changes, source, cron, now = Date.now()) {
    const jobs = schedules(changes.map(c => c.id), cron);
    if (!jobs.length) { pending = null; return ''; }
    const key = JSON.stringify([source, changes, jobs.map(j => [j.id, j.agentId, j.dockId])]);
    if (pending?.key === key && now >= pending.at && now - pending.at < 8000) { pending = null; return ''; }
    pending = {key, at: now};
    return (jobs.length === 1 ? 'One schedule may start elsewhere.' : jobs.length + ' schedules may start elsewhere.') +
      ' ' + (source === 'strip' ? 'Save again' : 'Repeat the change') + ' to confirm.';
  }

  // Older unpowered bays are inert until their owner explicitly activates
  // one. A personal desk always takes precedence over a bay preference.
  // may = what the caller knows can run once the computer is on. Without it the note says so in general.
  function homeChoice(st,p,may='Enabled schedules may run.') {
    if (!st?.homeWorkstation || !p?.agentId || p.t !== 'bay' || p.deskId) return null;
    const home = st.homeWorkstation(p.agentId);
    if (home && home.t !== 'bay') return null;
    if (home?.id === p.id) return {here:true,note:'Home for chats and individual work.'};
    const powered = p.onboard || st.bayObjects(p.agentId,p.id).includes('computer');
    return powered ? {label:'Use as home',note:'Chats and individual work will use this workstation.'} :
      {label:'Turn on & use as home',note:('This turns on the computer. '+may).trim()};
  }

  // A run owns its exact station from start to end. Multiple live runs can
  // light separate screens. The single operator stays with the oldest one.
  function operators() {
    const live = new Map();
    function begin(p) {
      if (!p?.runId || !p.agentId || !p.dockId || p.internal || p.trigger === 'directive' ||
          p.state === 'queued' || live.has(p.runId)) return;
      live.set(p.runId, { agentId: p.agentId, dockId: p.dockId });
    }
    function end(aid, rid) {
      if (rid) { if (live.get(rid)?.agentId === aid) live.delete(rid); }
      else for (const [id, r] of live) if (r.agentId === aid) live.delete(id);
    }
    function prune(keep) {
      for (const [id, r] of live) if (!keep(r.agentId, id)) live.delete(id);
    }
    function at(aid, dock) {
      for (const r of live.values()) if (r.agentId === aid && (!dock || dock === r.dockId)) return r.dockId;
      return null;
    }
    // Bodies are replaceable on focus switches and floor rebuilds. Never
    // persist a second avatar or a seat assignment in the saved station.
    function sync(b, aid) {
      const dock = at(aid);
      if ((b.conveyorDockId || null) === dock && !!b.taskViaConveyor === !!dock) return;
      b.taskViaConveyor = !!dock;
      b.conveyorDockId = dock;
      b.target = b.pathPts = b.operatorPost = null;
      b.workRetryAt = b.postRetryAt = 0;
      b.sitting = false;
      // The lead's idle transition consumes its work goal to clear the
      // working pose. Only interrupt the goal when another post takes over.
      if (dock && (b.goal === 'operate' || b.goal === 'work')) b.goal = null;
    }
    return {begin, end, prune, at, sync, busy: () => live.size > 0};
  }

  return { available, stamp, single, delivered, portNote, operators, schedules, reassignment, homeChoice };
});
