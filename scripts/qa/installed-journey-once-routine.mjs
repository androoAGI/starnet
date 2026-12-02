#!/usr/bin/env node
/* scripts/qa/installed-journey-once-routine.mjs — Operation 1.0, first installed proof.
 *
 * THE JOURNEY (qa/bugs c2a6c3c8, "an ONCE routine appeared to save and was absent from Active Routines"):
 *   1. a station with one INBOX line that fires at an agent (the fixture)
 *   2. through the INBOX panel: ADD A SCHEDULE, ONCE, a fixed task, tomorrow 9:00 AM, SAVE SCHEDULE
 *   3. the save's acknowledgement is lost on the wire AFTER the station durably saved it
 *   4. only the recovery the screen offers is followed
 *   5. the app is closed and reopened
 *   6. the routines are counted and their settings read back three ways: the AUTOMATION list (UI), GET /api/cron
 *      (asked from inside the page) and cron.jobs.json on disk
 *   EXPECTED: exactly one routine with the requested settings.
 *
 * TWO MODES, ONE JOURNEY:
 *   --mode=installed    the INSTALLED app on a disposable GitHub-hosted Windows VM (refuses anywhere else: the app is
 *                       single-instance and its installer stops a running StarNet). Installs the given installer
 *                       silently, records its name / SHA-256 / signature, attaches to the WebView2 CDP port.
 *   --mode=dev-station  a DRY RUN of this driver against a seeded dev sidecar it boots itself (isolated OS data,
 *                       scratch workspace, headless Chrome). It proves the DRIVER, never an installer: its receipt
 *                       says evidenceClass "dry-run-dev-station" and must not be reported as installed evidence.
 *
 * WHAT A PASS MEANS: the receipt process works and the build's current path keeps exactly one routine. The customer's
 * original disappearance (Windows 11, v0.10.12, September) was never reproduced, so a pass does not name its cause and
 * does not show the reporter recovered.
 *
 * VERDICTS: PASS (expected outcome observed), FAIL (the build did something else: the receipt says what), INVALID (the
 * driver could not deliver the input, e.g. the acknowledgement was never interrupted: nothing is concluded).
 *
 * HOUSE PATTERN: the judging core is pure and exported (test/installed-journey-once-routine.test.js); process control
 * for the installed app is scripts/qa/packaged-lifecycle.mjs's own Windows drivers; CDP is scripts/lib/cdp.mjs.
 * NO NEW DEPS: node built-ins only (Node 22: global fetch + WebSocket).
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const RECEIPT_SCHEMA = 'starnet.installed-journey-receipt.v1';
export const JOURNEY = 'once-routine-lost-acknowledgement';
export const BUG = 'c2a6c3c8';
export const APP_IDENTIFIER = 'ai.skynet.harness';
export const STORE_FILE = 'cron.jobs.json';
// The fixed input. The date is a rule, not a literal, so the same input is in the future on every build it is run on.
export const INPUT = Object.freeze({
  prompt: 'OP10 ONCE SHAKEDOWN c2a6c3c8 read the station log and report one line',
  cadence: 'once',
  date: 'tomorrow (the second entry of the date list)',
  time: '9:00 AM',
  agentId: 'agent',
  blueprints: ['front_desk', 'research_line'],
});
export const EXPECTED = 'Exactly one routine with the requested settings (task, ONCE at the picked time, fires at the picked agent, starts its line), in the AUTOMATION list, in GET /api/cron and in cron.jobs.json, after the app was closed and reopened.';
export const LIMITS = Object.freeze([
  'The customer report (Windows 11, v0.10.12) was never reproduced. A pass proves this receipt process and the current path on this build; it does not name the cause of the report.',
  'Only a retest by the reporter shows the reporter recovered.',
  'The routine is never fired: no model call is made, so this does not prove a routine runs.',
]);

/* ─────────────────────────────── PURE CORE ─────────────────────────────── */

/** The rows / jobs that are THIS journey's routine: matched on the fixed task text, never on an id the build chose. */
export function matchJobs(jobs, prompt) {
  return (Array.isArray(jobs) ? jobs : []).filter((j) => j && String(j.prompt || '') === prompt);
}
export function matchRows(rows, prompt) {
  // the list prints the routine's NAME, which the INBOX form builds as "<line> — <first 48 chars of the task>"
  const head = prompt.length > 48 ? prompt.slice(0, 45) : prompt;
  return (Array.isArray(rows) ? rows : []).filter((r) => r && (String(r.name || '').includes(head) || String(r.text || '').includes(head)));
}

/** What the screen offered after the interrupted save, read from its own words. */
export function classifyScreenMessage(message) {
  const m = String(message || '').trim();
  if (!m || m === 'saving…') return 'none';
  if (/^✓/.test(m)) return 'confirmed';
  if (/check AUTOMATION before retrying/i.test(m)) return 'check-automation-before-retrying';
  if (/similar routine already exists/i.test(m)) return 'duplicate-refused';
  return 'other';
}

/** The recovery rule, fixed before any run: follow the screen. `listed` = this routine's rows in AUTOMATION. */
export function recoveryPlan(offer, listed) {
  if (offer === 'confirmed') return { openAutomation: true, retry: false, why: 'the screen confirmed the save; nothing to recover, the list is only read' };
  if (offer === 'check-automation-before-retrying') {
    return listed > 0
      ? { openAutomation: true, retry: false, why: 'the screen said to check AUTOMATION before retrying; the routine is listed there, so no retry' }
      : { openAutomation: true, retry: true, why: 'the screen said to check AUTOMATION before retrying; the routine is not listed there, so SAVE SCHEDULE is pressed once more on the kept draft' };
  }
  return { openAutomation: true, retry: false, why: 'the screen offered no recovery this driver knows; AUTOMATION is read and nothing else is pressed' };
}

function settingsOf(job) {
  if (!job) return null;
  const s = job.schedule || {};
  return {
    id: job.id || null, name: job.name || null, prompt: job.prompt || null,
    scheduleKind: s.kind || null, runAt: s.runAt == null ? null : Number(s.runAt), scheduleDisplay: s.display || null,
    agentId: job.agentId || null, dockId: job.dockId || null, runsLine: job.runsLine === true,
    enabled: job.enabled !== false, state: job.state || null, tz: job.tz || null,
  };
}
export { settingsOf };

/** The verdict. obs = { injection, screen, expectedRunAt, restarted, readback:{ ui, api, disk }, identity, driverError } */
export function judge(obs, input = INPUT) {
  const checks = {};
  const add = (name, pass, detail) => { checks[name] = { pass: !!pass, detail: detail || '' }; };
  const inj = obs.injection || {};
  // INPUT DELIVERED — without these the journey did not run its input, so nothing is concluded (INVALID)
  add('input.acknowledgement-interrupted', inj.fired === 1, inj.fired === 1 ? 'the POST /api/cron reply was dropped on the wire once' : 'the POST /api/cron reply was never intercepted (fired=' + inj.fired + ')');
  add('input.station-saved-before-the-loss', !!(inj.response && inj.response.status === 200 && inj.response.ok && inj.response.jobId),
    inj.response ? 'station answered ' + inj.response.status + ' ok=' + inj.response.ok + ' job=' + inj.response.jobId : 'no station reply was read');
  add('input.app-restarted', obs.restarted === true, obs.restartedDetail || '');
  const invalid = ['input.acknowledgement-interrupted', 'input.station-saved-before-the-loss', 'input.app-restarted'].filter((k) => !checks[k].pass);

  const rb = obs.readback || {};
  const uiRows = matchRows(rb.ui && rb.ui.rows, input.prompt);
  const apiJobs = matchJobs(rb.api && rb.api.jobs, input.prompt);
  const diskJobs = matchJobs(rb.disk && rb.disk.jobs, input.prompt);
  add('count.ui-list', rb.ui && rb.ui.present === true && uiRows.length === 1, 'AUTOMATION lists ' + uiRows.length + ' (of ' + ((rb.ui && rb.ui.rows || []).length) + ' rows)' + (rb.ui && rb.ui.present !== true ? '; the list was not on screen' : ''));
  add('count.api', apiJobs.length === 1, 'GET /api/cron holds ' + apiJobs.length + ' (of ' + ((rb.api && rb.api.jobs || []).length) + ' jobs)');
  add('count.disk', rb.disk && rb.disk.readable === true && diskJobs.length === 1, rb.disk && rb.disk.readable !== true ? 'cron.jobs.json was not readable: ' + (rb.disk && rb.disk.error || 'missing') : 'cron.jobs.json holds ' + diskJobs.length + ' (of ' + (rb.disk.jobs || []).length + ' jobs)');

  const d = settingsOf(diskJobs[0]), a = settingsOf(apiJobs[0]);
  const wants = [];
  const want = (label, ok) => { if (!ok) wants.push(label); };
  for (const [where, s] of [['disk', d], ['api', a]]) {
    if (!s) { wants.push(where + ': no single routine to read'); continue; }
    want(where + ': task text', s.prompt === input.prompt);
    want(where + ': name carries the task', String(s.name || '').includes(input.prompt.length > 48 ? input.prompt.slice(0, 45) : input.prompt));
    want(where + ': ONCE', s.scheduleKind === 'once');
    want(where + ': run time is the picked time (' + obs.expectedRunAt + ', saw ' + s.runAt + ')', obs.expectedRunAt != null && s.runAt === obs.expectedRunAt);
    want(where + ': fires at ' + input.agentId, s.agentId === input.agentId);
    want(where + ': starts its line', s.runsLine === true);
    want(where + ': not paused', s.enabled === true);
  }
  if (d && a) want('disk and api name the same routine id', d.id === a.id);
  if (d && inj.response && inj.response.jobId) want('the kept routine is the one the station saved before the reply was lost', d.id === inj.response.jobId);
  if (uiRows[0] && d) want('the listed row is the stored routine', !uiRows[0].id || uiRows[0].id === d.id);
  add('settings.as-requested', wants.length === 0, wants.length ? 'differs: ' + wants.join(' | ') : 'task, ONCE, run time, agent, line and enabled all match on disk and in the api');

  if (obs.identity && obs.identity.required) {
    const id = obs.identity;
    add('identity.installer-hash', id.installerHashOk === true, id.installerHashDetail || '');
    // A signature or a build identity that could not be READ says nothing about the build: the run is INVALID with the
    // read named. Only a signature that WAS read and is not Valid (NotSigned, HashMismatch, ...) fails the build
    // (run 46947247717: the read returned nothing and was counted as a failed signature).
    add('input.installer-signature-read', id.signatureRead === true, id.signatureRead === true ? 'the Authenticode signature was read' : 'the Authenticode signature could not be read: ' + (id.signatureDetail || 'no detail'));
    if (id.signatureRead === true) add('identity.installer-signature', id.signatureOk === true, id.signatureDetail || '');
    add('input.running-build-read', id.buildRead === true, id.buildRead === true ? 'the running build reported its source' : 'the running build did not report its source: ' + (id.buildDetail || 'no detail'));
    if (id.buildRead === true) add('identity.running-build', id.buildOk === true, id.buildDetail || '');
    for (const k of ['input.installer-signature-read', 'input.running-build-read']) if (!checks[k].pass) invalid.push(k);
  }
  // the driver stopped part-way: whatever was read so far, the journey did not finish, so nothing is concluded
  add('input.driver-completed', !obs.driverError, obs.driverError ? 'the driver stopped: ' + String(obs.driverError).split('\n')[0].slice(0, 300) : 'the driver ran every step');
  if (obs.driverError) invalid.push('input.driver-completed');
  const failed = Object.keys(checks).filter((k) => !checks[k].pass);
  const verdict = invalid.length ? 'INVALID' : failed.length ? 'FAIL' : 'PASS';
  return { verdict, failed, checks, counts: { ui: uiRows.length, api: apiJobs.length, disk: diskJobs.length }, settings: { disk: d, api: a, uiRow: uiRows[0] || null } };
}

/* HELPER POWERSHELL. Run 46947247717: the workflow step is PowerShell 7, and a Windows PowerShell started by node inside
   it inherits that step's PSModulePath. Windows PowerShell takes a module from the first folder on that path that has
   one, so Get-AuthenticodeSignature resolved to a Microsoft.PowerShell.Security it could not load, wrote an error and the
   script went on with an empty value: exit 0, status "". So every helper here (1) starts without PSModulePath, letting
   that PowerShell build its own default, (2) stops on the first error, and (3) is checked by exit code AND by output. */
export function powerShellEnv(env, extra) {
  const out = {};
  for (const [k, v] of Object.entries(env || {})) if (k.toLowerCase() !== 'psmodulepath') out[k] = v;
  return Object.assign(out, extra || {});
}
export function runPowerShell(script, extra, { exe = 'powershell.exe', env = process.env, timeout = 600000 } = {}) {
  const r = spawnSync(exe, ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop'; " + script], { env: powerShellEnv(env, extra), encoding: 'utf8', timeout, windowsHide: true });
  if (r.status !== 0) throw new Error('PowerShell helper failed (' + exe + ', exit ' + r.status + '): ' + (String(r.stderr || '').trim().replace(/\s+/g, ' ').slice(0, 400) || (r.error && r.error.message) || 'no error text'));
  return String(r.stdout || '').trim();
}
// the module is imported from this PowerShell's own home by full path, so no module path decides which copy answers
export const SIGNATURE_PS = "$ErrorActionPreference='Stop'; Import-Module (Join-Path $PSHOME 'Modules\\Microsoft.PowerShell.Security\\Microsoft.PowerShell.Security.psd1'); $s=Get-AuthenticodeSignature -LiteralPath $env:P_FILE; if($null -eq $s){throw 'Get-AuthenticodeSignature returned nothing'}; $c=$s.SignerCertificate; $signer=''; $thumb=''; if($c){$signer=[string]$c.Subject; $thumb=[string]$c.Thumbprint}; @{status=[string]$s.Status;statusMessage=[string]$s.StatusMessage;signer=$signer;thumbprint=$thumb;engine=$PSVersionTable.PSVersion.ToString();module=[string](Get-Module Microsoft.PowerShell.Security).Path}|ConvertTo-Json -Compress";
/** Read a file's Authenticode signature. { read:true, exe, status, statusMessage, signer, thumbprint, engine, module, attempts }
 *  when a PowerShell answered with a status; { read:false, attempts:[{ exe, exit, error }] } when none could. Windows
 *  PowerShell first, then PowerShell 7 when it is installed: two independent readers, so one broken host is not the end. */
export function readAuthenticode(file, { engines = ['powershell.exe', 'pwsh'], env = process.env, spawn = spawnSync } = {}) {
  const attempts = [];
  for (const exe of engines) {
    const r = spawn(exe, ['-NoProfile', '-NonInteractive', '-Command', SIGNATURE_PS], { env: powerShellEnv(env, { P_FILE: file }), encoding: 'utf8', timeout: 180000, windowsHide: true });
    const out = String(r.stdout || '').trim().replace(/^\uFEFF/, '');
    let doc = null; try { doc = JSON.parse(out); } catch { /* not json */ }
    if (r.status === 0 && doc && typeof doc.status === 'string' && doc.status) return Object.assign({ read: true, exe }, doc, { attempts });
    attempts.push({ exe, exit: r.status == null ? null : r.status, error: (String(r.stderr || '').trim().replace(/\s+/g, ' ').slice(0, 400) || (r.error && r.error.message) || (out ? 'unexpected output: ' + out.slice(0, 200) : 'no output')) });
  }
  return { read: false, attempts };
}

/** A process exit code a helper printed. Read as text: an empty or odd answer is an error, never a 0. */
export function parseExitCode(text, what = 'the process') {
  const t = String(text == null ? '' : text).trim();
  if (!/^-?\d+$/.test(t)) throw new Error('the exit code of ' + what + ' could not be read (the helper answered "' + t.slice(0, 80) + '")');
  return Number(t);
}

export function parseArgs(argv) {
  const o = {};
  for (const a of argv) { const m = /^--([^=]+)(?:=(.*))?$/.exec(a); if (m) o[m[1]] = m[2] === undefined ? true : m[2]; }
  return o;
}

/* ─────────────────────────────── AMBIENT (only when run) ─────────────────────────────── */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256File = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

async function waitFor(fn, { timeoutMs, everyMs = 300 }) {
  const end = Date.now() + timeoutMs; let last;
  for (;;) {
    try { last = await fn(); } catch (e) { last = { ok: false, error: String(e && e.message || e) }; }
    if (last && last.ok) return last;
    if (Date.now() >= end) return Object.assign({ ok: false }, last || {});
    await sleep(everyMs);
  }
}

/** Attach to the page target on a CDP port. scripts/lib/cdp.mjs connectCDP gives up after 10 s, which a cold installed
 *  first launch does not meet; this one waits and picks the page by URL. */
async function attachPage(CDP, port, { match, timeoutMs }) {
  const end = Date.now() + timeoutMs; let last = 'never answered';
  while (Date.now() < end) {
    try {
      const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
      const page = targets.find((t) => t.type === 'page' && match(String(t.url || '')));
      if (page && page.webSocketDebuggerUrl) {
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', () => rej(new Error('websocket refused')), { once: true }); });
        const cdp = new CDP(ws); cdp.pageUrl = page.url;
        await cdp.send('Runtime.enable'); await cdp.send('Page.enable');
        return cdp;
      }
      last = 'no matching page among ' + targets.length + ' target(s)';
    } catch (e) { last = String(e && e.message || e); }
    await sleep(500);
  }
  throw new Error('no page on CDP port ' + port + ' within ' + timeoutMs + ' ms (' + last + ')');
}

const IN_GAME = `(() => { try {
  const g = document.getElementById('screen-game');
  return !!(g && g.classList.contains('active')) && typeof App !== 'undefined' && typeof Build !== 'undefined'
    && typeof StationUI !== 'undefined' && typeof Harness !== 'undefined' && !!App.station()
    && !document.getElementById('bootguard-fatal');
} catch (e) { return false; } })()`;
const WHERE_AM_I = `(() => { try { return {
  url: location.href, activeScreen: (document.querySelector('.screen.active') || {}).id || null,
  bootFatal: !!document.getElementById('bootguard-fatal'), app: typeof App !== 'undefined', crew: typeof App !== 'undefined' && App.crewCount ? App.crewCount() : null,
  dev: !!window.__STARNET_DEV__, tauri: !!window.__TAURI__ }; } catch (e) { return { error: String(e) }; } })()`;
const READ_ROUTINES = `(() => {
  const list = document.querySelector('#rt-list');
  if (!list) return { present: false, rows: [] };
  return { present: true, loading: !!list.querySelector('.loading'), text: list.innerText.slice(0, 4000),
    rows: Array.from(list.querySelectorAll('.mc-row')).map(r => ({ id: r.dataset.id || '', name: ((r.querySelector('.mc-top b') || {}).textContent || '').trim(), text: r.innerText.slice(0, 800) })) };
})()`;
const READ_API = `(async () => {
  const s = await Harness.api.get('/api/cron');
  return { enabled: s && s.enabled, halted: s && s.halted, armSet: s && s.armSet, degraded: !!(s && s.degraded), jobs: (s && s.jobs) || [] };
})()`;
const READ_FORM = `(() => {
  const q = s => document.querySelector(s), b = q('#trg-create'), m = q('#trg-msg'), f = q('#trg-form');
  return { button: !!b, disabled: !!(b && b.disabled), message: m && !m.hidden ? m.textContent : '', formOpen: !!(f && !f.hidden),
    draft: q('#trg-prompt') ? q('#trg-prompt').value : null, schedule: q('#trg-sched') ? q('#trg-sched').value : null };
})()`;

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const mode = String(a.mode || '');
  if (mode !== 'installed' && mode !== 'dev-station') { console.error('installed-journey-once-routine: --mode=installed | --mode=dev-station is required'); process.exit(2); }
  const hosted = process.platform === 'win32' && process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted';
  if (mode === 'installed' && !hosted) {
    console.error('installed-journey-once-routine: --mode=installed runs only on a disposable GitHub-hosted Windows VM. The app is single-instance and its installer stops a running StarNet, so it is never run on a desk that has a real station.');
    process.exit(2);
  }
  const control = a.control ? String(a.control) : '';
  if (control && (mode !== 'dev-station' || control !== 'lose-store')) { console.error('installed-journey-once-routine: --control=lose-store exists only for --mode=dev-station (it destroys the routine store to show the driver reports a loss)'); process.exit(2); }
  const { CDP, launchChrome, evalJS, capture } = await import(pathToFileURL(path.join(REPO, 'scripts', 'lib', 'cdp.mjs')).href);
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*$/, 'Z');
  const outDir = path.resolve(String(a.out || path.join(REPO, '.tmp', 'op10-installed-proof', mode + '-' + stamp)));
  fs.mkdirSync(outDir, { recursive: true });

  const receipt = {
    schema: RECEIPT_SCHEMA, journey: JOURNEY, bug: BUG, generatedAt: null,
    evidenceClass: mode === 'installed' ? 'installed' : 'dry-run-dev-station',
    evidenceNote: mode === 'installed' ? 'The installed app, driven on a clean hosted VM.' : 'A dry run of the DRIVER against a dev sidecar. This is NOT installed evidence and proves nothing about any installer.',
    control: control || null,
    verdict: 'INVALID', failed: [], expected: EXPECTED, input: Object.assign({}, INPUT), limits: LIMITS.slice(),
    build: {}, installer: null, machine: {
      os: os.version() + ' ' + os.release(), platform: process.platform, arch: os.arch(), hostname: os.hostname(),
      runnerImage: process.env.ImageOS ? (process.env.ImageOS + ' ' + (process.env.ImageVersion || '')).trim() : null,
      runId: process.env.GITHUB_RUN_ID || null, kind: hosted ? 'github-hosted-ephemeral-windows-vm' : 'developer-desk (dry run only)',
    },
    driver: { script: 'scripts/qa/installed-journey-once-routine.mjs', sha: null, node: process.version },
    fixture: {}, simulated: [], actions: [], observed: {}, checks: {}, evidence: { dir: outDir, screenshots: [], files: [] },
  };
  try { receipt.driver.sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim(); } catch { /* an unpacked copy */ }
  let n = 0;
  const act = (action, how, observed) => { const row = { n: ++n, at: new Date().toISOString(), action, how, observed: observed === undefined ? null : observed }; receipt.actions.push(row); console.log('[journey] ' + row.n + '. ' + action + (observed != null ? ' -> ' + JSON.stringify(observed).slice(0, 300) : '')); return row; };
  const shot = async (cdp, name) => { try { const r = await capture(cdp, outDir, name); receipt.evidence.screenshots.push(path.basename(r.path)); } catch (e) { receipt.evidence.screenshots.push(name + '.png NOT TAKEN: ' + String(e && e.message || e).slice(0, 120)); } };
  const obs = { injection: { fired: 0 }, restarted: false, readback: {}, identity: { required: mode === 'installed' } };

  let app = null, cdp = null;
  try {
    // inside the try: a failed install or first launch still leaves a receipt that says where it stopped
    app = mode === 'installed' ? await installedApp({ a, CDP, evalJS, receipt, act, outDir, obs }) : await devStationApp({ a, CDP, launchChrome, evalJS, receipt, act, outDir, control });
    cdp = await app.start();
    await shot(cdp, '01-station-ready');

    /* ── FIXTURE: one INBOX line that fires at the lead agent (model calls on the live station; not part of the journey) ── */
    const fx = await evalJS(cdp, `(async () => {
      const st = App.station(); const out = { stamped: null, hadIntake: st.props().some(p => p.t === 'intake') };
      Build.open(); const guide = document.querySelector('#refit-guide-go'); if (guide) { guide.click(); out.guideDismissed = true; }
      if (!out.hadIntake) {
        const b = st.bounds();
        outer: for (const bp of ${JSON.stringify(INPUT.blueprints)}) for (let y = b.minTy - 2; y <= b.maxTy + 2; y++) for (let x = b.minTx - 2; x <= b.maxTx + 2; x++) {
          if (st.canPlaceBlueprint(bp, x, y).ok) { st.stampBlueprint(bp, x, y); out.stamped = { blueprint: bp, x, y }; break outer; }
        }
        if (!out.stamped) throw Error('fixture: no room on the floor for an INBOX line');
      }
      const intake = st.props().find(p => p.t === 'intake'), bay = st.props().find(p => p.t === 'bay');
      if (!intake || !bay) throw Error('fixture: the line has no INBOX or no BAY');
      const bound = st.assignPropAgent(bay.id, ${JSON.stringify(INPUT.agentId)});
      out.intakeId = intake.id; out.bayId = bay.id; out.bound = bound && bound.ok !== false;
      try { if (App.persist) App.persist(); if (typeof CloudSave !== 'undefined' && CloudSave.flush) { const f = await CloudSave.flush({ force: true }); out.saveFlushed = f == null ? true : (f.ok !== false); } } catch (e) { out.saveFlushError = String(e && e.message || e); }
      const pre = await Harness.api.get('/api/cron');
      out.routinesBefore = ((pre && pre.jobs) || []).length; out.schedulingBefore = { enabled: pre && pre.enabled, halted: pre && pre.halted, armSet: pre && pre.armSet };
      return out;
    })()`);
    receipt.fixture = Object.assign({}, receipt.fixture, { inboxLine: fx, how: 'App.station() model calls (stampBlueprint, assignPropAgent) on the live station, then the station save is flushed' });
    act('fixture: an INBOX line whose BAY is staffed by ' + INPUT.agentId, 'model calls on the live station (fixture, not a UI action)', fx);
    if (fx.routinesBefore !== 0) throw new Error('fixture: the station already holds ' + fx.routinesBefore + ' routine(s); the journey needs a station with none');

    /* ── 1. open the INBOX card ── */
    await evalJS(cdp, `Build.open(); Build.openAssign(${JSON.stringify(fx.intakeId)}); true`);
    receipt.simulated.push('The click on the INBOX prop (a canvas hit) is replaced by Build.openAssign(<its id>), the handler that click calls.');
    const formUp = await waitFor(async () => ({ ok: await evalJS(cdp, "!!document.querySelector('#trg-new')") }), { timeoutMs: 15000 });
    act('open the INBOX card', 'Build.openAssign(intake) standing in for the canvas click', { scheduleSectionShown: !!formUp.ok });
    if (!formUp.ok) throw new Error('the INBOX card never showed its schedule section (#trg-new)');

    /* ── 2. ADD A SCHEDULE, ONCE, the task, tomorrow 9:00 AM ── */
    const filled = await evalJS(cdp, `(async () => {
      const q = s => document.querySelector(s), fire = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true }));
      const wait = ms => new Promise(r => setTimeout(r, ms));
      q('#trg-new').click(); await wait(300);
      const once = q('#trg-when [data-mode="once"]'); if (!once) throw Error('no ONCE key in the WHEN picker'); once.click(); await wait(150);
      const p = q('#trg-prompt'); p.focus(); p.value = ${JSON.stringify(INPUT.prompt)}; fire(p, 'input');
      const f = n => q('#trg-when [data-f="' + n + '"]');
      const date = f('date'); if (!date || date.options.length < 2) throw Error('the ONCE date list has no tomorrow');
      date.value = date.options[1].value; fire(date, 'change');
      f('hour').value = '9'; fire(f('hour'), 'change'); f('minute').value = '0'; fire(f('minute'), 'change'); f('ampm').value = 'AM'; fire(f('ampm'), 'change');
      await wait(400);
      const hint = Array.from(document.querySelectorAll('#trg-form .wf-help, #trg-form summary')).map(e => e.textContent.trim()).filter(Boolean);
      return { formOpen: !q('#trg-form').hidden, picked: { mode: (q('#trg-when [data-sp]') || {}).dataset ? q('#trg-when [data-sp]').dataset.mode : null, date: date.value, dateLabel: date.options[1].textContent, hour: f('hour').value, minute: f('minute').value, ampm: f('ampm').value },
        schedule: q('#trg-sched') ? q('#trg-sched').value : null, preview: (q('#trg-preview') || {}).textContent || '', draft: p.value, saveEnabled: !q('#trg-create').disabled, firesAt: hint,
        tz: (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { return null; } })() };
    })()`);
    const expectedRunAt = (() => { const p = String(filled.picked && filled.picked.date || '').split('-'); if (p.length !== 3) return null; const t = Date.parse(String(filled.schedule || '')); return isNaN(t) ? null : t; })();
    obs.expectedRunAt = expectedRunAt;
    receipt.input.resolved = { schedule: filled.schedule, runAt: expectedRunAt, runAtIso: expectedRunAt ? new Date(expectedRunAt).toISOString() : null, date: filled.picked && filled.picked.date, pageTimeZone: filled.tz };
    act('ADD A SCHEDULE, ONCE, type the task, pick tomorrow 9:00 AM', 'DOM clicks and field edits in the INBOX card (#trg-new, [data-mode=once], #trg-prompt, the date / hour / minute / AM selects)', filled);
    await shot(cdp, '02-form-filled');
    if (!filled.saveEnabled) throw new Error('SAVE SCHEDULE is disabled: the line has no staffed BAY to fire at');
    if (filled.picked.mode !== 'once' || expectedRunAt == null) throw new Error('the picker did not produce a ONCE time (schedule field: ' + filled.schedule + ')');

    /* ── 3. SAVE, with the acknowledgement lost AFTER the station saved (CDP Fetch at the Response stage) ── */
    const inj = obs.injection = { fired: 0, armed: true, seen: [], response: null, error: null, how: 'CDP Fetch.enable at the Response stage on */api/cron*: the station has answered, the reply is read then dropped with Fetch.failRequest(ConnectionAborted), so the page sees a network failure' };
    cdp.on('Fetch.requestPaused', async (p) => {
      let pathname = ''; try { pathname = new URL(p.request.url).pathname; } catch { /* not a url */ }
      inj.seen.push({ method: p.request.method, path: pathname, status: p.responseStatusCode == null ? null : p.responseStatusCode });
      try {
        if (inj.armed && inj.fired === 0 && pathname === '/api/cron' && p.request.method === 'POST' && p.responseStatusCode != null) {
          inj.fired = 1;
          let text = null;
          try { const b = await cdp.send('Fetch.getResponseBody', { requestId: p.requestId }); text = b.base64Encoded ? Buffer.from(b.body, 'base64').toString('utf8') : b.body; } catch (e) { inj.error = 'reply body not readable: ' + e.message; }
          let j = null; try { j = JSON.parse(text); } catch { /* not json */ }
          inj.response = { status: p.responseStatusCode, ok: !!(j && j.ok === true), duplicate: !!(j && j.duplicate), jobId: j && j.job ? j.job.id : null, job: j && j.job ? settingsOf(j.job) : null, scheduler: j && j.scheduler || null };
          await cdp.send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'ConnectionAborted' });
        } else await cdp.send('Fetch.continueRequest', { requestId: p.requestId });
      } catch (e) { inj.error = (inj.error ? inj.error + '; ' : '') + String(e && e.message || e); }
    });
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/cron*', requestStage: 'Response' }] });
    receipt.simulated.push('The lost acknowledgement is injected: the station\'s reply to POST /api/cron is dropped on the wire by the debugger after the station answered. No real network fault is involved.');
    const pressed = await evalJS(cdp, "(() => { const b = document.querySelector('#trg-create'); if (!b || b.disabled) return false; b.click(); return true; })()");
    if (!pressed) throw new Error('SAVE SCHEDULE could not be pressed');
    const settled = await waitFor(async () => { const f = await evalJS(cdp, READ_FORM); return { ok: !f.disabled && !!f.message && f.message.trim() !== 'saving…', form: f }; }, { timeoutMs: 30000 });
    inj.armed = false;
    await cdp.send('Fetch.disable').catch(() => {});
    const screen = settled.form || await evalJS(cdp, READ_FORM);
    const offer = classifyScreenMessage(screen.message);
    obs.screen = { message: screen.message, offer, draftKept: screen.draft === INPUT.prompt, formStillOpen: screen.formOpen, settledInTime: !!settled.ok };
    act('press SAVE SCHEDULE; the station saves, its reply is lost', 'DOM click on #trg-create with the reply dropped by the debugger', { injection: { fired: inj.fired, response: inj.response, error: inj.error }, screen: obs.screen });
    await evalJS(cdp, "(() => { const m = document.querySelector('#trg-msg'); if (m && m.scrollIntoView) m.scrollIntoView({ block: 'center' }); return true; })()").catch(() => {});
    await sleep(200);
    await shot(cdp, '03-after-lost-acknowledgement');

    /* ── 4. the recovery the screen offers, and nothing else ── */
    const viaManage = await evalJS(cdp, "(() => { const b = document.querySelector('#trg-auto'); if (!b) return false; b.click(); return true; })()");
    if (!viaManage) { await evalJS(cdp, "StationUI.openTerm('automation','routines'); true"); receipt.simulated.push('AUTOMATION was opened with StationUI.openTerm (the INBOX card had no MANAGE key on this build).'); }
    const listed = await readRoutines(cdp, evalJS);
    const mine = matchRows(listed.rows, INPUT.prompt);
    const plan = recoveryPlan(offer, mine.length);
    act('check AUTOMATION, as the screen said', viaManage ? 'DOM click on MANAGE (#trg-auto) in the INBOX card' : 'StationUI.openTerm("automation","routines")', { listPresent: listed.present, rows: listed.rows.length, thisRoutineListed: mine.length, listText: (listed.text || '').slice(0, 400) });
    await shot(cdp, '04-automation-check');
    obs.recovery = { rule: 'follow the screen: check AUTOMATION; retry only when the routine is not listed there', offer, listedBeforeRetry: mine.length, plan, retry: null };
    if (plan.retry) {
      await evalJS(cdp, `Build.open(); Build.openAssign(${JSON.stringify(fx.intakeId)}); true`);
      await waitFor(async () => ({ ok: await evalJS(cdp, "!!document.querySelector('#trg-create')") }), { timeoutMs: 15000 });
      const before = await evalJS(cdp, READ_FORM);
      const again = before.formOpen && before.draft === INPUT.prompt && await evalJS(cdp, "(() => { const b = document.querySelector('#trg-create'); if (!b || b.disabled) return false; b.click(); return true; })()");
      const after = again ? await waitFor(async () => { const f = await evalJS(cdp, READ_FORM); return { ok: !f.disabled && !!f.message && f.message.trim() !== 'saving…', form: f }; }, { timeoutMs: 30000 }) : null;
      obs.recovery.retry = { draftStillThere: before.draft === INPUT.prompt, pressed: !!again, message: after && after.form ? after.form.message : null };
      act('press SAVE SCHEDULE again on the kept draft', 'DOM click on #trg-create (no fault injected)', obs.recovery.retry);
      await shot(cdp, '05-after-retry');
    } else act('no retry', 'nothing pressed', { why: plan.why });
    const preClose = { api: await evalJS(cdp, READ_API).catch((e) => ({ error: String(e.message || e), jobs: [] })), disk: readStore(app.storeFile()) };
    obs.beforeClose = { apiCount: matchJobs(preClose.api.jobs, INPUT.prompt).length, diskCount: matchJobs(preClose.disk.jobs, INPUT.prompt).length, scheduling: { enabled: preClose.api.enabled, halted: preClose.api.halted, armSet: preClose.api.armSet } };

    /* ── 5. close and reopen ── */
    const re = await app.reopen(cdp);
    cdp = re.cdp; obs.restarted = re.restarted === true; obs.restartedDetail = re.detail; obs.close = re.close;
    act('close the app and open it again', re.how, re.close);

    /* ── 6. count and read back: the list, the api, the file ── */
    await evalJS(cdp, "StationUI.openTerm('automation','routines'); true");
    receipt.simulated.push('After the reopen AUTOMATION is opened with StationUI.openTerm("automation","routines"), the call its dock key makes.');
    const ui = await readRoutines(cdp, evalJS);
    const api = await evalJS(cdp, READ_API);
    const disk = readStore(app.storeFile());
    obs.readback = { ui, api: { enabled: api.enabled, halted: api.halted, armSet: api.armSet, degraded: api.degraded, jobs: api.jobs }, disk };
    await shot(cdp, '06-after-reopen-automation');
    if (disk.readable) { const copy = path.join(outDir, 'cron.jobs.after-reopen.json'); fs.copyFileSync(app.storeFile(), copy); receipt.evidence.files.push(path.basename(copy)); }
    act('open AUTOMATION and count the routines; read GET /api/cron and cron.jobs.json', 'DOM read of #rt-list rows, Harness.api.get from inside the page, a file read of ' + app.storeFile(), {
      ui: { present: ui.present, rows: ui.rows.map((r) => ({ id: r.id, name: r.name })) }, apiJobs: api.jobs.length, disk: { readable: disk.readable, jobs: (disk.jobs || []).length, sha256: disk.sha256 || null, error: disk.error || null } });
  } catch (e) {
    receipt.error = String(e && e.stack || e);
    console.error('[journey] stopped: ' + receipt.error);
    try { if (cdp) { receipt.observed.whereItStopped = await evalJS(cdp, WHERE_AM_I).catch(() => null); await shot(cdp, '99-where-it-stopped'); } } catch { /* the page is gone */ }
  } finally {
    try { if (app) await app.finish(cdp); } catch (e) { receipt.cleanupError = String(e && e.message || e); }
  }
  obs.driverError = receipt.error || null;
  const verdict = judge(obs, INPUT);
  receipt.generatedAt = new Date().toISOString();
  receipt.observed = Object.assign({}, receipt.observed, { injection: obs.injection, screen: obs.screen || null, recovery: obs.recovery || null, beforeClose: obs.beforeClose || null, close: obs.close || null,
    counts: verdict.counts, settings: verdict.settings, readback: { ui: obs.readback.ui || null, api: obs.readback.api ? Object.assign({}, obs.readback.api, { jobs: (obs.readback.api.jobs || []).map(settingsOf) }) : null,
      disk: obs.readback.disk ? { file: obs.readback.disk.file, readable: obs.readback.disk.readable, error: obs.readback.disk.error || null, sha256: obs.readback.disk.sha256 || null, envelopeVersion: obs.readback.disk.version == null ? null : obs.readback.disk.version, jobs: (obs.readback.disk.jobs || []).map(settingsOf) } : null } });
  receipt.checks = verdict.checks; receipt.failed = verdict.failed;
  receipt.verdict = verdict.verdict;
  const file = path.join(outDir, 'installed-journey-receipt.json');
  fs.writeFileSync(file, JSON.stringify(receipt, null, 2) + '\n');
  console.log('[journey] receipt -> ' + file);
  console.log('[journey] evidence class: ' + receipt.evidenceClass + (mode === 'installed' ? '' : ' (NOT installed evidence)'));
  console.log('[journey] counts ui/api/disk: ' + verdict.counts.ui + '/' + verdict.counts.api + '/' + verdict.counts.disk);
  console.log('[journey] VERDICT: ' + receipt.verdict + (receipt.failed.length ? ' — ' + receipt.failed.map((k) => k + ': ' + verdict.checks[k].detail).join(' || ') : ''));
  process.exit(receipt.verdict === 'PASS' ? 0 : receipt.verdict === 'FAIL' ? 1 : 3);
}

async function readRoutines(cdp, evalJS) {
  const r = await waitFor(async () => { const v = await evalJS(cdp, READ_ROUTINES); return { ok: v.present && !v.loading, value: v }; }, { timeoutMs: 20000 });
  return r.value || { present: false, rows: [], text: '' };
}

function readStore(file) {
  const out = { file, readable: false, jobs: [] };
  try {
    const raw = fs.readFileSync(file);
    out.sha256 = createHash('sha256').update(raw).digest('hex'); out.bytes = raw.length;
    const doc = JSON.parse(raw.toString('utf8'));
    out.version = doc && doc.version; out.jobs = Array.isArray(doc) ? doc : (doc && Array.isArray(doc.jobs) ? doc.jobs : []);
    out.readable = true;
  } catch (e) { out.error = String(e && e.code || e && e.message || e); }
  return out;
}

/* ─────────────────────────── dev-station (the DRY RUN of this driver) ─────────────────────────── */
async function devStationApp({ a, CDP, launchChrome, evalJS, receipt, act, outDir, control }) {
  const { materializeSeedWorkspace, bootSeededSidecar, waitUp } = await import(pathToFileURL(path.join(REPO, 'scripts', 'lib', 'seed.mjs')).href);
  const port = Number(a.port || 18931), cdpPort = Number(a['cdp-port'] || 19931);
  const ws = path.join(outDir, 'workspace'), osRoot = path.join(outDir, 'osdata');
  // an empty OS-data namespace: a sidecar must never find the real station under the desk user's AppData
  const osEnv = { HOME: path.join(osRoot, 'Home'), USERPROFILE: path.join(osRoot, 'Home'), LOCALAPPDATA: path.join(osRoot, 'Local'), APPDATA: path.join(osRoot, 'Roaming'), XDG_DATA_HOME: path.join(osRoot, 'Xdg') };
  for (const d of Object.values(osEnv)) fs.mkdirSync(d, { recursive: true });
  delete process.env.ANTHROPIC_BASE_URL;
  // no provider is reachable: the key is a placeholder and the provider base is a closed loopback port
  const deadBase = 'http://127.0.0.1:9/op10-no-provider';
  const env = Object.assign({}, osEnv, { SKYNET_OPENROUTER_BASE: deadBase, STARNET_OPENROUTER_BASE: deadBase });
  const url = 'http://127.0.0.1:' + port + '/';
  let sidecar = null, chrome = null, boots = 0;
  const kill = (proc) => { if (!proc || proc.exitCode != null) return; if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' }); else { try { proc.kill('SIGKILL'); } catch { /* gone */ } } };
  const portFree = async () => { try { await fetch(url); return false; } catch { return true; } };
  if (!(await portFree())) throw new Error('port ' + port + ' is already serving something; pick an unused --port');
  materializeSeedWorkspace(ws);
  receipt.build = { kind: 'source checkout (dev sidecar, not an installer)', sourceSha: receipt.driver.sha, version: JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')).version };
  receipt.fixture = { station: 'dev/fixtures/seed-workspace copied to ' + ws, osData: osRoot, sidecarPort: port, cdpPort };
  receipt.simulated.push('The app is a dev sidecar (SKYNET_DEV=1) started from the source checkout with a headless Chrome page: no installer, no Tauri shell, no WebView2.');
  receipt.simulated.push('No provider: the key is the placeholder "sk-or-shoot-placeholder" and the provider base is a closed loopback port.');
  receipt.simulated.push('Close and reopen = the sidecar process and the browser are ended and started again on the same workspace.');
  async function boot() {
    boots++;
    sidecar = bootSeededSidecar({ port, scratchDir: ws, env, logFile: path.join(outDir, 'sidecar-boot-' + boots + '.log') });
    if (!(await waitUp(url, 120))) throw new Error('the dev sidecar never answered on ' + url + ' (see sidecar-boot-' + boots + '.log)');
    const profileDir = path.join(outDir, 'chrome-profile-' + boots);
    fs.mkdirSync(profileDir, { recursive: true });
    chrome = launchChrome({ cdpPort, profileDir }).proc;
    const cdp = await attachPage(CDP, cdpPort, { match: () => true, timeoutMs: 30000 });
    await cdp.send('Page.navigate', { url });
    let tries = 0;
    const ready = await waitFor(async () => { tries++; if (tries % 80 === 0) await cdp.send('Page.navigate', { url }).catch(() => {}); return { ok: await evalJS(cdp, IN_GAME) === true }; }, { timeoutMs: 120000, everyMs: 250 });
    if (!ready.ok) throw new Error('the dev station never reached the game screen: ' + JSON.stringify(await evalJS(cdp, WHERE_AM_I).catch(() => null)));
    return cdp;
  }
  return {
    storeFile: () => path.join(ws, STORE_FILE),
    async start() { const cdp = await boot(); act('start the app on a seeded station', 'dev sidecar pid ' + sidecar.pid + ' + headless Chrome', await evalJS(cdp, WHERE_AM_I)); return cdp; },
    async reopen(cdp) {
      const pidBefore = sidecar.pid;
      try { cdp.ws.close(); } catch { /* closed */ }
      kill(chrome); kill(sidecar);
      const down = await waitFor(async () => ({ ok: await portFree() }), { timeoutMs: 30000 });
      if (!down.ok) throw new Error('the dev sidecar did not stop');
      if (control === 'lose-store') {
        // THE CONTROL: the store is destroyed while the app is closed, so a correct driver must report a loss (FAIL)
        const removed = [STORE_FILE, STORE_FILE + '.bak'].filter((n) => { const p = path.join(ws, n); if (!fs.existsSync(p)) return false; fs.rmSync(p); return true; });
        receipt.simulated.push('CONTROL lose-store: ' + removed.join(' and ') + ' were deleted while the app was closed. This run is expected to FAIL; it shows the driver reports a lost routine.');
        act('CONTROL: delete the routine store while the app is closed', 'file delete in the scratch workspace', { removed });
      }
      const next = await boot();
      return { cdp: next, restarted: sidecar.pid !== pidBefore, detail: 'sidecar pid ' + pidBefore + ' ended, pid ' + sidecar.pid + ' started on the same workspace; a new browser profile',
        how: 'the sidecar process tree and the browser were ended, then started again (dry-run stand-in for closing the window)', close: { kind: 'dev-sidecar-restart', sidecarPidBefore: pidBefore, sidecarPidAfter: sidecar.pid } };
    },
    async finish(cdp) { try { if (cdp) cdp.ws.close(); } catch { /* closed */ } kill(chrome); kill(sidecar); },
  };
}

/* ─────────────────────────── installed (a hosted Windows VM only) ─────────────────────────── */
async function installedApp({ a, CDP, evalJS, receipt, act, outDir, obs }) {
  const L = await import(pathToFileURL(path.join(REPO, 'scripts', 'qa', 'packaged-lifecycle.mjs')).href);
  const { populatedFixture } = await import(pathToFileURL(path.join(REPO, 'scripts', 'lib', 'update-continuity.mjs')).href);
  if (!a.installer && !process.env.INSTALLER) throw new Error('--installer=<path to the exact -setup.exe> is required');
  const installer = path.resolve(String(a.installer || process.env.INSTALLER));
  if (!fs.existsSync(installer)) throw new Error('installer not found: ' + installer);
  const cdpPort = Number(a['cdp-port'] || 9333);
  const appDataDir = path.join(process.env.APPDATA || '', APP_IDENTIFIER);
  // Everything this driver starts (its helpers, the lifecycle drivers' PowerShell, the installed app) inherits this
  // process's environment. The step's PowerShell 7 module path is not what a user's app starts with, and it breaks
  // Windows PowerShell's own modules, so it is dropped here once; the value that was inherited is kept in the receipt.
  const inheritedModulePath = Object.entries(process.env).filter(([k]) => k.toLowerCase() === 'psmodulepath').map(([, v]) => v).join(';') || null;
  for (const k of Object.keys(process.env)) if (k.toLowerCase() === 'psmodulepath') delete process.env[k];
  const ps = (script, extra) => runPowerShell(script, extra);

  /* the installer: identity first, then the silent install */
  const expectSha = String(a['expect-installer-sha256'] || '').toLowerCase();
  const sig = readAuthenticode(installer);
  const inst = receipt.installer = { name: path.basename(installer), sha256: sha256File(installer), bytes: fs.statSync(installer).size, authenticode: sig, expectedSha256: expectSha || null,
    source: a['installer-source'] || null, tag: a.tag || null, buildRunId: a['build-run-id'] || null };
  obs.identity.installerHashOk = expectSha ? inst.sha256 === expectSha : true;
  obs.identity.installerHashDetail = expectSha ? (inst.sha256 === expectSha ? 'the installer is the expected ' + expectSha : 'installer sha256 ' + inst.sha256 + ' is not the expected ' + expectSha) : 'no expected hash was given; the installer hashed to ' + inst.sha256;
  obs.identity.signatureRead = sig.read === true;
  obs.identity.signatureOk = sig.read === true && sig.status === 'Valid';
  obs.identity.signatureDetail = sig.read === true
    ? 'Authenticode signature is ' + sig.status + (sig.signer ? ' (' + sig.signer + ')' : '') + ', read by ' + sig.exe + ' ' + sig.engine
    : sig.attempts.map((t) => t.exe + ' (exit ' + t.exit + '): ' + t.error).join(' || ');
  act('record the installer', 'file hash + Get-AuthenticodeSignature (module imported from the reader\'s own home, no inherited module path)', { name: inst.name, sha256: inst.sha256, bytes: inst.bytes, authenticode: sig.read === true ? sig.status : 'NOT READ', readBy: sig.read === true ? sig.exe + ' ' + sig.engine : null });
  const preExisting = fs.existsSync(appDataDir);
  const code = parseExitCode(ps("$p=Start-Process -FilePath $env:P_FILE -ArgumentList '/S' -WindowStyle Hidden -PassThru -Wait; [string]$p.ExitCode", { P_FILE: installer }), 'the installer');
  if (code !== 0) throw new Error('the installer exited ' + code);
  await sleep(5000);   // NSIS /S may return before a post-install launch settles
  let exe = path.join(process.env.LOCALAPPDATA || '', 'StarNet', L.SHELL_EXE);
  if (!fs.existsSync(exe)) exe = ps("(Get-ChildItem $env:LOCALAPPDATA -Recurse -Filter 'skynet-desktop.exe' -ErrorAction SilentlyContinue | Where-Object { $_.FullName -match 'StarNet' } | Select-Object -First 1).FullName");
  if (!exe || !fs.existsSync(exe)) throw new Error('the installed skynet-desktop.exe was not found under LOCALAPPDATA');
  const installDir = path.dirname(exe);
  const drivers = L.makeWindowsDrivers({ appDataDir, installDir });
  const procs = () => L.classifyProcesses(drivers.listProcesses(), installDir);
  const autoLaunched = procs();
  if (autoLaunched.shell.length || autoLaunched.sidecar.length) drivers.kill([...autoLaunched.shell, ...autoLaunched.sidecar].map((p) => p.pid));   // started without the debugging port
  receipt.installer.install = { silent: true, exitCode: code, installDir, exe, exeSha256: sha256File(exe), exeVersion: drivers.exeVersion(exe), profileExistedBeforeInstall: preExisting, endedPostInstallLaunch: autoLaunched.shell.map((p) => p.pid) };
  receipt.fixture = { machine: 'a fresh GitHub-hosted Windows VM: no earlier StarNet, a new user profile', appData: appDataDir, cdpPort,
    environment: { psModulePathInherited: inheritedModulePath, note: 'PSModulePath was removed from the driver\'s environment before anything was started, so the helpers and the installed app do not run on the workflow step\'s PowerShell 7 module path.' } };
  act('install silently (/S, default per-user path)', 'Start-Process -Wait', receipt.installer.install);

  process.env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=' + cdpPort;
  const tauriPage = (u) => /tauri\.localhost|^tauri:/.test(u);
  async function launch({ crew }) {
    const mark = L.parseStartupLog(drivers.readStartupLog()).lineCount;
    const pid = drivers.launch(exe);
    const cdp = await attachPage(CDP, cdpPort, { match: tauriPage, timeoutMs: 180000 });
    const up = await waitFor(async () => ({ ok: await evalJS(cdp, "typeof App!=='undefined'&&typeof Save!=='undefined'&&typeof CloudSave!=='undefined'&&typeof WorldModel!=='undefined'&&typeof Harness!=='undefined'&&!document.getElementById('bootguard-fatal')" + (crew ? '&&App.crewCount()===' + crew : '')) === true }), { timeoutMs: 120000, everyMs: 500 });
    if (!up.ok) throw new Error('the installed app did not initialise: ' + JSON.stringify(await evalJS(cdp, WHERE_AM_I).catch(() => null)));
    // the page is served from the bundle, so it can be up before the shell has logged the station it started
    const spawned = await waitFor(async () => { const l = L.parseStartupLog(drivers.readStartupLog(), mark); return { ok: !!l.sidecarPid, log: l }; }, { timeoutMs: 60000, everyMs: 500 });
    const log = spawned.log || L.parseStartupLog(drivers.readStartupLog(), mark);
    return { cdp, pid, sidecarPid: log.sidecarPid, port: log.port };
  }
  /* The station floor, as a user reaches it: a splash that waits for a key is answered with one press (recorded). */
  async function reachFloor(cdp, what) {
    let pressed = false;
    const ready = await waitFor(async () => {
      if (await evalJS(cdp, IN_GAME) === true) return { ok: true };
      const where = await evalJS(cdp, WHERE_AM_I);
      if (!pressed && where && where.activeScreen === 'screen-splash') {
        pressed = await evalJS(cdp, "(() => { const b = document.querySelector('#sp-press'); if (!b) return false; b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); return true; })()");
        if (pressed) act('press a key on the start screen', 'pointerdown on #sp-press', where);
      }
      return { ok: false, where };
    }, { timeoutMs: 120000, everyMs: 500 });
    if (!ready.ok) throw new Error(what + ': ' + JSON.stringify(await evalJS(cdp, WHERE_AM_I).catch(() => null)));
  }
  let live = null;
  const stopAll = () => { const s = procs(); const pids = [...s.shell, ...s.sidecar].map((p) => p.pid); if (pids.length) drivers.kill(pids); return pids; };

  return {
    storeFile: () => path.join(appDataDir, 'workspaces', STORE_FILE),
    async start() {
      live = await launch({ crew: 0 });
      let info = null, infoError = null;
      try { info = await evalJS(live.cdp, "__TAURI__.core.invoke('starnet_build_info')"); } catch (e) { infoError = String(e && e.message || e); }
      const expectSource = String(a['expect-source-sha'] || '').toLowerCase();
      receipt.build = { kind: 'installed desktop build', sourceSha: info && info.sha || null, sourceShaFrom: 'starnet_build_info, reported by the running installed binary', version: info && info.version || null, dirty: info ? info.dirty : null, expectedSourceSha: expectSource || null, pageUrl: live.cdp.pageUrl };
      const shaOk = !expectSource || (info && String(info.sha || '').toLowerCase() === expectSource);
      obs.identity.buildRead = !!(info && info.sha);
      obs.identity.buildOk = !!(info && info.sha && !info.dirty && shaOk);
      obs.identity.buildDetail = infoError ? 'starnet_build_info failed: ' + infoError : 'the running build reports ' + (info && info.sha) + (info && info.dirty ? ' (dirty)' : '') + (expectSource ? (shaOk ? ', the expected source' : ', expected ' + expectSource) : ', no expected source was given');
      act('first launch of the installed app (WebView2 debugging port ' + cdpPort + ')', 'the installed exe, started as a user would', { pid: live.pid, build: info, where: await evalJS(live.cdp, WHERE_AM_I) });
      /* a synthetic station: no account, no real provider. The route scripts/qa/public-upgrade-continuity.mjs uses. */
      await evalJS(live.cdp, "Harness.setKey('invalid-op10-fixture-' + crypto.randomUUID(),'openrouter')");
      const fixture = populatedFixture(randomUUID());
      await evalJS(live.cdp, `(async()=>{
        await CloudSave.flush({force:true});
        const prior=await fetch('/api/save?agent=agent').then(r=>r.json());
        const save=${JSON.stringify(fixture)};save.version=Save.CURRENT;
        const world=WorldModel.create(WorldModel.starterDoc());world.ensureWorkstation('agent');world.ensureWorkstation('scout');save.station=world.serialize();
        save._saveRevision=Number(prior.save&&prior.save._saveRevision)||0;
        const r=await fetch('/api/save',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(save)});const b=await r.json();if(!r.ok||!b.ok)throw Error('Fixture save refused');
        save._saveRevision=b.revision;save._saveDirty=false;save.updatedAt=b.updatedAt;
        localStorage.setItem('starnet.save',JSON.stringify(save));
      })()`);
      receipt.fixture.station = 'scripts/lib/update-continuity.mjs populatedFixture (two synthetic agents) on WorldModel.starterDoc(), posted to /api/save from inside the page';
      receipt.simulated.push('The station is synthetic: a two-agent fixture save posted from inside the page instead of the onboarding interview. No account is signed in.');
      receipt.simulated.push('No real provider: an invalid synthetic OpenRouter key ("invalid-op10-fixture-<uuid>") is stored through the app\'s own key path so the station opens. No model call is made and none could succeed.');
      try { live.cdp.ws.close(); } catch { /* closed */ }
      stopAll(); await sleep(2000);
      live = await launch({ crew: 2 });
      await reachFloor(live.cdp, 'the installed app did not reach the station floor on the synthetic station');
      act('restart onto the synthetic station', 'the app process was ended and the installed exe started again', { pid: live.pid, where: await evalJS(live.cdp, WHERE_AM_I) });
      return live.cdp;
    },
    async reopen(cdp) {
      const before = { pid: live.pid, sidecarPid: live.sidecarPid };
      const close = { kind: 'window-close', shellPidBefore: before.pid, sidecarPidBefore: before.sidecarPid };
      const mark = L.parseStartupLog(drivers.readStartupLog()).lineCount;
      const snap = procs();
      const wins = L.starnetWindows(drivers.listWindows(), snap.shell.map((p) => p.pid));
      if (!wins.length) throw new Error('no visible "StarNet" window to close');
      drivers.closeWindow(wins[0].hwnd);   // WM_CLOSE: what the title bar X sends
      const gone = await L.pollUntil(async () => { const s = procs(); return { ok: s.shell.length === 0 && s.sidecar.length === 0, value: s }; }, { timeoutMs: 45000, intervalMs: 500, sleep, now: () => Date.now() });
      const log = L.parseStartupLog(drivers.readStartupLog(), mark);
      close.branch = L.closeBranch(log.closeLines); close.closeLog = log.closeLines; close.quitOnClose = gone.ok;
      let how = 'WM_CLOSE to the StarNet window; the app quit; the installed exe was started again';
      if (!gone.ok) {
        /* the shell stayed resident (a saved, armed routine is background work): reopen it the way a user does, read what it
           shows, then end the process so the next read comes from a cold start and the file on disk */
        drivers.launch(exe);
        const revealed = await L.pollUntil(async () => { const s = procs(); const w = L.starnetWindows(drivers.listWindows(), s.shell.map((p) => p.pid)); return { ok: w.length > 0 && s.shell.length === 1, value: { shells: s.shell.map((p) => p.pid), windows: w.length } }; }, { timeoutMs: 30000, intervalMs: 500, sleep, now: () => Date.now() });
        close.resident = { revealedBySecondLaunch: revealed.ok, shells: revealed.value && revealed.value.shells, samePid: !!(revealed.value && revealed.value.shells && revealed.value.shells[0] === before.pid) };
        try {
          await evalJS(cdp, "StationUI.openTerm('automation','routines'); true");
          const ui = await readRoutines(cdp, evalJS); const api = await evalJS(cdp, READ_API);
          close.resident.readback = { uiListed: matchRows(ui.rows, INPUT.prompt).length, uiRows: ui.rows.length, apiCount: matchJobs(api.jobs, INPUT.prompt).length };
        } catch (e) { close.resident.readbackError = String(e && e.message || e); }
        close.resident.endedPids = stopAll();
        receipt.simulated.push('The window close left the app resident (branch "' + close.branch + '"). After reading the revealed window, the app process tree was ended by pid so the final read is a cold start: the tray Quit item cannot be scripted.');
        how = 'WM_CLOSE to the StarNet window; the app stayed resident (' + close.branch + '); a second launch revealed it; then its processes were ended by pid and the installed exe was started again';
        await L.pollUntil(async () => { const s = procs(); return { ok: s.shell.length === 0 && s.sidecar.length === 0 }; }, { timeoutMs: 30000, intervalMs: 500, sleep, now: () => Date.now() });
      }
      try { cdp.ws.close(); } catch { /* closed */ }
      live = await launch({ crew: 2 });
      await reachFloor(live.cdp, 'the reopened app did not reach the station floor');
      close.shellPidAfter = live.pid; close.sidecarPidAfter = live.sidecarPid;
      const restarted = live.pid !== before.pid && (live.sidecarPid == null || live.sidecarPid !== before.sidecarPid);
      return { cdp: live.cdp, restarted, detail: 'shell pid ' + before.pid + ' -> ' + live.pid + ', station pid ' + before.sidecarPid + ' -> ' + live.sidecarPid, how, close };
    },
    async finish(cdp) {
      try { if (cdp) cdp.ws.close(); } catch { /* closed */ }
      try { const log = path.join(appDataDir, L.STARTUP_LOG); if (fs.existsSync(log)) { fs.copyFileSync(log, path.join(outDir, 'startup.log')); receipt.evidence.files.push('startup.log'); } } catch { /* evidence only */ }
      stopAll();
    },
  };
}

/** main() rejected outside its own receipt path (a module that would not load, an evidence folder that could not be made):
 *  leave a receipt anyway when --out names a folder, so an aborted run still says in the artifact that nothing was observed.
 *  Never over a receipt main() already wrote. */
export function writeAbortReceipt(argv, error) {
  const a = parseArgs(argv);
  if (!a.out || a.out === true) return null;
  const file = path.join(path.resolve(String(a.out)), 'installed-journey-receipt.json');
  if (fs.existsSync(file)) return null;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({
    schema: RECEIPT_SCHEMA, journey: JOURNEY, bug: BUG, generatedAt: new Date().toISOString(),
    evidenceClass: a.mode === 'installed' ? 'installed' : 'dry-run-dev-station',
    verdict: 'INVALID', failed: ['driver-abort'], expected: EXPECTED,
    note: 'The driver stopped before the journey began. Nothing was observed on the app.',
    error: String(error && error.stack || error), actions: [], observed: {}, checks: {}, limits: LIMITS.slice(),
  }, null, 2) + '\n');
  return file;
}

const INVOKED_DIRECTLY = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (INVOKED_DIRECTLY) main().catch((e) => {
  console.error(e && e.stack || e);
  try { const f = writeAbortReceipt(process.argv.slice(2), e); if (f) console.error('[journey] abort receipt -> ' + f); } catch (w) { console.error('[journey] no abort receipt could be written: ' + (w && w.message || w)); }
  process.exit(3);
});
