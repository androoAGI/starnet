'use strict';
// Exercise the textured path with actual pixels and the production transport engine.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { createCanvas } = require('@napi-rs/canvas');
const reduced = { matches: false }, sheets = [];
const env = {
  U: { hash: () => 17 },
  matchMedia: () => reduced,
  OffscreenCanvas: function (w, h) {
    const sheet = createCanvas(w, h), events = {};
    sheet.addEventListener = (event, fn) => { events[event] = fn; };
    sheets.push({ sheet, events });
    return sheet;
  }
};
const source = fs.readFileSync(require.resolve('../frontend/app/conveyor.js'), 'utf8');
const Conveyor = vm.runInNewContext(source + '; Conveyor', env);
const cv = createCanvas(240, 240), ctx = cv.getContext('2d');
ctx.scale(4, 4);
const frame = paint => {
  ctx.clearRect(0, 0, 60, 60);
  paint();
  return cv.toBuffer('image/png');
};
const tile = (x, y, dir) => ({ x, y, dir });
const belts = [tile(1, 1, 'E'), tile(2, 1, 'S'), tile(2, 2, 'S'), tile(2, 3, 'W'), tile(1, 3, 'N')];
const line = Conveyor.create();
const belt = (t, live) => frame(() => line.drawBelts(ctx, t, 12, belts, live));
assert.equal(sheets.length, 0);
const start = belt(0);
assert.notDeepEqual(start, belt(70), 'powered rollers turn');
assert.deepEqual(start, belt(180), 'one full rotation');
assert.deepEqual(belt(0, {}), belt(70, {}), 'unpowered rollers stay parked');
reduced.matches = true;
assert.deepEqual(start, belt(70), 'reduced motion parks the chain');
reduced.matches = false;
const crate = role => frame(() => Conveyor.drawCrate(ctx, 20, 20, role, 1));
assert.notDeepEqual(crate('ore'), crate('product'));
assert.notDeepEqual(crate('slag'), crate('ore'));
assert.equal(sheets.length, 1, 'one shared trim sheet');
assert.equal(sheets[0].sheet.width * sheets[0].sheet.height, 192 * 120);
sheets[0].events.contextrestored();
assert.deepEqual(start, belt(0));
assert.equal(sheets.length, 2, 'rebuild after a context reset');

// Count only the hot flecks. A guided projection never sparks or implies real work.
let flecks = 0;
const fill = ctx.fillRect.bind(ctx);
ctx.fillRect = (...args) => {
  if (ctx.globalCompositeOperation === 'lighter') flecks++;
  fill(...args);
};
function sparks(engine, t) {
  flecks = 0;
  frame(() => engine.drawBoxes(ctx, t, 12));
  assert.equal(ctx.globalCompositeOperation, 'source-over');
  assert.equal(ctx.globalAlpha, 1);
  return flecks;
}
line.enqueueAt(1, 1, { workitemId: 'test', box: 'ore' });
let previous, turn = false;
for (let t = 0; t <= 1100; t += 20) {
  line.tick(20, t, belts);
  const pos = line.peekBoxes(12)[0];
  assert.equal('wx' in line.peekBoxes()[0], false, 'ordinary telemetry stays in tile coordinates');
  if (previous) assert.ok(Math.hypot(pos.wx - previous.wx, pos.wy - previous.wy) <= .41,
    'the case crosses each seam and rounds the corner without jumping');
  previous = pos;
  if (t === 160) {
    assert.ok(sparks(line, t) > 0, 'case touches the feed rail');
    reduced.matches = true;
    assert.equal(sparks(line, t), 0);
    reduced.matches = false;
    ctx.save(); ctx.resetTransform();
    assert.equal(sparks(line, t), 0, 'no distant flecks');
    ctx.restore();
  }
  if (t === 420) assert.equal(sparks(line, t), 0, 'arrival glint expires');
  if (pos.dir === 'S' && sparks(line, t)) turn = true;
}
assert.ok(turn, 'real transfer plate contact sparks');
assert.equal(sparks(line, 1800), 0, 'a stopped case cannot hold the spark open');
const ghost = Conveyor.create();
ghost.enqueueAt(1, 1, { ghost: true });
for (let t = 0; t <= 1100; t += 20) {
  ghost.tick(20, t, belts);
  assert.equal(sparks(ghost, t), 0);
}
assert.equal(sheets.length, 2, 'cargo and guided projections reuse the sheet');
console.log('conveyor-art: roller phases, motion preferences, contact timing, corners, projections and recovery passed');
