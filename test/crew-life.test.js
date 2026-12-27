'use strict';
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const assert = require('node:assert/strict');
const WorldModel = require('../frontend/app/worldmodel.js');
const app = path.join(__dirname, '..', 'frontend');
const source = name => fs.readFileSync(path.join(app, name + '.js'), 'utf8');
const preference = { matches:false };
const context = vm.createContext({console, performance:{now:()=>2010}, document:{}, window: { matchMedia:()=>preference } });
for(const name of ['js/util','app/data-shim','app/skinstage','js/sprite-load-plan','app/skin-study-tone',
                   'js/assets','app/propanchor','app/seatviews','app/deskseats','app/crew-life','app/world-effects',
                   'app/worldlight','app/worldrenderer','app/agentportraits']) {
  vm.runInContext(source(name), context, { filename:name });
}
assert.equal(vm.runInContext('DeckSuits.enabled', context),true);
assert.equal(vm.runInContext('Object.values(DATA.SKINS).every(skin => DeckSuits.finishId(skin.set, "#5599aa") >= 0)', context),true);
const rigs=vm.runInContext('DeckSuits.rigLandmarks',context);
assert.ok(vm.runInContext('DeckSuits.rigLandmarks[DATA.SKINS[DATA.DEFAULT_SKIN].set]',context),'the default Cadet can hold a book or mug');
for(const [set,joints] of Object.entries(rigs)){
  assert.ok(vm.runInContext('DeckSuits.skinForSet('+JSON.stringify(set)+')',context),set);
  assert.equal(joints.standing.length,16,set);
  assert.equal(joints.sitting.length,8,set);
  assert.ok([...joints.standing,...joints.sitting].every((n,i)=>n>0&&n<(i%2?92:56)),set);
}
// Expose the existing simulation operations only inside this test sandbox.
const world = source('app/world').replace('const World = (() => {', `const World = (() => {
  globalThis.capture = () => ({
    deckLife, setActivityFor, setActivity, crew, occupiedSeats, crewEngineStep, makeCrewBody, startEncounter, enterHold,
    enterCrewAwait, clearCrewAwait, noteRunStart, noteRunEnd,
    get slot(){return socialBeat;},
    setStation(model){station=model; geo=station.projectGeometry(); T=geo.TILE; return geo;},
    setBody(body){self=body;}, setLead(body){agent=body; self=body;},
    step(body,now){self=body; fnow=now; stepSocial(now);}
  });`);
vm.runInContext(world, context,{filename:'app/world.js'});
const test = context.capture();

const model=WorldModel.create();
const room=model.addRoom({kind:'lab',name:'Beacon Annex',rect:{x1:18,y1:0,x2:31,y2:10}});
assert.ok(room.ok);
const coffee=model.addProp({t:'coffee',x:22,y:5,w:1,h:1});
assert.ok(coffee.ok);
const geo=test.setStation(model);
const actor=(id,x,y)=>test.makeCrewBody(id,id,'#5599aa',(x+.5-geo.origin.tx)*geo.TILE,(y+.5-geo.origin.ty)*geo.TILE);
const a=actor('lead',22,6),b=actor('helper',24,6),c=actor('resident',23,8);
test.setLead(a);
test.crew.push(b,c);
const life=test.deckLife;
assert.ok(life.freeForLife(a,100));
assert.equal(test.startEncounter(a,b,'huddle',100,{}, {},[{body:c,plan:{}}]),true);
for (const [body,now] of [[a,110],[b,120],[c,130]]) {
  test.setBody(body);
  test.enterHold(now,body.social);
  if(body!==c)assert.equal(test.slot.exchange,undefined);
}
assert.ok(test.slot.exchange);
const turns=test.slot.exchange.cues.flat().filter(v=>v.words).sort((x,y)=>x.at-y.at);
assert.ok(turns.length>=3);
assert.ok(turns.every((turn,i)=>!i || turn.at>=turns[i-1].stop));
for(const body of [a,b,c])test.step(body,test.slot.exchange.from+turns[0].at+20);
assert.equal([a,b,c].filter(body=>body.talking).length,1);
test.noteRunStart('helper','worker-run');
test.setActivityFor('helper','task');
assert.equal(test.slot,null);
assert.ok([a,b,c].every(body=>!body.social && !body.chatter && !body.talking));
assert.equal(life.freeForLife(b,1500),false);
assert.equal(b.working,true);
assert.equal(test.startEncounter(a,b,'huddle',1600,{},{}),false);
test.setActivityFor('helper','idle');
assert.ok(b.working,'a late idle event cannot erase another live run');
test.enterCrewAwait({agentId:'helper',runId:'worker-run',promptId:'permission'});
assert.equal(b.working,false);
assert.equal(life.freeForLife(b,1700),false);
test.clearCrewAwait(b,'permission',true);
assert.equal(b.working,true);
test.noteRunEnd('helper','worker-run');
test.setActivityFor('helper','idle');
assert.equal(b.working,false);
test.setBody(a);

vm.runInContext('U.chance = () => true;', context);
assert.equal(life.takeFive(2000),true);
assert.equal(a.usingProp,coffee.id);
assert.equal(a._acting.kind,'reach');
test.setActivity('talk');
assert.equal(a.usingProp,null);
assert.equal(a._acting,null);
assert.equal(life.freeForLife(a,2050),false);
test.setActivity('task');
assert.equal(life.freeForLife(a,2100),false);
test.setActivity('idle');
assert.equal(life.freeForLife(a,3400),true);
assert.equal(a._returnVisit.id,coffee.id);
assert.ok(model.removeProp(coffee.id).ok);
test.setStation(model);
assert.equal(life.resumeBreak(3500),false);
assert.equal(a._returnVisit,null);
preference.matches=true;
b._acting=null;
life.playCue(b,'look',3600,900,'north');
assert.equal(b._acting,null);

// Exercise a cosmetic counter and a declared bookshelf through actual world
// planners, ownership, movement clocks and the crew's work interrupt.
preference.matches=false;
const props=require('../frontend/app/propsprites.js');
context.PropSprites=props;
function roomWith(t,x,y,w,h,r){
  const s=WorldModel.create();
  const placed=s.addProp({t,x,y,w,h,r});
  assert.ok(placed.ok,t);
  test.crew.length=0;
  const g=test.setStation(s);
  const body=(id,col,row)=>test.makeCrewBody(id,id,'#5599aa',(col+.5-g.origin.tx)*12,(row+.5-g.origin.ty)*12);
  test.setLead(body('lead',14,8));
  const user=body('offshift',x+Math.floor(w/2),y+h);
  test.crew.push(user);
  test.setBody(user);
  return {s,user,body,id:placed.id};
}
for(const [type,w,h,first,second,lo,hi] of [
  ['coffee_counter',3,1,'reach','sip',4000,9000],
  ['bookshelf',2,1,'study','reach',18000,34000],
  ['oak_bookcase',1,2,'study','reach',18000,34000],
  ['arcade',1,2,'reach','watch',22000,40000],
  ['arcade_rocket',1,1,'reach','watch',22000,40000],
  ['pinball_planet',1,1,'reach','watch',22000,40000]
]){
  const {user,id,body}=roomWith(type,4,2,w,h);
  assert.ok(life.takeFive(20000),type);
  assert.equal(user.usingProp,id);
  assert.equal(user._acting.kind,first);
  assert.ok(user.useUntil>=20000+lo&&user.useUntil<=20000+hi,type);
  const peer=body('waiting',3,5);test.crew.push(peer);
  test.setBody(peer);
  assert.equal(life.takeFive(20010),false,'standing prop already reserved');
  test.setBody(user);
  test.crewEngineStep(16,user._acting.next.start+20);
  assert.equal(user._acting.kind,second,type);
  if(first==='study'){
    test.crewEngineStep(16,user._acting.next.start+20);
    assert.equal(user._acting.kind,'read');
  }
  if(first==='study'||second==='sip')assert.match(user._acting.dir,/^(east|west)$/);
  test.noteRunStart('offshift','scheduled');
  test.setActivityFor('offshift','task');
  assert.ok(user.working);
  assert.equal(user.usingProp,null);
  assert.equal(user._acting,null);
  assert.equal(life.takeFive(80000),false);
  test.noteRunEnd('offshift','scheduled');
}
{
  const {user,id,body}=roomWith('couch',3,3,5,1);
  vm.runInContext('U.irnd = (lo) => lo',context);
  user.px-=12;
  assert.ok(life.takeFive(40000));
  assert.ok(user.seated);
  const companion=body('guest',5,4);
  test.crew.push(companion);test.setBody(companion);
  assert.ok(life.takeFive(40100));
  assert.equal(companion.usingProp,id);
  assert.ok(companion.seated);
  assert.notEqual(companion.seatKey,user.seatKey);
  assert.equal(user._acting.kind,'look');
  assert.equal(companion._acting.kind,'nod');
  const third=body('late',6,4);test.crew.push(third);test.setBody(third);
  assert.equal(life.takeFive(40150),false);
  const claim=companion.seatKey;
  test.setActivityFor('guest','talk');
  assert.ok(!test.occupiedSeats.has(claim));
  assert.ok(test.occupiedSeats.has(user.seatKey));
  assert.equal(user._acting,null,'the seated partner no longer looks at someone summoned away');
  life.offDutyCut(user,41000,false);
  assert.ok(!test.occupiedSeats.size);
}
{
  const {user,body}=roomWith('couch',4,2,1,5,1);
  user.px+=12;user.py-=48;
  assert.ok(life.takeFive(41000));
  const guest=body('second',5,4);
  test.crew.push(guest);test.setBody(guest);
  assert.ok(life.takeFive(41100));
  assert.ok(guest.seated&&user.seated);
  assert.equal(user._acting.dir,'south');
  assert.equal(guest._acting.dir,'north');
  life.offDutyCut(guest,42000,false);
  life.offDutyCut(user,42000,false);
}
{
  const {user}=roomWith('coffee_counter',4,3,1,3,1);
  user.px-=12;user.py-=24;
  assert.ok(life.takeFive(55000));
  assert.equal(user.useFace,'east','rotated counter receives visitors at its front');
  preference.matches=true;
  test.crewEngineStep(16,user._acting.next.start+1);
  assert.equal(user._acting,null);
  preference.matches=false;
  test.crewEngineStep(16,user.useUntil+1);
  assert.equal(life.takeFive(96000),false,'no immediate loop');
  assert.ok(life.takeFive(215000),'a one-machine room can be revisited later');
}
console.log('crew-life: idle exchange, furniture, interruptions, rebuild, reduced motion passed');
