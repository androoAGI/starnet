/* Behavioural fold tests (reviews r4 - r6.2) for test/outcome-family.census.test.js. */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

async function runCoreFolds({ A, ROOT, RunOutcome, CUT, DONE, RAISED, sidecarSourceFiles, sidecarTopLevelFunction }) {
  // the trust window: a clean positive only for a SUCCEEDED run; a raised error is a negative
  const Trust = require('../../frontend/app/trust.js');
  const tCut = Trust.fold(Trust.fresh(), { name: 'agent.run.end', payload: CUT });
  const tDone = Trust.fold(Trust.fresh(), { name: 'agent.run.end', payload: DONE });
  const tRaised = Trust.fold(Trust.fresh(), { name: 'agent.run.end', payload: RAISED });
  A.ok(!tCut.window.some(x => x.ok), 'trust: a provider-cut reply is never a clean positive (got ' + JSON.stringify(tCut.window) + ')');
  A.ok(tDone.window.length === 1 && tDone.window[0].ok === true, 'trust: a succeeded run is a clean positive');
  A.ok(tRaised.window.length === 1 && tRaised.window[0].ok === false, 'trust: a \'done\' end the run\'s own error outranks is a negative (got ' + JSON.stringify(tRaised.window) + ')');

  // XP: tasksDone and runsWon count only a SUCCEEDED run
  const Xp = require('../../frontend/app/xp.js');
  const xCut = Xp.applyEvent(Xp.fresh(), { name: 'agent.run.end', payload: CUT }).stats;
  const xDone = Xp.applyEvent(Xp.fresh(), { name: 'agent.run.end', payload: DONE }).stats;
  A.ok(!(xCut.counters.tasksDone > 0) && !(xCut.counters.runsWon > 0), 'xp: a provider-cut reply is no finished task and no won run (got ' + JSON.stringify(xCut.counters) + ')');
  A.ok(xDone.counters.tasksDone === 1, 'xp: a succeeded run is a finished task');

  // the floor stats: a product only for a SUCCEEDED run; a raised error is slag
  const FloorStats = require('../../frontend/app/floorstats.js');
  const fs1 = FloorStats.create(); fs1.onEvent('agent.run.end', CUT, 1); fs1.onEvent('agent.run.end', RAISED, 2); fs1.onEvent('agent.run.end', DONE, 3);
  const snap = fs1.snapshot(4);
  A.ok(snap.products === 1 && snap.slag === 1, 'floor stats: one product (the succeeded run), the raised error slag, the cut reply neither (got ' + JSON.stringify({ products: snap.products, slag: snap.slag }) + ')');

  // Pride: the lifetime task count
  const Pride = require('../../frontend/app/pride.js');
  const pCut = Pride.fold(Pride.hydrate({}), 'agent.run.end', CUT, 10);
  const pDone = Pride.fold(Pride.hydrate({}), 'agent.run.end', DONE, 10);
  A.ok(Pride.snapshot(pCut).tasks === 0 && Pride.snapshot(pDone).tasks === 1, 'pride: a provider-cut reply is never a banked task (got cut ' + Pride.snapshot(pCut).tasks + ', done ' + Pride.snapshot(pDone).tasks + ')');

  // the crew (gh#57 + review r2): a worker whose run proves no ending is an error, and a provider-cut worker is never "done"
  const { makeOrchestrationTools } = require('../../sidecar/tools/builtin/orchestration.js');
  const { makeSubagentManager } = require('../../sidecar/subagents.js');
  const roster = new Map([['researcher', { system: 'R', name: 'RESEARCHER', model: 'm' }]]);
  const counter = () => { let n = 0; return () => 'child_' + (++n); };
  async function dispatchWith(result) {
    const { dispatchTool } = makeOrchestrationTools({ runOnce: async () => result, roster: () => roster, key: 'k', model: 'lead', newId: counter() });
    const out = await dispatchTool.run({ workers: [{ agentId: 'researcher', prompt: 'find X' }] }, { agentId: 'agent', signal: { aborted: false }, emit: () => {} });
    return { rows: JSON.parse(out.content), summary: out.summary };
  }
  const say = t => [{ role: 'assistant', content: t }];
  const noReason = await dispatchWith({ messages: say('maybe'), usd: 0 });
  A.eq(noReason.rows[0].reason, 'error', 'gh#57: a worker whose run reported no terminal reason is an error, never done');
  A.ok(/0 done/.test(noReason.summary), 'gh#57: ...and the dispatch never counts it done (got ' + noReason.summary + ')');
  const cut = await dispatchWith({ reason: 'done', finishReason: 'length', messages: say('half an answ'), usd: 0 });
  A.ok(cut.rows[0].outcome === 'cut_short' && /0 done/.test(cut.summary), 'a provider-cut worker reaches the lead as cut_short, never counted done (got ' + JSON.stringify({ outcome: cut.rows[0].outcome, summary: cut.summary }) + ')');
  const clean = await dispatchWith({ reason: 'done', messages: say('the answer'), usd: 0 });
  A.ok(clean.rows[0].outcome === undefined && /1 done/.test(clean.summary), 'a succeeded worker\'s row is unchanged and counted done (got ' + JSON.stringify({ outcome: clean.rows[0].outcome, summary: clean.summary }) + ')');

  // team.spawn (a foreground clone through the subagent manager) and a runner result that names no status
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'outcome-family-'));
  try {
    const subagents = makeSubagentManager({ fs, pathMod: path, file: path.join(root, 'sub.json'), clock: { now: () => 1000 }, emit: () => {}, newId: counter() });
    const { spawnTool } = makeOrchestrationTools({ runOnce: async () => ({ messages: say('maybe'), usd: 0 }), roster: () => new Map(), key: 'k', model: 'm', selfSystem: 'S', newId: counter(), subagents });
    const sp = await spawnTool.run({ tasks: [{ prompt: 'check example.com' }] }, { agentId: 'lead', emit: () => {} });
    const spRows = JSON.parse(sp.content);
    A.ok(spRows[0] && spRows[0].reason === 'error' && /0 done/.test(sp.summary), 'gh#57: a spawned clone whose run reported no ending is an error, never done (got ' + JSON.stringify({ reason: spRows[0] && spRows[0].reason, summary: sp.summary }) + ')');
    const view = subagents.start({ leadId: 'lead', parentRunId: 'p', agentId: 'researcher', prompt: 'x', runId: 'w-run' }, async () => ({ result: 'something' }));
    for (let i = 0; i < 20 && subagents.get(view.id) && !subagents.get(view.id).completedAt; i++) await new Promise(r => setImmediate(r));
    const rec = subagents.get(view.id) || {};
    A.ok(rec.status === 'error' && rec.reason === 'error', 'a background worker whose runner names no status and no ending is an error, never done (got ' + rec.status + ' / ' + rec.reason + ')');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }

  // ---- review 4.1 ----
  // a cut worker's LIVE delivery to its thread (station.deliver): its board chip and CREW row read the outcome, never DONE
  {
    const seen = [];
    const station = { request: async (verb, args) => { seen.push({ verb, args }); return verb === 'station.sessions' ? { ok: true, result: { sessions: [{ id: 'ws_r1', title: 'research', agentId: 'researcher' }] } } : { ok: true, result: {} }; } };
    const { dispatchTool } = makeOrchestrationTools({ runOnce: async () => ({ reason: 'done', finishReason: 'length', messages: say('half an answ'), usd: 0 }), roster: () => roster, key: 'k', model: 'lead', newId: counter(), station });
    await dispatchTool.run({ workers: [{ agentId: 'researcher', prompt: 'find X', session: 'research' }] }, { agentId: 'agent', signal: { aborted: false }, emit: () => {} });
    const d = seen.find(x => x.verb === 'station.deliver');
    A.ok(d && d.args.reason === 'cut_short' && d.args.dispatchDelivery && d.args.dispatchDelivery.reason === 'cut_short',
      'a provider-cut worker\'s live delivery names cut_short (reason + dispatchDelivery), never done (got ' + JSON.stringify(d && { reason: d.args.reason, delivery: d.args.dispatchDelivery && d.args.dispatchDelivery.reason }) + ')');
  }

  // the insights fold behind "% success" (the LOGBOOK, COMMS /insights, the terminal dashboard)
  const { foldInsights } = require('../../sidecar/insights.js');
  const ins = foldInsights([CUT, DONE], { nowMs: 1 });
  A.ok(ins.successPct === 50 && ins.byReason.cut_short === 1 && ins.byReason.done === 1, 'insights: a cut row beside a succeeded one is 50% success, never 100% (got ' + ins.successPct + '% ' + JSON.stringify(ins.byReason) + ')');
  A.ok(foldInsights([{ usd: 0 }], { nowMs: 1 }).successPct === 0, 'insights: a row with no reason proves no ending — never a success');

  // the bay lamp and the crate card (frontend/app/linewatch.js): a 'done' end the run's own error outranked FAILS the bay, as the server's
  // seed after a reload does (line-stats FAILED_OUTCOMES); a cut row's crate card never reads DONE
  {
    const LW = require('../../frontend/app/linewatch.js');
    const w = LW.create({ entryDock: () => 'bA' });
    w.onEvent('workitem.placed', { workitemId: 'w1', agentId: 'agent', dockId: 'bA', lineId: 'L', kind: 'sample', preview: 'x' }, 1000);
    w.onEvent('agent.run.start', { agentId: 'agent', runId: 'r-raised', trigger: 'event' }, 1100);
    w.onEvent('agent.run.end', RAISED, 1200);
    A.eq(w.status('bA', 1300).state, 'failed', 'the bay lamp: a \'done\' end stamped failed lights FAILED, never IDLE');
    const names = { agentName: a => String(a).toUpperCase(), dockName: d => d, lineName: l => l, usd: n => '$' + n };
    for (const [why, row] of [['a cut row', CUT], ['a raised row', RAISED], ['a row with no reason', { agentId: 'agent', runId: 'r-bare' }]]) {
      const card = LW.crateCard({ outbound: true, box: 'product', agentId: 'agent', dockId: 'bA', runId: row.runId }, Object.assign({ run: null, row, nowMs: 0 }, names));
      const run = (card.rows.find(r => r[0] === 'RUN') || [])[1] || '';
      A.ok(card.state !== 'done' && !/· DONE/.test(run), 'the crate card: ' + why + ' never reads DONE (got ' + card.state + ' / ' + run + ')');
    }
    const okCard = LW.crateCard({ outbound: true, box: 'product', agentId: 'agent', dockId: 'bA', runId: DONE.runId }, Object.assign({ run: null, row: DONE, nowMs: 0 }, names));
    A.eq(okCard.state, 'done', 'the crate card: a succeeded row reads DONE');
  }

  // the HUD's finished-work cards (frontend/app/hudmode.js), fed from /api/runs: Completed only for a SUCCEEDED run
  {
    const H = require('../../frontend/app/hudmode.js');
    const T0 = 1700000000000;
    const finished = [Object.assign({}, CUT, { endedAt: T0 - 1000, title: 'cut' }), { agentId: 'agent', runId: 'r-bare', endedAt: T0 - 2000, title: 'bare' }, Object.assign({}, DONE, { endedAt: T0 - 3000, title: 'ok' })];
    const items = H.workItems({ feed: H.createFeed(), finished, now: T0 });
    const said = id => { const x = items.find(i => i.runId === id); return x ? x.status : '(missing)'; };
    A.ok(said('r-cut') !== 'Completed' && said('r-bare') !== 'Completed' && said('r-done') === 'Completed', 'the HUD: a cut row and a reasonless row are never "Completed" (got ' + JSON.stringify([said('r-cut'), said('r-bare'), said('r-done')]) + ')');
  }

  // a line job's step record (sidecar/routing/linejobs.js) keeps its run's outcome: the WORKFLOWS window finds the step that did not finish
  {
    const LineJobs = require('../../sidecar/routing/linejobs.js');
    let st = LineJobs.start({ jobs: [] }, { id: 'job-abcdefgh', line: 'L1', name: 'n', text: 't', streamId: 's1', at: 1 }).state;
    st = LineJobs.finish(st, 'job-abcdefgh', { at: 2, usd: 0, output: 'half', status: 'problem', runs: [{ runId: 'r-cut', agentId: 'agent', reason: 'done', outcome: 'cut_short', finishReason: 'length', usd: 0 }, { runId: 'r-bare', agentId: 'agent', usd: 0 }] }).state;
    const runs = (LineJobs.get(st, 'job-abcdefgh') || {}).runs || [];
    A.ok(runs.length === 2 && !RunOutcome.ofRow(runs[0]).ok && !RunOutcome.ofRow(runs[1]).ok, 'a line job\'s cut step and its reasonless step are never read as finished (got ' + JSON.stringify(runs) + ')');
    const idxSrc = sidecarSourceFiles().find(f => f.rel === 'sidecar/index.js').text;
    A.ok(/\.map\(r => \(\{ runId: r\.runId, agentId: r\.agentId, reason: r\.reason, outcome: r\.outcome, finishReason: r\.finishReason, failureCode: r\.failureCode, clarifying: r\.clarifying,/.test(idxSrc),
      'the sample route\'s step rows carry each row\'s outcome facts (its "completed" verdict reads RunOutcome.ofRow off them)');

    // cronEmitNotify's crate settle (sliced): 'done' only for a SUCCEEDED end; a scheduled fire's crate (byFire) waits for the fire
    const line = idxSrc.split('\n').find(l => /^const cronEmitNotify = \(name, payload\) => \{/.test(l)) || '';
    A.ok(line.length > 100, 'fixture: cronEmitNotify is sliced from the sidecar');
    const settles = [];
    const items = new Map([['r-cut', {}], ['r-raised', {}], ['r-done', {}], ['r-fire', { byFire: true }]]);
    const notify = new Function('cronEmit', 'ledgerFromCron', 'settleCronWorkitem', 'RunOutcome', 'cronItems', 'cronStore', 'cronJobs', 'autoNotifier', line + '\nreturn cronEmitNotify;')(
      () => true, () => {}, (rid, reason) => settles.push(rid + ':' + reason), RunOutcome, items, { getJob: () => null }, [], { onEvent() {} });
    for (const end of [CUT, RAISED, DONE, Object.assign({}, DONE, { runId: 'r-fire' })]) notify('agent.run.end', end);
    A.eq(settles.join(' '), 'r-cut:cut_short r-raised:error r-done:done', 'cronEmitNotify settles a crate \'done\' only for a SUCCEEDED end, and leaves a scheduled fire\'s crate to the fire (got ' + settles.join(' ') + ')');

    // a CHANNEL message's crate (Telegram / the dev channel): the hub settles the reply's LEAD run (intake.onSettled) and the host
    // delivers the crate to the OUTBOX only when it SUCCEEDED — before, any reply that went out was a delivered crate (floor
    // throughput, Pride's deliverables, XP's delivered), a failed or provider-cut run's included. COMMS' own emit was always guarded.
    const { makeChannelHub } = require('../../sidecar/channels/hub.js');
    const hubStore = () => { const hist = new Map(); return { loadHistory: a => (hist.get(a) || []).slice(), appendTurn(a, role, content) { const arr = hist.get(a) || []; arr.push({ role, content }); hist.set(a, arr); return arr; }, getChatRecord: () => undefined }; };
    const settledFor = async (end, raise) => {
      const seen = [];
      let n = 0;
      const hub = makeChannelHub({
        runOnce: async (o) => {
          o.emit('agent.run.start', { agentId: o.agentId, runId: o.runId, trigger: 'event', model: o.model });
          o.emit('agent.token', { agentId: o.agentId, runId: o.runId, delta: 'an answer' });
          if (raise) o.emit('agent.run.error', { agentId: o.agentId, runId: o.runId, message: 'the provider failed' });
          o.emit('agent.run.end', Object.assign({ agentId: o.agentId, runId: o.runId, turns: 1, usd: 0 }, end));
        },
        store: hubStore(), send: () => Promise.resolve({ ok: true, messageId: 'm1' }), secrets: () => ({ key: 'k', model: 'm' }),
        classify: () => false, emit: () => {}, newId: () => 'hub-run-' + (++n)
      });
      await hub.onInbound({ channel: 'telegram', chatId: '555', chatType: 'dm', userId: 'u1', text: 'write the summary', messageId: '1', ts: 1 }, { onSettled: s => seen.push(s && s.ok) });
      return seen.join(',') || '(never settled)';
    };
    A.eq(await settledFor({ reason: 'done' }), 'true', 'a channel reply whose lead run succeeded settles ok (its crate is delivered)');
    for (const [why, end, raise] of [['a provider-cut reply', { reason: 'done', finishReason: 'length' }], ['a raised error', { reason: 'error' }, true],
      ['a question it asked', { reason: 'clarifying' }], ['a spending limit', { reason: 'budget' }]]) {
      A.eq(await settledFor(end, raise), 'false', 'a channel reply after ' + why + ' settles NOT ok: its crate is never delivered to the OUTBOX');
    }
    // the host's own delivery rule, sliced from both intakes and evaluated: delivered ONLY on the hub's proof (review 4.2 — `replyOk !==
    // false` delivered a crate the hub never settled: the no-model reply, an E-STOP, a thrown onInbound)
    for (const [where, slice] of [['the Telegram intake', idxSrc.slice(idxSrc.indexOf('const recordResolved = (info) => {'), idxSrc.indexOf('const recordResolved = (info) => {') + 3200)],
      ['the dev channel', idxSrc.slice(idxSrc.indexOf('const inMsg = { chatId, userId:'), idxSrc.indexOf('const inMsg = { chatId, userId:') + 3200)]]) {
      const rule = /if \(jobResult\) lineRunner\.deliverCrate[^\n]*\n\s*else if \(replyOk === true\) chanEmit[^\n]*/.exec(slice);
      // the dev channel also reads a refusal for a held saved floor off the settlement (additive: heldRouting, saved-hold.js); the two delivery reads stay as pinned
      A.ok(/onSettled: \(s\) => \{ replyOk = !!\(s && s\.ok\); jobResult = s && s\.result;[^}]*\}/.test(slice) && !!rule, 'fixture: ' + where + '\'s shared-result and non-line delivery branches are sliced');
      const delivers = (replyOk, jobResult) => {
        const events = [], emit = (name, payload) => events.push({ name, payload });
        const book = require('../../sidecar/routing/line-runner.js').makeLineRunner({ emit, runOnce: async () => { throw new Error('crate test must not start a run'); } });
        if (rule) new Function('replyOk', 'jobResult', 'lineRunner', 'chanEmit', 'workitemId', 'agentId', rule[0])(replyOk, jobResult, book, emit, 'crate', 'agent');
        return events.filter(e => e.name === 'workitem.delivered' && e.payload.finalQueueId === 'outbox').length;
      };
      A.eq([delivers(true, null), delivers(false, null), delivers(null, null)], [1, 0, 0], where + ': non-line reply requires actual settled success');
      A.eq([delivers(true, { delivered: false }), delivers(false, { delivered: true }), delivers(null, { delivered: false })], [0, 1, 0], where + ': a line crate reads only its shared job result, including stopped/unsettled work');
    }
  }

  // ---- review 4.2 ----
  {
    const { makeChannelHub } = require('../../sidecar/channels/hub.js');
    const LineFire = require('../../sidecar/routing/line-fire.js');
    const idxSrc = sidecarSourceFiles().find(f => f.rel === 'sidecar/index.js').text;
    const hubStore = () => { const hist = new Map(); return { loadHistory: a => (hist.get(a) || []).slice(), appendTurn(a, role, content) { const arr = hist.get(a) || []; arr.push({ role, content }); hist.set(a, arr); return arr; }, getChatRecord: () => undefined }; };
    const hubWith = o => { let n = 0; return makeChannelHub(Object.assign({ store: hubStore(), send: () => Promise.resolve({ ok: true, messageId: 'm1' }), secrets: () => ({ key: 'k', model: 'm' }),
      classify: () => true, emit: () => {}, newId: () => 'hub-run-' + (++n) }, o)); };
    const entryRun = end => async (o) => {
      o.emit('agent.run.start', { agentId: o.agentId, runId: o.runId, trigger: 'event', model: o.model });
      o.emit('agent.token', { agentId: o.agentId, runId: o.runId, delta: 'half an answ' });
      if (end) o.emit('agent.run.end', Object.assign({ agentId: o.agentId, runId: o.runId, turns: 1, usd: 0 }, end));
    };
    const msg = () => ({ channel: 'telegram', chatId: '555', chatType: 'dm', userId: 'u1', text: 'write the summary', messageId: '1', ts: 1 });

    // a channel line a reviewer BLOCKED: the entry ran clean, the work is held at the gate — the crate is no delivered work. The hub settles
    // the reply on RunOutcome.ofLine, as a routine's fire does (cron finishFire, review 4.1): it read only the entry's end before.
    {
      const why = 'the reviewer at the gate g1 answered VERDICT: blocked, so the work is held there — not sent on, not shipped';
      const lineOf = blocked => ({ stopNote: r => LineFire.lineStopNote(r), advance: async () => Object.assign({ text: 'draft (held)', agentId: 'reviewer', hops: [{ agentId: 'reviewer', usd: 0, ms: 1 }], usd: 0, stopped: blocked ? why : null }, blocked ? { blocked: why } : {}) });
      for (const [said, blocked, want] of [['a line a reviewer blocked', true, 'false'], ['a line that ran clean', false, 'true']]) {
        const seen = [];
        await hubWith({ runOnce: entryRun({ reason: 'done', outcome: 'succeeded' }), chain: lineOf(blocked) }).onInbound(msg(), { onSettled: s => seen.push(s && s.ok) });
        A.eq(seen.join(',') || '(never settled)', want, 'a channel reply after ' + said + ' settles ' + (want === 'true' ? 'ok' : 'NOT ok: its crate is never delivered to the OUTBOX'));
      }
    }

    // the hub's ENTRY stage hands its text down the work line only when its own run SUCCEEDED (as the routine's cron-driver gate and Run
    // Now do): a provider-cut, budget-stopped, step-limited, asking or endless entry raised no agent.run.error and bought every stage
    // downstream on its partial answer
    for (const [said, end, want] of [['a succeeded entry', { reason: 'done', outcome: 'succeeded' }, 1], ['a provider-cut entry', { reason: 'done', finishReason: 'length', outcome: 'cut_short' }, 0],
      ['a budget-stopped entry', { reason: 'budget', outcome: 'out_of_budget' }, 0], ['a step-limited entry', { reason: 'max_iters', outcome: 'step_limit' }, 0],
      ['an entry that asked a question', { reason: 'clarifying', outcome: 'asked' }, 0], ['an entry that never reported its end', null, 0]]) {
      const advanced = [], sends = [];
      const chain = { stopNote: () => '', advance: async (seed) => { advanced.push(seed.text); return { text: 'EDITED: ' + seed.text, agentId: 'editor', hops: [{ agentId: 'editor', usd: 0, ms: 1 }], usd: 0, stopped: null }; } };
      await hubWith({ runOnce: entryRun(end), chain, send: (c, t) => { sends.push(t); return Promise.resolve({ ok: true, messageId: 'm1' }); } }).onInbound(msg());
      A.eq(advanced.length, want, said + (want ? ' hands its answer down the line' : ' never hands its partial answer down the line (got ' + JSON.stringify(advanced) + ')'));
      if (!want) A.ok(sends.length === 1 && !/EDITED:/.test(sends[0]), said + ': the reply is the entry\'s own, never a downstream stage\'s (got ' + JSON.stringify(sends) + ')');
    }

    // a message the hub NEVER settles — no model configured, an E-STOP mid-run — is no delivered crate (the host delivers only on proof, above)
    {
      const seen = [];
      await hubWith({ runOnce: async () => { throw new Error('never runs'); }, secrets: () => ({ key: '', model: '', error: 'No provider/model is configured yet.' }) })
        .onInbound(msg(), { onResolved: () => {}, onSettled: s => seen.push(s && s.ok) });
      A.ok(!seen.includes(true), 'a message with no model configured never settles ok (got ' + JSON.stringify(seen) + ')');
      const halted = [];
      let hub = null;
      hub = hubWith({ runOnce: async (o) => {
        o.emit('agent.run.start', { agentId: o.agentId, runId: o.runId });
        const rec = hub._internals.inflight.get('555'); if (rec) { rec.superseded = true; rec.halted = true; }   // halt.js, as E-STOP marks it
        o.emit('agent.run.end', { agentId: o.agentId, runId: o.runId, reason: 'cancelled', turns: 1, usd: 0 });
      } });
      await hub.onInbound(msg(), { onSettled: s => halted.push(s && s.ok) });
      A.ok(!halted.includes(true), 'a message an E-STOP halted never settles ok (got ' + JSON.stringify(halted) + ')');
    }

    // the TRIGGER and SEND TO runners read each stage's run row through index.js runsFor: it dropped the row's outcome, so a stage the
    // provider cut ({reason:'done', outcome:'cut_short'} on disk — the runstore keeps no finishReason) read as finished and the job rode to
    // its OUTBOX. Every projection is sliced from the sidecar and fed the stored rows.
    {
      const stored = { s1: [{ runId: 'r-cut', agentId: 'agent-a', reason: 'done', outcome: 'cut_short', usd: 0.01, streamId: 's1', ts: 1 }, { runId: 'r-ok', agentId: 'agent-a', reason: 'done', outcome: 'succeeded', usd: 0.01, streamId: 's1', ts: 2 }] };
      const runStore = { list: (_a, o) => stored[o.streamId] || [] };
      const projections = [];
      for (let at = idxSrc.indexOf('runsFor: (streamId) =>'); at >= 0; at = idxSrc.indexOf('runsFor: (streamId) =>', at + 1)) {
        const end = idxSrc.indexOf('})),\n', at);
        projections.push(new Function('runStore', 'return ' + idxSrc.slice(at + 'runsFor: '.length, end + 3) + ';')(runStore));
      }
      A.eq(projections.length, 2, 'fixture: the trigger runner\'s and the SEND TO runner\'s runsFor are sliced from the sidecar');
      projections.forEach((runsFor, i) => {
        const rows = runsFor('s1'), cut = rows.find(r => r.runId === 'r-cut'), ok = rows.find(r => r.runId === 'r-ok');
        A.ok(cut && !RunOutcome.ofRow(cut).ok && ok && RunOutcome.ofRow(ok).ok, (i ? 'the SEND TO' : 'the trigger') + ' runner\'s run rows keep each row\'s outcome: a cut stage never reads finished (got ' + JSON.stringify(cut) + ')');
      });
      // …and the trigger runner, driven over the sliced runsFor, never records a cut single-stage job as reaching its OUTBOX
      const { makeTriggerRunner } = require('../../sidecar/routing/trigger-runner.js');
      const T = require('../../sidecar/routing/triggers.js');
      const emitted = []; let n = 0; const disk = { triggers: { triggers: [] } };
      const plan = { lines: [{ lineId: 'L1' }], reach: { 'agent-a': true }, lineOfAgent: { 'agent-a': 'L1' } };
      const R = makeTriggerRunner({
        load: () => JSON.parse(JSON.stringify(disk.triggers)), save: v => { disk.triggers = v; }, seen: { load: () => ({}), save: () => {} },
        makeHub: hooks => ({ onInbound(m) {
          hooks.onRouted({ agentId: 'agent-a', dockId: 'b1' });
          hooks.onResolved({ chatId: m.chatId, agentId: 'agent-a', isTask: true, lineId: 'L1', dockId: 'b1' });
          const sid = hooks.streamId();
          return Promise.resolve().then(() => { stored[sid] = [{ runId: 'r1', agentId: 'agent-a', reason: 'done', outcome: 'cut_short', usd: 0.01, streamId: sid }]; hooks.onLineOutcome({ agentId: 'agent-a', dockId: 'b1', stopped: null, hops: [] }); });
        }, close() {} }),
        plan: () => plan, shipsToOutbox: a => a === 'agent-a', dayCap: () => ({ cap: null, spent: 0 }), runsFor: projections[0],
        emit: (nm, p) => emitted.push({ nm, p }), watcher: { watch() {}, unwatch() {}, close() {} }, now: () => 1000, newId: () => 'id' + (++n) + 'abcdef0123456789', warn: () => {}
      });
      const cw = R.create({ kind: 'webhook', lineId: 'L1', name: 'hook', maxPerHour: 3 }, { secretHash: T.hashSecret('k') });
      R.enqueue(cw.trigger.id, { text: 'job', preview: 'HOOK' });
      for (let i = 0; i < 40 && !(R.view(cw.trigger.id) || {}).lastOutcome; i++) await new Promise(r => setTimeout(r, 5));
      const v = R.view(cw.trigger.id) || {};
      A.ok(v.lastOutcome && v.lastOutcome.ok === false && !emitted.some(e => e.nm === 'workitem.delivered'), 'a trigger job whose stage the provider cut is never recorded ok, nor its crate delivered (got ' + JSON.stringify({ lastOutcome: v.lastOutcome, lastError: v.lastError }) + ')');
    }

    // the recipe last-run helper (marketplace.js lastRunHTML, no caller yet): the run-log cache kept only the bare reason, so its RunOutcome.reasonOf could
    // never see a cut or raised run (review 4.1's fix never took effect). The cache line and lastRunHTML are lifted from the page.
    {
      const mkt = fs.readFileSync(path.join(ROOT, 'frontend/app/marketplace.js'), 'utf8');
      const mapLine = (mkt.split(/\r?\n/).find(l => /map\[id\] = \{ ts: Number\(row\.ts\)/.test(l)) || '').trim();
      // (review 9.2: the word map is keyed on the row's outcome, LAST_RUN_WORD; the tip before it named it RUN_REASON_WORD)
      const a = ['  const LAST_RUN_WORD = ', '  const RUN_REASON_WORD = '].map(n => mkt.indexOf(n)).find(i => i > 0) || -1, fnAt = mkt.indexOf('function lastRunHTML(r)'), b = mkt.indexOf('\n  }\n', fnAt) + 4;
      A.ok(!!mapLine && a > 0 && fnAt > a && b > fnAt, 'fixture: the recipe run cache and lastRunHTML are lifted from marketplace.js');
      const rows = [{ recipeId: 'rc', ts: 1, reason: 'done', outcome: 'cut_short', artifacts: [] }, { recipeId: 'rr', ts: 1, reason: 'done', outcome: 'failed', failureCode: 'run_failure', artifacts: [] },
        { recipeId: 'ok', ts: 1, reason: 'done', outcome: 'succeeded', artifacts: [] }, { recipeId: 'rx', ts: 1, reason: 'error', outcome: 'refused', failureCode: 'content_policy_blocked', artifacts: [] }];
      const map = {};
      for (const row of rows) new Function('map', 'id', 'row', mapLine)(map, row.recipeId, row);
      const lastRunHTML = new Function('recipeRuns', 'scoutRelTime', 'artifactLabel', 'esc', 'recipeDrift', mkt.slice(a, b) + '\nreturn lastRunHTML;')(map, () => '', () => '', s => String(s), null);
      const said = id => lastRunHTML({ id });
      // (review 9.2: a cut reply did not finish — it wears the warn tone, never the failure's red)
      A.ok(/was cut short/.test(said('rc')) && /mkt-r-lastrun warn"/.test(said('rc')), 'a recipe whose last run the provider cut reads "was cut short" in the warn tone, never done nor the failure red (got ' + said('rc') + ')');
      A.ok(/errored/.test(said('rr')) && /mkt-r-lastrun bad"/.test(said('rr')), 'a recipe whose last run raised its own error reads "errored", never done (got ' + said('rr').replace(/<[^>]+>/g, '') + ')');
      A.ok(/· done/.test(said('ok')) && !/lastrun bad/.test(said('ok')), 'a recipe whose last run succeeded reads done');
      // review 9.2: an END-ONLY refusal (reason 'error', stamped 'refused') read "errored" — lastRunHTML's RunOutcome.reasonOf kept the bare 'error'
      A.ok(/· refused/.test(said('rx')) && !/errored/.test(said('rx')), 'a recipe whose last run was refused at its end only reads "refused", never "errored" (got ' + said('rx').replace(/<[^>]+>/g, '') + ')');
    }

    // the desk screen's idle view reads the agent's LAST history row (GET /api/runs): a cut reply is WAS CUT SHORT, a raised one FAILED
    {
      const D = require('../../frontend/app/deskscreen.js');
      const read = row => (typeof D._lastRunRead === 'function' ? D._lastRunRead(row) : { state: '(no _lastRunRead)', word: '' });
      const cutRow = { runId: 'c', agentId: 'agent', reason: 'done', outcome: 'cut_short', streamId: 's' };
      const raisedRow = { runId: 'f', agentId: 'agent', reason: 'done', outcome: 'failed', failureCode: 'run_failure', streamId: 's' };
      const okRow = { runId: 'o', agentId: 'agent', reason: 'done', outcome: 'succeeded', streamId: 's' };
      // (review r8: a cut reply did not FINISH — no failure: the warn lamp, never the failed red nor IDLE)
      A.ok(read(cutRow).state === 'warn' && read(cutRow).word === 'WAS CUT SHORT', 'the desk screen: an agent whose last run was cut reads WAS CUT SHORT in the warn lamp, never IDLE nor FAILED (got ' + JSON.stringify(read(cutRow)) + ')');
      A.ok(read(raisedRow).state === 'failed' && read(raisedRow).word === 'FAILED', 'the desk screen: a last run its own error outranked reads FAILED (got ' + JSON.stringify(read(raisedRow)) + ')');
      A.ok(read(okRow).state === 'done' && read(okRow).word === 'IDLE', 'the desk screen: a last run that succeeded reads IDLE (done)');
    }

    // `starnet watch` (bin/lib/station-commands.js) prints a run's end off GET /api/observe: a cut reply printed '■ done'
    {
      const { observerView } = require('../../sidecar/observer.js');
      const { makeWatchFormatter } = require('../../bin/lib/station-commands.js');
      const fmt = makeWatchFormatter({ agent: 'NOVA' });
      const printed = end => fmt({ name: 'agent.run.end', payload: observerView('agent.run.end', end, {}) }, 0).join(' ');
      A.ok(!/■ done/.test(printed(CUT)) && /cut_short/.test(printed(CUT)), '`starnet watch`: a provider-cut end never prints "■ done" (got ' + printed(CUT) + ')');
      A.ok(!/■ done/.test(printed(RAISED)), '`starnet watch`: a \'done\' end its own error outranked never prints "■ done" (got ' + printed(RAISED) + ')');
      A.ok(/■ done/.test(printed(DONE)), '`starnet watch`: a succeeded end prints "■ done"');
    }
  }

  // ---- review 4.3: the REPORT copies (a run's bare reason handed on as how it ended) and the one crate rule for a line that stopped ----
  {
    // run-history rows as the runstore keeps them: the stamped outcome, never a finishReason
    const CUT_ROW = { runId: 'r-cut', agentId: 'agent', reason: 'done', outcome: 'cut_short', turns: 1, usd: 0.01 };
    const RAISED_ROW = { runId: 'r-raised', agentId: 'agent', reason: 'done', outcome: 'failed', failureCode: 'incomplete_work', turns: 1, usd: 0.01 };
    const OK_ROW = { runId: 'r-ok', agentId: 'agent', reason: 'done', outcome: 'succeeded', turns: 1, usd: 0.01 };
    const srcOf = rel => (sidecarSourceFiles().find(f => f.rel.replace(/\\/g, '/') === rel) || {}).text || '';

    // the MCP bridge (sidecar/mcp/bridge-core.js): conversations_list promises each run's outcome, and projected the bare reason — an MCP
    // client was told a cut run and a run its own error outranked ended 'done', exactly like a clean one
    {
      const { makeBridge, makeEventQueue } = require('../../sidecar/mcp/bridge-core.js');
      const rows = [Object.assign({ title: 'cut', ts: 3, streamId: 's' }, CUT_ROW), Object.assign({ title: 'raised', ts: 2, streamId: 's' }, RAISED_ROW), Object.assign({ title: 'ok', ts: 1, streamId: 's' }, OK_ROW)];
      const bridge = makeBridge({ callSidecar: async () => ({ ok: true, status: 200, json: { runs: rows } }), queue: makeEventQueue({}) });
      const list = await bridge.callTool('conversations_list', {});
      const conv = id => ((list && list.conversations) || []).find(c => c.session_key === id) || {};
      A.ok(conv('r-cut').reason !== 'done' && conv('r-cut').outcome === 'cut_short', 'MCP conversations_list: a cut run never reads ended "done" and carries its outcome (got ' + JSON.stringify({ reason: conv('r-cut').reason, outcome: conv('r-cut').outcome }) + ')');
      A.ok(conv('r-raised').reason !== 'done' && conv('r-raised').outcome === 'failed' && conv('r-raised').failureCode === 'incomplete_work', 'MCP conversations_list: a run its own error outranked reads failed, with its code (got ' + JSON.stringify({ reason: conv('r-raised').reason, outcome: conv('r-raised').outcome, failureCode: conv('r-raised').failureCode }) + ')');
      A.ok(conv('r-ok').reason === 'done' && conv('r-ok').outcome === 'succeeded' && !('failureCode' in conv('r-ok')), 'MCP conversations_list: a succeeded run reads done / succeeded');
      const one = await bridge.callTool('conversation_get', { session_key: 'r-cut' });
      A.ok(one && one.reason !== 'done' && one.outcome === 'cut_short', 'MCP conversation_get: a cut run never reads ended "done" (got ' + JSON.stringify(one && { reason: one.reason, outcome: one.outcome }) + ')');
    }

    // station.test_line: the job's verdict said a step ended badly while every step read 'done' — each step is labelled by its outcome
    const { makeStationTools } = require('../../sidecar/tools/builtin/station.js');
    {
      const obj = { ok: false, error: 'a step did not finish cleanly', totalUsd: 0.03, replies: ['half'],
        runs: [Object.assign({ dockId: 'b3' }, RAISED_ROW), Object.assign({ dockId: 'b2' }, CUT_ROW), Object.assign({ dockId: 'b1' }, OK_ROW)] };   // newest first, as the route answers
      const station = { request: async verb => verb === 'station.line_ref'
        ? { ok: true, result: { lineId: 'L1', name: 'DRAFTS', crewed: true, steps: [{ id: 'b1', role: 'writer' }, { id: 'b2', role: 'editor' }, { id: 'b3', role: 'checker' }] } } : { ok: false, error: 'n/a' } };
      const out = await makeStationTools({ station, sampleLineJob: async () => ({ code: 200, obj }) }).testLineTool.run({ line: 'DRAFTS', job: 'write it' }, {});
      let J = {}; try { J = JSON.parse(String(out.content).split('\n')[0]); } catch (_) { J = {}; }
      const steps = J.steps || [];
      A.ok(J.status === 'problem' && steps.map(s => s.ended).join(',') === 'done,cut_short,error', 'station.test_line: a cut step and a step its own error outranked never read ended "done" (got ' + JSON.stringify(steps.map(s => s.ended)) + ')');
      A.ok(steps[2] && steps[2].failureCode === 'incomplete_work' && steps[0] && !('failureCode' in steps[0]), 'station.test_line: a failed step names its own code; a finished one names none');
    }

    // line-stats' bay docks feed station.layout / station.map (each bay's last run) and the bay lamp's seed after a reload: a cut bay read
    // `result: done, failed: false`, the same as a succeeded one, and a raised bay's lamp read FAILED · DONE
    {
      const { lineStats } = require('../../sidecar/routing/line-stats.js');
      const today = lineStats({ rows: [Object.assign({ dockId: 'b-cut', lineId: 'L1', ts: 30 }, CUT_ROW), Object.assign({ dockId: 'b-raised', lineId: 'L1', ts: 20 }, RAISED_ROW),
        Object.assign({ dockId: 'b-ok', lineId: 'L1', ts: 10 }, OK_ROW)], lines: [{ lineId: 'L1' }], since: 0 });
      const d = today.docks || {}, dk = id => d[id] || {};
      A.ok(dk('b-cut').reason === 'cut_short' && dk('b-cut').outcome === 'cut_short' && dk('b-raised').reason === 'error' && dk('b-raised').outcome === 'failed' && dk('b-ok').reason === 'done' && dk('b-ok').outcome === 'succeeded',
        'line-stats docks: each bay\'s last run keeps its outcome-aware reason and its outcome (got ' + JSON.stringify(d) + ')');
      const station = { request: async verb => verb === 'station.layout' ? { ok: true, result: { routing: { state: 'live' }, lines: [{ lineId: 'L1', name: 'DRAFTS', status: 'ready',
        starts: { schedules: [], channels: [], events: [] }, steps: [{ step: 1, propId: 'b-ok', role: 'WRITER' }, { step: 2, propId: 'b-cut', role: 'EDITOR' }, { step: 3, propId: 'b-raised', role: 'CHECKER' }] }] } } : { ok: false, error: 'n/a' } };
      const tools = makeStationTools({ station, layoutFacts: { today: () => today }, now: null });
      let lay = {}; try { lay = JSON.parse((await tools.layoutTool.run({}, {})).content); } catch (_) { lay = {}; }
      const said = (((lay.lines || [])[0] || {}).steps || []).map(s => s.lastRun);
      A.eq(said.join(','), 'done,cut_short,error', 'station.layout: a cut bay\'s and an error-outranked bay\'s last run never read "done" (got ' + JSON.stringify(said) + ')');
      let one = {}; try { one = JSON.parse((await tools.layoutTool.run({ line: 'L1' }, {})).content); } catch (_) { one = {}; }
      const lr = (((one.line || {}).steps || [])[1] || {}).lastRun || {};
      A.ok(lr.result === 'cut_short' && lr.failed === false && lr.unfinished === undefined, 'station.layout { line }: a cut bay\'s last run is result cut_short, counted in neither line count (got ' + JSON.stringify(lr) + ')');
      // the layout says what the line counted: its unfinished number, and a dead run that did not fail as unfinished
      const counted = { lines: [{ lineId: 'L1', runs: 3, shipped: 0, failed: 1, unfinished: 2, tests: 0, usdToday: 0, capUsdPerDay: 5, medianMs: null, spendDay: 'utc' }],
        docks: { 'b-ok': { runId: 'a', reason: 'budget', outcome: 'out_of_budget', failed: true }, 'b-cut': { runId: 'b', reason: 'refusal', failed: true }, 'b-raised': { runId: 'c', reason: 'error', outcome: 'failed', failed: true } } };
      const countedTools = makeStationTools({ station, layoutFacts: { today: () => counted }, now: null });
      let two = {}; try { two = JSON.parse((await countedTools.layoutTool.run({ line: 'L1' }, {})).content); } catch (_) { two = {}; }
      const flags = (((two.line || {}).steps || [])).map(x => [(x.lastRun || {}).failed, (x.lastRun || {}).unfinished === true]);
      A.eq(((two.line || {}).today || {}).unfinished, 2, 'station.layout: today carries the line\'s unfinished count');
      A.eq(flags, [[false, true], [false, true], [true, false]], 'station.layout { line }: a spend cap and a refusal are unfinished, a failure failed, as line-stats counts them (got ' + JSON.stringify(flags) + ')');
      const LW = require('../../frontend/app/linewatch.js');
      const w = LW.create({ entryDock: () => 'b-ok' });
      w.seedOutcomes(d);
      const raisedLamp = w.status('b-raised', 1);
      A.ok(raisedLamp.state === 'failed' && raisedLamp.reason === 'error' && w.status('b-cut', 1).state !== 'failed' && (w.lastOutcome('b-cut') || {}).reason === 'cut_short',
        'the bay lamp seeded after a reload: a raised bay reads FAILED · ERROR (never FAILED · DONE); a cut bay keeps cut_short (got ' + JSON.stringify({ raised: raisedLamp, cut: w.lastOutcome('b-cut') }) + ')');
    }

    // the diagnostics bundle's "Last run" (index.js collectDiagnosticsInput, sliced): a cut run's diagnostics said '— done'
    {
      const m = /lastRun: recent \? (\{[^\n]*?\}) : null,/.exec(srcOf('sidecar/index.js'));
      A.ok(!!m, 'fixture: the diagnostics bundle\'s last run is sliced from the sidecar');
      const lastRunOf = row => (m ? new Function('recent', 'RunOutcome', 'return ' + m[1] + ';')(row, RunOutcome) : {});
      A.eq([lastRunOf(CUT_ROW).status, lastRunOf(RAISED_ROW).status, lastRunOf(OK_ROW).status].join(','), 'cut_short,error,done', 'diagnostics: the last run\'s status is its outcome-aware end, never "done" for a cut or raised run');
    }

    // a BACKGROUND worker's settled record (team.dispatch / team.spawn background): its status read the outcome, its reason stayed the
    // loop's 'done' — the DELEGATED card said "failed · done", /api/overseer and the subagent_stop hook (child_reason) said it ended 'done'
    {
      const root43 = fs.mkdtempSync(path.join(os.tmpdir(), 'outcome-family-43-'));
      try {
        const subagents = makeSubagentManager({ fs, pathMod: path, file: path.join(root43, 'sub.json'), clock: { now: () => 1000 }, emit: () => {}, newId: counter() });
        const { dispatchTool, spawnTool } = makeOrchestrationTools({ runOnce: async () => ({ reason: 'done', finishReason: 'length', messages: say('half an answ'), usd: 0 }), roster: () => roster,
          key: 'k', model: 'lead', selfSystem: 'S', newId: counter(), subagents });
        const settledRec = async id => { for (let i = 0; i < 40 && !((subagents.get(id) || {}).completedAt); i++) await new Promise(r => setImmediate(r)); return subagents.get(id) || {}; };
        const handleOf = out => { try { return JSON.parse(out.content)[0] || {}; } catch (_) { return {}; } };
        const dRec = await settledRec(handleOf(await dispatchTool.run({ workers: [{ agentId: 'researcher', prompt: 'find X' }], background: true }, { agentId: 'lead', emit: () => {} })).id);
        A.ok(dRec.status === 'error' && dRec.reason === 'cut_short', 'a background team.dispatch worker the provider cut settles error / cut_short, never reason "done" (got ' + JSON.stringify({ status: dRec.status, reason: dRec.reason }) + ')');
        const sRec = await settledRec(handleOf(await spawnTool.run({ tasks: [{ prompt: 'check example.com' }], background: true }, { agentId: 'lead', emit: () => {} })).id);
        A.ok(sRec.status === 'error' && sRec.reason === 'cut_short', 'a background team.spawn clone the provider cut settles error / cut_short, never reason "done" (got ' + JSON.stringify({ status: sRec.status, reason: sRec.reason }) + ')');
      } finally { fs.rmSync(root43, { recursive: true, force: true }); }
    }

    // the `starnet run` receipt (bin/starnet.js, its line lifted): a cut run printed "■ done · the reply was cut short"
    {
      const m = /if \(summary\.proven\) log\((.+)\);\s*$/m.exec(fs.readFileSync(path.join(ROOT, 'bin/starnet.js'), 'utf8'));
      A.ok(!!m, 'fixture: the `starnet run` receipt line is lifted from bin/starnet.js');
      const receipt = s => (m ? new Function('summary', 'said', 'spend', 'RO', 'return ' + m[1] + ';')(s, s.outcome ? ' · ' + RunOutcome.line(s) : '', '', RunOutcome) : '');
      const sum = o => Object.assign({ proven: true, turns: 1, toolCalls: [], runId: 'r' }, o);
      const cutSaid = receipt(sum({ reason: 'done', finishReason: 'length', outcome: 'cut_short' })), raisedSaid = receipt(sum({ reason: 'done', outcome: 'failed', failureCode: 'run_failure' }));
      A.ok(/^■ cut_short/.test(cutSaid) && /^■ error/.test(raisedSaid), '`starnet run`: a cut or error-outranked run\'s receipt never leads with "■ done" (got ' + JSON.stringify([cutSaid, raisedSaid]) + ')');
      A.ok(/^■ done/.test(receipt(sum({ reason: 'done', outcome: 'succeeded' }))), '`starnet run`: a succeeded run\'s receipt reads "■ done"');
    }

    // a SEND TO hand-off's shared result and a line job's stored step (linejobs normRun) keep
    // the step's own failureCode: the WORKFLOWS step label read "failed (run_failure)" for a step that failed with its own code
    {
      const hsrc = srcOf('sidecar/routing/handoff-runner.js');
      A.ok(/lineRunner\.settle\(job, \{ line: lo, runs,/.test(hsrc), 'the hand-off hands its exact run rows to the shared job settle');
      const projected = require('../../sidecar/routing/line-runner.js').outcomeOf({ runs: [Object.assign({ dockId: 'b1', streamId: 's1' }, RAISED_ROW)] }).runs;
      A.ok(projected[0] && projected[0].failureCode === 'incomplete_work' && !('finishReason' in projected[0]), 'the shared job result keeps the step failureCode without inventing terminal evidence');
      const LineJobs = require('../../sidecar/routing/linejobs.js');
      let st = LineJobs.start({ jobs: [] }, { id: 'job-43abcdef', line: 'L1', name: 'n', text: 't', streamId: 's1', at: 1 }).state;
      st = LineJobs.finish(st, 'job-43abcdef', { at: 2, usd: 0, output: '', status: 'problem', runs: projected.length ? projected : [Object.assign({ dockId: 'b1' }, RAISED_ROW)] }).state;
      const r0 = ((LineJobs.get(st, 'job-43abcdef') || {}).runs || [])[0] || {};
      A.eq(RunOutcome.line(RunOutcome.ofRow(r0)), 'failed (incomplete_work)', 'a line job\'s step record keeps the step\'s own failure code (got ' + JSON.stringify(r0) + ')');
    }

    // ONE crate rule for a work line that stopped short (a downstream hop failed, a ceiling, a refusal) or whose joiner sent on PARTIAL
    // (routing/line-fire.js lineDelivered): the channel hub settled such a reply ok and its crate rode to the OUTBOX, while the trigger and
    // SEND TO runners, the sample route and chain.js's own line-output receipt refused it. An UNAPPROVED loop still reached its OUTBOX.
    {
      const { makeChannelHub } = require('../../sidecar/channels/hub.js');
      const LineFire = require('../../sidecar/routing/line-fire.js');
      const hubStore = () => { const hist = new Map(); return { loadHistory: a => (hist.get(a) || []).slice(), appendTurn(a, role, content) { const arr = hist.get(a) || []; arr.push({ role, content }); hist.set(a, arr); return arr; }, getChatRecord: () => undefined }; };
      const settledOver = async line => {
        const seen = []; let n = 0;
        const hub = makeChannelHub({ store: hubStore(), send: () => Promise.resolve({ ok: true, messageId: 'm1' }), secrets: () => ({ key: 'k', model: 'm' }), classify: () => true, emit: () => {}, newId: () => 'hub-run-' + (++n),
          runOnce: async (o) => {
            o.emit('agent.run.start', { agentId: o.agentId, runId: o.runId, trigger: 'event', model: o.model });
            o.emit('agent.token', { agentId: o.agentId, runId: o.runId, delta: 'a draft' });
            o.emit('agent.run.end', { agentId: o.agentId, runId: o.runId, reason: 'done', outcome: 'succeeded', turns: 1, usd: 0 });
          },
          chain: { stopNote: r => LineFire.lineStopNote(r), advance: async () => line } });
        await hub.onInbound({ channel: 'telegram', chatId: '555', chatType: 'dm', userId: 'u1', text: 'write the summary', messageId: '1', ts: 1 }, { onSettled: s => seen.push(s && s.ok) });
        return seen.join(',') || '(never settled)';
      };
      const hop = who => ({ agentId: who, usd: 0, ms: 1 });
      const LINES = [
        ['a line whose downstream hop failed', { text: 'draft', agentId: 'editor', hops: [hop('editor')], usd: 0, stopped: 'EDITOR failed: its run failed (rate_limit)' }, false],
        ['a line whose joiner sent on partial', { text: 'joined', agentId: 'joiner', hops: [hop('joiner')], usd: 0, stopped: null, partial: 'branch B never arrived' }, false],
        ['a line whose review loop ran out unapproved (it still reached its OUTBOX)', { text: 'final', agentId: 'pub', hops: [hop('pub')], usd: 0, stopped: null, unapproved: 'the reviewer never approved' }, true],
        ['a line that ran clean', { text: 'final', agentId: 'pub', hops: [hop('pub')], usd: 0, stopped: null }, true]];
      for (const [said, line, delivered] of LINES) {
        A.eq(await settledOver(line), String(delivered), 'a channel reply after ' + said + ' settles ' + (delivered ? 'ok' : 'NOT ok: its crate never rides to the OUTBOX'));
      }
      // the routine's two paths settle their crate through fireOutcome .crate (the invariant table drives the real scheduled fire and Run Now);
      // the fire's own RECORD is unchanged: a stopped line still records the entry run's outcome with its stop facts (quick win 25)
      const { fireOutcome } = require('../../sidecar/cron-driver.js');
      const fired = line => fireOutcome({ reason: 'done', end: { reason: 'done', outcome: 'succeeded' }, buf: 'x', line: LineFire.lineFacts(line) }, null);
      const crates = LINES.map(([, line]) => fired(line).crate);
      A.eq(crates.join(' '), 'line_stopped line_stopped done done', 'a routine\'s fire settles its crate "done" only when its line delivered the whole job (got ' + crates.join(' ') + ')');
      A.ok(LINES.every(([, line]) => fired(line).errMsg === null && fired(line).outcome === 'succeeded'), 'a routine whose line stopped keeps its record as before: the entry run\'s outcome, the line\'s stop facts beside it');
    }
  }

  // ---- review 5.1: the REASON a routine's fire hands on (cron.result and its record), and the third worker settle site (team.resume) ----
  // No line-regex sees these: cron.result's reason was a local (baseReason), the page's session marker took it as a function argument,
  // routine.list read `.lastReason`, and team.resume's reason was a ternary over `(repaired || result).reason`.
  {
    const cron = require('../../sidecar/cron.js');
    const cronStore = require('../../sidecar/cron-store.js');
    const { makeCronDriver } = require('../../sidecar/cron-driver.js');
    const LineFire = require('../../sidecar/routing/line-fire.js');
    const HELD = 'the reviewer at the gate review answered VERDICT: blocked, so the work is held there';
    // run-history rows as the runstore keeps them (the stamped outcome, no error field)
    const CUT_ROW = { reason: 'done', outcome: 'cut_short', turns: 1, usd: 0.01 };
    const RAISED_ROW = { reason: 'done', outcome: 'failed', failureCode: 'incomplete_work', turns: 1, usd: 0.01 };
    const FIRES = {
      cut: [{ reason: 'done', finishReason: 'length', outcome: 'cut_short' }, null, null, 'cut_short'],
      raised: [{ reason: 'done', outcome: 'failed', failureCode: 'incomplete_work' }, { message: 'the image task is unmet', failureCode: 'incomplete_work' }, null, 'error'],
      held: [{ reason: 'done', outcome: 'succeeded' }, null, { text: 'All done.', hops: [{ agentId: 'reviewer', dockId: 'review' }], stopped: HELD, blocked: HELD, usd: 0 }, 'blocked'],
      ok: [{ reason: 'done', outcome: 'succeeded' }, null, null, 'done']
    };
    // a due routine through the REAL cron driver (its run ends as given, its work line after it); or the same run settled the way Run Now
    // settles it (sidecar/index.js handleCronRun: its tee's state, the line folded in, then cronDriver.settleRun — the invariant table
    // drives handleCronRun's own slices)
    async function fire(kind, viaRunNow) {
      const [end, err, line] = FIRES[kind];
      const T0 = 1700000000000;
      let store = [cronStore.makeJob({ id: 'j1', prompt: 'do it', agentId: 'cron_j1', schedule: cron.parseSchedule('every 1m', T0) }, { id: 'j1', now: T0 })];
      const events = []; let n = 0;
      const driver = makeCronDriver({ getJobs: () => store, setJobs: j => { store = j; return true; },
        runOnce: o => {
          o.emit('agent.token', { runId: o.runId, agentId: o.agentId, delta: 'half an answer' });
          if (err) o.emit('agent.run.error', Object.assign({ runId: o.runId, agentId: o.agentId }, err));
          o.emit('agent.run.end', Object.assign({ runId: o.runId, agentId: o.agentId, turns: 1, usd: 0 }, end));
          return Promise.resolve();
        },
        advanceChain: line ? () => Promise.resolve(line) : undefined, placeWorkitem: () => {}, settleWorkitem: () => {},
        emit: (name, payload) => events.push({ name, payload }), newId: () => 'cr-' + (++n), newAbort: () => new AbortController(),
        now: () => T0 + 60000, getKey: () => 'sk-test', defaultModel: 'test/model', persona: 'PERSONA', maxRunMs: 480000 });
      if (viaRunNow) {
        const runId = 'rn-' + kind;
        driver.leases.set('j1', { runId, startedAt: T0, heartbeatAt: T0, ac: new AbortController(), isOnce: false });
        const state = { buf: 'half an answer', errMsg: err ? err.message : null, failureCode: err ? err.failureCode : '', reason: end.reason, end: Object.assign({ runId }, end), transient: false, usd: 0, toolsRan: 0 };
        if (line) LineFire.foldLineIntoFire(state, line);
        driver.settleRun('j1', runId, state, null);
      } else driver.applyTick(T0 + 60000);
      for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r));
      return { result: events.filter(e => e.name === 'cron.result').map(e => e.payload).pop() || {}, job: cronStore.getJob(store, 'j1') || {} };
    }
    const worldSrc = fs.readFileSync(path.join(ROOT, 'frontend/app/world.js'), 'utf8');
    // (review r7: the toast's words are the cron.result listener's own — a stop is decided before it, an auto-pause rides beside it — so the
    // listener is sliced whole, as the 6.2 fold below slices it)
    const hudAt = worldSrc.indexOf("U.bus.on('cron.result', p => {");
    const hudSrc = hudAt < 0 ? '' : worldSrc.slice(hudAt, worldSrc.indexOf('\n    });', hudAt) + '\n    });'.length);
    A.ok(!!hudSrc, 'fixture: the HUD\'s cron.result listener is lifted from world.js');
    let hudOn = null; const hudSaid = [];
    if (hudSrc) new Function('U', 'hudNote', 'RunOutcome', hudSrc)({ bus: { on: (n, fn) => { if (n === 'cron.result') hudOn = fn; } } }, (txt, cls) => hudSaid.push([txt, cls]), RunOutcome);
    const toast = p => { hudSaid.length = 0; if (hudOn) hudOn(p); const w = hudSaid.find(x => x[1] === 'warn'); return w ? w[0] : ''; };
    const fired = {};
    for (const kind of Object.keys(FIRES)) {
      const want = FIRES[kind][3];
      for (const viaRunNow of [false, true]) {
        const path_ = viaRunNow ? 'Run Now' : 'the scheduled fire';
        const { result, job } = await fire(kind, viaRunNow);
        if (!viaRunNow) fired[kind] = { result, job };
        A.ok(result.outcome === (kind === 'ok' ? 'ok' : 'failed') && result.reason === want && job.lastReason === want,
          path_ + ': a ' + kind + ' fire\'s cron.result and record name its end as ' + want + (kind === 'ok' ? '' : ', never "done"') + ' (got ' + JSON.stringify({ outcome: result.outcome, reason: result.reason, lastReason: job.lastReason }) + ')');
        // (review r8: a cut or held fire did not FINISH — "⚠ schedule did not finish — <its outcome's words>", never "✕ schedule failed"; a raised one failed)
        const toastWant = kind === 'raised' ? '✕ schedule failed — ' + want : '⚠ schedule did not finish — ' + RunOutcome.line({ outcome: want === 'cut_short' ? 'cut_short' : 'blocked' });
        if (kind !== 'ok') A.eq(toast(result), toastWant, path_ + ': the HUD toast for a ' + kind + ' fire never reads "schedule failed — done", and a cut or held fire is no failure');
      }
    }

    // routine.list / routine.manage (packJob) — the lead-facing record: lastStatus 'error' beside lastReason 'done', and no outcome
    {
      const { makeRoutineTools } = require('../../sidecar/tools/builtin/routines.js');
      const base = { name: 'digest', agentId: 'cron_j1', enabled: true, lastRunAt: '2023-11-14T22:14:20.000Z' };
      const jobs = [Object.assign({}, fired.cut.job, { id: 'settled-cut' }),
        Object.assign({ id: 'stored-cut', lastStatus: 'error', lastReason: 'done', lastOutcome: 'cut_short', lastError: 'the reply was cut short before it finished' }, base),   // a record written before 5.1
        Object.assign({ id: 'older-raised', lastStatus: 'error', lastReason: 'done', lastError: 'the image task is unmet' }, base),   // a record older than the outcome code
        Object.assign({ id: 'clean', lastStatus: 'ok', lastReason: 'done', lastOutcome: 'succeeded' }, base)];
      let listed = [];
      try { listed = JSON.parse((await makeRoutineTools({ listJobs: () => jobs }).listTool.run({}, { agentId: 'agent' })).content).jobs || []; } catch (_) { listed = []; }
      const one = id => listed.find(j => j && j.id === id) || {};
      A.ok(one('settled-cut').lastReason === 'cut_short' && one('settled-cut').lastOutcome === 'cut_short' && one('stored-cut').lastReason === 'cut_short' && one('stored-cut').lastOutcome === 'cut_short',
        'routine.list: a routine whose last fire the provider cut reads lastReason cut_short with its outcome, never "done" (got ' + JSON.stringify(['settled-cut', 'stored-cut'].map(id => ({ lastReason: one(id).lastReason, lastOutcome: one(id).lastOutcome }))) + ')');
      A.ok(one('older-raised').lastReason === 'error' && one('clean').lastReason === 'done' && one('clean').lastOutcome === 'succeeded',
        'routine.list: a failed record older than the outcome code reads error; a clean one reads done (got ' + JSON.stringify([one('older-raised').lastReason, one('clean').lastReason]) + ')');
      // review 9.3 (B3-CD663-01): a record a PRE-LANE station settled — lastStatus 'error' beside the fire's own end word, no outcome (cron-driver
      // markRun and cron-store at d5024f5a2) — keeps that word. packJob invented a 'failed' stamp from the coarse status, and since RunOutcome.reasonOf
      // honours a stamp its reason contradicts, a stop, a limit, a refusal, a question and an empty reply each listed lastReason 'error'. Only a 'done'
      // beside 'error' is the failure the status names; a stamped record's outcome still decides
      const LEGACY = ['cancelled', 'budget', 'max_iters', 'refusal', 'clarifying', 'empty', 'interrupted', 'cut_short', 'blocked'];
      const olds = LEGACY.map(r => Object.assign({ id: 'legacy-' + r, lastStatus: 'error', lastReason: r, lastError: 'run ended without completion: ' + r }, base))
        .concat([Object.assign({ id: 'legacy-done', lastStatus: 'error', lastReason: 'done', lastError: 'the image task is unmet' }, base),
          Object.assign({ id: 'stamped-refused', lastStatus: 'error', lastReason: 'error', lastOutcome: 'refused', lastFailureCode: 'content_policy_blocked' }, base),
          Object.assign({ id: 'stamped-failed', lastStatus: 'error', lastReason: 'error', lastOutcome: 'failed', lastFailureCode: 'rate_limit' }, base),
          Object.assign({ id: 'stamped-stop', lastStatus: 'error', lastReason: 'cancelled', lastOutcome: 'stopped' }, base),
          Object.assign({ id: 'stamped-budget', lastStatus: 'error', lastReason: 'budget', lastOutcome: 'out_of_budget' }, base)]);
      let oldListed = [];
      try { oldListed = JSON.parse((await makeRoutineTools({ listJobs: () => olds }).listTool.run({}, { agentId: 'agent' })).content).jobs || []; } catch (_) { oldListed = []; }
      const old = id => oldListed.find(j => j && j.id === id) || {};
      const flattened = LEGACY.filter(r => old('legacy-' + r).lastReason !== r);
      A.ok(oldListed.length === olds.length && !flattened.length && old('legacy-cancelled').lastStatus === 'stopped' && old('legacy-done').lastReason === 'error'
        && old('stamped-refused').lastReason === 'refusal' && old('stamped-failed').lastReason === 'error' && old('stamped-stop').lastReason === 'cancelled'
        && old('stamped-stop').lastStatus === 'stopped' && old('stamped-budget').lastReason === 'budget',
        'review 9.3: routine.list says a pre-lane record\'s own end — a stop (lastStatus stopped), a limit, a refusal, a question, an empty reply — never the \'error\' its coarse status names; a done beside error still reads error and a stamped record its outcome (flattened: ' + JSON.stringify(flattened) + '; got ' + JSON.stringify(oldListed.map(j => [j.id, j.lastStatus, j.lastReason])) + ')');
      // the page's WorkView.routineView over the same stored record
      const WorkView = require('../../frontend/app/workview.js');
      A.eq(WorkView.routineView(jobs[1], true).last, 'Last run: the reply was cut short', 'WorkView: a cut routine\'s last run never reads "Last run: done"');
    }

    // the routine's own COMMS session (frontend/app/autosessions.js): its failure marker for the LIVE cron.result, and for the run-history row
    // the boot backfill and the busy reconcile read after a reload (a row keeps no error field: `run.error || run.reason` wrote "— done")
    {
      const saved = { Workstreams: global.Workstreams, Channels: global.Channels, App: global.App, fetch: global.fetch };
      const sessions = new Map(); let busy = [];
      global.Workstreams = { get: id => sessions.get(id) || null, adopt: row => { if (!sessions.has(row.id)) sessions.set(row.id, Object.assign({ history: [] }, row)); return sessions.get(row.id); },
        appendRun: () => {}, noteRunEnd: () => {}, activeId: () => '' };
      global.Channels = { begin: id => { busy.push(id); }, end: id => { busy = busy.filter(x => x !== id); }, isBusy: id => busy.indexOf(id) >= 0, busyIds: () => busy.slice(), setStatus: () => {} };
      global.App = { persist: () => {}, refreshRail: () => {} };
      const rowOf = (runId, o) => Object.assign({ runId, streamId: 'cron-' + runId, agentId: 'agent', title: 'digest', ts: 5 }, o);
      const BOOT = [rowOf('bootcut', CUT_ROW), rowOf('bootraised', RAISED_ROW)];
      const BUSY = [rowOf('busycut', CUT_ROW)];
      global.fetch = async url => {
        if (url === '/api/cron') return { ok: true, json: async () => ({ jobs: [] }) };
        if (url.indexOf('/api/runs?') === 0) { const m = /runId=([^&]+)/.exec(url); return { ok: true, json: async () => ({ runs: m ? BUSY.filter(r => r.runId === decodeURIComponent(m[1])) : BOOT }) }; }
        if (url.indexOf('/api/transcript?') === 0) return { ok: true, json: async () => ({ turns: [{ role: 'user', content: 'do it' }, { role: 'assistant', content: 'half an answ' }] }) };
        throw new Error('unexpected request: ' + url);
      };
      let AutoSessions = null;
      try {
        AutoSessions = require('../../frontend/app/autosessions.js').AutoSessions;
        const I = AutoSessions._internals;
        const marker = id => ((sessions.get(id) || {}).history || []).filter(m => m && m.sys).map(m => m.content).join(' | ');
        await I.completeSession('livecut', fired.cut.result.outcome, fired.cut.result.reason);   // onResult(cron.result), as the driver emits it
        await I.backfill({ sleep: () => Promise.resolve() });
        sessions.set('cron-busycut', { id: 'cron-busycut', agentId: 'agent', history: [{ role: 'user', content: 'do it' }] }); busy = ['cron-busycut'];
        if (typeof I.reconcileBusy === 'function') await I.reconcileBusy();
        const said = { live: marker('cron-livecut'), boot: marker('cron-bootcut'), raised: marker('cron-bootraised'), busy: marker('cron-busycut') };
        const CUT_MARK = '⚠ Schedule did not finish — the reply was cut short';   // review r8: a cut fire did not finish — never "Schedule failed"
        A.ok(said.live === CUT_MARK && said.boot === CUT_MARK && said.raised === '⚠ Schedule failed — error' && said.busy === CUT_MARK,
          'the routine\'s session: a cut or raised fire\'s marker never reads "Schedule failed — done", live, after the boot backfill or after the busy reconcile (got ' + JSON.stringify(said) + ')');
      } finally {
        if (AutoSessions && AutoSessions.reset) AutoSessions.reset();   // stops the bounded reconcile poll a fire armed
        for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete global[k]; else global[k] = saved[k]; }
      }
    }

    // team.resume (orchestration.js resumeRunnerFor) — the third settle site of a background worker: a resumed generation the provider cut
    // settled error / 'done' (the DELEGATED card's "failed · done"), and its durable delivery was finalized 'done', so team.subagents
    // { runId } answered "recorded: researcher done"
    {
      const rootR = fs.mkdtempSync(path.join(os.tmpdir(), 'outcome-family-51-'));
      try {
        let next = { reason: 'error', messages: say('boom'), usd: 0 };   // the first generation fails, so it can be resumed
        const finals = [];
        const subagents = makeSubagentManager({ fs, pathMod: path, file: path.join(rootR, 'sub.json'), clock: { now: () => 1000 }, emit: () => {}, newId: counter() });
        const tools = makeOrchestrationTools({ runOnce: async () => next, roster: () => roster, key: 'k', model: 'lead', selfSystem: 'S', newId: counter(), subagents,
          finalizeDispatchDelivery: async (runId, env) => { finals.push(env); } });
        const tool = name => Object.values(tools).find(t => t && t.name === name);
        let id = '';
        try { id = (JSON.parse((await tools.dispatchTool.run({ workers: [{ agentId: 'researcher', prompt: 'find X' }], background: true }, { agentId: 'lead', emit: () => {} })).content)[0] || {}).id || ''; } catch (_) { id = ''; }
        for (let i = 0; i < 60 && !((subagents.get(id) || {}).completedAt); i++) await new Promise(r => setImmediate(r));
        const first = subagents.get(id) || {};
        next = { reason: 'done', finishReason: 'length', messages: say('half an answ'), usd: 0 };   // the RESUMED run is cut by the provider
        await tool('team.resume').run({ id }, { agentId: 'lead', emit: () => {}, runId: 'lead-run' });
        for (let i = 0; i < 60; i++) { const c = subagents.get(id) || {}; if (c.completedAt && c.generation > first.generation) break; await new Promise(r => setImmediate(r)); }
        const again = subagents.get(id) || {};
        A.ok(again.generation > first.generation && again.status === 'error' && again.reason === 'cut_short', 'team.resume: a resumed worker the provider cut settles error / cut_short, never reason "done" (got ' + JSON.stringify({ generation: again.generation, status: again.status, reason: again.reason }) + ')');
        const env = finals[finals.length - 1] || {};
        A.eq(env.reason, 'cut_short', 'team.resume: the resumed worker\'s durable delivery is finalized cut_short, never "done"');
        const row = { runId: 'w-run-2', agentId: 'researcher', delegatedBy: 'lead', parentRunId: 'lead-run', reason: 'done', outcome: 'cut_short', dispatchDelivery: Object.assign({}, env) };
        const lookup = makeOrchestrationTools({ runOnce: async () => null, roster: () => new Map(), key: 'k', model: 'm', newId: () => 'x', runRecord: rid => (rid === row.runId ? row : null), subagents: { list: () => [] } });
        const verify = async r => { row.dispatchDelivery = r; const t = Object.values(lookup).find(x => x && x.name === 'team.subagents'); return (await t.run({ runId: 'w-run-2' }, { agentId: 'lead', runId: 'lead-run' })).summary; };
        const said = [await verify(Object.assign({}, env)), await verify({ state: 'final', reason: 'done', repairRunId: '' })];   // the resume's envelope; one finalized before 5.1
        A.ok(said.every(s => s === 'recorded: researcher cut_short'), 'team.subagents { runId }: a resumed worker the provider cut is never "recorded: researcher done" (got ' + JSON.stringify(said) + ')');
      } finally { fs.rmSync(rootR, { recursive: true, force: true }); }
    }

    // ---- review 5.2 (it reuses the real fires above) ----
    // a HELD fire's COMMS session after a reload and after a busy reconcile. The live cron.result says failed / blocked, but the fire's ENTRY
    // run ended clean, so its run-history row reads 'succeeded' (a hold is a work line's outcome, never one run's: RunOutcome.ofLine): the
    // backfill and the reconcile settled the session from that row, so it flipped back to a success. The fire's outcome is its routine's record.
    {
      const saved = { Workstreams: global.Workstreams, Channels: global.Channels, App: global.App, fetch: global.fetch };
      const WS = require('../../frontend/app/workstreams.js');
      WS.reset();
      let busy = [];
      global.Workstreams = WS;
      global.Channels = { begin: id => { busy.push(id); }, end: id => { busy = busy.filter(x => x !== id); }, isBusy: id => busy.indexOf(id) >= 0, busyIds: () => busy.slice(), setStatus: () => {} };
      global.App = { persist: () => {}, refreshRail: () => {} };
      // each routine's record as the real driver settled it above (lastStatus / lastReason / lastOutcome), named after one fire here
      const recordOf = (id, kind, lastRunId, extra) => Object.assign({}, fired[kind].job, { id, name: 'digest', agentId: 'agent', prompt: 'do it', lastRunId }, extra || {});
      let JOBS = [recordOf('jlive', 'held', 'heldlive'), recordOf('jold', 'ok', 'newer'), recordOf('jaway', 'held', 'heldaway'), recordOf('jok', 'ok', 'okaway'),
        recordOf('jbusy', 'ok', 'prev', { inFlight: true })];   // jbusy: its held fire is still running its line (the entry run's row has landed)
      // the entry run's row, as the runstore keeps it: the run itself succeeded
      const entryRow = (runId, job) => ({ runId, streamId: 'cron-' + runId, agentId: 'agent', cronJobId: job, title: 'do it', reason: 'done', outcome: 'succeeded', turns: 1, usd: 0, ts: 5 });
      const BOOT = [entryRow('heldlive', 'jlive'), entryRow('heldold', 'jold'), entryRow('heldaway', 'jaway'), entryRow('okaway', 'jok')];
      const ALL = BOOT.concat([entryRow('heldbusy', 'jbusy')]);
      global.fetch = async url => {
        if (url === '/api/cron') return { ok: true, json: async () => ({ jobs: JOBS }) };
        if (url.indexOf('/api/runs?') === 0) { const m = /runId=([^&]+)/.exec(url); return { ok: true, json: async () => ({ runs: m ? ALL.filter(r => r.runId === decodeURIComponent(m[1])) : BOOT }) }; }
        if (url.indexOf('/api/transcript?') === 0) return { ok: true, json: async () => ({ turns: [{ role: 'user', content: 'do it' }, { role: 'assistant', content: 'All done.' }] }) };
        throw new Error('unexpected request: ' + url);
      };
      let AutoSessions = null;
      try {
        AutoSessions = require('../../frontend/app/autosessions.js').AutoSessions;
        const I = AutoSessions._internals;
        const view = runId => { const w = WS.get('cron-' + runId) || {}; return { ok: w.lastRunOk, marker: (w.history || []).filter(m => m && m.sys).map(m => m.content).join(' | '), busy: busy.indexOf('cron-' + runId) >= 0 }; };
        // live, the page open: the fire's own cron.result (the real driver's, above)
        await I.completeSession('heldlive', fired.held.result.outcome, fired.held.result.reason);
        await I.completeSession('heldold', fired.held.result.outcome, fired.held.result.reason);   // its routine has fired again since (jold: 'newer')
        const live = view('heldlive');
        await I.backfill({ sleep: () => Promise.resolve() });   // the reload; heldaway / okaway fired while the page was closed
        I.beginSession('heldbusy', { id: 'jbusy', name: 'digest', agentId: 'agent', prompt: 'do it' });   // cron.fire; its cron.result is then lost
        await I.reconcileBusy();
        const inFlight = view('heldbusy');
        JOBS = JOBS.map(j => (j.id === 'jbusy' ? recordOf('jbusy', 'held', 'heldbusy') : j));   // the line's reviewer held it: the fire settles
        await I.reconcileBusy();
        const got = { live, reload: view('heldlive'), older: view('heldold'), away: view('heldaway'), inFlight, reconciled: view('heldbusy'), clean: view('okaway') };
        const HELD_MARK = '⚠ Schedule did not finish — held: the work was not accepted';   // review r8: a held fire is no failure — and never a success
        A.ok(live.ok == null && live.marker === HELD_MARK, 'fixture: a held fire\'s live cron.result fails its session (got ' + JSON.stringify(live) + ')');
        A.ok(got.reload.ok == null && got.older.ok == null && got.reload.marker === HELD_MARK && got.older.marker === HELD_MARK,
          'a held fire\'s session stays failed after a reload: its routine\'s record holds the fire\'s outcome, and an entry run\'s row (an older fire\'s) never clears it (got ' + JSON.stringify({ reload: got.reload, older: got.older }) + ')');
        A.ok(got.away.ok == null && got.away.marker === HELD_MARK, 'a held fire that ran while the page was closed reads "' + HELD_MARK + '" after the backfill, never a success (got ' + JSON.stringify(got.away) + ')');
        A.ok(inFlight.busy === true && inFlight.ok == null && !inFlight.marker, 'the busy reconcile leaves a fire whose routine is still in flight busy: its entry run\'s row is no settlement (got ' + JSON.stringify(inFlight) + ')');
        A.ok(got.reconciled.ok == null && got.reconciled.marker === HELD_MARK && !got.reconciled.busy, 'the busy reconcile settles a held fire by its record: "' + HELD_MARK + '", never a success (got ' + JSON.stringify(got.reconciled) + ')');
        A.ok(got.clean.ok === true && !got.clean.marker, 'a clean fire that ran while the page was closed settles ok, with no failure marker (got ' + JSON.stringify(got.clean) + ')');
      } finally {
        if (AutoSessions && AutoSessions.reset) AutoSessions.reset();   // stops the bounded reconcile poll the fire armed
        WS.reset();
        for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete global[k]; else global[k] = saved[k]; }
      }
    }

    // the crew's hand-off (orchestration.js earlierHandoff): a later worker in a SEQUENTIAL team.dispatch opens with what the earlier ones
    // returned, under "their finished output is your input". Its UNFINISHED mark read the bare reason, so a worker the provider cut (reason
    // 'done', its row's outcome cut_short) was handed on as finished work; a timeout's said so.
    {
      const crew = new Map([['researcher', { system: 'R', name: 'RESEARCHER', model: 'm' }], ['writer', { system: 'W', name: 'WRITER', model: 'm' }]]);
      const opening = async first => {
        const asks = [];
        const { dispatchTool } = makeOrchestrationTools({ runOnce: async o => { asks.push(o); return asks.length === 1 ? Object.assign({ messages: say('half an answ'), usd: 0 }, first) : { reason: 'done', messages: say('the email'), usd: 0 }; },
          roster: () => crew, key: 'k', model: 'lead', newId: counter() });
        await dispatchTool.run({ workers: [{ agentId: 'researcher', prompt: 'find X' }, { agentId: 'writer', prompt: 'write Y' }] }, { agentId: 'agent', signal: { aborted: false }, emit: () => {} });
        const text = ((asks[1] && asks[1].messages) || []).map(m => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n');
        const m = /— RESEARCHER[^\n]*:\n/.exec(text);
        return m ? m[0].trim() : '(no hand-off)';
      };
      const said = { cut: await opening({ reason: 'done', finishReason: 'length' }), clean: await opening({ reason: 'done' }) };
      A.ok(said.cut === '— RESEARCHER (UNFINISHED — the reply was cut short):' && said.clean === '— RESEARCHER:',
        'team.dispatch: a later worker is handed a cut worker\'s partial answer marked UNFINISHED (the reply was cut short), never as finished output; a succeeded worker\'s is unmarked (got ' + JSON.stringify(said) + ')');
    }

    // ---- review 5.3 (it reuses the real fires above, and the real cron-store reducers) ----
    // The 5.2 settle read a fire's outcome from its routine's lastStatus. A config block (markBlockedConfig: a missing model or credential,
    // a delivery channel not connected at tick time) and an unfireable mark (markUnfireable) run no fire, yet write lastStatus 'error' beside
    // the PREVIOUS fire's lastRunId — so a clean fire's session failed on the next reload ("⚠ Schedule failed — blocked_config" when the page
    // was closed) and stayed failed after the routine's next good fire. A stopped fire read "⚠ Schedule failed — cancelled" after a reload. An
    // older fire settled from its row gave no verdict for a step-limit / budget / refused / empty row. A reload while a fire's work line still
    // ran settled it ok from its entry row and cleared busy; the busy reconcile's bounded poll expired under a long line; and a session a row
    // had settled ok kept a red lamp over a clean-looking transcript once its fire's record said it was held.
    {
      const saved = { Workstreams: global.Workstreams, Channels: global.Channels, App: global.App, fetch: global.fetch, setInterval: global.setInterval, clearInterval: global.clearInterval };
      const WS = require('../../frontend/app/workstreams.js');
      WS.reset();
      let busy = [], tick = null;
      global.Workstreams = WS;
      global.Channels = { begin: id => { busy.push(id); }, end: id => { busy = busy.filter(x => x !== id); }, isBusy: id => busy.indexOf(id) >= 0, busyIds: () => busy.slice(), setStatus: () => {} };
      global.App = { persist: () => {}, refreshRail: () => {} };
      global.setInterval = fn => { tick = fn; return 1; };   // the bounded reconcile poll, driven by hand below
      global.clearInterval = () => { tick = null; };
      const T = 1700000300000;
      const rec = (id, lastRunId, extra) => Object.assign({}, fired.ok.job, { id, name: 'digest', agentId: 'agent', prompt: 'do it', lastRunId }, extra || {});
      const after = (job, reduce) => cronStore.getJob(reduce([job]), job.id);
      const blockedAfter = (id, runId) => after(rec(id, runId), jobs => cronStore.markBlockedConfig(jobs, id, { fingerprint: 'no-model', reason: 'no model is configured', alerted: true }, { now: T }));
      const unfireableAfter = (id, runId) => after(rec(id, runId), jobs => cronStore.markUnfireable(jobs, id, { now: T }));
      // a fire someone STOPPED, settled as finishFire settles it (fireOutcome: outcome 'stopped'; the reason RunOutcome.reasonOf hands on)
      const stoppedAt = (id, runId) => after(rec(id, 'earlier'), jobs => cronStore.markRun(jobs, id, { runId, status: 'error', reason: 'cancelled', outcome: 'stopped', error: 'stopped before it finished', transient: false }, { now: T }));
      const row = (runId, job, o) => Object.assign({ runId, streamId: 'cron-' + runId, agentId: 'agent', cronJobId: job, title: 'do it', reason: 'done', outcome: 'succeeded', turns: 1, usd: 0, ts: 5 }, o || {});
      let JOBS = [rec('jblock', 'okblock'), rec('junfire', 'okunfire')];
      const BOOT = [row('okblock', 'jblock'), row('okunfire', 'junfire'), row('okblockaway', 'jblockaway'), row('okunfireaway', 'junfireaway'),
        row('stopaway', 'jstop', { reason: 'cancelled', outcome: 'stopped' }),
        row('oldlimit', 'jold3', { reason: 'max_iters', outcome: 'step_limit' }), row('oldbudget', 'jold3', { reason: 'budget', outcome: 'out_of_budget' }),
        row('oldrefused', 'jold3', { reason: 'refusal', outcome: 'refused', failureCode: 'model_refusal' }), row('oldempty', 'jold3', { reason: 'empty', outcome: 'empty' }),
        row('oldstop', 'jold3', { reason: 'cancelled', outcome: 'stopped' }),
        row('fly', 'jfly'), row('flyaway', 'jfly2'), row('flyold', 'jfly'), row('heldok', 'jheldok')];
      const ALL = BOOT.concat([row('okblockbusy', 'jblockbusy'), row('stopbusy', 'jstopbusy', { reason: 'cancelled', outcome: 'stopped' }), row('pollfly', 'jpoll')]);
      global.fetch = async url => {
        if (url === '/api/cron') return { ok: true, json: async () => ({ jobs: JOBS }) };
        if (url.indexOf('/api/runs?') === 0) { const m = /runId=([^&]+)/.exec(url); return { ok: true, json: async () => ({ runs: m ? ALL.filter(r => r.runId === decodeURIComponent(m[1])) : BOOT }) }; }
        if (url.indexOf('/api/transcript?') === 0) return { ok: true, json: async () => ({ turns: [{ role: 'user', content: 'do it' }, { role: 'assistant', content: 'All done.' }] }) };
        throw new Error('unexpected request: ' + url);
      };
      const flush = async () => { for (let i = 0; i < 40; i++) await new Promise(r => setImmediate(r)); };
      let AutoSessions = null;
      try {
        AutoSessions = require('../../frontend/app/autosessions.js').AutoSessions;
        AutoSessions.reset();
        const I = AutoSessions._internals;
        const view = runId => { const w = WS.get('cron-' + runId) || {}; return { ok: w.lastRunOk, marker: (w.history || []).filter(m => m && m.sys).map(m => m.content).join(' | '), busy: busy.indexOf('cron-' + runId) >= 0, exists: !!WS.get('cron-' + runId) }; };
        const job = id => ({ id, name: 'digest', agentId: 'agent', prompt: 'do it' });
        // the page open: two clean fires settle live (their cron.result), and three fires go busy (cron.fire), their results then lost
        await I.completeSession('okblock', fired.ok.result.outcome, fired.ok.result.reason);
        await I.completeSession('okunfire', fired.ok.result.outcome, fired.ok.result.reason);
        I.beginSession('okblockbusy', job('jblockbusy')); I.beginSession('stopbusy', job('jstopbusy')); I.beginSession('fly', job('jfly'));
        // a fire a row settled ok on an earlier page load, before its line's reviewer held it (the record now says blocked)
        const pre = WS.adopt({ id: 'cron-heldok', title: 'digest', agentId: 'agent', lane: 'active', history: [] });
        I.foldTurns(pre, [{ role: 'user', content: 'do it' }, { role: 'assistant', content: 'All done.' }], 'ok', 'done', true, 4);
        const preOk = view('heldok').ok;
        // then: each clean fire's routine is config-blocked or marked unfireable; one routine's fire is stopped; jold3 fired again since its
        // older rows; jfly's fire 'fly' (and jfly2's 'flyaway') still runs its work line, its entry run's row landed; jpoll's fire is in flight
        JOBS = [blockedAfter('jblock', 'okblock'), unfireableAfter('junfire', 'okunfire'), blockedAfter('jblockaway', 'okblockaway'), unfireableAfter('junfireaway', 'okunfireaway'),
          blockedAfter('jblockbusy', 'okblockbusy'), stoppedAt('jstop', 'stopaway'), stoppedAt('jstopbusy', 'stopbusy'), rec('jold3', 'newer3', { lastOutcome: 'succeeded' }),
          rec('jfly', 'prevfly', { inFlight: true, inFlightRunId: 'fly' }), rec('jfly2', 'prevfly2', { inFlight: true, inFlightRunId: 'flyaway' }),
          rec('jpoll', 'prevpoll', { inFlight: true, inFlightRunId: 'pollfly' }), Object.assign({}, fired.held.job, { id: 'jheldok', name: 'digest', agentId: 'agent', prompt: 'do it', lastRunId: 'heldok' })];
        const fixture = JOBS.filter(j => /^j(block|unfire)/.test(j.id)).every(j => j.lastStatus === 'error' && j.lastOutcome == null) && JOBS.find(j => j.id === 'jstop').lastOutcome === 'stopped';
        A.ok(fixture && preOk === true, 'fixture: the real reducers write lastStatus \'error\' with no outcome for a block / an unfireable mark, and \'stopped\' for a stopped fire; the pre-settled session reads ok');
        await I.backfill({ sleep: () => Promise.resolve() });   // the reload
        await I.reconcileBusy();
        const got = { block: view('okblock'), unfire: view('okunfire'), blockAway: view('okblockaway'), unfireAway: view('okunfireaway'), blockBusy: view('okblockbusy') };
        A.ok(Object.keys(got).every(k => got[k].ok === true && !got[k].marker && !got[k].busy),
          'a clean fire\'s session stays ok after its routine is config-blocked or marked unfireable — after a reload, a closed-page backfill and a busy reconcile (neither runs a fire; the record\'s lastStatus is no fire\'s outcome) (got ' + JSON.stringify(got) + ')');
        const stop = { away: view('stopaway'), busy: view('stopbusy') };
        A.ok(stop.away.ok == null && stop.busy.ok == null && !stop.away.marker && !stop.busy.marker && !stop.busy.busy,
          'a stopped fire is no verdict after a closed-page backfill and a busy reconcile, never "⚠ Schedule failed — cancelled" (got ' + JSON.stringify(stop) + ')');
        const older = { limit: view('oldlimit'), budget: view('oldbudget'), refused: view('oldrefused'), empty: view('oldempty'), stopped: view('oldstop') };
        A.ok(older.limit.ok == null && older.limit.marker === '⚠ Schedule did not finish — reached the step limit' && older.budget.ok == null && older.budget.marker === '⚠ Schedule did not finish — hit a spending limit'
          && older.refused.ok == null && older.refused.marker === '⚠ Schedule did not finish — the model declined the request' && older.empty.ok == null && older.empty.marker === '⚠ Schedule did not finish — the model sent back an empty reply'
          && older.stopped.ok == null && !older.stopped.marker,
          'an older fire settled from its row (its routine fired again since): a step-limit, budget, refused or empty row fails its session with why, a stop is no verdict (got ' + JSON.stringify(older) + ')');
        const fly = { open: view('fly'), away: view('flyaway'), olderFire: view('flyold') };
        A.ok(fly.open.busy && fly.open.ok == null && !fly.open.marker && fly.away.exists && fly.away.busy && fly.away.ok == null && !fly.away.marker && fly.olderFire.ok === true && !fly.olderFire.busy,
          'a reload while a fire\'s work line still runs leaves its session busy (or forms it busy, the page closed) — its entry run\'s row is no settlement — while an older fire of that routine still settles (got ' + JSON.stringify(fly) + ')');
        const held = view('heldok');
        A.ok(held.ok == null && held.marker === '⚠ Schedule did not finish — held: the work was not accepted', 'a session a row had settled ok says "⚠ Schedule failed — blocked" once its fire\'s record holds it, never a red lamp over a clean-looking transcript (got ' + JSON.stringify(held) + ')');
        // the routine fires again, cleanly: the session the block failed stays ok (a row never clears a settled failure — so it must never be failed)
        JOBS = JOBS.map(j => (j.id === 'jblock' ? rec('jblock', 'nextblock', { lastOutcome: 'succeeded' }) : j));
        await I.backfill({ sleep: () => Promise.resolve() });
        A.ok(view('okblock').ok === true && !view('okblock').marker, 'a clean fire\'s session is still ok after the block clears and the routine fires again (got ' + JSON.stringify(view('okblock')) + ')');
        // the bounded reconcile poll: a line longer than the poll, its cron.result lost — the station still reports the fire running
        I.beginSession('pollfly', job('jpoll'));
        const armed = typeof tick === 'function';
        for (let i = 0; i < 45 && typeof tick === 'function'; i++) { tick(); await flush(); }
        const longLine = { armed, stillPolling: typeof tick === 'function', busy: view('pollfly').busy };
        JOBS = JOBS.map(j => (j.id === 'jpoll' ? rec('jpoll', 'pollfly', { lastOutcome: 'succeeded' }) : j));   // the line delivers; the fire settles
        if (typeof tick === 'function') { tick(); await flush(); }
        const settled = view('pollfly');
        A.ok(longLine.armed && longLine.stillPolling && longLine.busy && settled.ok === true && !settled.busy,
          'the busy reconcile keeps its bounded poll alive while the station reports the fire running (past its 40 ticks), and settles the fire once its record does (got ' + JSON.stringify({ longLine, settled }) + ')');
      } finally {
        if (AutoSessions && AutoSessions.reset) AutoSessions.reset();
        WS.reset();
        for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete global[k]; else global[k] = saved[k]; }
      }
    }
    // ---- review 6.1 (the real cron-store reducers over the real driver's HELD record) ----
    // 5.3 settled a fire by its record only while the record's lastOutcome kept the fire's outcome. A config block (markBlockedConfig)
    // and an unfireable mark (markUnfireable) clear lastOutcome beside the PREVIOUS fire's lastRunId, so a HELD fire — its entry run's
    // row reads 'succeeded' (a hold is its line's, RunOutcome.ofLine) — fell back to that row and read ok once its routine was blocked:
    // after a closed-page backfill and a busy reconcile alike (5.2 and 5.3 drove a block only after a CLEAN fire). The fire's receipt
    // (cron-store lastFire: markRun / markInterrupted) stays bound to its runId; the away briefing and RUN HISTORY read it too (the table).
    {
      const saved = { Workstreams: global.Workstreams, Channels: global.Channels, App: global.App, fetch: global.fetch };
      const WS = require('../../frontend/app/workstreams.js');
      WS.reset();
      let busy = [];
      global.Workstreams = WS;
      global.Channels = { begin: id => { busy.push(id); }, end: id => { busy = busy.filter(x => x !== id); }, isBusy: id => busy.indexOf(id) >= 0, busyIds: () => busy.slice(), setStatus: () => {} };
      global.App = { persist: () => {}, refreshRail: () => {} };
      const T = 1700000400000;
      const heldAs = fired.held.job;   // the real driver's settlement of a held fire (lastReason / lastOutcome 'blocked')
      const base = id => Object.assign({}, heldAs, { id, name: 'digest', agentId: 'agent', prompt: 'do it', lastRunAt: null });
      // a held fire settled as finishFire settles it (markRun with the held record's own reason / outcome / error), under its own runId
      const settleHeld = (id, runId) => cronStore.markRun([base(id)], id, { runId, status: 'error', reason: heldAs.lastReason, outcome: heldAs.lastOutcome,
        failureCode: heldAs.lastFailureCode || undefined, error: heldAs.lastError || undefined, transient: false }, { now: T });
      const MARK = { block: jobs => cronStore.markBlockedConfig(jobs, jobs[0].id, { fingerprint: 'no-model', reason: 'no model is configured', alerted: true }, { now: T + 1 }),
        unfire: jobs => cronStore.markUnfireable(jobs, jobs[0].id, { now: T + 1 }) };
      const heldThen = (id, runId, how) => cronStore.getJob(MARK[how](settleHeld(id, runId)), id);
      // a fire whose process died mid-line (markInterrupted names it), then its routine is config-blocked
      const interruptedThen = (id, runId) => cronStore.getJob(MARK.block(cronStore.markInterrupted([base(id)], id, { runId, startedAt: T })), id);
      const row = (runId, job) => ({ runId, streamId: 'cron-' + runId, agentId: 'agent', cronJobId: job, title: 'do it', reason: 'done', outcome: 'succeeded', turns: 1, usd: 0, ts: 5 });
      let JOBS = [cronStore.getJob(settleHeld('jbusyheld', 'prevheld'), 'jbusyheld')];
      const BOOT = [row('awayblock', 'jawayblock'), row('awayunfire', 'jawayunfire'), row('awayint', 'jawayint')];
      const ALL = BOOT.concat([row('busyheld', 'jbusyheld')]);
      global.fetch = async url => {
        if (url === '/api/cron') return { ok: true, json: async () => ({ jobs: JOBS }) };
        if (url.indexOf('/api/runs?') === 0) { const m = /runId=([^&]+)/.exec(url); return { ok: true, json: async () => ({ runs: m ? ALL.filter(r => r.runId === decodeURIComponent(m[1])) : BOOT }) }; }
        if (url.indexOf('/api/transcript?') === 0) return { ok: true, json: async () => ({ turns: [{ role: 'user', content: 'do it' }, { role: 'assistant', content: 'All done.' }] }) };
        throw new Error('unexpected request: ' + url);
      };
      let AutoSessions = null;
      try {
        AutoSessions = require('../../frontend/app/autosessions.js').AutoSessions;
        AutoSessions.reset();
        const I = AutoSessions._internals;
        const view = runId => { const w = WS.get('cron-' + runId) || {}; return { ok: w.lastRunOk, marker: (w.history || []).filter(m => m && m.sys).map(m => m.content).join(' | '), busy: busy.indexOf('cron-' + runId) >= 0 }; };
        // the page open: the held fire goes busy (cron.fire), its cron.result is then lost to an SSE drop
        I.beginSession('busyheld', { id: 'jbusyheld', name: 'digest', agentId: 'agent', prompt: 'do it' });
        // then each routine's held (or interrupted) fire is followed by a config block or an unfireable mark — no fire runs; the page is closed
        JOBS = [heldThen('jbusyheld', 'busyheld', 'block'), heldThen('jawayblock', 'awayblock', 'block'), heldThen('jawayunfire', 'awayunfire', 'unfire'), interruptedThen('jawayint', 'awayint')];
        const fixture = JOBS.every(j => j && j.lastStatus === 'error' && j.lastOutcome == null && /^(busyheld|awayblock|awayunfire|awayint)$/.test(j.lastRunId))
          && JOBS[0].lastReason === 'blocked_config' && JOBS[2].lastReason === cronStore.UNFIREABLE_ERROR && heldAs.lastOutcome === 'blocked';
        A.ok(fixture, 'fixture: after a held (or interrupted) fire, the real block / unfireable reducers clear lastOutcome beside that fire\'s lastRunId (got ' + JSON.stringify(JOBS.map(j => j && ({ id: j.id, lastRunId: j.lastRunId, lastOutcome: j.lastOutcome, lastReason: j.lastReason }))) + ')');
        await I.backfill({ sleep: () => Promise.resolve() });   // the reload: the closed page's fires form from their rows
        await I.reconcileBusy();                                // the busy session's lost cron.result
        const HELD_MARK = '⚠ Schedule did not finish — held: the work was not accepted';   // review r8: a held fire is no failure — and never a success
        const got = { awayBlock: view('awayblock'), awayUnfire: view('awayunfire'), busyBlock: view('busyheld'), awayInterrupted: view('awayint') };
        A.ok(['awayBlock', 'awayUnfire', 'busyBlock'].every(k => got[k].ok == null && got[k].marker === HELD_MARK && !got[k].busy),
          'a held fire stays "' + HELD_MARK + '" after its routine is config-blocked or marked unfireable — after a closed-page backfill and a busy reconcile (its entry run\'s row reads \'succeeded\'; the fire\'s receipt keeps the hold) (got ' + JSON.stringify(got) + ')');
        A.ok(got.awayInterrupted.ok == null && got.awayInterrupted.marker === '⚠ Schedule did not finish — interrupted when StarNet stopped',
          'an interrupted fire stays "⚠ Schedule failed — interrupted" after its routine is config-blocked, never ok from its row (got ' + JSON.stringify(got.awayInterrupted) + ')');
      } finally {
        if (AutoSessions && AutoSessions.reset) AutoSessions.reset();
        WS.reset();
        for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete global[k]; else global[k] = saved[k]; }
      }
    }
    // ---- review 6.2 (the real driver's stopped and held fires, the real cron-store reducers, the page's own cron.result handler) ----
    // A STOPPED FIRE, LIVE. cron-driver finishFire reports every fire that did not succeed as 'failed' — a stop someone made (Stop, pausing
    // the routine mid-run, E-STOP) included — and the page handed that coarse word straight to the session (onResult -> completeSession):
    // "⚠ Schedule failed — cancelled" and a failed run end, which a reload kept (the saved session has readable output, so the backfill only
    // re-records the verdict, and no verdict leaves false), while a closed-page backfill of the same fire read it as no verdict. The HUD toast
    // said "✕ schedule failed — cancelled". A live cron.result now settles by the fire's receipt, the rule a reload reads.
    // A HELD FIRE, THEN A CLEAN ONE — the routine's normal next event. The record's receipt kept only its LAST fire, so the held fire fell back
    // to its entry run's 'succeeded' row: a closed-page backfill and a busy reconcile read it ok (RUN HISTORY and the away briefing read it
    // as "✓ ok" and "ran": the invariant table). The record keeps the receipt of each recent fire that did not succeed (cron-store fireReceipts).
    {
      FIRES.stopped = [{ reason: 'cancelled', outcome: 'stopped' }, null, null, 'cancelled'];
      const stopped = await fire('stopped');
      const saved = { Workstreams: global.Workstreams, Channels: global.Channels, App: global.App, fetch: global.fetch };
      const WS = require('../../frontend/app/workstreams.js');
      WS.reset();
      let busy = [];
      global.Workstreams = WS;
      global.Channels = { begin: id => { busy.push(id); }, end: id => { busy = busy.filter(x => x !== id); }, isBusy: id => busy.indexOf(id) >= 0, busyIds: () => busy.slice(), setStatus: () => {} };
      global.App = { persist: () => {}, refreshRail: () => {} };
      const T = 1700000500000;
      const named = j => Object.assign({}, j, { name: 'digest', agentId: 'agent', prompt: 'do it' });
      const row = (runId, o) => Object.assign({ runId, streamId: 'cron-' + runId, agentId: 'agent', cronJobId: 'j1', title: 'do it', reason: 'done', outcome: 'succeeded', turns: 1, usd: 0, ts: 5 }, o || {});
      let JOBS = [], BOOT = [];
      global.fetch = async url => {
        if (url === '/api/cron') return { ok: true, json: async () => ({ jobs: JOBS }) };
        if (url.indexOf('/api/runs?') === 0) { const m = /runId=([^&]+)/.exec(url); return { ok: true, json: async () => ({ runs: m ? BOOT.filter(r => r.runId === decodeURIComponent(m[1])) : BOOT }) }; }
        if (url.indexOf('/api/transcript?') === 0) return { ok: true, json: async () => ({ turns: [{ role: 'user', content: 'do it' }, { role: 'assistant', content: 'half an answer' }] }) };
        throw new Error('unexpected request: ' + url);
      };
      let AutoSessions = null;
      try {
        AutoSessions = require('../../frontend/app/autosessions.js').AutoSessions;
        AutoSessions.reset();
        const I = AutoSessions._internals;
        const view = runId => { const w = WS.get('cron-' + runId) || {}; return { ok: w.lastRunOk, marker: (w.history || []).filter(m => m && m.sys).map(m => m.content).join(' | '), busy: busy.indexOf('cron-' + runId) >= 0 }; };
        const job = { id: 'j1', name: 'digest', agentId: 'agent', prompt: 'do it' };
        const live = async (f, runId) => { I.beginSession(runId, job); await (I.onResult ? I.onResult(f.result) : I.completeSession(runId, f.result.outcome, f.result.reason)); return view(runId); };   // cron.fire, then its cron.result
        const stopId = String(stopped.result.runId), heldId = String(fired.held.result.runId);
        // (review r7: the real driver reports it 'stopped' now — it said 'failed' — beside runOutcome 'stopped'; the receipt path below still holds
        // for an older station's coarse 'failed')
        A.ok(stopped.result.outcome === 'stopped' && stopped.result.runOutcome === 'stopped' && stopped.result.reason === 'cancelled' && stopped.job.lastOutcome === 'stopped' && stopped.job.lastRunId === stopId,
          'fixture: the real driver reports a stopped fire\'s cron.result as stopped / cancelled and records it stopped (got ' + JSON.stringify({ result: stopped.result, lastOutcome: stopped.job.lastOutcome }) + ')');
        JOBS = [named(stopped.job)]; BOOT = [row(stopId, { reason: 'cancelled', outcome: 'stopped' })];
        const stopLive = await live(stopped, stopId);
        await I.backfill({ sleep: () => Promise.resolve() });   // a reload: the page saved the session
        const stopReload = view(stopId);
        A.ok(stopLive.ok == null && !stopLive.marker && !stopLive.busy && stopReload.ok == null && !stopReload.marker,
          'a stopped fire\'s live cron.result is no verdict, and stays none after a reload — never "⚠ Schedule failed — cancelled" (got ' + JSON.stringify({ live: stopLive, reload: stopReload }) + ')');
        // the same receipt keeps a held fire's live session failed (its cron.result says failed / blocked; its record, blocked)
        WS.reset(); busy = [];
        JOBS = [named(fired.held.job)]; BOOT = [row(heldId)];
        const heldLive = await live(fired.held, heldId);
        A.ok(heldLive.ok == null && heldLive.marker === '⚠ Schedule did not finish — held: the work was not accepted' && !heldLive.busy, 'a held fire\'s live cron.result still fails its session by its receipt (got ' + JSON.stringify(heldLive) + ')');
        // the HUD's toast for the same cron.result (world.js's cron.result listener, sliced whole)
        const at = worldSrc.indexOf("U.bus.on('cron.result', p => {");
        const listenerSrc = at < 0 ? '' : worldSrc.slice(at, worldSrc.indexOf('\n    });', at) + '\n    });'.length);
        let onCron = null;
        const toasts = [];
        if (listenerSrc) new Function('U', 'hudNote', 'RunOutcome', listenerSrc)({ bus: { on: (n, fn) => { if (n === 'cron.result') onCron = fn; } } }, (txt, cls) => toasts.push(txt + '|' + (cls || '')), RunOutcome);
        const toastOf = p => { toasts.length = 0; if (onCron) onCron(p); return toasts.join(' ; ') || '(none)'; };
        const said = { stopped: toastOf(stopped.result), held: toastOf(fired.held.result), ok: toastOf(fired.ok.result) };
        A.ok(!!onCron && !/failed/.test(said.stopped) && /stopped/.test(said.stopped) && !/\|warn$/.test(said.stopped) && said.held === '⚠ schedule did not finish — held: the work was not accepted|warn' && said.ok === '◷ schedule completed|good',
          'the HUD never toasts a stopped fire as "✕ schedule failed — cancelled"; a held fire still warns, a clean one completes (got ' + JSON.stringify(said) + ')');
        // the held fire, then its routine's next fire runs clean (markRun as finishFire settles it): the record keeps the held fire's receipt
        WS.reset(); busy = [];
        const thenClean = cronStore.getJob(cronStore.markRun([fired.held.job], 'j1', { runId: 'cleannext', status: 'ok', reason: 'done', outcome: 'succeeded', output: 'All done.', transient: false }, { now: T }), 'j1');
        const receipt = cronStore.fireOf ? cronStore.fireOf(thenClean, heldId) : null;
        A.ok(thenClean.lastRunId === 'cleannext' && !!receipt && receipt.outcome === 'blocked' && receipt.reason === 'blocked' && cronStore.fireOf(thenClean, 'cleannext').outcome === 'succeeded',
          'a held fire\'s receipt outlives its routine\'s next, clean fire (cron-store fireOf) (got ' + JSON.stringify({ lastRunId: thenClean.lastRunId, receipt, ring: thenClean.fireReceipts }) + ')');
        JOBS = [named(thenClean)]; BOOT = [row(heldId), row('cleannext')];
        await I.backfill({ sleep: () => Promise.resolve() });   // the page was closed through both fires
        const closed = { held: view(heldId), clean: view('cleannext') };
        WS.reset(); busy = [];
        I.beginSession(heldId, job);   // the page open: the held fire went busy, its cron.result lost to an SSE drop; the routine has fired again since
        await I.reconcileBusy();
        const reconciled = view(heldId);
        A.ok(closed.held.ok == null && closed.held.marker === '⚠ Schedule did not finish — held: the work was not accepted' && closed.clean.ok === true && !closed.clean.marker
          && reconciled.ok == null && reconciled.marker === '⚠ Schedule did not finish — held: the work was not accepted' && !reconciled.busy,
          'a held fire stays "⚠ Schedule failed — blocked" once its routine fires again cleanly — after a closed-page backfill and a busy reconcile; the clean fire settles ok (got ' + JSON.stringify({ closed, reconciled }) + ')');
        // the ring is bounded (RUN HISTORY's page): the oldest receipts go first, a succeeded fire writes none
        let many = [fired.held.job];
        const MAX = cronStore.MAX_FIRE_RECEIPTS || 0;
        for (let i = 0; i < MAX + 10; i++) many = cronStore.markRun(many, 'j1', { runId: 'f' + i, status: 'error', reason: 'error', outcome: 'failed', failureCode: 'rate_limit', error: 'rate limited', transient: true }, { now: T + i, maxRetries: 1000 });
        many = cronStore.markRun(many, 'j1', { runId: 'okmany', status: 'ok', reason: 'done', outcome: 'succeeded', output: 'ok', transient: false }, { now: T + 999 });
        const ring = (cronStore.getJob(many, 'j1') || {}).fireReceipts || [];
        A.ok(MAX === 50 && ring.length === MAX && ring[0].runId === 'f10' && ring[MAX - 1].runId === 'f' + (MAX + 9) && !ring.some(f => f.runId === 'okmany'),
          'the fire receipts are bounded at RUN HISTORY\'s page (50, oldest first out) and a succeeded fire writes none (got ' + JSON.stringify({ MAX, n: ring.length, first: ring[0] && ring[0].runId, last: ring.length && ring[ring.length - 1].runId }) + ')');
      } finally {
        if (AutoSessions && AutoSessions.reset) AutoSessions.reset();
        WS.reset();
        delete FIRES.stopped;
        for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete global[k]; else global[k] = saved[k]; }
      }
    }
    // GET /api/cron names WHICH fire holds a routine's lease (inFlightRunId, a settlement still waiting to persist included): the page's
    // in-flight hold keys on it, so an older fire of a routine that runs again is never held busy (cronStateSnapshot, sliced from the sidecar)
    // — beside the run-wire lane's resolved wire row (routineWireRow), which every routine keeps, a lease or none
    {
      const src = sidecarTopLevelFunction('schedulerState') + '\n' + sidecarTopLevelFunction('cronStateSnapshot');
      const leases = new Map([['jrun', { runId: 'fx' }], ['jsettling', { runId: 'fy', settlement: { at: 1 } }]]);
      const routineWireRow = j => ({ provider: 'openrouter', model: 'm-' + j.id, source: 'routine' });
      let snap = null;
      try {
        snap = new Function('cronHealth', 'cronArmed', 'cronTimer', 'CRON_TICK_MS', 'cronJobs', 'cronDriver', 'cronHalted', 'cronArmSet', 'cronDegraded', 'CRON_MAX_CONSECUTIVE_FAILURES', 'cronStore', 'routineWireRow', 'SchedulerState', 'cronScriptStale', 'cron', 'CRON_MAX_RUN_MS', 'CRON_HEARTBEAT_STALE_MS',
          src + '\nreturn cronStateSnapshot(1000);')({ lastTickAt: 0, lastSuccessAt: 0, lastTickError: null }, true, 1, 60000, [{ id: 'jrun' }, { id: 'jsettling' }, { id: 'jidle' }], { leases }, false, true, null, 5, { MAX_PENDING_DELIVERIES: 9 }, routineWireRow, require('../../sidecar/scheduler-state.js'), () => false, require('../../sidecar/cron.js'), 6e5, 6e5);
      } catch (e) { snap = { error: String((e && e.message) || e) }; }
      const one = id => ((snap && snap.jobs) || []).find(x => x && x.id === id) || {};
      A.ok(!!src && one('jrun').inFlight === true && one('jrun').inFlightRunId === 'fx' && one('jsettling').inFlight !== true && one('jsettling').inFlightRunId === 'fy' && !one('jidle').inFlight && !one('jidle').inFlightRunId
        && ['jrun', 'jsettling', 'jidle'].every(id => !!one(id).wire && one(id).wire.model === 'm-' + id),
        'GET /api/cron names the fire that holds each routine\'s lease (inFlightRunId), its settlement still persisting included; inFlight keeps its RUN NOW meaning; every routine keeps its wire row (got ' + JSON.stringify(snap && snap.jobs ? snap.jobs : snap) + ')');
    }
  }
}

module.exports = { runCoreFolds };
