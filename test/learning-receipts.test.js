/* node test/learning-receipts.test.js — Show new learning with Undo. Keep later recall out of Comms. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const A = require('./_assert.js');
const SidecarLR = require('../sidecar/learning-receipts.js');
const FrontLR = require('../frontend/app/learningreceipts.js');

/* 1. Sidecar pure extraction: truthful usedIds gate + tainted exclusion + prefix cleanup */
{
  const recs = [
    { id: 'n1', origin: 'feedback', kind: 'profile', content: 'CORRECTED: "make the jump tighter, less floaty" (on: parkour prototype)' },
    { id: 'n2', origin: 'commander', kind: 'profile', content: 'Always preserve momentum on wall-kick' },
    { id: 'n3', origin: 'reflection', kind: 'fact', content: 'Background routine note (not feedback)' },
    { id: 'n4', origin: 'feedback', kind: 'profile', content: 'DISLIKED: "poisoned"', taintedBy: 'web' },
    { id: 'n5', origin: 'feedback', kind: 'profile', content: 'LIKED: "crisp amber matte HUD" (on: UI pass)' }
  ];
  const used = SidecarLR.extractUsed(recs, ['n1', 'n2', 'n3', 'n4']);
  A.eq(used.length, 2, 'only untainted feedback/commander records actually in usedIds surface');
  A.eq(used[0].id, 'n1', 'first applied feedback record preserved');
  A.eq(used[0].text, 'make the jump tighter, less floaty', 'strips CORRECTED prefix and (on: ...) suffix cleanly');
  A.eq(used[1].id, 'n2', 'standing commander preference preserved');
  A.eq(used[1].text, 'Always preserve momentum on wall-kick', 'keeps standing preference verbatim');

  const liked = SidecarLR.cleanRuleText('LIKED: "crisp matte cards" (on: quest log)');
  A.eq(liked.tone, 'keep', 'LIKED sets keep tone');
  A.eq(liked.text, 'Keep: crisp matte cards', 'LIKED formats plainly');

  const disliked = SidecarLR.cleanRuleText('DISLIKED: "wall of text" (rated missed)');
  A.eq(disliked.tone, 'avoid', 'DISLIKED sets avoid tone');
  A.eq(disliked.text, 'Avoid: wall of text', 'DISLIKED formats plainly');

  // Bounded FIFO ledger + host payload facade isolate by runId and agentId
  const host = SidecarLR.createHost(10);
  host.record('run_1', 'nova', recs, ['n1', 'n5']);
  A.eq(host.forRun('run_1', 'nova').length, 2, 'ledger returns recorded applied rules for exact run + agent');
  A.eq(host.forRun('run_1', 'other').length, 0, 'ledger isolates by agentId');
  A.eq(host.forRun('run_missing', 'nova').length, 0, 'unknown runId returns empty array');

  const emptyPayload = host.proposalsPayload(null, 'run_1', 'nova');
  A.eq([emptyPayload.runId, emptyPayload.proposals.length, emptyPayload.applied.length], ['run_1', 0, 2],
    'proposalsPayload returns additive applied rules even when run had 0 saved proposals');
  const withBatch = host.proposalsPayload({ runId: 'run_1', proposals: [{ id: 'p1' }] }, '', 'nova');
  A.eq([withBatch.proposals.length, withBatch.applied.length], [1, 2],
    'proposalsPayload attaches applied rules alongside batch proposals');
}

/* 2. Frontend proposal splitter + HTML rendering + escaping */
{
  const split = FrontLR.splitProposals([
    { id: 'f1', origin: 'feedback', kind: 'profile', content: 'CORRECTED: "keep replies under <3> bullets"' },
    { id: 'c1', origin: 'commander', kind: 'profile', content: 'Use TypeScript strict mode' },
    { id: 'r1', origin: 'reflection', kind: 'fact', content: 'Routine background note' },
    { id: 'r2', kind: 'fact', content: 'Untagged routine fact' }
  ]);
  A.eq(split.learned.length, 2, 'splits feedback + commander rules into learned receipt');
  A.eq(split.routine.length, 2, 'keeps routine facts in collapsed remembered · N block');

  const learnedHtml = FrontLR.renderLearnedHtml('Nova', split.learned);
  A.ok(learnedHtml.includes('NOVA LEARNED'), 'names agent in learned banner');
  A.ok(learnedHtml.includes('keep replies under &lt;3&gt; bullets') && !learnedHtml.includes('<3>'), 'escapes learned text via canonical U.esc');
  A.ok(learnedHtml.includes('UNDO'), 'includes one-click UNDO button');
  A.ok(learnedHtml.includes('data-tip=') && !/\btitle=/.test(learnedHtml), 'uses data-tip instead of native title=');
}

/* 3. The same rule can be recalled on every run, including background work by the same agent.
   Exercise the actual chat registration, not just the HTML helpers. */
{
  const app = name => fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', name), 'utf8');
  const bus = A.makeBus(), calls = [];
  const context = vm.createContext({
    U: { bus, esc: s => String(s) },
    Harness: { memoryApplied: async id => { calls.push(id); return [{ id: 'n1', text: 'A saved preference' }]; } },
    proposalsWired: false,
    row: () => calls.push('row'),
    autoscroll: () => calls.push('scroll')
  });
  vm.runInContext(app('learningreceipts.js'), context);
  vm.runInContext(A.fnBody(app('chat.js'), 'function wireProposals(') + '\nwireProposals(); wireProposals();', context);
  A.eq(bus._h['memory.write'].length, 1, 'new saves still reach the receipt handler once');
  A.eq(bus._h['memory.proposed'].length, 1, 'pending proposals still reach the consent handler once');
  for (let i = 0; i < 12; i++) bus.emit('memory.recall', { agentId: 'agent', runId: 'run_' + i, count: 1 });
  A.eq(calls, [], 'repeated recall causes no receipt fetches, rows or autoscroll');
  A.eq((bus._h['memory.recall'] || []).length, 0, 'Comms has no recall listener');
}

/* 4. Architecture locks (zero overlays, zero bus emits, zero raw fetches) */
{
  const raw = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'learningreceipts.js'), 'utf8');
  const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  A.ok(!/new\s+MutationObserver/.test(src), 'learningreceipts.js uses zero MutationObservers');
  A.ok(!/\bfetch\s*\(/.test(src), 'learningreceipts.js uses zero raw fetch() calls');
  A.ok(!/U\.bus\.emit/.test(src), 'learningreceipts.js uses zero U.bus.emit calls');
  A.ok(!/\bonclick\s*=/.test(src), 'learningreceipts.js uses zero inline onclick handlers');
}

A.report('learning-receipts.test');
