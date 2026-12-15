/* STARNET — stationbake.js : the GENERALIZED station bake.

   v7's world.js / render.js bake the gorgeous procedural station art (floors, tilted
   walls, rounded-corner hull arcs, lit pools, hull extrusion, lightmap) — but each was
   wired to a single hardcoded room (world.js) or the fixed v7 MAP (render.js). This module
   lifts that exact bake VOCABULARY to an ARBITRARY set of rooms + corridors, driven purely
   by the geometry object WorldModel.projectGeometry() emits.

   StationBake.bake(geo) -> { baseCv, lightCv, W, H, origin, flickers }
     baseCv  — floors + walls + hull + room lighting (blit first, under entities)
     lightCv — baked darkness with light pools carved out (blit last, over entities)
     flickers — lamp positions for the per-frame shimmer (drawGlows)

   Depends only on the global `U` (util.js: U.hash, U.shade) and the DOM canvas API. */
'use strict';

const StationBake = (() => {
  let projectionPresentation=false;
  try{const query=new URLSearchParams(location.search);projectionPresentation=query.get('textures')!=='classic'&&query.get('propReview')!=='skins'&&query.get('propSet')!=='approved';}catch(_){}
  const nextSurfaces = () => typeof WorldSurface !== 'undefined' &&
    (typeof WorldRenderer === 'undefined' || WorldRenderer.enabled());
  const remastered = () => typeof IndustrialTextures !== 'undefined' && IndustrialTextures &&
    typeof IndustrialTextures.isRemaster === 'function' && IndustrialTextures.isRemaster();
  // Authored wall strips use the same signed physical frame as authored floors.
  // A bounds expansion must not move a panel seam under an existing doorway.
  const wallPhase = axis => remastered() ? ((G && G.origin && G.origin[axis === 'x' ? 'tx' : 'ty']) || 0) * T : 0;
  let wallFixtures = [];
  /* palette + geometry knobs — verbatim from v7 world.js/render.js */
  const pad = 7;
  const NFACE = 9, FACEW = 4;
  // `wallDk` used to live here too — a fourth wall tone that was in fact the SHELL, painted over the
  // hull plate on every exterior edge. It moved to the hull palette as `edge` (2026-08-06); nothing
  // outside a room is a wall tone any more.
  const wallTop = '#4a463a', wallFace = '#2b2820', hullC = '#191712';
  const wallCap = '#7c7258';   // the lit TOP surface of a tall wall — bright on purpose: it survives the ambient bake and defines wall height at any zoom

  /* PER-ROOM WALL PALETTE. The four constants above used to paint every wall in the station one
     colour — a cobalt bridge and a rust foundry had identical brown-grey walls. The interior
     faces are derived per room now, from that room's wall hue (which itself defaults to the
     room's FLOOR hue, so a station is varied the moment it's built). The HULL tones went per-room
     too — first the skirt (2026-08-05), then the exterior edge and corner rim that the wall pass
     was still painting from constants (2026-08-06). Nothing outside a room is global now.

     TONE SEPARATION IS THE WHOLE JOB. A wall face at only -0.15 off the deck's own base reads as
     the SAME surface as the floor — same value, same plate rhythm — so the room looks like one
     continuous field with an arbitrary seam across it rather than a floor with walls around it.
     Walls are vertical, they face away from the ceiling lamps, and they must sit clearly DARKER
     than the deck they enclose. */
  /* ================= HUE-SHIFTED SHADING (world overhaul, 2026-09-03) =================
     Every interior mark in this bake used to step off its base through U.shade, which lerps toward
     white or black: a darker step is the SAME hue with less light, a lighter step the same hue washed
     grey. That is how a spreadsheet shades a cell, and it is why the deck read as one brown field with
     lines on it. A painted surface does not do that — shadow travels COOL (toward blue-violet) and gains
     saturation as it deepens; light travels WARM (toward yellow) and thins. Every pixel-art game you
     would pay $40 for hue-shifts its ramps; it is the single most recognisable mark of the craft.
     So the interior painters (deck materials, wall recipes, side faces, corner crowns) shade through
     this instead. LIGHTNESS IS EXACTLY U.shade's — only the hue rotates toward the pole and the
     saturation nudges — so every tone relationship the bake was tuned on survives; the rotation is
     capped per step (`darkRot`/`lightRot` at |f| = 1) and scales with the step, so a -0.03 plate tone
     barely moves and a -0.62 floor-contact seam goes distinctly cool. A neutral (s < 0.02) picks up the
     pole's tint from nothing, which is what puts blue in a grey deck's shadows.
     THE HULL DOES NOT USE THIS. Its ramp is hand-tuned in `hullPal` and pinned by the hull test, and it
     hangs outside the ambient plate where a cool cast would read as a colour change, not a shadow.
     Cached per (hex, f): the painters call this millions of times across a bake. */
  const HUE = { darkTo: 250, darkRot: 40, darkSat: 0.22, lightTo: 50, lightRot: 30, lightSat: 0.10 };
  const _shadeCache = new Map();
  const _hsl = (r, g, b) => {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
    if (mx === mn) return [0, 0, l];
    const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    let h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h / 6, s, l];
  };
  const _rgb = (h, s, l) => {
    if (s <= 0) { const v = Math.round(l * 255); return [v, v, v]; }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    const f = t => { t = ((t % 1) + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
    return [Math.round(f(h + 1 / 3) * 255), Math.round(f(h) * 255), Math.round(f(h - 1 / 3) * 255)];
  };
  function shade(hex, f) {
    if (!f || typeof hex !== 'string' || hex.length !== 7 || hex[0] !== '#') return U.shade(hex, f);
    const key = hex + '|' + Math.round(f * 1000);
    const hit = _shadeCache.get(key);
    if (hit) return hit;
    const nn = parseInt(hex.slice(1), 16);
    let r = (nn >> 16) & 255, g = (nn >> 8) & 255, b = nn & 255;
    if (f >= 0) { r += (255 - r) * f; g += (255 - g) * f; b += (255 - b) * f; }
    else { r *= (1 + f); g *= (1 + f); b *= (1 + f); }
    let out;
    const hsl = _hsl(r, g, b), l = hsl[2];
    if (l > 0.02 && l < 0.98) {
      const dark = f < 0, amt = Math.min(1, Math.abs(f));
      const to = dark ? HUE.darkTo : HUE.lightTo, cap = amt * (dark ? HUE.darkRot : HUE.lightRot);
      let h = hsl[1] < 0.02 ? to : hsl[0] * 360, s = hsl[1] < 0.02 ? 0 : hsl[1];
      const d = ((to - h + 540) % 360) - 180;                        // signed shortest way round to the pole
      h += Math.max(-cap, Math.min(cap, d));
      s = Math.max(0, Math.min(1, s + (dark ? amt * HUE.darkSat : -amt * HUE.lightSat) * (hsl[1] < 0.02 ? 0.5 : 1)));
      const c = _rgb(((h % 360) + 360) % 360 / 360, s, l);
      out = '#' + ((1 << 24) | (c[0] << 16) | (c[1] << 8) | c[2]).toString(16).slice(1);
    } else {
      out = '#' + ((1 << 24) | (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b)).toString(16).slice(1);
    }
    if (_shadeCache.size > 20000) _shadeCache.clear();
    _shadeCache.set(key, out);
    return out;
  }

  const WALL_TONE = { face: -0.32, top: -0.10, cap: 0.30 };   // cap back at the shipped +0.30 (2026-09-05, Andrew with a 0.10.13 frame: "there is no wall line") — the bright crown IS how a top-down view reads a wall; the exterior's darkness lives in HULL_EXPOSURE, never here
  let wallPalCache = null;
  const finishes = typeof RoomFinish !== 'undefined' ? RoomFinish :
    (typeof require === 'function' ? require('./roomfinish.js') : null);
  function wallPal(z) {
    let p = wallPalCache && wallPalCache.get(z);
    if (p) return p;
    const base = (G && G.wallBaseOf && G.wallBaseOf(z)) || '#3a3b41';
    p = { base, face: shade(base, WALL_TONE.face), top: shade(base, WALL_TONE.top), cap: shade(base, WALL_TONE.cap) };
    if (finishes?.residential(G,z)) p.trim = p.top;
    if (!wallPalCache) wallPalCache = new Map();
    wallPalCache.set(z, p);
    return p;
  }
  // FALLBACK ONLY, like MAT_BY_KIND below: projected geometry always carries wallMatOf, so this
  // default is not what you see in game. WorldModel.wallMatOfRoom is the authority — change both.
  const wallMatOf = z => {
    const m = G && G.wallMatOf ? G.wallMatOf(z) : null;
    return WALL_RECIPES[m] ? m : 'bulkhead';
  };

  /* live-tunable WALL HEIGHT — same contract as LIGHT below: the CRT LAB writes these and
     re-bakes. Height only ever extrudes OUTSIDE the floor footprint (up-screen above north
     edges, down-screen below the hull, sideways past e/w edges), so no walkable tile is ever
     covered and nothing y-sorted against agents changes.
       up     = how far a room's north wall face rises above the floor seam (px)
       corUp  = same for corridors (lower → corridors read as tunnels, rooms as halls). It must
                stay LOWER than `up` — that difference IS the tunnel read — but it may not be 0:
                at 0 the north face falls to the legacy short-wall branch, which paints no lit
                crown at all, so a hallway with an exposed north end had the one surface that
                defines a wall's height simply missing (2026-07-28).
       skirt  = hull extrusion depth below the station silhouette (the south wall seen outside)
       side   = width of the e/w wall-top band beyond the floor edge. PINNED TO `pad`: the hull
                plate, its rounded corners and its riveted rim all stop exactly `pad` out, so a
                wider band is a slab of wall sticking out past the station's own silhouette. It
                did not show while the band was near-black, and it showed the instant the band
                got a lit crown.
       capH   = thickness of the lit cap that crowns a tall wall
       sideCap= width of the LIT TOP SURFACE on the walls that are not extruded (e/w/s and the
                corner arcs). CAPPED AT pad-1 BY CONTRACT: buildLightMap's ambient plate covers
                each footprint plus exactly `pad`, so a crown wider than that hangs OUTSIDE the
                mask and renders at its raw baked tone against the starfield — a blazing line
                down the sides while the north crown sits under 0.77 ambient. */
  const WALL = { up: 30, corUp: 30, skirt: 40, side: 7, capH: 4, sideCap: 5, hullLit: 0.70, hullVoid: 0.34 };   // hullLit/hullVoid = the exterior's exposure at the deck line / at the skirt's foot (2026-09-06, the shell fade — see the EXTERIOR EXPOSURE note)   // corUp 16→30, skirt 32→40 (2026-09-05, Andrew: the south wall read shorter than the north, hallways "way shorter" than rooms — a hallway is the room's construction now, and the skirt matches the north face's visible height)   // up 22→30, corUp 12→16 (2026-09-03, depth pass): a room is a box you are inside, and height is the only cue a top-down view has for it   // up 9→14 (2026-07-24): the wall materials need surface to live on · corUp 0→8 (2026-07-28): a hallway stands too, just lower than a hall · up 14→22, corUp 8→12, capH 3→4 (2026-08-08): at 14 the standing face was ~1/8 of a room's frame against 130+px of deck, so the room read as a TRAY seen from above rather than a box you are inside. Height is the only cue a top-down view has for "interior"; the ratio of visible WALL to visible FLOOR is what sells it, and that ratio scales with `up`. 22 is inside the range 'Towering' (32) already exercised, and corUp rises with it so the hallway↔hall difference is preserved
  /* VIEWPORT holes punched by the wall pass this bake. buildLightMap cuts the ambient mask over
     them — without that the sky behind a window renders at the interior's 23% and reads as a
     black pane. Reset per bake alongside the wall palette cache. */
  let viewportRects = [];
  /* THE CORNER CROWN'S ACTUAL REACH, recorded BY THE PAINTER — chamfer key → (column → topmost
     painted bake-pixel row). buildLightMap's chamfer erase needs to know how far up the art goes so
     the ambient mask stops exactly there; deriving that a second time is precisely what drifted
     before (see the note in buildLightMap). Same per-bake-state contract as viewportRects/lampPos,
     and keyed on absolute bake-pixel coords, so a chunk bake records the same numbers as the
     monolithic one.

     KEYED PER CHAMFER, NOT PER COLUMN. It was one flat column→row map, which is indistinguishable
     from correct on a one-room station because no two chamfers can share a bake column there. Put a
     second room above or below another and they do: the mask pass then ran from a FAR-AWAY corner's
     reach down to THIS corner's tile, laying a tall 1px column of ambient over bare space — a
     scattered shadow line hanging in the starfield (Andrew, on his own multi-room station). 148
     leaked pixels on a stacked layout, 0 on the seed. LEAK-CHECK CORNER WORK ON A MULTI-ROOM
     STATION; the single-room case cannot exercise this at all. */
  let crownReach = null;

  /* EVERY RECT THE CROWN PAINTS, recorded by the painter for buildLightMap to cut the ambient back
     over (same per-bake contract as viewportRects/lampPos, absolute bake-pixel coords, so chunk and
     monolithic bakes record identically).

     WHY THE CROWN NEEDS ITS OWN CUT AT ALL. The hull SKIRT hangs in void and is deliberately left
     OUTSIDE the ambient plate, so it renders at its raw baked tones — its top lip `#3f3a2c` reads
     luma 58 flat. The wall's crown is interior and takes the full 0.77 ambient, which at the dark
     end of a room drops it to 38. So the station's hull was BRIGHTER than the lit top surface of
     the wall inside it, and the corners nearest the skirt were where that inversion showed worst.
     Brightening the baked tone cannot fix it: through 0.77 ambient even a pure white crown tops out
     near luma 62, barely at the skirt. The ambient itself has to give over the crown.
     Which is also the honest reading — a crown is the one interior surface that faces the ceiling
     lamps square-on. It is cut MULTIPLICATIVELY, so the crown still darkens away from the lamps
     like everything else; it just never falls under the shell outside it. */
  let crownRects = [];
  let cornerFaceRects = [];
  let doorOcclusion = [];   // solid entrance surfaces, kept for the entity depth pass
  let faceRuns = new Map(); // a tall north face that stands over another room's floor, one record per run (see occludeFloorBehind)
  const crown = (b, x, y, w, h, color) => {
    b.fillStyle = color; b.fillRect(x, y, w, h);
    if (w > 0 && h > 0) crownRects.push([x, y, w, h]);
  };

  // Machined cover strips keep the existing cap palette, silhouette and bright
  // outer edge. Only the inner channel, panel joints and captive fixings change.
  function crownMachining(b, x, y, w, h, color, vertical = false, trim = null) {
    if (!remastered()) return;
    // Keep the painted wall cap and its bevel through the corners of a
    // house. The machined strip carries steel clips and hazard markings.
    if (trim) {
      b.fillStyle = trim;
      if (vertical) b.fillRect(x + w - 1, y, 1, h);
      else b.fillRect(x, y + h - 1, w, 1);
      return;
    }
    if (typeof IndustrialTextures !== 'undefined' && typeof IndustrialTextures.crown === 'function' && IndustrialTextures.crown(b,x,y,w,h,
        (vertical?y:x)+wallPhase(vertical?'y':'x'),vertical,color)) return;
    const depth = vertical ? w : h, length = vertical ? h : w;
    if (depth < 3 || length <= 0) return;
    const mid = Math.floor(depth / 2), along = vertical ? y : x;
    const put = (a, d, n, tone) => {
      b.fillStyle = tone;
      if (vertical) b.fillRect(x + d, y + a, n, 1);
      else b.fillRect(x + a, y + d, 1, n);
    };
    const channel = shade(color, -0.18), joint = shade(color, -0.34), fixing = shade(color, 0.10);
    const phase = wallPhase(vertical ? 'y' : 'x'), period = 2 * T;
    for (let a = 0; a < length; a++) {
      const p = ((Math.floor(along + a + phase) % period) + period) % period;
      put(a, mid, 1, channel);
      if (p === 0) put(a, 1, depth - 2, joint);
      else if (p === 2 || p === period - 3) put(a, mid, 1, fixing);
    }
  }
  function crownPlate(b, x, y, w, h, color, vertical = false, trim = null) {
    crown(b, x, y, w, h, color);
    crownMachining(b, x, y, w, h, color, vertical, trim);
  }

  /* live-tunable lighting — the CRT LAB (crtlab.js, dev-gated) writes these and calls
     World.rebake() to re-run the bake. These ARE the shipped defaults.
       ambient  = how dark the unlit station is (0=fully lit · 1=black)
       pool     = how brightly the ceiling lamps carve their light pools back out
       room/corridor/door = baseline lift inside each space type
       floor    = warmth of the additive light pool painted on the floor
       pitch    = TILES BETWEEN CEILING LAMPS, on BOTH axes. This was a bare `/ 7` on the room's
                  WIDTH only, which meant a room got exactly one ROW of lamps, pinned a tile and a
                  half below its north wall. A lamp's carve reaches `rad * 1.4` ≈ 84px ≈ 7 tiles,
                  so every room deeper than ~7 tiles had its whole southern half sitting at raw
                  0.77 ambient — an unlit tray with a lit strip along the top edge, which is the
                  "the lamps emit nothing" read. Rooms are not 7 tiles deep any more, so the lamp
                  grid has to run DOWN the room as well as across it. Row 0 stays exactly where it
                  was (it is the row the wall-mounted flood hardware is drawn for); the rest are
                  spread from there to the south end at this pitch.

                  WHY 8 AND NOT 7. Both light the whole deck; the difference is whether there is a
                  TROUGH between pools at all, which is the thing that makes a floor read as MODELLED
                  BY LIGHT rather than washed. Measured on an 18x14 hab: pitch 7 lays a 3x3 grid and
                  gives peak 73 / trough 47, which is an evenly lit warehouse; pitch 8 lays 2x2 and
                  gives peak 56 / trough 31 — distinct pools with real dark between them, which is
                  the station's own idiom (cf. the 'Dark + pools' preset). It is the shallow end of
                  the distinct-pools family: 9 and 10 render IDENTICALLY on a room this size, because
                  both the row and column counts are rounded tile divisions and only step at integer
                  boundaries. What 8 is NOT is the old failure — that trough sat at 17.5 and kept
                  falling to black with no recovery; 31 is a dip between two lamps. */
  /* DULLED 2026-08-15 (Andrew: "the station is a bit too bright with the lighting… slightly dull
     it"). The four CUT strengths came down and the ambient plate went up one notch; the additive
     warm floor pool (`floor`) and the fixture grid (`pitch`) are untouched, because those are what
     put light ON the deck — dimming them flattens the modelling instead of dimming the room.
     WHICH KNOB ACTUALLY MOVES THE PICTURE, measured on the seeded hab (npm run shoot --only ingame,
     mean luma over the deck rect): `ambient` alone is nearly inert — 0.77 → 0.84 moved the deck
     29.3 → 28.8 (-1.8%), because the room cut already takes 60% of the plate back out and what is
     left is a near-black film. The CUTS are the lever: pool/room/corridor/door at the values below
     read 26.2 (-10.7%), p95 58.1 → 52.6, with the lamp pools' shape intact. `ambient` still earns
     its bump — it deepens the troughs the cuts don't reach (p5 9.1 → 7.9), which is the contrast
     half of "duller"; 0.82 is the CRT LAB's own 'Dark + pools' value, not a new number.
     THE CROWN LAW STILL HOLDS at these values (checked, don't assume): the wall's lit top reads
     59.6 against the hull skirt's 11.1 — the skirt hangs outside the ambient plate so it never
     moved, and a deeper plate is exactly what could have put the crown back UNDER it. */
  /*   falloff  = shape of EVERY light pool's edge (see falloffAt): 0 = the old dead-linear ramp,
                  1 = the physical curve a lamp hung over a deck actually lands.
       cool     = how far the SHADOW tint travels from the old warm-black toward cold blue. Light
                  has a colour temperature; the absence of it does too, and the two must differ or
                  the room is one grey field at two brightnesses.
       warm     = alpha of the warm film painted back INSIDE each pool. The cut alone only removes
                  darkness — it cannot put light ON anything. This is the pass that lands lamplight
                  on the crew, the props and the crates standing in the pool, not just on the deck
                  the base layer already baked. Kept LOW: the film rides lightCv, which blits OVER
                  the entities, so past ~0.1 it washes a body standing in its own room's light.
       spill    = cold starlight falling in through every viewport pane. The one light in the
                  station that is not a lamp, and the only source of real colour contrast.
       reach    = multiplier on every pool's radius (base pool AND cut AND film together). At 1 a
                  room's pools are islands on a dark deck; past ~1.4 neighbours merge into a wash. */
  /* 2026-09-02 (world glow-up, measured on a furnished 18x12 lounge + the stock hab at zoom 2,
     full CRT frame): the pre-09-02 room sat at mean luma 31 with 2% of the deck lit and mean
     chroma 12 — one dim field, no texture readable. The four CUT strengths, `floor`, `warm` and
     `reach` together take it to mean 44 / 7% lit / chroma 22 with the SAME crushed-black floor:
     contrast and colour, not a global lift (ambient itself moved 0.82 -> 0.80 only). A/B the whole
     thing with the CRT LAB's "Light: pre-09-02" preset before relitigating any single value. */
  const LIGHT = { ambient: 0.82, ambR: 7, ambG: 5, ambB: 3, pool: 0.85, room: 0.46, corridor: 0.34, door: 0.4, floor: 0.24, crown: 0.45, pitch: 8, reach: 1.3, falloff: 0.85, cool: 0.45, warm: 0.16, spill: 0.7 };   // floor 0.26→0.3, warm 0.14→0.3 (2026-09-03 overhaul: the film is what puts light ON the deck under a lamp; measured lounge sd 28.8→35+, crushed 4%→2%) · crown = how far the ambient gives way over a wall's lit top surface (0 = off, the old inversion)
  // Live-lab calibration shared by the saved station and catalog rooms.
  // Interior area lights carry the occupied deck; exterior cladding recedes.
  if(projectionPresentation){Object.assign(WALL,{hullLit:.52,hullVoid:.24});Object.assign(LIGHT,{room:.60,pool:.96,reach:1.5});}
  const POOL_RGB = '246,224,188';   // warm-neutral tungsten — the deck pools (locked by simulation-lighting.test.js)
  const LAMP_RGB = '255,192,104';   // the film's tungsten — a touch more saturated than the deck pool, it sits ON things
  const STAR_RGB = '150,186,255';   // the sky through the glass
  /* Warm area-light colour by room kind. These are virtual samples for baked
     surface light and steady glow, not visible ceiling fixtures. Screens and
     viewport spill provide cooler accents against the golden room illumination. */
  const LAMP_RGB_BY_KIND = { lab: '250,213,160', bridge: '246,213,172', factory: '255,178,88', storage: '250,204,140', quarters: '255,188,96', corridor: '255,207,145' };
  const lampRgbOf = z => {
    if (G && G.isCorridor && G.isCorridor(z)) return LAMP_RGB_BY_KIND.corridor;
    if (finishes?.residential(G,z)) return '255,196,131';
    const k = (G && G.kindOf) ? G.kindOf(z) : null;
    return LAMP_RGB_BY_KIND[k] || LAMP_RGB;
  };
  const COLD_AMB = [4, 8, 19];      // the tint the shadow travels TO at cool:1

  /* ---------- THE FALLOFF CURVE ----------
     Every pool in the station was a 3-stop gradient through (0,1) (0.55,0.45) (1,0) — three
     COLLINEAR points, i.e. exactly `1 - t`. A linear ramp is the one falloff no real light source
     has, and it is why the deck read as an airbrushed wash: half of a linear ramp's travel sits
     above 50%, so a room ends up uniformly grey with no pool visible inside it.
     A fixture hung at height h over a flat deck lands E(r) = h³/(h²+r²)^(3/2) on it — a broad
     bright plateau under the lamp, a fast shoulder, then a long dim tail. Written in pool-radius
     units (h = H_OVER_R·R, t = r/R) and re-normalized so the rim still reaches exactly 0, that is
     the curve below. Sampled at 8 fixed offsets so it stays a plain multi-stop gradient: portable
     to the headless canvas mock (which only fakes createRadialGradient) and keyed on nothing but
     `t`, so a chunk bake emits a byte-identical stop list to the monolithic one — the parity
     stationbake.chunk.test.js asserts. LIGHT.falloff mixes linear↔physical. */
  const FALL_T = [0, 0.12, 0.25, 0.38, 0.5, 0.65, 0.8, 1];
  const H_OVER_R = 0.55;
  const E_RIM = Math.pow(1 + 1 / (H_OVER_R * H_OVER_R), -1.5);
  function falloffAt(t) {
    const u = t / H_OVER_R;
    const phys = (Math.pow(1 + u * u, -1.5) - E_RIM) / (1 - E_RIM);
    const k = Math.max(0, Math.min(1, LIGHT.falloff));
    return (1 - t) * (1 - k) + phys * k;
  }
  /* paint `rgb` into a radial gradient along that curve. One helper for the lightmap's cuts, the
     warm film, the window spill and the base layer's additive floor pools — so the light a surface
     receives and the darkness it keeps are shaped by the SAME curve. They used to disagree (the
     floor pool bent at 0.6→0.32 while the cut ran dead straight), which is a soft double edge on
     every pool rim. */
  function falloffStops(g, rgb, a) {
    for (const t of FALL_T) g.addColorStop(t, 'rgba(' + rgb + ',' + (a * falloffAt(t)).toFixed(4) + ')');
  }

  /* live-tunable DEPTH FX — the CRT LAB writes these and re-bakes (same contract as LIGHT/WALL).
     Pure top-down 2D cosmetics that make the deck read a touch more 3D — never imply agent/run
     state. Baked once at bake-time, so free at runtime.
       wallShadow = strength of the soft south-cast shadow the standing north wall throws onto
                    the floor at its base (0 = off, matches the pre-depth look), and the extra
                    e/w wall-base shade so every wall foot sits in a little shadow.
       sheen      = strength of the faint vertical reflection streak baked on the floor under
                    each ceiling-light pool (polished deck read; 0 = off).
       cornerAO   = pooled darkening where two wall feet MEET (concave floor corners). The
                    linear wallShadow bands merely overlap there; this adds the radial-ish
                    corner pool that sells the room as a 3D box (0 = off).
       dither     = ordered-dither quantization of the light map's smooth alpha falloff into
                    hard stepped levels broken by a 4x4 Bayer pattern, so LIGHT reads in the
                    same chunky pixel idiom as the geometry (0 = off = smooth gradients).
       floorWear  = density/strength of hash-keyed wear on the deck — scuffs, worn patches,
                    drag marks, corridor traffic lanes (0 = off = the pristine floor).
       floorDetail= amplitude of the V2 floor-material pass (deck plates, seams, rivets,
                    per-kind recipes, perimeter trim). Scales every U.shade delta the floor
                    draws, so 0 = a flat unadorned deck, 1 = shipped, >1 = overdriven. */
  /*   deckSeam   = how hard the JOINT between deck plates/boards reads. The v3 grout was a -0.30
                    step with a +0.07 catch-light immediately beside it, repeated at every plate
                    boundary — a high-contrast 2px edge on a 24px pitch, which reads as a GRID OF
                    SEPARATION LINES cutting the deck into blocks instead of a quiet laid surface
                    (Andrew 2026-07-24: "there seems to be this separation line, can we remove that
                    so it blends?"). The joint still has to exist or a plate deck is a flat field,
                    so it gets its own knob rather than being deleted. Scales ONLY the seam/bevel
                    steps — per-plate tone, material dressing and wear are untouched.
                    0 = a genuinely seamless deck · 1 = the old hard v3 grid. */
  const DEPTH = { wallShadow: 0.5, sheen: 0.14, cornerAO: 0.55, dither: 0.12, floorWear: 0.55, floorDetail: 1, wallDetail: 1, deckSeam: 0.38, poolAlbedo: 1, edgeAO: 1, southFoot: 0 };   // dither 0.15 was Andrew's 07-13 dial; 0.45 (2026-09-03 overhaul) makes the light read in the same stepped pixel idiom as the geometry now that the pools have real shape

  /* live-tunable CORNER PROFILE — the exponent of the superellipse every rounded corner in the
     station is cut from (see eachCornerRow, which is the ONE raster all of them share):

         n = 2    a quarter CIRCLE — a fillet. What shipped through 2026-08-07.
         n = 1    a straight 45° CHAMFER — a cut corner.
         n > 2    squarer, tending to a right angle as n → ∞.

     Why it became a knob. Every void-exposed room corner got the same 1-tile fillet, on all four
     corners, at one radius — and a rectangle whose four corners are identical arcs is the silhouette
     of a bathtub or a phone screen, not of something fabricated and bolted together. A chamfer is
     the shape a real panelled hull takes at a corner, and it costs nothing extra to raster: the
     crossing walk is already row-by-row, so only the CROSSING FUNCTION changes and every concentric
     layer keyed off it — hull silhouette erase, hull rim, ambient-mask cut, interior wall curve —
     follows automatically and stays concentric per-pixel.

     n === 2 keeps the ORIGINAL expression verbatim rather than the general form, so the shipped
     look is bit-identical and not merely algebraically equal (the general form differs in the last
     float bits, and these values go straight into Math.round — a 1px corner shift is exactly the
     kind of silent regression this file's whole raster discipline exists to prevent). */
  const SHAPE = { cornerN: 1 };   // 1 = 45° chamfer (2026-08-08) · 2 = the legacy circular fillet

  /* THE CORNER PROFILE LIVES HERE, AND NOWHERE ELSE (2026-08-13).
     `reach(rad, a)` is how far the corner's edge stands out from the centre line at distance `a`
     along it — the ONE crossing function the note above promises every concentric layer follows.
     It did not: `bakeCornerCrown` was a SECOND PAINTER drawing the same corner from its own
     hardcoded `sqrt(r² - a²)`, so the knob moved the deck cut and the hull rim while the crown ring
     and the inner boundary the wall face stops on both stayed circular. Between a chamfered deck cut
     and a circular face limit lies a lens of tile — widest at exactly 45°, tapering to nothing at
     both ends — that the deck cut had already filled with the room's HULL tone and nothing ever
     painted over. That is the black wedge Andrew circled at the bottom corners: "i cant stand how
     the edge of the shell is showing on the bottom left and right sides".
     Same law the lane that introduced the knob wrote down after the silhouette outline fooled it:
     ⛔ WHEN A SHAPE KNOB LOOKS INERT, FIND THE SECOND PAINTER DRAWING THAT EDGE FROM ITS OWN MATHS.
     n === 2 keeps the original sqrt verbatim — see the SHAPE note. */
  const cornerExp = () => Math.max(0.35, +SHAPE.cornerN || 2);
  const cornerReach = (rad, a) => {
    const n = cornerExp();
    return n === 2 ? Math.sqrt(rad * rad - a * a) : rad * Math.pow(1 - Math.pow(a / rad, n), 1 / n);
  };
  /* ...and its inverse question: which of the profile's nested outlines does (dx, dy) sit on? This
     is the radius for a circle and |dx| + |dy| for a 45° chamfer — the measure that makes "depth in
     from the edge" mean the same thing at 45° as it does on the straight run. */
  const cornerNorm = (dx, dy) => {
    const n = cornerExp(), adx = Math.abs(dx), ady = Math.abs(dy);
    return n === 2 ? Math.sqrt(dx * dx + dy * dy) : Math.pow(Math.pow(adx, n) + Math.pow(ady, n), 1 / n);
  };

  const CORNER = {
    tl: { cx: 1, cy: 1, a0: Math.PI, a1: 1.5 * Math.PI },
    tr: { cx: 0, cy: 1, a0: 1.5 * Math.PI, a1: 2 * Math.PI },
    bl: { cx: 1, cy: 0, a0: 0.5 * Math.PI, a1: Math.PI },
    br: { cx: 0, cy: 0, a0: 0, a1: 0.5 * Math.PI }
  };

  /* per-bake state (a bake runs synchronously start→finish, so module locals are safe) */
  const CHUNK_PX = 384;
  // walls reach outside the footprint — invalidate that far too. Takes the MAX of both rises: it
  // read WALL.up only, which was safe purely because corUp happened to be smaller. That is a
  // coincidence, not an invariant, and a crtlab preset can invert it in one slider drag (the
  // shipped 'Towering' preset sets corUp 15) — a corUp above up would then under-invalidate on a
  // chunk bake and leave a stale strip of wall behind.
  const dirtyPadPx = () => pad + Math.max(WALL.skirt, Math.max(WALL.up, WALL.corUp) + WALL.capH + 8) + 48;
  let G, T, HR, W, H, VX, VY, CW, CH, lampPos, edges, chamferAt, extN, openJoins;
  /* A CHUNK PAINTS ONLY WHAT CAN REACH IT (2026-10-13, Andrew: "a huge delay in build mode" placing a block). BUILD MODE bakes
     the station in 384px chunks, and every chunk walked and painted EVERY wall tile and rounded corner on the station, clipped
     only by its canvas — one chunk cost about a third of a whole-station bake, so a room stamp that re-baked ten visible chunks
     froze the editor for ~6 s. The incremental bake already rests on one contract: nothing a tile paints lands further than
     dirtyPadPx() from it (an edit there re-bakes only the chunks within that reach). The same reach now bounds which walls, floors and
     corners a chunk paints at all — one tile wider for safety — so a culled one could not have touched this chunk's pixels.
     A whole-station bake (no viewport) culls nothing. */
  let cullBox = null;
  /* ONE TEXTURE DENSITY PER STATION (2026-10-13). The dense art plate was sized off each CANVAS — 4096px across a
     whole-station bake, so ~3.1x on a 1320px floor, but the 6x cap on every 384px BUILD MODE chunk: a chunk painted
     ~3.7x the plate pixels the live world shows for the same floor (and 4x the GPU memory), and BUILD MODE looked
     sharper after an edit than before it. Every bake of a station now paints at the station's own density, quantised
     to 1/16 so a chunk edge (CHUNK_PX * k/16 = 24k plate pixels) always lands on whole plate pixels.
     A CHUNK AND THE WHOLE STATION SHARE ONE PLATE GRID (2026-10-14, the busy-station walk: 0.8-1.1 M plate pixels of the
     kept BUILD MODE bake disagreed with a fresh one, worst Δ255, all on the hull skirts). Below 6x a plate pixel is not a
     whole number of bake pixels, so every dense scratch layer the bake folds into the plate must start and end on that
     grid too (plateStep) or it is resampled by a fraction that depends on the canvas it was cut for. The density is
     quantised to 1/16, not finer, so that grid step stays small (at most 16 bake px of scratch overshoot). */
  const fixtureOpts = () => ({ wallUp: WALL.up, corUp: WALL.corUp, infillFixtures: projectionPresentation });
  const plateDensity = (w, h) => Math.floor(Math.min(6, 4096 / Math.max(w, h, 1)) * 16) / 16;
  const detailRef = () => ({ scale: plateDensity(W, H) });
  // the density a bake of a w x h floor paints its dense plate at, or 0 when it paints none (classic textures, a headless
  // test, or below the 1.5x detailContext refuses). A chunk painted at another density is not this floor's chunk.
  const paintedDensity = (w, h) => {
    if (typeof IndustrialTextures === 'undefined' || !IndustrialTextures.enabled || !IndustrialTextures.enabled()) return 0;
    const s = plateDensity(w, h);
    return s < 1.5 ? 0 : s;
  };
  // the dense plate's grid step in bake px: the smallest q with q * density a whole number of plate pixels (1 at 6x or
  // with no plate, at most 16)
  const plateStep = () => {
    const s = paintedDensity(W, H);
    let q = 1; while (s && !Number.isInteger(q * s) && q < 16) q++;
    return q;
  };
  const rectCulled = r => !!cullBox && ((r.x2 + 1) * T < cullBox[0] || r.x1 * T > cullBox[2] || (r.y2 + 1) * T < cullBox[1] || r.y1 * T > cullBox[3]);
  const tileCulled = (tx, ty) => !!cullBox && ((tx + 1) * T < cullBox[0] || tx * T > cullBox[2] || (ty + 1) * T < cullBox[1] || ty * T > cullBox[3]);
  const h2 = (x, y, s) => U.hash(x + ',' + y + ',' + (s || ''));
  /* ...AND A DRAW THAT MISSES THE CANVAS IS NOT MADE. The reach above keeps every wall and corner that can touch a chunk, so a
     chunk still walks the ones whose art lands beside it, not on it — about half of a busy chunk's corner work. A rect (bake
     px, half-open) that misses this canvas by more than a pixel paints nothing on it or on its dense plate (which covers the
     same rect), so its draw calls are skipped; what the walk records (crown and face rects, the measured reach) still runs. */
  const missesCanvas = (x0, y0, x1, y1) => x1 < VX - 1 || x0 > VX + CW + 1 || y1 < VY - 1 || y0 > VY + CH + 1;
  // the same test on any context the bake draws through (a scratch layer has its own size and offset): its axis-aligned
  // transform maps the rect to that canvas's pixels; any other transform never skips
  const missesContext = (g, x0, y0, x1, y1) => {
    const m = g.getTransform && g.getTransform(), cv = g.canvas;
    if (!m || !cv || m.b !== 0 || m.c !== 0 || !(m.a > 0) || !(m.d > 0)) return false;
    return x1 * m.a + m.e < -1 || x0 * m.a + m.e > cv.width + 1 || y1 * m.d + m.f < -1 || y0 * m.d + m.f > cv.height + 1;
  };
  /* EVERYTHING ONE ROUNDED CORNER PAINTS lies in one box: the spandrel erase and hull rim within HR of its corner point, the
     deck cut and face band in its own tile, the crown ring within HR of its outline circle (lifted above the tile on a top
     corner), and the ambient strip the light map erases above a top corner (WALL.up + capH + 2 over the tile, pad wider).
     A corner whose box misses the canvas is skipped whole: what it would record (crown and face rects, its measured crown
     reach) is only ever painted back inside that same box. */
  const cornerMissesCanvas = (ccx, ccy, kind) => {
    const X = ccx * T, Y = ccy * T, ay = Y + CORNER[kind].cy * T, room = !G.isCorridor(G.zoneGrid[G.idx(ccx, ccy)]);
    const cy = cornerArcCy(kind, ay, Y, HR, room), capH = Math.max(2, Math.round(WALL.capH));
    const lift = Math.max(Math.round(WALL.up), Math.round(WALL.corUp), 0) + capH + 2;
    return missesCanvas(X - HR - pad - 3, Math.min(cy - HR, Y - lift) - 3, X + T + HR + pad + 3, Math.max(cy + HR, Y + T) + 3);
  };

  /* ---------- THE ONE ROUNDED-CORNER RASTER ----------
     Every curve in the station is a quarter circle at a tile corner, and they must all agree to the
     pixel or the corner reads as misaligned. This is the single source: walk the corner's pixel
     ROWS and hand back the integer x at which the curve crosses. A quarter circle crosses each row
     exactly once, so the walk is complete and gap-free — no fractional rects, no stroked arcs, no
     anti-aliasing against the deck's hard pixels. Sampling at the row's CENTRE (py + 0.5) and
     rounding is the shared convention: the hull silhouette erase, the hull rim, the ambient-mask
     cut and the room's interior curve all use it, so concentric curves stay concentric per-pixel.
     Keyed on bake-pixel coords, so chunk↔monolithic parity holds. */
  function eachCornerRow(kind, ax, ay, rad, fn, sample = 1) {
    const A = CORNER[kind];
    const ox = Math.round(A.cx ? ax - rad : ax), oy = Math.round(A.cy ? ay - rad : ay);
    const r = Math.round(rad);
    // how far the profile reaches out from the corner's centre line at vertical distance `ady` —
    // the shared crossing function, so this walk and bakeCornerCrown's cannot drift apart again.
    const reach = (ady) => cornerReach(r, ady);
    for (let py = oy; py < oy + r; py += sample) {
      const ady = Math.abs(py + sample / 2 - ay);
      const ex = ady >= r ? null : (A.cx ? Math.round((ax - reach(ady)) / sample) * sample
                                         : Math.round((ax + reach(ady)) / sample) * sample);
      fn(py, ex, ox, ox + r, A);
    }
  }
  /* cut the hull's rounded corner. Was a clip('evenodd') + fill, which anti-aliased the station's
     whole silhouette — the soft outer fuzz that survived the interior-curve fix. */
  function eraseSpandrel(g, kind, ax, ay, rad) {
    if (missesContext(g, ax - rad - 1, ay - rad - 1, ax + rad + 1, ay + rad + 1)) return;
    g.save();
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = '#000';
    eachCornerRow(kind, ax, ay, rad, (py, ex, ox, oxEnd, A) => {
      if (ex == null) { g.fillRect(ox, py, oxEnd - ox, 1); return; }        // row wholly outside the disc
      if (A.cx) { if (ex > ox) g.fillRect(ox, py, ex - ox, 1); }
      else if (ex + 1 < oxEnd) g.fillRect(ex + 1, py, oxEnd - ex - 1, 1);
    });
    g.restore();
  }
  function canvas(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(w));
    c.height = Math.max(1, Math.ceil(h));
    return c;
  }
  /* A SCRATCH THE BAKE ONLY READS BACK (2026-10-14, the busy-station walk: a room edit froze BUILD MODE 0.4-1.3 s and a
     quarter of every chunk bake was getImageData — GPU round trips). The ownership raster and the alley silhouette are
     painted only to be read (getImageData) and never drawn into a displayed canvas, so they live on the CPU, where a
     readback is a copy. Only integer-aligned opaque fills, 1px corner rows and 1:1 copies go on them: those raster to the
     same pixels on either backend. */
  function readbackCanvas(w, h) {
    const c = canvas(w, h);
    c.getContext('2d', { willReadFrequently: true });
    return c;
  }
  function translatedContext(c) {
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.translate(-VX, -VY);
    return g;
  }

  /* ---------- A THRESHOLD IS A HOLE IN A WALL ----------
     Andrew 2026-08-05, drawing a red line down two abutting rooms AND across a hallway mouth: "when
     you place multiple rooms, or a hallway, the floors do appear to not blend properly. there is
     always a border that shows."

     That border is a contract drift, not a taste problem. `bakeThreshold` paints a recessed metal
     track plus a lit lip across every edge flagged `door` — correct for a DOORWAY, and written when
     a door was a hand-placed opening in a wall. The foundation then made doors AUTOMATIC: worldmodel
     opens a threshold at EVERY orthogonally adjacent tile pair of two different zones, so `door`
     quietly came to mean "the whole shared boundary". Two HAB rooms pushed together — same kind,
     same hue, same deck material, one continuous room to the eye — got a 4px bar of #3a352c painted
     down the entire join, measured at 98 luma against a 48-luma deck. Twice the brightness of the
     floor it divides. That bar IS the border he circled, and the deck's pale door guide ticks ran
     the same full length underneath it for the same reason.

     The distinction the bake was missing is architectural: a doorway is a GAP IN A WALL. If the
     seam LINE an opening sits on carries wall on BOTH sides of the gap, you are looking through a
     doorway and the sill belongs there (a 3-tile hallway mouth punched through a room's south wall
     keeps its threshold exactly as before). If the line simply runs out at both ends — nothing but
     void past the opening — there is no wall for it to be a hole in, and the two decks are one
     floor: paint nothing and let them meet.

     Classified once per bake straight off the zone grid, keyed on world tile coords so a chunked
     bake and a monolithic bake can never disagree. */
  // 0 = the seam line has run out here (void/void, or the same zone on both sides — no seam at all)
  // 1 = an OPEN seam (two zones, passable)   2 = WALL (one side void, or a sealed seam)
  function seamClass(g, ax, ay, bx, by) {
    const idx = g.idx, COLS = g.COLS, ROWS = g.ROWS, zg = g.zoneGrid;
    const at = (x, y) => (x < 0 || y < 0 || x >= COLS || y >= ROWS) ? null : zg[idx(x, y)];
    const za = at(ax, ay), zb = at(bx, by);
    if (za === zb) return 0;                                   // covers void/void and interior alike
    if (za == null || zb == null) return 2;
    return (g.canStep(ax, ay, bx, by) || g.canStep(bx, by, ax, ay)) ? 1 : 2;
  }
  /* ---- and a doorway is a MINORITY OF THE WALL IT PIERCES ----
     "Capped by wall at both ends" alone is NOT the definition, and shipping it that way put the
     border straight back (Andrew, 2026-08-05, red circle round the seam in his own station: "this
     does not look blended in the slightest"). His geometry is why:

         r1  HAB       x0..17, y0..10
         r8  CORRIDOR  x3..4,  y11..18
         r9  HAB       x5..16, y11..18

     The seam under r1 is one contiguous OPEN run x3..16 — the corridor and the room below are
     side by side, so nothing breaks it — and it happens to be capped by 3 tiles of wall at x0..2
     and 1 tile at x17. Both ends walled, so the cap test alone called a FOURTEEN-tile opening a
     doorway and dressed every tile of it. That is a room's whole face, not a door.

     The missing half is scale, and it needs no magic number: an opening is a doorway when it is
     SHORTER THAN THE WALL IT INTERRUPTS. 14 tiles of gap against 4 of wall is not a hole in a wall,
     it is two rooms that meet. 3 tiles of hallway mouth against 10 of a room's south wall is.
     Measured off the seam line itself, so it scales with the station and never needs tuning. */
  const wallRunFrom = (seg, from, d, lo, hi) => { let n = 0; for (let c = from; c >= lo && c <= hi; c += d) { if (seg(c) !== 2) break; n++; } return n; };

  /* every open seam that is NOT a doorway, as 'x,y,side' for the tile on each side of it. Runs are
     walked whole — doorway-ness is a property of the RUN, not of one tile in it, so a 14-tile join
     resolves once and identically for all 14. */
  function classifyJoins(g) {
    const open = new Set(), COLS = g.COLS, ROWS = g.ROWS;
    const doorway = (seg, a, b, hi) => {
      const wLo = wallRunFrom(seg, a - 1, -1, 0, hi), wHi = wallRunFrom(seg, b + 1, 1, 0, hi);
      return wLo > 0 && wHi > 0 && (b - a + 1) < wLo + wHi;   // jambs on both sides, and narrower than them
    };
    for (let y = 1; y < ROWS; y++) {                                    // horizontal seams: row y-1 | row y
      const seg = c => seamClass(g, c, y - 1, c, y);
      for (let x = 0; x < COLS; x++) {
        if (seg(x) !== 1) continue;
        let x2 = x; while (x2 + 1 < COLS && seg(x2 + 1) === 1) x2++;
        if (!doorway(seg, x, x2, COLS - 1)) {
          for (let c = x; c <= x2; c++) { open.add(c + ',' + (y - 1) + ',s'); open.add(c + ',' + y + ',n'); }
        }
        x = x2;
      }
    }
    for (let x = 1; x < COLS; x++) {                                    // vertical seams: col x-1 | col x
      const seg = c => seamClass(g, x - 1, c, x, c);
      for (let y = 0; y < ROWS; y++) {
        if (seg(y) !== 1) continue;
        let y2 = y; while (y2 + 1 < ROWS && seg(y2 + 1) === 1) y2++;
        if (!doorway(seg, y, y2, ROWS - 1)) {
          for (let c = y; c <= y2; c++) { open.add((x - 1) + ',' + c + ',e'); open.add(x + ',' + c + ',w'); }
        }
        y = y2;
      }
    }
    return open;
  }
  const isOpenJoin = (x, y, side) => openJoins.has(x + ',' + y + ',' + side);
  /* the same question asked of a `doorDefs` pair, for the two LIGHT passes that walk it. worldmodel
     emits every pair +x/+y ordered, so the owning tile is always the first one. Both passes exist to
     make a DOORWAY read (a gloss dab on the sill, a spill so the spaces past it look connected); run
     down an open join they became a chain of dabs and a bright ambient trough tracing the boundary —
     the same border, drawn in light instead of paint. Two rooms open to each other need no help
     reading as connected: they already are. */
  /* ---- and a sill only belongs where the FLOOR CHANGES (Andrew 2026-08-10) ----
     Three red circles on his own station, all on threshold dressing: two real corridor mouths and a
     5-tile room|room join the minority rule had called a doorway (5 tiles of opening against a
     6-tile jamb — walled both ends, "shorter than the wall", dressed end to end). Every floor in
     that station is the same walnut plank, so to the eye there is ONE deck and every mark on it is
     a separation line. The architectural test (a doorway is a hole in a wall) answers where an
     opening IS; it cannot answer whether the floor through it needs a threshold. That is a property
     of the two DECKS: a transition strip belongs where the surface changes — walnut meeting sterile
     tile — and is exactly the line Andrew keeps circling when the same deck continues through.
     So all four dressing passes (track+lip, guide ticks, sheen dab, door light cut) now also skip
     any doorway whose two sides bake the identical deck — same material, same base colour at the
     facing tiles (floorPaint overrides included). Different decks keep their sill: the material
     change already draws a boundary there, and the threshold explains it. */
  function deckContinues(x1, y1, x2, y2) {
    const z1 = G.zoneGrid[G.idx(x1, y1)], z2 = G.zoneGrid[G.idx(x2, y2)];
    if (z1 == null || z2 == null) return false;
    return matOf(z1) === matOf(z2) && G.baseColorOf(z1, x1, y1) === G.baseColorOf(z2, x2, y2);
  }
  const pairIsSill = (x1, y1, x2, y2) => !isOpenJoin(x1, y1, x2 > x1 ? 'e' : 's') && !deckContinues(x1, y1, x2, y2);

  /* derive the wall edges from the zone grid (generalizes world.js's single-room IIFE).
     a boundary edge is where a zone tile faces a different/void neighbour; chamfer tiles
     are skipped (the curved pass handles them); door adjacencies become threshold edges. */
  function buildEdges() {
    edges = [];
    const G_ = G, idx = G.idx, COLS = G.COLS, ROWS = G.ROWS, zg = G.zoneGrid;
    const dirs = { n: [0, -1], s: [0, 1], w: [-1, 0], e: [1, 0] };
    openJoins = classifyJoins(G);
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
      const z = zg[idx(x, y)];
      if (z == null) continue;
      if (chamferAt[x + ',' + y]) continue;
      const room = !G_.isCorridor(z);
      for (const side in dirs) {
        const [dx, dy] = dirs[side];
        const nx = x + dx, ny = y + dy;
        const nz = (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) ? null : zg[idx(nx, ny)];
        if (nz === z) continue;                       // interior — no edge
        const door = nz != null && (G_.canStep(x, y, nx, ny) || G_.canStep(nx, ny, x, y));
        // open = passable AND not a doorway: the decks simply continue, so NOTHING is painted here
        edges.push({ x, y, z, side, room, door, open: door && isOpenJoin(x, y, side), exterior: nz == null });   // z = the zone this wall belongs to (its room owns the wall palette)
        if (side === 'n' && nz == null) extN.add(x + ',' + y);   // tiles with a TALL north face (lamp fixtures mount on it)
      }
    }
  }

  /* cheap deterministic per-PIXEL hash. h2 hashes a string, which is fine at ~5 marks per tile but
     not at the ~25 turf needs. Keyed on bake-pixel coords (the same space the Bayer dither uses),
     so a pixel resolves identically no matter which chunk viewport bakes it. */
  /* VIVID LIGHTEN — for the GROWTH materials only (turf, hedge).
     U.shade lerps toward WHITE, so every lightening step desaturates: fern lightened by +0.4 goes
     from saturation 0.43 to 0.11 — a grass blade lifted far enough to read as a highlight stops
     being green and turns silver. That is why capping the lift only made the lawn duller instead of
     greener (Andrew 2026-07-25: "grass is too white, I want Terraria grass").
     This pushes the colour's DOMINANT channel hard and the others barely, so the ramp gains
     lightness while GAINING saturation. Every built surface keeps U.shade — plating should wash
     toward the light. Growth must not. Negative f falls through to U.shade: darkening toward black
     already preserves hue. */
  const vivid = (hex, f) => {
    if (f <= 0) return shade(hex, f);
    const n = parseInt(String(hex).slice(1), 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    const mx = Math.max(r, g, b) || 1;
    const lift = c => { const s = c / mx; return Math.min(255, c + (255 - c) * f * s * s); };
    return '#' + ((1 << 24) | (Math.round(lift(r)) << 16) | (Math.round(lift(g)) << 8) | Math.round(lift(b))).toString(16).slice(1);
  };

  const hp = (a, c, k) => {
    let n = (Math.imul(a | 0, 374761393) + Math.imul(c | 0, 668265263) + Math.imul(k | 0, 1442695041)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return (n ^ (n >>> 16)) >>> 0;
  };

  /* Extracted bake modules (Wave 3C split): loaded via <script> in browser or require() in Node. */
  const _partRoot = typeof window !== 'undefined' ? window : globalThis;
  const _loadPart = (name, rel) => {
    const fn = (_partRoot.StationBakeParts && _partRoot.StationBakeParts[name]) ||
      (typeof require === 'function' ? require(rel) : null);
    if (typeof fn !== 'function') throw new Error('StationBake missing part: ' + name);
    return fn;
  };
  const _env = {
    get G() { return G; },
    get T() { return T; }, set T(v) { T = v; },
    get HR() { return HR; },
    get W() { return W; },
    get H() { return H; },
    get VX() { return VX; },
    get VY() { return VY; },
    get CW() { return CW; },
    get CH() { return CH; },
    get viewportRects() { return viewportRects; }, set viewportRects(v) { viewportRects = v; },
    DEPTH, WALL, SHAPE, WALL_TONE, CORNER, pad, hullC, finishes,
    shade, vivid, hp, h2, nextSurfaces, remastered, wallPhase,
    isOpenJoin, deckContinues, canvas, readbackCanvas, missesContext, eraseSpandrel, plateStep, detailRef
  };
  const { MAT_PITCH, matOf, paintDeck, bakeDeck, bakeCorridorFloor } = _loadPart('createDeck', './stationbake-deck.js')(_env);
  const { WALL_RECIPES, WALL_EDGES, faceStrip, stripAt, bakeSideFace, syncStripCache } = _loadPart('createWallCraft', './stationbake-wallcraft.js')(_env);
  const { HULL_RECIPES, hullStation, hullPal, hullMatOf, hullEdge, hullLit, hullRampExposure, bakeHullExtrusion, bakeInterstitialShadow, sampleHull, resetHullPalCache } = _loadPart('createHull', './stationbake-hull.js')(_env);


  /* World II has a separate spatial light map. Its architectural floor shade is
     therefore ONE bounded field: overlapping wall feet and corners select the
     strongest coverage, rather than multiplying three dark bands into black.
     Pixel rows retain the native grid; the falloff is sampled in world pixels,
     so neither tile edges nor cropped bake viewports restart the profile. */
  function wallFloorShadow(geo, wallEdges, viewport, options = {}) {
    const t=geo.TILE||12,v=viewport||{x:0,y:0,w:geo.W,h:geo.H};
    const width=Math.max(0,Math.ceil(v.w)),height=Math.max(0,Math.ceil(v.h));
    const field=new Uint8Array(width*height),at=geo.idx||((x,y)=>y*geo.COLS+x);
    const finite=(v,f)=>Number.isFinite(v)?v:f;
    const edge=Math.max(0,finite(options.edgeAO,DEPTH.edgeAO)),cast=Math.max(0,finite(options.wallShadow,DEPTH.wallShadow));
    const corner=Math.max(0,finite(options.cornerAO,DEPTH.cornerAO)),south=Math.max(0,finite(options.southFoot,DEPTH.southFoot));
    const wallUp=Math.max(0,finite(options.wallUp,WALL.up)),corUp=Math.max(0,finite(options.corUp,WALL.corUp));
    const sides=new Map(),clampAlpha=a=>Math.round(Math.max(0,Math.min(.34,a))*255);
    const put=(x,y,w,h,zone,alphaAt)=>{
      const x0=Math.max(0,Math.floor(x-v.x)),y0=Math.max(0,Math.floor(y-v.y));
      const x1=Math.min(width,Math.ceil(x+w-v.x)),y1=Math.min(height,Math.ceil(y+h-v.y));
      for(let yy=y0;yy<y1;yy++)for(let xx=x0;xx<x1;xx++) {
        const px=xx+v.x,py=yy+v.y,tx=Math.floor(px/t),ty=Math.floor(py/t);
        if(tx<0||ty<0||tx>=geo.COLS||ty>=geo.ROWS||geo.zoneGrid[at(tx,ty)]!==zone)continue;
        const a=clampAlpha(alphaAt(px-x+.5,py-y+.5)),i=yy*width+xx;
        if(a>field[i])field[i]=a;
      }
    };
    const ease=(distance,reach)=>Math.pow(Math.max(0,1-distance/reach),1.7);
    for(const e of wallEdges||[]) {
      if(e.door||e.open)continue;
      const x=e.x*t,y=e.y*t,key=e.x+','+e.y;
      let pair=sides.get(key);if(!pair)sides.set(key,pair={...e,n:false,s:false,w:false,e:false});pair[e.side]=true;
      if(e.side==='n') {
        const reach=Math.max(5,Math.round((e.room?wallUp:corUp)*.46)),peak=Math.max(edge*.18,cast*.50);
        put(x,y+(e.room?NFACE:5),t,reach,e.z,(_,dy)=>peak*ease(dy,reach));
      } else if(e.side==='w') {
        const reach=e.room?6:4,peak=Math.max(edge*.14,cast*.24);
        put(x,y,reach,t,e.z,dx=>peak*ease(dx,reach));
      } else if(e.side==='e') {
        const reach=e.room?3:2,peak=Math.max(edge*.09,cast*.18);
        put(x+t-reach,y,reach,t,e.z,dx=>peak*ease(reach-dx,reach));
      } else if(e.side==='s'&&south>.001) {
        const reach=e.room?4:3,peak=Math.max(edge*.14,cast*.20)*south;
        put(x,y+t-reach,t,reach,e.z,(_,dy)=>peak*ease(reach-dy,reach));
      }
    }
    if(corner>.001)for(const pair of sides.values()) {
      const x=pair.x*t,y=pair.y*t,reach=Math.max(3,Math.round(t*.55));
      const putCorner=(ax,ay,right,down)=>put(right?ax-reach:ax,down?ay-reach:ay,reach,reach,pair.z,(dx,dy)=>{
        const distance=Math.hypot(right?reach-dx:dx,down?reach-dy:dy);
        return corner*.58*ease(distance,reach);
      });
      if(pair.n&&pair.w)putCorner(x,y+(pair.room?NFACE:5),false,false);
      if(pair.n&&pair.e)putCorner(x+t,y+(pair.room?NFACE:5),true,false);
      if(south>.001&&pair.s&&pair.w)putCorner(x,y+t,false,true);
      if(south>.001&&pair.s&&pair.e)putCorner(x+t,y+t,true,true);
    }
    return{alpha:field,width,height,x:v.x,y:v.y};
  }
  function bakeWorldIIFloorShadow(b) {
    if(Math.max(DEPTH.edgeAO,DEPTH.wallShadow,DEPTH.cornerAO)<=.001)return;
    const field=wallFloorShadow(G,edges,{x:VX,y:VY,w:CW,h:CH});
    for(let y=0;y<field.height;y++)for(let x=0;x<field.width;) {
      const alpha=field.alpha[y*field.width+x];if(!alpha){x++;continue;}
      let end=x+1;while(end<field.width&&field.alpha[y*field.width+end]===alpha)end++;
      b.fillStyle='rgba(6,7,10,'+(alpha/255).toFixed(4)+')';b.fillRect(VX+x,VY+y,end-x,1);x=end;
    }
  }
  function bakeEdgeAO(b) {
    if(nextSurfaces()){bakeWorldIIFloorShadow(b);return;}
    // base edge AO — the short shade band hugging every wall foot (verbatim legacy look).
    // DEPTH.edgeAO scales the pass (1 = the shipped band, 0 = off) so it can be dialled in the
    // CRT LAB like every other depth cue; it used to be the one hardcoded band in the bake, which
    // made "which pass owns this dark line at the wall?" unanswerable without editing the source.
    const ea = Math.max(0, DEPTH.edgeAO);
    if (ea > 0.001) {
      b.fillStyle = 'rgba(0,0,0,' + (0.25 * ea).toFixed(3) + ')';
      for (const e of edges) {
        if (e.door) continue;
        const X = e.x * T, Y = e.y * T, d = e.room ? 8 : 4, ds = e.room ? 5 : 3;
        if (e.side === 'n') b.fillRect(X, Y, T, d);
        // the SOUTH band belongs to DEPTH.southFoot, which owns every dark mark at that edge —
        // it is the same black rule, and leaving half of it here is what made turning the other
        // half off look like it had done nothing.
        else if (e.side === 's') { if (DEPTH.southFoot > 0.001) b.fillRect(X, Y + T - ds, T, ds); }
        else if (e.side === 'w') b.fillRect(X, Y, ds, T);
        else b.fillRect(X + T - ds, Y, ds, T);
      }
    }
    bakeWallCastShadow(b);
    bakeCornerAO(b);
  }

  /* CORNER AO — where two wall feet MEET, the linear bands above only overlap in a square;
     real light pools extra darkness INTO a concave corner. Painted as 3 nested opaque-alpha
     squares anchored at the corner point (hard 1px transitions — the station's pixel idiom,
     same reasoning as bakeWallCastShadow), largest faintest → smallest darkest, so the corner
     reads as a pooled radial-ish falloff at any zoom. Cool-black to sit with the edge AO tone.
     Only same-tile side pairs (a room's corner tile carries both edges); door seams never
     count as walls. DEPTH.cornerAO scales the whole pass; 0 = off = the pre-AO look. */
  function bakeCornerAO(b) {
    const s = Math.max(0, DEPTH.cornerAO);
    if (s <= 0.001) return;
    const cool = a => 'rgba(6,7,10,' + a.toFixed(3) + ')';
    const sides = new Map();   // 'x,y' -> which sides of this tile carry a solid (non-door) wall
    for (const e of edges) {
      if (e.door) continue;
      const k = e.x + ',' + e.y;
      let sd = sides.get(k);
      if (!sd) sides.set(k, sd = { n: false, s: false, w: false, e: false, room: e.room });
      sd[e.side] = true;
    }
    const R = [Math.round(T * 0.6), Math.round(T * 0.42), Math.round(T * 0.24)];
    const A = [0.26, 0.34, 0.42];
    for (const [k, sd] of sides) {
      const both = (sd.n || sd.s) && (sd.w || sd.e);
      if (!both) continue;
      const cx = k.indexOf(','), x = +k.slice(0, cx), y = +k.slice(cx + 1);
      const X = x * T, Y = y * T;
      const topY = Y + (sd.room ? NFACE : 5);   // floor starts below the north face (matches bakeWallCastShadow's seam)
      const put = (ax, ay, right, down) => {    // corner point + which way the squares grow
        for (let i = 0; i < R.length; i++) {
          const r = R[i], a = s * A[i];
          if (a < 0.004 || r < 2) continue;
          b.fillStyle = cool(a);
          b.fillRect(right ? ax - r : ax, down ? ay - r : ay, r, r);
        }
      };
      if (sd.n && sd.w) put(X, topY, false, false);
      if (sd.n && sd.e) put(X + T, topY, true, false);
      if (sd.s && sd.w) put(X, Y + T, false, true);
      if (sd.s && sd.e) put(X + T, Y + T, true, true);
    }
  }

  /* the big 3D cue: the STANDING north wall shades the floor at its base, as if the ceiling light
     rakes over it. A soft vertical gradient cast SOUTH (down-screen) from each north wall's floor
     seam, plus a touch more shade at the e/w wall feet so every wall foot sits in shadow. Cool-black
     to match the existing edge AO tone. Baked onto the floor at the same stage as edge AO, INSIDE the
     floor footprint only (never onto the hull skirt, which the ambient mask deliberately excludes). */
  function bakeWallCastShadow(b) {
    const s = Math.max(0, DEPTH.wallShadow);
    if (s <= 0.001) return;
    // Painted as STEPPED opaque-alpha bands (hard 1px transitions), not a smooth gradient — this
    // matches the station's own pixel idiom (see bakeDeck / bakeTallNorthFace: no low-alpha
    // washes) AND keeps the bake portable to the headless canvas mock (no createLinearGradient).
    // Cool-black to sit with the existing edge AO tone. Alpha falls off south of the seam.
    const cool = a => 'rgba(6,7,10,' + a.toFixed(3) + ')';
    for (const e of edges) {
      if (e.door) continue;
      const X = e.x * T, Y = e.y * T;
      if (e.side === 'n') {
        // the floor seam of a tall north face sits inFace px below the tile top; the legacy short
        // wall (up:0) contacts the floor at the same inFace line, so seed the cast there either way.
        const inFace = e.room ? NFACE : 5;
        const seam = Y + inFace;
        const h = Math.max(6, Math.round((e.room ? WALL.up : WALL.corUp) * 0.55));                       // rooms throw a taller floor shadow than corridors
        // 4 bands easing 1 → 0 in alpha over the shadow height (raised-cosine-ish falloff, discretized)
        const bands = 4, prof = [0.76, 0.48, 0.25, 0.10];
        const bh = Math.max(1, Math.round(h / bands));
        for (let i = 0; i < bands; i++) {
          const a = s * 0.92 * prof[i]; if (a < 0.004) continue;
          b.fillStyle = cool(a); b.fillRect(X, seam + i * bh, T, bh);
        }
        // A tight occlusion seam anchors the wall; the longer cast above supplies its height.
        b.fillStyle=cool(s*0.95);b.fillRect(X,seam,T,1);
        // Structural uprights project narrow fingers beyond the broad wall shadow.
        if (e.room && ((e.x % 2)+2)%2===0) {
          b.fillStyle=cool(s*0.25);b.fillRect(X+3,seam+2,3,Math.min(T-2,h));
        }
      } else if (e.side === 'w') {
        // deepen the west wall foot: two inward bands so the wall base reads shaded (steps in x)
        const w = e.room ? 9 : 5, bw = 2;
        b.fillStyle = cool(s * 0.5); b.fillRect(X, Y, bw, T);
        b.fillStyle = cool(s * 0.22); b.fillRect(X + bw, Y, w - bw, T);
      } else if (e.side === 'e') {
        const w = e.room ? 3 : 2, bw = 1;
        b.fillStyle = cool(s * 0.40); b.fillRect(X + T - bw, Y, bw, T);
        b.fillStyle = cool(s * 0.12); b.fillRect(X + T - w, Y, w - bw, T);
      }
    }
  }

  /* the TALL north wall: the interior face a viewer sees when looking at the far side of a
     room. It keeps the classic NFACE px of floor-contact face BELOW the seam (unchanged, so
     props/agents hugging the top row still read right) and rises WALL.up px ABOVE it — over
     void/hull only, never over walkable floor — crowned by a lit cap + dark hull lip. */
  function bakeTallNorthFace(b, e, X, Y) {
    const room = e.room;
    const up = Math.max(0, Math.round(room ? WALL.up : WALL.corUp));
    const inFace = room ? NFACE : 5;

    // up === 0 → the EXACT legacy short wall (verbatim from the pre-tall-wall bake): a dark
    // hull cap band above the seam, the plain face + rib, the floor-contact line, the seam
    // hairline. NOTHING SHIPPED TAKES THIS PATH ANY MORE — it is reachable only from the crtlab
    // 'Flat (old)' preset. Corridors used to live here at corUp:0, which is why they had no lit
    // crown: this branch paints none, and a wall with no crown does not read as a wall at all.
    if (up === 0) {
      const cap = room ? 4 : 2;                                        // legacy NCAP (rooms) / 2 (corridors)
      b.fillStyle = hullEdge(e.z); b.fillRect(X, Y - cap, T, cap);
      b.fillStyle = wallFace; b.fillRect(X, Y, T, inFace);
      b.fillStyle = 'rgba(0,0,0,0.25)'; b.fillRect(X + 5, Y, 1, inFace);
      b.fillStyle = wallTop; b.fillRect(X, Y + inFace, T, 1);
      b.fillStyle = 'rgba(255,255,255,0.05)'; b.fillRect(X, Y, T, 1);
      return;
    }

    // up > 0 → a standing interior face, painted in the STATION'S OWN PIXEL IDIOM: opaque colours
    // stepped via U.shade (hard 1px transitions), grain that matches the floor's at 3x, and NO
    // low-alpha full-width washes (those read as blur next to the hard floor steps). The FACE
    // itself is per-material (WALL_RECIPES); the crown, hull lip and floor-contact line are
    // common to every material because they define the wall's silhouette and height.
    const pal = wallPal(e.z);
    const capH = Math.max(2, Math.round(WALL.capH));
    const h = up + inFace, topY = Y - up;              // all integer already (up/capH rounded, T/inFace int)
    const n = h2(e.x, e.y, 'nwall');
    // dark hull lip above the crown (the old NCAP band, pushed up with the wall) — the SHELL seen
    // from outside, so it takes the room's own hull skin rather than a module constant.
    // NORTH-LIP-CROWN-BEGIN
    // Joined side crowns already occupy these pixels. A north wall's exterior
    // lip must not cut a dark stripe through them; keep their original colour
    // and exposure, without adding any wall area or another crown-mask record.
    b.fillStyle = hullEdge(e.z);
    const at = (x, y) => x < 0 || y < 0 || x >= G.COLS || y >= G.ROWS ? null : G.zoneGrid[G.idx(x, y)];
    for (let py = topY - capH - 2; py < topY - capH; py++) {
      const ty = Math.floor(py / T), keep = [];
      for (const dir of [-1, 1]) {
        const nx = e.x + dir, owner = at(nx, e.y);
        if (owner == null || !(G.canStep(e.x, e.y, nx, e.y) || G.canStep(nx, e.y, e.x, e.y))) continue;
        if (at(nx, ty) !== owner || at(e.x, ty) != null || chamferAt[nx + ',' + ty]) continue;
        const cw = sideCapW(), x = dir < 0 ? X + 1 : X + T - 1 - cw;
        keep.push([x, x + cw]);
      }
      keep.sort((a, b) => a[0] - b[0]);
      let from = X;
      for (const [a, z] of keep) {
        if (a > from) b.fillRect(from, py, a - from, 1);
        from = Math.max(from, z);
      }
      if (from < X + T) b.fillRect(from, py, X + T - from, 1);
    }
    // NORTH-LIP-CROWN-END
    // lit crown — opaque cap band, 1px lighter top edge, 1px darker seam beneath. Kept BRIGHT:
    // after the ambient bake this continuous line defines the wall height at any zoom.
    crownPlate(b, X, topY - capH, T, capH, pal.cap, false, pal.trim);
    crown(b, X, topY - capH, T, 1, shade(pal.cap, 0.30));                          // 1px lighter top edge
    b.fillStyle = shade(pal.cap, -0.45); b.fillRect(X, topY - 1, T, 1);            // 1px darker seam beneath
    // THE FACE — per material
    const nextWall = nextSurfaces() && WorldSurface.paintWallTile(b, wallMatOf(e.z), pal.base,
      X, topY, T, h, e.x + wallPhase('x') / T, { detail: DEPTH.wallDetail });
    if (!nextWall) (WALL_RECIPES[wallMatOf(e.z)] || WALL_RECIPES.plating)(b, pal, X, topY, h, e, n, room, Y + inFace);
    /* THE SEGMENT FRAME (2026-09-03, from the reference): a wall is built of panels, and each panel has a
       thick bevelled edge — lit on top and the west, shaded on the east — that catches the ceiling light
       and separates it from its neighbour. Two tiles per segment. Painted over the recipe so every material
       reads as panels bolted to the frame; `wallDetail` scales it. */
    const authoredFrame=remastered() && typeof IndustrialTextures.supportsWall==='function' && IndustrialTextures.supportsWall(wallMatOf(e.z));
    if (!nextWall && !authoredFrame && DEPTH.wallDetail > 0.001) {   // authored materials own their panel framing
      const seg = ((e.x % 2) + 2) % 2, wd = Math.max(0, DEPTH.wallDetail);
      const fr = shade(pal.face, 0.22 * wd), fd2 = shade(pal.face, -0.45 * wd), fx = shade(pal.face, -0.62 * wd);
      b.fillStyle = fr; b.fillRect(X, topY + 2, T, 1);                                 // lit top rail of the panel
      if (seg === 0) { b.fillStyle = fx; b.fillRect(X, topY + 2, 1, h - 2); b.fillStyle = fr; b.fillRect(X + 1, topY + 3, 1, h - 4); }   // west edge: dark seam + lit bevel
      else { b.fillStyle = fd2; b.fillRect(X + T - 2, topY + 3, 1, h - 4); b.fillStyle = fx; b.fillRect(X + T - 1, topY + 2, 1, h - 2); }  // east edge: shaded bevel + dark seam
      b.fillStyle = fx; b.fillRect(X, topY + 3 + Math.round((h - 4) * 0.55), T, 1);   // the panel's mid seam
    }
    // FLOOR-CONTACT SEAM. This used to be a LIGHT line (wallTop), which is exactly backwards: a
    // highlight at the junction fuses the wall into the deck. Where a vertical surface meets a
    // horizontal one, no light reaches — it is the darkest line in the room, and it is what tells
    // the eye "the floor stops here".
    b.fillStyle = shade(pal.base, -0.62); b.fillRect(X, Y + inFace, T, 1);
    occludeFloorBehind(e, X, Y, up, capH);
  }
  /* A TALL FACE STANDS IN FRONT OF WHAT IS BEHIND IT (2026-11-22, Andrew with a frame: "chairs go through the walls, vending
     machine through the walls underneath it"). The face was written to rise "over void/hull only, never over walkable
     floor", which held while it rose 22px: two tiles. At 30px plus its crown it reaches 34px, so a room standing one or
     two tiles north of another has its last rows under that room's back wall, and everything standing on them was drawn
     after the bake: a vending machine, a desk's chair, a body walking by, straight through the wall. The face keeps its
     height. Where it covers floor it is handed to the entity depth pass as the doorways are, so what stands behind it is
     behind it. One record per run of tiles, so a wall costs the frame one draw. */
  function cornerOver(X, Y, xLo, xHi, yLo) {
    const key = 'c' + X + ',' + Y;
    if (faceRuns.has(key)) return faceRuns.get(key);
    let behind = false;
    for (let ty = Math.floor(yLo / T); ty < Math.round(Y / T) && !behind; ty++) for (let tx = Math.floor(xLo / T); tx <= Math.floor((xHi - 1) / T) && !behind; tx++)
      behind = tx >= 0 && ty >= 0 && tx < G.COLS && ty < G.ROWS && G.zoneGrid[G.idx(tx, ty)] != null;
    const occ = behind ? { x: Math.floor(xLo), y: Math.floor(yLo), w: Math.ceil(xHi) - Math.floor(xLo), h: Y - Math.floor(yLo), sortY: Y + 0.5, rects: [], wall: true } : null;
    if (occ) doorOcclusion.push(occ);
    faceRuns.set(key, occ);
    return occ;
  }
  function occludeFloorBehind(e, X, Y, up, capH) {
    const at = (x, y) => x < 0 || y < 0 || x >= G.COLS || y >= G.ROWS ? null : G.zoneGrid[G.idx(x, y)];
    const top = Y - up - capH;
    let behind = false;
    for (let ty = Math.floor(top / T); ty < e.y && !behind; ty++) behind = at(e.x, ty) != null;
    if (!behind) return;
    const key = Y + ":" + top, runs = faceRuns.get(key) || [];
    if (!runs.length) faceRuns.set(key, runs);
    let run = runs.find(r => r.x + r.w === X) || null;
    const after = runs.find(r => r.x === X + T) || null;
    if (run) run.w += T;
    else if (after) { run = after; run.x = X; run.w += T; }
    else { run = { x: X, y: top, w: T, h: Y - top, sortY: Y + 0.5, rects: [[X, top, T, Y - top]], wall: true }; runs.push(run); doorOcclusion.push(run); }
    // a tile that closes the gap between two runs joins them
    const next = run !== after ? runs.find(r => r !== run && r.x === run.x + run.w) : null;
    if (next) { run.w += next.w; runs.splice(runs.indexOf(next), 1); doorOcclusion.splice(doorOcclusion.indexOf(next), 1); }
    run.rects[0] = [run.x, run.y, run.w, run.h];
  }

  /* how wide the LIT TOP SURFACE is on a wall that is not extruded up-screen. Hard-clamped to
     pad-1 — past that the crown falls outside the ambient plate and burns against the starfield
     (see the WALL.sideCap note).

     ONE RING, ONE WIDTH — CORRIDORS INCLUDED (2026-07-28, Andrew on a vertical hallway between two
     rooms: "can we add walls properly to the hallways?"). This used to shrink to 0.6 for corridors
     "the same way corUp < up", and the two are NOT the same knob. `corUp` is how far a wall is
     STOOD UP, a real style choice: a lower corridor reads as a tunnel, a taller room as a hall.
     `sideCap` is how WIDE that wall's top surface is — i.e. how thick the bulkhead is — and a
     hallway's bulkhead is the same slab of station as the room's it connects. Shrinking it bought
     no tunnel read at all; it just made the one surface that DEFINES a wall from directly above
     three pixels of near-nothing, so a hallway read as a dark slot you look through while the rooms
     either side had obvious standing walls. Worse, the ring visibly STEPPED 5→3 at every junction,
     which is the same "the crown stops here" failure the corners had. A wall's height may differ
     between space types; its top surface may not. */
  const sideCapW = () => Math.max(2, Math.min(pad - 1, Math.round(WALL.sideCap)));

  /* WHERE A CORNER ARC'S CENTRE SITS. Bottom corners: the chamfer's own centre — the outline is
     the plain quarter circle and this is a no-op. Top corners: moved UP so the arc's topmost point
     lands on the straight north wall's outline, i.e. `centre = thatLine + HR`. DERIVED, not tuned,
     and derived at BOTH ends at once — the arc's leftmost point is then at `ax - HR = X - pad`,
     which is exactly the e/w wall's outer edge. Circle tangents there are vertical and at the top
     horizontal, so the arc leaves one straight wall and meets the other with no kink at either end,
     for any WALL.up. Clamped at `ay`: a wall with no rise keeps the plain flat corner rather than
     inventing a lift below it (reachable via the crtlab 'Flat (old)' preset; corridors sat here
     while corUp was 0, though they carry no chamfers of their own either way). */
  const cornerArcCy = (kind, ay, Y, HR, room) => {
    if (kind !== 'tl' && kind !== 'tr') return ay;
    const up = Math.round(room ? WALL.up : WALL.corUp);
    if (up <= 0) return ay;
    return Math.min(ay, Y - up - Math.max(2, Math.round(WALL.capH)) - 2 + HR);
  };

  /* THE CROWN-WIDTH EASE. A wall's top surface is `capW` wide where it is read from directly above
     (every e/w/s straight) and `capH` where it has been stood up and is read as a face (the north
     straight); around a chamfer it crosses between the two. It used to ease to NOTHING and dim out,
     because at the side end there was no side crown to hand off to — a cap kept at full thickness
     over a wall receded to zero read as a bright bar ruled across the corner ("the thick diagonal
     lines", 2026-07-25). Now the ease runs INTO that crown. The law both halves of that history
     teach: the cap must never be wider than the surface it crowns at either end of the arc. */
  const crownEase = (tt, capW, capFar) => Math.max(1, Math.round(capW + (capFar - capW) * tt));

  /* WHAT THE CROWN NARROWS TO AT THE FAR END OF A CORNER ARC — i.e. the width of whatever straight
     wall waits there. Only a TOP corner ends on an extruded wall, whose crown is genuinely
     foreshortened to capH; a BOTTOM corner joins two walls that are both read from straight above,
     so both ends are capW and the ring must hold ONE width the whole way round.
     It taper-pinched to capH at the bottom two for a while, which put a 5 -> 3 -> 5 waist at exactly
     the corner — the ring visibly thinning right where the eye is following it round (Andrew:
     "lets perfect the corners on the bottom"). A constant-width band is what reads as a turn. */
  const cornerCapFar = (kind, capW, capH) => (kind === 'tl' || kind === 'tr') ? capH : capW;

  /* ---------- THE NEARER WALL OWNS THE VOID IT STANDS IN (2026-08-13) ----------
     Where two footprints sit a tile or two apart, BOTH of them extrude into the sliver between: a
     corner's shell hangs `pad` past its own tile, and the room to the SOUTH stands its tall north
     face up into the very same pixels. Every straight wall is painted before every chamfer, so the
     corner — which is the FARTHER of the two — was flattening the nearer wall's face under a bright
     crown bar that then stopped dead at the deck. Andrew circled exactly that: "the wall texture as
     it curves doesnt connect to the next wall ... it just continues on and gets cut off", and
     circled it a second time one room over, because that room has the shape on BOTH sides.

     This is the depth law the chamfer/chamfer paint order already follows (2026-08-11: "south paints
     last, same as prop y-sort"), extended to the case it never covered — a corner against a STRAIGHT
     wall. Nothing is left unpainted by the clip: the nearer wall has already drawn those rows in
     full, which is precisely why it may keep them.

     `nearerNorthTop` answers, for a tile column, the first bake row owned by a tall north face SOUTH
     of row `ccy` — Infinity when there is none, which is the overwhelmingly common case and costs
     one Map miss. */
  let extNByCol = null;
  const northClaimTop = (tx, ty) => {
    const z = G.zoneGrid[G.idx(tx, ty)];
    const up = Math.max(0, Math.round(G.isCorridor(z) ? WALL.corUp : WALL.up));
    // up === 0 is the legacy short-wall branch: it stands nothing up, it only caps the seam.
    if (up <= 0) return ty * T - (G.isCorridor(z) ? 2 : 4);
    return ty * T - up - Math.max(2, Math.round(WALL.capH)) - 2;   // the dark hull lip above the crown
  };
  function nearerNorthTop(tx, ccy) {
    if (!extNByCol) {
      extNByCol = new Map();
      for (const k of extN) {
        const i = k.indexOf(','), x = +k.slice(0, i), y = +k.slice(i + 1);
        const a = extNByCol.get(x); if (a) a.push(y); else extNByCol.set(x, [y]);
      }
      for (const a of extNByCol.values()) a.sort((p, q) => p - q);
    }
    const a = extNByCol.get(tx);
    if (!a) return Infinity;
    for (const ty of a) if (ty > ccy) return northClaimTop(tx, ty);
    return Infinity;
  }

  /* THE CORNER'S SHARE OF THE CROWN RING. On the straights the wall's lit top surface is a rect;
     around a chamfer it is the band just inside the station's own outline, and without it the ring
     broke at all four corners — which is exactly the "cuts off as if there's only a back wall"
     read, because the two TOP corners are where the eye follows the bright line and loses it.

     ---- THE OUTLINE IS ONE CIRCLE, AND A TOP CORNER LIFTS IT RIGIDLY (2026-07-27) ----
     Two rounds of this were wrong, and both failures are worth keeping because both are easy to
     walk back into.

     ROUND 1 — TWO PROFILES. The flat ring followed the hull curve while a separate column sweep
     rose 0 → WALL.up across only the DECK curve's columns, and the hull reaches `pad` further out
     than that sweep ever began. The outline stepped inward where the sweep started, then kinked
     onto a much steeper staircase. Two curves meeting at an angle is not a corner, it is a notch.

     ROUND 2 — ONE PROFILE, BUT SHEARED. Displacing the ring by a per-column EASED amount is a
     shear, and a sheared circle is not a circle: its curvature piles up where the ease is steepest.
     Andrew, tracing the arc he wanted over a screenshot: "it needs to perfectly curve at the top
     left and the top right the same way it does on the bottom." An ease cannot do that, however
     smooth the easing function is. LAW: NEVER EASE THE OUTLINE ITSELF.

     What is actually true: the wall's top surface is the footprint ring translated up-screen by the
     wall's height, and a RIGID TRANSLATION PRESERVES A CIRCLE. So the outer boundary here is the
     same radius-HR quarter circle the bottom corners use, with its centre moved up to `cy` — and
     the region it vacates is simply wall FACE, which is what standing the wall up exposes.

     `cy` is DERIVED so both ends land tangentially, which is what makes the join invisible:
       · centre y = (the straight north wall's outline top) + HR, so the arc's topmost point sits
         exactly on that line with a HORIZONTAL tangent;
       · the arc's leftmost point is then at ax - HR = X - pad, which IS the e/w wall's outer edge,
         with a VERTICAL tangent — so it leaves the side wall without a kink.
     Below that leftmost point the outline is simply the vertical run at ax - HR, which is how the
     ring crosses the chamfer tile and reaches the straight side wall underneath.

     Only the LADDER WIDTH eases (crownEase, capW → capH), never the boundary: a top surface really
     is foreshortened where you see it edge-on. Bottom corners pass cy = ay and are unchanged. */
  /* ONE SLICE OF THE CORNER'S TALL FACE — the back wall, curving.

     THE CORNER FACE IS THE SAME SURFACE AS THE STRAIGHT NORTH FACE (2026-08-05, Andrew: "it should
     look like the actual WALL on the back wall, it should look like that wall is curving"). At a top
     corner the lifted crown ring vacates a region, and that region is the north wall's own face
     coming round the bend — `bakeTallNorthFace` hands the straight version to WALL_RECIPES, while
     this one was a flat `pal.face` fill. So the back wall visibly curved and went blank doing it.

     THE MAPPING IS THE WHOLE TRICK, and it is the same one the hull's contour uses: DEPTH IS
     MEASURED INWARD FROM THE CROWN. On the straight wall that measure is height down the face; round
     the arc it is distance in from the wall's top. Under it the two families of mark transform
     correctly and automatically:
       · DOWN-wall marks (the lit top course, WAINSCOT's dado rail, SERVICE's grain) are constant
         depth — so they become CONCENTRIC bands that bend with the wall;
       · ALONG-wall marks (RIBBED's ribs, PLATING's plate seams) are constant along-position — so
         they become RADIAL SPOKES, spaced by ARC LENGTH so they neither bunch nor stretch.
     `deepRuns` are FRACTIONS of the face depth, not pixels: the face is ~23px deep at the top of the
     arc and a couple of px at its foot, and a rail pinned to an absolute depth would slide off the
     wall as it narrows. */
  function cornerFaceSlice(put, pal, ed, strip, map, alongWorld, horiz, fixed, d0, len, step, s, sample = 1) {
    if (len <= 0) return;
    if(sample < 1 && strip && strip.hi) {
      // A single dense strip patch per row avoids thousands of tiny canvas calls.
      const span=Math.ceil(len/sample)*sample,lo=step>0?d0:d0-span+sample;
      if(horiz)put(lo,fixed,span,sample,pal.face,map);
      else put(fixed,lo,sample,span,pal.face,map);
      return;
    }
    const base = ed.glass ? U.shade(pal.base, -0.55) : pal.face;
    const spoke = !strip && ed.pitch > 0 && (((Math.round(s) % ed.pitch) + ed.pitch) % ed.pitch) === 0;
    for (let i = 0; i < len; i += sample) {
      let c;
      if (strip) {
        /* THE WALL'S OWN PIXELS, addressed in POLAR rather than per-slice.
           Taking (along, depth) from the SLICE meant the whole run shared one along-value and the
           depth ran with the slice index — fine on its own, but the two duals point those axes
           different ways, so at the 45° handoff the texture flipped orientation and stepped. Andrew
           circled exactly that seam. Computing both from the pixel's own radius and angle makes the
           mapping rotationally exact and identical either side of the handoff, so there is nothing
           left for the duals to disagree about. */
        const px0 = d0 + step * i;
        const m = map(horiz ? px0 : fixed, horiz ? fixed : px0);
        c = stripAt(strip, m.a, m.d);
        if (c === null) {
          /* A WINDOW DOES NOT TURN A CORNER (2026-08-13).
             A null sample means the strip is transparent there, and on a VIEWPORT wall that is the
             glass itself. Sampling it round the bend punched the window through the corner and the
             starfield showed where the structure should be — Andrew's "fill in the textures". A
             corner is where the hull turns; it is solid by construction, and the flat run is the
             only place a window belongs. So the corner never leaves a hole: it falls back to the
             wall's OWN face ladder — pal.face, not the glass tone `base` carries — which is what the
             headless path paints, so the strip's marks now sit ON a wall rather than instead of one.
             This is also what the old code accidentally did: its depth clamped to 0, i.e. the solid
             row above the glass. Same intent, minus the flat slab. */
          const tt = len <= 1 ? 0 : i / (len - 1);
          c = U.shade(pal.face, 0.14 - 0.34 * tt);
        }
      } else {
        // headless fallback (no getImageData): the authored approximation, kept so both bake paths
        // still agree with each other and the mock renders something deterministic.
        const t = len <= 1 ? 0 : i / (len - 1);
        c = U.shade(base, 0.14 - 0.34 * t);
        for (const [f, lift] of (ed.deepRuns || [])) if (Math.round(f * (len - 1)) === i) c = U.shade(base, lift);
        if (ed.grain && i > 1 && i % ed.grain === 0) c = U.shade(base, -0.12);
        if (spoke) c = U.shade(base, ed.joint == null ? -0.30 : ed.joint);
        else if (ed.speck && h2(fixed, i, 'wedge') % 3 === 0) c = U.shade(base, 0.16);
      }
      const px = d0 + step * i;
      if (horiz) put(px, fixed, sample, sample, c, map); else put(fixed, px, sample, sample, c, map);
    }
  }

  // `shellEdge` is the owning room's exterior tone — the single pixel of shell outside the ring,
  // the arc's counterpart of the straight walls' outer hull band (see the note in bakeWalls).
  function bakeCornerCrown(b, pal, ed, strip, kind, X, Y, ax, ay, Rc, HR, capW, capFar, cy, record, shellEdge) {
    const sample = remastered() && strip && strip.hi ? 1 / 8 : 1;
    const snap = value => Math.round(value / sample) * sample;
    const A = CORNER[kind], phaseX = wallPhase('x'), phaseY = wallPhase('y');
    const outX = A.cx ? -1 : 1, outY = A.cy ? -1 : 1;      // which way is "away from the room"
    // the ring may hang past the tile into the VOID (that is where every wall's height lives) but
    // never into the tile behind it, which is this room's own walkable floor.
    /* HALF-OPEN VS INCLUSIVE — the one-pixel jog. A footprint plate spans [c - pad, c + pad), so its
       LAST painted row/column is `c + pad - 1`, while the circle crossing `round(centre + HR)` is
       the first pixel PAST the art. On the -ve side (west/north) `centre - HR` already lands on the
       first painted pixel and the two agree; on the +ve side (east/south) the ring sat one pixel
       proud of the plate and its whole ladder shifted with it, so a bottom corner met the south
       straight's crown one row low. The hull rim walk has always carried the same `ex - 1`
       correction — the ring simply did not. Keep them together. */
    const xLo = outX < 0 ? Math.round(ax - HR) : X, xHi = outX < 0 ? X + T : Math.round(ax + HR);
    const yLo = outY < 0 ? Math.round(cy - HR) : Y, yHi = outY < 0 ? Y + T : Math.round(cy + HR);
    const lit = shade(pal.cap, 0.30), seam = shade(pal.cap, -0.45);
    const ccy = Math.round(Y / T);
    const put = (x, y, w, h, c, interior = false, textureMap = null) => {
      const x0 = Math.max(xLo, x), x1 = Math.min(xHi, x + w);
      const y0 = Math.max(yLo, y), y1 = Math.min(yHi, y + h);
      if (x1 <= x0 || y1 <= y0) return;
      /* A NEARER WALL OWNS THE VOID IT STANDS IN — see nearerNorthTop. Columns sharing a limit are
         filled as one rect, so the common case (nothing standing south of this corner) is the single
         fillRect it always was, and crownRects/record only ever record pixels actually painted —
         a mask that disagrees with the painter is the leaked-ambient class of bug. */
      // (grouped by the limit as it CUTS this rect: a wall standing below the rect cuts nothing, so it is the same as none —
      // a far room's north wall in the same columns used to split the rect, and the split rect drew different pixels)
      for (let cx0 = x0; cx0 < x1; ) {
        const lim = Math.min(y1, nearerNorthTop(Math.floor(cx0 / T), ccy));
        let cx1 = Math.min(x1, cx0 + sample);
        while (cx1 < x1 && Math.min(y1, nearerNorthTop(Math.floor(cx1 / T), ccy)) === lim) cx1 = Math.min(x1, cx1 + sample);
        const yEnd = lim;
        if (yEnd > y0) {
          b.fillStyle = c;
          if (!missesCanvas(cx0, y0, cx1, yEnd)) {
            b.fillRect(cx0, y0, cx1 - cx0, yEnd - y0);
            if (c === pal.cap) crownMachining(b, cx0, y0, cx1 - cx0, yEnd - y0, c, w > h, pal.trim);
            if (textureMap && strip && strip.hi)
              IndustrialTextures.wallPatch(b, cx0, y0, cx1 - cx0, yEnd - y0, strip, textureMap);
          }
          // Record the face AFTER clipping to the silhouette and nearer walls.
          // A raised corner is an interior wall, even above the floor footprint.
          if (interior) cornerFaceRects.push([cx0, y0, cx1 - cx0, yEnd - y0]);
          // ...and where this corner rises over another room's floor it stands in front of what is there, as the straight
          // face beside it does (occludeFloorBehind)
          if (outY < 0 && y0 < Y) { const occ = cornerOver(X, Y, xLo, xHi, yLo); if (occ) occ.rects.push([cx0, y0, cx1 - cx0, Math.min(yEnd, Y) - y0]); }
          // the ring's crown tones join the straights' in the ambient cut — a corner that stayed
          // under full ambient beside a lifted straight would be the same inversion, just localised.
          if (c === pal.cap || c === lit) crownRects.push([cx0, y0, cx1 - cx0, yEnd - y0]);
          if (record) for (let ix = cx0; ix < cx1; ix++) { const p = record.get(ix); if (p === undefined || y0 < p) record.set(ix, y0); }
        }
        cx0 = cx1;
      }
    };
    const putFace = (x, y, w, h, c, map) => put(x, y, w, h, c, true, map);
    /* the 45° split between the two duals — where the profile's own reach equals the distance along
       it, i.e. rad·2^(-1/n). At n = 2 that is the circle's HR/√2, written verbatim; at n = 1 (the
       shipped chamfer) it is HR/2, and using the circle's split there handed a slab of the chamfer
       to the wrong walk. */
    const K = cornerExp() === 2 ? HR * Math.SQRT1_2 : HR * Math.pow(2, -1 / cornerExp());
    /* arc length of a point on the ring, measured from the corner's horizontal. Both duals feed the
       SAME measure, so the pattern runs unbroken across the 45° handoff between them. */
    const sOf = (px, py) => HR * Math.atan2(Math.abs(py + sample / 2 - cy), Math.abs(px + 0.5 - ax));
    /* ...and the WORLD along-coordinate that arc length corresponds to. The arc's north end sits at
       x = ax and is where the straight north wall takes over, so alongWorld is anchored there and
       walks outward by arc length — which is what carries the wall's pattern round the bend at its
       true spacing and lands it in phase with the straight wall it leaves. */
    const arcEnd = HR * Math.PI / 2;
    const alongOf = (px, py) => ax + outX * (arcEnd - sOf(px, py));
    /* POLAR ADDRESS of any face pixel: how far round the arc it sits (which is the along-coordinate
       the straight wall would have there) and how far in from the crown (which is its depth down the
       face). `capW` is the crown's own width; the face begins one seam row inside it. Both fall
       straight out of the pixel's radius and angle, so the row walk and the column walk agree
       exactly where they overlap. */
    const faceMap = (px, py) => {
      const dx = px + 0.5 - ax, dy = py + 0.5 - cy;
      const ang = Math.atan2(Math.abs(dy), Math.abs(dx));
      const r = cornerNorm(dx, dy);
      const w = crownEase(Math.min(1, (HR * ang) / arcEnd), capW, capFar);
      /* DEPTH IS MEASURED IN THE PROFILE'S OWN NORM (cornerNorm), not as a Euclidean radius: the
         face's concentric bands have to run PARALLEL to the edge they hang off, and on a chamfer a
         circle's radius crosses that edge at every angle but 0 and 90. Identical at n = 2.
         ALONG IS THE PIXEL'S OWN WORLD X — the BACK WALL'S axis — not arc length.
         Arc length is the truer surface coordinate and it is what the hull's skirt uses, but here it
         aliases badly: `a = HR·ang` makes the marks RADIAL, so they converge as the radius falls and
         at the inner edge a 4px material (RIBBED) lands ~2.5px apart and beats into a checkerboard.
         World x advances exactly one unit per pixel at every depth, so it cannot beat — and at the
         north join it IS the back wall's own coordinate, which makes that seam literally disappear.
         The cost is the far end of the arc, where the pattern foreshortens instead of holding its
         spacing; that reads as the wall turning away from you, and it is the end Andrew explicitly
         deprioritised ("focus on blending with the back wall mainly").
         Depth stays radial: it is what carries the courses and rails round as concentric bands. */
      const depth = (HR - 2 - w) - r;
      return { a: px + phaseX, d: Math.max(0, strip && strip.hi ? depth : Math.floor(depth)) };
    };
    /* the DECK's own curve is the inner limit for the face fill — everything from the ladder down
       to it is wall face. Same centre and rounding convention as the deck cut itself, so the face
       stops exactly where the floor starts. */
    const deckXAt = py => {
      const ady = Math.abs(py + sample / 2 - ay);
      if (ady >= Rc) return null;
      const d = cornerReach(Rc, ady);
      return outX < 0 ? snap(ax - d) : snap(ax + d);
    };
    const deckYAt = ix => {
      const adx = Math.abs(ix + sample / 2 - ax);
      if (adx >= Rc) return null;
      const d = cornerReach(Rc, adx);
      return outY < 0 ? snap(ay - d) : snap(ay + d);
    };
    // ROW dual — the steep stretch (and the vertical run below it), where the ring hands off to
    // the e/w wall. A row walk lays a HORIZONTAL span, which is ACROSS the outline only here.
    for (let py = yLo; py < yHi; py += sample) {
      const t = outY < 0 ? cy - (py + sample / 2) : (py + sample / 2) - cy;    // distance along the lift axis
      if (t >= HR) continue;                                      // past the top of the arc
      if (t > K) continue;                                        // shallow — the column dual owns it
      // below the arc's widest point the outline is simply the straight run at the e/w wall's edge
      const off = t <= 0 ? HR : cornerReach(HR, t);
      const ex = outX < 0 ? snap(ax - off) : snap(ax + off) - sample;   // -1: see the half-open note above
      const w = crownEase(Math.max(0, t) / HR, capW, capFar);
      const dx = deckXAt(py), inner = dx == null ? (outX < 0 ? X + T : X - 1) : dx;
      /* THE ARC'S DEPTH MEASURE ENDS WITH THE ARC (2026-08-13).
         Past the centre line the outline is the constant straight-run `off`, but faceMap kept
         measuring depth RADIALLY from the lifted centre `cy` — so outline and measure disagree by
         exactly |dy|, and the first |dy| pixels of every such row fall outside the profile and clamp
         to depth 0. Clamped pixels all sample the SAME top row of the strip, so the run came out as
         flat fill widening as |dy| grows: a solid wedge hanging under the curve. That is the
         "triangle flap" Andrew circled — not a surface, but the depth measure running off the end of
         its own profile.
         Dropping the face outright is wrong too (it punches a hole: nothing else paints these rows,
         which are the lifted ramp ABOVE the wall's own tiles). What they actually are is the e/w
         STRAIGHT wall, so they take that wall's addressing — along = world y, depth = rows under the
         crown, capped at FACEW — which is exactly what bakeSideFace samples. The ring's tail is then
         the same material, at the same depth, as the wall it runs into. */
      const onArc = t > 0;
      const fs = outX < 0 ? ex + 2 + w : ex - 2 - w;                       // depth 0: the row just inside the crown
      const room = outX < 0 ? inner - fs : (ex - 1 - w) - inner;
      const len = Math.max(0, onArc ? room : Math.min(room, FACEW));
      const map = onArc ? faceMap : ((px) => ({ a: py + phaseY, d: Math.abs(px - fs) }));
      if (outX < 0) {
        put(ex, py, 1, sample, shellEdge);                                             // the shell's own edge
        put(ex + 1, py, w, sample, pal.cap); put(ex + 1, py, 1, sample, lit);            // the lit top surface
        // face, down to the deck — depth 0 sits just inside the crown, so the material curves with it
        cornerFaceSlice(putFace, pal, ed, strip, map, alongOf(ex, py), true, py, fs, len, 1, sOf(ex, py), sample);
        put(ex + 1 + w, py, 1, sample, seam);
      } else {
        // the lit edge is the crown's OUTERMOST row, i.e. ex - 1 here — putting it on `ex` paints
        // over the shell edge and rules a near-white line along the station's own silhouette.
        put(ex, py, 1, sample, shellEdge);
        put(ex - w, py, w, sample, pal.cap); put(ex - 1, py, 1, sample, lit);
        cornerFaceSlice(putFace, pal, ed, strip, map, alongOf(ex, py), true, py, fs, len, -1, sOf(ex, py), sample);
        put(ex - 1 - w, py, 1, sample, seam);
      }
    }
    // COLUMN dual — the shallow stretch, where the ring hands off to the n/s wall.
    for (let ix = xLo; ix < xHi; ix += sample) {
      const adx = Math.abs(ix + sample / 2 - ax);
      if (adx >= K) continue;                                     // steep — the row dual owns it
      const s = cornerReach(HR, adx);
      const ey = outY < 0 ? snap(cy - s) : snap(cy + s) - sample;       // -1: see the half-open note above
      const w = crownEase(s / HR, capW, capFar);
      const dy = deckYAt(ix), inner = dy == null ? (outY < 0 ? Y + T : Y - 1) : dy;
      /* A STANDING FACE IS ADDRESSED LIKE A STANDING FACE (2026-08-13).
         On a TOP corner the arc's centre is LIFTED clear of the tile (cornerArcCy), so walking down
         this column moves AWAY from that centre: the polar radius grows, and faceMap's depth —
         (HR-2-w) - r — therefore SHRINKS the further down the wall you go, peaking at the centre row
         and clamping to 0 below it. The face is 22px tall and the ring's profile only 13px deep, so
         most of every column came out as one repeated strip row: the big flat triangle.
         Depth down a standing face is not a radius, it is a ROW COUNT — the same thing
         bakeTallNorthFace shows on the wall right beside it. Addressing it that way (along = world x,
         depth = rows under the crown) is what makes the corner and the wall one continuous surface.
         Bottom corners keep the polar measure: cy === ay there, the face is short, and the concentric
         bands are the whole point of the curve. */
      const fsY = outY < 0 ? ey + 2 + w : ey - 2 - w;
      const cMap = cy === ay ? faceMap : ((px, py) => ({ a: px + phaseX, d: Math.abs(py - fsY) }));
      if (outY < 0) {
        put(ix, ey, sample, 1, shellEdge);
        put(ix, ey + 1, sample, w, pal.cap); put(ix, ey + 1, sample, 1, lit);
        cornerFaceSlice(putFace, pal, ed, strip, cMap, alongOf(ix, ey), false, ix, ey + 2 + w, Math.max(0, inner - (ey + 2 + w)), 1, sOf(ix, ey), sample);
        put(ix, ey + 1 + w, sample, 1, seam);
      } else {
        put(ix, ey, sample, 1, shellEdge);
        put(ix, ey - w, sample, w, pal.cap); put(ix, ey - 1, sample, 1, lit);   // outermost crown row, not the shell edge
        cornerFaceSlice(putFace, pal, ed, strip, cMap, alongOf(ix, ey), false, ix, ey - 2 - w, Math.max(0, (ey - 1 - w) - inner), -1, sOf(ix, ey), sample);
        put(ix, ey - 1 - w, sample, 1, seam);
      }
    }
  }

  function bakeWalls(b) {
    for (const e of edges) {
      if (tileCulled(e.x, e.y)) continue;   // see A CHUNK PAINTS ONLY WHAT CAN REACH IT
      const X = e.x * T, Y = e.y * T;
      // a doorway gets its sill; an OPEN JOIN gets nothing at all — see "A THRESHOLD IS A HOLE IN
      // A WALL". Painting a track down a seam with no wall on it is what put a bar between two
      // rooms that are one space.
      if (e.door) {
        // same-deck doorways carry no track either — the floor continues through (see deckContinues)
        const dx = e.side === 'w' ? -1 : e.side === 'e' ? 1 : 0, dy = e.side === 'n' ? -1 : e.side === 's' ? 1 : 0;
        if (!e.open && !deckContinues(e.x, e.y, e.x + dx, e.y + dy)) bakeThreshold(b, e, X, Y, G.zoneGrid[G.idx(e.x + dx, e.y + dy)]);
        continue;
      }
      const fw = e.room ? FACEW : 2, out = e.room ? 4 : 2, face = e.room ? NFACE : 5;
      const dep = fw + 1;
      // the SIDE faces (s/w/e) and interior seams carry the room's own wall tone too — otherwise a
      // cobalt room's tall north wall would meet three brown-grey walls at its corners. As of
      // 2026-08-05 they carry its MATERIAL as well, via bakeSideFace — see the ladder note there.
      const pal = wallPal(e.z), wallFace = pal.face, wallTop = pal.top, mat = wallMatOf(e.z);
      /* THE BAND OUTSIDE THE CROWN IS THE SHELL, NOT THE WALL (2026-08-06). Every exterior edge
         below used to fill it with the module constant `wallDk`, and that band is `pad` wide by
         contract — exactly the width of the hull plate. So it covered the plate, its dressing and
         its rim on the north, east and west, and a room's chosen skin survived only on the SOUTH,
         where the skirt hangs below the silhouette and no wall band reaches. Diffing an un-clad
         bake against a TIMBER one showed it exactly: 4882 changed pixels, every one of them in the
         47 rows at the bottom of the room, and not one anywhere else.
         That is what Andrew was looking at — "there is still the previous textures present on some
         shells, and there is also no way to change it". There was not: three sides of every room on
         every station were painted from a constant no menu could reach. */
      const shellEdge = hullEdge(e.z);
      // the same strip the tall face and the corner sample — one picture across all three surfaces
      const eStrip = faceStrip(mat, pal, Math.max(0, Math.round(e.room ? WALL.up : WALL.corUp)) + face);
      /* A SIDE WALL IS SEEN AS ITS TOP SURFACE, and that surface is a BAND, not a line.
         THE CROWN IS A RING, NOT A BACK WALL (2026-07-27, Andrew, tracing the missing left edge in
         a screenshot: "it seems to cut off as if there's only a back wall ... on the left and right
         side there doesn't really feel like there's a real wall there"). Only the north wall is
         extruded up-screen, so it is the only one whose HEIGHT you can read directly; every other
         wall is seen from straight above and is read ENTIRELY by its lit top surface. That surface
         used to be 3px of `shade(base,-0.22)` — DARKER than the deck it encloses — fronting 9px
         of global near-black hull, so the bright crown that defines a wall at any zoom simply
         STOPPED at the two top corners and the e/w sides read as "the floor ends here".
         The fix is not more contrast, it is the SAME LADDER bakeTallNorthFace paints, read outward
         instead of upward, so one continuous top surface runs the whole silhouette:
             contact seam (darkest) · inner face · dark under-seam · CROWN · lit outer edge · hull
         Nothing spikes above its neighbours — the -0.22 crest's original complaint (a bright 1px
         divider column, 2026-07-24) is avoided because the crown is a WIDE band with its highlight
         on the outer edge, where the hull is, not stranded in the middle of the wall. */
      const crownLit = shade(pal.cap, 0.30), crownSeam = shade(pal.cap, -0.45);
      const cw = sideCapW();
      // walls only extrude OUTSIDE the tile when the neighbour is void. Interior boundaries
      // (a non-door seam to another zone) draw the face only, so the wall never smears onto
      // an adjacent room/corridor floor (v7 render.js parity).
      if (e.side === 'n') {
        if (e.exterior) { bakeTallNorthFace(b, e, X, Y); continue; }
        // interior north seam: depth runs DOWN from the tile's top edge (the wall's top is up-screen)
        bakeSideFace(b, pal, mat, X, Y, T, face, 'y', 1, eStrip);
        b.fillStyle = wallTop; b.fillRect(X, Y + face, T, 1);
        b.fillStyle = 'rgba(255,255,255,0.05)'; b.fillRect(X, Y, T, 1);
      } else if (e.side === 's') {
        // the south wall is seen as its TOP surface plus the shadow it drops onto the deck in
        // front of it — same contact-seam law as the north face, mirrored. Its top surface can
        // only ever hang SOUTH of the tile: extruding it toward the viewer like the north wall
        // would bury the walkable row in front of it.
        /* ...AND THE CONTACT SHADOW IS NOW A DIAL, DEFAULTING OFF (2026-08-10). Andrew, circling the
           foot of a room and then again after the deck's transverse seam was cut: "remove the black
           line on the bottom". This band is it — `FACEW` rows of -0.62..-0.46 running the full width
           of every room, the darkest thing on the deck, and the ONE dark cue here that no DEPTH dial
           could reach. At the station's zoom it does not read as a shadow pooling under a wall, it
           reads as a black rule drawn across the bottom of the room, with the lit crown right under
           it making the contrast worse. The crown already separates deck from shell — it is a bright
           band against a dark one, which is all the seating the edge needs.
           `DEPTH.southFoot` keeps the old band one slider away (1 = the shipped sliver). */
        const sf = Math.max(0, DEPTH.southFoot);
        if (sf > 0.001) b.fillStyle = shade(pal.base, -0.62 * sf), b.fillRect(X, Y + T - dep, T, 1);
        /* THE SOUTH WALL HAS NO VISIBLE INNER FACE (2026-08-05, Andrew: "we need to remove the wall
           on the bottom it doesnt make sense to be there due to the angle").
           The camera sits above and SOUTH. That is what lets you see the north wall's inner face at
           all, and by the same geometry it is what forbids the south wall's: that face points north,
           away from you. All you can see of the south wall is its TOP — the crown hanging below the
           tile — and its OUTER face, which is the hull skirt.
           This is the standard open-box convention and it is now consistent: north, east and west
           show their inner faces, the wall nearest the camera is cut away. The sliver inside the tile
           is therefore a CONTACT SHADOW, not a surface — darkest where the deck meets the wall's
           base, easing as it approaches the crown. It always was a flat dark sliver; giving it the
           material made it start asserting a face that cannot be there, which is what showed. */
        if (sf > 0.001) {
          const rows = Math.max(1, Math.round(fw * Math.min(1, sf)));
          for (let i = 0; i < rows; i++) {
            b.fillStyle = shade(pal.base, (-0.62 + 0.16 * (rows <= 1 ? 1 : i / (rows - 1))) * Math.min(1, sf));
            b.fillRect(X, Y + T - rows + i, T, 1);
          }
        }
        if (e.exterior) {
          b.fillStyle = shellEdge; b.fillRect(X, Y + T, T, Math.max(out, cw + 2));   // outer hull band
          crownPlate(b, X, Y + T + 1, T, cw, pal.cap, false, pal.trim);                                 // the wall's LIT TOP SURFACE
          crown(b, X, Y + T + cw, T, 1, crownLit);                                // lit outer edge
          b.fillStyle = crownSeam; b.fillRect(X, Y + T, T, 1);                    // dark seam under the crown
        } else {
          b.fillStyle = shade(pal.base, -0.22); b.fillRect(X, Y + T - fw, T, 2);   // interior seam keeps the quiet crest
        }
      } else if (e.side === 'w') {
        b.fillStyle = shade(pal.base, -0.62); b.fillRect(X + fw, Y, 1, T);      // contact seam onto the deck
        bakeSideFace(b, pal, mat, X, Y, fw, T, 'x', 1, eStrip);        // west: crown is to the LEFT, so depth grows with x
        if (e.exterior) {
          const side = Math.max(out, cw + 2, Math.round(WALL.side));   // the hull band under the crown — one width, corridors included (see sideCapW)
          b.fillStyle = shellEdge; b.fillRect(X - side, Y, side, T);       // outer hull band — the ROOM'S shell
          b.fillStyle = 'rgba(0,0,0,0.35)'; b.fillRect(X - side, Y, 1, T);
          crownPlate(b, X - 1 - cw, Y, cw, T, pal.cap, true, pal.trim);                         // the wall's LIT TOP SURFACE
          crown(b, X - 1 - cw, Y, 1, T, crownLit);                         // lit outer edge
          b.fillStyle = crownSeam; b.fillRect(X - 1, Y, 1, T);             // dark seam under the crown
        }
      } else {
        b.fillStyle = shade(pal.base, -0.62); b.fillRect(X + T - dep, Y, 1, T);
        bakeSideFace(b, pal, mat, X + T - fw, Y, fw, T, 'x', -1, eStrip);   // east: crown is to the RIGHT — depth reversed
        if (e.exterior) {
          const side = Math.max(out, cw + 2, Math.round(WALL.side));   // the hull band under the crown — one width, corridors included (see sideCapW)
          b.fillStyle = shellEdge; b.fillRect(X + T, Y, side, T);
          b.fillStyle = 'rgba(0,0,0,0.35)'; b.fillRect(X + T + side - 1, Y, 1, T);
          crownPlate(b, X + T + 1, Y, cw, T, pal.cap, true, pal.trim);
          crown(b, X + T + cw, Y, 1, T, crownLit);
          b.fillStyle = crownSeam; b.fillRect(X + T, Y, 1, T);
        }
      }
    }
  }

  // A north-facing room wall rises above the deck. Its corridor opening needs
  // two splayed return faces down that full height, not the corridor's short
  // side rails carried straight through the wall. Derive runs from real doors.
  function bakeCorridorMouths(b) {
    const rows = new Map();
    for (const e of edges) {
      if (e.side !== 'n' || !e.room || !e.door || e.open) continue;
      const other = G.zoneGrid[G.idx(e.x, e.y - 1)];
      if (!G.isCorridor(other)) continue;
      const key = e.z + ',' + e.y;
      if (!rows.has(key)) rows.set(key, []);
      rows.get(key).push(e);
    }
    for (const row of rows.values()) {
      row.sort((a, b) => a.x - b.x);
      for (let i = 0; i < row.length;) {
        const first = row[i]; let last = first;
        while (++i < row.length && row[i].x === last.x + 1) last = row[i];
        const x0 = first.x * T, x1 = (last.x + 1) * T, Y = first.y * T;
        const up = Math.max(0, Math.round(WALL.up)); if (up < 4) continue;
        const top = Y - up, foot = Y + NFACE, capH = Math.max(2, Math.round(WALL.capH));
        const reach = Math.min(6, Math.max(1, Math.floor((x1 - x0 - 8) / 2)));
        const pal = wallPal(first.z), industrial = remastered() && !pal.trim;
        const occlusion = { x: x0 - T * 2, y: top - capH, w: x1 - x0 + T * 4, h: foot - top + capH + 1, sortY: foot + 0.5, rects: [] };
        // Include the solid wall shoulders too: hiding an arm behind the jamb
        // must not leave it visible again on the wall immediately beside it.
        for (const e of edges) {
          if (e.z !== first.z || e.y !== first.y || e.side !== 'n' || e.door) continue;
          const x = e.x * T;
          if (x < occlusion.x || x >= occlusion.x + occlusion.w) continue;
          const y = e.exterior ? top - capH : Y;
          occlusion.rects.push([x, y, T, foot - y + 1]);
        }
        // The room face now owns the old corridor crown pixels beside the
        // opening. Leaving those crown records behind makes dark vertical bars
        // in the lighting mask even after the wall art painted over the rails.
        const lx = x0 - sideCapW() - 2, rx = x1 + sideCapW() + 2;
        crownRects = crownRects.flatMap(([x, y, w, h]) => {
          const ax = Math.max(x, lx), ay = Math.max(y, top), bx = Math.min(x + w, rx), by = Math.min(y + h, foot + 1);
          if (ax >= bx || ay >= by) return [[x, y, w, h]];
          const keep = [];
          if (y < ay) keep.push([x, y, w, ay - y]);
          if (by < y + h) keep.push([x, by, w, y + h - by]);
          if (x < ax) keep.push([x, ay, ax - x, by - ay]);
          if (bx < x + w) keep.push([bx, ay, x + w - bx, by - ay]);
          return keep;
        });
        // Repaint only the open throat from its original deck recipes. This
        // removes the short corridor rail ends without flattening either wall.
        b.save(); b.beginPath(); b.rect(x0, top - capH, x1 - x0, foot - top + capH + 1); b.clip();
        const tiles = { x1: first.x, x2: last.x, y1: Math.floor((top - capH) / T), y2: Math.floor(foot / T) };
        for (const r of G.allRects) {
          if ((r.x2 + 1) * T <= x0 || r.x1 * T >= x1 || (r.y2 + 1) * T <= top - capH || r.y1 * T > foot) continue;
          (G.isCorridor(r.z) ? bakeCorridorFloor : bakeDeck)(b, r, tiles);
        }
        b.restore();
        for (let side = 0; side < 2; side++) {
          const edge = side ? x1 : x0;
          const authored = industrial && typeof IndustrialTextures !== 'undefined' &&
            typeof IndustrialTextures.doorReturn === 'function' &&
            IndustrialTextures.doorReturn(b,edge,top,foot,reach,side,pal.base,capH);
          if (authored) {
            // The overlap mask follows the very same subpixel reveal silhouette.
            for(let i=0;i<(foot-top+1)*6;i++) {
              const y=top+i/6,h=Math.min(1/6,foot+1-y);
              const w=1+reach*(1-Math.min(1,(y+h/2-top)/(foot-top)));
              occlusion.rects.push([side?edge-w:edge,y,w,h]);
            }
          }
          for (let y = top; !authored && y <= foot; y++) {
            const t = (y - top) / (foot - top), w = 1 + Math.round(reach * (1 - t));
            const x = side ? edge - w : edge;
            occlusion.rects.push([x, y, w, 1]);
            b.fillStyle = industrial ? U.shade(pal.base, (side ? -0.22 : -0.34) - 0.10 * t) : shade(pal.face, (side ? 0.08 : -0.18) - 0.16 * t); b.fillRect(x, y, w, 1);
            const inner = side ? x : edge + w - 1;
            b.fillStyle = industrial ? U.shade(pal.base, -0.72) : shade(pal.base, -0.65); b.fillRect(inner, y, 1, 1);
            if (w > 2) { b.fillStyle = industrial ? U.shade(pal.base, side ? 0.02 : -0.18) : shade(pal.face, side ? 0.22 : -0.03); b.fillRect(side ? inner + 1 : inner - 1, y, 1, 1); }
          }
          // The crown ends turn into the opening; never bridge over its centre.
          if(authored) {
            for(let i=0;i<capH*6;i++) {
              const k=i/6,w=1+reach*(k+1/12)/capH,x=side?edge-w:edge;
              occlusion.rects.push([x,top-capH+k,w,1/6]);
              crownRects.push([x,top-capH+k,w,1/6]);
            }
          }
          for (let k = 0; !authored && k < capH; k++) {
            const w = 1 + Math.round(reach * (k + 1) / capH), x = side ? edge - w : edge;
            occlusion.rects.push([x, top - capH + k, w, 1]);
            crown(b, x, top - capH + k, w, 1, pal.cap);
            crown(b, side ? x : edge + w - 1, top - capH + k, 1, 1, shade(pal.cap, 0.30));
          }
          if(!authored) { b.fillStyle = shade(pal.cap, -0.45); b.fillRect(side ? edge - reach - 1 : edge, top - 1, reach + 1, 1); }
        }
        doorOcclusion.push(occlusion);
      }
    }
  }

  /* a doorway threshold: a recessed metal track + lit lip across the open seam */
  function bakeThreshold(b, e, X, Y, neighbour) {
    // Carry the same stained sill across the doorway and the hall tile.
    // Open joins and continuous decks bypass this function as before.
    const home = finishes?.residential(G,e.z) ? e.z : finishes?.residential(G,neighbour) ? neighbour : null;
    if (home != null) {
      const pal = wallPal(home), across = e.side === 'n' || e.side === 's';
      const x = X + (e.side === 'e' ? T : 0), y = Y + (e.side === 's' ? T : 0);
      const band = (offset, width, color) => {
        b.fillStyle = color;
        if (across) b.fillRect(x, y + offset, T, width);
        else b.fillRect(x + offset, y, width, T);
      };
      band(-2, 4, pal.face);
      band(-1, 2, pal.base);
      band(-1, 1, shade(pal.cap, -0.24));
      return;
    }
    const industrial = remastered();
    const track = industrial ? '#1d2022' : '#3a352c';
    const lip = industrial ? 'rgba(187,151,91,0.34)' : 'rgba(255,236,196,0.18)';
    // hazard chevrons on the sill (2026-09-03 depth pass) — 3px yellow / 3px black, low alpha so the deck shows through
    const hz = (x, y, w, h, along) => { for (let i = 0; i < (along ? w : h); i += 3) { b.fillStyle = ((i / 3) & 1) ? (industrial ? '#272a2a' : 'rgba(20,18,12,0.55)') : (industrial ? '#74613d' : 'rgba(214,178,52,0.45)'); if (along) b.fillRect(x + i, y, Math.min(3, w - i), h); else b.fillRect(x, y + i, w, Math.min(3, h - i)); } };
    if (e.side === 'n') hz(X, Y + 2, T, 2, true); else if (e.side === 's') hz(X, Y + T - 4, T, 2, true); else if (e.side === 'w') hz(X + 2, Y, 2, T, false); else hz(X + T - 4, Y, 2, T, false);
    if (e.side === 'n') { b.fillStyle = track; b.fillRect(X, Y - 1, T, 2); b.fillStyle = lip; b.fillRect(X, Y, T, 1); }
    else if (e.side === 's') { b.fillStyle = track; b.fillRect(X, Y + T - 1, T, 2); b.fillStyle = lip; b.fillRect(X, Y + T - 1, T, 1); }
    else if (e.side === 'w') { b.fillStyle = track; b.fillRect(X - 1, Y, 2, T); b.fillStyle = lip; b.fillRect(X, Y, 1, T); }
    else { b.fillStyle = track; b.fillRect(X + T - 1, Y, 2, T); b.fillStyle = lip; b.fillRect(X + T - 1, Y, 1, T); }
  }

  /* a vertical reflection streak on the polished deck under a ceiling light. `cx,cy` = streak
     centre, `w` ≈ its half-width. Rendered as a warm-neutral radial gradient painted into a
     TALL-NARROW rect (height ≈ 2.6×width) so the round falloff is clipped into a vertical lens —
     reads as a glossy floor highlight, not fog. Caller supplies the 'lighter' composite. Uses only
     createRadialGradient + fillRect (portable to the headless canvas mock; no scale/ellipse). */
  function bakeSheen(b, cx, cy, w) {
    const s = Math.max(0, DEPTH.sheen);
    if (s <= 0.001 || w < 2) return;
    const halfW = Math.max(2, w);
    // Build the vertical lens from THREE stacked circular radial dabs (top / mid / bright core),
    // spanning ≈2.6×width tall — no scale()/ellipse() so it bakes identically in the headless mock.
    const a0 = s * 0.5;
    const dab = (dy, rad, a) => {
      if (a < 0.004) return;
      const g = b.createRadialGradient(cx, cy + dy, 0.5, cx, cy + dy, rad);
      g.addColorStop(0, 'rgba(252,244,224,' + a.toFixed(3) + ')');
      g.addColorStop(0.6, 'rgba(252,244,224,' + (a * 0.3).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(252,244,224,0)');
      b.fillStyle = g; b.fillRect(cx - rad, cy + dy - rad, rad * 2, rad * 2);
    };
    dab(0, halfW, a0);                       // bright core
    dab(-halfW * 1.1, halfW * 0.72, a0 * 0.55);  // upper taper
    dab(halfW * 1.1, halfW * 0.72, a0 * 0.55);   // lower taper
  }

  /* ---- THE POOL IS CLIPPED TO THE FLOOR, NOT TO THE ROOM (2026-08-05) ----
     Deleting every painted mark on an open seam was necessary and not sufficient. Andrew, on the
     first cut: "this does not look blended in the slightest ... i dont want to see this line in the
     middle." The second cause is LIGHT. The warm floor pool was `fillRect`ed from the room's own
     top-left corner, so the gradient — whose brightest part sits just below the fixture, ~19px down
     — got a HARD horizontal cut at the rect edge. Inside an ordinary room that cut is invisible: it
     hides under the north wall. Across an OPEN JOIN there is no wall to hide it, so the last row of
     one room (its light long since fallen off) met the first row of the next (its pool at full
     strength) with a ~30 luma step in 2px. That is a line, drawn in light instead of paint.

     Two rooms open to each other are ONE space and the light has to carry across. So the pool is
     bounded by two intersected clips instead of a rect:
       1. the station's floor union — light lands on DECK, never on void or the hull skirt (this is
          the guard the old per-rect clamp was really providing, and it does the job properly: a
          neighbour narrower than this room can no longer catch spill on its missing corners);
       2. this room's footprint, GROWN by the pool radius across whichever sides carry an open join.
     At a walled edge nothing grows and the bake is unchanged. */

  /* Virtual lighting samples span both room axes. Their restrained illumination
     cuts supply local depth over the diffuse fill; colour and sheen have their
     own gain so even coverage does not require pale, colourless lighting. */
  /* ---- LIGHT LANDS ON A SURFACE, IT IS NOT A SURFACE (2026-08-10) ----
     Andrew, circling the lit band at the foot of a default HULL-floor room: "not a fan of how this
     lighting is on top of this black dark area — it makes it look unrealistic."

     He is describing a real modelling error, and the measurement backs him. In a room small enough
     that ONE lamp carve covers the whole deck (a 9x7 hab: room cut r≈5.6 tiles, lamp cuts r≈7.8),
     the multiplicative light map is SATURATED everywhere — set LIGHT.floor to 0 and the floor goes
     flat, which means the additive warm pool was carrying essentially all of the visible modelling
     on that deck. An additive wash is a constant: it adds the same warmth to a plate face and to
     the near-black seam beside it, so it VEILS the material instead of revealing it. Over a dark
     deck that reads exactly as reported — a warm decal floating on black.

     Real diffuse light does not add, it SCALES: reflected light is albedo × illumination, so the
     bright parts of a material gain more than its dark parts and the pattern comes UP under the
     lamp. So the pool is now painted to its own layer and its alpha modulated by the deck already
     under it before it composites. Seams stay seams, plate faces catch the light, and the pool's
     shape is unchanged — it is the same lamp, finally landing on a surface.

     `DEPTH.poolAlbedo` is the mix (0 = the old flat wash, 1 = fully albedo-scaled), live-tunable
     in the CRT LAB like every other constant here. The gain is normalised at REF so a mid deck
     bakes near its shipped strength and only the dark/bright extremes move. */
  const POOL_REF = 96;
  function additiveFloorPass(b, draw) {
    if (nextSurfaces()) {
      // Collect the same fixture anchors, without baking a second illumination system
      // into the albedo. The new light compositor models these sources after entities.
      const sourcePlate = canvas(1, 1);
      draw(sourcePlate.getContext('2d'));
      return;
    }
    const k = Math.max(0, Math.min(1, DEPTH.poolAlbedo));
    if (k <= 0.001) { draw(b); return; }
    const layer = canvas(CW, CH);
    const lg = translatedContext(layer);
    draw(lg);
    // scale the layer's alpha by the albedo already painted underneath it
    if (typeof b.getImageData === 'function' && typeof lg.getImageData === 'function') {
      const dst = b.getImageData(0, 0, CW, CH).data;
      const img = lg.getImageData(0, 0, CW, CH);
      const src = img.data;
      for (let i = 3; i < src.length; i += 4) {
        const a = src[i];
        if (!a) continue;
        const luma = (dst[i - 3] * 299 + dst[i - 2] * 587 + dst[i - 1] * 114) / 1000;
        const g = Math.max(0.18, Math.min(1.25, 0.35 + 0.65 * (luma / POOL_REF)));
        src[i] = Math.round(a * (1 + k * (g - 1)));
      }
      lg.putImageData(img, 0, 0);
    }
    b.save();
    b.globalCompositeOperation = 'lighter';
    b.setTransform(1, 0, 0, 1, 0, 0);
    b.drawImage(layer, 0, 0);
    b.restore();
  }

  // Room coverage comes from the diffuse area fill. Fixtures add restrained local
  // highlights, distributed across BOTH axes instead of stretching two central spots.
  const ROOM_FIXTURE_GAIN = 0.22;
  // Colour and material reflection are independent of the coverage cut. Reducing
  // all three by the same gain drained the warmth from the evenly lit deck.
  const ROOM_COLOUR_GAIN = 0.8;
  const lampCols = r => Math.max(1, Math.ceil((r.x2 - r.x1 + 1) / Math.max(3, LIGHT.pitch)));
  function lampRows(Y, RH) {
    const rows = Math.max(1, Math.ceil(RH / (T * Math.max(3, LIGHT.pitch))));
    return { rows, y0: Y + RH / rows * 0.5, step: RH / rows };
  }

  /* the ADDITIVE half of the room lighting — every warm floor pool + its sheen, drawn to whatever
     context `additiveFloorPass` hands it (the albedo layer when DEPTH.poolAlbedo is on, `b`
     directly when it is off). Kept in its own function so the pass can never disagree with it. */
  function bakeRoomPools(b) {
    b.globalCompositeOperation = 'lighter';
    const openSide = (r, side) => {
      if (side === 'n' || side === 's') { const y = side === 'n' ? r.y1 : r.y2; for (let x = r.x1; x <= r.x2; x++) if (isOpenJoin(x, y, side)) return true; }
      else { const x = side === 'w' ? r.x1 : r.x2; for (let y = r.y1; y <= r.y2; y++) if (isOpenJoin(x, y, side)) return true; }
      return false;
    };
    for (const r of G.allRects) {
      if (G.isCorridor(r.z)) continue;
      const X = r.x1 * T, Y = r.y1 * T, RW = (r.x2 - r.x1 + 1) * T, RH = (r.y2 - r.y1 + 1) * T;
      const count = lampCols(r);
      const { rows, y0, step } = lampRows(Y, RH);
      const rad = Math.max(RW / count, RH / rows) * 0.75 * Math.max(0.5, LIGHT.reach || 1);
      const gN = openSide(r, 'n') ? rad : 0, gS = openSide(r, 's') ? rad : 0;
      const gW = openSide(r, 'w') ? rad : 0, gE = openSide(r, 'e') ? rad : 0;
      b.save();
      b.beginPath();
      for (const q of G.allRects) b.rect(q.x1 * T, q.y1 * T, (q.x2 - q.x1 + 1) * T, (q.y2 - q.y1 + 1) * T);
      b.clip();
      b.beginPath(); b.rect(X - gW, Y - gN, RW + gW + gE, RH + gN + gS); b.clip();
      for (let j = 0; j < rows; j++) for (let i = 0; i < count; i++) {
        const lx = X + RW * (i + 0.5) / count, ly = y0 + step * j;
        const gw = b.createRadialGradient(lx, ly, 1, lx, ly, rad * 0.7);
        // Warm-neutral rather than near-white: keeps the shipped pool strength/contrast while
        // taking the clinical edge off the deck and lowering peak luminance a small amount.
        falloffStops(gw, POOL_RGB, LIGHT.floor * ROOM_FIXTURE_GAIN);
        b.fillStyle = gw; b.fillRect(lx - rad * 0.7, ly - rad * 0.7, rad * 1.4, rad * 1.4);
        // FLOOR SHEEN (Slice 2): a faint vertical reflection streak on the deck below the pool, as if
        // the polished plating catches the ceiling light. Narrow (≈40% pool width), taller than wide,
        // additive + very low alpha, warm-neutral like the pool. Drawn under the same 'lighter' pass.
        b.save(); b.globalAlpha = ROOM_COLOUR_GAIN;
        bakeSheen(b, lx, ly + T * 0.9, rad * 0.34); b.restore();
        lampPos.push({ x: lx, y: ly, r: rad * 1.4, rgb: lampRgbOf(r.z), gain: ROOM_FIXTURE_GAIN });
      }
      b.restore();
    }
    // tiny sheen under each doorway light spill (the threshold catches a little floor gloss too)
    for (const [x1, y1, x2, y2] of (G.doorDefs || [])) {
      if (!pairIsSill(x1, y1, x2, y2)) continue;
      bakeSheen(b, (x1 + x2 + 1) / 2 * T, (y1 + y2 + 1) / 2 * T + T * 0.4, T * 0.4);
    }
    b.globalCompositeOperation = 'source-over';
  }

  // Virtual bounce samples light the surfaces without drawing ceiling hardware.
  function bakeRoomLighting(b) {
    additiveFloorPass(b, bakeRoomPools);
    b.globalCompositeOperation = 'source-over';
  }

  /* corridor light samples + wall cable run — feeds lampPos for the lightmap carve.

     LIGHT THE HALLWAY LIKE A ROOM (2026-07-29). Three rounds of corridor DECK work all failed for
     the same reason, and it was never the deck. With the IDENTICAL material laid in both, a room's
     floor is modelled by light across a 58-luma low-frequency spread peaking at 79, and a corridor's
     across 35 peaking at 58 — it never gets a lit area at all. `bakeRoomLighting` skips corridors
     outright, so they got no warm floor pool and no sheen; this function substituted ONE cold
     `rgba(220,230,236,0.10)` dab, half a room's alpha and the wrong colour temperature (measured
     deck warmth R-B: room 7.9, corridor 3.8).
     A floor lit by a flat wash has nothing but its pattern to show, which is exactly why a quiet
     deck (spine) read as a blank card and a busy one (meshway/treadway) read as wallpaper. The
     texture was being asked to do the light's job.
     LAW: if a surface looks wrong everywhere you put it, measure the LIGHT on it before redrawing
     it. Corridors stay DIMMER than rooms — that is the tunnel-vs-hall read and it is deliberate —
     but dim is a level, not an absence of modelling. */
  /* the corridor's ADDITIVE half, split out for the same reason as bakeRoomPools — see the
     albedo note above additiveFloorPass. (The pool loop now runs across ALL corridors before the
     hardware loop instead of interleaving per corridor; the only pixels that can differ are a
     neighbouring passage's fixture cap sitting inside this pool's unclipped square, which the
     wash no longer paints over.) */
  function bakeCorridorPools(b) {
    for (const r of G.allRects) {
      if (!G.isCorridor(r.z)) continue;
      const vertical = (r.y2 - r.y1) > (r.x2 - r.x1);
      const cx = (r.x1 + r.x2 + 1) / 2 * T, cy = (r.y1 + r.y2 + 1) / 2 * T;
      const cross = (vertical ? (r.x2 - r.x1 + 1) : (r.y2 - r.y1 + 1)) * T;
      b.globalCompositeOperation = 'lighter';
      // the room's own floor pool, sized to the passage: warm, at LIGHT.floor, with the polished
      // sheen streak under it. Radius follows the CROSS span so the pool fills the hallway's width
      // and falls off along its length — which is what puts light and shade down a corridor.
      const rad = Math.min(60, Math.max(22, cross * 0.85)) * Math.max(0.5, LIGHT.reach || 1);
      const pool = (lx, ly) => {
        const g = b.createRadialGradient(lx, ly, 1, lx, ly, rad * 0.7);
        falloffStops(g, POOL_RGB, LIGHT.floor);
        b.fillStyle = g; b.fillRect(lx - rad * 0.7, ly - rad * 0.7, rad * 1.4, rad * 1.4);
        bakeSheen(b, lx, ly + T * 0.9, rad * 0.34);
        lampPos.push({ x: lx, y: ly, r: rad * 1.4, rgb: lampRgbOf(r.z) });
      };
      /* A WALL WASH PER FIXTURE WAS TRIED HERE AND REMOVED (2026-07-29) — keep the result, it is
         not obvious. The theory was that a corridor's pool is centred on the passage and sized to
         its narrow cross span, so nothing reaches the flanking walls; the fix was an extra clipped
         cut on each long wall under every fixture. MEASURED, it did the exact opposite of its
         intent. The wall already peaks AT the fixtures (luma 24.6 / 23.8) and dips between them
         (14.4) — the rhythm was never missing. Because the lightmap cut is MULTIPLICATIVE
         (destination-out), a second cut can only remove what ambient is LEFT, and the least is left
         exactly where a fixture already cut it: the wash added +1.1 at the fixtures and +4.4 in the
         dark middle. It was a fill light, and it flattened the wall it was meant to model.
         LAW: on a multiplicative light mask you cannot add a HIGHLIGHT, only lift a SHADOW. To make
         a surface read brighter, raise the surface's own tone or its lamp's reach — do not stack
         another cut where one already landed. The real defect was the wall's TONE (see
         worldmodel's wallStyleOfRoom). */
      if (vertical) for (let y = r.y1 + 1; y <= r.y2; y += 4) pool(cx, (y + 0.5) * T);
      else for (let x = r.x1 + 1; x <= r.x2; x += 4) pool((x + 0.5) * T, cy);
      b.globalCompositeOperation = 'source-over';
    }
  }

  function bakeCorridorDressing(b) {
    additiveFloorPass(b, bakeCorridorPools);
    for (const r of G.allRects) {
      if (!G.isCorridor(r.z)) continue;
      const vertical = (r.y2 - r.y1) > (r.x2 - r.x1);
      const cx = (r.x1 + r.x2 + 1) / 2 * T, cy = (r.y1 + r.y2 + 1) / 2 * T;
      b.globalCompositeOperation = 'source-over';
      /* THE CABLE RUN HANGS ON A WALL (2026-08-05). It is conduit — "a coloured cable run on the
         wall side" — and it was pinned to the corridor's first row/column unconditionally. Lay a
         hallway along a room's face and that flank is not a wall at all but an OPEN JOIN, so a 1px
         #a3402e line at luma 91 got painted straight down the boundary between the two decks: the
         brightest thing for 70px in either direction, and one more border where the floors are meant
         to meet. Take whichever flank actually carries wall; if neither does — a passage open on
         both long sides — there is nothing to hang it on, so it doesn't run. */
      const openFlank = (fx, fy, n, dx, dy, side) => { for (let i = 0; i < n; i++) if (isOpenJoin(fx + dx * i, fy + dy * i, side)) return true; return false; };
      const span = (vertical ? (r.y2 - r.y1) : (r.x2 - r.x1)) + 1;
      const lo = vertical ? !openFlank(r.x1, r.y1, span, 0, 1, 'w') : !openFlank(r.x1, r.y1, span, 1, 0, 'n');
      const hi = vertical ? !openFlank(r.x2, r.y1, span, 0, 1, 'e') : !openFlank(r.x1, r.y2, span, 1, 0, 's');
      if (lo || hi) {
        b.fillStyle = remastered() ? '#62533e' : '#a3402e';
        if (vertical) b.fillRect(lo ? r.x1 * T + 2 : (r.x2 + 1) * T - 3, r.y1 * T + 2, 1, (r.y2 - r.y1 + 1) * T - 4);
        else b.fillRect(r.x1 * T + 2, lo ? r.y1 * T + 2 : (r.y2 + 1) * T - 3, (r.x2 - r.x1 + 1) * T - 4, 1);
      }
    }
  }

  /* ORDERED DITHER — the light map is the one surface still painted in smooth alpha falloff,
     which reads soft/"digital" against the hard-stepped floors and walls. This pass quantizes
     its alpha into a few hard levels and breaks each transition with a 4x4 Bayer checker, so
     the LIGHTING speaks the same chunky pixel dialect as the geometry. Rules that keep the
     chunk cache honest (stationbake.chunk.test.js asserts chunk↔monolithic pixel parity):
       - the Bayer threshold is keyed on WORLD pixel coords (canvas-local + VX/VY), so a pixel
         dithers identically no matter which chunk viewport bakes it;
       - contexts that can't read pixels back (the headless canvas mock) skip the pass — both
         bake paths skip together, so parity holds there too.
     DEPTH.dither = mix between the smooth original and the fully dithered result (0 = off). */
  const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  // (vx, vy: the canvas's origin in bake px — the Bayer phase is keyed to it; a deferred dither passes its own chunk's)
  function ditherLight(L, w, h, vx = VX, vy = VY) {
    const k = Math.max(0, Math.min(1, DEPTH.dither));
    if (k <= 0.001) return;
    if (typeof L.getImageData !== 'function' || typeof L.putImageData !== 'function') return;
    const img = L.getImageData(0, 0, w, h);
    const d = img.data;
    const STEPS = 5;   // alpha quantized to 6 hard values (0, 51, 102 … 255)
    for (let y = 0; y < h; y++) {
      const row = ((y + vy) & 3) << 2;
      for (let x = 0; x < w; x++) {
        const i = ((y * w + x) << 2) + 3;
        const a = d[i];
        if (!a || a === 255) continue;
        const t = (BAYER4[row | ((x + vx) & 3)] + 0.5) / 16;
        const q = Math.min(STEPS, Math.floor((a / 255) * STEPS + t)) * (255 / STEPS);
        d[i] = Math.round(a + (q - a) * k);
      }
    }
    L.putImageData(img, 0, 0);
  }

  // Surfaces which may receive interior illumination. Hull skirts and crowns
  // deliberately have no coverage. Use the same pixel corner cuts as the art.
  function interiorReceiver() {
    const cv = readbackCanvas(CW, CH), b = translatedContext(cv);
    b.fillStyle = '#fff';
    for (const r of G.allRects) b.fillRect(r.x1*T, r.y1*T, (r.x2-r.x1+1)*T, (r.y2-r.y1+1)*T);
    for (const [x, y, kind] of G.chamfers) {
      const a = CORNER[kind];
      eraseSpandrel(b, kind, (x+a.cx)*T, (y+a.cy)*T, T);
    }
    // The visible north wall FACE is inside; its cap above topY is outside.
    for (const e of edges) if (e.side === 'n' && !e.door && !e.open) {
      const up = Math.max(0, Math.round(e.room ? WALL.up : WALL.corUp));
      b.fillRect(e.x*T, e.y*T-up, T, up+(e.room ? NFACE : 5));
    }
    // A raised corner face extends above and outside its floor tile. Reuse the
    // painter's clipped spans so it receives the same light as the straight wall.
    for (const [x,y,w,h] of cornerFaceRects) if (!missesCanvas(x, y, x + w, y + h)) b.fillRect(x,y,w,h);
    b.globalCompositeOperation = 'destination-out';
    for (const [x,y,w,h] of crownRects) if (!missesCanvas(x, y, x + w, y + h)) b.fillRect(x,y,w,h);
    b.globalCompositeOperation = 'source-over';
    return cv;
  }

  function buildLightMap() {
    const lightCv = canvas(CW, CH);
    if (typeof WorldLight !== 'undefined' && typeof WorldLight.enabled === 'function' && WorldLight.enabled()) { const flickers = []; for (let i = 0; i < lampPos.length; i += 2) flickers.push(lampPos[i]); return { lightCv, interiorCv: interiorReceiver(), flickers, lamps: lampPos.slice() }; }
    const L = translatedContext(lightCv);
    const capH = Math.max(2, Math.round(WALL.capH));
    // up-reach must never exceed the pixels the wall art actually paints — anything past the
    // wall's top edge darkens BARE SPACE, which reads as a floating shadow band above rooms
    // on the colored SpaceBG (invisible back when space was pure black). The tall face tops
    // out at topY - capH - 2 (lip) above the floor line; the legacy up:0 short wall at its
    // NCAP band (4 rooms / 2 corridors). Both sit above the pad-wide hull plate, so the extra
    // strip spans the footprint width ONLY (no horizontal pad — the pad wings would hang in space).
    const upReach = r => {
      const up = Math.max(0, Math.round(G.isCorridor(r.z) ? WALL.corUp : WALL.up));
      return up > 0 ? up + capH + 2 : (G.isCorridor(r.z) ? 2 : 4);
    };
    // the raised north faces sit under the ambient like the rest of the interior (lamp cuts
    // give them life); the hull SKIRT below stays OUTSIDE the mask — it hangs in void where
    // no lamp reaches, so it renders at its baked tones (else it fades to nothing).
    const mask = canvas(CW, CH);
    const mg = mask.getContext('2d');
    mg.imageSmoothingEnabled = false;
    mg.translate(-VX, -VY);
    /* SHADOW HAS A COLOUR. The plate was rgb(7,5,3) — a WARM black, the same hue family as the
       tungsten it stands in for, so lit and unlit differed only in brightness and the whole room
       read as one grey field at two exposures. Real unlit interior is filled by cold bounce, and
       the film's alpha already tracks the darkness, so tinting the plate cold puts the blue
       exactly where the shadow is deepest and nowhere else — no haze pass, no per-pixel work. */
    const coolK = Math.max(0, Math.min(1, LIGHT.cool));
    const mixc = (warm, cold) => Math.round(warm + (cold - warm) * coolK);
    mg.fillStyle = 'rgb(' + mixc(LIGHT.ambR, COLD_AMB[0]) + ',' + mixc(LIGHT.ambG, COLD_AMB[1]) + ',' + mixc(LIGHT.ambB, COLD_AMB[2]) + ')';
    for (const r of G.allRects) {
      const u = upReach(r);
      const RW = (r.x2 - r.x1 + 1) * T, RH = (r.y2 - r.y1 + 1) * T;
      // footprint + pad matches the opaque hull plate; the wall-height strip above spans the
      // footprint width only (the wall face paints per-tile, exactly X..X+T)
      mg.fillRect(r.x1 * T - pad, r.y1 * T - pad, RW + pad * 2, RH + pad * 2);
      if (u > pad) mg.fillRect(r.x1 * T, r.y1 * T - u, RW, u);
    }
    for (const [ccx, ccy, kind] of G.chamfers) { const A = CORNER[kind]; eraseSpandrel(mg, kind, (ccx + A.cx) * T, (ccy + A.cy) * T, T + pad); }
    /* ...and above a TOP corner the raised strip has to follow the wall's EASED top instead of
       staying square. eraseSpandrel above only cuts the corner out of the FOOTPRINT plate; the
       wall-height strip kept its square corner while the ring it stands for eases down around the
       chamfer, so ambient mask was left lying over bare space — a shadow hanging outside the hull,
       invisible against pure black but plain against the SpaceBG starfield. Same law as the
       straight wall top: the mask must never cover pixels the art doesn't paint.
       THE REACH IS READ BACK FROM THE PAINTER (`crownReach`), never recomputed. A mask edge
       derived a second time to match the art is exactly what drifted before, and it drifts again
       the moment the corner's shape changes — as it just did. Erase only ABOVE the art: the crown
       itself belongs under the ambient like the rest of the interior. */
    if (WALL.up > 0) {
      const upC = Math.round(WALL.up);
      mg.save();
      mg.globalCompositeOperation = 'destination-out';
      mg.fillStyle = '#000';
      for (const [ccx, ccy, kind] of G.chamfers) {
        if (kind !== 'tl' && kind !== 'tr') continue;
        const stripTop = ccy * T - (upC + capH + 2), X0 = ccx * T;
        const rm = crownReach.get(ccx + ',' + ccy);
        for (let ix = X0; ix < X0 + T; ix++) {
          const reach = rm && rm.get(ix);
          const artTop = reach === undefined || reach === null ? ccy * T : reach;   // no ring here → the footprint plate is the top
          if (artTop > stripTop) mg.fillRect(ix, stripTop, 1, artTop - stripTop);
        }
      }
      mg.restore();
      /* ...and the other half of the same law: the corner ring reaches a full `pad` FURTHER OUT
         than the straight north wall's strip does (the strip spans the footprint width only), so
         those columns had lit crown standing OUTSIDE the ambient plate — which renders at its raw
         baked tone against the starfield, the blazing-line failure the WALL.sideCap note describes.
         Add mask over exactly what the painter recorded, so cover and art are the same shape. */
      for (const [ccx, ccy, kind] of G.chamfers) {
        if (kind !== 'tl' && kind !== 'tr') continue;
        const X0 = kind === 'tl' ? ccx * T - pad : ccx * T, X1 = X0 + T + pad, bottom = ccy * T + T;
        const rm = crownReach.get(ccx + ',' + ccy);
        if (!rm) continue;
        for (let ix = X0; ix < X1; ix++) {
          const reach = rm.get(ix);
          if (reach === undefined || reach >= bottom) continue;
          mg.fillRect(ix, reach, 1, bottom - reach);
        }
      }
    }
    L.globalAlpha = LIGHT.ambient;
    L.drawImage(mask, VX, VY);
    L.globalAlpha = 1;
    L.globalCompositeOperation = 'destination-out';
    const cut = (x, y, r, a) => {
      const g = L.createRadialGradient(x, y, 1, x, y, r);
      falloffStops(g, '0,0,0', a);
      L.fillStyle = g; L.fillRect(x - r, y - r, r * 2, r * 2);
    };
    // One opaque union, composited once: overlapping rectangles in an expanded/L-shaped
    // room must not stack brightness. Include the raised north wall in the same fill so
    // there is no horizontal lighting cutoff where wall meets floor. The receiver mask
    // below still confines all light to actual interior surfaces, including chamfers.
    const roomCoverage = canvas(CW, CH), R = translatedContext(roomCoverage);
    R.fillStyle = '#000';
    for (const r of G.allRects) {
      if (G.isCorridor(r.z)) continue;
      R.fillRect(r.x1 * T, r.y1 * T - WALL.up - WALL.capH,
        (r.x2 - r.x1 + 1) * T, (r.y2 - r.y1 + 1) * T + WALL.up + WALL.capH);
    }
    L.globalAlpha = Math.max(0, Math.min(1, LIGHT.room));
    L.drawImage(roomCoverage, VX, VY); L.globalAlpha = 1;
    for (const r of G.allRects) {
      const X = r.x1 * T, Y = r.y1 * T, RW = (r.x2 - r.x1 + 1) * T, RH = (r.y2 - r.y1 + 1) * T;
      /* ONE CUT PER LAMP, ALONG THE LONG AXIS — for corridors too. A corridor used to take a single
         radial cut spanning its ENTIRE run, which is a uniform wash by construction: the longer the
         hallway, the flatter it got. A room's rhythm comes from several overlapping pools, and that
         rhythm is most of why its floor reads as lit. Same formula either way, resolved on the
         space's own long/cross axes rather than assuming width-is-long — a vertical corridor is the
         case that assumption gets wrong, and it is the commonest shape on a real station.
         `LIGHT.corridor` controls passage fill independently of the room's local fixtures. */
      const cor = G.isCorridor(r.z);
      if (!cor) continue;
      const vert = RH > RW;
      const along = vert ? RH : RW, cross = vert ? RW : RH;
      const n = Math.max(1, Math.round(along / (cross * 1.4)));
      const rad = Math.max(cross * 0.78, along / n * 0.62);
      const lift = cor ? LIGHT.corridor : LIGHT.room;
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        // rooms keep their established 0.42-down-the-height placement; a corridor is lit from its
        // centre line, because a passage has no far wall to throw the pool against.
        if (vert) cut(X + RW * (cor ? 0.5 : 0.42), Y + RH * t, rad, lift);
        else cut(X + RW * t, Y + RH * (cor ? 0.5 : 0.42), rad, lift);
      }
    }
    /* THE CROWN CUT — a flat, hard-edged pull on the ambient over every rect the crown painted, so
       the wall's lit top surface always reads ABOVE the hull skirt outside it (the skirt hangs in
       void, deliberately outside the ambient plate, so it renders at a flat luma 58 and used to
       out-shine a 38 crown at the dark end of a room). MULTIPLICATIVE by construction — it is one
       more destination-out on the same layer — so the crown still falls off away from the lamps
       exactly like every other surface; it just never falls under the shell. Hard-edged, not a
       gradient: it stands for a surface, not a light source. */
    if (LIGHT.crown > 0.001) {
      L.fillStyle = 'rgba(0,0,0,' + Math.min(1, LIGHT.crown).toFixed(3) + ')';
      for (const [x, y, w, h] of crownRects) if (!missesCanvas(x, y, x + w, y + h)) L.fillRect(x, y, w, h);
    }
    for (const l of lampPos) cut(l.x, l.y, l.r, LIGHT.pool * (l.gain == null ? 1 : l.gain));
    // doorway light spill so corridors and rooms read as connected — DOORWAYS only (see pairIsSill)
    for (const [x1, y1, x2, y2] of G.doorDefs) {
      if (!pairIsSill(x1, y1, x2, y2)) continue;
      cut((x1 + x2 + 1) / 2 * T, (y1 + y2 + 1) / 2 * T, T * 1.6, LIGHT.door);
    }
    /* ...then the two passes that put light ON things rather than taking darkness away. Both run
       BEFORE the glass clear below, so neither can lay film over a pane and dull the real sky.
       ANY FILM MUST CLIP TO THE SAME SHAPE THE AMBIENT PLATE COVERS: a lamp sits under a room's
       top edge and its dab reaches r in every direction, so an unclipped pass hangs a haze in the
       starfield above every room. The plate MASK is that shape by construction — the films are
       painted on a scratch layer and keyed through it (destination-in), so cover and art can never
       drift apart. */
    {
      const w = Math.max(0, LIGHT.warm), sp = Math.max(0, LIGHT.spill);
      if ((w > 0.001 && lampPos.length) || (sp > 0.001 && viewportRects.length)) {
        const film = canvas(CW, CH);
        const F = translatedContext(film);
        /* THE WARM FILM — what the cuts cannot do. `destination-out` only REMOVES darkness: at a
           pool's centre the light layer goes fully transparent and the scene below shows through at
           its raw baked tone. Nothing in the station ever had light PUT on it — an agent standing
           directly under a fixture rendered exactly as an agent standing in a doorway, only less
           dim. TIGHTER THAN THE CUT (0.6×) ON PURPOSE: at the cut's full radius neighbouring
           fixtures' films overlap across the whole deck and the pass stops being pools and becomes
           a haze that lifts the entire room. Darkness may reach far and stay believable; a
           highlight may not. */
        if (w > 0.001) for (const l of lampPos) {
          const r = l.r * 0.6;
          const g = F.createRadialGradient(l.x, l.y, 1, l.x, l.y, r);
          falloffStops(g, l.rgb || LAMP_RGB, w * (l.gain == null ? 1 : ROOM_COLOUR_GAIN));
          F.fillStyle = g; F.fillRect(l.x - r, l.y - r, r * 2, r * 2);
        }
        /* VIEWPORT SPILL — the sky is a light source. A pane cut through the north wall opens onto
           real (moving) starlight, and that light used to stop dead at the glass: the pane read at
           full brightness and the deck 4px below it sat at the room's ambient, which is the read
           of a PAINTING of space, not a window onto it. South of the pane only (north is hull):
           the ambient gives way, and what lands there is COLD. That colour against the tungsten
           pools is most of why the station reads as lit rather than dimmed. */
        if (sp > 0.001) for (const v of viewportRects) {
          const cx = v.x + v.w / 2, cy = v.y + v.h, r = Math.max(T * 2.2, v.w * 3.4);
          const g1 = L.createRadialGradient(cx, cy, 1, cx, cy, r);
          falloffStops(g1, '0,0,0', sp * 0.5);
          L.fillStyle = g1; L.fillRect(cx - r, cy, r * 2, r);   // still destination-out here: the room side of the glass loses darkness
          const g2 = F.createRadialGradient(cx, cy, 1, cx, cy, r);
          falloffStops(g2, STAR_RGB, sp * 0.13);
          F.fillStyle = g2; F.fillRect(cx - r, cy, r * 2, r);
        }
        F.globalCompositeOperation = 'destination-in';
        F.drawImage(mask, VX, VY);
        L.globalCompositeOperation = 'source-over';
        L.drawImage(film, VX, VY);
        L.globalCompositeOperation = 'destination-out';
      }
    }
    // Preserve the original lighting exactly on interior pixels. Outside them,
    // retain only the fixed ambient exposure: lamps cannot brighten the shell.
    const interiorCv = interiorReceiver();
    const exterior = canvas(CW, CH), E = exterior.getContext('2d');
    E.globalAlpha = LIGHT.ambient; E.drawImage(mask, 0, 0); E.globalAlpha = 1;
    E.globalCompositeOperation = 'destination-out'; E.drawImage(interiorCv, 0, 0);
    L.globalCompositeOperation = 'destination-in'; L.drawImage(interiorCv, VX, VY);
    L.globalCompositeOperation = 'source-over'; L.drawImage(exterior, VX, VY);

    // VIEWPORT GLASS — clear the ambient mask fully over every window the wall pass cut, so the
    // live starfield behind the hole reads at its own brightness instead of the interior's 23%.
    // A hard-edged fill, not a gradient: the frame around it is a hard pixel edge too.
    L.globalCompositeOperation = 'destination-out';
    L.fillStyle = 'rgba(0,0,0,1)';
    for (const v of viewportRects) L.fillRect(v.x, v.y, v.w, v.h);
    L.globalCompositeOperation = 'source-over';
    /* ONE WAIT FOR THE GPU PER CALL, NOT PER CHUNK. The dither reads the light map back, and a GPU readback waits for every
       draw queued before it — the chunk's whole dense plate. The chunks one bakeIncremental call bakes queue their dithers
       (ditherQueue) and run them after the last chunk, so the GPU rasters one chunk while the next one's walls are walked.
       Nothing reads a chunk's light map before its dither runs (the call returns after it). */
    if (ditherQueue) ditherQueue.push({ L, w: lightCv.width, h: lightCv.height, vx: VX, vy: VY });
    else ditherLight(L, lightCv.width, lightCv.height);
    const flickers = [];
    for (let i = 0; i < lampPos.length; i += 2) flickers.push(lampPos[i]);
    return { lightCv, interiorCv, flickers, lamps: lampPos.slice() };   // lamps = all virtual light samples; no ceiling hardware is rendered
  }

  function buildBase() {
    const baseCv = canvas(CW, CH);
    const rawContext = translatedContext(baseCv);
    const b = typeof IndustrialTextures !== 'undefined' ? IndustrialTextures.detailContext(rawContext, detailRef()) : rawContext;

    /* THE EXTERIOR SHELL, PER FOOTPRINT (2026-08-05). Every pass below used to run once for the whole
       station off a single constant; each is now driven by the owning room's HULL_RECIPES entry.
       THE PASS ORDER IS UNCHANGED AND MUST STAY THAT WAY — plates, then the corner erase, then
       corridor plates, then dressing, then rims — because the erase is what rounds the corners and
       anything painted after it has to be source-atop to respect them. */
    const plateRect = r => [r.x1 * T - pad, r.y1 * T - pad, (r.x2 - r.x1 + 1) * T + pad * 2, (r.y2 - r.y1 + 1) * T + pad * 2];
    const plate = r => { const [x, y, w, h] = plateRect(r); b.fillStyle = hullPal(r.z).base; b.fillRect(x, y, w, h); };

    // hull plate behind ROOMS first (notches between distant rooms show stars)
    for (const r of G.allRects) if (!G.isCorridor(r.z)) plate(r);

    /* CORNERS PAINT IN DEPTH ORDER, NOT CREATION ORDER (2026-08-11, Andrew circling two wall
       junctions: "the overlap of walls is terrible now"). G.chamfers comes back in doc.order, so
       when two rooms' corners contend for the same pixels — which happens at every alley between
       near-adjacent footprints — the OLDER room's arc, rim and coursing painted over the newer
       one's regardless of which wall is nearer the camera. Same law the props follow: the surface
       further down-screen is nearer and paints later. Sorted by the corner point's row, so a
       southern room's corner correctly overlaps the northern neighbour it stands in front of. */
    const chamfersByDepth = [...G.chamfers].sort((a, b) => ((a[1] + CORNER[a[2]].cy) - (b[1] + CORNER[b[2]].cy)) || (a[0] - b[0]));

    // chamfer hull spandrel erase + curved rim — BEFORE corridor connectors, so a corridor kissing a
    // room's rounded corner keeps its hull (v7 render.js ordering: corridors drawn after the erase)
    for (const [ccx, ccy, kind] of chamfersByDepth) {
      const A = CORNER[kind], ax = (ccx + A.cx) * T, ay = (ccy + A.cy) * T, away = cornerMissesCanvas(ccx, ccy, kind);
      if (!away) eraseSpandrel(b, kind, ax, ay, HR);
      /* THE RIM HAS TO FOLLOW THE SAME PROFILE THE ERASE CUT (2026-08-08). This was the file's
         last surviving stroked `arc()`, and it survived precisely because a circle looks the same
         from both sides — the erase and the stroke agreed by coincidence, not by construction. The
         moment SHAPE.cornerN could bend the profile they stopped agreeing, and the first render of
         the chamfer came back looking IDENTICAL to the fillet: the cut had changed, but the bright
         2px rim drawn over it — which IS the silhouette to the eye — was still a quarter circle.
         Rastered now as a CONNECTED CONTOUR off the one shared walk: a 2px mark at each row's
         crossing, plus the horizontal run back to the previous row's crossing so the shallow part
         of the curve cannot break into dashes. Same rule the hull's courseLine walk states — there
         is no width below which a course should vanish, it just has to be CONNECTED — and it drops
         the last anti-aliased edge on a silhouette every other layer rasters to hard pixels.
         The tone belongs to the room the corner was cut from, same as the interior chamfer pass, or
         a clad room reverts to shell-grey at its corners. */
      b.fillStyle = hullPal(G.zoneGrid[G.idx(ccx, ccy)]).arc;
      if (away) continue;
      let prevX = null;
      eachCornerRow(kind, ax, ay, HR - 2, (py, ex) => {
        if (ex == null) { prevX = null; return; }
        const x = A.cx ? ex : ex - 1;                       // 2px band lying just inside the cut
        b.fillRect(x, py, 2, 2);
        if (prevX != null && Math.abs(x - prevX) > 1) {
          const lo = Math.min(x, prevX), hi = Math.max(x, prevX);
          b.fillRect(lo, py, hi - lo + 2, 2);
        }
        prevX = x;
      });
    }

    // hull plate behind CORRIDORS (connectors stay intact through the corner erase)
    for (const r of G.allRects) if (G.isCorridor(r.z)) plate(r);

    /* the material's own texture over each footprint's plate. SOURCE-ATOP *and* clipped: atop keeps a
       mark off the spandrels the corner pass just erased (paint them and every rounded corner grows a
       square shoulder back), and the clip keeps one room's texture out of a neighbour's plate where
       their pads overlap. Recipes phase-lock their marks to absolute coords, so two adjacent rooms
       wearing the same skin still read as one continuous wall. */
    b.globalCompositeOperation = 'source-atop';
    for (const r of G.allRects) {
      const recipe = HULL_RECIPES[hullMatOf(r.z)] || hullStation;
      if (!recipe.dress) continue;
      const [x, y, w, h] = plateRect(r);
      b.save(); b.beginPath(); b.rect(x, y, w, h); b.clip();
      recipe.dress(b, hullPal(r.z), x, y, w, h);
      b.restore();
    }
    b.globalCompositeOperation = 'source-over';

    // riveted rim + bolts PER footprint — each room/corridor frames itself, so the void between
    // distant (or mid-build, not-yet-connected) rooms stays open instead of one rim crossing space.
    // SOURCE-ATOP like the dressing above: the rim is a rectangle, but the hull it frames has had
    // its rounded corners erased by the chamfer pass. Painting it unclipped left the rim's square
    // corner (and its bolts) hanging in empty space beside every rounded corner — the little
    // detached "ladder" fragments. Clipping to existing hull pixels is the whole fix.
    b.globalCompositeOperation = 'source-atop';
    b.lineWidth = 2;
    for (const r of G.allRects) {
      const [x, y, w, h] = plateRect(r);
      const recipe = HULL_RECIPES[hullMatOf(r.z)] || hullStation;
      (recipe.rim || hullStation.rim)(b, hullPal(r.z), x, y, x + w, y + h);
    }
    b.globalCompositeOperation = 'source-over';

    // floors
    // (a deck tile paints inside its own tile, so a chunk lays only the tiles on its canvas, and one more all round)
    const onCanvas = { x1: Math.floor((VX - 1) / T) - 1, x2: Math.floor((VX + CW + 1) / T) + 1, y1: Math.floor((VY - 1) / T) - 1, y2: Math.floor((VY + CH + 1) / T) + 1 };
    for (const r of G.allRects) if (!rectCulled(r)) (G.isCorridor(r.z) ? bakeCorridorFloor : bakeDeck)(b, r, onCanvas);
    bakeEdgeAO(b);
    bakeCorridorDressing(b);
    bakeWalls(b);
    bakeCorridorMouths(b);

    /* The chamfer pass runs BEFORE bakeRoomLighting (2026-07-25). It used to run after, which made
       a rounded corner the only surface in the room the ceiling lights never touched — the corner
       read as a dark blob beside a lit wall, and no amount of geometric alignment fixes that,
       because the mismatch is tonal. Lighting the corner with everything else is what actually
       makes it connect. */
    // chamfer floor-cut + curved interior wall pass — depth order, same as the rim pass above
    for (const [ccx, ccy, kind] of chamfersByDepth) {
      if (tileCulled(ccx, ccy) || cornerMissesCanvas(ccx, ccy, kind)) continue;   // see A CHUNK PAINTS ONLY WHAT CAN REACH IT
      const X = ccx * T, Y = ccy * T, A = CORNER[kind], ax = X + A.cx * T, ay = Y + A.cy * T;
      // a rounded corner belongs to the room it was cut from — take that room's wall palette so a
      // coloured room's corner arc doesn't revert to the old universal brown-grey.
      const cPal = wallPal(G.zoneGrid[G.idx(ccx, ccy)]);
      // ...and the SHELL it is cut out of, for the rows this pass has to fill back with hull
      const cHull = hullPal(G.zoneGrid[G.idx(ccx, ccy)]).base;
      /* ONE INTEGER CURVE, SHARED BY EVERY LAYER (2026-07-24). This corner used to be six
         anti-aliased arc() strokes at six different radii (T+2.25, T-2.5, T-5.5, HR-2, T-5..T)
         plus a clip()+fill at radius T for the deck cut — so the deck ended on one curve, the wall
         face sat on another and the crown on a third, and every one of them was AA'd against the
         deck's hard 1px pixels. That is the ragged, unaligned corner.
         Now: a single radius Rc is rasterized into exact per-ROW integer spans. A quarter circle
         crosses each pixel row exactly once, so the spans are complete and gap-free, and the deck
         cut, the wall face band and the outer dark band are all cut from that same edge — the deck
         stops exactly where the wall starts. The face band TAPERS from the side wall's thickness at
         the side end of the arc to the north wall's NFACE at the north end, so the corner flows
         into whichever straight wall it meets instead of stepping. */
      const fine = remastered() ? 1 / 8 : 1;
      const snap = value => Math.round(value / fine) * fine;
      const Rc = T;                                  // THE chamfer radius — every layer uses this one
      const sgnX = A.cx ? -1 : 1, sgnY = A.cy ? -1 : 1;
      /* A NEARER WALL OWNS THE VOID IT STANDS IN — the same law bakeCornerCrown's `put` follows, and
         the corner ART needs it too. A room's tall north face rises `up + capH + 2` = 28px, MORE than
         the 24px a two-tile alley gives it, so it reaches up into the tile of the room behind. When
         that tile is a chamfer, this pass painted its deck cut, face band and foot straight over the
         nearer wall's crown — a dark diagonal bite out of the one bright line that says the wall has
         height. Measured: dropping the chamfer restored the crown ladder exactly. South is nearer, so
         south keeps those rows. `clamp` routes through here, so this covers the whole pass. */
      const fill = (x, y, w, h, c) => {
        if (w <= 0 || h <= 0) return;
        for (let cx0 = x; cx0 < x + w; ) {   // (grouped by the limit as it cuts this rect — see bakeCornerCrown's put)
          const lim = Math.min(y + h, nearerNorthTop(Math.floor(cx0 / T), ccy));
          let cx1 = cx0 + 1;
          while (cx1 < x + w && Math.min(y + h, nearerNorthTop(Math.floor(cx1 / T), ccy)) === lim) cx1++;
          const yEnd = lim;
          if (yEnd > y) { b.fillStyle = c; b.fillRect(cx0, y, cx1 - cx0, yEnd - y); }
          cx0 = cx1;
        }
      };
      const outerBand = U.shade(cPal.base, -0.62);   // the same contact-seam tone the straight walls use
      /* THE CORNER CARRIES THE MATERIAL ROUND THE CURVE (2026-08-05, Andrew on a zoomed room corner:
         "notice how it cuts off ... we fixed this for the outer shell now lets do it for the walls").
         The face band here was ONE FLAT `cPal.face` fill. That matched while the straight faces were
         flat too — but the moment they became a graded band carrying the material's rhythm, a flat
         patch at the corner is a seam you cannot unsee, which is exactly the defect this pass had
         been quietly free of before. Same lesson the hull's courseLine taught one layer out: a
         texture has to FOLLOW the curve, and the corner is where the eye checks.
         `cEd` is the corner room's own edge recipe; `arcS` is arc length accumulated ALONG the curve
         by the row walk (ds = hypot(1, Δedge)), so the rhythm keeps a constant spacing round the
         bend instead of stretching with the rows. It is seeded from the first row's world Y, which
         is what phase-locks it to the side wall it leaves — the far end meets the north wall on a cut,
         which is what real coursing does at a corner and what the hull does too. */
      const cEd = WALL_EDGES[wallMatOf(G.zoneGrid[G.idx(ccx, ccy)])] || WALL_EDGES.bulkhead;
      let arcS = null, arcPrev = 0;
      /* A CORNER MEETS THE WALL THAT IS ACTUALLY DRAWN (2026-08-10). `vFace` is how deep the face
         band is at the n/s end of the arc, and on a BOTTOM corner it was hardcoded to FACEW — the
         south wall's nominal thickness. But the south wall has no visible inner face (see the note
         in bakeWalls), so on a straight south tile those rows are DECK. The corner painted them
         solid wall tone, which is the dark block Andrew circled: "there is areas where the literal
         wall is creeping through the interior." It reads as a chunk of wall sitting a tile inside
         the room because that is exactly what it is.
         Taking the south wall's REAL drawn depth (`FACEW * southFoot`, 0 by default) makes the
         inner ellipse reach the tile's own bottom edge, so the face tapers to nothing at the south
         end and the deck runs to the same row it does on the tile next door. At southFoot 1 the
         old geometry comes back unchanged. Same law as the straight walls: one wall, one
         convention — a corner may not assert a surface its own straight run does not have. */
      const sFoot = Math.max(0, Math.min(1, DEPTH.southFoot));
      const vFace = sgnY < 0 ? NFACE : Math.round(FACEW * sFoot);
      // how much of the corner's foot dressing survives at a given point along the arc: full where
      // it leaves the side wall, tapering to the south wall's own (absent) foot at the other end.
      const footAt = ady => sgnY < 0 ? 1 : Math.max(0, Math.min(1, sFoot + (1 - sFoot) * (1 - ady / Rc)));
      const aIn = Math.max(1, Rc - FACEW), bIn = Math.max(1, Rc - vFace);
      eachCornerRow(kind, ax, ay, Rc, (py, edge) => {
        const ady = Math.abs(py + fine / 2 - ay);
        if (edge == null) { fill(X, py, T, fine, cHull); return; }       // row lies wholly outside the curve
        /* THE INNER BOUNDARY IS AN ELLIPSE, NOT A CIRCLE — this is the whole reason corners never
           quite met their walls. The deck's edge at a rounded corner has to land on TWO straight
           walls: x = Xroom + FACEW on the side wall (4px) and y = Yroom + NFACE on the north wall
           (9px). At T=12 those sit 8 and 3 from the corner's centre, so NO single radius can touch
           both — a concentric circle, however finely rasterized, is guaranteed to miss one of them,
           and it was missing the north wall by 2px (Andrew drew the line: 2026-07-25).
           Semi-axes Rc-FACEW and Rc-<the n/s wall's own depth> make it meet both dead on, and the
           face thickness then tapers from the side wall's to the north wall's entirely on its own —
           no hand-tuned taper term, which is what the old `faceW` guess was. */
        /* Rows the ellipse doesn't reach carry no inner boundary at all: the face runs to the tile
           edge and there is NO contact seam. Forcing the inner x to the centre instead put it exactly
           on the tile boundary and painted the seam tone there every such row — a dark 1px stripe
           down the handoff column, drawn OVER the straight wall's face. Everything is clamped to the
           chamfer's own tile now, so no layer can reach into its neighbour. */
        /* the inner boundary takes SHAPE.cornerN too, or the face band would be the difference
           between a chamfered outer edge and a still-elliptical inner one — a wall that fattens
           through the middle of the cut. Same n === 2 verbatim-sqrt rule as eachCornerRow. */
        const ty = ady / bIn;
        const hasInner = ty < 1;
        const cn = Math.max(0.35, +SHAPE.cornerN || 2);
        const dxIn = !hasInner ? 0
                   : cn === 2 ? aIn * Math.sqrt(1 - ty * ty)
                              : aIn * Math.pow(1 - Math.pow(ty, cn), 1 / cn);
        const inner = hasInner ? (sgnX < 0 ? snap(ax - dxIn) : snap(ax + dxIn))
                               : (sgnX < 0 ? X + T : X);
        const clamp = (x0, x1, c) => fill(Math.max(X, x0), py, Math.min(X + T, x1) - Math.max(X, x0), fine, c);
        if (sgnX < 0) clamp(X, edge, cHull); else clamp(edge + 1, X + T, cHull);      // 1. cut the deck
        if (sgnX < 0) clamp(edge - 3, edge, outerBand); else clamp(edge + 1, edge + 4, outerBand);
        /* 2. the face: BODY, then a shadowed foot where it meets the deck. Deliberately NO lit top
           course in here — the straight wall's lit course sits 14px higher, up in the crown, so its
           in-tile face is body+foot too. Painting a course at the tile's outer edge instead put a
           lum-65 band against a lum-32 wall (the ellipse's b semi-axis is only 3px, so most rows
           never reach it and fell into the "outer sliver" case, which lit the WHOLE run). The lit
           top belongs to the crown raster on the tall side and to the crest band on the side wall. */
        const lo = Math.min(edge, inner), hi = Math.max(edge, inner);
        /* the band, graded across its DEPTH exactly as bakeSideFace grades a straight one: depth 0
           sits at `edge` (the outer/crown side) and grows toward the deck contact, whichever way the
           corner faces. Identical ramp constants, so the corner and the straight it joins are the
           same surface at the join row. */
        if (arcS === null) { arcS = py; arcPrev = edge; }
        else { arcS += Math.hypot(1, edge - arcPrev); arcPrev = edge; }
        const cBase = cEd.glass ? U.shade(cPal.base, -0.55) : cPal.face;
        const bw = hi + 1 - lo;
        const onMark = cEd.pitch > 0 && ((Math.round(arcS) % cEd.pitch) + cEd.pitch) % cEd.pitch === 0;
        for (let ix = lo; ix <= hi; ix++) {
          const d = sgnX < 0 ? ix - lo : hi - ix;
          const t = bw <= 1 ? 0 : d / (bw - 1);
          let c = U.shade(cBase, 0.12 - 0.38 * t);
          for (const [rd, lift] of (cEd.runs || [])) if (rd === d) c = U.shade(cBase, lift);   // runs bend round too
          if (onMark) c = U.shade(cBase, cEd.joint);
          else if (cEd.speck && h2(ix, py, 'wedge') % 3 === 0) c = U.shade(cBase, 0.18);
          clamp(ix, ix + 1, c);
        }
        if (hasInner) {
          // the foot mirrors wallFoot's depth AND grading exactly (4px / 2px / 1px, -0.24 / -0.40 /
          // -0.58). A 2px flat foot against the straight wall's graded 4px one left the corner ~9
          // luminance brighter than the wall it joins, which reads as a mismatch even once the
          // geometry lines up.
          const ff = footAt(ady);
          for (const [d0, k] of [[4, -0.24], [2, -0.40], [1, -0.58]]) {
            const d = Math.round(d0 * ff);
            if (d <= 0) continue;
            if (sgnX < 0) clamp(Math.max(lo, inner - d), inner, U.shade(cPal.face, k));
            else clamp(inner + 1, Math.min(hi + 1, inner + 1 + d), U.shade(cPal.face, k));
          }
          clamp(inner, inner + 1, outerBand);                                        // contact seam onto the deck
        }
      }, fine);
      /* The inner boundary is nearly HORIZONTAL where it meets the north/south wall and nearly
         VERTICAL where it meets the side wall. A per-ROW walk lays exactly one seam pixel per row,
         which is right on the steep stretch but leaves the shallow one sparse — so against the
         straight wall the deck appeared to start a row early and the contact line broke up. Walk the
         COLUMNS as well and lay the seam at the ellipse's y: the contact line is then continuous the
         whole way round and terminates on both straight walls' own seams. Same row/column duality
         the crown needed. */
      for (let ix = X; ix < X + T; ix += fine) {
        const adx = Math.abs(ix + fine / 2 - ax);
        if (adx >= aIn) continue;
        const dy = bIn * Math.sqrt(1 - (adx / aIn) * (adx / aIn));
        const py = sgnY < 0 ? snap(ay - dy) : snap(ay + dy);
        if (py < Y || py >= Y + T) continue;
        // same graded foot as the row pass, so the shallow stretch is shaded like the steep one —
        // and tapering the same way, or the column walk would put back the wall block the row walk
        // just stopped drawing (this is the SHALLOW stretch, i.e. the south end, so it carries most
        // of it).
        const ff = footAt(Math.abs(py + fine / 2 - ay));
        if (ff > 0.001) {
          for (const [d0, k] of [[4, -0.24], [2, -0.40], [1, -0.58]]) {
            for (let j = 1; j <= Math.round(d0 * ff); j++) {
              const fy = sgnY < 0 ? py - j : py + j;
              if (fy >= Y && fy < Y + T) fill(ix, fy, fine, 1, U.shade(cPal.face, k));
            }
          }
          fill(ix, py, fine, 1, outerBand);
        }
      }
      const cZone = G.zoneGrid[G.idx(ccx, ccy)];
      const cRoom = !G.isCorridor(cZone);
      const cCy = cornerArcCy(kind, ay, Y, HR, cRoom);   // the outline circle's centre — lifted on a top corner
      // HULL RIM — the outer silhouette's own curve (HR), concentric with the interior one and now
      // rasterized off the SAME row walk, so the two curves stay a fixed pixel distance apart all
      // the way round instead of one being a crisp staircase beside a soft anti-aliased stroke.
      // It rides the SAME centre as the ring: left at ay on a lifted corner it would rule a rim
      // straight across the middle of the standing wall face.
      eachCornerRow(kind, ax, cCy, HR, (py, ex) => {
        if (ex == null) return;
        // the rim belongs to the room the corner was cut from — the same rule the straight rim pass
        // follows. It was the literal pre-axis constant, so a clad room reverted to shell-grey here.
        fill(A.cx ? ex : ex - 1, py, 2, fine, hullPal(cZone).rim);
      }, fine);

      /* THE CROWN RING carries the wall's lit top surface around the arc, so the bright line that
         defines a wall does not die at the corners — and on a TOP corner the SAME circle, centred
         higher, is also what stands the wall up. One profile, one radius, no ease on the outline. */
      const cCapW = sideCapW();
      let reach = null;
      if (kind === 'tl' || kind === 'tr') crownReach.set(ccx + ',' + ccy, reach = new Map());
      /* the strip is rendered at the SAME face height the straight north wall uses, and anchored two
         tiles back from the corner so the recipe's per-tile hash variation lines up with the wall the
         corner is joining instead of restarting at the arc. */
      const cMat = wallMatOf(cZone);
      const cUp = Math.max(0, Math.round(cRoom ? WALL.up : WALL.corUp));
      const cStrip = faceStrip(cMat, cPal, cUp + (cRoom ? NFACE : 5));
      bakeCornerCrown(b, cPal, cEd, cStrip, kind, X, Y, ax, ay, Rc, HR, cCapW,
                      cornerCapFar(kind, cCapW, Math.max(2, Math.round(WALL.capH))), cCy, reach,
                      hullEdge(cZone));
    }

    bakeRoomLighting(b);   // after the chamfers, so a rounded corner is lit like every other surface
    if (nextSurfaces() && WorldSurface.paintFixtures) wallFixtures = WorldSurface.paintFixtures(b, G,
      Object.assign(fixtureOpts(), { viewport: { x: VX, y: VY, w: CW, h: CH } }));

    // faint room name plates (the v7 floor-code stencil, generalized)
    b.font = "7px 'VT323','Courier New',monospace"; b.fillStyle = 'rgba(255,255,255,0.07)'; b.textAlign = 'left';
    for (const id of G.ROOM_IDS) {
      const z = G.zones[id]; if (!z) continue;
      const nm = (G.nameOf(id) || '').toUpperCase();
      if (nm) b.fillText(nm, (z.x2 - 2) * T - 4, (z.y2 + 1) * T - 4);
    }

    bakeHullExtrusion(b);
    bakeInterstitialShadow(b);   // after the skirts: it only claims pixels no wall painted
    b.setTransform(1, 0, 0, 1, 0, 0);
    return baseCv;
  }

  /* ---------- public ---------- */
  function setBakeState(geo, viewport) {
    // belt-and-suspenders: never allocate gigabytes for a malformed/oversized imported geometry
    // (the model's MAX_SPAN normally keeps this far below the ceiling).
    if (geo.W * geo.H > 16e6) {
      return false;
    }
    G = geo; T = geo.TILE; HR = T + pad; W = geo.W; H = geo.H;
    // (the chunks one bakeIncremental call bakes share them: one geometry, one set of knobs, nothing changes in between)
    if (geo !== sharedGeo) {
      wallPalCache = null;   // per-room wall palettes are derived from THIS geometry — never reuse across bakes
      resetHullPalCache();   // ...and so are the per-room exterior shells
    }
    // the rendered face strips the curved surfaces sample: kept while nothing they are rendered from has changed (STRIPS
    // OUTLIVE A BAKE)
    syncStripCache();
    viewportRects = [];    // ...and so are the window holes the wall pass punches
    crownRects = [];       // ...and the crown rects the ambient cut reads back
    cornerFaceRects = [];  // actual curved wall pixels, shared with the light receiver
    doorOcclusion = [];
    faceRuns = new Map();
    crownReach = new Map();   // ...and the corner crown's measured reach, which the mask erase reads back
    VX = viewport ? viewport.x : 0; VY = viewport ? viewport.y : 0;
    CW = viewport ? viewport.w : W; CH = viewport ? viewport.h : H;
    const reach = dirtyPadPx() + T;
    cullBox = viewport ? [VX - reach, VY - reach, VX + CW + reach, VY + CH + reach] : null;
    lampPos = []; wallFixtures = []; chamferAt = {}; extN = new Set();
    extNByCol = null;   // ...and the tall-north-face column index the corner ring's depth clip reads
    for (const [cx, cy, k] of geo.chamfers) chamferAt[cx + ',' + cy] = k;
    buildEdges();
    return true;
  }

  function blankBake(geo) {
    const blank = canvas(1, 1);
    return { baseCv: blank, lightCv: blank, doorOccluders: [], W: geo.W, H: geo.H, origin: geo.origin, flickers: [], lamps: [] };
  }

  // Copy the final, already lit wall art once. Transparent glass and the open
  // throat stay transparent; the renderer only depth-sorts these small sprites.
  function buildDoorOccluders(baseCv) {
    return doorOcclusion.filter(d => d.x < VX + CW && d.x + d.w > VX && d.y < VY + CH && d.y + d.h > VY).map(d => {
      const image = canvas(d.w, d.h), raw = image.getContext('2d');
      // Capture the same dense art plate as the surrounding wall. The original
      // canvas and clip remain the exact geometry/depth authority.
      const b = remastered() ? IndustrialTextures.detailContext(raw) : raw;
      b.beginPath();
      for (const [x, y, w, h] of d.rects) b.rect(x - d.x, y - d.y, w, h);
      b.clip(); b.drawImage(baseCv, VX - d.x, VY - d.y);
      // Glass is translucent decoration, not an opaque barrier. Its tint is
      // already in the base; copying it again would darken the empty station.
      for (const v of viewportRects) b.clearRect(v.x - d.x, v.y - d.y, v.w, v.h);
      return { x: d.x, y: d.y, w: d.w, h: d.h, sortY: d.sortY, image };
    });
  }

  // Build the clip during the bake, so the frame loop never reads surface pixels.
  function interiorLightPath(cv, preRead) {
    if (typeof Path2D === 'undefined') return null;
    const pixels = preRead || cv.getContext('2d').getImageData(0,0,cv.width,cv.height).data;
    const path=new Path2D();
    let active=new Map();
    for(let y=0;y<=cv.height;y++) {
      const next=new Map();
      if(y<cv.height)for(let x=0;x<cv.width;) {
        if(!pixels[(y*cv.width+x)*4+3]){x++;continue;}
        const start=x;while(x<cv.width&&pixels[(y*cv.width+x)*4+3])x++;
        const key=start+','+x,prior=active.get(key);
        next.set(key,prior||{x:start,y,w:x-start});active.delete(key);
      }
      for(const r of active.values())path.rect(r.x,r.y,r.w,y-r.y);
      active=next;
    }
    return path;
  }

  // `chunk`: a BUILD MODE chunk keeps only its canvases and lists (bakeChunk) — the interior clip path and door
  // occluders are whole-station parts (stitchWhole builds them from the stitched pixels), so a chunk skips their readbacks
  function bakeViewport(geo, viewport, chunk) {
    if (!setBakeState(geo, viewport)) return blankBake(geo);
    const baseCv = buildBase();
    const { lightCv, interiorCv, flickers, lamps } = buildLightMap();
    const inside = !chunk && interiorCv.getContext('2d').getImageData ? interiorCv.getContext('2d').getImageData(0, 0, CW, CH).data : null;
    const interiorPath = chunk ? null : interiorLightPath(interiorCv, inside);
    const doorOccluders = chunk ? [] : buildDoorOccluders(baseCv);
    return { baseCv, lightCv, interiorCv, interiorPath, doorOccluders, W: geo.W, H: geo.H, origin: geo.origin, flickers, lamps, wallFixtures,
      viewport: viewport || { x: 0, y: 0, w: geo.W, h: geo.H }, doorRecords: doorOcclusion, glassRects: viewportRects };
  }

  /* THE WHOLE STATION IS ITS CHUNKS, STITCHED (2026-10-14, the busy-station walk). BUILD MODE's first edit cuts the chunks
     it does not re-bake from the live world's whole-station bake (slicedChunks), and every later edit compares — and
     composes — them with freshly baked chunks. A whole-station canvas is not a chunk canvas: the same art drawn at another
     canvas size and offset rounds a level differently here and there, a chunk's rim differs where a pass reads past its
     edge, and on a 1464px floor the cut chunks disagreed with fresh ones by ~6k pixels (0.8-1.1 M before the plate-grid
     fix above). So a station larger than one chunk is baked AS its chunks and stitched (stitchWhole): the world's bake, the
     chunks BUILD MODE cuts from it, the ones it re-bakes and the floor it hands back on SAVE & EXIT are one set of pixels by
     construction. A one-chunk station, or a set stitchWhole refuses, bakes whole as before. */
  function bake(geo) {
    const grid = chunkGrid(geo);
    if (grid.cols * grid.rows > 1) {
      const whole = stitchWhole(geo, bakeIncremental(geo, null, null));
      if (whole) return whole;
    }
    return bakeViewport(geo, null);
  }

  const chunkKey = (cx, cy) => cx + ',' + cy;
  function chunkGrid(geo) {
    return {
      cols: Math.max(1, Math.ceil(geo.W / CHUNK_PX)),
      rows: Math.max(1, Math.ceil(geo.H / CHUNK_PX)),
      chunkPx: CHUNK_PX
    };
  }
  /* EVERY CHUNK IS A WHOLE SQUARE (2026-10-14, the busy-station walk: a room past the south edge re-baked the whole bottom row
     of chunks). An edge chunk used to end at the floor's edge, so a floor that grew or shrank there changed the size of every
     chunk along it, and a chunk of another size is another bake. A chunk is CHUNK_PX square wherever it lies: the floor's
     margin is wider than anything a tile paints, so past the floor's edge a chunk is transparent (the live world's stitched
     floor and a BUILD MODE frame drew the same pixels either way, measured on the busy station and a station of every
     material), and growth there re-bakes only the chunks its rects reach. A chunk is never resized to follow the edge
     instead: on the GPU a scratch layer of another size samples a pixel here and there differently (6 dense-plate pixels,
     Δ25, on the busy station's bottom row), so a resized chunk is not the chunk a fresh bake paints. */
  function chunkViewport(geo, cx, cy) {
    return { x: cx * CHUNK_PX, y: cy * CHUNK_PX, w: CHUNK_PX, h: CHUNK_PX };
  }
  // a rect is padded by the dirty reach (what a tile there can paint) unless it names its own (`pad`, in px: a room's name
  // plate changes only the text's pixels — worldmodel nameplateRect)
  function dirtyRectToLocalPx(geo, r) {
    const t = geo.TILE, p = typeof r.pad === 'number' && r.pad >= 0 ? r.pad : dirtyPadPx();
    return {
      x1: Math.max(0, (r.x1 - geo.origin.tx) * t - p),
      y1: Math.max(0, (r.y1 - geo.origin.ty) * t - p),
      x2: Math.min(geo.W, (r.x2 + 1 - geo.origin.tx) * t + p),
      y2: Math.min(geo.H, (r.y2 + 1 - geo.origin.ty) * t + p)
    };
  }
  function dirtyChunks(geo, dirtyRects) {
    const grid = chunkGrid(geo);
    if (!dirtyRects || !dirtyRects.length) {
      const all = [];
      for (let cy = 0; cy < grid.rows; cy++) for (let cx = 0; cx < grid.cols; cx++) all.push({ cx, cy, key: chunkKey(cx, cy) });
      return all;
    }
    const seen = new Set(), out = [];
    for (const r of dirtyRects) {
      const px = dirtyRectToLocalPx(geo, r);
      const x0 = Math.max(0, Math.floor(px.x1 / CHUNK_PX));
      const y0 = Math.max(0, Math.floor(px.y1 / CHUNK_PX));
      const x1 = Math.min(grid.cols - 1, Math.floor(Math.max(0, px.x2 - 1) / CHUNK_PX));
      const y1 = Math.min(grid.rows - 1, Math.floor(Math.max(0, px.y2 - 1) / CHUNK_PX));
      for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
        const key = chunkKey(cx, cy);
        if (!seen.has(key)) { seen.add(key); out.push({ cx, cy, key }); }
      }
    }
    return out;
  }
  function rectIntersectsChunk(r, c) {
    if (!r) return true;
    return c.x < r.x + r.w && c.x + c.w > r.x && c.y < r.y + r.h && c.y + c.h > r.y;
  }
  function chunkRefsForRect(geo, rect) {
    const grid = chunkGrid(geo);
    if (!rect) return null;
    const x0 = Math.max(0, Math.floor(rect.x / CHUNK_PX));
    const y0 = Math.max(0, Math.floor(rect.y / CHUNK_PX));
    const x1 = Math.min(grid.cols - 1, Math.floor(Math.max(0, rect.x + rect.w - 1) / CHUNK_PX));
    const y1 = Math.min(grid.rows - 1, Math.floor(Math.max(0, rect.y + rect.h - 1) / CHUNK_PX));
    const out = [];
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) out.push({ cx, cy, key: chunkKey(cx, cy) });
    return out;
  }
  function visibleChunks(baked, rect) {
    if (!baked || !baked.chunked) return [];
    return baked.chunks.filter(c => rectIntersectsChunk(rect, c));
  }
  function expectedChunkKeysForRect(baked, rect) {
    if (!baked || !baked.chunked || !rect) return [];
    const cols = Math.max(1, Math.ceil(baked.W / CHUNK_PX));
    const rows = Math.max(1, Math.ceil(baked.H / CHUNK_PX));
    const x0 = Math.max(0, Math.floor(rect.x / CHUNK_PX));
    const y0 = Math.max(0, Math.floor(rect.y / CHUNK_PX));
    const x1 = Math.min(cols - 1, Math.floor(Math.max(0, rect.x + rect.w - 1) / CHUNK_PX));
    const y1 = Math.min(rows - 1, Math.floor(Math.max(0, rect.y + rect.h - 1) / CHUNK_PX));
    const keys = [];
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) keys.push(chunkKey(cx, cy));
    return keys;
  }
  function missingVisibleChunks(baked, rect) {
    if (!baked || !baked.chunked || !rect) return [];
    return expectedChunkKeysForRect(baked, rect).filter(k => !baked.chunkMap.has(k));
  }
  function sameChunkFrame(prev, geo) {
    return !!(prev && prev.chunked && prev.W === geo.W && prev.H === geo.H && prev.origin &&
      prev.origin.tx === geo.origin.tx && prev.origin.ty === geo.origin.ty && prev.chunkPx === CHUNK_PX);
  }
  function bakeChunk(geo, cx, cy, usedAt) {
    const viewport = chunkViewport(geo, cx, cy);
    const baked = bakeViewport(geo, viewport, true);
    sharedGeo = geo;   // the next chunk of this call keeps the strips and palettes this one made
    return { key: chunkKey(cx, cy), cx, cy, x: viewport.x, y: viewport.y, w: viewport.w, h: viewport.h,
      baseCv: baked.baseCv, lightCv: baked.lightCv, interiorCv: baked.interiorCv,
      flickers: baked.flickers, lamps: baked.lamps || [], wallFixtures: baked.wallFixtures || [], usedAt: usedAt || 0,
      doorRecords: baked.doorRecords || null, glassRects: baked.glassRects || null };
  }
  function pruneChunkMap(chunkMap, maxRetainedChunks, requiredKeys) {
    if (!maxRetainedChunks || chunkMap.size <= maxRetainedChunks) return { evicted: 0 };
    const required = requiredKeys || new Set();
    const victims = Array.from(chunkMap.values()).filter(c => !required.has(c.key))
      .sort((a, b) => (a.usedAt || 0) - (b.usedAt || 0));
    let evicted = 0;
    while (chunkMap.size > maxRetainedChunks && victims.length) {
      const c = victims.shift();
      chunkMap.delete(c.key);
      evicted++;
    }
    return { evicted };
  }
  function uniqueFlickers(chunks, field) {
    const seen = new Set(), out = [];
    for (const c of chunks) for (const f of (c[field || 'flickers'] || [])) {
      const key = Math.round(f.x * 1000) + ',' + Math.round(f.y * 1000) + ',' + Math.round(f.r * 1000);
      if (!seen.has(key)) { seen.add(key); out.push(f); }
    }
    return out;
  }
  /* THE FLOOR GREW, THE FRAME DID NOT MOVE (2026-10-13). A room stamped past the station's south or east edge (or one
     removed there) changes W/H but not the origin, so every local pixel coordinate — and every chunk's content — is
     unchanged except near the edit, which the dirty rects name exactly as for any in-frame edit. It used to count as a
     new frame and re-bake every visible chunk: ~6 s on a large station for one room. Chunks whose rect is unchanged in
     the new frame are kept; an edge chunk the new size reshapes is dropped (a visible one re-bakes below). An origin
     move still re-bakes everything: the bake hashes some marks by local coordinates, so a shifted chunk would not be
     pixel-identical to a fresh one. (Since every chunk is a whole square, an edge chunk keeps its rect too.) */
  /* ...AND THE PLATE DENSITY DID NOT MOVE EITHER (2026-10-14). The density follows the floor's larger side, so a room past
     the east edge of a wide station (or the south edge of a tall one) changes it: every kept chunk's dense plate was painted
     at the old density, at another size than a fresh chunk's (9 chunks on the busy-station walk). Then nothing is kept. */
  function samePlateDensity(prev, geo) {
    return paintedDensity(prev.W, prev.H) === paintedDensity(geo.W, geo.H);
  }
  function keptChunks(prev, geo) {
    if (!(prev && prev.chunked && prev.chunkMap && prev.origin && prev.chunkPx === CHUNK_PX &&
      prev.origin.tx === geo.origin.tx && prev.origin.ty === geo.origin.ty && samePlateDensity(prev, geo))) return null;
    const grid = chunkGrid(geo), kept = new Map();
    for (const c of prev.chunkMap.values()) {
      if (c.cx >= grid.cols || c.cy >= grid.rows) continue;
      const v = chunkViewport(geo, c.cx, c.cy);
      if (v.x === c.x && v.y === c.y && v.w === c.w && v.h === c.h) kept.set(c.key, c);
    }
    return kept;
  }
  /* THE WORLD'S BAKE IS ALREADY THE FLOOR (2026-10-13, Andrew: "a huge delay in build mode"). BUILD MODE opens on the
     live world's whole-station bake (entry never re-bakes), so its FIRST edit found no chunks to keep and re-baked every
     visible one — ~4.5 s on a large station for the first room or rename. A whole-station bake paints the same pixels a
     chunk does (the chunk contract, one density per station), so the chunks an edit cannot reach are CUT from it: 1:1
     copies of its base, light and interior canvases and of its dense plate. Same origin only (a moved origin re-bakes
     everything, as before), and only the chunks whose rect the new frame keeps; a cut that would not land on whole plate
     pixels is skipped, and that chunk bakes. */
  function slicedChunks(prev, geo) {
    const whole = prev && prev.viewport;
    if (!(prev && !prev.chunked && prev.baseCv && prev.lightCv && prev.origin && whole && whole.x === 0 && whole.y === 0 &&
      whole.w === prev.W && whole.h === prev.H && prev.origin.tx === geo.origin.tx && prev.origin.ty === geo.origin.ty &&
      samePlateDensity(prev, geo))) return null;
    // only a bake made of chunks cuts back into them exactly (bake(): THE WHOLE STATION IS ITS CHUNKS, STITCHED); a
    // whole-canvas bake is not one — not even of a one-chunk floor: its canvas is the floor's size, a chunk's is CHUNK_PX
    // square, and on the GPU a scratch layer of another size samples a pixel here and there differently — so its chunks bake
    const prevGrid = chunkGrid(prev);
    if (!prev.stitched) return null;
    const grid = chunkGrid(geo), old = { W: prev.W, H: prev.H }, out = new Map();
    // (a chunk of the old floor: past its edge the cut is transparent, as a fresh chunk is there)
    const cut = (cv, v) => {
      if (!cv) return null;
      const c = canvas(v.w, v.h), g = c.getContext('2d');
      g.imageSmoothingEnabled = false; g.drawImage(cv, -v.x, -v.y);
      return c;
    };
    for (let cy = 0; cy < grid.rows; cy++) for (let cx = 0; cx < grid.cols; cx++) {
      const v = chunkViewport(geo, cx, cy), o = chunkViewport(old, cx, cy);
      if (cx >= prevGrid.cols || cy >= prevGrid.rows || v.x !== o.x || v.y !== o.y || v.w !== o.w || v.h !== o.h) continue;
      const baseCv = cut(prev.baseCv, v);
      if (typeof IndustrialTextures !== 'undefined' && IndustrialTextures.cropBase && !IndustrialTextures.cropBase(prev.baseCv, baseCv, v.x, v.y)) continue;
      out.set(chunkKey(cx, cy), { key: chunkKey(cx, cy), cx, cy, x: v.x, y: v.y, w: v.w, h: v.h,
        baseCv, lightCv: cut(prev.lightCv, v), interiorCv: cut(prev.interiorCv, v),
        flickers: prev.flickers || [], lamps: prev.lamps || [], wallFixtures: prev.wallFixtures || [], usedAt: 0,
        doorRecords: prev.doorRecords || null, glassRects: prev.glassRects || null });
    }
    return out;
  }
  /* ONE CALL, ONE SET OF STRIPS. Every chunk bake renders the face strips its curved walls sample (a canvas and a GPU
     readback each, on the busy station ~6 ms a chunk) and derives the rooms' palettes, and a room edit bakes up to a dozen
     chunks of the same floor in one call. They are shared across that call's chunks (sharedGeo), never across calls. */
  let sharedGeo = null, ditherQueue = null;
  function bakeIncremental(geo, previous, dirtyRects, opts) {
    sharedGeo = null;   // the first chunk of this call starts from fresh caches
    ditherQueue = [];
    try { return bakeIncrementalShared(geo, previous, dirtyRects, opts); }
    finally {
      sharedGeo = null;
      const queued = ditherQueue; ditherQueue = null;
      for (const d of queued) ditherLight(d.L, d.w, d.h, d.vx, d.vy);
    }
  }
  function bakeIncrementalShared(geo, previous, dirtyRects, opts) {
    opts = opts || {};
    const same = sameChunkFrame(previous, geo), grown = same ? null : (keptChunks(previous, geo) || slicedChunks(previous, geo));
    const reuse = same || !!grown;
    const generation = reuse ? (previous.generation || 0) + 1 : 1;
    const chunkMap = same ? new Map(previous.chunkMap) : grown || new Map();
    const visible = chunkRefsForRect(geo, opts.visibleRect);
    const visibleKeys = new Set((visible || []).map(c => c.key));
    // an edit with no rects re-bakes the whole station: nothing kept is still true, so it is a reset — the visible chunks
    // bake now and the rest lazily as they pan into view (as on any reset), never every chunk of the station in one frame
    const everything = reuse && !(same && opts.onlyMissingVisible) && !(dirtyRects && dirtyRects.length) && !!visible;
    if (everything) chunkMap.clear();
    let dirty = (same && opts.onlyMissingVisible) ? [] : (reuse ? dirtyChunks(geo, dirtyRects) : dirtyChunks(geo, []));
    if ((!reuse || everything) && visible) dirty = dirty.filter(d => visibleKeys.has(d.key));
    // with no viewport the caller wants the whole floor, like a cold bake: chunks a grown frame dropped or added fill in too
    if (grown && !visible) for (const d of dirtyChunks(geo, [])) if (!chunkMap.has(d.key) && !dirty.some(x => x.key === d.key)) dirty.push(d);
    const bakedNow = [];
    for (const d of dirty) { const c = bakeChunk(geo, d.cx, d.cy, generation); chunkMap.set(d.key, c); bakedNow.push(c); }
    const requiredKeys = new Set(dirty.map(d => d.key));
    let visibleBaked = 0;
    for (const v of (visible || [])) {
      requiredKeys.add(v.key);
      const existing = chunkMap.get(v.key);
      if (existing) existing.usedAt = generation;
      else {
        const c = bakeChunk(geo, v.cx, v.cy, generation);
        chunkMap.set(v.key, c); bakedNow.push(c);
        visibleBaked++;
      }
    }
    const pruned = pruneChunkMap(chunkMap, opts.maxRetainedChunks, requiredKeys);
    const chunks = Array.from(chunkMap.values()).sort((a, b) => (a.cy - b.cy) || (a.cx - b.cx));
    /* THE LIGHTS ARE THE FLOOR'S NOW, NOT EVERY FLOOR A CHUNK EVER SAW (2026-10-13). Every chunk bake lists the lamps,
       flickers and wall fixtures of the WHOLE station as it stood when that chunk baked, and the cache used to be the union
       of all of them — so a room removed (or moved) in BUILD MODE kept its lamps and fixtures lit from every chunk the
       edit did not reach (3 phantom lamps + 3 fixtures and 116 flickers for 69 after removing one room on the demo
       station). The lists now come from the chunks baked in THIS call (all of them baked against this floor), else they
       carry over unchanged from the cache this one continues (nothing re-baked = nothing moved), else the union. */
    const carried = !bakedNow.length && reuse && previous && previous.lamps && previous.flickers && previous.wallFixtures;
    const lists = field => bakedNow.length ? uniqueFlickers(bakedNow, field) : carried ? previous[field || 'flickers'] : uniqueFlickers(chunks, field);
    return {
      chunked: true, chunks, chunkMap, chunkPx: CHUNK_PX, generation,
      W: geo.W, H: geo.H, origin: geo.origin, flickers: lists(), lamps: lists('lamps'),
      wallFixtures: lists('wallFixtures'),
      stats: { chunkCount: chunks.length, rebakedChunks: dirty.length + visibleBaked, reusedChunks: reuse ? Math.max(0, chunks.length - dirty.length - visibleBaked) : 0,
        dirtyChunks: dirty.map(d => d.key), visibleChunks: visible ? Array.from(visibleKeys) : null,
        evictedChunks: pruned.evicted, fullReset: !reuse }
    };
  }

  /* BUILD MODE HANDS ITS FLOOR BACK (2026-10-13, Andrew: "a huge delay in build mode"). Leaving BUILD MODE after a room
     edit re-baked the whole station for the live world (~2.3 s of SAVE & EXIT on the demo station) although BUILD MODE
     had just painted every chunk of it. When its chunk set covers the floor exactly — every chunk present, in this frame,
     each showing the wall-fixture housings this floor's plan puts in its rect NOW (furniture reaches the bake only
     through that plan; every other edit re-baked the chunks it reaches) — the chunks are stitched into one whole-station bake instead: 1:1 copies of their canvases and dense plates, plus the
     parts only a whole bake has (door occluders and the interior clip), built from the stitched pixels. Anything
     less returns null and the world bakes as before. */
  // the housings a bake paints into one chunk rect (WorldSurface.paintFixtures' own cull), as a comparable key
  const paintedIn = (fx, c) => (fx || []).filter(f => !(f.fixtureX + 5 <= c.x || f.fixtureX - 5 >= c.x + c.w || f.fixtureY + 6 <= c.y || f.fixtureY - 2 >= c.y + c.h))
    .map(f => f.id + '@' + f.fixtureX + ',' + f.fixtureY + ':' + f.base).sort().join(';');
  function stitchWhole(geo, baked) {
    if (!baked || !baked.chunked || !sameChunkFrame(baked, geo)) return null;
    const grid = chunkGrid(geo), cells = [];
    for (let cy = 0; cy < grid.rows; cy++) for (let cx = 0; cx < grid.cols; cx++) {
      const c = baked.chunkMap.get(chunkKey(cx, cy)), v = chunkViewport(geo, cx, cy);
      if (!c || c.x !== v.x || c.y !== v.y || c.w !== v.w || c.h !== v.h || !c.baseCv || !c.lightCv || !c.doorRecords || !c.glassRects) return null;
      cells.push(c);
    }
    if (!setBakeState(geo, null)) return null;
    const plan = nextSurfaces() && WorldSurface.paintFixtures ? WorldSurface.paintFixtures(null, G, fixtureOpts()) : [];
    if (cells.some(c => paintedIn(c.wallFixtures, c) !== paintedIn(plan, c))) return null;
    const baseCv = canvas(W, H), lightCv = canvas(W, H), interiorCv = readbackCanvas(W, H);
    for (const [cv, field] of [[baseCv, 'baseCv'], [lightCv, 'lightCv'], [interiorCv, 'interiorCv']]) {
      const g = cv.getContext('2d'); g.imageSmoothingEnabled = false;
      for (const c of cells) if (c[field]) g.drawImage(c[field], c.x, c.y);
    }
    if (typeof IndustrialTextures !== 'undefined' && IndustrialTextures.stitchBase &&
      !IndustrialTextures.stitchBase(baseCv, cells.map(c => ({ cv: c.baseCv, x: c.x, y: c.y })))) return null;
    const seen = new Set(), unique = (list, key) => list.filter(d => { const k = key(d); if (seen.has(k)) return false; seen.add(k); return true; });
    doorOcclusion = unique([].concat(...cells.map(c => c.doorRecords)), d => 'd' + d.x + ',' + d.y + ',' + d.w + ',' + d.h + ',' + d.sortY);
    viewportRects = unique([].concat(...cells.map(c => c.glassRects)), v => 'g' + v.x + ',' + v.y + ',' + v.w + ',' + v.h);
    lampPos = []; wallFixtures = plan;
    const inside = interiorCv.getContext('2d').getImageData ? interiorCv.getContext('2d').getImageData(0, 0, W, H).data : null;
    const interiorPath = interiorLightPath(interiorCv, inside);
    const doorOccluders = buildDoorOccluders(baseCv);
    return { baseCv, lightCv, interiorCv, interiorPath, doorOccluders, W: geo.W, H: geo.H, origin: geo.origin,
      flickers: baked.flickers, lamps: baked.lamps, wallFixtures, viewport: { x: 0, y: 0, w: geo.W, h: geo.H },
      doorRecords: doorOcclusion, glassRects: viewportRects, stitched: true };
  }

  function drawBase(ctx, baked, ox, oy, visibleRect) {
    const draw = (cv, x, y) => {
      if (typeof IndustrialTextures !== 'undefined' && IndustrialTextures.drawBase(ctx, cv, x, y)) return;
      ctx.drawImage(cv, x, y);
    };
    if (baked && baked.chunked) for (const c of visibleChunks(baked, visibleRect)) draw(c.baseCv, ox + c.x, oy + c.y);
    else if (baked && baked.baseCv) draw(baked.baseCv, ox, oy);
  }
  function drawLight(ctx, baked, ox, oy, visibleRect) {
    if (baked && baked.chunked) for (const c of visibleChunks(baked, visibleRect)) ctx.drawImage(c.lightCv, ox + c.x, oy + c.y);
    else if (baked && baked.lightCv) ctx.drawImage(baked.lightCv, ox, oy);
  }

  /* MATERIAL SAMPLE — paint a small patch of one deck material into any 2D context using the very
     same per-tile painters the station bake uses. The REFIT palette draws its swatches through
     this, so a preview can never drift from the deck it promises. `T` is per-bake module state,
     so it's saved and restored around the sample (a palette redraw must not disturb a live bake). */
  function sampleMaterial(ctx, matId, base, cols, rows, tile) {
    const mat = MAT_PITCH[matId] ? matId : 'plate';
    const fd = Math.max(0, DEPTH.floorDetail);
    const prevT = T;
    T = tile || 12;
    try {
      for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++)
        paintDeck(ctx, mat, base, x, y, x * T, y * T, 'sample', h2(x, y, 'sample'), fd);
    } finally { T = prevT; }
  }

  /* WALL SAMPLE — the wall counterpart of sampleMaterial, painting a strip of interior face
     through the real WALL_RECIPES. VIEWPORT is the special case: it clears its glass to
     transparent, so the sample lays a few stars behind first — which is honest, because a real
     viewport shows the real (moving) sky through exactly that hole. `viewportRects` is saved and
     restored so drawing a palette chip can never inject phantom windows into a live bake. */
  function sampleWall(ctx, matId, base, cols, height, tile) {
    const recipe = WALL_RECIPES[matId] || WALL_RECIPES.plating;
    const prevT = T, prevRects = viewportRects;
    T = tile || 12;
    viewportRects = [];
    const h = Math.max(6, height || 24);
    try {
      const pal = { base, face: U.shade(base, WALL_TONE.face), top: U.shade(base, WALL_TONE.top), cap: U.shade(base, WALL_TONE.cap) };
      if (matId === 'viewport') {                       // the sky the glass will reveal
        ctx.fillStyle = '#05060c'; ctx.fillRect(0, 0, cols * T, h);
        for (let i = 0; i < cols * 4; i++) {
          const r = hp(i * 7, 3, 5);
          ctx.fillStyle = (r % 5) ? 'rgba(200,214,255,0.75)' : 'rgba(255,236,200,0.9)';
          ctx.fillRect(r % (cols * T), (r >>> 8) % h, 1, 1);
        }
      }
      for (let i = 0; i < cols; i++) {
        if (!(nextSurfaces() && WorldSurface.paintWallTile(ctx, matId, pal.base, i * T, 0, T, h, i, { detail: DEPTH.wallDetail })))
          recipe(ctx, pal, i * T, 0, h, { x: i, y: 0, z: 'sample' }, h2(i, 0, 'sample'), true, h);
      }
    } finally { T = prevT; viewportRects = prevRects; }
  }


  /* THE SEAM LAW, readable without a canvas — the exact classifier every paint pass consults, so a
     test of it cannot drift from what the bake actually does. Returns the 'x,y,side' keys of every
     OPEN JOIN (two decks that simply meet); anything passable and absent from this set is a real
     doorway and keeps its sill, track, guide ticks and light spill. */
  const seamOpenJoins = geo => [...classifyJoins(geo)].sort();

  // A close view reuses the real paint, materials and plate phase without
  // touching shared bake state, building lights or reading back the hull.
  function paintDeckDetail(ctx, geo, rect) {
    if (!nextSurfaces() || geo.TILE !== T || !rect) return false;
    bakeDeck(ctx, rect, rect, geo);
    return true;
  }
  return { bake, paintDeckDetail, bakeIncremental, stitchWhole, dirtyChunks, visibleChunks, missingVisibleChunks, drawBase, drawLight, sampleMaterial, sampleWall, sampleHull, seamOpenJoins, wallFloorShadow, CHUNK_PX, LIGHT, WALL, DEPTH, SHAPE, get HULL_EXPOSURE() { return hullLit(); }, hullRampExposure };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = StationBake;
