/* Real Canvas regression: projected north walls are interior receivers, but are NOT floor.
   Applying the full floor ambient to their screen coordinates produced a horizontal black band
   over both wall art and prop tops. Exercise the actual WorldLight in an isolated blank Chromium
   page, through all three supported bake representations. No sidecar or saved-world writes. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HOME_ONLY, findChrome, connectCDP, evalJS } from '../scripts/lib/cdp.mjs';
import { stopChrome } from './helpers/chrome-stop.mjs';

const source = readFileSync(new URL('../frontend/app/worldlight.js', import.meta.url), 'utf8');
// Read the shipped profile without loading the texture pack.
const textures = readFileSync(new URL('../frontend/app/industrialtextures.js', import.meta.url), 'utf8');
const profileFor = new Function('location', 'Image', textures + ';return IndustrialTextures.lighting;');
const lighting = profileFor({ search: '' });
assert.equal(profileFor({ search: '?textures=classic' }).roomBounce, 0);
const freePort = () => new Promise((done, reject) => {
  const server = createServer(); server.once('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const port = server.address().port; server.close(error => error ? reject(error) : done(port));
  });
});

function probe(sourceText, lighting) {
  const WorldLight = new Function(sourceText + ';return WorldLight;')();
  const W = 80, H = 70, T = 10;
  const canvas = () => { const cv = document.createElement('canvas'); cv.width = W; cv.height = H; return cv; };
  // Physical deck is x=20..60, y=30..60. Its visible north wall rises to y=10.
  // The small stepped corner cut belongs to the exact bake mask, not allRects.
  const receiver = new Path2D();
  receiver.rect(20, 10, 40, 20);
  receiver.rect(23, 30, 37, 3); receiver.rect(20, 33, 40, 27);
  const mask = canvas(), maskCtx = mask.getContext('2d');
  maskCtx.fillStyle = '#fff'; maskCtx.fill(receiver);
  const zoneGrid = Array(W / T * H / T).fill(null);
  for (let y = 3; y < 6; y++) for (let x = 2; x < 6; x++) zoneGrid[y * 8 + x] = 'room';
  const geo = { W, H, TILE: T, COLS: 8, ROWS: 7, zoneGrid,
    allRects: [{ x1: 2, y1: 3, x2: 5, y2: 5, z: 'room' }], chamfers: [[2, 3, 'tl']] };
  const pixel = (cv, x, y) => Array.from(cv.getContext('2d').getImageData(x, y, 1, 1).data);
  const points = { wall: [30, 20], sentinelWall: [40, 20], deck: [30, 45], sentinelDeck: [40, 45],
    void: [10, 20], corner: [21, 31], chunkLeft: [39, 20], chunkRight: [40, 20] };
  const sample = cv => Object.fromEntries(Object.entries(points).map(([name, xy]) => [name, pixel(cv, ...xy)]));
  const scene = () => {
    const cv = canvas(), g = cv.getContext('2d');
    g.fillStyle = 'rgb(60,80,100)'; g.fillRect(0, 0, W, H);
    g.fillStyle = 'rgb(140,160,180)'; g.fill(receiver);
    // Bright real raster sentinel crosses the raised wall / physical deck seam.
    g.fillStyle = 'rgb(230,190,150)'; g.fillRect(37, 17, 6, 31);
    return cv;
  };
  const chunks = [0, 40].map(x => {
    const cv = document.createElement('canvas'); cv.width = 40; cv.height = H;
    cv.getContext('2d').drawImage(mask, -x, 0);
    return { x, y: 0, w: 40, h: H, baseCv: cv, interiorCv: cv };
  });
  const output = [];
  for (const mode of ['path', 'mask', 'chunks']) {
    const options = { width: W, height: H, tileSize: T };
    if (mode === 'chunks') options.surfaceChunks = chunks;
    else {
      options.surfaceMask = mask;
      if (mode === 'path') options.interiorPath = receiver;
      else options.interiorMask = mask;
    }
    const light = WorldLight.create({ quality: 'high', wallAmbient: .16, fixtureTint: 0, shafts: 0 });
    if (!light.setGeometry(geo, options)) throw new Error('Actual canvas lighting setup failed: ' + mode);
    const dark = canvas(), darkScene = scene(), lit = canvas(), litScene = scene();
    const darkFrame = { ambient: .82, fixtures: [], lights: [], reducedMotion: true };
    if (!light.render(dark.getContext('2d'), darkFrame)) throw new Error('Dark pass failed: ' + mode);
    light.render(darkScene.getContext('2d'), darkFrame);
    const litFrame = { ...darkFrame, fixtures: [{ x: 40, y: 45, r: 28, c: [255, 230, 200], a: .85 }] };
    light.render(lit.getContext('2d'), litFrame); light.render(litScene.getContext('2d'), litFrame);
    output.push({ mode, dark: sample(dark), darkScene: sample(darkScene), lit: sample(lit), litScene: sample(litScene),
      stats: light.stats() });
    light.dispose();

    // Two overlapping room footprints meet a corridor. A bright ceiling
    // should never double-light the overlap or spill into the hall or hull.
    const deck = { ...geo, isCorridor: id => id === 'hall', allRects: [
      { x1: 2, y1: 3, x2: 3, y2: 5, z: 'room' },
      { x1: 3, y1: 3, x2: 4, y2: 5, z: 'room' },
      { x1: 5, y1: 3, x2: 5, y2: 5, z: 'hall' }
    ] };
    const indoor = WorldLight.create({ ...lighting, wallAmbient: .16 });
    indoor.setGeometry(deck, options);
    const read = ambient => {
      const cv = canvas();
      indoor.render(cv.getContext('2d'), { ...darkFrame, ambient });
      return { ...sample(cv), hall: pixel(cv, 55, 45) };
    };
    const normal = read(.82), repeat = read(.82), stats = indoor.stats();
    output.at(-1).rooms = { normal, repeat, stats, medium: read(.56), bright: read(.30) };
    indoor.dispose();

    const beam = WorldLight.create({ ...lighting, night: true, shafts: .95, fixtureTint: 0 });
    beam.setGeometry(geo, options);
    function readBeam(strength, c = [255, 170, 78], tileY = 3) {
      const cv = canvas(), ctx = cv.getContext('2d');
      // Brushed midtone, black recess, then an opaque foreground prop. The
      // stationary fixture must light only the reflective part of the plate.
      ctx.fillStyle = '#606060'; ctx.fill(receiver);
      ctx.fillStyle = '#000'; ctx.fillRect(38, 22, 1, 32);
      const frame = { ...darkFrame, fixedRig: true, fixtures: [
        { x: 40, y: 45, r: 45, c, tileY, a: 1,
          beam: { x: 40, y: 16, dx: 0, dy: 1, width: 25, length: 60, strength } }
      ] };
      beam.drawSurface(ctx, frame);
      const channel = c[0] > c[2] ? 0 : 2;
      const axis = Array.from({ length: 29 }, (_, i) => pixel(cv, 40, 23 + i)[channel]);
      const shoulder = Array.from({ length: 15 }, (_, i) => pixel(cv, 40 + i, 21)[channel]);
      const recess = [pixel(cv, 38, 24), pixel(cv, 38, 43)];
      const lens = pixel(cv, 40, 16);
      ctx.fillStyle = '#536273'; ctx.fillRect(41, 16, 2, 32);
      beam.render(ctx, frame);
      const prop = [pixel(cv, 41, 17), pixel(cv, 41, 24), pixel(cv, 41, 43)];
      return { ...sample(cv), axis, shoulder, lens, recess, prop };
    }
    const on = readBeam(.12), steady = readBeam(.12);
    const builds = beam.stats().staticBuilds, moved = readBeam(.12, undefined, 4);
    output.at(-1).night = { on, steady, builds, moved, covered: readBeam(0), cool: readBeam(.12, [107, 214, 255]) };
    beam.dispose();
  }
  return output;
}

let chrome, cdp, profile, failed = false;
try {
  const executable = findChrome(), port = await freePort();
  profile = mkdtempSync(join(tmpdir(), 'starnet-wall-receiver-'));
  chrome = spawn(executable, ['--headless=new', ...HOME_ONLY, '--no-first-run', '--no-default-browser-check', '--mute-audio',
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore', windowsHide: true, detached: process.platform !== 'win32' });
  cdp = await connectCDP(port);
  const result = await evalJS(cdp, '(' + probe.toString() + ')(' + JSON.stringify(source) + ',' + JSON.stringify(lighting) + ')');
  const close = (actual, expected, label, tolerance = 2) => assert.ok(Math.abs(actual - expected) <= tolerance,
    `${label}: got ${actual}, expected ${expected} (+/-${tolerance})`);
  for (const row of result) {
    console.log(`${row.mode}: wall alpha=${row.dark.wall[3]}, deck alpha=${row.dark.deck[3]}, lit deck alpha=${row.lit.deck[3]}`);
    const { on, steady, builds, covered, cool } = row.night;
    const maxStep = samples => Math.max(...samples.slice(1).map((v, i) => Math.abs(v - samples[i])));
    for (const { axis, shoulder, recess, prop } of [on, cool]) {
      assert.deepEqual(recess, [[0, 0, 0, 255], [0, 0, 0, 255]], 'no light painted into black recesses');
      assert.deepEqual(prop, covered.prop, 'the wall fixture cannot wash over foreground props');
      assert.ok(Math.min(...axis.slice(4, 16)) >= 94, row.mode + ' no dark gap at the wall foot');
      assert.ok(maxStep(axis) < 24, row.mode + ' no sudden brightness jump across the wall and deck');
      assert.ok(shoulder[0] > 130 && Math.abs(shoulder.at(-1) - 96) < 8 && maxStep(shoulder) < 30,
        row.mode + ' reflected light fades across the metal');
    }
    if (row.mode === 'path') assert.ok(on.lens[0] > 200 && covered.lens[0] === 96, 'covering the fixture hides its lens');
    assert.notDeepEqual(on.axis, row.night.moved.axis, 'changing the mounting row updates the reflection');
    assert.deepEqual(on, steady, row.mode + ' Night Shift fixtures stay steady');
    assert.equal(builds, 1, 'Night Shift reuses the light map');
    assert.equal(on.void[3] + on.corner[3], 0, 'Night Shift respects cutaway corners and void');
    assert.ok(on.sentinelDeck[0] > covered.sentinelDeck[0], 'physical deck reflects light from the exposed fixture');
    assert.ok(on.sentinelWall[0] > covered.sentinelWall[0], 'covering the lens removes its glow');
    const { normal, repeat, stats, medium, bright } = row.rooms;
    assert.deepEqual(normal, repeat, row.mode + ' indirect light is stable');
    assert.equal(stats.staticBuilds, 1, 'no additional lighting rebuild per frame');
    assert.equal(stats.key, false, 'no default key maps');
    close(normal.deck[3], 255 * .28, row.mode + ' unlit room gets indirect light');
    close(normal.hall[3], 255 * .51, row.mode + ' corridor keeps its original exposure');
    for (const p of [normal, medium, bright]) {
      close(p.wall[3], 255 * .16, row.mode + ' raised wall exposure');
      assert.equal(p.void[3] + p.corner[3], 0, 'no halo outside room');
      assert.deepEqual(p.deck, p.sentinelDeck, 'no rectangle overlap seam');
    }
    assert.ok(normal.deck[3] > medium.deck[3] && medium.deck[3] > bright.deck[3], 'slider retains headroom');
    assert.deepEqual(bright.deck, bright.hall, 'indirect correction fades at maximum brightness');
    close(row.dark.wall[3], 255 * .16, row.mode + ' raised wall receives only wall ambient');
    close(row.dark.sentinelWall[3], 255 * .16, row.mode + ' projected prop top avoids heavy floor ambient');
    close(row.dark.deck[3], 255 * (.208 + .82 * .6), row.mode + ' deck keeps configured room ambient');
    assert.ok(row.lit.deck[3] < row.dark.deck[3] - 30, row.mode + ' physical deck responds to the actual fixture');
    assert.ok(row.litScene.sentinelDeck[0] > row.darkScene.sentinelDeck[0] + 30, row.mode + ' deck part of prop responds to light');
    for (const state of ['dark', 'lit']) {
      close(row[state].wall[3], 255 * .16, row.mode + ' wall exposure remains independent of a floor LOS cutoff');
      assert.equal(row[state].void[3], 0, row.mode + ' darkness/glow cannot cover empty space');
      assert.equal(row[state].corner[3], 0, row.mode + ' exact corner mask clips darkness and glow');
      assert.deepEqual(row[state + 'Scene'].void, [60, 80, 100, 255], row.mode + ' void backdrop stays unchanged');
      assert.deepEqual(row[state + 'Scene'].corner, [60, 80, 100, 255], row.mode + ' corner backdrop stays unchanged');
      for (let c = 0; c < 3; c++) {
        close(row[state + 'Scene'].sentinelWall[c], [230, 190, 150][c] * .84 + [4, 8, 18][c] * .16,
          row.mode + ' prop top is attenuated only by wall ambient');
      }
      assert.deepEqual(row[state].chunkLeft, row[state].chunkRight, row.mode + ' no mask seam at chunk boundary');
    }
  }
  for (const row of result.slice(1)) {
    assert.deepEqual(row.dark, result[0].dark, row.mode + ' darkness matches exact-path receiver');
    assert.deepEqual(row.lit, result[0].lit, row.mode + ' fixture clipping matches exact-path receiver');
  }
  console.log('worldlight-receiver: actual Canvas wall/deck separation, crossing prop, void and corners passed for path/mask/chunks');
} catch (error) { failed = true; console.error(error.stack || error); }
finally {
  // Browser.close, wait for the child's exit, kill its own tree only if it is still ours, then remove the profile
  // (retried, and a lock that never lifts still fails). See test/helpers/chrome-stop.mjs.
  await stopChrome({ child: chrome, cdp, profile, prefix: 'starnet-wall-receiver-' });
}
process.exit(failed ? 1 : 0);
