/* node test/recovery-names-the-call.test.js — AFTER A CRASH THE QUESTION NAMES WHAT TO LOOK AT (12-24).

   "before the restart, did fs.write actually happen?" named no file, so nobody could tell, and "Check it directly" sent a person to nothing.
   The line, the question and the answer to I AM NOT SURE now name the file and its folder (or the command, the address), a write says that the
   file may be incomplete, and where an earlier version of the folder is kept when this run kept one. The station's own part (run-recovery.js
   workingOn), and the page's real question. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs'), path = require('path');
const R = require('../sidecar/run-recovery.js');
const { redact } = require('../sidecar/context.js');
const { functionSourceIn } = require('./helpers/source.js');
const chat = fs.readFileSync(path.join(__dirname, '..', 'frontend/app/chat.js'), 'utf8');

const jail = path.resolve('/stations/one/agent'), project = path.resolve('/work/bakery');
const call = (name, args, more) => Object.assign({ callId: 'c1', name, argsRaw: JSON.stringify(args), folder: jail }, more);
const o = (snapshots, more) => Object.assign({ redact, who: 'NOVA', runId: 'r1', jail, snapshots: () => snapshots || [] }, more);

(async () => {
  // ---- the station's part ----
  const write = R.workingOn(call('fs.write', { path: 'notes/report.md', content: 'SECRET WORDS OF THE REPORT' }), o());
  A.eq([write.on, write.note], ['report.md in ' + path.join(jail, 'notes'), 'The file may be incomplete: open it and look.'], 'a write names the file and its folder');
  A.ok(!/SECRET WORDS/.test(JSON.stringify(write)), 'and nothing of what was being written');
  const kept = [{ runId: 'r1', label: 'fs.write', workTree: '' }], KEPT = 'The file may be incomplete: open it and look. An earlier version of the folder is kept: CREW › AGENTS › NOVA › RECORD › RESTORE POINTS.';
  A.eq(R.workingOn(call('fs.write', { path: 'report.md' }), o(kept)).note, KEPT, 'the version from before, where this run kept one');
  for (const [what, row] of [['another run\'s', { runId: 'r0', workTree: '' }], ['another folder\'s', { runId: 'r1', workTree: project }], ['one that cannot be restored', { runId: 'r1', workTree: '', restoreAvailable: false }]])
    A.ok(!/kept/.test(R.workingOn(call('fs.write', { path: 'report.md' }), o([row])).note), 'no word of it for ' + what);
  A.eq(R.workingOn(call('fs.edit', { path: 'menu.md' }, { folder: project }), o([{ runId: 'r1', workTree: project }])).on, 'menu.md in ' + project, 'a file of a project is named in its folder');
  const patch = R.workingOn(call('fs.patch', { patch: '*** Begin Patch\n*** Update File: a.js\n@@\n-x\n+y\n*** Add File: b.js\n+z\n*** End Patch' }), o());
  A.eq([patch.on, patch.note], ['a.js, b.js in ' + jail, 'The files may be incomplete: open them and look.'], 'a patch names every file');
  A.eq([R.workingOn(call('shell.exec', { command: 'npm\n  run build' }), o()).on, R.workingOn(call('web_request', { method: 'POST', url: 'https://example.test/orders' }), o()).on], ['npm run build', 'https://example.test/orders'], 'a command and an address, on one line');
  A.ok(!R.workingOn(call('shell.exec', { command: 'npm run build' }), o()).note, 'and no word about a file there');
  const key = 'sk-or-v1-' + 'a1b2c3d4'.repeat(8), long = R.workingOn(call('shell.exec', { command: 'deploy --key ' + key + ' ' + 'x'.repeat(400) }), o()).on;
  A.ok(!long.includes(key) && long.length <= 160, 'without a secret, and cut: ' + long.slice(0, 60));
  for (const [what, row, opts] of [['no argument', { callId: 'c1', name: 'fs.write' }, o()], ['a cut off one', { callId: 'c1', name: 'fs.write', argsRaw: '{"path":"rep' }, o()], ['words of a deleted chat', call('fs.write', { path: 'report.md' }), null]])
    A.eq(R.workingOn(row, opts), { callId: 'c1', name: 'fs.write' }, what + ': the name alone, as before');
  A.eq(R.workingOn(call('fs.write', { path: 'report.md' }, { folder: undefined }), o()).on, 'report.md', 'a run from before this version: the file without its folder');

  // ---- the page's question ----
  const page = uncertain => {
    const lines = [], asked = [], answers = [];
    const row = { runId: 'r1', uncertain }, ws = { id: 'w1' };
    const fn = new Function('isActiveWs', 'Channels', 'Harness', 'toolLine', 'choices', 'send', functionSourceIn(chat, 'offerRecoveryReview') + '\nreturn offerRecoveryReview;')(
      () => true, { isBusy: () => false }, { resolveRunRecovery: async (_r, outcomes) => { answers.push(outcomes); return { canContinue: false }; }, prepareReviewedRecovery: async () => ({}) }, t => lines.push(t), (list, pick) => asked.push(pick), async () => {});
    return { lines, asked, answers, open: () => fn(row, ws) };
  };
  let p = page([{ callId: 'c1', name: 'fs.write', on: 'report.md in ' + jail, note: KEPT }]);
  await p.open();
  A.eq(p.lines[0], 'before the restart, did fs.write (report.md in ' + jail + ') actually happen? ' + KEPT + ' StarNet will not run it again while the answer is uncertain.', 'the question names the file, and where the earlier one is');
  await p.asked[0]({ value: 'unknown' });
  A.eq(p.lines[1], 'recovery remains paused — the outcome is still unknown. Check this directly: report.md in ' + jail + '. Then start a new turn with what you found.', 'I AM NOT SURE says what to check');
  p = page([{ callId: 'c1', name: 'fs.write' }]);
  await p.open(); await p.asked[0]({ value: 'unknown' });
  A.eq(p.lines, ['before the restart, did fs.write actually happen? StarNet will not run it again while the answer is uncertain.', 'recovery remains paused — the outcome is still unknown. Check it directly, then start a new turn with what you found.'], 'without the argument the old sentences stay');
  p = page([{ callId: 'c1', name: 'fs.write', on: 'a.md in X' }, { callId: 'c2', name: 'shell.exec', on: 'npm run build' }]);
  await p.open(); await p.asked[0]({ value: 'happened' }); await p.asked[1]({ value: 'unknown' });
  A.ok(/Check this directly: npm run build\. Then/.test(p.lines[2]), 'only what is still unknown is to be checked: ' + p.lines[2]);
  A.ok(functionSourceIn(chat, 'recoverSafeRun').includes("(x.name || 'action') + (x.on ? ` (${x.on})` : '')"), 'the line above the question names it too');
  A.report('recovery-names-the-call');
})().catch(e => { console.error(e); process.exit(1); });
