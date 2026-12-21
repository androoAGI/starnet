'use strict';
/* node test/credits-topup-live.http.test.js — GH #182 live real-sidecar proof:
     1. Boot self-heal recovery on POST /api/run: if boot-time whoami met a transient 502 and armed retry,
        a subsequent StarNet run joins/retries self-heal BEFORE resolving relay credentials (without visiting STORE)
        and completes cleanly.
     2. Funded top-up recovery: $0 wallet refuses honestly as Out of managed credit; topping up on the website
        immediately reflects on GET /api/credits (no stale $0) and the very next run succeeds.
     3. Funded account hit by HTTP 429 `too_many_inflight`: retried and surfaced honestly as StarNet's own
        in-flight limit (never "model provider busy", never "out of credits").
     4. Revoked link (401): GET /api/credits reports linkStatus 'revoked' + linkSaved true, GET /api/credits/linkable
        reports available true, and POST /api/credits/unlink clears the link cleanly. */
const A = require('./_assert.js');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const Friendly = require('../frontend/app/friendlyerror.js');
const SlagLog = require('../frontend/app/slaglog.js');
const cron = require('../sidecar/cron.js');
const storeJobs = require('../sidecar/cron-store.js');

// Send the actual refusal through both WAKE screens, the failed run's post-mortem
// and the one-shot scheduler. A manual retry and an unattended retry are different.
async function checkRefusal(err, copy, pending) {
  const d = SlagLog.diagnose('error', { error: { kind: copy.kind, msg: copy.userMessage } });
  A.eq(d.fix, copy.userMessage, 'post-mortem keeps the credit recovery step');
  A.ok(/resend in a moment/.test(d.cause) && !/report it|diagnostics|top up/i.test(d.fix), 'no generic bug report or purchase prompt');

  const now = 1700000000000, at = now + 3600000;
  const jobs = storeJobs.createJob([], { id: 'credits', schedule: cron.parseSchedule('in 1h', now) }, { now });
  const job = storeJobs.markRun(jobs, 'credits', { ...err, status: 'error', error: err.message }, { now: at, backoffMs: 90000 })[0];
  A.eq([job.enabled, job.nextRunAt], pending ? [true, new Date(at + 90000).toISOString()] : [false, null],
    'only a local refusal before the model call can schedule a retry');

  const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const app = read('frontend/app/app.js'), cli = read('bin/lib/awaken.js');
  const preflight = new Function('Harness', 'Friendly', 'setTimeout', A.fnBody(app, 'async function preflightWire(') + '\nreturn preflightWire;');
  const show = new Function('wire', 'msg', 'refreshStarnetGenesisStatus', 'wakeBtnBusy', 'wireVia', 'pickedProvider', A.fnBody(app, 'if (!wire.ok) {'));
  const terminal = new Function('Friendly', A.fnBody(cli, 'function wireTestLine(') + '\nreturn wireTestLine;')(Friendly);
  const wire = await preflight({ chat: async () => ({ error: err.message, errorCode: err.failureCode }) }, Friendly, () => 0)();
  const msg = {}; let refreshed = 0;
  A.eq(show(wire, msg, () => { refreshed++; }, () => {}, '', 'starnet'), false, 'WAKE stays at the connection screen');
  A.eq(refreshed, 1, 'WAKE refreshes the credit balance');
  const line = terminal(err.message, 'failed');
  A.eq(msg.textContent, line.replace('try again', 'WAKE again'), 'the terminal and desktop name the same recovery');
  A.ok((pending ? /reserved/i : /balance/i).test(line) && !/dead wire|didn.t answer|add credits|top up/i.test(line), 'credit refusal does not blame the model');
}

async function startCloud() {
  const state = {
    whoamiStatus: 502,
    balanceStatus: 200,
    balanceUsd: 12.0,
    chatMode: 'ok', // 'ok' | '429'
    whoamiCalls: 0,
    balanceCalls: 0,
    chatCalls: 0
  };
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/v1/whoami') {
      state.whoamiCalls++;
      if (state.whoamiStatus !== 200) { res.statusCode = state.whoamiStatus; return res.end(JSON.stringify({ error: 'transient' })); }
      return res.end(JSON.stringify({ ok: true, accountId: 'acct-gh182' }));
    }
    if (req.url.startsWith('/v1/balance')) {
      state.balanceCalls++;
      if (state.reads) await new Promise(resolve => state.reads.push(resolve));
      if (state.balanceStatus !== 200) { res.statusCode = state.balanceStatus; return res.end(JSON.stringify({ error: 'auth' })); }
      return res.end(JSON.stringify({ balanceUsd: state.balanceUsd }));
    }
    if (req.url.startsWith('/v1/history')) {
      if (state.historyStatus === 503) { res.statusCode = 503; return res.end('{}'); }
      return res.end(JSON.stringify(state.historyStatus === 'malformed' ? {} : { entries: state.history || [] }));
    }
    if (req.url.includes('/models')) {
      return res.end(JSON.stringify({ data: [{ id: 'test/model', supported_parameters: ['tools'], pricing: { prompt: '0.000001', completion: '0.000001' } }] }));
    }
    if (req.url.includes('/v1/debit')) {
      if (state.reservations) await new Promise(resolve => state.reservations.push(resolve));
      return res.end(JSON.stringify({ ok: true, balanceUsd: state.balanceUsd, advisory: true }));
    }
    if (req.url.includes('/v1/credit')) return res.end(JSON.stringify({ ok: true, balanceUsd: state.balanceUsd }));
    if (req.url.includes('/chat/completions')) {
      state.chatCalls++;
      if (state.chatMode === 'held') {
        // The relay can reject a call when all the balance is reserved. The balance read
        // need not include hold information, and the refusal itself cannot prove the cause.
        res.writeHead(402, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: { type: 'billing', code: 'insufficient_credits', message: 'insufficient StarNet credits' } }));
      }
      if (state.chatMode === '429-once' && state.chatCalls <= 2) {
        res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '0' });
        return res.end(JSON.stringify({ error: { type: 'rate_limit', code: 'too_many_inflight', message: 'Too many StarNet calls in progress for this account (at most 8 at once). Retrying shortly will work.' } }));
      }
      if (state.chatMode === '429') {
        res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '0' });
        return res.end(JSON.stringify({ error: { type: 'rate_limit', code: 'too_many_inflight', message: 'Too many StarNet calls in progress for this account (at most 8 at once). Retrying shortly will work.' } }));
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      return res.end('data: ' + JSON.stringify({ choices: [{ delta: { content: 'funded-ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 4, cost: 0.002 } }) + '\n\ndata: [DONE]\n\n');
    }
    res.statusCode = 404;
    res.end('{}');
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return {
    state,
    url: 'http://127.0.0.1:' + server.address().port,
    close: () => { server.closeAllConnections(); return new Promise(r => server.close(r)); }
  };
}

async function runPrompt(fixture, text, agentId = 'agent') {
  const r = await fixture.json('POST', '/api/run', { provider: 'starnet', model: 'test/model', agentId, messages: [{ role: 'user', content: text }] });
  const events = String(r.text || '').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean);
  const end = events.filter(e => e.name === 'agent.run.end' && e.payload.agentId === agentId).at(-1);
  const err = events.filter(e => e.name === 'agent.run.error' && e.payload.agentId === agentId).at(-1);
  const reply = events.filter(e => e.name === 'agent.token' && e.payload && typeof e.payload.delta === 'string').map(e => e.payload.delta).join('');
  return { status: r.status, end: end && end.payload, err: err && err.payload, reply, raw: r.text };
}

(async () => {
  const cloud = await startCloud();
  const fixture = SidecarFixture.create({
    prefix: 'gh182-live-',
    timeoutMs: 30000,
    env: {
      STARNET_CLOUD_URL: cloud.url,
      STARNET_CREDITS_URL: '',
      SKYNET_CREDITS_URL: '',
      STARNET_CREDITS_TOKEN: 'fixture-gh182-keychain-token',
      STARNET_CREDITS_HEAL_RETRY_MS: '150',
      SKYNET_BUDGET_PER_RUN: '',
      STARNET_BUDGET_PER_RUN: '',
      STARNET_FULL_ACCESS: '1',
      SKYNET_FULL_ACCESS: '1',
      SKYNET_AUX_BUDGET: '0',
      STARNET_REMOTE_RELAY: 'off',
      SKYNET_REMOTE_RELAY: 'off'
    }
  });
  fixture.env.USERPROFILE = fixture.profile;
  fixture.env.HOME = fixture.profile;
  try {
    fs.mkdirSync(path.join(fixture.workspace, '.secrets'), { recursive: true });
    await fixture.start();
    // Wait until boot self-heal records the transient 502 and arms retry
    const deadline = Date.now() + 6000;
    while (!/self-heal declined: whoami http 502/.test(fixture.output()) && Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 25));
    }
    A.ok(/self-heal declined: whoami http 502/.test(fixture.output()), '1 precondition: boot self-heal met 502 and armed retry');

    // 1. Cloud recovers — send POST /api/run directly (WITHOUT hitting GET /api/credits first!)
    cloud.state.whoamiStatus = 200;
    cloud.state.balanceUsd = 12.0;
    await new Promise(r => setTimeout(r, 200));
    let r = await runPrompt(fixture, 'run right after transient boot outage');
    A.eq(r.end && r.end.reason, 'done', '1: StarNet run self-heals link from keychain token and succeeds without visiting STORE (got ' + JSON.stringify(r.err || r.end) + ')');
    A.ok(r.reply.includes('funded-ok'), '1: received model reply after run-path self-heal');

    // 2. Balance hits $0 -> refused honestly; then user tops up -> GET /api/credits shows new balance -> run succeeds
    cloud.state.balanceUsd = 0;
    cloud.state.chatCalls = 0;
    r = await runPrompt(fixture, 'run at zero balance');
    A.eq(r.end && r.end.reason, 'error', '2a: $0 wallet is refused');
    A.ok(/Out of managed credit/i.test(String(r.err && r.err.message || '')), '2a: honest empty-wallet message');
    A.eq(cloud.state.chatCalls, 0, '2a: no chat call made on $0 wallet');

    // The run asks first, then a Store poll owns the next balance. The first answer
    // must not be mistaken for a completed refresh of the previous cached amount.
    async function overlap(latest, latestStatus = 200, storeFirst = false, twoRuns = false) {
      const reads = cloud.state.reads = [];
      const waitRead = async n => {
        for (let i = 0; i < 500 && reads.length < n; i++) await new Promise(resolve => setTimeout(resolve, 10));
        if (reads.length !== n) throw new Error('expected ' + n + ' pending balance reads');
      };
      cloud.state.chatCalls = 0;
      try {
        const startRun = () => runPrompt(fixture, 'balance race ' + latest + ' ' + latestStatus + ' ' + storeFirst);
        const startPoll = () => fixture.json('GET', '/api/credits?history=0');
        const first = storeFirst ? startPoll() : startRun();
        await waitRead(1);
        const second = twoRuns ? runPrompt(fixture, 'another run', 'agent-two') : storeFirst ? startRun() : startPoll();
        await waitRead(2);
        cloud.state.reads = null;
        cloud.state.balanceUsd = 15.5;
        reads[0]();
        await new Promise(resolve => setTimeout(resolve, 120));
        A.eq(cloud.state.chatCalls, 0, 'no model call before the authoritative balance arrives');
        cloud.state.balanceUsd = latest;
        cloud.state.balanceStatus = latestStatus;
        reads[1]();
        return await Promise.all(storeFirst ? [second, first] : [first, second]);
      } finally {
        cloud.state.reads = null;
        for (const release of reads) release();
        cloud.state.balanceStatus = 200;
      }
    }
    const [funded, store] = await overlap(15.5);
    A.eq(store.body.balanceUsd, 15.5, 'the Store sees the top-up');
    A.eq(funded.end && funded.end.reason, 'done', 'funded run does not read stale zero during Store refresh');
    A.eq(cloud.state.chatCalls, 1, 'one funded call');
    const [empty] = await overlap(0);
    A.eq(empty.err && empty.err.failureCode, 'managed_credit', 'new empty balance defeats stale funds');
    A.eq(cloud.state.chatCalls, 0, 'stale funds never reach the provider');
    const [unavailable] = await overlap(0, 503);
    A.eq(unavailable.err && unavailable.err.failureCode, 'managed_credit_unavailable', 'outage does not look like a zero balance');
    A.eq(cloud.state.chatCalls, 0, 'unverified funds never reach the provider');
    const [revoked] = await overlap(0, 401);
    A.eq(revoked.err && revoked.err.failureCode, 'managed_credit_link', 'newer revocation remains distinct from an outage');
    A.eq(cloud.state.chatCalls, 0, 'revoked account makes no model call');
    const [recovered, earlierPoll] = await overlap(15.5, 200, true);
    A.eq(recovered.end && recovered.end.reason, 'done', 'run succeeds after balance recovery');
    A.eq(earlierPoll.body.balanceUsd, 15.5, 'Store read that began first also waits for the newer balance');

    // Both runs join the last read, then one reserves the whole small wallet. A pending
    // local reservation is neither a confirmed empty account nor permission to overspend.
    const reservations = cloud.state.reservations = [];
    try {
      const runs = await overlap(0.98, 200, false, true);
      const refused = runs.find(x => x.err);
      A.eq(runs.filter(x => x.end && x.end.reason === 'done').length, 1, 'one concurrent run completes');
      A.eq(cloud.state.chatCalls, 1, 'only one model call while that reservation is unconfirmed');
      A.eq(refused && [refused.err.failureCode, refused.err.transient], ['managed_credit_pending', true], 'the local hold is retryable');
      const copy = Friendly.friendlyError(refused && refused.err.message || '');
      A.ok(copy.retryable && !/top up|out of credit/i.test(copy.userMessage), 'a pending reservation never prompts a purchase');
      await checkRefusal(refused.err, copy, true);
    } finally {
      cloud.state.reservations = null;
      for (const release of reservations) release();
    }

    cloud.state.chatMode = 'held';
    cloud.state.chatCalls = 0;
    const held = await runPrompt(fixture, 'funded balance with no credit free');
    A.eq([held.end && held.end.reason, cloud.state.chatCalls], ['error', 1], 'no automatic retry of a refused billable request');
    const copy = Friendly.friendlyError(held.err && held.err.message || '', null, { code: held.err && held.err.failureCode, engineAlive: true });
    A.eq([copy.kind, copy.action, copy.retryable], ['managed_credit_funded', 'store', true], 'a positive wallet is distinguished from a known zero');
    A.ok(/refresh/i.test(copy.userMessage) && !/top up|nothing was charged/i.test(copy.userMessage), 'no purchase prompt or claim about earlier charges');
    A.eq([held.err.failureCode, held.err.transient], ['billing', false], 'upstream refusal stays terminal for the scheduler');
    await checkRefusal(held.err, copy, false);
    cloud.state.chatMode = 'ok';
    cloud.state.history = [{ kind: 'debit', usd: 0.002, runId: funded.end.runId }];
    for (const outage of [503, 'malformed']) {
      cloud.state.historyStatus = outage;
      const unknown = (await fixture.json('GET', '/api/credits')).body;
      A.eq([unknown.balanceUsd, unknown.historyIncluded, unknown.reachable], [0.98, false, false], 'valid balance with unavailable activity ' + outage);
    }
    cloud.state.historyStatus = 200;
    const fresh = (await fixture.json('GET', '/api/credits')).body;
    A.eq([fresh.historyIncluded, fresh.history], [true, cloud.state.history], 'refresh returns the known charge once');

    cloud.state.balanceUsd = 15.5;
    const snap = await fixture.json('GET', '/api/credits?history=0');
    A.eq(snap.status, 200, '2b: GET /api/credits answers 200 after top-up');
    A.eq(snap.body && snap.body.balanceUsd, 15.5, '2b: refreshed balance shows exact topped-up amount ($15.50)');
    A.eq(snap.body && snap.body.balanceStatus, 'funded', '2b: balanceStatus is funded');
    r = await runPrompt(fixture, 'run right after top-up');
    A.eq(r.end && r.end.reason, 'done', '2c: funded run succeeds immediately after top-up');
    A.ok(cloud.state.chatCalls >= 1, '2c: model called after top-up');

    // 3. Funded account hits transient HTTP 429 too_many_inflight -> retries transparently and completes cleanly
    cloud.state.chatMode = '429-once';
    cloud.state.chatCalls = 0;
    r = await runPrompt(fixture, 'run during transient 8 inflight calls');
    A.eq(r.end && r.end.reason, 'done', '3: transient 429 too_many_inflight retries and succeeds on funded account (got ' + JSON.stringify(r.err || r.end) + ')');
    A.ok(cloud.state.chatCalls === 3, '3: retried both 429s and succeeded on attempt 3 (calls=' + cloud.state.chatCalls + ')');
    const copy429 = Friendly.friendlyError('Too many StarNet calls are running on your account at once (limit 8) — they free up as current calls finish; try again in a moment.', null, { code: 'rate_limit', engineAlive: true });
    A.ok(/8/.test(copy429.userMessage) && copy429.retryable === true, '3: COMMS copy explains StarNet 8-call limit and stays retryable: ' + copy429.userMessage);
    cloud.state.chatMode = 'ok';

    // 4. Revoked token (401) -> linkStatus 'revoked' + linkSaved true + linkable available + unlink works
    cloud.state.balanceStatus = 401;
    const rev = await fixture.json('GET', '/api/credits?history=0');
    A.eq(rev.status, 200, '4a: revoked link answers 200 so UI can show relink/unlink');
    A.eq([rev.body.linked, rev.body.linkSaved, rev.body.linkStatus], [false, true, 'revoked'], '4a: honest revoked state keeps UNLINK in reach');
    const linkable = await fixture.json('GET', '/api/credits/linkable');
    A.eq(linkable.body && linkable.body.available, true, '4b: station is linkable again without dead-ending');
    const unlinked = await fixture.json('POST', '/api/credits/unlink', {});
    A.eq(unlinked.status, 200, '4c: POST /api/credits/unlink succeeds even when cloud returns 401');
  } catch (e) {
    A.ok(false, 'threw: ' + ((e && e.stack) || e));
  } finally {
    await fixture.dispose().catch(() => {});
    await cloud.close().catch(() => {});
  }
  A.report('credits-topup-live.http');
  process.exit(process.exitCode || 0);
})();
