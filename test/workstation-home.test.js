'use strict';
// Use the old disk shape before and after adding a powered workstation. No provider or app process.
const assert = require('node:assert/strict');
const WM = require('../frontend/app/worldmodel');
const Scope = require('../frontend/app/roomscope');
const W = require('../frontend/app/workstation');
const { makeRouter } = require('../sidecar/routing/router');
const { makeSavedFloorProjection } = require('../sidecar/station-store');
const old = require('./fixtures/workstations-v016.json');
const fresh = () => WM.deserialize(structuredClone(old.save.doc.station));
const needs = (s,id) => s.bayObjects('orion',id).slice().sort();
const tools = (router,id) => router.stationFor('orion',id).rooms.bay.objects.map(o=>o.objectType).sort();
const id = 'wf_'+'6'.repeat(24);
function router(st) {
  const doc = {...structuredClone(old.save.doc), station:st.serialize(),_saveRevision:7,_saveClient:'home'};
  const projection = makeSavedFloorProjection({
    agentId:'agent',stamp:()=>'stable',loadPrimaryState:()=>({status:'ok',head:{revision:7,client:'home'},
      wrapper:{agentId:'agent',version:1,revision:7,client:'home',doc}})
  });
  assert.equal(projection().status,'ok');
  return makeRouter({savedProjection:projection,savedHost:true});
}
{
  const s=fresh();
  assert.equal(s.homeWorkstation('orion').id,'p5');
  assert.equal(s.setHomeWorkstation('orion','p12').ok,false,'personal desk always wins');
  assert.equal(W.homeChoice(s,s.propById('p12')),null);
  assert.deepEqual(s.serialize().props,old.save.doc.station.props);
  assert.deepEqual(tools(router(s),'p12'),['computer','dish']);
  assert.ok(s.removeProp('p5').ok);
  const st=WM.deserialize(s.serialize());
  assert.equal(st.homeWorkstation('orion'),null);
  assert.deepEqual(needs(st,'p10'),['workbench'],'upgrade cannot power a dormant line');
  assert.deepEqual(tools(router(st),'p10'),['workbench']);
  assert.ok(W.homeChoice(st,st.propById('p10')).note.includes('schedules'));
  assert.equal(st.setHomeWorkstation('orion','p11').ok,false,'other operator');
  assert.equal(st.setHomeWorkstation('orion','p9').ok,false,'not a bay');
  assert.ok(st.setHomeWorkstation('orion','p12').ok);
  assert.deepEqual(needs(st,'p10'),['workbench'],'do not silently equip another legacy bay in the same room');
  assert.deepEqual(needs(st,'p12'),['computer','workbench']);
  assert.equal(st.ensureWorkstation('orion').id,'p12');
  assert.equal(st.projectGeometry().homeBays.orion,'p12');
  assert.ok(st.undo().ok);
  assert.equal(st.homeWorkstation('orion'),null);
  assert.ok(st.redo().ok);
  assert.deepEqual(st.serialize().belts,old.save.doc.station.belts);
  const link = {id,room:'r3',name:'Review',mode:'saved',tasks:[{aid:'orion',text:'Check the draft.'}]};
  st.setWorkflows([link]);
  const r=router(st);
  assert.deepEqual(tools(r),['computer','workbench']);
  assert.deepEqual(tools(r,id+'_d0'),['computer','workbench']);
  assert.deepEqual(tools(r,'p10'),['workbench']);
  assert.equal(r.entryDockOf('orion'),'p10','personal home never diverts the original line');
  const b=st.addProp({t:'bay',x:8,y:2,w:2,h:2,agentId:'orion',onboard:true});
  assert.ok(b.ok,b.msg);
  assert.equal(st.homeWorkstation('orion').id,'p12');
  assert.ok(st.setHomeWorkstation('orion',b.id).ok);
  const again=WM.deserialize(st.serialize());
  assert.equal(Scope._roomOfAgent('orion',again),'r1');
  assert.equal(again.ensureWorkstation('orion').id,b.id);
  assert.equal(again.projectGeometry().homeBays.orion,b.id);
  assert.equal(again.props().some(p=>p.agentId==='orion' && again.capForProp(p.t)==='computer'),false);
  assert.deepEqual(needs(again),['computer','dish']);
  const next=router(again);
  assert.deepEqual(tools(next),['computer','dish']);
  assert.deepEqual(tools(next,id+'_d0'),['computer','dish']);
  assert.deepEqual(tools(next,'p12'),['computer','workbench'],'a manual conveyor keeps its own equipment');
  assert.deepEqual(tools(next,'p15'),['workbench']);
  assert.equal(next.entryDockOf('orion'),'p10');
  assert.ok(again.assignPropAgent(b.id,'luna',{onboard:true}).ok);
  assert.equal(again.homeWorkstation('orion').id,'p12');
  assert.equal(again.homeWorkstation('luna').id,'p6');
  assert.equal(again.propById(b.id).homeBay,undefined,'preference cannot travel with reassignment');
}
{
  const st=fresh();
  const b=st.addProp({t:'bay',x:7,y:6,w:2,h:2});
  assert.ok(st.assignPropAgent(b.id,'sage',{onboard:true}).ok);
  assert.equal(st.homeWorkstation('sage').id,b.id);
  assert.ok(st.bayObjects('sage').includes('computer'));
  assert.ok(st.addProp({t:'desk',x:10,y:6,w:2,h:1,agentId:'sage'}).ok);
  assert.equal(st.homeWorkstation('sage').t,'desk');
  assert.equal(st.projectGeometry().homeBays.sage,undefined);
}
console.log('workstation-home: OK');
