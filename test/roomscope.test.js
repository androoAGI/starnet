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

// 8) Deleting the active room clears activeRoom cleanly on sync()
st.removeRoom(r2);
RoomScope.sync();
ok(RoomScope.activeRoomId() === null, 'deleting active room resets scope cleanly to ALL');

console.log(`tests: OK (${n} assertions)`);
