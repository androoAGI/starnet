/* node test/e2e.github-workflow-403.test.js — the GitHub connector's 403 truth through a REAL sidecar (fix plan 0.15.5).

   Fake GitHub only (test/fixtures/github-workflow-preload.cjs: the sign-in grants `repo,read:org`, writes under
   .github/workflows/ are refused) and a fake model that calls one connector tool per run. Proves, on the wire the model
   actually reads (the `tool` message of the next model request):
   - three refused workflow writes (transport HTTP 403) leave the GitHub connector UP — never "connector unreachable";
   - with a pasted token (scope not knowable) the 403 carries StarNet's CONDITIONAL workflow-permission note;
   - after the GitHub sign-in (stored grant scope `repo,read:org`) the note is DEFINITE, and on an MCP tool error it sits
     AFTER the untrusted fence's END marker;
   - a write to any other path carries no note. */
'use strict';
const http = require('node:http');
const path = require('node:path');
const A = require('./_assert.js');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { FENCE_END } = require('../sidecar/tools/fence.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const HOST = '127.0.0.1';

// the fake model: the user's message is `CALL <tool> <json args>`; it calls that connector tool once, then answers
function startModel() {
  const toolMessages = [];
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      if (req.url.indexOf('/models') >= 0) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'test/model', context_length: 8000, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] }] }));
        return;
      }
      if (req.url.indexOf('/chat/completions') < 0) { res.writeHead(404); res.end(); return; }
      let body = '';
      req.on('data', d => { body += d; });
      req.on('end', () => {
        let parsed = {}; try { parsed = JSON.parse(body); } catch (_) {}
        const msgs = parsed.messages || [];
        const toolMsg = msgs.filter(m => m && m.role === 'tool').pop();
        const user = String((msgs.filter(m => m && m.role === 'user').pop() || {}).content || '');
        const m = /CALL (\w+) (\{.*\})/.exec(typeof user === 'string' ? user : JSON.stringify(user));
        const names = (parsed.tools || []).map(t => t && t.function && t.function.name).filter(Boolean);
        const target = m && names.find(n => n.endsWith('__' + m[1]));
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        const send = o => res.write('data: ' + JSON.stringify(o) + '\n\n');
        if (!toolMsg && target) {
          send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'gh_call', type: 'function', function: { name: target, arguments: m[2] } }] } }] });
          send({ choices: [{ finish_reason: 'tool_calls', delta: {} }], usage: { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12 } });
        } else {
          if (toolMsg) toolMessages.push(typeof toolMsg.content === 'string' ? toolMsg.content : JSON.stringify(toolMsg.content));
          send({ choices: [{ delta: { content: toolMsg ? 'tool answered' : 'no tool offered: ' + names.filter(n => /github/.test(n)).join(',') } }] });
          send({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12 } });
        }
        res.write('data: [DONE]\n\n'); res.end();
      });
    });
    server.listen(0, HOST, () => resolve({ server, toolMessages, base: 'http://' + HOST + ':' + server.address().port + '/api/v1' }));
  });
}

(async () => {
  const model = await startModel();
  const preload = path.join(__dirname, 'fixtures/github-workflow-preload.cjs').replace(/\\/g, '/');
  const fixture = SidecarFixture.create({ prefix: 'starnet-github-403-', timeoutMs: 30000, env: {
    NODE_OPTIONS: '--require=' + preload, STARNET_FULL_ACCESS: '1',
    STARNET_OPENROUTER_BASE: model.base, SKYNET_OPENROUTER_BASE: model.base,
    STARNET_OPENROUTER_KEY: 'sk-or-v1-gh-fake', SKYNET_OPENROUTER_KEY: 'sk-or-v1-gh-fake',
    STARNET_DEFAULT_MODEL: 'test/model', SKYNET_DEFAULT_MODEL: 'test/model' } });
  try {
    await fixture.start();
    const status = async () => ((await fixture.json('GET', '/api/connectors')).body.connectors || []).find(c => c.id === 'github') || null;
    // one run = one connector call; returns the text the model was handed for it
    async function callTool(tool, args) {
      const before = model.toolMessages.length;
      const res = await fixture.request('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: 'sk-or-v1-gh-fake', model: 'test/model', agentId: 'agent', isTask: true,
          messages: [{ role: 'user', content: 'CALL ' + tool + ' ' + JSON.stringify(args) }] }) });
      await res.text();
      return model.toolMessages.length > before ? model.toolMessages[model.toolMessages.length - 1] : null;
    }
    const WF = { owner: 'o', repo: 'r', path: '.github/workflows/ci.yml', content: 'x' };
    const NOTE = /GitHub requires the 'workflow' permission/;

    // ── a pasted token: the grant's scope is not knowable ──
    const up = await fixture.json('POST', '/api/connectors', { id: 'github', label: 'GitHub', transport: 'http',
      url: 'https://api.githubcopilot.com/mcp', token: 'FIXTURE_PAT', oauth: false, enabled: true });
    A.eq(up.status, 200, 'the token connector saves');
    A.eq((await status()).state, 'up', 'GitHub (token) is up');
    for (let i = 1; i <= 3; i++) {
      const t = await callTool('create_or_update_file', WF);
      A.ok(t && /connector HTTP 403/.test(t), 'refused workflow write #' + i + ' reaches the model as the honest 403 (' + String(t).slice(0, 200) + ')');
      A.ok(t && NOTE.test(t) && /cannot see/.test(t), 'token connector: the CONDITIONAL note rides with it');
    }
    let s = await status();
    A.eq(s && s.state, 'up', 'three refused workflow writes leave GitHub UP (detail: ' + (s && s.detail) + ')');
    A.ok(!/unreachable/.test((s && s.detail) || ''), 'never labelled unreachable');
    const other = await callTool('create_or_update_file', Object.assign({}, WF, { path: 'README.md' }));
    A.ok(other && /wrote README\.md/.test(other) && !NOTE.test(other), 'a write to another path succeeds with no note');

    // ── the GitHub sign-in: the stored grant's scope is repo,read:org ──
    const start = await fixture.json('POST', '/api/connectors/oauth/start', { id: 'github', attemptId: 'github_403_attempt' });
    A.eq(start.status, 200, 'device sign-in starts');
    await sleep(5100);
    const done = await fixture.json('POST', '/api/connectors/oauth/device/poll', { attemptId: 'github_403_attempt' });
    A.eq(done.body && done.body.state, 'connected', 'signed in (' + JSON.stringify(done.body) + ')');
    for (let i = 1; i <= 3; i++) {
      const t = await callTool('create_or_update_file', WF);
      A.ok(t && /connector HTTP 403/.test(t) && NOTE.test(t) && /sign-in does not include it \(granted: repo, read:org\)/.test(t),
        'signed in: refused write #' + i + ' carries the DEFINITE note (' + String(t).slice(-260) + ')');
    }
    const pushed = await callTool('push_files', { files: [{ path: '.github/workflows/ci.yml', content: 'x' }] });
    const end = pushed ? pushed.lastIndexOf(FENCE_END) : -1;
    A.ok(end > 0, 'the MCP tool error is fenced as untrusted');
    A.ok(end > 0 && NOTE.test(pushed.slice(end)) && !NOTE.test(pushed.slice(0, end)), 'the StarNet note sits AFTER the fence END marker, never inside it');
    console.log('model saw (token, refused write):\n' + model.toolMessages[0] + '\n---\nmodel saw (signed in, push_files):\n' + pushed);
    s = await status();
    A.eq(s && s.state, 'up', 'GitHub still up after every refusal (detail: ' + (s && s.detail) + ')');
    A.ok(!/connector unreachable/.test(fixture.output()), 'the sidecar log never recorded an unreachable flip');
  } finally {
    await fixture.dispose();
    model.server.close();
  }
  A.report('e2e.github-workflow-403');
})().catch(e => { console.error(e); process.exit(1); });
