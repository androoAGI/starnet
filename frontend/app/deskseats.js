/* DeskSeats — where an agent sits at a TURNED desk, and what of the desk stands in front of it.

   THE CHAIR A TURNED DESK ALREADY HOLDS. The remastered desk/desk2 side and back views paint their chair INTO the desk
   art (embeddedSeat), inside the desk's own footprint, so a sitter placed on the tile beside the desk floated a tile off
   it in mid-air (Andrew, 12-09). Each SEATS entry is the sitter's body anchor (the px/py the body draws from) in the
   desk's own pixels (x across, y down from its top-left tile corner), the way it faces, and the side it walks up from.
   Measured off the art and the workstation sit pose, which draws 7 px up from its anchor with its seat (butt) 12.5 px
   and its back 4.25 px from the anchor: so the body's back rests on the painted chair back's front edge and its seat on
   the cushion top. fy also sits past the desk's own sort line ((y + h) * T), so the body draws after the desk; the desk
   part in front of the sitter (FRONT) is redrawn over it.
   desk2's turned art paints NO chair, and its side views put the keyboard and screen on the side OPPOSITE the turn's
   name (turned west, it works from the east). So those sitters sit where the art works, on a chair the world draws for
   them: cdx/cdy place that chair's tile corner from the body anchor so its cushion top meets the seat and its back
   meets the body's back. Turned north, the sitter is behind the console and only the head shows over its back panel.
   ⛔ The plain desk has NO north view (Andrew 12-09: "remove this"): its back view painted the chair on the same side as
   the monitors' backs. PropSprites registers no desk:n, so R cycles S -> W -> E and a saved north desk draws its front.

   Used by world.js (deskSeat, the seat chair and front redraw in the prop draw loop) and propsprites.js
   (drawSeatFront). Reads IndustrialTextures / PropSprites / PropRemaster when called, never at load. */
const DeskSeats = (() => {
  'use strict';
  const SEATS = {
    'desk:1': { fx: 4.75, fy: 38.25, face: 'east', side: 'west' },
    'desk:3': { fx: 6.25, fy: 38.25, face: 'west', side: 'east' },
    'desk2:1': { fx: 15, fy: 37.5, face: 'west', side: 'east', chair: true, cdx: -3, cdy: -15.75 },
    'desk2:3': { fx: -4, fy: 37.5, face: 'east', side: 'west', chair: true, cdx: -9, cdy: -15.75 },
    'desk2:2': { fx: 18, fy: 8, face: 'south', side: 'north' },
  };
  // [x, y, w, h] of a turned desk's art that stands in front of its sitter, in the desk's own pixels; measured off the
  // art: the desk body past the chair, from just under the sitter's hands down, so the knees and shins go under the
  // desktop while the hands stay on it
  const FRONT = {
    'desk:1': [2.75, 22.5, 13, 15],    // turned west: the desk the sitter faces east into
    'desk:3': [-4.75, 22.5, 13, 15],   // turned east: the same, mirrored
    'desk2:1': [-3, 21, 17.5, 16],     // desk2 side views: the desk over the knees
    'desk2:3': [-3.5, 21, 17.5, 16],
  };
  const isDesk = (t) => t === 'desk' || t === 'desk2';

  function entry(t, r) { return SEATS[t + ':' + r] || null; }

  // is this desk drawn in its own turned art? (a remastered desk/desk2 that has art for its rotation)
  function turns(prop) {
    const r = (prop.r | 0) & 3;
    const remaster = typeof IndustrialTextures !== 'undefined' && IndustrialTextures.isRemaster && IndustrialTextures.isRemaster();
    return !!(remaster && isDesk(prop.t) && typeof PropSprites !== 'undefined'
      && PropSprites.facings && PropSprites.facings(prop.t).includes(r));
  }

  // the seat of a turned desk at rotation r, in world tiles (T = tile px), or null when its art holds no seat entry
  function seat(prop, r, T) {
    const e = entry(prop.t, r);
    if (!e) return null;
    const w = (prop.w || 1) * T, flip = !!prop.m && (e.side === 'west' || e.side === 'east');
    const fx = flip ? w - e.fx : e.fx;
    const swap = { east: 'west', west: 'east' };
    // world.js seatFoot() reads (cx + 0.5) * T and cy * T + T - 1, so store the body anchor in those terms
    const out = { cx: prop.x + fx / T - 0.5, cy: prop.y + (e.fy - T + 1) / T,
      face: flip ? swap[e.face] : e.face, side: flip ? swap[e.side] : e.side };
    if (e.chair) {   // the drawn chair's tile corner, from the body anchor (a mirror flips it about its centre)
      const ax = prop.x * T + fx, ay = prop.y * T + e.fy, dx = flip ? -e.cdx - T : e.cdx;
      out.chx = (ax + dx) / T; out.chy = (ay + e.cdy) / T;
    }
    return out;
  }

  // does the world draw this assigned desk's chair? Unturned desks always; turned art only when it paints none
  function chairDrawn(p) {
    const r = (p.r | 0) & 3, e = r && turns(p) ? entry(p.t, r) : null;
    if (e) return !!e.chair;
    const embedded = typeof PropRemaster !== 'undefined' && PropRemaster.viewGeometry(p.t, ['s', 'w', 'n', 'e'][r])?.spec.embeddedSeat;
    return !embedded;
  }

  // A TURNED DESK is a sandwich like the couch: its chair, the sitter, then the part of the desk in FRONT of the sitter
  // (the cabinet a side-on sitter's knees go under) redrawn over it. (x, y) is the desk's top-left pixel corner; a
  // mirrored desk mirrors the rect. Returns false when f is not a remastered turned desk (the caller draws on).
  function drawFront(ctx, f, x, y, tile, redraw) {
    if (!isDesk(f.t) || !f.r || typeof PropRemaster === 'undefined' || !PropRemaster.enabled(f.t)) return false;
    const front = FRONT[f.t + ':' + ((f.r | 0) & 3)];
    if (!front) return true;
    const w = (f.w || 1) * tile, fx = f.m ? w - front[0] - front[2] : front[0];
    ctx.save(); ctx.beginPath(); ctx.rect(x + fx, y + front[1], front[2], front[3]); ctx.clip();
    try { redraw(f, false); } finally { ctx.restore(); }
    return true;
  }

  // Built once when World rebuilds its path blockers. A saved chair remains
  // its own piece. A standalone console supplies the very same Pod Chair
  // while assigned, with no extra object written to the user's station.
  const duty = new Map(), operators = new Map(), reserved = new Set();
  function indexDuty(g, blocked, T) {
    duty.clear(); operators.clear(); reserved.clear();
    if (!g?.props) return;
    for (const {p,chair,virtual,tx,ty,face} of PropAnchor.dutyLayout(g,blocked)) {
      if (virtual) {
        blocked.add(chair.x+','+chair.y);
        if (typeof PropRemaster !== 'undefined') PropRemaster.ensure?.('podchair','e');
      }
      else reserved.add(chair.id);
      // Roll chair and operator in together so the hands reach the keys.
      // Keep the original furniture position when the operator stands up.
      const sv = SeatViews.entry(chair), sign = face === 'west' ? -1 : 1;
      const pull = sign * 3.75, rise = 1;
      const pod = { chair, pulled:{...chair,x:chair.x+pull/T,y:chair.y-rise/T},
        px:(chair.x+.5)*T + (sv?.dx ?? sign*2) + pull,
        py:(chair.y+1)*T - 1 - rise + (sv?.dy || 0), lift:sv?.lift || 2, sort:(chair.y+1)*T + .5 };
      const s = { tx, ty, face, pod };
      duty.set(p.id,s);
      operators.set(p.agentId,s);
    }
  }
  function dutySeat(p) { return duty.get(p.id) || null; }
  function operator(b) { return operators.get(b.agentId || b.id); }
  function reservedPod(id) { return reserved.has(id); }

  return { indexDuty, dutySeat, operator, reservedPod, entry, turns, seat, chairDrawn, drawFront };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = DeskSeats;
