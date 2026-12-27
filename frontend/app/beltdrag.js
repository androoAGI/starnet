/* beltdrag.js — WHAT A DRAGGED BELT IS AIMED AT (2026-12-21, Andrew: "if the machines arent perfectly placed parallel to
   eachother they will seem to not connect properly … it needs to know to properly connect it").

   The BELT tool's drag used to lay one straight run along its longer axis, tile for tile, whatever stood at its ends: with two
   machines out of line it stopped short of the second one (170 of 240 positions measured) and the floor said NOT FED under a belt
   the Commander had just drawn to it. A drag now says WHERE FROM and WHERE TO; the connect planner (worldmodel planBelt) lays it.
   This module only answers those two questions, off the floor as it stands. Pure: it reads the station and writes nothing.

     press on / beside a machine      → the belt starts at that machine (beside it: on that very tile, `via`)
     press on the middle of a belt    → a branch of it
     press on bare floor / loose belt → a run drawn from that tile
     let go on / beside a machine     → into that machine
   Beside = the one-tile ring round it, corners too: the tiles a belt can touch it from. */
'use strict';
const BeltDrag = (() => {
  const MACHINE = { intake: 1, bay: 1, outbox: 1, filter: 1, splitter: 1, merger: 1, joiner: 1, loop: 1 };
  const isMachine = p => !!(p && MACHINE[p.t]);

  /* the machine standing on tile x,y — else the nearest one the tile touches (an edge before a corner). `end`: the tile is where
     the belt arrives; the machine that can never take that end of a belt (an INBOX at the arrival, an OUTBOX at the start) comes
     last, so a tile between two machines means the one that works. `not` = a machine that is already the other end. */
  function machineAt(station, x, y, o) {
    const not = o && o.not, last = o && o.end ? 'intake' : 'outbox';
    const id = station.propAt(x, y), on = id && station.propById(id);
    if (on) return isMachine(on) && on.id !== not ? on : null;
    let best = null, score = Infinity;
    for (const p of station.props()) {
      if (!isMachine(p) || p.id === not) continue;
      const w = p.w || 1, h = p.h || 1;
      const ox = x < p.x ? p.x - x : Math.max(0, x - (p.x + w - 1)), oy = y < p.y ? p.y - y : Math.max(0, y - (p.y + h - 1));
      if (ox > 1 || oy > 1) continue;
      const s = ox + oy + (p.t === last ? 10 : 0);
      if (s < score) { best = p; score = s; }
    }
    return best;
  }
  // the belt over tile x,y as { link, i, end } — end: 'from' on its first tile, 'to' on its last, null between them
  function beltAt(links, x, y) {
    for (const l of links || []) {
      const path = l.path || [], i = path.findIndex(t => t.x === x && t.y === y);
      if (i >= 0) return { link: l, i, end: i === 0 ? 'from' : i === path.length - 1 ? 'to' : null };
    }
    return null;
  }

  // the drag a press of the BELT tool on tile x,y begins (not on a machine: that press also arms the two-click connect)
  function press(station, links, x, y) {
    const from = { x, y }, at = station.beltAt(x, y) ? beltAt(links, x, y) : null;
    if (at && !at.end) return { as: 'handbranch', from };
    if (at) return { as: 'handbelt', propId: at.link[at.end].prop, from };        // a belt's end tile belongs to the machine there
    const near = station.beltAt(x, y) ? null : machineAt(station, x, y);           // (a loose belt is carried on from its own tile)
    return near ? { as: 'handbelt', propId: near.id, from, via: from } : { as: 'beltrun', from };
  }
  // the machine a belt let go on tile x,y runs into, or null (bare floor, or the middle of a belt: a merge)
  function target(station, links, x, y, fromId) {
    const on = station.propAt(x, y);
    if (!on && station.beltAt(x, y)) {
      const at = beltAt(links, x, y);
      if (at) { const id = at.end && at.link[at.end].prop; return id && id !== fromId ? station.propById(id) : null; }
    }
    return machineAt(station, x, y, { not: fromId, end: true });
  }
  /* the pressed tile is where the belt leaves its machine when a route through it exists; else any side will do. Returns the
     preview with the options that made it (`o`), so the release lays exactly the belt that was drawn. */
  function through(ask, o, via) {
    if (via) { const v = Object.assign({}, o, { via }), pv = ask(v); if (pv && pv.ok) return Object.assign({}, pv, { o: v }); }
    return Object.assign({}, ask(o), { o });
  }
  return { machineAt, beltAt, press, target, through };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = BeltDrag;
