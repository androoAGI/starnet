/* STARNET — assets.js : PixelLab sprite loading + per-agent recoloring */
'use strict';

const SPRITES = (() => {
  const deckSuits = typeof DeckSuits !== 'undefined' && DeckSuits.enabled;
  let ready = false;
  let loading = false;
  const frames = {};   // key "minion.walk.south" -> [Image]
  const tinted = {};   // key "FORGE|minion.walk.south" -> [canvas]
  // null means the manifest has not been planned yet. This distinction matters: World starts drawing
  // immediately while init() is still awaiting manifest.json, so an existing non-default crew skin can
  // reach loadSet() before its tracks exist. Memoizing that empty pre-init lookup as a finished set job
  // poisoned the skin for the whole page session; the default/maintainer skin still worked because init()
  // explicitly loads it after planning, and changing the affected agent to a new skin later also worked.
  let tracksBySet = null;
  const setJobs = {};
  const loadedSets = new Set();
  let meta = { minion: { fw: 0, fh: 0 }, ultron: { fw: 0, fh: 0 } };

  /* the crew base is a white space-suit astronaut with glowing CYAN visor eyes
     (~hue 190). the light suit is ~desaturated so hue-rotate barely shifts it;
     the saturated eyes are what recolor — so each agent's accent color lands on
     the eyes (their identity) while the suit stays a clean premium white. */
  function hexToHsl(hex) {
    const n = parseInt(hex.slice(1), 16);
    let r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    let h = 0, s = 0; const l = (mx + mn) / 2;
    if (mx !== mn) {
      const d = mx - mn;
      s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
      if (mx === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
      else if (mx === g) h = ((b - r) / d + 2) * 60;
      else h = ((r - g) / d + 4) * 60;
    }
    return { h, s, l };
  }
  const BASE_HUE = 190, BASE_SAT = 0.80;
  function filterFor(agentId) {
    // Skins are natively-colored sprite sets, so there is no per-agent hue-rotate.
    // (An agent's `color` still drives its name-tag / UI accents — just not the sprite.)
    return '';
  }

  /* crew sprites are authored on a 92px master — far larger than their ~35px on-floor footprint.
     We DON'T pre-shrink here any more: the old nearest-neighbor crush to ~35px dropped most of the
     master's pixels and mushed every agent into a shapeless blob (the picker, which shows the full
     master, looked far better than the floor). Instead we cache frames at NATIVE resolution and apply
     the per-set downscale at DRAW time with smoothing ON (drawBody) — full detail survives onto the
     floor at the SAME size, and stays sharp when the camera zooms in.
     ultron keeps more of his source size so he towers over the crew. */
  const SCALE = { ultron: 0.60 };   // skins read their scale from DATA.SKINS; ULTRON is special
  function drawScaleFor(setName) {
    const skin = DATA.SKINS[setName] || (deckSuits && DeckSuits.skinForSet(setName)) || Object.values(DATA.SKINS).find(s => s.set === setName);
    return (skin && skin.scale) || SCALE[setName] || 2 / 3;
  }
  /* The set drawBody will resolve for this body, and the scale it will draw at. Exported (bodyScale)
     because a surface that wants the master at its NATIVE resolution — the dossier portrait, which is a
     still, not a floor body — has to cancel this scale out exactly. Re-deriving it in the UI would drift
     the moment ULTRON, a new set, or the DATA.SKINS fallback changed; asking the engine cannot. */
  function setForBody(b) {
    const study=typeof SkinStudy!=='undefined'&&SkinStudy.setFor(b);if(study)return study;
    return (b && b.id === 'ULTRON') ? (DATA.SKINS.ultron?.set || 'ultron')
      : ((DATA.SKINS[b && b.skin] && DATA.SKINS[b.skin].set) || DATA.SKINS[DATA.DEFAULT_SKIN].set);
  }
  function bodyScale(b) { return drawScaleFor(setForBody(b)); }
  function isReviewSet(set) { return /^(approved|readability|industrial)_/.test(set); }

  /* foot-line measurement — every PixelLab master leaves transparent padding BELOW the feet
     (the crew sets all sit ~23px up from the 92px canvas bottom). The contact shadow is drawn
     at the floor anchor (b.py), so if we anchored the IMAGE bottom there, that padding pushed
     the visible feet up off the shadow — and because the gap is `pad × scale`, the bigger skins
     (and ULTRON) floated worst. We measure the padding once per set from a STABLE idle frame
     (rot/blink/sit — never a walk frame, whose lifted foot would shift the body each stride) and
     anchor the FEET to the floor instead. Auto-derived so new skins self-correct. */
  const footPad = {};                 // set -> transparent rows below the feet, in master px
  const DEFAULT_FOOT = 23;            // crew authoring constant; only used if a frame can't be read
  /* (2026-10-10) a big crew shows 700+ distinct frames, each measured the first time it is drawn — ~14 a second for
     minutes after boot, every one a fresh canvas plus a whole-frame readback (~5% of the main thread). One reused
     scratch canvas, and the bottom band first: the feet sit within ~23 rows of the bottom, so the full frame is read
     only when the band is empty. Same answer. */
  let padScratch = null, padCtx = null;
  const PAD_BAND = 48;
  function measureFootPad(img) {
    const measured = deckSuits ? DeckSuits.footPad(img) : undefined;
    if (measured !== undefined) return measured;
    try {
      const w = img.width | 0, h = img.height | 0;
      if (!w || !h) return DEFAULT_FOOT;
      if (!padScratch) { padScratch = document.createElement('canvas'); padScratch.width = padScratch.height = 1; padCtx = padScratch.getContext('2d', { willReadFrequently: true }); }
      if (padScratch.width < w || padScratch.height < h) { padScratch.width = Math.max(padScratch.width, w); padScratch.height = Math.max(padScratch.height, h); }
      const x = padCtx;
      x.clearRect(0, 0, w, h);
      x.drawImage(img, 0, 0);
      for (const band of h > PAD_BAND ? [PAD_BAND, h] : [h]) {
        const top = h - band, data = x.getImageData(0, top, w, band).data;
        for (let y = band - 1; y >= 0; y--) {
          const row = y * w * 4;
          for (let px = 0; px < w; px++) {
            if (data[row + px * 4 + 3] > 16) return (h - 1) - (top + y) + (deckSuits ? DeckSuits.geometry(img)?.y || 0 : 0);   // first opaque row from the bottom
          }
        }
      }
      return DEFAULT_FOOT;
    } catch (e) { return DEFAULT_FOOT; }   // tainted/unreadable → safe fallback
  }
  /* ---------- how far one walk CYCLE carries the body ----------
     The walk is distance-phased, so this number decides whether the feet plant or skate: if the
     body covers more ground per cycle than the animation's legs actually swing, every foot slides.
     A shared short cycle makes long-legged skins take hurried steps. Estimate their extra foot
     separation relative to the standing side view, retaining the established fallback for robes,
     tails and small silhouettes where the foot-band measurement is unreliable.
     Derive it per set instead, from the set's OWN side view: at full extension the span across the
     foot band is one step (leading foot to trailing foot), and a cycle is two steps. Side views
     only — front and back foreshorten the swing to nothing.
     Sets whose feet never separate (pikachu, capybara — wide-stance animals whose walk is a bob,
     not a stride) have no step length to read, so they keep the old constant rather than being
     handed a fabricated one. */
  const CYCLE_PER_HEIGHT = 0.56;   // fallback when a set's swing can't be measured
  const cycleCache = {};
  function bandGap(img, lo) {
    try {
      const w = img.width | 0, h = img.height | 0;
      if (!w || !h) return null;
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const x = c.getContext('2d', { willReadFrequently: true });
      x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, w, h).data;
      let top = -1, bot = -1, minX = w, maxX = -1;
      for (let y = 0; y < h; y++) {
        for (let px = 0; px < w; px++) {
          if (d[(y * w + px) * 4 + 3] > 16) { if (top < 0) top = y; bot = y; break; }
        }
      }
      if (top < 0) return null;
      const band = Math.floor(bot - (bot - top) * (lo || 0.16));
      for (let y = band; y <= bot; y++) {
        for (let px = 0; px < w; px++) {
          if (d[(y * w + px) * 4 + 3] > 16) { if (px < minX) minX = px; if (px > maxX) maxX = px; }
        }
      }
      return maxX < minX ? null : (maxX - minX + 1);
    } catch (e) { return null; }   // tainted/unreadable → caller falls back
  }
  function cycleUnitsFor(set, sc, frameH) {
    const cacheKey = set + ':' + sc;
    if (cycleCache[cacheKey] != null) return cycleCache[cacheKey];
    // Approved masters contain 68 rows of transparent packing. They are not leg length.
    const visibleHeight = isReviewSet(set) ? 76 : (DATA.SKINS[set]?.sourceStandingHeight || frameH);
    const fallback = visibleHeight * sc * CYCLE_PER_HEIGHT;
    const side = frames[set + '.walk.east'] || frames[set + '.walk.west'];
    const idleFr = frames[set + '.rot.east'] || frames[set + '.rot.west'];
    let out = fallback;
    if (side && side.length && idleFr && idleFr[0]) {
      const idle = bandGap(idleFr[0]);
      let widest = 0;
      for (const f of side) { const g = bandGap(f); if (g && g > widest) widest = g; }
      // a real stride has to open the feet WIDER than standing; below that there is no swing to read
      if (idle && widest && widest - idle >= 3) {
        // Remove the stationary boot width: only the extra separation represents leg travel.
        // The old ceiling forced every approved skin back to the same short, hurried cycle.
        const measured = 2 * (widest - idle) * sc;
        out = isReviewSet(set)
          ? Math.max(fallback, Math.min(visibleHeight * sc, measured))
          : Math.max(fallback * 0.5, Math.min(fallback, 2 * widest * sc));
      }
    }
    if (deckSuits && (!side?.length || !idleFr?.length)) return out;
    return (cycleCache[cacheKey] = out);
  }

  /* per-TRACK content-bottom padding, for the seat perch: the set-level footPad is measured off a
     STANDING frame, but a sit frame carries its own (often larger) transparent margin below the tucked
     legs — anchoring skeleton's sit by its standing pad hung the body in the air above the stool pad
     (Andrew, 2026-08-10). Measured once per key from the frame that will actually be drawn. */
  const trackPad = {};
  const framePads = new WeakMap();
  function getFramePad(frame) {
    if (!framePads.has(frame)) framePads.set(frame, measureFootPad(frame));
    return framePads.get(frame);
  }
  function getTrackPad(key) {
    if (trackPad[key] != null) return trackPad[key];
    const fr = frames[key];
    return (trackPad[key] = (fr && fr[0]) ? measureFootPad(fr[0]) : DEFAULT_FOOT);
  }
  function getFootPad(set) {
    if (footPad[set] != null) return footPad[set];
    let ref = null;
    for (const d of ['south', 'east', 'west', 'north']) {
      const fr = frames[set + '.rot.' + d] || frames[set + '.blink.' + d] || frames[set + '.sit.' + d];
      if (fr && fr[0]) { ref = fr[0]; break; }
    }
    if (!ref) {   // last resort: any frame of the set
      const k = Object.keys(frames).find(kk => kk.indexOf(set + '.') === 0);
      if (k && frames[k][0]) ref = frames[k][0];
    }
    return (footPad[set] = ref ? measureFootPad(ref) : DEFAULT_FOOT);
  }
  function tintFrames(agentId, key) {
    const ck = agentId + '|' + key;
    if (tinted[ck]) return tinted[ck];
    const src = frames[key];
    if (!src) return null;
    const filt = filterFor(agentId);
    tinted[ck] = src.map(img => {
      if (!filt) return img;   // no recolor (skins are natively colored) → use the master image directly, full res
      const c = document.createElement('canvas');
      c.width = img.width; c.height = img.height;
      const x = c.getContext('2d');
      x.filter = filt;
      x.drawImage(img, 0, 0);
      return c;
    });
    return tinted[ck];
  }

  /* Local light is optional presentation data; it never selects a pose or changes game state.
     drawBody's fourth argument is { reducedMotion, skipGroundShadow,
       light: { color: [r,g,b], strength, dx, dy } }.
     skipGroundShadow lets the scene own its wall-clipped cast/contact pass without doubling it;
     authored emissive spill, such as ULTRON's red pool, stays part of the skin's presentation.
     Direction points FROM the body TOWARD the source in world axes. Quantize small changes before
     caching at native sprite resolution, shared across agents. No scene readback or canvas filter.
     TWO TIERS (2026-10-07, "laggy" on a 26-agent station): a fixed 128-frame LRU was smaller than one second
     of a big crew — a WALKING body crosses a colour/strength/sector step ~5x a second and every walk frame is
     a different master, so each (frame, light) pair was drawn exactly once: ~230 fresh canvases a second,
     each a new GPU texture, and every one of them evicted a sitting body's frame so that rebuilt too.
       probation — a pair's first build lands here (a small ring); its canvases are RECYCLED, never
                   re-allocated, so a walker's one-off frames cost no allocation and no texture churn.
       kept      — a pair still being drawn BODY_LIGHT_PROMOTE_MS after it was built is promoted; bounded
                   by PIXELS (16 MB of bitmap). A walk frame is on screen ~100ms (re-asked 2-3 times, then
                   never again), so it is served from probation and never floods the kept tier.
     An idle or seated body is promoted within a second and is never rebuilt again; walkers cycle the ring
     and can no longer push it out. Time is the caller's nowMs (deterministic, like the rest of drawBody). */
  const BODY_LIGHT_LIMIT = 4096, BODY_LIGHT_PIXELS = 4194304, BODY_LIGHT_PROBATION = 96, BODY_LIGHT_POOL = 8, BODY_LIGHT_PROMOTE_MS = 600;
  const bodyLights = new Map(), probation = new Map(), lightPool = [], frameIds = new WeakMap();
  // The 56 x 92 finishes occupy less than a quarter of a padded master.
  // Charge half a slot each. The provisional cache can hold a mixed crew
  // within the existing pixel budget, with at most twice as many handles.
  let probationCost = 0;
  let nextFrameId = 1, bodyLightScratch = null, bodyLightBuilds = 0, bodyLightPixels = 0, bodyLightRecycled = 0;
  const clamp01 = n => Math.max(0, Math.min(1, Number(n) || 0));
  function bodyLight(raw) {
    if (!raw || !Array.isArray(raw.color) || raw.color.length < 3) return null;
    const strength = Math.round(clamp01(raw.strength) * 6) / 6;
    if (!strength) return null;
    const color = raw.color.slice(0, 3).map(n =>
      Math.min(255, Math.round(Math.max(0, Math.min(255, Number(n) || 0)) / 24) * 24));
    const dx = Number(raw.dx), dy = Number(raw.dy);
    const angle = Number.isFinite(dx) && Number.isFinite(dy) && Math.hypot(dx, dy) > 0.001
      ? Math.atan2(dy, dx) : -2.2;
    const sector = ((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8;
    return { color, strength, dx: Math.cos(sector * Math.PI / 4), dy: Math.sin(sector * Math.PI / 4),
      key: color.join(',') + '|' + strength + '|' + sector };
  }
  function releaseBodyLight(canvas) { canvas.width = canvas.height = 1; }
  function dropBodyLight(key, canvas) { bodyLights.delete(key); bodyLightPixels -= canvas.width * canvas.height; releaseBodyLight(canvas); }
  function lightLive(c) { const g = c.getContext('2d'); return !!(g && !(g.isContextLost && g.isContextLost())); }
  /* A GPU reset (sleep, driver update) loses every canvas at once, and a RESTORED context comes back blank while
     isContextLost() reads false again: a kept frame would then draw an idle body as nothing, for as long as it stays
     kept. Any light canvas reporting loss or restoration drops both tiers — every pair rebuilds on its next draw. */
  function flushBodyLights() {
    for (const c of bodyLights.values()) releaseBodyLight(c);
    for (const t of probation.values()) releaseBodyLight(t.c);
    bodyLights.clear(); probation.clear(); probationCost = 0; lightPool.length = 0; bodyLightPixels = 0;
  }
  function watchLight(c) {
    try { c.addEventListener('contextlost', flushBodyLights); c.addEventListener('contextrestored', flushBodyLights); } catch (_) {}
    return c;
  }
  // Articulate the master once, on a miss in the existing bounded light
  // cache. The finished figure is still one stamp. Keys are quantised poses,
  // never times, agent IDs or coordinates.
  const clockDirs=['east','south-east','south','south-west','west','north-west','north','north-east'];
  const rigLandmarks=(deckSuits && DeckSuits.rigLandmarks)||{};
  const gestures={tell:1,listen:2,nod:3,look:4,settle:5,check:6,reach:7,rest:8,study:9,watch:10,lean:11,sip:12,read:13};
  function selectAct(b, cue, now, face, walk) {
    const home=clockDirs.indexOf(face);
    if(home<0)return 0;
    const delta=cue.dir?clockDirs.indexOf(cue.dir)-home:0;
    const hand=b._habit?.hand||(b.phase%2?-1:1);
    const turn=delta===0?0:Math.abs(delta)===4?hand:Math.sign(Math.abs(delta)>4?-delta:delta);
    const kind=gestures[cue.kind]||4,age=now-cue.start, left=cue.end-now;
    if(age<0||left<=0)return 0;
    // A long hold has two short eased edges and a still middle. Schedule only
    // the next actual pose boundary with the station's existing sleep clock.
    const edge=Math.min((cue.end-cue.start)*.24,kind===8?430:kind===3?140:205);
    const strong=age>=edge && left>edge;
    b._renderNextAt=Math.min(b._renderNextAt,age<edge?cue.start+edge:strong?cue.end-edge:cue.end);
    if(!turn && (kind===4 || (walk && kind!==3)))return 0;
    const step=walk && kind!==3?4:kind;
    return 1+home+8*(turn+1)+24*(hand>0?1:0)+48*(strong?1:0)+96*step;
  }
  // Stamp only on a rig-cache miss. A rear-facing palm and anything in it
  // stay behind the torso. Carry the object at the wrist through both poses.
  function inHand(g,pose,x,y,side){
    g.save();g.translate(Math.round(x),Math.round(y));g.scale(side,1);
    if(pose===12){
      g.translate(-2,3);
      g.fillStyle='#121a24';g.fillRect(-3,-8,8,9);g.fillRect(-5,-6,3,5);
      g.fillStyle='#536470';g.fillRect(-2,-7,6,6);
      g.fillStyle='#a2b3b8';g.fillRect(0,-6,3,5);g.fillStyle='#d78648';g.fillRect(-2,-4,6,2);
      g.fillStyle='#efe1bc';g.fillRect(-2,-7,6,1);
    }else{
      g.translate(-1,1);g.rotate(-.12);
      g.fillStyle='#172029';g.fillRect(-6,-6,13,7);
      g.fillStyle='#995235';g.fillRect(-5,-5,11,5);
      g.fillStyle='#b49f7d';g.fillRect(-5,-6,5,4);g.fillRect(1,-6,5,4);
      g.fillStyle='#75634a';g.fillRect(-4,-4,3,1);g.fillRect(2,-4,3,1);
    }
    g.restore();
  }
  function drawRig(g,frame,rig,set,b){
    // Keep the compact trims in storage. Only an active pose uses joint
    // space. Sample through the original crop, retaining the foot anchor.
    const box=DeckSuits.rigBox, crop=DeckSuits.geometry(frame);
    const ox=box.x-crop.x, oy=box.y-crop.y;
    const joints=rigLandmarks[set], v=rig-1, dir=v%8, turn=Math.floor(v/8)%3-1;
    const hand=(Math.floor(v/24)%2)?1:-1;
    const full=Math.floor(v/48)%2, pose=Math.floor(v/96);
    const kind=pose===12?6:pose===13?7:pose;
    const sitting=b.sitting, walking=b.state==='walk', side=dir===0?1:dir===4?-1:0;
    const neck=sitting?joints.sitting:joints.standing, i=sitting?dir:dir*2;
    const nx=neck[i], ny=neck[i+1];
    if(ny==null){g.drawImage(frame,-ox,-oy);return;}
    // Turn at the collar. On a walk keep the original leg/arm timing. Helmet
    // donors always use the same actor's palette, never a neighbour's lighting.
    let target=(dir+turn+8)%8;
    if(!turn && kind===10 && full)target=(dir+hand+8)%8;
    const turnHead=target!==dir;
    const donor=turnHead && !joints.slim && DeckSuits.resolve(set+'.rot.'+clockDirs[target],set,b.color)?.[0];
    const amount=full?1:.48;
    const bow=kind===3||kind===6||kind===7||kind===9;
    const dips=bow?(full?3:1):kind===2||kind===5||kind===8?(full?2:1):0;
    const lean=walking?0:Math.round(amount*(kind===5?hand*2:kind===8?-side*2:side*(kind===9||kind===11||kind===7?3:kind===1?2:0)));
    const slump=sitting&&kind===8?(full?3:1):0;
    const hinge=sitting?ny+24:65;
    const shift=lean||slump;
    if(shift) {
      // Pivot the upper body at the hips. The contact patch never moves.
      g.save();g.translate(0,hinge);g.transform(1,0,-lean/(hinge-ny),1-slump/(hinge-ny),0,0);g.translate(0,-hinge);
    }
    g.drawImage(frame,ox,ny+oy,56,hinge-ny,0,ny,56,hinge-ny);
    if(!walking&&!sitting&&(kind===1||kind===6||kind===7)){
      // The near arm folds at the elbow. Leave a far sleeve behind the
      // torso in profile. The standing shoulder is the fixed joint.
      if(side){
        const ex=joints.slim?(side>0?29:26):(side>0?31:25),ey=set==='approved_alien'?46:44;
        const bend=pose===12?2.25:kind===6?1.97:kind===7?1.59:1.22;
        g.save();g.translate(ex,ey);g.rotate(-side*bend*amount);
        // Slim profiles show the resting arm. Hinge the far arm behind
        // the chest using the clean forearm from this suit's front view.
        const sleeve=joints.slim && DeckSuits.resolve(set+'.rot.south',set,b.color)?.[0];
        if(sleeve){
          g.globalCompositeOperation='destination-over';
          const source=DeckSuits.geometry(sleeve);
          g.drawImage(sleeve,36+box.x-source.x,ey-3+box.y-source.y,8,19,-4,-3,8,19);
        }else g.drawImage(frame,ex-5+ox,ey-3+oy,10,17,-5,-3,10,17);
        g.restore();
        if(pose>=12)inHand(g,pose,ex+side*12*Math.sin(bend*amount),ey+12*Math.cos(bend*amount),side);
      }else if(dir===2 || dir===6){
        const arm=dir===6?-hand:hand;
        const ex=arm>0?(joints.slim?39:41):15, ey=set==='approved_alien'?46:44;
        const x=arm>0?(joints.slim?36:38):(joints.slim?8:6);
        const end=joints.slim?61:65;
        g.clearRect(x,ey,12,end-ey);
        g.save();g.translate(ex,ey);
        const angle=kind===6?2.53:kind===7?1.98:1.08;
        g.rotate(arm*amount*(dir===6?1.36:angle));
        if(dir===6)g.globalCompositeOperation='destination-over';
        g.drawImage(frame,x+ox,ey-3+oy,12,end-ey+3,x-ex,-3,12,end-ey+3);g.restore();
        if(pose>=12&&dir===2)inHand(g,pose,ex-arm*12*Math.sin(angle*amount),ey+12*Math.cos(angle*amount),-arm);
      }
    }
    if(shift)g.restore();
    // Boots slide forward a fraction as the knees relax into the cushion.
    g.drawImage(frame,ox,hinge+oy,56,92-hinge,0,hinge,56,92-hinge+slump);
    const sx=donor?joints.standing[target*2]:nx,sy=donor?joints.standing[target*2+1]:ny;
    const dx=nx+lean-sx, dy=ny+slump-sy+dips;
    // Featureless faces incline in place, retaining their own silhouette.
    const incline=joints.slim&&turnHead ? (target===(dir+1)%8?1:-1)*(dir>=4?-1:1)*.12*amount : 0;
    if(side&&bow||incline){
      g.save();g.translate(nx+lean,ny+slump);g.rotate(incline+(side&&bow?side*(full?.16:.07):0));g.translate(-nx-lean,-ny-slump);
    }
    const head=donor?DeckSuits.geometry(donor):crop;
    g.drawImage(donor||frame,box.x-head.x,box.y-head.y,56,sy+1,dx,dy,56,sy+1);
    if(side&&bow||incline)g.restore();
  }

  function lightFrame(frame, light, nowMs, rig=0, set, b) {
    if (!light&&!rig) return frame;
    let id = frameIds.get(frame);
    if (!id) { id = nextFrameId++; frameIds.set(frame, id); }
    const key = id + '|' + (light?light.key:'none') + (rig?'|'+rig:'');
    const hit = bodyLights.get(key);
    if (hit) {
      if (lightLive(hit)) { bodyLights.delete(key); bodyLights.set(key, hit); return hit; }
      dropBodyLight(key, hit);
    }
    const trial = probation.get(key);
    if (trial) {
      probation.delete(key);
      const kept = trial.c;
      if (!lightLive(kept)) { probationCost -= trial.cost; releaseBodyLight(kept); }
      else if (!(nowMs - trial.at >= BODY_LIGHT_PROMOTE_MS)) { probation.set(key, trial); return kept; }
      else {   // still in use long after its build: this pair is worth keeping
        probationCost -= trial.cost;
        bodyLights.set(key, kept); bodyLightPixels += kept.width * kept.height;
        while (bodyLights.size > 1 && (bodyLights.size > BODY_LIGHT_LIMIT || bodyLightPixels > BODY_LIGHT_PIXELS)) {
          const oldest = bodyLights.keys().next().value;
          dropBodyLight(oldest, bodyLights.get(oldest));
        }
        return kept;
      }
    }
    let canvas;
    try {
      const size = rig ? DeckSuits.rigBox : frame;
      const w = size.width | 0, h = size.height | 0;
      if (!w || !h || w * h > 262144) return frame;
      canvas = lightPool.pop();
      if (canvas) bodyLightRecycled++; else canvas = watchLight(document.createElement('canvas'));
      canvas.width = w; canvas.height = h;   // also clears a recycled bitmap and resets its state
      const g = canvas.getContext('2d');
      if (!g || (g.isContextLost && g.isContextLost())) { releaseBodyLight(canvas); return frame; }
      if(rig)drawRig(g,frame,rig,set,b);else g.drawImage(frame, 0, 0);
      if(light){
      const suit = deckSuits && DeckSuits.litHull && DeckSuits.trimmed(frame);
      const cx = w / 2, cy = h * 0.43, reach = Math.max(w, h) * 0.43;
      const ramp = g.createLinearGradient(cx - light.dx * reach, cy - light.dy * reach,
        cx + light.dx * reach, cy + light.dy * reach);
      ramp.addColorStop(0, 'rgba(12,20,34,' + (0.17 * light.strength) + ')');
      ramp.addColorStop(0.48, 'rgba(12,20,34,0)');
      ramp.addColorStop(1, 'rgba(' + light.color.join(',') + ',' + ((suit ? .13 : .24) * light.strength) + ')');
      // source-atop retains the master's alpha exactly, including its antialiased silhouette.
      g.globalCompositeOperation = 'source-atop'; g.fillStyle = ramp; g.fillRect(0, 0, w, h);
      if (!bodyLightScratch) bodyLightScratch = document.createElement('canvas');
      if (bodyLightScratch.width !== w) bodyLightScratch.width = w;
      if (bodyLightScratch.height !== h) bodyLightScratch.height = h;
      const edge = bodyLightScratch.getContext('2d');
      if (edge && !(edge.isContextLost && edge.isContextLost())) {
        edge.globalCompositeOperation = 'source-over';
        edge.clearRect(0,0,w,h);
        edge.drawImage(rig?canvas:frame, 0, 0);
        edge.globalCompositeOperation = 'destination-out';
        const rim = suit ? 3.2 : deckSuits ? 2.3 : 1.6;
        edge.drawImage(rig?canvas:frame, -light.dx * rim, -light.dy * rim);
        edge.globalCompositeOperation = 'source-in';
        // Only the reflecting edge picks up the white core of the fixture.
        const reflected = suit ? light.color.map(v=>Math.min(255,Math.round(70+v*.81))) : light.color;
        edge.fillStyle = 'rgb(' + reflected.join(',') + ')'; edge.fillRect(0, 0, w, h);
        g.globalAlpha = suit ? Math.min(.54,.87*light.strength) : (deckSuits ? 0.62 : 0.42)*light.strength; g.drawImage(bodyLightScratch, 0, 0);
      }
      g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
      }
      const cost = deckSuits && DeckSuits.trimmed(frame) && w*h <= 8192 ? 0.5 : 1;
      probation.set(key, { c: canvas, at: +nowMs || 0, cost });
      bodyLightBuilds++; probationCost += cost;
      // the ring's oldest pair was drawn BODY_LIGHT_PROBATION builds ago — long after any body used it this frame
      while (probationCost > BODY_LIGHT_PROBATION) {
        const oldest = probation.keys().next().value, slot = probation.get(oldest), c = slot.c;
        probationCost -= slot.cost;
        probation.delete(oldest);
        if (lightPool.length < BODY_LIGHT_POOL) lightPool.push(c); else releaseBodyLight(c);
      }
      return canvas;
    } catch (e) {
      if (canvas) releaseBodyLight(canvas);
      return frame;  // unsupported/lost offscreen context must never hide a real crew body
    }
  }
  function bodyAppearanceStats() {
    return { cachedFrames: bodyLights.size + probation.size, kept: bodyLights.size, probation: probation.size, limit: BODY_LIGHT_LIMIT,
      builds: bodyLightBuilds, recycled: bodyLightRecycled, pixels: bodyLightPixels, pixelLimit: BODY_LIGHT_PIXELS };
  }

  /* ---------- deck contact and directional body shadow ----------
     A broad, faint penumbra reaches south-east under the north-west key. Its
     centre converges on the feet as it darkens, rather than drawing concentric
     bullseye bands. A separate compact contact core gives the body weight.
     Fixed rings avoid gradients/canvases allocated for every walking frame.
     Lift fades the contact faster than the cast shadow; seated bodies use the
     same path with their existing reduced opacity and footprint. Coloured
     activity spill remains diffuse and never acquires a dark contact core. */
  const SHADOW_RINGS = Array.from({ length: 12 }, (_, i) => {
    const t = i / 11;
    return [1 - t * 0.82, 0.016 + t * 0.043];
  });
  const SHADOW_SQUASH = 0.38;
  function groundShadow(ctx, cx, cy, rx, opts) {
    const o = opts || {};
    const lift = Math.max(0, o.lift || 0);
    const k = 1 - Math.min(0.5, lift * 0.14);
    const spread = rx * k * (o.spread || 1);
    if (!(spread > 0.5)) return;
    const a0 = ctx.globalAlpha, ink = ctx.fillStyle;
    const fade = k * (o.alpha != null ? o.alpha : 1);
    ctx.fillStyle = o.color || '#080d19';
    try {
      for (const [radius, alpha] of SHADOW_RINGS) {
        const reach = o.color ? 0.08 : 0.48 * radius * radius;
        ctx.globalAlpha = a0 * alpha * fade * (o.color ? 1.2 : 1);
        ctx.beginPath();
        ctx.ellipse(cx + spread * reach * (o.direction ? o.direction.x : 1),
          cy + spread * reach * (o.direction ? o.direction.y : 0.62),
          spread * radius * (o.color ? 1 : 1.14), spread * radius * SHADOW_SQUASH,
          o.color ? 0 : 0.18, 0, Math.PI * 2);
        ctx.fill();
      }
      if (!o.color) {
        // Tight occlusion under the boots, anchored to the deck through idle bob.
        ctx.globalAlpha = a0 * 0.20 * fade * k;
        ctx.beginPath();
        ctx.ellipse(cx, cy, spread * 0.42, spread * 0.115, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    } finally { ctx.globalAlpha = a0; ctx.fillStyle = ink; }
  }

  /* pick best available animation key for a body state */
  function pick(set, names, dir) {
    for (const n of names) {
      const exact = set + '.' + n + '.' + dir;
      if (frames[exact]) return exact;
    }
    // fall back to any direction of first available name, then south rot
    for (const n of names) {
      for (const d of ['south', 'east', 'west', 'north']) {
        const k = set + '.' + n + '.' + d;
        if (frames[k]) return k;
      }
    }
    return frames[set + '.rot.south'] ? set + '.rot.south' : null;
  }

  /* ---------- 8-direction render facing ----------
     world.js keeps game-logic facing 4-valued (`b.dir`) — glance/sit/OPP/social all speak that
     vocabulary and must keep doing so. Smooth turning is a RENDER concern, so it lives here:
     each body carries a render-side facing angle that slews toward what the game wants (the
     continuous walk heading `b.faceA` while walking, the bucketed `dir` otherwise) at the SAME
     rate stepGait turns a walking body, then buckets into EIGHT sectors with hysteresis. A body
     turning 180° therefore walks its pose through the diagonal in ~2 steps instead of teleporting
     it, and a body that stops on a diagonal eases to its cardinal instead of popping.
     Sets that don't ship diagonal frames are untouched: pick8 falls straight back to the old
     4-dir pick on `b.dir`, so this is a no-op for every skin until its diagonals exist. */
  const DIR8_A = {
    east: 0, 'south-east': Math.PI / 4, south: Math.PI / 2, 'south-west': 3 * Math.PI / 4,
    west: Math.PI, 'north-west': -3 * Math.PI / 4, north: -Math.PI / 2, 'north-east': -Math.PI / 4
  };
  /* A turn has WEIGHT. The first pass slewed the facing at a flat rate, which is exactly a
     turntable: the pose rotated at constant angular speed and the body appeared to slide around
     its own axis ("it just perfectly spins" — Andrew, 2026-08-01). Two things fix that, and
     neither needs new art:
       1. the facing ACCELERATES and BRAKES. `_rW` is angular velocity, ramped by TURN_ACCEL and
          capped by the sqrt term so it arrives at the target with zero speed instead of stopping
          dead. Same shape as the linear speed easing stepGait already does.
       2. the feet keep the score. `_turnAng` accumulates radians actually swept, and drawBody
          spends it on WALK frames, so a pivoting body steps its legs around instead of holding a
          frozen idle pose while the sprite rotates underneath it. */
  const TURN_MAX = 9;            // rad/s ceiling — below the old flat 12 so the turn is legible
  const TURN_ACCEL = 55;         // rad/s²: spins up in ~160ms and brakes into the target
  const TURN_STEP_W = 1.2;       // rad/s a standing body must exceed before its feet shuffle
  const TURN_STEP_FRAMES = 4 / Math.PI;   // walk frames per radian swept ≈ 2 frames per 90° pivot
  const DIR8_HYST = 0.10;        // rad a sector holds past its boundary (sectors are π/8 half-width)
  const POSE_FADE_MS = 110;      // outgoing pose dissolves under the incoming one (drawBody)
  const WALK_FACE_TRUST = 0.9;   // rad: walking art follows the eased facing unless displacement disagrees by more
  const ang = a => Math.atan2(Math.sin(a), Math.cos(a));
  function renderDir8(b, dir, glancing, nowMs) {
    // while walking (and not glancing) follow the true continuous heading; otherwise the game dir
    // Arcing bodies travel ALONG their eased facing, so faceA is the smooth truth; raw displacement carries
    // every separation nudge and flipped the 8-way pose back and forth within a frame or two. Displacement
    // still wins when the two genuinely disagree (a shove, a chord step) so art never walks backwards.
    // A displacement that matches the step the gait itself chose (b._travelHeading) is not evidence against
    // the facing: that is a slow chord step while the body is still turning (the first steps of a U-turn).
    const moved = b._resolvedTravelHeading, faced = b.faceA, own = b._travelHeading;
    const shoved = moved != null && (own == null || Math.abs(ang(moved - own)) > 0.5);
    const travel = moved == null ? faced : faced == null || shoved && Math.abs(ang(moved - faced)) > WALK_FACE_TRUST ? moved : faced;
    const want = (!glancing && b.state === 'walk' && travel != null) ? ang(travel) : DIR8_A[dir];
    if (want == null) return dir;
    const dt = Math.max(0, Math.min(100, nowMs - (b._rAt || 0)));   // clamp: first frame / tab-restore must not spin
    b._rAt = nowMs;
    if (b._rA == null) { b._rA = want; b._rW = 0; b._turnAng = 0; }  // new body: snap, no tween
    else if (b.state === 'walk' && !glancing) {
      // Locomotion already eases facing; a second lag draws a backwards-moving body.
      b._rA=want;b._rW=0;
    } else {
      const turn = ang(want - b._rA), remain = Math.abs(turn);
      const s = dt / 1000;
      // brake so the facing ARRIVES at rest: v = sqrt(2·a·s) is the fastest it can still stop in time
      const target = Math.min(TURN_MAX, Math.sqrt(2 * TURN_ACCEL * remain));
      const cur = b._rW || 0;
      b._rW = cur < target ? Math.min(target, cur + TURN_ACCEL * s)
                           : Math.max(target, cur - TURN_ACCEL * s);
      const swept = Math.min(remain, b._rW * s);
      b._rA = ang(b._rA + Math.sign(turn) * swept);
      b._turnAng = (b._turnAng || 0) + swept;
    }
    const cur = b._rD8;
    // Walking holds its sector past the boundary too: an arcing body sweeps through every sector once,
    // and separation nudges near a 22.5° edge used to flip the pose back and forth frame to frame.
    if (cur && DIR8_A[cur] != null && Math.abs(ang(b._rA - DIR8_A[cur])) < Math.PI / 8 + DIR8_HYST) return cur;
    let best = dir, bd = Infinity;
    for (const d in DIR8_A) {
      const t = Math.abs(ang(b._rA - DIR8_A[d]));
      if (t < bd) { bd = t; best = d; }
    }
    return (b._rD8 = best);
  }
  /* prefer the 8-bucket direction when the set ships it, else the exact old 4-dir path */
  function pick8(set, names, dir8, dir) {
    if (dir8 !== dir) {
      for (const n of names) {
        const k = set + '.' + n + '.' + dir8;
        if (frames[k]) return k;
      }
    }
    return pick(set, names, dir);
  }

  /* one walk in-between: drawing a crossfaded into drawing c by t, composed in PREMULTIPLIED space
     ('lighter' adds a·(1-t) + c·t) so pixels both drawings cover stay fully opaque mid-blend. Two
     plain alpha draws over the floor would let the floor show through the body at t = 0.5.
     A RING of scratch canvases, not one (2026-11-22, Andrew: "Starnet feels quite slow"). With ONE shared canvas every
     walker overwrote the bitmap the stage had just been handed for the walker before it, while the stage's own frame
     still referenced it: Chromium copies the texture on write, so each in-between cost ~280 us (measured on his real
     station: 640 draws/s, ~18% of a core, the single costliest call in the frame) against ~16 us for a canvas drawn
     once and then sampled. Each in-between now takes the next canvas of the ring, so none is redrawn while a frame
     that sampled it is in flight; a ring smaller than one frame's walkers would only cost the copy again, never a
     wrong picture. drawBody still draws it out synchronously. */
  const TWEEN_RING = 48;
  const tweenRing = [];
  let tweenAt = 0;
  function tweenFrame(a, c, t) {
    const w = Math.max(a.width, c.width) | 0, h = Math.max(a.height, c.height) | 0;
    tweenAt = (tweenAt + 1) % TWEEN_RING;
    let tweenCanvas = tweenRing[tweenAt];
    if (!tweenCanvas) tweenCanvas = tweenRing[tweenAt] = document.createElement('canvas');
    if (tweenCanvas.width !== w || tweenCanvas.height !== h) { tweenCanvas.width = w; tweenCanvas.height = h; }
    const g = tweenCanvas.getContext('2d');
    if (!g || (g.isContextLost && g.isContextLost())) return t < 0.5 ? a : c;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    g.clearRect(0, 0, w, h);
    g.globalAlpha = 1 - t; g.drawImage(a, 0, 0);
    g.globalCompositeOperation = 'lighter'; g.globalAlpha = t; g.drawImage(c, 0, 0);
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
    return tweenCanvas;
  }

  /* STRAINED DETAIL (2026-10-10, "1 frame per hour — can't navigate"). On a weak or GPU-less machine a big crew
     costs the floor 80+ ms a draw and the frame budget parks it at its 5 fps floor; every pan and zoom then lands
     five times a second. Per body, the cost is the extra passes, not the drawing: the walk in-between (two lit
     frames composed through one shared scratch canvas), the pose dissolve (a second body) and the local light
     (a re-lit copy of every frame). A/B on a 26-agent station at CPU×4: dropping them cut the floor draw ~2.5×.
     world.js turns this on only for a draw whose pacer says the floor can't hold its budget; while it is on,
     a body draws its plain master — same pose, same frame, same anchor — and a healthy machine never sees it. */
  let strained = false;
  function setStrained(on) { strained = !!on; }

  function stampBody(ctx, img, x, y, w, h, cut) {
    if (cut) {
      const dx = w * (cut.x / cut.size), dy = h * (cut.y / cut.size);
      ctx.drawImage(img, x + dx, y + dy, w - dx * 2, h - dy * 2);
    } else ctx.drawImage(img, x, y, w, h);
  }

  /* main draw: foot-anchored at (x, y) */
  function drawBody(ctx, b, nowMs, appearance) {
    const reduced = !!(appearance && appearance.reducedMotion);
    const light = strained ? null : bodyLight(appearance && appearance.light);
    const set = setForBody(b);
    if (!loadedSets.has(set)) { loadSet(set); return null; }
    if (deckSuits && !setJobs[set]) loadSet(set); // a primed portrait is now on the floor
    // Crossfade poses only within one appearance. Never dissolve a previous
    // skin or its different-size master over the newly equipped one.
    if (deckSuits && (b._deckSet !== set || b._deckColor !== b.color)) {
      b._deckSet = set;
      b._deckColor = b.color;
      b._poseFade = b._poseLast = null;
    }
    const act=deckSuits && b._acting;
    const cueActive=act && !reduced && nowMs>=act.start && nowMs<act.end &&
      !b.working && !b._addressed && !b.lying && !b.noShadow && b.goal!=='sleep' && b.goal!=='awaiting' &&
      (b.state!=='walk'||act.kind==='look'||act.kind==='nod');
    const articulated=cueActive && rigLandmarks[set];
    // Turn away from the machine to sip or read. Other gestures
    // use the collar where available. Never steer a walk or rotate a seat.
    const attend = cueActive && !b.sitting && !b.seated && b.state!=='walk' &&
      ((!articulated && (act.kind==='look' || act.duet)) || act.kind==='sip' || act.kind==='read') && act.dir && frames[set+'.rot.'+act.dir] && act.dir;
    const glancing = !articulated && b.state !== 'walk' && b.glance && b.glance.until > nowMs;   // brief look-up: overrides facing & typing
    const meeting = b.meet && b.meet.until > nowMs;        // hallway chat: stand still, face partner
    const dir = glancing ? b.glance.dir : (b.dir || 'south');
    // per-agent animation offset. Prefer the FLOAT `aph`: `phase` is an integer (world.js needs it as a
    // PHASES[] index for the mood engine), and a whole-frame offset ticks every body's cycle on the same
    // 100ms boundaries — the crew animated in lockstep. Bodies without `aph` (dossier portrait) fall back.
    const aph = (b.aph != null ? b.aph : (b.phase || 0));
    // 8-sector render facing — only locomotion + standing poses use it; seated/desk states keep
    // the plain 4-dir vocabulary (their frames are cardinal-only and their facing is furniture-set)
    const dir8 = renderDir8(b, deckSuits && !reduced && !glancing && (attend || b.social?.stance) || dir, glancing, nowMs);
    let key = null, fps = 8, bob = 0, turnStep = false;

    if (meeting) {
      key = pick8(set, ['rot'], dir8, dir); fps = 4;
    } else if (b.state === 'walk') {
      key = pick8(set, b._strideBlocked ? ['rot'] : ['walk'], dir8, dir); fps = 10;
      // Four-direction artwork must choose its closest AVAILABLE facing from actual travel.
      // Falling back to b.dir on a diagonal can select the wrong side of the quadrant.
      if (!b._strideBlocked && b._resolvedTravelHeading != null
          && (!frames[set + '.walk.' + dir8] || !frames[set + '.walk.north-east'])) {
        let nearest = Infinity;
        for (const [facing, angle] of Object.entries(DIR8_A)) {
          const candidate = set + '.walk.' + facing;
          const error = Math.abs(ang(angle - b._resolvedTravelHeading));
          if (frames[candidate] && error < nearest) { nearest = error; key = candidate; }
        }
      }
    } else if (b.working && !glancing) {
      // Typing art is north-only on some skins: prefer a correctly facing sit/stand over a reversed worker.
      key = pick(set, b.sitting ? ['type', 'sit', 'rot'] : ['rot'], dir); fps = 6;
    } else if (b.state === 'social' && b.sitting) {
      // can in hand reads best from the front; otherwise face what you came for
      key = b.hasCan ? (pick(set, ['drink', 'sit'], 'south')) : pick(set, ['sit'], dir); fps = 6;
    } else if (b.sitting) {
      key = pick(set, ['sit', 'rot'], dir); fps = 4;
    } else if (b.speaking) {
      // Keep the feet planted. No whole-body hop as a substitute for missing mouth art.
      key = pick8(set, ['talk','rot'], dir8, dir); fps = 6;
      bob = 0;
    } else {
      key = pick8(set, ['rot'], dir8, dir);
      bob = Math.sin(nowMs / 600 + aph) * 0.7;
      // PIVOT STEP. A standing body that changes facing used to hold a frozen idle pose while the
      // sprite rotated under it — the "it just slides round" read. Nobody turns like that; you
      // shuffle your feet. While the facing is actively sweeping, borrow the set's WALK frames and
      // spend the swept ANGLE on them, so the legs step the body around. Angle-phased, not
      // clock-phased, so the shuffle stops dead the instant the turn does.
      // NOT while glancing: a glance is a ~380ms look toward something, i.e. a HEAD turn. Letting
      // it drive the legs made a body take a full stride to look sideways and step back again.
      // The facing still eases round; only the footwork is suppressed.
      if (!isReviewSet(set) && !glancing && (b._rW || 0) > TURN_STEP_W) {
        const wk = pick8(set, ['walk'], dir8, dir);
        if (wk) { key = wk; turnStep = true; bob *= 0.35; }
      }
    }

    // life-like idle gesture: a standing body occasionally plays its set's one-shot `gesture`
    // track (stretch / arm movement) ONCE through, then returns to the rot pose. Staggered per
    // agent like the blink so the crew never moves in unison. The index is derived from the
    // window's own progress (fixedIdx), NOT the free-running clock — a clock index would enter
    // the animation mid-cycle. Sets without a gesture track skip this entirely.
    /* This track is a STRETCH. It is fired here, on its own slow ambient clock, and nowhere else:
       an attempt to reuse it on demand (reaching for a prop, working an arcade cabinet, waving)
       was removed 2026-08-08 because a stretch played at those moments reads as a glitch. New
       meanings need new frames, not this one re-labelled. */
    let fixedIdx = null, clockNext = Infinity;   // clockNext: the next time this body's drawn frame changes on the clock alone (see _renderNextAt)
    if (!reduced && key && key.indexOf('.rot.') !== -1 && b.state !== 'walk'
        && !b.working && !b.sitting && !b.speaking && !meeting && !glancing) {
      // EXACT direction only — never fall back to another facing. Most sets ship the stretch
      // on the 4 cardinals alone (the diagonals would cost 4 more generations each and are
      // unreachable in practice: a body that stops walking leaves its diagonal within ~50ms
      // and holds a cardinal while idle, and only an idle body stretches). Falling back would
      // snap the body 45° for the length of the stretch — the exact class of pop this pass
      // was built to remove.
      const kd = key.slice(key.lastIndexOf('.') + 1);
      const gk = frames[set + '.gesture.' + kd] ? set + '.gesture.' + kd : null;
      if (gk) {
        const GFPS = 8, glen = frames[gk].length, gdur = glen * (1000 / GFPS);
        // a stretch is a RARE beat (Andrew, 2026-07-31): once every ~90 minutes per body,
        // not an every-cycle tic. Each body's fire-point is spread uniformly across the
        // period via its float phase, so the crew never stretches in unison — and a fresh
        // boot still sees SOMEONE stretch early rather than everyone at minute 90.
        const GESTURE_PERIOD = 5400000;
        const gph = Math.abs(aph) % (2 * Math.PI) / (2 * Math.PI);
        const gt = (nowMs + gph * GESTURE_PERIOD) % GESTURE_PERIOD;
        if (gt < gdur) {
          key = gk; fixedIdx = Math.min(glen - 1, Math.floor(gt / (1000 / GFPS)));
          bob = 0;   // the frames carry the motion; bobbing on top reads as jitter
          clockNext = nowMs + (1000 / GFPS) - (gt % (1000 / GFPS));   // the stretch's next frame (or its end)
        } else clockNext = nowMs + (GESTURE_PERIOD - gt);           // the next stretch begins
      }
    }

    // life-like idle blink: while standing on a 'rot' pose, briefly shut the eyes.
    // staggered per-agent via b.phase so the crew doesn't blink in unison.
    // keyed off the RESOLVED key's own direction (may be a diagonal): swapping to a cardinal
    // blink frame under a diagonal pose would snap the head 45° for the blink's 130ms.
    if (!reduced && key && key.indexOf('.rot.') !== -1 && b.state !== 'walk') {
      const bk = set + '.blink.' + key.slice(key.lastIndexOf('.') + 1);
      if (frames[bk]) {
        const bt = (nowMs + aph * 900) % 3300;
        if (bt < 130) key = bk;
        clockNext = Math.min(clockNext, nowMs + (bt < 130 ? 130 - bt : 3300 - bt));   // the eyes open / next shut
      }
    }
    if (!key) return null;
    // the pose this body is ACTUALLY being drawn in, recorded read-only for live verification
    // (dev/idlesoak.mjs asserts a waving body resolves to a `.gesture.` track). Nothing reads it
    // to make a decision — a rendering claim has to be provable from the render, not re-derived.
    b._pose = key;
    // Compare the selected artwork with post-collision displacement from this simulation tick.
    // Screen culling can skip draws for seconds, so inter-draw positions are not a heading sample.
    b._renderTravelError=key.includes('.walk.')&&b._resolvedTravelHeading!=null&&!b._strideBlocked
      ?Math.abs(ang(DIR8_A[key.split('.').at(-1)]-b._resolvedTravelHeading))*180/Math.PI:null;

    const fr = (deckSuits && DeckSuits.resolve(key, set, b.color)) || tintFrames(b.id, key);
    if (!fr || !fr.length) return null;
    // WALK advances on DISTANCE TRAVELLED (b.odo, world units — stepGait in world.js keeps it), not the wall
    // clock. A fixed-fps cycle made every body's feet skate, because pace is NOT fixed: crew temperament tilts
    // it 0.88-1.17x and the hero (34 u/s) outruns the crew (28 u/s), so one cycle length could never fit them all.
    //
    // The cycle DISTANCE is DERIVED per set, never hardcoded, so it stays correct for any skin without retuning:
    // stride length scales with the character's visible leg swing, divided by the number of walk frames
    // that set actually ships. Transparent master-image packing is excluded from the measurement.
    // Do NOT replace this with a constant units-per-frame: that silently over-spins short or oversized sets.
    // Every other state keeps the clock; those aren't locomotion.
    const sc = drawScaleFor(set);
    const stride = cycleUnitsFor(set, sc, fr[0].height) / fr.length;
    // Keep the angular cycle consistent as six-pose skins gain in-between frames.
    // Retired four/eight-frame sets retain their original cadence.
    const turnFrameScale = (set === 'ultron' || set === 'minion') ? 1 : fr.length / 6;
    const idx = fixedIdx != null ? fixedIdx
      // a pivoting body spends SWEPT ANGLE on the walk cycle, the same way a travelling one spends
      // distance — the feet are driven by what the body actually did, never by the clock
      : turnStep ? Math.floor((b._turnAng || 0) * TURN_STEP_FRAMES * turnFrameScale + aph)
      : (key.indexOf('.walk.') !== -1 && b.odo != null && stride > 0)
        ? Math.floor(b.odo / stride + aph)
        : Math.floor(nowMs / (1000 / fps) + aph);
    b._renderFrame = fr.length > 1 ? ((idx % fr.length) + fr.length) % fr.length : 0;
    // STILL PACER readout (world.js, 2026-10-21): when this body's drawn frame next changes on the CLOCK alone — the next frame
    // of a clock-driven track (sit, type, talk, a meeting), a blink edge, a stretch — so a still floor draws that vsync instead
    // of up to 33 ms later. Walk and pivot frames follow distance and angle, and read as motion there already. Never drawn from.
    if (fixedIdx == null && !turnStep && fr.length > 1 && !(key.indexOf('.walk.') !== -1 && b.odo != null && stride > 0)) {
      const q = nowMs / (1000 / fps) + aph;
      clockNext = Math.min(clockNext, nowMs + (Math.floor(q) + 1 - q) * (1000 / fps));
    }
    b._renderNextAt = clockNext;
    const f = fr.length > 1 ? fr[((idx % fr.length) + fr.length) % fr.length] : fr[0];
    // WALK IN-BETWEENS (2026-09-22, Andrew: "smooth out the walking frames"). An eight-drawing cycle
    // cut from one drawing to the next 14-26 times a second, and every cut read as a visible step.
    // The phase driving it is continuous (distance or swept angle), so the pose at phase k+frac is
    // drawn as drawing k crossfaded into drawing k+1, eased so each authored drawing still holds
    // crisp around its own phase. Only neighbouring drawings of ONE cycle blend, the body's position
    // is untouched (nothing floats), and reduced motion keeps the hard cuts.
    const phase = fixedIdx != null || reduced || fr.length < 2 || key.indexOf('.walk.') === -1 ? null
      : turnStep ? (b._turnAng || 0) * TURN_STEP_FRAMES * turnFrameScale + aph
      : (b.odo != null && stride > 0) ? b.odo / stride + aph : null;
    const frac = phase == null ? 0 : phase - Math.floor(phase);
    const tween = frac * frac * (3 - 2 * frac);
    const fNext = !strained && tween > 0.02 ? fr[(b._renderFrame + 1) % fr.length] : null;
    b._renderWalkTween = fNext ? +tween.toFixed(3) : null;
    // footprint = native master × per-set scale → identical on-floor size as before, but f is now the
    // full-resolution master. Draw it DOWN to that size with smoothing ON so the detail survives (and
    // stays sharp if the camera zooms in, since it resamples straight from the 92px master each frame).
    const cut = deckSuits && DeckSuits.geometry(f);
    const rig=articulated && cut ? selectAct(b,act,nowMs,key.slice(key.lastIndexOf('.')+1),b.state==='walk') : 0;
    if(deckSuits)b._rig=rig;
    // Preserve the virtual master for overlays, foot planting, phone poses and seat clips.
    const dw = (cut ? cut.size : f.width) * sc, dh = (cut ? cut.size : f.height) * sc;   // `sc` resolved above (the stride derivation needs it)
    // SUB-UNIT positioning. This used to be Math.round() on the raw world coordinate — i.e. a snap to integer
    // WORLD units. But the camera scales 0.5-6x (default 2), so one unit of rounding landed as a 2-6 DEVICE-pixel
    // jump, and at 34 u/s (~0.57 units per frame) the body held still for ~2 frames and then hopped a whole unit.
    // That was the loudest "sprites aren't smooth" artefact, in every direction, independent of turning. Note the
    // camera's own panX/panY were never rounded, so the world was already sub-pixel while the body alone snapped.
    // We round to the nearest DEVICE pixel instead: still crisply pixel-aligned (no resample blur at rest), but
    // sub-unit in world space, so motion is continuous. Do NOT put Math.round back on the world coordinate.
    const _m = ctx.getTransform ? ctx.getTransform() : null;
    const zs = (_m && _m.a > 0) ? _m.a : 1;
    const snap = v => Math.round(v * zs) / zs;
    const x = snap(b.px - dw / 2);
    // Keep the approved boots against the floor contact. The legacy three-world-pixel
    // lift separated an 18px body from its shadow by one sixth of its visible height.
    const sourceHeight = isReviewSet(set) ? 76 : DATA.SKINS[set]?.sourceStandingHeight;
    const GROUND_BITE = sourceHeight ? -0.25 : -3;
    b._renderStandingHeight = sourceHeight ? sourceHeight * sc : null;
    // SEAT LIFT: a body seated on a raised single-tile seat (stool/chair) draws its pixels this many px
    // higher so the hips land on the seat pad — world.js's planSeat measured it off the prop art. The
    // sort key and the ground shadow deliberately stay at b.py (the seat tile's floor line): only the
    // SPRITE rises, the shadow pool remains on the deck under the stool where light actually lands.
    // Gated on the RESOLVED track actually being a sit pose: a set with no sit frames (minionchar,
    // 2026-08-10) falls back to rot/stand, and lifting a STANDING body onto the pad reads as levitation.
    const workstationLift = (isReviewSet(set) || (deckSuits && sourceHeight)) && b.sitting && !b.seated && (b.working || b.goal === 'work') ? 7 : 0;
    const seatLift = b.sitting && /\.(sit|type)\./.test(key) ? (b.seatLift || workstationLift) : 0;
    // perched: anchor by THIS sit frame's own bottom padding (getTrackPad), not the standing footPad —
    // sets whose sit master carries extra empty rows below the tucked legs (skeleton) otherwise float.
    // Walking masters have slightly different packing below their boots. A set-wide idle
    // pad made those differences into floor penetration and floating during the cycle.
    const walking = key.includes('.walk.') && !turnStep;
    // an in-between's boots sit between its two drawings' boots, so its foot line does too
    const framePad = fNext ? getFramePad(f) + (getFramePad(fNext) - getFramePad(f)) * tween : getFramePad(f);
    // Standing turns can shift the sole by a row between directions. Use the
    // already measured feet on the deck. Keep a fixed perch within a seat cycle.
    const pad = (walking || (cut && !b.sitting) ? framePad : seatLift ? getTrackPad(key) : getFootPad(set)) * sc;
    // Quiet standing breath changes the torso's height by less than a quarter world unit while
    // its measured foot line stays fixed. Existing walk/pivot, furniture, sleep, talk and gesture
    // tracks own their motion. Portraits keep their established framing. Omitting appearance
    // preserves the original three-argument renderer until the caller opts into local lighting.
    const planted = !!appearance && !b.noShadow && !b.seated && !b.sitting && !b.sleeping
      && b.state !== 'sleep' && b.state !== 'walk' && !b.working && (!b.speaking || isReviewSet(set))
      && !meeting && !glancing && !turnStep && (key.indexOf('.rot.') !== -1 || key.indexOf('.blink.') !== -1 || key.indexOf('.talk.') !== -1);
    if (reduced || planted) bob = 0;
    const motionDt=Math.max(0,Math.min(100,nowMs-(b._speechAt||nowMs)));b._speechAt=nowMs;
    const speechWant=b.speaking?1:0;
    b._speechEase=(b._speechEase||0)+(speechWant-(b._speechEase||0))*(1-Math.exp(-motionDt/180));
    // Uneven phrase accents and rests, never purported audio lip-sync. Deform about the planted feet.
    const accent=Math.max(0,Math.sin(nowMs/410+aph)*Math.sin(nowMs/970+aph*.7));
    const speech=planted&&!reduced&&!rig?(b._speechEase||0)*accent:0;
    b._renderSpeechAccent=speech;
    const breath = planted && !reduced ? Math.sin(nowMs / 1050 + aph) * 0.12 - speech*.18 : 0;
    // STILL PACER readouts (world.js, 2026-10-21), never drawn from. _renderLive: this body's drawn geometry moves on the clock
    // between frames — the idle bob (a standing body that is not planted, a glance; snapped to whole device px, and the shadow
    // under it lifts) or the speech accent while its ease can still show it (the accent rests flat between its lobes and rises
    // again on the clock, so it is judged by the ease, its ceiling: past 0.001, ~1.2 s after the line, the skew is under 0.002
    // device px at MAXZ). A body that moves is never drawn at the still pace. _renderDrift: the planted breath (and the accent's
    // dying tail) — a sub-pixel swell of the smooth-sampled drawn height, under 0.004 x zoom device px between two still
    // frames, which every still frame draws at its true phase, so it is not motion (review 10-21, option b); an overlay that
    // rounds to whole px over its head (a bubble, a nameplate) still is, and world.js reads this flag for that.
    b._renderLive = bob !== 0 || (planted && !reduced && (b._speechEase || 0) > 1e-3);
    b._renderDrift = breath !== 0 || speech !== 0;
    const breathScale = 1 + breath / Math.max(12, dh - pad);
    const drawHeight = dh * breathScale;
    const y = planted ? snap(b.py + GROUND_BITE - seatLift) - (dh - pad) * breathScale
      : snap(b.py - dh + GROUND_BITE + bob + pad - seatLift);
    // Report the rendered pixel boundary, including snapping and authored margins.
    b._renderGroundGap = b.py - (y + (dh - framePad * sc) * breathScale);
    b._renderCycleUnits = cycleUnitsFor(set, sc, f.height);
    // the pool's outer half-width, taken from the body's DRAWN footprint. Masters carry side
    // padding, so this lands well under dw/2 — a pool wider than the boots reads as a puddle.
    const shR = Math.max(4.5, dw * 0.21);
    // the contact shadow (and ULTRON's red spill) is a GROUND cue — skip it for off-floor renders
    // like the dossier portrait (b.noShadow), where there's no floor and it scales into a blocky bar.
    // NOTE: fed the RAW b.px/b.py, not the device-snapped ones. Snapping the pool while the body
    // itself is sub-unit would let the shadow tick a pixel while the feet slid smoothly over it.
    if (!b.noShadow) {
      const lift = Math.max(0, -bob);           // bob is +down; a negative bob has raised the body
      if (set === 'ultron') {
        // the station leader's menacing red spill — a wider, slower pulse beneath his own pool
        groundShadow(ctx, b.px, b.py, shR * 1.55, { lift, color: '#ff4a3d', alpha: reduced ? 0.55 : 0.55 + 0.25 * Math.sin(nowMs / 400) });
      }
      // a perched body adds its seatLift to the shadow's lift: the pool tightens + fades the higher the
      // seat, instead of claiming full floor contact the raised feet don't have
      if (!(appearance && appearance.skipGroundShadow)) {
        const shadow = b.sitting ? { lift: lift + seatLift, alpha: 0.6, spread: 0.8 } : { lift };
        if (light) shadow.direction = { x: -light.dx, y: -light.dy * 0.62 };
        groundShadow(ctx, b.px, b.py, shR, shadow);
      }
    }
    const prevSmooth = ctx.imageSmoothingEnabled;
    const prevQuality = ctx.imageSmoothingQuality;
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
    try {
      if(speech){ctx.save();const foot=b.py+GROUND_BITE-seatLift;ctx.translate(0,foot);ctx.transform(1,0,speech*.009,1,0,0);ctx.translate(0,-foot);}
      // Rear-facing desk poses tuck their shins beneath the console. The chair
      // occludes the torso, but its open caster base must not reveal sprite boots.
      const tuckDeskFeet = b.sitting && !b.seated && (b.working || b.goal === 'work')
        && /\.(sit|type)\.north$/.test(key);
      if (tuckDeskFeet) {
        ctx.save();
        const floor = y + (dh - getFramePad(f) * sc) * breathScale;
        ctx.beginPath();
        // Meet the real chair back just below its crown. A fixed crop
        // across the middle of a shorter chair leaves the torso floating.
        const rise=typeof PropRemaster!=='undefined' && PropRemaster.deskBackRise?.();
        const cut=rise ? Math.min(floor,b.py+1-rise+2.5) : floor-6;
        ctx.rect(x - 1, y - 1, dw + 2, Math.max(0, cut-y+1));
        ctx.clip();
      }
      // POSE DISSOLVE (2026-09-22, Andrew: "you can see the frames when they turn"). A change of
      // POSE — facing sector, walk↔stand, stand↔sit — used to hard-cut between two unrelated
      // drawings. The outgoing pose now fades out beneath the incoming one for POSE_FADE_MS,
      // riding the body's position, so a turn reads as a rotation instead of a swap. Frames
      // WITHIN one walk cycle never dissolve (that smears the legs); reduced motion never fades.
      const prev = b._poseLast, fadeable = !strained && !reduced && !b.noShadow && prev && prev.key !== key
        && nowMs - prev.at < 200 && Math.hypot(b.px - prev.px, b.py - prev.py) < 6;
      if (fadeable) b._poseFade = { f: prev.f, ox: prev.x - prev.px, oy: prev.y - prev.py, w: prev.w, h: prev.h, at: nowMs };
      const fade = b._poseFade, ft = fade && !reduced ? (nowMs - fade.at) / POSE_FADE_MS : 1;
      if (fade && ft < 1) {
        const keep = ctx.globalAlpha;
        ctx.globalAlpha = keep * (1 - ft) * (1 - ft * 0.35);
        stampBody(ctx, lightFrame(fade.f, light, nowMs), snap(b.px + fade.ox), snap(b.py + fade.oy), fade.w, fade.h,
          deckSuits && DeckSuits.geometry(fade.f));
        ctx.globalAlpha = keep;
      } else if (fade) b._poseFade = null;
      b._renderPoseFade = fade && ft < 1 ? +ft.toFixed(3) : null;
      const lit=lightFrame(f,light,nowMs,rig,set,b);
      stampBody(ctx, fNext ? tweenFrame(lit,lightFrame(fNext,light,nowMs,rig,set,b),tween):lit,x,y,dw,drawHeight,
        rig && lit!==f ? DeckSuits.rigBox : cut);
      b._poseLast = { key, f, x, y, px: b.px, py: b.py, w: dw, h: drawHeight, at: nowMs };
      if (tuckDeskFeet) ctx.restore();
      if(speech)ctx.restore();
    }
    finally {
      ctx.imageSmoothingEnabled = prevSmooth;
      if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = prevQuality;
    }
    // geometry for overlays (alert icon, bubble, selection box) — top of the visible body
    return { top: y + Math.round(drawHeight * 0.22), w: Math.round(dw * 0.6), h: drawHeight };
  }

  /* loading */
  function loadImage(path) {
    return new Promise(res => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => res(null);
      img.src = path;
    });
  }

  const loadingTracks = new Map();
  function loadTrack(track, paths) {
    if (deckSuits && loadingTracks.has(track)) return loadingTracks.get(track);
    const result = Promise.all(paths.map(p => loadImage('assets/sprites/' + p))).then(async imgs => {
      const loaded = imgs.filter(Boolean);
      const ok = deckSuits ? await DeckSuits.prepare(track, loaded) : loaded;
      if (ok.length) frames[track] = ok;
      return ok.length;
    });
    if (deckSuits) {
      loadingTracks.set(track, result);
      const done = () => loadingTracks.delete(track);
      result.then(done, done);
    }
    return result;
  }

  function loadSet(set) {
    const key = String(set || '').trim();
    if (!key) return Promise.resolve(false);
    // Do not cache a request until the manifest is ready and proves the set has tracks. drawBody calls us
    // again on the next frame, so a pre-init request naturally recovers as soon as init() installs the plan.
    if (!tracksBySet) return Promise.resolve(false);
    const tracks = tracksBySet[key] || [];
    if (!tracks.length) return Promise.resolve(false);
    if (setJobs[key]) return setJobs[key];
    setJobs[key] = Promise.all(tracks.map(([track, paths]) =>
      deckSuits && frames[track]?.length === paths.length ? paths.length : loadTrack(track, paths))).then(counts => {
      const loaded = counts.reduce((n, count) => n + count, 0);
      if (loaded) loadedSets.add(key);
      return loaded > 0;
    });
    return setJobs[key];
  }

  function setForSkin(skin) {
    const catalog = (typeof DATA !== 'undefined' && DATA.SKINS) || {};
    const fallback = typeof DATA !== 'undefined' ? DATA.DEFAULT_SKIN : '';
    const picked = catalog[skin] || catalog[fallback];
    return picked && picked.set ? picked.set : '';
  }

  function ensureSkin(skin) { return loadSet(setForSkin(skin)); }
  function isSkinReady(skin) { return loadedSets.has(setForSkin(skin)); }

  async function init() {
    loading = true;
    try {
      const resp = await fetch('assets/sprites/manifest.json', { cache: 'no-store' });
      if (!resp.ok) return;
      const man = await resp.json();
      if(typeof SkinStudy!=='undefined')await SkinStudy.install(man);
      tracksBySet = SpriteLoadPlan.groupTracks(man.sprites);
      // ready when the DEFAULT skin's base pose loaded (the old `minion` astronaut set
      // was retired in favour of DATA.SKINS — gating on it left ready=false forever, so
      // every body fell through to the procedural fallback regardless of picked skin).
      const defSet = (typeof DATA !== 'undefined' && DATA.SKINS && DATA.DEFAULT_SKIN
        && DATA.SKINS[DATA.DEFAULT_SKIN] && DATA.SKINS[DATA.DEFAULT_SKIN].set) || 'bear';
      // FIRST PAINT needs one honest body, not every animation. Fetch the default south pose first,
      // then let the other 106 default frames and ULTRON warm in parallel behind it. On the website
      // this cuts the cyan procedural placeholder from ~20 seconds to one image request.
      const primeTrack = defSet + '.rot.south';
      const primePaths = man.sprites && man.sprites[primeTrack];
      if (Array.isArray(primePaths) && await loadTrack(primeTrack, primePaths)) {
        loadedSets.add(defSet);
        ready = true;
        loading = false;
      }
      const leaderSet = setForBody({ id: 'ULTRON' });
      if (deckSuits && ready) {
        // A roster can contain neither the default nor ULTRON. Leave their full
        // walks, work and rest tracks to ensureSkin / first use by a real body.
        // Keep the leader portrait primed even if drawn with a different skin id.
        const key = leaderSet + '.rot.south', paths = man.sprites[key];
        if (leaderSet !== defSet && !setJobs[leaderSet] && paths?.length) {
          if (await loadTrack(key, paths)) loadedSets.add(leaderSet);
          else await loadSet(leaderSet);
        }
        return;
      }
      const startup = Promise.all([loadSet(defSet), loadSet(leaderSet)]).then(() => {
        if (frames[defSet + '.rot.south'] || frames[leaderSet + '.rot.south'] || Object.keys(frames).length) ready = true;
        console.log('[SPRITES] startup sets loaded:', Array.from(loadedSets).join(', '), '—', Object.keys(frames).length, 'animation tracks');
      });
      if (!ready) await startup;
    } catch (e) { console.warn('[SPRITES] manifest missing — procedural fallback', e); }
    finally { loading = false; }
  }

  return { init, drawBody, setStrained, groundShadow, ensureSkin, isSkinReady, bodyScale, bodyAppearanceStats, setForBody,
    get ready() { return ready; }, get loading() { return loading; } };
})();
