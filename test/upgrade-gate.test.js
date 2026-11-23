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
A.eq(scenarios.map(s => s.id).sort(), ['full-access-reach', 'lead-onboarding', 'routine-grants', 'session-200-rows', 'station-12-agents', 'subscription-signin', 'unsettled-receipt'],
  'the gate covers: a Full Access agent on the default reach, a routine with an unattended grant, an unsettled receipt, a subscription sign-in, a 200-row session, the lead mid-onboarding, a 12-agent station');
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

A.report('upgrade-gate.test');
