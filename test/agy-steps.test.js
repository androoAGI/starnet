/* node test/agy-steps.test.js — what an outside agent had already done, and that StarNet never starts its work again by itself
   (0.17 finding A1). The parts, without a station: the words (sidecar/agy/steps.js), the runner over the real child process
   test/fixtures/fake-agy.js, the run journal and both recovery planners, the page's end of it (agycard.js closedRun, chat.js renderHistory).
   The whole path through a killed station is test/agy-interrupted.http.test.js. Zero network, zero model calls. */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('node:vm');
const A = require('./_assert.js');
const Steps = require('../sidecar/agy/steps.js');
const { makeAgyHost } = require('../sidecar/agy/host.js');
const { makeAgyRunner } = require('../sidecar/agy/runner.js');
const { makeRunJournal } = require('../sidecar/run-journal.js');
const RunRecovery = require('../sidecar/run-recovery.js');
const { readFrontendFile } = require('./helpers/frontend-source.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-steps-'));

(async () => {
  // ---- 1. the words: only what the station holds, and what a second go may repeat ----
  {
    const s = Steps.makeSteps();
    A.eq(Steps.did(s.list()), 'StarNet has no record of it running anything.', 'no record is said as no record, never as "nothing happened"');
    s.started({ callId: 'r', name: 'agy_read', title: 'Read notes.txt', locations: ['notes.txt'] }); s.ended('r', false);
    A.eq(Steps.did(s.list()), 'It had only looked things up.', 'looking changes nothing, so nothing may repeat');
    s.started({ callId: 'a', name: 'agy_execute', title: 'Run command', input: { CommandLine: 'git push  origin main' } }); s.ended('a', false);
    s.started({ callId: 'b', name: 'agy_edit', title: 'Edit', locations: ['src/a.js'] }); s.ended('b', true);
    s.started({ callId: 'c', name: 'agy_execute', title: 'npm run deploy' });
    A.eq(Steps.did(s.list()), 'It had already done: git push origin main; Edit · src/a.js (it failed); npm run deploy (started, not finished). Trying again may repeat that.',
      'each action by its own command, and how far it got; what it only read is not listed');
    A.eq(Steps.failed('agy exited (3)', s.list()).indexOf('agy exited (3). It had already done: git push origin main; '), 0, 'a failure leads with its real reason');
    A.eq(Steps.failed('agy exited (3)', null), 'agy exited (3). It had not started on this, so nothing ran.', 'and says so when the agent was never handed the message');
    A.eq(Steps.interrupted('antigravity', []), 'Interrupted: StarNet stopped while Antigravity was working on this. It was not started again. StarNet has no record of it running anything.', 'an interruption names the agent and says it was left alone');
    A.eq(Steps.after('antigravity', null), 'It was not started again.', 'a deleted session\'s run says no more than that');
  }
  // what waits for a yes, or got a no, never ran
  {
    const s = Steps.makeSteps(), said = [];
    s.started({ callId: 'x', name: 'agy_execute', title: 'MCP Tool crew_message' });
    s.asked({ callId: 'x', input: { CommandLine: 'rm -rf build' } });
    said.push(Steps.did(s.list())); s.answered('x', false); s.ended('x', true); said.push(Steps.did(s.list()));
    A.eq(said, ['StarNet has no record of it running anything.', 'StarNet has no record of it running anything.'], 'an unanswered ask and a refusal are not listed');
    s.asked({ callId: 'y', name: 'agy_execute', title: 'Run', input: { CommandLine: 'rm -rf build' } }); s.answered('y', true); s.ended('y', false);
    A.eq(Steps.did(s.list()), 'It had already done: rm -rf build. Trying again may repeat that.', 'an allowed one is, by the command it asked with');
    const many = Steps.makeSteps();
    for (let i = 0; i < 30; i++) { many.started({ callId: 'n' + i, name: 'agy_execute', title: i < 3 ? 'npm test' : 'step ' + i + ' ' + 'x'.repeat(120) }); many.ended('n' + i, false); }
    const text = Steps.interrupted('antigravity', many.list(), 300);
    A.ok(text.length <= 300 && /npm test \(3 times\)/.test(text) && /and \d+ more\. Trying again may repeat that\.$/.test(text), 'a long list is counted, bounded and never cut mid-word: ' + text);
    const one = Steps.makeSteps(); one.started({ callId: 'z', name: 'agy_execute', title: 'y'.repeat(150) }); one.ended('z', false);
    A.eq(Steps.after('antigravity', one.list(), 120), 'It was not started again. Antigravity had already done: 1 step. Trying again may repeat that.', 'with no room to name one, it says how many');
    const link = Steps.stepOf({ callId: 'm', name: 'agy_execute', title: 'MCP Tool crew_list', input: { ServerName: 'starnet-crew', ToolName: 'crew_list' } });
    A.eq([link.looks, Steps.stepOf({ callId: 'm', name: 'agy_execute', title: 'MCP Tool crew_message', input: { ServerName: 'starnet-crew', ToolName: 'crew_message' } }).looks], [true, false], 'the crew link\'s own read is a look; a message to a crewmate is not');
  }

  // ---- 2. the runner: it says the work is an outside agent's before handing it over, keeps each call, and never asks for a retry after ----
  {
    const runner = makeAgyRunner({ host: makeAgyHost({ env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot || '', STARNET_AGY_BIN: path.join(__dirname, 'fixtures', 'fake-agy.js') } }), idleMs: 60000 });
    let n = 0;
    const go = async (text, extra) => {
      const events = [], kept = [];
      const res = await runner.run(Object.assign({ agentId: 'a1', runId: 'r' + (++n), messages: [{ role: 'user', content: text }], cwd: tmp, fence: { mode: 'ask' }, sessionKey: 'k' + n,
        emit: (name, p) => events.push({ name, p }), onStep: r => kept.push(r) }, extra || {}));
      return { res, kept, start: events.find(e => e.name === 'agent.run.start').p, error: (events.find(e => e.name === 'agent.run.error') || {}).p };
    };
    try {
      const broke = await go('break halfway');
      A.eq([broke.start.outside, broke.error.transient], [true, false], 'an agent that broke off after acting: the run was marked, and no schedule may retry it');
      A.eq(broke.kept.map(r => [r.callId, r.state]), [['call_b1', 'started'], ['call_b1', 'done']], 'each call reaches the run host as it happens');
      A.eq(Steps.did(Steps.fold(broke.kept)), 'It had already done: node charge-invoice.js. Trying again may repeat that.', 'and reads back as what it did');
      const refused = await go('please use a tool', { ask: async () => 'deny' });
      A.eq(Steps.did(Steps.fold(refused.kept)), 'StarNet has no record of it running anything.', 'a write it was refused is not something it did');
      const allowed = await go('please use a tool', { ask: async () => 'once' });
      A.eq(Steps.did(Steps.fold(allowed.kept)), 'It had already done: Write hello.txt. Trying again may repeat that.', 'an allowed one is');
      A.eq((await go('quota')).error.transient, true, 'a plan with nothing left, and nothing done, may still be retried by a schedule');
      const loud = await go('read only', { onStep: () => { throw new Error('the journal is full'); } });
      A.eq(loud.res.reason, 'done', 'a record that cannot be written never breaks the run');
      /* A FAILED RUN SAYS WHY, AND WHAT A SECOND GO MAY REPEAT (0.17 finding D1). COMMS used to say "Something went wrong on that turn" beside
         TRY AGAIN, with a command already run. One message, on the error event and the result, is what every reader of a failed run shows. */
      A.ok(/^Antigravity stopped: its program closed[^.]*\. It had already done: node charge-invoice\.js\. Trying again may repeat that\.$/.test(broke.error.message), 'broke off after acting: ' + broke.error.message);
      A.eq([broke.error.failureCode, broke.res.error], ['agy_failed', broke.error.message], 'the result carries the same words');
      const loudly = (await go('break halfway out loud')).error.message;
      A.ok(/^Antigravity stopped: its program closed[^.]*\. Its last message was: Error: the disk is full\. It had already done: node charge-invoice\.js\. Trying again may repeat that\.$/.test(loudly), 'its own last words are the reason: ' + loudly);
      const spent = (await go('use it up')).error;
      A.eq([spent.failureCode, spent.transient, spent.message], ['quota_exhausted', false, 'Antigravity says this Google plan is out of quota for now: RESOURCE_EXHAUSTED: Gemini weekly quota used up. It had already done: node charge-invoice.js. Trying again may repeat that.'], 'a plan that ran out half way: the list too, and no schedule repeats it');
      A.eq((await go('unknown outcome')).error.message, 'Antigravity did not confirm how this task ended. StarNet has no record of it running anything.', 'an end it never explained');
      A.eq((await go('end with no answer')).error.message, 'Antigravity returned no reply. StarNet has no record of it running anything.', 'a turn that ended with no words');
      // one warm conversation: an older turn's last words are never the reason for a newer one
      const talk = { sessionKey: 'warm' };
      await go('break halfway out loud', talk);
      const later = (await go('break halfway', talk)).error.message;
      A.ok(!/disk is full/.test(later) && /It had already done: node charge-invoice\.js\./.test(later), 'a newer turn has its own reason: ' + later);
      const dead = makeAgyRunner({ host: makeAgyHost({ env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot || '', FAKE_AGY_NO_START: '1', STARNET_AGY_BIN: path.join(__dirname, 'fixtures', 'fake-agy.js') } }) });
      const never = await dead.run({ agentId: 'a1', runId: 'r-dead', messages: [{ role: 'user', content: 'push the site' }], cwd: tmp, fence: { mode: 'ask' }, sessionKey: 'dead', emit: () => {} });
      dead.closeAll();
      A.ok(/^Antigravity stopped: its program closed[^.]*\. Its last message was: fatal: the settings file is damaged\. It had not started on this, so nothing ran\.$/.test(never.error), 'a program that never started: ' + never.error);
    } finally { runner.closeAll(); }
  }

  // ---- 3. the journal: an outside agent's cut-off run is closed, and neither planner will carry it on ----
  {
    const journal = makeRunJournal({ dir: path.join(tmp, 'journal') });
    const begin = (runId, provider) => { journal.begin({ runId, agentId: 'nova', streamId: 's', provider, model: 'm', startedAt: 1 }); journal.checkpoint(runId, { phase: 'initial', turn: 0, messages: [{ role: 'user', content: 'ship it' }] }); };
    begin('run-outside', 'antigravity'); begin('run-own', 'openrouter');
    journal.outsideStep('run-outside', { callId: 'c1', name: 'agy_execute', label: 'git push origin main', looks: false, state: 'started' });
    journal.outsideStep('run-outside', { callId: 'c1', state: 'done' });
    const again = makeRunJournal({ dir: path.join(tmp, 'journal') });   // the next process reads the same files
    const cut = again.inspect('run-outside'), own = again.inspect('run-own');
    A.eq([cut.status, own.status], ['closed', 'resumable'], 'an outside agent\'s run is closed; StarNet\'s own can still go on');
    A.eq(cut.outsideSteps.map(s => [s.label, s.state]), [['git push origin main', 'done']], 'with what it did');
    A.throws(() => RunRecovery.automaticContinuationPlan(cut), 'no automatic continuation can be planned for it');
    A.throws(() => RunRecovery.continuationPlan(Object.assign({}, cut, { status: 'resolved', resolution: { outcomes: [] } })), 'nor a reviewed one');
    A.ok(RunRecovery.automaticContinuationPlan(own), 'control: StarNet\'s own run still has its plan');
    A.throws(() => again.prepareContinuation('run-outside', { continuationId: 'cont-0001', blockedFingerprints: [], context: '' }), 'and the journal takes no continuation for it');
    /* GOING BACK TO AN OLDER RELEASE. 0.16.0 knows neither `closed` nor outside agents: it carried on any run whose journal held no open action,
       this one too, on another provider. So the file holds one, read here as 0.16.0 reads it: dispatched, not a look, no result yet. */
    const records = runId => fs.readdirSync(path.join(tmp, 'journal')).flatMap(f => fs.readFileSync(path.join(tmp, 'journal', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))).filter(r => r.runId === runId);
    const open = runId => {
      const rows = records(runId), ended = new Set(rows.filter(r => r.type === 'tool_result').map(r => r.payload.callId));
      return rows.filter(r => r.type === 'tool_dispatch' && r.payload.mutating !== false && !ended.has(r.payload.callId)).map(r => r.payload.name);
    };
    A.eq([open('run-outside'), open('run-own')], [['the work Antigravity was doing'], []], 'an older release finds one action that may have happened, in words its question can use');
    A.eq([cut.uncertain, cut.completed], [[], []], 'this release does not list it: `closed` already says more');
    begin('run-ended', 'antigravity');
    A.eq(open('run-ended').length, 1, 'it is there before the agent is handed anything');
    journal.finish('run-ended', { reason: 'done', transcriptAck: false });
    A.eq([open('run-ended'), again.inspect('run-ended').status], [[], 'awaiting_commit'], 'a run that ended leaves none, in any release');
    A.eq(records('run-ended').slice(-2).map(r => r.type), ['finish', 'tool_result'], 'and it ends before its mark does: no moment in between reads as safe to carry on');
  }

  // ---- 4. the page: the session's end is filed as what it was, and the chat is read once more when it does not hold the station's line yet ----
  {
    const filed = [], saved = [];
    global.Workstreams = { noteRunEnd: (id, runId, usd, reason) => { filed.push([id, runId, reason]); return true; } };
    global.App = { refreshRail: () => saved.push('rail'), persist: () => saved.push('save') };
    const Card = require('../frontend/app/agycard.js');
    const run = { runId: 'r9', status: 'closed' }, line = { sys: true, closed: true, sourceRunId: 'r9', content: 'Interrupted: …' };
    const ws = { id: 'w1', lastRunReason: 'error', history: [{ role: 'user', content: 'go' }] };
    let reads = 0;
    const again = async () => { reads++; ws.history.push(line); return true; };
    A.eq(await Card.closedRun(ws, { runId: 'r8', status: 'resumable' }, () => null, again), false, 'a run StarNet can carry on is not this one\'s business');
    A.eq(await Card.closedRun(ws, run, () => null, again), true, 'a closed run is');
    A.eq([filed, saved, reads], [[['w1', 'r9', 'interrupted']], ['rail', 'save'], 1], 'its end is filed as interrupted, not as a failure, and the chat is read again for the line');
    ws.lastRunReason = 'interrupted';
    await Card.closedRun(ws, run, () => null, again);
    ws.history.pop();
    await Card.closedRun(ws, run, () => null, again);
    A.eq([filed.length, reads], [1, 1], 'once: not when the line is there, and never in a loop');
    const late = { id: 'w2', history: [] };
    await Card.closedRun(late, { runId: 'r10', status: 'closed' }, () => { late.history.push({ closed: true, sourceRunId: 'r10' }); return Promise.resolve(true); }, again);
    A.eq(reads, 1, 'a read already on its way is waited for, not doubled');
    // its record is kept: when the connection drops again later, that run is still the newest unfinished one, and it is old news
    const kept = { id: 'w3', lastRunReason: 'interrupted', history: [{ closed: true, sourceRunId: 'r11' }] }, old = { runId: 'r11', status: 'closed' };
    A.eq(await Card.closedRun(kept, old, () => null, again), true, 'opening the chat answers for the stopped run once');
    A.eq(await Card.closedRun(kept, old, () => null, again), false, 'a later drop is not about it, so the chat says the connection is back');
    delete global.Workstreams; delete global.App;
  }
  // TRY AGAIN under the station's line: chat.js's own repaint, run for real
  {
    const code = A.fnBody(readFrontendFile('frontend/app/chat.js'), 'function renderHistory(onlyTurns)');
    const shows = (history, only, busy) => {
      const events = [], c = vm.createContext({ activeWs: { id: 'w', agentId: 'nova', history }, renderingHistory: false, replayableDeliverables: () => [], flushHistoryScroll() {}, goalStepOf: () => null,
        addUser: t => events.push(t), sysLine: t => events.push(t), row: () => ({ d: { classList: { add() {} } }, body: {} }), turnFileRefs: () => null, renderProse: (_b, t) => events.push(t),
        isBusy: () => !!busy, offerTryAgain: () => events.push('TRY AGAIN'), offerRetry: () => events.push('RETRY') });
      vm.runInContext(code, c); c.renderHistory(only); return events;
    };
    const go = { role: 'user', content: 'go' }, line = { role: 'assistant', sys: true, closed: true, error: true, content: 'Interrupted.' }, note = { role: 'assistant', sys: true, content: 'A routine ran.' };
    A.eq(shows([go, line]), ['go', 'Interrupted.', 'TRY AGAIN'], 'the station\'s line, then TRY AGAIN');
    A.eq(shows([go], [line]), ['Interrupted.', 'TRY AGAIN'], 'also when only that line is added to an open chat');
    A.eq(shows([go, line, go, { role: 'assistant', content: 'done' }]), ['go', 'Interrupted.', 'go', 'done'], 'not once the work was sent again');
    A.eq(shows([go, note]), ['go', 'A routine ran.'], 'not under any other station line');
    A.eq(shows([go, line], null, true), ['go', 'Interrupted.'], 'not while something runs here');
  }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* a temp folder */ }
  A.report('agy-steps');
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
