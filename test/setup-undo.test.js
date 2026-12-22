/* node test/setup-undo.test.js — Build's UNDO starts after setup.

   Setup puts the Overseer's desk on the starter floor and, at its last question, builds the station the person chose. Both
   went through the ordinary edits, so the first time Build opened UNDO was lit with nothing built yet: one press took the
   chosen station away, two more the desk. What setup did is where the history starts. What a person did keeps its undo.
   Runs the app's own two setup steps and Build's own key painter on the real station model and presets. */
'use strict';
const A = require('./_assert.js');
const { readFrontendFile } = require('./helpers/frontend-source.js');
const { liftProp, callRegion, functionSourceIn } = require('./helpers/source.js');
const WorldModel = require('../frontend/app/worldmodel.js');
const PropSprites = require('../frontend/app/propsprites.js');
const StationTemplates = require('../frontend/app/stationtemplates.js');
const app = readFrontendFile('app/app.js'), build = readFrontendFile('app/build.js');

/* Entering the station, as enterGame does it: the saved floor or a new one, then the lead's desk. */
const boot = callRegion(app, '    const hadStationId = ', "\n    if (typeof World.loadStation === 'function')").split('\n').slice(0, -1).join('\n');
const enter = new Function('WorldModel', 'pendingStationDoc', 'agent', 'persist', 'watchStationSave', 'let station = null;\n' + boot + '\nreturn station;');
const begin = (saved, onSave) => enter(WorldModel, saved || null, { id: 'agent' }, onSave || (() => {}), () => {});
/* The last setup question's seam, as the app hands it to the awakening. */
const seam = liftProp(callRegion(app, 'Onboarding.start({', '\n      });'), 'stations');
const setup = station => new Function('station', 'WorldModel', 'PropSprites', 'StationTemplates', 'return (' + seam + ');')(station, WorldModel, PropSprites, StationTemplates);
/* Build's UNDO and REDO keys for this station: are they lit? */
const keys = station => {
  const undoBtn = {}, redoBtn = {};
  new Function('station', 'undoBtn', 'redoBtn', functionSourceIn(build, 'updateUndoRedo') + '\nupdateUndoRedo();')(station, undoBtn, redoBtn);
  return { undo: !undoBtn.disabled, redo: !redoBtn.disabled };
};
const OFF = { undo: false, redo: false }, desks = station => station.propsByAgent('agent').length;
const same = (station, floor) => JSON.stringify(station.serialize().props) === JSON.stringify(floor.props);
const place = station => {   // what a person does in Build: put a plant on the first free spot
  for (let y = 0; y < 40; y++) for (let x = -20; x < 40; x++) if (station.canPlaceProp('plant', x, y, 1, 1).ok) return station.addProp({ t: 'plant', x, y, w: 1, h: 1 }).id;
  throw new Error('no free spot for a plant');
};
A.ok(boot.includes('ensureWorkstation') && seam.includes('apply:'), 'both setup steps were found in the app');

// one room: the desk came with the station
{
  const saves = [], station = begin(null, () => saves.push(1)), floor = station.serialize();
  A.ok(desks(station) === 1 && saves.length === 1, 'a new station has the Overseer\'s desk, and it is saved');
  A.eq(keys(station), OFF, 'one room, just set up: UNDO is off');
  A.ok(!station.undo().ok && same(station, floor), 'Ctrl+Z takes nothing away either');
}
// every station the setup question offers
for (const pick of StationTemplates.catalog.filter(c => c.group === 'work')) {
  const station = begin(), S = setup(station), seen = [];
  station.onChange(() => seen.push(keys(station)));   // Build paints its keys on every change
  A.ok(S.fresh() && S.apply(pick.id).ok && station.doc().meta.templateId === pick.id && desks(station) === 1, pick.name + ': built, and the Overseer keeps one desk');
  A.eq([keys(station), seen[seen.length - 1]], [OFF, OFF], pick.name + ', just set up: UNDO is off, also in a Build window that is already open');
  const done = station.serialize();
  A.ok(!station.undo().ok, pick.name + ': there is no way back past setup');
  const id = place(station);
  A.eq(keys(station), { undo: true, redo: false }, pick.name + ': the person\'s first piece lights UNDO');
  A.ok(station.undo().ok && !station.propById(id), pick.name + ': UNDO takes that piece back');
  A.ok(same(station, done), pick.name + ': and nothing of the station');
  A.eq(keys(station), { undo: false, redo: true }, pick.name + ': then UNDO is off again and REDO is lit');
  A.ok(station.redo().ok && !!station.propById(id), pick.name + ': REDO puts the piece back');
}
// a person who built something before answering keeps every step of it
{
  const station = begin(), id = place(station), own = station.serialize();
  A.ok(setup(station).apply('software').ok && !station.propById(id), 'the chosen station replaces a floor the person already worked on');
  A.ok(station.undo().ok && !!station.propById(id), 'one UNDO brings their floor back');
  A.ok(same(station, own), 'exactly as they left it');
  A.ok(station.undo().ok && !station.propById(id), 'the next takes back their own piece');
  A.eq([keys(station).undo, desks(station)], [false, 1], 'and there it ends: the desk stays');
}
// a preset picked in Build is the person's own edit
{
  const station = begin(), before = station.serialize();
  A.ok(station.replaceLayout(StationTemplates.build('research', WorldModel, PropSprites, station.doc()._nid + 100)).ok && keys(station).undo, 'a preset picked in Build lights UNDO');
  A.ok(station.undo().ok, 'and one UNDO takes it back');
  A.ok(same(station, before), 'to the floor before it');
}
// a station opened again: a desk the app has to put back is not the person's edit either
{
  const saved = WorldModel.create(WorldModel.starterDoc()).serialize(), station = begin(saved);
  A.eq([desks(station), keys(station)], [1, OFF], 'a saved station whose Overseer had no desk gets one, and UNDO is off');
  const again = begin(station.serialize());
  A.eq([desks(again), keys(again)], [1, OFF], 'opened once more: same desk, UNDO off');
  place(again); again.undo();
  A.eq(keys(again), { undo: false, redo: true }, 'an undone piece waits behind REDO');
  again.startHistory();
  A.eq(keys(again), OFF, 'and where the history starts anew, there is nothing to redo either');
}
A.report('setup-undo.test');
