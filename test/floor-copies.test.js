/* node test/floor-copies.test.js — what is planned on a copy of the floor is what gets built on the floor.

   New workflow, station.build, FURNISH and a preset all work on a copy first and then do the same on the floor itself; the builder compares
   the two before it keeps anything. When a window starts, its own new ids start somewhere of their own (startHistory: two windows on one
   station must never give the same number to two different pieces). Once only the floor knew that start and its copies did not: every one of
   these was refused after each start with "Plan it again". So every case here opens the floor the way app.js does, with several starts.
   Last part: RESTORE PREVIOUS (Build Library) never brings a deleted agent back. */
'use strict';
const A = require('./_assert.js');
const vm = require('vm');
const { readFrontendFile } = require('./helpers/frontend-source.js');
const { callRegion } = require('./helpers/source.js');
const M = require('../frontend/app/worldmodel.js'), P = require('../frontend/app/pipeline.js'), W = require('../frontend/app/workflowline.js');
const SB = require('../frontend/app/stationbuilder.js'), T = require('../frontend/app/stationtemplates.js'), Sprites = require('../frontend/app/propsprites.js');
const Share = require('../frontend/app/buildshare.js'), Strip = require('../frontend/app/stripmodel.js');
const RoomStyles = require('../frontend/app/roomstyles.js'), LineLayout = require('../frontend/app/linelayout.js'), LineEdit = require('../frontend/app/lineedit.js');
M.setPropRules(t => { const s = Sprites.spec(t); return s ? { mount: s.mount || null, stack: !!s.stack, surface: !!s.surface, flat: !!s.flat } : null; });
const copy = v => JSON.parse(JSON.stringify(v));
const crew = [{ id: 'agent', name: 'NOVA' }, { id: 'rex', name: 'REX' }];
const env = { WorldModel: M, Pipeline: P, WorkflowLine: W, PropSprites: Sprites, StationTemplates: T, RoomStyles, LineLayout, LineEdit, crew, heroId: 'agent', canRecruit: false };

// the start app.js itself hands over, a few times, and the edges
const own = /station\.startHistory\?\.\(([^;]*)\);/.exec(readFrontendFile('app/app.js'))[1];
const starts = [undefined, 1, 2, 137, 1e6, ...[0, 0, 0].map(() => eval(own))];
A.ok(starts.slice(-3).every(n => n >= 1), 'app.js starts each window at a number of its own');
const open = (doc, start) => { const st = M.deserialize(copy(doc)); st.startHistory(start); return st; };
const base = (() => { const st = M.create(M.starterDoc()); st.ensureWorkstation('agent'); st.ensureWorkstation('rex');
  A.ok(st.addRoom({ kind: 'factory', rects: [{ x1: 40, y1: 0, x2: 70, y2: 20 }] }).ok, 'fixture: a hall'); return st.serialize(); })();
const hall = base.order.at(-1);
const plantSpot = st => { for (const r of st.rooms()) for (let y = r.rects[0].y1 + 1; y < r.rects[0].y2; y++) for (let x = r.rects[0].x1 + 1; x < r.rects[0].x2; x++) if (st.canPlaceProp('plant', x, y, 1, 1).ok) return { x, y }; throw new Error('no free spot'); };
const line = y => [{ op: 'place', t: 'intake', x: 44, y, as: 'in' }, { op: 'place', t: 'bay', x: 50, y, as: 'w' }, { op: 'place', t: 'outbox', x: 58, y, as: 'out' }, { op: 'connect', from: 'in', to: 'w' }, { op: 'connect', from: 'w', to: 'out' }];

// ---- 1. planned on a copy, built on the floor ----
const jobs = {
  'station.build, a line': d => SB.plan(d, { line: 'front_desk', steps: [{ step: 1, agent: 'lead' }] }, env),
  'station.build, a room': d => SB.planEdit(d, { refit: [{ op: 'room', type: 'lab', x: 80, y: 0, w: 12, h: 8 }] }, env),
  'station.build, a plant': d => SB.planEdit(d, { refit: [Object.assign({ op: 'place', t: 'plant' }, plantSpot(M.create(copy(d))))] }, env),
  'station.build, machines and conveyors': d => SB.planEdit(d, { refit: line(4) }, env),
  'station.build, a whole preset': d => SB.planRoom(d, { preset: 'software', replace: true }, env),
  'FURNISH': d => SB.planEdit(d, { refurnish: { room: d.rooms[hall].name, style: 'lounge' } }, env),
};
for (const start of starts) for (const [name, plan] of Object.entries(jobs)) {
  const st = open(base, start), says = `${name}, numbers start at ${start === undefined ? 'the next one' : '+' + Math.floor(start)}`;
  let p = plan(st.serialize());
  if (!p.ok) { A.ok(false, says + ': no plan: ' + p.error); continue; }
  let a = SB.apply(st, p.plan, env);
  A.ok(a.ok, says + ': built' + (a.ok ? '' : ', but: ' + a.error));
  A.ok(st.undo().ok, says + ': UNDO takes it back');
  p = plan(st.serialize()); a = p.ok && SB.apply(st, p.plan, env);
  A.ok(a && a.ok, says + ': and it can be built again');
  const again = open(st.serialize(), start === undefined ? undefined : start + 3), q = jobs['station.build, a plant'](again.serialize());
  A.ok(q.ok && SB.apply(again, q.plan, env).ok, says + ': closed and opened, the next build works too');
}

// ---- 2. Work > New workflow, saved with the page's own code ----
{
  const demo = require('../dev/seed-living-repeat.js').fixture({ prewired: false });
  for (const start of starts) {
    const st = open(demo.save.doc.station, start), e = Object.assign({}, env, { builder: SB, crew: demo.save.doc.agents });
    const ctx = Object.assign({}, e, { module: { exports: {} }, App: { station: () => st }, StationUI: { h: { present: e.crew } }, console });
    vm.runInNewContext(readFrontendFile('app/windows/workflows.js'), ctx);
    const floor = ctx.module.exports._floor, read = (s, k) => floor().lines.find(l => l.key === k), had = floor().lines.length;
    const r = Strip.save({ room: demo.rooms.r3, name: 'Daily AI briefing', tasks: [{ aid: 'orion', text: 'Find the latest AI news.' }, { aid: 'luna', text: 'Write five bullets.' }] }, st, e, read);
    A.ok(r.ok && floor().lines.length === had + 1, `New workflow, start ${Math.floor(start) || 'the next one'}: placed` + (r.ok ? '' : ', but: ' + (r.msg || r.error)));
  }
}

// ---- 3. any edit, done on a copy and on the floor, gives the same floor ----
{
  const two = st => [['intake', 44], ['bay', 50]].map(([t, x]) => st.addProp({ t, x, y: 12, w: 2, h: 2, block: true }).id);
  const edits = {
    'a piece': st => st.addProp(Object.assign({ t: 'plant', w: 1, h: 1, block: true }, plantSpot(st))),
    'a room': st => st.addRoom({ kind: 'lab', rects: [{ x1: 80, y1: 0, x2: 90, y2: 8 }] }),
    'a conveyor': st => st.connectBelt(...two(st)),
    'a conveyor drawn tile by tile': st => { two(st); for (let x = 46; x < 50; x++) st.setBelt(x, 12, 'E'); return { ok: (st.serialize().links || []).length === 1 }; },
    'a preset': st => st.replaceLayout(T.build('software', M, Sprites, st.doc()._nid + 100)),
    'a preset without the places of the crew': st => { const d = T.build('software', M, Sprites, st.doc()._nid + 100); for (const p of d.props) delete p.agentId; return st.replaceLayout(d); },
    'a shared build': st => { const src = M.create(T.build('software', M, Sprites, 100)), r = Share.readBuild(Share.exportBuild(src.serialize(), M, { name: 'X' }).text, M, st.doc()._nid + 100); return r.ok ? st.replaceLayout(r.doc) : r; },
  };
  for (const start of starts) for (const [name, edit] of Object.entries(edits)) for (const [how, probeOf] of Object.entries({ create: s => M.create(s.serialize()), deserialize: s => M.deserialize(s.serialize()), 'create from doc()': s => M.create(copy(s.doc())) })) {
    const st = open(base, start), probe = probeOf(st), a = edit(probe), b = edit(st);
    A.ok(a.ok && b.ok, `${name}, start ${Math.floor(start) || 'the next one'}: done on both` + (a.ok && b.ok ? '' : ': ' + JSON.stringify([a, b]).slice(0, 200)));
    A.ok(SB.sigOf(probe.serialize()) === SB.sigOf(st.serialize()), `${name}, start ${Math.floor(start) || 'the next one'}, ${how}: the copy and the floor are the same`);
  }
  /* two windows: everything new has a number only that window gave. Not a preset or a shared build: those replace the whole floor, and the
     same one chosen in both windows must stay one floor (with numbers of its own each, the merged station would hold it twice). */
  const news = doc => [...doc.props.map(p => p.id), ...doc.order, ...(doc.links || []).map(l => l.id)].filter(id => !base.props.some(p => p.id === id) && !base.order.includes(id));
  for (const [name, edit] of Object.entries(edits)) if (!/preset|shared build/.test(name)) {
    const a = open(base, 5000); edit(a); const b = open(base, 900000); edit(b);
    const mine = news(a.serialize()), theirs = news(b.serialize());
    A.ok(mine.length && theirs.length && !mine.some(id => theirs.includes(id)), `${name} in two windows: no number twice ` + mine.filter(id => theirs.includes(id)).slice(0, 6).join(', '));
  }
}

// ---- 4. RESTORE PREVIOUS after an agent was deleted, with the Library's own key ----
{
  const code = callRegion(readFrontendFile('app/build.js'), 'backupButton.onclick = () => {', '\n    };').replace(/;\s*$/, '');
  const st = open(base, 137), store = {}, status = {}, key = 'k', button = {}, here = [...crew];
  const press = () => { new Function('backupButton', 'localStorage', 'backupKey', 'station', 'opts', 'fitCamera', 'closeP', 'status', code)(button, { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } }, key, st, { agents: () => here }, () => {}, () => {}, status); button.onclick(); };
  const owners = d => [...new Set(d.props.map(p => p.agentId).filter(Boolean))].sort();
  const seats = () => { const c = P.compileRoutingPlan(st.projectGeometry({})); return [...(c.bays || []), ...(c.dockBays || [])].map(b => b.agentId); };
  const ids = ['intake', 'bay', 'outbox'].map((t, i) => st.addProp({ t, x: 44 + i * 7, y: 4, w: 2, h: 2, block: true }).id);
  A.ok(st.connectBelt(ids[0], ids[1]).ok && st.connectBelt(ids[1], ids[2]).ok && st.assignPropAgent(ids[1], 'rex').ok && seats().includes('rex'), 'fixture: REX works a line');
  store[key] = JSON.stringify(st.serialize());
  A.ok(st.replaceLayout(T.build('software', M, Sprites, st.doc()._nid + 100)).ok && owners(st.doc()).includes('rex'), 'a preset is used, REX keeps a place');
  press();
  A.ok(!status.textContent && st.propById(ids[1]).agentId === 'rex' && owners(st.doc()).join() === 'agent,rex', 'RESTORE PREVIOUS with the whole crew: everyone is back in place');
  press();   // back to the preset; the kept layout names REX
  A.ok(st.releaseAgent('rex').ok, 'REX is deleted'); here.pop();
  press();
  A.eq([status.textContent, owners(st.doc()), seats().includes('rex')], [undefined, ['agent'], false], 'RESTORE PREVIOUS: the layout is back, REX is not');
  const bay = st.propById(ids[1]);
  A.ok(bay && !bay.agentId && !bay.homeBay && !bay.deskId, 'the workstation REX had stands free');
  A.ok(st.undo().ok && !owners(st.doc()).includes('rex'), 'and UNDO does not bring REX back');
}
A.report('floor-copies');
