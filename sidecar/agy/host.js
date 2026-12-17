/* sidecar/agy/host.js — the user's own Antigravity CLI (`agy`) on this computer: find it, ask it what it knows, start it.

   StarNet NEVER holds an Antigravity credential and never opens agy's files (~/.gemini/antigravity*): agy signs itself in
   (`agy acp --login` opens Google's page in the person's browser) and keeps its own sign-in. Everything StarNet learns it
   learns by ASKING agy: `agy --version`, `agy usage --json` (the plan's 5-hour and weekly windows), and the ACP
   handshake's own model and mode lists. Antigravity terms §6: no token use outside agy, no modified harness, no spoofed
   client (this module never passes --override_user_agent_name or --cloud_code_endpoint).

   makeAgyHost({ spawn?, execFile?, env?, platform?, fs?, bin?, breakaway? }) -> {
     command() -> { file, args: [] } | null       the agy binary (STARNET_AGY_BIN, PATH, then where Google's installer puts it)
     installed() -> bool
     childEnv() -> env                            the station-free env every agy process runs with (below)
     version() -> Promise<string>                 '' when it can't answer
     usage() -> Promise<{ ok, signedIn, groups, error? }>   parsed `agy usage --json`
     models() -> Promise<{ ok, models: [{ id, name }], error? }>   parsed `agy models` (the plan's live model list)
     acpArgs(fence) -> [string]                   `acp` + the reach fence's flags (runner.js READ THE FENCE)
     spawnAcp(fence, cwd) -> ChildProcess
     login() -> ChildProcess                      `agy acp --login`, tethered outside the station job (breakaway.js)
     killTree(child)
   }

   CHILD ENV. agy runs commands of its own, so its env is built like an agent shell's: the station-secret strip
   (child-env.js: STARNET_/SKYNET_ names, the service-key names the sidecar exported, any held secret VALUE), then every
   secret-SHAPED name on top (…_KEY, …_TOKEN, …_SECRET, ANTHROPIC_/OPENAI_/GEMINI_ keys): agy never inherits a provider key,
   so it always runs on the plan the person signed it into and never quietly bills an API key they exported elsewhere. */
'use strict';
const path = require('path');
const { note: failNote } = require('../failopen.js');

const SECRET_NAME_RE = /(?:^|_)(?:TOKEN|KEY|SECRET|PASSWORD|PASS|AUTH|BEARER|COOKIE|CREDENTIAL)(?:_|$)|(?:APIKEY|ACCESSTOKEN|ACCESSKEY|SECRETKEY|AUTHTOKEN|APITOKEN|PRIVATEKEY|PASSWD)|(?:^|_)PAT(?:_|$)/i;
const HOOK_NAME_RE = /^(?:NODE_OPTIONS|NODE_PATH|ELECTRON_RUN_AS_NODE)$/i;

/* The reach fence, as agy's own flags (Andrew 12-09: agy follows StarNet's per-agent posture):
     ask        -> agy's default mode in its sandbox: every risky step comes back to StarNet's approval card
     project    -> FULL ACCESS fenced to a trusted project: sandboxed, the project folders added, edits there need no ask
     host       -> FULL ACCESS on THIS COMPUTER (untainted, the owner's own run): agy never asks
   Anything unrecognised is 'ask' — fail-closed. */
function fenceFlags(fence) {
  const f = fence && typeof fence === 'object' ? fence : {};
  const mode = f.mode === 'host' || f.mode === 'project' ? f.mode : 'ask';
  const dirs = (Array.isArray(f.dirs) ? f.dirs : []).map(d => String(d || '').trim()).filter(Boolean).slice(0, 16);
  if (mode === 'host') return ['--dangerously-skip-permissions'];
  const out = ['--sandbox'];
  if (mode === 'project') for (const d of dirs) out.push('--add-dir', d);
  return out;
}
function fenceMode(fence) { const m = fence && fence.mode; return m === 'host' || m === 'project' ? m : 'ask'; }

/* `agy usage --json` -> the plan's windows. The JSON's command.data.groups is the structured form; only explicit authentication
   errors prove sign-out. The auth route distinguishes an inconclusive probe from a confirmed sign-out. */
function parseUsage(stdout) {
  let j;
  try { j = JSON.parse(String(stdout || '').trim()); } catch (e) { return { ok: false, signedIn: false, groups: [], error: 'agy usage did not answer in JSON' }; }
  const data = j && j.command && j.command.data;
  const groups = (data && Array.isArray(data.groups) ? data.groups : []).map(g => ({
    name: String((g && g.name) || ''),
    buckets: (g && Array.isArray(g.buckets) ? g.buckets : []).map(b => ({
      id: String((b && b.id) || ''), window: String((b && b.window) || ''), name: String((b && b.name) || ''),
      remaining: typeof (b && b.remaining_fraction) === 'number' ? Math.max(0, Math.min(1, b.remaining_fraction)) : null,
      resetAt: String((b && b.reset_time) || '')
    }))
  })).filter(g => g.name);
  const ok = !!j && String(j.status || '') === 'SUCCESS';
  return { ok, signedIn: ok && groups.length > 0, groups, error: ok ? undefined : String((j && (j.error || j.response)) || 'agy usage failed').slice(0, 200) };
}

/* `agy models` -> one `<id>\t<name>` row per model after a "Fetching available models..." line (agy 1.5.28). An id is
   agy's own model id, the same one ACP's session/set_model takes. */
function parseModels(stdout) {
  const out = [], seen = new Set();
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const m = /^([a-z0-9][a-z0-9._-]{1,80})\t(.{1,120})$/i.exec(line.trim());
    if (!m || seen.has(m[1])) continue;
    seen.add(m[1]); out.push({ id: m[1], name: m[2].trim() });
  }
  return out.slice(0, 200);
}

function makeAgyHost(opts) {
  opts = opts || {};
  const env = opts.env || process.env;
  const platform = opts.platform || process.platform;
  const fs = opts.fs || require('fs');
  const childEnvLib = require('../child-env.js');
  const cp = (opts.spawn && opts.execFile) ? null : childEnvLib.guardChildProcess(require('node:child_process'));
  const spawn = opts.spawn || cp.spawn;
  const execFile = opts.execFile || cp.execFile;

  function isFile(p) { try { return fs.statSync(p).isFile(); } catch (_) { return false; } }
  function which(name) {
    const exts = platform === 'win32' ? ['.exe', ''] : [''];
    for (const dir of String(env.PATH || env.Path || '').split(path.delimiter)) {
      if (!dir) continue;
      for (const ext of exts) { const p = path.join(dir, name + ext); if (isFile(p)) return p; }
    }
    return '';
  }
  function command() {
    const configured = String(opts.bin || env.STARNET_AGY_BIN || '').trim();
    // a JS stand-in (the test suite's fake agy) runs on the station's own Node; a real agy is a native binary
    if (configured) return !isFile(configured) ? null : /\.(c|m)?js$/i.test(configured) ? { file: process.execPath, args: [configured] } : { file: configured, args: [] };
    let bin = which('agy');
    if (!bin && platform === 'win32' && env.LOCALAPPDATA) {
      const native = path.join(env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe');   // where Google's Windows installer puts it
      if (isFile(native)) bin = native;
    }
    if (!bin && platform !== 'win32') {
      for (const dir of [env.HOME ? path.join(env.HOME, '.local', 'bin') : '', '/opt/homebrew/bin', '/usr/local/bin']) {
        if (dir && isFile(path.join(dir, 'agy'))) { bin = path.join(dir, 'agy'); break; }
      }
    }
    // a .cmd/.bat shim needs a shell to start; StarNet never spawns agy through one (argument quoting is a hole)
    if (!bin || /\.(cmd|bat)$/i.test(bin)) return null;
    return { file: bin, args: [] };
  }
  function childEnv() {
    const src = childEnvLib.stationChildEnv(env);
    const out = {};
    for (const k of Object.keys(src)) {
      if (SECRET_NAME_RE.test(k) || HOOK_NAME_RE.test(k) || childEnvLib.STATION_NAME_RE.test(k)) continue;
      if (src[k] != null) out[k] = String(src[k]);
    }
    // a session StarNet started never swaps its own binary mid-run (agy's troubleshooting docs: "true"); the person's terminal agy still updates
    out.AGY_CLI_DISABLE_AUTO_UPDATE = 'true';
    return out;
  }
  function run(args, timeoutMs) {
    const c = command();
    if (!c) return Promise.resolve({ ok: false, code: 'agy_not_installed', stdout: '', stderr: '' });
    return new Promise(resolve => {
      try {
        execFile(c.file, c.args.concat(args), { env: childEnv(), windowsHide: true, timeout: timeoutMs || 20000, maxBuffer: 1 << 20 },
          (err, stdout, stderr) => resolve({ ok: !err, code: err ? String(err.code || 'agy_failed') : '', stdout: String(stdout || ''), stderr: String(stderr || '') }));
      } catch (e) { resolve({ ok: false, code: 'agy_failed', stdout: '', stderr: String(e && e.message || e) }); }
    });
  }
  async function version() {
    const r = await run(['--version'], 10000);
    const m = /\d+\.\d+\.\d+/.exec(r.stdout);
    return m ? m[0] : '';
  }
  async function usage() {
    const r = await run(['usage', '--json'], 30000);
    if (r.code === 'agy_not_installed') return { ok: false, signedIn: false, groups: [], error: 'agy is not installed' };
    const parsed = parseUsage(r.stdout);
    if (!r.ok && parsed.signedIn) return { ok: false, signedIn: false, groups: [], error: 'agy usage failed' };
    return parsed;
  }
  async function models() {
    const r = await run(['models'], 40000);
    if (r.code === 'agy_not_installed') return { ok: false, models: [], error: 'agy is not installed' };
    const list = parseModels(r.stdout);
    return list.length ? { ok: true, models: list } : { ok: false, models: [], error: String(r.stderr || r.stdout || 'agy models gave no list').trim().slice(0, 200) };
  }
  function acpArgs(fence) { return ['acp'].concat(fenceFlags(fence)); }
  function spawnAcp(fence, cwd) {
    const c = command();
    if (!c) throw Object.assign(new Error('Antigravity (agy) is not installed on this computer'), { code: 'agy_not_installed' });
    return spawn(c.file, c.args.concat(acpArgs(fence)), { cwd: cwd || undefined, env: childEnv(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  }
  function login() {
    const c = command();
    if (!c) throw Object.assign(new Error('Antigravity (agy) is not installed on this computer'), { code: 'agy_not_installed' });
    /* agy opens the person's BROWSER for Google's sign-in: run it TETHERED outside the station's kill-on-close job
       (breakaway.js, same as `claude auth login`), so closing StarNet never closes their browser. The login child gets the
       plain station-free env (it needs BROWSER and the like), never the secret-shaped strip's absence of anything it needs. */
    const { makeBreakaway } = require('../breakaway.js');
    const via = (opts.breakaway || makeBreakaway({ env, platform })).spawnVia((f, a, o) => spawn(f, a, o), { tether: true });
    return via(c.file, c.args.concat(['acp', '--login']), { env: childEnvLib.stationChildEnv(env), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  }
  function killTree(child) {
    if (!child || child.exitCode != null || child.signalCode != null) return;
    try {
      if (platform === 'win32' && child.pid) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
      else child.kill('SIGTERM');
    } catch (e) { failNote('agy.kill', e); try { child.kill(); } catch (e2) { failNote('agy.kill.direct', e2); } }
  }
  return { command, installed: () => !!command(), childEnv, version, usage, models, acpArgs, spawnAcp, login, killTree };
}

module.exports = { makeAgyHost, fenceFlags, fenceMode, parseUsage, parseModels, SECRET_NAME_RE };
