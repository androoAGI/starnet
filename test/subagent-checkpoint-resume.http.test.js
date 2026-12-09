'use strict';
/* node test/subagent-checkpoint-resume.http.test.js — a crashed background worker continues from its journal checkpoint, on a
   real sidecar (subagent-crash-resume).

   Before boot each fixture workspace is seeded with what a station killed mid-worker leaves behind: subagents.json holding a
   background worker that was `running` (load() marks it stale), and that worker run's journal (its lead run named, its brief, one
   read it made and the read's durable result). A synthetic provider plays the lead (team_subagents, then team_resume) and the
   worker. Proves:
     ON (STARNET_WORKER_CHECKPOINT_RESUME=1)
       1. one owner: the recovery listing names the worker run's lead run and offers it for neither automatic continuation nor
          the ask-again question; the continue route refuses an automatic continuation of it (409)
       2. the resumed worker's request IS the checkpoint: its read and the read's result replayed, the automatic-recovery note,
          the brief once (no fresh opening message)
       3. the worker record settles done with resumedFrom 'checkpoint'; the source journal is no longer offered as recoverable
     OFF (default)
       4. the page's listing is as before (the worker run is offered for automatic continuation), and the same station restarts the worker from its brief (no replayed read, no recovery note) and the record carries no
          resumedFrom — the old behavior, unchanged */
const A = require('./_assert.js');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { makeRunJournal } = require('../sidecar/run-journal.js');

const BRIEF = 'WORKER_FIXTURE_BRIEF: write the four-section habitat report';
const NOTES = 'SECTION_NOTES: forest and scrub sections drafted';
const SUB = 'sub-fixture-0001', SRC = 'worker-src-run-0001', LEAD_OLD = 'lead-old-run-0001';
const LEAD_WORDS = 'Check on the researcher and resume it if it stopped.';
const text = c => typeof c === 'string' ? c : (Array.isArray(c) ? c.map(p => (p && p.text) || '').join('') : '');

function startProvider() {
  const lead = [], worker = [];
  const server = http.createServer((req, res) => {
    let raw = ''; req.on('data', d => { raw += d; }); req.on('end', () => {
      if (!req.url.includes('/chat/completions')) { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ data: [{ id: 'crew-fixture', context_length: 128000, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] }] })); }
      let body = {}; try { body = JSON.parse(raw); } catch (_) {}
      const msgs = body.messages || [];
      const sse = chunks => { res.writeHead(200, { 'Content-Type': 'text/event-stream' }); for (const c of chunks) res.write('data: ' + JSON.stringify(c) + '\n\n'); res.end('data: [DONE]\n\n'); };
      const say = words => sse([{ choices: [{ delta: { content: words } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 } }]);
      const call = (id, name, args) => sse([{ choices: [{ delta: { tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] },
        { choices: [{ delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 } }]);
      // the lead is the run that carries the Commander's words; every other request is the worker (its brief also rides the lead's
      // team_subagents result, so the brief alone cannot tell them apart)
      if (!msgs.some(m => m.role === 'user' && text(m.content).includes(LEAD_WORDS))) { worker.push(body); return say('Report finished: all four sections written.'); }
      lead.push(body);
      const names = (body.tools || []).map(t => t.function && t.function.name);
      const results = msgs.filter(m => m.role === 'tool').length;
      // team_resume is deferred until a crew tool is searched for (toolsearch): find it, inspect the workers, then resume
      if (!names.includes('team_resume')) return call('lead-s' + results, 'tool_search', { query: 'resume a stopped background worker' });
      if (!msgs.some(m => m.role === 'assistant' && (m.tool_calls || []).some(c => c.function && c.function.name === 'team_subagents'))) return call('lead-c1', 'team_subagents', {});
      if (!msgs.some(m => m.role === 'assistant' && (m.tool_calls || []).some(c => c.function && c.function.name === 'team_resume'))) return call('lead-c2', 'team_resume', { id: SUB });
      return say('The researcher is back at work.');
    });
  });
  return { server, lead, worker };
}

function seed(workspace) {
  const now = Date.now();
  fs.mkdirSync(workspace, { recursive: true });
  fs.writeFileSync(path.join(workspace, 'subagents.json'), JSON.stringify({ records: [{
    id: SUB, leadId: 'agent', agentId: 'researcher', runId: SRC, parentRunId: LEAD_OLD, status: 'running', prompt: BRIEF, context: '',
    generation: 1, attempts: 0, startedAt: now - 60000, updatedAt: now - 30000, events: []
  }] }), 'utf8');
  const journal = makeRunJournal({ dir: path.join(workspace, '.run-journal') });
  journal.begin({ runId: SRC, agentId: 'researcher', parentRunId: LEAD_OLD, delegatedBy: 'agent', trigger: 'directive', surface: 'autonomous', model: 'crew-fixture', userTitle: BRIEF, startedAt: now - 60000 });
  journal.checkpoint(SRC, { phase: 'initial', turn: 0, messages: [{ role: 'system', content: 'Worker fixture system' }, { role: 'user', content: BRIEF }] });
  journal.checkpoint(SRC, { phase: 'assistant', turn: 1, messages: [{ role: 'assistant', content: '', tool_calls: [{ id: 'read-1', type: 'function', function: { name: 'fs_read', arguments: '{"path":"notes.txt"}' } }] }] });
  journal.toolIntent(SRC, { callId: 'read-1', name: 'fs.read', argsRaw: '{"path":"notes.txt"}', mutating: false, boundaryModel: 'prepared-dispatch-v1' });
  journal.toolDispatch(SRC, { callId: 'read-1', name: 'fs.read', mutating: false });
  journal.toolResult(SRC, { callId: 'read-1', ok: true, content: NOTES });
}

async function station(on) {
  const p = startProvider();
  p.server.listen(0, '127.0.0.1'); await once(p.server, 'listening');
  const base = 'http://127.0.0.1:' + p.server.address().port;
  const env = {
    SKYNET_OPENROUTER_BASE: base, STARNET_OPENROUTER_BASE: base, SKYNET_OPENROUTER_KEY: 'synthetic-resume-key', STARNET_OPENROUTER_KEY: 'synthetic-resume-key',
    SKYNET_DEFAULT_MODEL: 'crew-fixture', STARNET_DEFAULT_MODEL: 'crew-fixture',
    SKYNET_CRON_ENABLED: '0', STARNET_CRON_ENABLED: '0', SKYNET_EDGE_TTS: '0', SKYNET_REFLECT: '0', SKYNET_SKILL_REVIEW: '0', SKYNET_AUX_BUDGET: '0'
  };
  if (on) env.STARNET_WORKER_CHECKPOINT_RESUME = '1';
  const fx = SidecarFixture.create({ prefix: 'subagent-ckpt-' + (on ? 'on-' : 'off-'), timeoutMs: 30000, env });
  seed(fx.workspace);
  await fx.start();
  A.eq((await fx.json('POST', '/api/roster', { agents: [{ agentId: 'agent', name: 'Lead', provider: 'openrouter', model: 'crew-fixture' }, { agentId: 'researcher', name: 'Ada', provider: 'openrouter', model: 'crew-fixture' }] })).status, 200, 'fixture: crew roster saved');
  return { fx, p, base };
}

async function leadResumes(s) {
  const r = await s.fx.request('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
    agentId: 'agent', model: 'crew-fixture', provider: 'openrouter', key: 'synthetic-resume-key', baseUrl: s.base, isTask: true, placed: [],
    messages: [{ role: 'user', content: LEAD_WORDS }] }) });
  const events = (await r.text()).trim().split('\n').filter(Boolean).map(x => { try { return JSON.parse(x); } catch (_) { return null; } }).filter(Boolean);
  const resumed = events.find(e => e.name === 'agent.tool_result' && /team[._]resume/.test(String((e.payload && (e.payload.name || e.payload.tool)) || '')));
  A.ok(s.p.lead.some(b => (b.messages || []).some(m => m.role === 'assistant' && (m.tool_calls || []).some(c => c.function && c.function.name === 'team_resume'))), 'fixture: the lead called team_resume (' + s.p.lead.length + ' lead requests)');
  return { events, resumed };
}

async function settledRecord(fx) {
  for (let i = 0; i < 100; i++) {
    let rec = null;
    try { rec = (JSON.parse(fs.readFileSync(path.join(fx.workspace, 'subagents.json'), 'utf8')).records || []).find(r => r.id === SUB); } catch (_) {}
    if (rec && rec.status !== 'stale' && rec.status !== 'running' && rec.status !== 'queued') return rec;
    await new Promise(res => setTimeout(res, 100));
  }
  return null;
}

(async () => {
  // ---------------- ON ----------------
  let s = null;
  try {
    s = await station(true);
    // 1. one owner
    const before = (((await s.fx.json('GET', '/api/run-recoveries')).body || {}).recoveries || []).find(x => x.runId === SRC);
    A.ok(before, 'fixture: the worker run is listed after the restart');
    A.eq(before && before.parentRunId, LEAD_OLD, 'the listing names the worker run\'s lead run');
    A.eq(before && [before.canAutoContinue, before.canAskToContinue], [false, false], 'a worker run is offered for neither automatic continuation nor the ask-again question');
    const refused = await s.fx.json('POST', '/api/run-recoveries/continue', { runId: SRC, agentId: 'researcher', recoveryToken: before && before.recoveryToken, continuationId: 'page-cont-0001', mode: 'automatic' });
    A.eq(refused.status, 409, 'the continue route refuses an automatic continuation of a worker run');
    A.ok(refused.body && refused.body.workerRun === true, 'and says it is a worker\'s run');

    // 2. the lead resumes it: the worker's request is the checkpoint
    await leadResumes(s);
    const rec = await settledRecord(s.fx);
    A.ok(s.p.worker.length >= 1, 'the resumed worker reached the provider');
    const w = s.p.worker[0] || { messages: [] };
    const all = w.messages.map(m => text(m.content)).join('\n');
    A.ok(w.messages.some(m => m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.some(c => c.id === 'read-1')), 'the interrupted run\'s read is replayed (its tool call)');
    A.ok(w.messages.some(m => m.role === 'tool' && text(m.content).includes('SECTION_NOTES')), 'with its durable result: the read is not paid for again');
    A.ok(/automatic_recovery/.test(all), 'the automatic-recovery note rides the request');
    A.eq(w.messages.filter(m => m.role === 'user' && text(m.content).includes('WORKER_FIXTURE_BRIEF')).length, 1, 'the brief appears once: no fresh opening message');
    // 3. the record and the source journal
    A.eq(rec && rec.status, 'done', 'the worker settles done');
    A.eq(rec && rec.resumedFrom, 'checkpoint', 'its record says it continued from its checkpoint');
    let after = null;
    for (let i = 0; i < 30; i++) {
      after = (((await s.fx.json('GET', '/api/run-recoveries')).body || {}).recoveries || []).find(x => x.runId === SRC) || null;
      if (!after || after.operationalState !== 'recovering') break;
      await new Promise(res => setTimeout(res, 100));
    }
    A.ok(!after || ['completed'].includes(after.operationalState), 'the source journal is settled (' + (after ? after.operationalState : 'retired') + '), not offered again');
  } catch (e) {
    A.ok(false, 'ON threw: ' + ((e && e.stack) || e));
  } finally {
    if (s) { try { await s.fx.dispose(); } catch (_) {} s.p.server.close(); }
  }

  // ---------------- OFF (default) ----------------
  s = null;
  try {
    s = await station(false);
    const listed = (((await s.fx.json('GET', '/api/run-recoveries')).body || {}).recoveries || []).find(x => x.runId === SRC);
    A.eq(listed && listed.canAutoContinue, true, 'OFF: the page keeps the worker run as trunk did (the one-owner rule rides the switch)');
    await leadResumes(s);
    const rec = await settledRecord(s.fx);
    A.ok(s.p.worker.length >= 1, 'OFF: the resumed worker reached the provider');
    const w = s.p.worker[0] || { messages: [] };
    A.ok(!w.messages.some(m => m.role === 'tool' && text(m.content).includes('SECTION_NOTES')), 'OFF: nothing is replayed, the worker restarts from its brief');
    A.ok(!/automatic_recovery/.test(w.messages.map(m => text(m.content)).join('\n')), 'OFF: no recovery note');
    A.eq(rec && rec.status, 'done', 'OFF: the worker settles done');
    A.ok(rec && !('resumedFrom' in rec), 'OFF: the record carries no resumedFrom');
  } catch (e) {
    A.ok(false, 'OFF threw: ' + ((e && e.stack) || e));
  } finally {
    if (s) { try { await s.fx.dispose(); } catch (_) {} s.p.server.close(); }
  }
  A.report('subagent-checkpoint-resume.http');
})();
