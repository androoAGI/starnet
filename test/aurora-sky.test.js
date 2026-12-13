'use strict';
// Exercise the same entry points used by Settings, World and Build. No boot options.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { createCanvas, Image } = require('@napi-rs/canvas');

async function check() {
  const load = p => fs.readFileSync(path.join(__dirname, '../frontend', p));
  const uploads = [], images = [], bitmaps = [], wait = [];
  const reduced = { matches: true };
  const context = vm.createContext({
    window: { matchMedia: () => reduced, devicePixelRatio: 1, screen: { width: 960, height: 540 } },
    document: { createElement: () => createCanvas(1, 1), currentScript: { src: 'app/backdrop-preview.js' } },
    location: { protocol: 'http:' }, AbortController,
    Image: class extends Image {
      set src(url) { images.push(url); super.src = load(url); }
      get complete() { return false; }
      decode() { const job = super.decode(); wait.push(job); return job; }
    },
    fetch: async (url, { signal }) => {
      uploads.push({ url, signal });
      return { ok: true, blob: () => load(url) };
    },
    createImageBitmap: async bytes => {
      const image = new Image();
      image.src = bytes;
      image.close = () => { image.closed = true; };
      bitmaps.push(image);
      const decode = image.decode();
      wait.push(decode);
      await decode;
      return image;
    }
  });
  for (const name of ['aurora-sky', 'spacebg', 'terrain', 'backdrop-preview']) {
    vm.runInContext(load('app/' + name + '.js').toString(), context);
  }
  const { AuroraSky, SpaceBG, Terrain, BackdropPreview } =
    vm.runInContext('({ AuroraSky, SpaceBG, Terrain, BackdropPreview })', context);
  const settle = async () => {
    await new Promise(resolve => setImmediate(resolve));
    await Promise.all(wait);
    await new Promise(resolve => setImmediate(resolve));
  };
  const cv = createCanvas(320, 180), ctx = cv.getContext('2d');
  const draw = now => SpaceBG.draw(ctx, cv.width, cv.height, now, { scale: 1, panX: 60, panY: 45 });
  assert.equal(images.length + uploads.length, 0);
  for (const { id } of SpaceBG.list()) {
    const chip = createCanvas(112, 63);
    assert.equal(await BackdropPreview.paint(chip, id), true);
    assert.equal(chip.getContext('2d').getImageData(56, 32, 1, 1).data[3], 255);
    assert.equal(images.at(-1), 'assets/horizons/' + id + '.webp');
  }
  assert.equal(images.length, 6);
  assert.equal(uploads.length, 0);
  assert.equal(await BackdropPreview.paint(cv, 'forest'), false);
  const closed = createCanvas(112, 63);
  closed.isConnected = false;
  assert.equal(await BackdropPreview.paint(closed, 'city'), true);
  assert.equal(closed.getContext('2d').getImageData(56, 32, 1, 1).data[3], 0);

  const scenes = new Set();
  for (const { id } of SpaceBG.list()) {
    assert.equal(SpaceBG.setBackdrop(id), id);
    assert.equal(bitmaps.every(i => i.closed), true);
    draw(100);
    await settle();
    draw(300);
    assert.equal(SpaceBG._dbgBakeState().ready, true);
    assert.equal(AuroraSky._dbgState().current, id);
    assert.equal(bitmaps.filter(i => !i.closed).length, id === 'void' ? 2 : 1);
    const still = cv.toBuffer('image/png');
    scenes.add(still.toString('base64'));
    draw(5000);
    assert.deepEqual(cv.toBuffer('image/png'), still);
    assert.equal(SpaceBG.nextChange(5000), Infinity);
    reduced.matches = false;
    draw(6000);
    assert.notDeepEqual(cv.toBuffer('image/png'), still);
    reduced.matches = true;
  }
  assert.equal(scenes.size, 6);
  assert.equal(uploads.length, 7);
  assert.equal(SpaceBG._dbgLosePixels(), 1);
  SpaceBG.invalidate();
  draw(7000); await settle(); draw(7200);
  assert.equal(SpaceBG._dbgBakeState().ready, true);
  for (const { id } of Terrain.list()) {
    assert.equal(Terrain.setGround(id), id);
    assert.equal(AuroraSky._dbgState().heldPixels, 0);
    assert.equal(bitmaps.every(i => i.closed), true);
  }
  Terrain.setGround(null);

  let finish;
  context.createImageBitmap = () => new Promise(resolve => { finish = resolve; });
  draw(8000); await settle();
  SpaceBG.setBackdrop('galaxy');
  assert.equal(uploads.at(-1).signal.aborted, true);
  let closedLate = false;
  finish({ close: () => { closedLate = true; } }); await settle();
  assert.equal(closedLate, true);
  context.fetch = async () => ({ ok: false });
  draw(9000); await settle();
  assert.equal(AuroraSky.rendering('galaxy'), false);
  // A file URL uses HTML images directly, with no fetch dependency.
  context.location.protocol = 'file:';
  SpaceBG.setBackdrop('city');
  draw(10000); await settle(); draw(11000);
  assert.equal(images.at(-1), 'assets/meridian-city.webp');
  assert.equal(SpaceBG._dbgBakeState().ready, true);
}
check().then(() => console.log('aurora-sky: picker, all six scenes, motion, release, recovery and file loading passed'))
  .catch(err => { console.error(err); process.exitCode = 1; });
