/* SeatViews — how an agent sits in each painted seat VIEW, measured off the art the game draws today.

   WHY THIS EXISTS (Andrew 12-10: "is there ANYTHING visually inconsistent?"). The seat rules were scattered and some
   predate the painted art. Facing comes from each view's art note, never from how the art looks at a glance: the
   painted COUCH is a BACK view (art/station-remaster/projection-correction/couch-angle.prompt.txt: it faces north,
   toward a TV north of it), so its sitter faces north and its near back is redrawn over the body (a 12-10 attempt to
   seat it facing the camera put the agent backwards on the couch). The painted booth and crew bench are FRONT views,
   so a sitter faces the camera on the seat cushion (the old rule buried them behind the cushions; the booth hid the
   body completely). A turned chair seen from behind (its north view) drew the sitter over its own backrest. Each entry here is one view of one seat:
     face  the way the sitter looks (omit: world.js keeps its own rule, e.g. a chair turned to face its table)
     dx    px from the seat tile's centre toward where the cushion is
     dy    px added to the body's foot line (the sort line stays the seat's own)
     lift  px the body is drawn above its foot line, so the hips land on the cushion top
     band  [y, h]: rows of the seat's OWN art (from its top tile edge, px) redrawn over the sitter: the cushion front
           over a front-view sitter's shins, a back view's backrest over the sitter's back
   Keyed 'id:r' (r = rotation 0..3); a mirrored prop flips face east/west and dx. The seat itself always sorts just
   BEHIND its sitter when it has an entry. Only painted views are listed: the hand-drawn fallback keeps its old rule.

   Used by world.js (planCouchSit / planSeat / the prop draw order) and propsprites.js (drawSeatFront). Reads
   PropRemaster when called, never at load. */
const SeatViews = (() => {
  'use strict';
  const V = {
    'couch:0': { face: 'north', lift: 4, band: [1, 13] },   // a BACK view (art/station-remaster/projection-correction/couch-angle.prompt.txt): the sitter faces north, its near back redrawn over the body
    'booth:0': { face: 'south', dy: 4, lift: 1, band: [8.5, 5] },
    // the booth's side views (r1 west, r3 east): each sitter drops 3 px onto its cushion instead of perching on the far end
    'booth:1': { face: 'west', dx: -2, dy: 3, lift: 2 },
    'booth:3': { face: 'east', dx: 2, dy: 3, lift: 2 },
    'industrial_bench:0': { face: 'south', dy: 3, lift: 1, band: [8, 6] },
    // single chairs: the south views' seat front over the shins; the north (back) views' backrest over the sitter's
    // back, so only the head shows above it; the side views sit the body over the cushion, not the frame
    'dinerchair:0': { lift: 2, band: [4.5, 4] },
    'podchair:0': { lift: 2, band: [4, 5] },
    'chair:2': { lift: 6, band: [-7, 15] },
    'dinerchair:2': { lift: 5, band: [-5, 12] },
    'podchair:2': { lift: 6, band: [-6, 19] },
    'podchair:1': { dx: -2, lift: 2 },
    'podchair:3': { dx: 2, lift: 2 },
    // the profile recliners (world.js SIDE_SEAT): routed here so a MIRRORED recliner redraws its own mirrored arm
    'recliner:0': { face: 'west', dx: -2, lift: 2, band: [3, 12] },
    'recliner_r:0': { face: 'east', dx: 2, lift: 2, band: [3, 12] },
  };
  const DECK = {
    // With the front of a backless bench behind the knees, redrawing
    // another strip across the shins separates the boots from the legs.
    'industrial_bench:0': { face: 'south', dy: 3, lift: 1 },
    'booth:0': { face: 'south', dy: 4, lift: 1 },
    'stool:0': { lift: 6 }
  };
  const VIEW = ['s', 'e', 'n', 'e'];   // a west view is the east art mirrored (PropSprites viewAt)
  function entry(p,slot=2) {
    if (!p) return null;
    const r = (p.r | 0) & 3, key = p.t + ':' + r;
    let e = (typeof DeckSuits !== 'undefined' && DeckSuits.enabled && DECK[key]) || V[key];
    if (!e) return null;
    if (typeof PropRemaster === 'undefined' || !PropRemaster.enabled(p.t, VIEW[r])) return null;
    // The fitted sofa opens onto the coffee table. Its front rail
    // sits behind the calves. Leave the reference back view unchanged.
    if(key==='couch:0' && PropRemaster.frontCouch?.())return {face:'south',dx:(slot-2)*((PropRemaster.viewGeometry(p.t)?.box.width||62)*49.5/190-12),dy:2.5,lift:3};
    if (key==='recliner:0'||key==='recliner_r:0') {
      // A profile chair's perch follows its fitted centre, then mirrors.
      const v=PropRemaster.viewGeometry?.(p.t,'s');
      if(v)e={...e,dx:e.dx+v.box.x+v.box.width/2-v.spec.bounds.x-v.spec.bounds.width/2};
    }
    if (!p.m) return e;
    const face = e.face === 'east' ? 'west' : e.face === 'west' ? 'east' : e.face;
    return Object.assign({}, e, { face, dx: e.dx ? -e.dx : 0 });
  }
  return { entry };
})();
if (typeof module !== 'undefined') module.exports = SeatViews;