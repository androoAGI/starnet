'use strict';
/* A BACKSLASH IN A POSIX SHELL IS AN ESCAPE, NOT A PATH (support 11-21, StarNet 0.15.4 on macOS).
   A Python heredoc saving public documentation was refused as "UNC paths (\\server) are not allowed", then, after its
   text was reworded, as "drive-root paths (\…) are not allowed". The shell floor (shell.js FLOOR_RULES) read a quote
   followed by `\\n` as a \\server path and one followed by `\t` / `\+` as a drive-root path, on every host. Those two
   forms are paths only to a Windows shell. This test drives the floor and the real shell.exec / verify.run over the
   reported shapes:
     - a command that runs in a POSIX shell (macOS / Linux locally, a Docker or SSH workspace anywhere) is not refused
       for a backslash escape, and still is for `..`, C:\… and the protected control files;
     - a command that runs in cmd.exe (local Windows), or a caller that names no shell, keeps every row, as before. */
const A = require('./_assert.js');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Shell = require('../sidecar/tools/builtin/shell.js');
const { makeShellTool, escapesWorkspace, FLOOR_RULES } = Shell;
const { echoMarker } = require('./helpers/shell-marker.js');

// the report's shapes: escapes inside quoted text, never a folder
const ESCAPES = {
  'a heredoc string holding an escaped backslash-n': "python3 - <<'PY'\ntext = '\\\\nliteral'\nopen('docs-archive/a.txt','w').write(text)\nPY",
  'echo -e with a tab escape': "echo -e '\\tindented' > notes.txt",
  'sed with an escaped plus': "sed -e 's/ \\+/ /g' in.txt > out.txt",
  'printf with a quoted escape': 'printf "\\\\n" > out.txt',
};
// real escapes from the workspace, refused in every shell
const STILL_REFUSED = {
  'cat ../secret': 'parent-directory',
  'type C:\\Users\\x': 'drive-absolute',
  'cat .checkpoints/x': 'protected harness control file',
};
const WIN_ONLY = { 'type \\\\server\\share\\x': 'UNC paths', 'type \\Users\\x': 'drive-root paths', 'cd \\': 'drive-root paths' };

// 1. the bug: every escape above is refused when the shell is not named (the shipped floor) or is cmd.exe
for (const [name, cmd] of Object.entries(ESCAPES)) {
  A.ok(escapesWorkspace(cmd) !== null, 'unnamed shell keeps every row: ' + name + ' is refused (the report)');
  A.ok(escapesWorkspace(cmd, 'cmd') !== null, 'cmd.exe keeps every row: ' + name + ' is refused');
  A.eq(escapesWorkspace(cmd, 'posix'), null, 'a POSIX shell reads it as an escape: ' + name);
}
for (const [cmd, why] of Object.entries(STILL_REFUSED)) {
  A.ok(String(escapesWorkspace(cmd, 'posix')).indexOf(why) >= 0, 'a POSIX shell still refuses ' + cmd);
  A.ok(String(escapesWorkspace(cmd, 'cmd')).indexOf(why) >= 0, 'cmd.exe still refuses ' + cmd);
}
for (const [cmd, why] of Object.entries(WIN_ONLY)) {
  A.ok(String(escapesWorkspace(cmd, 'cmd')).indexOf(why) >= 0, 'cmd.exe still refuses the Windows path ' + cmd);
  A.ok(String(escapesWorkspace(cmd)).indexOf(why) >= 0, 'an unnamed shell still refuses ' + cmd);
  A.ok(String(escapesWorkspace(cmd, 'powershell')).indexOf(why) >= 0, 'PowerShell still refuses ' + cmd);
}
A.eq(FLOOR_RULES.filter(r => r.winShell).map(r => r.why.split(' (')[0]), ['UNC paths', 'drive-root paths'], 'exactly the two backslash-rooted rows are Windows-shell rows');

// 2. through the real shell.exec and verify.run, by the shell each run uses
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-posix-esc-'));
function fakeEnv(backendId, home) {
  const calls = [];
  return {
    calls,
    backendId,
    ensureWorkspace: aid => { const d = path.join(root, backendId, aid); fs.mkdirSync(d, { recursive: true }); return d; },
    workspaceRoot: aid => path.join(root, backendId, aid),
    getCwd: () => home,
    rememberCwd: () => {},
    execute: o => {
      calls.push(o);
      return Promise.resolve({ out: 'ok\n' + echoMarker(o.cmd, home, 0), exitCode: 0, ms: 0, truncated: false, timedOut: false, aborted: false });
    }
  };
}
const attempt = async f => { try { return { ok: true, v: await f() }; } catch (e) { return { ok: false, e }; } };
const clock = { now: () => 0 };

(async () => {
  try {
    const cmd = ESCAPES['a heredoc string holding an escaped backslash-n'];
    // a Docker workspace runs /bin/sh even on a Windows host
    const docker = fakeEnv('docker', '/workspace');
    const dockerShell = makeShellTool({ environment: docker, clock, platform: 'win32' }).execTool;
    const d = await attempt(() => dockerShell.run({ cmd }, { agentId: 'jere' }));
    A.ok(d.ok && docker.calls.length === 1, 'shell.exec in a Docker workspace (POSIX sh) runs the heredoc', d.e && d.e.message);
    const dTab = await attempt(() => dockerShell.run({ cmd: ESCAPES['echo -e with a tab escape'] }, { agentId: 'jere' }));
    A.ok(dTab.ok, 'and the tab escape the reworded request tripped on', dTab.e && dTab.e.message);
    const dUp = await attempt(() => dockerShell.run({ cmd: 'cat ../secret' }, { agentId: 'jere' }));
    A.ok(!dUp.ok && /refused: parent-directory/.test(dUp.e.message), 'and still refuses a parent-directory path there');

    // a local Mac / Linux run
    const local = fakeEnv('local', root);
    const macShell = makeShellTool({ environment: local, clock, platform: 'darwin' }).execTool;
    const m = await attempt(() => macShell.run({ cmd }, { agentId: 'jere' }));
    A.ok(m.ok && local.calls.length === 1, 'shell.exec on macOS runs the heredoc', m.e && m.e.message);

    // a local Windows run (cmd.exe) is held to the whole floor, exactly as before
    const winLocal = fakeEnv('local', root);
    const winShell = makeShellTool({ environment: winLocal, clock, platform: 'win32' }).execTool;
    const w = await attempt(() => winShell.run({ cmd: 'type \\Users\\andro\\secret.txt' }, { agentId: 'jere' }));
    A.ok(!w.ok && /refused: drive-root paths/.test(w.e.message) && winLocal.calls.length === 0, 'shell.exec in cmd.exe still refuses a drive-root path and never runs it');
    const wu = await attempt(() => winShell.run({ cmd: 'dir \\\\server\\share' }, { agentId: 'jere' }));
    A.ok(!wu.ok && /refused: UNC paths/.test(wu.e.message), 'and a UNC path');

    // verify.run follows the same shell
    const { makeVerifyTool } = require('../sidecar/tools/builtin/verify.js');
    const vEnv = fakeEnv('docker', '/workspace');
    const vTool = makeVerifyTool({ environment: vEnv, clock, platform: 'win32', fs, pathMod: path, root }).verifyTool;
    const v = await attempt(() => vTool.run({ cmd: ESCAPES['sed with an escaped plus'] }, { agentId: 'jere' }));
    A.ok(v.ok && vEnv.calls.length === 1, 'verify.run in a POSIX shell runs a sed escape', v.e && v.e.message);
    const wEnv = fakeEnv('local', root);
    const wTool = makeVerifyTool({ environment: wEnv, clock, platform: 'win32', fs, pathMod: path, root }).verifyTool;
    const wv = await attempt(() => wTool.run({ cmd: 'type \\Users\\x' }, { agentId: 'jere' }));
    A.ok(!wv.ok && /refused: drive-root paths/.test(wv.e.message) && wEnv.calls.length === 0, 'verify.run in cmd.exe still refuses a drive-root path');
  } finally {
    try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) {}
  }
  A.report('shell-posix-escapes');
})().catch(e => { console.error(e); process.exitCode = 1; });
