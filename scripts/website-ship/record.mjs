// one take: the whole ship at 3x, frame by frame on a hand-cranked clock, into a hardware AV1 stream; plus the stills of the loop's first frame
import { boot, HERE, OUT, artReady } from './lab.mjs'; import { readFileSync, writeFileSync, openSync, writeSync, closeSync } from 'node:fs'; import { join } from 'node:path'; import { sleep } from '../lib/cdp.mjs';
const FPS = 24, SECS = +(process.argv[2] || 13), WARM = +(process.argv[3] || 36), t0 = Date.now(), log = (...a) => console.log(((Date.now() - t0) / 1000).toFixed(1) + 's', ...a);
const station = JSON.parse(readFileSync(join(HERE, 'station.json'), 'utf8'));
const S = await boot({ station, preload: readFileSync(join(HERE, 'clock.js'), 'utf8') });
const pull = async (name, file) => { const n = await S.ev(`${name}.length`), fd = openSync(join(OUT, file), 'w'); for (let i = 0; i < n; i += 6e6) { const b = await S.ev(`(() => { const u = ${name}.subarray(${i}, ${i + 6e6}); let o = ''; for (let i = 0; i < u.length; i += 32768) o += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(o); })()`); writeSync(fd, Buffer.from(b, 'base64')); } closeSync(fd); log(file, (n / 1e6).toFixed(1) + ' MB'); };
try { await artReady(S.ev); log('art ready'); await S.ev(`StationUI.setLook({ roomLighting: 55 }) && true`); await sleep(3000);
  await S.ev(readFileSync(join(HERE, 'script.js'), 'utf8') + ';GhostLine.draw = () => {}; __manual(); __work(); 1');
  for (let k = 0; k < WARM; k += 6) await S.ev(`(() => { for (let i = 0; i < 90; i++) __step(1000 / 15); return 1; })()`); log('warm');
  // two halves side by side (left = 0..2272, right = 2264..4536): one hardware AV1 stream each, the card takes no wider picture
  await S.ev(`(() => { const R = window.__rec = { err: null, n: 0, half: [[], []], enc: [] }, HW = 2272, HH = 2432; const cut = [0, 1].map(() => { const c = document.createElement('canvas'); c.width = HW; c.height = HH; return [c, c.getContext('2d', { alpha: false })]; });
    for (const k of [0, 1]) { const e = new VideoEncoder({ output: c => { const u = new Uint8Array(c.byteLength); c.copyTo(u); R.half[k].push(u); }, error: x => { R.err = String(x); } });
      e.configure({ codec: 'av01.0.12M.08', width: HW, height: HH, bitrate: 90e6, framerate: ${FPS}, hardwareAcceleration: 'prefer-hardware', latencyMode: 'quality' }); R.enc.push(e); }
    const yieldNow = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); });
    R.shoot = async (cnt) => { for (let i = 0; i < cnt; i++) { if (R.err) return R.err; __step(1000 / ${FPS}); const s = World.renderStill(4536);
      for (const k of [0, 1]) { const g = cut[k][1]; g.fillStyle = '#000'; g.fillRect(0, 0, HW, HH); g.drawImage(s.canvas, -2264 * k, 0); const f = new VideoFrame(cut[k][0], { timestamp: Math.round(R.n * 1e6 / ${FPS}), alpha: 'discard' }); R.enc[k].encode(f, { keyFrame: R.n % 24 === 0 }); f.close(); }
      R.n++; while (!R.err && (R.enc[0].encodeQueueSize > 3 || R.enc[1].encodeQueueSize > 3)) await yieldNow();
      if (R.n === ${FPS} + 1) for (const [k, px] of [['big', 6048], ['ship', 3024]]) { const q = World.renderStill(px); R[k] = new Uint8Array(await (await new Promise(r => q.canvas.toBlob(r, 'image/png'))).arrayBuffer()); } } return R.err || R.n; };
    R.done = async () => { for (const k of [0, 1]) { await R.enc[k].flush(); const L = R.half[k], n = L.reduce((a, c) => a + c.length + 12, 32), u = new Uint8Array(n), d = new DataView(u.buffer); u.set([68, 75, 73, 70]); d.setUint16(6, 32, true); u.set([65, 86, 48, 49], 8); d.setUint16(12, HW, true); d.setUint16(14, HH, true); d.setUint32(16, ${FPS}, true); d.setUint32(20, 1, true); d.setUint32(24, L.length, true);
      let o = 32; L.forEach((c, i) => { d.setUint32(o, c.length, true); d.setUint32(o + 4, i, true); u.set(c, o + 12); o += 12 + c.length; }); R['s' + k] = u; } return R.err || [R.s0.length, R.s1.length, R.half[0].length].join(' '); }; return 1; })()`);
  for (let i = 0; i < FPS * SECS; i += 48) { const r = await S.ev(`__rec.shoot(${Math.min(48, FPS * SECS - i)})`); if (typeof r !== 'number') throw new Error('encoder: ' + r); } log('shot');
  log(await S.ev('__rec.done()')); await pull('__rec.s0', 'left.ivf'); await pull('__rec.s1', 'right.ivf'); await pull('__rec.big', 'big.png'); await pull('__rec.ship', 'ship.png');
  writeFileSync(join(OUT, 'geo.json'), await S.ev(`(() => { const o = World.renderStill(1600); return JSON.stringify({ W: o.W, H: o.H, ox: o.ox, oy: o.oy, T: o.T, rooms: App.station().rooms().map(r => ({ name: r.name, rects: r.rects })) }); })()`)); log('done');
} catch (e) { console.error(e); } finally { await S.stop(); process.exit(0); }
