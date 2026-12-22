/* test/belt-drag.test.js — A DRAGGED BELT CONNECTS, A DRAGGED PIECE MOVES (Andrew, 2026-12-21: "If i drag a belt from inbox, to the
   step, if the machines arent perfectly placed parallel to eachother they will seem to not connect properly giving the 'not fed'
   error, when its supposed to configure it itself when you drag it" … "it will always assume you are trying to connect belts, even
   if the user wants to simply move the prop").

   The BELT tool's drag laid one straight run along its longer axis: 170 of 240 out-of-line positions ended in a belt that fed nothing.
   And in SELECT an unselected machine dragged onto open floor laid a belt instead of moving. Driven for real: build.js's own onDown /
   onMove / onUp, planner and commits run in a VM against a live WorldModel, and the verdict is the compiler's.
     A. BELT: from a machine or beside it, to a machine or beside it, at every offset — ONE link, the step is FED, one undo, and the
        belt laid is the belt the ghost drew;
     B. BELT from bare floor turns corners, is carried on from its loose end into a machine, and refuses what can never work;
     C. BELT clicked: nothing is laid by a stray click, two clicks still connect, a belt's middle dragged branches;
     D. SELECT: a piece dragged moves with its belts, selected or not, across another line's belt too; dropped ON a machine it belts;
     E. a step fed by a step with no agent yet is not NOT FED — the missing agent is the one finding. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const vm = require('vm');
const WM = require('../frontend/app/worldmodel.js');
const P = require('../frontend/app/pipeline.js');
const BeltDrag = require('../frontend/app/beltdrag.js');

const src = fs.readFileSync(require.resolve('../frontend/app/build.js'), 'utf8').replace(/\r\n/g, '\n');
const between = (start, end) => {
  const i = src.indexOf(start), j = src.indexOf(end, i);
  if (i < 0 || j < 0) throw new Error('build.js seam moved: ' + start + ' … ' + end);
  return src.slice(i, j);
};
const line1 = re => { const m = src.match(re); if (!m) throw new Error('build.js line moved: ' + re); return m[0] + '\n'; };
const CODE = line1(/const isDisplay = [^\n]+/) + line1(/const CONNECT_TYPES = [^\n]+/) + line1(/const JUNCTION_TAG_TYPES = [^\n]+/)
  + between('  function onDown(ev) {', '  function onCancel()')                        // onDown · CLICK_SLOP · onMove · onUp · upCommit
  + between('  function clickBelt(d, ev) {', '  function commitPaint(d, ev) {')        // clickBelt · moveDelta · commitPropMove
  + between('  const HAND_PLAN_MODES', '  // R mid-drag: the corner turns')
  + between('  const pathRects = path =>', '  /* PICK WHAT GOES HERE')
  + between('  function beltsLeftBehind(', '  function ghostInfo()')
  + between('  let sendPvKey = null', '  // a line as the floor names it')
  + between('  function commitSendTo(', '  // the arc from an OUTBOX')
  + between('  function pressMovesSelection() {', '  function updateUndoRedo()')
  + between('  function releaseDrag() {', '  let dupe = null;');

const SIZE = { intake: 2, bay: 2, outbox: 2 };
function rig() {
  const s = WM.create(); s.projectGeometry();
  s.addRoom({ kind: 'hab', rect: { x1: 30, y1: 0, x2: 74, y2: 32 } });
  const said = [], looked = [], cards = [];
  const ctx = {
    console, Math, Object, Array, String, Number, JSON, Map, Set, BeltDrag, DisplayProp: require('../frontend/app/displayprop.js'),
    performance: { now: () => 0 }, setTimeout: () => 0, clearTimeout() {},
    station: s, geoVer: 1, flipPref: false, drag: null, dragPid: null, lastClient: { x: 0, y: 0 }, dupe: null, connectFrom: null, connectTo: null,
    tool: 'belt', hand: null, touchArm: null, dropPick: null, selectedPropId: null, groupIds: [], selectedRoomId: null, selBelts: null,
    hoverHandle: -1, hoverPropId: null, hoverRoomId: null, hoverTile: null, panX: 0, panY: 0, pinchLock: false, touchPts: new Map(), clickMachine: null, inspectTimer: null,
    cv: { style: { cursor: '' }, setPointerCapture() {}, releasePointerCapture() {} },
    NO_ROUTE: {}, machineName: id => id, propLabel: t => String(t).toUpperCase(), propSpec: t => ({ label: t, blocks: true }), lineOfProp: () => null, isWorkflowType: t => ['intake', 'bay', 'outbox', 'splitter', 'merger', 'filter', 'joiner', 'loop'].includes(t), sendName: id => 'LINE ' + id,
    linkedFloor: () => !!s.isLinked(), toWorldTile: ev => ({ tx: ev.tx, ty: ev.ty }), toCanvas: () => ({ x: 0, y: 0 }), propAtEvent: ev => s.propAt(ev.tx, ev.ty),
    panTrigger: () => false, snapTick() {}, setCursor() {}, rasterTo() {}, roomHandleAt: () => null, cursorFor: () => 'default',
    showPropCard() {}, hidePropCard() {}, hideTip() {}, sfx() {}, paintHandKeys() {}, pushFlash() {}, landProps() {}, renderSelection() {}, setHint() {}, dropPickOff() { ctx.dropPick = null; },
    setSelection(ids) { ctx.selectedPropId = ids[0] || null; }, deselectTool() {}, setHand() {}, removeAt: () => false,
    flashTip: (ev, msg, ok) => said.push((ok ? 'OK ' : 'NO ') + msg),
    feedback: (res, ev, okMsg) => said.push(res && res.ok ? 'OK ' + okMsg : 'NO ' + ((res && (res.msg || res.error)) || 'refused')),
    openDropPick: () => said.push('PICK'), onInspect: p => looked.push(p.id), toggleInSelection() {}, openBeltCard: (x, y) => cards.push(x + ',' + y), commitGroupMove() {},
    clickEmptyFloor() {}, commitBox() {}, commitRoomResize() {}, commitDraw() {}, commitMove() {}, commitPropStamp() {}, commitReclaim() {}
  };
  vm.createContext(ctx);
  vm.runInContext(CODE, ctx);
  s.onChange(() => { ctx.geoVer++; });
  const add = (t, x, y) => { const n = SIZE[t] || 1; const r = s.addProp({ t, x, y, w: n, h: n, block: n > 1 || t === 'chair' }); if (!r.ok) throw new Error(t + ' ' + r.msg); return r.id; };
  // a real gesture: press on tiles[0], pass through the rest, let go on the last; hands back the plan the ghost was drawing there
  const go = (tiles, o) => {
    const ev = ([tx, ty]) => ({ tx, ty, clientX: tx * 40, clientY: ty * 40, button: 0, pointerId: 1, pointerType: 'mouse', shiftKey: !!(o && o.shift) });
    ctx.onDown(ev(tiles[0]));
    for (const t of tiles.slice(1)) ctx.onMove(ev(t));
    const d = ctx.drag, mode = d && d.mode, plan = d && ctx.HAND_PLAN_MODES_[mode] ? ctx.handPlan(d) : null;
    ctx.onUp(ev(tiles[tiles.length - 1]));
    return { mode, plan };
  };
  vm.runInContext('this.HAND_PLAN_MODES_ = HAND_PLAN_MODES;', ctx);
  return { s, ctx, said, looked, cards, add, go };
}
const plan = s => P.compileRoutingPlan(s.projectGeometry());
const codes = s => plan(s).errors.map(e => e.code + '@' + (e.propId || ''));
const pairs = s => (s.links() || []).map(l => l.from.prop + '>' + l.to.prop).sort();
const tiles = p => (p || []).map(t => t.x + ',' + t.y + (t.d || '')).join(' ');
const at = (s, id) => { const p = s.propById(id); return p.x + ',' + p.y; };

/* ---------- A. BELT: machine to machine, wherever the two stand ---------- */
{
  const bad = { on: [], beside: [], ghost: [], undo: [] }; let n = 0;
  for (let dx = -8; dx <= 8; dx += 2) for (let dy = -7; dy <= 7; dy += 2) {
    if (Math.abs(dx) < 3 && Math.abs(dy) < 3) continue;
    for (const how of ['on', 'beside']) {
      if (how === 'beside' && dx === 0 && Math.abs(dy) === 3) continue;   // one tile between them: beside both is the same tile, a click
      const R = rig(), I = R.add('intake', 50, 15), B = R.add('bay', 50 + dx, 15 + dy), horiz = Math.abs(dx) >= Math.abs(dy); n++;
      R.s.assignPropAgent(B, 'a');
      const from = how === 'on' ? [50, 15] : horiz ? [dx > 0 ? 52 : 49, 15] : [50, dy > 0 ? 17 : 14];
      const to = how === 'on' ? [51 + dx, 16 + dy] : horiz ? [dx > 0 ? 49 + dx : 52 + dx, 15 + dy] : [50 + dx, dy > 0 ? 14 + dy : 17 + dy];
      const g = R.go([from, [Math.round((from[0] + to[0]) / 2), from[1]], to]), where = dx + ',' + dy;
      if (!plan(R.s).reach.a || codes(R.s).length || pairs(R.s).join() !== I + '>' + B) bad[how].push(where + ' ' + codes(R.s) + ' ' + R.said);
      const l = (R.s.links() || [])[0];
      if (!l || !g.plan || tiles(l.path) !== tiles(g.plan.path)) bad.ghost.push(where + ' ' + how);
      if (how === 'beside' && l && (l.path[0].x !== from[0] || l.path[0].y !== from[1])) bad.ghost.push(where + ' left from another tile');
      R.s.undo(); if (R.s.belts().length || pairs(R.s).length) bad.undo.push(where + ' ' + how);
    }
  }
  A.ok(n > 120, 'every side and slant is tried (' + n + ' drags)');
  A.eq(bad.on, [], 'dragged from ON the INBOX to ON the step: one link, the step is fed, nothing to nag');
  A.eq(bad.beside, [], 'dragged from the floor BESIDE the INBOX to the floor BESIDE the step: the same');
  A.eq(bad.ghost, [], 'the belt laid is the belt the ghost drew, leaving from the tile that was pressed');
  A.eq(bad.undo, [], 'one undo takes the whole belt back');
}
{ // a whole line by three drags, nothing in line with anything
  const R = rig(), I = R.add('intake', 34, 4), B1 = R.add('bay', 43, 11), B2 = R.add('bay', 54, 5), O = R.add('outbox', 65, 17);
  R.s.assignPropAgent(B1, 'a'); R.s.assignPropAgent(B2, 'b');
  R.go([[35, 5], [38, 5], [43, 12]]); R.go([[45, 11], [50, 11], [53, 6]]); R.go([[55, 6], [60, 6], [65, 18]]);
  A.eq(pairs(R.s), [I + '>' + B1, B1 + '>' + B2, B2 + '>' + O].sort(), 'INBOX → step → step → OUTBOX by three slanted drags');
  A.eq(codes(R.s), [], '…and the floor has nothing to say');
  // a step that already hands work on is RE-ROUTED, never given a second exit
  const B3 = R.add('bay', 52, 22); R.s.assignPropAgent(B3, 'c');
  const g = R.go([[43, 12], [47, 18], [52, 21]]);
  A.eq(g.plan.kind, 'reroute', 'BELT from a step that already hands on re-routes it');
  A.ok(pairs(R.s).includes(B1 + '>' + B3) && !pairs(R.s).includes(B1 + '>' + B2), '…to the new step, and no longer to the old one');
}

/* ---------- B. BELT from bare floor ---------- */
{
  const R = rig(), I = R.add('intake', 34, 4), B = R.add('bay', 50, 14); R.s.assignPropAgent(B, 'a');
  const g1 = R.go([[36, 4], [40, 5], [42, 9]]);
  A.eq(g1.plan.kind, 'run', 'let go on bare floor: a loose belt to that tile, no picker in the way');
  const turns = new Set(R.s.belts().map(b => b.dir)); const end = R.s.belts().some(b => b.x === 42 && b.y === 9);
  A.ok(turns.size === 2 && end, 'it turns its corner and ends where the pointer let go: ' + JSON.stringify([...turns]));
  A.eq(pairs(R.s), [], '…joined to nothing yet');
  const g2 = R.go([[42, 9], [46, 12], [49, 15]]);
  A.ok(g2.mode === 'beltrun' && g2.plan.ok && g2.plan.to.id === B, 'picked up at its loose end and let go beside the step: into the step');
  A.eq(pairs(R.s), [I + '>' + B], '…and the two pieces are one belt between the two machines');
  A.eq(codes(R.s), [], '…the step is fed');
}
{
  const R = rig(), I = R.add('intake', 34, 4), B = R.add('bay', 44, 4), C = R.add('chair', 40, 20), B2 = R.add('bay', 60, 20); R.s.assignPropAgent(B, 'a'); R.s.assignPropAgent(B2, 'b');
  R.go([[35, 4], [40, 4], [44, 4]]);
  const before = JSON.stringify(R.s.serialize()), refuse = (t, re, why) => { const g = R.go(t); A.ok(g.plan && g.plan.ok === false && re.test(g.plan.why), why + ': ' + (g.plan && g.plan.why)); A.eq(JSON.stringify(R.s.serialize()), before, '…and nothing changes'); };
  refuse([[50, 20], [45, 20], [40, 20]], /BELTS RUN BETWEEN CONVEYOR MACHINES/, 'a belt drawn onto a chair is refused');
  refuse([[36, 12], [35, 8], [34, 6]], /AN INBOX STARTS A LINE/, 'a belt drawn into an INBOX is refused');
  const mid = R.s.links()[0].path[3];
  refuse([[40, 12], [mid.x, 9], [mid.x, mid.y]], /DRAG FROM A MACHINE TO JOIN THIS BELT/, 'a loose belt never cuts into a working one');
  A.eq(R.s.propById(C).t, 'chair', 'rig: the chair stands');
}

/* ---------- C. BELT clicked, and a belt's own middle ---------- */
{
  const R = rig(), I = R.add('intake', 34, 4), B = R.add('bay', 50, 12), B2 = R.add('bay', 50, 24), C = R.add('chair', 40, 20); R.s.assignPropAgent(B, 'a'); R.s.assignPropAgent(B2, 'b');
  R.go([[60, 8]]);
  A.eq(R.s.belts().length, 0, 'a click on bare floor lays no stray belt');
  A.ok(/^OK DRAG FROM ONE MACHINE TO THE NEXT/.test(R.said[R.said.length - 1]), '…it says what to do instead');
  R.go([[40, 20]]); A.eq(R.looked, [C], 'a click on furniture inspects it');
  R.go([[34, 4]]); A.eq(R.ctx.connectFrom, I, 'a click on a machine arms it');
  R.go([[50, 12]]); A.eq(pairs(R.s), [I + '>' + B], '…and a click on the next one connects them, as before');
  const mid = R.s.links()[0].path[Math.floor(R.s.links()[0].path.length / 2)];
  R.go([[mid.x, mid.y]]); A.eq(R.cards, [mid.x + ',' + mid.y], 'a click on a belt opens its card (it used to turn that tile east and cut the line)');
  A.eq(pairs(R.s), [I + '>' + B], '…and leaves the belt as it was');
  const g = R.go([[mid.x, mid.y], [mid.x, 18], [49, 24]]);
  A.eq([g.mode, g.plan && g.plan.kind], ['handbranch', 'branch'], 'a belt dragged from its middle to BESIDE a step branches into it');
  A.ok(R.s.props().some(p => p.t === 'splitter') && pairs(R.s).some(k => k.endsWith('>' + B2)), '…a SPLITTER lands there and feeds the second step');
}

/* ---------- D. SELECT: a piece dragged moves ---------- */
{
  const R = rig(), { s, ctx } = R; ctx.tool = 'select';
  const I = R.add('intake', 34, 4), B1 = R.add('bay', 44, 4), O = R.add('outbox', 56, 4), I2 = R.add('intake', 34, 20), B2 = R.add('bay', 44, 24); s.assignPropAgent(B1, 'a'); s.assignPropAgent(B2, 'b');
  A.ok(s.connectBelt(I, B1).ok && s.connectBelt(B1, O).ok, 'rig: a line');
  const line = pairs(s);
  let g = R.go([[44, 4], [46, 8], [48, 11]]);
  A.eq([g.mode, at(s, B1)], ['propmove', '48,11'], 'an UNSELECTED step dragged onto open floor moves there');
  A.eq([pairs(s), codes(s).filter(c => !c.endsWith(I2) && !c.endsWith(B2))], [line, []], '…its belts follow and the line still runs');
  g = R.go([[34, 20], [40, 22], [41, 24]]);
  A.eq([g.mode, at(s, I2)], ['propmove', '41,24'], 'a machine set down right beside another one moves (no belt is laid for it)');
  A.eq(pairs(s), line, '…');
  // across another line's belt: never a MERGER nobody asked for
  const t = s.links()[0].path[2], [x, y] = [t.x, t.y];
  g = R.go([[41, 24], [x, y + 6], [x, y]]);
  A.eq(g.mode, 'propmove', 'held over another line\'s belt it is still a move');
  A.ok(!s.props().some(p => p.t === 'merger') && pairs(s).join() === line.join(), '…and never merges into it');
  g = R.go([[41, 24], [46, 20], [44, 24]].map((q, i) => i ? q : [s.propById(I2).x, s.propById(I2).y]));
  A.eq([g.mode, g.plan && g.plan.kind], ['handbelt', 'connect'], 'let go right ON another machine — where no move could land — it belts the two');
  A.ok(pairs(s).includes(I2 + '>' + B2), '…INBOX → step');
  const was = at(s, B2); g = R.go([[44, 24], [40, 24], [s.propById(I2).x, s.propById(I2).y]], { shift: true });
  A.eq([g.mode, at(s, B2)], ['propmove', was], 'with Shift held it stays a move there too (refused: the spot is taken)');
}

/* ---------- E. the floor names the missing agent, not a belt that is right ---------- */
{
  const R = rig(), { s } = R, B1 = R.add('bay', 38, 10), B2 = R.add('bay', 48, 6), O = R.add('outbox', 60, 12);
  s.connectBelt(B1, B2); s.connectBelt(B2, O); s.assignPropAgent(B2, 'x');
  A.eq(codes(s), ['UNBOUND_BAY@' + B1], 'step (no agent) → step (crewed): the one finding is the missing agent, never NOT FED under a good belt');
  const hash = plan(s).hash;
  s.assignPropAgent(B1, 'y');
  A.eq(codes(s), ['BAY_NOT_FED@' + B1], 'crewed, the first step is judged on its own belts: it has no INBOX');
  A.ok(plan(s).hash !== hash, 'rig: crewing changes the plan');
  const Q = rig(), a = Q.add('bay', 38, 10), b = Q.add('bay', 41, 10); Q.s.connectBelt(a, b); Q.s.assignPropAgent(a, 'y');
  A.ok(codes(Q.s).includes('BAY_NOT_FED@' + a), 'a step that hands ON to an uncrewed one a tile away is still called NOT FED — a shared tile proves nothing');
  const world = fs.readFileSync(require.resolve('../frontend/app/world.js'), 'utf8');
  A.ok(/BAY_NOT_FED: 'NOT FED — BELT INTO IT'/.test(world) && !/BELT THROUGH THE JUNCTION/.test(world), 'the live floor says what BUILD MODE says (it sent people to a junction that was not there)');
}

/* ---------- the way in: BELT is one button and one letter, and the page loads the module before build.js ---------- */
{
  A.ok(/id: 'belt', key: '7', letter: 'B',/.test(src) && /const kbd = t\.letter \|\| \(shadowed \? '' : t\.key\);/.test(src) && /ev\.key === 'b' \|\| ev\.key === 'B'/.test(src) && /const toggleBelt = \(\) => selectTool\(tool === 'belt' \? 'select' : 'belt', /.test(src), 'BELT wears its letter, and B turns it on and off');
  A.ok(!/key\('belt'/.test(src), 'one BELT button: the hand bar never grows a second one');
  const html = fs.readFileSync(require.resolve('../frontend/index.html'), 'utf8');
  A.ok(html.indexOf('app/beltdrag.js') > 0 && html.indexOf('app/beltdrag.js') < html.indexOf('app/build.js'), 'index.html loads beltdrag.js before build.js');
}
A.report('belt-drag.test');
