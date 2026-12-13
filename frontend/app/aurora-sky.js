/* StarNet orbital and aerial backdrops. Each scene has one distant image, a
   small picker thumbnail and a few close details on the world's existing clock.
   The Void also carries a separate crescent with independent parallax. */
'use strict';

const AuroraSky = (() => {
  const on = typeof Image === 'function';
  // The second coordinate anchors the focal point on a narrow screen.
  const scenes = {
    void: ['cloud', .5], galaxy: ['galaxy', .34], belt: ['belt', .73],
    nursery: ['nursery', .38], ocean: ['ocean', .28], city: ['city', .53]
  };
  const covers = id => on && Object.prototype.hasOwnProperty.call(scenes, id);
  const info = { current: null, heldPixels: 0, ready: false };
  let active = null, backing = null;
  let lastX, lastY, lastW, lastH, since, cached = false;
  let seed = 39413;
  const rnd = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
  const stars = Array.from({ length: 63 }, () => [rnd(), rnd(), rnd(), rnd(), rnd(), rnd()]);

  function dropFrame() {
    if (backing) backing.width = backing.height = 0;
    backing = null;
    cached = false;
    lastW = lastH = undefined;
  }

  function release() {
    dropFrame();
    if (active) {
      active.job?.abort();
      active.plate?.close?.();
      active.planet?.close?.();
      active = null;
    }
    info.current = null;
    info.heldPixels = 0;
    info.ready = false;
  }

  // Abort pending downloads and close late bitmap decodes even if the user
  // switched away and then came back to the same backdrop.
  async function source(slot, name, key) {
    const path = 'assets/meridian-' + name + '.webp';
    try {
      let a;
      if (slot.job) {
        const response = await fetch(path, { signal: slot.job.signal });
        if (!response.ok) throw Error('Missing backdrop');
        const blob = await response.blob();
        if (slot !== active) return;
        a = await createImageBitmap(blob);
      } else {
        a = new Image();
        a.src = path;
        await a.decode();
      }
      if (slot !== active || slot.failed) { a.close?.(); return; }
      slot[key] = a;
      info.heldPixels += a.width * a.height;
      cached = false;
    } catch (_) {
      if (slot !== active) return;
      if (key === 'plate') {
        // The procedural renderer is the fallback for a missing scene.
        slot.failed = true;
        slot.job?.abort();
        slot.planet?.close?.();
        slot.planet = null;
        info.heldPixels = 0;
      }
    }
    if (key === 'planet') slot.loadingPlanet = false;
    info.ready = !!slot.plate && !slot.loadingPlanet;
    if (typeof World !== 'undefined') World.wakeIn?.();
  }

  function select(id) {
    if (active?.id === id) return active;
    release();
    const useBitmap = typeof createImageBitmap === 'function' && typeof AbortController === 'function' &&
      typeof fetch === 'function' && typeof location !== 'undefined' && location.protocol !== 'file:';
    const slot = active = { id, job: useBitmap ? new AbortController() : null, loadingPlanet: id === 'void' };
    info.current = id;
    source(slot, scenes[id][0], 'plate');
    if (slot.loadingPlanet) source(slot, 'orbit', 'planet');
    return slot;
  }

  // The picker must never load all six large sources or change the live scene.
  const chips = new Map(), previewJobs = new WeakMap();
  function chip(id) {
    if (!chips.has(id)) {
      const im = new Image();
      im.src = 'assets/horizons/' + id + '.webp';
      chips.set(id, im);
    }
    return chips.get(id);
  }

  async function preview(cv, id) {
    if (!covers(id)) return false;
    const a = chip(id);
    previewJobs.set(cv, id);
    try {
      if (!a.complete || !a.naturalWidth) await a.decode();
      if (previewJobs.get(cv) !== id || cv.isConnected === false) return true;
      cv.getContext('2d').drawImage(a, 0, 0, cv.width, cv.height);
      return true;
    } catch (_) { return false; }
  }

  function sky(c, w, h, now, cam, still, id) {
    if (!covers(id) || !w || !h) return false;
    const slot = select(id);
    if (slot.failed) return false;
    if (!slot.plate) {
      const a = chip(id);
      if (a.complete && a.naturalWidth) c.drawImage(a, 0, 0, w, h);
      else { c.fillStyle = '#06101c'; c.fillRect(0, 0, w, h); }
      return true;
    }
    const s = cam?.scale || 1, t = still ? 0 : now / 1000;
    const cx = (w / 2 - (cam?.panX || 0)) / s, cy = (h / 2 - (cam?.panY || 0)) / s;
    const offset = Math.tanh((cx - 1780) / 1230), ay = Math.tanh((cy - 110) / 400);
    const dw = Math.max(w * 1.106, h * 1.885), dh = dw * .5625;
    const left = (w - dw) * scenes[id][1] - dw * (id === 'void' ? .034 : .024) * offset;
    const top = id === 'void' ? -dh * (.029 + .021 * ay) : (h - dh) * .5 - dh * .021 * ay;
    const r = Math.min(w * .226, h * .20), x = w * (.173 - .167 * offset), y = h * (.268 - ay * .131);
    c.save();
    c.imageSmoothingEnabled = true;
    c.globalAlpha = 1;
    // Blit from the source throughout pan and resize. Cache only once the camera
    // has settled, and never allocate a full-resolution extra layer on large screens.
    const qx = Math.round(cx * 10), qy = Math.round(cy * 10);
    if (w !== lastW || h !== lastH || qx !== lastX || qy !== lastY) {
      lastW = w; lastH = h; lastX = qx; lastY = qy; since = now; cached = false;
    }
    const cacheable = info.ready && w * h <= 2400000 && now - since > 145;
    if (!cached) {
      let dest = c;
      if (cacheable) {
        if (!backing) backing = document.createElement('canvas');
        if (backing.width !== w) backing.width = w;
        if (backing.height !== h) backing.height = h;
        dest = backing.getContext('2d', { alpha: false }) || c;
        dest.imageSmoothingEnabled = true;
        cached = dest !== c;
      }
      dest.drawImage(slot.plate, left, top, dw, dh);
      if (slot.planet) dest.drawImage(slot.planet, x - 1.25 * r, y - 1.25 * r, 2.5 * r, 2.5 * r);
    }
    if (cached) c.drawImage(backing, 0, 0);
    if (id === 'ocean' || id === 'city') surface(c, id, t, left, top, dw);
    else starfield(c, w, h, t, cx, cy, x, y, r, offset, slot, still);
    c.restore();
    return true;
  }

  function starfield(c, w, h, t, cx, cy, x, y, r, offset, slot, still) {
    if (slot.id === 'belt' && !still) {
      for (let i = 0; i < 6; i++) {
        const cycle = (t * .097 + i * .327) % 1;
        if (cycle > .18) continue;
        const p = cycle / .18, [u, v] = stars[i];
        const X = w * (u * .97 + .17 - .25 * p), Y = h * (v * .72 + .24 * p);
        c.globalAlpha = .72 * Math.sin(p * Math.PI);
        c.strokeStyle = '#ffc77a'; c.lineWidth = p > .5 ? 1.25 : 1;
        c.beginPath(); c.moveTo(X, Y); c.lineTo(X + w * .009, Y - h * .00864); c.stroke();
      }
    }
    const pix = Math.min(1.6, Math.max(1, h / 850));
    for (let i = 0; i < stars.length; i++) {
      const [u, v, a, b, d, e] = stars[i];
      const X = Math.round(((u + 10 - (cx * (.018 + .036 * d) - t * (.24 + b * .36)) / w) % 1) * w);
      const Y = Math.round(((v + 10 - (cy * (.024 + .046 * d) + t * .08) / h) % 1) * h);
      if (slot.planet && (X - x) * (X - x) + (Y - y) * (Y - y) < r * r * 1.05) continue;
      const pulse = .63 + .34 * Math.sin(t * (.36 + a * .53) + b * 37);
      c.globalAlpha = pulse * (.62 + e * .38);
      c.fillStyle = a < .34 ? '#ffd5a2' : a > .72 ? '#a5dfff' : '#e1f0ff';
      c.fillRect(X, Y, pix * (b + .9), pix * (b + .9));
      if (i < 13) {
        c.globalAlpha = pulse * .38;
        c.fillRect(X - 3 * pix, Y, 7 * pix, pix);
        c.fillRect(X, Y - 3 * pix, pix, 7 * pix);
      }
    }
    c.globalAlpha = 1;
    if (!still) {
      const phase = (t + 21) % 104 / 104;
      transit(c, w, h, phase, t, offset, 0);
      transit(c, w, h, (phase + .38) % 1, t, offset, 1);
    }
  }


  // Traffic follows the two actual bridge decks. The beacons are pinned to
  // towers in plate coordinates, so a resize or pan cannot separate them.
  const lamps=[[826,206],[1007,236],[746,846],[1098,784],[202,313],[270,390],[1707,516],[1636,489]];
  function surface(c,id,t,left,top,dw){
    c.translate(left,top);c.scale(dw/1920,dw/1920);
    if(id==='city'){
        for(let i=0;i<lamps.length;i++){
            const [x,y]=lamps[i],a=.55+.45*Math.sin(2.4*t+Math.floor(i/2)*2);
            c.globalAlpha=a*.34;c.fillStyle='#fe4a27';c.fillRect(x-3,y-3,6,6);
            c.globalAlpha=a;c.fillStyle='#ffd2a1';c.fillRect(x-1,y-1,2,2);
        }
        for(let i=0;i<14;i++){
            const r=(t*(.028+.002*(i%3))+i*.382)%1,p=i&1?1-r:r;
            const x=i<7?778+403*p:757+433*p,y=(i<7?234+66*p:882-78*p)+(i&1?2:-2);
            c.globalAlpha=.83*Math.min(1,10*r,10*(1-r));c.fillStyle=i&1?'#e5fbff':'#ff5531';
            c.fillRect(x,y,4,1.65);
        }
    }else{
        for(let i=0;i<45;i++){
            const [u,v,a,b]=stars[i],f=.5+.5*Math.cos(t*(.94+a*1.3)+b*33);
            if(f<.54)continue;
            c.globalAlpha=.63*f*f*f;c.fillStyle='#b5edff';
            c.fillRect(130+u*375+3*f,49+v*246+a*3,2+5*b,1.25);
        }
    }
    // Faint wakes, tapering into the dark shipping channels.
    for(let j=0;j<2;j++){
        const sea=id==='ocean',p=(t/(j?132:107)+(j?.29:.13))%1;
        const x=(sea?20:j?532:475)+(j?1-p:p)*(sea?1880:j?558:825),y=sea?(j?516:468):(j?1000:480);
        const tail=j?1:-1,fade=Math.min(1,p*10,(1-p)*10);
        c.fillStyle='#bef0f7';
        for(let i=1;i<=5;i++){
            c.globalAlpha=fade*(6-i)*.056;
            c.fillRect(x+tail*i*3,y+i*.64,3.25,1.15);
            c.fillRect(x+tail*i*3,y-i*.64,3.25,1.15);
        }
        c.globalAlpha=fade*.88;c.fillRect(x-1.5,y-.85,4,1.7);
        c.fillStyle='#ed9549';c.fillRect(x+tail*2,y-1,1.5,2);
    }
  }

  function transit(c,w,h,p,t,offset,j){
    const x=w*(j?1.26-1.5*p:p*1.67-.33)-offset*w*.085;
    const y=h*(j?.075+.18*p:.28-.215*p);
    if(x<-90||x>w+90)return;
    const k=Math.max(.54,Math.min(w/1180,h/800))*(j?.57:.83);
    c.save();c.translate(x,y);c.rotate(j?-.066:-.112);c.scale(j?-k:k,k);
    c.fillStyle='#081121';c.fillRect(-16,-3,29,8);c.fillRect(-9,-6,9,11);c.fillRect(12,-1,6,5);
    c.fillStyle='#758b9c';c.fillRect(-9,-6,9,2);c.fillRect(1,-3,11,2);
    c.fillStyle='#49607a';c.fillRect(-12,-3,9,3);c.fillRect(12,-1,5,2);
    for(let b of [-2,2]){c.fillStyle='#81ddff';c.fillRect(-17,b,3,2);c.fillStyle='#43bcff65';c.fillRect(-27,b,11,1);c.fillStyle='#63bbff30';c.fillRect(-49,b,24,1)}
    c.fillStyle='#ffbb61';c.fillRect(5,0,2,1.8);c.fillRect(9,0,2,1.8);
    if(Math.sin(t*2.1+j)>.59){c.fillStyle='#ff7455';c.fillRect(-4,-7,2,2)}
    c.restore();
  }
  // Photographs and paper miniatures are only stamped while preparing an
  // existing prop or nameplate. Nothing flickers and none carry work state.
  function keepsake(g,x,y,w,h,style,a=0,skew=0){
    g.save();g.translate(x,y);g.rotate(a);g.scale(w/36,h/43);if(skew)g.transform(1,skew,0,1,0,0);
    const rect=(x,y,w,h,c)=>{g.fillStyle=c;g.fillRect(x,y,w,h)};
    const shape=(v,c)=>{g.beginPath();g.moveTo(v[0],v[1]);for(let i=2;i<v.length;i+=2)g.lineTo(v[i],v[i+1]);g.closePath();g.fillStyle=c;g.fill()};
    rect(1,2,37,43,'#0c1014c9');rect(-1,-1,38,45,'#31261e');
    if(style==='memo'){
        rect(0,0,36,43,'#e5b262');rect(0,0,35,2,'#f5d799');
        rect(4,5,5,4,'#9b4333');
        // Graphite loops break into short lines at this scale.
        for(let i=0;i<3;i++){
            let t=14+i*7;g.beginPath();g.moveTo(5,t+2);
            g.bezierCurveTo(13,t-6,10,t+5,18,t);g.lineTo(27-i*4,t-1);g.lineWidth=2;g.strokeStyle='#45383a';g.stroke();
        }
        shape([26,43,36,33,36,43],'#283441');shape([25,42,25,33,35,33],'#fff1b7');
    }else{
        rect(0,0,36,43,'#e2d2aa');rect(1,0,35,1.8,'#fff4d8');
        const sea=style==='coast',wood=style==='forest';
        rect(3,4,30,30,wood?'#b27663':sea?'#497b9b':'#324762');
        rect(3,17,30,14,wood?'#e4ab65':sea?'#ea9a67':'#85bec7');
        const u=sea?23:14;
        shape([u-6,15,u-4,10,u+3,10,u+6,14,u+4,19,u-3,20],sea?'#fff0ac':'#e8d2bb');
        shape([3,22,12,18,20,24,27,20,33,14,33,29,3,29],'#425c73');
        shape([3,17,14,26,22,23,33,29,33,34,3,34],'#162832');
        rect(3,28,30,4,sea?'#5990a0':'#365669');rect(17,29,10,1.7,'#efc799');
        if(wood){for(const x of [6,12,26])shape([x-3,30,x,16+x%7,x+4,30],'#132e32')}rect(6,37,10,1.4,'#9e7960');
    }
    if(style!=='frame'){rect(9,-3,17,7,'#ebddacbe');rect(10,-3,15,1,'#ffefce')}
    g.restore()
  }

  return {
    on, patina: on, keepsake, covers, release, sky, preview,
    rendering: id => active?.id === id && !active.failed,
    _dbgState: () => ({ ...info, width: lastW || 0, height: lastH || 0 }),
    _dbgLosePixels() {
      if (!backing) return 0;
      backing.getContext('2d').clearRect(0, 0, backing.width, backing.height);
      return 1;
    }
  };
})();
