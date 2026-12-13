/* STARNET — propsprites-decor.js : decor, tabletop, greenery, cold lab, aimed props, storage, industrial kit, and station addition painters.
   Loaded before app/propsprites.js; registers its F.<prop> painters on globalThis.PropSpritesParts.decor. */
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


    F.rackV = (x, y, w, h, f) => {
      // RACK V (1x2) — TALL 3/4 server tower, the STORAGE family's machine end. Shares the family's
      // language (chamfered cap, warm crown key, cool east rim, hazard-ticked base) but its "contents" are
      // blades instead of cargo. Every LED row / link light / PSU blink is kept, now with real falloff so
      // the lights sit IN the chassis instead of on top of it.
      const r = RAMP.steel, cw = w, rise = 7, topY = y - rise, botY = y + h - 1, ph = (f && f.x) || 0;
      shadow2(x + 1, botY, cw - 2);
      // silhouette + slim east flank that gives the tower its depth
      chamf(x - 1, topY - 5, cw + 2, botY - topY + 6, LINE, 2);
      px(x + cw - 3, topY - 1, 2, botY - topY, r.dk);
      rimEdge(x + cw - 2, topY + 1, 1, botY - topY - 3, 0.22);          // cool sky bounce down the shade flank
      px(x + 1, topY, cw - 4, (botY - 1) - topY, r.face);               // front chassis
      px(x + 1, topY, 1, (botY - 1) - topY, r.lit);                     // west sheen column
      px(x + 2, topY, cw - 5, 1, shade(r.face, 0.14));
      // chamfered cap we look down onto
      chamf(x, topY - 4, cw - 2, 4, LINE, 1);
      px(x + 1, topY - 3, cw - 4, 3, r.top);
      px(x + 1, topY - 3, cw - 4, 1, r.sheen); keyEdge(x + 1, topY - 3, 4, 1, 0.30);
      px(x + 1, topY - 1, cw - 4, 1, shade(r.top, -0.18));            // cap front lip
      px(x + 2, topY - 3, 1, 1, shade(r.sheen, 0.30)); px(x + cw - 5, topY - 3, 1, 1, r.dk);
      // rail posts framing the rack units
      px(x + 2, topY + 1, 1, (botY - 3) - topY, shade(r.face, 0.20));
      px(x + cw - 4, topY + 1, 1, (botY - 3) - topY, r.dk);
      // 5 rack units: blade body, status LED, label, link light, vent slot
      for (let u = 0; u < 5; u++) {
        const uy = topY + 1 + u * 5;
        px(x + 3, uy, cw - 7, 4, u % 2 ? '#1c242c' : '#212a34');        // blade body
        px(x + 3, uy, cw - 7, 1, u % 2 ? '#2a3540' : '#2e3a46');        // unit top catch
        keyEdge(x + 3, uy, 3, 1, 0.10);
        px(x + 3, uy + 4, cw - 7, 1, '#0f151b');                        // seam shadow between units
        const st = blink(420 + u * 110, ph + u);
        px(x + 4, uy + 1, 1, 1, st ? '#7fd0ff' : '#16242e');            // status LED
        if (st) bloom(x + 4, uy + 1, 1, 1, '#7fd0ff', 0.26);
        px(x + 5, uy + 1, 2, 1, '#2a3640');                             // label strip
        const lk = blink(700, ph + u * 2);
        px(x + 7, uy + 1, 1, 1, lk ? ACC.work : '#16302a');             // link light
        if (lk) bloom(x + 7, uy + 1, 1, 1, ACC.work, 0.22);
        px(x + 4, uy + 3, cw - 9, 1, '#141b22');                        // vent slot
        px(x + 5, uy + 3, 1, 1, '#1e2832'); px(x + 7, uy + 3, 1, 1, '#1e2832');
      }
      // PSU strip at the base + the hazard ticks that mark it as bolted hardware
      px(x + 3, botY - 3, cw - 7, 2, '#161d24');
      px(x + 3, botY - 3, cw - 7, 1, shade(r.face, -0.10));
      const psu = blink(1300, ph);
      px(x + 4, botY - 2, 2, 1, psu ? '#ff9d2e' : '#33241a');
      if (psu) bloom(x + 4, botY - 2, 2, 1, '#ff9d2e', 0.20);
      px(x + cw - 5, botY - 2, 1, 1, blink(1600, ph + 3) ? ACC.work : '#16302a');
      px(x + 3, botY - 4, 2, 1, '#8a7434');                             // hazard tick, shared storage-family mark
      cable(x + cw - 4, botY - 3, x + cw - 1, botY, 1.4);               // power lead sagging off the back corner
      // freestanding feet + under-gap AO
      px(x + 1, botY - 1, 2, 2, r.dk); px(x + cw - 5, botY - 1, 2, 2, r.dk);
      px(x + 1, botY - 1, 1, 1, r.lit); px(x + cw - 5, botY - 1, 1, 1, r.lit);
      underAO(x + 3, botY, cw - 8, 1);
    };

    F.coffee = (x, y, w, h, f) => {   // v4 brewer — ONE chamfered column, the hot alcove is the only lit thing
      const r = RAMP.steel, rdy = blink(1200);                    // brew-ready lamp (kept)
      shadow2(x + 2, y + 11, 9);                                  // freestanding decor: contact only, no deckplate
      // waiting mug on the deck, west — the scale cue that tells you this is counter-height, not a server rack
      px(x - 1, y + 8, 4, 4, LINE); px(x, y + 9, 2, 2, '#3a6a62'); px(x, y + 9, 2, 1, '#5aa89c');
      px(x + 2, y + 10, 1, 1, '#2a4a44');
      // the column: one bold chamfered mass. v3 drew a rounded box; the 2px cuts are what stop it reading
      // as a filing cabinet at 3x.
      chamf(x + 2, y - 3, 9, 15, LINE, 2);
      chamf(x + 3, y - 2, 7, 13, r.face, 2);
      px(x + 3, y - 1, 1, 9, r.lit); px(x + 9, y - 1, 1, 9, r.dk);
      rimEdge(x + 9, y - 1, 1, 9, 0.20);                          // cool sky bounce down the shade flank
      px(x + 3, y + 10, 7, 1, r.ao);                              // floor-line AO
      // head cap OVERHANGS the column so the silhouette steps — a straight tube reads as a pipe
      chamf(x + 1, y - 6, 11, 4, LINE, 1);
      chamf(x + 2, y - 5, 9, 3, r.top, 1);
      px(x + 3, y - 5, 7, 1, r.sheen); keyEdge(x + 3, y - 5, 4, 1, 0.30);   // warm key on the water lid
      px(x + 6, y - 5, 1, 3, shade(r.top, -0.26));              // lid seam
      px(x + 9, y - 5, 1, 1, shade(r.top, 0.34));               // hinge catch (soft, not a white speck)
      px(x + 2, y - 3, 9, 1, shade(r.top, -0.24));              // front lip of the cap
      // brew ALCOVE — a real hole cut into the column. Cutting a void into the mass is worth more at 12px
      // than any amount of surface detail: it gives the prop an interior.
      inset(x + 4, y + 1, 5, 7, '#0a0f12');
      px(x + 5, y + 1, 3, 1, '#1a2228'); px(x + 6, y + 2, 1, 1, '#0d1216');   // spout housing + spout
      const lvl = 1 + Math.floor(((kit.now / 4000) % 1) * 3);         // pot slowly fills (kept)
      px(x + 5, y + 3, 3, 1, '#8a98a8');                          // carafe rim
      px(x + 5, y + 4, 3, 3, '#141b1e');
      px(x + 5, y + 7 - lvl, 3, lvl, '#2f4a46'); px(x + 5, y + 7 - lvl, 3, 1, '#4a706a');
      px(x + 5, y + 4, 1, 3, '#2a363c');                          // glass shine, west
      px(x + 8, y + 4, 1, 2, '#6a7888');                          // carafe handle
      if (blink(400)) px(x + 6, y + 2, 1, 1, '#3e5e58');          // drip stream (kept)
      px(x + 4, y + 8, 5, 1, '#241c14'); px(x + 5, y + 8, 2, 1, '#3a2c20');   // drip tray + old stain (kept)
      // control strip. The lamp is 1px, so it earns its read from FALLOFF, not brightness.
      px(x + 4, y, 5, 1, shade(r.face, -0.34));
      px(x + 4, y, 1, 1, rdy ? ACC.work : '#1c2a22');
      px(x + 6, y, 1, 1, '#222c32'); px(x + 8, y, 1, 1, '#222c32');   // buttons (kept)
      if (rdy) { bloom(x + 4, y, 1, 1, ACC.work, 0.34); spill(x + 4, y + 1, 5, ACC.work, 0.10, 3); }
      px(x + 4, y + 9, 2, 1, '#caa84a');                          // serial tag
      if (blink(600)) { px(x + 4, y - 8, 1, 2, '#8a8a8a'); px(x + 7, y - 9, 1, 2, '#6a6a6a'); } // steam (kept)
    };

    F.plant = (x, y, w, h, f) => {   // v4 potted palm — genuinely tapered pot, open fronds lit warm W / cool E
      const r = RAMP.gun;
      shadow2(x + 2, y + 11, 8);
      // POT: a real taper (wide rim -> narrow foot), not a rounded box. The rim is a top surface we look
      // down into, which is what sells the oblique projection on a prop this small.
      for (let j = 0; j < 7; j++) { const i = j >> 1; px(x + 1 + i, y + 5 + j, 10 - i * 2, 1, LINE); }
      for (let j = 0; j < 5; j++) {
        const i = (j + 1) >> 1;
        px(x + 2 + i, y + 6 + j, 8 - i * 2, 1, r.face);
        px(x + 2 + i, y + 6 + j, 1, 1, r.lit);
        px(x + 9 - i, y + 6 + j, 1, 1, r.dk);
      }
      rimEdge(x + 8, y + 6, 1, 4, 0.20);                          // cool sky down the shade side of the pot
      px(x + 4, y + 10, 4, 1, r.ao);                              // foot in shadow
      chamf(x + 1, y + 3, 10, 3, LINE, 1);                        // rim lip, drawn over the body
      px(x + 2, y + 4, 8, 1, '#1d1812');                          // soil in the bowl
      px(x + 4, y + 4, 2, 1, '#2a2218'); px(x + 8, y + 4, 1, 1, '#2a2218');   // clods
      px(x + 2, y + 5, 8, 1, r.sheen); keyEdge(x + 2, y + 5, 4, 1, 0.32);     // rim catches the ceiling strip
      px(x + 9, y + 5, 1, 1, r.dk);
      // FOLIAGE: open palm fronds with real gaps. A solid green mass reads as a bush-shaped blob at 3x;
      // the gaps are the silhouette. West leaves take the warm key, east leaves take the cold sky bounce.
      px(x + 5, y - 2, 2, 6, '#256032');                          // stalk
      px(x + 5, y - 8, 2, 6, '#2e7a3e');                          // centre leaf rises well above the tile
      px(x + 5, y - 8, 1, 2, '#5ec46e'); keyEdge(x + 5, y - 8, 1, 2, 0.30);
      px(x + 3, y - 6, 2, 1, '#3a9a4e'); px(x + 2, y - 5, 2, 2, '#3a9a4e');   // west frond arcs out...
      px(x + 1, y - 3, 2, 2, '#3a9a4e'); px(x + 1, y - 3, 1, 1, '#5ec46e');   // ...and down, tip lit
      keyEdge(x + 1, y - 3, 1, 1, 0.26);
      px(x + 7, y - 6, 2, 1, '#2a6a36'); px(x + 8, y - 5, 2, 2, '#2a6a36');   // east frond (shade side)
      px(x + 9, y - 3, 2, 2, '#2a6a36'); px(x + 10, y - 3, 1, 1, '#4aa45a');
      rimEdge(x + 9, y - 3, 2, 2, 0.20);                          // sky bounce on the shaded fronds
      px(x + 3, y, 2, 2, '#256032'); px(x + 3, y + 2, 1, 2, '#256032');       // west drooper over the rim
      px(x + 8, y, 2, 2, '#1f5228'); px(x + 9, y + 2, 1, 2, '#1f5228');       // east drooper
      px(x + 5, y - 3, 1, 1, '#1f5228'); px(x + 6, y, 1, 3, '#1f5228');       // stem shadows into the pot
      px(x + 8, y + 7, 1, 2, '#56645c');                          // moisture probe — a dead metal stake, never a lamp
      px(x + 8, y + 7, 1, 1, '#3c4a46');                           // its unlit head, read by shape not by glow
    };


    /* ---- DECOR EXPANSION (2026-07-15): theming set, same v2 oblique kit ---- */


    F.lavalamp = (x, y, w, h, f) => {   // v4 lava lamp — tall tapered glass, wax lit from INSIDE with falloff
      const r = RAMP.steel;
      shadow2(x + 3, y + 11, 6);
      // pedestal foot + cap are the only metal; keeping them small is what makes the glass read as glass
      chamf(x + 3, y + 8, 6, 4, LINE, 1);
      px(x + 4, y + 9, 4, 1, r.top); keyEdge(x + 4, y + 9, 2, 1, 0.26);
      px(x + 4, y + 10, 4, 1, r.face); px(x + 4, y + 11, 4, 1, r.ao);
      rimEdge(x + 7, y + 9, 1, 2, 0.20);
      // tapered glass: narrow neck widening to the base, drawn as an outline shell over a dark interior
      px(x + 4, y - 6, 4, 3, LINE); px(x + 3, y - 3, 6, 5, LINE); px(x + 2, y + 2, 8, 7, LINE);
      px(x + 5, y - 5, 2, 3, '#1a0d1c'); px(x + 4, y - 2, 4, 4, '#1a0d1c'); px(x + 3, y + 2, 6, 6, '#1a0d1c');
      px(x + 5, y - 5, 1, 3, '#33203a'); px(x + 4, y - 2, 1, 4, '#33203a'); px(x + 3, y + 2, 1, 6, '#33203a');
      keyEdge(x + 3, y + 3, 1, 4, 0.18);                          // the warm key rides the west curve of the glass
      rimEdge(x + 8, y + 3, 1, 4, 0.24);                          // cold sky on the east curve
      px(x + 4, y - 7, 4, 1, r.top); px(x + 5, y - 8, 2, 1, r.face);   // metal cap
      keyEdge(x + 4, y - 7, 2, 1, 0.26);
      // wax: a hot pool at the bottom and two blobs on offset clocks (kept). The lamp is the light source,
      // so the glow starts INSIDE the glass and falls off outward.
      px(x + 4, y + 5, 4, 3, '#a63d8f'); px(x + 4, y + 5, 4, 1, '#c44ba6');
      bloom(x + 4, y + 5, 4, 3, '#ff6ad5', 0.24);                 // the pool is the brightest thing in the prop
      const b1 = y + 4 - Math.floor(((kit.now / 620) + x) % 11);      // wraps bottom -> top (kept clocks)
      const b2 = y + 4 - Math.floor(((kit.now / 940) + x * 3 + 5) % 11);
      for (const by of [b1, b2]) {
        if (by > y + 4 || by < y - 5) continue;
        const half = (by < y - 2) ? 5 : (by < y + 2 ? 4 : 3);     // keep the blob inside the taper
        px(x + half, by, 2, 2, '#ff6ad5');
        px(x + half, by, 1, 1, '#ffc4ee');                        // blob highlight
        bloom(x + half, by, 2, 2, '#ff6ad5', 0.20);
      }
      bloom(x + 3, y - 3, 6, 11, '#ff6ad5', 0.09 + 0.05 * (flick(1100, x) * 0.5 + 0.5));   // kept breathing haze
    };

    F.crt_pile = (x, y, w, h, f) => {   // v4 scrap stack — two dead CRTs, the top tube still whispering static
      // blocks:true: a genuine solid on the deck, so it keeps its full contact shadow and its mass. The
      // OVERHANG of the top set is the silhouette — a neatly aligned stack reads as a cabinet.
      const r = RAMP.gun;
      shadow2(x + 1, y + 11, 10);
      // bottom CRT, face-on, dead
      chamf(x, y + 4, 11, 8, LINE, 1);
      px(x + 1, y + 5, 9, 6, r.face);
      px(x + 1, y + 5, 9, 1, r.lit); keyEdge(x + 1, y + 5, 5, 1, 0.20);
      px(x + 9, y + 6, 1, 4, r.dk); rimEdge(x + 9, y + 6, 1, 4, 0.20);
      px(x + 1, y + 10, 9, 1, r.ao);
      inset(x + 2, y + 6, 5, 4, '#0a0f12');
      px(x + 3, y + 7, 3, 1, '#161f1a'); px(x + 3, y + 8, 1, 1, '#121a16');   // dead glass keeps a reflection
      px(x + 8, y + 6, 2, 1, '#222c32'); px(x + 8, y + 7, 2, 1, '#222c32');   // vent slits
      px(x + 8, y + 9, 1, 1, '#2a1414');                          // dead power LED
      wear(x + 1, y + 5, 9, 5, 4, shade(r.face, -0.14));
      // top CRT, smaller and shoved askew so the stack looks dumped, not shelved
      chamf(x + 2, y - 4, 9, 9, LINE, 1);
      px(x + 3, y - 3, 7, 7, r.top);
      px(x + 3, y - 3, 7, 1, r.sheen); keyEdge(x + 3, y - 3, 4, 1, 0.28);
      px(x + 9, y - 2, 1, 5, r.dk); rimEdge(x + 9, y - 2, 1, 5, 0.22);
      px(x + 3, y + 3, 7, 1, shade(r.top, -0.30));
      const st = flick(70, x) > 0.55;                             // intermittent static burst (kept)
      inset(x + 4, y - 2, 5, 5, st ? '#16281f' : '#0c1114');
      px(x + 5, y - 1, 3, 1, st ? '#2e5a44' : '#141d18');         // idle is never a black hole
      if (st) {
        px(x + 5 + ((kit.now >> 4) % 3), y, 1, 1, ACC.work);          // wandering hot pixel (kept)
        scanl(x + 5, y - 1, 3, 3, 0.30);
        bloom(x + 5, y - 1, 3, 3, ACC.work, 0.16);
      }
      cable(x + 2, y + 10, x - 1, y + 11, 1.2, '#0e1418');        // dead lead spilling west onto the deck
    };

    F.cablerun = (x, y, w, h, f) => {   // v4 taped floor loom (2x1) — FLAT paint, walk-over, zero rise
      // Agents cross this constantly, so the whole prop lives in the ground plane: no oblique body, no front
      // face, no contact shadow. Depth comes from the strands separating and the tape lying on top of them.
      // v4's three strands were #2c383f / #161d21 / #080c0e — the lower two sit within a couple of values of
      // the deck itself, so two thirds of the bundle was invisible and the prop read as a lone taped box with a
      // blue light on it. Each strand now has its own JACKET COLOUR (that is also what a real loom looks like:
      // you bundle cables so you can still tell them apart) and every one clears the plating.
      const HI = '#7d8b96', MD = '#4a5a54', LO = '#5c4436';
      // three strands, each sagging on its own line so the bundle reads as rope rather than a painted bar
      for (let i = 0; i < 3; i++) {
        const yy = y + 5 + i, c = i === 0 ? HI : (i === 1 ? MD : LO);
        for (let sx = 0; sx < w; sx++) {
          const s = Math.round(Math.sin((sx / w) * Math.PI) * 1.6);
          px(x + sx, yy + s, 1, 1, c);
          px(x + sx, yy + s + 1, 1, 1, shade(c, -0.52));         // each strand's own underside shadow
        }
      }
      // gaffer tape crossings pinning the loom to the deck — painted flat, with a peeling corner
      for (const tx of [x + 5, x + w - 9]) {
        px(tx, y + 4, 4, 6, '#3a3426');
        px(tx, y + 4, 4, 1, '#4c4430'); keyEdge(tx, y + 4, 4, 1, 0.14);
        px(tx + 1, y + 9, 2, 1, '#2a2418');                       // corner lifting off the plate
        wear(tx, y + 4, 4, 6, 2, '#2f2a1e');
      }
      // one frayed strand escaping the bundle, and a flat inline connector block
      px(x + 10, y + 3, 3, 1, '#0e1418'); px(x + 13, y + 2, 2, 1, '#0e1418');
      px(x + 15, y + 5, 4, 3, '#1c2429'); px(x + 15, y + 5, 4, 1, '#2c383f'); px(x + 16, y + 6, 2, 1, '#0a0e11');
      if (blink(2400, x)) { px(x + 15, y + 2, 1, 1, ACC.flow); bloom(x + 15, y + 2, 1, 1, ACC.flow, 0.30); }  // rare stray spark (kept)
      // the PACKET: one live datum running the loom. Flat light on a flat prop — a bloom ring, no rise.
      const pxp = x + 1 + Math.round((kit.now / 14) % (w - 5));
      bloom(pxp, y + 6, 3, 1, ACC.data, 0.34);
      px(pxp, y + 6, 3, 1, shade(ACC.data, -0.10));
    };

    F.hazardpad = (x, y, w, h, f) => {   // v4 hazard decal (2x1) — pure deck PAINT, walk-over, zero rise
      // This is paint on plating and nothing else: no body, no shadow, no lip. Its job is to say "keep clear"
      // and then get walked over without an agent ever appearing to clip through it.
      // v4 painted the stripes onto BARE DECK: there was no pad body, and the alternating band was #141a1e —
      // within a couple of values of the floor itself. So only every other stripe rendered, over nothing, and
      // the prop read as three loose yellow scribbles lying on the plating. The decal now has a real painted
      // ground, and both stripe colours sit clear of the deck's value.
      const Y = '#9a8038', YD = '#6b5827', K = '#232b31';
      px(x + 1, y + 1, w - 2, h - 2, '#1b2227');                  // the painted ground — this is what was missing
      // Parity comes off a COUNTER, never off (i / step): the loop starts negative and only lands on integer
      // multiples when the step happens to divide h, so deriving it from i silently drops every yellow band.
      for (let i = -h, k = 0; i < w; i += 5, k++) {               // diagonal caution bands, clipped to the pad
        const lit = k % 2 === 0;
        for (let j = 2; j < h - 2; j++) {
          const sx = x + i + j, L = Math.max(x + 1, sx), R = Math.min(x + w - 1, sx + 3);
          if (R > L) px(L, y + j, R - L, 1, lit ? (j < h / 2 ? Y : YD) : K);
        }
      }
      px(x + 1, y + 1, w - 2, 1, '#2f3940'); px(x + 1, y + h - 2, w - 2, 1, '#10161a');   // border rails
      px(x + 1, y + 1, 1, h - 2, '#2a343a'); px(x + w - 2, y + 1, 1, h - 2, '#10161a');
      // flat two-temperature split: the ceiling strips fall on the north half, the cold bounce fills the south.
      // On a decal this is the ONLY light cue there is — there are no facets to shade.
      keyEdge(x + 2, y + 2, w - 4, 2, 0.10);
      rimEdge(x + 2, y + h - 5, w - 4, 2, 0.08);
      // WEAR is the whole story of a hazard pad: the stripes get walked off first down the middle
      wear(x + 1, y + 2, w - 2, h - 4, 14, '#242c30');
      kit.ctx.globalAlpha = 0.18; px(x + 4, y + 4, w - 8, 3, '#0c1013'); kit.ctx.globalAlpha = 1;   // traffic scuff track
      kit.ctx.globalAlpha = 0.11; px(x + 6, y + 3, w - 12, 1, '#0c1013'); px(x + 7, y + 7, w - 14, 1, '#0c1013'); kit.ctx.globalAlpha = 1;
      px(x + 2, y + 2, 2, 1, '#242c30'); px(x + w - 4, y + h - 3, 2, 1, '#242c30');   // chipped corners
      px(x + 1, y + 5, 1, 2, '#2a3236'); px(x + w - 2, y + 6, 1, 2, '#2a3236');       // rails scuffed through
    };

    F.tallplant = (x, y, w, h, f) => {   // v4 floor planter (BLOCKS) — heavy barrel + a tower of upright blades
      const r = RAMP.gun, ph = (f && f.x) || 0;
      const sway = flick(1400, ph + x) > 0 ? 1 : 0;                    // slow top-growth sway (kept)
      shadow2(x + 2, y + 11, 8);                                       // real floor contact — this one BLOCKS
      // TOP-BIAS OBLIQUE barrel: soil surface we look down on, short banded face
      chamf(x + 1, y + 3, 10, 9, LINE, 2);
      chamf(x + 2, y + 4, 8, 3, '#241c14', 1);
      px(x + 3, y + 4, 6, 1, '#33281c');                               // back of the soil catches the ceiling strip
      px(x + 4, y + 5, 2, 1, '#1a140e');                               // a dug hollow, so the soil isn't a flat slab
      px(x + 2, y + 6, 8, 1, r.top); keyEdge(x + 2, y + 6, 5, 1, 0.26);
      px(x + 2, y + 7, 8, 4, r.face);
      px(x + 2, y + 7, 1, 4, r.lit); px(x + 9, y + 7, 1, 4, r.dk);
      rimEdge(x + 9, y + 7, 1, 4, 0.22);                               // cool bounce down the shade flank
      px(x + 2, y + 9, 8, 1, shade(r.face, -0.40));                  // barrel band
      px(x + 2, y + 10, 8, 1, r.ao);
      wear(x + 2, y + 7, 8, 4, 3, shade(r.face, -0.14));
      // FOLIAGE = a tight COLUMN of upright blades. Shape is the whole job at 12px: this is the only plant in
      // the batch that reads as a vertical tower, which is how it stays tellable from monstera/bonsai/flytrap.
      const BL = [[3, 9, -2, 1], [4, 13, -1, 2], [5, 18, 0, 2], [7, 14, 2, 2], [8, 10, 3, 1]];
      for (let i = 0; i < BL.length; i++) {
        const b = BL[i], bh = b[1], bw = b[3];
        for (let j = 0; j < bh; j++) {
          const t = j / (bh - 1);
          const sx = x + b[0] + Math.round(t * t * b[2]) + (t > 0.66 ? sway : 0);
          px(sx - 1, y + 3 - j, bw + 2, 1, '#0d1c12');                 // dark edge gives each blade real mass
          px(sx, y + 3 - j, bw, 1, t > 0.72 ? '#3a9a4e' : t > 0.34 ? '#2e7a3e' : '#1f5228');
        }
        const tipX = x + b[0] + Math.round(b[2]) + sway;
        if (i !== 0) px(tipX, y + 4 - bh, 1, 1, '#5ec46e');            // lit blade tips
      }
      keyEdge(x + 4, y - 13, 2, 4, 0.14);                              // warm key down the sunward blades
      rimEdge(x + 9, y - 7, 1, 6, 0.14);                               // cool sky on the shade side of the tower
      px(x + 9, y + 2, 2, 2, '#1f5228'); px(x + 10, y + 4, 1, 2, '#1f5228');   // one tendril flopping over the rim
      // NO status lamp. A blinking cyan "bioluminescent bud" floated one pixel clear of the tallest blade, so it
      // read as a free-standing indicator light hovering over a houseplant. Emissive blinks are this station's
      // TELEMETRY vocabulary (connector state, workbench pulse, cap surges) — spending it on a pot plant both
      // lies about the object and dilutes the lamps that carry real state. The sway is the only motion a planter
      // earns, because air handling is a mechanism that actually exists here.
    };


    F.terrarium = (x, y, w, h, f) => {   // v4 sealed tank (BLOCKS) — glass box on a stand, a moss colony breathing
      const r = RAMP.steel, ph = (f && f.x) || 0;
      shadow2(x + 2, y + 11, 8);                                       // real floor contact — this one BLOCKS
      leg(x + 3, y + 8, 3, r); leg(x + 8, y + 8, 3, r);
      underAO(x + 3, y + 9, 6, 2);
      // GLASS BOX is the whole silhouette — a hard rectangle, which is what keeps it apart from the plants
      chamf(x, y - 5, 11, 13, LINE, 1);
      px(x + 1, y - 3, 9, 10, '#0e1a1c');                              // tank void, never dead black
      px(x + 1, y - 4, 9, 2, r.top); px(x + 2, y - 4, 7, 1, r.sheen);  // sealed lid casting we look down on
      keyEdge(x + 2, y - 4, 5, 1, 0.28);
      px(x + 1, y - 2, 9, 1, shade(r.top, -0.34));                   // lid underside AO onto the glass
      px(x + 1, y - 2, 1, 10, '#31424a');                              // west pane catches the strip
      px(x + 2, y - 2, 1, 4, '#223036');
      px(x + 9, y - 2, 1, 10, '#142024'); rimEdge(x + 9, y - 2, 1, 10, 0.20);   // cool sky down the shade pane
      px(x + 1, y + 7, 9, 1, r.dk);                                    // base channel the panes seat into
      // moss colony: a humped bed, not a flat stripe — the humps are what read as living matter at 12px
      px(x + 2, y + 4, 7, 3, '#12301e');
      px(x + 2, y + 3, 3, 1, '#1d5c34'); px(x + 6, y + 3, 3, 1, '#1d5c34');
      px(x + 3, y + 2, 2, 1, '#2e7a3e'); px(x + 7, y + 2, 1, 1, '#256032');
      px(x + 5, y + 1, 1, 2, '#3a9a4e');                               // one taller frond
      bloom(x + 2, y + 2, 7, 5, ACC.work, 0.10 + 0.07 * (flick(900, ph + x) * 0.5 + 0.5));   // the colony breathing
      spill(x + 2, y + 6, 7, ACC.work, 0.14, 3);                       // its light pooling on the tank floor
      const sy = y + 3 - Math.floor(((kit.now / 800) + ph + x) % 7);       // one spore drifting up (kept behaviour)
      px(x + 3 + Math.floor(((kit.now / 1300) + ph + x) % 5), sy, 1, 1, '#7dffb0');
      px(x + 8, y - 1, 1, 2, '#3a4a52');                               // condensation on the east pane — it sits, it
      px(x + 8, y - 3, 1, 1, '#16302a');                               // does not flash. Seal fitting, unlit: the
      // colony's own glow (the bloom + spore drift above) is this tank's life. A green seal LAMP on top of it was a
      // second, fake voice claiming the lid had a sensor — keep the biology, drop the instrumentation.
    };

    /* ---- DECOR EXPANSION wave 2 (2026-07-15): grime + machinery + glow ---- */


    F.holopet = (x, y, w, h, f) => {   // v4 holo jellyfish — FLUSH deck emitter, walk-over; nothing solid at all
      const ph = (f && f.x) || 0;
      // The emitter is INLAID in the deck (2 rows, no rise) because agents walk straight over this tile; the
      // pet itself is light, so it never gets a contact shadow.
      px(x + 3, y + 8, 6, 2, '#0a0e11');
      px(x + 4, y + 8, 4, 1, '#1a232a'); px(x + 4, y + 9, 4, 1, shade('#1a232a', 0.26));
      px(x + 5, y + 8, 2, 1, blink(900, ph + x) ? ACC.data : shade(ACC.data, -0.55));   // emitter eye (kept)
      bloom(x + 4, y + 8, 4, 2, ACC.data, 0.16);                       // light pooling on the deck plating
      const bob = Math.round(Math.sin(kit.now / 900 + ph + x) * 2);
      const sway = Math.round(Math.sin(kit.now / 700 + ph + x + 1.3));
      const by = y - 2 + bob;
      for (let i = 0; i < 4; i++) {                                    // the projection CONE, widening upward
        kit.ctx.globalAlpha = 0.11 - i * 0.022;
        px(x + 4 - i, y + 6 - i * 2, 2 + i * 2, 2, ACC.data);
      }
      kit.ctx.globalAlpha = 1;
      // BELL: one bold dome is the whole silhouette — tentacles are texture, the bell is the read
      px(x + 4, by - 3, 4, 1, '#2c8ca8');
      px(x + 3, by - 2, 6, 2, '#3fb6d9');
      px(x + 4, by - 2, 2, 1, '#bfeaff');                              // bell highlight, west
      rimEdge(x + 8, by - 2, 1, 2, 0.24);
      px(x + 3, by, 6, 1, '#2c8ca8');                                  // bell rim
      px(x + 5, by - 1, 2, 1, blink(700, ph + x) ? '#ffc4ee' : '#ff6ad5');   // pulsing core (kept)
      bloom(x + 3, by - 3, 6, 4, ACC.data, 0.17);
      for (let i = 0; i < 4; i++) {                                    // four trailing tentacles, lagging drift
        const tx = x + 3 + i * 2 + ((i % 2) ? sway : 0);
        px(tx, by + 1, 1, 2 + (i % 2), '#2c8ca8');
        px(tx, by + 3 + (i % 2), 1, 1, '#1c5a70');
      }
      if (blink(180, ph + x)) px(x + 3 + ((kit.now >> 6) % 6), by, 1, 1, '#0e2a36');   // hologram dropout scanline
    };

    F.plasmaglobe = (x, y, w, h, f) => {   // v5 TABLE globe — plasma orb on a weighted base, mount:'surface'
      const r = RAMP.steel, ph = (f && f.x) || 0;
      // v4 was a wall sconce: cradle ring, stub arm, bulkhead plate, and deliberately no deck contact. That
      // is a fine object but it hung in mid-air wherever it was placed, because nothing checked for a wall
      // behind it — the same mid-air failure the hanging monstera had. It is a TABLE object now, which is
      // what it always wanted to be, so the bracket becomes a real weighted base and the paint runs all the
      // way to the footprint bottom (mount:'surface' seats a prop by its own contact line — see draw()).
      px(x + 3, y + 9, 6, 3, LINE);                                    // base disc, sitting ON the surface
      px(x + 4, y + 10, 4, 1, r.top); keyEdge(x + 4, y + 10, 3, 1, 0.24);
      px(x + 4, y + 11, 4, 1, shade(r.face, -0.34));
      rimEdge(x + 7, y + 10, 1, 2, 0.18);
      px(x + 5, y + 6, 2, 4, LINE); px(x + 5, y + 7, 1, 3, r.lit); px(x + 6, y + 7, 1, 3, r.dk);   // stem
      px(x + 3, y + 5, 6, 2, LINE); px(x + 4, y + 5, 4, 1, r.top); keyEdge(x + 4, y + 5, 3, 1, 0.22);
      px(x + 4, y + 6, 4, 1, shade(r.face, -0.34));                  // cradle ring the sphere seats into
      // the sphere seats DOWN into the cradle now (it used to float two rows clear of the old stub arm)
      const cxp = x + 5.5, cyp = y - 0.5;
      for (let q = y - 6; q <= y + 5; q++) for (let p = x + 1; p <= x + 10; p++) {
        const dx = p + 0.5 - cxp, dy = q + 0.5 - cyp, d = Math.sqrt(dx * dx + dy * dy);
        if (d > 4.9) continue;
        px(p, q, 1, 1, d > 4.2 ? LINE : d > 3.6 ? '#1e1830' : '#140f1e');   // glass shell over a dark interior
      }
      px(x + 2, y - 2, 1, 3, '#3d3059'); px(x + 3, y - 4, 1, 1, '#4b3c69');   // NW glint on the glass
      rimEdge(x + 8, y, 1, 4, 0.22);                                   // cool sky bounce on the shade side
      px(x + 5, y - 1, 2, 2, '#b47aff'); px(x + 5, y - 1, 1, 1, '#f2e6ff');   // electrode core
      const a1 = Math.floor((kit.now / 130) + ph + x) % 4, a2 = Math.floor((kit.now / 190) + (ph + x) * 3) % 4;
      const TIP = [[x + 2, y - 2], [x + 9, y - 1], [x + 3, y + 2], [x + 8, y + 3]];
      for (const pair of [[a1, 1], [a2, 0]]) {                         // two arcs re-rooting on their own clocks
        const t = TIP[pair[0]], mx = (t[0] + x + 5) >> 1, my = (t[1] + y - 1) >> 1;
        px(mx, my, 1, 1, pair[1] ? '#b47aff' : '#8a4ae0');
        px(t[0], t[1], 1, 1, '#f2e6ff');                               // hot tip kissing the glass
      }
      bloom(x + 3, y - 3, 6, 7, '#8a4ae0', 0.15 + 0.07 * (flick(300, ph + x) * 0.5 + 0.5));
      spill(x + 4, y + 6, 4, '#8a4ae0', 0.16, 3);                      // violet pooling down the stem and base
    };


    F.gachapon = (x, y, w, h, f) => {   // v4 capsule machine (BLOCKS) — steel cabinet, DOME of bright capsules
      const r = RAMP.steel, ph = (f && f.x) || 0;
      const CAPS = ['#ff6ad5', '#41ff8a', '#ffd34a', '#4ad9ff', '#b47aff', '#ff8a4a'];
      shadow2(x + 2, y + 11, 8);                                       // real floor contact — this one BLOCKS
      // cabinet stays on the shared ramp: the law puts identity in the accents, so the CAPSULES carry the
      // carnival, not the casing. One red trim band is all the fairground this needs.
      chamf(x + 1, y + 2, 10, 10, LINE, 2);
      chamf(x + 2, y + 3, 8, 8, r.face, 1);
      px(x + 2, y + 3, 8, 1, r.top); keyEdge(x + 2, y + 3, 5, 1, 0.26);
      px(x + 2, y + 4, 1, 6, r.lit); px(x + 9, y + 4, 1, 6, r.dk); rimEdge(x + 9, y + 4, 1, 6, 0.22);
      px(x + 2, y + 5, 8, 1, '#a03448');                               // one carnival trim band, all it needs
      px(x + 2, y + 6, 8, 1, shade('#a03448', -0.45));
      px(x + 2, y + 10, 8, 1, r.ao);
      px(x + 3, y + 7, 1, 2, '#0c1013'); px(x + 3, y + 7, 1, 1, r.sheen);      // coin slot
      px(x + 7, y + 7, 2, 2, '#caa84a'); px(x + 7, y + 7, 1, 1, '#e8d070');    // brass crank
      px(x + 4, y + 8, 3, 2, '#0a0e11'); px(x + 4, y + 8, 3, 1, shade(r.face, 0.18));   // prize flap
      // GLASS DOME — a real dome, not a box lid; the round crown over a square cabinet IS the silhouette
      for (let j = 0; j < 8; j++) {
        const hw = j < 1 ? 2 : j < 2 ? 3 : 4;
        px(x + 5 - hw, y - 5 + j, hw * 2 + 1, 1, j === 0 ? LINE : '#101a1c');
        px(x + 4 - hw, y - 5 + j, 1, 1, LINE); px(x + 6 + hw, y - 5 + j, 1, 1, LINE);
      }
      px(x + 3, y - 4, 1, 4, '#33474f');                               // dome glint, west
      rimEdge(x + 8, y - 2, 1, 4, 0.20);                               // cool sky down the east of the glass
      for (let i = 0; i < 9; i++) {                                    // the capsules ARE the colour identity
        const hx = U.hash('cap' + i + ph + x);
        px(x + 2 + (hx % 7), y - 3 + ((hx >> 4) % 5), 1, 1, CAPS[i % CAPS.length]);
      }
      bloom(x + 3, y - 3, 6, 5, ACC.flow, 0.07 + (blink(1000, ph + x) ? 0.06 : 0));   // marquee twinkle, falls off
      px(x + 1, y + 2, 10, 1, r.top); px(x + 2, y + 2, 8, 1, r.sheen); // dome collar / cabinet crown
      keyEdge(x + 2, y + 2, 5, 1, 0.24);
      const t = ((kit.now / 3400) + (ph + x) * 0.7) % 1;                   // a capsule drops the chute (kept behaviour)
      if (t < 0.22) {
        const cy = Math.min(y - 1 + Math.floor(t * 40), y + 8);
        px(x + 5, cy, 1, 1, CAPS[Math.floor(ph + x + kit.now / 3400) % CAPS.length]);
      }
    };




    /* ---- DECOR EXPANSION wave 3 (2026-07-15): greenery + lounge ---- */


    F.monstera = (x, y, w, h, f) => {   // v5 FLOOR planter — three split paddle leaves standing over a heavy pot
      const ph = (f && f.x) || 0;
      const nod = blink(2000, ph + x) ? 1 : 0;                          // air handling moving the crown leaf
      // v4 hung this from the overhead: basket in the top half, leaf skirt filling the bottom, cords reaching
      // north into nothing. Two things killed it. The cords terminated MID-AIR — this projection draws no
      // ceiling, so there was never anything up there to hang off — and the reading order came out inverted
      // (container above, foliage below), which at 12px is a box with a green beard, not a plant. It stands on
      // the deck now, which is also simply what a monstera is. It still owns a silhouette none of the other
      // greenery has: tallplant is a column of blades, bonsai is flat stacked pads, plant is thin sprigs —
      // this one is BIG PADDLES, and the fenestration slits are what name the species at any size.
      const LF_DK = '#1c4a2a', LF = '#2e7a3e', LF_LIT = '#4aa45a', LF_HI = '#6cc97c', SLIT = '#12301e';
      kit.ctx.globalAlpha = 0.20; px(x + 1, y + 11, 10, 1, '#000'); kit.ctx.globalAlpha = 1;   // contact shadow
      // POT — tapered, so the pot reads as a vessel and not as a crate
      chamf(x + 2, y + 6, 8, 6, LINE, 1);
      for (let j = 0; j < 4; j++) px(x + 3 + (j >> 1), y + 7 + j, 6 - (j >> 1) * 2, 1, '#5e4a34');
      px(x + 3, y + 7, 6, 1, '#7a6044'); keyEdge(x + 3, y + 7, 3, 1, 0.22);
      px(x + 3, y + 7, 1, 3, '#6d5540'); px(x + 8, y + 7, 1, 3, '#3a2c1c'); rimEdge(x + 8, y + 7, 1, 3, 0.20);
      px(x + 2, y + 6, 8, 1, '#3a2c1c'); px(x + 3, y + 6, 6, 1, '#241d14');    // rim, then soil inside it
      px(x + 4, y + 10, 4, 1, '#2a2016');
      // STEMS — two petioles leaning apart out of the soil; a monstera never grows straight up in one line
      px(x + 5, y + 3, 1, 3, LF_DK); px(x + 6, y + 2, 1, 4, LF_DK);
      px(x + 4, y + 5, 1, 1, LF_DK); px(x + 7, y + 5, 1, 1, LF_DK);
      // THREE PADDLES, each cut by a fenestration slit — west, east, then the crown standing above both
      // The three are drawn back-to-front and each is separated by a hard dark edge — without that they merge
      // into one green mass and the prop reads as a hedge, which is the same fusing failure the poker board had.
      px(x, y + 2, 5, 4, LF); px(x, y + 2, 5, 1, LF_LIT); keyEdge(x, y + 2, 3, 1, 0.24);
      px(x + 2, y + 3, 1, 2, SLIT); px(x, y + 5, 4, 1, LF_DK); px(x + 4, y + 3, 1, 3, SLIT);
      px(x + 7, y + 3, 5, 4, LF_DK); px(x + 7, y + 3, 5, 1, LF); px(x + 6, y + 3, 1, 4, SLIT);
      px(x + 9, y + 4, 1, 2, SLIT); px(x + 11, y + 3, 1, 3, LF_DK); rimEdge(x + 11, y + 3, 1, 3, 0.18);
      chamf(x + 2, y - 1 + nod, 8, 4, LF_LIT, 1);                             // the CROWN paddle, leaf-shaped
      px(x + 3, y - 1 + nod, 6, 1, LF_HI); keyEdge(x + 3, y - 1 + nod, 3, 1, 0.20);
      px(x + 4, y + nod, 1, 2, SLIT); px(x + 7, y + nod, 1, 2, SLIT);         // the crown's two slits
      px(x + 3, y + 2 + nod, 6, 1, SLIT);                                     // its shadow, cast onto the two below
    };

    F.crate = (x, y, w, h) => {
      if (typeof IndustrialTextures !== 'undefined' && typeof IndustrialTextures.crate === 'function' && IndustrialTextures.crate(kit.ctx, x, y, w, h)) return nativeIs(Infinity);
      /* v69 CRATE (2x1) — a METAL freight crate. Timber is retired here: the gold crate already owns the
         "chest" read, so the plain one becomes plain galvanised steel and the two separate by MATERIAL
         rather than by decoration.
         ⛔ NO SCREENS, NO STENCIL, NO LIT MARK. This is a dumb box. Every panel it has is structural —
            ribs, banding, brackets, a latch. A glowing chit on a container claims a state the harness
            cannot prove, and it was also the thing that made it read as an appliance.
         ⛔ RIBS RUN VERTICALLY, BANDS RUN HORIZONTALLY. That crossing is the whole language of a shipping
            container; either one alone reads as a louvre bank.
         ⛔ COOL STEEL, NOT BRASS. Brass belongs to the gold crate. Anything warm here collapses the pair. */
      const EDGE = '#12181d';
      const ST = '#5c666e', ST_L = '#828d95', ST_HI = '#a9b3ba', ST_D = '#39424a', ST_DK = '#242c33';
      const bT = y - 2, bH = 12;

      shadow2(x + 1, y + h - 1, w - 2);

      /* ---- FRONT FACE, in three clean zones so nothing competes: band / ribbed field / band.
         A first pass ran ribs, rivets, corner brackets and wear speckle through the same eight rows and
         the face turned to mud — at 22px wide a plane can carry ONE texture, and here that is the ribs. */
      px(x, bT, w, bH, EDGE);
      px(x + 1, bT + 1, w - 2, bH - 2, ST);
      px(x + 1, bT + 1, 1, bH - 2, ST_L); px(x + w - 2, bT + 1, 1, bH - 2, ST_DK);
      rimEdge(x + w - 2, bT + 2, 1, bH - 5, 0.20);
      for (let i = 0; i < 5; i++) {                                   // the ribbed field, 4 rows only
        const rx = x + 3 + i * 4;
        px(rx, bT + 4, 2, 4, shade(ST, 0.14));                      // the rib's lit crown
        px(rx + 2, bT + 4, 1, 4, ST_D);                               // the valley beside it
      }

      /* ---- TWO STEEL BANDS, top and bottom, each with its own cast ---- */
      for (const by of [bT + 1, bT + 8]) {
        px(x + 1, by, w - 2, 2, ST_D);
        px(x + 1, by, w - 2, 1, ST_L); keyEdge(x + 2, by, 8, 1, 0.18);
        px(x + 1, by + 2, w - 2, 1, shade(ST_DK, -0.40));
        for (let i = 0; i < 3; i++) px(x + 4 + i * 7, by + 1, 1, 1, ST_HI);   // three rivets, not six
      }

      /* ---- LATCH: a plate straddling the lid line over a dark keeper ---- */
      const hx = x + Math.round(w / 2) - 2;
      px(hx, y - 4, 5, 6, ST_DK);
      px(hx, y - 4, 5, 1, ST_HI); px(hx, y - 3, 5, 2, ST_L); px(hx, y - 1, 5, 1, ST_D);
      px(hx + 2, y, 1, 2, '#151b20');                                 // the lock recess
      px(hx, y + 2, 5, 1, shade(ST_DK, -0.40));

      /* ---- SKIDS + floor line ---- */
      px(x + 1, y + h - 3, w - 2, 1, '#090c0f');
      px(x + 1, y + h - 2, 5, 1, ST_DK); px(x + w - 6, y + h - 2, 5, 1, ST_DK);
      kit.ctx.globalAlpha = 0.34; px(x + 1, y + h - 1, w - 2, 1, '#000'); kit.ctx.globalAlpha = 1;

      /* ---- LID: the foreshortened top plane, ribbed the other way, proud of the body ---- */
      chamf(x - 1, y - 10, w + 2, 10, EDGE, 2);
      chamf(x, y - 9, w, 8, ST, 2);
      px(x + 1, y - 9, w - 2, 1, ST_HI); keyEdge(x + 2, y - 9, 9, 1, 0.26);
      for (let i = 1; i < 4; i++) {                                   // ribs crossing the lid
        px(x + 1, y - 8 + i * 2, w - 2, 1, shade(ST, -0.20));
        px(x + 1, y - 7 + i * 2, w - 2, 1, shade(ST, 0.08));
      }
      px(x, y - 9, 1, 8, ST_L); px(x + w - 1, y - 9, 1, 8, ST_DK);
      rimEdge(x + w - 1, y - 8, 1, 6, 0.20);
      px(x + 1, y - 2, w - 2, 1, shade(ST_DK, -0.30));              // the rebate under the lip
      for (const s of [0, 1]) {                                       // lid corner caps
        const cx0 = s ? x + w - 3 : x + 1;
        px(cx0, y - 9, 2, 1, ST_L); px(cx0, y - 8, 2, 1, ST_DK);
      }
      wear(x + 2, y - 8, w - 4, 6, 4, shade(ST, -0.14));
    };

    F.boxes = (x, y, w, h) => {
      // BOXES (2x1) — the same freight family as CRATE but in FIBREBOARD, not steel: no castings, no ribs,
      // no skids. Taped flap creases, paper labels and the fabric ramp carry the material read, and the
      // varied heights + 1px offsets keep the pile from stacking into one block.
      const cw = w, floorY = y + h - 1;
      // one carton: dominant lid (depth ld) over a short face (fh), base at fb
      const carton = (bx, fb, bw, fh, ld, ramp, tint) => {
        const ty = fb - fh - ld;
        rr(bx, ty + ld, bw, fh, LINE);                                   // short front face
        px(bx + 1, ty + ld + 1, bw - 2, fh - 2, ramp.face);
        px(bx + 1, ty + ld + 1, 1, fh - 2, ramp.lit);
        px(bx + bw - 2, ty + ld + 1, 1, fh - 2, ramp.dk);
        rimEdge(bx + bw - 2, ty + ld + 1, 1, fh - 2, 0.18);              // cool bounce on the shade side
        px(bx + 1, fb - 1, bw - 2, 1, ramp.ao);                          // floor-line AO
        px(bx + (bw >> 1), ty + ld + 1, 1, fh - 2, shade(ramp.face, 0.12));   // tape seam down the face
        px(bx + 2, ty + ld + 2, 3, 2, '#d8e0d6'); px(bx + 2, ty + ld + 2, 3, 1, '#eaf2e8');  // shipping label
        px(bx + 2, ty + ld + 3, 2, 1, '#96a696');                        // barcode
        px(bx + bw - 4, ty + ld + 2, 2, 1, tint);                        // priority sticker
        rr(bx - 1, ty, bw + 2, ld + 1, LINE);                            // DOMINANT lid
        px(bx, ty + 1, bw, ld, ramp.top);
        px(bx, ty + 1, bw, 1, ramp.sheen); keyEdge(bx, ty + 1, Math.max(2, bw - 5), 1, 0.26);
        px(bx, ty + 2, 1, ld - 1, ramp.lit); px(bx + bw - 1, ty + 2, 1, ld - 1, ramp.dk);
        px(bx + (bw >> 1), ty + 1, 1, ld, shade(ramp.top, -0.20));     // flap crease
        px(bx + 1, ty + 2, bw - 2, 1, shade(ramp.top, 0.06));          // cross-tape catch
        px(bx, ty + ld, bw, 1, shade(ramp.top, -0.16));                // lid front lip
        px(bx + bw - 5, ty + 1, 3, 1, tint);                             // cargo tag on the lid
      };
      shadow2(x + 1, floorY, cw - 2);
      carton(x + 1, floorY, 13, 4, 5, RAMP.steel, ACC.data);             // big front-left carton
      carton(x + 13, floorY - 1, 10, 3, 6, RAMP.fabric, ACC.flow);       // taller back-right one, nudged east
      // small carton perched on the left lid, offset a pixel so the pile leans
      const sx = x + 3, sb = floorY - 8;
      rr(sx, sb - 4, 7, 5, LINE);
      px(sx + 1, sb - 2, 5, 2, RAMP.fabric.face); px(sx + 1, sb - 2, 1, 2, RAMP.fabric.lit);
      rimEdge(sx + 5, sb - 2, 1, 2, 0.18);
      px(sx + 1, sb - 3, 5, 2, RAMP.fabric.top); px(sx + 1, sb - 3, 5, 1, RAMP.fabric.sheen);
      keyEdge(sx + 1, sb - 3, 3, 1, 0.26);
      px(sx + 4, sb - 3, 1, 2, shade(RAMP.fabric.top, -0.18));         // flap
      px(sx + 2, sb - 3, 1, 1, ACC.alert);                               // fragile dot
      px(sx + 1, sb, 5, 1, shade(RAMP.fabric.ao, 0.15));               // contact shade on the lid below
      px(x + cw - 6, floorY, 3, 1, shade(RAMP.steel.face, -0.22));     // floor scuff
    };

    F.goldcrate = (x, y, w, h) => {
      /* v68 GOLD CRATE (2x1) — the premium sibling of F.crate: same chest anatomy so the pair read as a
         set, but the material swaps timber for dark gunmetal banded in brass.
         ⛔ BRASS IS TRIM, NOT A SURFACE. Two bands, four corner caps and one latch — the moment brass
            covers a whole plane at this size it stops being precious and becomes a yellow box.
         ⛔ THE VALUE GAP DOES THE WORK. Near-black casket, one bright brass highlight run. That contrast
            is what makes it read as richer than the timber crate rather than merely differently coloured.
         ⛔ NO EMISSIVE. This is a container, not a machine — nothing here may claim a live state. */
      const EDGE = '#10161b';
      const MT = '#3a444d', MT_L = '#586570', MT_D = '#222a31', MT_TOP = '#48545e', MT_SHN = '#6e7c88';
      const BRS = '#8a6f2e', BRS_L = '#d4ab4a', BRS_HI = '#f0d484', BRS_D = '#4e3d18';
      const bT = y - 2, bH = 12;

      shadow2(x + 1, y + h - 1, w - 2);

      /* ---- FRONT FACE: gunmetal panels between two brass bands ---- */
      px(x, bT, w, bH, EDGE);
      px(x + 1, bT + 1, w - 2, bH - 2, MT);
      px(x + 1, bT + 1, 1, bH - 2, MT_L); px(x + w - 2, bT + 1, 1, bH - 2, MT_D);
      rimEdge(x + w - 2, bT + 2, 1, bH - 5, 0.20);
      for (let i = 1; i < 3; i++) {                                   // two recessed panels
        const sx = x + 1 + Math.round(i * (w - 2) / 3);
        px(sx, bT + 3, 1, bH - 7, MT_D); px(sx + 1, bT + 3, 1, bH - 7, MT_L);
      }
      wear(x + 3, bT + 5, w - 6, 3, 3, shade(MT, -0.20));

      /* ---- TWO BRASS BANDS, top and bottom of the face, each with one bright run ---- */
      for (const by of [bT + 1, bT + bH - 4]) {
        px(x + 1, by, w - 2, 2, BRS);
        px(x + 1, by, w - 2, 1, BRS_L); px(x + 2, by, 8, 1, BRS_HI); keyEdge(x + 2, by, 8, 1, 0.20);
        px(x + 1, by + 2, w - 2, 1, BRS_D);
        for (let i = 0; i < 4; i++) px(x + 4 + i * 6, by + 1, 1, 1, shade(BRS_HI, -0.10));   // rivets
      }

      /* ---- CORNER CAPS: brass L on every front corner ---- */
      for (const s of [0, 1]) {
        const cx0 = s ? x + w - 4 : x + 1;
        px(cx0, bT + 3, 3, 1, BRS); px(s ? cx0 + 2 : cx0, bT + 3, 1, 4, BRS);
        px(cx0, bT + 3, 2, 1, BRS_L);
        px(cx0, bT + bH - 6, 3, 1, BRS_D); px(s ? cx0 + 2 : cx0, bT + bH - 8, 1, 3, BRS_D);
      }

      /* ---- LATCH: a brass plate straddling the lid line over a dark keeper ---- */
      const hx = x + Math.round(w / 2) - 2;
      px(hx, y - 4, 5, 6, BRS_D);
      px(hx, y - 4, 5, 1, BRS_HI); px(hx, y - 3, 5, 2, BRS_L); px(hx, y - 1, 5, 1, BRS);
      px(hx + 2, y, 1, 2, '#171d22');                                 // the keyhole
      px(hx, y + 2, 5, 1, shade(BRS_D, -0.40));

      /* ---- FEET + floor line ---- */
      px(x + 1, y + h - 3, w - 2, 1, '#080b0e');
      px(x + 1, y + h - 2, 5, 1, MT_D); px(x + w - 6, y + h - 2, 5, 1, MT_D);
      px(x + 1, y + h - 2, 2, 1, BRS_D); px(x + w - 3, y + h - 2, 2, 1, BRS_D);
      kit.ctx.globalAlpha = 0.34; px(x + 1, y + h - 1, w - 2, 1, '#000'); kit.ctx.globalAlpha = 1;

      /* ---- LID: domed top plane with a brass spine down its crown ---- */
      chamf(x - 1, y - 10, w + 2, 10, EDGE, 2);
      chamf(x, y - 9, w, 8, MT_TOP, 2);
      px(x + 1, y - 9, w - 2, 1, MT_SHN); keyEdge(x + 2, y - 9, 9, 1, 0.24);
      px(x + 2, y - 7, w - 4, 1, BRS); px(x + 2, y - 7, 9, 1, BRS_L);           // the brass spine
      px(x + 2, y - 6, w - 4, 1, BRS_D);
      px(x + 2, y - 4, w - 4, 1, shade(MT_TOP, -0.20));                       // the lid falls toward the user
      px(x, y - 9, 1, 8, MT_L); px(x + w - 1, y - 9, 1, 8, MT_D);
      rimEdge(x + w - 1, y - 8, 1, 6, 0.20);
      px(x + 1, y - 2, w - 2, 1, '#141a1f');                                    // rebate under the lip
      for (const s of [0, 1]) {                                                 // lid corner caps
        const cx0 = s ? x + w - 3 : x + 1;
        px(cx0, y - 9, 2, 1, BRS_L); px(cx0, y - 8, 2, 1, BRS_D);
      }
    };

    F.parcels = (x, y, w, h) => {
      // PARCELS (1x2) — the family's TALL entry: a leaning tower of taped parcels. Same fibreboard material
      // as BOXES (labels, tape, no castings) but stacked, so the silhouette is the point — each tier is
      // offset a bold 2px and the top one juts past the footprint. v4 adds a contact shade under every tier
      // (without it the stack reads as decals on one column) and a warm key on each lid.
      const cw = w, floorY = y + h - 1;
      shadow2(x + 1, floorY, cw - 2);
      const parcel = (bx, fb, bw, fh, ramp, tint) => {
        const ty = fb - fh;
        rr(bx, ty, bw, fh, LINE);
        px(bx + 1, ty + 2, bw - 2, fh - 3, ramp.face);                   // front face
        px(bx + 1, ty + 2, 1, fh - 3, ramp.lit);
        px(bx + bw - 2, ty + 2, 1, fh - 3, ramp.dk);
        rimEdge(bx + bw - 2, ty + 2, 1, fh - 3, 0.18);                   // cool bounce, shade side
        px(bx + 1, fb - 1, bw - 2, 1, ramp.ao);                          // base AO
        px(bx + 1, ty + 1, bw - 2, 2, ramp.top);                         // lid slab (top-bias)
        px(bx + 1, ty + 1, bw - 2, 1, ramp.sheen);
        keyEdge(bx + 1, ty + 1, Math.max(2, bw - 5), 1, 0.28);           // warm ceiling strip on the lid
        px(bx + (bw >> 1) - 1, ty + 2, 2, fh - 3, shade(ramp.face, 0.16));   // vertical tape
        px(bx + 1, ty + 4, bw - 2, 1, shade(ramp.face, -0.20));        // horizontal tape shade
        px(bx + 2, ty + 3, 3, 1, '#d8e0d6');                             // shipping label
        px(bx + bw - 4, ty + 1, 2, 1, tint);                             // colour tab on the lid
        px(bx + bw - 4, ty + 3, 2, 1, shade(tint, -0.2));              // sticker on the face
      };
      parcel(x + 0, floorY, cw + 0, 8, RAMP.steel, ACC.flow);            // base carton, full width
      px(x + 3, floorY - 8, cw - 4, 1, '#0a0e0c');                       // the tier above presses into it
      parcel(x + 2, floorY - 8, cw - 3, 7, RAMP.fabric, ACC.data);       // middle, leaning EAST
      px(x + 1, floorY - 15, cw - 5, 1, '#0a0e0c');
      parcel(x - 1, floorY - 15, cw - 4, 6, RAMP.steel, ACC.alert);      // upper, leaning WEST past the footprint
      // small crowning parcel catching the most light + a hanging manifest tag (breaks the boxy outline)
      const tb = floorY - 21, tx = x + 2;
      px(tx + 1, tb, 5, 1, '#0a0e0c');
      rr(tx, tb - 5, 7, 5, LINE);
      px(tx + 1, tb - 3, 5, 2, RAMP.fabric.face); px(tx + 1, tb - 3, 1, 2, RAMP.fabric.lit);
      rimEdge(tx + 5, tb - 3, 1, 2, 0.18);
      px(tx + 1, tb - 4, 5, 2, RAMP.fabric.top); px(tx + 1, tb - 4, 5, 1, RAMP.fabric.sheen);
      keyEdge(tx + 1, tb - 4, 3, 1, 0.28);
      px(tx + 4, tb - 3, 1, 1, ACC.work);                                // sticker
      cable(tx + 6, tb - 4, tx + 8, tb - 1, 1.2, '#6a6256');             // tag string off the top corner
      px(tx + 8, tb - 1, 2, 3, '#c9c2b0'); px(tx + 8, tb - 1, 2, 1, '#e4dcc8');   // the manifest tag itself
      px(tx + 8, tb + 1, 2, 1, '#8a8474');
      px(x + (cw >> 1), floorY - 11, 1, 1, shade('#fff4c8', -0.35));   // strap buckle — a still stack cannot glint
      px(x + (cw >> 1) - 1, floorY, 3, 1, shade(RAMP.steel.face, -0.22));                 // base scuff
    };

    F['podchair:n'] = (x, y, w, h, f) => {
      // FROM BEHIND — the one seat in the catalog whose back view is genuinely dramatic: the opening
      // is gone entirely and what is left is a bare moulded dome, seamed down the spine. No lining, no
      // cushion, nothing warm. That total absence is what makes it read as turned away.
      const SH = '#39424a', SH_LIT = '#6c7883', SH_DK = '#222930', INK = '#151a1f';
      shadow2(x + 2, y + 11, 8);
      px(x + 4, y + 8, 4, 3, INK);
      px(x + 5, y + 8, 1, 3, SH_DK); px(x + 6, y + 8, 1, 3, SH_DK);
      px(x + 2, y + 10, 8, 2, INK);
      px(x + 3, y + 10, 6, 1, SH_DK); px(x + 3, y + 10, 3, 1, SH);
      px(x + 3, y + 11, 6, 1, shade(SH_DK, -0.30));
      px(x + 3, y - 5, 6, 1, INK); px(x + 2, y - 4, 8, 1, INK);
      px(x + 1, y - 3, 10, 10, INK); px(x + 2, y + 7, 8, 1, INK);
      px(x + 3, y - 4, 5, 1, SH); keyEdge(x + 3, y - 4, 3, 1, 0.22);
      px(x + 2, y - 3, 8, 9, SH_DK);                                         // the dome, unbroken
      px(x + 3, y - 3, 6, 8, shade(SH, -0.10));
      px(x + 5, y - 3, 2, 9, SH);                                            // its crowned spine
      px(x + 2, y - 3, 1, 9, shade(SH_LIT, -0.24)); px(x + 9, y - 3, 1, 9, shade(SH_DK, -0.18));
      rimEdge(x + 9, y - 2, 1, 8, 0.22);
      px(x + 2, y + 5, 8, 2, SH_DK); px(x + 3, y + 6, 6, 1, shade(SH_DK, -0.24));
      px(x + 4, y + 7, 4, 1, shade(SH_DK, -0.34));                         // where it meets the pedestal
    };
    F.gigs_partsbin = (x, y, w, h, f) => {
      /* v68 PARTS BIN (2x1) — revamped. The old one was a flat dark tray with five colour chips in a row,
         which read as a control panel, not as storage.
         ⛔ IT HAS TO BE A TRAY YOU LOOK INTO. Four separate compartments, each a dark well with its own
            lit front sill and a divider between — the sills are what sell the depth at 24px wide.
         ⛔ COUNTABLE STOCK, NOT COLOUR CHIPS. Each bay holds 2-3 discrete parts of one kind, sitting at
            different heights. A stack you can count reads as inventory; a solid block reads as a light.
         ⛔ ONE SLANTED FRONT with a label strip. A bin's front face leans out toward you — that lean, plus
            a label, is what names the object before any contents resolve. */
      const EDGE = '#141a1f';
      const ST = '#4c565f', ST_L = '#707c85', ST_D = '#2c343b', ST_HI = '#98a3aa';
      const WELL = '#12171c';
      const bT = y - 6, bH = 14;

      shadow2(x + 1, y + h - 1, w - 2);

      /* ---- CARCASS ---- */
      chamf(x - 1, bT - 1, w + 2, bH + 2, EDGE, 1);
      px(x, bT, w, bH, ST_D);
      px(x, bT, w, 1, ST_L); keyEdge(x + 1, bT, 9, 1, 0.22);           // the rim we look over
      px(x, bT + 1, 1, bH - 1, ST_L); px(x + w - 1, bT + 1, 1, bH - 1, '#1e252b');
      rimEdge(x + w - 1, bT + 2, 1, bH - 4, 0.18);

      /* ---- FOUR COMPARTMENTS: dark well, lit front sill, divider ---- */
      const bays = [
        { c: '#4fbf7a', n: 3 },      // green clips
        { c: '#3fc0d8', n: 2 },      // cyan couplers
        { c: '#d08a3a', n: 3 },      // amber fasteners
        { c: '#a67fd8', n: 2 },      // violet cells
      ];
      for (let i = 0; i < 4; i++) {
        const bx = x + 1 + i * 6, bw = 5;
        px(bx, bT + 2, bw, 6, WELL);                                   // the well
        px(bx, bT + 2, bw, 1, '#080b0e');                              // its ceiling occlusion
        const b = bays[i];
        for (let k = 0; k < b.n; k++) {                                // countable stock, varied heights
          const px0 = bx + 1 + k * 2 - (b.n === 2 ? 0 : 1), ht = 2 + (k % 2);
          px(Math.max(bx, px0), bT + 8 - ht, 1, ht, shade(b.c, -0.24));
          px(Math.max(bx, px0), bT + 8 - ht, 1, 1, b.c);
        }
        px(bx, bT + 8, bw, 1, ST_L);                                   // the lit front sill
        px(bx, bT + 9, bw, 1, ST_D);
        if (i < 3) px(bx + bw, bT + 2, 1, 8, ST);                      // divider between bays
      }

      /* ---- SLANTED FRONT with a label strip ---- */
      px(x, bT + 10, w, 2, ST);
      px(x, bT + 10, w, 1, ST_L); keyEdge(x + 1, bT + 10, 8, 1, 0.18);
      px(x + 2, bT + 11, w - 8, 1, '#1a2026');                         // the label recess
      px(x + 3, bT + 11, 7, 1, '#8e9aa2');                             // its printed run
      px(x + w - 5, bT + 11, 2, 1, '#c9a24a');                         // the bin's colour tag
      px(x, bT + 12, w, 2, ST_D);
      px(x + 1, bT + 12, w - 2, 1, '#232a30');

      /* ---- STACKING LIP + feet ---- */
      px(x + 2, y + h - 2, 4, 1, ST_D); px(x + w - 6, y + h - 2, 4, 1, ST_D);
      underAO(x + 3, y + h - 3, w - 6, 2);
      px(x + 1, y + h - 1, w - 2, 1, '#080b0e');
      if (blink(2600, (f && f.x) || 0)) px(x + w - 3, bT + 1, 1, 1, '#5ad6ff');   // one quiet inventory tick
    };
    F.treasury_coinsorter = (x, y, w, h, f) => {
      // COIN SORTER (2x1) — storage as MACHINE: the family shell (steel ramp, chamfered deck, hazard tick)
      // with a sorting bay milled into it. Left 2/3 = open bay where coin stacks jitter as they're counted;
      // right 1/3 = the counter tower. Wealth stays in the gold and the phosphor, never in the casing.
      // NOTE: the old counter passed U.shade an integer k (-10) — out of the -1..1 contract; fixed here.
      const cw = w, r = RAMP.steel, gold = ACC.flow, on = (f && f.work) ? 1 : 0.35;
      shadow2(x + 1, y + h - 1, cw - 2);
      // short front face
      rr(x, y + 4, cw, h - 5, LINE);
      px(x + 1, y + 5, cw - 2, h - 7, r.face);
      px(x + 1, y + 5, cw - 2, 1, r.lit); keyEdge(x + 2, y + 5, cw - 5, 1, 0.14);
      px(x + cw - 2, y + 5, 1, h - 7, r.dk); rimEdge(x + cw - 2, y + 5, 1, h - 7, 0.20);
      px(x + 2, y + h - 4, 2, 1, '#8a7434');                             // hazard tick
      px(x + 1, y + h - 3, cw - 2, 1, r.ao);
      // chamfered top deck
      chamf(x - 1, y - 3, cw + 2, 9, LINE, 2);
      chamf(x, y - 2, cw, 7, r.top, 2);
      px(x + 2, y - 2, cw - 4, 1, r.sheen); keyEdge(x + 2, y - 2, 8, 1, 0.28);
      px(x, y, 1, 4, r.lit); px(x + cw - 1, y, 1, 4, r.dk); rimEdge(x + cw - 1, y, 1, 4, 0.20);
      px(x + 1, y + 4, cw - 2, 1, shade(r.top, -0.16));                // deck front lip
      knurl(x + 2, y - 1, 8, 1, r.top);                                  // machined grip along the hopper mouth
      // LEFT 2/3: the recessed sorting bay, open so the coin stacks are visible
      const hw = Math.floor((cw - 2) * 2 / 3);
      inset(x + 1, y + 4, hw, h - 7, '#1c211e');
      px(x + 2, y + 5, hw - 2, 1, '#242e29');                            // bay back wall catches a little light
      const jit = Math.floor(kit.now / 220) % 2, base = y + h - 4;
      const cols = [
        [x + 3, base, 3, '#c9a440'], [x + 5, base - 2, 4, '#d9b24a'],
        [x + 8, base - 1, 3, '#cfa844'], [x + 10, base - 3, 5, '#d9b24a'],
        [x + 13, base, 3, '#c9a440'], [x + 15, base - 2, 4, '#d9b24a']
      ];
      for (let i = 0; i < cols.length; i++) {
        const c = cols[i]; if (c[0] > x + hw - 1) continue;
        const dy = (i + Math.floor(kit.now / 220)) % 2 === jit ? 0 : -1;     // the stacks chatter as they're fed
        px(c[0], c[1] + dy, 3, c[2], '#8a6a25');
        px(c[0], c[1] + dy, 3, c[2] - 1, c[3]);
        px(c[0], c[1] + dy, 3, 1, '#f5e08a');                            // coin-edge sheen on the top piece
        px(c[0] + 2, c[1] + dy + 1, 1, c[2] - 1, '#8a6a25');             // shaded east flank of the stack
        keyEdge(c[0], c[1] + dy, 2, 1, 0.18);
      }
      bloom(x + 3, y + 5, hw - 4, h - 9, gold, 0.07);                    // faint bullion cast in the bay
      // RIGHT 1/3: the counter tower — a real readout, the machine's one bright thing
      const sx = x + 1 + hw + 1, sw = cw - hw - 3;
      px(sx, y + 4, sw, h - 7, r.face);
      px(sx, y + 4, 1, h - 7, r.lit); px(sx + sw - 1, y + 4, 1, h - 7, r.dk);
      inset(sx + 1, y + 5, sw - 2, 4, '#0c1a0c');
      px(sx + 2, y + 6, sw - 4, 2, '#0f2410');                           // idle phosphor, never a dead hole
      const dg = String(100 + Math.floor(kit.now / 1000) % 900);
      for (let d = 0; d < 3; d++) {                                      // three counter digits ticking over
        const litd = (dg.charCodeAt(d) % 2) ? 1 : 0.6;
        px(sx + 2 + d * 2, y + 6, 1, (d % 2) ? 2 : 1, shade('#9bff4a', -0.65 * (1 - on)));
        bloom(sx + 2 + d * 2, y + 6, 1, 2, '#9bff4a', 0.16 + 0.34 * on * litd);
      }
      spill(sx + 1, y + 9, sw - 2, '#9bff4a', 0.12 * on, 3);             // counter light pools down its housing
      const led = blink(1000);
      px(sx + sw - 2, y + 6, 1, 1, led ? '#9bff4a' : '#1f3a16');
      if (led) bloom(sx + sw - 2, y + 6, 1, 1, '#9bff4a', 0.28);
      // freestanding feet + under-gap AO
      px(x + 1, y + h - 2, 2, 2, r.dk); px(x + cw - 3, y + h - 2, 2, 2, r.dk);
      px(x + 1, y + h - 2, 1, 1, r.lit); px(x + cw - 3, y + h - 2, 1, 1, r.lit);
      underAO(x + 3, y + h - 1, cw - 6, 1);
    };
    F.treasury_token_furnace = (x, y, w, h, f) => {
      /* v68 TOKEN FURNACE (1x2) — revamped. The old one was a lit green tube in a frame: it read as a
         reagent vial, not as a furnace, because it had no mass, no door and nowhere for anything to go in.
         ⛔ A FURNACE IS AN IRON BODY WITH A HOT MOUTH. Heavy cast flanks, a hinged firebox door standing
            slightly open, and the glow escaping from BEHIND it — light leaking out of a dark object reads
            hotter than any amount of bright fill.
         ⛔ THE GREEN IS KEPT. That acid glow is the treasury identity across the catalog; only the vessel
            around it changed. It is banded across the ramp now (deep core -> mid throat -> pale lick) so
            it models as fire rather than as a flat panel.
         ⛔ ROUTE IN, ROUTE OUT. A token hopper on the crown and a coin chute at the base say what the
            machine does. Both static — the harness cannot prove a throughput, so nothing here counts. */
      const EDGE = '#131a17';
      const IR = '#3b443f', IR_L = '#5a655e', IR_D = '#232a26', IR_HI = '#7d8880';
      const BRS = '#7a6534', BRS_L = '#b39a52';
      const G_D = '#2f5a14', G = '#5f9e1e', G_L = '#9bff4a', G_HI = '#d6ffb0';
      const ph = (f && f.x) || 0, hot = !!(f && f.work);
      const cw = 12, base = y + h, T = base - 26;

      shadow2(x + 1, base - 1, cw - 2);

      /* ---- FLUE + TOKEN HOPPER on the crown ---- */
      px(x + 7, T - 5, 3, 5, EDGE);
      px(x + 7, T - 4, 2, 4, IR); px(x + 7, T - 4, 1, 4, IR_L);
      px(x + 7, T - 5, 3, 1, IR_HI);
      px(x + 2, T - 3, 4, 3, EDGE);                                   // the hopper mouth
      px(x + 2, T - 2, 3, 2, IR_D); px(x + 2, T - 2, 3, 1, BRS);
      px(x + 3, T - 2, 1, 1, BRS_L);

      /* ---- BODY: cast flanks with a lit crown ---- */
      px(x - 1, T - 1, cw + 2, base - T, EDGE);
      px(x, T, cw, base - T - 1, IR);
      px(x, T, cw, 1, IR_HI); keyEdge(x + 1, T, 6, 1, 0.26);
      px(x, T + 1, 2, base - T - 2, IR_L);                            // west flank takes the key
      px(x + cw - 2, T + 1, 2, base - T - 2, IR_D);
      rimEdge(x + cw - 1, T + 2, 1, base - T - 5, 0.18);
      for (let j = 0; j < 3; j++) px(x + 2, T + 2 + j * 8, cw - 4, 1, IR_D);   // casting ribs across the body

      /* ---- FIREBOX: a dark recess, the door ajar, the glow leaking from behind it ---- */
      const fT = T + 6, fx = x + 3, fw = 6;
      px(fx - 1, fT - 1, fw + 2, 11, '#0b100d');
      px(fx, fT, fw, 9, G_D);
      px(fx, fT + 2, fw, 5, G);                                       // the throat
      px(fx + 1, fT + 3, fw - 2, 3, hot ? G_L : shade(G_L, -0.24));
      px(fx + 2, fT + 4, 2, 1, hot ? G_HI : shade(G_HI, -0.30));    // the core lick
      for (let j = 0; j < 4; j++)                                     // grate bars across the mouth
        px(fx, fT + 1 + j * 2, fw, 1, shade(G_D, -0.44));
      bloom(fx, fT, fw, 9, G_L, hot ? 0.30 : 0.20);
      if (blink(190, ph)) px(fx + (U.hash('s1' + Math.floor(kit.now / 190)) % fw), fT - 1, 1, 1, G_HI);   // sparks up the flue
      if (blink(330, ph + 2)) px(fx + (U.hash('s2' + Math.floor(kit.now / 330)) % fw), fT, 1, 1, G_L);
      /* the door leaf, hinged west and standing proud — its lit free edge is what casts the glow out */
      px(x + 1, fT - 1, 3, 11, EDGE);
      px(x + 1, fT, 2, 9, IR);
      px(x + 1, fT, 1, 9, IR_L);
      px(x + 3, fT, 1, 9, shade(G_L, -0.34));                       // free edge, lit by the fire
      px(x + 2, fT + 4, 1, 2, BRS_L);                                 // its handle
      spill(x + 2, fT + 10, fw + 2, G_L, hot ? 0.22 : 0.16, 4);       // firelight pooling on the deck

      /* ---- COIN CHUTE at the base, and the brass plinth band ---- */
      px(x + 2, base - 6, cw - 4, 3, IR_D);
      px(x + 2, base - 6, cw - 4, 1, IR_L);
      px(x + 4, base - 5, 4, 1, '#0b100d');                           // the chute mouth
      px(x + 4, base - 5, 2, 1, BRS);
      px(x, base - 3, cw, 1, BRS);  px(x, base - 3, 5, 1, BRS_L);     // plinth band
      px(x, base - 2, cw, 1, IR_D);
      px(x + 1, base - 1, cw - 2, 1, '#070a08');
      underAO(x + 2, base - 3, cw - 4, 2);
    };
    F.treasury_pnl_holo = (x, y, w, h, f) => {   // v4 P&L holo — FLUSH deck emitter + a taller projection with real falloff
      // blocks:false, so the puck is set INTO the deck rather than standing on it: agents cross this tile.
      // All the presence comes from the light above it, which is free — light has no collision.
      const cx = x + (w >> 1), G = '#9bff4a', GT = '#d6ffb0';
      const lensY = y + 7;
      // recessed housing: a stepped oval well cut into the plating
      const well = [[3, 6], [2, 8], [1, 10], [2, 8], [3, 6]];
      well.forEach((s, j) => px(x + s[0], lensY - 2 + j, s[1], 1, '#12181a'));
      px(x + 2, lensY - 1, 8, 1, '#232b2a'); keyEdge(x + 3, lensY - 1, 4, 1, 0.18);   // lit north rim of the well
      px(x + 2, lensY + 1, 8, 1, '#0a0f10');                      // deep south lip
      px(x + 1, lensY, 1, 1, '#2a332f'); px(x + 10, lensY, 1, 1, '#0e1312');
      rimEdge(x + 10, lensY, 1, 1, 0.20);
      px(x + 3, lensY, 6, 1, '#1d2a1a');                          // lens ring
      px(x + 4, lensY, 4, 1, G); px(x + 5, lensY, 2, 1, GT);      // hot lens core
      px(x + 3, lensY + 1, 1, 1, blink(900) ? G : '#1c2a1a');     // status dot (kept)
      // PROJECTION — taller than v3 and lit by falloff instead of one flat alpha rect. The flicker is the
      // hologram's only material: a rock-steady hologram reads as a painted-on decal.
      const base = lensY - 1, top = y - 5, span = base - top;
      const fl = 0.55 + 0.18 * flick(220) + 0.12 * flick(90, 1);
      bloom(x + 4, lensY - 1, 4, 1, G, 0.30 * fl);                // the emitter itself blooms
      kit.ctx.save();
      kit.ctx.globalAlpha = 0.06 * fl; kit.ctx.fillStyle = G;             // volumetric cone widening as it rises
      kit.ctx.beginPath(); kit.ctx.moveTo(cx - 2, base); kit.ctx.lineTo(cx - 6, top); kit.ctx.lineTo(cx + 6, top); kit.ctx.lineTo(cx + 2, base);
      kit.ctx.closePath(); kit.ctx.fill();
      kit.ctx.restore();
      // the chart: 4 bars, one of them ALIVE (kept), plus the rising trend line and the peak glint
      const grow = Math.floor((kit.now / 520) % 4), heights = [3, 5, 7, 9];
      const bw = 2, gap = 1, startX = Math.round(cx - (4 * bw + 3 * gap) / 2);
      kit.ctx.save();
      kit.ctx.globalAlpha = 0.44 * fl;
      for (let b = 0; b < 4; b++) {
        let hgt = heights[b] + (b === grow ? 1 + Math.floor((kit.now / 130) % 2) : 0);
        if (hgt > span - 1) hgt = span - 1;
        const bx = startX + b * (bw + gap), by = base - 1 - hgt;
        px(bx, by, bw, hgt, G);
        px(bx, by, bw, 1, GT);                                    // each bar cap is its brightest row
        px(bx + bw - 1, by + 1, 1, hgt - 1, shade(G, -0.35));   // shaded east face — even light has volume
      }
      kit.ctx.restore();
      kit.ctx.save();                                                 // interlace + one sweeping refresh band
      kit.ctx.globalAlpha = 0.10 * fl;
      for (let sy = top + 1; sy < base; sy += 2) px(cx - 5, sy, 10, 1, G);
      kit.ctx.restore();
      const scan = top + 1 + Math.floor((kit.now / 240) % span);
      kit.ctx.save(); kit.ctx.globalAlpha = 0.24 * fl; px(cx - 5, scan, 10, 1, GT); kit.ctx.restore();
      kit.ctx.save();                                                 // rising trend line over the bars (kept)
      kit.ctx.globalAlpha = 0.72 * fl;
      for (let i = 0; i < 4; i++) px(startX + i * 2, base - 4 - i * 2, 1, 1, GT);
      kit.ctx.restore();
      const peakX = startX + 6, peakY = base - 11;                // up-arrow glint (kept)
      const glint = blink(640) ? GT : G;
      kit.ctx.save();
      kit.ctx.globalAlpha = 0.9 * fl;
      px(peakX, peakY, 1, 1, glint); px(peakX - 1, peakY + 1, 3, 1, glint); px(peakX, peakY + 1, 1, 2, glint);
      kit.ctx.restore();
      if (f && f.work) bloom(cx - 4, top + 1, 8, span - 1, G, 0.09 * fl);   // kept: the books are being worked
    };
    F.arc_floorlight = (x, y, w, h, f) => {   // v4 deck light — FLAT recessed ring; the only rise is the light itself
      // Walk-over prop: everything here sits at or below the deck plane. v4 only changes falloff — v3 stamped
      // two flat alpha rects, which read as a translucent sticker lying on the floor rather than as a lamp.
      const cx = x + (w >> 1);
      const well = [[3, 6], [2, 8], [1, 10], [1, 10], [1, 10], [1, 10], [2, 8], [3, 6]];
      well.forEach((s, j) => px(x + s[0], y + 2 + j, s[1], 1, '#171b19'));
      px(x + 3, y + 2, 6, 1, '#101413');                          // deep top lip — light never reaches in here
      px(x + 3, y + 9, 6, 1, shade('#1f2422', 0.12));           // bottom bevel catch (kept)
      const ring = [[3, 6], [2, 8], [2, 8], [2, 8], [2, 8], [3, 6]];
      ring.forEach((s, j) => px(x + s[0], y + 3 + j, s[1], 1, '#2a302d'));
      px(x + 3, y + 3, 6, 1, '#3d4a43'); keyEdge(x + 3, y + 3, 4, 1, 0.22);   // ring north arc takes the key
      px(x + 2, y + 4, 1, 4, '#333e38'); px(x + 9, y + 4, 1, 4, '#1c2220');
      rimEdge(x + 9, y + 4, 1, 4, 0.22);                          // cold bounce on the east arc
      px(x + 3, y + 4, 1, 1, '#48544c'); px(x + 8, y + 4, 1, 1, '#48544c');   // bezel bolts
      px(x + 3, y + 7, 1, 1, '#1f2622'); px(x + 8, y + 7, 1, 1, '#1f2622');
      // LENS. v4 filled the well with a 6x4 slab of neutral #dfe2e0 and two blooms, which is a white pill
      // lying on the deck — no colour to say "lamp" and no internal structure to say "lens". Two changes fix
      // it: the light is COOL (this deck's own aisle lighting, not paper), and the lens carries FRESNEL RIBS,
      // which is the one detail that reads as an optic at any size.
      // Also STEADY. It used to breathe on a 1300ms clock, and an aisle lamp has no mechanism that breathes —
      // idle is not "dead" here, it is simply a lamp that is on.
      const LENS = '#79b4cc';
      const lens = [[4, 4], [3, 6], [3, 6], [4, 4]];
      lens.forEach((s, j) => px(x + s[0], y + 4 + j, s[1], 1, shade(LENS, -0.30)));
      px(x + 3, y + 5, 6, 1, shade(LENS, 0.22)); px(x + 3, y + 6, 6, 1, shade(LENS, -0.52));  // fresnel ribs
      px(x + 4, y + 5, 2, 1, shade(LENS, 0.50));                // hot inner glint, west-biased
      bloom(x + 3, y + 4, 6, 4, LENS, 0.16);                      // real falloff onto the surrounding plating
      px(x + 4, y + 7, 4, 1, shade(LENS, -0.10));               // the lens's south face, back toward the bezel
      px(cx - 2, y + 10, 1, 1, '#56706e'); px(cx + 1, y + 10, 1, 1, '#56706e');   // aisle chevron (kept)
      px(cx - 1, y + 11, 2, 1, '#56706e');
    };
    F.arc_ladder = (x, y, w, h, f) => {   // v4 ladder — bold diagonal LEANING on the wall; feet-only floor contact
      // blocks:false, so it must not read as a solid mass parked on the deck: it leans, its footprint is two
      // rubber feet, and its shadow lives only under those feet. The diagonal is the entire silhouette.
      const r = RAMP.steel;
      kit.ctx.globalAlpha = 0.20; px(x, y + 11, 10, 1, '#000'); kit.ctx.globalAlpha = 1;   // feet contact only
      const foot = y + 10, rows = 18;
      const xoAt = (i) => Math.round(i * 4 / (rows - 1));         // eastward lean drift
      for (let i = 0; i < rows; i++) {                            // pass 1: rail silhouettes
        const xo = xoAt(i), yy = foot - i;
        px(x + xo, yy, 4, 1, LINE); px(x + 6 + xo, yy, 4, 1, LINE);
      }
      px(x + xoAt(rows - 1), foot - rows, 4, 1, LINE);
      px(x + 6 + xoAt(rows - 1), foot - rows, 4, 1, LINE);
      for (const i of [3, 7, 11, 15]) {                           // pass 2: rungs, sunk between the rails
        const xo = xoAt(i), yy = foot - i;
        px(x + 2 + xo, yy - 1, 8, 3, LINE);
        px(x + 3 + xo, yy, 4, 1, r.sheen);
        px(x + 3 + xo, yy, 1, 1, shade(r.sheen, 0.14));
        keyEdge(x + 3 + xo, yy, 2, 1, 0.20);                      // warm key along the tread
        px(x + 3 + xo, yy + 1, 4, 1, r.ao);                       // the rung casts its own underside shadow
      }
      for (let i = 0; i < rows; i++) {                            // pass 3: rail faces, in front of the rungs
        const xo = xoAt(i), yy = foot - i;
        px(x + 1 + xo, yy, 1, 1, r.lit); px(x + 2 + xo, yy, 1, 1, r.face);
        px(x + 7 + xo, yy, 1, 1, r.face); px(x + 8 + xo, yy, 1, 1, r.dk);
      }
      rimEdge(x + 8 + xoAt(6), foot - 12, 1, 12, 0.16);           // cold sky bounce down the east rail
      px(x + 1 + xoAt(rows - 1), foot - rows + 1, 2, 1, r.sheen);
      px(x + 7 + xoAt(rows - 1), foot - rows + 1, 2, 1, r.sheen);
      px(x + 1, foot, 2, 1, '#1a1e22'); px(x + 7, foot, 2, 1, '#1a1e22');   // rubber feet
      px(x + 7, y + 3, 1, 2, '#39434b');                          // hazard tag on a string
      px(x + 6, y + 5, 3, 3, '#caa84a'); px(x + 6, y + 5, 3, 1, '#ffd34a');
      px(x + 7, y + 6, 1, 1, '#3a3020');
      // A specular is the ceiling strip reflected in the rail. Both the ladder and the strip are bolted down, so
      // the highlight CANNOT crawl — it sat on a 700ms clock climbing 15 rungs, which read as a scanning sensor.
      bloom(x + 1 + xoAt(9), foot - 9, 1, 1, '#eaf2f2', 0.20);        // one fixed catch mid-rail
      px(x + 1 + xoAt(rows - 4), foot - rows + 4, 1, 1, '#c9d4d4');   // fixed catch near the head
    };

    /* ============ TABLETOP SET (2026-07-29) ============
       Small objects that live ON a table (`stack: true`), authored after the mount axis gained its third
       state. Every one of these is drawn in the ordinary footprint frame with its contact on the footprint
       BOTTOM — draw() lifts the whole origin by SURFACE_RISE when a table is under it, so none of them
       bakes a mount height and all of them are equally correct standing on bare deck.

       THE SCALE RULE THAT MAKES THEM READ: a tile is 12px and an agent is ~35px, so a mug that fills its
       tile is a mug the size of a torso. These are authored 5-9px wide, centred, sitting in the LOWER
       half of the tile — the empty margin is what says "small object", and it is also the gap that lets
       several of them sit along one LONG TABLE without merging into a single mass. They keep the v3
       projection (visible top surface, short front face) and the v4 material kit; identity is in the
       ACCENT, never in a recoloured casing. */

    F.mug = (x, y, w, h, f) => {   // enamel mug — ONE bold cylinder + a C handle; the OPEN RIM is the read
      const ph = (f && f.x) || 0;
      const EN = '#dfe6e2', EN_LIT = '#ffffff', EN_DK = '#8b9a9c', BREW = '#3a2317';
      kit.ctx.globalAlpha = 0.24; px(x + 2, y + 11, 8, 1, '#000'); kit.ctx.globalAlpha = 1;
      // HANDLE first so the body's outline overlaps it — a handle drawn after reads as a sticker
      px(x + 8, y + 5, 3, 1, LINE); px(x + 10, y + 6, 1, 2, LINE); px(x + 8, y + 8, 3, 1, LINE);
      px(x + 9, y + 6, 1, 2, EN); px(x + 9, y + 5, 1, 1, EN_LIT);
      // BODY: a fat cylinder filling most of the tile. Small was the mistake in v1 — at 12px a mug that
      // only 5px wide reads as a pebble; the width is what names it, the rim is what tilts the camera.
      px(x + 1, y + 3, 8, 8, LINE);
      px(x + 2, y + 4, 6, 6, EN);
      px(x + 2, y + 4, 1, 6, EN_LIT);                                // west highlight column
      px(x + 7, y + 4, 1, 6, EN_DK); rimEdge(x + 7, y + 4, 1, 6, 0.18);
      px(x + 2, y + 9, 6, 1, shade(EN_DK, -0.2));                  // base shade
      // RIM — the top surface, looked down into. This ellipse-ish band is the whole projection cue.
      px(x + 1, y + 2, 8, 2, LINE);
      px(x + 2, y + 3, 6, 1, shade(EN, 0.18));
      px(x + 3, y + 2, 4, 1, EN_LIT); keyEdge(x + 3, y + 2, 3, 1, 0.30);
      px(x + 3, y + 3, 4, 1, BREW);                                  // the coffee, seen from above
      px(x + 4, y + 3, 2, 1, shade(BREW, 0.22));                   // one catchlight on the surface
      px(x + 2, y + 6, 6, 1, '#8a3f2a');                             // chipped enamel band — the only colour
      px(x + 2, y + 7, 6, 1, shade('#8a3f2a', -0.34));
      if (blink(3000, ph + x)) { kit.ctx.globalAlpha = 0.13; px(x + 4, y, 1, 3, '#dfe8ea'); px(x + 5, y - 1, 1, 2, '#dfe8ea'); kit.ctx.globalAlpha = 1; }   // one thin curl, never a cloud
    };

    F.bookstack = (x, y, w, h, f) => {   // three hardbacks, offset — the STEP is the whole silhouette
      kit.ctx.globalAlpha = 0.22; px(x + 1, y + 11, 10, 1, '#000'); kit.ctx.globalAlpha = 1;
      // bottom -> top, each shorter and offset, so the stack reads as separate objects not one block
      const vol = (bx, by, bw, c, pages) => {
        px(bx - 1, by - 1, bw + 2, 4, LINE);
        px(bx, by, bw, 1, shade(c, 0.26));                         // the COVER's top face — what the camera sees
        px(bx, by + 1, bw, 2, c);
        px(bx, by + 2, bw, 1, shade(c, -0.34));
        px(bx, by + 1, 1, 2, shade(c, 0.14));
        px(bx + bw - 1, by + 1, 1, 2, pages);                        // page block on the fore edge
        px(bx + bw - 1, by, 1, 1, shade(pages, 0.2));
        keyEdge(bx, by, Math.max(2, bw - 3), 1, 0.18);
      };
      vol(x + 1, y + 7, 10, '#5b3a52', '#d9d2bd');                   // plum
      vol(x + 2, y + 4, 8, '#2f5a56', '#cfc8b3');                    // teal, offset east
      vol(x + 1, y + 1, 7, '#7a4a2e', '#d9d2bd');                    // tan, offset west — the overhang breaks the column
      px(x + 3, y + 2, 3, 1, shade('#c9a24a', 0.1));               // one gilt title bar, the only bright mark
    };

    F.desklamp = (x, y, w, h, f) => {   // task lamp — an OFF-AXIS "7": base east, arm over, cone hanging west
      const r = RAMP.gun, WARM = '#ffd9a0';
      kit.ctx.globalAlpha = 0.24; px(x + 4, y + 11, 8, 1, '#000'); kit.ctx.globalAlpha = 1;
      // The silhouette is the whole prop. v2 stacked base, upright and shade on ONE centre line, and at
      // 12px a vertical grey column with a warm pixel is a bollard, not a lamp. Pushing the base EAST and
      // the cone WEST puts real negative space under the arm — that gap is what names it from across the
      // room, and it is the same trick the crane-armed props use.
      px(x + 5, y + 9, 7, 3, LINE);                                  // weighted base, EAST
      px(x + 6, y + 9, 5, 1, shade(r.top, 0.22)); keyEdge(x + 6, y + 9, 3, 1, 0.26);
      px(x + 6, y + 10, 5, 1, r.face); px(x + 6, y + 11, 5, 1, r.ao);
      px(x + 7, y + 4, 2, 6, LINE); px(x + 7, y + 4, 1, 6, r.lit); px(x + 8, y + 5, 1, 5, r.dk);   // upright
      px(x + 2, y + 3, 6, 2, LINE);                                  // forearm reaching WEST, over open air
      px(x + 2, y + 3, 6, 1, r.lit); px(x + 3, y + 4, 5, 1, r.dk);
      px(x + 7, y + 3, 1, 1, r.sheen);                               // the elbow takes the key
      // CONE: hangs off the west end of the arm, opening DOWN — small, hard-edged, one hot mouth.
      px(x + 0, y + 5, 6, 1, LINE);
      px(x + 0, y + 6, 6, 1, LINE);
      px(x + 1, y + 5, 4, 1, r.face); px(x + 1, y + 5, 2, 1, r.sheen);
      px(x + 1, y + 6, 4, 1, shade(r.face, -0.34));                // shaded underside of the shade
      px(x + 1, y + 7, 4, 1, WARM);                                  // the mouth
      bloom(x + 1, y + 7, 4, 1, WARM, 0.62);
      spill(x + 1, y + 8, 4, WARM, 0.18, 3);                         // a hint of pool, never a wash
      cable(x + 11, y + 9, x + 9, y + 11, 1.2, '#0b1114');
    };

    F.radio = (x, y, w, h, f) => {   // valve set — a warm dial in a dark case; the only prop here with a needle
      const r = RAMP.fabric, ph = (f && f.x) || 0;
      kit.ctx.globalAlpha = 0.22; px(x + 1, y + 11, 10, 1, '#000'); kit.ctx.globalAlpha = 1;
      chamf(x + 1, y + 3, 10, 9, LINE, 2);
      px(x + 2, y + 4, 8, 1, shade('#4a352b', 0.30));              // the CASE TOP — walnut, lit
      keyEdge(x + 2, y + 4, 5, 1, 0.26);
      px(x + 2, y + 5, 8, 5, '#4a352b');
      px(x + 2, y + 5, 1, 5, shade('#4a352b', 0.18)); px(x + 9, y + 5, 1, 5, shade('#4a352b', -0.30));
      rimEdge(x + 9, y + 5, 1, 5, 0.20);
      px(x + 2, y + 10, 8, 1, r.ao);
      // grille cloth, west 2/3 — horizontal weave, dark
      inset(x + 3, y + 6, 4, 3, '#2b2119');
      for (let j = 0; j < 3; j += 1) px(x + 3, y + 6 + j, 4, 1, j % 2 ? '#332619' : '#241b13');
      // the DIAL: lit amber scale + a needle that drifts, which is the whole animation
      px(x + 7, y + 6, 3, 3, LINE); px(x + 7, y + 6, 3, 3, '#c98a2a');
      bloom(x + 7, y + 6, 3, 3, '#ffc45a', 0.30);
      const nx = 7 + ((Math.floor(kit.now / 900) + ph) % 3);
      px(x + nx, y + 6, 1, 3, '#3a2410');
      if (blink(1400, ph + x)) px(x + 9, y + 10, 1, 1, ACC.flow);    // power lamp
    };

    F.toolbox = (x, y, w, h, f) => {   // open cantilever tray — you look DOWN into the compartments
      const r = RAMP.steel;
      kit.ctx.globalAlpha = 0.22; px(x + 1, y + 11, 10, 1, '#000'); kit.ctx.globalAlpha = 1;
      px(x + 0, y + 6, 12, 5, LINE);                                 // body
      px(x + 1, y + 7, 10, 3, r.face);
      px(x + 1, y + 7, 10, 1, r.top); keyEdge(x + 1, y + 7, 6, 1, 0.24);
      px(x + 1, y + 9, 10, 1, r.ao);
      px(x + 1, y + 8, 1, 1, r.lit); px(x + 10, y + 8, 1, 1, r.dk);
      // the OPEN tray above, cantilevered west — the overhang is the silhouette
      px(x + 0, y + 3, 9, 3, LINE);
      px(x + 1, y + 4, 7, 2, shade(r.face, -0.18));
      px(x + 1, y + 4, 7, 1, '#141c20');                             // looking into the tray
      px(x + 1, y + 4, 2, 1, ACC.flow);                              // a brass fitting
      px(x + 4, y + 4, 1, 1, '#b8452f'); px(x + 6, y + 4, 2, 1, '#7f8f97');   // a red grip + a steel shank
      px(x + 3, y + 5, 5, 1, shade(r.face, -0.34));
      // handle arching over the top — the one curved line in a boxy prop
      px(x + 2, y + 1, 5, 1, LINE); px(x + 1, y + 2, 1, 1, LINE); px(x + 7, y + 2, 1, 1, LINE);
      px(x + 3, y + 1, 3, 1, r.sheen);
      px(x + 9, y + 7, 2, 2, shade('#8a7434', 0.05));              // hazard tick on the flank
    };

    F.figurine = (x, y, w, h, f) => {   // a carved BUST on a plinth — three shapes, no limbs
      const r = RAMP.gun, ph = (f && f.x) || 0;
      const ST = '#6d6459', ST_LIT = '#8e8478', ST_DK = '#443e37';
      kit.ctx.globalAlpha = 0.24; px(x + 2, y + 11, 8, 1, '#000'); kit.ctx.globalAlpha = 1;
      // PLINTH — wide and squat, so the thing standing on it reads as small and precious
      px(x + 1, y + 8, 10, 4, LINE);
      px(x + 2, y + 8, 8, 1, shade(r.top, 0.20)); keyEdge(x + 2, y + 8, 4, 1, 0.26);
      px(x + 2, y + 9, 8, 2, r.face); px(x + 2, y + 10, 8, 1, shade(r.face, -0.24));
      px(x + 3, y + 10, 6, 1, shade('#c9a24a', -0.05));            // brass name plate
      // BUST — v1 tried a whole mech (legs, feet, pauldrons, head) inside 8px and resolved to mush.
      // A bust is THREE masses: a flared base, a tapering body, a domed head. That survives 12px.
      px(x + 3, y + 6, 6, 2, LINE); px(x + 4, y + 6, 4, 1, ST); px(x + 4, y + 7, 4, 1, ST_DK);   // shoulders, flared
      px(x + 4, y + 3, 4, 4, LINE);                                  // the body block
      px(x + 5, y + 4, 2, 3, ST); px(x + 5, y + 4, 1, 3, ST_LIT); px(x + 6, y + 5, 1, 2, ST_DK);
      px(x + 4, y + 1, 4, 3, LINE);                                  // head
      px(x + 5, y + 2, 2, 2, ST); px(x + 5, y + 2, 1, 1, ST_LIT); rimEdge(x + 6, y + 2, 1, 2, 0.20);
      px(x + 5, y + 3, 2, 1, blink(2400, ph + x) ? ACC.alert : shade(ACC.alert, -0.62));   // the eye band, waking
    };

    F.deskterminal = (x, y, w, h, f) => {   // a little CRT on a swivel — the one lit face in the set
      const r = RAMP.steel, ph = (f && f.x) || 0, on = !!(f && f.work);
      kit.ctx.globalAlpha = 0.22; px(x + 2, y + 11, 8, 1, '#000'); kit.ctx.globalAlpha = 1;
      px(x + 2, y + 9, 8, 3, LINE);                                  // weighted foot, wide enough to read
      px(x + 3, y + 9, 6, 1, shade(r.top, 0.18)); keyEdge(x + 3, y + 9, 3, 1, 0.24);
      px(x + 3, y + 10, 6, 2, r.face);
      px(x + 5, y + 7, 2, 2, LINE); px(x + 5, y + 7, 1, 2, r.lit);   // stalk
      // the tube: chamfered, bulging — never a plain rectangle
      chamf(x + 0, y + 0, 12, 8, LINE, 2);
      chamf(x + 1, y + 1, 10, 6, r.face, 1);
      px(x + 1, y + 1, 10, 1, r.top); keyEdge(x + 1, y + 1, 6, 1, 0.28);
      px(x + 10, y + 2, 1, 4, r.dk); rimEdge(x + 10, y + 2, 1, 4, 0.20);
      px(x + 1, y + 6, 10, 1, r.ao);                                 // under-bezel shade
      inset(x + 2, y + 2, 8, 4, '#08120e');
      const g = on ? scr(ph) : shade(scr(ph), -0.45);
      codeRow(x + 3, y + 2, 7, 1 + ph, g, '#d9ffe8');
      codeRow(x + 3, y + 3, 7, 3 + ph, shade(g, -0.18), '#d9ffe8');
      codeRow(x + 3, y + 4, 7, 5 + ph, shade(g, -0.34), '#d9ffe8');
      if (blink(520, ph)) px(x + 3, y + 5, 2, 1, g);                 // cursor
      scanl(x + 2, y + 2, 8, 4, 0.22);
      bloom(x + 2, y + 2, 8, 4, g, on ? 0.30 : 0.13);
      cable(x + 8, y + 8, x + 11, y + 10, 1.0, '#0b1114');
    };

    F.modelship = (x, y, w, h, f) => {   // a starship on a rod — 2x1 so the HULL can be long enough to read
      // NB: w/h arrive in PIXELS (draw() multiplies the footprint by TILE before calling), so a prop
      // function never scales them again. Doing so put this whole set off-canvas until it was caught.
      const r = RAMP.steel, ph = (f && f.x) || 0, cw = w;
      const cx = x + (cw >> 1);
      kit.ctx.globalAlpha = 0.24; px(cx - 5, y + 11, 10, 1, '#000'); kit.ctx.globalAlpha = 1;
      px(cx - 4, y + 9, 9, 3, LINE);                                 // display base
      px(cx - 3, y + 9, 7, 1, shade(r.top, 0.18)); keyEdge(cx - 3, y + 9, 4, 1, 0.24);
      px(cx - 3, y + 10, 7, 2, r.face);
      px(cx - 2, y + 11, 5, 1, shade('#c9a24a', -0.1));            // brass plate, like the figurine's
      px(cx, y + 7, 2, 2, LINE); px(cx, y + 7, 1, 2, r.dk);          // support rod
      // HULL — a LONG lens in plan, nose EAST, spanning nearly the whole 2-tile width. v2 built a compact
      // delta centred on cx, which on a 24px footprint is a small grey clump with room to spare either
      // side; a model ship reads by being LONG. Rows are [x0, width] relative to x.
      const rows = [[8, 9], [5, 15], [3, 18], [5, 15], [8, 9]];
      rows.forEach((s, j) => px(x + s[0] - 1, y + 2 + j, s[1] + 2, 1, LINE));
      rows.forEach((s, j) => {
        const bx = x + s[0], mid = j === 2;
        px(bx, y + 2 + j, s[1], 1, j < 2 ? r.top : mid ? r.face : shade(r.face, -0.26));
        px(bx, y + 2 + j, 1, 1, r.dk);                               // blunt tail, west
        px(bx + s[1] - 1, y + 2 + j, 1, 1, r.lit);                   // the nose edge, east, takes the key
      });
      px(x + 6, y + 2, 8, 1, r.sheen); keyEdge(x + 6, y + 2, 6, 1, 0.28);      // lit spine along the top
      px(x + 5, y + 4, 15, 1, shade(r.top, 0.12));                 // centreline
      px(x + 17, y + 3, 4, 3, LINE);                                 // the drawn-out nose
      px(x + 17, y + 4, 4, 1, shade(r.top, 0.24));
      px(x + 6, y + 1, 6, 1, LINE); px(x + 7, y + 1, 4, 1, shade(r.top, -0.10));   // dorsal fin, aft
      px(x + 4, y + 7, 6, 1, LINE); px(x + 4, y + 7, 6, 1, r.dk);    // swept wing slung under, west
      const lit = blink(2200, ph + x);
      px(x + 3, y + 3, 2, 3, lit ? ACC.data : shade(ACC.data, -0.62));       // engine block, aft
      if (lit) bloom(x + 2, y + 3, 2, 3, ACC.data, 0.34);
      for (let i = 0; i < 5; i++) px(x + 7 + i * 2, y + 4, 1, 1, shade(ACC.flow, -0.15));   // porthole row
    };

    /* ============ THE COLD LAB (2026-08-17) ============
       Two props on the one recipe Andrew has kept out of everything shown so far — the CLAW MACHINE's:
         stacked BANDS (lit header -> window -> contents -> control band -> plinth),
         a WINDOW WITH CONTENTS visible in it (the contents ARE the prop; the casing is packaging),
         one saturated identity hue plus small saturated hardware,
         floor-sized, 1x2 minimum, because a small prop cannot hold a room.
       They are a deliberate pair: the pod holds something still and the incubator holds something
       that moves, so a lab with both reads as a place where one thing is being kept and another is
       being grown. */
    F.cryopod = (x, y, w, h, f) => {
      /* 1x2 CRYO POD — an upright tube with a FROSTED pane and a body-shaped shadow behind it. The
         shadow is the whole prop: an empty pod is a shower cubicle.
         ⛔ FROST IS NOT A WHITE WASH. It reads as a value gradient — clear at the middle where a hand
            would wipe it, thickening to opaque at the corners — with the silhouette behind it
            softening as the frost thickens. A flat translucent rectangle is a screen.
         ⛔ THE VITALS LAMP IS SLOW. One breath every few seconds; a fast blink reads as an alarm, and
            this pod is not in trouble. */
      const INK = '#0b1620', SHELL = '#38434c', SHELL_LIT = '#55626c', SHELL_DK = '#212a31';
      const ICE = '#8fd6f5', ICE_DK = '#3f7f9c', GLS = '#12303e';
      const br = 0.55 + 0.45 * Math.sin(kit.now / 2600 + x);           // the occupant's slow breath
      shadow2(x + 1, y + h - 1, w - 2);
      rr(x, y - 6, w, h + 6, INK);
      /* (1) the HEADER — a lit strip and the pod's status, the only warm thing on it */
      px(x + 1, y - 5, w - 2, 4, SHELL);
      px(x + 1, y - 5, w - 2, 1, SHELL_LIT); keyEdge(x + 1, y - 5, 5, 1, 0.26);
      px(x + 2, y - 4, w - 4, 2, '#0e1c24');
      px(x + 3, y - 3, 5, 1, ICE); px(x + 9, y - 3, 1, 1, blink(2600, x) ? '#41ff8a' : '#1c4a30');
      bloom(x + 3, y - 3, 5, 1, ICE, 0.12 + 0.10 * br);
      px(x + 1, y - 1, w - 2, 1, SHELL_DK);
      /* (2) THE WELL — cold glass, and the SLEEPER behind it */
      px(x + 1, y, w - 2, 15, GLS);
      px(x + 2, y, 1, 15, shade(GLS, 0.22)); px(x + w - 3, y, 1, 15, shade(GLS, -0.24));
      px(x + 4, y + 1, 4, 4, '#1b3a48');                           // the head
      px(x + 5, y + 1, 2, 1, shade('#1b3a48', 0.30));
      px(x + 3, y + 5, 6, 8, '#17323e');                           // shoulders + torso, sinking into the dark
      px(x + 3, y + 5, 1, 8, shade('#17323e', 0.26));            // the cold light catching one side
      px(x + 8, y + 6, 1, 6, shade('#17323e', -0.30));
      px(x + 4, y + 13, 5, 2, '#122a34');
      /* (3) THE FROST — thickest at the corners, wiped clear across the middle */
      for (let i = 0; i < 5; i++) {
        kit.ctx.globalAlpha = 0.20 - i * 0.03;
        px(x + 1, y + i, w - 2, 1, '#dff3ff'); px(x + 1, y + 14 - i, w - 2, 1, '#dff3ff');
        kit.ctx.globalAlpha = 1;
      }
      kit.ctx.globalAlpha = 0.16; px(x + 1, y + 5, 2, 6, '#dff3ff'); px(x + w - 3, y + 5, 2, 6, '#dff3ff'); kit.ctx.globalAlpha = 1;
      px(x + 2, y + 6, 1, 3, shade(ICE, -0.20)); px(x + w - 3, y + 8, 1, 2, shade(ICE, -0.30));   // crystals on the pane
      px(x + 1, y, w - 2, 1, shade(ICE, -0.10));                 // the pane's own top edge
      /* (4) the CONTROL BAND — a readout and two coolant valves */
      px(x + 1, y + 15, w - 2, 4, SHELL);
      px(x + 1, y + 15, w - 2, 1, SHELL_LIT);
      px(x + 2, y + 16, 5, 2, '#0e1c24');
      for (let i = 0; i < 3; i++) px(x + 3 + i, y + 17, 1, 1, i < 1 + ((kit.now / 900 + x) % 3 | 0) ? ICE : '#1d3a46');
      px(x + 8, y + 16, 2, 2, ICE_DK); px(x + 8, y + 16, 2, 1, shade(ICE_DK, 0.28));
      /* (5) the PLINTH — pipes running into the deck, breathing cold */
      px(x + 1, y + 19, w - 2, 3, SHELL_DK);
      px(x + 1, y + 19, w - 2, 1, shade(SHELL, -0.06));
      px(x + 2, y + 20, 2, 2, '#0e1418'); px(x + 8, y + 20, 2, 2, '#0e1418');
      px(x + 1, y + 22, w - 2, 2, '#0f1418');
      spill(x + 1, y + 15, w - 2, ICE, 0.14 + 0.06 * br, 4);
      glow(x, y + 22, w, 1, ICE, 0.10);
    };

    F.incubator = (x, y, w, h, f) => {
      /* 1x2 INCUBATOR — rebuilt to Andrew's reference (2026-08-17): a LIT COLUMN of green culture on a
         heavy pedestal, with a specimen SUSPENDED in it. The first pass was a wide domed cabinet with
         eggs on a tray — a countertop appliance, not the thing in the picture.
         ⛔ THE LIGHT COMES FROM INSIDE THE LIQUID. Everything else on the prop is dark metal that the
            tank LIGHTS: the cap's underside, the pedestal's crown and the deck around its foot all
            take green spill. Paint the casing lit from the ceiling and the tank stops being a source.
         ⛔ THE SPECIMEN IS THE READ. It hangs mid-column, dark against the glow with a rim of it
            catching its edge, and it BOBS — a still shape in a lit tube is a lava lamp.
         ⛔ MOTES, NOT NOISE. A dozen deterministic drifting flecks (hash-seeded, one column each) sell
            "living culture"; random speckle over the whole tank just dirties the glass. */
      const INK = '#0a1a14', MET = '#2a3138', MET_LIT = '#49535a', MET_DK = '#161b1f';
      const GLS = '#123a2a', LIQ = '#1f7a4a', LIQ_LIT = '#3fe07a', HOT = '#b9ffcf', MOTE = '#e8ffd0';
      const t = kit.now / 1000 + x;
      const bob = Math.round(Math.sin(t * 0.9) * 1.2);             // the specimen's slow drift
      shadow2(x + 1, y + h - 1, w - 2);
      /* (1) silhouette: feed pipe, cap, tube, pedestal */
      px(x + 4, y - 9, 4, 3, INK);
      rr(x, y - 7, w, 5, INK);
      rr(x + 1, y - 3, w - 2, 19, INK);
      rr(x - 1, y + 15, w + 2, 8, INK);
      /* (2) the FEED PIPE + CAP — metal, and lit from BELOW by the tank */
      px(x + 5, y - 9, 2, 3, MET); px(x + 5, y - 9, 1, 3, MET_LIT);
      px(x + 1, y - 6, w - 2, 3, MET);
      px(x + 1, y - 6, w - 2, 1, MET_LIT); keyEdge(x + 1, y - 6, 4, 1, 0.24);
      px(x + 2, y - 5, 1, 1, MET_LIT); px(x + w - 3, y - 5, 1, 1, MET_DK);          // collar bolts
      px(x + 1, y - 4, w - 2, 1, shade(LIQ, -0.10));                              // the cap's underside, lit green
      /* (3) THE TANK — glass walls, liquid, and a brighter core column */
      px(x + 1, y - 3, w - 2, 18, GLS);
      /* the culture, BRIGHTEST AT ITS FLOOR — the reference's light pools in the sediment and fades
         upward, which is what stops the tank reading as a backlit panel. A bright vertical core stripe
         did exactly that, and it also competed with the specimen for the eye. */
      px(x + 2, y - 1, w - 4, 16, LIQ);
      for (let i = 0; i < 5; i++) px(x + 2, y + 10 - i * 2, w - 4, 2, shade(LIQ, 0.05 + i * 0.06));
      px(x + 2, y - 1, w - 4, 1, HOT);                                              // the meniscus
      px(x + 2, y + 11, w - 4, 4, shade(LIQ_LIT, 0.04));                          // the sediment bed, glowing
      px(x + 3, y + 12, w - 6, 3, LIQ_LIT);
      px(x + 4, y + 13, w - 8, 2, HOT);
      bloom(x + 2, y + 11, w - 4, 4, HOT, 0.30);
      /* (4) THE SPECIMEN — suspended, dark against the glow, rimmed by it */
      const sy = y + 3 + bob, DARK = '#07231a';
      px(x + 4, sy, 4, 2, DARK);                                                    // the curled body: head...
      px(x + 3, sy + 2, 6, 3, DARK);                                                // ...shoulders...
      px(x + 4, sy + 5, 4, 2, DARK);                                                // ...and the curl of its tail
      px(x + 3, sy + 2, 1, 3, HOT); px(x + 4, sy, 1, 2, shade(HOT, -0.18));       // the glow rims its WEST edge
      px(x + 4, sy, 3, 1, shade(LIQ_LIT, 0.10));                                  // and lands along its crown
      px(x + 8, sy + 2, 1, 3, shade(LIQ, -0.30));                                 // its east side keeps the dark
      px(x + 5, sy + 3, 1, 1, shade(HOT, -0.30));                                 // one lit fleck inside it
      px(x + 5, sy + 7, 2, 1, shade(DARK, 0.30));                                 // a wisp trailing below
      bloom(x + 3, sy - 1, 6, 9, LIQ_LIT, 0.10);                                    // it displaces the glow around it
      /* (5) MOTES rising — one per column, each on its own loop, deterministic per station */
      for (let i = 0; i < 9; i++) {
        const k = U.hash('inc' + x + i);
        const mx = x + 2 + (k % (w - 4));
        const span = 14 + (k >>> 3) % 4;
        const my = y + 13 - Math.floor((kit.now / (900 + (k >>> 5) % 700) + i * 1.7) % span);
        px(mx, my, 1, 1, (i % 3) ? MOTE : HOT);
      }
      /* (6) the GLASS itself — cylinder shading last, over the contents */
      px(x + 1, y - 3, 1, 18, shade(HOT, -0.36));                                 // lit west wall
      px(x + w - 2, y - 3, 1, 18, shade(GLS, 0.10));                              // shaded east wall
      rimEdge(x + w - 2, y - 2, 1, 16, 0.18);
      kit.ctx.globalAlpha = 0.30; px(x + 3, y - 2, 1, 8, '#eafff4'); kit.ctx.globalAlpha = 1;   // the specular streak
      kit.ctx.globalAlpha = 0.14; px(x + w - 4, y + 2, 1, 9, '#eafff4'); kit.ctx.globalAlpha = 1;
      bloom(x + 1, y - 3, w - 2, 18, LIQ_LIT, 0.16 + 0.05 * Math.sin(kit.now / 620));
      /* (7) THE PEDESTAL — heavy, stepped, and lit green from above rather than from the ceiling */
      px(x + 1, y + 15, w - 2, 2, MET);
      px(x + 1, y + 15, w - 2, 1, shade(LIQ_LIT, -0.30));                         // its crown takes the tank's light
      px(x, y + 17, w, 4, MET);
      px(x, y + 17, w, 1, MET_LIT);
      px(x, y + 17, 1, 4, shade(MET_LIT, -0.10)); px(x + w - 1, y + 17, 1, 4, MET_DK);
      for (let i = 0; i < 3; i++) {                                                 // three indicator lamps
        const on = ((kit.now / 700 + i) % 3 | 0) === i;
        px(x + 3 + i * 3, y + 19, 1, 1, on ? '#ffb347' : '#4a3a1c');
        if (on) bloom(x + 3 + i * 3, y + 19, 1, 1, '#ffb347', 0.30);
      }
      px(x - 1, y + 21, w + 2, 2, MET_DK);
      px(x, y + 21, w, 1, shade(MET, 0.10));
      px(x, y + 23, w, 1, '#0b0f12');
      spill(x - 1, y + 15, w + 2, LIQ_LIT, 0.34, 5);
      glow(x - 3, y + 21, w + 6, 3, LIQ_LIT, 0.20);                                 // the deck around its foot
      glow(x - 5, y + 22, w + 10, 2, LIQ, 0.16);                                    // and the pool reaching past it
    };

    F.telescope = (x, y, w, h, f) => {
      /* 1x2 TELESCOPE — v2 (Andrew: "it looks terrible, barely even looks like a telescope"). v1 drew
         a 2px brass stripe on a stick tripod, which is a plank. A refractor is recognisable at this
         size from FIVE things, and it needs all five:
           a TUBE WITH GAUGE — 5px across, lit crown / mid / dark belly, so it is a cylinder;
           a TAPER — narrow at the eyepiece, wide at the objective, with a dark ring round the mouth;
           a FINDER SCOPE riding parallel above the tube near the eyepiece (the single clearest tell);
           an EYEPIECE STUB standing PERPENDICULAR out of the tube, plus a focuser knob;
           a FORK MOUNT with a counterweight — the thing tips about a pivot rather than being glued on.
         ⛔ The tube is drawn as perpendicular SLICES along the diagonal, so its gauge stays constant
            the whole way up; stepping a filled rect down a diagonal thins it at every corner. */
      const INK = '#241a10';
      const BRS = '#a8873f', BRS_LIT = '#dcb96f', BRS_MID = '#8d6f33', BRS_DK = '#5d4720';
      const MET = '#39434b', MET_LIT = '#5b6771', MET_DK = '#1d242a';
      shadow2(x + 1, y + h - 1, w - 2);
      /* (1) THE TRIPOD — three splayed legs off one hub, spreader, rubber feet */
      for (const [lx, dx] of [[x + 5, -1], [x + 6, 0], [x + 6, 1]]) {
        for (let i = 0; i < 10; i++) px(lx + Math.round(dx * i * 0.5), y + 12 + i, 1, 1, dx < 0 ? MET_LIT : (dx > 0 ? MET_DK : MET));
        px(lx + Math.round(dx * 5), y + 22, 2, 1, '#0d1215');
      }
      px(x + 3, y + 17, 6, 1, MET_DK); px(x + 3, y + 16, 6, 1, shade(MET, 0.12));   // the spreader
      px(x + 4, y + 9, 4, 4, INK); px(x + 5, y + 10, 2, 3, MET); px(x + 5, y + 10, 1, 3, MET_LIT);
      /* (2) THE FORK MOUNT — two prongs and a pivot bolt the tube tips about */
      px(x + 4, y + 3, 2, 7, INK); px(x + 7, y + 3, 2, 7, INK);
      px(x + 4, y + 4, 1, 6, MET_LIT); px(x + 5, y + 4, 1, 6, MET);
      px(x + 7, y + 4, 1, 6, shade(MET, -0.20)); px(x + 8, y + 4, 1, 6, MET_DK);
      px(x + 5, y + 3, 3, 1, MET_DK);
      px(x + 6, y + 3, 1, 1, shade(MET_LIT, 0.20));                                 // the pivot bolt
      /* (3) THE COUNTERWEIGHT — a short shaft down-east with a disc, so the tube reads as balanced */
      px(x + 8, y + 6, 3, 1, MET_DK);
      px(x + 10, y + 5, 3, 4, INK); px(x + 11, y + 6, 1, 2, shade(MET, 0.10)); px(x + 12, y + 6, 1, 2, MET_DK);
      /* (4) THE TUBE — perpendicular slices up the diagonal, tapering toward the objective */
      for (let i = 0; i < 15; i++) {
        const bx = x - 1 + i, by = y + 8 - i;
        const wide = i > 6;                                                           // it fattens past the mount
        const top = by - (wide ? 1 : 0);
        px(bx, top - 1, 1, 1, INK);                                                   // contour above
        px(bx, top, 1, 1, BRS_LIT);                                                   // lit crown
        px(bx, top + 1, 1, 1, BRS);
        px(bx, top + 2, 1, wide ? 2 : 1, BRS_MID);                                    // the mid band
        px(bx, top + (wide ? 4 : 3), 1, 1, BRS_DK);                                   // shaded belly
        px(bx, top + (wide ? 5 : 4), 1, 1, INK);                                      // contour below
        if (i === 5 || i === 10) { px(bx, top, 1, wide ? 5 : 4, shade(BRS_DK, 0.14)); px(bx, top, 1, 1, BRS_LIT); }   // tube rings
      }
      /* (5) THE OBJECTIVE — a dark mouth ring at the high end, cold sky caught in the glass */
      px(x + 13, y - 8, 3, 7, INK);
      px(x + 14, y - 7, 2, 5, BRS_DK); px(x + 14, y - 7, 2, 1, BRS_MID);
      px(x + 14, y - 6, 1, 3, '#bfe6ff'); px(x + 15, y - 6, 1, 3, shade('#bfe6ff', -0.40));
      bloom(x + 14, y - 6, 2, 3, '#bfe6ff', 0.22);
      /* (6) THE FINDER SCOPE — a small tube on brackets, parallel, above the eyepiece end */
      for (let i = 0; i < 6; i++) {
        const fx = x + 1 + i, fy = y + 3 - i;
        px(fx, fy - 1, 1, 1, INK); px(fx, fy, 1, 1, shade(MET_LIT, 0.10));
        px(fx, fy + 1, 1, 1, MET_DK); px(fx, fy + 2, 1, 1, INK);
      }
      px(x + 2, y + 4, 1, 2, MET); px(x + 5, y + 1, 1, 2, MET);                       // its two brackets
      /* (7) THE EYEPIECE — a stub standing PERPENDICULAR out of the low end, and a focuser knob */
      px(x - 3, y + 8, 3, 4, INK);
      px(x - 2, y + 9, 2, 1, MET_LIT); px(x - 2, y + 10, 2, 1, MET);
      px(x - 3, y + 9, 1, 2, shade(MET_LIT, 0.14));
      px(x + 1, y + 10, 2, 2, INK); px(x + 1, y + 10, 2, 1, shade(MET, 0.16));      // focuser knob
    };
    F.telescope_r = mirrorV(F.telescope);

    F.camerarig = (x, y, w, h, f) => {
      /* 1x2 CAMERA RIG — v3, the BODY redrawn (Andrew: "camera itself looks like garbage"). v2's body
         was a rounded blob with a blue square stuck on it. A broadcast camera reads from four things,
         and it needs all four at this size:
           a WEDGE body that tapers toward the lens (a plain box is a microwave),
           a STEPPED LENS BARREL — two rings narrowing to the glass, not one stub,
           the EYEPIECE hood jutting back over the operator's side,
           the CARRY HANDLE on top with DAYLIGHT UNDER IT, which is the one real outline break.
         ⛔ The tripod was never the problem — full-length splayed legs and a spreader stay as they are. */
      const INK = '#0b0e11', BODY = '#232a31', BODY_LIT = '#3f4a55', BODY_DK = '#141a1f';
      const MET = '#39434b', MET_LIT = '#5b6771', MET_DK = '#222a31';
      const hot = blink(1500, x);
      shadow2(x + 2, y + h - 1, 8);
      /* (1) THE TRIPOD — full height, splayed, spreader, rubber feet */
      for (const [lx, dx] of [[x + 5, -1], [x + 6, 0], [x + 6, 1]]) {
        for (let i = 0; i < 15; i++) {
          const px0 = lx + Math.round(dx * i * 0.42);
          px(px0, y + 8 + i, 1, 1, dx < 0 ? MET_LIT : (dx > 0 ? MET_DK : MET));
        }
        px(lx + Math.round(dx * 6), y + 22, 2, 1, '#0d1215');
      }
      px(x + 3, y + 15, 6, 1, MET_DK); px(x + 3, y + 14, 6, 1, shade(MET, 0.10));
      px(x + 5, y + 5, 2, 4, MET); px(x + 5, y + 5, 1, 4, MET_LIT);                   // centre column
      px(x + 4, y + 4, 4, 2, INK); px(x + 5, y + 4, 2, 1, MET_LIT);                   // pan head
      px(x + 9, y + 5, 3, 1, MET); px(x + 11, y + 6, 1, 2, MET_DK);                   // pan handle, out east
      /* (2) THE BODY — a WEDGE: full height at the back, stepping down toward the lens */
      px(x + 4, y - 3, 8, 8, INK);
      px(x + 2, y - 1, 3, 6, INK);
      px(x + 5, y - 2, 6, 6, BODY);
      px(x + 3, y, 2, 4, BODY);                                                       // the taper toward the lens
      px(x + 5, y - 2, 6, 1, BODY_LIT); keyEdge(x + 5, y - 2, 3, 1, 0.24);
      px(x + 3, y, 2, 1, shade(BODY_LIT, -0.14));
      px(x + 10, y - 1, 1, 5, BODY_DK); rimEdge(x + 10, y - 1, 1, 5, 0.20);
      px(x + 6, y, 3, 2, shade(BODY, 0.12));                                        // the cassette door
      px(x + 6, y, 3, 1, shade(BODY_LIT, -0.24));
      for (let i = 0; i < 3; i++) px(x + 9, y + 1 + i, 1, 1, shade(BODY_LIT, -0.16));   // vents
      /* (3) THE EYEPIECE, jutting BACK over the operator's shoulder */
      px(x + 10, y - 4, 4, 4, INK);
      px(x + 11, y - 3, 3, 2, BODY); px(x + 11, y - 3, 3, 1, BODY_LIT);
      px(x + 13, y - 2, 1, 1, shade('#7fd8ff', -0.30));
      px(x + 10, y - 5, 1, 1, hot ? '#ff3b30' : '#5a1a16');                           // the TALLY
      if (hot) bloom(x + 10, y - 5, 1, 1, '#ff3b30', 0.34);
      /* (4) THE CARRY HANDLE — daylight under it is the outline break the whole prop hangs on */
      px(x + 5, y - 6, 6, 1, INK);
      px(x + 5, y - 6, 6, 1, MET_LIT);
      px(x + 5, y - 5, 1, 2, MET); px(x + 10, y - 5, 1, 2, MET_DK);                   // its two posts
      /* (5) THE LENS — a stepped barrel narrowing to the glass, west */
      px(x, y - 1, 3, 6, INK);
      px(x + 1, y, 2, 4, shade(BODY, 0.06));                                        // the wide ring
      px(x + 1, y, 2, 1, shade(BODY_LIT, -0.10));
      px(x - 1, y + 1, 2, 3, INK);
      px(x, y + 1, 1, 2, BODY_DK);                                                    // the narrow ring
      px(x - 1, y + 1, 1, 2, '#7fd8ff'); px(x - 1, y + 1, 1, 1, '#cfefff');           // the glass
      bloom(x - 1, y + 1, 1, 2, '#7fd8ff', 0.24);
    };
    F.camerarig_r = mirrorV(F.camerarig);

    F.punchbag = (x, y, w, h, f) => {
      /* 1x2 HEAVY BAG on a floor stand — the mast stands at one side and the arm reaches OUT over the
         deck, so the bag hangs clear of the base and swings on its chain. That overhang is the whole
         silhouette: a bag hung directly over its own base is a bollard.
         ⛔ IT SWINGS, AND THE CHAIN SWINGS WITH IT. A bag drawn dead vertical reads as a punchbag
            nobody has ever hit; a 1px lean that reverses slowly is enough.
         ⛔ LEATHER IS A VALUE STACK, NOT A TEXTURE. Lit crown, a bright band under the straps, then a
            long fall to a near-black bottom where fists have worn it. */
      const INK = '#1a0f0c';
      const LTH = '#8a3a2a', LTH_LIT = '#c2604a', LTH_DK = '#4e1f16';
      const MET = '#39434b', MET_LIT = '#5b6771', MET_DK = '#1d242a';
      const sw = Math.round(Math.sin(kit.now / 1500 + x) * 1.4);       // the bag's slow swing
      shadow2(x + 3, y + h - 1, 7);
      /* (1) THE STAND — a weighted base plate, a mast up the east side, an arm reaching west */
      /* ⛔ THE STAND HAS TO LOOK LIKE IT COULD HOLD THE BAG. v1's mast was 2px of pipe on a matchbox
         and the bag read as floating; this base is a WIDE weighted plate with a stack of ballast discs
         on it, and the mast is a proper 3px column braced back to that plate. */
      px(x + 5, y + 18, 7, 4, INK);
      px(x + 6, y + 19, 5, 2, MET); px(x + 6, y + 19, 5, 1, MET_LIT);
      px(x + 6, y + 21, 5, 1, '#0d1215');
      px(x + 7, y + 16, 4, 3, INK); px(x + 8, y + 17, 2, 2, shade(MET, -0.16));     // ballast discs
      px(x + 8, y + 16, 2, 1, shade(MET_LIT, -0.10));
      px(x + 8, y - 7, 4, 25, INK);
      px(x + 9, y - 6, 1, 24, MET_LIT); px(x + 10, y - 6, 2, 24, MET);                // the mast
      for (let i = 0; i < 4; i++) px(x + 9, y + 2 + i * 5, 3, 1, MET_DK);             // its sleeve joints
      for (let i = 0; i < 4; i++) px(x + 8 - i, y + 13 + i, 1, 1, MET);               // a brace down to the plate
      px(x + 1, y - 8, 11, 4, INK);
      px(x + 2, y - 7, 9, 1, MET_LIT); px(x + 2, y - 6, 9, 2, MET);                   // the arm
      px(x + 2, y - 5, 9, 1, shade(MET, -0.30));
      px(x + 9, y - 7, 3, 3, shade(MET_LIT, 0.10));                                 // the elbow gusset
      /* (2) THE CHAIN + SWIVEL, leaning with the bag */
      px(x + 5 + sw, y - 4, 1, 3, MET_DK);
      px(x + 5 + sw, y - 4, 1, 1, MET_LIT);
      px(x + 4 + sw, y - 1, 3, 1, MET);                                               // the ring the straps hang from
      /* (3) THE BAG — a leather cylinder, lit at the crown, worn near-black at the bottom */
      const bx = x + 1 + sw;
      rr(bx, y - 2, 8, 18, INK);                                                      // rounded: a bag has no corners
      px(bx + 1, y, 6, 2, LTH_LIT); keyEdge(bx + 1, y, 3, 1, 0.26);                   // crown
      px(bx + 1, y + 2, 6, 1, shade(LTH_LIT, -0.20));
      px(bx + 1, y + 3, 6, 7, LTH);
      px(bx + 1, y + 3, 1, 7, shade(LTH_LIT, -0.14)); px(bx + 6, y + 3, 1, 7, LTH_DK);
      rimEdge(bx + 6, y + 4, 1, 6, 0.18);
      px(bx + 1, y + 10, 6, 3, LTH_DK);                                               // the fall into shade
      px(bx + 1, y + 13, 6, 2, shade(LTH_DK, -0.34));                               // worn where the fists land
      px(bx + 2, y + 15, 4, 1, '#100a08');
      px(bx + 1, y + 6, 6, 1, shade(LTH, -0.26));                                   // a seam round its middle
      px(bx + 1, y + 7, 6, 1, shade(LTH, 0.08));
      px(bx + 3, y + 11, 2, 1, shade(LTH_DK, 0.18));                                // a scuff
      /* (4) THE STRAPS — two, from the ring down onto the crown */
      px(bx + 2, y - 1, 1, 2, MET_DK); px(bx + 5, y - 1, 1, 2, MET_DK);
      px(bx + 2, y - 1, 1, 1, MET_LIT);
    };
    F.punchbag_r = mirrorV(F.punchbag);

    F.benchpress = (x, y, w, h, f) => {
      /* 3x1 BENCH PRESS — v4, resized and re-proportioned against a BODY (Andrew: "way too short and
         the barbell is way too high, it would never make sense to look like that"). He is right on
         both, and the second one is a scale error I could have caught by measuring:
           an agent stands ~35px, so a 1.2m bench is ~25px LONG — v3's pad was 14px, half a person.
           The bar sits at the chest of someone LYING DOWN, which in this projection is barely above
           the pad — v3 put it 15px up, i.e. standing head height, which is a squat rack, not a bench.
         So the footprint grows to 3x1 and the rack shrinks to a stub: uprights ~6px proud of the pad,
         bar just above them, plates hanging either side of the bar and nearly touching the deck.
         ⛔ MEASURE A NEW PROP AGAINST THE 35px BODY BEFORE DRAWING IT. Everything else here is detail. */
      const INK = '#0e1114', PAD = '#22262b', PAD_LIT = '#3d4650';
      const MET = '#48525b', MET_LIT = '#7a8794', MET_DK = '#252c33';
      const RIM = '#b8332f', RIM_LIT = '#e0685a', DISC = '#181c20';
      shadow2(x + 3, y + h - 1, w - 6);
      /* (1) THE BENCH — long, raked toward the head (west), on a visible frame with deck between */
      for (const lx of [x + 13, x + 30]) {
        px(lx, y + 6, 3, 5, INK);
        px(lx, y + 6, 1, 5, MET_LIT); px(lx + 1, y + 6, 1, 5, MET); px(lx + 2, y + 6, 1, 5, MET_DK);
        px(lx - 1, y + 11, 5, 1, '#0d1215');
      }
      px(x + 15, y + 8, 15, 1, MET_DK); px(x + 15, y + 7, 15, 1, shade(MET, 0.14));   // the frame rail
      px(x + 9, y + 1, 25, 6, INK);
      px(x + 10, y + 2, 23, 2, PAD_LIT); keyEdge(x + 10, y + 2, 6, 1, 0.24);            // the pad's top plane
      px(x + 10, y + 4, 23, 2, PAD);
      px(x + 10, y + 6, 23, 1, shade(PAD, -0.34));                                    // its underside
      px(x + 9, y - 1, 8, 4, INK);
      px(x + 10, y, 6, 2, shade(PAD_LIT, 0.10));                                      // the HEAD, a row proud
      px(x + 10, y + 2, 6, 1, PAD);
      for (const sx of [x + 18, x + 24, x + 30]) px(sx, y + 3, 1, 1, shade(PAD_LIT, -0.26));   // stitching
      /* (2) THE RACK — a STUB, not a tower: two uprights barely clearing the pad */
      px(x + 5, y - 6, 4, 13, INK);
      px(x + 6, y - 5, 1, 12, MET_LIT); px(x + 7, y - 5, 1, 12, MET);
      px(x + 9, y - 4, 2, 10, INK); px(x + 9, y - 3, 1, 9, shade(MET, -0.28));       // the far upright, behind
      px(x + 5, y - 3, 4, 1, MET_DK);                                                   // the hook notch
      px(x + 4, y + 7, 6, 4, INK); px(x + 5, y + 8, 4, 2, MET); px(x + 5, y + 8, 4, 1, MET_LIT);
      px(x + 4, y + 11, 6, 1, '#0d1215');                                               // the rack's foot
      /* (3) THE BAR — racked in the notch, running east over the pad, low */
      px(x + 2, y - 5, 22, 2, INK);
      px(x + 3, y - 4, 20, 1, MET_LIT);
      px(x + 13, y - 4, 10, 1, MET);                                                    // dimming as it recedes
      px(x + 22, y - 4, 1, 1, MET_DK);
      /* (4) THE PLATES — discs on the bar's near and far ends, hanging LOW beside the head */
      rr(x + 8, y - 8, 5, 6, INK);
      rr(x + 9, y - 7, 3, 4, shade(DISC, 0.16));
      px(x + 10, y - 7, 1, 1, shade(RIM, -0.10));                                     // the FAR plate's crown
      rr(x + 1, y - 8, 7, 9, INK);
      rr(x + 2, y - 7, 5, 7, DISC);                                                     // the NEAR plate
      px(x + 3, y - 7, 3, 1, RIM_LIT); px(x + 3, y - 1, 3, 1, RIM);
      px(x + 2, y - 6, 1, 5, RIM); px(x + 6, y - 6, 1, 5, shade(RIM, -0.36));
      keyEdge(x + 3, y - 7, 2, 1, 0.28); rimEdge(x + 6, y - 5, 1, 3, 0.20);
      px(x + 3, y - 5, 1, 4, shade(DISC, 0.30));                                      // the lit facet on its face
      px(x + 4, y - 5, 2, 2, MET_DK); px(x + 4, y - 5, 2, 1, MET_LIT);                  // the collar at its hub
      /* (5) a spare plate leaning at the foot end — the detail that says GYM, not machine shop */
      rr(x + 33, y + 4, 4, 7, INK);
      rr(x + 34, y + 5, 2, 5, DISC); px(x + 34, y + 5, 2, 1, shade(RIM, 0.10));
      px(x + 33, y + 6, 1, 3, shade(RIM, -0.20));
    };
    F.benchpress_r = mirrorV(F.benchpress);

    F.weaponrack = (x, y, w, h, f) => {
      /* 3x1 WEAPON RACK — WALL-HUNG, arms hanging ACROSS it. v1 was dark-on-dark (a crate with sticks);
         v2 fixed the values but stood the arms upright, and a vertical barrel with its receiver tucked
         at the bottom edge is a PIPE — three of them is a plumbing manifold.
         ⛔ A WEAPON IS RECOGNISABLE IN PROFILE, NOT END-ON. Lying across the board, each one gets to
            show the shape that identifies it: long barrel, blocky receiver, magazine hanging under,
            stock raking down at the back. That is the entire difference between this and v2.
         ⛔ WALL-HUNG MEANS NO LEGS AND A SHADOW ON THE WALL — ride high, drop a standoff shadow, bolt
            at four corners, `blocks:false` so bodies walk in front of it (the chart-wall law).
         ⛔ THEY HANG AT DIFFERENT RAKES, and the bottom one is a blade — three parallel rifles would be
            a fence. ⛔ ONE LIVE THING: a charge cell breathing amber on the top arm. */
      const FRM = '#49535c', FRM_LIT = '#6d7883', FRM_DK = '#232a30';
      const WELL = '#141a1f', WELL_LIT = '#1e262c';
      const GUN = '#98a2aa', GUN_MID = '#5b656d', GUN_DK = '#262d34';
      const STK = '#8a6538', STK_LIT = '#b98d51';
      const cell = 0.55 + 0.45 * Math.sin(kit.now / 1700 + x);
      /* (1) standoff shadow, frame, and the near-black well the arms hang in */
      kit.ctx.globalAlpha = 0.30; px(x + 4, y - 12, w - 5, 18, '#000'); kit.ctx.globalAlpha = 1;
      chamf(x + 1, y - 16, w - 2, 22, FRM_DK, 2);
      px(x + 2, y - 15, w - 4, 20, FRM);
      px(x + 2, y - 15, w - 4, 1, FRM_LIT); keyEdge(x + 2, y - 15, 7, 1, 0.26);
      px(x + 2, y - 15, 1, 20, shade(FRM_LIT, -0.16)); px(x + w - 3, y - 15, 1, 20, FRM_DK);
      rimEdge(x + w - 3, y - 14, 1, 18, 0.18);
      px(x + 3, y - 14, w - 6, 18, WELL);
      px(x + 3, y - 14, w - 6, 1, shade(WELL, -0.44));
      px(x + 4, y - 13, w - 8, 1, WELL_LIT);
      px(x + 3, y - 1, w - 6, 1, shade(FRM, -0.26));                               // the shelf between the two arms
      for (const [bx, by] of [[x + 2, y - 15], [x + w - 3, y - 15], [x + 2, y + 3], [x + w - 3, y + 3]]) {
        px(bx, by, 1, 1, shade(FRM_LIT, 0.24)); px(bx, by + 1, 1, 1, FRM_DK);
      }
      /* (2) THE ARMS. This prop has now failed in both directions and the useful part is WHY:
         ⛔ v5 was 1.6x oversize (a 30px rifle against a 35px body — "too big for the agents").
         ⛔ v6 was measured EXACTLY right at 18px and Andrew could no longer tell what he was looking
            at. Both are true: a 0.9m rifle at the station's ~20px/metre IS 18px, and 18px cannot hold
            the silhouette that identifies a rifle. That is the RESOLUTION CEILING this catalog keeps
            hitting, not an art failure.
         So the answer is not a third size, it is FEWER THINGS WITH MORE ROOM: one rifle and one blade
         instead of two rifles and a blade, the rifle drawn at 22px (~1.1m — a hero scale a hair over
         true, the way a game prop is allowed to be) with every part given a pixel it can be read by,
         and the parts separated by DARK so the eye can find each one against the well.
         ⛔ THE RULE THAT COMES OUT OF THIS: when a prop cannot be both true-scale and legible, cut the
            COUNT, not the size. Two objects at 22px read; three at 18px are a texture. */
      const weapon = (x0, y0) => {
        const bl = x0 + 15;                                                          // where the barrel starts
        /* stock — a solid block with a dark comb line, then daylight before the grip */
        px(x0, y0 - 3, 7, 6, GUN_DK);
        px(x0 + 1, y0 - 2, 5, 4, shade(GUN_MID, -0.06));
        px(x0 + 1, y0 - 2, 5, 1, GUN);
        px(x0 + 1, y0, 4, 1, shade(GUN_DK, 0.30));                                 // the comb
        px(x0, y0 - 2, 1, 4, shade(GUN_DK, 0.26));                                 // butt pad
        /* pistol grip, hanging clear below the receiver */
        px(x0 + 6, y0 + 3, 3, 4, GUN_DK);
        px(x0 + 7, y0 + 3, 1, 3, shade(GUN_MID, 0.06));
        /* receiver — the widest, lightest block on the weapon: this is what says "gun" */
        px(x0 + 5, y0 - 3, 9, 6, GUN_DK);
        px(x0 + 6, y0 - 2, 7, 2, GUN);
        px(x0 + 6, y0, 7, 2, GUN_MID);
        px(x0 + 9, y0 - 2, 3, 2, shade(GUN_DK, 0.40));                             // ejection port, a real hole
        px(x0 + 6, y0 - 3, 2, 1, '#cfd7dc');                                         // charging handle
        px(x0 + 7, y0 + 2, 1, 1, '#ffb347');                                         // selector
        /* magazine — long enough to read, curving forward as it drops */
        px(x0 + 9, y0 + 3, 4, 3, GUN_DK); px(x0 + 10, y0 + 6, 4, 2, GUN_DK);
        px(x0 + 10, y0 + 3, 2, 2, shade(GUN_MID, 0.04)); px(x0 + 11, y0 + 6, 2, 1, shade(GUN_MID, -0.20));
        /* handguard, then the barrel — one row, with a front sight standing off it */
        px(x0 + 13, y0 - 2, 4, 4, GUN_DK);
        px(x0 + 13, y0 - 1, 4, 2, GUN_MID);
        px(x0 + 14, y0 - 1, 1, 2, shade(GUN_DK, 0.30)); px(x0 + 16, y0 - 1, 1, 2, shade(GUN_DK, 0.30));
        px(x0 + 15, y0 - 4, 1, 2, GUN_MID);                                          // front sight post
        for (let i = 0; i < 4; i++) {
          px(bl + i, y0 - 2, 1, 1, GUN_DK);
          px(bl + i, y0 - 1, 1, 1, GUN);
          px(bl + i, y0, 1, 1, GUN_MID);
          px(bl + i, y0 + 1, 1, 1, GUN_DK);
        }
        px(bl + 4, y0 - 2, 3, 4, GUN_DK);                                            // muzzle device
        px(bl + 4, y0 - 1, 3, 1, '#cfd7dc'); px(bl + 5, y0, 2, 1, GUN_MID);
        /* the optic sits ABOVE the receiver with dark under it, so it is not read as more receiver */
        px(x0 + 6, y0 - 7, 8, 3, GUN_DK);
        px(x0 + 7, y0 - 6, 6, 1, GUN); px(x0 + 7, y0 - 5, 6, 1, GUN_MID);
        px(x0 + 13, y0 - 6, 1, 2, '#7fd8ff'); px(x0 + 13, y0 - 6, 1, 1, '#cfefff');
        px(x0 + 8, y0 - 4, 1, 1, GUN_MID); px(x0 + 12, y0 - 4, 1, 1, GUN_MID);       // its two rings
        /* the sling, drooping under the whole thing — the one curve on the prop */
        for (let i = 0; i < 11; i++) {
          const sx = x0 + 3 + i, sy = y0 + 4 + Math.round(2.2 * Math.sin((i / 10) * Math.PI));
          px(sx, sy, 1, 1, shade(GUN_DK, 0.14));
        }
      };
      /* ⛔ A 22px RIFLE NEEDS THREE TILES OF BOARD, NOT TWO. At 2x1 the muzzle came out through the
         frame — the board has to be sized from the LONGEST thing on it plus margin, not the other way
         round. 36px of board holds a 22px arm with a hand's width either side. */
      weapon(x + 7, y - 8);                                                          // ONE rifle, 22px, with room
      /* (3) the CHARGE CELL on the top arm — the one live thing on the prop */
      px(x + 27, y - 9, 2, 1, shade('#ffb347', -0.30 + 0.30 * cell));
      bloom(x + 27, y - 9, 2, 1, '#ffb347', 0.12 + 0.18 * cell);
      /* (4) a BLADE hung VERTICALLY at the east end — a third rifle would be a fence, and a blade
         across the whole board (v4) crowded both arms out of their own space */
      for (let i = 0; i < 14; i++) {                                                  // a blade, hung flat
        const bx = x + 10 + i;
        px(bx, y + 1, 1, 1, GUN_DK);
        px(bx, y + 2, 1, 1, i > 1 ? '#cfd7dc' : GUN_MID);
        px(bx, y + 3, 1, 1, i > 1 ? '#79838b' : GUN_DK);
        px(bx, y + 4, 1, 1, GUN_DK);
      }
      px(x + 24, y + 1, 2, 4, GUN_DK); px(x + 24, y + 2, 2, 1, shade('#cfd7dc', -0.20));   // its point
      px(x + 6, y + 1, 4, 4, GUN_DK); px(x + 7, y + 2, 3, 2, STK); px(x + 7, y + 2, 3, 1, STK_LIT);
      px(x + 9, y, 1, 5, shade(GUN_MID, 0.10));                                    // the guard between grip and blade
      /* (5) HOOKS the arms rest on, and spare cells clipped at the end — a rack that is USED */
      for (const hx of [x + 5, x + 30]) { px(hx, y - 6, 1, 2, FRM_LIT); px(hx, y + 1, 1, 2, FRM_LIT); }
    };
    F.weaponrack_r = mirrorV(F.weaponrack);

    F.steamvent = (x, y, w, h, f) => {   // FLUSH deck grate (walk-over) — all the presence is the plume above it
      const ph = (f && f.x) || 0;
      // inlaid, no rise: agents cross this tile, so nothing may stand proud of the deck. The grate fills
      // the tile — v1 drew a small dim panel that read as a smudge on the floor.
      px(x + 0, y + 3, 12, 9, '#070b0d');
      px(x + 1, y + 4, 10, 7, '#1b242a');
      px(x + 1, y + 4, 10, 1, '#33424b'); keyEdge(x + 1, y + 4, 5, 1, 0.20);
      px(x + 1, y + 10, 10, 1, '#060a0c');
      for (let i = 0; i < 5; i++) {                                            // deep bars, with a lit west lip each
        px(x + 2 + i * 2, y + 5, 1, 5, '#0a1013');
        px(x + 3 + i * 2, y + 5, 1, 5, '#25313a');
      }
      px(x + 1, y + 4, 1, 7, '#3b4a52'); px(x + 10, y + 4, 1, 7, '#111a1e');   // frame
      px(x + 1, y + 4, 1, 1, '#556770'); px(x + 10, y + 10, 1, 1, '#0a0f12');  // bolt heads
      // PLUME: a 3.4s cycle that is VENTING most of it — v1 idled dark two thirds of the time, so the
      // prop read as a dead grille whenever you looked. Still gapped, so a room of them never fogs over.
      const t = ((kit.now / 3400) + ph * 0.37) % 1;
      if (t < 0.78) {
        const k = t / 0.78, rise = Math.round(k * 11), spreadN = 1 + Math.round(k * 3);
        const a = (k < 0.18 ? k / 0.18 : (1 - k) / 0.82) * 0.42;
        kit.ctx.globalAlpha = a * 0.7; px(x + 4, y + 2, 4, 3, '#e8f2f4'); kit.ctx.globalAlpha = 1;   // the throat, brightest
        for (let i = 0; i < 5; i++) {
          const yy = y + 3 - rise + i * 2;
          if (yy < y - 9) break;
          const wob = Math.round(Math.sin(kit.now / 520 + i + ph) * 1.6);
          kit.ctx.globalAlpha = Math.max(0, a * (1 - i * 0.19));
          px(x + 5 - spreadN + wob, yy, spreadN * 2 + 2, 2, '#cfe0e4');
          kit.ctx.globalAlpha = 1;
        }
      }
    };

    /* Industrial station furnishing expansion. Dimensions are WORLD pixels here, already
       multiplied by TILE. Every solid shares its footprint contact line; only the
       two floor inserts rotate as decals. Purpose stays decorative and explicit. */
    F.industrial_locker = (x,y,w,h) => {
      const r=EQUIPMENT, b=INSTRUMENT, floor=y+h, top=floor-24;
      shadow2(x+1,floor-1,w-2);
      chamf(x,top,w,24,r.ink,2);chamf(x+1,top+1,w-2,22,r.face,1);
      topFace(x+1,top+1,w-2,4,r);px(x+1,floor-2,w-2,2,b.ao);
      for(let i=0;i<2;i++){const xx=x+2+i*Math.floor((w-3)/2),ww=Math.floor((w-5)/2);
        px(xx,top+6,ww,14,r.top);px(xx,top+6,ww,1,r.lit);
        px(xx+ww-2,top+11,1,4,b.dk);px(xx+2,top+7,3,1,b.face);
        px(xx+2,top+18,ww-4,1,r.dk);machined(xx,top+6,ww,14,r.top);captiveBolt(xx,top+6,r);captiveBolt(xx+ww-1,top+19,r);
        if(remasterStyle()){
          px(xx+1,top+9,ww-3,1,b.ao);px(xx+1,top+10,ww-3,.5,r.dk);
          for(let j=0;j<3;j++)px(xx+1,top+14+j,Math.max(2,ww-5),.5,b.dk);
          px(xx+ww-3,top+11,1,4,'#887348');
        }
      }
    };
    F.industrial_drawerbank = (x,y,w,h) => {
      const r=EQUIPMENT,b=INSTRUMENT, floor=y+h, top=floor-15;
      shadow2(x+1,floor-1,w-2);chamf(x,top,w,15,r.ink,2);
      topFace(x+1,top+1,w-2,5,r);px(x+1,top+6,w-2,7,r.face);px(x+2,floor-2,w-4,2,b.ao);
      for(let i=0;i<3;i++){const xx=x+2+i*Math.floor((w-3)/3), ww=Math.floor((w-6)/3);
        for(let j=0;j<2;j++){px(xx,top+6+j*3,ww,2,r.top);px(xx+2,top+7+j*3,ww-4,1,b.dk);px(xx+2,top+7+j*3,2,.5,'#8e764b');captiveBolt(xx,top+6+j*3,r);}}
    };
    F.industrial_supplycart = (x,y,w,h) => {
      const r=EQUIPMENT,b=INSTRUMENT,floor=y+h;
      shadow2(x+2,floor-1,w-4);
      for(const xx of [x+3,x+w-5]){px(xx,floor-3,3,3,b.ink);px(xx+1,floor-2,1,1,b.mid);px(xx,floor-16,1,14,r.dk);}
      topFace(x+2,floor-9,w-4,5,b);frontFace(x+2,floor-4,w-4,1,b);
      topFace(x+2,floor-17,w-4,6,r);frontFace(x+2,floor-11,w-4,2,r);
      box(x+4,floor-21,6,5,r.face);px(x+5,floor-19,4,1,b.dk);
      px(x+w-5,floor-23,1,7,b.lit);px(x+w-8,floor-23,4,1,b.lit);
      px(x+w-10,floor-15,4,2,'#786845');
    };
    F.industrial_toolcaddy = (x,y,w,h) => {
      const r=EQUIPMENT,b=INSTRUMENT,floor=y+h;
      shadow2(x+1,floor-1,w-2);chamf(x+1,floor-7,w-2,7,r.ink,1);
      px(x+2,floor-6,w-4,5,r.face);px(x+2,floor-6,w-4,2,r.top);px(x+3,floor-3,w-6,1,b.dk);
      px(x+4,floor-10,1,4,b.ink);px(x+w-5,floor-10,1,4,b.ink);px(x+4,floor-10,w-8,1,b.mid);
    };
    F.industrial_planter = (x,y,w,h) => {
      const r=EQUIPMENT,floor=y+h, rim=floor-8;
      shadow2(x+1,floor-1,w-2);chamf(x,rim,w,8,r.ink,2);chamf(x+1,rim+1,w-2,6,r.face,1);
      px(x+2,rim+1,w-4,3,'#46584d');px(x+2,floor-2,w-4,1,r.dk);
      for(let i=0;i<3;i++){const xx=x+5+i*Math.floor((w-8)/2);
        px(xx,rim-8,1,10,'#516f62');chamf(xx-4,rim-7,4,4,'#73998a',1);
        chamf(xx+1,rim-10,4,5,'#95b4a1',1);chamf(xx-3,rim-12,3,4,'#aac6ac',1);}
      px(x+2,rim,w-4,1,r.lit);
    };
    F.industrial_partition = (x,y,w,h) => {
      const r=EQUIPMENT,b=INSTRUMENT,floor=y+h,top=floor-21;
      shadow2(x+1,floor-1,w-2);
      for(const xx of [x+2,x+w-5]){px(xx,floor-4,3,4,b.ao);px(xx-1,floor-1,5,1,b.mid);}
      chamf(x,top,w,18,r.ink,2);chamf(x+1,top+1,w-2,16,r.face,1);
      px(x+2,top+2,w-4,5,'#263f43');px(x+2,top+2,w-4,1,'#477178');
      px(x+2,top+8,w-4,1,r.dk);px(x+2,top+10,w-4,5,r.top);machined(x+2,top+10,w-4,5,r.top);for(let xx=x+3;xx<x+w-2;xx+=6)captiveBolt(xx,top+1,r);
      px(x+Math.floor(w/2),top+1,1,15,r.dk);
      if(remasterStyle()){
        for(const xx of [x+3,x+Math.floor(w/2)+2]){
          const ww=Math.floor(w/2)-5;
          px(xx,top+11,ww,3,b.ao);for(let i=0;i<ww;i+=3)px(xx+i,top+11,1,3,b.top);
          px(xx,top+15,ww,.5,'#7d6840');captiveBolt(xx,top+9,r);captiveBolt(xx+ww-1,top+15,r);
        }
        px(x+2,top+7,w-4,1,b.ink);px(x+3,top+7,w-6,.5,'#81744f');
      }
    };
    F['industrial_partition:e'] = (x,y,w,h) => {
      const r=EQUIPMENT,b=INSTRUMENT,floor=y+h;
      shadow2(x+2,floor-1,w-4);px(x+3,y-9,6,h+7,r.ink);
      px(x+4,y-8,4,h+5,r.face);px(x+4,y-8,2,h+5,r.top);
      px(x+4,y-8,4,3,'#41636b');px(x+4,y+Math.floor(h/2)-5,4,1,r.dk);
      px(x+2,floor-3,8,2,b.dk);px(x+3,y-1,6,2,b.mid);
      if(remasterStyle())for(let yy=y-4;yy<floor-4;yy+=7){px(x+5,yy,2,3,b.ao);px(x+5,yy,2,.5,'#827048');captiveBolt(x+4,yy-1,r);}
    };
    F.industrial_roundtable = (x,y,w,h) => {
      const r=EQUIPMENT,b=INSTRUMENT,floor=y+h,plane=floor-SURFACE_RISE;
      shadow2(x+4,floor-1,w-8);px(x+w/2-2,plane,4,8,b.dk);px(x+w/2-1,plane,1,7,b.lit);
      chamf(x+w/2-5,floor-2,10,2,b.ink,1);
      chamf(x,plane-8,w,10,r.ink,4);chamf(x+1,plane-7,w-2,8,r.face,3);
      chamf(x+2,plane-7,w-4,6,r.top,2);px(x+5,plane-7,w-10,1,r.lit);
      px(x+5,plane,w-10,1,r.dk);
      if(remasterStyle()){
        chamf(x+4,plane-6,w-8,5,b.ink,1);chamf(x+5,plane-5,w-10,3,b.face,1);
        px(x+6,plane-5,w-12,.5,b.top);px(x+w/2,plane-5,.5,3,b.ao);
        for(const xx of [x+3,x+w-4])for(const yy of [plane-5,plane-1])captiveBolt(xx,yy,r);
        px(x+7,plane-1,3,.5,'#887348');px(x+w-10,plane-1,3,.5,'#887348');
        px(x+w/2-2,plane+3,4,.5,'#7d6c49');
      }
    };
    F.industrial_servicecab = (x,y,w,h) => {
      const r=EQUIPMENT,b=INSTRUMENT,floor=y+h,top=floor-29;
      shadow2(x+1,floor-1,w-2);chamf(x,top,w,29,r.ink,2);chamf(x+1,top+1,w-2,27,r.face,1);
      topFace(x+1,top+1,w-2,5,r);px(x+2,top+7,w-4,12,r.top);machined(x+1,top+6,w-2,15,r.top);captiveBolt(x+1,top+6,r);captiveBolt(x+w-2,top+20,r);
      px(x+w-4,top+10,1,6,b.dk);px(x+2,top+20,w-4,1,b.dk);
      for(let j=0;j<3;j++)px(x+3,top+22+j*2,w-6,1,b.dk);
      px(x+2,floor-2,w-4,2,b.ao);
    };
    F.industrial_wallpanel = (x,y,w,h) => {
      const r=EQUIPMENT,b=INSTRUMENT,top=y+h-25;
      chamf(x,top,w,23,r.ink,2);chamf(x+1,top+1,w-2,21,r.face,1);
      topFace(x+1,top+1,w-2,3,r);px(x+3,top+6,w-6,8,r.top);
      px(x+3,top+6,w-6,1,b.dk);px(x+w-6,top+9,2,3,b.dk);
      for(let i=0;i<4;i++){px(x+3+i*4,top+17,2,3,b.ao);px(x+3+i*4,top+17,2,1,b.mid);}
    };
    F.industrial_floorvent = (x,y,w,h) => {
      const r=INSTRUMENT;px(x+1,y+1,w-2,h-2,r.ink);px(x+2,y+2,w-4,h-4,r.face);
      for(let xx=x+3;xx<x+w-3;xx+=3){px(xx,y+3,1,h-6,r.ao);px(xx+1,y+3,1,h-6,r.top);}
      for(const xx of [x+2,x+w-3]){px(xx,y+2,1,1,r.lit);px(xx,y+h-3,1,1,r.dk);}
    };
    F.industrial_cabletray = (x,y,w,h) => {
      const r=INSTRUMENT;px(x,y+3,w,6,r.ink);px(x,y+4,w,4,r.face);
      px(x,y+4,w,1,r.top);px(x,y+7,w,1,r.dk);
      for(let xx=x+3;xx<x+w;xx+=6){px(xx,y+3,2,6,r.top);px(xx+1,y+4,1,4,r.lit);}
    };

    /* ============ STATION ADDITIONS (2026-11-24) ============
       Thirty-six props that exist as PAINTED art first (assets/industrial/projection-correction, packaged by
       dev/industrial-textures/extract-approved-additions.cjs from station-additions.json). A native here is only the stand-in
       while that art decodes, and under ?textures=classic: a plain cabinet, deck plate or desk object of the right size in
       the industrial ramps. Nobody is meant to look at one for longer than a frame. */
    const additionBody = rise => (x, y, w, h) => {
      const r = EQUIPMENT, b = INSTRUMENT, floor = y + h, top = floor - rise;
      shadow2(x + 1, floor - 1, w - 2);
      chamf(x, top, w, rise, r.ink, 2); chamf(x + 1, top + 1, w - 2, rise - 2, r.face, 1);
      topFace(x + 1, top + 1, w - 2, Math.max(3, Math.min(6, rise >> 2)), r); px(x + 1, floor - 2, w - 2, 2, b.ao);
      px(x + 2, top + 8, w - 4, 1, r.dk); px(x + 2, top + 9, w - 4, 1, r.lit);
      captiveBolt(x + 2, floor - 5, r); captiveBolt(x + w - 4, floor - 5, r);
    };
    const additionPlate = (x, y, w, h) => {
      const r = INSTRUMENT; px(x + 1, y + 1, w - 2, h - 2, r.ink); px(x + 2, y + 2, w - 4, h - 4, r.face);
      px(x + 2, y + 2, w - 4, 1, r.top); px(x + 2, y + h - 3, w - 4, 1, r.ao);
      captiveBolt(x + 2, y + 2, r); captiveBolt(x + w - 4, y + h - 4, r);
    };
    const additionDesk = (x, y, w, h) => {
      const r = INSTRUMENT; px(x + 2, y + 4, 8, 8, r.ink); px(x + 3, y + 5, 6, 6, r.face);
      px(x + 3, y + 5, 6, 1, r.top); px(x + 3, y + 10, 6, 1, r.ao); px(x + 4, y + 7, 4, 2, r.dk); captiveBolt(x + 4, y + 7, r);
    };
    F.hydro_bed = additionBody(22);
    F.fountain = additionBody(28);
    F.treadmill = additionBody(38);
    // every painted addition whose fallback body stands 18 px (one list, not a line each: the file-size ratchet, 2026-12-03)
    for (const id of ('dumbbell_rack parts_bench reading_chair tool_cart pinball_planet grand_jukebox crystal_cabinet assay_console'
      + ' waveform_panel sample_fridge grow_rack_cart belljar_cart starmap_table microscope_desk pharmacy_cabinet vitals_tower'
      + ' sterilizer_cabinet surgical_light blood_analyzer oxygen_stand linen_cabinet ward_bed vitals_cart iv_stand diag_scanner'
      + ' nurse_desk pressure_tower regulator_console engine_display turbine_housing gauge_strip cooling_manifold'
      + ' waveform_analyzer power_cabinet spares_shelf pump_bench spanner_rack valve_bench valve_board schematic_table'
      + ' crt_testbench tool_locker_pair bit_chest hydraulic_press die_rack cnc_mill tool_carousel socket_board cylinder_stand'
      + ' stock_rack sheet_rack weld_robot jig_table operator_terminal inspect_bench finish_bench cooling_tower patch_rack'
      + ' coolant_manifold server_cab_w server_cab_e data_core telemetry_console_w telemetry_console_e admin_desk'
      + ' reagent_cabinet fume_hood extraction_console solvent_cabinets reagent_cart eyewash chem_fridge chem_island'
      + ' analyst_desk plan_pigeonhole drafting_bay roll_stand paper_cutter pinboard_drawings drafting_stool maquette_shelf'
      + ' plan_file_low pigment_drawers roll_cubby layout_table tech_desk proof_desk card_catalog_tall archive_desk'
      + ' teletype_bench sorting_desk story_board archive_stack document_case writer_desk typing_chair news_proof_desk'
      + ' armoured_cabinet beacon_strip situation_monitor traffic_monitor duty_console_w duty_console_e operator_chair'
      + ' tactical_table supervisor_desk quote_rack chart_screens exchange_board tape_printer opening_bell trade_filing'
      + ' trade_coffee broker_desk broker_chair senior_desk dev_locker arch_whiteboard test_bench build_board build_bench'
      + ' server_closet dev_beanbag snack_bar olive_lounge_chair standing_desk dev_desk mesh_chair divider_shelf hwtest_desk'
      + ' prep_counter bread_oven coldstore_door rinse_sink dishwasher plate_shelf finish_counter crockery_cupboard spice_shelf'
      + ' hydro_herb_rack veg_bins range_island serving_pass tray_rack fusion_core breaker_cabinet coolant_valves shield_rack'
      + ' capacitor_bank coolant_pump dosimeter_rack core_monitor observation_slit reactor_console coolant_header freight_gate'
      + ' manifest_terminal small_viewport cargo_loader container_stack netted_cases lashing_cabinet grav_jack scan_station'
      + ' trunk_pallet case_pallet o2_scrubber water_tanks co2_rack filter_locker pressure_regulator vent_cassette atmo_analyzer'
      + ' o2_console supply_blower telemetry_console return_blower airlock_hatch o2_rack cycle_panel eva_suit_stand'
      + ' helmet_locker tether_reel suit_bench pressure_manifold decon_arch cryo_pod scanner_cart revival_gurney cryo_mainframe'
      + ' cryo_manifold vitals_console cryo_pod_frost cryo_pod_clear readout_pedestal nav_relay pilot_station inertial_gyro'
      + ' flight_recorder antenna_amp helm_viewport holo_table helm_console copilot_console radar_cabinet transceiver_rack'
      + ' engineer_console attitude_panel').split(' ')) F[id] = additionBody(18);
    F.galley = additionBody(22);
    F.cot = additionBody(35);
    F.viewport = additionBody(21);
    F.tree_planter = additionBody(40);
    F.grow_tower = additionBody(31);
    F.squat_rack = additionBody(34);
    F.exercise_bike = additionBody(26);
    F.shower_pod = additionBody(36);
    F.medbed = additionBody(30);
    F.microscope_bench = additionBody(20);
    F.lathe = additionBody(19);
    F.robot_arm = additionBody(34);
    F.generator = additionBody(28);
    F.orrery = additionBody(32);
    F.decal_wrench = additionPlate;
    F.decal_gear = additionPlate;
    F.decal_medcross = additionPlate;
    F.decal_power = additionPlate;
    F.decal_arrow = additionPlate;
    F.floor_grate = additionPlate;
    F.floor_grille = additionPlate;
    F.floor_hatch = additionPlate;
    /* FLOOR GUIDE (2026-11-27, Andrew: "really study why my generations and references I sent look so perfect"). Every one of his
       four reference rooms marks its centre with a thin worn amber line on the deck, cornered off, round the room's main group: it
       is what makes open floor read as a planned zone and not as floor nobody furnished. Pure deck paint, drawn here in code at
       whatever size it is laid (the composer sizes it round each room's centre group), half a tile in from its footprint edge so
       the line runs down the middle of its border tiles. No painted image: one line art at every size. */
    F.floor_guide = (x, y, w, h) => {
      // a 1px painted line half a tile in from the footprint, its corners cut at 45 degrees in single-pixel steps
      const i = TILE / 2, c = Math.round(Math.min(TILE - 1, Math.max(4, Math.min(w, h) / 4)));
      const x0 = Math.round(x + i), y0 = Math.round(y + i), x1 = Math.round(x + w - i) - 1, y1 = Math.round(y + h - i) - 1;
      if (x1 - x0 < 2 * c + 2 || y1 - y0 < 2 * c + 2) return nativeIs(Infinity);
      kit.ctx.save();
      const line = (col) => {
        if (typeof DeckSuits !== 'undefined' && DeckSuits.enabled && typeof AuroraSky !== 'undefined' && AuroraSky.on && kit.ctx.closePath) {
          // Preserve the inset and the cuts while resolving all four diagonals
          // at the current camera scale. One stroke replaces the staircase.
          const l=x0+.5,r=x1+.5,t=y0+.5,b=y1+.5;
          kit.ctx.beginPath();
          kit.ctx.moveTo(l+c,t);kit.ctx.lineTo(r-c,t);kit.ctx.lineTo(r,t+c);
          kit.ctx.lineTo(r,b-c);kit.ctx.lineTo(r-c,b);kit.ctx.lineTo(l+c,b);
          kit.ctx.lineTo(l,b-c);kit.ctx.lineTo(l,t+c);kit.ctx.closePath();
          kit.ctx.strokeStyle=kit.lineInk(col);
          kit.ctx.lineWidth=.91;kit.ctx.lineJoin='bevel';kit.ctx.stroke();
          return;
        }
        const r = (rx, ry, rw, rh) => px(rx, ry, rw, rh, col);
        r(x0 + c, y0, x1 - x0 - 2 * c + 1, 1); r(x0 + c, y1, x1 - x0 - 2 * c + 1, 1);
        r(x0, y0 + c, 1, y1 - y0 - 2 * c + 1); r(x1, y0 + c, 1, y1 - y0 - 2 * c + 1);
        for (let t = 1; t < c; t++) {
          r(x0 + c - t, y0 + t, 1, 1); r(x1 - c + t, y0 + t, 1, 1);
          r(x0 + c - t, y1 - t, 1, 1); r(x1 - c + t, y1 - t, 1, 1);
        }
      };
      kit.ctx.globalAlpha = 0.85; line('#a9823a');
      // worn: a few stretches where the paint has thinned, the same ones every frame (keyed on where the line lies)
      kit.ctx.globalAlpha = 0.7;
      const len = Math.max(1, x1 - x0 - 2 * c - 6);
      for (let k = 0; k < 3; k++) { const sx = x0 + c + Math.round(((((x * 7 + y * 13 + k * 29) % 97) + 97) % 97) / 97 * len); px(sx, k & 1 ? y1 : y0, 2 + k, 1, '#5a4420'); }
      kit.ctx.restore();
      nativeIs(Infinity);
    };
    F.tool_chest = additionBody(17);
    F.cable_reel = additionBody(28);
    F.specimen_shelf = additionBody(26);
    F.parts_shelf = additionBody(28);
    F.monitor_stand = additionBody(21);
    F.control_pedestal = additionBody(17);
    F.gas_cylinders = additionBody(16);
    F.microscope = additionDesk;
    F.vial_rack = additionDesk;
    F.desk_monitor = additionDesk;
    /* back-wall cabinets (2026-11-28): copied from the target cafe and lounge, low enough to stand under a hung window */
    F.coffee_counter = additionBody(14);
    F.serve_counter = additionBody(14);
    F.media_cabinet = additionBody(14);
    F.aquarium_cabinet = additionBody(14);
    F.plant_bookcase = additionBody(30);
    F.locker_pair = additionBody(30);
    F.drawer_counter = additionBody(12);
    F.wall_sconce = additionPlate;
    /* from his reference rooms (2026-11-28): a research desk, a wall console, a parts bench, a drafting table, and the square vent and amber deck light set in their floors */
    F.research_desk = additionBody(20);
    F.wall_console = additionBody(28);
    F.drafting_table = additionBody(24);
    F.floor_vent_sq = additionPlate;
    F.deck_light = additionPlate;
    /* from the target cafe, lounge, quarters, gym and workshop (2026-11-28): the pieces those paintings furnish with that the catalogue lacked */
    F.mess_table = additionBody(22);
    F.record_shelf = additionBody(16);
    F.bedside_drawer = additionBody(14);
    F.washstand = additionBody(14);
    F.slim_locker = additionBody(28);
    F.study_desk = additionBody(20);
    F.crew_cot = additionBody(30);
    F.towel_cubby = additionBody(24);
    F.water_cooler = additionBody(24);
    F.plate_tree = additionBody(20);
    F.gym_rack = additionPlate;
    F.rest_bench = additionBody(14);
    F.fab_bench = additionBody(16);
    F.electronics_bench = additionBody(22);
    F.pegboard = additionPlate;
    F.wall_schematic = additionPlate;
    /* from the target cozy, library, games, garden, desks, meeting, comms and storage rooms (2026-11-28): every piece those paintings furnish with that the catalogue lacked */
    F.wood_stove = additionBody(14);
    F.reading_shelf = additionBody(22);
    F.blanket_chest = additionBody(7);
    F.book_cubby = additionBody(7);
    F.wingback_chair = additionBody(13);
    F.wingback_chair_rust = additionBody(13);
    F.tea_table = additionBody(26);
    F.floral_rug = additionPlate;
    F.writing_bureau = additionBody(14);
    F.card_catalogue = additionBody(22);
    F.archive_shelf = additionBody(7);
    F.library_ladder = additionBody(7);
    F.oak_bookcase = additionBody(7);
    F.study_table = additionBody(30);
    F.spindle_chair = additionBody(7);
    F.green_rug = additionPlate;
    F.cue_rack = additionBody(7);
    F.drinks_counter = additionBody(14);
    F.bar_stool = additionBody(6);
    F.billiard_table = additionBody(30);
    F.card_table = additionBody(14);
    F.card_chair = additionBody(7);
    F.scoreboard = additionPlate;
    F.herb_rack = additionBody(14);
    F.lettuce_trough = additionBody(29);
    F.pump_cabinet = additionBody(29);
    F.grow_bed = additionBody(14);
    F.brassica_bed = additionBody(14);
    F.citrus_planter = additionBody(22);
    F.garden_bench = additionBody(14);
    F.potting_bench = additionBody(22);
    F.watering_can = additionBody(5);
    F.filing_tower = additionBody(7);
    F.flat_file = additionBody(29);
    F.filing_low = additionBody(22);
    F.schedule_board = additionPlate;
    F.binder_shelf = additionBody(7);
    F.supply_cupboard = additionBody(7);
    F.crew_desk = additionBody(22);
    F.swivel_chair = additionBody(7);
    F.coffee_credenza = additionBody(29);
    F.walnut_credenza = additionBody(22);
    F.display_cabinet = additionBody(7);
    F.briefing_screen = additionPlate;
    F.av_credenza = additionBody(30);
    F.boardroom_table = additionBody(22);
    F.conference_chair = additionBody(7);
    F.lectern = additionBody(12);
    F.patch_panel = additionBody(7);
    F.receiver_cabinet = additionBody(7);
    F.tape_logger = additionBody(29);
    F.tube_amp = additionBody(7);
    F.transmitter_console = additionBody(22);
    F.wave_scope = additionPlate;
    F.plotting_table = additionBody(30);
    F.handset_pedestal = additionBody(7);
    F.df_desk = additionBody(29);
    F.parts_cabinet = additionBody(14);
    F.case_rack = additionBody(22);
    F.pick_shelf = additionBody(7);
    F.packing_bench = additionBody(30);
    F.pallet_jack = additionBody(14);
    F.freight_pallet = additionBody(14);
    F.dispatch_counter = additionBody(29);
    /* the conference chair's mirror, for the east side of a boardroom table (the same painted art, flipped, 2026-11-28) */
    F.conference_chair_west = additionBody(7);
    /* from the target arcade and meeting room (2026-11-29): the painted arcade machines and the rugs under their tables */
    F.arcade_rocket = additionBody(20);
    F.arcade_racer = additionBody(20);
    F.billiard_rug = additionPlate;
    F.boardroom_rug = additionPlate;
    /* from the target library (2026-11-30): the brass arc floor lamp that lights the reading corners warm */
    F.brass_floorlamp = additionBody(22);
    /* from the target garden (2026-11-30): the benches either side of the citrus tree, turned side-on */
    F.garden_bench_w = additionBody(14);
    F.garden_bench_e = additionBody(14);
    /* from his reference engineering and fabrication rooms (2026-11-30): the CRT monitor bank, the weld jig bench, the hard equipment case */
    F.monitor_bank = additionBody(16);
    F.weld_bench = additionBody(14);
    F.equipment_case = additionBody(10);
    /* from the work rooms painted for him (round 15, 2026-11-30): research and medical */
    F.mineral_bench = additionBody(12);
    F.wetprep_bench = additionBody(12);
    F.dressing_counter = additionBody(12);
    F.tray_counter = additionBody(12);
    F.cross_roundel = additionPlate;
    /* from the work rooms painted for him (round 15, 2026-11-30): engineering and fabrication, server and chemlab, studio and newsroom, command and trading */
    F.service_bench = additionBody(12);
    F.cable_tray = additionPlate;
    F.mortar_bench = additionBody(12);
    F.glassware_bench = additionBody(12);
    F.watch_console = additionBody(12);
    F.clerk_console = additionBody(12);
    /* from his two picks of round 17 (2026-11-30): the code lab and the galley */
    /* END ADDITIONS F */
  }
  const parts = root.PropSpritesParts || (root.PropSpritesParts = {});
  parts.decor = register;
  if (typeof module !== 'undefined' && module.exports && typeof require === 'function') module.exports = register;
})(typeof globalThis !== 'undefined' ? globalThis : this);
