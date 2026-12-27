'use strict';
/* node test/agy-interrupted.http.test.js — work an Antigravity agent was doing when the station died is never started again by the station
   (0.17 finding A1). One REAL sidecar, killed while four of them are at work, driving test/fixtures/fake-agy.js, which logs every command it
   runs. A local mock plays the Overseer's own model. Zero network, zero real model calls.

   The four: a message in COMMS, a one-time schedule, a workflow job, a background worker the Overseer delegated to. Each had pushed and mailed.
   After the restart everything that used to start one again is given its chance: the page's automatic continuation, the scheduler taking back
   the dead fire, the Overseer resuming its worker. The log must not grow, and every place the work shows (the chat, the recovery list, the run
   list, the schedule, the workflow job, the worker) must say the same: interrupted, not started again, and what had already been done.
   A run StarNet's own loop was doing, whose agent has since moved to Antigravity, is not handed over either. */
const A = require('./_assert.js');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const { once } = require('node:events');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { lineStation, publishFloor } = require('./helpers/saved-floor.js');
const Reg = require('../frontend/app/provider-registry.js');
const TurnMerge = require('../frontend/app/turnmerge.js');
const { makeRunJournal } = require('../sidecar/run-journal.js');

const FAKE = path.join(__dirname, 'fixtures', 'fake-agy.js');
const ORDER = 'push the site and send the newsletter', RAN = ['git push origin main', 'node send-newsletter.js'];
const DONE = /It was not started again\. Antigravity had already done: git push origin main; node send-newsletter\.js\. Trying again may repeat that\./;
const MAX_RUN_MS = 6000;   // after the restart: how old a dead one-time fire must be before the scheduler takes it back
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const text = c => typeof c === 'string' ? c : (Array.isArray(c) ? c.map(p => (p && p.text) || '').join('') : '');

// the Overseer's model: START_WORKER delegates in the background, RESUME_WORKER asks for the stopped worker back
const toolResults = [];
let workerId = '';
const mock = http.createServer((req, res) => {
  if (!req.url.includes('/chat/completions')) { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ data: [{ id: 'test/model', context_length: 128000, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] }] })); }
  let raw = ''; req.on('data', d => { raw += d; }); req.on('end', () => {
    const body = JSON.parse(raw), msgs = body.messages || [];
    const sse = (delta, finish) => { res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n');
      res.end('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: finish }], usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 } }) + '\n\ndata: [DONE]\n\n'); };
    const names = (body.tools || []).map(t => t.function && t.function.name);
    const now = msgs.slice(msgs.map(m => m.role).lastIndexOf('user')), said = text(now[0].content);   // this turn: its order and the calls made for it
    const called = now.flatMap(m => m.tool_calls || []).map(c => c.function && c.function.name);
    const call = (name, args) => sse({ tool_calls: [{ index: 0, id: 'c' + called.length, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, 'tool_calls');
    for (const m of msgs) if (m.role === 'tool') toolResults.push(text(m.content));
    if (!/START_WORKER|RESUME_WORKER/.test(said)) return sse({ content: 'Lead: done.' }, 'stop');
    if (!called.includes('brief_proceed')) return call('brief_proceed', { objective: 'have Gemma ship the site', deliverable: 'the site is live', assumptions: ['Gemma is on the roster'] });
    const [tool, args] = /RESUME_WORKER/.test(said) ? ['team_resume', { id: workerId }] : ['team_dispatch', { workers: [{ agentId: 'helper', prompt: ORDER }], background: true }];
    if (!names.includes(tool) && called.length < 3) return call('tool_search', { query: 'resume a stopped background worker' });
    return called.includes(tool) ? sse({ content: 'Lead: done.' }, 'stop') : call(tool, args);
  });
});

(async () => {
  mock.listen(0, '127.0.0.1'); await once(mock, 'listening');
  const base = 'http://127.0.0.1:' + mock.address().port + '/api/v1';
  const env = {};
  for (const profile of Reg.listProviderProfiles({ public: false })) for (const name of [...(profile.keyEnv || []), ...(profile.baseUrlEnv || [])]) {
    env[name] = ''; env['STARNET_' + name] = ''; env['SKYNET_' + name] = '';
  }
  const both = (name, value) => { env['STARNET_' + name] = value; env['SKYNET_' + name] = value; };
  both('OPENROUTER_BASE', base); both('OPENROUTER_KEY', 'sk-or-v1-agy-interrupted-fixture'); both('DEFAULT_MODEL', 'test/model');
  both('CRON_ENABLED', '1'); both('CRON_TICK_MS', '300');
  for (const off of ['AUX_BUDGET', 'SKILL_REVIEW', 'SKILL_CURATOR', 'QUEST_REFRESH', 'REFLECT', 'EDGE_TTS']) both(off, '0');
  const fx = SidecarFixture.create({ prefix: 'agy-interrupted-', env });
  const didLog = path.join(fx.workspace, 'agy-did.log');
  fx.env.STARNET_AGY_BIN = FAKE;
  fx.env.FAKE_AGY_DID_LOG = didLog;
  const did = () => (fs.existsSync(didLog) ? fs.readFileSync(didLog, 'utf8') : '').split('\n').filter(Boolean).map(l => JSON.parse(l));
  const ran = () => did().filter(x => x.ran).map(x => x.ran);
  const asked = () => did().filter(x => x.asked).length;
  const until = async (test, ms, what) => {
    for (const end = Date.now() + ms; Date.now() < end; await delay(50)) { const v = await test(); if (v) return v; }
    throw new Error('timed out waiting for ' + what);
  };
  const post = body => fx.request('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const chat = (stream, words, more) => post(Object.assign({ provider: 'antigravity', model: 'gemini-4-neon-high', agentId: 'nova', isTask: true, reflect: false,
    streamId: stream, messages: [{ role: 'user', content: words }] }, more));
  // the Overseer's own turn: whatever crew action it asks leave for is allowed, as the person at the desk would
  const lead = async words => {
    let over = false;
    const turn = post({ provider: 'openrouter', model: 'test/model', agentId: 'agent', isTask: true, reflect: false, streamId: 's-lead', messages: [{ role: 'user', content: words }] }).then(r => r.text()).finally(() => { over = true; });
    for (; !over; await delay(100)) {
      const asks = await fx.json('GET', '/api/state/snapshot').then(r => r.body.prompts.filter(p => p.agentId === 'agent')).catch(() => []);
      for (const p of asks) await fx.json('POST', '/api/consent', { runId: p.runId, promptId: p.promptId, decision: 'once' }).catch(() => null);
    }
    return turn;
  };
  const workers = () => { try { return JSON.parse(fs.readFileSync(path.join(fx.workspace, 'subagents.json'), 'utf8')).records || []; } catch (_) { return []; } };
  const jobOf = async id => ((await fx.json('GET', '/api/cron')).body.jobs || []).find(j => j.id === id);
  const lineJob = async () => ((await fx.json('GET', '/api/line-jobs')).body.jobs || [])[0];
  try {
    await fx.start();
    const agy = (agentId, name) => ({ agentId, name, provider: 'antigravity', model: 'gemini-4-neon-high' });
    A.eq((await fx.json('POST', '/api/roster', { agents: [{ agentId: 'agent', name: 'Lead', provider: 'openrouter', model: 'test/model' }, agy('nova', 'Nova'), agy('cass', 'Cass'), agy('triage', 'Triage'), agy('helper', 'Gemma')], updatedAt: Date.now() })).status, 200, 'fixture: the crew is saved');
    const { plan } = await publishFloor(fx, lineStation({ agents: ['triage'] }), { label: 'Antigravity interrupted' });

    // ---- four jobs at work, each with both commands run, then the station dies under them ----
    const live = [chat('s-cut', ORDER, { turnId: 't' + 'a'.repeat(24) }).then(r => r.text()).catch(() => null)];
    const made = await fx.json('POST', '/api/cron', { name: 'Ship it', prompt: ORDER, schedule: 'in 1s', agentId: 'cass' });
    A.ok(made.body.job && made.body.job.id, 'fixture: a one-time schedule is saved: ' + JSON.stringify(made.body).slice(0, 200));
    live.push(fx.json('POST', '/api/routing/sample', { line: plan.lines[0].lineId, text: ORDER }).catch(() => null));
    live.push(lead('START_WORKER: have Gemma ship the site').catch(() => null));
    await until(() => ran().length === 8, 25000, 'all four jobs to run both commands').catch(e => { throw new Error(e.message + ': ' + JSON.stringify(did())); });
    const claimed = (await jobOf(made.body.job.id)).fireClaim;
    await delay(400);   // the last command's own result is on its way to the journal
    await fx.crash();
    await Promise.all(live);
    A.eq([ran().length, asked()], [8, 4], 'each job had run both commands when the station died, and had been asked once');
    workerId = (workers().find(w => w.agentId === 'helper') || {}).id || '';
    A.ok(!!workerId, 'the delegated worker is on record');
    // and one more cut-off run, of StarNet's own loop, by an agent that is on Antigravity now
    const journal = makeRunJournal({ dir: path.join(fx.workspace, '.run-journal') });
    journal.begin({ runId: 'moved-run-0001', agentId: 'nova', streamId: 's-moved', trigger: 'directive', surface: 'interactive', provider: 'openrouter', model: 'test/model', userTitle: ORDER, startedAt: Date.now() - 1000 });
    journal.checkpoint('moved-run-0001', { phase: 'initial', turn: 0, messages: [{ role: 'user', content: ORDER }] });

    fx.env.STARNET_CRON_MAX_RUN_MS = fx.env.SKYNET_CRON_MAX_RUN_MS = String(MAX_RUN_MS);
    await fx.start();
    // ---- 1. the message in COMMS ----
    const recoveries = async () => (await fx.json('GET', '/api/run-recoveries?streamId=s-cut&agentId=nova')).body.recoveries;
    let [row] = await recoveries();
    A.ok(!!row, 'the interrupted run is listed');
    // the page's automatic continuation, exactly as chat.js recoverSafeRun makes it whenever the station says it may
    if (row.canAutoContinue) {
      const id = 'test-auto-continue-1';
      const prepared = await fx.json('POST', '/api/run-recoveries/continue', { runId: row.runId, agentId: 'nova', recoveryToken: row.recoveryToken, continuationId: id, mode: 'automatic' });
      void chat('s-cut', ORDER, { recovery: { sourceRunId: row.runId, continuationId: id, continuationToken: prepared.body.continuationToken } }).then(r => r.text()).catch(() => null);
      await until(() => ran().length > 8, 10000, 'the second go').catch(() => null);
    }
    A.eq([row.status, row.canAutoContinue, row.canAskToContinue, row.canContinue, row.canResolve], ['closed', false, false, false, false], 'it is closed, and the station offers no way to carry it on');
    A.ok(/^Interrupted: StarNet stopped while Antigravity was working on this\. /.test(row.closedNote) && DONE.test(row.closedNote), 'the recovery list says what had already been done: ' + row.closedNote);
    for (const body of [{ mode: 'automatic' }, { mode: 'automatic', commanderAsked: true }, { mode: 'reviewed', confirmedSafeContinuation: true }]) {
      const refused = await fx.json('POST', '/api/run-recoveries/continue', Object.assign({ runId: row.runId, agentId: 'nova', recoveryToken: row.recoveryToken, continuationId: 'test-refused-1' }, body));
      A.eq(refused.status, 409, 'a continuation is refused at the route too: ' + JSON.stringify(body));
    }
    const transcript = async (agent, stream) => (await fx.json('GET', '/api/transcript?agent=' + agent + '&stream=' + stream)).body;
    const read = await transcript('nova', 's-cut'), last = read.turns[read.turns.length - 1];
    A.eq([last.sys, last.closed, last.content], [true, true, row.closedNote], 'the chat ends with the same words, marked as the person\'s to start again');
    A.eq(read.turns.filter(t => /was working on this/.test(text(t.content))).length, 1, 'once');
    // what the page then shows, by its own merge: over the chat it had open (its own "can't reach StarNet" row gives way) and over a reopened one
    const mine = read.turns.find(t => t.role === 'user'), directive = { role: 'user', content: mine.content, turnId: mine.turnId, sourceRunId: row.runId, ts: mine.ts };
    const lost = { role: 'assistant', content: '⚠ Can\'t reach StarNet\'s local service', error: true, turnId: mine.turnId, sourceRunId: row.runId, ts: Date.now() };
    for (const [how, local] of [['the chat left open', [directive, lost]], ['the chat reopened', [directive]]]) {
      let shown = local;
      for (let i = 0; i < 3; i++) shown = (await TurnMerge.reconcile(shown, { stream: 's-cut', turns: read.turns, identity: read.identity }, {})).rows;
      A.eq(shown.map(r => r.content), [mine.content, row.closedNote], how + ': the order, then the station\'s line, however often it is read');
    }
    const runs = (await fx.json('GET', '/api/runs?agent=nova&limit=20')).body.runs.filter(r => r.streamId === 's-cut');
    A.eq(runs.map(r => [r.runId, r.reason, r.recoveryStatus]), [[row.runId, 'interrupted', 'closed']], 'the run list has that one run, interrupted and closed');
    A.ok(/^Interrupted: StarNet stopped while Antigravity was working on this\. It was not started again\. Antigravity had already done: git push origin main/.test(runs[0].error), 'with the same words: ' + runs[0].error);

    // ---- 2. the one-time schedule: settled for good, on its own record ----
    const job = await until(async () => { const j = await jobOf(made.body.job.id); return j && j.lastRunId ? j : null; }, 8000, 'the schedule to be settled').catch(() => jobOf(made.body.job.id));
    A.eq([job.enabled, job.nextRunAt, job.lastReason, job.lastOutcome], [false, null, 'interrupted', 'interrupted'], 'the one-time schedule is settled as interrupted and waits for nothing');
    A.ok(DONE.test(job.lastError || ''), 'and says what had already been done: ' + job.lastError);

    // ---- 3. the workflow job ----
    const cut = await lineJob();
    A.eq([cut.status, cut.stop && cut.stop.code], ['interrupted', 'restart'], 'the workflow job is interrupted');
    A.ok(/^the station stopped while \S+ was working on this job\. /i.test(cut.error) && DONE.test(cut.error), 'and says what had already been done: ' + cut.error);

    // ---- 4. the delegated worker: the Overseer cannot have it done again by resuming it ----
    toolResults.length = 0;
    await lead('RESUME_WORKER: get Gemma going again');
    const told = toolResults.find(t => /outside agent/.test(t)) || '';
    A.ok(/cannot be resumed/.test(told) && DONE.test(told) && /let them decide/.test(told), 'the Overseer is told what had been done and that it is the person\'s call: ' + (told || JSON.stringify(toolResults)).slice(0, 700));
    const worker = workers().find(w => w.id === workerId);
    A.eq([worker.status, worker.generation || 1], ['stale', 1], 'the worker stays as it stopped');
    const thread = await transcript('helper', worker.streamId || worker.threadId || '');
    const cutLine = (thread.turns || []).filter(t => t.sys);
    A.eq([cutLine.length, DONE.test(text((cutLine[0] || {}).content)), !!(cutLine[0] || {}).closed], [1, true, false], 'its own thread says so too: ' + JSON.stringify(thread.turns || thread).slice(0, 500));

    // ---- 5. StarNet's own cut-off run: the page continues it with the agent as it is now, and Antigravity cannot pick a run up ----
    const movedRow = async () => (await fx.json('GET', '/api/run-recoveries?streamId=s-moved&agentId=nova')).body.recoveries[0];
    const moved = await movedRow();
    A.eq([moved.status, moved.canAutoContinue], ['resumable', true], 'fixture: StarNet can continue its own run');
    const ready = await fx.json('POST', '/api/run-recoveries/continue', { runId: moved.runId, agentId: 'nova', recoveryToken: moved.recoveryToken, continuationId: 'test-moved-1', mode: 'automatic' });
    const events = (await (await chat('s-moved', ORDER, { recovery: { sourceRunId: moved.runId, continuationId: 'test-moved-1', continuationToken: ready.body.continuationToken } })).text()).split('\n').filter(Boolean).map(l => JSON.parse(l));
    const no = events.find(e => e.name === 'agent.run.error');
    A.eq([no && no.payload.failureCode, no && no.payload.message], ['external_agent_only', 'This was cut off before it finished, and Antigravity cannot pick it up from where it stopped. Send it again if you still want it.'], 'the continuation is refused in plain words');
    A.eq((await movedRow() || {}).canAutoContinue || false, false, 'and is not tried again at the next load');

    // ---- the scheduler has had time to take the dead fire back ----
    await delay(Math.max(0, claimed + MAX_RUN_MS + 1500 - Date.now()));
    A.eq([ran().length, asked()], [8, 4], 'nothing ran twice: the station started none of the four again');
    // the lead's own last turn may still be closing on a busy machine: it has to end, not to have ended by this very moment
    const working = async () => { const snap = (await fx.json('GET', '/api/state/snapshot')).body; return JSON.stringify(snap.activeRuns || snap.runs || []); };
    await until(async () => await working() === '[]', 8000, 'the floor to go quiet').catch(() => {});
    A.eq(await working(), '[]', 'and nothing on the floor is still working');

    // ---- a second restart changes nothing ----
    await fx.restart();
    [row] = await recoveries();
    A.eq([row.status, row.canAutoContinue], ['closed', false], 'it stays closed');
    A.eq((await transcript('nova', 's-cut')).turns.filter(t => /was working on this/.test(text(t.content))).length, 1, 'the chat still says it once');
    A.eq([(await jobOf(made.body.job.id)).lastError, (await lineJob()).error], [job.lastError, cut.error], 'the schedule and the workflow job keep their words');

    // ---- the person decides: sending it again runs it, once ----
    const again = chat('s-cut', ORDER).then(r => r.text()).catch(() => null);
    await until(() => ran().length === 10, 15000, 'the person\'s own second go');
    await fx.crash();
    await again;
    A.eq([ran().slice(8), asked()], [RAN, 5], 'and it runs the once it was asked for');
  } catch (e) {
    console.error(fx.output().split('\n').slice(-25).join('\n'));
    throw e;
  } finally { await fx.dispose(); mock.close(); }
  A.report('agy-interrupted.http');
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
