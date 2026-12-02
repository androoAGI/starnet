'use strict';
// REDUCED PROP ART (industrialtextures.js, 2026-11-27). The workstation, chair, furniture, crate and casing-grain pictures are
// reduced ONCE to ART_DENSITY (6) px per world px and each frame draws that reduction, never the ~1000 px source: a 9:1
// per-frame reduction is what made the default 2x1 desk's rims and lamps twitch under camera motion on Skia Graphite
// (WebView2 158). Real canvases at the real art sizes; the twitch itself is a GPU-backend effect, proved live, not here.
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const Canvas = require('@napi-rs/canvas');
const source = fs.readFileSync(require.resolve('../frontend/app/industrialtextures.js'), 'utf8');
let checks = 0;
const ok = (v, m) => { assert.ok(v, m); checks++; };
const equal = (a, b, m) => { assert.deepEqual(a, b, m); checks++; };
const SIZES = {
  'workstation': [1024, 623], 'workstation-compact': [768, 694], 'remaster/workstation-e': [518, 1146],
  'remaster/workstation-n': [1024, 584], 'remaster/workstation-compact-n': [1024, 1027],
  'chair-s': [370, 512], 'chair-e': [323, 512], 'chair-n': [384, 512],
  'tactical-table': [1024, 669], 'console-bank': [1024, 315], 'equipment-bay': [1024, 403], 'deck-perimeter': [1024, 584],
  'calibration/crate': [1264, 1026], 'remaster/floors/plate': [1254, 1254]
};
// dark casing, a bright single-texel lamp every 4 px (what blinked), and a cyan screen block on the desks
function paintArt(c, name) {
  const g = c.getContext('2d'), w = c.width, h = c.height, im = g.createImageData(w, h), d = im.data, desk = /workstation/.test(name);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, lamp = x % 4 === 1 && y % 4 === 1, glass = desk && x > w * .3 && x < w * .7 && y > h * .15 && y < h * .45;
    const rgb = lamp ? [250, 240, 200] : glass ? [20, 190, 215] : [40, 44, 48];
    d[i] = rgb[0]; d[i + 1] = rgb[1]; d[i + 2] = rgb[2]; d[i + 3] = 255;
  }
  g.putImageData(im, 0, 0);
}
async function load(search = '') {
  let made = 0, reads = 0;
  // canvases the module makes count their pixel reads (getImageData): a copy that still holds its pixels never reads itself
  // (the test's own pixel checks read through __rawRead and are not counted)
  const counted = c => { const get = c.getContext.bind(c); c.getContext = (...a) => { const g = get(...a); if (g && !g.__counted) { const read = g.getImageData.bind(g); g.getImageData = (...b) => { reads++; return read(...b); }; g.__rawRead = read; g.__counted = true; } return g; }; return c; };
  class Image {
    constructor() {
      const c = Canvas.createCanvas(16, 16);
      Object.defineProperty(c, 'src', { set(url) {
        const name = String(url).replace(/^assets\/industrial\//, '').replace(/\.png$/, ''), size = SIZES[name] || [16, 16];
        c.width = size[0]; c.height = size[1]; paintArt(c, name);
        queueMicrotask(() => c.onload());
      } });
      return c;
    }
  }
  const scope = { module: { exports: {} }, URLSearchParams, location: { search }, Image, queueMicrotask,
    document: { documentElement: { dataset: {} }, createElement() { made++; return counted(Canvas.createCanvas(1, 1)); } } };
  vm.runInNewContext(source, scope, { filename: 'industrialtextures.js' });
  const api = scope.module.exports; await api.ready;
  return { api, made: () => made, reads: () => reads };
}
// a stage context whose drawImage calls are recorded: { im, args }
function stage(scale = 3.293, panX = .37, panY = .61) {
  const cv = Canvas.createCanvas(480, 320), g = cv.getContext('2d'), native = g.drawImage.bind(g), calls = [];
  g.drawImage = (im, ...args) => { calls.push({ im, args }); return native(im, ...args); };
  g.setTransform(scale, 0, 0, scale, panX, panY);
  return { cv, g, calls };
}
const rect = call => call.args.slice(-4);   // the destination rect, in world px
const density = call => Math.max(call.im.width / rect(call)[2], call.im.height / rect(call)[3]);
// a reduction is exactly ART_DENSITY (6) x its drawn world size, rounded to whole pixels
const reducedTo6 = call => { const r = rect(call); return call.im.width === Math.max(1, Math.round(r[2] * 6)) && call.im.height === Math.max(1, Math.round(r[3] * 6)); };
const rawRead = (c, x, y, w, h) => { const g = c.getContext('2d'); return (g.__rawRead || g.getImageData.bind(g))(x, y, w, h); };
const pixels = c => rawRead(c, 0, 0, c.width, c.height).data;
const luma = c => { const d = pixels(c); let s = 0, a = 0; for (let i = 0; i < d.length; i += 4) { s += (d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11) * d[i + 3]; a += d[i + 3]; } return a ? s / a : 0; };
const opaqueAt = (c, fx, fy) => rawRead(c, Math.floor(c.width * fx), Math.floor(c.height * fy), 1, 1).data[3] > 0;

(async () => {
  const { api, made, reads } = await load();
  ok(api.enabled(), 'the synthetic pack loads');

  // 1. the default 2x1 agent desk: body and screen sweep are drawn from reductions, never the 768 px source
  const s1 = stage();
  ok(api.workstation(s1.g, 20, 30, 24, 12, 's', { occupied: true, work: true, now: 1000 }), 'the 2x1 desk draws');
  equal(s1.calls.length, 2, 'occupied desk: the body and one sweep patch');
  const [body, sweep] = s1.calls;
  ok(body.im.width < 768 && reducedTo6(body), 'the desk body is drawn from a reduction at <= 6 px per world px (was 29.5)');
  equal([body.im.width, body.im.height], [Math.round(rect(body)[2] * 6), Math.round(rect(body)[3] * 6)], 'the reduction is ART_DENSITY x its drawn size');
  ok(reducedTo6(sweep), 'the screen sweep patch is drawn from a reduction too');

  // 2. placement is unchanged: a context denser than ART_DENSITY draws the source itself, at the very same world rect
  const dense = stage(8, 0, 0);
  api.workstation(dense.g, 20, 30, 24, 12, 's', { occupied: true, work: true, now: 1000 });
  const raw = dense.calls[0].im;
  equal([raw.width, raw.height], [768, 694], 'a context denser than 6 px per world px still gets the full source');
  equal(rect(dense.calls[0]), rect(body), 'the reduction lands on exactly the rect the source did');
  equal(rect(dense.calls[1]), rect(sweep), 'the sweep lands on exactly the rect it did');
  ok(Math.abs(luma(body.im) - luma(raw)) / luma(raw) < .005, 'the reduction keeps the picture\'s light (an area mean: no lamp dropped or doubled)');
  // the reduction IS the area average: output pixels against the source pixels under them, computed here independently
  {
    const src = pixels(raw), out = pixels(body.im), fx = raw.width / body.im.width, fy = raw.height / body.im.height;
    for (const [k, j] of [[10, 10], [77, 33], [140, 120], [155, 140]]) {
      let r = 0, a = 0, area = 0;
      for (let y = Math.floor(j * fy); y < Math.min(raw.height, Math.ceil((j + 1) * fy)); y++) for (let x = Math.floor(k * fx); x < Math.min(raw.width, Math.ceil((k + 1) * fx)); x++) {
        const w = (Math.min((k + 1) * fx, x + 1) - Math.max(k * fx, x)) * (Math.min((j + 1) * fy, y + 1) - Math.max(j * fy, y)), i = (y * raw.width + x) * 4;
        r += src[i] * src[i + 3] * w; a += src[i + 3] * w; area += w;
      }
      const o = (j * body.im.width + k) * 4;
      ok(Math.abs(out[o] - r / a) <= 1 && Math.abs(out[o + 3] - a / area) <= 1, 'output pixel ' + k + ',' + j + ' is the area mean of the source under it');
    }
  }

  // 3. reduced ONCE: the next frames reuse it and allocate nothing
  const before = made(), s2 = stage(2.7, .12, .88);
  for (let i = 0; i < 5; i++) api.workstation(s2.g, 20, 30, 24, 12, 's', { occupied: true, work: true, now: 1000 });
  equal(made(), before, 'redrawing the same desk allocates no canvas');
  ok(s2.calls[0].im === body.im && s2.calls[1].im === sweep.im, 'every frame draws the same reductions');

  // 4. a vacant desk draws its dimmed glass copy through its own reduction
  const s3 = stage();
  api.workstation(s3.g, 20, 30, 24, 12, 's', { occupied: false });
  equal(s3.calls.length, 1, 'vacant desk: one body draw');
  ok(s3.calls[0].im !== body.im && reducedTo6(s3.calls[0]), 'the vacant (glass off) body is a separate reduction');
  equal(rect(s3.calls[0]), rect(body), 'vacant and occupied bodies share one footprint rect');
  // the glass copy and each sweep frame lend the pixels they were filled from to their FIRST reduction only (held, one
  // occupied desk's 16 sweep frames kept ~28 MB on Edge 158): a second drawn size of the same desk picture reads the
  // copies themselves and gets the same picture
  equal(reads(), 1, 'one pixel read so far, the desk art\'s own glass scan (as in 0.15.4): its reduction and the first reductions of the glass copy and the sweep frame read nothing more');
  const s3b = stage();
  api.workstation(s3b.g, 20, 30, 26, 13, 's', { occupied: false });
  equal(reads(), 2, 'a second size of the glass copy reads the copy once: its lent pixels were let go');
  api.workstation(s3b.g, 20, 30, 26, 13, 's', { occupied: true, work: true, now: 1000 });
  equal(reads(), 3, 'a second size of the sweep frame reads the frame once: its lent pixels were let go (the desk art itself is held anyway and read from memory)');
  const [off2, , sweep2] = s3b.calls;
  ok(reducedTo6(off2) && off2.im !== s3.calls[0].im, 'a second desk size gets its own reduction of the glass copy');
  ok(Math.abs(luma(off2.im) - luma(s3.calls[0].im)) / luma(s3.calls[0].im) < .01, 'read from the copy itself, it is the same glass-off picture');
  ok(reducedTo6(sweep2) && sweep2.im !== sweep.im, 'a second desk size gets its own reduction of the sweep frame');
  ok(Math.abs(luma(sweep2.im) - luma(sweep.im)) / luma(sweep.im) < .01 && opaqueAt(sweep2.im, .5, .5) === opaqueAt(sweep.im, .5, .5), 'read from the frame itself, it is the same sweep');

  // 5. the rest of the family: other desk views, chairs, command furniture, crate
  const family = [
    ['workstation', [20, 30, 36, 12, 's', { occupied: false }]], ['workstation', [20, 30, 36, 12, 'n']], ['workstation', [20, 30, 12, 24, 'e', { occupied: false }]],
    ['chair', [50, 30, 12, 12, 's']], ['chair', [50, 30, 12, 12, 'e']], ['chair', [50, 30, 12, 12, 'n']],
    ['furniture', ['tactical-table', 0, 0, 60, 36]], ['furniture', ['console-bank', 0, 0, 36, 12]], ['furniture', ['equipment-bay', 0, 0, 24, 24]],
    ['furniture', ['deck-perimeter', 0, 0, 48, 24]], ['crate', [0, 0, 24, 12]]
  ];
  for (const [method, args] of family) {
    const s = stage(), d = stage(8, 0, 0);
    ok(api[method](s.g, ...args) && api[method](d.g, ...args), method + ' ' + args[0] + ' draws');
    ok(reducedTo6(s.calls[0]) && density(s.calls[0]) < 6.1, method + ' ' + JSON.stringify(args.slice(0, 5)) + ' draws a reduction, not its ' + d.calls[0].im.width + ' px source');
    equal(rect(s.calls[0]), rect(d.calls[0]), method + ' keeps its exact world rect');
  }
  // a picture already within 1.5x of its drawn density is drawn as before (the big deck decal)
  const decal = stage();
  api.furniture(decal.g, 'deck-perimeter', 0, 0, 120, 72);
  equal(decal.calls[0].im.width, 1024, 'a large decal (1024 px over 120 world px) is not resampled twice');

  // 6. casing grain: a small plane draws a reduction of the plate crop; a large plane keeps the direct crop
  const grain = stage();
  ok(api.propPanel(grain.g, 10, 10, 10, 5, '#5a6470'), 'casing grain draws');
  equal(grain.calls[0].args.length, 4, 'small plane: the reduced crop is drawn whole');
  equal([grain.calls[0].im.width, grain.calls[0].im.height], [60, 30], 'the crop is reduced to 6 px per world px');
  api.propPanel(grain.g, 0, 0, 40, 30, '#5a6470');
  equal(grain.calls[1].args.length, 8, 'large plane: the crop itself, as before');
  equal(grain.calls[1].args.slice(0, 4).map(Math.round), [44, 44, 226, 226], 'the same .035/.18 plate crop');

  // 7. bounded: many plane sizes never grow the cache past its cap
  for (let i = 0; i < 300; i++) api.propPanel(grain.g, 0, 0, 8 + i * .25, 5, '#5a6470');
  ok(api.status().artReduced <= 256, 'reductions are capped (' + api.status().artReduced + ')');

  // 8. graphics loss: the drill wipes the reductions and the desk glass copies; recovery re-derives both from the pictures
  const live = stage();
  api.workstation(live.g, 20, 30, 24, 12, 's', { occupied: true, work: true, now: 1000 });
  api.workstation(live.g, 20, 30, 24, 12, 's', { occupied: false });
  const [heldBody, , heldOff] = live.calls.map(c => c.im);
  ok(opaqueAt(heldBody, .5, .6) && opaqueAt(heldOff, .5, .6), 'reductions hold pixels before the loss');
  ok(api._dbgLoseMaterials() > 0, 'the loss drill wipes canvases');
  ok(!opaqueAt(heldBody, .5, .6) && !opaqueAt(heldOff, .5, .6), 'the drill reaches the reductions');
  api.restoreMaterials();
  equal(api.status().artReduced, 0, 'recovery drops every reduction');
  const healed = stage();
  api.workstation(healed.g, 20, 30, 24, 12, 's', { occupied: true, work: true, now: 1000 });
  api.workstation(healed.g, 20, 30, 24, 12, 's', { occupied: false });
  const [newBody, , newOff] = healed.calls.map(c => c.im);
  ok(newBody !== heldBody && opaqueAt(newBody, .5, .6), 'the occupied desk is re-reduced from the repainted picture');
  ok(newOff !== heldOff && opaqueAt(newOff, .5, .6), 'the vacant desk glass copy is re-derived, not drawn from a wiped one');

  // 9. LAZY ART (idle renderer flag): the reduction is held across frames there too
  const lazy = await load('?idleRenderer=1'), l1 = stage(), l2 = stage(2.7);
  lazy.api.workstation(l1.g, 20, 30, 24, 12, 's', { occupied: false });
  lazy.api.workstation(l2.g, 20, 30, 24, 12, 's', { occupied: false });
  ok(reducedTo6(l1.calls[0]) && l1.calls[0].im === l2.calls[0].im, 'lazy art draws one reduction across frames');

  // 10. classic textures never touch this path
  const classic = await load('?textures=classic'), c1 = stage();
  equal(classic.api.workstation(c1.g, 20, 30, 24, 12, 's'), false, 'classic keeps the native desk');
  equal(c1.calls.length, 0, 'and draws nothing here');

  console.log('prop-art-reduced: OK (' + checks + ' assertions; real canvases at the real art sizes; the GPU twitch itself is not measured here)');
})().catch(e => { console.error(e); process.exitCode = 1; });
