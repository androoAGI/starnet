'use strict';
/* node test/signin-ceiling-family.e2e.test.js — the SIGN-IN TOKEN CEILING bounds a run's team.spawn workers (support 11-23,
   Matthew on StarNet 0.15.0: "workers cannot bypass the parent's budget?"). Before the fix, a lead on a ChatGPT sign-in
   that spawned four workers gave each its own full ceiling: under 2,500 tokens the family used 6,000, every run "done".

   The REAL sidecar (child-process boot, hermetic profile, every non-loopback fetch refused) on a ChatGPT sign-in pushed to
   a local fake Codex endpoint. The fake answers the lead's first turn with team_spawn of four tasks, every other call with
   text, and books each call at the size of what it was sent (request bytes / 4, the ruler's own scale).
     1. no ceiling: the family's real size is measured (lead, four workers, the lead's closing turn);
     2. a ceiling of HALF that: the family's sign-in tokens stay within the ceiling, at least one worker stops 'budget'
        BEFORE its call (budgetProjected), and the lead does not take its closing turn past the ceiling.
   In test/http.list (boots a sidecar). Loop and pool rules: test/signin-ceiling-family.test.js. */
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { hostText } = require('./helpers/host-notes.js');

const IPC = 'signin-ceiling-family-ipc-token-0123456789';
const jwt = 'fixture.' + Buffer.from(JSON.stringify({ exp: 4102444800, 'https://api.openai.com/profile': { email: 'plan@example.test' } })).toString('base64url') + '.fixture';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function startFakeCodex() {
  const calls = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => {
      if (req.method !== 'POST') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'gpt-5.5', context_length: 400000, supported_parameters: ['tools'] }], models: [] }));
        return;
      }
      let body = {};
      try { body = JSON.parse(raw); } catch (_) { body = {}; }
      const input = Array.isArray(body.input) ? body.input : [];
      const m = hostText(input.map(i => ({ role: i.role || 'user', content: typeof i.content === 'string' ? i.content : JSON.stringify(i.content || '') }))).match(/Agent id:\s*([^\n\\"]+)/)
        || raw.match(/Agent id:\s*([A-Za-z0-9_-]+)/);
      const agentId = m ? m[1].trim() : '';
      const main = Array.isArray(body.tools) && body.tools.length > 0;   // a run turn (an aux pass carries no tools)
      const sawTool = input.some(i => i && i.type === 'function_call_output');
      const kind = !main ? 'aux' : agentId === 'agent' ? (sawTool ? 'lead+' : 'lead') : /^sub-/.test(agentId) ? 'worker' : 'other';
      const tokens = kind === 'aux' ? 1 : Math.ceil(raw.length / 4);
      calls.push({ kind, tokens });
      const send = o => res.write('data: ' + JSON.stringify(o) + '\n\n');
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (kind === 'lead') {
        const tasks = [1, 2, 3, 4].map(i => ({ prompt: 'research part ' + i + ' of the market brief', label: 'part ' + i }));
        const item = { type: 'function_call', call_id: 'spawn_1', name: 'team_spawn', arguments: JSON.stringify({ tasks }) };
        send({ type: 'response.output_item.added', output_index: 0, item });
        send({ type: 'response.output_item.done', output_index: 0, item });
      } else send({ type: 'response.output_text.delta', delta: kind === 'lead+' ? 'Here is the combined brief.' : 'Part researched.' });
      send({ type: 'response.completed', response: { status: 'completed', usage: { input_tokens: tokens, output_tokens: 0 } } });
      res.end('data: [DONE]\n\n');
    });
  });
  return { server, calls };
}

async function family(ceiling) {
  const { server, calls } = startFakeCodex();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const shim = fs.mkdtempSync(path.join(os.tmpdir(), 'scf-'));
  const entry = path.join(shim, 'boot.js');
  fs.writeFileSync(entry, "'use strict';\nconst real = globalThis.fetch;\nglobalThis.fetch = function (url) { const u = String((url && url.url) || url); return /^https?:[/][/](127[.]0[.]0[.]1|localhost)[:/]/.test(u) ? real.apply(this, arguments) : Promise.reject(new Error('no network (' + u + ')')); };\nrequire(" + JSON.stringify(path.join(__dirname, '..', 'sidecar', 'index.js')) + ");\n");
  const env = { STARNET_IPC_TOKEN: IPC, SKYNET_AUX_BUDGET: '0', SKYNET_QUEST_REFRESH: '0', STARNET_SKILL_REVIEW: '0', STARNET_SKILL_CURATOR: '0',
    STARNET_FULL_ACCESS: '1', SKYNET_FULL_ACCESS: '1', STARNET_DEFAULT_MODEL: 'gpt-5.5', STARNET_CREDITS_URL: '', STARNET_CLOUD_URL: '',
    STARNET_MAX_SUBSCRIPTION_TOKENS: String(ceiling), SKYNET_MAX_SUBSCRIPTION_TOKENS: String(ceiling) };
  for (const n of ['OPENROUTER_KEY', 'OPENROUTER_API_KEY', 'OPENAI_API_KEY', 'MAX_ITERS', 'BUDGET_PER_RUN', 'BUDGET_PER_WORKER']) { env['STARNET_' + n] = ''; env['SKYNET_' + n] = ''; }
  const fixture = SidecarFixture.create({ prefix: 'scf-', timeoutMs: 30000, entry, env });
  fixture.env.USERPROFILE = fixture.profile; fixture.env.HOME = fixture.profile;
  try {
    fs.mkdirSync(path.join(fixture.workspace, 'codex'), { recursive: true });
    fs.writeFileSync(path.join(fixture.workspace, 'codex', 'tokens.json'), JSON.stringify({ access_token: jwt, refresh_token: 'fixture', token_type: 'Bearer' }));
    await fixture.start();
    const pushed = await fixture.request('/api/key', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-StarNet-Token': IPC }, body: JSON.stringify({ provider: 'codex', key: '', baseUrl: base + '/codex' }) });
    assert.equal(pushed.status, 200, 'the ChatGPT sign-in endpoint is pushed to the local fake');
    await fixture.json('POST', '/api/roster', { updatedAt: Date.now(), agents: [{ agentId: 'agent', name: 'NOVA', provider: 'codex', model: 'gpt-5.5' }] });
    const r = await fixture.json('POST', '/api/run', { agentId: 'agent', provider: 'codex', model: 'gpt-5.5', isTask: true,
      messages: [{ role: 'user', content: 'split the market brief into four parts and research them in parallel' }] });
    const events = String(r.text || '').split(/\r?\n/).filter(Boolean).map(s => { try { return JSON.parse(s); } catch (_) { return null; } }).filter(Boolean);
    await sleep(500);
    const ends = events.filter(e => e.name === 'agent.run.end').map(e => e.payload);
    const runCalls = calls.filter(c => c.kind !== 'aux');
    return { calls: runCalls, tokens: runCalls.reduce((a, c) => a + c.tokens, 0), ends, spawned: runCalls.some(c => c.kind === 'worker') };
  } catch (e) {
    console.error(String(fixture.output()).slice(-3000));
    throw e;
  } finally { await fixture.dispose(); server.closeAllConnections(); server.close(); }
}

(async () => {
  // 1. no ceiling: the family's real size
  const free = await family(0);
  assert.ok(free.spawned, 'the lead spawned its workers');
  assert.deepEqual(free.calls.map(c => c.kind).sort(), ['lead', 'lead+', 'worker', 'worker', 'worker', 'worker'], 'with no ceiling: lead, four workers, the lead\'s closing turn');
  const lead = free.calls.find(c => c.kind === 'lead').tokens, worker = free.calls.find(c => c.kind === 'worker').tokens;
  const ceiling = Math.floor(free.tokens / 2);
  assert.ok(ceiling > lead + worker, 'the half ceiling (' + ceiling + ') has room for the lead and one worker (' + lead + ' + ' + worker + ')');

  // 2. half that: the family stays within ONE ceiling
  const capped = await family(ceiling);
  assert.ok(capped.spawned, 'the workers still start');
  assert.ok(capped.tokens <= ceiling, 'the lead and its workers used ' + capped.tokens + ' sign-in tokens: within the ' + ceiling + '-token ceiling (no ceiling: ' + free.tokens + ')');
  const workerEnds = capped.ends.filter(e => /^sub-/.test(e.agentId || ''));
  const stopped = workerEnds.filter(e => e.reason === 'budget');
  assert.ok(stopped.length >= 1, 'a worker whose call would pass the family ceiling stops (' + JSON.stringify(workerEnds.map(e => e.reason)) + ')');
  assert.ok(stopped.every(e => e.budgetProjected === true && e.subscriptionCapTokens === ceiling), 'each says it stopped BEFORE the call, at the family ceiling');
  assert.ok(!capped.calls.some(c => c.kind === 'lead+'), 'the lead takes no closing turn past the ceiling');
  const leadEnd = capped.ends.find(e => e.agentId === 'agent');
  assert.equal(leadEnd && leadEnd.reason, 'budget', 'the lead stops at the family ceiling too');
  console.log('signin-ceiling-family.e2e: ok (no ceiling ' + free.tokens + ' tokens; ceiling ' + ceiling + ' -> ' + capped.tokens + ')');
})().catch(e => { console.error(e); process.exit(1); });
