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

// Exercise the real controls, clock, camera and cancellation together.
const source=fs.readFileSync(require.resolve('../frontend/app/world.js'),'utf8');
const body=n=>A.fnBody(source,'function '+n+'(');
const create=Function('Arrival','window','document',`
  let arrivalScene=null,meetingStage=null,kindleArmed=true,kindleP=0,sparkAt=0,wakeDarkTarget=.92,wakeDark=.92,awakeFrozen=true;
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
  return {start:(short=false)=>{reduced=short;return playArrival(()=>callbacks++,()=>sounds++)},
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
global.document=Object.assign(new Target(),{createElement(){return new Target();}, body:{appendChild(){}}});
let w=create(Arrival,window,document);
assert.equal(w.start(),true);
const scene=w.scene(), [hold,skip]=scene.controls.children;
assert.equal(hold.textContent,'Hold to awaken');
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
assert.equal(w.state().resizes,full.resizes,'the last frame does not snap into a smaller grid');
assert.equal(w.state().meeting,true);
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
assert.equal(w.state().callbacks,0);assert.equal(w.scene(),null);
w=create(Arrival,window,document);w.start();
const early=w.scene().controls.children[1];
early.onclick();early.onclick();
assert.equal(w.state().count,0);assert.equal(w.state().callbacks,1);assert.equal(w.state().sounds,1);
delete global.window; delete global.document;
console.log('arrival: press, release, cancellation, keyboard, skip, projection and interview handoff passed');
A.report('arrival');
