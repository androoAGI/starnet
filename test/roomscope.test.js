/* node test/roomscope.test.js — Named Room Scoping (frontend/app/roomscope.js). */
'use strict';
const A = require('./_assert.js');
const RS = require('../frontend/app/roomscope.js');
const WorldModel = require('../frontend/app/worldmodel.js');

const st = WorldModel.create();
const r1 = st.spawnRoomId();
st.renameRoom(r1, 'MAIN BRIDGE');
const r2 = st.addRoom({ kind: 'lab', name: 'CODE LAB', rect: { x1: 18, y1: 0, x2: 33, y2: 10 } }).id;

const d1 = st.addProp({ t: 'desk', x: 8, y: 2 });
st.assignDesk(d1.id, 'agent');
const d2 = st.addProp({ t: 'desk', x: 21, y: 2 });
st.assignDesk(d2.id, 'kai');

A.eq(RS._roomOfAgent('agent', st), r1, 'Overseer resolves to MAIN BRIDGE via desk');
A.eq(RS._roomOfAgent('kai', st), r2, 'KAI resolves to CODE LAB via desk');

const listed = RS._listRooms(st, ['agent', 'kai']);
A.eq(listed.length, 2, 'lists both rooms');
A.eq(listed[0].name, 'MAIN BRIDGE', 'first room is MAIN BRIDGE');
A.eq(listed[0].crewIds, ['agent'], 'NOVA is in MAIN BRIDGE');
A.eq(listed[1].name, 'CODE LAB', 'second room is CODE LAB');
A.eq(listed[1].crewIds, ['kai'], 'KAI is in CODE LAB');

const validRooms = new Set([r1, r2]);
const codeCrew = new Set(['kai']);
A.eq(RS._belongsToRoom({ id: 'w1', roomId: r2, agentId: 'agent' }, r2, { validRooms, roomCrewIds: codeCrew }), true, 'explicit w.roomId wins for matching room');
A.eq(RS._belongsToRoom({ id: 'w2', roomId: r1, agentId: 'kai' }, r2, { validRooms, roomCrewIds: codeCrew }), false, 'explicit w.roomId excludes other rooms even if agent moved');
A.eq(RS._belongsToRoom({ id: 'w3', roomId: null, agentId: 'kai' }, r2, { validRooms, roomCrewIds: codeCrew }), true, 'legacy roomId:null falls back to agent room membership');
A.eq(RS._belongsToRoom({ id: 'w4', roomId: 'r_deleted', agentId: 'kai' }, r2, { validRooms, roomCrewIds: codeCrew }), true, 'deleted roomId falls back safely instead of hiding history');
A.eq(RS._belongsToRoom({ id: 'w5', roomId: r1, agentId: 'agent' }, null, { validRooms, roomCrewIds: codeCrew }), true, 'ALL mode (null) shows every session');

A.report();
