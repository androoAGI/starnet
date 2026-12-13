/* Ambient and wake effects. World owns the clock and render order. Only bloom retains scratch canvases. */
'use strict';
const WorldEffects = (() => {
  /* Hull beacons use bake-validated mount points on the exterior skirt.
     Placement and housing are static; only a small lens changes intensity. */
  function drawNavLights(now, ctx, cache, reduced) {
    if (!cache || !cache.navLights || !cache.navLights.length) return;
    const still = reduced;
    ctx.save();
    try {
      for (const l of cache.navLights) {
        const x=l.x,y=l.y;
        ctx.globalCompositeOperation='source-over';
        ctx.fillStyle='#0b1119';ctx.fillRect(x-2,y-2,5,5);
        ctx.fillStyle='#26333f';ctx.fillRect(x-1,y-2,3,1);
        ctx.fillStyle='#101924';ctx.fillRect(x-2,y-1,1,3);
        const t=still?0.5:((now/(l.red?1400:2200)+l.phase)%1);
        const on=still?0.55:(t<0.14?1:t<0.34?1-0.7*(t-0.14)/0.2:0.3);
        const c=l.red?'255,70,60':'255,190,90';
        ctx.globalCompositeOperation='lighter';
        ctx.fillStyle='rgba('+c+','+(0.10*on).toFixed(3)+')';ctx.fillRect(x-1,y-1,3,3);
        ctx.fillStyle='rgba('+c+','+(0.9*on).toFixed(3)+')';ctx.fillRect(x,y,2,2);
      }
    } finally {ctx.restore();}
  }

  /* ---- PHOSPHOR BLOOM (world overhaul, 2026-09-03) ----
     A CRT's bright pixels bleed into their neighbours; ours stopped dead at the pixel edge, which is the
     single biggest reason the feed read as "a canvas" rather than "a tube". This is a soft-threshold bloom
     done entirely with canvas compositing — no readback, no shader, nothing per-pixel on the CPU:
       1. the frame is drawn DOWN to 1/4 size (smoothing on: that is the first blur tap);
       2. the small copy is multiplied by itself twice, v → v⁴, which is a soft threshold — a lit deck at
          0.4 falls to 0.03 and vanishes, a screen at 0.9 keeps 0.66;
       3. it is blurred by scaling — down to 1/3 and back up with bilinear smoothing, twice. That is a
          box blur by other means, and it is a plain resample the GPU (and even SwiftShader) does for
          nothing; canvas `filter: blur()` was measured at +3 ms a frame on the software GL of headless
          Chrome and WKWebView does not ship it at all;
       4. it is added back over the frame at CRT.bloom, upscaled with smoothing so it is a haze, not blocks.
     Runs BEFORE the barrel warp so the bloom bows with the picture and the scanlines then sit over both.
     THE HAZE IS EXTRACTED EVERY OTHER FRAME and the composite reuses it in between — at 1/5 resolution a
     one-frame-stale bloom is invisible, and it halves the pass's cost. The only full-frame read is the
     first downscale. Never reads pixels back (the frame-loop getImageData law). */
  let _blA = null, _blB = null, _blCtxA = null, _blCtxB = null, _blFrame = 0, _blFresh = false;
  function drawBloom(now, ctx, cv, CRT) {
    const k = +CRT.bloom;
    if (!cv || !(k > 0.001) || document.body.classList.contains('no-scan')) return;
    const W = cv.width, H = cv.height;
    if (W < 16 || H < 16) return;
    const S = 5, bw = Math.max(3, Math.ceil(W / S)), bh = Math.max(3, Math.ceil(H / S));
    if (!_blA || _blA.width !== bw || _blA.height !== bh) {
      _blA = document.createElement('canvas'); _blA.width = bw; _blA.height = bh; _blCtxA = _blA.getContext('2d');
      _blB = document.createElement('canvas'); _blB.width = bw; _blB.height = bh; _blCtxB = _blB.getContext('2d');
      if (!_blCtxA || !_blCtxB) { _blA = null; return; }
      _blFresh = false;
    }
    const A = _blCtxA, B = _blCtxB;
    if (!_blFresh || (_blFrame++ & 1) === 0) {
      A.setTransform(1, 0, 0, 1, 0, 0); A.globalCompositeOperation = 'source-over'; A.globalAlpha = 1; A.imageSmoothingEnabled = true;
      A.clearRect(0, 0, bw, bh);
      A.drawImage(cv, 0, 0, W, H, 0, 0, bw, bh);
      A.globalCompositeOperation = 'multiply';
      A.drawImage(_blA, 0, 0); A.drawImage(_blA, 0, 0);   // v → v² → v⁴: the soft threshold
      A.globalCompositeOperation = 'source-over';
      B.setTransform(1, 0, 0, 1, 0, 0); B.globalCompositeOperation = 'source-over'; B.globalAlpha = 1; B.imageSmoothingEnabled = true;
      const qw = Math.max(1, Math.ceil(bw / 3)), qh = Math.max(1, Math.ceil(bh / 3));
      for (let i = 0; i < 2; i++) {                        // two down/up rounds ≈ a 9px blur at full size
        B.clearRect(0, 0, qw, qh);
        B.drawImage(_blA, 0, 0, bw, bh, 0, 0, qw, qh);
        A.clearRect(0, 0, bw, bh);
        A.drawImage(_blB, 0, 0, qw, qh, 0, 0, bw, bh);
      }
      _blFresh = true;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = Math.min(1, k);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(_blA, 0, 0, bw, bh, 0, 0, W, H);
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  // Slice 3 — DUST MOTES. Tiny specks drifting slowly THROUGH the baked light pools (only there — a mote
  // is only visible where light catches it). Purely cosmetic atmosphere; never encodes agent/run state.
  // Deterministic from `now` + each fixture's position seed (no state array, no per-frame allocation —
  // the awakening-motes idiom at drawAwakenLight). ~2-3 motes per fixture, additive, each breathing its
  // alpha 0→~0.35→0 over a long period with a gentle sinusoidal drift confined to the pool radius.
  // Steady (motes hidden) under prefers-reduced-motion; CRT.dust scales/zeroes the whole effect.
  function drawDust(now, ctx, cache, CRT, reduced) {
    if (!cache || !cache.flickers || CRT.dust <= 0.001 || reduced) return;
    ctx.globalCompositeOperation = 'lighter';
    const amp = CRT.dust;
    for (const f of cache.flickers) {
      const per = 3;                                   // 2-3 motes per fixture
      const R = f.r * 0.5;                             // keep motes inside the visible pool
      for (let k = 0; k < per; k++) {
        const seed = (f.x * 0.11 + f.y * 0.07) + k * 2.399;
        // slow, long-period drift — each mote traces a lazy Lissajous within the pool
        const dx = Math.sin(now / (5200 + k * 900) + seed) * R * 0.7;
        const dy = Math.cos(now / (6100 + k * 700) + seed * 1.7) * R * 0.5;
        // alpha breathes 0 → ~0.35 → 0 over a long, per-mote period (fully off part of the cycle)
        const br = 0.5 + 0.5 * Math.sin(now / (3400 + k * 600) + seed * 2.3);
        const a = amp * 0.35 * br * br;               // squared → longer dark valleys, brief glints
        if (a < 0.01) continue;
        const mx = f.x + dx, my = f.y + dy;
        ctx.fillStyle = 'rgba(246,240,220,' + a.toFixed(3) + ')';
        ctx.fillRect(mx - 0.5, my - 0.5, 1.2, 1.2);   // ~1px speck
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  // THE KINDLING render — a dim dormant ember the user's hold brings to life: it brightens and pulls motes
  // inward as kindleP fills, under a screen-space prompt ("hold to wake it") + an awareness bar. Pre-ignition.
  function drawKindle(now, ctx, cv, agent, kindleArmed, kindleP, kindleHolding, kindlePeak, scale, panX, panY) {
    if (!kindleArmed && kindleP <= 0) return;
    const p = kindleP;
    if (agent && !agent.unplaced) {
      const hx = agent.px, hy = agent.py - 12;
      ctx.globalCompositeOperation = 'lighter';
      const breathe = 0.6 + 0.4 * Math.sin(now / (kindleHolding ? 200 : 900));   // faster pulse while held
      const er = 2 + p * 11, a = Math.min(1, (0.10 + 0.9 * p) * (0.65 + 0.35 * breathe));
      const g = ctx.createRadialGradient(hx, hy, 0.4, hx, hy, er + 3);
      g.addColorStop(0, 'rgba(255,240,205,' + a.toFixed(3) + ')'); g.addColorStop(1, 'rgba(255,240,205,0)');
      ctx.fillStyle = g; ctx.fillRect(hx - er - 3, hy - er - 3, (er + 3) * 2, (er + 3) * 2);
      const n = Math.floor(4 + 11 * p);   // motes pulled inward as it kindles
      for (let k = 0; k < n; k++) {
        const seed = k * 1.7, ang = now / 1300 + seed * 2.4, rad = (17 - 12 * p) + (k % 4) * 3 + Math.sin(now / 600 + seed) * 2;
        const mx = hx + Math.cos(ang) * rad, my = hy + Math.sin(ang) * rad * 0.5;
        ctx.fillStyle = 'rgba(255,244,214,' + (0.32 * p).toFixed(3) + ')';
        ctx.fillRect(mx - 0.6, my - 0.6, 1.4, 1.4);
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    const cw = cv.width, ch = cv.height;
    const promptA = (1 - p) * (0.45 + 0.55 * Math.abs(Math.sin(now / 700)));   // a breathing prompt that fades as it fills
    if (promptA > 0.02) {
      const label = (kindlePeak > 0.12 && !kindleHolding && p > 0.01) ? 'don’t stop —' : 'hold to wake it';
      ctx.font = "16px 'VT323', 'Courier New', monospace";
      ctx.fillStyle = 'rgba(255,170,60,' + promptA.toFixed(3) + ')';
      ctx.fillText(label, cw / 2, ch * 0.74);
    }
    const bw = Math.min(260, cw * 0.42), bh = 6, bx = Math.round((cw - bw) / 2), by = Math.round(ch * 0.78);   // the awareness bar
    ctx.fillStyle = 'rgba(8,10,9,0.55)'; ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = 'rgba(255,170,60,0.5)'; ctx.lineWidth = 1; ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
    ctx.fillStyle = '#ffcf6a'; ctx.fillRect(bx + 1, by + 1, Math.max(0, (bw - 2) * p), bh - 2);
    ctx.textAlign = 'left';
    ctx.setTransform(scale, 0, 0, scale, panX, panY);
  }

  // the soul kindling: an ignition spark at the head, a halo that grows with consciousness, drifting motes.
  function drawAwakenLight(now, ctx, agent, arrivalScene, awakeFrozen, dawnAt, sparkAt, wakeDark, truthPulseAt) {
    if (!agent || agent.unplaced) return;
    if(arrivalScene)return;
    const live = awakeFrozen || (dawnAt && now - dawnAt < 1200);
    if (!live && !(sparkAt && now - sparkAt < 1200)) return;
    const prog = Math.max(0, Math.min(1, 1 - wakeDark / 0.92));
    const pulse = (truthPulseAt && now - truthPulseAt < 360) ? (1 - (now - truthPulseAt) / 360) : 0;   // a flare as each truth is written in
    const hx = agent.px, hy = agent.py - 12;
    ctx.globalCompositeOperation = 'lighter';
    // halo
    const hr = 14 + prog * 30 + pulse * 10;
    let g = ctx.createRadialGradient(hx, hy, 1, hx, hy, hr);
    g.addColorStop(0, 'rgba(255,236,200,' + (0.05 + 0.13 * prog + pulse * 0.12).toFixed(3) + ')');
    g.addColorStop(1, 'rgba(255,236,200,0)');
    ctx.fillStyle = g; ctx.fillRect(hx - hr, hy - hr, hr * 2, hr * 2);
    // ignition spark — the discrete instant the mind catches fire (the ONLY light in the dark)
    if (sparkAt && now - sparkAt < 1100) {
      const t = (now - sparkAt) / 1100;
      const flick = t < 0.4 ? (Math.sin(now / 26) > 0 ? 1 : 0.35) : 1;
      const sr = 2 + t * 9, a = flick * (t < 0.5 ? 0.95 : Math.max(0, 0.95 * (1 - (t - 0.5) / 0.5)));
      const gs = ctx.createRadialGradient(hx, hy, 0.5, hx, hy, sr);
      gs.addColorStop(0, 'rgba(255,252,240,' + a.toFixed(3) + ')'); gs.addColorStop(1, 'rgba(255,252,240,0)');
      ctx.fillStyle = gs; ctx.fillRect(hx - sr, hy - sr, sr * 2, sr * 2);
    }
    // motes of consciousness — slow orbital, thicken as it wakes (computed from time, no state to leak)
    if (live) {
      const n = Math.floor(5 + 9 * prog);
      for (let i = 0; i < n; i++) {
        const seed = i * 1.7, ang = now / 1500 + seed * 2.4, rad = 9 + (i % 5) * 4 + Math.sin(now / 760 + seed) * 2;
        const mx = hx + Math.cos(ang) * rad, my = hy + Math.sin(ang) * rad * 0.5;
        const tw = 0.3 + 0.5 * Math.abs(Math.sin(now / 520 + seed));
        ctx.fillStyle = 'rgba(255,244,214,' + (0.38 * tw * (0.4 + 0.6 * prog)).toFixed(3) + ')';
        ctx.fillRect(mx - 0.6, my - 0.6, 1.4, 1.4);
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }
  // dawn bloom — a brief warm wash flooding the whole room as the veil reaches light
  function drawDawnBloom(now, ctx, cv, dawnAt, scale, panX, panY) {
    const t = (now - dawnAt) / 1300, a = Math.sin(Math.min(1, t) * Math.PI) * 0.2;
    if (a <= 0.003) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'lighter';
    const cx = cv.width / 2, cy = cv.height * 0.46, r = Math.max(cv.width, cv.height) * 0.75;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, 'rgba(255,214,150,' + a.toFixed(3) + ')'); g.addColorStop(1, 'rgba(255,214,150,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.globalCompositeOperation = 'source-over'; ctx.setTransform(scale, 0, 0, scale, panX, panY);
  }
  // THE FLOOD — screen-space matrix-rain of real prompt/capability fragments + glyph noise; ramps to
  // overwhelming density, then collapses every glyph inward into the newborn. Amber/gold phosphor to sit
  // with the CRT + dawn palette; hot-white leading glyph. Self-terminating once the collapse completes.
  function drawFlood(now, ctx, cv, agent, floodAt, floodEndAt, floodStreams, scale, panX, panY) {
    if (!floodAt || !floodStreams) return;
    const t = now - floodAt;
    const rampIn = Math.min(1, t / 1400);
    let collapse = 0;
    if (floodEndAt) {
      collapse = (now - floodEndAt) / 1000;
      if (collapse >= 1) return true;
    }
    const ec = collapse <= 0 ? 0 : (collapse < 0.5 ? 2 * collapse * collapse : 1 - Math.pow(-2 * collapse + 2, 2) / 2);
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'lighter'; ctx.textBaseline = 'top';
    let ax = cv.width / 2, ay = cv.height * 0.46;
    if (agent && !agent.unplaced) { ax = agent.px * scale + panX; ay = (agent.py - 8) * scale + panY; }
    const lineH = 15, H = cv.height, span = (Math.ceil(H / lineH) + 9) * lineH, tail = 8;
    const base = rampIn * (1 - ec * 0.9);
    for (const st of floodStreams) {
      const tt = t - st.delay; if (tt < 0) continue;
      const x = st.x * cv.width;
      ctx.font = st.size + 'px VT323, monospace';
      const headRow = Math.floor((tt / 1000 * st.speed) / lineH);
      for (let k = 0; k < tail; k++) {
        const row = headRow - k;
        let y = (row * lineH) % span; if (y < 0) y += span; y -= tail * lineH;
        if (y < -lineH || y > H) continue;
        let a = base * (k === 0 ? 1 : Math.max(0, (1 - k / tail)) * 0.62);
        let dx = x, dy = y;
        if (ec > 0) { dx = x + (ax - x) * ec; dy = y + (ay - y) * ec; a *= (1 - ec); }
        if (a <= 0.02) continue;
        const tok = st.toks[((row % st.len) + st.len) % st.len];
        ctx.fillStyle = k === 0 ? 'rgba(255,250,235,' + Math.min(1, a * 1.25).toFixed(3) + ')' : 'rgba(255,200,120,' + a.toFixed(3) + ')';
        ctx.fillText(tok, dx, dy);
      }
    }
    ctx.globalCompositeOperation = 'source-over'; ctx.textBaseline = 'alphabetic'; ctx.setTransform(scale, 0, 0, scale, panX, panY);   // restore the baseline we changed, so later text drawers don't inherit 'top'
  }

  return { drawNavLights, drawBloom, drawDust, drawKindle, drawAwakenLight, drawDawnBloom, drawFlood };
})();
