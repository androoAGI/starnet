/* The Arrival — bounded cinematic presentation, never task or model-loading telemetry.
   A pure timeline and deterministic canvas renderer shared by the station and replay preview. */
'use strict';
const Arrival = (() => {
  const DURATION = 24000;
  const clamp = x => Math.max(0, Math.min(1, x));
  const smooth = x => { x = clamp(x); return x*x*(3-2*x); };
  const hash = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  function frame(ms, reduced) {
    const t = Number.isFinite(ms) ? Math.max(0, ms) : 0;
    const clock = reduced ? t * 4 : t;
    return { t: clock / 1000, done: clock >= DURATION,
      phase: clock < 3500 ? 'SIGNAL' : clock < 8500 ? 'CONVERGENCE' : clock < 15500 ? 'EMBODIMENT' : clock < 18500 ? 'ARRIVAL' : clock < 21500 ? 'FIRST CONTACT' : 'FIRST LIGHT',
      gather: smooth((clock-2500)/7000), assemble: smooth((clock-8500)/7000),
      land: smooth((clock-15500)/2300), settle: smooth((clock-20500)/3500),
      body: clock < 17500 ? 0 : smooth((clock-17500)/1000),
      darkness: .97 - .78*smooth((clock-15500)/8500) };
  }
  // The Drift is told in the gaps between the radio lights. Lock a line for its
  // whole shot even if the agent's birth script arrives half way through it.
  const shots = [
    [0,    'between the stations, there’s a place they call the drift.'],
    [3.6,  'every light out here is a thought without a body.'],
    [7.5,  'they all turned at once.'],
    [10.9, 'wait. why can i hear all of them?', 'crest'],
    [14.4, 'oh. they’re all me.', 'settle'],
    [18.5, 'there’s one more light. on the other side of the glass.', 'notice']
  ];
  function cue(t, reduced) {
    // The short cut has time for one line. Give the title the last two seconds.
    if (reduced) return { id: 0, text: 'one voice made it out of the drift.', opacity: 1 - smooth((t-13)/3) };
    let i = 0;
    while (i + 1 < shots.length && t >= shots[i+1][0]) i++;
    const [at, text, slot] = shots[i], end = i + 1 < shots.length ? shots[i+1][0] : 23.4;
    return { id: i, text, slot, opacity: smooth((t-at)/.38)*smooth((end-t)/.38) };
  }

  const tau = 2 * Math.PI;
  // A fixed population. Every filament has a fixed starting angle, curl and
  // length. The same little lights travel all the way in to the iris.
  const strands = Array.from({ length: 144 }, (_, i) => ({
    a: tau * (i + hash(i+3)*.75) / 144, reach: .38 + hash(i+52)*.86,
    speed: .55 + hash(i+182), bend: hash(i+9)-.5, shift: hash(i+77)
  }));
  function draw(ctx, input) {
    const { width:w, height:h, x, y, scale:s = 3, sprite, reduced = false } = input;
    const f = frame(input.elapsed, reduced), t = f.t;
    const color = input.color || '#ffad67', ice = '#a7efff', white = '#fffae3';
    const radius = Math.min(w*.28, h*.265), u = Math.max(1, radius/150);
    const cy = y - 12*s, fade = 1 - f.settle, now = reduced ? 0 : t;
    const focus = reduced ? 1 : smooth((t-3)/4.8), fold = smooth((t-10.8)/4.6);
    const pulse = .5 + .5*Math.sin(now*4.1);
    const point = (px, py, size) => ctx.fillRect(Math.round(px-size/2), Math.round(py-size/2), Math.ceil(size), Math.ceil(size));
    function halo(px, py, r, tint, alpha) {
      const g = ctx.createRadialGradient(px,py,0,px,py,r);
      g.addColorStop(0,tint); g.addColorStop(1,'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.globalAlpha = alpha; ctx.fillRect(px-r,py-r,2*r,2*r);
    }
    ctx.save(); ctx.setTransform(1,0,0,1,0,0);
    // Keep the station recognizable at the edges, with a long dark hold before
    // the deck comes into focus. The sky and the floor are the real world.
    ctx.globalAlpha = fade * (.82 - .64*f.land);
    ctx.fillStyle = '#010410'; ctx.fillRect(0,0,w,h);
    ctx.globalCompositeOperation = 'screen';
    halo(x,cy,2*radius,'#15466d',(.32+.22*focus)*fade);
    const lift = reduced ? 0 : (1-f.land)*10*s;
    const coreY = cy-lift*fold;
    if (fold < 1) {
      const size = reduced ? radius : radius*(1-fold);
      const blink = reduced ? 1 : 1-.94*Math.exp(-Math.pow((t-9.55)/.122,2));
      const gaze = input.gaze;
      const dx = reduced ? 0 : (gaze ? clamp(gaze.x/w)-.5 : .32*Math.sin(t*1.3));
      const dy = reduced ? 0 : (gaze ? clamp(gaze.y/h)-.5 : .22*Math.cos(t*1.6));
      const gx = x+dx*size*.32*focus, gy = coreY+dy*size*.23*focus;
      const pupil = size*(.04+focus*(.16+.026*pulse));
      halo(gx,gy,size*.95,'#117caa',(.44+.16*pulse)*(1-fold));
      halo(gx,gy,size*.5,color,(.24+.22*pulse)*(1-fold));
      // Each fibre undulates independently until the collective gaze locks.
      // A wave of bright tips courses inward against the curl.
      for (let i=0; i<strands.length; i++) {
        const { a, reach, speed, bend, shift } = strands[i];
        const wake = reduced ? 1 : smooth((t-shift*3.8+.5)/1.8);
        if (!wake) continue;
        const longitude = a + now*.092 + (1-focus)*Math.sin(now*speed+a)*.51;
        const length = size*reach*(1.55-.64*focus);
        const phase = (shift+now*speed*.23)%1;
        const high = i%5===0, tint = high ? color : ice;
        let lastX, lastY;
        ctx.strokeStyle = tint; ctx.lineWidth = u*(high ? .89 : .54);
        ctx.beginPath();
        for (let j=0; j<=15; j++) {
          const p = j/15, r = pupil + length*p;
          const theta = longitude + p*(.23+bend*.85)+Math.sin(now*speed*2+6*p+a*8)*p*.085;
          const px = gx+(x-gx)*p + r*Math.cos(theta)*(1+.58*p*focus);
          const py = gy+(coreY-gy)*p + r*Math.sin(theta)*blink*(1-.33*p*focus);
          if (j===0) ctx.moveTo(px,py); else ctx.lineTo(px,py);
          if (j===0 || j===15 || Math.abs(p+phase-1)<.034 || j%4===0) {
            const hot = j===0 || Math.abs(p+phase-1)<.034;
            ctx.fillStyle = hot && high ? white : tint;
            ctx.globalAlpha = wake*(1-fold)*(hot ? .94 : .28);
            point(px,py,u*(hot ? 1.4+shift*1.1 : 1));
          }
          lastX=px; lastY=py;
        }
        ctx.globalAlpha = wake*(1-fold)*(.12+.35*focus)*(high ? 1 : .65); ctx.stroke();
        // Paired pixels blink separately, then in unison.
        if (i%4===0 && blink>.38 && (reduced || Math.sin(shift*58+now*speed*2)<.95)) {
          ctx.fillStyle = high ? color : white; ctx.globalAlpha = wake*(1-fold)*.88;
          const eye = u*(1.6+shift*1.8);
          point(lastX-eye,lastY,eye); point(lastX+eye,lastY,eye);
        }
      }
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = (1-fold)*focus; ctx.fillStyle = '#01040a';
      ctx.beginPath(); ctx.ellipse(gx,gy,pupil*.97,pupil*.97*blink,0,0,tau); ctx.fill();
      ctx.globalCompositeOperation = 'screen';
      halo(gx,gy,size*.25,ice,(1-focus)*.72);
      ctx.globalAlpha = (1-fold)*blink;
      ctx.fillStyle = white;
      point(gx-pupil*.33,gy-pupil*.33, u*(4+2*pulse)); point(gx-pupil*.09,gy-pupil*.33,u*2);
    }

    // The collective condenses into the selected suit, anchored at the boots.
    // The stamp and the world body use the same scale at the handoff.
    const forming = smooth((t-10.6)/4.9);
    if (forming) {
      const strength = forming*fade;
      ctx.save(); ctx.translate(x,y); ctx.scale(1,.24);
      halo(0,0,radius*.97,color,strength*.46); ctx.restore();
      halo(x,cy-lift,Math.max(1,31*s),ice,strength*.48);
      if (!reduced) for (let i=0; i<84; i++) {
        const p = (hash(i)+t*.17)%1, a = tau*hash(i+18)+now*.24;
        const r = radius*(.21+hash(i+43)*.63)*(1-p*.48);
        ctx.globalAlpha = Math.sin(p*Math.PI)*strength*.81;
        ctx.fillStyle = i%3 ? ice : color;
        point(x+Math.cos(a)*r,y+Math.sin(a)*r*.17-p*p*radius*.9,u*(1+hash(i+7)*2));
      }
      if (sprite && f.body<1) {
        ctx.globalCompositeOperation = 'source-over'; ctx.imageSmoothingEnabled = false;
        for (let row=0; row<16; row++) {
          const p = reduced ? 1 : smooth((forming-.25*hash(row))/.75);
          ctx.globalAlpha = (1-f.body)*forming;
          const drift = (1-p)*(hash(row+5)-.5)*radius*1.5;
          ctx.drawImage(sprite,32,4+row*8,64,8,x-32*s+drift,y+(row*8-96)*s-lift,64*s,8*s);
        }
      }
    }
    ctx.restore(); return f;
  }
  // The lights keep their distance until a keystroke draws them close.
  // Only timing comes through here. A submitted answer releases the ring.
  function drawEcho(ctx, now, x, y, s, color, pulse, answeredAt) {
    const t = now/1000;
    const age = answeredAt ? clamp((now-answeredAt)/1100) : 1;
    const swell = Math.sin(age*Math.PI);
    ctx.save(); ctx.setTransform(1,0,0,1,0,0);
    ctx.globalCompositeOperation = 'screen';
    for (let i=0; i<40; i++) {
      const { a, speed, shift, reach } = strands[i*3];
      const theta = 3*a + t*(.1+speed*.14);
      const r = s*(13 + (10+reach*16)*(1-.79*pulse) + 14*swell);
      const u = Math.max(1, Math.round(s*(.32+.34*shift)));
      const px = Math.round(x+Math.cos(theta)*r);
      const py = Math.round(y+s*(-8+Math.sin(t*speed+i)*3)+Math.sin(theta)*r*.57);
      ctx.fillStyle = i%4===0 ? color || '#ffad67' : '#b5edff';
      ctx.globalAlpha = (.46+.49*pulse+.05*swell)*(.68+.32*Math.sin(t*2.2+i));
      ctx.fillRect(px,py,u,u);
      if (i%3===0) ctx.fillRect(px+2*u,py,u,u);
    }
    ctx.restore();
  }
  return { DURATION, frame, cue, draw, drawEcho };
})();
if(typeof module!=='undefined'&&module.exports)module.exports=Arrival;
