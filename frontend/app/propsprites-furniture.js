/* STARNET — propsprites-furniture.js : seating, beds, tables, diner set, rugs, and lounge furniture painters.
   Loaded before app/propsprites.js; registers its F.<prop> painters on globalThis.PropSpritesParts.furniture. */
'use strict';

(function (root) {
  function register(F, kit) {
    const {
      TILE, SURFACE_RISE, LINE, KEY, SKY, RAMP, MAT, ACC,
      EQUIPMENT, INSTRUMENT, ARMOR, CHASSIS, UPHOLSTERY,
      px, blink, flick, scr, sh, glow, machined, box, inset, bevel, seamH, rivets, wear, scanl, shade, dim,
      boltH, seamLit, seamLitV, grain, louvre, chip, shadow2, topFace, frontFace, leg, underAO, rr,
      deckPlate, deckSocket, keyEdge, rimEdge, panelFinish, captiveBolt, equipmentApron,
      bloom, spill, chamf, cable, knurl, dial, codeRow,
      remasterStyle, nativeIs, itWorkstationClock, mirrorTile, mirrorV
    } = kit;



    F.fishtank = (x, y, w, h, f) => {
      /* v6 LOUNGE AQUARIUM (2x1) — the angle, made sane.
         v4 was a pure FRONT ELEVATION: no top plane anywhere, the picture you get crouching in front
         of a tank. v5 over-corrected into an almost pure PLAN — ten rows of surface over a three-row
         sliver of glass — and Andrew's read was that it looked weird and made no sense. He is right:
         ⛔⛔⛔ A PLAN VIEW OF A TANK IS A PUDDLE. A glass box at this station's 3/4 camera shows BOTH
         of its faces, and the tank's whole subject lives in the TALLER one:
           · a FORESHORTENED SURFACE PLANE across the top — that is the 3/4, and it is exactly what v4
             had none of: you look DOWN onto the water and onto the hood;
           · the WATER COLUMN through the near glass beneath it — gravel on the floor, plants rooted in
             it, a castle standing on it, fish in SIDE view. That is the picture anyone recognises as
             an aquarium, and it is honest here because the near wall is glass.
         ⛔ THE TWO FACES ARE ONE BODY OF WATER. No steel rail between them; one authored blue ramp
            runs from the far edge of the surface down to the gravel, and the WATERLINE is the only
            marker — a real feature of a tank rather than a seam across the middle of the prop.
         ⛔ AUTHOR THE BLUES, never shade() a mid tone upward: shade() desaturates as it lightens, so
            the lit top of the tank comes out grey and reads as a tank missing its water.
         ⛔ THE HOOD IS ONE ROW. Stacked hardware over the glass reads as a half-empty tank.
         ⛔ GRAVEL BELONGS AT THE BOTTOM — in plan there is no bottom to put it at, which is another
            reason the column has to be the face that carries the content. */
      const EDGE = '#161d22';
      const r = RAMP.steel, ph = (f && f.x) || 0, cold = '#7ad9ff';
      const tt = y - 11;
      const SURF = tt + 2, SURFH = 4;            // the surface plane — the 3/4 half
      const WL = tt + 6;                         // the waterline, its near edge
      const COL = tt + 7, COLH = 8;              // the column through the near glass
      const BED = tt + 12;                       // gravel, 3 rows, on the floor of the tank
      const BOT = tt + 15;                       // the tank's base frame
      const mixc = (c1, c2, t) => {
        t = Math.min(1, Math.max(0, t));
        let o = '#';
        for (let i = 0; i < 3; i++) o += Math.round(c1[i] + (c2[i] - c1[i]) * t).toString(16).padStart(2, '0');
        return o;
      };
      const WFAR = [0x74, 0xd8, 0xea], WNEAR = [0x3a, 0xa4, 0xc2], WDEEP = [0x0e, 0x2e, 0x42];
      const WHT = [0xff, 0xff, 0xff];

      shadow2(x + 2, y + h - 1, w - 4);
      // freestanding cabinet stand — lounge tier, so stub feet on the deck, nothing bolted
      for (const lx of [x + 2, x + w - 5]) {
        px(lx, y + 10, 3, 2, EDGE); px(lx, y + 10, 1, 2, r.lit); px(lx + 1, y + 10, 1, 2, r.dk);
        rimEdge(lx + 2, y + 10, 1, 2, 0.16);
      }
      underAO(x + 5, y + 10, w - 10, 1);
      chamf(x + 1, y + 5, w - 2, 6, EDGE, 1);
      // ⛔ the stand stays UNDER the tank in value, or the prop reads as two stacked boxes
      px(x + 2, y + 5, w - 4, 2, shade(r.face, -0.26));        // cabinet TOP plane, proud of the tank
      px(x + 2, y + 5, 1, 2, shade(r.face, 0.04)); keyEdge(x + 2, y + 5, 1, 2, 0.14);
      px(x + w - 3, y + 5, 1, 2, r.ao);
      px(x + 2, y + 7, w - 4, 3, shade(r.face, -0.40));        // and its short front face
      px(x + 2, y + 7, w - 4, 1, shade(r.face, -0.24));
      px(x + 2, y + 7, 1, 3, shade(r.face, -0.30)); px(x + w - 3, y + 7, 1, 3, r.ao);
      rimEdge(x + w - 3, y + 7, 1, 3, 0.20);
      px(x + (w >> 1) - 1, y + 7, 1, 3, '#141a1e');              // cabinet door seam
      px(x + (w >> 1) + 1, y + 8, 2, 1, shade(r.face, 0.26));  // door pull
      px(x + 2, y + 9, w - 4, 1, r.ao);

      chamf(x - 1, tt - 1, w + 2, 18, EDGE, 1);                  // THE GLASS BOX

      /* ================= THE SURFACE PLANE — what the 3/4 camera adds ================= */
      for (let j = 0; j < SURFH; j++) px(x + 1, SURF + j, w - 2, 1, mixc(WFAR, WNEAR, j / SURFH));
      px(x + 1, SURF, 1, SURFH, mixc(WFAR, WHT, 0.20));          // WEST RAIL — this plane is HORIZONTAL
      // CAUSTICS: a per-column shimmer ON the surface, two beat frequencies so it never reads as a loop
      for (let i = 0; i < w - 2; i++) {
        const sc = Math.sin(kit.now / 620 + i * 0.55 + ph) + 0.7 * Math.sin(kit.now / 410 + i * 0.31);
        const d = Math.max(0, Math.round(sc));
        if (d) { kit.ctx.globalAlpha = 0.40; px(x + 1 + i, SURF, 1, d, '#c8f2fb'); kit.ctx.globalAlpha = 1; }
      }
      px(x + 1, WL, w - 2, 1, mixc(WFAR, WHT, 0.34));            // THE WATERLINE, wet and bright

      /* ================= THE COLUMN, through the near glass ================= */
      for (let j = 0; j < COLH; j++) px(x + 1, COL + j, w - 2, 1, mixc(WNEAR, WDEEP, j / (COLH - 1)));
      // the gravel bed, on the FLOOR of the tank, which is where gravel goes
      px(x + 1, BED, w - 2, 3, '#3a3327');
      px(x + 1, BED, w - 2, 1, '#4d4433');
      px(x + 4, BED, 5, 1, '#5b5039'); px(x + w - 10, BED + 1, 5, 1, '#2c2720');
      for (let i = 0; i < w - 5; i += 3)                         // its crest, broken so it is not a ruled line
        px(x + 2 + i, BED - 1, 2, 1, U.hash('grv' + i) % 2 ? '#3f3829' : '#332e23');
      // planting, rooted in the bed and swaying on the tube's clock
      for (let j = 0; j < 5; j++) {
        const hgt = 3 + (j % 3), gx0 = x + 3 + j * 2;
        for (let k = 0; k < hgt; k++) {
          const sw = Math.round(Math.sin(kit.now / 1100 + j * 0.7 + k * 0.5 + ph) * 1.2);
          px(gx0 + sw, BED - 1 - k, 1, 1, k === hgt - 1 ? '#4fa85f' : (j & 1 ? '#2c7c4a' : '#1d6038'));
        }
      }
      // the castle every crew aquarium is legally required to contain — standing on the bed, front on
      const cx0 = x + w - 9;
      px(cx0, BED - 4, 6, 4, '#5c6a76');
      px(cx0, BED - 4, 6, 1, '#8e9ea9'); px(cx0, BED - 4, 1, 4, '#74838f');
      px(cx0 + 1, BED - 6, 2, 2, '#697783'); px(cx0 + 1, BED - 6, 2, 1, '#9dadb8');    // west turret
      px(cx0 + 4, BED - 6, 2, 2, '#4f5c67'); px(cx0 + 4, BED - 6, 2, 1, '#7c8b96');    // east turret
      px(cx0 + 2, BED - 3, 2, 3, '#1d2a33'); px(cx0 + 2, BED - 3, 2, 1, '#2b3a45');    // the arched gate
      /* FISH, in SIDE view — which is what a fish looks like through glass, and the reason the column
         is the face that carries them. ⛔ Two coloured pixels is a pellet: the read is the taper plus
         a DORSAL fin, an eye, and a caudal that beats on its own fast clock. */
      for (const spec of [[0.0, 2600, '#ffd34a', 4, 1], [3.0, 3400, '#ff7c52', 3, 4], [1.4, 4200, '#e6eef2', 3, 2]]) {
        const t = ((kit.now / spec[1]) + spec[0] + ph) % 2, east = t < 1;
        const c = spec[2], L = spec[3], d = east ? 1 : -1;
        const nx = x + 3 + Math.round((east ? t : 2 - t) * (w - 9));
        const fy = COL + spec[4] + Math.round(1.2 * Math.sin(kit.now / 1900 + spec[0] + ph));
        const back = shade(c, 0.20), belly = shade(c, -0.42), fin = shade(c, -0.16);
        for (let i = 0; i <= L - 1; i++) {                       // body: a lit back over a shaded belly
          px(nx - d * i, fy, 1, 1, back);
          px(nx - d * i, fy + 1, 1, 1, belly);
        }
        px(nx - d * L, fy, 1, 2, fin);                           // the peduncle
        px(nx - d * (L + 1), fy - 1 + (((kit.now / 170 + spec[0]) % 2 < 1) ? 0 : 1), 1, 3, fin);   // caudal, beating
        px(nx - d, fy - 1, 1, 1, fin);                           // dorsal fin
        px(nx, fy, 1, 1, '#12181c');                             // the eye
      }
      // the bubbler off the castle, rising the whole column and popping at the surface
      for (let b = 0; b < 4; b++) {
        const bt = (kit.now / 190 + b * 2.9) % (COLH + 3);
        const by = BED - 4 - Math.floor(bt);
        if (by >= SURF) px(cx0 + 1 + (Math.floor(bt) & 1), by, 1, 1, '#bfeeff');
      }
      // GLASS: a west glint down the column, a cool east rim, and one specular wedge
      px(x + 1, COL, 1, COLH, mixc(WNEAR, WHT, 0.16));
      px(x + w - 2, COL, 1, COLH, mixc(WDEEP, [0, 0, 0], 0.25));
      rimEdge(x + w - 2, COL, 1, COLH, 0.18);
      for (let j = 0; j < 6; j++) {
        kit.ctx.globalAlpha = 0.15 - j * 0.021;
        px(x + 2 + j, COL + j, 5 - (j >> 1), 1, '#dff4ff');
        kit.ctx.globalAlpha = 1;
      }
      px(x + 1, BOT, w - 2, 1, shade(r.face, -0.34));          // the tank's base frame on the cabinet

      /* ================= HOOD: ONE row on the north rim, and the one cold tube ================= */
      chamf(x - 1, tt - 1, w + 2, 3, EDGE, 1);
      px(x, tt, w, 1, r.top);                                    // the hood, near edge-on from up here
      px(x + 1, tt, 1, 1, shade(r.face, 0.20));                // WEST RAIL
      px(x + w - 2, tt, 1, 1, r.dk); rimEdge(x + w - 2, tt, 1, 1, 0.20);
      px(x + 2, tt + 1, w - 4, 1, '#d6f2ff');                    // the tube, right on the tank's rim
      bloom(x + 2, tt + 1, w - 4, 1, cold, 0.16);                // ⛔ a fat bloom bleaches the water below
      spill(x + 3, y + 5, w - 6, cold, 0.09, 2);                 // light pooling out onto the cabinet top
      glow(x + 3, y + 10, w - 6, 2, cold, 0.07 + 0.03 * Math.sin(kit.now / 900 + ph));  // faint cold wash on the deck
    };

    F.pokertable = (x, y, w, h) => {
      /* ⛔ EDGES SOFTENED, NOTHING ELSE — shipped geometry, shading and colour untouched. The
         universal near-black contour becomes a dark tint so the prop stops reading as a sticker
         cut out and laid on the deck. Same EDGE the couch uses, so the lounge reads as one room. */
      const EDGE = '#161d22';
      // v5 POKER (4x2) — TOP-BIAS OBLIQUE. It stays the deliberate OPPOSITE of F.quarters_pooltable on the
      // four axes v4 locked (oval vs rectangle · one pedestal vs four legs · studded black leather vs
      // mahogany-and-diamonds · indigo under low ambient vs green under tungsten), but the art is rebuilt,
      // because v4 lost the read completely — in-game it scanned as a monitor on a mic stand. Four causes:
      //   1. The rail roll was EIGHT px deep on a 48px table, so felt — the one thing that says "card
      //      table" — survived only as a slot. The roll is now a 4px PERPENDICULAR offset off a true
      //      RACETRACK capsule (semicircular ends, straight sides), which is the plan shape of a real
      //      poker table, and felt owns the top surface again.
      //   2. The pedestal was drawn with shade(rail, +0.46). Lightening a NEAR-BLACK desaturates it
      //      toward grey, so the base rendered as brushed steel under a black oval. Dark materials need
      //      AUTHORED lit tones (LEA_MID/LEA_LIT below) — never a large positive shade().
      //   3. Five near-white board cards, two seat stacks, a five-colour chip tray and four pot stacks all
      //      landed inside the middle 20px and fused into one pale block. There are now exactly TWO bright
      //      clusters (board, pot); the seats are gone and everything else is held under the felt's value.
      //   4. There was no front face at all, so the oval floated. A short APRON now carries the table's
      //      edge thickness down to the pedestal, per the top-bias oblique law.
      // NEW: the betting line. A 1px cream racetrack ring printed on the felt is the cheapest unmistakable
      // "poker" signifier there is and it costs no brightness — and it lets the composition be honest, with
      // community cards INSIDE the line and the rail outside it, which is where they actually belong.
      // STATIC by law: nothing here has a mechanism (no dealer, no motor, no emitter), so v4's river-flip
      // clock, its blinking mid-toss chip and its pulsing "ambient" are gone — a lit room does not throb.
      // v6 felt values. v5's #1b2c55 bed was HALF the pool table's felt luminance, and the lightmap
      // multiplies props down ~35% — in-situ the bed went near-black inside a near-black rail and the
      // whole top read as a SCREEN (only the bone cards survived). Indigo stays the identity axis, but
      // it now sits at the pool green's value (#2f5d3a ≈ lum 76 → #2e4a8e ≈ lum 78): same room, same
      // lamps, both felts read as lit cloth.
      const LEA_DK = '#120d10', LEA = '#1e1519', LEA_MID = '#2b2025', LEA_LIT = '#3a2b31';
      const feltDk = '#1b2d5e', felt = '#2e4a8e', feltLit = '#3f5fae';
      const RH = 18, rtop = y - 4, R = (RH - 1) / 2;
      // Racetrack capsule: horizontal inset of the outline lying `o` px (perpendicular) inside the rail's
      // outer edge. Returns null on rows the shape does not reach, which is what lets the ring/band helper
      // below know it is on a flat cap row.
      // The +0.5 on the radius inside the root is not slop: with a true semicircular end the extreme row
      // sits exactly on the pole, so its inset jumps 9px in one row and the outline breaks into a black
      // staircase notch. Half a pixel of extra radius flattens the cap to a 6,4,2,1,1,0 ramp — the same
      // oval, drawn as pixel art rather than as sampled geometry.
      const cap = (o) => {
        const rr = R - o;
        return (j) => {
          const dy = j - R;
          if (Math.abs(dy) > rr) return null;
          return o + Math.round(rr - Math.sqrt(Math.max(0, (rr + 0.5) * (rr + 0.5) - dy * dy)));
        };
      };
      // paint the band between two capsule offsets: the west run, the mirrored east run, or — on a row the
      // inner capsule cannot reach — the full span, which is what closes the top and bottom of a ring.
      // A colour may be a function of the row, which is how the roll takes the key on its north crown and
      // stays in shadow on the south one under a single high light.
      const band = (o0, o1, cWest, cEast) => {
        const a = cap(o0), b = cap(o1);
        const cw = typeof cWest === 'function' ? cWest : () => cWest;
        const ce = cEast == null ? cw : (typeof cEast === 'function' ? cEast : () => cEast);
        for (let j = 0; j < RH; j++) {
          const i0 = a(j); if (i0 == null) continue;
          const i1 = b(j);
          if (i1 == null) { px(x + i0, rtop + j, w - i0 * 2, 1, cw(j)); continue; }
          const t = Math.max(1, i1 - i0);
          px(x + i0, rtop + j, t, 1, cw(j));
          px(x + w - i1, rtop + j, t, 1, ce(j));
        }
      };
      const north = (j) => j < R;                              // which half of the roll the light reaches
      // roll thinned 4 -> 3 in v6: with the outline + shadow ring the old roll cost ~6px of dark border
      // all round, and a bright plane inside a thick dark ring is the anatomy of a SCREEN IN A BEZEL.
      const outer = cap(0), inner = cap(3);
      const pcx = x + (w >> 1);
      shadow2(pcx - 15, y + h - 1, 30);
      // BASE — v6. v5's stack (narrow turned column + splayed cross foot) was the second half of the
      // monitor misread: a slim column under a wide dark oval is a MIC STAND, whatever sits on it.
      // "One pedestal, never four legs" is the locked axis against the pool table — so the pedestal is
      // now a broad upholstered DRUM nearly as wide as the bed, the base a real casino table stands on.
      // Drawn first so the apron and rail overhang it.
      chamf(pcx - 14, y + 17, 28, 7, EDGE, 2);                   // drum plinth
      chamf(pcx - 13, y + 18, 26, 5, LEA_MID, 2);
      px(pcx - 12, y + 18, 24, 1, LEA_LIT); keyEdge(pcx - 12, y + 18, 9, 1, 0.18);
      px(pcx - 13, y + 19, 1, 3, LEA); px(pcx + 12, y + 19, 1, 3, LEA_DK);
      rimEdge(pcx + 12, y + 19, 1, 3, 0.18);
      for (let i = 0; i < 4; i++) px(pcx - 9 + i * 6, y + 20, 1, 2, LEA_DK);   // upholstery fluting
      px(pcx - 12, y + 22, 24, 1, '#0a0d10');                    // toe kick, reads as weight on the deck
      underAO(pcx - 12, y + 16, 24, 2);
      // CURVED SKIRT — v6, replacing v5's narrow rectangular apron. The apron only ran under the bed's
      // middle 20px, so the oval's east/west lobes HOVERED over open floor — half the monitor misread.
      // The skirt is the capsule's own outline dropped 5px: the table's edge thickness follows the oval
      // the whole way round, exactly what topFace+frontFace does for a rectangle.
      for (let j = 0; j <= RH; j++) {
        const i = outer(Math.max(0, Math.min(RH - 1, j)));
        px(x + i - 1, rtop + j + 5, w - i * 2 + 2, 1, EDGE);
      }
      for (let j = (RH >> 1); j < RH; j++) {                     // only the south half shows under the rail
        const i = outer(j);
        px(x + i, rtop + j + 4, w - i * 2, 1, LEA_DK);
        px(x + i + 2, rtop + j + 4, 6, 1, LEA);                  // lit west quarter of the skirt
      }
      // PADDED OVAL RAIL — silhouette halo, base roll, then the roll modelled as three concentric bands:
      // outer wall, lit crown, inner slope falling to the felt.
      for (let j = -1; j <= RH; j++) {
        const i = outer(Math.max(0, Math.min(RH - 1, j)));
        px(x + i - 1, rtop + j, w - i * 2 + 2, 1, EDGE);
      }
      band(0, 3, LEA);                                           // the roll's body
      band(0, 1, (j) => north(j) ? LEA_MID : LEA_DK, LEA_DK);    // outer wall
      band(1, 2, (j) => north(j) ? LEA_LIT : LEA_MID,            // the crown of the padding — 1px, and the
                (j) => north(j) ? LEA_MID : LEA);                // south crown never takes the full key
      band(2, 3, LEA_DK);                                        // inner slope, dropping into the bed
      keyEdge(x + 12, rtop + 1, 14, 1, 0.16);                    // the key lands on the north-west crown
      for (let i = 0; i < 6; i++) {                              // brass upholstery studs — the leather's tell
        px(x + 11 + i * 5, rtop + 1, 1, 1, '#6e5830');
        px(x + 11 + i * 5, rtop + RH - 2, 1, 1, '#3f331d');
      }
      // FELT BED — an inner capsule, ringed by the rail's shadow and lit from the north-west
      for (let j = 0; j < RH; j++) {
        const i = inner(j); if (i == null) continue;
        px(x + i - 1, rtop + j, w - i * 2 + 2, 1, feltDk);       // rail shadow ringing the bed
        px(x + i, rtop + j, w - i * 2, 1, felt);
        const lw = Math.round((w - i * 2) * (0.86 - (j - 4) / 6));  // NW nap, falling off to the south-east
        if (lw > 0) {
          px(x + i, rtop + j, lw, 1, feltLit);
          // dither the nap's trailing edge: a hard diagonal boundary on 10 rows of cloth reads as GLARE
          // on glass; two checker px per row break it into brushed nap
          if (lw + 1 < w - i * 2) px(x + i + lw + (j & 1), rtop + j, 1, 1, feltLit);
          if (lw > 2) px(x + i + lw - 2 + ((j + 1) & 1), rtop + j, 1, 1, felt);
        }
        if (j >= 11) px(x + i, rtop + j, w - i * 2, 1, shade(felt, -0.20));   // bed darkens into the near rail
      }
      // NO betting line. It was tried and cut: the felt is ten rows deep, so an inner ring degenerates into
      // two long horizontal bars across the bed that out-shout the cards — and the racetrack read is already
      // carried, completely, by the rail's own silhouette.
      // THE BOARD — five community cards, inside the betting line where they belong. Two rules earn the
      // read at 48px. (1) Cards are BONE, never white — v4's #f0ece0 blew the felt out of the composition.
      // (2) NO per-card outline: at a 4px pitch the LINE boxes butt together into one continuous black
      // strip and the board turns into a filmstrip. The dark felt is already the separator; each card gets
      // only its own drop shadow, and the gap between them stays felt.
      const cy = y + 2;
      for (let i = 0; i < 5; i++) {
        const cxp = x + 14 + i * 4;
        px(cxp, cy + 1, 3, 4, feltDk);                           // the card's shadow, cast south-east
        px(cxp, cy, 2, 4, '#9c9583');
        px(cxp, cy, 2, 1, '#b2ab98');
        // one pip each, alternating suit colour and riding a different row per card — five identical faces
        // in a row read as piano keys, and the variation costs nothing
        px(cxp, cy + 1 + (i % 3 ? 1 : 0), 1, 1, i % 2 ? '#8e3040' : '#1a1e22');
      }
      // THE POT — three chip stacks east of the board: the second bright cluster, and the only warm one
      for (let s = 0; s < 3; s++) {
        const pxx = x + 35 + s * 3, hgt = [3, 4, 2][s], base = y + 6;
        const c = s === 1 ? '#8e4433' : '#a08a4e';
        px(pxx, base - hgt + 1, 3, hgt, feltDk);
        px(pxx, base - hgt, 2, hgt, shade(c, -0.16));
        px(pxx, base - hgt, 2, 1, shade(c, 0.26));
        px(pxx, base - 1, 2, 1, shade(c, -0.40));
      }
      px(x + 10, y + 5, 3, 2, feltDk);
      px(x + 10, y + 4, 2, 1, '#b0a996'); px(x + 10, y + 5, 2, 1, '#7d7768');   // dealer button, west of the board
      // LIGHT: no pendant here on purpose (that silhouette belongs to the pool table). What lands on the
      // felt is the room's own low warm ambient — steady, because the room's lamps are steady.
      glow(x + 10, y + 1, w - 20, 7, '#ffb84d', 0.05);
      spill(x + 12, rtop + RH, w - 24, KEY, 0.09, 3);            // room light catching under the rail's overhang
    };


    F.djbooth = (x, y, w, h, f) => {
      /* v66 DJ BOOTH (4x2) — built to Andrew's reference (2026-08-16), read top to bottom:
           raised EQ HOUSING with a bar spectrum -> charcoal body -> two PLATTERS flanking a fader
           MIXER -> plum front fascia -> dark under-shelf on two corner legs.
         ⛔ THE EQ IS A SEPARATE BOX THAT STANDS PROUD. In the reference it is its own housing sitting
            ON the body with the body's shoulders visible either side — not a stripe painted on the top.
            That step is most of why the prop reads as equipment.
         ⛔ THE PLATTERS ARE NEARLY BLACK. Their only bright marks are a magenta rim arc, a spindle dot
            and one pale tonearm tick. A lit disc would out-shout the spectrum, which is the focal point.
         ⛔ THE FASCIA IS THE ONE PLUM PLANE. A single saturated band low on the prop carries the club
            colour without lifting the body's value. */
      const EDGE = '#161d22';
      const on = !!(f && f.work), ph = (f && f.x) || 0;
      const BODY = '#2f353c', BODY_D = '#1e242a', BODY_L = '#454d56';
      const WELL = '#1a1f25', PLUM = '#5a3160', PLUM_L = '#7d4584', PLUM_D = '#33193a';
      const MAG = '#d84bb4', CYA = '#3fc6e8', VIO = '#8a4bd8';
      const base = y + h, legT = base - 6, fasT = legT - 3, bodT = fasT - 13, eqT = bodT - 6;

      shadow2(x + 2, base - 1, w - 4);

      /* ---- UNDER-SHELF + TWO CORNER LEGS ---- */
      px(x + 6, legT, w - 12, 4, '#12161a');                              // the recess between the legs
      px(x + 6, legT, w - 12, 1, '#080b0e');
      for (const lx of [x + 2, x + w - 6]) {
        px(lx, legT, 4, 6, EDGE);
        px(lx, legT, 3, 5, '#232a31'); px(lx, legT, 1, 5, '#39424b');     // lit west face
        px(lx, base - 1, 4, 1, '#080b0e');
      }
      underAO(x + 6, legT - 1, w - 12, 2);

      /* ---- FRONT FASCIA: the one saturated plane on the prop ---- */
      px(x + 1, fasT, w - 2, 3, EDGE);
      px(x + 2, fasT, w - 4, 2, PLUM);
      px(x + 2, fasT, w - 4, 1, PLUM_L); keyEdge(x + 3, fasT, 12, 1, 0.22);
      px(x + 2, fasT + 2, w - 4, 1, PLUM_D);

      /* ---- BODY: chamfered charcoal box with a recessed console well ---- */
      chamf(x - 1, bodT - 1, w + 2, fasT - bodT + 1, EDGE, 2);
      chamf(x, bodT, w, fasT - bodT, BODY, 2);
      px(x + 1, bodT, w - 2, 1, BODY_L); keyEdge(x + 2, bodT, 12, 1, 0.24);
      px(x, bodT + 1, 1, 12, BODY_L); px(x + w - 1, bodT + 1, 1, 12, BODY_D);
      rimEdge(x + w - 1, bodT + 2, 1, 10, 0.18);
      chamf(x + 2, bodT + 2, w - 4, 10, EDGE, 1);                          // the well's shadowed lip
      chamf(x + 3, bodT + 3, w - 6, 9, WELL, 1);
      px(x + 3, bodT + 3, w - 6, 1, '#0e1216');                            // occlusion under the lip

      /* ---- TWO PLATTERS. Nine rows, near-black, one magenta arc each ---- */
      const disc = [[3, 3], [1, 7], [0, 9], [0, 9], [0, 9], [0, 9], [0, 9], [1, 7], [3, 3]];
      for (const p of [x + 5, x + w - 14]) {
        disc.forEach((s, j) => px(p + s[0], bodT + 3 + j, s[1], 1, '#0e0912'));
        disc.forEach((s, j) => { if (j > 0 && j < 8) px(p + s[0] + 1, bodT + 3 + j, s[1] - 2, 1, '#241a26'); });
        px(p + 2, bodT + 4, 5, 1, shade(MAG, -0.44));                    // rim arc, north-west
        px(p + 1, bodT + 5, 1, 3, shade(MAG, -0.52));
        px(p + 4, bodT + 7, 1, 1, on ? MAG : shade(MAG, -0.30));         // the spindle
        if (on) bloom(p + 4, bodT + 7, 1, 1, MAG, 0.22);
        px(p + 6, bodT + 9, 2, 1, '#8d97a0');                              // tonearm tick, south-east
        px(p + 7, bodT + 8, 1, 1, '#5d666e');
      }

      /* ---- MIXER: LED row over three faders ---- */
      const mx = x + Math.round(w / 2) - 6;
      px(mx, bodT + 3, 12, 9, '#141920');
      px(mx, bodT + 3, 12, 1, '#242c35');
      for (let i = 0; i < 4; i++)                                          // the LED row
        px(mx + 2 + i * 3, bodT + 4, 1, 1, on ? (i & 1 ? CYA : VIO) : shade(i & 1 ? CYA : VIO, -0.55));
      for (let i = 0; i < 3; i++) {                                        // three fader slots + caps
        const fx = mx + 3 + i * 3, cap = bodT + 6 + (i === 1 ? 2 : 0);
        px(fx, bodT + 6, 1, 5, '#0a0d11');
        px(fx - 1, cap, 3, 1, MAG); px(fx - 1, cap, 3, 1, i === 1 ? MAG : shade(MAG, 0.14));
        px(fx, cap + 1, 1, 1, shade(MAG, -0.44));
      }
      px(x + w - 7, bodT + 10, 1, 1, on ? MAG : shade(MAG, -0.55));      // the two corner telltales
      px(x + w - 5, bodT + 10, 1, 1, on ? CYA : shade(CYA, -0.55));

      /* ---- EQ HOUSING: its own box, standing proud, with the body's shoulders showing either side ---- */
      const ex = x + 9, ew = w - 18;
      chamf(ex - 1, eqT - 1, ew + 2, 8, EDGE, 1);
      px(ex, eqT, ew, 6, PLUM_D);
      px(ex, eqT, ew, 1, shade(PLUM, 0.10)); keyEdge(ex + 1, eqT, 7, 1, 0.20);
      px(ex + 1, eqT + 1, ew - 2, 4, '#190f20');                           // the dark well the bars stand in
      const HTS = [3, 2, 4, 1, 3, 2, 4, 2, 3], COL = [VIO, MAG, CYA, VIO, MAG, CYA, MAG, VIO, MAG];
      for (let i = 0; i < 9; i++) {
        const bh = on ? Math.max(1, HTS[i] + (Math.floor(kit.now / 190 + i * 2) % 3) - 1) : Math.max(1, HTS[i] - 2);
        const bxx = ex + 2 + i * 3, c = COL[i];
        px(bxx, eqT + 5 - bh, 2, bh, on ? c : shade(c, -0.50));
        px(bxx, eqT + 5 - bh, 2, 1, on ? shade(c, 0.34) : shade(c, -0.34));
      }
      if (on) { bloom(ex + 1, eqT + 1, ew - 2, 4, MAG, 0.18); spill(ex + 1, eqT + 6, ew - 2, MAG, 0.12, 3); }
      px(ex + Math.round(ew / 2) - 1, eqT - 1, 2, 1, on ? MAG : shade(MAG, -0.50));   // the pilot tick on the crown
      if (on && blink(700, ph)) px(x + 4, bodT + 1, 1, 1, shade(CYA, 0.20));
    };

    F.speaker = (x, y, w, h, f) => {   // v4 lounge speaker (1x1) — chamfered cab, cloth grille, cone throbs on f.work
      /* ⛔ EDGES SOFTENED, NOTHING ELSE — shipped geometry, shading and colour untouched. The
         universal near-black contour becomes a dark tint so the prop stops reading as a sticker
         cut out and laid on the deck. Same EDGE the couch uses, so the lounge reads as one room. */
      const EDGE = '#161d22';
      const r = RAMP.fabric, ph = (f && f.x) || 0, on = !!(f && f.work);
      shadow2(x + 2, y + h - 1, 8);
      for (const lx of [x + 2, x + 7]) {                            // stub feet, freestanding
        px(lx, y + 10, 3, 2, EDGE); px(lx, y + 10, 1, 2, r.lit); px(lx + 1, y + 10, 1, 2, r.dk);
      }
      underAO(x + 4, y + 10, 4, 1);
      // chamfered cab with a narrow lit top cap — 12px wide, so the bevel has to do the silhouette work
      chamf(x + 1, y - 3, 10, 13, EDGE, 1);
      chamf(x + 2, y - 2, 8, 11, r.face, 1);
      px(x + 2, y, 1, 8, shade(r.face, 0.10)); px(x + 9, y, 1, 8, r.dk);
      rimEdge(x + 9, y, 1, 8, 0.22);                                // cool bounce down the shade side
      px(x + 3, y - 2, 6, 2, r.top); px(x + 3, y - 2, 6, 1, r.sheen);
      keyEdge(x + 3, y - 2, 4, 1, 0.30);                            // warm cap catch
      px(x + 2, y + 8, 8, 1, r.ao);
      // grille cloth over the baffle — a weave, so the cab doesn't read as bare plastic
      for (let j = 0; j < 8; j += 2) px(x + 3, y + j, 6, 1, shade(r.face, -0.16));
      // driver: surround ring, cone, dust cap
      chamf(x + 3, y + 1, 6, 6, '#2c3641', 1);
      px(x + 4, y + 1, 4, 1, '#40495a');                            // ring catch
      chamf(x + 4, y + 2, 4, 4, '#10151b', 1);
      px(x + 5, y + 3, 2, 2, '#06090c');
      px(x + 5, y + 3, 1, 1, '#39434f');                            // soft cap catch (a white speck reads as a dead pixel)
      if (on) {
        const b = blink(170, ph);
        bloom(x + 4, y + 2, 4, 4, ACC.lounge, b ? 0.30 : 0.10);     // cone throb with falloff
        if (b) px(x + 5, y + 3, 2, 2, '#1c1220');                   // cone punched forward on the beat
        spill(x + 3, y + 8, 6, ACC.lounge, 0.16, 3);                // light pools down onto the floor
      }
      px(x + 5, y + 7, 2, 1, '#0e1216');                            // bass port
      px(x + 8, y - 1, 1, 1, on && blink(400, ph) ? ACC.lounge : (blink(2200, ph) ? '#5a2a4a' : '#3a2434')); // standby lamp, never fully dead
    };

    F.bar = (x, y, w, h, f) => {
      /* ⛔ EDGES SOFTENED, NOTHING ELSE — shipped geometry, shading and colour untouched. The
         universal near-black contour becomes a dark tint so the prop stops reading as a sticker
         cut out and laid on the deck. Same EDGE the couch uses, so the lounge reads as one room. */
      const EDGE = '#161d22';
      // BAR (4x1) — v6 detail pass. v4 had the right ANATOMY (counter, kick rail, back shelf) and read as
      // a grey service counter anyway, for three reasons, all fixed here:
      //   (1) the top was RAMP.steel, so the widest lounge prop in the game was the same material as the
      //       routers and the vault. It is timber now, with a brass nosing — the only warm big surface in
      //       the room, which is what a bar is for.
      //   (2) the back shelf stood on two 2px stubs 6px clear of the counter and read as FLOATING. It now
      //       lands on two full-height end standards with a mid rail, so it is visibly one piece of joinery.
      //   (3) the bottles were 2px blocks. A bottle is a NECK over a shoulder over a body — three rows,
      //       not one — and that is the whole difference between a bottle rack and a colour bar chart.
      const r = RAMP.steel, ph = (f && f.x) || 0, on = !!(f && f.work);
      const WD = '#5a3f28', WD_LIT = '#7d5a3a', WD_DK = '#33230f';        // counter timber
      // BRASS, DEEP not bright. The first pass used #b8953f/#e0c06a and the nosing and the foot rail came
      // out as two full-width neon-yellow bars running the whole 48px — at that length any saturated tone
      // stops being trim and becomes a light fixture. Trim is a HIGHLIGHT on a dark metal, so the base
      // tone drops to a dim bronze and the bright value survives only in the short west-biased glint.
      const BRS = '#6b6250', BRS_LIT = '#9a917a';
      const MAROON = '#5e2233', MAROON_L = '#7d3247', MAROON_D = '#3a1420';                          // brass nosing + fittings
      shadow2(x + 1, y + h - 1, w - 2);
      for (const lx of [x + 2, x + w - 5]) {                              // end feet blocks, freestanding
        px(lx, y + 9, 3, 3, EDGE); px(lx, y + 9, 1, 3, r.lit); px(lx + 1, y + 9, 1, 3, r.dk);
        rimEdge(lx + 2, y + 9, 1, 2, 0.16);
      }
      underAO(x + 5, y + 9, w - 10, 2);
      px(x + 4, y + 10, w - 8, 1, BRS);                                   // brass foot rail in the kick gap
      px(x + 4, y + 10, 7, 1, BRS_LIT);                                   // rail glint, west-biased
      px(x + 4, y + 11, w - 8, 1, '#2c363c');
      // ---- FRONT FACE: panelled timber. Deliberately plain and OPEN — this is the side agents walk up to.
      chamf(x - 1, y + 4, w + 2, 6, EDGE, 2);
      px(x, y + 5, w, 4, WD);
      px(x, y + 5, w, 1, WD_LIT); keyEdge(x + 1, y + 5, w - 3, 1, 0.16);
      for (let i = 0; i < 4; i++) {                                       // four recessed panels
        const pxx = x + 3 + i * 12;
        px(pxx, y + 6, 9, 2, shade(WD, -0.24));
        px(pxx, y + 6, 9, 1, shade(WD, -0.44)); px(pxx, y + 7, 9, 1, shade(WD, 0.10));
      }
      px(x + w - 1, y + 5, 1, 4, WD_DK); rimEdge(x + w - 1, y + 5, 1, 4, 0.20);
      px(x, y + 8, w, 1, shade(WD_DK, -0.34));
      bloom(x + 2, y + 8, w - 4, 1, ACC.lounge, on ? 0.28 : 0.15);   // under-counter accent — STEADY, see note
      // ---- COUNTER TOP: timber slab with a BRASS NOSING along the front lip. The nosing is the single
      // detail that says "bar" fastest, because no other prop in the catalog has a warm metal edge.
      chamf(x - 1, y - 3, w + 2, 9, EDGE, 2);
      chamf(x, y - 2, w, 7, WD, 2);
      px(x + 2, y - 2, w - 4, 1, WD_LIT); keyEdge(x + 2, y - 2, 10, 1, 0.28);
      px(x + 2, y - 1, w - 4, 1, shade(WD, 0.14));
      px(x + 2, y + 1, w - 4, 1, shade(WD, -0.10));   // the top falls away toward the user
      px(x + 2, y + 2, w - 4, 1, shade(WD, -0.22));
      for (let i = 0; i < 5; i++) px(x + 4 + i * 10, y, 5, 1, shade(WD, 0.08));   // grain along the top
      px(x, y, 1, 4, WD_LIT); px(x + w - 1, y, 1, 4, WD_DK); rimEdge(x + w - 1, y, 1, 4, 0.20);
      px(x + 1, y + 3, w - 2, 1, BRS); px(x + 1, y + 3, 9, 1, BRS_LIT);   // the brass nosing
      px(x + 1, y + 4, w - 2, 1, shade(BRS, -0.52));                    // its shadow onto the front face
      wear(x + 2, y - 1, w - 4, 4, 4, shade(WD, -0.12));
      // ---- BACK GANTRY: two end standards + a mid rail carry the shelf, so it is JOINERY, not a floater.
      const sy = y - 11, sw = 26, sxx = x + 5;
      for (const bx of [sxx, sxx + sw - 3]) {
        px(bx, sy + 5, 3, 8, EDGE);
        px(bx, sy + 5, 1, 8, shade(WD, 0.18)); px(bx + 1, sy + 5, 1, 8, WD); px(bx + 2, sy + 5, 1, 8, WD_DK);
        keyEdge(bx, sy + 6, 1, 5, 0.16); rimEdge(bx + 2, sy + 6, 1, 6, 0.18);
      }
      px(sxx + 2, sy + 9, sw - 4, 1, WD_DK); px(sxx + 2, sy + 9, 6, 1, shade(WD, 0.10));   // mid rail
      /* ---- BACK SHELF, rebuilt to Andrew's crop (2026-08-16). Same sxx/sy/sw as the shipped bar, so
         the prop's shape is untouched — only what sits inside the frame changed:
         ⛔ MUTED BOTTLES, NOT NEON. The shipped seven were saturated teal/magenta/cyan and read as a
            colour bar chart. Eight bottles in maroon, purple, rust and brown read as STOCK.
         ⛔ THREE PIXELS WIDE, WITH A CAP. At 2px a bottle is a stick; the third column carries the
            shaded flank and a 1px cap sits proud on top.
         ⛔ A PALE CHROME SHELF EDGE runs the full width under them — the one light value up here, and
            what makes the bottles read as standing ON something. ---- */
      chamf(sxx - 1, sy - 1, sw + 2, 8, EDGE, 2);
      chamf(sxx, sy, sw, 6, MAROON_D, 2);
      px(sxx + 1, sy, sw - 2, 2, MAROON);                                 // the maroon top rail
      px(sxx + 2, sy, sw - 4, 1, MAROON_L);
      px(sxx + 1, sy + 2, sw - 2, 3, '#160d12');                          // the dark well
      for (let i = 0; i < 8; i++) {
        const bc = ['#8e4356', '#6a4a8a', '#a8613a', '#7a5238', '#5f4a86', '#8e4356', '#6a4a8a', '#a8613a'][i];
        const bh2 = 2 + (i % 2), bxx = sxx + 1 + i * 3;
        px(bxx, sy + 5 - bh2, 3, bh2, shade(bc, -0.22));                // body
        px(bxx, sy + 5 - bh2, 3, 1, shade(bc, 0.30));                   // shoulder catch
        px(bxx + 2, sy + 6 - bh2, 1, bh2 - 1, shade(bc, -0.44));        // shaded flank
        px(bxx + 1, sy + 4 - bh2, 1, 1, shade(bc, 0.10));               // the cap, proud on top
      }
      px(sxx + 1, sy + 5, sw - 2, 1, '#b9c6cc');                          // PALE CHROME SHELF EDGE
      px(sxx + 1, sy + 6, sw - 2, 1, '#5d686e');
      px(sxx + 2, sy + 5, 7, 1, '#dde7ec');                               // one glint, west
      for (let i = 0; i < 4; i++)                                          // magenta blocks under the edge
        px(sxx + 4 + i * 6, sy + 7, 3, 1, on ? ACC.lounge : shade(ACC.lounge, -0.42));
      bloom(sxx + 1, sy + 2, sw - 2, 3, ACC.lounge, on ? 0.20 : 0.12);
      spill(sxx + 1, sy + 8, sw - 2, ACC.lounge, on ? 0.18 : 0.10, 4);
      px(sxx + sw - 4, sy + 1, 1, 1, '#33241a');                     // shelf pilot fitting, dark: see note
      // ---- TAP BANK: three taps on a shared plinth, rising off the back edge of the counter. SHORT and
      // in bronze, not tall and in chrome: a first pass ran them six rows of near-white up into the shelf
      // zone and they read as three lit CANDLES — the brightest thing on the prop, in front of the one
      // element (the bottle niche) that is supposed to be the light source.
      const tx = x + Math.round(w / 2) - 9;
      px(tx - 1, y - 1, 11, 2, shade(BRS, -0.34)); px(tx - 1, y - 1, 11, 1, BRS);
      for (let i = 0; i < 3; i++) {
        const tk = tx + i * 4;
        px(tk, y - 5, 1, 4, '#6c7a86'); px(tk, y - 5, 1, 2, '#96a4ae');   // the column
        px(tk, y - 6, 2, 1, BRS_LIT);                                     // the handle badge
        px(tk - 1, y - 2, 1, 1, '#7a8894');                               // spout
      }
      if ((kit.now % 2400) < 200) px(tx + 3, y - 1, 1, 1, '#ffd9a0');         // a drip off the middle tap
      // ---- SERVICE ON THE COUNTER. Grouped west / centre / east so it reads as three stations, not litter.
      px(x + 5, y - 1, 3, 4, '#8a98a8'); px(x + 5, y - 1, 3, 1, BRS); px(x + 5, y - 1, 1, 4, '#c2ced6');  // can
      px(x + 10, y, 2, 3, '#7adfd0'); px(x + 10, y - 1, 2, 1, '#3a6a62'); px(x + 10, y, 1, 3, '#bffff2');  // bottle
      chamf(x + Math.round(w / 2) - 4, y + 1, 8, 3, '#1c2426', 1);        // bar mat
      px(x + Math.round(w / 2) - 3, y + 1, 6, 1, '#2a3436');
      for (const gx of [x + w - 14, x + w - 10]) {                        // two glasses, drying upside down
        px(gx, y - 1, 3, 4, '#93a8b4'); px(gx, y - 1, 3, 1, '#c6d6de');
        px(gx + 2, y, 1, 3, '#63757f'); px(gx, y + 3, 3, 1, '#4a585f');
      }
      px(x + w - 6, y + 1, 3, 2, '#dfe8df');                              // napkin stack
    };

    F.stool = (x, y, w, h, f) => {   // v4 gas-lift task stool — one big oval seat over a thin chrome stem
      // blocks:true, so this one IS a solid on the deck and keeps a real contact shadow. The whole read is
      // the fat seat against the thin stem: at 12px that contrast is the only thing distinguishing a stool
      // from a bollard.
      const r = RAMP.steel;
      shadow2(x + 3, y + 11, 7);                                  // real floor contact
      // splayed foot ring — an oval we look down on, so the base reads as five spokes, not a disc
      px(x + 3, y + 8, 6, 1, LINE); px(x + 2, y + 9, 8, 1, LINE); px(x + 3, y + 10, 6, 1, LINE);
      px(x + 3, y + 9, 6, 1, '#46535c');
      keyEdge(x + 3, y + 9, 3, 1, 0.24);                          // warm key on the ring's west arc
      rimEdge(x + 8, y + 9, 1, 1, 0.22);
      px(x + 3, y + 10, 2, 1, '#1a1e22'); px(x + 7, y + 10, 2, 1, '#1a1e22');   // rubber pads
      px(x + 2, y + 9, 1, 1, '#232b30'); px(x + 9, y + 9, 1, 1, '#161b1f');
      // chrome gas-lift stem. Chrome is two temperatures stacked, never a grey gradient: warm on the west
      // half, cold sky on the east, with a dark core between them.
      px(x + 4, y + 4, 4, 5, LINE);
      px(x + 5, y + 4, 1, 4, '#6d7a84'); px(x + 6, y + 4, 1, 4, '#39434b');
      keyEdge(x + 5, y + 4, 1, 4, 0.26); rimEdge(x + 6, y + 5, 1, 3, 0.28);
      px(x + 5, y + 6, 2, 1, '#7d8a94');                          // lift collar catches a hard line
      px(x + 8, y + 5, 2, 1, '#39434b'); px(x + 10, y + 5, 1, 1, '#1a1e22');   // adjust lever
      // BIG round cushioned seat — this is a top-down game, so the seat is the prop
      px(x + 3, y, 6, 1, LINE); px(x + 2, y + 1, 8, 1, LINE); px(x + 1, y + 2, 10, 2, LINE);
      px(x + 2, y + 4, 8, 1, LINE); px(x + 3, y + 5, 6, 1, LINE);
      px(x + 3, y + 1, 6, 1, '#4a8a82'); px(x + 3, y + 1, 3, 1, '#5aa89c');
      keyEdge(x + 3, y + 1, 4, 1, 0.22);                          // the crown of the pad takes the ceiling strip
      px(x + 2, y + 2, 8, 2, '#2f6a62');
      px(x + 2, y + 2, 1, 2, '#4a8a82'); px(x + 9, y + 2, 1, 2, '#26554e');
      rimEdge(x + 9, y + 2, 1, 2, 0.20);                          // cold bounce off the east flank of the pad
      px(x + 3, y + 3, 1, 1, '#26554e'); px(x + 8, y + 3, 1, 1, '#26554e');   // piping stitches (kept)
      px(x + 5, y + 2, 2, 1, shade('#2f6a62', 0.18));           // a soft crease where a body sits
      px(x + 3, y + 4, 6, 1, r.dk);                               // rounded underside rim
      px(x + 4, y + 5, 4, 1, shade(r.dk, -0.30));               // seat AO onto the stem
    };

    F.tv = (x, y, w, h, f) => {   // v4 TV (3x1) — chamfered panel on a credenza; screen faces SOUTH (its approach side)
      const r = RAMP.steel, ph = (f && f.x) || 0;
      const watched = !!(f && f.work);   // a couch-sitter is watching → the room actually catches the picture
      shadow2(x + 1, y + h - 1, w - 2);
      for (const lx of [x + 2, x + w - 5]) {                        // credenza feet, freestanding
        px(lx, y + 9, 3, 3, LINE); px(lx, y + 9, 1, 3, r.lit); px(lx + 1, y + 9, 1, 3, r.dk);
        rimEdge(lx + 2, y + 9, 1, 2, 0.16);
      }
      underAO(x + 5, y + 9, w - 10, 2);
      // credenza face: two real doors with recessed pulls, left open and uncluttered (agents walk up here)
      chamf(x - 1, y + 4, w + 2, 6, LINE, 2);
      px(x, y + 5, w, 4, r.face);
      px(x, y + 5, w, 1, r.lit); keyEdge(x + 1, y + 5, w - 3, 1, 0.16);
      for (const dx of [x + 12, x + 24]) { px(dx, y + 6, 1, 3, r.ao); px(dx + 1, y + 6, 1, 3, shade(r.face, 0.10)); }
      for (const pxx of [x + 5, x + 17, x + 29]) { px(pxx, y + 6, 2, 1, shade(r.face, -0.40)); px(pxx, y + 7, 2, 1, shade(r.face, 0.12)); }
      px(x + w - 1, y + 5, 1, 4, r.dk); rimEdge(x + w - 1, y + 5, 1, 4, 0.20);
      px(x, y + 8, w, 1, r.ao);
      // credenza top
      chamf(x - 1, y + 1, w + 2, 5, LINE, 2);
      chamf(x, y + 2, w, 3, r.top, 2);
      px(x + 2, y + 2, w - 4, 1, r.sheen); keyEdge(x + 2, y + 2, 8, 1, 0.26);
      px(x + 1, y + 4, w - 2, 1, shade(r.top, -0.16));
      // the PANEL: chamfered slab on a real pedestal foot, so it sits ON the credenza instead of hovering
      px(x + 12, y + 1, 12, 2, shade(r.top, -0.34)); px(x + 13, y + 1, 10, 1, shade(r.top, -0.12));  // foot pressed into the top
      px(x + 16, y - 1, 4, 3, shade(r.face, -0.12)); px(x + 16, y - 1, 1, 3, r.lit); px(x + 19, y - 1, 1, 3, r.dk);  // neck
      chamf(x + 2, y - 12, w - 4, 15, LINE, 2);
      chamf(x + 3, y - 11, w - 6, 13, '#12181d', 2);                // bezel
      px(x + 5, y - 11, w - 10, 1, '#26333a'); keyEdge(x + 5, y - 11, 7, 1, 0.24);   // warm catch along the crown
      px(x + 3, y - 9, 1, 9, '#1e2a30'); px(x + w - 4, y - 9, 1, 9, '#0b1013');
      rimEdge(x + w - 4, y - 9, 1, 9, 0.22);                        // cool sky bounce down the shade side
      const sx = x + 4, sy = y - 9, sw = w - 8, sh2 = 9;
      inset(sx - 1, sy - 1, sw + 2, sh2 + 2, '#06090c');            // glass well
      const mode = Math.floor(kit.now / 4000) % 3;
      let cast = '#2a3a4a';                                          // the colour the room catches from this channel
      if (mode === 0) {                                              // static
        px(sx, sy, sw, sh2, '#101418');
        for (let i = 0; i < 30; i++) px(sx + (U.hash('tv' + i + Math.floor(kit.now / 90)) % sw), sy + (U.hash('tw' + i + Math.floor(kit.now / 90)) % sh2), 1, 1, '#9aa');
        px(sx, sy + (Math.floor(kit.now / 130) % sh2), sw, 1, '#202830');   // rolling bar
        cast = '#8a9aa8';
      } else if (mode === 1) {                                       // movie: sunset over water
        for (let j = 0; j < sh2; j++) px(sx, sy + j, sw, 1, ['#2a5a7a', '#2a5a7a', '#35617c', '#41647a', '#2c4a62', '#1f3c56', '#1a3a5a', '#173350', '#142d47'][j]);
        px(sx + 3, sy + 2, 6, 2, '#e8c860'); px(sx + 4, sy + 1, 4, 1, '#f0d880');   // sun dome
        bloom(sx + 3, sy + 1, 6, 3, '#ffd9a0', 0.22);                // the sun actually blooms on the glass
        px(sx + 3, sy + 5, 6, 1, '#8a7a4a'); px(sx + 4, sy + 7, 4, 1, '#6a6038');   // water glints
        px(sx + 18, sy + 4, 8, 3, '#0e2436'); px(sx + 18, sy + 4, 8, 1, '#16344a'); // island + rim light
        cast = '#2a5a7a';
      } else {                                                       // news: anchor + headlines
        px(sx, sy, sw, sh2, '#3a1a2a');
        px(sx + 2, sy, 8, 1, '#4a2436');
        px(sx + 3, sy + 1, 5, 5, '#caa088'); px(sx + 4, sy + 2, 1, 1, '#222'); px(sx + 6, sy + 2, 1, 1, '#222');
        px(sx + 4, sy + 4, 3, 1, '#a08068');
        px(sx + 3, sy + 6, 5, 1, '#2a3a5a');                         // suit
        px(sx + 10, sy + 2, 12, 1, '#e0e0e0'); px(sx + 10, sy + 4, 9, 1, '#b0b0b0');
        px(sx + 10, sy + 2, 4, 1, '#f4f4f4');                        // headline pop
        px(sx, sy + 7, sw, 2, '#2a1220'); px(sx + 1 + (Math.floor(kit.now / 160) % (sw - 11)), sy + 7, 10, 1, '#ff5c7a');  // ticker
        px(sx + sw - 6, sy, 4, 2, '#ff5c7a'); px(sx + sw - 5, sy, 2, 1, '#ffa8b8');  // LIVE bug
        cast = '#6a2a3a';
      }
      scanl(sx, sy, sw, sh2, watched ? 0.08 : 0.14);                 // an unwatched set reads dustier
      px(sx, sy, 6, 2, shade(cast, 0.45));                         // glass glint on the corner
      glow(sx, sy, 6, 2, '#dfe8f0', 0.07);
      bloom(sx, sy, sw, sh2, cast, watched ? 0.16 : 0.09);           // panel bloom with real falloff
      spill(sx, y + 2, sw, cast, watched ? 0.30 : 0.13, 5);          // picture light pools DOWN the credenza top
      // soundbar on the credenza + the chin badge
      px(x + 8, y + 3, w - 16, 1, '#161c22'); px(x + 8, y + 3, 1, 1, shade('#161c22', 0.5));
      for (let i = 0; i < 4; i++) px(x + 11 + i * 4, y + 3, 1, 1, watched && blink(240, i + ph) ? shade(cast, 0.4) : '#2e2e2e');
      px(x + Math.round(w / 2) - 1, y, 2, 1, '#1e262c');             // brand chip on the chin
      px(x + w - 6, y, 1, 1, watched ? '#ff6a6a' : (blink(1400, ph) ? '#ff3030' : '#3a1010'));   // standby LED
      cable(x + w - 5, y - 1, x + w - 2, y + 4, 1.6, '#0b1114');     // panel lead sagging behind the credenza
    };

    F.couch = (x, y, w, h, f) => {   // v4 sofa (5x1) — MATERIAL pass only. The BACK VIEW is locked: the sofa faces
      /* ⛔ EDGES SOFTENED, NOTHING ELSE. The shipped geometry, shading and colour are untouched — the
         only change is that the universal near-black contour (#06090c) becomes a dark tint of the
         couch's OWN blue-grey. A pure-black ring is what made it read as a sticker laid on the deck;
         everything else about this prop was already right. */
      const EDGE = '#161d22';
      const r = RAMP.fabric;         // north (the TV), so it reads as a sofa seen from behind.
      // Geometry — cap line, panel height, arm extents, cushion seams — is untouched on purpose. It USED to be
      // load-bearing: a couch seated a body and the renderer y-sorted that sitter against this silhouette.
      // Under the SEAT LAW (2026-08-04) nothing sits here any more, so the occlusion contract is gone; the
      // geometry is held only because this was a material pass, not a redraw.
      shadow2(x + 1, y + h - 1, w - 2);                             // floor contact; lounge tier stays freestanding
      // throw-pillow tops leaning on the far seat, just proud of the back line. Same 7x4 boxes as ever
      // (their columns are part of the locked occlusion silhouette) — v6 only gives them PATTERN and a
      // rounded shoulder, so they read as cushions instead of chiclets on a shelf.
      px(x + 6, y - 8, 7, 4, EDGE);
      px(x + 7, y - 7, 5, 3, '#2f6a62'); px(x + 7, y - 7, 5, 1, '#4a8a82');
      px(x + 8, y - 6, 1, 2, shade('#4a8a82', 0.16)); px(x + 10, y - 6, 1, 2, shade('#4a8a82', 0.16));   // woven stripes
      px(x + 7, y - 7, 1, 3, shade('#2f6a62', 0.18)); px(x + 11, y - 7, 1, 3, shade('#2f6a62', -0.24));
      px(x + 7, y - 7, 1, 1, EDGE); px(x + 11, y - 7, 1, 1, EDGE);   // rounded shoulders — a stuffed corner, not a card
      keyEdge(x + 8, y - 7, 3, 1, 0.20);
      px(x + w - 13, y - 8, 7, 4, EDGE);
      px(x + w - 12, y - 7, 5, 3, '#8a6a3a'); px(x + w - 12, y - 7, 5, 1, '#caa84a');
      px(x + w - 11, y - 6, 3, 1, shade('#8a6a3a', -0.20));        // a band across the amber one — the pair differ
      px(x + w - 12, y - 7, 1, 3, shade('#8a6a3a', 0.18)); px(x + w - 8, y - 7, 1, 3, shade('#8a6a3a', -0.24));
      px(x + w - 12, y - 7, 1, 1, EDGE); px(x + w - 8, y - 7, 1, 1, EDGE);
      rimEdge(x + w - 8, y - 7, 1, 3, 0.20);
      // backrest from behind: rounded lit cap + ONE tall rear panel dropping to the floor
      rr(x + 1, y - 5, w - 2, h + 5, EDGE);
      px(x + 2, y - 4, w - 4, 2, r.lit);                            // cap catches the light
      px(x + 2, y - 4, 8, 1, shade(r.lit, 0.10));
      keyEdge(x + 2, y - 4, 14, 1, 0.26);                           // warm ceiling strip along the crown
      rimEdge(x + w - 6, y - 4, 4, 1, 0.20);                        // cool sky bounce at the far end of the cap
      px(x + 2, y - 4, 1, 1, shade(r.lit, -0.14));                // cap corners rounded off — a roll, not a plank
      px(x + w - 3, y - 4, 1, 1, shade(r.lit, -0.18));
      px(x + 2, y - 3, w - 4, 1, shade(r.lit, -0.22));            // piping seam where the cap rolls into the panel
      px(x + 2, y - 2, w - 4, h, r.face);                           // rear upholstery panel
      // v6 MATERIAL: each 14px channel between the locked seams BULGES — a lit center column falling to
      // shaded edges — so the back reads as padded upholstery instead of one flat board. Geometry (cap
      // line, seam pitch, arm extents) is untouched: the sitter y-sort still matches this silhouette.
      // NO horizontal weave rows here — striped rows across lit channel bellies turned the back into a
      // louvre bank ("evenly spaced horizontals over a face = server rack", the locker law). Fabric is
      // sold by the VERTICAL roundness of each channel + sparse nap instead.
      for (let i = 0; i <= (w - 4) / 14; i++) {
        const c0 = x + 3 + i * 14, c1 = Math.min(x + 2 + (i + 1) * 14, x + w - 3);
        const cwd = c1 - c0; if (cwd < 6) continue;
        px(c0 + 2, y - 1, cwd - 4, h - 3, shade(r.face, 0.05));   // the bulge's lit belly
        px(c0 + 3, y - 1, 3, h - 4, shade(r.face, 0.10));         // west-biased crown of the bulge
        px(c0 + 4, y - 1, 1, h - 5, shade(r.face, 0.15));         // crown core — a genuine round, 3 steps
        px(c0, y - 1, 1, h - 2, shade(r.face, -0.09));            // falling into the seam shade
        px(c1 - 1, y - 1, 1, h - 2, shade(r.face, -0.09));
        px(c0 + 1, y + h - 5, cwd - 2, 1, shade(r.face, -0.04));  // upholstery settles darker toward the skirt
        const bx = c0 + (cwd >> 1);                                 // tuft button, its catch above and shade below
        px(bx, y + 1, 1, 1, shade(r.face, -0.32));
        px(bx, y, 1, 1, shade(r.face, 0.18));
        px(bx - 1, y + 2, 1, 1, shade(r.face, -0.10));            // the button pulls a little diagonal crease
        px(bx + 1, y + 2, 1, 1, shade(r.face, -0.10));
      }
      px(x + 2, y - 2, 1, h, shade(r.face, 0.10));                // lit west facet
      px(x + w - 3, y - 2, 1, h, r.dk);                             // dark east facet
      rimEdge(x + w - 3, y - 2, 1, h - 2, 0.22);                    // cool bounce down the shade flank
      for (let i = 1; i < (w - 4) / 14; i++) {                      // cushion seams (these mark the cushions — locked)
        px(x + 2 + i * 14, y - 1, 1, h - 2, r.dk);
        px(x + 3 + i * 14, y - 1, 1, h - 3, shade(r.face, 0.09)); // the catch beside each seam gives the panel depth
      }
      wear(x + 2, y - 1, w - 4, h - 2, 6, shade(r.face, -0.08));
      px(x + 2, y + h - 4, w - 4, 1, shade(r.face, -0.12));       // skirt band: the upholstery stops before the floor
      px(x + 2, y + h - 3, w - 4, 1, shade(r.face, -0.18));       // kick-line shadow near the floor
      px(x + 2, y + h - 2, w - 4, 1, r.ao);                         // floor-line ambient occlusion
      // the pillows GROUND: each casts a soft notch onto the cap it leans over (they floated before)
      px(x + 7, y - 4, 5, 1, shade(r.lit, -0.16));
      px(x + w - 12, y - 4, 5, 1, shade(r.lit, -0.16));
      // arms: rounded caps that step DOWN from the back and wrap the ends to the floor
      for (const ax of [x, x + w - 4]) {
        rr(ax - 1, y - 3, 6, h + 3, EDGE);
        px(ax, y - 2, 4, h + 1, r.face);
        px(ax, y - 2, 4, 2, r.lit); px(ax, y - 2, 3, 1, shade(r.lit, 0.10));   // arm cap
        if (ax === x) { keyEdge(ax, y - 2, 4, 1, 0.24); px(ax, y, 1, h - 2, shade(r.face, 0.10)); }
        else { rimEdge(ax + 3, y - 2, 1, h, 0.20); px(ax + 3, y, 1, h - 2, r.dk); }
        px(ax, y, 4, 1, shade(r.face, -0.20));                    // roll seam under the arm cap
        px(ax === x ? ax + 4 : ax - 1, y - 1, 1, h - 1, shade(r.face, -0.16)); // elbow crease against the panel
        px(ax + 1, y + 2, 2, h - 5, shade(r.face, 0.05));         // the arm's own soft belly
        px(ax, y + h - 2, 4, 1, r.ao);                              // arm base AO
      }
    };

    F.recliner = (x, y, w, h, f) => {
      /* 1x1 RECLINER — one seat of the couch, FACING LEFT (Andrew: "just a small couch bro like a 1
         person recliner or side couch piece"). Built out of the sofa's own vocabulary — same fabric
         ramp, same crown roll, same throw pillow — so it stands beside the couch as part of a set.
         ⛔ IT FACES WEST AT r=0, which is the entire point: every other seat in the catalog faces the
            camera. M flips it east, so one prop furnishes both sides of a room.
         ⛔ THE OUTLINE MUST OPEN. Two drafts drew it as a filled rounded box and both read as an
            appliance. A seat seen from the side is a C: the two ARMS reach further west than the
            cushion between them, and the back stands PROUD of both. Those two notches — the open
            front and the step up to the back — are the whole silhouette; the shading inside changes
            nothing until they are there.
         ⛔ THE ARMS STOP AT THE BACK. Run them the full width and they paint over the back's crown,
            which leaves a stack of horizontal bands (that was draft one).
         ⛔ THE ART OVERHANGS ITS TILE (like couch:w) — a seat is deeper than one tile. What it BLOCKS
            is still the honest 1x1. */
      const EDGE = '#161d22';
      const r = RAMP.fabric;
      const ax = x - 3, aw = w + 6;                                // drawn 3px proud each side
      const BK = ax + 11, SW = ax + 4;                             // back's crown / the cushion's west edge
      shadow2(ax + 1, y + h - 1, aw - 2);
      /* (1) THE SILHOUETTE, opened: two arms reaching west, a cushion set back between them, and the
         back standing a row above both. One ink pass — never one box per part. */
      rr(BK - 1, y - 7, 7, h + 7, EDGE);                           // the back, tallest
      rr(ax, y - 5, 13, 5, EDGE);                                  // far (north) arm, reaching west
      rr(ax, y + 3, 13, 8, EDGE);                                  // near (south) arm
      rr(SW - 1, y - 2, 8, 7, EDGE);                               // the cushion, set BACK between them
      /* (2) THE CUSHION — inset, so the deck shows between the arms and the outline notches */
      px(SW, y - 1, 7, 5, r.face);
      px(SW, y - 1, 1, 5, shade(r.face, 0.14));                  // its west lip catches the strip
      px(SW + 1, y - 1, 4, 5, shade(r.face, 0.07));              // the soft belly
      px(SW + 5, y - 1, 2, 5, shade(r.face, -0.12));             // falling into the back's shade
      px(SW + 3, y + 1, 1, 1, shade(r.face, -0.34));             // tuft button
      px(SW + 2, y + 2, 1, 1, shade(r.face, -0.14)); px(SW + 4, y + 2, 1, 1, shade(r.face, -0.14));
      px(SW, y + 3, 7, 1, shade(r.face, -0.30));                 // the cushion's own front shadow
      /* (3) THE FAR ARM — a roll, lit on top, stopping at the back */
      px(ax + 1, y - 4, 11, 2, r.lit); keyEdge(ax + 1, y - 4, 6, 1, 0.26);
      px(ax + 1, y - 2, 11, 1, shade(r.lit, -0.30));             // piping under its crown
      px(ax + 1, y - 1, 3, 1, r.face); px(ax + 1, y - 1, 1, 1, shade(r.face, 0.12));   // its west end wraps down
      /* (4) ONE THROW PILLOW, propped where the back meets the cushion */
      px(SW + 3, y - 3, 5, 6, EDGE);
      px(SW + 4, y - 2, 3, 4, '#2f6a62'); px(SW + 4, y - 2, 3, 1, '#4a8a82');
      px(SW + 4, y - 1, 1, 2, shade('#4a8a82', 0.18)); px(SW + 6, y - 1, 1, 2, shade('#2f6a62', -0.26));
      px(SW + 4, y - 2, 1, 1, EDGE); px(SW + 6, y - 2, 1, 1, EDGE);   // stuffed corners, not a card
      /* (5) THE BACK — an unbroken crown down the east side, a row above both arms */
      px(BK, y - 6, 4, h + 6, r.lit);
      keyEdge(BK, y - 6, 4, 8, 0.24);
      px(BK, y - 6, 1, h + 6, shade(r.lit, 0.10));
      px(BK + 4, y - 6, 1, h + 6, shade(r.lit, -0.32));          // piping where the crown rolls over
      px(BK + 5, y - 5, 1, h + 4, r.dk); rimEdge(BK + 5, y - 5, 1, h + 4, 0.22);
      px(BK + 1, y - 6, 2, 1, shade(r.lit, 0.16));               // the crown's own catch
      /* (6) THE NEAR ARM last, so it wraps the cushion: crown, piping, then the south face + skirt.
         ⛔ ROW y+3 IS THE SEAT LINE. Everything from here down is what a sitting body disappears
            BEHIND — see RECLINER_FRONT_Y / drawSeatFront. Move this band and the sitter's shins
            either float in front of the arm or get swallowed to the waist. */
      px(ax + 1, y + 4, 11, 2, r.lit); keyEdge(ax + 1, y + 4, 6, 1, 0.28);
      px(ax + 1, y + 6, 11, 1, shade(r.lit, -0.26));
      px(ax + 1, y + 7, aw - 3, 3, r.face);
      px(ax + 1, y + 7, 1, 3, shade(r.face, 0.12)); px(ax + aw - 3, y + 7, 1, 3, r.dk);
      px(ax + 3, y + 8, aw - 7, 1, shade(r.face, 0.06));         // the arm's soft belly
      px(ax + 1, y + 10, aw - 3, 1, shade(r.face, -0.28));       // skirt
      px(ax + 1, y + 11, aw - 3, 1, r.ao);                         // floor-line AO
    };
    F.recliner_r = (x, y, w, h, f) => mirrorTile(x, y, w, () => F.recliner(x, y, w, h, f));

    F.arcade = (x, y, w, h, f) => {
      /* v57 ARCADE (1x2) — built to Andrew's reference (2026-08-16), SHORTENED 2026-08-17. Read top to
           bottom: vent cap -> glowing MARQUEE -> screen flanked by MAGENTA SIDE STRIPS -> pale CONTROL
           PANEL with a ball-top stick and four buttons -> lower cabinet with coin slot and vent -> plinth
         ⛔ IT STANDS INSIDE ITS OWN FOOTPRINT. v56 hung 12px above the 1x2 tile and measured 36px tall,
            while its own sibling F.arcade2 — same footprint, same category, and usually placed right
            beside it — measures 27px. Nine pixels taller than the identical machine next to it is not a
            style, it is a bug you can see across the room. Every band below is anchored to
            `T = base - 26`, exactly the way arcade2 is, so the whole cabinet lives in its two tiles.
            ⛔ DO NOT re-express these offsets against `y`: `y` moves with the footprint but `T` is
               pinned to the FLOOR, which is what keeps the two cabinets shoulder to shoulder.
         ⛔ THE SIDE STRIPS ARE THE THING I MISSED. Two magenta bars running the full height of the
            screen bay are what make the cabinet glow from within instead of just carrying a lit sign.
            They also frame the screen, which is why it reads as a cabinet and not a monitor.
         ⛔ THE CONTROL PANEL IS PALE. It is the one light-value plane on a near-black cabinet, and that
            contrast is what makes the joystick and buttons legible at 12px wide.
         ⛔ COUNTABLE CONTROLS, 2px EACH: a ball-top stick, two magenta buttons, two amber. Four marks.
         ⛔ The screen is a GAME — rows of invaders and a ship — never text. Blocky sprites only. */
      const r = MAT.steel, b = MAT.slate, on = !!(f && f.work);
      const P = ACC.lounge, A = ACC.flow;
      const EDGE = '#161d22';
      const base = y + h, cx = x + Math.round(w / 2), T = base - 26;
      const BODY = '#2a3138', BODY_D = '#1b2126';

      shadow2(x + 1, base - 1, w - 2);

      /* ---- VENT CAP above the marquee ---- */
      px(x + 2, T, w - 4, 2, EDGE);
      px(x + 3, T, w - 6, 1, r.mid);   // one grey row, not r.lit — at 2px tall a highlight reads as a white slab

      /* ---- MARQUEE: the lit sign, proud of the cabinet, with brighter end caps ---- */
      px(x, T + 2, w, 5, EDGE);
      px(x + 1, T + 3, w - 2, 3, shade(P, -0.26));
      px(x + 1, T + 3, w - 2, 1, shade(P, 0.30));                   // lit top edge
      px(x + 1, T + 3, 1, 3, '#ffd0f4'); px(x + w - 2, T + 3, 1, 3, '#ffd0f4');   // end caps
      px(x + 3, T + 4, 2, 1, '#ffe8f8'); px(x + 7, T + 4, 2, 1, '#ffe8f8');       // two glyph blocks
      bloom(x + 1, T + 3, w - 2, 3, P, 0.26);

      /* ---- CABINET BODY ---- */
      px(x, T + 6, w, base - T - 6, EDGE);
      px(x + 1, T + 7, w - 2, base - T - 8, BODY);
      px(x + 1, T + 7, 1, base - T - 8, r.mid); px(x + w - 2, T + 7, 1, base - T - 8, BODY_D);

      /* ---- SCREEN BAY: magenta strips flanking a green CRT ---- */
      const sy = T + 8, sh = 7;
      px(x + 1, sy - 1, w - 2, sh + 2, EDGE);
      px(x + 1, sy, 1, sh, on ? P : shade(P, -0.50));               // WEST light strip
      px(x + w - 2, sy, 1, sh, on ? P : shade(P, -0.50));           // EAST light strip
      if (on) { bloom(x + 1, sy, 1, sh, P, 0.24); bloom(x + w - 2, sy, 1, sh, P, 0.24); }
      px(x + 2, sy, w - 4, sh, '#04120a');
      if (on) {
        const sc = scr((f && f.x) || 0);
        px(x + 2, sy, w - 4, sh, shade(sc, -0.78));
        const drift = Math.floor(kit.now / 700) % 2;
        for (let ry = 0; ry < 2; ry++)                                // two rows of invaders
          for (let rx = 0; rx < 3; rx++)
            px(x + 3 + rx * 2 + drift, sy + 1 + ry * 2, 2, 1, shade(sc, 0.24));
        px(cx - 1, sy + 5, 2, 1, '#eaffe8');                          // the ship
        px(cx, sy + 4, 1, 1, '#eaffe8');
        px(x + 3, sy + 6, 4, 1, shade(sc, 0.10));                   // a ground line
        scanl(x + 2, sy, w - 4, sh, 0.20);
        bloom(x + 2, sy, w - 4, sh, sc, 0.16);
      } else {
        px(x + 3, sy + 1, 3, 1, '#16231b'); px(x + 4, sy + 2, 2, 1, '#111c15');
      }

      /* ---- CONTROL PANEL: the pale plane, stepping OUT from the cabinet ---- */
      px(x - 1, T + 15, w + 2, 4, EDGE);
      px(x, T + 16, w, 2, '#9aa7ae');                                 // the pale deck
      px(x, T + 16, w, 1, '#c2ccd2');
      px(x + 1, T + 16, 2, 2, P);                                     // ball-top joystick
      px(x + 1, T + 16, 2, 1, '#ffd0f4');
      px(x + 5, T + 16, 2, 1, P); px(x + 8, T + 16, 2, 1, P);         // two magenta buttons
      px(x + 5, T + 17, 2, 1, A); px(x + 8, T + 17, 2, 1, A);         // two amber buttons
      px(x - 1, T + 19, w + 2, 1, r.ao);                              // the shade the panel throws

      /* ---- LOWER CABINET: magenta lamp, coin slot, vent grille ---- */
      px(x + 1, T + 20, w - 2, 3, BODY);
      px(x + 1, T + 20, w - 2, 1, BODY_D);
      px(x + 2, T + 21, 2, 2, on ? P : shade(P, -0.55));            // the lamp
      if (on) bloom(x + 2, T + 21, 2, 2, P, 0.22);
      px(x + 5, T + 21, 2, 2, b.ao);                                  // coin slot
      px(x + 5, T + 21, 2, 1, r.mid);
      px(x + 5, T + 22, 1, 1, A);
      px(x + 8, T + 20, 3, 3, b.ao);                                  // vent grille
      for (let k = 0; k < 2; k++) px(x + 8, T + 20 + k * 2, 3, 1, r.dk);

      /* ---- PLINTH with magenta ticks ---- */
      px(x, base - 3, w, 3, EDGE);
      px(x + 1, base - 2, w - 2, 1, r.mid);                           // the plinth's ONE lit row
      for (let k = 0; k < 3; k++) px(x + 6 + k, base - 2, 1, 1, on ? P : shade(P, -0.60));
      px(x + 2, base - 2, 3, 1, b.ao);
      // base-1 stays EDGE: the cabinet needs a dark row ON the floor or it reads as standing on a
      // pale kick and floats. A 2-row lit plinth was the first thing wrong with the shortened version.
    };

    F.arcade2 = (x, y, w, h, f) => {
      /* v67 ARCADE II (1x2) — built to Andrew's reference (2026-08-16), read top to bottom:
           MARQUEE with teal end strips -> deep bezel over a teal CRT running a platformer -> pale CONTROL
           DECK with a ball-top stick and two buttons -> lower cabinet with a COIN DOOR -> a bright teal
           LIGHT BAR across the kick.
         ⛔ TEAL IS THE WHOLE IDENTITY. This is the sibling of F.arcade, which owns magenta. Every emissive
            here is one teal family so the two cabinets never read as the same machine in a different mood.
         ⛔ THE CONTROL DECK IS THE ONE PALE PLANE on a near-black cabinet — that contrast is what makes a
            stick and two buttons legible at 12px wide.
         ⛔ THE LIGHT BAR AT THE KICK is the reference's signature: one long bright run low on the cabinet,
            which grounds it and throws the only spill onto the deck. */
      const EDGE = '#141a1e';
      const on = !!(f && f.work), ph = (f && f.x) || 0;
      const BODY = '#2b333a', BODY_D = '#1a2025', BODY_L = '#3b454e';
      const T_LIT = '#4fdcb8', T_MID = '#2f9d86', T_DK = '#155048', SCR = '#0d2a26';
      const PALE = '#8e9aa2', PALE_L = '#b6c0c6';
      const base = y + h, T = base - 26;
      const glowT = c => on ? c : shade(c, -0.55);

      shadow2(x + 1, base - 1, w - 2);

      /* ---- MARQUEE: lit sign between two teal end strips ---- */
      px(x, T, w, 5, EDGE);
      px(x + 1, T + 1, w - 2, 3, BODY_D);
      px(x + 1, T + 1, 1, 3, glowT(T_LIT)); px(x + w - 2, T + 1, 1, 3, glowT(T_LIT));   // end strips
      px(x + 3, T + 1, w - 6, 3, glowT(T_DK));
      px(x + 3, T + 2, 3, 1, glowT(T_LIT)); px(x + 7, T + 2, 2, 1, glowT(T_LIT));       // two glyph runs
      px(x + 3, T + 3, 5, 1, glowT(T_MID));
      if (on) bloom(x + 1, T + 1, w - 2, 3, T_LIT, 0.24);
      px(x + 1, T, w - 2, 1, BODY_L);

      /* ---- CABINET BODY ---- */
      px(x, T + 5, w, base - T - 5, EDGE);
      px(x + 1, T + 6, w - 2, base - T - 7, BODY);
      px(x + 1, T + 6, 1, base - T - 7, BODY_L); px(x + w - 2, T + 6, 1, base - T - 7, BODY_D);
      rimEdge(x + w - 2, T + 7, 1, 14, 0.16);

      /* ---- SCREEN BAY: deep bezel, then the game ---- */
      px(x + 1, T + 6, w - 2, 9, EDGE);
      px(x + 2, T + 6, w - 4, 1, BODY_L);                               // bezel's lit crown
      px(x + 2, T + 7, w - 4, 7, SCR);
      if (on) {
        const drift = Math.floor(kit.now / 620) % 3;
        px(x + 3, T + 8, 1, 1, T_MID); px(x + 5, T + 8, 1, 1, T_MID); px(x + 8, T + 8, 1, 1, T_MID);  // sky blocks
        px(x + 5 + drift, T + 10, 2, 1, T_MID);                         // a floating platform
        px(x + 4, T + 11, 1, 2, T_LIT); px(x + 3, T + 12, 3, 1, T_LIT); // the little runner
        px(x + 4, T + 10, 1, 1, T_LIT);
        px(x + 2, T + 13, w - 4, 1, T_MID);                             // the ground line
        px(x + 7, T + 12, 3, 1, shade(T_MID, 0.20));                  // a ledge it is heading for
        scanl(x + 2, T + 7, w - 4, 7, 0.20);
        bloom(x + 2, T + 7, w - 4, 7, T_LIT, 0.16);
      } else {
        px(x + 3, T + 9, 3, 1, '#15241f'); px(x + 4, T + 10, 2, 1, '#101c19');
      }

      /* ---- CONTROL DECK: the pale plane, stepping proud of the cabinet ---- */
      px(x - 1, T + 15, w + 2, 4, EDGE);
      px(x, T + 16, w, 2, PALE);
      px(x, T + 16, w, 1, PALE_L);
      px(x + 2, T + 15, 2, 2, glowT(T_LIT));                            // ball-top stick
      px(x + 2, T + 17, 2, 1, '#161c20');                               // its shaft
      px(x + 6, T + 16, 2, 1, glowT(T_LIT)); px(x + 9, T + 16, 2, 1, glowT(T_LIT));   // two buttons
      px(x - 1, T + 19, w + 2, 1, '#0d1215');                           // the shade the deck throws

      /* ---- LOWER CABINET: recessed COIN DOOR ---- */
      px(x + 3, T + 20, 6, 4, BODY_D);
      px(x + 3, T + 20, 6, 1, BODY_L);
      px(x + 4, T + 21, 2, 2, '#4a545c'); px(x + 4, T + 21, 2, 1, '#6d7981');   // the coin plate
      px(x + 7, T + 21, 1, 2, glowT(T_LIT));                                    // the return slot, lit

      /* ---- LIGHT BAR across the kick — the reference's signature ---- */
      px(x + 1, T + 25, w - 2, 2, BODY_D);
      px(x + 2, T + 25, w - 4, 1, on ? T_LIT : shade(T_LIT, -0.60));
      if (on) { bloom(x + 2, T + 25, w - 4, 1, T_LIT, 0.30); spill(x + 2, base - 1, w - 4, T_LIT, 0.18, 4); }
      px(x + 1, base - 1, w - 2, 1, '#080c0e');
      if (on && blink(900, ph)) px(x + w - 3, T + 6, 1, 1, shade(T_LIT, 0.20));
    };

    F.jukebox = (x, y, w, h, f) => {
      /* v66 JUKEBOX (1x2) — rebuilt to Andrew's reference (2026-08-16): a Wurlitzer read, top to bottom —
           chrome CROWN with a red gem -> timber-and-cream ARCH -> dark mechanism window -> cream SELECTION
           panel -> red button row -> chrome side bars -> ornate grille with a gold MEDALLION -> timber base.
         ⛔ OBJECT = CAPABILITY TRUTH (unchanged, and the whole point of this prop): a placed jukebox GRANTS
            the Spotify tools but they are INERT until Spotify is connected in TOOLSETS. So the unconnected
            machine is drawn genuinely UNPOWERED — every emissive off, the chrome cold, and its mains lead
            COILED AND UNPLUGGED on the deck beside it. f.live = Spotify really connected.
         ⛔ THE ARCH IS THREE CONCENTRIC BANDS, NOT AN OUTLINE. Timber outside, cream inside, dark rebate
            between. At 13px wide that layering is the entire reason it reads as a jukebox and not a fridge. */
      const EDGE = '#1c1410';
      const live = !!(f && f.live), ph = (f && f.x) || 0;
      const cw = 13, T = y - 3, B = y + h - 1;
      const cold = c => live ? c : shade(c, -0.42);
      const TIM = '#7a4a22', TIM_D = '#43280f', TIM_L = '#9c6a34';
      const CRM = '#c8a45e', CRM_L = '#e8cf94', CRM_D = '#8a6c38';
      const CHR = '#b0bcc2', CHR_D = '#667077';
      const RED = '#a8302a';

      shadow2(x + 1, B, cw - 2);

      /* ---- ARCH: seven rows of widening cap, painted as timber -> cream -> dark rebate ---- */
      const ARCH = [[5, 3], [4, 5], [3, 7], [2, 9], [1, 11], [1, 11], [0, 13]];
      ARCH.forEach((s, j) => px(x + s[0] - 1, T + j, s[1] + 2, 1, EDGE));
      ARCH.forEach((s, j) => {
        px(x + s[0], T + j, s[1], 1, cold(TIM));                          // the outer timber band
        if (s[1] > 4) px(x + s[0] + 1, T + j, s[1] - 2, 1, cold(CRM));    // the cream band inside it
        if (s[1] > 6) px(x + s[0] + 2, T + j, s[1] - 4, 1, cold(TIM_D));  // the dark rebate
        px(x + s[0], T + j, 1, 1, cold(TIM_L));                           // west edge takes the key
        px(x + s[0] + s[1] - 1, T + j, 1, 1, cold(TIM_D));
      });
      px(x + 5, T, 3, 1, cold(CHR)); px(x + 6, T, 1, 1, live ? '#e04a3a' : cold('#7a2a24'));   // crown + gem
      if (live) { keyEdge(x + 4, T + 1, 4, 1, 0.26); bloom(x + 5, T, 3, 1, '#e04a3a', 0.22); }

      /* ---- CABINET below the arch ---- */
      px(x - 1, T + 7, cw + 2, B - T - 6, EDGE);
      px(x, T + 7, cw, B - T - 7, cold(TIM));
      px(x, T + 7, 1, B - T - 7, cold(TIM_L));
      px(x + cw - 1, T + 7, 1, B - T - 7, cold(TIM_D));
      if (live) rimEdge(x + cw - 1, T + 8, 1, B - T - 9, 0.18);
      px(x + 1, T + 7, cw - 2, 1, cold(CRM_D));                            // cream rail under the arch

      /* ---- MECHANISM WINDOW: dark glass with the record parked behind it ---- */
      px(x + 2, T + 8, 9, 4, '#120c14');
      px(x + 2, T + 8, 9, 1, cold('#2a1e2c'));
      px(x + 4, T + 9, 5, 2, live ? '#3a2e3c' : '#211a22');                // the platter
      px(x + 6, T + 10, 1, 1, live ? '#d8564a' : '#5a2a26');               // its label
      if (live) { scanl(x + 2, T + 8, 9, 4, 0.16); bloom(x + 4, T + 9, 5, 2, '#d8564a', 0.14); }

      /* ---- SELECTION PANEL: three columns of song strips on cream ---- */
      px(x + 2, T + 13, 9, 4, cold(CRM_D));
      px(x + 2, T + 13, 9, 1, cold(CRM_L));
      for (let c = 0; c < 3; c++)
        for (let j = 0; j < 2; j++)
          px(x + 3 + c * 3, T + 14 + j * 2, 2, 1, live ? CRM_L : cold(CRM));
      for (let i = 0; i < 4; i++)                                          // the red button row
        px(x + 3 + i * 2, T + 17, 1, 1, live ? RED : cold('#5c1e1a'));

      /* ---- CHROME SIDE BARS with red tips, flanking the grille ---- */
      for (const s of [0, 1]) {
        const bx = s ? x + cw - 3 : x + 1;
        px(bx, T + 18, 2, 1, cold(CHR)); px(bx, T + 20, 2, 1, cold(CHR));
        px(s ? bx + 1 : bx, T + 19, 1, 1, live ? RED : cold('#5c1e1a'));
      }

      /* ---- GRILLE + GOLD MEDALLION: the one warm focal point low on the cabinet ---- */
      px(x + 3, T + 18, 7, 6, '#2a1a10');
      px(x + 3, T + 18, 7, 1, cold(CRM_D));
      for (let j = 0; j < 5; j += 2) px(x + 4, T + 19 + j, 5, 1, cold('#6a4a2c'));   // the fretwork
      px(x + 5, T + 20, 3, 3, cold(CHR_D));
      px(x + 6, T + 21, 1, 1, live ? '#f0b23a' : cold('#6a5220'));                   // the medallion's core
      if (live) bloom(x + 5, T + 20, 3, 3, '#f0b23a', 0.26);

      /* ---- TIMBER BASE over a chrome kick ---- */
      px(x, B - 2, cw, 2, cold(TIM_D));
      px(x, B - 2, cw, 1, cold(TIM));
      px(x + 1, B - 1, cw - 2, 1, cold(CHR_D));
      px(x + 1, B, cw - 2, 1, '#0a0906');

      /* ---- HONEST DEAD STATE: the mains lead lies coiled and unplugged on the deck ---- */
      if (!live) {
        px(x + cw, B - 1, 3, 1, '#2a2f34'); px(x + cw + 2, B - 2, 1, 1, '#2a2f34');
        px(x + cw + 2, B - 3, 2, 1, '#3d454c');
      } else {
        spill(x + 2, B, cw - 4, '#f0b23a', 0.16, 4);
      }
    };

    const WD = '#6b5030', WD_LIT = '#96723f', WD_DK = '#3d2c19';         // BED frame timber
    const QLT = '#a83a3a', QLT_LIT = '#cf5f56', QLT_DK = '#6b2020';      // the quilt
    const LIN = '#d0cabb', LIN_LIT = '#e8e1d3', LIN_DK = '#9a9384';      // linen, knocked off pure white
    /* THE QUILT, lifted out of F.bunk so it can be painted in TWO passes (2026-08-10, sleeping agents).
       A body dormant in the bed is drawn BETWEEN them: the frame + pillow go down, the sleeper is drawn on
       the mattress, then this runs again ON TOP — which is the whole trick behind "under the covers with
       its head poking out". With no sleeper F.bunk calls it inline and the bed is pixel-identical to v7.
       `occupied` adds the one thing a covered body actually shows: the swell of it under the quilt, and a
       slow breath. The hump is deliberately shallow — this is a top-down bed, not a side view. */
    const bunkQuilt = (x, y, w, h, occupied, now) => {
      const sT = y + h - 8, bx = x + 3, bw = w - 6;
      px(bx, y + 7, bw, sT - y - 7, QLT);
      px(bx, y + 7, bw, 2, QLT_LIT);                                      // turned-down fold, catching light
      px(bx, y + 7, bw, 1, shade(QLT_LIT, 0.18));
      px(bx, y + 9, bw, 1, QLT_DK);                                       // the fold's own shadow
      px(bx, y + 10, 1, sT - y - 10, shade(QLT, 0.12));
      px(bx + bw - 1, y + 10, 1, sT - y - 10, QLT_DK);
      rimEdge(bx + bw - 1, y + 10, 1, sT - y - 10, 0.18);
      for (const qx of [bx + 5, bx + bw - 6]) px(qx, y + 10, 1, sT - y - 10, shade(QLT, -0.16));  // stitching
      for (let qy = y + 12; qy < sT - 1; qy += 4) px(bx + 1, qy, bw - 2, 1, shade(QLT, -0.13));
      px(bx + 2, y + 11, 5, 1, shade(QLT_LIT, -0.22));                  // one soft crease, west-biased
      wear(bx + 2, y + 11, bw - 4, sT - y - 13, 4, shade(QLT, -0.11));
      if (!occupied) return;
      // OCCUPIED: the quilt is tented over a body. One breath cycle (~4s) moves the crown by a single
      // pixel — a sleeping body is nearly still, and anything faster reads as a machine, not a lung.
      const breath = (Math.sin((now || 0) / 2000) > 0.2) ? 1 : 0;
      const cx = bx + ((bw - 8) >> 1);
      px(cx, y + 10 - breath, 8, sT - y - 11 + breath, shade(QLT, 0.10));       // the swell itself
      px(cx, y + 10 - breath, 8, 1, shade(QLT_LIT, -0.06));                     // lit crown
      px(cx - 1, y + 11 - breath, 1, sT - y - 12, shade(QLT, -0.10));           // the shoulders' shadow, west
      px(cx + 8, y + 11 - breath, 1, sT - y - 12, QLT_DK);                        // ...and east
      px(cx + 1, sT - 3, 6, 1, shade(QLT, -0.14));                              // the fold where the feet end
    };
    kit.bunkQuilt = bunkQuilt;

    F.bunk = (x, y, w, h, f) => {
      // BED (2x2) — v7, drawn FLAT, from above. v6 stood it up: a tall headboard, a tall footboard and
      // the bedding as flat frontal bands between them, so it read as a framed picture leaning against
      // the wall rather than a bed lying on the deck. Andrew rejected it outright, and the diagnosis is
      // the same one that condemned the tables — the station camera looks DOWN, so a bed is a big
      // horizontal SURFACE with a short south face and legs under it, not an elevation.
      //
      // That also happens to be the Minecraft read he asked for, which is no coincidence: that bed is
      // legible because it is a flat top plane in two blocks — WHITE pillow at the head, RED quilt over
      // the rest — inside a thin timber rim, with four stubby corner posts. No headboard at all. The
      // frame is trim, never the subject; v6 gave the frame nine rows of headboard and it ate the bed.
      //
      // The catalog id stays 'bunk': saved stations carry the type string, and retiring a type strands
      // an invisible obstacle in them (the v5 lane law). Only the LABEL is BED.
      const sT = y + h - 8, bx = x + 3, bw = w - 6;                        // south face top / bedding span
      shadow2(x + 1, y + h - 1, w - 2);
      // ---- FOUR CORNER POSTS. The south pair carries the contact; the north pair is a hint behind the
      // mattress, which is all you would see of them from above.
      for (const lx of [x + 1, x + w - 4]) {
        px(lx, y + 1, 3, 3, shade(WD, -0.30));                          // north posts, mostly hidden
        px(lx, y + h - 5, 3, 5, LINE);
        px(lx, y + h - 4, 3, 4, WD); px(lx, y + h - 4, 1, 4, WD_LIT); px(lx + 2, y + h - 4, 1, 4, WD_DK);
        keyEdge(lx, y + h - 4, 1, 3, 0.16); rimEdge(lx + 2, y + h - 4, 1, 3, 0.20);
        px(lx, y + h - 1, 3, 1, '#0a0d10');
      }
      underAO(x + 5, y + h - 3, w - 10, 2);
      // ---- THE BED, as one top plane inside a thin timber rim. Rim first, bedding painted inside it.
      px(x, y - 2, w, sT - y + 2, LINE);
      px(x + 1, y - 1, w - 2, sT - y, WD);
      px(x + 1, y - 1, w - 2, 1, WD_LIT); keyEdge(x + 2, y - 1, 10, 1, 0.24);   // the head rail, lit
      px(x + 1, y, w - 2, 1, shade(WD, 0.08));
      px(x + 1, y - 1, 1, sT - y, WD_LIT); px(x + w - 2, y - 1, 1, sT - y, WD_DK);
      rimEdge(x + w - 2, y, 1, sT - y - 1, 0.20);
      wear(x + 2, y - 1, w - 4, 3, 3, shade(WD, -0.18));
      // PILLOW at the head (north) — one block of near-white, plumped: lit crown, shaded skirt, and a
      // slept-in dent so it is not a card. Inset from the rim so the timber reads all the way round.
      // SIX rows, not seven, and the linen is knocked back off pure white. A pillow is roughly a quarter
      // of a bed; at seven rows of #dcd7c8 it took a third of the top plane and, being far and away the
      // brightest thing on the prop, read as a label stuck to the bedding rather than as bedding.
      chamf(bx, y + 1, bw, 6, LIN, 1);
      px(bx + 1, y + 1, bw - 2, 1, LIN_LIT); keyEdge(bx + 2, y + 1, 6, 1, 0.22);
      px(bx, y + 2, 1, 4, shade(LIN, 0.05)); px(bx + bw - 1, y + 2, 1, 4, LIN_DK);
      rimEdge(bx + bw - 1, y + 2, 1, 4, 0.16);
      px(bx + 4, y + 3, 9, 2, shade(LIN, -0.13));                       // the dent a head left
      px(bx + 5, y + 4, 7, 1, shade(LIN, -0.22));
      px(bx + 1, y + 6, bw - 2, 1, LIN_DK);                               // the pillow's own under-shade
      // QUILT over the rest, hem to the foot. The turned-down fold at the head is the one asymmetry.
      // SKIPPED while a body is dormant in the bed: world.js then draws the sleeper and calls drawOver()
      // to lay the quilt over it (see bunkQuilt). Empty bed = one call, exactly the old paint.
      if (!f.sleeper) bunkQuilt(x, y, w, h, false, 0);
      // ---- THE SOUTH FACE — the thickness of mattress and frame, seen edge-on under the top plane.
      // This band is what turns the plane into a solid object standing on legs. Paint the frame's face
      // FULL WIDTH first and hang the quilt over the middle of it: a first pass drew only the quilt's
      // span here, which left the outer 3px at each end as bare LINE and cut two black notches out of
      // the bottom corners of the bed.
      px(x, sT, w, 6, LINE);
      // the top plane's own outline row and this band's would otherwise stack into a 2px black gap
      // between the mattress and its face, which reads as a slot cut through the bed. One row of the
      // quilt's shade closes it, and doubles as the mattress edge's contact shadow.
      px(x + 1, sT - 1, w - 2, 1, shade(QLT_DK, -0.30));
      px(x + 1, sT + 1, w - 2, 4, WD);
      px(x + 1, sT + 1, w - 2, 1, WD_LIT); keyEdge(x + 2, sT + 1, 8, 1, 0.18);
      px(x + 1, sT + 2, 1, 3, WD_LIT); px(x + w - 2, sT + 2, 1, 3, WD_DK);
      rimEdge(x + w - 2, sT + 2, 1, 3, 0.20);
      px(bx, sT + 1, bw, 3, QLT_DK);                                      // the quilt hanging over the foot
      px(bx, sT + 1, bw, 1, shade(QLT, -0.08));
      px(bx + 1, sT + 4, bw - 2, 1, shade(QLT_DK, -0.44));              // its hem shadow on the rail
      px(x + 1, sT + 5, w - 2, 1, shade(WD_DK, -0.34));                 // floor-line AO under the rail
    };

    /* v5 RUG (4x3) — the station's biggest FLOOR DECAL. Zero rise, ever.
       The whole point of this prop is that it is IN the ground plane: no oblique body, no front face, no
       contact shadow. It's the largest walked-over surface in the game, so any 3D read here would make
       every agent that crosses it look like it is clipping through furniture.

       v4 was slate-on-slate — the same value and hue as the deck it lies on, so at station zoom it read as
       a patch of dirty floor rather than as textile. v5 fixes that with VALUE and MATERIAL, not with
       pattern: a warm oxblood wool against a cold deck, and the rug's read carried by pile and wear.

       Two rejected rounds are the reason it looks like this. The first (persian / brass / kilim) had bone
       highlights, saturated ochre and a hard bordered frame — decorative clip-art in a room whose entire
       palette is muted and matte, and it was rejected on sight. So v5 holds ONE narrow value band: nothing
       lighter than ~+8% or darker than ~-14% of its own base, no white, no second hue, no border teeth and
       no fringe ticks. The medallion is an OUTLINE at +8%, half-erased by the traffic path over it — a rug
       you notice the second time you look, which is what everything else in this station does. */
    const RUG_BASE = '#54332e', RUG_RIM = '#472b27';
    F.rug = (x, y, w, h, f) => {
      const INK = shade(RUG_BASE, -0.13), PALE = shade(RUG_BASE, 0.08);
      // the silhouette: soft corners and a bound rim. NOT a black outline — a rug has no lip to cast one,
      // and v4's near-black edge is half of why it read as a hole in the floor.
      px(x + 2, y, w - 4, h, RUG_RIM); px(x, y + 2, w, h - 4, RUG_RIM);
      px(x + 1, y + 1, 1, 1, RUG_RIM); px(x + w - 2, y + 1, 1, 1, RUG_RIM);
      px(x + 1, y + h - 2, 1, 1, RUG_RIM); px(x + w - 2, y + h - 2, 1, 1, RUG_RIM);
      rr(x + 2, y + 2, w - 4, h - 4, RUG_BASE);
      /* PILE — single-pixel fleck on a 3px stride whose phase is hashed per ROW. A regular stride (or the
         2px runs the first cut used) lines the flecks up into courses and the wool reads as brickwork.
         Integer coordinate hashing, no string keys: this is the one loop that runs over the whole 48x36
         footprint every frame, and PropSprites is already the heaviest thing in the frame. */
      for (let jy = 3; jy < h - 2; jy += 2) px(x + 2, y + jy, w - 4, 1, shade(RUG_BASE, -0.028));   // weft courses: the weave, almost subliminal
      const lit = shade(RUG_BASE, 0.035), dk = shade(RUG_BASE, -0.045);
      for (let jy = 2; jy < h - 2; jy++) {
        const phase = ((jy * 19349663) >>> 0) % 3;
        for (let ix = 2 + phase; ix < w - 2; ix += 3) {
          const n = ((ix * 73856093) ^ (jy * 2654435761)) >>> 0;
          if ((n & 7) > 1) continue;                         // ~1 pixel in 12 — grain, not polka dots
          px(x + ix, y + jy, 1, 1, (n & 8) ? lit : dk);
        }
      }
      // the ceiling strips, at a QUARTER of v4's contrast — on a decal this is the only depth cue there is,
      // and any more of it turns the rug back into a lit 3D slab.
      px(x + 3, y + 2, w - 6, 1, shade(RUG_BASE, 0.05));
      px(x + 3, y + h - 3, w - 6, 1, shade(RUG_BASE, -0.07));
      kit.ctx.globalAlpha = 0.5; px(x + 2, y + 3, 1, h - 6, shade(RUG_BASE, 0.04)); px(x + w - 3, y + 3, 1, h - 6, shade(RUG_BASE, -0.05)); kit.ctx.globalAlpha = 1;
      px(x + 4, y + 4, w - 8, 1, INK); px(x + 4, y + h - 5, w - 8, 1, INK);          // one quiet border line
      px(x + 4, y + 4, 1, h - 8, INK); px(x + w - 5, y + 4, 1, h - 8, INK);
      const cx = x + (w >> 1), cy = y + (h >> 1);
      kit.ctx.globalAlpha = 0.55; px(cx - 8, cy - 4, 16, 9, shade(RUG_BASE, 0.035)); kit.ctx.globalAlpha = 1;   // the medallion's washed field
      for (let d = 0; d <= 7; d++) {                                                 // ...and the lozenge, outline only
        const ww = 17 - d * 2, lx = cx - (ww >> 1), rx = cx + (ww >> 1) - 1;
        if (d === 7) { px(lx, cy - d, ww, 1, PALE); px(lx, cy + d, ww, 1, PALE); continue; }
        px(lx, cy - d, 1, 1, PALE); px(rx, cy - d, 1, 1, PALE);
        px(lx, cy + d, 1, 1, PALE); px(rx, cy + d, 1, 1, PALE);
      }
      px(cx - 2, cy - 1, 4, 3, PALE);
      // WEAR is what makes a rug read as lived-on, and here it also half-erases the motif on purpose.
      kit.ctx.globalAlpha = 0.13; px(x + 4, y + (h >> 1) - 3, w - 8, 7, '#0f1113'); kit.ctx.globalAlpha = 1;      // the walked path
      kit.ctx.globalAlpha = 0.09; px(x + w - 17, y + 5, 12, 6, '#d8cec0'); kit.ctx.globalAlpha = 1;               // a bleached corner
      wear(x + 4, y + 4, w - 8, h - 8, 14, shade(RUG_BASE, -0.14));
      // the frayed short ends, dithered IN the floor plane so they read as threads and never as a lip
      for (let jy = 2; jy < h - 2; jy++) if (((jy * 2654435761) >>> 0) & 1) { px(x - 1, y + jy, 1, 1, RUG_RIM); px(x + w, y + jy, 1, 1, RUG_RIM); }
    };

    /* SMALL RUG (3x3) — the RUG's discipline at a different loom.
       It keeps the three laws that stopped the 4x3's v4 reading as a patch of dirty floor — ZERO RISE (no
       oblique body, no front face, no contact shadow), ONE narrow value band (nothing past +8% / -14% of
       its own base), no white and no second hue — and changes everything that identifies it:

       - MATERIAL: a FLATWEAVE, not a pile. So the weave runs down the WARP (vertical ribs every 3px) where
         the 4x3 runs across the weft, and the surface carries slubs — 2px thread catches — instead of the
         4x3's 1-in-12 fleck. Two rugs beside each other must not share a grain.
       - MOTIF: a BANDED kilim (two chevron end-bands + a hooked centre diamond) where the 4x3 is one open
         field around a single lozenge medallion. A 36px square has no room for an open field.
       - HUE: tobacco ochre against the 4x3's oxblood. ⛔ The chroma dial caps EVERY warm hue at the same
         0.52 saturation (chromaOf, top of file), so authored saturation is not a lever between two warm
         props — HUE and VALUE are the only two that separate them, and this one is a stop lighter.
       Traffic runs the SHORT way across a mat, so the walked path is a vertical strip, not the 4x3's belt. */
    const RUGS_BASE = '#5a4526', RUGS_RIM = '#4b381f';
    F.rug_small = (x, y, w, h, f) => {
      const INK = shade(RUGS_BASE, -0.13), PALE = shade(RUGS_BASE, 0.08);
      // the bound rim: soft corners, and a tint of the wool itself — never a black outline. A rug has no
      // lip to cast one, and a near-black edge is what makes a decal read as a hole cut in the deck.
      px(x + 2, y, w - 4, h, RUGS_RIM); px(x, y + 2, w, h - 4, RUGS_RIM);
      px(x + 1, y + 1, 1, 1, RUGS_RIM); px(x + w - 2, y + 1, 1, 1, RUGS_RIM);
      px(x + 1, y + h - 2, 1, 1, RUGS_RIM); px(x + w - 2, y + h - 2, 1, 1, RUGS_RIM);
      rr(x + 2, y + 2, w - 4, h - 4, RUGS_BASE);
      for (let ix = 4; ix < w - 3; ix += 3) px(x + ix, y + 3, 1, h - 6, shade(RUGS_BASE, -0.03));   // the warp it was beaten onto
      for (let jy = 4; jy < h - 4; jy++) {                                    // slubs: thread catches, so it is cloth and not corduroy
        const n = ((jy * 2654435761) ^ 0x9e3779b9) >>> 0;
        if (n & 3) continue;
        px(x + 3 + (n % Math.max(1, w - 9)), y + jy, 2, 1, shade(RUGS_BASE, 0.04));
      }
      px(x + 3, y + 2, w - 6, 1, shade(RUGS_BASE, 0.05));                  // the ceiling strips, at a quarter of the
      px(x + 3, y + h - 3, w - 6, 1, shade(RUGS_BASE, -0.07));             // contrast a lit slab would take — on a
      kit.ctx.globalAlpha = 0.5;                                                 // decal this is the ONLY depth cue there is
      px(x + 2, y + 3, 1, h - 6, shade(RUGS_BASE, 0.04)); px(x + w - 3, y + 3, 1, h - 6, shade(RUGS_BASE, -0.05));
      kit.ctx.globalAlpha = 1;
      /* the two end bands. A chevron chain, PALE over INK, interlocked: one zigzag climbing the band and its
         mirror falling through it, which is the flatweave motif that costs the fewest pixels to read. */
      const chev = (by) => {
        for (let ix = 4; ix < w - 4; ix++) {
          const t = (ix - 4) % 6, d = t < 3 ? t : 6 - t;
          px(x + ix, by + d, 1, 1, PALE);
          px(x + ix, by + 4 - d, 1, 1, INK);
        }
      };
      chev(y + 4); chev(y + h - 9);
      const cx = x + (w >> 1), cy = y + (h >> 1);
      kit.ctx.globalAlpha = 0.55; px(cx - 5, cy - 3, 11, 7, shade(RUGS_BASE, 0.035)); kit.ctx.globalAlpha = 1;   // the diamond's washed field
      for (let d = 0; d <= 5; d++) {                                         // ...and the diamond, OUTLINE only
        const ww = 11 - d * 2, lx = cx - (ww >> 1), rx = cx + (ww >> 1);
        if (d === 5) { px(lx, cy - d, Math.max(1, ww), 1, PALE); px(lx, cy + d, Math.max(1, ww), 1, PALE); continue; }
        px(lx, cy - d, 1, 1, PALE); px(rx, cy - d, 1, 1, PALE);
        px(lx, cy + d, 1, 1, PALE); px(rx, cy + d, 1, 1, PALE);
      }
      px(cx - 7, cy, 2, 1, PALE); px(cx + 6, cy, 2, 1, PALE);                // the hooks that make it a kilim diamond
      px(cx, cy - 7, 1, 2, PALE); px(cx, cy + 6, 1, 2, PALE);
      px(cx - 1, cy - 1, 3, 3, INK);
      // WEAR — what makes a rug read as lived-on, and here it half-erases the motif on purpose.
      kit.ctx.globalAlpha = 0.12; px(cx - 4, y + 3, 9, h - 6, '#0f1113'); kit.ctx.globalAlpha = 1;                 // crossed the short way
      kit.ctx.globalAlpha = 0.08; px(x + 4, y + h - 13, 8, 7, '#d8cec0'); kit.ctx.globalAlpha = 1;                 // a bleached corner
      wear(x + 3, y + 3, w - 6, h - 6, 10, shade(RUGS_BASE, -0.14));
      // the frayed ends on the N/S edges (the 4x3 frays E/W), dithered IN the floor plane so they read as
      // threads and never as a lip.
      for (let ix = 2; ix < w - 2; ix++) if (((ix * 2654435761) >>> 0) & 1) { px(x + ix, y - 1, 1, 1, RUGS_RIM); px(x + ix, y + h, 1, 1, RUGS_RIM); }
    };

    /* LARGE RUG (5x5) — the biggest floor decal in the catalog, 60x60px, and the only prop an agent can be
       standing entirely inside. Same three laws as the other two rugs (zero rise, one narrow value band, no
       white / no second hue). What is its own:

       - MOTIF: CONCENTRIC FRAMES with corner brackets and an eight-point star, not a single medallion. At
         this size an open field is 3600px of flat wool, so the structure has to be the borders; the star is
         a lozenge outline crossed by a square outline, which is what a kilim star actually is.
       - EDGE: BOUND, not frayed. A rug this big is selvedged — a rolled 1px inner edge all the way round —
         where the small mat frays. No fringe anywhere on it.
       - GRAIN: pile fleck on a 4px stride against the 4x3's 3px, so no two rugs share a weave.
       - HUE: plum/aubergine (~336°, still inside chromaOf's warm band, so it grades like wool and not like
         cool machinery) — a stop DARKER than the oxblood 4x3, which is how a big rug stays ground.
       Two traffic paths cross it, not one: a rug you can walk around is a rug you walk over both ways. */
    const RUGL_BASE = '#3e2430', RUGL_RIM = '#331d28';
    F.rug_large = (x, y, w, h, f) => {
      const INK = shade(RUGL_BASE, -0.13), PALE = shade(RUGL_BASE, 0.08);
      px(x + 2, y, w - 4, h, RUGL_RIM); px(x, y + 2, w, h - 4, RUGL_RIM);
      px(x + 1, y + 1, 1, 1, RUGL_RIM); px(x + w - 2, y + 1, 1, 1, RUGL_RIM);
      px(x + 1, y + h - 2, 1, 1, RUGL_RIM); px(x + w - 2, y + h - 2, 1, 1, RUGL_RIM);
      rr(x + 2, y + 2, w - 4, h - 4, RUGL_BASE);
      const lit = shade(RUGL_BASE, 0.035), dk = shade(RUGL_BASE, -0.045);
      for (let jy = 3; jy < h - 3; jy++) {                                   // PILE — 4px stride, phase hashed per ROW:
        const phase = ((jy * 19349663) >>> 0) % 4;                           // a regular stride lines the fleck into
        for (let ix = 3 + phase; ix < w - 3; ix += 4) {                      // courses and the wool reads as brickwork
          const n = ((ix * 73856093) ^ (jy * 2654435761)) >>> 0;
          if ((n & 7) > 2) continue;
          px(x + ix, y + jy, 1, 1, (n & 8) ? lit : dk);
        }
      }
      px(x + 3, y + 3, w - 6, 1, shade(RUGL_BASE, -0.09));                 // the SELVEDGE: a rolled bound edge, the
      px(x + 3, y + h - 4, w - 6, 1, shade(RUGL_BASE, -0.09));             // one thing a big rug has that a mat doesn't
      px(x + 3, y + 4, 1, h - 8, shade(RUGL_BASE, -0.09)); px(x + w - 4, y + 4, 1, h - 8, shade(RUGL_BASE, -0.09));
      px(x + 4, y + 2, w - 8, 1, shade(RUGL_BASE, 0.05));                  // ceiling strips, quarter contrast
      px(x + 4, y + h - 3, w - 8, 1, shade(RUGL_BASE, -0.07));
      kit.ctx.globalAlpha = 0.5;
      px(x + 2, y + 4, 1, h - 8, shade(RUGL_BASE, 0.04)); px(x + w - 3, y + 4, 1, h - 8, shade(RUGL_BASE, -0.05));
      kit.ctx.globalAlpha = 1;
      const frame = (o, c) => {
        px(x + o, y + o, w - o * 2, 1, c); px(x + o, y + h - o - 1, w - o * 2, 1, c);
        px(x + o, y + o, 1, h - o * 2, c); px(x + w - o - 1, y + o, 1, h - o * 2, c);
      };
      frame(6, INK); frame(8, PALE); frame(14, INK);                         // the three quiet borders
      /* corner brackets, outline only — each is two 5px arms and a dark eye. They are what stops the space
         between the outer frames and the star reading as empty wool. */
      const bracket = (bx, by, dx, dy) => {
        for (let k = 0; k < 5; k++) { px(bx + dx * k, by, 1, 1, PALE); px(bx, by + dy * k, 1, 1, PALE); }
        px(bx + dx * 2, by + dy * 2, 1, 1, INK);
      };
      bracket(x + 16, y + 16, 1, 1); bracket(x + w - 17, y + 16, -1, 1);
      bracket(x + 16, y + h - 17, 1, -1); bracket(x + w - 17, y + h - 17, -1, -1);
      const cx = x + (w >> 1), cy = y + (h >> 1);
      kit.ctx.globalAlpha = 0.55; px(cx - 9, cy - 9, 19, 19, shade(RUGL_BASE, 0.035)); kit.ctx.globalAlpha = 1;  // the star's washed field
      for (let d = 0; d <= 8; d++) {                                         // the lozenge...
        const ww = 17 - d * 2, lx = cx - (ww >> 1), rx = cx + (ww >> 1);
        if (d === 8) { px(lx, cy - d, Math.max(1, ww), 1, PALE); px(lx, cy + d, Math.max(1, ww), 1, PALE); continue; }
        px(lx, cy - d, 1, 1, PALE); px(rx, cy - d, 1, 1, PALE);
        px(lx, cy + d, 1, 1, PALE); px(rx, cy + d, 1, 1, PALE);
      }
      px(cx - 6, cy - 6, 13, 1, INK); px(cx - 6, cy + 6, 13, 1, INK);        // ...crossed by the square: eight points
      px(cx - 6, cy - 6, 1, 13, INK); px(cx + 6, cy - 6, 1, 13, INK);
      px(cx - 2, cy - 2, 5, 5, shade(RUGL_BASE, 0.05)); px(cx - 1, cy - 1, 3, 3, INK);
      // WEAR — two crossing paths, and the star sits under both on purpose.
      kit.ctx.globalAlpha = 0.12; px(x + 4, cy - 5, w - 8, 11, '#0f1113'); kit.ctx.globalAlpha = 1;
      kit.ctx.globalAlpha = 0.08; px(cx - 4, y + 4, 9, h - 8, '#0f1113'); kit.ctx.globalAlpha = 1;
      kit.ctx.globalAlpha = 0.09; px(x + w - 21, y + 7, 14, 8, '#d8cec0'); kit.ctx.globalAlpha = 1;                // a bleached corner
      wear(x + 5, y + 5, w - 10, h - 10, 22, shade(RUGL_BASE, -0.14));
    };

    F.seatchair = (x, y, w, h, f) => {
      if (typeof IndustrialTextures !== 'undefined' && IndustrialTextures.chair(kit.ctx, x, y, w, h)) return nativeIs(Infinity);
      /* SEAT CHAIR (1x1) — the chair world.js draws at a workstation seat. NOT in the CATALOG, so the
         PLACEABLE chair prop (F.chair) keeps its shipped art untouched.
         ⛔ THIS IS F.chair's SILHOUETTE, PIXEL FOR PIXEL. Only the MATERIAL changed. Two rewrites failed
            before this: one baked the chair into the desk sprite (the sitter sorts a tile south, so the
            agent floated in front of a chair it could not sit in), and one gave it a solid 8x6 slab back
            that SWALLOWED THE SEATED AGENT'S HEAD. The shipped back is deliberately WAISTED — a narrow
            headrest bar clear of the shoulders, pinched at the lumbar — precisely so a body sitting in
            front of it still reads. That profile is load-bearing; do not 'improve' it into a slab.
         ⛔ Rows are F.chair's rows (pad y+3..y+7, column y+7..y+9, base y+10, casters y+11) because the
            sitter anchor is calibrated to them. */
      const r = RAMP.steel, s = MAT.seat;
      shadow2(x + 3, y + 10, 7);
      px(x + 2, y + 10, 8, 1, '#10161a');                          // star base — low and dark, hides under a body
      px(x + 3, y + 10, 6, 1, '#2a343c'); keyEdge(x + 3, y + 10, 3, 1, 0.16);
      px(x + 2, y + 9, 1, 1, '#242e35'); px(x + 9, y + 9, 1, 1, '#242e35');
      for (const cw of [x + 2, x + 5, x + 8]) px(cw, y + 11, 2, 1, '#1a1e22');   // casters
      px(x + 4, y + 7, 4, 3, s.ink);                               // gas-lift column
      px(x + 5, y + 7, 1, 3, '#8b959c'); px(x + 6, y + 7, 1, 3, '#5c666e');
      keyEdge(x + 5, y + 7, 1, 2, 0.20); rimEdge(x + 6, y + 7, 1, 3, 0.22);
      /* WAISTED BACK — the silhouette that lets a seated head read. */
      px(x + 4, y - 4, 4, 1, s.ink); px(x + 3, y - 3, 6, 1, s.ink);
      px(x + 2, y - 2, 8, 4, s.ink); px(x + 3, y + 2, 6, 1, s.ink);
      px(x + 4, y - 3, 4, 1, s.hi);                                // headrest bar
      keyEdge(x + 4, y - 3, 2, 1, 0.26);
      px(x + 3, y - 2, 6, 3, s.face);                              // shoulders
      px(x + 3, y - 2, 1, 3, s.lit); px(x + 8, y - 2, 1, 3, s.dk);
      rimEdge(x + 8, y - 2, 1, 3, 0.20);
      for (let j = 0; j < 3; j++) px(x + 4, y - 2 + j, 4, 1, shade(s.face, j % 2 ? -0.13 : 0.03));
      px(x + 4, y + 1, 4, 1, shade(s.face, -0.26));              // pinched lumbar
      /* SEAT PAD — silver where the shipped chair is teal. */
      px(x + 1, y + 3, 10, 5, s.ink);
      px(x + 2, y + 4, 8, 1, s.hi); px(x + 2, y + 4, 4, 1, s.sheen);
      keyEdge(x + 2, y + 4, 4, 1, 0.20);
      px(x + 2, y + 5, 8, 2, s.face);
      px(x + 2, y + 5, 1, 2, s.lit); px(x + 9, y + 5, 1, 2, s.dk);
      rimEdge(x + 9, y + 5, 1, 2, 0.18);
      px(x + 3, y + 6, 1, 1, s.dk); px(x + 8, y + 6, 1, 1, s.dk);  // seat stitches
      px(x + 2, y + 7, 8, 1, r.face); px(x + 2, y + 7, 3, 1, r.lit);
      px(x + 3, y + 8, 6, 1, r.dk);
      /* ARMRESTS last, so they read in FRONT of the pad. */
      px(x, y + 2, 2, 4, s.ink); px(x + 10, y + 2, 2, 4, s.ink);
      px(x, y + 3, 2, 1, shade(s.face, 0.14)); keyEdge(x, y + 3, 1, 1, 0.26);
      px(x, y + 4, 2, 1, shade(s.face, -0.18));
      px(x + 10, y + 3, 2, 1, shade(s.face, -0.04));
      px(x + 10, y + 4, 2, 1, s.dk); rimEdge(x + 10, y + 3, 1, 2, 0.22);
    };

    F.chair = (x, y, w, h, f) => {
      if (typeof IndustrialTextures !== 'undefined' && IndustrialTextures.chair(kit.ctx, x, y, w, h)) return nativeIs(Infinity);
      // CHAIR — the renderer draws this at EVERY agent's seat, so it appears more often than any other prop
      // on the station. It is therefore deliberately QUIET: no emissives, no accent LEDs, no bloom. Its only
      // job is to sit next to a workstation and never compete with it. v4 adds material (chrome stem, warm
      // crown / cold flank on the pad) and nothing louder.
      if (f && f.big) {   // command throne (kept branch)
        kit.ctx.globalAlpha = 0.22; px(x + 2, y + 9, 9, 2, '#000'); kit.ctx.globalAlpha = 1;
        chamf(x + 1, y - 1, 10, 6, '#3a1212', 2);                 // high wing back
        px(x + 2, y, 8, 4, '#5a2222'); px(x + 2, y, 8, 1, '#7a3030');
        keyEdge(x + 2, y, 4, 1, 0.24); rimEdge(x + 9, y + 1, 1, 3, 0.18);
        px(x + 3, y + 1, 1, 3, '#6a2a2a'); px(x + 8, y + 1, 1, 3, '#481a1a');  // bolster shading
        px(x + 5, y - 1, 2, 1, '#8a3a3a');                        // headrest
        px(x + 2, y + 4, 8, 6, '#3a1616');
        px(x + 3, y + 5, 6, 2, '#4e1e1e'); px(x + 3, y + 5, 6, 1, '#5e2626');  // seat cushion
        px(x + 4, y + 6, 1, 1, '#3a1414'); px(x + 7, y + 6, 1, 1, '#3a1414');  // tuft buttons
        px(x + 1, y + 4, 2, 5, '#4a1c1c'); px(x + 9, y + 4, 2, 5, '#4a1c1c');  // armrests
        px(x + 1, y + 4, 2, 1, '#5e2626'); px(x + 9, y + 4, 2, 1, '#5e2626');
        px(x + 1, y + 8, 2, 1, '#320e0e'); px(x + 9, y + 8, 2, 1, '#320e0e');
        px(x + 2, y + 8, 1, 1, '#5a1a14');                            // armrest stud, dark — a chair has no console
        px(x + 9, y + 5, 1, 2, '#1c0a0a');
        bloom(x + 9, y + 5, 1, 2, ACC.alert, 0.16);                   // steady piping glow, no fake power heartbeat
        px(x + 5, y + 2, 2, 1, '#8a6a2a'); px(x + 5, y + 2, 1, 1, '#b8924a');      // gold trim
        px(x + 5, y + 10, 2, 1, '#1c0a0a');
        return;
      }
      const r = RAMP.steel;
      shadow2(x + 3, y + 10, 7);                                  // blocks:true — a real solid, real contact
      // star base: arm bar + casters. Kept low and dark so it disappears under a seated body.
      px(x + 2, y + 10, 8, 1, '#10161a');
      px(x + 3, y + 10, 6, 1, '#2a343c'); keyEdge(x + 3, y + 10, 3, 1, 0.16);
      px(x + 2, y + 9, 1, 1, '#242e35'); px(x + 9, y + 9, 1, 1, '#242e35');   // NW/NE arm tips
      for (const cw of [x + 2, x + 5, x + 8]) px(cw, y + 11, 2, 1, '#1a1e22');   // casters
      // chrome gas-lift column: warm west / cold east, matching the stool
      px(x + 4, y + 7, 4, 3, LINE);
      px(x + 5, y + 7, 1, 3, '#54616a'); px(x + 6, y + 7, 1, 3, '#39434b');
      keyEdge(x + 5, y + 7, 1, 2, 0.20); rimEdge(x + 6, y + 7, 1, 3, 0.22);
      // BACKREST — a WAISTED mesh back, not a slab. At 12px the PROFILE is the only thing that says
      // "chair" rather than "small appliance": a headrest bar clear of the shoulders, then a pinch at
      // the lumbar. Legibility bought from silhouette costs no brightness, so the prop stays quiet.
      px(x + 4, y - 4, 4, 1, LINE); px(x + 3, y - 3, 6, 1, LINE);
      px(x + 2, y - 2, 8, 4, LINE); px(x + 3, y + 2, 6, 1, LINE);
      px(x + 4, y - 3, 4, 1, shade(r.face, 0.16));              // headrest bar
      keyEdge(x + 4, y - 3, 2, 1, 0.26);
      px(x + 3, y - 2, 6, 3, r.face);                             // shoulders — the widest span
      px(x + 3, y - 2, 1, 3, shade(r.face, 0.12)); px(x + 8, y - 2, 1, 3, r.dk);
      rimEdge(x + 8, y - 2, 1, 3, 0.20);
      for (let j = 0; j < 3; j++)                                 // mesh weave, alternating rows
        px(x + 4, y - 2 + j, 4, 1, shade(r.face, j % 2 ? -0.13 : 0.03));
      px(x + 4, y + 1, 4, 1, shade(r.face, -0.26));             // pinched waist = the lumbar read
      // seat pad, middle-south — stays visible under a seated agent
      px(x + 1, y + 3, 10, 5, LINE);
      px(x + 2, y + 4, 8, 1, '#4a8a82'); px(x + 2, y + 4, 4, 1, '#5aa89c');
      keyEdge(x + 2, y + 4, 4, 1, 0.20);
      px(x + 2, y + 5, 8, 2, '#2f6a62');
      px(x + 2, y + 5, 1, 2, '#4a8a82'); px(x + 9, y + 5, 1, 2, '#26554e');
      rimEdge(x + 9, y + 5, 1, 2, 0.18);
      px(x + 3, y + 6, 1, 1, '#26554e'); px(x + 8, y + 6, 1, 1, '#26554e');   // seat stitches (kept)
      px(x + 2, y + 7, 8, 1, r.face); px(x + 2, y + 7, 3, 1, r.lit);          // front lip
      px(x + 3, y + 8, 6, 1, r.dk);                                          // rounded skirt
      // ARMRESTS — the second tell, and the cheapest one: two nubs breaking the outline east and west,
      // riding just above the seat. Drawn last so they read as in FRONT of the pad, not sunk into it.
      px(x, y + 2, 2, 4, LINE); px(x + 10, y + 2, 2, 4, LINE);
      px(x, y + 3, 2, 1, shade(r.face, 0.14)); keyEdge(x, y + 3, 1, 1, 0.26);   // west arm takes the key
      px(x, y + 4, 2, 1, shade(r.face, -0.18));
      px(x + 10, y + 3, 2, 1, shade(r.face, -0.04));            // east arm sits in shade
      px(x + 10, y + 4, 2, 1, r.dk); rimEdge(x + 10, y + 3, 1, 2, 0.22);
    };

    /* ---- CHAIR, TURNED. The south view spends its silhouette on WIDTH (shoulders, armrests out, a
       wide pad); a chair seen from the side has none of that to spend, so the profile is carried by
       three horizontal BREAKS stacked against one vertical: a thin raked back at the tail, the seat
       plane running out from it, and the armrest bar floating above that plane on a post. Draw any of
       those as a filled block and the whole thing collapses into a lump — the gaps ARE the chair.
       Rows are held in lockstep with F.chair (pad top y+4, front lip y+7, column y+7..y+9, base y+10,
       casters y+11) so a turned chair stands at exactly the same height as an unturned one beside it.
       WEST (r=1) is this view mirrored — px()'s LSWAP re-lights it, so the key stays high-west. */
    F['chair:e'] = (x, y, w, h, f) => {
      if (typeof IndustrialTextures !== 'undefined' && IndustrialTextures.chair(kit.ctx, x, y, w, h, 'e')) return nativeIs(Infinity);
      const r = RAMP.steel;
      shadow2(x + 3, y + 10, 7);
      // star base in profile: the arms fore-and-aft read as one low bar, casters under its ends
      px(x + 2, y + 10, 8, 1, '#10161a');
      px(x + 3, y + 10, 6, 1, '#2a343c'); keyEdge(x + 3, y + 10, 3, 1, 0.16);
      px(x + 2, y + 9, 1, 1, '#242e35'); px(x + 9, y + 9, 1, 1, '#242e35');
      for (const cw of [x + 2, x + 5, x + 8]) px(cw, y + 11, 2, 1, '#1a1e22');
      // gas-lift column, west of the seat's midpoint (the seat runs east off the back)
      px(x + 4, y + 7, 4, 3, LINE);
      px(x + 5, y + 7, 1, 3, '#54616a'); px(x + 6, y + 7, 1, 3, '#39434b');
      keyEdge(x + 5, y + 7, 1, 2, 0.20); rimEdge(x + 6, y + 7, 1, 3, 0.22);
      /* THE BACK — one RAKED mass from crown to seat, silhouette first, fills after. The first draft
         stacked a proud headrest block on a thin straight post and the profile read as a CISTERN ON A
         BOWL: what says "office chair" from the side is the RAKE — the crown hangs a step further
         west every row up, and the foot tucks into the seat ink with no gap. Height stays in lockstep
         with F.chair (crown y-4, foot at the pad). */
      px(x + 3, y - 4, 4, 1, LINE);                               // crown, eased a px at each end
      px(x + 2, y - 3, 6, 1, LINE);
      px(x + 2, y - 2, 6, 2, LINE);
      px(x + 3, y + 0, 5, 2, LINE);
      px(x + 4, y + 2, 4, 1, LINE);                               // lumbar foot, tucked into the seat ink
      px(x + 3, y - 3, 4, 1, r.lit); keyEdge(x + 3, y - 3, 3, 1, 0.28);   // the crown catches the strip
      px(x + 3, y - 2, 4, 2, shade(r.face, -0.04));             // mesh, edge-on — a full slab, not a stalk
      px(x + 3, y - 2, 1, 2, shade(r.face, 0.12)); keyEdge(x + 3, y - 2, 1, 2, 0.18);
      px(x + 6, y - 2, 1, 2, r.dk); rimEdge(x + 6, y - 2, 1, 2, 0.20);
      px(x + 4, y + 0, 3, 1, shade(r.face, -0.10));             // weave row
      px(x + 4, y + 0, 1, 1, shade(r.face, 0.06)); px(x + 6, y + 0, 1, 1, shade(r.dk, 0.04));
      px(x + 4, y + 1, 3, 1, shade(r.face, -0.26));             // lumbar pinch
      /* THE FAR ARMREST, behind the seat plane. The camera looks down, so the far arm rides HIGH and
         dark and the near arm LOW and lit, with the seat plane between them — that pair of offset
         rails IS the side view. It stops a px short of the seat's front: arms never reach the knees. */
      px(x + 5, y + 1, 6, 2, LINE);
      px(x + 6, y + 1, 4, 1, shade(r.face, -0.18));
      px(x + 6, y + 2, 4, 1, shade(r.dk, -0.06));
      /* THE SEAT — its top plane running east off the back, still the biggest patch of colour, and
         its east END is the seat's FRONT: below it the profile stays OPEN down to the base, because
         the daylight under the knees is the thing that makes it furniture. */
      px(x + 3, y + 3, 9, 5, LINE);
      px(x + 4, y + 3, 7, 1, '#4a8a82'); px(x + 4, y + 3, 4, 1, '#5aa89c');
      keyEdge(x + 4, y + 3, 3, 1, 0.20);
      px(x + 4, y + 4, 7, 2, '#2f6a62');
      px(x + 4, y + 4, 1, 2, '#4a8a82'); px(x + 10, y + 4, 1, 2, '#26554e');
      rimEdge(x + 10, y + 3, 1, 3, 0.22);
      px(x + 6, y + 5, 1, 1, '#26554e'); px(x + 9, y + 5, 1, 1, '#26554e');   // seat stitches
      px(x + 4, y + 6, 7, 1, r.face); px(x + 4, y + 6, 3, 1, r.lit);          // front lip
      px(x + 5, y + 7, 5, 1, r.dk);                                           // rounded skirt
      /* THE NEAR ARMREST last, so it reads in FRONT of the pad — the LIGHT rail against the far one's
         dark, and with both drawn the profile can never collapse into one grey mass. */
      px(x + 4, y + 5, 7, 2, LINE);
      px(x + 5, y + 5, 5, 1, r.lit); keyEdge(x + 5, y + 5, 3, 1, 0.30);
      px(x + 5, y + 6, 5, 1, shade(r.face, -0.10));
      px(x + 9, y + 5, 1, 2, r.dk); rimEdge(x + 9, y + 5, 1, 2, 0.22);
    };

    /* ---- CHAIR FROM BEHIND. The one back view worth authoring in the whole catalog: a chair pushed
       up to a desk, or one with a body sitting in it, genuinely is seen from behind. It is the south
       view's silhouette with the FRONT taken away — no pad plane, no armrest tops, no stitching — so
       what is left has to be the back's outer SHELL: one continuous surface, seamed down the spine,
       with the pad's rear edge showing under it. ⛔ A back is the emptiest surface a prop owns: give it
       ONE organising shape and keep every mark touching it, or the marks read as glyphs. */
    F['chair:n'] = (x, y, w, h, f) => {
      if (typeof IndustrialTextures !== 'undefined' && IndustrialTextures.chair(kit.ctx, x, y, w, h, 'n')) return nativeIs(Infinity);
      const r = RAMP.steel;
      shadow2(x + 3, y + 10, 7);
      px(x + 2, y + 10, 8, 1, '#10161a');
      px(x + 3, y + 10, 6, 1, '#2a343c'); keyEdge(x + 3, y + 10, 3, 1, 0.16);
      px(x + 2, y + 9, 1, 1, '#242e35'); px(x + 9, y + 9, 1, 1, '#242e35');
      for (const cw of [x + 2, x + 5, x + 8]) px(cw, y + 11, 2, 1, '#1a1e22');
      px(x + 4, y + 7, 4, 3, LINE);
      px(x + 5, y + 7, 1, 3, '#54616a'); px(x + 6, y + 7, 1, 3, '#39434b');
      keyEdge(x + 5, y + 7, 1, 2, 0.20); rimEdge(x + 6, y + 7, 1, 3, 0.22);
      // the pad, seen from behind: only its rear edge and underside are left
      px(x + 1, y + 3, 10, 5, LINE);
      px(x + 2, y + 4, 8, 2, shade('#2f6a62', -0.22));           // upholstery in its own shadow
      px(x + 2, y + 4, 8, 1, shade('#4a8a82', -0.26));
      px(x + 2, y + 6, 8, 1, r.dk); px(x + 3, y + 7, 6, 1, shade(r.dk, -0.30));
      // the SHELL: same waisted outline as the front, but a solid moulded back instead of mesh
      px(x + 4, y - 4, 4, 1, LINE); px(x + 3, y - 3, 6, 1, LINE);
      px(x + 2, y - 2, 8, 4, LINE); px(x + 3, y + 2, 6, 1, LINE);
      px(x + 4, y - 3, 4, 1, shade(r.face, 0.10));               // headrest bar, dimmer than its front
      keyEdge(x + 4, y - 3, 2, 1, 0.20);
      px(x + 3, y - 2, 6, 3, shade(r.face, -0.10));
      px(x + 3, y - 2, 1, 3, shade(r.face, 0.04)); px(x + 8, y - 2, 1, 3, shade(r.dk, 0.06));
      rimEdge(x + 8, y - 2, 1, 3, 0.20);
      px(x + 5, y - 2, 2, 3, shade(r.face, -0.02));              // the shell's crowned spine
      px(x + 5, y + 1, 2, 1, shade(r.face, -0.30));
      px(x + 4, y + 1, 4, 1, shade(r.face, -0.26));              // lumbar pinch
      px(x + 4, y + 2, 4, 1, shade(r.dk, -0.10));                // the mounting bracket under it
      // armrests from behind: their far ends only, breaking the outline east and west
      px(x, y + 2, 2, 4, LINE); px(x + 10, y + 2, 2, 4, LINE);
      px(x, y + 3, 2, 1, shade(r.face, 0.06)); keyEdge(x, y + 3, 1, 1, 0.22);
      px(x, y + 4, 2, 1, shade(r.face, -0.24));
      px(x + 10, y + 3, 2, 1, shade(r.face, -0.14));
      px(x + 10, y + 4, 2, 1, r.dk); rimEdge(x + 10, y + 3, 1, 2, 0.22);
    };

    /* ============ TABLES (2026-07-26) ============
       The catalog had big hero surfaces (holotable, wartable, bar, bench) and nothing in between, so
       every small object — a plasma globe, a lava lamp, a terrarium — had to be parked on the deck,
       where it reads as litter. These three exist to be SAT ON: each carries `surface: true`, and a
       prop whose catalog row says `mount: 'surface'` may be placed on their tiles.

       THE ONE RULE THAT MAKES STACKING WORK: every table presents its top plane at the SAME height,
       SURFACE_RISE px above the floor line, so a mounted prop is drawn by shifting it up one constant
       and lands convincingly on ANY table. If you author a new table, its top face must straddle that
       plane — otherwise objects float above it or sink into it. There is no per-table offset and there
       should never be one: the moment tables disagree on height, every mounted prop needs a lookup. */
    /* THE THREE TABLES ARE DRAWN TOP-DOWN. v6 drew all three EDGE-ON — you saw the front lip of the
       top as a 3-4px band with legs under it, which is the view you get standing at eye level beside a
       table. This station is TOP-BIAS OBLIQUE: the camera looks DOWN, so a table's whole subject is its
       TOP SURFACE, drawn as a foreshortened plane, with only a short thickness and legs beneath it.
       Andrew rejected all three on exactly this ("set up as if you're looking at it at eye level, which
       you're not") and approved the crate and the bar, both of which lead with a big top plane — as do
       desk and couch. So this is v3's locked projection law, which v6 had quietly broken.

       THE LAYOUT IS FORCED, so all three share it. SURFACE_RISE pins 'top' (= y+3 at h:1) to the plane a
       mounted prop is seated on, and that plane has to be the top surface's NEAR EDGE — put it anywhere
       else and everything standing on a table floats or sinks. Working back from that:
           top-8 .. top      the top surface, 9 rows, foreshortened
           top+1 .. top+2    the top's own THICKNESS — the slab edge
           top+3 .. top+8    the legs, with BARE DECK between them
       A first attempt at this projection let the top plane run down to y+6 and drew the legs behind it,
       which left 3px leg stubs and all three tables read as solid BOXES. A table is a plane held UP;
       if you cannot see daylight under it, it is a crate. */
    F.sidetable = (x, y, w, h, f) => {
      // 1x1 SIDE TABLE — the "put ONE thing here" surface. It is a small four-legged square table, and
      // it got here by elimination: a ROUND PEDESTAL cannot be drawn at this size. A disc on a stem over
      // a foot is a GOBLET, and three passes proved it — flattening the disc, narrowing the stem and
      // shrinking the foot each helped and none of them fixed it, because the silhouette itself is the
      // problem, not its shading. Four legs at the corners is unambiguous at any size. It still reads
      // apart from the other two instantly: it is the only table that is as deep as it is wide.
      const top = y + h - 1 - SURFACE_RISE;                                  // = y+3 at h:1
      const WD = '#63513a', WD_LIT = '#8a7154', WD_DK = '#382c1f';
      shadow2(x + 2, y + h - 1, 8);
      for (const lx of [x + 2, x + w - 4]) {                                 // rear pair, behind the top
        px(lx, top - 1, 2, 5, shade(WD, -0.26)); rimEdge(lx, top - 1, 1, 4, 0.16);
      }
      for (const lx of [x + 1, x + w - 3]) {                                 // front pair
        px(lx, top + 1, 2, 7, LINE);
        px(lx, top + 1, 1, 7, WD_LIT); px(lx + 1, top + 1, 1, 7, WD_DK);
        keyEdge(lx, top + 1, 1, 5, 0.16); rimEdge(lx + 1, top + 2, 1, 5, 0.18);
        px(lx, y + h - 1, 2, 1, '#0a0d10');
      }
      px(x + 3, top + 5, w - 6, 1, WD_DK);                                   // a stretcher between the legs
      // THE TOP as a foreshortened plane with chamfered corners, near edge at 'top'
      chamf(x, top - 6, w, 9, LINE, 2);
      chamf(x + 1, top - 5, w - 2, 7, WD, 1);
      px(x + 2, top - 5, w - 4, 1, WD_LIT); keyEdge(x + 2, top - 5, 4, 1, 0.26);   // lit back edge
      px(x + 1, top - 3, 1, 4, shade(WD, 0.10)); px(x + w - 2, top - 3, 1, 4, WD_DK);
      rimEdge(x + w - 2, top - 3, 1, 4, 0.20);
      px(x + 2, top - 1, w - 4, 1, shade(WD, -0.20));                      // the near half falls off
      px(x + 3, top - 4, 5, 1, shade(WD, 0.08));                           // a little grain
      px(x + 2, top, w - 4, 1, WD_DK);                                       // the top's THICKNESS
      px(x + 2, top + 1, w - 4, 1, shade(WD_DK, -0.44));
    };

    F.loungetable = (x, y, w, h, f) => {
      // 2x1 low COFFEE TABLE — a GLASS top you look down THROUGH, over a steel frame and a real shelf.
      // Drawn top-down the glass finally earns its keep: the shelf reads THROUGH the pane, a cue no
      // edge-on 4px band could ever carry. The pane is painted at alpha over everything beneath it.
      // Keep the surround to a 1px outline: a heavy LINE border round a dark translucent field is a
      // SCREEN, and that is what the first top-down pass produced.
      const r = RAMP.steel, top = y + h - 1 - SURFACE_RISE;
      const GLS = '#4a5c6e', GLS_LIT = '#a8bccb';
      shadow2(x + 1, y + h - 1, w - 2);
      // LEGS — four, and they must read. Front pair lit, rear pair cool and thinner. Bare deck between.
      for (const lx of [x + 2, x + w - 5]) {                                 // rear pair, up behind the top
        px(lx + 1, top + 1, 2, 6, shade(r.face, -0.24)); rimEdge(lx + 1, top + 1, 1, 5, 0.16);
      }
      for (const lx of [x + 1, x + w - 4]) {                                 // front pair
        px(lx, top + 3, 3, 6, LINE);
        px(lx, top + 3, 1, 6, r.lit); px(lx + 1, top + 3, 2, 6, r.dk);
        rimEdge(lx + 2, top + 3, 1, 5, 0.18);
        px(lx, y + h - 2, 3, 1, r.ao);
        kit.ctx.globalAlpha = 0.30; px(lx - 1, y + h - 1, 5, 1, '#000'); kit.ctx.globalAlpha = 1;
      }
      // UNDER-SHELF spanning between the legs, seen through the glass
      px(x + 4, top - 2, w - 8, 4, shade(r.face, -0.30));
      px(x + 4, top - 2, w - 8, 1, shade(r.face, 0.10));
      px(x + 7, top - 1, 7, 1, '#5d6b63'); px(x + 7, top - 1, 4, 1, '#7a8a80');   // two datapads on it
      px(x + 8, top, 6, 1, '#4a5a66'); px(x + 8, top, 3, 1, '#647686');
      // THE PANE — translucent, so everything above survives underneath. That IS the glass.
      kit.ctx.globalAlpha = 0.58;
      px(x + 1, top - 8, w - 2, 9, GLS);
      kit.ctx.globalAlpha = 1;
      px(x + 1, top - 9, w - 2, 1, LINE); px(x + 1, top + 1, w - 2, 1, LINE);
      px(x, top - 8, 1, 9, LINE); px(x + w - 1, top - 8, 1, 9, LINE);
      px(x + 1, top - 8, w - 2, 1, GLS_LIT); keyEdge(x + 2, top - 8, 10, 1, 0.30);   // bright leading edge
      px(x + 1, top, w - 2, 1, shade(GLS_LIT, -0.40));                     // the near edge, dimmer
      px(x + 1, top - 7, 1, 7, shade(GLS_LIT, -0.30)); px(x + w - 2, top - 7, 1, 7, shade(GLS, -0.34));
      rimEdge(x + w - 2, top - 7, 1, 7, 0.22);
      for (let i = 0; i < 5; i++) px(x + 3 + i, top - 7 + i, 7 - i, 1, shade(GLS_LIT, -0.18 - i * 0.07));  // specular
      // the pane's own THICKNESS below the near edge
      px(x + 2, top + 2, w - 4, 1, shade(GLS, -0.44));
    };

    F.longtable = (x, y, w, h, f) => {
      // 3x1 REFECTORY table — heavy warm timber on FOUR corner legs. Drawn top-down, so the subject is
      // a broad PLANKED TABLETOP with the frame reading underneath it. The plank seams run the length
      // of the boards, which top-down means ACROSS the table — the clearest single tell that the
      // projection actually changed, since the edge-on version ran them the other way.
      // ⛔ IT HAD TWO A-FRAME TRESTLES AND THEY DO NOT SURVIVE A TURN (Andrew, 2026-08-17: "awful side
      //    angle"). Turned side-on, a pair of trestles stacks into ONE centred post and the table reads
      //    as a pedestal monolith. Four legs at the corners are the one frame that reads the same from
      //    every facing: two under the near edge, two behind the plane, daylight between them.
      const WD = '#5c4732', WD_LIT = '#7a6044', WD_DK = '#3a2c1e';
      const top = y + h - 1 - SURFACE_RISE;
      shadow2(x + 2, y + h - 1, w - 4);
      for (const lx of [x + 3, x + w - 6]) {                                 // REAR pair, up behind the top
        px(lx, top + 1, 3, 6, shade(WD, -0.30)); rimEdge(lx + 2, top + 1, 1, 5, 0.14);
      }
      for (const lx of [x + 2, x + w - 5]) {                                 // FRONT pair, under the near edge
        px(lx, top + 3, 3, 6, LINE);
        px(lx, top + 3, 1, 6, WD_LIT); px(lx + 1, top + 3, 2, 6, WD_DK);
        keyEdge(lx, top + 3, 1, 4, 0.16); rimEdge(lx + 2, top + 4, 1, 4, 0.18);
        kit.ctx.globalAlpha = 0.30; px(lx - 1, y + h - 1, 5, 1, '#000'); kit.ctx.globalAlpha = 1;
      }
      px(x + 5, top + 6, w - 10, 1, WD_DK);                                  // stretcher down the length
      px(x + 5, top + 6, 5, 1, shade(WD_DK, 0.16));
      px(x + 5, top + 7, w - 10, 1, shade(WD_DK, -0.40));
      // THE TABLETOP as a foreshortened plane: 9 rows deep, back edge lit, near edge falling into shade
      px(x - 1, top - 9, w + 2, 11, LINE);
      px(x, top - 8, w, 9, WD);
      px(x, top - 8, w, 1, WD_LIT); keyEdge(x + 1, top - 8, 11, 1, 0.26);
      px(x, top - 7, w, 1, shade(WD, 0.16));                               // the far half takes the key
      px(x, top - 1, w, 1, shade(WD, -0.16));                              // the near half falls off
      px(x, top, w, 1, shade(WD, -0.30));
      px(x, top - 8, 1, 9, WD_LIT); px(x + w - 1, top - 8, 1, 9, WD_DK);
      rimEdge(x + w - 1, top - 7, 1, 8, 0.20);
      for (const sy of [top - 5, top - 2]) {                                 // plank seams, running ACROSS
        px(x, sy, w, 1, shade(WD, -0.40));
        px(x, sy + 1, w, 1, shade(WD, 0.12));                              // the next board's lit lip
      }
      for (let i = 0; i < 6; i++) {                                          // grain, clamped to the top
        const gx = x + 2 + i * 7; if (gx + 4 <= x + w) px(gx, top - 7 + (i % 3) * 3, 4, 1, shade(WD, 0.08));
      }
      px(x, top + 1, w, 1, WD_DK);                                           // the top's THICKNESS, near edge
      px(x + 1, top + 2, w - 2, 1, shade(WD_DK, -0.44));
    };
    /* ---- TABLES, TURNED. A table is the one family whose footprint genuinely IS its plan: the box is
       the TOP SURFACE seen from above, so a 3×1 trestle turned really is a 1×3 one and things stand on
       it accordingly. These views are therefore drawn for the SWAPPED box (footprintAt re-tiles any
       `surface: true` prop), and the whole job is that the top plane now RECEDES instead of running
       across: it gets deep, the near edge stays pinned to the SURFACE_RISE plane so mounted props
       still land on it, and only the NEAR trestle/legs are visible — the far pair is behind the plane,
       which is exactly what a table looks like from here. Both side facings are the same picture, so
       only one is offered (SIDE_SYMMETRIC): an R key that changes nothing is the same lie as a view
       that draws nothing. */
    F['loungetable:e'] = (x, y, w, h, f) => {
      // 1×2 deep COFFEE TABLE — the glass-over-steel table, receding. Two drafts failed the same way:
      // lit at the far edge it was a NOTICEBOARD, and with the under-shelf drawn full-bleed the pane
      // was a CABINET FRONT with the datapads for shelves. Glass only reads as glass when the DECK
      // SURVIVES THROUGH IT: the shelf is an inset plate floating under the middle of the pane with
      // clear margins all round, the pane itself is a half-alpha tint, and the west rail carries the
      // key end to end the way every receding plane here is lit.
      const r = RAMP.steel, top = y + h - 1 - SURFACE_RISE;
      const GLS = '#4a5c6e', GLS_LIT = '#a8bccb';
      const D = top - (y + 1);                                               // the pane's depth in rows
      shadow2(x + 1, y + h - 1, w - 2);
      kit.ctx.globalAlpha = 0.20; px(x + w + 1, y + 3, 2, D + 4, '#000'); kit.ctx.globalAlpha = 1;
      for (const lx of [x + 1, x + w - 4]) {                                 // NEAR pair, under the near edge
        px(lx, top + 3, 3, 6, LINE);
        px(lx, top + 3, 1, 6, r.lit); px(lx + 1, top + 3, 2, 6, r.dk);
        rimEdge(lx + 2, top + 3, 1, 5, 0.18);
        px(lx, y + h - 2, 3, 1, r.ao);
        kit.ctx.globalAlpha = 0.30; px(lx - 1, y + h - 1, 5, 1, '#000'); kit.ctx.globalAlpha = 1;
      }
      // UNDER-SHELF — an inset plate under the middle of the pane, never a full-bleed interior
      px(x + 2, top - D + 6, w - 4, D - 10, shade(r.face, -0.30));
      px(x + 2, top - D + 6, w - 4, 1, shade(r.face, 0.08));
      px(x + 4, top - D + 8, 4, 2, '#5d6b63'); px(x + 4, top - D + 8, 2, 1, '#6d7d74');   // one datapad on it
      // THE PANE — a half-alpha tint a px proud of its tile each side, so deck texture rides through
      kit.ctx.globalAlpha = 0.50;
      px(x, top - D, w, D + 1, GLS);
      kit.ctx.globalAlpha = 1;
      px(x, top - D - 1, w, 1, LINE); px(x, top + 1, w, 1, LINE);            // eased corners for free:
      px(x - 1, top - D, 1, D + 1, LINE); px(x + w, top - D, 1, D + 1, LINE); // the rows stop a px short
      px(x + 1, top - D, w - 2, 1, shade(GLS_LIT, -0.18));                 // far edge, present but QUIET
      px(x, top - D + 1, 1, D - 1, GLS_LIT);                                 // THE WEST RAIL — lit end to end
      keyEdge(x, top - D + 1, 1, Math.min(8, D - 1), 0.30);
      px(x + w - 1, top - D + 1, 1, D - 1, shade(GLS, -0.34));
      rimEdge(x + w - 1, top - D + 3, 1, D - 3, 0.22);
      px(x + 1, top, w - 2, 1, shade(GLS_LIT, -0.40));                     // the near edge, dimmer
      for (let i = 0; i < 6; i++)                                            // the SPECULAR WEDGE — the south view's
        px(x + 1, top - D + 2 + i, 7 - i, 1, shade(GLS_LIT, -0.16 - i * 0.06));   // glass cue, swept down the lit rail
      px(x + 2, top - 5, 3, 1, shade(GLS_LIT, -0.34));                     // a second, smaller catch near the foot
      px(x + 1, top + 2, w - 2, 1, shade(GLS, -0.44));                     // the pane's own thickness
    };

    F['longtable:e'] = (x, y, w, h, f) => {
      // 1×3 deep REFECTORY table — one long PLANKED board running away from you, on the near pair of legs.
      // Same law as the coffee table above: the first pass keyEdged the far end and the board read as
      // a PLANK LEANING ON THE WALL. The receding read is carried by three things — the west rail lit
      // end to end, chamfered board ENDS (a plank is square, a tabletop is eased), and the contact
      // shadow down the east flank. The board also sits 2px proud of its tile each side: a table is
      // wider than a walk lane, and the extra width is what keeps it from reading as a floorboard.
      // ⛔ THIS FACING IS WHY THE TABLE HAS FOUR LEGS. Its two trestles projected onto each other into
      //    a single fat centred post — a pedestal, not a table. The near pair stands at the CORNERS of
      //    the near end and frames the daylight under the board; the far pair is honestly hidden behind
      //    the plane, which is what a table looks like from here.
      const WD = '#5c4732', WD_LIT = '#7a6044', WD_DK = '#3a2c1e';
      const top = y + h - 1 - SURFACE_RISE;
      const D = top - (y + 1);                                               // the tabletop's depth in rows
      shadow2(x + 1, y + h - 1, w - 2);
      kit.ctx.globalAlpha = 0.22; px(x + w + 1, y + 3, 2, D + 5, '#000'); kit.ctx.globalAlpha = 1;
      px(x + 5, top + 3, 2, 5, shade(WD_DK, 0.10));                        // the length stretcher, running away
      for (const lx of [x + 1, x + w - 4]) {                                 // THE NEAR PAIR, at the corners
        px(lx, top + 3, 3, 6, LINE);
        px(lx, top + 3, 1, 6, WD_LIT); px(lx + 1, top + 3, 2, 6, WD_DK);
        keyEdge(lx, top + 3, 1, 4, 0.16); rimEdge(lx + 2, top + 4, 1, 4, 0.18);
        kit.ctx.globalAlpha = 0.30; px(lx - 1, y + h - 1, 5, 1, '#000'); kit.ctx.globalAlpha = 1;
      }
      px(x + 3, y + h - 4, w - 6, 1, WD_DK);                                 // end rail between the near legs
      px(x + 3, y + h - 5, w - 6, 1, shade(WD_DK, 0.14));
      // THE BOARD as a long receding plane, its ends eased
      chamf(x - 2, top - D - 1, w + 4, D + 3, LINE, 2);
      chamf(x - 1, top - D, w + 2, D + 1, WD, 1);
      px(x, top - D, w, 1, shade(WD, 0.10));                               // far end — a warm lift, no key blast
      px(x - 1, top - D + 1, 1, D - 1, WD_LIT);                              // THE WEST RAIL — lit end to end
      keyEdge(x - 1, top - D + 1, 1, Math.min(9, D - 1), 0.24);
      px(x, top - D + 1, 1, D - 1, shade(WD, 0.10));                       // its board already turning away
      px(x + w, top - D + 1, 1, D - 1, WD_DK);                               // east rail in its own shade
      rimEdge(x + w, top - D + 4, 1, D - 4, 0.20);
      px(x, top - 1, w, 1, shade(WD, -0.16));                              // the near end falls off
      px(x, top, w, 1, shade(WD, -0.30));
      for (const sx of [x + 3, x + 7]) {                                     // plank seams, running the LENGTH, quiet
        px(sx, top - D + 1, 1, D, shade(WD, -0.26));
        px(sx + 1, top - D + 1, 1, D, shade(WD, 0.06));
      }
      for (let i = 0; i < 6; i++) {                                          // grain, clamped to the top
        const gy = top - D + 3 + i * 4; if (gy + 3 <= top) px(x + 1 + (i % 3) * 3, gy, 1, 3, shade(WD, 0.08));
      }
      px(x - 1, top + 1, w + 2, 1, WD_DK);                                   // the top's THICKNESS, near edge
      px(x, top + 2, w, 1, shade(WD_DK, -0.44));
    };

    /* ============ THE LOW TABLE + THE DINER SET (2026-08-17) ============
       Andrew: "a new table thats 1x3, a bit shorter like a coffee table kind of vibe, then make a
       diner style table thats 3x2 with new chairs as well."

       ⛔ A TABLE'S TOP PLANE MAY NOT MOVE. Every table in this file pins its top surface to the
          SURFACE_RISE plane so a mounted prop is lifted by ONE constant and lands on ANY of them
          (draw() has no idea WHICH table it is over). So "shorter" cannot be bought by dropping the
          top — that floats every mug placed on it. It is bought by EATING THE DAYLIGHT: the long
          table stands on four slim legs over an 8-row band of open deck, and this one fills most of
          that band with a thick slab edge, stub legs and a low shelf. Same top height, and the eye
          reads it as low and heavy because there is no air under it. */
    F.lowtable = (x, y, w, h, f) => {
      // 3x1 LOW TABLE — a long lounge coffee table: one thick oak slab, four stubby legs and a
      // magazine shelf slung between them. Its whole identity against the LONG TABLE is MASS: a
      // 3px slab edge instead of 1, chunky blocks instead of posts, and a shelf where that one has
      // open air. The TOP is left clear — things get placed on it, so built-in clutter belongs on
      // the shelf below rather than on the surface the player is meant to use.
      // ⛔ THE THICK EDGE IS A LIT PLANE, NOT A BLACK BAND. Painted flat dark it read as the shadow
      //    under a crate; a slab edge takes the ceiling strip on its top row like everything else.
      const WD = '#6f5433', WD_LIT = '#8a6a42', WD_DK = '#40301d', INK = '#241a10';
      const top = y + h - 1 - SURFACE_RISE;                                  // = y+3 at h:1 — THE shared plane
      shadow2(x + 1, y + h - 1, w - 2);
      // FOUR STUB LEGS — 4px blocks at the corners. Short and wide is the whole read; a slim post
      // under a thick slab reads as a dining table someone sawed the legs off.
      for (const lx of [x + 3, x + w - 7]) {                                 // rear pair, behind the slab
        px(lx, top + 5, 4, 4, shade(WD, -0.34)); rimEdge(lx + 3, top + 5, 1, 4, 0.14);
      }
      for (const lx of [x + 2, x + w - 6]) {                                 // front pair, under the near edge
        px(lx, top + 5, 4, 4, INK);
        px(lx + 1, top + 5, 1, 4, WD_LIT); px(lx + 2, top + 5, 2, 4, WD_DK);
        keyEdge(lx + 1, top + 5, 1, 3, 0.18); rimEdge(lx + 3, top + 6, 1, 3, 0.18);
        kit.ctx.globalAlpha = 0.32; px(lx - 1, y + h - 1, 6, 1, '#000'); kit.ctx.globalAlpha = 1;
      }
      // THE SHELF between them, with two magazines lying on it — the one saturated thing on the prop,
      // and the reason this table can afford to keep its top clear.
      px(x + 6, top + 5, w - 12, 3, INK);
      px(x + 7, top + 5, w - 14, 1, shade(WD, 0.06)); keyEdge(x + 7, top + 5, 6, 1, 0.18);
      px(x + 7, top + 6, w - 14, 1, shade(WD, -0.26));
      px(x + 8, top + 6, 8, 1, '#a8503a'); px(x + 8, top + 6, 4, 1, '#c96b4c');       // a red magazine
      px(x + 18, top + 6, 7, 1, '#b09044'); px(x + 18, top + 6, 3, 1, '#cfae62');     // and a tan one
      // THE SLAB — 8 rows of top plane over a 3-row edge. That edge IS the prop: it is the only
      // table here whose thickness you can read at a glance.
      chamf(x - 1, top - 8, w + 2, 13, INK, 2);
      chamf(x, top - 7, w, 10, WD, 1);
      px(x + 1, top - 7, w - 2, 1, WD_LIT); keyEdge(x + 1, top - 7, 8, 1, 0.26);      // lit far edge
      px(x, top - 6, w, 1, shade(WD, 0.16));
      px(x, top - 1, w, 1, shade(WD, -0.10));                                       // near half falls off
      px(x, top - 7, 1, 9, WD_LIT); px(x + w - 1, top - 7, 1, 9, WD_DK);
      rimEdge(x + w - 1, top - 6, 1, 8, 0.20);
      px(x + 1, top - 4, w - 2, 1, shade(WD, -0.26));                                // ONE plank seam, quiet
      px(x + 1, top - 3, w - 2, 1, shade(WD, 0.10));
      for (let i = 0; i < 7; i++) {                                                   // grain, clamped to the top
        const gx = x + 2 + i * 5; if (gx + 4 <= x + w - 1) px(gx, top - 6 + (i % 3) * 3, 4, 1, shade(WD, 0.07));
      }
      px(x, top + 1, w, 1, shade(WD, 0.02)); keyEdge(x + 1, top + 1, 8, 1, 0.20);    // THE EDGE, lit on top
      px(x, top + 2, w, 1, WD_DK);
      px(x + 1, top + 3, w - 2, 1, shade(WD_DK, -0.44));                            // its underside in shade
    };

    F['lowtable:e'] = (x, y, w, h, f) => {
      // 1x3 deep LOW TABLE — the same slab running away from you. Same three receding cues as the
      // long table: the west rail lit end to end, eased ends, and a contact shadow down the east
      // flank; the difference stays MASS — a 3px edge under the board and stub legs at the corners.
      // ⛔ A LOW TABLE TURNED IS ONE STEP FROM A DOOR. The first pass tied its two stub legs together
      //    with a solid end rail and the whole prop became an upright panel. What saves it is DAYLIGHT
      //    IN THE MIDDLE: the shelf recedes as a narrow plank with bare deck either side of it, so the
      //    base is three marks with gaps, not one wall.
      const WD = '#6f5433', WD_LIT = '#8a6a42', WD_DK = '#40301d', INK = '#241a10';
      const top = y + h - 1 - SURFACE_RISE;
      const D = top - (y + 1);
      shadow2(x + 1, y + h - 1, w - 2);
      kit.ctx.globalAlpha = 0.22; px(x + w + 1, y + 3, 2, D + 5, '#000'); kit.ctx.globalAlpha = 1;
      px(x + 5, top + 5, 3, 4, INK);                                                  // the shelf, receding
      px(x + 5, top + 5, 3, 1, shade(WD, -0.04)); px(x + 5, top + 6, 3, 1, '#a8503a');
      px(x + 5, top + 7, 3, 1, shade(WD, -0.30));
      for (const lx of [x + 1, x + w - 5]) {                                          // the NEAR pair of stubs
        px(lx, top + 5, 4, 4, INK);
        px(lx + 1, top + 5, 1, 4, WD_LIT); px(lx + 2, top + 5, 2, 4, WD_DK);
        keyEdge(lx + 1, top + 5, 1, 3, 0.18); rimEdge(lx + 3, top + 6, 1, 3, 0.18);
        kit.ctx.globalAlpha = 0.32; px(lx - 1, y + h - 1, 6, 1, '#000'); kit.ctx.globalAlpha = 1;
      }
      chamf(x - 2, top - D - 1, w + 4, D + 5, INK, 2);
      chamf(x - 1, top - D, w + 2, D + 3, WD, 1);
      px(x, top - D, w, 1, shade(WD, 0.10));                                        // far end — a warm lift
      px(x - 1, top - D + 1, 1, D - 1, WD_LIT);                                       // THE WEST RAIL
      keyEdge(x - 1, top - D + 1, 1, Math.min(9, D - 1), 0.24);
      px(x + w, top - D + 1, 1, D - 1, WD_DK);
      rimEdge(x + w, top - D + 4, 1, D - 4, 0.20);
      px(x, top - 1, w, 1, shade(WD, -0.10));
      for (const sx of [x + 4]) {                                                     // ONE plank seam, quiet
        px(sx, top - D + 1, 1, D, shade(WD, -0.26));
        px(sx + 1, top - D + 1, 1, D, shade(WD, 0.08));
      }
      px(x - 1, top + 1, w + 2, 1, shade(WD, 0.02)); keyEdge(x, top + 1, 5, 1, 0.20);   // THE EDGE, lit on top
      px(x - 1, top + 2, w + 2, 1, WD_DK);
      px(x, top + 3, w, 1, shade(WD_DK, -0.44));
    };

    /* ---- THE GLASS LOUNGE TABLE (2026-08-17, Andrew: "one more low table thats more of the lounge
       style, like a glass lounge table"). The catalog's other glass table — LOUNGE TABLE, 2x1 — is an
       office coffee table: steel legs, datapads on the shelf, a table you put a laptop on. This one is
       the living-room piece: three tiles wide, a BRASS frame instead of steel, and a shelf carrying
       magazines and a bowl rather than hardware.
       ⛔ WHAT MAKES IT LOUNGE IS THE AIR. The wooden LOW TABLE next to it reads low by MASS — a thick
          slab that eats the daylight. Glass cannot do that: a thin pane over a solid base is a display
          cabinet. It reads low by being SEEN THROUGH — the shelf and its clutter sit inside the pane's
          own rows, the frame under it is four thin posts and nothing else, and the deck runs clean
          between them.
       ⛔ GLASS IS THE WEDGE, NOT THE ALPHA (earned on the turned lounge table): over a near-black deck
          a translucent tint is just a dark panel. The diagonal specular sweep IS the glass. */
    F.glasstable = (x, y, w, h, f) => {
      const b = MAT.brass;
      const GLS = '#4a5c6e', GLS_LIT = '#a8bccb';
      const top = y + h - 1 - SURFACE_RISE;                                  // = y+3 at h:1 — the shared plane
      const WD = '#5a4430', WD_LIT = '#7a5f42';
      shadow2(x + 1, y + h - 1, w - 2);
      for (const lx of [x + 4, x + w - 6]) {                                 // REAR posts, up behind the pane
        px(lx, top + 1, 2, 6, b.dk); rimEdge(lx + 1, top + 1, 1, 5, 0.14);
      }
      for (const lx of [x + 2, x + w - 5]) {                                 // FRONT posts — thin, brass, lit
        px(lx, top + 3, 3, 6, b.ink);
        px(lx, top + 3, 1, 6, b.lit); px(lx + 1, top + 3, 2, 6, b.dk);
        keyEdge(lx, top + 3, 1, 4, 0.24); rimEdge(lx + 2, top + 4, 1, 4, 0.18);
        px(lx, y + h - 2, 3, 1, b.ao);
        kit.ctx.globalAlpha = 0.30; px(lx - 1, y + h - 1, 5, 1, '#000'); kit.ctx.globalAlpha = 1;
      }
      px(x + 6, top + 6, w - 12, 1, b.dk);                                   // the frame's low cross rail
      /* THE SHELF, inside the pane's own rows so the glass has something to be seen THROUGH */
      px(x + 5, top - 2, w - 10, 4, '#2a2018');
      px(x + 6, top - 2, w - 12, 1, WD_LIT); keyEdge(x + 6, top - 2, 6, 1, 0.18);
      px(x + 6, top - 1, w - 12, 2, WD);
      px(x + 8, top - 1, 8, 1, '#a8503a'); px(x + 8, top - 1, 4, 1, '#c96b4c');   // magazines, stacked askew
      px(x + 9, top, 7, 1, '#b09044'); px(x + 9, top, 3, 1, '#cfae62');
      px(x + w - 13, top - 1, 5, 3, '#2f6a62');                                   // a bowl on the shelf
      px(x + w - 12, top - 1, 3, 1, '#57a89c'); px(x + w - 12, top, 3, 1, '#245852');
      /* THE PANE — translucent, so every mark above survives underneath. That IS the glass. */
      kit.ctx.globalAlpha = 0.52;
      px(x + 1, top - 8, w - 2, 9, GLS);
      kit.ctx.globalAlpha = 1;
      px(x + 1, top - 9, w - 2, 1, b.ink); px(x + 1, top + 1, w - 2, 1, b.ink);
      px(x, top - 8, 1, 9, b.ink); px(x + w - 1, top - 8, 1, 9, b.ink);
      px(x + 1, top - 8, w - 2, 1, GLS_LIT); keyEdge(x + 2, top - 8, 10, 1, 0.30);   // bright far edge
      px(x + 1, top - 7, 1, 7, shade(GLS_LIT, -0.28)); px(x + w - 2, top - 7, 1, 7, shade(GLS, -0.34));
      rimEdge(x + w - 2, top - 7, 1, 7, 0.22);
      for (let i = 0; i < 7; i++)                                            // THE SPECULAR WEDGE — the glass
        px(x + 3 + i, top - 7 + i, 9 - i, 1, shade(GLS_LIT, -0.14 - i * 0.06));
      px(x + w - 9, top - 4, 3, 1, shade(GLS_LIT, -0.34));                 // a second, smaller catch
      px(x + 1, top, w - 2, 1, shade(GLS_LIT, -0.42));                     // the near edge, dimmer
      px(x + 1, top + 2, w - 2, 1, b.mid);                                   // the pane's BRASS rim below it
      px(x + 2, top + 3, w - 4, 1, b.ao);
    };

    F['glasstable:e'] = (x, y, w, h, f) => {
      // 1x3 deep GLASS LOUNGE TABLE — the same pane receding. Every cue the wooden tables earned holds
      // for glass too: the WEST RAIL lit end to end (a far-edge key would stand it up like a pane of
      // glass leaning on the wall), eased ends, and a contact shadow down the east flank. The shelf
      // stays an INSET plate with clear margins — drawn full-bleed inside the pane it becomes a
      // cabinet front, which is exactly how the first turned lounge table failed.
      const b = MAT.brass;
      const GLS = '#4a5c6e', GLS_LIT = '#a8bccb';
      const WD = '#5a4430', WD_LIT = '#7a5f42';
      const top = y + h - 1 - SURFACE_RISE;
      const D = top - (y + 1);                                               // the pane's depth in rows
      shadow2(x + 1, y + h - 1, w - 2);
      kit.ctx.globalAlpha = 0.22; px(x + w + 1, y + 3, 2, D + 5, '#000'); kit.ctx.globalAlpha = 1;
      for (const lx of [x + 1, x + w - 4]) {                                 // the NEAR posts
        px(lx, top + 3, 3, 6, b.ink);
        px(lx, top + 3, 1, 6, b.lit); px(lx + 1, top + 3, 2, 6, b.dk);
        keyEdge(lx, top + 3, 1, 4, 0.24); rimEdge(lx + 2, top + 4, 1, 4, 0.18);
        px(lx, y + h - 2, 3, 1, b.ao);
        kit.ctx.globalAlpha = 0.30; px(lx - 1, y + h - 1, 5, 1, '#000'); kit.ctx.globalAlpha = 1;
      }
      px(x + 4, top + 6, w - 8, 1, b.dk);                                    // the cross rail, end-on
      /* ⛔ A FULL BRASS SURROUND TURNS A TURNED GLASS TABLE INTO A DISPLAY CABINET. Ink all four
         sides of a tall pane and the eye reads a framed case standing against the wall. The frame
         here is only where a frame really shows from above — the NEAR edge — and the pane is held a
         px inside its tile so deck runs down both flanks. */
      px(x + 3, top - D + 8, w - 6, D - 13, '#2a2018');                      // THE SHELF as a small inset plate
      px(x + 3, top - D + 8, w - 6, 1, WD_LIT); keyEdge(x + 3, top - D + 8, 4, 1, 0.18);
      px(x + 3, top - D + 9, w - 6, 2, WD);
      px(x + 4, top - D + 10, 4, 1, '#a8503a'); px(x + 4, top - D + 10, 2, 1, '#c96b4c');   // magazines
      px(x + 4, top - 9, 4, 3, '#2f6a62');                                                  // the bowl
      px(x + 5, top - 9, 2, 1, '#57a89c'); px(x + 5, top - 8, 2, 1, '#245852');
      kit.ctx.globalAlpha = 0.52;
      px(x + 1, top - D, w - 2, D + 1, GLS);
      kit.ctx.globalAlpha = 1;
      px(x + 1, top - D - 1, w - 2, 1, shade(GLS, -0.40));                 // the far end: glass, not frame
      px(x + 1, top - D, w - 2, 1, shade(GLS_LIT, -0.22));
      px(x, top - D + 1, 1, D, shade(GLS_LIT, -0.10));                     // THE WEST RAIL — lit end to end
      keyEdge(x, top - D + 1, 1, Math.min(9, D), 0.30);
      px(x + w - 1, top - D + 1, 1, D, shade(GLS, -0.38));
      rimEdge(x + w - 1, top - D + 3, 1, D - 3, 0.22);
      for (let i = 0; i < 6; i++)                                            // the wedge, swept down the rail
        px(x + 1, top - D + 2 + i, 7 - i, 1, shade(GLS_LIT, -0.16 - i * 0.06));
      px(x + 2, top - 6, 3, 1, shade(GLS_LIT, -0.34));
      // THE NEAR EDGE — the one place a frame reads: brass rim, its own shadow, then bare deck
      px(x + 1, top, w - 2, 1, shade(GLS_LIT, -0.42));
      px(x, top + 1, w, 1, b.mid); keyEdge(x + 1, top + 1, 5, 1, 0.24);
      px(x, top + 2, w, 1, b.dk);
      px(x + 1, top + 3, w - 2, 1, b.ao);
    };

    /* ---- THE DINER. A 3x2 six-seater with its own chair. It began as cream diner laminate with a
       chrome rim and a RED apron; Andrew rejected the red outright — "dinnertable_v2 is the only way
       to go" — against four other edge treatments (brass, teal, bistro green, walnut-and-chrome) all
       rendered side by side on a real deck. What won is the QUIETEST one: the edge is the slab's own
       timber and the PLANT is the only saturated thing on the prop. That is why the top can stay
       otherwise clear, and why this table sits with the long table and the low table instead of
       shouting over them.
       ⛔ A COOL ACCENT MUST BE AUTHORED ABOVE THE CHROMA SKIP (0.45) OR THE DIAL GREYS IT. The dial
          multiplies authored saturation by 2.6 but caps COOL hues at 0.20 — the anti-teal guard — so
          the leaf green here is picked past the threshold and passes through untouched, while a green
          chosen at a natural 0.35 would render MORE grey than it was authored. Warm hues (timber,
          terracotta) cap at 0.52 and want authoring flat. */
    const DINER_WD = '#6f5433', DINER_WD_LIT = '#8a6a42', DINER_WD_DK = '#40301d', DINER_INK = '#241a10';

    const dinerTop = (x, y, w, h, f) => {
      const WD = DINER_WD, WD_LIT = DINER_WD_LIT, WD_DK = DINER_WD_DK, INK = DINER_INK;
      const CHR = '#bcbec0', CHR_HI = '#eaecee', CHR_DK = '#63676a';
      const top = y + h - 1 - SURFACE_RISE;
      const D = 11;
      shadow2(x + 2, y + h - 1, w - 4);
      // FOUR LEGS — turned timber to match the top, with a metal foot so it does not smear into the deck
      for (const lx of [x + 4, x + w - 7]) {
        px(lx, top + 2, 3, 6, shade(WD, -0.34)); rimEdge(lx + 2, top + 2, 1, 5, 0.14);
      }
      for (const lx of [x + 3, x + w - 6]) {
        px(lx, top + 5, 3, 5, INK);
        px(lx, top + 5, 1, 5, WD_LIT); px(lx + 1, top + 5, 2, 5, WD_DK);
        keyEdge(lx, top + 5, 1, 4, 0.22);
        px(lx - 1, y + h - 2, 5, 2, INK); px(lx, y + h - 2, 3, 1, CHR_DK);
        kit.ctx.globalAlpha = 0.32; px(lx - 2, y + h - 1, 7, 1, '#000'); kit.ctx.globalAlpha = 1;
      }
      px(x + 8, top + 6, w - 16, 1, shade(WD, -0.40));                      // the stretcher
      // THE TOP — a rounded BUTCHER BLOCK: boards of unequal width running across, each with its own
      // value, seamed dark with a lit lip. Unequal is the whole trick — even stripes read as corrugation.
      chamf(x - 1, top - D - 1, w + 2, D + 6, INK, 3);
      chamf(x, top - D, w, D + 4, shade(WD, -0.30), 3);
      chamf(x + 1, top - D + 1, w - 2, D, WD, 2);
      const boards = [3, 2, 3, 2];
      let by = top - D + 1;
      for (let b = 0; b < boards.length; b++) {
        const bh = boards[b];
        px(x + 1, by, w - 2, bh, shade(WD, b % 2 ? 0.07 : -0.05));          // the board's own value
        px(x + 1, by, w - 2, 1, shade(WD, b % 2 ? 0.18 : 0.10));            // its lit lip
        for (let g = 0; g < 5; g++) {                                        // ring grain, sparse
          const gx = x + 3 + ((b * 7 + g * 6) % (w - 8));
          px(gx, by + (bh > 2 ? 1 : 0), 3, 1, shade(WD, b % 2 ? -0.10 : -0.16));
        }
        by += bh;
        if (by < top) px(x + 1, by - 1, w - 2, 1, shade(WD, -0.34));        // the seam between boards
      }
      px(x + 2, top - D + 1, w - 4, 1, shade(WD_LIT, 0.06)); keyEdge(x + 2, top - D + 1, 9, 1, 0.26);
      px(x + 1, top - D + 2, 1, D - 2, WD_LIT); px(x + w - 2, top - D + 2, 1, D - 2, WD_DK);
      rimEdge(x + w - 2, top - D + 3, 1, D - 4, 0.20);
      px(x + 2, top - 1, w - 4, 1, shade(WD, -0.14));
      /* THE PLANT, dead centre — the one living thing, and the reason this top needs no other dressing.
         Terracotta and leaf are both authored PAST the chroma skip so the dial hands them through. */
      const cx0 = x + Math.round(w / 2) - 2;
      const py0 = top - D + 3;
      kit.ctx.globalAlpha = 0.26; px(cx0 + 1, py0 + 8, 4, 1, '#000'); px(cx0 + 5, py0 + 4, 1, 4, '#000'); kit.ctx.globalAlpha = 1;
      for (const l of [[cx0, py0 + 1, 2, 2], [cx0 + 3, py0, 2, 3], [cx0 + 1, py0 - 1, 2, 3], [cx0 + 4, py0 + 2, 1, 2]])
        px(l[0], l[1], l[2], l[3], '#2f7a24');                                // the mass of leaves
      px(cx0 + 1, py0 - 1, 1, 2, '#49a336'); px(cx0 + 3, py0, 1, 2, '#49a336');   // lit leaf faces
      px(cx0 + 2, py0 + 2, 1, 2, '#1c4d17');                                  // its own shade
      px(cx0, py0 + 4, 5, 4, INK);                                            // the pot
      px(cx0 + 1, py0 + 4, 3, 3, '#a8552f'); px(cx0 + 1, py0 + 4, 3, 1, '#c96f42');
      keyEdge(cx0 + 1, py0 + 4, 2, 1, 0.24);
      px(cx0 + 3, py0 + 5, 1, 2, '#6d3419');
      // THE NEAR EDGE — the slab's own timber. No band: that was the red, and it is gone.
      px(x + 1, top, w - 2, 1, shade(WD, 0.04)); keyEdge(x + 2, top, 10, 1, 0.22);
      px(x + 1, top + 1, w - 2, 2, WD_DK);
      px(x + 2, top + 3, w - 4, 1, shade(WD_DK, -0.40));
      px(x, top - 2, 1, 6, WD_DK); px(x + w - 1, top - 2, 1, 6, WD_DK);
    };
    F.dinertable = (x, y, w, h, f) => dinerTop(x, y, w, h, f);

    F['dinertable:e'] = (x, y, w, h, f) => {
      /* 2x3 deep DINER TABLE — the same butcher block running away from you, which is how it sits
         along a wall with chairs down both long sides. The boards turn with it: across the width when
         it faces you, down the LENGTH when it is turned, because a board's direction is the one thing
         a turned tabletop cannot fake. Receding cues are the family's: the west rail lit end to end,
         eased ends, and a contact shadow down the east flank. */
      const WD = DINER_WD, WD_LIT = DINER_WD_LIT, WD_DK = DINER_WD_DK, INK = DINER_INK;
      const CHR_DK = '#63676a';
      const top = y + h - 1 - SURFACE_RISE;
      const D = top - (y + 1);
      shadow2(x + 2, y + h - 1, w - 4);
      kit.ctx.globalAlpha = 0.22; px(x + w, y + 4, 2, D + 5, '#000'); kit.ctx.globalAlpha = 1;
      for (const lx of [x + 3, x + w - 6]) {                                  // THE NEAR PAIR of legs
        px(lx, top + 5, 3, 5, INK);
        px(lx, top + 5, 1, 5, WD_LIT); px(lx + 1, top + 5, 2, 5, WD_DK);
        keyEdge(lx, top + 5, 1, 4, 0.22);
        px(lx - 1, y + h - 2, 5, 2, INK); px(lx, y + h - 2, 3, 1, CHR_DK);    // the metal foot
        kit.ctx.globalAlpha = 0.32; px(lx - 2, y + h - 1, 7, 1, '#000'); kit.ctx.globalAlpha = 1;
      }
      px(x + 6, top + 6, w - 12, 1, shade(WD, -0.40));                      // the end stretcher
      chamf(x - 1, top - D - 1, w + 2, D + 6, INK, 3);
      chamf(x, top - D, w, D + 4, shade(WD, -0.30), 3);
      chamf(x + 1, top - D + 1, w - 2, D, WD, 2);
      const boards = [5, 4, 5, 4, 5];                                         // unequal boards, down the length
      let bx = x + 1;
      for (let b = 0; b < boards.length && bx < x + w - 1; b++) {
        const bw = Math.min(boards[b], x + w - 1 - bx);
        px(bx, top - D + 1, bw, D, shade(WD, b % 2 ? 0.07 : -0.05));
        px(bx, top - D + 1, 1, D, shade(WD, b % 2 ? 0.18 : 0.10));          // each board's lit west lip
        for (let g = 0; g < 4; g++) {                                         // ring grain, sparse
          const gy = top - D + 3 + ((b * 5 + g * 7) % (D - 4));
          px(bx + (bw > 4 ? 1 : 0), gy, 1, 3, shade(WD, b % 2 ? -0.10 : -0.16));
        }
        bx += bw;
        if (bx < x + w - 1) px(bx - 1, top - D + 1, 1, D, shade(WD, -0.34));   // the seam
      }
      px(x + 2, top - D + 1, w - 4, 1, shade(WD_LIT, -0.10));               // far end, quiet
      px(x + 1, top - D + 2, 1, D - 2, WD_LIT);                               // THE WEST RAIL
      keyEdge(x + 1, top - D + 2, 1, Math.min(10, D - 2), 0.26);
      px(x + w - 2, top - D + 2, 1, D - 2, WD_DK);
      rimEdge(x + w - 2, top - D + 4, 1, D - 5, 0.20);
      px(x + 2, top - 1, w - 4, 1, shade(WD, -0.14));
      /* THE PLANT, dead centre of the turned top too */
      const cx0 = x + Math.round(w / 2) - 2, py0 = top - Math.round(D / 2) - 2;
      kit.ctx.globalAlpha = 0.26; px(cx0 + 1, py0 + 8, 4, 1, '#000'); px(cx0 + 5, py0 + 4, 1, 4, '#000'); kit.ctx.globalAlpha = 1;
      for (const l of [[cx0, py0 + 1, 2, 2], [cx0 + 3, py0, 2, 3], [cx0 + 1, py0 - 1, 2, 3], [cx0 + 4, py0 + 2, 1, 2]])
        px(l[0], l[1], l[2], l[3], '#2f7a24');
      px(cx0 + 1, py0 - 1, 1, 2, '#49a336'); px(cx0 + 3, py0, 1, 2, '#49a336');
      px(cx0 + 2, py0 + 2, 1, 2, '#1c4d17');
      px(cx0, py0 + 4, 5, 4, INK);
      px(cx0 + 1, py0 + 4, 3, 3, '#a8552f'); px(cx0 + 1, py0 + 4, 3, 1, '#c96f42');
      keyEdge(cx0 + 1, py0 + 4, 2, 1, 0.24);
      px(cx0 + 3, py0 + 5, 1, 2, '#6d3419');
      // the near edge — the slab's own timber, matching the shipped south view
      px(x + 1, top, w - 2, 1, shade(WD, 0.04)); keyEdge(x + 2, top, 8, 1, 0.22);
      px(x + 1, top + 1, w - 2, 2, WD_DK);
      px(x + 2, top + 3, w - 4, 1, shade(WD_DK, -0.40));
      px(x, top - 2, 1, 6, WD_DK); px(x + w - 1, top - 2, 1, 6, WD_DK);
    };

    /* ---- THE DINER CHAIR, on three authored facings. A seat that only exists facing the camera is
       useless around a table — half the chairs at a six-top face AWAY from you. West comes free by
       mirroring east. Rows are held in lockstep with F.chair (crown y-4, pad y+3..y+7, floor y+11) so
       a diner chair and an office chair standing side by side are the same height.
       ⛔ ITS SILHOUETTE IS THE GAP, not the padding: chrome legs splayed under a floating red pad,
          with real deck visible between the back and the seat. Filled in solid it is a postbox. */
    F.dinerchair = (x, y, w, h, f) => {
      /* ⛔ A BACK THAT DOES NOT TOUCH ITS SEAT IS TWO OBJECTS. The first pass left one row of deck
         between the pad and the backrest and the chair read as a red brick floating over a red brick.
         The back's foot now lands ON the seat's top row and two chrome side posts carry the eye down
         between them — a gap in a 12px chair is not "a chair's gap", it is a break in the object.
         ⛔ THE SEAT IS THE LIGHT PLANE. It faces the ceiling strip; the backrest faces the camera and
         must sit a stop or two darker, or the two masses read as one flat red card.
         The silhouette steps: narrow chrome crown -> wide padded back -> WIDER seat -> splayed legs. */
      const RED = '#a8382b', RED_LIT = '#c4513f', RED_HI = '#dd7460', RED_DK = '#5e1f18';
      const CHR = '#b6c0c5', CHR_HI = '#e8eef1', CHR_DK = '#5d666c', INK = '#20262a';
      shadow2(x + 2, y + 11, 8);
      // FOUR SPLAYED LEGS — the near pair steps 1px outward at the floor, so the base widens
      for (const lx of [x + 4, x + 7]) px(lx, y + 8, 1, 3, CHR_DK);            // rear pair, in shade
      px(x + 3, y + 10, 6, 1, CHR_DK);                                         // the rail tying them
      for (const s2 of [[x + 2, x + 1], [x + 9, x + 10]]) {                    // near pair: top x, foot x
        px(s2[0], y + 8, 2, 2, INK); px(s2[1], y + 10, 2, 2, INK);
        px(s2[0], y + 8, 1, 2, CHR); px(s2[1], y + 10, 1, 2, CHR);
      }
      keyEdge(x + 1, y + 10, 1, 2, 0.26); keyEdge(x + 2, y + 8, 1, 2, 0.26);
      // THE BACKREST — narrower than the seat, its foot ON the seat, chrome crown across the top
      px(x + 3, y - 4, 6, 1, INK);
      px(x + 4, y - 4, 4, 1, CHR_HI); keyEdge(x + 4, y - 4, 2, 1, 0.30);       // the chrome crown rail
      px(x + 2, y - 3, 8, 6, INK);
      px(x + 3, y - 3, 6, 5, RED);
      px(x + 3, y - 3, 6, 1, RED_LIT); px(x + 3, y - 3, 3, 1, RED_HI);
      px(x + 3, y - 2, 1, 4, RED_LIT); px(x + 8, y - 2, 1, 4, RED_DK);
      rimEdge(x + 8, y - 2, 1, 4, 0.20);
      px(x + 4, y - 1, 4, 1, shade(RED, -0.18));                             // the pad's tuck seam
      px(x + 3, y + 2, 6, 1, RED_DK);
      px(x + 2, y - 2, 1, 5, CHR_DK); px(x + 9, y - 2, 1, 5, CHR_DK);          // THE SIDE POSTS, back to seat
      px(x + 2, y - 2, 1, 2, CHR);
      // THE SEAT — the light plane, drawn last so it reads in front of the back's foot
      rr(x + 1, y + 3, 10, 5, INK);
      px(x + 2, y + 4, 8, 1, RED_HI); keyEdge(x + 2, y + 4, 4, 1, 0.26);
      px(x + 2, y + 5, 8, 1, RED_LIT);
      px(x + 2, y + 6, 8, 1, RED);
      px(x + 2, y + 4, 1, 3, RED_HI); px(x + 9, y + 4, 1, 3, RED_DK);
      rimEdge(x + 9, y + 4, 1, 3, 0.20);
      px(x + 3, y + 6, 1, 1, RED_DK); px(x + 8, y + 6, 1, 1, RED_DK);          // vinyl buttons
      px(x + 2, y + 7, 8, 1, CHR); px(x + 2, y + 7, 3, 1, CHR_HI);             // the chrome lip
    };

    F['dinerchair:e'] = (x, y, w, h, f) => {
      /* TURNED RIGHT. With no armrests to spend the profile on, the read is BACK -> SEAT -> LEGS as
         three marks of different weight: a thin raked slab at the tail whose foot lands on the seat,
         the seat's light plane running east off it, and daylight under both. Rows stay in lockstep
         with F.chair so a diner chair and an office chair are the same height side by side. */
      const RED = '#a8382b', RED_LIT = '#c4513f', RED_HI = '#dd7460', RED_DK = '#5e1f18';
      const CHR = '#b6c0c5', CHR_HI = '#e8eef1', CHR_DK = '#5d666c', INK = '#20262a';
      shadow2(x + 2, y + 11, 8);
      for (const lx of [x + 4, x + 7]) px(lx, y + 8, 1, 3, CHR_DK);            // far pair
      px(x + 3, y + 10, 7, 1, CHR_DK);
      for (const s2 of [[x + 2, x + 1], [x + 9, x + 10]]) {                    // near pair, splayed fore and aft
        px(s2[0], y + 8, 2, 2, INK); px(s2[1], y + 10, 2, 2, INK);
        px(s2[0], y + 8, 1, 2, CHR); px(s2[1], y + 10, 1, 2, CHR);
      }
      keyEdge(x + 1, y + 10, 1, 2, 0.26); keyEdge(x + 2, y + 8, 1, 2, 0.26);
      // THE BACK, edge-on: one raked slab, crown to seat, no gap at its foot
      px(x + 2, y - 4, 3, 1, INK); px(x + 3, y - 4, 2, 1, CHR_HI);
      px(x + 1, y - 3, 5, 6, INK);
      px(x + 2, y - 3, 3, 5, RED);
      px(x + 2, y - 3, 3, 1, RED_LIT); px(x + 2, y - 3, 1, 5, RED_LIT);
      px(x + 4, y - 2, 1, 4, RED_DK); rimEdge(x + 4, y - 2, 1, 4, 0.20);
      px(x + 2, y + 2, 3, 1, RED_DK);
      px(x + 1, y - 2, 1, 5, CHR_DK);                                          // the frame post down its back
      // THE SEAT — the light plane running east, its east end the chair's front
      rr(x + 2, y + 3, 9, 5, INK);
      px(x + 3, y + 4, 7, 1, RED_HI); keyEdge(x + 3, y + 4, 4, 1, 0.26);
      px(x + 3, y + 5, 7, 1, RED_LIT);
      px(x + 3, y + 6, 7, 1, RED);
      px(x + 3, y + 4, 1, 3, RED_HI); px(x + 9, y + 4, 1, 3, RED_DK);
      rimEdge(x + 9, y + 4, 1, 3, 0.20);
      px(x + 5, y + 6, 1, 1, RED_DK); px(x + 8, y + 6, 1, 1, RED_DK);
      px(x + 3, y + 7, 7, 1, CHR); px(x + 3, y + 7, 3, 1, CHR_HI);             // the chrome lip
    };

    F['dinerchair:n'] = (x, y, w, h, f) => {
      /* FROM BEHIND — the facing every chair pushed up to a table actually shows. The seat's light
         plane is gone (you are looking at its rear edge and underside), so the back's outer SHELL has
         to carry it: one crowned red panel, dimmer than the side you sit on, in the same chrome hoop. */
      const RED = '#a8382b', RED_LIT = '#c4513f', RED_DK = '#5e1f18';
      const CHR = '#b6c0c5', CHR_HI = '#e8eef1', CHR_DK = '#5d666c', INK = '#20262a';
      shadow2(x + 2, y + 11, 8);
      for (const lx of [x + 4, x + 7]) px(lx, y + 8, 1, 3, CHR_DK);
      px(x + 3, y + 10, 6, 1, CHR_DK);
      for (const s2 of [[x + 2, x + 1], [x + 9, x + 10]]) {
        px(s2[0], y + 8, 2, 2, INK); px(s2[1], y + 10, 2, 2, INK);
        px(s2[0], y + 8, 1, 2, CHR_DK); px(s2[1], y + 10, 1, 2, CHR_DK);
      }
      // the pad from behind: its rear edge and underside only
      rr(x + 1, y + 3, 10, 5, INK);
      px(x + 2, y + 4, 8, 2, shade(RED, -0.26));
      px(x + 2, y + 4, 8, 1, shade(RED_LIT, -0.32));
      px(x + 2, y + 6, 8, 1, RED_DK); px(x + 3, y + 7, 6, 1, CHR_DK);
      // THE SHELL — same outline as the front, one crowned surface, no buttons and no lip
      px(x + 3, y - 4, 6, 1, INK); px(x + 4, y - 4, 4, 1, CHR);
      keyEdge(x + 4, y - 4, 2, 1, 0.22);
      px(x + 2, y - 3, 8, 6, INK);
      px(x + 3, y - 3, 6, 5, shade(RED, -0.12));
      px(x + 3, y - 3, 6, 1, shade(RED_LIT, -0.20));
      px(x + 3, y - 2, 1, 4, shade(RED_LIT, -0.26)); px(x + 8, y - 2, 1, 4, RED_DK);
      rimEdge(x + 8, y - 2, 1, 4, 0.20);
      px(x + 5, y - 3, 2, 5, shade(RED, -0.02));                             // the shell's crowned spine
      px(x + 3, y + 2, 6, 1, RED_DK);
      px(x + 2, y - 2, 1, 5, CHR_DK); px(x + 9, y - 2, 1, 5, CHR_DK);          // the side posts
    };

    /* ============ TWO MORE SEATS (2026-08-17, Andrew: "make 2 more chairs with multiple angles") ============
       The catalog already had the OFFICE CHAIR (light silver, waisted mesh back, armrests, star base)
       and the DINER CHAIR (red vinyl, chrome, splayed legs). A third and fourth seat only earn their
       row if you can tell which is which at 12px ACROSS A ROOM, so these two are picked to be opposite
       in both silhouette and value structure:
         POD CHAIR   — ROUND. A deep moulded bucket on a swivel pedestal, opening toward whatever it
                       faces. Lounge furniture: soft, warm-cushioned, no hard edge on it anywhere.
       ⛔ TWO EARLIER ATTEMPTS AT A SECOND SEAT WERE CUT ON SIGHT — a hooped brass cafe chair (fragile
          at this size and furniture from the wrong planet) and a harnessed crash seat. This station's
          seating is MOULDED: a rigid shell with something soft set into it. When one design in a pair
          lands and the others do not, the survivor is the brief. */



    F.podchair = (x, y, w, h, f) => {
      /* THE POD CHAIR — one moulded shell on a swivel pedestal. It is the catalog's only seat with no
         legs and no gaps, which is exactly why it belongs: at a glance it is a MASS where every other
         chair is a frame.
         ⛔ A SHELL IS ONLY A SHELL IF YOU SEE INSIDE IT. Drawn as a filled dome it is a helmet on a
            stick. The opening — a lighter lining inset from the outer edge, with a cushion sitting in
            the bottom of it — is the entire read, and it is what changes when the prop turns. */
      const SH = '#39424a', SH_LIT = '#6c7883', SH_DK = '#222930', INK = '#151a1f';
      const IN = '#66727c', IN_DK = '#414b54';
      /* RED, not the amber it shipped with (Andrew, 2026-08-17). This is the catalog's established
         red — the diner chair's vinyl — so the two read as one accent family rather than two
         one-off hues, and it is authored past the chroma skip (s .59) so the dial hands it
         through untouched instead of grading it. */
      const CU = '#a8382b', CU_LIT = '#c4513f', CU_DK = '#5e1f18';
      shadow2(x + 2, y + 11, 8);
      px(x + 4, y + 8, 4, 3, INK);                                           // the pedestal
      px(x + 5, y + 8, 1, 3, SH_LIT); px(x + 6, y + 8, 1, 3, SH_DK);
      keyEdge(x + 5, y + 8, 1, 2, 0.22);
      px(x + 2, y + 10, 8, 2, INK);                                          // its disc foot
      px(x + 3, y + 10, 6, 1, SH); px(x + 3, y + 10, 3, 1, SH_LIT);
      px(x + 3, y + 11, 6, 1, SH_DK);
      // THE SHELL — one silhouette, painted whole before anything goes inside it
      px(x + 3, y - 5, 6, 1, INK); px(x + 2, y - 4, 8, 1, INK);
      px(x + 1, y - 3, 10, 10, INK); px(x + 2, y + 7, 8, 1, INK);
      px(x + 3, y - 4, 5, 1, SH_LIT); keyEdge(x + 3, y - 4, 3, 1, 0.30);     // its crown takes the strip
      px(x + 2, y - 3, 8, 2, SH);
      px(x + 2, y - 3, 1, 9, SH_LIT); px(x + 9, y - 3, 1, 9, SH_DK);         // west wall lit, east in shade
      rimEdge(x + 9, y - 2, 1, 8, 0.22);
      px(x + 2, y + 5, 8, 2, SH); px(x + 3, y + 6, 6, 1, SH_DK);             // the shell's lower belly
      // THE OPENING — the lining, inset, so the mass reads as hollow
      px(x + 3, y - 2, 6, 5, IN_DK);
      px(x + 3, y - 2, 6, 1, IN); px(x + 4, y - 2, 4, 1, shade(IN, 0.10));
      px(x + 3, y - 1, 1, 4, IN); px(x + 8, y - 1, 1, 4, shade(IN_DK, -0.18));
      // THE CUSHION in the bottom of it — the prop's one saturated thing
      px(x + 3, y + 2, 6, 3, CU);
      px(x + 3, y + 2, 6, 1, CU_LIT); px(x + 4, y + 2, 3, 1, shade(CU_LIT, 0.10));
      keyEdge(x + 4, y + 2, 3, 1, 0.24);
      px(x + 3, y + 3, 1, 2, CU_LIT); px(x + 8, y + 3, 1, 2, CU_DK);
      px(x + 5, y + 4, 2, 1, CU_DK);                                         // its tuck seam
    };

    F['podchair:e'] = (x, y, w, h, f) => {
      // TURNED RIGHT — and this is the facing that proves the prop: the opening swings east, so the
      // shell becomes a C. Its back is a thick mass at the tail, its crown curls forward over the
      // cushion, and the lining is only visible on the inside of that curve.
      const SH = '#39424a', SH_LIT = '#6c7883', SH_DK = '#222930', INK = '#151a1f';
      const IN = '#66727c', IN_DK = '#414b54';
      /* RED, not the amber it shipped with (Andrew, 2026-08-17). This is the catalog's established
         red — the diner chair's vinyl — so the two read as one accent family rather than two
         one-off hues, and it is authored past the chroma skip (s .59) so the dial hands it
         through untouched instead of grading it. */
      const CU = '#a8382b', CU_LIT = '#c4513f', CU_DK = '#5e1f18';
      shadow2(x + 2, y + 11, 8);
      px(x + 4, y + 8, 4, 3, INK);
      px(x + 5, y + 8, 1, 3, SH_LIT); px(x + 6, y + 8, 1, 3, SH_DK);
      keyEdge(x + 5, y + 8, 1, 2, 0.22);
      px(x + 2, y + 10, 8, 2, INK);
      px(x + 3, y + 10, 6, 1, SH); px(x + 3, y + 10, 3, 1, SH_LIT);
      px(x + 3, y + 11, 6, 1, SH_DK);
      /* THE C — outline first: a tall back at the west, a floor running east, and a crown that reaches
         back over the opening. The notch between crown and floor IS the chair. */
      px(x + 2, y - 5, 5, 1, INK);
      px(x + 1, y - 4, 7, 1, INK);
      px(x + 1, y - 3, 5, 10, INK);                                          // the back mass + its foot
      px(x + 6, y + 3, 6, 5, INK);                                           // the seat floor running east
      px(x + 2, y - 4, 4, 1, SH_LIT); keyEdge(x + 2, y - 4, 3, 1, 0.30);     // the crown
      px(x + 2, y - 3, 4, 2, SH);
      px(x + 2, y - 3, 1, 9, SH_LIT); keyEdge(x + 2, y - 3, 1, 6, 0.20);     // the back's lit west wall
      px(x + 5, y - 1, 1, 4, IN);                                            // the lining, inside the curve
      px(x + 3, y - 1, 2, 4, IN_DK);
      px(x + 2, y + 5, 9, 2, SH); px(x + 3, y + 6, 8, 1, SH_DK);             // the shell's belly, east
      px(x + 10, y + 4, 1, 3, SH_DK); rimEdge(x + 10, y + 4, 1, 3, 0.22);
      // THE CUSHION, running east out of the shell's mouth
      px(x + 4, y + 3, 7, 3, CU);
      px(x + 4, y + 3, 7, 1, CU_LIT); px(x + 5, y + 3, 3, 1, shade(CU_LIT, 0.10));
      keyEdge(x + 5, y + 3, 3, 1, 0.24);
      px(x + 4, y + 4, 1, 2, CU_LIT); px(x + 10, y + 4, 1, 2, CU_DK);
      px(x + 7, y + 5, 2, 1, CU_DK);
    };

    /* ---- THE BOOTH (2026-08-17) — the one seat type the catalog had no version of at all. Every
       other place to sit is either ONE body (stool, chair, diner chair, pod, crash seat, recliner) or
       the five-tile COUCH that faces a TV. Nothing seats two at a TABLE, which is exactly what the
       new diner table and the long table are for: two booths facing each other across a 3x2 top is a
       diner, and a booth down one side of the refectory table is a mess hall.
       ⛔ A BOOTH IS A WALL WITH A SHELF, NOT A BIG CHAIR. Its back is one tall unbroken plane — that
          is what a booth IS — so the read cannot come from silhouette breaks the way a chair's does.
          It comes from the BANDS: a chrome cap rail, a tufted field with countable buttons, a lit seat
          plane, and a dark toe kick with real deck under it. Take away the toe kick and it is a crate.
       ⛔ It shares the diner chair's red on purpose. Placed together they have to read as ONE set. */
    F.booth = (x, y, w, h, f) => {
      const RED = '#a8382b', RED_LIT = '#c4513f', RED_HI = '#dd7460', RED_DK = '#5e1f18';
      const CHR = '#b6c0c5', CHR_HI = '#e8eef1', CHR_DK = '#5d666c', INK = '#20262a';
      shadow2(x + 1, y + h - 1, w - 2);
      /* THE BACK — one tall plane, capped in chrome. Drawn first and whole; the seat overlaps it. */
      px(x + 1, y - 7, w - 2, 10, INK);
      px(x + 2, y - 6, w - 4, 1, CHR_HI); keyEdge(x + 2, y - 6, 8, 1, 0.30);   // the cap rail
      px(x + 2, y - 5, w - 4, 1, CHR_DK);
      px(x + 2, y - 4, w - 4, 6, shade(RED, -0.10));
      px(x + 2, y - 4, w - 4, 1, RED); px(x + 3, y - 4, 5, 1, RED_LIT);
      px(x + 2, y - 3, 1, 5, RED_LIT); px(x + w - 3, y - 3, 1, 5, RED_DK);
      rimEdge(x + w - 3, y - 3, 1, 5, 0.20);
      for (let bx = x + 5; bx < x + w - 4; bx += 6) {                           // TUFTING — countable buttons
        px(bx, y - 2, 1, 1, RED_DK); px(bx, y - 1, 1, 1, shade(RED_LIT, -0.10));
        px(bx - 1, y - 3, 1, 1, shade(RED, 0.10)); px(bx + 1, y - 3, 1, 1, shade(RED, 0.10));
        px(bx, y + 1, 1, 2, shade(RED, -0.14));                              // the pleat under each
      }
      px(x + 2, y + 2, w - 4, 1, RED_DK);                                      // where the back meets the seat
      /* THE SEAT — the light plane, proud of the back at both ends so the bench reads as upholstered
         rather than as a panel with a ledge. */
      px(x, y + 3, w, 6, INK);
      px(x + 1, y + 4, w - 2, 2, RED_HI); keyEdge(x + 1, y + 4, 9, 1, 0.30);
      px(x + 1, y + 6, w - 2, 1, RED_LIT);
      px(x + 1, y + 7, w - 2, 1, RED);
      px(x + 1, y + 4, 1, 3, RED_HI); px(x + w - 2, y + 4, 1, 3, RED_DK);
      rimEdge(x + w - 2, y + 4, 1, 3, 0.20);
      for (let bx = x + 5; bx < x + w - 4; bx += 6) px(bx, y + 5, 1, 1, RED_DK);
      px(x + 1, y + 8, w - 2, 1, CHR); px(x + 1, y + 8, 4, 1, CHR_HI);         // the chrome trim strip
      /* THE TOE KICK — recessed, with deck under it. This is the whole difference from a crate. */
      px(x + 2, y + 9, w - 4, 2, INK);
      px(x + 3, y + 9, w - 6, 1, shade(CHR_DK, -0.20));
      px(x + 3, y + 10, w - 6, 1, shade(INK, 0.10));
      kit.ctx.globalAlpha = 0.34; px(x + 2, y + h - 1, w - 4, 1, '#000'); kit.ctx.globalAlpha = 1;
    };

    F['booth:e'] = (x, y, w, h, f) => {
      /* 1x2 TURNED — the bench runs away from you with its back down the WEST side. This is how a booth
         is actually placed, two of them flanking a table.
         ⛔ FROM ABOVE, THE BACK IS A CROWN — NOT A WALL. The first pass drew it as a 4px red panel
            beside the seat and the prop read as TWO PLANKS STANDING UP, because both masses were the
            same red at the same value. A west-facing surface is edge-on from this camera: what you
            actually see of the back is its TOP, a lit band running the length, with one shaded row
            where it rolls over. The seat beside it is the HORIZONTAL plane and must sit lighter. That
            value split — lit crown, dark roll, light seat — is the entire read. (Same law the turned
            COUCH earned.) */
      const RED = '#a8382b', RED_LIT = '#c4513f', RED_HI = '#dd7460', RED_DK = '#5e1f18';
      const CHR = '#b6c0c5', CHR_HI = '#e8eef1', CHR_DK = '#5d666c', INK = '#20262a';
      const NE = y + h - 5;                                                    // where the near end starts
      shadow2(x + 1, y + h - 1, w - 2);
      kit.ctx.globalAlpha = 0.22; px(x + w, y + 2, 2, h - 5, '#000'); kit.ctx.globalAlpha = 1;
      px(x, y - 5, w, h + 1, INK);                                             // ONE silhouette, then fills
      /* THE BACK, seen as its crown: NARROW — three px, against the seat's seven. Two red bands of
         equal width at equal value is what made the first two passes read as a pair of planks; the
         back has to be the minor mass and the seat the major one, with the shadow the back throws
         across the cushion separating them. */
      px(x + 1, y - 4, 1, h - 1, RED_HI); keyEdge(x + 1, y - 4, 1, 9, 0.26);   // its lit west lip
      px(x + 2, y - 4, 1, h - 1, CHR_DK);                                      // THE CHROME CAP, end-on —
      px(x + 2, y - 4, 1, 6, CHR);                                             // lit only where the strip
      px(x + 2, y + h - 9, 1, 4, CHR);                                         // actually reaches it. A full
      keyEdge(x + 2, y - 4, 1, 5, 0.20);                                       // bright rail is a strip light.
      px(x + 3, y - 3, 1, h - 2, RED);                                         // the crown rolling over
      px(x + 4, y - 3, 1, h - 2, RED_DK);                                      // and falling into shade
      px(x + 5, y - 2, 1, h - 3, shade(RED_DK, -0.30));                      // its shadow ON the seat
      for (let by = y + 1; by < NE - 2; by += 6) px(x + 3, by, 1, 1, RED_DK);  // tufting, down the length
      /* THE SEAT — the major mass and the light plane, running the same length */
      px(x + 6, y - 2, w - 7, h - 2, RED_LIT);
      px(x + 6, y - 2, w - 7, 1, RED_HI); keyEdge(x + 6, y - 2, 4, 1, 0.26);   // its far end takes the strip
      px(x + 6, y - 1, 1, h - 3, RED_HI);                                      // THE WEST RAIL, lit end to end
      px(x + w - 3, y - 1, 1, h - 3, RED); px(x + w - 2, y - 1, 1, h - 3, RED_DK);
      rimEdge(x + w - 2, y + 1, 1, h - 6, 0.20);
      for (let by = y + 2; by < NE - 2; by += 6) {                             // seat buttons, down the length
        px(x + 9, by, 1, 1, RED_DK); px(x + 9, by + 1, 1, 1, shade(RED_HI, -0.06));
      }
      /* THE NEAR END — the seat's front edge, its chrome trim, and the toe kick under everything */
      px(x + 1, NE, w - 2, 1, RED);
      px(x + 1, NE + 1, w - 2, 1, CHR); px(x + 1, NE + 1, 4, 1, CHR_HI);
      px(x + 2, NE + 2, w - 4, 3, INK);
      px(x + 3, NE + 2, w - 6, 1, shade(CHR_DK, -0.20));
      px(x + 3, NE + 3, w - 6, 1, shade(INK, 0.10));
      kit.ctx.globalAlpha = 0.34; px(x + 1, y + h - 1, w - 2, 1, '#000'); kit.ctx.globalAlpha = 1;
    };

    /* ⛔ THE BOOTH HAS NO NORTH VIEW, AND THAT IS THE HONEST ANSWER (Andrew: "just remove booth N
       entirely"). A back view was authored, corrected once for drawing cushions through a solid
       backboard, and then cut: what it left was a featureless red board — a picture nobody would ever
       deliberately place. `facings()` reads the F table directly, so deleting the function IS the
       removal; R now cycles S -> W -> E and never stops on a wall. A facing that draws nothing worth
       placing is the same lie as a facing that draws nothing at all. */

    /* ---- THE GUITAR (2026-08-17) — the last casual prop, and ELECTRIC on Andrew's call. Everything
       else built today is FURNITURE: things a room is arranged around. This is the opposite kind of
       object and that is its whole job — one crew member's belonging left standing where they put it
       down, which is what makes a lounge read as lived in rather than furnished. The station already
       had a speaker, a jukebox and a DJ booth; nobody owned an instrument.
       ⛔ AN ELECTRIC IS ITS HORNS, AN ACOUSTIC IS ITS WAIST. The acoustic draft here read as a PADLOCK
          ON A STICK until the body was painted row by row for the pinch; the electric abandons that
          shape entirely for a SOLID body with two cutaway horns reaching up either side of the neck.
          Those two notches are the silhouette, and they are also what tells the two apart at a glance,
          so the hardware inside (pickguard, pickups, bridge, knobs) is detail ON the shape, never a
          break in it.
       ⛔ AND IT IS PLUGGED IN. A jack lead sagging from the body to the deck is one curve of 1px, and
          it does more to say ELECTRIC than any amount of chrome — a limp line is the one thing a
          pixel-art prop can own that a rigid silhouette cannot. */
    F.guitar = (x, y, w, h, f) => {
      /* ⛔ A STAR BODY IS THE BEST GUITAR SILHOUETTE THIS SCALE CAN HAVE (Andrew's reference, 2026-08-17:
         a scarlet five-point star guitar). The Strat draft before it spent its whole outline on subtle
         curves that die at 12px — horns a px long, a waist a px deep — and read as a blue block. POINTS
         SURVIVE PIXELS: two side spikes, a notch cut up the middle of the lower half, and a sharp
         headstock give the eye four unmistakable angles at any size, and no shading is doing the work.
         ⛔ THE NOTCH IS INK, NOT DECK. At two px wide the gap between the lower points closes as soon
            as both sides ink themselves — which is fine and is the point: ink is this object's edge, so
            a dark wedge driven up into the body reads as the cut. Fighting for real daylight there
            would cost the points their width, and the points are the prop. */
      const BD = '#c8302a', BD_LIT = '#e8584a', BD_DK = '#6d1410', INK = '#1c0806';   // scarlet, past the skip
      const NECK = '#2a1c10', NECK_LIT = '#4a3520';
      const r = MAT.steel;
      shadow2(x + 3, y + 11, 6);
      cable(x + 8, y + 4, x + 11, y + 11, 2.2, '#0d1116');                    // THE LEAD, sagging to the deck
      // THE STAND — a thin A-frame behind the instrument
      px(x + 3, y + 6, 1, 5, r.dk); px(x + 8, y + 6, 1, 5, r.dk);
      px(x + 2, y + 10, 3, 1, r.face); px(x + 7, y + 10, 3, 1, r.face);
      px(x + 4, y + 8, 4, 1, r.dk);
      keyEdge(x + 3, y + 6, 1, 3, 0.18);
      /* THE STAR — each row inks ITSELF a px proud (a boxed outline has nothing for a point to cut
         into), then fills. Row order is top spike, side spikes, the bar, then the split lower points. */
      const body = [
        [-2, [[5, 2]]],
        [-1, [[4, 4]]],
        [0, [[0, 2], [4, 4], [10, 2]]],
        [1, [[1, 10]]],
        [2, [[2, 8]]],
        [3, [[2, 8]]],
        [4, [[2, 3], [7, 3]]],
        [5, [[1, 3], [8, 3]]],
        [6, [[1, 2], [9, 2]]],
      ];
      for (const [dy, segs] of body) for (const [sx, sw] of segs) px(x + sx - 1, y + dy, sw + 2, 1, INK);
      px(x + 4, y - 3, 4, 1, INK); px(x + 1, y + 7, 2, 1, INK); px(x + 9, y + 7, 2, 1, INK);
      for (const [dy, segs] of body) for (const [sx, sw] of segs) {
        const bx = x + sx, ry = y + dy;
        px(bx, ry, sw, 1, BD);
        px(bx, ry, 1, 1, BD_LIT); px(bx + sw - 1, ry, 1, 1, BD_DK);
        if (dy <= 1) px(bx + 1, ry, Math.max(0, sw - 2), 1, shade(BD, 0.10));   // the upper half takes the key
        if (dy >= 4) px(bx + 1, ry, Math.max(0, sw - 2), 1, shade(BD, -0.16));
      }
      keyEdge(x + 1, y + 1, 3, 1, 0.28); rimEdge(x + 10, y + 1, 1, 3, 0.20);
      /* THE HARDWARE — two black pickups, a chrome bridge, and the white STAR decals off the reference.
         Three marks and a spark; anything more at this size is litter. */
      px(x + 4, y + 1, 4, 1, '#141a22');                                      // two humbuckers, with a
      px(x + 4, y + 2, 4, 1, shade(BD, -0.20));                             // strip of body between them
      px(x + 4, y + 3, 4, 1, '#141a22');
      px(x + 4, y + 4, 3, 1, r.hi); px(x + 5, y + 4, 1, 1, r.sheen);          // the bridge, catching the strip
      px(x + 2, y + 2, 1, 1, '#f2f4f5'); px(x + 9, y + 4, 1, 1, '#f2f4f5');   // two star decals
      px(x + 8, y + 4, 1, 1, shade(BD_LIT, 0.14));                          // a knob
      /* THE NECK — dark board, sparse inlays, ending AT the joint (run to the bridge it splits the
         body in half). Props may overhang upward and that height is what carries across a room. */
      px(x + 4, y - 12, 4, 11, INK);
      px(x + 5, y - 11, 2, 10, NECK);
      px(x + 5, y - 11, 1, 10, NECK_LIT); keyEdge(x + 5, y - 11, 1, 7, 0.22);
      px(x + 6, y - 11, 1, 10, shade(NECK, -0.24)); rimEdge(x + 6, y - 9, 1, 8, 0.18);
      for (let fy = y - 9; fy < y - 2; fy += 3) px(x + 5, fy, 1, 1, '#8e959a');   // dot inlays — ONE px each:
      // two px of white every third row is a LADDER, not a fretboard.
      px(x + 5, y - 2, 2, 1, r.mid);                                          // the neck plate at the joint
      // THE HEADSTOCK — a hard point, angled, tuners down one edge. Same language as the body.
      px(x + 3, y - 15, 6, 4, INK);
      px(x + 5, y - 15, 2, 1, BD); px(x + 4, y - 14, 4, 2, BD_DK);
      px(x + 4, y - 14, 1, 2, BD);
      for (let t = 0; t < 3; t++) px(x + 8, y - 14 + t, 1, 1, t === 1 ? r.hi : r.lit);
    };
    F.quarters_pooltable = (x, y, w, h, f) => {
      /* ⛔ EDGES SOFTENED, NOTHING ELSE — shipped geometry, shading and colour untouched. The
         universal near-black contour becomes a dark tint so the prop stops reading as a sticker
         cut out and laid on the deck. Same EDGE the couch uses, so the lounge reads as one room. */
      const EDGE = '#161d22';
      // v4 BILLIARDS (4x2) — TOP-BIAS OBLIQUE: we look DOWN on the bed, this is never a front elevation.
      // It shares a room with F.pokertable, also 4x2 and also a felt table, so the two are separated on
      // FOUR axes at once and the first one lands before any pixel of felt reads:
      //   silhouette  a LOW PENDANT BAR hanging in the room over the bed   (poker: nothing overhead)
      //   base        four chunky square corner legs                       (poker: one turned pedestal)
      //   rail        crisp rectangular mahogany with diamond sights       (poker: padded black oval, studs)
      //   felt        green under warm tungsten                            (poker: indigo under low ambient)
      // Freestanding lounge tier throughout — no deckplate, no floor socket, no bolted language.
      const r = RAMP.steel, ph = (f && f.x) || 0;
      const wood = '#5c4030', felt = '#2f5d3a', feltLit = '#3c7048';
      shadow2(x + 1, y + h - 1, w - 2);
      for (const lx of [x + 2, x + w - 6]) {                    // four square corner legs (front pair visible)
        px(lx, y + 20, 4, 4, EDGE);
        px(lx, y + 20, 1, 4, shade(wood, 0.20)); px(lx + 1, y + 20, 2, 4, shade(wood, -0.10));
        px(lx + 3, y + 20, 1, 4, shade(wood, -0.34)); rimEdge(lx + 3, y + 20, 1, 3, 0.16);
        px(lx, y + 23, 4, 1, '#0a0d10');
      }
      underAO(x + 6, y + 20, w - 12, 3);
      // apron under the bed — routed beading, warm catch under the rail's overhang
      chamf(x - 1, y + 13, w + 2, 7, EDGE, 2);
      px(x, y + 14, w, 5, shade(wood, -0.16));
      px(x, y + 14, w, 1, shade(wood, 0.12)); keyEdge(x + 1, y + 14, w - 5, 1, 0.14);
      px(x, y + 15, 1, 4, shade(wood, 0.06)); px(x + w - 1, y + 15, 1, 4, shade(wood, -0.32));
      rimEdge(x + w - 1, y + 15, 1, 4, 0.20);
      for (let i = 0; i < 3; i++) px(x + 8 + i * 15, y + 16, 9, 1, shade(wood, -0.32));
      px(x, y + 18, w, 1, shade(wood, -0.46));
      // RECTANGULAR mahogany rail ring — chamf k=1 keeps the corners crisp; the oval read belongs to poker
      chamf(x - 1, y - 4, w + 2, 19, EDGE, 1);
      chamf(x, y - 3, w, 17, wood, 1);
      px(x + 1, y - 3, w - 2, 1, shade(wood, 0.34)); keyEdge(x + 2, y - 3, 12, 1, 0.28);
      px(x, y - 1, 1, 14, shade(wood, 0.14)); px(x + w - 1, y - 1, 1, 14, shade(wood, -0.30));
      rimEdge(x + w - 1, y - 1, 1, 14, 0.20);
      px(x + 1, y + 12, w - 2, 1, shade(wood, -0.24));        // rail front lip
      for (let i = 0; i < 6; i++) {                             // diamond sight inlays — pure billiards vocabulary
        px(x + 6 + i * 7, y - 2, 1, 1, shade(wood, 0.50));
        px(x + 6 + i * 7, y + 11, 1, 1, shade(wood, 0.34));
      }
      for (let i = 0; i < 4; i++) px(x + 4 + i * 12, y - 1, 7, 1, shade(wood, 0.10));   // grain along the rail
      // FELT BED
      inset(x + 4, y + 1, w - 8, 11, shade(felt, -0.40));
      px(x + 5, y + 2, w - 10, 9, felt);
      for (let i = 0; i < 9; i++) {                             // west-lit diagonal nap gradient (kept)
        const litw = Math.max(0, Math.floor((w - 10) * (1 - i / 9)) - i * 2);
        if (litw > 0) px(x + 5, y + 2 + i, Math.min(litw, w - 10), 1, feltLit);
      }
      px(x + 5, y + 2, w - 10, 1, shade(feltLit, 0.14));      // nap sheen along the head cushion
      px(x + 5, y + 10, w - 10, 1, shade(felt, -0.28));       // cushion shadow at the near rail
      // SIX POCKETS cut through the rail — jaw, drop and a brass ring, not a black square
      const pk = [[x + 3, y], [x + (w >> 1) - 2, y - 1], [x + w - 8, y],
                  [x + 3, y + 9], [x + (w >> 1) - 2, y + 10], [x + w - 8, y + 9]];
      for (const p of pk) {
        chamf(p[0], p[1], 5, 4, '#0d1310', 1);
        px(p[0] + 1, p[1], 3, 1, shade(wood, -0.46));         // shadowed jaw
        px(p[0] + 1, p[1] + 1, 3, 2, '#04070a');                // the drop
        px(p[0], p[1] + 3, 5, 1, shade(wood, 0.20));          // brass pocket ring
      }
      // BALLS — the 8-ball still drifts on its 1400ms clock (kept)
      const drift = Math.round(Math.sin(kit.now / 1400 + ph));
      const balls = [[x + 12, y + 4, '#e8e2d2'], [x + (w >> 1) + 1 + drift, y + 6, '#15161a'],
                     [x + w - 15, y + 4, '#a83a32'], [x + 11, y + 8, '#3a5aa8'],
                     [x + w - 13, y + 8, '#caa84a'], [x + (w >> 1) - 6, y + 8, '#3a6a8a'],
                     [x + 21, y + 3, '#4a8a4a']];
      for (const b of balls) {
        px(b[0], b[1] + 2, 3, 1, shade(felt, -0.36));         // contact shadow ON the felt
        chamf(b[0], b[1], 3, 3, b[2], 1);
        px(b[0], b[1], 2, 1, shade(b[2], 0.28));
        px(b[0], b[1], 1, 1, shade(b[2], 0.50));              // soft catch — a white speck reads as a dead pixel
        px(b[0] + 2, b[1] + 2, 1, 1, shade(b[2], -0.36));
        rimEdge(b[0] + 2, b[1] + 1, 1, 1, 0.16);
      }
      // a CUE left lying across the bed — the only line on the whole prop that isn't parallel to a rail
      for (let i = 0; i < 26; i++)
        px(x + 9 + i, y + 10 - Math.round(i * 0.3), 1, 1,
           i < 4 ? '#1c2228' : i < 8 ? '#7a6a4a' : shade('#c9a878', 0.02 + i * 0.004));
      px(x + 17, y - 2, 2, 2, '#3d6a5a'); px(x + 17, y - 2, 2, 1, '#548a76');   // chalk cube on the rail
      for (let i = 0; i < 5; i++) {                                             // triangle rack hung on the rail
        px(x + 24 + i, y - 3 + i, 1, 1, shade(wood, 0.40));
        px(x + 32 - i, y - 3 + i, 1, 1, shade(wood, 0.24));
      }
      // LOW PENDANT BAR — cords, spine, three cone shades. This is the silhouette that does the work.
      for (const cx0 of [x + 14, x + w - 15]) px(cx0, y - 17, 1, 6, '#0b1114');
      chamf(x + 8, y - 12, w - 16, 3, EDGE, 1);
      px(x + 9, y - 11, w - 18, 2, r.face); px(x + 9, y - 11, w - 18, 1, r.lit);
      keyEdge(x + 10, y - 11, 10, 1, 0.24);
      px(x + 9, y - 10, w - 18, 1, shade(r.face, -0.36));
      const pulse = 0.28 + 0.16 * (0.5 + 0.5 * Math.sin(kit.now / 760 + ph));   // kept lamp clock
      for (let s = 0; s < 3; s++) {
        const sx0 = x + 8 + s * 14;
        for (let j = 0; j < 4; j++) {                            // cone shade, widening as it drops
          px(sx0 + 3 - j - 1, y - 9 + j, 5 + j * 2, 1, EDGE);
          px(sx0 + 3 - j, y - 9 + j, 3 + j * 2, 1, j ? shade(r.face, 0.04) : r.lit);
        }
        keyEdge(sx0 + 2, y - 9, 3, 1, 0.24);
        px(sx0 + 8, y - 7, 1, 2, r.dk); rimEdge(sx0 + 8, y - 7, 1, 2, 0.20);
        px(sx0, y - 6, 9, 1, '#ffdca6');                         // the lit mouth of the shade
        bloom(sx0, y - 6, 9, 1, KEY, 0.30);
        spill(sx0, y - 5, 9, KEY, 0.18, 4);                      // the cone of light on its way down
      }
      for (let s = 0; s < 3; s++) {                              // three warm pools landing on the felt
        const sx0 = x + 8 + s * 14;
        glow(sx0 - 1, y + 1, 11, 9, '#ffb84d', pulse * 0.28);
        glow(sx0 + 1, y + 3, 7, 5, '#ffb84d', pulse * 0.24);
      }
      for (const p of pk) glow(p[0], p[1], 5, 4, '#ffb84d', pulse * 0.30);   // pocket liners take the lamp (kept)
    };
    F.quarters_vending = (x, y, w, h, f) => {
      /* ⛔ EDGES SOFTENED, NOTHING ELSE — shipped geometry, shading and colour untouched. The
         universal near-black contour becomes a dark tint so the prop stops reading as a sticker
         cut out and laid on the deck. Same EDGE the couch uses, so the lounge reads as one room. */
      const EDGE = '#161d22';
      // v4 VENDING (1x2) — TALL 3/4, freestanding. The other backlit prop in this room is the fishtank, and
      // the two must not share a light: water is caustic and moving, chilled glass is FLAT cold fluorescent
      // behind product rows. So the interior here is a dead-even tube per shelf with the stock silhouetted
      // against it, and the only warm light on the whole machine is the header and the dispense mouth —
      // two temperatures, 20px apart, which is the strongest depth cue this narrow a prop can get.
      // f.work = the station is busy: the READY lamp burns hotter. Header/chase/ready clocks all preserved.
      const r = RAMP.steel, ph = (f && f.x) || 0, on = !!(f && f.work);
      const cw = w + 1, cold = '#cfe9f5', amber = '#ffb84d';   // the cabinet runs a touch proud of its tile (kept)
      shadow2(x + 1, y + h - 1, cw - 2);
      cable(x + cw - 2, y + 19, x + cw, y + h - 2, 2);         // limp power lead — freestanding, so NO floor socket
      // TALL 3/4 casing: chamfered slab, warm key down the west facet, cool sky bounce down the east
      chamf(x - 1, y - 6, cw + 2, h + 5, EDGE, 2);
      chamf(x, y - 5, cw, h + 3, r.face, 2);
      px(x, y - 3, 1, h - 2, shade(r.face, 0.10)); keyEdge(x, y - 3, 1, 10, 0.12);
      px(x + cw - 1, y - 3, 1, h - 2, r.dk); rimEdge(x + cw - 1, y - 3, 1, h - 2, 0.22);
      chamf(x, y - 9, cw, 4, EDGE, 1);                         // crown cap we look down on
      px(x + 1, y - 8, cw - 2, 2, r.top); px(x + 1, y - 8, cw - 2, 1, r.sheen);
      keyEdge(x + 1, y - 8, 6, 1, 0.26);
      px(x + 1, y - 6, cw - 2, 1, shade(r.top, -0.24));
      // LIT BRAND HEADER, jutting proud — the warm half of the temperature split
      const hb = blink(1600);
      chamf(x - 2, y - 5, cw + 4, 4, EDGE, 1);
      px(x - 1, y - 4, cw + 2, 2, hb ? amber : '#8a5f28');
      px(x + 1, y - 4, 4, 1, '#ffe2b0');                       // header glint (kept)
      bloom(x - 1, y - 4, cw + 2, 2, amber, hb ? 0.30 : 0.12);
      spill(x - 1, y - 2, cw + 2, amber, 0.16, 3);             // warm wash falling onto the glass frame
      px(x - 1, y - 2, cw + 2, 1, shade('#8a5f28', -0.42));  // header underside
      // GLASS: three shelves, each on its own flat tube, stock read as SILHOUETTE not as colour
      inset(x + 2, y - 1, 8, 15, '#0b1418');
      px(x + 3, y, 6, 13, '#16323c');                          // lit back wall of the cabinet
      for (let row = 0; row < 3; row++) {
        const ry = y + row * 4;
        px(x + 3, ry, 6, 1, cold);                             // shelf tube — deliberately NOT wavering
        bloom(x + 3, ry, 6, 1, cold, 0.24);
        for (let c = 0; c < 3; c++) {
          const seed = U.hash('vend' + row + c);               // kept seed so the stock layout never reshuffles
          const base = seed % 2 === 0 ? '#7a2e2e' : '#1f5a63';
          px(x + 3 + c * 2, ry + 1, 2, 2, shade(base, -0.34));
          px(x + 3 + c * 2, ry + 1, 1, 2, shade(base, 0.12));   // cold rim on the backlit edge
          px(x + 3 + c * 2, ry + 1, 2, 1, shade(base, 0.26));   // cap glint
        }
        for (let i = 0; i < 6; i += 2)                         // delivery coil in FRONT of the row —
          px(x + 3 + i, ry + 1 + ((i >> 1) & 1), 1, 1, shade(cold, -0.38));   // this is what says vending, not shelf
        px(x + 3, ry + 3, 6, 1, '#0e2029');                    // shelf lip in its own shadow
      }
      px(x + 3, y + 12, 6, 1, '#0a1a20');                      // one sold-out slot at the bottom
      kit.ctx.globalAlpha = 0.12; px(x + 3, y - 1, 2, 9, '#dff4ff'); px(x + 6, y - 1, 1, 5, '#dff4ff'); kit.ctx.globalAlpha = 1;
      spill(x + 2, y + 13, 8, cold, 0.16, 3);                  // chilled glass pools cold light down the front
      // CONTROL PILLAR east: coin slot, keypad, and the READY lamp that reads f.work
      px(x + 10, y - 1, 2, 15, shade(r.face, 0.06));
      px(x + 10, y - 1, 1, 15, shade(r.face, 0.20)); px(x + 11, y - 1, 1, 15, r.dk);
      rimEdge(x + 11, y - 1, 1, 15, 0.18);
      px(x + 10, y, 2, 1, '#0d1216'); px(x + 10, y + 1, 2, 1, shade(r.face, 0.28));   // coin slot + its lit lip
      for (let i = 0; i < 4; i++) px(x + 10, y + 3 + i * 2, 2, 1, '#9aa49c');           // keypad rows
      const ready = blink(620);
      px(x + 10, y + 12, 1, 1, ready ? (on ? '#7dffb0' : ACC.work) : '#16302a');
      if (ready) bloom(x + 10, y + 12, 1, 1, ACC.work, on ? 0.34 : 0.18);
      // scrolling amber chase strip (clock kept 1:1)
      const sy = y + 14, segs = 5, off = Math.floor(kit.now / 140) % segs;
      px(x + 2, sy, cw - 4, 2, '#241c10');
      for (let s = 0; s < segs; s++) {
        const seg = ((s + off) % 3) !== 0;
        px(x + 2 + s * 2, sy, 2, 1, seg ? amber : '#4a3a1c');
        px(x + 2 + s * 2, sy + 1, 2, 1, seg ? '#b8862f' : '#33290f');
      }
      bloom(x + 2, sy, cw - 4, 2, amber, 0.15 + 0.07 * (0.5 + 0.5 * flick(900, ph)));
      // DISPENSE MOUTH — deep, warm, and with a can actually sitting in the tray waiting to be taken
      chamf(x + 2, y + 17, cw - 4, 5, EDGE, 1);
      px(x + 3, y + 17, cw - 6, 1, shade(r.face, 0.22)); keyEdge(x + 4, y + 17, cw - 9, 1, 0.16);
      px(x + 3, y + 18, cw - 6, 3, '#0d1110');
      px(x + 3, y + 18, cw - 6, 1, shade(r.face, -0.46));    // the lip you reach under
      bloom(x + 4, y + 19, cw - 8, 1, amber, 0.15 + 0.05 * flick(1300, 1));
      px(x + 5, y + 19, 2, 2, '#7a2e2e'); px(x + 5, y + 19, 1, 2, '#a04a44'); px(x + 5, y + 19, 2, 1, '#8a98a8');
      // kick plate + feet with a real floor gap
      px(x + 1, y + 21, cw - 2, 1, r.ao);
      underAO(x + 2, y + 22, cw - 4, 1);
      px(x + 1, y + 22, 2, 2, r.dk); px(x + cw - 3, y + 22, 2, 2, r.dk);
      px(x + 1, y + 22, 1, 1, r.lit); px(x + cw - 3, y + 22, 1, 1, r.lit);
      wear(x + 1, y + 15, cw - 2, 6, 3, shade(r.face, -0.12));
    };
    F.quarters_lockerbank = (x, y, w, h, f) => {
      /* ⛔ EDGES SOFTENED, NOTHING ELSE — shipped geometry, shading and colour untouched. The
         universal near-black contour becomes a dark tint so the prop stops reading as a sticker
         cut out and laid on the deck. Same EDGE the couch uses, so the lounge reads as one room. */
      const EDGE = '#161d22';
      // LOCKER BANK (3x1) — v7. Two things had to change together, and neither is detail.
      //
      // (1) THE LINES. v6 filled the tall carcass with HORIZONTALS: a five-pair louvre stack down every
      //     door, a swage across the middle, a crown band, a wide name plate. Evenly spaced horizontals
      //     over a tall face is the signature of a SERVER RACK — the family this prop stands beside in
      //     the catalog. Lockers are read from their VERTICALS, so the horizontals are cut to one short
      //     vent at the head of each door and every door now carries a full-height HANDLE BAR.
      // (2) THE DOOR RATIO. Three doors across 36px gives each a 10x18 face — barely 1:1.8, which is a
      //     kitchen cupboard. A locker door is at least twice as tall as it is wide. FOUR doors at 8px
      //     over a 24-row bank gets to 1:3 and the prop stops arguing about what it is.
      //
      // Also gone: the crown junk (towel, helmet, ration tins) and half the spill inside the open door.
      // None of it resolved at 3x and all of it competed with the doors for the eye.
      const r = RAMP.gun;
      const dT = y - 15, dH = 24, cT = y - 20;                  // door bank top / height, crown top
      const STILE = '#121816';                                  // the deep gap between doors
      const FACE = shade(r.face, 0.26);                       // door faces sit ABOVE the carcass ramp
      const NDOOR = 4, DW = 8, PITCH = 9, OPEN = 2;             // the open one, counting from the west
      shadow2(x + 1, y + h - 1, w - 2);
      for (const lx of [x + 2, x + (w >> 1) - 1, x + w - 5]) {  // three feet along the long footprint
        px(lx, y + 8, 3, 4, EDGE); px(lx, y + 9, 1, 3, r.lit); px(lx + 1, y + 9, 1, 3, r.dk);
        rimEdge(lx + 2, y + 9, 1, 3, 0.16);
      }
      underAO(x + 5, y + 9, w - 10, 2);
      // ---- CROWN. A tall cabinet still shows a sliver of its TOP from this camera, so the crown is a
      // real foreshortened surface — but a shallow one, and BARE. Stacking gear on it added three more
      // horizontal blocks right where the eye enters the prop.
      chamf(x - 1, cT, w + 2, 6, EDGE, 2);
      px(x, cT + 1, w, 4, r.top);
      px(x, cT + 1, w, 1, r.sheen); keyEdge(x + 1, cT + 1, 10, 1, 0.28);
      px(x, cT + 2, 1, 3, r.lit); px(x + w - 1, cT + 2, 1, 3, r.dk); rimEdge(x + w - 1, cT + 2, 1, 3, 0.20);
      px(x + 1, cT + 4, w - 2, 1, shade(r.top, -0.20));       // front lip of the crown
      px(x + 6, cT + 2, 9, 1, shade(r.top, 0.10));            // one wipe mark, so the top isn't a blank
      // ---- DOOR BANK
      chamf(x - 1, dT - 1, w + 2, dH + 2, EDGE, 2);
      px(x, dT, w, dH, STILE);                                  // the carcass reads as the gaps behind
      px(x, dT, w, 1, r.lit); keyEdge(x + 1, dT, w - 5, 1, 0.16);   // catch under the crown overhang
      for (let d = 0; d < NDOOR; d++) {
        const dx = x + 1 + d * PITCH;
        if (d === OPEN) continue;                               // the open one is built separately below
        // THE DOOR — one tall panel, and its EDGES are the subject: lit west stile, dark east stile,
        // with the carcass colour providing the shadow gap either side for free.
        px(dx, dT + 1, DW, dH - 3, FACE);
        px(dx, dT + 1, DW, 1, shade(FACE, 0.26));             // the door's own top edge
        px(dx, dT + 1, 1, dH - 3, shade(FACE, 0.22)); keyEdge(dx, dT + 2, 1, dH - 6, 0.18);
        px(dx + DW - 1, dT + 1, 1, dH - 3, shade(FACE, -0.34)); rimEdge(dx + DW - 1, dT + 2, 1, dH - 6, 0.20);
        px(dx, dT + dH - 3, DW, 1, shade(FACE, -0.38));
        for (let v = 0; v < 3; v++) {                           // ONE short vent at the head of the door
          px(dx + 2, dT + 3 + v * 2, 4, 1, shade(FACE, -0.52));
          px(dx + 2, dT + 4 + v * 2, 4, 1, shade(FACE, 0.20));
        }
        // FULL-HEIGHT HANDLE BAR — the vertical that says "this pulls open", and the strongest anti-rack
        // cue available: a rack door has a latch, never a stile-length bar.
        px(dx + DW - 3, dT + 10, 2, dH - 16, '#0b100e');
        px(dx + DW - 3, dT + 10, 1, dH - 16, '#8b968f');
        px(dx + DW - 3, dT + 10, 1, 3, '#b9c3bc');              // a glint at the top of the bar
        px(dx + 1, dT + 11, 3, 3, shade(FACE, -0.30));        // a small recessed name card
        px(dx + 1, dT + 11, 3, 1, shade(FACE, -0.50));
        wear(dx + 1, dT + 3, DW - 2, dH - 8, 4, shade(FACE, -0.16));
      }
      // ---- the OPEN door — the read that separates a locker bank from a fence. Its interior is a dim
      // green-grey, not a hole: pure black at this size is a gap in the prop, not a space inside it.
      const dx1 = x + 1 + OPEN * PITCH;
      px(dx1, dT + 1, DW, dH - 3, '#161d1a');
      px(dx1 + 1, dT + 2, DW - 2, dH - 5, '#1d2622');           // the lit back panel of the cavity
      px(dx1, dT + 1, DW, 1, '#0a0f0d');
      px(dx1 + 1, dT + 9, DW - 2, 1, shade(r.face, -0.40));   // ONE shelf, barely catching light
      px(dx1 + 1, dT + 10, DW - 2, 1, '#0b100e');
      px(dx1 + 1, dT + 2, 5, 6, '#3a4632'); px(dx1 + 1, dT + 2, 5, 1, '#54644a');   // a coat on the rail
      px(dx1 + 2, dT + 3, 1, 5, shade('#3a4632', -0.34));
      px(dx1 + 1, dT + 15, 5, 4, '#2b2118'); px(dx1 + 1, dT + 15, 5, 1, '#463527'); // boots on the floor pan
      px(dx1 + 2, dT + 19, 3, 1, shade('#2b2118', -0.34));
      px(dx1 - 4, dT + 1, 4, dH - 3, EDGE);                     // the leaf, swung west across its neighbour
      px(dx1 - 3, dT + 2, 3, dH - 5, shade(FACE, 0.14));
      px(dx1 - 3, dT + 2, 3, 1, shade(FACE, 0.30)); keyEdge(dx1 - 3, dT + 2, 3, 1, 0.22);
      px(dx1 - 1, dT + 2, 1, dH - 5, shade(FACE, -0.42));     // the leaf's shaded inner face
      px(dx1 - 3, dT + 10, 1, 7, '#8b968f');                    // its handle bar, riding round with it
      kit.ctx.globalAlpha = 0.26; px(dx1 - 6, dT + 3, 2, dH - 7, '#000'); kit.ctx.globalAlpha = 1;   // its cast shadow
      // one amber name-tag, BACKLIT AND STEADY, and SMALL. A name plate has nothing to report, so pulsing
      // it would be the locker bank pretending to be an instrument panel — and at 7x3 with a 0.44 bloom
      // it was the brightest object on a cosmetic prop, out-shouting real telemetry elsewhere in the room.
      inset(x + 29, dT + 15, 4, 3, '#10161a');
      px(x + 30, dT + 16, 2, 1, shade('#ffb84d', -0.34));
      bloom(x + 30, dT + 16, 2, 1, '#ffb84d', 0.13);           // bloom lays 3 rings: 0.22 spread to ~6x5
      px(x + 3, dT + 19, 3, 2, '#b56a78'); px(x + 3, dT + 19, 3, 1, '#c98592');   // door 0: worn pink sticker
      px(x, y + 8, w, 1, r.ao);                                 // floor-line AO
    };
    F.quarters_minifridge = (x, y, w, h, f) => {
      /* v67 MINI-FRIDGE (1x1) — rebuilt to Andrew's reference (2026-08-16): a CLOSED upright fridge in
         brushed steel — lit top plane, freezer compartment over a dark seam, one long chrome handle down
         the main door, a small readout panel, and a RED CAN left standing on top.
         ⛔ THE CAN ON TOP IS THE SILHOUETTE. A 1-tile box is a box; one small warm object breaking the
            crown is what makes it read at a glance, and it is the only saturated mark on the prop.
         ⛔ THE SEAM IS A GAP, NOT A LINE. Two doors means a dark recess with the lower door's lit top
            edge under it — a single dark row just looks like a scratch.
         ⛔ blink(2500) is kept as the compressor cycle: the readout ticks on its beat. Nothing else here
            claims a state the harness cannot prove — this prop grants no capability. */
      const EDGE = '#161d22';
      const run = blink(2500);
      const ST = '#7f888f', ST_L = '#a8b1b7', ST_HI = '#c8d0d5', ST_D = '#565e65', ST_DK = '#333a40';
      const base = y + h, T = base - 19, fx = x + 2, fw = 9;

      shadow2(x + 2, base - 1, 8);

      /* ---- THE CAN, standing on the crown ---- */
      px(x + 7, T - 4, 3, 4, EDGE);
      px(x + 7, T - 3, 3, 3, '#a8302a'); px(x + 7, T - 3, 1, 3, '#c8564a');
      px(x + 9, T - 3, 1, 3, '#6e1c18');
      px(x + 7, T - 4, 3, 1, '#aeb8bd'); px(x + 8, T - 4, 1, 1, '#d4dbdf');   // aluminium lid
      px(x + 7, T - 2, 3, 1, shade('#a8302a', 0.22));                       // the label band

      /* ---- CARCASS ---- */
      px(fx - 1, T - 1, fw + 2, 21, EDGE);
      px(fx, T, fw, 2, ST_L);                                                 // the top plane we look down on
      px(fx, T, fw, 1, ST_HI); keyEdge(fx + 1, T, 5, 1, 0.26);
      px(fx, T + 2, fw, 17, ST);
      px(fx, T + 2, 1, 17, ST_L);                                             // lit west facet
      px(fx + fw - 1, T + 2, 1, 17, ST_D); rimEdge(fx + fw - 1, T + 3, 1, 15, 0.18);

      /* ---- FREEZER DOOR over a real seam gap ---- */
      px(fx + 1, T + 3, fw - 2, 4, shade(ST, 0.06));
      px(fx + 1, T + 3, fw - 2, 1, ST_L);
      px(fx + 5, T + 4, 3, 1, ST_DK);                                         // the readout panel
      px(fx + 5, T + 4, 1, 1, run ? '#7fd8c0' : '#3d4a4e');
      px(fx + 5, T + 5, 2, 1, ST_D);
      px(fx + 1, T + 7, fw - 2, 1, '#20262b');                                // the seam recess
      px(fx + 1, T + 8, fw - 2, 1, ST_L);                                     // lower door's lit top edge

      /* ---- MAIN DOOR + the long chrome handle ---- */
      px(fx + 1, T + 9, fw - 2, 9, shade(ST, 0.03));
      px(fx + 1, T + 17, fw - 2, 1, ST_D);
      px(fx + 2, T + 10, 1, 6, '#c2cad0'); px(fx + 2, T + 10, 1, 1, '#e2e8ec');   // the handle
      px(fx + 3, T + 11, 1, 4, '#4a5259');                                        // its shadow on the door
      wear(fx + 1, T + 9, fw - 2, 8, 3, shade(ST, -0.08));

      /* ---- KICK ---- */
      px(fx, T + 19, fw, 1, ST_DK);
      px(fx + 1, base - 1, fw - 2, 1, '#0a0d10');
      underAO(fx + 1, T + 18, fw - 2, 2);
    };

    /* ============ FREESTANDING LOUNGE SET (2026-07-29) ============
       Floor pieces, not table-tops. Each one an idle agent can actually WALK TO — they carry `use`
       descriptors, which is the point of the batch: the catalog had plenty of lounge furniture and
       almost none of it was a destination. */

    F.bookshelf = (x, y, w, h, f) => {
      /* v64 BOOKSHELF (2x1) — PROJECTION FIXED (2026-08-17). v63's art was good and is kept almost
         tone for tone; what was wrong is that it was drawn as a FRONT ELEVATION — the picture you get
         standing at eye level in front of a bookcase. This station is top-down 3/4, and the tell is
         always the same: at eye level every horizontal is a 1px LINE, from above every horizontal is
         a PLANE. v63 had a 2px "crown", 1px shelf boards and books with 1px tops. So:
         ⛔ THE CASE TOP IS A PLANE, NOT A CROWN LINE. 5 rows of timber we look down onto, keyed down
            its WEST rail end to end (a receding surface takes the key on its west rail — put it on the
            far edge and the board reads as a plank STANDING against the wall). Same law the turned
            tables were rebuilt under.
         ⛔ EVERY SHELF BOARD SHOWS ITS TOP. 2 rows of lit board with the books' feet on its FAR edge,
            so the empty front strip of each board is visible in front of the row. That strip is what
            says "we are above this", and it costs two rows.
         ⛔ EVERY BOOK GETS A TOP CAP. A spine is now a short face under a 1px block of page/board seen
            from above — head-edge cream on the leaning ones, cover colour on the upright ones.
         ⛔ THINGS LYING FLAT ARE PLANES TOO. The stack shows its top COVER as a 3-row surface with the
            page edges stepping down in front of it; the plant is a splayed crown around a pot RIM.
         Kept from v63: warm back panel that falls off toward the floor, lit west / shaded east inner
         returns, 2px spines with dark voids between groups, gilt on two books a shelf only, no lamp. */
      const EDGE = '#161d22';
      const cw = w;
      const WD = '#6b4a2c', WD_LIT = '#8a6540', WD_DK = '#3a2614', WD_SHN = '#a37e52';
      const top = y + h - 20;                    // w/h are PIXELS here, never tiles
      /* the row budget, floor line at y+h-1:
         top+0..3  case top plane · +4 rail lit face · +5 rail underside
         +6..10    upper bay · +11..12 middle board top · +13 board front edge
         +14..17   lower bay · +18..19 plinth + toe */
      const TP = top, RAIL = top + 4, U0 = top + 6, BRD = top + 11, L0 = top + 14, PL = top + 18;

      shadow2(x + 1, y + h - 1, cw - 2);

      /* ---- CARCASS ---- */
      chamf(x - 1, top - 1, cw + 2, 21, '#3a2614', 2);   // contour is TIMBER, not a black ring

      /* ---- THE TOP PLANE we look down onto: 4 rows ramping far->near, keyed down the WEST rail ---- */
      // ⛔ the far row is INSET 1px to sit inside the carcass chamfer — a full-width row here leaves a
      //    bare lit corner outside the contour and the whole plane reads as a lid laid on top.
      for (let j = 0; j < 4; j++) { const i = j ? 0 : 1; px(x + i, TP + j, cw - i * 2, 1, shade(WD, -0.20 + j * 0.11)); }
      px(x + 1, TP + 1, 1, 3, WD_LIT); keyEdge(x + 1, TP + 1, 1, 3, 0.20);   // WEST RAIL — end to end, the plane cue
      px(x + cw - 2, TP + 1, 1, 3, WD_DK); rimEdge(x + cw - 2, TP + 1, 1, 3, 0.18);
      px(x + 3, TP + 2, cw - 8, 1, shade(WD, 0.02));                     // ONE long seam, not a dashed grain
      px(x + 2, TP + 3, cw - 4, 1, WD_SHN);                                // the front nosing takes the strip
      keyEdge(x + 2, TP + 3, 8, 1, 0.22);
      /* the top rail's own FACE — short, because height reads and depth does not */
      px(x, RAIL, cw, 1, WD_LIT);
      px(x, RAIL + 1, cw, 1, WD_DK);
      px(x, TP + 3, 1, 3, WD_DK); px(x + cw - 1, TP + 3, 1, 3, shade(WD_DK, -0.30));   // corner mitres

      px(x, U0, 2, 12, WD); px(x + 1, U0, 1, 12, WD_LIT);                  // west stile, inner face lit
      px(x + cw - 2, U0, 2, 12, WD_DK);                                    // east stile, falling away
      px(x + cw - 1, U0, 1, 12, shade(WD_DK, -0.32));
      rimEdge(x + cw - 1, U0 + 1, 1, 10, 0.18);

      /* ---- THE WELL, given three walls ---- */
      px(x + 2, U0, cw - 4, 12, '#241708');                                // warm back panel, never black
      px(x + 2, U0 + 7, cw - 4, 5, '#1a1006');                             // it falls off toward the floor
      px(x + 2, U0, cw - 4, 1, '#0c0703');                                 // the rail's underside, occluding
      px(x + 2, U0, 1, 12, '#40290f');                                     // west inner return, lit
      px(x + cw - 3, U0, 1, 12, '#140c05');                                // east inner return, in shade

      /* ONE BOOK, seen from above: a top cap (the plane), a short spine face under it, a shaded east
         flank. `base` is the board's FAR edge — books are pushed to the back of the shelf. */
      const spine = (bx, bw, c, bh, gilt, base) => {
        px(bx, base - bh, bw, bh, c);                                      // spine face
        px(bx, base - bh, bw, 1, shade(c, 0.34));                        // where the face turns over
        px(bx, base - bh - 1, bw, 1, shade(c, 0.16));                    // THE TOP CAP — the plane from above
        px(bx + bw - 1, base - bh, 1, bh, shade(c, -0.36));
        if (gilt) px(bx, base - bh + 2, bw, 1, '#8a6a2e');
      };
      const row = (bx, base, list) => { for (const e of list) { if (e[0]) spine(bx, e[0], e[1], e[2], e[3], base); bx += e[0] || 1; } };

      /* ---- UPPER SHELF (rows U0..U0+4): a potted plant, then five books ---- */
      px(x + 3, U0 + 3, 4, 2, '#3c4349');                                  // pot: the body...
      px(x + 3, U0 + 2, 4, 1, '#6e7982'); px(x + 4, U0 + 2, 2, 1, '#8b959d');   // ...and its RIM, seen from above
      px(x + 6, U0 + 4, 1, 1, '#262b30');
      px(x + 4, U0 + 1, 2, 1, '#79a84c');                                  // the crown splayed round the rim
      px(x + 3, U0 + 2, 1, 1, '#31552a'); px(x + 6, U0 + 2, 1, 1, '#4e7a34');
      px(x + 4, U0, 1, 1, '#4e7a34'); px(x + 6, U0 + 1, 1, 1, '#31552a');
      row(x + 8, U0 + 5, [[2, '#4a6b34', 4, 0], [0], [2, '#8a3038', 3, 1], [3, '#7d6a2a', 4, 0],
                          [0], [2, '#33518a', 3, 0], [2, '#6b4a2a', 4, 1]]);

      /* ---- MIDDLE BOARD: 2 rows of TOP SURFACE (the books stand on its far edge) + a front edge ---- */
      px(x + 2, BRD, cw - 4, 2, WD);
      px(x + 2, BRD, cw - 4, 1, shade(WD, 0.14));
      px(x + 2, BRD + 1, cw - 4, 1, WD_LIT);                               // the strip we see IN FRONT of the books
      px(x + 2, BRD, 1, 2, WD_LIT);                                        // keyed down the west rail again
      px(x + cw - 3, BRD, 1, 2, WD_DK);
      px(x + 2, BRD + 2, cw - 4, 1, '#0a0602');                            // the board's own thickness

      /* ---- LOWER SHELF (rows L0..L0+3): three books, a framed plate on a box, a stack lying flat ---- */
      row(x + 3, L0 + 4, [[2, '#2f4a7a', 3, 1], [0], [2, '#a8863c', 3, 0], [2, '#3f6b3a', 2, 0]]);
      px(x + 11, L0 + 3, 4, 1, '#463d34'); px(x + 11, L0 + 2, 4, 1, '#635a4e');   // the box it stands on, top lit
      px(x + 11, L0 + 1, 4, 1, '#4e565c'); px(x + 11, L0, 4, 1, '#6d767c');       // the plate, its frame's top edge
      px(x + 12, L0 + 1, 2, 1, '#222a30'); px(x + 12, L0 + 1, 1, 1, '#8e9aa0');
      /* the stack: a TOP COVER plane, then the page edges stepping down in front of it */
      px(x + 16, L0 + 1, 5, 2, '#6b2a32');
      px(x + 16, L0 + 1, 5, 1, '#8d3c46'); px(x + 16, L0 + 1, 1, 2, '#8d3c46');   // lit far edge + west rail
      px(x + 20, L0 + 2, 1, 1, '#4a1b21');
      for (let s = 0; s < 2; s++) {                                               // the books beneath, edges only
        const c = ['#2f4a7a', '#b8b2a0'][s];
        px(x + 16 - s, L0 + 3 + s, 5, 1, c);
        px(x + 16 - s, L0 + 3 + s, 1, 1, shade(c, 0.30));
      }

      /* ---- PLINTH ---- */
      px(x, PL, cw, 1, WD_LIT); keyEdge(x + 1, PL, 8, 1, 0.18);
      px(x, PL + 1, cw, 1, WD);
      px(x + 1, PL + 2, cw - 2, 1, WD_DK);
      wear(x, TP + 1, cw, 2, 3, shade(WD, -0.12));
      wear(x, PL, cw, 2, 3, shade(WD, -0.12));
      px(x + 1, y + h - 1, cw - 2, 1, '#0b0704');                          // toe shadow on the deck
    };

    F.beanbag = (x, y, w, h, f) => {
      /* v65 BEANBAG (1x1) — the pink pebble fixed. Same slump silhouette (it is the only prop in the
         catalog with no straight line and that is worth keeping), but rebuilt on three counts:
         ⛔ VALUE, NOT HUE. The old lit tone was #b06584 — the brightest thing in the lounge sat on a
            1-tile floor cushion. The mulberry identity is kept and the whole ramp drops into the low
            half, which is where a large soft body belongs.
         ⛔ THE DENT HAS TO BE A BOWL. A dark patch is a stain; a bowl is a dark floor, a shaded near
            wall and a FAR RIM that catches the key. Three marks, and the sack reads as sat-in.
         ⛔ THE TUCK IS WHERE IT MEETS THE DECK. Fabric under its own weight goes almost black and
            spreads — without that the sack floats no matter how well the crown is modelled. */
      const EDGE = '#2a1622';
      kit.ctx.globalAlpha = 0.26; px(x + 1, y + 10, 11, 2, '#000'); kit.ctx.globalAlpha = 1;
      const lit = '#8f5069', c = '#6e3a4e', dk = '#472634', deep = '#2b1420';
      const rows = [[4, 5], [3, 7], [2, 9], [1, 10], [1, 11], [0, 12], [0, 12], [0, 12], [1, 11]];
      rows.forEach((s, j) => px(x + s[0] - 1, y + 2 + j - 1, s[1] + 2, 3, EDGE));      // tinted halo, blob not box
      rows.forEach((s, j) => px(x + s[0], y + 2 + j, s[1], 1,
        j < 2 ? lit : j < 5 ? c : j < 7 ? shade(c, -0.14) : dk));                   // crown -> swell -> tuck

      /* ---- THE SITTING BOWL: far rim lit, near wall shaded, floor deep ---- */
      px(x + 4, y + 2, 4, 1, shade(lit, 0.26)); keyEdge(x + 4, y + 2, 4, 1, 0.22);  // far rim takes the key
      px(x + 4, y + 3, 4, 1, shade(c, -0.22));                                      // the bowl's near wall
      px(x + 4, y + 4, 3, 1, deep);                                                   // its floor
      px(x + 3, y + 5, 3, 1, shade(c, -0.10));                                      // crease running out of it

      /* ---- PIPING SEAM round the middle: lit on the west shoulder, lost on the east ---- */
      px(x + 1, y + 6, 5, 1, shade(c, 0.16));
      px(x + 6, y + 6, 5, 1, shade(c, -0.24));
      px(x + 1, y + 4, 1, 3, shade(lit, 0.04));                                     // west flank highlight

      /* ---- THE TUCK: fabric spreading under its own weight, and the deck line under it ---- */
      px(x + 1, y + 9, 10, 1, shade(dk, -0.24));
      px(x + 1, y + 10, 10, 1, deep);
      for (let i = 0; i < 5; i++) {                                                   // sparse nap, kept off the bowl
        const k = U.hash('bb' + x + i);
        px(x + 2 + (k % 9), y + 6 + ((k >>> 5) % 3), 1, 1, shade(c, 0.12));
      }
      px(x + 10, y + 5, 1, 1, '#8a6f34');                                             // the little brand tag
    };
    /* ============ THE COLOUR SHELF (2026-08-17) ============
       Andrew's brief: the station is hard to make look good because there are too FEW props, too many
       face the same way, and almost none carry colour. These are the answer to the third and the
       hardest: each is a FLOOR-SIZED object (never a tabletop trinket) built around ONE saturated
       identity — cyan glass, racing red, plasma violet, soda orange — so a room furnished from this
       shelf stops reading as a grey machine hall.
       ⛔ COLOUR IS LOCAL, LIGHT IS NOT. A prop may own any hue it likes; it is still lit by the
          station's warm west KEY and cool east SKY, and its contour is still a dark tint of its OWN
          hue. Saturated art under the shipped lightmap is the whole trick — a prop that lights itself
          differently from the room reads as a sticker.
       ⛔ ONE SILHOUETTE, THEN FILLS. Paint the whole outline first, then interiors over it. Outlining
          each panel separately is what turned an earlier batch into cabinets. */

    /* ⛔⛔⛔ THE CLAW-MACHINE RECIPE (2026-08-17, the only one of the first four Andrew kept).
       Four props were shown; three were rejected and the CLAW MACHINE was kept, so what it does is
       now the pattern for this shelf, and the three failures say why:
         1. STACKED BANDS, not one shape. Lit sign → window → contents → control band → plinth. The
            plasma column was a single tall shape (a lamp, not an object) and the soda fountain was a
            flat front (a beige box).
         2. A WINDOW WITH CONTENTS IN IT. The prizes are what make a claw machine; the read is always
            what is INSIDE, never the casing. Every prop below has something visible behind glass.
         3. ONE SATURATED BODY HUE + small saturated hardware. Not a grey box with a colour patch.
         4. UPRIGHT AND FLOOR-SIZED (1x2 minimum). The racing seat failed partly on size — one tile
            cannot carry an identity that has to compete with a 5-tile couch across the room. */







    F.pinball = (x, y, w, h, f) => {   // 1x2 — v6 REBUILD. A pinball machine IS its playfield ("a prop is its
      /* ⛔ EDGES SOFTENED, NOTHING ELSE — shipped geometry, shading and colour untouched. The
         universal near-black contour becomes a dark tint so the prop stops reading as a sticker
         cut out and laid on the deck. Same EDGE the couch uses, so the lounge reads as one room. */
      const EDGE = '#161d22';
      // top surface"), and v5 gave the playfield 4 rows of dark glass under a 9-row backbox — the identity
      // was a sliver under a head. Now the machine is a WEDGE first: a raked 10-row playfield plane between
      // side walls, a plunger knob breaking the silhouette east, chrome legs, and the backbox sized to serve
      // the field, not outrank it. f.work = an agent is really on the sticks.
      const r = RAMP.steel, ph = (f && f.x) || 0, base = y + h;   // h is PIXELS here, never tiles
      const played = !!(f && f.work);
      shadow2(x + 1, base - 1, 11);
      // chrome legs — front pair splayed a px outward at the foot, the machine's stance
      for (const [lx, dxx] of [[x + 1, -1], [x + 10, 1]]) {
        px(lx + dxx, base - 2, 2, 2, EDGE); px(lx, base - 5, 2, 3, EDGE);
        px(lx + dxx, base - 2, 1, 2, '#8a97a0'); px(lx, base - 5, 1, 3, '#8a97a0');
        px(lx + dxx + 1, base - 2, 1, 2, '#3c464d'); px(lx + 1, base - 5, 1, 3, '#3c464d');
      }
      underAO(x + 3, base - 4, 7, 3);
      // CABINET — the wedge. Body walls rise to hold the raked field; the west wall carries the side art.
      chamf(x - 1, base - 17, 15, 13, EDGE, 1);
      px(x, base - 16, 13, 11, r.face);
      px(x, base - 16, 1, 11, r.lit); keyEdge(x, base - 16, 1, 6, 0.22);          // lit west wall
      px(x + 12, base - 16, 1, 11, r.dk); rimEdge(x + 12, base - 16, 1, 11, 0.20); // shaded east wall
      px(x, base - 9, 1, 3, ACC.lounge); px(x, base - 12, 1, 2, shade(ACC.lounge, -0.30));   // side art flash
      // PLAYFIELD — the raked plane, far edge lifted: brighter at the north, falling to the near lip
      const pf = base - 15, pw = 9, pfx = x + 2;                  // field x+2..x+10; x+11 is the shooter lane
      px(pfx - 1, pf - 1, pw + 3, 9, EDGE);
      for (let j = 0; j < 8; j++) {
        const t = j / 7;
        px(pfx, pf + j, pw, 1, shade('#1b3038', 0.30 - t * 0.52));   // rake: light falls off toward the player
      }
      px(pfx, pf - 1, pw, 1, '#4d666f');                          // far edge catches the room — the tilt's tell
      px(pfx + pw, pf - 1, 1, 9, shade(r.face, -0.34));         // shooter-lane wall
      px(pfx + pw + 1, pf, 1, 8, '#101b20');                      // the lane itself
      // rollover arcs at the head of the field — two stepped guides, pure pinball vocabulary
      px(pfx, pf, 2, 1, '#33555f'); px(pfx + 1, pf + 1, 1, 1, '#33555f');
      px(pfx + pw - 2, pf, 2, 1, '#33555f'); px(pfx + pw - 2, pf + 1, 1, 1, '#33555f');
      // pop bumpers — round caps with a lit core; they FIRE under play, breathe dim in attract
      const bump = (bx, by, c, per, k) => {
        const on = played ? blink(per, ph + k) : blink(per * 3, ph + k);
        px(bx, by, 2, 2, shade(c, on ? -0.05 : -0.55));
        px(bx, by, 1, 1, shade(c, on ? 0.38 : -0.35));
        if (on && played) bloom(bx, by, 2, 2, c, 0.30);
      };
      bump(pfx + 1, pf + 2, ACC.alert, 430, 0);
      bump(pfx + 5, pf + 1, ACC.flow, 610, 1);
      bump(pfx + 3, pf + 4, ACC.data, 790, 2);
      // slingshots + flippers at the near end — the two little levers ARE the game
      px(pfx + 1, pf + 6, 2, 1, '#9fb0b2'); px(pfx + 1, pf + 5, 1, 1, shade('#9fb0b2', -0.3));
      px(pfx + 6, pf + 6, 2, 1, '#9fb0b2'); px(pfx + 7, pf + 5, 1, 1, shade('#9fb0b2', -0.3));
      // the ball: in play it ricochets the field on a hash walk; idle it waits in the shooter lane
      if (played) {
        const bk = U.hash('pb' + (Math.floor(kit.now / 240) + ph));
        px(pfx + 1 + (bk % (pw - 2)), pf + 1 + ((bk >>> 4) % 5), 1, 1, '#eef6f8');
      } else {
        px(pfx + pw + 1, pf + 7, 1, 1, '#b9c6cb');
      }
      // FRONT FACE under the near lip — coin door west, and the plunger knob jutting out the east flank
      px(x + 1, base - 6, 11, 1, shade(r.face, -0.42));         // near lip shadow line
      px(x + 3, base - 5, 3, 2, '#10161a'); px(x + 4, base - 4, 1, 1, '#c9a24a');   // coin door + slot glint
      px(x + 12, base - 8, 3, 2, EDGE); px(x + 13, base - 8, 2, 1, '#b8434f');      // plunger rod + red knob
      px(x + 14, base - 8, 1, 1, shade('#b8434f', 0.30));
      // BACKBOX — narrower than the cab, standing at the head: marquee, score reels, speaker dots
      px(x + 1, base - 27, 11, 11, EDGE);
      px(x + 2, base - 26, 9, 9, '#161d24');
      px(x + 2, base - 26, 9, 1, '#2c3944'); keyEdge(x + 2, base - 26, 5, 1, 0.24);
      px(x + 10, base - 25, 1, 8, '#0c1116');                     // shaded east reveal
      const hot = played || blink(1400, ph);
      px(x + 3, base - 25, 7, 2, shade(ACC.lounge, hot ? 0.05 : -0.45));          // marquee band
      px(x + 4, base - 25, 2, 1, '#ffd0ee'); px(x + 7, base - 24, 2, 1, shade(ACC.lounge, 0.30));  // title
      bloom(x + 3, base - 25, 7, 2, ACC.lounge, played ? 0.40 : hot ? 0.22 : 0.10);
      px(x + 3, base - 22, 7, 3, '#0d0a14');                      // backglass art well
      for (let i = 0; i < 4; i++) {                               // score reels — they ROLL under play
        const dg = played ? (Math.floor(kit.now / 180) + i * 3 + ph) % 4 : 0;
        px(x + 3 + i * 2, base - 21, 1, 1, played ? ['#ffd34a', '#e8b83a', '#ffe27a', '#caa22e'][dg] : '#4a3a1a');
      }
      px(x + 3, base - 18, 1, 1, '#232d33'); px(x + 9, base - 18, 1, 1, '#232d33'); // speaker dots
      scanl(x + 3, base - 22, 7, 3, 0.16);
      px(x + 2, base - 16, 9, 1, shade(r.face, -0.30));         // neck shadow where the head meets the body
      spill(pfx, pf, pw, ACC.lounge, played ? 0.16 : 0.06, 3);    // marquee light pooling down the glass
    };
    F.industrial_bench = (x,y,w,h) => {
      const r=EQUIPMENT,s=MAT.fabric,b=INSTRUMENT,floor=y+h;
      shadow2(x+1,floor-1,w-2);
      for(const xx of [x+3,x+w-5]){px(xx,floor-6,2,6,b.dk);px(xx,floor-1,3,1,b.mid);}
      topFace(x+1,floor-11,w-2,7,s);frontFace(x+1,floor-4,w-2,2,s);
      // Seen from behind, matching the couch sitter sandwich already used by world.js.
      chamf(x,floor-8,w,8,r.ink,2);chamf(x+1,floor-7,w-2,6,r.face,1);
      px(x+2,floor-7,w-4,2,r.top);px(x+2,floor-2,w-4,1,r.dk);
      for(let xx=x+12;xx<x+w-2;xx+=12)px(xx,floor-6,1,4,r.dk);
      if(remasterStyle())for(let xx=x+3;xx<x+w-4;xx+=10){
        px(xx,floor-5,6,2,b.ao);px(xx+1,floor-5,4,.5,b.top);
        captiveBolt(xx,floor-7,r);captiveBolt(xx+6,floor-2,r);px(xx+1,floor-2,3,.5,'#786847');
      }
    };
  }
  const parts = root.PropSpritesParts || (root.PropSpritesParts = {});
  parts.furniture = register;
  if (typeof module !== 'undefined' && module.exports && typeof require === 'function') module.exports = register;
})(typeof globalThis !== 'undefined' ? globalThis : this);
