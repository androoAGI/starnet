/* node test/step-web.test.js — THE STEP SAYS WHEN IT CANNOT SEARCH THE WEB (0.17 review D8).

   Pressing Run or a schedule gives every step public web research; a file, a webhook, Gmail or a chat message gives a step only what its
   room holds (proved on a real station by workflow-web-by-start.http.test.js). Here: the sentence names the room the DISH belongs in, the
   one the station counts, on real floors; and the Workflow panel's step card shows it when this workflow has such a start, and only then. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs'), path = require('path'), vm = require('vm');
const WM = require('../frontend/app/worldmodel.js');
const WL = require('../frontend/app/workflowline.js');
const EquipmentHelp = require('../frontend/app/equipmenthelp.js');
const { makeRouter } = require('../sidecar/routing/router.js');
const { makeSavedFloorProjection } = require('../sidecar/station-store.js');
const saved = require('./fixtures/workstations-v016.json').save.doc;
const { floorOf } = require('./helpers/saved-floor.js');

const SAYS = room => 'When a file, webhook, Gmail, chat or another workflow starts this workflow, this step cannot search the web. To allow it, place a DISH in ' + room + '.';
const TAIL = room => ' To allow it, place a DISH in ' + room + '.';
const CHAT = room => 'When a group chat, or a chat with anyone but you, starts this workflow, this step cannot search the web.' + TAIL(room);
const WAITED = room => 'In a job that waited for your decision, this step cannot search the web, unless you started that job with Run.' + TAIL(room);
const belt = (x, dir) => ({ x, y: 0, dir });
const base = equip => WM.deserialize(floorOf({
  props: [{ id: 'i', t: 'intake', x: 0, y: 0, w: 1, h: 1 }, { id: 'b1', t: 'bay', x: 4, y: 0, w: 1, h: 1, agentId: 'ada' }, { id: 'o', t: 'outbox', x: 7, y: 0, w: 1, h: 1 }],
  belts: [1, 2, 3, 5, 6].map(x => belt(x, 'E')) }, { equip }));
const step = st => st.props().find(p => p.id === 'b1');
const says = st => EquipmentHelp.outsideWeb(st, step(st), 'ADA');
// what the station itself gives the step at that seat: the sentence must never disagree with it
const holds = st => {
  const head = { revision: 7, client: 'web' }, doc = { ...structuredClone(saved), station: st.serialize(), _saveRevision: 7, _saveClient: 'web' };
  const savedProjection = makeSavedFloorProjection({ agentId: 'agent', stamp: () => 'stable', loadPrimaryState: () => ({ status: 'ok', head, wrapper: { agentId: 'agent', version: 1, ...head, doc } }) });
  const s = makeRouter({ savedProjection, savedHost: true }).stationFor('ada', 'b1');
  return s ? s.rooms.bay.objects.map(o => o.objectType) : [];
};

// 1. the room that counts
{
  const st = base(['computer']), work = st.roomAt(4, 0);
  A.ok(st.renameRoom(work, 'Press Room').ok, 'the workflow stands in the Press Room');
  A.eq(says(st), SAYS('Press Room'), 'no dish there: the step says so and names the room');
  A.ok(!holds(st).includes('dish'), 'the station gives the step no dish');
  const room = st.addRoom({ kind: 'hab', rect: { x1: 40, y1: 0, x2: 50, y2: 8 } }).id;
  A.ok(st.renameRoom(room, 'Ada’s Office').ok, 'a second room');
  const dish = st.addProp({ t: 'comms_dish', x: 46, y: 4, w: 2, h: 2 });
  A.ok(dish.ok && !holds(st).includes('dish') && says(st) === SAYS('Press Room'), 'a dish in another room does not count');
  A.ok(st.removeProp(st.props().find(p => p.t === 'console').id).ok && st.addProp({ t: 'desk', x: 42, y: 3, w: 2, h: 1, agentId: 'ada' }).ok, 'Ada’s desk moves to that room');
  A.ok(holds(st).includes('dish'), 'the station now counts the room with Ada’s desk, wherever the step stands');
  A.eq(says(st), '', 'so the step says nothing');
  A.ok(st.removeProp(dish.id).ok && !holds(st).includes('dish'), 'the dish goes');
  A.eq(says(st), SAYS('Ada’s Office'), 'and the step names the room with Ada’s desk, not the one it stands in');
}
A.eq(says(base(['computer', 'dish'])), '', 'a dish beside the step: nothing to say');
A.eq(EquipmentHelp.outsideWeb(base(['computer']), { id: 'b1', t: 'bay' }, 'ADA'), '', 'a step nobody works says nothing');

// 2. the card: only for a workflow something outside can start, and only where it is true
{
  const src = fs.readFileSync(path.join(__dirname, '..', 'frontend/app/workflowpanel.js'), 'utf8').replace(/\r\n/g, '\n');
  const bodies = ['function outsideHTML(p)', 'function deskHTML(p)'].map(h => A.fnBody(src, h));
  A.ok(bodies.every(b => b.length > 60) && /^  const computeHTML = p => deskHTML\(p\) \+ outsideHTML\(p\);$/m.test(src), 'the step card is made of the desk line and this one');
  const card = o => {
    const st = o.st || base(['computer']); st.renameRoom(st.roomAt(4, 0), o.room || 'Press Room');
    const S = { lineKey: 'line-b1', lt: { triggers: o.triggers || [] }, chans: o.chans || null, cron: null };
    const flow = { order: ['b0', 'b1', 'b2'], docks: { ...(o.col ? { b0: { agentId: 'zed', col: 0, routed: true } } : {}), b1: { agentId: 'ada', col: o.col || 0, routed: true }, b2: { agentId: 'bo', col: 1, routed: true } },
      gates: o.gate ? [{ kind: 'loop', propId: 'g', when: 'approved', backTo: 'b2', after: ['b2'], col: 1, ...o.gate }] : [] };
    if (!o.col) flow.order.shift();
    if (o.clock) S.cron = { enabled: true, jobs: [{ id: 'j', name: 'Daily', agentId: o.col ? 'zed' : 'ada', dockId: o.col ? 'b0' : 'b1', runsLine: true, enabled: o.clock !== 'paused' }] };
    const env = { S, EquipmentHelp, WL: () => WL, H: { plan: () => (o.sends ? { sendTo: o.sends } : null), station: () => st, hasCompute: () => true, human: String, agents: () => [{ id: 'ada', name: 'Ada', approvalMode: o.mode, executionProfile: o.profile }] },
      flow: () => flow, prop: id => id === 'g' ? { id, t: 'loop', ...o.gateProp } : st.props().find(p => p.id === id), nameOf: () => 'Ada', agentOf: id => (id === 'ada' ? { id, approvalMode: o.mode, executionProfile: o.profile } : null),
      ltMine: () => S.lt.triggers.filter(t => t.lineId === S.lineKey), triggers: f => WL.lineStarts(f, { lt: S.lt, lineKey: S.lineKey, cron: S.cron, chans: S.chans, agents: [{ id: 'ada', name: 'Ada' }] }),
      esc: s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;') };
    return vm.runInNewContext(bodies.join('\n') + '\n(p => deskHTML(p) + outsideHTML(p))', env)(o.bare ? null : step(st));
  };
  const file = { id: 't1', kind: 'folder', lineId: 'line-b1', enabled: true, config: { path: 'C:/in' } };
  A.ok(!/web/.test(card({})), 'a workflow only a person or a schedule starts says nothing about it');
  A.ok(card({ triggers: [file] }).includes('<p class="wf-help wf-outside">' + SAYS('Press Room') + '</p>'), 'a watched folder: the card says it, under the line about the desk');
  for (const kind of ['webhook', 'email', 'channel']) A.ok(card({ triggers: [{ ...file, kind, config: {} }] }).includes('cannot search the web'), kind + ': so does this one');
  A.ok(card({ triggers: [{ ...file, enabled: false }] }).includes('cannot search the web'), 'a paused rule too: it is about what happens when it starts');
  A.ok(!/web/.test(card({ triggers: [{ ...file, lineId: 'another' }] })), 'another workflow’s folder says nothing here');
  A.ok(card({ chans: { telegram: { configured: true, connected: true, agentName: 'Ada' } } }).includes('cannot search the web'), 'a chat the first step’s agent answers: so does this one');
  A.ok(!/web/.test(card({ chans: { telegram: { configured: true, connected: true, agentName: 'Grace' } } })), 'a chat another agent answers starts something else');
  // SEND TO (0.17 hold): what another workflow sends on starts this one without the web too, and the card said nothing
  A.ok(card({ sends: { o2: { intakeId: 'i', fromLine: 'line-b2', toLine: 'line-b1' } } }).includes(SAYS('Press Room')), 'another workflow sends its work here: so does this one');
  A.ok(!/web/.test(card({ sends: { o: { intakeId: 'i2', fromLine: 'line-b1', toLine: 'line-b2' } } })), 'one that only sends its own work on is started by a person');
  A.ok(!/web/.test(card({ triggers: [file], mode: 'full' })), 'Full Access has the web every time: nothing to say');
  A.ok(!/web/.test(card({ triggers: [file], st: base(['computer', 'dish']) })), 'nor with a dish in the room');
  // FULL ACCESS IS THE OWNER'S (0.17 hold): somebody else's chat never brings it (sidecar run-origin.js hostPowerWithheldFor)
  const telegram = { telegram: { configured: true, connected: true, agentName: 'Ada' } };
  A.ok(card({ chans: telegram, mode: 'full' }).includes(CHAT('Press Room')), 'Full Access, and a chat starts it: a stranger’s message is named');
  A.ok(!/web/.test(card({ chans: telegram, mode: 'full', triggers: [{ ...file, kind: 'channel', config: { channel: 'telegram' } }] })), 'a message rule takes the chat’s place and keeps Full Access');
  A.ok(!/web/.test(card({ chans: telegram, mode: 'full', st: base(['computer', 'dish']) })), 'nor with a dish');
  A.ok(card({ triggers: [file], mode: 'full', profile: 'remote-ssh' }).includes(SAYS('Press Room')), 'Full Access on another computer has no web of its own here either');
  // A JOB THAT WAITED (0.17 hold): it goes on without the schedule's web and without Full Access (index.js resumeProfileFor)
  const gate = {}, after = { gate, col: 2 };
  A.ok(card({ ...after, clock: true }).includes(WAITED('Press Room')), 'a schedule starts it and its gate can wait for a person: the step after it says so');
  A.ok(card({ ...after, clock: 'paused' }).includes(WAITED('Press Room')), 'a paused schedule too');
  A.ok(card({ gate, col: 1, clock: true }).includes(WAITED('Press Room')), 'and a step the work can be sent back to');
  A.ok(!/web/.test(card({ gate, col: 0, clock: true })), 'a step before that never runs again: nothing to say');
  A.ok(!/web/.test(card({ gate: { backTo: null }, col: 1, clock: true })) && card({ gate: { backTo: null }, col: 2, clock: true }).includes(WAITED('Press Room')), 'a gate that sends nothing back: only the steps past it');
  A.ok(!/web/.test(card({ clock: true, col: 2 })), 'no gate, no waiting');
  A.ok(!/web/.test(card(after)), 'only Run starts it: Run keeps the web');
  A.ok(!/web/.test(card({ ...after, clock: true, gate: { when: 'urgent' } })), 'a gate that reads a tag never waits');
  A.ok(card({ ...after, clock: true, gate: { when: 'urgent' }, gateProp: { onSpent: 'hold' } }).includes(WAITED('Press Room')), 'unless it waits when its passes run out');
  A.ok(card({ ...after, triggers: [file], mode: 'full' }).includes(WAITED('Press Room')), 'Full Access and a file: its step says it too');
  A.ok(card({ ...after, triggers: [file], clock: true }).includes(SAYS('Press Room').replace(TAIL('Press Room'), ' Nor can it in a job that waited for your decision, unless you started that job with Run.' + TAIL('Press Room'))), 'both are said in one line');
  A.ok(!/waited/.test(card({ ...after, triggers: [file] })), 'a file’s job had no web before it waited: the one line covers it');
  A.ok(card({ triggers: [file], room: 'A <b> room' }).includes('A &lt;b> room'), 'a room’s name is only text');
  A.eq(card({ triggers: [file], bare: true }), '', 'no step, no words');
}
A.report('step-web.test');
