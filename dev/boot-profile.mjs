// node dev/boot-profile.mjs <station url> <seconds> <out.json> [--gpu] [--click] [--override <dir>]
//
// WHERE DOES AN OPENING STATION SPEND ITS TIME? A read-only profile of a RUNNING station's page: this opens that station in
// headless Chrome and records its first seconds. Every request that is not GET/HEAD/OPTIONS is failed in the browser, so the
// page can change nothing on the station it reads. Measure a real station (a seed idles and hides every cost that grows with
// the floor, the crew and the save); its url is the port its sidecar listens on, e.g. http://127.0.0.1:8787/.
//   --gpu       use the machine's GPU (the desktop app does); without it every canvas is software and read-backs look free
//   --override  a folder holding frontend/app/<file>.js: those scripts are served from it, everything else from the station.
//               That is one candidate build of a file measured against real data, before any install.
// It prints when the game screen showed, every stall of 400 ms or more between frames, the long tasks, a 500 ms timeline of
// the known costs, the hot lines inside them, and each station bake with a hash of its pixels (two bakes with equal hashes
// painted the same floor). The out.json holds the profile's top functions.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findChrome, connectCDP, evalJS, sleep } from '../scripts/lib/cdp.mjs';

const url = process.argv[2], SECS = Number(process.argv[3] || 22), out = process.argv[4];
if (!(String(url || '').startsWith('http://') || String(url || '').startsWith('https://')) || !out) { console.error('usage: node dev/boot-profile.mjs <station url> <seconds> <out.json> [--gpu] [--click] [--override <dir>]'); process.exit(2); }
const CLICK = process.argv.includes('--click');
const CDP_PORT = 9733;
const profileDir = mkdtempSync(join(tmpdir(), 'boot-profile-chrome-'));
const chrome = spawn(findChrome(), ['--headless=new', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio',
  '--no-proxy-server', ...(process.argv.includes('--gpu') ? ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'] : []),
  '--remote-debugging-port=' + CDP_PORT, '--window-size=1920,1080', '--user-data-dir=' + profileDir, 'about:blank'], { stdio: 'ignore' });
let blocked = 0; const blockedSeen = {};
const OVERRIDE = process.argv.includes('--override') ? process.argv[process.argv.indexOf('--override') + 1] : '';
const overridden = {};
process.on('exit', () => { if (OVERRIDE) console.log('overridden scripts', JSON.stringify(overridden)); });

// runs in the page before any of its scripts: long tasks, the screen on show, and a timer around the calls under suspicion
function inPage() {
  window.__lt = []; window.__screens = []; window.__calls = []; window.__raf = [];
  (function tick() { if (window.__raf.length < 4000) window.__raf.push(Math.round(performance.now())); requestAnimationFrame(tick); })();
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lt.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ entryTypes: ['longtask'] }); } catch (e) {}
  setInterval(() => { try { const a = document.querySelector('.screen.active'); const id = a ? a.id : '?'; const L = window.__screens; if (!L.length || L[L.length - 1][1] !== id) L.push([Math.round(performance.now()), id]); } catch (e) {} }, 250);
  const stackOf = (n) => String(new Error().stack).split('\n').slice(3, 3 + n).map(l => l.trim().replace(/https?:\/\/[^/]+\//, '').replace(/^at /, '')).join(' < ');
  const wrap = (obj, name, label, extra) => {
    const o = obj[name];
    obj[name] = function () {
      const t = performance.now();
      let result;
      try { result = o.apply(this, arguments); return result; }
      finally {
        const rec = Object.assign({ fn: label, at: Math.round(t), ms: Math.round(performance.now() - t), stack: stackOf(7) }, extra ? extra(arguments) : null);
        // a bake's pixels, hashed after the clock stopped: two bakes with the same hashes painted the same floor
        if (label === 'bake' && result) try {
          const hash = (cv) => { if (!cv) return 'none'; const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let h = 2166136261; for (let i = 0; i < d.length; i += 1) { h ^= d[i]; h = Math.imul(h, 16777619); } return (h >>> 0).toString(16) + '/' + cv.width + 'x' + cv.height; };
          rec.size += ' base=' + hash(result.baseCv) + ' light=' + hash(result.lightCv) + ' interior=' + hash(result.interiorCv) + ' occluders=' + (result.doorOccluders || []).length + ' nav=' + (result.navLights || []).length + ' fixtures=' + (result.wallFixtures || []).length + ' lamps=' + (result.lamps || []).length + ' flickers=' + (result.flickers || []).length;
        } catch (e) { rec.size += ' hash-error ' + e; }
        window.__calls.push(rec);
      }
    };
  };
  let hookedBake = false, hookedApp = false;
  (function hook() {
    try {
      if (!hookedBake && typeof StationBake !== 'undefined') { hookedBake = true; wrap(StationBake, 'bake', 'bake', a => ({ size: a[0] && (a[0].W + 'x' + a[0].H) + ' textures=' + (typeof IndustrialTextures !== 'undefined' && IndustrialTextures.enabled()) + ' font=' + document.fonts.check("16px 'VT323'", 'Station') + ' props=' + (typeof PropRemaster !== 'undefined' && PropRemaster.revision) })); }
      if (!hookedApp && typeof App !== 'undefined' && App.persist) { hookedApp = true; wrap(App, 'persist', 'persist'); if (App.refreshRail) wrap(App, 'refreshRail', 'refreshRail'); }
    } catch (e) { window.__calls.push({ fn: 'hook-error', stack: String(e) }); }
    if (!(hookedBake && hookedApp)) setTimeout(hook, 0);
  })();
}

try {
  const cdp = await connectCDP(CDP_PORT);
  cdp.timeoutMs = 120000;
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  cdp.on('Fetch.requestPaused', (p) => {
    const m = String(p.request.method || 'GET').toUpperCase();
    const pathname = new URL(p.request.url).pathname;
    // --override <dir>: a script the page asks for is answered from <dir> when it holds that path (a candidate build of
    // that one file, run against this station's real data); the station still serves everything else
    const local = OVERRIDE && m === 'GET' && /\.js$/.test(pathname) ? join(OVERRIDE, 'frontend', pathname) : '';
    if (local && existsSync(local)) { overridden[pathname] = (overridden[pathname] || 0) + 1; cdp.send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'text/javascript; charset=utf-8' }, { name: 'Cache-Control', value: 'no-store' }], body: readFileSync(local).toString('base64') }).catch(() => {}); }
    else if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') cdp.send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {});
    else { blocked++; const k = m + ' ' + new URL(p.request.url).pathname; blockedSeen[k] = (blockedSeen[k] || 0) + 1; cdp.send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' }).catch(() => {}); }
  });
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + inPage.toString() + ')();' });
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 1000 });
  await cdp.send('Profiler.start');
  const t0 = Date.now();
  await cdp.send('Page.navigate', { url });
  if (CLICK) {
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      const s = await evalJS(cdp, `(() => { const a = document.querySelector('.screen.active'); return a ? a.id : ''; })()`).catch(() => '');
      if (s && s !== 'screen-boot' && s !== 'screen-game') {
        await evalJS(cdp, `(() => { const a = document.querySelector('.screen.active'); const t = a.querySelector('button, [data-start], .splash') || a; const r = t.getBoundingClientRect(); for (const ty of ['pointerdown','mousedown','pointerup','mouseup','click']) t.dispatchEvent(new MouseEvent(ty, { bubbles: true, clientX: r.left + r.width/2, clientY: r.top + r.height/2 })); return a.id + ' -> ' + (t.id || t.className || t.tagName); })()`).then(v => console.log('clicked', v)).catch(e => console.log('click failed', String(e).slice(0, 120)));
        break;
      }
      if (s === 'screen-game') break;
    }
  }
  while (Date.now() - t0 < SECS * 1000) await sleep(500);
  const prof = (await cdp.send('Profiler.stop')).profile;
  const page = await evalJS(cdp, `(() => ({ raf: window.__raf, calls: window.__calls, lt: window.__lt, screens: window.__screens, now: Math.round(performance.now()),
    gl: (() => { try { const g = document.createElement('canvas').getContext('webgl'); const e = g.getExtension('WEBGL_debug_renderer_info'); return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'no ext'; } catch (e) { return 'err ' + e; } })(),
    stage: (() => { try { const c = document.getElementById('stage'); return c.width + 'x' + c.height; } catch (e) { return ''; } })(),
    propViews: document.documentElement.dataset.propRasterViews || 'not done', propPixels: document.documentElement.dataset.propRasterPixels || '', chatRows: (document.getElementById('chat-log') || {children:[]}).children.length,
    agents: (typeof App !== 'undefined' && App.agents) ? App.agents().length : null,
    sessions: (typeof Workstreams !== 'undefined' && Workstreams.list) ? Workstreams.list().length : null,
    saveBytes: (() => { try { let n = 0; for (let i = 0; i < localStorage.length; i++) n += (localStorage.getItem(localStorage.key(i)) || '').length; return n; } catch (e) { return -1; } })() }))()`).catch(e => ({ error: String(e) }));
  const nodes = new Map(prof.nodes.map(n => [n.id, n]));
  const dts = prof.timeDeltas || []; const selfUs = new Map();
  (prof.samples || []).forEach((id, i) => selfUs.set(id, (selfUs.get(id) || 0) + (dts[i] || 0)));
  const key = n => (n.callFrame.functionName || '(anon)') + ' ' + (n.callFrame.url || '').split('/').slice(-1)[0] + ':' + (n.callFrame.lineNumber + 1);
  const self = {}, incl = {};
  const walk = (id, stack) => {
    const n = nodes.get(id); const k = key(n); const s = selfUs.get(id) || 0;
    self[k] = (self[k] || 0) + s;
    let tot = s; const fresh = !stack.has(k); if (fresh) stack.add(k);
    for (const c of (n.children || [])) tot += walk(c, stack);
    if (fresh) { stack.delete(k); incl[k] = (incl[k] || 0) + tot; }
    return tot;
  };
  walk(prof.nodes[0].id, new Set());
  // a timeline: which known cost each 500 ms of the profile went to
  const parent = new Map(); for (const n of prof.nodes) for (const c of (n.children || [])) parent.set(c, n.id);
  const CATS = [['prepare propremaster', 'propPrepare'], ['bake stationbake', 'bake'], ['persist app.js', 'persist'], ['renderRail app.js', 'rail'], ['renderHistory chat.js', 'history'], ['drawScene world.js', 'draw'], ['(garbage collector)', 'gc'], ['(idle)', 'idle'], ['(program)', 'program']];
  const catOf = new Map();
  const cat = (id) => { if (catOf.has(id)) return catOf.get(id); let cur = id, found = null, chain = []; while (cur != null) { const k = key(nodes.get(cur)); chain.push(k); for (const [needle, label] of CATS) if (k.indexOf(needle) === 0) found = label; cur = parent.get(cur); } const c = found || ('other:' + (chain[chain.length - 2] || chain[0])); catOf.set(id, c); return c; };
  const buckets = []; let t = 0;
  (prof.samples || []).forEach((id, i) => { t += (dts[i] || 0); const b = Math.floor(t / 500000); (buckets[b] = buckets[b] || {})[cat(id)] = ((buckets[b] || {})[cat(id)] || 0) + (dts[i] || 0); });
  const timeline = buckets.map((b, i) => (i * 0.5).toFixed(1) + 's ' + Object.entries(b || {}).filter(e => e[1] > 25000).sort((a, c) => c[1] - a[1]).map(e => e[0] + '=' + Math.round(e[1] / 1000)).join(' '));
  // hot lines inside the functions that matter (the profiler's per-line ticks)
  const lineTicks = {};
  for (const n of prof.nodes) { const k = key(n); if (!/^(prepare propremaster|put stationbake|wallPatch industrialtextures|write save.js|fitRailAgentLine app.js)/.test(k)) continue; for (const p of (n.positionTicks || [])) { const lk = k.split(' ')[0] + ' line ' + p.line; lineTicks[lk] = (lineTicks[lk] || 0) + p.ticks; } }
  const hotLines = Object.entries(lineTicks).sort((a, b) => b[1] - a[1]).slice(0, 24);
  const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => [Math.round(v / 1000), k]);
  const result = { timeline, url, seconds: SECS, blocked, blockedSeen, page, selfTop: top(self, 40), inclTop: top(incl, 90) };
  writeFileSync(out, JSON.stringify(result, null, 1));
  const lt = (page.lt || []).filter(x => x[1] >= 200);
  // WHEN DOES THE PAGE ANSWER? frames flow = the main thread is free and the GPU keeps up. "responsive" is the first frame
  // from which the next 30 all arrive within 150 ms of the one before.
  {
    const raf = page.raf || [], gaps = raf.map((t, i) => i ? t - raf[i - 1] : 0);
    let responsive = null; for (let i = 1; i + 30 < raf.length; i++) { let ok = true; for (let j = i + 1; j <= i + 30; j++) if (gaps[j] > 150) { ok = false; break; } if (ok) { responsive = raf[i]; break; } }
    const game = (page.screens || []).find(s => s[1] === 'screen-game');
    const after = raf.filter(t => responsive != null && t >= responsive), late = after.map((t, i) => i ? t - after[i - 1] : 0);
    const stalls = gaps.map((g, i) => [raf[i - 1], g]).filter(x => x[1] >= 400);
    const g = (k) => { const x = incl[Object.keys(incl).find(n => n.indexOf(k) === 0)]; return x ? Math.round(x / 1000) : 0; };
    result.summary = { gameScreenAt: game ? game[0] : null, responsiveAt: responsive, stalls400: stalls, worstGapAfterResponsive: Math.max(0, ...late), frames: raf.length,
      busyMs: g('(root)') - g('(idle)'), bake: g('bake stationbake'), prepare: g('prepare propremaster'), portraits: g('source.onload agentportraits'), probe: g('prepareProbeBatch'), persist: g('persist app.js') };
    writeFileSync(out, JSON.stringify(result, null, 1));
    console.log('SUMMARY ' + JSON.stringify(result.summary));
  }
  console.log('screens', JSON.stringify(page.screens));
  console.log('gl', page.gl, 'stage', page.stage, 'propViews', page.propViews, 'propPixels', page.propPixels);
  console.log('agents', page.agents, 'sessions', page.sessions, 'chatRows', page.chatRows, 'localStorage chars', page.saveBytes, 'blocked writes', blocked);
  console.log('long tasks >=200ms [startMs,durMs]:', JSON.stringify(lt));
  console.log('longest', Math.max(0, ...(page.lt || []).map(x => x[1])), 'ms; total in long tasks', (page.lt || []).reduce((a, x) => a + x[1], 0), 'ms');
  console.log('TIMELINE (ms per 500 ms window):'); for (const line of timeline) console.log('  ' + line);
  console.log('HOT LINES (ticks ~ ms):'); for (const h of hotLines) console.log('  ' + h[1] + '  ' + h[0]);
  const calls = page.calls || [];
  for (const c of calls) if (c.fn === 'bake' || c.fn === 'hook-error' || c.ms >= 40) console.log('CALL ' + c.fn + ' at ' + c.at + ' took ' + c.ms + ' ms ' + (c.size || '') + '\n      ' + c.stack);
  for (const f of ['bake', 'persist', 'refreshRail']) { const L = calls.filter(c => c.fn === f); console.log(f + ': ' + L.length + ' calls, ' + L.reduce((a, c) => a + c.ms, 0) + ' ms total'); }
} catch (e) { console.error('FAILED', e && e.stack || e); process.exitCode = 1; }
finally { try { chrome.kill(); } catch {} await sleep(800); try { rmSync(profileDir, { recursive: true, force: true }); } catch {} }
