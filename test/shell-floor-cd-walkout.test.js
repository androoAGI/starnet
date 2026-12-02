'use strict';
/* A CHAIN THAT WALKS OUT OF ITS FOLDERS IS REFUSED BY WHERE IT RUNS (review 11-23, before 0.15.5).
   The shell floor (shell.js floorOfHead) reads the words a command spells: `cd .. && type secret.txt` is refused by its
   `..` word. cmd.exe also takes `cd..`, `cd\Users`, `chdir\Windows` and `cd.\..\..` with no space; the shell-floor lane
   exempted those heads from the unproven-program check (isCmdSearchHead), and nothing else refused them, so an agent
   fenced to its project folders could leave them and read or delete outside. resolveChain already knew the folder each
   step starts in. This test pins:
     - every walk-out spelling, on cmd.exe and a POSIX shell, is refused by the step that would run outside;
     - a chain that moves around INSIDE its folders still runs (no new refusal for ordinary work);
     - a caller that does not know where the command starts keeps the word rules only. */
const A = require('./_assert.js');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Shell = require('../sidecar/tools/builtin/shell.js');

const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'floor-walkout-'));
fs.mkdirSync(path.join(ws, 'sub', 'deep'), { recursive: true });
fs.mkdirSync(path.join(ws, 'build'), { recursive: true });
const start = path.join(ws, 'sub');
const isWin = process.platform === 'win32';

function verdict(cmd, dialect, o) {
  o = o || {};
  const P = dialect === 'posix' && !isWin ? path.posix : path;
  return Shell.floorVerdict(cmd, dialect, Object.assign({ fs, pathMod: P, cwd: start, exactCwd: true, roots: [ws], isWin, env: process.env }, o));
}

if (isWin) {
  // cmd.exe: the forms the review reproduced (each was allowed on the merged shell-floor lane)
  const OUT = [
    'cd.. && cd.. && type secret.txt',
    'cd\\Users && dir',
    'cd\\ && type Windows\\win.ini',
    'chdir\\Windows && del x.txt',
    'cd.\\..\\.. && type x',
    'cd/ && dir',
    'pushd .. && cd.. && dir',
    'cd .. && cd .. && type secret.txt',
    // alone: nothing in it runs outside, but the shell tool starts the run's next command where this one ended
    'cd\\Users',
    'cd\\ 2>nul',
    'cd\\Users 2>nul',
    'cd\\Users >nul && type .ssh\\id_rsa',
    'cd.. && cd..',
    'chdir\\Windows',
  ];
  for (const cmd of OUT) {
    const v = verdict(cmd, 'cmd');
    A.ok(!!v, 'cmd.exe: a chain that walks out is refused: ' + cmd);
    if (v) A.ok(/outside|parent-directory/.test(String(v.why) + ' ' + String(v.resolved)), 'and it says why: ' + cmd + ' -> ' + v.resolved);
  }
  // moving around inside the folders this run may use is ordinary work
  const IN = [
    'cd.. && dir',
    'cd .. && dir',
    'cd deep && dir',
    'cd deep && cd.. && dir',
    'cd.. && cd build && dir',
    'cd..',
    'mkdir out && cd out',
    'cd deep > log.txt && dir',
    'cd deep 2>&1 && dir',
    'git status && git log -1',
    'pushd deep && dir && popd && dir',
  ];
  for (const cmd of IN) A.eq(verdict(cmd, 'cmd'), null, 'cmd.exe: a chain that stays inside still runs: ' + cmd);
  // with no known start folder the word rules alone apply (as before): `cd..` reads as a word, not a path
  A.eq(Shell.floorVerdict('cd.. && cd.. && dir', 'cmd', { fs, pathMod: path, cwd: start, exactCwd: false, roots: [ws], isWin, env: process.env }),
    null, 'cmd.exe: an unknown start folder keeps the word rules only');
}

// a POSIX shell: `cd ../..` is a `..` word already; the step rule holds for the same walk
{
  const P = isWin ? null : path.posix;
  if (P) {
    A.ok(!!verdict('cd ../.. && cat secret.txt', 'posix'), 'POSIX: a chain that walks out is refused');
    A.ok(!!verdict('cd / && cat etc/passwd', 'posix'), 'POSIX: cd / then a relative read is refused');
    A.eq(verdict('cd .. && ls', 'posix'), null, 'POSIX: a chain that stays inside still runs');
    A.eq(verdict('cd deep && ls && cd ../.. && ls', 'posix'), null, 'POSIX: back to the start folder is inside');
  }
}

// A SANDBOX AGENT (Docker / Remote SSH) IS NOT FENCED BY HOST FOLDERS (integration audit 11-24). Its commands run in the
// sandbox's own tree (/workspace/...); the tool hands the floor a HOST folder standing in for that workspace (standIn). The
// cd fence resolved the sandbox's `cd /workspace/app` with the host's path rules, read it as leaving, and refused the most
// ordinary command such an agent runs. The fence is for a command whose folders are the host's.
{
  const hostCtx = { fs, pathMod: path, cwd: start, exactCwd: true, roots: [ws], isWin, env: process.env };
  const sandbox = cmd => Shell.floorVerdict(cmd, 'posix', Object.assign({ standIn: true }, hostCtx));
  for (const cmd of ['cd /workspace/app && npm test', 'cd /workspace/app', 'cd /tmp && ls', 'cd app && npm test'])
    A.eq(sandbox(cmd), null, 'sandbox: its own folders are not judged as host folders: ' + cmd);
  A.ok(!!Shell.floorVerdict('cd /workspace/app && npm test', 'posix', hostCtx), 'a local posix command that cds outside its folders is still refused (the fence itself is unchanged)');
}

// through the REAL shell.exec, built as the sidecar builds it (fs, pathMod, root, a local execution backend): a walk-out is
// refused and never handed to the backend; ordinary chains run
(async () => {
  // …and through the real tool on a sandbox backend: the sandbox's own absolute cd reaches the backend
  {
    const { echoMarker } = require('./helpers/shell-marker.js');
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'floor-sandbox-exec-'));
    const hostWs = path.join(base, 'docker', 'cell');
    const ran = [];
    const docker = {
      backendId: 'docker',
      ensureWorkspace: () => { fs.mkdirSync(hostWs, { recursive: true }); return hostWs; },
      workspaceRoot: () => hostWs, getCwd: () => '/workspace', rememberCwd: () => {},
      execute: o => { ran.push(o.cmd); return Promise.resolve({ out: 'ok\n' + echoMarker(o.cmd, '/workspace', 0), exitCode: 0, ms: 0, truncated: false, timedOut: false, aborted: false }); }
    };
    const cell = Shell.makeShellTool({ environment: docker, fs, pathMod: path, root: path.join(base, 'docker'), spawn: () => { throw new Error('no spawn'); }, clock: { now: () => 0 }, platform: process.platform }).execTool;
    for (const cmd of ['cd /workspace/app && npm test', 'npm test']) {
      const n = ran.length; let why = '';
      try { await cell.run({ cmd }, { agentId: 'cell' }); } catch (e) { why = String(e.message); }
      A.ok(ran.length === n + 1 && !/^refused: /.test(why), 'shell.exec on a sandbox backend runs: ' + cmd + (why ? ' -> ' + why.slice(0, 160) : ''));
    }
    fs.rmSync(base, { recursive: true, force: true });
  }
  if (isWin) {
    const { echoMarker } = require('./helpers/shell-marker.js');
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'floor-walkout-exec-'));
    const jail = path.join(base, 'local', 'jere');
    const ran = [];
    const local = {
      backendId: 'local',
      ensureWorkspace: () => { fs.mkdirSync(path.join(jail, 'sub'), { recursive: true }); return jail; },
      workspaceRoot: () => jail, getCwd: () => jail, rememberCwd: () => {},
      execute: o => { ran.push(o.cmd); return Promise.resolve({ out: 'ok\n' + echoMarker(o.cmd, jail, 0), exitCode: 0, ms: 0, truncated: false, timedOut: false, aborted: false }); }
    };
    const shell = Shell.makeShellTool({ environment: local, fs, pathMod: path, root: path.join(base, 'local'), spawn: () => { throw new Error('no spawn'); }, clock: { now: () => 0 }, platform: 'win32' }).execTool;
    const tryRun = async cmd => { const n = ran.length; try { await shell.run({ cmd }, { agentId: 'jere' }); return { ok: true, sent: ran.length > n }; } catch (e) { return { ok: false, sent: ran.length > n, why: String(e.message) }; } };
    for (const cmd of ['cd.. && cd.. && type secret.txt', 'cd\\Users && dir', 'chdir\\Windows && del x.txt', 'cd\\Users']) {
      const r = await tryRun(cmd);
      A.ok(!r.ok && !r.sent && /^refused: /.test(r.why), 'shell.exec refuses and never runs: ' + cmd + (r.why ? ' -> ' + r.why.slice(0, 120) : ''));
    }
    for (const cmd of ['cd sub && cd.. && dir', 'git status']) {
      const r = await tryRun(cmd);
      A.ok(r.ok && r.sent, 'shell.exec still runs: ' + cmd + (r.why ? ' -> ' + r.why.slice(0, 120) : ''));
    }
    fs.rmSync(base, { recursive: true, force: true });
  }
  fs.rmSync(ws, { recursive: true, force: true });
  A.report('shell-floor-cd-walkout');
})().catch(e => { console.error(e); process.exit(1); });
