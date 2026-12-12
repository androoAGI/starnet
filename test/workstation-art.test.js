'use strict';
const assert = require('node:assert/strict');
const Art = require('../frontend/app/workstationart');
global.U = { shade: c => c, hash: () => 1 };
const Conveyor = require('../frontend/app/conveyor');

const p = Object.freeze({ id: 'b', deskId: 'd', agentId: 'luna', x: 9, y: 4, w: 2, h: 1, t: 'bay' });
const old = { ...p, id: 'normal', deskId: undefined };
const geo = { props: [p, old] };
const T = 12, row = p.y * T;
const label = Art.label(p, T);
assert.equal(label.y * T, row - Art.rise(geo, { propId: 'b' }));
assert.ok(label.y * T + 6.5 < row, 'sign clears screen');
assert.equal(Art.label(old, T), old);
assert.equal(Art.rise(geo, { propId: old.id }), 0);
const chair = (p.x + 1) * T;
assert.ok(Art.above(geo, 'luna', T, chair, row + 9) < label.y * T - 7);
assert.equal(Art.above(geo, 'nova', T, chair, row + 9), row + 9);
assert.equal(Art.above(geo, 'luna', T, chair + 20, row + 9), row + 9);

const belt = [11, 12, 13].map(x => ({ x, y: 4, dir: 'E' }));
const result = { outbound: true, dockId: 'b', agentId: 'luna', box: 'data' };
function paint(sim, now, motion = true) {
  const pixels = [], translations = [];
  const ctx = {
    save() {}, restore() {}, scale() {},
    translate(x, y) { translations.push([x, y]); },
    fillRect(x, y, w, h) { pixels.push([this.fillStyle, x, y, w, h]); }
  };
  const frame = Art.frame(ctx, T);
  frame.mount(old); frame.mount(p, { state: 'idle' });
  const before = sim.peekBoxes();
  sim.drawBoxes(ctx, now, T, motion ? frame.lift : null);
  frame.parked();
  assert.deepEqual(translations, [[108, 48], [108, 48]], 'one housing and one arm');
  assert.deepEqual(sim.peekBoxes(), before, 'paint cannot move, create or consume cargo');
  return pixels;
}
function start(payload, x = 11) {
  const sim = Conveyor.create();
  sim.enqueueAt(x, 4, payload);
  sim.tick(16, 100, belt);
  sim.tick(64, 164, belt);
  paint(sim, 164);
  return sim;
}
const carried = sim => sim.carriedAt(sim.peekBoxes()[0].id);
const empty = Conveyor.create();
assert.deepEqual(paint(empty, 10), paint(empty, 9999), 'parked between jobs');
for (const changes of [{ ghost: true }, { dockId: 'other' }, { outbound: false }, { agentId: 'nova' },
  { box: 'slag' }, { box: 'ore' }, { kind: 'chain', fromDockId: 'other', fromAgentId: 'luna' }]) {
  assert.equal(carried(start({ ...result, ...changes })), undefined, JSON.stringify(changes));
}
assert.equal(carried(start(result, 12)), undefined, 'never reach across a gap');
const stage = start({ kind: 'chain', fromDockId: 'b', fromAgentId: 'luna', dockId: 'other', agentId: 'nova', box: 'product' });
assert.ok(carried(stage), 'the producer operates the hoist on a handoff');
paint(stage, 164, false);
assert.equal(carried(stage), undefined, 'reduced motion keeps ordinary belt art');
stage.tick(16, 180, []);
paint(stage, 180);
assert.equal(carried(stage), undefined, 'a removed belt releases the arm');

for (const box of ['data', 'product']) {
  const sim = start({ ...result, box });
  const grip = carried(sim);
  assert.ok(grip && grip.y < row + 6, 'claw holds cargo above belt');
  paint(sim, 2000);
  assert.deepEqual(carried(sim), grip, 'a stopped belt never advances the transfer');
  for (let n = 1; n <= 4; n++) sim.tick(64, 164 + n * 64, belt);
  paint(sim, 420);
  const drop = carried(sim);
  assert.ok(drop.x > grip.x && drop.y > grip.y, 'same package lowered onto first tile');
  for (let n = 1; n <= 4; n++) sim.tick(64, 420 + n * 64, belt);
  paint(sim, 676);
  assert.equal(carried(sim), undefined, 'retracts before the next package');
}
// A user can reroute the physical belt to the left. Arm and hit target
// must mirror around the same port without changing the desk.
{
  const ctx = { save() {}, restore() {}, translate() {}, scale(x) { assert.ok(x < 0); }, fillRect() {} };
  const plan = { dockChains: { b: { tile: { x: 8, y: 4 } } } };
  const rig = Art.frame(ctx, T, plan);
  rig.mount(p);
  const bx = { payload: result, dir: 'W', x: 8, y: 4, prog: .16 };
  assert.equal(rig.lift({ ...bx, dir: 'E' }, 106, 54), undefined);
  assert.deepEqual(rig.lift(bx, 106, 54), { x: 107, y: 49 });
  rig.parked();
  const editor = Art.frame(ctx, T, plan, { tx: -15, ty: 2 });
  editor.mount({ ...p, x: p.x - 15, y: p.y + 2 });
  editor.parked();
}
// Circulating back to the birth coordinates is not a second dispatch.
{
  const loop = [{ x: 11, y: 4, dir: 'E' }, { x: 12, y: 4, dir: 'S' },
    { x: 12, y: 5, dir: 'W' }, { x: 11, y: 5, dir: 'N' }];
  const sim = start(result);
  let returned = false;
  for (let t = 196; t < 3300; t += 32) {
    sim.tick(32, t, loop);
    const b = sim.peekBoxes()[0];
    if (t < 1000 || b.x !== 11 || b.y !== 4 || b.prog > .5) continue;
    paint(sim, t);
    assert.equal(carried(sim), undefined, 'returning package stays on belt');
    returned = true;
    break;
  }
  assert.ok(returned, 'the box did complete its circuit');
}
const delivered = [];
const queue = Conveyor.create({ onDeliver: bx => delivered.push(bx.payload.workitemId) });
for (const id of ['1', '2']) queue.enqueueAt(11, 4, { ...result, workitemId: id });
for (let t = 0; t < 3500; t += 32) {
  queue.tick(32, t, belt);
  paint(queue, t);
  assert.ok(queue.peekBoxes().filter(b => queue.carriedAt(b.id)).length <= 1);
}
assert.deepEqual(delivered, ['1', '2']);
console.log('workstation art: sign, ownership, single transfer, reduced motion, backpressure and delivery passed');
