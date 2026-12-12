/* STARNET — stationbake-hull.js : exterior hull skins, palettes, skirt extrusion & nav lights.
   Loaded before frontend/app/stationbake.js; wired via StationBakeParts.createHull(env). */
(function (root) {
  'use strict';

  function createHull(env) {
    const { WALL, pad, hullC, CORNER, h2, canvas, readbackCanvas, eraseSpandrel, plateStep, detailRef } = env;

  /* ============================ THE EXTERIOR SHELL (HULL SKINS) ============================
     Everything you see of a room from OUTSIDE: the plate surrounding its footprint, the texture
     over that plate, the framed rim, the rounded corner arcs, and the SKIRT — the tall face
     extruded below the station's silhouette, which is what actually reads at a glance.

     Until 2026-08-05 all five came from the five constants above, so every room of every station
     wore the identical dark riveted shell (Andrew, circling exactly those edges: "the outer walls
     are not customizable"). They are per room now. WorldModel.hullMatOfRoom/hullStyleOfRoom are the
     authority; what is here is the PAINT, plus the fallback for geometry arriving without either.

     ---- THERE IS NO "NO SKIN" CASE ANY MORE (2026-08-06) ----
     `G.hullBaseOf` may still answer null, and that means "the shell's own tone" — the hue below,
     which every room that has never been re-clad carries. It used to mean something stronger: a
     whole PARALLEL PALETTE of literal pre-axis constants, kept so that stations already built
     stayed pixel-identical. That property turned out to be the defect Andrew reported — "the
     default still has the previous default mixed in ... make sure the previous shell walls are
     100% gone". A room on the old constants is not a room wearing the STATION skin: it cannot be
     re-toned, it does not answer to the material catalog, and beside a re-clad neighbour it reads
     as a different material entirely.
     So the constants are gone and the default is now an ordinary skin: the STATION material at
     STATION_TONE. What kept the look is that STATION carries its OWN palette ramp (`pal` below,
     the hand-tuned pre-axis ladder re-expressed as ratios of whatever hue the room holds) instead
     of the shared derivation — the same freedom every material already had over its bands, veins
     and dressing. The shell you always had is now a skin you can re-colour. */
  const STATION_TONE = hullC;
  /* ---- THE VACUUM CLAMP: why a hull hue cannot be used at face value ----
     Every other surface in this bake is painted UNDER the ambient mask, which multiplies it down by
     0.77 before you ever see it. The hull is the one surface deliberately left OUTSIDE that mask —
     the skirt hangs in void and renders at its raw baked tones. So the FLOOR_STYLES palette, whose
     hues were chosen to sit in a dark substrate band *once ambient has taken them down*, renders
     roughly four times brighter out there than the same hue does inside the room.

     Measured on the shipped bake, down the middle of a south wall: the station's own shell tops out
     at luma 37, TIMBER at 51, STONE at 55, BRICK at 58 — and brick's mortar spiked to 86, brighter
     than the lit wall crown (79) and the brightest thing on the whole exterior. That is exactly the
     "doesn't look right, needs to be more cohesive" read (Andrew, 2026-08-05): a building glowing
     harder than the station it is bolted to.

     So a chosen hue is clamped into the shell's own value band before anything derives from it.
     Scaling all three channels by one factor preserves the hue exactly — it is a pure exposure
     change, which is the honest model for "this surface gets no light". The floor lifts near-black
     hues (ONYX) so a shell never goes pure void, and the cap is what keeps BONE from painting a
     blazing white building — the same standing law that killed light mode three times. */
  const HULL_LUMA_CAP = 28, HULL_LUMA_FLOOR = 13;
  /* ...EXCEPT AT THE BRIGHT POLE. The clamp above exists to stop a hue picked as a FLOOR SUBSTRATE
     from accidentally glowing when it is used on the one surface ambient never touches. But BONE and
     WHITE are not accidents — they are the palette's deliberate bright end, and nobody lands on them
     by mistake. Flattening them to 28 alongside RUST and COBALT does not make the station cohesive,
     it just makes the palette lie: you pick WHITE and get another dark grey wall.
     So a hue that is already unambiguously bright (luma over the pole) clamps to its own, much
     higher ceiling instead. A white building then really is the brightest thing outside — above the
     lit wall crown at 79, below the ceiling lamps at 127 — which is exactly what a whitewashed wall
     looks like at night, and it stays strictly OPT-IN: you have to go and choose it. */
  const HULL_BRIGHT_POLE = 150, HULL_BRIGHT_CAP = 85;
  const vacuum = hex => {
    const n = parseInt(String(hex).slice(1), 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    if (l < 1) return '#0d0d0d';
    const cap = l > HULL_BRIGHT_POLE ? HULL_BRIGHT_CAP : HULL_LUMA_CAP;
    const k = l > cap ? cap / l : (l < HULL_LUMA_FLOOR ? HULL_LUMA_FLOOR / l : 1);
    if (k === 1) return hex;
    const c = v => Math.max(0, Math.min(255, Math.round(v * k)));
    return '#' + ((1 << 24) | (c(r) << 16) | (c(g) << 8) | c(b)).toString(16).slice(1);
  };

  /* A PURE EXPOSURE STEP — every channel scaled by one factor, so the hue survives untouched and
     only the amount of light on the surface changes. `U.shade` lerps toward WHITE on a lift, which
     desaturates: it is right for a mark sitting ON a surface (a catch-light really is whiter) and
     wrong for restating the SAME material at a different brightness, which is what a shell ramp is.
     Ceiling: nothing on the exterior may out-shine the lit wall crown by much — see the vacuum note
     — so a lift is scaled back if it would carry the result past it. */
  const HULL_LIFT_CEIL = 115;
  const lift = (hex, k) => {
    const n = parseInt(String(hex).slice(1), 16);
    let r = ((n >> 16) & 255) * k, g = ((n >> 8) & 255) * k, b = (n & 255) * k;
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    if (l > HULL_LIFT_CEIL) { const s = HULL_LIFT_CEIL / l; r *= s; g *= s; b *= s; }
    const c = v => Math.max(0, Math.min(255, Math.round(v)));
    return '#' + ((1 << 24) | (c(r) << 16) | (c(g) << 8) | c(b)).toString(16).slice(1);
  };

  /* THE STATION SHELL'S OWN LADDER. These ratios ARE the pre-axis constants: measured off them
     channel by channel against the shell tone they were drawn at, so STATION at STATION_TONE
     reproduces the shipped shell to within a few units per channel — and STATION at any OTHER hue
     is the same shell in that colour, which is the thing the literal constants could never be.
     Multiplicative, not U.shade, precisely so a re-coloured station hull stays the colour you
     picked instead of drifting grey as it climbs (see `lift`). */
  const hullStationPal = raw => {
    const base = vacuum(raw);
    return {
      base,
      seam: lift(base, 1.35), rim: lift(base, 1.56), bolt: lift(base, 1.87),
      arc:  lift(base, 1.56), lit: lift(base, 2.50), dk: lift(base, 0.43),
      edge: lift(base, 1.16),
      bands: [0.43, 0.62, 0.85, 1.20, 1.63, 2.50].map(k => lift(base, k))
    };
  };

  /* A DERIVED SHELL. Same discipline as WALL_TONE: every mark is a U.shade off the room's one hue,
     so any material renders in any colour coherently. The skirt ramp darkens DOWNWARD (away from
     the deck lights, into the void) — that gradient is what gives the station its height, and a
     material that flattens it reads as a sticker rather than a standing wall. */
  const derivedHullPal = raw => {
    const base = vacuum(raw);
    return {
      base,
      seam: U.shade(base, -0.26),
      rim:  U.shade(base, 0.12),
      bolt: U.shade(base, 0.30),
      arc:  U.shade(base, -0.14),
      lit:  U.shade(base, 0.24),
      dk:   U.shade(base, -0.58),
      /* THE EDGE — the top-down ring of shell between a wall's lit crown and the void, on the north,
         east and west. It is the ONLY part of the exterior you see on three of a room's four sides
         (the plate's dressing sits under it and the skirt only hangs on the south), so while the
         wall pass painted it from a module constant a hull skin could not reach three quarters of
         the station. See the note on `edge` in bakeWalls. */
      edge: U.shade(base, 0.02),
      bands: [U.shade(base, -0.74), U.shade(base, -0.64), U.shade(base, -0.50), U.shade(base, -0.32), U.shade(base, -0.12), U.shade(base, 0.14)]
    };
  };
  /* A MATERIAL MAY OWN ITS PALETTE, not just its texture. `HULL_RECIPES[m].pal` is optional and
     defaults to the shared derivation; only STATION supplies one, because its ladder predates the
     axis and is the one every other skin was tuned to sit beside. Resolved through the recipe so
     there is exactly ONE path from (room → hue → paint) — the parallel legacy table is what let a
     pre-existing room fall outside the catalog entirely. */
  /* EXTERIOR EXPOSURE (2026-09-03, Andrew: "look how dark outer space is, then everything else is as
     bright as hell… the outer shell needs a major lighting fix, it's WAY too bright"). The shell hangs
     outside the ambient plate by design, so every skin rendered at its raw authored tone — brighter than
     the lit deck inside it. Nothing lights a hull in vacuum but starlight, so every hull palette, in every
     skin, is scaled by one exposure factor here: hue kept, only the light on it changes. The hull look-lock
     test scales its expected tones by the same constant. */
  /* ...AND THE LIGHT ON IT FADES (2026-09-06, Andrew, with a frame of the default hab: "the shell lighting might
     be just a tad bit too pitch black dark, i think it should have a fade and a bit more brightness but not too
     much"). The flat 0.4 (0.6 "not close", 0.25 "basically pitch black", 2026-09-03) put every stop of the skirt
     ramp within ~20 units of black, so the 40px wall read as a cut-out DARKER than the nebula behind it — a hole,
     not a surface. The light on a hull is not flat: the deck's own light spills over the crown onto the plate
     ring and the top of the skirt and falls away toward the void. So the exposure is two poles now —
     `WALL.hullLit` at the deck line (the plate ring, its rim, bolts and seams, every skin's hshade lift, and the
     top of the skirt) fading to `WALL.hullVoid` at the skirt's foot — stepped per ramp stop, the same six hard
     bands the skirt always had (see fadeBands). Both are crtlab dials under WALL HEIGHT; the hull look-lock reads
     them back through HULL_EXPOSURE / hullRampExposure.
     THE DIAL, measured on the seeded hab down the middle of the south wall (base+light bake, luma): the flat 0.4
     skirt read top-3 rows 21 / upper body 11 / lower body 7 / foot 5 (mean 9.6) under a crown of ~120 and a lit
     deck of ~45. lit .70 / void .34 reads 33 / 15 / 8.5 / 4.6 (mean 12.8) — the top of the wall visibly catches
     the room's light and the foot stays as dark as it was. lit .62 / void .28 barely moved the body (13.9) and
     .76 / .38 (mean 13.7) was already drifting toward the flat 0.6 he called "not close"; the fade is what buys
     the brightness at the top without lifting the whole slab. */
  const hullLit = () => Math.max(0.05, Math.min(1.5, +WALL.hullLit || 0.4));
  const hullVoid = () => Math.max(0, Math.min(hullLit(), +WALL.hullVoid || 0));
  // a hull tone shaded at draw time: darkening as usual, but any LIFT is scaled by the exposure too, so a
  // skin's own highlights (mortar, crests, rivets) cannot climb back out of the dark the palette was put in
  const hshade = (hex, f) => U.shade(hex, f > 0 ? f * hullLit() : f);
  // a pure exposure step on a hex tone — every channel by one factor, hue untouched
  const scaleHex = (hex, k) => {
    const n = parseInt(hex.slice(1), 16);
    const c = v => Math.max(0, Math.min(255, Math.round(v * k)));
    return '#' + ((1 << 24) | (c((n >> 16) & 255) << 16) | (c((n >> 8) & 255) << 8) | c(n & 255)).toString(16).slice(1);
  };
  const exposeHex = hex => scaleHex(hex, hullLit());
  const expose = v => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) ? exposeHex(v)
    : Array.isArray(v) ? v.map(expose)
    : (v && typeof v === 'object') ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, expose(x)]))
    : v;
  const hullPalOf = (matId, raw) => {
    const r = HULL_RECIPES[matId];
    return expose((r && r.pal ? r.pal : derivedHullPal)(raw || STATION_TONE));
  };
  let hullPalCache = null;
  function hullPal(z) {
    const G = env.G;
    let p = hullPalCache && hullPalCache.get(z);
    if (p) return p;
    p = hullPalOf(hullMatOf(z), (G && G.hullBaseOf) ? G.hullBaseOf(z) : null);
    if (!hullPalCache) hullPalCache = new Map();
    hullPalCache.set(z, p);
    return p;
  }
  // FALLBACK ONLY, exactly like wallMatOf: projected geometry always carries hullMatOf.
  // WorldModel.hullMatOfRoom is the authority — change both.
  const hullMatOf = z => {
    const G = env.G;
    const m = (G && G.hullMatOf) ? G.hullMatOf(z) : null;
    return m === 'insulation' ? 'thermal' : HULL_RECIPES[m] ? m : 'station';
  };
  // two footprints share a skirt only if they share a SKIN — see the group note in bakeHullExtrusion
  const hullKeyOf = z => { const p = hullPal(z); return hullMatOf(z) + '|' + p.base; };
  /* THE SHELL'S OWN EDGE, per room. Every site that used to reach for the module-level `wallDk`
     while painting something OUTSIDE a room now asks here instead. `wallDk` is still the wall's
     own dark step (it is a WALL tone) — what moved is the exterior band, which was never the
     wall's to paint. */
  const hullEdge = z => hullPal(z).edge;

  /* SKIRT BANDS. Each entry is [dy, colour]: the silhouette stamped `dy` px down-screen, painted in
     the order given. A stamp OWNS the rows between its own dy and the next (smaller) one, so a list
     descending from `skirt` to 1 paints the skirt bottom-up.

     BANDS ARE DEPTH, VEINS ARE MATERIAL — and that split is the second thing this file learned.
     The first cut emitted one band PER COURSE, so a log wall was 18 stamps and a brick wall 14. It
     was slow (every entry is a full-canvas silhouette composite, per group, per chunk) and, worse,
     it looked wrong: neighbouring stamps sit at neighbouring points on the same ramp, so the
     "shadow under a log" and the log above it came out ~0.1 apart in shade and the whole wall read
     as a flat brown band with faint lines in it. Rendered side by side, TIMBER and STUCCO were the
     same picture. A course line has to be a HARD local contrast — light crest, dark undercut —
     which the ramp fundamentally cannot express because the ramp's job is the opposite: a smooth
     fall into the void. So the ramp stays six stops and every material's texture moved to `veins`,
     one source-atop pass with real pixel control. Keep new materials on that side of the line. */
  const RAMP_T = [0, 0.12, 0.32, 0.55, 0.82, 1];
  const rampStops = skirt => [skirt, skirt - 1, Math.max(3, Math.round(skirt * 0.72)), Math.max(2, Math.round(skirt * 0.45)), 3, 1];
  // six stops from `lo` at the bottom of the wall to `hi` at the deck line
  const ramp6 = (pal, skirt, lo, hi) => rampStops(skirt).map((dy, i) => [dy, U.shade(pal.base, lo + (hi - lo) * RAMP_T[i])]);
  // the shell's own gradient — `station` keeps its six literal tones so the legacy look is exact
  const rampBands = (pal, skirt) => rampStops(skirt).map((dy, i) => [dy, pal.bands[i]]);
  /* THE FADE — the exposure read down the skirt. A stamp at dy owns the rows between its own dy and the next
     (smaller) one, so its light is read at the middle of that span: 0 at the deck line, 1 at the skirt's foot.
     The palette is already exposed at hullLit, so each band is scaled DOWN toward hullVoid — the top band is
     untouched and the plate ring above it never fades. Linear in depth: light spilling over an edge falls off
     evenly, and the ramp's own ladder already puts the hard steps where the eye reads them. Applied at both
     sites that stamp a band list (the bake and the REFIT chip) so the chip shows the wall it promises. */
  const hullFadeK = (mid, skirt) => {
    const lit = hullLit(), dark = hullVoid();
    const d = skirt > 0 ? Math.max(0, Math.min(1, mid / skirt)) : 0;
    return (dark + (lit - dark) * (1 - d)) / lit;
  };
  const bandMid = (bands, i, skirt) => (Math.min(bands[i][0], skirt) + (i + 1 < bands.length ? bands[i + 1][0] : 0)) / 2;
  const fadeBands = (bands, skirt) => bands.map(([dy, c], i) =>
    [dy, (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)) ? scaleHex(c, hullFadeK(bandMid(bands, i, skirt), skirt)) : c]);
  // the six effective exposures down the ladder, foot first — what the hull look-lock scales its expected ramp by
  const hullRampExposure = skirt => { const st = rampStops(skirt).map(dy => [dy]); return st.map((_, i) => hullLit() * hullFadeK(bandMid(st, i, skirt), skirt)); };

  /* THE COURSED-WALL VEIN. Every masonry-ish shell is the same three decisions — how tall a course
     is, how wide a unit is, and whether the joint reads LIGHT (mortar between bricks) or DARK (the
     undercut below an overhanging board or shingle) — so they share one painter and differ only in
     those numbers. Getting BRICK and SHINGLE to stop looking like each other is exactly a matter of
     picking opposite answers: brick is a LIGHT grid, shingle is a DARK layered overhang.
     Everything is phase-locked to ABSOLUTE world coords (that is what vx/vy are for), so two
     adjacent buildings in the same skin share coursing, and a chunk bake lands identically to a
     monolithic one. */
  /* WALK THE WALL IN RUNS OF EQUAL HEIGHT. `topOf[x]` is the canvas row where this column's skirt
     begins (see skirtTops). Along a straight edge it is constant, so the whole wall is one rect;
     it only steps where the hull curves. Calling back per RUN rather than per column keeps a flat
     wall at a handful of fills while still letting a corner staircase down one pixel at a time. */
  /* `flat` is the wall top to assume when there is no geometry to follow — the headless canvas mock
     has no getImageData, and a palette chip has no hull at all.
     IT MUST BE WORLD-ANCHORED, NOT ZERO. Passing 0 anchors the courses to CANVAS row 0, and a chunk
     canvas starts at a different world row than the monolithic one, so the same wall came out with
     its coursing shifted between the two bake paths — 69738 pixels of chunk-parity failure the
     moment the default shell grew a texture. Callers pass `courseAt(vy, pitch) - vy`, which is the
     same absolute phase-lock the pre-contour code used. */
  const runsOf = (topOf, w, flat) => {
    if (!topOf) return [[0, w, flat || 0]];
    const out = [];
    let x0 = 0;
    while (x0 < w) {
      const t = topOf[x0];
      let x1 = x0 + 1;
      while (x1 < w && topOf[x1] === t) x1 += 1;
      if (t >= 0) out.push([x0, x1 - x0, t]);
      x0 = x1;
    }
    return out;
  };
  const wallRuns = (topOf, w, cb, flat) => { for (const r of runsOf(topOf, w, flat)) cb(r[0], r[1], r[2]); };

  /* ONE COURSE, DRAWN AS A CONNECTED CONTOUR OF THE WALL TOP.

     THE BRIDGE BETWEEN RUNS IS THE WHOLE THING (2026-08-05, Andrew, circling the bare strip at a
     corner: "do you see how it doesn't continue? it just cuts off at the corner. what I am looking
     for is perfect continuation with the proper curve"). Drawing a flat rect per run is the easy
     half and it is NOT a curve — it is a staircase of disconnected dashes, because between two runs
     the course jumps a row with nothing joining them. Filling that step with a one-pixel column is
     what turns the dashes into a line that sweeps round the arc.

     A previous pass tried to hide the staircase by simply not drawing courses on narrow runs. That
     is what left the bare vertical band Andrew circled — the cladding visibly quitting at the
     corner. There is no width below which a course should vanish; it just has to be CONNECTED.
     Runs that are not touching (`nx[0] !== rx + rw`) are a genuine gap in the wall — a doorway, a
     neighbouring footprint — and must NOT be bridged, or the line leaps across open space. */
  const courseLine = (px, runs, k, ch, off, thick) => {
    for (let i = 0; i < runs.length; i++) {
      const rx = runs[i][0], rw = runs[i][1];
      const y = runs[i][2] + k * ch + off;
      px(rx, y, rw, thick);
      const nx = runs[i + 1];
      if (!nx || nx[0] !== rx + rw) continue;
      const y2 = nx[2] + k * ch + off;
      const a = Math.min(y, y2), b = Math.max(y, y2);
      px(rx + rw - 1, a, 1, (b - a) + thick);
    }
  };

  /* THE SHARED PANEL JOINT — a faint vertical shadow every 28px, on EVERY shell, run after the
     material's own veins. It was the station shell's private detail; making it common is what ties
     the family together, because underneath the cladding it is all still one station, and a row of
     buildings that share one structural rhythm reads as a street rather than as swatches parked next
     to each other. Kept well under the material's own contrast so it never competes with the
     coursing — station keeps its original 0.35 (parity), everything else gets a whisper. */
  const SHARED_SEAM = 0.16;
  const panelSeam = (fg, w, h, vx, alpha) => {
    if (!alpha) return;
    fg.fillStyle = 'rgba(0,0,0,' + alpha + ')';
    for (let x = 5 - (vx % 28); x < w; x += 28) fg.fillRect(x, 0, 1, h);
  };

  const coursedVein = (fg, w, h, vx, vy, o, topOf) => {
    const px = boxed(fg, 0, 0, w, h);
    const bedH = o.bedH || 1, from = o.jointFrom || 0, run = o.ch - from - bedH;
    const rows = Math.ceil(h / o.ch) + 2;
    const runs = runsOf(topOf, w, courseAt(vy, o.ch) - vy);
    for (let k = 0; k < rows; k++) {
      if (o.crest) { fg.fillStyle = o.crest; courseLine(px, runs, k, o.ch, 0, 1); }
      if (o.bed) { fg.fillStyle = o.bed; courseLine(px, runs, k, o.ch, o.ch - bedH, bedH); }
      if (o.joint && o.uw > 1 && run > 0) {
        fg.fillStyle = o.joint;
        // the stagger is keyed on the course's index DOWN THE WALL, so it stays consistent around
        // a corner; the joint's x stays keyed on ABSOLUTE world coords, so two buildings in the
        // same skin still line up and a chunk bake lands identically to a monolithic one.
        const off = (k & 1) ? (o.uw >> 1) : 0;
        for (const r of runs) {
          const y = r[2] + k * o.ch + from;
          for (let wx = courseAt(vx + r[0] - off, o.uw) + off; wx < vx + r[0] + r[1]; wx += o.uw) px(wx - vx, y, 1, run);
        }
      }
    }
  };

  /* ---------------- HULL RECIPES — the materials of the exterior shell ----------------
     Contract, deliberately mirroring WALL_RECIPES so the two axes stay learnable together:

       dress(b, pal, x, y, w, h)     the texture over ONE footprint's hull plate. The caller clips to
                                     that rect AND sets source-atop, so a mark can never land on a
                                     spandrel the corner pass erased. Key every mark on ABSOLUTE bake
                                     coords — a mark keyed on its offset within the rect renders
                                     differently in a chunk bake than a monolithic one, which is the
                                     one bug this whole module's parity test exists to catch.
       rim(b, pal, x1, y1, x2, y2)   the frame around that footprint (source-atop, same reason).
       bands(pal, skirt)             the skirt's DEPTH ramp — six stops, no texture. See ramp6.
       veins(fg, pal, w, h, vx, vy, topOf)
                                     optional pass over the FINISHED skirt (source-atop, canvas-local
                                     coords; add vx/vy to key marks on world coords). `topOf[x]` is
                                     the row that column's wall starts at — index rows from it, via
                                     coursedVein/wallRuns, and the material FOLLOWS the hull's
                                     rounded corners instead of being sliced by them (see skirtTops).

     WHERE TO SPEND THE DETAIL: the plate ring is `pad` = 7px read from straight above; the skirt is
     32px and faces the camera. The skirt IS the material — it is the surface in Andrew's screenshot
     with a circle round it. A recipe that dresses the ring beautifully and leaves the skirt a flat
     ramp has skinned the part nobody looks at. */

  // shared: a hard 1px horizontal course line, phase-locked to ABSOLUTE y so neighbouring footprints
  // of the same material read as one continuous course rather than two walls that nearly line up
  const courseAt = (y, pitch) => y - ((y % pitch) + pitch) % pitch;
  /* A CLAMPED FILL. Every recipe paints on a grid, and a grid's last cell always half-hangs off the
     box it was asked to fill. In the bake a clip absorbs that — but the REFIT palette chip has no
     clip, so an unclamped recipe bleeds its texture over the chip's edge and, on the skirt, paints a
     row below the wall's own bottom. Cheap to get right; caught three recipes at once. */
  const boxed = (b, x0, y0, x1, y1) => (x, y, w, h) => {
    const ax = Math.max(x0, x), ay = Math.max(y0, y), bx = Math.min(x1, x + w), by = Math.min(y1, y + h);
    if (bx > ax && by > ay) b.fillRect(ax, ay, bx - ax, by - ay);
  };

  // armour-plate pitch. Deliberately more than double BRICK's course: at this scale plate SIZE is
  // what separates an engineered hull from masonry, and 11 fits three strakes in the 32px skirt.
  const STRAKE = 11;
  const hullStation = {
    // the shell's own ladder rather than the shared derivation — see hullStationPal. This is what
    // let the pre-axis constants retire without every built station changing appearance.
    pal: hullStationPal,
    // the panel seam grid — the shipped shell, phase-locked to the same world grid it always used
    // (lines at x = 5 + 28k, y = 9 + 26k), so a re-clad station and an untouched one still align.
    dress(b, pal, x, y, w, h) {
      if (typeof IndustrialTextures !== 'undefined' && IndustrialTextures.shellPlate(b, x, y, w, h, 'station', pal.base)) return;
      b.strokeStyle = pal.seam; b.lineWidth = 1;
      for (let gx = 5 + Math.ceil((x - 5) / 28) * 28; gx < x + w; gx += 28) { b.beginPath(); b.moveTo(gx + .5, y); b.lineTo(gx + .5, y + h); b.stroke(); }
      for (let gy = 9 + Math.ceil((y - 9) / 26) * 26; gy < y + h; gy += 26) { b.beginPath(); b.moveTo(x, gy + .5); b.lineTo(x + w, gy + .5); b.stroke(); }
    },
    rim(b, pal, x1, y1, x2, y2) {
      b.lineWidth = 2;
      b.strokeStyle = pal.rim; b.strokeRect(x1 + 1, y1 + 1, x2 - x1 - 2, y2 - y1 - 2);
      b.fillStyle = pal.bolt;
      for (let x = x1 + 6; x < x2; x += 18) { b.fillRect(x, y1 + 2, 2, 2); b.fillRect(x, y2 - 4, 2, 2); }
      for (let y = y1 + 6; y < y2; y += 18) { b.fillRect(x1 + 2, y, 2, 2); b.fillRect(x2 - 4, y, 2, 2); }
    },
    bands: rampBands,
    // the shell's panel joint is the SHARED pass every material gets (see panelSeam); station keeps
    // the 0.35 it always had, so the family's structural beat is literally the station's own
    seam: 0.35,
    /* THE STATION SHELL, REBUILT (2026-08-05, Andrew: "its very old and needs an upgrade anyways").
       It was the v7 hull verbatim — a smooth six-stop ramp with one vertical seam and nothing else.
       No structure at all, which is exactly why, sat next to nine designed materials, it read as the
       empty slot rather than as the default everyone starts on.

       What it is now: ARMOUR STRAKES. Wide horizontal plates, deliberately at an 11px pitch — more
       than double BRICK's 5 — because the thing that separates engineering from masonry at this
       scale is plate SIZE. Each strake takes a thin catch-light along its top edge, a hard shadow
       beneath where the plate above it overhangs, and a row of rivets on the lip. The rivets are the
       identity, and they are also the promise the plate ring's rim has always made and the skirt
       never kept: the hull is bolted together.

       THE PALETTE IS UNCHANGED. Only structure is added, so a hued station shell still derives
       exactly as before, AUTO is still the shell's own grey, and the ramp underneath — the thing
       that gives the station its height — is the same six stops it always was. This is the one
       deliberate break of the axis's pixel-parity property, taken on Andrew's call; everything
       BELOW the veins pass still matches the pre-axis bake byte for byte. */
    veins(fg, pal, w, h, vx, vy, topOf) {
      if (typeof IndustrialTextures !== 'undefined' && IndustrialTextures.shell(fg, w, h, vx, vy, topOf, 'station', pal.base)) return;
      coursedVein(fg, w, h, vx, vy, {
        ch: STRAKE,
        crest: 'rgba(172,195,222,0.055)',      // the sky-catch along a plate's top edge
        bed: 'rgba(0,0,0,0.40)', bedH: 2      // the shadow the plate above throws down onto it
      }, topOf);
      const px = boxed(fg, 0, 0, w, h);
      const runs = runsOf(topOf, w, courseAt(vy, STRAKE) - vy);
      // RIVETS along each strake's lip. Keyed on ABSOLUTE x (pitch 7) so two adjacent rooms wearing
      // the station shell share one rivet line, and so a chunk bake lands them identically.
      for (let k = 0; k < Math.ceil(h / STRAKE) + 2; k++) {
        for (const r of runs) {
          const y = r[2] + k * STRAKE + 2;
          for (let wx = courseAt(vx + r[0], 7); wx < vx + r[0] + r[1]; wx += 7) {
            if (wx < vx + r[0]) continue;
            fg.fillStyle = 'rgba(182,204,228,0.065)'; px(wx - vx, y, 1, 1);
            fg.fillStyle = 'rgba(0,0,0,0.28)'; px(wx - vx, y + 1, 1, 1);
          }
        }
      }
      // Recessed service covers belong to the armour, with a dark reveal and a small
      // cold edge reflection. World-anchored placement keeps chunk seams invisible.
      for (const run of runs) {
        for (let wx = courseAt(vx + run[0], 56); wx < vx + run[0] + run[1]; wx += 56) {
          if (wx < vx + run[0] || wx + 13 > vx + run[0] + run[1]) continue;
          const xx = wx - vx + 3, yy = run[2] + 4;
          fg.fillStyle = 'rgba(0,0,0,0.32)'; px(xx, yy, 10, 5);
          fg.fillStyle = 'rgba(156,180,209,0.055)'; px(xx + 1, yy + 1, 8, 1);
          fg.fillStyle = 'rgba(0,0,0,0.42)'; px(xx + 7, yy + 2, 2, 1);
          // Pressure-door seam and captive fasteners in the same unlit armour tones.
          fg.fillStyle='rgba(0,0,0,0.24)';px(xx+1,yy+4,8,1);
          fg.fillStyle='rgba(153,178,198,0.07)';px(xx+1,yy+1,1,1);px(xx+8,yy+3,1,1);
          fg.fillStyle='rgba(0,0,0,0.30)';px(xx+4,yy+2,1,2);
        }
      }
      // the panel joint's LIT edge — one plate butts against the next and you see the near plate's
      // own edge beside the dark seam. panelSeam paints that seam at x = 5 + 28k, so this sits at 6.
      fg.fillStyle = 'rgba(174,195,220,0.04)';
      for (let x = 6 - (vx % 28); x < w; x += 28) px(x, 0, 1, h);
    }
  };

  /* TIMBER — stacked log courses. The Stardew cabin, and the material this whole axis was asked for.
     A log reads from three rows and no more: a lit crest where it catches the sky, its own body, and
     a hard dark line where the next log below it is shadowed. Give it a gradient and it turns to
     plastic tubing — logs are matte. */
  const LOG = 6;
  const hullTimber = {
    dress(b, pal, x, y, w, h) {
      for (let gy = courseAt(y, LOG); gy < y + h; gy += LOG) {
        if (gy >= y) { b.fillStyle = pal.lit; b.fillRect(x, gy, w, 1); }
        const under = gy + LOG - 1;
        if (under >= y && under < y + h) { b.fillStyle = pal.dk; b.fillRect(x, under, w, 1); }
      }
      // knots — sparse, so a log has grain without turning into polka dots
      for (let gy = courseAt(y, LOG) + 2; gy < y + h; gy += LOG) {
        for (let gx = courseAt(x, 23); gx < x + w; gx += 23) {
          if (gx < x || gy < y) continue;
          if (h2(gx, gy, 'knot') % 3) continue;
          b.fillStyle = pal.seam; b.fillRect(gx, gy, 2, 2);
        }
      }
    },
    // notched log ENDS at the corners — the one detail that says "cabin" rather than "wooden box"
    rim(b, pal, x1, y1, x2, y2) {
      const px = boxed(b, x1, y1, x2, y2);
      b.lineWidth = 1; b.strokeStyle = pal.dk;
      b.strokeRect(x1 + 0.5, y1 + 0.5, x2 - x1 - 1, y2 - y1 - 1);
      for (const cx of [x1, x2 - 5]) {
        for (let gy = y1 + 2; gy < y2 - 2; gy += LOG) {
          b.fillStyle = pal.lit; px(cx, gy, 5, LOG - 2);
          b.fillStyle = pal.seam; px(cx + 1, gy + 1, 3, LOG - 4);
        }
      }
    },
    bands: (pal, skirt) => ramp6(pal, skirt, -0.62, 0.16),
    // a log reads from a lit crest and a HARD undercut, nothing else. The undercut carries most of
    // the weight — take it out and the wall goes back to being a flat brown band.
    veins(fg, pal, w, h, vx, vy, topOf) {
      coursedVein(fg, w, h, vx, vy, { ch: LOG, crest: 'rgba(255,240,214,0.18)', bed: 'rgba(0,0,0,0.52)', bedH: 2 }, topOf);
      const px = boxed(fg, 0, 0, w, h);
      fg.fillStyle = 'rgba(0,0,0,0.40)';
      wallRuns(topOf, w, (rx, rw, top) => {          // knots ride their own log, so they turn the corner too
        for (let k = 0; k < Math.ceil(h / LOG) + 2; k++) {
          const y = top + k * LOG + 2;
          if (y > h) break;
          for (let wx = courseAt(vx + rx, 19); wx < vx + rx + rw; wx += 19)
            if (h2(wx, k, 'knotv') % 3 === 0) px(wx - vx, y, 2, 2);
        }
      }, courseAt(vy, LOG) - vy);
    }
  };

  /* CLAPBOARD — lapped siding. Same three-row logic as TIMBER at a tighter pitch, but the shadow is
     the point: a lap board overhangs the one below it, so the dark line sits UNDER the lip, not
     between two equal bodies. Tighter pitch also means it reads as a HOUSE next to a cabin. */
  const LAP = 4;
  const hullClapboard = {
    dress(b, pal, x, y, w, h) {
      for (let gy = courseAt(y, LAP); gy < y + h; gy += LAP) {
        const lip = gy + LAP - 1;
        if (gy >= y) { b.fillStyle = pal.lit; b.fillRect(x, gy, w, 1); }
        if (lip >= y && lip < y + h) { b.fillStyle = pal.seam; b.fillRect(x, lip, w, 1); }
      }
    },
    // corner trim boards — the vertical batten a clapboard wall always ends on
    rim(b, pal, x1, y1, x2, y2) {
      b.fillStyle = pal.lit; b.fillRect(x1 + 1, y1 + 1, 3, y2 - y1 - 2); b.fillRect(x2 - 4, y1 + 1, 3, y2 - y1 - 2);
      b.fillStyle = pal.seam; b.fillRect(x1 + 4, y1 + 1, 1, y2 - y1 - 2); b.fillRect(x2 - 5, y1 + 1, 1, y2 - y1 - 2);
      b.fillStyle = pal.dk; b.fillRect(x1, y1, x2 - x1, 1); b.fillRect(x1, y2 - 1, x2 - x1, 1);
    },
    bands: (pal, skirt) => ramp6(pal, skirt, -0.56, 0.20),
    // tighter pitch than TIMBER and a thinner shadow: a board is a plank, not a log
    veins(fg, pal, w, h, vx, vy, topOf) {
      coursedVein(fg, w, h, vx, vy, { ch: LAP, crest: 'rgba(255,250,238,0.20)', bed: 'rgba(0,0,0,0.44)' }, topOf);
    }
  };

  /* SHINGLE — a pitched roof read from above, which is what a top-down house actually shows you.
     Its identity is the STAGGER: every other course offset by half a shingle. A grid of unstaggered
     rectangles is tile, not shingle, and the eye knows immediately. */
  const SHG = 7, SHW = 11;   // course pitch × tab width — sized so a tab reads square-ish, not as a stripe
  // one 1px vertical split per shingle, staggered every other course. Spans are clipped to the
  // requested box at BOTH ends — a course starting above y0 still owns only the rows inside it.
  const shingleSplits = (paint, x0, x1, y0, y1) => {
    for (let gy = courseAt(y0, SHG); gy < y1; gy += SHG) {
      const row = Math.floor(gy / SHG), off = (row & 1) ? (SHW >> 1) : 0;
      const sy = Math.max(gy, y0), sh = Math.min(gy + SHG, y1) - sy;
      if (sh <= 0) continue;
      for (let gx = courseAt(x0 - off, SHW) + off; gx < x1; gx += SHW) {
        if (gx < x0) continue;
        paint(gx, sy, 1, sh);
      }
    }
  };
  const hullShingle = {
    dress(b, pal, x, y, w, h) {
      for (let gy = courseAt(y, SHG); gy < y + h; gy += SHG) {
        if (gy >= y) { b.fillStyle = pal.lit; b.fillRect(x, gy, w, 1); }
        const under = gy + SHG - 1;
        if (under >= y && under < y + h) { b.fillStyle = pal.dk; b.fillRect(x, under, w, 1); }
      }
      b.fillStyle = pal.dk;
      shingleSplits((sx, sy, sw, sh) => b.fillRect(sx, sy, sw, sh), x, x + w, y, y + h);
    },
    rim(b, pal, x1, y1, x2, y2) {
      // the ridge cap + the eave: a roof's two ends, and the only straight lines on it
      b.fillStyle = pal.lit; b.fillRect(x1, y1, x2 - x1, 2);
      b.fillStyle = pal.dk; b.fillRect(x1, y2 - 2, x2 - x1, 2);
      b.fillStyle = pal.rim; b.fillRect(x1, y1, 2, y2 - y1); b.fillRect(x2 - 2, y1, 2, y2 - y1);
    },
    bands: (pal, skirt) => ramp6(pal, skirt, -0.62, 0.12),
    /* SHINGLE vs BRICK is decided here, and it is worth stating plainly because the first pass got
       it wrong and the two were the same picture: a brick wall is a LIGHT grid on a flat plane; a
       shingle wall is a stack of OVERHANGING layers. So this one takes a fat 2px black undercut
       under every course, wide tabs, and splits that stop short of the course above (a shingle's
       split does not run through the one it laps over) — and no light horizontal line at all. */
    veins(fg, pal, w, h, vx, vy, topOf) {
      /* THE SPLIT HAS TO RUN NEARLY THE FULL COURSE or this is just dark CLAPBOARD — which is what
         it was at jointFrom 2 on a 5px course, leaving a 2px nub of a joint nobody could see. The
         stagger is the only thing separating a shingle roof from a lapped wall, so it gets the tall
         run and the wide tab; the course pitch grew with it so the tabs stay square-ish. */
      coursedVein(fg, w, h, vx, vy, {
        ch: SHG, uw: SHW, bedH: 2, bed: 'rgba(0,0,0,0.60)',
        joint: 'rgba(0,0,0,0.55)', jointFrom: 0,
        crest: 'rgba(255,248,228,0.12)'   // the sliver of sky each tab catches — layers, not a grid
      }, topOf);
    }
  };

  /* BRICK — the townhouse. Bond pattern: 11px stretchers on a 5px course, every other course offset
     by half. Mortar is a LIGHT line on a dark brick, never the other way round; inverting that is the
     classic tell of a brick texture drawn from memory. */
  const BRK = 5, BRW = 11;
  const brickJoints = (paint, x0, x1, y0, y1) => {
    for (let gy = courseAt(y0, BRK); gy < y1; gy += BRK) {
      const row = Math.floor(gy / BRK), off = (row & 1) ? (BRW >> 1) : 0;
      const sy = Math.max(gy, y0), sh = Math.min(gy + BRK, y1) - sy;
      if (sh <= 0) continue;
      for (let gx = courseAt(x0 - off, BRW) + off; gx < x1; gx += BRW) {
        if (gx < x0) continue;
        paint(gx, sy, 1, sh);
      }
    }
  };
  const hullBrick = {
    dress(b, pal, x, y, w, h) {
      for (let gy = courseAt(y, BRK); gy < y + h; gy += BRK) {
        const m = gy + BRK - 1;
        if (m >= y && m < y + h) { b.fillStyle = pal.rim; b.fillRect(x, m, w, 1); }   // mortar bed
      }
      b.fillStyle = pal.rim;
      brickJoints((sx, sy, sw, sh) => b.fillRect(sx, sy, sw, sh), x, x + w, y, y + h);
      // per-brick tone jitter — a wall of identical bricks reads as printed paper
      for (let gy = courseAt(y, BRK); gy < y + h; gy += BRK) {
        const row = Math.floor(gy / BRK), off = (row & 1) ? (BRW >> 1) : 0;
        for (let gx = courseAt(x - off, BRW) + off; gx < x + w; gx += BRW) {
          if (gx < x || gy < y || h2(gx, gy, 'brk') % 4) continue;
          b.fillStyle = hshade(pal.base, (h2(gx, gy, 'bt') % 2) ? 0.10 : -0.16);
          b.fillRect(gx + 1, gy, Math.min(BRW - 1, x + w - gx - 1), Math.min(BRK - 1, y + h - gy));
        }
      }
    },
    rim(b, pal, x1, y1, x2, y2) {
      // a soldier course framing the footprint — the header band a brick wall is capped with
      b.fillStyle = pal.rim; b.strokeStyle = pal.rim; b.lineWidth = 1;
      b.strokeRect(x1 + 0.5, y1 + 0.5, x2 - x1 - 1, y2 - y1 - 1);
      b.fillStyle = pal.lit;
      for (let x = x1 + 2; x < x2 - 1; x += 4) { b.fillRect(x, y1 + 1, 1, 2); b.fillRect(x, y2 - 3, 1, 2); }
    },
    bands: (pal, skirt) => ramp6(pal, skirt, -0.60, 0.18),
    // a LIGHT grid, flat: mortar reads lighter than the brick at every depth down the wall, and
    // there is deliberately no shadow band — that is SHINGLE's move, and it is what separates them
    veins(fg, pal, w, h, vx, vy, topOf) {
      coursedVein(fg, w, h, vx, vy, {
        ch: BRK, uw: BRW, bedH: 1,
        bed: 'rgba(255,238,214,0.17)', joint: 'rgba(255,238,214,0.13)'
      }, topOf);
    }
  };

  /* STONE — rubble masonry, the cottage/keep. The opposite discipline to BRICK: NOTHING lines up.
     Course height varies, joints land where the hash says, and that irregularity is the entire read.
     Any regular pitch that survives here turns it back into brick. */
  const hullStone = {
    dress(b, pal, x, y, w, h) {
      const px = boxed(b, x, y, x + w, y + h);
      for (let gy = courseAt(y, 6); gy < y + h; gy += 6) {
        const m = gy + 5;
        if (m >= y && m < y + h) { b.fillStyle = pal.dk; px(x, m, w, 1); }
        for (let gx = courseAt(x, 8); gx < x + w; gx += 8) {
          const r = h2(gx, gy, 'stn');
          if (r % 3) { b.fillStyle = pal.dk; px(gx + (r % 5), gy, 1, 5); }
          if (r % 7 === 0) { b.fillStyle = pal.lit; px(gx + 1, gy + 1, 2, 1); }   // a caught highlight
        }
      }
    },
    rim(b, pal, x1, y1, x2, y2) {
      // dressed quoins — the squared corner stones a rubble wall is always finished with
      b.fillStyle = pal.dk; b.strokeStyle = pal.dk; b.lineWidth = 1;
      b.strokeRect(x1 + 0.5, y1 + 0.5, x2 - x1 - 1, y2 - y1 - 1);
      for (const [qx, qy] of [[x1 + 1, y1 + 1], [x2 - 7, y1 + 1], [x1 + 1, y2 - 7], [x2 - 7, y2 - 7]]) {
        b.fillStyle = pal.lit; b.fillRect(qx, qy, 6, 6);
        b.fillStyle = pal.rim; b.fillRect(qx + 1, qy + 1, 4, 4);
      }
    },
    bands: (pal, skirt) => ramp6(pal, skirt, -0.64, 0.14),
    /* NOTHING LINES UP — that is the whole material, and the first pass failed it by stepping a
       fixed 6×8 grid, which is just brick with the mortar turned off. The bed line now wobbles
       inside its course and the joints jitter inside their cell.
       THE JITTER MUST BE A PURE FUNCTION OF ABSOLUTE COORDS, never an accumulation: a `wy += ch`
       walk with a hashed ch starts from a different place in every chunk and the whole wall
       desynchronises across chunk seams. Fixed pitch, hashed OFFSET — parity-safe irregularity. */
    veins(fg, pal, w, h, vx, vy, topOf) {
      const px = boxed(fg, 0, 0, w, h);
      const runs = runsOf(topOf, w, courseAt(vy, 7) - vy);
      for (let k = 0; k < Math.ceil(h / 7) + 2; k++) {
        const drop = h2(0, k, 'stnh') % 3;                   // the bed wanders 0..2 inside its course
        fg.fillStyle = 'rgba(0,0,0,0.46)'; courseLine(px, runs, k, 7, 6 - drop, 1);
        for (const rr of runs) {
          const yTop = rr[2] + k * 7;
          for (let wx = courseAt(vx + rr[0], 9); wx < vx + rr[0] + rr[1]; wx += 9) {
            const r = h2(wx, k, 'stnj');
            if (r % 5 === 0) continue;                       // not every cell carries a joint
            fg.fillStyle = 'rgba(0,0,0,0.44)'; px(wx - vx + (r % 7), yTop, 1, 6 - drop);
            if (r % 4 === 0) { fg.fillStyle = 'rgba(255,250,240,0.10)'; px(wx - vx + 2, yTop + 1, 3, 1); }
          }
        }
      }
    }
  };

  /* STUCCO — rendered plaster. The one material whose identity is the ABSENCE of pattern: a broad
     flat field, a mottle too faint to count as texture, and crisp quoins at the corners doing all the
     structural talking. Resist adding coursing here; the moment it has courses it is just pale brick. */
  const hullStucco = {
    dress(b, pal, x, y, w, h) {
      for (let gy = y; gy < y + h; gy += 2) for (let gx = courseAt(x, 3); gx < x + w; gx += 3) {
        if (gx < x) continue;
        const r = h2(gx, gy, 'stc');
        if (r % 5) continue;
        b.fillStyle = (r % 2) ? hshade(pal.base, 0.07) : hshade(pal.base, -0.09);
        b.fillRect(gx, gy, 2, 1);
      }
    },
    rim(b, pal, x1, y1, x2, y2) {
      b.fillStyle = pal.lit; b.fillRect(x1, y1, x2 - x1, 2);            // the sunlit render lip
      b.fillStyle = pal.seam; b.fillRect(x1, y2 - 2, x2 - x1, 2);
      for (const [qx, qy] of [[x1 + 1, y1 + 1], [x2 - 6, y1 + 1], [x1 + 1, y2 - 8], [x2 - 6, y2 - 8]]) {
        b.fillStyle = pal.lit; b.fillRect(qx, qy, 5, 7);
        b.fillStyle = pal.rim; b.fillRect(qx + 1, qy + 1, 3, 5);
      }
    },
    // the one shell that is ONLY its ramp — no veins at all. That is the material, not an omission.
    bands: (pal, skirt) => ramp6(pal, skirt, -0.66, 0.26),
    veins: null
  };

  /* CURTAIN — a glass curtain wall. The tower, and the reason a mixed station can read as a CITY:
     put one of these beside two cabins and the skyline does the storytelling. Vertical mullions on a
     tight pitch are the whole material — glass itself is just the dark gap between them. */
  const hullCurtain = {
    dress(b, pal, x, y, w, h) {
      b.fillStyle = hshade(pal.base, -0.34); b.fillRect(x, y, w, h);
      for (let gx = courseAt(x, 6); gx < x + w; gx += 6) {
        if (gx < x) continue;
        b.fillStyle = pal.rim; b.fillRect(gx, y, 1, h);
      }
      for (let gy = courseAt(y, 10); gy < y + h; gy += 10) {
        if (gy < y) continue;
        b.fillStyle = pal.lit; b.fillRect(x, gy, w, 1);       // the spandrel band between floors
      }
    },
    rim(b, pal, x1, y1, x2, y2) {
      b.fillStyle = pal.lit; b.lineWidth = 1; b.strokeStyle = pal.lit;
      b.strokeRect(x1 + 0.5, y1 + 0.5, x2 - x1 - 1, y2 - y1 - 1);
      b.fillStyle = pal.rim; b.fillRect(x1 + 2, y1 + 2, 2, y2 - y1 - 4); b.fillRect(x2 - 4, y1 + 2, 2, y2 - y1 - 4);
    },
    bands: (pal, skirt) => ramp6(pal, skirt, -0.76, 0.10),
    veins(fg, pal, w, h, vx) {
      const px = boxed(fg, 0, 0, w, h);
      // mullions catch what light there is — the ONE place a hull material paints brighter than base
      fg.fillStyle = 'rgba(210,224,255,0.15)';
      for (let x = 6 - (vx % 6); x < w; x += 6) px(x, 0, 1, h);
      fg.fillStyle = 'rgba(0,0,0,0.30)';
      for (let x = 3 - (vx % 6); x < w; x += 6) px(x, 0, 2, h);
    }
  };

  /* HEDGE — a clipped garden wall. Pairs with the interior HEDGE wall material, so a room can be
     green inside and out. Foliage is the one shell with no straight lines at all: the silhouette
     still has to be the footprint (the station's geometry is not negotiable), so all the irregularity
     has to live in the speckle. */
  const hullHedge = {
    dress(b, pal, x, y, w, h) {
      const px = boxed(b, x, y, x + w, y + h);
      for (let gy = y; gy < y + h; gy++) for (let gx = courseAt(x, 2); gx < x + w; gx += 2) {
        const r = h2(gx, gy, 'hdg');
        if (r % 3 === 0) { b.fillStyle = hshade(pal.base, 0.16); px(gx, gy, 1, 1); }
        else if (r % 5 === 0) { b.fillStyle = hshade(pal.base, -0.30); px(gx, gy, 2, 1); }
      }
    },
    rim(b, pal, x1, y1, x2, y2) {
      b.fillStyle = hshade(pal.base, 0.26); b.fillRect(x1, y1, x2 - x1, 2);   // the clipped top catches the light
      b.fillStyle = hshade(pal.base, -0.44); b.fillRect(x1, y2 - 2, x2 - x1, 2);
    },
    bands: (pal, skirt) => ramp6(pal, skirt, -0.70, 0.20),
    veins(fg, pal, w, h, vx, vy) {
      const px = boxed(fg, 0, 0, w, h);
      for (let gy = 0; gy < h; gy++) for (let gx = 0; gx < w; gx += 2) {
        const r = h2(gx + vx, gy + vy, 'hdgv');
        if (r % 4 === 0) { fg.fillStyle = 'rgba(0,0,0,0.34)'; px(gx, gy, 2, 1); }
        else if (r % 11 === 0) { fg.fillStyle = 'rgba(190,255,190,0.07)'; px(gx, gy, 1, 1); }
      }
    }
  };

  // Broad structural panels use the existing six silhouette stamps. The quiet middle
  // of the ramp removes the stacked-strake read without adding canvas work per frame.
  const hullMonocoque = {
    pal(raw) {
      const p = hullStationPal(raw);
      p.bands = [0.40, 0.54, 0.93, 1.08, 1.28, 2.05].map(k => lift(p.base, k));
      p.edge = lift(p.base, 1.05); p.rim = lift(p.base, 1.35); p.arc = lift(p.base, 1.45);
      return p;
    },
    bands: rampBands,
    seam: 0,
    dress(b, p, x, y, w, h) {
      b.fillStyle = p.seam;
      for (let wx = Math.ceil(x / 48) * 48; wx < x + w; wx += 48) b.fillRect(wx, y, 1, h);
    },
    rim(b, p, x1, y1, x2, y2) {
      b.strokeStyle = p.rim; b.lineWidth = 1;
      b.strokeRect(x1 + 1.5, y1 + 1.5, x2 - x1 - 3, y2 - y1 - 3);
      b.fillStyle = p.bolt;
      for (let x = x1 + 12; x < x2 - 8; x += 48) { b.fillRect(x, y1 + 2, 2, 1); b.fillRect(x, y2 - 3, 2, 1); }
    },
    veins(g, p, w, h, vx, vy, topOf) {
      const px = boxed(g, 0, 0, w, h);
      for (const run of runsOf(topOf, w, 0)) {
        const top = run[2];
        g.fillStyle = 'rgba(0,0,0,0.28)'; px(run[0], top + 3, run[1], 2);
        g.fillStyle = 'rgba(172,196,220,0.075)'; px(run[0], top + 5, run[1], 1);
        for (let wx = Math.ceil((vx + run[0]) / 48) * 48; wx < vx + run[0] + run[1]; wx += 48) {
          const x = wx - vx;
          g.fillStyle = 'rgba(0,0,0,0.42)'; px(x, top + 6, 2, Math.max(1, WALL.skirt - 10));
          g.fillStyle = 'rgba(164,188,214,0.065)'; px(x + 2, top + 6, 1, Math.max(1, WALL.skirt - 10));
          if (x + 35 >= run[0] + run[1]) continue;
          // A single recessed maintenance latch per large panel; no blinking decoration.
          g.fillStyle = 'rgba(0,0,0,0.30)'; px(x + 25, top + 10, 10, 9);
          g.fillStyle = 'rgba(164,188,214,0.065)'; px(x + 26, top + 11, 8, 1);
          g.fillStyle = 'rgba(0,0,0,0.45)'; px(x + 32, top + 13, 1, 3);
        }
      }
    }
  };
  // Small deterministic counterparts keep each new shell available in classic
  // mode and when an optional image cannot load. Contours still own every pixel.
  function spaceShell(id) {
    const marks = (g, pal, w, h, vx, vy, topOf) => {
      for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) {
        const xx = ((vx + x) % 32 + 32) % 32;
        const top = topOf && topOf[x] >= 0 ? topOf[x] : -vy;
        const yy = ((y - top) % 16 + 16) % 16;
        const row = Math.floor((y - top) / 16);
        let tone = null;
        if (id === 'thermal') {
          const joint = (xx + ((row & 1) ? 16 : 0)) % 32;
          if (yy === 0 || joint === 0) tone = pal.seam;
          else if (yy === 1 || joint === 1) tone = pal.lit;
        } else if (id === 'truss') {
          const diagonal = ((xx - ((row & 1) ? 30 - yy * 2 : yy * 2)) % 32 + 32) % 32;
          if (xx < 2 || yy === 0 || diagonal < 2) tone = pal.seam;
          else if (diagonal < 4) tone = pal.lit;
          else if (diagonal < 7) tone = pal.rim;
        } else if (id === 'louver') {
          const blade = ((yy - Math.floor(Math.abs(xx - 16) / 4)) % 8 + 8) % 8;
          if (xx < 2 || blade < 2) tone = pal.seam;
          else if (blade === 2) tone = pal.lit;
          else if (blade === 3) tone = pal.rim;
        } else if (id === 'ceramic') {
          const joint = (xx + ((row & 1) ? 16 : 0)) % 32;
          if (yy < 2 || joint < 2) tone = pal.seam;
          else if (yy === 2 || joint === 2) tone = pal.rim;
          else if (yy === 3 || joint === 3) tone = pal.lit;
          else if ((joint === 6 || joint === 27) && yy === 6) tone = pal.seam;
        } else {
          if (yy === 0 || xx < 10 && xx % 3 === 0) tone = pal.seam;
          else if (xx < 10 && xx % 3 === 1) tone = pal.lit;
        }
        if (tone) { g.fillStyle = tone; g.fillRect(x, y, 1, 1); }
      }
    };
    return { ...hullStation,
      dress(g, pal, x, y, w, h) { g.save(); g.translate(x, y); marks(g, pal, w, h, x, y); g.restore(); },
      veins: marks
    };
  }
  const HULL_RECIPES = {
    station: hullStation, monocoque: hullMonocoque, timber: hullTimber, clapboard: hullClapboard, shingle: hullShingle,
    brick: hullBrick, stone: hullStone, stucco: hullStucco, curtain: hullCurtain, hedge: hullHedge, thermal: spaceShell('thermal'), heatsink: spaceShell('heatsink'),
    truss: spaceShell('truss'), louver: spaceShell('louver'), ceramic: spaceShell('ceramic')
  };
  // Re-clad existing IDs: saved rooms, paint hues, silhouette ownership and the
  // palette chips all keep the same contract. Classic mode / missing artwork
  // continues through the original recipe for that individual material.
  for (const [id, classic] of Object.entries(HULL_RECIPES)) {
    if (id === 'station') continue;
    HULL_RECIPES[id] = { ...classic,
      dress(b, pal, x, y, w, h) {
        if (typeof IndustrialTextures !== 'undefined' && IndustrialTextures.shellPlate(b, x, y, w, h, id, pal.base)) return;
        if (classic.dress) classic.dress(b, pal, x, y, w, h);
      },
      veins(g, pal, w, h, vx, vy, topOf) {
        if (typeof IndustrialTextures !== 'undefined' && IndustrialTextures.shell(g, w, h, vx, vy, topOf, id, pal.base)) return;
        if (classic.veins) classic.veins(g, pal, w, h, vx, vy, topOf);
      }
    };
  }

  /* THE SKIRT — the tall exterior wall seen from outside, and the surface that carries a hull skin.
     It renders at its RAW baked tones: the ambient mask deliberately stops at the floor line, so
     whatever a recipe paints here is what you see, unlit and unmediated.

     ---- ONE SKIRT PER SKIN, NOT ONE PER STATION (2026-08-05) ----
     This was a single silhouette over every footprint at once, which is correct while the shell is
     one material: adjacent rooms merge into one unbroken wall with no seam between them, and that
     merge is exactly what made a station read as ONE building. It is also what has to give for a
     station to read as SEVERAL. Footprints are grouped by hull KEY (material + hue) and each group
     stamps its own silhouette, so same-skin neighbours still merge — the old behaviour survives
     untouched for any station wearing one skin — while a timber cabin beside a brick house each get
     their own wall and their own corner. That boundary between two skirts IS the street.

     Groups composite `destination-over` in G.allRects order, i.e. under everything already painted,
     so a neighbour's skirt can never cover a plate that is already down; between two skirts meeting
     in open void, first-drawn wins, deterministically. Grouping reads only room ids and never the
     viewport, so a chunk bake groups identically to a monolithic one (chunk-parity, the property
     stationbake.chunk.test.js exists to defend). */
  /* PER-COLUMN WALL TOP — for each canvas column, the row where this group's exterior wall begins
     (one past the silhouette's lowest opaque pixel), or -1 where the group has no wall at all.

     THIS IS WHAT MAKES A MATERIAL TURN A CORNER (2026-08-05, Andrew: "any way they can curve around
     the edges so it makes a bit more sense?"). The skirt's own DEPTH ramp already follows the hull —
     it is the silhouette stamped downward, so it curves for free, and that is why the untextured
     station shell always looked right at a rounded corner. The veins did not: they were ruled in
     flat absolute rows and then clipped by the curve, so every log course and brick bed ended at a
     different x and the corner read as a RAGGED STAIRCASE of sliced units beside a wall that curved
     perfectly. Measuring each course down from its own column's wall top instead bends the whole
     texture with the hull, and the wall runs out into the corner the way masonry actually does.

     Falls back to null where pixels can't be read back (the headless canvas mock), exactly like
     ditherLight — coursed materials then paint flat absolute rows, which is what they did before,
     so both bake paths still agree with each other and chunk parity is unaffected. */
  function skirtTops(sil, w, h) {
    const g = sil.getContext('2d');
    if (typeof g.getImageData !== 'function') return null;
    let img;
    try { img = g.getImageData(0, 0, w, h); } catch (e) { return null; }
    const d = img.data, out = new Int32Array(w);
    for (let x = 0; x < w; x++) {
      let last = -1;
      for (let y = h - 1; y >= 0; y--) if (d[((y * w + x) << 2) + 3]) { last = y; break; }
      out[x] = last < 0 ? -1 : last + 1;
    }
    return out;
  }

  let ownershipReadbackWarned = false;
  function bakeHullExtrusion(b) {
    const { G, T, HR, VX, VY, CW, CH } = env;
    const skirt = Math.max(4, Math.round(WALL.skirt));
    // vertical working margin: a footprint whose bottom edge sits just ABOVE this viewport
    // must still drop its skirt INTO it (and one ending just below must not lose its lip),
    // so the silhouette canvases are taller than the viewport by the full skirt reach.
    const M = skirt + 4, CH2 = CH + M * 2;
    const groups = new Map();
    for (const r of G.allRects) {
      const k = hullKeyOf(r.z);
      let grp = groups.get(k);
      if (!grp) { grp = { z: r.z, rects: [] }; groups.set(k, grp); }
      grp.rects.push(r);
    }
    const tmp = canvas(CW, CH2);
    const tg = tmp.getContext('2d');
    const list = [...groups.values()];
    // a footprint's plate ring that misses this canvas entirely ([VX, VX+CW] x [VY-M, VY-M+CH2]) draws nothing on it, so
    // its per-footprint scratch layers below are skipped — exact, not a reach estimate (see A CHUNK PAINTS ONLY WHAT CAN REACH IT)
    const offCanvas = r => (r.x2 + 1) * T + pad < VX - 1 || r.x1 * T - pad > VX + CW + 1 || (r.y2 + 1) * T + pad < VY - M - 1 || r.y1 * T - pad > VY - M + CH2 + 1;
    const stampRect = (g, r) => g.fillRect(r.x1 * T - pad, r.y1 * T - pad, (r.x2 - r.x1 + 1) * T + pad * 2, (r.y2 - r.y1 + 1) * T + pad * 2);
    const eraseAllChamfers = g => { for (const [ccx, ccy, kind] of G.chamfers) { const A = CORNER[kind]; eraseSpandrel(g, kind, (ccx + A.cx) * T, (ccy + A.cy) * T, HR); } };
    /* which chamfers are a rect's OWN — the four corners it can legitimately round off itself */
    const ownChamfers = r => G.chamfers.filter(([cx, cy, k]) =>
      cx === (k === 'tr' || k === 'br' ? r.x2 : r.x1) && cy === (k === 'bl' || k === 'br' ? r.y2 : r.y1));
    const silOf = grp => {
      const sil = canvas(CW, CH2);
      const g = sil.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.translate(-VX, -(VY - M));
      g.fillStyle = '#fff';
      for (const r of grp.rects) stampRect(g, r);
      /* THE CORNER ERASE RUNS OVER *ALL* CHAMFERS, NOT THIS GROUP'S. A chamfer is cut from the
         station's silhouette, and a neighbouring room's rounded corner takes a bite out of the void
         this group's skirt would otherwise fill. Filtering to the group's own chamfers put a square
         shoulder of skirt back into every corner a differently-clad neighbour had rounded. */
      eraseAllChamfers(g);
      /* ...BUT A CHAMFER MAY ONLY ROUND AWAY VOID, NEVER ANOTHER FOOTPRINT'S OWN PLATE RING
         (2026-08-16, Andrew, drawing a yellow line down the missing corner: "here i drew a literal
         yellow line to show u where its supposed to be extended to connect. do not reshape it, it
         still needs to be at the exact angle, but just perfectly connected").

         Two rooms side by side whose south edges differ by one tile: the lower room's inner bottom
         corner is chamfered, and the erase above — correctly running over ALL chamfers — takes that
         45° bite out of the UPPER room's plate ring too. The skirt is this silhouette extruded
         downward, so the bite rides the whole way down and the upper run's wall ends one tile short
         with its coursing sliced at a hard edge. That short corner is what he drew the line on.

         The line the erase must not cross is ownership: a corner rounds off the room it belongs to.
         Where the wedge is VOID it still gets cut (that is the 2026-08-06 case above, and the skirt
         hanging into a neighbour's rounded corner is void, covered by no rect). Where it lands on a
         DIFFERENT footprint's plate ring, that ring is structure, and structure is not somebody
         else's corner to round. Restoring exactly that — each rect re-stamped minus only its OWN
         corners — extends the upper wall down to meet the chamfer at the same angle it always had.

         Built per rect on a scratch and unioned, because the erase is order-dependent: stamping
         every rect first and then cutting would let one rect's corner eat a neighbour that overlaps
         it. Keyed on world tile coords like everything else here, so chunk↔monolithic parity holds. */
      const keep = canvas(CW, CH2), kg = keep.getContext('2d');
      kg.imageSmoothingEnabled = false;
      for (const r of grp.rects) {
        if (offCanvas(r)) continue;
        const one = canvas(CW, CH2), og = one.getContext('2d');
        og.imageSmoothingEnabled = false;
        og.save(); og.translate(-VX, -(VY - M)); og.fillStyle = '#fff'; stampRect(og, r);
        for (const [ccx, ccy, kind] of ownChamfers(r)) { const A = CORNER[kind]; eraseSpandrel(og, kind, (ccx + A.cx) * T, (ccy + A.cy) * T, HR); }
        og.restore();
        kg.drawImage(one, 0, 0);
      }
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.drawImage(keep, 0, 0);
      return sil;
    };
    const sils = list.map(silOf);

    /* ============ WHO OWNS A SKIRT PIXEL? THE NEAREST FOOTPRINT ABOVE IT ============
       (2026-08-06, Andrew: "if you change multiple shells it will break the whole texture system
       and start glitching out other different separate room textures ... sometimes they half
       render".)

       Each group used to be composited straight onto the base with `destination-over`, which means
       THE FIRST GROUP DRAWN WINS every pixel the others also want — and the draw order is just the
       order rooms happen to sit in `G.allRects`. Skirts overlap constantly: a footprint's plate ring
       reaches `pad` past its floor and its skirt hangs `skirt` px further, so any room within ~39px
       of another (which on a real station is most of them) contends for the same void.

       The result was a room's skirt appearing in the strip its neighbour's skirt did not happen to
       cover and stopping dead at the boundary — a HALF-RENDERED wall that looks like the material
       failed to apply, and which changes shape when ANOTHER room is re-clad, because re-cladding
       moves rooms between groups and so reorders the draw. Nothing was stale and nothing reverted;
       two materials were fighting over the same pixels and the winner was arbitrary.

       Ownership is not a draw order, it is a fact about the geometry: a skirt is the wall you see
       hanging below a footprint, so a pixel belongs to the footprint DIRECTLY ABOVE IT, and where
       two are above it, to the NEARER one. One downward scan per column settles it exactly.
       Cheap, and it makes the group masks disjoint, so composite order stops mattering at all.

       ⛔⛔ OWNERSHIP IS PER FOOTPRINT, NOT PER GROUP — AND THE VEINS PASS NEEDS IT THAT WAY.
       (2026-08-06, Andrew, with the decisive repro: "it works perfectly fine, unless u place
       something in front of the shell, then it will glitch and destroy the texture".)
       `skirtTops` answers ONE row per column: the row below the LOWEST silhouette pixel there. That
       is the whole truth only while a column holds a single footprint. Put a second room SOUTH of
       the first — "in front of" it — and both are in the same column, so the answer jumps to the
       southern room's underside and the northern room's skirt has its courses, rivets and bricks
       anchored somewhere below the room in front of it. Its BANDS still stamp (those come from the
       silhouette itself), which is why the wall keeps its shape and loses its material: it goes flat
       the instant you build in front of it, and comes back if you delete what you built.
       So the raster is keyed per RECT, and the veins pass runs once PER FOOTPRINT with that
       footprint's own skirt top, masked to the pixels it owns. Bands and the panel seam stay
       per-group: a ramp is stamped from the silhouette and a seam is a vertical line, and neither
       has anything to anchor to a column. */
    const rects = G.allRects;
    let own = null, tops = null;
    {
      const idxCv = readbackCanvas(CW, CH2), ig = idxCv.getContext('2d');
      ig.imageSmoothingEnabled = false;
      ig.save();
      ig.translate(-VX, -(VY - M));
      const idxOf = i => { const n = i + 1; return 'rgb(' + (n & 255) + ',' + ((n >> 8) & 255) + ',0)'; };   // 0 = "no footprint"; 16 bits is far past MAX rects
      rects.forEach((r, i) => {
        ig.fillStyle = idxOf(i);
        ig.fillRect(r.x1 * T - pad, r.y1 * T - pad, (r.x2 - r.x1 + 1) * T + pad * 2, (r.y2 - r.y1 + 1) * T + pad * 2);
      });
      // the same all-chamfers erase the silhouettes take, so ownership follows the rounded corners
      for (const [ccx, ccy, kind] of G.chamfers) { const A = CORNER[kind]; eraseSpandrel(ig, kind, (ccx + A.cx) * T, (ccy + A.cy) * T, HR); }
      ig.restore();
      /* ...and the SAME own-corners-only restore the silhouette takes (see the note there). The
         ownership raster is what `maskTo` cuts every group back to, so a plate ring the silhouette
         keeps but ownership dropped would be masked straight back out and the corner would stay
         short. The two rasters must agree pixel for pixel or the fix is invisible. */
      const one = readbackCanvas(CW, CH2), og = one.getContext('2d');   // one scratch, cleared per footprint
      rects.forEach((r, i) => {
        if (offCanvas(r)) return;
        og.imageSmoothingEnabled = false;
        og.clearRect(0, 0, CW, CH2);
        og.save(); og.translate(-VX, -(VY - M));
        og.fillStyle = idxOf(i);
        og.fillRect(r.x1 * T - pad, r.y1 * T - pad, (r.x2 - r.x1 + 1) * T + pad * 2, (r.y2 - r.y1 + 1) * T + pad * 2);
        for (const [ccx, ccy, kind] of ownChamfers(r)) { const A = CORNER[kind]; eraseSpandrel(og, kind, (ccx + A.cx) * T, (ccy + A.cy) * T, HR); }
        og.restore();
        ig.drawImage(one, 0, 0);
      });
      let img = null;
      try { img = ig.getImageData(0, 0, CW, CH2); } catch (e) { img = null; }
      if (img) {
        const d = img.data;
        own = new Uint16Array(CW * CH2);
        decodeOwnership: for (let x = 0; x < CW; x++) {
          let last = 0, lastY = -1e9;
          for (let y = 0; y < CH2; y++) {
            const i = ((y * CW) + x) << 2;
            if (d[i + 3]) {
              const n = d[i] | (d[i + 1] << 8);
              // Readback can be altered by the browser/driver. An opaque pixel must
              // name a real footprint before it can reach tops, bounds or a mask.
              // Discard the whole pass: keeping a partial mask would punch holes in
              // the hull. The existing no-readback fallback still paints it, with
              // less precise material overlap; the next bake tries ownership anew.
              if (n < 1 || n > rects.length) {
                own = null;
                if (!ownershipReadbackWarned && typeof console !== 'undefined' && typeof console.warn === 'function') {
                  ownershipReadbackWarned = true;
                  console.warn('[stationbake] ownership readback ID ' + n + ' is outside 1..' + rects.length + '; using hull fallback');
                }
                break decodeOwnership;
              }
              last = n; lastY = y;
            }
            else if (last && y - lastY <= skirt) own[y * CW + x] = last;
          }
        }
        // ...and each footprint's own skirt top per column, in one pass over the ownership map
        if (own) tops = rects.map(() => new Int32Array(CW).fill(-1));
        for (let x = 0; own && x < CW; x++) {
          for (let y = 0; y < CH2; y++) {
            const n = own[y * CW + x];
            if (n && tops[n - 1][x] < 0) tops[n - 1][x] = y;
          }
        }
      }
    }
    // rect index -> its group's index, so a group can be masked to the union of its footprints
    const groupOfRect = new Int32Array(rects.length).fill(-1);
    list.forEach((grp, gi) => { for (const r of grp.rects) { const i = rects.indexOf(r); if (i >= 0) groupOfRect[i] = gi; } });
    // The ownership raster already proves which footprints contribute to this
    // chunk. Do not allocate/render dense material plates that maskTo would
    // erase completely. Keep the global silhouettes and corner ownership intact.
    const visibleRects = tops && tops.map(columns => columns.some(y => y >= 0));
    const visibleGroups = visibleRects && new Set(
      visibleRects.flatMap((visible, i) => visible ? [groupOfRect[i]] : []));
    const rectBounds = rects.map(() => ({ x: CW, y: CH2, right: 0, bottom: 0 }));
    const groupBounds = list.map(() => ({ x: CW, y: CH2, right: 0, bottom: 0 }));
    if (own) for (let y = 0; y < CH2; y++) for (let x = 0; x < CW; x++) {
      const n = own[y * CW + x];
      if (!n) continue;
      for (const bounds of [rectBounds[n - 1], groupBounds[groupOfRect[n - 1]]]) {
        bounds.x = Math.min(bounds.x, x); bounds.y = Math.min(bounds.y, y);
        bounds.right = Math.max(bounds.right, x + 1); bounds.bottom = Math.max(bounds.bottom, y + 1);
      }
    }
    const maskTo = (ctx, keep) => {   // cut ctx back to the pixels `keep(rectIndex)` accepts
      const mask = tg.createImageData(CW, CH2), md = mask.data;
      for (let p = 0, q = 3; p < own.length; p++, q += 4) { const n = own[p]; if (n && keep(n - 1)) md[q] = 255; }
      tg.globalCompositeOperation = 'source-over';
      tg.clearRect(0, 0, CW, CH2); tg.putImageData(mask, 0, 0);
      ctx.globalCompositeOperation = 'destination-in'; ctx.drawImage(tmp, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
    };

    /* ON THE PLATE GRID (2026-10-14). These scratch rects are local to THIS canvas (a chunk's ownership raster is clipped to
       the chunk), so the same skirt gets a different scratch origin and size in a chunk bake than in a whole-station bake.
       Below 6x that moved the scratch plate's pixel grid against the base plate's by a fraction and stretched it by
       ceil(w * s) / (w * s) when it was folded back in — the hull skirts came out resampled differently in every chunk
       (Δ255 against a whole-station bake on a 1464px floor). Snapping each scratch rect outward to the plate grid (its top
       measured from the base canvas row, M rows above this canvas) makes every fold a 1:1 copy at whole plate pixels; the
       few extra margin pixels are transparent and masked out exactly as before. */
    const step = plateStep();
    const onGrid = bd => {
      const x = Math.floor(bd.x / step) * step, y = M + Math.floor((bd.y - M) / step) * step;
      return { x, y, right: x + Math.ceil((bd.right - x) / step) * step, bottom: y + Math.ceil((bd.bottom - y) / step) * step };
    };
    list.forEach((grp, gi) => {
      if (visibleGroups && !visibleGroups.has(gi)) return;
      const pal = hullPal(grp.z);
      const recipe = HULL_RECIPES[hullMatOf(grp.z)] || hullStation;
      const sil = sils[gi];
      const shellLayer = bounds => {
        const cv = canvas(bounds.right - bounds.x, bounds.bottom - bounds.y);
        const g = cv.getContext('2d');
        g.translate(-bounds.x, -bounds.y);
        return { cv, ctx: typeof IndustrialTextures !== 'undefined'
          ? IndustrialTextures.detailContext(g, detailRef()) : g };
      };
      // Dense plates only need the extent surviving the ownership mask. Keep
      // painter coordinates chunk-relative so textures and seams do not move.
      const bounds = onGrid(own ? groupBounds[gi] : { x: 0, y: 0, right: CW, bottom: CH2 });
      const { cv: f, ctx: fg } = shellLayer(bounds);
      const stamp = (dy, c) => {
        tg.globalCompositeOperation = 'source-over';
        tg.clearRect(0, 0, CW, CH2); tg.drawImage(sil, 0, dy);
        tg.globalCompositeOperation = 'source-in'; tg.fillStyle = c; tg.fillRect(0, 0, CW, CH2);
        tg.globalCompositeOperation = 'source-over'; fg.drawImage(tmp, 0, 0);
      };
      for (const [dy, c] of fadeBands((recipe.bands || rampBands)(pal, skirt), skirt)) stamp(dy, c);
      fg.globalCompositeOperation = 'destination-out'; fg.drawImage(sil, 0, 0);
      fg.globalCompositeOperation = 'source-over';
      /* cut this group back to the pixels it actually owns. Without it the group that drew first
         kept every contested pixel — see the ownership note above. Built as a mask and applied with
         destination-in so the band ramp underneath is untouched. */
      if (own) maskTo(fg, i => groupOfRect[i] === gi);

      if (recipe.veins || recipe.seam) {
        /* THE VEINS RUN PER FOOTPRINT. Each one is anchored to ITS OWN skirt top and clipped to the
           pixels it owns, so a room standing in front of another can no longer drag its neighbour's
           coursing down with it. Rendered to a scratch layer and folded in source-atop, because the
           marks must land only where this group's skirt already is. */
        const { cv: marks, ctx: mg } = shellLayer(bounds);
        mg.imageSmoothingEnabled = false;
        if (recipe.veins && own && tops) {
          for (let i = 0; i < rects.length; i++) {
            if (groupOfRect[i] !== gi || !visibleRects[i]) continue;
            const rb = onGrid(rectBounds[i]);
            const { cv: one, ctx: og } = shellLayer(rb);
            og.imageSmoothingEnabled = false;
            // world-coord keying: the canvas' top-left is world (VX, VY - M), so a recipe adding
            // these offsets gets marks that land on the same world pixel in every chunk showing them
            recipe.veins(og, pal, CW, CH2, VX, VY - M, tops[i]);
            maskTo(og, k => k === i);
            mg.drawImage(one, rb.x, rb.y);
          }
        } else if (recipe.veins) {
          // headless / no getImageData: the pre-ownership behaviour, one anchor for the whole group
          recipe.veins(mg, pal, CW, CH2, VX, VY - M, skirtTops(sil, CW, CH2));
        }
        panelSeam(mg, CW, CH2, VX, recipe.seam == null ? SHARED_SEAM : recipe.seam);
        fg.globalCompositeOperation = 'source-atop';
        fg.drawImage(marks, bounds.x, bounds.y);
        fg.globalCompositeOperation = 'source-over';
      }
      b.globalCompositeOperation = 'destination-over';
      b.drawImage(f, VX + bounds.x, VY - M + bounds.y);
      b.globalCompositeOperation = 'source-over';
    });
  }

  /* ---------- INTERSTITIAL SHADOW ----------
     (2026-08-11, Andrew circling two wall junctions: "the overlap of walls is terrible now. we
     need to fix this and make sure its layered correctly".)

     On a station whose footprints sit 1–2 tiles apart (every pre-snap save does), the void
     slivers BETWEEN hulls are where all the exterior dressing collides: one room's skirt hangs
     32px down, the neighbour's north face and corner arc rise to meet it, and a chamfer's
     silhouette erase bites the skirt diagonally. None of that is a draw-order bug — the nearer
     wall correctly paints over the farther one. What made the junctions read as BROKEN is the
     pixels none of them own: raw transparent void inside the sliver, where the space backdrop
     shines through a gap that the eye reads as a hole punched in the wall.

     So: any void pixel enclosed between hull silhouettes within GAP — vertically OR
     horizontally — is an alley the camera cannot see the sky through, and it fills with flat
     near-black shadow, composited UNDER everything already painted. The skirts, arcs and crowns
     then read as layered walls standing in front of a dark shaft, which is exactly what the
     geometry says they are. Open concave coastline (a run unbounded on either side, or wider
     than the window) keeps its backdrop.

     ---- AN ALLEY IS A SLIVER, NOT A CHANNEL YOU COULD HAVE WALKED DOWN (2026-08-17) ----
     ⛔⛔⛔ Andrew, circling the void between two rooms after building a hallway between them and
     deleting it: "it went black where i circled." Nothing was stale — the delete bakes
     pixel-identical to never having built the hallway (0 of 582,336 px differ, measured). This
     pass was painting the hole. `GAP` alone admitted every footprint gap from 2 to 7 floor
     tiles; `MIN_HALL` is 2, so EVERY deleted hallway landed inside the alley window and came
     back as a flat #0c0b09 slab with no stars behind it.

     The root shape this pass was built for was measured at the time and written down:
     footprints **1–2 tiles apart**. Wider than that is not exterior dressing colliding in a
     sliver, it is a genuine opening between two modules, and the backdrop belongs in it. So
     `GAP` still says which void a hull can BOUND, and `NARROW` now says which of it is close
     enough to be an alley at all. See NARROW for why the second test needs its own silhouette.

     Chunk parity: the silhouette canvas carries a margin of the full window + pad, so a
     footprint just outside a chunk's viewport still bounds runs inside it; contexts that cannot
     read pixels back (the headless canvas mock) skip the pass on BOTH bake paths, exactly like
     ditherLight. Both scans read that same margin and NARROW < GAP, so the added test is bounded
     identically and chunk↔monolithic parity is unaffected. */
  function bakeInterstitialShadow(b) {
    const { G, T, HR, VX, VY, CW, CH } = env;
    // capability check on a 1px canvas BEFORE the real allocation: the chunk test's canvas mock
    // counts every allocation against its chunk-size bound, and this pass skips under the mock
    // anyway — it must skip before allocating, not after.
    if (typeof canvas(1, 1).getContext('2d').getImageData !== 'function') return;
    const GAP = T * 5 + pad * 2;   // how far apart two hulls can be and still bound an alley run
    const M = GAP + pad;
    const w = CW + 2 * M, h = CH + 2 * M;
    const sil = readbackCanvas(w, h);
    const g = sil.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.translate(-(VX - M), -(VY - M));
    g.fillStyle = '#fff';
    // stamped as wide as the DRAWN facade, not the footprint: the e/w hull band's outer edge is
    // x*T - WALL.side (see the exterior side band in bakeWalls) while the silhouette's is
    // x*T - pad, and without the difference an alley MOUTH on the station's coastline kept its
    // jagged gap between the two rooms' side bands while the alley behind it filled.
    const sw = Math.max(0, Math.round(WALL.side) - pad);
    for (const r of G.allRects) g.fillRect(r.x1 * T - pad - sw, r.y1 * T - pad, (r.x2 - r.x1 + 1) * T + pad * 2 + sw * 2, (r.y2 - r.y1 + 1) * T + pad * 2);
    /* READ THE SQUARE SILHOUETTE FIRST — it is what says how far apart two hulls really are.
       See NARROW below: the chamfer erase that follows removes silhouette, so a run measured
       after it can be tens of px longer than the footprint gap that produced it. */
    let sq;
    try { sq = g.getImageData(0, 0, w, h).data; } catch (e) { return; }
    // the same all-chamfers erase the skirt silhouettes take, so the shadow's bounds follow the
    // rounded corners and the fill reaches into the wedge the erase cut out of a neighbour's skirt
    for (const [ccx, ccy, kind] of G.chamfers) { const A = CORNER[kind]; eraseSpandrel(g, kind, (ccx + A.cx) * T, (ccy + A.cy) * T, HR); }
    let img;
    try { img = g.getImageData(0, 0, w, h); } catch (e) { return; }
    const d = img.data;
    /* runs of void bounded on both sides within `win`, marked into `out`; `src` is the alpha
       source (square or rounded silhouette) the bounds are measured against. */
    const scanRuns = (src, win, out) => {
      for (let x = 0; x < w; x++) {                        // vertical: bounded above AND below
        let last = -1;
        for (let y = 0; y < h; y++) {
          if (!src[(((y * w) + x) << 2) + 3]) continue;
          if (last >= 0 && y - last > 1 && y - last - 1 <= win) for (let k = last + 1; k < y; k++) out[k * w + x] = 1;
          last = y;
        }
      }
      for (let y = 0; y < h; y++) {                        // horizontal: bounded left AND right
        let last = -1;
        const row = y * w;
        for (let x = 0; x < w; x++) {
          if (!src[((row + x) << 2) + 3]) continue;
          if (last >= 0 && x - last > 1 && x - last - 1 <= win) for (let k = last + 1; k < x; k++) out[row + k] = 1;
          last = x;
        }
      }
    };
    /* ⛔⛔⛔ NARROWNESS IS MEASURED ON THE **SQUARE** SILHOUETTE. This is the whole fix, and the
       first two attempts died on it. A gap of Gs floor tiles leaves a void run of `G*T - 2*pad`
       px — G=2 → 10, G=3 → 22 — so a window anywhere in [10, 21] separates the 1–2 tile root
       shape from a walkable channel. But measured on the ROUNDED silhouette those numbers are a
       fiction: `eraseSpandrel` cuts radius HR out of every chamfer, so rows through a corner in
       a genuine 2-tile sliver run 10 + up to 2*HR px and fall straight out of the window. Doing
       exactly that opened a star-lit crack down the middle of the 08-11 junction — the very
       "hole punched in the wall" this pass exists to close. The square stamp is the footprint
       geometry with nothing rounded away, so it answers the question actually being asked.
       (The other blind alley, for the record: requiring BOTH axes to bound a pixel. The 08-11
       junction's sliver is itself a channel open to space at top and bottom — just a narrow
       one — so an AND rule erases it even harder. Enclosure is not the discriminator; WIDTH is.) */
    const NARROW = T + pad;
    const mark = new Uint8Array(w * h), narrow = new Uint8Array(w * h);
    scanRuns(d, GAP, mark);          // the alley candidates, exactly as before
    scanRuns(sq, NARROW, narrow);    // ...of which only the genuinely narrow ones survive
    for (let p = 0, q = 3; p < mark.length; p++, q += 4) {
      if (!mark[p]) continue;
      // a chamfer wedge is opaque in the square stamp and void in the rounded one: it is a corner
      // bitten out of a hull that `mark` already vouched for as enclosed, so it keeps its backing
      // (a coastline chamfer is not enclosed, never enters `mark`, and so still shows sky).
      if (!narrow[p] && !sq[q]) mark[p] = 0;
    }
    const out = canvas(CW, CH), og = out.getContext('2d');
    const oi = og.createImageData(CW, CH), od = oi.data;
    for (let y = 0; y < CH; y++) {
      const src = (y + M) * w + M;
      for (let x = 0; x < CW; x++) {
        if (!mark[src + x]) continue;
        const q = ((y * CW) + x) << 2;
        od[q] = 12; od[q + 1] = 11; od[q + 2] = 9; od[q + 3] = 255;
      }
    }
    og.putImageData(oi, 0, 0);
    b.globalCompositeOperation = 'destination-over';
    b.drawImage(out, VX, VY);
    b.globalCompositeOperation = 'source-over';
  }

  // Navigation fixtures sit in the flat front armour panels. Keep them well
  // clear of corner bevels, corridor mouths, panel seams and the wall crown.
  // Validate the entire housing since neighbouring rooms can hide a panel.
  function hullNavLights(baseCv, interiorCv, preInside) {
    const { G, T, VX, VY, CW, CH } = env;
    const result = [];
    // Navigation hardware belongs to spacecraft cladding, not masonry, timber,
    // plaster, glass buildings or hedges. Filter before joining facade runs so
    // an adjacent spacecraft room cannot place a beacon on a civilian shell.
    const spacecraft = new Set(['station', 'monocoque', 'thermal', 'heatsink', 'truss', 'louver', 'ceramic']);
    const eligible = G.allRects.filter(r => !G.isCorridor(r.z) && spacecraft.has(hullMatOf(r.z)));
    if (!eligible.length) return result;
    if (!baseCv.getContext('2d').getImageData) return result;
    const base = baseCv.getContext('2d').getImageData(0,0,CW,CH).data;
    const inside = preInside || interiorCv.getContext('2d').getImageData(0,0,CW,CH).data;
    const skirt = Math.max(4,Math.round(WALL.skirt));
    const onShell = (x,y) => {
      for(let yy=y-2;yy<=y+2;yy++)for(let xx=x-2;xx<=x+2;xx++) {
        const px=xx-VX, py=yy-VY;
        if(px<0||py<0||px>=CW||py>=CH)return false;
        const i=(py*CW+px)*4+3;
        if(base[i]<250||inside[i]>0)return false;
        const tx=Math.floor(xx/T),ty=Math.floor(yy/T);
        if(tx>=0&&ty>=0&&tx<G.COLS&&ty<G.ROWS&&G.zoneGrid[G.idx(tx,ty)]!=null)return false;
      }
      return true;
    };
    // Adjacent room rectangles can form one continuous facade; do not double
    // the lamps merely because the builder split that room into two shapes.
    const fronts=[];
    for(const r of eligible.slice().sort((a,b)=>a.y2-b.y2||a.x1-b.x1)){
      const previous=fronts[fronts.length-1];
      if(previous&&previous.y2===r.y2&&r.x1<=previous.x2+1)previous.x2=Math.max(previous.x2,r.x2);
      else fronts.push({x1:r.x1,x2:r.x2,y2:r.y2});
    }
    for(const r of fronts) {
      if(skirt<24)continue;
      const left=(r.x1+1)*T+8,right=r.x2*T-8;
      if(right-left<10)continue;
      // Centre the housing between the strake's rivet lip and its lower seam.
      const y=(r.y2+1)*T+pad+STRAKE+6;
      const centres=[];
      for(let x=19+Math.ceil((left-19)/28)*28;x<=right;x+=28)if(onShell(x,y))centres.push(x);
      const targets=right-left>=100?[left+(right-left)*0.25,left+(right-left)*0.75]:[(left+right)/2];
      for(let i=0;i<targets.length;i++){
        const x=centres.slice().sort((a,b)=>Math.abs(a-targets[i])-Math.abs(b-targets[i]))
          .find(x=>!result.some(l=>Math.hypot(l.x-x,l.y-y)<36));
        if(x==null)continue;
        result.push({x,y,red:targets.length>1&&i===0,phase:((x*37+y*61)%100+100)%100/100});
      }
    }
    return result;
  }

  /* HULL SAMPLE — the exterior counterpart of sampleWall, and the one that has to work hardest,
     because a hull's identity is split across two surfaces that never touch: the plate ring seen
     from above and the skirt seen face-on. A chip showing only the ring would promise the wrong
     material entirely (TIMBER's ring and CLAPBOARD's are near-identical; their skirts are not).
     So the chip paints BOTH, stacked: the dressed plate on top, its rim, then the real band ramp
     below it — the same recipe output the station bakes, never a hand-drawn mock.
     `base` may be null, which is the honest way to ask for the shell's own tone. */
  function sampleHull(ctx, matId, base, cols, height, tile) {
    const recipe = HULL_RECIPES[matId] || hullStation;
    const prevT = env.T;
    const T = tile || 12;
    env.T = T;
    try {
      const pal = hullPalOf(HULL_RECIPES[matId] ? matId : 'station', base);
      const w = cols * T, h = Math.max(12, height || 30);
      const ringH = Math.max(6, Math.min(12, Math.round(h * 0.38)));
      ctx.fillStyle = pal.base; ctx.fillRect(0, 0, w, ringH);
      if (recipe.dress) recipe.dress(ctx, pal, 0, 0, w, ringH);
      if (recipe.rim) recipe.rim(ctx, pal, 0, 0, w, ringH);
      /* the skirt, resolved from the SAME band list the bake stamps. A band at dy owns the rows
         between its own dy and the next smaller one, so painting them in order — each as a rect
         from the ring down to its dy — reproduces the stack exactly (see the SKIRT BANDS note). */
      const skirtH = h - ringH;
      const bands = fadeBands((recipe.bands || rampBands)(pal, skirtH), skirtH);
      for (const [dy, c] of bands) {
        const d = Math.max(1, Math.min(skirtH, Math.round(dy)));
        ctx.fillStyle = c; ctx.fillRect(0, ringH, w, d);
      }
      // veins belong to the skirt ONLY — in the bake they are source-atop on the skirt canvas and
      // cannot reach the plate. Unclipped here they'd streak the ring with the skirt's rhythm.
      if (recipe.veins) {
        ctx.save(); ctx.beginPath(); ctx.rect(0, ringH, w, skirtH); ctx.clip(); ctx.translate(0, ringH);
        recipe.veins(ctx, pal, w, skirtH, 0, 0);
        ctx.restore();
      }
    } finally { env.T = prevT; }
  }

    function resetHullPalCache() { hullPalCache = null; }

    return {
      HULL_RECIPES, hullStation, hullPalOf, hullPal, hullMatOf, hullKeyOf, hullEdge,
      hullLit, hullRampExposure, fadeBands, rampBands, bakeHullExtrusion, bakeInterstitialShadow,
      hullNavLights, sampleHull, resetHullPalCache
    };
  }

  root.StationBakeParts = root.StationBakeParts || {};
  root.StationBakeParts.createHull = createHull;
  if (typeof module !== 'undefined' && module.exports) module.exports = createHull;
})(typeof window !== 'undefined' ? window : globalThis);
