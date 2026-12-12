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
  sim.drawBoxes(ctx, now, T, motion ? frame.lift : null, frame.parked);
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

// Exercise the actual projection art at the camera's six-times zoom. The
// lightweight physics checks above deliberately have no canvas or images.
const Canvas = require('@napi-rs/canvas');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

async function loadMechanisms(names) {
  const base = path.dirname(require.resolve('../frontend/app/propremaster'));
  const root = path.join(base, '../assets/industrial/projection-correction');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json')));
  const props = Object.fromEntries(names.map(name => [name, manifest.props[name]]));
  const images = new Map();
  for (const { views } of Object.values(props)) {
    const file = views.s.image;
    images.set(file, await Canvas.loadImage(path.join(root, file)));
  }
  class Image {
    constructor() {
      const buffer = Canvas.createCanvas(1, 1);
      Object.defineProperty(buffer, 'src', { set(url) {
        const im = images.get(path.basename(url));
        buffer.width = im.width; buffer.height = im.height;
        buffer.getContext('2d').drawImage(im, 0, 0);
        queueMicrotask(() => buffer.onload());
      } });
      return buffer;
    }
  }
  global.document = { createElement: () => Canvas.createCanvas(1,1), documentElement: { dataset: {} } };
  const scope = {
    document, Image, URLSearchParams, location: { search: '' }, module: { exports: {} },
    IndustrialTextures: { isRemaster: () => true },
    fetch: async url => ({ ok: true, json: async () => url.endsWith('manifest.json') ?
      { version: 1, props } : JSON.parse(fs.readFileSync(path.join(root, 'runtime-geometry.json'))) })
  };
  vm.runInNewContext(fs.readFileSync(path.join(base, 'propremaster.js'), 'utf8'), scope);
  global.PropRemaster = scope.module.exports;
  await PropRemaster.ready;
  assert.deepEqual(Array.from(PropRemaster.status().failures), []);
}

(async () => {
  await loadMechanisms(['robot_arm','weld_robot']);
  const cv = Canvas.createCanvas(336, 288), ctx = cv.getContext('2d');
  const engine = Conveyor.create();
  ctx.setTransform(6, 0, 0, 6, -102 * 6, -24 * 6);
  function render(time, state = 'idle', reduced = false) {
    ctx.clearRect(102,24,56,48);
    const rig = Art.frame(ctx,T,null,null,engine,reduced ? null : time);
    rig.mount(p, { state });
    let moving;
    engine.drawBoxes(ctx,time,T,reduced ? null : rig.lift, () => { moving = rig.parked(); });
    const pixels = ctx.getImageData(144,0,190,150).data;
    return { moving, pixels: Buffer.from(pixels) };
  }
  const down = render(0);
  const colors = new Set(new Uint32Array(down.pixels.buffer, down.pixels.byteOffset, down.pixels.length/4));
  assert.ok(colors.size > 200, 'textured bearings and castings appear at camera resolution');
  assert.deepEqual(render(500), down, 'personal work leaves the arm parked');
  assert.equal(render(600, 'working').moving, true);
  const unfolding = render(905, 'working');
  const primed = render(1300, 'working');
  assert.notDeepEqual(unfolding.pixels, down.pixels);
  assert.notDeepEqual(unfolding.pixels, primed.pixels);
  assert.equal(primed.moving, false);
  assert.deepEqual(render(1301, 'working', true), down, 'reduced motion parks the linkage');
  engine.enqueueAt(11,4,result);
  engine.tick(16,1400,belt);
  render(1400);
  assert.equal(carried(engine), undefined, 'the transparent birth frame does not lift an invisible package');
  // A released packet crosses the base's projected edge. The first lid
  // row is seven texels wide even while the arm is returning behind it.
  const lidWidth = () => {
    const band = ctx.getImageData(0, 125, 336, 83).data;
    let longest = 0;
    for (let y = 0; y < 83; y++) {
      let run = 0;
      for (let x = 0; x < 336; x++) {
        const i = (336 * y + x) * 4;
        const cyan = band[i] === 80 && band[i+1] === 180 && band[i+2] === 200;
        run = cyan ? run+1 : 0;
        longest = Math.max(longest, run);
      }
    }
    return longest;
  };
  const frames = [];
  for (let i=1; i<=9; i++) {
    const now = 1400 + i*64;
    engine.tick(64, now, belt);
    frames.push(render(now));
    if (i === 7) assert.ok(lidWidth() >= 41, 'the entire released lid passes in front of the arm base');
  }
  assert.ok(frames[6].moving, 'the return stroke keeps the renderer awake after release');
  assert.notDeepEqual(frames[1].pixels, frames[3].pixels, 'wrist moves across low frame rate draws');
  assert.notDeepEqual(frames[6].pixels, frames[8].pixels, 'open jaws rise before settling');
  assert.equal(carried(engine), undefined);
  engine.reset();
  assert.deepEqual(render(2600), down, 'a full cycle returns to the exact parked image');
  console.log('workstation arm: real remaster assets, priming, grip, release and return passed');
})().catch(err => { console.error(err); process.exitCode = 1; });
