'use strict';
/* CLAUDE CODE ON A PLAN IS NOT HELD BY DOLLARS — through a REAL sidecar (support 11-21, cli-payer.js).
   The reported station: the day's recorded spend is past the shipped $25 rail and runs a crash interrupted are still
   unsettled (.spend-pending), so the spend history is unknown and RESUME is closed. The Commander's agent runs on Claude
   Code. A fake CLI answers `claude auth status` and the turn; the station is booted on that state twice:
     - a claude.ai subscription sign-in: the run reaches the CLI and ends done (the fix; refused before it);
     - an API key the CLI bills: the same run is refused by the dollar rail and the CLI is never called. */
const A = require('./_assert.js');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');

const FAKE_CLI = `'use strict';
const fs = require('fs');
const args = process.argv.slice(2);
const out = o => process.stdout.write(JSON.stringify(o) + '\\n');
const keyed = process.env.FAKE_PAYER === 'key';
if (args[0] === 'auth') {
  out(keyed ? { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty' }
    : { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max' });
  process.exit(0);
}
fs.appendFileSync(process.env.FAKE_CLAUDE_LOG, 'call\\n');
process.stdin.resume();
process.stdin.on('end', () => {
  out({ type: 'system', subtype: 'init', apiKeySource: keyed ? 'ANTHROPIC_API_KEY' : 'none', tools: [] });
  out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Done.' } } });
  out({ type: 'result', subtype: 'success', is_error: false, result: 'Done.', stop_reason: 'end_turn', total_cost_usd: keyed ? 0.02 : 0,
    usage: { input_tokens: 300, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 5 } });
});
`;

const fakeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-clipayer-'));
const pkg = path.join(fakeRoot, 'node_modules', '@anthropic-ai', 'claude-code');
fs.mkdirSync(pkg, { recursive: true });
fs.writeFileSync(path.join(pkg, 'cli.js'), FAKE_CLI);
const shim = path.join(fakeRoot, 'claude.cmd');
fs.writeFileSync(shim, '@echo off\r\n');   // never executed: claude-cli.js runs the cli.js beside a .cmd shim
const home = path.join(fakeRoot, 'home');
fs.mkdirSync(home);
const logFile = path.join(fakeRoot, 'calls.log');
const calls = () => { try { return fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).length; } catch (_) { return 0; } };
const QUIET = { HOME: home, USERPROFILE: home, STARNET_CLAUDE_BIN: shim, FAKE_CLAUDE_LOG: logFile, STARNET_CLAUDE_CLI_PERSIST: '0',
  STARNET_CRON_ENABLED: '0', SKYNET_REFLECT: '0', SKYNET_THREAD_MINE: '0', SKYNET_SKILL_CURATOR: '0', SKYNET_SKILL_REVIEW: '0',
  SKYNET_QUEST_REFRESH: '0', SKYNET_EDGE_TTS: '0' };

// the reported station: $31.10 booked in the last few hours on a key, and two runs a crash cut, never settled
function seed(workspace) {
  const now = Date.now();
  const row = { runId: 'paid-earlier', agentId: 'agent', turns: 4, usd: 31.10, tokens: 900000, model: 'claude-fable-5-1', provider: 'anthropic',
    billingClass: 'metered', unmetered: false, ts: now - 3 * 3600e3 };
  fs.appendFileSync(path.join(workspace, 'ledger.jsonl'), JSON.stringify(row) + '\n');
  const dir = path.join(workspace, '.spend-pending');
  fs.mkdirSync(dir, { recursive: true });
  for (const [i, id] of ['crashed-one', 'crashed-two'].entries()) {
    fs.writeFileSync(path.join(dir, crypto.createHash('sha256').update(id).digest('hex') + '.json'),
      JSON.stringify({ runId: id, agentId: 'agent', ts: now - (i + 1) * 3600e3, provider: 'anthropic', model: 'claude-fable-5-1', managed: false }));
  }
}

async function runOn(payer) {
  const f = SidecarFixture.create({ prefix: 'clipayer-' + payer + '-', timeoutMs: 150000, env: Object.assign({}, QUIET, { FAKE_PAYER: payer }) });
  seed(f.workspace);
  try {
    await f.start();
    const auth = await f.json('GET', '/api/auth/claude-cli/status');   // resolves the CLI's sign-in, as the connect screen does
    if (!auth.body || auth.body.loggedIn !== true) throw new Error('fixture: the fake CLI is not signed in: ' + JSON.stringify(auth.body));
    const st = await f.json('GET', '/api/budget/status');
    const before = calls();
    const r = await fetch(f.baseUrl + '/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-StarNet-Token': f.token, Origin: f.baseUrl },
      body: JSON.stringify({ provider: 'claude-cli', model: 'haiku', agentId: 'agent', isTask: false, placed: [], system: 'You are Ada.', messages: [{ role: 'user', content: 'Say done.' }] }) });
    const raw = await r.text();
    const events = r.status === 200 ? raw.trim().split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch (_) { return {}; } }) : [];
    const end = (events.findLast(e => e.name === 'agent.run.end') || { payload: {} }).payload;
    const errors = events.filter(e => e.name === 'agent.run.error').map(e => e.payload && (e.payload.failureCode || e.payload.message));
    return { status: r.status, raw: raw.slice(0, 400), reason: end.reason, budgetScope: end.budgetScope, errors, called: calls() - before, history: st.body };
  } finally { await f.stop(); }
}

(async () => {
  const plan = await runOn('plan');
  console.log('[cli-payer.e2e] plan', JSON.stringify({ raw: plan.status === 200 ? '' : plan.raw, status: plan.status, reason: plan.reason, budgetScope: plan.budgetScope, errors: plan.errors, called: plan.called }));
  A.ok(plan.history && plan.history.day && plan.history.day.usd == null && plan.history.unknown && plan.history.unknown.items === 2,
    'fixture: the station holds the report\'s state (day total unknown, two unsettled runs)');
  A.eq([plan.status, plan.reason], [200, 'done'], 'a Claude Code run on a subscription goes through the unknown, over-the-limit history');
  A.ok(plan.called >= 1, 'and reached the CLI');

  const key = await runOn('key');
  console.log('[cli-payer.e2e] key', JSON.stringify({ status: key.status, reason: key.reason, budgetScope: key.budgetScope, errors: key.errors, called: key.called }));
  A.ok(key.reason !== 'done', 'the same run on an API key is still held by the dollar rail');
  A.eq(key.called, 0, 'and the CLI is never called');

  A.report('cli-payer.e2e');
})().catch(e => { console.error(e); process.exitCode = 1; });
