/* PieceFacing — which way a station piece faces, and what stands beside it (moved out of stationbuilder.js, 12-11,
   when the couch rule would have grown that file past its size ratchet). Pure: no DOM, no clock, no globals.
   Directions are r: 0 south, 1 west, 2 north, 3 east. S is PropSprites (its CATALOG and spec), passed in by the caller.
   Used by stationbuilder.js (place with toward, roomIssues, the catalog and room detail it shows the lead). */
'use strict';
const PieceFacing = (() => {
  // which way a piece at p faces toward target q
  function facingToward(p, q) {
    const pw = p.w || 1, ph = p.h || 1, qw = q.w || 1, qh = q.h || 1;
    const dx = (q.x + qw / 2) - (p.x + pw / 2), dy = (q.y + qh / 2) - (p.y + ph / 2);
    // beside a side (a chair along a long table): face straight into that side, never along the table
    const overX = p.x < q.x + qw && q.x < p.x + pw, overY = p.y < q.y + qh && q.y < p.y + ph;
    if (overX && !overY) return dy > 0 ? 0 : 2;
    if (overY && !overX) return dx > 0 ? 3 : 1;
    return Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 3 : 1) : (dy > 0 ? 0 : 2);
  }
  // a piece drawn facing one way that ships as a LEFT (‹) and a RIGHT (›) entry (recliner / recliner_r, telescope, camera
  // rig, bench press …): 1 when it faces west, 3 east, else null; and its twin
  function sideFacing(S, t) {
    const c = S && S.CATALOG ? S.CATALOG.find(p => p.id === t) : null, l = c ? String(c.label || '') : '';
    return !c || !twinOf(S, t) ? null : /‹/.test(l) ? 1 : /›/.test(l) ? 3 : null;
  }
  function twinOf(S, t) { const tw = /_r$/.test(t) ? t.slice(0, -2) : t + '_r'; return S && S.spec && S.spec(tw) ? tw : null; }
  // a piece that cannot turn and is NOT drawn facing south: the couch is painted from behind
  // (art/station-remaster/projection-correction/couch-angle.prompt.txt), so it faces north (Andrew 12-10)
  const DRAWN_FACING = { couch: 2 };
  // which way a placed piece faces: its r, for a twin its side (flipped by m), for an unturned drawn-one-way piece its drawn way
  function facingOf(S, p) { const side = sideFacing(S, p.t); return side != null ? (p.m ? 4 - side : side) : DRAWN_FACING[p.t] != null && !((p.r | 0) & 3) ? DRAWN_FACING[p.t] : (p.r | 0) & 3; }
  // q stands right beside p along a side (not only a corner touching): the table a chair is pulled up to
  function besideSide(p, q) {
    const pw = p.w || 1, ph = p.h || 1, qw = q.w || 1, qh = q.h || 1;
    const overX = p.x < q.x + qw && q.x < p.x + pw, overY = p.y < q.y + qh && q.y < p.y + ph;
    return (overX && (p.y + ph === q.y || q.y + qh === p.y)) || (overY && (p.x + pw === q.x || q.x + qw === p.x));
  }
  return { facingToward, sideFacing, twinOf, DRAWN_FACING, facingOf, besideSide };
})();
if (typeof module !== 'undefined') module.exports = PieceFacing;
