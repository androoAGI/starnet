// lab.mjs — the homepage station: planned with StarNet's own builder, rendered by StarNet's own renderer.
import os from 'node:os'; os.setPriority(0, 10);   // other work on the machine goes first
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { connectCDP, evalJS, sleep, findChrome } from '../lib/cdp.mjs';
import { materializeSeedWorkspace, bootSeededSidecar, waitUp } from '../lib/seed.mjs';
import ports from '../../test/helpers/ports.js';
export const HERE = dirname(fileURLToPath(import.meta.url));
export const OUT = join(HERE, '..', '..', '.scratch', 'website-ship'); mkdirSync(OUT, { recursive: true });   // takes and stills, never committed
// a full Chrome or Chromium: the headless shell has no hardware video encoder
const CHROME = process.env.STARNET_CHROME || ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(existsSync) || findChrome();
const mk = (id, name, color, skin, role) => ({ id, name, color, skin, role: 'specialist', model: null, personaId: 'worker-homie', purpose: role, docs: { identity: name + ', ' + role, purpose: role, manual: '', context: '' }, createdAt: 1700000000000 });
export const CREW = [
  mk('luna','LUNA','#ff8fb0','astronaut','designer'), mk('orion','ORION','#7fd6a4','robot','researcher'), mk('quill','QUILL','#e8b85c','crthead','writer'),
  mk('forge','FORGE','#e07a5f','blank_red','builder'), mk('vesper','VESPER','#b48cff','voidwizard','analyst'), mk('kai','KAI','#6fb7ff','blank_blue','tester'),
  mk('ember','EMBER','#ffb454','blank_amber','support'), mk('moss','MOSS','#8fd05a','alien','scout'), mk('ash','ASH','#c9d2dc','plaguedoctor','reviewer'),
  mk('juno','JUNO','#5fe0c8','blank_green','operator'), mk('rook','ROOK','#d0d0d0','secretagent','ops'),
  mk('wren','WREN','#ff9d6e','astronaut','writer'), mk('byte','BYTE','#9be27a','capybara','helper'), mk('ivo','IVO','#7cc7ff','crthead','engineer'), mk('sol','SOL','#ffd34a','robot','analyst'), mk('nyx','NYX','#c58bff','voidwizard','researcher'),
  mk('tess','TESS','#e6e2d3','skeleton','editor'), mk('hugo','HUGO','#ffcf6b','station_minion','support'), mk('iris','IRIS','#a7e8bd','alien','planner'), mk('polo','POLO','#d9a066','bear','bookkeeper'),
  mk('mara','MARA','#9fb4c9','secretagent','dispatcher'), mk('dot','DOT','#ffa8c5','astronaut','archivist'), mk('lyra','LYRA','#8ad8ff','crthead','analyst'), mk('bolt','BOLT','#c7d0da','robot','engineer'), mk('grim','GRIM','#8f8f9f','grimreaper','watch'),
  mk('pip','PIP','#c9a27a','capybara','runner'), mk('vale','VALE','#7fe0ff','blank_blue','runner'), mk('echo','ECHO','#ffb0a0','blank_red','runner'),
  mk('zed','ZED','#b9c7ff','robot','engineer'), mk('cora','CORA','#9ff0c0','blank_green','tester'), mk('finch','FINCH','#dfe6ee','blank','runner'), mk('sage','SAGE','#a7e8bd','alien','runner'),
  mk('otto','OTTO','#ffb454','blank_amber','dispatcher'), mk('ada','ADA','#8ad8ff','crthead','dispatcher'), mk('remy','REMY','#c9a27a','capybara','dispatcher'), mk('luz','LUZ','#ffa8c5','astronaut','dispatcher'), mk('fitz','FITZ','#c9d2dc','plaguedoctor','night desk'), mk('june','JUNE','#e6e2d3','skeleton','night desk') ];
// every painted piece this floor stands must be decoded before a still counts (an early one draws grey stand-ins)
export const artReady = async (ev, st = 'App.station()') => { for (let i = 0; i < 40; i++) { const miss = await ev(`(() => { World.renderStill(1200, { noBodies: true }); const o = {}; for (const p of ${st}.props()) { const r = (p.r | 0) & 3, turned = r && PropSprites.viewAt && PropSprites.viewAt(p.t, r); const ok = !turned ? PropRemaster.enabled(p.t, 's') : r === 2 ? PropRemaster.enabled(p.t, 'n') : (PropRemaster.enabled(p.t, 'e') || PropRemaster.enabled(p.t, 'w')); if (!ok) o[p.t] = 1; } return Object.keys(o); })()`); if (!miss.length || i === 39) { if (miss.length) console.log('unpainted:', miss.join(' ')); return; } await sleep(500); } };
export async function boot({ station = null, w = 1600, h = 1000, preload = '' } = {}) {
  const [PORT, CDP_PORT] = await ports.allocatePorts(2), URL = `http://127.0.0.1:${PORT}/`;
  const WS = join(tmpdir(), 'starnet-sitehome-ws-' + PORT); materializeSeedWorkspace(WS);
  const p = join(WS, 'agent.save.json'), sv = JSON.parse(readFileSync(p, 'utf8'));
  sv.doc.agents = CREW; if (station) sv.doc.station = station; writeFileSync(p, JSON.stringify(sv));
  const side = bootSeededSidecar({ port: PORT, scratchDir: WS, logFile: join(OUT, 'sidecar.log') });
  const prof = join(tmpdir(), 'starnet-sitehome-prof-' + CDP_PORT);
  let proc, cdp;
  const stop = async () => { try { cdp && cdp.ws.close(); } catch {} try { proc && proc.kill(); } catch {} try { side.kill(); } catch {} await sleep(500); for (const d of [prof, WS]) try { rmSync(d, { recursive: true, force: true }); } catch {} };
  try {
    if (!(await waitUp(URL))) throw new Error('sidecar never came up');
    proc = spawn(CHROME, ['--headless=new','--use-angle=d3d11','--ignore-gpu-blocklist','--enable-gpu-rasterization','--no-first-run','--no-default-browser-check','--hide-scrollbars','--mute-audio','--no-proxy-server','--js-flags=--max-old-space-size=4096',
      `--remote-debugging-port=${CDP_PORT}`, `--window-size=${w},${h}`, `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
    cdp = await connectCDP(CDP_PORT); cdp.timeoutMs = 240000;
    await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
    // the same renderer, asked for a still with nothing behind the station (the page draws the sky) and allowed past 2400 px
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*/app/world.js*', requestStage: 'Response' }] });
    cdp.on('Fetch.requestPaused', async (q) => { const b = await cdp.send('Fetch.getResponseBody', { requestId: q.requestId }); let t = Buffer.from(b.body, b.base64Encoded ? 'base64' : 'utf8').toString('utf8');
      const swap = (a, c) => { if (!t.includes(a)) console.log('PATCH MISS', a.slice(0, 60)); t = t.replace(a, c); };
      swap("if (stillPass) { ctx.fillStyle = stillPass.fill; ctx.fillRect(0, 0, cv.width, cv.height); }", "if (stillPass) { ctx.clearRect(0, 0, cv.width, cv.height); }");
      swap("Math.min(2400, Number(maxPx) || 1600)", "Math.min(9000, Number(maxPx) || 1600)");
      swap("return { canvas: out, width: out.width, height: out.height, bodies, scale: s * k };", "return { canvas: out, width: out.width, height: out.height, bodies, scale: s * k, W, H, ox: geo.origin.tx, oy: geo.origin.ty, T };");
      await cdp.send('Fetch.fulfillRequest', { requestId: q.requestId, responseCode: 200, responseHeaders: q.responseHeaders.filter(h => !/content-(length|encoding)|etag/i.test(h.name)), body: Buffer.from(t).toString('base64') }); });
    if (preload) await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: preload });
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.navigate', { url: URL });
    let ready = false;
    for (let i = 0; i < 80 && !ready; i++) { try { ready = await evalJS(cdp, "typeof World !== 'undefined' && typeof StationBuilder !== 'undefined' && typeof App !== 'undefined' && !!(App.station && App.station()) && !!World.renderStill && !!(World.renderStill(400))"); } catch {} await sleep(300); }
    if (!ready) { const r = await cdp.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, 'bootfail.png'), Buffer.from(r.data, 'base64'));
      console.log(await evalJS(cdp, "JSON.stringify({ app: typeof App, st: typeof App!=='undefined' && !!(App.station && App.station()), w: typeof World !== 'undefined' && !!World.station, txt: document.body.innerText.slice(0,400) })")); throw new Error('the page never reached the station'); }
    const art = await evalJS(cdp, `(async () => { await PropRemaster.ready; await PropRemaster.whenRecovered(); const s = PropRemaster.status(); return { views: s.views.length, failures: s.failures.length, lost: s.lost }; })()`);
    if (!art.views || art.lost) throw new Error('painted art not loaded');
    return { cdp, stop, ev: x => evalJS(cdp, x), URL };
  } catch (e) { await stop(); throw e; }
}
export const png = async (ev, expr, file) => {
  const d = await ev(`(async () => { const s = ${expr}; if (!s || !s.canvas) return null; const b = await new Promise(r => s.canvas.toBlob(r, 'image/png')); const u = new Uint8Array(await b.arrayBuffer()); let o = ''; for (let i = 0; i < u.length; i += 32768) o += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(o); })()`);
  if (!d) { console.log('no still for', file); return false; } writeFileSync(file, Buffer.from(d, 'base64')); return true; };
