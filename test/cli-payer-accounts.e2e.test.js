'use strict';
/* ONE ANSWER PER CLAUDE CODE SIGN-IN — through a REAL sidecar (release audit 11-28, P1; cli-payer.js).
   "Claude Code can charge a metered fallback after the daily limit. The budget check uses the default CLI profile even when
   rotation selects a different account. The reverse configuration blocks a working subscription."

   The audit's station: $31.10 booked today on a key and two receipts a crash left unsettled, under the shipped $25 PER DAY
   limit. The Commander's agent runs on Claude Code with TWO sign-ins: the CLI's default one and a second account
   (WORKSPACES/.secrets/accounts/claude-cli/<id>, its own CLAUDE_CONFIG_DIR). A fake CLI answers `claude auth status` and the
   turn BY IDENTITY, so each case says who each account is and whether its plan is at its provider limit:
     1. the audit case: a subscription default at its limit, a KEYED second account. The run rotates to account 2 and stops
        at the PER DAY limit before account 2 is called: nothing is billed (it made the call and booked $0.02);
     2. the reverse: the default signed out, account 2 on a subscription. The run makes its call on account 2 (it stopped at
        the PER DAY limit before any call);
     3. two subscriptions, the default at its limit: the rotated call is not held (as before);
     4. a keyed default with a subscription second account: the run starts on the keyed one and is still refused before any
        call (as before: an account is never excused by another account's plan).
   One subscription and one keyed sign-in alone are test/cli-payer.e2e.test.js. No real CLI, no real account. */
const A = require('./_assert.js');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');

const FAKE_CLI = String.raw`'use strict';
const fs = require('fs');
const args = process.argv.slice(2);
const who = process.env.CLAUDE_CONFIG_DIR ? 'second' : 'default';
const me = JSON.parse(fs.readFileSync(process.env.FAKE_CLAUDE_CASE, 'utf8'))[who];
const log = line => fs.appendFileSync(process.env.FAKE_CLAUDE_LOG, line + '\n');
const out = o => process.stdout.write(JSON.stringify(o) + '\n');
if (args[0] === 'auth') {
  if (args[1] === 'status') {
    out(me.auth === 'plan' ? { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max', email: who + '@example.test' }
      : me.auth === 'key' ? { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty' }
      : { loggedIn: false, authMethod: 'none', apiProvider: 'firstParty' });
  }
  process.exit(0);
}
log(who + ' call');
process.stdin.resume();
process.stdin.on('end', () => {
  const keyed = me.auth === 'key';
  out({ type: 'system', subtype: 'init', apiKeySource: keyed ? 'ANTHROPIC_API_KEY' : 'none', tools: [] });
  if (me.atLimit) {
    const text = "You've hit your limit · resets 5pm (America/Los_Angeles)";
    out({ type: 'assistant', error: 'rate_limit', message: { content: [{ type: 'text', text }] } });
    out({ type: 'result', subtype: 'success', is_error: true, result: text, total_cost_usd: 0,
      usage: { input_tokens: 3, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 2 } });
    return;
  }
  out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Done by ' + who + '.' } } });
  out({ type: 'result', subtype: 'success', is_error: false, result: 'Done by ' + who + '.', stop_reason: 'end_turn', total_cost_usd: keyed ? 0.02 : 0,
    usage: { input_tokens: 300, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 5 } });
});
`;

const SECOND = 'aaaaaaaaaaaa';   // the second account's id (provider-accounts.js: 8-32 hex)
const fakeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-clipayer-accounts-'));
const pkg = path.join(fakeRoot, 'node_modules', '@anthropic-ai', 'claude-code');
fs.mkdirSync(pkg, { recursive: true });
fs.writeFileSync(path.join(pkg, 'cli.js'), FAKE_CLI);
const shim = path.join(fakeRoot, 'claude.cmd');
fs.writeFileSync(shim, '@echo off\r\n');   // never executed: claude-cli.js runs the cli.js beside a .cmd shim
const home = path.join(fakeRoot, 'home');
fs.mkdirSync(home);
const logFile = path.join(fakeRoot, 'calls.log');
const caseFile = path.join(fakeRoot, 'case.json');
const calls = () => { try { return fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean); } catch (_) { return []; } };
const QUIET = { HOME: home, USERPROFILE: home, STARNET_CLAUDE_BIN: shim, FAKE_CLAUDE_LOG: logFile, FAKE_CLAUDE_CASE: caseFile, STARNET_CLAUDE_CLI_PERSIST: '0',
  STARNET_CRON_ENABLED: '0', SKYNET_REFLECT: '0', SKYNET_THREAD_MINE: '0', SKYNET_SKILL_CURATOR: '0', SKYNET_SKILL_REVIEW: '0',
  SKYNET_QUEST_REFRESH: '0', SKYNET_EDGE_TTS: '0' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

// the audit's station: $31.10 booked in the last few hours on a key, two runs a crash cut and never settled, and a second sign-in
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
  const acct = path.join(workspace, '.secrets', 'accounts', 'claude-cli', SECOND);
  fs.mkdirSync(acct, { recursive: true });
  fs.writeFileSync(path.join(acct, 'account.json'), JSON.stringify({ id: SECOND, seq: 1 }));
}
const ledgerRows = workspace => { try { return fs.readFileSync(path.join(workspace, 'ledger.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch (_) { return []; } };

async function runOn(tag, who) {
  fs.writeFileSync(caseFile, JSON.stringify(who));
  fs.writeFileSync(logFile, '');
  const f = SidecarFixture.create({ prefix: 'clipayer-acct-' + tag + '-', timeoutMs: 150000, env: QUIET });
  seed(f.workspace);
  try {
    await f.start();
    // every sign-in's own `claude auth status`, as SETTINGS > AI & MODELS asks it: this is what makes an account live for a run
    const accounts = await f.json('GET', '/api/auth/claude-cli/accounts');
    const signIns = ((accounts.body && accounts.body.accounts) || []).map(a => (a.loggedIn ? (a.authMethod + (a.subscription ? '/' + a.subscription : '')) : 'signed out'));
    const st = await f.json('GET', '/api/budget/status');
    const r = await fetch(f.baseUrl + '/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-StarNet-Token': f.token, Origin: f.baseUrl },
      body: JSON.stringify({ provider: 'claude-cli', model: 'haiku', agentId: 'agent', isTask: false, placed: [], system: 'You are Ada.', messages: [{ role: 'user', content: 'Say done.' }] }) });
    const raw = await r.text();
    const events = r.status === 200 ? raw.trim().split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch (_) { return {}; } }) : [];
    const end = (events.findLast(e => e.name === 'agent.run.end') || { payload: {} }).payload;
    // the finalizer books the run's row after the stream's last event
    let booked = [];
    for (const until = Date.now() + 5000; Date.now() < until;) {
      booked = ledgerRows(f.workspace).filter(x => x.runId !== 'paid-earlier');
      if (booked.length) break;
      await sleep(100);
    }
    const out = { status: r.status, raw: r.status === 200 ? '' : raw.slice(0, 300), signIns, reason: end.reason, budgetScope: end.budgetScope, budgetCapUsd: end.budgetCapUsd,
      movedTo: events.filter(e => e.name === 'provider.fallback').map(e => e.payload && e.payload.toAccount),
      costUsd: events.filter(e => e.name === 'agent.cost').map(e => e.payload && e.payload.usd),
      turns: calls().filter(l => / call$/.test(l)), bookedUsd: booked.map(x => x.usd), history: st.body };
    console.log('[cli-payer-accounts.e2e] ' + tag + ' ' + JSON.stringify(Object.assign({}, out, { history: undefined })));
    return out;
  } finally { await f.dispose(); }
}

(async () => {
  // 1. THE AUDIT CASE
  const audit = await runOn('audit', { default: { auth: 'plan', atLimit: true }, second: { auth: 'key' } });
  A.ok(audit.history && audit.history.day && audit.history.day.usd == null && audit.history.day.cap === 25 && audit.history.unknown && audit.history.unknown.items === 2,
    'fixture: the station holds the audit\'s state (the $25 PER DAY limit, the day total unknown, two unsettled runs)');
  A.eq(audit.signIns, ['claude.ai/max', 'api_key'], 'fixture: the default sign-in is on a plan, account 2 bills a key');
  A.eq(audit.movedTo, ['account 2'], 'audit case: the plan hit its provider limit and the run moved to account 2');
  A.eq(audit.turns, ['default call'], 'audit case: the keyed account is never called (it was: "default call", "second call")');
  A.eq([audit.status, audit.reason, audit.budgetScope, audit.budgetCapUsd], [200, 'budget', 'day', 25], 'audit case: the run stops at the $25 PER DAY limit, before the call');
  A.eq([audit.costUsd.filter(u => u > 0), audit.bookedUsd.filter(u => u > 0)], [[], []], 'audit case: nothing is billed and nothing is booked past the limit (it booked $0.02)');

  // 2. THE REVERSE
  const reverse = await runOn('reverse', { default: { auth: 'out' }, second: { auth: 'plan' } });
  A.eq(reverse.signIns, ['signed out', 'claude.ai/max'], 'fixture: the default sign-in is signed out, account 2 is on a plan');
  A.eq([reverse.status, reverse.reason], [200, 'done'], 'reverse case: a run on the second account\'s subscription is not held by the dollar limits (it stopped at the PER DAY limit)');
  A.eq(reverse.turns, ['second call'], 'reverse case: and it made its call on that account');
  A.eq(reverse.bookedUsd.filter(u => u > 0), [], 'reverse case: a plan call books no dollars');

  // 3. TWO SUBSCRIPTIONS, the default at its limit
  const two = await runOn('two-plans', { default: { auth: 'plan', atLimit: true }, second: { auth: 'plan' } });
  A.eq([two.status, two.reason, two.movedTo, two.turns], [200, 'done', ['account 2'], ['default call', 'second call']],
    'two plans: the rotated call is asked about its own account and is not held by the dollar limits');

  // 4. A KEYED DEFAULT, a subscription second account
  const keyedFirst = await runOn('keyed-first', { default: { auth: 'key' }, second: { auth: 'plan' } });
  A.eq([keyedFirst.status, keyedFirst.reason, keyedFirst.budgetScope, keyedFirst.turns], [200, 'budget', 'day', []],
    'a keyed default: the run starts on it and is refused by the PER DAY limit before any call, whatever the second account is');

  try { fs.rmSync(fakeRoot, { recursive: true, force: true }); } catch (_) {}
  A.report('cli-payer-accounts.e2e');
})().catch(e => { console.error(e); process.exitCode = 1; });
