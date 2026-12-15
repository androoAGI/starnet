/* The workstation surround is painted behind the real monitor. The hoist
   shares a box's draw pass, so it cannot produce cargo or advance a belt. */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./workstationarm'));
  else root.WorkstationArt = factory(root.WorkstationArm);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Arm) {
  'use strict';

  const RISE = 7, PLATE_SCALE = .76;
  const signal = { working: '#74ffda', waiting: '#ffc25a', paused: '#ffc25a', failed: '#ff8261', unfinished: '#ff8261' };

  function label(p, T) {
    return p.deskId ? Object.assign({}, p, { y: p.y - RISE / T, namePlate: nameBox(p, T) }) : p;
  }
  // One rectangle for the lamp, editor captions, hover and the painted name.
  function nameBox(p, T) {
    const cx = (p.x + p.w / 2) * T, cy = p.y * T + 1 - RISE;
    const width = (p.w * T - 1) * PLATE_SCALE, h = 11 * PLATE_SCALE;
    return { cx, cy, left: cx - width / 2, top: cy - h / 2, width, h, rise: RISE };
  }
  // Use the same name layout, wrapping, and roster fallback as ordinary
  // bays. Scale only the paired plate around its raised centre.
  function drawNames(ctx, sprites, labels, zoom, dpr) {
    if (!labels.some(p => p.namePlate)) return sprites.drawBayNames(labels, zoom, dpr);
    for (const p of labels) {
      if (!p.namePlate) { sprites.drawBayNames([p], zoom, dpr); continue; }
      const { cx, cy } = p.namePlate;
      ctx.save();
      try {
        ctx.translate(cx, cy);
        ctx.scale(PLATE_SCALE, PLATE_SCALE);
        ctx.translate(-cx, -cy);
        sprites.drawBayNames([p], zoom, dpr);
      } finally { ctx.restore(); }
    }
  }
  // Projected prop lists are replaced on a layout edit. Avoid a scan
  // per lamp, caption and hover test on large stations.
  const ports = new WeakMap();
  function rise(geo, dock) {
    const list = geo?.props;
    if (!list) return 0;
    if (!ports.has(list)) ports.set(list, new Set(list.filter(p => p.deskId).map(p => p.id)));
    return ports.get(list).has(dock.propId) ? RISE : 0;
  }
  function above(geo, aid, T, x, top) {
    // A walking agent keeps its own tag. At the console, lift it clear of
    // the CRT, raised name and status light as one unit.
    const p = geo?.props?.find(q => q.deskId && q.agentId === aid &&
      Math.abs(x - (q.x + 1) * T) < T && top >= q.y * T - RISE && top <= (q.y + 2) * T);
    return p ? p.y * T - RISE - 10 : top;
  }

  const ready = Arm.ready;
  const motion = new WeakMap();
  const innerStop = 24.9;   // display edge + finger thickness and running clearance
  const mix = (a, b, t) => a + (b - a) * t;
  function ease(t) {
    t = Math.max(0, Math.min(1, t));
    return t * t * (3 - 2 * t);
  }
  function glide(a, b, t) {
    return {
      x: mix(a.x, b.x, t),
      y: mix(a.y, b.y, t) - 1.8 * Math.sin(t * Math.PI),
      gap: mix(a.gap, b.gap, t)
    };
  }

  // Cargo motion follows simulation distance, never a second dispatch
  // timer. The wrist alone may keep moving after the fingers have let go.
  function transfer(from, prog, beltX, beltY, west = false) {
    // A nine-unit box is drawn half a unit east of its belt coordinate.
    // Approach the end of the feed, never the inside of the display.
    const offset = west ? -.5 : .5;
    const approach = ease(prog / .28);
    const feed = ease(prog / .26);
    const carry = ease((prog - .28) / .35);
    // Wait for the belt coordinate to catch up to the pickup point.
    // Otherwise interpolation pulls the package back into the machine.
    const pickup = 30.5;
    const wrist = mix(pickup, Math.max(pickup, beltX + offset), carry);
    const x = mix(25.5, wrist, feed) - offset;
    const y = mix(mix(2.5, 1, feed), beltY, carry) - 2.6 * Math.sin(carry * Math.PI);
    const pose = glide(from, { x: wrist, y, gap: 6.45 }, approach);
    const closed = ease((prog - .19) / .09) * (1 - ease((prog - .595) / .075));
    pose.gap = Math.min(pose.gap - 1.08 * closed, pose.x - innerStop);
    return { pose, x, y };
  }

  // Keep pace with the belt while withdrawing vertically. Swinging home
  // or closing the jaws before clearing the lid would clip the package.
  function withdraw(a, b, t) {
    const raised = ease(t / .32), settle = ease((t - .32) / .68);
    const x = mix(a.x, b.x, t);
    return {
      x,
      y: mix(a.y, -3.8, raised) + (b.y + 3.8) * settle,
      gap: Math.min(mix(Math.max(a.gap, 6.45), b.gap, settle), x - innerStop)
    };
  }

  function frame(ctx, T, plan, origin, conveyor, now) {
    // Only the live floor has a motor. A still, thumbnail or editor pass
    // cannot advance it. Reduced motion discards any outstanding return.
    let motors;
    if (conveyor && Number.isFinite(now)) {
      motors = motion.get(conveyor);
      if (!motors) motion.set(conveyor, motors = new Map());
    } else if (conveyor) motion.delete(conveyor);
    const idle = new Map();
    const seen = motors?.size ? new Set() : null;
    function paint(p, draw, arg) {
      ctx.save();
      ctx.translate((p.x + (p.west ? p.w : 0)) * T, p.y * T);
      ctx.scale((p.west ? -T : T) / 12, T / 12);
      draw(ctx, arg);
      ctx.restore();
    }
    function mount(p, status) {
      if (!p.deskId) return;
      const tile = plan?.dockChains?.[p.id]?.tile;
      if (tile && tile.x + (origin?.tx || 0) === p.x - 1 && tile.y + (origin?.ty || 0) === p.y)
        p = { ...p, west: true };
      paint(p, Arm.surround, signal[status?.state] || '#83b7c4');
      seen?.add(p.id);
      idle.set(p.id, { port: p, aim: status?.state === 'working' ? ready : Arm.rest });
    }
    function lift(bx, cx, py) {
      const data = bx.payload;
      if (!data || data.ghost || (data.box !== 'product' && data.box !== 'data')) return;
      const handoff = data.kind === 'chain';
      const p = idle.get(handoff ? data.fromDockId : data.outbound && data.dockId)?.port;
      if (!p || p.agentId !== (handoff ? data.fromAgentId : data.agentId) ||
          bx.dir !== (p.west ? 'W' : 'E') || bx.x !== (p.west ? p.x - 1 : p.x + p.w) ||
          bx.y !== p.y || bx.prog >= .68) return;
      idle.delete(p.id);
      const prev = motors?.get(p.id);
      const from = prev && prev.box === bx.id ? prev.from : prev?.pose || Arm.rest;
      const ox = (p.west ? p.x + p.w : p.x) * T, sign = p.west ? -1 : 1;
      const { pose, x, y } = transfer(from, bx.prog, (cx - ox) * sign, py - p.y * T, p.west);
      paint(p, Arm.draw, pose);
      motors?.set(p.id, { box: bx.id, from, pose, lastGrip: now });
      return { x: ox + sign * x, y: p.y * T + y };
    }
    function parked() {
      let moving = false;
      for (const { port: p, aim } of idle.values()) {
        let m = motors?.get(p.id);
        if (motors && (m || aim !== Arm.rest)) {
          if (m?.aim !== aim) {
            const from = m?.pose || Arm.rest;
            m = { from, pose: from, aim, start: m?.lastGrip ?? now, release: m?.lastGrip != null };
            motors.set(p.id, m);
          }
          const t = (now - m.start) / (aim === ready ? 680 : 480);
          if (t < 1) { m.pose = m.release ? withdraw(m.from, aim, t) : glide(m.from, aim, ease(t)); moving = true; }
          else if (aim === Arm.rest) { motors.delete(p.id); m = null; }
          else m.pose = aim;
        }
        paint(p, Arm.draw, m?.pose || Arm.rest);
      }
      if (seen) for (const id of motors.keys()) if (!seen.has(id)) motors.delete(id);
      return moving;
    }
    return { mount, lift, parked };
  }
  function preview(ctx, x, y, tile) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(tile / 12, tile / 12);
    Arm.draw(ctx, Arm.rest);
    ctx.restore();
  }
  function thumbnail(ctx, sprites, type) {
    const rig = frame(ctx, 12);
    rig.mount({ id: 'preview', deskId: type, x: 0, y: 0, w: 2 });
    sprites.draw({ t: type, x: 0, y: 1, w: 2, h: 1 }, true);
    rig.parked();
  }
  return { frame, label, drawNames, nameBox, rise, above, preview, thumbnail, transfer, RISE };
});
