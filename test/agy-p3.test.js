/* node test/agy-p3.test.js — Antigravity phase 3 (docs/plans/AGY_CREW.md): the crew brain choice's live model list, the
   ANTIGRAVITY card's truth, and the CLI's row. Zero network, zero model calls: agy is a fake host here.

   What it pins: `agy models` is read as agy prints it; the models route shares one answer and never caches a failure;
   readiness reads what agy said (peek), never a guess before the first answer; the card says only agy's own state, offers
   SIGN IN / GET ANTIGRAVITY by that state, and only switches on a live model; the CLI lists it where the app does;
   the crew MCP offers four tools that map to StarNet tools and nothing else; its link's token answers only during its run. */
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

  // A slow status check must not start a browser after cancel, replacement or shutdown.
  {
    const { EventEmitter } = require('node:events');
    let release, usage, child, starts = 0, kills = 0;
    const host = {
      installed: () => true, version: async () => '1.5.31', usage: async () => usage,
      login() { starts++; return (child = new EventEmitter()); }, killTree() { kills++; }
    };
    const auth = makeAgyAuthRoutes({ host, now: () => 100000, respondJson: (_, code, body) => body, failNote() {} });
    const call = key => auth.routes.find(x => (x.exact || x.qsplit).endsWith('/' + key)).h({}, {});
    const signedOut = { signedIn: false, error: 'authentication required' };
    const failure = { signedIn: false, error: 'network down: private diagnostic' };
    const slow = () => { usage = new Promise(resolve => { release = resolve; }); return call('start'); };
    const first = slow();
    await call('cancel'); release(signedOut);
    A.eq([(await first).status, starts], ['error', 0], 'cancel during usage prevents a late browser launch');
    const old = slow(), next = call('start');
    release(signedOut);
    A.eq([(await old).status, (await next).status, starts], ['error', 'pending', 1], 'a retry owns the only login');
    await call('cancel');
    A.eq(kills, 1, 'cancel stops a live login');
    const closing = slow(); auth.shutdown(); release(signedOut);
    A.eq([(await closing).status, starts], ['error', 1], 'shutdown invalidates a pending start');
    usage = failure;
    const failed = await call('start');
    A.eq([failed.status, auth.peek().signedIn, starts], ['error', null, 1], 'a failed probe cannot assert signed out or launch login');
    A.ok(!JSON.stringify(auth.peek()).includes('private diagnostic'), 'no raw diagnostics exposed');
    usage = Promise.reject(new Error('usage failed'));
    A.eq((await auth.status(true)).signedIn, null, 'a rejected probe also clears stale readiness');
    usage = { ok: true, signedIn: false, groups: [] };
    A.eq((await auth.status(true)).signedIn, null, 'a missing plan does not prove sign-out');
    usage = signedOut;
    A.eq((await call('start')).status, 'pending', 'confirmed signed out starts sign-in');
    A.eq((await call('poll')).status, 'pending', 'wait for agy');
    child.emit('exit', 0); usage = failure;
    const unknown = await call('poll');
    A.ok(unknown.status === 'error' && /check/i.test(unknown.error) && !/not signed in/i.test(unknown.error), 'failed post-login check stays unknown');
    usage = signedOut; await call('start'); child.emit('exit', 0);
    usage = { ok: true, signedIn: true, groups: [{ name: 'Test' }] };
    A.eq((await call('poll')).status, 'connected', 'fresh usage confirms sign-in');
    const count = starts;
    A.eq([(await call('start')).status, starts], ['connected', count], 'already connected never launches another login');
    // a run's end takes a reading; the person signs out in a terminal while it is on its way, then presses the card
    const underWay = () => { usage = new Promise(resolve => { release = resolve; }); auth.status(true); };
    const signedIn = usage;
    underWay();
    const pressed = call('start'), before = release; usage = signedOut; before(signedIn);
    A.eq([(await pressed).status, starts], ['pending', count + 1], 'SIGN IN never answers from a reading begun before the press');
    await call('cancel');
    underWay();
    const late = release; usage = signedOut;
    const asked = auth.routes.find(x => x.qsplit === '/api/auth/antigravity/status').h({ url: '/api/auth/antigravity/status?refresh=1' }, {}); late(signedIn);
    A.eq((await asked).signedIn, false, 'nor does Try again');
    auth.shutdown();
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
    A.eq(Card.stat({ credential: { status: 'unverified' } }, true), '● SIGNED IN · LOWEST WINDOW 70% LEFT', 'signed in: a crew brain, and the plan’s tightest window as agy said it');
    statusReply = { installed: true, signedIn: null, error: 'check failed' };
    Card.refresh(true); await new Promise(ok => setImmediate(ok));
    A.ok(/COULDN’T CHECK/.test(Card.stat({ credential: { status: 'unavailable' } }, false)) && /prov-agy-retry/.test(Card.html()), 'an unknown account gets a status retry');
    const buttons = {}, wire = () => Card.wire({ dataset: { provider: 'antigravity' }, querySelector: key => ({
      addEventListener: (_, fn) => { buttons[key] = () => fn({ stopPropagation() {} }); }
    }) }, {});
    const click = key => buttons['[data-act="prov-agy-' + key + '"]']();
    wire(); statusReply = { installed: true, signedIn: false };
    click('retry'); await new Promise(ok => setImmediate(ok));
    A.ok(/prov-agy-signin/.test(Card.html()) && calls.every(c => c[0] === 'GET'), 'retry checks without launching sign-in');
    const replies = [];
    global.Harness.api.post = async url => url.endsWith('cancel') ? { ok: true } : new Promise(resolve => replies.push(resolve));
    wire(); click('signin'); click('cancel'); click('signin');
    await new Promise(ok => setImmediate(ok));
    replies[0]({ ok: true, j: { status: 'connected' } }); await new Promise(ok => setImmediate(ok));
    A.ok(Card.flowing() && !Card._state().flow.timer, 'a late connection cannot complete the new attempt');
    click('cancel'); replies[1]({ ok: true, j: { status: 'pending' } }); await new Promise(ok => setImmediate(ok));
    A.ok(!Card.flowing() && !Card._state().flow.timer && !Card._state().flow.msg, 'cancelled start never resurrects polling or text');
    const notes = [], picks = [];
    let revision = 0;
    const h = { getSelectionRevision: () => revision, getProv: () => 'openrouter', getModel: () => 'other', listModels: async () => [] };
    await Card.select(h, m => picks.push(m), m => notes.push(m));
    A.ok(!picks.length && notes[0].includes('No Antigravity models'), 'a failed discovery leaves the current model alone');
    h.listModels = async () => [{ id: 'agy-first' }];
    await Card.select(h, m => picks.push(m), m => notes.push(m));
    A.eq(picks, ['agy-first'], 'only an offered model reaches the Overseer');
    const late = Card.select(h, m => picks.push(m), m => notes.push(m));
    ++revision;
    await late;
    A.eq(picks, ['agy-first'], 'a stale list cannot override a newer selection, even after switching back');
    const prompts = [], spoken = [];
    await Card.interview({ depth: 'loose', alive: () => true, ask: async (q,i) => i ? 'Release notes' : 'A desktop upgrade',
      send: async text => { prompts.push(text); return { text: 'How can I help?' }; }, say: async text => spoken.push(text) });
    A.ok(prompts.length === 2 && prompts[1].includes('Release notes') && spoken.length === 1, 'the short interview follows the Commander’s replies');
    A.ok(Card.greeting('Nova').includes('Nova'), 'the introduction uses the chosen Overseer name');
    delete global.Harness; delete global.U;
  }

  // ---- Overseer and specialists use the live catalog ----
  {
    const fs = require('fs');
    const dock = fs.readFileSync(require.resolve('../frontend/app/modeldock.js'), 'utf8');
    const stationList = dock.match(/const ids = \['starnet'[^\]]*\];\n    const active = provider\(\);\n    if \(ids\.indexOf\(active\) < 0\) ids\.unshift\(active\);\n    const pending/);
    A.ok(stationList && /antigravity/.test(stationList[0]), 'the COMMS dock includes Antigravity');
    const agentList = dock.match(/const ids = \['starnet'[^\]]*\];\n    const active = provider\(\);\n    if \(ids\.indexOf\(active\) < 0\) ids\.unshift\(active\);\n    const balance/);
    A.ok(agentList && /'antigravity'/.test(agentList[0]), 'the per-agent catalog (RECRUIT, the dossier) lists it');
    A.ok(/p === 'antigravity'\) \{[\s\S]{0,300}\/api\/auth\/antigravity\/models/.test(dock), 'its models are agy’s live list');
    const ui = fs.readFileSync(require.resolve('../frontend/app/stationui.js'), 'utf8');
    A.ok(ui.includes('AgyCard.select(h,') && ui.includes("App.agentConfig.setModel('agent', model, p, null)"), 'Settings sets the Overseer and model together');
    // Health probes replace the cards inside the still-open pane while the catalog is pending.
    const pick = ui.match(/AgyCard\.select\(h,[\s\S]*?, notify\)/)[0];
    for (const event of ['repaint', 'newer pick', 'close']) {
      const body = { isConnected: true }, card = { isConnected: true }, saved = [], notes = [];
      let revision = 0, finish;
      const h = { getProv: () => 'codex', getModel: () => 'old', getSelectionRevision: () => revision,
        listModels: () => new Promise(resolve => { finish = resolve; }) };
      const pending = require('node:vm').runInNewContext(pick, {
        AgyCard: require('../frontend/app/agycard.js'), h, body, card, p: 'antigravity', notify: msg => notes.push(msg),
        App: { agentConfig: { setModel: (...args) => saved.push(args) } }
      });
      card.isConnected = false;
      if (event === 'newer pick') revision++;
      if (event === 'close') body.isConnected = false;
      finish([{ id: 'gemini-4-neon-high' }]);
      await pending;
      A.eq(saved, event === 'repaint' ? [['agent', 'gemini-4-neon-high', 'antigravity', null]] : [], 'pending Settings pick after ' + event);
      A.eq(notes.length, saved.length, 'only confirmed changes are announced after ' + event);
    }
    const html = fs.readFileSync(require.resolve('../frontend/index.html'), 'utf8');
    A.ok(html.includes('data-prov="antigravity"') && html.includes('id="antigravity-block"'), 'Antigravity is available during first run');
  }

  // ---- the crew MCP (sidecar/agy/crew-mcp.js): four tools, each a StarNet tool, nothing else ----
  {
    const M = require('../sidecar/agy/crew-mcp.js');
    A.eq(M.TOOLS.map(t => t.name), ['crew_list', 'crew_dispatch', 'crew_message', 'memory_search'], 'exactly four crew tools');
    A.ok(!M.TOOLS.some(t => /permission|channel|send|setting/i.test(t.name)), 'never a permission answer, a channel send or a setting');
    A.eq(M.toStationCall('crew_list', { x: 1 }), { tool: 'team.config', args: {} }, 'crew_list is team.config, no arguments passed through');
    A.eq(M.toStationCall('crew_dispatch', { agentId: ' eng ', task: 'fix it', context: 'tests in /t' }), { tool: 'team.dispatch', args: { workers: [{ agentId: 'eng', prompt: 'fix it', context: 'tests in /t' }] } }, 'crew_dispatch is a foreground team.dispatch');
    A.eq(M.toStationCall('crew_message', { agentId: 'eng', message: 'heads up' }), { tool: 'team.dispatch', args: { workers: [{ agentId: 'eng', prompt: 'heads up' }], background: true } }, 'crew_message is a background team.dispatch');
    A.eq(M.toStationCall('memory_search', { query: 'deploy' }), { tool: 'notebook.read', args: { query: 'deploy' } }, 'memory_search is notebook.read');
    A.eq(M.toStationCall('crew_dispatch', { agent_id: 'iris', task: 'count' }).args.workers, [{ agentId: 'iris', prompt: 'count' }], 'CLI wire id reaches the named worker');
    A.eq(M.toStationCall('crew_message', { agent_id: 'iris', agentId: 'other', message: 'count' }), null, 'never guess between conflicting ids');
    A.eq(M.toStationCall('crew_dispatch', { task: 'count' }), null, 'a missing id cannot reach an approval card');
    A.eq(M.toStationCall('memory_search', {}), { tool: 'notebook.read', args: {} }, 'no query lists the notebook');
    A.eq(M.toStationCall('permissions_respond', {}), null, 'anything else maps to nothing');
    const calls = [];
    const mcp = M.makeCrewMcp({ call: async (n, a) => { calls.push([n, a]); return n === 'crew_list' ? { text: 'eng · ENGINEER' } : { text: 'WITHHELD', isError: true }; } });
    const init = await mcp.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
    A.eq([init.result.protocolVersion, init.result.serverInfo.name, !!init.result.capabilities.tools], ['2025-03-26', 'starnet-crew', true], 'initialize echoes the client\'s protocol and offers tools');
    A.eq((await mcp.handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).result.tools.length, 4, 'tools/list is the four');
    A.eq((await mcp.handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'crew_list', arguments: {} } })).result, { content: [{ type: 'text', text: 'eng · ENGINEER' }], isError: false }, 'a call returns the station\'s answer');
    A.eq((await mcp.handle({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'memory_search', arguments: { query: 'x' } } })).result.isError, true, 'a refused call is an MCP error result, never a success');
    const unknown = await mcp.handle({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'permissions_respond', arguments: {} } });
    A.ok(unknown.error && /unknown tool/.test(unknown.error.message), 'an unknown tool is refused here');
    A.eq(calls.map(c => c[0]), ['crew_list', 'memory_search'], 'and never forwarded');
    A.eq(await mcp.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null, 'a notification gets no reply');
    // a crewmate's report arrives whole, as every other agent gets it (it was cut at 8,000 characters without a word)
    let report = 'x'.repeat(60000) + ' THE CONCLUSION';
    const long = M.makeCrewMcp({ call: async () => ({ text: report }) });
    const got = async () => (await long.handle({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'crew_dispatch', arguments: { agent_id: 'eng', task: 't' } } })).result.content[0].text;
    A.ok(await got() === report, 'a long report arrives whole');
    report = 'y'.repeat(90000);
    const cut = await got();
    A.ok(cut.startsWith('y'.repeat(80000)) && /CUT HERE by StarNet: these are the first 80000 of 90000 characters\./.test(cut), 'one past what an agent can take says that it was cut');
    const sent = M.toStationCall('crew_dispatch', { agent_id: 'eng', task: 'a'.repeat(20001), context: 'b'.repeat(8001) }).args.workers[0];
    A.ok(/first 20000 of 20001/.test(sent.prompt) && sent.context.length === 8001 && /first 20000 of 20001/.test(M.toStationCall('crew_message', { agent_id: 'eng', message: 'a'.repeat(20001) }).args.workers[0].prompt),
      'a task or message past its limit says so to the crewmate; the context goes on whole, and the hand-off tool says what it cut (orchestration.test)');
    const thrown = M.makeCrewMcp({ call: async () => { throw new Error('boom'); } });
    A.eq((await thrown.handle({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'crew_list' } })).result.isError, true, 'a thrown call is an error result');
  }

  // ---- the crew link (sidecar/agy/crew.js): one token per conversation, live only during its run ----
  {
    const { makeCrewLink } = Crew;
    let n = 0;
    const link = makeCrewLink({ randomToken: () => 'tok' + (++n) + 'x'.repeat(60), port: () => 4321, nodeBin: '/bin/node', script: '/s/crew-mcp.js' });
    const sv = link.servers('a|s1');
    A.eq(sv.length, 1, 'one server');
    A.eq([sv[0].name, sv[0].command, sv[0].args], ['starnet-crew', '/bin/node', ['/s/crew-mcp.js']], 'agy starts crew-mcp.js with the station\'s node');
    A.eq(sv[0].env.map(e => e.name), ['STARNET_CREW_URL', 'STARNET_CREW_TOKEN'], 'only the door and the token');
    A.eq(sv[0].env[0].value, 'http://127.0.0.1:4321/agy-crew', 'the door is loopback');
    A.eq(link.servers('a|s1')[0].env[1].value, sv[0].env[1].value, 'the same conversation keeps its token');
    A.ok(link.servers('a|s2')[0].env[1].value !== sv[0].env[1].value, 'another conversation gets its own');
    const tok = sv[0].env[1].value;
    const fake = (headers, body, method) => {
      const { EventEmitter } = require('events');
      const req = new EventEmitter(); req.url = '/agy-crew'; req.method = method || 'POST'; req.headers = headers; req.setEncoding = () => {};
      const out = { code: 0, body: null };
      const res = { writeHead: c => { out.code = c; }, end: b => { out.body = JSON.parse(b); out.done(); } };
      const done = new Promise(r => { out.done = r; });
      const handled = link.serve(req, res);
      setImmediate(() => { if (body !== undefined) req.emit('data', body); req.emit('end'); });
      return { handled, done: done.then(() => out) };
    };
    let r = fake({ 'x-starnet-crew-token': tok }, JSON.stringify({ name: 'crew_list' }));
    A.eq([r.handled, (await r.done).code], [true, 403], 'before a run: refused');
    const seen = [];
    const disarm = link.arm('a|s1', async (tool, args) => { seen.push([tool, args]); return { text: 'crew: eng' }; });
    r = fake({ 'x-starnet-crew-token': tok }, JSON.stringify({ name: 'crew_list', args: {} }));
    A.eq([(await r.done).code, (await r.done).body], [200, { ok: true, text: 'crew: eng' }], 'during the run: the station tool answers');
    A.eq(seen, [['team.config', {}]], 'as team.config');
    r = fake({ 'x-starnet-crew-token': link.servers('a|s2')[0].env[1].value }, JSON.stringify({ name: 'crew_list' }));
    A.eq((await r.done).code, 403, 'another conversation\'s token does not reach this run');
    r = fake({ 'x-starnet-crew-token': tok, origin: 'http://127.0.0.1:4321' }, JSON.stringify({ name: 'crew_list' }));
    A.eq((await r.done).code, 403, 'a page never gets in, even with the token');
    r = fake({ 'x-starnet-crew-token': tok }, JSON.stringify({ name: 'permissions_respond' }));
    A.eq((await r.done).code, 404, 'an unknown tool is refused at the door too');
    r = fake({ 'x-starnet-crew-token': tok }, 'x'.repeat(70 * 1024));
    A.eq((await r.done).code, 413, 'an oversized body is refused');
    const late = fake({ 'x-starnet-crew-token': tok }, JSON.stringify({ name: 'crew_dispatch', args: { agentId: 'eng', task: 'old' } }));
    disarm();
    const next = new AbortController();
    const off = link.arm('a|s1', async () => { seen.push('new'); return { text: 'new' }; }, next.signal);
    A.eq((await late.done).code, 403, 'a body arriving on the next turn reaches neither turn');
    const interrupted = fake({ 'x-starnet-crew-token': tok }, JSON.stringify({ name: 'crew_list' }));
    next.abort();
    A.eq((await interrupted.done).code, 403, 'a stopped turn cannot finish a late crew call');
    A.eq(seen, [['team.config', {}]], 'only the original valid call reached the station');
    off();
    link.forget('a|s1');
    A.ok(link.servers('a|s1')[0].env[1].value !== tok, 'closing the conversation rotates its token');
    r = fake({ 'x-starnet-crew-token': tok }, JSON.stringify({ name: 'crew_list' }));
    A.eq((await r.done).code, 403, 'after the run: refused again');
    const other = { url: '/api/run', method: 'POST', headers: {} };
    A.eq(link.serve(other, null), false, 'any other path is not the door');
  }

  // ---- the CLI's row ----
  {
    const connect = require('../bin/lib/connect.js');
    const p = connect.find('agy');
    A.eq(p && p.id, 'antigravity', '`agy` finds it');
    A.eq(connect.flowOf('antigravity'), 'agy', 'its own sign-in flow');
    A.eq(connect.brainOf('antigravity'), { id: 'antigravity', flow: 'agy' }, 'terminal setup uses the same agent');
    A.eq(connect.status(p, {}), ['◐ CHECKING ANTIGRAVITY…', 'dim'], 'unread: CHECKING');
    A.eq(connect.status(p, { agy: { installed: true, signedIn: null } })[0], '○ COULDN’T CHECK ANTIGRAVITY', 'inconclusive usage in the terminal');
    A.eq(connect.status(p, { agy: { installed: false } })[0], '○ ANTIGRAVITY NOT INSTALLED', 'not installed');
    A.eq(connect.status(p, { agy: { installed: true, signedIn: true } }), ['● SIGNED IN', 'ok'], 'signed in');
    const { usageLines } = require('../bin/lib/usage.js');
    const lines = usageLines({ facts: { agy: { installed: true, signedIn: true }, configured: new Set() }, providers: [p], now: 2000,
      usage: { subscriptions: { antigravity: { primary: { windows: [{ id: 'g5', label: 'Gemini Models · 5-hour', usedPct: 10, resetsAt: null, minutes: 300 }], seenAt: 1000 } } } } });
    A.ok(lines[0] === 'ANTIGRAVITY · your Google plan' && /Gemini Models · 5-hour/.test(lines[1]), '/usage shows the plan’s windows as agy said them');
  }

  A.report('agy phase 3 (models, card, readiness, CLI)');
})().catch(e => { console.log('FAIL: threw ' + (e && e.stack || e)); process.exit(1); });
