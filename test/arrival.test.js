'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),A=require('./_assert');
const Arrival=require('../frontend/app/arrival');
for (const reduced of [false,true]) {
  const duration=reduced?Arrival.REDUCED:Arrival.DURATION;
  assert.equal(Arrival.frame(duration-1,reduced).done,false);
  assert.equal(Arrival.frame(duration,reduced).done,true);
  assert.equal(Arrival.frame(0,reduced).body,0);
  assert.equal(Arrival.frame(duration,reduced).reveal,1);
  for(let ms=0;ms<duration+500;ms+=40){
    const f=Arrival.frame(ms,reduced);
    for (const k of ['gather','assemble','land','settle','body','darkness','reveal','voice']) assert.ok(f[k]>=0&&f[k]<=1,k);
    assert.deepEqual(f,Arrival.frame(ms,reduced));
  }
}
assert.equal(Arrival.frame(NaN).t,0);assert.equal(Arrival.frame(-500).t,0);
assert.equal(Arrival.charge(0,true,750),.5);
assert.equal(Arrival.charge(.5,false,450),0);
assert.equal(Arrival.charge(0,false,60000),0);
assert.equal(Arrival.charge(0,true,1500),1);
let depth=0,calls=0;
const ctx=new Proxy({save(){depth++},restore(){depth--},createRadialGradient(){return{addColorStop(){}}}}, {get(o,k){return k in o?o[k]:(()=>{calls++})},set(o,k,v){if(k==='globalAlpha')assert.ok(v>=0&&v<=1);o[k]=v;return true}});

for(const reduced of [false,true])for(const waiting of [true,false]){
  for(let elapsed=0;elapsed<=10500;elapsed+=75){
    Arrival.draw(ctx,{width:1280,height:720,x:640,y:390,scale:3,sprite:{width:384},time:elapsed,progress:elapsed%1000/1000,waiting,elapsed:waiting?0:elapsed,reduced});
    assert.equal(depth,0);
  }
}
A.ok(calls>1000, 'renderer exercised the whole timeline');

// Only opaque points on the selected pose may attract light. Use the boot
// origin of the pose, independent of the resolution of the source texture.
const pixels=new Uint8ClampedArray(40*40*4);
pixels[(14*40+19)*4+3]=255;
pixels[(35*40+21)*4+3]=204;
pixels[(37*40+2)*4+3]=8;
const probe={drawImage(){},getImageData(){return {data:pixels}}};
const stamp={width:384,ownerDocument:{createElement:()=>({getContext(type,options){
  assert.equal(type,'2d');assert.equal(options.willReadFrequently,true);return probe;
}})}};
const suit=Arrival.sampleSuit(stamp);
assert.deepEqual(suit.sites,[{x:-.5,y:-21.5},{x:1.5,y:-.5}]);
assert.equal(suit.top,-21.5);assert.equal(suit.bottom,-.5);
pixels.fill(0);assert.equal(Arrival.sampleSuit(stamp),null);
probe.getImageData=()=>{throw new Error('unreadable pose')};
assert.equal(Arrival.sampleSuit(stamp),null);

// Probe the particle brush separately from the wash and the suit texture.
function points(elapsed,reduced=false){
  const seen=[];
  ctx.fillRect=(x,y,w,h)=>{
    if(ctx.globalCompositeOperation==='lighter' && w===h) seen.push([x,y,w,ctx.globalAlpha]);
  };
  Arrival.draw(ctx,{width:1280,height:800,x:640,y:430,scale:5.89,elapsed,time:elapsed,suit,reduced});
  assert(seen.flat().every(Number.isFinite));
  return seen;
}
const forming=points(2500);
assert(forming.length>0);
assert.equal(points(5330).length,0,'the suit has settled before contact');
assert(points(5900).length>0,'the boots kick up new sparks');
assert.equal(points(8400).length,0,'the landing has a finite tail');
assert.deepEqual(points(2500),forming,'skipped frames never change the trajectories');
for(let ms=0;ms<=Arrival.REDUCED;ms+=100)assert.equal(points(ms,true).length,0);
const respond=(state,now,pulse)=>Arrival.drawEcho(ctx,now,300,320,5,'#abbadd',pulse,0,1,state);
const focus={focus:0},slow={focus:0};
respond(focus,0,0);respond(focus,16,1);
assert(focus.focus>0 && focus.focus<.2,'input eases in without a position jump');
respond(focus,160,1);respond(slow,0,0);respond(slow,160,1);
assert(Math.abs(focus.focus-slow.focus)<.0001,'response follows elapsed time');
respond(focus,1600,0);assert(focus.focus<.001);assert.equal(depth,0);

// Exercise the real controls, clock, camera and cancellation together.
const source=fs.readFileSync(require.resolve('../frontend/app/world.js'),'utf8');
const body=n=>A.fnBody(source,'function '+n+'(');
const create=Function('Arrival','window','document',`
  let arrivalScene=null,meetingStage=null,contactLight=null,wakeAt=0,truthPulseAt=0,wakeDarkTarget=.92,wakeDark=.92,awakeFrozen=true;
  let camAnim=null,camLock=null,camLerp=null,scale=1,panX=0,panY=0,reduced=false,callbacks=0,sounds=0,now=0;
  const agent={px:30,py:40}, timers=[], performance={now:()=>now};
  const cv=document.createElement('canvas');
  cv.width=1200;cv.height=800;cv.parentElement=document.createElement('div');cv.parentElement.parentElement=document.createElement('div');
  cv.getBoundingClientRect=()=>({left:0,top:0,width:1200,height:800,right:1200,bottom:800});
  cv.parentElement.getBoundingClientRect=()=>({left:150,top:50,right:750,bottom:750});
  let resizes=0;
  const resize=()=>{resizes++},reduceMotion=()=>reduced,camCenterOn=()=>[5.35,10,20],awakenTurn=()=>{agent.dir='south'};
  const setTimeout=f=>{timers.push(f);return timers.length},clearTimeout=()=>{};
  ${body('leaveMeetingStage')}
  ${body('cancelArrival')}
  ${body('playArrival')}
  ${body('frameArrival')}
  ${body('setWakeProgress')}
  ${body('endAwakening')}
  return {start:(short=false)=>{reduced=short;return playArrival(()=>callbacks++,()=>sounds++)},
    light:()=>contactLight,finish:endAwakening,
    scene:()=>arrivalScene,advance:ms=>{now+=ms;frameArrival(now)},cancel:cancelArrival,
    fire:()=>timers[0](),state:()=>({sounds,callbacks,scale,wakeDarkTarget,count:timers.length,
      resizes,meeting:!!meetingStage,clip:cv.style.clipPath,center:panX+agent.px*scale}),progress:setWakeProgress};
`);
class Target extends EventTarget {
  classList={add(){},remove(){}};
  style={removeProperty(){},setProperty(){}};
  remove(){this.removed=true;}
  setAttribute(){} setPointerCapture(){} focus(){}
  append(...children){this.children=children;for(const c of children)c.parentElement=this;}
  getContext(){return {scale(){}};}
  emit(name, extra={}){this.dispatchEvent(Object.assign(new Event(name), {button:0,isPrimary:true,pointerId:1,...extra}));}
}
global.window=new Target();
const onBody=new Set();   // the page hides what hangs over the stage by this class (onboarding.css), so it must come and go with the controls
global.document=Object.assign(new Target(),{createElement(){return new Target();}, body:{appendChild(){},classList:{add(c){onBody.add(c);},remove(c){onBody.delete(c);}}}});
let w=create(Arrival,window,document);
assert.equal(w.start(),true);
const scene=w.scene(), [hold,skip]=scene.controls.children;
assert.equal(hold.textContent,'Hold to awaken');
assert.deepEqual([...onBody],['arriving'],'the stage is cleared while the controls are up');
w.advance(60000);
A.ok(scene.at===null,'idle waits for the user indefinitely');
assert.equal(scene.frame.body,0);assert.equal(w.state().count,0);
hold.emit('pointerdown');w.advance(650);
hold.emit('pointercancel');w.advance(950);assert.equal(scene.progress,0);
hold.emit('pointerdown');w.advance(300);window.emit('blur');w.advance(1200);assert.equal(scene.progress,0);
hold.emit('pointerdown');w.advance(500);hold.emit('pointerup',{pointerId:2});w.advance(999);
A.ok(scene.at===null,'a partial hold cannot ignite');
w.advance(1);assert.equal(hold.hidden,true);assert.equal(w.state().sounds,1);assert.equal(w.state().count,1);
w.advance(7500);
const full=w.state();
for(let n=0;n<11;n++){
  w.advance(100);
  assert.equal(w.state().clip,undefined,'the stage is never cropped');
  assert.equal(w.state().scale,full.scale,'no zoom between turn and question');
  assert.equal(w.state().resizes,full.resizes,'the canvas retains its dimensions');
}
assert.equal(w.state().callbacks,0,'no typing before the camera clears room for the question');
w.advance(500);assert.equal(w.state().callbacks,1,'interview starts under the reveal');
w.advance(1000);assert.equal(w.state().callbacks,1);
skip.onclick();w.fire();assert.equal(w.state().callbacks,1,'the finish timer cannot open a second interview');
assert.equal(scene.controls.removed,true);assert.deepEqual([...onBody],[],'and given back with them');
assert.equal(w.state().resizes,full.resizes,'the last frame does not snap into a smaller grid');
assert.equal(w.state().meeting,true);
assert(w.light(),'the same particle field stays alive through the camera move');
assert.equal(w.state().center,1200*Arrival.framing(1200,800)[0]);
assert.equal(Arrival.framing(450,800)[0],.5,'place the suit above the interview on tall screens');
w.cancel();assert.equal(w.state().meeting,false,'teardown restores the station');
assert.equal(scene.controls.removed,true);
w.progress(.1);assert.equal(w.state().wakeDarkTarget,.16);
w=create(Arrival,window,document);w.start(true);
const button=w.scene().hold;
button.emit('keydown',{key:' '});w.advance(700);button.emit('keyup',{key:' '});w.advance(1000);
assert.equal(w.scene().progress,0);
button.emit('keydown',{key:'Enter'});w.advance(1500);
assert.equal(w.state().scale,5.35);assert.equal(w.state().count,1);w.cancel();w.fire();
assert.equal(w.light(),null,'cancelling retires the response field');
assert.equal(w.state().callbacks,0);assert.equal(w.scene(),null);
w=create(Arrival,window,document);w.start();
const early=w.scene().controls.children[1];
early.onclick();early.onclick();
assert.equal(w.state().count,0);assert.equal(w.state().callbacks,1);assert.equal(w.state().sounds,1);
w.finish();assert.equal(w.light(),null);assert.equal(w.state().meeting,false);
assert.equal(w.state().wakeDarkTarget,0,'station lighting is restored on completion');
delete global.window; delete global.document;
console.log('arrival: press, release, cancellation, keyboard, skip, projection and interview handoff passed');
A.report('arrival');
