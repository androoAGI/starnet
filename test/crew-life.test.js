'use strict';
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const assert = require('node:assert/strict');
const WorldModel = require('../frontend/app/worldmodel.js');
const app = path.join(__dirname, '..', 'frontend');
const source = name => fs.readFileSync(path.join(app, name + '.js'), 'utf8');
const preference = { matches:false };
const context = vm.createContext({console, performance:{now:()=>2010}, document:{}, window: { matchMedia:()=>preference } });
for(const name of ['js/util','app/data-shim','app/skinstage','js/sprite-load-plan','app/skin-study-tone',
                   'js/assets','app/propanchor','app/crew-life','app/world-effects',
                   'app/worldlight','app/worldrenderer','app/agentportraits']) {
  vm.runInContext(source(name), context, { filename:name });
}
assert.equal(vm.runInContext('DeckSuits.enabled', context),true);
assert.equal(vm.runInContext('Object.values(DATA.SKINS).every(skin => DeckSuits.finishId(skin.set, "#5599aa") >= 0)', context),true);
// Expose the existing simulation operations only inside this test sandbox.
const world = source('app/world').replace('const World = (() => {', `const World = (() => {
  globalThis.capture = () => ({
    deckLife, setActivityFor, setActivity, crew, makeCrewBody, startEncounter, enterHold,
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
console.log('crew-life: idle exchange, interruptions, rebuild, reduced motion passed');
