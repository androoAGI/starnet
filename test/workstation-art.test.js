'use strict';
const assert = require('node:assert/strict');
const Art = require('../frontend/app/workstationart');
const Arm = require('../frontend/app/workstationarm');
global.U = { shade: c => c, hash: () => 1 };
const Conveyor = require('../frontend/app/conveyor');

const p = Object.freeze({ id: 'b', deskId: 'd', agentId: 'luna', x: 9, y: 4, w: 2, h: 1, t: 'bay' });
const old = Object.freeze({ ...p, id: 'normal', deskId: undefined, h: 2 });
const geo = { props: [p, old] };
const T = 12, row = p.y * T;
const label = Art.label(p, T);
assert.equal(label.y * T, row - Art.rise(geo, { propId: 'b' }));
const badge = label.namePlate;
assert.ok(badge.width <= 18 && badge.h <= 8.5 && badge.h >= 8, 'the name fits the low monitor recess');
assert.equal(badge.cx, (p.x+1)*T);
assert.ok(badge.top + badge.h < row, 'sign clears screen');
assert.deepEqual(Art.nameBox({ ...p, propId: 'b' }, T), badge, 'live lamp and build caption use the same rectangle');
{
  const sprites = require('../frontend/app/propsprites');
  const g = require('@napi-rs/canvas').createCanvas(360,260).getContext('2d');
  const rows = [], boxes = [];
  g.scale(2,2);
  g.fillText = s => rows.push(s);
  g.fillRect = (x,y,w,h) => {
    const m = g.getTransform();
    boxes.push([m.a*x+m.e,m.d*y+m.f,w*m.a,h*m.d].map(v=>Math.round(v*100)/100));
  };
  sprites.setCtx(g);
  Art.drawNames(g,sprites,[{...label,dockName:'LUNA'}, {...Art.label(old, T),dockName:'NOVA'}],2,1);
  assert.deepEqual(rows,['LUNA','NOVA']);
  assert.deepEqual(boxes[0],[badge.left,badge.top,badge.width,badge.h].map(n=>Math.round(n*200)/100));
  assert.deepEqual(boxes[1],boxes[0], 'upgraded bays use the same inset name as paired stations');
  rows.length=0;
  Art.drawNames(g,sprites,[{...label,dockName:'Researcher Two'}],2,1);
  assert.equal(rows.length,2,'retains long-name wrapping');
  assert.equal(g.getTransform().a,2,'camera restored after the inset text');
}
assert.deepEqual(Art.label(old, T).namePlate, badge);
assert.equal(Art.rise(geo, { propId: old.id }), Art.RISE);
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
  frame.mount({ ...old, x: 3 }); frame.mount(p, { state: 'idle' });
  const before = sim.peekBoxes();
  sim.drawBoxes(ctx, now, T, motion ? frame.lift : null, frame.parked);
  assert.deepEqual(translations.sort((a,b) => a[0]-b[0]), [[36, 48], [36, 48], [108, 48], [108, 48]], 'one housing and one arm per dock');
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
  const hit = sim.peekBoxes(T)[0];
  assert.deepEqual([hit.wx,hit.wy],[grip.x,grip.y],'click target follows the grip above the belt');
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
  const grabbed = rig.lift(bx, 106, 54);
  const mirrored = Art.transfer(Arm.rest, bx.prog, 26, 6, true);
  assert.deepEqual(grabbed, { x: 132 - mirrored.x, y: 48 + mirrored.y }, 'west hit point follows the painted package');
  rig.parked();
  const editor = Art.frame(ctx, T, plan, { tx: -15, ty: 2 });
  editor.mount({ ...p, x: p.x - 15, y: p.y + 2 });
  editor.parked();
}
// 0.16.0 saved machines are complete workstations on their own. Only the
// exact outgoing terminal can carry a result, even when two share an agent.
for (const size of [1, 2]) {
  for (const [dx, dy, dir] of [[-1,size-1,'W'], [size,0,'E'], [0,-1,'N'], [size-1,size,'S'], [size,0,'S']]) {
    const ctx = { save() {}, restore() {}, translate() {}, scale() {} };
    const bay = Object.freeze({ ...old, w: size, h: size, r: 1 });
    const tile = { x: bay.x + dx, y: bay.y + dy };
    const plan = { dockChains: { normal: { tile } } };
    const rig = Art.frame(ctx, T, plan);
    const desks = [];
    const live = { rig, occupied: false, stationStatus: { state: 'idle' } };
    Art.draw(ctx, { draw(f, work, opts) { desks.push(f); assert.equal(work, false); assert.equal(opts, live); } }, bay, false, live, T);
    assert.equal(desks.length, 1);
    assert.equal(desks[0].t, 'desk');
    assert.equal(desks[0].id, bay.id);
    assert.equal(desks[0].agentId, bay.agentId);
    const payload = { kind: 'chain', fromAgentId: bay.agentId, fromDockId: bay.id, dockId: 'other', box: 'data' };
    const bx = { payload, dir, ...tile, prog: .67 };
    const x = (tile.x + .5 + (dir === 'E' ? .17 : dir === 'W' ? -.17 : 0)) * T;
    const y = (tile.y + .5 + (dir === 'S' ? .17 : dir === 'N' ? -.17 : 0)) * T;
    assert.equal(rig.lift({ ...bx, payload: { ...payload, fromDockId: 'other' } }, x, y), undefined);
    assert.equal(rig.lift({ ...bx, x: bay.x, y: bay.y + size + 1 }, x, y), undefined);
    const grip = rig.lift(bx, x, y);
    assert.ok(grip && Math.abs(grip.x - x) < .001 && Math.abs(grip.y - y) < .001, 'releases at the actual belt coordinate ' + dir);
    assert.equal(rig.lift(bx, x, y), undefined, 'one package at a time');
    assert.equal(rig.parked(), false);
  }
}
// Check every stage, including the in-between poses at high frame rates.
// The feed slides out from behind the monitor before the jaw clamps.
for (const west of [true, false]) {
  const offset = west ? -.5 : .5;
  let last = -Infinity;
  for (let i = 0; i < 680; i++) {
    const t = i / 1000;
    const beltX = 24 + T * t - .6;
    const { x, y, pose } = Art.transfer(Arm.ready,t,beltX,6,west);
    assert.ok(x >= last, 'a gripped box never reverses over the feed at '+t);
    assert.ok(pose.x - pose.gap - 1.22 >= 23.5, 'inner finger clears the display at '+t);
    if (t >= .3) {
      assert.ok(Math.abs(pose.x - x - offset) < .001, 'wrist centred on lid');
      assert.ok(Math.abs(pose.y - y) < .001, 'fingers follow lift height');
    }
    if (t >= .67) assert.ok(Math.abs(x-beltX)<.001 && Math.abs(y-6)<.001, 'continuous release');
    last = x;
  }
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
    for (const { image } of Object.values(views)) {
      if (!images.has(image)) images.set(image, await Canvas.loadImage(path.join(root, image)));
    }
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
  await loadMechanisms(['robot_arm','weld_robot','desk']);
  // Run a compact and a standard old machine through the actual remaster.
  // The primary desk can be busy elsewhere. This screen only tracks its
  // own operator, while the arm follows this specific departing package.
  for (const size of [1, 2]) {
    const g = Canvas.createCanvas(384,384).getContext('2d');
    g.setTransform(6,0,0,6,120,150);
    const bay = Object.freeze({ ...old, x: 0, y: 0, w: size, h: size });
    const sprites = { draw(f, work, live) {
      assert.equal(f.w, 3, 'request the full desk projection');
      assert.ok(PropRemaster.draw(g, f.t, 's', 0, 0, f.w*T, f.h*T, { ...live, work, still: true }));
    } };
    const screen = occupied => {
      g.clearRect(-20,-25,64,64);
      Art.draw(g,sprites,bay,occupied,{ occupied },T);
      assert.equal(g.getTransform().a,6, 'preview restores the world transform');
      return Buffer.from(g.getImageData(120+size*18,150+size*15,size*36,size*22).data);
    };
    const off = screen(false);
    assert.notDeepEqual(screen(true), off);
    assert.deepEqual(screen(false), off);
    for (const dir of ['N','S']) {
      const tile = { x: size-1, y: dir === 'N' ? -1 : size };
      const rig = Art.frame(g,T,{ dockChains: { normal: { tile } } });
      g.clearRect(-20,-25,64,64);
      Art.draw(g,sprites,bay,false,{ rig },T);
      g.clearRect(-20,-25,64,64); // isolate the moving layer from the console
      const bx = { ...tile, dir, prog: .67, payload: { ...result, dockId: bay.id } };
      const x = (tile.x+.5)*T, y = (tile.y+(dir === 'N' ? .33 : .67))*T;
      assert.ok(rig.lift(bx,x,y));
      for (const side of [-1,1]) {
        const finger = g.getImageData(120+(x+.5+side*6.45)*6-2,150+y*6-5,4,4).data;
        assert.ok(finger.some((value,i) => i%4 === 3 && value > 180), dir + ' jaw reaches the real belt');
      }
    }
  }
  // At each legal edge both return rails must extend under the computer.
  // Check the actual paint with the station's remaster, including cache hits.
  for (let edge=0; edge<4; edge++) {
    const g=Canvas.createCanvas(108,108).getContext('2d');
    g.setTransform(6,0,0,6,54,54);
    Arm.tray(g,edge);
    const pixels=()=>Buffer.from(g.getImageData(0,0,108,108).data);
    const steel=pixels();
    assert.ok(new Set(new Uint32Array(steel.buffer,steel.byteOffset,steel.length/4)).size>150);
    const a=edge*Math.PI/2;
    for (const y of [-4,4]) for (const x of [5.75,6,6.5,7]) {
      const u=x*Math.cos(a)-y*Math.sin(a);
      const v=x*Math.sin(a)+y*Math.cos(a)-(edge%2?0:1.65);
      assert.ok(g.getImageData(54+6*u,54+6*v,1,1).data[3]>225,'flush joint on edge '+edge);
    }
    g.save(); Arm.trayLamp(g,edge,true,true); g.restore();
    const intake=pixels();
    assert.notDeepEqual(intake,steel);
    g.clearRect(-9,-9,18,18); Arm.tray(g,edge);
    assert.deepEqual(pixels(),steel);
    g.save(); Arm.trayLamp(g,edge,false,true); g.restore();
    assert.notDeepEqual(pixels(),intake);
  }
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
  // At both exits the arm socket must be part of the console rail. At no
  // point can a freestanding pedestal sit in the roller bed.
  const alpha = (x,y) => ctx.getImageData(Math.floor((x+6)*6),Math.floor((y+24)*6),1,1).data[3];
  for (const x of [3,12,21]) {
    for (let y=-2; y<=1; y+=.5) assert.ok(alpha(x,y)>240, 'continuous steel under the nameplate at '+x+','+y);
  }
  for (const x of [29,30,31]) {
    for (let y=4; y<=8; y++) assert.equal(alpha(x,y),0,'first roller stays clear of the parked arm');
  }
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
