/* Behavioural fold tests (review r7: STOP & ERROR-FLAG families) for test/outcome-family.census.test.js. */
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

async function runR7Folds({ A, ROOT, RunOutcome, CUT, DONE, RAISED, sidecarSourceFiles, sidecarTopLevelFunction }) {
  // ================================ review r7: THE STOP FAMILY and THE ERROR-FLAG FAMILY (behavioural) ================================
  // A STOP IS ITS OWN OUTCOME (the family law): a run someone stopped is never reported or counted as a failure, and never as a success. And a
  // run's verdict is never taken from an error flag (a success word chosen by `x.error ? … : 'finished'`, a reply consumed on `!res.error`).
  // Each fold drives the surface's real code (a module, or the statements sliced from the sidecar / page) with a STOPPED run beside a failed
  // and a clean one; the routine record, cron.result, the delivery headline, the auto-pause and a pause mid-run are the invariant table's.
  {
    const { functionSourceIn } = require('../helpers/source.js');
    const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');   // the page's and the terminal's files
    const sidecarRead = rel => (sidecarSourceFiles().find(f => f.rel.replace(/\\/g, '/') === rel) || {}).text || '';   // the sidecar's, through the source helper
    const sliceListener = (src, head, must) => {
      let at = -1;
      for (let i = src.indexOf(head); i >= 0; i = src.indexOf(head, i + 1)) { const end = src.indexOf('\n    });', i); if (!must || src.slice(i, end).indexOf(must) >= 0) { at = i; break; } }
      return at < 0 ? '' : src.slice(at, src.indexOf('\n    });', at) + '\n    });'.length);
    };
    const worldSrc = read('frontend/app/world.js');

    // 1. THE HUD's cron.result toast (world.js, the listener sliced whole): a fire cron.result reports 'stopped' (or an older station's 'failed'
    //    beside a reason the stop's word LEADS — 'cancelled (stale-lease)') is "■ routine stopped", never "✕ schedule failed"; a failure that
    //    tripped the auto-pause says the pause as itself (pausedAfter), never inside a reason no reader can resolve
    {
      const src = sliceListener(worldSrc, "U.bus.on('cron.result', p => {");
      let on = null; const said = [];
      if (src) new Function('U', 'hudNote', 'RunOutcome', src)({ bus: { on: (n, fn) => { if (n === 'cron.result') on = fn; } } }, (txt, cls) => said.push(txt + '|' + (cls || '')), RunOutcome);
      const toast = p => { said.length = 0; if (on) on(p); return said.join(' ; ') || '(none)'; };
      const got = {
        stopped: toast({ jobId: 'j', runId: 'r1', outcome: 'stopped', runOutcome: 'stopped', reason: 'cancelled' }),
        staleLease: toast({ jobId: 'j', runId: 'r2', outcome: 'failed', reason: 'cancelled (stale-lease)' }),
        olderPaused: toast({ jobId: 'j', runId: 'r3', outcome: 'failed', reason: 'cancelled (paused: consecutive-failures x5)' }),
        pausedFailure: toast({ jobId: 'j', runId: 'r4', outcome: 'failed', runOutcome: 'failed', failureCode: 'rate_limit', reason: 'error (paused: consecutive-failures x5)', pausedAfter: 5 })
      };
      A.ok(!!on && ['stopped', 'staleLease', 'olderPaused'].every(k => /^■ schedule stopped before it finished\|$/.test(got[k]))
        && got.pausedFailure === '✕ schedule failed — error — paused after 5 failures in a row|warn',
        'review r7: the HUD reads a stopped fire as a stop — cron.result\'s own \'stopped\', or a reason the stop leads — never "✕ schedule failed"; an auto-pause is said as itself (got ' + JSON.stringify(got) + ')');
    }

    // 2. THE HUD TICKER (world.js's agent.run.end listener): RUN COMPLETE only for a run that SUCCEEDED — a stopped, cut or failed end raised
    //    no error event (a stop, a cut) or raised one (a failure) and read "RUN COMPLETE" either way
    {
      const src = sliceListener(worldSrc, "U.bus.on('agent.run.end', p => {", 'RUN COMPLETE');
      let on = null; const ticks = [];
      if (src) new Function('U', 'tickerName', 'runWorked', 'bumpShipped', 'pushTicker', 'tickerSuit', 'RunOutcome', src)(
        { bus: { on: (n, fn) => { if (n === 'agent.run.end') on = fn; } }, usd: v => '$' + v }, id => String(id).toUpperCase(), () => false, () => 1, (line, cls) => ticks.push(line + '|' + (cls || '')), () => '', RunOutcome);
      const tick = p => { ticks.length = 0; if (on) on(p); return ticks.join(' ; '); };
      const got = { done: tick(DONE), cut: tick(CUT), raised: tick(RAISED), stopped: tick({ agentId: 'agent', runId: 'r-s', reason: 'cancelled', outcome: 'stopped', turns: 1, usd: 0 }) };
      // (review 9.3: the stop in its own tone, 'stop' — never the failure's red, nor the success's plain line it shared before)
      A.ok(!!on && /RUN COMPLETE/.test(got.done) && ['cut', 'raised', 'stopped'].every(k => !/RUN COMPLETE/.test(got[k])) && /STOPPED BEFORE IT FINISHED[^|]*\|stop$/.test(got.stopped) && /CUT SHORT/.test(got.cut),
        'review r7: the HUD ticker says RUN COMPLETE only for a succeeded run — a stop, a cut reply and a failure each say how they ended (got ' + JSON.stringify(got) + ')');
    }

    // 3. THE ROUTINE'S COMMS SESSION (frontend/app/autosessions.js, the real module): a fire stopped before it said anything reads "■ routine
    //    stopped before it finished" — live, after a reload, and formed on a closed page — never the clean [SILENT] "routine ran, nothing to
    //    report"; with no receipt to read (the routine deleted mid-run, or an older station's 'failed'), the reason's leading 'cancelled' is the stop
    {
      const saved = { Workstreams: global.Workstreams, Channels: global.Channels, App: global.App, fetch: global.fetch };
      const WS = require('../../frontend/app/workstreams.js');
      WS.reset();
      let busy = [];
      global.Workstreams = WS;
      global.Channels = { begin: id => { busy.push(id); }, end: id => { busy = busy.filter(x => x !== id); }, isBusy: id => busy.indexOf(id) >= 0, busyIds: () => busy.slice(), setStatus: () => {} };
      global.App = { persist: () => {}, refreshRail: () => {} };
      const stopRow = runId => ({ runId, streamId: 'cron-' + runId, agentId: 'agent', cronJobId: 'j1', title: 'do it', reason: 'cancelled', outcome: 'stopped', turns: 1, usd: 0, ts: 5 });
      const stoppedJob = runId => ({ id: 'j1', name: 'digest', agentId: 'agent', prompt: 'do it', lastRunId: runId, lastStatus: 'stopped', lastOutcome: 'stopped', lastReason: 'cancelled', lastFire: { runId, outcome: 'stopped', reason: 'cancelled' } });
      let JOBS = [], BOOT = [], cronOk = true;
      global.fetch = async url => {
        if (url === '/api/cron') return cronOk ? { ok: true, json: async () => ({ jobs: JOBS }) } : { ok: false, json: async () => ({}) };
        if (url.indexOf('/api/runs?') === 0) { const m = /runId=([^&]+)/.exec(url); return { ok: true, json: async () => ({ runs: m ? BOOT.filter(r => r.runId === decodeURIComponent(m[1])) : BOOT }) }; }
        if (url.indexOf('/api/transcript?') === 0) return { ok: true, json: async () => ({ turns: [{ role: 'user', content: 'do it' }] }) };   // the prompt only: stopped while thinking
        throw new Error('unexpected request: ' + url);
      };
      let AutoSessions = null;
      try {
        AutoSessions = require('../../frontend/app/autosessions.js').AutoSessions;
        AutoSessions.reset();
        const I = AutoSessions._internals;
        const view = runId => { const w = WS.get('cron-' + runId) || {}; return { ok: w.lastRunOk, marker: (w.history || []).filter(m => m && m.sys).map(m => m.content).join(' | ') }; };
        const job = { id: 'j1', name: 'digest', agentId: 'agent', prompt: 'do it' };
        const STOP_MARK = '■ schedule stopped before it finished';
        JOBS = [stoppedJob('live1')]; BOOT = [stopRow('live1')];
        I.beginSession('live1', job);
        await I.onResult({ jobId: 'j1', runId: 'live1', outcome: 'stopped', runOutcome: 'stopped', reason: 'cancelled' });
        const live = view('live1');
        await I.backfill({ sleep: () => Promise.resolve() });   // a reload of the same page
        const reload = view('live1');
        WS.reset(); AutoSessions.reset(); busy = [];
        JOBS = [stoppedJob('closed1')]; BOOT = [stopRow('closed1')];
        await I.backfill({ sleep: () => Promise.resolve() });   // the page was closed through the fire
        const closed = view('closed1');
        A.ok([live, reload, closed].every(v => v.ok == null && v.marker === STOP_MARK),
          'review r7: a fire stopped before it said anything reads "' + STOP_MARK + '" live, after a reload and on a closed page — no verdict, never "routine ran, nothing to report" (got ' + JSON.stringify({ live, reload, closed }) + ')');
        // no receipt: the routine was deleted mid-run (GET /api/cron no longer lists it), and an older station said 'failed' for the stop
        WS.reset(); AutoSessions.reset(); busy = [];
        JOBS = []; BOOT = [];
        I.beginSession('gone1', job);
        await I.onResult({ jobId: 'j1', runId: 'gone1', outcome: 'failed', reason: 'cancelled' });
        cronOk = false;
        I.beginSession('gone2', job);
        await I.onResult({ jobId: 'j1', runId: 'gone2', outcome: 'failed', reason: 'cancelled (stale-lease)' });
        const gone = { deleted: view('gone1'), fetchFailed: view('gone2') };
        A.ok([gone.deleted, gone.fetchFailed].every(v => v.ok == null && !/Schedule failed/.test(v.marker)),
          'review r7: with no receipt to read (a routine deleted mid-run, GET /api/cron failing) a stop is still no verdict — never "⚠ Schedule failed — cancelled" (got ' + JSON.stringify(gone) + ')');
      } finally {
        if (AutoSessions && AutoSessions.reset) AutoSessions.reset();
        WS.reset();
        for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete global[k]; else global[k] = saved[k]; }
      }
    }

    // 4. THE PHONE PUSH (sidecar/index.js remoteNotify, sliced): "<agent> finished" only for a run that SUCCEEDED — it was chosen by the error
    //    field alone, so a cut, budget, step-limit, empty or never-ended run pushed "finished" over its partial reply. host.js carries the
    //    run's outcome on run.ended now; an older host's reason resolves to it.
    {
      const src = sidecarTopLevelFunction('remoteNotify');
      const pushes = [];
      let notify = null;
      try {
        notify = new Function('remotePush', 'remoteApprovals', 'REMOTE_ASK_GRACE_MS', 'remotePushSend', 'remoteAskMessage', 'transcriptStore', 'failNote', 'TaskIntent', 'ForkMarkers', 'remoteAgentName', 'RunOutcome',
          src + '\nreturn remoteNotify;')({ subscribed: () => [{}] }, { list: () => [] }, 0, m => { pushes.push(m); }, () => ({}),
          { history: () => [{ role: 'assistant', content: 'Here is the first half of the answ' }] }, () => {}, { parse: () => null }, { parse: () => null, stripMarkers: s => s }, () => 'RESEARCHER', RunOutcome);
      } catch (e) { notify = null; }
      const pushOf = evt => { pushes.length = 0; if (notify) notify(Object.assign({ type: 'run.ended', runId: 'r', agentId: 'researcher', streamId: 's', usd: 0, error: null }, evt)); return pushes.length ? pushes[0].title : '(no push)'; };
      const got = {
        done: pushOf({ reason: 'done', outcome: 'succeeded' }), cut: pushOf({ reason: 'cut_short', outcome: 'cut_short' }), budget: pushOf({ reason: 'budget', outcome: 'out_of_budget' }),
        steps: pushOf({ reason: 'max_iters', outcome: 'step_limit' }), empty: pushOf({ reason: 'empty', outcome: 'empty' }), noend: pushOf({ reason: 'error', outcome: 'failed', failureCode: 'no_terminal_outcome' }),
        olderCut: pushOf({ reason: 'cut_short' }), olderNoEnd: pushOf({ reason: 'error' }), stopped: pushOf({ reason: 'stopped', outcome: 'stopped' })
      };
      A.ok(!!notify && got.done === 'RESEARCHER finished' && ['cut', 'budget', 'steps', 'empty', 'noend', 'olderCut', 'olderNoEnd'].every(k => !/finished$/.test(got[k])) && got.stopped === '(no push)'
        && /cut short/.test(got.cut) && /hit a problem/.test(got.noend),
        'review r7: the phone pushes "<agent> finished" only for a run that succeeded — a cut, limited, empty or never-ended run says how it ended; a stop pushes nothing (got ' + JSON.stringify(got) + ')');
    }

    // 5. A STOPPED WORKER'S THREAD (frontend/app/stationcommands.js noteOutcome, sliced): a delivered worker whose reason is 'cancelled' (its lead
    //    was stopped) is no verdict — never ok=false, which painted its thread "last run failed" and counted it on the board's failed count
    {
      const src = functionSourceIn(read('frontend/app/stationcommands.js'), 'noteOutcome');
      const ends = [];
      const noteOutcome = src ? new Function('Workstreams', src + '\nreturn noteOutcome;')({ noteRunEnd: (id, runId, ok, why) => { ends.push([ok, why]); return true; } }) : null;
      if (noteOutcome) { noteOutcome({ id: 't1' }, 'w1', 'cancelled'); noteOutcome({ id: 't2' }, 'w2', 'error'); noteOutcome({ id: 't3' }, 'w3', 'done'); }
      A.ok(!!noteOutcome && JSON.stringify(ends) === JSON.stringify([[null, 'cancelled'], [false, 'error'], [true, 'done']]),
        'review r7: a stopped worker\'s delivery settles its thread with no verdict (null), a failed one false, a finished one true (got ' + JSON.stringify(ends) + ')');
    }

    // 6. THE DELEGATED BATCH LAMP (frontend/app/delegated.js lineHtml): one worker stopped and two done is no failed batch — the rows already
    //    said "stopped"; the lamp and the summary read the red failed tone
    {
      const saved = { Channels: global.Channels, Overseer: global.Overseer, App: global.App, document: global.document };
      global.Channels = { pendingOf: () => null, pendingAllOf: () => [], isBusy: () => false, elapsedOf: () => NaN, runIdOf: () => '' };
      global.Overseer = { snapshot: () => ({ workers: [], threads: [] }), fresh: () => true };
      global.App = { agentName: id => id };
      global.document = undefined;
      require('../helpers/frontend-esc.js').installEsc();   // delegated.js escapes with the production U.esc, as in the page
      try {
        const D = require('../../frontend/app/delegated.js');
        const ws = o => Object.assign({ id: 'k', history: [], runIds: ['r'] }, o);
        D._internals.opened.add('stopb');
        const html = D._internals.lineHtml({ lead: 'stopb', rows: [{ ws: ws({ id: 'k1', agentId: 'a', title: 'One', lastRunReason: 'done' }), worker: null },
          { ws: ws({ id: 'k2', agentId: 'b', title: 'Two', lastRunReason: 'done' }), worker: null }, { ws: ws({ id: 'k3', agentId: 'c', title: 'Three', lastRunReason: 'cancelled' }), worker: null }] }, 'home');
        const head = /<span class="dg-lamp ([^"]+)"/.exec(html);
        A.ok(!!head && head[1] !== 'failed' && /2 done · 1 stopped|1 stopped · 2 done/.test(html) && !/dg-line-sum failed/.test(html),
          'review r7: a batch whose only unfinished worker was stopped is no failed batch (got lamp ' + (head && head[1]) + ': ' + JSON.stringify((/dg-line-sum[^>]*>[^<]*/.exec(html) || [''])[0]) + ')');
      } finally { for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete global[k]; else global[k] = saved[k]; } }
    }

    // 7. THE TERMINAL FLOOR (bin/lib/floor.js): a worker someone stopped flies back to its lead as a stop, never a red failed result
    {
      const camfeed = require('../../bin/lib/camfeed.js');
      const { makeFloor } = require('../../bin/lib/floor.js');
      const fl = makeFloor(camfeed.makeCamFeed());
      const runs = new Map([['L', { runId: 'L', agentId: 'agent' }], ['w', { runId: 'w', agentId: 'forge', parentRunId: 'L', prompt: 'build it' }]]);
      fl.observe(runs, id => id.toUpperCase(), () => 'cancelled', 1000);
      runs.delete('w');
      fl.observe(runs, id => id.toUpperCase(), () => 'cancelled', 2000);
      const back = fl.log().slice(-1)[0] || {};
      A.ok(back.text === 'FORGE → AGENT  stopped' && back.style === 'fg', 'review r7: a stopped worker flies back as "stopped" in the plain style, never a red failed result (got ' + JSON.stringify(back) + ')');
    }

    // 8. THE COUNTERS: "% success" (sidecar/insights.js) — a Stop lowered it as if it were a failure; recipe drift (sidecar/recipe-drift.js) —
    //    a stopped latest run raised verdict_regressed ("⚠ recipe drift … latest run ended cancelled") and a red ✗ in the streak; the habit
    //    detector (sidecar/workflow-takeover.js candidates) — a stopped occasion broke the streak as a failure
    {
      const { foldInsights } = require('../../sidecar/insights.js');
      const ins = foldInsights([DONE, DONE, DONE, { agentId: 'agent', runId: 'r-s', reason: 'cancelled', outcome: 'stopped', turns: 1, usd: 0 }], { nowMs: 1 });
      A.ok(ins.successPct === 100, 'review r7: insights — three succeeded runs and one Stop read 100% success, never 75% (got ' + ins.successPct + '%)');
      const Drift = require('../../sidecar/recipe-drift.js');
      const good = i => ({ runId: 'g' + i, reason: 'done', outcome: 'succeeded', ts: 10 - i, usd: 0.01, model: 'm' });
      const d = Drift.assessDrift([{ runId: 's', reason: 'cancelled', outcome: 'stopped', ts: 20, usd: 0, model: 'm' }, good(1), good(2), good(3)]);
      A.ok(d.status !== 'drift' && !d.signals.some(s => s.code === 'verdict_regressed') && d.streak[0] === 'stop' && d.streak.indexOf('fail') < 0,
        'review r7: recipe drift — a stopped latest run is no drift and its streak mark is a stop, never a fail (got ' + JSON.stringify({ status: d.status, signals: d.signals, streak: d.streak }) + ')');
      const marketplace = read('frontend/app/marketplace.js');
      A.ok(/m === 'stop' \? '■'/.test(marketplace), 'review r7: the RECIPES card draws a stopped run\'s streak mark neutral (■), never the red ✗');
    }

    // 9. THE AWAY BRIEFING beyond routines (sidecar/away-briefing.js compose): a loop pass, a delegated worker and an away build someone stopped
    //    — each read as failed ("(1 failed)", "didn't finish: cancelled" under Waiting on you, counts.failed) — and a routine stage someone
    //    stopped ("failed: its work line stopped at a stage (cancelled)")
    {
      const B = require('../../sidecar/away-briefing.js');
      const row = (runId, streamId, o) => Object.assign({ runId, streamId, agentId: 'agent', surface: 'autonomous', reason: 'done', outcome: 'succeeded', title: 'x', ts: 5, endedAt: 5 }, o || {});
      const STOP = { reason: 'cancelled', outcome: 'stopped' };
      const loop = B.compose({ since: 1, now: 99, runs: [row('l1', 'loop-tests', { ts: 2, endedAt: 2 }), row('l2', 'loop-tests', { ts: 3, endedAt: 3 }), row('l3', 'loop-tests', Object.assign({ ts: 4, endedAt: 4 }, STOP))], loops: [{ id: 'tests', name: 'tests' }], jobs: [], builds: [], drafts: [] });
      const build = B.compose({ since: 1, now: 99, runs: [row('b1', 'workshop-b1', Object.assign({ title: 'landing page' }, STOP))], jobs: [], builds: [], drafts: [] });
      const deleg = B.compose({ since: 1, now: 99, runs: [row('d1', 'ws_t1', { delegatedBy: 'lead', dispatchDelivery: { state: 'final', reason: 'cancelled' }, reason: 'cancelled', outcome: 'stopped' }), row('d2', 'ws_t2', { delegatedBy: 'lead', dispatchDelivery: { state: 'final', reason: 'cancelled' }, reason: 'cancelled', outcome: 'stopped' })],
        threads: [{ id: 'ws_t1', parentStreamId: 'conv' }, { id: 'ws_t2', parentStreamId: 'conv' }, { id: 'conv', title: 'Launch planning' }], jobs: [], builds: [], drafts: [] });
      const stage = B.compose({ since: 1, now: 99, runs: [row('f1', 'cron-f1', { cronJobId: 'j1' }), row('h1', 'cron-f1', Object.assign({ ts: 6, endedAt: 6, agentId: 'editor' }, STOP))], jobs: [{ id: 'j1', name: 'digest' }], builds: [], drafts: [] });
      const said = { loop: loop.text, build: build.text, deleg: deleg.text, stage: stage.text };
      const counts = { loop: loop.counts, build: build.counts, deleg: deleg.counts, stage: stage.counts };
      A.ok(Object.keys(counts).every(k => counts[k].failed === 0 && counts[k].stopped >= 1) && Object.keys(said).every(k => !/failed|didn’t finish/.test(said[k]))
        && /Loop “tests”: 3 passes \(1 stopped\)/.test(said.loop) && /An away build \(“landing page”\) was stopped before it finished/.test(said.build)
        && /2 delegated jobs in “Launch planning” were stopped before it finished|2 delegated jobs in “Launch planning” were stopped/.test(said.deleg) && /“digest” was stopped before it finished/.test(said.stage),
        'review r7: the away briefing says a stopped loop pass, away build, delegated worker and routine stage as stops — never failed, never under Waiting on you (got ' + JSON.stringify({ counts, said }) + ')');
    }

    // 10. THE WORK LINE (routing/chain.js + routing/line-fire.js): a hop someone stopped stops the line as a STOP — said "<agent> was stopped",
    //     never "<agent> failed: stopped by you" — and the line is HALTED, so its fire settles 'stopped' (RunOutcome.ofLine), never 'succeeded'
    //     with stage one's draft delivered as the routine's whole result (with no note at all for a stop before the first hop)
    {
      const { makeChainRunner } = require('../../sidecar/routing/chain.js');
      const LineFire = require('../../sidecar/routing/line-fire.js');
      let T = 0;
      const runner = makeChainRunner({ nextAgent: a => ({ writer: 'editor' })[a] || null, runAgent: async () => ({ text: 'half an edi', usd: 0, error: 'stopped by you', stopped: true }), now: () => (T += 10) });
      let out = null;
      try { out = await runner.advance({ agentId: 'writer', text: 'stage one draft', originalText: 'write it' }); } catch (e) { out = { error: String((e && e.message) || e) }; }
      const fold = LineFire.foldLineIntoFire({ buf: 'stage one draft', usd: 0 }, { text: '', hops: [], stopped: 'stopped', halted: true, usd: 0 });
      A.ok(!!out && out.halted === true && /editor was stopped/.test(String(out.stopped)) && !/failed/.test(String(out.stopped)) && !/failed/.test(LineFire.lineStopNote(out)),
        'review r7: a hop someone stopped stops its line as a stop (halted), never "<agent> failed: stopped by you" (got ' + JSON.stringify(out && { stopped: out.stopped, halted: out.halted, note: LineFire.lineStopNote(out) }) + ')');
      A.ok(fold.line && fold.line.halted === true && /stopped before it finished/.test(fold.buf) && RunOutcome.ofLine(RunOutcome.ofEnd(DONE, null), fold.line).outcome === 'stopped',
        'review r7: a line stopped before its first hop says so under stage one\'s draft, and its fire settles stopped (got ' + JSON.stringify({ line: fold.line, buf: fold.buf }) + ')');
    }

    // 11. THE BUILD QUEST card (frontend/app/workquests.js): a build stalled by a stop said "the run errored out"
    {
      const WQ = require('../../frontend/app/workquests.js');
      let card = null;
      try {
        const st = { quests: { q1: { title: 'landing page', steps: [{ key: 'a', label: 'a', done: false }], firstSeenAt: 1, stalledAt: 5, stalledReason: 'cancelled', completedAt: null, runId: 'r' } } };
        card = (WQ.project(st) || [])[0] || null;
      } catch (e) { card = { threw: String((e && e.message) || e) }; }
      A.ok(!!card && /stopped before it finished/.test(String(card.desc)) && !/errored out/.test(String(card.desc)),
        'review r7: a build quest stalled by a stop says it was stopped, never "the run errored out" (got ' + JSON.stringify(card) + ')');
    }

    // 12. A STOPPED RECOMMENDATION (frontend/app/suggeststore.js onRunEnd, sliced): the Commander accepted an idea and stopped its run to change
    //     the brief; the ledger recorded the idea declined for bad quality (quality -1), which down-ranked that kind of idea
    {
      const src = functionSourceIn(read('frontend/app/suggeststore.js'), 'onRunEnd');
      const posts = [];
      let run = null;
      try {
        run = new Function('ready', 'acceptedRecommendationInit', 'ledgerPost', 'RunOutcome', 'state', 'pitchDone', 'familiarityNow', 'save',
          'let acceptedRecommendation = acceptedRecommendationInit, acceptedRunId = "r1";\n' + src + '\nreturn onRunEnd;')(() => true, 'rec1', p => posts.push(p), RunOutcome, { tasksSinceLast: 0 }, () => false, () => null, () => {});
        run({ runId: 'r1', agentId: 'agent', reason: 'cancelled', outcome: 'stopped' });
      } catch (e) { posts.push({ threw: String((e && e.message) || e) }); }
      A.ok(!!run && !posts.some(p => p.state === 'declined' || p.reason === 'bad_quality' || (p.outcome && p.outcome.quality < 0)),
        'review r7: an accepted idea whose run was stopped is no verdict on the idea — never declined for bad quality (got ' + JSON.stringify(posts) + ')');
    }

    // 13. THE HABIT DETECTOR (sidecar/workflow-takeover.js, the occasion's failed AND ok rules sliced): a stopped occasion is NEUTRAL, as a
    //     question is — never a failed occasion, and (review 7.1) never a completed one: the ok rule never read the outcome, so a stopped run
    //     that ran a tool counted as an occasion, was cited as takeover evidence ("each recorded run completed with tool work") and pushed a
    //     two-occasion habit over the three-occasion threshold. The real module's candidates() is driven with that habit too.
    {
      const src = sidecarRead('sidecar/workflow-takeover.js');
      const m = /const oc = RunOutcome\.ofRow\(r\);[^\n]*\n(?:\s*\/\/[^\n]*\n)*\s*(const failed = [^\n]*\n(?:\s*\/\/[^\n]*\n)*\s*const ok = [\s\S]*?;)\n/.exec(src);
      const ruleOf = m ? new Function('RunOutcome', 'ratingMap', 'r', 'b', 'const oc = RunOutcome.ofRow(r);\nconst uncertain = false;\n' + m[1] + '\nreturn { failed, ok };') : null;
      const run = (row, brief) => { try { return ruleOf(RunOutcome, new Map(), row, brief); } catch (e) { return { threw: String((e && e.message) || e) }; } };
      const got = ruleOf ? {
        stopped: run({ runId: 'x', reason: 'cancelled', outcome: 'stopped', toolsOk: 3 }, { status: 'cancelled' }),
        stoppedDone: run({ runId: 'x2', reason: 'cancelled', outcome: 'stopped', toolsOk: 3 }, { status: 'done' }),
        failed: run({ runId: 'y', reason: 'error', outcome: 'failed', toolsOk: 3 }, { status: 'done' }),
        asked: run({ runId: 'z', reason: 'clarifying', outcome: 'asked' }, { status: 'done' }),
        clean: run({ runId: 'w', reason: 'done', outcome: 'succeeded', toolsOk: 3 }, { status: 'done' })
      } : null;
      A.ok(!!got && got.stopped.failed === false && got.stopped.ok === false && got.stoppedDone.failed === false && got.stoppedDone.ok === false
        && got.failed.failed === true && got.asked.failed === false && got.asked.ok === false && got.clean.failed === false && got.clean.ok === true,
        'review r7 / 7.1: the habit detector reads a stopped occasion as neutral (neither failed nor completed, tool work or not), a failed one as failed, a clean one as an occasion (got ' + JSON.stringify(got) + ')');
      // the real detector over a habit asked for three times, two days apart, its middle run stopped after three tool calls
      const W = require('../../sidecar/workflow-takeover.js');
      const DAY = 86400000, now = Date.parse('2026-10-30T12:00:00Z');
      const text = 'Summarize the open pull requests in the starnet repo and post the summary to the team notes file';
      const occasion = (i, stopped) => {
        const at = now - (10 - i * 2) * DAY;
        return { b: { id: 'tb' + i, runId: 'r' + i, agentId: 'a1', source: 'interactive', originalDirective: text, status: stopped ? 'active' : 'done', completedAt: stopped ? undefined : at, updatedAt: at },
          r: { runId: 'r' + i, agentId: 'a1', streamId: 's' + i, reason: stopped ? 'cancelled' : 'done', outcome: stopped ? 'stopped' : 'succeeded', toolsOk: 3, artifacts: [] } };
      };
      const detect = stoppedAt => {
        const rows = [0, 1, 2, 3].filter(i => i < 3 || stoppedAt != null).map(i => occasion(i, i === stoppedAt));
        const c = W.candidates({ briefs: rows.map(x => x.b), runs: rows.map(x => x.r), ratings: [], now, jobs: [], state: null });
        return c.map(k => ({ count: k.count, runs: k.evidence.map(e => e.runId) }));
      };
      const three = detect(null), oneStopped = (() => { const rows = [0, 1, 2].map(i => occasion(i, i === 1)); return W.candidates({ briefs: rows.map(x => x.b), runs: rows.map(x => x.r), ratings: [], now, jobs: [], state: null }).length; })();
      const fourWithStop = detect(1);
      A.ok(three.length === 1 && three[0].count === 3 && oneStopped === 0 && fourWithStop.length === 1 && fourWithStop[0].count === 3 && fourWithStop[0].runs.indexOf('r1') < 0,
        'review 7.1: a stopped run is never a completed occasion — two clean runs and a stop propose nothing, and the stop is never cited as evidence (got ' + JSON.stringify({ three, oneStopped, fourWithStop }) + ')');
    }

    // 14. THE TRIGGER RUNNER (sidecar/routing/trigger-runner.js, the real runner over a fake hub): a webhook job whose stage someone stopped was
    //     recorded as an error ("✕ did not finish · last error: a stage (WRITER) ended \"cancelled\""); it records the stop, with no error
    {
      const { makeTriggerRunner } = require('../../sidecar/routing/trigger-runner.js');
      const T = require('../../sidecar/routing/triggers.js');
      const disk = { triggers: { triggers: [] }, seen: {} };
      const runsByStream = {};
      let mode = 'stopped';
      const fakeHub = hooks => ({
        onInbound(msg) {
          hooks.onRouted({ agentId: 'agent-a', dockId: 'b1' });
          hooks.onResolved({ chatId: msg.chatId, agentId: 'agent-a', isTask: true, lineId: 'L1', dockId: 'b1' });
          const sid = hooks.streamId();
          return Promise.resolve().then(() => {
            const second = mode === 'stopped' ? { reason: 'cancelled', outcome: 'stopped' } : { reason: 'error', outcome: 'failed', failureCode: 'rate_limit' };
            runsByStream[sid] = [{ runId: 'r1', agentId: 'agent-a', reason: 'done', outcome: 'succeeded', usd: 0, streamId: sid }, Object.assign({ runId: 'r2', agentId: 'agent-b', usd: 0, streamId: sid }, second)];
            hooks.onLineOutcome(Object.assign({ agentId: 'agent-a', dockId: 'b1', hops: [] }, mode === 'stopped' ? { stopped: 'agent-b was stopped', halted: true } : { stopped: 'agent-b failed: its run failed (rate_limit)' }));
          });
        }, close() {}
      });
      let n = 0;
      const R = makeTriggerRunner({ load: () => JSON.parse(JSON.stringify(disk.triggers)), save: v => { disk.triggers = JSON.parse(JSON.stringify(v)); },
        seen: { load: () => ({}), save: () => {} }, makeHub: fakeHub, plan: () => ({ lines: [{ lineId: 'L1' }], reach: { 'agent-a': true }, lineOfAgent: { 'agent-a': 'L1' } }),
        shipsToOutbox: a => a === 'agent-b', dayCap: () => ({ cap: null, spent: 0 }), runsFor: sid => runsByStream[sid] || [], emit: () => {},
        watcher: { watch: () => ({ close() {} }), close() {} }, now: () => Date.now(), newId: () => 'tr' + (++n) + 'abcdef0123456789' });
      const made = R.create({ kind: 'webhook', lineId: 'L1', name: 'hook', maxPerHour: 30 }, { secretHash: T.hashSecret('k') });
      const views = {};
      if (made.ok) {
        for (const m2 of ['stopped', 'failed']) { mode = m2; R.enqueue(made.trigger.id, { text: 'job ' + m2, preview: 'HOOK' }); await new Promise(r => setTimeout(r, 30)); const v = R.view(made.trigger.id); views[m2] = { lastOutcome: v.lastOutcome, lastError: v.lastError }; }
      }
      try { if (R.close) R.close(); } catch (_) { /* the fold's own runner */ }
      A.ok(!!views.stopped && views.stopped.lastOutcome && views.stopped.lastOutcome.ok === false && views.stopped.lastOutcome.stopped === true && views.stopped.lastError == null
        && views.failed && views.failed.lastOutcome && !views.failed.lastOutcome.stopped && /rate_limit|failed|ended/.test(String(views.failed.lastError)),
        'review r7: a trigger job someone stopped records the stop with no error; a failed one still names its error (got ' + JSON.stringify(views) + ')');
      const panel = read('frontend/app/workflowpanel.js');
      A.ok(/lo\.stopped \? ' · <span class="dim">■ stopped before it finished<\/span>'/.test(panel), 'review r7: the trigger row says a stopped job as a stop, never the warn "✕ did not finish"');
    }

    // 15. THE HAND-OFF and SAMPLE jobs (routing/handoff-runner.js and the sample route, their stop rule sliced): a desk / HUD STOP on a step
    //     recorded the job '⚠ PROBLEM — a step did not finish cleanly'; only E-STOP read as stopped
    {
      const hsrc = sidecarRead('sidecar/routing/handoff-runner.js'), idx = sidecarRead('sidecar/index.js');
      A.ok(/lineRunner\.settle\(job, \{ line: lo, runs,/.test(hsrc) && /stopped: halted\(\)/.test(hsrc), 'SEND TO uses the shared row verdict and explicit E-STOP');
      A.ok(/lineRunner\.settle\(sampleInFlight\.job, \{ line: sampleLineOutcome, runs,/.test(idx) && /stopped: !!sampleInFlight\.stopRequested/.test(idx), 'RUN ONE REAL JOB uses the same rows and explicit STOP');
      const of = require('../../sidecar/routing/line-runner.js').outcomeOf;
      const stoppedRuns = [{ reason: 'done', outcome: 'succeeded' }, { reason: 'cancelled', outcome: 'stopped' }];
      const failedRuns = [{ reason: 'done', outcome: 'succeeded' }, { reason: 'error', outcome: 'failed' }];
      for (const entry of ['sendto', 'sample']) {
        const stopped = of({ runs: stoppedRuns, line: { outboxId: 'o' } });
        const failed = of({ runs: failedRuns, line: { outboxId: 'o' } });
        const estop = of({ runs: failedRuns, stopped: true });
        A.eq([stopped.status, stopped.outcome, stopped.stop.code], ['stopped', 'stopped', 'stopped'], entry + ': a desk/HUD stop stays a stop');
        A.eq([failed.status, failed.outcome, failed.stop.code], ['problem', 'stopped_short', 'stage_failed'], entry + ': failed work stays a problem');
        A.eq([estop.status, estop.outcome, estop.delivered], ['stopped', 'stopped', false], entry + ': E-STOP prevents OUTBOX delivery even with older failed rows');
      }
      A.ok(/const stepStopped = result\.outcome === 'stopped';/.test(idx), 'the sample surface reads the shared stop outcome');
    }

    // 16. THE STEP TEST (sidecar/routing/steptest.js, its stop rule sliced): a STOP that reached the step's run from the HUD or a desk screen
    //     read "Test failed" with "✕ writer failed: stopped by you"
    //     (channel-delivery-ledger: a withdrawn run carries one endReason, read through halt.js endOf; an E-STOP or fault is `killed`)
    {
      const ssrc = sidecarRead('sidecar/routing/steptest.js');
      const m = /(const end = endOf\(rec\);\n\s*const killed = [^\n]*\n\s*const hopStopped = [^\n]*\n\s*const stoppedBy = [^\n]*\n[^\n]*)/.exec(ssrc);
      const { endOf } = require('../../sidecar/halt.js');
      const of = m ? new Function('r', 'rec', 's', 'endOf', m[1] + '\nreturn { hopStopped, stoppedBy };') : null;
      const got = of ? of({ stopped: true, error: 'stopped by you' }, {}, {}, endOf) : null;
      const estop = of ? of({ stopped: true, error: 'stopped by you' }, { endReason: 'halted' }, {}, endOf) : null;
      A.ok(!!got && got.hopStopped === true && got.stoppedBy === 'stopped by you mid-run' && /if \(s\._stop \|\| killed \|\| hopStopped \|\| s\.state !== 'running'\)/.test(ssrc)
        && !!estop && estop.hopStopped === false && /E-STOP/.test(estop.stoppedBy || ''),
        'review r7: a step test whose step someone stopped from outside the test finishes stopped, never failed, and an E-STOP stays one (got ' + JSON.stringify({ got, estop }) + ')');
    }

    // 17. AN AWAY BUILD SOMEONE STOPPED (sidecar/index.js: the workshop shift, the night-shift act, BUILD IT): it counted as a failed build
    //     attempt — PARKED "after repeated failures" at the second stop, a FAILED deliverable row, "produced nothing reviewable"
    {
      const idx = sidecarRead('sidecar/index.js');
      const src = sidecarTopLevelFunction('awayBuildStopped');
      const stoppedOf = src ? new Function('RunOutcome', src + '\nreturn awayBuildStopped;')(RunOutcome) : null;
      const aborted = new AbortController(); aborted.abort();
      const got = stoppedOf ? { cancelled: stoppedOf({ reason: 'cancelled' }, null, null), done: stoppedOf({ reason: 'done' }, null, null), thrownAborted: stoppedOf(null, new Error('aborted'), aborted.signal), thrown: stoppedOf(null, new Error('boom'), new AbortController().signal) } : null;
      const sites = (idx.match(/releaseClaim\([^)]*\{ failed: !stoppedBuild \}\)/g) || []).length + (/if \(!manifest && awayBuildStopped\(ran, threw, signal\)\) \{\n\s*await workshopStore\.releaseClaim\(id, runId, \{ failed: false \}\);/.test(idx) ? 1 : 0);
      A.ok(!!got && got.cancelled === true && got.done === false && got.thrownAborted === true && got.thrown === false && sites === 3,
        'review r7: an away build someone stopped is no failed attempt at all three build sites (got ' + JSON.stringify({ got, sites }) + ')');
    }

    // 18. MY WORK › DELIVERABLES (sidecar/index.js deliverableRows, sliced): a stopped run's files read under the red FAILED pill
    {
      const src = sidecarTopLevelFunction('deliverableRows');
      let rows = null;
      try {
        const runRow = { runId: 'rs', agentId: 'agent', streamId: 'web-1', reason: 'cancelled', outcome: 'stopped', title: 'write the report', ts: 5, artifacts: [{ kind: 'file', path: 'report.md' }] };
        const fn = new Function('workshopAgentIds', 'workshopStore', 'deliverableStore', 'deliverableFile', 'deliverableSize', 'validateWorkshopManifest', 'workshopBuiltAtOf', 'lineJobs', 'LineJobs', 'runStore', 'RunOutcome', 'lifecycleRow', 'path', 'makeProvenanceIndex', 'contextpack',
          src + '\nreturn deliverableRows;')(() => [], { read: () => ({ backlog: [] }) }, { list: () => [] }, (a, r, f) => ({ path: f.path }), () => 0, async () => null, () => 0,
          { jobs: [] }, { list: () => [], all: () => [] }, { list: () => [runRow], all: () => [runRow] }, RunOutcome, () => ({}), path,
          () => ({ projectOf: () => '', contributorsOf: () => [], factsOf: () => null }), { isInternalStream: () => false });
        rows = await fn();
      } catch (e) { rows = { threw: String((e && e.message) || e) }; }
      const r = Array.isArray(rows) ? rows.find(x => x && x.runId === 'rs') : null;
      const pills = read('frontend/app/deliverables.js');
      A.ok(!!r && r.status === 'stopped' && /stopped: \{ label: 'STOPPED', cls: 'off' \}/.test(pills),
        'review r7: a stopped run\'s deliverable reads STOPPED, never the red FAILED pill (got ' + JSON.stringify(r ? { status: r.status } : rows) + ')');
    }

    // 19. THE TERMINAL'S REASON-ONLY CHAT (bin/lib/station-io.js, over a loopback station): a reply the provider cut resolved { text }, and
    //     the awakening took the cut lines as its whole answer; it resolves an unfinished reply as { error, text, outcome }
    {
      const http = require('http');
      const { makeStationIO } = require('../../bin/lib/station-io.js');
      let finish = 'length';
      const srv = http.createServer((req, res) => {
        req.resume(); req.on('end', () => {
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
          res.write(JSON.stringify({ name: 'agent.token', payload: { delta: 'Line one\nLine tw' } }) + '\n');
          res.end(JSON.stringify({ name: 'agent.run.end', payload: finish === 'length' ? { reason: 'done', finishReason: 'length', outcome: 'cut_short' } : { reason: 'done', outcome: 'succeeded' } }) + '\n');
        });
      });
      await new Promise(r => srv.listen(0, '127.0.0.1', r));
      const port = srv.address().port;
      const io = makeStationIO({ host: '127.0.0.1', port, base: 'http://127.0.0.1:' + port, token: () => 't', request: async () => ({}) });
      const cut = await io.chat({ directive: 'x', ms: 5000 });
      finish = 'stop';
      const clean = await io.chat({ directive: 'x', ms: 5000 });
      srv.closeAllConnections && srv.closeAllConnections(); await new Promise(r => srv.close(r));
      A.ok(!!cut.error && cut.outcome === 'cut_short' && !clean.error && /Line one/.test(clean.text || ''),
        'review r7: the terminal\'s chat resolves a cut reply as an error (its text beside it), a finished one as its text (got ' + JSON.stringify({ cut, clean }) + ')');
    }

    // 20. THE ROUTINES WINDOW'S RUN NOW (frontend/app/windows/routines.js, the press's stream reader and verdict sliced): a Stop toasted a red
    //     "schedule did not finish" warn; a press whose WORK LINE someone stopped (its entry run clean) toasted green "routine ran" — the stream
    //     carries the entry run only, so the verdict reads the fire's receipt
    {
      const btnSrc = read('frontend/app/windows/routines.js');
      const at = btnSrc.indexOf('            const reader = resp.body.getReader()');
      const body = at < 0 ? '' : btnSrc.slice(at, btnSrc.indexOf('\n', btnSrc.indexOf('notify(', at)));
      async function press(events, receipt) {
        const bytes = new TextEncoder().encode(events.map(([name, payload]) => JSON.stringify({ name, payload })).join('\n') + '\n');
        let sent = false;
        const reader = { async read() { if (sent) return { done: true }; sent = true; return { done: false, value: bytes }; } };
        const ob = { innerHTML: '' }, toasts = [];
        const Harness = { api: { get: async () => ({ jobs: [{ id: 'j1', lastFire: receipt }] }) } };
        await new Function('resp', 'TextDecoder', 'ob', 'esc', 'notify', 'RunOutcome', 'Harness', 'id', 'return (async () => {\n' + body + '\n})();')(
          { body: { getReader: () => reader } }, TextDecoder, ob, v => String(v == null ? '' : v), (m, k) => toasts.push([m, k]), RunOutcome, Harness, 'j1');
        return toasts.pop() || [];
      }
      const start = ['agent.run.start', { agentId: 'agent', runId: 'rn1', trigger: 'manual' }];
      const stopPress = body ? await press([start, ['agent.run.end', { agentId: 'agent', runId: 'rn1', reason: 'cancelled', outcome: 'stopped' }]], { runId: 'rn1', outcome: 'stopped' }) : [];
      const linePress = body ? await press([start, ['agent.token', { runId: 'rn1', delta: 'stage one draft' }], ['agent.run.end', { agentId: 'agent', runId: 'rn1', reason: 'done', outcome: 'succeeded' }]], { runId: 'rn1', outcome: 'stopped' }) : [];
      const cleanPress = body ? await press([start, ['agent.run.end', { agentId: 'agent', runId: 'rn1', reason: 'done', outcome: 'succeeded' }]], { runId: 'rn1', outcome: 'succeeded' }) : [];
      A.ok(stopPress[0] === 'schedule stopped before it finished' && stopPress[1] === '' && linePress[0] === 'schedule stopped before it finished' && cleanPress[0] === 'schedule ran' && cleanPress[1] === 'good',
        'review r7: Run Now says a stop as a stop — its own, or its work line\'s by the fire\'s receipt — never a red warn or a green "routine ran" (got ' + JSON.stringify({ stopPress, linePress, cleanPress }) + ')');
    }

    // 21. THE ROUTINE'S STATUS WORD to a lead, a channel and an app (an older record kept lastStatus 'error' beside its stopped outcome):
    //     routine.list told the lead 'error', Telegram /routines "last error (…cancelled…)", an app "last refresh failed"
    {
      const { makeRoutineTools } = require('../../sidecar/tools/builtin/routines.js');
      const older = { id: 'old-stop', name: 'digest', agentId: 'agent', enabled: true, lastRunAt: '2023-11-14T22:14:20.000Z', lastStatus: 'error', lastOutcome: 'stopped', lastReason: 'cancelled', lastError: 'run ended without completion — it was cancelled before it finished [cancelled]' };
      let listed = [];
      try { listed = JSON.parse((await makeRoutineTools({ listJobs: () => [older] }).listTool.run({}, { agentId: 'agent' })).content).jobs || []; } catch (_) { listed = []; }
      const lead = (listed[0] || {}).lastStatus;
      // (review 9.3: the real module's jobLine — it reads the record's outcome through the module's recordOutcome and RunOutcome)
      const { makeSlashActions } = require('../../sidecar/slash-actions.js');
      const line = makeSlashActions({})._internals.jobLine(older, 0, 'agent');
      const appsSrc = read('frontend/app/apps.js');
      A.ok(lead === 'stopped' && /last run stopped before it finished/.test(line) && !/last error/.test(line) && /else if \(s\.lastStatus === 'stopped'\) parts\.push\('last refresh was stopped before it finished'\)/.test(appsSrc),
        'review r7: a stopped fire reads stopped to the lead, a channel\'s /routines and an app, never "error" / "last refresh failed" (got ' + JSON.stringify({ lead, line }) + ')');
    }

    // 22. THE PAGE AUTOPILOT (frontend/app/autopilotstore.js act, the real module; review 7.1, CHAT_RECEIVER): deps.chat is Harness.chat, which
    //     hands back a reply the provider cut, a limit or a STOP ended as { text, outcome } with no error. The act took each of its three replies
    //     on the error flag alone: a cut DO reply ("2. Tag the rel") was presented as a finished desk draft — and with cabinet:write granted,
    //     written as a real file — and a stopped review could swap in a truncated revision or default to 'ship'
    {
      const savedAutopilot = global.Autopilot;
      global.Autopilot = require('../../frontend/app/autopilot.js');
      let presented = [], writes = [];
      let got = null;
      try {
        const { AutopilotStore } = require('../../frontend/app/autopilotstore.js');
        const at = 1e6;
        const beliefs = { goals: [{ text: 'ship the StarNet beta to 100 users', updatedAt: at }], pain: [{ text: 'manual release notes eat my fridays', updatedAt: at }],
          stack: [{ text: 'node and plain js', updatedAt: at }], identity: [{ text: 'andro, solo builder', updatedAt: at }] };
        const PROPOSE = 'JOB: Beta launch checklist\nKIND: advance-goal\nGROUNDS: ship the StarNet beta to 100 users\nCONFIDENCE: high\nSPEC: a pre-launch checklist';
        const chatWith = (doReply, reviewReply) => async ({ messages }) => {
          const c = messages[0].content;
          if (/Propose up to/.test(c)) return { text: PROPOSE, outcome: 'succeeded' };
          if (/Do this ONE job/.test(c)) return doReply;
          if (/SELF-REVIEW/.test(c)) return reviewReply;
          return { text: '' };
        };
        const actWith = async chat => {
          presented = []; writes = [];
          AutopilotStore.init({ install: false, now: () => at, getPosture: () => ({ enabled: true, actsUnattended: true, leashPerDay: 5 }),
            getDossier: () => ({ known: ['goals', 'stack', 'pain', 'identity'], blank: [], familiarity: 4 / 7 }), getBeliefs: d => beliefs[d] || [],
            getSystem: () => 'S', getName: () => 'NOVA', offerCuriosity: () => true, chat, present: d => presented.push(d), idleMs: 120000,
            canWriteFiles: () => true, hasCabinet: () => true, writeFile: async o => { writes.push(o.path); return { ok: true, path: o.path }; } });
          AutopilotStore.reset();
          const r = await AutopilotStore.act();
          return { delivered: r.delivered, reason: r.reason || null, presented: presented.length, body: presented[0] ? presented[0].body : null, writes: writes.length };
        };
        const FULL = { text: 'TITLE: Beta launch checklist\n1. Freeze the build\n2. Tag the release\n3. Smoke test', outcome: 'succeeded' };
        const SHIP = { text: 'VERDICT: ship\nNOTE: solid', outcome: 'succeeded' };
        got = {
          cutDraft: await actWith(chatWith({ text: 'TITLE: Beta launch checklist\n1. Freeze the build\n2. Tag the rel', outcome: 'cut_short', finishReason: 'length', endReason: 'done' }, SHIP)),
          stoppedDraft: await actWith(chatWith({ text: 'TITLE: Beta launch checklist\n1. Freeze', outcome: 'stopped', endReason: 'cancelled' }, SHIP)),
          cutReview: await actWith(chatWith(FULL, { text: 'VERDICT: revise\nREVISED:\nTITLE: Beta launch checklist\n1. Fre', outcome: 'cut_short', finishReason: 'length' })),
          stoppedReview: await actWith(chatWith(FULL, { text: 'VERDICT: sh', outcome: 'stopped' })),
          clean: await actWith(chatWith(FULL, SHIP))
        };
      } catch (e) { got = { threw: String((e && e.stack) || e).slice(0, 300) }; }
      finally { global.Autopilot = savedAutopilot; }
      const stoodDown = (r, why) => !!r && r.delivered === false && r.reason === why && r.presented === 0 && r.writes === 0;
      A.ok(!!got && stoodDown(got.cutDraft, 'not-done') && stoodDown(got.stoppedDraft, 'stopped') && stoodDown(got.cutReview, 'not-done') && stoodDown(got.stoppedReview, 'stopped')
        && got.clean && got.clean.delivered === true && got.clean.presented === 1 && /3\. Smoke test/.test(String(got.clean.body)) && got.clean.writes === 1,
        'review 7.1: the page autopilot takes a reply only when its run SUCCEEDED — a cut or stopped draft or review is never a desk draft or a file, and an unfinished review is never \'ship\' (got ' + JSON.stringify(got) + ')');
    }

    // 23. THE SESSION STARTERS (frontend/app/starterstore.js request, the real module; review 7.1, CHAT_RECEIVER): a generation the provider cut
    //     was parsed as the session's idea list on its error flag alone
    {
      let got = null;
      try {
        const S = require('../../frontend/app/starters.js'), { StarterStore: Store } = require('../../frontend/app/starterstore.js');
        let time = 1800000000000;
        const memory = {}, storage = { getItem: k => memory[k] || null, setItem: (k, v) => { memory[k] = v; }, removeItem: k => { delete memory[k]; } };
        const ctx = S.context({ now: time, agentId: 'agent', goal: { id: 'g', text: 'Build a usable revenue dashboard for my subscription product', status: 'active' } });
        const row = { title: 'Build the subscription revenue dashboard', why: 'Your active goal is a usable revenue dashboard for your subscription product.', deliverable: 'A working revenue dashboard with tested calculations.', prompt: 'Build a revenue dashboard for the subscription product. Inspect the existing project, implement the main workflow, and test the calculations before reporting the result.', sourceIds: ['goal:g'], kind: 'build', sessionId: null, requiredCapabilities: [] };
        let reply = null;
        Store.init({ engine: S, storage, now: () => time, enabled: () => true, generate: async () => reply, fetch: async () => ({ ok: true }) });
        Store.reset();
        const ask = async r => { reply = r; time += Store.GAP + 1; const out = await Store.request(ctx, { force: true }); return { status: out.status, ideas: (out.ideas || []).length }; };
        got = {
          cut: await ask({ text: JSON.stringify({ suggestions: [row] }), outcome: 'cut_short', finishReason: 'length' }),
          stopped: await ask({ text: JSON.stringify({ suggestions: [row] }), outcome: 'stopped' }),
          clean: await ask({ text: JSON.stringify({ suggestions: [row] }), outcome: 'succeeded' })
        };
        Store.reset();
      } catch (e) { got = { threw: String((e && e.message) || e) }; }
      A.ok(!!got && got.cut && got.cut.status === 'error' && got.cut.ideas === 0 && got.stopped.status === 'error' && got.stopped.ideas === 0 && got.clean.status === 'ready' && got.clean.ideas === 1,
        'review 7.1: the session starters take a generation only when its run SUCCEEDED — a cut or stopped reply is no idea list (got ' + JSON.stringify(got) + ')');
    }

    // 24. THE NIGHT SHIFT'S REVIEW (sidecar/index.js: nightshiftChat sliced whole over a stand-in runOnce, and runNightshiftBeat's critique step
    //     sliced; review 7.1): nightshiftChat already resolved an unfinished reply as { error }, but the beat's critique read any error as "no review"
    //     and shipped the draft as if reviewed — a review the provider cut, or a STOP / E-STOP mid-review, still recorded and announced a draft.
    //     It stands down now; a review whose run RAISED an error ships the finished draft unreviewed, as before
    {
      let got = null;
      try {
        const chatSrc = sidecarTopLevelFunction('nightshiftChat');
        const ends = { cut: { reason: 'done', finishReason: 'length' }, stopped: { reason: 'cancelled' }, done: { reason: 'done', finishReason: 'stop' } };
        // (channel-delivery-ledger: nightshiftChat joins its reply through the one assembler, sidecar/reply-assembler.js)
        const { makeReplyAssembler } = require('../../sidecar/reply-assembler.js');
        const chatOf = kind => new Function('NIGHTSHIFT_AGENT', 'cronIdentityFor', 'cronProviderFor', 'cronKeyFor', 'cronModelFor', 'cronHasCredential', 'crypto', 'runTable', 'runOnce', 'PromptScrub', 'cronSystemFor', 'RunOutcome', 'makeReplyAssembler', 'getProviderProfile',
          chatSrc + '\nreturn nightshiftChat;')('agent', () => ({}), () => 'openrouter', () => 'sk', () => 'test/model', () => true, { randomUUID: () => 'ns-r' }, require('../../sidecar/run-table.js').makeRunTable(),
          async o => { if (kind === 'raised') { o.emit('agent.run.error', { runId: o.runId, message: 'rate limited' }); o.emit('agent.run.end', { runId: o.runId, reason: 'error' }); return; }
            o.emit('agent.token', { runId: o.runId, delta: 'VERDICT: sh' }); o.emit('agent.run.end', Object.assign({ runId: o.runId }, ends[kind])); },
          { scrubStored: s => s }, () => 'SYS', RunOutcome, makeReplyAssembler, require('../../sidecar/providers/factory.js').getProviderProfile);
        const beatSrc = sidecarTopLevelFunction('runNightshiftBeat');
        const from = beatSrc.indexOf('  const qRes = await nightshiftChat('), to = beatSrc.indexOf("  if (crit.verdict === 'revise' && crit.revised) deliverable = crit.revised;");
        const step = from >= 0 && to > from ? beatSrc.slice(from, to) : '';
        const review = new Function('nightshiftChat', 'Autopilot', 'deliverable', 'sel', 'style', 'standingOrders', 'agentId', 'system', 'signal', 'opts',
          'return (async () => {\n' + step + '\nreturn { delivered: \'ships\', verdict: crit.verdict };\n})();');
        const Autopilot = require('../../frontend/app/autopilot.js');
        const run = async kind => {
          const r = await review(chatOf(kind), Autopilot, { title: 'Beta launch checklist', body: '1. Freeze the build' }, { selected: { title: 'Beta launch checklist' } }, '', '', 'agent', 'S', undefined, {});
          return { delivered: r.delivered, reason: r.reason ? String(r.reason).slice(0, 60) : null };
        };
        got = { sliced: !!step, cut: await run('cut'), stopped: await run('stopped'), raised: await run('raised') };
      } catch (e) { got = { threw: String((e && e.message) || e) }; }
      A.ok(!!got && got.sliced && got.cut.delivered === false && /without completion/.test(String(got.cut.reason)) && got.stopped.delivered === false && /without completion/.test(String(got.stopped.reason))
        && got.raised.delivered === 'ships',
        'review 7.1: the night shift never ships a draft whose review was cut or stopped; a review that raised an error ships it unreviewed, as before (got ' + JSON.stringify(got) + ')');
    }

    // 25. THE PAGE'S WIRE PREFLIGHT (frontend/app/app.js preflightWire, sliced whole over a stand-in Harness; review 7.2, the RELAY and the BARE
    //     GATE): the awakening's one real "Reply with exactly: OK" round trip gated on `res.error || !text` alone, and Harness.chat hands back a
    //     reply the provider cut, a limit or a STOP ended, or a filter refused as { text, outcome } with no error — so a cut, stopped,
    //     budget-ended or refused "OK" passed the wire and the awakening began on it. The terminal's wire test (bin/lib/awaken.js) refused it
    {
      let got = null;
      try {
        const appSrc = fs.readFileSync(path.join(ROOT, 'frontend/app/app.js'), 'utf8');
        const from = appSrc.indexOf('  async function preflightWire() {'), to = from >= 0 ? appSrc.indexOf('\n  }\n', from) : -1;
        const fnSrc = from >= 0 && to > from ? appSrc.slice(from, to + 4) : '';
        let reply = null;
        const Harness = { chat: async () => reply };
        // the 30-second stall timer never fires here: every stand-in reply settles first, and the fold leaves no timer behind
        const preflight = new Function('Harness', 'RunOutcome', 'setTimeout', fnSrc + '\nreturn preflightWire;')(Harness, RunOutcome, () => 0);
        const wire = async r => { reply = r; return preflight(); };
        got = {
          sliced: !!fnSrc,
          cut: await wire({ text: 'OK', outcome: 'cut_short', finishReason: 'length' }),
          stopped: await wire({ text: 'OK', outcome: 'stopped' }),
          budget: await wire({ text: 'OK', outcome: 'out_of_budget' }),
          refused: await wire({ text: 'OK', outcome: 'refused' }),
          raised: await wire({ text: '', error: 'Your OpenRouter balance is empty.', outcome: 'failed' }),
          clean: await wire({ text: 'OK', outcome: 'succeeded' }),
          older: await wire({ text: 'OK', outcome: '' })
        };
      } catch (e) { got = { threw: String((e && e.message) || e) }; }
      const closed = (r, words) => !!r && r.ok === false && words.test(String(r.why));
      A.ok(!!got && got.sliced && closed(got.cut, /did not finish: the reply was cut short/) && closed(got.stopped, /did not finish: stopped before it finished/)
        && closed(got.budget, /did not finish: hit a spending limit/) && closed(got.refused, /did not finish: the model declined/)
        && closed(got.raised, /balance is empty/) && got.clean && got.clean.ok === true && got.older && got.older.ok === true,
        'review 7.2: the page\'s wire preflight passes only a reply whose run SUCCEEDED — a cut, stopped, budget-ended or refused "OK" closes the wire with the outcome\'s words, as the terminal\'s wire test does (got ' + JSON.stringify(got) + ')');
    }
  }
}

module.exports = { runR7Folds };
