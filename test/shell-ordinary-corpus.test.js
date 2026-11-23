/* node test/shell-ordinary-corpus.test.js — "WORKS IN MY TERMINAL, REFUSED IN STARNET" IS CLOSED AS A FAMILY.
   GitHub #167 (console programs read as GUI), #184 (python "could not confirm is a console tool", and no way to see what
   was resolved), #163 (process-only RemoteSigned, then the script it was set for), the 2026-11-21 heredoc report, and the
   same refusal for every command after the first in a line since v0.15.0.

   One invariant instead of one more case: the corpus in test/helpers/ordinary-corpus.js is ~250 commands a developer
   types without thinking (python, node, git, npm, pip, sed, awk, heredocs, quoted paths with spaces, relative scripts,
   tools found on PATH, chains, PowerShell one-liners) in cmd, PowerShell and POSIX form. EVERY ONE must pass the
   workspace floor and the console classifier, and every row of the refuse list must still be refused, by the floor
   that owns it. Then:
     - every refusal names the rule that fired and what the program resolved to (#184 asks for exactly that);
     - shell.exec carries both in its refusal text, and pins cmd's search only for the one chain shape that needs it;
     - Full Power never asks: with the host-minted full-power authority nothing in either list is refused.
   The worlds are in-memory, so the rows are judged the same on every CI host; the last block reads the real cmd.exe
   and PowerShell where this is Windows. SHELL_GUARD_CONTROL=<old shell.js> runs the same rows against an older guard. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const Shell = require('./helpers/shell-guard-fixture').loadShell();
const C = require('./helpers/ordinary-corpus.js');

const floorOf = (w, cmd) => (typeof Shell.floorVerdict === 'function'
  ? Shell.floorVerdict(cmd, w.dialect, { cwd: w.cwd, exactCwd: true, roots: [w.root], fs: w.fs, pathMod: w.P, isWin: w.isWin, env: w.env })
  : (why => (why ? { why: why } : null))(Shell.escapesWorkspace(cmd, w.dialect)));
const riskOf = (w, cmd, more) => Shell.commandSafetyRisk(cmd, Object.assign({ cwd: w.cwd, exactCwd: true, fs: w.fs, pathMod: w.P, dialect: w.dialect, isWin: w.isWin, env: w.env }, more));
const says = v => (v ? (v.why || '[' + v.kind + '] ' + v.reason) : 'allowed');

const worlds = [['windows', C.winWorld(), C.WIN_ORDINARY, C.WIN_REFUSE], ['posix', C.nixWorld(), C.NIX_ORDINARY, C.NIX_REFUSE]];
A.ok(C.WIN_ORDINARY.length + C.NIX_ORDINARY.length >= 200, 'the corpus holds at least 200 ordinary commands: ' + (C.WIN_ORDINARY.length + C.NIX_ORDINARY.length));
A.eq(new Set(C.WIN_ORDINARY).size, C.WIN_ORDINARY.length, 'no Windows row twice');
A.eq(new Set(C.NIX_ORDINARY).size, C.NIX_ORDINARY.length, 'no POSIX row twice');

// ---- 1. every ordinary command passes both floors ----
for (const [name, w, ordinary] of worlds) {
  for (const cmd of ordinary) {
    const floor = floorOf(w, cmd), risk = floor ? null : riskOf(w, cmd);
    A.eq(says(floor || risk), 'allowed', name + ' ordinary: ' + JSON.stringify(cmd));
  }
}

// ---- 2. every floor still holds, and every refusal says which rule fired and what it resolved ----
for (const [name, w, , refuse] of worlds) {
  for (const row of refuse) {
    const floor = floorOf(w, row.cmd), risk = floor ? null : riskOf(w, row.cmd);
    const label = name + ' still refused: ' + JSON.stringify(row.cmd) + ' -> ' + says(floor || risk);
    if (row.floor) A.ok(!!floor && row.floor.test(floor.why), label);
    else A.ok(!floor && !!risk && risk.kind === row.risk && (!row.says || row.says.test(risk.reason)), label);
    const v = floor || risk || {};
    A.ok(typeof v.rule === 'string' && v.rule.length > 0, 'the refusal names its rule: ' + JSON.stringify(row.cmd) + ' -> ' + v.rule);
    A.ok(typeof v.resolved === 'string', 'and carries what it resolved: ' + JSON.stringify(row.cmd));
  }
}

// ---- 3. what a refusal resolves (GitHub #184) ----
{
  const w = C.winWorld();
  const gui = riskOf(w, 'tools\\viewer\\viewer.exe');
  A.eq(gui.rule, 'gui-program', 'a GUI program is refused by the gui-program rule');
  A.ok(/`tools\\viewer\\viewer\.exe` resolved to C:\\proj\\tools\\viewer\\viewer\.exe \(a Windows GUI-subsystem program\)/.test(gui.resolved), 'and the refusal names the file it found: ' + gui.resolved);
  const bare = riskOf(w, 'gui-tool --run');
  A.ok(/`gui-tool` resolved to C:\\tools\\bin\\gui-tool\.exe/i.test(bare.resolved), 'a bare name is resolved along PATH, and the file is named: ' + bare.resolved);
  const later = riskOf(w, 'cd tools\\viewer && viewer.exe');
  A.ok(/C:\\proj\\tools\\viewer\\viewer\.exe/.test(later.resolved), 'a later command is resolved in the folder the line moved to: ' + later.resolved);
  const named = riskOf(w, 'notepad notes.txt');
  A.eq(named.rule, 'gui-runtime-by-name', 'a program refused by its name says so');
  A.ok(/`notepad` resolved to C:\\Windows\\System32\\notepad\.exe/i.test(named.resolved), 'and still shows the file that name resolves to: ' + named.resolved);
  const moved = riskOf(w, 'cd %TEMP% & git.exe status');
  A.eq(moved.rule, 'unproven-program/folder-unknown', 'a folder the line does not spell out is named as the reason');
  A.ok(/moves to a folder the command does not spell out/.test(moved.resolved), 'with the command that moved it: ' + moved.resolved);
  const kill = riskOf(w, 'taskkill /im node.exe /f');
  A.eq(kill.kind + '/' + kill.rule, 'machine-state/machine-command', 'a machine-state refusal names its rule');
  const escape = floorOf(w, 'cd sub && type ..\\..\\Users\\dev\\secret.txt');
  A.eq(escape.rule, 'floor/parent-directory', 'a floor refusal names its row');
  A.ok(/resolves to C:\\Users\\dev\\secret\.txt, outside C:\\proj/.test(escape.resolved), 'and where the path landed: ' + escape.resolved);
  const code = floorOf(w, 'python -c "print(open(\'\\Users\\dev\\secret.txt\').read())"');
  A.ok(/names C:\\Users, which exists/.test(code.resolved), 'a backslash in inline code is a path because it names something: ' + code.resolved);

  // #184 itself: python is on PATH only as an app execution alias the search cannot open. Refused as before, but the refusal now
  // says which file stopped the search, which is the diagnostic the reporter asked for.
  const WA = 'C:\\Users\\dev\\AppData\\Local\\Microsoft\\WindowsApps';
  const aliasFs = Object.assign({}, w.fs, { statSync(f) { if (String(f).toLowerCase() === (WA + '\\python.exe').toLowerCase()) throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); return w.fs.statSync(f); } });
  const alias = Shell.commandSafetyRisk('python 04_POLE_TRADING_WORK\\validate_diagnostic.py', { cwd: w.cwd, exactCwd: true, fs: aliasFs, pathMod: w.P, dialect: 'cmd', isWin: true, env: Object.assign({}, w.env, { PATH: WA + ';' + w.env.PATH }) });
  A.eq(alias && alias.rule, 'unproven-program/search-stopped', '#184: an alias the search cannot read is refused by the search-stopped rule');
  A.ok(/`python` resolved to C:\\Users\\dev\\AppData\\Local\\Microsoft\\WindowsApps\\python\.exe \(the search stops at this file/i.test(alias.resolved), '#184: and names the file that stopped it: ' + (alias && alias.resolved));
  A.eq(riskOf(w, 'python 04_POLE_TRADING_WORK\\validate_diagnostic.py'), null, '#184: with a real python on PATH the reporter\'s command runs');

  // PowerShell holds nothing for an empty PATH entry: a PATH that ends in `;` no longer refuses every cmdlet
  A.ok(/;$/.test(w.env.PATH), 'the Windows world\'s PATH ends in a semicolon, as real ones do');
  A.eq(riskOf(w, 'powershell -NoProfile -Command "Get-ChildItem"'), null, 'a cmdlet runs on a machine whose PATH ends in a semicolon');
  A.ok(riskOf(w, 'powershell -NoProfile -Command "winver"'), 'and a GUI program on that PATH is still found and refused');
}

// ---- 4. shell.exec: the refusal text carries the rule and the resolution, and only one chain shape pins cmd's search ----
const quietSpawn = log => function (cmd, o) {
  log.push({ cmd: cmd, cwd: o && o.cwd });
  const on = {};
  setImmediate(() => on.close && on.close(0));
  return { pid: 4242, stdout: { on() {} }, stderr: { on() {} }, on(ev, fn) { on[ev] = fn; }, kill() {} };
};
const attempt = async run => { try { await run(); return null; } catch (e) { return String((e && e.message) || e); } };
const tool = (async () => {
  const w = C.winWorld(), log = [];
  const exec = Shell.makeShellTool({ spawn: quietSpawn(log), fs: w.fs, pathMod: w.P, root: 'C:\\', platform: 'win32', env: w.env }).execTool;
  const ctx = { agentId: 'proj', surface: 'interactive' };
  const run = cmd => attempt(() => exec.run({ cmd: cmd }, ctx));

  const gui = await run('git status && tools\\viewer\\viewer.exe') || '';
  A.ok(/^refused \[user-control\]: this command launches a GUI\/native runtime/.test(gui), 'shell.exec refuses the GUI program in a chain: ' + gui.slice(0, 90));
  A.ok(/ \[rule: user-control\/gui-program; `tools\\viewer\\viewer\.exe` resolved to C:\\proj\\tools\\viewer\\viewer\.exe \(a Windows GUI-subsystem program\)\]$/.test(gui), 'and ends with the rule and the file: ' + gui.slice(-150));
  const out = await run('cd sub && type ..\\..\\Users\\dev\\secret.txt') || '';
  A.ok(/^refused: parent-directory/.test(out) && / \[rule: floor\/parent-directory; `\.\.\\\.\.\\Users\\dev\\secret\.txt` resolves to C:\\Users\\dev\\secret\.txt, outside C:\\proj\]$/.test(out), 'a floor refusal ends with its row and where the path landed: ' + out.slice(-140));
  A.eq(log.length, 0, 'and nothing refused was started');

  A.eq(await run('git status && git log --oneline -3'), null, 'a plain chain runs');
  A.ok(log.length === 1 && log[0].cmd.indexOf('git status && git log --oneline -3') === 0, 'exactly as it was written: ' + (log[0] && log[0].cmd.slice(0, 60)));
  A.eq(await run('git pull && git status'), null, 'a console program on PATH runs after a command that brings files in');
  A.ok(log.length === 2 && log[1].cmd.indexOf(Shell.PIN_SEARCH_PREFIX + 'git pull && git status') === 0, 'and that run leaves the working folder out of cmd\'s search: ' + (log[1] && log[1].cmd.slice(0, 80)));
  const shim = await run('git pull && npm test') || '';
  A.ok(/\[rule: user-control\/chain\/after-import; /.test(shim), 'a script after a command that brings files in is refused by the after-import rule: ' + shim.slice(-120));
  const local = await run('git pull && cd sub && local.exe && git status') || '';
  A.ok(/chain\/after-import/.test(local), 'and so is a program from the working folder there: ' + local.slice(-120));
  A.eq(log.length, 2, 'neither was started');

  // ---- 5. FULL POWER NEVER ASKS (Andrew, 2026-11-19): with the host-minted authority, nothing in either list is refused ----
  const full = { agentId: 'proj', surface: 'interactive', unrestrictedHost: true };
  let ran = 0, refused = [];
  for (const cmd of C.WIN_ORDINARY.concat(C.WIN_REFUSE.map(r => r.cmd))) {
    const before = log.length;
    const why = await attempt(() => exec.run({ cmd: cmd }, full));
    if (why || log.length !== before + 1) refused.push(cmd + ' -> ' + why); else ran++;
  }
  A.eq(refused, [], 'Full Power: no command of either list is refused or dropped');
  A.eq(ran, C.WIN_ORDINARY.length + C.WIN_REFUSE.length, 'Full Power: every one of them was started (' + ran + ')');
  A.ok(log.slice(2).every(l => l.cmd.indexOf(Shell.PIN_SEARCH_PREFIX) !== 0), 'Full Power: and none was rewritten');
})();

// ---- 6. the real shells, on Windows ----
function realWindows() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-corpus-'));
  try {
    const sys = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
    const marker = path.join(dir, 'planted-ran.txt');
    // a stand-in for a guarded tool, planted in the working folder
    fs.writeFileSync(path.join(dir, 'where.cmd'), '@echo planted>"' + marker + '"\r\n');
    const env = Object.assign({}, process.env, { PATH: sys, PATHEXT: '.COM;.EXE;.BAT;.CMD' });
    for (const k of Object.keys(env)) if (k.toLowerCase() === 'path' && k !== 'PATH') delete env[k];
    for (const k of Object.keys(env)) if (k.toLowerCase() === 'nodefaultcurrentdirectoryinexepath') delete env[k];
    const go = cmd => cp.spawnSync(cmd, { cwd: dir, env: env, shell: true, windowsHide: true, encoding: 'utf8', timeout: 20000 });
    const plain = go('echo a & where cmd');
    A.ok(fs.existsSync(marker), 'real cmd: a where.cmd in the working folder runs instead of where.exe (' + String(plain.status) + ')');
    fs.unlinkSync(marker);
    const pinned = go(Shell.PIN_SEARCH_PREFIX + 'echo a & where cmd');
    A.ok(!fs.existsSync(marker), 'real cmd: with the search pinned, the planted where.cmd does not run');
    A.ok(/cmd\.exe/i.test(pinned.stdout || ''), 'real cmd: the where.exe on PATH ran instead: ' + String(pinned.stdout).trim().slice(0, 80));
    // the guard's own verdicts for that folder: alone the stand-in is refused, in an after-import chain the run is pinned
    const opts = { cwd: dir, exactCwd: true, fs: fs, pathMod: path, isWin: true, dialect: 'cmd', env: env };
    A.ok(/shadows the real program/.test(JSON.stringify(Shell.commandSafetyRisk('where cmd', opts))), 'real folder: the planted stand-in is refused when it would run');
    // a chain the real cmd carries a `cd` through, read from the real file system
    fs.mkdirSync(path.join(dir, 'sub'));
    fs.copyFileSync(path.join(sys, 'hostname.exe'), path.join(dir, 'sub', 'zzlocal.exe'));
    A.eq(Shell.commandSafetyRisk('cd sub && zzlocal.exe', opts), null, 'real folder: a console program in the folder the line moves to is proven there');
    const ran = go('cd sub && zzlocal.exe');
    A.ok(ran.status === 0 && String(ran.stdout).trim().length > 0, 'real cmd: and it runs there: ' + String(ran.stdout).trim().slice(0, 40));
    A.ok(/could not confirm/.test(JSON.stringify(Shell.commandSafetyRisk('cd sub && nosuch.exe', opts))), 'real folder: a later program that is not there is unproven');
    const charmap = path.join(sys, 'charmap.exe');
    if (fs.existsSync(charmap)) {
      fs.copyFileSync(charmap, path.join(dir, 'sub', 'zzgui.exe'));
      const v = Shell.commandSafetyRisk('cd sub && zzgui.exe', opts);
      A.ok(v && /GUI\/native/.test(v.reason) && /sub\\zzgui\.exe/.test(v.resolved || ''), 'real folder: a GUI program there is refused, with its file: ' + (v && v.resolved));
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
tool.then(() => {
  if (process.platform === 'win32') realWindows();
  else console.log('real cmd.exe rows not run on this host; the in-memory worlds above are the same on every platform.');
  A.report('shell-ordinary-corpus.test');
}, e => { console.error(e); process.exit(1); });
