/* node scripts/qa/panel-census.mjs [--out <file>] [--diff <baseline.json>] [--shots <dir>] — THE PANEL CENSUS (2026-12-06).

   WHY (Andrew 12-06: "no user complains about the tabs … its more about the panel itself being so dense and confusing"):
   the easy-StarNet plan rebuilds each panel to one standard (docs/MASTER_PLAN_EASY_STARNET_2026-12-06.md, sections 4 and
   10). A standard nobody measures drifts, and the last time panels were measured it was by hand in a browser pane, which
   mis-read three of them. This is the measurement, by machine, the same way every time:

     an isolated seeded station (its own scratch profile, never the Commander's) in real headless Chromium at 1280 x 832,
     every place in frontend/app/places.js opened through its OWN door (Places.open, the one the agent's station.show
     uses), and for each one, read off the page as it is drawn:
       screens       how many window-heights the panel's main scroller holds (1 = it fits)
       words         visible words in the window
       controls      visible buttons / fields / links, and how many of them are really on the first screen
       folds         folds in the window, and NESTED folds (a fold inside a fold: the plan's rule 3 forbids them)
       ids, labels   every element id and every control label (the "nothing lost" diff reads these)
       offWords      words the plan's section 8 replaces, counted (informational until each panel is rebuilt)

   It measures the FIRST-RUN state: a fresh seeded station has little data, so a panel that fits here can still scroll on
   a busy station. That is the state a new user meets, which is who the plan is for.

   --out   write the census JSON there (default: print a table only)
   --diff  compare against an earlier census: per place, ids and control labels that were there and are gone
   --shots save one PNG per place into that folder (absolute path)
   --fixture rewrite the pinned numbers (test/fixtures/panel-census.json), keeping its list of panels that meet the standard
   Also exported (runCensus) for test/panel-census.e2e.test.mjs. Never touches a real profile; spends nothing. */
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve, isAbsolute, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { HOME_ONLY, findChrome, connectCDP, evalJS, collectDiagnostics, capture, sleep } from '../lib/cdp.mjs';
import { materializeSeedWorkspace, bootSeededSidecar, waitUp, waitDevReady } from '../lib/seed.mjs';

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const Places = require(join(HERE, '..', '..', 'frontend', 'app', 'places.js'));

export const VIEW = Object.freeze({ width: 1280, height: 832 });
// places that are not a window: BUILD MODE is the full-screen builder, NEEDS YOU heads the SESSIONS rail
export const NOT_A_WINDOW = Object.freeze(['build-mode', 'needs-you']);
/* the words section 8 of the plan replaces, by the word that replaces them. Counted on screen, whole words, any case.
   Two picks are Andrew's to overrule (schedule, chat), so this is a COUNT, not yet a rule. */
export const OFF_WORDS = Object.freeze({
  app: ['connector', 'connectors', 'service', 'services', 'platform', 'platforms', 'mcp'],
  skill: ['procedure', 'procedures'],
  tool: ['ability', 'abilities'],
  schedule: ['routine', 'routines'],
  'away work': ['autonomy', 'initiative'],
  'finished work': ['deliverable', 'deliverables'],
  chat: ['session', 'sessions', 'conversation', 'conversations']
});

const freePort = () => new Promise((res, rej) => {
  const s = createServer(); s.once('error', rej);
  s.listen(0, '127.0.0.1', () => { const a = s.address(); s.close(e => e ? rej(e) : res(a.port)); });
});
const stopChild = child => new Promise(done => {
  if (!child || child.exitCode != null) { done(); return; }
  const timer = setTimeout(done, 6000);
  child.once('exit', () => { clearTimeout(timer); done(); });
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => { try { child.kill('SIGKILL'); } catch {} });
    else child.kill('SIGKILL');
  } catch (_) { clearTimeout(timer); done(); }
});

/* ---- in the page ---- (each function is sent as source: keep them self-contained) */

// the window in front: the visible .term with the highest z-index (Places.open raises what it opens)
function pageTop() {
  const wins = [...document.querySelectorAll('.term')].filter(w => w.isConnected && !w.hidden && getComputedStyle(w).display !== 'none' && w.getBoundingClientRect().height > 40);
  wins.sort((a, b) => (parseInt(b.style.zIndex, 10) || 0) - (parseInt(a.style.zIndex, 10) || 0));
  return wins[0] || null;
}

// one number that stops changing when the window has finished painting its first state
function pageSettle(getTop) {
  const w = getTop();
  if (!w) return -1;
  let h = w.scrollHeight;
  for (const el of w.querySelectorAll('*')) if (el.scrollHeight > el.clientHeight + 2) h += el.scrollHeight;
  return h * 7 + w.querySelectorAll('*').length;
}

function pageMeasure(getTop, offWords) {
  const w = getTop();
  if (!w) return null;
  const vis = el => { if (!el.isConnected) return false; const r = el.getClientRects(); if (!r.length) return false; const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const title = ((w.querySelector('.term-title') || {}).textContent || '').replace(/\s+/g, ' ').trim();
  const active = [...w.querySelectorAll('[aria-selected="true"]')].filter(vis).map(x => x.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const wr = w.getBoundingClientRect();

  // the main scroller: the largest visible box that scrolls up and down and really overflows
  let scroller = null, area = 0;
  for (const el of [w, ...w.querySelectorAll('*')]) {
    if (el.scrollHeight <= el.clientHeight + 2 || el.clientHeight < 60 || !vis(el)) continue;
    const oy = getComputedStyle(el).overflowY;
    if (oy !== 'auto' && oy !== 'scroll') continue;
    const a = el.clientWidth * el.clientHeight;
    if (a > area) { area = a; scroller = el; }
  }
  const screens = scroller ? Math.round(scroller.scrollHeight / scroller.clientHeight * 10) / 10 : 1;

  // words the Commander can read right now in this window (the title bar counts: it is on screen)
  const text = (w.innerText || '').replace(/\s+/g, ' ').trim();
  const words = text ? text.split(' ').length : 0;

  // controls
  const SEL = 'button, input, select, textarea, a[href], summary, [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="menuitem"]';
  const labelOf = el => {
    let s = el.getAttribute('aria-label') || '';
    if (!s && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) s = el.getAttribute('placeholder') || el.getAttribute('name') || el.id || '';
    if (!s && el.tagName === 'SELECT') s = el.getAttribute('name') || el.id || 'select';
    if (!s) s = el.textContent || '';
    return s.replace(/\s+/g, ' ').trim().replace(/\d+/g, '#').slice(0, 48);
  };
  const controls = [...w.querySelectorAll(SEL)].filter(vis);
  // really on the first screen: the point at its centre is the control itself (not scrolled away, not covered, inside the window)
  const onFirst = controls.filter(el => {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (x < wr.left || x > wr.right || y < wr.top || y > wr.bottom || x < 0 || y < 0 || x > innerWidth || y > innerHeight) return false;
    const hit = document.elementFromPoint(x, y);
    return !!hit && (el === hit || el.contains(hit) || hit.contains(el));
  });
  const labels = [...new Set(controls.map(el => el.tagName.toLowerCase() + ':' + labelOf(el)).filter(s => !/:$/.test(s)))].sort();

  // folds: <details>, and any toggle that says it expands something. NESTED = a fold that sits inside another fold's body.
  // only folds in the part of the window this place shows: a window keeps its other tabs in the page, switched off
  const shown = el => { for (let p = el; p && p !== w; p = p.parentElement) if (getComputedStyle(p).display === 'none') return false; return true; };
  const folds = [...w.querySelectorAll('details')].filter(shown);
  const toggles = [...w.querySelectorAll('[aria-expanded]')].filter(shown).filter(el => !el.closest('summary') && el.getAttribute('role') !== 'tab' && el.getAttribute('role') !== 'combobox');
  const inFold = el => { const d = el.parentElement && el.parentElement.closest('details'); return !!d && w.contains(d); };
  const nested = folds.filter(inFold).map(d => { const s = d.querySelector(':scope > summary'); return (d.className ? '.' + String(d.className).trim().split(/\s+/)[0] : 'details') + ':' + ((s && s.textContent) || '').replace(/\s+/g, ' ').trim().replace(/\d+/g, '#').slice(0, 40); });
  const nestedToggles = toggles.filter(inFold).length;

  const ids = [...new Set([...w.querySelectorAll('[id]')].map(el => el.id).filter(id => id && !/\d{4,}/.test(id)))].sort();

  const lower = ' ' + text.toLowerCase().replace(/[^a-z0-9]+/g, ' ') + ' ';
  const off = {}; let offTotal = 0;
  for (const keep of Object.keys(offWords)) {
    let n = 0;
    for (const word of offWords[keep]) n += lower.split(' ' + word + ' ').length - 1;
    if (n) { off[keep] = n; offTotal += n; }
  }
  return {
    title, active, win: [Math.round(wr.width), Math.round(wr.height)],
    screens, words, controls: controls.length, firstScreenControls: onFirst.length,
    folds: folds.length, toggles: toggles.length, nestedFolds: nested.length, nestedToggles, nested: nested.sort(),
    offWords: off, offWordsTotal: offTotal, ids, labels
  };
}

function pageCloseAll() {
  document.querySelectorAll('.term .term-x').forEach(b => { try { b.click(); } catch (_) {} });
  return true;
}
function pageOpenCount() {
  return [...document.querySelectorAll('.term')].filter(w => w.isConnected && !w.hidden && getComputedStyle(w).display !== 'none').length;
}

// TOP is passed as SOURCE (a function the page-side reader calls), everything else as JSON
const TOP = { src: pageTop.toString() };
const call = (fn, ...args) => '(' + fn.toString() + ')(' + args.map(a => a === TOP ? '(' + TOP.src + ')' : JSON.stringify(a)).join(', ') + ')';

/* Boot an isolated station, walk every place, return the census. Throws when the station cannot be reached;
   returns { skipped: true } when this box has no Chromium. */
export async function runCensus({ shots = '', log = () => {}, afterWalk } = {}) {
  let chromePath = null;
  try { chromePath = findChrome(); } catch (_) { chromePath = null; }
  if (!chromePath) return { skipped: true, reason: 'no Chromium installed' };

  const root = mkdtempSync(join(tmpdir(), 'starnet-panel-census-'));
  const iso = {};
  for (const [k, d] of [['APPDATA', 'appdata'], ['LOCALAPPDATA', 'localappdata'], ['USERPROFILE', 'home'], ['HOME', 'home'], ['HERMES_HOME', 'hermes'], ['XDG_DATA_HOME', 'xdg']]) { iso[k] = join(root, 'iso', d); mkdirSync(iso[k], { recursive: true }); }
  const workspace = join(root, 'workspace'), profile = join(root, 'profile');
  const appPort = await freePort(), cdpPort = await freePort();
  const base = 'http://127.0.0.1:' + appPort;
  materializeSeedWorkspace(workspace, 'test/model');
  // the model base points at a closed local port: nothing in this walk may reach a real provider
  // Measure ordinary first-run controls. A launch override intentionally locks and hides individual reach settings.
  const sidecar = bootSeededSidecar({ port: appPort, scratchDir: workspace, fullAccess: false, model: 'test/model', key: 'sk-or-v1-fake', env: Object.assign({ SKYNET_OPENROUTER_BASE: 'http://127.0.0.1:9/api/v1' }, iso) });
  const chrome = spawn(chromePath, ['--headless=new', ...HOME_ONLY, '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--no-proxy-server', '--hide-scrollbars', '--mute-audio',
    '--remote-debugging-port=' + cdpPort, '--window-size=' + VIEW.width + ',' + VIEW.height, '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });

  let cdp = null;
  const out = { view: VIEW, state: 'fresh seeded station (first run)', places: {}, exceptions: [] };
  try {
    if (!(await waitUp(base + '/'))) throw new Error('the isolated station did not start');
    cdp = await connectCDP(cdpPort);
    cdp.timeoutMs = 45000;
    await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
    const diagnostics = collectDiagnostics(cdp);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: VIEW.width, height: VIEW.height, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame = cb => setTimeout(() => cb(performance.now()), 60); window.cancelAnimationFrame = id => clearTimeout(id);' });
    await cdp.send('Page.navigate', { url: base + '/' });
    if (!(await waitDevReady(cdp, evalJS, { url: base + '/', tries: 60 }))) throw new Error('the page never reached the live station');
    out.viewport = await evalJS(cdp, '[innerWidth, innerHeight]');
    const agentId = await evalJS(cdp, `(() => { const a = App.agents(); const h = a.find(x => x.id === 'agent') || a[0]; return h ? h.id : ''; })()`);

    for (const place of Places.PLACES) {
      if (NOT_A_WINDOW.includes(place.id)) continue;
      // a clean screen first, so the window in front is this place and nothing left over
      await evalJS(cdp, call(pageCloseAll));
      for (let i = 0; i < 60 && (await evalJS(cdp, call(pageOpenCount))) > 0; i++) { await sleep(100); if (i % 10 === 9) await evalJS(cdp, call(pageCloseAll)); }
      let opened = null, err = '';
      try {
        opened = await evalJS(cdp, `Places.open(Places.get(${JSON.stringify(place.id)}), { ui: StationUI, build: typeof Build !== 'undefined' ? Build : null, app: App, market: typeof Marketplace !== 'undefined' ? Marketplace : null, agentId: ${JSON.stringify(agentId)} })`);
      } catch (e) { err = String((e && e.message) || e).slice(0, 200); }
      // settled = the same reading three times running (data fills in after the window opens)
      let last = -2, same = 0;
      for (let i = 0; i < 32 && same < 3; i++) { await sleep(250); const v = await evalJS(cdp, call(pageSettle, TOP)); if (v === last && v >= 0) same++; else { same = 0; last = v; } }
      const m = await evalJS(cdp, call(pageMeasure, TOP, OFF_WORDS));
      const row = Object.assign({ words_path: place.words, open: !!(opened && opened.open) && !!m, settled: same >= 3 }, m || {});
      if (err) row.error = err;
      out.places[place.id] = row;
      if (shots && m) { try { await capture(cdp, shots, place.id); } catch (_) {} }
      log(place.id.padEnd(22) + (row.open ? '' : ' NOT OPEN ') + (m ? ' screens ' + String(m.screens).padStart(4) + '  words ' + String(m.words).padStart(4) + '  controls ' + String(m.firstScreenControls).padStart(3) + '/' + String(m.controls).padEnd(3) + '  folds ' + m.folds + (m.nestedFolds ? '  NESTED ' + m.nestedFolds : '') : ' ' + err));
    }
    // Reuse the disposable browser for interaction checks after recording the baseline.
    if (afterWalk) {
      await evalJS(cdp, call(pageCloseAll));
      for (let i = 0; i < 60 && await evalJS(cdp, call(pageOpenCount)); i++) await sleep(100);
      await afterWalk(cdp, fn => evalJS(cdp, call(fn)));
    }
    out.exceptions = (diagnostics.exceptions || []).filter(e => !/favicon|ERR_ABORTED|net::ERR/i.test(String(e)));
  } finally {
    try { if (cdp) cdp.close(); } catch (_) {}
    await stopChild(chrome); await stopChild(sidecar);
    for (let i = 0; i < 5; i++) { try { rmSync(root, { recursive: true, force: true }); break; } catch (_) { await sleep(400); } }
  }
  return out;
}

/* the pinned form: the numbers only, one row per place (ids and labels stay out: they change with every word edit).
   `standard` = the places that have been rebuilt to the plan's panel standard; the test holds those to it for good. */
export const FIXTURE_KEYS = Object.freeze(['screens', 'words', 'controls', 'firstScreenControls', 'folds', 'nestedFolds', 'offWordsTotal']);
export function toFixture(census, standard = []) {
  const places = {};
  for (const id of Object.keys(census.places)) { const row = {}; for (const k of FIXTURE_KEYS) row[k] = census.places[id][k]; if (census.places[id].nested && census.places[id].nested.length) row.nested = [...new Set(census.places[id].nested)]; places[id] = row; }
  return { note: 'Pinned by scripts/qa/panel-census.mjs --fixture. Read by test/panel-census.e2e.test.mjs: a nested fold count may only shrink; a place listed in standard must fit one screen with no nested fold.', view: census.view, state: census.state, standard: standard.slice().sort(), places };
}

// what a later census lost against an earlier one: per place, ids and control labels that are gone
export function diffCensus(before, after) {
  const lost = {};
  for (const id of Object.keys(before.places || {})) {
    const b = before.places[id], a = (after.places || {})[id];
    if (!a) { lost[id] = { place: 'gone' }; continue; }
    const ids = (b.ids || []).filter(x => !(a.ids || []).includes(x));
    const labels = (b.labels || []).filter(x => !(a.labels || []).includes(x));
    if (ids.length || labels.length) lost[id] = { ids, labels };
  }
  return lost;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const arg = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : ''; };
  const outFile = arg('--out'), diffFile = arg('--diff'), shots = arg('--shots'), fixtureFile = arg('--fixture');
  if (shots && !isAbsolute(shots)) { console.error('--shots needs an absolute folder'); process.exit(2); }
  const census = await runCensus({ shots, log: s => console.log(s) });
  if (census.skipped) { console.log('panel-census: SKIPPED, ' + census.reason); process.exit(0); }
  const rows = Object.values(census.places);
  console.log('\n' + rows.length + ' places  |  not open: ' + rows.filter(r => !r.open).length + '  |  over one screen: ' + rows.filter(r => r.screens > 1).length +
    '  |  with a nested fold: ' + rows.filter(r => r.nestedFolds > 0).length + '  |  page exceptions: ' + census.exceptions.length);
  if (outFile) { mkdirSync(dirname(resolve(outFile)), { recursive: true }); writeFileSync(resolve(outFile), JSON.stringify(census, null, 1) + '\n'); console.log('wrote ' + resolve(outFile)); }
  if (fixtureFile) {
    let standard = [];
    try { standard = JSON.parse(readFileSync(resolve(fixtureFile), 'utf8')).standard || []; } catch (_) {}
    writeFileSync(resolve(fixtureFile), JSON.stringify(toFixture(census, standard), null, 1) + '\n');
    console.log('pinned ' + resolve(fixtureFile));
  }
  if (diffFile) {
    const lost = diffCensus(JSON.parse(readFileSync(resolve(diffFile), 'utf8')), census);
    const n = Object.keys(lost).length;
    console.log(n ? 'LOST against ' + diffFile + ':\n' + JSON.stringify(lost, null, 1) : 'nothing lost against ' + diffFile);
  }
  process.exit(0);
}
