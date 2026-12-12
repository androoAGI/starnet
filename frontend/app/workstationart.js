/* The workstation surround is painted behind the real monitor. The hoist
   shares a box's draw pass, so it cannot produce cargo or advance a belt. */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.WorkstationArt = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const RISE = 10;
  const ink = '#0a1019', steel = '#778795', edge = '#ccd6d7', iron = '#344454';
  const gold = '#ffa724', brass = '#ad5419', sun = '#ffdd83';
  const signal = { working: '#74ffda', waiting: '#ffc25a', paused: '#ffc25a', failed: '#ff8261', unfinished: '#ff8261' };

  function label(p, T) {
    return p.deskId ? Object.assign({}, p, { y: p.y - RISE / T }) : p;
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

  function surround(r, state) {
    // Recessed belt sockets, steel outriggers and two supports for the sign.
    r(0, 2, 24, 11, ink);
    for (const side of [0, 1]) {
      const post = side ? 18 : 3;
      r(post, -5, 3, 10, ink); r(post + 1, -4, 1, 7, steel);
      const x = side ? 22 : -4;
      r(x, -1, 6, 21, ink); r(x + 1, 20, 5, 2, ink);
      r(x + 1, 0, 4, 19, iron); r(x + 1, 0, 4, 1, edge);
      r(x + 1, 1, 4, 2, steel); r(x + 1, 4, 4, 6, ink);
      r(x + 1, 5, 4, 1, signal[state] || '#83b7c4');
      r(x + 1, 8, 4, 1, steel);
      const shell = side ? 23 : -5;
      r(shell, 10, 6, 10, ink); r(shell + 1, 9, 5, 12, ink);
      r(shell + 1, 10, 4, 9, iron); r(shell + 1, 10, 4, 1, edge);
      r(shell + 1, 11, 4, 2, steel); r(shell + 1, 13, 4, 5, ink);
      for (let i = 0; i < 4; i++) r(shell + 1 + i, 15 - (i % 3), 1, 2, gold);
      r(shell + 1, 18, 4, 1, steel); r(shell + 2, 20, 3, 1, iron);
    }
  }

  function joint(r, x, y) {
    // Cut corners, a recessed axle, then a glint on the upper rim.
    r(x - 3, y - 2, 7, 5, ink); r(x - 2, y - 3, 5, 7, ink);
    r(x - 2, y - 2, 5, 5, iron); r(x - 2, y - 1, 5, 2, steel);
    r(x - 1, y - 2, 3, 1, edge); r(x - 2, y - 1, 1, 1, edge);
    r(x - 1, y - 1, 3, 3, ink); r(x, y, 1, 1, sun);
  }

  function link(r, x, y, u, v, fore) {
    // Paint the piston separately on the inside of the elbow. Step along
    // the long axis, with each cross section lit from the top left.
    const n = Math.max(Math.abs(u - x), Math.abs(v - y), 1);
    const along = (i, offset, size, color) => {
      const a = Math.round(x + (u - x) * i / n), b = Math.round(y + (v - y) * i / n);
      if (fore) r(a, b + offset, 2, size, color);
      else r(a + offset, b, size, 2, color);
    };
    for (let i = 0; i <= n; i++) along(i, -3, fore ? 7 : 9, ink);
    for (let i = 0; i <= n; i++) {
      if (!fore) along(i, 4, 1, i < n / 2 ? steel : edge);
      along(i, -2, 5, brass);
      along(i, -2, 3, gold);
      along(i, -2, 1, sun);
      if (i === 4 || i === 5) along(i, -2, 5, iron);
    }
  }

  function arm(r, x, y, gap) {
    // A pivot on the rear rail, a swinging boom and a vertical slide.
    const ex = Math.max(28, x - 9), ey = -18 + Math.round((ex - 28) / 2);
    const wrist = Math.max(ex + 4, x), slide = Math.min(y - 9, -10);
    r(20, 5, 10, 3, ink); r(21, 5, 8, 1, steel); r(21, 7, 8, 1, brass);
    link(r, 25, 3, ex, ey, false);
    link(r, ex, ey, wrist, slide, true);
    joint(r, 25, 3); joint(r, ex, ey);
    // The wrist slides inwards under the boom to collect the package.
    r(x - 2, slide - 1, wrist - x + 5, y - slide - 3, ink);
    r(x - 1, slide, wrist - x + 3, 2, steel);
    r(x - 1, slide, 1, y - slide - 4, edge);
    r(wrist - 2, slide - 2, 5, 4, ink);
    r(wrist - 1, slide - 1, 3, 2, steel); r(wrist - 1, slide - 1, 2, 1, edge);
    r(x - gap, y - 6, gap * 2 + 1, 3, ink);
    r(x - gap, y - 6, gap * 2 + 1, 1, steel); r(x - 1, y - 5, 3, 1, gold);
    for (const sign of [-1, 1]) {
      const a = x + sign * gap;
      r(a - 1, y - 5, 3, 6, ink); r(a, y - 5, 1, 4, edge);
      r(a - (sign > 0 ? 1 : 0), y - 1, 2, 1, gold);
    }
  }

  const rest = { x: 41, y: -3, gap: 4 };
  function ease(t) {
    t = Math.max(0, Math.min(1, t));
    return t * t * (3 - 2 * t);
  }
  const mix = (a, b, t) => Math.round(a + (b - a) * t);

  // Both editors and the live room use the same idle silhouette. Build
  // coordinates are station tiles, while the routing plan uses local tiles.
  function frame(ctx, T, plan, origin) {
    const idle = new Map();
    const r = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };
    function paint(p, draw, ...args) {
      ctx.save();
      ctx.translate((p.x + (p.west ? p.w : 0)) * T, p.y * T);
      ctx.scale((p.west ? -T : T) / 12, T / 12);
      draw(r, ...args);
      ctx.restore();
    }
    function mount(p, status) {
      if (!p.deskId) return;
      const tile = plan?.dockChains?.[p.id]?.tile;
      if (tile && tile.x + (origin?.tx || 0) === p.x - 1 && tile.y + (origin?.ty || 0) === p.y)
        p = { ...p, west: true };
      paint(p, surround, status && status.state);
      idle.set(p.id, p);
    }
    function lift(bx, cx, py) {
      const data = bx.payload;
      if (!data || data.ghost || (data.box !== 'product' && data.box !== 'data')) return;
      const handoff = data.kind === 'chain';
      const p = idle.get(handoff ? data.fromDockId : data.outbound && data.dockId);
      if (!p || p.agentId !== (handoff ? data.fromAgentId : data.agentId) ||
          bx.dir !== (p.west ? 'W' : 'E') || bx.x !== (p.west ? p.x - 1 : p.x + p.w) ||
          bx.y !== p.y || bx.prog >= 0.82) return;
      idle.delete(p.id);
      // Follow the existing crate, including a stalled belt. After touchdown
      // the box rides unmodified while the fingers spread and retract.
      const reach = ease(bx.prog / 0.16), t = ease((bx.prog - 0.16) / 0.38);
      const back = ease((bx.prog - 0.54) / 0.28);
      const ox = (p.west ? p.x + p.w : p.x) * T, sign = p.west ? -1 : 1;
      const x = mix(ox + sign * 25, cx, t);
      const y = mix(p.y * T + 1, py, t) - Math.round(3 * Math.sin(t * Math.PI));
      const closed = reach - back;
      const gap = mix(rest.gap, 6, Math.min(1, closed * 3)) - (bx.prog > 0.12 && bx.prog < 0.53 ? 1 : 0);
      paint(p, arm, mix(rest.x, (x - ox) * sign, closed), mix(rest.y, y - p.y * T, closed), gap);
      return { x, y };
    }
    function parked() {
      for (const p of idle.values()) paint(p, arm, rest.x, rest.y, rest.gap);
    }
    return { mount, lift, parked };
  }
  function preview(ctx, x, y, tile) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(tile / 12, tile / 12);
    arm((a, b, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(a, b, w, h); }, rest.x, rest.y, rest.gap);
    ctx.restore();
  }
  function thumbnail(ctx, sprites, type) {
    const rig = frame(ctx, 12);
    rig.mount({ id: 'preview', deskId: type, x: 0, y: 0, w: 2 });
    sprites.draw({ t: type, x: 0, y: 1, w: 2, h: 1 }, true);
    rig.parked();
  }
  return { frame, label, rise, above, preview, thumbnail, RISE };
});
