/* node test/quest-director-ui.test.js — Single-Goal Harness Steps, Blank COMMS PLAY card,
   Post-Run 1-Tap Confirm, and Slate-Clear Auto-Refresh tests. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const A = require('./_assert.js');
const QD = require('../frontend/app/questdirectorui.js');
const QP = require('../frontend/app/questpayoff.js');
const QR = require('../sidecar/questrefresh.js');

/* 1. Harness-generated step checklists (q.steps) */
{
  A.eq(QD.renderSteps(null), '', 'no steps -> renders empty string');
  const html = QD.renderSteps({
    steps: [
      { key: 's1', label: 'Define <jump> physics', done: true },
      { key: 's2', label: 'Build 3 parkour obstacles', done: false },
      { key: 's3', label: 'Add speedrun timer', done: false }
    ]
  }, { limit: 2 });
  A.ok(html.includes('STEPS CONFIGURED BY STARNET'), 'renders StarNet step checklist heading');
  A.ok(html.includes('Define &lt;jump&gt; physics') && !html.includes('<jump>'), 'escapes step labels via canonical U.esc');
  A.ok(html.includes('is-done') && html.includes('+1 more step'), 'marks done steps and shows truthful overflow count');

  const compact = QD.renderSteps({
    steps: [
      { key: 's1', label: 'Done step', done: true },
      { key: 's2', label: 'Next open step', done: false },
      { key: 's3', label: 'Third step', done: false }
    ]
  }, { limit: 1, openFirst: true });
  A.ok(compact.includes('Next open step') && !compact.includes('Done step') && compact.includes('+1 more step'),
    'openFirst leads compact COMMS step row with the next unfinished step');
}

/* 2. Single-goal resolution (never treats unconfirmed proposed guess as adopted) */
{
  A.eq(QD.activeGoalText({ northStar: { text: 'Unconfirmed guess', source: 'inferred', status: 'proposed' } }, null), '',
    'unconfirmed proposed northStar is not treated as adopted goal');
  A.eq(QD.activeGoalText({ northStar: { text: 'Build a parkour game', source: 'goal', status: 'adopted' } }, null), 'Build a parkour game',
    'Commander goal resolves cleanly');
  A.eq(QD.activeGoalText(null, { goal: { text: 'Launch indie demo' } }), 'Launch indie demo',
    'GoalStore brief goal resolves when northStar is absent');
}

/* 3. QUEST LOG Next-Quest card & anti-duplication strip */
{
  A.eq(QD.renderRecommendedNext({ open: [], brief: null, refresh: null }), '', 'no goal declared -> no card');

  A.eq(QD.renderRecommendedNext({
    open: [{ kind: 'ledger', status: 'open', title: 'Playtest jump 4' }],
    brief: { goal: { id: 'g1', text: 'Build a parkour game' }, next: { id: 'm1', text: 'Tune jump' }, inFlight: true },
    refresh: null
  }), '', 'in-flight milestone suppresses duplicate card');

  const strip = QD.renderRecommendedNext({
    hasListBelow: true,
    open: [{ id: 'q:1', kind: 'ledger', status: 'open', title: 'Build parkour level', contract: { type: 'attest' } }],
    refresh: { enabled: true, northStar: { text: 'Build a parkour game', source: 'goal', status: 'adopted' } }
  });
  A.ok(strip.includes('qd-goal-strip') && strip.includes('ACTIVE GOAL') && strip.includes('Build a parkour game') && !strip.includes('Build parkour level'),
    'hasListBelow renders compact single-goal strip without duplicating quest #1');

  const withRec = QD.renderRecommendedNext({
    open: [
      { kind: 'dossier', status: 'open', title: 'Tell us about yourself' },
      {
        id: 'q:1', kind: 'ledger', status: 'open', contract: { type: 'attest' },
        title: 'Playtest wall-kick <corridor>', whyNow: 'Physics stalled at platform 8',
        steps: [{ key: 's1', label: 'Tune wall-kick impulse', done: false }]
      }
    ],
    brief: { goal: { id: 'g1', text: 'Build a parkour game' }, next: null, inFlight: false },
    refresh: { enabled: true, northStar: { text: 'Build a parkour game', source: 'goal', status: 'adopted' } }
  });
  A.ok(withRec.includes('ACTIVE QUEST') && withRec.includes('PLAY') && withRec.includes('COMPLETE'), 'offers PLAY and 1-tap COMPLETE');
  A.ok(withRec.includes('Playtest wall-kick &lt;corridor&gt;') && !withRec.includes('<corridor>'), 'escapes quest title cleanly');
  A.ok(withRec.includes('Tune wall-kick impulse'), 'surfaces harness-generated steps');
  A.ok(!/\bmission\b/i.test(withRec), 'uses plain Goal/Quest/Step vocabulary (never "mission")');

  const emptyRec = QD.renderRecommendedNext({
    open: [],
    brief: { goal: { id: 'g1', text: 'Build a parkour game' }, next: null, inFlight: false },
    refresh: { enabled: true, northStar: { text: 'Build a parkour game', source: 'goal', status: 'adopted' } }
  });
  A.ok(emptyRec.includes('GENERATE QUESTS') && emptyRec.includes('REVIEW OUTCOME'), 'zero open quests offers GENERATE QUESTS');
  A.ok(!/add a step/i.test(emptyRec), 'never tells user to manually type steps');
}

/* 4. Blank new COMMS session Active Quest Card */
{
  A.eq(QD.renderBlankSessionCardHtml(null), '', 'blank COMMS session stays uncluttered when no quest exists');
  const step = QD.resolveNextStep({
    open: [
      { id: 'q:1', kind: 'ledger', status: 'open', title: 'Test wall-kick <jumps>', desc: 'Dial in apex and coyote timing', contract: { type: 'attest' }, domain: 'building', steps: [{ key: 's1', label: 'Measure apex height', done: false }] },
      { id: 'q:2', kind: 'ledger', status: 'open', title: 'Add speedrun timer', contract: { type: 'attest' } }
    ],
    refresh: { enabled: true, northStar: { text: 'Build a speedrun parkour game', source: 'goal', status: 'adopted' } }
  });
  const html = QD.renderBlankSessionCardHtml(step);
  A.ok(html.includes('ACTIVE QUEST') && html.includes('Build a speedrun parkour game'), 'blank COMMS card names active goal');
  A.ok(html.includes('Test wall-kick &lt;jumps&gt;') && !html.includes('<jumps>'), 'blank COMMS card escapes title via U.esc');
  A.ok(html.includes('Measure apex height'), 'blank COMMS card shows next harness-generated step');
  A.ok(html.includes('PLAY') && html.includes('COMPLETE') && html.includes('NEXT (1/2)') && html.includes('QUEST LOG'),
    'blank COMMS card offers PLAY, 1-tap COMPLETE, quest paging, and QUEST LOG link');
  A.ok(html.includes('data-tip=') && !/\btitle=/.test(html), 'blank COMMS card uses data-tip instead of native title=');
  A.ok(!/\bmission\b/i.test(html), 'blank COMMS card uses Goal/Quest/Step vocabulary only');

  const prompt = QD.launchPromptFor(step);
  A.ok(prompt.includes('Test wall-kick <jumps>') && prompt.includes('1. Measure apex height'), 'launchPromptFor includes harness steps');
  A.ok(QD.formatStepsBlock(step).includes('1. Measure apex height'), 'formatStepsBlock formats open quest steps for StationUI');
}

/* 5. QuestPayoff truthful 1-tap post-run matcher (never auto-completes; strict bounds) */
{
  const open = [
    { id: 'q:1', kind: 'ledger', status: 'open', title: 'Build parkour obstacle prototype', contract: { type: 'attest' }, steps: [{ key: 's1', label: 'Add wall-run timer checkpoint' }] },
    { id: 'q:2', kind: 'ledger', status: 'open', title: 'Deploy dish prop', contract: { type: 'prop', key: 'dish' } },
    { id: 'q:3', kind: 'ledger', status: 'open', title: 'Already attested quest', contract: { type: 'attest' }, attest: { evidence: 'done' } }
  ];
  A.eq(QP.matchRunToQuest({ runId: 'r1', ok: false, toolsOk: 3, title: 'parkour prototype', text: 'wall-run' }, open), null, 'failed run never offers quest completion');
  A.eq(QP.matchRunToQuest({ runId: 'r2', ok: true, toolsOk: 0, delivered: 0, title: 'parkour prototype', text: 'chatted about wall-run' }, open), null, 'plain chat with 0 tools and no questId never offers completion');
  const emptyBound = QP.matchRunToQuest({ runId: 'r2b', ok: true, toolsOk: 0, delivered: 0, questId: 'q:1', title: 'parkour', text: '   ' }, open);
  A.eq(emptyBound, null, 'bound PLAY run with 0 tools, 0 deliverables, and empty reply stays quiet');
  const exact = QP.matchRunToQuest({ runId: 'r3', ok: true, toolsOk: 1, questId: 'q:1', title: 'unrelated title', text: 'finished' }, open);
  A.eq(exact && exact.id, 'q:1', 'bound questId matches open attest quest');
  const qLine = QP.confirmQuestionFor(open[0]);
  A.eq(qLine, 'did that finish “Build parkour obstacle prototype”?', 'confirm beat asks plainly instead of claiming progress');
  A.ok(!/moved your quest forward/i.test(qLine), 'confirm beat never claims the harness proved forward progress');
  const topic = QP.matchRunToQuest({ runId: 'r4', ok: true, toolsOk: 2, title: 'Parkour prototype', text: 'Implemented obstacle and timer checkpoint' }, open);
  A.eq(topic && topic.id, 'q:1', 'real-work run overlapping >= 2 quest/step tokens offers 1-tap confirm');
  A.eq(QP.matchRunToQuest({ runId: 'r5', ok: true, toolsOk: 2, questId: 'q:2', title: 'Deploy dish prop', text: 'dish' }, open), null, 'mechanical prop quest never gets attest confirm offer');
  A.eq(QP.matchRunToQuest({ runId: 'r6', ok: true, toolsOk: 2, questId: 'q:3', title: 'Already attested quest', text: 'done' }, open), null, 'already-attested quest is never double-offered');
  const declined = new Map([['q:1', QP.DECLINE_LIMIT]]);
  A.eq(QP.matchRunToQuest({ runId: 'r7', ok: true, toolsOk: 2, questId: 'q:1', title: 'parkour', text: 'prototype' }, open, declined), null, 'declined >= limit stops nagging');
  A.ok(QP.evidenceForQuickComplete(open[0]).length >= 10, 'quick-complete evidence meets sidecar MIN_EVIDENCE');
  A.ok(QP.evidenceForRun({ toolsOk: 2, title: 'parkour run' }, open[0]).length >= 10, 'run evidence meets sidecar MIN_EVIDENCE');
}

/* 6. Sidecar QuestRefresh.decide immediate slate-clear fast path (15s anti-double-spend guard) */
{
  const baseState = { v: 1, lastCycleAt: 100000, contextKey: 'ctx-1', northStar: { text: 'Parkour game', source: 'goal', status: 'adopted' } };
  const tooSoon = QR.decide(baseState, { now: 105000, openCount: 0, contextKey: 'ctx-2', immediate: true });
  A.eq(tooSoon.fire, false, 'blocks immediate refresh inside 15s anti-double-spend window');
  const cleared = QR.decide(baseState, { now: 120000, openCount: 0, contextKey: 'ctx-2', immediate: true });
  A.eq([cleared.fire, cleared.why], [true, 'caught-up'], 'triggers caught-up refresh right away when slate clears past 15s');
  const unchanged = QR.decide(baseState, { now: 120000, openCount: 0, contextKey: 'ctx-1', immediate: true });
  A.eq(unchanged.fire, false, 'does not trigger immediate refresh when contextKey has not moved');
  const stillOpen = QR.decide(baseState, { now: 120000, openCount: 2, contextKey: 'ctx-2', immediate: true });
  A.eq(stillOpen.fire, false, 'does not trigger immediate refresh when quests are still open');
  const normal = QR.decide(baseState, { now: 120000, openCount: 0, contextKey: 'ctx-2' });
  A.eq(normal.fire, false, 'omitting immediate keeps standard 1h caught-up gap untouched');
}

/* 7. Clean native architecture locks (zero overlays, zero raw fetches, zero bus emits) */
{
  for (const rel of ['frontend/app/questdirectorui.js', 'frontend/app/questpayoff.js']) {
    const raw = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    A.ok(!/new\s+MutationObserver/.test(src), rel + ': zero MutationObservers');
    A.ok(!/\bfetch\s*\(/.test(src), rel + ': zero raw fetch() calls');
    A.ok(!/\.rerender\s*\(/.test(src), rel + ': zero synchronous StationUI.rerender() calls');
    A.ok(!/U\.bus\.emit/.test(src), rel + ': zero U.bus.emit calls');
    A.ok(!/\bonclick\s*=/.test(src), rel + ': zero inline onclick handlers (CSP-clean)');
  }
  A.eq(typeof QD.renderMainGoalsPanel, 'undefined', 'held-back 3-goal roster is absent from QuestDirectorUI');
}

A.report('quest-director-ui.test');
