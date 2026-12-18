/* STARNET — propanchor.js : where an agent STANDS or SITS to use a prop.

   The gen prop model (worldmodel.js) stores props as pure rectangles; a blocking
   prop's whole footprint is unwalkable, so an agent can never path ONTO a couch/
   arcade/TV — only to an adjacent floor tile. This module derives that approach
   tile + the facing dir, porting v7's standNearFurn (agents.js): prefer the front
   (south) edge, then the other sides; the first walkable, non-blocked tile wins.

   PURE: depends on nothing but a `geo` exposing walkable(lx,ly,extra). No DOM, no
   time, no RNG — so it is unit-tested headlessly (test/propanchor.test.js). Both
   the live world (world.js, global PropAnchor) and Node tests (require) use it. */
'use strict';

const PropAnchor = (() => {

  /* facing dir from an approach tile INTO the prop — perpendicular to the edge the
     tile sits on (so a sitter at the front of a wide couch faces straight at it, not
     diagonally toward its far end). Tiles only ever come from sideTiles (edge-adjacent). */
  function facingToward(tx, ty, prop) {
    const x = prop.x, y = prop.y, w = prop.w || 1, h = prop.h || 1;
    if (ty >= y + h) return 'north';   // approaching from the south → face north into the prop
    if (ty < y) return 'south';        // from the north
    if (tx >= x + w) return 'west';    // from the east
    if (tx < x) return 'east';         // from the west
    return 'north';
  }

  /* the row/column of tiles immediately outside one edge of the footprint */
  function sideTiles(prop, side) {
    const x = prop.x, y = prop.y, w = prop.w || 1, h = prop.h || 1, out = [];
    if (side === 'south') for (let i = 0; i < w; i++) out.push({ tx: x + i, ty: y + h });
    else if (side === 'north') for (let i = 0; i < w; i++) out.push({ tx: x + i, ty: y - 1 });
    else if (side === 'east') for (let j = 0; j < h; j++) out.push({ tx: x + w, ty: y + j });
    else if (side === 'west') for (let j = 0; j < h; j++) out.push({ tx: x - 1, ty: y + j });
    return out;
  }

  const ORDER = ['south', 'north', 'east', 'west'];   // front, back, then the two flanks — in the UNTURNED frame

  /* ---- orientation: which way is this prop's FRONT? ----
     A prop carries `r` = quarter turns CLOCKWISE (worldmodel; 0 = the shipped south-facing art).
     Turning the prop turns the side an agent is meant to walk up to, so the approach order has to
     turn with it — otherwise an armchair aimed west would still be approached from the south and
     its user would stand at its flank. That is what makes rotation gameplay-real rather than a paint
     job. `m` (mirror) is deliberately ignored: a flip swaps handedness, never facing.
     One CW turn maps a side's outward normal (x,y) -> (-y,x): south(0,1)->west, west->north, etc. */
  const CW = { south: 'west', west: 'north', north: 'east', east: 'south' };
  function turnSide(side, r) {
    let s = side;
    for (let i = (r | 0) & 3; i > 0; i--) s = CW[s] || s;
    return s;
  }
  const frontOf = prop => {
    const face=turnSide('south',prop&&prop.r);
    return prop&&prop.m ? (face==='west'?'east':face==='east'?'west':face) : face;
  };

  // The suffix describes the bank the console belongs to. The operator looks
  // outwards from the aisle, at the keyboard in the last row of the art.
  const isDuty = p => p.t === 'duty_console_w' || p.t === 'duty_console_e';
  function dutyChair(p) {
    if (!isDuty(p)) return null;
    const right = (p.t === 'duty_console_w') !== !!p.m;
    return { t:'podchair', x:right ? p.x + p.w : p.x - 1, y:p.y + p.h - 1, w:1, h:1, r:right ? 1 : 3 };
  }
  function fitsDutyChair(c, q) {
    return !!(q && q.t === c.t && q.x === c.x && q.y === c.y && frontOf(q) === frontOf(c));
  }
  // The chair itself is solid. Walk up beside it and draw the operator on
  // the cushion. A tile across a wall must never serve as the approach.
  function dutyApproaches(g, p, c, open) {
    const room = g.zoneGrid[g.idx(p.x,p.y)];
    const same = (x,y) => room != null && g.zoneGrid[g.idx(x,y)] === room;
    if (!same(c.x,c.y)) return [];
    return [[0,1],[0,-1],[frontOf(c) === 'west' ? 1 : -1,0]]
      .map(([dx,dy]) => ({tx:c.x+dx,ty:c.y+dy}))
      .filter(({tx,ty}) => same(tx,ty) && open(tx,ty) && g.canStep(c.x,c.y,tx,ty));
  }

  // Simulate the same floor when validating an assignment and when loading
  // saved workstations. Reserve all chair tiles before selecting approaches.
  function dutyLayout(g, extra, proposal) {
    const consoles = g.props.filter(p => isDuty(p) &&
      (p.id === proposal?.id || (p.agentId && p.agentId !== proposal?.agentId)));
    if (!consoles.length) return [];
    const pods = new Map(), slots = new Set(), pending = [], seats = [];
    for (const p of g.props) if (p.t === 'podchair') pods.set(g.idx(p.x,p.y),p);
    const open = (x,y) => g.walkable(x,y,extra) && !slots.has(g.idx(x,y));
    for (const p of consoles) {
      const c = dutyChair(p), i = g.idx(c.x,c.y), pod = pods.get(i);
      if (pod ? !fitsDutyChair(c,pod) : !open(c.x,c.y)) continue;
      if (slots.has(i) || g.zoneGrid[i] !== g.zoneGrid[g.idx(p.x,p.y)]) continue;
      slots.add(i);
      pending.push({p,chair:pod || c,virtual:!pod});
    }
    for (const item of pending) {
      const {p,chair} = item;
      const approach = dutyApproaches(g,p,chair,open)[0];
      if (approach) seats.push({...item,...approach,face:frontOf(chair)});
    }
    return seats;
  }
  function canStaffDuty(g, id, agentId) {
    const seats = dutyLayout(g,null,{id,agentId});
    if (!seats.some(s => s.p.id === id)) return false;
    // A new chair must not steal another operator's only seat or exit.
    return dutyLayout(g).every(old => old.p.agentId === agentId || seats.some(s => s.p.id === old.p.id));
  }

  /* CENTRE-OUT ordering of one edge's tiles. deriveAnchor used to take sideTiles' first walkable tile,
     which is always the WEST-most one — so on a 2-wide workstation the chair (and the body sitting in
     it) parked at the desk's far-left corner while the monitor and keyboard sit right of centre. An
     agent should approach the MIDDLE of a desk/couch/bar and fan outward only if the middle is blocked.
     Ties on an even-width prop break toward the higher index, so the pick sits just right of the centre
     line; world.js then nudges the render onto the true centre for even widths. */
  function centreOut(tiles) {
    const mid = (tiles.length - 1) / 2;
    return tiles
      .map((t, i) => ({ t: t, i: i }))
      .sort((a, b) => (Math.abs(a.i - mid) - Math.abs(b.i - mid)) || (b.i - a.i))
      .map(o => o.t);
  }

  /* deriveAnchor(prop, geo, opts) -> {tx,ty,face,sit} | null
       prop : { x, y, w, h, r? } in the geo's LOCAL tile frame (a geo.props entry)
       geo  : { walkable(lx,ly,extra) }
       opts : { approach:'south'|'north'|'east'|'west'|'auto'|'front', sit:bool, extra:Set }
     Returns the first walkable tile adjacent to the footprint (preferred side first),
     or null when the prop is walled in with no reachable approach tile.
     A named compass side is an ABSOLUTE world direction and is NOT turned; only the prop's own
     notion of "front" turns, and the fallback chain turns with it, so "then try the back, then the
     flanks" keeps meaning the same thing relative to the furniture. With r absent/0 every result
     here is identical to the pre-rotation behaviour. */
  function deriveAnchor(prop, geo, opts) {
    opts = opts || {};
    const extra = opts.extra || null, sit = !!opts.sit;
    const req = opts.approach || 'south';
    const approach = (req === 'front') ? frontOf(prop) : req;
    const turned = (prop && prop.r) ? ORDER.map(s => turnSide(s, prop.r)) : ORDER;
    const sides = approach === 'auto'
      ? turned.slice()
      : [approach].concat(turned.filter(s => s !== approach));
    for (const side of sides) {
      for (const t of centreOut(sideTiles(prop, side))) {
        if (geo.walkable(t.tx, t.ty, extra)) {
          return { tx: t.tx, ty: t.ty, face: facingToward(t.tx, t.ty, prop), sit };
        }
      }
    }
    return null;
  }

  // Crew seeding only. The hand builder is free to place or move a desk explicitly.
  // Keep the middle of a room, the first three steps off each threshold and the
  // approach to every existing workstation open. All coordinates here are local.
  function fleetDesk(g, spawn, workstations, canPlace) {
    const zone = (x,y) => g.zoneGrid[g.idx(x,y)];
    const saved = new Set(), load = new Map();
    const reserve = (x,y) => saved.add(g.idx(x,y));
    for (const [x,y,u,v] of g.doorDefs) {
      for (let i=0; i<3; ++i) {
        reserve(x+i*(x-u), y+i*(y-v));
        reserve(u+i*(u-x), v+i*(v-y));
      }
    }
    for (const p of g.props) {
      if (!workstations[p.t]) continue;
      const id = zone(p.x,p.y);
      if (p.agentId) load.set(id, (load.get(id)||0)+1);
      const c = dutyChair(p);
      if (c) {
        reserve(c.x,c.y);
        for (const t of dutyApproaches(g,p,c,(x,y)=>g.walkable(x,y))) reserve(t.tx,t.ty);
        continue;
      }
      // The turned double desk has a keyboard opposite its paint direction.
      let side = 'south';
      if (p.t === 'desk' && p.r !== 2) side = frontOf(p);
      if (p.t === 'desk2') side = frontOf({r:p.r, m:!p.m});
      for (const tile of sideTiles(p,side)) reserve(tile.tx,tile.ty);
    }

    const centre = z => [Math.ceil((z.x1+z.x2)/2), Math.ceil((z.y1+z.y2)/2)];
    const [cx,cy] = centre(g.zones[spawn]);
    let start, distance = Infinity;
    for (let y=g.zones[spawn].y1; y<=g.zones[spawn].y2; y++) {
      for (let x=g.zones[spawn].x1; x<=g.zones[spawn].x2; x++) {
        const d = Math.abs(cx-x)+Math.abs(cy-y);
        if (d < distance && zone(x,y)===spawn && g.walkable(x,y)) {
          distance=d; start=[x,y];
        }
      }
    }
    if (!start) return null;
    reserve(...start);
    const rooms = g.ROOM_IDS.slice().sort((a,b)=>(load.get(a)||0)-(load.get(b)||0));
    // Preserve the first bank beside the commander, then balance by occupied seats.
    if ((load.get(spawn)||0)<8) rooms.unshift(...rooms.splice(rooms.indexOf(spawn),1));
    for (const id of rooms) {
      const z = g.zones[id], [mx,my] = centre(z);
      const {tx,ty} = g.origin;
      const vacant = (x,y) => zone(x,y)===id && !saved.has(g.idx(x,y)) && g.walkable(x,y);
      // Work from the edges inward. Prefer the original desk position on a new deck.
      const candidates = [];
      for (let y=z.y1+1; y<z.y2; ++y) for (let x=z.x1; x<z.x2; ++x) {
        if (y===my || x===mx || x+1===mx) continue;
        if (!vacant(x,y) || !vacant(x+1,y) || !vacant(x,y+1) || !vacant(x+1,y+1)) continue;
        const first = id===spawn && x===mx-1 && y===z.y1+1;
        const rank = first ? -1 : (y-z.y1)*2 + Math.min(x-z.x1,z.x2-x-1);
        candidates.push({x,y,rank});
      }
      candidates.sort((a,b)=>a.rank-b.rank);
      for (const {x,y} of candidates) {
        if (!canPlace(x+tx,y+ty)) continue;
        const block = new Set([x+','+y,(x+1)+','+y]);
        const reachable = (a,b) => g.path(x+1,y+1,a,b,block);
        if (!reachable(x,y+1) || !reachable(...start)) continue;
        // A route cut by this footprint must cross one of its six neighbours.
        // Check the boundary, not every pair of destinations in the station.
        const rim = [[x-1,y],[x+2,y],[x,y-1],[x+1,y-1]];
        if (rim.some(([a,b])=>g.walkable(a,b) && !reachable(a,b) && g.path(...start,a,b))) continue;
        return {x:x+tx, y:y+ty};
      }
    }
    return null;
  }

  return { isDuty, dutyLayout, canStaffDuty, dutyChair, fitsDutyChair, dutyApproaches, fleetDesk, deriveAnchor, facingToward, sideTiles, centreOut, frontOf, turnSide };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = PropAnchor;
