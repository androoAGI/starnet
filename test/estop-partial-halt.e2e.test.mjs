/* node test/estop-partial-halt.e2e.test.mjs — the agent's E-STOP on a PARTLY halted station, end to end in real Chromium
   (support intake 2026-12-04, v0.15.5).

   The customer's path: an E-STOP (the tray's Pause Automation or a tray Quit) halts routines, the night shift, goal loops and
   the overseer. ROUTINES › ▶ TURN SCHEDULING ON then lifts ONLY the routines halt (POST /api/cron/arm is the resume signal),
   so GET /api/halt still says halted:true while 13 routines fire. On v0.15.5 the agent read station.settings autonomy as
   {halt:{halted:true}} and its station.control estop.engage answered "already halted" without stopping anything.

   This drives that path for real: the seeded station, the real ROUTINES window button, a MOCK lead that reads the halt and
   presses the E-STOP through the real tools, then holds the result to the server's own routes and the window the Commander
   sees. Isolated like station-control-gaps.e2e (scratch APPDATA/LOCALAPPDATA/USERPROFILE/HOME/HERMES_HOME, fresh Chrome
   profile, OS-picked ports, a local mock model). Skips LOUDLY with no Chromium. In test:http. */
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import http from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { HOME_ONLY, findChrome, connectCDP, evalJS, collectDiagnostics, sleep } from '../scripts/lib/cdp.mjs';
import { materializeSeedWorkspace, bootSeededSidecar, waitUp, waitDevReady } from '../scripts/lib/seed.mjs';
const require = createRequire(import.meta.url);
const { bootToken } = require('./_httpToken.js');

let chromePath = null;
try { chromePath = findChrome(); } catch (_) { chromePath = null; }
if (!chromePath) { console.log('estop-partial-halt.e2e: SKIPPED — no Chromium installed (this box cannot run the live page)'); process.exit(0); }

const failures = [];
const check = (name, ok, detail = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' :: ' + detail : '')); if (!ok) failures.push(name); };
const freePort = () => new Promise((resolve, reject) => {
  const server = createServer(); server.once('error', reject);
  server.listen(0, '127.0.0.1', () => { const a = server.address(); server.close(e => e ? reject(e) : resolve(a.port)); });
});
const stopChild = (child) => new Promise(resolve => {
  if (!child || child.exitCode != null) { resolve(); return; }
  const timer = setTimeout(resolve, 6000);
  child.once('exit', () => { clearTimeout(timer); resolve(); });
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => { try { child.kill('SIGKILL'); } catch {} });
    else child.kill('SIGKILL');
  } catch (_) { clearTimeout(timer); resolve(); }
});

const MARK = 'ESTOP-PARTIAL-E2E';
// the mock lead: a request whose LATEST user message carries MARK plays mock.script one call per turn (counting the tool
// results after that message), and every request records the results so far — the E-STOP may end the run before a reply
function startMock() {
  const mock = { script: [], results: [] };
  const server = http.createServer((req, res) => {
    if (req.url.indexOf('/models') >= 0) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'test/model', context_length: 64000, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] }] }));
    }
    if (req.url.indexOf('/chat/completions') < 0) { res.writeHead(404); return res.end(); }
    let body = ''; req.on('data', d => { body += d; }); req.on('end', () => {
      let p = {}; try { p = JSON.parse(body); } catch (_) {}
      const msgs = p.messages || [];
      let lastUser = -1; for (let k = msgs.length - 1; k >= 0; k--) if (msgs[k] && msgs[k].role === 'user') { lastUser = k; break; }
      const mine = lastUser >= 0 && JSON.stringify(msgs[lastUser].content || '').indexOf(MARK) >= 0 && (p.tools || []).length > 0;
      const answered = msgs.slice(lastUser + 1).filter(m => m && m.role === 'tool');
      if (mine) mock.results = answered.map(m => typeof m.content === 'string' ? m.content : JSON.stringify(m.content));
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      const send = o => res.write('data: ' + JSON.stringify(o) + '\n\n');
      if (mine && answered.length < mock.script.length) {
        const c = mock.script[answered.length];
        send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_' + answered.length, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } }] } }] });
        send({ choices: [{ finish_reason: 'tool_calls', delta: {} }], usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 } });
      } else {
        send({ choices: [{ delta: { content: 'Done.' } }] });
        send({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 } });
      }
      res.write('data: [DONE]\n\n'); res.end();
    });
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => { mock.server = server; mock.base = 'http://127.0.0.1:' + server.address().port + '/api/v1'; r(mock); }));
}
const api = async (base, token, method, path, body) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-StarNet-Token': token, Origin: base }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch (_) {}
  return { status: r.status, json: j };
};
const parts = h => h && h.subsystems ? Object.fromEntries(Object.entries(h.subsystems).map(([k, v]) => [k, v && v.halted])) : null;

const root = mkdtempSync(join(tmpdir(), 'starnet-estop-partial-e2e-'));
const iso = {};
for (const [k, d] of [['APPDATA', 'appdata'], ['LOCALAPPDATA', 'localappdata'], ['USERPROFILE', 'home'], ['HOME', 'home'], ['HERMES_HOME', 'hermes']]) { iso[k] = join(root, 'iso', d); mkdirSync(iso[k], { recursive: true }); }
const workspace = join(root, 'workspace'), profile = join(root, 'profile');
const mock = await startMock();
const appPort = await freePort(), cdpPort = await freePort();
const base = 'http://127.0.0.1:' + appPort;
materializeSeedWorkspace(workspace, 'test/model');
const sidecar = bootSeededSidecar({ port: appPort, scratchDir: workspace, model: 'test/model', key: 'sk-or-v1-fake', env: Object.assign({ SKYNET_OPENROUTER_BASE: mock.base, SKYNET_CRON_TICK_MS: '300' }, iso) });
const chrome = spawn(chromePath, ['--headless=new', ...HOME_ONLY, '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--no-proxy-server', '--hide-scrollbars', '--mute-audio',
  '--remote-debugging-port=' + cdpPort, '--window-size=1440,900', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });

// the ROUTINES window's scheduling line, as the Commander reads it
const GATE = `(() => { const b = document.getElementById('rt-arm'); const k = b && b.closest('.brief-block'); return { banner: k ? (k.querySelector('.brief-k') || {}).textContent : '', button: b ? b.textContent : '', arm: b ? b.getAttribute('data-arm') : null }; })()`;
const waitGate = async (want) => {
  let g = null;
  for (let i = 0; i < 60; i++) { g = await evalJS(cdp, GATE); if (g && want(g)) return g; await sleep(250); }
  return g;
};
let cdp = null;
try {
  check('isolated seeded sidecar starts', await waitUp(base + '/'));
  const token = await bootToken(base, base);
  cdp = await connectCDP(cdpPort);
  cdp.timeoutMs = 45000;
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
  const diagnostics = collectDiagnostics(cdp);
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame = cb => setTimeout(() => cb(performance.now()), 60); window.cancelAnimationFrame = id => clearTimeout(id);' });
  await cdp.send('Page.navigate', { url: base + '/' });
  check('the real page reaches the live station', await waitDevReady(cdp, evalJS, { url: base + '/', tries: 60 }));

  // ---- the customer's state: routines on, an E-STOP, then ROUTINES › TURN SCHEDULING ON ----
  await api(base, token, 'POST', '/api/cron/arm', { enabled: true });
  // Hold the widget's real pre-pause response until Routines opens. A fresh
  // read must not join this older poll, even when the poll succeeds.
  const pending = await evalJS(cdp, `new Promise((resolve, reject) => {
    const read = (path, options) => Harness.api.get(path, options);
    QuerySpine._setGetForTest(async (path, options) => {
      if (path !== '/api/cron') return read(path, options);
      QuerySpine._setGetForTest(read);
      const before = await read(path, options);
      await new Promise(release => {
        window.finishOldCron = release;
        resolve(before.enabled && !before.halted && QuerySpine.state('cron').pending);
      });
      return before;
    });
    window.oldCron = QuerySpine.invalidate('cron', { refresh: true });
    window.oldCron.catch(reject);
  })`);
  check('the earlier read is in flight with scheduling on', pending);
  const stop = await api(base, token, 'POST', '/api/halt', {});   // the route the tray's Pause Automation and a tray Quit post
  check('setup: the E-STOP halts all four parts', JSON.stringify(parts(stop.json && stop.json.state)) === JSON.stringify({ cron: true, nightshift: true, loops: true, overseer: true }), JSON.stringify(stop.json && stop.json.state));
  await evalJS(cdp, `(() => { StationUI.openTerm('routines'); return true; })()`);
  await evalJS(cdp, `(async () => { window.finishOldCron(); await window.oldCron; return true; })()`);
  const stopped = await waitGate(g => /SCHEDULING IS STOPPED/.test(g.banner || ''));
  check('ROUTINES: the window says SCHEDULING IS STOPPED (E-STOP) with ▶ TURN SCHEDULING ON', !!stopped && /SCHEDULING IS STOPPED/.test(stopped.banner) && stopped.arm === '1', JSON.stringify(stopped));
  await evalJS(cdp, `(() => { document.getElementById('rt-arm').click(); return true; })()`);
  let cron = null, halt = null;
  for (let i = 0; i < 40; i++) { cron = (await api(base, token, 'GET', '/api/cron')).json; if (cron && cron.enabled === true && cron.halted === false) break; await sleep(250); }
  halt = (await api(base, token, 'GET', '/api/halt')).json;
  check('the customer\'s state: routines armed and not halted, while the station still reads halted', cron && cron.enabled === true && cron.halted === false && halt && halt.halted === true && halt.subsystems.cron.halted === false,
    JSON.stringify({ cron: cron && { enabled: cron.enabled, halted: cron.halted }, halt: parts(halt), halted: halt && halt.halted }));
  check('the halt snapshot distinguishes a partial automation pause', halt && halt.automationHalt === 'partial');
  const recoveryShows = async (label, tip) => {
    await evalJS(cdp, "window.dispatchEvent(new Event('focus')); true");
    for (let i = 0; i < 40; i++) {
      const view = await evalJS(cdp, "(() => { const b = document.getElementById('automation-resume'); return b && !b.hidden && { text: b.textContent, tip: b.getAttribute('data-tip') }; })()");
      if (view && view.text === label && tip.test(view.tip)) return true;
      await sleep(250);
    }
    return false;
  };
  check('top bar distinguishes a partial stop and names routines outside the pause',
    await recoveryShows('RESUME PAUSED (2/3)', /not paused by E-STOP: routines/i));
  const t0 = cron && cron.health && cron.health.lastTickAt || 0;
  await sleep(900);
  const ticking = (await api(base, token, 'GET', '/api/cron')).json;
  check('and the routines timer is really ticking', !!(ticking && ticking.health && ticking.health.lastTickAt > t0), JSON.stringify(ticking && ticking.health && ticking.health.lastTickAt) + ' > ' + t0);

  // ---- the agent reads the halt, then presses the E-STOP, through the real tools ----
  mock.script = [
    { name: 'tool_search', args: { query: 'station settings emergency stop' } },          // 0
    { name: 'station_settings', args: { section: 'autonomy' } },                          // 1
    { name: 'station_control', args: { action: 'estop.engage', args: {} } }               // 2
  ];
  const res = await fetch(base + '/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-StarNet-Token': token, Origin: base },
    body: JSON.stringify({ key: 'sk-or-v1-fake', model: 'test/model', agentId: 'agent', isTask: true, messages: [{ role: 'user', content: MARK + ' my routines are still running, check the halt and hit the E-STOP' }] }) });
  await res.text();
  const R = mock.results;
  check('the lead received every tool result', R.length === mock.script.length, R.length + ' of ' + mock.script.length);
  let read = null; try { read = JSON.parse(R[1] || 'null'); } catch (_) { read = null; }
  const hr = read && read.halt;
  check('station.settings autonomy: the halt read says it is only PARTLY halted and that routines are not held', !!hr && hr.halted === true && hr.allHalted === false && Array.isArray(hr.notHalted) && hr.notHalted.indexOf('cron') >= 0,
    JSON.stringify(hr) + ' cron=' + JSON.stringify(read && read.cron));
  check('estop.engage: it ENGAGES (never "already halted" over live routines)', /^{"done":"estop.engage"/.test(R[2] || '') && /"engaging":true/.test(R[2]) && !/alreadyHalted/.test(R[2]), (R[2] || '').slice(0, 220));

  // ---- held to what the station really shows ----
  let after = null;
  for (let i = 0; i < 40; i++) { after = (await api(base, token, 'GET', '/api/halt')).json; if (after && after.subsystems && after.subsystems.cron.halted === true) break; await sleep(250); }
  check('server: the E-STOP stood routines down again (cron, night shift and loops all halted)', !!after && after.subsystems.cron.halted === true && after.subsystems.nightshift.halted === true && after.subsystems.loops.halted === true, JSON.stringify(parts(after)));
  const cronAfter = (await api(base, token, 'GET', '/api/cron')).json;
  check('snapshot and top bar return to a full automation stop', after && after.automationHalt === 'full' &&
    await recoveryShows('RESUME AUTOMATION', /routines, autonomy, loops/));
  check('server: /api/cron reports halted, with the Commander\'s arm intent kept', cronAfter && cronAfter.halted === true && cronAfter.enabled === true, JSON.stringify(cronAfter && { enabled: cronAfter.enabled, halted: cronAfter.halted }));
  const t1 = cronAfter && cronAfter.health && cronAfter.health.lastTickAt || 0;
  await sleep(900);
  const frozen = (await api(base, token, 'GET', '/api/cron')).json;
  check('server: the routines timer stopped ticking', !!frozen && (frozen.health && frozen.health.lastTickAt || 0) === t1, JSON.stringify(frozen && frozen.health && frozen.health.lastTickAt) + ' vs ' + t1);
  await evalJS(cdp, `(() => { StationUI.closeTerm('automation'); StationUI.openTerm('routines'); return true; })()`);
  const again = await waitGate(g => /SCHEDULING IS STOPPED/.test(g.banner || ''));
  check('ROUTINES: the window says SCHEDULING IS STOPPED (E-STOP) again', !!again && /SCHEDULING IS STOPPED/.test(again.banner), JSON.stringify(again));
  const errs = (diagnostics.exceptions || []).filter(e => !/favicon|ERR_ABORTED|net::ERR/i.test(String(e)));
  check('no uncaught page exceptions', errs.length === 0, errs.slice(0, 3).join(' | '));
} catch (e) {
  check('the e2e ran to the end', false, (e && e.stack) || String(e));
} finally {
  try { if (cdp) cdp.close(); } catch (_) {}
  await stopChild(chrome); await stopChild(sidecar);
  try { mock.server.close(); } catch (_) {}
  try { rmSync(root, { recursive: true, force: true }); } catch (_) {}
}
if (failures.length) { console.log('estop-partial-halt.e2e: ' + failures.length + ' FAILED'); process.exit(1); }
console.log('estop-partial-halt.e2e: ALL PASS');
