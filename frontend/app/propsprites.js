/* STARNET — propsprites.js : the canonical PROP (furniture) art + catalog.

   v7's sprites.js drew ~85 furniture pieces as detailed PROCEDURAL pixel art — outlined
   casings, 2–3 tone shading, contact shadows, and animated emissive bits (a TV cycling
   channels, console LEDs blinking, screens that light when worked). Tiles are 12px in both
   v7 and gen, so the art ports 1:1 with no rescaling.

   This module is the single source of truth for props:
     - CATALOG  — every placeable prop: id, label, category, default tile footprint, flags
                  (animated, blocks-walk). Drives the builder palette AND the model defaults.
     - F{}      — the procedural draw functions, ported verbatim from v7 (id ↔ F key).
     - draw(f, work) — blit one prop. f = {t, x, y, w, h} in LOCAL tile coords (the bake frame),
                  exactly like world.js's existing F_desk pass. Call setCtx()/setNow() per frame.

   Props ANIMATE, so they are drawn per-frame OVER the static StationBake base and UNDER the
   lightmap (so they're lit) — never baked. Depends only on the global `U` (util.js) + a 2D ctx.
   Headless-safe: requiring the module does nothing until setCtx() is called. */
'use strict';

const PropSprites = (() => {
  const TILE = 12;
  // The industrial remaster changes authored materials and construction, never world units.
  const remasterStyle = () => typeof IndustrialTextures !== 'undefined' &&
    typeof IndustrialTextures.isRemaster === 'function' && IndustrialTextures.isRemaster();
  const ARMOR = { ink:'#171a1b', ao:'#111515', dk:'#262b2b', face:'#3d4240', top:'#565b54', mid:'#4a514a', lit:'#777a68', hi:'#a19d7d', sheen:'#8a8870', spec:'#aaa182' };
  const CHASSIS = { ink:'#101616', ao:'#090f10', dk:'#1b2425', face:'#2c3838', top:'#45514e', mid:'#3c4844', lit:'#626d5e', hi:'#8b8f72', sheen:'#777e64', spec:'#999c7c' };
  const UPHOLSTERY = { ink:'#171c1c', ao:'#111818', dk:'#222c2c', face:'#374343', top:'#4c5956', mid:'#434f4d', lit:'#606b62', hi:'#7a8272', sheen:'#707966', spec:'#838975' };
  // Getters retain each classic ramp exactly and make asynchronous pack readiness safe.
  const styledRamp = (classic, remaster) => new Proxy(classic, {
    get(target, key) { return remasterStyle() && Object.prototype.hasOwnProperty.call(remaster, key) ? remaster[key] : target[key]; }
  });
  /* MOUNT GEOMETRY — how far above the floor line every table's top plane sits. A prop whose catalog
     row says mount:'surface' is drawn shifted up by exactly this, which is why all tables MUST agree
     on it (see the TABLES section). One constant, no per-table lookup. */
  const SURFACE_RISE = 8;
  let ctx = null, now = 0;
  /* STILL READOUT (world.js STILL VERDICT, 2026-10-21): when the props drawn since clockBegin() next change on the CLOCK,
     allocation-free, so a still floor is redrawn at the still pace only while every prop on screen shows nothing new.
     clockNext() <= the frame's now: something drawn is moving — a native draw (its art runs on its own clock, so every
     native draw that is not frozen counts: unsure is motion), a remaster / projection overlay that moves, a tool-fire surge;
     a later value: the next phase edge of a stepped one (an occupied screen's beam, a motion strip, a sleeper's quilt);
     Infinity: everything drawn is static art, alpha-only glow or frozen (reduced motion). A draw with the clock frozen
     (now = 0: shadow silhouettes) never counts. The world resets it at the top of each scene pass and reads it after.
     AMBIENT PROP ART (Andrew, 2026-11-22: "Starnet feels quite slow … I barely have anything even running"). His idle
     station burned ~1.9 cores: a dozen props whose art loops on its own clock (wall screens, the TV, a lava lamp,
     incubators, a steam vent, coffee machines, the arcade a crewmate plays) each read as motion, so the floor never went
     still and was redrawn whole at the full pace forever. A prop's own art loop with no harness signal behind it is
     AMBIENT, like the star twinkle: drawn at its true phase on every still frame (30/s), it reports to ambientAt and never
     holds the floor at the motion pace. What stays MOTION is what the harness says is happening on it: a lit workstation,
     the OUTBOX flare, a lit bay (work that is not only a crewmate's leisure use), activity heat, a progress strip, a
     filter's scan, a tool-fire / connector / workbench pulse (o.fired), and the surge below. ambientNext() is a readout. */
  let clockAt = Infinity, ambientAt = Infinity, drawClock = Infinity, drawWrapped = false;
  // a native draw that hands its whole body to IndustrialTextures (a workstation, a chair, a crate, bridge furniture) knows its
  // clock exactly: it says so here (nativeIs), and draw() / the remaster fallback use that instead of "native = motion"
  let nativeClock = NaN;
  const nativeIs = t => { nativeClock = t; };
  const itWorkstationClock = () => (IndustrialTextures.workstationNext ? IndustrialTextures.workstationNext() : now);
  function clockBegin() { clockAt = Infinity; ambientAt = Infinity; }
  function clockNext() { return clockAt; }
  function ambientNext() { return ambientAt; }
  function noteClock(t) { if (now > 0 && !buildingShadowSilhouette && t < clockAt) clockAt = t; }
  function noteAmbient(t) { if (now > 0 && !buildingShadowSilhouette && t < ambientAt) ambientAt = t; }
  // a drawn prop carries a harness signal: its art changing is what the harness is doing, so it is motion (AMBIENT PROP ART)
  const propSignal = (f, o) => !!((o.work && !(f && f.leisureUse)) || o.heat > 0 || o.prog != null || o.scanning || o.fired);
  // what the remaster just drew reports for itself (PropRemaster.lastChange); a build without the readout is motion
  const remasterClock = () => (typeof PropRemaster !== 'undefined' && PropRemaster.lastChange ? PropRemaster.lastChange() : now);

  /* ============ v13 LOCAL COLOUR — one knob over every pixel a prop paints ============
     MEASURED, not guessed (gal/shot.mjs, 29 lounge/decor props on a live seeded station): the
     catalog's MEAN AUTHORED CHROMA is 28/255, and the render pipeline (ambient plate + room cut +
     CRT scan/fade/vig) delivers only **54%** of it to the screen — mean rendered chroma 15. The
     plants are the extreme: monstera authors 44 and renders 8. That is why a room full of props
     whose source really does carry warm oak, brass, deep red and teal still reads as grey-green mud.
     Lifting the LIGHT is a real but bounded lever and it costs brightness that is already dialled
     (ambient 0.82 → 0.55 only recovers 54% → 66%), so the rest has to come from the art's own chroma.

     `CHROMA` scales the SATURATION of every colour a prop paints, holding hue and value exactly.
     Hue and value are what the silhouette and the lighting logic are built on; saturation is the one
     axis with no structural job, which is why it can be a knob at all.
     ⛔ THE TEAL TRAP IS REAL (2026-08-16): amplifying the chroma of a hue that is merely a LITTLE
     cool turns a grey casing green/teal on a warm deck. So the ceiling is hue-dependent — warm local
     colour (wood, brass, terracotta, fabric) is allowed to go saturated, cool machinery is held near
     grey. Machinery is *supposed* to be grey; the defect is a prop with no saturated element at all.
     ⛔ Already-saturated colour is LEFT ALONE (emissives, ACC leds, screen phosphor): boosting a
     colour that is already doing its job only clips it. */
  let CHROMA = 2.6;                                 // 1 = shipped art, untouched · 2.6 = the LOCAL COLOUR candidate
  const CHROMA_SKIP = 0.45;                         // authored saturation at/above this is already local colour
  const _cboost = new Map();
  const chromaOf = (c) => {
    if (remasterStyle() || CHROMA === 1 || typeof c !== 'string' || c.length !== 7 || c[0] !== '#') return c;
    const hit = _cboost.get(c); if (hit !== undefined) return hit;
    const hsl = _toHsl(c), h = hsl[0], s = hsl[1], l = hsl[2];
    let out = c;
    // near-black is CONTOUR (LINE/ink) and near-white is a spec catch — both carry no local colour
    if (s > 0.001 && s < CHROMA_SKIP && l > 0.055 && l < 0.93) {
      const deg = h * 360;
      const warm = deg < 62 || deg > 328;            // wood / brass / terracotta / warm fabric
      const cap = warm ? 0.52 : 0.20;                // cool machinery stays honestly grey (no teal cast)
      out = _toHex(h, Math.min(cap, s * CHROMA), l);
    }
    _cboost.set(c, out);
    return out;
  };


  /* ================= HUE-SHIFTED SHADING FOR PROPS (2026-09-03 polish) =================
     Every prop derives its bevels, insets, sheens and shadows from a few base tones through U.shade,
     which lerps to white or black — so a desk's shadow side was the same hue with less light, and its
     highlight the same hue washed grey. Painted pixel art hue-shifts: shadow travels cool (toward
     blue-violet) and gains saturation; light travels warm (toward yellow) and thins. This is the same
     helper the station bake uses, at exactly U.shade's lightness, so every tone relationship the
     props were authored on survives; only the colour of the step changes. Cached per (hex, f). */
  const HUE = { darkTo: 250, darkRot: 34, darkSat: 0.18, lightTo: 50, lightRot: 26, lightSat: 0.08 };
  const _shadeCache = new Map();
  const _hsl = (r, g, b) => {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
    if (mx === mn) return [0, 0, l];
    const d = mx - mn, sat = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    let h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h / 6, sat, l];
  };
  const _rgb = (h, sat, l) => {
    if (sat <= 0) { const v = Math.round(l * 255); return [v, v, v]; }
    const q = l < 0.5 ? l * (1 + sat) : l + sat - l * sat, p = 2 * l - q;
    const f = t => { t = ((t % 1) + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
    return [Math.round(f(h + 1 / 3) * 255), Math.round(f(h) * 255), Math.round(f(h - 1 / 3) * 255)];
  };
  function shade(hex, f) {
    if (remasterStyle()) return U.shade(hex, f * 0.88);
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
      let h = hsl[1] < 0.02 ? to : hsl[0] * 360, sat = hsl[1] < 0.02 ? 0 : hsl[1];
      const d = ((to - h + 540) % 360) - 180;
      h += Math.max(-cap, Math.min(cap, d));
      sat = Math.max(0, Math.min(1, sat + (dark ? amt * HUE.darkSat : -amt * HUE.lightSat) * (hsl[1] < 0.02 ? 0.5 : 1)));
      const c = _rgb(((h % 360) + 360) % 360 / 360, sat, l);
      out = '#' + ((1 << 24) | (c[0] << 16) | (c[1] << 8) | c[2]).toString(16).slice(1);
    } else {
      out = '#' + ((1 << 24) | (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b)).toString(16).slice(1);
    }
    if (_shadeCache.size > 20000) _shadeCache.clear();
    _shadeCache.set(key, out);
    return out;
  }

  /* ================= OWN-HUE OUTLINES (2026-09-03 polish) =================
     Every prop ringed itself in the one universal LINE (#161d22), a near-black soot that Andrew called
     out on the dish ("LESS black on the edges") and the prop-art recipe forbids: the outline is a dark
     tint of the object's OWN hue. The F.* functions cannot be re-authored one by one for this, so the
     outline is resolved at the primitive: the first frame a prop type draws, px() tallies the hues it
     paints (skipping the line itself, near-black and near-white), and from then on every LINE pixel of
     that type paints in an ink derived from its dominant hue at L 0.11. A grey machine stays grey-ink;
     a teal couch gets a teal-black edge. Cached per catalog id, so it costs one frame of counting. */
  const _ink = new Map();            // prop id -> ink hex
  let _inkTally = null;              // { id, h: Float64Array(12), s: number }
  const inkFor = id => remasterStyle() ? ARMOR.ink : (_ink.get(id) || LINE);
  const inkKey = id => (remasterStyle() ? 'remaster:' : '') + id;
  function inkBegin(id) { const key=inkKey(id); if (!_ink.has(key)) _inkTally = { id:key, bins: new Float64Array(12), n: 0 }; }
  function inkNote(c) {
    if (!_inkTally || typeof c !== 'string' || c.length !== 7 || c === LINE) return;
    const nn = parseInt(c.slice(1), 16);
    const [h, sat, l] = _hsl((nn >> 16) & 255, (nn >> 8) & 255, nn & 255);
    if (l < 0.10 || l > 0.90 || sat < 0.12) return;
    _inkTally.bins[Math.floor(h * 12) % 12] += sat; _inkTally.n++;
  }
  function inkEnd() {
    const t = _inkTally; _inkTally = null;
    if (!t) return;
    let best = -1, bi = 0;
    for (let i = 0; i < 12; i++) if (t.bins[i] > best) { best = t.bins[i]; bi = i; }
    if (t.n < 4 || best <= 0) { _ink.set(t.id, LINE); return; }
    const c = _rgb((bi + 0.5) / 12, 0.42, 0.11);
    _ink.set(t.id, '#' + ((1 << 24) | (c[0] << 16) | (c[1] << 8) | c[2]).toString(16).slice(1));
  }

  /* ---- core primitives (verbatim from v7 sprites.js) ---- */
  /* px is the ONE primitive nearly every prop's fill routes through, which is what lets a MIRRORED
     view re-light itself from a single hook: a horizontal flip moves a prop's lit west facets onto
     its shade side, so while MIRROR is set px re-maps the few DIRECTIONAL tones to their partner
     (LSWAP, below the ramps). Nothing sets MIRROR except a deliberately mirrored draw.
     ORDER MATTERS: the mirror swap picks a DIFFERENT AUTHORED tone, then the chroma dial grades
     whatever tone was picked — grading first would hand LSWAP a colour that is not in its table. */
  // Only decorative electronics adopt the bridge's cyan/amber vocabulary.
  // Functional LEDs, status colors, natural pigments and upholstery are excluded.
  const DECOR_ELECTRONICS = new Set(('bridge_tacscreen bridge_dispatch_pylon bridge_orderqueue war_pivotpanel war_threatcore wartable chartwall bigscreen screens ticker holotable treasury_pnl_holo research_corelens research_trendpillar arcade arcade2 pinball djbooth lavalamp plasmaglobe holopet crt_pile').split(' '));
  const AGED_LIGHT_MATERIAL = new Set(['whiteboard','research_papers','bookstack','bunk','bookshelf']);
  const remasterPaintCache = new Map();
  function remasterPaint(id,c) {
    if(!remasterStyle() || typeof c!=='string' || !/^#[0-9a-f]{6}$/i.test(c))return c;
    const electronics=DECOR_ELECTRONICS.has(id), aged=AGED_LIGHT_MATERIAL.has(id);
    if(!electronics&&!aged)return c;
    const key=(electronics?'e':'p')+c, hit=remasterPaintCache.get(key);if(hit)return hit;
    const [h,sat,l]=_toHsl(c),deg=h*360;
    let out=c;
    if(electronics&&sat>.18&&l>.075&&((deg>=260&&deg<=355)||deg<14))
      out=_toHex(190/360,Math.min(.48,sat*.65),Math.min(.69,l*.83));
    else if(electronics&&sat>.18&&deg>=20&&deg<=65&&l>.16)
      out=_toHex(40/360,Math.min(.45,sat*.7),Math.min(.63,l*.87));
    else if(aged&&sat<.3&&l>.62)out=_toHex(43/360,.13,Math.min(.78,l*.83));
    remasterPaintCache.set(key,out);return out;
  }
  let _curId = null;
  const px = (x, y, w, h, c) => { if (_inkTally) inkNote(c); if (c === LINE && _curId) c = inkFor(_curId); ctx.fillStyle = chromaOf(remasterPaint(_curId,(MIRROR && LSWAP[c]) || c)); ctx.fillRect(x, y, w, h); };
  const blink = (period, phase) => ((now / period + (phase || 0)) % 1) < 0.5;
  const flick = (period, phase) => Math.sin(now / period + (phase || 0) * 7);
  const scrCols = ['#62ff9e', '#3fd07c', '#7adfb0', '#2fa863'];
  // Workstations west of world zero carry a negative x phase. JS remainder keeps the dividend's sign, so during
  // the first seconds after launch the old expression indexed scrCols[-N] and handed undefined to shade().
  // That exception killed REFIT's first animation frame; enough uptime (or DONE + reopen) made the phase positive
  // and the floor mysteriously returned. Normalize the index into [0,n) for every world coordinate and uptime.
  const scr = (ph) => {
    const i = Math.floor(now / 700 + (ph || 0)), n = scrCols.length;
    const colors = remasterStyle() ? ['#4097a5', '#51acb8', '#68bac2', '#358795'] : scrCols;
    return colors[((i % n) + n) % n];
  };

  /* ---- furniture micro-helpers (verbatim from v7 sprites.js FURNITURE block) ---- */
  const sh = (x, y, w) => { ctx.globalAlpha = 0.22; px(x, y, w, 2, '#000'); ctx.globalAlpha = 1; };
  const glow = (x, y, w, h, c, a) => { ctx.globalAlpha = a; px(x, y, w, h, c); ctx.globalAlpha = 1; };
  // Surface marks are authored BEFORE controls and fittings, so screens stay clean.
  // Short directional strokes read as machining; broad untouched fields carry the form.
  const machined = (x, y, w, h, c) => {
    if (remasterStyle()) {
      if (w < 7 || h < 3) return;
      // Authoritative gunmetal grain belongs on casing planes, before their
      // hardware. This is the sole shared hook: box/bevel must not stamp it twice.
      const metal=c===ARMOR.face||c===ARMOR.top||c===CHASSIS.face||c===CHASSIS.top;
      if(metal&&typeof IndustrialTextures.propPanel==='function') {
        ctx.save();
        try { IndustrialTextures.propPanel(ctx,x,y,w,h,c); } catch (_) { /* optional material; keep native art */ }
        finally { ctx.restore(); }
      }
      // Captive service panels, layered stringers and worn fasteners, all tied to
      // the housing's geometry. Fine detail stays inside the broad casing planes.
      px(x+1,y+1,w-2,.5,shade(c,.24));
      px(x+1,y+h-1,w-2,.5,shade(c,-.38));
      for(let xx=x+4;xx<x+w-2;xx+=7){
        px(xx,y+1,.5,h-2,shade(c,-.38));px(xx+.5,y+1,.5,h-2,shade(c,.10));
        px(xx-1,y+1,.5,.5,'#8b7950');px(xx-1,y+h-2,.5,.5,'#5d563a');
      }
      if(w>=14&&h>=8){
        const bx=x+w-7,by=y+h-6;
        px(bx,by,5,4,shade(c,-.50));
        for(let yy=0;yy<3;yy++){px(bx+1,by+yy,3,.5,shade(c,.24));}
        px(x+2,y+2,3,1,shade(c,-.3));px(x+2,y+2,2,.5,'#88724a');
      }
      return;
    }
    if (w < 7 || h < 3) return;
    px(x + 1, y + 1, Math.max(2, Math.floor(w * 0.42)), 1, shade(c, 0.055));
    if (h >= 6) {
      px(x + Math.floor(w * 0.48), y + h - 2, Math.max(2, Math.floor(w * 0.32)), 1, shade(c, -0.085));
      px(x + 1, y + h - 2, 1, 1, shade(c, -0.28));
      px(x + 1, y + h - 3, 1, 1, shade(c, 0.16));
    }
    if (w >= 14 && h >= 8) {
      const sx = x + w - 4;
      px(sx, y + 2, 1, h - 4, shade(c, -0.22));
      px(sx + 1, y + 2, 1, h - 4, shade(c, 0.075));
      px(x + 2, y + 2, 2, 1, shade(c, 0.18));
      // A gasketed access leaf, with a short captive latch, on larger castings.
      const pw = Math.min(8, w - 8), ph = Math.min(5, h - 4);
      px(x + 3, y + 2, pw, ph, shade(c, -0.12));
      px(x + 3, y + 2, pw, 1, shade(c, -0.30));
      px(x + 3, y + ph + 1, pw, 1, shade(c, 0.10));
      px(x + pw + 1, y + 3, 1, 2, shade(c, -0.38));
      px(x + pw, y + 3, 1, 1, shade(c, 0.22));
    }
  };
  const box = (x, y, w, h, c) => {              // outlined, shaded casing — 2026-09-03: own-hue outline (LINE resolves to the prop's ink), two-step bevels
    if (remasterStyle()) {
      // Armored casting: inset body, doubled structural lip, fastened corners.
      chamf(x-1,y-1,w+2,h+2,LINE,1);
      px(x,y,w,h,c);px(x,y,w,1,shade(c,.30));
      px(x,y+1,1,h-2,shade(c,.15));px(x+w-1,y+1,1,h-1,shade(c,-.38));
      px(x+1,y+h-2,w-2,1,shade(c,-.20));px(x,y+h-1,w,1,shade(c,-.50));
      if(w>=7&&h>=5){
        px(x+2,y+2,w-4,h-4,shade(c,-.12));
        for(const xx of [x+1,x+w-2])for(const yy of [y+1,y+h-2]){
          px(xx,yy,.5,.5,'#a08a5e');px(xx+.5,yy+.5,.5,.5,shade(c,-.50));
        }
      }
      return;
    }
    px(x - 1, y - 1, w + 2, h + 2, LINE);
    px(x, y, w, h, c);
    px(x, y, w, 1, shade(c, 0.36));                                  // lit top edge
    if (h > 5) px(x, y + 1, w, 1, shade(c, 0.14));                   // its falloff
    px(x, y + h - 1, w, 1, shade(c, -0.5));                          // shaded bottom edge
    if (h > 5) px(x, y + h - 2, w, 1, shade(c, -0.22));              // its rise
    px(x + w - 1, y + 1, 1, h - 2, shade(c, -0.30));                 // shade side
    px(x, y + 1, 1, h - 2, shade(c, 0.14));                          // lit side
  };
  const inset = (x, y, w, h, c) => {            // recessed panel / screen
    px(x, y, w, h, shade(c, -0.6));
    px(x + 1, y + 1, w - 2, h - 2, c);
    px(x + 1, y + 1, w - 2, 1, shade(c, -0.3));
  };
  const bevel = (x, y, w, h, c) => {
    if (remasterStyle()) { box(x, y, w, h, c); machined(x+1,y+1,w-2,h-2,c); return; }            // box + inner 3-tone face
    box(x, y, w, h, c);
    px(x + 1, y + 1, w - 2, h - 2, shade(c, 0.10));
    px(x + 1, y + 1, w - 2, 1, shade(c, 0.30));
    px(x + 1, y + 2, 1, h - 4, shade(c, 0.18));
    px(x + w - 2, y + 2, 1, h - 4, shade(c, -0.18));
    px(x + 1, y + h - 2, w - 2, 1, shade(c, -0.32));
  };
  const seamH = (x, y, w, c) => {
    if (remasterStyle()) { px(x,y,w,1,shade(c,-.55));px(x,y+1,w,.5,'#726244'); return; }               // recessed panel seam (shadow+catch)
    px(x, y, w, 1, shade(c, -0.45));
    px(x, y + 1, w, 1, shade(c, 0.14));
  };
  const rivets = (x, y, w, h, lc, dc) => {      // 4 corner rivets, lit top / dark base
    px(x, y, 1, 1, lc); px(x + w - 1, y, 1, 1, lc);
    px(x, y + h - 1, 1, 1, dc); px(x + w - 1, y + h - 1, 1, 1, dc);
  };
  const wear = (x, y, w, h, n, c) => {
    // Edge wear remains deterministic and subordinate to the panel structure.
    if (w < 4 || h < 4) return;
    for (let i = 0; i < n; i++) {
      const hx = U.hash('w' + x + ',' + y + ',' + i);
      // `>>>`, not `>>`: U.hash returns a UINT32, and the signed shift makes any hash >= 2^31 negative.
      // JS `%` keeps that sign, so ~2/3 of specks landed ABOVE the rect instead of inside it — visible
      // as stray pixels floating off a prop's top edge. Ported from v7 with the bug; caught 2026-07-24.
      px(x + 1 + (hx % (w - 2)), y + 1 + ((hx >>> 5) % (h - 2)), 1 + (hx % 2), 1, c);
    }
  };
  const scanl = (x, y, w, h, a) => {
    if (remasterStyle()) a *= .60;            // fine subdued CRT scanlines
    ctx.globalAlpha = a;
    for (let j = 1; j < h; j += 2) px(x, y + j, w, 1, '#000');
    ctx.globalAlpha = 1;
  };

  /* ============ v2 OBLIQUE KIT ============
     One projection law for every prop, matching the station bake (walls = lit TOP band +
     a south-facing FACE): a prop's footprint bottom edge IS its floor contact line; the
     body is drawn as a foreshortened TOP surface + a vertical FRONT face + legs/base that
     touch the floor, under one light (high + slightly west, like the walls). Bodies use
     the shared ramps below; color identity lives in ACCENTS + emissives, not casings. */
  /* Universal silhouette outline. LIGHTENED from #06090c (2026-08-17): at near-black it read as soot
     and every prop looked like a sticker cut out and laid on the deck — most visible on the TV, the
     side table and the pool table. The edge is KEPT, just lifted off pure black to the same tint the
     glow-up props already use, so the whole catalog reads as one room. */
  const LINE = '#161d22';                        // universal silhouette outline
  /* casings are toned DOWN ~15% (sheen rows 20%) from the authoring values so props sit inside the
     station's dim CRT lighting instead of popping against it — a locked pre-merge call. Emissives
     and ACC accents keep full brightness; only the body ramps dim. */
  const dim = (c, k) => {   // module-load-safe darken (U isn't defined under a bare Node require)
    k = k || -0.15;
    const n = parseInt(c.slice(1), 16);
    const r = Math.round(((n >> 16) & 255) * (1 + k)), g = Math.round(((n >> 8) & 255) * (1 + k)), b = Math.round((n & 255) * (1 + k));
    return '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
  };
  const RAMP = {
    steel: styledRamp({ top: dim('#4a5862'), face: dim('#39454d'), lit: dim('#5f6f7a'), sheen: dim('#7a8b95', -0.2), dk: dim('#242e35'), ao: dim('#12181d') }, ARMOR),
    gun:   styledRamp({ top: dim('#3c4a44'), face: dim('#2e3a36'), lit: dim('#4e5e56'), sheen: dim('#68796f', -0.2), dk: dim('#1d2723'), ao: dim('#0f1512') }, CHASSIS),
    fabric:styledRamp({ top: dim('#46565f'), face: dim('#39464e'), lit: dim('#5a6b75'), sheen: dim('#70828c', -0.2), dk: dim('#28323a'), ao: dim('#141b20') }, UPHOLSTERY),
  };
  /* ============ v12 MATERIAL — the same hue, the WHOLE value range ============
     Measured, not guessed. The crew sprites (assets.js, the art this station already ships and is
     judged against) run a 218-of-255 luma spread. Every prop in this file runs RAMP.steel, whose
     BRIGHTEST stop — `sheen` — is luma 110. So a prop's entire range lives in the bottom 43% of the
     scale, and the near-black LINE it is outlined with has nothing bright to contour. That is why a
     prop reads flat next to an agent: not the outline (already #06090c), not the colour count
     (props carry 61 distinct colours to the crew's 44), but the CEILING.

     MX keeps a material's HUE exactly where it is — steel stays blue-grey steel — and re-spaces its
     VALUES across the crew's range. Chroma RISES into the lights instead of washing toward white,
     because a real surface shows its colour where the light lands; U.shade lerps toward pure white
     and desaturates exactly there, which is the second half of the same flatness. */
  const _toHsl = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    if (!d) return [0, 0, l];
    const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    const h = mx === r ? ((g - b) / d + (g < b ? 6 : 0)) : mx === g ? ((b - r) / d + 2) : ((r - g) / d + 4);
    return [h / 6, s, l];
  };
  const _toHex = (h, s, l) => {
    if (s <= 0) { const v = Math.round(l * 255); return '#' + ((1 << 24) | (v << 16) | (v << 8) | v).toString(16).slice(1); }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    const f = (t) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
    const r = Math.round(f(h + 1 / 3) * 255), g = Math.round(f(h) * 255), b = Math.round(f(h - 1 / 3) * 255);
    return '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
  };
  /* Eight stops off one base. `cs` scales chroma (machinery stays honestly grey — the defect was
     never that steel is grey, it is that steel had no highlights; saturated LOCAL colour is carried
     by accent materials, the way Starbound puts a grey hull under coloured panels and brass). */
  const MX = (base, cs) => {
    const hs = _toHsl(base), h = hs[0], s = Math.max(hs[1], 0.02), k = (cs == null ? 1 : cs);
    const L = [0.085, 0.150, 0.235, 0.330, 0.440, 0.560, 0.680, 0.800];
    const S = [1.30, 1.20, 1.12, 1.16, 1.24, 1.28, 1.20, 0.98];
    const st = L.map((l, i) => _toHex(h, Math.min(0.90, s * S[i] * k), l));
    /* ⛔ THE OUTLINE IS A DARK TINT OF THE OBJECT'S OWN HUE, NEVER NEAR-BLACK. A universal #06090c
       contour rings every prop in soot: it reads as a sticker cut out and pasted on the deck, and it
       is the single loudest "cheap" signal in the catalog. `ink` is the material's own colour taken
       down to L 0.13 with its chroma INTACT, which is how a Terraria prop separates from its ground —
       by being darker and MORE saturated at the edge, not by being black. */
    const ink = _toHex(h, Math.min(0.92, s * 1.45 * k), 0.130);
    return { ink: ink, ao: st[0], dk: st[1], face: st[2], top: st[3], mid: st[4], lit: st[5], hi: st[6], sheen: st[7], spec: st[7] };
  };
  /* The v12 material bench. Hues are LIFTED FROM THE SHIPPED PROPS so colour identity is preserved:
     STEEL is RAMP.steel's own #4a5862, GUN is RAMP.gun's #3c4a44. The accents are the saturated
     local colour the catalog never had — used as trim and panels, never as a whole body. */
  const MAT = {
    steel: styledRamp(MX('#4a5862', 1.55), ARMOR),   // the catalog's blue-grey machine steel, full range
    gun:   styledRamp(MX('#3c4a44', 1.55), CHASSIS),   // the console family's green-grey
    brass: MX('#a8873f', 1.25),   // fittings, wheel spokes, bolt heads
    amber: MX('#c07a2a', 1.15),   // warm panel trim / hazard bands
    slate: styledRamp(MX('#2b333a', 1.30), CHASSIS),   // dark bezels, recessed wells
    /* the couch/soft-furnishing blue-grey, lifted straight from the shipped RAMP.fabric base so the
       lounge keeps the colour it already had. Chroma is left LOW on purpose — this material is meant
       to sit quietly in the room, and the couch is a five-tile mass. */
    fabric: styledRamp(MX('#46565f', 1.00), UPHOLSTERY),  // upholstery — the catalog's own blue-grey
    /* ⛔ A WARM BROWN SEAT READS AS WOOD, AND A WOODEN CHAIR HAS NO PLACE ON THIS STATION.
       ⛔ LIGHT SILVER, AND NOT VIA MX (2026-08-16, Andrew's call — the teal is gone entirely).
       This is authored by hand rather than built from MX because MX anchors `face` at L 0.235, and
       `face` is the chair's dominant surface: any base colour run through it comes out DARK, which is
       exactly the failure the teal was papering over. The stops below are shifted bodily into the
       light half so the upholstery sits at L~0.58 and the crown at L~0.87 — light grey, deliberately
       short of white, so it still takes shading instead of blowing out.
       ⛔ SEPARATION IS BY VALUE, NOT HUE. A dark graphite chair landed on the desk's own mid band and
       vanished, which is what sent this to teal in the first place. Sitting ABOVE the desk's band
       solves it the other way round, and keeps the station monochrome.
       ⛔ `ink` STAYS DARK. It is the contour; lifting it with the rest would erase the silhouette. */
    seat: { ink: '#333a3f', ao: '#454d52', dk: '#5b6469', face: '#8f989e', top: '#9ea7ad',
            mid: '#adb6bb', lit: '#bdc5ca', hi: '#ccd3d7', sheen: '#dae0e3', spec: '#dae0e3' },
  };
  const ACC = { work: '#41ff8a', data: '#4ad9ff', flow: '#ffd34a', lounge: '#ff6ad5', mem: '#b44aff', alert: '#ff4a3d' };
  /* ---- v12 surface kit: the Starbound-grade marks, each riding the value structure ---- */
  // a bolt/rivet head: lit crown + dark seat. TWO pixels, but it is the two that make metal read.
  const boltH = (bx, by, r2) => { px(bx, by, 1, 1, r2.hi); px(bx, by + 1, 1, 1, r2.ao); };
  // a panel seam: dark groove with a lit lip ABOVE it (light falls from the north in this station)
  const seamLit = (sx, sy, sw2, r2) => { px(sx, sy, sw2, 1, r2.ao); px(sx, sy - 1, sw2, 1, r2.mid); };
  const seamLitV = (sx, sy, sh2, r2) => { px(sx, sy, 1, sh2, r2.ao); px(sx - 1, sy, 1, sh2, r2.mid); };
  // brushed grain that RIDES the row it lands on instead of replacing it with a fixed tint
  const grain = (gx, gy, gw2, gh2, r2, seed) => {
    if (remasterStyle()) {
      for(let j=1;j<gh2;j+=3)for(let i=2;i<gw2;i+=6){
        const n=U.hash('alloy'+(gx+i)+','+(gy+j)+','+(seed||0));
        if(n%3===0)px(gx+i,gy+j,1,.5,r2.dk);
        else if(n%5===0)px(gx+i,gy+j,.5,.5,r2.mid);
      }
      return;
    }
    for (let j = 0; j < gh2; j++) for (let i = 0; i < gw2; i++) {
      const n = Math.sin((gx + i) * 12.9898 + (gy + j) * 78.233 + (seed || 0)) * 43758.5453;
      const t = n - Math.floor(n);
      if (t > 0.86) px(gx + i, gy + j, 1, 1, r2.mid);
      else if (t < 0.10) px(gx + i, gy + j, 1, 1, r2.face);
    }
  };
  // a louvre/vent stack with real depth: dark slot, lit sill under it
  const louvre = (lx, ly, lw2, n, r2) => {
    for (let i = 0; i < n; i++) { px(lx, ly + i * 2, lw2, 1, r2.ao); px(lx, ly + i * 2 + 1, lw2, 1, r2.mid); }
  };
  // worn edge: chip the top-lit lip so the object has been USED (kept sparse — noise is not wear)
  const chip = (cx2, cy2, cw2, r2, seed) => {
    if (remasterStyle()) {
      for(let i=2;i<cw2-1;i+=5)if(U.hash('edge'+cx2+','+i+','+(seed||0))%3!==0){
        px(cx2+i,cy2,1,.5,r2.dk);px(cx2+i+.5,cy2+.5,.5,.5,'#8d774d');
      }
      return;
    }
    for (let i = 0; i < cw2; i++) {
      const n = Math.sin((cx2 + i) * 45.164 + (seed || 0)) * 21631.7;
      if (n - Math.floor(n) > 0.82) px(cx2 + i, cy2, 1, 1, r2.dk);
    }
  };
  let buildingShadowSilhouette = false;
  const shadow2 = (x, y, w) => {                 // soft 2-step contact shadow ON the floor line y
    if (buildingShadowSilhouette) return; // contact belongs on the deck, never inside a projected silhouette
    const alpha = ctx.globalAlpha;
    ctx.globalAlpha = alpha * 0.09; px(x - 1, y - 1, w + 3, 4, '#000');
    ctx.globalAlpha = alpha * 0.18; px(x, y, w, 2, '#000');
    ctx.globalAlpha = alpha * 0.26; px(x + 1, y, Math.max(1, w - 2), 1, '#000');
    ctx.globalAlpha = alpha;
  };
  const topFace = (x, y, w, d, r) => {           // foreshortened top surface, back edge catches light
    px(x - 1, y - 1, w + 2, d + 1, LINE);
    px(x, y, w, d, r.top);
    if (r !== MAT.fabric && r !== MAT.seat && r !== RAMP.fabric) machined(x + 1, y + 1, w - 2, d - 2, r.top);
    px(x, y, w, 1, r.sheen);
    px(x, y + 1, 5, 1, shade(r.sheen, 0.12));  // west-biased sheen streak
    px(x, y + 1, 1, d - 1, r.lit);
    px(x + w - 1, y + 1, 1, d - 1, r.dk);
    px(x, y + d - 1, w, 1, shade(r.top, -0.16)); // front lip of the top
  };
  const frontFace = (x, y, w, fh, r) => {        // vertical south face under a top surface
    px(x - 1, y, w + 2, fh + 1, LINE);
    px(x, y, w, fh, r.face);
    if (r !== MAT.fabric && r !== MAT.seat && r !== RAMP.fabric) machined(x + 1, y + 1, w - 2, fh - 2, r.face);
    px(x, y, w, 1, r.lit);                       // catch under the lip
    px(x, y + 1, 1, fh - 1, shade(r.face, 0.08));
    px(x + w - 1, y + 1, 1, fh - 1, r.dk);
    if (fh > 4) px(x, y + fh - 2, w, 1, shade(r.face, -0.16));   // the AO's rise (2026-09-03 polish)
    px(x, y + fh - 1, w, 1, r.ao);               // floor-line ambient occlusion
  };
  const leg = (x, y, lh, r) => {                 // one 2px leg: lit west column, dark east, foot pad
    px(x - 1, y, 4, lh, LINE);
    px(x, y, 1, lh, r.lit); px(x + 1, y, 1, lh, r.dk);
    px(x, y + lh - 1, 2, 1, r.ao);
    ctx.globalAlpha = 0.30; px(x - 1, y + lh, 4, 1, '#000'); ctx.globalAlpha = 1;
  };
  const underAO = (x, y, w, h2) => {             // shade the open gap under furniture
    ctx.globalAlpha = 0.20; px(x, y, w, h2, '#000'); ctx.globalAlpha = 1;
  };
  /* The locked style law (2026-07-01): projection MIX — low furniture is TOP-BIAS OBLIQUE
     (big visible top, short face, ~10px rise: Pokemon/Zelda), naturally tall props are TALL 3/4
     (full height, may briefly occlude an agent: y-sort handles it). SYSTEMS props read as
     machinery BOLTED to the deck (baseplate + floor cable socket); decor/lounge is freestanding.
     Silhouettes are BOLD — rounded/oval/trapezoid/chamfered, never plain boxes. */
  const rr = (x, y, w, h, c) => {                // rounded rect: 1px corner cuts kill the boxiness
    px(x + 1, y, w - 2, 1, c); px(x, y + 1, w, h - 2, c); px(x + 1, y + h - 1, w - 2, 1, c);
  };
  const deckPlate = (x, y, w, h2) => {
    if (remasterStyle()) {
      if (w < 4 || h2 < 2) return;
      rr(x,y,w,h2,CHASSIS.ink);px(x+1,y,w-2,1,CHASSIS.top);
      px(x+1,y+1,w-2,Math.max(1,h2-2),CHASSIS.face);
      for(let xx=x+2;xx<x+w-2;xx+=5){px(xx,y,.5,.5,'#9b8053');px(xx,y+h2-1,2,.5,'#6d5d3b');}
      px(x+2,y+h2-1,w-4,.5,CHASSIS.dk);return;
    }           // bolted-to-deck mounting plate under a SYSTEMS prop
    if (w < 4 || h2 < 2) return;
    rr(x, y, w, h2, '#10161a');
    px(x + 1, y, w - 2, 1, '#34434c');           // exposed chamfer
    if (h2 >= 4) {
      px(x + 2, y + 1, w - 4, h2 - 2, '#1c272e');
      px(x + 2, y + h2 - 2, w - 4, 1, '#080f15'); // inset rubber isolation pad
      for (const bx of [x+2,x+w-4]) {
        px(bx,y+1,2,2,'#0b1218');
        px(bx,y+1,2,1,'#566672');
        px(bx+1,y+2,1,1,'#26333d');
      }
    }
    px(x + 1, y + h2 - 1, w - 2, 1, '#080e14'); // grounded underside
    px(x + 1, y + h2 - 1, 2, 1, '#8a7434'); px(x + w - 3, y + h2 - 1, 2, 1, '#8a7434');

  };
  const deckSocket = (x, y, live) => {           // floor conduit socket a machine's cable runs into
    px(x, y, 2, 1, '#0e1418');                   // conduit
    px(x + 2, y - 1, 2, 2, '#1a232a');           // socket box
    px(x + 3, y, 1, 1, live ? ACC.work : '#16302a');
  };

  /* ============ v4 MATERIAL KIT (2026-07-24) ============
     v3 locked PROJECTION and SILHOUETTE and is NOT reopened here. v4 only fixes what v3 left flat —
     MATERIAL and LIGHT — so footprints, the oblique law, and the bolted-to-deck language all stand:
       (1) TWO-TONE LIGHT. A prop lit by one white lamp reads flat no matter how many tones its ramp
           has. Real metal takes a WARM key off the station's ceiling strips (high + west) on its lit
           edges and a COOL sky bounce on its shade edges. keyEdge/rimEdge are 1px washes that add
           that split on top of the existing ramp instead of replacing it.
       (2) FALLOFF EMISSIVES. glow() stamps one flat alpha rect, which reads as a translucent sticker.
           bloom() lays 3 nested rings so light actually falls off, and spill() runs light DOWN a
           surface from an emitter above it (a screen pooling onto a tabletop).
       (3) BOLDER SILHOUETTE. rr() cuts 1px corners — at 12px tiles that still reads as a lozenge.
           chamf() cuts k px (default 2) so a body can be genuinely chamfered, and cable() hangs a
           real sagging line, which is the cheapest way to break a boxy outline. */
  const KEY = '#ffe0b0';                         // warm key — the station's ceiling strips, west-biased
  const SKY = '#7fb4d8';                         // cool sky bounce — fills the shade side
  const keyEdge = (x, y, w, h, a) => { ctx.globalAlpha = a == null ? 0.22 : a; px(x, y, w, h, KEY); ctx.globalAlpha = 1; };
  const rimEdge = (x, y, w, h, a) => { ctx.globalAlpha = a == null ? 0.24 : a; px(x, y, w, h, SKY); ctx.globalAlpha = 1; };

  // Equipment finish: cold rolled steel with a satin face and a bright machined edge.
  // Scoped to workstation/capability bodies; upholstery and decorative furniture keep their ramps.
  const EQUIPMENT = styledRamp({ ink:'#26313b', ao:'#111922', dk:'#29343e', face:'#475560', top:'#647580', mid:'#7b8c95', lit:'#a6b5bc', hi:'#c9d4d7', sheen:'#dde5e5', spec:'#dde5e5' }, ARMOR);
  const INSTRUMENT = styledRamp({ ink:'#1b242e', ao:'#0e141c', dk:'#222f3b', face:'#33434e', top:'#4b5d69', mid:'#697f8b', lit:'#8fa4af', hi:'#b5c6cd', sheen:'#d2dfe3', spec:'#d2dfe3' }, CHASSIS);
  const panelFinish = (x,y,w,h,r) => {
    if (remasterStyle()) {
      if(w<5||h<3)return;
      px(x,y,w,h,r.ao);px(x+1,y+1,w-2,h-2,r.face);
      px(x,y,w,.5,r.lit);px(x+w-1,y+1,1,h-1,r.dk);
      px(x,y+h-1,w,1,r.ink);machined(x+1,y+1,w-2,h-2,r.face);
      if(w>=9&&h>=5){for(const xx of [x+1,x+w-2]){px(xx,y+1,.5,.5,'#9b8559');px(xx,y+h-2,.5,.5,'#6f6247');}}
      return;
    }
    if(w<5||h<3)return;
    px(x,y,w,h,r.face);
    px(x,y,w,1,r.mid); px(x,y+1,Math.max(2,Math.floor(w*.6)),1,r.top);
    // A short machined catch, rather than a bright stripe across the whole panel.
    px(x+1,y,Math.min(3,w-3),1,r.lit);
    px(x+w-1,y+1,1,h-1,r.dk); px(x,y+h-1,w,1,r.ao);
    if(h>5){px(x+1,y+2,1,h-4,r.top);px(x+2,y+h-3,Math.min(4,w-3),1,r.dk);}
    if (w >= 9 && h >= 8) {
      // Recessed ventilation with a metal lip; the surrounding face stays satin.
      const vx=x+w-5, vy=y+h-5;
      px(vx-1,vy-1,4,4,r.ao);
      for(let j=0;j<2;j++){px(vx,vy+j*2,3,1,r.dk);px(vx,vy+j*2-1,2,1,r.top);}
      px(x+3,y+h-2,2,1,r.mid); // engraved service index, never a status light
    }
  };
  const captiveBolt = (x,y,r) => {if(remasterStyle()){px(x,y,1,1,r.ao);px(x,y,.5,.5,'#a08757');px(x+.5,y+.5,.5,.5,r.dk);return;}px(x,y,2,2,r.ao);px(x,y,2,1,r.lit);px(x+1,y+1,1,1,r.dk);};
  const equipmentApron = (x,y,w,r) => {
    if(remasterStyle()){
      px(x,y,w,3,r.ink);px(x+1,y,w-2,2,r.face);
      px(x+2,y,w-4,.5,r.lit);px(x+Math.floor(w/2)-2,y+1,4,1,r.ao);
      for(let xx=x+2;xx<x+w-2;xx+=4){px(xx,y+2,2,.5,'#877143');px(xx,y+1,.5,.5,r.top);}
      return;
    }
    px(x,y,w,3,r.ink);px(x+1,y,w-2,1,r.mid);
    px(x+2,y+1,w-4,1,r.face);
    // Matte isolation gasket beneath the steel fascia; no specular highlight.
    px(x+2,y+2,w-4,1,r.ao);
    for(const dx of [2,w-4]){px(x+dx,y+1,2,1,r.lit);px(x+dx,y+2,2,1,r.dk);}
    const latch=x+Math.floor(w/2)-2;
    px(latch,y+1,4,1,r.ao);
    px(latch+1,y+1,2,1,r.dk); // recessed pull, flanked by the existing fasteners
    if(w>18){px(x+5,y+1,3,1,r.top);px(x+w-8,y+1,2,1,r.dk);}
  };

  /* ============ ORIENTATION ============
     Props were authored facing ONE way — south — because that is what the v3/v4 law bakes in: a
     foreshortened TOP face over a south-facing FRONT face, under ONE fixed light (warm KEY high and
     west, cool SKY rim east). So a facing is NOT a canvas transform in the general case: turning a
     chair 90° would swing its backrest (drawn at y-4, real vertical ELEVATION) out sideways and
     rotate the light with it. Turned views are AUTHORED, one fn per facing (see AUTHORED TURNED
     VIEWS near viewAt).

     Two things ARE derived, and only these:
       DECAL TURN — a prop with no elevation at all (rug, cable run, hazard pad) IS its own top face,
                    so turning its footprint is the correct picture. Exact 90° integer affines keep
                    it pixel-exact.
       MIRROR     — a horizontal flip never changes which way a prop FACES; it swaps handedness,
                    which is what fixes "the lamp is on the wrong side", and it is how a WEST view is
                    derived from an authored EAST one. Geometry mirrors for free; the LIGHT does not,
                    so px() re-maps directional tones through LSWAP.

     LSWAP holds only tones whose meaning is genuinely east/west: each ramp's lit (west) <-> dk
     (east) column, and the warm west KEY <-> the cool east SKY. `sheen` (a NORTH back-edge catch),
     `ao` (downward), `top` and `face` are axis-neutral under a horizontal flip and stay put.
     KNOWN LIMIT: a facet painted as shade(r.face, +k) rather than r.lit is a runtime colour with
     no table entry, so it keeps its original hand — the dominant read (silhouette, top face, front
     face, emissives) is unaffected. Props drawing through raw ctx path ops set fillStyle directly,
     which px() never sees; those are excluded from mirroring (NO_MIRROR) until authored. */
  let MIRROR = false;
  const LSWAP = (() => {
    const m = {};
    const pair = (a, b) => { if (a && b && a !== b) { m[a] = b; m[b] = a; } };
    for (const k in RAMP) pair(RAMP[k].lit, RAMP[k].dk);
    for (const k in MAT) pair(MAT[k].lit, MAT[k].dk);
    pair(EQUIPMENT.lit, EQUIPMENT.dk); pair(INSTRUMENT.lit, INSTRUMENT.dk);
    pair(ARMOR.lit, ARMOR.dk); pair(CHASSIS.lit, CHASSIS.dk); pair(UPHOLSTERY.lit, UPHOLSTERY.dk);
    pair(KEY, SKY);
    return m;
  })();
  const bloom = (x, y, w, h, c, a) => {          // emissive with 3-ring falloff (vs glow's flat rect)
    ctx.globalAlpha = a * 0.28; px(x - 2, y - 2, w + 4, h + 4, c);
    ctx.globalAlpha = a * 0.55; px(x - 1, y - 1, w + 2, h + 2, c);
    ctx.globalAlpha = a;        px(x, y, w, h, c);
    ctx.globalAlpha = 1;
  };
  const spill = (x, y, w, c, a, n) => {          // light pooling DOWN a surface from an emitter above
    n = n || 4;
    for (let i = 0; i < n; i++) {
      const t = 1 - i / n;
      ctx.globalAlpha = a * t * t;
      px(x + i, y + i, w - i * 2, 1, c);
    }
    ctx.globalAlpha = 1;
  };
  const chamf = (x, y, w, h, c, k) => {          // chamfered rect — k px corner cuts (k=2 default)
    k = k == null ? 2 : k;
    for (let j = 0; j < h; j++) {
      const d = Math.min(j, h - 1 - j), i = d < k ? k - d : 0;
      if (w - i * 2 > 0) px(x + i, y + j, w - i * 2, 1, c);
    }
  };
  const cable = (x0, y0, x1, y1, sag, c) => {    // limp sagging cable — breaks a boxy silhouette
    const n = Math.max(2, Math.abs(x1 - x0) + Math.abs(y1 - y0));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      px(Math.round(x0 + (x1 - x0) * t), Math.round(y0 + (y1 - y0) * t + Math.sin(t * Math.PI) * (sag || 0)), 1, 1, c || '#0b1114');
    }
  };
  const knurl = (x, y, w, h, c) => {
    if (remasterStyle()) { px(x,y,w,h,shade(c,-.30));for(let i=0;i<w;i+=2)px(x+i,y,.5,h,shade(c,.17));return; }             // machined grip texture on a dial / handle
    for (let i = 0; i < w; i += 2) px(x + i, y, 1, h, shade(c, -0.32));
  };
  const dial = (x, y, c, ang) => {               // 3x3 control knob with a pointer mark
    px(x, y, 3, 3, LINE); px(x, y, 3, 1, shade(c, 0.20)); px(x + 1, y + 1, 1, 1, shade(c, -0.32));
    const dx = Math.round(Math.cos(ang)), dy = Math.round(Math.sin(ang));
    px(x + 1 + dx, y + 1 + dy, 1, 1, shade(c, 0.44));   // a soft catch, not a white speck (reads as noise)
  };
  const codeRow = (x, y, wmax, seed, c, hot) => {  // one scrolling line of code on a screen
    const k = (seed + Math.floor(now / 380)) % 6;
    const lw = [7, 4, 9, 3, 6, 5][k], ind = [0, 1, 0, 2, 1, 0][k];
    px(x + ind, y, Math.min(lw, wmax - ind), 1, c);
    if (k === 2 || k === 4) px(x + ind, y, 2, 1, hot);   // a keyword token, brighter
  };

  /* ============ FURNITURE (ported verbatim from v7 sprites.js) ============ */
  const F = {};


  /* THE SAME SEAT, FACING RIGHT — shipped as its OWN catalog entry rather than as a flip you have to
     know about (Andrew: "ship them as 2 separate props to keep it easy"). It is not a second drawing:
     it is F.recliner under the same integer mirror the orientation system uses, so the two can never
     drift apart, and px()'s LSWAP re-lights it — the warm key stays high-west where the ceiling strip
     actually is, instead of riding the furniture round. */
  const mirrorTile = (x, y, w, fn) => {
    ctx.save();
    ctx.translate(x, y); ctx.translate(w, 0); ctx.scale(-1, 1); ctx.translate(-x, -y);
    const was = MIRROR; MIRROR = true;
    try { fn(); } finally { MIRROR = was; ctx.restore(); }
  };

  /* THE SEAT LINE, per profile seat: px below the tile's top row where the near arm starts, i.e. the
     row a body sitting in this chair has to be BEHIND. drawSeatFront clips to it. Both entries are the
     same drawing, so both are step (6)'s `y + 3` — a horizontal mirror cannot move a horizontal band. */
  const RECLINER_FRONT_Y = { recliner: 3, recliner_r: 3 };

  /* ============ THE AIMED SET (2026-08-17) ============
     Three props whose whole identity is that they POINT somewhere: a telescope raking at the sky, a
     camera looking off-frame, a bench with its rack at one end. Each ships as a LEFT and a RIGHT
     entry (Andrew's rule from the recliner: two props beat a hidden gesture), and the right one is
     the left one under `mirrorV` — one drawing, two catalog rows, no drift.
     ⛔ THE DIAGONAL IS THE PROP. A telescope drawn upright is a water heater and a camera drawn
        square-on is a microwave; the tube and the lens must break the outline on the way out. */
  const mirrorV = (fn) => (x, y, w, h, f) => {
    ctx.save();
    ctx.translate(x, y); ctx.translate(w, 0); ctx.scale(-1, 1); ctx.translate(-x, -y);
    const was = MIRROR; MIRROR = true;
    try { fn(x, y, w, h, f); } finally { MIRROR = was; ctx.restore(); }
  };

  /* Shared drawing kit handed to every painter domain module (propsprites-{work,furniture,decor,rooms}.js).
     Live mutable frame state (ctx, now) is exposed via getters so painters NEVER capture stale handles. */
  const kit = {
    get ctx() { return ctx; },
    get now() { return now; },
    TILE, SURFACE_RISE, LINE, KEY, SKY, RAMP, MAT, ACC,
    EQUIPMENT, INSTRUMENT, ARMOR, CHASSIS, UPHOLSTERY,
    px, blink, flick, scr, sh, glow, machined, box, inset, bevel, seamH, rivets, wear, scanl, shade, dim,
    boltH, seamLit, seamLitV, grain, louvre, chip, shadow2, topFace, frontFace, leg, underAO, rr,
    deckPlate, deckSocket, keyEdge, rimEdge, panelFinish, captiveBolt, equipmentApron,
    bloom, spill, chamf, cable, knurl, dial, codeRow,
    lineInk(col){ if (_inkTally) inkNote(col); return chromaOf(remasterPaint(_curId,col)); },
    remasterStyle, nativeIs, itWorkstationClock, mirrorTile, mirrorV,
    bunkQuilt: null,
  };

  /* Register all painter domain modules: browser/VM loads them into globalThis.PropSpritesParts before
     this file; bare Node require() pulls each sibling module directly. */
  const _partsRoot = typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : {});
  const _parts = _partsRoot.PropSpritesParts || {};
  const _loadPart = (name, rel) => {
    if (typeof _parts[name] === 'function') return _parts[name];
    if (typeof require === 'function' && typeof module !== 'undefined') return require(rel);
    return null;
  };
  for (const [name, rel] of [
    ['work', './propsprites-work.js'],
    ['furniture', './propsprites-furniture.js'],
    ['decor', './propsprites-decor.js'],
    ['rooms', './propsprites-rooms.js'],
  ]) {
    const reg = _loadPart(name, rel);
    if (typeof reg === 'function') reg(F, kit);
  }


  // These audited idle sprites have only discrete lamp states. Retain their exact
  // art instead of submitting hundreds of unchanged paint commands per frame.
  // Working props and live overlays still paint normally; shadows need raw art.
  function cacheIdleArt(id, state) {
    const paint=F[id], frames=new Map();
    F[id]=(x,y,w,h,f)=>{
      if ((typeof IndustrialTextures !== 'undefined' && IndustrialTextures.enabled() && (id === 'desk' || id === 'desk2')) ||
          (f && f.work) || buildingShadowSilhouette || !_ink.has(inkKey(id)) || typeof document === 'undefined' ||
          (document.fonts && document.fonts.status !== 'loaded')) return paint(x,y,w,h,f);
      const key=JSON.stringify([x,y,w,h,!!MIRROR,CHROMA,state(f||{}),
        typeof IndustrialTextures !== 'undefined' && IndustrialTextures.enabled(), remasterStyle()]);
      let image=frames.get(key);
      if (!image) {
        image=document.createElement('canvas');image.width=w+24;image.height=h+32;
        const g=image.getContext('2d');if(!g)return paint(x,y,w,h,f);
        const previous=ctx;
        try {ctx=g;g.imageSmoothingEnabled=false;g.translate(12-x,16-y);paint(x,y,w,h,f);}
        finally {ctx=previous;}
        if(frames.size>=256)frames.clear();
        frames.set(key,image);
        if(image.addEventListener)image.addEventListener('contextlost',()=>frames.delete(key),{once:true});
      }
      const smooth=ctx.imageSmoothingEnabled;
      ctx.imageSmoothingEnabled=false;
      try {ctx.drawImage(image,x-12,y-16);} finally {ctx.imageSmoothingEnabled=smooth;}
    };
  }
  cacheIdleArt('bay',f=>[f.agentId,f.dockName,blink(700),blink(1500)]);
  cacheIdleArt('desk',f=>blink(1600,f.x||0));
  cacheIdleArt('desk2',()=>0);
  cacheIdleArt('plant',()=>0);


  /* ============ CATALOG — every placeable prop ============
     id        — F key (the draw fn) AND the model's prop.t
     label     — palette button text
     cat       — palette group
     w,h       — default footprint in tiles
     animated  — has a per-frame emissive accent (informational)
     blocks    — occupies its footprint tiles for pathfinding (agents route around)
     use       — OPTIONAL leisure descriptor {kind, sit, approach}: marks a prop an idle
                 agent can lounge at (couch/tv/arcade/…). world.js derives the approach
                 tile via propanchor.js; sit=true seats the agent, approach biases the side. */
  /* short Fallout-style blurbs for the hover card (functional props). Reused where the effect is identical. */
  // Command-deck scenery stays in DECOR: these screens depict navigation art,
  // not harness telemetry. Existing workstations still own agent assignments.
  const bridgeFurniture = (name, fallback) => (x, y, w, h, f) => {
    if (typeof IndustrialTextures !== 'undefined' && IndustrialTextures.furniture(ctx, name, x, y, w, h)) return nativeIs(Infinity);
    fallback(x, y, w, h, f);
  };
  F.bridge_consolebank = bridgeFurniture('console-bank', F.consoleL);
  F.bridge_tacticaltable = bridgeFurniture('tactical-table', F.wartable);
  F.bridge_equipmentbay = bridgeFurniture('equipment-bay', F.rack);
  F.bridge_deckperimeter = bridgeFurniture('deck-perimeter', (x, y, w, h, f) => {
    // Classic fallback is the existing floor paint confined to a narrow ring.
    ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.rect(x + 2, y + 2, w - 4, h - 4); ctx.clip('evenodd');
    try { F.hazardpad(x, y, w, h, f); } finally { ctx.restore(); }
  });

  const D_WS = 'WORKSTATION — assign an agent here and it walks over and sits to work whenever it gets a task.';
  const D_FILES = 'CAPABILITY — gives the agent in this room file access (read & write its own files).';
  const D_WEB = 'CAPABILITY — gives the agent in this room web access (live search & fetch).';
  const D_MEM = 'CAPABILITY — gives the agent in this room long-term memory AND its skill library (a notebook it recalls facts from, and where it saves & reloads reusable skills).';

  /* CATALOG is split into two TIERS for the builder palette (shown as ⚙ SYSTEMS / ✦ DECOR):
       functional — SYSTEMS: props that DO something (place · assign · wire into real workflows)
       cosmetic   — DECOR: looks only (decoration, atmosphere, leisure)
     `tier` + `cat` drive the palette grouping; `seat:true` marks an agent-assignable workstation;
     `desc` is the hover-card blurb. None of this is read by the routing/capability backend (it keys on prop.t).

     THE MOUNT AXIS (three states — worldmodel.js checkProp enforces them):
       surface: true    this prop IS a table; other props may stand on it.
       mount:'surface'  this prop REQUIRES a table (it has no business on bare deck).
       stack: true      this prop MAY stand on a table, and is equally at home on the deck.
     stack was added 2026-07-29 because only the two mount:'surface' props could ever be placed on a
     table — a mug, a plant or a stack of printouts hit OVERLAP — so tables read as unusable. What
     earns the flag is what the ART DRAWS, never the name: an object whose contact is its own base
     (mug, pot, papers, tote, speaker cab) stacks; anything that draws legs, a stand or a deckPlate
     is floor furniture and does not (arc_microfiche is a reader DESK, comms_inbox is bolted down,
     tank/monstera are explicitly floor pieces). Every prop function anchors to its footprint bottom,
     so a stacked prop needs no art change — draw() lifts the whole origin by SURFACE_RISE. */
  // Authored projections, not spun fronts, advertised only by a loaded remaster; the desk has NO north view (DeskSeats).
  for (const [id, views] of [['desk', ['e']], ['desk2', ['e', 'n']]]) for (const facing of views) {
    F[id+':'+facing]=(x,y,w,h,f)=>{
      if(remasterStyle() && IndustrialTextures.workstation(ctx,x,y,w,h,facing,{...f,now}))return nativeIs(itWorkstationClock());
      F[id](x,y,w,h,f);
    };
  }
  for (const facing of ['e','n']) F['seatchair:'+facing]=(x,y,w,h,f)=>{
    if(remasterStyle() && IndustrialTextures.chair(ctx,x,y,w,h,facing))return nativeIs(Infinity);
    F.seatchair(x,y,w,h,f);
  };

  const CATALOG = [
    // Industrial construction kit: cosmetic furniture, never new capability grants.
    { id: "industrial_locker", label: "MODULAR LOCKER", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "industrial_drawerbank", label: "DRAWER BANK", cat: "storage", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "industrial_supplycart", label: "SUPPLY TROLLEY", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "industrial_toolcaddy", label: "TOOL CADDY", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: false, stack: true },
    { id: "industrial_planter", label: "PLANTER TROUGH", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "industrial_partition", label: "MODULAR PARTITION", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "industrial_bench", label: "CREW BENCH", cat: "lounge", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true, use: { kind: 'couch', sit: false, approach: 'south' } },
    { id: "industrial_roundtable", label: "PEDESTAL TABLE", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true, surface: true },
    { id: "industrial_servicecab", label: "SERVICE CABINET", cat: "decor", tier: "cosmetic", w: 1, h: 2, animated: false, blocks: true },
    { id: "industrial_wallpanel", label: "SERVICE PANEL", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: false, mount: 'wall' },
    { id: "industrial_floorvent", label: "FLUSH GRILLE", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: false, flat: true },
    { id: "industrial_cabletray", label: "CABLE CHANNEL", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: false, flat: true },

    /* ===================== FUNCTIONAL ===================== */
    // WORKSTATIONS — the agent's seat. Assign ONE agent; it walks here and sits to work when tasked.
    { id: "desk", label: "DESK", cat: "workstation", tier: "functional", seat: true, w: 2, h: 1, animated: true, blocks: true, desc: D_WS },
    { id: "desk2", label: "DESK ×2", cat: "workstation", tier: "functional", seat: true, w: 2, h: 1, animated: true, blocks: true, desc: D_WS },
    { id: "console", label: "CONSOLE", cat: "workstation", tier: "functional", seat: true, w: 2, h: 1, animated: true, blocks: true, desc: D_WS },
    { id: "consoleL", label: "CONSOLE L", cat: "workstation", tier: "functional", seat: true, w: 3, h: 1, animated: true, blocks: true, desc: D_WS },
    { id: "pixelrig", label: "PIXEL RIG", cat: "workstation", tier: "functional", seat: true, w: 2, h: 1, animated: true, blocks: true, desc: D_WS },
    { id: "bench", label: "BENCH", cat: "workstation", tier: "functional", seat: true, w: 4, h: 1, animated: true, blocks: true, desc: D_WS },
    { id: "workbench", label: "WORKBENCH", cat: "workstation", tier: "functional", w: 2, h: 1, animated: true, blocks: true, desc: "WORKBENCH — grants the room's agent shell + verify, so it can run and test real code. Pair it with a workstation in the same room." },
    // WORKFLOW — how work enters, moves, routes, and leaves.
    // (id stays 'intake' — saves/routing keys never rename; INBOX is the user-facing word, mirroring OUTBOX)
    // Docks (2×2 floor machines) are SOLID: belts hook to their ring tiles (connectBelt's pathable
    // excludes every prop footprint), so nothing needs to stand ON them — agents route around.
    // The 1×1 junctions below stay blocks:false: they sit ON a belt line (belt tile underneath),
    // and belts are walkable floor machinery by contract.
    { id: "intake", label: "INBOX", cat: "workflow", tier: "functional", w: 2, h: 2, animated: true, blocks: true, desc: "A schedule, a message, a watched folder or another app can send a job here. Follow the belts from the INBOX through each WORKSTATION to the OUTBOX. A direct message in COMMS goes to that agent alone." },
    { id: "bay", label: "WORKSTATION", cat: "workflow", tier: "functional", w: 2, h: 2, animated: true, blocks: true, desc: "WORKSTATION — choose an agent and describe one step of a workflow. The incoming belt brings the job. The outgoing belt carries the result to the next step or the OUTBOX. One agent can use several workstations without moving their home desk." },
    { id: "filter", label: "FILTER", cat: "workflow", tier: "functional", w: 1, h: 1, animated: true, blocks: false, desc: "FILTER — sorts each job by task type: CODE, RESEARCH, or EVERYTHING ELSE, and sends each type down its own belt. A job already addressed to one agent follows that agent's belt instead. Drop it ON a belt; choose the belts in its Workflow panel." },
    { id: "merger", label: "MERGER", cat: "workflow", tier: "functional", w: 1, h: 1, animated: true, blocks: false, desc: "MERGER — lets several belts share one. Nothing waits and nothing is combined: every job goes on by itself. To wait for the branches of ONE job and combine them, use a JOINER instead." },
    { id: "splitter", label: "SPLITTER", cat: "workflow", tier: "functional", w: 1, h: 1, animated: true, blocks: false, desc: "SPLITTER — one belt into several. With a JOINER after the branches, every branch gets a COPY of the job and they run at the same time; without one, jobs TAKE TURNS between the branches (share the load). Drop it ON a belt." },
    { id: "joiner", label: "JOINER", cat: "workflow", tier: "functional", w: 1, h: 1, animated: true, blocks: false, desc: "JOINER — waits until every branch of the same job has finished (or 10 minutes pass), then sends ONE combined result on, each branch's part labelled. Put a SPLITTER before the branches so each one gets a copy." },
    { id: "loop", label: "LOOP", cat: "workflow", tier: "functional", w: 1, h: 1, animated: true, blocks: false, desc: "LOOP — sends work BACK to an earlier step for another pass, until the reviewer approves it or the passes run out (5 by default, 20 at most), then sends it ON. Belt one exit back to the earlier step and one exit onward. Spend stays inside the line's dollar cap." },
    { id: "outbox", label: "OUTBOX", cat: "workflow", tier: "functional", w: 2, h: 2, animated: true, blocks: true, desc: "OUTBOX — the dispatch chute where an agent's finished reply leaves the station. Click it to read and rate every finished run waiting for you. Drag it onto another line's INBOX (SEND TO) and every job that finishes cleanly is sent on to that line (its crew, its budget)." },
    // NOTE: the old "CONVEYOR" palette prop (beltH) is retired — it was inert scenery that LOOKED like the
    // routing system and taught users the wrong model (you can't assign or route through it). Real belts are
    // laid with the BELT tool and compile into the RoutingPlan. F.beltH stays so stations that placed one
    // still render; it just can't be placed anew.
    // CAPABILITY — object = capability. Place one in a BAY's room to grant that agent a power.
    { id: "plugin_terminal", artId: "bridge_dispatch_pylon", label: "PLUGIN TERMINAL", cat: "capability", tier: "functional", w: 1, h: 2, animated: true, blocks: true, desc: "PLUGIN TERMINAL — one of your plugins, standing in the station. Gives the room's agent that plugin's tools (each call asks you first, unless you choose Always or Full access) and opens its window when clicked. Installing a plugin with tools places one for you." },
    { id: "connector_portal", label: "CONNECTOR", cat: "capability", tier: "functional", w: 1, h: 2, animated: true, blocks: true, desc: "CONNECTOR — bind an MCP server here to grant the room's agent that server's live tools. Click it to bind one." },
    { id: "comms_dish", label: "DISH", cat: "capability", tier: "functional", w: 2, h: 2, animated: true, blocks: true, desc: D_WEB },
    { id: "comms_uplink", label: "UPLINK", cat: "capability", tier: "functional", w: 2, h: 2, animated: true, blocks: true, desc: D_WEB },
    { id: "comms_beacon", label: "BEACON", cat: "capability", tier: "functional", w: 1, h: 2, animated: true, blocks: true, desc: D_WEB },
    { id: "war_intelcab", label: "INTEL CAB", cat: "capability", tier: "functional", w: 1, h: 2, animated: true, blocks: true, desc: D_FILES },
    { id: "safe", label: "SAFE", cat: "capability", tier: "functional", w: 1, h: 2, animated: true, blocks: true, desc: D_FILES },
    { id: "vault", label: "VAULT", cat: "capability", tier: "functional", w: 3, h: 2, animated: true, blocks: true, desc: D_FILES },
    { id: "rack", label: "RACK", cat: "capability", tier: "functional", w: 2, h: 1, animated: true, blocks: true, desc: D_FILES },
    { id: "shelf", label: "SHELF", cat: "capability", tier: "functional", w: 4, h: 1, animated: true, blocks: true, desc: D_FILES },
    { id: "core", label: "CORE", cat: "capability", tier: "functional", w: 1, h: 2, animated: true, blocks: true, desc: D_MEM },
    { id: "gigs_servercart", label: "SERVER CART", cat: "capability", tier: "functional", w: 1, h: 1, animated: true, blocks: true, desc: D_MEM },
    { id: "bridge_relaystack", label: "RELAY STACK", cat: "capability", tier: "functional", w: 1, h: 2, animated: true, blocks: true, desc: D_MEM },
    { id: "studio", label: "STUDIO", cat: "capability", tier: "functional", w: 2, h: 2, animated: true, blocks: true, desc: "CAPABILITY — gives the agent in this room a media studio (generate & analyze images). It glows magenta while an image renders." },
    // ISOLATION — seal a room off on the floor.
    { id: "airlock", label: "AIRLOCK", cat: "isolation", tier: "functional", w: 1, h: 1, animated: true, blocks: false, desc: "AIRLOCK — seals a room on the floor (a staging / merge gate); the agent's body can't path in or out. Click to cycle open / sealed / jammed." },
    // COMMAND — mission surfaces (functional-but-not-capability: they grant no tools; they make the
    // station's real state readable + clickable. The workstation-model rule: functional props that aren't
    // capability objects get their own category, never mixed into cosmetics).
    { id: "missionboard", label: "MISSION BOARD", cat: "command", tier: "functional", w: 3, h: 1, animated: true, blocks: false, desc: "MISSION BOARD — the quest log made physical. Every pinned card is a real open quest; click the board to read them. It suggests, never gates." },
    { id: "trophycase", label: "TROPHY CASE", cat: "command", tier: "functional", w: 2, h: 2, animated: true, blocks: true, desc: "TROPHY CASE — the station's real achievements made permanent. Earned milestones, completed quests, and your living tools stand behind glass; click to open the case. It grants nothing — it remembers." },

    /* ===================== COSMETIC ===================== */
    // SCREENS — ops & display dressing.
    { id: "bridge_consolebank", label: "BRIDGE CONSOLE BANK", cat: "screens", tier: "cosmetic", w: 9, h: 1, animated: false, blocks: true, mount: 'wall', desc: "Decorative instrument bank with cyan navigation displays. Fits against a north wall; grants no tools." },
    { id: "bridge_tacticaltable", label: "TACTICAL TABLE", cat: "screens", tier: "cosmetic", w: 7, h: 4, animated: false, blocks: true, desc: "Decorative octagonal navigation table in worn steel and dark cyan glass." },
    { id: "bridge_equipmentbay", label: "EQUIPMENT BAY", cat: "storage", tier: "cosmetic", w: 4, h: 1, animated: false, blocks: true, desc: "Decorative armored equipment cabinet with brass handles and recessed instruments." },
    { id: "bridge_deckperimeter", label: "DECK PERIMETER", cat: "decor", tier: "cosmetic", w: 12, h: 8, animated: false, blocks: false, flat: true, desc: "Worn hazard perimeter painted on the deck. Walkable; furniture may stand inside or across it." },
    { id: "bigscreen", label: "BIG SCREEN", cat: "screens", tier: "cosmetic", w: 8, h: 1, animated: true, blocks: false },
    { id: "holotable", label: "HOLOTABLE", cat: "screens", tier: "cosmetic", w: 4, h: 2, animated: true, blocks: true },
    { id: "screens", label: "SCREENS", cat: "screens", tier: "cosmetic", w: 2, h: 1, animated: true, blocks: false },
    { id: "tank", label: "TANK", cat: "screens", tier: "cosmetic", w: 2, h: 1, animated: true, blocks: true },
    { id: "whiteboard", label: "WHITEBOARD", cat: "screens", tier: "cosmetic", w: 4, h: 1, animated: true, blocks: false },
    { id: "ticker", label: "TICKER", cat: "screens", tier: "cosmetic", w: 4, h: 1, animated: true, blocks: false },
    { id: "chartwall", label: "CHART WALL", cat: "screens", tier: "cosmetic", w: 3, h: 1, animated: true, blocks: false },
    { id: "wartable", label: "WAR TABLE", cat: "screens", tier: "cosmetic", w: 5, h: 2, animated: true, blocks: true },
    { id: "calwall", label: "CAL WALL", cat: "screens", tier: "cosmetic", w: 6, h: 1, animated: true, blocks: false },
    { id: "bridge_tacscreen", label: "TAC SCREEN", cat: "screens", tier: "cosmetic", w: 2, h: 1, animated: true, blocks: false },
    { id: "bridge_dispatch_pylon", label: "DISPATCH PYLON", cat: "screens", tier: "cosmetic", w: 1, h: 2, animated: true, blocks: true },
    { id: "bridge_orderqueue", label: "ORDER QUEUE", cat: "screens", tier: "cosmetic", w: 2, h: 1, animated: true, blocks: true },
    { id: "war_pivotpanel", label: "PIVOT PANEL", cat: "screens", tier: "cosmetic", w: 2, h: 1, animated: true, blocks: true },
    { id: "war_threatcore", label: "THREAT CORE", cat: "screens", tier: "cosmetic", w: 1, h: 2, animated: true, blocks: true },
    // LAB — research & craft dressing.
    { id: "fabricator", label: "FABRICATOR", cat: "lab", tier: "cosmetic", w: 3, h: 2, animated: true, blocks: true },
    { id: "vat", label: "VAT", cat: "lab", tier: "cosmetic", w: 3, h: 2, animated: true, blocks: true },
    { id: "easel", label: "EASEL", cat: "lab", tier: "cosmetic", w: 3, h: 2, animated: true, blocks: true },
    { id: "tube", label: "TUBE", cat: "lab", tier: "cosmetic", w: 2, h: 1, animated: true, blocks: true },
    { id: "research_corelens", label: "CORE LENS", cat: "lab", tier: "cosmetic", w: 1, h: 2, animated: true, blocks: true },
    { id: "research_trendpillar", label: "TREND PILLAR", cat: "lab", tier: "cosmetic", w: 1, h: 2, animated: true, blocks: true },
    { id: "research_samplecart", label: "SAMPLE CART", cat: "lab", tier: "cosmetic", w: 2, h: 1, animated: true, blocks: true },
    { id: "research_papers", label: "PAPERS", cat: "lab", tier: "cosmetic", w: 2, h: 1, animated: true, blocks: false, stack: true },
    { id: "etsy_threadrack", label: "THREAD RACK", cat: "lab", tier: "cosmetic", w: 2, h: 1, animated: true, blocks: true },
    { id: "etsy_dyevat", label: "DYE VAT", cat: "lab", tier: "cosmetic", w: 2, h: 2, animated: true, blocks: true },
    { id: "etsy_kiln", label: "KILN", cat: "lab", tier: "cosmetic", w: 2, h: 2, animated: true, blocks: true },
    { id: "etsy_packbot", label: "PACK BOT", cat: "lab", tier: "cosmetic", w: 2, h: 2, animated: true, blocks: true },
    // STORAGE — crates, bins & vaults (decorative).
    { id: "rackV", label: "RACK V", cat: "storage", tier: "cosmetic", w: 1, h: 2, animated: true, blocks: true },
    { id: "crate", label: "CRATE", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: true, blocks: true },
    { id: "boxes", label: "BOXES", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: true, blocks: true, stack: true },
    { id: "goldcrate", label: "GOLD CRATE", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: true, blocks: true },
    // NOTE: "PARCELS" is retired from the palette (2026-08-16, Andrew's call) — it was a stack of
    // unreadable 1-tile boxes that added nothing the CRATE does not say better. F.parcels stays so
    // stations that already placed one still render; it just can't be placed anew. Same treatment the
    // old CONVEYOR prop got — retiring the TYPE outright would strand an invisible obstacle in saves.
    { id: "gigs_partsbin", label: "PARTS BIN", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: true, blocks: true, stack: true },
    { id: "treasury_coinsorter", label: "COIN SORTER", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: true, blocks: true },
    { id: "treasury_token_furnace", label: "TOKEN FURNACE", cat: "storage", tier: "cosmetic", w: 1, h: 2, animated: true, blocks: true },
    // COMMS — antennas & mail dressing.
    { id: "commswall", label: "COMMS WALL", cat: "comms", tier: "cosmetic", w: 6, h: 1, animated: true, blocks: false },
    // ONE CANONICAL INBOX (2026-09-23 playtest): this decor tray used to be labelled INBOX too, so searching "inbox"
    // offered two different INBOX pieces (2x2 workflow machine, 2x1 decor). The id never renames (saves keep rendering).
    { id: "comms_inbox", label: "MAIL TRAY", cat: "comms", tier: "cosmetic", w: 2, h: 1, animated: true, blocks: true, desc: "Decoration — a desk mail tray. It routes nothing: the workflow INBOX, where outside work enters a line, is in Conveyors › MACHINES." },
    { id: "gigs_thumbwall", label: "THUMB WALL", cat: "comms", tier: "cosmetic", w: 2, h: 1, animated: true, blocks: false },
    { id: "gigs_amp", label: "AMP", cat: "comms", tier: "cosmetic", w: 1, h: 1, animated: true, blocks: true, stack: true },
    { id: "pub_publishpress", label: "PUBLISH PRESS", cat: "comms", tier: "cosmetic", w: 2, h: 2, animated: true, blocks: true },
    { id: "pub_outboundchute", label: "OUTBOUND CHUTE", cat: "comms", tier: "cosmetic", w: 1, h: 2, animated: true, blocks: true },
    { id: "pub_mailpod", label: "MAIL POD", cat: "comms", tier: "cosmetic", w: 2, h: 1, animated: true, blocks: true },
    { id: "arc_indexwall", label: "INDEX WALL", cat: "comms", tier: "cosmetic", w: 4, h: 1, animated: true, blocks: false },
    { id: "arc_microfiche", label: "MICROFICHE", cat: "comms", tier: "cosmetic", w: 2, h: 1, animated: true, blocks: true },
    // LOUNGE — morale & downtime (idle agents drift here).
    { id: "djbooth", label: "DJ BOOTH", cat: "lounge", tier: "cosmetic", w: 4, h: 2, animated: true, blocks: true, use: { kind: 'dj', sit: false, approach: 'south' } },
    { id: "speaker", label: "SPEAKER", cat: "lounge", tier: "cosmetic", w: 1, h: 1, animated: true, blocks: true, stack: true },
    { id: "bar", label: "BAR", cat: "lounge", tier: "cosmetic", w: 4, h: 1, animated: true, blocks: true, use: { kind: 'bar', sit: false, approach: 'south' } },
    { id: "tv", label: "TV", cat: "lounge", tier: "cosmetic", w: 3, h: 1, animated: true, blocks: true, use: { kind: 'tv', sit: false, approach: 'south' } },
    // SEAT LAW (2026-08-04): `sit: true` is reserved for props a body can credibly be ON — its own
    // workstation chair and the single-tile seats (STOOL/CHAIR). A couch/bed/beanbag is a place a body
    // walks to and STANDS at: the sit sprite is a chair pose, and pasting it on a mattress or a cushion
    // read as a body parked upright on the furniture. Changing `sit` here is the whole switch.
    { id: "couch", label: "COUCH", cat: "lounge", tier: "cosmetic", w: 5, h: 1, animated: true, blocks: true, use: { kind: 'couch', sit: false, approach: 'south' } },
    { id: "arcade", label: "ARCADE", cat: "lounge", tier: "cosmetic", w: 1, h: 2, animated: true, blocks: true, use: { kind: 'arcade', sit: false, approach: 'south' } },
    { id: "arcade2", label: "ARCADE II", cat: "lounge", tier: "cosmetic", w: 1, h: 2, animated: true, blocks: true, use: { kind: 'arcade', sit: false, approach: 'south' } },
    { id: "jukebox", label: "JUKEBOX", cat: "lounge", tier: "cosmetic", w: 1, h: 2, animated: true, blocks: true, use: { kind: 'juke', sit: false, approach: 'south' } },
    // BED — the sleep target: world.js planBedSleep walks a dormant agent here and powers it down
    // BESIDE the mattress. `sit: false` per the SEAT LAW above (a bed is not a chair).
    { id: "bunk", label: "BED", cat: "lounge", tier: "cosmetic", w: 2, h: 2, animated: true, blocks: true, use: { kind: 'bed', sit: false, approach: 'south' } },
    { id: "quarters_pooltable", label: "POOL TABLE", cat: "lounge", tier: "cosmetic", w: 4, h: 2, animated: true, blocks: true, use: { kind: 'pool', sit: false, approach: 'south' } },
    { id: "quarters_vending", label: "VENDING", cat: "lounge", tier: "cosmetic", w: 1, h: 2, animated: true, blocks: true, use: { kind: 'vend', sit: false, approach: 'south' } },
    { id: "quarters_lockerbank", label: "LOCKERS", cat: "lounge", tier: "cosmetic", w: 3, h: 1, animated: true, blocks: true, use: { kind: 'locker', sit: false, approach: 'south' } },
    { id: "quarters_minifridge", label: "MINIFRIDGE", cat: "lounge", tier: "cosmetic", w: 1, h: 1, animated: true, blocks: true, use: { kind: 'fridge', sit: false, approach: 'auto' } },
    // DECOR — small dressing & plain seating.
    { id: "coffee", label: "COFFEE", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: true, blocks: false, stack: true, use: { kind: 'coffee', sit: false, approach: 'auto' } },
    { id: "plant", label: "PLANT", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: true, blocks: false, stack: true },
    // `flat: true` = a FLOOR DECAL: deck paint with zero rise. Two consequences, both in one flag —
    // it never blocks a placement (props stand ON it, and it unrolls UNDER props already there, see
    // worldmodel checkProp) and it renders in the floor pass BENEATH every body and prop (world.js),
    // so an agent crossing a rug walks on top of it instead of vanishing behind it.
    { id: "rug", label: "RUG", cat: "decor", tier: "cosmetic", w: 4, h: 3, animated: true, blocks: false, flat: true },
    // three rugs, three looms: the 4x3 oxblood pile above, a 3x3 tobacco flatweave mat, and a 5x5 plum
    // pile with a bound selvedge. Sharing a hue OR a grain between two of them would make the pair read
    // as one prop stretched, which is the whole reason each carries its own weave (see the art notes).
    { id: "rug_small", label: "SMALL RUG", cat: "decor", tier: "cosmetic", w: 3, h: 3, animated: true, blocks: false, flat: true },
    { id: "rug_large", label: "LARGE RUG", cat: "decor", tier: "cosmetic", w: 5, h: 5, animated: true, blocks: false, flat: true },
    { id: "treasury_pnl_holo", label: "PNL HOLO", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: true, blocks: false },
    { id: "arc_floorlight", label: "FLOOR LIGHT", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: true, blocks: false, recessed: true },
    { id: "arc_ladder", label: "LADDER", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: true, blocks: false },
    // THE ONLY SITTABLE FURNITURE (SEAT LAW, see the couch row): a single-tile seat. world.js planSeat
    // claims it, walks the body to an adjacent tile, then RENDERS the body on the seat's own tile — the
    // one case where a sit pose is true, because there is a seat underneath it.
    { id: "stool", label: "STOOL", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: true, blocks: true, use: { kind: 'seat', sit: true, approach: 'auto' } },
    { id: "chair", label: "CHAIR", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: true, blocks: true, use: { kind: 'seat', sit: true, approach: 'auto' } },
    // TABLES (2026-07-26) — the catalog had hero surfaces and nothing in between, so every small object
    // had to be parked on the deck. `surface: true` is what a mount:"surface" / stack:true prop may be
    // placed ON. See the MOUNT AXIS note above the catalog for what those two flags mean.
    { id: "sidetable", label: "SIDE TABLE", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true, surface: true },
    /* THE LOW TABLE + THE DINER SET (2026-08-17). All three are `surface: true` tables or a seat —
       nothing here moves the shared top plane, so a mug placed on any of them still lands. */
    { id: "lowtable", label: "LOW TABLE", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true, surface: true },
    { id: "glasstable", label: "GLASS TABLE", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true, surface: true },
    /* ⛔ THE DINER TABLE IS 3x2 AND THEREFORE NOT `surface: true`. A mounted prop is lifted by ONE
       constant off its OWN footprint bottom, so on a table two tiles deep anything placed on the far
       row would hang ~12px above the plane it is supposed to sit on. Every mount host in this catalog
       is one tile deep and prop-mount.test.js holds that line. It still TURNS — its footprint is its
       top plan — which is what PLAN_FOOTPRINT is for. Its setting (caddy, ketchup, mugs) is drawn in,
       so it reads as a laid table rather than an empty one you are forbidden to use. */
    { id: "dinertable", label: "DINER TABLE", cat: "decor", tier: "cosmetic", w: 3, h: 2, animated: false, blocks: true },
    { id: "guitar", label: "GUITAR", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "booth", label: "BOOTH", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true, use: { kind: 'couch', sit: false, approach: 'south' } },
    { id: "dinerchair", label: "DINER CHAIR", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true, use: { kind: 'seat', sit: true, approach: 'auto' } },
    { id: "podchair", label: "POD CHAIR", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true, use: { kind: 'seat', sit: true, approach: 'auto' } },
    { id: "loungetable", label: "LOUNGE TABLE", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true, surface: true },
    { id: "longtable", label: "LONG TABLE", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true, surface: true },
    // DECOR EXPANSION (2026-07-15) — theming set. Flat paint/looms walk-over; solid bodies block.
    { id: "lavalamp", label: "LAVA LAMP", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: true, blocks: false, mount: "surface" },
    { id: "crt_pile", label: "CRT PILE", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: true, blocks: true, stack: true },
    { id: "cablerun", label: "CABLE RUN", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: true, blocks: false, flat: true },
    { id: "hazardpad", label: "HAZARD PAD", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: true, blocks: false, flat: true },
    { id: "tallplant", label: "TALL PLANT", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: true, blocks: true },
    { id: "terrarium", label: "TERRARIUM", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: true, blocks: true, use: { kind: 'terra', sit: false, approach: 'auto' } },
    // DECOR EXPANSION wave 2 (2026-07-15, recurated) — fun/glow set. Flat holo/paint walk-over; cabinets block.
    { id: "holopet", label: "HOLO PET", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: true, blocks: false, use: { kind: 'pet', sit: false, approach: 'auto' } },
    { id: "plasmaglobe", label: "PLASMA GLOBE", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: true, blocks: false, mount: "surface" },
    { id: "gachapon", label: "GACHAPON", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: true, blocks: true, use: { kind: 'gacha', sit: false, approach: 'auto' } },
    // DECOR EXPANSION wave 3 (2026-07-15) — greenery + lounge picks.
    { id: "monstera", label: "MONSTERA", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: true, blocks: false },
    // TABLETOP SET (2026-07-29) — small objects for the three tables. All stack:true (a table OR the
    // deck), all h:1 and w<=3 so they fit a real table, all walkable: a mug is not an obstacle.
    { id: "mug", label: "MUG", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: true, blocks: false, stack: true },
    { id: "bookstack", label: "BOOKS", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: false, stack: true },
    { id: "desklamp", label: "DESK LAMP", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: true, blocks: false, stack: true },
    { id: "radio", label: "RADIO", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: true, blocks: false, stack: true },
    { id: "toolbox", label: "TOOLBOX", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: false, stack: true },
    { id: "figurine", label: "FIGURINE", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: true, blocks: false, stack: true },
    { id: "deskterminal", label: "TERMINAL", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: true, blocks: false, stack: true },
    { id: "modelship", label: "MODEL SHIP", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: true, blocks: false, stack: true },
    { id: "steamvent", label: "STEAM VENT", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: true, blocks: false, recessed: true },
    { id: "fishtank", label: "FISH TANK", cat: "lounge", tier: "cosmetic", w: 2, h: 1, animated: true, blocks: true, use: { kind: 'fish', sit: false, approach: 'south' } },
    { id: "pokertable", label: "POKER TABLE", cat: "lounge", tier: "cosmetic", w: 4, h: 2, animated: true, blocks: true, use: { kind: 'poker', sit: false, approach: 'south' } },
    // FREESTANDING LOUNGE SET (2026-07-29) — floor pieces that are DESTINATIONS, not scenery.
    { id: "bookshelf", label: "BOOKSHELF", cat: "lounge", tier: "cosmetic", w: 2, h: 1, animated: true, blocks: true, use: { kind: 'bookshelf', sit: false, approach: 'south' } },
    { id: "beanbag", label: "BEANBAG", cat: "lounge", tier: "cosmetic", w: 1, h: 1, animated: true, blocks: true, use: { kind: 'beanbag', sit: false, approach: 'auto' } },
    { id: "pinball", label: "PINBALL", cat: "lounge", tier: "cosmetic", w: 1, h: 2, animated: true, blocks: true, use: { kind: 'pinball', sit: false, approach: 'south' } },
    /* THE COLD LAB (2026-08-17) — decor built on the claw-machine recipe: a window with CONTENTS in
       it. One holds something still, the other something growing. */
    { id: "cryopod", label: "CRYO POD", cat: "decor", tier: "cosmetic", w: 1, h: 2, animated: true, blocks: true },
    { id: "incubator", label: "INCUBATOR", cat: "decor", tier: "cosmetic", w: 1, h: 2, animated: true, blocks: true },
    /* THE AIMED SET (2026-08-17) — props whose identity is that they POINT somewhere. Each ships as
       a LEFT and a RIGHT entry; the right one is the left one mirrored at draw time. */
    { id: "telescope", label: "TELESCOPE ›", cat: "decor", tier: "cosmetic", w: 1, h: 2, animated: true, blocks: true },
    { id: "telescope_r", label: "TELESCOPE ‹", cat: "decor", tier: "cosmetic", w: 1, h: 2, animated: true, blocks: true },
    { id: "camerarig", label: "CAMERA RIG ‹", cat: "decor", tier: "cosmetic", w: 1, h: 2, animated: true, blocks: true },
    { id: "camerarig_r", label: "CAMERA RIG ›", cat: "decor", tier: "cosmetic", w: 1, h: 2, animated: true, blocks: true },
    { id: "weaponrack", label: "WEAPON RACK ‹", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: true, blocks: false, mount: 'wall' },
    { id: "weaponrack_r", label: "WEAPON RACK ›", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: true, blocks: false, mount: 'wall' },
    { id: "punchbag", label: "HEAVY BAG ‹", cat: "decor", tier: "cosmetic", w: 1, h: 2, animated: true, blocks: true, use: { kind: 'bag', sit: false, approach: 'south' } },
    { id: "punchbag_r", label: "HEAVY BAG ›", cat: "decor", tier: "cosmetic", w: 1, h: 2, animated: true, blocks: true, use: { kind: 'bag', sit: false, approach: 'south' } },
    { id: "benchpress", label: "BENCH PRESS ‹", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true, use: { kind: 'bench', sit: false, approach: 'south' } },
    { id: "benchpress_r", label: "BENCH PRESS ›", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true, use: { kind: 'bench', sit: false, approach: 'south' } },
    /* THE RECLINER PAIR (2026-08-17) — one seat of the couch, shipped as two props so aiming it is a
       pick rather than a hidden gesture. The right-facing one is the left one MIRRORED at draw time,
    /* THE COLOUR SHELF (2026-08-17) — floor-sized props that each own a saturated hue, because a
       room furnished from a grey catalog cannot be made to look good by lighting alone. */
    /* THE RECLINER PAIR — one seat of the couch, shipped as two props so aiming it is a pick
       rather than a hidden gesture. The right-facing one is the left one MIRRORED at draw time,
       so the two can never drift apart. */
    /* A body DOES sit in these — but `sit` stays false, because that flag means one narrow thing: "the
       GENERIC prop path (PropAnchor.deriveAnchor) may put a sit pose here", and that is the path the
       SEAT LAW above closed on sofas and beds. A profile seat never reaches it. Its sit is owned by
       planCouchSit + world.js SIDE_SEAT, which supply a real cushion anchor and a real occlusion order. */
    { id: "recliner", label: "RECLINER ‹ LEFT", cat: "lounge", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true, use: { kind: 'couch', sit: false, approach: 'west' } },
    { id: "recliner_r", label: "RECLINER RIGHT ›", cat: "lounge", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true, use: { kind: 'couch', sit: false, approach: 'east' } },
    /* STATION ADDITIONS (2026-11-24): what a dense room is furnished with. All decoration: none grants an agent anything. */
    { id: "hydro_bed", label: "GROW BED", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "fountain", label: "FOUNTAIN", cat: "decor", tier: "cosmetic", w: 2, h: 2, animated: false, blocks: true },
    { id: "treadmill", label: "TREADMILL", cat: "decor", tier: "cosmetic", w: 1, h: 2, animated: false, blocks: true },
    { id: "dumbbell_rack", label: "DUMBBELL RACK", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "galley", label: "GALLEY", cat: "lounge", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "cot", label: "CREW COT", cat: "lounge", tier: "cosmetic", w: 1, h: 2, animated: false, blocks: true },
    { id: "viewport", label: "VIEWPORT", cat: "screens", tier: "cosmetic", w: 4, h: 1, animated: false, blocks: false, flat: true },
    { id: "tree_planter", label: "TREE PLANTER", cat: "decor", tier: "cosmetic", w: 2, h: 2, animated: false, blocks: true },
    { id: "grow_tower", label: "GROW TOWER", cat: "decor", tier: "cosmetic", w: 1, h: 2, animated: false, blocks: true },
    { id: "squat_rack", label: "SQUAT RACK", cat: "decor", tier: "cosmetic", w: 2, h: 2, animated: false, blocks: true },
    { id: "exercise_bike", label: "EXERCISE BIKE", cat: "decor", tier: "cosmetic", w: 1, h: 2, animated: false, blocks: true },
    { id: "shower_pod", label: "SHOWER POD", cat: "lounge", tier: "cosmetic", w: 1, h: 2, animated: false, blocks: true },
    { id: "medbed", label: "MED BED", cat: "lab", tier: "cosmetic", w: 2, h: 2, animated: false, blocks: true },
    { id: "microscope_bench", label: "MICROSCOPE BENCH", cat: "lab", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "lathe", label: "LATHE", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "robot_arm", label: "ROBOT ARM", cat: "decor", tier: "cosmetic", w: 2, h: 2, animated: false, blocks: true },
    { id: "generator", label: "GENERATOR", cat: "decor", tier: "cosmetic", w: 2, h: 2, animated: false, blocks: true },
    { id: "orrery", label: "ORRERY", cat: "lab", tier: "cosmetic", w: 2, h: 2, animated: false, blocks: true },
    { id: "decal_wrench", label: "WRENCH STENCIL", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: false, flat: true },
    { id: "decal_gear", label: "GEAR STENCIL", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: false, flat: true },
    { id: "decal_medcross", label: "MED STENCIL", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: false, flat: true },
    { id: "decal_power", label: "POWER STENCIL", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: false, flat: true },
    { id: "decal_arrow", label: "ARROW STENCIL", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: false, flat: true },
    { id: "floor_grate", label: "FLOOR GRATE", cat: "decor", tier: "cosmetic", w: 1, h: 2, animated: false, blocks: false, flat: true },
    { id: "floor_grille", label: "DRAIN GRILLE", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: false, flat: true },
    { id: "floor_hatch", label: "FLOOR HATCH", cat: "decor", tier: "cosmetic", w: 2, h: 2, animated: false, blocks: false, flat: true },
    { id: "tool_chest", label: "TOOL CHEST", cat: "storage", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "cable_reel", label: "CABLE REEL", cat: "storage", tier: "cosmetic", w: 1, h: 2, animated: false, blocks: true },
    { id: "specimen_shelf", label: "SPECIMEN SHELF", cat: "lab", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "parts_shelf", label: "PARTS SHELF", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "monitor_stand", label: "MONITOR STAND", cat: "screens", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "control_pedestal", label: "CONTROL PEDESTAL", cat: "screens", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "gas_cylinders", label: "GAS CYLINDERS", cat: "storage", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "microscope", label: "MICROSCOPE", cat: "lab", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: false, stack: true },
    { id: "vial_rack", label: "VIAL RACK", cat: "lab", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: false, stack: true },
    { id: "desk_monitor", label: "DESK MONITOR", cat: "screens", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: false, stack: true },
    /* BACK-WALL CABINETS (2026-11-28): low counters and cases that stand against the back wall under the hung windows. Decoration only. */
    { id: "coffee_counter", label: "COFFEE COUNTER", cat: "lounge", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "serve_counter", label: "SERVING COUNTER", cat: "lounge", tier: "cosmetic", w: 4, h: 1, animated: false, blocks: true },
    { id: "media_cabinet", label: "RECORD CABINET", cat: "lounge", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "aquarium_cabinet", label: "AQUARIUM CABINET", cat: "lounge", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "plant_bookcase", label: "PLANT BOOKCASE", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "locker_pair", label: "LOCKER PAIR", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "drawer_counter", label: "DRAWER COUNTER", cat: "storage", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "wall_sconce", label: "WALL SCONCE", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: false, flat: true },
    /* from his reference rooms (2026-11-28): a research desk, a wall console, a parts bench, a drafting table, and the square vent and amber deck light set in their floors */
    { id: "research_desk", label: "RESEARCH DESK", cat: "lab", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "wall_console", label: "WALL CONSOLE", cat: "screens", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "parts_bench", label: "PARTS BENCH", cat: "storage", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "drafting_table", label: "DRAFTING TABLE", cat: "decor", tier: "cosmetic", w: 3, h: 2, animated: false, blocks: true },
    { id: "floor_vent_sq", label: "SQUARE VENT", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: false, flat: true },
    { id: "deck_light", label: "DECK LIGHT", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: false, flat: true },
    /* from the target cafe, lounge, quarters, gym and workshop (2026-11-28): the pieces those paintings furnish with that the catalogue lacked */
    { id: "mess_table", label: "MESS TABLE", cat: "lounge", tier: "cosmetic", w: 3, h: 2, animated: false, blocks: true },
    { id: "reading_chair", label: "READING CHAIR", cat: "lounge", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "record_shelf", label: "RECORD SHELF", cat: "lounge", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "bedside_drawer", label: "BEDSIDE DRAWER", cat: "lounge", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "washstand", label: "WASHSTAND", cat: "lounge", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "slim_locker", label: "SLIM LOCKER", cat: "storage", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "study_desk", label: "STUDY DESK", cat: "lounge", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "crew_cot", label: "CREW BERTH", cat: "lounge", tier: "cosmetic", w: 1, h: 2, animated: false, blocks: true },
    { id: "towel_cubby", label: "TOWEL CUBBY", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "water_cooler", label: "WATER COOLER", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "plate_tree", label: "PLATE TREE", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "gym_rack", label: "GYM WALL RACK", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: false, flat: true },
    { id: "rest_bench", label: "REST BENCH", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "fab_bench", label: "FAB BENCH", cat: "storage", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "electronics_bench", label: "ELECTRONICS BENCH", cat: "storage", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "tool_cart", label: "TOOL CART", cat: "storage", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "pegboard", label: "PEGBOARD", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: false, flat: true },
    { id: "wall_schematic", label: "WALL SCHEMATIC", cat: "screens", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: false, flat: true },
    /* from the target cozy, library, games, garden, desks, meeting, comms and storage rooms (2026-11-28): every piece those paintings furnish with that the catalogue lacked */
    { id: "wood_stove", label: "WOOD STOVE", cat: "lounge", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "reading_shelf", label: "READING SHELF", cat: "lounge", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "blanket_chest", label: "BLANKET CHEST", cat: "lounge", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "book_cubby", label: "BOOK CUBBY", cat: "lounge", tier: "cosmetic", w: 1, h: 2, animated: false, blocks: true },
    { id: "wingback_chair", label: "WINGBACK CHAIR", cat: "lounge", tier: "cosmetic", w: 2, h: 2, animated: false, blocks: true },
    { id: "wingback_chair_rust", label: "WINGBACK CHAIR RUST", cat: "lounge", tier: "cosmetic", w: 2, h: 2, animated: false, blocks: true },
    { id: "tea_table", label: "TEA TABLE", cat: "lounge", tier: "cosmetic", w: 4, h: 2, animated: false, blocks: true },
    { id: "floral_rug", label: "FLORAL RUG", cat: "lounge", tier: "cosmetic", w: 8, h: 5, animated: false, blocks: false, flat: true },
    { id: "writing_bureau", label: "WRITING BUREAU", cat: "lounge", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "card_catalogue", label: "CARD CATALOGUE", cat: "lounge", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "archive_shelf", label: "ARCHIVE SHELF", cat: "lounge", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "library_ladder", label: "LIBRARY LADDER", cat: "lounge", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "oak_bookcase", label: "OAK BOOKCASE", cat: "lounge", tier: "cosmetic", w: 1, h: 2, animated: false, blocks: true },
    { id: "study_table", label: "STUDY TABLE", cat: "lounge", tier: "cosmetic", w: 8, h: 2, animated: false, blocks: true },
    { id: "spindle_chair", label: "SPINDLE CHAIR", cat: "lounge", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "green_rug", label: "GREEN RUG", cat: "lounge", tier: "cosmetic", w: 10, h: 5, animated: false, blocks: false, flat: true },
    { id: "cue_rack", label: "CUE RACK", cat: "lounge", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "drinks_counter", label: "DRINKS COUNTER", cat: "lounge", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "bar_stool", label: "BAR STOOL", cat: "lounge", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "billiard_table", label: "BILLIARD TABLE", cat: "lounge", tier: "cosmetic", w: 7, h: 3, animated: false, blocks: true },
    { id: "card_table", label: "CARD TABLE", cat: "lounge", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "card_chair", label: "CARD CHAIR", cat: "lounge", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "scoreboard", label: "SCOREBOARD", cat: "lounge", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: false, flat: true },
    { id: "herb_rack", label: "HERB RACK", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "lettuce_trough", label: "LETTUCE TROUGH", cat: "decor", tier: "cosmetic", w: 4, h: 1, animated: false, blocks: true },
    { id: "pump_cabinet", label: "PUMP CABINET", cat: "decor", tier: "cosmetic", w: 4, h: 1, animated: false, blocks: true },
    { id: "grow_bed", label: "GROW BED", cat: "decor", tier: "cosmetic", w: 2, h: 2, animated: false, blocks: true },
    { id: "brassica_bed", label: "BRASSICA BED", cat: "decor", tier: "cosmetic", w: 2, h: 2, animated: false, blocks: true },
    { id: "citrus_planter", label: "CITRUS PLANTER", cat: "decor", tier: "cosmetic", w: 3, h: 2, animated: false, blocks: true },
    { id: "garden_bench", label: "GARDEN BENCH", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "potting_bench", label: "POTTING BENCH", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "watering_can", label: "WATERING CAN", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "filing_tower", label: "FILING TOWER", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "flat_file", label: "FLAT FILE", cat: "decor", tier: "cosmetic", w: 4, h: 1, animated: false, blocks: true },
    { id: "filing_low", label: "FILING LOW", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "schedule_board", label: "SCHEDULE BOARD", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: false, flat: true },
    { id: "binder_shelf", label: "BINDER SHELF", cat: "decor", tier: "cosmetic", w: 1, h: 2, animated: false, blocks: true },
    { id: "supply_cupboard", label: "SUPPLY CUPBOARD", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "crew_desk", label: "CREW DESK", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "swivel_chair", label: "SWIVEL CHAIR", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "coffee_credenza", label: "COFFEE CREDENZA", cat: "decor", tier: "cosmetic", w: 4, h: 1, animated: false, blocks: true },
    { id: "walnut_credenza", label: "WALNUT CREDENZA", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "display_cabinet", label: "DISPLAY CABINET", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "briefing_screen", label: "BRIEFING SCREEN", cat: "decor", tier: "cosmetic", w: 6, h: 1, animated: false, blocks: false, flat: true },
    { id: "av_credenza", label: "AV CREDENZA", cat: "decor", tier: "cosmetic", w: 6, h: 1, animated: false, blocks: true },
    { id: "boardroom_table", label: "BOARDROOM TABLE", cat: "decor", tier: "cosmetic", w: 3, h: 5, animated: false, blocks: true, laid: true },
    { id: "conference_chair", label: "CONFERENCE CHAIR", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "lectern", label: "LECTERN", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "patch_panel", label: "PATCH PANEL", cat: "screens", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "receiver_cabinet", label: "RECEIVER CABINET", cat: "screens", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "tape_logger", label: "TAPE LOGGER", cat: "screens", tier: "cosmetic", w: 4, h: 1, animated: false, blocks: true },
    { id: "tube_amp", label: "TUBE AMP", cat: "screens", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "transmitter_console", label: "TRANSMITTER CONSOLE", cat: "screens", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "wave_scope", label: "WAVE SCOPE", cat: "screens", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: false, flat: true },
    { id: "plotting_table", label: "PLOTTING TABLE", cat: "screens", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "handset_pedestal", label: "HANDSET PEDESTAL", cat: "screens", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "df_desk", label: "DF DESK", cat: "workstation", tier: "functional", seat: true, w: 2, h: 1, animated: false, blocks: true, desc: D_WS },
    { id: "parts_cabinet", label: "PARTS CABINET", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "case_rack", label: "CASE RACK", cat: "storage", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "pick_shelf", label: "PICK SHELF", cat: "storage", tier: "cosmetic", w: 1, h: 2, animated: false, blocks: true },
    { id: "packing_bench", label: "PACKING BENCH", cat: "storage", tier: "cosmetic", w: 6, h: 2, animated: false, blocks: true },
    { id: "pallet_jack", label: "PALLET JACK", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "freight_pallet", label: "FREIGHT PALLET", cat: "storage", tier: "cosmetic", w: 2, h: 2, animated: false, blocks: true },
    { id: "dispatch_counter", label: "DISPATCH COUNTER", cat: "storage", tier: "cosmetic", w: 4, h: 1, animated: false, blocks: true },
    /* the conference chair's mirror, for the east side of a boardroom table (the same painted art, flipped, 2026-11-28) */
    { id: "conference_chair_west", label: "CONFERENCE CHAIR W", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    /* from the target arcade and meeting room (2026-11-29): the painted arcade machines and the rugs under their tables */
    { id: "arcade_rocket", label: "ROCKET ARCADE", cat: "lounge", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "arcade_racer", label: "RACING ARCADE", cat: "lounge", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "pinball_planet", label: "PLANET PINBALL", cat: "lounge", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "grand_jukebox", label: "GRAND JUKEBOX", cat: "lounge", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "billiard_rug", label: "BILLIARD RUG", cat: "lounge", tier: "cosmetic", w: 9, h: 5, animated: false, blocks: false, flat: true },
    { id: "boardroom_rug", label: "BOARDROOM RUG", cat: "decor", tier: "cosmetic", w: 7, h: 7, animated: false, blocks: false, flat: true },
    /* from the target library (2026-11-30): the brass arc floor lamp that lights the reading corners warm */
    { id: "brass_floorlamp", label: "BRASS FLOOR LAMP", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: false },
    /* from the target garden (2026-11-30): the benches either side of the citrus tree, turned side-on */
    { id: "garden_bench_w", label: "GARDEN BENCH (WEST)", cat: "decor", tier: "cosmetic", w: 1, h: 2, animated: false, blocks: true },
    { id: "garden_bench_e", label: "GARDEN BENCH (EAST)", cat: "decor", tier: "cosmetic", w: 1, h: 2, animated: false, blocks: true },
    /* from his reference engineering and fabrication rooms (2026-11-30): the CRT monitor bank, the weld jig bench, the hard equipment case */
    { id: "monitor_bank", label: "MONITOR BANK", cat: "screens", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "weld_bench", label: "WELD BENCH", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "equipment_case", label: "EQUIPMENT CASE", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    /* from the work rooms painted for him (round 15, 2026-11-30): research and medical */
    { id: "crystal_cabinet", label: "CRYSTAL CABINET", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "mineral_bench", label: "MINERAL BENCH", cat: "decor", tier: "cosmetic", w: 4, h: 1, animated: false, blocks: true },
    { id: "assay_console", label: "ASSAY CONSOLE", cat: "screens", tier: "cosmetic", w: 4, h: 1, animated: false, blocks: true },
    { id: "waveform_panel", label: "WAVEFORM PANEL", cat: "screens", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: false, flat: true },
    { id: "wetprep_bench", label: "WETPREP BENCH", cat: "decor", tier: "cosmetic", w: 4, h: 1, animated: false, blocks: true },
    { id: "sample_fridge", label: "SAMPLE FRIDGE", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "grow_rack_cart", label: "GROW RACK CART", cat: "storage", tier: "cosmetic", w: 2, h: 2, animated: false, blocks: true },
    { id: "belljar_cart", label: "BELLJAR CART", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "starmap_table", label: "STARMAP TABLE", cat: "decor", tier: "cosmetic", w: 3, h: 2, animated: false, blocks: true },
    { id: "microscope_desk", label: "MICROSCOPE DESK", cat: "workstation", tier: "functional", seat: true, w: 3, h: 1, animated: false, blocks: true, desc: D_WS },
    { id: "pharmacy_cabinet", label: "PHARMACY CABINET", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "dressing_counter", label: "DRESSING COUNTER", cat: "decor", tier: "cosmetic", w: 4, h: 1, animated: false, blocks: true },
    { id: "vitals_tower", label: "VITALS TOWER", cat: "screens", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "sterilizer_cabinet", label: "STERILIZER CABINET", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "surgical_light", label: "SURGICAL LIGHT", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: false, flat: true },
    { id: "blood_analyzer", label: "BLOOD ANALYZER", cat: "screens", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "oxygen_stand", label: "OXYGEN STAND", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "tray_counter", label: "TRAY COUNTER", cat: "decor", tier: "cosmetic", w: 4, h: 1, animated: false, blocks: true },
    { id: "linen_cabinet", label: "LINEN CABINET", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "ward_bed", label: "WARD BED", cat: "decor", tier: "cosmetic", w: 1, h: 2, animated: false, blocks: true },
    { id: "vitals_cart", label: "VITALS CART", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "iv_stand", label: "IV STAND", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "diag_scanner", label: "DIAG SCANNER", cat: "decor", tier: "cosmetic", w: 2, h: 2, animated: false, blocks: true },
    { id: "nurse_desk", label: "NURSE DESK", cat: "workstation", tier: "functional", seat: true, w: 3, h: 1, animated: false, blocks: true, desc: D_WS },
    { id: "cross_roundel", label: "CROSS ROUNDEL", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: false, flat: true },
    /* from the work rooms painted for him (round 15, 2026-11-30): engineering and fabrication, server and chemlab, studio and newsroom, command and trading */
    { id: "pressure_tower", label: "PRESSURE TOWER", cat: "screens", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "regulator_console", label: "REGULATOR CONSOLE", cat: "screens", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "engine_display", label: "ENGINE DISPLAY", cat: "screens", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: false, flat: true },
    { id: "turbine_housing", label: "TURBINE HOUSING", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "gauge_strip", label: "GAUGE STRIP", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: false, flat: true },
    { id: "cooling_manifold", label: "COOLING MANIFOLD", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "waveform_analyzer", label: "WAVEFORM ANALYZER", cat: "screens", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "power_cabinet", label: "POWER CABINET", cat: "storage", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "spares_shelf", label: "SPARES SHELF", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "pump_bench", label: "PUMP BENCH", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "spanner_rack", label: "SPANNER RACK", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: false, flat: true },
    { id: "valve_bench", label: "VALVE BENCH", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "valve_board", label: "VALVE BOARD", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: false, flat: true },
    { id: "schematic_table", label: "SCHEMATIC TABLE", cat: "decor", tier: "cosmetic", w: 4, h: 1, animated: false, blocks: true },
    { id: "crt_testbench", label: "CRT TESTBENCH", cat: "workstation", tier: "functional", seat: true, w: 2, h: 1, animated: false, blocks: true, desc: D_WS },
    { id: "tool_locker_pair", label: "TOOL LOCKER PAIR", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "bit_chest", label: "BIT CHEST", cat: "storage", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "hydraulic_press", label: "HYDRAULIC PRESS", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "die_rack", label: "DIE RACK", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "cnc_mill", label: "CNC MILL", cat: "decor", tier: "cosmetic", w: 4, h: 2, animated: false, blocks: true },
    { id: "tool_carousel", label: "TOOL CAROUSEL", cat: "storage", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "socket_board", label: "SOCKET BOARD", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: false, flat: true },
    { id: "cylinder_stand", label: "CYLINDER STAND", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "stock_rack", label: "STOCK RACK", cat: "storage", tier: "cosmetic", w: 1, h: 2, animated: false, blocks: true },
    { id: "sheet_rack", label: "SHEET RACK", cat: "storage", tier: "cosmetic", w: 1, h: 2, animated: false, blocks: true },
    { id: "weld_robot", label: "WELD ROBOT", cat: "decor", tier: "cosmetic", w: 2, h: 2, animated: false, blocks: true },
    { id: "jig_table", label: "JIG TABLE", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "operator_terminal", label: "OPERATOR TERMINAL", cat: "screens", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "inspect_bench", label: "INSPECT BENCH", cat: "workstation", tier: "functional", seat: true, w: 2, h: 1, animated: false, blocks: true, desc: D_WS },
    { id: "finish_bench", label: "FINISH BENCH", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "cooling_tower", label: "COOLING TOWER", cat: "screens", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "service_bench", label: "SERVICE BENCH", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "patch_rack", label: "PATCH RACK", cat: "storage", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "coolant_manifold", label: "COOLANT MANIFOLD", cat: "decor", tier: "cosmetic", w: 4, h: 1, animated: false, blocks: true },
    { id: "server_cab_w", label: "SERVER CAB W", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "server_cab_e", label: "SERVER CAB E", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "data_core", label: "DATA CORE", cat: "screens", tier: "cosmetic", w: 4, h: 2, animated: false, blocks: true },
    { id: "telemetry_console_w", label: "TELEMETRY CONSOLE W", cat: "screens", tier: "cosmetic", w: 2, h: 3, animated: false, blocks: true },
    { id: "telemetry_console_e", label: "TELEMETRY CONSOLE E", cat: "screens", tier: "cosmetic", w: 2, h: 3, animated: false, blocks: true },
    { id: "admin_desk", label: "ADMIN DESK", cat: "workstation", tier: "functional", seat: true, w: 2, h: 1, animated: false, blocks: true, desc: D_WS },
    { id: "cable_tray", label: "CABLE TRAY", cat: "decor", tier: "cosmetic", w: 4, h: 1, animated: false, blocks: false, flat: true },
    { id: "reagent_cabinet", label: "REAGENT CABINET", cat: "storage", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "mortar_bench", label: "MORTAR BENCH", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "fume_hood", label: "FUME HOOD", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "extraction_console", label: "EXTRACTION CONSOLE", cat: "screens", tier: "cosmetic", w: 4, h: 1, animated: false, blocks: true },
    { id: "glassware_bench", label: "GLASSWARE BENCH", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "solvent_cabinets", label: "SOLVENT CABINETS", cat: "storage", tier: "cosmetic", w: 1, h: 3, animated: false, blocks: true },
    { id: "reagent_cart", label: "REAGENT CART", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "eyewash", label: "EYEWASH", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "chem_fridge", label: "CHEM FRIDGE", cat: "storage", tier: "cosmetic", w: 1, h: 2, animated: false, blocks: true },
    { id: "chem_island", label: "CHEM ISLAND", cat: "decor", tier: "cosmetic", w: 6, h: 1, animated: false, blocks: true },
    { id: "analyst_desk", label: "ANALYST DESK", cat: "workstation", tier: "functional", seat: true, w: 3, h: 1, animated: false, blocks: true, desc: D_WS },
    { id: "plan_pigeonhole", label: "PLAN PIGEONHOLE", cat: "storage", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "drafting_bay", label: "DRAFTING BAY", cat: "decor", tier: "cosmetic", w: 4, h: 1, animated: false, blocks: true },
    { id: "roll_stand", label: "ROLL STAND", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "paper_cutter", label: "PAPER CUTTER", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "pinboard_drawings", label: "PINBOARD DRAWINGS", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: false, flat: true },
    { id: "drafting_stool", label: "DRAFTING STOOL", cat: "lounge", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "maquette_shelf", label: "MAQUETTE SHELF", cat: "storage", tier: "cosmetic", w: 2, h: 2, animated: false, blocks: true },
    { id: "plan_file_low", label: "PLAN FILE LOW", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "pigment_drawers", label: "PIGMENT DRAWERS", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "roll_cubby", label: "ROLL CUBBY", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "layout_table", label: "LAYOUT TABLE", cat: "decor", tier: "cosmetic", w: 6, h: 1, animated: false, blocks: true },
    { id: "tech_desk", label: "TECH DESK", cat: "workstation", tier: "functional", seat: true, w: 2, h: 1, animated: false, blocks: true, desc: D_WS },
    { id: "proof_desk", label: "PROOF DESK", cat: "screens", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "card_catalog_tall", label: "CARD CATALOG TALL", cat: "storage", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "archive_desk", label: "ARCHIVE DESK", cat: "screens", tier: "cosmetic", w: 4, h: 1, animated: false, blocks: true },
    { id: "teletype_bench", label: "TELETYPE BENCH", cat: "decor", tier: "cosmetic", w: 6, h: 1, animated: false, blocks: true },
    { id: "sorting_desk", label: "SORTING DESK", cat: "screens", tier: "cosmetic", w: 4, h: 1, animated: false, blocks: true },
    { id: "story_board", label: "STORY BOARD", cat: "decor", tier: "cosmetic", w: 6, h: 1, animated: false, blocks: false, flat: true },
    { id: "archive_stack", label: "ARCHIVE STACK", cat: "storage", tier: "cosmetic", w: 1, h: 2, animated: false, blocks: true },
    { id: "document_case", label: "DOCUMENT CASE", cat: "storage", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "writer_desk", label: "WRITER DESK", cat: "screens", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "typing_chair", label: "TYPING CHAIR", cat: "lounge", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "news_proof_desk", label: "NEWS PROOF DESK", cat: "workstation", tier: "functional", seat: true, w: 2, h: 1, animated: false, blocks: true, desc: D_WS },
    { id: "armoured_cabinet", label: "ARMOURED CABINET", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "beacon_strip", label: "BEACON STRIP", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: false, flat: true },
    { id: "situation_monitor", label: "SITUATION MONITOR", cat: "screens", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: false, flat: true },
    { id: "traffic_monitor", label: "TRAFFIC MONITOR", cat: "screens", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: false, flat: true },
    { id: "watch_console", label: "WATCH CONSOLE", cat: "screens", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "duty_console_w", label: "DUTY CONSOLE W", cat: "workstation", tier: "functional", seat: true, w: 3, h: 2, animated: false, blocks: true, desc: D_WS },
    { id: "duty_console_e", label: "DUTY CONSOLE E", cat: "workstation", tier: "functional", seat: true, w: 3, h: 2, animated: false, blocks: true, desc: D_WS },
    { id: "operator_chair", label: "OPERATOR CHAIR", cat: "lounge", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "tactical_table", label: "TACTICAL TABLE", cat: "decor", tier: "cosmetic", w: 4, h: 1, animated: false, blocks: true },
    { id: "supervisor_desk", label: "SUPERVISOR DESK", cat: "workstation", tier: "functional", seat: true, w: 3, h: 2, animated: false, blocks: true, desc: D_WS },
    { id: "quote_rack", label: "QUOTE RACK", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "chart_screens", label: "CHART SCREENS", cat: "screens", tier: "cosmetic", w: 4, h: 1, animated: false, blocks: false, flat: true },
    { id: "clerk_console", label: "CLERK CONSOLE", cat: "screens", tier: "cosmetic", w: 5, h: 1, animated: false, blocks: true },
    { id: "exchange_board", label: "EXCHANGE BOARD", cat: "screens", tier: "cosmetic", w: 6, h: 1, animated: false, blocks: false, flat: true },
    { id: "tape_printer", label: "TAPE PRINTER", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "opening_bell", label: "OPENING BELL", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "trade_filing", label: "TRADE FILING", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "trade_coffee", label: "TRADE COFFEE", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "broker_desk", label: "BROKER DESK", cat: "screens", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "broker_chair", label: "BROKER CHAIR", cat: "lounge", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "senior_desk", label: "SENIOR DESK", cat: "workstation", tier: "functional", seat: true, w: 2, h: 1, animated: false, blocks: true, desc: D_WS },
    /* from his two picks of round 17 (2026-11-30): the code lab and the galley */
    { id: "dev_locker", label: "DEV LOCKER", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "arch_whiteboard", label: "ARCH WHITEBOARD", cat: "screens", tier: "cosmetic", w: 5, h: 1, animated: false, blocks: false, flat: true },
    { id: "test_bench", label: "TEST BENCH", cat: "screens", tier: "cosmetic", w: 5, h: 1, animated: false, blocks: true },
    { id: "build_board", label: "BUILD BOARD", cat: "screens", tier: "cosmetic", w: 5, h: 1, animated: false, blocks: false, flat: true },
    { id: "build_bench", label: "BUILD BENCH", cat: "screens", tier: "cosmetic", w: 5, h: 1, animated: false, blocks: true },
    { id: "server_closet", label: "SERVER CLOSET", cat: "screens", tier: "cosmetic", w: 2, h: 2, animated: false, blocks: true },
    { id: "dev_beanbag", label: "DEV BEANBAG", cat: "lounge", tier: "cosmetic", w: 2, h: 2, animated: false, blocks: true },
    { id: "snack_bar", label: "SNACK BAR", cat: "decor", tier: "cosmetic", w: 2, h: 3, animated: false, blocks: true },
    { id: "olive_lounge_chair", label: "OLIVE LOUNGE CHAIR", cat: "lounge", tier: "cosmetic", w: 2, h: 2, animated: false, blocks: true },
    { id: "standing_desk", label: "STANDING DESK", cat: "screens", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "dev_desk", label: "DEV DESK", cat: "screens", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "mesh_chair", label: "MESH CHAIR", cat: "lounge", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "divider_shelf", label: "DIVIDER SHELF", cat: "storage", tier: "cosmetic", w: 1, h: 3, animated: false, blocks: true },
    { id: "hwtest_desk", label: "HWTEST DESK", cat: "workstation", tier: "functional", seat: true, w: 2, h: 1, animated: false, blocks: true, desc: D_WS },
    { id: "prep_counter", label: "PREP COUNTER", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "bread_oven", label: "BREAD OVEN", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "coldstore_door", label: "COLDSTORE DOOR", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "rinse_sink", label: "RINSE SINK", cat: "decor", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "dishwasher", label: "DISHWASHER", cat: "decor", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    { id: "plate_shelf", label: "PLATE SHELF", cat: "storage", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: false, flat: true },
    { id: "finish_counter", label: "FINISH COUNTER", cat: "decor", tier: "cosmetic", w: 3, h: 1, animated: false, blocks: true },
    { id: "crockery_cupboard", label: "CROCKERY CUPBOARD", cat: "screens", tier: "cosmetic", w: 2, h: 1, animated: false, blocks: true },
    { id: "spice_shelf", label: "SPICE SHELF", cat: "storage", tier: "cosmetic", w: 1, h: 4, animated: false, blocks: true },
    { id: "hydro_herb_rack", label: "HYDRO HERB RACK", cat: "storage", tier: "cosmetic", w: 1, h: 3, animated: false, blocks: true },
    { id: "veg_bins", label: "VEG BINS", cat: "storage", tier: "cosmetic", w: 1, h: 2, animated: false, blocks: true },
    { id: "range_island", label: "RANGE ISLAND", cat: "decor", tier: "cosmetic", w: 8, h: 2, animated: false, blocks: true },
    { id: "serving_pass", label: "SERVING PASS", cat: "decor", tier: "cosmetic", w: 4, h: 1, animated: false, blocks: true },
    { id: "tray_rack", label: "TRAY RACK", cat: "storage", tier: "cosmetic", w: 1, h: 1, animated: false, blocks: true },
    // the space rooms painted for him (round 20, 2026-12-02): [id, label, cat, w, h, kind]. A seat is a crew workstation (its painted
    // console), a hung board is flat on the back wall and blocks nothing; the rest stand and block.
    ...[
      ['fusion_core', 'FUSION CORE', 'decor', 4, 3], ['breaker_cabinet', 'BREAKER CABINET', 'storage', 2, 1],
      ['coolant_valves', 'COOLANT VALVES', 'decor', 2, 1, 'hung'], ['shield_rack', 'SHIELDED CONTROL RACK', 'screens', 2, 1],
      ['capacitor_bank', 'CAPACITOR BANK', 'decor', 2, 1], ['coolant_pump', 'COOLANT PUMP', 'decor', 2, 1],
      ['dosimeter_rack', 'DOSIMETER RACK', 'storage', 1, 1], ['core_monitor', 'CORE MONITOR', 'screens', 2, 1],
      ['observation_slit', 'OBSERVATION SLIT', 'screens', 4, 1, 'hung'], ['reactor_console', 'REACTOR CONSOLE', 'screens', 3, 1, 'seat'],
      ['coolant_header', 'COOLANT HEADER', 'decor', 4, 1, 'hung'], ['freight_gate', 'FREIGHT GATE', 'decor', 3, 1],
      ['manifest_terminal', 'MANIFEST TERMINAL', 'screens', 2, 1, 'hung'], ['small_viewport', 'SMALL VIEWPORT', 'screens', 2, 1, 'hung'],
      ['cargo_loader', 'CARGO LOADER', 'decor', 3, 2], ['container_stack', 'CONTAINER STACK', 'storage', 2, 2],
      ['netted_cases', 'NETTED CASES', 'storage', 2, 1], ['lashing_cabinet', 'LASHING CABINET', 'storage', 1, 1], ['grav_jack', 'GRAV JACK', 'decor', 1, 1],
      ['scan_station', 'SCAN STATION', 'screens', 2, 1], ['trunk_pallet', 'TRUNK PALLET', 'storage', 2, 1], ['case_pallet', 'CASE PALLET', 'storage', 2, 1],
      ['o2_scrubber', 'O2 SCRUBBER', 'decor', 2, 2], ['water_tanks', 'WATER TANKS', 'decor', 2, 1], ['co2_rack', 'CO2 ADSORBER', 'decor', 2, 1],
      ['filter_locker', 'FILTER LOCKER', 'storage', 1, 1], ['pressure_regulator', 'PRESSURE REGULATOR', 'decor', 2, 1],
      ['vent_cassette', 'VENT CASSETTE', 'decor', 2, 1], ['atmo_analyzer', 'ATMOSPHERE ANALYZER', 'screens', 1, 1],
      ['o2_console', 'O2 TREND CONSOLE', 'screens', 2, 1, 'seat'], ['supply_blower', 'SUPPLY BLOWER', 'decor', 2, 1],
      ['telemetry_console', 'TELEMETRY CONSOLE', 'screens', 2, 1, 'seat'], ['return_blower', 'RETURN BLOWER', 'decor', 2, 1],
      ['airlock_hatch', 'AIRLOCK HATCH', 'decor', 3, 1], ['o2_rack', 'O2 CYLINDER RACK', 'storage', 2, 1],
      ['cycle_panel', 'CYCLE PANEL', 'screens', 2, 1, 'hung'], ['eva_suit_stand', 'EVA SUIT STAND', 'storage', 2, 1],
      ['helmet_locker', 'HELMET LOCKER', 'storage', 1, 1], ['tether_reel', 'TETHER REEL', 'decor', 1, 1], ['suit_bench', 'SUIT DIAG BENCH', 'screens', 2, 1],
      ['pressure_manifold', 'PRESSURE MANIFOLD', 'decor', 2, 1], ['decon_arch', 'DECON ARCH', 'decor', 4, 2], ['cryo_pod', 'CRYO POD', 'lab', 1, 1],
      ['scanner_cart', 'SCANNER CART', 'lab', 1, 1], ['revival_gurney', 'REVIVAL GURNEY', 'lab', 1, 2],
      ['cryo_mainframe', 'CRYO MAINFRAME', 'screens', 3, 1], ['cryo_manifold', 'CRYO MANIFOLD', 'decor', 2, 1],
      ['vitals_console', 'VITALS CONSOLE', 'screens', 2, 1, 'seat'], ['cryo_pod_frost', 'CRYO POD', 'lab', 1, 1],
      ['cryo_pod_clear', 'CRYO POD', 'lab', 1, 1], ['readout_pedestal', 'READOUT PEDESTAL', 'screens', 1, 1],
      ['nav_relay', 'NAV RELAY', 'screens', 2, 1, 'hung'], ['pilot_station', 'PILOT STATION', 'screens', 2, 2],
      ['inertial_gyro', 'INERTIAL GYRO', 'decor', 2, 1], ['flight_recorder', 'FLIGHT RECORDER', 'storage', 2, 1],
      ['antenna_amp', 'ANTENNA AMPLIFIER', 'decor', 2, 1], ['helm_viewport', 'FORWARD VIEWPORT', 'screens', 8, 1, 'hung'],
      ['holo_table', 'HOLO NAV TABLE', 'screens', 3, 2], ['helm_console', 'HELM CONSOLE', 'screens', 3, 1, 'seat'],
      ['copilot_console', 'CO-PILOT CONSOLE', 'screens', 3, 1, 'seat'], ['radar_cabinet', 'RADAR CABINET', 'screens', 1, 1],
      ['transceiver_rack', 'TRANSCEIVER RACK', 'screens', 1, 1], ['engineer_console', 'ENGINEER CONSOLE', 'screens', 3, 1, 'seat'],
      ['attitude_panel', 'ATTITUDE PANEL', 'screens', 2, 1, 'hung'],
    ].map(([id, label, cat, w, h, k]) => k === 'seat' ? { id, label, cat: 'workstation', tier: 'functional', seat: true, w, h, animated: false, blocks: true, desc: D_WS }
      : { id, label, cat, tier: 'cosmetic', w, h, animated: false, blocks: k !== 'hung', ...(k === 'hung' ? { flat: true } : {}) }),
    /* END ADDITIONS CATALOG */
  ];
  const displays = typeof DisplayProp !== 'undefined' ? DisplayProp : typeof module !== 'undefined' && module.exports && typeof require === 'function' ? require('./displayprop.js') : null;
  for (const c of displays?.catalog || []) {
    CATALOG.push(c); F[c.id] = (x,y,w,h,f) => displays.draw(ctx,c.id,x,y,f,remasterStyle(),now);
  }
  const BY_ID = {};
  // Picking and navigation reserve all three tiles of a wide industrial desk.
  if (typeof IndustrialTextures !== 'undefined') {
    const fitIndustrialDesks = () => {
      if (IndustrialTextures.enabled())
        for (const c of CATALOG) if (c.id === 'desk' || c.id === 'desk2') c.w = 3;
    };
    fitIndustrialDesks();
    IndustrialTextures.ready.then(fitIndustrialDesks);
  }
  for (const c of CATALOG) BY_ID[c.id] = c;
  /* DECK MARKINGS (2026-11-27): painted lines the station builder lays at the size of what they surround (the amber floor guide
     round a room's main group). Not catalogue pieces: no picker tile, no painted art of one size, never placed by hand. */
  const DECK_MARKS = [
    { id: "floor_guide", label: "FLOOR GUIDE", cat: "decor", tier: "cosmetic", w: 8, h: 6, animated: false, blocks: false, flat: true, desc: "A thin amber line painted on the deck round a room's main group. Walkable; furniture stands inside it." },
  ];
  for (const c of DECK_MARKS) BY_ID[c.id] = c;
  const CATS = CATALOG.reduce((o, c) => { (o[c.cat] = o[c.cat] || []).push(c); return o; }, {});

  /* STARTER — the shelf of essentials pinned above the ⚙ SYSTEMS drawers (build.js renders it).
     ~30 functional entries encode only a handful of POWERS, and a beginner who skipped the tutorial
     has no way to know which matter. This is that answer: THE SAME props the tutorial kit
     requisitions (tutorial.js KIT_SPEC — files, web, terminal, memory) plus STUDIO (media — the
     power users miss). Andrew's scope call 2026-08-18: capability grants ONLY — no BAY (that is
     conveyor equipment, not a necessity) and no workstation. The shelf stays for EVERY station
     until each power is placed, then retires; a placed prop granting the same power satisfies its
     tile (a VAULT counts for the INTEL CAB slot — the shelf tracks powers, not skins). Ids, not
     labels: the palette resolves each through BY_ID so a renamed prop can never strand the shelf. */
  const STARTER = ['war_intelcab', 'comms_dish', 'workbench', 'gigs_servercart', 'studio'];

  /* The display names for the two TIERS and every CATEGORY. These live HERE, with the catalog they
     describe, because more than one consumer needs them: build.js paints them on the palette tabs and
     propsearch.js matches against them (typing "systems" or "workstations" must find what the tab says).
     They used to be private to build.js and hand-copied into the test, which is a drift waiting to
     happen — a renamed tab would leave the test asserting a label no user can see. One map, one truth.
     A category with no entry is not an error: callers fall back to the id, uppercased. */
  const TIER_LABEL = { functional: '⚙ SYSTEMS', cosmetic: '✦ DECOR' };
  const CAT_LABEL = {
    workstation: 'WORKSTATIONS', workflow: 'WORKFLOW', capability: 'CAPABILITY', isolation: 'ISOLATION',
    command: 'COMMAND',   // G1b: mission surfaces — functional-but-not-capability (MISSION BOARD)
    screens: 'SCREENS', lab: 'LAB', storage: 'STORAGE', comms: 'COMMS', lounge: 'LOUNGE', decor: 'DECOR',
    yours: 'MADE BY YOU',   // player-made props (userprops.js): decoration only, one south view each
  };

  const compactTactical = Object.assign({}, BY_ID.bridge_tacticaltable, { w:5, h:3,
    footprintMigration:{from:{w:7,h:4},to:{w:5,h:3},dx:1,dy:1} });
  const projectionCatalog = () => typeof PropRemaster !== 'undefined' && typeof PropRemaster.isProjection==='function' && PropRemaster.isProjection();
  const spec = id => id === 'bridge_tacticaltable' && projectionCatalog() ? compactTactical : BY_ID[id] || null;
  const has = id => !!F[id];

  /* ---- ORIENTATION eligibility + AUTHORED TURNED VIEWS ---------------------------------------
     A prop that is not a floor decal turns ONLY where a view was drawn for that facing. Views live
     in the same F table under a `:` suffix, which no catalog id can collide with:

       F['chair']       r=0  SOUTH — faces the room. Every prop has this one.
       F['chair:w']     r=1  WEST  — turned left  (its front points to the left of the screen)
       F['chair:n']     r=2  NORTH — a genuine back view
       F['chair:e']     r=3  EAST  — turned right

     A WEST view is derived from the authored EAST one by mirroring unless drawn by hand: for a true
     side view that is exactly right — a chair facing left really is a chair facing right, reflected
     — and px()'s LSWAP re-lights it so the key stays west. Props the mirror cannot reach (raw path
     ops, lettering) must have both sides drawn, or they stay south-only.

     r=2 (a BACK view) is rarely worth authoring: it is a picture nobody deliberately places — you
     do not turn a cabinet to face away from the room. It is authored where the object genuinely
     reads from behind (a chair pushed under a desk, a seat with a body in it).

     facings() reads the F table directly, so this cannot drift: adding F['bench:e'] gives the bench
     that facing and the R key picks it up with no list to update. */
  const viewKey = (id, suffix) => id + ':' + suffix;
  const hasView = (id, suffix) => !!F[viewKey(id, suffix)];

  /* DECAL TURN — props that are pure FLOOR PAINT: no object silhouette at all, so turning the
     footprint IS the correct picture and no view needs authoring. `flat: true` on the catalog row
     already marks exactly these (rug / cablerun / hazardpad), and prop-flat-decal.test.js keeps that
     flag honest, so the eligibility is READ from the catalog rather than kept as a second list that
     could drift. Junctions (filter/merger/splitter) also draw flat, and are deliberately NOT here:
     their art encodes belt-lane DIRECTION, which is real routing config edited elsewhere — turning
     the picture without turning the routes would make the sprite lie about where boxes go. */
  const isDecal = id => { const s = spec(id); return !!(s && s.flat); };

  /* CLASSIC ROTATION IS FOR DECOR ONLY. The fully loaded industrial remaster adds
     authored desk/desk2 projections with a matching operator approach in world.js. A `tier:'functional'` prop is the projection of a REAL capability —
     an agent walks to it, sits at it, and it grants tools — so its orientation is load-bearing
     rather than decorative, and the approach/seat/routing seams all key off its front.
     `tier:'cosmetic'` props are furnishing, so those are the ones people get to aim however they
     like. Stated here because this is the one place that decides what a facing may draw: a turned
     view added to a functional prop by a later edit is inert, not a silent behaviour change. */
  const REMASTER_DIRECTIONAL = new Set(['desk','desk2','seatchair']);
  const rotatable = id => {
    const s=spec(id);
    return (remasterStyle() && REMASTER_DIRECTIONAL.has(id)) || (!!s && s.tier !== 'functional');
  };

  /* which fn draws prop `id` at facing `r`, whether it must be mirrored to get there, and whether it
     is the south art under a footprint TURN. Returns null when that facing has no honest picture —
     callers fall back to south rather than painting a lie. */
  function viewAt(id, r) {
    r &= 3;
    if (!has(id)) return null;
    if (!r) return { fn: F[id], mirror: 0, turned: 0 };
    if (!rotatable(id)) return null;
    if (isDecal(id)) return { fn: F[id], mirror: 0, turned: 1 };          // decal: transform the south art
    if (r === 2) return hasView(id, 'n') ? { fn: F[viewKey(id, 'n')], mirror: 0, turned: 0 } : null;
    // the two side facings are each other's mirror, so ONE authored profile serves both — whichever
    // side was drawn wins outright, and the other is that fn flipped (px()'s LSWAP re-lights it).
    const near = r === 3 ? 'e' : 'w', far = r === 3 ? 'w' : 'e';
    if (hasView(id, near)) return { fn: F[viewKey(id, near)], mirror: 0, turned: 0 };
    if (SYM_SET[id]) return null;                                          // its two sides are one picture — offer ONE
    return (hasView(id, far) && !NOMIR_SET[id]) ? { fn: F[viewKey(id, far)], mirror: 1, turned: 0 } : null;
  }
  /* SIDE_SYMMETRIC — props whose east and west views are the SAME picture, so only the east facing is
     offered. A table has no front: turned either way it is the same board, and offering both would
     put a step in the R cycle that changes nothing — which is the same lie as a facing that draws
     nothing. (A chair is not here: its two profiles genuinely face opposite ways.) */
  const SIDE_SYMMETRIC = ['loungetable', 'longtable', 'lowtable', 'glasstable', 'dinertable'];
  const SYM_SET = SIDE_SYMMETRIC.reduce((o, id) => (o[id] = 1, o), {});

  /* NO_MIRROR — props that must NOT be flipped, and why:
       text  — mirrored lettering is unreadable.
       path  — draws through raw ctx path ops / gradients, whose fillStyle px() never sees, so the
               light correction cannot reach it. Authorable later; not claimable now.
       flow  — logistics machinery whose art reads as a DIRECTION of travel (dock mouths, lane
               arrows). Same truth rule as the junctions above. */
  const NO_MIRROR = [
    'missionboard', 'trophycase', 'calwall', 'ticker', 'app_display', 'app_display_small', 'app_display_wide', 'app_display_stand',                                   // text
    'comms_dish', 'safe', 'vault', 'studio', 'bigscreen', 'holotable', 'chartwall',      // path
    'wartable', 'bridge_tacticaltable', 'bridge_consolebank', 'bridge_tacscreen', 'bridge_orderqueue', 'war_threatcore', 'vat',
    'research_corelens', 'research_trendpillar', 'etsy_dyevat', 'etsy_kiln',
    'gigs_thumbwall', 'gigs_amp', 'pub_outboundchute', 'treasury_pnl_holo',
    'intake', 'bay', 'outbox', 'filter', 'merger', 'splitter', 'joiner', 'loop', 'beltH', // flow
  ];
  const NOMIR_SET = NO_MIRROR.reduce((o, id) => (o[id] = 1, o), {});

  /* the honest facing set for a prop. The builder offers exactly these — never an R key that
     produces broken art — and R cycles through them in order rather than blindly adding 1. */
  function facings(id) {
    const out = [];
    for (let r = 0; r < 4; r++) if (viewAt(id, r)) out.push(r);
    return out.length ? out : [0];
  }
  const canRotate = id => facings(id).length > 1;
  const canMirror = id => !!has(id) && !NOMIR_SET[id];
  /* the next facing in a prop's OWN cycle — R and shift+R walk this, so a prop with only south+east
     skips straight between them instead of stopping on facings it cannot draw. */
  function nextFacing(id, r, dir) {
    const fs = facings(id);
    const i = fs.indexOf((r | 0) & 3);
    const step = (dir | 0) < 0 ? -1 : 1;
    return fs[((i < 0 ? 0 : i) + step + fs.length) % fs.length];
  }

  /* A TURN NEVER RESIZES AN UPRIGHT PROP. Two kinds of prop genuinely re-tile, and the difference is
     whether the footprint IS the object's plan:
       DECAL  — a 4x3 rug turned really is 3x4.
       PLAN   — a table's footprint is its TOP SURFACE seen from above, so a 3x1 long table turned
                really is a 1x3 one, and things stand on it accordingly (`surface: true` marks
                exactly these, and the deep view is authored for the swapped box).
     Remastered desks also reserve their actual table plan: the authored side view turns a 3x1
     desktop into a 1x3 one while its standing rise remains separate. Classic desks retain their
     original box and south-only eligibility.
     Everything else keeps its box. Getting that wrong shipped a visible defect in the earlier
     rotation lane: `arcade` is authored 1x2, that 2 was read as DEPTH, and a quarter turn made the
     cabinet twice as wide as itself — Andrew: "it literally changes the entire height and size of
     the machine and it makes no sense." The 2 is vertical drawing room for a tall object. */
  /* PLAN_FOOTPRINT — props whose box is the object's PLAN, so turning it really does swap the tiles:
     a 5x1 sofa turned is a 1x5 sofa running along a wall. Decals and tables qualify by their catalog
     flags (`flat` / `surface`); soft furniture has no such flag and is listed here. Everything else
     keeps its box — the arcade's second tile is HEIGHT, not depth. */
  const PLAN_FOOTPRINT = ['dinertable', 'booth', 'industrial_partition'];
  const PLAN_SET = PLAN_FOOTPRINT.reduce((o, id) => (o[id] = 1, o), {});
  const reTiles = id => isDecal(id) || !!PLAN_SET[id] || !!(spec(id) || {}).surface
    || (remasterStyle() && (id === 'desk' || id === 'desk2'));
  function footprintAt(id, r) {
    const s = spec(id); if (!s) return null;
    // the swap is gated on an HONEST view at that facing: a prop that falls back to its south art
    // must keep its south box too, or the ghost would reserve tiles the picture never fills.
    // a player-made side view carries its OWN box (same height, width from the side art), not a plain swap
    if ((r & 1) && s.user && s.side && viewAt(id, r)) return { w: s.side.w, h: s.side.h };
    return ((r & 1) && reTiles(id) && viewAt(id, r)) ? { w: s.h, h: s.w } : { w: s.w, h: s.h };
  }

  /* ---- live connector state (drives the connector_portal sprite). The world layer owns the data — it polls
     /api/connectors for each bound server's state and calls a tool-call pulse when an mcp__ tool fires — and
     pushes it here, so the prop draw stays a pure function of (geometry + this map). Keyed by connectorId. */
  const connState = {};          // connectorId -> { state, toolCount, firedAt }
  const PULSE_MS = 900;          // a firing packet decays 1 -> 0 over this window
  function setConnectorState(id, state, toolCount) {
    if (!id) return; const s = connState[id] || (connState[id] = {});
    s.state = state || 'offline'; if (toolCount != null) s.toolCount = toolCount;
  }
  function pulseConnector(id) { if (!id) return; (connState[id] || (connState[id] = {})).firedAt = now; notePulse(); }
  /* STILL (world.js STILL VERDICT): the latest stamp any harness pulse was fired at — a connector packet, a workbench flash,
     a tool-fire surge. Every pulse decays over the same PULSE_MS from its own stamp, so "some pulse is still decaying at t"
     is exactly "the latest stamp is under PULSE_MS old" (a pulse dropped since — a reconciled connector, a replaced bench
     pulse — can only keep it true a little longer: unsure is motion). One number: pulsing() walks no map, allocates nothing. */
  let lastPulseAt = 0;
  function notePulse() { if (now > lastPulseAt) lastPulseAt = now; }
  function connectorFired(id) { const s = id && connState[id]; return (s && s.firedAt) ? Math.max(0, 1 - (now - s.firedAt) / PULSE_MS) : 0; }
  /* reconcile against a SUCCESSFUL /api/connectors poll: any tracked connector ABSENT from the live list was
     removed/unbound server-side, so DROP it — else its portal would keep glowing green off a stale last-known
     state until reload. Called ONLY on a good poll; a FAILED poll never clears (keep-last-known, E4/E6f). */
  function reconcileConnectors(liveIds) {
    const keep = new Set(liveIds || []);
    for (const id of Object.keys(connState)) if (!keep.has(id)) delete connState[id];
  }

  /* live WORKBENCH pulse (drives the workbench sprite). The world layer calls pulseWorkbench(ok) when a
     shell.exec / verify.result fires (ok=false => a verify FAILED, the bench flashes red). One global pulse —
     every placed workbench glows, signalling "the agent is running code right now." */
  // ROOM-SCOPED (T1 finding): a shell/verify pulse must glow only the ACTING agent's OWN workbench, not every
  // placed bench on the floor. The world layer resolves the target instance (capPropFor('workbench', agentId))
  // and passes its propId; keyed by propId so two agents' benches pulse independently. pulseWorkbench(ok) with
  // no id falls back to a GLOBAL pulse (back-compat: a single-bench floor / a caller that can't resolve a room).
  let wbFiredAt = 0, wbBad = false;                 // global fallback (no propId)
  const wbInst = {};                                // propId -> { at, bad } per-instance pulse
  function pulseWorkbench(ok, id) {
    notePulse();
    if (id) { wbInst[id] = { at: now, bad: ok === false }; return; }
    wbFiredAt = now; wbBad = (ok === false);
  }
  // this workbench's pulse: its OWN instance pulse if it has one, else the global fallback (never both — an
  // instance that ever pulsed owns its glow and ignores the global, so a scoped pulse can't leak floor-wide).
  function workbenchFiredFor(id) {
    if (id && wbInst[id]) return { fired: Math.max(0, 1 - (now - wbInst[id].at) / PULSE_MS), bad: wbInst[id].bad };
    return { fired: wbFiredAt ? Math.max(0, 1 - (now - wbFiredAt) / PULSE_MS) : 0, bad: wbBad };
  }

  /* live JUKEBOX state (drives the jukebox sprite's dead-vs-live glow). Object=capability law: a placed
     jukebox grants the Spotify tools, but they're INERT until the user connects Spotify in TOOLSETS — so
     the sprite must read DEAD (dark, no bubble chase / no spinning disc / no lamps) when unconnected and
     only come alive (animated + gold floor glow) once /api/spotify/status reports connected:true. The
     world layer polls that endpoint and pushes the boolean here; the draw stays a pure function of it. */
  let jukeConnected = false;
  function setSpotifyConnected(on) { jukeConnected = !!on; }

  /* live CAPABILITY-PROP pulse (G0.1) — per placed INSTANCE, the connector/workbench idiom generalized:
     the world layer maps a firing tool to the prop that GRANTS it (fs->cabinet · web/browser->dish ·
     notebook/skill/recall/todo->notebook · image->studio · spotify->jukebox, via toolprops.js) and calls
     pulseProp(propId, capType); draw() overlays a bright surge in that capability's accent that decays
     1 -> 0 over PULSE_MS. Colors ride the station's semantic economy (amber=files, cyan=web/data,
     green=memory, magenta=media, gold=audio). */
  const CAP_GLOW = { cabinet: '#e8c860', dish: '#4ad9ff', notebook: '#41ff8a', studio: '#ff6ad5', jukebox: '#ffd34a' };
  const PROP_FAIL = '#ff5c5c';   // a DENIED/FAILED tool call — the workbench verify-red cue, generalized
  const propPulse = {};          // propId -> { at, cap, bad }
  // ok defaults true (the success surge). ok===false => a distinct RED failure cue (denied/errored tool call) —
  // TRUTH: a call that the gate denied or that errored never did the work, so it must NOT read as the green surge.
  function pulseProp(id, cap, ok) { if (!id) return; propPulse[id] = { at: now, cap: cap || '', bad: ok === false }; notePulse(); }

  // G2.3 — uncollected work: the world layer feeds the ReturnStore's pending crates here each frame; the OUTBOX
  // sprite stacks that many banked-product crates (cap 5 + counter). PER OUTBOX (10-03): a map propId -> count, so
  // each chute stacks only ITS line's waiting results (a bare number = every chute, the legacy single-outbox form).
  let outboxCrates = 0;
  function setOutboxCrates(n) { outboxCrates = (n && typeof n === 'object') ? n : Math.max(0, n | 0); }

  // G1b — the MISSION BOARD's live readout: `pins` = how many quests are OPEN in the (visible) quest log,
  // `hot` = a station-gap fix-it quest is currently open (the board breathes gold). The world layer feeds
  // both from the real quest projection (throttled ~1s) — the sprite stays a pure function of its inputs.
  let missionPins = 0, missionHot = false, missionJam = false, missionProposals = 0;
  // G4 feature 2: `proposals` (4th arg) = pending autojob PROPOSAL cards the agent pinned to the board (a distinct
  // amber stub vs the quest pins + the jam stub). Optional so existing 3-arg callers are unaffected.
  function setMissionPins(open, hot, jam, proposals) { missionPins = Math.max(0, open | 0); missionHot = !!hot; missionJam = !!jam; missionProposals = Math.max(0, proposals | 0); }
  // G3b — the TROPHY CASE's live readout: how many trophies are EARNED (real completed quests + milestones).
  // The world layer feeds it from the trophy projection (throttled ~1s); the sprite stays a pure function.
  let trophyCount = 0;
  function setTrophyCount(n) { trophyCount = Math.max(0, n | 0); }
  // Journey evolution is a second, non-gating truth on the case. The uncapped stage is the distinct-goal count;
  // the crown renders later goals as deeper light waves once its four physical beacon cells are filled.
  let journeyStage = 0;
  function setJourneyStage(n) { journeyStage = Math.max(0, n | 0); }
  function propFired(id) { const s = id && propPulse[id]; return (s && s.at) ? Math.max(0, 1 - (now - s.at) / PULSE_MS) : 0; }
  /* STILL (world.js STILL VERDICT, 2026-10-21): is any harness-driven pulse still decaying at `t` (the frame's clock) — a
     connector's packet, a workbench's shell/verify flash, a capability prop's tool-fire surge? Each plays PULSE_MS after
     the event that fired it; the bus wakes the first frame, and this keeps the decay at the normal pace wherever it is.
     O(1) and allocation-free (final fixes 10-21): one stamp, lastPulseAt — a for-in over connState (dictionary-mode once
     reconcileConnectors deletes from it) built a key list on every frame. */
  function pulsing(t) { return lastPulseAt > 0 && t - lastPulseAt < PULSE_MS; }

  /* draw one prop. f = {t, x, y, w, h} in LOCAL tile coords; `work` lights its screens.
     `live` (G0.2/G0.3, optional) carries the seated agent's TRUTHFUL activity: { heat, prog } — heat
     is real token/tool flow (0..1, ~2s decay, world.js heatFor); prog is a real published task
     fraction or null (live harness runs have none). Only ever passed for a lit assigned workstation. */
  /* THE OVERLAY PASS (2026-08-10). A prop whose art has to be split around a BODY registers here: draw()
     paints everything under the body, drawOver() paints what covers it. Exactly one prop needs it today —
     the BED, whose quilt has to lie over a sleeping agent while the pillow stays under its head — and the
     map is deliberately keyed by type so a prop with no entry costs the world layer one lookup and no
     behavior change. The world layer decides WHEN (world.js, the y-sorted item list). */
  const OVER = {
    bunk: (X, Y, W, H, o) => kit.bunkQuilt(X, Y, W, H, true, o.now),
  };
  function hitTest(f,x,y) {
    if(displays?.is(f.t))return !!displays.hit([f],{x,y});
    if(typeof PropRemaster==='undefined'||!PropRemaster.hitTest)return null;
    const w=(f.w||1)*TILE,h=(f.h||1)*TILE;
    let lx=x-f.x*TILE;const ly=y-f.y*TILE+surfaceLift(f);
    if(canMirror(f.t)&&f.m)lx=w-lx;
    return PropRemaster.hitTest(f.t,['s','w','n','e'][(f.r|0)&3],lx,ly,w,h);
  }
  // Select the rendered silhouette, separate from its tile occupancy.
  const selectionMasks = new WeakMap();
  function selectionBounds(f) {
    const mask=shadowMask(f);if(!mask)return null;
    let bounds=selectionMasks.get(mask);
    if(bounds===undefined){
      const pixels=mask.getContext('2d').getImageData(0,0,mask.width,mask.height).data;
      let left=mask.width,top=mask.height,right=-1,bottom=-1;
      for(let y=0;y<mask.height;y++)for(let x=0;x<mask.width;x++)if(pixels[(y*mask.width+x)*4+3]>=128){
        left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
      }
      bounds=right<left?null:{x:left-16,y:top-48,width:right-left+1,height:bottom-top+1};
      selectionMasks.set(mask,bounds);
    }
    return bounds?{x:f.x*TILE+bounds.x,y:f.y*TILE-surfaceLift(f)+bounds.y,width:bounds.width,height:bounds.height}:null;
  }
  function hasOver(t) { return !!OVER[t]; }
  function drawOver(f) {
    const fn = OVER[f && f.t]; if (!fn) return;
    const lift = surfaceLift(f);
    if(typeof PropRemaster!=='undefined'&&PropRemaster.drawForeground&&PropRemaster.drawForeground(ctx,f.t,'s',f.x*TILE,f.y*TILE-lift,(f.w||1)*TILE,(f.h||1)*TILE,canMirror(f.t)&&!!f.m))return;
    fn(f.x * TILE, f.y * TILE - lift, (f.w || 1) * TILE, (f.h || 1) * TILE, { x: f.x, now });
    noteClock(f.t === 'bunk' ? quiltBreathEdge(now) : now);   // STILL: the native covers run on the clock (the bunk's breath steps)
  }
  /* the occupied quilt's breath (bunkQuilt): a 1px step while sin(now / 2000) > 0.2. Its next edge is the next time the
     phase crosses asin(0.2) or PI - asin(0.2) — computed, so a sleeper is redrawn the vsync it breathes, not 33 ms on. */
  function quiltBreathEdge(t) {
    const TAU = Math.PI * 2, a1 = Math.asin(0.2), a2 = Math.PI - a1;
    const ph = ((t / 2000) % TAU + TAU) % TAU;
    const d = ph < a1 ? a1 - ph : ph < a2 ? a2 - ph : TAU - ph + a1;
    return t + Math.max(1, d * 2000);
  }
  /* SEAT-FRONT OVERLAY (stool-sit lane): ONLY the front rim of a single-tile seat's pad, redrawn by the
     world layer just IN FRONT of the body sitting on it, so the sitter's lap tucks INTO the pad instead
     of floating over it — the couch's sort-in-front trick at single-seat scale. The rows repainted here
     are byte-for-byte the same rows F.stool / F.chair already drew (sorted just BEHIND the sitter); a
     divergent copy would ghost a second seat when the body wanders mid-frame. Keep them in lockstep. */
  function drawSeatFront(f) {
    const lift = surfaceLift(f);
    const x = f.x * TILE, y = f.y * TILE - lift;
    const r = RAMP.steel;
    if (typeof DeskSeats !== 'undefined' && DeskSeats.drawFront(ctx, f, x, y, TILE, draw)) return;   // a turned desk over its sitter
    const sv = typeof SeatViews !== 'undefined' && SeatViews.entry(f);   // a painted seat view's own rows over its sitter (SeatViews)
    if (sv && sv.band) { ctx.save(); ctx.beginPath(); ctx.rect(x - TILE, y + sv.band[0], ((f.w || 1) + 2) * TILE, sv.band[1]); ctx.clip(); try { draw(f, false); } finally { ctx.restore(); } return; }
    if (f.t === 'stool' && typeof PropRemaster !== 'undefined' && PropRemaster.enabled('stool')) {
      // Redraw the same authored near rim around the sitter; the seat anchor is unchanged.
      ctx.save(); ctx.beginPath(); ctx.rect(x+2,y+3,8,3); ctx.clip();
      try { draw(f,false); } finally { ctx.restore(); }
      return;
    }
    if (f.t === 'stool') {
      px(x + 2, y + 3, 8, 1, '#2f6a62');                          // pad south face (lower body row)
      px(x + 2, y + 3, 1, 1, '#4a8a82'); px(x + 9, y + 3, 1, 1, '#26554e');
      px(x + 3, y + 3, 1, 1, '#26554e'); px(x + 8, y + 3, 1, 1, '#26554e');   // piping stitches
      px(x + 3, y + 4, 6, 1, r.dk);                               // rounded underside rim
      px(x + 4, y + 5, 4, 1, shade(r.dk, -0.30));               // seat AO onto the stem
    } else if (f.t === 'chair') {
      if (typeof IndustrialTextures !== 'undefined' && IndustrialTextures.enabled()) {
        // Repeat the same authored facing and mirror through the pad's near rim.
        // A rotated chair must not acquire the south-facing seat over its sitter.
        ctx.save(); ctx.beginPath(); ctx.rect(x, y + 6, TILE, 3); ctx.clip();
        try { draw(f, false); } finally { ctx.restore(); }
        return;
      }
      px(x + 2, y + 6, 8, 1, '#2f6a62');                          // pad south row
      px(x + 3, y + 6, 1, 1, '#26554e'); px(x + 8, y + 6, 1, 1, '#26554e');   // seat stitches
      px(x + 2, y + 7, 8, 1, r.face); px(x + 2, y + 7, 3, 1, r.lit);          // front lip
      px(x + 3, y + 8, 6, 1, r.dk);                               // rounded skirt
    } else if (F[f.t] && RECLINER_FRONT_Y[f.t] != null) {
      /* A PROFILE SEAT covers its sitter with the whole near arm, not a pad rim: at this scale that arm
         IS what a person's shins disappear behind (the stool's 2-row sliver would leave the legs
         hanging in front of the chair). Rather than copy those rows — the drift the lockstep note above
         warns about — CLIP the seat's own drawing function to the band at and below its seat line and
         run it again. Same code, so the overlay can never disagree with the base about what the chair
         looks like, and a future edit to F.recliner is carried automatically.
         Known and accepted cost: the arm-crown keyEdge is a 0.28-alpha 6x1px line, so on an OCCUPIED
         seat it lands twice and reads a shade brighter. The unoccupied art is untouched. */
      const w = (f.w || 1) * TILE, h = (f.h || 1) * TILE;
      ctx.save();
      ctx.beginPath(); ctx.rect(x - TILE, y + RECLINER_FRONT_Y[f.t], w + 2 * TILE, h + TILE); ctx.clip();
      try { F[f.t](x, y, w, h, f); } finally { ctx.restore(); }
    }
  }

  function draw(f, work, live) {
    if (f.t === 'bay' && !f.deskId && typeof WorkstationArt !== 'undefined' && WorkstationArt.draw)
      return WorkstationArt.draw(ctx, PropSprites, f, work, live, TILE);
    const fn = F[f.t]; if (!fn) { if (USER_ID.test(String(f.t || ''))) drawUserPlaceholder(f.x * TILE, f.y * TILE, (f.w || 1) * TILE, (f.h || 1) * TILE); return; }
    // MOUNT LIFT. A surface-standing prop is the SAME art as a floor prop, drawn higher: every prop
    // function anchors its contact to its own footprint bottom, so lifting the origin lifts the whole
    // thing and keeps every internal offset valid. This is deliberately the only place the lift is
    // applied — a prop function must never bake its own mount height.
    const lift = surfaceLift(f);
    const X = f.x * TILE, Y = f.y * TILE - lift, W = (f.w || 1) * TILE, H = (f.h || 1) * TILE;
    const o = { x: f.x, work: !!work, appId:f.appId, appCreatedAt:f.appCreatedAt, wallMounted:f.wallMounted, agentId: f.agentId || null, dockName: f.dockName || null, door: f.door || null, tagRoom: f.tagRoom || null };
    o.harnessWork=!!live?.harnessWork;
    o.kitB=f.t==='desk2';o.panelRole=live?.panelRole;
    o.occupied = live && typeof live.occupied === 'boolean' ? live.occupied : !!work;
    o.still = !!(live && live.still);
    o.scanning = !!(live && live.scanning);
    if (live) { o.heat = +live.heat || 0; o.prog = (live.prog == null) ? null : Math.max(0, Math.min(1, +live.prog || 0)); }
    if (f.t === 'connector_portal') {                 // a bound portal rides its connector's live state
      const cid = f.connectorId || null;
      o.bound = !!cid;
      o.state = cid ? ((connState[cid] && connState[cid].state) || 'offline') : 'unbound';
      o.fired = connectorFired(cid);
    }
    if (f.t === 'workbench') { const wf = workbenchFiredFor(f.id); o.fired = wf.fired; o.bad = wf.bad; }   // shell/verify pulse (room-scoped by propId)
    if (typeof PropRemaster !== 'undefined' && PropRemaster.isProjection && PropRemaster.isProjection() && f.t !== 'workbench' && f.t !== 'connector_portal') {
      o.fired = propFired(f.id); o.bad = !!(o.fired && propPulse[f.id] && propPulse[f.id].bad);
    }
    if (f.t === 'bunk') o.sleeper = !!f.sleeper;      // a dormant body is IN it → hold the quilt back for drawOver
    if (f.t === 'jukebox') o.live = jukeConnected;   // dead until Spotify is connected in TOOLSETS (object=capability truth)
    if (f.t === 'outbox') o.crates = (outboxCrates && typeof outboxCrates === 'object') ? Math.max(0, outboxCrates[f.id] | 0) : outboxCrates;   // G2.3: THIS chute's uncollected results stack as crates
    if (f.t === 'missionboard') { o.pins = missionPins; o.hot = missionHot; o.jam = missionJam; o.proposals = missionProposals; }   // G1b/G1c: open quests pinned + the station-gap beacon + the routine-JAM amber stub; G4: pending autojob PROPOSAL cards
    if (f.t === 'trophycase') { o.trophies = trophyCount; o.journeyStage = journeyStage; }   // earned trophies + distinct reached-goal crown beacons
    /* ORIENTATION. `r` = quarter turns clockwise (0 = south, the shipped facing), `m` = mirrored.
       Both are re-checked against what this prop's art can HONESTLY do rather than trusted from the
       record: a saved station outlives catalog changes, and a prop that lost its turned view must
       fall back to facing south, never render a lie.
       Two ways a facing gets drawn (viewAt picks): an AUTHORED view, blitted straight into the box
       it was drawn for; or, for a floor DECAL only, the south art under a footprint transform —
       exact 90° turns on integer offsets, so pixel-exact with no resampling or smoothing. */
    const rack = f.t==='plate_shelf' && typeof PropRemaster!=='undefined' &&
      PropRemaster.detailFinish && PropRemaster.enabled(f.t,'s');
    const want = rack ? 0 : (f.r | 0) & 3;
    if(f.t==='viewport' && companionPanes.has(f.id))o.starPane=true;
    const view = viewAt(f.t, want) || viewAt(f.t, 0) || { fn: fn, mirror: 0, turned: 0 };
    // the user's flip COMPOSES with the view's own (west = east mirrored): flipping a west-facing
    // prop lands back on the east art, which is correct — two mirrors cancel.
    const mir = (((canMirror(f.t) && f.m) ? 1 : 0) ^ view.mirror) & 1;
    // Only a DECAL gets the footprint transform. An authored view is already drawn for the box it
    // occupies, so it is blitted straight in — turned art must never be turned twice.
    const rot = view.turned ? want : 0;
    if (rot || mir) {
      const BW = (rot & 1) ? H : W, BH = (rot & 1) ? W : H;
      ctx.save();
      // INTEGER affines, not ctx.rotate(): cos/sin of PI/2 carry ~1e-16 error, which would put every
      // painted rect a hair off the pixel grid. transform() with exact 0/±1 keeps a quarter turn a
      // pure pixel remap — (x,y) -> (-y,x) clockwise — so turned art stays as crisp as unturned art.
      if (rot === 1) { ctx.translate(X + W, Y); ctx.transform(0, 1, -1, 0, 0, 0); }
      else if (rot === 2) { ctx.translate(X + W, Y + H); ctx.transform(-1, 0, 0, -1, 0, 0); }
      else if (rot === 3) { ctx.translate(X, Y + H); ctx.transform(0, -1, 1, 0, 0, 0); }
      else ctx.translate(X, Y);
      if (mir) { ctx.translate(BW, 0); ctx.scale(-1, 1); }
      ctx.translate(-X, -Y);                 // the fns draw at absolute coords; rebase onto the box
      MIRROR = !!mir;
      // finally, not a plain call: a throwing prop must never strand MIRROR set (it would re-light
      // every prop drawn after it this frame) or leak an unbalanced ctx state onto the world pass.
      _curId = f.t; inkBegin(f.t); drawWrapped = false; nativeClock = NaN;
      try { view.fn(X, Y, BW, BH, o); } finally { MIRROR = false; ctx.restore(); inkEnd(); _curId = null; }
    } else {
      _curId = f.t; inkBegin(f.t); drawWrapped = false; nativeClock = NaN;
      try { view.fn(X, Y, W, H, o); } finally { inkEnd(); _curId = null; }
    }
    // STILL: what the remaster reported; else a native draw's declared clock; else a plain native draw runs on its own clock.
    // A prop with a harness signal on it is motion; its own art loop alone is ambient (AMBIENT PROP ART, above)
    const artClock = drawWrapped ? drawClock : nativeClock === nativeClock ? nativeClock : now;
    if (propSignal(f, o)) noteClock(artClock); else noteAmbient(artClock);
    /* the status overlays below stay in SCREEN space on the EFFECTIVE box: a progress bar or a
       tool-fire charge bar reads left-to-right regardless of which way its prop is turned. */
    // G0.3 ACTIVITY-HEAT WASH: real token/tool flow burns the working screens brighter + shimmers faster
    // (the monitors live in the prop's upper band); a stalled run cools back to the base work-glow in ~2s.
    const authoredScreen = authoredScreenOf(f);
    if (o.work && o.heat > 0 && !authoredScreen && !(remasterStyle() && (f.t === 'desk' || f.t === 'desk2'))) {
      const hshim = 0.72 + 0.28 * Math.sin(now / (170 - 110 * o.heat));
      glow(X + 1, Y - 4, W - 2, Math.min(H + 4, 11), scr(o.x), (0.08 + 0.36 * o.heat) * hshim);
    }
    // G0.2 PROGRESS STRIP: drawn ONLY when a REAL fraction was published (the 'task' contract's
    // prog/dur) — a live harness run has no knowable % and never gets a bar (honesty law).
    if (o.work && o.prog != null) {
      const pw = Math.max(1, Math.round((W - 6) * o.prog));
      px(X + 2, Y - 6, W - 4, 3, '#06090c');            // strip housing above the crown
      px(X + 3, Y - 5, W - 6, 1, '#12251a');            // dark channel
      px(X + 3, Y - 5, pw, 1, '#62ff9e');               // the honest fraction
      glow(X + 3, Y - 6, pw, 3, '#62ff9e', 0.35);
    }
    // G0.1 TOOL-FIRE SURGE: this instance's tool just RESOLVED — a hot core wash + wider halo in the
    // capability accent, plus a charge bar draining shut across the crown. BOLD by design (the CRT-lab
    // law: effects read from across the room), gone in under a second. A DENIED/FAILED call surges RED
    // instead (the workbench verify-red cue) — a call the gate refused never did the work, so it must
    // never read as the green success surge (truthful-telemetry law).
    const pf = propFired(f.id);
    if (pf > 0) {
      const ps = propPulse[f.id];
      const acc = (ps && ps.bad) ? PROP_FAIL : (CAP_GLOW[(ps && ps.cap) || ''] || '#c7ffe0');
      glow(X - 1, Y - 3, W + 2, H + 4, acc, 0.10 + 0.32 * pf);               // outer halo
      glow(X + 1, Y - 1, Math.max(2, W - 2), Math.max(2, H - 2), acc, 0.28 * pf);   // hot core
      px(X, Y - 3, Math.max(1, Math.round(W * pf)), 1, acc);                 // draining charge bar
      noteClock(now);   // STILL: the surge decays and the bar drains every frame
    }
  }

  /* ======================= CAST SHADOWS + EMISSIVE LIGHT (world overhaul, 2026-09-03) =======================
     Two things every prop in a shipped pixel-art game has and ours had neither of:

     1. A CAST SHADOW ON THE DECK. `shadow2` is a contact line — the 2px dark seam where the object meets the
        floor. It seats the prop but it does not give it HEIGHT. The station's key light is high and
        north-west (every prop's sheen is west-biased, every top face is north-lit), so a standing object
        throws a soft pool to its SOUTH-EAST. Painted by world.js in ONE pass over the deck (after the floor
        decals, before the y-sorted items), so a shadow lands on rugs and under neighbours and never on top of
        another prop's body. Hard-edged stepped rects, not a blur — the light idiom is dithered steps.
        A table-top object (mount:'surface') casts nothing: its shadow would fall on the table, which the
        table's own art already carries. Floor decals (flat) cast nothing: paint has no height.

     2. EMITTED LIGHT. A lit screen, a plasma core, a kiln, a desk lamp — these are light SOURCES, and until
        now they lit nothing: the lightmap only knows the ceiling fixtures. `lightOf` answers, per prop,
        "what colour, how far, how strong" and world.js paints it as an additive pool over the lightmap each
        frame (drawPropLights), so the floor and anything standing near a source takes its colour. Screens
        flicker; fire and plasma breathe; lamps hold steady. `work` gates a workstation: an idle desk's CRT is
        a dark slab (that is what the art shows), so it emits only while its agent is actually working —
        truthful telemetry, not a mood light. Values are WORLD px (TILE = 12), authored for camera scale 2. */
  const SHADOW_RGB = '8,10,24';                     // a shadow has a colour: cool, the bounce-lit unlit side
  // standing height in shadow REACH px beyond the footprint's south-east edges; footprint h>=2 adds its own
  const SHADOW_TALL = { vault: 4, core: 4, connector_portal: 3, arcade: 3, arcade2: 3, bookshelf: 3, rackV: 3, cryopod: 3,
    telescope: 2, telescope_r: 2, tallplant: 2, quarters_vending: 3, quarters_lockerbank: 3, jukebox: 3, pinball: 2, safe: 3,
    war_intelcab: 3, comms_beacon: 3, bridge_relaystack: 3, incubator: 2, fabricator: 3, vat: 3, etsy_kiln: 3, etsy_dyevat: 2,
    commswall: 3, bigscreen: 3, calwall: 2, chartwall: 2, arc_indexwall: 2, weaponrack: 2, weaponrack_r: 2, shelf: 2, rack: 2,
    war_threatcore: 3, bridge_dispatch_pylon: 3, research_corelens: 3, research_trendpillar: 3, pub_outboundchute: 3,
    punchbag: 2, punchbag_r: 2, camerarig: 2, camerarig_r: 2, treasury_token_furnace: 3, monstera: 1, tv: 2, couch: 1 };
  // Cache only silhouette geometry: work lights and animation never change the shadow.
  // A sheared, vertically compressed silhouette projects the standing sprite onto the deck.
  const shadowMasks = new Map();
  function shadowMask(f) {
    if (typeof document === 'undefined') return null;
    const key=[f.t,f.w||1,f.h||1,f.r||0,f.m||0,
      typeof IndustrialTextures !== 'undefined' && IndustrialTextures.enabled(), remasterStyle()].join('|');
    if(shadowMasks.has(key)) {
      const cached=shadowMasks.get(key),g=cached.getContext('2d');
      if(g && !(g.isContextLost && g.isContextLost()))return cached;
      shadowMasks.delete(key);
    }
    const cv=document.createElement('canvas'), W=(f.w||1)*TILE,H=(f.h||1)*TILE;
    cv.width=W+32;cv.height=H+56;
    const g=cv.getContext('2d');if(!g)return null;
    const previous=ctx, time=now, previousSilhouette=buildingShadowSilhouette;
    try {
      ctx=g;now=0;buildingShadowSilhouette=true;g.imageSmoothingEnabled=false;
      const shape={t:f.t,x:16/TILE,y:48/TILE,w:f.w||1,h:f.h||1,r:f.r||0,m:f.m||0};
      draw(shape,false,null); // first draw also resolves the own-hue outline cache
      g.clearRect(0,0,cv.width,cv.height);draw(shape,false,null);
      g.globalCompositeOperation='source-in';g.fillStyle='rgb('+SHADOW_RGB+')';g.fillRect(0,0,cv.width,cv.height);
    } finally {ctx=previous;now=time;buildingShadowSilhouette=previousSilhouette;}
    if(shadowMasks.size>=256)shadowMasks.clear();
    if(cv.addEventListener)cv.addEventListener('contextlost',()=>{if(shadowMasks.get(key)===cv)shadowMasks.delete(key);},{once:true});
    shadowMasks.set(key,cv);return cv;
  }

  /* Optional local-light response, painted immediately after the authoritative prop.
     A frozen shadow silhouette is safe only for rigid art. Live piles, quilts and
     moving effects are deliberately absent: they may remove opaque pixels at runtime.
     Screens/lamps inside these rigid casings retain their real per-frame content. */
  const LIGHT_RESPONSE_TYPES = new Set(('desk desk2 console consoleL pixelrig bench crate boxes goldcrate safe vault rack rackV shelf ' +
    'war_intelcab quarters_lockerbank quarters_minifridge bookshelf stool chair couch booth recliner recliner_r ' +
    'sidetable lowtable glasstable dinertable loungetable longtable bridge_tacticaltable dinerchair podchair plant bookstack toolbox').split(' '));
  /* 4x the old 96 entries / 256 Ki px (2026-10-20, "eats my PC's resources"). Each on-screen rigid prop looks up one
     overlay per frame, so a frame's visible props are a cyclic working set, and an LRU smaller than that misses on
     EVERY lookup: once a view needed more overlays than the old budget held, every one was rebuilt every frame (a mask
     readback, a pass over every pixel, a new canvas each). Past this budget it is the same plain LRU as before: what is
     drawn never changes, only what it costs. At most 4 MiB of RGBA overlays; the pixel bound binds first (the smallest
     overlay, a 1x1 footprint's, is 44 x 68 px: at most 350 of them). */
  const RESPONSE_LIMIT = 384, RESPONSE_PIXELS = 1048576, RESPONSE_SINGLE = 65536;
  const RESPONSE_SHADE = [8,10,18];
  const lightResponses = new Map();
  // shadow mask canvas -> Uint8Array, 1 where its alpha >= 250: read back ONCE per mask. shadowMask never repaints a
  // mask (a lost one is replaced by a new canvas), so a new light on a known mask costs no readback.
  const maskOpaque = new WeakMap();
  let responsePixels = 0;
  const responseMetrics = { builds: 0, hits: 0, evictions: 0, failures: 0, draws: 0 };
  const responseClamp = (v,a,b) => Math.max(a,Math.min(b,v));
  function dropResponse(key) {
    const old=lightResponses.get(key);if(!old)return;
    responsePixels-=old.pixels;lightResponses.delete(key);
  }
  function invalidateLightResponse() { lightResponses.clear();responsePixels=0; }
  function lightResponseStats() {
    return Object.assign({},responseMetrics,{entries:lightResponses.size,pixels:responsePixels,bytes:responsePixels*4,maxEntries:RESPONSE_LIMIT,
      maxPixels:RESPONSE_PIXELS,maxBytes:RESPONSE_PIXELS*4,maxSinglePixels:RESPONSE_SINGLE,supportedTypes:LIGHT_RESPONSE_TYPES.size});
  }
  function responseSample(light) {
    if(!light||!Array.isArray(light.color)||light.color.length!==3||!light.color.every(Number.isFinite)||
      !Number.isFinite(light.strength)||light.strength<=0)return null;
    const strength=Math.round(responseClamp(light.strength,0,1)*8)/8;if(!strength)return null;
    const color=light.color.map(v=>Math.min(255,Math.round(responseClamp(v,0,255)/16)*16));
    const dx=Number.isFinite(light.dx)?light.dx:0,dy=Number.isFinite(light.dy)?light.dy:0;
    const direction=Math.hypot(dx,dy)>.001?((Math.round(Math.atan2(dy,dx)/(Math.PI/4))%8)+8)%8:-1;
    const angle=direction*Math.PI/4;
    return{color,strength,direction,dx:direction<0?0:Math.cos(angle),dy:direction<0?0:Math.sin(angle)};
  }
  function responseOverlay(f,light) {
    const mask=shadowMask(f);if(!mask)return null;
    const key=[f.t,f.w||1,f.h||1,f.r||0,f.m||0,light.direction,light.strength,...light.color].join('|');
    let hit=lightResponses.get(key);
    if(hit) {
      const g=hit.cv.getContext('2d');
      if(hit.mask===mask&&g&&!(g.isContextLost&&g.isContextLost())) {
        lightResponses.delete(key);lightResponses.set(key,hit);responseMetrics.hits++;return hit.cv;
      }
      dropResponse(key);
    }
    const w=mask.width,h=mask.height,pixels=w*h;
    if(pixels>RESPONSE_SINGLE)return null;
    let opaque=maskOpaque.get(mask);
    if(!opaque||opaque.length!==pixels) {
      const alpha=mask.getContext('2d').getImageData(0,0,w,h).data;
      if(alpha.length!==pixels*4)return null;
      // Ignore the translucent spill already carried by old art. A physical rim
      // belongs to its opaque casing, not to a halo or a contact shadow on the deck.
      opaque=new Uint8Array(pixels);
      for(let i=0;i<pixels;i++)if(alpha[i*4+3]>=250)opaque[i]=1;
      maskOpaque.set(mask,opaque);
    }
    let minX=w,minY=h,maxX=-1,maxY=-1;
    const solid=(x,y)=>x>=0&&y>=0&&x<w&&y<h&&opaque[y*w+x]===1;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(solid(x,y)) {
      minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
    }
    if(maxX<0)return null;
    const cv=document.createElement('canvas');cv.width=w;cv.height=h;
    const g=cv.getContext('2d');if(!g||!g.createImageData||!g.putImageData)return null;
    const image=g.createImageData(w,h),out=image.data;
    const cx=(minX+maxX)/2,cy=(minY+maxY)/2,rx=Math.max(1,(maxX-minX)/2),ry=Math.max(1,(maxY-minY)/2);
    const span=Math.abs(light.dx)+Math.abs(light.dy)||1,sx=Math.round(light.dx),sy=Math.round(light.dy);
    const grey=light.color.reduce((sum,v)=>sum+v,0)/3;
    const tint=light.color.map(v=>Math.round(v*.45+grey*.55));
    // Fit the existing silhouette response to the surface. A narrow cold
    // return on glass, a broken specular lip on enamel, a soft diffuse
    // lobe on cloth. The light key and overlay pool are unchanged.
    const finish=typeof AuroraSky!=='undefined'&&AuroraSky.patina;
    const cloth=finish&&/^(?:couch|recliner|recliner_r|booth|chair|dinerchair|podchair|stool)$/.test(f.t);
    const glass=finish&&f.t==='glasstable';
    const enamel=finish&&/^(?:quarters_lockerbank|quarters_minifridge|console|consoleL|desk|desk2|bench|rack|rackV|toolbox|safe)$/.test(f.t);
    const rimGain=glass ? .29 : enamel ? .21 : cloth ? .043 : .105;
    const faceGain=glass ? .039 : enamel ? .069 : cloth ? .084 : .055;
    for(let y=minY;y<=maxY;y++)for(let x=minX;x<=maxX;x++) {
      if(!solid(x,y))continue;
      const facing=responseClamp(.5+(((x-cx)/rx)*light.dx+((y-cy)/ry)*light.dy)/(2*span),0,1);
      const rim=light.direction>=0&&!solid(x+sx,y+sy);
      const shadeA=light.strength*.12*Math.pow(1-facing,1.4);
      const tintA=light.strength*(faceGain*facing+(rim?rimGain:0));
      const a=tintA+shadeA*(1-tintA),i=(y*w+x)*4;
      if(!a)continue;
      for(let c=0;c<3;c++)out[i+c]=Math.round((tint[c]*tintA+RESPONSE_SHADE[c]*shadeA*(1-tintA))/a);
      out[i+3]=Math.round(a*255);
    }
    g.putImageData(image,0,0);
    while(lightResponses.size>=RESPONSE_LIMIT||responsePixels+pixels>RESPONSE_PIXELS) {
      dropResponse(lightResponses.keys().next().value);responseMetrics.evictions++;
    }
    hit={cv,mask,pixels};lightResponses.set(key,hit);responsePixels+=pixels;responseMetrics.builds++;
    if(cv.addEventListener)cv.addEventListener('contextlost',()=>{if(lightResponses.get(key)===hit)dropResponse(key);},{once:true});
    return cv;
  }
  function canLightResponse(f) {
    if(!f||!LIGHT_RESPONSE_TYPES.has(f.t)||!has(f.t)||(spec(f.t)||{}).flat||
      !Number.isFinite(f.x)||!Number.isFinite(f.y))return false;
    const w=f.w==null?1:f.w,h=f.h==null?1:f.h;
    return Number.isInteger(w)&&Number.isInteger(h)&&w>=1&&h>=1&&(w*TILE+32)*(h*TILE+56)<=RESPONSE_SINGLE;
  }
  function drawLightResponse(f,light) {
    if(!ctx||!canLightResponse(f)||(ctx.isContextLost&&ctx.isContextLost()))return false;
    const sample=responseSample(light);if(!sample)return false;
    let image;
    try {image=responseOverlay(f,sample);} catch(_) {responseMetrics.failures++;return false;}
    if(!image)return false;
    const lift=surfaceLift(f);
    ctx.save();
    try {
      ctx.globalCompositeOperation='source-over';ctx.imageSmoothingEnabled=false;
      ctx.drawImage(image,f.x*TILE-16,f.y*TILE-48-lift);responseMetrics.draws++;
    } catch(_) {responseMetrics.failures++;return false;
    } finally {ctx.restore();}
    return true;
  }
  // Project each silhouette once. Repeating skewed translucent canvas blits for
  // the whole station stalls the GPU; a straight blit of this 4x raster retains
  // the shaped penumbra and remains sharp through the normal camera zoom range.
  const projectedShadows = new WeakMap();
  const contactShadows = new WeakMap();
  function contactShadow(mask,h){
    if(contactShadows.has(mask))return contactShadows.get(mask);
    // Use only opaque pixels at the physical foot. A chair's separated feet
    // stay separated; the empty span below a table does not become a black oval.
    const w=mask.width, floor=48+h,top=Math.max(0,floor-5),rows=Math.min(7,mask.height-top);
    if(rows<=0)return null;
    const data=mask.getContext('2d').getImageData(0,top,w,rows).data;
    const cv=document.createElement('canvas');cv.width=w+4;cv.height=7;
    const g=cv.getContext('2d'),im=g.createImageData(cv.width,cv.height);
    for(let x=0;x<w;x++){
      let foot=-1;
      for(let y=rows-1;y>=0;y--)if(data[(y*w+x)*4+3]>=150){foot=y;break;}
      if(foot<0)continue;
      for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
        const xx=x+2+dx,yy=3+dy,i=(yy*cv.width+xx)*4;
        const a=Math.round(255*Math.max(0,1-Math.hypot(dx/3,dy/2.5)));
        im.data[i]=8;im.data[i+1]=10;im.data[i+2]=24;im.data[i+3]=Math.max(im.data[i+3],a);
      }
    }
    g.putImageData(im,0,0);contactShadows.set(mask,cv);
    if(cv.addEventListener)cv.addEventListener('contextlost',()=>contactShadows.delete(mask),{once:true});
    return cv;
  }
  function projectedShadow(mask, h) {
    if(projectedShadows.has(mask))return projectedShadows.get(mask);
    if(typeof document==='undefined')return null;
    const layers=[{x:-15,y:-50-h,a:0.11},{x:-16,y:-48-h,a:0.26}];
    const x0=Math.floor(Math.min(...layers.map(l=>l.x-0.52*(l.y+mask.height))))-1;
    const x1=Math.ceil(Math.max(...layers.map(l=>l.x+mask.width-0.52*l.y)))+1;
    const y0=Math.floor(Math.min(...layers.map(l=>h-1-0.34*(l.y+mask.height))))-1;
    const y1=Math.ceil(Math.max(...layers.map(l=>h-1-0.34*l.y)))+1;
    const cv=document.createElement('canvas'),w=x1-x0,height=y1-y0,res=4;
    cv.width=w*res;cv.height=height*res;
    const g=cv.getContext('2d');if(!g||!g.transform)return null;
    g.imageSmoothingEnabled=false;g.transform(res,0,0,res,-x0*res,-y0*res);
    g.translate(0,h-1);g.transform(1,0,-0.52,-0.34,0,0);
    for(const l of layers){g.globalAlpha=l.a;g.drawImage(mask,l.x,l.y);}
    const projected={cv,x:x0,y:y0,w,h:height};
    projectedShadows.set(mask,projected);
    if(cv.addEventListener)cv.addEventListener('contextlost',()=>projectedShadows.delete(mask),{once:true});
    return projected;
  }

  function drawShadow(f, mounted) {
    if (displays?.is(f?.t)) return;   // own standoffs cast onto the back wall
    if (!ctx) return;
    if ((mounted || f.mount) === 'surface') return;
    const s = spec(f.t); if (s && (s.flat || s.recessed)) return;
    const X = f.x * TILE, Y = f.y * TILE, W = (f.w || 1) * TILE, H = (f.h || 1) * TILE;
    const mask=shadowMask(f);
    if(mask && typeof PropRemaster!=='undefined' && PropRemaster.isProjection() && (mounted||f.mount)!=='wall'){
      let contact;
      try{contact=contactShadow(mask,H);}catch(_){contactShadows.set(mask,null);} // optional grounding cannot hide the prop
      if(contact){ctx.save();ctx.globalAlpha*=Math.max(0,Math.min(.6,+IndustrialTextures.lighting.contact||0));ctx.imageSmoothingEnabled=true;
        ctx.drawImage(contact,X-18,Y+H-3);ctx.restore();}
    }
    if(mask&&ctx.transform) {
      const projected=projectedShadow(mask,H);
      if(projected&&ctx.globalAlpha===1){
        const smooth=ctx.imageSmoothingEnabled;ctx.imageSmoothingEnabled=typeof PropRemaster!=='undefined'&&PropRemaster.isProjection();
        try{ctx.drawImage(projected.cv,X+projected.x,Y+projected.y,projected.w,projected.h);}
        finally{ctx.imageSmoothingEnabled=smooth;}
        return;
      }
      const alpha=ctx.globalAlpha;
      ctx.save();
      try {
        ctx.imageSmoothingEnabled=false;
        ctx.translate(X,Y+H-1);
        // High north-west key: elevated parts reach farther east and south.
        ctx.transform(1,0,-0.52,-0.34,0,0);
        ctx.globalAlpha=alpha*0.11;ctx.drawImage(mask,-15,-48-H-2);
        ctx.globalAlpha=alpha*0.26;ctx.drawImage(mask,-16,-48-H);
      } finally {ctx.restore();}
      return;
    }
    const reach = 3 + (SHADOW_TALL[f.t] || 0) + ((f.h || 1) >= 2 ? 2 : 0);
    // three nested steps, each smaller and darker, spreading south-east from the footprint's lower half
    const steps = [[0, 0.09], [0.35, 0.11], [0.7, 0.14]];
    for (const [k, a] of steps) {
      const rx = Math.round(reach * (1 - k));
      const ox = 2 + Math.round(k * 2), oy = Math.round(H * (0.45 + 0.25 * k));
      ctx.fillStyle = 'rgba(' + SHADOW_RGB + ',' + a + ')';
      ctx.fillRect(X + ox, Y + oy, W + rx - ox, H - oy + rx);
    }
  }
  /* colour [r,g,b] · radius (world px) · strength · mode:
       'screen' flickers (phosphor), 'fire' breathes fast and ragged, 'pulse' breathes slow, 'steady' holds.
     `work: 1` = emits only while the prop is lit by real work (workstations). `y` = where the source sits
     in the footprint (0 = north edge, 1 = south) — a desk's CRT is at the back, a floor lamp's head is up. */
  const SCR_RGB = [98, 255, 158], BLUE_RGB = [110, 190, 255], AMBER_RGB = [255, 190, 110], WARM_RGB = [255, 214, 150];
  const EMIT = {
    desk: { c: SCR_RGB, r: 26, a: 0.16, m: 'screen', work: 1, y: 0.25 }, desk2: { c: SCR_RGB, r: 28, a: 0.18, m: 'screen', work: 1, y: 0.25 },
    console: { c: SCR_RGB, r: 26, a: 0.16, m: 'screen', work: 1, y: 0.25 }, consoleL: { c: SCR_RGB, r: 32, a: 0.18, m: 'screen', work: 1, y: 0.25 },
    pixelrig: { c: [255, 120, 200], r: 26, a: 0.16, m: 'screen', work: 1, y: 0.25 }, bench: { c: SCR_RGB, r: 34, a: 0.16, m: 'screen', work: 1, y: 0.25 },
    workbench: { c: [255, 200, 120], r: 22, a: 0.10, m: 'screen', work: 1, y: 0.3 },
    // the painted work-room desks: a crew seat, so their screens glow only while their agent really works (2026-12-01)
    microscope_desk: { c: SCR_RGB, r: 30, a: 0.16, m: 'screen', work: 1, y: 0.25 }, crt_testbench: { c: SCR_RGB, r: 30, a: 0.16, m: 'screen', work: 1, y: 0.25 }, df_desk: { c: SCR_RGB, r: 30, a: 0.16, m: 'screen', work: 1, y: 0.25 }, tech_desk: { c: SCR_RGB, r: 30, a: 0.16, m: 'screen', work: 1, y: 0.25 }, hwtest_desk: { c: SCR_RGB, r: 30, a: 0.16, m: 'screen', work: 1, y: 0.25 }, news_proof_desk: { c: SCR_RGB, r: 30, a: 0.16, m: 'screen', work: 1, y: 0.25 }, senior_desk: { c: SCR_RGB, r: 30, a: 0.16, m: 'screen', work: 1, y: 0.25 }, nurse_desk: { c: SCR_RGB, r: 30, a: 0.16, m: 'screen', work: 1, y: 0.25 }, analyst_desk: { c: SCR_RGB, r: 30, a: 0.16, m: 'screen', work: 1, y: 0.25 }, inspect_bench: { c: SCR_RGB, r: 30, a: 0.16, m: 'screen', work: 1, y: 0.25 }, admin_desk: { c: SCR_RGB, r: 30, a: 0.16, m: 'screen', work: 1, y: 0.25 }, supervisor_desk: { c: SCR_RGB, r: 30, a: 0.16, m: 'screen', work: 1, y: 0.25 }, reactor_console: { c: SCR_RGB, r: 30, a: 0.16, m: 'screen', work: 1, y: 0.25 }, o2_console: { c: SCR_RGB, r: 30, a: 0.16, m: 'screen', work: 1, y: 0.25 }, telemetry_console: { c: SCR_RGB, r: 30, a: 0.16, m: 'screen', work: 1, y: 0.25 }, vitals_console: { c: SCR_RGB, r: 30, a: 0.16, m: 'screen', work: 1, y: 0.25 }, engineer_console: { c: SCR_RGB, r: 30, a: 0.16, m: 'screen', work: 1, y: 0.25 }, helm_console: { c: SCR_RGB, r: 30, a: 0.16, m: 'screen', work: 1, y: 0.25 }, copilot_console: { c: SCR_RGB, r: 30, a: 0.16, m: 'screen', work: 1, y: 0.25 },
    duty_console_w: { c: SCR_RGB, r: 30, a: 0.16, m: 'screen', work: 1, occupied: 1, y: .27, x: .73 }, duty_console_e: { c: SCR_RGB, r: 30, a: 0.16, m: 'screen', work: 1, occupied: 1, y: .27, x: .27 },
    core: { c: [186, 110, 255], r: 32, a: 0.22, m: 'pulse', y: 0.35 }, comms_beacon: { c: [255, 200, 120], r: 30, a: 0.16, m: 'pulse', y: 0.2 },
    comms_dish: { c: [74, 217, 255], r: 22, a: 0.10, m: 'steady', y: 0.5 }, comms_uplink: { c: [74, 217, 255], r: 22, a: 0.10, m: 'steady', y: 0.5 },
    studio: { c: [255, 106, 213], r: 30, a: 0.16, m: 'pulse', y: 0.4 }, connector_portal: { c: [120, 220, 255], r: 22, a: 0.12, m: 'pulse', y: 0.35 },
    app_display_stand: { c:[95,225,222], r:38, a:.10, m:'screen', y:-.9 },
    app_display: { c:AMBER_RGB, r:29, a:.10, m:'screen', y:-.3 }, app_display_wide: { c:AMBER_RGB, r:43, a:.12, m:'screen', y:-.4 }, app_display_small: { c:AMBER_RGB, r:18, a:.07, m:'screen', y:0 },
    bigscreen: { c: BLUE_RGB, r: 46, a: 0.12, m: 'screen', y: 0.4 }, holotable: { c: [120, 200, 255], r: 30, a: 0.14, m: 'screen', y: 0.45 },
    screens: { c: BLUE_RGB, r: 24, a: 0.12, m: 'screen', y: 0.35 }, tank: { c: [80, 200, 220], r: 22, a: 0.12, m: 'pulse', y: 0.45 },
    ticker: { c: AMBER_RGB, r: 26, a: 0.10, m: 'screen', y: 0.35 }, chartwall: { c: BLUE_RGB, r: 26, a: 0.10, m: 'screen', y: 0.35 },
    wartable: { c: [120, 200, 255], r: 34, a: 0.12, m: 'screen', y: 0.45 }, calwall: { c: BLUE_RGB, r: 30, a: 0.10, m: 'screen', y: 0.35 },
    bridge_consolebank: { c: [80, 180, 190], r: 52, a: 0.24, m: 'steady', y: 0.1 },
    bridge_tacticaltable: { c: [80, 180, 190], r: 64, a: 0.30, m: 'steady', y: 0.45 },
    bridge_tacscreen: { c: BLUE_RGB, r: 24, a: 0.12, m: 'screen', y: 0.35 }, bridge_dispatch_pylon: { c: AMBER_RGB, r: 22, a: 0.12, m: 'pulse', y: 0.3 },
    bridge_orderqueue: { c: AMBER_RGB, r: 22, a: 0.10, m: 'screen', y: 0.35 }, war_pivotpanel: { c: BLUE_RGB, r: 22, a: 0.10, m: 'screen', y: 0.35 },
    war_threatcore: { c: [255, 90, 80], r: 26, a: 0.14, m: 'pulse', y: 0.3 },
    tv: { c: [140, 200, 255], r: 26, a: 0.14, m: 'screen', y: 0.4 }, arcade: { c: [255, 120, 200], r: 22, a: 0.14, m: 'screen', y: 0.3 },
    arcade2: { c: [120, 255, 200], r: 22, a: 0.14, m: 'screen', y: 0.3 }, pinball: { c: [255, 190, 90], r: 20, a: 0.12, m: 'screen', y: 0.4 },
    jukebox: { c: [255, 180, 80], r: 22, a: 0.12, m: 'pulse', y: 0.35 }, djbooth: { c: [255, 90, 190], r: 30, a: 0.12, m: 'pulse', y: 0.4 },
    fishtank: { c: [80, 200, 220], r: 22, a: 0.12, m: 'pulse', y: 0.45 }, bar: { c: AMBER_RGB, r: 24, a: 0.08, m: 'steady', y: 0.3 },
    quarters_vending: { c: [120, 220, 255], r: 20, a: 0.12, m: 'screen', y: 0.35 }, speaker: { c: [255, 120, 120], r: 10, a: 0.05, m: 'pulse', y: 0.5 },
    fabricator: { c: [255, 150, 70], r: 26, a: 0.10, m: 'fire', y: 0.45 }, vat: { c: [120, 255, 170], r: 28, a: 0.14, m: 'pulse', y: 0.45 },
    tube: { c: [120, 255, 170], r: 20, a: 0.12, m: 'pulse', y: 0.4 }, research_corelens: { c: [180, 200, 255], r: 24, a: 0.14, m: 'pulse', y: 0.3 },
    research_trendpillar: { c: [120, 200, 255], r: 20, a: 0.10, m: 'screen', y: 0.3 }, etsy_kiln: { c: [255, 120, 50], r: 28, a: 0.18, m: 'fire', y: 0.5 },
    etsy_dyevat: { c: [200, 100, 255], r: 20, a: 0.10, m: 'pulse', y: 0.5 }, easel: { c: WARM_RGB, r: 16, a: 0.05, m: 'steady', y: 0.4 },
    desklamp: { c: WARM_RGB, r: 26, a: 0.22, m: 'steady', y: 0.3 }, arc_floorlight: { c: AMBER_RGB, r: 16, a: 0.16, m: 'steady', y: 0.5 },
    lavalamp: { c: [255, 90, 140], r: 18, a: 0.14, m: 'pulse', y: 0.4 }, plasmaglobe: { c: [170, 110, 255], r: 22, a: 0.16, m: 'fire', y: 0.4 },
    holopet: { c: [120, 255, 220], r: 16, a: 0.12, m: 'pulse', y: 0.4 }, deskterminal: { c: SCR_RGB, r: 18, a: 0.10, m: 'screen', y: 0.35 },
    treasury_pnl_holo: { c: [120, 255, 180], r: 18, a: 0.12, m: 'screen', y: 0.35 }, cryopod: { c: [120, 210, 255], r: 24, a: 0.14, m: 'pulse', y: 0.4 },
    incubator: { c: [255, 170, 90], r: 20, a: 0.12, m: 'steady', y: 0.4 }, crt_pile: { c: SCR_RGB, r: 14, a: 0.06, m: 'screen', y: 0.4 },
    radio: { c: [255, 120, 80], r: 10, a: 0.06, m: 'steady', y: 0.5 }, terrarium: { c: [120, 255, 170], r: 14, a: 0.06, m: 'steady', y: 0.4 },
    bay: { c: AMBER_RGB, r: 28, a: 0.08, m: 'steady', y: 0.45 }, intake: { c: [255, 170, 80], r: 22, a: 0.08, m: 'steady', y: 0.45 },
    outbox: { c: [255, 170, 80], r: 22, a: 0.08, m: 'steady', y: 0.45 },
    missionboard: { c: WARM_RGB, r: 28, a: 0.08, m: 'steady', y: 0.3 }, trophycase: { c: [255, 214, 120], r: 24, a: 0.10, m: 'steady', y: 0.35 },
    commswall: { c: BLUE_RGB, r: 42, a: 0.10, m: 'screen', y: 0.35 }, comms_inbox: { c: AMBER_RGB, r: 16, a: 0.06, m: 'steady', y: 0.4 },
    gigs_amp: { c: [255, 120, 120], r: 14, a: 0.08, m: 'pulse', y: 0.4 }, pub_publishpress: { c: AMBER_RGB, r: 22, a: 0.08, m: 'steady', y: 0.45 },
    arc_indexwall: { c: [120, 200, 255], r: 26, a: 0.08, m: 'screen', y: 0.35 }, arc_microfiche: { c: [140, 255, 190], r: 18, a: 0.10, m: 'screen', y: 0.4 },
    gigs_thumbwall: { c: [255, 150, 200], r: 20, a: 0.08, m: 'screen', y: 0.35 }, pub_mailpod: { c: AMBER_RGB, r: 16, a: 0.06, m: 'steady', y: 0.4 },
    treasury_token_furnace: { c: [255, 130, 50], r: 26, a: 0.16, m: 'fire', y: 0.45 }, goldcrate: { c: [255, 214, 120], r: 14, a: 0.06, m: 'steady', y: 0.4 },
    gigs_servercart: { c: [120, 255, 180], r: 14, a: 0.08, m: 'screen', y: 0.4 }, bridge_relaystack: { c: [120, 200, 255], r: 20, a: 0.10, m: 'screen', y: 0.3 },
    airlock: { c: [255, 90, 70], r: 18, a: 0.10, m: 'pulse', y: 0.5 }, wall_sconce: { c: WARM_RGB, r: 30, a: 0.20, m: 'steady', y: 0.5 }, brass_floorlamp: { c: [255, 200, 130], r: 36, a: 0.26, m: 'steady', y: 0.2 },
    deck_light: { c: AMBER_RGB, r: 16, a: 0.16, m: 'steady', y: 0.5 }, steamvent: { c: [255, 170, 120], r: 12, a: 0.05, m: 'fire', y: 0.5 },
  };
  /* the light a placed prop emits THIS frame, or null. `work` is the same lit flag `draw` receives. The
     modulation is deterministic on `now` + the prop's position, so two identical screens never flicker in
     lockstep; under reduced motion every mode holds steady (`still`). */
  function lightOf(f, work, still, live) {
    const authoredScreen = authoredScreenOf(f,{...live,work});
    const phosphor=authoredScreen?.screenEmission;
    const e = EMIT[f.t] || (phosphor?{r:24,a:.14,m:'screen',y:.35}:null); if (!e) return null;
    // Build previews request work=true for every emitter. These angled
    // terminals only cast light when someone is actually at the keys.
    if (e.occupied && !live?.occupied) return null;
    if(phosphor&&authoredScreen.power<=0)return null;
    const rasterDesk = remasterStyle() && (f.t === 'desk' || f.t === 'desk2');
    const screenOn = (rasterDesk || authoredScreen) && live && typeof live.occupied === 'boolean' ? live.occupied : work;
    if (e.work && !screenOn && !phosphor) return null;
    const lift = surfaceLift(f);
    const W = (f.w || 1) * TILE, H = (f.h || 1) * TILE;
    const X=f.x*TILE,Y=f.y*TILE-lift;
    let x=X+W*(e.x == null ? .5 : f.m ? 1-e.x : e.x),y=Y+H*e.y;
    if(authoredScreen){
      x=X+authoredScreen.x;y=Y+authoredScreen.y;
      if(authoredScreen.mirror)x=2*X+W-x;
    }
    if(!authoredScreen&&remasterStyle()&&(f.t==='desk'||f.t==='desk2')&&!(typeof PropRemaster!=='undefined'&&PropRemaster.enabled(f.t))){
      const facing=(f.r|0)&3,view=viewAt(f.t,facing),source=facing===2?'n':facing===0?'s':'e';
      const mirror=((((canMirror(f.t)&&f.m)?1:0)^(view&&view.mirror?1:0))&1)!==0;
      if(typeof IndustrialTextures.workstationEmitter==='function'){
        // The atlas loader measures its own screen centroid and applies the same
        // fit as workstation(). null means no visible screen; never invent one.
        const point=IndustrialTextures.workstationEmitter(X,Y,W,H,source);
        if(!point||!Number.isFinite(point.x)||!Number.isFinite(point.y))return null;
        x=point.x;y=point.y;
      }else{
        if(source==='n')return null;
        // Compatibility for a renderer loaded before the measured-atlas helper.
        // Side screens sit toward the monitor end, while vertical rise stays up.
        if(source==='e'){x=X+W/2-H*.25;y=Y+H*.5;}
      }
      if(mirror)x=2*X+W-x;
    }
    let k = 1;
    if (!still) {
      const seed = (f.x * 7.31 + f.y * 3.17) % 6.28;
      // Keep source animation on the sprite; its bounced light varies only a
      // little, slowly, so neighbouring pools never seem to travel across a room.
      if (e.m === 'screen') k = 0.985 + 0.01 * Math.sin(now / 900 + seed) + 0.005 * Math.sin(now / 2400 + seed * 1.7);
      else if (e.m === 'fire') k = 0.95 + 0.035 * Math.sin(now / 800 + seed) + 0.015 * Math.sin(now / 310 + seed * 2.3);
      else if (e.m === 'pulse') k = 0.98 + 0.02 * Math.sin(now / 2800 + seed);
    }
    const color=phosphor?authoredScreen.c:rasterDesk||authoredScreen?[70,185,200]:remasterStyle()&&DECOR_ELECTRONICS.has(f.t)?[70,155,165]:e.c;
    return { x, y, r: e.r, c: color, a: e.a * k * (phosphor?authoredScreen.power*1.35:1) };
  }

  // Physical gantry plates: neutral steel, a restrained assignment accent and
  // two-line names where needed. Never infer activity from an agent binding.
  const bayTextLayouts = new Map();
  function drawBayNames(props, scale, dpr) {
    if (!ctx || !props.length || !(scale > 0)) return;
    ctx.save();
    try {
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.shadowBlur = 0;
      for (const p of props) {
        if (!p.agentId) continue;
        const name = String(p.dockName || String(p.agentId).replace(/^tg_/, '')).replace(/\s+/g,' ').trim().replace(/^crew[\s_-]+(?=\S)/i,'').toUpperCase();
        const width = Math.max(12,(p.w || 1)*TILE-1), maxWidth=width-4;
        const key=name+'|'+width;
        let layout=bayTextLayouts.get(key);
        if(!layout) {
          let font=6;ctx.font=font+"px 'VT323','Courier New',monospace";
          let lines=[name];
          if(ctx.measureText(name).width>maxWidth) {
            font=4;ctx.font=font+"px 'VT323','Courier New',monospace";
            if(!/[ -]/.test(name) && name.length<=12) {
              while(font>3 && ctx.measureText(name).width>maxWidth){font-=.25;ctx.font=font+"px 'VT323','Courier New',monospace";}
            }
            const chars=Array.from(name);let first='';
            while(chars.length && ctx.measureText(first+chars[0]).width<=maxWidth)first+=chars.shift();
            // Prefer a word boundary when it leaves a useful first line.
            const split=Math.max(first.lastIndexOf(' '),first.lastIndexOf('-'));
            if(split>0){chars.unshift(...Array.from(first.slice(split+1)));first=first.slice(0,split);}
            let second=chars.join('').trim();
            if(ctx.measureText(second).width>maxWidth){const tail=Array.from(second);while(tail.length&&ctx.measureText(tail.join('')+'…').width>maxWidth)tail.pop();second=tail.join('')+'…';}
            lines=second?[first.trim(),second]:[first.trim()];
          }
          layout={font,lines};if(bayTextLayouts.size>=256)bayTextLayouts.clear();bayTextLayouts.set(key,layout);
        }
        const x=(p.x+(p.w||1)/2)*TILE,anchor=p.y*TILE-surfaceLift(p)+1,h=11;
        const left=x-width/2,top=anchor-h/2;
        ctx.fillStyle='#11191d';ctx.fillRect(left,top,width,h);
        ctx.strokeStyle='#657077';ctx.lineWidth=.35;ctx.strokeRect(left,top,width,h);
        ctx.strokeStyle='#28353c';ctx.strokeRect(left+.7,top+.7,width-1.4,h-1.4);
        // A small cyan rail ties the plate to the station's screen language.
        ctx.strokeStyle='#64a7af';ctx.lineWidth=.5;ctx.beginPath();ctx.moveTo(left+2,top+h-1.1);ctx.lineTo(left+width-2,top+h-1.1);ctx.stroke();
        ctx.font=layout.font+"px 'VT323','Courier New',monospace";ctx.fillStyle='#d4e0e3';
        layout.lines.forEach((line,i)=>ctx.fillText(line,x,anchor+(i-(layout.lines.length-1)/2)*4.5-.25));
      }
    } finally { ctx.restore(); }
  }

  function authoredScreenOf(f,state){
    if(typeof PropRemaster==='undefined'||typeof PropRemaster.emitter!=='function')return null;
    const view=viewAt(f.t,(f.r|0)&3)||viewAt(f.t,0);if(!view)return null;
    const key=['s','n','e','w'].find(s=>F[s==='s'?f.t:viewKey(f.t,s)]===view.fn);
    if(!key)return null;
    const p=(state&&PropRemaster.screenEmission?.(f.t,key,(f.w||1)*TILE,(f.h||1)*TILE,state))||PropRemaster.emitter(f.t,key,(f.w||1)*TILE,(f.h||1)*TILE);
    return p?{...p,mirror:((((canMirror(f.t)&&f.m)?1:0)^view.mirror)&1)!==0}:null;
  }
  // Complete authored views receive live state here. Only explicit legacy drafts
  // call the old painter for moving layers; viewAt still owns direction/mirroring.
  let nativeSkinDepth = 0;
  let surfaceMounts=null,surfaceLayout=null;
  // For a run of windows the right pane carries the planetary limb.
  // World draws lifted copies of these props, so match their stable ids.
  const companionPanes=new Set();
  let surfaceGeometry=null;
  function setSurfaceLayout(layout,geo){
    if(typeof AuthoredSurfaceMounts==='undefined'||typeof PropRemaster==='undefined')return;
    if(!surfaceMounts)surfaceMounts=AuthoredSurfaceMounts.create({viewGeometry:(id,face)=>PropRemaster.viewGeometry(id,face),ruleFor:id=>({...spec(id),canMirror:canMirror(id)})});
    if(layout!==surfaceLayout || geo!==surfaceGeometry){
      surfaceGeometry=geo;
      surfaceLayout=layout;surfaceMounts.setLayout(layout);companionPanes.clear();
      if(PropRemaster.detailFinish && layout){
        const rightmost=new Map();
        // The builder supplies document tiles. World supplies geometry-local tiles.
        const origin=layout===geo?.props ? null : geo?.origin;
        for(const p of layout)if(p.t==='viewport' && !p.r && p.id!=null){
          const zone=geo?.zoneGrid?.[(p.y-(origin?.ty||0))*geo.COLS+p.x-(origin?.tx||0)]??'';
          const key=zone+'@'+p.y,other=rightmost.get(key);
          if(!other||other.x<p.x){
            if(other)companionPanes.add(other.id);
            rightmost.set(key,p);
          }else companionPanes.add(p.id);
        }
      }
    }
  }
  function surfaceLift(f){return f.mount==='surface'?(surfaceMounts?surfaceMounts.liftFor(f):SURFACE_RISE):0;}
  function surfacePlacement(f){return f.mount==='surface'&&surfaceMounts?surfaceMounts.placementFor(f):null;}
  /* PLAYER-MADE PROPS (userprops.js + sidecar/userprops.js). A player types a noun, the StarNet cloud draws it in
     the catalog's style, and the station keeps the PNG. Each one joins the catalog at RUNTIME as plain decoration:
     cosmetic tier, category 'yours', one south view, no function (object = capability: a made prop never claims
     a power it does not have). Its art is a PropRemaster runtime view; until that is decoded (or if it is gone
     from disk) the prop draws as a dim placeholder box, so a saved station never has an invisible obstacle. */
  const USER_ID = /^user_[a-z0-9_]{3,60}$/;
  function drawUserPlaceholder(X, Y, W, H) {
    if (!ctx) return;
    ctx.save();
    try {
      ctx.fillStyle = 'rgba(20,26,30,0.55)'; ctx.fillRect(X + 1, Y + 1, W - 2, H - 2);
      ctx.strokeStyle = 'rgba(160,150,120,0.55)'; ctx.lineWidth = 1; ctx.setLineDash && ctx.setLineDash([2, 2]);
      ctx.strokeRect(X + 1.5, Y + 1.5, W - 3, H - 3);
    } finally { ctx.restore(); }
  }
  function registerUserProp(p) {
    const id = p && String(p.id || '');
    if (!USER_ID.test(id)) return null;
    if (BY_ID[id]) return BY_ID[id];
    const w = Math.max(1, Math.min(16, Math.floor(+((p.footprint && p.footprint.w) || 1)))), h = Math.max(1, Math.min(16, Math.floor(+((p.footprint && p.footprint.h) || 1))));
    const row = { id, label: String(p.label || 'MADE PROP').toUpperCase().slice(0, 24), cat: 'yours', tier: 'cosmetic', w, h, animated: false, blocks: true, user: true,
      desc: 'Made by you' + (p.noun ? ': ' + String(p.noun).slice(0, 60) : '') + '. Decoration only.' };
    CATALOG.push(row); BY_ID[id] = row; (CATS.yours = CATS.yours || []).push(row);
    F[id] = (x, y, w2, h2, o = {}) => drawUserView(id, 's', row.w, row.h, x, y, w2, h2, o);
    return row;
  }
  // Draw a made prop's view. A copy saved at another SIZE (resized later, or placed in another crew member's station)
  // is drawn from the current art scaled into its own saved box, so it keeps its size and never turns into a placeholder.
  function drawUserView(id, view, fw, fh, x, y, w2, h2, o) {
    const ok = typeof PropRemaster !== 'undefined' && typeof PropRemaster.draw === 'function';
    const st = { ...o, now, still: !!o.still };
    drawWrapped = true; drawClock = Infinity;   // STILL: a made prop is its art (static) unless the remaster reports otherwise
    if (ok && w2 === fw * 12 && h2 === fh * 12) { if (PropRemaster.draw(ctx, id, view, x, y, w2, h2, st, null)) { drawClock = remasterClock(); return; } }
    else if (ok && ctx && w2 > 0 && h2 > 0) {
      ctx.save();
      try { ctx.translate(x, y); ctx.scale(w2 / (fw * 12), h2 / (fh * 12)); if (PropRemaster.draw(ctx, id, view, 0, 0, fw * 12, fh * 12, st, null)) { drawClock = remasterClock(); return; } }
      finally { ctx.restore(); }
    }
    drawUserPlaceholder(x, y, w2, h2);
  }
  // The player resized a made prop: its catalog box (and side box) follow the new size.
  function resizeUserProp(id, fp, sideFp) {
    const row = USER_ID.test(String(id || '')) && BY_ID[id];
    if (!row || !fp) return false;
    row.w = Math.max(1, Math.min(16, fp.w | 0)); row.h = Math.max(1, Math.min(16, fp.h | 0));
    if (sideFp && row.side) row.side = { w: Math.max(1, Math.min(16, sideFp.w | 0)), h: Math.max(1, Math.min(16, sideFp.h | 0)) };
    return true;
  }
  // The left-facing side view of a made prop: F['id:w'] (viewAt then offers WEST, and EAST as its mirror, so
  // R turns it like a shipped side view). Its footprint rides on the row for footprintAt.
  function registerUserSide(id, side) {
    const row = USER_ID.test(String(id || '')) && BY_ID[id];
    if (!row || !side || !side.footprint) return false;
    row.side = { w: Math.max(1, Math.min(16, Math.floor(+side.footprint.w || 1))), h: Math.max(1, Math.min(16, Math.floor(+side.footprint.h || 1))) };
    F[viewKey(id, 'w')] = (x, y, w2, h2, o = {}) => drawUserView(id, 'w', row.side.w, row.side.h, x, y, w2, h2, o);
    return true;
  }
  // Placement/save rules for a prop type. A player-made id is KEPT even before its row is registered (the
  // boot fetch can lose the race, or the PNG can be missing): pruning it would silently delete paid work from
  // the save. Built-in unknown types still return null so retired types are dropped as before.
  const USER_DELETED = new Set();
  // the player deleted these made props: saves drop them like a retired type (they are not paid work anymore)
  function markUserDeleted(ids) { for (const id of ids || []) if (USER_ID.test(String(id || ''))) USER_DELETED.add(String(id)); }
  function unregisterUserProp(id) {
    if (!USER_ID.test(String(id || '')) || !BY_ID[id]) return false;
    delete BY_ID[id]; delete F[id]; delete F[viewKey(id, 'w')];
    const i = CATALOG.findIndex((c) => c.id === id); if (i >= 0) CATALOG.splice(i, 1);
    const y = CATS.yours || []; const j = y.findIndex((c) => c.id === id); if (j >= 0) y.splice(j, 1);
    if (CATS.yours && !CATS.yours.length) delete CATS.yours;
    USER_DELETED.add(id);
    return true;
  }
  function ruleFor(t) {
    if (USER_DELETED.has(String(t || ''))) return null;
    const s = spec(t);
    if (s) return { mount: s.mount || null, stack: !!s.stack, surface: !!s.surface, flat: !!s.flat, ...(s.flat && (s.cat === 'screens' || t.startsWith('wall_')) ? {screenSpace:true} : {}), footprintMigration: s.footprintMigration };
    return USER_ID.test(String(t || '')) ? { mount: null, stack: false, surface: false, flat: false } : null;
  }
  /* The OS reduced-motion preference, read per draw. (2026-10-10) a fresh MediaQueryList per prop per frame was ~3% of
     a floor draw; a REAL MediaQueryList is live (.matches follows the OS setting), so the first one is kept and read.
     Anything else (a stub returning a snapshot) is still asked on every draw. */
  let reduceMql = null;
  function prefersStill() {
    if (reduceMql) return reduceMql.matches;
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    const q = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (typeof MediaQueryList !== 'undefined' && q instanceof MediaQueryList) reduceMql = q;
    return !!(q && q.matches);
  }
  if (typeof PropRemaster !== 'undefined') {
    for (const c of [...CATALOG,{id:'seatchair',artId:'chair'}]) {
      for (const facing of ['s','n','e','w']) {
        const key = facing === 's' ? c.id : viewKey(c.id,facing), native = F[key];
        if (!native) continue; // never invent an unsupported upright facing
        F[key] = (x,y,w,h,o={}) => {
          if (nativeSkinDepth) return native(x,y,w,h,o);
          const still = o.still || prefersStill();
          let liveNative = false;   // STILL: a native layer painted on the live clock (not frozen) moves on its own clock
          const paintNative = target => {
            const previous = ctx, previousNow = now;
            ctx = target; nativeSkinDepth++;
            try {
              if (still) now = 0; // freeze only decorative motion; o still carries real states
              else liveNative = true;
              native(x,y,w,h,o);
            } finally { ctx = previous; now = previousNow; nativeSkinDepth--; }
          };
          if (!PropRemaster.draw(ctx,c.artId||c.id,facing,x,y,w,h,{...o,now,still:!!still},paintNative)) {
            nativeClock = NaN; native(x,y,w,h,o); drawClock = nativeClock === nativeClock ? nativeClock : now;   // the native fallback's own clock
          }
          else drawClock = liveNative ? now : remasterClock();
          drawWrapped = true;
        };
      }
    }
    PropRemaster.ready.then(() => {
      if (!PropRemaster.revision()) return;
      shadowMasks.clear(); invalidateLightResponse(); _ink.clear();
      // The world caches the aggregate shadow pass; prop art never reaches the station bake, so repaint only that
      // layer (World.invalidatePropShadows) instead of a full rebake. Neither edits the save.
      if (typeof World !== 'undefined') { if (typeof World.invalidatePropShadows === 'function') World.invalidatePropShadows(); else if (typeof World.rebake === 'function') World.rebake(); }
      if (typeof window !== 'undefined' && window.dispatchEvent && typeof CustomEvent !== 'undefined')
        window.dispatchEvent(new CustomEvent('starnet:prop-art-ready',{detail:{revision:PropRemaster.revision()}}));
    });
  }

  return {
    setSurfaceLayout, hitTest, selectionBounds,
    surfacePlacement,
    setCtx(c) { ctx = c; },
    setNow(t) { now = t; },
    // the world's STILL pacer readouts (see STILL READOUT and pulsing)
    clockBegin, clockNext, ambientNext, pulsing,
    // v13 LOCAL COLOUR knob (see CHROMA above) — live-tunable like the CRT LAB's own dials, so the
    // value is DIALLED on a real deck and copied back into the constant, never guessed.
    setChroma(k) { CHROMA = (k == null ? 1 : +k) || 1; _cboost.clear(); },
    getChroma: () => CHROMA,
    registerUserProp, registerUserSide, unregisterUserProp, resizeUserProp, markUserDeleted, ruleFor, isUserProp: (t) => USER_ID.test(String(t || '')),
    // After player-made art decodes: drop the caches that were built while those props were placeholders.
    userArtChanged() { shadowMasks.clear(); invalidateLightResponse(); _ink.clear(); if (typeof World !== 'undefined') { if (typeof World.invalidatePropShadows === 'function') World.invalidatePropShadows(); else if (typeof World.rebake === 'function') World.rebake(); } },
    draw, drawBayNames, drawOver, hasOver, drawSeatFront, get CATALOG(){return projectionCatalog()?CATALOG.map(c=>spec(c.id)):CATALOG;}, CATS, spec, has, TILE,
    drawShadow, lightOf, EMIT, canLightResponse, drawLightResponse, lightResponseStats, invalidateLightResponse,
    // ORIENTATION: what each prop's art can honestly do, and the box it covers once turned. The
    // builder asks BEFORE offering an R/M affordance — never an input that produces broken art.
    facings, canRotate, canMirror, nextFacing, footprintAt, viewAt, hasView, NO_MIRROR, PLAN_FOOTPRINT,
    // live connector state (the world layer feeds these; the connector_portal sprite reads them)
    setConnectorState, pulseConnector,
    // workbench pulse (the world layer feeds this off shell.exec / verify.result)
    pulseWorkbench,
    // connector reconcile: drop portals absent from a successful /api/connectors poll (stale-green fix)
    reconcileConnectors,
    // JUKEBOX live state (the world layer feeds this off /api/spotify/status — dead-vs-live glow)
    setSpotifyConnected,
    // per-instance capability-prop pulse (G0.1 — the world layer feeds this off agent.tool_call via toolprops.js)
    pulseProp,
    // G2.3 uncollected-crate stack on the OUTBOX (the world layer feeds this from ReturnStore.pendingCount)
    setOutboxCrates,
    // G1b MISSION BOARD pins + station-gap beacon (the world layer feeds these from the live quest projection)
    setMissionPins,
    // G3b TROPHY CASE earned-trophy count (the world layer feeds this from the live trophy projection)
    setTrophyCount,
    setJourneyStage,
    // tab/tier display names — shared with build.js (palette tabs) and propsearch.js (matching)
    TIER_LABEL, CAT_LABEL,
    // the STARTER shelf ids (build.js pins these above the SYSTEMS drawers; locked by prop-starter-shelf.test.js)
    STARTER,
    // exposed for tests / reuse
    _F: F,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = PropSprites;
