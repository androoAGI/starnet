/* STARNET — stationbake-wallcraft.js : interior wall craft helpers, recipes & face strip cache.
   Loaded before frontend/app/stationbake.js; wired via StationBakeParts.createWallCraft(env). */
(function (root) {
  'use strict';

  function createWallCraft(env) {
    const { DEPTH, WALL, SHAPE, WALL_TONE, shade, vivid, hp, h2, remastered, nextSurfaces, wallPhase, canvas, missesContext } = env;

  /* ---------- WALL RECIPES — one per material, each painting ONE tile's interior face ----------
     Signature: (b, pal, X, topY, h, e, n, room, footY). `pal` is the room's derived wall palette,
     `h` the full face height, `footY` the floor-contact row. Every mark is opaque and stepped off
     `pal.face`, deterministic on the tile hash / bake-pixel coords, and scaled by DEPTH.wallDetail
     so 0 gives a flat unadorned face. A recipe owns the face ONLY — never the crown or the foot. */
  const wallDet = () => Math.max(0, DEPTH.wallDetail);

  /* the foot every recipe shares — a graded skirt of shadow pooling where the wall meets the deck.
     Deliberately NOT scaled all the way out by wallDetail: even a "flat" wall must stay seated on
     the floor, and this band is what seats it. Three hard steps, darkest at the contact line. */
  /* ================= THE WALL CRAFT HELPERS (2026-09-03 polish pass) =================
     The three moves that carried the SPINE deck's polish, factored so every recipe gets them and none
     of them has to re-derive the maths:

       faceGrade — A STANDING FACE IS LIT FROM ABOVE. Every recipe painted its face one flat tone top to
         bottom, which is a poster of a wall; a real one takes the ceiling light on its upper third and
         falls away toward the floor. Four hard steps (never a wash — the pixel idiom), lightest at the
         crown, so the wall gains a vertical read at zero mark cost. This is the single biggest of the
         three: it is what makes a 30px face look like a surface in a lit room.
       hairPair — GRAIN IS A PAIR, NOT A LINE. A lighter hairline directly over a darker one is what a
         rolled or brushed surface does under a raking light; a single-tone comb reads as corduroy.
       rivetAt — HARDWARE HAS FOUR PARTS: a countersunk well, a domed head lit north-west, the shadow it
         casts south-east, and a pin. Every recipe here was drawing 1px dots and calling them fixings. */
  function faceGrade(b, tone, X, topY, h, wd) {
    const T = env.T;
    const k = Math.max(0, wd);
    if (k <= 0.001 || h < 6) return;
    const steps = [[0.00, 0.14], [0.26, 0.05], [0.55, -0.03], [0.78, -0.10]];
    for (let i = 0; i < steps.length; i++) {
      const y0 = topY + Math.round(h * steps[i][0]);
      const y1 = topY + (i + 1 < steps.length ? Math.round(h * steps[i + 1][0]) : h);
      if (y1 <= y0) continue;
      b.fillStyle = shade(tone, steps[i][1] * k); b.fillRect(X, y0, T, y1 - y0);
    }
  }
  function hairPair(b, tone, X, y, wd, amt) {
    const T = env.T;
    const a = (amt == null ? 1 : amt) * Math.max(0, wd);
    b.fillStyle = shade(tone, -0.05 * a); b.fillRect(X, y, T, 1);
    b.fillStyle = shade(tone, 0.055 * a); b.fillRect(X, y + 1, T, 1);
  }
  function rivetAt(b, tone, x, y, wd) {
    const k = Math.max(0, wd);
    b.fillStyle = shade(tone, -0.26 * k); b.fillRect(x - 1, y - 1, 4, 4);   // countersunk well
    b.fillStyle = shade(tone, 0.10 * k); b.fillRect(x, y, 2, 2);            // the head
    b.fillStyle = shade(tone, 0.30 * k); b.fillRect(x, y, 1, 1);            // lit north-west crown
    b.fillStyle = shade(tone, -0.30 * k); b.fillRect(x + 1, y + 1, 1, 1);   // its south-east shadow
  }

  function wallFoot(b, tone, X, footY, wd) {
    const T = env.T;
    b.fillStyle = shade(tone, -0.16 - 0.08 * wd); b.fillRect(X, footY - 4, T, 4);
    b.fillStyle = shade(tone, -0.30 - 0.10 * wd); b.fillRect(X, footY - 2, T, 2);
    b.fillStyle = shade(tone, -0.46 - 0.12 * wd); b.fillRect(X, footY - 1, T, 1);
  }

  /* PLATING — the classic standing metal, but no longer starved: the weld line, vent panels and
     conduit drops that used to be gated behind the up>=18 CRT-lab preset (i.e. never rendered in
     the shipped game) now run at any height, plus a mid-height bumper rail that gives a long wall
     a horizon instead of one flat tone. */
  function wallPlating(b, pal, X, topY, h, e, n, room, footY) {
    const T = env.T;
    const wd = wallDet();
    const plate = shade(pal.face, ((n % 4) - 1.5) * 0.03 * wd);
    b.fillStyle = plate; b.fillRect(X, topY, T, h);
    faceGrade(b, plate, X, topY, h, wd);                                            // the ceiling's light down the face
    for (let i = 3 + (n % 3); i < h - 4; i += 5) hairPair(b, plate, X, topY + i, wd, 0.8);   // rolled-plate grain
    b.fillStyle = shade(plate, 0.16 * wd); b.fillRect(X, topY, T, 1);               // 1px bright course edge
    wallFoot(b, plate, X, footY, wd);
    // the plate seam gets a bevel ladder like the deck's: dark channel, lit lip beside it
    b.fillStyle = shade(pal.face, -0.42 * wd); b.fillRect(X, topY, 1, h);
    b.fillStyle = shade(plate, 0.16 * wd); b.fillRect(X + 1, topY, 1, h);
    // BUMPER RAIL — a hard horizontal band ~58% down, lit on top. This is the single biggest
    // legibility win on a tall wall: it gives the eye a line to read height against.
    const rail = topY + Math.round(h * 0.58);
    b.fillStyle = shade(plate, -0.26 * wd); b.fillRect(X, rail, T, 2);
    b.fillStyle = shade(plate, 0.14 * wd); b.fillRect(X, rail, T, 1);
    rivetAt(b, plate, X + 3, topY + 3, wd);                                         // real fixings, top and bottom of the plate
    rivetAt(b, plate, X + 3, footY - 6, wd);
    if (h >= 14) {
      b.fillStyle = shade(pal.face, -0.30 * wd); b.fillRect(X, topY + ((h * 0.28) | 0), T, 1);      // weld line
      if (room && n % 9 === 0) {                                                     // recessed vent panel
        b.fillStyle = shade(pal.face, -0.55 * wd); b.fillRect(X + 6, topY + 3, 5, 6);
        b.fillStyle = shade(pal.face, -0.72 * wd);
        for (let i = 0; i < 3; i++) b.fillRect(X + 7, topY + 4 + i * 2, 3, 1);
      } else if (n % 11 === 3) {                                                     // pale conduit drop
        b.fillStyle = shade(pal.face, 0.20 * wd); b.fillRect(X + 2, topY + 2, 1, h - 6);
      }
    }
  }

  /* RIBBED — vertical structural ribs on a 4px pitch, each a lit column beside a deep channel.
     The strongest vertical rhythm of any recipe; reads as engine-room / pressure bulkhead. */
  function wallRibbed(b, pal, X, topY, h, e, n, room, footY) {
    const T = env.T;
    const wd = wallDet();
    const body = shade(pal.face, ((n % 3) - 1) * 0.02 * wd);
    b.fillStyle = body; b.fillRect(X, topY, T, h);
    faceGrade(b, body, X, topY, h, wd);
    /* A RIB IS ROUND. Four tones across its 4px pitch instead of three — deep channel, lit crest,
       the crest's own falloff, then the shaded flank — so the section reads as a half-round
       extrusion rather than a stripe. */
    for (let i = 0; i < T; i += 4) {
      b.fillStyle = shade(body, -0.40 * wd); b.fillRect(X + i, topY, 1, h);        // deep channel
      b.fillStyle = shade(body, 0.22 * wd); b.fillRect(X + i + 1, topY, 1, h);     // lit crest
      b.fillStyle = shade(body, 0.06 * wd); b.fillRect(X + i + 2, topY, 1, h);     // crest falloff
      b.fillStyle = shade(body, -0.16 * wd); b.fillRect(X + i + 3, topY, 1, h);    // shaded flank
    }
    if (h >= 20) for (let rx = 1; rx < T; rx += 4) rivetAt(b, body, X + rx, topY + Math.round(h * 0.20), wd);   // a fixing row across the ribs
    // top and bottom rails cap the ribs so they don't float
    b.fillStyle = shade(body, 0.12 * wd); b.fillRect(X, topY, T, 2);
    b.fillStyle = shade(body, 0.20 * wd); b.fillRect(X, topY, T, 1);
    const rail = topY + Math.round(h * 0.62);
    b.fillStyle = shade(body, -0.28 * wd); b.fillRect(X, rail, T, 2);
    b.fillStyle = shade(body, 0.10 * wd); b.fillRect(X, rail, T, 1);
    wallFoot(b, body, X, footY, wd);
  }

  /* PANEL — one large recessed panel per tile: inset border, lit inner top-left bevel, shaded
     bottom-right. The finished command-deck read; deliberately the calmest recipe. */
  function wallPanelled(b, pal, X, topY, h, e, n, room, footY) {
    const T = env.T;
    const wd = wallDet();
    const body = shade(pal.face, ((n % 3) - 1) * 0.018 * wd);
    b.fillStyle = body; b.fillRect(X, topY, T, h);
    faceGrade(b, body, X, topY, h, wd);
    b.fillStyle = shade(body, -0.38 * wd); b.fillRect(X, topY, 1, h);              // tile seam
    b.fillStyle = shade(body, 0.14 * wd); b.fillRect(X + 1, topY, 1, h);           // its lit lip
    const pTop = topY + 2, pH = Math.max(4, h - 6);
    b.fillStyle = shade(body, -0.20 * wd); b.fillRect(X + 2, pTop, T - 4, pH);     // recess
    b.fillStyle = shade(body, 0.06 * wd); b.fillRect(X + 3, pTop + 1, T - 6, pH - 2);
    b.fillStyle = shade(body, 0.18 * wd); b.fillRect(X + 3, pTop + 1, T - 6, 1);   // lit inner top
    b.fillStyle = shade(body, 0.14 * wd); b.fillRect(X + 3, pTop + 1, 1, pH - 2);  // lit inner left
    b.fillStyle = shade(body, -0.24 * wd); b.fillRect(X + T - 4, pTop + 1, 1, pH - 2);
    b.fillStyle = shade(body, -0.24 * wd); b.fillRect(X + 3, pTop + pH - 2, T - 6, 1);
    b.fillStyle = shade(body, 0.22 * wd); b.fillRect(X, topY, T, 1);               // trim line along the run
    rivetAt(b, body, X + 4, pTop + 2, wd); rivetAt(b, body, X + T - 6, pTop + pH - 5, wd);   // the panel's own fixings
    wallFoot(b, body, X, footY, wd);
  }

  /* VIEWPORT — the only recipe that does not paint a wall: it CUTS one. The glass band is cleared
     to transparent so the live drifting starfield behind the station shows through the hole (see
     buildLightMap, which also punches the ambient mask here or the sky would render at 23%).
     Baked stars would be a lie — the real sky is already back there, and it moves. */
  function wallViewport(b, pal, X, topY, h, e, n, room, footY) {
    const T = env.T;
    const wd = wallDet();
    const industrial = remastered();
    const body = industrial ? U.shade(pal.base, -0.38) : shade(pal.face, ((n % 3) - 1) * 0.02 * wd);
    b.fillStyle = body; b.fillRect(X, topY, T, h);
    const gTop = topY + 3, gH = Math.max(3, h - 9);
    b.clearRect(X + 1, gTop, T - 1, gH);                     // THE HOLE — 1px left mullion kept per tile
    env.viewportRects.push({ x: X + 1, y: gTop, w: T - 1, h: gH });
    // Transparent cold glass: the actual sky stays visible behind a restrained edge catch.
    b.fillStyle = 'rgba(92,145,167,0.035)'; b.fillRect(X+1,gTop,T-1,gH);
    b.fillStyle = 'rgba(163,199,211,0.10)'; b.fillRect(X+1,gTop,1,gH);
    b.fillStyle = 'rgba(163,199,211,0.07)'; b.fillRect(X+2,gTop,T-3,1);
    if (industrial && wd>0 && h>9 && typeof IndustrialTextures.viewportFrame==='function' &&
        IndustrialTextures.viewportFrame(b,X,topY,T,h,pal.base)) {
      wallFoot(b,body,X,footY,wd);return;
    }
    // frame: bright sill under the glass, shaded head above, mullion at the tile seam
    b.fillStyle = shade(body, -0.40 * wd); b.fillRect(X, gTop - 1, T, 1);          // head shadow
    b.fillStyle = shade(body, 0.26 * wd); b.fillRect(X, gTop + gH, T, 2);          // lit sill
    b.fillStyle = shade(body, 0.34 * wd); b.fillRect(X, gTop + gH, T, 1);
    b.fillStyle = shade(body, 0.10 * wd); b.fillRect(X, gTop, 1, gH);              // mullion
    if (industrial && wd > 0) {
      b.fillStyle = '#756246'; b.fillRect(X + 2, topY + 1, 2, 1); b.fillRect(X + T - 3, topY + 1, 1, 1);
      b.fillStyle = U.shade(pal.base, -0.65); b.fillRect(X + 1, gTop + gH + 2, T - 2, 1);
    }
    wallFoot(b, body, X, footY, wd);
  }

  /* PIPEWORK — plating overrun with conduit: vertical pipe runs with a lit highlight column, a
     horizontal cable tray, and the occasional valve block. The utility/engine-room read. */
  function wallPipework(b, pal, X, topY, h, e, n, room, footY) {
    const T = env.T;
    const wd = wallDet();
    const body = shade(pal.face, ((n % 4) - 1.5) * 0.025 * wd);
    b.fillStyle = body; b.fillRect(X, topY, T, h);
    faceGrade(b, body, X, topY, h, wd);
    b.fillStyle = shade(body, -0.30 * wd); b.fillRect(X, topY, 1, h);
    /* A PIPE IS A CYLINDER: dark contact shadow, body, a hot specular column one pixel off the lit
       edge, then the terminator — plus RINGED COUPLINGS down its length, which is the detail the
       reference art carries and the thing that says "pipe" rather than "stripe". */
    const pipe = (px, w) => {
      b.fillStyle = shade(body, -0.40 * wd); b.fillRect(X + px, topY, w, h);       // shadow side / contact
      b.fillStyle = shade(body, -0.10 * wd); b.fillRect(X + px + 1, topY, w - 1, h);
      b.fillStyle = shade(body, 0.30 * wd); b.fillRect(X + px + 1, topY, 1, h);    // specular column
      b.fillStyle = shade(body, -0.52 * wd); b.fillRect(X + px + w - 1, topY, 1, h);   // terminator
      for (let cy = topY + 5 + (n % 5); cy < topY + h - 3; cy += 11) {             // couplings
        b.fillStyle = shade(body, 0.16 * wd); b.fillRect(X + px - 1, cy, w + 2, 2);
        b.fillStyle = shade(body, -0.34 * wd); b.fillRect(X + px - 1, cy + 2, w + 2, 1);
      }
    };
    pipe(2 + (n % 2), 3);
    if (n % 3 !== 0) pipe(8, 2);
    const tray = topY + Math.round(h * 0.66);                                        // horizontal cable tray
    b.fillStyle = shade(body, -0.38 * wd); b.fillRect(X, tray, T, 3);
    b.fillStyle = shade(body, 0.16 * wd); b.fillRect(X, tray, T, 1);
    if (n % 7 === 2) {                                                               // valve block
      b.fillStyle = shade(body, 0.10 * wd); b.fillRect(X + 1 + (n % 2), topY + 4, 5, 4);
      b.fillStyle = shade(body, -0.44 * wd); b.fillRect(X + 2 + (n % 2), topY + 5, 3, 1);
    }
    wallFoot(b, body, X, footY, wd);
  }

  /* WAINSCOT — timber panelling to the chair rail, plain wall above. The warm habitat recipe; the
     board pitch is 3px so it reads as narrower boards than the PLANK floor's, which stops a
     wainscot wall above a plank deck from looking like one continuous surface. */
  function wallWainscot(b, pal, X, topY, h, e, n, room, footY) {
    const T = env.T;
    if(remastered() && typeof IndustrialTextures.wall==='function' && IndustrialTextures.wall(b,X,topY,T,h,e.x+wallPhase('x')/T,'wainscot',pal.base,{detail:DEPTH.wallDetail}))return;
    const wd = wallDet();
    const industrial = remastered();
    const upper = industrial ? U.shade(pal.base, -0.24 * wd) : shade(pal.face, 0.10 * wd);
    b.fillStyle = upper; b.fillRect(X, topY, T, h);                                  // plain plaster above
    faceGrade(b, upper, X, topY, h, wd * 0.7);                                       // plaster takes the light too
    b.fillStyle = shade(upper, -0.08 * wd); b.fillRect(X, topY, 1, h);
    const railY = topY + Math.round(h * 0.42);
    const boardTop = railY + 2;
    b.fillStyle = shade(pal.face, -0.10 * wd); b.fillRect(X, boardTop, T, footY - boardTop);
    for (let i = 0; i < T; i += (industrial ? 6 : 3)) {                             // laminated panels / classic boards
      const bn = h2(e.x * 4 + i, e.y, 'wsc');
      b.fillStyle = shade(pal.face, (((bn % 5) - 2) * 0.020 - 0.10) * wd); b.fillRect(X + i, boardTop, Math.min(industrial ? 6 : 3, T - i), footY - boardTop);
      b.fillStyle = shade(pal.face, -0.36 * wd); b.fillRect(X + i, boardTop, 1, footY - boardTop);      // board seam
      b.fillStyle = shade(pal.face, 0.04 * wd); b.fillRect(X + i + 1, boardTop, 1, footY - boardTop);   // lit face
      if (!industrial && bn % 4 === 0) b.fillStyle = shade(pal.face, -0.18 * wd), b.fillRect(X + i + 1, boardTop + 2 + (bn % 4), 1, 2);  // grain fleck
    }
    // THE CHAIR RAIL IS MOULDING, not a line: a lit top edge, a body, and the shadow it throws on
    // the boards under it — three steps is what turns a stripe into a piece of trim.
    b.fillStyle = shade(pal.face, 0.32 * wd); b.fillRect(X, railY - 1, T, 1);      // lit top edge
    b.fillStyle = shade(pal.face, 0.10 * wd); b.fillRect(X, railY, T, 1);          // the moulding face
    b.fillStyle = shade(pal.face, -0.40 * wd); b.fillRect(X, railY + 1, T, 1);     // its shadow on the boards
    wallFoot(b, pal.face, X, footY, wd);
  }

  /* HEDGE — a living wall. Same principle as the TURF deck: NO lattice, no seams, no bevels; the
     read comes from dense blade scatter alone, darker toward the base where light doesn't reach. */
  function wallHedge(b, pal, X, topY, h, e, n, room, footY) {
    const T = env.T;
    if(remastered() && typeof IndustrialTextures.wall==='function' && IndustrialTextures.wall(b,X,topY,T,h,e.x+wallPhase('x')/T,'hedge',pal.base,{detail:DEPTH.wallDetail}))return;
    const wd = wallDet();
    // foliage lifts go through vivid() for the same reason the TURF deck's do: U.shade would take
    // the lit leaves toward white and the hedge would read as a grey bush.
    const body = shade(pal.base, -0.34 * wd);
    b.fillStyle = body; b.fillRect(X, topY, T, h);
    const LEAF = [shade(pal.base, -0.20 * wd), vivid(pal.base, 0.10 * wd), vivid(pal.base, 0.30 * wd), vivid(pal.base, 0.50 * wd)];
    const industrial = remastered();
    const leaves = Math.max(8, Math.round(T * h / (industrial ? 12 : 6)));
    for (let i = 0; i < leaves; i++) {
      const r = hp(X, topY, i);
      const ly = (r >>> 5) % h;
      // darker toward the base, where light doesn't reach into the foliage
      const k = 1 - 0.45 * (ly / Math.max(1, h));
      b.fillStyle = shade(LEAF[(r >>> 11) & 3], -(1 - k) * 0.5);
      b.fillRect(X + (r % T), topY + ly, Math.min(industrial ? 2 : 1, T - (r % T)), Math.min(industrial ? 2 : 1 + ((r >>> 14) % 2), h - ly));
    }
    b.fillStyle = vivid(pal.base, (industrial ? 0.32 : 0.62) * wd); b.fillRect(X + (hp(X, topY, 91) % T), topY, 1, 2);   // lit crown sprig
    wallFoot(b, body, X, footY, wd);
  }

  /* ---------- BASE-WALL CANDIDATES (2026-07-25) ----------
     `plating` is dated in exactly the ways `plate` was, plus one of its own:
       1. ONE SEAM PER TILE. A 24px cell repeated the length of the room, every cell the same
          width — the wall reads as bathroom tile, not as a built bulkhead.
       2. FEATURES PLACED AT RANDOM. The rivet, the vent panel and the conduit drop are all
          `n % k` on the tile hash, so they land wherever and mean nothing.
       3. NO DEPTH. Every mark is painted ON one flat plane. Nothing is in front of anything
          else, so a 23px-tall face has no structure to read — one rail carries the whole wall.
     The fixes are the deck's: rhythm at a WIDER interval than the tile, features on a LOGIC, and
     a hierarchy — structure first, then panel, then rail, then grain. All three keep the crown,
     the foot and the contact seam untouched (a recipe owns the face only) and scale by wallDetail.

     Vertical budget is tight: h = WALL.up + NFACE = 23px, of which the bottom 4 are the foot
     shadow. Detail finer than ~3px does not survive the ambient bake — go coarse. */

  /* A · BULKHEAD — a raised STANCHION every 3 tiles instead of a seam every tile, with one wide
     recessed infill panel spanning the bay between them. The stanchion is the wall's structure:
     it carries the fixings (a bolt at head and foot, nowhere else), and the bumper rail BREAKS at
     it, so the rail reads as segments held between columns rather than a stripe painted over
     everything. Gives the wall the vertical rhythm the SPINE deck deliberately lacks. */
  /* the pilaster every BULKHEAD variant shares: a raised column standing in front of the infill.
     It STARTS BELOW THE CROWN and stays dimmer than it — drawn from topY with a bright edge it
     read as a fence post standing ON the wall top at room scale, because the crown is the
     brightest continuous line in the room and anything vertical touching it joins it. */
  function wallPilaster(b, sh, X, topY, footY, w, bolts) {
    const px = (a, c, wd_, ht, col) => { b.fillStyle = col; b.fillRect(a, c, wd_, ht); };
    const sy = topY + 2, ht = footY - sy;
    px(X, sy, w, ht, sh(0.05));                                                        // column body, in front
    px(X, sy, 1, ht, sh(-0.32));                                                       // its cast shadow
    px(X + w - 1, sy, 1, ht, sh(0.11));                                                // its lit edge
    if (bolts) {
      const bolt = (by) => { px(X + 1, by, 2, 2, sh(0.13)); px(X + 2, by + 1, 1, 1, sh(-0.24)); };
      bolt(sy + 2); bolt(footY - 8);                                                   // head and foot only
    }
  }

  /* BULKHEAD — the base wall since 2026-07-25, replacing `plating`. A slim pilaster every 2 tiles
     and NOTHING between them: the bay is left flush, the rail runs unbroken, and the rhythm of the
     columns alone carries the wall.

     Three versions were built and Andrew picked this one. The other two put work INTO the bay — a
     framed recess in one, two riveted courses in the other — and both lost to the empty bay. That
     is the lesson worth keeping: on a face only 23px tall with a bright crown above it and a
     shadowed foot below, the wall has room for ONE idea. Adding a second thing between the columns
     competes with the columns instead of supporting them. If you are tempted to dress this bay,
     render a whole room first and compare it against this. */
  function wallBulkhead(b, pal, X, topY, h, e, n, room, footY) {
    const T = env.T;
    const wd = wallDet();
    const px = (a, c, w, ht, col) => { b.fillStyle = col; b.fillRect(a, c, w, ht); };
    const bay = Math.floor(e.x / 2), tx = ((e.x % 2) + 2) % 2;      // tx 0 = the pilaster tile
    const body = shade(pal.face, ((h2(bay, e.y, 'bht') % 5) - 2) * 0.014 * wd);
    const sh = d => shade(body, d * wd);
    /* THE FACE HAS A LIGHT ON IT (2026-09-03 depth pass). One flat tone top to bottom is a poster of a wall;
       a standing face is lit from the ceiling and falls off toward the floor. Three hard steps — the pixel
       idiom, never a wash — top third lifted, middle at body, lower third shaded, then the foot. */
    const t1 = topY + Math.round(h * 0.34), t2 = topY + Math.round(h * 0.66);
    px(X, topY, T, t1 - topY, sh(0.09));
    px(X, t1, T, t2 - t1, body);
    px(X, t2, T, footY - t2, sh(-0.07));
    wallFoot(b, body, X, footY, wd);                                                  // seated first, marks over it
    px(X, topY + 1, T, 1, sh(0.16));                                                  // a single lit line under the crown
    // CABLE TRAY — a conduit run just under the crown, clipped every tile: the one detail a station wall
    // always has, and the horizontal that reads the wall's length
    px(X, topY + 4, T, 2, sh(-0.30)); px(X, topY + 4, T, 1, sh(0.06)); px(X + 5, topY + 3, 2, 4, sh(-0.42));
    const rail = topY + Math.round(h * 0.62);
    px(X, rail, T, 2, sh(-0.22));
    px(X, rail, T, 1, sh(0.11));
    if (tx === 0) wallPilaster(b, sh, X, topY, footY, 3, false);
    else if (h >= 20) {
      const k = h2(e.x, e.y, 'bkd') % 6;
      if (k === 0) {                                                                  // recessed vent panel
        px(X + 3, topY + 9, 7, 7, sh(-0.5)); px(X + 3, topY + 9, 7, 1, sh(-0.62));
        for (let i = 0; i < 3; i++) {
          px(X + 4, topY + 11 + i * 2, 5, 1, sh(-0.24));
          px(X + 4, topY + 10 + i * 2, 4, 1, sh(0.05)); // louvre upper edges
        }
        px(X+3,topY+15,1,1,sh(0.16));px(X+9,topY+10,1,1,sh(-0.28));
      } else if (k === 1) {                                                           // conduit drop with a junction box
        px(X + 4, topY + 6, 1, footY - topY - 10, sh(-0.36)); px(X + 5, topY + 6, 1, footY - topY - 10, sh(0.05));
        px(X + 3, topY + 12, 4, 3, sh(-0.2)); px(X + 4, topY + 13, 1, 1, sh(0.3));
      } else if (k === 2) {                                                           // an access panel with a status lamp
        px(X + 2, rail - 9, 8, 6, sh(-0.35)); // gasket around a service door
        px(X + 3, rail - 8, 6, 4, sh(-0.10));
        px(X + 3, rail - 4, 6, 1, sh(0.12));
        px(X + 7, rail - 7, 1, 2, sh(-0.48));px(X + 8, rail - 7, 1, 1, sh(0.18));
        px(X + 3, rail - 7, 2, 1, sh(0.06));
      }
    }
  }

  /* B · COURSES — riveted hull plating, all horizontal: three stacked courses, each with a lit top
     lip over a shadowed underside, and vertical butt joints every 4 tiles STAGGERED course to
     course so no joint runs the full height. Rivets march along each lip on a fixed 6px pitch —
     a row of fixings, not a sprinkle. The calm option; it never competes with a prop. */
  function wallCourses(b, pal, X, topY, h, e, n, room, footY) {
    const T = env.T;
    const wd = wallDet();
    const px = (a, c, w, ht, col) => { b.fillStyle = col; b.fillRect(a, c, w, ht); };
    const usable = (footY - 4) - topY;
    const cuts = [0, Math.round(usable * 0.36), Math.round(usable * 0.70)];
    for (let ci = 0; ci < cuts.length; ci++) {
      const y0 = topY + cuts[ci], y1 = topY + (ci + 1 < cuts.length ? cuts[ci + 1] : usable);
      const cn = h2(Math.floor((e.x - ci * 2) / 4), ci, 'crs');
      const body = shade(pal.face, (((cn % 5) - 2) * 0.018 - ci * 0.035) * wd);     // lower courses darker
      const sh = d => shade(body, d * wd);
      px(X, y0, T, y1 - y0, body);
      faceGrade(b, body, X, y0, y1 - y0, wd * 0.55);                                  // each course takes its own light
      px(X, y0, T, 1, sh(0.20));                                                      // lit course lip
      px(X, y0 + 1, T, 1, sh(0.07));                                                  // its falloff
      px(X, y1 - 2, T, 1, sh(-0.18));                                                 // the underside's own step
      px(X, y1 - 1, T, 1, sh(-0.34));                                                 // shadowed underside
      if ((((e.x - ci * 2) % 4) + 4) % 4 === 0) {                                     // staggered butt joint
        px(X, y0, 1, y1 - y0, sh(-0.34));
        px(X + 1, y0, 1, y1 - y0, sh(0.09));
      }
      // rivet row on the lip. Pitch 8 not 6 and lift 0.15 not 0.22: at room scale a tighter,
      // brighter row stops reading as fixings and starts reading as perforation.
      for (let rx = 4; rx < T; rx += 8) rivetAt(b, body, X + rx, y0 + 3, wd * 0.8);
    }
    wallFoot(b, pal.face, X, footY, wd);
  }

  /* C · SERVICE — big calm panels carrying ONE composed horizontal service run: a conduit at a
     fixed height with brackets every 2 tiles and a junction box every 4th, so a feature appears
     because a run passes through, never because a hash said so. The wall equivalent of the deck's
     original idea, kept HORIZONTAL — a run along the wall's length is one line the whole room
     shares, which is what the vertical trenches on the deck failed to be. */
  function wallService(b, pal, X, topY, h, e, n, room, footY) {
    const T = env.T;
    const wd = wallDet();
    const px = (a, c, w, ht, col) => { b.fillStyle = col; b.fillRect(a, c, w, ht); };
    const pan = Math.floor(e.x / 4), lx = ((e.x % 4) + 4) % 4;
    const body = shade(pal.face, ((h2(pan, e.y, 'svc') % 5) - 2) * 0.015 * wd);
    const sh = d => shade(body, d * wd);
    px(X, topY, T, h, body);
    faceGrade(b, body, X, topY, h, wd);
    for (let i = 4; i < h - 5; i += 5) hairPair(b, body, X, topY + i, wd, 0.7);        // grain, paired
    if (lx === 0) { px(X, topY, 1, h, sh(-0.40)); px(X + 1, topY, 1, h, sh(0.14)); }   // panel joint every 4 tiles
    if (lx === 0 && h >= 20) { rivetAt(b, body, X + 3, topY + 4, wd); rivetAt(b, body, X + 3, footY - 7, wd); }
    const run = topY + Math.round(h * 0.34);                                          // THE SERVICE RUN
    px(X, run, T, 3, sh(-0.20));
    px(X, run, T, 1, sh(-0.34));                                                      // its shadowed top
    px(X, run + 2, T, 1, sh(0.15));                                                   // catch-lit underside
    if (lx % 2 === 0) { px(X + 5, run - 1, 2, 5, sh(-0.28)); px(X + 5, run - 1, 2, 1, sh(0.12)); }  // bracket
    if (lx === 2 && room) {                                                            // junction box ON the run
      px(X + 9, run - 2, 7, 7, sh(0.04));                                              // 7x7, not 8x9: a 23px
      px(X + 9, run - 2, 7, 1, sh(0.16));                                              // face cannot carry a
      px(X + 9, run + 4, 7, 1, sh(-0.32));                                             // box a third of its height
      px(X + 11, run + 1, 3, 1, sh(-0.24));
    }
    const rail = topY + Math.round(h * 0.72);                                          // bumper rail, kept
    px(X, rail, T, 2, sh(-0.22));
    px(X, rail, T, 1, sh(0.12));
    wallFoot(b, body, X, footY, wd);
  }

  function spaceWall(id) {
    return (b, pal, X, Y, h, tile, n, north, fullH) => {
      const T = env.T;
      if (typeof WorldSurface !== 'undefined' && WorldSurface.paintWallTile(b, id, pal.base, X, Y, T, h, tile.x)) return;
      wallPanelled(b, pal, X, Y, h, tile, n, north, fullH);
    };
  }
  const WALL_RECIPES = {
    plating: wallPlating, ribbed: wallRibbed, panelled: wallPanelled,
    viewport: wallViewport, pipework: wallPipework, wainscot: wallWainscot, hedge: wallHedge,
    bulkhead: wallBulkhead, courses: wallCourses, service: wallService,
    pressure: spaceWall('pressure'), radiator: spaceWall('radiator'), utility: spaceWall('utility'), acoustic: spaceWall('acoustic'),
    braced: spaceWall('braced'), machinery: spaceWall('machinery'), insulation: spaceWall('insulation'),
    hauler: spaceWall('hauler'), kiln: spaceWall('kiln'), teak: spaceWall('teak'),
    medbay: spaceWall('medbay'), turbine: spaceWall('turbine'), liner: spaceWall('liner')
  };

  /* ---------------- THE SIDE FACE — the same inner face, seen foreshortened ----------------
     Read the ladder bakeWalls documents for an e/w edge, outward from the deck:

         contact seam · INNER FACE · dark under-seam · CROWN · lit outer edge · hull

     The CROWN is the wall's top surface and is rightly plain — you do not see coursing looking down
     at a wall's cap. But the band inside it is not the crown: it is the wall's own INNER FACE, the
     identical surface `bakeTallNorthFace` hands to WALL_RECIPES, just foreshortened to `FACEW` px
     because you are looking down its length instead of square at it. It was painted as one flat
     `pal.face` fill plus a single rib line, so three of a room's four walls carried the room's HUE
     (that part was already right) but none of its MATERIAL — RIBBED, COURSES and WAINSCOT all met
     the north wall's corner as the same blank strip.

     I argued this surface should stay plain and was wrong; Andrew pushed back and the ladder above
     is why he was right. What is true is only that it cannot be the north recipe run sideways —
     4px of depth cannot hold a squashed 23px face, and squashing one produces mush. So the edge is
     AUTHORED per material instead: a depth ramp that gives the face thickness, plus the material's
     own rhythm along the wall's length. Same discipline as the hull's `dress`/`veins` split.

     COORDINATES ARE (depth, along), never (x, y) — `put` maps them per side. `d` is 0 at the wall's
     TOP edge (the crown side) and grows toward the floor contact; `a` runs along the wall's length.
     That is what lets one painter serve west, east, south and an interior north seam, each of which
     points its depth axis a different way. */
  /* ================= THE FACE STRIP — the straight wall's OWN pixels, sampled =================
     2026-08-05, Andrew on the corner: "the textures are completely different, they do not blend
     whatsoever, its literally entirely different set of graphics ... it should literally appear like
     its the wall, but just continuing on."

     He is right and the cause was architectural, not a tuning miss. The corner and the side band were
     painted from WALL_EDGES — a hand-authored vocabulary meant to RESEMBLE each recipe. An imitation
     never converges: the straight wall is `wallRibbed`'s actual tones and structure, the corner was
     my approximation of them, and two different pictures meeting at a seam is exactly what you see.

     So the curved and foreshortened surfaces no longer imitate anything. The recipe is rendered ONCE
     into an offscreen strip a few tiles wide, and every other surface SAMPLES it:
       · the straight north face  — the recipe, drawn directly (unchanged);
       · the tall corner face     — strip rows 0..len, sampled along the ARC;
       · the foreshortened side   — strip rows 0..fw, sampled along the wall.
     All three are then literally the same graphics, differing only in how much of the face's depth
     is visible and where the along-axis runs. That is what "the wall, just continuing on" means.

     ONE STRIP PER (MATERIAL, HUE, HEIGHT) — NOT PER TILE. The first cut anchored each strip on the
     tile that asked for it, so every wall edge allocated a canvas and a getImageData and the bake ran
     5-7x slower (51ms -> 291ms on an eight-room station, measured). The tile origin only decides
     WHICH tile's hash supplies the scatter detail — rivets, wear specks — while everything
     structural (ribs, courses, plate seams, rails) is T-periodic and therefore identical in every
     tile. The arc's own anchor `ax` is a tile boundary, so sampling still lands rib-aligned with the
     straight wall it joins. A fixed origin costs nothing visible and gives back the whole regression.

     `viewportRects` is saved and restored: wallViewport CUTS glass and records the hole, and a strip
     render must never inject phantom windows into the live bake (same guard sampleWall uses). */
  const STRIP_TILES = 4;
  let stripCache = null;
  /* STRIPS OUTLIVE A BAKE (2026-10-14, the busy-station walk: a strip the industrial atlas does not cover — glass, hedge — is
     rendered and read back from the GPU on every chunk bake, ~30 ms of each room edit). A strip is a function of its key
     (material, paint, height) and of what this token names — the tile size, the live-tunable knobs (the CRT LAB writes them),
     the surface renderer in use and the texture pack's state — never of the floor, so it is kept until the token moves. */
  let stripCacheToken = '';
  const stripToken = () => {
    const tex = typeof document !== 'undefined' && document.documentElement && document.documentElement.dataset
      ? document.documentElement.dataset.textureRevision || '' : '';
    return JSON.stringify([env.T, WALL, DEPTH, SHAPE, WALL_TONE, nextSurfaces(), remastered(), tex]);
  };
  function faceStrip(matId, pal, h) {
    const T = env.T;
    // The same selected face must wrap onto side walls and corners. A pending
    // atlas (or a specialized native material) falls through to the real recipe.
    if (nextSurfaces() && (WorldSurface.WALLS.includes(matId)||(typeof IndustrialTextures!=='undefined' && typeof IndustrialTextures.supportsWall==='function' && IndustrialTextures.supportsWall(matId))) && typeof IndustrialTextures !== 'undefined' &&
        IndustrialTextures && typeof IndustrialTextures.wallStrip === 'function') {
      const authored = IndustrialTextures.wallStrip(h, matId, pal.base, { detail: DEPTH.wallDetail });
      if (authored) return authored;
    }
    const key = matId + '|' + pal.base + '|' + h;
    const tx0 = 0, ty = 0;
    if (stripCache && stripCache.has(key)) return stripCache.get(key);
    let strip = null;
    const prevRects = env.viewportRects;
    try {
      const w = STRIP_TILES * T;
      const cv = canvas(w, h);
      const g = cv.getContext('2d');
      if (typeof g.getImageData === 'function') {
        g.imageSmoothingEnabled = false;
        env.viewportRects = [];
        const recipe = WALL_RECIPES[matId] || WALL_RECIPES.plating;
        for (let i = 0; i < STRIP_TILES; i++) {
          const tx = tx0 + i;
          if (!(nextSurfaces() && WorldSurface.paintWallTile(g, matId, pal.base, i * T, 0, T, h, tx, { detail: DEPTH.wallDetail })))
            recipe(g, pal, i * T, 0, h, { x: tx, y: ty, z: null }, h2(tx, ty, 'nwall'), true, h);
        }
        // Curved/side faces are solid structure, not additional windows. Glass
        // edge tints carry low alpha; reading their RGB as opaque paint made
        // these faces bright cyan. Composite them over their own wall metal
        // before sampling, while the straight window keeps its real sky hole.
        if (matId === 'viewport') {
          g.globalCompositeOperation = 'destination-over';
          g.fillStyle = pal.face; g.fillRect(0, 0, w, h);
          g.globalCompositeOperation = 'source-over';
        }
        const img = g.getImageData(0, 0, w, h);
        strip = { d: img.data, w, h, x0: tx0 * T };
      }
    } catch (err) { strip = null; }
    finally { env.viewportRects = prevRects; }
    if (!stripCache) stripCache = new Map();
    stripCache.set(key, strip);
    return strip;
  }
  /* sample the strip at a WORLD along-coordinate and a depth row. Returns null where the recipe left
     the pixel transparent — VIEWPORT's glass — so a hole stays a hole instead of becoming grey. */
  function stripAt(strip, alongWorld, row) {
    // callers hand in already-quantized addresses (see faceMap) — never round again here, or a
    // polar address gets quantized twice and beats against itself
    const sx = (((Math.floor(alongWorld) - strip.x0) % strip.w) + strip.w) % strip.w;
    const sy = Math.max(0, Math.min(strip.h - 1, Math.floor(row)));
    const i = ((sy * strip.w + sx) << 2), d = strip.d;
    return d[i + 3] ? 'rgb(' + d[i] + ',' + d[i + 1] + ',' + d[i + 2] + ')' : null;
  }

  /* `runs` are depths in PIXELS, for the ~4px foreshortened side band. `deepRuns` are FRACTIONS of
     the face depth, for the tall curving corner face, which runs ~23px at the top of the arc and a
     couple at its foot — a rail pinned to an absolute depth would slide off the wall as it narrows.
     `grain` is a concentric pitch for the materials whose straight recipe carries horizontal grain.
     Every value below is read off the material's own recipe, so the corner continues what the
     straight wall is already doing rather than inventing a second vocabulary. */
  const WALL_EDGES = {
    bulkhead:  { pitch: 12, joint: -0.30, deepRuns: [[0.34, -0.16]] },
    courses:   { pitch: 6,  joint: -0.34, grain: 6 },
    service:   { pitch: 12, joint: -0.26, runs: [[1, 0.16]], grain: 5 },    // the conduit that rides the wall
    plating:   { pitch: 12, joint: -0.30, runs: [[0, 0.14]], deepRuns: [[0.55, -0.26], [0.60, 0.14]] },
    ribbed:    { pitch: 4,  joint: -0.36, litNext: 0.16, deepRuns: [[0.72, -0.28]] },   // the tightest rhythm in the set
    panelled:  { pitch: 12, joint: -0.32, runs: [[1, -0.18]], deepRuns: [[0.28, -0.20], [0.78, -0.20]] },
    viewport:  { pitch: 12, joint: -0.20, glass: true },                    // dark cool glazing
    pipework:  { pitch: 6,  joint: -0.24, runs: [[1, 0.12], [2, -0.20]], deepRuns: [[0.44, 0.14]] },
    wainscot:  { pitch: 12, joint: -0.28, runs: [[2, 0.20]], deepRuns: [[0.62, 0.20], [0.68, -0.24]] },  // the dado rail
    hedge:     { pitch: 0,  speck: true },
    hauler:    { pitch: 12, joint: -0.33, litNext: 0.18, runs: [[2, -0.20]] },
    kiln:      { pitch: 6,  joint: -0.38, litNext: 0.12, runs: [[1, 0.18]] },
    medbay:    { pitch: 12, joint: -0.31, litNext: 0.15, runs: [[1, -0.24]] },
    turbine:   { pitch: 6,  joint: -0.35, runs: [[1, 0.20], [2, -0.18]] },
    liner:     { pitch: 4,  joint: -0.24, litNext: 0.08, runs: [[2, 0.22]] },
    teak:      { pitch: 3,  joint: -0.27, runs: [[2, 0.16]], grain: 5 }
  };

  /* Paint one side face. `w`×`h` is the strip in bake pixels; `axis` says which way depth runs and
     `dir` which end of it is the wall's TOP:
       axis 'x' → depth along x (west/east)      axis 'y' → depth along y (south / interior north)
       dir  +1  → depth grows with the coord     dir  -1  → depth grows against it
     Marks along the wall are phase-locked to ABSOLUTE world coords so a joint runs unbroken across
     tile boundaries — the old per-tile `Y + 5` rib restarted at every tile, which is invisible at
     pitch 12 and would have been a picket fence at RIBBED's pitch 4. */
  function bakeSideFace(b, pal, matId, x, y, w, h, axis, dir, strip) {
    const ed = WALL_EDGES[matId] || WALL_EDGES.bulkhead;
    const depth = axis === 'x' ? w : h, len = axis === 'x' ? h : w;
    if (depth <= 0 || len <= 0) return;
    if (missesContext(b, x, y, x + w, y + h)) return;   // every mark below lies inside the face's own rect
    if (strip) {
      /* THE WALL'S OWN PIXELS AGAIN — rows 0..depth of the same strip the tall face and the corner
         use, so a side wall is the top few rows of the very material the north wall shows, and the
         three surfaces cannot drift apart. Depth 0 is the row just under the crown either way. */
      const put = (d, a, color) => {
        b.fillStyle = color;
        const dd = dir > 0 ? d : depth - 1 - d;
        if (axis === 'x') b.fillRect(x + dd, y + a, 1, 1); else b.fillRect(x + a, y + dd, 1, 1);
      };
      const phase = wallPhase(axis === 'x' ? 'y' : 'x');
      const o = (axis === 'x' ? y : x) + phase;
      for (let a = 0; a < len; a++) for (let d = 0; d < depth; d++) {
        const c = stripAt(strip, o + a, d);
        if (c !== null) put(d, a, c);
      }
      if (strip.hi) IndustrialTextures.wallPatch(b, x, y, w, h, strip, (px, py) => ({
        a: (axis === 'x' ? py : px) + phase,
        d: dir > 0 ? (axis === 'x' ? px - x : py - y) + .5 : depth - .5 - (axis === 'x' ? px - x : py - y)
      }));
      return;
    }
    const put = (d, a, n, color) => {
      b.fillStyle = color;
      const dd = dir > 0 ? d : depth - 1 - d;
      if (axis === 'x') b.fillRect(x + dd, y + a, 1, n);
      else b.fillRect(x + a, y + dd, n, 1);
    };
    const a0 = axis === 'x' ? y : x;                       // this strip's absolute along-origin
    /* the depth ramp: lightest at the top edge where the ceiling light lands, falling to the floor
       contact. This is what makes 4px read as a surface with thickness instead of a stripe. */
    const base = ed.glass ? shade(pal.base, -0.55) : pal.face;
    for (let d = 0; d < depth; d++) {
      const t = depth === 1 ? 0 : d / (depth - 1);
      put(d, 0, len, shade(base, 0.12 - 0.38 * t));
    }
    if (ed.speck) {                                        // foliage: no rhythm at all, just density
      for (let a = 0; a < len; a++) for (let d = 0; d < depth; d++) {
        const r = h2(a0 + a, d, 'wedge');
        if (r % 3 === 0) put(d, a, 1, shade(base, 0.18));
        else if (r % 5 === 0) put(d, a, 1, shade(base, -0.26));
      }
      return;
    }
    for (const [d, lift] of (ed.runs || [])) {             // continuous lines running the wall's length
      if (d < depth) put(d, 0, len, shade(base, lift));
    }
    if (ed.pitch > 0) {                                    // the material's rhythm, across the depth
      const first = a0 - ((a0 % ed.pitch) + ed.pitch) % ed.pitch;
      for (let wa = first; wa < a0 + len; wa += ed.pitch) {
        const a = wa - a0;
        if (a < 0) continue;
        for (let d = 0; d < depth; d++) put(d, a, 1, shade(base, ed.joint));
        if (ed.litNext && a + 1 < len) for (let d = 0; d < depth; d++) put(d, a + 1, 1, shade(base, ed.litNext));
      }
    }
  }

    function syncStripCache() {
      const st = stripToken();
      if (st !== stripCacheToken || (stripCache && stripCache.size > 96)) { stripCache = null; stripCacheToken = st; }
    }

    return { WALL_RECIPES, WALL_EDGES, faceStrip, stripAt, bakeSideFace, syncStripCache };
  }

  root.StationBakeParts = root.StationBakeParts || {};
  root.StationBakeParts.createWallCraft = createWallCraft;
  if (typeof module !== 'undefined' && module.exports) module.exports = createWallCraft;
})(typeof window !== 'undefined' ? window : globalThis);
