/* node test/agy-p3.test.js — Antigravity phase 3 (docs/plans/AGY_CREW.md): the crew brain choice's live model list, the
   ANTIGRAVITY card's truth, and the CLI's row. Zero network, zero model calls: agy is a fake host here.

   What it pins: `agy models` is read as agy prints it; the models route shares one answer and never caches a failure;
   readiness reads what agy said (peek), never a guess before the first answer; the card says only agy's own state, offers
   SIGN IN / GET ANTIGRAVITY by that state, and never switches the station's brain; the CLI lists it where the app does. */
'use strict';
const A = require('./_assert.js');
const { parseModels } = require('../sidecar/agy/host.js');
const { makeAgyAuthRoutes } = require('../sidecar/routes/agy-auth.js');
const Crew = require('../sidecar/agy/crew.js');

(async () => {
  // ---- `agy models` as agy 1.5.28 prints it ----
  {
    const out = 'Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\r\nclaude-opus-5-5-high\tClaude Opus 5.5 (High)\n\nnot a row\ngemini-4-neon-high\tDuplicate\n';
    A.eq(parseModels(out), [{ id: 'gemini-4-neon-high', name: 'Gemini 4 Neon (High)' }, { id: 'claude-opus-5-5-high', name: 'Claude Opus 5.5 (High)' }],
      'one { id, name } per tab-separated row, the fetch line and stray text skipped, an id listed once');
    A.eq(parseModels(''), [], 'no output is no models, never a guess');
  }

  // ---- the models route and peek(), over a fake host ----
  {
    let t = 1000, modelCalls = 0, usageCalls = 0, failModels = true;
    const host = {
      installed: () => true, version: async () => '1.5.31',
      usage: async () => { usageCalls++; return { ok: true, signedIn: true, groups: [{ name: 'Gemini Models', buckets: [{ id: 'g5', window: 'five_hour', remaining: 0.7 }] }] }; },
      models: async () => { modelCalls++; return failModels ? { ok: false, models: [], error: 'agy models gave no list' } : { ok: true, models: [{ id: 'gemini-4-neon-high', name: 'Gemini 4 Neon (High)' }] }; },
      killTree() {}, login() { throw new Error('no'); }
    };
    const seen = [];
    const r = makeAgyAuthRoutes({ host, now: () => t, respondJson: (res, code, body) => res.push([code, body]), failNote: () => {}, onUsage: g => seen.push(g) });
    const route = path => r.routes.find(x => (x.exact || x.qsplit) === path);
    A.ok(!!route('/api/auth/antigravity/models') && route('/api/auth/antigravity/models').m === 'GET', 'GET /api/auth/antigravity/models is a route');
    let res = []; await route('/api/auth/antigravity/models').h({}, res);
    A.eq(res[0][0], 200, '200-always');
    A.eq(res[0][1].source, 'none', 'a failed list says so');
    A.ok(/no list/.test(res[0][1].error), 'and why');
    failModels = false;
    res = []; await route('/api/auth/antigravity/models').h({}, res);
    A.eq([res[0][1].source, res[0][1].models.length, modelCalls], ['agy', 1, 2], 'a failure is never cached: the next ask asks agy again');
    res = []; await route('/api/auth/antigravity/models').h({}, res);
    A.eq(modelCalls, 2, 'a good list is shared for five minutes');
    t += 5 * 60 * 1000 + 1;
    res = []; await route('/api/auth/antigravity/models').h({}, res);
    A.eq(modelCalls, 3, 'and asked again after');

    A.eq(r.peek(), null, 'peek before any answer is null (readiness says CHECKING, never ready or not)');
    await r.status(true);
    const p = r.peek();
    A.eq([p.installed, p.signedIn, p.version], [true, true, '1.5.31'], 'peek is the last status answer, as agy gave it');
    A.eq(seen.length, 1, 'a signed-in answer feeds SETTINGS › USAGE');
    const before = usageCalls;
    r.peek(); await new Promise(ok => setImmediate(ok));
    A.eq(usageCalls, before, 'a fresh answer is not asked again');
    t += 31 * 1000; r.peek(); await new Promise(ok => setTimeout(ok, 5));
    A.eq(usageCalls, before + 1, 'a stale one starts a fresh read in the background');
  }

  // ---- crew.peekLatest: no boot-order hazard ----
  {
    A.eq(typeof Crew.peekLatest, 'function', 'crew.js exports peekLatest');
  }

  // ---- the ANTIGRAVITY card (frontend/app/agycard.js) ----
  {
    const calls = [];
    let statusReply = { installed: true, version: '1.5.31', signedIn: false, plan: [] };
    global.U = require('../frontend/js/util.js');
    global.Harness = {
      api: {
        get: async p => { calls.push(['GET', p]); return statusReply; },
        post: async (p) => { calls.push(['POST', p]); return { ok: true, status: 200, j: p.endsWith('start') ? { status: 'pending' } : { status: 'pending' } }; },
        why: () => ''
      },
      refreshProviderReadiness: async () => {}
    };
    delete require.cache[require.resolve('../frontend/app/agycard.js')];
    const Card = require('../frontend/app/agycard.js');
    A.eq(Card.html(), '', 'nothing is drawn before agy has answered');
    A.eq(Card.stat({ credential: { status: 'unknown' } }, false), '◐ CHECKING ANTIGRAVITY…', 'an unanswered read says CHECKING');
    let painted = 0;
    Card.refresh(false, () => { painted++; });
    await new Promise(ok => setTimeout(ok, 5));
    A.eq(calls[0], ['GET', '/api/auth/antigravity/status'], 'the card asks the station what agy said');
    A.eq(painted, 1, 'and repaints when it lands');
    A.ok(/data-act="prov-agy-signin"/.test(Card.html()) && /SIGN IN/.test(Card.html()), 'installed and signed out: SIGN IN');
    A.eq(Card.stat({ credential: { status: 'missing' }, reason: 'Antigravity is not signed in' }, false), 'ANTIGRAVITY IS NOT SIGNED IN', 'signed out: the station’s own reason');
    statusReply = { installed: false, signedIn: false, plan: [] };
    Card.refresh(true); await new Promise(ok => setTimeout(ok, 5));
    A.ok(/data-act="prov-agy-install"/.test(Card.html()) && !/prov-agy-signin/.test(Card.html()), 'not installed: GET ANTIGRAVITY, never a sign-in that cannot run');
    statusReply = { installed: true, signedIn: true, plan: [{ name: 'Gemini Models', buckets: [{ remaining: 0.7 }, { remaining: 1 }] }, { name: 'Claude and GPT models', buckets: [{ remaining: 0.95 }] }] };
    Card.refresh(true); await new Promise(ok => setTimeout(ok, 5));
    A.eq(Card.html(), '', 'signed in: no button');
    A.eq(Card.stat({ credential: { status: 'unverified' } }, true), '● SIGNED IN · A CREW BRAIN · PLAN 70% LEFT', 'signed in: a crew brain, and the plan’s tightest window as agy said it');
    const notes = [];
    Card.explainSelect((m, k) => notes.push([m, k]));
    A.ok(/crew member’s brain, never the station’s/.test(notes[0][0]) && notes[0][1] === 'warn', 'a card click explains where it is picked instead');
    delete global.Harness; delete global.U;
  }

  // ---- the station never offers it as ITS brain; the agent pickers do ----
  {
    const fs = require('fs');
    const dock = fs.readFileSync(require.resolve('../frontend/app/modeldock.js'), 'utf8');
    const stationList = dock.match(/const ids = \['starnet'[^\]]*\];\n    const active = provider\(\);\n    if \(ids\.indexOf\(active\) < 0\) ids\.unshift\(active\);\n    const pending/);
    A.ok(stationList && !/antigravity/.test(stationList[0]), 'the COMMS dock (the station’s provider) never lists ANTIGRAVITY');
    const agentList = dock.match(/const ids = \['starnet'[^\]]*\];\n    const active = provider\(\);\n    if \(ids\.indexOf\(active\) < 0\) ids\.unshift\(active\);\n    const balance/);
    A.ok(agentList && /'antigravity'/.test(agentList[0]), 'the per-agent catalog (RECRUIT, the dossier) lists it');
    A.ok(/p === 'antigravity'\) \{[\s\S]{0,300}\/api\/auth\/antigravity\/models/.test(dock), 'its models are agy’s live list');
    const ui = fs.readFileSync(require.resolve('../frontend/app/stationui.js'), 'utf8');
    A.ok(/if \(p === 'antigravity' && typeof AgyCard !== 'undefined'\) \{ AgyCard\.explainSelect\(notify\); sfx\('click'\); return; \}/.test(ui), 'a click on its Settings card never switches the station');
  }

  // ---- the CLI's row ----
  {
    const connect = require('../bin/lib/connect.js');
    const p = connect.find('agy');
    A.eq(p && p.id, 'antigravity', '`agy` finds it');
    A.eq(connect.flowOf('antigravity'), 'agy', 'its own sign-in flow');
    A.eq(connect.brainOf('antigravity'), null, 'never the station’s brain');
    A.eq(connect.status(p, {}), ['◐ CHECKING ANTIGRAVITY…', 'dim'], 'unread: CHECKING');
    A.eq(connect.status(p, { agy: { installed: false } })[0], '○ ANTIGRAVITY NOT INSTALLED', 'not installed');
    A.eq(connect.status(p, { agy: { installed: true, signedIn: true } }), ['● SIGNED IN · A CREW BRAIN', 'ok'], 'signed in');
    const { usageLines } = require('../bin/lib/usage.js');
    const lines = usageLines({ facts: { agy: { installed: true, signedIn: true }, configured: new Set() }, providers: [p], now: 2000,
      usage: { subscriptions: { antigravity: { primary: { windows: [{ id: 'g5', label: 'Gemini Models · 5-hour', usedPct: 10, resetsAt: null, minutes: 300 }], seenAt: 1000 } } } } });
    A.ok(lines[0] === 'ANTIGRAVITY · your Google plan' && /Gemini Models · 5-hour/.test(lines[1]), '/usage shows the plan’s windows as agy said them');
  }

  A.report('agy phase 3 (models, card, readiness, CLI)');
})().catch(e => { console.log('FAIL: threw ' + (e && e.stack || e)); process.exit(1); });
