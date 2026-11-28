/* node test/shell-posix-cd-options.test.js — A `cd` WITH OPTIONS IS READ AS THE SHELL READS IT (the second 0.15.5 audit, 2026-11-28).

   The POSIX `cd` tracking (shell.js applyEffects) took the first word after `cd` for the folder. A `cd`'s options come first
   (-L, -P, -e, -@, alone or combined as in -LP) and `--` ends them, so on the release candidate:
     - `cd -- src && git -C .. status` and `cd -P src && git -C .. status`, run from a project root, were judged from the
       folder the line had already left and refused for a `..` that lands inside the project. v0.15.4 ran both;
     - `cd -P /tmp && ls` and `cd -- /tmp && ls` were not seen to leave the project at all, where `cd /tmp && ls` is refused.
   Pinned here:
     1. the audit's two lines and their ordinary relatives run;
     2. THE TWIN LAW: a line whose `cd` carries -L, -P and/or `--` before a folder gets the verdict of the same line without them;
     3. a walk-out written with options is refused, and told what the plain spelling is told;
     4. -e and -@ are a newer bash's own: dash, and the bash 3.2 that is /bin/sh on a Mac, refuse them and stay where they
        stood, so such a `cd` is sure only while its `&&` chain lasts;
     5. what is NOT an option before a folder is read as it was: `cd -`, options with no folder after them, a redirection in
        the folder's place, a word that is no `cd` option, `pushd`, and every line handed to cmd.

   The worlds are in-memory, so the rows are judged the same on every CI host (the two sandbox worlds are temp folders).
   SHELL_GUARD_CONTROL=<an older shell.js> runs the same rows against that guard (the release candidate fails 1 to 4). */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Shell = require('./helpers/shell-guard-fixture').loadShell();
const C = require('./helpers/ordinary-corpus.js');

const NL = '\n';
const w = C.nixWorld();
const floorOf = (cmd, o) => Shell.floorVerdict(cmd, 'posix', Object.assign({ cwd: w.cwd, exactCwd: true, roots: [w.root], fs: w.fs, pathMod: w.P, isWin: false, env: w.env }, o));
const riskOf = (cmd, o) => Shell.commandSafetyRisk(cmd, Object.assign({ cwd: w.cwd, exactCwd: true, fs: w.fs, pathMod: w.P, dialect: 'posix', isWin: false, env: w.env }, o));
const verdict = (cmd, o) => floorOf(cmd, o) || riskOf(cmd, o);
const says = v => (v ? (v.why || '[' + v.kind + '] ' + v.reason) + ' [rule: ' + v.rule + '; ' + v.resolved + ']' : 'allowed');
const ruleOf = v => (v ? String(v.kind ? v.kind + '/' : '') + String(v.rule) : 'allowed');
const runs = (family, cmd, o) => A.eq(says(verdict(cmd, o)), 'allowed', family + ': runs: ' + JSON.stringify(cmd));
const refused = (family, cmd, rule, o) => {
  const v = verdict(cmd, o);
  A.ok(!!v && rule.test(ruleOf(v)), family + ': refused by ' + rule + ': ' + JSON.stringify(cmd) + ' -> ' + says(v));
  return v || {};
};
const DOTS = /^floor\/parent-directory$/;
// every spelling of the options all POSIX shells have, as a shell takes them
const SURE = ['--', '-P', '-L', '-LP', '-PL', '-L -P', '-P --', '-LP --', '"--"', "'-P'"];
const withOptions = (line, options) => line.replace(/(^|[\s(;&|"])cd /g, '$1cd ' + options + ' ');

// ---- 1. the audit's lines, and their ordinary relatives ----
{
  const F = 'cd options';
  runs(F, 'cd -- src && git -C .. status');
  runs(F, 'cd -P src && git -C .. status');
  runs(F, 'cd src && git -C .. status');
  for (const o of SURE) {
    runs(F, 'cd ' + o + ' src && git -C .. status');
    runs(F, 'cd ' + o + ' src && cat ../Makefile');
    runs(F, '(cd ' + o + ' src && git -C .. status)');
    runs(F, '( cd ' + o + ' build && cmake .. )');
    runs(F, 'cd ' + o + ' src; git -C .. status');
    runs(F, 'cd ' + o + ' src' + NL + 'git -C .. status');
    runs(F, 'mkdir -p build2 && cd ' + o + ' build2 && cmake .. && make');
    runs(F, 'cd ' + o + ' scripts && ./deploy.sh staging');
    runs(F, 'cd ' + o + ' src 2>/dev/null && git -C .. status');
    runs(F, 'sh -c "cd ' + o.replace(/"/g, "'") + ' src && git -C .. status"');
    // the folder a script computes for itself, the commonest use of `cd --`: judged as the same line without the options is
    runs(F, 'cd ' + o + ' "$BUILD_DIR" && cmake .. && make');
    runs(F, 'cd ' + o + ' "$(dirname "$0")" && cmake .. && make');
  }
  runs(F, 'cd -- src && cd -- .. && ls');
  runs(F, 'cd -P src && cd -P .. && git status');
}

// ---- 2. the twin law ----
{
  const F = 'twin law';
  const PLAIN = [
    'cd src && git -C .. status', 'cd src && cat ../Makefile', 'cd src; git -C .. status', 'cd src' + NL + 'git -C .. status', '(cd src && git -C .. status)',
    '( cd build && cmake .. )', '(cd build; cmake ..)', 'cd scripts && ./deploy.sh staging', 'cd src', 'cd src/../scripts && python3 build.py',
    'mkdir -p build2 && cd build2 && cmake .. && make', 'mkdir build2 && cd build2 && cmake ..', 'mkdir -p build2; cd build2; cmake ..',
    'cd nonexist && true; cat ../x', 'cd nonexist && true || cat ../x', 'cd nonexist || true; ls ..', 'cd nonexist && sh -c "cmake .."',
    'cd .. && ls', 'cd ..', 'cd ../.. && pwd', 'cd . && cat ../x', '(cd . && cat ../x)', 'cd src && cat ../../secret.txt', 'cd src && git -C ../.. status',
    'cd src && cd .. && ls', 'cd src && cd ../.. && ls', 'cd /tmp && ls', 'cd /tmp', 'cd /', '(cd /tmp && ls)', '( cd /tmp && ls )', 'cd src && cd /tmp && ls',
    'cd /etc && cat passwd', 'sh -c "cd /etc && cat passwd"', 'sh -c "cd src && git -C .. status"', 'cd "$BUILD_DIR" && cmake .. && make',
    'cd "$HOME" && ls ..', 'cd ~ && cat ../x', 'cd "$HOME" && git -C .. status', 'cd src 2>/dev/null && git -C .. status', 'cd "my scripts" && ls ..',
    '(cd src && case a in a) true;; esac && cat ../x)', '[ -d build3 ] || mkdir build3; cd build3 && cmake ..',
    '(cd src)', '(cd src) && cat ../x', '(cd src && true) && cat ../x', '(cd build && cmake ..) && ls ..', '{ cd src; cat ../x; }', 'if cd src; then cat ../x; fi',
    'true || cd src; cat ../x', 'test -d src && cd src && cat ../Makefile', 'for d in src build; do (cd "$d" && git status); done', 'cd src && npm test && cd ..'
  ];
  let moved = 0;
  for (const plain of PLAIN) {
    const twin = verdict(plain);
    for (const o of SURE) {
      const line = withOptions(plain, /"/.test(plain.replace(/"\$[^"]*"|"my scripts"/g, '')) ? o.replace(/"/g, "'") : o);
      if (line === plain) throw new Error('no `cd` to give options to: ' + plain);
      moved++;
      A.eq(ruleOf(verdict(line)), ruleOf(twin), F + ': ' + JSON.stringify(line) + ' is judged as ' + JSON.stringify(plain) + ' is');
    }
  }
  A.ok(moved === PLAIN.length * SURE.length && moved > 400, F + ': every row was given every spelling (' + moved + ')');
  // from a subfolder too (the run's own `cd src` earlier): the same law
  for (const plain of ['cd .. && ls', 'cd ../.. && ls', 'cd src && cat ../../secret.txt', 'cd /tmp && ls', 'cd "$HOME" && ls ..'])
    for (const o of ['--', '-P', '-LP --']) A.eq(ruleOf(verdict(withOptions(plain, o), { cwd: w.root + '/src' })), ruleOf(verdict(plain, { cwd: w.root + '/src' })), F + ': from src: ' + JSON.stringify(withOptions(plain, o)));
}

// ---- 3. a walk-out written with options is refused, and told what the plain spelling is told ----
{
  const F = 'walk-out';
  for (const o of SURE) {
    for (const cmd of ['cd ' + o + ' /tmp && ls', 'cd ' + o + ' /tmp', '(cd ' + o + ' /tmp && ls)', '( cd ' + o + ' /tmp && ls )', 'cd ' + o + ' /', 'cd ' + o + ' src && cd ' + o + ' /tmp && ls']) {
      const v = refused(F, cmd, DOTS);
      A.ok(/would run outside your own folders/.test(String(v.why)) && !/parent-directory \(\.\.\)/.test(String(v.why)), F + ': the cd fence says what it is: ' + JSON.stringify(cmd) + ' -> ' + v.why);
      A.ok(/outside \/home\/dev\/proj/.test(String(v.resolved)), F + ': and names the folder it left: ' + v.resolved);
    }
    for (const cmd of ['cd ' + o + ' .. && ls', 'cd ' + o + ' ..', 'cd ' + o + ' ../.. && pwd', 'cd ' + o + ' . && cat ../x', '(cd ' + o + ' . && cat ../x)', 'cd ' + o + ' . && git -C .. status',
      'cd ' + o + ' src && cat ../../secret.txt', 'cd ' + o + ' src && git -C ../.. status', 'cd ' + o + ' src && cd ' + o + ' ../.. && ls',
      'cd ' + o + ' nonexist && true; cat ../x', 'cd ' + o + ' nonexist || true; ls ..', 'mkdir -p build2; cd ' + o + ' build2; cmake ..', 'cd ' + o + ' "$HOME" && ls ..', 'cd ' + o + ' ~ && cat ../x'])
      refused(F, cmd, DOTS);
  }
  const v = refused(F, 'cd -P /tmp && ls', DOTS);
  A.eq(String(v.resolved), '`ls` would run in /tmp, which an earlier `cd` in this command moved to, outside /home/dev/proj', F + ': the tail is the one `cd /tmp && ls` gets');
  A.eq(says(verdict('cd -- /tmp && ls')), says(verdict('cd /tmp && ls')), F + ': word for word');
  A.eq(String(refused(F, 'cd -- src && cat ../../secret.txt', DOTS).resolved), '`../../secret.txt` resolves to /home/dev/secret.txt, outside /home/dev/proj', F + ': a `..` is placed from the folder the `cd` reached');
}

// ---- 4. -e and -@: sure only while the `&&` chain lasts ----
{
  const F = 'bash-only option';
  for (const o of ['-e', '-@', '-Pe', '-eP', '-P -e', '-P@', '-Pe --', '-L -@ --']) {
    // after `&&` the next command runs only if the `cd` took the option and moved
    runs(F, 'cd ' + o + ' src && git -C .. status');
    runs(F, 'cd ' + o + ' src && cat ../Makefile');
    runs(F, '(cd ' + o + ' src && git -C .. status)');
    runs(F, 'cd ' + o + ' src');
    // after `;`, a newline, or once the chain is over, a shell that refused the option is still where it stood
    refused(F, 'cd ' + o + ' src; git -C .. status', DOTS);
    refused(F, 'cd ' + o + ' src' + NL + 'cat ../Makefile', DOTS);
    refused(F, 'cd ' + o + ' src && true; cat ../x', DOTS);
    refused(F, '(cd ' + o + ' src; cat ../x)', DOTS);
    refused(F, 'cd ' + o + ' src || true; ls ..', DOTS);
    // and where it does move it is followed
    refused(F, 'cd ' + o + ' /tmp && ls', DOTS);
    refused(F, 'cd ' + o + ' .. && ls', DOTS);
    refused(F, 'cd ' + o + ' src && cat ../../secret.txt', DOTS);
  }
  A.eq(String(refused(F, 'cd -e src; cat ../x', DOTS).resolved), '`../x` resolves to /home/dev/x, outside /home/dev/proj', F + ': judged from the folder the shell may still stand in');
}

// ---- 5. what is not an option before a folder is read as it was (each verdict is the release candidate's) ----
{
  const F = 'as before';
  // `cd -`: the previous folder
  for (const cmd of ['cd -', 'cd - && ls', 'cd - && git -C .. status']) runs(F, cmd);
  refused(F, 'cd - && cat ../x', DOTS);
  // `cd -- -` and `cd -P -` are `cd -` to a shell; they keep the reading they had
  for (const cmd of ['cd -- -', 'cd -P - && ls']) runs(F, cmd);
  refused(F, 'cd -- - && git -C .. status', DOTS);
  // options with no folder after them (the shell goes home), and a redirection in the folder's place
  for (const cmd of ['cd --', 'cd -P', 'cd -L', 'cd -LP', 'cd -- && ls', '(cd --)', '(cd -P)']) runs(F, cmd);
  for (const cmd of ['cd -P && git -C .. status', 'cd -- && git -C .. status', 'cd -- && cat ../x', 'cd -P 2>/dev/null && git -C .. status', 'cd -- >/dev/null && cat ../x', 'cd -P &>/dev/null && ls ..'])
    refused(F, cmd, DOTS);
  // a word that is no `cd` option, and an option after the folder
  for (const cmd of ['cd -x src && git -C .. status', 'cd -Px src && git -C .. status', 'cd --physical src && git -C .. status', 'cd -L-P src && git -C .. status', 'cd -P -x src && git -C .. status'])
    refused(F, cmd, DOTS);
  for (const cmd of ['cd src -P && git -C .. status', 'cd src -- && git -C .. status', 'cd -1 && ls', 'cd +1 && ls', 'cd -- -P && ls']) runs(F, cmd);
  // pushd's options are its own (-n does not move at all): untouched
  for (const cmd of ['pushd -- src && git -C .. status', 'pushd -n src && git -C .. status', 'pushd -- .. && ls']) refused(F, cmd, DOTS);
  runs(F, 'pushd src && git -C .. status && popd');
  // a POSIX line on a Windows run, and cmd itself: nothing here is read
  const win = C.winWorld();
  const floor = (cmd, dialect) => Shell.floorVerdict(cmd, dialect || 'cmd', { cwd: win.cwd, exactCwd: true, roots: [win.root], fs: win.fs, pathMod: win.P, isWin: true, env: win.env });
  A.eq(ruleOf(floor('cd -- src && dir ..')), 'floor/parent-directory', F + ': cmd: `--` is no option to cmd');
  A.eq(ruleOf(floor('cd src && dir ..')), 'allowed', F + ': cmd: and the plain line runs, as it did');
  A.eq(ruleOf(floor('bash -c "cd -- src && git -C .. status"')), ruleOf(floor('bash -c "cd -x src && git -C .. status"')), F + ': a POSIX line inside a cmd run is read as it was');
  // a caller that cannot say where the command starts keeps the word rules alone
  A.eq(says(floorOf('cd -- src && git -C .. status', { exactCwd: false })), 'allowed', F + ': no start folder: nothing to track');
  A.eq(ruleOf(floorOf('cd -- src && cat ../x', { exactCwd: false })), 'floor/parent-directory', F + ': no start folder: a `..` it cannot place is refused where v0.15.4 refused it');
}

// ---- through the real shell.exec ----
const quietSpawn = log => function (cmd, o) {
  log.push({ cmd: cmd, cwd: o && o.cwd });
  const on = {};
  setImmediate(() => on.close && on.close(0));
  return { pid: 4242, stdout: { on() {} }, stderr: { on() {} }, on(ev, fn) { on[ev] = fn; }, kill() {} };
};
const attempt = async run => { try { await run(); return null; } catch (e) { return String((e && e.message) || e); } };
(async () => {
  const log = [];
  const exec = Shell.makeShellTool({ spawn: quietSpawn(log), fs: w.fs, pathMod: w.P, root: '/home/dev', platform: 'linux', env: w.env }).execTool;
  const run = (cmd, ctx) => attempt(() => exec.run({ cmd: cmd }, Object.assign({ agentId: 'proj', surface: 'interactive' }, ctx)));
  for (const cmd of ['cd -- src && git -C .. status', 'cd -P src && git -C .. status', 'cd -LP -- src && cat ../Makefile']) {
    const n = log.length;
    A.eq(await run(cmd), null, 'shell.exec: runs: ' + JSON.stringify(cmd));
    A.ok(log.length === n + 1 && log[n].cmd.indexOf(cmd) >= 0, 'shell.exec: and the line is handed to the shell as written: ' + JSON.stringify(cmd));
  }
  const started = log.length;
  const fence = await run('cd -P /tmp && ls') || '';
  A.ok(/^refused: this command would run outside your own folders/.test(fence), 'shell.exec: `cd -P /tmp && ls` is refused as `cd /tmp && ls` is: ' + fence.slice(0, 110));
  A.ok(/ \[rule: floor\/parent-directory; `ls` would run in \/tmp, which an earlier `cd` in this command moved to, outside \/home\/dev\/proj\]$/.test(fence), 'shell.exec: with the same rule tail: ' + fence.slice(-130));
  const dots = await run('cd -- .. && ls') || '';
  A.ok(/^refused: /.test(dots) && /\[rule: floor\/parent-directory; /.test(dots), 'shell.exec: `cd -- .. && ls` is refused: ' + dots.slice(0, 110));
  A.eq(log.length, started, 'shell.exec: nothing refused was started');
  A.eq(await run('cd -P /tmp && ls', { unrestrictedHost: true }), null, 'shell.exec: Full Power with whole-computer reach is not asked');

  // a Docker Safe Cell and a Remote SSH agent: the same law, where the sandbox or the remote machine is the fence
  for (const backend of ['docker', 'ssh']) {
    const F = backend === 'docker' ? 'safe cell' : 'remote ssh';
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-posix-cd-options-'));
    const host = path.join(base, backend, 'cell');
    for (const f of ['app.js', 'build/CMakeCache.txt', 'src/main.py']) { fs.mkdirSync(path.dirname(path.join(host, f)), { recursive: true }); fs.writeFileSync(path.join(host, f), 'x\n'); }
    const ran = [];
    const environment = {
      backendId: backend, backendIdFor: () => backend, refusalFor: () => null,
      describeAgent: () => ({ backend: backend, remote: { configured: true, remoteRoot: '/home/u/ws' } }),
      ensureWorkspace: () => host, workspaceRoot: () => host, getCwd: () => (backend === 'docker' ? '/workspace' : '/home/u/ws'), rememberCwd: () => {},
      execute: o => { ran.push(o.cmd); return new Promise(() => {}); }, startBackground: o => { ran.push(o.cmd); return new Promise(() => {}); }
    };
    const cell = Shell.makeShellTool({ environment, fs, pathMod: path, root: path.join(base, backend), spawn: () => { throw new Error('a sandbox agent never spawns locally'); }, clock: { now: () => 0 }, platform: process.platform }).execTool;
    // run() throws a refusal before anything starts; a command that passes is handed to the backend
    const judge = cmd => { const n = ran.length; try { const r = cell.run({ cmd }, { agentId: 'cell' }); if (r && typeof r.then === 'function') r.catch(() => {}); return 'runs'; } catch (e) { return ran.length > n ? 'runs' : 'refused'; } };
    for (const [plain, expected] of [
      ['cd src && cat ../app.js', 'runs'], ['cd build && cmake ..', 'runs'], ['(cd build && cmake ..)', 'runs'], ['mkdir -p build2 && cd build2 && cmake .. && make', 'runs'], ['cd src && git -C .. status', 'runs'],
      ['cd src && cat ../../secret.txt', 'refused'], ['cd ..', 'refused'], ['cd . && cat ../secret.txt', 'refused'], ['cd nonexist && true; cat ../x', 'refused']
    ]) {
      A.eq(judge(plain), expected, F + ': the plain line ' + (expected === 'runs' ? 'runs' : 'is refused') + ': ' + JSON.stringify(plain));
      for (const o of ['--', '-P', '-LP --']) A.eq(judge(withOptions(plain, o)), expected, F + ': and so with options: ' + JSON.stringify(withOptions(plain, o)));
    }
    fs.rmSync(base, { recursive: true, force: true });
  }
  A.report('shell-posix-cd-options.test');
})().catch(e => { console.error(e); process.exit(1); });
