/* STARNET — stationbake-deck.js : per-tile deck material painters & floor bake helpers.
   Loaded before frontend/app/stationbake.js; wired via StationBakeParts.createDeck(env). */
(function (root) {
  'use strict';

  function createDeck(env) {
    const { DEPTH, shade, vivid, hp, h2, nextSurfaces, remastered, isOpenJoin, deckContinues } = env;

  /* ---------- floor passes (per-tile base colour → paint tool just works) ----------

     V2 FLOOR MATERIALS. The deck is the biggest surface on screen, so it carries a real
     material vocabulary instead of the old uniform 1-tile grid. The two axes are separate
     by contract: room KIND picks the material RECIPE, the per-tile base colour (floor style
     + deck paint overrides) stays the HUE — every mark below derives from THIS tile's own
     base via U.shade, so a painted tile renders its material in its painted colour. All
     marks are keyed on world tile coords (chunk↔monolithic parity) and painted as opaque
     hard-stepped pixels (the station idiom; headless-mock safe). Recipes:
       plate (HAB/default)     — 2×2 deck plates: shared per-plate tone, dark seam + catch-
                                 light, corner rivets, brushed hairline grain.
       panel (BRIDGE)          — long 4×1 panel strips with longitudinal grain, no rivets:
                                 a finished command-deck read.
       tile  (LAB)             — clean 2×2 gloss checker on dark grout, sparse specular
                                 ticks, no grime/stains.
       tread (FOUNDRY/STORAGE) — heavy plate + stamped tread ticks, weld lines, rivets.
       soft  (QUARTERS)        — wide 3×2 low-contrast plates with warm matted lifts.
     Every room also gets a PERIMETER TRIM COURSE (a darker border course where floor meets
     wall, catch-lit on its room-facing edge) and pale guide ticks across door thresholds.
     DEPTH.floorDetail scales every delta the material draws; DEPTH.floorWear rides on top.

     V4 adds four decks that deliberately DON'T read as the old station — the material axis is
     user-chosen now (WorldModel.FLOOR_MATERIALS → REFIT ▧ SURFACE), not just a per-kind default:
       grate — open catwalk mesh: top-lit bars over a dark void, substructure glimpsed below.
       hex   — honeycomb cells on an offset lattice: advanced-tech, nothing else here is non-rectilinear.
       plank — staggered wood boards: per-board tone, grain hairlines, occasional knot.
       turf  — hydroponic growth: pure blade scatter, NO lattice at all. The absence of a grid
               is the whole point; it is what separates a grown surface from a built one.

     V5 replaces `plate` as the HAB default with `spine` (see the note above deckSpine). `plate` is
     NOT deleted — it stays in the palette as the classic, so a station that preferred the old deck
     can still choose it, and no existing station loses a look it was built with. Every room carries
     `floorMat: null` (inherit), so the swap reaches stations built before it existed — which is the
     point: the default deck is the one surface every player sees and it had aged. */
  // FALLBACK ONLY — projected geometry always carries matOf, so this map is not what you see in
  // game. WorldModel.ROOM_KINDS[kind].mat is the authority; keep the two in step.
  const MAT_BY_KIND = { hab: 'spine', corridor: 'spine', bridge: 'panel', lab: 'tile', factory: 'tread', storage: 'tread', quarters: 'soft' };
  const MAT_PITCH = { alloy: [4, 3], plate: [2, 2], panel: [4, 1], tile: [2, 2], tread: [2, 2], soft: [3, 2], grate: [1, 1], hex: [1, 1], plank: [5, 1], turf: [1, 1], spine: [4, 3], diamond: [1, 1], resin: [4, 4], ceramic: [3, 3], cargo: [3, 2], runner: [2, 2], treadway: [3, 2], meshway: [3, 3], basalt: [3, 2], parquet: [3, 3], rubber: [2, 2], slotted: [3, 2], terrazzo: [4, 4], octile: [2, 2], flightdeck: [2, 2], lunar: [4, 2], maggrid: [2, 2], habitat: [2, 2], checker: [1, 1] };
  const MAT_NO_WEAR = { tile: 1, grate: 1, turf: 1, ceramic: 1, resin: 1 };   // gloss, open mesh, growth, and a poured or glazed floor take no boot scuffs   // gloss, open mesh and growth don't take boot scuffs
  // the room's deck material — the model's per-room choice when it has one, else the kind default
  // (a station built before the material axis existed has none, and bakes exactly as it always did).
  const matOf = (z, G = env.G) => {
    const m = G.matOf ? G.matOf(z) : null;
    return (m && MAT_PITCH[m]) ? m : (MAT_BY_KIND[(G.kindOf && G.kindOf(z)) || 'hab'] || 'plate');
  };

  /* ---------- per-tile deck painters — one per material ----------
     Each paints ONE tile in that tile's own base colour. bakeDeck AND the REFIT palette
     sampler both go through paintDeck, so the swatch a Commander clicks is drawn by the exact
     code that bakes the station — a deck preview here can never drift from the deck they get. */

  /* ================= THE DECK CRAFT HELPERS (2026-09-03 polish pass) =================
     Same three moves the SPINE deck was rebuilt on, factored for every other recipe:
       plateGrade — a slow diagonal light across a WHOLE plate (lit at its north-west corner, falling to
         the south-east), quantized to four hard steps. It reads at plate scale rather than tile scale,
         which is the difference between a surface and a swatch, and it costs no extra marks.
       deckBolt   — hardware with four parts: countersunk well, domed head lit north-west, the shadow it
         casts, and a pin. Every deck here was drawing 2px squares.
     Both take the tile's local plate coords so a plate spanning several tiles grades continuously. */
  function plateGrade(b, base, X, Y, lx, ly, PW, PH, body, fd) {
    const T = env.T;
    const k = Math.max(0, fd);
    if (k <= 0.001) return;
    const span = PW * T + PH * T;
    for (let j = 0; j < T; j += 2) for (let i = 0; i < T; i += 2) {
      const u = ((lx * T + i) + (ly * T + j)) / span;
      const step = Math.round((0.5 - u) * 3) / 3;
      if (step) { b.fillStyle = shade(base, (body + step * 0.026) * k); b.fillRect(X + i, Y + j, 2, 2); }
    }
  }
  function deckBolt(b, base, bx, by, body, fd) {
    const sh = d => shade(base, (body + d) * Math.max(0, fd));
    b.fillStyle = sh(-0.28); b.fillRect(bx - 1, by - 1, 5, 5);
    b.fillStyle = sh(0.12); b.fillRect(bx, by, 3, 3);
    b.fillStyle = sh(0.32); b.fillRect(bx, by, 2, 1); b.fillRect(bx, by, 1, 2);
    b.fillStyle = sh(-0.32); b.fillRect(bx + 2, by + 1, 1, 2); b.fillRect(bx + 1, by + 2, 2, 1);
    b.fillStyle = sh(-0.14); b.fillRect(bx + 1, by + 1, 1, 1);
  }

  function deckSlab(b, mat, base, x, y, X, Y, z, n, fd) {
    const T = env.T;
    const px = (a, c, w, h, col) => { b.fillStyle = col; b.fillRect(a, c, w, h); };
    const sh = d => shade(base, d * fd);
    const PW = MAT_PITCH[mat][0], PH = MAT_PITCH[mat][1];
    px(X, Y, T, T, base);
    // V3 SLAB TILES — the tile texture itself is dimensional now, not a flat fill with
    // lines drawn on it: each plate renders as a slab — dark GROUT at the plate boundary,
    // a lit BEVEL along the slab's top/left, a shaded bevel along its bottom/right, and a
    // 2-step body shade down the slab (upper course a hair lighter). The dimension comes
    // from edge placement, not contrast, so the deck stays a quiet background surface.
    const pxc = Math.floor(x / PW), pyc = Math.floor(y / PH);
    /* Per-plate tone is keyed on WORLD plate coords only, never the zone id. The lattice already
       continues across a zone join (pxc/pyc are world-anchored); keying the tone on z re-rolled it
       at the boundary, so a plate straddling two same-deck rooms changed tone exactly on the seam —
       a full-length aligned step the eye reads as a border even at ±0.03. Same rule in every deck
       painter below. */
    const pn = h2(pxc, pyc, ':pl');
    const lx = x % PW, ly = y % PH;
    const checker = mat === 'tile' ? ((pxc + pyc) % 2 ? 0.022 : -0.016) : 0;
    const body = ((pn % 5) - 2) * 0.014 + checker;
    const step = PH > 1 ? (ly === 0 ? 0.016 : -0.012) : 0;   // slab body: light upper course → dark lower
    px(X, Y, T, T, sh(body + step));
    plateGrade(b, base, X, Y, lx, ly, PW, PH, body + step, fd);   // the plate's own diagonal light
    // the plate JOINT rides DEPTH.deckSeam — see the knob's note. The body tone above is NOT scaled
    // by it, so softening the seam blends the plates together without flattening the deck.
    const sk = Math.max(0, DEPTH.deckSeam);
    // the joint is a two-step bevel ladder now (the SPINE polish): dark channel, lit lip inside it
    if (lx === 0) { px(X, Y, 1, T, sh(-0.40 * sk)); px(X + 1, Y, 1, T, sh(body + 0.16 * sk)); px(X + 2, Y, 1, T, sh(body + 0.05 * sk)); }
    if (ly === 0) { px(X, Y, T, 1, sh(-0.40 * sk)); px(X, Y + 1, T, 1, sh(body + 0.16 * sk)); px(X, Y + 2, T, 1, sh(body + 0.05 * sk)); }
    if (lx === PW - 1) { px(X + T - 1, Y, 1, T, sh(body - 0.22 * sk)); px(X + T - 2, Y, 1, T, sh(body - 0.08 * sk)); }
    if (ly === PH - 1) { px(X, Y + T - 1, T, 1, sh(body - 0.22 * sk)); px(X, Y + T - 2, T, 1, sh(body - 0.08 * sk)); }
    // material dressing — rivets on alternating plate joints only
    if ((mat === 'plate' || mat === 'tread') && lx === 0 && ly === 0 && (pxc + pyc) % 2 === 0) {
      // ONE bolt, inside this tile only: a painter may never paint outside its own tile (the plate's
      // other fixings belong to the tiles that own those corners) — locked by stationbake.materials.test.js
      deckBolt(b, base, X + 4, Y + 4, body, fd);
    }
    if (mat === 'tread') {
      if (n % 2 === 0) {                                           // stamped tread ticks on half the tiles
        px(X + 2 + (n % 3), Y + 4, 3, 1, sh(-0.14));
        px(X + 5 + (n % 3), Y + 8, 3, 1, sh(-0.14));
      }
      if (y % (PH * 3) === 0) px(X, Y, T, 1, sh(-0.35));           // weld line every 3rd plate row
    } else if (mat === 'tile' && pn % 7 === 0) {
      px(X + T - 5, Y + 2, 2, 1, sh(0.20));                        // specular tick on a gloss tile
    } else if (mat === 'soft' && pn % 3 === 0) {
      px(X + 1, Y + 1, T - 2, T - 2, sh(0.035));                   // warm matted lift on some plates
    }
    // sparse one-off features (v1 survivors, now material-aware: labs/bridge stay clean)
    if (mat === 'plate' || mat === 'tread' || mat === 'soft') {
      if (n % 19 === 3 && mat !== 'soft') {
        px(X + 2, Y + 2, T - 4, T - 4, sh(-0.25));                 // recessed vent hatch
        for (let i = 0; i < 3; i++) px(X + 3, Y + 4 + i * 3, T - 6, 1, sh(-0.5));
      } else if (n % 23 === 5) {
        px(X + 2, Y + 2, T - 4, T - 4, sh(-0.12));                 // access panel
        b.strokeStyle = sh(-0.4); b.lineWidth = 1; b.strokeRect(X + 2.5, Y + 2.5, T - 5, T - 5);
        px(X + T / 2 - 2, Y + T / 2, 4, 1, sh(-0.5));
      } else if (n % 31 === 7) {
        b.fillStyle = 'rgba(0,0,0,' + (0.13 * fd).toFixed(3) + ')';                // old oil stain
        b.beginPath(); b.ellipse(X + (n % 8), Y + (n % 6) + 3, 5, 3, 0, 0, 7); b.fill();
      }
    }
  }

  /* GRATE — open catwalk mesh. A 4px lattice of top-lit bars over a dark void, so the read comes
     from the HOLES: this is the one deck that sits darker than its own base. Heavier structural
     beams every third tile keep long runs from turning into flat noise. */
  function deckGrate(b, base, x, y, X, Y, z, n, fd) {
    const T = env.T;
    const px = (a, c, w, h, col) => { b.fillStyle = col; b.fillRect(a, c, w, h); };
    const sh = d => shade(base, d * fd);
    px(X, Y, T, T, base);
    px(X, Y, T, T, sh(-0.50));                                        // the void between the bars
    if (n % 3 === 0) px(X, Y + 4 + (n % 5), T, 1, sh(-0.34));          // a strut on the deck far below
    for (let i = 0; i < T; i += 4) { px(X + i, Y, 2, T, sh(-0.04)); px(X + i, Y, 1, T, sh(0.09)); }   // vertical bars + lit west edge
    for (let j = 0; j < T; j += 4) { px(X, Y + j, T, 2, sh(0.02)); px(X, Y + j, T, 1, sh(0.15)); }    // horizontals woven over + lit north edge
    if (x % 3 === 0) { px(X, Y, 2, T, sh(-0.18)); px(X, Y, 1, T, sh(0.05)); }   // structural beam
    if (y % 3 === 0) { px(X, Y, T, 2, sh(-0.14)); px(X, Y, T, 1, sh(0.11)); }
  }

  /* HEX — honeycomb. Two 12×6 cells per tile on a half-cell-offset lattice: flat top and bottom,
     diagonal shoulders, short side walls. Everything else on the station is rectilinear, so the
     non-square lattice alone is what makes this read as a different technology. */
  /* HEX polished 2026-09-03: each cell takes a lit north-west arc and a shaded south-east one, so the
     honeycomb reads as embossed rather than drawn. */
  function deckHex(b, base, x, y, X, Y, z, n, fd) {
    const T = env.T;
    const px = (a, c, w, h, col) => { b.fillStyle = col; b.fillRect(a, c, w, h); };
    const sh = d => shade(base, d * fd);
    px(X, Y, T, T, base);
    for (let row = 0; row < 2; row++) {
      const cy = Y + row * 6, off = row ? 6 : 0, cx = X + off - (off ? 12 : 0);
      // two passes so the offset row's half-cells at both tile edges are drawn
      for (let c = 0; c < (off ? 2 : 1); c++) {
        const ox0 = cx + c * 12;
        const cn = h2(Math.floor((ox0 - X) / 12) + x * 2, y * 2 + row, ':hx');
        const body = ((cn % 5) - 2) * 0.016;
        px(Math.max(X, ox0 + 2), cy + 1, Math.min(8, X + T - Math.max(X, ox0 + 2)), 4, sh(body));   // cell body
        px(Math.max(X, ox0 + 2), cy, Math.min(8, X + T - Math.max(X, ox0 + 2)), 1, sh(-0.30));      // flat top grout
        px(Math.max(X, ox0 + 2), cy + 1, Math.min(8, X + T - Math.max(X, ox0 + 2)), 1, sh(body + 0.11));  // catch-light under it
        // diagonal shoulders + side walls (clipped to the tile by the guards)
        const dot = (dx, dy, col) => { const ax = ox0 + dx; if (ax >= X && ax < X + T) px(ax, cy + dy, 1, 1, col); };
        dot(1, 1, sh(-0.30)); dot(10, 1, sh(-0.30));
        dot(0, 2, sh(-0.30)); dot(11, 2, sh(-0.30));
        dot(0, 3, sh(-0.26)); dot(11, 3, sh(-0.26));
        dot(1, 4, sh(-0.22)); dot(10, 4, sh(-0.22));
        px(Math.max(X, ox0 + 2), cy + 5, Math.min(8, X + T - Math.max(X, ox0 + 2)), 1, sh(body - 0.16));  // shaded flat bottom
      }
    }
  }

  /* PLANK — laid wood boards, 5 tiles long and one tile deep, staggered every third row so end
     seams never line up (the tell of real flooring). Per-board tone, grain hairlines along the
     run, and the occasional knot. Warm, and the only deck that reads as CARPENTRY. */
  function deckPlank(b, base, x, y, X, Y, z, n, fd) {
    const T = env.T;
    const px = (a, c, w, h, col) => { b.fillStyle = col; b.fillRect(a, c, w, h); };
    const sh = d => shade(base, d * fd);
    const PWp = MAT_PITCH.plank[0];
    const stagger = (y % 3) * 2;
    const rel = ((x - stagger) % PWp + PWp) % PWp;              // safe mod: x-stagger can go negative
    const pn = h2(Math.floor((x - stagger) / PWp), y, ':pk');
    const body = ((pn % 7) - 3) * 0.045;                         // per-BOARD tone (whole board, not per tile)
    const sk = Math.max(0, DEPTH.deckSeam);                      // board joints ride the same knob
    px(X, Y, T, T, base);
    px(X, Y, T, T, sh(body));
    /* THE BOARD'S OWN LIGHT — a board is not flat: it crowns slightly, so the light falls off toward
       both edges. Three steps down its 12px width reads as a milled board rather than a stripe. */
    px(X, Y + 2, T, 5, sh(body + 0.035));
    px(X, Y + 7, T, 3, sh(body - 0.030));
    px(X, Y, T, 1, sh(body + 0.20 * sk));                        // lit top edge of the board
    px(X, Y + 1, T, 1, sh(body + 0.08 * sk));                    // its falloff
    px(X, Y + T - 2, T, 1, sh(body - 0.14 * sk));                // shadow into the gap
    px(X, Y + T - 1, T, 1, sh(body - 0.55 * sk));                // the gap between boards
    if (rel === 0) { px(X, Y, 1, T, sh(body - 0.50 * sk)); px(X + 1, Y, 1, T, sh(body + 0.10 * sk)); }   // butt-end seam
    px(X, Y + 3 + (n % 3), T, 1, sh(body - 0.10));               // grain hairlines running with the board
    px(X, Y + 7 + (n % 3), T, 1, sh(body - 0.08));
    if (n % 3 === 0) px(X, Y + 5, T, 1, sh(body + 0.05));
    if (n % 17 === 4) {                                          // knot — a dark eye with the grain bending round it
      const kx = X + 3 + (n % 4);
      px(kx, Y + 4, 4, 3, sh(body - 0.30));
      px(kx + 1, Y + 5, 2, 1, sh(body - 0.46));
      px(kx - 1, Y + 3, 6, 1, sh(body - 0.10)); px(kx - 1, Y + 7, 6, 1, sh(body - 0.10));
      px(kx, Y + 4, 1, 1, sh(body + 0.10));
    } else if (n % 23 === 7) {                                   // a countersunk floor screw in the board
      px(X + 5, Y + 5, 3, 3, sh(body - 0.24)); px(X + 6, Y + 6, 1, 1, sh(body + 0.16));
    }
  }

  /* TURF — hydroponic growth. Pure blade scatter with low-frequency clumping and NO lattice of any
     kind: no grout, no bevels, no seams. That absence is the entire design — every other deck here
     is a built surface, and the only way to read "grown" at 12px is to remove the grid. */
  function deckTurf(b, base, x, y, X, Y, z, n, fd) {
    const T = env.T;
    const px = (a, c, w, h, col) => { b.fillStyle = col; b.fillRect(a, c, w, h); };
    const sh = d => shade(base, d * fd);
    const clump = h2(x >> 1, y >> 1, ':cl');                 // 2×2-tile patches read denser/sparser
    const cl = ((clump % 5) - 2) * 0.018;
    /* v3 (2026-07-25, matched against a real grass reference). v2 gave every blade an INDEPENDENT
       random tone off a 5-step ramp, and that is the whole reason it read as static rather than as
       grass: with no correlation between neighbours, no pixel belongs to the pixel beside it, so the
       eye finds noise where it wants tufts. Real grass is CLUMPED — a patch of blades catches the
       light together, and the gaps between patches fall into shadow together.
       So tone is no longer random per blade. It comes from a two-octave value FIELD sampled on
       ABSOLUTE bake-pixel coords: a coarse octave (~8px) that mottles the lawn at tuft scale, and a
       mid octave (~3px) that breaks each tuft into strands. Neighbouring pixels sample almost the
       same field value, so they share a tone and read as one clump — and because the field is keyed
       on absolute coords rather than position-in-tile, tufts continue straight across tile borders
       and chunk↔monolithic parity still holds. */
    /* SHEARED cells. Sampling the field on plain axis-aligned blocks made the lawn a quilt of
       squares — the clumps were the right size but the wrong SHAPE, because every cell boundary
       lined up with its neighbours in both axes. Offsetting x by a function of y staggers the
       boundaries so clump edges break up and stop reading as a grid. */
    const oct = (ax, ay, size, salt) => {                        // -1..1, constant within a sheared cell
      const sx = ax + Math.floor(ay / size) * ((size >> 1) + 1);
      const r = hp(Math.floor(sx / size) * size, Math.floor(ay / size) * size, salt);
      return ((r % 7) - 3) / 3;
    };
    /* Every lift goes through vivid(), never U.shade — U.shade lerps toward WHITE, so the brightest
       blades come out the greyest pixels on the deck ("the grass is too white"). The value range is
       deliberately TIGHT: a dark understory under bright blades reads as confetti. Saturation does
       the separating, not value. */
    /* AMPLITUDE IS LOW ON PURPOSE (±0.13, not ±0.20). At the wider spread the lawn read as
       camouflage blotches: the clumps were legible but they no longer belonged to one surface. The
       reference is a cohesive mid-olive field whose tufts are a STEP off each other, and a mid-tone
       has to dominate for the whole thing to read as one lawn. */
    px(X, Y, T, T, vivid(base, (cl + 0.06) * fd));               // the MAT — a cohesive field, not a void
    for (let cy = 0; cy < T; cy += 2) for (let cx = 0; cx < T; cx += 2) {
      const ax = X + cx, ay = Y + cy;
      const v = 0.56 * oct(ax, ay, 6, 'g1') + 0.44 * oct(ax, ay, 2, 'g2');   // 6px tufts, 2px strands
      const tone = cl + 0.10 + 0.13 * v;
      px(ax, ay, 2, 2, vivid(base, tone * fd));                  // tuft body: 2×2 so a clump has area
      const r = hp(ax, ay, 7);
      // strands ON the tuft, one step off ITS OWN tone (not off a global ramp) so a blade always
      // belongs to the clump it sits in. Mixed orientation — grass is matted, not a picket fence.
      const bx = cx + (r & 1), by = cy + ((r >>> 2) & 1);
      if (by < T && (r >>> 4) % 7 !== 0) {                       // denser than v2: strands are the texture
        const lit = vivid(base, (tone + 0.10) * fd);
        if (((r >>> 7) & 3) === 0) px(X + bx, Y + by, Math.min(2, T - bx), 1, lit);  // lying flat
        else px(X + bx, Y + by, 1, Math.min(2 + ((r >>> 9) & 1), T - by), lit);      // standing
      }
      if (v < -0.62) px(X + bx, Y + by, 1, 1, vivid(base, (cl - 0.09) * fd));   // shadow deep in a gap
    }
    for (let i = 0; i < 2; i++) {                                // taller blades breaking the canopy
      const r = hp(X, Y, 90 + i);
      const by = (r >>> 6) % (T - 3);
      px(X + (r % T), Y + by, 1, 4, vivid(base, (cl + 0.26) * fd));
    }
    /* DRY BLADES — the one legitimate U.shade LIFT on this deck. The law is "never use U.shade to
       lighten anything that must keep its hue", and a dead blade is precisely the thing that must
       LOSE its hue: bleached straw is desaturated and lighter, which is exactly the direction
       U.shade travels. Sparse — a couple of flecks per few tiles, or the lawn reads as dying. */
    if ((clump % 3) === 0) {
      const r = hp(X, Y, 71);
      px(X + (r % T), Y + ((r >>> 6) % T), 1, 1 + ((r >>> 12) & 1), shade(base, (0.30 + cl) * fd));
    }
    if ((clump % 7) === 0) { const r = hp(X, Y, 99); px(X + (r % T), Y + ((r >>> 6) % T), 1, 1, vivid(base, (cl + 0.48) * fd)); }   // seed head
  }

  /* ---------- SPINE · the deck that replaces `plate` as the hab default (2026-07-25) ----------
     `plate` was a uniform 24px grid of identical slabs with random specks dropped on it. Two things
     dated it: EVERY MODULE WAS THE SAME SIZE, which reads as bathroom tile rather than engineering,
     and its detail was scattered at random instead of composed — a hatch means nothing when it
     could be anywhere. SPINE fixes both: big STAGGERED 4×3 plates (so no module lines up with its
     neighbour above), each read as a discrete bolted panel — recess inside the joint, four corner
     fixings, brushed grain — under a heavier TRANSVERSE structural seam every third band. That
     seam is the hierarchy: one strong line, then joints, then surface grain.

     NO LONGITUDINAL SERVICE CHANNEL. The first cut ran a recessed trench (dark inner wall, lit lip,
     grating ticks) every 6 tiles, and it was the design's centrepiece — it gave the deck direction.
     Andrew cut it on sight: at station scale a room shows only two or three of them, so they don't
     read as a rhythm, they read as two black bars ruled across the floor. Do not reintroduce a
     full-height vertical line here without looking at a whole room first — the trench looked
     correct in every close-up and wrong in every wide shot, which is the trap this deck sets. */
  /* SPINE — the station's DEFAULT deck, polished 2026-09-03 (Andrew: "keep the essence but make it way
     nicer"). THE ESSENCE, restored: 4x3 BOLTED PANELS, brushed grain running with the panel, a recess
     just inside each panel's own edge, four corner fixings, and no transverse line anywhere. The 2x2
     diamond-crosshatch cut that briefly replaced this was a different floor wearing the same name.

     WHAT "NICER" IS HERE, and it is all edge work rather than more marks:
       · a proper BEVEL LADDER on the joint — dark channel, then a lit lip inside the north/west edges
         and a shaded lip inside the south/east. Two steps per side instead of one, so a panel reads as
         a thick plate set into the deck rather than a rectangle with a line round it;
       · BRUSHED GRAIN with direction and variance — pairs of hairlines (one lighter, one darker, 1px
         apart) on a 3px pitch, their phase keyed per panel, which is what a rolled steel sheet does
         under a raking light. The old single-tone comb read as corduroy;
       · per-panel tone spread widened, plus a slow diagonal LIGHT GRADE across each panel (lit at the
         north-west corner, falling to the south-east) — the single biggest "this is a surface, not a
         swatch" cue, and it is free;
       · BOLTS rebuilt as real hardware: a countersunk well, a domed head lit north-west, a shadow
         south-east and a 1px pin. They were three flat pixels;
       · sparse, hash-keyed CHARACTER at panel scale — a weld bead along one joint in nine, a small
         inspection plate, a scuff worn through to bright metal. Never more than one per panel.
     Every mark is opaque and stepped (no washes), world-keyed (chunk-parity safe), and scaled by
     floorDetail; the joint stays on DEPTH.deckSeam so a soft deck stays soft. */
  function deckSpine(b, base, x, y, X, Y, z, n, fd) {
    const T = env.T;
    const px = (a, c, w, h, col) => { b.fillStyle = col; b.fillRect(a, c, w, h); };
    const sh = d => shade(base, d * fd);
    const sk = Math.max(0, DEPTH.deckSeam);
    const PW = 4, PH = 3;
    const band = Math.floor(y / PH), off = (band % 2) * 2;            // courses stagger by half a panel
    const pcx = Math.floor((x - off) / PW), pcy = band;
    const lx = ((x - off) % PW + PW) % PW, ly = ((y % PH) + PH) % PH;
    const pn = h2(pcx, pcy, ':sp');
    const body = ((pn % 7) - 3) * 0.022;                              // per-panel tone, wider spread than before
    px(X, Y, T, T, sh(body));

    /* THE PANEL'S OWN LIGHT — a slow diagonal grade, lit at the panel's north-west corner and falling
       toward the south-east, quantized to four steps so it stays in the pixel idiom. u runs 0..1 across
       the whole panel, not the tile, which is why it reads at panel scale instead of tiling. */
    const uSpan = PW * T + PH * T;
    for (let j = 0; j < T; j += 2) for (let i = 0; i < T; i += 2) {
      const u = ((lx * T + i) + (ly * T + j)) / uSpan;                // 0 at the NW corner, 1 at the SE
      const step = Math.round((0.5 - u) * 3) / 3;                     // -1, -1/3, +1/3, +1 · four hard steps
      if (step) px(X + i, Y + j, 2, 2, sh(body + step * 0.028));
    }

    /* BRUSHED GRAIN — hairline PAIRS with the panel's own phase, so neighbouring panels do not comb in
       lockstep. Lighter line over darker: that pairing is what reads as a rolled finish. */
    const ph = pn % 3;
    for (let i = ph; i < T; i += 3) {
      px(X, Y + i, T, 1, sh(body - 0.030));
      if (i + 1 < T) px(X, Y + i + 1, T, 1, sh(body + 0.038));
    }

    /* THE PANEL RECESS — a shadow line just inside the panel's own outer edges (not the joint), which is
       what makes a plate look SET IN rather than laid on. */
    if (lx === 0) px(X + 3, Y, 1, T, sh(body - 0.13));
    if (lx === PW - 1) px(X + T - 4, Y, 1, T, sh(body - 0.13));
    if (ly === 0) px(X, Y + 3, T, 1, sh(body - 0.13));
    if (ly === PH - 1) px(X, Y + T - 4, T, 1, sh(body - 0.13));

    /* THE JOINT — a two-step bevel ladder per side. North/west: dark channel then a LIT lip. South/east:
       a shaded lip so the neighbouring panel's channel has something to sit against. */
    if (lx === 0) { px(X, Y, 2, T, sh(-0.50 * sk)); px(X + 2, Y, 1, T, sh(body + 0.20 * sk)); }
    if (ly === 0) { px(X, Y, T, 2, sh(-0.50 * sk)); px(X, Y + 2, T, 1, sh(body + 0.20 * sk)); }
    if (lx === PW - 1) px(X + T - 1, Y, 1, T, sh(body - 0.26 * sk));
    if (ly === PH - 1) px(X, Y + T - 1, T, 1, sh(body - 0.26 * sk));

    /* BOLTS — countersunk well, domed head lit north-west, cast shadow south-east, pin. Four per panel. */
    const bolt = (bx, by) => {
      px(bx - 1, by - 1, 5, 5, sh(body - 0.30));                      // the countersunk well
      px(bx, by, 3, 3, sh(body + 0.12));                              // the head
      px(bx, by, 2, 1, sh(body + 0.34)); px(bx, by, 1, 2, sh(body + 0.34));   // its lit north-west
      px(bx + 2, by + 1, 1, 2, sh(body - 0.34)); px(bx + 1, by + 2, 2, 1, sh(body - 0.34));   // shaded south-east
      px(bx + 1, by + 1, 1, 1, sh(body - 0.16));                      // the pin
    };
    if (ly === 0 && lx === 0) bolt(X + 5, Y + 5);
    if (ly === 0 && lx === PW - 1) bolt(X + T - 7, Y + 5);
    if (ly === PH - 1 && lx === 0) bolt(X + 5, Y + T - 7);
    if (ly === PH - 1 && lx === PW - 1) bolt(X + T - 7, Y + T - 7);

    /* CHARACTER — at most one per panel, so the deck has incident without turning to noise. */
    const k = pn % 9;
    if (k === 0 && ly === 0) {                                        // weld bead along this panel's north joint
      for (let i = (pn % 2); i < T; i += 4) { px(X + i, Y + 2, 3, 1, sh(body + 0.16)); px(X + i + 1, Y + 3, 2, 1, sh(body - 0.20)); }
    } else if (k === 3 && lx === 1 && ly === 1) {                     // inspection plate with two fixings
      px(X + 1, Y + 1, T - 2, T - 3, sh(body - 0.16));
      px(X + 1, Y + 1, T - 2, 1, sh(body + 0.18)); px(X + 1, Y + 1, 1, T - 3, sh(body + 0.18));
      px(X + T - 2, Y + 2, 1, T - 4, sh(body - 0.30)); px(X + 2, Y + T - 3, T - 3, 1, sh(body - 0.30));
      px(X + 3, Y + 4, 1, 1, sh(body + 0.30)); px(X + T - 5, Y + T - 6, 1, 1, sh(body + 0.30));
    } else if (k === 6 && lx === 2 && ly === 1) {                     // a scuff worn through to bright metal
      px(X + 2, Y + 5, 6, 1, sh(body + 0.20)); px(X + 4, Y + 6, 5, 1, sh(body + 0.14)); px(X + 3, Y + 7, 3, 1, sh(body + 0.10));
    }
  }

  /* ---------- THE CORRIDOR DECK CANDIDATES (2026-07-28) ----------
     Andrew, after the hallway deck was moved onto the room material: "it doesnt really look good in
     my opinion, make a new tile set for the hallway to better match". A hallway sharing the rooms'
     deck exactly is correct about CONTINUITY and wrong about CHARACTER — spine's 4×3 panels are
     sized for a room's span, and in a 3-tile passage you only ever see a sliver of one.

     All three are AXIS-NEUTRAL on purpose. A corridor can run either way, `paintDeck` is not told
     which, and the REFIT palette samples the same function for its chip — a recipe that assumed
     "along the walk" would be wrong half the time in game and always wrong in the swatch. Direction
     is not the job of the deck here; it was tried as a full-length channel and deleted twice
     (SPINE's service trench, then the old corridor's gutters).
     Each one carries ONE idea, per the wall lane's finding that a second element competes with the
     first rather than supporting it. */

  /* RUNNER — spine's own vocabulary at a corridor's scale: bolted panels, brushed grain, four
     corner fixings, and the heavier transverse seam. The only change is PITCH, 4×3 → 2×2, because
     plate size follows span — a narrow passage is decked in narrower plates, which is true of real
     structures and is why this reads as the same station rather than a different one. The most
     conservative of the three: it matches by speaking the identical language. */
  function deckRunner(b, base, x, y, X, Y, z, n, fd) {
    const T = env.T;
    const px = (a, c, w, h, col) => { b.fillStyle = col; b.fillRect(a, c, w, h); };
    const sh = d => shade(base, d * fd);
    const sk = Math.max(0, DEPTH.deckSeam);
    const band = Math.floor(y / 2), off = (band % 2);
    const pcx = Math.floor((x - off) / 2);
    const lx = ((x - off) % 2 + 2) % 2, ly = ((y % 2) + 2) % 2;
    const pn = h2(pcx, band, ':rn');
    const body = ((pn % 5) - 2) * 0.03;
    px(X, Y, T, T, sh(body));
    for (let i = 1; i < T; i += 3) px(X, Y + i, T, 1, sh(body + ((i & 1) ? 0.024 : -0.018)));   // brushed grain
    if (lx === 0) px(X + 2, Y, 1, T, sh(body - 0.16));                                          // panel recess
    if (lx === 1) px(X + T - 3, Y, 1, T, sh(body - 0.16));
    if (ly === 0) px(X, Y + 2, T, 1, sh(body - 0.16));
    if (ly === 1) px(X, Y + T - 3, T, 1, sh(body - 0.16));
    if (lx === 0) { px(X, Y, 1, T, sh(-0.45 * sk)); px(X + 1, Y, 1, T, sh(body + 0.12 * sk)); }  // plate joint
    if (ly === 0) { px(X, Y, T, 1, sh(-0.45 * sk)); px(X, Y + 1, T, 1, sh(body + 0.12 * sk)); }
    const bolt = (bx, by) => { px(bx, by, 2, 2, sh(0.22)); px(bx, by, 1, 1, sh(0.40)); px(bx + 1, by + 1, 1, 1, sh(-0.35)); };
    if (ly === 0 && lx === 0) bolt(X + 3, Y + 3);
    if (ly === 0 && lx === 1) bolt(X + T - 5, Y + 3);
    if (ly === 1 && lx === 0) bolt(X + 3, Y + T - 5);
    if (ly === 1 && lx === 1) bolt(X + T - 5, Y + T - 5);
    if (((y % 6) + 6) % 6 === 0) { px(X, Y, T, 1, sh(-0.32)); px(X, Y + 1, T, 1, sh(0.09)); }    // transverse structural seam
  }

  /* TREADWAY — raised anti-slip DIAMOND plate, the surface real gangways and service passages are
     actually floored in. A lattice of small lozenges, each lit on its up-screen face and shaded
     below, so the deck reads as textured-for-grip rather than panelled. The one deck in the catalog
     whose marks are not axis-aligned, which is exactly what stops it reading as another grid: the
     diamonds sit on absolute bake-pixel coords (not tile-local), so the lattice crosses tile
     borders unbroken and a chunk bake lands identically to a monolithic one. */
  function deckTreadway(b, base, x, y, X, Y, z, n, fd) {
    const T = env.T;
    const px = (a, c, w, h, col) => { b.fillStyle = col; b.fillRect(a, c, w, h); };
    // every stud is clipped to THIS tile: the lattice is absolute, the painting is per-tile
    const pxc = (a, c, w, h, col) => {
      const a0 = Math.max(X, a), a1 = Math.min(X + T, a + w);
      const c0 = Math.max(Y, c), c1 = Math.min(Y + T, c + h);
      if (a1 <= a0 || c1 <= c0) return;
      b.fillStyle = col; b.fillRect(a0, c0, a1 - a0, c1 - c0);
    };
    const sh = d => shade(base, d * fd);
    const sk = Math.max(0, DEPTH.deckSeam);
    const pcx = Math.floor(x / 3), pcy = Math.floor(y / 2);
    const pn = h2(pcx, pcy, ':tw');
    const body = ((pn % 5) - 2) * 0.011;
    px(X, Y, T, T, sh(body));
    const lit = sh(body + 0.20), dim = sh(body - 0.20);
    /* THE MARK IS A BAR, NOT A DOT. Real chequer (durbar) plate is raised TEARDROPS laid in
       alternating diagonal pairs — the alternation is the whole reason it reads as a manufactured
       anti-slip surface instead of a field of studs. A round-ish lozenge on a lattice came out as a
       repeating glyph, which is the same failure mode as any mark that has a silhouette of its own:
       the eye reads the shape, not the surface. Each bar here is 3px long with a 1px rise across it,
       lit along the top and shaded along the bottom, and the lean flips on (row + col) parity. */
    const P = 5;
    const r0 = Math.floor(Y / P), r1 = Math.floor((Y + T - 1) / P);
    for (let r = r0; r <= r1; r++) {
      const cy = r * P, ox = (((r % 2) + 2) % 2) ? 2 : 0;
      const c0 = Math.floor((X - ox) / P), c1 = Math.floor((X + T - 1 - ox) / P);
      for (let c = c0; c <= c1; c++) {
        const cx = c * P + ox;
        if (((r + c) & 1) === 0) {          // leans up to the right
          pxc(cx, cy + 1, 2, 1, lit);  pxc(cx + 2, cy, 1, 1, lit);
          pxc(cx, cy + 2, 2, 1, dim);  pxc(cx + 2, cy + 1, 1, 1, dim);
        } else {                             // leans up to the left
          pxc(cx, cy, 1, 1, lit);      pxc(cx + 1, cy + 1, 2, 1, lit);
          pxc(cx, cy + 1, 1, 1, dim);  pxc(cx + 1, cy + 2, 2, 1, dim);
        }
      }
    }
    if (x % 3 === 0) px(X, Y, 1, T, sh(-0.24 * sk));                                             // plate joint
    if (y % 2 === 0) px(X, Y, T, 1, sh(-0.24 * sk));
    px(X, Y, T, T, 'rgba(0,0,0,' + (0.04 * fd).toFixed(3) + ')');                                // knock the stud contrast back a touch
    if (pn % 6 === 0) { px(X + 2, Y + 2, 2, 2, sh(0.14)); px(X + 3, Y + 3, 1, 1, sh(-0.20)); }    // occasional fixing
  }

  /* MESHWAY — a solid deck PERFORATED for drainage: a regular field of small dark holes, each with
     a catch-lit upper rim, punched through a plain plate. Its ancestor is GRATE, but where grate is
     an open catwalk that reads from its voids, this is a floor you could set a crate on — the holes
     are a detail on a surface, not the surface itself. The busiest of the three; kept honest by
     having no plate dressing at all beyond the joints, so the perforation is the only idea. */
  function deckMeshway(b, base, x, y, X, Y, z, n, fd) {
    const T = env.T;
    const px = (a, c, w, h, col) => { b.fillStyle = col; b.fillRect(a, c, w, h); };
    const pxc = (a, c, w, h, col) => {
      const a0 = Math.max(X, a), a1 = Math.min(X + T, a + w);
      const c0 = Math.max(Y, c), c1 = Math.min(Y + T, c + h);
      if (a1 <= a0 || c1 <= c0) return;
      b.fillStyle = col; b.fillRect(a0, c0, a1 - a0, c1 - c0);
    };
    const sh = d => shade(base, d * fd);
    const sk = Math.max(0, DEPTH.deckSeam);
    const pcx = Math.floor(x / 3), pcy = Math.floor(y / 3);
    const pn = h2(pcx, pcy, ':mw');
    const body = ((pn % 5) - 2) * 0.012;
    px(X, Y, T, T, sh(body));
    px(X, Y + 1, T, 1, sh(body + 0.05));                                                          // faint rolled grain
    const hole = sh(body - 0.44), rim = sh(body + 0.16);
    const P = 4;                                                                                  // perforation lattice, absolute coords
    const r0 = Math.floor(Y / P), r1 = Math.floor((Y + T - 1) / P);
    const c0 = Math.floor(X / P), c1 = Math.floor((X + T - 1) / P);
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const hx = c * P + 1, hy = r * P + 1;
      pxc(hx, hy - 1, 2, 1, rim);                                                                 // catch-lit upper rim
      pxc(hx, hy, 2, 2, hole);
    }
    if (x % 3 === 0) { px(X, Y, 1, T, sh(-0.28 * sk)); px(X + 1, Y, 1, T, sh(body + 0.06 * sk)); }
    if (y % 3 === 0) { px(X, Y, T, 1, sh(-0.28 * sk)); px(X, Y + 1, T, 1, sh(body + 0.06 * sk)); }
  }


  /* ============ NEW DECKS (2026-09-03) — four surfaces the station did not have ============
     Each carries ONE idea (the wall lane's law: a second element competes with the first rather than
     supporting it), each is axis-neutral (a corridor can run either way and the REFIT swatch samples
     the same painter), and each is keyed on WORLD tile coords so it survives a chunk boundary and a
     room join without re-rolling. */

  /* DIAMOND — rolled tread plate, the raised-lozenge sheet of every workshop and cargo lift. The read
     is the LOZENGE: two short diagonal bars per cell in alternating directions, each with a lit crest
     and the shadow it casts. No plate seams at all — this is stock sheet, and a joint drawn on top of
     the pattern is exactly what turns it into noise. */
  function deckDiamond(b, base, x, y, X, Y, z, n, fd) {
    const T = env.T;
    const px = (a, c, w, h, col) => { b.fillStyle = col; b.fillRect(a, c, w, h); };
    const sh = d => shade(base, d * fd);
    px(X, Y, T, T, sh(((h2(Math.floor(x / 3), Math.floor(y / 3), ':dm') % 5) - 2) * 0.012));
    for (let cy = 0; cy < T; cy += 6) for (let cx = 0; cx < T; cx += 6) {
      const gx = X + cx, gy = Y + cy;
      const up = ((((x * T + cx) / 6) | 0) + (((y * T + cy) / 6) | 0)) % 2 === 0;   // alternating lozenge direction
      for (let i = 0; i < 4; i++) {
        const ox = gx + 1 + i, oy = up ? gy + 4 - i : gy + 1 + i;
        px(ox, oy, 1, 2, sh(0.16));          // the raised bar
        px(ox, oy - 1, 1, 1, sh(0.30));      // its lit crest
        px(ox, oy + 2, 1, 1, sh(-0.34));     // the shadow it casts
      }
    }
  }

  /* RESIN — a poured, seamless floor with inlaid metal strips. The opposite of every other deck here:
     no tiles, no bolts, no lattice. The read comes from the pour itself (soft mottling) plus two
     bright strips inlaid every 4 tiles, which is what a lab or a clean passage actually looks like. */
  function deckResin(b, base, x, y, X, Y, z, n, fd) {
    const T = env.T;
    const px = (a, c, w, h, col) => { b.fillStyle = col; b.fillRect(a, c, w, h); };
    const sh = d => shade(base, d * fd);
    px(X, Y, T, T, sh(0.04));
    for (let j = 0; j < T; j += 2) for (let i = 0; i < T; i += 2) {           // the pour's soft mottle
      const v = (hp(X + i, Y + j, 0x5e51) & 255) / 255;
      if (v > 0.72) px(X + i, Y + j, 2, 2, sh(0.075));
      else if (v < 0.22) px(X + i, Y + j, 2, 2, sh(-0.055));
    }
    const strip = (sx, sy, w, h) => { px(sx, sy, w, h, sh(0.34)); px(sx, sy, w, 1, sh(0.5)); px(sx, sy + h - 1, w, 1, sh(-0.2)); };
    if (((x % 4) + 4) % 4 === 0) { px(X, Y, 1, T, sh(-0.22)); strip(X + 1, Y, 2, T); }   // inlaid strip, north-south
    if (((y % 4) + 4) % 4 === 0) { px(X, Y, T, 1, sh(-0.22)); strip(X, Y + 1, T, 2); }   // and east-west
  }

  /* CERAMIC — big gloss tiles with a PALE grout and a specular catch. Where TILE is a 2x2 utility
     surface, this is a 3x3 architectural one, and its joint is the only one in the catalog that runs
     LIGHTER than its body — which is what reads as a finished room rather than a machine deck. */
  function deckCeramic(b, base, x, y, X, Y, z, n, fd) {
    const T = env.T;
    const px = (a, c, w, h, col) => { b.fillStyle = col; b.fillRect(a, c, w, h); };
    const sh = d => shade(base, d * fd);
    const P = 3, cx0 = Math.floor(x / P), cy0 = Math.floor(y / P);
    const lx = ((x % P) + P) % P, ly = ((y % P) + P) % P;
    const tn = h2(cx0, cy0, ':cr');
    const body = ((tn % 7) - 3) * 0.016 + ((cx0 + cy0) % 2 ? 0.022 : -0.018);   // a quiet checker between tiles
    px(X, Y, T, T, sh(body));
    const sk = Math.max(0, DEPTH.deckSeam);
    if (lx === 0) { px(X, Y, 2, T, sh(0.20 * sk)); px(X + 2, Y, 1, T, sh(body - 0.16 * sk)); }   // pale grout + the tile's shaded edge
    if (ly === 0) { px(X, Y, T, 2, sh(0.20 * sk)); px(X, Y + 2, T, 1, sh(body - 0.16 * sk)); }
    if (lx === 0 && ly === 0) { px(X + 3, Y + 3, 5, 1, sh(body + 0.26)); px(X + 3, Y + 4, 3, 1, sh(body + 0.14)); }   // the gloss catch, north-west
    if (tn % 11 === 3) px(X + 4 + (tn % 4), Y + 7, 3, 1, sh(body - 0.14));      // a hairline crack in one tile in eleven
  }

  /* CARGO — the heaviest deck in the catalog: 3x2 structural slabs, a deep channel between them, a
     lifting eye at each slab corner and a painted load line down every third slab. Sized for a hold,
     and the one deck that still reads from across the station. */
  function deckCargo(b, base, x, y, X, Y, z, n, fd) {
    const T = env.T;
    const px = (a, c, w, h, col) => { b.fillStyle = col; b.fillRect(a, c, w, h); };
    const sh = d => shade(base, d * fd);
    const PW = 3, PH = 2;
    const cx0 = Math.floor(x / PW), cy0 = Math.floor(y / PH);
    const lx = ((x % PW) + PW) % PW, ly = ((y % PH) + PH) % PH;
    const pn = h2(cx0, cy0, ':cg');
    const body = ((pn % 5) - 2) * 0.026;
    const sk = Math.max(0.4, DEPTH.deckSeam);
    px(X, Y, T, T, sh(body));
    for (let j = 2; j < T; j += 4) px(X, Y + j, T, 1, sh(body - 0.05));         // rolled grain across the slab
    if (lx === 0) { px(X, Y, 3, T, sh(-0.62 * sk)); px(X + 3, Y, 1, T, sh(body + 0.22 * sk)); }   // deep channel + lit lip
    if (ly === 0) { px(X, Y, T, 3, sh(-0.62 * sk)); px(X, Y + 3, T, 1, sh(body + 0.22 * sk)); }
    if (lx === PW - 1) px(X + T - 1, Y, 1, T, sh(body - 0.3 * sk));
    if (ly === PH - 1) px(X, Y + T - 1, T, 1, sh(body - 0.3 * sk));
    if (lx === 0 && ly === 0) {                                                 // lifting eye at the slab corner
      px(X + 5, Y + 5, 5, 5, sh(-0.34)); px(X + 6, Y + 6, 3, 3, sh(-0.62));
      px(X + 5, Y + 5, 5, 1, sh(0.22)); px(X + 5, Y + 5, 1, 5, sh(0.22));
    }
    if (pn % 3 === 0 && ly === 0 && lx === 1) {                                 // painted load line
      px(X, Y + 6, T, 2, 'rgba(214,178,52,0.5)'); px(X, Y + 6, T, 1, 'rgba(232,206,120,0.45)');
    }
  }

  // Large matte plates: most pixels belong to the quiet top surface. Recesses and
  // captive fixings stay on the plate perimeter, readable at the normal station zoom.
  // Every mark is tile-local and world-keyed, including negative world coordinates.
  function deckAlloy(b, base, x, y, X, Y, z, n, fd) {
    const T = env.T;
    const px = (a, c, w, h, d) => { b.fillStyle = shade(base, d * fd); b.fillRect(a, c, w, h); };
    const lx = ((x % 4) + 4) % 4, ly = ((y % 3) + 3) % 3;
    const panel = hp(Math.floor(x / 4), Math.floor(y / 3), 8201);
    const body = 0.075 + ((panel % 3) - 1) * 0.006;
    px(X, Y, T, T, body);
    // A shallow stepped fall across the broad face, not repeated brushed-metal stripes.
    px(X, Y, T, T, body + (1 - ly) * 0.009);
    const seam = Math.max(0, DEPTH.deckSeam);
    if (lx === 0) { px(X, Y, 1, T, -0.15 * seam); px(X + 1, Y, 1, T, body + 0.05 * seam); }
    if (ly === 0) { px(X, Y, T, 1, -0.15 * seam); px(X, Y + 1, T, 1, body + 0.05 * seam); }
    if (lx === 3) px(X + T - 1, Y, 1, T, body - 0.035 * seam);
    if (ly === 2) px(X, Y + T - 1, T, 1, body - 0.035 * seam);
    if (lx === 0 && ly === 0 && panel % 2 === 0) {
      px(X + 4, Y + 4, 3, 2, body - 0.15); px(X + 4, Y + 4, 2, 1, body + 0.055);
    }
    if (lx === 3 && ly === 2 && panel % 3 === 0) {
      px(X + 4, Y + 7, 5, 1, body - 0.06); px(X + 8, Y + 5, 1, 2, body - 0.06);
    }
  }

  function paintDeckRecipe(b, mat, base, x, y, X, Y, z, n, fd) {
    if (mat === 'alloy') return deckAlloy(b, base, x, y, X, Y, z, n, fd);
    if (mat === 'runner') return deckRunner(b, base, x, y, X, Y, z, n, fd);
    if (mat === 'treadway') return deckTreadway(b, base, x, y, X, Y, z, n, fd);
    if (mat === 'meshway') return deckMeshway(b, base, x, y, X, Y, z, n, fd);
    if (mat === 'spine') return deckSpine(b, base, x, y, X, Y, z, n, fd);
    if (mat === 'grate') return deckGrate(b, base, x, y, X, Y, z, n, fd);
    if (mat === 'hex') return deckHex(b, base, x, y, X, Y, z, n, fd);
    if (mat === 'plank') return deckPlank(b, base, x, y, X, Y, z, n, fd);
    if (mat === 'turf') return deckTurf(b, base, x, y, X, Y, z, n, fd);
    if (mat === 'diamond') return deckDiamond(b, base, x, y, X, Y, z, n, fd);
    if (mat === 'resin') return deckResin(b, base, x, y, X, Y, z, n, fd);
    if (mat === 'ceramic') return deckCeramic(b, base, x, y, X, Y, z, n, fd);
    if (mat === 'cargo') return deckCargo(b, base, x, y, X, Y, z, n, fd);
    return deckSlab(b, mat, base, x, y, X, Y, z, n, fd);
  }

  // Finish belongs to the material, not to the room. Keep it inside the tile and
  // anchored to world coordinates so refit swatches and chunked decks agree.
  function paintDeck(b, mat, base, x, y, X, Y, z, n, fd, model = env.G) {
    const { T } = env;
    if (nextSurfaces() || (typeof WorldSurface !== 'undefined' && ['basalt', 'parquet', 'rubber', 'slotted', 'terrazzo', 'octile', 'flightdeck', 'lunar', 'maggrid', 'habitat', 'checker'].includes(mat))) {
      const origin = model && model.origin || { tx: 0, ty: 0 };
      WorldSurface.paintFloorTile(b, mat, base, X, Y, T, x + origin.tx, y + origin.ty, { detail: fd });
      return;
    }
    paintDeckRecipe(b, mat, base, x, y, X, Y, z, n, fd);
    if (fd <= 0 || mat === 'alloy' || mat === 'turf' || mat === 'plank' || mat === 'grate' || mat === 'meshway' || mat === 'soft') return;
    const seed = hp(x, y, 317), yy = Y + 3 + seed % 5;
    // Sparse flush inspection hatches on engineered metal decks. One per 8x6
    // tile bay; furniture still owns the visual hierarchy. Local, world-keyed
    // pixels keep negative coordinates, refit swatches and chunks consistent.
    if (['spine','plate','panel','cargo'].includes(mat) && ((x%8)+8)%8===1 && ((y%6)+6)%6===1) {
      const sh=d=>shade(base,d*fd);
      b.fillStyle=sh(-0.30);b.fillRect(X+3,Y+3,7,6);
      b.fillStyle=sh(-0.07);b.fillRect(X+4,Y+4,5,4);
      b.fillStyle=sh(0.12);b.fillRect(X+4,Y+8,5,1);
      b.fillStyle=sh(-0.40);b.fillRect(X+7,Y+5,1,2);
      b.fillStyle=sh(0.18);b.fillRect(X+6,Y+5,1,1);
      return;
    }
    if (mat === 'ceramic' || mat === 'resin' || mat === 'tile') {
      // Broad, quiet glaze instead of scratches on hygienic surfaces.
      if (seed % 7 === 0) {
        b.fillStyle = 'rgba(186,212,231,' + (0.035 * fd).toFixed(4) + ')';
        b.fillRect(X + 2, yy, 7, 2);
      }
    } else if (seed % 4 === 0) {
      // Paired machining stroke: a recessed line and the lip that catches light.
      b.fillStyle = 'rgba(4,9,16,' + (0.12 * fd).toFixed(4) + ')';
      b.fillRect(X + 3, yy, 5, 1);
      b.fillStyle = 'rgba(170,192,211,' + (0.045 * fd).toFixed(4) + ')';
      b.fillRect(X + 3, yy - 1, 3, 1);
    }
  }

  /* THE ONE DECK PAINTER — every walkable tile in the station, room or corridor, comes through
     here (2026-07-28). It used to be rooms only, and `bakeCorridorFloor` was a wholly separate,
     PRE-V2 painter that hand-rolled a slab-tread look and never called `matOf`/`paintDeck` at all.
     So a corridor's declared material was DEAD ART: `ROOM_KINDS.corridor.mat` is 'spine', set to
     match `hab` precisely so "a corridor doesn't read as a different floor through the doorway"
     (worldmodel.js), and the bake threw it away — spine, plate, grate, turf and plank all baked
     byte-identical corridor pixels. That is the whole of Andrew's "the hallway floor seems very
     outdated": it was not a dated recipe, it was NO recipe, frozen before the material axis existed.
     A user could even paint a hallway from REFIT and watch nothing happen, which is the truthful-
     telemetry law failing in the art layer.
     LAW: one surface class, one painter. A second painter for "the same thing but narrower" does
     not stay in sync — it silently stops receiving every improvement the first one gets. */
  /* smooth value noise in [-0.5, 0.5] on a 4-tile lattice, keyed on world tile coords (see bakeDeck) */
  const LF_PITCH = 4;
  const lfv = (cx, cy) => (hp(cx, cy, 0x1f1f) & 0xffff) / 65535;
  function lowFreq(x, y) {
    const cx = Math.floor(x / LF_PITCH), cy = Math.floor(y / LF_PITCH);
    let tx = (x - cx * LF_PITCH) / LF_PITCH, ty = (y - cy * LF_PITCH) / LF_PITCH;
    tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
    const a = lfv(cx, cy), b2 = lfv(cx + 1, cy), c = lfv(cx, cy + 1), d = lfv(cx + 1, cy + 1);
    return (a + (b2 - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty - 0.5;
  }
  function bakeDeck(b, r, tiles = r, closeUp = null) {
    const model = closeUp || env.G;
    const { T } = env;
    const px = (x, y, w, h, c) => { b.fillStyle = c; b.fillRect(x, y, w, h); };
    const fd = Math.max(0, DEPTH.floorDetail);
    const mat = matOf(r.z, model);
    const zg = model.zoneGrid, idx = model.idx, COLS = model.COLS, ROWS = model.ROWS;
    const zAt = (x, y) => (x < 0 || y < 0 || x >= COLS || y >= ROWS) ? null : zg[idx(x, y)];
    const doorTo = (x, y, nx, ny) => { const nz = zAt(nx, ny); return nz != null && nz !== r.z && (model.canStep(x, y, nx, ny) || model.canStep(nx, ny, x, y)); };
    const wallTo = (x, y, nx, ny) => zAt(nx, ny) !== r.z && !doorTo(x, y, nx, ny);
    // Local repairs retain the room's material and wear geometry while painting
    // only their intersecting tiles, rather than rebuilding the entire room.
    const x1 = Math.max(r.x1, tiles.x1), x2 = Math.min(r.x2, tiles.x2);
    const y1 = Math.max(r.y1, tiles.y1), y2 = Math.min(r.y2, tiles.y2);
    for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) {
      /* LOW-FREQUENCY TONE — a painted floor is never one flat swatch. Smooth value noise on a 4-tile
         lattice (bilinear, smoothstepped) drifts the base tone ±5% across the room, so plates a few
         tiles apart sit at slightly different values and the deck reads as a SURFACE with light and
         history on it rather than a fill. World-tile keyed like every other mark (chunk parity), never
         zone keyed (a re-roll at a room join would draw the seam the deck painters were fixed to hide).
         Rides floorDetail, so 0 is still the flat unadorned deck. */
      const base = nextSurfaces() ? model.baseColorOf(r.z, x, y) : shade(model.baseColorOf(r.z, x, y), lowFreq(x, y) * 0.05 * fd);
      const X = x * T, Y = y * T, n = h2(x, y, r.z);
      const sh = d => shade(base, d * fd);
      paintDeck(b, mat, base, x, y, X, Y, r.z, n, fd, model);
      if (mat === 'alloy') {
        // A darker painted inset is a recessed finish within the same walkable deck.
        // Edge pixels follow real paint boundaries, never a room-id or camera overlay.
        const raw = model.baseColorOf(r.z, x, y);
        const luma = hex => { const c = parseInt(hex.slice(1), 16); return ((c >> 16) & 255) * .299 + ((c >> 8) & 255) * .587 + (c & 255) * .114; };
        const inset = (nx, ny) => zAt(nx, ny) === r.z && luma(model.baseColorOf(r.z, nx, ny)) > luma(raw) + 5;
        if (inset(x, y - 1)) px(X, Y, T, 2, sh(-0.22));
        if (inset(x - 1, y)) px(X, Y, 2, T, sh(-0.22));
        if (inset(x, y + 1)) { px(X, Y + T - 2, T, 1, sh(-0.2)); px(X, Y + T - 1, T, 1, sh(0.16)); }
        if (inset(x + 1, y)) { px(X + T - 2, Y, 1, T, sh(-0.2)); px(X + T - 1, Y, 1, T, sh(0.16)); }
      }
      // FLOOR WEAR — a lived-in deck: hash-keyed scuffs, drag marks, worn-pale patches and
      // grime films over the plates above. Same idiom (opaque-ish 1px marks, deterministic on
      // the tile hash); DEPTH.floorWear scales alpha, 0 = the pristine pre-wear floor exactly.
      // Wear follows the central circulation lane; storage edges stay quieter.
      // Geometry-derived dressing, not a claim about recorded foot traffic.
      const lane = Math.abs(x - (r.x1 + r.x2) / 2) <= 1.5;
      const wear = nextSurfaces() ? 0 : Math.max(0, DEPTH.floorWear) * (lane ? 1 : 0.35) * (mat === 'alloy' ? 0.18 : 1);
      if (wear > 0.001 && !MAT_NO_WEAR[mat]) {
        const wa = a => (a * wear).toFixed(3);
        if (n % 9 === 1) px(X + (n % 6), Y + 3 + (n % 8), 4 + (n % 3), 1, 'rgba(0,0,0,' + wa(0.18) + ')');          // boot scuff streak
        else if (n % 11 === 6) px(X + 3 + (n % 8), Y + (n % 5), 1, 3 + (n % 3), 'rgba(0,0,0,' + wa(0.15) + ')');    // vertical scrape
        else if (n % 17 === 8) {                                                                                     // parallel drag marks (something heavy moved)
          px(X + 2, Y + 5 + (n % 4), 6 + (n % 4), 1, 'rgba(0,0,0,' + wa(0.14) + ')');
          px(X + 2, Y + 7 + (n % 4), 6 + (n % 4), 1, 'rgba(0,0,0,' + wa(0.14) + ')');
        } else if (n % 27 === 4) px(X + 2, Y + 2, T - 4, T - 4, 'rgba(255,244,220,' + wa(0.05) + ')');               // worn-pale patch (foot polish)
        if (n % 13 === 9) px(X, Y, T, T, 'rgba(0,0,0,' + wa(0.06) + ')');                                            // grime film over the whole plate
      }
      // PERIMETER TRIM COURSE — the border course where floor meets wall reads as a distinct
      // laid material band, catch-lit on its room-facing edge; doors get pale guide ticks.
      // Painted LAST so it re-tones the whole tile over the plate work above.
      const wN = wallTo(x, y, x, y - 1), wS = wallTo(x, y, x, y + 1), wW = wallTo(x, y, x - 1, y), wE = wallTo(x, y, x + 1, y);
      if (wN || wS || wW || wE) {
        /* The catch-lit room-facing edge is drawn BEFORE the trim's darkening, and rides
           DEPTH.deckSeam. Two bugs here, both showing as a bright 1px column running the room's
           ENTIRE length one tile inside each side wall (Andrew 2026-07-24: "the line that divides
           the left and right side wall"):
             1. it was an OPAQUE fill derived from the raw `base`, so it punched straight through the
                trim's own 6% darkening AND through the plate work — the column reset to base tone
                and therefore read brighter than the deck no matter how small the delta got;
             2. at a flat 0.06 the delta was +20 luminance on top of that.
           Painting it first and letting the trim overlay darken it too keeps it a gentle LIFT
           relative to the border course it belongs to, instead of a hole punched through it. */
        const tk = 'rgba(255,246,224,' + (Math.max(0, DEPTH.deckSeam) * 0.05 * fd).toFixed(3) + ')';
        if (wN && !wS) px(X, Y + T - 1, T, 1, tk);
        if (wS && !wN) px(X, Y, T, 1, tk);
        if (wW && !wE) px(X + T - 1, Y, 1, T, tk);
        if (wE && !wW) px(X, Y, 1, T, tk);
        px(X, Y, T, T, 'rgba(6,7,10,' + (0.06 * fd).toFixed(3) + ')');
      }
      /* THRESHOLD GUIDE TICKS — pale marks in the floor where you step THROUGH a doorway. They
         read as a threshold only while the opening is one: on an open join (two rooms simply
         abutting) they ran the full length of the boundary and became a dashed border line, the
         same drift bakeThreshold had. Same test, same answer — a doorway is a hole in a wall. */
      if (closeUp) continue;  // the original bake owns the door sill and wall cuts
      const sillTo = (nx, ny, side) => doorTo(x, y, nx, ny) && !isOpenJoin(x, y, side) && !deckContinues(x, y, nx, ny);
      const dN = sillTo(x, y - 1, 'n'), dS = sillTo(x, y + 1, 's'), dW = sillTo(x - 1, y, 'w'), dE = sillTo(x + 1, y, 'e');
      if (dN || dS || dW || dE) {
        if (env.finishes?.residential(model,r.z)) continue;
        b.fillStyle = sh(0.13);
        for (let i = 2; i < T - 2; i += 5) {
          if (dN) b.fillRect(X + i, Y + 1, 2, 1);
          if (dS) b.fillRect(X + i, Y + T - 2, 2, 1);
          if (dW) b.fillRect(X + 1, Y + i, 1, 2);
          if (dE) b.fillRect(X + T - 2, Y + i, 1, 2);
        }
      }
    }
  }

  /* A CORRIDOR IS THE STATION'S DECK PLUS EXACTLY ONE IDEA — the tracks the crew wears into it.
     Everything else the old corridor painter drew (a hard tread seam on every tile row, rib bands
     on a 7px pitch, staggered chevrons, and a full-length gutter hugging each long wall) was a
     second visual system competing with the deck material underneath it, and every one of those
     marks ran the corridor's WHOLE length. That is the mark the SPINE deck's service channel was
     deleted for: a full-run trench reads as a system in a close-up and as an arbitrary bar in the
     space itself. The wall lane taught the same thing from the other side — of three candidates
     for a 23px wall face, the EMPTY bay beat both busy ones, because a second element between the
     columns competes with them instead of supporting them.
     So the traffic lanes stay and the rest goes. They earn it by being the one mark that is TRUE
     of a corridor and not of a room: a hallway is a thing people walk down, and foot-polish down
     the middle is that fact rendered. They also ride DEPTH.floorWear, so they are wear, not
     decoration, and they vanish with the rest of the wear at 0. */
  function bakeCorridorFloor(b, r, tiles = r) {
    const T = env.T;
    bakeDeck(b, r, tiles);
    if (remastered()) return; // circulation wear already belongs to the authored deck
    const wear = Math.max(0, DEPTH.floorWear);
    if (wear <= 0.001) return;
    const vertical = (r.y2 - r.y1) > (r.x2 - r.x1);
    const x1 = r.x1 * T, y1 = r.y1 * T, rw = (r.x2 - r.x1 + 1) * T, rh = (r.y2 - r.y1 + 1) * T;
    const lane = 'rgba(255,244,220,' + (0.05 * wear).toFixed(3) + ')';
    const grime = 'rgba(0,0,0,' + (0.10 * wear).toFixed(3) + ')';
    if (vertical) {
      const cx = Math.round(x1 + rw / 2);
      b.fillStyle = lane; b.fillRect(cx - 4, y1 + 2, 2, rh - 4); b.fillRect(cx + 2, y1 + 2, 2, rh - 4);
      b.fillStyle = grime; b.fillRect(cx - 5, y1 + 2, 1, rh - 4); b.fillRect(cx + 4, y1 + 2, 1, rh - 4);
    } else {
      const cy = Math.round(y1 + rh / 2);
      b.fillStyle = lane; b.fillRect(x1 + 2, cy - 4, rw - 4, 2); b.fillRect(x1 + 2, cy + 2, rw - 4, 2);
      b.fillStyle = grime; b.fillRect(x1 + 2, cy - 5, rw - 4, 1); b.fillRect(x1 + 2, cy + 4, rw - 4, 1);
    }
  }

    return { MAT_BY_KIND, MAT_PITCH, MAT_NO_WEAR, matOf, plateGrade, deckBolt, paintDeckRecipe, paintDeck, lowFreq, bakeDeck, bakeCorridorFloor };
  }

  root.StationBakeParts = root.StationBakeParts || {};
  root.StationBakeParts.createDeck = createDeck;
  if (typeof module !== 'undefined' && module.exports) module.exports = createDeck;
})(typeof window !== 'undefined' ? window : globalThis);
