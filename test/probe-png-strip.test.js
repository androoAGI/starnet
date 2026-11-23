/* node test/probe-png-strip.test.js — PNG STRIP DECODE (world.js pngAlphaStrip, 2026-11-22).

   Andrew: "Starnet feels quite slow … not snappy and smooth". The canvas-loss watchdog's async probe decoded its 1-row
   alpha strip through createImageBitmap + a draw into the readback canvas + getImageData, and that path waited on the GPU:
   ~20 ms of main thread four times a second on his real station. The strip's alpha is now read from the encoded PNG bytes.
   This file runs the REAL function (lifted from world.js) on Node's own Blob / Response / DecompressionStream and proves:
     1. every PNG row filter (None, Sub, Up, Average, Paeth) of a one-row image unfilters to the exact alpha bytes;
     2. a real encoder's output (@napi-rs/canvas, which the watchdog tests already use) reads back the alpha it was painted with;
     3. an RGB (no alpha) strip reads as opaque, and anything the decoder is not sure of answers null so the caller keeps
        the old bitmap path: another width, a 2-row image, interlace, 16-bit, a non-PNG, a truncated chunk, a bad stream. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const world = fs.readFileSync(path.join(__dirname, '..', 'frontend/app/world.js'), 'utf8');
const src = A.fnBody(world, '  async function pngAlphaStrip(blob, n)');
A.ok(!!src, 'world.js carries pngAlphaStrip');
const pngAlphaStrip = new Function('DecompressionStream', 'Response', 'Blob', 'return (' + src.trim() + ');')(DecompressionStream, Response, Blob);

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32 ? zlib.crc32(td) >>> 0 : 0);
  return Buffer.concat([len, td, crc]);
}
// a hand-built PNG: width x height, colour type, the raw (already filtered) scanlines
function png({ w, h = 1, type = 6, depth = 8, interlace = 0, raw, split = 1 }) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = depth; ihdr[9] = type; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = interlace;
  const z = zlib.deflateSync(raw), parts = [];
  const step = Math.ceil(z.length / split);
  for (let i = 0; i < z.length; i += step) parts.push(chunk('IDAT', z.subarray(i, i + step)));   // IDAT may be split
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), ...parts, chunk('IEND', Buffer.alloc(0))]);
}
const blobOf = buf => new Blob([buf]);
const paeth = (a, b, c) => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };
// filter one row of RGBA bytes with filter f (the row above a first row is all zero)
function filterRow(px, f, bpp) {
  const out = Buffer.alloc(px.length + 1); out[0] = f;
  for (let i = 0; i < px.length; i++) {
    const a = i >= bpp ? px[i - bpp] : 0;
    out[1 + i] = (f === 0 || f === 2 ? px[i] : f === 1 ? px[i] - a : f === 3 ? px[i] - (a >> 1) : px[i] - paeth(a, 0, 0)) & 255;
  }
  return out;
}

(async () => {
  // ---- 1. every filter --------------------------------------------------------------------------------------------
  const alphas = [255, 0, 17, 254, 128, 1, 200, 99, 255, 3, 0, 77];
  const n = alphas.length, rgba = Buffer.alloc(n * 4);
  alphas.forEach((a, i) => { rgba[i * 4] = (i * 37) & 255; rgba[i * 4 + 1] = (i * 91) & 255; rgba[i * 4 + 2] = (i * 13 + 5) & 255; rgba[i * 4 + 3] = a; });
  for (const f of [0, 1, 2, 3, 4]) {
    const got = await pngAlphaStrip(blobOf(png({ w: n, raw: filterRow(rgba, f, 4), split: f + 1 })), n);
    A.eq(got && Array.from(got), alphas, 'filter ' + ['None', 'Sub', 'Up', 'Average', 'Paeth'][f] + ' (IDAT in ' + (f + 1) + ' chunk(s)) unfilters to the exact alpha');
  }
  // ---- 2. a real encoder -------------------------------------------------------------------------------------------
  let Canvas = null;
  try { Canvas = require('@napi-rs/canvas'); } catch (_) {}   // the canvas the watchdog tests already use
  A.ok(!!Canvas, '(@napi-rs/canvas is available for the encoder check)');
  {
    const c = Canvas.createCanvas(n, 1), g = c.getContext('2d');
    alphas.forEach((a, i) => { g.fillStyle = 'rgba(40,200,90,' + (a / 255) + ')'; g.fillRect(i, 0, 1, 1); });
    const want = Array.from(g.getImageData(0, 0, n, 1).data).filter((_, i) => i % 4 === 3);
    const got = await pngAlphaStrip(blobOf(c.toBuffer('image/png')), n);
    A.eq(got && Array.from(got), want, 'a real canvas encoder\'s PNG reads back the alpha the canvas holds');
    A.ok(want[1] === 0 && want[0] === 255, '(the strip carries both a transparent and an opaque probe pixel)');
  }
  // ---- 3. opaque RGB, and every doubt answers null ------------------------------------------------------------------
  const rgb = Buffer.alloc(n * 3, 9);
  const opaque = await pngAlphaStrip(blobOf(png({ w: n, type: 2, raw: filterRow(rgb, 1, 3) })), n);
  A.ok(opaque && opaque.length === n && opaque.every(v => v === 255), 'an RGB strip (no alpha channel) reads as opaque');
  const good = png({ w: n, raw: filterRow(rgba, 0, 4) });
  A.eq(await pngAlphaStrip(blobOf(good), n + 1), null, 'another width than the strip asked for → null');
  A.eq(await pngAlphaStrip(blobOf(png({ w: n, h: 2, raw: Buffer.concat([filterRow(rgba, 0, 4), filterRow(rgba, 0, 4)]) })), n), null, 'a 2-row image → null');
  A.eq(await pngAlphaStrip(blobOf(png({ w: n, interlace: 1, raw: filterRow(rgba, 0, 4) })), n), null, 'interlaced → null');
  A.eq(await pngAlphaStrip(blobOf(png({ w: n, depth: 16, raw: filterRow(Buffer.alloc(n * 8), 0, 8) })), n), null, '16-bit → null');
  A.eq(await pngAlphaStrip(blobOf(png({ w: n, type: 4, raw: filterRow(Buffer.alloc(n * 2), 0, 2) })), n), null, 'grey+alpha (not RGBA/RGB) → null');
  A.eq(await pngAlphaStrip(blobOf(Buffer.from('not a png at all, just some bytes padding padding')), n), null, 'a non-PNG → null');
  A.eq(await pngAlphaStrip(blobOf(good.subarray(0, good.length - 20)), n), null, 'a truncated chunk → null');
  const bad = Buffer.from(good); const at = bad.indexOf('IDAT') + 6; bad[at] ^= 0xff; bad[at + 1] ^= 0xff;
  A.eq(await pngAlphaStrip(blobOf(bad), n), null, 'a corrupt deflate stream → null (never a made-up alpha)');
  A.eq(await pngAlphaStrip(blobOf(png({ w: n, raw: Buffer.concat([Buffer.from([5]), rgba]) })), n), null, 'an unknown filter type → null');
  A.eq(await pngAlphaStrip(Buffer.from(good), n), null, 'a value without arrayBuffer() (not a Blob) → null');
  const noStream = new Function('DecompressionStream', 'Response', 'Blob', 'return (' + src.trim() + ');')(undefined, Response, Blob);
  A.eq(await noStream(blobOf(good), n), null, 'no DecompressionStream in this browser → null (the bitmap path stays)');
  // ---- 4. the wiring: the async probe tries the strip decode first and keeps the bitmap path behind it ------------------
  const prep = A.fnBody(world, '  function prepareProbeBatch()');
  A.ok(/const alpha=await pngAlphaStrip\(blob,requests\.length\);\s*if\(alpha\)\{decoded=true;if\(pendingProbe===job&&job\.epoch===probeEpoch\)completedProbeBatch=batchOf\(i=>alpha\[i\]\);\}\s*else\{bitmap=await createImageBitmap\(blob\);/.test(prep),
    'prepareProbeBatch decodes the strip first, falls back to createImageBitmap + read, and still discards a stale epoch');
  A.ok(/if\(\(bitmap\|\|decoded\)&&timedOutProbe===job\)\{timedOutProbe=null;probeAsyncFailed=false;\}/.test(prep),
    '...and a late decoded answer resumes the async checks exactly like a late bitmap did');
  A.report('probe PNG strip decode');
})().catch(e => { console.error(e); process.exitCode = 1; });
