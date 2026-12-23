/* node test/upgrade-gate.test.js — the UPGRADE GATE's verdicts and wiring (scripts/upgrade-gate.mjs, test/upgrade/).

   This boots nothing. The gate itself (`npm run test:upgrade`) boots a released tag and the candidate, which takes
   minutes and a git history with tags, so it is its own gate, read by release-preflight through its receipt. What is
   pinned here is what must never drift quietly: when the gate says green, what its last line says, that its scenarios
   are whole, that the known regressions it must find still name real checks, and that the release path still reads it. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs'), path = require('path');
const J = require('./upgrade/judge.js');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const yes = { ok: true, detail: 'did' }, no = { ok: false, detail: 'did not' };
const check = (id, v) => Object.assign({ id, says: 'it ' + id }, v);

// ── one check, observed on the release and on the candidate ──
A.eq(J.judgeCheck(yes, yes), 'HELD', 'worked before, works after');
A.eq(J.judgeCheck(yes, no), 'BROKE', 'worked before, does not after: the update broke it');
A.eq(J.judgeCheck(no, yes), 'REPAIRED', 'did not work before, works after');
A.eq(J.judgeCheck(no, no), 'CARRIED', 'broken on both: not this update\'s doing');
A.eq(J.judgeCheck(yes, null), 'ERROR', 'a check the candidate never answered is an error, not a pass');
A.eq(J.judgeCheck(null, yes), 'ERROR', 'a check the release never answered is an error too');
A.eq(J.judgeCheck({ ok: 'yes' }, yes), 'ERROR', 'a check that did not answer true or false is an error');

// ── a scenario ──
{
  const s = J.judgeScenario({ id: 'x', title: 'X', from: [check('a', yes), check('b', yes), check('c', no), check('d', no)], to: [check('a', yes), check('b', no), check('c', yes), check('d', no)] });
  A.eq(s.rows.map(r => r.id + ':' + r.verdict), ['a:HELD', 'b:BROKE', 'c:REPAIRED', 'd:CARRIED'], 'each check gets its verdict, in the order observed');
  A.eq(s.rows[1].says, 'it b', 'a row carries the sentence the owner would say');
  A.eq([s.rows[1].from.ok, s.rows[1].to.ok], [true, false], 'and what each side observed');

  const missing = J.judgeScenario({ id: 'x', from: [check('a', yes), check('b', yes)], to: [check('a', yes)] });
  A.eq(missing.rows.map(r => r.id + ':' + r.verdict), ['a:HELD', 'b:ERROR'], 'a check only one side reported is an error');

  const seedFail = J.judgeScenario({ id: 'x', error: 'the release did not save the crew' });
  A.eq(seedFail.rows.map(r => r.verdict), ['ERROR'], 'a scenario that could not seed its state is an error');
  A.ok(/seeding the state on the release/.test(seedFail.rows[0].says) && /did not save the crew/.test(seedFail.rows[0].error), 'and says where it stopped and why');

  const toThrew = J.judgeScenario({ id: 'x', from: [check('a', yes)], toError: 'boom' });
  A.eq(toThrew.rows.map(r => r.verdict), ['ERROR', 'ERROR'], 'a candidate that threw leaves its checks unanswered AND a row saying it did not complete');
  A.ok(/observing the candidate/.test(toThrew.rows[1].says), 'named as the candidate\'s side');

  A.eq(J.judgeScenario({ id: 'x', from: [], to: [] }).rows.map(r => r.verdict), ['ERROR'], 'a scenario that observed nothing is an error, never an empty pass');
}

// ── the gate's verdict ──
{
  const sc = (id, from, to) => J.judgeScenario({ id, from, to });
  const held = sc('one', [check('a', yes)], [check('a', yes)]);
  const broke = sc('two', [check('b', yes)], [check('b', no)]);
  const repaired = sc('three', [check('c', no)], [check('c', yes)]);
  const carried = sc('four', [check('d', no)], [check('d', no)]);
  const errored = J.judgeScenario({ id: 'five', error: 'no boot' });

  A.eq(J.summarize([held]).green, true, 'everything held: green');
  A.eq(J.summarize([held, repaired, carried]).green, true, 'repaired and already-broken checks do not turn it red');
  A.eq(J.summarize([held, carried]).carried, ['four/d'], 'but an already-broken check is always listed');
  A.eq(J.summarize([held, broke]).green, false, 'one broken check: red');
  A.eq(J.summarize([held, broke]).broke, ['two/b'], 'and it is named scenario/check');
  A.eq(J.summarize([held, errored]).green, false, 'a scenario that could not run: red');
  A.eq(J.summarize([]).green, false, 'nothing observed is never green');
  A.eq(J.summarize([carried]).green, true, 'a run where everything was already broken is not THIS update\'s red...');
  A.ok(/0 check\(s\) hold .*1 already broken on the release/.test(J.summaryLine('test:upgrade', J.summarize([carried]), 'v1', 'abc')), '...and its last line says nothing holds');

  const okLine = J.summaryLine('test:upgrade', J.summarize([held, repaired, carried]), 'v0.15.4', 'abcdef012');
  A.eq(okLine, 'test:upgrade: OK — 2 check(s) hold across v0.15.4 -> abcdef012 (1 repaired), 1 already broken on the release', 'the green last line');
  const redLine = J.summaryLine('test:upgrade', J.summarize([held, broke, errored]), 'v0.15.0', 'v0.15.4');
  A.eq(redLine, 'test:upgrade: RED — the update breaks 1 thing(s) an existing station does, 1 could not be observed across v0.15.0 -> v0.15.4', 'the red last line');
  A.ok(!/ok/i.test(redLine) && !/RED/.test(okLine), 'a red line holds no "ok" in any case (a last-line grep must not read it green) and a green line never says RED');
  A.ok(/RED — nothing was observed/.test(J.summaryLine('test:upgrade', J.summarize([]), 'a', 'b')), 'an empty run says so');

  // proof mode: every known regression must be found
  const sum = J.summarize([held, broke]);
  A.eq(J.proves(sum, ['two/b']).ok, true, 'proof: the known regression was found');
  A.eq(J.proves(sum, ['two/b', 'nine/z']), { ok: false, found: ['two/b'], missed: ['nine/z'] }, 'proof: a known regression the gate did not find fails the proof');
  A.eq(J.proves(sum, []).ok, false, 'proof: an empty expectation proves nothing');
}

// ── the scenarios are whole, and the seven states the 0.15.4 audit named are all there ──
const dir = path.join(root, 'test', 'upgrade', 'scenarios');
const scenarios = fs.readdirSync(dir).filter(n => n.endsWith('.js')).sort().map(n => Object.assign({ file: n, src: read('test/upgrade/scenarios/' + n) }, require(path.join(dir, n))));
A.eq(scenarios.map(s => s.id).sort(), ['claude-code-station', 'full-access-reach', 'lead-onboarding', 'routine-grants', 'session-200-rows', 'station-12-agents', 'station-22-agents', 'station-floor-and-workflows', 'subscription-signin', 'unsettled-receipt'],
  'the gate covers: a Full Access agent and one fenced on purpose, a routine with an unattended grant, an unsettled receipt, a subscription sign-in, a 200-row session, the lead mid-onboarding, a 12-agent station, a 22-agent quota-restore station, a multi-room floor + conveyor line, and a crew on Claude Code');
for (const s of scenarios) {
  A.ok(typeof s.title === 'string' && s.title.length > 8, s.file + ': has a title an owner would recognise');
  A.ok(typeof s.seed === 'function' && typeof s.observe === 'function', s.file + ': seeds its state on the release and observes it');
  A.eq(s.file, s.id + '.js', s.file + ': the file is named for its id');
  A.ok(!/require\(['"][^'"]*sidecar\/index(\.js)?['"]\)/.test(s.src), s.file + ': never requires sidecar/index.js (that boots a station on the real profile)');
}

// ── the known regressions the proof run must find are checks that exist ──
{
  const known = JSON.parse(read('test/upgrade/known-regressions.json'));
  A.eq([known.from, known.to], ['v0.15.0', 'v0.15.4'], 'the proof pair is the update the 0.15.4 audit dissected');
  A.ok(known.broke.length >= 9, 'it lists the audited regressions (' + known.broke.length + ')');
  for (const id of known.broke) {
    const [sid, cid] = id.split('/');
    const s = scenarios.find(x => x.id === sid);
    A.ok(!!s && new RegExp("id: '" + cid + "'").test(s.src), 'known regression ' + id + ' names a check its scenario still makes');
  }
  for (const sid of ['full-access-reach', 'routine-grants', 'unsettled-receipt']) A.ok(known.broke.some(id => id.startsWith(sid + '/')), 'the proof covers ' + sid);
}

// ── the release path reads the gate ──
{
  const scripts = JSON.parse(read('package.json')).scripts;
  A.ok(/-- node scripts\/upgrade-gate\.mjs$/.test(scripts['test:upgrade']), 'npm run test:upgrade runs the gate');
  A.ok(/-- node scripts\/upgrade-gate\.mjs --prove$/.test(scripts['test:upgrade:proof']), 'npm run test:upgrade:proof runs its proof');
  const gate = read('scripts/upgrade-gate.mjs'), pre = read('scripts/release-preflight.mjs'), ritual = read('scripts/release-ritual.mjs');
  A.ok(/'\.dogfood', 'gate-receipts'/.test(gate) && /head \+ '\.upgrade\.json'/.test(gate), 'the gate writes <HEAD>.upgrade.json into the gate-receipts folder');
  A.ok(/GATE_RECEIPT_DIR \+ '\/' \+ head \+ '\.upgrade\.json'/.test(pre), 'release-preflight reads that same receipt');
  A.ok(/row\('gate-upgrade', label, hard \? 'FAIL' : 'WARN'/.test(pre), 'and a missing receipt is a hard FAIL after the bump');
  A.ok(/gateReceipt\(io, head, 'upgrade'\)/.test(ritual) && /if \(fast && upgrade &&/.test(ritual), 'the release ritual does not pass its gates step without it');
  // the receipt is only ever for committed code, the whole scenario set, and a green run
  A.ok(/if \(!allGreen\)[^\n]*no receipt/.test(gate) && /else if \(a\.only\.length\)[^\n]*no receipt/.test(gate) && /else if \(dirty\.length\)[^\n]*no receipt/.test(gate), 'no receipt for a red run, a subset of scenarios, or uncommitted release code');
  // every station the gate boots is isolated from the developer's real one and from the network
  const rig = read('test/upgrade/rig.js');
  for (const name of ['APPDATA', 'LOCALAPPDATA', 'XDG_DATA_HOME', 'USERPROFILE', 'HOME']) A.ok(new RegExp('\\b' + name + ': sb\\.(profile|home)').test(rig), 'a gate boot points ' + name + ' into its sandbox');
  A.ok(/'--require', path\.join\(__dirname, 'net-guard\.js'\)/.test(rig), 'and is started behind the offline guard');
}

/* ── a receipt names a commit only when the tree that was tested IS that commit (the second 0.15.5 audit, 2026-11-28) ──
   The gate boots the working tree. Its check that the tree is HEAD looked only under sidecar, shared, frontend/app and
   package.json, while the station it boots serves its page from all of frontend/ and is founded by test/helpers: with six
   tracked files modified it saw one, and would have written a receipt for a commit whose page was not the one tested.
   The function the receipt branch asks is lifted from the gate's own text and pointed at a disposable repository, so
   what is judged is the gate's own wiring. Nothing is booted. */
{
  const os = require('os'), vm = require('vm');
  const { execFileSync } = require('child_process');
  const rig = require('./upgrade/rig.js');
  const gate = read('scripts/upgrade-gate.mjs');
  const asked = (/\n    const dirty = (\w+)\(\);\n/.exec(gate) || [])[1] || '';
  const lifted = asked ? (new RegExp('\\nfunction ' + asked + '\\(\\) \\{[\\s\\S]*?\\n\\}\\n').exec(gate) || [''])[0] : '';
  const codeList = (/\nconst RELEASE_CODE = [^\n]*\n/.exec(gate) || [''])[0];
  A.ok(!!asked && !!lifted && !!codeList, 'the receipt branch asks one function what the working tree holds that HEAD does not');
  A.ok(/else if \(dirty\.length\)[^\n]*dirty\.slice\(0, 20\)\.map\(l => l\.slice\(3\)\)\.join\(', '\)/.test(gate), 'and the refusal names the paths it was told');

  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-upgrade-receipt-'));
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), text); };
  // what the gate's own function reports for the repository as it stands: 'M frontend/index.html', '?? sidecar/new.js', ...
  const differs = () => Array.from(vm.runInNewContext(codeList + lifted + '\n' + asked + '();', { ROOT: repo, rig }), l => l.slice(0, 2).trim() + ' ' + l.slice(3)).sort();
  const reset = () => { git('reset', '-q', '--hard'); git('clean', '-q', '-fdx'); };
  try {
    git('init', '-q', '-b', 'trunk'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'T'); git('config', 'core.autocrlf', 'false'); git('config', 'commit.gpgsign', 'false'); git('config', 'status.renames', 'true');
    const COMMITTED = ['frontend/app/chat.js', 'frontend/index.html', 'frontend/css/phone.css', 'frontend/js/assets.js', 'test/helpers/station.js', 'package-lock.json', 'package.json',
      'sidecar/index.js', 'shared/schema.js', 'test/upgrade/rig.js', 'scripts/upgrade-gate.mjs', 'scripts/release-preflight.mjs', 'qa/STATUS.md', 'docs/notes.md', 'README.md'];
    for (const f of COMMITTED) write(f, 'committed ' + f + '\n');
    write('.gitignore', '.dogfood/\n*.log\n');
    git('add', '-A'); git('commit', '-q', '-m', 'base');
    A.eq(differs(), [], 'the committed tree, untouched, is the commit');

    // the audit's fixture: six tracked modifications, of which the old check saw only frontend/app/chat.js
    const SIX = ['frontend/app/chat.js', 'frontend/index.html', 'frontend/css/phone.css', 'frontend/js/assets.js', 'test/helpers/station.js', 'package-lock.json'];
    for (const f of SIX) write(f, 'changed ' + f + '\n');
    A.eq(differs(), SIX.map(f => 'M ' + f).sort(), 'six tracked files modified: all six are named, the page\'s HTML, CSS and scripts and the station helper among them');
    reset();

    // one at a time, whatever folder it is in: each refuses the receipt alone
    for (const f of COMMITTED) {
      write(f, 'changed ' + f + '\n');
      A.eq(differs(), ['M ' + f], 'a modified ' + f + ' is not the commit');
      reset();
    }
    // qa/STATUS.md is the row `npm run qa:beginner` rewrites: a gate run after it has no receipt until that is committed or restored
    write('qa/STATUS.md', 'a row rewritten\n'); git('add', 'qa/STATUS.md');
    A.eq(differs(), ['M qa/STATUS.md'], 'a modification already added to the index counts as one in the working tree does');
    reset();
    write('docs/new.md', 'new\n'); git('add', 'docs/new.md');
    A.eq(differs(), ['A docs/new.md'], 'a file added to the index is not in the commit');
    reset();
    fs.rmSync(path.join(repo, 'frontend/js/assets.js'));
    A.eq(differs(), ['D frontend/js/assets.js'], 'a tracked file deleted from the working tree');
    reset();
    git('rm', '-q', 'frontend/css/phone.css');
    A.eq(differs(), ['D frontend/css/phone.css'], 'a tracked file removed in the index');
    reset();
    git('mv', 'docs/notes.md', 'docs/renamed.md');
    A.eq(differs(), ['R docs/notes.md -> docs/renamed.md'], 'a tracked file renamed');
    reset();

    // what is not in the commit and is not run: untracked files outside the code the gate runs, and ignored files anywhere
    write('docs/draft.md', 'untracked\n'); write('dev/.shots/a.png', 'untracked\n'); write('frontend/assets/new.png', 'untracked\n'); write('notes.txt', 'untracked\n');
    write('.dogfood/gate-receipts/x.json', '{}\n'); write('sidecar/debug.log', 'ignored\n'); write('test/upgrade/run.log', 'ignored\n');
    A.eq(differs(), [], 'untracked files outside the gate\'s code, and ignored files, do not refuse a receipt');
    // ...and, as before this change, a file git does not track yet under the code the gate runs does
    write('sidecar/tools/new-tool.js', 'untracked code\n'); write('test/upgrade/scenarios/extra.js', 'untracked scenario\n');
    A.eq(differs(), ['?? sidecar/tools/new-tool.js', '?? test/upgrade/scenarios/extra.js'], 'an untracked file under the code the gate runs still refuses it, as it did');
    write('qa/STATUS.md', 'a row rewritten\n');
    A.eq(differs(), ['?? sidecar/tools/new-tool.js', '?? test/upgrade/scenarios/extra.js', 'M qa/STATUS.md'].sort(), 'both kinds are reported together');
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
}

A.report('upgrade-gate.test');
