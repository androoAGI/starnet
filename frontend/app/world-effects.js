/* Station bloom and ambient dust. First-contact effects live in arrival.js. */
'use strict';
const WorldEffects = (() => {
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

  return { drawBloom, drawDust };
})();
