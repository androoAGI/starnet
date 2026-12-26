'use strict';
/* node test/agy-crew.http.test.js — an Antigravity crew member through a REAL sidecar (POST /api/run on provider antigravity),
   driving test/fixtures/fake-agy.js as the user's agy. Zero network, zero model calls.

   Proves on the real run host: the run is handed whole to agy (one ACP prompt, StarNet's loop never runs), its events reach the
   stream in order, the run books $0 as a plan run, agy's permission ask becomes the COMMS approval card and the card's answer
   reaches agy, a Stop cancels agy, the ANTIGRAVITY card's status reads agy's own answers, and agy inherits no station secret. */
const A = require('./_assert.js');
const fs = require('node:fs'), path = require('node:path');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const Reg = require('../frontend/app/provider-registry.js');

const FAKE = path.join(__dirname, 'fixtures', 'fake-agy.js');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function readStream(res, onEvent) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const events = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      const ev = JSON.parse(line);
      events.push(ev);
      if (onEvent) await onEvent(ev);
    }
  }
  return events;
}

(async () => {
  const env = { STARNET_DEFAULT_MODEL: '', SKYNET_DEFAULT_MODEL: '', STARNET_CRON_ENABLED: '0', SKYNET_CRON_ENABLED: '0',
    SKYNET_AUX_BUDGET: '0', SKYNET_SKILL_REVIEW: '0', SKYNET_SKILL_CURATOR: '0', SKYNET_QUEST_REFRESH: '0' };
  for (const profile of Reg.listProviderProfiles({ public: false })) for (const name of [...(profile.keyEnv || []), ...(profile.baseUrlEnv || [])]) {
    env[name] = ''; env['STARNET_' + name] = ''; env['SKYNET_' + name] = '';
  }
  const fx = SidecarFixture.create({ prefix: 'agy-crew-http-', env });
  const argvLog = path.join(fx.workspace, 'agy-argv.log');
  const authState = path.join(fx.workspace, 'fake-agy-state');
  fs.writeFileSync(authState, 'in');
  fx.env.FAKE_AGY_STATE_FILE = authState;
  fx.env.STARNET_AGY_BIN = FAKE;
  fx.env.FAKE_AGY_ARGV_LOG = argvLog;
  fx.env.OPENAI_API_KEY = 'sk-station-held-should-not-reach-agy';
  const preload = path.join(fx.workspace, 'no-network.cjs');
  fs.writeFileSync(preload, "global.fetch = async () => { throw new Error('fixture forbids network: agy runs locally'); };\n");
  fx.env.NODE_OPTIONS = '--require ' + JSON.stringify(preload);
  const starts = () => (fs.existsSync(argvLog) ? fs.readFileSync(argvLog, 'utf8') : '').split('\n').filter(Boolean).map(l => JSON.parse(l));
  const run = (text, extra) => fx.request('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({
    provider: 'antigravity', model: 'gemini-4-neon-high', agentId: 'agent', isTask: true, reflect: false, streamId: 's-agy-1',
    messages: [{ role: 'system', content: 'StarNet persona and tool list that must never reach agy' }, { role: 'user', content: text }] }, extra || {})) });
  try {
    await fx.start();
    // ---- the ANTIGRAVITY card ----
    const st = await fx.json('GET', '/api/auth/antigravity/status');
    A.eq([st.status, st.body.installed, st.body.signedIn, st.body.version], [200, true, true, '1.5.27'], 'status reads agy itself: installed, signed in, its version');
    A.eq(st.body.plan.map(g => g.name), ['Gemini Models', 'Claude and GPT models'], "the plan's quota groups come from agy usage");
    const usage = (await fx.json('GET', '/api/usage/providers')).body.subscriptions;
    const agyWin = usage && usage.antigravity && usage.antigravity.primary;
    A.eq(agyWin && agyWin.windows.map(w => [w.label, w.usedPct]), [['Gemini Models · week', 16], ['Gemini Models · 5-hour', 1], ['Claude and GPT models · week', 10], ['Claude and GPT models · 5-hour', 0]],
      "SETTINGS › USAGE carries agy's own windows, used = 1 - what agy says is left");
    const provider = (await fx.json('GET', '/api/providers')).body.providers.find(p => p.id === 'antigravity');
    A.ok(provider && provider.externalHarness === true, 'the providers list names antigravity an external harness');

    // ---- a plain message ----
    const res = await run('hello agy');
    A.eq(res.status, 200, 'the run is admitted');
    const events = await readStream(res);
    const names = events.map(e => e.name);
    const reply = events.filter(e => e.name === 'agent.token').map(e => e.payload.delta).join('');
    A.ok(/agy heard: hello agy/.test(reply), 'the reply streams from agy: ' + reply);
    A.ok(!/persona|tool list/.test(reply), 'StarNet system text never reached agy');
    const end = events.filter(e => e.name === 'agent.run.end').pop();
    A.eq(end && [end.payload.reason, end.payload.usd], ['done', 0], 'the run ends done at $0');
    A.eq(names.filter(n => n === 'agent.run.start').length, 1, 'one run.start');
    const acp = starts().filter(x => x.argv && x.argv[0] === 'acp');
    A.eq(acp.length, 1, 'one agy process for the conversation');
    A.ok(acp[0].argv.includes('--sandbox') && !acp[0].argv.includes('--dangerously-skip-permissions'), 'a default agent runs agy sandboxed and asking: ' + JSON.stringify(acp[0].argv));
    A.eq(acp[0].secretSeen, [], 'agy inherits no key or token from the station env');

    // ---- the approval card round trip ----
    let prompted = null, runId2 = '';
    const res2 = await run('please use a tool');
    const events2 = await readStream(res2, async ev => {
      if (ev.name === 'agent.run.start' && !runId2) runId2 = ev.payload.runId;
      if (ev.name === 'permission.prompt' && !prompted) {
        prompted = ev.payload;
        await fx.json('POST', '/api/consent', { runId: ev.payload.runId || runId2, promptId: ev.payload.promptId, decision: 'once' });
      }
    });
    A.ok(prompted && /Antigravity wants to: Write hello\.txt/.test(prompted.argsSummary) && /hello\.txt/.test(prompted.argsSummary), 'agy\'s ask becomes the approval card: ' + JSON.stringify(prompted));
    A.ok(prompted && prompted.fresh === true, 'the card is fresh: approve once or deny (agy keeps its own always rules)');
    const tr = events2.find(e => e.name === 'agent.tool_result');
    A.ok(events2.some(e => e.name === 'agent.tool_call' && e.payload.name === 'agy_edit'), 'agy\'s tool shows on the station');
    A.ok(/"permission":"allow-once"/.test(fs.readFileSync(argvLog, 'utf8')), 'the card\'s ONCE reached agy as allow-once');
    A.ok(tr && tr.payload.ok === true, 'the approved agy tool completed');
    A.ok(/Wrote hello\.txt/.test(events2.filter(e => e.name === 'agent.token').map(e => e.payload.delta).join('')), 'agy reports the approved write');

    // ---- Stop ----
    const ac = new AbortController();
    const res3 = await fx.request('/api/run', { method: 'POST', signal: ac.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
      provider: 'antigravity', model: 'gemini-4-neon-high', agentId: 'agent', isTask: true, reflect: false, streamId: 's-agy-2', messages: [{ role: 'user', content: 'wait for the build' }] }) });
    let sawTool = false;
    const p3 = readStream(res3, async ev => { if (ev.name === 'agent.tool_call') sawTool = true; }).catch(() => null);
    for (let i = 0; i < 100 && !sawTool; i++) await delay(50);
    A.ok(sawTool, 'the long agy step showed before the stop');
    ac.abort();
    await p3;
    await delay(1500);
    const cancelled = await fx.json('GET', '/api/runs?limit=5').catch(() => null);
    A.ok(!!cancelled, 'the station still answers after a stopped agy run');

    // ---- unknown model ----
    const res4 = await run('hi', { model: 'not-an-agy-model', streamId: 's-agy-3' });
    const ev4 = await readStream(res4);
    const err4 = ev4.find(e => e.name === 'agent.run.error');
    A.ok(err4 && /does not offer the model/.test(err4.payload.message), 'a model agy does not offer is named, not faked');
    const countAcp = () => starts().filter(x => x.argv && x.argv[0] === 'acp').length;
    const before = countAcp();
    for (const flags of [{ internal: true }, { outputOnly: true }, { agyMeeting: true, internal: true }]) {
      const blocked = await readStream(await run('an automatic title', { ...flags, isTask: false }));
      A.ok(blocked.some(e => e.name === 'agent.run.error' && e.payload.failureCode === 'external_agent_only'), 'model-only requests are explicitly refused');
    }
    A.eq(countAcp(), before, 'no background ACP process started');
    const meeting = { isTask: false, agyMeeting: true };
    const meet = async text => (await readStream(await run(text, meeting))).filter(e => e.name === 'agent.token').map(e => e.payload.delta).join('');
    A.ok((await meet('introduce yourself')).includes('introduce yourself'), 'a visible greeting can complete');
    A.ok((await meet('call crew_list')).includes('no crew server'), 'the interview has no crew link');
    A.ok((await meet('use a tool')).includes('not allowed'), 'setup cannot approve an edit');
    A.ok(starts().filter(x => x.argv && x.argv[0] === 'acp').slice(before).every(x => x.argv.includes('--sandbox')), 'all setup turns are sandboxed');
    // A manual Inbox is data. The saved instructions must travel with it in a single
    // assignment, without a private system prompt or a rewrite of the recorded input.
    const { lineStation, publishFloor } = require('./helpers/saved-floor');
    const worker = {agentId:'triage',name:'Triage',provider:'antigravity',model:'gemini-4-neon-high',system:'Private persona'};
    A.eq((await fx.json('POST','/api/roster',{agents:[worker],updatedAt:Date.now()})).status,200,'set the workflow agent');
    const { plan } = await publishFloor(fx,lineStation({agents:['triage']}),{label:'Antigravity entry'});
    const line = plan.lines[0].lineId, brief = 'Stage 1 of the saved line';
    for (const text of ['Group feedback on ticket T21.', 'hi', brief]) {
      const sample = await fx.json('POST','/api/routing/sample',{line,text});
      A.eq(sample.status,200,'manual Run starts');
      A.ok(sample.body.isTask && sample.body.workitemId,'manual Run reports the assignment on the floor even for a short Inbox');
      const detail = await fx.json('GET','/api/line-jobs/'+sample.body.jobId);
      const job = detail.body.job || detail.body;
      A.eq([job.status,job.text],['delivered',text],'the Inbox text stays intact');
      A.ok(job.output?.includes(text) && job.output.split(brief).length === 2 && !/Private persona|Commander has just/.test(job.output),
        'one saved instruction and the Inbox, with no system text');
    }
    const step = await fx.json('POST','/api/routing/steptest',{line,text:'Use ticket T32.'});
    let session = step.body.session;
    for (let n=0; session?.state==='running' && n<150; n++) {
      await delay(100);
      session = (await fx.json('GET','/api/routing/steptest/'+session.id)).body.session;
    }
    const tested = session?.hops?.[0]?.output;
    A.ok(tested?.includes('Use ticket T32.') && tested.split(brief).length===2,'Build step test includes the correct instruction once');
    // Exercise the real sign-in routes and the provider row. Only the CLI is simulated.
    const auth = (name, verb = 'POST') => fx.json(verb, '/api/auth/antigravity/' + name, verb === 'GET' ? undefined : {}).then(r => r.body);
    const loginStarts = () => starts().filter(s => s.argv && s.argv.includes('--login')).length;
    // 0.17.0, 12-26: the internet dropped while StarNet asked agy, and every message sent until a later check finished was refused.
    // A check that FAILED says nothing about the sign-in: the message goes to agy, which answers or says why it cannot.
    const sendUnsure = async text => { const r = await run(text, { streamId: 's-agy-unsure' }); return r.status === 200 ? readStream(r) : [{ name: 'refused', payload: { message: await r.text() } }]; };
    const saidIn = evs => evs.filter(e => e.name === 'agent.token').map(e => e.payload.delta).join('');
    fs.writeFileSync(authState, 'offline');
    A.eq((await auth('start')).code, 'agy_check_failed', 'no internet: the sign-in check fails');
    const offline = await sendUnsure('sent with no internet'), offErr = offline.find(e => e.name === 'agent.run.error');
    A.eq(offline.filter(e => e.name === 'refused').map(e => e.payload.message), [], 'a failed sign-in check does not refuse the message');
    A.ok(offErr && /could not load its models.*internet connection/.test(offErr.payload.message) && !/does not offer|not signed in/.test(offErr.payload.message), 'agy without internet: the reason is the connection, never the model or the sign-in: ' + (offErr && offErr.payload.message));
    A.eq(offErr && [offErr.payload.failureCode, offErr.payload.transient], ['agy_failed', true], 'nothing was handed over, so a schedule may try again');
    A.eq((await auth('status', 'GET')).signedIn, null, 'the newest check on file is still a failed one');
    fs.writeFileSync(authState, 'in');
    const back = await sendUnsure('sent once the internet is back');
    A.ok(/^agy heard: [\s\S]*sent once the internet is back/.test(saidIn(back)), 'the next message in the same chat is answered at once: ' + JSON.stringify(back.filter(e => /refused|error/.test(e.name))));
    fs.writeFileSync(authState, 'broken');
    A.eq((await auth('start')).code, 'agy_check_failed', 'an unreadable usage check refuses to launch login');
    const row = (await fx.json('GET', '/api/providers')).body.providers.find(p => p.id === 'antigravity');
    A.eq([row.credential.status, row.configured, loginStarts()], ['unavailable', false, 0], 'no false sign-out, readiness or browser launch');
    fs.writeFileSync(authState, 'out');
    A.eq((await auth('status', 'GET')).signedIn, false, 'a retry can recover to confirmed signed out');
    const refused = await run('sent while signed out', { streamId: 's-agy-out' });
    A.eq([refused.status, /Antigravity is not signed in/.test(await refused.text())], [400, true], 'a sign-out agy itself confirmed still refuses, in its own words');
    A.eq((await auth('start')).status, 'pending', 'a real login child starts');
    let result;
    for (let i = 0; i < 60; i++) {
      result = await auth('poll');
      if (result.status !== 'pending') break;
      await delay(100);
    }
    A.eq([result.status, loginStarts()], ['connected', 1], 'one login followed by a confirmed plan');
    A.eq((await auth('status', 'GET')).signedIn, true, 'fresh status after sign-in');
  } finally { await fx.dispose(); }
  A.report('agy-crew.http');
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
