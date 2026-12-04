/* StarNet reference-authored industrial materials, September 2026.
 * Image-authored albedo; geometry, lighting, seats and live activity remain owned
 * by the station renderer. The industrial set is the default; ?textures=classic
 * retains the original renderer for comparison and recovery.
 * A failed or pending asset keeps the complete existing material set visible.
 */
'use strict';
const IndustrialTextures = (() => {
  let requested = true, crateReview = false, projectionReview = false;
  try {
    const query = new URLSearchParams(location.search);
    requested = query.get('textures') !== 'classic';
    crateReview = query.get('propReview') === 'crate';
    projectionReview = query.get('textures') !== 'classic' && query.get('propReview') !== 'skins' && query.get('propSet') !== 'approved';
  } catch (_) {}
  const originals = Object.create(null), failed = [];   // no prototype: a lazy read of 'constructor' is not a material
  /* THE IDLE RENDERER (wave 5: gh#69, gh#114, bug 9256a771, email E55), ON BY DEFAULT (opt out via ?idleRenderer=0 or
     localStorage 'starnet.idleRenderer' = '0'; read once, at load). */
  /* LAZY ART (the idle renderer's second half). Every material used to be decoded AND painted into its own full-size canvas
     at boot, whether this station's floor ever showed it or not: 77 textures, about 353 MiB of canvases (window-leaks ART).
     With lazyArt on, a texture is painted the first time something draws it, and only ART_LRU_MAX painted canvases are
     held, least recently used first out. In the station app shell (#screen-game), unplaced floor/wall/shell variants are
     also fetched on demand instead of decoding 78 full-resolution PNGs at boot. */
  let lazyArt = true;
  try {
    const q = new URLSearchParams(location.search).get('idleRenderer');
    lazyArt = q != null ? (q === '1' || q === 'on') : !(typeof localStorage !== 'undefined' && localStorage.getItem('starnet.idleRenderer') === '0');
  } catch (_) {}
  const isAppShell = typeof document !== 'undefined' && typeof document.getElementById === 'function' && !!document.getElementById('screen-game');
  const lazyFetch = lazyArt && isAppShell;
  const ART_LRU_MAX = 24;
  const artStats = { painted: 0, evicted: 0 };
  const pendingFetches = new Map();
  let knownNames = null, fetchNoticeTimer = 0;
  function artPathOf(name) {
    return 'assets/industrial/' + (name === 'remaster/shell' || shellNames.includes(name) ? name + '-v2' : name) + '.png';
  }
  function fetchOne(name, notify) {
    if (originals[name] || failed.includes(name)) return Promise.resolve();
    if (pendingFetches.has(name)) return pendingFetches.get(name);
    const p = new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        try {
          originals[name] = img;
          if (!lazyArt) images[name] = paintOriginal(name, img);
        } catch (_) { failed.push(name); }
        pendingFetches.delete(name);
        if (notify && originals[name]) scheduleArtNotify();
        resolve();
      };
      img.onerror = () => { failed.push(name); pendingFetches.delete(name); resolve(); };
      img.src = artPathOf(name);
    });
    pendingFetches.set(name, p);
    return p;
  }
  function scheduleArtNotify() {
    if (fetchNoticeTimer || typeof setTimeout !== 'function') return;
    fetchNoticeTimer = setTimeout(() => {
      fetchNoticeTimer = 0;
      if (pendingFetches.size) { scheduleArtNotify(); return; }
      try { if (typeof World !== 'undefined' && World.rebake) World.rebake(); } catch (_) {}
      try { if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') window.dispatchEvent(new CustomEvent('starnet:industrial-art-ready')); } catch (_) {}
    }, 30);
  }
  function lazyImages() {
    const held = new Map();   // name -> painted canvas, oldest use first
    const hold = (name, cv) => {
      held.delete(name); held.set(name, cv);
      while (held.size > ART_LRU_MAX) { const oldest = held.keys().next().value; held.delete(oldest); artStats.evicted++; }
      return cv;
    };
    return new Proxy({}, {
      get(_, name) {
        if (typeof name !== 'string') return undefined;
        if (held.has(name)) return hold(name, held.get(name));
        const img = originals[name];
        if (!img) {
          if (lazyFetch && knownNames && knownNames.has(name) && !failed.includes(name)) fetchOne(name, true);
          return undefined;
        }
        let cv = null;
        try { cv = paintOriginal(name, img); } catch (_) {
          // the same verdict a failed paint at load gave: the material is lost, and a lost base material turns the pack off
          delete originals[name]; failed.push(name);
          if (names.includes(name)) loaded = false;
          return undefined;
        }
        artStats.painted++;
        return hold(name, cv);
      },
      set(_, name, cv) { if (cv == null) held.delete(name); else hold(name, cv); return true; },
      has(_, name) { return held.has(name) || !!originals[name]; },
      deleteProperty(_, name) { held.delete(name); return true; },
      ownKeys() { return Array.from(held.keys()); },
      getOwnPropertyDescriptor(_, name) { return held.has(name) ? { value: held.get(name), writable: true, enumerable: true, configurable: true } : undefined; }
    });
  }
  const images = lazyArt ? lazyImages() : {};
  // Exposed to the existing CRT lab for a live, reproducible material review.
  // Values read back from the live CRT lab after the combined-room review.
  const lighting = { fixtureTint: projectionReview?.14:.04, propTint: projectionReview?.65:.48,
    propLift: projectionReview?.85:.65, ambientLift: projectionReview?.10:0,
    floorGain: projectionReview?1.04:1, wallGain: projectionReview?.86:1, contact: .28,
    // 2026-09-22 key light (WorldLight KEY buffer): pools open further (cut) and then
    // carry a warm gain ON the surface (key), tighter than the cut; screens and beacons
    // splash their own colour (keyProps); unlit deck leans cool (shadeCool).
    // RESTORED 2026-09-23 to the pre-key-light look (Andrew: the station before the key light
    // was "literally almost perfect", every brighter step "TOO BRIGHT"). key 0 + shadeCool 0
    // keep the KEY buffer off entirely and cut 1 is the original pool size, so this renders the
    // 29bb21d80 station. The KEY machinery stays in worldlight.js for opt-in use (crtlab).
    // Tried and rejected: cut 2.2/key 2, cut 1.6/key 1.7, cut 1.3/key .85 — all too bright.
    cut: 1, key: 0, keyReach: .5, keyProps: 1, keyPropReach: 1.5, shadeCool: 0 };
  const plates = new WeakMap();
  const plateScales = new WeakMap();   // dense plate -> the exact scale it was painted at (cropBase cuts on it)
  const platePyramids = new WeakMap();
  const detailTargets = new WeakMap(), wallStrips = new Map(), materials = new Map(), emitters = new Map();
  let loaded = false;
  const floorIds = 'spine alloy plate panel tile tread soft grate hex plank turf diamond resin ceramic cargo runner treadway meshway basalt parquet rubber slotted terrazzo octile checker'.split(' ');
  const wallIds = 'bulkhead courses service plating ribbed panelled pipework viewport wainscot hedge braced machinery insulation'.split(' ');
  const floorArtRevision = new Set(['basalt', 'rubber', 'soft']);
  const floorArtName = id => 'remaster/floors/' + id + (floorArtRevision.has(id) ? '-v2' : '');
  const wallArtRevision = new Set(['bulkhead', 'courses', 'panelled', 'pipework', 'ribbed', 'service']);
  const wallArtName = id => 'remaster/walls/' + id + (wallArtRevision.has(id) ? '-v3' : '');
  const names = ['floor', 'wall', 'shell', 'workstation', 'workstation-compact', 'chair-s', 'chair-e', 'chair-n',
    'tactical-table', 'console-bank', 'equipment-bay', 'deck-perimeter',
    ...floorIds.map(floorArtName), ...wallIds.map(wallArtName),
    'remaster/shell', 'remaster/crown', 'remaster/workstation-e', 'remaster/workstation-n', 'remaster/workstation-compact-n',
    'calibration/crate'];
  const shellMaterials = ['monocoque', 'timber', 'clapboard', 'shingle', 'brick', 'stone', 'stucco', 'curtain', 'hedge', 'thermal', 'heatsink', 'truss', 'louver', 'ceramic'];
  const floorMaterials = ['flightdeck', 'lunar', 'maggrid', 'habitat'];
  const wallMaterials = ['pressure', 'radiator', 'utility', 'acoustic'];
  const shellNames = shellMaterials.map(id => 'shell-' + id);
  const surfaceNames = [...floorMaterials.map(id => 'floor-' + id), ...wallMaterials.map(id => 'wall-' + id)];
  const shellTints = new Map();
  // The references are already lit pictures. These measured albedo gains keep
  // the existing light simulation from applying a second exposure to the art.
  const gain = { floor: 1.25, wall: 1.65, shell: 2.05, workstation: 1.5, 'workstation-compact': 1.5,
    'chair-s': 1.3, 'chair-e': 1.3, 'chair-n': 1.3,
    'tactical-table': 1.5, 'console-bank': 1.5, 'equipment-bay': 1.5, 'deck-perimeter': 1.0,
    'calibration/crate': 1.5, 'remaster/crown': 2.0 };
  function paintOriginal(name, img) {
    const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height;
    const ctx = cv.getContext('2d');
    const exposure = gain[name] || (name.includes('/floors/') ? 1.25 : name.includes('/walls/') ? 1.65 : name.endsWith('/shell') ? 2.05 : shellNames.includes(name)||surfaceNames.includes(name) ? 1 : 1.5);
    ctx.filter = 'brightness(' + exposure + ')'; ctx.drawImage(img, 0, 0);
    return cv;
  }
  function restoreMaterials() {
    // Rebuilding geometry from zeroed albedo canvases only bakes another blank.
    // Image elements retain their asset source independently of canvas storage.
    if (lazyArt) { for (const name of Object.keys(images)) delete images[name]; }   // repainted from the originals as they are drawn
    else for (const [name, img] of Object.entries(originals)) images[name] = paintOriginal(name, img);
    materials.clear(); wallStrips.clear(); emitters.clear(); shellTints.clear();
    // REDUCED PROP ART and the workstation glass copies are derived from the pictures above: re-derived on their next draw
    reduced.clear(); workstationScreens.clear();
  }
  function _dbgLoseMaterials() {
    let count = 0;
    const screens = [...workstationScreens.values()].flatMap(s => s ? [s.off, ...s.frames.values()] : []);
    for (const c of new Set([...Object.values(images), ...materials.values(), ...wallStrips.values(), ...emitters.values(), ...shellTints.values(), ...reduced.values(), ...screens])) {
      if (!c || !c.getContext) continue;
      const g = c.getContext('2d');g.setTransform(1,0,0,1,0,0);g.clearRect(0,0,c.width,c.height);count++;
    }
    return count;
  }
  const allNames = [...names, ...shellNames, ...surfaceNames];
  knownNames = new Set(allNames);
  function bootMaterials() {
    if (!lazyFetch) return allNames;
    // In the station app shell, fetch core station art + styles referenced in the saved station; unused styles load on demand.
    const set = new Set([
      'floor', 'wall', 'shell', 'workstation', 'workstation-compact', 'chair-s', 'chair-e', 'chair-n',
      'remaster/shell', 'remaster/crown', 'remaster/workstation-e', 'remaster/workstation-n', 'remaster/workstation-compact-n',
      floorArtName('plate'), floorArtName('alloy'), floorArtName('panel'), floorArtName('spine'), floorArtName('resin'),
      wallArtName('bulkhead'), wallArtName('plating'), wallArtName('service'), wallArtName('viewport'), wallArtName('panelled')
    ]);
    try {
      const raw = typeof localStorage !== 'undefined' ? (localStorage.getItem('starnet.save') || '') : '';
      if (raw) {
        let m;
        const reF = /"(?:floorMat|floorStyle|floor)"\s*:\s*"([a-z0-9_-]+)"/gi;
        while ((m = reF.exec(raw))) {
          const id = m[1].toLowerCase();
          if (floorIds.includes(id)) set.add(floorArtName(id));
          else if (floorMaterials.includes(id)) set.add('floor-' + id);
        }
        const reW = /"(?:wallMat|wallStyle|wall)"\s*:\s*"([a-z0-9_-]+)"/gi;
        while ((m = reW.exec(raw))) {
          const id = m[1].toLowerCase();
          if (wallIds.includes(id)) set.add(wallArtName(id));
          else if (wallMaterials.includes(id)) set.add('wall-' + id);
        }
        const reS = /"(?:hullMat|shellStyle|shell)"\s*:\s*"([a-z0-9_-]+)"/gi;
        while ((m = reS.exec(raw))) {
          const id = m[1].toLowerCase();
          if (shellMaterials.includes(id)) set.add('shell-' + id);
        }
      }
    } catch (_) {}
    return Array.from(set);
  }
  function ensureStation(geo) {
    if (!lazyFetch || !geo) return Promise.resolve();
    const need = [];
    const add = n => { if (knownNames.has(n) && !originals[n] && !failed.includes(n) && !need.includes(n)) need.push(n); };
    const addMat = (m, kind) => {
      if (!m) return;
      const id = String(m).toLowerCase();
      if (kind === 'floor') { if (floorIds.includes(id)) add(floorArtName(id)); else if (floorMaterials.includes(id)) add('floor-' + id); }
      else if (kind === 'wall') { if (wallIds.includes(id)) add(wallArtName(id)); else if (wallMaterials.includes(id)) add('wall-' + id); }
      else if (kind === 'shell') { if (shellMaterials.includes(id)) add('shell-' + id); }
    };
    addMat(geo.shellStyle, 'shell');
    if (Array.isArray(geo.ROOM_IDS)) {
      for (const id of geo.ROOM_IDS) {
        if (typeof geo.matOf === 'function') addMat(geo.matOf(id), 'floor');
        if (typeof geo.wallMatOf === 'function') addMat(geo.wallMatOf(id), 'wall');
        if (typeof geo.hullMatOf === 'function') addMat(geo.hullMatOf(id), 'shell');
      }
    }
    const zs = Array.isArray(geo.zones) ? geo.zones : (geo.zones && typeof geo.zones === 'object' ? Object.values(geo.zones) : []);
    for (const z of zs) {
      if (!z) continue;
      addMat(z.floorMat || z.floorStyle, 'floor');
      addMat(z.wallMat || z.wallStyle, 'wall');
      addMat(z.hullMat || z.shellStyle, 'shell');
    }
    if (!need.length) return Promise.resolve();
    return Promise.all(need.map(n => fetchOne(n, true)));
  }
  const ready = requested && typeof Image !== 'undefined' ? Promise.all(bootMaterials().map(name => fetchOne(name, false))).then(() => {
    // Optional material failures fall back per material, without disabling the station pack.
    loaded = !failed.some(name => names.includes(name));
    document.documentElement.dataset.texturePack = loaded ? 'industrial' : 'fallback';
    document.documentElement.dataset.textureRevision = loaded ? 'bridge-remaster' : 'native';
    document.documentElement.dataset.propReview = loaded && crateReview ? 'crate' : 'none';
  }) : Promise.resolve();
  const enabled = () => requested && loaded;
  const isRemaster = enabled;
  const mod = (n, d) => ((n % d) + d) % d;

  // Paint stays a real material choice. Tint is applied once to the authored
  // albedo, before lighting; the dark engraved structure survives every hue.
  function material(name, base) {
    const gain = projectionReview ? Math.max(.65,Math.min(1.2,Number(name.includes('/floors/')?lighting.floorGain:name.includes('/walls/')?lighting.wallGain:1)||1)) : 1;
    const key = name + ':' + base + ':' + gain;
    if ((base || gain !== 1) && materials.has(key)) return materials.get(key);   // a tinted copy needs no base read (LAZY ART: no repaint)
    const im = images[name];
    if (!im || !base && gain===1) return im;
    const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height;
    const g = cv.getContext('2d');
    let paintGain=1;
    if (/^#[0-9a-f]{6}$/i.test(base)) {
      const rgb = parseInt(base.slice(1), 16), mean = ((rgb >> 16) + ((rgb >> 8) & 255) + (rgb & 255)) / 3;
      paintGain=Math.max(.8, Math.min(1.25, .8 + mean / 300));
    }
    g.filter='brightness('+(paintGain*gain)+')';
    g.drawImage(im, 0, 0); g.filter = 'none';
    if(base){g.globalCompositeOperation = 'color'; g.globalAlpha = .42;
    g.fillStyle = base; g.fillRect(0, 0, cv.width, cv.height);}
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    if (materials.size > 128) materials.clear();
    materials.set(key, cv); return cv;
  }

  // Tee the base painter into a denser art plate. The original canvas remains
  // the exact geometry/alpha/readback authority for lights, chunks and picking.
  // Only the final visible blit uses the denser plate; simulation units stay 12px.
  // `referenceSize.scale`, when given, IS the plate's scale (capped at 6): the station bake passes one scale for the
  // whole station so its chunks and the whole-station plate are cut from the same pixel grid (see cropBase).
  function detailContext(ctx, referenceSize = ctx.canvas) {
    if (!enabled()) return ctx;
    const source = ctx.canvas, scale = referenceSize.scale > 0 ? Math.min(6, referenceSize.scale)
      : Math.min(6, 4096 / Math.max(referenceSize.width, referenceSize.height));
    if (scale < 1.5) return ctx;
    const cv = document.createElement('canvas'); cv.width = Math.ceil(source.width * scale); cv.height = Math.ceil(source.height * scale);
    const g = cv.getContext('2d'), transform = ctx.getTransform();
    g.scale(scale, scale); g.transform(transform.a, transform.b, transform.c, transform.d, transform.e, transform.f);
    g.imageSmoothingEnabled = false;
    const paintObjects = new WeakMap(), bound = Object.create(null);
    let boxValid = false, cachedBox = null;
    const READONLY = { getImageData: 1, getTransform: 1, measureText: 1, isPointInPath: 1, isPointInStroke: 1, getContextAttributes: 1 };
    const TRANSFORM_KEY = { save: 1, restore: 1, translate: 1, scale: 1, rotate: 1, transform: 1 };
    plates.set(source, cv); plateScales.set(cv, scale);
    if (cv.addEventListener) cv.addEventListener('contextlost', () => plates.delete(source), { once: true });
    document.documentElement.dataset.textureResolution = String(scale);
    const proxy = new Proxy(ctx, {
      set(target, key, value) { target[key] = value; g[key] = paintObjects.get(value) || value; return true; },
      get(target, key) {
        if (typeof key === 'string' && bound[key]) return bound[key];
        const value = target[key]; if (typeof value !== 'function') return value;
        let fn;
        if (READONLY[key]) fn = value.bind(target);
        else if (key === 'fillRect') fn = (x, y, w, h) => {
          if (!boxValid) { cachedBox = canvasBox(target); boxValid = true; }
          if (cachedBox && !target.shadowBlur && misses(cachedBox, x, y, w, h)) return;
          platePyramids.delete(cv);
          target.fillRect(x, y, w, h);
          g.fillRect(x, y, w, h);
        };
        else if (key === 'drawImage') fn = (im, ...args) => {
          platePyramids.delete(cv);
          const result = target.drawImage(im, ...args), hi = plates.get(im);
          if (!hi) g.drawImage(im, ...args);
          else if (args.length === 2) g.drawImage(hi, ...args, im.width, im.height);
          else if (args.length === 4) g.drawImage(hi, ...args);
          else {
            const [sx, sy, sw, sh, ...dest] = args;
            g.drawImage(hi, sx * hi.width / im.width, sy * hi.height / im.height,
              sw * hi.width / im.width, sh * hi.height / im.height, ...dest);
          }
          return result;
        };
        else if (key === 'setTransform' || key === 'resetTransform') fn = (...args) => {
          boxValid = false;
          value.apply(target, args);
          const m = target.getTransform();
          g.setTransform(m.a * scale, m.b * scale, m.c * scale, m.d * scale, m.e * scale, m.f * scale);
        };
        else if (key === 'createLinearGradient' || key === 'createRadialGradient' || key === 'createPattern') fn = (...args) => {
          const a = target[key](...args), b = g[key](...args);
          if (a && b) {
            paintObjects.set(a, b);
            for (const method of ['addColorStop', 'setTransform']) if (typeof a[method] === 'function') {
              const original = a[method].bind(a);
              a[method] = (...params) => { b[method](...params); return original(...params); };
            }
          }
          return a;
        };
        else if (TRANSFORM_KEY[key]) fn = (...args) => { boxValid = false; const result = value.apply(target, args); g[key](...args); return result; };
        else fn = (...args) => { platePyramids.delete(cv); const result = value.apply(target, args); g[key](...args); return result; };
        if (typeof key === 'string') bound[key] = fn;
        return fn;
      }
    });
    detailTargets.set(proxy, { g, scale });
    return proxy;
  }
  // The world watchdog must inspect the plates actually displayed, not only
  // their native-resolution source. Return a snapshot; ownership stays here.
  function baseLayers(cv) {
    const hi = enabled() && plates.get(cv);
    return hi ? (platePyramids.get(hi) || [hi]).slice() : [];
  }
  function discardBaseLayer(cv, lost) {
    const hi = plates.get(cv);
    if (!hi) return;
    platePyramids.delete(hi);
    // A lost reduction can be rebuilt from the healthy high-resolution plate.
    // If that plate itself died, drawBase falls back to the intact native bake,
    // just as on contextlost. The next normal rebake restores authored detail.
    if (lost === hi) plates.delete(cv);
  }
  /* A CROP OF A BAKED PLATE (2026-10-13, Andrew: "a huge delay in build mode"). BUILD MODE cuts the live world's
     whole-station bake into its chunks instead of re-baking every one of them on the first edit. `dst` already holds
     src's pixels from (x, y); this gives it the matching dense plate, copied 1:1 from src's — never resampled — so the
     chunk draws exactly what the world drew there. Refused (false, nothing registered) unless the cut lands on whole
     plate pixels; the caller then bakes that chunk instead. True with nothing to do when src has no plate either. */
  function cropBase(src, dst, x, y) {
    const hi = enabled() && plates.get(src);
    if (!hi) return true;
    const scale = plateScales.get(hi), sx = x * scale, sy = y * scale;
    if (!(scale > 0) || !Number.isInteger(sx) || !Number.isInteger(sy)) return false;
    const cv = document.createElement('canvas'); cv.width = Math.ceil(dst.width * scale); cv.height = Math.ceil(dst.height * scale);
    const g = cv.getContext('2d'); g.imageSmoothingEnabled = false;
    g.drawImage(hi, sx, sy, cv.width, cv.height, 0, 0, cv.width, cv.height);
    plates.set(dst, cv); plateScales.set(cv, scale);
    if (cv.addEventListener) cv.addEventListener('contextlost', () => plates.delete(dst), { once: true });
    return true;
  }
  // ...and the way back: one plate for `dst` made of its pieces' plates, each copied 1:1 at (x, y) * scale. Refused (false,
  // nothing registered) unless every piece has a plate of one scale that lands on whole plate pixels; true with nothing to
  // do when no piece has a plate.
  function stitchBase(dst, pieces) {
    const plated = enabled() ? pieces.map(p => plates.get(p.cv)) : [];
    if (!plated.some(Boolean)) return true;
    if (!plated.every(Boolean)) return false;
    const scale = plateScales.get(plated[0]);
    if (!(scale > 0) || plated.some(hi => plateScales.get(hi) !== scale) || pieces.some(p => !Number.isInteger(p.x * scale) || !Number.isInteger(p.y * scale))) return false;
    const cv = document.createElement('canvas'); cv.width = Math.ceil(dst.width * scale); cv.height = Math.ceil(dst.height * scale);
    const g = cv.getContext('2d'); g.imageSmoothingEnabled = false;
    pieces.forEach((p, i) => g.drawImage(plated[i], p.x * scale, p.y * scale));
    plates.set(dst, cv); plateScales.set(cv, scale);
    if (cv.addEventListener) cv.addEventListener('contextlost', () => plates.delete(dst), { once: true });
    return true;
  }
  function drawBase(ctx, cv, x = 0, y = 0) {
    const hi = enabled() && plates.get(cv);
    if (!hi) return false;
    let source=hi;
    if(projectionReview && ctx.getTransform){
      // Pre-filter the authored plate in bounded half-size steps. A direct
      // six-to-one sample makes rivets and cable ribs alias at overview zoom.
      // Each level keeps the same world rectangle and premultiplied alpha.
      const m=ctx.getTransform(), density=Math.max(Math.hypot(m.a,m.b),Math.hypot(m.c,m.d));
      // At distant zoom the architecture needs broad planes, not every rivet.
      // Prefilter only the baked environment; props, crew and lights retain detail.
      const distanceDetail=.60+.40*Math.max(0,Math.min(1,(density-1.4)/1.1));
      const target=Math.max(.25,density*distanceDetail), baseDensity=hi.width/cv.width;
      let chain=platePyramids.get(hi);
      if(!chain){chain=[hi];platePyramids.set(hi,chain);}
      let level=0;
      while(baseDensity/Math.pow(2,level+1)>=target && level<5){
        level++;
        if(!chain[level]){
          const previous=chain[level-1],small=document.createElement('canvas');
          small.width=Math.max(1,Math.ceil(previous.width/2));small.height=Math.max(1,Math.ceil(previous.height/2));
          const sg=small.getContext('2d');sg.imageSmoothingEnabled=true;sg.imageSmoothingQuality='high';
          sg.drawImage(previous,0,0,small.width,small.height);chain.push(small);
          if(small.addEventListener)small.addEventListener('contextlost',()=>platePyramids.delete(hi),{once:true});
        }
      }
      source=chain[level];
    }
    ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, x, y, cv.width, cv.height); ctx.restore(); return true;
  }

  function floor(ctx, X, Y, size, tx, ty, id = 'plate', base, opts) {
    if (!enabled()) return false;
    if (opts && opts.detail === 0) return false;
    const im = floorMaterials.includes(id) ? materialImage('floor-' + id, base, 1.25) : material(floorArtName(floorIds.includes(id) ? id : 'plate'), base);
    if (!im) return false;
    const period = 8;
    ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(im, mod(tx, period) * im.width / period, mod(ty, period) * im.height / period,
      im.width / period, im.height / period, X, Y, size, size);
    ctx.restore(); return true;
  }
  // Image-authored coping follows the native silhouette; phase is in world units.
  function crown(ctx, x, y, width, height, phase, vertical, base) {
    if (!enabled()) return false;
    const im=material('remaster/crown',base),length=vertical?height:width,depth=vertical?width:height;
    if(length<=0||depth<=0)return false;
    ctx.save();ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
    if(vertical)ctx.transform(0,1,1,0,x,y);else ctx.transform(1,0,0,1,x,y);
    for(let a=0;a<length;){const p=mod(phase+a,96),n=Math.min(length-a,96-p);
      ctx.drawImage(im,p/96*im.width,.13*im.height,n/96*im.width,.73*im.height,a,0,n,depth);a+=n;}
    ctx.restore();return true;
  }
  // Map the authored steel mullion down a splayed doorway reveal. Subpixel
  // slices retain the six-times wall bake resolution rather than pixel stairs.
  /* A DRAW THAT MISSES THE CANVAS IS NOT MADE (2026-10-14, the busy-station walk: a BUILD MODE chunk bake walked every
     doorway reveal and hull column within reach of its 384px square, and most of those slices land beside it). The rect,
     in the context's own units, that its canvas covers — its dense plate covers the same rect — one pixel wider all round;
     null under any transform but an axis-aligned positive one, which never skips. A slice wholly outside it paints
     nothing there, so it is not drawn (the painter's save/restore keeps its state unchanged either way). */
  function canvasBox(ctx) {
    const m = ctx.getTransform ? ctx.getTransform() : null, cv = ctx.canvas;
    if (!m || !cv || m.b !== 0 || m.c !== 0 || !(m.a > 0) || !(m.d > 0)) return null;
    return { x0: (-1 - m.e) / m.a, x1: (cv.width + 1 - m.e) / m.a, y0: (-1 - m.f) / m.d, y1: (cv.height + 1 - m.f) / m.d };
  }
  const misses = (box, x, y, w, h) => !!box && (x + w < box.x0 || x > box.x1 || y + h < box.y0 || y > box.y1);
  function doorReturn(ctx,edge,top,foot,reach,side,base,capH=0) {
    if(!enabled())return false;
    const im=material('remaster/walls/viewport',base),height=foot-top+1;
    if(height<=0)return false;
    ctx.save();ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
    const box=canvasBox(ctx);
    for(let i=0;i<height*6;i++) {
      const y=top+i/6,h=Math.min(1/6,foot+1-y);
      const t=Math.min(1,(y+h/2-top)/(foot-top));
      const w=1+reach*(1-t),x=side?edge-w:edge;
      if(misses(box,x,y,w,h))continue;
      ctx.drawImage(im,(side?.87:.03)*im.width,(.17+.58*(y-top)/height)*im.height,
        .10*im.width,.58*h/height*im.height,x,y,w,h);
      ctx.fillStyle=side?'rgba(0,0,0,0.13)':'rgba(0,0,0,0.27)';ctx.fillRect(x,y,w,h);
    }
    const cap=material('remaster/crown',base);
    for(let i=0;i<capH*6;i++) {
      const k=i/6,w=1+reach*(k+1/12)/capH,x=side?edge-w:edge;
      if(misses(box,x,top-capH+k,w,1/6))continue;
      ctx.drawImage(cap,.22*cap.width,(.13+.73*k/capH)*cap.height,
        .18*cap.width,.73/capH/6*cap.height,x,top-capH+k,w,1/6);
    }
    ctx.restore();return true;
  }
  // Four image slices surround the existing transparent sky opening. Never paint glass opaque.
  function viewportFrame(ctx,x,y,w,h,base) {
    if(!enabled())return false;
    const im=material('remaster/walls/viewport',base),sw=im.width,sh=im.height;
    ctx.save();ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
    ctx.drawImage(im,0,0,sw,.17*sh,x,y,w,3);
    ctx.drawImage(im,0,.75*sh,sw,.25*sh,x,y+h-6,w,6);
    ctx.drawImage(im,0,.17*sh,.15*sw,.58*sh,x,y+3,1,h-9);
    ctx.drawImage(im,.85*sw,.17*sh,.15*sw,.58*sh,x+w-.45,y+3,.45,h-9);
    ctx.restore();return true;
  }
  function wall(ctx, X, Y, width, height, tx, id = 'bulkhead', base, opts) {
    if (!enabled()) return false;
    if (id === 'viewport') return false; // glass and its authored frame have a separate painter
    if (opts && opts.detail === 0) return false;
    const im = wallImage(id, base);
    if (!im) return false;
    // One structural bay spans four game tiles. This matches the side/corner
    // face-strip period, so the same material wraps without an extra seam.
    ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(im, mod(tx, 4) * im.width / 4, 0, im.width / 4, im.height, X, Y, width, height);
    ctx.restore(); return true;
  }
  function wallImage(id, base) {
    if (id === 'viewport') return null;
    return wallMaterials.includes(id) ? materialImage('wall-' + id, base, 1.65) : material(wallArtName(wallIds.includes(id) ? id : 'bulkhead'), base);
  }
  function wallStrip(height, id = 'bulkhead', base, opts) {
    if (!enabled()) return null;
    if (id === 'viewport') return null;
    if (opts && opts.detail === 0) return null;
    const key = [height, id, base || '', opts && opts.detail,projectionReview?lighting.wallGain:1].join(':');
    if (wallStrips.has(key)) return wallStrips.get(key);
    const im = wallImage(id, base);
    if (!im) return null;
    const render = scale => {
      const cv = document.createElement('canvas'); cv.width = 48 * scale; cv.height = height * scale;
      const g = cv.getContext('2d', { willReadFrequently: true }); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      g.drawImage(im, 0, 0, cv.width, cv.height);
      return { d: g.getImageData(0, 0, cv.width, cv.height).data, w: cv.width, h: cv.height };
    };
    const strip = { ...render(1), x0: 0, hi: { ...render(6), scale: 6 } };
    if (wallStrips.size >= 64) wallStrips.delete(wallStrips.keys().next().value);
    wallStrips.set(key, strip); return strip;
  }
  let _wpCv = null, _wpCtx = null;
  function wallPatch(ctx, x, y, w, h, strip, map) {
    const target = enabled() && detailTargets.get(ctx);
    if (!target || !strip || !strip.hi) return;
    const { g, scale } = target, hi = strip.hi, stepInv = Math.ceil(scale), step = 1 / stepInv;
    // Chunk baking visits the whole station. Reject a patch wholly outside its
    // target before sampling thousands of texels which the canvas would clip.
    // Only the axis-aligned positive transform is culled; other transforms keep
    // the original painter and its sampling phase.
    const mtx = g.getTransform();
    if (mtx.b === 0 && mtx.c === 0 && mtx.a > 0 && mtx.d > 0 &&
        ((x + w) * mtx.a + mtx.e < -1 || x * mtx.a + mtx.e > g.canvas.width + 1 ||
         (y + h) * mtx.d + mtx.f < -1 || y * mtx.d + mtx.f > g.canvas.height + 1)) return;
    const pw = Math.ceil(w * stepInv - 1e-8), ph = Math.ceil(h * stepInv - 1e-8);
    if (pw <= 0 || ph <= 0) return;
    g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
    if (!_wpCv) { _wpCv = document.createElement('canvas'); _wpCtx = _wpCv.getContext('2d', { willReadFrequently: true }); }
    if (_wpCtx && typeof _wpCtx.createImageData === 'function' && typeof _wpCtx.putImageData === 'function' && typeof g.drawImage === 'function') {
      if (_wpCv.width < pw) _wpCv.width = pw;
      if (_wpCv.height < ph) _wpCv.height = ph;
      const img = _wpCtx.createImageData(pw, ph), out = img.data, d = hi.d, hiW = hi.w, hiH = hi.h - 1, hiS = hi.scale, sw = strip.w;
      const half = step / 2 - .5;
      for (let py = 0; py < ph; py++) {
        const syWorld = y + py * step + half;
        let oi = py * pw * 4;
        for (let px = 0; px < pw; px++) {
          const m = map(x + px * step + half, syWorld);
          const sx = Math.floor(mod(m.a + .5, sw) * hiS);
          const sy = Math.max(0, Math.min(hiH, Math.floor(m.d * hiS)));
          const i = (sy * hiW + sx) * 4;
          out[oi] = d[i]; out[oi + 1] = d[i + 1]; out[oi + 2] = d[i + 2]; out[oi + 3] = 255;
          oi += 4;
        }
      }
      _wpCtx.putImageData(img, 0, 0);
      g.imageSmoothingEnabled = false;
      g.drawImage(_wpCv, 0, 0, pw, ph, x, y, pw * step, ph * step);
    } else {
      for (let yy = y; yy < y + h - 1e-8; yy += step) for (let xx = x; xx < x + w - 1e-8; xx += step) {
        const m = map(xx + step / 2 - .5, yy + step / 2 - .5);
        const sx = Math.floor(mod(m.a + .5, strip.w) * hi.scale);
        const sy = Math.max(0, Math.min(hi.h - 1, Math.floor(m.d * hi.scale)));
        const i = (sy * hi.w + sx) * 4, d = hi.d;
        g.fillStyle = 'rgb(' + d[i] + ',' + d[i+1] + ',' + d[i+2] + ')';
        g.fillRect(xx, yy, Math.min(step, x + w - xx), Math.min(step, y + h - yy));
      }
    }
    g.restore();
  }
  function shellImage(id, base) {
    if (id === 'station') return material('remaster/shell', base);
    return materialImage('shell-' + id, base, 2.05);
  }
  function materialImage(name, base, exposure) {
    const tinted = /^#[0-9a-f]{6}$/i.test(base || ''), key = name + ':' + base;
    if (tinted && shellTints.has(key)) return shellTints.get(key);   // the tinted copy first (LAZY ART: no repaint of an evicted base)
    const im = images[name];
    if (!im || !tinted) return im;
    // Preserve the saved paint hue. Normalize the authored relief to the palette's
    // exposure instead of multiplying an already-coloured brick or wood picture.
    const cv = document.createElement('canvas'); cv.width = 576; cv.height = Math.max(1, Math.round(576 * im.height / im.width));
    const g = cv.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0, cv.width, cv.height);
    const pixels = g.getImageData(0, 0, cv.width, cv.height), d = pixels.data;
    let total = 0;
    for (let i = 0; i < d.length; i += 4) total += .299 * d[i] + .587 * d[i + 1] + .114 * d[i + 2];
    const mean = Math.max(1, total / (d.length / 4));
    const n = parseInt(base.slice(1), 16), rgb = [n >> 16 & 255, n >> 8 & 255, n & 255];
    const factor = name.startsWith('shell-') ? exposure : Math.min(exposure, 180 / Math.max(1, .299 * rgb[0] + .587 * rgb[1] + .114 * rgb[2]));
    for (let i = 0; i < d.length; i += 4) {
      const relief = (.299 * d[i] + .587 * d[i + 1] + .114 * d[i + 2]) / mean;
      for (let c = 0; c < 3; c++) d[i + c] = Math.min(220, rgb[c] * factor * relief);
      d[i + 3] = 255; // Surface opacity belongs to the geometry mask, never authored image alpha.
    }
    g.putImageData(pixels, 0, 0);
    if (shellTints.size >= 24) shellTints.delete(shellTints.keys().next().value);
    shellTints.set(key, cv); return cv;
  }
  function shell(ctx, width, height, vx, vy, topOf, material = 'station', base = null) {
    if (!enabled()) return false;
    const im = shellImage(material, base), period = 96;
    if (!im) return false;
    ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    // a hull layer is cut to the part of the skirt that survives its mask, but the veins walk every column of the chunk
    const box = canvasBox(ctx);
    // Sample each column relative to its actual contour top. The geometry's
    // alpha mask and exposure pass still clip and shade the resulting cladding.
    for (let x = 0; x < width; x++) {
      if (misses(box, x, 0, 1, height)) continue;
      const top = topOf && topOf[x] >= 0 ? topOf[x] : -vy;
      for (let y = 0; y < height;) {
        const sy = mod(y - top, period), h = Math.min(period - sy, height - y);
        if (!misses(box, x, y, 1, h)) ctx.drawImage(im, mod(vx + x, period) * im.width / period, sy * im.height / period,
          im.width / period, h * im.height / period, x, y, 1, h);
        y += h;
      }
      const shade = ctx.createLinearGradient(0, top, 0, top + 40);
      shade.addColorStop(0, 'rgba(0,0,0,0.12)'); shade.addColorStop(1, 'rgba(0,0,0,0.72)');
      ctx.fillStyle = shade; ctx.fillRect(x, 0, 1, height);
    }
    ctx.restore(); return true;
  }
  function shellPlate(ctx, x, y, width, height, material = 'station', base = null) {
    if (!enabled()) return false;
    const im = shellImage(material, base);
    if (!im) return false;
    ctx.save(); ctx.imageSmoothingEnabled = true;
    for (let yy = y; yy < y + height; yy += 96) for (let xx = x; xx < x + width; xx += 96) {
      const w = Math.min(96, x + width - xx), h = Math.min(96, y + height - yy);
      ctx.drawImage(im, 0, 0, im.width * w / 96, im.height * h / 96, xx, yy, w, h);
    }
    ctx.restore(); return true;
  }
  /* REDUCED PROP ART (2026-11-27, Andrew: "every prop looks fine but the consoles / desk / agent computer the main default
     one seems to stragely have this problem": its rims and lamps twitch while the camera glides).
     The pictures below (workstations, chairs, command furniture, the crate, casing grain) were drawn from their full
     ~1000 px sources onto the stage on every frame: the default 2x1 agent desk spreads 768 px of art over 26 world px, a
     9:1 reduction per frame at the usual zoom. Since engine 158 (WebView2/Edge; on Andrew's PC from Nov 24) the stage draws on Skia Graphite,
     where a reduction that steep reads a different few source texels each time the camera moves a fraction of a pixel,
     so a bright rim or lamp blinks. Measured on one seeded station with the same code: the 2x1 desk's camera-motion
     flicker was 0.28 on Edge 157 and 1.63 on Edge 158, while the remastered props (PropRemaster reduces each view once,
     DENSITY 6) stayed at 0.2-0.4. So these pictures are reduced ONCE per picture and drawn size, to ART_DENSITY px per
     world px, and a frame draws that at 6/zoom instead of 9:1. The reduction is an exact area average computed on the
     CPU, not a chain of GPU half steps: Graphite ignores imageSmoothingQuality (high, medium and low drew identically on
     Edge 158), and its 2:1 steps brightened a test lamp grid by 11%, so only the CPU gives every backend the same
     picture. The desk art is already read once for its glass (workstationScreen), so its reduction costs no extra GPU
     read; another picture is read once per drawn size. The dimmed glass copy and each screen-sweep frame are built from
     pixels in memory: those pixels are lent to the copy's first reduction and then let go, never held beside the copy
     (held, one occupied desk's 16 sweep frames kept ~28 MB more than 0.15.4 on Edge 158). ART_DENSITY is world.js MAXZ,
     so the closest zoom still meets a texel per device pixel; a context denser than that, or a source already within
     1.5x, draws the source as before.
     Reductions are derived art: restoreMaterials drops them with the pictures they came from, a lost one drops itself,
     and _dbgLoseMaterials wipes them with every other derived canvas. */
  const ART_DENSITY = 6, REDUCED_MAX = 256;
  const reduced = new Map();   // key -> reduced canvas, least recently drawn first
  // knownPixels: pixels this module holds anyway (the desk art, kept as its glass scan's `original`), read for every size;
  // oncePixels: pixels a canvas was just filled from (the glass copy, a sweep frame), used by its first reduction, then dropped
  const artIds = new WeakMap(), knownPixels = new WeakMap(), oncePixels = new WeakMap(), unreadable = new WeakSet();
  let nextArtId = 1;
  // how much of output cell k ([start + k*step, start + (k+1)*step)) each source cell 0..limit-1 covers, normalised per cell
  function coverage(start, step, n, limit) {
    const cells = new Array(n);
    for (let k = 0; k < n; k++) {
      const a = start + k * step, b = a + step, idx = [], wt = [];
      let sum = 0;
      for (let i = Math.max(0, Math.floor(a)); i < Math.min(limit, Math.ceil(b)); i++) {
        const w = Math.min(b, i + 1) - Math.max(a, i);
        if (w > 0) { idx.push(i); wt.push(w); sum += w; }
      }
      for (let i = 0; i < wt.length; i++) wt[i] /= sum || 1;
      cells[k] = { idx, wt };
    }
    return cells;
  }
  // (sx,sy,sw,sh) of pixels px (ImageData-like) as a tw x th canvas: each output pixel the coverage-weighted mean of the
  // source pixels under it, averaged in premultiplied alpha so transparent edges keep their colour
  function reduce(px, sx, sy, sw, sh, tw, th) {
    const W = px.width, H = px.height, d = px.data, cols = coverage(sx, sw / tw, tw, W), rows = coverage(sy, sh / th, th, H);
    const r0 = Math.max(0, Math.floor(sy)), r1 = Math.min(H, Math.ceil(sy + sh)), band = new Float32Array(Math.max(0, r1 - r0) * tw * 4);
    for (let y = r0; y < r1; y++) {
      const row = y * W * 4, out = (y - r0) * tw * 4;
      for (let k = 0; k < tw; k++) {
        const { idx, wt } = cols[k];
        let r = 0, g = 0, b = 0, a = 0;
        for (let t = 0; t < idx.length; t++) { const i = row + idx[t] * 4, al = d[i + 3] * wt[t]; r += d[i] * al; g += d[i + 1] * al; b += d[i + 2] * al; a += al; }
        const o = out + k * 4; band[o] = r; band[o + 1] = g; band[o + 2] = b; band[o + 3] = a;
      }
    }
    const cv = document.createElement('canvas'); cv.width = tw; cv.height = th;
    const g = cv.getContext('2d');
    if (!g || !g.createImageData || !g.putImageData) return null;
    const image = g.createImageData(tw, th), o8 = image.data;
    for (let j = 0; j < th; j++) {
      const { idx, wt } = rows[j];
      for (let k = 0; k < tw; k++) {
        let r = 0, gg = 0, b = 0, a = 0;
        for (let t = 0; t < idx.length; t++) { const i = ((idx[t] - r0) * tw + k) * 4, w = wt[t]; r += band[i] * w; gg += band[i + 1] * w; b += band[i + 2] * w; a += band[i + 3] * w; }
        const o = (j * tw + k) * 4;
        if (a > 0) { o8[o] = r / a; o8[o + 1] = gg / a; o8[o + 2] = b / a; o8[o + 3] = a; }
      }
    }
    g.putImageData(image, 0, 0);
    return cv;
  }
  // the source pixels under (sx,sy,sw,sh): pixels this module already holds (the desk art it scanned for glass, the glass and
  // sweep copies it built), else one read of that rect of the source canvas; null when the source cannot be read
  function pixelsFor(im, sx, sy, sw, sh) {
    const known = knownPixels.get(im) || oncePixels.get(im);
    if (known) { oncePixels.delete(im); return { px: known, ox: 0, oy: 0 }; }
    if (unreadable.has(im) || !im.getContext) return null;
    const x0 = Math.max(0, Math.floor(sx)), y0 = Math.max(0, Math.floor(sy));
    const x1 = Math.min(im.width, Math.ceil(sx + sw)), y1 = Math.min(im.height, Math.ceil(sy + sh));
    try {
      const g = im.getContext('2d'), px = g && g.getImageData && x1 > x0 && y1 > y0 ? g.getImageData(x0, y0, x1 - x0, y1 - y0) : null;
      if (px) return { px, ox: x0, oy: y0 };
    } catch (_) {}
    return null;
  }
  // The picture to draw for (sx,sy,sw,sh) of `im` landing on a dw x dh world rect: a reduction, or null for the source itself.
  function artFor(ctx, im, sx, sy, sw, sh, dw, dh) {
    if (!im || !(sw > 0) || !(sh > 0) || !(dw > 0) || !(dh > 0) || unreadable.has(im)) return null;
    const m = ctx && ctx.getTransform ? ctx.getTransform() : null;
    if (m && Math.max(Math.hypot(m.a, m.b), Math.hypot(m.c, m.d)) > ART_DENSITY * 1.001) return null;
    const tw = Math.max(1, Math.round(dw * ART_DENSITY)), th = Math.max(1, Math.round(dh * ART_DENSITY));
    if (sw <= tw * 1.5 && sh <= th * 1.5) return null;
    let id = artIds.get(im);
    if (!id) { id = nextArtId++; artIds.set(im, id); }
    const key = id + ':' + sx + ',' + sy + ',' + sw + ',' + sh + ':' + tw + 'x' + th;
    let cv = reduced.get(key);
    if (cv) { reduced.delete(key); reduced.set(key, cv); return cv; }
    try {
      const src = typeof document !== 'undefined' ? pixelsFor(im, sx, sy, sw, sh) : null;
      cv = src ? reduce(src.px, sx - src.ox, sy - src.oy, sw, sh, tw, th) : null;
    } catch (_) { cv = null; }
    // a source that cannot be read or reduced draws itself, as before, and is never retried (a repaint is a new source)
    if (!cv) { unreadable.add(im); return null; }
    reduced.set(key, cv);
    while (reduced.size > REDUCED_MAX) reduced.delete(reduced.keys().next().value);
    if (cv.addEventListener) cv.addEventListener('contextlost', () => { if (reduced.get(key) === cv) reduced.delete(key); }, { once: true });
    return cv;
  }
  // A whole picture onto (x,y,w,h), through its reduction when it has one.
  function drawArt(ctx, im, x, y, w, h) {
    ctx.drawImage(artFor(ctx, im, 0, 0, im.width, im.height, w, h) || im, x, y, w, h);
  }
  // Fine authored grain sits inside native casing faces, beneath their hardware.
  // It never paints lights, text, upholstery or the prop's external silhouette.
  function propPanel(ctx, x, y, w, h, base) {
    if (!enabled() || w < 4 || h < 2) return false;
    const im = material('remaster/floors/plate', base);
    ctx.save(); ctx.globalAlpha *= .34; ctx.imageSmoothingEnabled = true;
    const sx = im.width * .035, sy = im.height * .035, sw = im.width * .18, sh = im.height * .18, small = artFor(ctx, im, sx, sy, sw, sh, w, h);
    if (small) ctx.drawImage(small, x, y, w, h);
    else ctx.drawImage(im, sx, sy, sw, sh, x, y, w, h);
    ctx.restore(); return true;
  }
  function workstationFit(x, y, w, h, facing) {
    const compact = Math.max(w, h) < 30, side = facing === 'e';
    const name = side ? 'remaster/workstation-e' : facing === 'n'
      ? 'remaster/workstation' + (compact ? '-compact' : '') + '-n'
      : compact ? 'workstation-compact' : 'workstation';
    const im = images[name];
    // The side cabinet occupies 75% of the source silhouette width. Its monitor
    // overhang is real height above the walkable footprint, not a wider base.
    // The broad rear crown also overhangs its cabinet; keep the same standing height.
    const cabinetFraction = side ? .75 : facing === 'n' && !compact ? .92 : 1;
    const scale = Math.min((w + 2) / (im.width * cabinetFraction), (h + 11.5) / im.height);
    const dw = im.width * scale, dh = im.height * scale;
    return { name, im, x: x + (w - dw) / 2, y: y + h - dh, w: dw, h: dh };
  }
  // A screen's authored cyan phosphor is the only mutable part of its raster.
  // Keep the bezel, brass controls, silhouette and camera projection untouched.
  // Three front/side sources are cached once; rear views have no visible glass.
  const workstationScreens = new Map();
  function workstationScreen(fit) {
    if (workstationScreens.has(fit.name)) return workstationScreens.get(fit.name);
    const im = fit.im, g = im.getContext('2d');
    if (!g || !g.getImageData) return null;
    const data = g.getImageData(0, 0, im.width, im.height);
    knownPixels.set(im, data);   // REDUCED PROP ART: the desk's reduction reads these, not the canvas again
    const off = document.createElement('canvas'); off.width = im.width; off.height = im.height;
    const og = off.getContext('2d');
    // Canvas-less consumers retain the image path; native/browser renderers own pixels.
    if (!og || !og.putImageData || !og.createImageData) return null;
    const original = data.data, dim = og.createImageData(im.width, im.height);
    dim.data.set(original);
    let x0 = im.width, y0 = im.height, x1 = -1, y1 = -1;
    for (let i = 0; i < original.length; i += 4) {
      const r = original[i], cyan = Math.min(original[i+1], original[i+2]) - r;
      if (original[i+3] < 200 || cyan < 8 || r > Math.min(original[i+1], original[i+2]) * .8) continue;
      // Dark smoked glass retains a faint etched diagram, never an emissive CRT.
      dim.data[i] = Math.min(12, r * .2 + 3);
      dim.data[i+1] = Math.min(20, original[i+1] * .055 + 7);
      dim.data[i+2] = Math.min(22, original[i+2] * .06 + 8);
      const pixel = i / 4, x = pixel % im.width, y = Math.floor(pixel / im.width);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    og.putImageData(dim, 0, 0); oncePixels.set(off, dim);
    const value = { off, x: x0, y: y0, w: x1-x0+1, h: y1-y0+1, frames: new Map(), original };
    workstationScreens.set(fit.name, value); return value;
  }
  function workstationSweep(screen, fit, phase) {
    if (screen.frames.has(phase)) return screen.frames.get(phase);
    const cv = document.createElement('canvas'); cv.width = screen.w; cv.height = screen.h;
    const g = cv.getContext('2d'), patch = g.createImageData(cv.width, cv.height), d = patch.data;
    for (let y = 0; y < screen.h; y++) for (let x = 0; x < screen.w; x++) {
      const source = ((screen.y+y)*fit.im.width+screen.x+x)*4, r = screen.original[source];
      const cyan = Math.min(screen.original[source+1], screen.original[source+2]) - r;
      if (screen.original[source+3] < 200 || cyan < 8 || r > Math.min(screen.original[source+1], screen.original[source+2]) * .8) continue;
      // The beam crosses only existing phosphor, so even the steep side view
      // stays in its exact screen plane. No invented work counters or code logs.
      const position = y / Math.max(1, screen.h-1);
      const distance = Math.abs(position - phase / 15);
      const beam = Math.max(0, 1 - distance / .2);
      const i = (y*screen.w+x)*4;
      d[i]=115; d[i+1]=235; d[i+2]=244; d[i+3]=Math.round(Math.min(1,cyan/100)*beam*125);
    }
    g.putImageData(patch,0,0); oncePixels.set(cv,patch); screen.frames.set(phase,cv); return cv;
  }
  /* STILL READOUT (world.js STILL VERDICT, 2026-10-21): when the last workstation drawn next changes on the clock, read by
     PropSprites (workstationNext): the occupied screen's sweep steps every 175 ms, so its next phase edge is due; a vacant,
     north-facing or frozen (still) one is its static plate (Infinity). Allocation-free. */
  let wsChangeAt = Infinity;
  function workstation(ctx, x, y, w, h, facing = 's', state) {
    wsChangeAt = Infinity;
    if (!enabled()) return false;
    const fit = workstationFit(x, y, w, h, facing);
    ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    const occupied = state ? (typeof state.occupied === 'boolean' ? state.occupied : !!state.work) : true;
    const screen = facing === 'n' ? null : workstationScreen(fit);
    drawArt(ctx, !occupied && screen ? screen.off : fit.im, fit.x, fit.y, fit.w, fit.h);   // REDUCED PROP ART
    if (state && occupied && screen && screen.w > 0 && screen.h > 0 && !(state && state.still)) {
      const phase = Math.floor((Math.max(0, Number(state && state.now) || 0) % 2800) / 175);
      const t = Math.max(0, Number(state && state.now) || 0); wsChangeAt = t > 0 ? (Math.floor(t / 175) + 1) * 175 : Infinity;
      const patch = workstationSweep(screen, fit, phase);
      ctx.globalCompositeOperation = 'source-atop';
      ctx.globalAlpha *= state && state.work ? .8 + .2*Math.min(1, Math.max(0, state.heat || 0)) : .65;
      drawArt(ctx, patch, fit.x + screen.x / fit.im.width * fit.w, fit.y + screen.y / fit.im.height * fit.h,
        screen.w / fit.im.width * fit.w, screen.h / fit.im.height * fit.h);
    }
    ctx.restore(); return true;
  }
  function workstationEmitter(x, y, w, h, facing = 's') {
    if (!enabled() || facing === 'n') return null;
    const fit = workstationFit(x, y, w, h, facing);
    if (!emitters.has(fit.name)) {
      const d = fit.im.getContext('2d').getImageData(0, 0, fit.im.width, fit.im.height).data;
      let sx = 0, sy = 0, weight = 0;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i+1], b = d[i+2];
        if (d[i+3] < 200 || g < 70 || b < 70 || r > Math.min(g, b) * .55) continue;
        const wt = Math.min(g, b) - r, pixel = i / 4;
        sx += (pixel % fit.im.width + .5) * wt; sy += (Math.floor(pixel / fit.im.width) + .5) * wt; weight += wt;
      }
      emitters.set(fit.name, weight ? { x: sx / weight / fit.im.width, y: sy / weight / fit.im.height } : null);
    }
    const p = emitters.get(fit.name); return p ? { x: fit.x + fit.w * p.x, y: fit.y + fit.h * p.y } : null;
  }
  function chair(ctx, x, y, w, h, facing = 's') {
    if (!enabled()) return false;
    const im = images['chair-' + facing], scale = Math.min(w / im.width, (h + 4) / im.height);
    const dw = im.width * scale, dh = im.height * scale;
    ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    drawArt(ctx, im, x + (w - dw) / 2, y + h - dh, dw, dh);
    ctx.restore(); return true;
  }
  // Larger command furniture has real catalog footprints. Its transparent
  // artwork is contained within that width and anchored to the floor line,
  // just like the desk; no baked room, floor, or decorative cast shadow.
  function furniture(ctx, name, x, y, w, h) {
    if (!enabled() || !images[name]) return false;
    if (name === 'deck-perimeter') {
      // Floor paint follows the actual decal rectangle, including quarter turns.
      // Its transparent middle preserves the deck texture and allows furnishings.
      ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      drawArt(ctx, images[name], x, y, w, h); ctx.restore(); return true;
    }
    const im = images[name], rise = name === 'console-bank' ? 30 : 12;
    const scale = Math.min(w / im.width, (h + rise) / im.height);
    const dw = im.width * scale, dh = im.height * scale;
    ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    drawArt(ctx, im, x + (w - dw) / 2, y + h - dh, dw, dh);
    ctx.restore(); return true;
  }
  // One-prop review only. Its original 2x1 placement rectangle and ground line
  // remain authoritative; source aspect is never stretched to fill that rectangle.
  function crate(ctx, x, y, w, h) {
    if (!enabled() || !images['calibration/crate']) return false;
    const im = images['calibration/crate'];
    const scale = Math.min((w + 2) / im.width, (h + 10) / im.height);
    const dw = im.width * scale, dh = im.height * scale;
    ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    drawArt(ctx, im, x + (w - dw) / 2, y + h - dh, dw, dh);
    ctx.restore(); return true;
  }
  return Object.freeze({ ready, enabled, isRemaster, lighting, detailContext, cropBase, stitchBase, baseLayers, discardBaseLayer, restoreMaterials, _dbgLoseMaterials, ensureStation,
    _dbgArtTouch: name => !!images[name],   // probes/tests: draw-side read of one material (LAZY ART paints it here)
    drawBase, floor, wall, wallStrip, wallPatch, crown, doorReturn, viewportFrame, shell, shellPlate, propPanel, workstation, workstationEmitter, chair, crate,
    furniture, workstationNext: () => wsChangeAt, supportsWall: id => enabled() && (wallIds.includes(id)||wallMaterials.includes(id)),
    status: () => ({ requested, loaded, failed: failed.slice(), assets: Object.keys(lazyArt ? originals : images), catalogCount: allNames.length, lazyArt, lazyFetch, artHeld: Object.keys(images).length, artPainted: artStats.painted, artEvicted: artStats.evicted,
      artReduced: reduced.size }) });
})();
if (typeof module !== 'undefined' && module.exports) module.exports = IndustrialTextures;
