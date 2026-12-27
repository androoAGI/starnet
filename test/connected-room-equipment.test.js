/* A shared room label is not permission. Check the effective saved host, not only
   what the pilot offers in its room editor. No model, user save or network. */
'use strict';
const assert = require('node:assert/strict');
const W=require('../frontend/app/worldmodel');
const Scope=require('../frontend/app/roomscope');
const Equipment=require('../frontend/app/equipmenthelp');
const Gear=require('../frontend/app/floorgear');
const {makeRouter}=require('../sidecar/routing/router');
const {makeSavedFloorProjection}=require('../sidecar/station-store');
const old=require('./fixtures/workstations-v016.json');
const id='wf_'+'d'.repeat(24), dock=id+'_d0';
function router(st) {
  const doc={...structuredClone(old.save.doc),station:st.serialize(),_saveRevision:7,_saveClient:'sharing'};
  const savedProjection=makeSavedFloorProjection({
    agentId:'agent',stamp:()=>'stable',loadPrimaryState:()=>({status:'ok',head:{revision:7,client:'sharing'},
      wrapper:{agentId:'agent',version:1,revision:7,client:'sharing',doc}})
  });
  assert.equal(savedProjection().status,'ok');
  const r=makeRouter({savedProjection,savedHost:true});
  return (aid,dockId)=>r.stationFor(aid,dockId)?.rooms.bay.objects.map(o=>o.objectType).sort() || [];
}
function setup() {
  const st=W.deserialize(structuredClone(old.save.doc.station));
  const main=st.spawnRoomId();
  const annex=st.addRoom({kind:'hab',rect:{x1:-12,y1:-2,x2:-1,y2:11}}).id;
  assert.ok(annex);
  assert.equal(Scope.displayId(annex,st),main);
  assert.ok(st.removeProp('p7').ok);
  const add=(t,x,y,extra={})=>{
    const p=st.addProp({t,x,y,w:2,h:2,...extra});
    assert.ok(p.ok,p.msg);
    return p.id;
  };
  const web=add('comms_dish',-5,4);
  const studio=add('studio',-9,5);
  add('workbench',-9,2);
  add('safe',-9,8);
  add('core',-5,8);
  add('desk',-3,1);
  const portal=add('connector_portal',-11,-1);
  assert.ok(st.bindConnector(portal,'example').ok);
  const terminal=add('plugin_terminal',-7,-1);
  assert.ok(st.bindPlugin(terminal,'example').ok);
  st.setWorkflows([{id,room:main,name:'News',mode:'saved',tasks:[{aid:'orion',text:'Prepare a short brief.'}]}]);
  const choose=(aid,kind='dish',shared=false,room=main)=>st.equipmentChoices(room).find(x=>x.agentId===aid && x.kind===kind && x.shared===shared);
  return {st,main,annex,add,web,studio,choose};
}
{
  const {st,main,annex,choose,add,web}=setup(), original=st.serialize(), plan=router(st);
  const docks=[undefined,'p10','p12','p15',dock];
  for(const key of docks) assert.deepEqual(plan('orion',key),['computer'],'imported seats begin local');
  assert.deepEqual(st.equipmentChoices('r3'),[],'a corridor cannot share equipment');
  assert.equal(st.webSharingFor('orion','p10').roomId,main);
  assert.equal(st.webSharingFor('orion',dock).seatId,'p5');
  assert.deepEqual(st.serialize(),original,'opening a preview is read-only');
  assert.ok(st.equipmentChoices(main).every(o=>['dish','studio'].includes(o.kind)));
  const stale=choose('orion');
  assert.ok(st.renameRoom(annex,'Annex').ok);
  assert.ok(!st.setEquipmentSharing(stale,true).ok);
  const share=choose('orion');
  assert.ok(!st.setEquipmentSharing({...share},true).ok,'a fabricated review cannot be submitted');
  assert.ok(st.setEquipmentSharing(share,true).ok);
  assert.ok(!st.setEquipmentSharing(share,true).ok);
  assert.equal(st.webSharingFor('orion',dock),null);
  assert.ok(Gear._inReach(st,st.propById(web),'orion'));
  assert.equal(Equipment.inspect(st,'orion','comms_dish').count,1);
  assert.ok(st.setEquipmentSharing(choose('luna','studio',false,annex),true).ok);
  assert.equal(st.webSharingFor('luna','p11')?.roomId, main);
  const again=W.deserialize(st.serialize()), saved=router(again);
  for(const key of docks) assert.deepEqual(saved('orion',key),['computer','dish']);
  assert.deepEqual(saved('luna','p11'),['computer','studio']);
  assert.deepEqual(again.serialize().props,original.props);
  assert.deepEqual(again.serialize().belts,original.belts);
  assert.deepEqual(again.serialize().meta.workflows,original.meta.workflows);
  const extra=add('comms_dish',-5,1);
  assert.ok(!Gear._inReach(st,st.propById(extra),'orion'),'a new device is not shared by an older approval');
  assert.ok(st.setEquipmentSharing(choose('orion','dish',true,annex),false).ok);
  assert.ok(st.setEquipmentSharing(choose('luna','studio',true,main),false).ok);
  assert.equal(st.doc().meta.roomEquipment,undefined);
  assert.ok(st.undo().ok);
  assert.deepEqual(router(st)('orion',dock),['computer'],'floor undo cannot grant permission');
}
// Breaking an open join, removing a device, replacing a seat or changing
// its occupant drops the grant. A repair or a history command cannot re-grant it.
for(const method of ['split','airlock','remove','desk','agent','swap','local']) {
  const {st,annex,main,web,choose,add}=setup();
  const air=add('airlock',-3,8,{w:1,h:1});
  assert.ok(st.setEquipmentSharing(choose('orion'),true).ok);
  assert.ok(st.bayObjects('orion',dock).includes('dish'));
  const r=method==='split'?st.moveRoom(annex,-4,0) :
    method==='airlock'?st.setDoorState(air,'closed') :
    method==='remove'?st.removeProp(web) :
    method==='desk'?st.removeProp('p5') :
    method==='agent'?st.assignDesk('p5','') :
    method==='swap'?st.assignDesk('p5','sage') :
    st.addProp({t:'comms_dish',x:13,y:7,w:2,h:2});
  assert.ok(r.ok,method+': '+r.msg);
  assert.equal(st.doc().meta.roomEquipment,undefined,method);
  if(method==='split') {
    assert.ok(st.moveRoom(annex,4,0).ok);
    assert.equal(Scope.displayId(annex,st),main);
    assert.ok(!st.bayObjects('orion',dock).includes('dish'),'rejoining cannot revive access');
    assert.ok(st.undo().ok);
  }
  assert.ok(st.undo().ok);
  assert.deepEqual(router(st)('orion',dock),['computer'],method);
  assert.ok(st.redo().ok && st.undo().ok);
  assert.equal(st.doc().meta.roomEquipment,undefined);
}
{
  const {st,add,annex,choose}=setup();
  assert.ok(st.removeProp('p5').ok);
  assert.ok(!choose('orion'),'no legacy unpowered computer can gain access');
  const a=add('bay',4,6,{agentId:'orion',onboard:true});
  const b=add('bay',9,6,{agentId:'orion',onboard:true});
  const offer=st.webSharingFor('orion',a);
  const single=st.equipmentChoices(offer.roomId,offer.seatId).find(o=>o.kind==='dish');
  assert.equal(single.count,1);
  assert.ok(st.setEquipmentSharing(single,true).ok);
  assert.ok(st.bayObjects('orion',a).includes('dish'));
  assert.ok(!st.bayObjects('orion',b).includes('dish'));
  assert.deepEqual(st.bayObjects('orion','p10'),['workbench']);
  const later=add('bay',13,7,{agentId:'orion',onboard:true});
  assert.ok(!st.bayObjects('orion',later).includes('dish'));
  assert.ok(st.setEquipmentSharing(choose('orion','dish',true,annex),false).ok);
  assert.equal(st.doc().meta.roomEquipment,undefined);
}
{
  const {st,annex,choose}=setup();
  const far=st.addRoom({kind:'hab',rect:{x1:-12,y1:12,x2:-5,y2:21}}).id;
  assert.ok(far && Scope.displayId(far,st)===Scope.displayId(annex,st));
  assert.ok(st.addProp({t:'desk',x:-10,y:15,agentId:'sage'}).ok);
  assert.ok(choose('sage'));
  assert.ok(st.setEquipmentSharing(choose('sage'),true).ok);
  assert.ok(!st.bayObjects('orion',dock).includes('dish'),'a longer open span does not approve another agent');
  const raw=st.serialize(), oldGrant=raw.meta.roomEquipment;
  for(const items of [['workbench','p8','r3','p5','r1','orion'],['dish','missing',annex,'p5','r1','orion'],
    ['dish','p8','r3','p5','r1','orion'],['dish','p8','r3','p5','r1','luna'],null]) {
    raw.meta.roomEquipment={...oldGrant,items:[items]};
    assert.deepEqual(router(W.deserialize(raw))('orion',dock),['computer']);
  }
  raw.meta.roomEquipment={...oldGrant,station:oldGrant.station+1};
  assert.ok(!W.deserialize(raw).bayObjects('sage',dock).includes('dish'));
}
// Joined rooms show one name on the floor, so every line that names one of them says that name, never a hidden section's.
{
  const {st,main,annex,web}=setup(), hidden=st.roomById(annex).name;
  assert.ok(st.removeProp(web).ok);
  assert.ok(st.renameRoom(main,'Studio').ok);
  assert.equal(Scope.nameRecord(st,annex).name,'Studio');
  assert.ok(st.addProp({t:'bay',x:-7,y:1,agentId:'sage'}).ok);
  assert.equal(st.agentRoomId('sage'),annex);
  globalThis.RoomScope=Scope;
  try {
    assert.equal(Equipment.inspect(st,'sage','cabinet').scope,'Studio');
    assert.match(Equipment.outsideWeb(st,{id:'s1',agentId:'sage'},'SAGE'),/place a DISH in Studio\.$/);
  } finally { delete globalThis.RoomScope; }
  assert.equal(Equipment.inspect(st,'sage','cabinet').scope,hidden,'without the page\'s room groups a section keeps its own name');
  const read=f=>require('node:fs').readFileSync(require('node:path').join(__dirname,'../frontend/app',f),'utf8');
  assert.match(read('build.js'),/propRoom = propAt && \([^\n]*RoomScope\.nameRecord\(station, propAt\)/);
  const app=read('app.js');
  assert.match(app,/const deskRoom = [^\n]*RoomScope\.nameRecord\(station, ?desk\.roomId\)/);
  assert.match(app,/if \(seat\) \{[^\n]*RoomScope\.nameRecord\(station, ?/);
}
// The airlock card says what sealing ends before anybody presses SEALED (12-24): it promised that tools and permissions stay the same.
{
  const {st,annex,choose,add}=setup(), {fnBody}=require('./_fnbody.js');
  const air=add('airlock',-3,8,{w:1,h:1}), build=require('node:fs').readFileSync(require('node:path').join(__dirname,'../frontend/app/build.js'),'utf8');
  const says=()=>{
    const made=[], el=()=>({classList:{add(){}},querySelectorAll:()=>[],addEventListener(){}});
    const ctx={station:st,WorldModel:W,root:{appendChild(){}},document:{createElement:()=>{const g=el();made.push(g);return g;}},agentLabel:id=>id.toUpperCase(),cardCloseAll(){},cardRegister(){},requestAnimationFrame(){},sfx(){},flashTip(){},propLabel:t=>t,workflowIntroHTML:(a,b,text)=>'<p>'+text+'</p>'};
    require('node:vm').runInNewContext(fnBody(build,'function sealEnds(')+'\n'+fnBody(build,'function openDoorPicker(')+'\nopenDoorPicker('+JSON.stringify(air)+')',ctx);
    return /<p>(.*?)<\/p>/.exec(made[0].innerHTML)[1];
  };
  assert.match(says(),/^Decide if the crew can walk in and out\. Their work, tools and permissions stay the same\.$/,'nothing is shared: nothing ends');
  assert.ok(st.setEquipmentSharing(choose('orion'),true).ok); assert.ok(st.setEquipmentSharing(choose('luna','studio',false,annex),true).ok);
  const before=JSON.stringify(st.serialize());
  assert.match(says(),/Sealing ends the equipment shared from the next room: ORION \(Web\), LUNA \(Images\)\. Opening it again does not bring that back\. Share it again in Room settings\.$/);
  assert.doesNotMatch(says(),/stay the same/);
  assert.equal(JSON.stringify(st.serialize()),before,'looking changes nothing');
  assert.ok(st.setDoorState(air,'closed').ok); assert.equal(st.doc().meta.roomEquipment,undefined);
  assert.ok(st.setDoorState(air,'open').ok); assert.equal(st.doc().meta.roomEquipment,undefined,'as the card said');
  assert.match(says(),/stay the same/);
}
console.log('Connected rooms: saved grants, recipient limits, gear reach, old bays, split and revocation OK');
