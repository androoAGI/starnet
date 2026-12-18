/* StarNet WorldLight — spatial illumination for the station's local pixel frame.
 * All sources are supplied by the world: this module invents no activity or fixtures.
 * setGeometry() must follow each projection/bake, including edits that move the origin.
 * prepare(frame) exposes current illumination before bodies and shadows are drawn;
 * render(ctx[, frame]) composites it later. Both preserve the caller's world transform.
 * render() replaces the old lightCv, fixture glow and prop emission passes. It preserves
 * the caller's world transform and canvas state. The interior path comes from the bake;
 * walls come from projectGeometry.canStep, including the actual sealed-airlock state.
 */
'use strict';

const WorldLight = (() => {
  const deckSuits = typeof DeckSuits !== 'undefined' && DeckSuits.enabled;
  const TAU = Math.PI * 2, EPS = 1e-7;
  const QUALITY = Object.freeze({
    high: Object.freeze({ rays: 96, areaSamples: 5, mapPixels: 2400000, stampPixels: 6000000, maxSources: 512 }),
    balanced: Object.freeze({ rays: 64, areaSamples: 3, mapPixels: 1200000, stampPixels: 3000000, maxSources: 384 }),
    low: Object.freeze({ rays: 40, areaSamples: 1, mapPixels: 600000, stampPixels: 1500000, maxSources: 256 })
  });
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const finite = (v, fallback) => Number.isFinite(+v) ? +v : fallback;
  const clock = () => typeof performance !== 'undefined' ? performance.now() : Date.now();
  const originOf = l => ({ x: finite(l.originX, l.x), y: finite(l.originY, l.y) });

  // Contiguous boundaries become one segment, so a long wall has two ray endpoints,
  // not hundreds. Open joins and thresholds transmit light; a sealed seam does not.
  function buildSegments(geo, tileSize) {
    if (!geo || !geo.zoneGrid) return [];
    const T = Math.max(1, finite(tileSize, finite(geo.TILE, 12)));
    const cols = geo.COLS | 0, rows = geo.ROWS | 0, lines = new Map();
    const zone = (x, y) => x < 0 || y < 0 || x >= cols || y >= rows ? null : geo.zoneGrid[y * cols + x];
    const add = (axis, line, lo) => {
      const key = axis + ':' + line;
      let list = lines.get(key); if (!list) lines.set(key, list = []);
      list.push(lo);
    };
    const blocked = (x, y, nx, ny, a, b) => b == null || (a !== b &&
      !(typeof geo.canStep === 'function' && geo.canStep(x, y, nx, ny)));
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const a = zone(x, y); if (a == null) continue;
      if (zone(x - 1, y) == null) add('v', x, y);
      if (zone(x, y - 1) == null) add('h', y, x);
      if (blocked(x, y, x + 1, y, a, zone(x + 1, y))) add('v', x + 1, y);
      if (blocked(x, y, x, y + 1, a, zone(x, y + 1))) add('h', y + 1, x);
    }
    const segments = [];
    for (const [key, values] of lines) {
      values.sort((a, b) => a - b);
      const [axis, raw] = key.split(':'), line = +raw * T;
      let start = values[0], end = start + 1;
      const emit = () => segments.push(axis === 'v'
        ? { x1: line, y1: start * T, x2: line, y2: end * T }
        : { x1: start * T, y1: line, x2: end * T, y2: line });
      for (let i = 1; i < values.length; i++) {
        if (values[i] <= end) end = Math.max(end, values[i] + 1);
        else { emit(); start = values[i]; end = start + 1; }
      }
      emit();
    }
    return segments;
  }

  // Returns a ray distance, or Infinity. Collinear walls are tested explicitly: light
  // cannot travel through the end of a closed seam merely because the ray is axial.
  function rayDistance(x, y, dx, dy, s) {
    const sx = s.x2 - s.x1, sy = s.y2 - s.y1, qx = s.x1 - x, qy = s.y1 - y;
    const det = dx * sy - dy * sx;
    if (Math.abs(det) < EPS) {
      if (Math.abs(qx * dy - qy * dx) > EPS) return Infinity;
      const a = qx * dx + qy * dy, b = (s.x2 - x) * dx + (s.y2 - y) * dy;
      if (Math.max(a, b) < EPS) return Infinity;
      return Math.max(EPS, Math.min(a, b));
    }
    const t = (qx * sy - qy * sx) / det, u = (qx * dy - qy * dx) / det;
    return t > EPS && u >= -EPS && u <= 1 + EPS ? t : Infinity;
  }

  function nearbySegments(segments, light) {
    const o = originOf(light);
    const x0 = Math.min(o.x, light.x - light.r), x1 = Math.max(o.x, light.x + light.r);
    const y0 = Math.min(o.y, light.y - light.r), y1 = Math.max(o.y, light.y + light.r);
    return segments.filter(s => Math.max(s.x1, s.x2) >= x0 && Math.min(s.x1, s.x2) <= x1 &&
      Math.max(s.y1, s.y2) >= y0 && Math.min(s.y1, s.y2) <= y1);
  }

  function visibilityPolygon(light, segments, rays) {
    if (!light || !(light.r > 0)) return [];
    const o = originOf(light), reach = light.r + Math.hypot(o.x - light.x, o.y - light.y);
    const local = nearbySegments(segments || [], light), angles = [], count = clamp(rays | 0 || 64, 24, 192);
    for (let i = 0; i < count; i++) angles.push(i * TAU / count);
    for (const s of local) for (const [x, y] of [[s.x1, s.y1], [s.x2, s.y2]]) {
      const a = Math.atan2(y - o.y, x - o.x);
      for (const offset of [-0.00001, 0, 0.00001]) angles.push(((a + offset) % TAU + TAU) % TAU);
    }
    angles.sort((a, b) => a - b);
    return angles.map(angle => {
      const dx = Math.cos(angle), dy = Math.sin(angle);
      let d = reach;
      for (const s of local) d = Math.min(d, rayDistance(o.x, o.y, dx, dy, s));
      return { x: o.x + dx * d, y: o.y + dy * d };
    });
  }

  function visibleAt(light, x, y, segments) {
    return visibleFrom(light, x, y, segments, originOf(light));
  }

  function visibleFrom(light, x, y, segments, o) {
    if (Math.hypot(x - light.x, y - light.y) > light.r) return false;
    const dx = x - o.x, dy = y - o.y, d = Math.hypot(dx, dy);
    if (d < EPS) return true;
    for (const s of segments) if (rayDistance(o.x, o.y, dx / d, dy / d, s) < d - EPS) return false;
    return true;
  }

  function emitterOrigins(light, segments, count) {
    const center = originOf(light), radius = clamp(finite(light.softness, 0), 0, 4);
    if (!(radius > 0) || count === 1) return [center];
    const offsets = count === 3 ? [[-1, 0], [1, 0]] : [[-1, 0], [1, 0], [0, -1], [0, 1]];
    return [center].concat(offsets.map(([dx, dy]) => {
      const o = { x: center.x + dx * radius, y: center.y + dy * radius };
      // An area emitter adjacent to a wall cannot place part of its luminous
      // aperture in the next room. Retain that sample at the physical origin.
      const gate = { x: center.x, y: center.y, r: radius + 1 };
      return visibleAt(gate, o.x, o.y, segments) ? o : center;
    }));
  }

  function visibilityFraction(light, x, y, segments) {
    if (Math.hypot(x - light.x, y - light.y) > light.r) return 0;
    const origins = light.origins || emitterOrigins(light, segments, 5);
    let visible = 0;
    for (const o of origins) if (visibleFrom(light, x, y, segments, o)) visible++;
    return visible / origins.length;
  }

  // Smooth, finite reach: no hard circular edge, no infinite inverse-square tail.
  function falloff(t) {
    t = clamp(finite(t, 1), 0, 1);
    const q = 1 - t * t;
    return q * q / (1 + 3 * t * t);
  }

  const channel = n => Math.round(clamp(finite(n, 0), 0, 255));
  function normalizeLight(source, fixture, gain, tileSize = 12) {
    if (!source || !Number.isFinite(+source.x) || !Number.isFinite(+source.y) || !(+source.r > 0)) return null;
    let c = source.c || source.color || source.rgb || (fixture ? [255, 192, 104] : [170, 215, 255]);
    if (typeof c === 'string') c = c.split(',').map(Number);
    if (!Array.isArray(c) || c.length < 3) return null;
    c = [channel(c[0]), channel(c[1]), channel(c[2])];
    // The bake's .22 ROOM_FIXTURE_GAIN was only the highlight on top of a separate
    // .46 diffuse room cut. This replacement owns BOTH: restore that legacy source
    // to full fixture energy, while keeping explicit zero and other gains intact.
    const rawGain = finite(source.gain, 1);
    const fixturePower = fixture && Math.abs(rawGain - 0.22) < 0.000001 ? 1 : rawGain;
    const a = clamp(finite(source.a, fixture ? 0.86 : 0) * finite(gain, 1) * (fixture ? fixturePower : 1), 0, 1);
    if (a <= 0) return null;
    const light = { x: +source.x, y: +source.y, r: clamp(+source.r, 1, 768), c, a, fixture: !!fixture,
      originX: finite(source.originX, +source.x), originY: finite(source.originY, +source.y),
      softness: clamp(finite(source.softness, fixture ? 1.2 : 0.7), 0, 4), beam: null };
    // A shaft requires the supplied physical housing and its outward normal.
    // Ordinary room pools and screen emission never manufacture a visible cone.
    const b = source.beam || { x: source.emitX, y: source.emitY, dx: source.normalX, dy: source.normalY };
    const dx = finite(b.dx, 0), dy = finite(b.dy, 0), norm = Math.hypot(dx, dy);
    if (Number.isFinite(+b.x) && Number.isFinite(+b.y) && norm > EPS) {
      const reach = Math.hypot(+b.x - light.x, +b.y - light.y);
      light.beam = { x: +b.x, y: +b.y, dx: dx / norm, dy: dy / norm,
        deckY: Number.isFinite(source.tileY) ? source.tileY * tileSize : Math.max(+b.y, light.y - 1.5 * tileSize),
        length: clamp(finite(b.length, reach + light.r * 0.32), 1, Math.min(256, reach + light.r)),
        width: clamp(finite(b.width, light.r * 0.18), 2, 36),
        strength: clamp(finite(b.strength, 0.055), 0, 0.12) };
    }
    return light;
  }

  // trans (optional): the caller's remembered visibilityFraction for these segments — same value, fewer rays
  function lightAt(x, y, lights, segments, trans) {
    const rgb = [0, 0, 0]; let strongest = null, strength = 0, energy = 0, dx = 0, dy = 0;
    for (const l of lights) {
      const transmission = trans ? trans(l, x, y) : visibilityFraction(l, x, y, segments); if (!transmission) continue;
      const v = l.a * falloff(Math.hypot(x - l.x, y - l.y) / l.r) * transmission;
      for (let i = 0; i < 3; i++) rgb[i] += l.c[i] * v;
      const o = originOf(l), d = Math.hypot(o.x - x, o.y - y);
      if (d > EPS) { dx += (o.x - x) / d * v; dy += (o.y - y) / d * v; }
      energy += v;
      if (v > strength) { strength = v; strongest = l; }
    }
    const direction = Math.hypot(dx, dy);
    // A weighted colour retains warm/cool identity when overlapping emitters would
    // saturate additive rgb to white. Direction points from the body TO the light.
    return { rgb: rgb.map(v => Math.round(clamp(v, 0, 255))), strength, source: strongest,
      color: rgb.map(v => energy > EPS ? Math.round(clamp(v / energy, 0, 255)) : 0),
      dx: direction > EPS ? dx / direction : 0, dy: direction > EPS ? dy / direction : 0,
      energy, coherence: energy > EPS ? clamp(direction / energy, 0, 1) : 0 };
  }

  function shadowFor(body, lights, segments, preparedHit) {
    const x = finite(body.x, body.px), y = finite(body.y, body.py);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const hit = preparedHit || lightAt(x, y, lights, segments), src = hit.source;
    const origin = src ? originOf(src) : null;
    const d = origin ? Math.hypot(x - origin.x, y - origin.y) : 1;
    const height = clamp(finite(body.height, 18), 2, 90), width = clamp(finite(body.width, 8), 2, 140);
    return { x, y, dx: src ? -hit.dx : 0.4, dy: src ? -hit.dy : 0.9165, width,
      length: height * (src ? clamp(d / src.r, 0.15, 0.7) * (0.35 + hit.coherence * 0.65) : 0.3),
      penumbra: clamp(width * 0.16 + height * 0.035, 0.7, 5),
      alpha: clamp(finite(body.opacity, 0.22) * (0.65 + hit.strength), 0, 0.42),
      contactAlpha: clamp(finite(body.opacity, 0.22) * 0.8, 0, 0.24) };
  }

  function create(options) {
    options = options || {};
    let quality = QUALITY[options.quality] ? options.quality : 'high';
    // key/keyProps/keyReach/shadeCool drive the KEY buffer: an overlay-composited
    // light map (neutral .5 = unchanged, above = gain up to 2x). The dark film can
    // only remove darkness; this is the one pass that puts light ON a surface.
    let config = Object.assign({ ambient: 0.82, wallAmbient: 0.28, fixtureTint: 0.17,
      emission: 1, propLift: 0.65, propTint: 1, atmosphere: 0.25, shafts: 1, sampleCacheLimit: 512,
      key: 0, keyProps: 1, keyReach: 0.62, keyPropReach: 1.2, shadeCool: 0, cut: 1 }, options);
    let geo = null, geometryOptions = {}, segments = [], width = 1, height = 1, ratio = 1;
    let interiorPath = null, interiorMask = null, surfaceMask = null, surfaceChunks = [];
    let baseDark = null, baseGlow = null, frameDark = null, frameGlow = null, baseKey = null, frameLift = null;
    let fixtureLights = [], currentLights = [], stampPixels = 0, disposed = false;
    let preparedFrame = null, preparedLights = [], preparedConfigRevision = -1;
    const stamps = new Map(), canvasWatches = new Map(), lostCanvases = new Set(), samples = new Map();
    /* NUMERIC LIGHT KEYS (2026-10-20, "eats my PC's resources"). The composed maps and the sample cache were keyed on
       strings rebuilt every frame (~12 KB of them on Andrew's station), and the map key rounded each alpha to a byte, so
       a screen's ±1.5% flicker kept crossing a byte boundary and re-blitting the station-sized maps several times a
       second. Each light now packs into a reused Float64Array, LIGHT_SLOTS numbers a light:
         x y r c0 c1 c2 originX originY softness · beam? bx by bdx bdy blength bwidth bstrength deckY · alpha
       Geometry and config compare exactly. The MAPS hold each alpha inside a MAP_ALPHA_BAND (1.5 LSB) band around the
       alpha they were built with: a wiggle that small is below what the map can show, while switching a light on, off
       or to work moves far past it and rebuilds that very frame. The SAMPLE key keeps exact alpha (band 0): sprites and
       shadows still follow sub-byte changes. */
    const LIGHT_SLOTS = 19, ALPHA_SLOT = 18, MAP_ALPHA_BAND = 1.5;
    const lightKey = () => ({ keys: new Float64Array(LIGHT_SLOTS * 16), n: -1 });   // n < 0: nothing recorded yet
    const fixtureMap = lightKey(), propMap = lightKey(), fixtureSample = lightKey(), propSample = lightKey();
    const STATIC_CONFIG = ['ambient', 'ambientLift', 'roomBounce', 'wallAmbient', 'fixtureTint', 'shafts', 'key', 'keyReach', 'shadeCool', 'cut', 'night', 'wallBounce'];
    const staticConfig = new Array(STATIC_CONFIG.length), dynamicConfig = new Float64Array(4);
    let sampleGeometry = -1, sampleConfig = -1, sampleQuality = '', sampleAmbient;   // what the cached samples were taken under
    let resourcesDirty = false, retryResourcesAt = 0;
    const metrics = { geometryRevision: 0, staticBuilds: 0, dynamicBuilds: 0, visibilityBuilds: 0,
      frames: 0, preparations: 0, beamBuilds: 0, lastBuildMs: 0, droppedSources: 0, supported: true, contextLosses: 0, contextRecoveries: 0,
      configRevision: 0, groundClipBuilds: 0, sampleCacheHits: 0, sampleCacheMisses: 0, sampleSourcesWalked: 0, sampleCacheEvictions: 0, sampleCacheInvalidations: 0 };
    const sampleLimit = () => clamp(Math.floor(finite(config.sampleCacheLimit, 512)), 0, 2048);
    /* GEOMETRY-SCOPED VISIBILITY (2026-10-07, a 207-source station drew at ~22ms): an emitter's area origins, and
       the wall-occlusion fraction a point sees from them, depend only on the walls (segments) and the emitter's
       physical origin + softness — never on its brightness. prepare() re-normalizes every source each frame and a
       working screen changes some alpha every frame, which (correctly) clears the sample cache: so every sample
       re-ran 5 origins × every wall for every source in reach, and every source re-derived its origins (~100k ray
       tests a frame). Both are now remembered for the current wall set; brightness still reaches every sample
       exactly, and a new wall set (setGeometry, a quality change) starts both caches over. */
    const ORIGIN_LIMIT = 4096, TRANS_LIMIT = 32768;
    let visFor = null; const originCache = new Map(), transCache = new Map();
    function visScope() { if (visFor !== segments) { visFor = segments; originCache.clear(); transCache.clear(); nearSegCache.clear(); } }
    const originKey = (l, count) => finite(l.originX, l.x) + ',' + finite(l.originY, l.y) + ',' + l.softness + ',' + count;
    function originsOf(l, count) {
      visScope();
      const k = originKey(l, count); let o = originCache.get(k);
      if (!o) {
        o = emitterOrigins(l, segments, count);
        if (originCache.size >= ORIGIN_LIMIT) originCache.delete(originCache.keys().next().value);
        originCache.set(k, o);
      }
      l.originKey = k; return o;
    }
    /* (2026-10-10) the walls a source can be blocked by: a ray from any of its area origins to a point in its reach lies
       inside the box around those origins and its reach, so a wall wholly outside that box can never stop it. A walking
       body's fresh sample traced 5 origins × EVERY wall of the station; it now traces the walls near the source. */
    const nearSegCache = new Map();
    function segsNear(l) {
      visScope();
      const k = l.originKey + '|' + l.x + ',' + l.y + ',' + l.r; let near = nearSegCache.get(k);
      if (!near) {
        const os = l.origins || [originOf(l)], pad = 1;
        let x0 = l.x - l.r, x1 = l.x + l.r, y0 = l.y - l.r, y1 = l.y + l.r;
        for (const o of os) { x0 = Math.min(x0, o.x); x1 = Math.max(x1, o.x); y0 = Math.min(y0, o.y); y1 = Math.max(y1, o.y); }
        x0 -= pad; x1 += pad; y0 -= pad; y1 += pad;
        near = segments.filter(s => Math.max(s.x1, s.x2) >= x0 && Math.min(s.x1, s.x2) <= x1 && Math.max(s.y1, s.y2) >= y0 && Math.min(s.y1, s.y2) <= y1);
        if (nearSegCache.size >= ORIGIN_LIMIT) nearSegCache.delete(nearSegCache.keys().next().value);
        nearSegCache.set(k, near);
      }
      return near;
    }
    // === visibilityFraction(l, x, y, segments): in reach the fraction is a function of l.origins and the walls
    // alone (visibleFrom's own reach test is the same test, already passed), so it is looked up by both
    function transmissionOf(l, x, y) {
      if (Math.hypot(x - l.x, y - l.y) > l.r) return 0;
      if (!l.originKey) return visibilityFraction(l, x, y, segments);
      visScope();
      const k = l.originKey + '|' + x + ',' + y; let v = transCache.get(k);
      if (v === undefined) {
        v = visibilityFraction(l, x, y, l.segsNear || segments);
        if (transCache.size >= TRANS_LIMIT) transCache.delete(transCache.keys().next().value);
        transCache.set(k, v);
      }
      return v;
    }
    function invalidateSamples() {
      samples.clear(); fixtureSample.n = -1; metrics.sampleCacheInvalidations++;
    }
    /* LIGHT GRID + KERNELS (2026-10-10, "slower since the new textures"). A station with ~270 emitters re-samples every
       prop and body each frame (a flickering screen changes an alpha, which correctly clears the sample cache), and
       every sample walked EVERY source with a string-keyed transmission lookup per source in reach — the hottest
       function on the floor. Two remembered halves now, both scoped to the light GEOMETRY (every source's position,
       reach and emitter origins, and the walls), never to brightness:
         · grid — each cell lists the sources whose reach box covers it, in currentLights order;
         · kernel — per exact sample point, each covering source's falloff, wall transmission and unit direction.
       A sample is then the kernel weighted by this frame's alpha and colour: the same terms lightAt computes, summed in
       the same order, so the descriptor is identical. A moving body's new point builds its kernel the old way. */
    const GRID_CELL = 64, KERNEL_LIMIT = 4096;
    let gridGeom = null, gridKeys = null, gridSegs = null, gridFor = null;
    const gridIdx = new Map(), kernels = new Map();
    function syncGrid() {
      if (gridFor === currentLights && gridSegs === segments) return;
      gridFor = currentLights;
      let same = gridSegs === segments && !!gridGeom && gridGeom.length === currentLights.length * 3;
      for (let i = 0; same && i < currentLights.length; i++) {
        const l = currentLights[i];
        same = gridGeom[i * 3] === l.x && gridGeom[i * 3 + 1] === l.y && gridGeom[i * 3 + 2] === l.r && gridKeys[i] === l.originKey;
      }
      if (same) return;
      gridSegs = segments; gridGeom = new Float64Array(currentLights.length * 3); gridKeys = new Array(currentLights.length);
      gridIdx.clear(); kernels.clear();
      currentLights.forEach((l, i) => {
        gridGeom[i * 3] = l.x; gridGeom[i * 3 + 1] = l.y; gridGeom[i * 3 + 2] = l.r; gridKeys[i] = l.originKey;
        const x0 = Math.floor((l.x - l.r) / GRID_CELL), x1 = Math.floor((l.x + l.r) / GRID_CELL);
        const y0 = Math.floor((l.y - l.r) / GRID_CELL), y1 = Math.floor((l.y + l.r) / GRID_CELL);
        for (let gy = y0; gy <= y1; gy++) for (let gx = x0; gx <= x1; gx++) {
          const k = gx + ',' + gy; let a = gridIdx.get(k); if (!a) gridIdx.set(k, a = []); a.push(i);
        }
      });
    }
    // the geometry half of lightAt for one point: [index, falloff, transmission, ux, uy] per contributing source
    function kernelAt(x, y, key) {
      let k = kernels.get(key);
      if (k) return k;
      k = [];
      const idx = gridIdx.get(Math.floor(x / GRID_CELL) + ',' + Math.floor(y / GRID_CELL)) || [];
      metrics.sampleSourcesWalked += idx.length;
      for (const i of idx) {
        const l = currentLights[i], transmission = transmissionOf(l, x, y); if (!transmission) continue;
        const o = originOf(l), d = Math.hypot(o.x - x, o.y - y);
        k.push(i, falloff(Math.hypot(x - l.x, y - l.y) / l.r), transmission, d > EPS ? (o.x - x) / d : NaN, d > EPS ? (o.y - y) / d : NaN);
      }
      if (kernels.size >= KERNEL_LIMIT) kernels.delete(kernels.keys().next().value);
      kernels.set(key, k);
      return k;
    }
    // lightAt's sum over a kernel, with this frame's alpha and colour (same terms, same order)
    function lightFromKernel(k) {
      const rgb = [0, 0, 0]; let strongest = null, strength = 0, energy = 0, dx = 0, dy = 0;
      for (let j = 0; j < k.length; j += 5) {
        const l = currentLights[k[j]], v = l.a * k[j + 1] * k[j + 2];
        for (let i = 0; i < 3; i++) rgb[i] += l.c[i] * v;
        if (k[j + 3] === k[j + 3]) { dx += k[j + 3] * v; dy += k[j + 4] * v; }
        energy += v;
        if (v > strength) { strength = v; strongest = l; }
      }
      const direction = Math.hypot(dx, dy);
      return { rgb: rgb.map(v => Math.round(clamp(v, 0, 255))), strength, source: strongest,
        color: rgb.map(v => energy > EPS ? Math.round(clamp(v / energy, 0, 255)) : 0),
        dx: direction > EPS ? dx / direction : 0, dy: direction > EPS ? dy / direction : 0,
        energy, coherence: energy > EPS ? clamp(direction / energy, 0, 1) : 0 };
    }
    function sample(x, y) {
      x = +x; y = +y;
      if (disposed || !Number.isFinite(x) || !Number.isFinite(y)) return lightAt(0, 0, [], segments);
      // Exact float keys: furniture reuses its sample, while a moving body never
      // receives the value from the other side of a doorway or a rounded pixel.
      const key = x + ',' + y, cached = samples.get(key);
      if (cached) {
        samples.delete(key); samples.set(key, cached); metrics.sampleCacheHits++; return cached;
      }
      metrics.sampleCacheMisses++;
      syncGrid();
      const hit = lightFromKernel(kernelAt(x, y, key)), limit = sampleLimit();
      // Descriptors are read-only so a sprite's tint adjustment cannot poison the
      // next furniture/crew draw sharing this exact physical position.
      Object.freeze(hit.rgb); Object.freeze(hit.color); Object.freeze(hit);
      if (limit) {
        while (samples.size >= limit) { samples.delete(samples.keys().next().value); metrics.sampleCacheEvictions++; }
        samples.set(key, hit);
      }
      return hit;
    }
    function lost(c) {
      if (!lostCanvases.has(c)) { lostCanvases.add(c); metrics.contextLosses++; }
      resourcesDirty = true;
    }
    const makeCanvas = (w, h) => {
      let c;
      if (typeof options.canvasFactory === 'function') c = options.canvasFactory(w, h);
      else if (typeof OffscreenCanvas !== 'undefined') c = new OffscreenCanvas(w, h);
      else if (typeof document !== 'undefined') { c = document.createElement('canvas'); c.width = w; c.height = h; }
      if (!c || !c.getContext || !c.getContext('2d')) { metrics.supported = false; return null; }
      if (typeof c.addEventListener === 'function') {
        const onLost = e => { if (e && e.preventDefault) e.preventDefault(); lost(c); };
        const onRestored = () => { lostCanvases.delete(c); resourcesDirty = true; retryResourcesAt = 0; };
        c.addEventListener('contextlost', onLost); c.addEventListener('contextrestored', onRestored);
        canvasWatches.set(c, [onLost, onRestored]);
      }
      return c;
    };
    const reset = c => { const g = c.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, c.width, c.height); g.setTransform(ratio, 0, 0, ratio, 0, 0); return g; };
    const release = c => {
      if (!c) return;
      const handlers = canvasWatches.get(c);
      if (handlers && typeof c.removeEventListener === 'function') {
        c.removeEventListener('contextlost', handlers[0]); c.removeEventListener('contextrestored', handlers[1]);
      }
      canvasWatches.delete(c); lostCanvases.delete(c); c.width = 1; c.height = 1;
    };
    const housings = [];
    const clearStamps = () => {
      for (const cv of housings) release(cv);
      housings.length = 0;
      for (const s of stamps.values()) release(s.canvas);
      stamps.clear(); stampPixels = 0;
    };

    function setGeometry(next, opts) {
      if (disposed) return false;
      metrics.supported = true;
      geo = next; geometryOptions = opts || {};
      width = Math.max(1, finite(geometryOptions.width, finite(geo && geo.W, 1)));
      height = Math.max(1, finite(geometryOptions.height, finite(geo && geo.H, 1)));
      ratio = Math.min(1, 8192 / width, 8192 / height, Math.sqrt(QUALITY[quality].mapPixels / (width * height)));
      interiorPath = geometryOptions.interiorPath || null; surfaceMask = geometryOptions.surfaceMask || null;
      interiorMask = geometryOptions.interiorMask || null;
      surfaceChunks = Array.isArray(geometryOptions.surfaceChunks) ? geometryOptions.surfaceChunks : [];
      segments = buildSegments(geo, geometryOptions.tileSize);
      for (const c of [baseDark, baseGlow, frameDark, frameGlow, baseKey, frameLift]) release(c);
      baseKey = null; frameLift = null;
      const w = Math.max(1, Math.ceil(width * ratio)), h = Math.max(1, Math.ceil(height * ratio));
      baseDark = makeCanvas(w, h); baseGlow = makeCanvas(w, h); frameDark = makeCanvas(w, h); frameGlow = makeCanvas(w, h);
      clearStamps(); fixtureMap.n = -1; propMap.n = -1; fixtureLights = []; currentLights = [];
      preparedFrame = null; preparedLights = [];
      invalidateSamples();
      resourcesDirty = false; retryResourcesAt = 0; metrics.geometryRevision++; return metrics.supported;
    }

    function deckPath(g, roomsOnly = false) {
      g.beginPath();
      if (geo && geo.allRects) {
        const T = finite(geometryOptions.tileSize, finite(geo.TILE, 12));
        for (const r of geo.allRects) {
          if (roomsOnly && geo.isCorridor?.(r.z)) continue;
          g.rect(r.x1 * T, r.y1 * T, (r.x2 - r.x1 + 1) * T, (r.y2 - r.y1 + 1) * T);
        }
      }
    }
    function clipDeckFootprint(g) {
      deckPath(g);
      g.clip();
    }

    function clipFloor(g) {
      if (interiorPath) { g.clip(interiorPath); return; }
      clipDeckFootprint(g);
      // Exact bake masks below preserve the curved corner, including wall feet.
      // With geometry alone, omit corner tiles conservatively instead of lighting
      // the wedge of outer space that lies inside a rectangular room footprint.
      if (!interiorMask && !surfaceChunks.some(c => c.interiorCv) && geo && geo.chamfers && geo.chamfers.length) {
        const T = finite(geometryOptions.tileSize, finite(geo.TILE, 12)), seen = new Set();
        g.beginPath(); g.rect(0, 0, width, height);
        for (const c of geo.chamfers) {
          const key = c[0] + ',' + c[1]; if (seen.has(key)) continue; seen.add(key);
          g.rect(c[0] * T, c[1] * T, T, T);
        }
        g.clip('evenodd');
      }
    }

    const hasInteriorMask = () => !!interiorMask || surfaceChunks.some(c => c.interiorCv);
    const hasSurface = () => !!surfaceMask || surfaceChunks.some(c => c.baseCv);
    function drawChunk(g, c, image) {
      g.drawImage(image, finite(c.x, 0), finite(c.y, 0), finite(c.w, image.width), finite(c.h, image.height));
    }
    function paintFloorMask(g, bounds) {
      if (interiorMask) { g.drawImage(interiorMask, 0, 0, width, height); return; }
      for (const c of surfaceChunks) {
        if (bounds && (finite(c.x, 0) >= bounds.x + bounds.size || finite(c.y, 0) >= bounds.y + bounds.size ||
          finite(c.x, 0) + finite(c.w, c.interiorCv ? c.interiorCv.width : 0) <= bounds.x ||
          finite(c.y, 0) + finite(c.h, c.interiorCv ? c.interiorCv.height : 0) <= bounds.y)) continue;
        if (c.interiorCv) drawChunk(g, c, c.interiorCv);
        else {
          g.save(); clipFloor(g); g.fillStyle = '#fff';
          g.fillRect(finite(c.x, 0), finite(c.y, 0), finite(c.w, 0), finite(c.h, 0)); g.restore();
        }
      }
    }

    function ensureResources() {
      const inspect = (c, g) => {
        if (!c) return;
        const ctx = g || c.getContext('2d');
        if (ctx && typeof ctx.isContextLost === 'function' && ctx.isContextLost()) lost(c);
      };
      for (const c of [baseDark, baseGlow, frameDark, frameGlow, baseKey, frameLift]) inspect(c);
      for (const cv of housings) inspect(cv);
      for (const s of stamps.values()) inspect(s.canvas, s.ctx);
      if (resourcesDirty) {
        if (clock() < retryResourcesAt) return false;
        metrics.contextRecoveries++; setGeometry(geo, geometryOptions);
        for (const c of [baseDark, baseGlow, frameDark, frameGlow]) inspect(c);
        if (resourcesDirty) retryResourcesAt = clock() + 250;
      }
      return !resourcesDirty && !!baseDark && !!baseGlow && !!frameDark && !!frameGlow;
    }

    const keyOf = l => l.x + ',' + l.y + ',' + l.r + ',' + l.c.join(',') + ',' + finite(l.originX, l.x) + ',' + finite(l.originY, l.y) + ',' + l.softness;
    const nightShaft = l => config.night && l.beam?.dy === 1 && config.wallBounce && (interiorPath || hasInteriorMask());
    function beamKey(l) {
      if (!l.beam) return '';
      const profile = nightShaft(l) ? 'surface' : 'plain';
      return profile + ':' + Object.values(l.beam).join(',');
    }
    // true when `lights` differ from what `k` recorded: the count or any geometry exactly, an alpha by `band` LSB or more
    // (band 0: any change at all). The slot order is LIGHT_SLOTS' above; a light without a shaft records zeros past its flag.
    function lightsStale(k, lights, band) {
      if (k.n !== lights.length) return true;
      const a = k.keys;
      for (let i = 0, o = 0; i < lights.length; i++, o += LIGHT_SLOTS) {
        const l = lights[i], b = l.beam;
        if (a[o] !== l.x || a[o + 1] !== l.y || a[o + 2] !== l.r || a[o + 3] !== l.c[0] || a[o + 4] !== l.c[1] || a[o + 5] !== l.c[2] ||
          a[o + 6] !== finite(l.originX, l.x) || a[o + 7] !== finite(l.originY, l.y) || a[o + 8] !== l.softness || a[o + 9] !== (b ? 1 : 0)) return true;
        if (b && (a[o + 10] !== b.x || a[o + 11] !== b.y || a[o + 12] !== b.dx || a[o + 13] !== b.dy ||
          a[o + 14] !== b.length || a[o + 15] !== b.width || a[o + 16] !== b.strength || a[o + 17] !== b.deckY)) return true;
        if (band ? Math.abs(l.a - a[o + ALPHA_SLOT]) * 255 >= band : a[o + ALPHA_SLOT] !== l.a) return true;
      }
      return false;
    }
    function recordLights(k, lights) {
      const need = lights.length * LIGHT_SLOTS;
      if (k.keys.length < need) k.keys = new Float64Array(Math.max(need, k.keys.length * 2));
      const a = k.keys;
      for (let i = 0, o = 0; i < lights.length; i++, o += LIGHT_SLOTS) {
        const l = lights[i], b = l.beam;
        a[o] = l.x; a[o + 1] = l.y; a[o + 2] = l.r; a[o + 3] = l.c[0]; a[o + 4] = l.c[1]; a[o + 5] = l.c[2];
        a[o + 6] = finite(l.originX, l.x); a[o + 7] = finite(l.originY, l.y); a[o + 8] = l.softness; a[o + 9] = b ? 1 : 0;
        a[o + 10] = b ? b.x : 0; a[o + 11] = b ? b.y : 0; a[o + 12] = b ? b.dx : 0; a[o + 13] = b ? b.dy : 0;
        a[o + 14] = b ? b.length : 0; a[o + 15] = b ? b.width : 0; a[o + 16] = b ? b.strength : 0; a[o + 17] = b ? b.deckY : 0;
        a[o + ALPHA_SLOT] = l.a;
      }
      k.n = lights.length;
    }
    // a config value compares by value; NaN matches NaN, as it did inside the old string key
    const sameValue = (a, b) => a === b || (a !== a && b !== b);
    function staticConfigStale() {
      for (let i = 0; i < STATIC_CONFIG.length; i++) if (!sameValue(staticConfig[i], config[STATIC_CONFIG[i]])) return true;
      return false;
    }
    function stamp(light, beamOnly) {
      if (beamOnly && (!light.beam || !(light.beam.strength > 0))) return null;
      const poolKey = keyOf(light);
      const key = beamOnly ? 'beam:' + beamKey(light) + ':' + poolKey : poolKey;
      const old = stamps.get(key);
      if (old) { stamps.delete(key); stamps.set(key, old); return old; }
      const size = Math.max(2, Math.min(Math.ceil(light.r * 2 * ratio), Math.floor(Math.sqrt(QUALITY[quality].stampPixels))));
      while (stamps.size && stampPixels + size * size > QUALITY[quality].stampPixels) {
        const first = stamps.keys().next().value, s = stamps.get(first);
        stamps.delete(first); stampPixels -= s.pixels; release(s.canvas);
      }
      const canvas = makeCanvas(size, size); if (!canvas) return null;
      const g = canvas.getContext('2d'), x = light.x - light.r, y = light.y - light.r;
      g.setTransform(size / (light.r * 2), 0, 0, size / (light.r * 2), -x * size / (light.r * 2), -y * size / (light.r * 2));
      // Pool alpha already encodes the area light's visibility, reach and door
      // occlusion. Reuse it for the shaft instead of tracing the same rays twice.
      // On an LRU miss (very large stations) rasterise that mask here as usual.
      const pool = beamOnly && stamps.get(poolKey);
      g.globalCompositeOperation = 'lighter';
      if (pool) {
        paintBeam(g, light);
        g.globalCompositeOperation = 'destination-in';
        g.save(); g.setTransform(1, 0, 0, 1, 0, 0);
        g.drawImage(pool.canvas, 0, 0); g.restore();
      } else {
        const gradient = g.createRadialGradient(light.x, light.y, 0, light.x, light.y, light.r);
        const rgb = 'rgba(' + light.c.join(',') + ',';
        for (const t of [0, 0.14, 0.3, 0.5, 0.7, 0.86, 1]) gradient.addColorStop(t, rgb + falloff(t) + ')');
        const origins = light.origins || emitterOrigins(light, segments, QUALITY[quality].areaSamples);
        for (const o of origins) {
          const polygon = visibilityPolygon(Object.assign({}, light, { originX: o.x, originY: o.y }), segments, QUALITY[quality].rays);
          g.save(); g.globalAlpha = 1 / origins.length;
          g.beginPath(); polygon.forEach((p, i) => i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)); g.closePath(); g.clip();
          clipFloor(g);
          if (beamOnly) paintBeam(g, light);
          else { g.fillStyle = gradient; g.fillRect(x, y, light.r * 2, light.r * 2); }
          g.restore();
        }
        if (beamOnly) {
          g.globalCompositeOperation = 'destination-in'; g.fillStyle = gradient;
          g.fillRect(x, y, light.r * 2, light.r * 2);
        }
      }
      g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
      // At the wall foot the floor is nearly edge-on to the lamp. Ramp up
      // the reflection over the first tile inside the existing visibility mask.
      if (beamOnly && nightShaft(light)) {
        const foot = light.beam.deckY;
        const feather = g.createLinearGradient(0, foot, 0, foot + finite(geo.TILE, 12));
        feather.addColorStop(0, 'rgba(0,0,0,0)');
        feather.addColorStop(1, '#000');
        g.save(); g.globalCompositeOperation = 'destination-in'; g.fillStyle = feather;
        g.fillRect(x, y, light.r * 2, light.r * 2); g.restore();
      }
      if (beamOnly) metrics.beamBuilds++;
      metrics.visibilityBuilds++;
      if (!pool && !interiorPath && hasInteriorMask()) {
        // A small temporary stamp mask unions chunk alpha before destination-in;
        // applying chunks one at a time would erase each preceding chunk's light.
        const mask = makeCanvas(size, size);
        if (mask) {
          const m = mask.getContext('2d');
          m.setTransform(size / (light.r * 2), 0, 0, size / (light.r * 2), -x * size / (light.r * 2), -y * size / (light.r * 2));
          paintFloorMask(m, { x, y, size: light.r * 2 }); g.save(); g.setTransform(1, 0, 0, 1, 0, 0);
          g.globalCompositeOperation = 'destination-in'; g.drawImage(mask, 0, 0); g.restore(); release(mask);
        }
      }
      const result = { canvas, ctx: g, x, y, size: light.r * 2, pixels: size * size };
      stamps.set(key, result); stampPixels += result.pixels;
      return result;
    }

    // A broad reflection on the panel, plus a pool on the physical deck.
    // The deck stamp is already masked for range and line of sight.
    function reflect(g, light, wall) {
      const b = light.beam, gap = Math.max(1, b.deckY - b.y);
      const x = wall ? b.x : light.x, y = wall ? b.y + gap * .34 : light.y;
      const r = wall ? Math.min(gap * .63, 20) : light.r * .84;
      const gradient = g.createRadialGradient(x, wall ? Math.min(b.y + 2, y) : y, 0, x, y, r);
      // The surface receives both the lamp and the neutral return from
      // the reflector. Avoid inking blue shadows on warm metal (or vice versa).
      const rgb = 'rgba(' + light.c.map(v => Math.round(92 + v * (163/255))).join(',') + ',';
      gradient.addColorStop(0, rgb + '1)');
      gradient.addColorStop(.32, rgb + '.87)');
      gradient.addColorStop(.68, rgb + '.33)');
      gradient.addColorStop(1, rgb + '0)');
      g.fillStyle = gradient;
      const top = wall ? Math.max(b.y - 6, y - r) : y - r;
      g.fillRect(x - r, top, 2 * r, y + r - top);
    }

    function paintBeam(g, light) {
      if (nightShaft(light)) {
        g.save(); g.globalAlpha *= .76 * light.beam.strength / .12;
        reflect(g, light, false); g.restore();
        return;
      }
      const b = light.beam, ex = b.x + b.dx * b.length, ey = b.y + b.dy * b.length;
      const gradient = g.createLinearGradient(b.x, b.y, ex, ey);
      const rgb = 'rgba(' + light.c.join(',') + ',';
      gradient.addColorStop(0, rgb + b.strength * 1.2 + ')');
      gradient.addColorStop(.35, rgb + b.strength * .64 + ')');
      gradient.addColorStop(1, rgb + '0)'); g.fillStyle = gradient;
      for (const band of [1, .82, .44]) {
        const near = 3 * band, far = b.width * 0.5 * band;
        g.beginPath(); g.moveTo(b.x - b.dy * near, b.y + b.dx * near);
        g.lineTo(ex - b.dy * far, ey + b.dx * far); g.lineTo(ex + b.dy * far, ey - b.dx * far);
        g.lineTo(b.x + b.dy * near, b.y - b.dx * near); g.closePath(); g.fill();
      }
    }

    function paint(g, lights, amount, mode, beamOnly = false, bounce = 0) {
      g.globalCompositeOperation = mode;
      for (const l of lights) {
        const s = stamp(l, beamOnly); if (!s) continue;
        // Only the static ceiling pools carry reflected light. Keep direct
        // intensity (sprite tint, shadows, active emitters) independent.
        let a = l.a;
        if (bounce && !l.beam && geo.zoneGrid) {
          const i = Math.floor(l.y / geo.TILE) * geo.COLS + Math.floor(l.x / geo.TILE);
          if (geo.zoneGrid[i] != null && !geo.isCorridor?.(geo.zoneGrid[i])) a *= 1 + bounce / .70;
        }
        g.globalAlpha = clamp(a * amount, 0, 1); g.drawImage(s.canvas, s.x, s.y, s.size, s.size);
      }
      g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    }

    const keyOn = () => finite(config.key, 0) > 0 || finite(config.shadeCool, 0) > 0;
    // The key is tighter than the cut that made room for it: a highlight film at the
    // cut's full radius overlaps its neighbours into a haze that lifts the whole room.
    // Screens and beacons are small emitters: they keep (or exceed) their own reach.
    function paintKey(g, lights, amount, reach) {
      reach = clamp(finite(reach, 0.62), 0.2, 2);
      g.globalCompositeOperation = 'lighter';
      for (const l of lights) {
        const a = clamp(l.a * amount, 0, 1); if (!(a > 0)) continue;
        const s = stamp(Object.assign({}, l, { r: Math.max(1, l.r * reach), beam: null })); if (!s) continue;
        g.globalAlpha = a; g.drawImage(s.canvas, s.x, s.y, s.size, s.size);
      }
      g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    }
    // Neutral grey over the station silhouette only (space stays untouched): a
    // faint blue-over-red split, so unlit deck reads cool and the lamp pools warm.
    function rebuildKey(lights) {
      if (!keyOn()) { release(baseKey); release(frameLift); baseKey = null; frameLift = null; return; }
      const w = baseDark.width, h = baseDark.height;
      if (!baseKey) baseKey = makeCanvas(w, h);
      if (!frameLift) frameLift = makeCanvas(w, h);
      if (!baseKey || !frameLift) return;
      const k = reset(baseKey), cool = clamp(finite(config.shadeCool, 0), 0, 0.3);
      if (hasSurface()) {
        if (surfaceMask) k.drawImage(surfaceMask, 0, 0, width, height);
        else for (const c of surfaceChunks) if (c.baseCv) drawChunk(k, c, c.baseCv);
        k.globalCompositeOperation = 'source-in';
      }
      k.fillStyle = 'rgb(' + Math.round(128 * (1 - cool)) + ',' + Math.round(128 * (1 - cool * 0.35)) + ',' + Math.round(128 * (1 + cool * 0.45)) + ')';
      if (hasSurface()) k.fillRect(0, 0, width, height);
      else { k.save(); clipDeckFootprint(k); clipFloor(k); k.fillRect(0, 0, width, height); k.restore(); }
      k.globalCompositeOperation = 'source-over';
      paintKey(k, lights, 0.5 * clamp(finite(config.key, 0), 0, 2), config.keyReach);
    }

    // Light catches the recessed metal at actual open corridor mouths.
    // Only framed floor transitions emit light. Open decks remain continuous.
    // Confine the spill to those two tiles. Keep the trim translucent so
    // crossing crew and belts remain visible through the screen composite.
    function sillLight(g) {
      if (!geo.doorDefs || !geo.zoneGrid || !geo.isCorridor) return;
      const T = geo.TILE, zone = (x, y) => geo.zoneGrid[y * geo.COLS + x];
      for (const [x, y, u, v] of geo.sillDefs || geo.doorDefs) {
        const a=zone(x,y), b=zone(u,v);
        if (geo.isCorridor(a) === geo.isCorridor(b)) continue;
        const warm=typeof RoomFinish!=='undefined'&&RoomFinish.residential(geo,geo.isCorridor(a)?b:a);
        const alongX = x !== u, cx = (x + u + 1) * T / 2, cy = (y + v + 1) * T / 2;
        const fill = (offset, depth, ink) => {
          g.fillStyle = ink;
          if (alongX) g.fillRect(cx + offset, cy - T / 2, depth, T);
          else g.fillRect(cx - T / 2, cy + offset, T, depth);
        };
        const spill = alongX ? g.createLinearGradient(cx - T, cy, cx + T, cy)
          : g.createLinearGradient(cx, cy - T, cx, cy + T);
        if (warm) {
          // Soft reflected light instead of powered threshold strips.
          spill.addColorStop(0, 'rgba(255,182,105,0)');
          spill.addColorStop(.5, 'rgba(255,196,129,.17)');
          spill.addColorStop(1, 'rgba(255,182,105,0)');
          fill(-T, 2 * T, spill);
          continue;
        }
        spill.addColorStop(0, 'rgba(45,188,255,0)');
        spill.addColorStop(.5, 'rgba(66,197,255,.42)');
        spill.addColorStop(1, 'rgba(45,188,255,0)');
        fill(-T, 2 * T, spill);
        fill(-3, 1, 'rgba(110,215,234,.68)'); fill(2, 1, 'rgba(110,215,234,.68)');
      }
    }

    // The floor visibility polygon stops at the foot of a raised wall.
    // Return light up the face to its actual lens, clipped to the baked
    // interior. This only runs when the static map is rebuilt.
    function paintArchitecture(glow, lights) {
      if (!interiorPath && !hasInteriorMask()) return;
      // In REFIT the interior arrives as chunks. Both frame maps are free
      // scratch until render() refreshes the dynamic pass below.
      const g = interiorPath ? glow : reset(frameGlow);
      g.save();
      if (interiorPath) g.clip(interiorPath);
      g.globalCompositeOperation = 'screen';
      if (!config.night || !interiorPath) sillLight(g);
      for (const l of lights) {
        const b = l.beam;
        if (!b || b.dy !== 1 || !(b.strength > 0)) continue;
        const rgb = 'rgba(' + l.c.join(',') + ',';
        if (config.night) {
          g.globalAlpha = Math.min(1, l.a * config.shafts * 1.08 * b.strength / .12);
          reflect(g, l, true);
          continue;
        }
        const halo = g.createRadialGradient(b.x, b.y, 0, b.x, b.y, 18);
        halo.addColorStop(0, rgb + '.96)');
        halo.addColorStop(.16, rgb + '.54)');
        halo.addColorStop(.42, rgb + '.16)');
        halo.addColorStop(1, rgb + '0)');
        g.globalAlpha = Math.min(1, l.a * config.shafts);
        // The mounting point is six pixels below the crown. Stop at the
        // crown even if a second room is visible just above this one.
        g.fillStyle = halo; g.fillRect(b.x - 18, b.y - 6, 36, 24);
        const wash = g.createLinearGradient(0, b.y, 0, b.y + 32);
        wash.addColorStop(0, rgb + '.66)');
        wash.addColorStop(.5, rgb + '.24)');
        wash.addColorStop(1, rgb + '0)');
        g.fillStyle = wash; g.beginPath();
        g.moveTo(b.x - 3, b.y); g.lineTo(b.x + 3, b.y);
        g.lineTo(b.x + 12, b.y + 32); g.lineTo(b.x - 12, b.y + 32);
        g.closePath(); g.fill();
        g.fillStyle = l.c[2] > l.c[0] ? '#e4fdff' : '#fffcdd';
        g.fillRect(b.x - 3, b.y - .5, 6, 1);
      }
      g.restore();
      if (!interiorPath) {
        paintFloorMask(reset(frameDark));
        g.globalCompositeOperation = 'destination-in'; g.drawImage(frameDark, 0, 0, width, height);
        glow.save(); glow.globalCompositeOperation = 'screen';
        glow.drawImage(frameGlow, 0, 0, width, height); glow.restore();
      }
    }

    function rebuildStatic(lights) {
      const d = reset(baseDark), glow = reset(baseGlow), wall = clamp(finite(config.wallAmbient, 0.28), 0, 0.8);
      // Existing LOW/MEDIUM/HIGH room settings are .82/.72/.62. Their ordering
      // survives, with a new readable floor: .70/.64/.58 rather than crushed black.
      const ambient = clamp(0.208 + finite(config.ambient, 0.82) * 0.6 - clamp(finite(config.ambientLift, 0), 0, .2), 0, 0.9);
      const shade = config.wallBounce ? 'rgba(7,19,44,' : 'rgba(5,9,22,';
      // The silhouette owns the exterior shade. Empty space remains transparent.
      if (hasSurface() && wall > 0) {
        if (surfaceMask) d.drawImage(surfaceMask, 0, 0, width, height);
        else for (const c of surfaceChunks) if (c.baseCv) drawChunk(d, c, c.baseCv);
        d.globalCompositeOperation = 'source-in';
        d.fillStyle = 'rgba(4,8,18,' + wall + ')'; d.fillRect(0, 0, width, height); d.globalCompositeOperation = 'source-over';
      }
      const inside = hasSurface() ? clamp((ambient - wall) / (1 - wall), 0, 1) : ambient;
      // Indirect ceiling light only lifts the room shadows. A single union
      // keeps intersecting rectangles even. At bright settings it fades out.
      // Apply before fixture cuts so their highlights keep their headroom.
      const under = hasSurface() ? wall : 0;
      const bounce = clamp(finite(config.roomBounce, 0), 0, 1) * Math.max(0, ambient - Math.max(under, .2));
      function liftRooms(g, opacity) {
        if (!bounce) return;
        g.save(); deckPath(g, true);
        g.globalCompositeOperation = 'destination-out';
        g.fillStyle = 'rgba(0,0,0,' + (bounce / opacity) + ')';
        g.fill(); g.restore();
      }
      // The exact interior receiver also contains projected, raised wall faces.
      // Floor visibility stops at the physical wall plane, so no light can carve
      // the heavy deck ambient out of those faces. Keep that ambient on the deck:
      // otherwise it forms a black stripe across walls AND foreground prop tops.
      if (!interiorPath && hasInteriorMask()) {
        // Reuse an existing frame surface during the static build. No extra
        // station-sized canvas is needed for REFIT's chunked silhouette union.
        const floor = reset(frameDark); floor.save(); clipDeckFootprint(floor);
        paintFloorMask(floor); floor.restore(); floor.globalCompositeOperation = 'source-in';
        floor.fillStyle = shade + inside + ')'; floor.fillRect(0, 0, width, height);
        liftRooms(floor, ambient - under); // isolated deck, wall composited below
        d.drawImage(frameDark, 0, 0, width, height);
      } else {
        d.save(); clipDeckFootprint(d); clipFloor(d); d.fillStyle = shade + inside + ')';
        d.fillRect(0, 0, width, height);
        liftRooms(d, ambient); // deck already composited onto the silhouette
        d.restore();
      }
      // cut > 1 opens a pool further; fill lamps arrive at ~.42 and left a third of
      // the ambient film standing directly under the fixture.
      paint(d, lights, clamp(finite(config.cut, 1), 0, 3), 'destination-out', false, bounce);
      paint(glow, lights, finite(config.fixtureTint, 0.17), 'screen', false, bounce);
      if (config.shafts > 0) paint(glow, lights, clamp(config.shafts, 0, 2), 'screen', true);
      if (config.wallBounce && config.shafts > 0) paintArchitecture(glow, lights);
      rebuildKey(lights);
      metrics.staticBuilds++;
    }

    // Bake order is rooms, corridors, then wall lamps. Truncating that
    // list can leave whole wings dark. Only thin oversized fixed rigs.
    function budgetFixtures(lights, limit) {
      const groups = new Map(), walls = [], T = geo.TILE;
      for (const l of lights) {
        if (l.beam) { walls.push(l); continue; }
        const id = geo.zoneGrid[Math.floor(l.y / T) * geo.COLS + Math.floor(l.x / T)];
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id).push(l);
      }
      const keep = new Set();
      function spread(group, n) {
        for (let i = 0; i < n; i++) keep.add(group[Math.floor((i + .5) * group.length / n)]);
      }
      // Keep physical lamps (bake caps them at 96). Reserve a fill per
      // zone where possible, then divide spare slots by remaining demand.
      spread(walls, Math.min(walls.length, Math.max(limit >> 1, limit - groups.size)));
      const slots = limit - keep.size, min = slots >= groups.size ? 1 : 0;
      const extra = slots - min * groups.size, demand = lights.length - walls.length - min * groups.size;
      let seen = 0, used = 0;
      for (const pool of groups.values()) {
        seen += pool.length - min;
        const target = demand ? Math.round(seen * extra / demand) : 0;
        spread(pool, min + target - used);
        used = target;
      }
      return lights.filter(l => keep.has(l));
    }

    // The projection renderer creates a private array of fixtures at geometry
    // change. Share the normalized static lamps for the lifetime of that array.
    // Mutable callers, including dynamic prop lights, always normalize afresh.
    let stableFixtures, stableQuality, stableGain, stableGeometry, stableConfig;
    function prepareFixtures(frame, sourceFixtures) {
      const q = QUALITY[quality];
      const fg = finite(frame.fixtureGain, 1);
      const reuse = frame.fixedRig && stableFixtures === sourceFixtures && stableGain === fg &&
        stableQuality === quality && stableGeometry === metrics.geometryRevision &&
        stableConfig === metrics.configRevision && fixtureLights.length > 0;
      if (!reuse) {
        const valid = sourceFixtures.map(s => normalizeLight(s, true, fg, geo.TILE)).filter(Boolean);
        fixtureLights = valid.length <= q.maxSources ? valid : frame.fixedRig && geo.zoneGrid
          ? budgetFixtures(valid, q.maxSources) : valid.slice(0, q.maxSources);
        for (const light of fixtureLights) { light.origins = originsOf(light, q.areaSamples); light.segsNear = segsNear(light); }
        stableFixtures = frame.fixedRig ? sourceFixtures : null;
        stableGain = fg; stableQuality = quality;
        stableGeometry = metrics.geometryRevision; stableConfig = metrics.configRevision;
      }
    }
    function updateMaps(fixtures) {
      if (staticConfigStale() || lightsStale(fixtureMap, fixtures, MAP_ALPHA_BAND)) {
        rebuildStatic(fixtures); recordLights(fixtureMap, fixtures);
        for (let i = 0; i < STATIC_CONFIG.length; i++) staticConfig[i] = config[STATIC_CONFIG[i]];
        propMap.n = -1;   // the frame maps start from the static ones
      }
    }

    // Small downlight at the baked emitter. The hood stays dark while the
    // recessed filament and the reflector lip catch the lamp's own colour.
    function housing(cool) {
      const i = cool ? 1 : 0;
      if (housings[i]) return housings[i];
      const cv = makeCanvas(56, 28);
      if (!cv) return null;
      const g = cv.getContext('2d');
      g.translate(28, 12);
      const strip = (x, y, w, h, color) => {
        g.fillStyle = color; g.fillRect(x, y, w, h);
      };
      strip(-10, -2, 20, 8, 'rgba(0,4,9,.64)');
      strip(-11, -4, 22, 7, '#060c11');
      strip(-9, -6, 18, 3, '#101820');
      strip(-8, -6, 16, 1, '#516373');
      strip(-10, -4, 20, 2, '#32404a');
      strip(-6, -4, 12, 1, '#616a6e');
      strip(-9, -2, 18, 2, '#0c1418');
      for (const x of [-10, 8]) {
        strip(x, -3, 2, 6, '#23313a'); strip(x, -2, 2, 1, '#879596');
        strip(x, 2, 2, 2, '#080d10');
      }
      strip(-8, 0, 16, 4, cool ? '#316484' : '#945529');
      strip(-7, 0, 14, 3, cool ? '#9fe7fb' : '#f8bd78');
      strip(-6, 0, 12, 2, cool ? '#edffff' : '#fdefd0');
      strip(-6, 3, 12, 1, cool ? '#477385' : '#885735');
      const glow = g.createRadialGradient(0, 0, 0, 0, 0, 28);
      const rgb = cool ? 'rgba(130,224,255,' : 'rgba(248,185,98,';
      glow.addColorStop(0, rgb + '.84)'); glow.addColorStop(.26, rgb + '.48)');
      glow.addColorStop(.62, rgb + '.12)'); glow.addColorStop(1, rgb + '0)');
      g.translate(0, 2); g.scale(1, .5); g.globalCompositeOperation = 'screen';
      strip(-28, -28, 56, 56, glow);
      housings[i] = cv;
      return cv;
    }

    // The plate, including its authored recesses, receives the light. Belts,
    // props and people drawn later keep their own sampled lighting and shadows.
    function drawSurface(ctx, frame) {
      if (!config.night || disposed || !geo || !ctx || !ensureResources()) return;
      // render() is called later with the prop lights for this same frame.
      // Only the stationary map belongs under the furniture.
      if (Number.isFinite(+frame.ambient)) config.ambient = +frame.ambient;
      prepareFixtures(frame, frame.fixtures || []);
      updateMaps(fixtureLights);
      ctx.save(); ctx.globalAlpha = 1; ctx.imageSmoothingEnabled = true;
      ctx.globalCompositeOperation = 'overlay';
      ctx.drawImage(baseGlow, 0, 0, width, height);
      // The live plate supplies an exact path. Mask-only bakes already
      // carry the original hardware and receive the same clipped gain.
      if (interiorPath && config.wallBounce && config.shafts > 0) {
        ctx.clip(interiorPath); ctx.globalCompositeOperation = 'source-over';
        for (const l of fixtureLights) {
          const b = l.beam;
          if (!nightShaft(l) || !b.strength) continue;
          const fixture = housing(l.c[2] > l.c[0]);
          if (fixture) ctx.drawImage(fixture, b.x - 14, b.y - 6, 28, 14);
        }
      }
      ctx.restore();
    }
    function prepare(frame) {
      if (disposed || !geo) return false;
      frame = frame || {}; const q = QUALITY[quality];
      if (Number.isFinite(+frame.ambient)) config.ambient = +frame.ambient;
      const sourceFixtures = frame.fixtures || [], sourceProps = frame.lights || [];
      prepareFixtures(frame, sourceFixtures);
      preparedLights = sourceProps.map(s => normalizeLight(s, false, finite(frame.emission, config.emission))).filter(Boolean).slice(0, q.maxSources);
      currentLights = fixtureLights.concat(preparedLights); preparedFrame = frame;
      for (const light of preparedLights) { light.origins = originsOf(light, q.areaSamples); light.segsNear = segsNear(light); }
      // Sample energy must respond to even sub-byte changes. Raster map keys may
      // quantize alpha for reuse; this key deliberately retains its exact value.
      if (sampleGeometry !== metrics.geometryRevision || sampleConfig !== metrics.configRevision || sampleQuality !== quality ||
        !sameValue(sampleAmbient, config.ambient) || lightsStale(fixtureSample, fixtureLights, 0) || lightsStale(propSample, preparedLights, 0)) {
        invalidateSamples();
        recordLights(fixtureSample, fixtureLights); recordLights(propSample, preparedLights);
        sampleGeometry = metrics.geometryRevision; sampleConfig = metrics.configRevision; sampleQuality = quality; sampleAmbient = config.ambient;
      }
      metrics.droppedSources = Math.max(0, sourceFixtures.length - fixtureLights.length) + Math.max(0, sourceProps.length - preparedLights.length);
      preparedConfigRevision = metrics.configRevision;
      metrics.preparations++; return true;
    }

    function render(ctx, frame) {
      if (disposed || !geo || !ctx) return false;
      // Retain the supplied frame through backing-store recovery, which correctly
      // invalidates all geometry-dependent caches and their normalized sources.
      const nextFrame = frame === undefined ? preparedFrame || {} : frame;
      const started = clock(); if (!ensureResources()) return false;
      // World prepares before drawing bodies so their lighting is current.
      // Reuse those exact normalized sources for the composite pass. Recovery
      // clears preparedFrame; explicit frames and config changes still refresh.
      if(frame !== undefined || !preparedFrame || preparedConfigRevision !== metrics.configRevision)prepare(nextFrame);
      const lights = preparedLights;
      updateMaps(fixtureLights);
      const lift = finite(config.propLift, 0.65), tint = finite(config.propTint, 1), keyProps = finite(config.keyProps, 1), keyPropReach = finite(config.keyPropReach, 1.2);
      if (dynamicConfig[0] !== lift || dynamicConfig[1] !== tint || dynamicConfig[2] !== keyProps || dynamicConfig[3] !== keyPropReach ||
        lightsStale(propMap, lights, MAP_ALPHA_BAND)) {
        const d = reset(frameDark), glow = reset(frameGlow);
        d.drawImage(baseDark, 0, 0, width, height);
        if (!config.night) glow.drawImage(baseGlow, 0, 0, width, height);
        else if (interiorPath && config.wallBounce && config.shafts > 0) {
          glow.save(); glow.clip(interiorPath); glow.globalCompositeOperation = 'screen';
          sillLight(glow); glow.restore();
        }
        paint(d, lights, lift, 'destination-out'); paint(glow, lights, clamp(tint, 0, 1), 'screen');
        if (baseKey && frameLift) {
          const k = reset(frameLift); k.drawImage(baseKey, 0, 0, width, height);
          paintKey(k, lights, 0.5 * clamp(finite(config.key, 0), 0, 2) * clamp(keyProps, 0, 4), config.keyPropReach);
        }
        recordLights(propMap, lights); dynamicConfig[0] = lift; dynamicConfig[1] = tint; dynamicConfig[2] = keyProps; dynamicConfig[3] = keyPropReach;
        metrics.dynamicBuilds++;
      }
      ctx.save();
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.imageSmoothingEnabled = ratio < 1;
      ctx.drawImage(frameDark, 0, 0, width, height);
      if (baseKey && frameLift) { ctx.globalCompositeOperation = 'overlay'; ctx.drawImage(frameLift, 0, 0, width, height); }
      ctx.globalCompositeOperation = 'screen';
      ctx.drawImage(frameGlow, 0, 0, width, height); ctx.restore();
      metrics.frames++; metrics.lastBuildMs = +(clock() - started).toFixed(3); return true;
    }

    /* (2026-10-10) a body's wall clip is a 24-ray cast against every wall, and a 49-body crew paid it for every body,
       on-screen or not, every frame (~15% of a floor draw). The polygon depends only on the foot, the reach and the
       walls, so a body standing still reuses it; off-canvas bodies skip the pass (everything here is clipped to it). */
    const GROUND_POLY_LIMIT = 512; let groundPolyFor = null; const groundPolys = new Map();
    function groundPolygon(x, y, r) {
      if (groundPolyFor !== segments) { groundPolyFor = segments; groundPolys.clear(); }
      const k = x + ',' + y + ',' + r; let p = groundPolys.get(k);
      if (!p) {
        p = visibilityPolygon({ x, y, r }, segments, 24); metrics.groundClipBuilds++;
        if (groundPolys.size >= GROUND_POLY_LIMIT) groundPolys.delete(groundPolys.keys().next().value);
        groundPolys.set(k, p);
      }
      return p;
    }
    function drawGrounding(ctx, bodies) {
      if (disposed || !ctx || !geo) return;
      const m = typeof ctx.getTransform === 'function' ? ctx.getTransform() : null, cv = ctx.canvas;
      const cull = m && cv && cv.width > 0 && !m.b && !m.c && m.a > 0 && m.d > 0;
      ctx.save(); clipFloor(ctx); ctx.globalCompositeOperation = 'multiply';
      for (const body of (bodies || [])) {
        const bx = finite(body.x, body.px), by = finite(body.y, body.py);
        if (cull && Number.isFinite(bx) && Number.isFinite(by)) {   // no shadow reaches past its body's height + width
          const reach = (clamp(finite(body.height, 18), 2, 90) + clamp(finite(body.width, 8), 2, 140) + 6) * Math.max(m.a, m.d);
          const sx = bx * m.a + m.e, sy = by * m.d + m.f;
          if (sx + reach < 0 || sy + reach < 0 || sx - reach > cv.width || sy - reach > cv.height) continue;
        }
        const s = shadowFor(body, currentLights, segments, sample(bx, by)); if (!s) continue;
        ctx.save();
        // The silhouette can spread around a foot, but never through a bulkhead. The clip is keyed on the body's MAXIMUM reach
        // (shadowFor caps length at height * 0.7), not this frame's length: a flickering screen nearby moves the length every
        // frame, and must not re-cast the 24 wall rays for a body standing still. Walls still bound the larger clip.
        const polygon = groundPolygon(s.x, s.y, clamp(finite(body.height, 18), 2, 90) * 0.7 + s.width);
        ctx.beginPath(); polygon.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath(); ctx.clip();
        const ex = s.x + s.dx * s.length, ey = s.y + s.dy * s.length;
        // Nested low-opacity silhouettes form a bounded penumbra without a blur
        // filter that would smear pixels or spill beyond the floor/wall masks.
        const gradient = ctx.createLinearGradient(s.x, s.y, ex + 0.01, ey + 0.01);
        gradient.addColorStop(0, 'rgba(4,7,16,' + s.alpha / 3 + ')'); gradient.addColorStop(1, 'rgba(4,7,16,0)');
        ctx.fillStyle = gradient;
        for (const band of [1, 0.55, 0]) {
          const near = s.width * 0.43 + s.penumbra * band * 0.2;
          const far = s.width * 0.34 + s.penumbra * band;
          ctx.beginPath(); ctx.moveTo(s.x - s.dy * near, s.y + s.dx * near);
          ctx.lineTo(ex - s.dy * far, ey + s.dx * far); ctx.lineTo(ex + s.dy * far, ey - s.dx * far);
          ctx.lineTo(s.x + s.dy * near, s.y - s.dx * near); ctx.closePath(); ctx.fill();
        }
        // Keep the standing body's contact inside the existing wall-clipped shadow.
        const half = s.width * (deckSuits ? 0.72 : 0.52);
        const boot = deckSuits && DeckSuits.litHull;
        const density = boot ? Math.min(.69,s.contactAlpha*5.25) : deckSuits ? Math.min(0.56, s.contactAlpha * 3.4) : s.contactAlpha;
        const contact = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, half);
        contact.addColorStop(0, 'rgba(3,6,12,' + density + ')'); contact.addColorStop(1, 'rgba(3,6,12,0)');
        ctx.fillStyle = contact; ctx.beginPath(); ctx.ellipse(s.x, s.y, half, Math.max(0.65, s.width * (boot ? .185 : deckSuits ? 0.21 : 0.14)), 0, 0, TAU); ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    }

    function drawAtmosphere(ctx, frame) {
      if (!ctx || disposed || !geo || !fixtureLights.length || !(config.atmosphere > 0)) return;
      frame = frame || {}; if (frame.reducedMotion) return;
      const dust = clamp(finite(frame.dust, 1), 0, 2); if (!(dust > 0)) return;
      const time = finite(frame.now, 0) * 0.00004, gain = clamp(config.atmosphere * dust, 0, 1);
      const T = finite(geometryOptions.tileSize, finite(geo.TILE, 12));
      const chamfers = !interiorPath && geo.chamfers && geo.chamfers.length ? geo.chamfers : null;
      ctx.save(); clipFloor(ctx); ctx.globalCompositeOperation = 'screen';
      for (let i = 0; i < Math.min(fixtureLights.length, 48); i++) {
        const l = fixtureLights[i], near = l.segsNear || segments;
        const rgb = 'rgba(' + l.c[0] + ',' + l.c[1] + ',' + l.c[2] + ',';
        for (let j = 0; j < 2; j++) {
          const seed = (i * 0.61803398875 + j * 0.382) % 1;
          const x = l.x + Math.sin(time + seed * TAU) * l.r * 0.45;
          const y = l.y + (((seed + time * 0.35) % 1) - 0.5) * l.r;
          if (!visibleAt(l, x, y, near)) continue;
          if (chamfers && chamfers.some(c => c[0] === Math.floor(x / T) && c[1] === Math.floor(y / T))) continue;
          const intensity = falloff(Math.hypot(x - l.x, y - l.y) / l.r);
          ctx.fillStyle = rgb + (gain * l.a * 0.55 * intensity) + ')';
          ctx.fillRect(Math.round(x), Math.round(y), 1, 1);
        }
      }
      ctx.restore();
    }

    function configure(next) {
      if (!next || disposed) return;
      config = Object.assign({}, config, next);
      metrics.configRevision++; invalidateSamples();
      if (QUALITY[next.quality] && next.quality !== quality) { quality = next.quality; if (geo) setGeometry(geo, geometryOptions); }
      else { fixtureMap.n = -1; propMap.n = -1; }
    }
    function dispose() {
      disposed = true; for (const c of [baseDark, baseGlow, frameDark, frameGlow, baseKey, frameLift]) release(c);
      baseKey = null; frameLift = null; baseDark = null; baseGlow = null; frameDark = null; frameGlow = null;
      stableFixtures = null; clearStamps(); currentLights = []; fixtureLights = []; geo = null; surfaceMask = null; interiorPath = null;
      preparedFrame = null; preparedLights = [];
      invalidateSamples();
      interiorMask = null; surfaceChunks = [];
    }
    return { setGeometry, prepare, drawSurface, render, drawGrounding, drawAtmosphere, configure, dispose, sample,
      stats: () => Object.assign({}, metrics, { quality, width, height, resolution: +ratio.toFixed(4),
        segments: segments.length, sources: currentLights.length, cachedStamps: stamps.size, areaSamples: QUALITY[quality].areaSamples,
        sampleCacheSize: samples.size, sampleCacheLimit: sampleLimit(),
        shafts: fixtureLights.filter(l => l.beam && l.beam.strength > 0 && config.shafts > 0).length,
        ambient: clamp(0.208 + finite(config.ambient, 0.82) * 0.6 - clamp(finite(config.ambientLift, 0), 0, .2), 0, 0.9),
        cacheBytes: 4 * (stampPixels + housings.reduce((n, cv) => n + cv.width * cv.height, 0)) + (baseDark ? baseDark.width * baseDark.height * (baseKey ? 24 : 16) : 0),
        key: !!baseKey, disposed }) };
  }
  return { create, buildSegments, visibilityPolygon, visibleAt, visibilityFraction, emitterOrigins,
    rayDistance, falloff, normalizeLight, lightAt, shadowFor, QUALITY };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = WorldLight;
