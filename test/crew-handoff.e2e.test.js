/* node test/crew-handoff.e2e.test.js — A LEAD HANDING WORK ACROSS ITS CREW, through the REAL sidecar (GitHub #185, #189 B7, crew
   hand-off lane 2026-11-30; test:http, child-process boot, zero spend).

   The reports: "work a worker finishes lands in its private workspace, and the next stage can't read it". Measured on trunk
   a41235372 before this lane, with this very script:
     · the lead (no workspace folder of its own yet) could not read its worker's file in the SAME run: path trust realpathed the
       caller's missing folder and threw "possibly a dangling symlink" before the grant was asked;
     · a worker dispatched in a LATER team_dispatch, told the exact path, was refused ("inside another agent workspace");
     · the lead's NEXT message could not read it either (the grant died with the run), nor anything a background worker saved.

   Asserted here, all ASK mode, no Full Access:
     TURN 1  writer saves brief.md → its row names the lead's DELIVERED copy (artifacts[].local), which holds the same bytes;
             the lead reads the original in-run; a designer dispatched LATER with the path in its brief is handed the file — its
             opening note names its own copy, and it reads the original, reads its copy and lists handoff/; writing into the
             writer's workspace stays refused; a worker whose listed `files` cannot be handed is NOT STARTED and its row says why;
             a BACKGROUND scout's file is delivered to the lead after the lead's run ended.
     TURN 2  the lead's next message: the original path is refused WITH the copy it holds named; the copy reads; so does the
             scout's.
     TURN 3  the lead hands on a file from OUTSIDE every workspace (the owner's own folder; reading it asks the owner once):
             the designer receives its own proven copy under handoff/lead/_files/<folder>/ and reads it (before this, such a
             file got a one-run read grant only and no copy). */
'use strict';
const A = require('./_assert.js');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');

const HOST = '127.0.0.1';
const WRITER = 'CREW_HANDOFF_WRITER_MARK', DESIGNER = 'CREW_HANDOFF_DESIGNER_MARK', SCOUT = 'CREW_HANDOFF_SCOUT_MARK';
const BRIEF = 'WRITER_BRIEF_42: three launch angles.';
const SCOUTED = 'SCOUT_NOTES_7: two competitors.';
let WS = '';   // the fixture's workspaces root, REAL path (the station names files by their real path)

function sse(res, delta, finishReason) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.write('data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n');
  res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: finishReason || 'stop' }], usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } }) + '\n\n');
  res.end('data: [DONE]\n\n');
}
const call = (id, name, args) => ({ tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
const textOf = m => typeof m.content === 'string' ? m.content : JSON.stringify(m.content);
const systemOf = body => (body.messages || []).filter(m => m && m.role === 'system').map(textOf).join('\n');
const userOf = body => (body.messages || []).filter(m => m && m.role === 'user').map(textOf).join('\n');
const original = () => path.join(WS, 'writer', 'brief.md');
const leadCopy = () => path.join(WS, 'lead', 'handoff', 'writer', 'brief.md');
const designerCopy = () => path.join(WS, 'designer', 'handoff', 'writer', 'brief.md');
const scoutCopy = () => path.join(WS, 'lead', 'handoff', 'scout', 'scout.md');
// TURN 3: a file from OUTSIDE every workspace (the owner's own folder, as a Downloads file would be)
const NOTES = 'OUTSIDE_NOTES_9: the owner\'s own notes.';
let OUTSIDE_FILE = '';
const outsideCopy = () => {
  const folder = path.dirname(fs.realpathSync(OUTSIDE_FILE));
  const h = require('node:crypto').createHash('sha256').update(path.sep === '\\' ? folder.toLowerCase() : folder).digest('hex').slice(0, 8);
  return path.join(WS, 'designer', 'handoff', 'lead', '_files', h, path.basename(OUTSIDE_FILE));
};

function startProvider() {
  const requests = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', d => { raw += d; });
    req.on('end', () => {
      if (!req.url.includes('/chat/completions')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(req.url.includes('/models')
          ? { data: [{ id: 'test/model', context_length: 100000, supported_parameters: ['tools'], pricing: { prompt: '0', completion: '0' } }] }
          : { data: {} }));
      }
      let body = {}; try { body = JSON.parse(raw); } catch (_) {}
      requests.push({ body });
      const msgs = body.messages || [];
      let lu = -1; msgs.forEach((m, i) => { if (m && m.role === 'user') lu = i; });
      const n = msgs.slice(lu + 1).filter(m => m && m.role === 'tool').length;   // tool results since the newest user turn
      const lastUser = lu >= 0 ? textOf(msgs[lu]) : '';
      const sys = systemOf(body);
      if (sys.includes(WRITER)) {
        if (n === 0) return sse(res, call('w_write', 'fs_write', { path: 'brief.md', content: BRIEF }), 'tool_calls');
        return sse(res, { content: 'Saved the brief as brief.md.' });
      }
      if (sys.includes(SCOUT)) {
        if (n === 0) return sse(res, call('s_write', 'fs_write', { path: 'scout.md', content: SCOUTED }), 'tool_calls');
        return sse(res, { content: 'Scouted.' });
      }
      if (sys.includes(DESIGNER) && lastUser.includes('TURN3_DESIGN')) {
        if (n === 0) return sse(res, call('d3_copy', 'fs_read', { path: outsideCopy() }), 'tool_calls');
        return sse(res, { content: 'Designed from the notes.' });
      }
      if (sys.includes(DESIGNER)) {
        if (n === 0) return sse(res, call('d_read', 'fs_read', { path: original() }), 'tool_calls');
        if (n === 1) return sse(res, call('d_copy', 'fs_read', { path: designerCopy() }), 'tool_calls');
        if (n === 2) return sse(res, call('d_list', 'fs_list', { path: '.' }), 'tool_calls');
        if (n === 3) return sse(res, call('d_write', 'fs_write', { path: original(), content: 'designer edit' }), 'tool_calls');
        return sse(res, { content: 'Designed from the brief.' });
      }
      if (lastUser.includes('TURN3')) {
        if (n === 0) return sse(res, call('l3_read', 'fs_read', { path: OUTSIDE_FILE }), 'tool_calls');
        if (n === 1) return sse(res, call('l3_brief', 'brief_proceed', { objective: 'a design from the owner\'s notes', deliverable: 'a design', assumptions: ['the designer does the work'] }), 'tool_calls');
        if (n === 2) return sse(res, call('l3_d', 'team_dispatch', { workers: [{ agentId: 'designer', prompt: 'TURN3_DESIGN: design from the notes I hand you.', files: [OUTSIDE_FILE] }] }), 'tool_calls');
        return sse(res, { content: 'Turn three finished.' });
      }
      if (lastUser.includes('TURN2')) {
        if (n === 0) return sse(res, call('l2_orig', 'fs_read', { path: original() }), 'tool_calls');
        if (n === 1) return sse(res, call('l2_copy', 'fs_read', { path: leadCopy() }), 'tool_calls');
        if (n === 2) return sse(res, call('l2_scout', 'fs_read', { path: scoutCopy() }), 'tool_calls');
        return sse(res, { content: 'Turn two finished.' });
      }
      if (n === 0) return sse(res, call('l_brief', 'brief_proceed', { objective: 'a brief, then a design from it', deliverable: 'a design', assumptions: ['the crew does the work'] }), 'tool_calls');
      if (n === 1) return sse(res, call('l_d1', 'team_dispatch', { workers: [{ agentId: 'writer', prompt: 'Write the launch brief and save it as brief.md.' }] }), 'tool_calls');
      if (n === 2) return sse(res, call('l_read', 'fs_read', { path: original() }), 'tool_calls');
      if (n === 3) return sse(res, call('l_d2', 'team_dispatch', { workers: [{ agentId: 'designer', prompt: 'Read the brief at ' + original() + ' and design from it.' }] }), 'tool_calls');
      if (n === 4) return sse(res, call('l_d3', 'team_dispatch', { workers: [{ agentId: 'designer', prompt: 'Design from the missing file.', files: [path.join(WS, 'writer', 'missing.md')] }] }), 'tool_calls');
      if (n === 5) return sse(res, call('l_bg', 'team_dispatch', { background: true, workers: [{ agentId: 'scout', prompt: 'Scout two competitors and save scout.md.' }] }), 'tool_calls');
      return sse(res, { content: 'Finished.' });
    });
  });
  return new Promise(resolve => server.listen(0, HOST, () => resolve({ server, requests, baseUrl: 'http://' + HOST + ':' + server.address().port + '/api/v1' })));
}
function toolResultFor(requests, callId) {
  for (const r of requests) for (const m of (r.body.messages || [])) {
    if (m && m.role === 'tool' && m.tool_call_id === callId) return textOf(m);
  }
  return '';
}
const rowsOf = text => { try { const j = JSON.parse(text); return Array.isArray(j) ? j : []; } catch (_) { return []; } };

(async () => {
  const provider = await startProvider();
  const fixture = SidecarFixture.create({ prefix: 'crew-handoff-', timeoutMs: 20000, env: {
    STARNET_OPENROUTER_KEY: '', SKYNET_OPENROUTER_KEY: '', OPENROUTER_KEY: '', OPENROUTER_API_KEY: '',
    STARNET_CREDITS_URL: '', SKYNET_CREDITS_URL: '', STARNET_CREDITS_TOKEN: '', SKYNET_CREDITS_TOKEN: '', STARNET_CLOUD_URL: '',
    SKYNET_FULL_ACCESS: '', SKYNET_AUX_BUDGET: '0', ANTHROPIC_BASE_URL: '',
    STARNET_OPENROUTER_BASE: provider.baseUrl, SKYNET_OPENROUTER_BASE: provider.baseUrl
  } });
  WS = fs.realpathSync(fixture.workspace);
  const ownerDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'crew-handoff-owner-'));
  OUTSIDE_FILE = path.join(fs.realpathSync(ownerDir), 'notes.md');
  fs.writeFileSync(OUTSIDE_FILE, NOTES);
  try {
    // ASK mode everywhere; the Commander's standing grants for delegating and for saving files. No Full Access.
    fs.writeFileSync(path.join(fixture.workspace, 'permissions.allow.json'), JSON.stringify({ version: 1, allow: ['orchestrator:execute', 'cabinet:write'], meta: {} }), 'utf8');
    await fixture.start();
    const roster = await fixture.json('POST', '/api/roster', { updatedAt: 100, agents: [
      { agentId: 'lead', name: 'Lead', system: 'You lead the crew.', provider: 'openrouter', model: 'test/model', approvalMode: 'ask' },
      { agentId: 'writer', name: 'Writer', system: WRITER + ' You write.', provider: 'openrouter', model: 'test/model', approvalMode: 'ask' },
      { agentId: 'designer', name: 'Designer', system: DESIGNER + ' You design.', provider: 'openrouter', model: 'test/model', approvalMode: 'ask' },
      { agentId: 'scout', name: 'Scout', system: SCOUT + ' You scout.', provider: 'openrouter', model: 'test/model', approvalMode: 'ask' }
    ] });
    A.eq(roster.status, 200, 'the roster accepts a lead and three crew, all ASK');
    // approve: the owner clicks Approve once on every card (turn 3 only; turns 1 and 2 must ask nothing)
    const run = async (text, approve) => {
      const r = await fixture.request('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        provider: 'openrouter', model: 'test/model', key: 'fixture-openrouter-key', agentId: 'lead', isTask: true,
        streamId: 'crew-handoff', placed: ['workbench', 'studio', 'cabinet'], messages: [{ role: 'user', content: text }] }) });
      const reader = r.body.getReader(), dec = new TextDecoder(), events = [], prompts = [];
      let buf = '', runId = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
          let ev = null; try { ev = line ? JSON.parse(line) : null; } catch (_) {}
          if (!ev) continue;
          events.push(ev);
          if (ev.name === 'agent.run.start' && !runId) runId = ev.payload.runId;
          if (ev.name === 'permission.prompt') {
            prompts.push(ev.payload);
            if (approve) await fixture.json('POST', '/api/consent', { runId: ev.payload.runId || runId, promptId: ev.payload.promptId, decision: 'once' });
          }
        }
      }
      return { status: r.status, end: events.filter(e => e.name === 'agent.run.end').pop(), prompts };
    };
    A.ok(!fs.existsSync(path.join(WS, 'lead')), 'the lead starts with NO workspace folder of its own (the measured failure)');

    // ================= TURN 1 =================
    const t1 = await run('Have the Writer write a brief, then the Designer design from it.');
    A.ok(t1.status === 200 && t1.end && t1.end.payload && t1.end.payload.reason === 'done', 'turn one finishes');

    const w = rowsOf(toolResultFor(provider.requests, 'l_d1'))[0] || {};
    const art = (w.artifacts || [])[0] || {};
    A.eq(art.abs, original(), 'the writer\'s row names where it saved brief.md');
    A.eq(art.local, leadCopy(), 'and the lead\'s DELIVERED copy (artifacts[].local): ' + JSON.stringify(art));
    A.eq(fs.existsSync(leadCopy()) && fs.readFileSync(leadCopy(), 'utf8'), BRIEF, 'the copy is in the lead\'s own workspace with the same bytes');
    A.eq(toolResultFor(provider.requests, 'l_read').trim(), BRIEF, 'the lead (no folder of its own when it asked) reads the original in its run');

    const dz = rowsOf(toolResultFor(provider.requests, 'l_d2'))[0] || {};
    A.ok(dz.reason === 'done' && Array.isArray(dz.handedIn) && dz.handedIn.indexOf(original()) >= 0, 'the LATER designer was handed the file its brief names: ' + JSON.stringify(dz).slice(0, 400));
    const designerFirst = provider.requests.find(q => systemOf(q.body).includes(DESIGNER));
    const opening = designerFirst ? userOf(designerFirst.body) : '';
    A.ok(/\[HANDED FILES/.test(opening) && opening.indexOf(original() + '  →  ' + designerCopy()) >= 0, 'its opening note names its own copy: ' + opening.slice(opening.indexOf('[HANDED'), opening.indexOf('[HANDED') + 400));
    A.eq(toolResultFor(provider.requests, 'd_read').trim(), BRIEF, 'it reads the original path its brief named');
    A.eq(toolResultFor(provider.requests, 'd_copy').trim(), BRIEF, 'and its own copy');
    A.ok(/handoff/.test(toolResultFor(provider.requests, 'd_list')), 'its workspace lists handoff/ (any tool reaches the copy)');
    A.ok(/inside another agent workspace/.test(toolResultFor(provider.requests, 'd_write')), 'writing into the writer\'s workspace stays refused');
    A.eq(fs.readFileSync(original(), 'utf8'), BRIEF, 'the writer\'s file is untouched');

    const d3 = rowsOf(toolResultFor(provider.requests, 'l_d3'))[0] || {};
    A.ok(d3.reason === 'error' && /NOT STARTED/.test(d3.result || '') && /missing\.md \(.+\)/.test(d3.result || ''),'a worker whose listed file cannot be handed is NOT STARTED, and its row says why: ' + JSON.stringify(d3).slice(0, 400));
    A.eq(provider.requests.filter(q => systemOf(q.body).includes(DESIGNER) && /missing file/.test(userOf(q.body))).length, 0, '...and no model call was made for it');

    // the BACKGROUND scout outlives the lead's run: its file still reaches the lead
    let waited = 0;
    while (!fs.existsSync(scoutCopy()) && waited < 30000) { await new Promise(r => setTimeout(r, 250)); waited += 250; }
    A.eq(fs.existsSync(scoutCopy()) && fs.readFileSync(scoutCopy(), 'utf8'), SCOUTED, 'a background worker\'s file is delivered to the lead after the lead\'s run ended');

    // ================= TURN 2: the lead's next message =================
    const t2 = await run('TURN2: read the brief the Writer saved earlier, and the scout notes.');
    A.ok(t2.status === 200 && t2.end && t2.end.payload && t2.end.payload.reason === 'done', 'turn two finishes');
    const orig2 = toolResultFor(provider.requests, 'l2_orig');
    A.ok(/inside another agent workspace/.test(orig2) && orig2.indexOf('you hold the copy that was handed to you at ' + leadCopy()) >= 0, 'next turn the original is refused WITH the copy the lead holds named: ' + orig2.slice(0, 400));
    A.eq(toolResultFor(provider.requests, 'l2_copy').trim(), BRIEF, 'and the lead\'s copy reads');
    A.eq(toolResultFor(provider.requests, 'l2_scout').trim(), SCOUTED, 'so does the background scout\'s');

    // ================= TURN 3: the lead hands on a file from OUTSIDE every workspace =================
    A.eq([t1.prompts.length, t2.prompts.length], [0, 0], 'turns one and two asked the owner nothing');
    const t3 = await run('TURN3: hand my notes at ' + OUTSIDE_FILE + ' to the Designer.', true);
    A.ok(t3.status === 200 && t3.end && t3.end.payload && t3.end.payload.reason === 'done', 'turn three finishes');
    A.ok(t3.prompts.length >= 1, 'the lead\'s read of a folder outside the station asked the owner first (ASK mode): ' + JSON.stringify(t3.prompts.map(p => p.tool)));
    A.eq(toolResultFor(provider.requests, 'l3_read').trim(), NOTES, 'the lead reads the owner\'s file (the message named it)');
    const d3r = rowsOf(toolResultFor(provider.requests, 'l3_d'))[0] || {};
    A.ok(d3r.reason === 'done' && Array.isArray(d3r.handedIn) && d3r.handedIn.indexOf(OUTSIDE_FILE) >= 0, 'the designer was handed the outside file: ' + toolResultFor(provider.requests, 'l3_d').slice(0, 600));
    const d3First = provider.requests.find(q => systemOf(q.body).includes(DESIGNER) && userOf(q.body).includes('TURN3_DESIGN'));
    const open3 = d3First ? userOf(d3First.body) : '';
    A.ok(open3.indexOf(OUTSIDE_FILE + '  →  ' + outsideCopy()) >= 0, 'its opening note names its own copy under handoff/lead/_files/: ' + open3.slice(open3.indexOf('[HANDED'), open3.indexOf('[HANDED') + 400));
    A.eq(fs.existsSync(outsideCopy()) && fs.readFileSync(outsideCopy(), 'utf8'), NOTES, 'the copy is in the designer\'s own workspace with the same bytes');
    A.eq(toolResultFor(provider.requests, 'd3_copy').trim(), NOTES, 'and the designer reads it');
  } finally {
    await fixture.dispose();
    provider.server.closeAllConnections(); await new Promise(r => provider.server.close(r));
    try { fs.rmSync(ownerDir, { recursive: true, force: true }); } catch (_) {}
  }
  A.report('crew-handoff.e2e.test');
})().catch(e => { console.log('FAIL: crew-handoff.e2e.test threw — ' + (e && e.stack || e)); process.exit(1); });
