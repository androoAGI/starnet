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

  // Keep the controls, the timer and the pose sampler on the same scene clock.
  // World owns the camera and the transition into the interview.
  function mount({ reduced, getAgent, clock, schedule, onIgnite, onOpen, onFinish }) {
    const stamp = document.createElement('canvas');
    stamp.width = stamp.height = 384;
    const pen = stamp.getContext('2d');
    pen.scale(3, 3);
    // The selected suit may still be loading. Cache only a successful draw.
    function stampBody() {
      if (typeof SPRITES === 'undefined' || !SPRITES.ready) return false;
      const pose = Object.assign({}, getAgent(), {
        px:64, py:100, state:'idle', dir:'north', seated:false, sitting:false, working:false,
        glance:null, _rA:null, _poseLast:null, _poseFade:null
      });
      return !!SPRITES.drawBody(pen, pose, clock.now(), {reducedMotion:true, skipGroundShadow:true});
    }
    const controls = document.createElement('div');
    controls.className = 'arrival-controls';
    const hold = document.createElement('button');
    hold.type = 'button';
    hold.className = 'arrival-hold';
    hold.textContent = 'Hold to awaken';
    const skip = document.createElement('button');
    skip.type = 'button';
    skip.className = 'bb';
    skip.setAttribute('aria-label', 'Skip awakening');
    skip.title = 'Skip awakening';
    controls.append(hold, skip);
    document.body.appendChild(controls);
    document.body.classList.add('arriving');   // onboarding.css hides what hangs over the stage while these controls are up
    const scene = {
      at:null, reduced, stamp, stampBody, ready:false, controls, hold, timer:null,
      frame:frame(0, reduced), sampleAt:clock.now(), progress:0, held:false
    };
    let active = true, started = false, opened = false;
    function startSound() {
      if (started) return;
      started = true;
      if (onIgnite) onIgnite();
    }
    scene.open = () => {
      if (!active || opened) return;
      opened = true;
      onOpen();
    };
    function finish() {
      if (!active) return;
      startSound();
      scene.open();
      onFinish();
    }
    skip.onclick = ev => { if (ev) ev.stopPropagation(); finish(); };
    scene.tick = now => {
      if (!active || scene.at !== null || now < scene.sampleAt) return;
      scene.progress = charge(scene.progress, scene.held, now - scene.sampleAt);
      scene.sampleAt = now;
      if (scene.progress < 1) return;
      scene.at = now;
      hold.hidden = true;
      startSound();
      if (typeof WakeSound !== 'undefined') WakeSound.ignite(reduced);
      scene.timer = schedule(finish, reduced ? REDUCED : DURATION);
    };
    const unbind = bindHold(hold, skip, down => {
      if (!active || scene.at !== null) return;
      scene.tick(clock.now());
      scene.held = down;
      if (scene.at === null && typeof WakeSound !== 'undefined') WakeSound.hold(down, scene.progress);
    });
    scene.dispose = () => {
      active = false;
      unbind();
      controls.remove();
      document.body.classList.remove('arriving');
    };
    return scene;
  }

  // Seeds never respawn on a dropped frame. Each is carried by a current,
  // then lands on one opaque texel of the suit selected for this agent.
  const field = Array.from({length:576}, (_,i) => ({
    phase:hash(11*i), depth:hash(11*i+1), speed:hash(11*i+2), weight:hash(11*i+3),
    lane:i%8, bend:hash(11*i+4)-.5, angle:tau*hash(11*i+5), target:hash(11*i+6)
  }));
  const mix = (a,b,t) => a+(b-a)*t;
  const ice='#90dfff', white='#f2fdff';
  const crop = {x:44,y:64,w:40,h:40};
  // Read only the small CPU copy of the pose, once. Never read the live stage.
  // Store coordinates relative to the boot pivot in the 128px pose, no pixels.
  function sampleSuit(sprite) {
    if (!sprite || !sprite.ownerDocument) return null;
    const {x,y,w,h}=crop, ratio=sprite.width/128;
    const probe=sprite.ownerDocument.createElement('canvas');
    probe.width=w; probe.height=h;
    const pen=probe.getContext('2d',{willReadFrequently:true});
    if (!pen) return null;
    pen.drawImage(sprite,x*ratio,y*ratio,w*ratio,h*ratio,0,0,w,h);
    let data;
    try { data=pen.getImageData(0,0,w,h).data; }
    catch { return null; } // readable pixels are optional for a custom suit
    const sites=[];
    for(let row=0;row<h;row++)for(let col=0;col<w;col++){
      if(data[(row*w+col)*4+3]>80) sites.push({x:col+x-64+.5,y:row+y-100+.5});
    }
    return sites.length ? {sites,top:sites[0].y,bottom:sites[sites.length-1].y} : null;
  }

  // A small, reusable brush for the hot pinpoints and their softer falloff.
  // Its center stays legible after the station's CRT and scanline pass.
  let atlas=null;
  function brushes(ctx,color) {
    if(atlas && atlas.color===color) return atlas;
    const palette=[ice, '#509dff', white, /^#[\da-f]{6}$/i.test(color)?color:ice];
    const doc=ctx.canvas?.ownerDocument;
    const stamp=doc ? doc.createElement('canvas') : null;
    if(stamp){
      stamp.width=128; stamp.height=32;
      const c=stamp.getContext('2d');
      for(let k=0;k<4;k++){
        const cx=16+32*k;
        const g=c.createRadialGradient(cx,16,0,cx,16,16);
        g.addColorStop(0,white); g.addColorStop(.13,palette[k]);
        g.addColorStop(.17,palette[k]); g.addColorStop(.24,palette[k]+'80');
        g.addColorStop(.51,palette[k]+'24'); g.addColorStop(1,palette[k]+'00');
        c.fillStyle=g; c.fillRect(cx-16,0,32,32);
      }
    }
    return atlas={stamp,palette,color};
  }
  function particlePen(ctx,color) {
    const {stamp,palette}=brushes(ctx,color);
    ctx.globalCompositeOperation='lighter'; ctx.imageSmoothingEnabled=true;
    return (px,py,size,alpha,k=0)=>{
      if(alpha<.018)return;
      ctx.globalAlpha=clamp(alpha);
      if(stamp){
        const r=size*2.6;
        ctx.drawImage(stamp,k*32,0,32,32,px-r,py-r,2*r,2*r);
      } else {
        ctx.fillStyle=palette[k]; ctx.fillRect(px-size*.5,py-size*.5,size,size);
      }
    };
  }

  // The charge coils unfold vertically, then wind around the open seam.
  // The front of each rotating strand passes in front of its dimmer return.
  function converge(dot,x,core,R,u,time,t,p,open,suit,anchor,size,head) {
    const uncoil=smooth(t/1.48);
    const spin=.17*time+p*1.34;
    // Lock the incoming wave at ignition. Recycling a strand mid-flight
    // would move its brightest point from the core back to the perimeter.
    const chargeTime=time-t;
    for (let i=0;i<field.length;i++) {
      const {phase,depth,speed,weight,lane,bend,angle,target}=field[i];
      const site=suit?.sites[Math.floor(target*suit.sites.length)];
      const row=site ? (site.y-suit.top)/Math.max(1,suit.bottom-suit.top) : target;
      const arrives=2.26+2.18*row+.31*bend;
      const age=t-arrives;
      if(age>.56)continue;
      const join=smooth(1+age/(.88+.62*speed));
      const heat=1-smooth((age+.04)/.6);
      const far=(phase+chargeTime*(.074+.037*speed))%1;
      const distance=1-far;
      const a=lane*tau/8+spin+far*(1.68+.95*p)+bend*(.17+.45*distance);
      const radius=R*(.06+distance*2.5)*(.91-.72*p)*(.76+.45*depth);
      const cx=radius*Math.cos(a);
      const cy=radius*(Math.sin(a)*.68+.15*bend);
      const height=phase*2-1;
      const curl=lane*tau/8+height*2.8+t*(.74+speed*.22)+.18*bend;
      const z=Math.sin(curl);
      const spread=Math.sqrt(1-height*height)*R*open;
      const sx=spread*(.43+.17*depth+.18*bend)*Math.cos(curl);
      const sy=R*(height*(.83+.18*depth)+.047*z+.057*Math.sin(angle+2*t));
      const tx=site ? x+site.x*size : x+Math.cos(angle)*size*3;
      const ty=site ? anchor+site.y*size : head+row*size*20;
      const swept=Math.sin(join*Math.PI)*R*(.13+.34*depth);
      const px=mix(x+mix(cx,sx,uncoil),tx,join)+swept*Math.cos(curl+1.4);
      const py=mix(core+mix(cy,sy,uncoil),ty,join)+swept*.52*z;
      const light=mix(Math.sin(Math.PI*far)*(.21+.68*p),.65+.29*z,uncoil);
      const twinkle=.71+.29*Math.sin(time*(2+speed*3)+angle);
      const energy=heat*light*twinkle*(.42+weight*.86)*(1-.36*join);
      const diameter=u*(.95+weight*weight*2.45+.8*join)*(1+.18*uncoil*z);
      const tint=i%13===0?3:weight>.9?2:i%3===0?1:0;
      dot(px,py,diameter,energy,tint);
      // The brightest seeds leave a short taper in the direction of travel.
      if(weight>.77 && join<1){
        const dx=mix(cx*.015+cy*.036,(px-tx)*.026+z*R*.01,uncoil);
        const dy=mix(cy*.015-cx*.021,(py-ty)*.026,uncoil);
        for(let k=1;k<=4;k++)dot(px+dx*k,py+dy*k,diameter*(1-.16*k),energy*.65**k,tint);
      }
    }
  }

  // Hot fragments leave both boots. Project the flight and its reflection
  // onto the same floor ellipse. The second arc loses energy at contact.
  function land(dot,x,y,s,R,u,t) {
    const elapsed=t-5.54;
    if(elapsed<=0 || elapsed>2.65)return;
    for(let i=0;i<156;i++){
      const {angle,phase,depth,speed,weight}=field[i];
      const age=elapsed-.16*phase;
      const flight=.28+.79*depth;
      if(age<=0 || age>flight*1.44+.4)continue;
      const z=Math.sin(angle);
      const vx=Math.cos(angle), boot=x+(i%2?1:-1)*s*1.8;
      const travel=R*(.27+1.16*speed);
      const power=smooth(age/.042)*(1-smooth((age-flight*.65)/(flight*.79+.4)));
      const d=u*(1.28+1.66*weight)*(1+.23*z);
      const tint=i%17===0?3:weight>.65?2:0;
      // Sample the real ballistic arc backwards. Short exposure near the
      // impact, almost none once the sparks have cooled against the floor.
      const steps=age<flight && weight>.35?6:1;
      for(let k=0;k<steps;k++){
        const a=age-k*.0075;
        if(a<0)break;
        const distance=travel*(1-Math.exp(-a*2.7));
        const floor=y+z*distance*.238, px=boot+vx*distance;
        const up=a<flight ? (flight-a)*a : (a-flight)*Math.max(0,flight*1.44-a)*.76;
        const height=R*up*(.42+.5*weight);
        dot(px,floor-height,d*(1-.11*k),power*(.75+.21*z)*.68**k,tint);
        if(k===0)dot(px,floor+height*.68,d*1.68,.18*power*(1-smooth(height/(R*.22))),tint);
      }
    }
  }

  function draw(ctx, input) {
    const {width:w, height:h, x, y, scale:s=3, sprite, suit, reduced=false, waiting=false} = input;
    const f = frame(input.elapsed,reduced), t = f.t;
    const p = waiting ? clamp(input.progress || 0) : 1;
    const color = input.color || '#ffaa68';
    const u = Math.max(.72, Math.min(w,h)/810), R = Math.min(w*.34,h*.35);
    const cy = y-12*s, lift = reduced ? 0 : (1-f.land)*7.5*s;
    const open = smooth(t/1.64)*(1-f.land), fade = 1-f.settle;
    const time = reduced ? 0 : input.time == null ? t : input.time/1000;
    const breath = reduced ? .5 : .5+.5*Math.sin(time*2.8);
    const pulse = (at, width) => Math.exp(-Math.pow((t-at)/width,2));
    const strike = reduced ? 0 : pulse(.18,.23)+.56*pulse(5.63,.25)+.28*pulse(7.46,.3);
    const core = cy-lift*f.gather;
    const mind=smooth((t-1.36)/1.45)*(1-smooth((t-4.28)/1.06));
    const size = s+(reduced?0:Math.max(0,R*.029-s)*mind);
    const anchor = y-lift+(size-s)*12;
    const top = suit?.top ?? -22, bottom = suit?.bottom ?? 0;
    const head=anchor+(top+2)*size;
    ctx.save(); ctx.setTransform(1,0,0,1,0,0);
    ctx.fillStyle='#01040a'; ctx.globalAlpha=.975-.14*p-.835*smooth((t-3.4)/3.75);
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
    // Reflected light gathers loosely on the steel before the boots land.
    const floor = smooth((t-.05)/3.55)*fade;
    glow(x,y,R*1.27,R*.26,ice,.36*floor+.25*strike*f.land);
    glow(x,y,R*.52,R*.083,color,.44*floor);
    glow(x,y,R*.83,R*.046,white,.62*floor);
    const slit=1-smooth((t-1.72)/1.56);
    const reach=(6+35*p)*u+R*.85*smooth(t/.55);
    glow(x,core,30*u+R*(.24*p+.48*open),reach*1.33+28*u,ice,slit*(.38+.4*p));
    glow(x,core,(7+14*p)*u,reach*1.42,white,slit*.86);
    glow(x,core,R*(.26+.77*strike),u*(1+7*strike),white,slit*(.36+.52*p));
    ctx.globalAlpha=slit; ctx.fillStyle=white;
    ctx.fillRect(Math.round(x-u),Math.round(core-reach),Math.ceil(2*u),Math.ceil(2*reach));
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

    // Thin currents follow the two edges of the aperture. Light travels
    // along the strands, breaking them up as the last pixels take shape.
    const breach=smooth((t-.18)/1.66)*(1-smooth((t-3.58)/1.83));
    const dot=reduced?null:particlePen(ctx,color);
    if(!reduced && breach>0){
      for(let k=0;k<10;k++){
        const side=k%2?1:-1, layer=Math.floor(k/2);
        const phase=time*(.86+.06*layer)+layer*1.35;
        ctx.beginPath();
        for(let j=0;j<=92;j++){
          const v=j/92, a=v*Math.PI;
          const wave=Math.sin(a*4.4+phase)*.07+Math.cos(a*9-phase*1.74)*.023;
          const wide=(.26+layer*.09+wave)*R*breach;
          const px=x+side*Math.sin(a)*wide;
          const py=core+Math.cos(a)*R*(.74+.055*layer)+R*wave*.49;
          if(!j)ctx.moveTo(px,py);else ctx.lineTo(px,py);
          const light=Math.pow(.5+.5*Math.sin(a*3.2+phase*2+side),5);
          const grain=field[(k*93+j)%field.length];
          dot(px+grain.bend*R*.044,py,(1+2.1*grain.speed)*u,
            breach*Math.sin(a)*(.09+.84*light),layer===1?3:0);
        }
        ctx.globalAlpha=breach*(.29-.04*layer);
        ctx.strokeStyle=layer===1?color:ice;ctx.lineWidth=u*.86;ctx.stroke();
      }
    }
    if(!reduced && t<5.2)converge(dot,x,core,R,u,time,t,p,open,suit,anchor,size,head);
    ctx.globalCompositeOperation='screen';
    glow(x,head,R*.32,R*.29,ice,.4*mind);

    // Reveal the actual pose at the same advancing front as the incoming
    // particles. A uniform crossfade takes over under reduced motion.
    if(sprite && t>1.45 && f.body<1){
      const {x:sx,y:sy,w:sw,h:sh}=crop, ratio=sprite.width/128;
      ctx.save();ctx.globalCompositeOperation='source-over';ctx.imageSmoothingEnabled=false;
      const dx=x+(sx-64)*size;
      const front=clamp((t-2.26)/2.18);
      for(let row=0;row<sh;row++){
        const local=sy+row-100;
        const v=clamp((local+.5-top)/Math.max(1,bottom-top));
        const alpha=reduced?f.assemble:smooth((t-1.95-2.18*v)/.66);
        if(!alpha)continue;
        ctx.globalAlpha=alpha*(1-smooth((f.body-.32)/.68));
        const y0=Math.round(anchor+local*size);
        const y1=Math.round(anchor+(local+1)*size);
        ctx.drawImage(sprite,sx*ratio,(sy+row)*ratio,sw*ratio,ratio,dx,y0,sw*size,y1-y0);
      }
      ctx.restore();
      if(!reduced){
        const scan=anchor+mix(top,bottom,front)*size;
        const glowAtFront=smooth((t-1.93)/.38)*(1-smooth((t-4.4)/.42));
        glow(x,scan,15*size,1.2*size,white,.73*glowAtFront);
        glow(x,scan,8*size,4.5*size,ice,.41*glowAtFront);
      }
    }
    if(!reduced){
      ctx.globalCompositeOperation='lighter';
      land(dot,x,y,s,R,u,t);
      ctx.globalCompositeOperation='screen';
      glow(x,y,R*.92,R*.068,white,.78*pulse(5.61,.22));
      glow(x,y-20*s,25*s,1.4*s,ice,.56*pulse(7.57,.23));
    }
    glow(x,cy,31*s,34*s,ice,f.land*fade*.12+.12*strike);
    ctx.restore(); return f;
  }

  // A few embers lift off the floor and stay with the agent into the
  // conversation. We only see input timing here, never the user's words.
  function drawEcho(ctx, now, x, y, s, color, pulse, answeredAt, opacity, state) {
    const dt=state.last==null?0:Math.max(0,now-state.last);
    state.last=now;
    state.focus+=(clamp(pulse)-state.focus)*(1-Math.exp(-dt/145));
    const t=now/1000, age=answeredAt ? clamp((now-answeredAt)/1160) : 1;
    const answer=Math.sin(Math.PI*age)**2;
    ctx.save();ctx.setTransform(1,0,0,1,0,0);
    const dot=particlePen(ctx,color || '#ffaa68');
    for(let i=0;i<64;i++){
      const {angle,phase,weight,speed,bend}=field[i];
      const h=(phase+t*(.094+speed*.065))%1;
      const side=i%2?1:-1;
      const front=answer*(1-smooth(Math.abs(h-age)*3.5));
      const drift=Math.sin(angle+t*.94+h*4);
      const span=(8+18*speed+drift*3)*(1-state.focus*.37);
      const px=x+side*s*(span+front*5)*(.55+.45*Math.sin(Math.PI*h));
      const py=y-s*(36*h+2*bend+front*1.8);
      const power=opacity*Math.sin(Math.PI*h)*(.32+.18*drift+.22*state.focus+.56*front);
      dot(px,py,s*(.24+.42*weight+.25*front),power,i%9===0?3:i%3===0?2:0);
    }
    ctx.restore();
  }
  return { HOLD, DURATION, REDUCED, frame, framing, charge, bindHold, mount, sampleSuit, draw, drawEcho };
})();
if(typeof module!=='undefined'&&module.exports)module.exports=Arrival;
