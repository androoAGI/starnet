/* test/helpers/probe-rig.js — a scripted model and run helpers for booted-station tests (not a test; nothing here boots a station).

   The station itself is always booted by the project's own fixture, test/helpers/desk-station.js `station(ws, env, mode)`:
   a child process of sidecar/index.js on a temp workspace and a free port, with its own app-data profile. This file adds:

     probeModel(name, plans)   a fake OpenAI-compatible model (name: one model id, or several it answers to; each request
                               it got is kept in .seen with the model id the station asked for). The run's user text names a plan, `PROBE[KEY]`, and the model
                               makes that plan's tool calls one after another, then says "done". plans[KEY] is
                               { brief?: true, calls: [{ name, args }] }. Each call's id is `p_<KEY>_<i>_<attempt>`, so a
                               test finds the result of call i by its id, in the run's events or in what the model was told.
                               A call the Task Brief gate held is made again after brief_proceed.
     watchedRun(st, o)         one watched POST /api/run (the window key), every approval card answered o.decision ('deny'
                               unless said). -> { status, events, prompts, runId }
     runNow(st, id, tok)       POST /api/cron/run: an unattended fire of a routine. -> { status, events, raw }
     told(model, id, from?)    the tool result text the model was handed for call id (the first copy at or after request
                               index `from`), or null
     model.notOffered          [{ key, i, name, at }]: planned calls made although the request did not offer that tool
     resultOf(events, id)      the agent.tool_result event of call id in a run's events, or null */
'use strict';
const http = require('http');
const { HOST } = require('./desk-station.js');

const textOf = c => typeof c === 'string' ? c : JSON.stringify(c == null ? '' : c);

function probeModel(name, plans) {
  const seen = [];
  const finished = new Set();   // the plan keys whose every call got a result (the model answered "done KEY")
  const sse = (res, delta, fin) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    res.write('data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n');
    res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: fin }], usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } }) + '\n\n');
    res.end('data: [DONE]\n\n');
  };
  /* WHICH REQUESTS ARE THE RUN. After a run the station makes calls of its own that replay the run's prompt (a tool-less
     reflection, a skill-maintenance worker with four skill tools): found the hard way, a plan call made to one of those came
     back "unknown tool" under the same call id. So a plan is followed only on a WORK request, one that offers a file tool
     or the terminal. On a work request a planned tool that is NOT offered is still called (the model insists, so the test
     gets the station's own words for the refusal) and is listed in .notOffered. */
  const notOffered = [];
  const decide = (b, at) => {
    const msgs = b.messages || [];
    let key = '';
    for (const m of msgs) if (m && m.role === 'user') { const re = /PROBE\[([A-Z0-9_]+)\]/g; let x; const t = textOf(m.content); while ((x = re.exec(t))) key = x[1]; }
    const plan = key && plans[key];
    if (!plan) return { text: 'nothing to do' };
    const offered = new Set((Array.isArray(b.tools) ? b.tools : []).map(t => t && t.function && t.function.name).filter(Boolean));
    if (!['fs_read', 'fs_write', 'shell_exec'].some(n => offered.has(n))) return { text: 'noted' };
    const results = new Map();
    for (const m of msgs) if (m && m.role === 'tool') results.set(String(m.tool_call_id), textOf(m.content));
    const briefId = 'brief_' + key;
    const brief = { id: briefId, name: 'brief_proceed', args: { objective: 'do exactly what was asked', deliverable: 'the tool result', assumptions: ['none'] } };
    const canBrief = offered.has('brief_proceed');
    if (plan.brief && canBrief && !results.has(briefId)) return brief;
    const calls = plan.calls || [];
    for (let i = 0; i < calls.length; i++) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const id = 'p_' + key + '_' + i + '_' + attempt;
        if (!results.has(id)) {
          if (!offered.has(calls[i].name)) notOffered.push({ key, i, name: calls[i].name, at });
          return { id, name: calls[i].name, args: calls[i].args };
        }
        if (/Task Brief gate/.test(results.get(id))) { if (canBrief && !results.has(briefId)) return brief; continue; }
        break;
      }
    }
    return { text: 'done ' + key };
  };
  const srv = http.createServer((req, res) => {
    if (req.url.includes('/models')) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ data: [].concat(name).map(id => ({ id, context_length: 8000, supported_parameters: ['tools'], pricing: { prompt: '0', completion: '0' } })) })); }
    if (!req.url.includes('/chat/completions')) { res.writeHead(404); return res.end(); }
    let raw = ''; req.on('data', d => { raw += d; }); req.on('end', () => {
      let b = {}; try { b = JSON.parse(raw); } catch (_) { b = {}; }
      seen.push(b);
      const step = decide(b, seen.length - 1);
      if (!step.name && /^done /.test(step.text || '')) finished.add(step.text.slice(5));
      if (step.name) return sse(res, { tool_calls: [{ index: 0, id: step.id, type: 'function', function: { name: step.name, arguments: JSON.stringify(step.args || {}) } }] }, 'tool_calls');
      return sse(res, { content: step.text || 'done' }, 'stop');
    });
  });
  return new Promise(r => srv.listen(0, HOST, () => r({ srv, seen, finished, notOffered, base: 'http://' + HOST + ':' + srv.address().port + '/v1', close: () => new Promise(c => srv.close(() => c())) })));
}

// the tool result text the model was handed for call id, or null when it never saw one. The FIRST copy at or after request
// index `from` (0 unless said): a result is replayed unchanged on the run's later requests, and a routine fired again
// reuses its call ids, so a test that fires one twice passes the request count it noted before the fire.
function told(model, id, from) {
  for (const b of model.seen.slice(from || 0)) for (const m of (b.messages || [])) if (m && m.role === 'tool' && String(m.tool_call_id) === id) return textOf(m.content);
  return null;
}
// did the model ever make call id (an assistant turn carrying it came back in a later request)?
function made(model, id) {
  return model.seen.some(b => (b.messages || []).some(m => m && m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.some(tc => tc && String(tc.id) === id)));
}

const lines = body => String(textOf(body)).split('\n').map(s => s.trim()).filter(Boolean).map(s => { try { return JSON.parse(s); } catch (_) { return null; } }).filter(Boolean);
const resultOf = (events, id) => events.find(e => e && e.name === 'agent.tool_result' && e.payload && e.payload.callId === id) || null;

async function watchedRun(st, o) {
  const tok = o.token || st.API;
  const H = { 'Content-Type': 'application/json', 'X-StarNet-Token': tok, Origin: st.B };
  const res = await fetch(st.B + '/api/run', { method: 'POST', headers: H, body: JSON.stringify(Object.assign({
    key: 'sk-or-v1-test-fake', provider: 'openrouter', model: 'test/model', agentId: o.agentId,
    streamId: 'probe-' + o.key + '-' + Date.now(), isTask: true, placed: [],
    messages: [{ role: 'user', content: (o.text || 'Probe.') + ' PROBE[' + o.key + ']' }]
  }, o.body || {})) });
  const events = [], prompts = [];
  if (res.status !== 200) return { status: res.status, events, prompts, runId: '', error: await res.text() };
  let buf = '', runId = '';
  for await (const chunk of res.body) {
    buf += Buffer.from(chunk).toString();
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
      if (!line) continue;
      let ev; try { ev = JSON.parse(line); } catch (_) { continue; }
      events.push(ev);
      if (ev.name === 'agent.run.start' && !runId) runId = ev.payload.runId;
      if (ev.name === 'permission.prompt') {
        prompts.push(ev.payload);
        await fetch(st.B + '/api/consent', { method: 'POST', headers: H, body: JSON.stringify({ runId, promptId: ev.payload.promptId, decision: o.decision || 'deny' }) });
      }
    }
  }
  return { status: 200, events, prompts, runId };
}

async function runNow(st, id, tok) {
  const r = await st.call(tok || st.API, 'POST', '/api/cron/run', { id });
  return { status: r.status, events: lines(r.body), raw: r.body };
}

// one line per approval card, short enough to print
const cardWords = prompts => prompts.map(p => JSON.stringify({ tool: p.tool, kind: p.kind, scope: p.scope, title: p.title, path: p.path, root: p.root, danger: p.danger })).join(' | ');

module.exports = { probeModel, told, made, lines, resultOf, watchedRun, runNow, cardWords, textOf };
