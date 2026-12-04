/* node test/macos-app-seal.test.js
   GH #198: an app copied out of the official aarch64 DMG was reported failing `codesign --verify --deep --strict`
   ("code or signature have been modified"). scripts/verify-macos-app-seal.sh proves a StarNet.app's seal (strict deep
   codesign, Developer ID team, bundle id, Gatekeeper's notarized verdict) and that nothing under the bundle changed
   between two snapshots (an install, then the app's own launches). Here: the real script against stub macOS tools,
   its snapshot/diff over a real folder tree, and how the Intel acceptance and the opt-in G1 mac job wire it. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const readIf = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '');
const sealPath = path.join(root, 'scripts', 'verify-macos-app-seal.sh');
const seal = readIf(sealPath);
A.ok(seal.length > 0, 'the bundle seal proof exists (scripts/verify-macos-app-seal.sh)');

// ---- static: what the proof asks macOS
A.ok(/codesign --verify --deep --strict --verbose=2 "\$app"/.test(seal), 'the seal proof runs a deep strict codesign verify on the bundle');
A.ok(/\^Authority=Developer ID Application/.test(seal) && /TeamIdentifier/.test(seal), 'it requires a Developer ID Application authority and a team');
A.ok(/\^Identifier=\$BUNDLE_ID/.test(seal) && /ai\.skynet\.harness/.test(seal), 'it requires StarNet\'s bundle id (ai.skynet.harness, never renamed)');
A.ok(/spctl -a -t exec -vv "\$app"/.test(seal) && /source=Notarized Developer ID/.test(seal), 'it asks Gatekeeper for the notarized launch verdict');
A.ok(/find \. -type l -print/.test(seal) && /readlink/.test(seal) && !/find -L/.test(seal), 'a snapshot records links by target and never follows them');

// ---- the real script against stub macOS tools
function findBash() {
  if (process.platform !== 'win32') return 'bash';
  const git = ['ProgramFiles', 'ProgramW6432', 'LOCALAPPDATA']
    .map((v) => process.env[v] && path.join(process.env[v], v === 'LOCALAPPDATA' ? 'Programs/Git' : 'Git', 'bin', 'bash.exe'))
    .find((p) => p && fs.existsSync(p));
  return git || null; // never C:\Windows\System32\bash.exe (WSL): it cannot see these Windows paths
}
const bash = findBash();
const posix = (p) => p.replace(/\\/g, '/');
const out = (r) => (r.error ? r.error.message : `exit ${r.status}: ${`${r.stdout || ''}${r.stderr || ''}`.trim().slice(-900)}`);
const bashProbe = bash && spawnSync(bash, ['-c', 'echo ok'], { encoding: 'utf8' });
const bashUsable = !!(bashProbe && !bashProbe.error && bashProbe.status === 0 && bashProbe.stdout.trim() === 'ok');

if (!bashUsable) {
  console.log(`SKIP: no usable POSIX bash for the stubbed seal proof${bashProbe ? ` (${out(bashProbe)})` : ''}; static assertions still run.`);
} else {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'app-seal-test-'));
  const stubDir = path.join(tmp, 'bin');
  fs.mkdirSync(stubDir);
  const stubs = {
    codesign: `case "$1" in
  --verify) [ "\${STUB_VERIFY:-ok}" = ok ] && { echo "$5: valid on disk"; echo "$5: satisfies its Designated Requirement"; exit 0; }
            echo "$5: invalid signature (code or signature have been modified)"; exit 1 ;;
  -dvvv) printf 'Executable=%s\\nIdentifier=%s\\nAuthority=%s\\nTeamIdentifier=%s\\nTimestamp=Nov 30, 2026\\n' "$2" \\
           "\${STUB_ID:-ai.skynet.harness}" "\${STUB_AUTHORITY:-Developer ID Application: Test (TEAM123456)}" "\${STUB_TEAM-TEAM123456}" >&2 ;;
esac`,
    spctl: `printf '%s: %s\\nsource=%s\\n' "$5" "\${STUB_SPCTL_VERDICT:-accepted}" "\${STUB_SPCTL_SOURCE:-Notarized Developer ID}"
exit "\${STUB_SPCTL_EXIT:-0}"`,
    // macOS shasum -a 256 prints "<hash>  <path>"; Git Bash's sha256sum may print "<hash> *<path>" (binary mode)
    shasum: `shift 2; sha256sum "$@"`
  };
  for (const [name, body] of Object.entries(stubs)) {
    fs.writeFileSync(path.join(stubDir, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  }
  const run = (args, env = {}) => spawnSync(bash, [posix(sealPath), ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env, RUNNER_TEMP: posix(tmp), PATH: stubDir + path.delimiter + process.env.PATH }
  });

  // a fake bundle: the shape matters (Contents/MacOS, Contents/Resources with a space in one path), not the bytes
  const app = path.join(tmp, 'StarNet.app');
  const write = (rel, body) => { const p = path.join(app, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); };
  write('Contents/Info.plist', '<plist/>');
  write('Contents/MacOS/skynet-desktop', 'shell');
  write('Contents/MacOS/node', 'node');
  write('Contents/Resources/sidecar/index.js', 'sidecar');
  write('Contents/Resources/node_modules/pkg with space/index.js', 'module');
  write('Contents/_CodeSignature/CodeResources', 'seal');

  // check
  const good = run(['check', posix(app), 'TEAM123456', 'installed']);
  A.ok(good.status === 0 && /team=TEAM123456/.test(good.stdout) && /bundle seal intact/.test(good.stdout),
    'a sealed, notarized Developer ID bundle passes and prints its team: ' + out(good));
  A.ok(run(['check', posix(app)]).status === 0, 'with no expected team the bundle\'s own team is accepted (and printed)');
  A.ok(run(['check', posix(app), ' TEAM123456\n']).status === 0, 'whitespace around the expected team is ignored');
  for (const [label, env, team] of [
    ['a modified bundle (the #198 error)', { STUB_VERIFY: 'modified' }],
    ['an ad-hoc signature', { STUB_AUTHORITY: 'adhoc' }],
    ['another team\'s signature', { STUB_TEAM: 'OTHER00000' }, 'TEAM123456'],
    ['no TeamIdentifier', { STUB_TEAM: '' }],
    ['another bundle id', { STUB_ID: 'com.example.other' }],
    ['a Gatekeeper rejection', { STUB_SPCTL_VERDICT: 'rejected', STUB_SPCTL_EXIT: '3' }],
    ['an accepted but un-notarized source', { STUB_SPCTL_SOURCE: 'Developer ID' }],
    ['a non-zero spctl exit', { STUB_SPCTL_EXIT: '1' }]
  ]) {
    const r = run(['check', posix(app), team || '', 'installed'], env);
    A.ok(r.status === 1 && /::error::\[installed\]/.test(r.stdout), `${label} fails the seal check: ${out(r)}`);
  }
  A.ok(/code or signature have been modified/.test(run(['check', posix(app)], { STUB_VERIFY: 'modified' }).stdout),
    'a failed verify prints codesign\'s own words');
  A.eq(run(['check', posix(path.join(tmp, 'Missing.app'))]).status, 1, 'a missing bundle fails closed');
  A.eq(run(['released', posix(app)]).status, 1, 'an unknown mode fails closed');

  // snapshot + diff over the real tree
  const snap = (name) => { const f = path.join(tmp, name); const r = run(['snapshot', posix(app), posix(f)]); A.eq(r.status, 0, `snapshot ${name}: ${out(r)}`); return f; };
  const before = snap('before.txt');
  const lines = fs.readFileSync(before, 'utf8').trim().split('\n');
  A.ok(lines.some((l) => l === `file:Contents/Resources/node_modules/pkg with space/index.js\t${require('crypto').createHash('sha256').update('module').digest('hex')}`),
    'a snapshot line is file:<path relative to the bundle><TAB><sha256>, spaces kept: ' + lines.join(' | '));
  A.ok(lines.every((l) => /^(file|exec|link):[^\t]+\t\S+$/.test(l)), 'every snapshot line is <kind>:<path><TAB><value>');
  A.ok(!lines.some((l) => l.includes(posix(tmp))), 'snapshot paths are relative to the bundle (two copies of one app compare equal)');

  const same = run(['diff', posix(before), posix(snap('again.txt')), 'relaunch']);
  A.ok(same.status === 0 && /bundle unchanged/.test(same.stdout), 'an untouched bundle diffs clean: ' + out(same));

  write('Contents/Resources/sidecar/.cache/state.json', '{}');
  const added = run(['diff', posix(before), posix(snap('added.txt')), 'relaunch']);
  A.ok(added.status === 1 && /added: {3}file:Contents\/Resources\/sidecar\/\.cache\/state\.json/.test(added.stdout) && /::error::\[relaunch\]/.test(added.stdout),
    'a file written into Contents/Resources after install is named as added: ' + out(added));
  fs.rmSync(path.join(app, 'Contents/Resources/sidecar/.cache'), { recursive: true });

  write('Contents/Resources/sidecar/index.js', 'sidecar, patched');
  const changed = run(['diff', posix(before), posix(snap('changed.txt'))]);
  A.ok(changed.status === 1 && /changed: file:Contents\/Resources\/sidecar\/index\.js/.test(changed.stdout), 'a rewritten bundled file is named as changed: ' + out(changed));
  write('Contents/Resources/sidecar/index.js', 'sidecar');

  fs.rmSync(path.join(app, 'Contents/MacOS/node'));
  const removed = run(['diff', posix(before), posix(snap('removed.txt'))]);
  A.ok(removed.status === 1 && /removed: file:Contents\/MacOS\/node/.test(removed.stdout), 'a deleted bundled file is named as removed: ' + out(removed));
  write('Contents/MacOS/node', 'node');

  A.eq(run(['diff', posix(before), posix(snap('restored.txt'))]).status, 0, 'restoring the bytes restores a clean diff');
  A.eq(run(['diff', posix(before), posix(path.join(tmp, 'nope.txt'))]).status, 1, 'a missing snapshot fails closed');
  fs.rmSync(tmp, { recursive: true, force: true });
}

// ---- wiring: the release train's Intel acceptance re-proves the seal AFTER its Finder launches
const installed = readIf(path.join(root, 'scripts', 'verify-macos-intel-installed.sh'));
const firstLaunch = installed.indexOf('\nlaunch_with_finder\n');
const preSeal = installed.indexOf('bash "$seal" snapshot "$installed" "$seal_dir/installed-before-launch.txt"');
const lastQuit = installed.lastIndexOf('\nquit_cleanly\n');
const postCheck = installed.indexOf('bash "$seal" check "$installed" "$seal_team" "installed after launches"');
const postDiff = installed.indexOf('bash "$seal" diff "$seal_dir/installed-before-launch.txt" "$seal_dir/installed-after-launches.txt" "installed after launches"');
A.ok(preSeal > 0 && firstLaunch > preSeal, 'Intel acceptance snapshots the installed bundle before its first Finder launch');
A.ok(lastQuit > 0 && postCheck > lastQuit && postDiff > postCheck,
  'after the last quit it re-runs the seal check (same team) and names any file the launches wrote into the bundle');

// ---- wiring: the opt-in G1 mac job (published DMG, Apple Silicon runner)
const g1 = readIf(path.join(root, '.github', 'workflows', 'g1-packaged-lifecycle.yml'));
A.ok(/\n {6}mac_seal:\n[\s\S]{0,400}type: boolean\n {8}required: false\n {8}default: false\n/.test(g1), 'G1 has an opt-in mac_seal input, off by default');
const macJob = g1.slice(g1.indexOf('  lifecycle-macos:'));
A.ok(/if: contains\(inputs\.cases, 'kill-relaunch'\) \|\| contains\(inputs\.cases, 'cli-app-closed'\) \|\| inputs\.mac_seal/.test(macJob),
  'the mac job also runs when only the seal proof was asked for');
A.ok(/echo "DMG=\$dmg" >> "\$GITHUB_ENV"/.test(macJob), 'the install step hands on the exact DMG it installed from');
const pre = (macJob.split('- name: Prove the published DMG, its untouched app and the installed copy')[1] || '').split('\n      - name:')[0];
A.ok(/if: inputs\.mac_seal/.test(pre), 'the pre-launch seal proof runs only when asked');
A.ok(/bash scripts\/verify-macos-dmg\.sh notarized "\$DMG"/.test(pre), 'it proves the DMG\'s own signature, stapled ticket and Gatekeeper verdict');
A.ok(/hdiutil attach "\$DMG" -mountpoint "\$mnt" -nobrowse -readonly/.test(pre)
  && /bash scripts\/verify-macos-app-seal\.sh check "\$mnt\/StarNet\.app"/.test(pre)
  && /bash scripts\/verify-macos-app-seal\.sh check "\/Applications\/StarNet\.app" "\$team"/.test(pre),
  'it checks the untouched app inside the mounted image, then the installed copy against the same team');
A.ok(/bash scripts\/verify-macos-app-seal\.sh diff "\$SEAL_DIR\/dmg-app\.txt" "\$SEAL_DIR\/installed-before-launch\.txt"/.test(pre),
  'it proves the installed copy is byte-identical to the app in the image');
const runIdx = macJob.indexOf('- name: Run the process-level lifecycle cases');
const preIdx = macJob.indexOf('- name: Prove the published DMG, its untouched app and the installed copy');
const postIdx = macJob.indexOf('- name: Re-prove the installed seal after the app ran');
const collectIdx = macJob.indexOf('- name: Collect evidence (always)');
A.ok(preIdx > 0 && runIdx > preIdx && postIdx > runIdx && collectIdx > postIdx, 'order: prove before launch, run the cases, re-prove after, then collect');
const post = macJob.slice(postIdx).split('\n      - name:')[0];
A.ok(/if: \$\{\{ !cancelled\(\) && inputs\.mac_seal \}\}/.test(post), 'the post-launch proof runs when asked, even after a failed case');
A.ok(/check "\/Applications\/StarNet\.app" "\$\(cat "\$SEAL_DIR\/team\.txt"\)" "installed after launches"/.test(post)
  && /diff "\$SEAL_DIR\/installed-before-launch\.txt" "\$SEAL_DIR\/installed-after-launches\.txt" "installed after launches"/.test(post),
  'after the launches: same seal check, same team, and the bundle diff against the pre-launch snapshot');
A.ok(!/GH_TOKEN/.test(pre) && !/GH_TOKEN/.test(post), 'the seal steps carry no release token');
A.ok(/cp -R "\$SEAL_DIR" evidence-macos\//.test(macJob.slice(collectIdx)), 'the seal receipts ride the uploaded evidence');

A.report('macos-app-seal.test');
