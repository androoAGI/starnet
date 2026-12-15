/* crtlab.js — DEV-ONLY live tuning panel for the CRT/fade overlay + the station lighting.
 *
 * Inert unless the page is opened with ?crtlab (e.g. http://127.0.0.1:8791/?crtlab=1).
 * It mutates the SAME live config objects the renderer reads — World.crt (scanlines/fade/
 * glow, applied every frame) and StationBake.LIGHT (the bake; a debounced World.rebake()
 * re-runs it) — so you compare options in real time. "COPY VALUES" puts the exact numbers
 * on the clipboard so they can be baked in as the new defaults. Ships nothing on its own:
 * with no ?crtlab it never builds, and the defaults live in world.js / stationbake.js.
 */
(function () {
  if (!/[?&]crtlab\b/.test(location.search)) return;

  const CRT_DEFAULTS = { scan: 0.38, pitch: 1, fade: 0.25, glow: 0.13, curve: 0.09, vig: 0.30, over: 1.20, dust: 0.5, aberr: 0.2, grain: 0.16, bloom: 0.25, emit: 0.9, mask: 0, bleed: 0, roll: 0 };
  if (typeof WorldRenderer !== 'undefined' && WorldRenderer.enabled()) Object.assign(CRT_DEFAULTS, WorldRenderer.PHOSPHOR);
  if (CRT_DEFAULTS.sharpen == null) CRT_DEFAULTS.sharpen = 0;
  if (CRT_DEFAULTS.film == null) CRT_DEFAULTS.film = 0;
  // MUST MIRROR StationBake.LIGHT — RESET writes these back over the live object (same contract as
  // WALL_DEFAULTS below). Dulled 2026-08-15 alongside the bake; a stale mirror here would make RESET
  // restore the brighter station that no longer ships.
  const LIGHT_DEFAULTS = { ambient: 0.82, pool: 0.85, room: 0.46, corridor: 0.34, door: 0.4, floor: 0.24, crown: 0.45, pitch: 8, reach: 1.3, falloff: 0.85, cool: 0.45, warm: 0.16, spill: 0.7 };
  // MUST MIRROR StationBake.SHAPE — same RESET-writes-these contract as WALL_DEFAULTS below.
  const SHAPE_DEFAULTS = { cornerN: 1 };
  /* MUST MIRROR StationBake.WALL EXACTLY — these are not just the readout's key list, RESET writes
     them back over the live object. They had drifted (up 9, side 12) behind the shipped 14/7, so
     RESET restored a state that never shipped and side 12 pushed the wall band past the hull
     silhouette it is pinned to. Add a WALL knob, add it here. */
  const WALL_DEFAULTS = { up: 30, corUp: 30, skirt: 40, side: 7, capH: 4, sideCap: 5, hullLit: 0.70, hullVoid: 0.34 };
  const DEPTH_DEFAULTS = { wallShadow: 0.5, sheen: 0.14, cornerAO: 0.55, dither: 0.12, floorWear: 0.55, floorDetail: 1, deckSeam: 0.38, wallDetail: 1, poolAlbedo: 1, edgeAO: 1, southFoot: 0 };
  if(new URLSearchParams(location.search).get('textures')!=='classic'&&new URLSearchParams(location.search).get('propReview')!=='skins'&&new URLSearchParams(location.search).get('propSet')!=='approved'){
    Object.assign(WALL_DEFAULTS,{hullLit:.52,hullVoid:.24});Object.assign(LIGHT_DEFAULTS,{room:.60,pool:.96,reach:1.5});
  }
  // TUBE APERTURE — the CSS glass vignette over the feed (app.css :root --tube-*). NOT the barrel warp:
  // `curve` bows the picture, these dim its outer band, and they move independently. Seeded from the live
  // custom properties at build time so opening the lab can never itself change the shipped look.
  const TUBE_DEFAULTS = { clear: 68, mid: 88, midA: 0.26, edgeA: 0.70, inset: 40 };
  const TUBE_CSSVAR = { clear: ['--tube-clear', '%'], mid: ['--tube-mid', '%'], midA: ['--tube-mid-a', ''], edgeA: ['--tube-edge-a', ''], inset: ['--tube-inset', 'px'] };

  const PRESETS = {
    'World II: phosphor': { crt: typeof WorldRenderer !== 'undefined' ? WorldRenderer.PHOSPHOR : { scan: 0.26, pitch: 1, fade: 0.18, curve: 0.06, vig: 0.20, over: 1.13, dust: 0.35, aberr: 0.08, grain: 0.06, bloom: 0.14 } },
    'Clean (off)':     { crt: { scan: 0, fade: 0, dust: 0, aberr: 0, grain: 0, film: 0 } },
    'Soft fade':       { crt: { scan: 0.06, pitch: 2, fade: 1.0 } },
    'Faded film':      { crt: { scan: 0.05, pitch: 2, fade: 2.0 } },
    'Subtle lines':    { crt: { scan: 0.16, pitch: 2.5, fade: 0.6 } },
    'Heavy CRT':       { crt: { scan: 0.32, pitch: 3, fade: 0.4 } },
    'Bright room':     { light: { ambient: 0.52, pool: 0.9, floor: 0.2 } },
    'Balanced':        { light: { ambient: 0.66, pool: 0.95, floor: 0.22 } },
    'Dark + pools':    { light: { ambient: 0.82, pool: 1.0, floor: 0.26 } },
    // the pre-2026-08-15 station, for A/Bing the dulling pass against what shipped before it
    'Light: pre-08-15': { light: { ambient: 0.77, pool: 1, room: 0.6, corridor: 0.42, door: 0.5 } },
    // the pre-2026-09-02 station: linear pool falloff, warm-black shadow, no film, no spill, pools at
    // reach 1, plus the heavier scan/grain — A/B the whole glow-up against what shipped before it
    'Light: pre-09-02': { light: { ambient: 0.82, pool: 0.85, room: 0.48, corridor: 0.34, door: 0.42, floor: 0.2, reach: 1, falloff: 0, cool: 0, warm: 0, spill: 0 }, crt: { scan: 0.43, grain: 0.24, aberr: 0.35 } },
    // the pre-2026-09-03 world: no bloom, no prop light, no cast shadows' worth of light, thin film, faint dither — A/B the whole overhaul
    // the pre-2026-09-22 key light: no surface gain, pools at their old cut, heavier film — A/B phase 1 lighting
    'World: pre-09-22': { industrial: { cut: 1, key: 0, keyProps: 1, shadeCool: 0 }, crt: { film: 0.38 } },
    'World: pre-09-03': { light: { warm: 0.14, floor: 0.26 }, depth: { dither: 0.15 }, crt: { bloom: 0, emit: 0 } },
    // the tube before the 'old TV' pass — A/B the whole CRT treatment
    'CRT: pre-09-03':  { crt: { scan: 0.38, pitch: 1, curve: 0.09, vig: 0.30, aberr: 0.2, bloom: 0, mask: 0, bleed: 0, roll: 0 } },
    'CRT: old TV':     { crt: { scan: 0.46, pitch: 2, curve: 0.13, vig: 0.40, aberr: 0.3, bloom: 0.2, mask: 0.22, bleed: 0.2, roll: 0.12 } },
    'CRT: heavy TV':   { crt: { scan: 0.55, pitch: 3, curve: 0.16, vig: 0.48, aberr: 0.45, bloom: 0.3, mask: 0.32, bleed: 0.3, roll: 0.2 } },
    'Light: v1 (flat)': { light: { falloff: 0, cool: 0, warm: 0, spill: 0 } },
    // side is pinned at `pad` (7) — past it the wall band juts out of the station's own silhouette
    'Flat (old)':      { wall: { up: 0, corUp: 0, skirt: 12, side: 4 }, depth: { wallShadow: 0, sheen: 0, cornerAO: 0, dither: 0, floorWear: 0, floorDetail: 0, deckSeam: 0, wallDetail: 0, poolAlbedo: 0 } },
    'Tall halls':      { wall: { up: 10, corUp: 6, skirt: 32, side: 7 } },
    'Towering':        { wall: { up: 32, corUp: 15, skirt: 38, side: 7 } },
    // the pre-2026-08-08 room: short walls, ONE row of lamps at the north edge, circular corners
    'Room: pre-08-08': { wall: { up: 14, corUp: 8, capH: 3 }, light: { pitch: 40 }, shape: { cornerN: 2 } },
    'Corner: chamfer': { shape: { cornerN: 1 } },
    'Corner: fillet':  { shape: { cornerN: 2 } },
    'Depth+':          { crt: { dust: 0.5, aberr: 0.2, grain: 0.16 }, depth: { wallShadow: 0.5, sheen: 0.14, cornerAO: 0.55, dither: 0.15, floorWear: 0.55, floorDetail: 1, deckSeam: 0.38, wallDetail: 1, poolAlbedo: 1 } },
    // A/B the WHOLE aperture — in-canvas vignette + overscan + the CSS glass together. `curve` is 0.09 in
    // every one of them: these change how much of the panel the picture gets, never how hard it bows.
    'Ap: old (tight)': { crt: { vig: 0.55, over: 1 },    tube: { clear: 50, mid: 82, midA: 0.34, edgeA: 0.82, inset: 60 } },
    'Ap: current':     { crt: { vig: 0.30, over: 1.20 }, tube: { clear: 68, mid: 88, midA: 0.26, edgeA: 0.70, inset: 40 } },
    'Ap: wide open':   { crt: { vig: 0.16, over: 1.24 }, tube: { clear: 80, mid: 93, midA: 0.16, edgeA: 0.48, inset: 24 } },
  };

  // World/StationBake are top-level `const`s (global lexical bindings, NOT window props), so
  // reference them bare with a window fallback.
  const W = () => (typeof World !== 'undefined' ? World : window.World);
  const SB = () => (typeof StationBake !== 'undefined' ? StationBake : window.StationBake);
  const crt = () => (W() && W().crt) || {};
  const light = () => (SB() && SB().LIGHT) || {};
  const wall = () => (SB() && SB().WALL) || {};
  const depth = () => (SB() && SB().DEPTH) || {};
  const shape = () => (SB() && SB().SHAPE) || {};
  const industrial = () => typeof IndustrialTextures !== 'undefined' && IndustrialTextures.status().requested
    ? IndustrialTextures.lighting : null;

  // The tube dials have no engine object behind them (they ARE the CSS), so the lab owns the state: read the
  // shipped custom properties once, then push every edit straight back onto :root.
  const tubeState = {};
  function tube() {
    if (tubeState.clear == null) {
      const cs = getComputedStyle(document.documentElement);
      for (const k of Object.keys(TUBE_DEFAULTS)) {
        const n = parseFloat(cs.getPropertyValue(TUBE_CSSVAR[k][0]));
        tubeState[k] = Number.isFinite(n) ? n : TUBE_DEFAULTS[k];
      }
    }
    return tubeState;
  }
  function applyTube() {
    const t = tube(), s = document.documentElement.style;
    for (const k of Object.keys(TUBE_CSSVAR)) s.setProperty(TUBE_CSSVAR[k][0], t[k] + TUBE_CSSVAR[k][1]);
  }

  let rebakeT = 0;
  function scheduleRebake() {
    clearTimeout(rebakeT);
    rebakeT = setTimeout(() => { try { const w = W(); w && w.rebake && w.rebake(); } catch (e) { console.warn('rebake', e); } }, 90);
  }

  function buildSlider(parent, target, key, min, max, step, onChange) {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:6px;margin:3px 0;';
    const label = document.createElement('label');
    label.textContent = key;
    label.style.cssText = 'flex:0 0 62px;font-size:11px;opacity:.85;';
    const input = document.createElement('input');
    input.type = 'range'; input.min = min; input.max = max; input.step = step;
    input.setAttribute('aria-label',key);
    input.value = (target()[key] != null ? target()[key] : 0);
    input.style.cssText = 'flex:1;min-width:0;accent-color:#ffaa33;';
    const val = document.createElement('span');
    val.textContent = (+input.value).toFixed(2);
    val.style.cssText = 'flex:0 0 34px;text-align:right;font-size:11px;color:#ffd9a3;';
    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      target()[key] = v; val.textContent = v.toFixed(2);
      onChange && onChange();
      syncReadout();
    });
    row._sync = () => { input.value = (target()[key] != null ? target()[key] : 0); val.textContent = (+input.value).toFixed(2); };
    row.append(label, input, val);
    parent.appendChild(row);
    return row;
  }

  function section(parent, title) {
    const h = document.createElement('div');
    h.textContent = title;
    h.style.cssText = 'margin:9px 0 2px;font-size:10px;letter-spacing:2px;color:#ffaa33;border-bottom:1px solid rgba(255,170,51,.3);padding-bottom:2px;';
    parent.appendChild(h);
    return parent;
  }

  function btn(parent, text, cb, accent) {
    const b = document.createElement('button');
    b.textContent = text;
    b.style.cssText = 'font:inherit;font-size:10px;padding:4px 6px;cursor:pointer;background:' +
      (accent ? '#ffaa33' : 'rgba(255,170,51,.12)') + ';color:' + (accent ? '#190f02' : '#ffd9a3') +
      ';border:1px solid rgba(255,170,51,.5);border-radius:3px;';
    b.addEventListener('click', cb);
    parent.appendChild(b);
    return b;
  }

  let sliders = [];
  let readout;
  function syncReadout() {
    if (readout) readout.value = JSON.stringify({ crt: pick(crt(), Object.keys(CRT_DEFAULTS)), tube: pick(tube(), Object.keys(TUBE_DEFAULTS)), light: pick(light(), Object.keys(LIGHT_DEFAULTS)), wall: pick(wall(), Object.keys(WALL_DEFAULTS)), depth: pick(depth(), Object.keys(DEPTH_DEFAULTS)), shape: pick(shape(), Object.keys(SHAPE_DEFAULTS)), ...(industrial() ? { industrial: industrial() } : {}) }, null, 0);
  }
  function pick(o, keys) { const r = {}; for (const k of keys) if (o[k] != null) r[k] = +(+o[k]).toFixed(3); return r; }
  function syncAll() { sliders.forEach(s => s._sync && s._sync()); syncReadout(); }

  function applyPreset(p) {
    if (p.crt) Object.assign(crt(), p.crt);
    if (p.tube) { Object.assign(tube(), p.tube); applyTube(); }
    if (p.light) { Object.assign(light(), p.light); scheduleRebake(); }
    if (p.wall) { Object.assign(wall(), p.wall); scheduleRebake(); }
    if (p.depth) { Object.assign(depth(), p.depth); scheduleRebake(); }
    if (p.shape) { Object.assign(shape(), p.shape); scheduleRebake(); }
    if (p.industrial && industrial()) { Object.assign(industrial(), p.industrial); scheduleRebake(); }
    syncAll();
  }

  function build() {
    const box = document.createElement('div');
    box.id = 'crt-lab';
    box.style.cssText = [
      'position:fixed', 'top:64px', 'right:12px', 'width:248px', 'z-index:100000',
      'background:rgba(8,6,4,.94)', 'border:2px solid #ffaa33', 'border-radius:7px',
      'box-shadow:0 8px 30px rgba(0,0,0,.7)', 'padding:10px 11px', 'color:#eec88f',
      "font-family:'VT323','Courier New',monospace", 'user-select:none',
    ].join(';');

    const head = document.createElement('div');
    head.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;';
    const title = document.createElement('b');
    title.textContent = '▮ CRT LAB';
    title.style.cssText = 'color:#ffaa33;letter-spacing:2px;font-size:13px;';
    const collapse = document.createElement('button');
    collapse.textContent = '–';
    collapse.style.cssText = 'font:inherit;cursor:pointer;background:none;border:none;color:#ffaa33;font-size:18px;line-height:1;';
    head.append(title, collapse);
    box.appendChild(head);

    const body = document.createElement('div');
    box.appendChild(body);
    collapse.addEventListener('click', () => {
      const hidden = body.style.display === 'none';
      body.style.display = hidden ? '' : 'none';
      collapse.textContent = hidden ? '–' : '+';
    });

    section(body, 'SCANLINES / FADE / CURVE');
    sliders.push(buildSlider(body, crt, 'scan', 0, 0.5, 0.01));
    sliders.push(buildSlider(body, crt, 'pitch', 1, 6, 0.5));
    sliders.push(buildSlider(body, crt, 'fade', 0, 3, 0.05));
    sliders.push(buildSlider(body, crt, 'glow', 0, 0.4, 0.01));
    sliders.push(buildSlider(body, crt, 'curve', 0, 0.4, 0.01));   // barrel-curve the whole feed (0 = flat)
    // THE TWO THAT ACTUALLY SIZE THE PICTURE (both leave `curve` alone):
    sliders.push(buildSlider(body, crt, 'vig', 0, 0.8, 0.01));     // in-canvas vignette 1−vig·r² — the dominant edge darkener (0.55 crushed corners to black)
    sliders.push(buildSlider(body, crt, 'over', 1, 1.4, 0.01));    // output overscan — ≥1.11 pulls the corners back inside the warp's domain so they stop filling black
    sliders.push(buildSlider(body, crt, 'dust', 0, 1, 0.05));      // dust motes drifting in the light pools
    sliders.push(buildSlider(body, crt, 'aberr', 0, 1, 0.05));     // chromatic aberration at the bowed edges (GPU path)
    sliders.push(buildSlider(body, crt, 'grain', 0, 0.65, 0.01));  // film grain over the warped feed
    sliders.push(buildSlider(body, crt, 'bloom', 0, 1, 0.05));     // phosphor bloom — the bright things haze outward (world.js drawBloom)
    sliders.push(buildSlider(body, crt, 'sharpen', 0, .6, .02)); // bounded edge detail before the CRT grain
    sliders.push(buildSlider(body, crt, 'film', 0, .5, .01)); // density curve; no lifted blacks or blur
    sliders.push(buildSlider(body, crt, 'mask', 0, 0.6, 0.02));    // RGB aperture-grille mask over the feed
    sliders.push(buildSlider(body, crt, 'bleed', 0, 0.6, 0.02));   // horizontal colour bleed (beam spread)
    sliders.push(buildSlider(body, crt, 'roll', 0, 0.5, 0.02));    // the faint rolling sync bar
    sliders.push(buildSlider(body, crt, 'emit', 0, 2, 0.05));      // prop light sources — screens/cores/lamps put colour on the deck (drawPropLights)

    // The glass aperture — how much of the panel the picture actually gets to use. Independent of `curve`
    // above: raising `clear` gives back real estate without touching the bulge at all.
    section(body, 'TUBE APERTURE (css glass)');
    sliders.push(buildSlider(body, tube, 'clear', 30, 95, 1, applyTube));    // % out to which the glass stays fully clear
    sliders.push(buildSlider(body, tube, 'mid', 55, 99, 1, applyTube));      // % of the falloff's mid stop
    sliders.push(buildSlider(body, tube, 'midA', 0, 0.6, 0.01, applyTube));  // darkness at the mid stop
    sliders.push(buildSlider(body, tube, 'edgeA', 0, 1, 0.01, applyTube));   // darkness at the very corner
    sliders.push(buildSlider(body, tube, 'inset', 0, 90, 2, applyTube));     // px of inner edge shadow on the panel

    section(body, 'DEPTH FX (re-bakes)');
    sliders.push(buildSlider(body, depth, 'wallShadow', 0, 0.5, 0.01, scheduleRebake)); // wall-cast floor shadow
    sliders.push(buildSlider(body, depth, 'sheen', 0, 0.6, 0.01, scheduleRebake));      // floor gloss under light pools
    sliders.push(buildSlider(body, depth, 'cornerAO', 0, 1, 0.01, scheduleRebake));     // pooled shadow in concave wall corners
    sliders.push(buildSlider(body, depth, 'dither', 0, 1, 0.01, scheduleRebake));       // Bayer-dither the light map's falloff
    sliders.push(buildSlider(body, depth, 'floorWear', 0, 1, 0.01, scheduleRebake));    // deck scuffs / worn patches / traffic lanes
    sliders.push(buildSlider(body, depth, 'floorDetail', 0, 1.5, 0.01, scheduleRebake)); // V2 floor materials: plates/seams/rivets/trim amplitude
    sliders.push(buildSlider(body, depth, 'southFoot', 0, 1, 0.05, scheduleRebake));   // the dark contact sliver at the room's SOUTH edge (0 = off, 1 = the legacy band)
    sliders.push(buildSlider(body, depth, 'edgeAO', 0, 1, 0.05, scheduleRebake));      // the short shade band hugging every wall foot (0 = off)
    sliders.push(buildSlider(body, depth, 'poolAlbedo', 0, 1, 0.05, scheduleRebake));    // how far the warm floor pool is scaled by the deck's own albedo (0 = the old flat wash)
    sliders.push(buildSlider(body, depth, 'deckSeam', 0, 1, 0.01, scheduleRebake));      // how hard the joint between deck plates/boards reads (0 = seamless)
    sliders.push(buildSlider(body, depth, 'wallDetail', 0, 1.5, 0.01, scheduleRebake));  // V4 wall materials: ribs/panels/pipes/grain amplitude

    section(body, 'LIGHTING (re-bakes)');
    sliders.push(buildSlider(body, light, 'ambient', 0.3, 0.92, 0.01, scheduleRebake));
    sliders.push(buildSlider(body, light, 'pool', 0.5, 1, 0.01, scheduleRebake));
    sliders.push(buildSlider(body, light, 'floor', 0, 0.5, 0.01, scheduleRebake));
    sliders.push(buildSlider(body, light, 'room', 0.2, 0.8, 0.02, scheduleRebake));
    sliders.push(buildSlider(body, light, 'crown', 0, 0.8, 0.01, scheduleRebake));   // how far ambient gives way over a wall's lit top surface — 0 puts the crown back under the hull skirt
    sliders.push(buildSlider(body, light, 'reach', 0.6, 1.8, 0.05, scheduleRebake));   // pool radius multiplier — the lever that moved the room most in the 09-02 measurement
    sliders.push(buildSlider(body, light, 'falloff', 0, 1, 0.05, scheduleRebake));    // 0 = the old linear ramp, 1 = the physical h³/(h²+r²)^1.5 curve
    sliders.push(buildSlider(body, light, 'cool', 0, 1, 0.05, scheduleRebake));       // how far the shadow plate travels from warm-black to cold blue
    sliders.push(buildSlider(body, light, 'warm', 0, 0.3, 0.01, scheduleRebake));     // the tungsten film INSIDE each pool — the only knob that lands light ON entities
    sliders.push(buildSlider(body, light, 'spill', 0, 1, 0.05, scheduleRebake));      // starlight through viewport panes (needs a room clad in 'viewport')
    sliders.push(buildSlider(body, light, 'pitch', 3, 14, 1, scheduleRebake));       // tiles between ceiling lamps, BOTH axes. Row/column counts are ROUNDED tile divisions, so this steps: several adjacent values render identically on a given room and then the grid drops a whole rank. Low = an evenly lit warehouse, high = isolated pools over raw ambient

    section(body, 'CORNER PROFILE (re-bakes)');
    sliders.push(buildSlider(body, shape, 'cornerN', 0.6, 4, 0.1, scheduleRebake));  // superellipse exponent: 1 = 45° chamfer · 2 = circular fillet · higher = squarer

    section(body, 'WALL HEIGHT (re-bakes)');
    sliders.push(buildSlider(body, wall, 'up', 0, 36, 1, scheduleRebake));      // room north face rise
    sliders.push(buildSlider(body, wall, 'corUp', 0, 48, 1, scheduleRebake));   // include the shipped 30px corridor face without clamping the readout
    sliders.push(buildSlider(body, wall, 'skirt', 6, 44, 1, scheduleRebake));   // hull drop below the station
    sliders.push(buildSlider(body, wall, 'side', 4, 7, 1, scheduleRebake));     // e/w wall band width — 7 is the hull's own reach (`pad`); past it the wall juts out of the station silhouette
    sliders.push(buildSlider(body, wall, 'sideCap', 2, 6, 1, scheduleRebake));  // lit top surface of the e/w/s walls — the crown ring's width
    sliders.push(buildSlider(body, wall, 'hullLit', 0.1, 1, 0.01, scheduleRebake));   // exterior exposure at the DECK LINE — the plate ring and the top of the skirt, where the room's light spills over the crown
    sliders.push(buildSlider(body, wall, 'hullVoid', 0, 0.8, 0.01, scheduleRebake));  // exterior exposure at the skirt's FOOT — starlight only; the skirt fades between the two

    if (industrial()) {
      section(body, 'INDUSTRIAL MATERIAL LIGHT');
      sliders.push(buildSlider(body, industrial, 'fixtureTint', 0, .3, .01, scheduleRebake));
      sliders.push(buildSlider(body, industrial, 'ambientLift', 0, .2, .01, scheduleRebake));
      sliders.push(buildSlider(body, industrial, 'floorGain', .65, 1.2, .01, scheduleRebake));
      sliders.push(buildSlider(body, industrial, 'wallGain', .65, 1.2, .01, scheduleRebake));
      sliders.push(buildSlider(body, industrial, 'contact', 0, .6, .01, scheduleRebake));
      sliders.push(buildSlider(body, industrial, 'cut', 0, 3, .05, scheduleRebake));          // how far a lamp pool opens the ambient film (1 = the pre-09-22 station)
      sliders.push(buildSlider(body, industrial, 'key', 0, 2, .05, scheduleRebake));          // warm gain landed ON the surface inside each pool (0 = off)
      sliders.push(buildSlider(body, industrial, 'keyReach', .2, 1, .02, scheduleRebake));    // key radius as a fraction of the cut — tighter = distinct pools, wider = haze
      sliders.push(buildSlider(body, industrial, 'keyProps', 0, 4, .1, scheduleRebake));      // screen/beacon colour splashed onto what surrounds them
      sliders.push(buildSlider(body, industrial, 'keyPropReach', .2, 2, .05, scheduleRebake));
      sliders.push(buildSlider(body, industrial, 'shadeCool', 0, .3, .01, scheduleRebake));   // unlit deck leans blue, lamp pools warm
    }
    section(body, 'PRESETS');
    const presetWrap = document.createElement('div');
    presetWrap.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;';
    Object.entries(PRESETS).forEach(([name, p]) => btn(presetWrap, name, () => applyPreset(p)));
    body.appendChild(presetWrap);

    section(body, 'VALUES');
    readout = document.createElement('textarea');
    readout.readOnly = true;
    readout.style.cssText = 'width:100%;height:46px;margin-top:3px;font:inherit;font-size:10px;background:rgba(0,0,0,.5);color:#9adcb0;border:1px solid rgba(255,170,51,.3);border-radius:3px;resize:none;';
    body.appendChild(readout);

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:6px;margin-top:7px;';
    btn(actions, 'COPY VALUES', () => {
      const txt = readout.value;
      // the one clipboard: the success flash only when the copy happened
      U.copyText(txt).then(ok => { if (ok) flash('copied ✓'); else { readout.select(); flash('select+copy'); } });
    }, true);
    btn(actions, 'RESET', () => { Object.assign(crt(), CRT_DEFAULTS); Object.assign(tube(), TUBE_DEFAULTS); applyTube(); Object.assign(light(), LIGHT_DEFAULTS); Object.assign(wall(), WALL_DEFAULTS); Object.assign(depth(), DEPTH_DEFAULTS); Object.assign(shape(), SHAPE_DEFAULTS); scheduleRebake(); syncAll(); });
    body.appendChild(actions);

    const note = document.createElement('div');
    note.style.cssText = 'margin-top:6px;font-size:10px;opacity:.55;line-height:1.25;';
    note.textContent = 'live: scanlines/fade/glow · lighting re-bakes on release';
    body.appendChild(note);

    let flashT = 0;
    function flash(msg) { note.textContent = msg; clearTimeout(flashT); flashT = setTimeout(() => note.textContent = 'live: scanlines/fade/glow · lighting re-bakes on release', 1200); }

    document.body.appendChild(box);
    syncAll();
  }

  function ready() { return W() && W().crt && SB() && SB().LIGHT; }
  function boot(tries) {
    if (ready()) {
      build();
      // Asset readiness applies the authored-material CRT profile asynchronously.
      // Keep the sliders in sync with the same live values shown in the receipt.
      if(typeof IndustrialTextures!=='undefined')IndustrialTextures.ready.then(()=>setTimeout(syncAll,0));
      return;
    }
    if (tries <= 0) { console.warn('[crtlab] World/StationBake not ready'); return; }
    setTimeout(() => boot(tries - 1), 200);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => boot(40));
  else boot(40);
})();

// Local seeded station only. Compare dock buttons without saving anything to the user's layout.
(function dockLab() {
  if (!window.__STARNET_DEV__) return;
  const params = new URLSearchParams(location.search);
  const requested = params.get('docklab');
  const rail = document.getElementById('bottombar');
  if (!requested || !rail) return;
  const presets = { steel: [9, 4, 16], glass: [9, 4, 16], round: [24, 8, 12], silver: [24, 8, 16], prism: [15, 8, 16], orbit: [24, 10, 14], alloy: [20, 8, 13], bridge: [16, 4, 13] };
  const controls = [['radius', 'Corners', 5, 24], ['space', 'Spacing', 4, 12], ['icon', 'Icon size', 11, 16]];
  const css = document.createElement('style');
  css.textContent = `
    #dock-lab {
      position: fixed; z-index: 2147483000; top: 10vh; left: 50%; transform: translateX(-50%);
      color: var(--ph-bright); font: 18px/1.15 'VT323',monospace; text-shadow: none;
      background: var(--vx-lcd); border-radius: 16px; padding: 7px; box-shadow: var(--vx-seat-shadow), 0 0 0 2px #a6b1bc, 0 6px 30px #000b;
      max-width: 96vw; width: max-content; max-height: 75vh; overflow: auto;
      & summary { font-size: 17px; cursor: pointer; letter-spacing: 1px; padding: 2px 8px; }
      & button {
        font: inherit; color: var(--ph-bright); border: none; padding: 6px 12px; cursor: pointer;
        background: var(--vx-cap); box-shadow: var(--vx-cap-shadow); border-radius: 8px;
      }
      & button:hover { background: var(--vx-cap-hot); }
      & button[aria-pressed=true] { background: var(--vx-cap-on); color: var(--vx-ink-hot); }
      & :focus-visible { outline: 2px solid var(--ph); }
      & [role=group], & footer { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; padding: 5px; }
      & label { display: grid; grid-template-columns: 85px 1fr 40px; padding: 5px 12px; gap: 14px; align-items: center; }
      & input { min-width: 0; width: 100%; accent-color: var(--ph); }
      & output { justify-self: end; }
      @media (max-width: 1199px) { & [data-setting=space] { display: none; } }
      & [role=group] { display: grid; grid-template-columns: repeat(6, 1fr); }
      & [role=group] button:is([value=steel], [value=glass]) { grid-column: span 3; }
      @media (max-width: 520px) {
        & [role=group] button { grid-column: span 2; }
      }
      & [data-position] button { grid-column: span 3; }
      @media (max-width: 860px), (max-width: 1000px) and (max-height: 500px) {
        & [data-position] { display: none; }
      }
      & footer { justify-content: flex-end; }
    }
    @media (min-width: 861px) and (min-height: 501px), (min-width: 1001px) {
      html body.vx:not(.hud-mode) #screen-game #bottombar[data-dock-side=left] {
        /* Keep the six shortcuts together, then share the gap before CTX with widgets and minimized windows. */
        grid-template-columns: repeat(6, var(--dock-key)) repeat(2, minmax(0, 1fr)) auto;
        & > #wr-bot { grid-column: 7 / 9; margin-inline: 16px 6px; }
        &:has(> #term-strip.has-chips) > #wr-bot { grid-column-end: 8; }
        & > #term-strip.has-chips { grid-column: 8 / 9; }
        & > #wr-bot[data-empty="1"] + #term-strip.has-chips { grid-column: 7 / 9; margin-left: 64px; }
        & > .bb-right { grid-column: 9 / 10; }
      }
    }
    html body.vx:not(.hud-mode) #screen-game #bottombar#bottombar[data-preview] > .bb-group[data-group] {
      & > .bb-grp {
        border-radius: var(--preview-radius) !important;
        @media (min-width: 1200px) {
          width: calc(100% - var(--preview-space));
          margin-inline: calc(var(--preview-space) / 2);
        }
        & .bb-gi svg { width: var(--preview-icon); height: var(--preview-icon); }
      }
    }
    html body.vx:not(.hud-mode) #screen-game #bottombar#bottombar {
      /* v0.16.0's shared bezel, 34px keycaps and window lamps. The six current actions stay wired. */
      &:is([data-preview=steel], [data-preview=glass]) {
        @media (min-width: 1001px) { --dock-key: clamp(104px, 8vw + 10px, 128px); }
      }
      &:is([data-preview=steel], [data-preview=glass]) > .bb-group[data-group] {
        &::before { content: ''; }
        & > .bb-grp {
          @media (max-width: 1199px) { width: calc(100% - 4px); margin-inline: 2px; }
          & .bb-gi { background: none; box-shadow: none; }
        }
        &[data-group=crew] > .bb-grp { border-radius: 20px var(--preview-radius) var(--preview-radius) 20px !important; }
        &[data-group=system] > .bb-grp { border-radius: var(--preview-radius) 20px 20px var(--preview-radius) !important; }
        &:is(.has-active, .open) > .bb-grp .bb-gi, & > .bb-grp:active .bb-gi {
          background: none; color: inherit; filter: none;
        }
        /* Reuse the original lamp socket and navdock's actual open-window state. */
        @media (min-width: 1001px) {
          &::before { top: -3px; bottom: -3px; }
          & > .bb-grp {
            padding-right: 20px !important;
            &::before { content: ''; right: 7px !important; width: 10px; height: 10px; margin-top: -5px; }
            &::after { content: '' !important; right: 9px; }
          }
          @media (min-height: 800px) {
            & > .bb-grp { height: 34px !important; }
          }
          @media (max-width: 1399px) {
            & > .bb-grp { font-size: 16px; letter-spacing: .5px; gap: 4px !important; }
          }
        }
        @media (max-width: 1000px) {
          &.has-active > .bb-grp::after {
            content: '' !important; top: 4px; right: 4px; width: 4px; height: 4px; margin-top: 0;
          }
          &::before { inset: -2px 0; }
        }
        @media (max-width: 600px) {
          &::before { inset: 0; border-radius: 0; box-shadow: none; }
          &:is([data-group=crew], [data-group=connect]) {
            &::before { border-radius: 24px 0 0 24px; }
            & > .bb-grp { border-radius: 20px var(--preview-radius) var(--preview-radius) 20px !important; }
          }
          &:is([data-group=build], [data-group=system]) {
            &::before { border-radius: 0 24px 24px 0; }
            & > .bb-grp { border-radius: var(--preview-radius) 20px 20px var(--preview-radius) !important; }
          }
        }
      }
      &[data-preview=steel] > .bb-group[data-group]:not(.has-active, .open) > .bb-grp:not(:active) {
        --key-face: var(--vx-keyg), radial-gradient(ellipse 50% 60% at 28% 0%, #fff9, transparent),
          linear-gradient(#f6f9fc, #d8e0e8 34%, #abb6c3 55%, #7c8998 82%, #bcc6d3);
        --key-ink: var(--vx-ink);
        text-shadow: 0 1px var(--vx-ink-hi);
        box-shadow: inset 0 1px #fff, inset 0 -1px #ffffffab, inset 0 -7px 7px -3px #050b14b3,
          inset 0 0 5px #04091594, 0 0 0 1px #030507, 0 2px 3px #000;
        & .bb-gi { color: color-mix(in srgb, var(--ph) 50%, #06101b); filter: drop-shadow(0 1px #fff6); }
      }
      &[data-preview=glass] > .bb-group[data-group]:not(.has-active, .open) > .bb-grp:not(:active) {
        --key-face: var(--vx-cap);
        box-shadow: inset 0 1px #ffffffa6, inset 0 -1px #d9e6f47a, inset 0 -5px 7px -4px #000,
          inset 0 0 0 1px #8a9bae4d, 0 0 0 1px #040608, 0 2px 3px #000;
        & .bb-gi { color: #e4ecf7; filter: drop-shadow(0 1px 1px #000); }
      }
      &[data-preview=silver] > .bb-group[data-group] {
        /* Round's smoked glass with a single silver edge. Keep the glyph bare even when selected. */
        & > .bb-grp .bb-gi { background: none; box-shadow: none; color: inherit; }
        &:not(.has-active, .open) > .bb-grp:not(:active) {
          --key-face: var(--vx-keyg), linear-gradient(#ffffff21, #ffffff07 43%, transparent 45%),
            linear-gradient(#53606f, #2c343e 43%, #111720 47%, #080c12 79%, #202a36);
          box-shadow: inset 0 1px #ffffff91, inset 0 -1px #aebfcf52, 0 0 0 1px #07090d,
            0 1px 0 1px #d6e0eacc, 0 2px 3px 1px #02060a9c;
          & .bb-gi { color: #dce6f1; filter: drop-shadow(0 1px 1px #000); }
          @media (hover: hover) {
            &:hover { --key-face: var(--vx-cap-hot); }
          }
        }
        &:is(.has-active, .open) > .bb-grp .bb-gi, & > .bb-grp:active .bb-gi {
          background: none; color: inherit;
        }
      }
      &[data-preview=orbit] > .bb-group[data-group] > .bb-grp {
        background: linear-gradient(#404b58, #101820 47%, #060b10 54%, #232d37) !important;
        box-shadow: inset 0 1px 0 #ffffff4d, inset 0 -1px #000, 0 0 0 2px #080c10, 0 2px 0 2px #ffffff96;
        & .bb-gi {
          color: #10151d; background: radial-gradient(circle at 38% 20%, white, #b3bfce 46%, #6b7480 75%, #c9d3de 92%);
          box-shadow: 0 0 0 1px #050609, 0 1px 4px #000b;
        }
        @media (min-width: 1200px) {
          padding-left: 24px !important;
          & .bb-gi { position: absolute; left: 2px; width: 24px !important; height: 24px; }
        }
      }
      &[data-preview=orbit] > .bb-group[data-group].has-active > .bb-grp {
        color: var(--vx-core) !important; text-shadow: 0 0 6px var(--ph); box-shadow: 0 0 0 1px #000, inset 0 0 0 1px var(--ph), inset 0 0 13px rgba(var(--ph-rgb),.45);
        & .bb-gi { background: var(--vx-cap-on); }
      }
      &[data-preview=alloy] > .bb-group[data-group]:not(.has-active) > .bb-grp:not(:active) {
        --key-face: var(--vx-keyg), linear-gradient(#fff8, transparent 22%), var(--vx-grain-tube), linear-gradient(#e8edf3, #b6c1cc 44%, #828e9f 75%, #abb6c4);
        --key-ink: var(--vx-ink2); text-shadow: 0 1px var(--vx-ink-hi);
        box-shadow: inset 0 1px #fff, inset 0 -1px #fff9, inset 0 -4px 4px #090e1850, 0 0 0 1px #050608, 0 2px 2px 1px #0009;
        & .bb-gi { background: var(--vx-lcd); color: #e9f1ff; box-shadow: 0 1px 0 #ffffffce; }
      }
      &[data-preview=prism] > .bb-group[data-group]:not(.has-active) > .bb-grp:not(:active) {
        --key-face: var(--vx-cap);
        box-shadow: inset 0 1px #ffffff91, inset 0 -1px #ffffff38, 0 0 0 1px #030405, 0 2px 2px 1px #040608ba;
        & .bb-gi { background: transparent; color: #e7eff7; box-shadow: none; filter: drop-shadow(0 1px 1px #000); }
      }
      &[data-preview=bridge] > .bb-group[data-group] {
        &::before {
          content: ''; inset: -3px 0; border-radius: 0; clip-path: inset(-4px 0);
          background: #05080c; box-shadow: 0 1px 1px #fffa, 0 -1px 1px #000;
        }
        &[data-group=crew]::before { border-radius: 30px 0 0 30px; }
        &[data-group=system]::before { border-radius: 0 30px 30px 0; }
        &:not(.has-active) > .bb-grp:not(:active) {
          --key-face: linear-gradient(#666f79, #313a43 35%, #1b2229 54%, #171d25 84%, #303945);
          box-shadow: inset 0 1px #c2c7cd, inset 0 -1px #000, inset 0 -4px 6px #0008;
          & .bb-gi { background: var(--vx-knob); box-shadow: 0 1px 0 #fff6, 0 0 0 1px #000; }
        }
      }
      &[data-preview] > .bb-group[data-group] > .bb-grp:active { filter: brightness(.87); }
      @media (hover:hover) {
        &[data-preview] > .bb-group[data-group] > .bb-grp:hover { filter: brightness(1.18); }
      }
    }
  `;
  document.head.appendChild(css);
  const panel = document.createElement('details');
  panel.id = 'dock-lab';
  panel.open = true;
  panel.innerHTML = '<summary>DOCK STYLES</summary><div role="group" aria-label="Button finish"></div>' +
    '<div data-position role="group" aria-label="Dock position"><button type="button" value="left">LEFT</button>' +
    '<button type="button" value="center">CENTER</button></div>' +
    '<details><summary>FINE TUNE</summary><div class="sliders"></div><footer><button type="button" data-reset>RESET</button>' +
    '<button type="button" data-copy>COPY VALUES</button></footer></details>';
  const copy = panel.querySelector('[data-copy]');
  const buttons = panel.querySelector('[role=group]');
  const positions = panel.querySelector('[data-position]');
  function align(side) {
    rail.dataset.dockSide = side;
    for (const b of positions.children) b.setAttribute('aria-pressed', String(b.value === side));
    copy.textContent = 'COPY VALUES';
  }
  for (const b of positions.children) b.onclick = () => align(b.value);
  align(params.get('dockside') === 'left' ? 'left' : 'center');
  const sliders = controls.map(([prop, label, min, max]) => {
    const row = document.createElement('label');
    row.dataset.setting = prop;
    row.innerHTML = label + '<input type="range" min="' + min + '" max="' + max + '"><output></output>';
    const input = row.querySelector('input');
    function set(value) {
      input.value = value;
      row.querySelector('output').value = value + 'px';
      rail.style.setProperty('--preview-' + prop, value + 'px');
      copy.textContent = 'COPY VALUES';
    }
    input.oninput = () => set(input.value);
    panel.querySelector('.sliders').appendChild(row);
    return { input, set };
  });
  function choose(name) {
    rail.dataset.preview = name;
    for (const b of buttons.children) b.setAttribute('aria-pressed', String(b.value === name));
    sliders.forEach((slider, i) => slider.set(presets[name][i]));
  }
  for (const name of Object.keys(presets)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.value = name;
    b.textContent = (name === 'steel' || name === 'glass' ? '0.16 ' : '') + name.toUpperCase();
    b.onclick = () => choose(name);
    buttons.appendChild(b);
  }
  panel.querySelector('[data-reset]').onclick = () => choose(rail.dataset.preview);
  const settings = () => [rail.dataset.preview, 'position=' + rail.dataset.dockSide, ...controls.map(([key], i) => key + '=' + sliders[i].input.value)].join(' ');
  copy.onclick = () => {
    const current = settings();
    U.copyText(current).then(ok => {
      if (current === settings()) copy.textContent = ok ? 'COPIED' : 'COPY FAILED';
    });
  };
  panel.addEventListener('keydown', e => e.stopPropagation());
  rail.closest('#screen-game').appendChild(panel);
  choose(Object.hasOwn(presets, requested) ? requested : 'round');
})();
