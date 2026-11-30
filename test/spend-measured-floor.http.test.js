'use strict';
/* node test/spend-measured-floor.http.test.js — THE MEASURED FLOOR on a real sidecar (spend floor, 2026-11-30).
   Apple Silicon 0.15.4: the sidecar was lost mid-run, the run retried, and the spend totals read missing. The totals stay
   unknown (the strict unknown-spend rule, d688ea20 11-03), but each call the run FINISHED left a priced usage receipt before
   the process died, so the open receipt now says what its charge is at least, and offers it for settlement.
     A · a normal completed run reads exactly as before: nothing open, its known totals, and its call receipts priced at the
         very figure its ledger row booked
     B · two runs on a priced fake provider are each held in their THIRD call and the sidecar is SIGKILLed: P's two finished
         calls are priced from the catalog; M's first call carries a provider-reported cost and its second has no known price
     C · the next boot: spentToday / lifetime / totalUsd stay null, the known rows are the atLeast floor as before; P's open
         item carries floor { usd: its two calls, source: 'measured' } BESIDE its unchanged bound and countAs (its per-run
         limit); M's floor counts its priced call and names the unpriced one and its model
     D · P is continued (the real recovery route): the continuation's own spend books under its own run id and never joins
         P's floor
     E · settling at the floor (mode 'measured', confirmed at the desk) books attestedAs 'measured'; once both are settled the
         totals are known again, every charge counted exactly once, and it survives a restart
   Zero network beyond loopback, fake key, no real spend. Every killed run is settled before the test ends. */
const A = require('./_assert.js');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const near = (a, b) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-7;
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const PRICE_IN = 0.000003, PRICE_OUT = 0.000015;
const usdOf = (pin, pout) => pin * PRICE_IN + pout * PRICE_OUT;
const sse = obj => 'data: ' + JSON.stringify(obj) + '\n\n';

// one plan per run, keyed by the run's own words; the station's own background calls (no tools) always just complete
const plans = new Map();
const held = [];
let n = 0;
const server = http.createServer((req, res) => {
  let raw = ''; req.on('data', d => { raw += d; }); req.on('end', () => {
    if (req.method !== 'POST') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ data: [
        { id: 'test/model', context_length: 128000, pricing: { prompt: String(PRICE_IN), completion: String(PRICE_OUT) }, supported_parameters: ['tools'] },
        { id: 'unpriced/model', context_length: 128000, supported_parameters: ['tools'] }
      ] }));
      return;
    }
    let marker = '';
    try {
      const j = JSON.parse(raw);
      if (Array.isArray(j.tools) && j.tools.length) {
        for (const k of plans.keys()) if ((j.messages || []).some(m => m && m.role === 'user' && typeof m.content === 'string' && m.content.indexOf(k) >= 0)) marker = k;
      }
    } catch (_) { /* not a run call */ }
    const step = (marker && plans.get(marker).shift()) || { kind: 'complete', usage: { prompt_tokens: 10, completion_tokens: 2, cost: 0 } };   // a background pass: free, so every total below is the runs' own
    if (step.kind === 'hold') { held.push(res); return; }   // the provider took the call; the answer never comes before the crash
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    if (step.kind === 'tool') {
      const call = { index: 0, id: 'call_' + (++n), type: 'function', function: { name: 'recall_conversation', arguments: JSON.stringify({ query: 'otter ' + n }) } };
      res.end(sse({ choices: [{ delta: { tool_calls: [call] }, finish_reason: 'tool_calls' }], usage: step.usage }) + 'data: [DONE]\n\n');
      return;
    }
    res.end(sse({ choices: [{ delta: { content: 'Done: the answer.' }, finish_reason: 'stop' }], usage: step.usage }) + 'data: [DONE]\n\n');
  });
});

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'spend-floor-home-'));
  const env = {
    SKYNET_OPENROUTER_BASE: base, STARNET_OPENROUTER_BASE: base, SKYNET_OPENROUTER_KEY: 'fixture', STARNET_OPENROUTER_KEY: 'fixture',
    SKYNET_DEFAULT_MODEL: 'test/model', STARNET_DEFAULT_MODEL: 'test/model',
    SKYNET_BUDGET_PER_RUN: '5', SKYNET_BUDGET_PER_AGENT: '0', SKYNET_BUDGET_PER_DAY: '0', SKYNET_BUDGET_GLOBAL: '0',
    SKYNET_CRON_ENABLED: '0', STARNET_CRON_ENABLED: '0', STARNET_CREDITS_URL: '', STARNET_CLOUD_URL: '', STARNET_REMOTE_RELAY: 'off', SKYNET_REMOTE_RELAY: 'off',
    SKYNET_QUEST_REFRESH: '0', SKYNET_THREAD_MINE: '0', SKYNET_SKILL_REVIEW: '0', SKYNET_SKILL_CURATOR: '0', SKYNET_SCOUT: '0',
    HOME: home, USERPROFILE: home
  };
  const f = SidecarFixture.create({ prefix: 'spend-floor-', timeoutMs: 30000, env });
  const ws = f.workspace;
  const readJsonl = p => { try { return fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean); } catch (_) { return []; } };
  const ledgerRows = () => readJsonl(path.join(ws, 'ledger.jsonl'));
  const receiptsOf = runId => readJsonl(path.join(ws, '.usage', 'calls.jsonl')).filter(r => r.runId === runId);
  const status = async () => { const r = await f.json('GET', '/api/budget/status'); A.eq(r.status, 200, 'the spend status reads'); return r.body || {}; };
  const runBody = (marker, agentId, model, extra) => Object.assign({ model: model || 'test/model', provider: 'openrouter', key: 'fixture', agentId, streamId: 'sf-' + marker.toLowerCase(), isTask: true,
    messages: [{ role: 'user', content: marker + ': look through the otter notes and summarise them' }] }, extra || {});
  // start a run and read its stream in the background; resolves the runId once agent.run.start arrives
  function startRun(body) {
    let runId = '', ended = null;
    const events = [];
    const started = new Promise((resolve, reject) => {
      f.request('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async res => {
        if (res.status !== 200) return reject(new Error('run refused ' + res.status + ': ' + (await res.text())));
        const reader = res.body.getReader(), dec = new TextDecoder();
        let buf = '';
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += dec.decode(value, { stream: true });
            let nl;
            while ((nl = buf.indexOf('\n')) >= 0) {
              const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
              if (!line) continue;
              let ev; try { ev = JSON.parse(line); } catch (_) { continue; }
              events.push(ev);
              if (ev.name === 'agent.run.start' && !runId) { runId = ev.payload.runId; resolve(runId); }
              if (ev.name === 'agent.run.end') ended = ev.payload;
            }
          }
        } catch (_) { /* the crash cut the stream */ }
        if (!runId) reject(new Error('no run start: ' + JSON.stringify(events.slice(-4))));
      }).catch(reject);
    });
    return { started, events, ended: () => ended };
  }
  const waitFor = async (pred, ms, what) => { for (const until = Date.now() + ms; Date.now() < until; await sleep(50)) if (pred()) return true; A.ok(false, 'timed out waiting for ' + what); return false; };

  let P = '', M = '', normalUsd = 0, contUsd = 0;
  const P1 = usdOf(100000, 1000), P2 = usdOf(120000, 2000), M1 = 0.0123;
  try {
    await f.start();

    // ================= A · a normal completed run =================
    plans.set('NORMAL-RUN', [{ kind: 'tool', usage: { prompt_tokens: 20000, completion_tokens: 500 } }, { kind: 'complete', usage: { prompt_tokens: 21000, completion_tokens: 300 } }]);
    const normal = await f.json('POST', '/api/run', runBody('NORMAL-RUN', 'agent'));
    const nEvents = String(normal.text || '').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean);
    const N = ((nEvents.find(e => e.name === 'agent.run.start') || {}).payload || {}).runId;
    A.eq(((nEvents.filter(e => e.name === 'agent.run.end').pop() || {}).payload || {}).reason, 'done', 'A: the normal run finishes');
    const nRow = ledgerRows().find(r => r.runId === N && !r.aux);
    normalUsd = nRow ? nRow.usd : NaN;
    A.ok(near(normalUsd, usdOf(20000, 500) + usdOf(21000, 300)), 'A: its row books both priced calls: ' + JSON.stringify(nRow));
    const nRec = receiptsOf(N);
    A.eq(nRec.length, 2, 'A: one receipt per call');
    A.ok(near(nRec.reduce((t, r) => t + r.usd, 0), normalUsd) && nRec.every(r => r.unpriced !== true), 'A: the receipts are priced at exactly what the run booked: ' + JSON.stringify(nRec.map(r => r.usd)));
    const stA = await status();
    A.eq([stA.unsettled, stA.atLeast, stA.accounting && stA.accounting.complete], [[], null, true], 'A: nothing is open, so nothing is "at least"');
    A.ok(near(stA.spentToday, normalUsd) && near(stA.lifetime, normalUsd), 'A: the known totals read as today: ' + JSON.stringify([stA.spentToday, stA.lifetime]));

    // ================= B · two runs die inside their third call =================
    plans.set('PRICED-RUN', [{ kind: 'tool', usage: { prompt_tokens: 100000, completion_tokens: 1000 } }, { kind: 'tool', usage: { prompt_tokens: 120000, completion_tokens: 2000 } }, { kind: 'hold' }]);
    plans.set('MIXED-RUN', [{ kind: 'tool', usage: { prompt_tokens: 3000, completion_tokens: 40, cost: M1 } }, { kind: 'tool', usage: { prompt_tokens: 3100, completion_tokens: 50 } }, { kind: 'hold' }]);
    const p = startRun(runBody('PRICED-RUN', 'agent'));
    P = await p.started;
    await waitFor(() => held.length >= 1, 30000, 'P\'s third call');
    const m = startRun(runBody('MIXED-RUN', 'agent-two', 'unpriced/model'));
    M = await m.started;
    await waitFor(() => held.length >= 2, 30000, 'M\'s third call');
    await sleep(300);
    const pRec = receiptsOf(P), mRec = receiptsOf(M);
    A.eq(pRec.length, 2, 'B: P\'s two finished calls each left a receipt: ' + JSON.stringify(pRec));
    A.ok(near(pRec[0] && pRec[0].usd, P1) && near(pRec[1] && pRec[1].usd, P2), 'B: each priced from the catalog: ' + JSON.stringify(pRec.map(r => r.usd)));
    A.eq(mRec.length, 2, 'B: M\'s two finished calls each left a receipt');
    A.ok(near(mRec[0] && mRec[0].usd, M1) && mRec[1] && mRec[1].usd === undefined && mRec[1].unpriced === true, 'B: M\'s first call has its reported cost, its second no known price: ' + JSON.stringify(mRec.map(r => [r.usd, r.unpriced])));
    A.ok(!ledgerRows().some(r => (r.runId === P || r.runId === M) && !r.aux), 'B: neither run booked before the crash');
    A.ok(fs.readdirSync(path.join(ws, '.spend-pending')).includes(sha(P) + '.json'), 'B: P\'s dispatch receipt is on disk');
    await f.crash();
    for (const r of held.splice(0)) { try { r.destroy(); } catch (_) {} }
    server.closeAllConnections();

    // ================= C · the next boot =================
    await f.start();
    const stC = await status();
    A.eq([stC.spentToday, stC.lifetime, stC.totalUsd, stC.runs], [null, null, null, null], 'C: the totals stay unknown (the strict rule is unchanged)');
    A.eq(stC.accounting && [stC.accounting.complete, stC.accounting.readError], [false, 'UNSETTLED_SPEND'], 'C: history is incomplete');
    A.ok(stC.atLeast && near(stC.atLeast.today, normalUsd), 'C: atLeast is the booked rows only, as before: ' + JSON.stringify(stC.atLeast));
    const uP = (stC.unsettled || []).find(r => r.runId === P), uM = (stC.unsettled || []).find(r => r.runId === M);
    A.ok(uP && uM, 'C: both runs are listed unsettled: ' + JSON.stringify(stC.unsettled));
    A.eq(uP && uP.floor && [uP.floor.source, uP.floor.calls, uP.floor.unpricedCalls], ['measured', 2, 0], 'C: P\'s floor is measured from its two calls: ' + JSON.stringify(uP && uP.floor));
    A.ok(uP && uP.floor && near(uP.floor.usd, P1 + P2), 'C: P\'s floor is the priced sum ' + (P1 + P2) + ': ' + JSON.stringify(uP && uP.floor));
    A.eq(uP && [uP.bound, uP.countAs, uP.runCapUsd], [{ usd: 5, source: 'limit' }, { usd: 5, source: 'limit' }, 5], 'C: its bound and countAs are still its per-run limit: the floor never replaces them');
    A.eq(uM && uM.floor && [uM.floor.source, uM.floor.calls, uM.floor.unpricedCalls, uM.floor.unpricedModels], ['measured', 1, 1, ['unpriced/model']], 'C: M\'s floor names the call it leaves out and its model: ' + JSON.stringify(uM && uM.floor));
    A.ok(uM && uM.floor && near(uM.floor.usd, M1), 'C: M\'s floor is only its priced call');
    A.ok(stC.day === null && stC.global === null, 'C: no pool is governed here, and none was invented: ' + JSON.stringify([stC.day, stC.global]));

    // ================= D · P continues; its continuation's spend is its own =================
    plans.set('PRICED-RUN', [{ kind: 'complete', usage: { prompt_tokens: 1000, completion_tokens: 100 } }]);
    const rec = await f.json('GET', '/api/run-recoveries');
    const row = ((rec.body && rec.body.recoveries) || []).find(x => x.runId === P);
    A.ok(row && row.canAutoContinue, 'D: the crashed run is offered a safe continuation: ' + JSON.stringify(row && { status: row.status, canAutoContinue: row.canAutoContinue }));
    let C = '';
    if (row) {
      const prep = await f.json('POST', '/api/run-recoveries/continue', { runId: P, agentId: 'agent', recoveryToken: row.recoveryToken, continuationId: 'cont-' + P.slice(0, 8), mode: 'automatic' });
      A.ok(prep.status === 200 && prep.body.continuationToken, 'D: the continuation is prepared: ' + prep.status + ' ' + String(prep.text).slice(0, 200));
      const cont = await f.json('POST', '/api/run', { model: 'test/model', provider: 'openrouter', key: 'fixture', agentId: 'agent', streamId: 'sf-priced-run', isTask: true, system: '', messages: [],
        recovery: { sourceRunId: P, continuationId: 'cont-' + P.slice(0, 8), continuationToken: prep.body && prep.body.continuationToken } });
      const cEvents = String(cont.text || '').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean);
      C = ((cEvents.find(e => e.name === 'agent.run.start') || {}).payload || {}).runId || '';
      A.eq(((cEvents.filter(e => e.name === 'agent.run.end').pop() || {}).payload || {}).reason, 'done', 'D: the continuation runs to done');
    }
    A.ok(C && C !== P, 'D: the continuation is another run: ' + C);
    const cRow = ledgerRows().find(r => r.runId === C && !r.aux);
    contUsd = cRow ? cRow.usd : NaN;
    A.ok(near(contUsd, usdOf(1000, 100)), 'D: the continuation booked its own call under its own id: ' + JSON.stringify(cRow));
    A.ok(receiptsOf(C).length === 1 && receiptsOf(P).length === 2, 'D: its call is receipted under its own id, never P\'s');
    const stD = await status();
    const dP = (stD.unsettled || []).find(r => r.runId === P);
    A.ok(dP && dP.floor && near(dP.floor.usd, P1 + P2) && dP.floor.calls === 2, 'D: P\'s floor is unchanged by its continuation: ' + JSON.stringify(dP && dP.floor));
    A.eq(stD.spentToday, null, 'D: the totals stay unknown while P is open');
    A.ok(stD.atLeast && near(stD.atLeast.today, normalUsd + contUsd), 'D: the continuation is counted once, in the booked rows: ' + JSON.stringify(stD.atLeast));

    // ================= E · settle at the floor =================
    const unasked = await f.json('POST', '/api/budget/settle', { runId: P, mode: 'measured' });
    A.eq([unasked.status, unasked.body && unasked.body.code], [403, 'desk_confirm_required'], 'E: booking below the limit it is counted at reopens room, so the desk confirms it');
    const sP = await f.deskJson('POST', '/api/budget/settle', { runId: P, mode: 'measured' });
    A.eq(sP.status, 200, 'E: P is settled at its floor: ' + String(sP.text).slice(0, 300));
    const pBooked = ledgerRows().filter(r => r.runId === P && !r.aux);
    A.ok(pBooked.length === 1 && near(pBooked[0].usd, P1 + P2) && pBooked[0].attested === true && pBooked[0].attestedAs === 'measured', 'E: one row, at the floor, attested as measured: ' + JSON.stringify(pBooked));
    A.eq(sP.body && sP.body.spentToday, null, 'E: M is still open, so the totals stay unknown');
    const noFloor = await f.json('POST', '/api/budget/settle', { runId: 'not-a-run', mode: 'measured' });
    A.eq(noFloor.status, 404, 'E: a run with no open receipt is refused');
    const sM = await f.deskJson('POST', '/api/budget/settle', { runId: M, mode: 'measured' });
    A.eq(sM.status, 200, 'E: M is settled at its floor');
    const total = normalUsd + contUsd + P1 + P2 + M1;
    A.ok(sM.body && near(sM.body.spentToday, total) && (sM.body.unsettled || []).length === 0, 'E: the history is whole again, each charge once: ' + JSON.stringify(sM.body && [sM.body.spentToday, total]));
    await f.restart();
    const stE = await status();
    A.ok(near(stE.spentToday, total) && near(stE.lifetime, total) && (stE.unsettled || []).length === 0, 'E: the settlement survives a restart exactly once: ' + JSON.stringify([stE.spentToday, stE.unsettled]));
    P = ''; M = '';
    await f.stop();
  } catch (e) { A.ok(false, 'threw: ' + ((e && e.stack) || e)); }
  finally {
    // a killed run is always settled, even when an assertion above failed first
    for (const id of [P, M].filter(Boolean)) {
      try { if (!f.child) await f.start(); await f.deskJson('POST', '/api/budget/settle', { runId: id, usd: 0 }); } catch (_) { /* the fixture is disposed below */ }
    }
    await f.dispose();
    server.close();
    try { fs.rmSync(home, { recursive: true, force: true }); } catch (_) { /* scratch */ }
  }
  A.report('spend-measured-floor.http.test');
})().catch(e => { console.log('FAIL: ' + ((e && e.stack) || e)); process.exit(1); });
