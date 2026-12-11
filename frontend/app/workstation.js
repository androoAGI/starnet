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

  // A manually runnable workstation has a real inlet, a single seated
  // operator and an exact exit. Never suppress advice on a broken line.
  function single(plan, geo, intakeId) {
    if (!plan || !geo || !intakeId || !Array.isArray(plan.lines)) return null;
    const l = plan.lines.find(x => x.intakeId === intakeId);
    if (!l || l.intakes?.length !== 1 || l.outboxes?.length !== 1 || l.propIds?.length !== 3) return null;
    const port = geo.props.find(p => p.deskId && l.propIds.includes(p.id));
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

  // Low side couplers sit behind the existing CRT. The desk screen belongs
  // to its occupant. The edge lamps read only this port's observed line work.
  function drawPort(ctx, p, T, status) {
    const state = status && status.state;
    const lamp = state === 'working' ? '#77ebcf' : state === 'waiting' || state === 'paused' ? '#ffc25a'
      : state === 'failed' || state === 'unfinished' ? '#ff8665' : '#738189';
    ctx.save();
    ctx.translate(p.x * T, p.y * T);
    ctx.scale(T / 12, T / 12);
    const rect = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };
    rect(0, 2, 24, 11, '#10171e');
    rect(1, 3, 22, 7, '#3d4b54');
    rect(2, 4, 20, 6, '#24313a');
    for (const x of [0, 20]) {
      rect(x, 3, 4, 8, '#10161d');
      rect(x, 3, 4, 1, '#83929b');
      rect(x, 5, 4, 1, lamp);
      rect(x, 7, 4, 1, lamp);
      rect(x + 1, 10, 2, 2, '#d79643');
    }
    ctx.restore();
  }

  return { available, stamp, single, delivered, portNote, drawPort };
});
