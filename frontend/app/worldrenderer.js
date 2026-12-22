/* StarNet generation II scene compositor.
 * Geometry and work state arrive from the existing model/simulation. This module owns
 * draw order, light lifecycle and measured render costs; it cannot emit harness events.
 * A renderer backend can change here without changing the station save or its mechanics.
 */
'use strict';
const WorldRenderer = (() => {
  const GENERATION = 'II';
  // Night Shift. The camera owns the tube, so hit testing and drawing share the same warp.
  const PHOSPHOR = Object.freeze({ scan: .245, pitch: 1, fade: .22, curve: .064, vig: .22,
    over: 1.115, dust: .35, aberr: .045, grain: .26, bloom: .39, sharpen: .22, film: .29 });
  // Five-tap local contrast, bounded by the existing neighbourhood. Flat light
  // gradients stay quiet; no bright/dark ringing is introduced beyond an edge.
  const DETAIL_GLSL = `
    uniform float uNight;
    vec3 nightShift(vec3 col) {
      float y = dot(col, vec3(.253,.656,.091));
      // Lift the midtones and roll off the hot end before clipping.
      float v = max(0.,y*1.38-.052) - .87*max(0.,y-.43);
      float warm = smoothstep(-.018,.18,col.r-col.b);
      vec3 steel = mix(vec3(.49,.96,1.18),vec3(.96,1.11,1.15),smoothstep(.1,.6,v));
      vec3 amber = mix(vec3(1.21,.91,.56),vec3(1.3,1.05,.76),smoothstep(.2,.79,v));
      vec3 tint = vec3(.047,.065,.086) + v*mix(steel,amber,warm);
      // Keep the tube's split tone on steel, but let the source hue of
      // nebulae, suit paint and bright filaments survive the transfer.
      float span = max(col.r,max(col.g,col.b)) - min(col.r,min(col.g,col.b));
      float keep = .30 + .62*smoothstep(.06,.34,span);
      vec3 tube = tint + .46*(col-y) + .12*col*col;
      vec3 rgb = mix(tube,col,keep);
      return clamp(mix(vec3(y),rgb,.90), 0., 1.);
    }
    vec3 detailAt(vec2 uv, vec3 col) {
      if(uSharp <= 0.0) return uNight > .5 ? nightShift(col) : col;
      vec3 c = texture2D(uTex, uv).rgb;
      vec3 a = texture2D(uTex, uv + vec2(uInvW, 0.0)).rgb;
      vec3 b = texture2D(uTex, uv - vec2(uInvW, 0.0)).rgb;
      vec3 d = texture2D(uTex, uv + vec2(0.0, uInvH)).rgb;
      vec3 e = texture2D(uTex, uv - vec2(0.0, uInvH)).rgb;
      vec3 lo = min(c, min(min(a,b), min(d,e)));
      vec3 hi = max(c, max(max(a,b), max(d,e)));
      vec3 span = hi-lo;
      float gate = clamp((max(span.r,max(span.g,span.b))*255.0-5.0)/20.0,0.0,1.0);
      vec3 edge = c-(a+b+d+e)*0.25;
      vec3 detail = clamp(col + edge*uSharp*gate, min(lo,col), max(hi,col));
      return uNight > .5 ? nightShift(detail) : detail;
    }
  `;
  // Same transfer curve on the software warp's packed RGBA pixels. The split
  // follows the material's red/blue balance, independent of the UI phosphor.
  function smooth(t) {
    return t <= 0 ? 0 : t >= 1 ? 1 : t*t*(3-2*t);
  }
  function nightByte(base, value, steel, amber, warm, channel, luma, keep) {
    const color = base + value*(steel+(amber-steel)*warm) + .46*(channel-luma) + .12*channel*channel;
    return Math.max(0, Math.min(255, Math.round(255*(.10*luma+.90*(color+(channel-color)*keep)))));
  }
  // Neighbouring pixels repeat, so each colour is worked out once while it stays in this small table. Same result, a third of the time.
  const nightFrom = new Uint32Array(65536), nightTo = new Uint32Array(65536);
  function nightPixel(pixel) {
    pixel >>>= 0;
    const slot = Math.imul(pixel, 2654435761) >>> 16;
    if (nightTo[slot] && nightFrom[slot] === pixel) return nightTo[slot];
    nightFrom[slot] = pixel;
    return nightTo[slot] = nightColour(pixel);
  }
  function nightColour(pixel) {
    const r=(pixel&255)/255, g=((pixel>>>8)&255)/255, b=((pixel>>>16)&255)/255;
    const y=.253*r+.656*g+.091*b, v=Math.max(0,y*1.38-.052)-.87*Math.max(0,y-.43);
    const warm=smooth((r-b+.018)/.198), s=smooth((v-.1)/.5), a=smooth((v-.2)/.59);
    const span=Math.max(r,g,b)-Math.min(r,g,b);
    const keep=.30+.62*smooth((span-.06)/.28);
    const red=nightByte(.047,v,.49+.47*s,1.21+.09*a,warm,r,y,keep);
    const green=nightByte(.065,v,.96+.15*s,.91+.14*a,warm,g,y,keep);
    const blue=nightByte(.086,v,1.18-.03*s,.56+.20*a,warm,b,y,keep);
    return ((pixel&0xff000000)|(blue<<16)|(green<<8)|red)>>>0;
  }
  function sharpenSample(pixels, index, width, height, amount) {
    const c = pixels[index];
    if (!(amount > 0)) return c;
    const x = index % width;
    const a = pixels[x + 1 < width ? index + 1 : index], b = pixels[x ? index - 1 : index];
    const d = pixels[index + width < width * height ? index + width : index], e = pixels[index >= width ? index - width : index];
    if (c === a && c === b && c === d && c === e) return c;
    const r=c&255,g=(c>>>8)&255,bl=(c>>>16)&255;
    const lr=Math.min(r,a&255,b&255,d&255,e&255),hr=Math.max(r,a&255,b&255,d&255,e&255);
    const lg=Math.min(g,(a>>>8)&255,(b>>>8)&255,(d>>>8)&255,(e>>>8)&255),hg=Math.max(g,(a>>>8)&255,(b>>>8)&255,(d>>>8)&255,(e>>>8)&255);
    const lb=Math.min(bl,(a>>>16)&255,(b>>>16)&255,(d>>>16)&255,(e>>>16)&255),hb=Math.max(bl,(a>>>16)&255,(b>>>16)&255,(d>>>16)&255,(e>>>16)&255);
    const gate=Math.min(1,Math.max(0,(Math.max(hr-lr,hg-lg,hb-lb)-5)/20));
    if (!gate) return c;
    const k=Math.min(.6,amount)*gate*.25;
    const rr=Math.round(Math.max(lr,Math.min(hr,r+(r*4-((a&255)+(b&255)+(d&255)+(e&255)))*k)));
    const gg=Math.round(Math.max(lg,Math.min(hg,g+(g*4-(((a>>>8)&255)+((b>>>8)&255)+((d>>>8)&255)+((e>>>8)&255)))*k)));
    const bb=Math.round(Math.max(lb,Math.min(hb,bl+(bl*4-(((a>>>16)&255)+((b>>>16)&255)+((d>>>16)&255)+((e>>>16)&255)))*k)));
    return ((c&0xff000000)|(bb<<16)|(gg<<8)|rr)>>>0;
  }
  const FRAME_WINDOW = 120;
  const finite = (v, fallback) => Number.isFinite(Number(v)) ? Number(v) : fallback;
  const clock = () => typeof performance !== 'undefined' ? performance.now() : Date.now();
  let classic = false;
  try { classic = new URLSearchParams(location.search).get('world') === 'classic'; } catch (_) {}

  function visibleRect(camera) {
    const c = camera || {}, scale = Math.max(0.01, finite(c.scale, 1));
    return { x: -finite(c.panX, 0) / scale, y: -finite(c.panY, 0) / scale,
      w: Math.max(0, finite(c.width, 0)) / scale, h: Math.max(0, finite(c.height, 0)) / scale };
  }
  function intersects(a, b, padding) {
    const p = Math.max(0, finite(padding, 0));
    return !!(a && b && a.x + a.w + p >= b.x && a.x - p <= b.x + b.w &&
      a.y + a.h + p >= b.y && a.y - p <= b.y + b.h);
  }
  function sortedItems(items) {
    // ES2019+ Array.prototype.sort is guaranteed stable, preserving doc-order ties without wrapper allocations.
    return (items || []).slice().sort((a, b) => finite(a.y, 0) - finite(b.y, 0));
  }
  function percentile(values, quantile) {
    if (!values.length) return null;
    const sorted = values.slice().sort((a, b) => a - b);
    return Math.round(sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * quantile))] * 100) / 100;
  }
  function cameraReadout(input) {
    const {geo, viewport, subject, linked, paused} = input || {};
    const state = paused ? 'paused' : linked ? 'live' : 'offline';
    let place = 'STATION VIEW';
    if (geo && viewport) {
      const x = subject ? subject.px : viewport.x + viewport.w / 2;
      const y = subject ? subject.py : viewport.y + viewport.h / 2;
      const T = geo.TILE || 12, tx = Math.floor(x / T), ty = Math.floor(y / T);
      const id = tx >= 0 && ty >= 0 && tx < geo.COLS && ty < geo.ROWS ? geo.zoneGrid[ty * geo.COLS + tx] : null;
      if (!subject && viewport.w >= geo.W * .8) place = 'STATION OVERVIEW';
      else if (id != null && typeof geo.nameOf === 'function') place = geo.nameOf(id) || place;
      if (subject && subject.name) place += ' · ' + subject.name;
    }
    return { label: 'CAM · ' + place, state,
      indicator: state === 'live' ? '● LIVE' : state === 'paused' ? 'Ⅱ PAUSED' : '● OFFLINE',
      feed: state === 'live' ? 'FEED: LIVE' : state === 'paused' ? 'FEED: PAUSED' : 'FEED: RECONNECTING' };
  }
  // The lamps in the bake are physical anchors. Shape the light here, once per
  // layout. Cool overhead bounce leaves a clear silhouette under warm task lamps.
  // Keep RGB numeric so the frame loop never parses a colour per ceiling light.
  function stationFixtures(geo, fill, practical, hung, night) {
    // Fixture housings are already behind wall-mounted objects. Occlude
    // their second, additive lens too. Reindex on props-only edits even
    // when the underlying floor bake is still valid.
    const covered=new Set(),arcades=new Set();
    if(hung && PropRemaster.detailFinish)for(const p of geo.props||[]){
      if(/^arcade(?:_racer|_rocket|2)?$/.test(p.t))arcades.add(p.y*geo.COLS+p.x);
      if(!hung[p.t])continue;
      for(let i=0;i<(p.w||1);i++)covered.add(p.y*geo.COLS+p.x+i);
    }
    const district = id => {
      const mat = geo.matOf && geo.matOf(id);
      const wall = geo.wallMatOf && geo.wallMatOf(id);
      const kind = geo.kindOf && geo.kindOf(id);
      if (kind==='corridor') return null;
      if (mat==='turf' || wall==='hedge') return [[80,178,139],[203,246,167]];
      if (typeof RoomFinish!=='undefined'&&RoomFinish.residential(geo,id)) return [[203,146,111],[255,197,132]];
      if (wall==='viewport') return [[86,120,211],[166,203,255]];
      if (mat==='checker' || mat==='plank' || kind==='quarters') return [[196,124,97],[255,166,91]];
      if (kind==='lab') return mat==='maggrid' ? [[98,124,230],[172,199,255]] : [[65,170,194],[152,247,237]];
      if (kind==='factory') return [[148,128,112],[255,147,60]];
      if (kind==='storage') return [[128,143,154],[240,183,99]];
      return null;
    };
    const pools = fill.map(l => {
      const x = Math.floor(l.x / geo.TILE), y = Math.floor(l.y / geo.TILE);
      const id = geo.zoneGrid && geo.zoneGrid[y * geo.COLS + x];
      const kind = id != null && geo.kindOf && geo.kindOf(id);
      const pair = id != null && district(id);
      const c = pair ? pair[0] : kind === 'corridor' ? [64,196,224] : kind === 'bridge' ? [78,135,232] : [67,155,225];
      return Object.assign({}, l, {
        c, rgb: c.join(','), gain: (l.gain == null || Math.abs(l.gain - .22) < .000001 ? 1 : l.gain) * .70,
        r: l.r * .84
      });
    });
    for (const l of practical) {
      const kind = geo.kindOf && geo.kindOf(l.zone);
      const pair = l.zone != null && district(l.zone);
      // Place cool fill on the left and a tungsten key on the right. Use the
      // lamp's position within its room so a move or expansion of the station
      // cannot flip the color. Preserve material-specific light (labs, etc.).
      const room = geo.zones?.[l.zone];
      const cool = night && room && l.gain >= 1 && l.tileX < (room.x1 + room.x2) / 2;
      let c = pair ? pair[1] : cool || kind === 'bridge' ? [107,214,255] : [255,186,99];
      // Soften only the tungsten spill, keeping its luminance and the cool fill.
      if (night && c[0] > c[1] && c[1] > c[2]) {
        const y = .253*c[0] + .656*c[1] + .091*c[2];
        c = c.map(v => Math.round(v + .12*(y-v)));
      }
      // The arcade glass sits directly under this lamp. Reduce the warm
      // spill as well as the cone so the two cabinet colours remain legible.
      const tile=l.tileY*geo.COLS+l.tileX,cabinet=arcades.has(tile);
      const r = l.r * .98;
      const beam = Number.isFinite(l.emitX) && Number.isFinite(l.emitY) ? {
        x: l.emitX, y: l.emitY, dx: l.normalX, dy: l.normalY,
        length: l.y - l.emitY + r * .70, width: r * .58, strength: covered.has(tile) ? 0 : cabinet ? .045 : .12
      } : null;
      pools.push(Object.assign({}, l, { c, rgb: c.join(','), beam, r, gain: (l.gain == null ? 1 : l.gain) * (cabinet ? .54 : 1.65) }));
    }
    return pools;
  }
  const contactShadows = new Set(['desk', 'desk2', 'workbench', 'couch', 'comms_dish']);
  // Painted only when the existing deck shadow cache is invalidated. The
  // caller has already clipped the receiver to the walkable station footprint.
  function shadeDeck(g, geo, visible) {
    const T = geo.TILE;
    for (const id of geo.ROOM_IDS || []) {
      const z = geo.zones[id];
      const x = z.x1*T, y = z.y1*T, w = (z.x2-z.x1+1)*T, h = (z.y2-z.y1+1)*T;
      const r = Math.min(w,h);
      const falloff = g.createRadialGradient(x+w*.5, y+h*.42, r*.1, x+w*.5, y+h*.42, Math.max(w,h)*.6);
      falloff.addColorStop(0,'rgba(1,4,11,0)'); falloff.addColorStop(1,'rgba(1,4,11,.33)');
      g.fillStyle = falloff;
      g.fillRect(x,y,w,h);
    }
    for (const p of geo.props || []) {
      if (!contactShadows.has(p.t) || (visible && !visible(p))) continue;
      const w = p.w || 1, h = p.h || 1;
      g.save();
      g.translate((p.x+w*.5)*T+2, (p.y+h*.7)*T+4);
      g.scale(w*9+4, 9);
      const f = g.createRadialGradient(0,0,0,0,0,1);
      f.addColorStop(0,'rgba(0,2,18,.70)'); f.addColorStop(1,'rgba(0,2,18,0)');
      g.fillStyle = f; g.fillRect(-1,-1,2,2);
      g.restore();
    }
  }
  function create(options) {
    options = options || {};
    let geometry = null, baked = null, lighting = null, frame = null, preparedLight = null, presentationFixtures = [];
    const floorDetail = !classic && typeof MeridianPlate !== 'undefined'
      ? MeridianPlate.createFocus() : null;
    const FIXTURE_GAIN = .79;
    let fixedRig = false;
    let lightKnobs = '';   // the industrial pool cut + key WorldLight was last configured with
    let frames = 0, rebuilds = 0, entityCount = 0, lastStart = 0, startedAt = 0;
    let elapsed = [], durations = [], lightDurations = [], lightingMs = 0;
    const push = (array, value) => { array.push(value); if (array.length > FRAME_WINDOW) array.shift(); };
    const night = !!options.night && !classic;
    const canLight = () => !classic && typeof WorldLight !== 'undefined';
    // Keep the shared industrial profile intact for the Build canvas. A
    // ROOM LIGHT drag still reaches the full original range at the top.
    function profile(t) {
      if (!night || !fixedRig || !t.wallBounce) return t;
      const cut = finite(t.cut, 1), amount = Math.max(0, Math.min(1, (2.4 - cut) / 1.4));
      return { ...t, night: true, cut: cut - .17*amount, shafts: .95,
        fixtureTint: .32, ambientLift: .19, roomBounce: .39 };
    }
    const poolKnobs = t => t ? t.cut + ',' + t.key : '';
    function begin(input) {
      frame = input || {};
      startedAt = clock();
      const timestamp = finite(frame.now, startedAt);
      if (lastStart && timestamp > lastStart && timestamp - lastStart < 1000) push(elapsed, timestamp - lastStart);
      lastStart = timestamp;
      if (frame.geo !== geometry || frame.cache !== baked) {
        // the floor re-bakes (a new cache) for every edit that changes rooms, walls, doors or the frame; a props-only edit
        // brings a new geo over the SAME bake, and the light model (walls, visibility caches, light canvases) stays valid
        const bakeChanged = frame.cache !== baked;
        geometry = frame.geo; baked = frame.cache; rebuilds++;
        floorDetail?.reset(geometry, baked);
        const projection = typeof PropRemaster !== 'undefined' && PropRemaster.isProjection?.();
        fixedRig = !!projection;
        const fill = baked.lamps || baked.flickers || [], practical = baked.wallFixtures || [];
        presentationFixtures = projection ? stationFixtures(geometry, fill, practical, frame.hung, night) : fill.concat(practical);
        if (canLight()) {
          const fresh = !lighting;
          if (fresh) lighting = WorldLight.create({ quality: 'high', wallAmbient: .16, fixtureTint: .16, propTint: .48 });
          if (fresh || bakeChanged) {
            if (typeof IndustrialTextures !== 'undefined' && IndustrialTextures.enabled() && lighting.configure) {
              lighting.configure(profile(IndustrialTextures.lighting));
              lightKnobs = poolKnobs(IndustrialTextures.lighting);
            }
            lighting.setGeometry(geometry, { width: baked.W, height: baked.H,
              tileSize: geometry.TILE, interiorPath: baked.interiorPath, interiorMask: baked.interiorCv, surfaceMask: baked.baseCv,
              surfaceChunks: baked.chunks });
          }
        }
      }
      // ROOM LIGHT drag (review world-render-07): the pool cut and key are WorldLight's own knobs (StationBake never
      // reads them), and stationui.js rebakes only on release. A changed cut/key reconfigures the light model over the
      // SAME bake: configure() rebuilds only WorldLight's own pool layers, never its geometry or the station bake.
      if (lighting && lighting.configure && typeof IndustrialTextures !== 'undefined' && IndustrialTextures.enabled()) {
        const t = IndustrialTextures.lighting, sig = poolKnobs(t);
        if (t && sig !== lightKnobs) { lightKnobs = sig; lighting.configure(profile(t)); }
      }
      entityCount = 0;
      lightingMs = 0;
      preparedLight = null;
    }
    function staticGround(ctx, moving = false) {
      if (typeof IndustrialTextures === 'undefined' || !IndustrialTextures.drawBase(ctx, baked.baseCv, 0, 0, moving)) ctx.drawImage(baked.baseCv, 0, 0);
    }
    function drawBase(ctx) {
      if (baked && baked.baseCv) {
        if (floorDetail) floorDetail.draw(ctx,frame,staticGround);
        else staticGround(ctx);
        if (night && fixedRig) lighting?.drawSurface?.(ctx, {
          fixtures: presentationFixtures, fixedRig, fixtureGain: FIXTURE_GAIN,
          ambient: typeof StationBake !== 'undefined' ? StationBake.LIGHT?.ambient : undefined
        });
      }
    }
    function drawEntities(ctx, items) {
      entityCount = (items || []).length;
      for (const item of sortedItems(items)) item.draw(ctx);
    }
    function drawGrounding(ctx, bodies) {
      if (lighting && lighting.drawGrounding) lighting.drawGrounding(ctx, bodies || []);
    }
    function prepareLight(lights, params) {
      if (!lighting || classic) return false;
      preparedLight = Object.assign({ lights: lights || [], fixtures: presentationFixtures, fixedRig, fixtureGain: FIXTURE_GAIN,
        now: frame.now, reducedMotion: !!frame.reducedMotion }, params || {});
      // Prepare before the depth pass: a CRT that stops working must stop lighting
      // its operator and casting a shadow in this very frame, including after rebake.
      if (lighting.prepare) lighting.prepare(preparedLight);
      return true;
    }
    function sampleLight(x, y) {
      return preparedLight && lighting && lighting.sample ? lighting.sample(x, y) : null;
    }
    function drawAtmosphere(ctx, params) {
      if (!lighting || !lighting.drawAtmosphere) return false;
      lighting.drawAtmosphere(ctx, Object.assign({ now: frame.now, reducedMotion: !!frame.reducedMotion }, params || {}));
      return true;
    }
    function drawLight(ctx, lights, params) {
      if (!lighting || classic) return false;
      const t = clock();
      if (!preparedLight) prepareLight(lights, params);
      const rendered = lighting.prepare ? lighting.render(ctx) : lighting.render(ctx, preparedLight);
      lightingMs = clock() - t;
      return rendered;
    }
    function finish() {
      if (!frame) return;
      frames++;
      push(durations, Math.max(0, clock() - startedAt));
      push(lightDurations, lightingMs);
    }
    function stats() {
      return { generation: classic ? 'classic' : GENERATION, frames, rebuilds, entities: entityCount,
        frameIntervalMedianMs: percentile(elapsed, .5), frameIntervalP95Ms: percentile(elapsed, .95),
        renderMedianMs: percentile(durations, .5), renderP95Ms: percentile(durations, .95),
        lightingMedianMs: percentile(lightDurations, .5), samples: durations.length,
        deck: floorDetail?.stats(),
        viewport: frame ? visibleRect(frame) : null,
        appearance: {
          crew: typeof SPRITES !== 'undefined' && SPRITES.bodyAppearanceStats ? SPRITES.bodyAppearanceStats() : null,
          props: typeof PropSprites !== 'undefined' && PropSprites.lightResponseStats ? PropSprites.lightResponseStats() : null
        },
        lighting: lighting && lighting.stats ? lighting.stats() : null };
    }
    function dispose() {
      floorDetail?.reset();
      if (lighting && lighting.dispose) lighting.dispose();
      presentationFixtures = []; lighting = null; geometry = null; baked = null; frame = null; preparedLight = null; lightKnobs = '';
      elapsed = []; durations = []; lightDurations = []; lastStart = 0;
    }
    return { night, shadeDeck: night ? shadeDeck : null, begin, drawBase, prepareLight, sampleLight, drawEntities, drawGrounding, drawAtmosphere, drawLight, finish, stats, dispose };
  }
  return { GENERATION, PHOSPHOR, DETAIL_GLSL, nightPixel, sharpenSample, enabled: () => !classic, create, cameraReadout, visibleRect, intersects, sortedItems, percentile };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = WorldRenderer;
