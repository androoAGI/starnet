/* node test/away-card-words.test.js — the away-work card reads at a glance and names the goal it serves (2026-12-09).

   Andrew called the old "while you were away" card "very hideous outdated looking": uppercase section heads, a ▸ list
   wall, a raw chat quote as its headline reason, and "Implement" on a patch. These locks keep the rework:
     W1 every build prompt asks the agent for ONE plain "ready" line; the manifest validator keeps it (bounded).
     W2 the night shift stamps its focus (the Commander's goal / quest / project) on the build and its manifest; a
        queued build and an implement build carry the item's goal; /pending stamps it; the store keeps it, bounded.
     W3 the card leads with the ready line (summary's first sentence as the fallback), names the goal, folds the
        checks / summary / files under the keys, says "No test recorded" rather than claiming a test, labels a
        station-applied patch "Apply patch", and draws no uppercase section label rows. */
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const A = require('./_assert.js');
const { readSidecarSource, sidecarFunctionSource } = require('./helpers/source.js');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/* ---- W1 the ready line ---- */
const Autopilot = require('../frontend/app/autopilot.js');
const AP = Autopilot.Autopilot || Autopilot;
const dd = AP.buildDoDirectiveV2({ title: 't' }, { runId: 'r', dir: 'workshop/r', backlogId: 'b' });
A.ok(/"ready": "<ONE plain line/.test(dd), 'W1: the night-shift build directive asks for the ready line');
const Words = require('../sidecar/workshop-words.js');
A.ok(/^    "ready": "<ONE plain line, under 16 words/.test(Words.WORKSHOP_READY_FIELD) && /\n$/.test(Words.WORKSHOP_READY_FIELD), 'W1: the ready field line asks for ONE plain line');
for (const fn of ['workshopPrompt', 'implementPrompt']) {
  const body = sidecarFunctionSource(fn);
  A.ok(body.length > 0, 'W1: ' + fn + ' exists');
  A.ok(/\+ WORKSHOP_READY_FIELD\n\s*\+ '    "summary":/.test(body), 'W1: ' + fn + ' asks for the ready line, right before the summary');
}
const validate = sidecarFunctionSource('validateWorkshopManifest');
A.ok(/ready: String\(man\.ready \|\| ''\)\.replace\(\/\\s\+\/g, ' '\)\.trim\(\)\.slice\(0, 200\)/.test(validate), 'W1: the validator keeps the ready line, whitespace-folded and capped at 200');

/* ---- W2 the goal it serves ---- */
const goalOf = sidecarFunctionSource('workshopGoalOf');
const goalItem = sidecarFunctionSource('workshopGoal');
A.ok(goalOf.length > 0 && goalItem.length > 0, 'W2: workshopGoalOf and workshopGoal exist');
const sandbox = {};
// eslint-disable-next-line no-new-func
new Function('out', goalOf + '\n' + goalItem + '\nout.goalOf = workshopGoalOf; out.goal = workshopGoal;')(sandbox);
A.eq(sandbox.goalOf({ kind: 'goal', label: '  Make  Rooftop Rush fast ', ref: 'goal' }), { kind: 'goal', label: 'Make Rooftop Rush fast' }, 'W2: a focus becomes { kind, label }');
A.eq(sandbox.goalOf(null), null, 'W2: no focus, no goal');
A.eq(sandbox.goalOf({ kind: 'project', label: '' }), null, 'W2: an empty label is no goal');
A.eq(sandbox.goal({ goal: { kind: 'quest', label: 'Ship it' } }), { kind: 'quest', label: 'Ship it' }, 'W2: an item carries its goal out');
A.eq(sandbox.goal({}), null, 'W2: an item with none has none');
const act = sidecarFunctionSource('runNightshiftActShift');
A.ok(/goal: workshopGoalOf\(foc\.focus\) \|\| undefined/.test(act), 'W2: the night shift queues its build with the focus as its goal');
A.ok(/const g = workshopGoalOf\(foc\.focus\); if \(g\) manifest\.goal = g;/.test(act), 'W2: and stamps it on the delivered manifest');
A.ok(/const g = workshopGoal\(item\); if \(g\) manifest\.goal = g;/.test(sidecarFunctionSource('runWorkshopShift')), 'W2: a queued build names its item\'s goal');
const impl = sidecarFunctionSource('runImplementBuild');
A.ok(/goal: \(\(\) => \{ try \{ return workshopGoal\(workshopStore\.itemForRun\(id, String\(sourceRunId\)\)\)/.test(impl), 'W2: an implement build keeps its plan\'s goal');
A.ok(/const g = workshopGoal\(queued && queued\.item\); if \(g\) manifest\.goal = g;/.test(impl), 'W2: and names it on its manifest');
A.ok(/man\.goal = g;/.test(read('sidecar/routes/workshop-deliverables.js')), 'W2: /pending stamps the goal on a re-offered card');
A.ok(/workshopBecause, workshopGoal,/.test(readSidecarSource()), 'W2: the route is handed workshopGoal');

(async () => {
  const { makeWorkshopStore } = require('../sidecar/workshop-store.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'away-card-words-'));
  try {
    const writeDurable = (_d, file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); };
    const store = makeWorkshopStore({ fs, path, workspaces: dir, writeDurable, warn: () => {} });
    await store.queue('agent', { id: 'b1', title: 'Fast movement', source: 'nightshift', goal: { kind: 'goal', label: 'x'.repeat(400) } }, 1);
    await store.queue('agent', { id: 'b2', title: 'No goal here', source: 'queued' }, 2);
    await store.queue('agent', { id: 'b3', title: 'Blank goal', source: 'queued', goal: { kind: 'goal', label: '   ' } }, 3);
    const back = store.read('agent').backlog;
    const b1 = back.find(b => b.id === 'b1'), b2 = back.find(b => b.id === 'b2'), b3 = back.find(b => b.id === 'b3');
    A.ok(b1 && b1.goal && b1.goal.kind === 'goal' && b1.goal.label.length === 160, 'W2: the store keeps a goal, label capped at 160');
    A.ok(b2 && !('goal' in b2), 'W2: an item queued without a goal stores none');
    A.ok(b3 && !('goal' in b3), 'W2: a blank goal label stores none');
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {} }

  /* ---- W3 the card ---- */
  const chat = read('frontend/app/chat.js');
  const card = /function workshopReturn\(m, opts, _try\) \{[\s\S]*?\n  \}\n/.exec(chat)[0];
  A.ok(/const leadText = AwayWords\.lead\(m\);/.test(card) && /const goal = AwayWords\.goal\(m\);/.test(card) && /AwayWords\.verLine\(m, checkItems\.length\)/.test(card), 'W3: the card takes its lead, goal and test line from AwayWords');
  const W = require('../frontend/app/awaywords.js');
  A.eq(W.lead({ ready: '  A faster patch.  Apply it. ', summary: 'Long summary here. More.' }), 'A faster patch. Apply it.', 'W3: the card leads with the ready line');
  A.eq(W.lead({ summary: 'It makes your runner faster on rooftops. It also tunes the jump.' }), 'It makes your runner faster on rooftops.', 'W3: else the summary\'s first sentence');
  A.eq(W.lead({}), '', 'W3: nothing to lead with draws nothing');
  A.eq(W.goal({ goal: { kind: 'goal', label: ' Ship  Rooftop Rush ' } }), { k: 'Toward your goal: ', v: 'Ship Rooftop Rush' }, 'W3: the card names the goal the build serves');
  A.eq(W.goal({ goal: { kind: 'project', label: 'rooftop-rush' } }).k, 'For your project: ', 'W3: a project focus reads "For your project"');
  A.eq(W.goal({ goal: { kind: 'odd', label: 'x' } }).k, 'For: ', 'W3: an unknown focus kind still reads plainly');
  A.eq(W.goal({}), null, 'W3: no goal, no line');
  A.eq(W.checks({ notVerified: ['  open it ', '', 'y'.repeat(300)] }).map(t => t.length), [7, 201], 'W3: checks fold whitespace, drop blanks, cap at 200');
  A.eq(W.verLine({ kind: 'patch' }, 5), { text: 'No test recorded · 5 things to check below', cls: 'dim' }, 'W3: an untested build says no test was recorded');
  A.eq(W.verLine({ kind: 'patch', verified: { commands: [{ cmd: 'a', exit: 0 }, { cmd: 'b', exit: 1 }] } }, 0), { text: 'Tested: 1 of 2 checks passed', cls: 'dim' }, 'W3: a recorded test counts what passed');
  A.eq(W.verLine({ kind: 'tool', verified: { commands: [{ cmd: 'a', exit: 0 }] } }, 1).cls, 'ok', 'W3: all passed reads ok');
  A.eq(W.verLine({ planOnly: true }, 0).text, 'A plan: nothing is built from it yet', 'W3: a plan says nothing is built yet');
  A.eq(W.verLine({ kind: 'doc' }, 1).text, '1 thing to check below', 'W3: a document never says "no test recorded"');
  A.eq(W.verLine({ kind: 'doc' }, 0).text, '', 'W3: a document with no checks draws no test line');
  A.ok(/<script src="app\/awaywords\.js"><\/script>[^\n]*\n<script src="app\/chat\.js">/.test(read('frontend/index.html')), 'W3: awaywords.js loads right before chat.js');
  A.ok(/head\.className = 'ws-cardhead'/.test(card) && !/className = 'ws-head'/.test(card), 'W3: the card head has its own class (.ws-head is the window header)');
  A.ok(!/className = 'ws-k'/.test(card), 'W3: no uppercase section-label rows');
  A.ok(!/couldn’t test here/.test(card), 'W3: the old "couldn’t test here" line is gone');
  A.ok(/mkFold\(checkItems\.length === 1 \? 'One thing to check' : \(checkItems\.length \+ ' things to check'\), 'ws-notver'\)/.test(card), 'W3: the checks fold');
  A.ok(/const whatFold = mkFold\('What it did', 'ws-what'\)/.test(card) && /whatFold\.appendChild\(fb\)/.test(card), 'W3: the summary and the files fold together');
  A.ok(/applies \? 'Apply patch' : 'Implement'/.test(card), 'W3: a patch the station applies is "Apply patch"');
  A.ok(/if \(folds\.childNodes\.length\) r\.body\.appendChild\(folds\)/.test(card) && card.indexOf('r.body.appendChild(acts)') < card.indexOf('r.body.appendChild(folds)'), 'W3: the folds hang under the keys');
  const css = read('frontend/css/beat-cards.css');
  A.ok(/\.workshop-return \.ws-cardhead \{/.test(css) && /\.workshop-return \.ws-fold > summary \{/.test(css), 'W3: the card head and folds are styled');
  A.ok(/:is\(\.cq-why, \.tc-why, \.tc-draft, \.tc-understanding, \.tc-receipt, \.consent-payload, \.ws-fold\) > summary::before \{ content: '▸ '; \}/.test(css), 'W3: the folds draw the one COMMS disclosure marker');

  A.report('away-card-words.test');
})().catch(e => { console.error(e); process.exit(1); });
