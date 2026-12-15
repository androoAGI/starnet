/* Floor search for a reviewed one-specialist workflow. No writes to the
   live model until placement. Keep positions out of model-facing requests. */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./workstation'));
  else root.RepeatSpace = factory(root.Workstation);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Station) {
  'use strict';
  const width = r => r.x2 - r.x1 + 1;
  const height = r => r.y2 - r.y1 + 1;
  const size = r => width(r) + ' × ' + height(r);
  const key = (x, y) => x + ',' + y;

  // Reserve whole rows, even over the gaps in the belt. Leave three tiles
  // around existing lines for their labels, seats and a walking aisle.
  function clearance(st, doc, id, desk, smallGear = false) {
    const keep = new Set(), pieces = [], belts = [];
    function reserve(x, y, w, h, gap) {
      for (let j = y - gap; j < y + h + gap; j++)
        for (let i = x - gap; i < x + w + gap; i++) keep.add(key(i, j));
    }
    for (const p of doc.props) {
      if ((desk && p.id === desk.id) || st.roomAt(p.x, p.y) !== id) continue;
      const { x, y, w = 1, h = 1 } = p;
      pieces.push({ x, y, w, h });
      if (smallGear) {
        reserve(x, y, w, h, p.t === 'deck_light' ? 0 : 1);
        if (st.capForProp(p.t) === 'computer') reserve(x, y, w, h, 2);
      } else reserve(x, y, w, h, /^(intake|bay|outbox|filter|merger|splitter|joiner|loop)$/.test(p.t) ? 3 : 2);
    }
    for (const k of Object.keys(doc.belts || {})) {
      const [x, y] = k.split(',').map(Number);
      if (st.roomAt(x, y) !== id) continue;
      belts.push({ x, y });
      reserve(x, y, 1, 1, smallGear ? 1 : 3);
    }
    const g = st.projectGeometry();
    for (const [ax, ay, bx, by] of g.doorDefs || []) {
      const a = ax + g.origin.tx, b = ay + g.origin.ty, x = bx + g.origin.tx, y = by + g.origin.ty;
      if (st.roomAt(a, b) === id) reserve(a, b, 1, 1, 2);
      if (st.roomAt(x, y) === id) reserve(x, y, 1, 1, 2);
    }
    return { keep, pieces, belts };
  }

  // An extension must preserve all existing seams. Contact opens doors
  // automatically. A north wall also rises over two rows of empty space.
  function clearEdge(st, room, rect, strip) {
    if (!st.canPlaceRoom([rect], room.kind, room.id).ok) return false;
    const other = (x, y) => { const id = st.roomAt(x, y); return id && id !== room.id; };
    for (let x = strip.x1; x <= strip.x2; x++)
      for (let n = 1; n <= 3; n++) if (other(x, strip.y1 - n) || other(x, strip.y2 + n)) return false;
    for (let y = strip.y1; y <= strip.y2; y++)
      if (other(strip.x1 - 1, y) || other(strip.x2 + 1, y)) return false;
    return true;
  }

  // Score complete footprints once. A placement may extend one exposed
  // edge of a rectangle. Never square off a shaped room or fill a courtyard.
  function candidates(st, room, bp, keep, desk) {
    const groups = new Map();
    for (const old of room.rects) {
      const grow = room.rects.length === 1;
      const dx = grow ? bp.w + 4 : 0, dy = grow ? bp.h + 4 : 0;
      const pad = width(old) >= bp.w + 4 ? 2 : 1;
      for (let y = old.y1 + 2 - dy; y <= old.y2 - bp.h - 1 + dy; y++) {
        next: for (let x = old.x1 + pad - dx; x <= old.x2 - bp.w - pad + 1 + dx; x++) {
          const sides = [
            ['south', y + bp.h + 1 - old.y2], ['north', old.y1 + 2 - y],
            ['east', x + bp.w + pad - 1 - old.x2], ['west', old.x1 + pad - x]
          ].filter(s => s[1] > 0);
          if (sides.length > 1) continue;
          const [side, n] = sides[0] || ['', 0];
          const rows = side === 'north' || side === 'south';
          const cost = n * (rows ? width(old) : height(old));
          // Prefer a dedicated room over a large wing or an ever longer hall.
          if (cost > (bp.w + 4) * (bp.h + 6)) continue;
          for (let j = y; j < y + bp.h; j++) for (let i = x; i < x + bp.w; i++)
            if (keep.has(key(i, j))) continue next;
          const group = side + n;
          if (!groups.has(group)) {
            const after = { ...old }, strip = { ...old };
            if (side === 'south') { after.y2 += n; strip.y1 = old.y2 + 1; strip.y2 = after.y2; }
            if (side === 'north') { after.y1 -= n; strip.y2 = old.y1 - 1; strip.y1 = after.y1; }
            if (side === 'east') { after.x2 += n; strip.x1 = old.x2 + 1; strip.x2 = after.x2; }
            if (side === 'west') { after.x1 -= n; strip.x2 = old.x1 - 1; strip.x1 = after.x1; }
            const growth = side ? { before: old, after, strip, side, n, rows } : null;
            const compact = Math.max(width(after), height(after)) <= 2 * bp.w;
            groups.set(group, !side || (compact && clearEdge(st, room, after, strip)) ? { cost, growth, spots: [] } : null);
          }
          const candidate = groups.get(group);
          if (!candidate) continue;
          const r = side ? candidate.growth.after : old;
          // Keep a usable desk where it is. Otherwise minimize the reviewed move.
          const distance = desk ? Math.abs(x + 5 - desk.x) + Math.abs(y + 1 - desk.y) : 0;
          const score = distance * 100 + Math.abs(2 * x + bp.w - 1 - r.x1 - r.x2) + Math.abs(2 * y + bp.h - 1 - r.y1 - r.y2);
          const spots = candidate.spots;
          if (spots.length < 8 || score < spots[7].score) {
            spots.push({ x, y, score });
            spots.sort((a, b) => a.score - b.score);
            if (spots.length > 8) spots.pop();
          }
        }
      }
    }
    return [...groups.values()].filter(Boolean).sort((a, b) => a.cost - b.cost);
  }

  // Constrain only the planner's private probes to the centered short list.
  // canPlaceBlueprint, the actual stamp, routing checks and apply all still
  // run on the real WorldModel. No global or live station method is replaced.
  function planAt(doc, request, env, spots, desk) {
    const WM = env.WorldModel;
    const allowed = new Set(spots.map(p => key(p.x, p.y)));
    const WorldModel = { ...WM, assembleWorkstation: Station.stamp, create(copy) {
      const probe = WM.create(copy);
      return { ...probe, canPlaceBlueprint(id, x, y) {
        if (!allowed.has(key(x, y))) return { ok: false };
        // The full-size shelf machine overlaps the computer by design.
        // stamp() checks the actual two footprints and links on the probe.
        return desk ? { ok: true } : probe.canPlaceBlueprint(id, x, y);
      } };
    } };
    return env.builder.plan(doc, request, { ...env, WorldModel, workstationDesk: desk && desk.id });
  }

  function plan(st, room, req, env, fixed) {
    const doc = st.serialize(), { builder, WorldModel: WM } = env;
    const fresh = { ...req, where: 'new room' };
    if (!room) return builder.plan(doc, fresh, env);
    // Builder requests address rooms by normalized name. An ambiguous
    // destination is a choice to clarify, never permission to build elsewhere.
    const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (st.rooms().filter(r => r.kind !== 'corridor' && norm(r.name) === norm(room.name)).length !== 1)
      return { ok: false, error: 'Give this room a unique name or choose another room.' };
    const bp = builder.resolveLine(WM, req.line);
    const desk = bp.id === 'front_desk' && Station.available(st, req.steps[0].agent, room.id);
    const { keep, pieces, belts } = clearance(st, doc, room.id, desk);
    const request = { ...req, where: room.name };
    const tried = new Map();
    for (const { growth, spots } of candidates(st, room, bp, keep, desk)) {
      let floor = doc;
      if (growth) {
        const attempts = tried.get(growth.side) || 0;
        if (attempts >= 2) continue;
        tried.set(growth.side, attempts + 1);
        const r = growth.after;
        const edit = builder.planEdit(doc, { refit: [{ op: 'resize', room: room.id, x: r.x1, y: r.y1, w: width(r), h: height(r) }] }, env);
        if (!edit.ok || edit.plan.notes.length) continue;
        const probe = WM.create(st.serialize());
        if (!builder.apply(probe, edit.plan, env).ok) continue;
        floor = probe.serialize();
        growth.plan = edit.plan;
      }
      // The builder checks routes and connected machines. If the nearest
      // spot fails those checks, try nearby positions before adding floor.
      const best = spots.filter(p => p.score === spots[0].score);
      let result = planAt(floor, request, env, best, desk);
      if (!result.ok && best.length < spots.length) result = planAt(floor, request, env, spots.slice(best.length), desk);
      if (!result.ok) continue;
      if (desk) {
        const spec = result.plan.spec;
        if (spec.deskId !== desk.id || spec.roomId !== room.id) continue;
        const x = spec.ox + 5, y = spec.oy + 1;
        result.plan.preview.workstation = { x, y, t: desk.t, fromX: desk.x, fromY: desk.y, moved: x !== desk.x || y !== desk.y };
      }
      result.plan.growth = growth;
      result.plan.preview.context = { pieces, belts, strip: growth && growth.strip };
      return result;
    }
    if (fixed) return { ok: false, error: 'No clear aisle fits here. Choose Auto or add a new room.' };
    const beside = builder.plan(doc, { ...fresh, beside: room.name }, env);
    return beside.ok ? beside : builder.plan(doc, fresh, env);
  }

  function place(st, line, env) {
    const first = line.growth ? line.growth.plan : line;
    if (env.builder.sigOf(st.serialize()) !== first.floorSig)
      return { ok: false, error: 'Your station changed. Preview this workflow again.' };
    return st.transact(() => {
      if (line.growth) {
        const resized = env.builder.apply(st, line.growth.plan, env);
        if (!resized.ok) return resized;
      }
      const context = line.spec.deskId ? { ...env, WorldModel: { ...env.WorldModel, assembleWorkstation: Station.stamp } } : env;
      const built = env.builder.apply(st, line, context);
      if (built.ok && (!built.ready || !built.lineKey || !built.roomIds[0] || (!line.spec.room && built.roomIds[0] !== line.spec.roomId)))
        return { ok: false, error: 'The workflow no longer fits here. Preview again.' };
      return built;
    }, 'WORKFLOW');
  }
  // A dish is shared by the desk room. Keep its footprint off chairs, belts
  // and both sides of doors. No floor edits are made while finding a spot.
  function webSpot(st, agentId, dockId) {
    const id = st.agentRoomId(agentId, dockId), room = id && st.roomById(id);
    if (!room || st.bayObjects(agentId, dockId).includes('dish')) return null;
    const { keep } = clearance(st, st.doc(), id, null, true);
    const layout=typeof WorkstationLayout!=='undefined'?WorkstationLayout:require('./workstationlayout');
    const model=typeof WorldModel!=='undefined'?WorldModel:require('./worldmodel');
    for (const r of room.rects) {
      for (let y = r.y1; y < r.y2; y++) {
        for (let x = r.x1; x < r.x2; x++) {
          if (keep.has(key(x, y)) || keep.has(key(x + 1, y)) || keep.has(key(x, y + 1)) || keep.has(key(x + 1, y + 1))) continue;
          const dish={ t: 'comms_dish', x, y, w: 2, h: 2, block: true };
          if (st.canPlaceProp(dish.t,x,y,dish.w,dish.h).ok && layout.allowsProp(st,dish,model)) return dish;
        }
      }
    }
    return null;
  }
  return { plan, place, size, webSpot, available: Station.available };
});
