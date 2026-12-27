'use strict';
const assert = require('assert');
const path = require('path');
const WorldModel = require(path.resolve(__dirname, '..', 'frontend', 'app', 'worldmodel.js'));
const Workstreams = require(path.resolve(__dirname, '..', 'frontend', 'app', 'workstreams.js'));
const RoomScope = require(path.resolve(__dirname, '..', 'frontend', 'app', 'roomscope.js'));

let n = 0;
function ok(cond, msg) { assert.ok(cond, msg); n++; }

// 1) Build a 2-room station + corridor with agents in distinct rooms
const st = WorldModel.create();
const r1 = st.spawnRoomId();
st.renameRoom(r1, 'MAIN BRIDGE');
st.placeHallway({ rect: { x1: 18, y1: 4, x2: 20, y2: 6 } });
const added = st.addRoom({ kind: 'lab', name: 'CODE LAB', rect: { x1: 21, y1: 0, x2: 34, y2: 10 } });
ok(added.ok, 'second room created');
const r2 = added.id;

const d1 = st.addProp({ t: 'desk', x: 8, y: 2 });
ok(d1.ok, 'main desk placed');
st.assignDesk(d1.id, 'agent');

const d2 = st.addProp({ t: 'desk', x: 24, y: 2 });
ok(d2.ok, 'code lab desk placed');
st.assignDesk(d2.id, 'kai');

// 2) roomOfAgent resolves agents to their desk's room
ok(RoomScope._roomOfAgent('agent', st) === r1, 'overseer resolves to MAIN BRIDGE');
ok(RoomScope._roomOfAgent('kai', st) === r2, 'kai resolves to CODE LAB');

// 3) listRooms filters out corridors and attaches crew membership cleanly
const rooms = RoomScope._listRooms(st, ['agent', 'kai']);
ok(rooms.length === 2, 'lists 2 non-corridor rooms (hallway excluded)');
const lab = rooms.find(r => r.id === r2);
ok(lab && lab.name === 'CODE LAB', 'lab named CODE LAB');
ok(lab.crewIds.includes('kai') && !lab.crewIds.includes('agent'), 'CODE LAB holds only kai');

// 4) belongsToRoom respects explicit roomId, legacy null roomId, and deleted rooms
const validRooms = new Set(rooms.map(r => r.id));
const labCrew = new Set(lab.crewIds);
ok(RoomScope._belongsToRoom({ id: 'w1', agentId: 'kai', roomId: r2 }, r2, { validRooms, roomCrewIds: labCrew }), 'explicit lab roomId matches lab');
ok(!RoomScope._belongsToRoom({ id: 'w2', agentId: 'kai', roomId: r1 }, r2, { validRooms, roomCrewIds: labCrew }), 'explicit bridge roomId excluded from lab');
ok(RoomScope._belongsToRoom({ id: 'w3', agentId: 'kai', roomId: null }, r2, { validRooms, roomCrewIds: labCrew }), 'legacy null roomId falls back to agent room');
ok(!RoomScope._belongsToRoom({ id: 'w4', agentId: 'agent', roomId: null }, r2, { validRooms, roomCrewIds: labCrew }), 'legacy overseer chat excluded from lab');
ok(RoomScope._belongsToRoom({ id: 'w5', agentId: 'kai', roomId: 'deleted_room' }, r2, { validRooms, roomCrewIds: labCrew }), 'deleted room falls back to agent current room');

// 5) pickFloorRoom: 1-room station is no-op; 2+ rooms focuses room or resets to ALL on void
const solo = WorldModel.create();
ok(RoomScope.pickFloorRoom(solo, solo.spawnRoomId(), null) === undefined, '1-room floor click is a no-op');
ok(RoomScope.pickFloorRoom(st, r2, null) === r2, 'clicking CODE LAB floor focuses CODE LAB');
ok(RoomScope.pickFloorRoom(st, null, r2) === null, 'clicking void while focused resets to ALL');
ok(RoomScope.pickFloorRoom(st, null, null) === undefined, 'clicking void when already ALL is a no-op');

// Returning to All Rooms while the camera is still moving must cancel that movement.
{
  const src = require('fs').readFileSync(path.resolve(__dirname, '..', 'frontend', 'app', 'world.js'), 'utf8');
  const focus = require('./_fnbody').fnBody(src, 'function setFocusRoom(');
  let fits = 0;
  const camera = { focusRoomId: r2, camLerp: { scale: 2 }, camLock: { id: 'kai' }, camUserAt: 0,
    performance: { now: () => 100 }, refit() { fits++; } };
  const setFocusRoom = require('vm').runInNewContext(focus + '\nsetFocusRoom', camera);
  setFocusRoom(r2, { pan: false });
  ok(camera.camLerp && camera.camLock && fits === 0, 'passive room sync leaves the camera alone');
  setFocusRoom(null, { pan: true });
  ok(!camera.camLerp && !camera.camLock && fits === 1 && camera.camUserAt === 100, 'All Rooms cancels the previous zoom and refits the station');
}

// 6) conveyorApproachTile prefers standing south of the exact dockId facing north
const bay = st.addProp({ t: 'bay', x: 26, y: 5 });
ok(bay.ok, 'bay placed in CODE LAB');
ok(st.assignPropAgent(bay.id, 'kai').ok, 'KAI is assigned to the dock before a crate can call them');
const geo = st.projectGeometry();
const bayGeo = geo.props.find(p => p.id === bay.id);
const tile = RoomScope.conveyorApproachTile(geo, new Set(), 'kai', bay.id, null);
ok(tile && tile.y === bayGeo.y + (bayGeo.h || 1) && tile.face === 'north', 'approach tile sits immediately south of BAY facing north');

ok(RoomScope.conveyorApproachTile(geo, new Set(), 'kai', 'gone', bay) === null, 'a removed dock does not send the agent to a different line');
ok(!RoomScope.bayLinkOrigin(geo, 16, { fromBayId: bay.id, toId: 'luna' }), 'never link a bay to the wrong worker');
ok(!!RoomScope.bayLinkOrigin(geo, 16, { fromBayId: bay.id, toId: 'kai' }), 'a real dock can point to its worker');

// 7) startWorkstream stamps roomId and survives Workstreams serialize -> init round-trip
RoomScope._reset();
RoomScope.init({ station: () => st, agentIds: () => ['agent', 'kai'] });
RoomScope.setRoom(r2, { pan: false });
ok(RoomScope.activeRoomId() === r2, 'setRoom activates CODE LAB');
ok(RoomScope.showsAgent('kai') && RoomScope.showsAgent('agent'), 'CODE LAB shows specialist kai + pinned overseer agent');
ok(!RoomScope.showsAgent('luna'), 'CODE LAB hides agents from other rooms');

Workstreams.init(null);
const started = Workstreams.startSession(RoomScope.sessionOptions(null));
ok(started && started.roomId === r2 && started.agentId === 'kai', 'new workstream inside CODE LAB stamps roomId and binds specialist kai');
ok(Workstreams.startSession(RoomScope.sessionOptions(null)) === started, 'a second click reuses the same blank');
const worker = { id: 'kai' };
RoomScope.markConveyorRun({ agentId: 'kai', trigger: 'schedule' }, worker, [], true);
ok(!worker.taskViaConveyor, 'a schedule without a dock never pulls a worker to a bay');
RoomScope.markConveyorRun({ agentId: 'kai', dockId: bay.id }, worker, [], true);
ok(worker.taskViaConveyor && worker.conveyorDockId === bay.id, 'an assigned dock draws its real worker');
const saved = Workstreams.serialize();
Workstreams.init(JSON.parse(JSON.stringify(saved)));
const restored = Workstreams.get(started.id);
ok(restored && restored.roomId === r2 && restored.agentId === 'kai', 'roomId survives Workstreams serialize/init round-trip');

// Painted signs use the same world coordinates as the pointer, even above the room's floor.
const signs = [];
const ctx = { save() {}, restore() {}, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
  strokeRect(x, y, w, h) { signs.push({ x: x + w / 2, y: y + h / 2 }); }, measureText(t) { return { width: t.length * 7 }; }, fillText() {} };
const zones = { [r1]: { x1: 0, y1: 0, x2: 17, y2: 10 }, [r2]: { x1: 21, y1: 0, x2: 34, y2: 10 } };
RoomScope.drawRoomFocus(ctx, st, { zones }, 16, 1.5, r2);
ok(RoomScope.signAt(signs[0]) === r1 && RoomScope.signAt(signs[1]) === r2, 'the painted name selects the right room');
ok(RoomScope.signAt({ x: -20, y: -20 }) === undefined, 'open space outside the room still takes you back');
RoomScope.drawRoomFocus(ctx, solo, { zones }, 16, 1, null);
ok(RoomScope.signAt(signs[1]) === undefined, 'old signs cannot select rooms after a station change');

// An idle computer has one named click target. A paired one has its own hardware sign.
const computer = { t: 'desk', id: 'desk1', x: 24, y: 6, w: 2, h: 1, agentId: 'kai' };
const layout = { zones, props: [computer] };
const idleBody = id => ({ name: id });
RoomScope.drawDeskSigns(ctx, layout, 12, 2, r2, idleBody);
const plate = signs[signs.length - 1];
ok(RoomScope.deskSignAt(plate, layout, r2) === computer, 'name and monitor share a computer');
ok(RoomScope.deskSignAt({ x: plate.x, y: computer.y * 12 - 10 }, layout, r2) === computer, 'the exposed monitor top remains clickable');
ok(!RoomScope.deskSignAt(plate, layout, r1) && !RoomScope.deskSignAt(plate, { ...layout }, r2), 'old desk plate is inactive after switching floors');
RoomScope.drawDeskSigns(ctx, layout, 12, 2, null, idleBody);
ok(!RoomScope.deskSignAt(plate, layout, null), 'no standing desk labels across all rooms');
RoomScope.drawDeskSigns(ctx, layout, 12, 2, null, idleBody, computer.id);
ok(RoomScope.deskSignAt(plate, layout, null) === computer, 'hover identifies a desk even on the overview');
layout.props.push({ deskId: computer.id });
RoomScope.drawDeskSigns(ctx, layout, 12, 2, r2, idleBody);
ok(!RoomScope.deskSignAt(plate, layout, r2), 'no second name over a connected workstation');

const labels = [];
const portPlate = { linked: computer, ip: { t: 'intake', x: 1, y: 1, w: 2, h: 2 },
  exit: { t: 'outbox', x: 11, y: 1, w: 2, h: 2 }, box: { x: 2, y: 3, w: 48, h: 8 } };
const portCtx = { ...ctx, fillText(text) { labels.push(text); } };
RoomScope.drawPortNames(portCtx, [portPlate], 12, 1);
RoomScope.drawPortNames(portCtx, [{ ...portPlate, linked: null }, { ...portPlate, exit: null }], 12, 2);
ok(!labels.length, 'no extra lettering on a distant, standalone or broken route');
RoomScope.drawPortNames(portCtx, [portPlate], 12, 2);
ok(labels.join(',') === 'INBOX,OUTBOX', 'the two ends match the preview labels');
ok(RoomScope.inboxSignAt([portPlate], { x: 48, y: 6 }) === portPlate.ip &&
  !RoomScope.inboxSignAt([portPlate], { x: 51, y: 6 }), 'the whole title opens the correct Inbox, never the space beside it');

// 8) Deleting the active room clears activeRoom cleanly on sync()
st.removeRoom(r2);
RoomScope.sync();
ok(RoomScope.activeRoomId() === null, 'deleting active room resets scope cleanly to ALL');
ok(!RoomScope.setRoom(r1, { pan: false }) && RoomScope.showsAgent('luna'), 'a sole remaining room never filters out station work');

// A wall-free addition is one named room. Physical ownership must survive a split.
{
  const floor=WorldModel.create();
  const main=floor.spawnRoomId();
  floor.renameRoom(main,'Design Deck');
  const annex=floor.addRoom({kind:'hab',rect:{x1:-10,y1:-2,x2:-1,y2:12}}).id;
  const other=floor.addRoom({kind:'lab',name:'Research',rect:{x1:24,y1:0,x2:34,y2:10}}).id;
  const desk=floor.addProp({t:'desk',x:-6,y:4});
  ok(annex && other && desk.ok && floor.assignDesk(desk.id,'luna').ok,'seed an offset open floor and separate lab');
  const before=floor.roomById(annex).name;
  RoomScope._reset();
  RoomScope.init({station:()=>floor,agentIds:()=>['agent','luna']});
  const joined=RoomScope.rooms();
  ok(joined.length===2 && joined[0].memberIds.includes(annex) && joined[0].name==='Design Deck','open addition inherits the existing room name');
  const group=RoomScope.roomInfo(floor,annex);
  ok(group.rooms===2 && group.sections===2 && group.name==='Design Deck' && group.shared.includes('hallway'),
    'Build distinguishes visible rooms from connected sections and explains shared renaming');
  ok(!RoomScope.roomInfo(floor,other).shared,'a separate lab has its own name');
  ok(RoomScope.pickFloorRoom(floor,annex,null)===main && RoomScope.setRoom(annex,{pan:false})===main,'either floor selects one room');
  ok(RoomScope.showsAgent('luna') && RoomScope.roomOfAgent('luna')===annex,'agent shows without changing their actual desk');
  ok(RoomScope.sessionOptions('luna').roomId===annex,'new sessions keep the desk section for a later split');
  const chat={roomId:annex,agentId:'luna'};
  ok(RoomScope.strictlyInRoom(chat) && RoomScope.strictlyInRoom({roomId:main}) &&
    !RoomScope.strictlyInRoom({roomId:other,agentId:'luna'}),'saved sessions follow both joined sections but exclude a different room');
  const home=require('../frontend/app/workhome');
  ok(home.inRoom({jobId:'j',line:'run'},joined[0],[{key:'run',roomId:annex}]),'a workflow result stays visible across the open join');
  ok(home.inRoom({agentId:'luna'},joined[0],[],()=>annex) && !home.inRoom({agentId:'luna'},joined[0],[],()=>other),'chat results obey original ownership');
  const names=[], scene=floor.projectGeometry();
  RoomScope.drawRoomFocus({...ctx,fillText:t=>names.push(t)},floor,scene,16,1,main);
  ok(names.join('|')==='DESIGN DECK|RESEARCH','one sign per open floor, one for the lab');
  const target=RoomScope.roomCamTarget(scene,{width:800,height:550},16,(x,a,b)=>Math.min(b,Math.max(a,x)),.1,3,main);
  const center=(scene.zones[annex].x1+scene.zones[main].x2+1)*8;
  ok(Math.abs(target.panX+center*target.scale-400)<.01,'camera frames both sections');
  ok(!RoomScope.rename(floor,main,'   ').ok && !RoomScope.rename(floor,annex,'RESEARCH').ok,'blank and duplicate names rejected');
  ok(RoomScope.rename(floor,annex,'  Studio  ').ok && RoomScope.activeRoomObj().name==='Studio','renaming either part updates the group');
  const restored=WorldModel.create(JSON.parse(JSON.stringify(floor.serialize())));
  ok(RoomScope._listRooms(restored,[])[0].name==='Studio' && restored.roomById(annex).name===before,'save round-trip preserves both original module IDs');
  restored.renameRoom(annex,'Annex');
  const fallback=restored.ROOM_KINDS[restored.roomById(main).kind].label+'-1234';
  ok(!RoomScope.rename(restored,annex,fallback).ok && RoomScope.roomInfo(restored,main).name==='Studio',
    'a generated-looking title cannot silently hand a shared name to another section');
  floor.undo();
  ok(RoomScope.activeRoomObj().name==='Design Deck','undo restores the displayed name');
  ok(floor.moveRoom(annex,-4,0).ok && RoomScope.rooms().length===3 && !RoomScope.strictlyInRoom(chat),'pulling a section away restores its own scope');
  floor.undo();
  ok(RoomScope.rooms().length===2 && RoomScope.strictlyInRoom(chat),'undo reconnects the session');
  const bottom=floor.addRoom({kind:'hab',rect:{x1:-10,x2:-3,y1:13,y2:21}});
  ok(bottom.ok && RoomScope.displayId(bottom.id)===main,'open joins compose around a corner');
  const door=floor.addProp({t:'airlock',x:-4,y:8});
  ok(door.ok && floor.setDoorState(door.id,'closed').ok && RoomScope.displayId(annex)===annex,'closed airlock separates the room');
  floor.undo();
  ok(RoomScope.displayId(annex)===main,'airlock undo invalidates the room cache');
}

console.log(`tests: OK (${n} assertions)`);
