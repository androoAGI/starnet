'use strict';
/* A run interrupted AGAIN while it was being recovered is offered, never retried on its own (support 11-20, "charged for
   failed runs"). The real recoverSafeRun runs against fakes: an interrupted continuation (canAskToContinue) gets one
   line and a Continue / Leave it choice; nothing is prepared or sent until Continue, and Continue prepares with the
   Commander's yes (commanderAsked) before the one continuation request. The harness client carries that yes to the
   sidecar, and the sidecar refuses an automatic continuation of such a run without it. */
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const chat = fs.readFileSync(path.join(root, 'frontend', 'app', 'chat.js'), 'utf8');
const harness = fs.readFileSync(path.join(root, 'frontend', 'app', 'harness.js'), 'utf8');
const { readSidecarIndex } = require('./helpers/source.js');
const index = readSidecarIndex();
const src = A.fnBody(chat, 'async function recoverSafeRun');

A.ok(/commanderAsked: true/.test(harness) && /prepareAutomaticRecovery\(row, opts\)/.test(harness), 'the client sends the Commander\'s yes only when the caller passes it');
A.ok(/automatic && runRecoveryWasContinuation\(current\) && body\.commanderAsked !== true/.test(index), 'the continue route refuses an automatic retry of an interrupted continuation without the yes');
A.ok(/canAutoContinue: canAutoContinueRunRecovery\(r\)/.test(index) && /canAskToContinue: canAskToContinueRunRecovery\(r\)/.test(index), 'the recovery listing names both states');

function make(rows, over) {
  const o = over || {};
  const lines = [], sent = [], prepared = [], offered = [];
  const claims = new Set(), notices = new Set();
  const fn = new Function('fetch', 'Harness', 'Channels', 'isActiveWs', 'recoveryClaims', 'recoveryNotices', 'toolLine', 'offerRecoveryReview', 'send', 'choices',
    src + '\nreturn recoverSafeRun;')(
    async () => ({ ok: true, json: async () => ({ briefs: [] }) }),
    { runRecoveries: async () => rows, prepareAutomaticRecovery: async (row, opts) => { prepared.push({ row, opts }); if (o.prepareFails) throw new Error('no'); return { continuationToken: 'tok' }; } },
    { isBusy: () => false }, () => true, claims, notices,
    line => lines.push(line), () => { throw new Error('unexpected review path'); },
    async (text, options) => { sent.push({ text, options }); },
    (items, onPick) => offered.push({ items, onPick })
  );
  return { fn, lines, sent, prepared, offered, claims, notices };
}
const ws = { id: 'stream-one', agentId: 'agent-one' };
const again = { runId: 'again-one', streamId: ws.id, agentId: ws.agentId, startedAt: 2, canAutoContinue: false, canAskToContinue: true, recoveryOf: 'first-one', userTitle: 'Finish the report' };
const first = { runId: 'first-two', streamId: ws.id, agentId: ws.agentId, startedAt: 1, canAutoContinue: true, userTitle: 'Other task' };

(async () => {
  // 1. interrupted again → one line + a choice; nothing prepared, nothing sent
  let t = make([again]);
  let out = await t.fn(ws, true);
  A.eq(out, 'asked', 'an interrupted continuation is asked about, not started');
  A.eq(t.prepared.length + t.sent.length, 0, 'no continuation is prepared or sent before the Commander answers');
  A.eq(t.lines.length, 1, 'one line explains why it stopped');
  A.ok(/interrupted again/.test(t.lines[0]) && /billed by your model provider/.test(t.lines[0]), 'the line says it was interrupted again and that a retry is billed');
  A.eq(t.offered.length, 1, 'one choice is offered');
  A.eq(t.offered[0].items.map(i => i.value), ['continue', 'leave'], 'Continue / Leave it');

  // 2. the same page asked again (another reconnect) → no second line or choice
  out = await t.fn(ws, true);
  A.eq([out, t.lines.length, t.offered.length], ['asked', 1, 1], 'a second reconnect does not repeat the question');

  // 3. Leave it → nothing happens
  await t.offered[0].onPick({ value: 'leave' });
  A.eq(t.prepared.length + t.sent.length, 0, 'Leave it spends nothing');

  // 4. Continue → prepared WITH the yes, then exactly one continuation request
  t = make([again]);
  await t.fn(ws, true);
  await t.offered[0].onPick({ value: 'continue' });
  A.eq(t.prepared.length, 1, 'Continue prepares one continuation');
  A.ok(t.prepared[0].row === again && t.prepared[0].opts && t.prepared[0].opts.commanderAsked === true, 'it carries the Commander\'s yes');
  A.eq(t.sent.length, 1, 'exactly one continuation request');
  A.ok(t.sent[0].text === again.userTitle && t.sent[0].options.recovery && t.sent[0].options.recovery.continuationToken === 'tok' && t.sent[0].options.recoveryResume === true, 'through the ordinary recovery send');
  await t.offered[0].onPick({ value: 'continue' });
  A.eq(t.sent.length, 1, 'a double click sends nothing more');

  // 5. a failed preparation sends nothing and says so
  t = make([again], { prepareFails: true });
  await t.fn(ws, true);
  await t.offered[0].onPick({ value: 'continue' });
  A.eq(t.sent.length, 0, 'a failed preparation sends nothing');
  A.ok(/could not be prepared/.test(t.lines[t.lines.length - 1]), 'and says so');
  A.ok(!t.claims.has(again.runId), 'its claim is released for a later try');

  // 6. a first interruption still continues on its own (the one automatic retry is kept)
  t = make([again, first]);
  out = await t.fn(ws, true);
  A.eq(out, 'started', 'a first interruption still resumes automatically');
  A.eq([t.sent.length, t.offered.length], [1, 0], 'without a question');

  // 7. quiet (no announce): never asks, never sends
  t = make([again]);
  out = await t.fn(ws, false);
  A.eq([out, t.lines.length, t.offered.length, t.sent.length], ['asked', 0, 0, 0], 'a quiet pass neither asks nor sends');

  A.report('recovery-ask-again');
})().catch(e => { console.error(e); process.exitCode = 1; });
