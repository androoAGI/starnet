/* The Arrival. The gesture, projection and suit assembly share a single clock.
   The press owns the spark. No timer or network reply can start the film. */
'use strict';
const Arrival = (() => {
  const HOLD = 1500, DURATION = 10200, REDUCED = 2400;
  const clamp = x => Math.max(0, Math.min(1, x));
  const smooth = x => { x = clamp(x); return x*x*(3-2*x); };
  const hash = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  const tau = Math.PI*2;
  function frame(ms, reduced) {
    const t = Math.max(0, Number.isFinite(ms) ? ms : 0) / 1000 * (reduced ? DURATION / REDUCED : 1);
    const rise = (start, length) => smooth((t-start)/length);
    return {
      t, done:t>=DURATION/1000, gather:rise(0,2.3), assemble:rise(1.55,3.05),
      land:rise(4.55,1.02), body:rise(5.58,.58), settle:rise(6.7,2.5),
      darkness:.98-.82*rise(4.4,4.35), reveal:rise(7.52,2.68),
      shade:rise(7.55,1.81), voice:rise(8.95,1.05),
      phase:t<1.55?'SIGNAL':t<4.55?'CONVERGENCE':t<5.56?'EMBODIMENT':t<6.52?'ARRIVAL':'CONTACT'
    };
  }

  // Move only the camera. The first conversation stays on the very same canvas.
  function framing(width, height) {
    return width < height*.95 ? [.5, .24] : [.316, .46];
  }

  // Integrate the actual press interval, including release between two slow frames.
  function charge(progress, held, dt) {
    return clamp(progress + Math.max(0, dt) / (held ? HOLD : -900));
  }

  // One owner per gesture. Capture continues outside the button, and a lost
  // window or cancelled touch releases the charge instead of igniting offscreen.
  function bindHold(hold, skip, change) {
    let owner = null;
    const start = key => {
      if (owner!==null || hold.hidden) return;
      owner=key; change(true);
    };
    const reset = () => {
      if (owner===null) return;
      owner=null; change(false);
    };
    const release = key => { if (key===owner) reset(); };
    const controller = new AbortController(), options = {signal:controller.signal};
    hold.addEventListener('pointerdown', e=>{
      if (e.button!==0 || !e.isPrimary) return;
      e.preventDefault();
      hold.setPointerCapture(e.pointerId);
      start(e.pointerId);
    }, options);
    for(const name of ['pointerup','pointercancel','lostpointercapture']){
      hold.addEventListener(name,e=>release(e.pointerId),options);
    }
    hold.addEventListener('contextmenu',e=>e.preventDefault(),options);
    // The pressure sound already acknowledges this gesture. Do not let the
    // station's delegated button click play a second sample on release.
    hold.addEventListener('click',e=>e.stopPropagation(),options);
    const keys = e => e.key===' ' || e.key==='Enter';
    hold.addEventListener('keydown', e=>{
      if(!keys(e))return;
      e.preventDefault();e.stopPropagation();
      if(!e.repeat)start(e.key);
    }, options);
    hold.addEventListener('keyup', e=>release(e.key),options);
    hold.addEventListener('blur',reset,options);
    window.addEventListener('blur',reset,options);
    document.addEventListener('visibilitychange',reset,options);
    hold.parentElement.addEventListener('keydown',e=>{
      if(e.key!=='Tab')return;
      e.preventDefault();
      (hold.hidden || e.target===hold ? skip : hold).focus({preventScroll:true});
    },options);
    hold.focus({preventScroll:true});
    return ()=>controller.abort();
  }

  // The same fixed population of splinters orbits the ember, traces the opening
  // and collapses into the body. Trails are sampled along their own paths.
  const sparks = Array.from({length:210}, (_, i) => ({
    seed:hash(i+51), a:hash(i+4)*tau, rate:.1+hash(i+51)*.23, offset:hash(i+1)
  }));
  function draw(ctx, input) {
    const {width:w, height:h, x, y, scale:s=3, sprite, reduced=false, waiting=false} = input;
    const f = frame(input.elapsed,reduced), t = f.t;
    const p = waiting ? clamp(input.progress || 0) : 1;
    const color = input.color || '#ffaa68', ice = '#a5dfff', white = '#f1feff';
    const u = Math.max(.72, Math.min(w,h)/810), R = Math.min(w*.34,h*.35);
    const cy = y-12*s, lift = reduced ? 0 : (1-f.land)*7.5*s;
    const open = smooth(t/1.64)*(1-f.land), fade = 1-f.settle;
    const time = reduced ? 0 : input.time == null ? t : input.time/1000;
    const breath = reduced ? .5 : .5+.5*Math.sin(time*2.8);
    const pulse = (at, width) => Math.exp(-Math.pow((t-at)/width,2));
    const strike = reduced ? 0 : pulse(.18,.23)+.56*pulse(5.63,.25)+.28*pulse(7.46,.3);
    const core = cy-lift*f.gather;
    ctx.save(); ctx.setTransform(1,0,0,1,0,0);
    // The floor is already there. Ease out the cold shadow as the suit gains weight.
    ctx.fillStyle='#01040a'; ctx.globalAlpha=(.975-.14*p-.835*smooth((t-3.4)/3.75));
    ctx.fillRect(0,0,w,h);
    ctx.globalCompositeOperation='screen';
    function glow(px,py,rx,ry,tint,alpha) {
      if (alpha < .002 || rx<=0 || ry<=0) return;
      ctx.save(); ctx.translate(px,py); ctx.scale(rx,ry);
      const g=ctx.createRadialGradient(0,0,0,0,0,1);
      g.addColorStop(0,tint); g.addColorStop(1,'rgba(0,0,0,0)');
      ctx.fillStyle=g; ctx.globalAlpha=clamp(alpha); ctx.fillRect(-1,-1,2,2); ctx.restore();
    }
    function arc(px,py,rx,ry,tilt,start,len,tint,alpha,line) {
      if (alpha<=0) return;
      ctx.globalAlpha=clamp(alpha); ctx.strokeStyle=tint; ctx.lineWidth=line*u;
      ctx.beginPath(); ctx.ellipse(px,py,rx,ry,tilt,start,start+len); ctx.stroke();
    }
    const energy = (.17+.08*breath+.5*p)*fade;
    glow(x,core,R*1.56,R*1.37,'#124687',energy);
    glow(x,core,R*.78,R*.91,color,.24*energy);
    // A bed of reflected light and the interrupted ellipses of the 0.16 floor.
    const floor = smooth((t-.05)/3.55)*fade;
    glow(x,y,R*1.27,R*.26,ice,.43*floor+.25*strike*f.land);
    glow(x,y,R*.52,R*.083,color,.55*floor);
    for (let ring=0;ring<4;ring++) {
      const r=(.29+ring*.179)*R;
      for(let k=0;k<5;k++){
        const a=k*tau/5+time*.08*(ring%2?1:-1);
        arc(x,y,r,r*.244,0,a,.99,ring%2?ice:color,floor*(.36-ring*.08),ring===0?1.35:.8);
      }
    }
    // A narrow slit broadens into the nested contours of the original breach.
    const slit = (1-smooth((t-2.25)/2.25));
    const reach = (6+35*p)*u+R*.85*smooth(t/.55);
    glow(x,core,30*u+R*(.24*p+.48*open),reach*1.33+28*u,ice,slit*(.38+.4*p));
    glow(x,core,(7+14*p)*u,reach*1.42,white,slit*.86);
    glow(x,core,R*(.26+.77*strike),u*(1+7*strike),white,slit*(.36+.52*p));
    ctx.globalAlpha=slit; ctx.fillStyle=white;
    ctx.fillRect(Math.round(x-u),Math.round(core-reach),Math.ceil(2*u),Math.ceil(2*reach));
    const breach = smooth((t-.25)/2)*(1-smooth((t-4.1)/1.53));
    if (breach>0) {
      const height=R*(.56+.27*breach);
      for(let layer=0;layer<9;layer++){
        const wide=(.16+layer*.046)*R*breach;
        ctx.strokeStyle=layer%3===0?ice:color;
        ctx.globalAlpha=(.15+(8-layer)*.061)*breach; ctx.lineWidth=(layer===0?1.85:1.02)*u;
        ctx.beginPath();
        for(let j=0;j<=96;j++){
          const a=j/96*tau;
          const wave=(Math.sin(a*5+time*1.04+layer*.8)+.52*Math.sin(a*11-time*2.5+layer))*.033*R*breach;
          const px=x+Math.sin(a)*(wide+wave),py=core+Math.cos(a)*(height+layer*.025*R+wave);
          if(!j)ctx.moveTo(px,py);else ctx.lineTo(px,py);
        }
        ctx.closePath();ctx.stroke();
      }
      if(!reduced)for(let k=0;k<3;k++){
        const a=time*(.25+k*.12)+k*2.1, tilt=-.71+k*.65, rx=R*(.84+k*.19), ry=R*(.22+k*.08);
        arc(x,core,rx,ry,tilt,a,4.6,k%2?color:ice,.24*breach,.78);
        arc(x,core,rx,ry,tilt,a+4.26,.34,white,.72*breach,1.4);
      }
    }
    if(!reduced && f.land<1){
      for(let i=0;i<sparks.length;i++){
        const {a,seed,rate,offset}=sparks[i];
        const cycle=(time*rate*.48+offset)%1;
        const angle=a+time*rate+cycle*1.8;
        const radius=(1-cycle)*R*(.52+seed*1.75)*(1-.55*p+.62*open)*(1-f.assemble*.9);
        const px=x+Math.cos(angle)*radius, py=core+Math.sin(angle)*radius*.72;
        const size=(i%11===0?3.3:1.55)*u;
        ctx.globalAlpha=(.3+.7*cycle)*(.25+.75*p)*(1-f.land);
        ctx.fillStyle=i%5===0?white:i%2===0?ice:color;
        ctx.fillRect(Math.round(px),Math.round(py),size,size);
        if(i%3===0) {
          const past=angle-.13*(.4+p), r=radius*(1.05+.15*p);
          ctx.strokeStyle=ctx.fillStyle; ctx.globalAlpha*=.38; ctx.lineWidth=u;
          ctx.beginPath();ctx.moveTo(px,py);ctx.lineTo(x+Math.cos(past)*r,core+Math.sin(past)*r*.72);ctx.stroke();
        }
      }
    }
    // One real charge ring. A release runs the same arc backwards.
    if(waiting) {
      const r=R*.24;
      for(let i=0;i<4;i++){
        const a=i*tau/4;
        arc(x,cy,r,r,0,a+.056,tau/4-.112,ice,.3+.12*breath,1.12);
        arc(x,cy,r+6*u,r+6*u,0,a-.026,.052,white,.65,1.6);
      }
      arc(x,cy,r,r,0,-Math.PI/2,tau*p,white,.96,3);
      glow(x,cy,20*u,20*u,white,.68+.26*breath);
    }
    glow(x,core,R*(1+strike),R*.017,ice,strike*.8);
    // Short discharges travel inward along branching paths. Each path has
    // a stable shape for its lifetime and meets the helmet as it forms.
    const mind=smooth((t-1.36)/1.45)*(1-smooth((t-4.28)/1.06));
    const head=core-(10*s+R*.064)*mind;
    if(!reduced && mind>0) {
      for(let i=0;i<32;i++){
        const {a,rate,seed,offset}=sparks[i*5];
        const phase=(t*(.5+rate)+offset)%1;
        const intensity=mind*Math.sin(Math.PI*phase);
        const bend=Math.cos(a*4+time*.7)*.14;
        const reach=R*(.54+seed*1.24);
        let lastX=x, lastY=head;
        for(let j=1;j<=18;j++){
          const q=j/18;
          const angle=a+bend*q+(hash(i*97+j)-.5)*.15;
          const px=x+reach*q*Math.cos(angle);
          const py=head+reach*q*.69*Math.sin(angle);
          const hot=Math.max(0,1-Math.abs(q+phase-1)*6);
          ctx.globalAlpha=intensity*(.15+.78*hot)*(1-.7*q);
          ctx.strokeStyle=hot>.65?white:i%3===0?color:ice;
          ctx.lineWidth=(.72+hot)*u;
          ctx.beginPath();ctx.moveTo(lastX,lastY);ctx.lineTo(px,py);ctx.stroke();
          if(hot>.8){
            ctx.fillStyle=white;
            ctx.fillRect(px-u,py-u,2.4*u,2.4*u);
          }
          lastX=px;lastY=py;
        }
      }
      glow(x,head,R*.34,R*.34,ice,.62*mind);
    }
    // A shard is an actual piece of the chosen suit. It joins head first, then
    // shoulders, hands and feet. All pieces share the live body's boot anchor.
    if(sprite && t>1.45 && f.body<1) {
      const ratio=sprite.width/128 || 1;
      const distance = Math.min(R,210*u);
      const size = s+(reduced?0:Math.max(0,R*.029-s)*mind);
      const anchor = y-lift+(size-s)*12;
      ctx.save(); ctx.globalCompositeOperation='source-over'; ctx.imageSmoothingEnabled=false;
      for(let row=0;row<20;row++)for(let col=0;col<10;col++){
        const i=row*10+col, j=hash(i+112);
        const at=1.45+row*.076+j*.53;
        const v=smooth((t-at)/1.16), visible=smooth((t-at)/.7);
        if(!visible) continue;
        const angle=hash(i+101)*tau+(1-v)*1.25;
        const r=reduced?0:(1-v)*(.3+hash(i+29)*.82)*distance;
        const dx=x+(col*4-20)*size+Math.cos(angle)*r;
        const dy=anchor+(row*2-36)*size+Math.sin(angle)*r*.78;
        ctx.globalAlpha=visible*(.14+.86*v)*(1-f.body);
        ctx.drawImage(sprite,(44+col*4)*ratio,(64+row*2)*ratio,4*ratio,2*ratio,dx,dy,4*size,2*size);
      }
      ctx.restore();
      if(!reduced){
        const scan=anchor-size*28*(1-smooth((t-2.4)/2));
        glow(x,scan,17*size,1.3*size,white,.75*smooth((t-2.25)/.8)*(1-smooth((t-4)/.64)));
        glow(x,head,28*size,.85*size,ice,.7*mind);
      }
    }
    // The floor takes the impact once, then the shoulders turn in the room.
    const impact=clamp((t-5.54)/1.83);
    if(!reduced && impact>0 && impact<1)for(let k=0;k<3;k++){
      const r=R*(.15+2.52*clamp(impact-k*.061));
      arc(x,y,r,r*.28,0,0,tau,ice,(1-impact)*.55/(k+1),2-k*.35);
    }
    glow(x,cy,31*s,34*s,ice,f.land*fade*.12+.12*strike);
    if(!reduced)glow(x,y-20*s,25*s,1.4*s,ice,.56*pulse(7.57,.23));
    ctx.restore(); return f;
  }
  // The lights keep their distance until a keystroke draws them close.
  // Only timing comes through here. A submitted answer releases the ring.
  function drawEcho(ctx, now, x, y, s, color, pulse, answeredAt, opacity=1) {
    const t = now/1000;
    const age = answeredAt ? clamp((now-answeredAt)/1100) : 1;
    const swell = Math.sin(age*Math.PI);
    ctx.save(); ctx.setTransform(1,0,0,1,0,0);
    ctx.globalCompositeOperation = 'screen';
    for (let i=0; i<40; i++) {
      const { a, rate, offset:shift, seed:reach } = sparks[i*3];
      const speed = 1+rate;
      const theta = 3*a + t*(.1+speed*.14);
      const r = s*(13 + (10+reach*16)*(1-.79*pulse) + 14*swell);
      const u = Math.max(1, Math.round(s*(.32+.34*shift)));
      const px = Math.round(x+Math.cos(theta)*r);
      const py = Math.round(y+s*(-8+Math.sin(t*speed+i)*3)+Math.sin(theta)*r*.57);
      ctx.fillStyle = i%4===0 ? color || '#ffad67' : '#b5edff';
      ctx.globalAlpha = opacity*(.46+.49*pulse+.05*swell)*(.68+.32*Math.sin(t*2.2+i));
      ctx.fillRect(px,py,u,u);
      if (i%3===0) ctx.fillRect(px+2*u,py,u,u);
    }
    ctx.restore();
  }
  return { HOLD, DURATION, REDUCED, frame, framing, charge, bindHold, draw, drawEcho };
})();
if(typeof module!=='undefined'&&module.exports)module.exports=Arrival;
