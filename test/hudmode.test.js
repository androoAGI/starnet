/* node test/hudmode.test.js
   Locks HUD MODE (frontend/app/hudmode.js + src-tauri/src/hud_mode.rs):
     · the deck's feed model states only what the harness proved — the /api/state/snapshot is the
       authority on what is running, events only enrich it, and nothing is claimed before the first
       snapshot lands;
     · the page wiring (button, stylesheet, script) and the station windows staying reachable;
     · the desktop wiring: module, managed state, commands, the tray's HUD Mode / Open StarNet paths,
       and the HUD's restore floor mirroring the main window's builder. */
'use strict';
const { readTauriSource } = require('./helpers/tauri-source.js');
const { readSidecarSource, sidecarFunctionSource } = require('./helpers/source');
const fs = require('fs');
const path = require('path');
const A = require('./_assert.js');
const H = require('../frontend/app/hudmode.js');

const ROOT = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const names = { agent: { name: 'NOVA', color: '#4af' }, researcher: { name: 'ORION', color: '#4c8' } };
const who = id => names[id] || null;
const T0 = 1_800_000_000_000;

// ---- a workflow's later step is named by the work, never by the instructions the station wrote for it ----
{
  const Pipe = require('../frontend/app/pipeline.js');
  const sent = 'PIPELINE HANDOFF — you are stage 2 of a work line on this station.\n\nThe original request was:\nWrite the weekly brief\n\nThe upstream stage (NOVA) produced:\nThree facts.\n\nDo ONLY your part — x';
  A.ok(Pipe.isHandoff(sent), 'the words under test are the station\'s own framing');
  A.eq(H.jobWords(sent), 'Workflow step 2: Write the weekly brief', 'the card names the step and what was asked');
  A.eq(H.jobWords(sent.replace(/\s+/g, ' ')), 'Workflow step 2: Write the weekly brief', 'also when the record kept it on one line');
  A.eq(H.jobWords('PIPELINE HANDOFF — you are stage 3 of a work line on this station. The orig'), 'Workflow step 3', 'and when the record cut it short');
  A.eq(H.jobWords('Explain the PIPELINE HANDOFF — you are stage 2 text'), 'Explain the PIPELINE HANDOFF — you are stage 2 text', 'the Commander\'s own words stay');
  A.eq(H.taskOfRun('r1', [{ id: 's1', runIds: ['r1'], title: 'x', history: [{ role: 'user', content: sent }] }]).task, 'Workflow step 2: Write the weekly brief', 'a live step too');
  const row = { runId: 'r2', agentId: 'agent', title: sent, status: 'done', reason: 'done', startedAt: T0 - 9000, endedAt: T0 - 5000, streamId: 's1' };
  const f = H.createFeed(); H.applySnapshot(f, { runs: [], prompts: [], queues: [] }, T0);
  const card = H.workItems({ feed: f, finished: [row], now: T0 }).find(x => x.runId === 'r2');
  A.eq(card && card.task, 'Workflow step 2: Write the weekly brief', 'and a finished one');
}
// ---- HUD QA 2026-09-30: controls only where they work, truthful endings ----
{
  const f = H.createFeed();
  H.applySnapshot(f, { runs: [
    { runId: 'r-com', agentId: 'agent', startedAt: T0 - 5000, stoppable: true },
    { runId: 'r-line', agentId: 'researcher', startedAt: T0 - 9000, source: 'host', stoppable: false },
    { runId: 'r-old', agentId: 'agent', startedAt: T0 - 1000 }
  ], prompts: [], queues: [] }, T0);
  const by = id => H.workItems({ feed: f, now: T0 }).find(x => x.runId === id);
  const st = [{ id: 's1', runIds: ['r9'], history: [{ role: 'user', content: 'Go' }, { role: 'assistant', sourceRunId: 'r9', content: 'Part one.\n[steering] Also list the biggest files\nPart two.' }] }];
  A.eq(H.replyOfRun('r9', 's1', st), 'Part one.\n\nPart two.', 'a direction echoed into the reply is never shown as the agent\'s result');
  A.eq(H.replyOfRun('r9', 's1', [{ id: 's1', history: [{ role: 'assistant', sourceRunId: 'r9', content: '\n[steering] 1 steering note arrived as this run was ending and was NOT applied\n' }] }]), '', 'a reply that is only steering echoes is no reply');
  A.ok(by('r-com').canStop && by('r-com').canSteer, 'a run the station can stop offers STOP and a direction');
  A.ok(!by('r-line').canStop && !by('r-line').canSteer, 'a work-line step /api/cancel cannot reach offers neither (no "Stop requested." for a stop that never happens)');
  A.ok(by('r-old').canStop, 'an older station that does not say keeps the controls');
  // quick win 12: the card reads /api/cancel's own answer — a stop that found no live run never reads "Stop requested."
  A.eq(H.commandReceipt('stop', 'run', { ok: true, stopped: false }), 'Nothing to stop: this run had already ended.', 'a cancel that stopped nothing says so');
  A.eq(H.commandReceipt('stop', 'run', { ok: true, stopped: true }), 'Stop requested.', 'a cancel that reached a live run is a stop request');
  A.eq(H.commandReceipt('stop', 'run', null), 'Stop requested.', 'an older station that does not say keeps the old line');
  A.eq(H.commandReceipt('stop', 'worker', { ok: true, stopped: false }), 'Stop requested.', 'a worker interrupt is answered by its own route, unchanged');
  A.eq(H.commandReceipt('steer', 'run', { ok: true }), 'Direction sent. The agent takes it before its next step.', 'a direction keeps its receipt');
  const workers = [
    { id: 'w1', agentId: 'researcher', status: 'stale', prompt: 'Dig up the docs', completedAt: T0 - 1000 },
    { id: 'w2', agentId: 'researcher', status: 'refused', prompt: 'Do the thing', completedAt: T0 - 2000 },
    { id: 'w3', agentId: 'researcher', status: 'weird', prompt: 'Other', completedAt: T0 - 3000 },
    { id: 'w4', agentId: 'researcher', status: 'stale', reason: 'stalled: no progress for 450s — the liveness check stopped this worker (threshold 420s)', prompt: 'Hung on a tool', completedAt: T0 - 500 }
  ];
  const items = H.workItems({ feed: H.createFeed(), workers, now: T0 });
  const w = id => items.find(x => x.workerId === id);
  A.eq([w('w1').state, w('w1').status], ['interrupted', 'Interrupted when the station restarted'], 'a worker a restart cut off is interrupted (review 9): never "done", never a stop or the fault');
  A.eq([w('w2').state, w('w2').status], ['fault', 'Refused'], 'a refused worker is a fault');
  A.eq([w('w3').state, w('w3').status], ['fault', 'Ended (weird)'], 'an ending the HUD does not know is never painted done, nor a stop (review 9: no proof of an ending)');
  A.eq([w('w4').state, w('w4').status], ['interrupted', 'Interrupted: it made no progress'], 'a worker the liveness check stopped is never blamed on a restart that did not happen');
  const js = fs.readFileSync(path.join(ROOT, 'frontend/app/hudmode.js'), 'utf8');
  A.ok(!js.includes('No result was recorded') && js.includes("'Its reply isn’t shown here.'") && js.includes("'Its reply is in the conversation.'"),
    'a finished card with no reply on this page says where the reply is, never that there was none');
  A.ok(js.includes("setText(v.clock, down ? 'NO LINK'") && js.includes("v.node.dataset.state = down ? 'fault'"), 'the widget stops its clocks and says NO LINK when the station stops answering');
  A.ok(js.includes('if (S.followId === id && S.followKey === key && cameraOn(id)) return;'), 'a follow the world could not take (or dropped) is retried, never marked done');
  A.ok(js.includes("if (S.busy) { S.exitAfter = true;") && js.includes("invoke('starnet_hud_status').then(v => (v && v.active ? invoke('starnet_hud_set', { active: false }) : null))") && js.includes('else exit(); };'),
    'leaving is never dropped: during entry it runs right after, and a page that lost the HUD still hands the window back');
  A.ok(js.includes('holdToMove(open); holdToMove(rows);') && js.includes('cur.startDragging()') && js.includes("invoke('plugin:window|start_dragging', { label: 'main' })") && js.includes('if (!justMoved()) setView(\'activity\');'),
    'the agent cam moves: hold the picture or a row and drag the window; a press that does not move stays a click');
  A.ok(fs.readFileSync(path.join(ROOT, 'src-tauri/capabilities/default.json'), 'utf8').includes('core:window:allow-start-dragging'), 'the window may start an OS drag');
  {
    // the header drags from ANY part of the title, the session name included (org P26 put it in a child span). Tauri 2's
    // drag.js isDragRegion rule, verbatim in shape: a bare attribute drags only when the press lands ON that element,
    // 'deep' drags from its whole subtree, a clickable with no attribute blocks.
    const isDragRegion = (composedPath) => {
      for (const n of composedPath) {
        const attr = n.attrs['data-tauri-drag-region'];
        if (n.clickable && attr === undefined) return false;
        if (attr === undefined) continue;
        if (attr === 'false') return false;
        if (attr === 'deep') return true;
        if (attr === '' || attr === 'true') return n === composedPath[0];
      }
      return false;
    };
    const titleAttr = (/S\.els\.title\.setAttribute\('data-tauri-drag-region', '([^']*)'\)/.exec(js) || [])[1];
    const h3Attr = (/S\.els\.h3\.setAttribute\('data-tauri-drag-region', '([^']*)'\)/.exec(js) || [])[1];
    const h3 = { attrs: { 'data-tauri-drag-region': h3Attr } }, title = { attrs: { 'data-tauri-drag-region': titleAttr } };
    const name = { attrs: {} }, key = { attrs: {}, clickable: true };
    A.ok(isDragRegion([name, title, h3]), 'a press on the session name in the HUD header moves the window');
    A.ok(isDragRegion([title, h3]) && isDragRegion([h3]), '…as does the word COMMS and the empty header');
    A.ok(!isDragRegion([key, h3]), 'a header key stays a click (the h3 is not deep)');
    A.eq(h3Attr, '', 'the h3 keeps the bare (self-only) attribute');
  }
  // quick win 12: /api/cancel also reaches a run its run-table entry holds a stop for (a routine hop, a line step, a hub run,
  // /v1, a queued turn), so the snapshot offers STOP on exactly the runs it can stop — no more, no fewer (run-table S3; the
  // live proof is test/run-registry-coverage.http.test.js: every surface's row is stoppable and /api/cancel ends it)
  const snap = sidecarFunctionSource('handleStateSnapshot');
  A.ok(snap.length > 500 && snap.length < 20000, 'one bounded handleStateSnapshot');
  A.ok(snap.includes('row.stoppable = runReachable(r.runId);') && snap.includes('for (const r of runTable.live())'),
    'the snapshot says which runs /api/cancel can reach, every run-table run included (additive)');
  const reach = sidecarFunctionSource('runReachable');
  A.ok(reach.includes('runTable.stoppable(id)'), 'one reach for the snapshot\'s flag, STOP and steer');
  const cancel = sidecarFunctionSource('handleCancel');
  const stopById = sidecarFunctionSource('stopRunById');
  A.ok(cancel.includes("stopped: stopRunById(body.runId, 'cancel')") && stopById.includes('return runTable.stop(id, cause);'),
    'the same reach /api/cancel stops through, and it says whether it stopped one');
  const world = fs.readFileSync(path.join(ROOT, 'frontend/app/world.js'), 'utf8');
  A.ok(world.includes('function cameraState()') && world.includes('function restoreCamera(st)') && world.includes('cameraState, restoreCamera,'), 'the world hands a borrowed camera back exactly');
  const rs = fs.readFileSync(path.join(ROOT, 'src-tauri/src/hud_mode.rs'), 'utf8');
  A.ok(rs.includes('rect = Some(unfolded_rect(r, g.unfolded_w, h));') && rs.includes('let back = station_rect_back('), 'the HUD never walks off-screen on exit, and the station never comes back on a monitor that is gone');
}

// ---- nothing asserted before the first snapshot ----
{
  const f = H.createFeed();
  const v = H.view(f, who, T0);
  A.eq(v.summary.text, '…', 'no snapshot yet and nothing seen: the deck claims neither IDLE nor WORKING');
  A.eq(v.live.length, 0, 'no rows invented');
}

// ---- a run the page watched: start → tool → tool result → tokens → end ----
{
  const f = H.createFeed();
  H.onRunStart(f, { agentId: 'agent', runId: 'r1', trigger: 'directive', model: 'm' }, T0);
  let v = H.view(f, who, T0 + 1000);
  A.eq(v.summary, { text: '1 WORKING', tone: 'live' }, 'a watched run.start counts as working');
  A.eq([v.live[0].name, v.live[0].step, v.live[0].elapsed], ['NOVA', 'RUNNING', '1s'], 'row names the agent, the honest step, the clock');
  H.onToolCall(f, { agentId: 'agent', runId: 'r1', callId: 'c1', name: 'mcp__github__create_issue' }, T0 + 2000);
  A.eq(H.view(f, who, T0 + 2000).live[0].step, 'GITHUB::CREATE.ISSUE', 'tool in flight is named (CAM-HUD spelling)');
  A.eq(H.onToolResult(f, { agentId: 'agent', runId: 'r1', callId: 'other' }, T0 + 2100), false, 'another call\'s result does not clear this tool');
  A.eq(H.onToolResult(f, { agentId: 'agent', runId: 'r1', callId: 'c1' }, T0 + 2200), true, 'its own result clears it');
  A.eq(H.view(f, who, T0 + 2200).live[0].step, 'RUNNING', 'back with the model: the row stops naming a finished tool');
  A.eq(H.onToken(f, { agentId: 'agent', runId: 'r1', delta: 'Hel' }, T0 + 2300), true, 'first token flips the row');
  A.eq(H.onToken(f, { agentId: 'agent', runId: 'r1', delta: 'lo' }, T0 + 2400), false, 'later tokens change nothing (no re-render per delta)');
  A.eq(H.view(f, who, T0 + 2400).live[0].step, 'WRITING REPLY', 'streaming text is a provable step');
  H.onRunEnd(f, { agentId: 'agent', runId: 'r1', reason: 'done', turns: 2, usd: 0 }, T0 + 3000);
  v = H.view(f, who, T0 + 4000);
  A.eq(v.live.length, 0, 'run.end removes the live row');
  A.eq([v.recent[0].name, v.recent[0].text, v.recent[0].ago], ['NOVA', 'DONE', 'just now'], 'the finish is shown as recent');
  A.eq(H.view(f, who, T0 + 16 * 60 * 1000).recent.length, 0, 'a finish older than the recent window leaves');
}

// ---- the snapshot is the authority ----
{
  const f = H.createFeed();
  // a run the page never saw start (a routine, a channel message, a run from before the HUD opened)
  A.ok(H.applySnapshot(f, { ts: T0, runs: [{ runId: 'cron1', agentId: 'researcher', startedAt: T0 - 65_000, source: 'cron' }], prompts: [], queues: [{ agentId: 'researcher', depth: 2 }] }, T0), 'snapshot applies');
  let v = H.view(f, who, T0);
  A.eq([v.live[0].name, v.live[0].elapsed, v.live[0].queued], ['ORION', '1m 05s', 2], 'unseen server run appears with the server\'s start clock and queue depth');
  // a permission prompt pending on it
  H.applySnapshot(f, { runs: [{ runId: 'cron1', agentId: 'researcher', startedAt: T0 - 65_000 }], prompts: [{ runId: 'cron1', agentId: 'researcher', promptId: 'p' }], queues: [] }, T0 + 4000);
  v = H.view(f, who, T0 + 4000);
  A.eq([v.summary.text, v.live[0].step, v.live[0].waiting], ['1 NEEDS YOU', 'NEEDS YOUR OK', true], 'a pending prompt is the headline');
  // a lost run.end: the snapshot stops listing the run → it is gone
  H.applySnapshot(f, { runs: [], prompts: [], queues: [] }, T0 + 8000);
  v = H.view(f, who, T0 + 8000);
  A.eq([v.live.length, v.summary.text], [0, 'STATION IDLE'], 'a confirmed run the snapshot drops is not kept alive by a stale event');
  // a delegated worker's approval is filed under its LEAD's run and names the worker's own run (2026-11-28: two crew held
  // on a file write read "Working" in the HUD while COMMS said "2 need you")
  {
    const g = H.createFeed();
    H.applySnapshot(g, { runs: [
      { runId: 'lead1', agentId: 'agent', startedAt: T0 - 20_000, source: 'interactive' },
      { runId: 'wrun1', agentId: 'researcher', startedAt: T0 - 9000, source: 'subagent' }
    ], prompts: [{ runId: 'lead1', workerRunId: 'wrun1', agentId: 'researcher', promptId: 'p1' }], queues: [] }, T0);
    const crew = [{ id: 'agent', name: 'Nova' }, { id: 'researcher', name: 'Orion' }];
    const items = H.workItems({ feed: g, workers: [{ id: 'w1', runId: 'wrun1', agentId: 'researcher', status: 'running', working: true, canInterrupt: true, prompt: 'Write the launch email', startedAt: T0 - 9000 }], agents: crew, now: T0 });
    const held = items.find(x => x.workerId === 'w1');
    A.eq([held.state, held.status], ['ask', 'Needs your OK'], 'a worker held on an approval reads NEEDS YOUR OK on its ACTIVITY card, never "Working"');
    A.eq(H.feedSummary(items, g, true).tone, 'ask', '…and the HUD\'s headline says something needs you');
    const tile = H.widgetTiles(items, 'agent', crew).tiles.find(x => x.agentId === 'researcher');
    A.eq([tile && tile.state, tile && tile.step], ['ask', 'Needs your OK'], '…and its agent cam row is the gold one');
    const free = H.createFeed();
    H.applySnapshot(free, { runs: [{ runId: 'wrun1', agentId: 'researcher', startedAt: T0 - 9000, source: 'subagent' }], prompts: [], queues: [] }, T0);
    A.eq(H.workItems({ feed: free, workers: [{ id: 'w1', runId: 'wrun1', agentId: 'researcher', status: 'running', working: true, prompt: 'x', startedAt: T0 - 9000 }], now: T0 })[0].status, 'Working',
      'with no prompt pending the same worker is working (the gold is never a guess)');
  }
  // 2026-11-28: a held ask says WHAT it wants and WHEN the harness denies it unanswered (the snapshot's deadlineAt: the waiter's
  // own timer), and one the harness let run out says so on that work's card, where it used to go back to "Working"
  {
    const crew = [{ id: 'agent', name: 'Nova' }, { id: 'researcher', name: 'Orion' }];
    const words = row => ({ p1: 'change launch-email.md', q1: 'Which tone should the email take?', p9: 'change tagline.md' })[row.promptId] || '';
    const g = H.createFeed();
    H.applySnapshot(g, { ts: T0, runs: [{ runId: 'r1', agentId: 'agent', startedAt: T0 - 5000, source: 'interactive' }],
      prompts: [{ runId: 'r1', agentId: 'agent', promptId: 'p1', tool: 'fs.write', deadlineAt: T0 + 120_000 }], queues: [] }, T0, words);
    const card = t => H.workItems({ feed: g, agents: crew, now: t }).find(x => x.runId === 'r1');
    A.eq([card(T0 + 1000).state, card(T0 + 1000).status], ['ask', 'Needs your OK'], 'the asking card still reads NEEDS YOUR OK');
    A.eq(card(T0 + 1000).asked, { text: 'Wants to change launch-email.md. Denied in 1:59 if you don’t answer.', tone: 'ask' },
      'it says what the ask wants, in the station\'s phrase, and the harness\'s own time left on it');
    A.eq(card(T0 + 61_000).asked.text, 'Wants to change launch-email.md. Denied in 0:59 if you don’t answer.', 'the time left counts down between polls');
    A.eq(card(T0 + 200_000).asked.text, 'Wants to change launch-email.md. Denied in 0:00 if you don’t answer.', 'never a negative clock while the expiry is on its way');
    // the station's clock, never the page's: a page an hour ahead still counts the station's 10 minutes
    const skew = H.createFeed();
    H.applySnapshot(skew, { ts: T0 - 3_600_000, runs: [{ runId: 'r1', agentId: 'agent', startedAt: T0 - 3_605_000 }],
      prompts: [{ runId: 'r1', agentId: 'agent', promptId: 'p1', tool: 'fs.write', deadlineAt: T0 - 3_600_000 + 600_000 }], queues: [] }, T0, words);
    A.eq(H.workItems({ feed: skew, agents: crew, now: T0 })[0].asked.text, 'Wants to change launch-email.md. Denied in 10:00 if you don’t answer.',
      'the time left is deadlineAt − the snapshot\'s ts: a page clock that disagrees with the station\'s never moves it');
    const old = H.createFeed();
    H.applySnapshot(old, { runs: [{ runId: 'r1', agentId: 'agent', startedAt: T0 - 5000 }], prompts: [{ runId: 'r1', agentId: 'agent', promptId: 'p1', tool: 'fs.write' }], queues: [] }, T0, words);
    A.eq(H.workItems({ feed: old, agents: crew, now: T0 })[0].asked.text, 'Wants to change launch-email.md.', 'an older station that lists no deadline gets no countdown (never a guessed default)');
    const blind = H.createFeed();
    H.applySnapshot(blind, { ts: T0, runs: [{ runId: 'r1', agentId: 'agent', startedAt: T0 - 5000 }], prompts: [{ runId: 'r1', agentId: 'agent', promptId: 'zz', deadlineAt: T0 + 30_000 }], queues: [] }, T0, words);
    A.eq(H.workItems({ feed: blind, agents: crew, now: T0 })[0].asked.text, 'Wants your OK. Denied in 0:30 if you don’t answer.', 'an ask this page cannot name still says it wants your OK, and when it closes');
    // a question is a question
    const q = H.createFeed();
    H.applySnapshot(q, { ts: T0, runs: [{ runId: 'r2', agentId: 'agent', startedAt: T0 - 5000 }], prompts: [{ runId: 'r2', agentId: 'agent', promptId: 'q1', tool: 'brief.ask', deadlineAt: T0 + 90_000 }], queues: [] }, T0, words);
    const qi = H.workItems({ feed: q, agents: crew, now: T0 })[0];
    A.eq([qi.status, qi.asked.text], ['Asks you a question', 'Asks you: Which tone should the email take? If you don’t answer in 1:30, it ends its turn and leaves the question in the conversation.'],
      'an in-turn question reads as one, with what the harness does if nobody answers (taskbrief-tools.js: the durable end-run question, never "it goes on")');
    A.ok(/no live answer \(walked away, disconnected, or the store refused a stale write\): fall through to\s*\/\/ the durable end-run question below/.test(read('sidecar/taskbrief-tools.js'))
      && /control: \{\s*final: true, reason: 'done', text: 'TASK_QUESTION: '/.test(read('sidecar/taskbrief-tools.js')),
      '…which is what the brief tool does with an unanswered in-turn question: the turn ends on it');
    // a foreground worker's ask is filed under its lead: the lead's card names who asks
    const fg = H.createFeed();
    H.applySnapshot(fg, { ts: T0, runs: [{ runId: 'lead1', agentId: 'agent', startedAt: T0 - 20_000 }], prompts: [{ runId: 'lead1', agentId: 'researcher', promptId: 'p1', tool: 'fs.write', deadlineAt: T0 + 60_000 }], queues: [] }, T0, words);
    A.eq(H.workItems({ feed: fg, agents: crew, now: T0 })[0].asked.text, 'ORION wants to change launch-email.md. Denied in 1:00 if you don’t answer.', 'another agent\'s ask on a card is named');
    // it runs out: the card says so at once, and keeps saying it
    // the Commander answers (here, or on the phone, Telegram, voice): the card stops asking at once and keeps no note
    const askRow = { runId: 'r1', agentId: 'agent', promptId: 'p1', tool: 'fs.write', deadlineAt: T0 + 120_000 };
    const runRow = { runId: 'r1', agentId: 'agent', startedAt: T0 - 5000, source: 'interactive' };
    const ans = H.createFeed();
    H.applySnapshot(ans, { ts: T0, runs: [runRow], prompts: [askRow], queues: [] }, T0, words, T0 - 50);
    A.ok(H.onAskSettled(ans, { promptId: 'p1', decision: 'once' }, T0 + 2000), 'an answer settles the ask');
    const answered = () => H.workItems({ feed: ans, agents: crew, now: T0 + 6000 })[0];
    A.eq([answered().state, answered().status, answered().asked], ['live', 'Working', null],
      'an answered ask stops asking at once (it read "Denied in 1:58 if you don’t answer" until the next poll) and leaves nothing behind: the Commander gave it');
    H.applySnapshot(ans, { ts: T0 + 1500, runs: [runRow], prompts: [askRow], queues: [] }, T0 + 2100, words, T0 + 1500);
    A.eq([answered().status, answered().asked], ['Working', null], 'a poll that left before the answer still lists it: it does not put the ask back');
    H.applySnapshot(ans, { ts: T0 + 5000, runs: [runRow], prompts: [askRow], queues: [] }, T0 + 5100, words, T0 + 5000);
    A.eq([answered().status, answered().asked && answered().asked.text], ['Needs your OK', 'Wants to change launch-email.md. Denied in 1:54 if you don’t answer.'],
      '…one asked for after the answer that still lists it is the harness still waiting (the answer never reached it): it shows again');
    A.ok(!H.onAskSettled(g, { promptId: 'nope', decision: 'deny', expired: true }, T0 + 2000), 'an expiry for an ask this HUD never listed is not its to word');
    A.ok(H.onAskSettled(g, { promptId: 'p1', decision: 'deny', expired: true }, T0 + 121_000), 'the harness\'s expiry is taken');
    const after = card(T0 + 121_000);
    A.eq([after.state, after.status, after.asked], ['live', 'Working', { text: 'No answer in time — denied: change launch-email.md.', tone: 'expired' }],
      'the card stops asking at once (not at the next poll) and says the ask was denied for want of an answer');
    H.applySnapshot(g, { ts: T0 + 124_000, runs: [], prompts: [], queues: [] }, T0 + 124_000, words);
    const done = H.workItems({ feed: g, agents: crew, now: T0 + 130_000, finished: [{ runId: 'r1', agentId: 'agent', reason: 'done', endedAt: T0 + 125_000, title: 'Draft the launch email' }] }).find(x => x.runId === 'r1');
    A.eq([done.state, done.status, done.asked && done.asked.text], ['done', 'Completed', 'No answer in time — denied: change launch-email.md.'],
      'a run that then completes still says what was never done: "Completed" alone hid it');
    H.onAskSettled(q, { promptId: 'q1', decision: 'deny', expired: true }, T0 + 91_000);
    A.eq(H.workItems({ feed: q, agents: crew, now: T0 + 91_000 })[0].asked.text, 'No answer in time — it ended its turn and left the question in the conversation.', 'a question nobody answered says where it went');
    // a background worker's ask: the worker's card holds it; its lead's finished card does not repeat it
    const bg = H.createFeed();
    H.applySnapshot(bg, { ts: T0, runs: [{ runId: 'wrun1', agentId: 'researcher', startedAt: T0 - 9000, source: 'subagent' }],
      prompts: [{ runId: 'lead1', workerRunId: 'wrun1', agentId: 'researcher', promptId: 'p9', tool: 'fs.write', deadlineAt: T0 + 600_000, background: true }], queues: [] }, T0, words);
    const wk = [{ id: 'w1', runId: 'wrun1', agentId: 'researcher', status: 'running', working: true, canInterrupt: true, prompt: 'Write the tagline', startedAt: T0 - 9000 }];
    const lead = [{ runId: 'lead1', agentId: 'agent', reason: 'done', endedAt: T0 - 1000, title: 'Plan the launch' }];
    let list = H.workItems({ feed: bg, workers: wk, finished: lead, agents: crew, now: T0 });
    A.eq(list.find(x => x.workerId === 'w1').asked.text, 'Wants to change tagline.md. Denied in 10:00 if you don’t answer.', 'the worker\'s own card says what it wants');
    A.eq(list.find(x => x.runId === 'lead1' && x.kind === 'done').asked, null, 'its lead\'s finished card does not repeat an ask that is its worker\'s');
    H.onAskSettled(bg, { promptId: 'p9', decision: 'deny', expired: true }, T0 + 600_000);
    list = H.workItems({ feed: bg, workers: wk, finished: lead, agents: crew, now: T0 + 600_000 });
    A.eq([list.find(x => x.workerId === 'w1').status, list.find(x => x.workerId === 'w1').asked.text], ['Working', 'No answer in time — denied: change tagline.md.'], 'the expiry is the worker\'s card\'s');
    A.eq(list.find(x => x.runId === 'lead1' && x.kind === 'done').asked, null, '…and only the worker\'s');
    // a glance: the card keys' closing aside is not what the ask is; a long phrase is cut at a word
    A.eq(H.askGlance('open a browser window so YOU can log in to linkedin.com (you type your password in that window — the agent never sees it)'),
      'open a browser window so YOU can log in to linkedin.com', 'the closing aside about the card\'s keys is cut');
    const long = H.askGlance('send a message to ' + 'everyone on the launch list '.repeat(8));
    A.ok(long.length <= 141 && /…$/.test(long) && !/ …$/.test(long), 'a long phrase is cut at a word, with an ellipsis');
    // the page side: the station's phrase from the prompt this page holds (Chat.consentPhrase), a question's own words
    global.Channels = { allPending: () => [{ wsId: 'w', p: { promptId: 'p1', tool: 'fs.write', argsSummary: '{"path":"launch-email.md"}' } },
      { wsId: 'w', p: { promptId: 'q1', tool: 'brief.ask', argsSummary: '{"question":"Which tone?"}' } }] };
    global.Chat = { consentPhrase: p => 'change ' + (p.argsSummary ? JSON.parse(p.argsSummary).path : 'a file') };
    try {
      A.eq(H.askWords({ promptId: 'p1', tool: 'fs.write' }), 'change launch-email.md', 'an ask this page holds is worded by the station\'s own phrase');
      A.eq(H.askWords({ promptId: 'q1', tool: 'brief.ask' }), 'Which tone?', 'a question is its own words');
      A.eq(H.askWords({ promptId: 'gone', tool: 'fs.write' }), 'change a file', 'an ask this page never received is named from its tool alone');
    } finally { delete global.Channels; delete global.Chat; }
    const js = read('frontend/app/hudmode.js'), css = read('frontend/css/hudmode.css');
    A.ok(js.includes('const sent = now();') && js.includes("if (!applySnapshot(S.feed, snap, now(), askWords, sent)) snapshotFailed(S.feed);")
      && js.includes("U.bus.on('permission.response', p => { if (onAskSettled(S.feed, p, now()) && S.active) render(); });"),
      'the poll names each ask (and says when it was asked for), and the bus brings each answer and expiry');
    A.ok(js.includes('summary.append(agent, status, task, asked);') && js.includes("setText(card.asked, it.asked ? it.asked.text : '');") && js.includes("if (it.state === 'ask') return 'It is waiting on your answer in the conversation.';"),
      'the ask line sits on the card\'s face (seen without opening it), and an asking card never reads "waiting for the agent"');
    A.ok(/html\.hud-mode body #hud-activity \.hud-asked:empty \{ display: none; \}/.test(css)
      && /#hud-activity \.hud-asked \{\s*grid-column: 1 \/ -1; font-size: 15px;[^}]*color: var\(--gold, #e9c46a\);/.test(css)
      && /#hud-activity \.hud-asked\[data-tone="expired"\] \{ color: color-mix\(in srgb, var\(--bad, #ff4a3d\) 75%, var\(--text\)\); \}/.test(css),
      'the ask line wears the card\'s gold; one that ran out, the fault words');
    A.ok(/html\.hud-mode body #hud-activity \.ph-controls\[hidden\],\s*html\.hud-mode body #hud-activity \.ph-controls > \[hidden\] \{ display: none !important; \}/.test(css),
      'a key the card holds back is gone whatever the look\'s display (seen 11-28: a finished card offered STOP WORK under the silver device\'s .ph-controls { display: flex })');
    A.ok(/#hud-activity \.ph-card > summary \{\s*display: grid; grid-template-columns: auto minmax\(0, 1fr\);/.test(css)
      && /#hud-activity \.ph-status \{\s*justify-self: end; min-width: 0; text-align: right;\s*font-size: 15px;[^}]*white-space: normal;/.test(css)
      && js.includes("setText(card.status, it.status + (it.time ? '\\u00a0·\\u00a0' + String(it.time).replace(/ /g, '\\u00a0') : ''));"),
      'a long status wraps beside the name, never over it, and keeps its time whole (seen 11-28: "NOVA" ran into "Interrupted when the station stopped · 14m ago")');
    // ACTIVITY: an ask whose timer is running comes before questions whose turns already ended (seen 11-28: two questions from
    // 20m ago sat above "Denied in 0:34 if you don't answer"); then live work, then the rest
    const mix = H.createFeed();
    H.applySnapshot(mix, { ts: T0, runs: [{ runId: 'r5', agentId: 'agent', startedAt: T0 - 10_000 }, { runId: 'r6', agentId: 'researcher', startedAt: T0 - 30_000 }],
      prompts: [{ runId: 'r5', agentId: 'agent', promptId: 'p5', tool: 'fs.write', deadlineAt: T0 + 50_000 }], queues: [] }, T0, () => 'change brief.md');
    const order = H.workItems({ feed: mix, agents: crew, now: T0, finished: [
      { runId: 'old1', agentId: 'agent', reason: 'clarifying', streamId: 'wsQ', startedAt: T0 - 1_210_000, endedAt: T0 - 1_200_000, title: 'ask me a choice question' },
      { runId: 'old2', agentId: 'agent', reason: 'done', endedAt: T0 - 60_000, title: 'Draft the brief' }],
      briefs: [{ status: 'clarifying', streamId: 'wsQ', questions: [{ askedAt: T0 - 1_205_000 }] }] });
    A.eq(order.map(x => [x.runId, x.state, x.running]), [['r5', 'ask', true], ['old1', 'ask', false], ['r6', 'live', true], ['old2', 'done', false]],
      'the live ask first, then the question whose turn ended, then live work, then finished work');
  }
  // an event-only run survives a short grace (snapshot older than its run.start), then must be confirmed
  H.onRunStart(f, { agentId: 'agent', runId: 'fresh', trigger: 'directive', model: 'm' }, T0 + 9000);
  H.applySnapshot(f, { runs: [], prompts: [], queues: [] }, T0 + 10_000);
  A.eq(H.view(f, who, T0 + 10_000).live.length, 1, 'a just-started run is not dropped by a snapshot that predates it');
  H.applySnapshot(f, { runs: [], prompts: [], queues: [] }, T0 + 20_000);
  A.eq(H.view(f, who, T0 + 20_000).live.length, 0, 'an event-only run the snapshot never confirms expires');
  // failures are shown as what they are
  A.eq(H.applySnapshot(f, null, T0), false, 'a non-snapshot is refused');
  H.snapshotFailed(f);
  A.eq(H.view(f, who, T0 + 21_000).summary, { text: 'NO LINK', tone: 'bad' }, 'a failing snapshot poll reads NO LINK, never IDLE');
}

// ---- recent rows: one per run, the asks stand out, unknown agents degrade honestly ----
{
  const f = H.createFeed();
  H.onRunStart(f, { agentId: 'agent', runId: 'e1', trigger: 'schedule', model: 'm' }, T0);
  A.eq(H.view(f, who, T0).live[0].trigger, 'SCHEDULE', 'a scheduled run is labelled a schedule');
  H.onRunError(f, { agentId: 'agent', runId: 'e1', message: 'boom', transient: false }, T0 + 10);
  H.onRunEnd(f, { agentId: 'agent', runId: 'e1', reason: 'error', turns: 1, usd: 0 }, T0 + 20);
  let v = H.view(f, who, T0 + 30);
  A.eq(v.recent.length, 1, 'run.error then run.end{error} for one run is ONE recent row');
  A.eq([v.recent[0].text, v.recent[0].tone], ['FAULT', 'bad'], 'a fault reads as one');
  H.onRunEnd(f, { agentId: 'researcher', runId: 'q1', reason: 'clarifying', turns: 1, usd: 0 }, T0 + 40);
  v = H.view(f, who, T0 + 50);
  A.eq([v.recent[0].name, v.recent[0].text, v.recent[0].tone], ['ORION', 'ASKED YOU', 'ask'], 'an agent that ended by asking a question is flagged for the Commander');
  H.onRunStart(f, { agentId: 'ghost-agent-9', runId: 'g1', trigger: 'directive', model: 'm' }, T0);
  A.eq(H.view(f, who, T0).live[0].name, 'GHOST-AGEN', 'an agent missing from the roster shows its id, not a made-up name');
  for (let i = 0; i < 9; i++) H.onRunStart(f, { agentId: 'agent', runId: 'm' + i, trigger: 'directive', model: 'm' }, T0 + i);
  v = H.view(f, who, T0 + 100);
  A.eq([v.live.length, v.more], [5, 5], 'live rows cap at five and fold the rest into +N MORE');
  A.ok(f.recent.length <= 12, 'recent list is bounded');
}

// ---- ACTIVITY: every piece of work on the station, each once, in the order a glance needs ----
{
  const agents = [{ id: 'agent', name: 'Nova', color: '#4af' }, { id: 'researcher', name: 'Orion' }, { id: 'coder', name: 'Vex' }];
  const streams = [
    { id: 'ws1', agentId: 'agent', title: 'General', runIds: ['live1'], history: [{ role: 'user', content: 'Summarise   today\'s   inbox' }] },
    { id: 'ws2', agentId: 'researcher', title: 'ORION', runIds: ['old1'], history: [
      { role: 'user', content: 'Find three papers' },
      { role: 'assistant', content: 'Found them.', sourceRunId: 'old1' },
      { role: 'assistant', content: 'Links below.', sourceRunId: 'old1' },
      { role: 'assistant', content: 'boom', sourceRunId: 'old1', error: true }
    ] }
  ];
  const f = H.createFeed();
  H.applySnapshot(f, { runs: [
    { runId: 'live1', agentId: 'agent', startedAt: T0 - 30_000, source: 'interactive', streamId: 'ws1' },
    { runId: 'cron1', agentId: 'researcher', startedAt: T0 - 90_000, source: 'cron' },
    { runId: 'self1', agentId: 'agent', startedAt: T0 - 1000, source: 'interactive', internal: true },
    { runId: 'wrun1', agentId: 'coder', startedAt: T0 - 5000, source: 'subagent' }
  ], prompts: [{ runId: 'cron1', agentId: 'researcher', promptId: 'p1' }], queues: [] }, T0);
  H.onToolCall(f, { agentId: 'agent', runId: 'live1', callId: 'c1', name: 'web_search' }, T0);
  const workers = [
    { id: 'w1', runId: 'wrun1', agentId: 'coder', status: 'running', working: true, canInterrupt: true, generation: 2, prompt: 'Fix the flaky test', startedAt: T0 - 5000, steerHistory: [{ status: 'applied', text: 'use the fixture' }] },
    { id: 'w0', runId: 'wrun0', agentId: 'coder', status: 'interrupted', prompt: 'Old job', completedAt: T0 - 60_000, artifacts: [{ path: 'C:/x/notes.md' }] },
    { id: 'wOld', runId: 'wrunOld', agentId: 'coder', status: 'done', prompt: 'Ancient', completedAt: T0 - 13 * 3_600_000 }
  ];
  const finished = [
    { runId: 'old1', agentId: 'researcher', reason: 'done', title: 'Find three papers', streamId: 'ws2', endedAt: T0 - 120_000, toolTrace: [{ callId: 'a', name: 'web_search' }, { callId: 'b', name: 'web_search' }, { callId: 'c', name: 'mcp__github__get_issue' }] },
    { runId: 'self0', agentId: 'agent', reason: 'done', title: 'Assistant reply (context only)', internal: true, housekeeping: true, endedAt: T0 - 10_000 },   // the two flags as GET /api/runs sends them
    { runId: 'sched1', agentId: 'researcher', reason: 'done', title: 'Price watch', streamId: 'cron-pw', surface: 'autonomous', trigger: 'schedule', internal: true, housekeeping: false, endedAt: T0 - 180_000 },
    { runId: 'wrun0', agentId: 'coder', reason: 'cancelled', title: 'dup of the worker', endedAt: T0 - 60_000 },
    { runId: 'live1', agentId: 'agent', reason: 'done', title: 'stale row of a live run', endedAt: T0 - 1 },
    { runId: 'ask1', agentId: 'agent', reason: 'done', clarifying: true, deliveryText: 'Which account?', title: 'Pay the bill', streamId: 'ws3', startedAt: T0 - 40_000, endedAt: T0 - 30_000 },
    { runId: 'test1', agentId: 'agent', reason: 'done', stepTest: true, endedAt: T0 - 5 }
  ];
  const items = H.workItems({ feed: f, workers, finished, agents, streams, now: T0, briefs: [{ status: 'clarifying', streamId: 'ws3', questions: [{ askedAt: T0 - 35_000 }] }] });
  A.eq(items.map(x => x.key), ['run:cron1', 'done:ask1', 'run:live1', 'worker:w1', 'worker:w0', 'done:old1', 'done:sched1'],
    'needs-you first (a prompt, a question left for you), then working oldest-first, then finished newest-first; self-talk, step tests, stale and old work left out, a finished schedule kept; every run once');
  const [cron, ask, live, worker, stopped, old] = items;
  A.eq([cron.state, cron.status, cron.task, cron.name, cron.time], ['ask', 'Needs your OK', 'Schedule', 'ORION', '1m 30s'], 'a routine waiting on a permission prompt');
  A.eq([live.state, live.status, live.task, live.streamId, live.canSteer, live.canStop], ['live', 'Using WEB.SEARCH', 'Summarise today\'s inbox', 'ws1', true, true],
    'a live run names its tool and the Commander\'s own words from the conversation that owns it; it can be steered and stopped');
  A.eq([worker.kind, worker.status, worker.task, worker.canSteer, worker.generation, worker.directions], ['worker', 'Working', 'Fix the flaky test', true, 2, ['Direction applied: use the fixture']],
    'a delegated worker is its ledger record, with its steer history');
  A.eq([old.state, old.status, old.time, old.result, old.tools], ['done', 'Completed', '2m ago', 'Found them.\n\nLinks below.', ['WEB.SEARCH', 'GITHUB::GET.ISSUE']],
    'a finished run shows what it said (its own transcript rows, error markers left out) and each tool once');
  A.eq([ask.state, ask.status, ask.result], ['ask', 'Asked you a question', 'Which account?'], 'a run that ended on a question reads as one');
  A.eq([stopped.state, stopped.status, stopped.outputs, stopped.canStop], ['stopped', 'Stopped', ['notes.md'], false], 'a stopped worker keeps its outputs and loses its hands');
  A.eq(H.workItems({ feed: H.createFeed(), now: T0 }), [], 'nothing on the station: no cards');
  const lone = H.createFeed();
  H.applySnapshot(lone, { runs: [{ runId: 'tg', agentId: 'ghost', startedAt: T0, source: 'telegram' }], prompts: [], queues: [] }, T0);
  A.eq(H.workItems({ feed: lone, now: T0 }).map(x => [x.name, x.task]), [['GHOST', 'Message from Telegram']], 'no conversation on this page: the run says where it came from, under the agent\'s id');
  // the summary line
  A.eq(H.feedSummary(items, f, true), { text: '2 NEED YOU · 2 WORKING', tone: 'ask' }, 'summary counts what needs you and what is working');
  // A GROUP CHAT'S APPROVAL OR QUESTION (12-22): the station's snapshot lists only COMMS prompts, so an agent waiting for a yes in a group read
  // "Working". The page's own group list (GroupChat) names those chats; the snapshot is untouched
  {
    const g = H.createFeed();
    H.applySnapshot(g, { runs: [{ runId: 'gr1', agentId: 'agent', startedAt: T0 - 9000, streamId: 'grp1', source: 'group' }, { runId: 'other', agentId: 'coder', startedAt: T0 - 5000, streamId: 'ws1' }], prompts: [], queues: [] }, T0);
    const grps = streams.concat([{ id: 'grp1', title: 'Launch plan', agentId: 'agent', conversationMode: 'group', history: [] }, { id: 'grp2', title: 'Night plan', agentId: 'coder', conversationMode: 'group', history: [] }]);
    const see = groups => H.workItems({ feed: g, agents, streams: grps, now: T0, groups });
    const waits = see([{ id: 'grp1', approvals: 1, questions: 0 }]);
    A.eq(waits.map(x => [x.key, x.state, x.status]), [['run:gr1', 'ask', 'Needs your OK'], ['run:other', 'live', 'Working']], 'the group run that waits for a yes says so, first; the other keeps working');
    A.eq([waits[0].canSteer, waits[0].streamId], [false, 'grp1'], 'it is answered in its chat, not steered');
    A.eq(H.feedSummary(waits, g, true), { text: '1 NEEDS YOU · 1 WORKING', tone: 'ask' }, 'and the state word and its count follow');
    A.eq(see([{ id: 'grp1', approvals: 0, questions: 1 }])[0].status, 'Asks you a question', 'a question is a question, not an OK');
    const ended = see([{ id: 'grp2', approvals: 0, questions: 1 }]);
    A.eq(ended.map(x => [x.key, x.state, x.status, x.task, x.streamId]).filter(x => /^group/.test(x[0])), [['group:grp2', 'ask', 'Asked you a question', 'Night plan', 'grp2']], 'a question whose run is over still waits: its chat has a card');
    A.eq(H.feedSummary(ended, g, true).text, '1 NEEDS YOU · 2 WORKING', 'counted once');
    A.eq(see([{ id: 'nowhere', approvals: 1, questions: 0 }]).map(x => x.key), see([]).map(x => x.key), 'a chat this page does not hold draws nothing');
    A.ok([/groups: groupAsks\(\)/, /GroupChat\.attentionIds\(\)/, /GroupChat\.stateOf\(/].every(r => r.test(read('frontend/app/hudmode.js'))), 'the HUD reads the page\'s group list on every draw');
  }
  // the same station with no record holding that question open (answered since, or a read that failed): it is history
  const unread = H.workItems({ feed: f, workers, finished, agents, streams, now: T0 });
  A.eq(unread.map(x => [x.key, x.state]), [['run:cron1', 'ask'], ['run:live1', 'live'], ['worker:w1', 'live'], ['done:ask1', 'asked'], ['worker:w0', 'stopped'], ['done:old1', 'done'], ['done:sched1', 'done']],
    'with no record holding its question open, a run that ended asking sorts with finished work under its plain lamp');
  A.eq(H.feedSummary(unread, f, true), { text: '1 NEEDS YOU · 2 WORKING', tone: 'ask' }, '…and is never counted as needing you');
  A.eq(H.feedSummary([], H.createFeed(), null), { text: '…', tone: 'dim' }, 'before the first answer: nothing claimed');
  A.eq(H.feedSummary([], f, false), { text: 'NO LINK', tone: 'bad' }, 'a failing history poll is said');
  const quiet = H.createFeed(); H.applySnapshot(quiet, { runs: [], prompts: [], queues: [] }, T0);
  A.eq(H.feedSummary([old], quiet, true), { text: 'ALL QUIET', tone: 'dim' }, 'finished work only: all quiet');
  A.eq(H.oneLine('a  b\n c', 40), 'a b c', 'one line');
}

// ---- an ended question needs you only while the station's record holds it open (seen 11-29: "5 NEED YOU" over two
// questions their conversations had already answered) ----
{
  const agents = [{ id: 'agent', name: 'Nova' }, { id: 'researcher', name: 'Orion' }];
  const HR = 3_600_000;
  const q = (runId, streamId, endAt) => ({ runId, agentId: 'agent', reason: 'clarifying', clarifying: true, streamId, startedAt: endAt - 10_000, endedAt: endAt, title: 'ask me a choice question' });
  const finished = [
    q('q1', 'ws1', T0 - 3 * HR),   // asked, and answered in its conversation since
    q('q2', 'ws1', T0 - HR),       // the question that conversation holds open now: asked while q2 ran
    q('q3', 'ws2', T0 - 2 * HR),   // its conversation's record holds no question open
    q('q4', '', T0 - 1_800_000)    // no conversation to hold one
  ];
  const workers = [{ id: 'w9', runId: 'wq', agentId: 'researcher', status: 'error', reason: 'clarifying', prompt: 'Find the venue', streamId: 'wsW', startedAt: T0 - 3_000_000, completedAt: T0 - 2_400_000 }];
  const open = [{ status: 'clarifying', streamId: 'ws1', questions: [{ askedAt: T0 - 3 * HR - 5000, answer: 'the blue one' }, { askedAt: T0 - HR - 5000 }] }];
  const seen = list => list.map(x => [x.key, x.state, x.status]);
  global.RunOutcome = require('../frontend/app/runoutcome.js');
  try {
    const items = H.workItems({ feed: H.createFeed(), workers, finished, briefs: open, agents, now: T0 });
    A.eq(seen(items), [['done:q2', 'ask', 'Asked you a question'], ['worker:w9', 'ask', 'Asked you a question'], ['done:q4', 'asked', 'Asked you a question'],
      ['done:q3', 'asked', 'Asked you a question'], ['done:q1', 'asked', 'Asked you a question']],
      'only the question the record holds open waits on you, beside a worker that asked (NEEDS YOU keeps that one until dismissed); the rest asked you and are history, newest first among finished work');
    A.eq(H.feedSummary(items, H.createFeed(), true), { text: '2 NEED YOU', tone: 'ask' }, 'the headline counts the open question and the worker, not five');
    const unread = H.workItems({ feed: H.createFeed(), workers, finished, agents, now: T0 });
    A.eq(seen(unread).map(x => x.slice(0, 2)), [['worker:w9', 'ask'], ['done:q4', 'asked'], ['done:q2', 'asked'], ['done:q3', 'asked'], ['done:q1', 'asked']],
      'a record this page could not read claims no run\'s question open');
    A.eq(H.feedSummary(unread, H.createFeed(), true), { text: '1 NEEDS YOU', tone: 'ask' }, '…and only the worker is said to need you');
    const answered = [{ status: 'ready', streamId: 'ws1', questions: [{ askedAt: T0 - 3 * HR - 5000, answer: 'the blue one' }, { askedAt: T0 - HR - 5000, answer: 'Friday' }] }];
    A.eq(H.workItems({ feed: H.createFeed(), finished, briefs: answered, agents, now: T0 }).find(x => x.key === 'done:q2').state, 'asked', 'answered: history');
    const later = [{ status: 'clarifying', streamId: 'ws1', questions: [{ askedAt: T0 - 60_000 }] }];
    A.eq(H.workItems({ feed: H.createFeed(), finished, briefs: later, agents, now: T0 }).filter(x => x.state === 'ask').length, 0,
      'a question a later turn asked is that turn\'s, never an older card\'s');
  } finally { delete global.RunOutcome; }
  const js = read('frontend/app/hudmode.js'), css = read('frontend/css/hudmode.css');
  A.ok(/#hud-activity \.ph-card:is\(\[data-state="ask"\], \[data-state="asked"\]\) \.ph-status \{ color: var\(--gold, #e9c46a\); \}/.test(css)
    && /#hud-activity \.ph-card\[data-state="asked"\] \.ph-agent::before \{\s*background: radial-gradient\([^;]*var\(--gold, #e9c46a\) 48%[^;]*;\s*\}/.test(css)
    && !/\[data-state="asked"\] \{/.test(css),
    'an answered question keeps the question\'s gold word and lamp (a question never wears a stop\'s look), unlit, without the gold edge of work that waits on you');
  A.ok(js.includes("const open = get('/api/task-briefs?status=clarifying&limit=100')")
    && js.includes('S.briefs = b; S.histOk = true;') && js.includes('briefs: S.briefs, agents: roster()')
    && js.includes("U.bus.on('agent.run.start', p => { onRunStart(S.feed, p, now()); if (S.active) { render(); historySoon(); } });"),
    'the history poll reads the record beside it (a failed read claims none and fails nothing), and a new turn reads it again soon');
}

// ---- 11-29: an open question stays on the HUD until it is answered ----
/* The deck showed at most ten finished cards from the last 12 hours, capped BEFORE ranking, out of the 40 newest runs it reads:
   an open question older than the ten newest finishes fell off and the header read ALL QUIET while the station's record held
   it open (seen 11-29: the 11th-newest finish asked). The record decides: an open question is never aged out or capped away
   with finished work, and one whose run this page did not read is drawn from the record itself. */
{
  const HR = 3_600_000;
  const agents = [{ id: 'agent', name: 'Nova' }, { id: 'researcher', name: 'Orion' }];
  const streams = ['wsQ', 'wsB', 'wsFree', 'wsBusy'].map(id => ({ id, history: [] }));
  const done = (runId, endAt) => ({ runId, agentId: 'agent', reason: 'done', streamId: 'wsBusy', startedAt: endAt - 5000, endedAt: endAt, title: 'routine work ' + runId });
  const busy = Array.from({ length: 11 }, (_, k) => done('d' + k, T0 - (k + 1) * 60_000));   // eleven newer finishes
  const asked = { runId: 'qOld', agentId: 'agent', reason: 'clarifying', clarifying: true, streamId: 'wsQ', startedAt: T0 - 2 * HR - 10_000, endedAt: T0 - 2 * HR, title: 'pick the launch venue' };
  const briefQ = { id: 'tb_q', status: 'clarifying', streamId: 'wsQ', agentId: 'agent', originalDirective: 'pick the launch venue',
    questions: [{ text: 'Which venue?', options: ['Hall', 'Roof'], askedAt: T0 - 2 * HR - 5000 }] };
  const keys = list => list.map(x => [x.key, x.state]);
  global.RunOutcome = require('../frontend/app/runoutcome.js');
  try {
    const items = H.workItems({ feed: H.createFeed(), finished: busy.concat(asked), briefs: [briefQ], agents, streams, now: T0 });
    A.eq(keys(items)[0], ['done:qOld', 'ask'], 'a question the record holds open stays, first, past the ten newest finishes');
    A.eq(items.filter(x => x.state === 'done').length, 10, 'and the ten newest finishes keep their ten places');
    A.eq(H.feedSummary(items, H.createFeed(), true), { text: '1 NEEDS YOU', tone: 'ask' }, 'the header counts it: never ALL QUIET over an open question');
    A.ok(!H.workItems({ feed: H.createFeed(), finished: busy.concat(asked), agents, streams, now: T0 }).some(x => x.key === 'done:qOld'),
      'with no record read, the cap stands as before: nothing claims the old question open');

    const days = Object.assign({}, asked, { startedAt: T0 - 72 * HR - 10_000, endedAt: T0 - 72 * HR });
    const daysBrief = Object.assign({}, briefQ, { questions: [{ text: 'Which venue?', options: ['Hall', 'Roof'], askedAt: T0 - 72 * HR - 5000 }] });
    A.eq(H.workItems({ feed: H.createFeed(), finished: [days], briefs: [daysBrief], agents, streams, now: T0 }).map(x => [x.key, x.state, x.time]),
      [['done:qOld', 'ask', '3d ago']], 'an open question older than the 12-hour window stays too, its age in days');

    // its run is not among the runs the page read: the record itself is the card
    const fromRecord = H.workItems({ feed: H.createFeed(), finished: busy, briefs: [briefQ], agents, streams, now: T0 });
    const card = fromRecord.find(x => x.key === 'brief:tb_q');
    A.eq(card && [card.state, card.status, card.name, card.task, card.result, card.time, card.streamId, card.running, card.canSteer, card.canStop],
      ['ask', 'Asked you a question', 'NOVA', 'pick the launch venue', 'Which venue?\n- Hall\n- Roof', '2h ago', 'wsQ', false, false, false],
      'a question whose run the page did not read is drawn from the record: who asked, about what, the question and its options, since when, and its conversation');
    A.eq(fromRecord[0].key, 'brief:tb_q', 'it leads the deck like any open question');
    A.eq(H.feedSummary(fromRecord, H.createFeed(), true).text, '1 NEEDS YOU', 'and the header counts it');
    const free = { id: 'tb_f', status: 'clarifying', streamId: 'wsFree', agentId: 'researcher', originalDirective: 'plan the offsite',
      questions: [{ text: 'What dates work?', options: [], mode: 'conversation', askedAt: T0 - 3 * HR }] };
    const fc = H.workItems({ feed: H.createFeed(), briefs: [free], agents, streams, now: T0 }).find(x => x.key === 'brief:tb_f');
    A.eq(fc && [fc.name, fc.result, fc.time], ['ORION', 'What dates work?', '3h ago'], 'an open-ended question reads as the question alone');
    const batch = { id: 'tb_b', status: 'clarifying', streamId: 'wsB', agentId: 'agent', originalDirective: 'ship it', questions: [
      { text: 'First?', options: ['a', 'b'], askedAt: T0 - HR, answer: 'a' }, { text: 'Second?', options: ['c', 'd'], askedAt: T0 - HR }, { text: 'Third?', options: ['e', 'f'], askedAt: T0 - HR }] };
    const bc = H.workItems({ feed: H.createFeed(), briefs: [batch], agents, streams, now: T0 }).find(x => x.key === 'brief:tb_b');
    A.eq(bc && bc.result, 'Second?\n- c\n- d', 'a batch shows the first question still open: the one the conversation asks next');

    // never a second card, never a claim the record does not make
    A.eq(keys(H.workItems({ feed: H.createFeed(), finished: [asked], briefs: [briefQ], agents, streams, now: T0 })), [['done:qOld', 'ask']],
      'a run card that already holds the question open is the only card for it');
    const resumed = { runId: 'qNew', agentId: 'agent', reason: 'clarifying', clarifying: true, streamId: 'wsQ', startedAt: T0 - 600_000, endedAt: T0 - 590_000, title: 'pick the launch venue' };
    A.eq(keys(H.workItems({ feed: H.createFeed(), finished: [resumed], briefs: [briefQ], agents, streams, now: T0 })), [['brief:tb_q', 'ask'], ['done:qNew', 'asked']],
      'a later turn that only posed the old question again is history; the question itself stays open from the record');
    const f = H.createFeed();
    H.applySnapshot(f, { ts: T0, runs: [{ runId: 'rLive', agentId: 'agent', startedAt: T0 - 30_000, streamId: 'wsQ' }],
      prompts: [{ promptId: 'p1', runId: 'rLive', agentId: 'agent', tool: 'brief.ask', streamId: 'wsQ', deadlineAt: T0 + 60_000 }], queues: [] }, T0);
    const nowAsking = Object.assign({}, briefQ, { questions: [{ text: 'Which venue?', options: ['Hall', 'Roof'], askedAt: T0 - 20_000 }] });
    A.eq(keys(H.workItems({ feed: f, briefs: [nowAsking], agents, streams, now: T0 })), [['run:rLive', 'ask']],
      'a question its run is asking right now is that run\'s card, never a second one from the record');
    const worker = { id: 'w1', runId: 'wr1', agentId: 'researcher', status: 'running', working: true, prompt: 'scout venues', parentStreamId: 'wsQ', startedAt: T0 - 60_000 };
    A.ok(H.workItems({ feed: H.createFeed(), workers: [worker], briefs: [briefQ], agents, streams, now: T0 }).some(x => x.key === 'brief:tb_q' && x.state === 'ask'),
      'a delegated worker still working in that conversation does not hide its open question');
    const cards = briefs => H.workItems({ feed: H.createFeed(), briefs, agents, streams, now: T0 }).filter(x => x.key.startsWith('brief:')).length;
    A.eq(cards([Object.assign({}, briefQ, { status: 'ready' })]), 0, 'an answered brief is no card');
    A.eq(cards([Object.assign({}, briefQ, { status: 'cancelled' })]), 0, 'nor a cancelled one');
    A.eq(cards([Object.assign({}, briefQ, { questions: [{ text: 'Which venue?', options: ['Hall', 'Roof'], askedAt: T0 - HR, answer: 'Hall' }] })]), 0, 'nor one whose questions are all answered');
    A.eq(cards([Object.assign({}, briefQ, { streamId: 'ws-deleted' })]), 0, 'nor one in a conversation this page does not hold: OPEN CONVERSATION could not land on it');
    A.eq(cards([Object.assign({}, briefQ, { streamId: '' })]), 0, 'nor one with no conversation');
    A.eq(cards(null), 0, 'a record this page could not read draws nothing');
  } finally { delete global.RunOutcome; }
}

// ---- WIDGET: one tile per agent at work, the clock ----
{
  const it = (agentId, state, sortAt, status) => ({ agentId, name: agentId.toUpperCase(), color: '', state, sortAt, status, running: state === 'live' || state === 'ask' });
  const agents = [{ id: 'agent', name: 'Nova', color: '#4af' }, { id: 'researcher', name: 'Orion' }];
  let p = H.widgetTiles([it('agent', 'live', T0 - 5000, 'Working'), it('agent', 'live', T0 - 9000, 'Using WEB.SEARCH'), it('researcher', 'ask', T0 - 1000, 'Needs your OK'), it('coder', 'done', T0, 'Completed')], 'agent', agents);
  A.eq(p.tiles.map(x => [x.agentId, x.state, x.startedAt, x.step, x.working]), [['researcher', 'ask', T0 - 1000, 'Needs your OK', true], ['agent', 'live', T0 - 9000, 'Using WEB.SEARCH', true]],
    'one tile per agent with work under way: needs-you first, each agent\'s longest-running work, finished work never a tile');
  p = H.widgetTiles(['a', 'b', 'c', 'd', 'e'].map((a, i) => it(a, 'live', T0 - i * 1000, 'Working')), 'a', agents);
  A.eq([p.tiles.length, p.more], [3, 2], 'at most three tiles, the rest counted');
  p = H.widgetTiles([it('agent', 'done', T0 - 60_000, 'Completed')].map(x => Object.assign(x, { time: '1m ago' })), 'agent', agents);
  A.eq(p.tiles.map(x => [x.name, x.working, x.state, x.step]), [['NOVA', false, 'idle', 'Completed · 1m ago']], 'nothing under way: the agent on the line, idle, with its last finish');
  // a question whose turn already ended is not work under way (seen 11-28: NOVA's question from 20m ago held the agent cam as a
  // running tile, its clock counting since it ended, over NOVA's live approval with its timer running)
  const ended = Object.assign(it('agent', 'ask', T0 - 1_200_000, 'Asked you a question'), { running: false, time: '20m ago' });
  p = H.widgetTiles([ended, it('agent', 'ask', T0 - 10_000, 'Needs your OK')], 'agent', agents);
  A.eq(p.tiles.map(x => [x.agentId, x.state, x.startedAt, x.step, x.working]), [['agent', 'ask', T0 - 10_000, 'Needs your OK', true]],
    'the live ask holds the agent cam, never a question whose turn already ended');
  p = H.widgetTiles([ended], 'agent', agents);
  A.eq(p.tiles.map(x => [x.working, x.state, x.step]), [[false, 'idle', 'Asked you a question · 20m ago']], 'a question that ended is the idle agent\'s last word, never a running clock');
  const older = Object.assign(it('agent', 'ask', T0 - 8 * 3_600_000, 'Asked you a question'), { running: false, time: '8h ago' });
  const lately = Object.assign(it('agent', 'done', T0 - 3_600_000, 'Completed'), { time: '1h ago' });
  A.eq(H.widgetTiles([older, ended, lately], 'agent', agents).tiles[0].step, 'Asked you a question · 20m ago', 'the idle agent\'s LAST finish is its newest end…');
  A.eq(H.widgetTiles([older, lately], 'agent', agents).tiles[0].step, 'Completed · 1h ago', '…never the oldest question the deck puts first');
  A.eq(H.widgetTiles([], 'nobody', []).tiles, [], 'no roster, no tile');
  A.eq([H.widgetTiles([older, lately], 'agent', agents).tiles[0].asks, H.widgetTiles([], 'agent', agents).tiles[0].asks], [older.state === 'ask', false], 'an idle agent\'s strip knows whether a question is still open');
  A.ok(/tile\.asks \? 'NEEDS YOU' : 'ALL QUIET'/.test(require('fs').readFileSync(require('path').join(__dirname, '../frontend/app/hudmode.js'), 'utf8')), 'and never says ALL QUIET over one');
  A.eq([H.fmtClock(42_000), H.fmtClock(725_000), H.fmtClock(3_723_000), H.fmtClock(-1)], ['0:42', '12:05', '1:02:03', ''], 'run clock');
}

// ---- small formatters + prefs ----
A.eq(H.toolLabel('web_search'), 'WEB.SEARCH', 'tool label');
A.eq(H.toolLabel(''), '', 'no tool, no label');
A.eq([H.fmtElapsed(59_000), H.fmtElapsed(61_000), H.fmtElapsed(3_723_000)], ['59s', '1m 01s', '1h 02m'], 'elapsed clock');
A.eq([H.fmtAgo(10_000), H.fmtAgo(5 * 60_000), H.fmtAgo(2 * 3_600_000)], ['just now', '5m ago', '2h ago'], 'ago words');
// an open question stays until it is answered, so an age can run to days: "3d ago", never "504h ago" (11-29)
A.eq([H.fmtAgo(47 * 3_600_000), H.fmtAgo(50 * 3_600_000), H.fmtAgo(21 * 86_400_000)], ['47h ago', '2d ago', '21d ago'], 'two days and more read in days');
{
  const mem = new Map();
  const store = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) };
  A.eq(H.readPrefs(store), { pinned: true, rect: null, widget: null }, 'defaults: pinned, no remembered rect or widget size');
  H.writePrefs(store, { pinned: false, rect: { x: 10, y: 20, w: 400, h: 640 }, widget: { w: 520, h: 410 } });
  A.eq(H.readPrefs(store), { pinned: false, rect: { x: 10, y: 20, w: 400, h: 640 }, widget: { w: 520, h: 410 } }, 'prefs round-trip, the widget size the Commander chose included');
  mem.set('starnet.hud', '{not json');
  A.eq(H.readPrefs(store), { pinned: true, rect: null, widget: null }, 'corrupt prefs read as defaults');
  A.eq(H.readPrefs({ getItem() { throw new Error('blocked'); } }), { pinned: true, rect: null, widget: null }, 'blocked storage reads as defaults');
}

// ---- page wiring ----
{
  const html = read('frontend/index.html');
  A.ok(/<button id="comms-hud" type="button" hidden[^>]*>HUD<\/button><\/span><\/h3>/.test(html), 'COMMS header carries the HUD button (hidden until hudmode.js wires it)');
  A.ok(/btn\.hidden = !tauriCore\(root\);/.test(read('frontend/app/hudmode.js')), 'the header button is offered only where a window can stay on top (the desktop shell)');
  A.ok(html.indexOf('<link rel="stylesheet" href="css/hudmode.css">') > html.indexOf('css/comms-layout.css'), 'hudmode.css loads after comms-layout.css');
  A.ok(html.indexOf('<script src="app/hudmode.js"></script>') > html.indexOf('<script src="app/chatresize.js"></script>'), 'hudmode.js loads after chatresize.js');
  const css = read('frontend/css/hudmode.css');
  const hide = /html\.hud-mode body #screen-game\.active > :is\(([^)]*)\) \{ display: none !important; \}/.exec(css);
  A.ok(!!hide, 'HUD hides an explicit list of station regions');
  const hidden = hide ? hide[1].split(',').map(s => s.trim()) : [];
  for (const id of ['#topbar', '#left', '#stage-wrap', '#bottombar']) A.ok(hidden.includes(id), 'HUD hides ' + id);
  A.ok(!hidden.includes('#terms') && !hidden.includes('#chat-panel'), 'station windows (#terms) and COMMS stay reachable in the HUD');
  A.ok(/html\.hud-mode body\.sn-chrome #sn-titlebar \{ display: none !important; \}/.test(css), 'the MAXIMIZE titlebar is not offered on a corner panel');
  const glass = read('frontend/app/glass-demo.js');
  A.ok(/const shown = r => \(r && r\.width > 0 && r\.height > 0 \? r : null\);/.test(glass) && /shown\(rect\(document\.querySelector\('#bottombar'\)\)\)/.test(glass),
    'docked sheets ignore a hidden bar instead of seating at a negative top');
  const js = read('frontend/app/hudmode.js');
  A.ok(/World\.stop\(\)/.test(js) && /World\.start\(\)/.test(js), 'the world renderer stops in the HUD and resumes on exit');
  const has = (src, ...parts) => parts.every(p => src.includes(p));
  A.ok(has(js, "hudRead('/api/state/snapshot'"), 'live work is the authoritative run snapshot');
  A.ok(has(js, "get('/api/subagents')", "get('/api/runs?agent=*&limit=40')"), 'delegated and finished work are the worker ledger and the run history');
  A.ok(has(js, "'/api/subagents/steer'", "'/api/subagents/interrupt'", "'/api/run/steer'", "'/api/cancel'"),
    'every card can be steered and stopped through the routes the station already has');
  A.ok(has(js, 'App.openWorkstream(mine[0].id)', 'Workstreams.get(sid)'), 'OPEN CONVERSATION goes to the conversation that owns the work, else the agent\'s own (never rebinds the blank thread on screen)');
  A.ok(has(js, "S.view = 'widget';", "c.toggle('hud-view-widget', small)", "setView('activity')"), 'the HUD opens SMALL on the widget, and a click opens ACTIVITY');
  {
    // Andrew 11-28 ("the starnet HUD is a bit outdated and doesnt fit with the new style"): the HUD's classes live on <html>,
    // so every look sheet that leaves a body.hud-mode alone (VECTOR, pipglass, glass-comms) dresses the HUD as it dresses
    // the station — the HUD's COMMS IS the station's COMMS
    A.ok(js.includes('const hudClass = () => doc.documentElement.classList;') && js.includes("hudClass().add('hud-mode');")
      && js.includes("hudClass().remove('hud-mode', 'hud-folded', 'hud-view-activity', 'hud-view-widget', 'hud-asking');")
      && !/document\.body\.classList\.(add|toggle|remove)\('hud-/.test(js), 'the HUD classes go on <html> and come off it whole on exit, never on <body>');
    A.ok(!/body\.hud-mode/.test(css.replace(/\/\*[\s\S]*?\*\//g, '')), 'hudmode.css never keys on a body.hud-mode (it would never match)');
    A.ok(/document\.documentElement\.classList\.contains\('hud-view-activity'\)\) return;/.test(read('frontend/app/chat.js')) && !/document\.body\.classList\.contains\('hud-view-activity'\)/.test(read('frontend/app/chat.js')),
      'COMMS leaves the head to ACTIVITY while the HUD shows it (it reads the class where the HUD keeps it)');
    // a 400px HUD sits inside every phone width: phone.css must never reach it
    const phone = read('frontend/css/phone.css').replace(/\/\*[\s\S]*?\*\//g, '');
    const gated = phone.match(/[^{}]*:not\(\.hud-mode\)[^{}]*\{/g) || [];
    A.ok(gated.length > 40, 'phone.css still opens its rules on the HUD gate');
    const sels = gated.flatMap(g => g.replace(/\{$/, '').split(/,(?![^(]*\))/)).map(s => s.trim()).filter(s => s.includes(':not(.hud-mode)'));
    A.ok(sels.length > 40 && sels.every(s => /^html:where\(:not\(\.hud-mode\)\) body[^ ]*:not\(\.hud-mode\)/.test(s)),
      'every phone rule opens on html:where(:not(.hud-mode)) and keeps its body:not(.hud-mode) (same weight against vector.css)');
    const nav = has(js, "const nav = el('div', 'hud-nav'); nav.id = 'hud-nav';", "el('button', 'btn', 'AGENT CAM')", "el('button', 'btn', 'ACTIVITY')", "el('button', 'btn', 'CHAT')",
      'nav.append(small, actKey, chatKey);', 'panel.insertBefore(nav, h3.nextSibling);',
      "small.addEventListener('click', () => setView('widget'));", "actKey.addEventListener('click', () => setView('activity'));", "chatKey.addEventListener('click', () => setView('chat'));");
    A.ok(nav && !js.includes("'hud-view'"), 'one key bar under the head names the HUD\'s three places, each key going to its own place (no key that flips between two)');
    A.ok(has(js, "key.classList.toggle('on', here);", "key.setAttribute('aria-pressed', String(here));", "S.els.actKey.classList.toggle('hud-asks', items.some(x => x.state === 'ask'));"),
      'the lit key is where you are, and ACTIVITY\'s key says in gold that something waits on you');
    A.ok(has(js, "const ctl = el('span', 'ph-actions hud-ctl');", 'ctl.append(pin, exitBtn);'), 'the head keeps the window\'s own keys only: PIN and STATION');
  }
  A.ok(has(js, 'World.lockBody(id, fr.zoom, { seatAt: fr.seatAt })', 'if (small) worldStart(true); else { worldStop();', 'World.setFrameCap(capped ? WIDGET_FRAME_MS : 0)') && !js.includes('SPRITES.drawBody'),
    'the widget is the REAL station (the world renderer, its camera following the agent), never a staged scene; the world runs only while the widget shows it');
  A.ok(css.includes('#screen-game.active > #stage-wrap {') && css.includes('#stage-wrap .cam-hud { display: none !important; }'), 'the widget shows the world alone: no camera frame, no station controls');
  A.ok(css.includes('html:not(.hud-mode) #chat-panel :is(.hud-ctl, .hud-nav) { display: none !important; }'), 'back in the full station the COMMS panel shows none of the HUD controls');
  A.ok(css.includes('html.hud-mode body #toast-stack { left: 8px !important; right: 8px !important; bottom: 8px !important; width: auto !important; }')
    && /const bar = box\('bottombar'\), stage = box\('stage-wrap'\);\s*if \(!bar \|\| !stage\) return;/.test(read('frontend/app/stationui.js')),
    'a toast sits inside the HUD window (the rack seats on the bottom bar, which the HUD hides; a 356px card ran off a 254px agent cam)');
  A.ok(css.includes('grid-template-rows: minmax(120px, 1fr) auto !important;') && !/#stage-wrap \{[^}]*width: 300px/.test(css), 'the widget picture fills its window (no fixed 300x190 box)');
  A.ok(js.includes("root.addEventListener('resize', onWindowResize);") && js.includes('S.widgetUser = { w, h }') && js.includes('S.widgetUser = prefs.widget || null;') && js.includes('|| S.widgetUser) return;'),
    'a size the Commander drags the widget to is kept (no auto-fit fights it) and remembered');
  A.ok(js.includes('if (e && e.isTrusted === false) return;'), 'the HUD\'s own synthetic resize (after a view change) is never mistaken for the Commander sizing the widget');
  A.ok(js.includes('World.setOverlays(!capped)'), 'the widget turns the in-world readouts off, and the station gets them back');
  A.ok(js.includes('World.lockBody(id, fr.zoom, { seatAt: fr.seatAt })') && js.includes('function widgetFraming()') && js.includes('World.restoreCamera(S.stationCam)') && js.includes('keepStationCamera();'), 'the widget frames its agent closer (a seated one with its desk in view) and gives the station its zoom back');
  A.ok(js.includes('return { zoom: WIDGET_ZOOM, seatAt:') && !js.includes('Math.min(1.33'), 'a bigger agent cam shows more station, never a bigger agent (Andrew: "WAY TOO BIG")');
  const w2 = read('frontend/app/world.js');
  A.ok(w2.includes('const fy = (camLock.seatAt && (lb.seated || lb.sitting)) ? camLock.seatAt : 0.56;') && w2.includes('function lockBody(id, zoom, opts)'), 'World.lockBody takes an optional seated framing (omitted = 0.56 for every body)');
  A.ok(read('frontend/app/world.js').includes('sc: clampz(zoom > 0 ? zoom : Math.max(scale, 3), MINZ, MAXZ)'), 'World.lockBody takes an optional zoom (omitted = the station rule)');
  const world = read('frontend/app/world.js');
  A.ok(world.includes('function setOverlays(on) { overlaysOn = on !== false; }') && world.includes('    if (overlaysOn) {\n    drawRunClocks(now);') && world.includes('setOverlays, setCinecamIdle'),
    'World.setOverlays gates the in-world readout block (default on: the station frame is unchanged)');
  A.ok(has(read('src-tauri/src/hud_mode.rs'), 'width: Option<f64>', 'fn folded_width', 'keep_right'), 'the desktop window hugs the widget in width too, keeping its corner');
  A.ok(has(js, "el('section', 'project-home hud-activity')", "el('details', 'ph-card')"), 'ACTIVITY is the project activity feed markup (so it wears the project feed\'s glass)');
  const chatRules = [...css.matchAll(/#chat-input\s*\{([^}]*)\}/g)];
  A.ok(!css.includes('#chat-panel > h3 { display: none') && chatRules.length === 1 &&
    chatRules[0][1].split(';').every(rule => !rule.trim() || /^\s*(padding-block|line-height|max-height):/.test(rule)),
    'COMMS keeps its header and composer styling, allowing only compact input geometry in the HUD');
  A.ok(!/background: var\(--ph\)\s*;/.test(css) && !css.includes('0 0 0 2px var(--ph-dim)'), 'no retired CRT chrome: no solid phosphor bar, no phosphor ring');
  {
    // Andrew 11-28: the HUD wears the station's own look. COMMS is VECTOR's already (the classes on <html>); the HUD's own
    // surfaces are dressed in VECTOR's recipes, VECTOR only, paint only
    const at = css.indexOf('/* ==== THE SILVER DEVICE');
    const dev = at > 0 ? css.slice(at) : '';
    const rules = dev.replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{}]+\{[^{}]*\}/g) || [];
    A.ok(rules.length > 50, 'the HUD\'s own surfaces are dressed in one section');
    const selectors = rules.flatMap(r => r.slice(0, r.indexOf('{')).split(/,(?![^(]*\))/)).map(s => s.trim());
    A.ok(selectors.every(s => s.startsWith('html.hud-mode') && s.includes(' body.vx:not(.vx-b) #screen-game ')),
      'every rule of it is the HUD\'s and VECTOR\'s (body.vx:not(.vx-b)), so no other skin and no station surface is touched');
    A.ok(!css.includes('THE NEW GLASS') && !css.includes('--hud-edge') && !css.includes('backdrop-filter'), 'the retired frosted sheet is gone: the HUD has no look of its own to fall out of date');
    A.ok(/> \.hud-nav \{[^}]*background: var\(--vx-seat\); box-shadow: var\(--vx-seat-shadow\);/.test(dev)
      && /> \.hud-nav > \.btn \{[^}]*background: var\(--vx-cap\); box-shadow: var\(--vx-cap-shadow\);/.test(dev)
      && /> \.hud-nav > \.btn\.on \{[^}]*background: var\(--vx-cap-on\); box-shadow: var\(--vx-cap-on-shadow\);/.test(dev),
      'the key bar is the rail head\'s seat and glossy caps, the place you are on pressed and lit');
    A.ok(/\.hud-ctl > \.btn \{[^}]*height: 28px;[^}]*border-radius: 9px;[^}]*linear-gradient\(180deg, #f4f7fa 0/.test(dev) && dev.includes('.hud-ctl > .btn[aria-pressed="true"] {'),
      'PIN and STATION are the dock key\'s chrome dome seated in the head\'s bay; PINNED is pressed and lit');
    A.ok(/> #hud-activity \{[^}]*background: var\(--vx-lcd\); box-shadow: var\(--vx-lcd-shadow\);/.test(dev) && /#hud-activity \.ph-card \{[^}]*background: var\(--vx-pane\); box-shadow: var\(--vx-pane-shadow\);/.test(dev)
      && /\.ph-controls textarea \{[^}]*background: var\(--vx-well\);/.test(dev),
      'ACTIVITY is the transcript\'s own screen with a pane per piece of work, its field a well');
    A.ok(/#hud-widget \{[^}]*background: var\(--vx-lcd\); box-shadow: var\(--vx-lcd-shadow\);/.test(dev), 'the agent cam\'s rows are a playlist screen under the picture');
    A.ok(has(dev, 'html.hud-mode.hud-asking body.vx:not(.vx-b) #screen-game #chat-panel > h3::before {', '.hud-nav > .btn.hud-asks:not(.on) {', '#hud-activity .ph-card[data-state="ask"] {',
      '#hud-widget .hud-wrow[data-state="ask"] { box-shadow: inset 3px 0 0 var(--gold, #e9c46a); }', '.hud-sum[data-tone="ask"] {'),
      'whatever waits on the Commander is gold everywhere the HUD shows it: the head lamp, the readout, ACTIVITY\'s key, the card, the row');
    A.ok(dev.includes('#hud-widget .hud-wrow.on:not(:only-child):not([data-state="ask"]) {') && dev.includes('#hud-widget .hud-wrow[data-state="ask"].on:not(:only-child) {'),
      'a watched row that needs you keeps its gold (VECTOR section 19 keeps an asking track off the lit band)');
    A.ok(dev.includes('#chat-panel > h3 #comms-title > .comms-session { flex: 1 1 auto; }') && dev.includes('h3::after { width: calc(8ch + 63px); }'),
      'the head readout takes the room the keys leave, and ACTIVITY\'s name key is sized to its word as COMMS\'s is');
    A.ok(!/font(-size)?: 1[0-3]px/.test(dev), 'nothing the HUD dresses reads under 14px');
    A.ok(css.includes(':is(#chat-status, #chat-elapsed) { display: none !important; }'), 'the HUD header never squeezes its keys out of the window');
    A.ok(js.includes("el('button', 'btn', 'AGENT CAM')") && !js.includes("'btn', 'SMALL')"), 'the key that shrinks the HUD says where it goes: AGENT CAM (Andrew 09-30: not SMALL)');
    // a round trip through the HUD (a window folded to a 400px panel and back) brings the crew rail back at the width the
    // Commander chose, never the narrow one the panel forced (seen 11-28: 307px came back at 232)
    const lr = read('frontend/app/leftrail.js');
    const onResize = /window\.addEventListener\('resize', \(\) => \{\n([\s\S]*?)\n  \}\);/.exec(lr);
    A.ok(!!onResize, 'the crew rail re-clamps on resize');
    if (onResize) {
      const run = (saved, cur) => {
        const got = [];
        new Function('localStorage', 'getComputedStyle', 'game', 'WKEY', 'applyW', onResize[1])(
          { getItem: k => (k === 'starnet.crewrail.w' ? saved : null) }, () => ({ getPropertyValue: () => cur }), {}, 'starnet.crewrail.w', w => got.push(w));
        return got;
      };
      A.eq(run('307', '232px'), [307], 'the rail comes back at the Commander\'s saved width once the window widens again');
      A.eq(run(null, '280px'), [280], 'a rail nobody sized re-clamps where it is');
    }
  }
  const side = readSidecarSource();
  A.ok(has(side, "source: 'interactive', streamId: streamId || '', internal: internal, blocksGroup: true }", 'if (r.internal) row.internal = true;') && has(js, 'r.internal || workerRuns.has'),
    'live self-talk is marked by the sidecar and never shown as the Commander\'s work');
}

// ---- 11-29: a question asked by the marker grammar reads as words in the card, never as the machine line ----
/* brief_ask ends its run on the line 'TASK_QUESTION: <question> || <options, or [free text]>' (sidecar/taskbrief-tools.js) and
   the HUD's expanded card printed it raw. COMMS turns that line into a question card; the HUD draws no such card, so the card
   reads it the way a group reply does (Fork.readable): the question as a line of prose, its options as a short list under it. */
{
  const ROW = 'TASK_QUESTION: Commander, what should the conveyor deliver first? || Validate business opportunities | Build approved prototypes | Fulfill digital-service orders';
  const WORDS = 'Commander, what should the conveyor deliver first?\n- Validate business opportunities\n- Build approved prototypes\n- Fulfill digital-service orders';
  const agents = [{ id: 'agent', name: 'Nova' }, { id: 'researcher', name: 'Orion' }];
  const had = Object.prototype.hasOwnProperty.call(global, 'Fork'), prev = global.Fork;
  global.Fork = require('../frontend/app/fork.js');
  try {
    const st = [{ id: 'wsM', runIds: ['rM'], history: [{ role: 'user', content: 'set up the conveyor' }, { role: 'assistant', sourceRunId: 'rM', content: ROW }] }];
    A.eq(H.replyOfRun('rM', 'wsM', st), WORDS, 'the question reads as a line of prose and its options as a short list, never "TASK_QUESTION: … || a | b"');
    const freeText = [{ id: 'wsF', history: [{ role: 'assistant', sourceRunId: 'rF', content: 'One thing first.\nTASK_QUESTION: When is the launch? || [free text]' }] }];
    A.eq(H.replyOfRun('rF', 'wsF', freeText), 'One thing first.\nWhen is the launch?', 'an open question is the question alone: "[free text]" is the marker\'s grammar, never an option');
    const prose = [{ id: 'wsP', history: [{ role: 'assistant', sourceRunId: 'rP', content: 'Done. The FORK: in the road was the old bridge.' }] }];
    A.eq(H.replyOfRun('rP', 'wsP', prose), 'Done. The FORK: in the road was the old bridge.', 'a reply without a marker stays exactly as it was');
    const items = H.workItems({ feed: H.createFeed(), agents, now: T0,
      finished: [{ runId: 'rD', agentId: 'agent', reason: 'clarifying', clarifying: true, startedAt: T0 - 90_000, endedAt: T0 - 60_000, deliveryText: ROW }],
      workers: [{ id: 'wk1', runId: 'rW', agentId: 'researcher', status: 'done', prompt: 'Find the venue', result: 'Two fit.\nFORK: which matters more? || price | distance', completedAt: T0 - 120_000 }] });
    A.eq(items.find(x => x.key === 'done:rD').result, WORDS, 'a delivered reply that asked reads the same way');
    A.eq(items.find(x => x.key === 'worker:wk1').result, 'Two fit.\nwhich matters more?\n- price\n- distance', 'and so does a worker\'s result');
  } finally { if (had) global.Fork = prev; else delete global.Fork; }
}

// ---- desktop wiring ----
{
  const main = readTauriSource();
  const hud = read('src-tauri/src/hud_mode.rs');
  A.ok(/\nmod hud_mode;\n/.test(main), 'hud_mode module is declared');
  A.ok(/app\.manage\(hud_mode::HudState::default\(\)\);/.test(main), 'HUD state is managed');
  A.ok(/starnet_set_close_to_tray,\s*hud_mode::starnet_hud_status,\s*hud_mode::starnet_hud_set,\s*hud_mode::starnet_hud_pin,\s*hud_mode::starnet_hud_fold\s*\]\)/.test(main),
    'HUD commands are registered after the lifecycle commands');
  A.ok(/MenuItem::with_id\(app, "lifecycle_hud", "HUD Mode", true, None::<&str>\)\?;/.test(main), 'tray offers HUD Mode');
  A.ok(/Menu::with_items\(app, &\[&open_item, &hud_item, &status_item, &sep, &pause_item, &quit_item\]\)/.test(main), 'HUD Mode sits under Open StarNet');
  A.ok(/"lifecycle_open" => \{\s*hud_mode::request\(app, false\);\s*show_main_window\(app\);\s*\}/.test(main), 'Open StarNet hands a HUD back to the full station');
  A.ok(/"lifecycle_hud" => \{\s*show_main_window\(app\);\s*hud_mode::request\(app, true\);\s*\}/.test(main), 'HUD Mode reveals the window and asks the page to fold');
  A.eq((main.match(/WebviewWindowBuilder::new\(/g) || []).length, 1, 'still exactly one window builder: the HUD is the main window, not a second one');
  A.ok(/\.min_inner_size\(960\.0, 600\.0\)/.test(main) && /const MAIN_MIN_W: f64 = 960\.0;/.test(hud) && /const MAIN_MIN_H: f64 = 600\.0;/.test(hud),
    'leaving the HUD restores the main window\'s real minimum size');
  A.ok(/pub\(crate\) const HUD_EVENT: &str = "starnet-hud";/.test(hud) && /const TAURI_EVENT = 'starnet-hud';/.test(read('frontend/app/hudmode.js')),
    'tray event name matches on both sides');
  A.ok(/win\.set_always_on_top\(false\);\s*let _ = win\.set_min_size\(Some\(LogicalSize::new\(MAIN_MIN_W, MAIN_MIN_H\)\)\);/.test(hud), 'exit unpins before restoring the station floor');
  const fsCmd = main.slice(main.indexOf('fn starnet_toggle_fullscreen('), main.indexOf('fn starnet_toggle_fullscreen(') + 500);
  A.ok(/^fn starnet_toggle_fullscreen\(app: AppHandle\) -> Result<bool, String> \{[\s\S]*?if hud_mode::is_active\(&app\) \{\s*return Ok\(false\);\s*\}\s*let win = app/.test(fsCmd),
    'F11 cannot blow the pinned HUD up to fullscreen (checked before the window is touched)');
  const caps = JSON.parse(read('src-tauri/capabilities/default.json'));
  A.ok(!caps.permissions.some(p => /always-on-top|set-size|set-position/.test(String(p))), 'the renderer gets no new raw window powers; the shell owns HUD geometry');
}

// Drive the real polls and widget with a deterministic transport. Include a
// request that never resolves, even when aborted, and a stalled JSON body.
async function verifyLinkRecovery() {
  const js = read('frontend/app/hudmode.js');
  const node = () => ({
    dataset: {}, style: { removeProperty() {} }, classList: { toggle() {} },
    setAttribute(k,v) { this[k] = v; }, removeAttribute(k) { delete this[k]; },
    append() {}, insertBefore() {}, remove() {}
  });
  const widget = { map: new Map(), rows: node(), more: node() };
  const S = { active: true, feed: H.createFeed(), view: 'widget', widget, histOk: true };
  let respond, signal, stamp = 30000, confirming = false;
  const timers = new Set();
  const ctx = {
    S, AbortController, READ_MS: 7000, now: () => stamp, arr: v => Array.isArray(v) ? v : [],
    root: { setTimeout: (fn, ms) => { A.ok(ms === 7000 || (confirming && ms === 1000), 'bounded HUD request'); timers.add(fn); return fn; }, clearTimeout: fn => timers.delete(fn) },
    deskConfirm: { deskTime: () => ({open:confirming ? 1 : 0, spentMs:0}) },
    fetch: async (url, opts) => { signal = opts.signal; return respond(url); },
    askWords: H.askWords, applySnapshot: H.applySnapshot, snapshotFailed: H.snapshotFailed,
    widgetTiles: H.widgetTiles, fmtClock: H.fmtClock, roster: () => [], onLineId: () => 'a',
    el: node, follow() {}, fitWidget() {}, setText: (n,t) => { n.textContent = t; },
    render() { S.widgetItems = H.workItems({feed: S.feed, now: stamp}); ctx.renderWidget(); }
  };
  const src = ['hudRead','poll','pollHistory','renderWidget'].map(k => A.fnBody(js, 'function ' + k + '(')).join('\n');
  const client = read('frontend/app/harness.js');
  const start = client.indexOf('  async function requestJson('), end = client.indexOf('\n  // ONE fold point', start);
  A.ok(start > 0 && end > start && !/\bfetch\s*\(/.test(js), 'HUD requests use the station JSON client');
  Object.assign(ctx, ctx.root);
  require('node:vm').runInNewContext(client.slice(start, end) + '\nconst Harness={api};\n' + src, ctx);
  const good = () => ({ ok:true, status:200, json: () => ({ runs: ['a','b','c','d'].map(id => ({agentId:id, runId:id, startedAt:5000})) }) });
  const expire = () => { for (const f of [...timers]) { timers.delete(f); f(); } };
  const offline = () => {
    A.ok([...widget.map.values()].every(v => v.clock.textContent === 'NO LINK' && v.node['aria-label'].includes('NO LINK') && !/running|quiet/i.test(v.node['aria-label'])),
      'offline clocks and accessible labels agree');
    A.ok(widget.more.hidden && !widget.more.textContent && !widget.more['aria-label'], 'no stale overflow count');
  };
  respond = good;
  await ctx.poll();
  A.eq([widget.map.size, widget.more.textContent], [3, '+1 MORE WORKING'], 'four live agents');
  const retained = [...S.widgetItems, { state:'ask', running:false, status:'Needs you', asked:{text:'Old countdown'} }];
  for (const [snapshot, history] of [[null,null],[true,null],[null,true],[false,true],[true,false]]) {
    const view = H.activityView(retained, {snapOk:snapshot}, history);
    const failed = snapshot === false || history === false;
    A.eq(view.summary.text, failed ? 'NO LINK' : '…', 'no Activity title count before both reads are verified');
    A.ok(view.items.every(row => !['ask','live'].includes(row.state) && !row.time && !row.asked &&
      !/working|needs you/i.test(row.status + ' ' + row.task)), 'no retained clocks, live count or approval claim on re-entry');
  }
  const current = H.activityView(retained, S.feed, true);
  A.eq(current.summary.text, '1 NEEDS YOU · 4 WORKING', 'counts resume only when both reads are fresh');
  A.ok(current.items === retained, 'the pending display leaves the original items intact');
  let resolveOld;
  respond = () => new Promise(resolve => { resolveOld = resolve; });
  confirming = true;
  const stuck = ctx.poll();
  await Promise.resolve();
  stamp += ctx.READ_MS;
  expire();
  await stuck;
  A.ok(signal.aborted && !S.fetching, 'deadline frees the poll slot even while a desk confirmation is open');
  confirming = false;
  expire();
  offline();
  respond = () => ({ok:false, status:503, json:()=>({runs:[]})});
  await ctx.poll();
  offline();
  respond = () => ({ok:true, status:200, json:()=>({ok:false, runs:[]})});
  await ctx.poll();
  offline();
  respond = good;
  await ctx.poll();
  resolveOld({ok:true, status:200, json: () => ({runs:[]})});
  await new Promise(done => setImmediate(done));
  A.ok(S.feed.snapOk && S.feed.runs.size === 4 && !widget.more.hidden && widget.more['aria-label'] === '1 more agent working. Open activity', 'recovery ignores late responses and announces one additional agent');
  respond = () => ({ ok:true, status:200, json: () => new Promise(() => {}) });
  const stalled = ctx.pollHistory();
  await new Promise(done => setImmediate(done));
  expire();
  await stalled;
  offline();
  for (const bad of [{records:[]}, {records:{}, runs:[]}, {ok:false, records:[], runs:[]}]) {
    respond = () => ({ok:true, status:200, json:()=>bad});
    await ctx.pollHistory();
    A.ok(S.histOk === false, 'incomplete history is never shown as current');
    offline();
  }
  respond = url => ({ ok:true, status:200, json: () => url.includes('briefs') ? {} : {records:[], runs:[]} });
  await ctx.pollHistory();
  A.ok(S.histOk && S.briefs === null, 'missing optional briefs do not claim an empty list or fail history');
  respond = url => url.includes('briefs') ? Promise.reject(new Error('offline')) : {status:200, json:()=>({records:[], runs:[]})};
  await ctx.pollHistory();
  A.ok(S.histOk && S.briefs === null, 'failed optional read leaves history available and questions unknown');
  respond = () => ({ ok:true, status:200, json: () => ({records:[], runs:[], briefs:[]}) });
  await ctx.pollHistory();
  A.ok(!timers.size && !S.fetchingHist && S.histOk && !widget.more.hidden, 'history body timeout releases and recovers');
}
{
  const css = read('frontend/css/hudmode.css');
  const compact = css.slice(css.indexOf('@media (max-height: 520px)'), css.indexOf('/* ==== THE SILVER DEVICE'));
  A.ok(compact.includes('html.hud-mode:not(.hud-folded)') && /#chat-log\s*\{[^}]*min-height:\s*80px/.test(compact) &&
    /\.model-dock-toggle\s*\{[^}]*flex:\s*1 1 62px/.test(compact) && /#chat-input\s*\{[^}]*max-height:\s*60px/.test(compact),
    'short HUD reserves a readable transcript, a compact toolbar and a scrollable composer');
  A.ok(/@media \(max-height: 410px\)[\s\S]*?#screen-game\.active\s*\{[^}]*overflow-y: auto !important/.test(compact),
    'a shorter chat window scrolls the frame so the last controls stay reachable');
}

// ---- Ctrl+P: the station has nothing to print, and the browser engine's print page covered it until CANCEL (12-24) ----
{
  const { page, event } = require('./helpers/page-dom.js');
  const { window, document } = page('<textarea id="chat"></textarea><button id="b">x</button>');
  Object.assign(window, { document, navigator: {}, setTimeout: () => 0, setInterval: () => 0, clearTimeout() {}, clearInterval() {} });
  new Function('globalThis', 'module', read('frontend/app/hudmode.js'))(window, undefined);   // the page's own start: wire() puts its keys on this window
  A.ok(window.HudMode, 'the module runs on the small page');
  let seen = 0; document.addEventListener('keydown', () => { seen++; });
  const held = (sel, keys) => { const e = event('keydown', Object.assign({ key: 'p', code: 'KeyP', keyCode: 80, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false }, keys)); (sel ? document.querySelector(sel) : document.body).dispatchEvent(e); return e.defaultPrevented; };
  for (const at of ['#chat', '#b', null]) A.eq([held(at, { ctrlKey: true }), held(at, { metaKey: true }), held(at, { ctrlKey: true, shiftKey: true, key: 'P' }), held(at, { ctrlKey: true, key: 'з' })], [true, true, true, true], 'no print page from ' + (at || 'the page'));
  A.eq([held('#chat', {}), held('#chat', { shiftKey: true, key: 'P' }), held('#chat', { altKey: true, ctrlKey: true })], [false, false, false], 'the letter itself is typed as ever');
  A.eq(seen, 15, 'and every other listener still hears the keys');
}

// A pending promise alone cannot hold Node open. Fail if a wedged poll
// leaves this test waiting instead of making the deadline assertion.
const watchdog = setTimeout(() => { throw new Error('HUD poll never released'); }, 5000);
verifyLinkRecovery().finally(() => clearTimeout(watchdog))
  .then(() => A.report(), err => { console.error(err); process.exitCode = 1; });
