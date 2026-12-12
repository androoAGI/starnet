/* STARNET — propsprites-work.js : functional workstations, workflow machines, capability props, command & isolation painters.
   Loaded before app/propsprites.js; registers its F.<prop> painters on globalThis.PropSpritesParts.work. */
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


    F.consoleL = (x, y, w, h, f) => {
      /* v45 CONSOLE L (3x1) — the console's big brother: a THREE-PANEL instrument wall on one slab.
         ⛔ ANY PROP WIDER THAN ~3 TILES IS A HORIZON UNLESS YOU BREAK ITS RHYTHM. The bank is split
            into three bays by full-height dividers, and the bays carry UNLIKE kit — glass, a bar-graph
            readout, a switch matrix. Three identical screens would be a wall, not a console. */
      const r = EQUIPMENT, b = INSTRUMENT, s = MAT.seat, on = !!f.work, ph = f.x || 0;
      const G = ACC.work;

      shadow2(x + 1, y + h - 1, w - 2);
      deckPlate(x - 1, y + 8, w + 2, h - 8);
      deckSocket(x - 3, y + h - 3, on);
      cable(x + 1, y + 7, x - 3, y + h - 3, 2);

      for (const lx of [x + 2, x + w - 5]) {
        px(lx, y + 8, 3, 4, r.ink);
        px(lx, y + 8, 1, 4, r.face); px(lx + 1, y + 8, 1, 4, r.dk);
        px(lx, y + 8, 1, 1, r.mid);
      }
      underAO(x + 6, y + 8, w - 12, 2);

      chamf(x - 1, y - 3, w + 2, 10, r.ink, 2);
      px(x, y - 2, w, 1, r.lit); px(x, y - 1, w, 3, r.top); machined(x + 2, y - 1, w - 4, 3, r.top);
      px(x, y + 2, w, 2, r.face); px(x, y + 4, w, 1, r.dk);
      px(x, y - 1, 1, 5, r.mid); px(x + w - 1, y - 1, 1, 5, r.dk);
      px(x, y + 5, w, 2, r.face); px(x, y + 6, w, 1, r.dk);
      chamf(x, y + 6, w, 3, r.ink, 1);
      px(x + 1, y + 7, w - 2, 1, r.dk);
      for (let i = 0; i < 8; i++) { px(x + 3 + i * 4, y + 7, 2, 1, r.ao); px(x + 3 + i * 4, y + 6, 2, 1, r.mid); }

      /* ---- THE BANK: one casting, three bays split by full-height dividers ---- */
      equipmentApron(x, y + 5, w, r);
      const bX = x + 1, bW = w - 2, bT = y - 11;
      px(bX + 1, bT, bW - 2, 1, b.ink);
      px(bX, bT + 1, bW, 8, b.ink);
      px(bX + 1, bT + 1, bW - 2, 2, b.lit);
      px(bX + 2, bT + 1, 6, 1, b.hi);
      px(bX + 1, bT + 3, bW - 2, 1, b.mid);
      px(bX + 1, bT + 4, bW - 2, 4, b.face);
      px(bX + 1, bT + 8, bW - 2, 1, r.ao);
      const bayW = Math.floor((bW - 2) / 3);
      for (let k = 1; k < 3; k++) {                                   // dividers
        px(bX + 1 + k * bayW, bT + 4, 1, 4, b.ao);
        px(bX + k * bayW, bT + 4, 1, 4, b.mid);
      }

      /* ---- BAY 1: glass ---- */
      const sx = bX + 2, sy = bT + 4, sw = bayW - 3, sh = 4;
      px(sx - 1, sy - 1, sw + 2, sh + 2, '#050b07');
      if (on) {
        const sc = scr(ph);
        px(sx, sy, sw, sh, shade(sc, -0.68));
        px(sx, sy, sw, 1, shade(sc, 0.28));
        for (let j = 0; j < 2; j++) px(sx + 1, sy + 1 + j, 2 + ((j * 3 + Math.floor(kit.now / 520)) % (sw - 4)), 1, shade(sc, 0.12));
        scanl(sx, sy, sw, sh, 0.18); bloom(sx, sy, sw, sh, sc, 0.16);
      } else { px(sx, sy, sw, sh, '#0a120d'); px(sx, sy, 3, 1, '#16231b'); }

      /* ---- BAY 2: bar-graph readout ---- */
      const gx = bX + 2 + bayW;
      px(gx - 1, bT + 3, bayW - 1, 6, '#050b07');
      for (let i = 0; i < bayW - 3; i++) {
        const v = 1 + Math.floor((1 + Math.sin(kit.now / 260 + i * 0.8 + ph)) * (on ? 1.4 : 0.5));
        px(gx + i, bT + 7 - v, 1, v, on ? shade(G, 0.10) : shade(G, -0.62));
      }
      if (on) bloom(gx, bT + 4, bayW - 3, 4, G, 0.16);

      /* ---- BAY 3: switch matrix ---- */
      const mx = bX + 2 + bayW * 2;
      for (let ry = 0; ry < 2; ry++) for (let rx = 0; rx < 5; rx++)
        px(mx + rx * 2, bT + 4 + ry * 2, 1, 1, blink(600 + rx * 130, rx + ry) ? (rx === 4 ? ACC.flow : G) : '#16241c');
      px(mx, bT + 8, bayW - 3, 1, on ? shade(G, -0.20) : shade(G, -0.66));
      if (on) { bloom(mx, bT + 4, bayW - 3, 5, G, 0.14); spill(bX + 1, bT + 9, bW - 2, scr(ph), 0.16, 4); }

      /* ---- CONTROLS on the working surface ---- */
      dial(x + 3, y, r.top, kit.now / 900 + ph);
      dial(x + 7, y, r.top, -kit.now / 640 + ph);
      for (let i = 0; i < 4; i++) { px(x + 12 + i * 2, y, 1, 2, b.ao); px(x + 12 + i * 2, y, 1, 1, blink(600, i) ? ACC.flow : '#33241a'); }
      px(x + 22, y, 6, 2, b.ink); px(x + 22, y, 6, 1, b.lit);
      knurl(x + 3, y + 3, 18, 1, r.top);

    };

    F.rack = (x, y, w, h, f) => {
      /* v32 DATA RACK (2x1) — rebuilt as a real rack-mount SERVER CABINET. Everything before this was a
         low wide box with three LED strips, which is why it never read as storage.
         ⛔ A SERVER RACK IS COUNTABLE BLADES IN A FRAME. The read comes from repetition with a REVEAL
            between each unit — five separate slabs you could pull out one at a time — not from a
            continuous face with lights on it.
         ⛔ EACH BLADE NEEDS ITS OWN LIGHT-TO-DARK, and the stack needs to fall off down its height, or
            five identical rows are a radiator grille.
         ⛔ The LEDs are the smallest thing on the prop, never the subject. Green = up, one amber drive
            light per blade, and they only bloom when the room is actually working. */
      const r = EQUIPMENT, b = INSTRUMENT, on = !!(f && f.work);
      const base = y + h, top = y - 14;

      shadow2(x + 1, base - 1, w - 2);
      deckPlate(x, base - 4, w, 4);
      deckSocket(x + w + 1, base - 3, on);
      cable(x + w - 2, top + 6, x + w + 2, base - 3, 2.4);           // loom sagging off the east flank

      /* ---- CABINET: lit top plane, uprights with a real return, dark interior ---- */
      px(x, top, w, base - top, r.ink);
      px(x + 1, top + 1, w - 2, 2, r.lit);                           // top plane catching the ceiling
      px(x + 2, top + 1, 7, 1, r.hi);                                // one specular run, west
      px(x + 1, top + 3, w - 2, 1, r.mid);
      px(x + w - 6, top + 1, 3, 1, r.face); // brushed interruption in the cabinet crown                           // front edge of the top
      px(x + 1, top + 4, w - 2, base - top - 6, r.ao);               // the cabinet interior, in shade
      px(x + 1, top + 4, 2, base - top - 6, r.face);                 // west rail, lit
      px(x + w - 3, top + 4, 2, base - top - 6, r.dk);               // east rail, shaded
      for (let i = 0; i < 5; i++) {                                  // rail mounting holes
        px(x + 1, top + 6 + i * 3, 1, 1, r.ao); px(x + w - 2, top + 6 + i * 3, 1, 1, r.ao);
      }
      px(x + 2, base - 3, w - 4, 1, r.ao);                           // plinth
      px(x + 2, base - 4, w - 4, 1, r.mid);

      captiveBolt(x + 1, top + 2, r); captiveBolt(x + w - 3, top + 2, r);
      /* ---- FIVE BLADES, each its own slab, falling off down the stack ---- */
      const tones = [r.top, r.top, r.face, r.face, r.dk];
      for (let i = 0; i < 5; i++) {
        const by = top + 5 + i * 3, t = tones[i];
        px(x + 3, by, w - 6, 2, t);                                  // the blade face
        px(x + 3, by, w - 6, 1, shade(t, 0.26));                   // its own top catch
        px(x + 3, by + 2, w - 6, 1, r.ao);                           // the REVEAL between units
        px(x + 4, by + 1, 4, 1, shade(t, -0.34));                  // drive bay slot
        px(x + w - 7, by, 2, 2, shade(t, 0.14));                   // pull handle
        px(x + w - 7, by, 2, 1, shade(t, 0.40));
        // status: green pair = up, one amber = disk activity
        px(x + 9, by + 1, 1, 1, blink(420 + i * 130, i) ? ACC.work : shade(ACC.work, -0.66));
        px(x + 11, by + 1, 1, 1, blink(420 + i * 130, i + 1) ? ACC.work : shade(ACC.work, -0.66));
        px(x + 13, by + 1, 1, 1, blink(210, i * 1.7) ? ACC.flow : shade(ACC.flow, -0.7));
        if (on) bloom(x + 9, by + 1, 5, 1, ACC.work, 0.14);
      }
      if (on) spill(x + 3, base - 4, w - 6, ACC.work, 0.10, 3);      // the stack pools light onto the deck
    };

    F.bench = (x, y, w, h, f) => {
      /* v45 WORK BENCH (4x1) — a long shared bench: TWO unlike stations with genuinely empty deck
         between them, on one continuous top.
         ⛔ 48px OF ANYTHING IS A HORIZON UNLESS YOU BREAK ITS RHYTHM, and the strongest break available
            is EMPTY SPACE. The gap in the middle does more work than any amount of kit would.
         ⛔ THE TWO STATIONS MUST BE UNLIKE — a screen-and-keyboard post at one end, a stacked terminal
            with a bar-graph at the other. Two of the same thing reads as a repeated tile.
         ⛔ FOUR LEGS, and the middle pair carries a stretcher rail, or a bench this long sags visually. */
      const r = EQUIPMENT, b = INSTRUMENT, s = MAT.seat, on = !!f.work, ph = f.x || 0;
      const G = ACC.work;

      shadow2(x + 1, y + h - 1, w - 2);
      deckPlate(x - 1, y + 8, w + 2, h - 8);
      deckSocket(x + w + 1, y + h - 3, on);
      cable(x + w - 2, y + 7, x + w + 2, y + h - 3, 2.2);

      for (const lx of [x + 2, x + 16, x + 29, x + w - 5]) {
        px(lx, y + 8, 3, 4, r.ink);
        px(lx, y + 8, 1, 4, r.face); px(lx + 1, y + 8, 1, 4, r.dk);
        px(lx, y + 8, 1, 1, r.mid);
      }
      px(x + 17, y + 10, 13, 1, r.ink); px(x + 17, y + 10, 13, 1, r.dk);   // stretcher rail
      underAO(x + 6, y + 8, w - 12, 2);

      /* ---- one continuous top ---- */
      chamf(x - 1, y - 3, w + 2, 10, r.ink, 2);
      px(x, y - 2, w, 1, r.lit); px(x, y - 1, w, 3, r.top); machined(x + 2, y - 1, w - 4, 3, r.top);
      px(x, y + 2, w, 2, r.face); px(x, y + 4, w, 1, r.dk);
      px(x + 2, y - 2, 10, 1, r.hi);
      px(x, y - 1, 1, 5, r.mid); px(x + w - 1, y - 1, 1, 5, r.dk);
      px(x, y + 5, w, 2, r.face); px(x, y + 6, w, 1, r.dk);
      chamf(x, y + 6, w, 3, r.ink, 1);
      px(x + 1, y + 7, w - 2, 1, r.dk);
      for (const dx of [x + 4, x + 20, x + 36]) px(dx, y + 7, 6, 1, r.face);
      px(x + 16, y - 2, 1, 7, r.ink); px(x + 17, y - 2, 1, 7, r.mid);      // the top's own seam
      px(x + 31, y - 2, 1, 7, r.ink); px(x + 32, y - 2, 1, 7, r.mid);

      /* ---- STATION A (west): screen on a stand + keyboard ---- */
      equipmentApron(x, y + 5, w, r);
      const mX = x + 2, mW = 12, mT = y - 13;
      px(mX + 5, y - 4, 2, 3, b.face); px(mX + 5, y - 4, 1, 3, b.top);
      chamf(mX + 2, y - 2, 8, 2, b.ink, 1); px(mX + 3, y - 1, 6, 1, b.top);
      chamf(mX - 1, mT - 1, mW + 2, 11, b.ink, 2);
      panelFinish(mX, mT, mW, 9, b);
      px(mX, mT, mW, 1, b.lit); px(mX + 1, mT, 4, 1, b.hi);
      px(mX, mT + 1, 1, 7, b.top); px(mX + mW - 1, mT + 1, 1, 7, b.dk);
      inset(mX + 1, mT + 1, mW - 2, 7, '#070f0b');
      const sx = mX + 2, sy = mT + 2, sw = mW - 4;
      if (on) {
        const sc = scr(ph);
        px(sx, sy, sw, 5, shade(sc, -0.72));
        for (let j = 0; j < 4; j++) codeRow(sx, sy + j, sw, j * 2 + Math.floor(ph), sc, '#eaffe8');
        scanl(sx, sy, sw, 5, 0.20); bloom(sx, sy, sw, 5, sc, 0.16);
        spill(mX + 1, y - 4, mW - 2, sc, 0.18, 5);
      } else { px(sx, sy, sw, 5, '#0a120d'); px(sx, sy, 3, 1, '#16231b'); }
      chamf(x + 2, y + 1, 10, 4, b.ink, 1);
      px(x + 3, y + 2, 8, 2, b.ao);
      for (let i = 0; i < 8; i += 2) { px(x + 3 + i, y + 2, 1, 1, b.lit); px(x + 4 + i, y + 3, 1, 1, b.top); }

      /* ---- THE GAP (x+17 .. x+31): deliberately empty deck. Only a coil of cable on the top. ---- */
      px(x + 21, y + 1, 5, 1, r.dk); px(x + 22, y, 3, 1, r.mid);

      /* ---- STATION B (east): a stacked terminal with a bar-graph, no keyboard ---- */
      const tX = x + 33, tW = 12, tT = y - 11;
      px(tX, tT, tW, 10, b.ink);
      px(tX + 1, tT + 1, tW - 2, 2, b.lit); px(tX + 2, tT + 1, 4, 1, b.hi);
      px(tX + 1, tT + 3, tW - 2, 1, b.mid);
      px(tX + 1, tT + 4, tW - 2, 5, b.face);
      px(tX + 1, tT + 4, 1, 5, b.top); px(tX + tW - 2, tT + 4, 1, 5, b.dk);
      px(tX + 2, tT + 5, tW - 4, 3, '#050b07');
      for (let i = 0; i < tW - 5; i++) {
        const v = 1 + Math.floor((1 + Math.sin(kit.now / 240 + i * 0.9 + ph)) * (on ? 1.0 : 0.4));
        px(tX + 3 + i, tT + 8 - v, 1, v, on ? shade(G, 0.10) : shade(G, -0.62));
      }
      if (on) { bloom(tX + 2, tT + 5, tW - 4, 3, G, 0.18); spill(tX + 1, y - 2, tW - 2, G, 0.14, 4); }
      px(tX + 2, y - 1, 3, 1, blink(700) ? ACC.flow : shade(ACC.flow, -0.66));

    };

    F.desk = (x, y, w, h, f) => {
      if (typeof IndustrialTextures !== 'undefined' && IndustrialTextures.workstation(kit.ctx, x, y, w, h, 's', { ...f, now: kit.now })) return nativeIs(itWorkstationClock());
      /* v43 WORKSTATION — the desk is EXACTLY as it was (v19 body: slab, apron, legs, PC tower,
         monitor, keyboard). The ONLY change is the chair.
         ⛔ CHAIR CHANGES ONLY. The v42 pass rebuilt the whole workstation off the reference and Andrew
            pulled it back: the desk was already right, and reworking things that are already approved
            is how a session burns an hour for nothing. */
      const r = EQUIPMENT, b = INSTRUMENT, s = MAT.seat, on = !!f.work, ph = f.x || 0;

      shadow2(x + 1, y + h - 1, w - 2);
      deckPlate(x - 1, y + 8, w + 2, h - 8);
      deckSocket(x + w + 1, y + h - 3, on);
      cable(x + w - 2, y + 7, x + w + 2, y + h - 3, 2.2);

      /* ---- legs, with real deck visible between them ---- */
      for (const lx of [x + 2, x + w - 5]) {
        px(lx, y + 8, 3, 4, r.ink);
        px(lx, y + 8, 1, 4, r.face); px(lx + 1, y + 8, 1, 4, r.dk);
        px(lx, y + 8, 1, 1, r.mid);
      }
      underAO(x + 6, y + 8, w - 12, 2);

      /* ---- the slab ---- */
      chamf(x - 1, y - 3, w + 2, 10, r.ink, 2);
      px(x, y - 2, w, 1, r.lit);                                    // the row the ceiling strip reaches
      px(x, y - 1, w, 3, r.top); machined(x + 2, y - 1, w - 4, 3, r.top);                                    // working surface
      px(x, y + 2, w, 2, r.face);                                   // falling away toward the user
      px(x, y + 4, w, 1, r.dk);                                     // front lip
      px(x + 2, y - 2, 8, 1, r.hi);                                 // west-biased key catch
      px(x, y - 1, 1, 5, r.mid); px(x + w - 1, y - 1, 1, 5, r.dk);
      rimEdge(x + w - 1, y - 1, 1, 5, 0.16);
      px(x, y + 5, w, 2, r.face);                                   // the top's own thickness
      px(x, y + 6, w, 1, r.dk);

      /* ---- apron ---- */
      chamf(x, y + 6, w, 3, r.ink, 1);
      px(x + 1, y + 7, w - 2, 1, r.dk);
      for (const dx of [x + 3, x + 16]) px(dx, y + 7, 5, 1, r.face);

      equipmentApron(x, y + 5, w, r);

      /* ---- SMALL PC: closed tower at the west end ---- */
      const pX = x + 1, pY = y - 9;
      chamf(pX - 1, pY - 1, 8, 10, b.ink, 1);
      px(pX, pY, 6, 8, b.face);
      px(pX, pY, 6, 1, b.lit);
      px(pX, pY + 1, 1, 7, b.top); px(pX + 5, pY + 1, 1, 7, b.dk);
      px(pX + 1, pY + 2, 4, 1, b.ao); px(pX + 1, pY + 1, 4, 1, b.mid);   // optical slot + lit sill
      for (let i = 0; i < 3; i++) px(pX + 1, pY + 4 + i * 2, 4, 1, b.ao);
      px(pX + 4, pY + 3, 1, 1, on ? ACC.work : shade(ACC.work, -0.66));
      if (on) {
        bloom(pX + 4, pY + 3, 1, 1, ACC.work, 0.26);
        px(pX + 1, pY + 8, 1, 1, blink(280, ph) ? ACC.flow : shade(ACC.flow, -0.6));
      }

      /* ---- PC SCREEN on a stand ---- */
      const mX = x + 10, mW = 12, mT = y - 13, sx = mX + 2, sy = mT + 2, sw = mW - 4;
      px(mX + 5, y - 4, 2, 3, b.face); px(mX + 5, y - 4, 1, 3, b.top);   // neck
      // Forked monitor mount: two visible supports and a small hinge under the bezel.
      px(mX + 3, y - 4, 1, 3, b.mid); px(mX + 8, y - 4, 1, 3, b.dk);
      px(mX + 3, y - 4, 6, 1, b.top);
      chamf(mX + 2, y - 2, 8, 2, b.ink, 1); px(mX + 3, y - 1, 6, 1, b.top);
      chamf(mX - 1, mT - 1, mW + 2, 12, b.ink, 2);
      panelFinish(mX, mT, mW, 10, b);
      px(mX, mT, mW, 1, b.lit); px(mX + 1, mT, 5, 1, b.hi);
      px(mX, mT + 1, 1, 8, b.top); px(mX + mW - 1, mT + 1, 1, 8, b.dk);
      rimEdge(mX + mW - 1, mT + 2, 1, 6, 0.18);
      px(mX + 4, mT + 9, 4, 1, b.top);                              // brand strip on the chin
      inset(mX + 1, mT + 1, mW - 2, 8, '#070f0b');
      if (on) {
        const sc = scr(ph);
        px(sx, sy, sw, 6, shade(sc, -0.74));
        for (let j = 0; j < 5; j++) codeRow(sx, sy + j, sw, j * 2 + Math.floor(ph), sc, '#eaffe8');
        px(sx + (Math.floor(kit.now / 300) % (sw - 2)), sy + 5, 1, 1, blink(400, ph) ? '#eaffe8' : shade(sc, -0.6));
        scanl(sx, sy, sw, 6, 0.20);
        bloom(sx, sy, sw, 6, sc, 0.17);
        spill(mX + 1, y - 4, mW - 2, sc, 0.20, 5);
      } else {
        px(sx, sy, sw, 6, '#0a120d');
        px(sx, sy, 4, 1, '#16231b'); px(sx + 1, sy + 1, 2, 1, '#111c15');
        px(sx + sw - 1, sy + 5, 1, 1, blink(1600, ph) ? '#ff9d2e' : '#33241a');
      }

      /* ---- KEYBOARD ---- */
      const kX = x + 10;
      chamf(kX - 1, y + 1, 10, 4, b.ink, 1);
      px(kX, y + 2, 8, 2, b.ao);
      for (let i = 0; i < 8; i += 2) { px(kX + i, y + 2, 1, 1, b.lit); px(kX + i + 1, y + 3, 1, 1, b.top); }

      /* ---- THE CHAIR — the only thing that changed. Built to the reference: a cut-top headrest, a
         teal back, armrests carrying PALE STEEL CAPS over the upholstery, and an OCTAGONAL PEDESTAL
         instead of a star base.
         ⛔ THE STEEL-OVER-TEAL CONTRAST IS WHAT MAKES IT READ AS UPHOLSTERY ON A FRAME. All-teal arms
            read as one moulded lump; a pale cap on each says "padding sitting in a metal cradle".
         ⛔ AN OCTAGONAL FOOT BEATS A STAR BASE AT THIS SIZE — a splayed star is three thin legs that
            dissolve, a stepped octagon is a solid shape the eye can hold. ---- */
    };

    F.desk2 = (x, y, w, h, f) => {
      if (typeof IndustrialTextures !== 'undefined' && IndustrialTextures.workstation(kit.ctx, x, y, w, h, 's', { ...f, now: kit.now })) return nativeIs(itWorkstationClock());
      /* v45 DUAL WORKSTATION (2x1) — the desk's slab and chair, but TWO screens on a shared crossbar
         and no tower. Six props grant COMPUTE and they must differ by what is ON the desk, since the
         slab underneath is the same piece of furniture in every one of them.
         ⛔ TWO SCREENS MUST NOT BE ONE WIDE SCREEN. A visible gap plus separate bezels and a crossbar
            spanning them is the read; butt them together and it is a single panel with a seam. */
      const r = EQUIPMENT, b = INSTRUMENT, s = MAT.seat, on = !!f.work, ph = f.x || 0;

      shadow2(x + 1, y + h - 1, w - 2);
      deckPlate(x - 1, y + 8, w + 2, h - 8);
      deckSocket(x + w + 1, y + h - 3, on);
      cable(x + w - 2, y + 7, x + w + 2, y + h - 3, 2.2);

      for (const lx of [x + 2, x + w - 5]) {
        px(lx, y + 8, 3, 4, r.ink);
        px(lx, y + 8, 1, 4, r.face); px(lx + 1, y + 8, 1, 4, r.dk);
        px(lx, y + 8, 1, 1, r.mid);
      }
      underAO(x + 6, y + 8, w - 12, 2);

      chamf(x - 1, y - 3, w + 2, 10, r.ink, 2);
      px(x, y - 2, w, 1, r.lit); px(x, y - 1, w, 3, r.top); machined(x + 2, y - 1, w - 4, 3, r.top);
      px(x, y + 2, w, 2, r.face); px(x, y + 4, w, 1, r.dk);
      px(x + 2, y - 2, 8, 1, r.hi);
      px(x, y - 1, 1, 5, r.mid); px(x + w - 1, y - 1, 1, 5, r.dk);
      px(x, y + 5, w, 2, r.face); px(x, y + 6, w, 1, r.dk);
      chamf(x, y + 6, w, 3, r.ink, 1);
      px(x + 1, y + 7, w - 2, 1, r.dk);
      for (const dx of [x + 3, x + 16]) px(dx, y + 7, 5, 1, r.face);

      /* ---- CROSSBAR + TWO SCREENS, with real deck between them ---- */
      px(x + 4, y - 4, w - 8, 2, b.ink);                              // the bar they hang from
      px(x + 5, y - 3, w - 10, 1, b.mid);
      px(x + 10, y - 3, 3, 3, b.ink); px(x + 11, y - 3, 1, 3, b.top);  // centre post to the slab
      for (let k = 0; k < 2; k++) {
        const mX = x + 1 + k * 12, mW = 10, mT = y - 14;
        px(mX + 4, y - 6, 2, 2, b.face);                              // each screen's own neck
        chamf(mX - 1, mT - 1, mW + 2, 11, b.ink, 2);
        panelFinish(mX, mT, mW, 9, b);
        px(mX, mT, mW, 1, b.lit); px(mX + 1, mT, 3, 1, b.hi);
        px(mX, mT + 1, 1, 7, b.top); px(mX + mW - 1, mT + 1, 1, 7, b.dk);
        inset(mX + 1, mT + 1, mW - 2, 7, '#070f0b');
        const sx = mX + 2, sy = mT + 2, sw = mW - 4;
        if (on) {
          const sc = scr(ph + k * 3);
          px(sx, sy, sw, 5, shade(sc, -0.72));
          for (let j = 0; j < 4; j++) codeRow(sx, sy + j, sw, j * 2 + Math.floor(ph) + k * 5, sc, '#eaffe8');
          scanl(sx, sy, sw, 5, 0.20);
          bloom(sx, sy, sw, 5, sc, 0.16);
        } else {
          px(sx, sy, sw, 5, '#0a120d');
          px(sx, sy, 3, 1, '#16231b');
        }
      }
      if (on) spill(x + 2, y - 4, w - 4, scr(ph), 0.18, 5);

      /* ---- KEYBOARD, centred under the gap ---- */
      const kX = x + 7;
      chamf(kX - 1, y + 1, 11, 4, b.ink, 1);
      px(kX, y + 2, 9, 2, b.ao);
      for (let i = 0; i < 9; i += 2) { px(kX + i, y + 2, 1, 1, b.lit); px(kX + i + 1, y + 3, 1, 1, b.top); }

    };

    F.pixelrig = (x, y, w, h, f) => {
      /* v45 PIXEL RIG (2x1) — the art station. Same slab and chair as the desk; what makes it a
         different prop is the KIT ON IT: one wide screen pushed back, a big TILTED DRAWING TABLET
         taking the whole front of the desk, and a stylus in a cradle.
         ⛔ THE TABLET IS THE TELL AND IT MUST BE TILTED. A flat rectangle on a desk is a mousemat; a
            wedge stepping in one pixel per row is a drawing surface angled toward the user.
         ⛔ ITS ACCENT IS MAGENTA (ACC.lounge), not the workstation green — the one prop in COMPUTE that
            makes pictures should not glow the same colour as the ones that make text. */
      const r = EQUIPMENT, b = INSTRUMENT, s = MAT.seat, on = !!f.work, ph = f.x || 0;
      const P = ACC.lounge;

      shadow2(x + 1, y + h - 1, w - 2);
      deckPlate(x - 1, y + 8, w + 2, h - 8);
      deckSocket(x + w + 1, y + h - 3, on);
      cable(x + w - 2, y + 7, x + w + 2, y + h - 3, 2.2);

      for (const lx of [x + 2, x + w - 5]) {
        px(lx, y + 8, 3, 4, r.ink);
        px(lx, y + 8, 1, 4, r.face); px(lx + 1, y + 8, 1, 4, r.dk);
        px(lx, y + 8, 1, 1, r.mid);
      }
      underAO(x + 6, y + 8, w - 12, 2);

      chamf(x - 1, y - 3, w + 2, 10, r.ink, 2);
      px(x, y - 2, w, 1, r.lit); px(x, y - 1, w, 3, r.top); machined(x + 2, y - 1, w - 4, 3, r.top);
      px(x, y + 2, w, 2, r.face); px(x, y + 4, w, 1, r.dk);
      px(x + 2, y - 2, 8, 1, r.hi);
      px(x, y - 1, 1, 5, r.mid); px(x + w - 1, y - 1, 1, 5, r.dk);
      px(x, y + 5, w, 2, r.face); px(x, y + 6, w, 1, r.dk);
      chamf(x, y + 6, w, 3, r.ink, 1);
      px(x + 1, y + 7, w - 2, 1, r.dk);
      for (const dx of [x + 3, x + 16]) px(dx, y + 7, 5, 1, r.face);

      /* ---- WIDE SCREEN pushed to the back of the desk ---- */
      equipmentApron(x, y + 5, w, r);
      const mX = x + 5, mW = 15, mT = y - 13;
      px(mX + 6, y - 4, 3, 3, b.face); px(mX + 6, y - 4, 1, 3, b.top);
      chamf(mX + 3, y - 2, 9, 2, b.ink, 1); px(mX + 4, y - 1, 7, 1, b.top);
      chamf(mX - 1, mT - 1, mW + 2, 11, b.ink, 2);
      panelFinish(mX, mT, mW, 9, b);
      px(mX, mT, mW, 1, b.lit); px(mX + 1, mT, 5, 1, b.hi);
      px(mX, mT + 1, 1, 7, b.top); px(mX + mW - 1, mT + 1, 1, 7, b.dk);
      inset(mX + 1, mT + 1, mW - 2, 7, '#0d0710');
      const sx = mX + 2, sy = mT + 2, sw = mW - 4;
      if (on) {
        px(sx, sy, sw, 5, shade(P, -0.74));
        px(sx, sy, sw, 1, shade(P, 0.14));                          // canvas title bar
        for (let j = 0; j < 3; j++) {                                 // colour swatch row + strokes
          const rw = 3 + ((j * 4 + Math.floor(kit.now / 700)) % (sw - 6));
          px(sx + 1, sy + 2 + j, rw, 1, shade(P, 0.10 - j * 0.14));
        }
        for (let k = 0; k < 4; k++) px(sx + sw - 5 + k, sy + 1, 1, 1, [P, '#ffd34a', '#4ad9ff', '#41ff8a'][k]);
        scanl(sx, sy, sw, 5, 0.18);
        bloom(sx, sy, sw, 5, P, 0.18);
        spill(mX + 1, y - 4, mW - 2, P, 0.18, 5);
      } else {
        px(sx, sy, sw, 5, '#120a14');
        px(sx, sy, 4, 1, '#241528');
      }

      /* ---- THE DRAWING TABLET: a wedge across the front of the slab ---- */
      for (let i = 0; i < 4; i++) {
        const ty = y + 1 + i, inset2 = 3 - i;
        px(x + 2 + inset2, ty, w - 4 - inset2 * 2, 1, b.ink);
        px(x + 3 + inset2, ty, w - 6 - inset2 * 2, 1, i === 0 ? b.lit : i < 2 ? b.top : b.face);
      }
      px(x + 5, y + 2, w - 10, 2, '#0d0710');                         // the active surface
      if (on) {
        for (let k = 0; k < 3; k++) {
          const t = ((kit.now / 900) + k / 3) % 1;
          px(x + 6 + Math.floor(t * (w - 13)), y + 2 + (k % 2), 1, 1, shade(P, 0.30));
        }
        bloom(x + 5, y + 2, w - 10, 2, P, 0.14);
      }
      px(x + 4, y + 4, 2, 1, on ? P : shade(P, -0.66));             // tablet status lamp
      px(x + w - 6, y + 1, 4, 1, b.ink);                              // stylus in its cradle
      px(x + w - 5, y + 1, 2, 1, r.lit);

    };

    F.console = (x, y, w, h, f) => {
      /* v45 OPS CONSOLE (2x1) — the instrument station. The thing that separates it from the desk is
         that its readout is BUILT IN, not stood on top: a raised instrument bank across the back of
         the slab, a recessed CRT sunk into that bank, and physical dials and toggles on the working
         surface. A desk is furniture you put a monitor ON; a console IS the instrument.
         ⛔ THE BANK NEEDS ITS OWN DARKER MATERIAL. Bank and slab on one ramp is a single pale box —
            the instrument case runs on MAT.slate so it reads as a separate casting bolted down.
         ⛔ PHYSICAL CONTROLS ARE WHAT SAY "CONSOLE": two dials, a toggle bank, a knurled grip. They
            cost four rows and they do more than any amount of screen. */
      const r = EQUIPMENT, b = INSTRUMENT, s = MAT.seat, on = !!f.work, ph = f.x || 0;
      const G = ACC.work;

      shadow2(x + 1, y + h - 1, w - 2);
      deckPlate(x - 1, y + 8, w + 2, h - 8);
      deckSocket(x - 3, y + h - 3, on);
      cable(x + 1, y + 7, x - 3, y + h - 3, 2);

      for (const lx of [x + 2, x + w - 5]) {
        px(lx, y + 8, 3, 4, r.ink);
        px(lx, y + 8, 1, 4, r.face); px(lx + 1, y + 8, 1, 4, r.dk);
        px(lx, y + 8, 1, 1, r.mid);
      }
      underAO(x + 6, y + 8, w - 12, 2);

      /* ---- SLAB ---- */
      chamf(x - 1, y - 3, w + 2, 10, r.ink, 2);
      px(x, y - 2, w, 1, r.lit); px(x, y - 1, w, 3, r.top); machined(x + 2, y - 1, w - 4, 3, r.top);
      px(x, y + 2, w, 2, r.face); px(x, y + 4, w, 1, r.dk);
      px(x, y - 1, 1, 5, r.mid); px(x + w - 1, y - 1, 1, 5, r.dk);
      px(x, y + 5, w, 2, r.face); px(x, y + 6, w, 1, r.dk);
      chamf(x, y + 6, w, 3, r.ink, 1);
      px(x + 1, y + 7, w - 2, 1, r.dk);
      for (let i = 0; i < 5; i++) { px(x + 3 + i * 4, y + 7, 2, 1, r.ao); px(x + 3 + i * 4, y + 6, 2, 1, r.mid); }

      /* ---- THE INSTRUMENT BANK: its own casting, raised across the back ---- */
      equipmentApron(x, y + 5, w, r);
      // Raised end housings protect the inset controls and break up the flat desk profile.
      chamf(x, y - 1, 3, 6, r.ink, 1); px(x + 1, y, 1, 3, r.lit);
      chamf(x + w - 3, y - 1, 3, 6, r.ink, 1); px(x + w - 2, y, 1, 3, r.mid);
      const bX = x + 1, bW = w - 2, bT = y - 11;
      px(bX + 1, bT, bW - 2, 1, b.ink);
      px(bX, bT + 1, bW, 8, b.ink);
      px(bX + 1, bT + 1, bW - 2, 2, b.lit);                          // the bank's lit crown
      px(bX + 2, bT + 1, 5, 1, b.hi);
      px(bX + 1, bT + 3, bW - 2, 1, b.mid);
      px(bX + 1, bT + 4, bW - 2, 4, b.face);
      px(bX + 1, bT + 4, 1, 4, b.top); px(bX + bW - 2, bT + 4, 1, 4, b.dk);
      px(bX + 1, bT + 8, bW - 2, 1, r.ao);                           // the bank's shadow on the slab

      /* ---- recessed CRT sunk into the bank ---- */
      const sx = bX + 2, sy = bT + 4, sw = 12, sh = 4;
      px(sx - 1, sy - 1, sw + 2, sh + 2, '#050b07');
      if (on) {
        const sc = scr(ph);
        px(sx, sy, sw, sh, shade(sc, -0.68));
        px(sx, sy, sw, 1, shade(sc, 0.28));
        for (let j = 0; j < 2; j++) {
          const rw = 3 + ((j * 4 + Math.floor(kit.now / 520)) % (sw - 5));
          px(sx + 1, sy + 1 + j, rw, 1, shade(sc, 0.12));
        }
        for (let i = 0; i < sw - 2; i++)                              // a live trace along the bottom
          px(sx + 1 + i, sy + sh - 1 - Math.round(Math.max(0, Math.sin(kit.now / 190 + i * 0.8))), 1, 1, ACC.data);
        scanl(sx, sy, sw, sh, 0.18);
        bloom(sx, sy, sw, sh, sc, 0.16);
        spill(bX + 1, bT + 9, bW - 2, sc, 0.16, 4);
      } else {
        px(sx, sy, sw, sh, '#0a120d');
        px(sx, sy, 4, 1, '#16231b');
        px(sx + sw - 1, sy + sh - 1, 1, 1, blink(1600, ph) ? '#ff9d2e' : '#33241a');
      }
      /* ---- the bank's own readout strip, east of the glass ---- */
      for (let i = 0; i < 8; i++) {
        const v = 1 + Math.floor((1 + Math.sin(kit.now / 260 + i * 0.9 + ph)) * (on ? 1.0 : 0.4));
        px(bX + 15 + i, bT + 7 - v, 1, v, on ? shade(G, 0.10) : shade(G, -0.62));
      }
      if (on) bloom(bX + 15, bT + 5, 8, 3, G, 0.16);

      /* ---- PHYSICAL CONTROLS on the working surface ---- */
      dial(x + 3, y, r.top, kit.now / 900 + ph);
      dial(x + 7, y, r.top, -kit.now / 640 + ph);
      for (let i = 0; i < 3; i++) {                                  // toggle bank, amber collars
        px(x + 12 + i * 2, y, 1, 2, b.ao);
        px(x + 12 + i * 2, y, 1, 1, blink(600, i) ? ACC.flow : '#33241a');
      }
      px(x + 18, y, 4, 2, b.ink); px(x + 18, y, 4, 1, b.lit);        // a small keypad block
      knurl(x + 3, y + 3, 12, 1, r.top);                             // machined grip along the front

    };

    F.beltH = (x, y, w, h) => {
      // CONVEYOR — a FLOOR-FLAT belt segment carrying work boxes between stations (walk-level deck
      // hardware, integral to the floor — no separate plate). Moving tread + hazard ends + a drive-motor
      // indicator. Bolder restyle in the RAMP/ACC language, matched to conveyor.js's live-belt look.
      const r = RAMP.steel;
      const top = y + 2, bh = h - 4;                            // belt bed sits between two rails
      // bed: dark recessed channel
      rr(x - 1, top - 1, w + 2, bh + 2, LINE);
      px(x, top, w, bh, shade(r.face, -0.3));
      px(x, top, w, 1, r.ao);
      // moving tread: diagonal cleats scrolling east (matches conveyor.js direction)
      const off = Math.floor(kit.now / 110) % 6;
      for (let i = -1; i < w / 6 + 1; i++) {
        const cx = x + 1 + i * 6 + off;
        px(cx, top + 1, 1, bh - 2, r.lit);                     // cleat lit face
        px(cx + 1, top + 1, 1, bh - 2, r.dk);                  // cleat shadow
      }
      px(x, top + 1, w, 1, shade(r.top, -0.10));             // subtle bed sheen over the tread
      // side RAILS (raised guide walls, lit top / dark inner)
      px(x - 1, y + 1, w + 2, 2, LINE); px(x - 1, y + h - 3, w + 2, 2, LINE);
      px(x, y + 1, w, 1, r.sheen); px(x, y + 2, w, 1, r.lit);  // north rail
      px(x, y + h - 3, w, 1, r.top); px(x, y + h - 2, w, 1, r.dk); // south rail (faces us)
      for (let i = 0; i < w / 12; i++) {                       // rail bolts + roller shadows
        px(x + 2 + i * 12, y + 1, 1, 1, r.sheen);
        px(x + 8 + i * 12, y + h - 1, 2, 1, '#141a16');
      }
      // hazard ends (yellow/black chevron caps)
      px(x, y, 2, h > 6 ? 3 : 2, '#caa84a'); px(x + 1, y, 1, h > 6 ? 3 : 2, '#2a2418');
      px(x + w - 2, y, 2, h > 6 ? 3 : 2, '#caa84a'); px(x + w - 2, y, 1, h > 6 ? 3 : 2, '#2a2418');
      // drive-motor housing at the left end with a spinning green run indicator
      px(x + 1, y + h - 2, 6, 3, '#232d33'); px(x + 1, y + h - 2, 6, 1, r.lit);
      px(x + 1, y + h - 2, 1, 3, r.dk);
      px(x + 2 + (Math.floor(kit.now / 150) % 3), y + h + 1, 1, 1, ACC.work); // drive pulse
      glow(x + 2, y + h, 4, 1, ACC.work, 0.25);
      wear(x + 1, top + 1, w - 2, bh - 2, 5, shade(r.face, -0.4));
    };

    F.intake = (x, y, w, h, f) => {
      /* v71 INBOX (2x2) — upgrade pass. The anatomy is unchanged and deliberately so: a flared HOPPER over
         a machine shoulder over a south face with the output slot marching EAST onto the belt. What changed:
         ⛔ MATERIAL. It was RAMP.steel, whose brightest stop is luma 110 — the reason every functional prop
            read flat beside the crew sprites, which reach 249. MAT.steel spans the full range, so the
            casing now has a genuine lit crown and a genuine shadow side.
         ⛔ THE MOUTH IS A LIP, NOT AN OUTLINE. A 2px rolled rim with its own highlight run is what makes
            the funnel read as an opening you could drop something into.
         ⛔ CHEVRONS POINT IN. Hazard marks on the shoulder aim at the throat — the inbox is the one prop in
            the catalog whose whole job is a direction, and it should say so without a word of UI.
         ⛔ EDGES TINTED. Same law as the rest of the pass: a pure-black ring reads as a sticker. */
      const EDGE = '#141b21';
      const r = MAT.steel, act = !!(f && f.work), ph = (f && f.x) || 0, cyc = (kit.now / 900) % 1;

      shadow2(x + 1, y + h - 1, w - 2);
      deckPlate(x - 1, y + h - 6, w + 2, 6);
      deckSocket(x + w + 1, y + h - 3, act);
      px(x + w, y + h - 3, 1, 1, '#0e1418');
      cable(x + w - 4, y + h - 9, x + w + 2, y + h - 3, 2);
      for (const lx of [x + 2, x + w - 5]) {
        px(lx, y + h - 5, 3, 3, EDGE); px(lx, y + h - 5, 1, 3, r.lit); px(lx + 1, y + h - 5, 1, 3, r.dk);
        rimEdge(lx + 2, y + h - 5, 1, 2, 0.16);
      }
      underAO(x + 5, y + h - 5, w - 10, 2);

      /* ---- SOUTH FACE + the OUTPUT SLOT: a box leaves here, so its bars march EAST ---- */
      chamf(x - 1, y + h - 12, w + 2, 8, EDGE, 2);
      chamf(x, y + h - 11, w, 6, r.face, 2);
      px(x + 1, y + h - 11, w - 2, 1, r.lit); keyEdge(x + 2, y + h - 11, w - 5, 1, 0.18);
      px(x + 1, y + h - 10, w - 2, 1, r.mid);
      px(x, y + h - 9, 1, 3, r.lit); px(x + w - 1, y + h - 9, 1, 3, r.dk);
      rimEdge(x + w - 1, y + h - 9, 1, 3, 0.20);
      px(x + 1, y + h - 6, w - 2, 1, r.ao);
      inset(x + 4, y + h - 10, w - 8, 4, '#231d12');
      for (let i = 0; i < w - 10; i++)
        if ((i + Math.floor(kit.now / 160)) % 4 === 0) px(x + 5 + i, y + h - 9, 1, 2, act ? '#ffe27a' : shade(ACC.flow, -0.5));
      if (act) bloom(x + 5, y + h - 9, w - 10, 2, ACC.flow, 0.18);

      /* ---- MACHINE SHOULDER: the top surface the hopper is bolted through ---- */
      chamf(x - 1, y + h - 20, w + 2, 10, EDGE, 2);
      chamf(x, y + h - 19, w, 8, r.top, 2);
      px(x + 2, y + h - 19, w - 4, 1, r.sheen); keyEdge(x + 2, y + h - 19, 8, 1, 0.28);
      px(x + 2, y + h - 18, w - 4, 1, r.hi);
      px(x, y + h - 17, 1, 5, r.lit); px(x + w - 1, y + h - 17, 1, 5, r.dk);
      rimEdge(x + w - 1, y + h - 17, 1, 5, 0.20);
      px(x + 2, y + h - 12, w - 4, 1, r.ao);
      wear(x + 2, y + h - 17, w - 4, 5, 4, shade(r.top, -0.10));
      for (let i = 0; i < 3; i++) {                                  // hazard chevrons aiming AT the throat
        const cx0 = x + 2 + i * 2;
        px(cx0, y + h - 15, 1, 1, '#caa84a'); px(cx0 + 1, y + h - 14, 1, 1, '#caa84a');
        px(x + w - 3 - i * 2, y + h - 15, 1, 1, '#caa84a'); px(x + w - 4 - i * 2, y + h - 14, 1, 1, '#caa84a');
      }
      for (const gx of [x + 3, x + w - 6]) {                         // neck gussets, with a lit fillet
        px(gx, y + 3, 3, 3, r.dk); px(gx, y + 3, 3, 1, r.mid); px(gx, y + 3, 1, 3, r.face);
      }

      /* ---- FLARED HOPPER: wide rolled rim, straight neck, material falling down the throat ---- */
      for (let j = 0; j < 9; j++) {
        const iw = j < 6 ? 22 - j * 2 : 12, ix = x + 1 + Math.min(j, 5), yy = y - 4 + j;
        px(ix - 1, yy, iw + 2, 1, EDGE);
        px(ix, yy, iw, 1, j === 0 ? r.sheen : j === 1 ? r.hi : r.top);
        px(ix, yy, 1, 1, r.lit); px(ix + iw - 1, yy, 1, 1, r.dk);
        if (j < 2) keyEdge(ix, yy, 8, 1, 0.30); else rimEdge(ix + iw - 1, yy, 1, 1, 0.18);
        const tw = iw - 6, tx0 = ix + 3;
        if (tw > 0) {
          px(tx0 - 1, yy, 1, 1, r.mid);                              // the rim rolling into the throat
          px(tx0, yy, tw, 1, '#150f0a');
          if (((j + Math.floor(kit.now / 200)) % 3) === 0)
            px(tx0, yy, tw, 1, act ? '#ffe27a' : shade(ACC.flow, -0.30));
        }
      }
      if (act || cyc > 0.86) bloom(x + 4, y - 4, 16, 9, ACC.flow, act ? 0.20 + 0.06 * Math.sin(kit.now / 300) : 0.10);
      else glow(x + 4, y - 4, 16, 9, ACC.flow, 0.05);                // never a dead black hole when idle

      /* ---- cyan SIGNAL MAST: the station is LISTENING ---- */
      const ax = x + w - 3, ping = blink(640, ph);
      px(ax, y + 2, 1, 10, r.dk); px(ax - 1, y + 2, 3, 1, r.lit); px(ax, y + 7, 1, 1, r.sheen);
      px(ax, y + 1, 1, 1, ping ? '#7df0ff' : shade(ACC.data, -0.55));
      if (ping) bloom(ax, y + 1, 1, 1, ACC.data, 0.34);
    };

    F.outbox = (x, y, w, h, f) => {
      /* v71 OUTBOX (2x2) — upgrade pass. Anatomy unchanged: an EJECTOR RAMP climbing north-east to a launch
         head, green/cyan against the inbox's amber, with the uncollected-crate stack on the out-tray.
         ⛔ MATERIAL, as with the inbox: MAT.steel instead of RAMP.steel, so the casing spans a real value
            range instead of topping out at luma 110.
         ⛔ THE RAMP NEEDS SIDE RAILS. A bare diagonal band of face colour reads as a painted stripe; two
            rails — lit on the north edge, shadowed on the south — make it a structure work rides up.
         ⛔ f.crates IS THE LEDGER, NEVER INVENTED. The stack is real uncollected while-away runs from the
            ReturnStore; the '+N' overflow is the honest remainder. Untouched on purpose. */
      const EDGE = '#141b21';
      const r = MAT.steel, act = !!(f && f.work), ph = (f && f.x) || 0, cyc = (kit.now / 900) % 1;

      shadow2(x + 1, y + h - 1, w - 2);
      deckPlate(x - 1, y + h - 6, w + 2, 6);
      deckSocket(x + w + 1, y + h - 3, act);
      px(x + w, y + h - 3, 1, 1, '#0e1418');
      cable(x + 4, y + h - 9, x + 1, y + h - 3, 2);
      for (const lx of [x + 2, x + w - 5]) {
        px(lx, y + h - 5, 3, 3, EDGE); px(lx, y + h - 5, 1, 3, r.lit); px(lx + 1, y + h - 5, 1, 3, r.dk);
        rimEdge(lx + 2, y + h - 5, 1, 2, 0.16);
      }
      underAO(x + 5, y + h - 5, w - 10, 2);

      /* ---- SOUTH FACE + the chute a finished box is fed into ---- */
      chamf(x - 1, y + h - 12, w + 2, 8, EDGE, 2);
      chamf(x, y + h - 11, w, 6, r.face, 2);
      px(x + 1, y + h - 11, w - 2, 1, r.lit); keyEdge(x + 2, y + h - 11, w - 5, 1, 0.18);
      px(x + 1, y + h - 10, w - 2, 1, r.mid);
      px(x, y + h - 9, 1, 3, r.lit); px(x + w - 1, y + h - 9, 1, 3, r.dk);
      rimEdge(x + w - 1, y + h - 9, 1, 3, 0.20);
      px(x + 1, y + h - 6, w - 2, 1, r.ao);
      inset(x + 4, y + h - 10, w - 8, 4, '#08130f');
      for (let i = 0; i < w - 10; i++)
        if ((i + Math.floor(kit.now / 150)) % 4 === 0) px(x + 5 + i, y + h - 9, 1, 2, act ? '#7df0c8' : shade(ACC.work, -0.5));
      if (act) bloom(x + 5, y + h - 9, w - 10, 2, '#5ad1b3', 0.18);

      /* ---- MACHINE SHOULDER ---- */
      chamf(x - 1, y + h - 20, w + 2, 10, EDGE, 2);
      chamf(x, y + h - 19, w, 8, r.top, 2);
      px(x + 2, y + h - 19, w - 4, 1, r.sheen); keyEdge(x + 2, y + h - 19, 8, 1, 0.28);
      px(x + 2, y + h - 18, w - 4, 1, r.hi);
      px(x, y + h - 17, 1, 5, r.lit); px(x + w - 1, y + h - 17, 1, 5, r.dk);
      rimEdge(x + w - 1, y + h - 17, 1, 5, 0.20);
      px(x + 2, y + h - 12, w - 4, 1, r.ao);
      wear(x + 2, y + h - 17, w - 4, 4, 3, shade(r.top, -0.10));

      /* ---- OUT-TRAY sunk into the west of the shoulder, with a lit sill ---- */
      chamf(x + 1, y + h - 18, 10, 6, EDGE, 1);
      px(x + 2, y + h - 17, 8, 4, '#141c1a'); px(x + 2, y + h - 17, 8, 1, '#090f0d');
      px(x + 2, y + h - 13, 8, 1, r.mid);                            // the sill the stack sits behind

      /* ---- EJECTOR RAMP climbing north-east, now with real side rails ---- */
      const st = Math.floor(kit.now / 130);
      for (let k = 0; k < 12; k++) {
        const rx = x + 9 + k, ry = y + 11 - k;
        px(rx - 1, ry, 1, 1, EDGE); px(rx + 7, ry, 1, 1, EDGE);
        px(rx, ry, 7, 1, k % 2 ? shade(r.face, -0.06) : r.face);
        px(rx, ry, 1, 1, r.hi);                                      // north rail, catching the key
        px(rx + 1, ry, 1, 1, r.mid);
        px(rx + 6, ry, 1, 1, r.ao);                                  // south rail, in its own shade
        px(rx + 5, ry, 1, 1, r.dk);
        if ((((k - st) % 4) + 4) % 4 === 0) {                         // dispatch bars climbing the ramp
          px(rx + 2, ry, 3, 1, act ? '#7df0c8' : shade(ACC.work, -0.45));
          if (act) bloom(rx + 2, ry, 3, 1, '#5ad1b3', 0.16);
        }
      }

      /* ---- LAUNCH HEAD at the ramp's crest ---- */
      chamf(x + 15, y - 5, 9, 8, EDGE, 2);
      chamf(x + 16, y - 4, 7, 6, r.face, 2);
      px(x + 17, y - 4, 5, 1, r.sheen); keyEdge(x + 17, y - 4, 3, 1, 0.28);
      px(x + 16, y - 2, 1, 3, r.lit); px(x + 22, y - 2, 1, 3, r.dk); rimEdge(x + 22, y - 2, 1, 3, 0.20);
      inset(x + 17, y - 3, 5, 4, '#06100e');
      px(x + 18, y - 2, 3, 2, act ? '#7df0c8' : (cyc > 0.86 ? shade(ACC.work, -0.2) : '#0e1a16'));
      bloom(x + 18, y - 2, 3, 2, '#5ad1b3', act ? 0.34 + 0.10 * Math.sin(kit.now / 260) : 0.08);
      px(x + 19, y - 7, 1, 3, r.dk); px(x + 18, y - 7, 3, 1, r.lit);   // uplink whip
      px(x + 19, y - 8, 1, 1, act ? '#7df0c8' : (blink(720, ph + 1) ? ACC.work : shade(ACC.work, -0.6)));
      if (act) bloom(x + 19, y - 8, 1, 1, '#5ad1b3', 0.34);

      /* ---- THE UNCOLLECTED-CRATE STACK (G2.3). f.crates comes from the ReturnStore ledger: real runs,
         never invented. Gentle bob, and a VT323 '+N' for the honest remainder past five. ---- */
      const crates = Math.max(0, (f && f.crates) | 0);
      if (crates > 0) {
        const shown = Math.min(crates, 5), cx = x + 5, base = y + h - 18;
        for (let i = 0; i < shown; i++) {
          const cy = base - i * 6 + Math.sin(kit.now / 380 + i * 0.7) * 0.6;
          const bx0 = Math.round(cx - 4), by0 = Math.round(cy - 4);
          px(bx0 - 1, by0 - 1, 11, 8, '#101614');
          px(bx0, by0 + 3, 9, 3, '#2a6a56');                          // shaded front face
          px(bx0, by0, 9, 3, '#5ad1b3');                              // lit product top
          px(bx0, by0, 9, 1, '#c8f4e6');                              // top sheen
          px(bx0, by0 + 3, 9, 1, '#3d8a72');                          // the crate's own edge thickness
        }
        bloom(cx - 4, base - (shown - 1) * 6 - 4, 9, shown * 6 + 3, '#5ad1b3', 0.14);
        if (crates > 5) {
          kit.ctx.fillStyle = '#7df0c8'; kit.ctx.font = "7px 'VT323','Courier New',monospace";
          kit.ctx.textAlign = 'center'; kit.ctx.textBaseline = 'middle';
          kit.ctx.fillText('+' + (crates - 5), cx, base - shown * 6 - 2);
        }
      }
    };

    F.studio = (x, y, w, h, f) => {
      /* v49 IMAGE STUDIO (2x2) — PROJECTION FIXED (2026-08-17). v48's anatomy is kept exactly (it is
         not a camera, it is a GENERATIVE PRINTER: a preview picture, CMY ink channels, a lens, and a
         slot the finished print comes out of) and so is its 30px height, which Andrew signed off. What
         was wrong is the same thing the bookshelf, the fish tank and the rack were rebuilt for:
         ⛔ IT WAS A FRONT ELEVATION. The machine had no top at all — every horizontal on it was a 1px
            line, which is the picture you get standing in front of a printer, not looking down at one.
         Two changes, no new parts:
         ⛔ THE MACHINE HAS A TOP DECK. Five rows of surface we look down onto, keyed down the WEST rail
            (a receding plane takes the key on its west rail; on the far edge it reads as a board
            STANDING against the wall), with the OUTPUT TRAY recessed into it and a finished sheet
            lying in the tray while it works. A printer's top IS a tray — this costs nothing invented.
         ⛔ THE PREVIEW PANEL IS RAKED, NOT FLAT-ON. It is a trapezoid — narrower at its far edge, wider
            at its near one — with a lit top bezel and a dark chin. That taper is the whole cue: a
            rectangle facing the camera is an elevation, a trapezoid is a plane tilted toward you. The
            picture inside is unchanged and still the hero.
         ⛔ THE PREVIEW SCREEN MUST SHOW A PICTURE, not a UI. Sky bands, a moon disc, two mountain
            silhouettes, a water line — five big shapes. Anything finer is mud at this size and, worse,
            reads as text, which is the one thing this prop must not look like it makes.
         ⛔ CMY INK CHANNELS ARE THE TELL. Nothing else in the catalog carries cyan+magenta+yellow side
            by side. ⛔ THE LENS reuses the strongbox's concentric-ring "aperture" language.
         ⛔ MAGENTA (ACC.lounge) is this capability's colour: pictures never glow the same green as text. */
      const r = EQUIPMENT, b = INSTRUMENT, br = MAT.brass, on = !!(f && f.work);
      const base = y + h;
      const P = ACC.lounge, C = ACC.data, Y2 = ACC.flow;
      const cx = x + Math.round(w / 2);
      /* the row budget: y-6..y-2 top deck · y-1..y+5 the raked panel · y+6..y+13 the front face
         (LEDs, CMY, lens) · y+14..y+17 print slot · y+18.. plinth, then the deck plate to the floor */
      const DECK = y - 6, PAN = y - 1, PANH = 7;

      shadow2(x + 2, base - 1, w - 4);
      deckPlate(x + 1, base - 4, w - 2, 4);
      deckSocket(x + w + 1, base - 3, on);

      /* ---- BODY, drawn FIRST: everything else is painted into its faces ---- */
      px(x + 1, DECK, w - 2, base - DECK - 2, r.ink);
      panelFinish(x + 2, PAN + PANH, w - 4, base - PAN - PANH - 4, r);
      px(x + 2, PAN + PANH, 1, base - PAN - PANH - 4, r.mid);
      px(x + w - 3, PAN + PANH, 1, base - PAN - PANH - 4, r.dk);

      /* ---- THE TOP DECK: 5 rows of surface, ramping far->near, keyed down the WEST rail.
              ⛔ the far row is inset 1px or its lit corner sits outside the contour and the deck reads
              as a lid laid on the machine. ---- */
      for (let j = 0; j < 5; j++) {
        const i = j ? 1 : 2;
        px(x + i, DECK + j, w - i * 2, 1, shade(r.face, -0.12 + j * 0.05));
      }
      px(x + 2, DECK + 1, 2, 4, r.mid);                                // WEST RAIL, end to end
      px(x + w - 3, DECK + 1, 1, 4, r.dk); rimEdge(x + w - 3, DECK + 1, 1, 4, 0.16);
      px(x + 2, DECK + 4, w - 4, 1, r.lit);                            // the front nosing takes the strip
      /* the OUTPUT TRAY, recessed into the deck, with a finished sheet in it while it works */
      px(x + 5, DECK + 1, w - 10, 3, r.ao);
      px(x + 5, DECK + 1, w - 10, 1, '#070a0d');                       // the recess's own far wall
      if (on) {
        px(x + 7, DECK + 2, w - 14, 2, '#8f8a7e');
        px(x + 7, DECK + 2, w - 14, 1, '#a8a294');
        px(x + 9, DECK + 3, w - 18, 1, shade(P, -0.28));
      }

      /* ---- THE RAKED PREVIEW PANEL: a trapezoid, narrow at the far edge and wide at the near one.
              That taper IS the tilt — a rectangle facing the camera is an elevation. ---- */
      const inset = (j) => j < 2 ? 3 : j < 4 ? 2 : j < 6 ? 1 : 0;
      for (let j = 0; j < PANH; j++) {
        const i = inset(j);
        px(x + i, PAN + j, w - i * 2, 1, r.ink);
      }
      px(x + inset(0) + 1, PAN, w - (inset(0) + 1) * 2, 1, on ? P : shade(P, -0.60));   // lit top bezel
      if (on) bloom(x + inset(0) + 1, PAN, w - (inset(0) + 1) * 2, 1, P, 0.14);
      const gx = x + 4, gy = PAN + 1, gw = w - 8, gh = 5;
      px(gx - 1, gy - 1, gw + 2, gh + 2, '#0a0612');
      for (const sx2 of [gx - 1, gx + gw])                             // the bezel's colour down the rake
        px(sx2, gy, 1, gh, on ? shade(P, -0.42) : shade(P, -0.72));
      if (on) {
        /* the generated picture — five big shapes, nothing finer */
        const sky = ['#8a3f8f', '#a4499b', '#c05aa6', '#d97ab4'];
        for (let j = 0; j < gh; j++) px(gx, gy + j, gw, 1, sky[Math.min(sky.length - 1, Math.floor(j * 4 / gh))]);
        const mx2 = gx + Math.round(gw * 0.42), my = gy + 1, MR = 1.8;   // the moon
        for (let dy = -MR; dy <= MR; dy++) for (let dx = -MR; dx <= MR; dx++)
          if (Math.sqrt(dx * dx + dy * dy) <= MR) px(mx2 + dx, my + dy, 1, 1, dy < 0 ? '#ffe6f6' : '#f0b8e0');
        for (let i = 0; i < gw; i++) {                                 // two mountain silhouettes
          const a = Math.abs(i - gw * 0.32), bpk = Math.abs(i - gw * 0.72);
          const ht = Math.max(0, 4 - Math.round(a * 0.9), 3 - Math.round(bpk * 0.8));
          if (ht > 0) px(gx + i, gy + gh - 1 - ht, 1, ht, i % 3 === 0 ? '#3d3570' : '#2e2857');
        }
        px(gx, gy + gh - 1, gw, 1, '#2a4d8f');                         // the water line
        px(gx + 2, gy + gh - 1, gw - 6, 1, '#4f8fd6');
        scanl(gx, gy, gw, gh, 0.14);
        bloom(gx, gy, gw, gh, P, 0.16);
        spill(x + 2, PAN + PANH, w - 4, P, 0.16, 4);                   // the rake's light falling onto the face
      } else {
        px(gx, gy, gw, gh, '#120a16');
        px(gx, gy, 5, 1, '#241528'); px(gx + 1, gy + 1, 3, 1, '#1b1020');
      }
      px(x + 1, PAN + PANH - 1, w - 2, 1, '#05070a');                  // the panel's chin, in its own shade

      /* ---- the PROJECTOR SLIT under the panel's chin ---- */
      px(cx - 3, PAN + PANH, 6, 2, b.ink);
      px(cx - 2, PAN + PANH, 4, 1, on ? shade(P, -0.20) : shade(P, -0.66));
      px(cx - 1, PAN + PANH, 2, 1, on ? '#ffd0f4' : shade(P, -0.50));
      if (on) bloom(cx - 2, PAN + PANH, 4, 1, P, 0.26);

      /* ---- STATUS LEDS: magenta, cyan, yellow ---- */
      for (let i = 0; i < 3; i++)
        px(x + 3 + i * 2, y + 7, 1, 1, on ? [P, C, Y2][i] : shade([P, C, Y2][i], -0.70));
      px(x + w - 6, y + 7, 2, 1, on ? P : shade(P, -0.70));

      /* ---- CHECKER SWATCH PANEL + CMY INK CHANNELS ---- */
      const pY = y + 9;
      px(x + 2, pY, 6, 5, r.ink);
      px(x + 3, pY, 4, 1, r.mid);                                      // the swatch panel's own lit top
      px(x + 3, pY + 1, 4, 3, b.ao);
      for (let ry = 0; ry < 3; ry++) for (let rx = 0; rx < 4; rx++)
        if ((rx + ry) % 2 === 0) px(x + 3 + rx, pY + 1 + ry, 1, 1, r.mid);   // transparency checker
      px(x + 8, pY, 6, 5, r.ink);
      px(x + 9, pY, 4, 1, r.mid);                                      // the ink bay's lit top
      for (let i = 0; i < 3; i++) {                                    // CMY ink columns
        const col = [C, P, Y2][i], ix = x + 9 + i * 2;
        px(ix, pY + 1, 1, 3, b.ao);
        const lvl = 1 + Math.floor((1 + Math.sin(kit.now / 900 + i * 2.1)) * (on ? 0.9 : 0.4));
        px(ix, pY + 4 - lvl, 1, lvl, on ? col : shade(col, -0.62));
      }

      /* ---- THE LENS: concentric rings around a hot core ---- */
      const lx2 = x + w - 6, ly2 = y + 11, R = 3.6;
      for (let dy = -R - 1; dy <= R + 1; dy++) for (let dx = -R - 1; dx <= R + 1; dx++) {
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d > R + 0.7) continue;
        const nl = (dx + dy * 1.1) / (R * 1.9);
        let c;
        if (d > R - 0.3) c = r.ink;
        else if (d > R - 1.3) c = nl < -0.3 ? r.lit : nl < 0.25 ? r.mid : r.dk;
        else if (d > R - 2.0) c = r.ao;
        else if (d > R - 2.9) c = nl < -0.3 ? r.mid : nl < 0.25 ? r.face : r.dk;
        else c = on ? shade(P, -0.34) : shade(P, -0.72);
        px(lx2 + dx, ly2 + dy, 1, 1, c);
      }
      px(lx2 - 1, ly2 - 1, 2, 2, on ? '#ffd0f4' : shade(P, -0.55));
      if (on) bloom(lx2 - 2, ly2 - 2, 4, 4, P, 0.32 + 0.08 * Math.sin(kit.now / 760));

      /* ---- PRINT SLOT across the bottom, with a sheet emerging when it is working ---- */
      const oY = base - 10;
      px(x + 3, oY, w - 6, 4, r.ink);
      px(x + 4, oY + 1, w - 8, 1, r.mid);                              // lit lip above the slot
      px(x + 4, oY + 2, w - 8, 1, '#05070a');                          // the slot itself
      if (on) {
        px(x + 6, oY + 3, w - 12, 2, '#e8e2d6');                       // the print coming out
        px(x + 6, oY + 3, w - 12, 1, '#fffaf0');
        px(x + 8, oY + 4, w - 16, 1, shade(P, 0.10));
      }
      /* ---- PLINTH: magenta bars either side, then feet ---- */
      px(x + 2, base - 6, w - 4, 3, r.ink);
      px(x + 3, base - 5, w - 6, 1, r.top);
      px(x + 3, base - 5, 5, 1, on ? P : shade(P, -0.70));
      px(x + w - 8, base - 5, 5, 1, on ? P : shade(P, -0.70));
      px(x + 1, base - 3, w - 2, 1, r.mid); px(x + 2, base - 2, w - 4, 1, r.ao);
      px(x, base - 2, 4, 2, r.ink); px(x + w - 4, base - 2, 4, 2, r.ink);
      px(x + 1, base - 2, 1, 1, C); px(x + 2, base - 2, 1, 1, Y2);
      px(x + w - 3, base - 2, 2, 1, br.mid);
      if (on) spill(x + 3, base - 5, w - 6, P, 0.14, 4);
    };

    F.missionboard = (x, y, w, h, f) => {
      // MISSION BOARD (3x1) — v4 REBUILD. This prop predated the locked style law and was still drawn as a
      // flat outlined slab. It is now a WALL-HUNG briefing frame: chamfered slate carcass on two lugs, a
      // recessed cork well, a phosphor header and a rail of pinned cards. Every card stub is ONE real open
      // quest (f.pins), so the COUNT leads — the cards stay plain paper rectangles at an even pitch and the
      // header prints the number outright. f.hot = a station-gap quest is open, f.jam = a routine is backed
      // up, f.proposals = agent-pinned requisitions. Click -> QUEST LOG.
      const r = RAMP.gun, ph = (f && f.x) || 0;
      const pins = Math.max(0, (f && f.pins) | 0);
      const bt = y - 10, bh = 21;                                   // the board overdraws north of its tile
      kit.ctx.globalAlpha = 0.18; px(x + 2, bt + 3, w, bh, '#000'); kit.ctx.globalAlpha = 1;   // cast on the bulkhead
      for (const lx of [x + 5, x + w - 7]) {                        // wall lugs it hangs off
        px(lx, bt - 3, 2, 4, LINE); px(lx, bt - 3, 2, 1, shade(r.top, 0.20));
        rimEdge(lx + 1, bt - 2, 1, 3, 0.18);
      }
      // chamfered slate carcass — 2px corner cuts so the frame reads as machined, not as a lozenge
      chamf(x - 1, bt - 1, w + 2, bh + 2, LINE, 2);
      chamf(x, bt, w, bh, r.face, 2);
      px(x + 2, bt, w - 4, 1, r.top); keyEdge(x + 2, bt, 11, 1, 0.28);          // warm ceiling strip on the crown
      px(x, bt + 2, 1, bh - 4, r.lit); px(x + w - 1, bt + 2, 1, bh - 4, r.dk);
      rimEdge(x + w - 1, bt + 2, 1, bh - 4, 0.22);                              // cool sky bounce, shade side
      for (const rx of [x + 2, x + w - 3]) { px(rx, bt + 2, 1, 1, shade(r.top, 0.30)); px(rx, bt + bh - 3, 1, 1, r.ao); }
      // recessed cork well: y-8 .. y+6, with a marker tray shelf under it
      inset(x + 2, bt + 2, w - 4, 15, '#131a15');
      px(x + 3, bt + 3, w - 6, 13, '#182219');                                  // cork ground, warmer than the frame
      wear(x + 3, bt + 3, w - 6, 13, 6, '#1f2a20');                             // old pin holes
      px(x + 2, bt + 17, w - 4, 1, r.ao);
      px(x + 3, bt + 18, w - 6, 2, shade(r.face, 0.08));                      // marker tray
      px(x + 3, bt + 18, w - 6, 1, r.lit); keyEdge(x + 4, bt + 18, w - 9, 1, 0.13);
      px(x + 5, bt + 19, 5, 1, '#b8452e'); px(x + 12, bt + 19, 4, 1, '#caa84a');// a marker + a chalk stub in the tray
      // PHOSPHOR HEADER — the terminal face names the surface and prints the open count as a number, so the
      // board is readable even when the card rail is full (VT323, the canvas text law)
      const hc = pins > 0 ? '#7df0c8' : '#2e5a4a';
      px(x + 3, bt + 3, w - 6, 6, '#0d1712');
      px(x + 3, bt + 3, w - 6, 1, '#16261e');
      kit.ctx.fillStyle = hc;
      kit.ctx.font = "7px 'VT323','Courier New',monospace"; kit.ctx.textAlign = 'left'; kit.ctx.textBaseline = 'alphabetic';
      // "OPEN", not "MISSIONS": at 3 tiles the board is 36px and a 7px VT323 "MISSIONS" runs ~28px,
      // so the right-aligned count landed ON TOP of it. The short word leaves the number its own space.
      kit.ctx.fillText('OPEN', x + 5, bt + 8);
      kit.ctx.textAlign = 'right'; kit.ctx.fillText(String(pins), x + w - 5, bt + 8);
      if (pins > 0) {
        bloom(x + 4, bt + 4, w - 8, 4, '#41ffbe', 0.12);                        // panel bloom with real falloff
        spill(x + 3, bt + 9, w - 6, '#41ffbe', 0.13, 4);                        // header light pools onto the cork
        if (blink(600, ph)) px(x + w - 4, bt + 4, 1, 1, '#c7ffe8');             // live cursor tick
      }
      scanl(x + 3, bt + 3, w - 6, 6, 0.20);
      // PINNED CARDS — one per open quest at an even 6px pitch. 5 fit; past that 4 cards + a '+N' slot, so
      // the rail never crowds into an uncountable smear.
      const cap = pins > 5 ? 4 : 5, shown = Math.min(pins, cap);
      for (let i = 0; i < shown; i++) {
        const cx = x + 3 + i * 6, tilt = U.hash('mb' + i) % 2;                  // hash-phased hang: paper, not tiles
        const cy = bt + 11 + tilt;
        px(cx, cy + 1, 5, 6, '#0a0e0c');                                        // drop shadow off the cork
        px(cx, cy, 5, 6, '#aab6a4');
        px(cx, cy, 5, 1, '#d6e0cc'); keyEdge(cx, cy, 4, 1, 0.30);               // warm key along the paper's top
        px(cx + 4, cy + 1, 1, 5, '#7d8a78'); rimEdge(cx + 4, cy + 1, 1, 5, 0.16);
        px(cx + 1, cy + 2, 3, 1, '#59654f'); px(cx + 1, cy + 4, 2, 1, '#59654f');   // scrawled brief
        px(cx + 2, cy - 1, 1, 2, '#ffaa33');                                    // the pin
        bloom(cx + 2, cy - 1, 1, 1, '#ffaa33', 0.20);
      }
      if (pins > cap) {
        kit.ctx.fillStyle = '#ffd9a3'; kit.ctx.font = "8px 'VT323','Courier New',monospace";
        kit.ctx.textAlign = 'left'; kit.ctx.textBaseline = 'alphabetic';
        kit.ctx.fillText('+' + (pins - cap), x + 3 + cap * 6 + 1, bt + 16);
      }
      if (pins === 0) {                                                         // honest empty cork — nothing claimed
        px(x + 6, bt + 12, w - 12, 1, '#202b21'); px(x + 6, bt + 14, w - 18, 1, '#1c2620');
        px(x + w - 7, bt + 12, 1, 1, blink(2200, ph) ? '#3a4a3e' : '#222d24');  // one bare pin left in the board
      }
      // BEACON: a station-gap quest is OPEN — the frame breathes gold. Slow and gentle: a state, not an event.
      if (f && f.hot) {
        const b = 0.09 + 0.07 * (0.5 + 0.5 * Math.sin(kit.now / 420));
        bloom(x, bt, w, bh, '#e8c860', b);
        px(x + 3, bt + 1, 1, 1, blink(840, 0.5) ? '#ffd75e' : '#3a3020');       // standing-order lamp on the frame
      }
      // PROPOSAL STATE: pending autojob requisitions the agent pinned itself — amber folded-corner cards
      // fanned over the board's top-left, distinct from the grey quest pins and the red-pinned jam stub.
      if (f && f.proposals > 0) {
        const np = f.proposals | 0, showP = Math.min(np, 3);
        bloom(x + 1, bt - 3, 16, 9, '#ffc24a', 0.08 + 0.06 * (0.5 + 0.5 * Math.sin(kit.now / 500)));
        for (let i = 0; i < showP; i++) {
          const px0 = x + 4 + i * 3, py0 = bt - 3 + i;
          px(px0, py0 + 1, 6, 5, '#0a0e0c');
          px(px0, py0, 6, 5, '#f0b84a');
          px(px0, py0, 6, 1, '#ffdc8a'); keyEdge(px0, py0, 5, 1, 0.22);
          px(px0 + 4, py0, 2, 2, '#c98f2e');                                    // folded corner = requisition
          px(px0 + 1, py0 + 2, 3, 1, '#7a5a20'); px(px0 + 1, py0 + 3, 2, 1, '#7a5a20');
          px(px0 + 2, py0 - 1, 1, 1, '#ff7a3a');                                // orange pin head
        }
        if (np > 3) {
          kit.ctx.fillStyle = '#ffd9a3'; kit.ctx.font = "7px 'VT323','Courier New',monospace";
          kit.ctx.textAlign = 'left'; kit.ctx.textBaseline = 'alphabetic';
          kit.ctx.fillText('+' + (np - 3), x + 4 + showP * 3 + 6, bt + 2);
        }
      }
      // JAM STATE: a routine is backed up (repeatedly skipped). An amber stub pinned red over the top-right
      // + a faster amber wash — amber = "the line is jammed". Clears when the routine drains.
      if (f && f.jam) {
        const jb = 0.12 + 0.09 * (0.5 + 0.5 * Math.sin(kit.now / 260));
        bloom(x + w - 10, bt - 2, 9, 10, '#ffae3a', jb);
        const sx = x + w - 8, sy = bt - 2;
        px(sx, sy + 1, 5, 6, '#0a0e0c');
        px(sx, sy, 5, 6, '#f0a83a');
        px(sx, sy, 5, 1, '#ffd07a'); keyEdge(sx, sy, 4, 1, 0.24);
        px(sx + 2, sy + 1, 1, 3, '#3a2410');
        px(sx + 2, sy + 4, 1, 1, blink(200) ? '#3a2410' : '#f0a83a');           // blinking "!" glyph
        px(sx + 2, sy - 1, 1, 2, '#ff5a4a');                                    // red jam pin
      }
    };

    F.trophycase = (x, y, w, h, f) => {
      // TROPHY CASE (2x2) — v4 REBUILD. Also predated the style law (flat box + inset). Now TALL 3/4: a
      // chamfered museum cabinet on a plinth, rising ~5px above its footprint, with a cold uplight washing
      // UP the glass and a warm key on its crown — the two-temperature split is what makes it read as glass
      // rather than a hole. f.trophies = REAL earned milestones, one gold cup each on an evenly-pitched
      // shelf so they stay countable; 6 visible + '+N'. EMPTY = honest dust, never a placeholder trophy.
      const won = Math.max(0, (f && f.trophies) | 0), lit = won > 0;
      const r = RAMP.steel, top = y - 5, plY = y + h - 7;
      shadow2(x + 1, y + h - 1, w - 2);                                        // floor contact
      // heavy plinth the case stands on — walnut/iron, chamfered, with a recessed toe kick
      chamf(x - 1, plY - 1, w + 2, 8, LINE, 2);
      chamf(x, plY, w, 6, '#241d15', 2);
      px(x + 1, plY, w - 2, 1, '#3d3122'); keyEdge(x + 1, plY, 7, 1, 0.20);
      px(x, plY + 2, 1, 3, '#3a2f22'); px(x + w - 1, plY + 2, 1, 3, '#120d08');
      rimEdge(x + w - 1, plY + 2, 1, 3, 0.18);
      px(x + 2, y + h - 2, w - 4, 1, '#0a0806');                               // toe-kick AO
      // cabinet carcass: dark chamfered frame, top cap we look down onto
      chamf(x - 1, top - 1, w + 2, (plY - top) + 2, LINE, 2);
      chamf(x, top, w, plY - top, '#1c1712', 2);
      chamf(x + 1, top + 1, w - 2, 3, '#2b231a', 2);                           // crown cap
      px(x + 2, top + 1, w - 4, 1, '#463a29'); keyEdge(x + 2, top + 1, 7, 1, 0.30);
      // COMMANDER JOURNEY CROWN — a permanent physical transformation, not an unlock. Each stage means one
      // distinct goal id whose final goal-arc milestone was verified. Four cells fill first; later goals deepen
      // the crown's halo in four-goal waves so long-lived stations keep changing instead of hitting a dead cap.
      const js = Math.max(0, (f && f.journeyStage) | 0), journeyShown = Math.min(4, js);
      const wave = js > 4 ? Math.floor((js - 1) / 4) : 0, waveFill = js > 4 ? ((js - 1) % 4) + 1 : 0;
      for (let i = 0; i < 4; i++) {
        const bx = x + 3 + i * 4, on = i < journeyShown, deep = wave > 0 && i < waveFill;
        px(bx, top - 1, 2, 2, on ? '#e8c860' : '#20252a');
        if (on) { px(bx, top - 1, 1, 1, deep ? '#ffffff' : '#fff0a6'); bloom(bx, top - 1, 2, 2, '#e8c860', 0.18 + Math.min(.24, wave * .06) + (deep ? .08 : 0)); }
      }
      px(x + 2, top + 4, w - 4, 1, '#0f0b07');                                 // cap front lip
      px(x, top + 3, 1, plY - top - 4, '#2e2519'); px(x + w - 1, top + 3, 1, plY - top - 4, '#0f0b07');
      rimEdge(x + w - 1, top + 3, 1, plY - top - 4, 0.20);
      rivets(x + 1, top + 5, w - 2, plY - top - 6, '#5a4a34', '#0a0806');      // corner bolts
      // the glass interior
      const gx = x + 2, gy = top + 5, gw = w - 4, gh = plY - gy - 1;
      inset(gx, gy, gw, gh, '#0b0d0e');
      px(gx + 1, gy + 1, gw - 2, 1, '#141a1e');                                // back wall catches a little light
      // eerie museum UPLIGHT — a cold wash climbing the glass off a strip in the plinth (falloff, not a sticker)
      const up = 0.13 + 0.05 * (0.5 + 0.5 * Math.sin(kit.now / 900));
      px(gx + 1, gy + gh - 2, gw - 2, 1, lit ? '#5d7f96' : '#243138');         // the strip itself
      bloom(gx + 1, gy + gh - 3, gw - 2, 2, lit ? '#c9e6ff' : '#4a5f6e', up);
      // two shelves, 3 trophies each — fixed 6px pitch keeps the row countable at a glance
      const shelfY = [gy + 1, gy + 9];
      const shown = Math.min(won, 6);
      for (let s = 0; s < 2; s++) {
        const sy = shelfY[s];
        px(gx + 1, sy + 6, gw - 2, 1, '#2e2415');                              // shelf plank
        px(gx + 1, sy + 7, gw - 2, 1, '#100c08');                              // plank underside
        const nOn = Math.max(0, Math.min(3, shown - s * 3));
        for (let i = 0; i < 3; i++) {
          const tx = gx + 2 + i * 6, on = i < nOn;
          if (on) {
            const gc = '#f3c94a', gd = '#a8842a';
            px(tx + 1, sy + 1, 3, 2, gc);                                      // cup
            px(tx, sy + 1, 1, 1, gd); px(tx + 4, sy + 1, 1, 1, gd);            // handles
            px(tx + 1, sy + 1, 1, 2, shade(gc, 0.30));                       // lit west flank
            px(tx + 3, sy + 1, 1, 2, gd);                                      // shaded east flank
            px(tx + 2, sy + 3, 1, 2, gd);                                      // stem
            px(tx + 1, sy + 5, 3, 1, gc); px(tx + 1, sy + 5, 3, 1, shade(gc, -0.10));
            px(tx + 1, sy + 6, 3, 1, '#1a1206');                               // contact shade on the plank
            if (blink(1100, (i + s) * 0.3)) px(tx + 2, sy + 1, 1, 1, shade(gc, 0.40)); // slow glint, not a white speck
            bloom(tx + 1, sy + 1, 3, 2, gc, 0.16);
          } else if (won === 0 && s === 0 && i === 1 && blink(1700, 0)) {
            px(tx + 2, sy + 3, 1, 1, '#2a3138');                               // one dust mote: nothing earned yet
          }
        }
      }
      if (won > 6) {
        kit.ctx.fillStyle = '#ffe6a0'; kit.ctx.font = "8px 'VT323','Courier New',monospace";
        kit.ctx.textAlign = 'right'; kit.ctx.textBaseline = 'alphabetic';
        kit.ctx.fillText('+' + (won - 6), gx + gw - 1, gy + 7);
      }
      // engraved plaque on the plinth — phosphor-gold when won, cold-dim when the case is honestly empty
      px(x + 3, plY + 1, w - 6, 4, '#100c08');
      px(x + 3, plY + 1, w - 6, 1, '#2c2318');
      kit.ctx.fillStyle = lit ? '#e8c860' : '#3e4650';
      kit.ctx.font = "6px 'VT323','Courier New',monospace"; kit.ctx.textAlign = 'left'; kit.ctx.textBaseline = 'alphabetic';
      kit.ctx.fillText(lit ? 'HONOURS' : 'EMPTY', x + 4, plY + 5);
      // glass: a soft diagonal sheen + a hard corner catch, so the front reads as a pane, not an open shelf
      kit.ctx.save(); kit.ctx.globalAlpha = 0.07; kit.ctx.fillStyle = '#dff0ff';
      kit.ctx.beginPath(); kit.ctx.moveTo(gx + 1, gy + 1); kit.ctx.lineTo(gx + 1 + (gw >> 1), gy + 1);
      kit.ctx.lineTo(gx + 1, gy + 1 + (gh >> 1)); kit.ctx.closePath(); kit.ctx.fill();
      kit.ctx.restore();
      rimEdge(gx, gy, 1, gh, 0.22);                                            // cold pane edge, west
      px(gx + gw - 1, gy + gh - 4, 1, 3, '#1b232a');
    };

    F.splitter = (x, y, w, h, f) => {
      // SPLITTER (1x1) — fans ONE stream across its lanes (load-balance = real parallelism). At 12px detail is
      // noise, so it gets a FORKED outline (two nozzles off the east face) and exactly one emissive idea: a
      // packet rides in on the trunk and leaves by alternating branches. One in, two out — that is the whole read.
      const r = RAMP.steel, on = !!(f && f.work), c = '#5ad1b3', ph = (f && f.x) || 0;
      shadow2(x + 1, y + h - 1, w - 2);
      for (const ny of [y + 2, y + 6]) {                          // the silhouette itself forks
        px(x + w - 1, ny - 1, 3, 4, LINE);
        px(x + w, ny, 2, 2, r.face); px(x + w, ny, 2, 1, r.lit);
      }
      chamf(x - 1, y + 5, w + 2, 6, LINE, 1);                     // low bolted body: short south face
      chamf(x, y + 6, w, 4, r.face, 1);
      px(x + 1, y + 6, w - 2, 1, r.lit); keyEdge(x + 2, y + 6, 5, 1, 0.16);
      px(x + 1, y + 9, w - 2, 1, r.ao);
      px(x + 2, y + 8, 1, 1, '#caa84a'); px(x + w - 3, y + 8, 1, 1, '#caa84a');   // deck-bolt hazard ticks
      chamf(x - 1, y, w + 2, 7, LINE, 1);                         // lit top
      chamf(x, y + 1, w, 5, r.top, 1);
      px(x + 1, y + 1, w - 2, 1, r.sheen); keyEdge(x + 1, y + 1, 4, 1, 0.26);
      px(x, y + 2, 1, 3, r.lit); px(x + w - 1, y + 2, 1, 3, r.dk); rimEdge(x + w - 1, y + 2, 1, 3, 0.20);
      px(x + 1, y + 5, w - 2, 1, shade(r.top, -0.18));
      // recessed lane well — casing stays steel, the identity is the light in the channel
      px(x + 1, y + 2, w - 2, 3, '#101a1e'); px(x + 1, y + 2, w - 2, 1, '#0a1216');
      const dim = shade(c, -0.55), lc = on ? shade(c, 0.22) : shade(c, -0.12);
      px(x + 1, y + 3, 5, 1, dim);                                // trunk in
      px(x + 6, y + 2, 5, 1, dim); px(x + 6, y + 4, 5, 1, dim);   // the two branches
      px(x + 6, y + 3, 1, 1, lc);                                 // split node
      // the one moving idea: a packet in on the trunk, out by alternating branch
      const per = on ? 620 : 1100, t = (kit.now % per) / per, alt = Math.floor(kit.now / per) % 2;
      const pxp = t < 0.5 ? x + 1 + Math.floor(t * 10) : x + 6 + Math.floor((t - 0.5) * 10);
      const pyp = t < 0.5 ? y + 3 : (alt ? y + 4 : y + 2);
      px(pxp, pyp, 2, 1, '#c8f4e6'); bloom(pxp, pyp, 2, 1, c, on ? 0.40 : 0.24);
      px(x + w, y + 2, 2, 1, alt ? dim : lc); px(x + w, y + 6, 2, 1, alt ? lc : dim);   // nozzle tips
      px(x + 2, y + 7, 1, 1, blink(360, ph) ? '#7df0c8' : shade(c, -0.55));           // routing LED
      if (on) glow(x, y + 1, w, 5, c, 0.10);
    };

    F.filter = (x, y, w, h, f) => {
      // FILTER (1x1) — the content router: reads a box's tag and sends it down a chosen lane. The only router
      // with HEIGHT: a sorting CARTRIDGE standing on the deck box, so the three junctions are told apart by
      // outline alone at 12px. One emissive idea: the cartridge window shows the route it just picked, and the
      // matching out-lane tip lights the same colour (cyan code / amber research / neutral default).
      const r = RAMP.steel, on = !!(f && f.work), ph = (f && f.x) || 0;
      const ROUTE = [ACC.data, ACC.flow, '#8a9a90'], sel = Math.floor(kit.now / (on ? 800 : 1400)) % 3, rc = ROUTE[sel];
      shadow2(x + 1, y + h - 1, w - 2);
      chamf(x - 1, y + 5, w + 2, 6, LINE, 1);
      chamf(x, y + 6, w, 4, r.face, 1);
      px(x + 1, y + 6, w - 2, 1, r.lit); keyEdge(x + 2, y + 6, 5, 1, 0.16);
      px(x + 1, y + 9, w - 2, 1, r.ao);
      px(x + 2, y + 8, 1, 1, '#caa84a'); px(x + w - 3, y + 8, 1, 1, '#caa84a');
      chamf(x - 1, y, w + 2, 7, LINE, 1);
      chamf(x, y + 1, w, 5, r.top, 1);
      px(x + 1, y + 1, w - 2, 1, r.sheen); keyEdge(x + 1, y + 1, 3, 1, 0.26);
      px(x, y + 2, 1, 3, r.lit); px(x + w - 1, y + 2, 1, 3, r.dk); rimEdge(x + w - 1, y + 2, 1, 3, 0.20);
      px(x + 1, y + 5, w - 2, 1, shade(r.top, -0.18));
      px(x + 1, y + 2, w - 2, 3, '#161020'); px(x + 1, y + 2, w - 2, 1, '#0e0a16');   // violet lane well
      px(x + 1, y + 3, 4, 1, on ? shade(ACC.mem, 0.20) : shade(ACC.mem, -0.20));  // unsorted trunk IN
      px(x + 8, y + 3, 3, 1, shade(rc, -0.15));                                     // sorted lane OUT
      for (let i = 0; i < 3; i++) {                                                   // three route tips, one lit
        const ty = y + 2 + i;
        px(x + w - 2, ty, 2, 1, i === sel ? ROUTE[i] : shade(ROUTE[i], -0.62));
        if (i === sel) bloom(x + w - 2, ty, 2, 1, ROUTE[i], on ? 0.34 : 0.20);
      }
      const pk = (kit.now % 700) / 700;                               // a box riding in to be read
      px(x + 1 + Math.floor(pk * 4), y + 3, 1, 1, '#d8b8ff');
      // SORTING CARTRIDGE — the silhouette that names it; collar ties it to the box so it can't float
      const dx0 = x + 3, dt = y - 7;
      px(x + 2, y, 8, 2, LINE); px(x + 3, y, 6, 1, shade(r.top, 0.10)); px(x + 3, y + 1, 6, 1, r.ao); // collar
      chamf(dx0 - 1, dt - 1, 8, 10, LINE, 2);
      chamf(dx0, dt, 6, 8, r.face, 2);
      px(dx0 + 1, dt, 4, 1, r.top); keyEdge(dx0 + 1, dt, 3, 1, 0.28);
      px(dx0, dt + 2, 1, 5, r.lit); px(dx0 + 5, dt + 2, 1, 5, r.dk); rimEdge(dx0 + 5, dt + 2, 1, 5, 0.20);
      px(dx0, dt + 1, 6, 1, shade(r.face, -0.36)); px(dx0, dt + 7, 6, 1, shade(r.face, -0.36)); // clamp bands
      px(dx0 + 1, dt + 3, 4, 3, '#140b1c');                       // sight window
      px(dx0 + 1, dt + 4, 4, 1, shade(rc, on ? 0.10 : -0.30));  // the route it just picked
      px(dx0 + 1 + (Math.floor(kit.now / 190) % 4), dt + 3, 1, 1, shade(ACC.mem, 0.35)); // tag-read scan
      bloom(dx0 + 1, dt + 3, 4, 3, ACC.mem, on ? 0.26 : 0.13);    // violet halo = "this is the filter"
      px(dx0 + 4, dt + 6, 1, 1, blink(420, ph) ? '#d8b8ff' : shade(ACC.mem, -0.5)); // sorting LED
    };

    F.merger = (x, y, w, h, f) => {
      // MERGER (1x1) — a LANE FUNNEL: several lanes converge into one, every crate rides straight on
      // (the buffer-K/map-reduce mechanic was removed 2026-07-26 — see conveyor.js chooseExit).
      // The exact silhouette INVERSE of the splitter: two horns on the west, one fat outlet east.
      const r = RAMP.steel, on = !!(f && f.work), c = '#e0a45a', ph = (f && f.x) || 0;
      shadow2(x + 1, y + h - 1, w - 2);
      for (const ny of [y + 2, y + 6]) {                          // twin intake horns, west
        px(x - 2, ny - 1, 3, 4, LINE);
        px(x - 2, ny, 2, 2, r.face); px(x - 2, ny, 2, 1, r.lit);
      }
      px(x + w - 1, y + 2, 3, 5, LINE);                           // one FAT outlet, east
      px(x + w, y + 3, 2, 3, r.face); px(x + w, y + 3, 2, 1, r.lit);
      chamf(x - 1, y + 5, w + 2, 6, LINE, 1);
      chamf(x, y + 6, w, 4, r.face, 1);
      px(x + 1, y + 6, w - 2, 1, r.lit); keyEdge(x + 2, y + 6, 5, 1, 0.16);
      px(x + 1, y + 9, w - 2, 1, r.ao);
      px(x + 2, y + 8, 1, 1, '#caa84a'); px(x + w - 3, y + 8, 1, 1, '#caa84a');
      chamf(x - 1, y, w + 2, 7, LINE, 1);
      chamf(x, y + 1, w, 5, r.top, 1);
      px(x + 1, y + 1, w - 2, 1, r.sheen); keyEdge(x + 1, y + 1, 4, 1, 0.26);
      px(x, y + 2, 1, 3, r.lit); px(x + w - 1, y + 2, 1, 3, r.dk); rimEdge(x + w - 1, y + 2, 1, 3, 0.20);
      px(x + 1, y + 5, w - 2, 1, shade(r.top, -0.18));
      px(x + 1, y + 2, w - 2, 3, '#1c150e'); px(x + 1, y + 2, w - 2, 1, '#120e08');   // lane well
      const dim = shade(c, -0.55), lc = on ? shade(c, 0.22) : shade(c, -0.12);
      px(x + 1, y + 2, 5, 1, dim); px(x + 1, y + 4, 5, 1, dim);   // two inputs converging
      px(x + 5, y + 3, 1, 1, lc);                                 // the join node
      px(x + 6, y + 3, 5, 1, dim);                                // combined out lane
      const per = on ? 900 : 1500, t = (kit.now % per) / per;
      if (t < 0.55) {                                             // both inputs ride in...
        const p = x + 1 + Math.floor((t / 0.55) * 4);
        px(p, y + 2, 1, 1, '#ffd488'); px(p, y + 4, 1, 1, '#ffd488');
        bloom(p, y + 2, 1, 1, c, 0.26); bloom(p, y + 4, 1, 1, c, 0.26);
        px(x + 5, y + 3, 1, 1, shade(c, -0.2 + 0.4 * (t / 0.55)));   // buffer filling
      } else {                                                    // ...and ONE fatter box leaves
        const p = x + 5 + Math.floor(((t - 0.55) / 0.45) * 6);
        px(p, y + 3, 2, 1, '#ffd488'); bloom(p, y + 3, 2, 1, c, on ? 0.40 : 0.26);
      }
      px(x + w, y + 4, 2, 1, t < 0.55 ? dim : lc);                // outlet tip
      px(x + 2, y + 7, 1, 1, blink(520, ph) ? '#ffd488' : shade(c, -0.5));   // buffer LED
      if (on) glow(x, y + 1, w, 5, c, 0.10);
    };

    F.joiner = (x, y, w, h, f) => {
      // JOINER (1x1, 2026-08-21) — the real fan-in BARRIER: one crate per in-lane is HELD until every branch of
      // a run has arrived, then ONE merged crate leaves. Rebuilt from the merger's deck box (same steel, same
      // horns-west/outlet-east silhouette) with the one idea the merger lacks: a LATCH BAR across the well —
      // the two inputs pile up BEHIND it, both lamps fill, the bar drops, and a single fat crate leaves.
      const r = RAMP.steel, on = !!(f && f.work), c = '#ff8a4a', ph = (f && f.x) || 0;
      shadow2(x + 1, y + h - 1, w - 2);
      for (const ny of [y + 2, y + 6]) {                          // twin intake horns, west (the merger's)
        px(x - 2, ny - 1, 3, 4, LINE);
        px(x - 2, ny, 2, 2, r.face); px(x - 2, ny, 2, 1, r.lit);
      }
      px(x + w - 1, y + 2, 3, 5, LINE);                           // one FAT outlet, east
      px(x + w, y + 3, 2, 3, r.face); px(x + w, y + 3, 2, 1, r.lit);
      chamf(x - 1, y + 5, w + 2, 6, LINE, 1);
      chamf(x, y + 6, w, 4, r.face, 1);
      px(x + 1, y + 6, w - 2, 1, r.lit); keyEdge(x + 2, y + 6, 5, 1, 0.16);
      px(x + 1, y + 9, w - 2, 1, r.ao);
      px(x + 2, y + 8, 1, 1, '#caa84a'); px(x + w - 3, y + 8, 1, 1, '#caa84a');
      chamf(x - 1, y, w + 2, 7, LINE, 1);
      chamf(x, y + 1, w, 5, r.top, 1);
      px(x + 1, y + 1, w - 2, 1, r.sheen); keyEdge(x + 1, y + 1, 4, 1, 0.26);
      px(x, y + 2, 1, 3, r.lit); px(x + w - 1, y + 2, 1, 3, r.dk); rimEdge(x + w - 1, y + 2, 1, 3, 0.20);
      px(x + 1, y + 5, w - 2, 1, shade(r.top, -0.18));
      px(x + 1, y + 2, w - 2, 3, '#1e120c'); px(x + 1, y + 2, w - 2, 1, '#140c08');   // lane well, ember-dark
      const dim = shade(c, -0.55), lc = on ? shade(c, 0.22) : shade(c, -0.12);
      px(x + 1, y + 2, 5, 1, dim); px(x + 1, y + 4, 5, 1, dim);   // two inputs
      px(x + 7, y + 3, 4, 1, dim);                                // the single out lane
      const per = on ? 1300 : 2200, t = (kit.now % per) / per;
      const held = t < 0.7;                                       // the barrier phase: both crates wait at the bar
      px(x + 6, y + 2, 1, 3, held ? lc : shade(c, -0.35));      // THE LATCH BAR — lit while holding, dark when dropped
      if (held) {
        const a = Math.min(1, t / 0.35), p1 = x + 1 + Math.floor(a * 4);   // crate 1 arrives first...
        px(p1, y + 2, 1, 1, '#ffc9a0'); bloom(p1, y + 2, 1, 1, c, 0.24);
        if (t > 0.3) { const b = Math.min(1, (t - 0.3) / 0.35), p2 = x + 1 + Math.floor(b * 4);   // ...crate 2 later
          px(p2, y + 4, 1, 1, '#ffc9a0'); bloom(p2, y + 4, 1, 1, c, 0.24); }
      } else {                                                    // bar down: ONE fat crate leaves
        const p = x + 7 + Math.floor(((t - 0.7) / 0.3) * 4);
        px(p, y + 3, 2, 1, '#ffc9a0'); bloom(p, y + 3, 2, 1, c, on ? 0.42 : 0.26);
      }
      px(x + w, y + 4, 2, 1, held ? dim : lc);                    // outlet tip
      px(x + 2, y + 7, 1, 1, held && blink(300, ph) ? '#ffc9a0' : shade(c, -0.5));   // WAITING lamp blinks while held
      if (on) glow(x, y + 1, w, 5, c, 0.10);
    };

    F.loop = (x, y, w, h, f) => {
      // LOOP gate (1x1, 2026-08-21) — the one legal way round: a crate re-enters the line upstream on the back
      // lane until its pass count hits the cap, then leaves on the done lane. Rebuilt from the splitter's deck
      // box (one in, two out — a gate IS a fork) with the filter's height trick: a COUNTER PILLAR standing on
      // the box whose tally lamps fill one per pass, so "how many times round" is readable from across the room.
      const r = RAMP.steel, on = !!(f && f.work), c = ACC.data, ph = (f && f.x) || 0;
      shadow2(x + 1, y + h - 1, w - 2);
      px(x + w - 1, y + 1, 3, 3, LINE); px(x + w, y + 2, 2, 1, r.face);      // done nozzle, east-high
      px(x + w - 1, y + 5, 3, 3, LINE); px(x + w, y + 6, 2, 1, r.face);      // back nozzle, east-low (the return)
      chamf(x - 1, y + 5, w + 2, 6, LINE, 1);
      chamf(x, y + 6, w, 4, r.face, 1);
      px(x + 1, y + 6, w - 2, 1, r.lit); keyEdge(x + 2, y + 6, 5, 1, 0.16);
      px(x + 1, y + 9, w - 2, 1, r.ao);
      px(x + 2, y + 8, 1, 1, '#caa84a'); px(x + w - 3, y + 8, 1, 1, '#caa84a');
      chamf(x - 1, y, w + 2, 7, LINE, 1);
      chamf(x, y + 1, w, 5, r.top, 1);
      px(x + 1, y + 1, w - 2, 1, r.sheen); keyEdge(x + 1, y + 1, 4, 1, 0.26);
      px(x, y + 2, 1, 3, r.lit); px(x + w - 1, y + 2, 1, 3, r.dk); rimEdge(x + w - 1, y + 2, 1, 3, 0.20);
      px(x + 1, y + 5, w - 2, 1, shade(r.top, -0.18));
      px(x + 1, y + 2, w - 2, 3, '#0c1a20'); px(x + 1, y + 2, w - 2, 1, '#08121a');   // cold lane well
      const dim = shade(c, -0.55), lc = on ? shade(c, 0.22) : shade(c, -0.12);
      px(x + 1, y + 3, 5, 1, dim);                                // trunk in
      px(x + 6, y + 2, 5, 1, dim); px(x + 6, y + 4, 5, 1, dim);   // done (high) and back (low)
      px(x + 6, y + 3, 1, 1, lc);                                 // the gate node
      // the moving idea: a packet rides in, takes the BACK lane N times, then the DONE lane once
      const per = on ? 640 : 1100, pass = Math.floor(kit.now / per) % 4, t = (kit.now % per) / per, last = pass === 3;
      const pxp = t < 0.5 ? x + 1 + Math.floor(t * 10) : x + 6 + Math.floor((t - 0.5) * 10);
      const pyp = t < 0.5 ? y + 3 : (last ? y + 2 : y + 4);
      px(pxp, pyp, 2, 1, '#bfefff'); bloom(pxp, pyp, 2, 1, c, on ? 0.40 : 0.24);
      px(x + w, y + 2, 2, 1, last && t >= 0.5 ? lc : dim); px(x + w, y + 6, 2, 1, !last && t >= 0.5 ? lc : dim);   // nozzle tips
      // COUNTER PILLAR — the silhouette that names it; collar ties it to the box so it can't float
      const dx0 = x + 3, dt = y - 6;
      px(x + 2, y, 8, 2, LINE); px(x + 3, y, 6, 1, shade(r.top, 0.10)); px(x + 3, y + 1, 6, 1, r.ao);   // collar
      chamf(dx0 - 1, dt - 1, 8, 9, LINE, 2);
      chamf(dx0, dt, 6, 7, r.face, 2);
      px(dx0 + 1, dt, 4, 1, r.top); keyEdge(dx0 + 1, dt, 3, 1, 0.28);
      px(dx0, dt + 2, 1, 4, r.lit); px(dx0 + 5, dt + 2, 1, 4, r.dk); rimEdge(dx0 + 5, dt + 2, 1, 4, 0.20);
      px(dx0 + 1, dt + 2, 4, 4, '#08141a');                       // tally window
      for (let i = 0; i < 4; i++) px(dx0 + 1 + i, dt + 4, 1, 1, i <= pass ? (i === 3 ? '#bfefff' : c) : shade(c, -0.62));   // one lamp per pass
      px(dx0 + 1 + pass, dt + 3, 1, 1, blink(260, ph) ? '#bfefff' : shade(c, -0.3));   // the pass in progress
      bloom(dx0 + 1, dt + 2, 4, 4, c, on ? 0.24 : 0.12);
    };

    F.bay = (x, y, w, h, f) => {
      /* v71 BAY (2x2) — upgrade pass. Anatomy unchanged: a berth between two hazard-banded GUIDE ARMS
         carrying a gantry NAMEPLATE, so the dock reads as a berth from across the room and the bound
         agent's name sits at eye level instead of being stencilled flat on the floor.
         ⛔ MATERIAL. MAT.steel instead of RAMP.steel — this is the prop a player looks at most, and it was
            the flattest of the three for the same reason: the old ramp's brightest stop is luma 110.
         ⛔ THE ARMS NEED FEET. A post that meets the pad with no flange floats; a 5px base plate with its
            own AO is what bolts it down, and it costs two rows.
         ⛔ THE PLATE IS A BEZEL. Corner bolts and a recessed screen well, so the name reads as displayed
            rather than painted on.
         ⛔ NAMEPLATE LIT = BOUND, DIM BARS = UNASSIGNED. That is the honesty contract of this prop and it
            is untouched: f.dockName is resolved LIVE by the caller from bodies/roster and never stored on
            the prop doc, so a rename repaints next frame. */
      const EDGE = '#141b21';
      const bound = !!(f && f.agentId), act = !!(f && f.work);
      const r = MAT.steel, c = bound ? '#5ad1b3' : '#3a464a';

      shadow2(x + 1, y + h - 1, w - 2);
      deckPlate(x - 1, y + h - 6, w + 2, 6);
      deckSocket(x + w + 1, y + h - 3, bound);
      px(x + w, y + h - 3, 1, 1, '#0e1418');
      for (const lx of [x + 2, x + w - 5]) {
        px(lx, y + h - 5, 3, 3, EDGE); px(lx, y + h - 5, 1, 3, r.lit); px(lx + 1, y + h - 5, 1, 3, r.dk);
        rimEdge(lx + 2, y + h - 5, 1, 2, 0.16);
      }
      underAO(x + 5, y + h - 5, w - 10, 2);

      /* ---- SOUTH FACE of the pad ---- */
      chamf(x - 1, y + h - 11, w + 2, 7, EDGE, 2);
      chamf(x, y + h - 10, w, 5, r.face, 2);
      px(x + 1, y + h - 10, w - 2, 1, r.lit); keyEdge(x + 2, y + h - 10, w - 5, 1, 0.18);
      px(x + 1, y + h - 9, w - 2, 1, r.mid);
      px(x, y + h - 8, 1, 3, r.lit); px(x + w - 1, y + h - 8, 1, 3, r.dk);
      rimEdge(x + w - 1, y + h - 8, 1, 3, 0.20);
      px(x + 1, y + h - 6, w - 2, 1, r.ao);
      for (let i = 0; i < 4; i++) {                                  // vent slots, with a lit sill each
        px(x + 4 + i * 4, y + h - 8, 2, 1, r.ao); px(x + 4 + i * 4, y + h - 7, 2, 1, r.dk);
      }

      /* ---- THE BERTH PAD ---- */
      chamf(x - 1, y + h - 20, w + 2, 10, EDGE, 2);
      chamf(x, y + h - 19, w, 8, r.top, 2);
      px(x + 2, y + h - 19, w - 4, 1, r.sheen); keyEdge(x + 2, y + h - 19, 8, 1, 0.28);
      px(x + 2, y + h - 18, w - 4, 1, r.hi);
      px(x, y + h - 17, 1, 5, r.lit); px(x + w - 1, y + h - 17, 1, 5, r.dk);
      rimEdge(x + w - 1, y + h - 17, 1, 5, 0.20);
      px(x + 2, y + h - 12, w - 4, 1, r.ao);
      wear(x + 2, y + h - 17, w - 4, 4, 3, shade(r.top, -0.10));

      /* ---- PAINTED BERTH BOX + centre-in chevron: work berths HERE ---- */
      const bx0 = x + 5, by0 = y + h - 17, bw = w - 10, bh = 5;
      for (let i = 0; i < bw; i += 2) { px(bx0 + i, by0, 1, 1, '#caa84a'); px(bx0 + i, by0 + bh - 1, 1, 1, '#caa84a'); }
      for (let j = 0; j < bh; j += 2) { px(bx0, by0 + j, 1, 1, '#caa84a'); px(bx0 + bw - 1, by0 + j, 1, 1, '#caa84a'); }
      px(x + (w >> 1) - 2, by0 + 1, 5, 1, c); px(x + (w >> 1), by0 + 2, 1, 2, c);
      if (act) bloom(bx0, by0, bw, bh, c, 0.22 + 0.10 * Math.sin(kit.now / 300));

      /* ---- GUIDE ARMS: hazard-banded posts on real base flanges, docking lamp at each head ---- */
      for (let s = 0; s < 2; s++) {
        const ax = s ? x + w - 5 : x + 1;
        px(ax - 2, y + 7, 8, 2, EDGE);                               // the base flange, bolting it down
        px(ax - 1, y + 7, 6, 1, r.mid); px(ax - 1, y + 8, 6, 1, r.dk);
        underAO(ax - 1, y + 8, 6, 1);
        px(ax - 1, y - 7, 6, 15, EDGE);
        px(ax, y - 6, 4, 13, r.face);
        px(ax, y - 6, 4, 1, r.sheen); keyEdge(ax, y - 6, 4, 1, 0.28);
        px(ax, y - 5, 1, 12, r.lit); px(ax + 3, y - 5, 1, 12, r.dk); rimEdge(ax + 3, y - 5, 1, 12, 0.18);
        for (let i = 0; i < 3; i++) {                                // hazard banding, with its own shading
          px(ax, y + 1 + i * 2, 4, 1, i % 2 ? '#caa84a' : shade(r.face, -0.42));
          if (i % 2) px(ax, y + 1 + i * 2, 2, 1, '#e6c86a');         // the band's own west highlight
        }
        px(ax + 1, y - 5, 2, 2, bound ? (blink(700, s) ? '#7df0c8' : shade(c, -0.5)) : '#2a2018');
        if (bound && blink(700, s)) bloom(ax + 1, y - 5, 2, 2, c, 0.30);
      }

      /* ---- GANTRY NAMEPLATE spanning the arms — ties the two posts into one silhouette ---- */
      px(x + 4, y - 4, w - 8, 10, EDGE);
      chamf(x + 5, y - 3, w - 10, 8, r.face, 1);
      px(x + 6, y - 3, w - 12, 1, r.sheen); keyEdge(x + 6, y - 3, 6, 1, 0.26);
      px(x + 6, y - 2, w - 12, 1, r.mid);
      px(x + 5, y + 4, w - 10, 1, r.ao);
      for (const bx of [x + 6, x + w - 7]) {                         // corner bolts on the bezel
        px(bx, y - 2, 1, 1, r.hi); px(bx, y + 3, 1, 1, r.dk);
      }
      inset(x + 7, y - 1, w - 14, 5, bound ? '#0e1c16' : '#101619');
      if (bound) {
        px(x + 8, y, w - 16, 1, '#1e3a2c');
        // The readable name is painted after room lighting by drawBayNames. Keep the
        // physical display lit here; baking tiny text into this sprite erased names.
        px(x + 8, y + 2, w - 16, 1, '#5ad1b3');
        bloom(x + 8, y, w - 16, 3, c, 0.10 + (act ? 0.10 : 0));
      } else {
        px(x + 9, y, w - 18, 1, '#2a3438'); px(x + 9, y + 2, w - 22, 1, '#232c30');   // dim UNASSIGNED bars
        px(x + w - 9, y + 3, 1, 1, blink(1500) ? '#ff9d2e' : '#33241a');              // waiting-for-an-agent amber
      }
    };

    F.vault = (x, y, w, h, f) => {
      /* v32 VAULT (3x2) — rebuilt AGAIN for VOLUME. v31 read as a flat box with a circle painted on it,
         and the difference against the uplink dish is the whole lesson:
         ⛔ GORGEOUS COMES FROM FORM, NOT FROM DETAIL. The dish works because its bowl runs a smooth
            gradient from shadow into light across a big surface. A face filled with one flat tone and
            then decorated is flat no matter how much decoration goes on it. EVERY large surface here
            gets a gradient across its depth.
         ⛔ A DOOR MUST BE THICK. The disc is a proud plug: a lit top-left rim, a dark under-rim, a cast
            shadow onto the frame below-right, and a recessed reveal it sits inside. That thickness is
            what makes it a pressure door instead of a drawn circle. */
      const r = EQUIPMENT, br = MAT.brass, on = !!(f && f.work);
      const base = y + h, cx = x + Math.round(w / 2) - 3, cy = y + 11, R = 9;

      shadow2(x + 2, base - 1, w - 4);
      deckPlate(x, base - 4, w, 4);
      deckSocket(x + w + 1, base - 3, on);

      /* ---- CARCASS: top plane we look down on, then a face that falls away in five bands ---- */
      px(x, y - 5, w, h + 5, r.ink);
      px(x + 1, y - 4, w - 2, 3, r.lit);                             // top plane, catching the ceiling
      px(x + 2, y - 4, 9, 1, r.hi);                                  // west-biased specular
      px(x + 1, y - 1, w - 2, 1, r.mid);                             // front edge of the top
      const bands = [r.face, r.face, r.top, r.top, r.face, r.face, r.dk, r.dk];
      for (let i = 0; i < bands.length; i++)
        px(x + 1, y + i * 2, w - 2, 2, bands[i]);                    // the face, gradient across its height
      px(x + 1, y, 1, h - 1, r.mid); px(x + w - 2, y, 1, h - 1, r.ao);
      px(x + 2, base - 4, w - 4, 1, r.ao);                           // plinth shadow
      px(x + 2, base - 5, w - 4, 1, r.mid);

      /* ---- HINGE COLUMN, west: three barrels with real top/bottom shading ---- */
      captiveBolt(x + w - 5, y + 1, r); captiveBolt(x + w - 5, base - 8, r);
      for (const hy of [y + 1, y + 9, y + 16]) {
        px(x - 3, hy, 4, 5, r.ink);
        px(x - 2, hy + 1, 3, 3, r.face);
        px(x - 2, hy + 1, 3, 1, r.lit);                              // barrel crown
        px(x - 2, hy + 3, 3, 1, r.ao);                               // and its underside
      }

      /* ---- THE DOOR: a thick proud plug in a recessed reveal ---- */
      for (let dy = -R - 3; dy <= R + 3; dy++) {
        for (let dx = -R - 3; dx <= R + 3; dx++) {
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d > R + 2.8) continue;
          const nl = (dx + dy * 1.15) / (R * 1.6);                   // -1 at top-left, +1 at bottom-right
          let c = null;
          if (d > R + 1.5) { if (dx + dy > 2) c = r.ao; }             // cast shadow, down-right only
          else if (d > R + 0.4) c = r.ao;                            // the reveal
          else if (d > R - 0.6) c = r.ink;                           // door edge
          else if (d > R - 2.4) c = nl < -0.42 ? r.hi : nl < -0.05 ? r.lit : nl < 0.4 ? r.mid : r.dk;   // thick rim
          else c = nl < -0.5 ? r.lit : nl < -0.1 ? r.mid : nl < 0.35 ? r.face : nl < 0.7 ? r.top : r.dk; // door face
          if (c) px(cx + dx, cy + dy, 1, 1, c);
        }
      }
      // BOLT RING — eight heads, each a lit crown over a dark seat
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4 + 0.39;
        const bxp = cx + Math.round(Math.cos(a) * (R - 3.6)), byp = cy + Math.round(Math.sin(a) * (R - 3.6));
        px(bxp, byp, 1, 1, br.hi); px(bxp, byp + 1, 1, 1, br.ao);
      }
      /* ---- HANDWHEEL: thick brass rim, four spokes, a hub with its own highlight ---- */
      /* ⛔ THIN RIM, OPEN CENTRE, THREE SPOKES — the same law the safe's wheel earned. A thick rim on a
         small radius leaves no hole and the whole thing renders as a brass blob; the HOLE is what makes
         it a handwheel. Four spokes at this size collide into a solid star, three stay countable. */
      const ang = kit.now / 5200, WR = 6.2;
      for (let dy = -WR - 1; dy <= WR + 1; dy++) for (let dx = -WR - 1; dx <= WR + 1; dx++) {
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d > WR + 0.6 || d < WR - 1.6) continue;
        const nl = (dx + dy * 1.1) / (WR * 1.9);
        px(cx + dx, cy + dy, 1, 1,
          d > WR - 0.1 ? br.ink : nl < -0.34 ? br.hi : nl < 0.02 ? br.mid : nl < 0.32 ? br.face : br.dk);
      }
      for (let k = 0; k < 3; k++) {
        const a = k * (Math.PI * 2 / 3) + ang;
        for (let t = 1; t <= WR - 1.5; t++) {
          const sxp = cx + Math.round(Math.cos(a) * t), syp = cy + Math.round(Math.sin(a) * t);
          px(sxp, syp, 1, 1, br.mid);
          if (t > 1) px(sxp, syp + 1, 1, 1, br.ao);
        }
      }
      px(cx - 1, cy - 1, 3, 3, br.ink); px(cx - 1, cy - 1, 2, 1, br.hi); px(cx, cy + 1, 1, 1, br.dk);

      /* ---- keypad + seal lamp on the frame, east ---- */
      const kx = x + w - 10;
      px(kx, y + 5, 8, 10, r.ink);
      px(kx + 1, y + 6, 6, 8, r.ao);
      px(kx + 1, y + 6, 6, 1, r.dk);
      for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++)
        px(kx + 2 + i * 2, y + 8 + j * 2, 1, 1, blink(520, i + j * 1.7) ? shade(ACC.work, -0.05) : '#1b2a24');
      px(kx + 1, y + 12, 6, 1, blink(900) ? ACC.work : shade(ACC.work, -0.62));
      if (on) {
        bloom(kx + 1, y + 12, 6, 1, ACC.work, 0.26);
        for (let dy = -R; dy <= R; dy++) {                           // hairline of light around the door seam
          const hw = Math.round(Math.sqrt(Math.max(0, R * R - dy * dy)));
          if (hw < 1) continue;
          px(cx - hw, cy + dy, 1, 1, shade(ACC.work, -0.35));
          px(cx + hw, cy + dy, 1, 1, shade(ACC.work, -0.55));
        }
        spill(x + 2, base - 5, w - 4, ACC.work, 0.10, 3);
      }
    };

    F.safe = (x, y, w, h, f) => {
      /* v41 STRONGBOX (1x2) — built to Andrew's reference (2026-08-16). Read top to bottom, the
         reference is a STACK OF FOUR DISTINCT PANELS on one carcass, not a door with fittings:
           cap  ->  recessed LED display  ->  louvred vent  ->  BIG concentric ring-lock  ->  indicator
         ⛔ THE LOCK IS THE HERO AND IT EATS THE WIDTH. Concentric rings around a hot glowing core, with
            four arc segments burning on the ring. A small dial on a big box is a grey locker; this one
            spans the whole carcass.
         ⛔ SIDE RAILS WITH BRACKET BLOCKS. Two vertical bars proud of the flanks, pinned at three
            points. They are what make it read as armoured rather than as a painted rectangle.
         ⛔ EACH PANEL IS RECESSED: dark well, lit lip above, contents inside. Four of those stacked is
            the whole composition — no panel repeats another's treatment.
         ⛔ Brass lives on the FEET only. */
      const r = EQUIPMENT, br = MAT.brass, on = !!(f && f.work);
      const base = y + h, top = y - 8;
      const G = ACC.work;
      const cx = x + Math.round(w / 2);

      shadow2(x + 1, base - 1, w - 2);
      deckPlate(x, base - 4, w, 4);
      deckSocket(x + w + 1, base - 3, on);

      /* ---- CAP: chamfered, proud, its own lit plane ---- */
      px(x + 1, top, w - 2, 1, r.ink);
      px(x, top + 1, w, 4, r.ink);
      px(x + 1, top + 1, w - 2, 2, r.lit);
      px(x + 2, top + 1, 4, 1, r.hi); captiveBolt(x + w - 4, top + 1, r);
      px(x + 1, top + 3, w - 2, 1, r.top);
      px(x + 1, top + 4, w - 2, 1, r.dk);

      /* ---- CARCASS ---- */
      const bTop = top + 5;
      px(x, bTop, w, base - bTop - 2, r.ink);
      panelFinish(x + 1, bTop, w - 2, base - bTop - 4, r);
      px(x + 1, bTop, 1, base - bTop - 4, r.mid);
      px(x + w - 2, bTop, 1, base - bTop - 4, r.dk);

      /* ---- SIDE RAILS: proud bars pinned at three points ---- */
      for (const rx of [x, x + w - 2]) {
        px(rx, bTop + 1, 2, base - bTop - 6, r.ink);
        px(rx, bTop + 2, 1, base - bTop - 8, rx === x ? r.mid : r.dk);
        for (const py2 of [bTop + 2, bTop + 11, base - 11]) {          // bracket blocks
          px(rx - 1, py2, 4, 3, r.ink);
          px(rx, py2 + 1, 2, 1, rx === x ? r.lit : r.face);
        }
      }

      /* ---- PANEL 1: recessed LED display ---- */
      const dY = bTop + 2;
      px(x + 3, dY, 6, 5, r.ink);
      px(x + 4, dY - 1, 4, 1, r.lit);                                  // lit lip above the well
      px(x + 4, dY + 1, 4, 3, r.ao);
      px(x + 4, dY + 1, 2, 2, on ? G : shade(G, -0.60));             // the big readout block
      for (let k = 0; k < 3; k++)
        px(x + 7, dY + 1 + k, 1, 1, blink(520, k * 1.4) ? G : shade(G, -0.68));
      if (on) bloom(x + 4, dY + 1, 4, 3, G, 0.20);

      /* ---- PANEL 2: louvred vent ---- */
      const vY = bTop + 8;
      px(x + 3, vY, 6, 6, r.ink);
      px(x + 4, vY - 1, 4, 1, r.mid);
      px(x + 4, vY + 1, 4, 4, r.ao);
      for (let k = 0; k < 2; k++) px(x + 4, vY + 1 + k * 2, 4, 1, r.dk);   // slats
      px(x + 4, vY + 2, 4, 1, r.face);

      /* ---- PANEL 3: THE RING-LOCK. Concentric rings, hot core, four burning arcs ---- */
      const ly = bTop + 18, R = 5.0;
      for (let dy = -R - 1; dy <= R + 1; dy++) for (let dx = -R - 1; dx <= R + 1; dx++) {
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d > R + 0.7) continue;
        const nl = (dx + dy * 1.1) / (R * 1.9);
        let c;
        if (d > R - 0.3) c = r.ink;                                    // outer ring
        else if (d > R - 1.3) c = nl < -0.3 ? r.lit : nl < 0.25 ? r.mid : r.dk;
        else if (d > R - 2.0) c = r.ao;                                // the groove between rings
        else if (d > R - 3.0) c = nl < -0.3 ? r.mid : nl < 0.25 ? r.face : r.dk;
        else if (d > R - 3.7) c = r.ink;
        else c = on ? shade(G, -0.34) : shade(G, -0.72);           // the lit well
        px(cx + dx, ly + dy, 1, 1, c);
      }
      if (on) {                                                        // four arcs burning on the ring
        for (let k = 0; k < 4; k++) {
          const a = k * (Math.PI / 2) + Math.PI / 4 + kit.now / 6000;
          for (let t = -0.34; t <= 0.34; t += 0.16) {
            const rr = R - 2.6;
            px(cx + Math.round(Math.cos(a + t) * rr), ly + Math.round(Math.sin(a + t) * rr), 1, 1, G);
          }
        }
      }
      px(cx - 1, ly - 1, 2, 2, on ? '#d6ffe8' : shade(G, -0.55));    // the hot core
      if (on) bloom(cx - 2, ly - 2, 4, 4, G, 0.34 + 0.10 * Math.sin(kit.now / 700));

      /* ---- PANEL 4: indicator strip ---- */
      const iY = base - 8;
      px(x + 3, iY, 6, 4, r.ink);
      px(x + 4, iY - 1, 4, 1, r.mid);
      px(x + 4, iY + 1, 4, 2, r.ao);
      for (let k = 0; k < 4; k++)
        px(x + 4 + k, iY + 1, 1, 1, blink(700, k * 1.2) ? G : shade(G, -0.68));
      if (on) { bloom(x + 4, iY + 1, 4, 1, G, 0.20); spill(x + 1, base - 5, w - 2, G, 0.14, 4); }

      /* ---- BRASS FEET ---- */
      px(x + 1, base - 3, w - 2, 1, r.dk);
      px(x, base - 2, 4, 2, r.ink); px(x + w - 4, base - 2, 4, 2, r.ink);
      px(x + 1, base - 2, 2, 1, br.mid); px(x + w - 3, base - 2, 2, 1, br.mid);
      px(x + 1, base - 1, 2, 1, br.dk); px(x + w - 3, base - 1, 2, 1, br.dk);
    };

    F.core = (x,y,w,h,f) => {
      // Armoured memory cartridge: a faceted central chamber clamped between cooling crowns.
      const r=EQUIPMENT,b=INSTRUMENT,M=ACC.mem,on=!!(f&&f.work),base=y+h;
      shadow2(x+1,base-1,w-2);deckPlate(x,base-4,w,4);deckSocket(x+w+1,base-3,on);
      // Flared upper and lower collars establish a waist around the protected glass.
      chamf(x,y-7,12,6,b.ink,2);px(x+2,y-6,8,2,r.top);px(x+3,y-6,5,1,r.lit);
      for(let i=0;i<3;i++){px(x+2+i*3,y-4,2,2,b.ao);px(x+2+i*3,y-4,2,1,r.mid);}
      chamf(x+1,y-1,10,17,b.ink,2);
      // Broad chamber with dark edges and a narrow reflection, not a flat luminous stripe.
      px(x+3,y,6,14,shade(M,on?-0.50:-0.78));
      px(x+4,y,4,14,shade(M,on?-0.24:-0.64));
      px(x+4,y+1,1,11,on?'#b1a0cd':'#665c7b');
      px(x+7,y+1,1,12,shade(M,-0.62));
      // Three separate memory wafers float inside the chamber; movement is tied to work.
      const phase=on?Math.floor(kit.now/400)%3:0;
      for(let k=0;k<3;k++){const yy=y+3+k*4;px(x+4,yy,4,2,shade(M,on?0.02:-0.45));px(x+4,yy,3,1,on&&k===phase?'#eddfff':shade(M,-0.16));}
      // External ribs remain metal and interrupt the silhouette beside the glass.
      for(const yy of [y+1,y+6,y+11]){
        px(x,yy,3,3,b.ink);px(x,yy,2,1,r.mid);px(x+1,yy+1,1,2,r.face);
        px(x+9,yy,3,3,b.ink);px(x+10,yy,2,1,r.face);px(x+10,yy+1,1,2,r.dk);
      }
      px(x+2,y-1,2,2,r.mid);px(x+8,y-1,2,2,r.face);
      chamf(x,y+16,12,6,b.ink,1);panelFinish(x+1,y+17,10,4,r);
      for(let i=0;i<3;i++){px(x+3+i*2,y+18,1,2,b.ao);}
      captiveBolt(x+1,base-3,r);captiveBolt(x+9,base-3,r);
      if(on){bloom(x+4,y+2,4,11,M,0.12);spill(x+3,base-3,6,M,0.12,3);}
    };
    F.shelf = (x, y, w, h, f) => {
      /* v41 STORAGE RACK (4x1) — PROJECTION FIXED and SHORTENED (2026-08-17).
         v40's vocabulary is kept exactly — asymmetric silhouette (wide well west, ONE tall emissive
         channel east), brass shoulder bands, vented plinth, bolted deck plate and floor socket — but
         two things about it were wrong:
         ⛔ IT WAS A FRONT ELEVATION. Five rows of "cap" that were all face and no top, 1px shelf
            boards, and contents whose tops were single lines: the picture you get standing in front of
            a rack. Same defect the bookshelf and the fish tank were rebuilt for — AT EYE LEVEL EVERY
            HORIZONTAL IS A 1px LINE, FROM ABOVE EVERY HORIZONTAL IS A PLANE.
         ⛔ IT WAS TOO TALL. 38 rows over a 12px-deep footprint made it the tallest thing in any room
            it landed in and it read as a wall; 26 reads as a rack.
         The contents stay STATION HARDWARE — cases, collared canisters, drive units, cartridges, all
         of them countable steel — but every one now carries a lit TOP, standing on the far edge of a
         board whose own top surface shows in front of it. ⛔ Binders were tried here and cut: coloured
         book spines turn a bolted equipment rack into library furniture, and this prop is FILES the
         capability, not files the stationery. */
      const r = EQUIPMENT, br = MAT.brass, on = !!(f && f.work);
      const base = y + h, top = base - 26;
      const G = ACC.work;
      /* the row budget: top+0..4 cap top plane · +5 cap face · +6 the well's ceiling
         +7..11 upper bay · +12..13 board top plane · +14 board edge · +15..19 lower bay
         +20..21 vented plinth · then the deck plate carries the last 4 rows to the floor */
      const CAP = top, BODY = top + 7, BRD = top + 12, LOW = top + 15, PL = top + 20;

      shadow2(x + 2, base - 1, w - 4);
      deckPlate(x + 1, base - 4, w - 2, 4);
      deckSocket(x + w + 1, base - 3, on);

      /* ---- THE CAP, as a PLANE we look down onto: 5 rows ramping far->near, keyed down the WEST rail.
              ⛔ the far row is inset 1px or its lit corner sits outside the contour and the whole cap
              reads as a lid laid on the rack. ---- */
      px(x, CAP, w, 6, r.ink);
      for (let j = 0; j < 5; j++) {
        const i = j ? 1 : 2;
        px(x + i, CAP + j, w - i * 2, 1, j === 4 ? r.mid : shade(r.face, -0.10 + j * 0.06));
      }
      px(x + 2, CAP + 1, 2, 4, r.mid);                                 // WEST RAIL, end to end
      px(x + w - 3, CAP + 1, 1, 4, r.dk); rimEdge(x + w - 3, CAP + 1, 1, 4, 0.16);
      px(x + 5, CAP + 2, w - 22, 1, shade(r.face, 0.16));            // ONE seam across the plane, not grain
      px(x + 2, CAP + 4, w - 4, 1, r.lit);                             // the front nosing takes the strip
      px(x + 1, CAP + 5, w - 2, 1, r.mid);                             // and the cap's own short FACE
      px(x + 6, CAP + 5, w - 18, 1, on ? G : shade(G, -0.62));       // indicator strip, on the face
      if (on) bloom(x + 6, CAP + 5, w - 18, 1, G, 0.20);
      px(x + 1, CAP + 6, w - 2, 1, r.ao);                              // its underside, occluding the well

      /* ---- BODY ---- */
      px(x, BODY, w, base - BODY - 4, r.ink);
      px(x + 1, BODY, w - 2, base - BODY - 5, r.face);
      px(x + 1, BODY, 1, base - BODY - 5, r.mid);
      px(x + w - 2, BODY, 1, base - BODY - 5, r.dk);
      px(x + 1, BODY, 4, 1, br.mid); px(x + w - 5, BODY, 4, 1, br.ao);   // brass shoulder bands

      /* ---- THE WELL: three walls, so it is a box and not a black rectangle ---- */
      const wX = x + 2, wW = w - 12;
      px(wX, BODY, wW, PL - BODY, r.ao);
      px(wX, BODY, wW, 1, '#0a0e11');                                  // the cap's shadow, cast down
      px(wX, BODY, 1, PL - BODY, shade(r.ao, 0.22));                 // west inner return, lit
      px(wX + wW - 1, BODY, 1, PL - BODY, shade(r.ao, -0.30));       // east inner return, in shade

      /* ---- UPPER BAY: a latched case, two collared canisters, a drive unit ---- */
      px(wX + 2, BRD - 6, 9, 6, r.ink);
      px(wX + 3, BRD - 6, 7, 1, r.lit);                                // the case's own TOP, not a line
      px(wX + 3, BRD - 5, 7, 4, r.top);
      px(wX + 3, BRD - 3, 7, 1, r.mid); px(wX + 5, BRD - 2, 3, 1, r.hi);
      for (const cxi of [wX + 13, wX + 17]) {
        px(cxi, BRD - 7, 3, 7, r.ink);
        px(cxi, BRD - 7, 3, 1, r.lit);                                 // the cap, which is what you see from above
        px(cxi + 1, BRD - 6, 1, 6, r.top);
        px(cxi + 1, BRD - 4, 1, 1, br.mid);                            // brass collar
      }
      px(wX + 22, BRD - 6, 11, 6, r.ink);
      px(wX + 23, BRD - 6, 9, 1, r.lit);                               // the drive unit's TOP
      px(wX + 23, BRD - 5, 9, 4, r.top);
      px(wX + 24, BRD - 3, 3, 1, r.hi);
      px(wX + 30, BRD - 3, 1, 1, blink(420) ? G : shade(G, -0.66));

      /* ---- THE BOARD: 2 rows of TOP SURFACE with the binders standing on its far edge ---- */
      px(wX, BRD, wW, 2, r.face);
      px(wX, BRD, wW, 1, shade(r.face, 0.10)); px(wX + 1, BRD + 1, wW - 2, 1, r.mid);
      px(wX, BRD, 1, 2, r.lit); keyEdge(wX, BRD, 1, 2, 0.16);          // keyed down the west rail again
      px(wX + wW - 1, BRD, 1, 2, r.dk);
      px(wX, BRD + 2, wW, 1, '#080b0e');                               // the board's own thickness

      /* ---- LOWER BAY: a flight case lying flat, cartridges, a comms module ---- */
      px(wX + 2, LOW + 1, 11, 4, r.ink);
      px(wX + 3, LOW + 1, 9, 2, r.top);                                // its lid, seen from above
      px(wX + 3, LOW + 1, 9, 1, r.lit);
      px(wX + 3, LOW + 3, 9, 1, r.mid);
      for (const lx of [wX + 4, wX + 10]) { px(lx, LOW + 3, 2, 2, r.mid); px(lx, LOW + 3, 2, 1, r.hi); }
      for (let k = 0; k < 3; k++) {                                    // cartridges, each with a lit top
        const cx0 = wX + 15 + k * 3;
        px(cx0, LOW, 3, 5, r.ink);
        px(cx0 + 1, LOW, 1, 1, r.lit);
        px(cx0 + 1, LOW + 1, 1, 4, k === 3 ? r.face : r.top);
      }
      px(wX + 25, PL - 5, 9, 5, r.ink);
      px(wX + 26, PL - 5, 7, 1, r.lit);                                // the module's TOP
      px(wX + 26, PL - 4, 7, 3, r.top);
      px(wX + 27, PL - 2, 5, 1, r.mid);
      px(wX + 32, PL - 4, 1, 1, blink(760) ? G : shade(G, -0.66));

      /* ---- RIGHT COLUMN: one tall glowing channel ---- */
      const chX = x + w - 8;
      px(chX, BODY, 5, PL - BODY, r.ao);
      px(chX + 2, BODY + 1, 1, PL - BODY - 2, on ? G : shade(G, -0.70));
      if (on) {
        px(chX + 2, BODY + 4, 1, 5, '#d6ffe8');
        bloom(chX + 1, BODY + 2, 3, PL - BODY - 4, G, 0.13);
        spill(x + 2, base - 5, w - 4, G, 0.12, 4);
      }
      px(chX + 1, BODY, 1, PL - BODY, r.mid);
      for (let k = 0; k < 3; k++) px(chX + 3, BODY + 3 + k * 4, 1, 2, r.dk);   // housing ticks

      /* ---- VENTED PLINTH + FEET ---- */
      px(wX, PL, 14, 4, r.ink);
      px(wX + 1, PL, 12, 1, r.mid);                                    // the plinth's own top, lit
      px(wX + 1, PL + 1, 12, 2, r.top);
      for (let ry = 0; ry < 2; ry++) for (let rx = 0; rx < 5; rx++)
        px(wX + 3 + rx * 2, PL + 1 + ry, 1, 1, r.ao);
      px(x + 1, base - 3, w - 2, 1, r.mid); px(x + 1, base - 2, w - 2, 1, r.ao);
      px(x, base - 2, 5, 2, r.ink); px(x + w - 5, base - 2, 5, 2, r.ink);
      px(x + 1, base - 2, 3, 1, r.mid); px(x + w - 4, base - 2, 3, 1, r.mid);
    };
    F.bridge_relaystack = (x, y, w, h, f) => {
      /* v44 RELAY STACK (1x2) — the third MEMORY silhouette. Core is a sealed glass column; this is the
         OPPOSITE: an OPEN patch frame of horizontal contact combs you can see straight through.
         ⛔ COUNTABLE TEETH ARE THE WHOLE IDEA. Five combs, each a dark slot with pins you could count,
            and real deck visible between the frame's uprights. Sealed = core, open = relay; that pair
            is what stops two 1x2 violet props reading as the same object.
         ⛔ ONE PATCH LEAD hanging off the frame does more than any amount of surface detail — it is the
            only thing on the prop that is not a straight line, and the eye goes to it. */
      const r = EQUIPMENT, br = MAT.brass, on = !!(f && f.work);
      const base = y + h, top = y - 8;
      const M = ACC.mem, D = ACC.data;

      shadow2(x + 1, base - 1, w - 2);
      deckPlate(x, base - 4, w, 4);
      deckSocket(x + w + 1, base - 3, on);

      /* ---- CAP ---- */
      px(x + 1, top, w - 2, 1, r.ink);
      px(x, top + 1, w, 4, r.ink);
      px(x + 1, top + 1, w - 2, 2, r.lit);
      px(x + 2, top + 1, 4, 1, r.hi);
      px(x + 1, top + 3, w - 2, 1, r.top);
      px(x + 1, top + 4, w - 2, 1, r.dk);
      px(x + 4, top + 3, 4, 1, on ? M : shade(M, -0.62));
      if (on) bloom(x + 4, top + 3, 4, 1, M, 0.20);

      /* ---- OPEN FRAME: two uprights, deck visible between the combs ---- */
      const fTop = top + 6, fBot = base - 9;
      for (const rx of [x + 1, x + w - 3]) {
        px(rx, fTop - 1, 2, fBot - fTop + 2, r.ink);
        px(rx, fTop, 1, fBot - fTop, rx === x + 1 ? r.lit : r.dk);
        px(rx + 1, fTop, 1, fBot - fTop, rx === x + 1 ? r.face : r.ao);
      }

      /* ---- FIVE CONTACT COMBS: dark slot, countable pins, one indicator each ---- */
      for (let k = 0; k < 5; k++) {
        const cy0 = fTop + 1 + k * 3;
        px(x + 3, cy0 - 1, w - 6, 1, r.mid);                        // lit sill above the slot
        px(x + 3, cy0, w - 6, 2, r.ao);                             // the slot itself
        for (let i = 0; i < 5; i++)                                 // the pins — countable
          px(x + 4 + i, cy0, 1, 1, i % 2 ? r.lit : r.face);
        px(x + w - 4, cy0, 1, 1, blink(380 + k * 140, k) ? D : shade(D, -0.70));
        if (on) bloom(x + w - 4, cy0, 1, 1, D, 0.18);
      }

      /* ---- ONE PATCH LEAD looping off the frame — the only curve on the prop ---- */
      const lx = x + w - 3, ly = fTop + 4;
      for (let t = 0; t <= 8; t++) {
        const a = (t / 8) * Math.PI;
        px(lx + Math.round(Math.sin(a) * 3), ly + t, 1, 1, r.ink);
      }
      px(lx + 2, ly + 8, 2, 2, r.ink); px(lx + 2, ly + 8, 1, 1, on ? D : shade(D, -0.6));

      /* ---- BASE: vented, dot grid ---- */
      const vy = base - 9;
      px(x + 1, vy, w - 2, 6, r.ink);
      px(x + 2, vy + 1, w - 4, 4, r.face);
      px(x + 2, vy + 1, w - 4, 1, r.mid);
      px(x + 2, vy + 1, 1, 4, r.top); px(x + w - 3, vy + 1, 1, 4, r.dk);
      for (let ry = 0; ry < 2; ry++) for (let rx = 0; rx < 3; rx++)
        px(x + 3 + rx * 2, vy + 3 + ry, 1, 1, r.ao);
      px(x + 2, base - 3, w - 4, 1, r.ao);
      if (on) spill(x + 1, base - 5, w - 2, M, 0.12, 3);

      /* ---- BRASS FEET ---- */
      px(x, base - 2, 4, 2, r.ink); px(x + w - 4, base - 2, 4, 2, r.ink);
      px(x + 1, base - 2, 2, 1, br.mid); px(x + w - 3, base - 2, 2, 1, br.mid);
    };
    F.comms_dish = (x, y, w, h, f) => {
      /* v30 UPLINK DISH (2x2) — rebuilt again, and the lesson from v29 is the whole design:
         ⛔ A DISH READS BY ITS TILT. Drawn as an upright ellipse it is a plate, or worse a grey blob —
            v29 proved that even with correct concave shading. What says "dish" is an aperture aimed
            somewhere: a circle foreshortened along a TILTED axis, so you see into the bowl.
         ⛔ RIBS ARE NOISE AT THIS SIZE. v29's six radials read as cracks. The bowl is described by its
            shading gradient and its rim, nothing else.
         ⛔ The bowl is CONCAVE, so its lighting inverts: the interior wall nearest the light sits in
            shadow and the FAR wall catches it. The bright arc lives on the rim, on the lit side only.
         The bowl is rasterised per pixel through a rotated ellipse test, so every edge lands on the
         world grid — canvas arcs antialias into mud at 24px. */
      const r = EQUIPMENT, b = INSTRUMENT, active = !!(f && f.work);
      const cx = x + Math.round(w / 2), cy = y + 9;
      const RX = 10, RY = 7, A = -0.62;                             // aperture radii + tilt (aimed up-west)
      const ca = Math.cos(A), sa = Math.sin(A);

      shadow2(x + 2, y + h - 1, w - 4);
      deckPlate(x + 3, y + h - 5, w - 6, 5);
      deckSocket(x + 2, y + h - 3, active);

      /* ---- MOUNT: geared pedestal, widest at the deck ---- */
      const bx = cx - 5, by = y + 16;
      px(bx - 2, by + 5, 14, 3, r.ink);                             // splayed foot
      px(bx - 1, by + 6, 12, 1, r.face); px(bx - 1, by + 6, 4, 1, r.mid);
      px(bx, by, 10, 6, r.ink);                                     // pedestal body
      panelFinish(bx + 1, by + 1, 8, 4, r);
      px(bx + 1, by + 1, 8, 1, r.mid);
      px(bx + 1, by + 1, 1, 4, r.top); px(bx + 8, by + 1, 1, 4, r.dk);
      px(bx + 2, by + 3, 6, 1, r.ao); px(bx + 2, by + 2, 6, 1, r.top);
      px(bx + 3, by + 3, 1, 1, active ? ACC.data : shade(ACC.data, -0.6));
      px(bx - 1, by - 2, 12, 2, r.ink);                             // azimuth gear
      px(bx, by - 1, 10, 1, r.mid);
      for (let i = 0; i < 5; i++) px(bx + 1 + i * 2, by - 2, 1, 1, r.lit);
      px(cx - 2, y + 12, 4, 5, r.ink);                              // elevation post up to the bowl
      px(cx - 1, y + 12, 1, 5, r.mid); px(cx, y + 12, 1, 5, r.face);

      /* ---- THE BOWL: one rotated ellipse, tested per pixel ---- */
      for (let dy = -RY - 3; dy <= RY + 3; dy++) {
        for (let dx = -RX - 3; dx <= RX + 3; dx++) {
          const u = (dx * ca + dy * sa) / RX;                       // along the aperture
          const v = (-dx * sa + dy * ca) / RY;                      // across it — the foreshortened axis
          const d = u * u + v * v;
          if (d > 1.14) continue;
          let c;
          if (d > 1.0) c = r.ink;                                   // hard outline
          else if (d > 0.74) {
            // RIM BAND — bright where it faces the ceiling strip, falling away on the far side
            c = v < -0.45 ? r.lit : v < 0.1 ? r.mid : v < 0.62 ? r.face : r.dk;
            if (v < -0.7 && u > -0.4 && u < 0.45) c = r.hi;         // one specular chip on the crown
          } else {
            // INTERIOR — inverted: the near wall is shadow, the far wall takes the light
            c = v < -0.25 ? r.ao : v < 0.18 ? r.dk : v < 0.58 ? r.face : r.top;
          }
          px(cx + dx, cy + dy, 1, 1, c);
        }
      }

      /* ---- FEED HORN on ONE arm off the rim — three struts turned into a scribble at this size ---- */
      const fx = cx + Math.round(-sa * RY * 0.10), fy = cy + Math.round(ca * RY * 0.10);
      const ax0 = cx + Math.round(ca * RX * 0.92), ay0 = cy + Math.round(sa * RX * 0.92);
      const steps = Math.max(Math.abs(fx - ax0), Math.abs(fy - ay0), 1);
      for (let i = 0; i <= steps; i++)
        px(Math.round(ax0 + (fx - ax0) * i / steps), Math.round(ay0 + (fy - ay0) * i / steps), 1, 1, b.ink);
      px(fx - 2, fy - 2, 4, 4, b.ink);
      px(fx - 1, fy - 1, 2, 2, b.face); px(fx - 1, fy - 1, 2, 1, b.lit);
      px(fx, fy, 1, 1, active ? '#c7f4ff' : ACC.data);
      bloom(fx, fy, 1, 1, ACC.data, (active ? 0.40 : 0.16) * (0.45 + 0.55 * Math.max(0, Math.sin(kit.now / 750))));

      /* ---- ACTIVE: signal breaking outward along the aim ---- */
      if (active) {
        kit.ctx.save(); kit.ctx.lineWidth = 1; kit.ctx.strokeStyle = ACC.data;
        for (let k = 0; k < 3; k++) {
          const t = ((kit.now / 950) + k / 3) % 1;
          kit.ctx.globalAlpha = 0.38 * (1 - t) * (1 - t);
          kit.ctx.beginPath(); kit.ctx.arc(fx, fy, 5 + t * 17, A - 1.15, A + 0.35); kit.ctx.stroke();
        }
        kit.ctx.restore();
      }
    };
    F.comms_uplink = (x, y, w, h, f) => {
      /* v30 UPLINK MAST (2x2) — rebuilt. Three props grant WEB and they must differ in SILHOUETTE, not
         trim: the dish is a reflector, this is a LATTICE MAST, the beacon is a lamp stack.
         ⛔ A LATTICE ONLY READS IF YOU CAN SEE THROUGH IT. Two thin uprights, cross bracing, and real
            deck in every gap. A filled taper is a traffic cone.
         ⛔ The bracing has to be a consistent zig-zag, not random struts — the eye reads the RHYTHM as
            structure. Break the rhythm and it is scaffolding that fell over. */
      const r = EQUIPMENT, active = !!(f && f.work);
      const cx = x + Math.round(w / 2), base = y + h;

      shadow2(x + 3, base - 1, w - 6);
      deckPlate(x + 3, base - 5, w - 6, 5);
      deckSocket(x + 2, base - 3, active);

      /* ---- equipment box at the foot: this is where the electronics live ---- */
      const bx = cx - 6, by = base - 10;
      px(bx, by, 12, 8, r.ink);
      panelFinish(bx + 1, by + 1, 10, 6, r);
      px(bx + 1, by + 1, 10, 1, r.mid);                             // top plane
      px(bx + 1, by + 1, 1, 6, r.top); px(bx + 10, by + 1, 1, 6, r.dk);
      for (let i = 0; i < 3; i++) px(bx + 2, by + 3 + i, 5, 1, i % 2 ? r.dk : r.ao);   // louvres
      px(bx + 8, by + 3, 2, 2, r.ao);                               // meter window
      px(bx + 8, by + 3, 2, 1, active ? ACC.data : shade(ACC.data, -0.62));
      px(bx + 2, by + 6, 8, 1, r.dk);

      /* ---- THE MAST: two uprights with zig-zag bracing, deck visible between ---- */
      const mTop = y - 7, mBot = by;
      const legL = cx - 4, legR = cx + 3;
      for (const lx of [legL, legR]) {
        px(lx, mTop + 2, 1, mBot - mTop - 2, r.ink);
        px(lx, mTop + 2, 1, mBot - mTop - 2, lx === legL ? r.mid : r.dk);
      }
      // zig-zag bracing — one diagonal per 3 rows, alternating direction
      for (let row = 0, n = 0; mTop + 3 + row < mBot - 1; row += 3, n++) {
        const y0 = mTop + 3 + row, y1 = Math.min(y0 + 3, mBot - 1);
        const span = legR - legL;
        for (let s2 = 0; s2 <= span; s2++) {
          const t = s2 / span;
          const yy = Math.round(n % 2 ? y1 - t * (y1 - y0) : y0 + t * (y1 - y0));
          px(legL + s2, yy, 1, 1, r.face);
        }
        px(legL, y0, span + 1, 1, r.dk);                            // horizontal tie at each bay
      }

      /* ---- the ARRAY on top: stacked dipole bars, widest at the bottom ---- */
      px(cx - 1, mTop - 3, 3, 6, r.ink);
      px(cx, mTop - 3, 1, 6, r.mid);
      for (let i = 0; i < 3; i++) {
        const bw2 = 9 - i * 2, byy = mTop - 2 + i * 2;
        px(cx - (bw2 >> 1), byy, bw2, 1, r.ink);
        px(cx - (bw2 >> 1) + 1, byy, bw2 - 2, 1, i === 0 ? r.lit : r.mid);
      }
      px(cx, mTop - 4, 1, 1, active ? '#c7f4ff' : ACC.data);        // strobe at the tip
      bloom(cx, mTop - 4, 1, 1, ACC.data, (active ? 0.44 : 0.16) * (0.4 + 0.6 * Math.max(0, Math.sin(kit.now / 620))));

      if (active) {                                                 // transmit: rings off the tip
        kit.ctx.save(); kit.ctx.lineWidth = 1; kit.ctx.strokeStyle = ACC.data;
        for (let k = 0; k < 3; k++) {
          const t = ((kit.now / 1050) + k / 3) % 1;
          kit.ctx.globalAlpha = 0.34 * (1 - t) * (1 - t);
          kit.ctx.beginPath(); kit.ctx.arc(cx, mTop - 4, 3 + t * 15, -2.6, -0.5); kit.ctx.stroke();
        }
        kit.ctx.restore();
      }
    };
    F.comms_beacon = (x, y, w, h, f) => {
      /* v30 BEACON (1x2) — rebuilt as a FRESNEL LAMP STACK, the third WEB silhouette. Dish = a
         reflector, uplink = a lattice mast, this = a squat lighthouse: heavy base, a glass drum, a
         vented cap. Nothing about it is mast-shaped or dish-shaped.
         ⛔ THE DRUM IS THE WHOLE PROP — a fresnel lens is horizontal RIDGES, and those ridges are the
            one thing that says "lens" rather than "window". They must alternate hard: a bright ridge
            against a near-black groove, or at 12px wide it is a grey box with a light in it.
         ⛔ HEAT LIVES WHERE THE HEAT IS — the glow belongs INSIDE the drum, not washed over the casing.
            A beacon glowing through its own metal is a lamp shaped like a beacon. */
      const r = EQUIPMENT, active = !!(f && f.work);
      const cx = x + Math.round(w / 2), base = y + h;
      const G = ACC.data;

      shadow2(x + 1, base - 1, w - 2);
      deckPlate(x, base - 5, w, 5);
      deckSocket(x + w + 1, base - 3, active);

      /* ---- BASE: widest at the deck, stepped in twice ---- */
      px(x, base - 8, w, 8, r.ink);
      panelFinish(x + 1, base - 7, w - 2, 6, r);
      px(x + 1, base - 7, w - 2, 1, r.mid);
      px(x + 1, base - 7, 1, 6, r.top); px(x + w - 2, base - 7, 1, 6, r.dk);
      px(x + 2, base - 5, w - 4, 1, r.ao); px(x + 2, base - 6, w - 4, 1, r.mid);   // service seam
      px(x + 3, base - 3, 2, 1, active ? ACC.work : shade(ACC.work, -0.62));     // power lamp
      px(x + 1, base - 9, w - 2, 2, r.ink);                         // collar under the drum
      px(x + 2, base - 8, w - 4, 1, r.lit);

      /* ---- THE DRUM: a stack of fresnel ridges, hard alternating ---- */
      const dTop = y + 3, dBot = base - 9, dx0 = x + 1, dw = w - 2;
      px(dx0 - 1, dTop - 1, dw + 2, dBot - dTop + 1, r.ink);        // drum cage
      for (let yy = dTop, i = 0; yy < dBot; yy++, i++) {
        const lit = i % 2 === 0;
        if (lit) {
          px(dx0, yy, dw, 1, active ? G : shade(G, -0.66));       // the ridge itself
          px(dx0 + 1, yy, 2, 1, active ? '#d6f7ff' : shade(G, -0.42));   // west end catches hardest
        } else {
          px(dx0, yy, dw, 1, active ? shade(G, -0.72) : '#0d1418');      // the groove between ridges
        }
      }
      px(dx0, dTop, 1, dBot - dTop, r.ink);                         // cage uprights, drawn OVER the glass
      px(dx0 + dw - 1, dTop, 1, dBot - dTop, r.ink);
      if (active) {
        bloom(dx0, dTop + 1, dw, dBot - dTop - 2, G, 0.20 + 0.10 * Math.sin(kit.now / 700));
        spill(x, dBot, w, G, 0.16, 4);                              // light pools down onto the base
      }

      /* ---- CAP: vented, and wider than the drum so the stack steps OUT at the top ---- */
      px(x, y, w, 4, r.ink);
      px(x + 1, y + 1, w - 2, 2, r.face);
      px(x + 1, y + 1, w - 2, 1, r.lit);
      px(x + 2, y + 1, 3, 1, r.hi);                                 // one specular chip
      for (let i = 0; i < 3; i++) px(x + 2 + i * 3, y + 2, 2, 1, r.ao);   // exhaust slots
      px(cx - 1, y - 2, 2, 2, r.ink); px(cx - 1, y - 2, 1, 2, r.mid);     // finial
    };
    F.connector_portal = (x,y,w,h,f) => {
      // Patch cabinet: three recessed sockets, removable plugs and a separate cable spine.
      // Connector state remains the only source for status light and activity.
      const r=EQUIPMENT,b=INSTRUMENT,base=y+h;
      const bound=!!(f&&f.bound), state=(f&&f.state)||'unbound';
      const online=bound&&state==='online', error=state==='error', fired=!!(f&&f.fired);
      const signal=error?ACC.alert:online?ACC.data:bound?shade(ACC.flow,-0.5):b.dk;
      shadow2(x+1,base-1,w-2);deckPlate(x,base-4,w,4);deckSocket(x+w+1,base-3,online);
      // Asymmetric carcass: socket bank on the left, narrower cable return on the right.
      chamf(x,y-7,9,28,b.ink,1);panelFinish(x+1,y-6,7,26,b);
      px(x+1,y-7,6,2,r.top);px(x+2,y-7,4,1,r.lit);
      px(x+9,y-3,3,24,b.ink);px(x+10,y-2,1,21,r.face);
      px(x+2,y-4,4,2,b.ao);px(x+2,y-4,3,1,signal);
      for(let k=0;k<3;k++){
        const sy=y+k*6;
        // Raised rectangular bezel surrounds a black socket, with a protruding plug body.
        px(x+1,sy,7,5,r.ink);px(x+1,sy,7,1,r.mid);px(x+2,sy+1,5,3,b.ao);
        px(x+3,sy+2,3,2,r.face);px(x+3,sy+2,3,1,r.lit);px(x+5,sy+3,2,1,r.dk);
        px(x+7,sy+3,3,1,b.ink);px(x+9,sy+3,1,3,r.dk);
        px(x+10,sy+4,1,2,r.mid); // strain-relief collar on the cable spine
        px(x+2,sy+3,1,1,online?shade(ACC.data,-0.2):b.dk);
      }
      px(x+2,y+18,5,2,r.ao);px(x+2,y+18,5,1,r.face);
      captiveBolt(x+1,base-3,r);captiveBolt(x+8,base-3,r);
      if(online&&fired){px(x+2,y-4,4,1,'#dcfaff');bloom(x+2,y-4,4,1,ACC.data,0.16);}
    };
    /* PLUGIN TERMINAL (plugin extensions, 2026-09-29): a standing display that IS a plugin in the world — its tools for
       the room's agent, its window on a click. It wears the DISPATCH PYLON's finished art (catalog artId) rather than
       inventing new art; the catalog row, the capability and the binding are what make it a terminal. */
    F.plugin_terminal = (x, y, w, h, f) => F.bridge_dispatch_pylon(x, y, w, h, f);
    F.workbench = (x, y, w, h, f) => {
      /* v45 WORKBENCH (2x1) — TERMINAL: shell.exec + verify.run. It is the one COMPUTE-adjacent prop
         with NO chair and NO screen-on-a-stand, because you STAND at it and work with your hands.
         ⛔ NO CHAIR IS THE SILHOUETTE. Six workstations in the catalog all have a seat behind them;
            this one has an open front and a tool wall above it, and that alone separates it.
         ⛔ THE PEGBOARD IS THE HERO — a dark perforated panel with countable tools hung on it. Tools
            read by OUTLINE (a hammer head, a wrench fork, a driver shaft), never by detail.
         ⛔ o.fired / o.bad drive a pulse when shell or verify actually runs — green for a pass, red for
            a fail. The bench must never claim work the harness has not done. */
      const r = EQUIPMENT, b = INSTRUMENT, br = MAT.brass, on = !!f.work;
      const fired = f && f.fired, bad = f && f.bad;
      const G = ACC.work, R2 = ACC.alert;

      shadow2(x + 1, y + h - 1, w - 2);
      deckPlate(x - 1, y + 8, w + 2, h - 8);
      deckSocket(x + w + 1, y + h - 3, on);

      /* ---- legs + a lower stock shelf (no chair, so the underside is storage) ---- */
      for (const lx of [x + 2, x + w - 5]) {
        px(lx, y + 6, 3, 6, r.ink);
        px(lx, y + 6, 1, 6, r.face); px(lx + 1, y + 6, 1, 6, r.dk);
      }
      px(x + 3, y + 9, w - 6, 2, r.ink);
      px(x + 4, y + 9, w - 8, 1, r.mid);
      for (const bx of [x + 5, x + 12, x + 17] ) { px(bx, y + 7, 4, 2, r.ink); px(bx + 1, y + 7, 2, 1, r.face); }

      /* ---- the top: a thick worktop, scarred and lit ---- */
      chamf(x - 1, y - 3, w + 2, 9, r.ink, 2);
      px(x, y - 2, w, 2, r.lit); px(x + 2, y - 2, 8, 1, r.hi);
      px(x, y, w, 2, r.top);
      px(x, y + 2, w, 2, r.face);
      px(x, y + 4, w, 1, r.dk);
      px(x, y - 1, 1, 5, r.mid); px(x + w - 1, y - 1, 1, 5, r.dk);
      px(x, y + 5, w, 1, r.face);

      /* ---- PEGBOARD tool wall ---- */
      equipmentApron(x, y + 3, w, r);
      px(x + 2,y,7,1,r.dk); px(x + 3,y - 1,5,1,r.top);
      const pT = y - 15, pH = 11;
      px(x + 1, pT, w - 2, pH, r.ink);
      px(x + 2, pT + 1, w - 4, pH - 2, b.ao);
      px(x + 2, pT + 1, w - 4, 1, b.mid);                            // its lit top rail
      for (let ry = 0; ry < 4; ry++) for (let rx = 0; rx < 9; rx++)
        px(x + 3 + rx * 2, pT + 3 + ry * 2, 1, 1, '#05070a');        // the perforations
      // tools, read by outline only
      px(x + 3, pT + 2, 1, 5, r.mid); px(x + 2, pT + 2, 3, 1, r.lit);        // driver
      px(x + 6, pT + 2, 1, 6, r.mid); px(x + 5, pT + 2, 3, 2, r.face);       // hammer
      px(x + 10, pT + 2, 1, 5, r.mid); px(x + 9, pT + 2, 1, 2, r.lit); px(x + 11, pT + 2, 1, 2, r.lit);   // wrench fork
      px(x + 14, pT + 3, 4, 1, r.face); px(x + 14, pT + 2, 1, 3, r.mid);     // square
      px(x + 18, pT + 2, 3, 4, r.ink); px(x + 19, pT + 3, 1, 2, br.mid);     // a clamp
      px(x + 3, pT + 8, 8, 2, r.ink); px(x + 4, pT + 8, 6, 1, r.face);       // a parts tray on the rail
      px(x + 13, pT + 8, 8, 2, r.ink); px(x + 14, pT + 8, 6, 1, r.top);

      /* ---- ON THE TOP: a vice, a soldering iron in its stand, a test lamp ---- */
      px(x + 2, y - 4, 5, 4, r.ink);                                  // vice body
      px(x + 3, y - 3, 3, 2, r.mid); px(x + 3, y - 3, 3, 1, r.lit);
      px(x + 3, y - 4, 1, 1, br.mid);                                 // its brass screw
      px(x + 10, y - 3, 6, 3, b.ink);                                 // soldering stand
      px(x + 11, y - 2, 4, 1, b.face);
      px(x + 13, y - 5, 1, 3, r.mid); px(x + 13, y - 6, 1, 1, fired && !bad ? '#ffd0a0' : r.dk);
      px(x + 18, y - 3, 4, 3, b.ink); px(x + 19, y - 2, 2, 1, b.top);  // a meter
      px(x + 19, y - 2, 1, 1, on ? G : shade(G, -0.66));

      /* ---- TRUTHFUL PULSE: only when shell/verify really fired ---- */
      if (fired) {
        const c = bad ? R2 : G;
        px(x + 2, y + 5, w - 4, 1, c);
        bloom(x + 2, y + 3, w - 4, 3, c, 0.30);
        spill(x + 2, y + 6, w - 4, c, 0.22, 4);
      } else if (on) {
        px(x + 2, y + 5, 6, 1, shade(G, -0.30));
        bloom(x + 2, y + 5, 6, 1, G, 0.12);
      }
    };
    F.gigs_servercart = (x, y, w, h, f) => {
      /* v44 SERVER CART (1x1) — the third MEMORY prop, and the smallest thing in the capability set.
         ⛔ AT 1x1 EVERYTHING IS SILHOUETTE. Twelve pixels wide buys exactly THREE ideas, and they have
            to be outline ideas: a PUSH HANDLE breaking the top, COUNTABLE BLADES in the middle, and
            CASTORS breaking the bottom. Surface texture, grain and labels all cost pixels the outline
            needs and give nothing back.
         ⛔ THE HANDLE IS WHAT MAKES IT A CART. Without it this is a tiny cabinet and it duplicates the
            core; with it, it is the only wheeled thing in the family. */
      const r = EQUIPMENT, br = MAT.brass, on = !!(f && f.work);
      const base = y + h;
      const M = ACC.mem;

      shadow2(x + 2, base - 1, w - 4);
      deckPlate(x + 1, base - 3, w - 2, 3);
      deckSocket(x + w + 1, base - 3, on);

      /* ---- PUSH HANDLE: a U breaking the top outline ---- */
      px(x + 2, y - 6, 8, 2, r.ink);
      px(x + 3, y - 5, 6, 1, r.lit);
      px(x + 2, y - 4, 2, 3, r.ink); px(x + 8, y - 4, 2, 3, r.ink);
      px(x + 2, y - 4, 1, 3, r.mid); px(x + 9, y - 4, 1, 3, r.dk);

      /* ---- CHASSIS ---- */
      px(x + 1, y - 1, w - 2, 10, r.ink);
      px(x + 2, y, w - 4, 2, r.lit);                                 // lit top plane
      px(x + 3, y, 3, 1, r.hi);
      panelFinish(x + 2, y + 2, w - 4, 6, r);
      px(x + 2, y + 2, 1, 6, r.mid); px(x + w - 3, y + 2, 1, 6, r.dk);

      /* ---- THREE COUNTABLE BLADES ---- */
      for (let k = 0; k < 3; k++) {
        const by = y + 3 + k * 2;
        px(x + 3, by, w - 6, 1, r.ao);                               // the reveal
        px(x + 3, by - 1, w - 6, 1, r.top);                          // the blade face above it
        px(x + w - 5, by, 1, 1, blink(400 + k * 150, k) ? M : shade(M, -0.70));
      }
      if (on) bloom(x + w - 5, y + 3, 1, 5, M, 0.20);

      /* ---- CASTORS breaking the bottom outline ---- */
      px(x + 1, y + 9, 3, 3, r.ink); px(x + w - 4, y + 9, 3, 3, r.ink);
      px(x + 2, y + 10, 1, 1, r.mid); px(x + w - 3, y + 10, 1, 1, r.mid);
      px(x + 2, y + 11, 2, 1, br.dk); px(x + w - 4, y + 11, 2, 1, br.dk);
    };
    F.war_intelcab = (x, y, w, h, f) => {
      /* v40 DATA CABINET (1x2) — built to Andrew's reference (2026-08-16). The structure that reference
         has and none of mine did:
         ⛔ TWO COLUMNS, NOT ONE FACE. A wide column of stacked drive bays beside a NARROW column
            carrying one tall glowing channel. That asymmetry is the entire silhouette — every version
            I made was symmetrical and therefore generic.
         ⛔ A CHAMFERED CAP WIDER THAN THE BODY, sitting proud with its own lit top plane and one
            indicator slot. It reads as a separate casting dropped on top, not as the body's first row.
         ⛔ A VENTED PLINTH with a dot grid, and FEET the carcass stands on. Both are what stop it
            floating; the reference has them and my versions ended at a flat bottom edge.
         ⛔ The glowing channel is ONE tall unbroken run with a hot core and a dark housing — not a
            stack of little LEDs. It is the only emissive on the prop and it does all the work. */
      const r = EQUIPMENT, br = MAT.brass, on = !!(f && f.work);
      const base = y + h, top = y - 7;
      const G = ACC.work;

      shadow2(x + 1, base - 1, w - 2);
      deckPlate(x, base - 4, w, 4);
      deckSocket(x + w + 1, base - 3, on);

      /* ---- CAP: proud of the body, chamfered, its own lit top plane ---- */
      px(x, top + 1, w, 5, r.ink);
      px(x + 1, top, w - 2, 1, r.ink);                                // chamfer
      px(x + 1, top + 1, w - 2, 2, r.lit);                            // the plane we look down on
      px(x + 2, top + 1, 4, 1, r.hi); captiveBolt(x + w - 4, top + 1, r);                                 // specular chip, west
      px(x + 1, top + 3, w - 2, 1, r.top);
      px(x + 1, top + 4, w - 2, 1, r.dk);
      px(x + 3, top + 3, w - 6, 1, on ? G : shade(G, -0.62));       // indicator slot in the cap
      if (on) bloom(x + 3, top + 3, w - 6, 1, G, 0.22);

      /* ---- BODY ---- */
      const bTop = top + 6;
      px(x, bTop, w, base - bTop - 2, r.ink);
      panelFinish(x + 1, bTop + 1, w - 2, base - bTop - 4, r);
      px(x + 1, bTop + 1, 1, base - bTop - 4, r.mid);                 // lit west return
      px(x + w - 2, bTop + 1, 1, base - bTop - 4, r.dk);

      /* ---- LEFT COLUMN: a recessed well holding stacked drive units ---- */
      const wellX = x + 1, wellW = 7;
      px(wellX, bTop + 2, wellW, base - bTop - 8, r.ao);              // the well the units sit in
      for (let k = 0; k < 3; k++) {
        const uy = bTop + 3 + k * 5;
        px(wellX + 1, uy, wellW - 1, 4, r.ink);                       // unit body
        px(wellX + 1, uy + 1, wellW - 2, 2, r.top);
        px(wellX + 1, uy + 1, wellW - 2, 1, r.lit);                   // its lit top plate
        px(wellX + 2, uy + 2, 2, 1, r.dk);                            // a slot on the face
        px(wellX + wellW - 2, uy + 2, 1, 1, blink(420 + k * 160, k) ? G : shade(G, -0.66));
        if (on) bloom(wellX + wellW - 2, uy + 2, 1, 1, G, 0.20);
      }

      /* ---- RIGHT COLUMN: one tall glowing channel, dark housing, hot core ---- */
      const chX = x + w - 4;
      px(chX, bTop + 2, 3, base - bTop - 8, r.ink);
      px(chX + 1, bTop + 3, 1, base - bTop - 10, on ? G : shade(G, -0.70));
      if (on) {
        px(chX + 1, bTop + 5, 1, 4, '#d6ffe8');                       // a hotter run partway down
        bloom(chX, bTop + 3, 3, base - bTop - 10, G, 0.24);
        spill(x + 1, base - 5, w - 2, G, 0.14, 4);
      }
      px(chX, bTop + 2, 1, base - bTop - 8, r.mid);                   // the housing's lit west lip

      /* ---- VENTED PLINTH: dot grid, then the carcass's own base ---- */
      const vy = base - 8;
      px(wellX, vy, wellW, 5, r.ink);
      px(wellX + 1, vy + 1, wellW - 2, 3, r.top);
      px(wellX + 1, vy + 1, wellW - 2, 1, r.mid);
      for (let ry = 0; ry < 2; ry++) for (let rx = 0; rx < 3; rx++)
        px(wellX + 2 + rx * 2, vy + 2 + ry, 1, 1, r.ao);              // the dot grid
      px(x + 1, base - 3, w - 2, 1, r.mid);
      px(x + 1, base - 2, w - 2, 1, r.ao);

      /* ---- FEET ---- */
      px(x, base - 2, 4, 2, r.ink); px(x + w - 4, base - 2, 4, 2, r.ink);
      px(x + 1, base - 2, 2, 1, r.mid); px(x + w - 3, base - 2, 2, 1, r.mid);
      px(x + 1, bTop + 1, 3, 1, br.mid); px(x + w - 4, bTop + 1, 3, 1, br.ao);   // brass shoulder bands
    };

    F.airlock = (x, y, w, h, f) => {
      // AIRLOCK (1x1) — the room-seal hatch. ONE idea, no cramming: a floor-flat OCTAGONAL IRIS. At 12px
      // the silhouette is the whole read, so chamf(k=3) cuts a genuine octagon rather than rr()'s lozenge,
      // and the three states stay separable by SHAPE first, colour second:
      //   open   = blades retracted, a lit central eye        closed = blades meet on a sealed seam
      //   jammed = blades half-shut on a sparking, dark seam
      // f.door drives it live (setDoorState).
      const st = (f && f.door) || 'open';
      const sealed = st === 'closed' || st === 'jammed', jam = st === 'jammed';
      const lc = jam ? '#ff5a4a' : sealed ? '#ffb347' : ACC.work;
      const r = RAMP.steel, cx = x + (w >> 1), cy = y + (h >> 1), rad = Math.min(w, h) / 2 - 1;
      shadow2(x + 1, y + h - 1, w - 2);                                  // floor contact
      // octagonal deck collar, bolted in — warm key across the north rim, cool bounce along the south
      chamf(x - 1, y - 1, w + 2, h + 2, LINE, 3);
      chamf(x, y, w, h, shade(r.face, -0.18), 3);
      px(x + 3, y, w - 6, 1, r.lit); keyEdge(x + 3, y, w - 8, 1, 0.30);
      px(x + 3, y + h - 1, w - 6, 1, r.ao); rimEdge(x + 3, y + h - 2, w - 6, 1, 0.18);
      px(x, y + 3, 1, h - 6, r.lit); px(x + w - 1, y + 3, 1, h - 6, r.dk);
      rimEdge(x + w - 1, y + 3, 1, h - 6, 0.22);
      for (const b of [[x + 2, y + 2], [x + w - 3, y + 2]]) px(b[0], b[1], 1, 1, '#caa84a');   // hazard bolts
      for (const b of [[x + 2, y + h - 3], [x + w - 3, y + h - 3]]) px(b[0], b[1], 1, 1, '#8a7434');
      // recessed circular blade track
      for (let dy = -rad + 1; dy <= rad - 1; dy++) {
        const half = Math.floor(Math.sqrt(Math.max(0, (rad - 1) * (rad - 1) - dy * dy)));
        if (half <= 0) continue;
        px(cx - half, cy + dy, half * 2, 1, '#0c1417');
        if (dy === -rad + 1) px(cx - half, cy + dy, half * 2, 1, '#151f24');   // lit lip at the top of the well
      }
      // IRIS BLADES — machined metal, lit on their north facets and sky-cooled on the south. A jammed iris
      // sits HALF closed (its own silhouette), so the state reads before the colour does.
      const close = jam ? Math.round(rad * 0.55) : sealed ? rad - 1 : 1;
      const bc = jam ? shade(r.top, -0.42) : shade(r.top, -0.05);
      for (let dy = -rad + 1; dy <= rad - 1; dy++) {
        const half = Math.floor(Math.sqrt(Math.max(0, (rad - 1) * (rad - 1) - dy * dy)));
        if (half <= 0) continue;
        const gap = Math.max(0, half - close);
        if (gap >= half) continue;
        px(cx - half, cy + dy, half - gap, 1, bc);
        px(cx + gap, cy + dy, half - gap, 1, bc);
        if (dy < 0) { px(cx - half, cy + dy, 1, 1, shade(bc, 0.30)); keyEdge(cx + half - 1, cy + dy, 1, 1, 0.16); }
        else { px(cx - half, cy + dy, 1, 1, shade(bc, -0.40)); rimEdge(cx + half - 1, cy + dy, 1, 1, 0.20); }
      }
      px(cx - 1, cy - rad + 1, 2, (rad - 1) * 2, shade(bc, -0.5));     // spoke between the blade pairs
      if (sealed) {
        px(cx - 1, cy - rad + 2, 2, rad * 2 - 3, shade(bc, -0.55));    // the sealed seam
        px(cx - 1, cy - 1, 2, 2, shade(bc, -0.28));                    // centre boss
        px(cx - 1, cy - 1, 2, 1, shade(bc, 0.18));
        if (jam) {
          bloom(cx - 1, cy - 2, 2, 4, '#ff5a4a', 0.22 + 0.14 * Math.sin(kit.now / 110));   // the seam glows where it binds
          if (blink(150)) { px(cx, cy - 1, 1, 1, '#ffe6c8'); px(cx + 1, cy - 2, 1, 1, '#ffd9a0'); } // jam spark
        }
      } else {
        px(cx - 1, cy - 1, 2, 2, shade(ACC.work, -0.05));              // open: the lit eye through the hatch
        bloom(cx - 1, cy - 1, 2, 2, ACC.work, 0.26 + 0.10 * Math.sin(kit.now / 400));
      }
      // status lamp on the north lintel — the one piece of signage this prop gets
      const on = jam ? blink(170) : sealed ? blink(680) : true;
      px(cx - 2, y, 4, 2, '#0c1417');
      px(cx - 1, y, 2, 2, on ? lc : shade(lc, -0.65));
      if (on) bloom(cx - 1, y, 2, 1, lc, jam ? 0.42 : sealed ? 0.22 : 0.28);
    };
  }
  const parts = root.PropSpritesParts || (root.PropSpritesParts = {});
  parts.work = register;
  if (typeof module !== 'undefined' && module.exports && typeof require === 'function') module.exports = register;
})(typeof globalThis !== 'undefined' ? globalThis : this);
