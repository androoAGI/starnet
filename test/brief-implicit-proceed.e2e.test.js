/* node test/brief-implicit-proceed.e2e.test.js — A CLEAR TASK STARTS WITHOUT A SETTLE (model-quality audit 2026-11-30).

   THE COST (live A/B on the Claude sign-in, 11-30): a model that went straight to its first write, with no brief call at
   all, had the write held by the Task Brief, settled the brief, and made the write again. One whole extra full-context
   request per task, for a brief no one had a question about.

   THE FIX UNDER TEST: behind STARNET_BRIEF_IMPLICIT_PROCEED (off by default), a call the brief would hold settles a brief
   that was never asked a question on the request's own words first (TaskBriefPolicy.clearToStart, index.js briefSettleFor).
   A batch that asks (brief_ask) is never settled for: the question still pauses the run before any write.

   Drives the REAL sidecar (/api/run, the real Task Brief store and gate, the real fs.write) against a scripted
   OpenAI-compatible model on loopback, once per switch position. No inference, no keys. The scripted model behaves the
   way the live one did: when its write comes back held, it sends [brief_proceed, write]. */
'use strict';

const A = require('./_assert.js');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');

const HOST = '127.0.0.1';
const MARK = 'BRIEF_IMPLICIT_PROCEED_LEAD';
const FLOOR = ['cabinet', 'dish', 'notebook', 'studio', 'workbench'].map(objectType => ({ objectType }));
const HELD = 'not run yet — waiting on the task brief';   // fork.js TaskIntent.GATE_HELD, the held-call stamp
const MAX_MAIN = 5;

const text = c => typeof c === 'string' ? c : (Array.isArray(c) ? c.map(p => (p && (p.text || '')) || '').join('') : '');
const stripNote = s => String(s || '').replace(/<run_context>[\s\S]*?<\/run_context>\s*/g, '');
const canon = (raw) => { try { return JSON.stringify(JSON.parse(raw || '{}')); } catch (_) { return String(raw || ''); } };
const sigOf = (name, argsRaw) => String(name) + ' ' + canon(argsRaw);
const sig = c => sigOf(c.name, JSON.stringify(c.args));

const BRIEF = { name: 'brief_proceed', args: { objective: 'save the note the Commander asked for', deliverable: 'the note file', assumptions: [] } };
const ASK = { name: 'brief_ask', args: { dimension: 'audience', question: 'Who will read this note?', options: ['the whole team', 'only me'], recommended: 'the whole team', reason: 'it decides how much context the note needs', discoverable: false } };
const write = file => ({ name: 'fs_write', args: { path: file, content: 'note\n' } });

const SCENARIOS = {
  // the live shape: the model writes first, with no brief call
  SCEN_SOLO: { words: 'Save a note to SOLO.txt', file: 'SOLO.txt', plan: [[write('SOLO.txt')]] },
  // the model chose to ask: the write listed with brief_ask is still held and the question still pauses the run
  SCEN_ASKHOLD: { words: 'Save a note to ASKHOLD.txt', file: 'ASKHOLD.txt', plan: [[write('ASKHOLD.txt'), ASK]] }
};

function startModel() {
  const seen = {};   // arm:scen -> { main, held, replies }
  const server = http.createServer(async (req, res) => {
    let raw = ''; req.setEncoding('utf8'); for await (const c of req) raw += c;
    if (req.method === 'GET' || !raw) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'fixture-model', context_length: 200000 }] }));
    }
    let body = {}; try { body = JSON.parse(raw); } catch (_) { body = {}; }
    const msgs = Array.isArray(body.messages) ? body.messages : [];
    const sys = msgs.filter(m => m.role === 'system').map(m => text(m.content)).join('\n');
    const tools = Array.isArray(body.tools) ? body.tools : [];
    let dirIdx = -1, scen = '', arm = '';
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].role !== 'user') continue;
      const mm = stripNote(text(msgs[i].content)).match(/\b(SCEN_[A-Z]+)\b.*\b(ARM_[A-Z]+)\b/);
      if (mm) { dirIdx = i; scen = mm[1]; arm = mm[2]; break; }
    }
    const main = sys.indexOf(MARK) >= 0 && tools.length > 0 && dirIdx >= 0 && !!SCENARIOS[scen];
    let out = null, reply = 'NONE';
    if (main) {
      const key = arm + ':' + scen;
      const rec = seen[key] || (seen[key] = { main: 0, held: 0, replies: [] });
      rec.main++;
      const after = msgs.slice(dirIdx + 1);
      const results = new Map();
      for (const m of after) if (m.role === 'tool') results.set(m.tool_call_id, text(m.content));
      const done = new Set();
      let held = 0;
      for (const m of after) {
        if (m.role !== 'assistant' || !Array.isArray(m.tool_calls)) continue;
        for (const tc of m.tool_calls) {
          const r = results.get(tc.id);
          if (r != null && !/^ERROR/.test(r)) done.add(sigOf(tc.function.name, tc.function.arguments));
          if (r != null && /^ERROR: Task Brief gate/.test(r)) held++;
        }
      }
      rec.held = Math.max(rec.held, held);
      const step = SCENARIOS[scen].plan.find(s => s.some(c => !done.has(sig(c))));
      if (step && rec.main < MAX_MAIN) {
        out = step.filter(c => !done.has(sig(c)));
        // told to settle first: it does what the held result says (brief_proceed first, then the same call)
        if (held > 0 && !done.has(sig(BRIEF))) out = [BRIEF].concat(out);
      } else reply = 'Done: ' + scen + ' complete.';
      rec.replies.push(out ? out.map(c => c.name).join('+') : 'text');
    }
    const promptTok = Math.ceil(raw.length / 4);
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    if (out) {
      const n = (seen[arm + ':' + scen] || {}).main || 0;
      const tcs = out.map((c, k) => ({ index: k, id: 'call_' + arm + '_' + scen + '_' + n + '_' + k, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } }));
      res.write('data: ' + JSON.stringify({ choices: [{ delta: { tool_calls: tcs } }] }) + '\n\n');
      res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }], usage: { prompt_tokens: promptTok, completion_tokens: 30, total_tokens: promptTok + 30 } }) + '\n\n');
    } else {
      res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: reply } }] }) + '\n\n');
      res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: promptTok, completion_tokens: 8, total_tokens: promptTok + 8 } }) + '\n\n');
    }
    res.write('data: [DONE]\n\n'); res.end();
  });
  return new Promise(r => server.listen(0, HOST, () => r({ server, seen, base: 'http://' + HOST + ':' + server.address().port + '/v1' })));
}

function hermeticEnv(on) {
  const env = {};
  for (const k of Object.keys(process.env)) {
    if (/^(OPENROUTER|ANTHROPIC|OPENAI|GEMINI|GOOGLE_API|XAI|GROQ|MISTRAL|DEEPSEEK|TOGETHER|FIREWORKS|PERPLEXITY|CEREBRAS|KIMI|ELEVENLABS|STARNET_|SKYNET_)/i.test(k)) env[k] = '';
  }
  Object.assign(env, {
    SKYNET_FULL_ACCESS: '1', STARNET_FULL_ACCESS: '1', SKYNET_SKILL_REVIEW: '0', SKYNET_SKILL_CURATOR: '0', SKYNET_THREAD_MINE: '0',
    STARNET_LIVE_PRICES: '0', STARNET_CREDITS_URL: '', SKYNET_CREDITS_URL: '', STARNET_BUILD_DESCRIBE: 'v0.15.0-brief-implicit-proceed',
    SKYNET_CONSENT_TIMEOUT_MS: '8000', STARNET_CONSENT_TIMEOUT_MS: '8000'
  });
  if (on) env.STARNET_BRIEF_IMPLICIT_PROCEED = '1'; else { delete env.STARNET_BRIEF_IMPLICIT_PROCEED; delete env.SKYNET_BRIEF_IMPLICIT_PROCEED; }
  return env;
}

function findFile(root, name, depth) {
  if (depth < 0) return '';
  let entries = [];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch (_) { return ''; }
  for (const e of entries) {
    const p = path.join(root, e.name);
    if (e.isFile() && e.name === name) return p;
    if (e.isDirectory()) { const hit = findFile(p, name, depth - 1); if (hit) return hit; }
  }
  return '';
}

async function drive(fixture, model, arm, scen) {
  const sc = SCENARIOS[scen];
  const response = await fixture.request('/api/run', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      provider: 'custom', baseUrl: model.base, key: 'fixture-key', model: 'fixture-model', agentId: 'agent',
      streamId: 'brief-implicit-' + arm.toLowerCase() + '-' + scen.toLowerCase(), isTask: true, placed: FLOOR, stationPlaced: FLOOR,
      system: MARK + ': you are the lead.', messages: [{ role: 'user', content: sc.words + ' (' + scen + ' ' + arm + ')' }]
    })
  });
  A.eq(response.status, 200, arm + ' ' + scen + ': the real /api/run admitted the task');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buf = '', runId = '';
  const events = [];
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
      if (!line) continue;
      let ev; try { ev = JSON.parse(line); } catch (_) { continue; }
      events.push(ev);
      if (ev.name === 'agent.run.start') runId = ev.payload.runId;
      if (ev.name === 'permission.prompt' && ev.payload && ev.payload.tool === 'brief.ask') {
        await fixture.json('POST', '/api/consent', { runId, promptId: ev.payload.promptId, decision: 'deny' });
      }
    }
  }
  const rec = model.seen[arm + ':' + scen] || { main: 0, held: 0, replies: [] };
  const visible = events.filter(e => e.name === 'agent.tool_result' && e.payload);
  const end = (events.filter(e => e.name === 'agent.run.end').pop() || {}).payload || {};
  const r = { rec, events, end, settled: events.filter(e => e.name === 'taskbrief.settled').length, heldEvents: visible.filter(e => e.payload.summary === HELD).length, written: findFile(fixture.workspace, sc.file, 4) };
  console.log('[brief-implicit-proceed] ' + arm + ' ' + scen + ': main=' + rec.main + ' held=' + rec.held + ' heldChips=' + r.heldEvents
    + ' settled=' + r.settled + ' written=' + (r.written ? 'yes' : 'no') + ' end=' + end.reason + ' replies=' + rec.replies.join(' | '));
  return r;
}

async function arm(model, on, fn) {
  const fixture = SidecarFixture.create({ prefix: 'sk-brief-implicit-' + (on ? 'on' : 'off') + '-', timeoutMs: 60000, env: hermeticEnv(on) });
  try { await fixture.start(); await fn(fixture); } finally { await fixture.dispose(); }
}

(async () => {
  const model = await startModel();
  try {
    // ---- OFF (the default): the gate as it was. The write is held, the model settles and writes again: 3 main calls. ----
    await arm(model, false, async (fixture) => {
      const r = await drive(fixture, model, 'ARM_OFF', 'SCEN_SOLO');
      A.eq(r.end.reason, 'done', 'off solo: the run finishes');
      A.eq(r.rec.main, 3, 'off solo: write, held, [brief_proceed, write], answer = 3 main calls (the cost this fixes)');
      A.eq(r.rec.held, 1, 'off solo: the first write was held');
      A.eq(r.heldEvents, 1, 'off solo: one "not run yet" chip');
      A.eq(r.settled, 1, 'off solo: the model\'s brief_proceed drew its read card');
      A.ok(!!r.written, 'off solo: the write ran on the retry');
      const q = await drive(fixture, model, 'ARM_OFF', 'SCEN_ASKHOLD');
      A.eq(q.heldEvents, 1, 'off askhold: the write listed with brief_ask is held');
      A.ok(!q.written, 'off askhold: and never ran');
    });

    // ---- ON: the request is the brief. The first write runs: 2 main calls, nothing held, no read card. ----
    await arm(model, true, async (fixture) => {
      const r = await drive(fixture, model, 'ARM_ON', 'SCEN_SOLO');
      A.eq(r.end.reason, 'done', 'on solo: the run finishes');
      A.eq(r.rec.main, 2, 'on solo: write, answer = 2 main calls (one full-context request saved)');
      A.eq(r.rec.held, 0, 'on solo: nothing was held');
      A.eq(r.heldEvents, 0, 'on solo: no "not run yet" chip');
      A.eq(r.settled, 0, 'on solo: no read card (the settle has no model read to show)');
      A.ok(!!r.written && fs.readFileSync(r.written, 'utf8') === 'note\n', 'on solo: the write ran in the first response: ' + (r.written || 'no file'));
      // a model that chose to ask still pauses before any write
      const q = await drive(fixture, model, 'ARM_ON', 'SCEN_ASKHOLD');
      A.eq(q.rec.main, 1, 'on askhold: the question ends the run in its first response');
      A.eq(q.heldEvents, 1, 'on askhold: the write listed with brief_ask is still held');
      A.ok(!q.written, 'on askhold: and never ran: ' + (q.written || 'no file'));
      A.eq(q.settled, 0, 'on askhold: nothing settled ahead of the question');
    });
  } finally {
    model.server.close();
  }
  A.report('brief-implicit-proceed.e2e');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
