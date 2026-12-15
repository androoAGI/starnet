/* STARNET — skinstage.js : a shared LIVE skin preview.
   A 40px still of a chunky pixel sprite is unreadable, so wherever a player picks a skin
   (the create screen, the recruitment bay, the agent dossier's CONFIG › SKIN) a STAGE plays
   that skin's real south-facing walk cycle, big. Frames come straight from the sprite manifest
   — the same art the floor engine walks — with a rot_south fallback for sets lacking a walk
   cycle, so the demo never lies.

   MULTI-STAGE: more than one picker can be on screen at once (the dossier window stays open
   behind the Recruitment Bay modal), so each mount owns its OWN frame list + cycle index and
   mount() hands back a per-stage handle. One rAF loop drives them all, self-throttled to idle
   while a stage's <img> is off-screen, and stages whose <img> left the DOM (every dossier
   re-render replaces it) are dropped so a rebuilt panel never leaks a dead entry. */
'use strict';

const SkinStage = (() => {
  let manifestJob;
  let manifest = null;          // cached sprite manifest (frame lists keyed "<set>.<state>.<dir>")
  let stages = [];              // live stages: { img, name, frames, ix, last }
  let current = null;           // the most recent mount — the target of the module-level show()
  let looping = false;

  // the frames to play for a set: prefer the south-facing walk cycle, fall back to the idle
  // rotation, then the bare still — straight from the manifest, so the demo matches the floor.
  function frameList(set) {
    const m = manifest && manifest.sprites;
    const walk = m && m[set + '.walk.south'];
    const rot  = m && m[set + '.rot.south'];
    const list = (walk && walk.length) ? walk : ((rot && rot.length) ? rot : [set + '/rot_south.png']);
    return list.map(p => 'assets/sprites/' + p);
  }

  // The picker needs one still or a south walk, never an entire floor set.
  // Use the deck colors on demand. Recruitment already has its own zoom.
  const previews = new Map();
  const inDeck = () => typeof DeckSuits !== 'undefined' && DeckSuits.enabled;
  let canvas;
  function preview(img, set, color, walk, closeUp) {
    if (!inDeck() || !img.naturalWidth || img.naturalWidth!==img.naturalHeight || img.naturalWidth>512) return img.src;
    const variant = DeckSuits.finishId(set,color);
    if (variant<0) return img.src;
    const key = img.src + '#' + variant + (closeUp ? '-fit' : '');
    if (previews.has(key)) return previews.get(key);
    try {
      if (!canvas) canvas = document.createElement('canvas');
      canvas.width = canvas.height = img.naturalWidth;
      const ctx = canvas.getContext('2d',{willReadFrequently:true});
      ctx.drawImage(img,0,0);
      DeckSuits.portrait(ctx,set,variant,set+(walk ? '.walk.south' : '.rot.south'),closeUp);
      const src = canvas.toDataURL();
      if (previews.size>=96) previews.delete(previews.keys().next().value);
      previews.set(key,src);
      return src;
    } catch (_) { return img.src; }
  }
  function fitThumb(img,color) {
    const set = DATA.SKINS[img.closest('[data-skin]')?.dataset.skin]?.set;
    if (!set || !img.src.endsWith('/'+set+'/rot_south.png')) return;
    const src = img.src;
    const paint = () => {
      if (img.isConnected && img.src===src && img.naturalWidth) {
        img.src = preview(img,set,color,false,!!img.closest('.ag-skin-row'));
        img.style.imageRendering = 'auto';
      }
    };
    if (img.complete) paint();
    else img.addEventListener('load',paint,{once:true});
  }
  function fitGrid(root,color) {
    if (!inDeck() || !root) return null;
    // Hidden pickers and off-screen rows do no conversion work.
    const observer = typeof IntersectionObserver==='function' && new IntersectionObserver(entries=>{
      for (const e of entries) if (e.isIntersecting) {
        observer.unobserve(e.target);
        fitThumb(e.target,color);
      }
    });
    for (const img of root.querySelectorAll('.skin-thumb img')) {
      if (observer) observer.observe(img); else fitThumb(img,color);
    }
    return observer || null;
  }
  function display(st) {
    const frame = st.frames[st.ix];
    if (!frame) return;
    if (!inDeck()) { st.img.src = frame.src; return; }
    if (!frame.complete || !frame.naturalWidth) return;
    const src = frame.deckSrc ||= preview(frame,st.set,st.color,st.frames.length>1,st.closeUp);
    if (st.img.src!==src) st.img.src = src;
  }

  // put a skin on ONE stage: preload its frames, reset the cycle, update the name label
  function showOn(st, id) {
    const sk = (typeof DATA !== 'undefined' && DATA.SKINS) ? DATA.SKINS[id] : null;
    if (!st || !sk) return;
    st.id = id;
    if (st.name) st.name.textContent = sk.name || id;
    if (!manifest) return; // the shared fetch will use the most recent choice
    st.ix = 0;
    st.set = sk.set;
    st.frames = frameList(sk.set).map(src => { const im = new Image(); im.src = src; return im; });
    const first = st.frames[0];
    if (!inDeck()) st.img.src = first.src;
    else if (first.complete) display(st);
    else first.onload = () => {
      if (st.frames[0]===first && st.ix===0 && st.img.isConnected) display(st);
    };
  }

  // ~8fps walk on every mounted stage, but only while that stage's <img> is actually on screen
  // (offsetParent === null when hidden), so a closed panel/modal costs nothing.
  // The loop LIVES only while it has something to animate (sweep/world 2026-10-20): it re-armed rAF unconditionally, so after
  // WAKE the create screen's hidden-but-connected <img> kept a 60fps loop behind the station all session. Now: a visible stage
  // runs on rAF; hidden stages are re-checked on a slow 250ms poll (a restored window resumes with no re-mount); no stage = stop.
  function tick(now) {
    let visible = false;
    if (stages.length) {
      // drop stages whose <img> was removed by a panel rebuild before advancing the survivors
      const live = [];
      for (const st of stages) {
        if (!st.img || !st.img.isConnected) { st.observer?.disconnect(); continue; }
        live.push(st);
        if (st.img.offsetParent) visible = true;
        if (st.img.offsetParent && st.frames.length > 1 && now - st.last > 120) {
          st.last = now;
          st.ix = (st.ix + 1) % st.frames.length;
          display(st);
        }
      }
      if (live.length !== stages.length) {
        stages = live;
        if (current && stages.indexOf(current) === -1) current = stages[stages.length - 1] || null;
      }
    }
    if (!stages.length) { looping = false; return; }
    if (visible) requestAnimationFrame(tick);
    else setTimeout(() => tick(performance.now()), 250);
  }

  // bind a stage's <img> + name element, show an initial skin, and start the loop once. Loads
  // the manifest on first use, then reuses it. Returns a handle whose show() drives THIS stage
  // (use it — the module-level show() targets whichever stage mounted last). Re-mounting the same
  // <img> reuses its entry rather than stacking duplicates.
  function mount(img, name, id, options={}) {
    if (!img) return { show: () => {} };
    let st = stages.find(s => s.img === img);
    if (!st) { st = { img, name: name || null, frames: [], ix: 0, last: 0 }; stages.push(st); }
    else st.name = name || null;
    current = st;
    st.id = id;
    st.color = options.color;
    st.closeUp = !!options.closeUp;
    st.observer?.disconnect();
    st.observer = fitGrid(options.root,st.color);
    const start = () => {
      showOn(st, st.id);
      if (!looping) { looping = true; requestAnimationFrame(tick); }
    };
    if (manifest) start();
    else {
      manifestJob ||= fetch('assets/sprites/manifest.json', { cache: 'no-store' })
        .then(r => { if (!r.ok) throw new Error('http ' + r.status); return r.json(); })
        .then(j => { manifest = j; })
        .catch(() => { manifest = { sprites: {} }; });
      manifestJob.then(start);
    }
    return { show: (nextId) => showOn(st, nextId) };
  }

  // legacy module-level show(): drives the stage that mounted last. Kept for call sites that
  // own the only stage on screen; anything that can share the screen should hold mount()'s handle.
  function show(id) { showOn(current, id); }

  return { mount, show, frameList };
})();
