/* STARNET — propsprites-rooms.js : ops screens, lab machinery, and comms/archive room painters.
   Loaded before app/propsprites.js; registers its F.<prop> painters on globalThis.PropSpritesParts.rooms. */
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


    F.bigscreen = (x, y, w, h, f) => {
      // BIG SCREEN (8x1) — v4 rebuild. At 96px this is the widest prop in the game, so it cannot be a
      // scaled-up monitor: it gets the structure a real hall display has — pylon mounts with a cross-tie,
      // a stepped bezel with genuine recess depth, and CONTENT WITH HIERARCHY (header band / left table /
      // centre plot / right tile column) instead of uniform noise. Idle keeps phosphor; f.work drives gain.
      const r = RAMP.steel, ph = (f && f.x) || 0, on = !!(f && f.work);
      const py = y - 12, pH = 18;                                  // panel rides y-12..y+5, pylons carry it down
      const dc = (c, k) => shade(c, on ? 0 : (k == null ? -0.5 : k));   // idle dims content, never kills it
      shadow2(x + 6, y + h - 1, w - 12);
      // TWO PYLONS + A CROSS-TIE. Without the tie a 96px panel reads as balanced on two loose sticks.
      for (const mx of [x + 14, x + w - 22]) {
        px(mx - 1, y + 4, 10, 8, LINE);
        px(mx, y + 5, 8, 6, r.face);
        px(mx, y + 5, 8, 1, r.lit); keyEdge(mx + 1, y + 5, 5, 1, 0.16);
        px(mx, y + 5, 1, 6, shade(r.face, 0.08)); px(mx + 7, y + 5, 1, 6, r.dk);
        rimEdge(mx + 7, y + 5, 1, 6, 0.20);
        px(mx + 3, y + 5, 2, 6, r.ao);                             // cable channel routed up the pylon
        chamf(mx - 4, y + h - 4, 16, 4, LINE, 1);                  // splayed base shoe
        px(mx - 3, y + h - 3, 14, 2, r.face); px(mx - 3, y + h - 3, 14, 1, r.lit);
        px(mx - 3, y + h - 1, 14, 1, r.ao);
        kit.ctx.globalAlpha = 0.30; px(mx - 4, y + h, 16, 1, '#000'); kit.ctx.globalAlpha = 1;
      }
      px(x + 22, y + 7, w - 44, 2, LINE);
      px(x + 22, y + 8, w - 44, 1, shade(r.face, 0.06));         // cross-tie between the pylons
      cable(x + 17, y + 6, x + 13, y + h - 4, 2.6);                // feed lead sagging down the west pylon
      // HEAVY CHAMFERED CARCASS — 3px cuts, big enough to read as machined at this width
      chamf(x - 1, py - 1, w + 2, pH + 2, LINE, 3);
      chamf(x, py, w, pH, r.face, 3);
      px(x + 3, py, w - 6, 1, r.top); keyEdge(x + 3, py, 12, 1, 0.20);   // warm ceiling strip along the crown
      px(x, py + 3, 1, pH - 6, r.lit); px(x + w - 1, py + 3, 1, pH - 6, r.dk);
      rimEdge(x + w - 1, py + 3, 1, pH - 6, 0.22);                 // cool sky bounce down the shade flank
      px(x + 3, py + pH - 1, w - 6, 1, r.ao);
      wear(x + 2, py + 1, w - 4, pH - 2, 5, shade(r.face, -0.10));
      for (const sxx of [x + 3, x + w - 4]) { px(sxx, py + 1, 1, 1, shade(r.top, 0.30)); px(sxx, py + pH - 2, 1, 1, r.ao); }
      // STEPPED BEZEL: an intermediate face set back from the carcass, then the glass well cut into it.
      // Two steps is what sells depth on a big panel; one step reads as a sticker on a plate.
      px(x + 2, py + 2, w - 4, pH - 5, shade(r.face, -0.30));
      px(x + 2, py + 2, w - 4, 1, shade(r.face, -0.55));         // the step's top face lies in its own shadow
      px(x + 2, py + pH - 4, w - 4, 1, shade(r.face, 0.10));
      const gx = x + 4, gy = py + 4, gw = w - 8, gh = pH - 9;      // 88 x 9 of actual glass
      px(gx - 1, gy - 1, gw + 2, gh + 2, '#050a08');
      px(gx, gy, gw, gh, on ? '#08171c' : '#071012');              // glass ground — never dead black
      // --- HEADER BAND: a title block of word-shapes + a right-hand lamp cluster ---
      px(gx, gy, gw, 2, on ? '#0b2630' : '#08181e');
      let tw = gx + 2;
      for (const k of [5, 3, 7, 4]) { px(tw, gy, k, 1, dc(ACC.data, -0.55)); tw += k + 2; }   // "STATION FEED"
      px(gx + 2, gy + 1, 22, 1, dc(shade(ACC.data, -0.45), -0.6));  // subtitle rule under the title
      for (let i = 0; i < 3; i++)
        px(gx + gw - 8 + i * 3, gy, 2, 1, blink(700 + i * 210, i + ph) ? dc(i === 2 ? ACC.flow : ACC.work, -0.5) : '#123028');
      px(gx, gy + 2, gw, 1, '#0a1c1f');                            // rule separating header from the body
      // --- LEFT TABLE: five rows of bar-value pairs. Reads as a manifest, not as noise. ---
      const lx = gx + 2, ly = gy + 4;
      for (let i = 0; i < 5; i++) {
        const v = 4 + ((U.hash('bs' + i) + Math.floor(kit.now / 900 + i)) % 12);
        px(lx, ly + i, 4, 1, dc(shade(ACC.data, -0.5), -0.6));   // row label stub
        px(lx + 5, ly + i, v, 1, dc(i === 2 ? ACC.flow : ACC.work, -0.58));
      }
      px(lx - 1, ly - 1, 20, 1, '#12262a');                        // table header rule
      // --- CENTRE PLOT: graticule, baseline, twin trace (dim echo behind the live one), hot pixel ---
      const cx0 = gx + 24, cw0 = 44, cy0 = gy + 3, ch0 = gh - 3, mid = cy0 + (ch0 >> 1);
      px(cx0, cy0, cw0, ch0, on ? '#061a17' : '#06120f');
      for (let i = 0; i <= cw0; i += 11) px(cx0 + i, cy0, 1, ch0, '#0e2a26');
      for (let j = 0; j < ch0; j += 3) px(cx0, cy0 + j, cw0, 1, '#0c2320');
      px(cx0, mid, cw0, 1, '#154034');                             // baseline
      kit.ctx.save();
      kit.ctx.lineWidth = 1;
      kit.ctx.strokeStyle = on ? '#1d5a63' : '#123338'; kit.ctx.beginPath();
      for (let i = 0; i < cw0; i++) {                              // dim echo pass, one beat behind
        const yy = mid + Math.sin(kit.now / 300 + i * 0.30 + 1.4 + ph) * (on ? 2.6 : 1.4);
        i ? kit.ctx.lineTo(cx0 + i, yy) : kit.ctx.moveTo(cx0 + i, yy);
      }
      kit.ctx.stroke();
      kit.ctx.strokeStyle = on ? ACC.data : shade(ACC.data, -0.55); kit.ctx.beginPath();
      for (let i = 0; i < cw0; i++) {
        const yy = mid + Math.sin(kit.now / 300 + i * 0.30 + ph) * (on ? 3.0 : 1.6);
        i ? kit.ctx.lineTo(cx0 + i, yy) : kit.ctx.moveTo(cx0 + i, yy);
      }
      kit.ctx.stroke();
      kit.ctx.restore();
      const hp = Math.floor((kit.now / 30) % cw0);                     // hot pixel riding the live trace (kept beat)
      px(cx0 + hp, mid + Math.round(Math.sin(kit.now / 300 + hp * 0.30 + ph) * (on ? 3.0 : 1.6)), 1, 1, on ? '#dffaff' : '#3a6a72');
      // --- RIGHT COLUMN: three stacked readout tiles, each a labelled fill gauge ---
      const rx0 = gx + gw - 18;
      for (let i = 0; i < 3; i++) {
        const ty = gy + 3 + i * 2;
        px(rx0, ty, 18, 1, '#0d2126');
        px(rx0, ty, 3, 1, dc(shade(ACC.data, -0.35), -0.6));     // tile label
        const fw = 3 + Math.floor((1 + Math.sin(kit.now / 640 + i * 1.7 + ph)) * (on ? 5.4 : 2.2));
        px(rx0 + 4, ty, fw, 1, dc(i === 1 ? ACC.flow : ACC.work, -0.6));
        px(rx0 + 4 + fw, ty, 1, 1, on ? '#dffaff' : '#20423a');    // gauge head
      }
      px(rx0 - 1, gy + 3, 1, gh - 3, '#12262a');                   // column divider
      // glass finish: scanlines, a drifting refresh band, then falloff bloom over the whole lit area
      scanl(gx, gy, gw, gh, on ? 0.12 : 0.20);
      glow(gx + Math.floor((kit.now / 45) % (gw - 6)), gy, 5, gh, '#dfffe8', on ? 0.06 : 0.03);
      bloom(gx, gy, gw, gh, ACC.data, on ? 0.11 + 0.03 * Math.sin(kit.now / 800) : 0.05);
      px(gx + 1, gy + 1, 6, 1, '#123a42'); px(gx + 1, gy + 2, 3, 1, '#0e2d34'); // ceiling reflection in the glass
      // the panel throws light DOWN its own frame and onto the pylons — the reason it's the room's key
      spill(x + 4, py + pH, w - 8, ACC.data, on ? 0.20 : 0.09, 6);
      for (let i = 0; i < 5; i++)                                  // status row on the frame's bottom rail
        px(x + 8 + i * 9, py + pH - 3, 4, 1, blink(900, i + ph) ? dc(ACC.flow, -0.55) : '#2c3a32');
      for (let i = 0; i < 9; i++) px(x + w - 34 + i * 3, py + pH - 3, 2, 1, '#0c1410'); // exhaust slits, east end
    };

    F.holotable = (x, y, w, h, f) => {
      // HOLOTABLE (4x2) — v4. The other props in this family are LIT SURFACES; this one is a lit VOLUME, so
      // the differentiator is a real emitter ring in the well and a visible projection cone carrying light up
      // to a station hologram floating above the slab. Cyan lives in the light only; the table stays steel.
      const r = RAMP.steel, ph = (f && f.x) || 0, on = !!(f && f.work);
      const g0 = on ? 1 : 0.55;                                      // idle still projects, just weaker
      shadow2(x + 3, y + h - 1, w - 6);
      // fluted central plinth — a column, not a block, so the slab reads as floating on one stem
      chamf(x + 7, y + h - 8, w - 14, 8, LINE, 2);
      px(x + 8, y + h - 7, w - 16, 5, r.face);
      px(x + 8, y + h - 7, w - 16, 1, r.lit); keyEdge(x + 9, y + h - 7, 8, 1, 0.16);
      for (let i = 0; i < 5; i++) px(x + 11 + i * 5, y + h - 6, 1, 4, r.ao);   // flutes
      px(x + 8, y + h - 7, 1, 5, shade(r.face, 0.08)); px(x + w - 9, y + h - 7, 1, 5, r.dk);
      rimEdge(x + w - 9, y + h - 7, 1, 5, 0.20);
      px(x + 8, y + h - 3, w - 16, 1, r.ao);
      underAO(x + 4, y + h - 9, w - 8, 2);                           // dark gap under the overhanging slab
      // short south face of the slab, with the control strip recessed into it
      chamf(x - 1, y + h - 13, w + 2, 6, LINE, 2);
      px(x, y + h - 12, w, 4, r.face);
      px(x, y + h - 12, w, 1, r.lit); keyEdge(x + 2, y + h - 12, 12, 1, 0.15);
      px(x, y + h - 11, 1, 3, shade(r.face, 0.08)); px(x + w - 1, y + h - 11, 1, 3, r.dk);
      rimEdge(x + w - 1, y + h - 11, 1, 3, 0.20);
      px(x, y + h - 9, w, 1, r.ao);
      inset(x + 5, y + h - 11, 10, 2, '#0a1a20');                    // control strip (kept beat)
      for (let i = 0; i < 3; i++)
        px(x + 6 + i * 3, y + h - 10, 1, 1, blink(500, i + ph) ? ACC.data : '#1d4a5a');
      knurl(x + w - 14, y + h - 10, 9, 1, r.face);                   // machined grip along the near edge
      // the big top surface dominates (top-bias oblique)
      chamf(x - 1, y, w + 2, h - 11, LINE, 2);
      chamf(x, y + 1, w, h - 13, r.top, 2);
      px(x + 2, y + 1, w - 4, 1, r.sheen); keyEdge(x + 2, y + 1, 10, 1, 0.28);
      px(x, y + 3, 1, h - 17, r.lit); px(x + w - 1, y + 3, 1, h - 17, r.dk);
      rimEdge(x + w - 1, y + 3, 1, h - 17, 0.20);
      px(x + 2, y + h - 13, w - 4, 1, shade(r.top, -0.18));        // front lip of the top
      wear(x + 1, y + 2, w - 2, h - 15, 3, shade(r.top, -0.08));
      // PROJECTION WELL sunk into the slab, ringed by real emitter studs
      const wx = x + 4, wy = y + 3, ww = w - 8, wh = h - 17;
      inset(wx, wy, ww, wh, '#081820');
      px(wx + 1, wy + 1, ww - 2, wh - 2, '#0a1e26');
      for (let i = 0; i < 5; i++) for (let j = 0; j < 2; j++)        // floor dot grid inside the well
        px(wx + 4 + i * 8, wy + 2 + j * 3, 1, 1, '#12333f');
      px(wx + 2, wy + 3, ww - 4, 1, '#123642'); px(wx + (ww >> 1), wy + 1, 1, wh - 2, '#123642'); // cross axes
      const rim = (0.30 + 0.18 * Math.sin(kit.now / 600 + ph)) * g0;
      bloom(wx + 1, wy, ww - 2, 1, ACC.data, rim);                   // ring emitters, with falloff
      bloom(wx + 1, wy + wh - 1, ww - 2, 1, ACC.data, rim);
      bloom(wx, wy + 1, 1, wh - 2, ACC.data, rim * 0.8);
      bloom(wx + ww - 1, wy + 1, 1, wh - 2, ACC.data, rim * 0.8);
      for (const [ex, ey] of [[wx + 1, wy + 1], [wx + ww - 3, wy + 1], [wx + 1, wy + wh - 2], [wx + ww - 3, wy + wh - 2]])
        px(ex, ey, 2, 1, blink(600, ex + ey + ph) ? '#cdf4ff' : '#1d4a5a');   // corner studs (kept blink)
      spill(wx - 2, y + h - 13, ww + 4, ACC.data, 0.16 * g0, 4);     // well light pooling onto the near face
      // VOLUMETRIC CONE from the well up to the hologram — this is what makes it a volume, not a screen
      const hcx = x + (w >> 1), hcy = y - 5;
      kit.ctx.save();
      kit.ctx.globalAlpha = (0.09 + 0.04 * Math.sin(kit.now / 260 + ph)) * g0; kit.ctx.fillStyle = ACC.data;
      kit.ctx.beginPath(); kit.ctx.moveTo(wx + 4, wy + 1); kit.ctx.lineTo(hcx - 9, hcy + 1);
      kit.ctx.lineTo(hcx + 9, hcy + 1); kit.ctx.lineTo(wx + ww - 4, wy + 1); kit.ctx.closePath(); kit.ctx.fill();
      kit.ctx.restore();
      // the hologram itself: a station core with wings, an orbit ring and one blip running it
      const gA = (0.42 + 0.24 * Math.sin(kit.now / 400 + ph)) * g0;
      kit.ctx.globalAlpha = gA;
      px(hcx - 8, hcy - 1, 16, 2, ACC.data);                         // main ring/hull bar
      px(hcx - 1, hcy - 6, 2, 12, ACC.data);                         // spine
      px(hcx - 5, hcy - 5, 10, 1, '#9aeaff');                        // upper deck, brighter
      px(hcx - 4, hcy + 5, 8, 1, shade(ACC.data, -0.2));           // lower deck in the cone's shadow
      px(hcx - 9, hcy - 1, 1, 1, '#cdf4ff'); px(hcx + 8, hcy - 1, 1, 1, '#cdf4ff');  // wing tips
      kit.ctx.globalAlpha = gA * 0.4;
      kit.ctx.strokeStyle = ACC.data; kit.ctx.lineWidth = 1;
      kit.ctx.beginPath(); kit.ctx.ellipse(hcx, hcy, 10.5, 4.5, 0, 0, 6.2832); kit.ctx.stroke();
      kit.ctx.globalAlpha = 1;
      const oa = kit.now / 700 + ph;
      px(hcx - 1 + Math.round(Math.cos(oa) * 10), hcy + Math.round(Math.sin(oa) * 4), 1, 1, '#dffaff');
      for (let k = 0; k < 3; k++) {                                  // interference rows sliding up the volume
        const sy = hcy - 6 + Math.floor(((kit.now / 420 + k * 4) % 13));
        glow(hcx - 8, sy, 16, 1, '#cdf4ff', 0.10 * g0);
      }
      bloom(hcx - 8, hcy - 5, 16, 11, ACC.data, (0.05 + 0.03 * Math.sin(kit.now / 400 + ph)) * g0);  // volume haze
    };

    F.screens = (x, y, w, h, f) => {
      // SCREENS (2x1) — v4. Was three identical cells in a row, which is the exact uniformity trap this
      // family has to dodge. Now a real CLUSTER on one column: a wide status head up top, two heads hanging
      // off a crossbar below, each showing a DIFFERENT kind of content. One unit still runs diagnostics.
      // ANCHOR: the cast column runs UNBROKEN from the crossbar into the base plate, and the pair of lower
      // heads hangs low enough to sit in the placed tile — the sweep left a 1px stem and a 7px air gap
      // between the column foot and the base, so the whole cluster floated a tile north of its own footprint.
      const r = RAMP.steel, ph = (f && f.x) || 0, on = !!(f && f.work);
      const g0 = on ? 1 : 0.6;
      shadow2(x + 4, y + h - 1, w - 8);
      // cast base + single column: one stem reads cleaner than two posts at 24px, and separates this
      // prop from the rolling-post props elsewhere in the family
      chamf(x + 4, y + h - 5, w - 8, 5, LINE, 2);
      px(x + 5, y + h - 4, w - 10, 3, r.face);
      px(x + 5, y + h - 4, w - 10, 1, r.lit); keyEdge(x + 6, y + h - 4, 6, 1, 0.16);
      px(x + 5, y + h - 2, w - 10, 1, r.ao);
      px(x + 9, y - 8, 6, h + 7, LINE);                            // cast column, crossbar -> base, real width
      px(x + 10, y - 8, 4, h + 6, r.face);
      px(x + 10, y - 8, 1, h + 6, r.lit); px(x + 13, y - 8, 1, h + 6, r.dk);
      rimEdge(x + 13, y - 6, 1, h + 2, 0.18);
      px(x + 10, y + h - 5, 4, 1, shade(r.face, -0.32));         // cast seam where the neck enters the foot
      cable(x + 14, y - 6, x + 17, y + h - 3, 2.2);                // loom sagging down the shade side
      px(x + 3, y - 8, w - 6, 2, LINE);                            // crossbar the lower heads hang from
      px(x + 4, y - 8, w - 8, 1, shade(r.face, 0.10)); keyEdge(x + 4, y - 8, 6, 1, 0.18);
      // one shared head routine: chamfered bezel, recessed glass, falloff bloom, light spilling below it
      const head = (hx, hy, hw, hh, kind, idx) => {
        const dead = (U.hash('scr' + x + idx) % 7) === 0;           // kept: one unit runs diagnostics
        chamf(hx - 1, hy - 1, hw + 2, hh + 2, LINE, 1);
        chamf(hx, hy, hw, hh, '#161d1a', 1);
        px(hx + 1, hy, hw - 2, 1, '#2c3b33'); keyEdge(hx + 1, hy, 4, 1, 0.24);
        px(hx, hy + 1, 1, hh - 2, '#20302a'); px(hx + hw - 1, hy + 1, 1, hh - 2, '#0d1512');
        rimEdge(hx + hw - 1, hy + 1, 1, hh - 2, 0.20);
        const sx = hx + 1, sy = hy + 1, sw = hw - 2, sh = hh - 2;
        inset(hx, hy, hw, hh, '#07120f');
        px(sx, sy, sw, sh, dead ? '#0d1a16' : (on ? '#08191c' : '#071113'));
        const acc = dead ? '#3a5a50' : (kind === 0 ? ACC.work : ACC.data);
        if (dead) {                                                 // static snow — a unit that lost its feed
          for (let k = 0; k < 6; k++)
            px(sx + (U.hash('st' + idx + k + Math.floor(kit.now / 150)) % sw),
               sy + (U.hash('su' + idx + k + Math.floor(kit.now / 150)) % sh), 1, 1, '#3a5a50');
          px(sx, sy + sh - 1, sw, 1, '#16241f');
        } else if (kind === 0) {                                    // code column
          for (let j = 0; j < sh; j++) codeRow(sx, sy + j, sw, j * 2 + idx + Math.floor(ph), shade(acc, on ? 0 : -0.5), on ? '#eaffe8' : '#2c4a38');
          px(sx + (Math.floor(kit.now / 300) % (sw - 1)), sy + sh - 1, 1, 1, blink(400, ph) ? '#eaffe8' : shade(acc, -0.6));
        } else if (kind === 1) {                                    // bar histogram
          for (let i = 0; i < sw; i += 2) {
            const v = 1 + Math.floor((1 + Math.sin(kit.now / 300 + i * 0.8 + idx + ph)) * (on ? 1.4 : 0.6));
            px(sx + i, sy + sh - v, 1, v, shade(acc, on ? 0 : -0.5));
          }
          px(sx, sy + sh - 1, sw, 1, shade(acc, -0.55));          // baseline
        } else {                                                    // wide status trace + lamp row
          px(sx, sy, sw, 1, shade(acc, on ? -0.2 : -0.62));       // header rule
          for (let i = 0; i < sw; i++)
            px(sx + i, sy + 2 - Math.round(Math.max(0, Math.sin(kit.now / 200 + i * 0.55 + ph))), 1, 1, shade(acc, on ? 0 : -0.5));
          for (let i = 0; i < 4; i++)
            px(sx + 1 + i * 3, sy + sh - 1, 2, 1, blink(800, i + ph) ? shade(on ? ACC.flow : ACC.flow, on ? 0 : -0.5) : '#2c3a32');
        }
        scanl(sx, sy, sw, sh, on ? 0.16 : 0.24);
        bloom(sx, sy, sw, sh, acc, (dead ? 0.07 : 0.15) * g0);
        spill(hx, hy + hh + 1, hw, acc, 0.14 * g0, 3);              // each head lights what's under it
        px(hx + hw - 2, hy + hh - 1, 1, 1, blink(900, idx + ph) ? (on ? '#2ee6c8' : '#1d6a5c') : '#143028'); // bezel LED
      };
      head(x + 5, y - 14, 14, 6, 2, 2);                             // wide status head crowning the column
      head(x, y - 1, 11, 6, 0, 0);                                  // code head, west — hangs INSIDE the tile
      head(x + 13, y - 1, 11, 6, 1, 1);                             // chart head, east
      px(x + 9, y - 9, 6, 1, shade(r.face, -0.35));               // yoke pad under the top head
      px(x + 8, y + 6, 8, 1, LINE); px(x + 9, y + 6, 6, 1, shade(r.face, 0.08));   // clamp yoke: pair -> column
    };

    F.tank = (x, y, w, h, f) => {
      // TANK (2x1) — v4. The one prop in this family that is NOT a display: its light comes from a lamp
      // under the rim shining DOWN THROUGH water, so it gets caustics, a bright surface line and a cool
      // spill onto the stand — never scanlines. Curved glass: the end columns pinch, so it reads cylindrical.
      const r = RAMP.steel, ph = (f && f.x) || 0, on = !!(f && f.work);
      const gTop = y - 7, gBot = y + 8, gh = gBot - gTop;             // glass body
      const aqua = '#7adfd0';
      shadow2(x + 1, y + h - 1, w - 2);
      // low stand with feet + the pump housing on the east end
      chamf(x, y + 8, w, 4, LINE, 1);
      px(x + 1, y + 9, w - 2, 2, r.face);
      px(x + 1, y + 9, w - 2, 1, r.lit); keyEdge(x + 2, y + 9, 7, 1, 0.16);
      px(x + 1, y + 11, 3, 1, r.ao); px(x + w - 4, y + 11, 3, 1, r.ao);   // feet
      px(x + w - 7, y + 9, 5, 2, shade(r.face, -0.2));                  // pump housing
      px(x + w - 6, y + 10, 1, 1, blink(1000, ph) ? '#2ee6c8' : '#143028'); // pump LED (kept beat)
      cable(x + w - 3, y + 9, x + w + 1, y + 11, 1.6);
      // CURVED GLASS: draw the body column by column so the flanks darken toward the silhouette
      px(x - 1, gTop - 1, w + 2, gh + 2, LINE);
      for (let i = 0; i < w; i++) {
        const t = Math.abs((i + 0.5) / w - 0.5) * 2;                 // 0 at the centre, 1 at the flanks
        const k = -0.10 - t * t * 0.42 + (on ? 0.06 : -0.06);        // flanks roll off into the silhouette
        px(x + i, gTop, 1, 5, shade('#155a54', k));                // clear water just under the surface
        px(x + i, gTop + 5, 1, 5, shade('#0f4444', k));            // mid depth
        px(x + i, gTop + 10, 1, gh - 10, shade('#0a2c2e', k));     // murk at the bottom
      }
      px(x, gTop, w, 1, shade('#2a6a62', 0.15));                    // the water line seen through the glass
      for (let i = 0; i < 4; i++) {                                   // caustics rippling across the bottom
        const cwid = 3 + (i % 2), cxp = x + 2 + ((i * 6 + Math.floor(kit.now / 240 + ph)) % (w - 6));
        glow(cxp, gBot - 2, cwid, 1, aqua, (on ? 0.22 : 0.12) - i * 0.02);
      }
      px(x + 1, gTop + 1, 1, gh - 2, shade(aqua, -0.45));           // lit west glass edge
      px(x + w - 2, gTop + 1, 1, gh - 2, '#08201f');                  // dark east glass edge
      rimEdge(x + w - 2, gTop + 2, 1, gh - 5, 0.20);
      glow(x + 3, gTop + 2, 2, gh - 5, '#bffff2', 0.16);              // specular streak on the curve (kept)
      glow(x + w - 6, gTop + 3, 1, gh - 8, '#bffff2', 0.07);          // second faint streak (kept)
      // suspended specimen, bobbing, with a rim light off the surface lamp and a couple of tendrils
      const bob = Math.round(Math.sin(kit.now / 1100 + ph) * 1.5), sx = x + (w >> 1) - 2, sy = y - 1 + bob;
      px(sx, sy, 4, 3, '#16504a'); px(sx + 1, sy - 1, 2, 1, '#16504a');
      px(sx, sy, 4, 1, '#2a7a6e'); px(sx, sy, 1, 3, '#2a7a6e');       // rim light, lit from above-west
      px(sx + 3, sy + 1, 1, 2, '#0d3a36');
      for (let i = 0; i < 2; i++)
        px(sx + 1 + i * 2, sy + 3, 1, 2 + ((Math.floor(kit.now / 420 + i + ph)) % 2), '#123f3c');   // tendrils
      for (let i = 0; i < 3; i++) {                                   // bubbles rising (kept 1:1 beat)
        const bp = (kit.now / (700 + i * 160) + i * 0.7 + ph) % 1;
        px(x + 4 + i * 6, gBot - 1 - Math.floor((1 - bp) * (gh - 3)), 1, 1, aqua);
        px(x + 5 + i * 6, gBot - 1 - Math.floor((1 - ((bp + 0.4) % 1)) * (gh - 3)), 1, 1, '#3a8a80');
      }
      // HEAVY TOP RIM we look down onto — steel, warm-keyed, hiding the lamp that lights the water
      chamf(x - 1, y - 11, w + 2, 5, LINE, 1);
      px(x, y - 10, w, 3, r.top);
      px(x, y - 10, w, 1, r.sheen); keyEdge(x + 1, y - 10, 8, 1, 0.28);
      px(x, y - 8, w, 1, shade(r.top, -0.22));                      // front lip of the rim
      for (let i = 0; i < 3; i++) px(x + 3 + i * ((w - 7) >> 1), y - 10, 1, 1, '#5a8a80');  // cap bolts (kept)
      px(x + 2, y - 8, w - 4, 1, '#2a6a62');                          // liquid surface under the rim
      bloom(x + 2, y - 8, w - 4, 1, aqua, (0.30 + 0.16 * Math.sin(kit.now / 500 + ph)) * (on ? 1 : 0.7));
      spill(x + 1, y - 7, w - 2, aqua, on ? 0.20 : 0.13, 5);          // lamp light pushing down through the water
      spill(x + 1, y + 8, w - 2, aqua, on ? 0.14 : 0.08, 3);          // and pooling out onto the stand
      px(x + 1, y + 8, w - 2, 1, '#143028');                          // seal where glass meets the stand
    };

    F.whiteboard = (x, y, w, h, f) => {
      // WHITEBOARD (4x1) — v4, and deliberately the ANTI-SCREEN of this family: a MATTE dry-erase sheet
      // with no bloom, no scanlines and no emissive at all. Its only light is the ceiling strip raking
      // across the top of the sheet and dying off toward the tray, which is exactly how paper behaves.
      // It also gets the family's only A-frame stand, so its silhouette never confuses with a display.
      const r = RAMP.steel, ph = (f && f.x) || 0;
      const bt = y - 10, bh = 17;                                    // board rides y-10..y+6
      const ink = { red: '#c04640', blue: '#3a6aa0', dk: '#4a5a52' };
      shadow2(x + 3, y + h - 1, w - 6);
      // A-FRAME on casters: raked legs plus a real cross-brace, so the board is carried, not balanced
      for (const s of [-1, 1]) {
        const bx = x + (w >> 1) + s * 9;
        for (let j = 0; j < 6; j++) px(bx + s * j, y + 5 + j, 2, 1, LINE);
        for (let j = 0; j < 6; j++) px(bx + s * j, y + 5 + j, 1, 1, s < 0 ? r.lit : r.dk);
        chamf(bx + s * 6 - 3, y + h - 3, 8, 3, LINE, 1);             // caster yoke
        px(bx + s * 6 - 2, y + h - 2, 6, 1, r.face);
        px(bx + s * 6 - 2, y + h - 1, 2, 1, '#1a1e22'); px(bx + s * 6 + 2, y + h - 1, 2, 1, '#1a1e22');
        kit.ctx.globalAlpha = 0.28; px(bx + s * 6 - 3, y + h, 8, 1, '#000'); kit.ctx.globalAlpha = 1;
      }
      px(x + (w >> 1) - 12, y + 8, 24, 1, LINE);                     // cross-brace tying the legs together
      px(x + (w >> 1) - 12, y + 8, 24, 1, shade(r.face, 0.04));
      px(x + (w >> 1) - 3, y + 5, 6, 2, shade(r.face, -0.2));      // hinge block under the board
      // aluminium frame — light on the crown, cool on the shade flank, corner brackets at all four corners
      chamf(x - 1, bt - 1, w + 2, bh + 2, LINE, 2);
      chamf(x, bt, w, bh, r.face, 2);
      px(x + 2, bt, w - 4, 1, r.top); keyEdge(x + 2, bt, 14, 1, 0.28);
      px(x, bt + 2, 1, bh - 4, r.lit); px(x + w - 1, bt + 2, 1, bh - 4, r.dk);
      rimEdge(x + w - 1, bt + 2, 1, bh - 4, 0.22);
      for (const cx0 of [x + 1, x + w - 3]) {
        px(cx0, bt + 1, 2, 2, shade(r.top, 0.22)); px(cx0, bt + bh - 3, 2, 2, r.ao);
      }
      // THE SHEET — matte, top-lit. Three broad value steps top-to-bottom is all a matte surface gets;
      // any specular streak here would make it read as glass.
      const sx = x + 3, sy = bt + 2, sw = w - 6, sh = bh - 6;
      px(sx - 1, sy - 1, sw + 2, sh + 2, shade(r.face, -0.45));    // the sheet sits proud of the frame
      px(sx, sy, sw, sh, '#c6dccb');
      px(sx, sy, sw, 2, '#dcefe0');                                  // ceiling strip raking the top
      keyEdge(sx, sy, sw, 1, 0.13);
      px(sx, sy + sh - 2, sw, 2, '#aec3b4');                         // falls off toward the tray
      px(sx, sy + sh - 1, sw, 1, '#9db2a4');
      wear(sx + 1, sy + 1, sw - 2, sh - 2, 4 + (ph % 2), '#bcd2c1');  // ghosts of old, badly-erased marker
      px(sx + 24, sy + 3, 8, 3, '#bfd6c5');                          // one broad eraser smudge
      // CONTENT — a real working board: a two-node flow at the left, a bulleted list, a small bar chart.
      px(sx + 2, sy + 1, 12, 1, ink.red); px(sx + 2, sy + 2, 8, 1, shade(ink.red, 0.25));  // heading + rule
      px(sx + 2, sy + 5, 7, 4, '#c6dccb'); rr(sx + 2, sy + 5, 7, 4, ink.blue);               // node A
      px(sx + 3, sy + 6, 5, 2, '#c6dccb');
      px(sx + 14, sy + 5, 7, 4, '#c6dccb'); rr(sx + 14, sy + 5, 7, 4, ink.blue);             // node B
      px(sx + 15, sy + 6, 5, 2, '#c6dccb');
      px(sx + 9, sy + 6, 5, 1, ink.dk); px(sx + 12, sy + 5, 1, 3, ink.dk);                   // arrow A -> B
      for (let i = 0; i < 3; i++) {                                   // bulleted list, centre-right
        px(sx + 24, sy + 6 + i * 2, 1, 1, ink.red);
        px(sx + 26, sy + 6 + i * 2, 8 - i * 2, 1, ink.dk);
      }
      px(sx + 24, sy + 1, 6, 1, ink.blue);                            // list heading
      const chx = sx + sw - 12;                                       // bar chart, top-right
      px(chx, sy + 1, 1, 7, ink.dk); px(chx, sy + 7, 11, 1, ink.dk);
      for (let i = 0; i < 4; i++) px(chx + 2 + i * 2, sy + 7 - (2 + (U.hash('wb' + i) % 4)), 1, 2 + (U.hash('wb' + i) % 4), i === 3 ? ink.red : ink.blue);
      // magnets + sticky notes — paper on paper, held down, nothing lit
      px(sx + 34, sy + 2, 3, 3, '#e8cf5e'); px(sx + 34, sy + 2, 3, 1, '#f4e28c'); px(sx + 35, sy + 3, 2, 1, '#bda347');
      px(sx + 38, sy + 4, 3, 3, '#82c98f'); px(sx + 38, sy + 4, 3, 1, '#a9dcb2'); px(sx + 39, sy + 5, 1, 1, '#4a8a58');
      px(sx + 21, sy + 1, 1, 1, '#b8452e'); px(sx + 33, sy + 8, 1, 1, '#3a6aa0');            // bare magnets
      // marker tray bolted across the frame's bottom rail
      px(x + 3, bt + bh - 3, w - 6, 3, LINE);
      px(x + 4, bt + bh - 2, w - 8, 2, shade(r.face, 0.08));
      px(x + 4, bt + bh - 2, w - 8, 1, r.lit); keyEdge(x + 5, bt + bh - 2, w - 12, 1, 0.13);
      px(x + 7, bt + bh - 3, 5, 1, ink.red); px(x + 14, bt + bh - 3, 5, 1, ink.blue);
      px(x + 21, bt + bh - 3, 4, 1, '#2c8a5a'); px(x + 28, bt + bh - 3, 4, 2, '#8a98a8');    // markers + eraser block
      px(x + 28, bt + bh - 3, 4, 1, '#a8b6c4');
    };

    F.commswall = (x, y, w, h, f) => {
      // COMMS WALL (6x1, blocks:FALSE) — v4 REBUILD. The CATALOG says agents walk in FRONT of this, so the old
      // freestanding rack-row on stub feet was simply wrong: it is now a SHALLOW bulkhead unit hung off lugs,
      // casting onto the wall, never touching the deck. 72px is far too long for one motif stamped ten times,
      // so the span carries three DIFFERENT stations west->east — a patch bay where channels land, the QUEUE
      // glass in the middle (the hero, by area not brightness), and a channel stack that dispatches. One packet
      // crosses the whole run on the conduit rail; that is what makes it read as ONE bus instead of three props.
      const r = RAMP.steel, ph = (f && f.x) || 0, on = !!(f && f.work);
      const bt = y - 10, bh = 19;                                   // hangs y-10..y+8 — 3px of air under it
      kit.ctx.globalAlpha = 0.20; px(x + 2, bt + 3, w, bh, '#000'); kit.ctx.globalAlpha = 1;   // cast on the bulkhead
      for (const lx of [x + 6, x + 34, x + w - 9]) {                // wall lugs — no legs, nothing meets the floor
        px(lx, bt - 3, 2, 4, LINE); px(lx, bt - 3, 2, 1, shade(r.top, 0.20));
        rimEdge(lx + 1, bt - 2, 1, 3, 0.18);
      }
      chamf(x - 1, bt - 1, w + 2, bh + 2, LINE, 2);
      chamf(x, bt, w, bh, r.face, 2);
      px(x + 2, bt, w - 4, 1, r.top); keyEdge(x + 2, bt, 16, 1, 0.28);   // warm ceiling strip along the crown
      px(x, bt + 2, 1, bh - 4, r.lit); px(x + w - 1, bt + 2, 1, bh - 4, r.dk);
      rimEdge(x + w - 1, bt + 2, 1, bh - 4, 0.22);                  // cool sky bounce down the shade side
      px(x + 2, bt + bh - 2, w - 4, 1, shade(r.face, -0.26));
      px(x + 2, bt + bh - 1, w - 4, 1, r.ao);                       // shallow underside, NOT a floor line
      // CONDUIT RAIL — the only element that crosses all three stations
      px(x + 2, bt + 2, w - 4, 2, '#0e1a17');
      px(x + 2, bt + 2, w - 4, 1, shade(r.face, -0.42));
      for (let i = 0; i < 4; i++) {                                 // junction boxes at the station seams
        const jx = x + 4 + i * 17;
        px(jx, bt + 1, 4, 4, LINE); px(jx + 1, bt + 2, 2, 2, shade(r.face, 0.10));
        px(jx + 1, bt + 2, 2, 1, r.lit);
      }
      const run = w - 13;
      const pkx = x + 4 + Math.round((kit.now / (on ? 5 : 9) + ph * 20) % run);
      px(pkx, bt + 3, 5, 1, ACC.data); bloom(pkx, bt + 3, 5, 1, ACC.data, on ? 0.34 : 0.20);
      const tkx = x + 4 + Math.round((kit.now / 12 + 90 + ph * 13) % run);
      px(tkx, bt + 3, 3, 1, shade(ACC.data, -0.34)); bloom(tkx, bt + 3, 3, 1, ACC.data, 0.12);
      // WEST — PATCH BAY: cable() sag is what sells this as wiring instead of a printed grid
      const bx0 = x + 3;
      inset(bx0, bt + 5, 18, 12, '#111a18');
      for (let rj = 0; rj < 3; rj++) for (let c = 0; c < 6; c++) {
        const jx = bx0 + 2 + c * 3, jy = bt + 7 + rj * 3;
        px(jx, jy, 2, 2, '#0a1210'); px(jx, jy, 2, 1, shade(r.face, -0.16));
        px(jx, jy + 1, 1, 1, shade(r.face, 0.06));
      }
      const cords = [[0, 0, 3, 1, ACC.work], [1, 2, 4, 0, ACC.data], [2, 1, 5, 2, ACC.flow]];
      for (let i = 0; i < 3; i++) {
        const cd = cords[i];
        cable(bx0 + 2 + cd[0] * 3, bt + 8 + cd[1] * 3, bx0 + 2 + cd[2] * 3, bt + 8 + cd[3] * 3, 2.4, shade(cd[4], -0.58));
        const liveJ = blink(900, i * 0.4);                          // the plug lights as its channel carries
        px(bx0 + 2 + cd[0] * 3, bt + 7 + cd[1] * 3, 2, 2, liveJ ? cd[4] : shade(cd[4], -0.66));
        if (liveJ) bloom(bx0 + 2 + cd[0] * 3, bt + 7 + cd[1] * 3, 2, 2, cd[4], 0.20);
      }
      // CENTRE — QUEUE GLASS. Messages march EAST and one clears off the end; idle keeps phosphor, never a hole.
      const qx = x + 23, qw = 30, qy = bt + 5, qh = 12;
      inset(qx, qy, qw, qh, '#06100f');
      px(qx + 1, qy + 1, qw - 2, qh - 2, shade(ACC.data, on ? -0.80 : -0.88));
      const off = Math.floor((kit.now / (on ? 26 : 60)) % 6);
      for (let rj = 0; rj < 4; rj++) for (let k = -1; k < 6; k++) {
        const cxp = qx + 2 + k * 6 + off + (rj & 1);
        if (cxp < qx + 1 || cxp + 4 > qx + qw - 1) continue;
        const head = ((k + rj * 2) % 3) === 0;
        px(cxp, qy + 2 + rj * 2, 4, 1, head ? shade(ACC.data, 0.10) : shade(ACC.data, -0.46));
      }
      const disp = (kit.now % 1800) / 1800;                             // one message clears the queue every 1.8s
      if (disp < 0.30) {
        const dx = qx + 2 + Math.round((disp / 0.30) * (qw - 8));
        px(dx, qy + 1, 5, 1, '#dbf7ff'); bloom(dx, qy + 1, 5, 1, ACC.data, 0.36 * (1 - disp / 0.30));
      }
      scanl(qx + 1, qy + 1, qw - 2, qh - 2, 0.20);
      bloom(qx + 1, qy + 1, qw - 2, qh - 2, ACC.data, on ? 0.15 : 0.07);
      spill(qx, qy + qh, qw, ACC.data, on ? 0.16 : 0.08, 3);
      // EAST — CHANNEL STACK. Names are dash plates, not text: 14px would give VT323 ~4 characters of mush.
      const chx = x + 55;
      inset(chx, bt + 5, 14, 12, '#0d1512');
      for (let i = 0; i < 4; i++) {
        const cy = bt + 7 + i * 3;
        const up = blink(700 + i * 210, i * 0.6);
        px(chx + 1, cy, 1, 1, up ? ACC.work : '#14291f');
        if (up) bloom(chx + 1, cy, 1, 1, ACC.work, 0.22);
        px(chx + 3, cy, 5, 1, shade(r.face, 0.12));               // channel name plate
        px(chx + 3, cy + 1, 4, 1, shade(r.face, -0.34));
        for (let b = 0; b < 3; b++) {                               // signal meter, jittering
          const lvl = 1 + Math.floor((1 + Math.sin(kit.now / 240 + i * 1.7 + b)) * (on ? 0.9 : 0.45));
          px(chx + 9 + b, cy + 1 - (lvl - 1), 1, lvl, shade(ACC.data, b < 2 ? 0 : -0.3));
        }
      }
      rivets(x + 2, bt + 1, w - 4, bh - 2, shade(r.top, 0.22), r.ao);
      wear(x + 2, bt + 1, w - 4, bh - 2, 6, shade(r.face, -0.10));
    };

    F.fabricator = (x, y, w, h, f) => { // v4 apparel fabricator (3x2) — a framed gantry BAY, a feed line, an out-hopper
      const r = RAMP.steel, on = !!(f && f.work), ph = (f && f.x) || 0;
      shadow2(x + 1, y + h - 1, w - 2);
      deckPlate(x, y + 14, w, h - 14);
      deckSocket(x + w + 1, y + h - 3, on);
      cable(x + w - 3, y + 13, x + w + 2, y + h - 3, 2.4);
      for (const lx of [x + 2, x + w - 5]) {
        px(lx, y + 15, 3, 3, LINE); px(lx, y + 15, 1, 3, r.lit); px(lx + 1, y + 15, 1, 3, r.dk);
        rimEdge(lx + 2, y + 15, 1, 2, 0.16);
      }
      underAO(x + 5, y + 15, w - 10, 2);
      // OUT hopper on the plate — a 3x2 machine needs a visible in-end and out-end, not one big shape
      chamf(x + 12, y + 16, 12, 6, LINE, 1);
      px(x + 13, y + 17, 10, 4, shade(r.face, -0.18));
      px(x + 13, y + 17, 10, 1, r.face); keyEdge(x + 14, y + 17, 6, 1, 0.14);
      px(x + 13, y + 20, 10, 1, r.ao);
      px(x + 15, y + 18, 6, 2, '#d8d0c0'); px(x + 15, y + 18, 6, 1, '#ece4d6');   // folded output
      px(x + 17, y + 18, 2, 1, '#b8b0a0');
      // short south face: progress well + run/heater lamps
      chamf(x - 1, y + 9, w + 2, 7, LINE, 2);
      px(x, y + 10, w, 4, r.face);
      px(x, y + 10, w, 1, r.lit); keyEdge(x + 1, y + 10, w - 5, 1, 0.15);
      px(x, y + 11, 1, 3, shade(r.face, 0.08)); px(x + w - 1, y + 11, 1, 3, r.dk);
      rimEdge(x + w - 1, y + 11, 1, 3, 0.20);
      px(x, y + 13, w, 1, r.ao);
      inset(x + 3, y + 11, w - 14, 2, '#10161a');
      if (on) {
        const pw = 1 + Math.floor(((kit.now / 900) % 1) * (w - 17));
        px(x + 4, y + 11, pw, 1, '#ff9d2e');
        bloom(x + 4, y + 11, pw, 1, '#ff9d2e', 0.16);
      } else px(x + 4, y + 11, 2, 1, shade('#ff9d2e', -0.66));   // parked head still reads as a bar, not a dead slot
      px(x + w - 8, y + 11, 2, 2, (blink(400) && on) ? ACC.work : '#2a3a30');   // run light (kept 400)
      px(x + w - 5, y + 11, 1, 1, blink(900) ? ACC.flow : '#33291a');           // heater light (kept 900)
      // the chamfered casing top dominates
      chamf(x - 1, y - 4, w + 2, 14, LINE, 2);
      chamf(x, y - 3, w, 12, r.top, 2);
      px(x + 2, y - 3, w - 4, 1, r.sheen); keyEdge(x + 2, y - 3, 10, 1, 0.30);
      px(x, y - 1, 1, 9, r.lit); px(x + w - 1, y - 1, 1, 9, r.dk);
      rimEdge(x + w - 1, y - 1, 1, 9, 0.20);
      px(x + 2, y + 8, w - 4, 1, shade(r.top, -0.18));
      wear(x + 2, y + 5, w - 4, 3, 3, shade(r.top, -0.10));
      px(x + 1, y + 1, 3, 5, shade(r.top, -0.26)); px(x + 1, y + 1, 3, 1, shade(r.top, 0.10)); // access hatch
      px(x + 2, y + 3, 1, 1, r.sheen);
      for (let i = 0; i < 3; i++) { px(x + w - 5, y + 1 + i * 2, 3, 1, r.ao); px(x + w - 5, y + 2 + i * 2, 3, 1, shade(r.top, 0.08)); }
      // PRINT BAY: a heavy frame around the bed, so the window reads as a machine cavity and not a sticker
      const bx = x + 6, by = y - 1, bw = w - 14, bh = 6;
      px(bx - 2, by - 2, bw + 4, bh + 4, LINE);
      px(bx - 1, by - 1, bw + 2, bh + 2, shade(r.face, -0.34));
      px(bx - 1, by - 1, bw + 2, 1, shade(r.top, 0.10));
      px(bx - 1, by - 1, 1, bh + 2, shade(r.top, 0.06)); px(bx + bw, by - 1, 1, bh + 2, shade(r.top, -0.40));
      px(bx - 1, by + bh, bw + 2, 1, shade(r.top, -0.44));
      px(bx, by, bw, bh, on ? '#20282e' : '#161d22');            // bed plate — idle keeps a little sheen, never a hole
      px(bx, by, bw, 1, shade(r.face, -0.5));                  // recess shadow at the back of the well
      px(bx, by + 1, bw, 1, shade(r.top, -0.05));              // gantry rail
      if (on) {
        const hd = bx + 1 + Math.floor((kit.now / 120) % (bw - 3));  // moving print head (kept 120)
        px(bx, by + 3, bw, 3, shade('#ff9d2e', -0.55));        // laid-down material
        for (let i = 0; i < bw; i += 2) px(bx + i, by + 4, 1, 1, shade('#ff9d2e', -0.30));
        bloom(bx, by + 3, bw, 3, '#ff9d2e', 0.12 + 0.05 * Math.sin(kit.now / 300 + ph));
        px(hd, by + 1, 2, 4, '#8a98a8'); px(hd, by + 1, 2, 1, '#b6c2ce');   // carriage
        px(hd, by + 5, 2, 1, '#ffd9a0');                         // molten thread at the nozzle
        bloom(hd, by + 4, 2, 2, '#ff9d2e', 0.34);
        scanl(bx, by, bw, bh, 0.14);
        spill(bx - 1, by + bh + 1, bw + 2, '#ff9d2e', 0.18, 4);  // bay heat pooling down the casing top
      } else {
        px(bx + 1, by + 3, 3, 1, '#222c34');                     // parked gantry (kept)
        px(bx + bw - 3, by + 2, 1, 1, blink(1600, ph) ? '#ff9d2e' : '#33241a'); // standby (kept 1600)
      }
      // filament spool on the west flank + the feed tube arcing into the bay — plumbing is what says "machine"
      chamf(x - 3, y + 1, 7, 7, LINE, 1);
      px(x - 2, y + 2, 5, 5, shade(r.face, -0.10)); px(x - 2, y + 2, 5, 1, r.lit);
      rimEdge(x + 2, y + 3, 1, 4, 0.18);
      px(x - 1, y + 3, 3, 3, '#c98a3a'); px(x - 1, y + 3, 3, 1, shade('#c98a3a', 0.22));
      px(x, y + 4, 1, 1, '#10161a');                             // hub
      const spin = Math.floor(kit.now / 200) % 4;                    // rotation tell (kept 200)
      if (on) px(x - 1 + (spin % 3), y + (spin < 2 ? 3 : 5), 1, 1, shade('#c98a3a', 0.34));
      cable(x + 2, y + 3, bx + 2, by + 1, -2.2, '#2a2118');
    };

    F.vat = (x, y, w, h, f) => { // v4 wax vat (3x2) — dark basin body, LIT MENISCUS, firelight climbing the inner rim
      const r = RAMP.steel, on = !!(f && f.work), ph = (f && f.x) || 0;
      shadow2(x + 1, y + h - 1, w - 2);
      deckPlate(x, y + 15, w, h - 15);
      deckSocket(x + w + 1, y + h - 3, on);
      cable(x + w - 4, y + 14, x + w + 2, y + h - 3, 2.2);
      // candle tray on the plate — the vat's visible OUTPUT
      chamf(x + 3, y + 16, 15, 6, LINE, 1);
      px(x + 4, y + 17, 13, 4, shade(r.face, -0.18)); px(x + 4, y + 17, 13, 1, r.face);
      keyEdge(x + 5, y + 17, 8, 1, 0.14);
      px(x + 4, y + 20, 13, 1, r.ao);
      for (const c3 of [[x + 5, y + 18, 3], [x + 8, y + 17, 4], [x + 11, y + 18, 3]]) {
        px(c3[0], c3[1], 2, c3[2], '#c9a866'); px(c3[0], c3[1], 1, c3[2], '#dcc088');
        px(c3[0], c3[1], 2, 1, '#e6d0a0'); px(c3[0], c3[1] - 1, 1, 1, '#7a7266');   // wick (kept)
      }
      px(x + 14, y + 19, 2, 1, '#b89858');                       // wax drip (kept)
      // drum body — warm key down the west curve, cool sky bounce down the east
      chamf(x, y + 2, w, 15, LINE, 2);
      px(x + 1, y + 3, w - 2, 12, r.face);
      px(x + 1, y + 3, 2, 12, r.lit); keyEdge(x + 1, y + 4, 1, 9, 0.18);
      px(x + w - 3, y + 3, 2, 12, r.dk); rimEdge(x + w - 3, y + 4, 1, 9, 0.22);
      px(x + 2, y + 14, w - 4, 1, r.ao);
      px(x + 1, y + 8, w - 2, 1, shade(r.face, -0.30));        // welded hoop
      px(x + 1, y + 9, w - 2, 1, shade(r.face, 0.10));
      knurl(x + 4, y + 5, 8, 1, r.face);
      // BURNER: firelight leaks from the seam under the drum and is hottest at the pilot, not a uniform bar
      const heat = on ? 0.52 + 0.26 * Math.sin(kit.now / 250 + ph) : 0.15;
      for (let i = 0; i < w - 6; i++) {
        const a = heat * (0.32 + 0.68 * Math.exp(-Math.abs(i - (w - 6) * 0.34) / 7));
        kit.ctx.globalAlpha = Math.max(0, Math.min(0.85, a)); px(x + 3 + i, y + 11, 1, 1, '#ff5a2a');
      }
      kit.ctx.globalAlpha = 1;
      bloom(x + 5, y + 11, w - 10, 1, '#ff9d2e', heat * 0.20);
      for (let i = 0; i < (w - 6) / 4; i++) px(x + 3 + i * 4, y + 13, 2, 1, i % 2 ? '#caa84a' : '#28323a'); // hazard (kept)
      px(x + w - 7, y + 10, 5, 5, LINE);                         // temp gauge (kept)
      px(x + w - 6, y + 11, 3, 3, '#1b2226'); px(x + w - 6, y + 11, 3, 1, shade(r.face, 0.14));
      px(x + w - 5 + (on ? 1 : 0), y + 12, 1, 1, on ? ACC.flow : shade(ACC.flow, -0.55));  // needle swings hot
      // the OVAL RIM + molten pool dominate: dark body below the surface, light climbing UP the far wall
      const cx2 = x + w / 2, cy2 = y + 3;
      kit.ctx.save();
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2, w / 2, 7, 0, 0, 6.2832); kit.ctx.fillStyle = LINE; kit.ctx.fill();
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2, w / 2 - 1, 6, 0, 0, 6.2832); kit.ctx.fillStyle = r.top; kit.ctx.fill();
      kit.ctx.globalAlpha = 0.85; kit.ctx.strokeStyle = r.sheen; kit.ctx.lineWidth = 1;
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2 - 0.5, w / 2 - 2.5, 5, 0, Math.PI * 1.02, Math.PI * 1.98); kit.ctx.stroke();
      kit.ctx.globalAlpha = 0.30; kit.ctx.strokeStyle = SKY;             // cool bounce on the near rim
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2 - 0.5, w / 2 - 2.5, 5, 0, Math.PI * 0.08, Math.PI * 0.92); kit.ctx.stroke();
      kit.ctx.globalAlpha = 1;
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2, w / 2 - 3.5, 4.6, 0, 0, 6.2832); kit.ctx.fillStyle = '#1a1108'; kit.ctx.fill();
      kit.ctx.globalAlpha = on ? 0.46 : 0.22; kit.ctx.strokeStyle = '#ff9d2e'; kit.ctx.lineWidth = 1.4;
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2 - 0.4, w / 2 - 4.2, 4.0, 0, Math.PI * 1.05, Math.PI * 1.95); kit.ctx.stroke();
      kit.ctx.globalAlpha = 1;                                        // ^ the pool lighting the far inner wall
      const lvl = 3 + Math.round(Math.sin(kit.now / 900 + ph));       // wax level breathes (kept)
      const wrx = w / 2 - 4.5 - (4 - lvl) * 0.7, wry = 3.8 - (4 - lvl) * 0.4;
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2 + 0.5, wrx, wry, 0, 0, 6.2832); kit.ctx.fillStyle = on ? '#e0a03c' : '#8a6a30'; kit.ctx.fill();
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2 + 0.3, wrx - 1.6, wry - 1.1, 0, 0, 6.2832); kit.ctx.fillStyle = on ? '#ffd9a0' : '#b08a4a'; kit.ctx.fill();
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2 - 1.5, cy2 - 0.2, wrx * 0.42, wry * 0.4, 0, 0, 6.2832); kit.ctx.fillStyle = on ? '#fff0cc' : '#c8a366'; kit.ctx.fill();
      kit.ctx.globalAlpha = 0.8; kit.ctx.strokeStyle = '#fff4dd'; kit.ctx.lineWidth = 1;   // the LIT MENISCUS on the near lip
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2 + 0.5, Math.max(0.6, wrx - 0.4), Math.max(0.6, wry - 0.4), 0, Math.PI * 0.10, Math.PI * 0.90); kit.ctx.stroke();
      kit.ctx.globalAlpha = 1;
      px(Math.round(cx2 - wrx) + 1, cy2, 1, 1, '#f0c890');        // meniscus catch (kept)
      px(x + 6 + Math.floor((kit.now / 500) % (w - 14)), cy2 - 1, 2, 1, '#fff4dd');  // shimmer (kept)
      const stx = x + 7 + Math.floor((0.5 + 0.5 * Math.sin(kit.now / 1300 + ph)) * (w - 15));  // stirrer sweep (kept)
      px(stx, cy2 - 4, 1, 5, '#8a98a8'); px(stx, cy2 - 4, 1, 1, '#aab8c8'); px(stx + 1, cy2 - 3, 1, 3, '#3e4a54');
      px(stx - 1, cy2 + 1, 3, 1, '#f0c890'); px(stx - 2, cy2 + 2, 5, 1, shade('#f0c890', -0.35));  // wake
      kit.ctx.restore();
      // stirrer GANTRY bridging the basin — the paddle hangs off it instead of floating over the wax
      px(x + 4, y - 4, w - 8, 2, LINE); px(x + 5, y - 4, w - 10, 1, r.top);
      keyEdge(x + 5, y - 4, 8, 1, 0.24);
      px(x + 4, y - 3, 2, 5, LINE); px(x + w - 6, y - 3, 2, 5, LINE);
      px(x + 4, y - 3, 1, 5, r.lit); px(x + w - 5, y - 3, 1, 5, r.dk);
      px(stx, y - 3, 1, 2, '#6a7884');                            // shaft up to the rail
      glow(x + 5, y - 3, w - 10, 1, '#ff9d2e', on ? 0.30 : 0.12); // the pool lights the gantry's underside
      if (on && blink(300, ph)) { px(x + (w >> 1), y - 7, 1, 2, '#ff9d2e'); px(x + (w >> 1), y - 8, 1, 1, ACC.flow); } // flame test (kept)
      bloom(x + 5, y - 1, w - 10, 8, '#ff9d2e', (on ? 0.15 : 0.06) + 0.04 * Math.sin(kit.now / 700 + ph));
    };

    F.easel = (x, y, w, h, f) => {
      // EASEL (3x2) — v6. The v4 version had an easel's ANATOMY (A-frame, ledge, canvas) and still read as
      // a CRT MONITOR ON A STAND, because of one decision: the canvas was a DARK WELL — inset() over
      // #170f22, with an idle ground of #1d1528. Dark rectangle in a heavy frame on legs IS a monitor;
      // that is the same shape the console and tacscreen props use, and no amount of easel joinery around
      // it can win the argument. A canvas is the LIGHTEST thing in the room — primed linen — so the ground
      // is now cream and the picture is painted in dark pigment ON it, which is the correct polarity and
      // fixes the read on its own. Three supporting changes: the frame goes to warm TIMBER (v4 used
      // RAMP.gun, i.e. the same metal as the lockers), the centre mast now rises ABOVE the canvas the way
      // a real easel's does, and the ledge carries brushes and a palette so the prop reads as in use.
      const on = !!(f && f.work), ph = (f && f.x) || 0;
      const WD = '#7a5a34', WD_LIT = '#a37c4c', WD_DK = '#432d16';
      const LIN = '#d9cfbc', LIN_LIT = '#f2e9d6', LIN_DK = '#9d9483';   // primed linen
      const cx0 = x + 8, cy0 = y - 9, cw = w - 16, ch = 18;             // the canvas face
      shadow2(x + 3, y + h - 1, w - 6);
      // ---- CENTRE MAST, rising past the canvas top. This overshoot is the single silhouette cue that
      // separates an easel from any other framed panel on a stand, and v4 stopped the mast at the canvas.
      px(x + (w >> 1) - 1, cy0 - 5, 3, h - cy0 + y + 3, LINE);
      px(x + (w >> 1), cy0 - 4, 1, h - cy0 + y + 1, WD);
      px(x + (w >> 1), cy0 - 4, 1, 4, WD_LIT); keyEdge(x + (w >> 1), cy0 - 4, 1, 3, 0.20);
      rimEdge(x + (w >> 1), cy0 + 12, 1, 6, 0.16);
      // ---- SPLAYED FRONT LEGS. Kept from v4 (the geometry was never the problem) but in timber.
      for (const pair of [[x + 10, x + 4], [x + w - 12, x + w - 6]]) {
        const tx = pair[0], fx2 = pair[1];
        for (let i = 0; i < 9; i++) px(Math.round(tx + (fx2 - tx) * (i / 8)) - 1, y + 5 + i * 2, 4, 3, LINE);
        for (let i = 0; i < 9; i++) {
          const lx = Math.round(tx + (fx2 - tx) * (i / 8));
          px(lx, y + 5 + i * 2, 1, 2, WD_LIT); px(lx + 1, y + 5 + i * 2, 1, 2, WD_DK);
        }
        px(fx2 - 1, y + h - 2, 4, 2, LINE); px(fx2, y + h - 2, 2, 1, WD);
        px(fx2 - 1, y + h - 1, 4, 1, '#0a0d10');                       // foot contact
        keyEdge(fx2, y + h - 3, 1, 2, 0.16);
      }
      cable(x + 6, y + 17, x + w - 8, y + 17, 2.6, '#2b2016');         // slack tension cord across the A
      // ---- CANVAS: a stretcher frame in timber, then PRIMED LINEN. The top edge of the stretcher is
      // drawn as a lit 1px band standing proud of the face — that reads as the canvas LEANING BACK.
      chamf(cx0 - 2, cy0 - 2, cw + 4, ch + 4, LINE, 2);
      chamf(cx0 - 1, cy0 - 1, cw + 2, ch + 2, WD, 1);
      px(cx0, cy0 - 2, cw, 1, WD_LIT); keyEdge(cx0 + 1, cy0 - 2, 7, 1, 0.26);   // the proud top edge
      px(cx0 - 1, cy0 + 1, 1, ch - 2, WD_LIT); px(cx0 + cw, cy0 + 1, 1, ch - 2, WD_DK);
      rimEdge(cx0 + cw, cy0 + 1, 1, ch - 2, 0.20);
      px(cx0 - 1, cy0 + ch, cw + 2, 1, shade(WD_DK, -0.20));         // the frame's bottom rail, in shade
      px(cx0, cy0, cw, ch, LIN);                                       // PRIMED LINEN — the light ground
      px(cx0, cy0, cw, 1, LIN_LIT);                                    // the top of the weave takes the key
      px(cx0, cy0, 1, ch, shade(LIN, 0.05)); px(cx0 + cw - 1, cy0, 1, ch, LIN_DK);
      for (let i = 0; i < 3; i++) px(cx0 + 1, cy0 + 4 + i * 5, cw - 2, 1, shade(LIN, -0.06));   // weave
      px(cx0, cy0 + ch - 1, cw, 1, shade(LIN, -0.16));               // the ledge's shadow on the linen
      // ---- THE PICTURE. Dark pigment on the light ground, in both states. Idle is a charcoal LAY-IN
      // (horizon, a figure blocked in, a couple of construction lines); working paints it in, top-down.
      // It is a PORTRAIT easel, so the lay-in is a bust: head, neck, then shoulders spreading wider than
      // the head. A first draft blocked a torso and a second "mass" beside it and the pair read as a chess
      // piece next to a bottle — on a 20px canvas the shoulder line is the only cue that says "a person".
      const PG = '#4b4034', PG2 = '#6d6152';
      px(cx0 + 7, cy0 + 3, 5, 5, PG);                                  // head
      px(cx0 + 8, cy0 + 2, 3, 1, shade(PG, -0.20));                  // crown
      px(cx0 + 8, cy0 + 8, 3, 2, shade(PG, 0.10));                   // neck
      // shoulders — TAPERED, and they must not touch the canvas edges. A first draft ran them 13px wide
      // at a constant width and the bust read as a dark BAR under a blob: a rectangle spanning the picture
      // is a horizon, not a body. Widening row by row, with linen left either side, is what makes it read.
      for (let j = 0; j < 5; j++) px(cx0 + 8 - j - 1, cy0 + 10 + j, 5 + (j + 1) * 2, 1, PG);
      px(cx0 + 6, cy0 + 10, 7, 1, PG2);                                // the lit top of the shoulder line
      px(cx0 + 6, cy0 + 12, 2, 3, shade(PG, -0.18)); px(cx0 + 11, cy0 + 12, 2, 3, shade(PG, -0.18));
      px(cx0 + 1, cy0 + 9, 5, 1, shade(LIN, -0.20));                 // the ground line, BEHIND the sitter
      px(cx0 + cw - 6, cy0 + 9, 5, 1, shade(LIN, -0.20));
      px(cx0 + 2, cy0 + 6, 3, 1, shade(LIN, -0.14));                 // two construction marks, still showing
      px(cx0 + cw - 5, cy0 + 5, 3, 1, shade(LIN, -0.14));
      if (on) {
        // THE REVEAL PAINTS THE PICTURE, IT DOES NOT ERASE IT. A first version filled every revealed row
        // edge-to-edge with ACC.lounge, so "working" replaced the portrait with a flat magenta flag and
        // the face survived only as a peach square floating in it. The reveal now lays a muted BACKDROP
        // and then re-stamps the same head/neck/shoulder geometry in painted tones over it — same shapes
        // as the lay-in, in colour, which is what finishing a canvas actually looks like.
        const BKD = '#6b4257', SKN = '#f0c69c', HAIR = '#3a2430', GRB = shade(ACC.lounge, -0.34);
        const rev = (kit.now / 2400) % 1, rh = Math.max(1, Math.min(ch - 2, Math.floor((ch - 2) * rev) + 1));
        const done = (ry, rhh) => Math.max(0, Math.min(rhh, rh - (ry - cy0 - 1)));   // rows of a band painted
        for (let j = 0; j < rh; j++)                                   // the backdrop wash, warm at the top
          px(cx0 + 1, cy0 + 1 + j, cw - 2, 1, shade(BKD, 0.14 * (1 - j / ch)));
        let d = done(cy0 + 2, 1); if (d) px(cx0 + 8, cy0 + 2, 3, d, HAIR);            // crown
        d = done(cy0 + 3, 5); if (d) { px(cx0 + 7, cy0 + 3, 5, d, SKN);               // head
          px(cx0 + 7, cy0 + 3, 1, d, shade(SKN, -0.22)); px(cx0 + 7, cy0 + 3, 5, 1, HAIR); }
        if (rh > 5) { px(cx0 + 8, cy0 + 5, 1, 1, '#2a1a24'); px(cx0 + 10, cy0 + 5, 1, 1, '#2a1a24'); }
        d = done(cy0 + 8, 2); if (d) px(cx0 + 8, cy0 + 8, 3, d, shade(SKN, -0.16));  // neck
        for (let j = 0; j < 5; j++)                                    // shoulders, in the sitter's garment
          if (done(cy0 + 10 + j, 1)) px(cx0 + 8 - j - 1, cy0 + 10 + j, 5 + (j + 1) * 2, 1, j ? GRB : shade(GRB, 0.22));
        // the wet edge — the only bright pixel this prop ever shows, and it exists only while a row is wet
        if (rh < ch - 2) px(cx0 + 1, cy0 + 1 + rh, cw - 2, 1, blink(120, ph) ? '#ffe4f6' : ACC.lounge);
        bloom(cx0 + 1, cy0 + 1, cw - 2, rh, ACC.lounge, 0.09);
      } else {
        px(cx0 + cw - 3, cy0 + ch - 3, 1, 1, blink(1600, ph) ? shade(ACC.flow, -0.30) : '#8d8474');   // a pin
      }
      // ---- PAINT LEDGE bolted across the front legs, with the tools on it
      chamf(x + 5, y + 12, w - 10, 5, LINE, 1);
      px(x + 6, y + 13, w - 12, 3, WD); px(x + 6, y + 13, w - 12, 1, WD_LIT);
      keyEdge(x + 7, y + 13, 8, 1, 0.15);
      px(x + 6, y + 15, w - 12, 1, shade(WD_DK, -0.20));
      // TOOLS. Both of these must clear the canvas: a first pass stood the brush jar at x+7 and hooked the
      // palette at x+w-15, and since the canvas face spans cx0..cx0+cw (x+8 .. x+28) BOTH were painted
      // straight over the picture. The canvas owns the middle; the tools get the two clear side strips.
      px(x + 1, y + 8, 5, 5, '#26303a'); px(x + 1, y + 8, 5, 1, '#3d4a56');   // brush jar, west of the frame
      px(x + 1, y + 12, 5, 1, '#151c22');
      for (let i = 0; i < 3; i++) {                                    // brushes: verticals that say "in use"
        const bxx = x + 2 + i;
        px(bxx, y + 3 + i, 1, 6 - i, '#8a6a42');
        px(bxx, y + 3 + i, 1, 1, ['#c8c0b0', '#a33a3a', '#4ad9ff'][i]);
      }
      // PALETTE lying on the ledge, east of the canvas and BELOW its bottom rail
      chamf(x + w - 12, y + 11, 11, 5, LINE, 1);
      chamf(x + w - 11, y + 12, 9, 3, '#9d8a6c', 1); px(x + w - 11, y + 12, 9, 1, '#bda887');
      px(x + w - 5, y + 13, 2, 1, shade('#9d8a6c', -0.44));          // the thumb hole
      for (const dab of [[x + w - 10, ACC.lounge], [x + w - 8, ACC.data], [x + w - 6, ACC.flow]])
        px(dab[0], y + 12, 1, 1, shade(dab[1], -0.20));
      px(x + 12, y + 15, 1, 1, shade(ACC.lounge, -0.20)); px(x + 17, y + 15, 1, 1, shade(ACC.data, -0.20));
      if (on) spill(x + 8, y + 12, w - 16, ACC.lounge, 0.18, 4);       // the wet canvas throws colour down
    };

    F.ticker = (x, y, w, h, f) => {
      // TICKER (4x1) — v4. Differentiated by PROPORTION and by lit-area TEXTURE: a long letterbox marquee
      // (48x9 of glass) on two raked struts, and the crawl is drawn as a real LED DOT MATRIX rather than
      // canvas text — dots survive the 3x zoom that 7px type does not, and they read as a ticker instantly.
      const r = RAMP.steel, ph = (f && f.x) || 0, on = !!(f && f.work);
      const bt = y - 7, bh = 11;                                      // marquee rides y-7..y+3
      shadow2(x + 4, y + h - 1, w - 8);
      // two RAKED struts + splayed pads: the family's other floor props stand plumb, this one leans
      for (const s of [-1, 1]) {
        const bx = x + (w >> 1) + s * 13;
        for (let j = 0; j < 8; j++) px(bx + s * Math.floor(j / 2), y + 3 + j, 3, 1, LINE);
        for (let j = 0; j < 8; j++) {
          px(bx + s * Math.floor(j / 2), y + 3 + j, 1, 1, s < 0 ? r.lit : shade(r.face, 0.06));
          px(bx + s * Math.floor(j / 2) + 1, y + 3 + j, 1, 1, r.dk);
        }
        chamf(bx + s * 4 - 3, y + h - 2, 9, 2, LINE, 1);
        px(bx + s * 4 - 2, y + h - 2, 7, 1, r.face); px(bx + s * 4 - 2, y + h - 1, 7, 1, r.ao);
        kit.ctx.globalAlpha = 0.28; px(bx + s * 4 - 3, y + h, 9, 1, '#000'); kit.ctx.globalAlpha = 1;
      }
      cable(x + (w >> 1) + 10, y + 4, x + (w >> 1) + 17, y + h - 2, 2);
      // slim chamfered housing — shallow enough that the lit band IS the silhouette
      chamf(x - 1, bt - 1, w + 2, bh + 2, LINE, 2);
      chamf(x, bt, w, bh, r.face, 2);
      px(x + 2, bt, w - 4, 1, r.top); keyEdge(x + 2, bt, 12, 1, 0.28);
      px(x, bt + 2, 1, bh - 4, r.lit); px(x + w - 1, bt + 2, 1, bh - 4, r.dk);
      rimEdge(x + w - 1, bt + 2, 1, bh - 4, 0.22);
      px(x + 2, bt + bh - 1, w - 4, 1, r.ao);
      for (const sxx of [x + 2, x + w - 3]) px(sxx, bt + 1, 1, 1, shade(r.top, 0.28));
      const gx = x + 2, gy = bt + 2, gw = w - 4, gh = 7;
      px(gx - 1, gy - 1, gw + 2, gh + 2, '#04100a');
      px(gx, gy, gw, gh, on ? '#08190e' : '#06120a');                 // never a black hole when idle
      // MATRIX CRAWL — 4-column cells (3 lit columns + 1 gap) scrolling west, with a dim phosphor trail
      // one pixel behind. Colour groups alternate so the stream reads as separate quotes, not one smear.
      const off = Math.floor(kit.now / 90 + ph * 7);
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < gw; i++) {
          const col = i + off + pass;
          if (col % 4 === 3) continue;                                // inter-glyph gap
          const cell = Math.floor(col / 4);
          if (cell % 11 > 8) continue;                                // word breaks
          const grp = Math.floor(cell / 11) % 3;
          const bits = U.hash('tkm' + cell + (col % 4)) & 31;
          const base = grp === 1 ? ACC.flow : '#9bff4a';
          const c = pass ? shade(base, -0.62) : shade(base, on ? 0 : -0.42);
          for (let j = 0; j < 5; j++) if (bits & (1 << j)) px(gx + i, gy + j, 1, 1, c);
        }
      }
      px(gx, gy + 5, gw, 1, '#0d1f10');                               // lane divider
      for (let i = 0; i < gw - 1; i += 3) {                           // lower lane: up/down move ticks
        const k = (U.hash('tkv' + i + Math.floor(kit.now / 1400)) % 3);
        px(gx + i, gy + 6, 2, 1, k === 0 ? shade(ACC.work, on ? 0 : -0.4)
          : k === 1 ? shade(ACC.flow, on ? -0.1 : -0.5) : '#1c3a22');
      }
      scanl(gx, gy, gw, gh, on ? 0.14 : 0.22);
      bloom(gx, gy, gw, 5, '#9bff4a', (0.13 + 0.03 * Math.sin(kit.now / 700 + ph)) * (on ? 1 : 0.6));
      spill(x + 2, bt + bh, w - 4, '#9bff4a', on ? 0.17 : 0.10, 5);   // the crawl lights the deck below it
      px(x + 2, bt + bh - 3, 1, 1, blink(700, ph) ? '#9bff4a' : '#1c2a1a');   // power LED (kept)
      for (let i = 0; i < 6; i++) px(x + w - 22 + i * 3, bt + bh - 3, 2, 1, '#0c1410');  // vent slits, east end
    };

    F.chartwall = (x, y, w, h, f) => {
      // CHART WALL (3x1) — v4. The old version was three identical line panels on rolling posts. Now it is
      // a signage TOTEM on one cast column (a fourth distinct mount for this family) and the three panels
      // carry three DIFFERENT chart types — trace / histogram / stacked area — so the bank reads as a
      // dashboard at a glance instead of as three copies of the same squiggle.
      // ANCHOR: the bank rides low enough that its bottom third lands in the PLACED tile, and it stands on a
      // STOUT cast neck + splayed foot that live wholly inside the footprint — the sweep had a 6px stick
      // holding a 36x17 head entirely north of the tile the player clicked.
      const r = RAMP.steel, ph = (f && f.x) || 0, on = !!(f && f.work);
      const bt = y - 9, bh = 15;                                      // head rides y-9..y+5
      const g0 = on ? 1 : 0.62;
      shadow2(x + 5, y + h - 1, w - 10);
      // splayed cast base + a STOUT tapered neck — the whole mount sits in the footprint
      chamf(x + 6, y + h - 4, w - 12, 4, LINE, 2);
      px(x + 7, y + h - 3, w - 14, 2, r.face);
      px(x + 7, y + h - 3, w - 14, 1, r.lit); keyEdge(x + 8, y + h - 3, 8, 1, 0.16);
      px(x + 7, y + h - 1, w - 14, 1, r.ao);
      for (let j = 0; j < 5; j++) {                                   // neck widens toward the foot
        const cw = 12 + (j > 1 ? 2 : 0) + (j > 3 ? 2 : 0), cx0 = x + (w >> 1) - (cw >> 1);
        px(cx0 - 1, y + 5 + j, cw + 2, 1, LINE);
        px(cx0, y + 5 + j, 1, 1, r.lit); px(cx0 + 1, y + 5 + j, cw - 2, 1, r.face); px(cx0 + cw - 1, y + 5 + j, 1, 1, r.dk);
      }
      px(x + (w >> 1) - 5, y + 8, 10, 1, shade(r.face, -0.30));     // cast seam across the neck
      rimEdge(x + (w >> 1) + 5, y + 6, 1, 4, 0.18);
      cable(x + (w >> 1) + 7, y + 7, x + (w >> 1) + 11, y + h - 2, 1.6);
      // chamfered head housing
      chamf(x - 1, bt - 1, w + 2, bh + 2, LINE, 2);
      chamf(x, bt, w, bh, r.face, 2);
      px(x + 2, bt, w - 4, 1, r.top); keyEdge(x + 2, bt, 11, 1, 0.28);
      px(x, bt + 2, 1, bh - 4, r.lit); px(x + w - 1, bt + 2, 1, bh - 4, r.dk);
      rimEdge(x + w - 1, bt + 2, 1, bh - 4, 0.22);
      px(x + 2, bt + bh - 1, w - 4, 1, r.ao);
      for (const sxx of [x + 2, x + w - 3]) { px(sxx, bt + 1, 1, 1, shade(r.top, 0.28)); px(sxx, bt + bh - 2, 1, 1, r.ao); }
      wear(x + 1, bt + 1, w - 2, bh - 2, 3, shade(r.face, -0.10));
      // THREE PANELS, THREE CHART TYPES
      const ACCS = [ACC.data, ACC.flow, ACC.mem], pw = 10, pyy = bt + 2, phh = 10;
      for (let i = 0; i < 3; i++) {
        const p0 = x + 2 + i * 11, acc = ACCS[i], lit = shade(acc, on ? 0 : -0.45);
        inset(p0, pyy, pw, phh, '#0c1218');
        px(p0 + 1, pyy + 1, pw - 2, phh - 2, on ? '#0b1620' : '#091119');   // panel ground keeps phosphor
        px(p0 + 1, pyy + 1, 4, 1, lit);                               // colour tab naming the panel (kept)
        px(p0 + 1, pyy + 2, pw - 2, 1, '#141c26');                    // header rule
        for (let gxx = 1; gxx < pw - 1; gxx += 3) px(p0 + gxx, pyy + 3, 1, phh - 4, '#131b24');  // graticule
        px(p0 + 1, pyy + 6, pw - 2, 1, '#182029');                    // mid gridline
        const bx0 = p0 + 1, bw0 = pw - 2, by0 = pyy + 3, bh0 = 6;
        if (i === 0) {                                                // TRACE — dim echo behind the live line
          kit.ctx.save(); kit.ctx.lineWidth = 1;
          kit.ctx.strokeStyle = shade(acc, -0.72); kit.ctx.beginPath();
          for (let j = 0; j < bw0; j++) {
            const yy = by0 + bh0 - 1 - (U.hash('ch0' + ((j + 3) >> 1)) % 5);
            j ? kit.ctx.lineTo(bx0 + j, yy) : kit.ctx.moveTo(bx0 + j, yy);
          }
          kit.ctx.stroke();
          kit.ctx.strokeStyle = lit; kit.ctx.beginPath();
          for (let j = 0; j < bw0; j++) {
            const yy = by0 + bh0 - 1 - (U.hash('ch0' + (j >> 1)) % 5);
            j ? kit.ctx.lineTo(bx0 + j, yy) : kit.ctx.moveTo(bx0 + j, yy);
          }
          kit.ctx.stroke(); kit.ctx.restore();
        } else if (i === 1) {                                         // HISTOGRAM — solid bars off a baseline
          for (let j = 0; j < bw0; j += 2) {
            const v = 1 + Math.floor((1 + Math.sin(kit.now / 340 + j * 0.9 + ph)) * (on ? 1.8 : 0.8));
            px(bx0 + j, by0 + bh0 - v, 1, v, lit);
            px(bx0 + j, by0 + bh0 - v, 1, 1, on ? shade(acc, 0.35) : shade(acc, -0.3));   // bar cap
          }
          px(bx0, by0 + bh0, bw0, 1, shade(acc, -0.55));            // baseline
        } else {                                                      // STACKED AREA — filled, not a line
          for (let j = 0; j < bw0; j++) {
            const v = 2 + (U.hash('ch2' + (j >> 1)) % 4);
            px(bx0 + j, by0 + bh0 - v, 1, v, shade(acc, on ? -0.42 : -0.68));
            px(bx0 + j, by0 + bh0 - v, 1, 1, lit);                    // the surface of the area
            px(bx0 + j, by0 + bh0 - 1, 1, 1, shade(acc, -0.6));     // darker lower band
          }
        }
        px(bx0 + bw0 - 1, by0 + (Math.floor(kit.now / 400 + i + ph) % 4), 1, 1, on ? '#e8f4ff' : lit);  // live tick (kept)
        scanl(p0 + 1, pyy + 1, pw - 2, phh - 2, on ? 0.14 : 0.22);
        bloom(p0 + 1, pyy + 1, pw - 2, phh - 2, acc, 0.11 * g0);
        if (i < 2) px(p0 + pw, pyy + 3, 1, 5, '#121820');             // inter-panel conduit (kept)
      }
      spill(x + 3, bt + bh, w - 6, ACC.data, 0.14 * g0, 4);           // the bank lights its own column
      for (let i = 0; i < 3; i++)                                     // feed lamps on the bottom rail
        px(x + 4 + i * 11, bt + bh - 3, 2, 1, blink(850, i + ph) ? shade(ACCS[i], on ? 0 : -0.45) : '#1c2630');
    };

    F.wartable = (x, y, w, h, f) => {   // v4 WAR TABLE (5x2) — the room's centrepiece: a lit map you look DOWN on
      // The family's failure mode is seven glowing rectangles, so this one is deliberately NOT a screen: it is a
      // 60x24 horizontal SLAB whose whole top face is the emitter. Read is (1) a huge oval-cornered map well
      // sunk into a heavy chamfered top, (2) a raised rail with grab-handles running the long edges — the thing
      // officers lean on — and (3) light SPILLING off the table's front lip onto the deck, which is what sells a
      // downward-facing emitter. Alert rose is the map's contact colour (it plots threats); ACC.flow amber is the
      // reticle. f.work = a run is live -> more contacts resolve, sweep speeds up, spill doubles.
      const r = RAMP.gun, ph = (f && f.x) || 0, on = !!(f && f.work);
      const ROSE = '#ff5c7a', ROSEH = '#ffb0c0';
      const topT = y + 1, topH = h - 12;                              // top face rows; south face + legs below
      shadow2(x + 2, y + h - 1, w - 4);
      deckPlate(x + 2, y + h - 5, w - 4, 5);                          // the table is bolted, not wheeled
      deckSocket(x + w + 1, y + h - 3, on);
      cable(x + w - 6, y + h - 8, x + w + 2, y + h - 3, 2.4);
      // FOUR chunky legs — a 60px slab on two legs reads as a shelf; four says table
      for (const lx of [x + 3, x + 17, x + w - 20, x + w - 6]) {
        px(lx, y + h - 7, 3, 6, LINE);
        px(lx, y + h - 7, 1, 6, r.lit); px(lx + 1, y + h - 7, 1, 6, r.dk);
        rimEdge(lx + 2, y + h - 6, 1, 4, 0.16);
        kit.ctx.globalAlpha = 0.30; px(lx - 1, y + h - 1, 5, 1, '#000'); kit.ctx.globalAlpha = 1;
      }
      underAO(x + 6, y + h - 7, w - 12, 3);
      // SOUTH FACE — short, with a recessed edge-control channel; the map light pools down it
      chamf(x - 1, y + h - 13, w + 2, 8, LINE, 2);
      px(x, y + h - 12, w, 6, r.face);
      px(x, y + h - 12, w, 1, r.lit); keyEdge(x + 2, y + h - 12, 14, 1, 0.16);   // catch under the top's overhang
      px(x, y + h - 11, 1, 5, shade(r.face, 0.08)); px(x + w - 1, y + h - 11, 1, 5, r.dk);
      rimEdge(x + w - 1, y + h - 11, 1, 5, 0.20);
      px(x, y + h - 7, w, 1, r.ao);
      // two operator stations on the face: a rose contact bank west, an amber tasking bank east (kept blinks)
      inset(x + 7, y + h - 11, 8, 3, '#241218');
      for (let i = 0; i < 3; i++) px(x + 8 + i * 2, y + h - 10, 1, 1, blink(500, i + ph) ? ROSE : '#3a2030');
      inset(x + w - 15, y + h - 11, 8, 3, '#241218');
      for (let i = 0; i < 3; i++) px(x + w - 14 + i * 2, y + h - 10, 1, 1, blink(700, i + 4 + ph) ? ACC.flow : '#3a3020');
      knurl(x + 20, y + h - 9, 18, 1, r.face);                        // machined lean-rail grip across the middle
      // THE TOP — heavy chamfer so the 60px slab has real corners, warm crown key on the back edge
      chamf(x - 1, y - 1, w + 2, topH + 3, LINE, 3);
      chamf(x, y, w, topH + 1, r.top, 3);
      px(x + 3, y, w - 6, 1, r.sheen); keyEdge(x + 3, y, 16, 1, 0.28);
      px(x, y + 2, 1, topH - 3, r.lit); px(x + w - 1, y + 2, 1, topH - 3, r.dk);
      rimEdge(x + w - 1, y + 2, 1, topH - 3, 0.20);
      px(x + 3, y + topH, w - 6, 1, shade(r.top, -0.20));           // front lip of the top
      wear(x + 2, y + 1, w - 4, topH - 2, 5, shade(r.top, -0.09));
      // RAISED EDGE RAIL along the long sides + corner grab-handles: the officers-lean-here detail
      px(x + 4, y + 1, w - 8, 1, shade(r.top, 0.16));
      for (const gx of [x + 5, x + w - 12]) {
        px(gx, y + 1, 7, 2, shade(r.top, 0.10)); px(gx, y + 1, 7, 1, r.sheen);
        px(gx + 1, y + 2, 5, 1, shade(r.top, -0.30));              // the finger gap under the handle
      }
      // MAP WELL — one big oval-cornered recess, the prop's single dominant lit shape
      const wx = x + 5, wy = topT + 2, ww = w - 10, wh = topH - 5;
      chamf(wx - 2, wy - 2, ww + 4, wh + 4, '#080407', 2);            // well surround, deeper than inset()
      chamf(wx - 1, wy - 1, ww + 2, wh + 2, shade(r.top, -0.62), 2);
      px(wx - 1, wy - 1, ww + 2, 1, shade(r.top, -0.78));           // shadow cast by the north lip INTO the well
      chamf(wx, wy, ww, wh, on ? '#1c0d14' : '#150a10', 1);           // idle map keeps chart-glass, never dead black
      // chart substrate: a sector grid + a coastline-ish landmass, so it reads as a MAP not as noise
      for (let gx = 6; gx < ww - 2; gx += 7) px(wx + gx, wy + 1, 1, wh - 2, on ? '#3a1c28' : '#2a141d');
      for (let gy = 2; gy < wh - 1; gy += 3) px(wx + 1, wy + gy, ww - 2, 1, on ? '#331823' : '#26121a');
      for (let i = 0; i < 9; i++) {                                   // one continuous landmass blob, deterministic
        const hx = U.hash('wt' + i), bx = wx + 4 + (hx % (ww - 12));
        px(bx, wy + 2 + ((hx >> 4) % Math.max(1, wh - 5)), 3 + (hx % 4), 1, on ? '#4a2432' : '#301a24');
      }
      // CONTACTS — plotted blips with expanding pulse rings; more of them resolve while a run is live
      const N = on ? 6 : 4;
      const a0 = 0.5 + 0.3 * Math.sin(kit.now / 500);
      for (let i = 0; i < N; i++) {
        const bx = wx + 4 + i * Math.floor((ww - 8) / N), by = wy + 1 + (i % 3) * Math.max(1, Math.floor((wh - 2) / 3));
        kit.ctx.globalAlpha = a0; px(bx, by, 2, 2, ROSE); kit.ctx.globalAlpha = 1;
        px(bx, by, 1, 1, ROSEH);                                      // blip core
        const rad = ((kit.now / 600 + i * 0.4) % 1) * 3;
        kit.ctx.save();
        kit.ctx.strokeStyle = ROSE; kit.ctx.globalAlpha = a0 * (1 - rad / 3);
        kit.ctx.beginPath(); kit.ctx.arc(bx + 1, by + 1, rad + 1, 0, 6.2832); kit.ctx.stroke();
        kit.ctx.restore();
        if (i === 0) bloom(bx, by, 2, 2, ROSE, 0.20);
      }
      // TARGETING RETICLE stepping between contacts — amber corner brackets (kept behaviour)
      const tgt = Math.floor(kit.now / 2400) % N;
      const tx2 = wx + 4 + tgt * Math.floor((ww - 8) / N), ty2 = wy + 1 + (tgt % 3) * Math.max(1, Math.floor((wh - 2) / 3));
      if (blink(300)) {
        px(tx2 - 2, ty2 - 1, 2, 1, ACC.flow); px(tx2 + 2, ty2 - 1, 2, 1, ACC.flow);
        px(tx2 - 2, ty2 + 2, 2, 1, ACC.flow); px(tx2 + 2, ty2 + 2, 2, 1, ACC.flow);
        bloom(tx2 - 2, ty2 - 1, 6, 4, ACC.flow, 0.14);
      }
      // RADAR SWEEP: a real leading bar with a decaying tail, not one flat translucent column
      const swx = Math.floor((kit.now / (on ? 18 : 28)) % (ww - 1));
      for (let t = 0; t < 5; t++) {
        const cxs = swx - t;
        if (cxs >= 0) { kit.ctx.globalAlpha = 0.30 * (1 - t / 5); px(wx + cxs, wy, 1, wh, ROSEH); }
      }
      kit.ctx.globalAlpha = 1;
      scanl(wx, wy, ww, wh, 0.16);
      bloom(wx, wy, ww, wh, ROSE, (on ? 0.13 : 0.07) + 0.02 * Math.sin(kit.now / 800));
      // the table's own light falling OFF the front lip onto the deck — the downward-emitter tell
      spill(x + 3, y + topH + 1, w - 6, ROSE, on ? 0.22 : 0.12, 5);
      glow(x + 4, y + h - 2, w - 8, 2, ROSE, on ? 0.14 : 0.07);
    };

    F.calwall = (x, y, w, h, f) => {   // v4 CAL WALL (6x1) — the family's ONLY backlit paper board, not another glass screen
      // 72px wide is the widest prop in the family, so uniformity is the risk: this one is differentiated by being
      // a SPLIT-FLAP schedule board — a warm amber-backlit paper grid behind a glass strip, hung on two rolling
      // A-posts. The lit shape is 14 small cells, never one rect; the week MARCHES left-to-right and the current
      // day carries a flap that ticks over. Amber (ACC.flow = scheduling) throws warm light DOWN onto the posts,
      // which is what separates it from the cold-cyan/rose screens standing beside it. f.work speeds the march.
      const r = RAMP.steel, ph = (f && f.x) || 0, on = !!(f && f.work);
      const bT = y - 7, bH = 14;                                      // board overdraws north of its 1-tile footprint
      shadow2(x + 3, y + h - 1, w - 6);
      // TWO ROLLING A-POSTS — splayed feet + a castor, so it reads as wheeled kit, not bolted machinery
      for (const pxx of [x + 10, x + w - 12]) {
        px(pxx - 1, y + 5, 4, h - 6, LINE);
        px(pxx, y + 6, 1, h - 8, r.lit); px(pxx + 1, y + 6, 1, h - 8, r.dk);
        rimEdge(pxx + 2, y + 6, 1, h - 8, 0.18);
        chamf(pxx - 5, y + h - 4, 12, 3, LINE, 1);                    // wide T-foot
        px(pxx - 4, y + h - 3, 10, 1, r.face); px(pxx - 4, y + h - 3, 10, 1, r.lit);
        px(pxx - 4, y + h - 2, 10, 1, r.ao);
        px(pxx - 3, y + h - 1, 2, 1, '#1a1e22'); px(pxx + 3, y + h - 1, 2, 1, '#1a1e22');   // castors
        kit.ctx.globalAlpha = 0.30; px(pxx - 5, y + h, 12, 1, '#000'); kit.ctx.globalAlpha = 1;
        px(pxx, y + 4, 2, 2, shade(r.top, 0.16));                   // collar tying post to board (no floating)
      }
      // CARCASS — chamfered frame with a warm crown key and a cool east rim
      chamf(x - 1, bT - 1, w + 2, bH + 2, LINE, 2);
      chamf(x, bT, w, bH, r.face, 2);
      px(x + 2, bT, w - 4, 1, r.top); keyEdge(x + 2, bT, 14, 1, 0.26);
      px(x, bT + 2, 1, bH - 4, r.lit); px(x + w - 1, bT + 2, 1, bH - 4, r.dk);
      rimEdge(x + w - 1, bT + 2, 1, bH - 4, 0.22);
      px(x + 2, bT + bH - 1, w - 4, 1, r.ao);
      rivets(x + 1, bT + 1, w - 2, bH - 2, r.sheen, r.ao);
      // HEADER RAIL above the grid: a title bar of ticks, then the amber backlight bleeding out from behind
      inset(x + 2, bT + 1, w - 4, 2, '#1a150c');
      for (let i = 0; i < 8; i++) px(x + 4 + i * 3, bT + 2, 2, 1, shade(ACC.flow, on ? -0.15 : -0.45));
      bloom(x + 3, bT + 2, w - 6, 1, ACC.flow, on ? 0.14 : 0.08);
      // THE GRID — 7 columns x 2 rows of split-flap cells behind one recessed glass strip
      const gT = bT + 4, cw2 = Math.floor((w - 6) / 7), gx0 = x + 3 + (((w - 6) - 7 * cw2) >> 1);
      inset(x + 2, gT - 1, w - 4, 10, '#0e0b07');
      const prog = (kit.now / (on ? 900 : 1400)) % 14;
      for (let i = 0; i < 7; i++) for (let j = 0; j < 2; j++) {
        const idx = i + j * 7, lit = idx < prog, wknd = i > 4;        // weekend columns stay cool (kept)
        const cx3 = gx0 + i * cw2, cy3 = gT + j * 5;
        chamf(cx3, cy3, cw2 - 1, 4, lit ? (wknd ? '#3a3446' : '#4a3f2a') : (wknd ? '#1e1e26' : '#201c16'), 1);
        px(cx3, cy3, cw2 - 1, 1, lit ? (wknd ? '#4a4458' : '#63533a') : '#2a2620');   // flap's own top edge
        px(cx3, cy3 + 2, cw2 - 1, 1, '#0d0b08');                      // the SPLIT — the hinge line across the flap
        if (lit) {
          px(cx3 + 1, cy3 + 1, Math.max(2, cw2 - 5), 1, '#ffe066');   // the booked entry
          px(cx3 + 1, cy3 + 1, 2, 1, '#fff4c0');
          px(cx3 + cw2 - 4, cy3 + 3, 2, 1, ACC.work);                 // done check, green
        } else {
          px(cx3 + 1, cy3 + 1, 2, 1, '#33301f');                      // unbooked cells keep faint print, not a hole
        }
        px(cx3 + cw2 - 4, cy3 + 1, 2, 1, '#3a352a');                  // date notch
        if (Math.floor(prog) === idx) {                               // TODAY: the flap mid-tick, ringed amber
          px(cx3, cy3, cw2 - 1, 1, '#ffe066'); px(cx3, cy3 + 3, cw2 - 1, 1, '#8a7a34');
          if (blink(400, ph)) px(cx3 + 1, cy3 + 2, Math.max(2, cw2 - 4), 1, '#fff4c0');   // the flap falling
          bloom(cx3, cy3, cw2 - 1, 4, ACC.flow, 0.22 + 0.06 * Math.sin(kit.now / 300));
        }
      }
      scanl(x + 3, gT - 1, w - 6, 10, 0.12);                          // the glass over the paper
      px(x + 3, gT - 1, 6, 1, shade(r.face, 0.30));                 // one corner reflection on that glass
      // warm schedule light falling off the board's bottom edge onto the posts below it
      spill(x + 4, bT + bH, w - 8, ACC.flow, on ? 0.20 : 0.13, 5);
    };

    F.tube = (x, y, w, h, f) => { // v4 pneumatic tube (2x1) — glass barrel on saddles; warm crown vs cool belly
      const r = RAMP.steel, ph = (f && f.x) || 0, on = !!(f && f.work);
      shadow2(x + 1, y + h - 1, w - 2);
      for (const sx2 of [x + 3, x + w - 7]) {                     // cradle stands with a saddle the glass sits in
        chamf(sx2 - 1, y + 4, 6, h - 5, LINE, 1);
        px(sx2, y + 5, 4, h - 7, r.face);
        px(sx2, y + 5, 1, h - 7, r.lit); keyEdge(sx2, y + 5, 1, 3, 0.18);
        px(sx2 + 3, y + 5, 1, h - 7, r.dk); rimEdge(sx2 + 3, y + 5, 1, 4, 0.20);
        px(sx2, y + 4, 4, 1, shade(r.top, 0.10));               // saddle lip
        px(sx2 - 1, y + h - 2, 6, 1, r.ao);
      }
      const per = on ? 520 : 800;                                 // end lights run hot while the line is live
      px(x + 4, y + 6, 2, 2, blink(per, ph) ? ACC.flow : '#2e3840');
      px(x + w - 6, y + 6, 2, 2, blink(per, 1 + ph) ? ACC.flow : '#2e3840');
      if (blink(per, ph)) bloom(x + 4, y + 6, 2, 2, ACC.flow, 0.20);
      px(x + (w >> 1) - 3, y + 5, 6, 4, LINE);                    // pressure gauge (kept wobble)
      px(x + (w >> 1) - 2, y + 6, 4, 2, '#1b2226'); px(x + (w >> 1) - 2, y + 6, 4, 1, shade(r.face, 0.14));
      px(x + (w >> 1) - 1 + Math.round(Math.sin(kit.now / 400 + ph)), y + 7, 1, 1, ACC.flow);
      // the GLASS BARREL: dark core, a warm specular line along the crown, cool floor bounce along the belly
      chamf(x - 1, y - 4, w + 2, 10, LINE, 2);
      chamf(x, y - 3, w, 8, '#18202a', 2);
      px(x + 3, y - 3, w - 6, 1, '#33434f');
      px(x + 3, y - 2, w - 6, 1, '#5a7484'); keyEdge(x + 4, y - 2, 8, 1, 0.26);
      px(x + 2, y + 3, w - 4, 1, '#0d151b');                      // belly shadow
      rimEdge(x + 3, y + 2, w - 6, 1, 0.16);
      glow(x + 4, y - 2, 3, 4, '#dfe9f0', 0.10);                  // glass highlight (kept)
      const cyc = (kit.now / 900 + ph * 0.13) % 1;                    // capsule whoosh (kept)
      if (cyc < 0.4) {
        const capx = x + 4 + Math.floor(cyc / 0.4 * (w - 11));
        px(capx, y - 1, 3, 2, ACC.flow); px(capx, y - 1, 3, 1, '#fff4c0');
        px(capx - 1, y - 1, 1, 2, shade(ACC.flow, -0.45)); px(capx - 2, y, 1, 1, shade(ACC.flow, -0.62)); // speed lines
        bloom(capx, y - 1, 3, 2, ACC.flow, 0.30);
        spill(capx - 2, y + 4, 7, ACC.flow, 0.16, 3);             // the capsule lights the cradle as it passes
      } else if (cyc < 0.45 && blink(80, ph)) {
        px(x + w - 8, y - 1, 2, 2, '#fff4c0'); bloom(x + w - 8, y - 1, 2, 2, ACC.flow, 0.34);   // arrival flash (kept)
      } else {
        px(x + 5, y, 2, 1, '#20303c');                            // a resting slug, so the glass is never empty
      }
      for (const end of [[x, 1], [x + w - 3, 0]]) {               // brass end fittings, lit west / shaded east
        px(end[0], y - 3, 3, 8, '#4e5a64'); px(end[0], y - 3, 3, 1, '#6e7c86'); px(end[0], y + 4, 3, 1, '#2a343c');
        if (end[1]) { px(end[0], y - 3, 1, 8, '#68757f'); keyEdge(end[0], y - 2, 1, 4, 0.20); }
        else { px(end[0] + 2, y - 3, 1, 8, '#333d45'); rimEdge(end[0] + 2, y - 2, 1, 4, 0.20); }
      }
      px(x + (w >> 1) - 1, y - 4, 2, 10, LINE);                   // centre clamp ring (kept)
      px(x + (w >> 1) - 1, y - 3, 2, 8, '#46525c'); px(x + (w >> 1) - 1, y - 3, 2, 1, '#5f6d78');
      cable(x + 2, y + 4, x + 7, y + 7, 1.6, '#141b20');          // limp feed hose off the west fitting
    };

    /* ============ DETAIL-PASS PROPS (auto-generated) ============ */
    F.bridge_tacscreen = (x, y, w, h, f) => {   // v4 TAC SCREEN (2x1) — the bridge's HOODED wireframe monitor
      // The three bridge props share the room's red and must still be told apart in silhouette alone:
      //   tacscreen  = a wide board with a jutting GLARE HOOD, lit by thin VECTOR LINES (no filled panel)
      //   pylon      = a tall narrow column lit by ONE vertical slot
      //   orderqueue = a low cabinet with NO screen at all, lit by cards floating in the air above it
      // So this one leans all the way into "vector radar": the emissive area is line art on near-black glass,
      // the hood casts a hard shadow band over the top of that glass, and the red bleeds out under the hood
      // onto the bezel. f.work brightens the trace and speeds the readout crawl.
      const r = RAMP.steel, ph = (f && f.x) || 0, on = !!(f && f.work);
      const RED = '#ff4a3d', HOT = '#ff9d8e';
      shadow2(x + 2, y + h - 1, w - 4);
      // rolling posts with splayed feet + a tie-collar so the board never floats off them
      for (const pxx of [x + 4, x + w - 6]) {
        px(pxx - 1, y + 5, 4, h - 6, LINE);
        px(pxx, y + 6, 1, h - 8, r.lit); px(pxx + 1, y + 6, 1, h - 8, r.dk);
        rimEdge(pxx + 2, y + 6, 1, h - 8, 0.18);
        chamf(pxx - 4, y + h - 4, 10, 3, LINE, 1);
        px(pxx - 3, y + h - 3, 8, 1, r.face); px(pxx - 3, y + h - 3, 8, 1, r.lit);
        px(pxx - 3, y + h - 2, 8, 1, r.ao);
        px(pxx - 2, y + h - 1, 2, 1, '#1a1e22'); px(pxx + 2, y + h - 1, 2, 1, '#1a1e22');
        kit.ctx.globalAlpha = 0.30; px(pxx - 4, y + h, 10, 1, '#000'); kit.ctx.globalAlpha = 1;
        px(pxx, y + 4, 2, 2, shade(r.top, 0.16));
      }
      // chamfered carcass
      chamf(x - 1, y - 6, w + 2, 14, LINE, 2);
      chamf(x, y - 5, w, 12, r.face, 2);
      px(x + 2, y - 5, w - 4, 1, r.top);
      px(x, y - 3, 1, 8, r.lit); px(x + w - 1, y - 3, 1, 8, r.dk); rimEdge(x + w - 1, y - 3, 1, 8, 0.22);
      px(x + 2, y + 6, w - 4, 1, r.ao);
      // GLARE HOOD jutting south over the glass — this prop's silhouette tell, and a hard shadow on the screen
      chamf(x - 2, y - 9, w + 4, 4, LINE, 2);
      chamf(x - 1, y - 8, w + 2, 3, r.top, 2);
      px(x + 1, y - 8, w - 2, 1, r.sheen); keyEdge(x + 1, y - 8, 7, 1, 0.30);
      px(x + 1, y - 6, w - 2, 1, shade(r.top, -0.34));              // hood's underside lip
      for (const cx4 of [x + 1, x + w - 3]) { px(cx4, y - 6, 2, 3, shade(r.face, -0.20)); px(cx4, y - 6, 1, 3, r.dk); } // hood cheeks
      // recessed glass well, hood shadow raked across its top two rows
      const sx = x + 3, sy = y - 4, sw = w - 6, sh2 = 9;
      inset(sx - 1, sy - 1, sw + 2, sh2 + 2, '#080a0c');
      px(sx, sy, sw, sh2, on ? '#100809' : '#0c0708');                // idle glass keeps a red bias, not a black hole
      kit.ctx.globalAlpha = 0.55; px(sx, sy, sw, 2, '#000'); kit.ctx.globalAlpha = 1;
      const pulse = 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(kit.now / 1000));  // wireframe pulse (kept)
      // STATION DECK-PLAN WIREFRAME (kept 1:1) — hull, left deck, spine, cross corridor
      kit.ctx.save();
      kit.ctx.globalAlpha = (on ? 0.85 : 0.45) * pulse;
      kit.ctx.strokeStyle = RED; kit.ctx.lineWidth = 1;
      kit.ctx.beginPath();
      kit.ctx.rect(sx + 1.5, sy + 1.5, sw - 4, sh2 - 5);
      kit.ctx.rect(sx + 3.5, sy + 3.5, Math.max(2, (sw - 8) / 2 - 1), Math.max(2, sh2 - 9));
      kit.ctx.moveTo(sx + sw / 2, sy + 2); kit.ctx.lineTo(sx + sw / 2, sy + sh2 - 4);
      kit.ctx.moveTo(sx + 2, sy + sh2 / 2); kit.ctx.lineTo(sx + sw - 3, sy + sh2 / 2);
      kit.ctx.stroke();
      kit.ctx.restore();
      // vertex ticks where the wireframe corners land — vector sets read as PLOTTED when the nodes show
      for (const [vx, vy] of [[sx + 1, sy + 1], [sx + sw - 3, sy + 1], [sx + 1, sy + sh2 - 4], [sx + sw - 3, sy + sh2 - 4]])
        px(vx, vy, 1, 1, blink(900, vx + ph) ? HOT : shade(RED, -0.35));
      // three scrolling tactical readout bars (kept), now with falloff instead of flat glow
      for (let r2 = 0; r2 < 3; r2++) {
        const by = sy + sh2 - 4 + r2;
        if (by > sy + sh2 - 2) break;
        const scroll = Math.floor(kit.now / ((on ? 60 : 90) + r2 * 40)) % sw;
        const bw = 2 + (U.hash('tac' + r2) % 4);
        const bx = sx + ((scroll + r2 * 5) % Math.max(1, sw - bw - 1));
        bloom(bx, by, bw, 1, RED, (on ? 0.55 : 0.30) * pulse);
      }
      const dotOn = blink(1400);                                      // slow status dot, lower-right (kept)
      px(sx + sw - 3, sy + sh2 - 3, 2, 2, dotOn ? RED : '#3a1714');
      if (dotOn) bloom(sx + sw - 3, sy + sh2 - 3, 2, 2, RED, on ? 0.42 : 0.26);
      scanl(sx, sy, sw, sh2, 0.20);
      bloom(sx, sy, sw, sh2, RED, (on ? 0.10 : 0.05) * pulse);
      spill(x + 2, y + 7, w - 4, RED, on ? 0.16 : 0.09, 4);           // screen light running down onto the posts
    };
    F.bridge_dispatch_pylon = (x, y, w, h, f) => {   // v4 DISPATCH PYLON (1x2) — one tall SLOT of light, nothing else
      // Deliberately the thinnest emissive in the family: a single full-height dispatch slot recessed in a
      // chamfered column, so at 3x it reads as a vertical BAR while the tacscreen reads as a rectangle and the
      // orderqueue reads as floating slabs. The slot is a real light PIPE — a hot core, a dimmer surround and
      // spill onto the banding it crosses — and orders travel UP it as brighter packets when a run is live.
      const r = RAMP.steel, ph = (f && f.x) || 0, on = !!(f && f.work);
      const RED = '#ff4a3d', HOT = '#ff8a78';
      const cx = x + w / 2, icx = Math.floor(cx);
      shadow2(x + 1, y + h - 1, w - 2);
      deckPlate(x - 1, y + h - 5, w + 2, 5);                          // the pylon is bolted; the boards roll
      deckSocket(x + w + 1, y + h - 3, on);
      cable(x + w - 2, y + h - 9, x + w + 2, y + h - 3, 2);
      // splayed base shoe
      chamf(x - 2, y + h - 6, w + 4, 5, LINE, 2);
      px(x - 1, y + h - 5, w + 2, 3, r.face); px(x - 1, y + h - 5, w + 2, 1, r.lit);
      keyEdge(x, y + h - 5, w, 1, 0.16);
      px(x - 1, y + h - 3, w + 2, 1, r.ao);
      // TALL 3/4 chamfered column + a cap we look down on
      chamf(x - 1, y - 3, w + 2, h - 2, LINE, 2);
      chamf(x, y - 2, w, h - 4, r.face, 2);
      px(x, y, 1, h - 8, shade(r.face, 0.12)); px(x + w - 1, y, 1, h - 8, r.dk);
      rimEdge(x + w - 1, y + 1, 1, h - 10, 0.22);
      chamf(x - 1, y - 6, w + 2, 4, LINE, 1);
      px(x, y - 5, w, 2, r.top); px(x, y - 5, w, 1, r.sheen); keyEdge(x, y - 5, 5, 1, 0.30);
      px(x, y - 3, w, 1, shade(r.top, -0.24));                      // cap lip ties cap to column
      // two beveled bands (kept) — the slot crosses them, which is what makes it read as recessed
      for (const by of [y + 1, y + h - 10]) {
        px(x, by, w, 3, shade(r.face, 0.14));
        px(x, by, w, 1, r.lit); keyEdge(x + 1, by, w - 3, 1, 0.16);
        px(x, by + 2, w, 1, r.ao);
        px(x + 1, by + 1, 1, 1, r.sheen); px(x + w - 2, by + 1, 1, 1, r.ao);   // rivets
      }
      wear(x + 1, y + 5, w - 2, h - 17, 3, shade(r.face, -0.12));
      // CROWN: rotating scan head on a stubby mast (kept sweep behaviour), tied down so it doesn't float
      px(icx - 1, y - 8, 3, 3, LINE); px(icx - 1, y - 8, 1, 3, r.lit); px(icx + 1, y - 8, 1, 3, r.dk);
      chamf(icx - 3, y - 10, 7, 3, LINE, 1);
      px(icx - 2, y - 9, 5, 2, r.top); px(icx - 2, y - 9, 5, 1, r.sheen);
      const sweep = Math.sin(kit.now / 1300);
      const bx2 = icx + Math.round(sweep * 3);
      px(bx2, y - 11, 1, 1, on ? HOT : RED);
      bloom(bx2, y - 11, 1, 1, RED, on ? 0.44 : 0.26);
      kit.ctx.globalAlpha = 0.16; px(Math.min(icx, bx2), y - 11, Math.abs(bx2 - icx) || 1, 1, RED); kit.ctx.globalAlpha = 1; // beam trace
      // THE SLOT — a light pipe down the column's centre line, with real falloff into the casing
      const slotX = icx - 1, slotY = y + 5, slotH = h - 17;
      inset(slotX - 2, slotY - 2, 6, slotH + 4, '#201210');
      px(slotX - 1, slotY - 1, 4, slotH + 2, '#12090a');              // the well behind the diffuser
      const pl = on ? 0.55 + 0.45 * Math.abs(Math.sin(kit.now / 480)) : 0.20 + 0.06 * Math.sin(kit.now / 1400);
      px(slotX, slotY, 2, slotH, shade(RED, on ? -0.04 : -0.34));   // idle slot stays a dim ember, never black
      px(slotX, slotY, 1, slotH, shade(RED, 0.16));                 // west edge of the pipe catches more
      bloom(slotX, slotY, 2, slotH, RED, pl * 0.55);
      for (let i = 0; i < 3; i++) {                                   // ORDERS travelling up the pipe
        const t = ((kit.now / (on ? 520 : 1500) + i * 0.34) % 1);
        const py2 = slotY + slotH - 2 - Math.round(t * (slotH - 2));
        px(slotX, py2, 2, 1, on ? '#ffd9d2' : shade(RED, 0.10));
        bloom(slotX, py2, 2, 1, RED, (on ? 0.40 : 0.18) * (1 - t * 0.6));
      }
      if (on && blink(480)) px(slotX, slotY, 2, slotH, HOT);          // hot core when dispatching (kept)
      spill(x + 1, slotY + slotH + 1, w - 2, RED, on ? 0.20 : 0.10, 4);  // slot light pooling down the shoe
      px(x + 2, y + h - 8, 2, 1, blink(on ? 420 : 1600, ph) ? ACC.flow : '#33271a');   // dispatch-ready lamp
    };
    F.bridge_orderqueue = (x, y, w, h, f) => {   // v4 ORDER QUEUE (2x1) — the family's only prop with NO screen in it
      // Its whole emissive lives in MID-AIR: a low top-bias-oblique projector cabinet you look down on, a recessed
      // emitter trough in its top, and a stack of order-cards floating above with real perspective (the far card
      // is narrower and dimmer than the near one). Everything below the cards is dark metal, which is what makes
      // this instantly separable from the tacscreen's framed rectangle and the pylon's vertical bar.
      // f.work = orders are actually flowing -> faster cycle, brighter cone, a fourth card in the stack.
      const r = RAMP.steel, ph = (f && f.x) || 0, on = !!(f && f.work);
      const RED = '#ff4a3d', HOT = '#ff7a6c', PAPER = '#ffd9d2';
      const cx = x + Math.floor(w / 2);
      shadow2(x + 1, y + h - 1, w - 2);
      deckPlate(x + 1, y + h - 4, w - 2, 4);
      deckSocket(x - 3, y + h - 3, on);
      cable(x + 2, y + 8, x - 3, y + h - 3, 2);
      for (const lx of [x + 2, x + w - 5]) {                          // stubby feet on the plate
        px(lx, y + h - 5, 3, 3, LINE); px(lx, y + h - 5, 1, 3, r.lit); px(lx + 1, y + h - 5, 1, 3, r.dk);
      }
      underAO(x + 5, y + h - 5, w - 10, 2);
      // short vented south face (kept vents + status LED)
      chamf(x - 1, y + 5, w + 2, 7, LINE, 2);
      px(x, y + 6, w, 4, r.face);
      px(x, y + 6, w, 1, r.lit); keyEdge(x + 1, y + 6, w - 3, 1, 0.15);
      px(x, y + 6, 1, 4, shade(r.face, 0.08)); px(x + w - 1, y + 6, 1, 4, r.dk);
      rimEdge(x + w - 1, y + 6, 1, 4, 0.20);
      for (let i = 0; i < (w - 8) / 6; i++) {
        px(x + 4 + i * 6, y + 7, 1, 2, r.ao); px(x + 5 + i * 6, y + 7, 1, 2, shade(r.face, 0.14));
      }
      px(x, y + 9, w, 1, r.ao);
      px(x + 2, y + 7, 1, 1, (on ? blink(420, ph) : blink(1600, ph)) ? HOT : '#3a1c1a');   // status LED (kept)
      // TOP SURFACE we look down on, with the emitter trough sunk into it
      chamf(x - 1, y - 1, w + 2, 7, LINE, 2);
      chamf(x, y, w, 6, r.top, 2);
      px(x + 2, y, w - 4, 1, r.sheen); keyEdge(x + 2, y, 7, 1, 0.28);
      px(x, y + 2, 1, 3, r.lit); px(x + w - 1, y + 2, 1, 3, r.dk); rimEdge(x + w - 1, y + 2, 1, 3, 0.20);
      px(x + 2, y + 5, w - 4, 1, shade(r.top, -0.20));
      wear(x + 2, y + 1, w - 4, 4, 3, shade(r.top, -0.10));
      const tx = x + 4, tw = w - 8;
      px(tx - 1, y, tw + 2, 4, '#141013');                            // trough surround
      px(tx, y + 1, tw, 2, '#23181a');
      px(tx, y + 1, tw, 1, shade(r.top, -0.50));                    // shadow at the back of the trough
      px(cx - 3, y + 2, 6, 1, HOT);                                   // the emitter slit itself (kept)
      bloom(cx - 3, y + 2, 6, 1, RED, 0.22 + 0.10 * Math.abs(flick(1300)));
      for (const lx of [tx + 1, tx + tw - 2]) px(lx, y + 2, 1, 1, blink(700, lx + ph) ? RED : '#3a1c1a'); // lens pilots
      // PROJECTOR CONE rising from the trough — brighter and tighter while orders flow
      const coneTop = y - 13;
      kit.ctx.save();
      kit.ctx.globalAlpha = (on ? 0.14 : 0.09) + 0.05 * Math.abs(flick(1300));
      kit.ctx.fillStyle = RED;
      kit.ctx.beginPath();
      kit.ctx.moveTo(cx, y + 2); kit.ctx.lineTo(x + 3, coneTop); kit.ctx.lineTo(x + w - 3, coneTop); kit.ctx.closePath();
      kit.ctx.fill();
      kit.ctx.restore();
      // THE STACK — cards floating in the cone. Perspective: the far card is narrower, dimmer and thinner.
      const PERIOD = on ? 1800 : 2600;
      const phase = (kit.now % PERIOD) / PERIOD;
      const rise = Math.floor(phase * 3);
      const bob = Math.round(Math.sin(kit.now / 800));
      const NC = on ? 4 : 3;
      for (let c = 0; c < NC; c++) {
        const inset2 = c;                                             // higher cards sit further away -> narrower
        const cardX = x + 4 + inset2, cardW = w - 8 - inset2 * 2;
        const cy = coneTop + 1 + (NC - 1 - c) * 5 + bob - (c === NC - 1 ? rise : 0);
        if (cy < y - 18 || cardW < 4) continue;
        let a2 = 0.88 - c * 0.14;
        if (c === NC - 1) a2 *= (1 - phase * 0.7);
        kit.ctx.save();
        kit.ctx.globalAlpha = Math.max(0, a2);
        px(cardX, cy, cardW, 4, RED);
        px(cardX, cy, cardW, 1, HOT);                                 // bright top edge
        px(cardX, cy + 3, cardW, 1, '#c2241a');                       // darker base edge
        px(cardX, cy + 1, 1, 2, '#ffb0a6');                           // west edge catch — gives the card thickness
        const scroll = Math.floor(kit.now / 110);                         // the order's text scrolling across it
        for (let g = 0; g < cardW - 2; g += 2)
          if (((g + scroll + c * 3) >> 1) % 3 !== 0) px(cardX + 1 + g, cy + 1, 1, 1, PAPER);
        px(cardX + 1, cy + 2, Math.max(1, Math.floor(cardW * 0.4)), 1, '#ff9d8e');   // a priority underline
        kit.ctx.restore();
        if (c === 0) bloom(cardX, cy, cardW, 4, RED, 0.16);           // only the NEAREST card blooms
      }
      if (phase > 0.6) {                                              // fresh card glinting up out of the slit (kept)
        const fy2 = y + 1 - Math.floor((phase - 0.6) * 8);
        bloom(cx - 3, fy2, 6, 2, HOT, 0.45 * (phase - 0.6) / 0.4);
      }
      spill(x + 3, y - 1, w - 6, RED, on ? 0.16 : 0.09, 4);           // card light falling back onto the cabinet top
    };
    F.research_corelens = (x, y, w, h, f) => { // v4 core lens (1x2) — bolted optics column; the lens is its ONLY light
      const r = RAMP.steel, on = !!(f && f.work), ph = (f && f.x) || 0;
      shadow2(x, y + h - 1, w);
      deckPlate(x - 2, y + h - 4, w + 4, 4);                      // bolted to the deck like the rest of the bench
      deckSocket(x + w + 2, y + h - 3, on);
      cable(x + w - 2, y + h - 6, x + w + 2, y + h - 3, 1.6);
      // flared foot
      chamf(x - 1, y + h - 9, w + 2, 6, LINE, 1);
      px(x, y + h - 8, w, 4, r.face); px(x, y + h - 8, w, 1, r.lit); keyEdge(x + 1, y + h - 8, 4, 1, 0.18);
      px(x + w - 1, y + h - 7, 1, 3, r.dk); rimEdge(x + w - 1, y + h - 7, 1, 3, 0.20);
      px(x, y + h - 5, w, 1, r.ao);
      // full-height column — cylindrical read: lit west band, shaded east band, cool bounce on the shade edge
      chamf(x, y - 6, w, 22, LINE, 2);
      px(x + 1, y - 5, w - 2, 20, r.face);
      px(x + 1, y - 5, 2, 20, r.lit); keyEdge(x + 1, y - 4, 1, 10, 0.16);
      px(x + w - 3, y - 5, 2, 20, r.dk); rimEdge(x + w - 2, y - 4, 1, 14, 0.20);
      // domed cap
      chamf(x, y - 9, w, 4, LINE, 1);
      px(x + 1, y - 8, w - 2, 1, r.sheen); keyEdge(x + 1, y - 8, 4, 1, 0.28);
      px(x + 1, y - 7, w - 2, 2, r.top); px(x + 1, y - 6, w - 2, 1, shade(r.top, -0.24));
      // recessed lens housing (kept: concentric arcs, sweep, pupil spec)
      const lensTop = y - 4, lensH = 13;
      inset(x + 1, lensTop, w - 2, lensH, '#10161a');
      px(x + 1, lensTop, w - 2, 1, shade(r.face, -0.55));      // hood shadow into the top of the well
      const lcx = x + w / 2, lcy = lensTop + lensH / 2, R = (w - 5) / 2;
      kit.ctx.save();
      kit.ctx.beginPath(); kit.ctx.rect(x + 2, lensTop + 1, w - 4, lensH - 2); kit.ctx.clip();
      for (let cr = R; cr >= 1.2; cr -= 1.2) {
        const t = cr / R;
        kit.ctx.beginPath();
        kit.ctx.strokeStyle = shade(ACC.data, -0.48 + 0.40 * (1 - t));
        kit.ctx.globalAlpha = (on ? 1 : 0.62) * (0.35 + 0.4 * (1 - t));
        kit.ctx.arc(lcx, lcy, cr, 0, 6.2832); kit.ctx.stroke();
      }
      kit.ctx.globalAlpha = 1;
      kit.ctx.beginPath(); kit.ctx.fillStyle = '#1f6b80'; kit.ctx.arc(lcx, lcy, Math.max(1.5, R * 0.4), 0, 6.2832); kit.ctx.fill();
      kit.ctx.beginPath(); kit.ctx.fillStyle = '#0e3540'; kit.ctx.arc(lcx, lcy, 1, 0, 6.2832); kit.ctx.fill();
      const sweep = (kit.now / 2000 + ph * 0.11) % 1;                // scan sweep (kept)
      const sy2 = Math.round(lensTop + 1 + sweep * (lensH - 2));
      kit.ctx.globalAlpha = 0.20; px(x + 2, sy2 - 3, w - 4, 4, ACC.data); kit.ctx.globalAlpha = 1;
      px(x + 2, sy2, w - 4, 1, '#bff0ff');
      kit.ctx.globalAlpha = 0.42; px(x + 2, sy2, w - 4, 2, ACC.data); kit.ctx.globalAlpha = 1;
      kit.ctx.restore();
      px(Math.round(lcx) - 1, Math.round(lcy) - 1, 1, 1, '#cdeeff');   // pupil spec (kept)
      bloom(x + 2, lensTop + 1, w - 4, lensH - 2, ACC.data, on ? 0.15 : 0.08);
      spill(x + 1, lensTop + lensH, w - 2, ACC.data, on ? 0.20 : 0.10, 4);  // lens light pools down the column
      // instrument collar + the amber hardware LEDs the whole research bench shares (kept 520)
      px(x + 1, y + 10, w - 2, 2, shade(r.face, -0.30)); px(x + 1, y + 10, w - 2, 1, shade(r.top, 0.10));
      knurl(x + 2, y + 11, w - 4, 1, r.face);
      for (let i = 0; i < 2; i++) {
        const lx2 = i ? x + w - 4 : x + 2, lit = blink(520, i);
        px(lx2, y + 13, 2, 2, lit ? '#ffb347' : '#5a3f1a');
        if (lit) bloom(lx2, y + 13, 2, 2, '#ffb347', 0.24);
      }
      px(x + 2, y + 15, w - 4, 1, r.dk); px(x + 2, y + 16, w - 4, 1, shade(r.face, 0.14)); // lower seam (kept)
      bloom(x, y + h - 6, w, 3, ACC.data, (on ? 0.14 : 0.08) + 0.04 * Math.sin(kit.now / 600 + ph)); // floor bleed (kept)
    };
    F.research_trendpillar = (x, y, w, h, f) => { // v4 trend totem (1x2) — a hooded strip chart, same bench hardware
      const r = RAMP.steel, on = !!(f && f.work), ph = (f && f.x) || 0;
      shadow2(x, y + h - 1, w);
      deckPlate(x - 2, y + h - 4, w + 4, 4);
      deckSocket(x + w + 2, y + h - 3, on);
      cable(x + w - 2, y + h - 6, x + w + 2, y + h - 3, 1.6);
      // pedestal foot with the vent + status LED (kept 2200)
      chamf(x - 1, y + h - 10, w + 2, 7, LINE, 1);
      px(x, y + h - 9, w, 5, r.face); px(x, y + h - 9, w, 1, r.lit); keyEdge(x + 1, y + h - 9, 4, 1, 0.18);
      px(x + w - 1, y + h - 8, 1, 4, r.dk); rimEdge(x + w - 1, y + h - 8, 1, 4, 0.20);
      px(x, y + h - 5, w, 1, r.ao);
      inset(x + 2, y + h - 7, w - 4, 3, '#10161a');
      for (let i = 0; i < 3; i++) px(x + 3 + i * 2, y + h - 6, 1, 1, shade(r.face, -0.5));  // vent slots
      px(x + 3, y + h - 6, 1, 1, blink(2200) ? ACC.work : '#1c2a22');
      if (blink(2200)) bloom(x + 3, y + h - 6, 1, 1, ACC.work, 0.26);
      // slab body, full height, chamfered cap — two temperatures down the flanks
      chamf(x, y - 7, w, 23, LINE, 2);
      px(x + 1, y - 6, w - 2, 21, r.face);
      px(x + 1, y - 6, w - 2, 1, r.sheen); keyEdge(x + 1, y - 6, 4, 1, 0.28);
      px(x + 1, y - 5, 1, 20, r.lit); px(x + w - 2, y - 5, 1, 20, r.dk);
      rimEdge(x + w - 2, y - 4, 1, 16, 0.20);
      // a real HOOD over the screen — the totem needs a brow or the display floats on a bare slab
      px(x, y - 5, w, 2, LINE); px(x + 1, y - 5, w - 2, 1, r.top); keyEdge(x + 1, y - 5, 5, 1, 0.24);
      px(x + 1, y - 3, w - 2, 1, shade(r.face, -0.5));         // the hood's shadow onto the glass
      // vertical strip display (kept: dual charts, ticker, drifting scan)
      const scX = x + 1, scW = w - 2, scY = y - 3, scH = h - 11;
      inset(scX, scY, scW, scH, '#0a1416');
      kit.ctx.save();
      kit.ctx.beginPath(); kit.ctx.rect(scX + 1, scY + 1, scW - 2, scH - 2); kit.ctx.clip();
      const gX = scX + 1, gW = scW - 2, gTop = scY + 2, gH = scH - 4;
      px(gX, gTop, gW, gH, '#08171b');                           // idle glass keeps phosphor, never a hole
      const dimA = on ? 1 : 0.45, tk = Math.floor(kit.now / 110);
      for (let i = 0; i < gW; i++) {
        const s = U.hash('trend' + ((i + tk) % 64));
        const cy3 = gTop + gH - 2 - (i / gW) * (gH - 4) - (s % 5) + 2;
        kit.ctx.globalAlpha = dimA;
        px(gX + i, cy3, 1, 1, ACC.data);
        if (i > 0) px(gX + i, cy3 + 1, 1, 1, shade(ACC.data, -0.45));   // the series' own shadow under it
        kit.ctx.globalAlpha = dimA * 0.85;
        px(gX + i, gTop + gH - 1 - (i / gW) * (gH - 8) * 0.6 - (U.hash('curie' + ((i + tk) % 64)) % 3), 1, 1, '#8f7bff');
        kit.ctx.globalAlpha = 1;
      }
      const tick = Math.floor(kit.now / 240) % 9;                    // crawling ticker (kept)
      for (let rw = 0; rw < gH; rw += 3) {
        const yy = gTop + ((rw + tick) % gH);
        const v = U.hash('pct' + rw + (Math.floor(kit.now / 700) % 7)) % 99;
        kit.ctx.globalAlpha = dimA * 0.5;
        px(gX + 1, yy, 1, 1, v % 2 ? ACC.work : '#ff6a6a');
        px(gX + 3 + (v % 3), yy, 1, 1, '#3a5c50');
        px(gX + gW - 3 - (v % 2), yy, 1, 1, '#3a5c50');
        kit.ctx.globalAlpha = 1;
      }
      const scanY = gTop + Math.floor((Math.sin(kit.now / 600 + ph) * 0.5 + 0.5) * (gH - 1));  // drifting scan (kept)
      kit.ctx.globalAlpha = on ? 0.22 : 0.10; px(gX, scanY, gW, 1, '#9af0ff'); kit.ctx.globalAlpha = 1;
      scanl(gX, gTop, gW, gH, 0.16);
      kit.ctx.restore();
      px(scX, scY, scW, 1, shade('#2a332f', 0.18));            // bezel highlights (kept)
      px(scX, scY, 1, scH, shade('#2a332f', 0.10));
      px(scX + scW - 1, scY, 1, scH, '#1a221e');
      bloom(scX + 1, scY + 1, scW - 2, scH - 2, ACC.data, on ? 0.14 : 0.07);
      spill(scX, scY + scH, scW, ACC.data, on ? 0.20 : 0.09, 4); // chart light pools down onto the pedestal
      // the bench's shared amber hardware LED, low on the slab
      px(x + 2, y + h - 12, 2, 1, blink(520, 1) ? '#ffb347' : '#5a3f1a');
    };
    F.research_samplecart = (x, y, w, h, f) => { // v4 sample cart (2x1) — freestanding trolley; the vials do the lighting
      const r = RAMP.steel, on = !!(f && f.work), ph = (f && f.x) || 0;
      shadow2(x + 1, y + h - 1, w - 2);
      for (const wx of [x + 3, x + w - 6]) {                     // caster wheels, proud of the frame
        px(wx - 1, y + h - 4, 4, 4, LINE);
        px(wx, y + h - 3, 2, 2, '#15191a'); px(wx, y + h - 3, 2, 1, '#2c3438');
        px(wx, y + h - 4, 2, 1, shade(r.face, 0.10));          // the fork the caster hangs off
      }
      // open mid shelf: dark void, corner posts, a cross-brace so the frame is a frame and not two sticks
      px(x + 2, y + 5, w - 4, 4, '#0d1318');
      for (const pxp of [x + 1, x + w - 3]) {
        px(pxp, y + 4, 2, 5, LINE); px(pxp, y + 4, 1, 5, r.lit); px(pxp + 1, y + 4, 1, 5, r.dk);
      }
      rimEdge(x + w - 2, y + 5, 1, 4, 0.18);
      cable(x + 3, y + 6, x + w - 4, y + 6, 1.4, '#141b20');     // slack lead strung under the tray
      px(x + 2, y + 8, w - 4, 1, '#2c3630');                     // shelf plank
      px(x + 4, y + 5, 6, 3, '#5a665c'); px(x + 4, y + 5, 6, 1, '#6e7a70');  // drive caddy
      px(x + 5, y + 6, 4, 1, '#222a26');                         // drive slot
      px(x + 11, y + 6, 1, 1, blink(520, ph) ? '#7dffb0' : '#1d3a2c');       // read LED (kept 520)
      if (blink(520, ph)) bloom(x + 11, y + 6, 1, 1, ACC.work, 0.26);
      // the chamfered top tray dominates
      chamf(x - 1, y - 2, w + 2, 8, LINE, 2);
      chamf(x, y - 1, w, 6, r.top, 1);
      px(x + 2, y - 1, w - 4, 1, r.sheen); keyEdge(x + 2, y - 1, 8, 1, 0.26);
      px(x, y, 1, 4, r.lit); px(x + w - 1, y, 1, 4, r.dk); rimEdge(x + w - 1, y, 1, 4, 0.20);
      px(x + 1, y + 4, w - 2, 1, shade(r.top, -0.18));
      wear(x + 2, y, w - 4, 4, 3, shade(r.top, -0.10));
      // VIAL RACK: three capped vials, each lit from the liquid inside (kept stagger pulse)
      px(x + 2, y - 1, 13, 3, '#242e28'); px(x + 3, y - 1, 11, 1, '#3c4840');
      for (let i = 0; i < 3; i++) {
        const vx = x + 4 + i * 4, lit = 0.55 + 0.35 * Math.sin(kit.now / 760 + i * 1.7 + ph);
        px(vx - 1, y - 6, 4, 6, LINE);
        px(vx, y - 5, 2, 1, '#8a9a96'); px(vx, y - 5, 1, 1, '#a8b8b4');     // cap
        px(vx, y - 4, 2, 4, '#1c2a30');                                     // glass above the meniscus
        px(vx, y - 2, 2, 2, shade(ACC.data, -0.30 - 0.16 * (1 - lit)));   // the liquid body
        px(vx, y - 2, 2, 1, shade(ACC.data, 0.10 * lit));                 // lit meniscus
        px(vx, y - 4, 1, 3, shade(SKY, -0.30));                           // cool sky catch down the glass
        bloom(vx, y - 2, 2, 2, ACC.data, (on ? 0.16 : 0.09) + 0.10 * lit);
      }
      spill(x + 3, y + 1, 11, ACC.data, on ? 0.18 : 0.10, 3);    // the rack pools cyan onto the tray
      px(x + 17, y, 5, 3, '#cfd2c8'); px(x + 17, y, 5, 1, '#e6e8df');       // folded printout (kept)
      px(x + 18, y + 1, 3, 1, '#9aa094'); px(x + 19, y + 2, 1, 1, '#8c9286');
      // push handle jutting east
      px(x + w, y - 3, 2, 8, LINE); px(x + w, y - 2, 1, 6, r.lit); px(x + w + 1, y - 2, 1, 6, r.dk);
      px(x + w - 1, y - 4, 4, 2, LINE); px(x + w, y - 4, 3, 1, r.sheen);    // grip
      knurl(x + w, y - 4, 3, 1, r.top);
    };
    F.research_papers = (x, y, w, h, f) => { // v4 printouts (2x1) — the bench's one MATTE prop: no glow, only stacking
      const paper = '#ded9cc', hi = shade(paper, 0.16), shd = shade(paper, -0.26), ink = '#7e8484';
      const on = !!(f && f.work);
      sh(x + 2, y + h - 2, w - 4);
      kit.ctx.globalAlpha = 0.26; px(x + 2, y + 9, w - 6, 2, '#000'); kit.ctx.globalAlpha = 1;   // the contact shadow does the work
      // manila folder underneath (kept)
      const fold = '#bfa96f';
      px(x + 1, y + 3, 11, 8, shade(fold, -0.42));
      px(x + 1, y + 2, 11, 8, fold);
      px(x + 1, y + 2, 11, 1, shade(fold, 0.20));
      px(x + 8, y + 2, 4, 1, shade(fold, 0.28));               // raised tab
      rimEdge(x + 1, y + 9, 11, 1, 0.10);                        // cool floor bounce into the folder's shade
      // two low stacks — the rise is told by the stacked SHEET EDGES, not by a highlight
      const stack = (sx2, sy2, sw2, sh2) => {
        kit.ctx.globalAlpha = 0.22; px(sx2 - 1, sy2 + sh2 + 1, sw2 + 2, 2, '#000'); kit.ctx.globalAlpha = 1;
        for (let j = 0; j < 3; j++) px(sx2 + (j % 2), sy2 + sh2 + j, sw2 - (j % 2), 1, shade(paper, -0.20 - j * 0.08));
        px(sx2, sy2, sw2, sh2, paper);
        px(sx2, sy2, sw2, 1, hi); px(sx2, sy2, 1, sh2, hi);
        keyEdge(sx2, sy2, Math.max(1, sw2 - 3), 1, 0.10);        // a warm ceiling wash, matte — paper takes no sheen
        px(sx2 + sw2 - 1, sy2 + 1, 1, sh2 - 1, shd);
      };
      stack(x + 2, y + 1, 8, 5);
      stack(x + 13, y + 3, 8, 5);
      px(x + 3, y + 3, 5, 1, ink); px(x + 3, y + 5, 4, 1, ink);
      px(x + 14, y + 5, 5, 1, ink); px(x + 14, y + 7, 4, 1, '#969c9c');
      // the topmost readable sheet with its bar chart — printed INK, never an emissive
      const tx = x + 7 + (on ? 1 : 0), ty = y + 2, tw = 9, th = 9;   // a fresh sheet lands askew while printing
      kit.ctx.globalAlpha = 0.30; px(tx - 1, ty + 2, tw + 1, th - 1, '#000'); kit.ctx.globalAlpha = 1;
      px(tx, ty, tw, th, paper);
      px(tx, ty, tw, 1, hi); px(tx, ty, 1, th, hi);
      keyEdge(tx, ty, 6, 1, 0.12);
      px(tx + tw - 1, ty + 1, 1, th - 1, shd); px(tx, ty + th - 1, tw, 1, shd);
      px(tx + tw - 3, ty - 1, 3, 1, shade(paper, -0.30));      // curl shadow (kept)
      px(tx + tw - 3, ty, 3, 2, hi); px(tx + tw - 1, ty, 1, 1, shade(paper, 0.30)); // curled corner
      px(tx + 1, ty + 2, 6, 1, ink);
      const bars = [2, 4, 3, 5];
      for (let b = 0; b < bars.length; b++) {
        px(tx + 1 + b * 2, ty + 8 - bars[b], 1, bars[b], shade(ACC.data, -0.42));   // cyan INK, dimmer than a lamp
        px(tx + 1 + b * 2, ty + 8 - bars[b], 1, 1, shade(ACC.data, -0.14));
      }
      const k = Math.floor(kit.now / 600) % bars.length;             // the read-head tick (kept cadence)
      px(tx + 1 + k * 2, ty + 8 - bars[k], 1, 1, on ? '#f6f2e8' : shade(ACC.data, 0.10));
      if (on) { px(tx - 2, ty + th - 2, tw + 1, 2, paper); px(tx - 2, ty + th - 2, tw + 1, 1, hi); } // sheet feeding out
    };
    F.comms_inbox = (x, y, w, h, f) => {
      // INBOX (2x1, blocks:true) — v4. A real bolted intake: the family register is ARRIVAL, so the machine
      // both swallows a physical card at the front slot AND stacks the holo receipts above it. The stack used
      // to float free of the prop; twin emitter posts now project it, which is what ties it down. Kept: the
      // 2s rise/fade cycle, the three channel pips, the unread badge tick, and the f.work lift.
      const r = RAMP.steel, ph = (f && f.x) || 0, on = !!(f && f.work);
      const cy0 = ACC.data;
      shadow2(x + 1, y + h - 1, w - 2);
      deckPlate(x - 1, y + 8, w + 2, h - 8);
      deckSocket(x + w + 1, y + h - 3, on);
      cable(x + w - 2, y + 7, x + w + 2, y + h - 3, 2.2);
      for (const lx of [x + 2, x + w - 5]) {
        px(lx, y + 9, 3, 3, LINE); px(lx, y + 9, 1, 3, r.lit); px(lx + 1, y + 9, 1, 3, r.dk);
        rimEdge(lx + 2, y + 9, 1, 2, 0.16);
      }
      underAO(x + 5, y + 9, w - 10, 2);
      // short front face: the INTAKE SLOT with a card being drawn in, then the kept channel pips
      rr(x - 1, y + 4, w + 2, 6, LINE);
      px(x, y + 5, w, 3, r.face);
      px(x, y + 5, w, 1, r.lit); keyEdge(x + 1, y + 5, w - 3, 1, 0.15);
      px(x, y + 7, w, 1, r.ao);
      inset(x + 3, y + 5, 9, 2, '#080e0c');
      const draw0 = (kit.now % 2600) / 2600;                            // a card is pulled IN, not pushed out
      if (draw0 < 0.45) {
        const ins = Math.round((1 - draw0 / 0.45) * 4);
        if (ins > 0) { px(x + 5, y + 6, ins + 1, 1, '#b3bcb4'); px(x + 5, y + 6, 1, 1, '#d8e0d6'); }
      }
      const alert = blink(520, 1);                                  // kept channel pips
      px(x + 13, y + 6, 2, 1, blink(900, ph) ? ACC.work : '#173026');        // mail
      px(x + 16, y + 6, 2, 1, alert ? '#ffb23a' : '#3a2c12');                // webhook
      px(x + 19, y + 6, 2, 1, blink(1300, 2 + ph) ? ACC.work : '#173026');   // platform
      if (alert) bloom(x + 16, y + 6, 2, 1, '#ff9d2e', 0.30);
      // dominant chamfered top with a recessed holo tray
      chamf(x - 1, y - 4, w + 2, 10, LINE, 2);
      chamf(x, y - 3, w, 8, r.top, 2);
      px(x + 2, y - 3, w - 4, 1, r.sheen); keyEdge(x + 2, y - 3, 8, 1, 0.28);
      px(x, y - 1, 1, 4, r.lit); px(x + w - 1, y - 1, 1, 4, r.dk);
      rimEdge(x + w - 1, y - 1, 1, 4, 0.20);
      px(x + 2, y + 4, w - 4, 1, shade(r.top, -0.18));
      wear(x + 1, y - 2, w - 2, 5, 3, shade(r.top, -0.10));
      inset(x + 3, y - 2, w - 6, 5, '#07110f');                     // glass tray
      bloom(x + 4, y - 1, w - 8, 3, cy0, on ? 0.18 : 0.10 + 0.05 * Math.sin(kit.now / 640));
      // EMITTER POSTS — the stack read as a second floating object until these carried it
      for (const ex of [x + 3, x + w - 5]) {
        px(ex, y - 7, 2, 5, LINE); px(ex, y - 7, 1, 5, r.lit); px(ex + 1, y - 7, 1, 5, r.dk);
        px(ex, y - 8, 2, 1, shade(r.top, 0.18));
        px(ex, y - 7, 2, 1, on ? '#bff5ff' : shade(cy0, -0.45));
        bloom(ex, y - 7, 2, 1, cy0, on ? 0.34 : 0.16);
      }
      // holo receipt stack rising out of the tray (kept 2s cycle), each an envelope with a flap
      const t = (kit.now % 2000) / 2000, cardW = 8, cardX = x + 8;
      for (let s = 0; s < 3; s++) {
        const cy = y - 3 - s * 3 - Math.round(t * (s === 0 ? 4 : 3));
        let a = (s === 0 ? 0.90 * (1 - t) : 0.82 - s * 0.22);
        if (a <= 0.05) continue;
        kit.ctx.save(); kit.ctx.globalAlpha = a;
        const col = s === 0 ? '#8ff0ff' : shade(cy0, -0.34);
        px(cardX, cy, cardW, 1, col); px(cardX, cy + 2, cardW, 1, col);
        px(cardX, cy, 1, 3, col); px(cardX + cardW - 1, cy, 1, 3, col);
        px(cardX + 3, cy + 1, 2, 1, shade(col, 0.30));            // flap hint
        kit.ctx.restore();
      }
      // unread-count badge on the NE corner (kept tick)
      const cnt = (Math.floor(kit.now / 2000) % 9) + 1, bx = x + w - 7, by = y - 6;
      px(bx, by, 5, 4, '#0a1614'); px(bx, by, 5, 1, shade(cy0, -0.55));
      const segOn = (U.hash('' + cnt) % 2) === 0;
      px(bx + 1, by + 1, 3, 1, cy0);
      px(bx + 1, by + 2, segOn ? 3 : 2, 1, shade(cy0, 0.20));
      bloom(bx + 1, by + 1, 3, 2, cy0, 0.26);
      if (on) px(cardX - 1, y - 3, 1, 1, '#dff9ff');                // kept active-use catch
    };
    F.etsy_threadrack = (x, y, w, h, f) => { // v4 spool rack (2x1) — freestanding; thread stays MATTE, the feed eye tells
      const r = RAMP.gun, on = !!(f && f.work), ph = (f && f.x) || 0;
      shadow2(x + 1, y + h - 1, w - 2);
      for (const lx of [x + 2, x + w - 4]) {                     // stub legs
        px(lx - 1, y + 8, 4, 4, LINE);
        px(lx, y + 8, 1, 3, r.lit); px(lx + 1, y + 8, 1, 3, r.dk);
        rimEdge(lx + 1, y + 9, 1, 2, 0.16);
        px(lx, y + h - 1, 2, 1, r.ao);
      }
      underAO(x + 4, y + 8, w - 8, 2);
      cable(x + 4, y + 9, x + w - 5, y + 9, 1.6, '#171d1a');     // slack lead slung under the rack
      // short face rail: spool ends seen edge-on
      chamf(x, y + 4, w, 5, LINE, 1);
      px(x + 1, y + 5, w - 2, 3, r.face);
      px(x + 1, y + 5, w - 2, 1, r.lit); keyEdge(x + 2, y + 5, w - 6, 1, 0.15);
      px(x + w - 2, y + 6, 1, 2, r.dk); rimEdge(x + w - 2, y + 6, 1, 2, 0.20);
      px(x + 1, y + 7, w - 2, 1, r.ao);
      for (let i = 0; i < 3; i++) {
        const fx2 = x + 4 + i * 6, c = i === 1 ? '#d8cdb8' : '#e0a256';
        rr(fx2, y + 5, 3, 3, shade(c, -0.30));
        px(fx2 + 1, y + 5, 1, 1, shade(c, 0.08)); px(fx2 + 1, y + 6, 1, 1, '#141a1e');   // hub
      }
      const per = on ? 900 : 1800;                               // feed LED runs hot on a live job (kept both rates)
      px(x + w - 3, y + 6, 1, 1, blink(per) ? ACC.flow : '#28323a');
      if (blink(per)) bloom(x + w - 3, y + 6, 1, 1, ACC.flow, 0.24);
      // chamfered top tray
      chamf(x - 1, y - 3, w + 2, 8, LINE, 2);
      chamf(x, y - 2, w, 6, r.top, 1);
      px(x + 2, y - 2, w - 4, 1, r.sheen); keyEdge(x + 2, y - 2, 8, 1, 0.26);
      px(x, y - 1, 1, 4, r.lit); px(x + w - 1, y - 1, 1, 4, r.dk); rimEdge(x + w - 1, y - 1, 1, 4, 0.20);
      px(x + 1, y + 3, w - 2, 1, shade(r.top, -0.18));
      // upright spools: wound thread reads by BANDING, not by a sheen row — it is fibre, not plastic
      const cols2 = ['#e0a256', '#d8a86a', '#d8cdb8', '#c98a3a'];
      for (let i = 0; i < 4; i++) {
        const sx2 = x + 2 + i * 5, c = cols2[(i + (U.hash('threadrack') % 2)) % cols2.length];   // kept hash seed
        rr(sx2 - 1, y - 5, 6, 6, LINE);
        px(sx2, y, 4, 1, shade(c, -0.40));                     // base flange under the winding
        rr(sx2, y - 4, 4, 4, shade(c, -0.12));
        px(sx2 + 1, y - 4, 2, 1, shade(c, 0.22));
        for (let j = 0; j < 2; j++) px(sx2, y - 3 + j, 4, 1, shade(c, j ? -0.22 : 0.06));
        px(sx2 + 1, y - 3, 1, 1, '#141a1e');                     // hub hole
        px(sx2 + 3, y - 3, 1, 2, shade(c, -0.36));             // shaded east of the reel
        if (i === 1 || i === 3) px(sx2 + 1, y + 1, 1, 3, shade(c, -0.06));   // dangling tails (kept)
      }
      // a real THREAD PATH: one strand off the west spool up through a guide eye — says what the rack is FOR
      const guide = x + w - 6;
      px(guide, y - 8, 3, 3, LINE); px(guide, y - 8, 3, 1, r.top); px(guide + 1, y - 7, 1, 1, '#0e1311');
      keyEdge(guide, y - 8, 2, 1, 0.22);
      cable(x + 4, y - 3, guide + 1, y - 7, -1.8, shade('#e0a256', -0.18));
      if (on) px(x + 5 + Math.floor((kit.now / 260 + ph) % 8), y - 4, 1, 1, shade('#e0a256', 0.24));  // the strand feeding
    };
    F.etsy_dyevat = (x, y, w, h, f) => { // v4 dye vat (2x2) — bolted bath: dark body, LIT MENISCUS, dye light up the rim
      const r = RAMP.steel, on = !!(f && f.work), ph = (f && f.x) || 0;
      shadow2(x + 1, y + h - 1, w - 2);
      deckPlate(x, y + 16, w, h - 16);
      deckSocket(x + w + 1, y + h - 3, on);
      cable(x + w - 4, y + 15, x + w + 2, y + h - 3, 2);
      // rounded drum — warm key down the west curve, cool sky bounce down the east
      chamf(x, y + 4, w, 13, LINE, 2);
      px(x + 1, y + 5, w - 2, 11, r.face);
      px(x + 1, y + 5, 2, 11, r.lit); keyEdge(x + 1, y + 6, 1, 8, 0.18);
      px(x + w - 3, y + 5, 2, 11, r.dk); rimEdge(x + w - 3, y + 6, 1, 8, 0.22);
      px(x + 2, y + 15, w - 4, 1, r.ao);
      px(x + 1, y + 10, w - 2, 1, shade(r.face, -0.28));       // drum hoop (kept)
      px(x + 1, y + 11, w - 2, 1, shade(r.face, 0.10));
      knurl(x + 3, y + 7, 7, 1, r.face);
      // the heating jacket leaks along a seam, hottest west of centre where the element sits
      const warm = on ? 0.44 + 0.18 * Math.sin(kit.now / 400 + ph) : 0.15;
      for (let i = 0; i < w - 6; i++) {
        const a = warm * (0.28 + 0.72 * Math.exp(-Math.abs(i - (w - 6) * 0.38) / 5));
        kit.ctx.globalAlpha = Math.max(0, Math.min(0.8, a)); px(x + 3 + i, y + 13, 1, 1, '#c9701a');
      }
      kit.ctx.globalAlpha = 1;
      px(x + 2, y + 13, 5, 3, LINE); px(x + 3, y + 14, 3, 1, '#1b2422');    // control nub (kept)
      px(x + 4, y + 14, 1, 1, blink(900) ? ACC.work : '#16302a');
      if (blink(900) && on) bloom(x + 4, y + 14, 1, 1, ACC.work, 0.24);
      // the OVAL RIM + dye bath dominate the top
      const cx2 = x + w / 2, cy2 = y + 4;
      kit.ctx.save();
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2, w / 2, 7.5, 0, 0, 6.2832); kit.ctx.fillStyle = LINE; kit.ctx.fill();
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2, w / 2 - 1, 6.5, 0, 0, 6.2832); kit.ctx.fillStyle = r.top; kit.ctx.fill();
      kit.ctx.globalAlpha = 0.85; kit.ctx.strokeStyle = r.sheen; kit.ctx.lineWidth = 1;
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2 - 0.5, w / 2 - 2.5, 5.5, 0, Math.PI * 1.02, Math.PI * 1.98); kit.ctx.stroke();
      kit.ctx.globalAlpha = 0.30; kit.ctx.strokeStyle = SKY;
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2 - 0.5, w / 2 - 2.5, 5.5, 0, Math.PI * 0.08, Math.PI * 0.92); kit.ctx.stroke();
      kit.ctx.globalAlpha = 1;
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2, w / 2 - 3, 4.6, 0, 0, 6.2832); kit.ctx.fillStyle = '#1c110c'; kit.ctx.fill(); // dark body
      kit.ctx.globalAlpha = on ? 0.44 : 0.20; kit.ctx.strokeStyle = '#ff9d2e'; kit.ctx.lineWidth = 1.4;
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2 - 0.4, w / 2 - 3.6, 4.0, 0, Math.PI * 1.05, Math.PI * 1.95); kit.ctx.stroke();
      kit.ctx.globalAlpha = 1;                                        // ^ the bath lighting the far inner wall
      // concentric dye rings core->rim (kept hues), darker at the edge so the bath has depth
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2 + 0.4, w / 2 - 4, 3.8, 0, 0, 6.2832); kit.ctx.fillStyle = on ? '#c9701a' : '#8a5016'; kit.ctx.fill();
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2 + 0.4, w / 2 - 5.5, 3, 0, 0, 6.2832); kit.ctx.fillStyle = shade(on ? '#c9701a' : '#8a5016', 0.16); kit.ctx.fill();
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2 + 0.3, w / 2 - 7, 2.2, 0, 0, 6.2832); kit.ctx.fillStyle = on ? '#ff9d2e' : '#a8641e'; kit.ctx.fill();
      kit.ctx.globalAlpha = 0.75; kit.ctx.strokeStyle = '#ffd9a0'; kit.ctx.lineWidth = 1;   // LIT MENISCUS on the near lip
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2 + 0.4, w / 2 - 4.4, 3.3, 0, Math.PI * 0.12, Math.PI * 0.88); kit.ctx.stroke();
      const rp = kit.now / 1400;                                      // drifting ripples (kept)
      kit.ctx.globalAlpha = 0.5; kit.ctx.strokeStyle = shade('#ff9d2e', 0.30);
      for (let i = 0; i < 3; i++) {
        const cr = (w / 2 - 6) * (0.35 + i * 0.22) + Math.sin(rp + i + ph) * 0.6;
        kit.ctx.beginPath();
        kit.ctx.ellipse(cx2, cy2 + 0.4, cr, cr * 0.4, 0, Math.PI * (0.9 + i * 0.15), Math.PI * (1.7 + i * 0.15));
        kit.ctx.stroke();
      }
      kit.ctx.globalAlpha = 1;
      const bt = (kit.now / 2600) % 1;                                // surfacing bubble (kept)
      if (bt < 0.6) {
        const by3 = Math.round(cy2 - bt * 2);
        px(Math.round(cx2 - 3), by3, 1, 1, shade('#ff9d2e', 0.40));
        if (bt > 0.4) px(Math.round(cx2 - 3), by3, 1, 1, '#ffeccc');
      }
      kit.ctx.restore();
      bloom(x + 4, y, w - 8, 7, '#ff9d2e', (on ? 0.14 : 0.07) + 0.04 * Math.sin(kit.now / 800 + ph));  // pool glow (kept)
      // dip-arm over the east rim, holding a half-submerged swatch that is STAINED below the waterline
      px(x + w - 7, y - 5, 5, 3, LINE); px(x + w - 6, y - 4, 3, 1, shade('#5a665e', 0.24));
      keyEdge(x + w - 6, y - 4, 2, 1, 0.22);
      px(x + w - 6, y - 2, 2, 3, '#4a544d'); px(x + w - 6, y - 2, 1, 3, shade('#4a544d', 0.18));
      px(x + w - 8, y + 1, 3, 2, '#4a544d');
      px(x + w - 12, y + 1, 5, 2, '#e0e4de'); px(x + w - 12, y + 1, 5, 1, '#f2f4ee');   // clean cloth above
      px(x + w - 12, y + 3, 5, 1, '#d8945a'); px(x + w - 11, y + 4, 3, 1, '#c9701a');   // stained below
      glow(x + w - 12, y + 3, 5, 2, '#ff9d2e', on ? 0.20 : 0.08);
    };
    F.etsy_kiln = (x, y, w, h, f) => { // v4 kiln (2x2) — firelight LEAKS from the lid seam and door gap, never a flat disc
      const r = RAMP.gun, on = !!(f && f.work), ph = (f && f.x) || 0;
      const breath = 0.5 + 0.5 * Math.sin(kit.now / 1000 + ph);      // breathing heat (kept 1000)
      const heat = (on ? 0.58 : 0.24) + 0.28 * breath;
      shadow2(x + 1, y + h - 1, w - 2);
      deckPlate(x, y + 16, w, h - 16);
      deckSocket(x + w + 1, y + h - 3, on);
      cable(x + w - 4, y + 15, x + w + 2, y + h - 3, 2);
      // short front face carrying the CHARGING DOOR — a hinged plate whose gap leaks light down one edge
      chamf(x - 1, y + 10, w + 2, 7, LINE, 2);
      px(x, y + 11, w, 5, r.face);
      px(x, y + 11, w, 1, r.lit); keyEdge(x + 1, y + 11, w - 5, 1, 0.15);
      px(x + w - 1, y + 12, 1, 3, r.dk); rimEdge(x + w - 1, y + 12, 1, 3, 0.20);
      px(x, y + 15, w, 1, r.ao);
      px(x + 2, y + 11, 10, 5, shade(r.face, -0.10));          // the door plate
      px(x + 2, y + 11, 1, 5, shade(r.face, 0.16));            // hinge stile
      px(x + 11, y + 12, 1, 3, shade(r.face, -0.45));          // latch stile
      for (let i = 0; i < 3; i++) {                              // grille in the door — heat behind each slit (kept)
        px(x + 4 + i * 3, y + 14, 2, 1, '#141a17');
        glow(x + 4 + i * 3, y + 14, 2, 1, '#ff7a1a', heat * 0.26);
      }
      px(x + 5, y + 12, 3, 1, shade(r.face, 0.10)); px(x + 5, y + 13, 3, 1, shade(r.face, -0.5)); // handle
      for (let j = 0; j < 4; j++) {                              // the DOOR GAP, hottest at the top of the seam
        kit.ctx.globalAlpha = Math.min(0.85, heat * (0.95 - j * 0.19));
        px(x + 12, y + 12 + j, 1, 1, j < 2 ? '#ffd34a' : '#ff7a1a');
        kit.ctx.globalAlpha = 1;
      }
      bloom(x + 12, y + 12, 1, 4, '#ff7a1a', heat * 0.24);
      inset(x + w - 9, y + 12, 7, 3, '#191e1b');                 // 3-seg readout (kept, breath-tied)
      for (let s = 0; s < 3; s++) px(x + w - 8 + s * 2, y + 13, 1, 1, breath > s / 3.2 ? ACC.flow : '#28323a');
      // big refractory dome
      chamf(x - 1, y - 3, w + 2, 14, LINE, 2);
      chamf(x, y - 2, w, 12, r.top, 2);
      px(x + 2, y - 2, w - 4, 1, r.sheen); keyEdge(x + 2, y - 2, 8, 1, 0.28);
      px(x, y, 1, 8, r.lit); px(x + w - 1, y, 1, 8, r.dk); rimEdge(x + w - 1, y, 1, 8, 0.20);
      px(x + 1, y + 9, w - 2, 1, shade(r.top, -0.18));
      chamf(x + 2, y - 1, w - 4, 9, shade(r.top, 0.08), 2);    // dome step
      px(x + 3, y - 1, w - 6, 1, shade(r.top, 0.20));
      px(x + 2, y - 2, 1, 1, shade(r.top, 0.30)); px(x + w - 3, y - 2, 1, 1, shade(r.top, 0.30)); // dome bolts (kept)
      wear(x + 3, y + 4, w - 6, 4, 3, shade(r.top, -0.12));
      // the LID: a seated ring. Light escapes at the SEAM (a crescent, hottest west) and through the spy-hole.
      const cx2 = x + w / 2, cy2 = y + 4, R2 = 6;
      kit.ctx.save();
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2, R2 + 1.4, R2 * 0.72 + 1.2, 0, 0, 6.2832); kit.ctx.fillStyle = LINE; kit.ctx.fill();
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2, R2 + 0.4, R2 * 0.72 + 0.4, 0, 0, 6.2832); kit.ctx.fillStyle = shade(r.top, -0.20); kit.ctx.fill();
      kit.ctx.globalAlpha = 0.9; kit.ctx.strokeStyle = r.sheen; kit.ctx.lineWidth = 1;
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2 - 0.4, R2, R2 * 0.72, 0, Math.PI * 1.05, Math.PI * 1.95); kit.ctx.stroke();
      kit.ctx.globalAlpha = 0.30; kit.ctx.strokeStyle = SKY;
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2 - 0.4, R2, R2 * 0.72, 0, Math.PI * 0.10, Math.PI * 0.90); kit.ctx.stroke();
      kit.ctx.globalAlpha = 1;
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2, R2 - 1.2, R2 * 0.72 - 1.0, 0, 0, 6.2832); kit.ctx.fillStyle = shade(r.top, 0.06); kit.ctx.fill();
      kit.ctx.globalAlpha = Math.min(0.9, heat); kit.ctx.strokeStyle = '#ff7a1a'; kit.ctx.lineWidth = 1.3;
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2 + 0.2, R2 - 0.6, R2 * 0.72 - 0.5, 0, Math.PI * 0.85, Math.PI * 2.05); kit.ctx.stroke();
      kit.ctx.globalAlpha = Math.min(0.8, heat * 0.7); kit.ctx.strokeStyle = '#ffd34a';
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2, cy2 + 0.2, R2 - 0.6, R2 * 0.72 - 0.5, 0, Math.PI * 1.10, Math.PI * 1.60); kit.ctx.stroke();
      kit.ctx.globalAlpha = 1;
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2 + 1, cy2, 2.2, 1.6, 0, 0, 6.2832); kit.ctx.fillStyle = '#2a1408'; kit.ctx.fill();  // spy-hole
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2 + 1, cy2, 1.6, 1.1, 0, 0, 6.2832); kit.ctx.fillStyle = on ? '#ff7a1a' : '#8a3d10'; kit.ctx.fill();
      kit.ctx.beginPath(); kit.ctx.ellipse(cx2 + 1, cy2, 0.8, 0.6, 0, 0, 6.2832); kit.ctx.fillStyle = on ? '#ffd34a' : '#b0561a'; kit.ctx.fill();
      kit.ctx.restore();
      px(Math.round(cx2) - 5, Math.round(cy2) - 1, 3, 1, shade(r.top, 0.24));   // lid handle
      px(Math.round(cx2) - 5, Math.round(cy2), 3, 1, shade(r.top, -0.34));
      bloom(Math.round(cx2) - 5, Math.round(cy2) - 3, 10, 6, '#ff9d2e', heat * 0.20);
      spill(x + 3, y + 8, w - 6, '#ff9d2e', heat * 0.13, 3);     // seam light washing down the dome's front
      // vent stack on the west shoulder, shimmer rising off it (kept 420)
      chamf(x + 1, y - 7, 6, 6, LINE, 1);
      px(x + 2, y - 6, 4, 4, shade(r.face, 0.06)); px(x + 2, y - 6, 4, 1, r.top);
      keyEdge(x + 2, y - 6, 3, 1, 0.24);
      px(x + 5, y - 5, 1, 3, r.dk); rimEdge(x + 5, y - 5, 1, 3, 0.20);
      px(x + 3, y - 5, 2, 2, '#0e1311');                         // the flue's dark mouth
      glow(x + 3, y - 5, 2, 2, '#ff7a1a', heat * 0.30);
      if (blink(420)) px(x + 3, y - 9, 1, 1, '#6a7882');
      else if (blink(420, 0.5)) px(x + 4, y - 10, 1, 1, '#46525a');
      px(x + 4, y - 8, 1, 1, shade('#6a7882', -0.35));
    };
    F.etsy_packbot = (x, y, w, h, f) => { // v4 pack bot (2x2) — a machine with INTENT: head, shoulder, elbow, a working dip
      const r = RAMP.steel, on = !!(f && f.work), ph = (f && f.x) || 0;
      const seg = (x0, y0, x1, y1, c) => { cable(x0, y0 + 1, x1, y1 + 1, 0, LINE); cable(x0, y0, x1, y1, 0, c); }; // 2px linkage
      shadow2(x + 1, y + h - 1, w - 2);
      deckPlate(x, y + 15, w, h - 15);
      deckSocket(x + w + 1, y + h - 3, on);
      cable(x + w - 4, y + 14, x + w + 2, y + h - 3, 2);
      // short front face: vents + the run lamp (kept 420)
      chamf(x - 1, y + 9, w + 2, 7, LINE, 2);
      px(x, y + 10, w, 5, r.face);
      px(x, y + 10, w, 1, r.lit); keyEdge(x + 1, y + 10, w - 5, 1, 0.15);
      px(x + w - 1, y + 11, 1, 3, r.dk); rimEdge(x + w - 1, y + 11, 1, 3, 0.20);
      px(x, y + 14, w, 1, r.ao);
      for (let i = 0; i < 4; i++) { px(x + w - 11 + i * 2, y + 12, 1, 2, r.ao); px(x + w - 10 + i * 2, y + 12, 1, 2, shade(r.face, 0.12)); }
      if (on) {
        px(x + 3, y + 11, 2, 2, blink(420) ? '#ffb43a' : '#28323a');
        if (blink(420)) bloom(x + 3, y + 11, 2, 2, '#ff9d2e', 0.28);
      } else {
        px(x + 3, y + 11, 2, 2, '#28323a'); px(x + 3, y + 11, 1, 1, '#36424c');
        px(x + 4, y + 12, 1, 1, blink(1800, ph) ? shade(ACC.flow, -0.25) : '#33241a');   // standby heartbeat
      }
      // top work deck
      chamf(x - 1, y - 2, w + 2, 13, LINE, 2);
      chamf(x, y - 1, w, 11, r.top, 2);
      px(x + 2, y - 1, w - 4, 1, r.sheen); keyEdge(x + 2, y - 1, 8, 1, 0.28);
      px(x, y + 1, 1, 7, r.lit); px(x + w - 1, y + 1, 1, 7, r.dk); rimEdge(x + w - 1, y + 1, 1, 7, 0.20);
      px(x + 1, y + 9, w - 2, 1, shade(r.top, -0.18));
      for (let i = 0; i < 4; i++) { px(x + 1, y + 1 + i * 2, 3, 1, shade(r.top, -0.34)); px(x + 1, y + 2 + i * 2, 3, 1, shade(r.top, 0.08)); } // feed rollers
      // the shipping case on the deck (kept: flap seam, label, barcode)
      const bx = x + 6, by2 = y, bw = 12, bh = 8;
      chamf(bx - 1, by2 - 1, bw + 2, bh + 2, LINE, 1);
      px(bx, by2, bw, bh, '#36424c');
      px(bx, by2, bw, 1, shade('#36424c', 0.24)); keyEdge(bx + 1, by2, 5, 1, 0.16);
      px(bx, by2, 1, bh, shade('#36424c', 0.10));
      px(bx + bw - 1, by2 + 1, 1, bh - 1, shade('#36424c', -0.30)); rimEdge(bx + bw - 1, by2 + 1, 1, bh - 1, 0.18);
      px(bx, by2 + bh - 1, bw, 1, shade('#36424c', -0.34));
      px(bx + (bw >> 1), by2 + 1, 1, bh - 2, '#28323a');         // half-open flap seam
      px(bx + 1, by2 + 2, (bw >> 1) - 1, 1, '#46525a');          // sealed-side catch
      px(bx + 1, by2 + 1, 5, 5, '#e08a28'); px(bx + 1, by2 + 1, 5, 1, shade('#e08a28', 0.24)); // label
      px(bx + 2, by2 + 4, 3, 1, '#1a2228'); px(bx + 2, by2 + 5, 3, 1, '#1a2228');                // barcode
      // ---- the ARM. Idle it parks raised with the head watching; working it reaches, DIPS into the case,
      // pinches shut and lifts. This is the family's one prop with agency, so the motion has to carry it.
      const cyc = on ? (kit.now / 2400 + ph * 0.17) % 1 : 0;
      const dip = on ? Math.max(0, Math.sin(cyc * 6.2832)) : 0;             // 0 raised, 1 deep in the case
      const reach = on ? 0.35 + 0.65 * (0.5 - 0.5 * Math.cos(cyc * 6.2832)) : 0.12;
      const shX = x + w - 5, shY = y - 6;
      const elX = Math.round(shX - 5 - reach * 3), elY = Math.round(shY + 1 + dip * 2);
      const gpX = Math.round(bx + 3 + reach * 4), gpY = Math.round(shY + 3 + dip * 6);
      px(shX - 2, shY, 4, 12, LINE);                                        // mast planted in the deck
      px(shX - 1, shY + 1, 1, 10, '#5f6d64'); px(shX, shY + 1, 1, 10, '#3a423c');
      rimEdge(shX, shY + 2, 1, 8, 0.18);
      px(shX - 2, shY - 2, 5, 3, LINE); px(shX - 1, shY - 1, 3, 1, '#6e7a70'); keyEdge(shX - 1, shY - 1, 2, 1, 0.24);
      seg(shX - 1, shY + 2, elX, elY, '#5f6d64');                           // upper arm
      seg(elX, elY, gpX, gpY, '#54615a');                                   // forearm
      px(elX - 1, elY - 1, 3, 3, LINE); px(elX, elY, 1, 1, '#7d8a80');      // elbow puck
      const grip = dip > 0.72 ? 0 : 1;                                      // fingers PINCH at the bottom of the dip
      px(gpX - 3, gpY - 1, 7, 3, LINE);
      px(gpX - 2, gpY, 5, 1, shade('#6b766e', 0.12));
      px(gpX - 2 - grip, gpY + 2, 1, 2, '#8a968e'); px(gpX + 2 + grip, gpY + 2, 1, 2, '#8a968e');
      px(gpX - 2 - grip, gpY + 3, 1, 1, '#3a423c'); px(gpX + 2 + grip, gpY + 3, 1, 1, '#3a423c');
      if (on && dip > 0.72) { px(gpX - 1, gpY + 3, 3, 1, shade(ACC.work, -0.20)); bloom(gpX - 1, gpY + 3, 3, 1, ACC.work, 0.24); }
      // HEAD on the mast: a sensor pod whose EYE tracks the gripper — the tell that it is paying attention
      const hx = shX - 5, hy = shY - 6;
      chamf(hx - 1, hy - 1, 9, 7, LINE, 1);
      px(hx, hy, 7, 5, shade(r.face, 0.04)); px(hx, hy, 7, 1, r.top); keyEdge(hx, hy, 4, 1, 0.26);
      px(hx + 6, hy + 1, 1, 4, r.dk); rimEdge(hx + 6, hy + 1, 1, 4, 0.20);
      inset(hx + 1, hy + 1, 5, 3, '#0b1a1e');
      const look = on ? Math.round(-1 + reach * 2) : 0;
      px(hx + 2 + look, hy + 2, 2, 1, on ? '#9fe8ff' : shade(ACC.data, -0.55));
      if (on) bloom(hx + 2 + look, hy + 2, 2, 1, ACC.data, 0.30);
      px(hx + 3, hy - 2, 1, 2, r.face); px(hx + 3, hy - 3, 1, 1, blink(1200, ph) ? ACC.flow : '#33241a'); // status whip
      cable(hx + 7, hy + 4, shX - 1, shY + 1, 1.2, '#141b20');              // umbilical into the mast
      if (on) {
        const sweep = bx + Math.floor(((kit.now / 900) % 1) * bw);              // scan sweep (kept 900)
        px(sweep, by2, 1, bh, '#cffcff');
        bloom(sweep - 1, by2, 3, bh, ACC.data, 0.24);
        spill(bx, by2 + bh, bw, ACC.data, 0.16, 3);                         // scan light pools onto the deck
        if (cyc > 0.78) px(bx + (bw >> 1) - 1, by2, 3, bh, shade('#d8d0c0', -0.10));   // tape laid down the seam
      }
    };
    F.gigs_thumbwall = (x, y, w, h, f) => {
      /* v68 THUMB WALL (2x1) — improved. It stays a SHALLOW wall-hung rail (agents walk in front of it,
         so it must not claim depth), but the pinned work now reads as pinned work.
         ⛔ CARDS ARE PINNED, NOT PRINTED. Each thumbnail sits at its own tiny offset with a pin head and a
            cast shadow under it. A grid of flush rectangles is a screen; a ragged grid with shadows is a
            corkboard, and that difference is the whole prop.
         ⛔ THE RAIL IS THE FRAME. A lit top rail on two brackets, a dark cork field behind, and a lower
            lip — without the lip the cards look glued to the wall.
         ⛔ ONE VIOLET STATUS LED, kept from the shipped prop: this is a memory-side surface and that is
            the accent the catalog uses for it. Nothing else here claims a live state. */
      const EDGE = '#161d22';
      const r = MAT ? MAT.steel : RAMP.steel, ph = (f && f.x) || 0, on = !!(f && f.work);
      const CORK = '#3a2c1e', CORK_D = '#241a11';
      const bt = y - 4, bh = 14;

      shadow2(x + 2, y + h - 1, w - 4);

      /* ---- BRACKETS the rail hangs on ---- */
      for (const lx of [x + 2, x + w - 5]) {
        px(lx, bt - 2, 3, 3, EDGE);
        px(lx, bt - 1, 2, 2, r.face); px(lx, bt - 1, 1, 2, r.lit);
      }

      /* ---- RAIL BODY: lit top, cork field, lower lip ---- */
      chamf(x - 1, bt - 1, w + 2, bh + 2, EDGE, 1);
      px(x, bt, w, bh, r.face);
      px(x, bt, w, 1, r.lit); keyEdge(x + 1, bt, 9, 1, 0.24);
      px(x, bt + 1, 1, bh - 1, r.lit); px(x + w - 1, bt + 1, 1, bh - 1, r.dk);
      rimEdge(x + w - 1, bt + 2, 1, bh - 4, 0.18);
      px(x + 1, bt + 2, w - 2, 9, CORK_D);                            // the cork field
      px(x + 1, bt + 2, w - 2, 1, '#0e0a06');                         // its top occlusion
      for (let i = 0; i < 8; i++) {                                   // cork speckle, sparse
        const k = U.hash('tw' + x + i);
        px(x + 2 + (k % (w - 4)), bt + 3 + ((k >>> 5) % 8), 1, 1, CORK);
      }

      /* ---- SIX PINNED CARDS, each at its own offset with a pin and a shadow ---- */
      const CARD = ['#7fb2d8', '#d8cfae', '#b98ad8', '#d8cfae', '#8ec4a8', '#d8b96a'];
      for (let i = 0; i < 6; i++) {
        const c0 = i % 3, r0 = (i / 3) | 0;
        const k = U.hash('tc' + x + i);
        const cx0 = x + 2 + c0 * 7 + (k % 2), cy0 = bt + 3 + r0 * 4 + ((k >>> 4) % 2);
        px(cx0 + 1, cy0 + 1, 5, 3, '#0d0906');                        // the card's cast shadow
        px(cx0, cy0, 5, 3, CARD[i]);
        px(cx0, cy0, 5, 1, shade(CARD[i], 0.24));                   // its lit top edge
        px(cx0 + 4, cy0 + 1, 1, 2, shade(CARD[i], -0.34));          // shaded east flank
        px(cx0 + 1, cy0 + 1, 3, 1, shade(CARD[i], -0.20));          // a line of writing on it
        px(cx0 + 2, cy0, 1, 1, i & 1 ? '#c05a4a' : '#4a8ac0');        // the pin head
      }

      /* ---- LOWER LIP + the violet status LED ---- */
      px(x + 1, bt + 11, w - 2, 1, r.mid);
      px(x + 1, bt + 12, w - 2, 1, r.dk);
      px(x + 2, bt + bh - 3, 1, 1, blink(700, ph) ? ACC.mem : '#3a2050');
      if (blink(700, ph)) bloom(x + 2, bt + bh - 3, 1, 1, ACC.mem, 0.26);
      if (on) spill(x + 2, bt + bh, w - 4, ACC.mem, 0.10, 3);
      px(x + 2, y + h - 1, w - 4, 1, '#0a0d10');
    };
    F.gigs_amp = (x, y, w, h, f) => {
      // AMP (1x1, blocks:true) — v4. Only 12px square, so it lives or dies on silhouette: the strap HANDLE
      // arching north off the crown is what names it as a cab before a single grille pixel resolves. The
      // movement is cone EXCURSION — the driver bulges and the purple backlight pumps on the beat, and while a
      // run is live two pressure rings break off the top. Kept: blink(360) bass throb, f.work power-lamp cycle.
      const r = RAMP.gun, ph = (f && f.x) || 0, on = !!(f && f.work);
      const beat = blink(360, ph);
      const exc = Math.max(0, Math.sin(kit.now / 180 + ph));            // cone excursion 0..1
      shadow2(x + 1, y + h - 1, w - 2);
      for (const lx of [x + 1, x + w - 3]) {                        // squat rubber feet
        px(lx, y + 9, 2, 3, LINE); px(lx, y + 9, 1, 3, r.lit); px(lx + 1, y + 9, 1, 2, r.dk);
      }
      underAO(x + 3, y + 9, w - 6, 2);
      cable(x + w - 3, y + 8, x + w + 2, y + h - 1, 2);             // jack lead flopping onto the deck
      // strap handle — the whole read at 12px
      px(x + 3, y - 7, 6, 2, LINE); px(x + 4, y - 6, 4, 1, shade(r.top, 0.22));
      px(x + 3, y - 5, 1, 2, LINE); px(x + 8, y - 5, 1, 2, LINE);
      keyEdge(x + 4, y - 6, 3, 1, 0.26);
      // chamfered cab
      chamf(x - 1, y - 5, w + 2, 15, LINE, 2);
      chamf(x, y - 4, w, 13, r.face, 2);
      chamf(x + 1, y - 4, w - 2, 4, r.top, 2);                      // crown we look down on
      px(x + 2, y - 4, w - 4, 1, r.sheen); keyEdge(x + 2, y - 4, 5, 1, 0.30);
      px(x + 1, y - 1, w - 2, 1, shade(r.top, -0.20));            // crown front lip
      px(x, y + 1, 1, 6, r.lit); px(x + w - 1, y + 1, 1, 6, r.dk);
      rimEdge(x + w - 1, y + 1, 1, 6, 0.22);
      px(x + 1, y + 8, w - 2, 1, r.ao);
      // silver-piped grille cloth over the driver
      const gx = x + 2, gy = y + 1, gw = w - 4, gh = 6;
      px(gx - 1, gy - 1, gw + 2, gh + 2, '#8d938f');                // piping frame
      px(gx - 1, gy - 1, gw + 2, 1, '#b6bcb8'); px(gx - 1, gy - 1, 1, gh + 2, '#a4aaa6');
      rimEdge(gx + gw, gy, 1, gh, 0.22);
      inset(gx, gy, gw, gh, '#141416');
      for (let rj = 0; rj < gh; rj++) for (let c = 0; c < gw; c++)
        if (((rj + c) & 1) === 0) px(gx + c, gy + rj, 1, 1, beat ? '#3a2150' : '#232329');
      // the DRIVER itself pushing air — a lit dome that swells with the beat, not a flat backlight rect
      const rad = 1 + Math.round(exc * (beat ? 1.6 : 0.6));
      const dcx = gx + (gw >> 1), dcy = gy + (gh >> 1);
      px(dcx - rad, dcy - rad, rad * 2, rad * 2, shade(ACC.mem, -0.30));
      px(dcx - rad, dcy - rad, rad * 2, 1, shade(ACC.mem, 0.20));
      bloom(dcx - rad, dcy - rad, rad * 2, rad * 2, ACC.mem, (beat ? 0.30 : 0.14) + 0.14 * exc);
      spill(gx, gy + gh + 1, gw, ACC.mem, beat ? 0.14 : 0.06, 2);
      // pressure rings breaking off the cab while a run is live
      if (on) {
        kit.ctx.save(); kit.ctx.strokeStyle = ACC.mem; kit.ctx.lineWidth = 1;
        for (let k = 0; k < 2; k++) {
          const t = ((kit.now / 700) + k / 2) % 1;
          kit.ctx.globalAlpha = 0.30 * (1 - t) * (1 - t);
          kit.ctx.beginPath(); kit.ctx.arc(dcx, y - 2, 3 + t * 11, -2.7, -0.45); kit.ctx.stroke();
        }
        kit.ctx.restore();
      }
      dial(x + 1, y - 4, r.top, kit.now / 800 + ph);                    // gain
      dial(x + 5, y - 4, r.top, -kit.now / 620 + ph);                   // tone
      const lamp = on ? blink(900, ph) : true;                      // kept: idle steady, live pulsing
      px(x + w - 3, y - 3, 1, 1, lamp ? '#ff6a4a' : '#3a1612');
      if (lamp) bloom(x + w - 3, y - 3, 1, 1, '#ff6a4a', 0.28);
    };
    F.war_pivotpanel = (x, y, w, h, f) => {   // v4 PIVOT PANEL (2x1) — the family's only BRIGHT-FIELD board, on one column
      // The tacscreen is also a 2x1 board on posts, so these two had to be pulled apart or the war room and the
      // bridge would read as the same prop twice. Two separations, both visible at 3x:
      //   SILHOUETTE — this one loses the twin posts for ONE heavy centre column on a wide oval foot, with a
      //                marker tray slung under the board (a thing people stand AT, not a monitor they watch).
      //   LIGHT      — its lit area is two big SOLID colour fields, bright-on-bright, where every other screen in
      //                the family is thin light on dark glass. Rose PIVOT vs periwinkle PERSEVERE, amber seam.
      // f.work = the room is actively deciding -> the seam LED drives harder and the scanline sweeps faster.
      const r = RAMP.steel, ph = (f && f.x) || 0, on = !!(f && f.work);
      const ROSE = '#ff5c7a', ROSEL = '#ffd0d9', PERI = '#a0a8ff', PERIL = '#d4d8ff', AMB = '#ffb84d';
      const cx = x + Math.floor(w / 2);
      shadow2(x + 4, y + h - 1, w - 8);
      // WIDE OVAL FOOT + single tapered column — the silhouette tell against the bridge's twin-post boards
      chamf(cx - 8, y + h - 4, 16, 4, LINE, 3);
      chamf(cx - 7, y + h - 3, 14, 2, r.face, 2);
      px(cx - 6, y + h - 3, 12, 1, r.lit); keyEdge(cx - 5, y + h - 3, 8, 1, 0.16);
      px(cx - 6, y + h - 2, 12, 1, r.ao);
      kit.ctx.globalAlpha = 0.30; px(cx - 8, y + h, 16, 1, '#000'); kit.ctx.globalAlpha = 1;
      for (let j = 0; j < 5; j++) {                                   // the column tapers as it rises
        const cw3 = 6 - (j > 2 ? 1 : 0);
        px(cx - (cw3 >> 1) - 1, y + 4 + j, cw3 + 2, 1, LINE);
        px(cx - (cw3 >> 1), y + 4 + j, cw3, 1, r.face);
        px(cx - (cw3 >> 1), y + 4 + j, 1, 1, r.lit); px(cx + (cw3 >> 1) - 1, y + 4 + j, 1, 1, r.dk);
      }
      rimEdge(cx + 2, y + 5, 1, 4, 0.18);
      px(cx - 4, y + 3, 8, 2, shade(r.top, 0.14));                  // yoke collar clamping board to column
      px(cx - 4, y + 3, 8, 1, r.sheen);
      // MARKER TRAY slung under the board — the physical detail that says "people decide here"
      chamf(x + 5, y + 1, w - 10, 3, LINE, 1);
      px(x + 6, y + 2, w - 12, 1, shade(r.face, 0.10)); px(x + 6, y + 2, w - 12, 1, r.lit);
      px(x + 6, y + 3, w - 12, 1, r.ao);
      px(x + 8, y + 2, 3, 1, ROSE); px(x + 13, y + 2, 3, 1, PERI);    // two markers lying in the tray
      // chamfered carcass
      chamf(x - 1, y - 6, w + 2, 8, LINE, 2);
      chamf(x, y - 5, w, 7, r.face, 2);
      px(x + 2, y - 5, w - 4, 1, r.top); keyEdge(x + 2, y - 5, 7, 1, 0.28);
      px(x, y - 3, 1, 4, r.lit); px(x + w - 1, y - 3, 1, 4, r.dk); rimEdge(x + w - 1, y - 3, 1, 4, 0.22);
      px(x + 2, y + 1, w - 4, 1, r.ao);
      px(x + 2, y - 5, 1, 1, r.sheen); px(x + w - 3, y - 5, 1, 1, r.sheen);
      // SPLIT FACE — two solid decision fields either side of an amber seam
      const fy = y - 4, fh = 6, half = Math.floor((w - 6) / 2);
      inset(x + 2, fy - 1, w - 4, fh + 2, '#101216');
      const lx = x + 3;
      px(lx, fy, half - 1, fh, ROSE);                                 // PIVOT
      px(lx, fy, half - 1, 1, ROSEL);
      px(lx, fy + 1, 1, fh - 2, shade(ROSE, 0.22));
      px(lx, fy + fh - 1, half - 1, 1, shade(ROSE, -0.40));
      for (let i = 0; i < 5; i++) px(lx + 1 + i * 2, fy + 2, 1, 2, ROSEL);        // PIVOT ticks (kept)
      px(lx + 2, fy + 3, 1, 1, '#a8324a'); px(lx + 6, fy + 3, 1, 1, '#a8324a');
      const sx2 = lx + half;                                          // amber seam (kept)
      px(sx2, fy - 1, 1, fh + 2, AMB); px(sx2, fy - 1, 1, 1, '#ffe1a0');
      px(sx2, fy, 1, fh, shade(AMB, -0.15));
      const rx = sx2 + 1;
      px(rx, fy, half - 1, fh, PERI);                                 // PERSEVERE
      px(rx, fy, half - 1, 1, PERIL);
      px(rx + half - 2, fy + 1, 1, fh - 2, shade(PERI, -0.28));
      px(rx, fy + fh - 1, half - 1, 1, shade(PERI, -0.35));
      for (let i = 0; i < 5; i++) px(rx + 1 + i * 2, fy + 2, 1, 2, PERIL);        // PERSEVERE ticks (kept)
      px(rx + 3, fy + 3, 1, 1, '#5a64b8'); px(rx + 7, fy + 3, 1, 1, '#5a64b8');
      const sc = fy + Math.floor((kit.now / (on ? 140 : 240)) % fh);      // drifting scanline (kept)
      glow(lx, sc, half - 1, 2, '#fff', 0.10); glow(rx, sc, half - 1, 2, '#fff', 0.10);
      // magnetic chrome puck on the PERSEVERE side (kept) — catch is a shade, never a white speck
      const pcx = rx + half - 4, pcy = fy + fh - 3;
      kit.ctx.globalAlpha = 0.30; px(pcx - 1, pcy + 2, 4, 1, '#000'); kit.ctx.globalAlpha = 1;
      px(pcx, pcy, 3, 2, '#c8ccd6'); px(pcx, pcy, 3, 1, '#eef0f6'); px(pcx, pcy + 1, 3, 1, '#8a8e98');
      px(pcx, pcy, 1, 1, shade('#eef0f6', 0.4));
      // pulsing seam LED (kept) — now with falloff, and the two fields wash the board's frame in their own colours
      const pulse = Math.max(0, Math.sin(kit.now / (on ? 420 : 700)));
      bloom(sx2, fy + Math.floor(fh / 2), 1, 2, AMB, 0.25 + 0.55 * pulse);
      if (pulse > 0.6) px(sx2, fy + Math.floor(fh / 2), 1, 1, '#ffe1a0');
      bloom(lx, fy, half - 1, fh, ROSE, 0.10); bloom(rx, fy, half - 1, fh, PERI, 0.10);
      spill(x + 3, y + 2, half - 1, ROSE, on ? 0.18 : 0.11, 4);       // each half spills its OWN colour down the tray
      spill(rx, y + 2, half - 1, PERI, on ? 0.18 : 0.11, 4);
    };
    F.war_threatcore = (x, y, w, h, f) => {   // v4 THREAT CORE (1x2) — a segmented LEVEL METER, not another light slot
      // Paired against bridge_dispatch_pylon this is the family's hardest read: both are 1x2 columns. They are
      // separated on the axis of their light — the pylon is ONE continuous VERTICAL bar; this is a stack of
      // discrete HORIZONTAL segments climbing bottom-up behind smoked glass, like a threat gauge filling. The
      // body is bulked out to match: an external rib CAGE, a flared foot and an orbit RING on the crown, against
      // the pylon's smooth slim column and single mast. f.work = escalated -> 5 segments lit instead of 3.
      const r = RAMP.gun, ph = (f && f.x) || 0, on = !!(f && f.work);
      const ROSE = '#ff5c7a', ROSEL = '#ffd9e2', AMB = '#ffb84d';
      const hot = on ? 1 : 0.55;
      shadow2(x + 1, y + h - 1, w - 2);
      bloom(x, y + h - 4, w, 3, ROSE, (0.10 + 0.05 * hot) + 0.04 * Math.sin(kit.now / 900));   // floor halo (kept)
      deckPlate(x - 1, y + h - 5, w + 2, 5);
      deckSocket(x + w + 1, y + h - 3, on);
      cable(x + w - 2, y + h - 9, x + w + 2, y + h - 3, 2);
      // FLARED FOOT — wider than the pylon's shoe, so the column reads bottom-heavy
      chamf(x - 2, y + h - 7, w + 4, 4, LINE, 2);
      px(x - 1, y + h - 6, w + 2, 2, r.face); px(x - 1, y + h - 6, w + 2, 1, r.lit);
      keyEdge(x, y + h - 6, w, 1, 0.16);
      px(x - 1, y + h - 4, w + 2, 1, r.ao);
      // slim column body + a cap we look down on
      chamf(x, y - 3, w - 1, h - 4, LINE, 2);
      chamf(x + 1, y - 2, w - 3, h - 6, r.face, 2);
      px(x + 1, y, 1, h - 9, shade(r.face, 0.12)); px(x + w - 3, y, 1, h - 9, r.dk);
      rimEdge(x + w - 3, y + 1, 1, h - 11, 0.22);
      chamf(x, y - 6, w - 1, 4, LINE, 1);
      px(x + 1, y - 5, w - 3, 2, r.top); px(x + 1, y - 5, w - 3, 1, r.sheen); keyEdge(x + 1, y - 5, 4, 1, 0.30);
      px(x + 1, y - 3, w - 3, 1, shade(r.top, -0.24));              // cap lip ties the cap down
      // EXTERNAL CAGE RAILS standing proud of the column on both flanks — the bulk that separates this from the
      // pylon in silhouette. Each rail carries its OWN outline pixel on its outer edge, so bolting the cage on
      // widens the dark silhouette instead of eating it.
      const rTop = y - 1, rH = h - 12;
      px(x - 1, rTop - 1, 2, rH + 2, LINE); px(x + w - 2, rTop - 1, 2, rH + 2, LINE);
      px(x, rTop, 1, rH, shade(r.face, 0.18)); keyEdge(x, rTop, 1, 4, 0.20);       // west rail takes the key
      px(x + w - 2, rTop, 1, rH, r.dk); rimEdge(x + w - 2, rTop, 1, rH, 0.20);       // east rail takes the sky
      for (let j = 0; j < 4; j++) {                                   // cross-ties bolting the rails to the body
        const ry2 = rTop + 1 + j * 4;
        px(x, ry2, 3, 1, shade(r.face, 0.10)); px(x + w - 4, ry2, 3, 1, shade(r.face, 0.10));
        px(x, ry2 + 1, 3, 1, r.ao); px(x + w - 4, ry2 + 1, 3, 1, r.ao);
        px(x, ry2, 1, 1, r.sheen); px(x + w - 2, ry2, 1, 1, r.ao);    // tie bolts
      }
      // SMOKED-GLASS WELL with the 5-segment stack filling bottom-up (kept level behaviour)
      const gx2 = x + 3, gy2 = y, gw2 = w - 6, gh2 = 11;
      px(gx2 - 2, gy2 - 1, gw2 + 4, gh2 + 2, '#0a0b0d');              // heavy glass surround
      inset(gx2 - 1, gy2, gw2 + 2, gh2, '#0d0e10');
      const segs = 5, seglvl = on ? 5 : 3;
      const topAmber = blink(1400);                                   // slow warning loop (kept)
      for (let s = 0; s < segs; s++) {
        const sy3 = gy2 + gh2 - 2 - s * 2;
        if (s < seglvl) {
          const isTop = s === seglvl - 1;
          const col = (isTop && topAmber) ? AMB : ROSE;
          px(gx2, sy3, gw2, 1, col);
          px(gx2, sy3, 2, 1, shade(col, 0.16));                     // west-lit segment edge
          bloom(gx2, sy3, gw2, 1, col, isTop ? 0.30 : 0.16);          // each SEGMENT blooms on its own
        } else {
          px(gx2, sy3, gw2, 1, '#16171a');                            // unlit segments still visible behind glass
          px(gx2, sy3, 1, 1, '#1f2124');
        }
      }
      px(gx2 - 1, gy2, 1, gh2, shade(r.top, 0.10));                 // smoked-glass sheen down the west edge
      rimEdge(gx2 + gw2, gy2, 1, gh2, 0.20);
      scanl(gx2, gy2, gw2, gh2, 0.16);
      spill(x + 1, gy2 + gh2 + 1, w - 3, ROSE, 0.16 + 0.08 * hot, 4); // gauge light pooling down the vents
      // vent slits below the glass (kept)
      for (let v = 0; v < 3; v++) {
        const vy = gy2 + gh2 + 2 + v * 2;
        px(x + 3, vy, w - 6, 1, '#0d0e10');
        px(x + 3, vy + 1, w - 6, 1, shade(r.face, 0.12));
      }
      // CROWN: a real orbit RING with the sweep dot riding it — the pylon's crown is a flat mast head
      const hubx = x + Math.floor(w / 2), huby = y - 8;
      px(hubx - 1, huby, 2, 3, LINE); px(hubx - 1, huby, 1, 3, r.lit);
      kit.ctx.save();
      kit.ctx.strokeStyle = shade(r.top, -0.30); kit.ctx.lineWidth = 1;
      kit.ctx.beginPath(); kit.ctx.ellipse(hubx, huby, 3, 1.4, 0, 0, 6.2832); kit.ctx.stroke();
      kit.ctx.restore();
      const a = kit.now / 600;
      const dx2 = Math.round(Math.cos(a) * 3), dy2 = Math.round(Math.sin(a) * 1.4);
      px(hubx + dx2, huby + dy2, 1, 1, on ? ROSEL : ROSE);
      bloom(hubx + dx2, huby + dy2, 1, 1, ROSE, on ? 0.38 : 0.22);
      px(x + 2, y + h - 10, 1, 1, blink(on ? 500 : 1500, ph) ? AMB : '#33271a');   // arming lamp on the body
    };
    F.pub_publishpress = (x, y, w, h, f) => {
      // PUBLISH PRESS (2x2, blocks:true) — v4. Bolted machinery, and the family register made literal: the
      // PLATEN actually travels. It rides two chrome pistons down onto the heat bed on the fire pulse and lifts
      // off after, and a printed sheet feeds out of the lower slot into the catch tray between strikes. That
      // beats any amount of glow: you can see the thing work. Kept: the 1500ms press cycle, the amber->gold
      // heat bed, the three status LEDs, the steam wisp, and f.work biasing the heat hotter.
      const r = RAMP.steel, on = !!(f && f.work);
      const PER = 1500, ph = (kit.now % PER) / PER;
      const fire = Math.max(0, Math.sin(ph * Math.PI * 2));
      const firing = ph > 0.18 && ph < 0.42;
      const heat = on ? 0.45 + 0.55 * fire : 0.18 + 0.30 * fire;
      shadow2(x + 2, y + h - 1, w - 4);
      deckPlate(x - 1, y + h - 5, w + 2, 5);
      deckSocket(x + w + 1, y + h - 3, on);
      cable(x + w - 3, y + h - 9, x + w + 2, y + h - 3, 2.2);
      // TALL 3/4 casing
      chamf(x, y + 2, w, 17, LINE, 2);
      chamf(x + 1, y + 3, w - 2, 3, r.top, 2);                      // cap
      px(x + 2, y + 3, w - 4, 1, r.sheen); keyEdge(x + 2, y + 3, 8, 1, 0.30);
      px(x + 2, y + 5, w - 4, 1, shade(r.top, -0.22));            // cap front lip
      chamf(x + 1, y + 6, w - 2, 12, r.face, 2);
      px(x + 1, y + 8, 1, 8, shade(r.face, 0.08)); px(x + w - 2, y + 8, 1, 8, r.dk);
      rimEdge(x + w - 2, y + 8, 1, 8, 0.20);
      px(x + 2, y + 18, w - 4, 1, r.ao);
      wear(x + 2, y + 7, w - 4, 10, 4, shade(r.face, -0.12));
      // PRESS THROAT
      inset(x + 3, y + 6, w - 6, 9, '#1a1410');                     // y+6..y+14, inner x+4..x+19 / y+7..y+13
      const bedY = y + 12;
      for (let i = 0; i < 2; i++) {                                 // heat bed, amber->gold up the stack
        const base = i === 0 ? '#ff8a1e' : '#ffc24a';
        px(x + 4, bedY + (1 - i), 16, 1, shade(base, -0.10 + 0.10 * i));
      }
      bloom(x + 4, bedY, 16, 2, '#ffb030', 0.14 + 0.34 * heat);
      px(x + 5, bedY, 14, 1, firing ? '#fff0b0' : '#ffcf66');       // hot core line
      // pistons + travelling platen: rest at y+7, slams to y+10 at full fire
      const platY = y + 7 + Math.round(fire * 3);
      for (const pxx of [x + 4, x + w - 6]) {
        px(pxx, y + 6, 2, platY - y - 6 + 1, '#5a625e');
        px(pxx, y + 6, 1, platY - y - 6 + 1, '#8d958f');
        px(pxx, y + 7, 1, 1, '#c6cdc7');                            // chrome catch on the rod
      }
      px(x + 4, platY, 16, 2, LINE);
      px(x + 4, platY, 16, 1, shade(r.top, 0.12)); keyEdge(x + 5, platY, 7, 1, 0.24);
      px(x + 4, platY + 1, 16, 1, shade('#ff8a1e', -0.55));       // the platen's own hot underside
      if (firing) bloom(x + 5, platY + 1, 14, 1, '#ffb030', 0.20 + 0.30 * fire);
      // stock passing through the throat between platen and bed
      px(x + 4, bedY - 1, 16, 1, firing ? '#e8ece4' : '#c4cabf');
      // OUTPUT SLOT + catch tray — the printed sheet feeds out after each strike
      px(x + 4, y + 15, w - 8, 1, r.ao);
      inset(x + 5, y + 15, w - 10, 2, '#0f1418');
      const out = ph > 0.45 ? Math.min(5, 1 + Math.floor((ph - 0.45) * 11)) : 0;
      if (out > 0) {
        px(x + 6, y + 16, w - 12, out, '#cdd2cc');
        px(x + 6, y + 16, w - 12, 1, '#e6eae4');
        for (let gx2 = 1; gx2 < w - 12; gx2 += 3) px(x + 6 + gx2, y + 17, 1, out - 1, ACC.flow);
        bloom(x + 6, y + 16, w - 12, out, ACC.flow, 0.10);
      }
      chamf(x + 3, y + h - 5, w - 6, 3, LINE, 1);                   // catch tray the sheet tucks behind
      px(x + 4, y + h - 4, w - 8, 1, shade(r.face, 0.10));
      px(x + 4, y + h - 4, w - 8, 1, r.lit); keyEdge(x + 5, y + h - 4, w - 11, 1, 0.14);
      px(x + 4, y + h - 3, w - 8, 1, r.ao);
      // status LEDs (kept timings) — gold and green only: alert red would claim a failure that has not happened
      px(x + w - 8, y + 17, 1, 1, ACC.work);
      px(x + w - 6, y + 17, 1, 1, blink(750) ? ACC.flow : '#3a3210');
      px(x + w - 4, y + 17, 1, 1, firing ? '#ff9d2e' : '#2a2014');
      if (blink(750)) bloom(x + w - 6, y + 17, 1, 1, ACC.flow, 0.28);
      // STOCK SPOOL on top, web feeding over a drum into the cap — where the paper comes from
      chamf(x + 3, y, w - 6, 4, LINE, 1);
      px(x + 4, y + 1, w - 8, 2, '#33383a'); px(x + 4, y + 1, w - 8, 1, shade('#33383a', 0.26));
      px(x + 4, y + 2, w - 8, 1, '#23272a');
      const spin = Math.floor(kit.now / 120) % 4;
      for (const hx of [x + 4, x + w - 6]) { px(hx, y + 1, 2, 2, '#22262a'); px(hx + (spin & 1), y + 1 + (spin >> 1), 1, 1, '#4d5551'); }
      px(x + 7, y - 8, w - 14, 8, LINE);                            // the roll itself
      px(x + 8, y - 7, w - 16, 6, '#c2c7c0'); px(x + 8, y - 7, w - 16, 1, '#dfe4dc');
      keyEdge(x + 8, y - 7, 4, 1, 0.30);
      for (let i = 0; i < 3; i++) px(x + 8, y - 6 + i * 2, w - 16, 1, shade('#c2c7c0', -0.14));
      px(x + 8 + spin, y - 4, 1, 2, shade('#c2c7c0', -0.34));     // one mark so the roll reads as turning
      px(x + 9, y - 1, w - 18, 2, '#b6bbb4');                       // web running down into the cap
      px(x + 9, y - 1, 1, 2, '#d4d9d2');
      // steam wisp off the sheet on the fire pulse (kept)
      if (firing) {
        const sx2 = x + (w >> 1);
        kit.ctx.save(); kit.ctx.globalAlpha = 0.16 + 0.18 * fire;
        px(sx2, y + 5, 1, 2, '#d8ded6');
        px(sx2 + (blink(220) ? 1 : -1), y + 3, 1, 2, '#d8ded6');
        px(sx2, y + 1, 1, 1, '#d8ded6');
        kit.ctx.restore();
      }
    };
    F.pub_outboundchute = (x, y, w, h, f) => {
      // OUTBOUND CHUTE (1x2, blocks:true) — v4. TALL 3/4 pneumatic column, bolted. The capsule now falls with
      // real ACCELERATION and lands: it eases in down the glass slit, the breech flashes on arrival and the
      // hopper ring recharges behind it. A fall at constant speed reads as a looping texture; a fall that
      // arrives reads as a dispatch. Kept: the ~2s drop cycle, the gold hopper ring, the barcode band.
      // The old SHIP stencil was drawn at 5px monospace from x+4 — ~12px of text on a 12px prop, so it ran off
      // the casing entirely. Replaced with painted chevrons, which are also what actually reads at this width.
      const r = RAMP.steel, on = !!(f && f.work), ph0 = (f && f.x) || 0;
      shadow2(x + 1, y + h - 1, w - 2);
      deckPlate(x - 1, y + h - 5, w + 2, 5);
      deckSocket(x - 3, y + h - 3, on);
      cable(x + 1, y + h - 8, x - 3, y + h - 3, 2);
      // column
      chamf(x - 1, y - 4, w + 2, 23, LINE, 2);
      chamf(x, y - 3, w, 21, r.face, 2);
      px(x, y - 1, 1, 16, shade(r.face, 0.08)); px(x + w - 1, y - 1, 1, 16, r.dk);
      rimEdge(x + w - 1, y - 1, 1, 16, 0.22);
      px(x + 1, y + 17, w - 2, 1, r.ao);
      wear(x + 1, y, w - 2, 12, 4, shade(r.face, -0.12));
      // flared hopper mouth — juts 2px proud of the column so the silhouette steps
      chamf(x - 3, y - 11, w + 6, 8, LINE, 2);
      px(x - 2, y - 10, w + 4, 4, r.top); px(x - 2, y - 10, w + 4, 1, r.sheen);
      keyEdge(x - 1, y - 10, 6, 1, 0.30);
      px(x - 2, y - 9, 1, 3, r.lit); px(x + w + 1, y - 9, 1, 3, r.dk);
      rimEdge(x + w + 1, y - 9, 1, 3, 0.22);
      px(x - 1, y - 6, w + 2, 1, shade(r.top, -0.34));            // flare underside
      inset(x + 1, y - 9, w - 2, 3, '#0d100c');                     // dark throat
      const dropT = (kit.now / (on ? 1500 : 2100)) % 1;
      const charge = dropT > 0.55 ? (dropT - 0.55) / 0.45 : 0;      // the ring recharges after each dispatch
      const ring = 0.20 + 0.55 * charge;
      px(x + 1, y - 9, w - 2, 1, shade(ACC.flow, charge > 0.5 ? 0.1 : -0.4));
      bloom(x + 1, y - 9, w - 2, 1, ACC.flow, ring);
      spill(x + 1, y - 5, w - 2, ACC.flow, ring * 0.5, 3);
      // GLASS DROP SLIT — the capsule eases in, so the fall has weight
      const sx = x + 3, sw = w - 6, sy = y - 1, sh2 = 14;
      inset(sx, sy, sw, sh2, '#0b0f0c');
      rimEdge(sx + 1, sy, 1, sh2, 0.14);                            // sky bounce on the glass
      kit.ctx.save(); kit.ctx.beginPath(); kit.ctx.rect(sx + 1, sy + 1, sw - 2, sh2 - 2); kit.ctx.clip();
      const fall = dropT < 0.55 ? (dropT / 0.55) * (dropT / 0.55) : 1.2;
      const py2 = sy + 1 + Math.round(fall * (sh2 - 3));
      if (dropT < 0.55) {
        px(sx + 1, py2, 4, 3, '#36424c'); px(sx + 1, py2, 4, 1, '#4d5962');
        px(sx + 1, py2 + 1, 1, 2, '#28323a'); px(sx + 2, py2 + 1, 2, 1, ACC.flow);   // tape strip
        if (dropT > 0.25) px(sx + 1, py2 - 2, 4, 1, shade('#36424c', -0.4));       // motion smear at speed
      }
      kit.ctx.restore();
      px(sx, sy, 1, sh2, '#12170f'); px(sx + sw - 1, sy, 1, sh2, '#12170f');
      // BREECH — flashes as the capsule is fired away down the line
      const land = dropT > 0.50 && dropT < 0.62;
      px(x + 1, y + 13, w - 2, 1, land ? '#fff0b8' : shade(ACC.flow, -0.62));
      if (land) { bloom(x + 1, y + 13, w - 2, 1, ACC.flow, 0.42); spill(x, y + 14, w, ACC.flow, 0.22, 3); }
      // chamfered lower barrel: chevrons + barcode band (no text at 12px)
      const by = y + h - 11;
      chamf(x - 1, by, w + 2, 7, LINE, 1);
      px(x, by + 1, w, 5, shade(r.face, -0.10));
      px(x, by + 1, w, 1, r.lit); keyEdge(x + 1, by + 1, w - 3, 1, 0.16);
      px(x, by + 3, w, 1, shade(r.face, -0.38));                  // band seam
      for (let k = 0; k < 2; k++) {                                 // twin down-chevrons, marching on dispatch
        const cvy = by + 1 + k + (land ? 1 : 0);
        px(x + 3, cvy, 1, 1, '#dfe6da'); px(x + 4, cvy + 1, 2, 1, '#dfe6da'); px(x + 6, cvy, 1, 1, '#dfe6da');
      }
      for (let i = 0; i < 8; i++) px(x + 2 + i, by + 5, 1, 1, (U.hash('bc' + i + ph0) % 2) ? '#cdd6cc' : '#161a12');
      for (const rx of [x + 1, x + w - 2]) for (const ry of [y + 1, y + 11]) {
        px(rx, ry, 1, 1, shade(r.top, 0.24)); px(rx, ry + 1, 1, 1, r.ao);
      }
    };
    F.pub_mailpod = (x, y, w, h, f) => {
      // MAIL POD (2x1, blocks:true) — v4. Bolted capsule terminal with two glass bays: WEST is the loaded
      // inbound, EAST is the dispatch. The old prop just blinked a bay empty; now the capsule visibly LEAVES —
      // it streaks up the snorkel tube and off the NE shoulder, which is the whole point of the object and the
      // family's register. Kept: the 2.5s thunk cycle emptying the east bay, the twin indicators, the snorkel.
      const r = RAMP.steel, on = !!(f && f.work), ph = (f && f.x) || 0;
      shadow2(x + 1, y + h - 1, w - 2);
      deckPlate(x - 1, y + 8, w + 2, h - 8);
      deckSocket(x - 3, y + h - 3, on);
      cable(x + 2, y + 7, x - 3, y + h - 3, 2);
      for (const lx of [x + 3, x + w - 6]) {
        px(lx, y + 9, 3, 3, LINE); px(lx, y + 9, 1, 3, r.lit); px(lx + 1, y + 9, 1, 3, r.dk);
        rimEdge(lx + 2, y + 9, 1, 2, 0.16);
      }
      underAO(x + 6, y + 9, w - 12, 2);
      // BOLD capsule silhouette — chamfered dome over a short face
      chamf(x - 1, y - 5, w + 2, 14, LINE, 3);
      chamf(x, y - 4, w, 12, r.face, 3);
      chamf(x + 1, y - 4, w - 2, 5, r.top, 3);                      // dome we look down on
      px(x + 3, y - 4, w - 6, 1, r.sheen); keyEdge(x + 3, y - 4, 8, 1, 0.30);
      px(x + 1, y + 1, w - 2, 1, shade(r.top, -0.20));            // dome lip
      px(x, y + 2, 1, 5, r.lit); px(x + w - 1, y + 2, 1, 5, r.dk);
      rimEdge(x + w - 1, y + 2, 1, 5, 0.22);
      px(x + 1, y + 7, w - 2, 1, r.ao);
      wear(x + 2, y - 3, w - 4, 9, 4, shade(r.face, -0.12));
      seamH(x + 10, y + 2, 4, r.face);                              // centre feed seam between the bays
      // TWIN GLASS BAYS (kept thunk cycle) — west loaded, east dispatching
      const cyc = (kit.now % 2500) / 2500, thunk = cyc < 0.09, gone = cyc < 0.42;
      const cy = y + 2;
      for (let b = 0; b < 2; b++) {
        const bx = b ? x + w - 7 : x + 6, empty = b === 1 && gone;
        inset(bx - 4, cy - 4, 8, 8, '#181e1b');
        px(bx - 3, cy - 3, 6, 6, '#22302c'); px(bx - 3, cy - 3, 6, 1, shade('#22302c', 0.30));
        if (!empty) {
          px(bx - 2, cy - 2, 4, 4, '#56646e'); px(bx - 2, cy - 2, 4, 1, '#6d7b85');
          px(bx - 1, cy - 1, 1, 2, '#28323a');
          px(bx + 1, cy - 1, 1, 2, shade('#56646e', -0.34)); rimEdge(bx + 1, cy - 1, 1, 2, 0.20);
          px(bx - 2, cy + 1, 4, 1, b ? ACC.flow : shade(ACC.data, -0.20));   // routing band
        } else {
          px(bx - 2, cy - 1, 4, 2, '#12180f');
          if (thunk) bloom(bx - 2, cy - 1, 4, 2, ACC.flow, 0.34);   // the breech flash it left behind
        }
        rimEdge(bx - 3, cy - 3, 6, 1, 0.26);                        // sky bounce off the curved glass
        px(bx - 2, cy - 2, 1, 1, shade('#dff4ff', -0.20));
      }
      // SNORKEL — a real pneumatic tube arcing off the NE shoulder, with the capsule streaking up it
      const tube = [];
      for (let i = 0; i <= 9; i++) {
        const t = i / 9;
        tube.push([Math.round(x + w - 6 + t * 8), Math.round(y - 2 - t * 7 - Math.sin(t * Math.PI) * 1.4)]);
      }
      for (let i = 0; i < tube.length; i++) {
        px(tube[i][0], tube[i][1] - 1, 2, 4, LINE);
        px(tube[i][0], tube[i][1], 2, 2, i < 5 ? '#46525a' : '#3a444c');
        px(tube[i][0], tube[i][1], 1, 1, '#6a7882');
      }
      if (gone) {                                                   // the capsule the east bay just fired
        const tt = Math.min(1, cyc / 0.42), i = Math.min(tube.length - 1, Math.floor(tt * tube.length));
        px(tube[i][0], tube[i][1], 2, 2, '#cfe6f2');
        bloom(tube[i][0], tube[i][1], 2, 2, ACC.flow, 0.34 * (1 - tt));
        if (i > 1) px(tube[i - 2][0], tube[i - 2][1], 2, 1, shade(ACC.flow, -0.34));   // trail
      }
      // indicators above each bay (kept: steady cyan-white west, gold blink east)
      px(x + 6, y - 3, 1, 1, '#dff6ff'); bloom(x + 6, y - 3, 1, 1, ACC.data, 0.30);
      const goldOn = blink(620, ph);
      px(x + w - 7, y - 3, 1, 1, goldOn ? ACC.flow : '#28323a');
      if (goldOn) bloom(x + w - 7, y - 3, 1, 1, ACC.flow, 0.34);
      if (on) spill(x + 2, y + 8, w - 4, ACC.flow, 0.16, 3);        // live dispatch washes the deck plate
    };
    F.arc_indexwall = (x, y, w, h, f) => {
      // INDEX WALL (4x1, blocks:FALSE) — v4 REBUILD. Agents walk in front of this, so the stub feet had to go:
      // it is now a SHALLOW wall-hung card index on lugs, casting onto the bulkhead, with no floor contact.
      // 48px gets HIERARCHY along its length instead of one 6x3 grid: labelled drawers west, the backlit index
      // well centre, a lookup readout east. The motion is a RETRIEVAL CARRIAGE that traverses the well, stops
      // over a column and lifts one slip lit — the archive doing its job. Kept: the silver top rail, the
      // one-slip-per-second cyan flip (it is now the slip the carriage pulled), the sweep, both status dots.
      const r = RAMP.gun, ph = (f && f.x) || 0, on = !!(f && f.work);
      const bt = y - 10, bh = 19;                                   // hangs y-10..y+8
      kit.ctx.globalAlpha = 0.20; px(x + 2, bt + 3, w, bh, '#000'); kit.ctx.globalAlpha = 1;
      for (const lx of [x + 6, x + Math.floor(w / 2), x + w - 8]) {
        px(lx, bt - 3, 2, 4, LINE); px(lx, bt - 3, 2, 1, shade(r.top, 0.20));
        rimEdge(lx + 1, bt - 2, 1, 3, 0.18);
      }
      chamf(x - 1, bt - 1, w + 2, bh + 2, LINE, 2);
      chamf(x, bt, w, bh, r.face, 2);
      px(x + 1, bt, w - 2, 1, '#b0b6b2');                           // kept silver top rail
      px(x + 2, bt + 1, w - 4, 1, shade(r.top, 0.16)); keyEdge(x + 2, bt, 14, 1, 0.28);
      px(x, bt + 3, 1, bh - 6, r.lit); px(x + w - 1, bt + 3, 1, bh - 6, r.dk);
      rimEdge(x + w - 1, bt + 3, 1, bh - 6, 0.22);
      px(x + 2, bt + bh - 2, w - 4, 1, shade(r.face, -0.26));
      px(x + 2, bt + bh - 1, w - 4, 1, r.ao);                       // shallow underside, not a floor line
      // WEST — three labelled drawers, shallow: 1px proud, brass pull, card-tops just visible in the middle one
      for (let d = 0; d < 3; d++) {
        const dy = bt + 5 + d * 4, open = d === 1;
        px(x + 2, dy, 13, 3, shade(r.face, open ? 0.10 : 0.02));
        px(x + 2, dy, 13, 1, r.lit); keyEdge(x + 3, dy, 8, 1, 0.14);
        px(x + 2, dy + 2, 13, 1, r.ao);
        px(x + 4, dy + 1, 5, 1, '#9aa29c');                         // label holder
        px(x + 5, dy + 1, 3, 1, shade('#9aa29c', -0.34));
        px(x + 11, dy + 1, 2, 1, '#8a8256');                        // brass pull
        if (open) { px(x + 3, dy - 1, 11, 1, '#b8c0bc'); px(x + 3, dy - 1, 11, 1, shade('#b8c0bc', -0.12)); }
      }
      // CENTRE — backlit index well
      const wx = x + 16, ww = 22, wy = bt + 4, wh = 13;
      inset(wx, wy, ww, wh, '#141a18');
      px(wx + 1, wy + 1, ww - 2, wh - 2, '#0f1614');                // never dead black: the well is lit from behind
      const cols = 6, rows = 3, land = Math.floor(kit.now / 1000), litIdx = land % (cols * rows);
      const litC = litIdx % cols, prevC = ((land - 1 + cols * rows) % (cols * rows)) % cols;
      const tt = Math.min(1, (kit.now % 1000) / 260);                   // the carriage travels, then lifts
      const carX = wx + 2 + Math.round((prevC + (litC - prevC) * tt) * 3);
      for (let rj = 0; rj < rows; rj++) for (let c = 0; c < cols; c++) {
        const cx = wx + 2 + c * 3, idx = rj * cols + c, flip = idx === litIdx && tt >= 1;
        const cy = wy + 2 + rj * 3 - (flip ? 1 : 0);                // the pulled slip stands proud of its file
        const sw = 2 + (U.hash('ix' + idx) % 2);
        px(cx, cy + 3, sw + 1, 1, '#0b110f');                       // slot shadow it came out of
        px(cx, cy, sw + 1, 3, flip ? '#c8f2ff' : '#aab4b0');
        px(cx, cy, sw + 1, 1, flip ? '#e8fbff' : '#c6cec9');
        px(cx, cy + 1, 1, 2, flip ? '#9fe0f2' : shade('#aab4b0', -0.24));
        if (flip) bloom(cx - 1, cy - 1, sw + 3, 5, ACC.data, 0.32);
      }
      // the carriage itself, riding a rail across the top of the well
      px(wx + 1, wy + 1, ww - 2, 1, shade(r.face, -0.44));
      px(carX, wy, 4, 3, LINE); px(carX + 1, wy + 1, 2, 1, shade(r.top, 0.22));
      px(carX + 1, wy + 2, 2, 1, tt >= 1 ? ACC.data : shade(ACC.data, -0.5));
      bloom(carX + 1, wy + 2, 2, 1, ACC.data, tt >= 1 ? 0.30 : 0.14);
      const sweep = wx + 2 + Math.floor((kit.now / (on ? 20 : 34)) % (ww - 5));   // kept 1px query sweep
      glow(sweep, wy + 1, 1, wh - 2, '#cfe0dc', 0.34);
      scanl(wx + 1, wy + 1, ww - 2, wh - 2, 0.16);
      // EAST — lookup readout: the call number ticking over, plus the two kept status dots
      const rx0 = x + 39;
      inset(rx0, wy, 7, wh, '#0a120f');
      for (let j = 0; j < 4; j++) {
        const lw = 1 + ((U.hash('cn' + land + j) % 4));
        px(rx0 + 1, wy + 2 + j * 2, Math.min(lw + 1, 5), 1, on ? shade(ACC.data, -0.10) : shade(ACC.data, -0.52));
      }
      bloom(rx0 + 1, wy + 2, 5, 7, ACC.data, on ? 0.14 : 0.07);
      px(rx0 + 1, wy + wh - 2, 1, 1, ACC.flow);                     // kept steady amber
      bloom(rx0 + 1, wy + wh - 2, 1, 1, ACC.flow, 0.30);
      px(rx0 + 5, wy + wh - 2, 1, 1, blink(700, ph) ? '#dfe6e2' : '#3a423e');   // kept blinking silver
      wear(x + 2, bt + 2, w - 4, bh - 4, 5, shade(r.face, -0.10));
    };
    F.arc_microfiche = (x, y, w, h, f) => {
      // MICROFICHE (2x1, blocks:true) — v4. Bolted reader desk. The reels are now ASYMMETRIC — a fat feed reel
      // west, a lean take-up east — and they notch in OPPOSITE directions, so the film has a readable direction
      // of travel instead of two identical discs twitching. The frame in the viewport steps sideways with each
      // advance and the flash-scan runs across it. Kept: the 2.2s notch cycle, the advancing flicker, f.work
      // driving the lamp brighter, the engraved label plate, and the ready-LED timings.
      const r = RAMP.gun, ph = (f && f.x) || 0;
      const step = Math.floor(kit.now / 2200), advancing = (kit.now % 2200) < 260, lit = !!(f && f.work);
      shadow2(x + 1, y + h - 1, w - 2);
      deckPlate(x - 1, y + 8, w + 2, h - 8);
      deckSocket(x + w + 1, y + h - 3, lit);
      cable(x + w - 2, y + 7, x + w + 2, y + h - 3, 2.2);
      for (const lx of [x + 2, x + w - 5]) {
        px(lx, y + 9, 3, 3, LINE); px(lx, y + 9, 1, 3, r.lit); px(lx + 1, y + 9, 1, 3, r.dk);
        rimEdge(lx + 2, y + 9, 1, 2, 0.16);
      }
      underAO(x + 5, y + 9, w - 10, 2);
      // short front face with the engraved silver label plate (kept)
      rr(x - 1, y + 4, w + 2, 6, LINE);
      px(x, y + 5, w, 3, r.face);
      px(x, y + 5, w, 1, r.lit); keyEdge(x + 1, y + 5, w - 3, 1, 0.15);
      px(x, y + 7, w, 1, r.ao);
      px(x + 6, y + 6, w - 13, 1, '#adb3b0'); px(x + 6, y + 6, w - 13, 1, shade('#adb3b0', 0.10));
      for (let i = 0; i < w - 16; i += 3) px(x + 8 + i, y + 6, 2, 1, '#63676a');   // engraved text
      rimEdge(x + w - 7, y + 6, 1, 1, 0.24);
      // desk slab
      chamf(x - 1, y - 1, w + 2, 7, LINE, 2);
      chamf(x, y, w, 5, r.top, 2);
      px(x + 2, y, w - 4, 1, r.sheen); keyEdge(x + 2, y, 8, 1, 0.28);
      px(x, y + 2, 1, 2, r.lit); px(x + w - 1, y + 2, 1, 2, r.dk);
      rimEdge(x + w - 1, y + 2, 1, 2, 0.20);
      px(x + 2, y + 4, w - 4, 1, shade(r.top, -0.18));
      wear(x + 1, y + 1, w - 2, 4, 3, shade(r.top, -0.10));
      dial(x + w - 5, y + 1, r.top, kit.now / 1100 + ph);               // focus knob on the desk
      // reader housing standing on the slab, with a HOOD shading the glass
      chamf(x + 1, y - 12, w - 2, 13, LINE, 2);
      chamf(x + 2, y - 11, w - 4, 11, r.face, 2);
      px(x + 3, y - 11, w - 6, 1, r.top); keyEdge(x + 3, y - 11, 7, 1, 0.26);
      px(x + 2, y - 9, 1, 8, shade(r.face, 0.08)); px(x + w - 3, y - 9, 1, 8, r.dk);
      rimEdge(x + w - 3, y - 9, 1, 8, 0.22);
      px(x + 3, y, w - 6, 1, r.ao);                                 // housing AO onto the slab
      // FROSTED VIEWPORT under a jutting hood
      const vx = x + 9, vy = y - 8, vw = 6, vh = 7;
      px(vx - 2, vy - 2, vw + 4, 2, LINE); px(vx - 1, vy - 2, vw + 2, 1, shade(r.top, 0.14));
      keyEdge(vx - 1, vy - 2, 4, 1, 0.24);
      px(vx - 1, vy - 1, vw + 2, 1, r.ao);                          // the hood's shadow across the glass top
      inset(vx - 1, vy, vw + 2, vh, '#2f3b39');
      const base = lit ? 0.36 : 0.15;
      const flk = advancing ? 0.16 * Math.abs(flick(70)) : 0.05 * Math.sin(kit.now / 500);
      px(vx, vy + 1, vw, vh - 2, lit ? '#5d706d' : '#394644');      // lamp field, never a black hole
      const fx = vx + (step % 3);                                   // the document frame steps sideways
      px(fx, vy + 1, 4, vh - 2, lit ? '#c2d0cf' : '#8e9a99');
      for (let j = 0; j < 3; j++) px(fx + 1, vy + 2 + j * 2, 1 + (U.hash('mf' + step + j) % 3), 1, lit ? '#4a5654' : '#5f6a68');
      if (advancing) px(vx, vy + 1 + (step % (vh - 2)), vw, 1, '#eef6f5');
      bloom(vx, vy + 1, vw, vh - 2, '#cfe0de', base + flk);
      spill(vx - 1, vy + vh, vw + 2, '#cfe0de', lit ? 0.16 : 0.07, 3);
      // ASYMMETRIC reels — fat feed west, lean take-up east, notching opposite ways
      const ry = y - 5;
      for (let b = 0; b < 2; b++) {
        const cx = b ? x + w - 5 : x + 5, rad = b ? 2 : 3, o = (b ? -step : step) & 3;
        px(cx - rad, ry - rad, rad * 2, rad * 2, '#666c6c');
        px(cx - rad + 1, ry - rad + 1, rad * 2 - 2, rad * 2 - 2, '#98a09f');
        px(cx - rad + 1, ry - rad + 1, rad * 2 - 2, 1, shade('#98a09f', 0.22));
        rimEdge(cx + rad - 1, ry - rad + 1, 1, rad * 2 - 2, 0.22);
        if (o === 0) px(cx - rad + 1, ry, rad * 2 - 2, 1, '#d6dada');
        else if (o === 1) px(cx, ry - rad + 1, 1, rad * 2 - 2, '#d6dada');
        else if (o === 2) { px(cx - 1, ry - 1, 1, 1, '#d6dada'); px(cx + 1, ry + 1, 1, 1, '#d6dada'); }
        else { px(cx + 1, ry - 1, 1, 1, '#d6dada'); px(cx - 1, ry + 1, 1, 1, '#d6dada'); }
        px(cx, ry, 1, 1, '#454b4b');
      }
      // film threaded across the housing crown, upper strand bright as it pulls
      px(x + 7, ry - 4, w - 14, 1, advancing ? '#e4e8e8' : '#b0b6b6');
      for (let i = 0; i < w - 14; i += 2) px(x + 7 + i, ry - 4, 1, 1, shade('#b0b6b6', -0.40));   // sprocket holes
      px(x + 7, ry + 3, w - 14, 1, shade('#b0b6b6', -0.26));      // slack lower strand
      const on2 = lit ? blink(900, ph) : blink(2600, ph);           // kept ready-LED timings
      px(x + w - 5, y - 10, 1, 1, on2 ? ACC.work : '#16302a');
      if (on2) bloom(x + w - 5, y - 10, 1, 1, ACC.work, 0.34);
    };
  }
  const parts = root.PropSpritesParts || (root.PropSpritesParts = {});
  parts.rooms = register;
  if (typeof module !== 'undefined' && module.exports && typeof require === 'function') module.exports = register;
})(typeof globalThis !== 'undefined' ? globalThis : this);
