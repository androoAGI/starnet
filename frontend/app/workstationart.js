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
    return { ...p, y: p.y - RISE / T, namePlate: nameBox(p, T) };
  }
  // One rectangle for the lamp, editor captions, hover and the painted name.
  function nameBox(p, T) {
    const span = p.w || 1;
    const cx = (p.x + span / 2) * T, cy = p.y * T + 1 - RISE;
    const width = Math.max(12, span * T - 1) * PLATE_SCALE, h = 11 * PLATE_SCALE;
    return { cx, cy, left: cx - width / 2, top: cy - h / 2, width, h, rise: RISE };
  }
  // Use the same name layout, wrapping, and roster fallback as ordinary
  // bays. Scale the plate around its raised centre.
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
    if (!ports.has(list)) ports.set(list, new Set(list.filter(p => p.t === 'bay').map(p => p.id)));
    return ports.get(list).has(dock.propId) ? RISE : 0;
  }
  function above(geo, aid, T, x, top) {
    // A walking agent keeps its own tag. At the console, lift it clear of
    // the CRT, raised name and status light as one unit.
    const p = geo?.props?.find(q => q.t === 'bay' && q.agentId === aid &&
      Math.abs(x - (q.x + (q.w || 1) / 2) * T) < (q.w || 1) / 2 * T &&
      top >= q.y * T - RISE && top <= (q.y + Math.max(2, q.h || 1)) * T);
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

  // Saved lines can ship through *any* edge, or turn immediately. Swing
  // from the feed to the real belt point instead of projecting an east lane.
  // The world-size crate stays the same size on a compact workstation.
  function swing(from, prog, beltX, beltY, west, scale) {
    const offset = (west ? -.5 : .5) / scale;
    const carry = ease((prog - .28) / .35);
    const x = mix(25.5 + 5 * ease(prog / .26), beltX + offset, carry);
    const y = mix(1, beltY, carry) - 2.6 * Math.sin(carry * Math.PI);
    const closed = ease((prog - .19) / .09) * (1 - ease((prog - .595) / .075));
    const pose = glide(from, { x, y, gap: (6.45 - 1.08 * closed) / scale }, ease(prog / .28));
    return { pose, x: x - offset, y };
  }

  // Keep pace with the belt while withdrawing vertically. Swinging home
  // or closing the jaws before clearing the lid would clip the package.
  function withdraw(a, b, t) {
    const raised = ease(t / .32), settle = ease((t - .32) / .68);
    const clear = Math.min(-3.8, a.y - 4);
    return {
      x: mix(a.x, b.x, t),
      y: mix(a.y, clear, raised) + (b.y - clear) * settle,
      gap: mix(Math.max(a.gap, 6.45), b.gap, settle)
    };
  }

  // The saved bay is still the only prop. Fit the existing monitor and its
  // casting together inside that footprint, including compact 1x1 saves.
  function consoleFit(p) {
    if (p.deskId) return { x: p.x, y: p.y, scale: 1 };
    const scale = Math.min(1, p.w / 2, p.h / 2);
    return { x: p.x + p.w / 2 - scale, y: p.y + p.h - 2 * scale, scale };
  }
  function draw(ctx, sprites, p, work, live, T) {
    const rig = live?.rig || frame(ctx, T);
    const fit = rig.mount(p, live?.stationStatus);
    // Ask for the native footprint. The remaster deliberately falls back to
    // classic art if given a custom size. Its transparent side margins frame
    // the two-tile console, so centre it at native scale before fitting minis.
    const wide = typeof PropRemaster !== 'undefined' && PropRemaster.enabled?.('desk', 's');
    const width = wide ? 3 : 2, scale = fit.scale;
    ctx.save();
    try {
      ctx.translate((fit.x + (1 - width / 2) * scale) * T, (fit.y + scale) * T);
      ctx.scale(scale, scale);
      sprites.draw({ t: 'desk', id: p.id, agentId: p.agentId, x: 0, y: 0, w: width, h: 1 }, work, live);
    } finally { ctx.restore(); }
    if (!live?.rig) rig.parked();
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
      try {
        ctx.translate(p.ox, p.oy);
        ctx.scale(p.sx, p.sy);
        draw(ctx, arg);
      } finally { ctx.restore(); }
    }
    function mount(p, status) {
      if (!p.w || !p.h) p = { ...p, w: p.w || 1, h: p.h || 1 };
      const tile = plan?.dockChains?.[p.id]?.tile;
      const exit = tile && { x: tile.x + (origin?.tx || 0), y: tile.y + (origin?.ty || 0) };
      const west = exit && exit.x < p.x + p.w / 2;
      const fit = consoleFit(p), sy = fit.scale * T / 12;
      const port = {
        ...p, west, exit, sy, sx: west ? -sy : sy, rest: p.deskId ? Arm.rest : Arm.folded,
        ox: (fit.x + (west ? 2 * fit.scale : 0)) * T, oy: fit.y * T
      };
      paint(port, Arm.surround, signal[status?.state] || '#83b7c4');
      seen?.add(p.id);
      idle.set(p.id, { port, aim: status?.state === 'working' ? ready : port.rest });
      return fit;
    }
    function lift(bx, cx, py) {
      const data = bx.payload;
      if (!data || data.ghost || (data.box !== 'product' && data.box !== 'data')) return;
      const handoff = data.kind === 'chain';
      const p = idle.get(handoff ? data.fromDockId : data.outbound && data.dockId)?.port;
      if (!p || p.agentId !== (handoff ? data.fromAgentId : data.agentId) || bx.prog >= .68) return;
      if (p.exit && (bx.x !== p.exit.x || bx.y !== p.exit.y)) return;
      const side = (bx.x === p.x - 1 || bx.x === p.x + p.w) && bx.y >= p.y && bx.y < p.y + p.h;
      const end = (bx.y === p.y - 1 || bx.y === p.y + p.h) && bx.x >= p.x && bx.x < p.x + p.w;
      const straight = bx.dir === (p.west ? 'W' : 'E') && bx.x === (p.west ? p.x - 1 : p.x + p.w) && bx.y === p.y;
      if (p.deskId ? !straight : !(side || end)) return;
      idle.delete(p.id);
      const prev = motors?.get(p.id);
      const from = prev && prev.box === bx.id ? prev.from : prev?.pose || p.rest;
      const move = straight && p.sy === 1 ? transfer : swing;
      const { pose, x, y } = move(from, bx.prog, (cx - p.ox) / p.sx, (py - p.oy) / p.sy, p.west, p.sy);
      paint(p, Arm.draw, pose);
      motors?.set(p.id, { box: bx.id, from, pose, lastGrip: now });
      return { x: p.ox + p.sx * x, y: p.oy + p.sy * y };
    }
    function parked() {
      let moving = false;
      for (const { port: p, aim } of idle.values()) {
        let m = motors?.get(p.id);
        if (motors && (m || aim !== p.rest)) {
          if (m?.aim !== aim) {
            const from = m?.pose || p.rest;
            m = { from, pose: from, aim, start: m?.lastGrip ?? now, release: m?.lastGrip != null };
            motors.set(p.id, m);
          }
          const t = (now - m.start) / (aim === ready ? 680 : 480);
          if (t < 1) { m.pose = m.release ? withdraw(m.from, aim, t) : glide(m.from, aim, ease(t)); moving = true; }
          else if (aim === p.rest) { motors.delete(p.id); m = null; }
          else m.pose = aim;
        }
        paint(p, Arm.draw, m?.pose || p.rest);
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
  return { draw, frame, label, drawNames, nameBox, rise, above, preview, thumbnail, transfer, RISE };
});
