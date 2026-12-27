/* StarNet homepage: one camera over one ship.
   The page scrolls natively. Each .beat names a shot (a place on the ship to frame); between two beats the camera travels
   from one shot to the next. The ship is a still picture, sharper stills of each room, and short recordings of the real
   renderer laid over the rooms they show. All of it is drawn on one canvas at the ship's own coordinates. */
(() => {
  'use strict';
  const voyage = document.querySelector('.voyage'), stage = voyage && voyage.querySelector('.stage');
  const cv = stage && stage.querySelector('canvas'), ctx = cv && cv.getContext('2d');
  if (!ctx) return;

  const W = 1512, H = 806, UP = 28, CUT = 16;                      // the ship's own pixels; wall height; cut corners
  const DIR = 'assets/ship/';
  // tiles → ship pixels. x, y, w, h = the room with its back wall (what its recording shows)
  const rm = (a, b, c, d) => ({ x: (a + 47) * 12, y: (b + 3) * 12 - UP, w: (c - a + 1) * 12, h: (d - b + 1) * 12 + UP });
  const bar = document.querySelector('.topbar');
  const ROOMS = {
    bridge:      { ...rm(0, 0, 31, 14),    plate: [468, 0, 576, 288] },
    crew:        { ...rm(-32, 7, -6, 20),  plate: [84, 20, 516, 340] },
    signal:      { ...rm(37, 7, 63, 20),   plate: [912, 20, 516, 340] },
    fabrication: { ...rm(-44, 26, -2, 43), plate: [0, 248, 648, 388] },
    quarters:    { ...rm(33, 26, 54, 39),  plate: [864, 248, 456, 340] },
    reactor:     { ...rm(2, 37, 29, 51),   plate: [492, 380, 528, 352] },
  };
  const OTHERS = [rm(4, 20, 27, 31), rm(60, 26, 75, 39), rm(-26, 49, -5, 59), rm(36, 45, 57, 55)];
  // what each shot must keep in view, in ship pixels: [x, y, w, h] on a wide screen, and on a phone
  const FOCUS = {
    bridge:      [[640, 4, 312, 196],  [672, 4, 190, 176]],
    crew:        [[176, 92, 332, 200], [250, 104, 190, 170]],
    signal:      [[1004, 92, 332, 200], [1080, 100, 190, 170]],
    fabrication: [[70, 366, 330, 200],  [80, 372, 200, 180]],
    quarters:    [[958, 316, 276, 204], [1000, 330, 190, 170]],
    reactor:     [[584, 450, 344, 208], [660, 456, 190, 176]],
  };

  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const beats = [...voyage.querySelectorAll('.beat')].map(el => ({ el, pin: el.querySelector('.pin'), say: el.querySelector('.say'), shot: el.dataset.shot, side: el.dataset.side, room: ROOMS[el.dataset.shot] || null }));
  const sky = stage.querySelector('.sky'), caption = voyage.querySelector('.caption'), map = voyage.querySelector('.map');
  const pins = new Map([...map.querySelectorAll('a')].map(a => [a.getAttribute('href').slice(1), a]));
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), mix = (a, b, t) => a + (b - a) * t, soft = t => t * t * (3 - 2 * t);

  let vw = 0, vh = 0, px = 1, narrow = false, cam = null, stops = [];

  /* ---------- pictures and recordings, fetched when the camera is about to need them ---------- */
  // a picture is held as a bitmap, decoded off the page's own thread: drawn from an <img>, a big one is decoded again whenever the zoom changes
  const plain = src => { const i = new Image(); i.decoding = 'async'; i.src = src; return i.decode().then(() => i); };
  const image = src => { const o = { ok: false, el: null }, url = DIR + src;
    (self.createImageBitmap ? fetch(url).then(r => { if (!r.ok) throw r.status; return r.blob(); }).then(b => createImageBitmap(b)).catch(() => plain(url)) : plain(url))
      .then(el => { o.el = el; o.ok = true; o.at = performance.now(); wake(); }, () => {});
    return o; };
  const film = name => { const v = document.createElement('video'); v.muted = v.loop = v.playsInline = true; v.preload = 'auto'; v.src = DIR + name + '.mp4'; return { el: v, want: false }; };
  const ready = f => f && f.el.readyState >= 2 && !f.el.seeking;
  const run = (f, on) => { if (!f || f.want === on) return; f.want = on; if (on) f.el.play().catch(() => {}); else f.el.pause(); };
  let ship = null, shipFilm = null;
  const need = r => { if (!r.img) r.img = image(r.name + '.webp'); if (!r.film && !calm.matches) r.film = film(r.name); };
  for (const k in ROOMS) ROOMS[k].name = k;

  /* ---------- shots ---------- */
  // a shot = the ship point at the middle of the screen, and how many screen pixels one ship pixel takes
  const frame = (f, x, y, w, h) => { const s = Math.min(w / f[2], h / f[3]); return { s, x: f[0] + f[2] / 2 - (x + w / 2 - vw / 2) / s, y: f[1] + f[3] / 2 - (y + h / 2 - vh / 2) / s }; };
  function shotOf(b) {
    if (b.shot === 'hero') { const s = narrow ? vw * 2.1 / W : Math.max(vw * 1.1 / W, 1), top = heroFloor(b); return { s, x: W / 2 - (narrow ? 0 : 6), y: (vh / 2 - top) / s }; }
    if (b.shot === 'ship') { const top = b.say.offsetTop + b.say.offsetHeight + 18, foot = caption.offsetTop - 14; return frame([0, 0, W, H], vw * .04, top, vw * .92, Math.max(vh * .2, foot - top)); }
    const f = FOCUS[b.shot][vw < 600 ? 1 : 0];
    if (narrow) return frame(f, 0, 64, vw, Math.max(vh * .3, b.say.offsetTop - 72));
    return b.side === 'left' ? frame(f, vw * .4, vh * .12, vw * .58, vh * .78) : frame(f, vw * .02, vh * .12, vw * .58, vh * .78);
  }
  // the ship's roof sits just under the hero's words, whatever height they take
  const heroFloor = b => Math.min(vh * (narrow ? .8 : .74), b.say.offsetTop + b.say.offsetHeight + vh * (narrow ? .03 : .045));

  function measure() {
    vw = stage.clientWidth; vh = stage.clientHeight; narrow = vw < 860;
    let d = Math.min(devicePixelRatio || 1, 2); d = Math.min(d, Math.sqrt(5.2e6 / (vw * vh))); px = d;
    cv.width = Math.round(vw * d); cv.height = Math.round(vh * d);
    for (const b of beats) b.pin.style.setProperty('--words', b.say.offsetHeight + 'px');
    const base = voyage.getBoundingClientRect().top + scrollY;
    stops = beats.map(b => { const top = b.el.getBoundingClientRect().top + scrollY - base; return { a: top, b: top + b.el.offsetHeight - vh, cam: shotOf(b) }; });
    const pick = stops[0].cam.s * d; const src = narrow && pick < 1.6 ? 'ship-s.webp' : pick > 1.7 ? 'ship-2x.webp' : 'ship.webp';
    if (!ship || ship.src !== src) { const next = image(src); next.src = src; const old = ship; ship = next; if (old && old.ok) { next.old = old; } }
    wake();
  }

  /* ---------- where the scroll has taken us ---------- */
  function where(y) {
    let i = 0; while (i < stops.length - 1 && y >= stops[i + 1].a) i++;
    const here = stops[i], next = stops[i + 1];
    const t = next ? clamp((y - here.b) / Math.max(1, next.a - here.b), 0, 1) : 0;
    return { i, t };
  }
  function camera(p) {
    const a = stops[p.i].cam, n = stops[p.i + 1]; if (!n || !p.t) return a;
    if (calm.matches) return p.t < .5 ? a : n.cam;
    const b = n.cam, t = soft(p.t), far = Math.hypot(b.x - a.x, b.y - a.y) * Math.min(a.s, b.s) / vw;
    const lift = p.i === 0 || n === stops[stops.length - 1] ? 0 : clamp(far * .34, 0, .55);        // pull back a little on the way across
    const s = Math.exp(mix(Math.log(a.s), Math.log(b.s), t)) * (1 - lift * Math.sin(Math.PI * t));
    // move the middle in screen terms, so a zoom does not swing the ship sideways
    const k = Math.abs(a.s - b.s) < .01 ? t : (1 / a.s - 1 / Math.exp(mix(Math.log(a.s), Math.log(b.s), t))) / (1 / a.s - 1 / b.s);
    const m = mix(t, k, .6);
    return { s, x: mix(a.x, b.x, m), y: mix(a.y, b.y, m) };
  }

  /* ---------- drawing ---------- */
  const corner = r => { const x2 = r.x + r.w, y2 = r.y + r.h; ctx.moveTo(r.x + CUT, r.y); ctx.lineTo(x2 - CUT, r.y); ctx.lineTo(x2, r.y + CUT); ctx.lineTo(x2, y2 - CUT); ctx.lineTo(x2 - CUT, y2); ctx.lineTo(r.x + CUT, y2); ctx.lineTo(r.x, y2 - CUT); ctx.lineTo(r.x, r.y + CUT); ctx.closePath(); };
  const seen = r => { const m = 40, hw = vw / 2 / cam.s + m, hh = vh / 2 / cam.s + m; return r.x < cam.x + hw && r.x + r.w > cam.x - hw && r.y < cam.y + hh && r.y + r.h > cam.y - hh; };
  function draw(now) {
    const k = cam.s * px;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.setTransform(k, 0, 0, k, cv.width / 2 - cam.x * k, cv.height / 2 - cam.y * k);
    ctx.imageSmoothingQuality = 'high';
    const base = ship.ok ? ship : ship.old; if (!base) return;
    ctx.drawImage(base.el, 0, 0, W, H);
    const zoom = clamp((cam.s - 1.35) / .5, 0, 1);                  // far: the ship picture. near: each room's own
    if (ready(shipFilm)) { ctx.save(); ctx.beginPath(); for (const n in ROOMS) corner(ROOMS[n]); for (const r of OTHERS) corner(r); ctx.clip(); ctx.drawImage(shipFilm.el, 0, 0, W, H); ctx.restore(); }
    if (zoom > 0) for (const n in ROOMS) { const r = ROOMS[n];
      if (!r.img || !r.img.ok || !seen(r)) continue;
      const a = zoom * clamp((now - r.img.at) / 300, 0, 1); ctx.globalAlpha = a;
      ctx.drawImage(r.img.el, ...r.plate);
      if (ready(r.film) && r.film.want) { r.lit = r.lit || now; ctx.globalAlpha = a * clamp((now - r.lit) / 200, 0, 1); ctx.save(); ctx.beginPath(); corner(r); ctx.clip(); ctx.drawImage(r.film.el, r.x, r.y, r.w, r.h); ctx.restore(); }
      ctx.globalAlpha = 1; }
    const sx = clamp((W / 2 - cam.x) / W, -.6, .6), sy = clamp((H / 2 - cam.y) / H, -.6, .6);
    sky.style.transform = `translate3d(${(sx * 9).toFixed(3)}%, ${(sy * 9).toFixed(3)}%, 0) scale(${(1 + Math.log(Math.max(cam.s, .5)) * .035).toFixed(4)})`;
  }

  /* ---------- words, map, and which recordings play ---------- */
  let lit = -1;
  function words(p) {
    beats.forEach((b, i) => {
      const o = i === p.i ? clamp(1 - p.t / .38, 0, 1) : i === p.i + 1 ? clamp((p.t - .62) / .38, 0, 1) : 0;
      if (b.o !== o) { b.o = o; b.pin.style.opacity = o; b.pin.style.visibility = o ? 'visible' : 'hidden'; }
    });
    const at = p.t > .5 ? p.i + 1 : p.i;
    if (at !== lit) { lit = at; pins.forEach((a, id) => { const on = beats[at] && beats[at].el.id === id; a.classList.toggle('on', on); if (on) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); }); map.classList.toggle('off', !beats[at].room); }
  }
  function films(p) {
    const a = beats[p.i], b = beats[p.i + 1], c = beats[p.i + 2];
    for (const q of [a, b, c]) if (q && q.room && (q !== c || p.i > 0)) need(q.room);
    if (calm.matches) return;
    if (!shipFilm) shipFilm = film('ship'); run(shipFilm, true);
    for (const n in ROOMS) { const r = ROOMS[n], on = (a.room === r && p.t < .8) || (b && b.room === r && p.t > .2); if (!r.film) continue;
      if (on !== r.film.want) { if (on) r.lit = 0; run(r.film, on); }
      // the same moment everywhere: a figure crossing the room does not jump when the close recording takes over
      if (on && ready(r.film) && ready(shipFilm)) { const d = r.film.el.currentTime - shipFilm.el.currentTime; if (Math.abs(d) > .12 && Math.abs(d) < 11.8) r.film.el.currentTime = shipFilm.el.currentTime; } }
  }

  /* ---------- the loop runs only while the ship is on screen ---------- */
  let on = false, raf = 0, last = 0;
  function tick(now) {
    raf = 0; if (!on || document.hidden) return;
    const y = -voyage.getBoundingClientRect().top, p = where(y), to = camera(p), dt = Math.min(.05, (now - last) / 1000 || .016); last = now;
    if (!cam || calm.matches) cam = { ...to }; else { const g = 1 - Math.exp(-dt * 11); cam.s = Math.exp(mix(Math.log(cam.s), Math.log(to.s), g)); cam.x = mix(cam.x, to.x, g); cam.y = mix(cam.y, to.y, g); }
    words(p); films(p); draw(now);
    if (ship.ok) stage.classList.add('ready');
    const still = calm.matches && ship.ok && !Object.values(ROOMS).some(r => r.img && (!r.img.ok || now - r.img.at < 400));
    if (!still) raf = requestAnimationFrame(tick);
  }
  function wake() { if (!raf && on) raf = requestAnimationFrame(tick); }
  function rest() { run(shipFilm, false); for (const n in ROOMS) run(ROOMS[n].film, false); }

  document.documentElement.classList.add('live');
  measure();
  new IntersectionObserver(es => { on = es[es.length - 1].isIntersecting; bar.classList.toggle('landed', !on); if (on) wake(); else rest(); }).observe(stage);
  document.addEventListener('visibilitychange', () => { if (document.hidden) rest(); else wake(); });
  addEventListener('scroll', wake, { passive: true });
  let rt = 0; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (stage.clientWidth !== vw || Math.abs(stage.clientHeight - vh) > 1) { measure(); cam = null; } }, 120); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure);
  calm.addEventListener('change', () => { rest(); wake(); });
})();
