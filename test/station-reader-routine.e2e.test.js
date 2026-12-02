/* node test/station-reader-routine.e2e.test.js — GH #204: a SCHEDULED routine reads the station, with no page open.

   The report: a scheduled watch could not discover task.list, station.status, routine.list, session.list or session.peek,
   and "completed successfully" over a partial snapshot. Boots the real sidecar (ASK posture, no Full Access, scheduler
   armed, NO station page attached) against a fake model, seeds the station save over the API, and lets the clock fire
   routines. Proves, off what the model was actually sent and handed back:
     A. a scheduled fire is offered task.list, routine.list, session.list and loop.list (station.status deferred), and never
        session.peek, station.settings or any write; it finds the seeded card "Renew passport" in the SAVED station (no
        page: the answer names that source), reads the session list and the status, and reads an EMPTY loop store as empty;
     B. with the loops file unreadable (restarted over a torn file), the same watch still finds the card and is told the loop
        store is UNAVAILABLE (unknown, never "no loops"), where A read the healthy store as empty: empty is told apart from
        unavailable. (A save that cannot be read holds the saved floor, which fires no routine at all: the reader's own
        UNAVAILABLE answer for the save is proven in test/station-reader.test.js);
     C. with TASK DELEGATION off, the next fire is offered none of the five, and the request differs from A's only by
        them: the byte delta of the reader on a routine's request, measured here and printed. */
'use strict';

const A = require('./_assert.js');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const Save = require('../frontend/app/save.js');
const { emptyFloor } = require('./helpers/saved-floor.js');

const HOST = '127.0.0.1';
const READS = ['task.list', 'routine.list', 'session.list', 'loop.list'];
const wire = n => n.replace(/\./g, '_');
function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

function sse(res, chunks, finishReason) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  for (const delta of chunks) res.write('data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n');
  res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: finishReason || 'stop' }], usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } }) + '\n\n');
  res.end('data: [DONE]\n\n');
}

// The model: a run whose user turn carries WATCH_ reads the station (one round of five calls), then reports.
async function startModel() {
  const requests = [];
  const server = http.createServer((req, res) => {
    if (req.url.includes('/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'test/model', context_length: 64000, supported_parameters: ['tools'], pricing: { prompt: '0', completion: '0' } }] }));
    }
    if (!req.url.includes('/chat/completions')) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{}'); }
    let raw = '';
    req.on('data', d => { raw += d; });
    req.on('end', () => {
      let body = {}; try { body = JSON.parse(raw); } catch (_) {}
      requests.push({ raw, body });
      const users = JSON.stringify((body.messages || []).filter(m => m && m.role === 'user'));
      const toolDone = (body.messages || []).some(m => m && m.role === 'tool');
      const offered = new Set((body.tools || []).map(t => t && t.function && t.function.name));
      if (/WATCH_[AB]/.test(users) && !toolDone) {
        // the four on the wire, plus station.status (granted, deferred: dispatchable by name)
        const calls = READS.filter(n => offered.has(wire(n))).concat(['station.status']).map((n, i) => ({ index: i, id: 'c_' + wire(n), type: 'function', function: { name: wire(n), arguments: '{}' } }));
        return sse(res, [{ tool_calls: calls }], 'tool_calls');
      }
      return sse(res, [{ content: toolDone ? 'Watch report sent.' : 'Nothing to read.' }]);
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, HOST, resolve); });
  return { requests, base: 'http://' + HOST + ':' + server.address().port + '/api/v1', close: () => new Promise(r => { server.closeAllConnections && server.closeAllConnections(); server.close(r); }) };
}

(async () => {
  const model = await startModel();
  const sidecar = SidecarFixture.create({
    prefix: 'starnet-station-reader-204-', timeoutMs: 30000,
    env: {
      SKYNET_OPENROUTER_BASE: model.base, STARNET_OPENROUTER_BASE: model.base,
      SKYNET_OPENROUTER_KEY: 'sk-or-v1-station-reader-fake', STARNET_OPENROUTER_KEY: 'sk-or-v1-station-reader-fake',
      SKYNET_DEFAULT_MODEL: 'test/model', SKYNET_AUX_BUDGET: '0',
      SKYNET_FULL_ACCESS: '', STARNET_FULL_ACCESS: '',
      STARNET_CRON_TICK_MS: '400', SKYNET_CRON_TICK_MS: '400'
    }
  });
  // arm the scheduler before boot, so the clock really fires the routines
  fs.writeFileSync(path.join(sidecar.workspace, 'cron.armed.json'), JSON.stringify({ version: 1, armed: true }), 'utf8');
  try {
    await sidecar.start();
    const perms = await sidecar.json('GET', '/api/permissions');
    A.ok(perms.body && perms.body.masterBypass === false && perms.body.envFullAccess === false, 'the station is in the default ASK posture (no Full Access)');

    // ---- the seeded station: a task card, a chat session, the General home; no loops at all ----
    const now = Date.now();
    const saved = await sidecar.json('POST', '/api/save', { schema: 'starnet.save', version: Save.CURRENT, updatedAt: now, _saveRevision: 0, _saveClient: 'station-reader-204',
      agent: { id: 'agent', name: 'NOVA', createdAt: now - 1000 }, agents: [], activeId: 'ws_research', generalId: 'general', station: emptyFloor(),
      workstreams: [
        { id: 'general', title: null, agentId: 'agent', kind: 'chat', history: [], createdAt: now - 900, lastActiveAt: now - 900 },
        { id: 'ws_research', title: 'Research', agentId: 'agent', kind: 'chat', history: [], createdAt: now - 800, lastActiveAt: now - 800 },
        { id: 'ws_card', title: 'Renew passport', agentId: 'agent', kind: 'task', lane: 'todo', history: [], createdAt: now - 700, lastActiveAt: now - 700 }
      ] });
    A.ok(saved.status === 200 && saved.body && saved.body.ok, 'the station save lands: ' + JSON.stringify(saved.body).slice(0, 200));

    // one scheduled fire: create an "in 1s" routine and wait for the model's report turn of its run
    async function fire(name, marker) {
      const before = model.requests.length;
      const r = await sidecar.json('POST', '/api/cron', { name, prompt: marker + ' read the station: what waits on the Commander?', schedule: 'in 1s', agentId: 'agent', model: 'test/model', provider: 'openrouter' });
      A.eq(r.status, 200, name + ': routine created' + (r.body && r.body.error ? ' (' + r.body.error + ')' : ''));
      A.ok(!r.body.duplicate, name + ': a new routine, not a near-name duplicate the mint gate handed back');
      const id = (r.body.job || r.body).id;
      let job = null;
      for (let i = 0; i < 240; i++) {   // up to ~60s: gates run many sidecars at once
        await sleep(250);
        const list = (await sidecar.json('GET', '/api/cron')).body.jobs || [];
        job = list.find(j => j.id === id) || null;
        const mine = model.requests.slice(before).filter(q => JSON.stringify(q.body.messages || []).indexOf(marker) >= 0);
        const reported = mine.some(q => (q.body.messages || []).some(m => m.role === 'tool')) || (mine.length && !/WATCH_[AB]/.test(marker));
        if (reported && (!job || job.lastStatus)) break;
      }
      A.ok(!job || job.lastStatus === 'ok', name + ': the scheduled fire completed (' + JSON.stringify(job && { lastStatus: job.lastStatus, lastError: job.lastError }) + ')');
      const mine = model.requests.slice(before).filter(q => JSON.stringify(q.body.messages || []).indexOf(marker) >= 0);
      A.ok(mine.length >= 1, name + ': the clock fired it and the model was asked');
      const first = mine[0];
      // the model's report turn: the request that carries the tool results back (a later aux call may quote the prompt without them)
      const answered = mine.filter(q => (q.body.messages || []).some(m => m && m.role === 'tool'));
      const last = answered.length ? answered[answered.length - 1] : mine[mine.length - 1];
      const results = {};
      for (const m of (last.body.messages || [])) if (m && m.role === 'tool') results[String(m.tool_call_id || '').replace(/^c_/, '')] = typeof m.content === 'string' ? m.content : JSON.stringify(m.content);
      return { first, last, results, tools: (first.body.tools || []).map(t => t.function.name) };
    }

    /* ---- A. the scheduled watch reads the saved station ---- */
    const a = await fire('Morning watch', 'WATCH_A');
    for (const n of READS) A.ok(a.tools.indexOf(wire(n)) >= 0, 'A: ' + n + ' is on the scheduled run\'s wire');
    A.ok(a.tools.indexOf('station_status') < 0, 'A: station.status is granted but deferred (as the lead\'s), so not in the schema list');
    for (const n of ['session.peek', 'station.settings', 'team.dispatch', 'task.create', 'task.manage', 'session.create', 'session.focus', 'routine.create', 'routine.manage', 'loop.create', 'station.layout', 'team.config']) {
      A.ok(a.tools.indexOf(wire(n)) < 0, 'A: ' + n + ' is never offered to a scheduled run');
    }
    const board = a.results.task_list || '';
    A.ok(/Renew passport/.test(board), 'A: task.list finds the seeded card (got: ' + board.slice(0, 200) + ')');
    const boardJson = JSON.parse(board);
    A.eq(boardJson.count, 1, 'A: exactly the one card, the chat sessions are not cards');
    A.ok(/saved station/.test(boardJson.source) && /no open StarNet page is needed/.test(boardJson.source), 'A: read from the saved station, with no page attached');
    const sess = JSON.parse(a.results.session_list || '{}');
    A.ok((sess.sessions || []).some(s => s.title === 'Research' && s.lastFocused === true), 'A: session.list reads the sessions, the last focused one marked');
    const stat = a.results.station_status || '';
    A.ok(/"workstreams"/.test(stat) && !/^REFUSED|^UNAVAILABLE/.test(stat), 'A: station.status answers from the station (got: ' + stat.slice(0, 160) + ')');
    const loopsA = JSON.parse(a.results.loop_list || '{}');
    A.ok(Array.isArray(loopsA.loops) && loopsA.loops.length === 0 && loopsA.listUnavailable === undefined, 'A: the empty loop store reads EMPTY (no loops, no unavailable flag)');
    A.ok(/"jobs"/.test(a.results.routine_list || '') && !/listUnavailable/.test(a.results.routine_list || ''), 'A: routine.list reads the routines (a healthy store, no unavailable flag)');

    /* ---- B. an INACCESSIBLE source: the loops file cannot be read; told apart from A's empty loop store ----
       (a save that cannot be read holds the saved floor, and a held floor fires no routine at all, before any spend:
       the reader's own UNAVAILABLE answer for the save is proven in test/station-reader.test.js) */
    await sidecar.stop();
    const loopsFile = path.join(sidecar.workspace, 'loops.json');
    fs.writeFileSync(loopsFile, '{"torn":', 'utf8');
    try { fs.unlinkSync(loopsFile + '.bak'); } catch (_) {}
    await sidecar.start();
    const b = await fire('Inbox sweep', 'WATCH_B');
    const boardB = JSON.parse(b.results.task_list || '{}');
    A.ok(boardB.count === 1 && /Renew passport/.test(JSON.stringify(boardB.tasks)), 'B: the same watch still finds the card on the readable save (got: ' + String(b.results.task_list).slice(0, 160) + ')');
    const loopsB = JSON.parse(b.results.loop_list || '{}');
    A.ok(typeof loopsB.listUnavailable === 'string' && /unknown, never as empty/.test(loopsB.listUnavailable), 'B: the unreadable loop store is reported UNAVAILABLE (unknown), not as no loops (got: ' + String(b.results.loop_list).slice(0, 240) + ')');
    A.ok(loopsA.listUnavailable === undefined && loopsB.listUnavailable !== undefined, 'B: the empty store (A) and the unreadable one (B) read differently to the model: empty is told apart from unavailable');
    A.ok(!/REFUSED|UNAVAILABLE/.test(b.results.session_list || '') && !/^UNAVAILABLE/.test(b.results.station_status || ''), 'B: the readable sources around it are unaffected');

    /* ---- C. TASK DELEGATION off: none of the five; the byte delta of the reader ---- */
    const off = await sidecar.json('POST', '/api/toolsets/orchestrator', { enabled: false });
    A.eq(off.status, 200, 'C: TASK DELEGATION switched off');
    const c = await fire('Evening digest', 'WATCH_C');
    for (const n of READS.concat(['station.status'])) A.ok(c.tools.indexOf(wire(n)) < 0, 'C: ' + n + ' is gone with TASK DELEGATION off');
    const extra = a.tools.filter(n => c.tools.indexOf(n) < 0).sort();
    A.eq(extra, READS.map(wire).sort(), 'C: the reader adds exactly its four schemas to a routine\'s tool list, nothing else');
    A.eq(c.tools.filter(n => a.tools.indexOf(n) < 0), [], 'C: and takes nothing away');
    const toolBytes = q => JSON.stringify(q.body.tools || []).length;
    const sysBytes = q => JSON.stringify((q.body.messages || []).filter(m => m.role === 'system')).length;
    const schemaDelta = toolBytes(a.first) - toolBytes(c.first);
    // the system delta is only the tool-name lines (the listed tools and the deferred list name the reader's tools); nothing else moves
    const sysA = String(((a.first.body.messages || [])[0] || {}).content || ''), sysC = String(((c.first.body.messages || [])[0] || {}).content || '');
    const unname = t => t.replace(/, (session_list|task_list|routine_list|loop_list|station_status)\b/g, '').replace(/You have \d+ more granted tools/, 'You have N more granted tools');
    A.ok(sysA !== sysC && unname(sysA) === unname(sysC), 'C: the system prompt differs only by the reader tools\' names in its tool lines');
    const sysDelta = sysBytes(a.first) - sysBytes(c.first);
    console.log('BYTE DELTA (routine run, first request, reader on - off): tools ' + schemaDelta + ' B, system ' + sysDelta + ' B, whole body ' + (a.first.raw.length - c.first.raw.length) + ' B');
    A.ok(schemaDelta > 0 && schemaDelta < 4000, 'C: the four schemas cost ' + schemaDelta + ' bytes of a routine\'s request');
  } catch (error) {
    error.message += '\nSidecar output (tail):\n' + sidecar.output().slice(-6000);
    throw error;
  } finally {
    await sidecar.dispose();
    await model.close();
  }
  A.report('station-reader-routine.e2e.test');
})().catch(error => { console.error(error.stack || error); process.exit(1); });
