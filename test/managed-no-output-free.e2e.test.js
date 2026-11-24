'use strict';
/* node test/managed-no-output-free.e2e.test.js — THE INVARIANT, end to end: a run that failed before producing output
   costs zero StarNet credits.

   Seth, v0.15.4 (2026-11-20): his station crashed in a loop. Each restart cut a model call the relay had not yet sent a
   token of, the cloud billed the cut call from the upstream's tally, and the page continued the run and did it again:
   credits went on runs that produced nothing, then every call was refused 402.

   Boots the REAL sidecar, linked to a StarNet account, with its model calls going through the cloud relay:
     - with STARNET_TEST_CLOUD_ROOT=<a starnet-cloud checkout>: the REAL cloud app (its ledger, reservations and relay)
       over a fake OpenRouter. This is the proof of the rule itself (cloud branch agent/credits-truth-1122);
     - without it (the gate): a relay in this file that charges the way that cloud does, so the station's own half is
       still held: what it books, and that it hangs up rather than waits.
   Proves, on one account:
     1. a run that answers is charged exactly once, and the station's ledger says the same number;
     2. a run whose reply ends EMPTY (the model returned nothing) costs nothing, in the account and in the ledger;
     3. the crash loop: the station is killed three times mid-call, before any output. The account is untouched each
        time, no hold is left on it, and the next run starts at once (no 402, no "too many calls in progress");
     4. the account's balance after all of it is the start minus the one run that answered. */
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');

const START_USD = 10, CALL_COST = 0.04, MARGIN = 1.25, BILLED = 0.05;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const sse = o => 'data: ' + JSON.stringify(o) + '\n\n';
const ROLE = id => sse({ id, choices: [{ delta: { role: 'assistant', content: '' } }] });
const TEXT = (id, t) => sse({ id, choices: [{ delta: { content: t } }] });
const USAGE = id => sse({ id, choices: [], usage: { prompt_tokens: 900, completion_tokens: 30, cost: CALL_COST } });
const STOP = id => sse({ id, choices: [{ delta: {}, finish_reason: 'stop' }] });

(async () => {
  // ---- the model: what a prompt's marker makes the upstream do ----
  const seen = { ok: 0, empty: 0, hold: 0 };
  let holdOpen = [];
  function upstreamPlan(body) {
    const text = JSON.stringify(body && body.messages || []);
    const id = 'gen-' + (seen.ok + seen.empty + seen.hold + 1) + '-' + Date.now();
    if (/MARK-HOLD/.test(text)) { seen.hold++; return { id, chunks: [ROLE(id)], hold: true }; }
    if (/MARK-EMPTY/.test(text)) { seen.empty++; return { id, chunks: [ROLE(id), STOP(id), USAGE(id), 'data: [DONE]\n\n'] }; }
    seen.ok++;
    return { id, chunks: [ROLE(id), TEXT(id, 'the answer'), STOP(id), USAGE(id), 'data: [DONE]\n\n'] };
  }
  function planStream(plan) {
    const enc = new TextEncoder();
    let i = 0, release;
    const gate = new Promise(r => { release = r; });
    if (plan.hold) holdOpen.push(release);
    return new ReadableStream({
      async pull(controller) {
        if (i < plan.chunks.length) { controller.enqueue(enc.encode(plan.chunks[i++])); return; }
        if (plan.hold) await gate;
        controller.close();
      },
      cancel() { release(); }
    });
  }
  const MODELS = { data: [{ id: 'test/model', supported_parameters: ['tools'], context_length: 200000, pricing: { prompt: '0.000001', completion: '0.000002' } }] };

  // ---- the cloud: the real app when a checkout is named, else a relay that charges the same way ----
  const cloudRoot = process.env.STARNET_TEST_CLOUD_ROOT ? path.resolve(process.env.STARNET_TEST_CLOUD_ROOT) : '';
  let cloudApp = null, store = null, account = 'fixture', deviceToken = 'managed-fixture', fake = { balance: START_USD, open: 0, charges: [] };
  const upstream = async (url, opts) => {
    if (String(url).endsWith('/models')) return Response.json(MODELS);
    if (String(url).includes('/generation')) return Response.json({ data: { total_cost: CALL_COST, tokens_prompt: 900, tokens_completion: 30 } });
    const plan = upstreamPlan(JSON.parse(opts.body || '{}'));
    return new Response(planStream(plan), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  };
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const gone = new AbortController();
    res.on('close', () => { if (!res.writableEnded) gone.abort(); });
    try {
      if (cloudApp) {
        const response = await cloudApp.request(req.url, { method: req.method, headers: req.headers, ...(raw ? { body: raw } : {}), signal: gone.signal });
        res.writeHead(response.status, Object.fromEntries(response.headers));
        if (!response.body) return res.end();
        const reader = response.body.getReader();
        gone.signal.addEventListener('abort', () => { reader.cancel().catch(() => {}); }, { once: true });
        for (;;) { const { done, value } = await reader.read(); if (done) break; res.write(Buffer.from(value)); }
        return res.end();
      }
      // the stand-in relay: balance / history / advisory debit+credit / catalog / metered completions
      const json = (o, status) => { res.writeHead(status || 200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.url.includes('/balance')) return json({ balanceUsd: fake.balance, heldUsd: 0, availableUsd: fake.balance });
      if (req.url.includes('/history')) return json({ entries: [] });
      if (req.url.includes('/models')) return json(MODELS);
      if (/\/v1\/(debit|credit)$/.test(req.url)) return json({ ok: true, balanceUsd: fake.balance, advisory: true });
      if (!req.url.includes('/chat/completions')) return json({}, 404);
      if (fake.balance <= 0) return json({ error: { message: 'insufficient StarNet credits', type: 'billing', code: 'insufficient_credits' } }, 402);
      const plan = upstreamPlan(JSON.parse(raw || '{}'));
      fake.open++;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      let sentOutput = false;
      const reader = planStream(plan).getReader();
      gone.signal.addEventListener('abort', () => { reader.cancel().catch(() => {}); }, { once: true });
      for (;;) {
        const { done, value } = await reader.read();
        if (done || gone.signal.aborted) break;
        let line = Buffer.from(value).toString('utf8');
        // the rule under test (cloud src/app.js): a call is charged only if the client was SENT output from it
        if (/"content":"[^"]/.test(line) || /"tool_calls"/.test(line)) sentOutput = true;
        if (/"usage"/.test(line)) line = line.replace(/"cost":[0-9.]+/, '"cost":' + (sentOutput ? BILLED : 0));
        res.write(line);
      }
      fake.open--;
      if (sentOutput) { fake.balance = Math.round((fake.balance - BILLED) * 1e6) / 1e6; fake.charges.push(plan.id); }
      if (!gone.signal.aborted) res.end();
    } catch (e) { try { res.destroy(); } catch (_) {} }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const cloudUrl = 'http://127.0.0.1:' + server.address().port;

  const fixture = SidecarFixture.create({ prefix: 'starnet-no-output-free-', timeoutMs: 30000, env: {
    STARNET_CLOUD_URL: cloudUrl, STARNET_CREDITS_URL: '', SKYNET_CREDITS_URL: '', STARNET_CREDITS_TOKEN: '', SKYNET_CREDITS_TOKEN: '',
    STARNET_OPENROUTER_KEY: '', SKYNET_OPENROUTER_KEY: '', OPENROUTER_API_KEY: '',
    SKYNET_BUDGET_PER_RUN: '', STARNET_BUDGET_PER_RUN: '', STARNET_FULL_ACCESS: '1', SKYNET_FULL_ACCESS: '1', SKYNET_AUX_BUDGET: '0',
    SKYNET_QUEST_REFRESH: '0', SKYNET_SKILL_REVIEW: '0', SKYNET_SKILL_CURATOR: '0'
  } });
  fixture.env.USERPROFILE = fixture.profile; fixture.env.HOME = fixture.profile;
  try {
    if (cloudRoot) {
      const { createApp } = await import(pathToFileURL(path.join(cloudRoot, 'src/app.js')));
      const { makeStore } = await import(pathToFileURL(path.join(cloudRoot, 'src/store.js')));
      store = makeStore(path.join(fixture.workspace, 'proof-cloud.db'));
      let now = Date.now();
      cloudApp = createApp({ store, clock: { now: () => Date.now() }, upstream,
        config: { baseUrl: cloudUrl, devMode: true, openrouterKey: 'fixture-server-only-key', creditMargin: MARGIN, reconcileDelayMs: 0, reconcileAttempts: 2, hangupGapMs: 50, hangupDrainMs: 200 } });
      const post = async (route, body) => (await cloudApp.request(route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
      account = (await post('/dev/grant', { email: 'no-output@example.test', usd: START_USD })).accountId;
      const link = await post('/v1/link/start', { deviceName: 'no-output proof' });
      store.confirmLinkCode({ code: link.code, account, now }); await sleep(2100);
      deviceToken = (await post('/v1/link/poll', { code: link.code, pollSecret: link.pollSecret })).deviceToken;
      assert.ok(deviceToken, 'the real cloud linked the station');
    }
    const mode = cloudApp ? 'the real cloud app (' + cloudRoot + ')' : 'the stand-in relay';
    const balance = () => (store ? store.balance(account) : fake.balance);
    const openHolds = () => (cloudApp ? [...cloudApp.__inflight.values()].reduce((n, m) => n + m.size, 0) : fake.open);
    const settleCloud = async () => { if (cloudApp) { for (let i = 0; i < 3; i++) { await Promise.all([...cloudApp.__pendingReconciles]); await sleep(30); } } else await sleep(60); };
    const debits = () => (store ? store.db.prepare("SELECT usd FROM ledger WHERE kind='debit' AND source='proxy'").all().length : fake.charges.length);

    fs.mkdirSync(path.join(fixture.workspace, '.secrets'), { recursive: true });
    fs.writeFileSync(path.join(fixture.workspace, '.secrets/credits.json'), JSON.stringify({ url: cloudUrl, deviceToken, accountId: account, linkedAt: Date.now() }));
    await fixture.start();
    const roster = () => fixture.json('POST', '/api/roster', { updatedAt: Date.now(), agents: [{ agentId: 'agent', provider: 'starnet', model: 'test/model', approvalMode: 'full' }] });
    await roster();
    const startRun = marker => fixture.request('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'starnet', model: 'test/model', agentId: 'agent', isTask: false, messages: [{ role: 'user', content: marker }] }) });
    const run = async marker => {
      const r = await startRun(marker);
      assert.equal(r.status, 200, marker + ' is admitted');
      const events = (await r.text()).split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean);
      const end = events.filter(e => e.name === 'agent.run.end').at(-1);
      assert.ok(end, marker + ': the run ended with a terminal event');
      return { end: end.payload, events };
    };
    const ledgerUsd = runId => fs.readFileSync(path.join(fixture.workspace, 'ledger.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l))
      .filter(row => row.runId === runId).reduce((n, row) => n + (Number(row.usd) || 0), 0);
    console.log('  cloud: ' + mode + ' · start $' + balance());

    // ---- 1. a run that answers is charged once, and the station books the same number ----
    const ok = await run('MARK-OK please answer');
    await settleCloud();
    assert.equal(ok.end.reason, 'done', 'the run that answered is done (' + JSON.stringify(ok.end).slice(0, 200) + ')');
    assert.ok(Math.abs(balance() - (START_USD - BILLED)) < 1e-9, 'the account paid for the one call: $' + balance());
    assert.ok(Math.abs(ok.end.usd - BILLED) < 1e-9, 'the run says what it cost: ' + ok.end.usd);
    assert.ok(Math.abs(ledgerUsd(ok.end.runId) - BILLED) < 1e-9, 'and the station\'s ledger books the same number');
    const paid = balance(), paidDebits = debits();

    // ---- 2. a reply that ends empty: no output, no charge ----
    const empty = await run('MARK-EMPTY say nothing');
    await settleCloud();
    assert.notEqual(empty.end.reason, 'done', 'a run whose model returned nothing is not reported done (' + empty.end.reason + ')');
    assert.ok(seen.empty >= 1, 'the model was called');
    assert.equal(balance(), paid, 'the account is untouched by ' + seen.empty + ' empty call(s): $' + balance());
    assert.equal(debits(), paidDebits, 'no debit was written');
    assert.equal(Number(empty.end.usd) || 0, 0, 'the run reports no cost');
    assert.equal(ledgerUsd(empty.end.runId), 0, 'and the station\'s ledger books $0 for it');
    assert.equal(openHolds(), 0, 'no hold is left on the account');

    // ---- 3. the crash loop: the station dies mid-call, three times ----
    for (let n = 1; n <= 3; n++) {
      const before = seen.hold;
      const pending = startRun('MARK-HOLD think for a long time').then(r => r.text()).catch(() => '');   // dies with the station
      for (let i = 0; i < 200 && seen.hold === before; i++) await sleep(50);
      assert.equal(seen.hold, before + 1, 'crash ' + n + ': the call reached the model, and nothing has been sent back but a role');
      await sleep(150);
      assert.equal(openHolds(), 1, 'crash ' + n + ': the call is open on the account');
      await fixture.crash();                 // the station process is gone, mid-call
      await pending;
      for (let i = 0; i < 100 && openHolds() > 0; i++) await sleep(50);
      await settleCloud();
      assert.equal(openHolds(), 0, 'crash ' + n + ': the cut call holds nothing on the account');
      assert.equal(balance(), paid, 'crash ' + n + ': a call that sent no output cost nothing: $' + balance());
      assert.equal(debits(), paidDebits, 'crash ' + n + ': no debit was written');
      holdOpen.forEach(open => open()); holdOpen = [];
      await fixture.start();
      await roster();
    }

    // ---- 4. after the loop the account still works, and paid for exactly one run ----
    const after = await run('MARK-OK answer once more');
    await settleCloud();
    assert.equal(after.end.reason, 'done', 'a run right after the crash loop is admitted and answers (' + JSON.stringify(after.end).slice(0, 200) + ')');
    assert.ok(Math.abs(balance() - (START_USD - 2 * BILLED)) < 1e-9, 'the account paid for the two runs that answered and nothing else: $' + balance());
    assert.equal(debits(), paidDebits + 1, 'two debits in all');
    console.log('  ok · two runs answered ($' + (2 * BILLED).toFixed(2) + '), ' + seen.empty + ' empty call(s) and 3 crashed calls cost $0 · balance $' + balance());
    console.log('managed-no-output-free.e2e: OK (' + mode + ')');
  } finally {
    holdOpen.forEach(open => open());
    await fixture.dispose();
    if (store) { try { store.close(); } catch (_) {} }
    server.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
