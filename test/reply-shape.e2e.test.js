'use strict';
/* node test/reply-shape.e2e.test.js — THE REPLY SHAPE (2026-11-30), the request-level proof.

   A hermetic sidecar sends real requests to a recording model through the real /api/run (the desktop COMMS route):
     1. a task turn carries the [REPLY SHAPE] block exactly once, inside the system text;
     2. a conversational (non-task) turn carries it too: a quick question is where a report reads worst;
     3. an internal run (reason-only self-talk, verbatim system by contract) does not carry it.
   RED on the base (a41235372): no request carries [REPLY SHAPE]. The pure half is test/reply-shape.test.js. */
const A = require('./_assert.js');
const http = require('node:http');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const ReplyShape = require('../sidecar/reply-shape.js');

const HOST = '127.0.0.1';
const MARK = 'REPLY_SHAPE_PROBE';
const FLOOR = ['cabinet', 'dish', 'notebook', 'studio', 'workbench'].map(objectType => ({ objectType }));
const text = c => typeof c === 'string' ? c : (Array.isArray(c) ? c.map(p => (p && (p.text || '')) || '').join('') : '');
const leadingSystem = body => { const m = (body.messages || [])[0]; return m && m.role === 'system' ? text(m.content) : ''; };
const count = (hay, needle) => String(hay).split(needle).length - 1;

function startModel() {
  const seen = [];   // { system, tools }
  const server = http.createServer(async (req, res) => {
    let raw = ''; req.setEncoding('utf8'); for await (const c of req) raw += c;
    if (req.method === 'GET' || !raw) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'fixture-model', context_length: 200000 }] }));
    }
    let body = {}; try { body = JSON.parse(raw); } catch (_) { body = {}; }
    const system = leadingSystem(body);
    if (system.indexOf(MARK) >= 0) seen.push({ system, tools: Array.isArray(body.tools) ? body.tools.length : 0 });
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'Done.' } }] }) + '\n\n');
    res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 2, total_tokens: 102 } }) + '\n\n');
    res.write('data: [DONE]\n\n'); res.end();
  });
  return new Promise(r => server.listen(0, HOST, () => r({ server, seen, base: 'http://' + HOST + ':' + server.address().port + '/v1' })));
}

function hermeticEnv() {
  const env = {};
  for (const k of Object.keys(process.env)) {
    if (/^(OPENROUTER|ANTHROPIC|OPENAI|GEMINI|GOOGLE_API|XAI|GROQ|MISTRAL|DEEPSEEK|TOGETHER|FIREWORKS|PERPLEXITY|CEREBRAS|KIMI|ELEVENLABS|STARNET_|SKYNET_)/i.test(k)) env[k] = '';
  }
  return Object.assign(env, {
    SKYNET_FULL_ACCESS: '1', STARNET_FULL_ACCESS: '1', SKYNET_SKILL_REVIEW: '0', SKYNET_SKILL_CURATOR: '0', SKYNET_THREAD_MINE: '0',
    STARNET_LIVE_PRICES: '0', STARNET_CREDITS_URL: '', SKYNET_CREDITS_URL: '', STARNET_BUILD_DESCRIBE: 'v0.15.5-reply-shape'
  });
}

async function run(fixture, model, extra) {
  const response = await fixture.request('/api/run', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(Object.assign({
      provider: 'custom', baseUrl: model.base, key: 'fixture-key', model: 'fixture-model', agentId: 'agent',
      placed: FLOOR, stationPlaced: FLOOR, system: MARK + ': you are the lead.',
      messages: [{ role: 'user', content: 'did the line ship anything?' }]
    }, extra))
  });
  A.eq(response.status, 200, 'the real /api/run admitted the run');
  await response.text();   // drain the NDJSON stream to the run's end
}

(async () => {
  const model = await startModel();
  const fixture = SidecarFixture.create({ prefix: 'sk-reply-shape-', timeoutMs: 60000, env: hermeticEnv() });
  try {
    await fixture.start();

    let from = model.seen.length;
    await run(fixture, model, { isTask: true });
    const task = model.seen.slice(from);
    A.ok(task.length >= 1 && task[0].tools > 0, '1: the task turn reached the model with tools on the wire');
    A.eq(count(task[0] && task[0].system, ReplyShape.NOTE), 1, '1: a COMMS task turn carries the [REPLY SHAPE] block exactly once');
    A.ok(/when it is fully done, answer the Commander in the \[REPLY SHAPE\] form and name any files you saved\./.test(task[0] && task[0].system),
      '1: its [HARNESS] note closes on the [REPLY SHAPE] answer');
    A.ok(!/clear final report of what you found/.test(task[0] && task[0].system), '1: and no longer asks it for a final report');
    A.eq(count(task[0] && task[0].system, ReplyShape.VISUAL_NOTE), 1, '1: the desktop COMMS turn carries the [PICTURES] block once (it can draw)');

    from = model.seen.length;
    await run(fixture, model, { isTask: true, client: 'terminal' });
    const term = model.seen.slice(from);
    A.ok(term.length >= 1 && count(term[0].system, ReplyShape.NOTE) === 1, '4: a terminal CLI turn still gets the [REPLY SHAPE] block');
    A.eq(count(term[0] && term[0].system, '[PICTURES]'), 0, '4: but never [PICTURES] (the terminal would print raw HTML)');

    from = model.seen.length;
    await run(fixture, model, { isTask: false });
    const chat = model.seen.slice(from);
    A.ok(chat.length >= 1, '2: the conversational turn reached the model');
    A.eq(count(chat[0] && chat[0].system, ReplyShape.NOTE), 1, '2: a COMMS conversational turn carries it too');

    from = model.seen.length;
    await run(fixture, model, { isTask: false, internal: true });
    const internal = model.seen.slice(from);
    A.ok(internal.length >= 1, '3: the internal run reached the model');
    A.eq(count(internal[0] && internal[0].system, '[REPLY SHAPE]'), 0, '3: an internal run does not carry it (verbatim system)');
  } catch (e) {
    A.ok(false, 'unexpected: ' + (e && e.stack || e));
  } finally {
    await fixture.dispose();
    model.server.close();
  }
  A.report('reply-shape.e2e');
})();
