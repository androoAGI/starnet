/* Behavioural fold tests (reviews r8 - r9.3: OUTCOME TABLE) for test/outcome-family.census.test.js. */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

async function runR8Folds({ A, ROOT, RunOutcome, CUT, DONE, RAISED, sidecarSourceFiles, sidecarTopLevelFunction }) {
  // ===================== review r8: THE OUTCOME TABLE — every outcome keeps its own word and colour (behavioural) =====================
  // THE FAMILY LAW, per outcome: a stop is never reported or counted as a failure (nor a success); a question ('asked') is never STOPPED and never
  // failed; a failure is never a stop; a cut reply, a spend or step limit, an empty reply and a refusal each keep their own word; and a reply or row
  // with no terminal outcome is never a success. Each fold drives the surface's real code (a module, or the function sliced from the page, the
  // terminal or the sidecar) over the outcomes and checks the law on its words and tones.
  {
    const { functionSourceIn } = require('../helpers/source.js');
    const read8 = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const sidecarRead8 = rel => (sidecarSourceFiles().find(f => f.rel.replace(/\\/g, '/') === rel) || {}).text || '';   // the sidecar's, through the source helper
    const ENDS = {
      succeeded: { reason: 'done', outcome: 'succeeded' }, asked: { reason: 'clarifying', outcome: 'asked' }, stopped: { reason: 'cancelled', outcome: 'stopped' },
      cut_short: { reason: 'done', finishReason: 'length', outcome: 'cut_short' }, out_of_budget: { reason: 'budget', outcome: 'out_of_budget' },
      step_limit: { reason: 'max_iters', outcome: 'step_limit' }, empty: { reason: 'empty', outcome: 'empty' },
      refused: { reason: 'refusal', outcome: 'refused', failureCode: 'content_policy_blocked' }, failed: { reason: 'error', outcome: 'failed', failureCode: 'rate_limit' }
    };
    const law = (where, said, opts) => {   // said: outcome -> { word, tone }; tones: 'bad' (failure) · 'stop' · 'ask' · …
      const o = opts || {};
      const bad = [];
      const failTone = o.failTone || 'bad', stopTone = o.stopTone;
      if (said.stopped && said.stopped.tone === failTone) bad.push('a stop in the failure tone');
      if (said.stopped && /fail/i.test(said.stopped.word)) bad.push('a stop worded as a failure');
      if (said.asked && (/stop|fail|error/i.test(said.asked.word) || said.asked.tone === failTone || (stopTone && said.asked.tone === stopTone))) bad.push('a question worded or toned as a stop / failure (' + JSON.stringify(said.asked) + ')');
      if (said.failed && (/\bstop/i.test(said.failed.word) || (stopTone && said.failed.tone === stopTone))) bad.push('a failure worded or toned as a stop (' + JSON.stringify(said.failed) + ')');
      for (const k of ['cut_short', 'out_of_budget', 'step_limit', 'empty', 'refused', 'blocked']) if (said[k] && (said[k].tone === failTone || /\bfail/i.test(said[k].word))) bad.push(k + ' folded into failed (' + JSON.stringify(said[k]) + ')');
      // review 9.3: and never the STOP's — a spend cap said "stopped at a spending limit" (RunOutcome.PHRASE, the phone push, the HUD toast) and
      // passed, because this law read an unfinished outcome only against the failure; the stop's word and tone are the stop's alone
      for (const k of ['cut_short', 'out_of_budget', 'step_limit', 'empty', 'refused', 'blocked']) if (said[k] && (/\bstop/i.test(said[k].word) || (stopTone && said[k].tone === stopTone))) bad.push(k + ' worded or toned as a stop (' + JSON.stringify(said[k]) + ')');
      // review 9: an INTERRUPTED run (a restart, the liveness check) is its own outcome — never the failure's tone, never the stop's word or tone
      if (said.interrupted && (said.interrupted.tone === failTone || /^[^A-Za-z]*(?:stop|fail)/i.test(said.interrupted.word) || (stopTone && said.interrupted.tone === stopTone))) bad.push('an interruption worded or toned as a stop / failure (' + JSON.stringify(said.interrupted) + ')');
      const words =Object.entries(said).map(([k, v]) => [k, v.word]);
      for (let i = 0; i < words.length; i++) for (let j = i + 1; j < words.length; j++) if (words[i][1] === words[j][1]) bad.push(words[i][0] + ' and ' + words[j][0] + ' share one word "' + words[i][1] + '"');
      A.ok(bad.length === 0, 'review r8: ' + where + ' — each outcome its own word and tone (' + bad.join('; ') + ') (got ' + JSON.stringify(said) + ')');
    };
    /* review 9: COMMS' PRESENCE CARD as the page draws it — its word and classes from the card's own decision (chat.js PRESENCE_END + presenceLook),
       its COLOUR from each stylesheet's cascade: the last `.resolved.<classes>` colour rule (every one the same specificity) whose classes the card
       carries. (The tip before review 9 decided inline in resolvePresence; that region is read the same way, so a fold fails there on what the
       card SAID, never on a missing name.) */
    const presenceCard = (() => {
      const chat = fs.readFileSync(path.join(ROOT, 'frontend/app/chat.js'), 'utf8');
      const t0 = chat.indexOf('  const PRESENCE_END = '), t1 = chat.indexOf('  function presenceLook(');
      const fn = functionSourceIn(chat, 'presenceLook');
      let decide = null;
      if (t0 >= 0 && t1 > t0 && fn) {
        const pl = new Function('RunOutcome', chat.slice(t0, t1) + fn + '\nreturn presenceLook;')(RunOutcome);
        decide = o => { const l = pl(o); return { word: l.word, classes: ['resolved', l.cls, 'tone-' + l.tone] }; };
      } else {
        const from = chat.indexOf('    const isErr = !!opts.error, needsVerify'), to = from < 0 ? -1 : chat.indexOf('\n', chat.indexOf('    let label = isErr ?', from));
        const legacy = from >= 0 && to > from ? new Function('opts', 'card', 'RunOutcome', chat.slice(from, to) + '\nreturn label;') : null;
        if (legacy) decide = o => { const classes = []; const word = legacy(o, { classList: { add: (...c) => classes.push(...c) } }, RunOutcome); return { word, classes }; };
      }
      const sheets = ['frontend/css/comms.css', 'frontend/css/comms-convo.css', 'frontend/css/pipglass.css'].map(rel => {
        const css = fs.readFileSync(path.join(ROOT, rel), 'utf8'), rules = [];
        const RULE = /(?:#comms-presence|\.comms-presence)\.resolved((?:\.[\w-]+)+)\s*\{([^}]*)\}/g;
        for (let m = RULE.exec(css); m; m = RULE.exec(css)) { const c = /(?:^|;)\s*color:\s*([^;]+)/.exec(m[2]); if (c) rules.push({ cls: m[1].slice(1).split('.'), color: c[1].trim() }); }
        return { rel, rules: rules.filter(r => !r.cls.some(c => c === 'has-fold' || c === 'open')) };
      });
      const colourIn = (sheet, classes) => { let c = 'default'; for (const r of sheet.rules) if (r.cls.every(x => classes.includes(x))) c = r.color; return c; };
      return decide ? { decide, sheets, colourIn } : null;
    })();

    // r8.1 THE TERMINAL'S CHAT (bin/lib/station-io.js, over a loopback station; review 7.3 major): a reply with NO terminal outcome resolved { text } —
    //      a stall past the time limit after one token, a stream that ended with no agent.run.end — and the awakening's wire test passed a dead wire;
    //      an unfinished end with no text was worded "the run ended: <reason>" with no outcome
    {
      const http = require('http');
      const { makeStationIO } = require('../../bin/lib/station-io.js');
      let mode = 'stall';
      const srv = http.createServer((req, res) => {
        req.resume(); req.on('end', () => {
          res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
          if (mode !== 'budget') res.write(JSON.stringify({ name: 'agent.token', payload: { delta: 'O' } }) + '\n');
          if (mode === 'noend') res.end();
          else if (mode === 'budget') res.end(JSON.stringify({ name: 'agent.run.end', payload: { reason: 'budget', outcome: 'out_of_budget' } }) + '\n');
          else if (mode === 'clean') res.end(JSON.stringify({ name: 'agent.run.end', payload: { reason: 'done', outcome: 'succeeded' } }) + '\n');
        });
      });
      await new Promise(r => srv.listen(0, '127.0.0.1', r));
      const port = srv.address().port;
      const io = makeStationIO({ host: '127.0.0.1', port, base: 'http://127.0.0.1:' + port, token: () => 't', request: async () => ({}) });
      const stall = await io.chat({ directive: 'x', ms: 300 });
      mode = 'noend'; const noend = await io.chat({ directive: 'x', ms: 5000 });
      mode = 'budget'; const budget = await io.chat({ directive: 'x', ms: 5000 });
      mode = 'clean'; const clean = await io.chat({ directive: 'x', ms: 5000 });
      srv.closeAllConnections && srv.closeAllConnections(); await new Promise(r => srv.close(r));
      A.ok(!!stall.error && stall.outcome === 'failed' && stall.failureCode === RunOutcome.NO_TERMINAL && !!noend.error && noend.outcome === 'failed'
        && budget.error === 'the reply did not finish: hit a spending limit' && budget.outcome === 'out_of_budget' && !clean.error && clean.text === 'O',
        'review r8: the terminal\'s chat never takes a reply with no terminal outcome for a finished one (a stall, an end-less stream), and words every unfinished end by its outcome, text or no text (got ' + JSON.stringify({ stall, noend, budget, clean }) + ')');
    }

    // r8.2 THE WIRE TEST'S HEADLINE (frontend/app/app.js and bin/lib/awaken.js wireTestLine, sliced; review 7.3 minor + nit): a STOP or a spending
    //      limit read "your model didn't answer … dead wire"; the page's preflight carries the outcome; Harness.chat's no-error reply its failureCode
    {
      // the page's headline lines are onWakeAttempt's own (sliced from the first outcome branch through the dead-wire line); the terminal's twin
      // is awaken.js wireTestLine
      const appWake = read8('frontend/app/app.js');
      const pFrom = appWake.indexOf("      if (wire.outcome === 'stopped') {"), pTo = pFrom >= 0 ? appWake.indexOf('\n', appWake.indexOf("msg.textContent = 'your model didn’t answer'", pFrom)) : -1;
      const page = pFrom >= 0 && pTo > pFrom ? appWake.slice(pFrom, pTo) : '', term = functionSourceIn(read8('bin/lib/awaken.js'), 'wireTestLine');
      const pageRun = page ? new Function('wire', 'msg', 'wireVia', page + '\nreturn false;') : null;
      const pageLine = pageRun ? (why, outcome) => { const msg = { textContent: '' }; pageRun({ why, outcome }, msg, ''); return msg.textContent; } : null;
      const termLine = term ? new Function(term + '\nreturn wireTestLine;')() : null;
      const W = 'the reply did not finish: stopped before it finished';
      const got = pageLine && termLine ? { stopped: [pageLine(W, 'stopped'), termLine(W, 'stopped')], budget: [pageLine('x', 'out_of_budget'), termLine('x', 'out_of_budget')],
        cut: [pageLine('the reply did not finish: the reply was cut short', 'cut_short'), termLine('the reply did not finish: the reply was cut short', 'cut_short')], dead: [pageLine('provider 500', 'failed'), termLine('provider 500', '')] } : null;
      const twins = got && Object.values(got).every(([p, t]) => p.replace(/WAKE again/g, 'try again').replace(/ \(via [^)]*\)/, '') === t);
      A.ok(!!got && twins && got.stopped.every(s => !/didn.t answer|dead wire/.test(s) && /stopped before it finished/.test(s)) && got.budget.every(s => /spending limit/.test(s) && !/didn.t answer/.test(s))
        && got.cut.every(s => /did not finish/.test(s) && !/didn.t answer/.test(s)) && got.dead.every(s => /didn.t answer/.test(s) && /dead wire/.test(s)),
        'review r8: the wire test says a stop, a spending limit and an unfinished "OK" as themselves — "your model didn\'t answer" only for a dead wire — the page and the terminal word for word (got ' + JSON.stringify(got) + ')');
      const appSrc = read8('frontend/app/app.js');
      const from = appSrc.indexOf('  async function preflightWire() {'), to = from >= 0 ? appSrc.indexOf('\n  }\n', from) : -1;
      let reply = null;
      const preflight = from >= 0 ? new Function('Harness', 'RunOutcome', 'setTimeout', appSrc.slice(from, to + 4) + '\nreturn preflightWire;')({ chat: async () => reply }, RunOutcome, () => 0) : null;
      reply = { text: 'OK', outcome: 'refused', errorCode: 'content_policy_blocked' };
      const refused = preflight ? await preflight() : null;
      A.ok(!!refused && refused.ok === false && refused.outcome === 'refused' && /content_policy_blocked/.test(refused.why)
        && /return \{ text: full, usage: lastUsage, runId, errorCode, outcome, endReason/.test(read8('frontend/app/harness.js')),
        'review r8: the page\'s preflight carries the unfinished reply\'s outcome and its failureCode (Harness.chat\'s no-error reply carries errorCode: the code read was dead) (got ' + JSON.stringify(refused) + ')');
    }

    // r8.3 THE TERMINAL'S CREW CARD (bin/lib/station-model.js statusOf / endRun / nowOf + bin/lib/tui.js lampOf · stateWords · tagOf + the floor
    //      plate; review 7.3 major): every unsuccessful end was key 'stopped' in the failure colour — a failure read "■ stopped", a stop the red
    //      of a crash, a question "■ stopped · clarifying" in red; endRun logged a question in red; the NOW text printed the bare reason word
    {
      const { makeStation } = require('../../bin/lib/station-model.js');
      const tui = require('../../bin/lib/tui.js');
      const camfeed = require('../../bin/lib/camfeed.js');
      const { makeFloor } = require('../../bin/lib/floor.js');
      const fl = makeFloor(camfeed.makeCamFeed());
      const TERM_TONE = { bad: 'bad', dim: 'stop', am: 'warn' };
      const card = {}, logs = {}, nows = {}, plates = {};
      for (const [k, e] of Object.entries(ENDS)) {
        const st = makeStation();
        st.setRoster({ agents: [{ agentId: 'agent', name: 'A', model: 'm' }] });
        st.apply('agent.run.start', { runId: 'r1', agentId: 'agent' }, 1000);
        st.apply('agent.run.end', Object.assign({ runId: 'r1', agentId: 'agent' }, e), 2000);
        const row = st.rows(2500)[0];
        const w = tui.stateWords(row.status, 2500, true), lamp = (tui.tagOf ? tui.tagOf(row.status, 2500) : null) || ['', ''];
        if (k !== 'succeeded') card[k] = { word: w[0] + (w[2] ? ' · ' + w[2] : ''), tone: k === 'asked' && w[1] === 'am' ? 'ask' : (TERM_TONE[w[1]] || w[1]), tag: lamp[0] + '|' + lamp[1] };
        const end = st.logOf('agent').filter(x => x.k !== 'start').pop();
        if (k !== 'succeeded') logs[k] = { word: end ? end.text : '(none)', tone: end ? ({ bad: 'bad', sys: 'stop', warn: 'warn' }[end.k] || end.k) : '' };
        nows[k] = st.rows(20000)[0].now;
        const pw = fl._stateWord ? fl._stateWord({ key: row.status.key, text: row.status.text }) : [['', '']];
        if (k !== 'succeeded') plates[k] = { word: pw[0][0], tone: { bad: 'bad', dim: 'stop', am: 'warn', 'am b': 'ask' }[pw[0][1]] || pw[0][1] };
      }
      law('the terminal crew card (statusOf + tui.stateWords)', card, { stopTone: 'stop' });
      law('the conversation\'s end line (endRun)', logs, { stopTone: 'stop' });
      law('the FLOOR name plate (floor.js stateWord over statusOf)', plates, { stopTone: 'stop' });
      A.ok(nows.failed === 'last run: failed (rate_limit)' && nows.stopped === 'last run: stopped before it finished' && nows.asked === 'last run: asked a question',
        'review r8: the crew card\'s NOW text says the last run in its outcome\'s words, its failureCode included — never the bare end word (got ' + JSON.stringify(nows) + ')');
    }

    // r8.4 THE TERMINAL FLOOR'S FLIGHTS (bin/lib/floor.js observe; review r8 sweep): every end but done / cancelled flew back as a red 'failed' flight,
    //      and the flight read the agent's LAST end, so two runs of one worker ending before a paint both flew with the later one's outcome
    {
      const camfeed = require('../../bin/lib/camfeed.js');
      const { makeFloor } = require('../../bin/lib/floor.js');
      const fl = makeFloor(camfeed.makeCamFeed());
      const ended = { wa: ENDS.asked, wb: ENDS.out_of_budget, wf: ENDS.failed, ws: ENDS.stopped, wc: ENDS.cut_short };
      const runs = new Map([['L', { runId: 'L', agentId: 'lead' }]]);
      for (const id of Object.keys(ended)) runs.set(id, { runId: id, agentId: 'worker', parentRunId: 'L' });
      fl.observe(runs, x => String(x).toUpperCase(), () => null, 1);
      for (const id of Object.keys(ended)) runs.delete(id);
      fl.observe(runs, x => String(x).toUpperCase(), runId => ended[runId] || null, 2);   // each run's OWN end (station-model endOf)
      const back = fl.log().filter(x => !/team\.dispatch/.test(x.text)).map(x => ({ word: x.text.replace(/^WORKER → LEAD\s+/, ''), tone: { bad: 'bad', fg: 'stop', am: 'warn' }[x.style] || x.style }));
      const said = {}; Object.keys(ended).forEach((id, i) => { said[ended[id].outcome] = back[i] || { word: '(none)', tone: '' }; });
      law('the terminal floor\'s flights back to the lead', said, { stopTone: 'stop' });
    }

    // r8.5 THE TERMINAL FLOWS strip and WORK page (bin/lib/station-model.js flows + tui.js): a job that finished with a problem and a stopped job
    //      read the idle ○ of a line that never ran, an interrupted one the failure ✗; the text printed the raw record word ("problem · 2m ago")
    {
      const { makeStation } = require('../../bin/lib/station-model.js');
      const look = {};
      for (const status of ['problem', 'stopped', 'interrupted', 'failed', 'delivered']) {
        const st = makeStation();
        st.applyLines({ lines: [{ lineId: 'L1', name: 'Support' }] }, [{ id: 'j1', line: 'L1', status, startedAt: 1000, endedAt: 2000 }]);
        const f = st.flows(130000)[0] || {};
        look[status] = { lamp: f.lamp, style: f.lampStyle, text: f.text };
      }
      A.ok(look.problem.lamp !== '○' && look.problem.style === 'am' && /finished with a problem/.test(look.problem.text) && look.stopped.lamp === '■' && look.stopped.style === 'dim'
        && look.interrupted.style !== 'bad' && look.delivered.lamp === '✓' && !/^problem/.test(look.problem.text),
        'review r8: the FLOWS strip lamps each line job status as itself — a problem is no idle line, a stop the plain ■, an interruption no failure (got ' + JSON.stringify(look) + ')');
    }

    // r8.6 THE TERMINAL /goal PAUSE (bin/lib/dashboard.js goalStallOf, sliced): every unsuccessful step paused "the step stopped (<raw reason>)" —
    //      "the step stopped (clarifying)" for a question, "(error)" with no failureCode for a rate limit
    {
      const src = functionSourceIn(read8('bin/lib/dashboard.js'), 'goalStallOf');
      const stall = src ? new Function('RunOutcome', src + '\nreturn goalStallOf;')(RunOutcome) : null;
      const said = {};
      if (stall) for (const [k, e] of Object.entries(ENDS)) if (k !== 'succeeded') said[k] = { word: stall(RunOutcome.ofEnd(e, null)), tone: '' };
      A.ok(!!stall && /asked you a question/.test(said.asked.word) && /rate_limit/.test(said.failed.word) && !/stopped \(/.test(JSON.stringify(said)), 'review r8: the /goal pause words each step by its outcome — a question is no stop, a failure names its code (got ' + JSON.stringify(said) + ')');
      if (stall) law('the terminal /goal pause', said);
    }

    // r8.7 THE TERMINAL'S RECEIPTS (bin/lib/station-commands.js + cli-core.js): `starnet flow run` on a job someone STOPPED printed "did not deliver"
    //      and exited 1 ("1 run failed"); `starnet watch` printed "■ error" with no code where `starnet -p` says "failed (rate_limit)"; the help
    //      called code 5 "stopped early" while a stop exits 4
    {
      const { flowCommand, makeWatchFormatter } = require('../../bin/lib/station-commands.js');
      const core = require('../../bin/lib/cli-core.js');
      const err = [], outw = [];
      const client = { request: async (method, p) => p === '/api/routing/lines/stats' ? { ok: true, status: 200, json: { lines: [{ lineId: 'L1', name: 'support' }] } }
        : p.indexOf('/api/line-jobs') === 0 ? { ok: true, status: 200, json: { jobs: [] } }
        : { ok: true, status: 502, json: { ok: false, stopped: true, error: 'stopped — you stopped this job before it reached the OUTBOX' } } };
      let code = null;
      try { code = await flowCommand({ args: ['run', 'L1', 'triage'], json: false }, { client }, { err: t => err.push(t), out: t => outw.push(t) }); } catch (e) { err.push('threw ' + (e && e.message)); }
      const fmt = makeWatchFormatter({ agent: 'NOVA' });
      const watched = fmt({ name: 'agent.run.end', payload: { runId: 'r', agentId: 'nova', reason: 'error', outcome: 'failed', failureCode: 'rate_limit' } }, 0).join(' ');
      A.ok(code === core.EXIT.CANCELLED && /was stopped/.test(err.join('')) && !/did not deliver/.test(err.join('')) && /failed \(rate_limit\)/.test(watched)
        && /4 stopped/.test(core.USAGE) && /5 did not finish/.test(core.USAGE) && !/stopped early/.test(core.USAGE),
        'review r8: a stopped line job exits as a stop and says so; `starnet watch` words a failed end as `starnet -p` does; the help never calls an unfinished run "stopped early" (got ' + JSON.stringify({ code, err, watched }) + ')');
      const dash = read8('bin/lib/dashboard.js');
      const fs8 = functionSourceIn(dash, 'flowStopped');
      A.ok(!!fs8 && new Function(fs8 + '\nreturn flowStopped;')()({ json: { ok: false, stopped: true } }) === true && /else if \(flowStopped\(r\)\) flash\('■ '/.test(dash),
        'review r8: the dashboard\'s /flow run flashes a stopped job as a stop, never the failure flash');
    }

    // r8.8 THE TASK BOARD (chat.js's run-end verdict lines + noteStopReason, sliced; stationui.js stateChip / activeAggregate / boardEnd, sliced;
    //      review 7.3 major + r8 sweep): a run that ASKED read "■ STOPPED — REVIEW", a cut reply "✗ RUN FAILED — REVIEW" (and the rail's "last
    //      run failed"), a refusal, a limit and an end-only failure STOPPED; a run with no recorded outcome FINISHED
    {
      const chat = read8('frontend/app/chat.js'), ui = read8('frontend/app/stationui.js');
      const at = Math.min(...['const chipOc = ', 'const chipOk = '].map(k => chat.indexOf(k)).filter(i => i >= 0));
      const endAt = chat.indexOf('\n', chat.indexOf('Workstreams.noteRunEnd(ws.id, thisRunId, chipOk', at));
      const verdictSrc = at >= 0 && endAt > at ? chat.slice(at, endAt) : '';
      const stopSrc = functionSourceIn(chat, 'noteStopReason');
      const W = require('../../frontend/app/workstreams.js');
      const chipFns = ['boardEnd', 'stateChip', 'activeAggregate'].map(n => functionSourceIn(ui, n)).filter(Boolean).join('\n');
      const board = new Function('Channels', 'RunOutcome', chipFns + '\nreturn { stateChip, activeAggregate };')({ isBusy: () => false }, RunOutcome);
      const verdict = verdictSrc ? new Function('runOutcome', 'endReason', 'finishReason', 'thisRunId', 'ws', 'Workstreams', 'RunOutcome', verdictSrc) : null;
      const noteStop = stopSrc ? new Function('Workstreams', 'RunOutcome', stopSrc + '\nreturn noteStopReason;')(W, RunOutcome) : null;
      const said = {}, rows = {};
      for (const [k, e] of Object.entries(ENDS)) {
        W.reset();
        const ws = W.create('t-' + k, { kind: 'task', activate: false });
        W.appendRun(ws.id, 'r-' + k, 1);
        const s = W.get(ws.id); s.lane = 'active';
        const end = Object.assign({}, e); if (k === 'failed') delete end.failureCode;   // an END-ONLY failure: reason 'error', no agent.run.error
        if (verdict) verdict(end.outcome, end.reason, end.finishReason, 'r-' + k, s, W, RunOutcome);
        if (noteStop && end.reason !== 'done' && end.reason !== 'clarifying') noteStop(s, 'stop line', 'r-' + k, end.reason);
        const chip = board.stateChip(s).replace(/<[^>]+>/g, '');
        rows[k] = { lastRunOk: s.lastRunOk, chip, head: board.activeAggregate([s]).replace(/<[^>]+>/g, '') };
        if (k !== 'succeeded') said[k] = { word: chip, tone: /FAILED/.test(chip) ? 'bad' : /STOPPED/.test(chip) ? 'stop' : 'other' };
      }
      W.reset();
      const legacy = W.create('legacy', { kind: 'task', activate: false }); W.appendRun(legacy.id, 'r-old', 1); W.get(legacy.id).lane = 'active';
      const legacyChip = board.stateChip(W.get(legacy.id)).replace(/<[^>]+>/g, '');
      law('the task board chip', said);
      A.ok(!!verdict && !!noteStop && /ASKED/.test(rows.asked.chip) && /1 ASKED/.test(rows.asked.head) && /STOPPED/.test(rows.stopped.chip) && /FINISHED/.test(rows.succeeded.chip)
        && rows.cut_short.lastRunOk !== false && rows.failed.lastRunOk === false && /FAILED/.test(rows.failed.chip) && !/FINISHED/.test(legacyChip),
        'review r8: the board says each run\'s outcome — a question ASKED, a cut reply or a limit its own state (never FAILED, never the rail\'s "last run failed"), only a failure FAILED, a run with no recorded outcome never FINISHED (got ' + JSON.stringify({ rows, legacyChip }) + ')');
      W.reset();
    }

    // r8.9 THE DELEGATED CARD (frontend/app/delegated.js stateOf / lineHtml; review r8 sweep): a worker someone stopped through the ledger
    //      (subagents.interrupt: { status: 'interrupted', reason: 'interrupted' }; cancelChildren: reason 'cancelled: its parent run … was cancelled')
    //      read red with a failed batch lamp; a budget-ended worker was "1 stopped" in red
    {
      const saved = { Channels: global.Channels, Overseer: global.Overseer, App: global.App, document: global.document };
      global.Channels = { pendingOf: () => null, pendingAllOf: () => [], isBusy: () => false, elapsedOf: () => NaN, runIdOf: () => '' };
      global.Overseer = { snapshot: () => ({ workers: [], threads: [] }), fresh: () => true };
      global.App = { agentName: id => id };
      global.document = undefined;
      require('../helpers/frontend-esc.js').installEsc();
      try {
        const D = require('../../frontend/app/delegated.js');
        const ws = o => Object.assign({ id: 'k', history: [], runIds: ['r'] }, o);
        const got = {};
        for (const [name, rec] of Object.entries({ ownStop: { status: 'interrupted', reason: 'interrupted' }, leadStop: { status: 'interrupted', reason: 'cancelled: its parent run L was cancelled' }, budget: { status: 'error', reason: 'budget' } })) {
          const w = Object.assign({ id: 'w-' + name, runId: 'r', agentId: 'c', leadId: 'agent' }, rec);
          D._internals.opened.add('b-' + name);
          const html = D._internals.lineHtml({ lead: 'b-' + name, rows: [{ ws: ws({ id: 'k1' + name, agentId: 'a', title: 'One', lastRunReason: 'done' }), worker: null }, { ws: ws({ id: 'k-' + name, agentId: 'c', title: 'Three', lastRunReason: '' }), worker: w }] }, 'home');
          const st = D.stateOf({ ws: ws({ id: 'k-' + name, agentId: 'c', title: 'Three', lastRunReason: '' }), worker: w }, 'home', 'L');
          got[name] = { cls: st.cls, halted: !!st.halted, lamp: (/<span class="dg-lamp ([^"]+)"/.exec(html) || [])[1], sum: (/<span class="dg-line-sum ([^"]+)">([^<]*)/.exec(html) || []).slice(1).join(': ') };
        }
        A.ok(got.ownStop.halted && got.leadStop.halted && got.ownStop.lamp !== 'failed' && got.leadStop.lamp !== 'failed' && got.budget.cls !== 'stopped' && got.budget.cls !== 'failed'
          && got.budget.lamp !== 'failed' && !/stopped/.test(got.budget.sum),
          'review r8: a worker stopped through the ledger is a stop (halted, no failed batch); a budget-ended worker is no stop and no failure (got ' + JSON.stringify(got) + ')');
      } finally { for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete global[k]; else global[k] = saved[k]; } }
    }

    // r8.10 COMMS' PRESENCE CARD and STOP TOAST (frontend/app/chat.js resolvePresence's label, sliced): every end but 'done' read "■ RUN STOPPED" — a
    //       refusal, a limit, an end-only failure and a question; the stop toast warned for the Commander's own stop
    {
      const chat = read8('frontend/app/chat.js');
      // (review 9: the card's decision is presenceLook now — presenceCard reads it, or the inline region before it)
      const labelOf = presenceCard ? opts => presenceCard.decide(opts).word : null;
      const said = {};
      if (labelOf) for (const [k, e] of Object.entries(ENDS)) if (k !== 'succeeded' && k !== 'cut_short') said[k] = { word: labelOf({ endReason: e.reason }), tone: '' };
      A.ok(!!labelOf && said.stopped.word === '■ RUN STOPPED' && !/STOPPED/.test(said.asked.word + said.refused.word + said.out_of_budget.word + said.failed.word),
        'review r8: COMMS\' presence card says RUN STOPPED for a stop alone — a question, a refusal, a limit and an end-only failure each say themselves (got ' + JSON.stringify(said) + ')');
      if (labelOf) law('COMMS\' presence card', said);
      A.ok(/endReason === 'cancelled' \? '' : 'warn', undefined, isActiveWs\(ws\) \|\| endReason === 'cancelled'/.test(chat) && /'run ' \+ endVerb \+ ': '/.test(chat),
        'review r8: COMMS\' stop toast is the plain tier for a stop and names a failure or an unfinished end as itself, never "run stopped"');
    }

    // r8.11 THE WORKSHOP's BUILD NOW (frontend/app/stationui.js, the shift result handler sliced; review 7.3 major): a shift someone STOPPED toasted
    //       "the shift ran but produced nothing reviewable — it will retry" at warn
    {
      const ui = read8('frontend/app/stationui.js');
      const from = ui.indexOf('            const p = res || {};\n            if (p.reason === \'built\')'), to = ui.indexOf('loadWsLive();', from);
      const handle = from >= 0 && to > from ? new Function('res', 'notify', ui.slice(from, to)) : null;
      const toasts = [];
      if (handle) handle({ fired: true, reason: 'stopped' }, (t, k) => toasts.push([t, k]));
      A.ok(!!handle && toasts.length === 1 && /stopped before it finished/.test(toasts[0][0]) && toasts[0][1] === '' && !/nothing reviewable/.test(toasts[0][0]),
        'review r8: BUILD NOW says a stopped shift as a stop in the plain tier, never "produced nothing reviewable" (got ' + JSON.stringify(toasts) + ')');
    }

    // r8.12 THE ROUTINE'S COMMS SESSION and NEEDS YOU (frontend/app/autosessions.js, the real module; review r8 sweep): a fire that ASKED or hit its
    //       spend cap read "⚠ Schedule failed — clarifying" / "— budget" with ok=false — the rail's "last run failed", NEEDS YOU's 'routine "X" failed'
    {
      const saved = { Workstreams: global.Workstreams, Channels: global.Channels, App: global.App, fetch: global.fetch };
      const WS = require('../../frontend/app/workstreams.js');
      WS.reset();
      global.Workstreams = WS;
      global.Channels = { begin: () => {}, end: () => {}, isBusy: () => false, busyIds: () => [], setStatus: () => {} };
      global.App = { persist: () => {}, refreshRail: () => {} };
      global.fetch = async url => {
        if (url === '/api/cron') return { ok: true, json: async () => ({ jobs: [] }) };
        if (url.indexOf('/api/transcript?') === 0) return { ok: true, json: async () => ({ turns: [{ role: 'user', content: 'do it' }, { role: 'assistant', content: 'Which inbox?' }] }) };
        return { ok: true, json: async () => ({ runs: [] }) };
      };
      let AutoSessions = null;
      try {
        AutoSessions = require('../../frontend/app/autosessions.js').AutoSessions;
        AutoSessions.reset();
        const I = AutoSessions._internals;
        const said = {}, lines = {};
        for (const [k, reason] of [['asked', 'clarifying'], ['out_of_budget', 'budget'], ['cut_short', 'cut_short'], ['failed', 'error']]) {
          I.beginSession('f-' + k, { id: 'j1', name: 'digest', agentId: 'agent', prompt: 'do it' });
          await I.completeSession('f-' + k, 'failed', reason);
          const w = WS.get('cron-f-' + k) || {};
          said[k] = { word: (w.history || []).filter(m => m && m.sys).map(m => m.content).join(' | '), tone: w.lastRunOk === false ? 'bad' : String(w.lastRunOk) };
          // review 8.1: how COMMS draws the marker line — the failure red (error: the .err line) or the outcome's own tone
          const m = (w.history || []).filter(x => x && x.sys).slice(-1)[0] || {};
          lines[k] = { word: m.content || '', tone: m.error ? 'bad' : m.tone || 'plain' };
          lines[k].reason = w.lastRunReason;   // (review 8.1: a failed fire files its own word, so the board never reads the fire before it's)
        }
        law('the routine session\'s marker and verdict', said);
        law('the routine session\'s marker LINE as COMMS draws it', lines);
        A.ok(lines.asked.tone === 'ask' && lines.cut_short.tone === 'warn' && lines.failed.tone === 'bad' && lines.failed.reason === 'error', 'review 8.1: a routine\'s question marker is drawn in the ask gold, an unfinished one in the warn tone, a failed one red (got ' + JSON.stringify(lines) + ')');
        A.ok(/sysLine\(m\.content, !!m\.error, m\.tone\)/.test(read8('frontend/app/chat.js')) && /\.cmsg\.system\.ask > \.body \{ color: var\(--gold\); \}/.test(read8('frontend/css/comms-convo.css')) && /\.cmsg\.system\.warn > \.body \{ color: var\(--warn\); \}/.test(read8('frontend/css/comms-convo.css')),
          'review 8.1: COMMS replays a marker\'s own tone (the ask gold, the warn tone), never the failure red for a question');
        A.ok(/asked a question/.test(said.asked.word) && said.failed.tone === 'bad' && /Schedule failed — error/.test(said.failed.word),
          'review r8: a routine fire that asked or did not finish settles no failure, each in its own words; a failed one stays failed (got ' + JSON.stringify(said) + ')');
      } finally {
        if (AutoSessions && AutoSessions.reset) AutoSessions.reset();
        WS.reset();
        for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete global[k]; else global[k] = saved[k]; }
      }
    }

    // r8.13 THE HUD's cron.result toast (frontend/app/world.js, the listener sliced whole; review r8 sweep): every fire that did not succeed and was
    //       no stop toasted "✕ schedule failed — <machine word>" at warn — a question "— clarifying", a cut reply "— cut_short"
    {
      const worldSrc = read8('frontend/app/world.js');
      const at = worldSrc.indexOf("U.bus.on('cron.result', p => {");
      const src = at < 0 ? '' : worldSrc.slice(at, worldSrc.indexOf('\n    });', at) + '\n    });'.length);
      let on = null; const notes = [];
      if (src) new Function('U', 'hudNote', 'RunOutcome', src)({ bus: { on: (n, fn) => { if (n === 'cron.result') on = fn; } } }, (t, k) => notes.push([t, k]), RunOutcome);
      const toast = p => { notes.length = 0; if (on) on(p); return notes[0] || ['(none)', '']; };
      const said = {};
      for (const [k, reason] of [['asked', 'clarifying'], ['cut_short', 'cut_short'], ['out_of_budget', 'budget'], ['failed', 'error'], ['stopped', 'cancelled']]) {
        const t = toast({ jobId: 'j', runId: 'r-' + k, outcome: k === 'stopped' ? 'stopped' : 'failed', runOutcome: k, reason });
        said[k] = { word: t[0], tone: /^✕/.test(t[0]) ? 'bad' : t[1] || 'stop' };
      }
      law('the HUD\'s routine toast', said, { stopTone: undefined });
    }

    // r8.14 THE ROUTINES WINDOW (frontend/app/windows/routines.js endMark / failedAs, sliced, and RUN NOW's verdict; review r8 sweep): a question read
    //       "✕ asked a question" in red on the card and in RUN HISTORY; RUN NOW toasted a refusal the provider raised as an error "routine run failed"
    {
      const rt = read8('frontend/app/windows/routines.js');
      const mark = ['failedAs', 'endMark'].map(n => functionSourceIn(rt, n));
      const endMark = mark.every(Boolean) ? new Function('RunOutcome', 'esc', mark.join('\n') + '\nreturn endMark;')(RunOutcome, v => String(v)) : null;
      const said = {};
      if (endMark) for (const k of ['asked', 'stopped', 'cut_short', 'out_of_budget', 'failed', 'refused']) { const h = endMark(k, k === 'failed' ? 'rate_limit' : '', ''); said[k] = { word: h.replace(/<[^>]+>/g, ''), tone: /--bad/.test(h) ? 'bad' : /class="dim"/.test(h) ? 'stop' : /--gold/.test(h) ? 'ask' : 'warn' }; }
      A.ok(!!endMark && said.asked.tone === 'ask' && said.failed.tone === 'bad', 'review r8: the ROUTINES card draws each fire\'s outcome in its own glyph and colour (got ' + JSON.stringify(said) + ')');
      if (endMark) law('the ROUTINES card and RUN HISTORY', said);
      const at = rt.indexOf('            const reader = resp.body.getReader()');
      const body = at < 0 ? '' : rt.slice(at, rt.indexOf('\n', rt.indexOf('notify(', at)));
      const press = async events => {
        const bytes = new TextEncoder().encode(events.map(([name, payload]) => JSON.stringify({ name, payload })).join('\n') + '\n');
        let sent = false; const toasts = [];
        const reader = { async read() { if (sent) return { done: true }; sent = true; return { done: false, value: bytes }; } };
        await new Function('resp', 'TextDecoder', 'ob', 'esc', 'notify', 'RunOutcome', 'Harness', 'id', 'return (async () => {\n' + body + '\n})();')(
          { body: { getReader: () => reader } }, TextDecoder, { innerHTML: '' }, v => String(v == null ? '' : v), (m, k) => toasts.push([m, k]), RunOutcome, { api: { get: async () => ({ jobs: [] }) } }, 'j1');
        return toasts.pop() || [];
      };
      const start = ['agent.run.start', { agentId: 'agent', runId: 'rn1', trigger: 'manual' }];
      const blocked = body ? await press([start, ['agent.run.error', { runId: 'rn1', message: 'the provider blocked this request', failureCode: 'content_policy_blocked' }], ['agent.run.end', { agentId: 'agent', runId: 'rn1', reason: 'error' }]]) : [];
      const asked = body ? await press([start, ['agent.run.end', { agentId: 'agent', runId: 'rn1', reason: 'clarifying', outcome: 'asked' }]]) : [];
      A.ok(!!body && !/schedule run failed/.test(blocked[0] || '') && /declined/.test(blocked[0] || '') && /asked a question/.test(asked[0] || ''),
        'review r8: RUN NOW says a provider safety block as the refusal it is and a question as one, never "schedule run failed" (got ' + JSON.stringify({ blocked, asked }) + ')');
    }

    // r8.15 A LOOP PASS (sidecar/loopjob-store.js settleIteration + loopjob-driver's unfinished hand-off + the LOOPS history; review r8 sweep): a pass
    //       whose run was cut short, asked or hit a limit settled 'failed' ("failed — run ended without completion — …") and raised failStreak
    {
      const S = require('../../sidecar/loopjob-store.js');
      let loops = S.createLoop([], { id: 'l8', name: 'sweep', objective: 'find bugs' }, { now: 1000 });
      loops = S.startIteration(S.claimFire(loops, 'l8', { now: 1000 }), 'l8', { runId: 'r1', now: 1000 });
      loops = S.settleIteration(loops, 'l8', { runId: 'r1', status: 'error', unfinished: 'cut_short', error: 'run ended without completion — the reply was cut short' }, { now: 2000 });
      const l = S.getLoop(loops, 'l8') || {};
      const it = (l.iterations || []).slice(-1)[0] || {};
      const drv = sidecarRead8('sidecar/loopjob-driver.js');
      A.ok(it.outcome === 'unfinished' && it.unfinishedAs === 'cut_short' && !(l.failStreak > 0) && /const unfinished = terminalReason !== 'cancelled' && ended\.outcome !== 'failed'/.test(drv) && /cancelled: terminalReason === 'cancelled', unfinished,/.test(drv)
        && /r\.outcome === 'unfinished' \? \('did not finish — '/.test(read8('frontend/app/windows/loops.js')),
        'review r8: a loop pass whose run did not finish settles as that, never a failed pass toward the failure pause (got ' + JSON.stringify({ outcome: it.outcome, unfinishedAs: it.unfinishedAs, failStreak: l.failStreak }) + ')');
      // review 8.1: the unfinished streak was never reset — U,C,U,C,U parked a healthy loop "3 passes in a row did not finish"; and F,U,F,U,F
      // parked on the fifth pass as "3 iterations failed in a row". "In a row" is true now, and a mix says itself
      const play = seq => {
        let ls = S.createLoop([], { id: 'l9', name: 'sweep', objective: 'find bugs', queueCap: 9 }, { now: 1000 }), t = 1000;
        for (const [n, k] of seq.split('').entries()) {
          const runId = 'p' + n;
          ls = S.startIteration(S.claimFire(ls, 'l9', { now: t }), 'l9', { runId, now: t });
          ls = S.settleIteration(ls, 'l9', k === 'U' ? { runId, status: 'error', unfinished: 'out_of_budget', error: 'budget limit reached' }
            : k === 'F' ? { runId, status: 'error', error: 'provider 500' } : { runId, status: 'ok', text: 'found one', title: 'found one' }, { now: t + 10 });
          t += 1000;
        }
        const g = S.getLoop(ls, 'l9') || {};
        return { state: g.state, stop: g.stopReason || '', failStreak: g.failStreak, unfinishedStreak: g.unfinishedStreak };
      };
      const apart = play('UCUCUCU'), mixed = play('FUF'), broken = play('FUCFU'), three = play('UUU');
      A.ok(apart.state !== 'paused' && apart.unfinishedStreak === 1 && mixed.state === 'paused' && /^3 passes in a row did not succeed \(2 failed, 1 did not finish\)/.test(mixed.stop)
        && broken.state !== 'paused' && three.state === 'paused' && /^3 passes in a row did not finish/.test(three.stop),
        'review 8.1: a loop parks only on passes that did not succeed IN A ROW — a success between resets both counts, and a failed / unfinished mix says itself (got ' + JSON.stringify({ apart, mixed, broken, three }) + ')');
    }

    // r8.16 THE BUILD QUEST (frontend/app/workquests.js; review r8 sweep): a build whose run ASKED a question stalled as "the run errored out"
    {
      const WQ = require('../../frontend/app/workquests.js');
      const cardOf = why => (WQ.project({ quests: { q1: { title: 'landing page', steps: [{ key: 'a', label: 'a', done: false }], firstSeenAt: 1, stalledAt: 5, stalledReason: why, completedAt: null, runId: 'r' } } }) || [])[0] || {};
      const asked = cardOf('clarifying'), askedOc = cardOf('asked'), empty = cardOf('empty');
      A.ok([asked, askedOc].every(c => /asked you a question/.test(c.desc) && !/errored out/.test(c.desc) && !/stalled/.test(c.title)) && !/errored out/.test(empty.desc),
        'review r8: a build quest whose run asked a question waits on you, never "errored out"; an empty reply says itself (got ' + JSON.stringify({ asked, empty }) + ')');
    }

    // r8.17 THE AWAY BRIEFING (sidecar/away-briefing.js compose; review r8 sweep): a routine fire that ASKED was briefed under Waiting on you as
    //       "“digest” failed: clarifying."; a spend-capped loop pass tallied "(1 failed)" with the raw word "budget"
    {
      const B = require('../../sidecar/away-briefing.js');
      const row = (runId, streamId, o) => Object.assign({ runId, streamId, agentId: 'agent', surface: 'autonomous', reason: 'done', outcome: 'succeeded', title: 'x', ts: 5, endedAt: 5 }, o || {});
      const b = B.compose({ since: 1, now: 99, runs: [row('c1', 'cron-c1', { cronJobId: 'j1', reason: 'clarifying', outcome: 'asked' }), row('l1', 'loop-tests', { ts: 2, endedAt: 2 }), row('l2', 'loop-tests', { reason: 'budget', outcome: 'out_of_budget', ts: 3, endedAt: 3 })],
        jobs: [{ id: 'j1', name: 'digest' }], loops: [{ id: 'tests', name: 'tests' }], builds: [], drafts: [] });
      A.ok(/“digest” asked you a question/.test(b.text) && !/“digest” failed/.test(b.text) && !/\(1 failed\)/.test(b.text) && !/: budget\b/.test(b.text) && b.counts.failed === 0,
        'review r8: the away briefing says a question as a question and a spend cap as not finishing — never "failed", never the raw word (got ' + JSON.stringify({ text: b.text, counts: b.counts }) + ')');
      // review 8.1: a DELEGATED worker that asked or was cut short was counts.failed, and the model was told "2 delegated job(s) finished, 2 failed"
      const threads = [{ id: 't1', parentStreamId: 'p1', title: 'w' }, { id: 'p1', title: 'Launch' }];
      const w = (runId, o) => Object.assign({ runId, streamId: 't1', delegatedBy: 'agent', agentId: 'research', surface: 'autonomous', reason: 'done', outcome: 'succeeded', ts: 4, endedAt: 4 }, o || {});
      const d = B.compose({ since: 1, now: 99, runs: [w('w1', { reason: 'clarifying', outcome: 'asked' }), w('w2', { reason: 'done', finishReason: 'length', outcome: 'cut_short', ts: 5, endedAt: 5 }), w('w3', { reason: 'error', outcome: 'failed', failureCode: 'rate_limit', ts: 6, endedAt: 6 })],
        threads, jobs: [], loops: [], builds: [], drafts: [] });
      const ctx = B.contextBlock(d);
      A.ok(d.counts.failed === 1 && d.counts.unfinished === 2 && /1 delegated job in “Launch” asked you a question/.test(d.text) && /1 delegated job in “Launch” did not finish: the reply was cut short/.test(d.text)
        && /1 delegated job in “Launch” failed: rate limit/.test(d.text) && /3 delegated job\(s\), 1 failed, 1 did not finish, 1 asked a question;/.test(ctx),
        'review 8.1: a delegated worker that asked or did not finish is never counted, briefed or handed to the model as failed (got ' + JSON.stringify({ text: d.text, counts: d.counts, ctx }) + ')');
    }

    // r8.18 A GROUP TURN (sidecar/group-sessions.js, its settle lines sliced; review r8 sweep): a turn whose reply hit max_tokens, a limit, an empty
    //       reply or a refusal was state 'failed' — the red "failed" chip with RETRY, the same as a crash
    {
      const gs = sidecarRead8('sidecar/group-sessions.js');
      const from = gs.indexOf('          const turnOk = !error && (oc.ok');
      const reasonAt = [gs.indexOf('reason: halted ? (current.reason', from), gs.indexOf('reason: stopped ? (current.reason', from)].filter(i => i >= 0)[0];
      const to = reasonAt == null ? -1 : gs.indexOf('\n', reasonAt);
      const settle = from >= 0 && to > from ? new Function('error', 'oc', 'waiting', 'stopped', 'result', 'RunOutcome', 'current', 'd', 'usd', gs.slice(from, to) + '\nreturn current.state;') : null;
      const state = k => settle ? settle('', RunOutcome.ofEnd(ENDS[k], null), false, false, { reason: ENDS[k].reason, finishReason: ENDS[k].finishReason }, RunOutcome, {}, { now: () => 1 }, 0) : '(no slice)';
      const got = Object.fromEntries(['cut_short', 'out_of_budget', 'empty', 'refused', 'failed', 'succeeded', 'asked', 'stopped'].map(k => [k, state(k)]));
      A.ok(['cut_short', 'out_of_budget', 'empty', 'refused'].every(k => got[k] === 'unfinished') && got.failed === 'failed' && got.succeeded === 'completed' && got.asked === 'completed' && got.stopped === 'stopped'
        && /unfinished: 'did not finish'/.test(read8('frontend/app/group-chat.js')),
        'review r8: a group turn that did not finish is its own state, never the crash\'s red "failed" (got ' + JSON.stringify(got) + ')');
    }

    // r8.19 THE DESK SCREEN (frontend/app/deskscreen.js lastRunRead; review r8 sweep): an interrupted last job read "IDLE", as a clean finish does;
    //       a stop, a question and a limit shared the idle lamp, a refusal and a cut reply the failure red
    {
      const D = require('../../frontend/app/deskscreen.js');
      const said = {};
      for (const [k, e] of Object.entries(ENDS)) if (k !== 'succeeded') { const r = D._lastRunRead(Object.assign({ runId: 'x', agentId: 'agent' }, e)); said[k] = { word: r.word, tone: r.state === 'failed' ? 'bad' : r.state === 'idle' ? 'stop' : r.state }; }
      const intr = D._lastRunRead({ runId: 'i', agentId: 'agent', reason: 'interrupted', outcome: 'interrupted' });
      law('the desk screen\'s idle view', said, { stopTone: 'stop' });
      A.ok(intr.word !== 'IDLE' && intr.state !== 'done', 'review r8: the desk screen says an interrupted last job as itself, never IDLE (got ' + JSON.stringify(intr) + ')');
      // review 9.2: an END-ONLY refusal (reason 'error', stamped 'refused': the row the runstore keeps) read FAILED on the failure lamp — lastRunRead
      // keyed on RunOutcome.reasonOf, which kept the bare 'error'; it reads as the refused row does now
      const endOnly = D._lastRunRead({ runId: 'e', agentId: 'agent', reason: 'error', outcome: 'refused', failureCode: 'content_policy_blocked' });
      A.ok(endOnly.word === said.refused.word && endOnly.state !== 'failed' && endOnly.state === D._lastRunRead(Object.assign({ runId: 'x', agentId: 'agent' }, ENDS.refused)).state,
        'review 9.2: the desk screen says an end-only refusal as a refusal (' + said.refused.word + '), never FAILED on the failure lamp (got ' + JSON.stringify(endOnly) + ')');
    }

    // r8.20 A RECOMMENDATION (frontend/app/suggeststore.js onRunEnd, sliced; review r8 sweep): an accepted idea whose run ASKED a question, was cut short
    //       or hit a limit was posted declined / bad_quality (quality -1), down-ranking that kind of idea before any answer
    {
      const src = functionSourceIn(read8('frontend/app/suggeststore.js'), 'onRunEnd');
      const posted = {};
      for (const k of ['asked', 'cut_short', 'out_of_budget', 'failed', 'succeeded']) {
        const posts = [];
        try {
          new Function('ready', 'acceptedRecommendationInit', 'ledgerPost', 'RunOutcome', 'state', 'pitchDone', 'familiarityNow', 'save',
            'let acceptedRecommendation = acceptedRecommendationInit, acceptedRunId = "r1";\n' + src + '\nreturn onRunEnd;')(() => true, 'rec1', p => posts.push(p), RunOutcome, { tasksSinceLast: 0 }, () => false, () => null, () => {})(Object.assign({ runId: 'r1', agentId: 'agent' }, ENDS[k]));
        } catch (e) { posts.push({ threw: String((e && e.message) || e) }); }
        posted[k] = posts.map(p => p.state || (p.outcome && p.outcome.quality) || p.threw).join(',');
      }
      A.ok(!posted.asked && !posted.cut_short && !posted.out_of_budget && /declined/.test(posted.failed) && /completed/.test(posted.succeeded),
        'review r8: only a FAILED run scores an accepted idea down; a question, a cut reply or a limit is no verdict on it (got ' + JSON.stringify(posted) + ')');
    }

    // r8.21 THE SUMMON LINK (frontend/app/world.js, the link's agent.run.end listener sliced; review r8 sweep): a question and a stop drew the same amber
    {
      const worldSrc = read8('frontend/app/world.js');
      let at = -1;
      for (let i = worldSrc.indexOf("U.bus.on('agent.run.end', p => {"); i >= 0; i = worldSrc.indexOf("U.bus.on('agent.run.end', p => {", i + 1)) { const e = worldSrc.indexOf('\n    });', i); if (worldSrc.slice(i, e).indexOf('summonLinks') >= 0) { at = i; break; } }
      const src = at < 0 ? '' : worldSrc.slice(at, worldSrc.indexOf('\n    });', at) + '\n    });'.length);
      const cols = {};
      for (const k of ['asked', 'stopped', 'cut_short', 'failed', 'succeeded']) {
        const links = [{ toId: 'w' }];
        let on = null;
        if (src) new Function('U', 'summonLinks', 'RunOutcome', src)({ bus: { on: (n, fn) => { on = fn; } } }, links, RunOutcome);
        if (on) on(Object.assign({ agentId: 'w', runId: 'r' }, ENDS[k]));
        cols[k] = links[0].endCol || '(none)';
      }
      A.ok(!!src && new Set(Object.values(cols)).size === 5, 'review r8: the summon link draws a question, a stop, an unfinished reply, a failure and a success each in its own colour (got ' + JSON.stringify(cols) + ')');
    }

    // r8.22 A LINE JOB SOMEONE STOPPED, on the page (build.js finSampleHTML sliced; the sample route's answer, the step words; review r8 sweep): a
    //       STOP on one of the job's steps answered stopped:false — the FINISH card said "REFUSED stopped — …" in red — and a step that was cut or
    //       limited read REFUSED too; the step words printed a stopped step as "cancelled" in warn
    {
      const b = read8('frontend/app/build.js');
      const fin = functionSourceIn(b, 'finSampleHTML');
      const html = fin ? new Function('esc', fin + '\nreturn finSampleHTML;')(v => String(v))({ ok: false, stopped: false, stages: ['WRITER', 'EDITOR'], reason: 'sample job did not complete cleanly', usd: 0.01 }) : '';
      const idx = sidecarRead8('sidecar/index.js');
      const wf = read8('frontend/app/windows/workflows.js'), panel = read8('frontend/app/workflowpanel.js');
      const mapOf = (src, head) => { const m = new RegExp(head + '\\s*=\\s*(\\{[^;]*\\});').exec(src); try { return m ? new Function('return ' + m[1])() : {}; } catch (_) { return {}; } };
      const END = mapOf(wf, 'const END ?'), RUN_END = mapOf(panel, 'const RUN_END');
      A.ok(/DID NOT FINISH/.test(html) && !/REFUSED/.test(html) && /const stopped = !!sampleInFlight\.stopRequested \|\| stepStopped;/.test(idx)
        && END.cancelled === 'was stopped' && RUN_END.cancelled === 'was stopped' && /asked/.test(END.clarifying || '') && /asked/.test(RUN_END.clarifying || '')
        && /fail\(String\(\(res\.j && res\.j\.error\) \|\| \(console\.warn\([^)]*res\.status\), 'the station could not run it just now\. Try again in a moment\.'\)\), !!\(res\.j && res\.j\.stopped === true\)\)/.test(read8('frontend/app/chat.js')),
        'review r8: a line job a step STOP stopped answers stopped; a job whose steps ran is "did not finish", never REFUSED; a stopped step says so (got ' + JSON.stringify({ html, END, RUN_END }) + ')');
    }

    // r8.23 A SLASH-COMMAND ROUTINE (sidecar/index.js runSlashRoutine, sliced, into cron-driver's fireOutcome; review r8 missing-outcome): a refused,
    //       unknown, client-only or timed-out command hand-emitted an unstamped 'done' end, and the fire settled SUCCEEDED (✓ ok, "schedule completed",
    //       the streak reset, its crate to the OUTBOX) while Run Now's twin recorded it failed
    {
      const src = sidecarTopLevelFunction('runSlashRoutine');
      const { fireOutcome } = require('../../sidecar/cron-driver.js');
      // review 8.1: every event it emits is checked against the CONTRACT (shared/events.js validate), as Run Now's makeEmitter and the scheduled
      // fire's cronEmitValidated check it — its agent.run.error left out the required `transient` and both dropped it as an invalid event
      const Events = require('../../shared/events.js');
      const fireOf = async r => {
        const state = { buf: '', errMsg: null, reason: null, transient: false, usd: 0, toolsRan: 0 }, invalid = [];
        const emit = (name, p) => {
          const v = Events.validate(name, p);
          if (!v.ok) { invalid.push(name + ': ' + v.errors.join('; ')); return; }   // a validating emitter drops it
          if (name === 'agent.token') state.buf += p.delta || ''; else if (name === 'agent.run.error') state.errMsg = p.message; else if (name === 'agent.run.end') { state.reason = p.reason; state.end = p; }
        };
        // run-table S2: the command routine is admitted to the run table for the command's life (the REAL sidecar/run-table.js) and its
        // start and end go through its entry, stamped by the outcome sink
        const runTable = require('../../sidecar/run-table.js').makeRunTable();
        const run = new Function('runSlashForChannel', 'runTable', 'RunOutcome', src + '\nreturn runSlashRoutine;')(async () => r, runTable, RunOutcome);
        const out = await run('/nightly-backup', { agentId: 'agent', runId: 'r1', emit });
        if (runTable.size() !== 0) invalid.push('the run table kept the command routine\'s entry');
        return { ok: out.ok, fire: fireOutcome(state, null).outcome, errMsg: state.errMsg, invalid };
      };
      const failed = src ? await fireOf({ ok: false, text: 'Unknown command.' }) : null, worked = src ? await fireOf({ ok: true, text: 'Backed up.' }) : null;
      A.ok(!!failed && failed.ok === false && failed.fire === 'failed' && worked.fire === 'succeeded', 'review r8: a failed slash-command routine fires FAILED by its own facts, as Run Now records it; a working one succeeds (got ' + JSON.stringify({ failed, worked }) + ')');
      A.ok(!!failed && !failed.invalid.length && !worked.invalid.length && failed.errMsg === 'Unknown command.',
        'review 8.1: every event a slash-command routine emits keeps the contract, so a validating emitter delivers its error (got ' + JSON.stringify({ failed, worked }) + ')');
    }

    // r8.24 NEEDS YOU, RENDERED (frontend/app/needsyou.js, the real module: items → html; review 8.1): r8 reworded a routine row's `what`, but the
    //       rail line read "schedule failed · <name>" for every routine row, its door "Schedule failed", its strip "Failed" and its key Retry — a
    //       question shown as a failure. A worker the ledger filed status 'error' with reason 'budget' / 'clarifying' read "failed: budget" under
    //       "Failed" ("Work failed"), while the delegated card said it did not finish / asked
    {
      const saved = { Workstreams: global.Workstreams, Channels: global.Channels, App: global.App, Overseer: global.Overseer, Delegated: global.Delegated, localStorage: global.localStorage, document: global.document, Chat: global.Chat, GroupChat: global.GroupChat, StationUI: global.StationUI };
      require('../helpers/frontend-esc.js').installEsc();
      const NOW = 50 * 86400000;
      const routine = (id, name, o) => Object.assign({ id: 'cron-' + id, title: name, automation: { kind: 'routine', name, id: 'j-' + id }, agentId: 'agent', lastActiveAt: NOW - 1000, runIds: [id], history: [] }, o);
      const all = [{ id: 'p1', title: 'Launch', history: [], runIds: ['r0'], agentId: 'agent' }, routine('f1', 'digest', { lastRunOk: null, lastRunReason: 'asked' }), routine('f2', 'news', { lastRunOk: null, lastRunReason: 'cut_short' }), routine('f3', 'backup', { lastRunOk: false, lastRunReason: 'error' })];
      try {
        global.document = undefined;
        global.localStorage = { getItem: () => null, setItem() {} };
        global.App = { agentName: id => id };
        global.Channels = { allPending: () => [], pendingOf: () => null, pendingAllOf: () => [], isBusy: () => false, elapsedOf: () => NaN, runIdOf: () => '' };
        global.Workstreams = { get: id => all.find(x => x.id === id) || null, list: () => all, unread: () => true, generalId: () => 'p1' };
        global.Overseer = { snapshot: () => ({ workers: [
          { runId: 'w1', agentId: 'research', status: 'error', reason: 'budget', parentStreamId: 'p1', completedAt: NOW - 500 },
          { runId: 'w2', agentId: 'copy', status: 'error', reason: 'clarifying', parentStreamId: 'p1', completedAt: NOW - 600 },
          { runId: 'w3', agentId: 'ops', status: 'error', reason: 'error', parentStreamId: 'p1', completedAt: NOW - 700 }
        ], threads: [] }), fresh: () => true };
        delete global.GroupChat; delete global.StationUI;
        global.Delegated = require('../../frontend/app/delegated.js');
        const NY = require('../../frontend/app/needsyou.js');
        const list = NY.items(NOW), I = NY._internals;
        const row = key => list.find(i => i.key === key) || {};
        const html = I.html(list, NOW);
        const lineOf = key => { const m = new RegExp('data-ny-key="' + key.replace(/[:.]/g, '\\$&') + '" data-ny-n[\\s\\S]*?<div class="ny-what"[^>]*>([\\s\\S]*?)</div>').exec(html); return m ? m[1].replace(/<[^>]+>/g, '') : '(none)'; };
        const doorOf = key => { const m = new RegExp('data-ny-act="open" data-ny-key="' + key.replace(/[:.]/g, '\\$&') + '" aria-label="([^"]*)"').exec(html); return m ? m[1].split(':')[0] : '(none)'; };
        const groups = I.byKind(list).map(g => g.f.id + ':' + g.label + ':' + g.rows.map(r => r.key).join(','));
        // a row's tone is what its door says it is (Failed → the failure red; a question → ask; did not finish → warn)
        const toneOf = key => { const d = doorOf(key); return /failed/i.test(d) ? 'bad' : /question/i.test(d) ? 'ask' : /did not finish/i.test(d) ? 'warn' : d; };
        const said = {
          asked: { word: lineOf('routine:cron-f1') + ' / ' + doorOf('routine:cron-f1'), tone: toneOf('routine:cron-f1') },
          cut_short: { word: lineOf('routine:cron-f2') + ' / ' + doorOf('routine:cron-f2'), tone: toneOf('routine:cron-f2') },
          failed: { word: lineOf('routine:cron-f3') + ' / ' + doorOf('routine:cron-f3'), tone: toneOf('routine:cron-f3') }
        };
        law('NEEDS YOU\'s routine rows, rendered', said);
        const workers = { out_of_budget: { word: row('worker:w1').what + ' / ' + doorOf('worker:w1'), tone: toneOf('worker:w1') },
          asked: { word: row('worker:w2').what + ' / ' + doorOf('worker:w2'), tone: toneOf('worker:w2') }, failed: { word: row('worker:w3').what + ' / ' + doorOf('worker:w3'), tone: toneOf('worker:w3') } };
        law('NEEDS YOU\'s worker rows, rendered', workers);
        A.ok(!/fail/i.test(said.asked.word + said.cut_short.word) && /schedule failed/.test(said.failed.word) && I.familyOf(row('routine:cron-f1')) === 'questions'
          && !/data-ny-act="retry" data-ny-key="routine:cron-f1"/.test(html) && /data-ny-act="retry" data-ny-key="routine:cron-f3"/.test(html)
          && !/fail/i.test(workers.out_of_budget.word + workers.asked.word) && /^failed/.test(row('worker:w3').what) && workers.asked.tone === 'ask' && I.familyOf(row('worker:w2')) === 'questions'
          && groups.some(g => /^failed:Failed or did not finish|^failed:Failed, did not finish/.test(g)) && !groups.some(g => /^failed:Failed:/.test(g) && /routine:cron-f1|worker:w2/.test(g)),
          'review 8.1: NEEDS YOU renders a routine or a worker that asked a question under Questions with no Retry, one that did not finish as that, only a failure as failed (got ' + JSON.stringify({ said, workers, groups }) + ')');
      } finally { for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete global[k]; else global[k] = saved[k]; } }
    }

    // r8.25 THE HUD's and THE PROJECT HOME's worker cards (frontend/app/hudmode.js workItems, the real module; project-home.js workerEnd, sliced;
    //       review 8.1): every worker the ledger filed status 'error' — one that asked a question, hit a spend cap or was cut short — was a red
    //       'fault' "Needs attention" card (WORKER_END, project-home's status words), while the delegated card said it asked / did not finish
    {
      const H = require('../../frontend/app/hudmode.js');
      const T0 = 1700000000000;
      const wk = (id, reason) => ({ id, runId: 'r-' + id, agentId: 'agent', status: 'error', reason, completedAt: T0 - 1000, prompt: 'do ' + id });
      const items = H.workItems({ feed: H.createFeed(), workers: [wk('asked', 'clarifying'), wk('budget', 'budget'), wk('cut', 'cut_short'), wk('failed', 'error'), wk('lead', 'cancelled: its parent run L was cancelled')], now: T0 });
      const card = id => items.find(i => i.workerId === id) || {};
      // (review 9.1: a limit and a cut reply are the warn card in their own words — they kept the failure's fault red by FINISH's allowlist row; FOLD r9.5)
      const hud = {};
      for (const [k, id] of [['asked', 'asked'], ['failed', 'failed'], ['stopped', 'lead'], ['out_of_budget', 'budget'], ['cut_short', 'cut']]) hud[k] = { word: card(id).status, tone: card(id).state === 'fault' ? 'bad' : card(id).state };
      law('the HUD\'s worker cards', hud);
      const words = ['asked', 'budget', 'cut', 'failed', 'lead'].map(id => card(id).status);
      A.ok(card('asked').state === 'ask' && card('lead').state === 'stopped' && card('failed').state === 'fault' && card('failed').status === 'Needs attention' && new Set(words).size === 5,
        'review 8.1: the HUD says a worker that asked, hit a limit or was cut short by its own end, never "Needs attention" (got ' + JSON.stringify(items.map(i => [i.workerId, i.state, i.status])) + ')');
      const ph = functionSourceIn(read8('frontend/app/project-home.js'), 'workerEnd');
      const end = ph ? new Function('RunOutcome', ph + '\nreturn workerEnd;')(RunOutcome) : null;
      const home = {};
      if (end) for (const [k, reason] of [['asked', 'clarifying'], ['out_of_budget', 'budget'], ['cut_short', 'cut_short'], ['failed', 'error']]) { const e = end({ status: 'error', reason }); home[k] = { word: e[0], tone: e[1] === 'error' ? 'bad' : e[1] }; }
      if (end) law('the project home\'s worker cards', home);
      A.ok(!!end && home.asked.tone === 'asked' && home.failed.word === 'Needs attention' && end({ status: 'done', reason: 'done' })[0] === 'Completed',
        'review 8.1: the project home says a worker that asked or did not finish by its own end, never the red "Needs attention" (got ' + JSON.stringify(home) + ')');
    }

    // r8.26 A REFUSAL RAISED IN-BAND (frontend/app/chat.js's error branch, sliced, onto the task board; orchestration.js's worker reason helpers,
    //       sliced; review 8.1): the error branch recorded lastRunOk=false from the error flag alone, so a run the provider's safety check refused
    //       (agent.run.error content_policy_blocked + an end stamped 'refused') read "✗ RUN FAILED — REVIEW"; a failed run kept the run before it's
    //       word (lastRunReason), so after a cut reply the board read CUT SHORT for a failure. A refused worker's delivery and ledger reason were 'error'
    {
      const chat = read8('frontend/app/chat.js'), ui = read8('frontend/app/stationui.js');
      const from = chat.indexOf('        const errOc = (runOutcome'), to = from < 0 ? -1 : chat.indexOf('\n', chat.indexOf('Workstreams.noteRunEnd(ws.id, thisRunId, errOc', from));
      const verdict = from >= 0 && to > from ? new Function('runOutcome', 'thisRunId', 'ws', 'Workstreams', 'RunOutcome', chat.slice(from, to)) : null;
      const W = require('../../frontend/app/workstreams.js');
      const chipFns = ['boardEnd', 'stateChip'].map(n => functionSourceIn(ui, n)).filter(Boolean).join('\n');
      const board = new Function('Channels', 'RunOutcome', chipFns + '\nreturn { stateChip };')({ isBusy: () => false }, RunOutcome);
      const chipOf = oc => {
        W.reset();
        const ws = W.create('t-' + (oc || 'none'), { kind: 'task', activate: false });
        W.appendRun(ws.id, 'r-prev', 1); W.noteRunEnd(ws.id, 'r-prev', null, 'cut_short');   // the run before: a cut reply
        W.appendRun(ws.id, 'r-err', 2);
        const s = W.get(ws.id); s.lane = 'active';
        if (verdict) verdict(oc, 'r-err', s, W, RunOutcome);
        return { ok: s.lastRunOk, chip: board.stateChip(s).replace(/<[^>]+>/g, '') };
      };
      const refused = chipOf('refused'), failed = chipOf('failed'), unstamped = chipOf('');
      W.reset();
      A.ok(!!verdict && refused.ok === null && /REFUSED/.test(refused.chip) && !/FAILED/.test(refused.chip) && failed.ok === false && /RUN FAILED/.test(failed.chip) && !/CUT SHORT/.test(failed.chip)
        && unstamped.ok === false && /RUN FAILED/.test(unstamped.chip),
        'review 8.1: an in-band error settles the board by the run\'s OUTCOME — a refusal REFUSED (no verdict), a failure FAILED by its own word, never the run before it (got ' + JSON.stringify({ refused, failed, unstamped }) + ')');
      A.ok(/resolvePresence\(ws, errOc \? \{ endReason: errOc \} : \{ error: true \}\)/.test(chat), 'review 8.1: COMMS\' presence card says a refusal raised in-band as REFUSED, never RUN FAILED');
      // an END-ONLY refusal (no agent.run.error: the end itself 'error' + the refusal's code) — the completed branch's stop line and presence card
      // read the refusal's word; a reply whose end never arrived (the transport catch) is failed by its own word, never the run before it's
      const endAt = chat.indexOf('        const endWord = ');
      const endWordOf = endAt < 0 ? null : new Function('endReason', 'chipOc', chat.slice(endAt, chat.indexOf('\n', endAt)) + '\nreturn endWord;');
      A.ok(!!endWordOf && endWordOf('error', 'refused') === 'refusal' && endWordOf('error', 'failed') === 'error' && RunOutcome.ofWord(endWordOf('error', 'refused')).outcome === 'refused'
        && /noteStopReason\(ws, stopLine, thisRunId, endWord\)/.test(chat) && /resolvePresence\(ws, \{ outcome: chipOc, endReason: endWord,/.test(chat)
        && /Workstreams\.noteRunEnd\(ws\.id, thisRunId, false, 'error'\);/.test(chat),
        'review 8.1: an end-only refusal is said and filed as the refusal (never re-filed failed by its stop line); a lost reply is failed by its own word');
      const orch = sidecarRead8('sidecar/tools/builtin/orchestration.js');
      const helpers = ['workerOutcome', 'markWorkerOutcome', 'workerReason', 'deliveryReasonOf'].map(n => functionSourceIn(orch, n));
      const H8 = helpers.every(Boolean) ? new Function('RunOutcome', helpers.join('\n') + '\nreturn { markWorkerOutcome, workerReason, deliveryReasonOf };')(RunOutcome) : null;
      const row = H8 ? H8.markWorkerOutcome({ reason: 'error' }, { reason: 'error', failureCode: 'content_policy_blocked' }) : {};
      const plain = H8 ? H8.markWorkerOutcome({ reason: 'error' }, { reason: 'error', failureCode: 'rate_limit' }) : {};
      const got = H8 ? { outcome: row.outcome, ledger: H8.workerReason(row), delivery: H8.deliveryReasonOf(row), plain: [plain.outcome || '', H8.workerReason(plain), H8.deliveryReasonOf(plain)] } : null;
      A.ok(!!got && got.outcome === 'refused' && got.ledger === 'refusal' && got.delivery === 'refusal' && RunOutcome.ofWord(got.delivery).outcome === 'refused'
        && typeof RunOutcome.ofWorker === 'function' && RunOutcome.ofWorker({ status: 'error', reason: got.ledger }).outcome === 'refused' && got.plain.join() === ',error,error',
        'review 8.1: a refused worker\'s row, ledger reason and delivery say the refusal (its own end word), a failed one stays failed (got ' + JSON.stringify(got) + ')');
    }

    // r8.27 COMMS' PRESENCE CARD AT ITS CALL SITE (frontend/app/chat.js's completed branch, sliced — the board's outcome, the end word and the
    //       presence call — into resolvePresence's label; review 8.2): the call took `taskQuestion ? 'done' : endWord`, so a task run that ended
    //       asking (its TASK_QUESTION marker parsed, the station's end 'clarifying', stamped asked) read "■ RUN COMPLETE" under its own question
    //       card while the board and the rail read ASKED, and a spend cap whose reply carried the marker read RUN COMPLETE too
    {
      const chat = read8('frontend/app/chat.js');
      const lineAt = needle => { const a = chat.indexOf(needle); return a < 0 ? '' : chat.slice(a, chat.indexOf('\n', a)); };
      const chipLine = lineAt('        const chipOc = runOutcome ||'), wordLine = lineAt('        const endWord = '), callLine = lineAt('        if (isActiveWs(ws)) resolvePresence(ws, { ');
      const labelOf = presenceCard ? presenceCard.decide : null;
      const site = chipLine && wordLine && callLine ? new Function('runOutcome', 'endReason', 'finishReason', 'taskQuestion', 'RunOutcome', 'resolvePresence',
        chipLine + '\n' + wordLine + '\nconst isActiveWs = () => true, ws = {}, cutShort = false, postconditionUnmet = false, runToolsOk = 1, runCost = 0, presenceStoppedBy = null;\n' + callLine + '\nreturn chipOc;') : null;
      // review 9 (8.3: the tone model read only 'err' and law() ran without a stop tone, so a question in the stop's gold passed): every class the
      // card carries, and its colour as the conversation's stylesheet draws it (comms-convo.css: #chat-log's own rules)
      const convo = presenceCard && presenceCard.sheets.find(x => x.rel === 'frontend/css/comms-convo.css');
      const runOf = (runOutcome, endReason, taskQuestion) => {
        let opts = null;
        const chipOc = site(runOutcome, endReason, '', taskQuestion, RunOutcome, (w, o) => { opts = o; });
        const card = opts && labelOf ? labelOf(opts) : { word: '', classes: [] };
        return { chipOc, word: card.word, classes: card.classes.join(' '), tone: convo ? presenceCard.colourIn(convo, card.classes) : '' };
      };
      const Q = { question: 'Which file?' };
      const got = site && labelOf ? {
        taskAsked: runOf('asked', 'clarifying', Q), chatAsked: runOf('asked', 'clarifying', null), succeeded: runOf('succeeded', 'done', null), markerDone: runOf('succeeded', 'done', Q),
        markerBudget: runOf('out_of_budget', 'budget', Q), failed: runOf('failed', 'error', null), stopped: runOf('stopped', 'cancelled', null)
      } : null;
      if (got) law('COMMS\' presence card at its call site', { asked: got.taskAsked, succeeded: got.succeeded, out_of_budget: got.markerBudget, stopped: got.stopped, failed: got.failed }, { failTone: 'var(--bad)', stopTone: got.stopped.tone });
      A.ok(!!got && got.taskAsked.word === '▲ ASKED YOU' && got.chatAsked.word === '▲ ASKED YOU' && got.succeeded.word === '■ RUN COMPLETE' && got.markerDone.word === '■ RUN COMPLETE'
        && got.markerBudget.word === '■ SPEND CAP' && Object.values(got).every(r => (r.chipOc === 'succeeded') === /COMPLETE/.test(r.word)),
        'review 8.2: COMMS\' presence card names the run\'s own end at its call site — a task run that asked says ASKED YOU, as the board does; RUN COMPLETE is a succeeded run\'s alone (got ' + JSON.stringify(got) + ')');
    }

    // r8.28 THE WORKER LEDGER's BUS EVENT and HOOK (sidecar/subagents.js, the real manager; frontend/js/audio.js's task listener, sliced; review
    //       8.2): publishTask took the bus 'task' status from the bare ledger status — a worker someone stopped (interrupt: the card's Stop, HUD /
    //       LIVE HELPERS STOP, E-STOP; cancelChildren: its lead's Stop), one that asked a question and one that hit a spend cap each published
    //       'failed', and the page's sound director played the failure sting for each; the subagent_stop hook handed user hooks child_status
    //       'error' for a question or a limit, with no outcome
    {
      const { makeSubagentManager } = require('../../sidecar/subagents.js');
      const Events = require('../../shared/events.js');
      const audio = read8('frontend/js/audio.js');
      const a0 = audio.indexOf("on('task', p => {"), a1 = a0 < 0 ? -1 : audio.indexOf('});', a0);
      const sounds = [];
      let onTask = null;
      if (a0 >= 0 && a1 > a0) new Function('on', 'SFX', audio.slice(a0, a1 + 3))((ev, fn) => { onTask = fn; }, { ship: () => sounds.push('ship'), alarm: () => sounds.push('alarm') });
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'census-r82-'));
      const tasks = [], hooks = [], invalid = [];
      let T = 1000, n = 0;
      try {
        const mgr = makeSubagentManager({ fs, pathMod: path, file: path.join(dir, 'subagents.json'), clock: { now: () => T++ }, newId: () => 'w_' + (++n),
          emit: (name, p) => { if (name !== 'task') return; const v = Events.validate(name, p); if (v.ok) tasks.push(p); else invalid.push(v.errors.join('; ')); },
          hooks: { invoke: (name, p) => { if (name === 'subagent_stop') hooks.push(p.extra); } } });
        const tick = () => new Promise(r => setImmediate(r));
        const hang = () => new Promise(() => {});
        const settles = (status, reason) => async () => ({ status, reason, result: reason });
        const ids = {
          ownStop: mgr.start({ leadId: 'agent', agentId: 'r', prompt: 'own stop' }, hang).id,
          leadStop: mgr.start({ leadId: 'agent', agentId: 'r', prompt: 'lead stop', parentRunId: 'lead1' }, hang).id,
          asked: mgr.start({ leadId: 'agent', agentId: 'r', prompt: 'asked' }, settles('error', 'clarifying')).id,
          budget: mgr.start({ leadId: 'agent', agentId: 'r', prompt: 'budget' }, settles('error', 'budget')).id,
          failed: mgr.start({ leadId: 'agent', agentId: 'r', prompt: 'failed' }, settles('error', 'error')).id,
          succeeded: mgr.start({ leadId: 'agent', agentId: 'r', prompt: 'succeeded' }, settles('done', 'done')).id
        };
        await tick(); await tick();
        mgr.interrupt(ids.ownStop, 'agent'); mgr.cancelChildren('lead1');
        await tick(); await tick();
        const got = {};
        for (const [k, id] of Object.entries(ids)) {
          const t = tasks.filter(x => x.id === id && x.status !== 'running').pop() || {};
          sounds.length = 0;
          if (onTask) onTask(t);
          const h = hooks.find(x => x.subagent_id === id) || {};
          got[k] = { status: t.status || '(none)', outcome: t.outcome || '', sound: sounds.join() || '-', hook: h.child_outcome || '', hookCode: h.child_failure_code || '' };
        }
        const tone = g => g.sound === 'alarm' ? 'bad' : '';
        law('the worker ledger\'s bus task event', { stopped: { word: got.ownStop.status, tone: tone(got.ownStop) }, asked: { word: got.asked.status, tone: tone(got.asked) },
          out_of_budget: { word: got.budget.status, tone: tone(got.budget) }, failed: { word: got.failed.status, tone: tone(got.failed) }, succeeded: { word: got.succeeded.status, tone: tone(got.succeeded) } });
        A.ok(!!onTask && !invalid.length && got.ownStop.status === 'stopped' && got.leadStop.status === 'stopped' && got.ownStop.outcome === 'stopped' && got.leadStop.outcome === 'stopped'
          && got.asked.status === 'asked' && got.asked.outcome === 'asked' && got.budget.status === 'unfinished' && got.budget.outcome === 'out_of_budget'
          && got.failed.status === 'failed' && got.failed.outcome === 'failed' && got.succeeded.status === 'done'
          && ['ownStop', 'leadStop', 'asked', 'budget'].every(k => got[k].sound === '-') && got.failed.sound === 'alarm' && got.succeeded.sound === 'ship',
          'review 8.2: the bus task event says a stopped worker stopped, a question asked, a limit unfinished — each with its outcome, only a failure failed (the failure sting is a failure\'s alone) — and keeps the contract (got ' + JSON.stringify({ got, invalid }) + ')');
        A.ok(got.asked.hook === 'asked' && got.budget.hook === 'out_of_budget' && got.failed.hook === 'failed' && got.failed.hookCode === 'run_failure' && got.succeeded.hook === 'succeeded' && got.asked.hookCode === '',
          'review 8.2: the subagent_stop hook hands user hooks the worker\'s outcome (child_outcome, child_failure_code) beside the ledger status, so a hook that pages on failure never pages for a question (got ' + JSON.stringify(got) + ')');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }

    // r8.29 THE DELEGATED CARD OVER THE BOARD's WORD (frontend/app/delegated.js stateOf, the real module; review 8.2): a worker thread with no current
    //       ledger record (a foreground worker, or the NEEDS YOU flow — the worker asked, the Commander answered in its thread, a newer run there)
    //       reads the board's lastRunReason, which keeps an OUTCOME word (chat.js files the run's outcome: 'asked', 'out_of_budget', 'step_limit',
    //       'blocked', 'refused'); stateOf read only end words, so each fell through to the red failed "ended · asked"; a thread whose last run
    //       SUCCEEDED (noteRunEnd files no word for it, so the run before it's stays) read that older word
    {
      const saved = { Channels: global.Channels, Overseer: global.Overseer, App: global.App, document: global.document };
      global.Channels = { pendingOf: () => null, pendingAllOf: () => [], isBusy: () => false, elapsedOf: () => NaN, runIdOf: () => '' };
      global.Overseer = { snapshot: () => ({ workers: [], threads: [] }), fresh: () => true };
      global.App = { agentName: id => id };
      global.document = undefined;
      require('../helpers/frontend-esc.js').installEsc();
      try {
        const D = require('../../frontend/app/delegated.js');
        const ws = o => Object.assign({ id: 'k', history: [], runIds: ['r'] }, o);
        const st = (word, ok, extra) => D.stateOf(Object.assign({ ws: ws({ id: 'k-' + word + (ok === true ? '-ok' : ''), agentId: 'a', lastRunReason: word, lastRunOk: ok }), worker: null }, extra || {}), 'p', 'lead');
        const toneOf = s => s.cls === 'failed' ? 'bad' : s.cls === 'stopped' ? 'stop' : s.cls;
        const said = {}, cls = {};
        for (const word of ['asked', 'out_of_budget', 'step_limit', 'refused', 'cut_short', 'empty', 'blocked', 'cancelled', 'error']) {
          const s = st(word, word === 'error' ? false : null);
          const k = word === 'cancelled' ? 'stopped' : word === 'error' ? 'failed' : word;
          said[k] = { word: s.live, tone: toneOf(s) }; cls[k] = s.cls;
        }
        // the NEEDS YOU flow: the worker's ledger record is an older run of its thread (it asked); the Commander answered there and it asked again
        const answeredWs = D.stateOf({ ws: ws({ id: 'k-thread', agentId: 'a', runIds: ['r1', 'r2'], lastRunReason: 'asked', lastRunOk: null }), worker: { id: 'w1', runId: 'r1', status: 'error', reason: 'clarifying', agentId: 'a', leadId: 'agent' } }, 'p', 'lead');
        // (review 9: a succeeded run files its own word with its true — 'succeeded' — so the run before it's no longer stays; FOLD r9.2)
        const after = st('succeeded', true), ledgerRefused = st('', null, { worker: { id: 'w2', runId: 'r', status: 'refused', reason: 'refused', agentId: 'a', leadId: 'agent' } });
        law('the delegated card over the board\'s word', said, { stopTone: 'stop' });
        A.ok(cls.asked === 'asked' && ['out_of_budget', 'step_limit', 'refused', 'cut_short', 'empty', 'blocked'].every(k => cls[k] === 'unfinished') && cls.stopped === 'stopped' && cls.failed === 'failed'
          && answeredWs.cls === 'asked' && after.cls === 'done' && ledgerRefused.cls === 'failed' && /couldn't start/.test(ledgerRefused.live),
          'review 8.2: the delegated card reads the board\'s outcome word as that outcome — a question asked, a limit, a refusal or a hold unfinished, never the red failed — a thread whose last run succeeded done, and the ledger\'s own \'refused\' (it could not start) failed (got ' + JSON.stringify({ said, cls, answeredWs: answeredWs.cls, after: after.cls, ledgerRefused }) + ')');
      } finally { for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete global[k]; else global[k] = saved[k]; } }
    }

    // r9.1 COMMS' PRESENCE CARD, THE OUTCOME FIRST (frontend/app/chat.js: the completed branch's chipOc / endWord / cutShort / postconditionUnmet and
    //      its presence call, sliced, into the card's decision; the branch's else-if chain, sliced; the three stylesheets' cascade; review 8.3
    //      majors): the card read postconditionUnmet and the provider's cut BEFORE the run's outcome — a recipe run with acceptance rows read
    //      "■ VERIFICATION REQUIRED" when it asked, was stopped (never STOPPED BY YOU), hit a spend cap or a step limit or was refused, and a
    //      question whose reply was cut read "■ CUT SHORT"; the chain toasted a recipe run's question as "finished but couldn't prove it worked"
    //      and an asked, cut reply as "reply cut short"; and every end but done wore the stop's 'stopped' class and gold (an end-only failure
    //      'stopped' after 'err', drawn gold)
    {
      const chat = read8('frontend/app/chat.js');
      const lineAt = needle => { const a = chat.indexOf(needle); return a < 0 ? '' : chat.slice(a, chat.indexOf('\n', a)); };
      const pre = ['        const chipOc = runOutcome ||', '        const endWord = ', '        const cutShort = finishReason ===', '        const postconditionUnmet = '].map(lineAt);
      const callLine = lineAt('        if (isActiveWs(ws)) resolvePresence(ws, { ');
      const site = pre.every(Boolean) && callLine ? new Function('runOutcome', 'endReason', 'finishReason', 'opts', 'completionVerdict', 'presenceStoppedBy', 'RunOutcome', 'resolvePresence',
        pre.join('\n') + '\nconst isActiveWs = () => true, ws = {}, runToolsOk = 1, runCost = 0;\n' + callLine + '\nreturn chipOc;') : null;
      const RECIPE = { postconditions: [{ id: 'p1', kind: 'file_exists', path: 'out.md' }] };
      const C = {   // [stamp, end reason, finishReason, opts, completionVerdict (the station's: not_assessed for a question, incomplete for an unfinished run), stoppedBy]
        asked: ['asked', 'clarifying', '', RECIPE, 'not_assessed', null], stopped: ['stopped', 'cancelled', '', RECIPE, 'incomplete', 'you'],
        out_of_budget: ['out_of_budget', 'budget', '', RECIPE, 'incomplete', null], step_limit: ['step_limit', 'max_iters', '', RECIPE, 'incomplete', null],
        refused: ['refused', 'refusal', '', RECIPE, 'incomplete', null], empty: ['empty', 'empty', '', RECIPE, 'incomplete', null],
        failed: ['failed', 'error', '', RECIPE, 'incomplete', null], cut_short: ['cut_short', 'done', 'length', null, 'not_assessed', null],
        succeeded: ['succeeded', 'done', '', RECIPE, 'completed_verified', null], unproven: ['succeeded', 'done', '', RECIPE, 'incomplete', null],
        askedCut: ['asked', 'clarifying', 'length', null, 'not_assessed', null], budgetCut: ['out_of_budget', 'budget', 'length', null, 'not_assessed', null]
      };
      const WORD = { asked: '▲ ASKED YOU', stopped: '■ STOPPED BY YOU', out_of_budget: '■ SPEND CAP', step_limit: '■ STEP LIMIT', refused: '■ REFUSED', empty: '■ EMPTY REPLY',
        failed: '■ RUN FAILED', cut_short: '■ CUT SHORT', succeeded: '■ RUN COMPLETE', unproven: '■ RUN COMPLETE', askedCut: '▲ ASKED YOU', budgetCut: '■ SPEND CAP' };
      const got = {};
      if (site && presenceCard) for (const [k, c] of Object.entries(C)) {
        let opts = null;
        const chipOc = site(c[0], c[1], c[2], c[3], c[4], c[5], RunOutcome, (w, o) => { opts = o; });
        const card = presenceCard.decide(opts || {});
        got[k] = { chipOc, word: card.word, classes: card.classes, colour: presenceCard.sheets.map(sh => presenceCard.colourIn(sh, card.classes)) };
      }
      const ok = !!site && !!presenceCard && Object.keys(C).every(k => got[k] && got[k].word.indexOf(WORD[k]) === 0);
      A.ok(ok && got.succeeded.word === '■ RUN COMPLETE' && /VERIFICATION REQUIRED/.test(got.unproven.word) && !/VERIFICATION|CUT SHORT/.test(got.asked.word + got.stopped.word + got.out_of_budget.word + got.step_limit.word + got.refused.word),
        'review 9: COMMS\' presence card says the run\'s OUTCOME first — a recipe run that asked, was stopped, hit a limit or was refused says so (never VERIFICATION REQUIRED), a question or a limit whose reply was cut says itself (never CUT SHORT); only a finished run is told its work is unproven (got ' + JSON.stringify(Object.fromEntries(Object.entries(got).map(([k, v]) => [k, v.word]))) + ')');
      if (ok) {
        const classOf = k => got[k].classes.filter(c => c !== 'resolved' && !/^tone-/.test(c));
        A.ok(Object.keys(C).every(k => got[k].classes.includes('stopped') === (got[k].chipOc === 'stopped') && got[k].classes.includes('err') === (got[k].chipOc === 'failed'))
          && new Set(['asked', 'stopped', 'out_of_budget', 'step_limit', 'refused', 'empty', 'failed', 'cut_short', 'succeeded'].map(k => classOf(k).join('.'))).size === 9,
          'review 9: every outcome its own class on the card — \'stopped\' a stop\'s alone, \'err\' a failure\'s alone (got ' + JSON.stringify(Object.fromEntries(Object.entries(got).map(([k, v]) => [k, v.classes.join(' ')]))) + ')');
        presenceCard.sheets.forEach((sh, i) => {
          const said = {};
          for (const k of ['asked', 'stopped', 'out_of_budget', 'step_limit', 'refused', 'empty', 'failed', 'cut_short', 'succeeded']) said[k] = { word: got[k].word, tone: got[k].colour[i] };
          law('COMMS\' presence card as ' + sh.rel + ' draws it', said, { failTone: 'var(--bad)', stopTone: said.stopped.tone });
          A.ok(said.failed.tone === 'var(--bad)' && said.asked.tone === 'var(--gold)' && said.stopped.tone !== said.succeeded.tone && said.stopped.tone !== said.asked.tone,
            'review 9: ' + sh.rel + ' draws a failure red (no stop class outranks it), a question gold, a stop apart from a question and a finished run (got ' + JSON.stringify(said) + ')');
        });
      }
      // THE ELSE-IF CHAIN under it (the stop line, the cut reply, the unproven work, the background notice), sliced with the same four facts
      const c0 = chat.indexOf("        if (endReason && endReason !== 'done' && endReason !== 'clarifying' && !taskQuestion) {"), c1 = chat.indexOf('        // a CLEAN end that hit an unwired connector mid-run');
      const env = { unpricedModel: '', unpricedCapTokens: 0, subscriptionModel: '', subscriptionCapTokens: 0, budgetScope: 'run', budgetCapUsd: 1, budgetCapIsBalance: false, budgetProjected: false, budgetPayer: null,
        stopSource: new Map(), runPressedEstop: false, callNames: {}, budgetStopLine: () => 'hit a spending limit', stoppedByLine: () => 'stopped by you', Friendly: { stopLine: r => 'ended: ' + r },
        breakLive() {}, markStoppedTurn() {}, replyText: 'Which file should I edit?', noteStopReason() {}, thisRunId: 'r1', offerUnpricedDoor() {}, offerBudgetDoor() {}, offerTryAgain() {},
        brief: x => String(x), whoOf: () => 'ROOK', sessionNote: () => '', notedRuns: new Set(), effectVerdict: 'no_observed_effects', RunOutcome };
      const names = Object.keys(env).concat(['runOutcome', 'endReason', 'finishReason', 'opts', 'completionVerdict', 'taskQuestion', 'interrupted', 'ws', 'isActiveWs', 'toolLine', 'StationUI', 'goalStall', 'presenceStoppedBy']);
      // (review 9.3: the work log's end line is endLogLine, sliced beside the chain)
      const chain = c0 >= 0 && c1 > c0 && pre.every(Boolean) ? new Function(...names, pre.join('\n') + '\n' + (functionSourceIn(chat, 'endLogLine') || '') + '\n' + chat.slice(c0, c1) + '\nreturn goalStall;') : null;
      const drive = (k, active, question) => {
        const c = C[k], lines = [], toasts = [];
        const goal = chain ? chain(...Object.values(env), c[0], c[1], c[2], c[3], c[4], question ? { question: 'Which file?' } : null, new Set(), { id: 'w' }, () => active, t => lines.push(t),
          { notify: t => toasts.push(t) }, question ? 'it asked you a question — answer it first' : null, null) : null;
        return { goal, lines: lines.join(' | '), toasts: toasts.join(' | ') };
      };
      const bgAsked = drive('asked', false, true), fgAskedCut = drive('askedCut', true, true), bgUnproven = drive('unproven', false, false), fgCut = drive('cut_short', true, false), bgDone = drive('succeeded', false, false);
      A.ok(!!chain && /has a question for you/.test(bgAsked.toasts) && !/prove|finished/.test(bgAsked.toasts) && /asked you a question/.test(bgAsked.goal)
        && !/cut short/.test(fgAskedCut.lines + fgAskedCut.toasts) && /asked you a question/.test(fgAskedCut.goal)
        && /couldn’t prove it worked/.test(bgUnproven.toasts) && /reply cut short/.test(fgCut.lines) && /ROOK finished/.test(bgDone.toasts),
        'review 9: the completed branch\'s chain is picked by the run\'s outcome — a recipe run that asked is "has a question for you", never "finished but couldn\'t prove it worked"; a question whose reply was cut keeps its question, never "reply cut short"; a cut reply and an unproven finished run keep theirs (got ' + JSON.stringify({ bgAsked, fgAskedCut, bgUnproven, fgCut, bgDone }) + ')');
    }

    // r9.2 A WORKER A RESTART OR THE LIVENESS CHECK CUT OFF, and A THREAD WITH NO OUTCOME (frontend/app/delegated.js stateOf / lineHtml with
    //      beat-cards.css's lamp cascade; hudmode.js workItems; needsyou.js, rendered; project-home.js workerEnd, sliced; chat.js's verdict lines,
    //      sliced; review 8.3): a stale worker ('sidecar restarted before this worker finished', or the liveness check's 'stalled: …') was cls
    //      'stopped' with no halt on the delegated card — the red lamp, "stopped when the station restarted", a red "1 stopped" batch — the HUD's
    //      red fault "Lost when the station restarted" / "Stopped: made no progress" (and an interrupted run the stop's lamp), NEEDS YOU's "Work
    //      stopped" and the project home's bare "stale", while RunOutcome.ofWorker and the bus said interrupted; and the delegated card read a
    //      0.14.x thread's lastRunOk true (written for every completed stream, a question's and a cut reply's too) as done
    {
      const saved = { Channels: global.Channels, Overseer: global.Overseer, App: global.App, document: global.document, Workstreams: global.Workstreams, Delegated: global.Delegated,
        localStorage: global.localStorage, Chat: global.Chat, GroupChat: global.GroupChat, StationUI: global.StationUI };
      const NOW = 60 * 86400000;
      global.Channels = { allPending: () => [], pendingOf: () => null, pendingAllOf: () => [], isBusy: () => false, elapsedOf: () => NaN, runIdOf: () => '' };
      global.App = { agentName: id => id };
      global.document = undefined;
      global.localStorage = { getItem: () => null, setItem() {} };
      require('../helpers/frontend-esc.js').installEsc();
      const RESTART = { status: 'stale', reason: 'sidecar restarted before this worker finished' };
      const STALLED = { status: 'stale', reason: 'stalled: no progress for 450s — the liveness check stopped this worker (threshold 420s)' };
      const LEDGER = { restart: RESTART, stalled: STALLED, stopped: { status: 'interrupted', reason: 'interrupted' }, failed: { status: 'error', reason: 'error' }, out_of_budget: { status: 'error', reason: 'budget' } };
      try {
        global.Overseer = { snapshot: () => ({ workers: [], threads: [] }), fresh: () => true };
        const D = require('../../frontend/app/delegated.js');
        // the delegated lamp's colour as beat-cards.css's cascade draws it: the most specific `.dg-lamp…` background rule (an :is() counts one
        // class) whose classes the lamp carries, the later one on a tie
        const css = read8('frontend/css/beat-cards.css'), lampRules = [];
        const LAMP = /\.dg-line \.dg-lamp((?:\.[\w-]+|:is\([^)]*\))+)\s*\{([^}]*)\}/g;
        for (let m = LAMP.exec(css); m; m = LAMP.exec(css)) {
          const bg = /background:\s*([^;]+)/.exec(m[2]); if (!bg) continue;
          const parts = m[1].match(/\.[\w-]+|:is\([^)]*\)/g);
          let alts = [[]];
          for (const p of parts) { const opts = /^:is/.test(p) ? p.slice(4, -1).split(',').map(x => x.trim().replace(/^\./, '')) : [p.slice(1)]; alts = alts.flatMap(a => opts.map(o => a.concat(o))); }
          lampRules.push({ alts, spec: parts.length, bg: bg[1].trim(), at: lampRules.length });
        }
        const lampOf = classes => { let best = null; for (const r of lampRules) if (r.alts.some(a => a.every(c => classes.includes(c))) && (!best || r.spec >= best.spec)) best = r; return best ? best.bg : 'default'; };
        const ws = o => Object.assign({ id: 'k', history: [], runIds: ['r'], agentId: 'a' }, o);
        const card = {};
        for (const [k, rec] of Object.entries(LEDGER)) {
          const w = Object.assign({ id: 'w-' + k, runId: 'r', agentId: 'c', leadId: 'agent' }, rec);
          D._internals.opened.add('b9-' + k);
          const html = D._internals.lineHtml({ lead: 'b9-' + k, rows: [{ ws: ws({ id: 'k9-' + k, title: 'Task' }), worker: w }] }, 'home');
          const st = D.stateOf({ ws: ws({ id: 'k9-' + k, title: 'Task' }), worker: w }, 'home', 'L');
          const rowLamp = (/<span class="dg-lamp ([^"]+)" aria-hidden="true"><\/span><span class="dg-li-who"/.exec(html) || [])[1] || '';
          card[k] = { cls: st.cls, word: st.live, tone: lampOf(rowLamp.split(/\s+/)), batch: (/<span class="dg-line-sum ([^"]+)">([^<]*)/.exec(html) || []).slice(1).join(': ') };
        }
        law('the delegated card over the ledger', { stopped: card.stopped, interrupted: card.restart, failed: card.failed, out_of_budget: card.out_of_budget }, { failTone: 'var(--bad)', stopTone: card.stopped.tone });
        law('the delegated card over the ledger (the liveness check)', { stopped: card.stopped, interrupted: card.stalled, failed: card.failed }, { failTone: 'var(--bad)', stopTone: card.stopped.tone });
        A.ok(card.restart.cls === 'interrupted' && card.stalled.cls === 'interrupted' && /restarted/.test(card.restart.word) && /no progress/.test(card.stalled.word)
          && ['restart', 'stalled'].every(k => !/^failed/.test(card[k].batch) && !/stopped/.test(card[k].batch)) && card.failed.tone === 'var(--bad)' && card.stopped.tone !== 'var(--bad)',
          'review 9: the delegated card says a worker a restart or the liveness check cut off as INTERRUPTED (its own lamp, never the failed red, never "1 stopped"); a stop is never red (got ' + JSON.stringify(card) + ')');
        // the HUD's worker and finished cards
        const H = require('../../frontend/app/hudmode.js');
        const wk = (id, rec) => Object.assign({ id, runId: 'r-' + id, agentId: 'agent', completedAt: NOW - 1000, prompt: 'do ' + id }, rec);
        const items = H.workItems({ feed: H.createFeed(), now: NOW, workers: Object.entries(LEDGER).map(([k, rec]) => wk(k, rec)).concat([wk('weird', { status: 'weird' })]),
          finished: [{ runId: 'run-int', agentId: 'agent', reason: 'interrupted', outcome: 'interrupted', endedAt: NOW - 2000, title: 'cut off' }] });
        const hud = id => { const i = items.find(x => x.workerId === id || x.runId === id) || {}; return { word: i.status, tone: i.state === 'fault' ? 'bad' : i.state }; };
        law('the HUD\'s worker cards', { stopped: hud('stopped'), interrupted: hud('restart'), failed: hud('failed') }, { stopTone: 'stopped' });
        law('the HUD\'s worker cards (the liveness check)', { stopped: hud('stopped'), interrupted: hud('stalled'), failed: hud('failed') }, { stopTone: 'stopped' });
        law('the HUD\'s finished cards', { stopped: hud('stopped'), interrupted: hud('run-int'), failed: hud('failed') }, { stopTone: 'stopped' });
        A.ok(['restart', 'stalled', 'run-int'].every(id => hud(id).tone === 'interrupted') && hud('weird').tone !== 'stopped',
          'review 9: the HUD says a run or a worker a restart or the liveness check cut off as INTERRUPTED, never the fault red nor the stop\'s lamp; an ending it does not know is no stop (got ' + JSON.stringify(['restart', 'stalled', 'run-int', 'weird'].map(hud)) + ')');
        // NEEDS YOU, rendered over the same ledger
        const all = [{ id: 'p9', title: 'Launch', history: [], runIds: ['r0'], agentId: 'agent' }];
        global.Workstreams = { get: id => all.find(x => x.id === id) || null, list: () => all, unread: () => true, generalId: () => 'p9' };
        global.Overseer = { snapshot: () => ({ workers: [Object.assign({ runId: 'wr-restart', agentId: 'ops', parentStreamId: 'p9', completedAt: NOW - 500 }, RESTART),
          Object.assign({ runId: 'wr-stalled', agentId: 'ops', parentStreamId: 'p9', completedAt: NOW - 600 }, STALLED),
          Object.assign({ runId: 'wr-failed', agentId: 'ops', parentStreamId: 'p9', completedAt: NOW - 700 }, LEDGER.failed)], threads: [] }), fresh: () => true };
        delete global.GroupChat; delete global.StationUI; delete global.Chat;
        global.Delegated = D;
        const NY = require('../../frontend/app/needsyou.js');
        const list = NY.items(NOW), html = NY._internals.html(list, NOW);
        const doorOf = key => { const m = new RegExp('data-ny-act="open" data-ny-key="' + key.replace(/[:.]/g, '\\$&') + '" aria-label="([^"]*)"').exec(html); return m ? m[1].split(':')[0] : '(none)'; };
        const row = key => list.find(i => i.key === key) || {};
        const ny = key => ({ word: row(key).what + ' / ' + doorOf(key), tone: /failed/i.test(doorOf(key)) ? 'bad' : /stopped/i.test(doorOf(key)) ? 'stop' : /did not finish/i.test(doorOf(key)) ? 'warn' : doorOf(key) });
        law('NEEDS YOU\'s worker rows over the ledger', { interrupted: ny('worker:wr-restart'), failed: ny('worker:wr-failed') }, { stopTone: 'stop' });
        law('NEEDS YOU\'s worker rows over the ledger (the liveness check)', { interrupted: ny('worker:wr-stalled'), failed: ny('worker:wr-failed') }, { stopTone: 'stop' });
        // the project home's worker cards
        const ph = functionSourceIn(read8('frontend/app/project-home.js'), 'workerEnd');
        const end = ph ? new Function('RunOutcome', ph + '\nreturn workerEnd;')(RunOutcome) : null;
        const home = {};
        if (end) for (const [k, rec] of Object.entries(LEDGER)) { const e = end(Object.assign({ id: k }, rec)); home[k] = { word: e[0], tone: e[1] === 'error' ? 'bad' : e[1] }; }
        if (end) law('the project home\'s worker cards over the ledger', { stopped: home.stopped, interrupted: home.restart, failed: home.failed }, { stopTone: 'stopped' });
        A.ok(!!end && home.restart.tone === 'interrupted' && home.stalled.tone === 'interrupted' && !/stale/i.test(home.restart.word + home.stalled.word) && home.stopped.tone === 'stopped',
          'review 9: the project home says a worker a restart or the liveness check cut off as interrupted in its own words, never the bare "stale"; a stop wears the stop\'s class (got ' + JSON.stringify(home) + ')');
        // A THREAD WITH NO OUTCOME: a 0.14.x save's lastRunOk true (no word) is the legacy delivered state; a run the page settles files its word
        const legacy = D.stateOf({ ws: ws({ id: 'k9-legacy', lastRunOk: true, lastRunReason: '' }), worker: null }, 'home', 'L');
        const W = require('../../frontend/app/workstreams.js');
        const chat = read8('frontend/app/chat.js');
        const at = chat.indexOf('        const chipOc = '), endAt = at < 0 ? -1 : chat.indexOf('\n', chat.indexOf('Workstreams.noteRunEnd(ws.id, thisRunId, chipOk', at));
        const verdict = at >= 0 && endAt > at ? new Function('runOutcome', 'endReason', 'finishReason', 'thisRunId', 'ws', 'Workstreams', 'RunOutcome', chat.slice(at, endAt)) : null;
        const filed = {};
        for (const [k, e] of [['succeeded', ['succeeded', 'done', '']], ['asked', ['asked', 'clarifying', '']], ['cut_short', ['cut_short', 'done', 'length']]]) {
          W.reset();
          const t = W.create('t9-' + k, { kind: 'task', activate: false, worker: true }); W.appendRun(t.id, 'r9-' + k, 1);
          const s = W.get(t.id);
          if (verdict) verdict(e[0], e[1], e[2], 'r9-' + k, s, W, RunOutcome);
          filed[k] = D.stateOf({ ws: s, worker: null }, 'home', 'L').cls;
        }
        W.reset();
        A.ok(legacy.cls === 'recorded' && legacy.live === 'delivered' && !!verdict && filed.succeeded === 'done' && filed.asked === 'asked' && filed.cut_short === 'unfinished',
          'review 9: the delegated card reads lastRunOk true as done only when its outcome was filed with it — a 0.14.x thread (true for a question and a cut reply too, no word) is "delivered", never done; a run the page settles reads its outcome (got ' + JSON.stringify({ legacy, filed }) + ')');
      } finally { for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete global[k]; else global[k] = saved[k]; } }
    }

    // r9.3 WORKVIEW (frontend/app/workview.js project, the real module, over the board's verdict lines — chat.js's, sliced, and noteStopReason;
    //      review 9 sweep): a FAILED run (lastRunOk false, a failure's alone since review r8) read "Run stopped or failed — review the
    //      conversation", and a question, a stop and every run that did not finish (no verdict, its outcome the word) read the same "Run outcome
    //      is unconfirmed"
    {
      const V = require('../../frontend/app/workview.js');
      const W = require('../../frontend/app/workstreams.js');
      const chat = read8('frontend/app/chat.js');
      const at = chat.indexOf('        const chipOc = '), endAt = at < 0 ? -1 : chat.indexOf('\n', chat.indexOf('Workstreams.noteRunEnd(ws.id, thisRunId, chipOk', at));
      const verdict = at >= 0 && endAt > at ? new Function('runOutcome', 'endReason', 'finishReason', 'thisRunId', 'ws', 'Workstreams', 'RunOutcome', chat.slice(at, endAt)) : null;
      const stopSrc = functionSourceIn(chat, 'noteStopReason');
      const noteStop = stopSrc ? new Function('Workstreams', 'RunOutcome', stopSrc + '\nreturn noteStopReason;')(W, RunOutcome) : null;
      const said = {};
      if (verdict && noteStop) for (const [k, e] of Object.entries(ENDS)) {
        W.reset();
        const t = W.create('wv-' + k, { kind: 'task', activate: false }); W.appendRun(t.id, 'r-' + k, 1);
        const s = W.get(t.id); s.lane = 'active';
        const end = Object.assign({}, e); if (k === 'failed') delete end.failureCode;
        verdict(end.outcome, end.reason, end.finishReason, 'r-' + k, s, W, RunOutcome);
        if (end.reason !== 'done' && end.reason !== 'clarifying') noteStop(s, 'stop line', 'r-' + k, end.reason);
        const row = V.project({ streams: [s] }).items[0] || {};
        said[k] = { word: row.status, tone: row.bucket };
      }
      W.reset();
      if (verdict && noteStop) law('WorkView over the board\'s verdict', said);
      A.ok(!!verdict && !!noteStop && /^Run failed/.test(said.failed.word) && /question/.test(said.asked.word) && /^Stopped/.test(said.stopped.word) && /spend cap/.test(said.out_of_budget.word)
        && said.succeeded.tone === 'finished' && Object.entries(said).every(([k, v]) => k === 'succeeded' || v.tone === 'needs-you'),
        'review 9: WorkView says a failed run failed (never "stopped or failed"), a question, a stop and a run that did not finish each as itself (never one "unconfirmed") (got ' + JSON.stringify(said) + ')');
    }

    // r9.4 COMMS' STOP LINE AND TOAST FOR AN END-ONLY REFUSAL (frontend/app/chat.js: the completed branch's chipOc / endWord and its stop block, sliced,
    //      with the real Friendly.stopLine; review 9.1 major): only noteStopReason read endWord — an end-only refusal (agent.run.end reason 'error',
    //      stamped 'refused') printed "⏹ it stopped on an error before it finished — try again" and toasted "run failed: …" / "ROOK failed — …" while
    //      the card said ■ REFUSED and the board filed 'refusal'
    {
      const chat = read8('frontend/app/chat.js');
      const Fr = require('../../frontend/app/friendlyerror.js');
      const lineAt = needle => { const a = chat.indexOf(needle); return a < 0 ? '' : chat.slice(a, chat.indexOf('\n', a)); };
      const pre = ['        const chipOc = runOutcome ||', '        const endWord = '].map(lineAt);
      const c0 = chat.indexOf("        if (endReason && endReason !== 'done' && endReason !== 'clarifying' && !taskQuestion) {"), c1 = chat.indexOf("        } else if (chipOc === 'cut_short') {", c0);
      const block = c0 >= 0 && c1 > c0 ? chat.slice(c0, c1) + '        }\n' : '';
      const env = { unpricedModel: '', unpricedCapTokens: 0, subscriptionModel: '', subscriptionCapTokens: 0, budgetScope: 'run', budgetCapUsd: 1, budgetCapIsBalance: false, budgetProjected: false, budgetPayer: null,
        stopSource: new Map(), interrupted: new Set(), runPressedEstop: false, callNames: {}, budgetStopLine: () => 'hit a spending limit', stoppedByLine: () => 'stopped by you', Friendly: Fr,
        breakLive() {}, markStoppedTurn() {}, replyText: 'partial', noteStopReason() {}, thisRunId: 'r1', offerUnpricedDoor() {}, offerBudgetDoor() {}, offerTryAgain() {},
        brief: x => String(x), whoOf: () => 'ROOK', sessionNote: () => '', taskQuestion: null, ws: { id: 'w' }, RunOutcome, presenceStoppedBy: null, goalStall: null };
      const names = Object.keys(env).concat(['runOutcome', 'endReason', 'finishReason', 'isActiveWs', 'toolLine', 'StationUI']);
      // (review 9.3: the stop line is endLogLine, sliced beside the block)
      const run = pre.every(Boolean) && block ? new Function(...names, pre.join('\n') + '\n' + (functionSourceIn(chat, 'endLogLine') || '') + '\n' + block + 'return goalStall;') : null;
      const drive = (stamp, reason, active) => {
        const lines = [], toasts = [];
        const goal = run ? run(...Object.values(env), stamp, reason, '', () => active, t => lines.push(t), { notify: t => toasts.push(t) }) : null;
        return { goal, lines: lines.join(' | '), toasts: toasts.join(' | ') };
      };
      const C = { refused: ['refused', 'error'], refusedEnd: ['refused', 'refusal'], failed: ['failed', 'error'], stopped: ['stopped', 'cancelled'], out_of_budget: ['out_of_budget', 'budget'],
        step_limit: ['step_limit', 'max_iters'], empty: ['empty', 'empty'] };
      const verbOf = t => (/^run (stopped|failed|did not finish)\b/.exec(t) || /^ROOK (stopped|failed|did not finish)\b/.exec(t) || [])[1] || '(none)';
      const fg = {}, bg = {};
      for (const [k, c] of Object.entries(C)) { const f = drive(c[0], c[1], true), b = drive(c[0], c[1], false); fg[k] = { word: f.toasts + ' / ' + f.lines, tone: verbOf(f.toasts) }; bg[k] = { word: b.toasts, tone: verbOf(b.toasts) }; }
      const refusalLine = Fr.stopLine('refusal');
      // (review 9.2: a FAILED run is under the law too — its line, Friendly.stopLine('error') in step with sidecar/stop-reason.js, read "it stopped on
      // an error before it finished", the stop's word, and this fold left it out. refusedEnd is the refused outcome over its other end word: it is
      // checked equal to the refused case below, never as an outcome of its own)
      for (const [where, said] of [['in the foreground', fg], ['in the background', bg]]) {
        const lawSaid = Object.assign({}, said); delete lawSaid.refusedEnd;
        if (run) law('COMMS\' stop toast ' + where, lawSaid, { failTone: 'failed', stopTone: 'stopped' });
      }
      A.ok(!!run && fg.refused.word.indexOf(refusalLine) >= 0 && !/on an error/.test(fg.refused.word + bg.refused.word) && fg.refused.tone === 'did not finish' && bg.refused.tone === 'did not finish'
        && fg.refused.word === fg.refusedEnd.word && fg.failed.tone === 'failed' && bg.failed.tone === 'failed' && !/\bstop/i.test(fg.failed.word + bg.failed.word) && fg.stopped.tone === 'stopped',
        'review 9.1: COMMS says an END-ONLY refusal as a refusal in its stop line and its toast ("the model declined…", "did not finish"), never "run failed: it stopped on an error"; a failure stays failed and is never said in the stop\'s word (review 9.2), a stop stopped (got ' + JSON.stringify({ fg, bg }) + ')');
      // the census's own check: in the completed branch, once endWord is decided, no stop line, verb or stop record reads the bare end reason through
      // RunOutcome, Friendly.stopLine or noteStopReason (a new reader of endReason there folds an end-only refusal into a failure again)
      const after = chat.slice(chat.indexOf('        const endWord = '), c1);
      const bare = after.match(/(?:RunOutcome\.(?:ofWord|resolve|look)|Friendly\.stopLine|noteStopReason)\([^)]*\bendReason\b[^)]*\)/g) || [];
      A.ok(c1 > 0 && bare.length === 0, 'review 9.1: the completed branch reads its END WORD (endWord), never the bare end reason, through RunOutcome / Friendly.stopLine / noteStopReason (got ' + JSON.stringify(bare) + ')');
    }
    // r9.5 THE HUD's FINISHED-RUN CARDS (frontend/app/hudmode.js workItems, the real module, over run-history rows; hudmode.css's card state; review
    //      9.1 majors): the card was keyed on RunOutcome.reasonOf — the bare reason whenever it was not 'done' — so an END-ONLY refusal (reason
    //      'error', stamped 'refused') was the red "Needs attention" fault; and a spend cap, a step limit, a refusal, an empty and a cut reply all
    //      wore the failure's fault red, two of them worded "Stopped at …" (the stop's word)
    {
      const H = require('../../frontend/app/hudmode.js');
      const css = read8('frontend/css/hudmode.css');
      // the card's status colour as hudmode.css draws it: the last `.ph-card[data-state=…] .ph-status` colour rule (or :is() list) naming the state
      const colourOf = state => {
        let c = 'default';
        const RE = /#hud-activity \.ph-card(\[data-state="[\w-]+"\]|:is\([^)]*\)) \.ph-status \{([^}]*)\}/g;
        for (let m = RE.exec(css); m; m = RE.exec(css)) {
          const st = (m[1].match(/data-state="[\w-]+"/g) || []).map(x => x.slice(12, -1));
          const col = /(?:^|;)\s*color:\s*([^;]+)/.exec(m[2]);
          if (col && st.includes(state)) c = col[1].trim();
        }
        return c;
      };
      const T0 = 1700000000000;
      const rows = Object.entries(ENDS).map(([k, e], i) => Object.assign({ runId: 'f-' + k, agentId: 'agent', endedAt: T0 - 1000 - i, title: k }, e))
        .concat([{ runId: 'f-refusedEnd', agentId: 'agent', reason: 'error', outcome: 'refused', failureCode: 'content_policy_blocked', endedAt: T0 - 50, title: 'end-only refusal' },
          { runId: 'f-int', agentId: 'agent', reason: 'interrupted', outcome: 'interrupted', endedAt: T0 - 60, title: 'cut off' }]);
      // (in two feeds: the deck shows at most FINISHED_MAX finished cards)
      const items = [rows.slice(0, 6), rows.slice(6)].flatMap(finished => H.workItems({ feed: H.createFeed(), finished, now: T0 }));
      const card = id => { const i = items.find(x => x.runId === id) || {}; return { word: i.status, tone: i.state === 'fault' ? 'bad' : i.state, colour: colourOf(i.state) }; };
      const said = {}, drawn = {};
      for (const k of Object.keys(ENDS)) { said[k] = card('f-' + k); drawn[k] = { word: said[k].word, tone: said[k].colour }; }
      said.interrupted = card('f-int'); drawn.interrupted = { word: said.interrupted.word, tone: said.interrupted.colour };
      law('the HUD\'s finished cards', said, { stopTone: 'stopped' });
      law('the HUD\'s finished cards as hudmode.css draws them', drawn, { failTone: drawn.failed.tone, stopTone: drawn.stopped.tone });
      const endOnly = card('f-refusedEnd');
      A.ok(endOnly.word === said.refused.word && endOnly.tone !== 'bad' && said.failed.tone === 'bad' && said.failed.word === 'Needs attention'
        && ['out_of_budget', 'step_limit', 'refused', 'empty', 'cut_short'].every(k => !/^stopped/i.test(said[k].word) && drawn[k].tone !== drawn.failed.tone && drawn[k].tone !== 'default'),
        'review 9.1: the HUD says a run by its OUTCOME — an end-only refusal is "Refused", never the red "Needs attention"; a limit, a refusal, an empty and a cut reply are the warn card in their own words, never "Stopped at …" nor the failure red (got ' + JSON.stringify({ said, drawn, endOnly }) + ')');
    }
    // r9.6 AN END-ONLY REFUSAL AT EVERY READER OF RunOutcome.reasonOf (review 9.2 majors): reasonOf kept any reason but 'done' as it was, so an end-only
    //      refusal (agent.run.end reason 'error', stamped 'refused') reached every reason-keyed reader as 'error' — the HUD deck's FAULT, the logbook's
    //      "✕ error", `starnet watch`'s "■ error", the MCP bridge's and the bay docks' 'error' (the desk screen: r8.19; a recipe's last run: its fixture
    //      above; a routine's fire reason: the round-trip table's policy row) — while COMMS said ■ REFUSED and the board filed the refusal
    {
      const REFUSED_END = { reason: 'error', outcome: 'refused', failureCode: 'content_policy_blocked' };
      const words = Object.fromEntries(Object.entries(ENDS).map(([k, e]) => [k, RunOutcome.reasonOf(e)]));
      const resolver = { endOnly: RunOutcome.reasonOf(REFUSED_END), unstamped: RunOutcome.reasonOf({ reason: 'error', failureCode: 'model_refusal' }), stampedFailed: RunOutcome.reasonOf({ reason: 'error', outcome: 'failed' }),
        foreign: RunOutcome.reasonOf({ reason: 'cut_short' }), unknown: RunOutcome.reasonOf({ reason: 'timeout', outcome: 'failed' }) };
      A.ok(resolver.endOnly === 'refusal' && resolver.unstamped === 'refusal' && resolver.stampedFailed === 'error' && resolver.foreign === 'cut_short' && resolver.unknown === 'timeout'
        && words.refused === 'refusal' && words.failed === 'error' && words.succeeded === 'done' && words.cut_short === 'cut_short' && new Set(Object.values(words)).size === Object.keys(words).length,
        'review 9.2: RunOutcome.reasonOf says an end-only refusal (stamped, or carrying a refusal code) in the refusal\'s own end word, never \'error\'; every other end keeps its own word (got ' + JSON.stringify({ words, resolver }) + ')');
      // the HUD deck helper's recent row (hudmode.js onRunEnd + view, which no page mounts: a refusal's agent.run.error arrives first, then its end)
      const H = require('../../frontend/app/hudmode.js');
      const deck = end => { const f = H.createFeed(); H.onRunError(f, { runId: 'r', agentId: 'agent' }, 1); H.onRunEnd(f, Object.assign({ runId: 'r', agentId: 'agent' }, end), 2); return (H.view(f, () => null, 3).recent[0] || {}).text; };
      // the logbook's RUNS word (windows/logbook.js runRow: its LB_REASON and its two word lines, sliced)
      const lb = read8('frontend/app/windows/logbook.js').split(/\r?\n/);
      const lbSrc = [/^\s*const LB_REASON = \{/, /^\s*const rk = .*RunOutcome\.reasonOf\(r\)/, /^\s*const rl = LB_REASON\[rk\]/].map(re => (lb.find(l => re.test(l)) || '').trim());
      const logbook = r => (lbSrc.every(Boolean) ? new Function('RunOutcome', 'esc', 'r', lbSrc.join('\n') + '\nreturn rl;')(RunOutcome, s => String(s), r) : '(no slice)');
      // `starnet watch` (bin/lib/station-commands.js, off /api/observe's view of the end)
      const { observerView } = require('../../sidecar/observer.js');
      const { makeWatchFormatter } = require('../../bin/lib/station-commands.js');
      const watch = end => makeWatchFormatter({ agent: 'NOVA' })({ name: 'agent.run.end', payload: observerView('agent.run.end', Object.assign({ runId: 'r', agentId: 'agent' }, end), {}) }, 0).join(' ');
      // the MCP bridge's conversations_list (sidecar/mcp/bridge-core.js), the bay docks (sidecar/routing/line-stats.js) and the insights tally
      // (sidecar/insights.js byReason: the logbook's OUTCOMES line), over run-history rows
      const { makeBridge, makeEventQueue } = require('../../sidecar/mcp/bridge-core.js');
      const { lineStats } = require('../../sidecar/routing/line-stats.js');
      const { foldInsights } = require('../../sidecar/insights.js');
      const rowOf = (id, end) => Object.assign({ runId: id, agentId: 'agent', title: id, ts: 1, streamId: 's', dockId: 'b-' + id, lineId: 'L1', turns: 1, usd: 0 }, end);
      const rows = [rowOf('endOnly', REFUSED_END), rowOf('refused', ENDS.refused), rowOf('failed', ENDS.failed)];
      const bridge = makeBridge({ callSidecar: async () => ({ ok: true, status: 200, json: { runs: rows } }), queue: makeEventQueue({}) });
      const conv = ((await bridge.callTool('conversations_list', {})) || {}).conversations || [];
      const docks = lineStats({ rows, lines: [{ lineId: 'L1' }], since: 0 }).docks || {};
      const at = (k, e) => ({ deck: deck(e), logbook: logbook(e), watch: watch(e), bridge: (conv.find(c => c.session_key === k) || {}).reason, dock: (docks['b-' + k] || {}).reason,
        insights: Object.keys(foldInsights([rowOf(k, e)], { nowMs: 2 }).byReason || {}).join() });
      const got = { endOnly: at('endOnly', REFUSED_END), refused: at('refused', ENDS.refused), failed: at('failed', ENDS.failed) };
      const wrong = Object.keys(got.endOnly).filter(s => !got.endOnly[s] || got.endOnly[s] !== got.refused[s] || got.endOnly[s] === got.failed[s]);
      A.ok(!wrong.length && /■ refusal/.test(got.endOnly.watch) && got.endOnly.deck === 'REFUSED' && got.endOnly.bridge === 'refusal' && got.endOnly.dock === 'refusal',
        'review 9.2: every reader of RunOutcome.reasonOf says an end-only refusal as the refused run, never as the failed one — the HUD deck helper, the logbook, `starnet watch`, the MCP bridge, the bay docks and the insights tally (wrong: ' + JSON.stringify(wrong) + '; got ' + JSON.stringify(got) + ')');
    }
    // r9.7 THE HUD DECK HELPER's RECENT ROW (frontend/app/hudmode.js onRunEnd + view, the real module; no page mounts view; review 9.2 major): END_WORDS gave a spend cap, a turn
    //      limit, a refusal, an empty and a cut reply the failure's 'bad' tone ("one alarm colour", allowlisted with the reason 9.1 struck from FINISH),
    //      and an interrupted or held run — and any word it had none for — fell to the stop's 'dim'
    {
      const H = require('../../frontend/app/hudmode.js');
      const row = end => { const f = H.createFeed(); H.onRunEnd(f, Object.assign({ runId: 'r', agentId: 'agent' }, end), 1); const r = H.view(f, () => null, 2).recent[0] || {}; return { word: r.text, tone: r.tone }; };
      const said = Object.fromEntries(Object.entries(ENDS).map(([k, e]) => [k, row(e)]));
      said.interrupted = row({ reason: 'interrupted', outcome: 'interrupted' });
      said.blocked = row({ reason: 'done', outcome: 'blocked' });
      const endOnly = row({ reason: 'error', outcome: 'refused', failureCode: 'content_policy_blocked' }), unknown = row({ reason: 'timeout' });
      law('the HUD deck helper\'s recent row (HudMode.view, not mounted)', said, { stopTone: 'dim' });
      A.ok(said.failed.tone === 'bad' && said.stopped.tone === 'dim' && ['cut_short', 'out_of_budget', 'step_limit', 'empty', 'refused', 'interrupted', 'blocked'].every(k => said[k].tone === 'warn')
        && endOnly.word === said.refused.word && endOnly.tone === 'warn' && unknown.tone !== 'dim' && unknown.tone !== 'ok',
        'review 9.2: the HUD deck helper (HudMode.view, not mounted) says a run that did not finish in the warn tone, each in its own word — never the failure\'s \'bad\'; the stop\'s dim is a stop\'s alone, and an end word the deck has none for is never a stop (got ' + JSON.stringify({ said, endOnly, unknown }) + ')');
    }
    // r9.8 THE RECIPE LAST-RUN HELPER (frontend/app/marketplace.js: the run cache line and lastRunHTML, sliced, no caller yet; marketplace.css's cascade; review 9.2 majors): the
    //      line's class came from the bare reason — a refusal and a cut reply the failure's red (.mkt-r-lastrun.bad), a spend cap, a step limit and an empty
    //      reply no class at all, the plain look of a success — and its word too (an end-only refusal "errored")
    {
      const mkt = read8('frontend/app/marketplace.js'), css = read8('frontend/css/marketplace.css');
      const mapLine = (mkt.split(/\r?\n/).find(l => /map\[id\] = \{ ts: Number\(row\.ts\)/.test(l)) || '').trim();
      const a = ['  const LAST_RUN_WORD = ', '  const RUN_REASON_WORD = '].map(n => mkt.indexOf(n)).find(i => i > 0) || -1, fnAt = mkt.indexOf('function lastRunHTML(r)'), b = mkt.indexOf('\n  }\n', fnAt) + 4;
      // the line's colour as marketplace.css draws it: the last `.mkt-r-lastrun(.<class>)*` colour rule whose classes the line carries
      const colourOf = cls => {
        let c = 'default';
        const RE = /^\s*\.mkt-r-lastrun((?:\.[\w-]+)*)\s*\{([^}]*)\}/gm;   // each rule opens its own line
        for (let m = RE.exec(css); m; m = RE.exec(css)) { const need = m[1].split('.').filter(Boolean), col = /(?:^|;)\s*color:\s*([^;]+)/.exec(m[2]); if (col && need.every(x => cls.includes(x))) c = col[1].trim(); }
        return c;
      };
      const rows = Object.entries(ENDS).map(([k, e]) => Object.assign({ recipeId: k, ts: 1, artifacts: [] }, e))
        .concat([{ recipeId: 'interrupted', ts: 1, reason: 'interrupted', outcome: 'interrupted', artifacts: [] }, { recipeId: 'blocked', ts: 1, reason: 'done', outcome: 'blocked', artifacts: [] },
          { recipeId: 'endOnly', ts: 1, reason: 'error', outcome: 'refused', failureCode: 'content_policy_blocked', artifacts: [] }]);
      const map = {};
      if (mapLine) for (const row of rows) new Function('map', 'id', 'row', mapLine)(map, row.recipeId, row);
      const lastRunHTML = (a > 0 && fnAt > a && b > fnAt) ? new Function('recipeRuns', 'scoutRelTime', 'artifactLabel', 'esc', 'recipeDrift', mkt.slice(a, b) + '\nreturn lastRunHTML;')(map, () => '', () => '', s => String(s), null) : null;
      const line = id => {
        const h = lastRunHTML ? lastRunHTML({ id }) : '';
        const cls = ((/class="mkt-r-lastrun([^"]*)"/.exec(h) || [])[1] || '').trim().split(/\s+/).filter(Boolean);
        return { word: h.replace(/<[^>]+>/g, '').split(' · ')[1] || '', cls: cls.join('.') || 'none', colour: colourOf(cls) };
      };
      const said = {}, drawn = {};
      for (const k of Object.keys(ENDS).concat(['interrupted', 'blocked'])) { const l = line(k); said[k] = { word: l.word, tone: l.cls }; drawn[k] = { word: l.word, tone: l.colour }; }
      const endOnly = line('endOnly');
      law('the recipe last-run helper (lastRunHTML, no caller)', said, { stopTone: said.stopped.tone });
      law('the recipe last-run helper as marketplace.css draws it', drawn, { failTone: drawn.failed.tone, stopTone: drawn.stopped.tone });
      const offLook = Object.keys(said).filter(k => said[k].tone !== RunOutcome.look(k).tone);
      A.ok(!!lastRunHTML && !offLook.length && endOnly.word === said.refused.word && endOnly.cls === said.refused.tone
        && ['cut_short', 'out_of_budget', 'step_limit', 'empty', 'refused', 'interrupted', 'blocked'].every(k => drawn[k].tone !== drawn.failed.tone && drawn[k].tone !== drawn.succeeded.tone),
        'review 9.2: the recipe last-run helper (lastRunHTML, no caller yet) wears its outcome\'s own word and RunOutcome.look\'s tone — a cut reply or a refusal never the failure\'s red, a limit or an empty reply never a success\'s plain look, an end-only refusal "refused" (off the look: ' + JSON.stringify(offLook) + '; got ' + JSON.stringify({ said, drawn, endOnly }) + ')');
    }
    // r9.9 AN IN-BAND REFUSAL's BACKGROUND TOAST AND ITS PHONE PUSH (frontend/app/chat.js send()'s in-band error branch, sliced; sidecar/index.js
    //      remoteNotify, sliced; review 9.2 major): both said a refused run in the failure's words — the toast "ROOK hit a problem: …" whatever the stamp
    //      (errOc) said, the push titled "<agent> hit a problem" for a failed and a refused run alike, an error flag over any stamped outcome — while the
    //      board filed the refusal
    {
      const chat = read8('frontend/app/chat.js');
      const i0 = chat.indexOf('        const errOc = (runOutcome'), nAt = chat.indexOf("StationUI.notify(isActiveWs(ws) ? brief(v.userMessage) : whoOf(ws) + ", i0), i1 = nAt < 0 ? -1 : chat.indexOf('\n', nAt);
      const inband = i0 >= 0 && i1 > i0 ? new Function('runOutcome', 'RunOutcome', 'thisRunId', 'Workstreams', 'StationUI', 'isActiveWs', 'whoOf', 'sessionNote', 'brief', 'v', 'ws', chat.slice(i0, i1)) : null;
      const toast = (stamp, k) => {
        const t = [];
        if (inband) inband(stamp, RunOutcome, '', undefined, { notify: (text, tone, cat, o) => t.push({ text, tone, alert: !!(o && o.kind === 'alert') }) }, () => false, () => 'ROOK', () => '', x => String(x), { userMessage: 'the ' + k + ' words' }, { id: 'w' });
        return t[0] || {};
      };
      const verbOf = t => (/^ROOK (hit a problem|stopped|did not finish)\b/.exec(t || '') || [])[1] || '(none)';
      const bg = {}, raw = {};
      for (const k of ['failed', 'refused', 'stopped', 'cut_short', 'out_of_budget', 'step_limit', 'empty']) { raw[k] = toast(k, k); bg[k] = { word: raw[k].text, tone: verbOf(raw[k].text) }; }
      const unstamped = toast('', 'unstamped');
      if (inband) law('COMMS\' in-band background toast', bg, { failTone: 'hit a problem', stopTone: 'stopped' });
      A.ok(!!inband && verbOf(unstamped.text) === 'hit a problem' && bg.failed.tone === 'hit a problem' && bg.refused.tone === 'did not finish' && raw.refused.tone === 'warn'
        && bg.stopped.tone === 'stopped' && raw.stopped.tone === '' && !raw.stopped.alert,
        'review 9.2: COMMS\' in-band background toast says a refused run "did not finish" and a stop "stopped" in the plain tone, never the failure\'s "hit a problem" (got ' + JSON.stringify({ raw, unstamped }) + ')');
      // the phone push (sidecar/index.js remoteNotify, sliced, as fold 4 above drives it)
      const src = sidecarTopLevelFunction('remoteNotify');
      const pushes = [];
      let notify = null;
      try {
        notify = new Function('remotePush', 'remoteApprovals', 'REMOTE_ASK_GRACE_MS', 'remotePushSend', 'remoteAskMessage', 'transcriptStore', 'failNote', 'TaskIntent', 'ForkMarkers', 'remoteAgentName', 'RunOutcome',
          src + '\nreturn remoteNotify;')({ subscribed: () => [{}] }, { list: () => [] }, 0, m => { pushes.push(m); }, () => ({}),
          { history: () => [{ role: 'assistant', content: 'Here is the first half of the answ' }] }, () => {}, { parse: () => null }, { parse: () => null, stripMarkers: s => s }, () => 'RESEARCHER', RunOutcome);
      } catch (e) { notify = null; }
      const titleOf = evt => { pushes.length = 0; if (notify) notify(Object.assign({ type: 'run.ended', runId: 'r', agentId: 'researcher', streamId: 's', usd: 0, error: null }, evt)); return pushes.length ? pushes[0].title : '(no push)'; };
      const toneOf = t => (/ hit a problem$/.test(t) ? 'problem' : / finished$/.test(t) ? 'finished' : 'its own');
      const EVT = { succeeded: { reason: 'done', outcome: 'succeeded' }, asked: { reason: 'clarifying', outcome: 'asked' }, cut_short: { reason: 'cut_short', outcome: 'cut_short' },
        out_of_budget: { reason: 'budget', outcome: 'out_of_budget' }, step_limit: { reason: 'max_iters', outcome: 'step_limit' }, empty: { reason: 'empty', outcome: 'empty' },
        refused: { reason: 'refusal', outcome: 'refused', failureCode: 'content_policy_blocked', error: 'the provider\'s safety system blocked this request' },
        failed: { reason: 'error', outcome: 'failed', failureCode: 'rate_limit', error: 'rate limited' } };
      const push = {};
      for (const [k, e] of Object.entries(EVT)) { const t = titleOf(e); push[k] = { word: t, tone: toneOf(t) }; }
      const budgetErr = titleOf({ reason: 'budget', outcome: 'out_of_budget', error: 'the spend cap was reached' }), olderFail = titleOf({ reason: 'error', error: 'boom' });
      if (notify) law('the phone push', push, { failTone: 'problem' });
      A.ok(!!notify && push.failed.tone === 'problem' && push.refused.tone === 'its own' && /declined/.test(push.refused.word) && push.succeeded.tone === 'finished'
        && toneOf(budgetErr) === 'its own' && /spending limit/.test(budgetErr) && toneOf(olderFail) === 'problem',
        'review 9.2: the phone push titles only a failed run "hit a problem" — a refused run says it was declined, and an error flag never overrides a stamped outcome that is no failure (got ' + JSON.stringify({ push, budgetErr, olderFail }) + ')');
    }
    // r9.10 A PRE-LANE ROUTINE RECORD ON THE ROUTINES CARD AND IN /routine (frontend/app/windows/routines.js lastResult, sliced with the card's own
    //       helpers; sidecar/slash-actions.js `/routine list`, the real module; review 9.3 major): a record a pre-lane station settled keeps no outcome,
    //       only lastStatus 'error' beside the fire's own end word (GET /api/cron sends it as stored). The card drew every such fire as the failure's
    //       red ✕ with the bare word ("✕ cancelled", "✕ budget", "✕ clarifying", a done+error "✕ done"), and /routine said "last error (…)" for a
    //       stamped or pre-lane spend cap, refusal or question alike
    {
      const LEGACY = { stopped: 'cancelled', asked: 'clarifying', cut_short: 'cut_short', out_of_budget: 'budget', step_limit: 'max_iters', empty: 'empty',
        refused: 'refusal', interrupted: 'interrupted', failed: 'done' };
      const rec = (id, o) => Object.assign({ id, name: id, agentId: 'agent', enabled: true, scheduleDisplay: 'every day', lastRunAt: '2023-11-14T22:14:20.000Z', lastStatus: 'error', lastError: 'run ended without completion [' + id + ']' }, o);
      const rt = read8('frontend/app/windows/routines.js');
      const fns = ['failedAs', 'endMark', 'recordOutcome', 'lastResult'].map(n => functionSourceIn(rt, n)).filter(Boolean);
      const lastResult = fns.some(f => /^\s*function lastResult\(/.test(f)) ? new Function('RunOutcome', 'esc', 'fmtRel', fns.join('\n') + '\nreturn lastResult;')(RunOutcome, v => String(v == null ? '' : v), () => '') : null;
      const toneOf = h => /--bad/.test(h) ? 'bad' : /class="dim"/.test(h) ? 'stop' : /--gold/.test(h) ? 'ask' : /--warn/.test(h) ? 'warn' : /class="pos"/.test(h) ? 'ok' : '?';
      const card = r => { const h = lastResult ? lastResult(r) : ''; const mark = (/^<span[^>]*>[^<]*<\/span>/.exec(h) || [''])[0]; return { word: mark.replace(/<[^>]+>/g, ''), tone: toneOf(mark) }; };
      const said = {};
      for (const [k, w] of Object.entries(LEGACY)) said[k] = card(rec(k, { lastReason: w }));
      // a reviewer's hold is always stamped. A bare 'blocked' is a security scan's refusal (cron-driver: status 'error', no outcome): a failure in its own word
      said.blocked = card(rec('hold', { lastReason: 'blocked', lastOutcome: 'blocked' }));
      const scanBlock = card(rec('scan', { lastReason: 'blocked', lastError: 'blocked by the security scan' }));
      const off = Object.keys(said).filter(k => said[k].tone !== RunOutcome.look(k).tone);
      const configBlock = card(rec('block', { lastReason: 'blocked_config', lastError: 'the agent has no model' }));
      if (lastResult) law('the ROUTINES card over a pre-lane record', said, { stopTone: 'stop' });
      A.ok(scanBlock.tone === 'bad' && /^✕ blocked$/.test(scanBlock.word), 'a security scan\'s block keeps the failure red "✕ blocked" on the ROUTINES card, never a reviewer\'s hold (got ' + JSON.stringify(scanBlock) + ')');
      A.ok(!!lastResult && !off.length && !/done/.test(said.failed.word) && configBlock.tone === 'bad' && /blocked_config/.test(configBlock.word),
        'review 9.3: the ROUTINES card draws a pre-lane record\'s fire by the outcome its own end word names (RunOutcome.look\'s glyph and tone), never the failure\'s red ✕ for a stop, a limit, a refusal or a question; a done beside error reads failed, never "done", and a config block keeps its words in the failure\'s mark (off the look: ' + JSON.stringify(off) + '; got ' + JSON.stringify({ said, configBlock }) + ')');
      // /routine list (the channel's and COMMS' readout): the same records, and the stamped ones beside them
      const { makeSlashActions } = require('../../sidecar/slash-actions.js');
      const recs = Object.entries(LEGACY).map(([k, w]) => rec('legacy-' + k, { lastReason: w }))
        .concat(Object.keys(LEGACY).concat('blocked').map(k => rec('stamped-' + k, { lastReason: RunOutcome.reasonOf({ reason: 'done', outcome: k }), lastOutcome: k, lastFailureCode: k === 'failed' ? 'rate_limit' : '' })))
        .concat([rec('scan-block', { lastReason: 'blocked', lastError: 'blocked by the security scan' })]);
      const listed = await makeSlashActions({ cron: { jobs: () => recs, armed: () => true } }).run('routine', 'list', { agentId: 'agent' });
      const lineOf = id => ((listed && listed.lines) || []).find(l => l.indexOf('. ' + id + ' — ') > 0) || '';
      const tail = l => (/\]; (last .*)$/.exec(l) || [])[1] || '(none)';
      const toneOfLine = l => (/^last error\b/.test(l) ? 'failed' : /^last run stopped\b/.test(l) ? 'stop' : /^last run did not finish\b/.test(l) ? 'unfinished' : /^last run asked\b/.test(l) ? 'ask' : '?');
      const slash = {}, stamped = {};
      for (const k of Object.keys(LEGACY)) { const t = tail(lineOf('legacy-' + k)); slash[k] = { word: t, tone: toneOfLine(t) }; const s = tail(lineOf('stamped-' + k)); stamped[k] = { word: s, tone: toneOfLine(s) }; }
      { const s = tail(lineOf('stamped-blocked')); stamped.blocked = { word: s, tone: toneOfLine(s) }; slash.blocked = stamped.blocked; }   // a hold is stamped, so its row is the stamped one
      A.ok(/^last error \(/.test(tail(lineOf('scan-block'))), '/routine says a security scan\'s block as "last error (…)", never a reviewer\'s hold (got ' + tail(lineOf('scan-block')) + ')');
      law('/routine list over a pre-lane record', slash, { failTone: 'failed', stopTone: 'stop' });
      law('/routine list over a stamped record', stamped, { failTone: 'failed', stopTone: 'stop' });
      const posture = k => (k === 'failed' ? 'failed' : k === 'stopped' ? 'stop' : k === 'asked' ? 'ask' : 'unfinished');
      const wrong = Object.keys(LEGACY).concat('blocked').filter(k => slash[k].tone !== posture(k) || stamped[k].tone !== posture(k));
      A.ok(!wrong.length && /spending limit/.test(slash.out_of_budget.word) && /declined/.test(stamped.refused.word) && /rate_limit|run ended without completion/.test(stamped.failed.word),
        'review 9.3: /routine says a stop as stopped, a question as asked and every other unfinished fire as "did not finish" in its outcome\'s words — pre-lane or stamped — and only a failed fire "last error (…)" (wrong: ' + JSON.stringify(wrong) + '; got ' + JSON.stringify({ slash, stamped }) + ')');
    }
    // r9.11 THE BAY LAMP, ITS CRATE CARD AND THE LINE's COUNT (frontend/app/linewatch.js and sidecar/routing/line-stats.js, the real modules; world.js's
    //       LAMP and bayGlanceText, sliced; review 9.3 major): a refusal, a spend cap and a step limit lit the bay's FAILED lamp — "FAILED · BUDGET — CLICK
    //       TO CLEAR" in the failure red, blinking — live and after a reload, the crate card said "FAILED (refusal)" and the line plate counted each FAILED
    {
      const LW = require('../../frontend/app/linewatch.js');
      const { lineStats } = require('../../sidecar/routing/line-stats.js');
      const worldSrc = read8('frontend/app/world.js');
      const lampLine = (worldSrc.split(/\r?\n/).find(l => /^\s*const LAMP = \{ idle:/.test(l)) || '').trim();
      const glanceFn = functionSourceIn(worldSrc, 'bayGlanceText');
      const LAMP = lampLine ? new Function(lampLine + '\nreturn LAMP;')() : {};
      const END = Object.assign({}, ENDS, { endOnly: { reason: 'error', outcome: 'refused', failureCode: 'content_policy_blocked' } });
      // live: one bay per end, each run confirmed at its bay
      const live = LW.create();
      let t = 1000;
      for (const [k, e] of Object.entries(END)) {
        live.onEvent('workitem.placed', { workitemId: 'w-' + k, agentId: 'a-' + k, dockId: 'b-' + k, lineId: 'L1', kind: 'chain' }, t++);
        live.onEvent('agent.run.start', { agentId: 'a-' + k, runId: 'r-' + k }, t++);
        live.onEvent('agent.run.end', Object.assign({ agentId: 'a-' + k, runId: 'r-' + k }, e), t++);
      }
      // after a reload: the server's docks (line-stats over the same ends' rows) seed a fresh watch
      const rows = Object.entries(END).map(([k, e], i) => Object.assign({ runId: 'r-' + k, agentId: 'a-' + k, dockId: 'b-' + k, lineId: 'L1', ts: 5000 - i, durationMs: 1000 }, e));
      const stats = lineStats({ rows, lines: [{ lineId: 'L1' }], since: 0 });
      const seeded = LW.create();
      seeded.seedOutcomes(stats.docks);
      const glanceOf = w => (lampLine && glanceFn) ? new Function('lineWatch', 'lwNow', 'lwSecs', 'U', 'RunOutcome', lampLine + '\n' + glanceFn + '\nreturn bayGlanceText;')(() => w, () => t + 10, ms => ms + 'ms', { usd: n => '$' + n }, RunOutcome) : null;
      const lampsOf = w => { const g = glanceOf(w); return k => { const x = g ? g({ propId: 'b-' + k }) : null; return x ? { word: x.text, tone: x.col } : { word: '(none)', tone: '?' }; }; };
      const DEAD = ['failed', 'refused', 'out_of_budget', 'step_limit'];
      const said = {};
      for (const [where, lamp] of [['live', lampsOf(live)], ['seeded', lampsOf(seeded)]]) {
        const lit = Object.fromEntries(DEAD.map(k => [k, lamp(k)]));
        if (lampLine && glanceFn) law('the bay lamp (' + where + ')', lit, { failTone: LAMP.failed });
        said[where] = { lit, endOnly: lamp('endOnly'), dark: ['succeeded', 'asked', 'stopped', 'cut_short', 'empty'].filter(k => lamp(k).word !== 'IDLE') };
      }
      const steady = DEAD.filter(k => k !== 'failed').every(k => said.live.lit[k].tone === LAMP.unfinished && said.seeded.lit[k].tone === LAMP.unfinished
        && /CLICK TO CLEAR/.test(said.live.lit[k].word) && said.live.lit[k].word === said.seeded.lit[k].word && /SPEND CAP|STEP LIMIT|REFUSED/.test(said.live.lit[k].word));
      A.ok(!!(lampLine && glanceFn) && steady && said.live.lit.failed.tone === LAMP.failed && /^FAILED · ERROR/.test(said.live.lit.failed.word) && said.seeded.lit.failed.word === said.live.lit.failed.word
        && said.live.endOnly.word === said.live.lit.refused.word && said.seeded.endOnly.word === said.live.lit.refused.word && !said.live.dark.length && !said.seeded.dark.length,
        'review 9.3: the bay lamp lights FAILED only for a failed run — a refusal (an end-only one too), a spend cap and a step limit hold the bay in the warn lamp in their own word, live and after a reload; a stop, a question, a cut and an empty reply light nothing (got ' + JSON.stringify(said) + ')');
      // the line's count and plate, and the crate card of a dead run's slag crate
      const L1 = stats.lines[0] || {};
      const plate = (LW.plateLines(L1) || [])[0] || '';
      const names = { agentName: a => String(a).toUpperCase(), dockName: d => d, lineName: l => l, usd: n => '$' + n };
      const card = k => { const r = rows.find(x => x.runId === 'r-' + k); const c = LW.crateCard({ outbound: true, box: 'slag', agentId: r.agentId, dockId: r.dockId, runId: r.runId, reason: r.reason }, Object.assign({ run: null, row: r, nowMs: 0 }, names)); return { kind: c.kind, state: c.state, run: (c.rows.find(x => x[0] === 'RUN') || [])[1] || '' }; };
      const cards = Object.fromEntries(DEAD.concat(['endOnly']).map(k => [k, card(k)]));
      const lwCss = read8('frontend/css/linewatch.css');
      A.ok(L1.failed === 1 && L1.unfinished === 4 && /· 1 FAILED · 4 UNFINISHED$/.test(plate)
        && cards.failed.kind === 'FAILED RUN' && cards.failed.state === 'failed' && /FAILED \(error\)/.test(cards.failed.run)
        && ['refused', 'out_of_budget', 'step_limit', 'endOnly'].every(k => cards[k].kind === 'UNFINISHED RUN' && cards[k].state === 'unfinished' && /DID NOT FINISH \(/.test(cards[k].run) && !/FAILED/.test(cards[k].run))
        && /\.lw-card\[data-state="unfinished"\]\s*\{\s*--lw-accent:\s*var\(--warn/.test(lwCss),
        'review 9.3: the line counts a failed run FAILED and a refused or limited one UNFINISHED, and the crate card says a refusal or a limit did not finish in the warn accent, never "FAILED (refusal)" (got ' + JSON.stringify({ line: L1, plate, cards }) + ')');
    }
    // r9.12 THE FLOOR TICKER's RUN-END TONE CLASS (frontend/app/world.js: the agent.run.end listener and paintTicker, sliced; style.css's .cam-ticker rules; review
    //       9.3 major): the ticker had two tones, so a refusal, a cut reply, every limit, an empty reply, an interruption and a hold painted the failure's
    //       red (.cam-ticker--bad), and a stop and a question painted the success's plain line — allowlisted as "the HUD ticker's tone only", the reason
    //       9.1 struck from FINISH. This proves each run end carries its outcome's tone class and that class's own rule. It does not prove the colour on the
    //       page: `.cam-hud span` outranks `.cam-ticker--*`, so those rules lose today (B3-E01-01, follow-up)
    {
      const worldSrc = read8('frontend/app/world.js'), css = read8('frontend/css/style.css').replace(/\/\*[\s\S]*?\*\//g, '');   // (rules only: a comment names colours too)
      const head = "U.bus.on('agent.run.end', p => {";
      let at = -1;
      for (let i = worldSrc.indexOf(head); i >= 0; i = worldSrc.indexOf(head, i + 1)) { const end = worldSrc.indexOf('\n    });', i); if (worldSrc.slice(i, end).indexOf('RUN COMPLETE') >= 0) { at = i; break; } }
      const src = at < 0 ? '' : worldSrc.slice(at, worldSrc.indexOf('\n    });', at) + '\n    });'.length);
      let on = null; const ticks = [];
      if (src) new Function('U', 'tickerName', 'runWorked', 'bumpShipped', 'pushTicker', 'tickerSuit', 'RunOutcome', src)(
        { bus: { on: (n, fn) => { if (n === 'agent.run.end') on = fn; } }, usd: v => '$' + v }, id => String(id).toUpperCase(), () => false, () => 1, (line, cls) => ticks.push([line, cls]), () => '', RunOutcome);
      // the classes paintTicker puts on the ticker for that tone (sliced, over a stand-in element; no timers, no motion)
      const paintFn = functionSourceIn(worldSrc, 'paintTicker');
      const tonesLine = (worldSrc.split(/\r?\n/).find(l => /^\s*const TICKER_TONES = /.test(l)) || '').trim();
      const paint = paintFn ? new Function('tickerEl', 'U', 'reduceMotion', 'performance', 'setTimeout', 'clearTimeout', 'TICKER_IDLE_MS',
        'let tickerLastPaint = 0, tickerFadeT = 0;\n' + tonesLine + '\n' + paintFn + '\nreturn paintTicker;') : null;
      const classesOf = cls => {
        const on2 = new Set();
        const el = { innerHTML: '', offsetWidth: 0, classList: { toggle: (c, f) => { if (f) on2.add(c); else on2.delete(c); }, add: (...c) => c.forEach(x => on2.add(x)), remove: (...c) => c.forEach(x => on2.delete(x)) } };
        if (paint) paint(el, { esc: v => String(v) }, () => true, { now: () => 0 }, () => 0, () => {}, 7000)('ROOK ▸ X', cls, '');
        return Array.from(on2).filter(c => c !== 'cam-ticker--on' && c !== 'cam-ticker--blip');
      };
      // the line's colour as style.css draws it: the base .cam-ticker rule, then the last .cam-ticker--<x> colour rule whose class the line carries
      const base = ((/^\.cam-ticker\s*\{([^}]*)\}/m.exec(css) || [])[1] || '');
      const baseColour = ((/(?:^|;|\n)\s*color:\s*([^;\n]+)/.exec(base) || [])[1] || 'none').trim();
      const colourOf = classes => {
        let c = baseColour;
        const RE = /^\.(cam-ticker--[\w-]+)\s*\{([^}]*)\}/gm;
        for (let m = RE.exec(css); m; m = RE.exec(css)) { const col = /(?:^|;)\s*color:\s*([^;]+)/.exec(m[2]); if (col && classes.includes(m[1])) c = col[1].trim(); }
        return c;
      };
      const tick = e => { ticks.length = 0; if (on) on(Object.assign({ agentId: 'rook', runId: 'r', turns: 0, usd: 0 }, e)); const t = ticks[ticks.length - 1] || ['(none)', '?']; return { word: t[0], cls: t[1], colour: colourOf(classesOf(t[1])) }; };
      const END = Object.assign({}, ENDS, { interrupted: { reason: 'interrupted', outcome: 'interrupted' }, blocked: { reason: 'done', outcome: 'blocked' } });
      const got = Object.fromEntries(Object.entries(END).map(([k, e]) => [k, tick(e)]));
      const said = Object.fromEntries(Object.entries(got).map(([k, g]) => [k, { word: g.word, tone: g.colour }]));
      law('the floor ticker\'s run-end tone class, by its own .cam-ticker rule', said, { failTone: said.failed.tone, stopTone: said.stopped.tone });
      const offLook = Object.keys(got).filter(k => got[k].cls !== RunOutcome.look(k).tone);
      const endOnly = tick({ reason: 'error', outcome: 'refused', failureCode: 'content_policy_blocked' });
      A.ok(!!on && !!paint && !offLook.length && said.succeeded.tone !== said.stopped.tone && said.asked.tone !== said.succeeded.tone && endOnly.colour === said.refused.tone
        && ['cut_short', 'out_of_budget', 'step_limit', 'empty', 'refused', 'interrupted', 'blocked'].every(k => said[k].tone !== said.failed.tone && said[k].tone !== said.stopped.tone && said[k].tone !== said.succeeded.tone),
        'review 9.3: each floor ticker run end carries its outcome\'s own tone class (RunOutcome.look) — a refusal, a cut reply or a limit never the failure\'s red, a stop and a question never the success\'s line (off the look: ' + JSON.stringify(offLook) + '; got ' + JSON.stringify({ got, endOnly }) + ')');
    }
    // r9.13 THE FLOOR's ERROR BEATS (frontend/app/world.js: the two agent.run.error listeners, sliced; review 9.3 major): keyed on the error event alone,
    //       never its code — a provider safety block (agent.run.error failureCode content_policy_blocked; the run ends refused) ticked "ROOK ▸ RUN FAULT · …"
    //       in red, strobed the desk red and had the agent say "something failed", while COMMS read ■ REFUSED in the warn tone
    {
      const worldSrc = read8('frontend/app/world.js');
      const slice = (head, must) => {
        let at = -1;
        for (let i = worldSrc.indexOf(head); i >= 0; i = worldSrc.indexOf(head, i + 1)) { const end = worldSrc.indexOf('\n    });', i); if (worldSrc.slice(i, end).indexOf(must) >= 0) { at = i; break; } }
        return at < 0 ? '' : worldSrc.slice(at, worldSrc.indexOf('\n    });', at) + '\n    });'.length);
      };
      const tickSrc = slice("U.bus.on('agent.run.error', p => {", 'RUN FAULT'), deskSrc = slice("U.bus.on('agent.run.error', p => {", 'flashDesk(');
      const quipLines = worldSrc.split(/\r?\n/).filter(l => /^\s*const (?:ERROR_LINE|DECLINED_LINE) = \[/.test(l)).map(l => l.trim()).join('\n');
      let onTick = null, onDesk = null; const ticks = [], flashes = [], says = [];
      const bus = set => ({ bus: { on: (n, fn) => { if (n === 'agent.run.error') set(fn); } }, pick: a => a[0] });
      if (tickSrc) new Function('U', 'pushTicker', 'tickerName', 'tickerClip', 'tickerSuit', 'RunOutcome', tickSrc)(bus(fn => { onTick = fn; }), (line, cls) => ticks.push([line, cls]), id => String(id).toUpperCase(), (s, n) => String(s).slice(0, n), () => '', RunOutcome);
      if (deskSrc) new Function('U', 'flashDesk', 'bodyForAgent', 'sayAt', 'performance', 'RunOutcome', quipLines + '\n' + deskSrc)(bus(fn => { onDesk = fn; }), (aid, col) => flashes.push(col), () => ({ say: null }), (b, text) => says.push(text), { now: () => 0 }, RunOutcome);
      const ERRS = { failed: { failureCode: 'rate_limit', message: 'rate limited' }, refused: { failureCode: 'content_policy_blocked', message: 'the provider\'s safety system blocked this request' },
        modelRefusal: { failureCode: 'model_refusal', message: 'the model declined' }, uncoded: { message: 'boom' } };
      const beat = e => { ticks.length = 0; flashes.length = 0; says.length = 0; const p = Object.assign({ agentId: 'rook', runId: 'r' }, e); if (onTick) onTick(p); if (onDesk) onDesk(p);
        const t = ticks[0] || ['(none)', '?']; return { tick: t[0], tone: t[1], flash: flashes[0] || '(none)', said: says[0] || '(none)' }; };
      const got = Object.fromEntries(Object.entries(ERRS).map(([k, e]) => [k, beat(e)]));
      law('the floor ticker\'s error beat', { failed: { word: got.failed.tick, tone: got.failed.tone }, refused: { word: got.refused.tick, tone: got.refused.tone } });
      law('the desk\'s error beat', { failed: { word: got.failed.said, tone: got.failed.flash }, refused: { word: got.refused.said, tone: got.refused.flash } }, { failTone: got.failed.flash });
      const quips = (/const ERROR_LINE = (\[[^\]]*\])/.exec(quipLines) || [])[1];
      const failQuips = quips ? new Function('return ' + quips)() : [];
      A.ok(!!onTick && !!onDesk && /RUN FAULT/.test(got.failed.tick) && got.failed.tone === 'bad' && got.uncoded.tone === 'bad' && failQuips.includes(got.failed.said)
        && ['refused', 'modelRefusal'].every(k => !/FAULT/.test(got[k].tick) && got[k].tone === RunOutcome.look('refused').tone && got[k].flash !== got.failed.flash && !failQuips.includes(got[k].said)),
        'review 9.3: the floor says a refusal it declined — the warn tone, no "RUN FAULT", no red desk strobe, no failure quip — reading the error\'s code, never the error event alone; a failure keeps its fault beat (got ' + JSON.stringify(got) + ')');
    }
    // r9.14 COMMS' WORK-LOG END LINE, LIVE AND AFTER A RELOAD (frontend/app/chat.js: the completed branch's chain with endLogLine, sliced; noteStopReason
    //       and endLogLine, sliced, for the replay; review 9.3 major): every end but done and a question printed "⏹ " + its line in one plain class — a
    //       failure "⏹ it hit an error before it finished" (9.2-1's own sentence), a spend cap, a refusal, a step limit, an empty and a cut reply the
    //       same — and a reload replayed each as "⏹ …": the Stop control's glyph on a failure, told apart by words alone
    {
      const chat = read8('frontend/app/chat.js');
      const Fr = require('../../frontend/app/friendlyerror.js');
      const lineAt = needle => { const a = chat.indexOf(needle); return a < 0 ? '' : chat.slice(a, chat.indexOf('\n', a)); };
      const pre = ['        const chipOc = runOutcome ||', '        const endWord = ', '        const cutShort = finishReason ===', '        const postconditionUnmet = '].map(lineAt);
      const c0 = chat.indexOf("        if (endReason && endReason !== 'done' && endReason !== 'clarifying' && !taskQuestion) {"), c1 = chat.indexOf('        // a CLEAN end that hit an unwired connector mid-run');
      const helper = functionSourceIn(chat, 'endLogLine') || '';
      const env = { unpricedModel: '', unpricedCapTokens: 0, subscriptionModel: '', subscriptionCapTokens: 0, budgetScope: 'run', budgetCapUsd: 1, budgetCapIsBalance: false, budgetProjected: false, budgetPayer: null,
        stopSource: new Map(), runPressedEstop: false, callNames: {}, budgetStopLine: () => 'hit the $1 per-run spend cap', stoppedByLine: () => 'stopped by you', Friendly: Fr,
        breakLive() {}, markStoppedTurn() {}, replyText: 'partial', noteStopReason() {}, thisRunId: 'r1', offerUnpricedDoor() {}, offerBudgetDoor() {}, offerTryAgain() {},
        brief: x => String(x), whoOf: () => 'ROOK', sessionNote: () => '', notedRuns: new Set(), effectVerdict: 'no_observed_effects', RunOutcome };
      const names = Object.keys(env).concat(['runOutcome', 'endReason', 'finishReason', 'opts', 'completionVerdict', 'taskQuestion', 'interrupted', 'ws', 'isActiveWs', 'toolLine', 'StationUI', 'goalStall', 'presenceStoppedBy']);
      const chain = c0 >= 0 && c1 > c0 && pre.every(Boolean) ? new Function(...names, pre.join('\n') + '\n' + helper + '\n' + chat.slice(c0, c1) + '\nreturn goalStall;') : null;
      // what the line shows: its mark (the first glyph) and its class (toolLine: err, ask, warn, or the plain dim line)
      const shown = (t, err, tone) => ({ word: t, tone: String(t).slice(0, 1) + '/' + (err ? 'err' : (tone === 'ask' || tone === 'warn') ? tone : 'plain') });
      const C = { failed: ['failed', 'error', ''], stopped: ['stopped', 'cancelled', ''], cut_short: ['cut_short', 'done', 'length'], out_of_budget: ['out_of_budget', 'budget', ''],
        step_limit: ['step_limit', 'max_iters', ''], empty: ['empty', 'empty', ''], refused: ['refused', 'refusal', ''], endOnly: ['refused', 'error', ''] };
      const live = k => { const c = C[k], out = []; if (chain) chain(...Object.values(env), c[0], c[1], c[2], null, 'incomplete', null, new Set(), { id: 'w' }, () => true, (t, err, tone) => out.push(shown(t, err, tone)), { notify() {} }, null, null); return out[0] || { word: '(none)', tone: '?' }; };
      const said = Object.fromEntries(Object.keys(C).map(k => [k, live(k)]));
      const endOnly = said.endOnly; delete said.endOnly;
      if (chain) law('COMMS\' work-log end line', said, { failTone: said.failed.tone, stopTone: said.stopped.tone });
      // after a reload: noteStopReason keeps the end word on the stopped turn, and renderHistory replays the line through endLogLine
      const nsr = functionSourceIn(chat, 'noteStopReason');
      const replay = (note, word) => {
        const out = [];
        if (!nsr || !helper) return { word: '(no slice)', tone: '?' };
        const ws = { id: 'w', history: [{ role: 'assistant', content: 'partial', stopped: true }] };
        new Function('RunOutcome', 'Workstreams', 'toolLine', nsr + '\n' + helper + '\nreturn { noteStopReason, endLogLine };')(RunOutcome, undefined, (t, err, tone) => out.push(shown(t, err, tone))).noteStopReason(ws, note, '', word);
        const m = ws.history[0];
        new Function('RunOutcome', 'toolLine', helper + '\nreturn endLogLine;')(RunOutcome, (t, err, tone) => out.push(shown(t, err, tone)))(m.stopNote, m.stopWord);
        return out[0] || { word: '(none)', tone: '?' };
      };
      const again = { failed: replay(said.failed.word.slice(2), 'error'), stopped: replay(said.stopped.word.slice(2), 'cancelled'), out_of_budget: replay(said.out_of_budget.word.slice(2), 'budget'), refused: replay(said.refused.word.slice(2), 'refusal') };
      const replaySites = (chat.match(/endLogLine\(m\.stopNote, m\.stopWord\)/g) || []).length;
      const unmarked = (chat.match(/toolLine\('⏹ '/g) || []).length;
      A.ok(!!chain && said.failed.tone === '✕/err' && said.stopped.tone === '⏹/plain' && ['cut_short', 'out_of_budget', 'step_limit', 'empty', 'refused'].every(k => said[k].tone === '⚠/warn')
        && endOnly.tone === said.refused.tone && Object.keys(again).every(k => again[k].tone === said[k].tone && again[k].word === said[k].word) && replaySites === 2 && unmarked === 0,
        'review 9.3: COMMS\' work log marks each end by its outcome — ⏹ a stop\'s alone, ✕ a failure in the failure red, ⚠ a refusal, a limit, an empty or a cut reply in the warn tone — and a reload replays the same mark (got ' + JSON.stringify({ said, endOnly, again, replaySites, unmarked }) + ')');
    }
    // r9.15 THE PHONE's FINISHED WORK AND ITS END TOAST (sidecar/remote/host.js activity(), the real module; relay/app/app.js endLook and the run.ended
    //       toast, sliced; relay/app/app.css's cascade; review 9.3 major): host.js folds a row's outcome into the relay's three states, and the phone read
    //       the state alone — every unfinished outcome (a spend cap, a refusal, a cut reply) the failure red under "Did not finish", the words a failed
    //       run read too ("Did not finish · rate_limit"), and a refusal's safety message toasted red
    {
      const { makeRemoteHost } = require('../../sidecar/remote/host.js');
      const phone = read8('relay/app/app.js'), pcss = read8('relay/app/app.css').replace(/\/\*[\s\S]*?\*\//g, '');
      const END = Object.assign({}, ENDS, { interrupted: { reason: 'interrupted', outcome: 'interrupted' }, endOnly: { reason: 'error', outcome: 'refused', failureCode: 'content_policy_blocked' } });
      const rows = Object.entries(END).map(([k, e], i) => Object.assign({ runId: 'h-' + k, agentId: 'forge', title: k, deliveryText: k === 'succeeded' ? 'Here is the plan' : k === 'asked' ? 'Which file should I edit?' : '',
        startedAt: 10, endedAt: 1000 - i }, e));
      const host = makeRemoteHost({ now: () => 2000, newId: () => 'x', broadcast: () => {}, roster: () => [{ agentId: 'forge', name: 'FORGE' }], liveRuns: () => [],
        transcript: { streams: () => [], history: () => [] }, deskSessions: () => [], runHistory: () => rows });
      let act = {}; try { act = await host.activity({ limit: 30 }); } catch (_) { act = {}; }
      const done = (act && act.done) || [];
      const consts = phone.split(/\r?\n/).filter(l => /^\s*const (?:STATE_TONE|TONES) = \{/.test(l)).map(l => l.trim()).join('\n');
      const fn = functionSourceIn(phone, 'endLook');
      const endLook = fn ? new Function(consts + '\n' + fn + '\nreturn endLook;')() : null;
      // the row as the phone draws it: endLook's line (else the result line) and the `why <tone>` class through app.css (colour + opacity)
      const lookOf = cls => { let col = 'inherit', op = '1'; const RE = /^\.act \.row \.t span\.why\.([\w-]+)\s*\{([^}]*)\}/gm;
        for (let m = RE.exec(pcss); m; m = RE.exec(pcss)) if (m[1] === cls) { const c = /color:\s*([^;]+)/.exec(m[2]), o = /opacity:\s*([^;]+)/.exec(m[2]); if (c) col = c[1].trim(); if (o) op = o[1].trim(); }
        return col + '@' + op; };
      const said = {}, cls = {};
      for (const k of Object.keys(END)) {
        const w = done.find(r => r.runId === 'h-' + k) || {};
        const look = endLook ? endLook(w) : { tone: w.state, line: '' };
        said[k] = { word: look.line || w.result || '(none)', tone: lookOf(look.tone) };
        cls[k] = look.tone;
      }
      const endOnly = said.endOnly; delete said.endOnly;
      law('the phone\'s finished work as app.css draws it', said, { failTone: said.failed.tone, stopTone: said.stopped.tone });
      // a v0.14.x station sends no tone and no outcome: its state keeps the words the phone always read, in the old red for a failure
      const older = st => (endLook ? endLook({ state: st, error: 'rate_limit' }) : {});
      A.eq([older('failed').line, older('failed').tone, older('stopped').line, older('stopped').tone, older('done').line, older('done').tone],
        ['Did not finish · rate_limit', 'bad', 'Stopped', 'stop', '', 'ok'], 'an older station\'s run keeps the phone\'s old words: "Did not finish" in red, "Stopped", and a finished run its result line');
      // the run.ended toast (its own line, sliced) over the station's run.ended: the tone host.js sends, an older station's outcome, none at all
      const tl = (phone.split(/\r?\n/).find(l => /^\s*if \(e\.error\) .*toast\(agentName\(e\.agentId\)/.test(l)) || '').trim();
      const toastOf = e => { let got = '(none)'; if (tl && endLook) new Function('e', 'toast', 'agentName', 'endLook', tl)(e, (m, bad) => { got = bad === 'warn' ? 'warn' : bad ? 'bad' : 'plain'; }, () => 'FORGE', endLook); return got; };
      const ended = (outcome, extra) => Object.assign({ type: 'run.ended', agentId: 'forge', error: 'the provider\'s safety system blocked this request', outcome, tone: RunOutcome.look(outcome).tone }, extra);
      const toasts = { refused: toastOf(ended('refused')), failed: toastOf(ended('failed')), stopped: toastOf(ended('stopped')), out_of_budget: toastOf(ended('out_of_budget')),
        olderRefused: toastOf({ type: 'run.ended', agentId: 'forge', error: 'blocked', outcome: 'refused' }), oldest: toastOf({ type: 'run.ended', agentId: 'forge', error: 'boom' }) };
      // (#205) the phone's run.ended is made in ONE place for a phone run and a desk run it watches: sidecar/remote/run-frames.js endFrame
      const hostSends = /tone: RunOutcome\.look\(oc\)\.tone \}/.test(sidecarRead8('sidecar/remote/run-frames.js')) && /outcome: oc\.outcome, tone: RunOutcome\.look\(oc\)\.tone/.test(sidecarRead8('sidecar/remote/run-frames.js'))
        && /broadcast\(frames\.endFrame\(/.test(sidecarRead8('sidecar/remote/host.js'));
      const offLook = Object.keys(cls).filter(k => k !== 'endOnly' && cls[k] !== RunOutcome.look(k).tone);
      A.ok(!!endLook && done.length === Object.keys(END).length && !offLook.length && cls.endOnly === 'warn' && /^Failed/.test(said.failed.word) && /^Did not finish · hit a spending limit/.test(said.out_of_budget.word)
        && !/^Did not finish/.test(said.failed.word) && toasts.refused === 'warn' && toasts.failed === 'bad' && toasts.stopped === 'plain' && toasts.out_of_budget === 'warn'
        && toasts.olderRefused === 'warn' && toasts.oldest === 'bad' && hostSends,
        'review 9.3: the phone says each finished run in its outcome\'s own words and tone (the station sends RunOutcome.look\'s tone) — a failure "Failed" in red, a spend cap, a refusal or a cut reply "Did not finish" in the warn tone, a stop dim — and toasts a refusal in the warn tone, never the failure red (off the look: ' + JSON.stringify(offLook) + '; got ' + JSON.stringify({ said, cls, endOnly, toasts, hostSends }) + ')');
    }
  }

  // the page's step-test panel parses a reviewer step's verdict with its own pattern: BLOCKED must read as a hold, never flow on
  const panel = fs.readFileSync(path.join(ROOT, 'frontend/app/workflowpanel.js'), 'utf8');
  const vm = /const v = (\/VERDICT:[^\n]*?\/i)\.exec\(t\.output/.exec(panel);
  const verdictRe = vm ? new Function('return ' + vm[1])() : null;
  const got = verdictRe ? verdictRe.exec('Not shippable: it deletes the backup.\n\nVERDICT: BLOCKED') : null;
  A.ok(!!got && /^blocked$/i.test(got[1]), 'the step-test panel reads VERDICT: BLOCKED (the third canonical verdict), never as no verdict');
  A.ok(/A reviewer BLOCKED this: on the line the work would be HELD here/.test(panel), 'a BLOCKED step test says the line would hold the work, never that it flows on');
}

module.exports = { runR8Folds };
