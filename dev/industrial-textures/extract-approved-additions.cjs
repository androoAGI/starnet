'use strict';
// CATALOGUE ADDITIONS: props that did not exist in the approved 160 sheet (2026-11-24, the dense-station standard).
// Each one is its own authored image in docs/station-remaster/approved-sheet/additions/sources. This packages them exactly as
// extract-approved-repairs.cjs packages a repair (alpha core 180, Euclidean radius 3, tight crop, no resize, no repaint), writes
// the receipts the approved-sheet test reads, and appends each prop to prop-structure-manifest.json (footprint and draw box).
// Run from the repository root, then: build-approved-manifest, build-projection-correction, build-projection-load-geometry,
// build-projection-effects, build-prop-catalog-review.
const fs = require('node:fs');
const crypto = require('node:crypto');
const sharp = require('sharp');
const docs = 'docs/station-remaster/approved-sheet/additions';
const out = 'frontend/assets/industrial/approved-sheet';
const structureFile = 'dev/industrial-textures/prop-structure-manifest.json';
const hash = b => crypto.createHash('sha256').update(b).digest('hex');
const adds = JSON.parse(fs.readFileSync('dev/industrial-textures/station-additions.json')).props;

(async () => {
  const structure = JSON.parse(fs.readFileSync(structureFile)), records = [];
  for (const p of adds) {
    if (!/^[a-z][a-z0-9_]*$/.test(p.id) || /^(industrial_|user_)/.test(p.id) || /_r$/.test(p.id)) throw Error('Reserved id shape: ' + p.id);
    const source = docs + '/sources/' + p.id + '.png', bytes = fs.readFileSync(source), sourceSha256 = hash(bytes);
    const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const w = info.width, h = info.height, raw = Buffer.from(data), core = new Uint8Array(w * h), radius = 3;
    let opaqueCellEdgePixels = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const d = (y * w + x) * 4;
      if (raw[d + 3] >= 180) core[y * w + x] = 1;
      if ((x === 0 || y === 0 || x === w - 1 || y === h - 1) && raw[d + 3] >= 180) opaqueCellEdgePixels++;
    }
    let l = w, t = h, r = -1, b = -1, removed = 0, retained = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const d = (y * w + x) * 4; if (!raw[d + 3]) continue; let keep = !!core[y * w + x];
      if (!keep && raw[d + 3] > 1) for (let yy = Math.max(0, y - radius); yy <= Math.min(h - 1, y + radius) && !keep; yy++) for (let xx = Math.max(0, x - radius); xx <= Math.min(w - 1, x + radius); xx++) if (core[yy * w + xx] && (x - xx) ** 2 + (y - yy) ** 2 <= radius * radius) { keep = true; break; }
      if (!keep) { raw[d + 3] = 0; removed++; continue; }
      retained++; l = Math.min(l, x); t = Math.min(t, y); r = Math.max(r, x); b = Math.max(b, y);
    }
    if (r < l) throw Error('Empty addition ' + p.id);
    if (opaqueCellEdgePixels) throw Error('Clipped opaque region ' + p.id + ': ' + opaqueCellEdgePixels);
    const crop = { left: l, top: t, width: r - l + 1, height: b - t + 1 };
    const output = out + '/' + p.id + '.png';
    const png = await sharp(raw, { raw: { width: w, height: h, channels: 4 } }).extract(crop).png({ compressionLevel: 9 }).toBuffer();
    fs.writeFileSync(output, png);
    const check = await sharp(png).ensureAlpha().raw().toBuffer();
    let rgbChanges = 0, retainedAlphaChanges = 0, zero = 0, partial = 0, opaque255 = 0, maxAlpha = 0;
    for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
      const q = (y * crop.width + x) * 4, s = ((t + y) * w + l + x) * 4, a = check[q + 3];
      if (a) for (let c = 0; c < 3; c++) if (check[q + c] !== data[s + c]) rgbChanges++;
      if (a && a !== data[s + 3]) retainedAlphaChanges++;
      if (!a) zero++; else if (a === 255) opaque255++; else partial++; maxAlpha = Math.max(maxAlpha, a);
    }
    if (rgbChanges || retainedAlphaChanges) throw Error('Pixel preservation failed ' + p.id);
    records.push({ id: p.id, source, sourceSha256, output, outputSha256: hash(png), sourceRect: { x: 0, y: 0, width: w, height: h }, cropInCell: crop, sourceCrop: crop, width: crop.width, height: crop.height, alphaBounds: { x: 0, y: 0, width: crop.width, height: crop.height }, retainedPixels: retained, alphaResidueRemoved: removed, coreThreshold: 180, edgeRadius: radius, opaqueCellEdgePixels, rgbChanges, retainedAlphaChanges, alpha: { zero, partial, opaque255, maxAlpha }, liveVerified: false });
    // the draw box: `width` wide from `x`, its foot on `base`; the art's own proportions give the height
    const height = +(p.width * crop.height / crop.width).toFixed(4);
    structure.props[p.id] = { label: p.label, family: p.family, flat: !!p.flat, views: { s: { key: p.id, r: 0, image: p.id + '.png', footprint: { w: p.w, h: p.h }, bounds: { x: p.x, y: +(p.base - height).toFixed(4), width: p.width, height } } } };
  }
  fs.writeFileSync(structureFile, JSON.stringify(structure, null, 2) + '\n');
  const result = { version: 1, count: records.length, method: 'Catalogue additions, one authored image each. Same alpha core threshold180 and Euclidean radius3 as the approved sheet extraction. All original RGB and retained alpha preserved; only detached translucent background alpha removed. Tight crop; no resizing, repainting or recoloring.', sourcesPreserved: true, records };
  fs.writeFileSync(docs + '/extraction.json', JSON.stringify(result, null, 2) + '\n');
  console.log(records.map(r => r.id + ' ' + r.width + 'x' + r.height + ' removed ' + r.alphaResidueRemoved).join('\n'));
  console.log('additions: ' + records.length);
})().catch(e => { console.error(e); process.exitCode = 1; });
