/* node test/questrefresh-station-wire.e2e.test.js — the quest refresh runs on the station's OWN pair (2026-11-22).

   A live station whose Overseer runs on the Claude sign-in skipped every quest refresh for seven weeks:
     - the boot look (3 s after start) asked the Claude sign-in's CACHED liveness before any probe had answered, read
       "not set up", and spent the day's cycle;
     - when the sign-in was known, the model fell to STARNET_DEFAULT_MODEL, which a desktop install never sets:
       "no default model configured", every day, while every agent ran fine on the Overseer's model.
   And the quest log called each of those skips "the cycle did not need to run".

   This boots the REAL sidecar on a FAKE `claude` (signed in, no network, no model spend), with NO default model in the
   environment and — unlike every other fixture — WITHOUT warming the CLI's auth check first. Proves:
     1. the automatic boot look plans on the Overseer's own model (`--model haiku` on the CLI) and mints the quest;
     2. a signed-out CLI is a PAUSE the status route names (`paused`, blocked), never a quiet skip.
   On test/http.list (child-process boots). */
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const A = require('./_assert.js');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const REPLY = [
  'NORTH_STAR: Grow the channel to 10k subs',
  'QUEST: Publish episode 3',
  'DESC: Finish the edit and get episode 3 live.',
  'REWARD: a published episode moving the channel forward',
  'EXECUTION: commander',
  'CONTRACT: attest',
  'WHY: your active goal names publish episode 3 as the next step'
].join('\n');
const FAKE_CLI = `'use strict';
const fs = require('fs');
const args = process.argv.slice(2);
const out = o => process.stdout.write(JSON.stringify(o) + '\\n');
if (args[0] === 'auth') { out(process.env.FAKE_LOGGED_OUT === '1' ? { loggedIn: false } : { loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max' }); process.exit(0); }
const at = args.indexOf('--system-prompt-file');
let system = '';
try { system = at >= 0 ? fs.readFileSync(args[at + 1], 'utf8') : ''; } catch (_) {}
const m = args.indexOf('--model');
let input = '';
process.stdin.on('data', d => { input += d; });
process.stdin.on('end', () => {
  const quest = /quest master/.test(system + input);
  const at2 = (system + input).indexOf("THE COMMANDER'S GOAL");   // the directive may arrive JSON-escaped on stdin: keep a window, not a line
  const said = at2 >= 0 ? [null, (system + input).slice(at2, at2 + 220)] : null;
  fs.appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ quest, model: m >= 0 ? args[m + 1] : null, statedGoal: said ? said[1] : null, turnedDown: (system + input).indexOf('WHAT THE COMMANDER TURNED DOWN') >= 0 }) + '\\n');
  if (!quest && (system + input).indexOf('HOLD THIS RUN OPEN') >= 0) { setInterval(() => {}, 1000); return; }   // a run that never ends: the station is killed under it
  const text = quest ? ${JSON.stringify(REPLY)} : 'nothing durable.';
  out({ type: 'system', subtype: 'init', apiKeySource: 'none', tools: [] });
  out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } });
  out({ type: 'result', subtype: 'success', is_error: false, result: text, stop_reason: 'end_turn', total_cost_usd: 0,
    usage: { input_tokens: 400, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 50 } });
});
`;
const fakeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-qwire-fakeclaude-'));
const pkg = path.join(fakeRoot, 'node_modules', '@anthropic-ai', 'claude-code');
fs.mkdirSync(pkg, { recursive: true });
fs.writeFileSync(path.join(pkg, 'cli.js'), FAKE_CLI);
const shim = path.join(fakeRoot, 'claude.cmd');
fs.writeFileSync(shim, '@echo off\r\n');   // never executed: claude-cli.js runs the cli.js beside a .cmd shim
const logFile = path.join(fakeRoot, 'calls.log');
fs.writeFileSync(logFile, '');
const calls = () => fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
const home = path.join(fakeRoot, 'home');
fs.mkdirSync(home);
// NO SKYNET_/STARNET_DEFAULT_MODEL and no aux model: the only model this station has is the Overseer's roster pin.
const COMMON = { HOME: home, USERPROFILE: home, STARNET_CLAUDE_BIN: shim, FAKE_CLAUDE_LOG: logFile, STARNET_CLAUDE_CLI_PERSIST: '0',
  SKYNET_DEFAULT_MODEL: '', STARNET_DEFAULT_MODEL: '', SKYNET_AUX_MODEL: '', STARNET_AUX_MODEL: '', SKYNET_REFLECT_MODEL: '', STARNET_REFLECT_MODEL: '',
  SKYNET_SKILL_REVIEW: '0', SKYNET_SKILL_CURATOR: '0', SKYNET_THREAD_MINE: '0', SKYNET_SCOUT: '0' };

// found the station through its real door, pin the Overseer to the Claude sign-in, then seed what a due refresh needs and
// boot again: the second boot's 3-second look is the seam under test, with the CLI's auth state still unknown.
async function stationOnClaude(extraEnv, opts) {
  opts = opts || {};
  const f = SidecarFixture.create({ prefix: 'sk-qwire-', env: Object.assign({}, COMMON, extraEnv || {}) });
  await f.start();
  const at = Date.now();
  const founded = await f.json('POST', '/api/save', { schema: 'starnet.save', version: 6, updatedAt: at, _saveRevision: 0, _saveDirty: true, _saveClient: 'qwire-test',
    agent: { id: 'agent', name: 'NOVA', createdAt: at }, agents: [], workstreams: [{ id: 'general', history: [] }], activeId: 'general', generalId: 'general' });
  A.eq(founded.status, 200, 'fixture: the founding station save is accepted');
  A.eq((await f.json('POST', '/api/roster', { updatedAt: Date.now(), agents: [{ agentId: 'agent', name: 'NOVA', provider: 'claude-cli', model: 'haiku' }] })).status, 200, 'fixture: the Overseer runs on the Claude sign-in');
  await f.stop();
  fs.writeFileSync(path.join(f.workspace, '_commander.autonomy.json'), JSON.stringify({ v: 1, posture: { v: 1, initiative: 'propose', reach: 'observe', leashPerDay: 3 }, beliefs: null }));
  fs.writeFileSync(path.join(f.workspace, '_commander.dossier.json'), JSON.stringify({ block: 'COMMANDER DOSSIER\n- Goals: grow the youtube channel to sustainable income' }));
  if (!opts.noArc) fs.writeFileSync(path.join(f.workspace, '_commander.goals.json'), JSON.stringify({ goal: { text: 'Grow the channel to 10k subs', done: 1, total: 4, pct: 25, next: 'publish episode 3' } }));
  for (const name of ['_station.questrefresh.json', '_station.questrefresh.json.bak']) fs.rmSync(path.join(f.workspace, name), { force: true });
  if (opts.refreshState) fs.writeFileSync(path.join(f.workspace, '_station.questrefresh.json'), JSON.stringify({ v: 1, state: opts.refreshState }));
  fs.writeFileSync(logFile, '');
  await f.start();   // deliberately NO auth warm-up: the boot look meets the CLI exactly as a real launch does
  return f;
}
async function firstOutcome(f) {
  let s = null;
  for (const until = Date.now() + 25000; Date.now() < until;) {
    s = await (await f.request('/api/quests/refresh')).json();
    if (s && !s.inFlight && (s.ledger || []).some(e => e.outcome && e.outcome !== 'staged')) return s;
    await sleep(250);
  }
  throw new Error('no refresh outcome: ' + JSON.stringify(s));
}

(async () => {
  // 1. signed-in Claude Overseer, no default model anywhere: the boot look plans on the Overseer's pair and mints
  {
    const f = await stationOnClaude();
    try {
      const s = await firstOutcome(f);
      const reasons = s.ledger.map(e => e.outcome + ': ' + e.reason).join(' | ');
      A.ok(!/not set up|no model|no default model/i.test(reasons), 'the boot look neither reads a cold sign-in as missing nor wants a default model: ' + reasons);
      const q = calls().filter(c => c.quest);
      A.eq(q.length, 1, 'exactly one planning call reached the CLI');
      A.eq(q[0] && q[0].model, 'haiku', 'the refresh planned on the Overseer\'s own model');
      A.ok(s.ledger.some(e => e.outcome === 'minted'), 'the planned quest was minted: ' + reasons);
      A.eq(s.paused, null, 'a running refresh is not paused');
      const quests = await (await f.request('/api/quests')).json();
      A.ok(((quests && quests.quests) || []).some(x => x.title === 'Publish episode 3' && x.status === 'open'), 'the quest is in the ledger the quest log reads');
    } finally { await f.dispose(); }
  }
  // 2. the Claude sign-in is signed out: the refresh is PAUSED, the status route says why, no planning call is made
  {
    const f = await stationOnClaude({ FAKE_LOGGED_OUT: '1' });
    try {
      const s = await firstOutcome(f);
      const last = s.ledger[s.ledger.length - 1];
      A.eq([last.outcome, last.blocked], ['skipped', true], 'a missing sign-in is a blocked skip: ' + JSON.stringify(last));
      A.ok(s.paused && /claude/i.test(s.paused.reason), 'GET /api/quests/refresh names the pause: ' + JSON.stringify(s.paused));
      A.eq(calls().filter(c => c.quest).length, 0, 'and no planning call was made');
    } finally { await f.dispose(); }
  }
  // 3. THE GOAL IN THE COMMANDER'S OWN WORDS (quest plan Phase 2): a station with no goal arc holds a GUESSED goal and the
  //    quests staged behind it. The Commander types their own goal: it is adopted at once, the guess and its staged quests
  //    go, and a refresh starts that plans toward those exact words and mints its quest.
  {
    const now = Date.now();
    const guess = { text: 'Become a full-time streamer', groundedIn: 'inferred from the dossier + recent activity', at: now - 60000, source: 'model', status: 'proposed' };
    const f = await stationOnClaude({}, { noArc: true, refreshState: { v: 1, northStar: null, proposedNorthStar: guess,
      pendingQuests: [{ title: 'Draft a streaming schedule', desc: 'plan', reward: 'a plan', contract: { type: 'attest', key: '' }, steps: [], executionMode: 'commander', whyNow: '', groundedIn: '' }],
      declinedNorthStars: [], lastCycleAt: now, lastMintAt: 0, contextKey: '', ledger: [] } });
    try {
      const before = await (await f.request('/api/quests/refresh')).json();
      A.eq([before.northStarProposed, before.pendingTitles], [true, ['Draft a streaming schedule']], 'the guess and the quest staged behind it are visible before the Commander speaks');
      const r = await f.json('POST', '/api/quests/refresh/goal', { text: 'Grow the channel to 10k subs' });
      A.eq(r.status, 200, 'POST /api/quests/refresh/goal answers 200');
      A.eq(r.body && r.body.northStar && [r.body.northStar.text, r.body.northStar.source, r.body.northStar.status], ['Grow the channel to 10k subs', 'goal', 'adopted'], 'the goal is adopted as the Commander\'s own: ' + JSON.stringify(r.body));
      A.eq(r.body && r.body.started, true, 'and a refresh started at once');
      const s = await firstOutcome(f);
      A.eq([s.northStarProposed, s.pendingQuestCount], [false, 0], 'the guess and its staged quests are gone');
      const q = calls().filter(c => c.quest);
      A.eq(q.length, 1, 'one planning call');
      A.ok(/^THE COMMANDER'S GOAL \(in their own words[^]*Grow the channel to 10k subs/.test((q[0] && q[0].statedGoal) || ''), 'the planner was told the Commander\'s goal in their own words: ' + (q[0] && q[0].statedGoal));
      A.ok(s.ledger.some(e => e.outcome === 'minted'), 'the first quest was minted toward it: ' + JSON.stringify(s.ledger.slice(-2)));
      const bad = await f.json('POST', '/api/quests/refresh/goal', { text: ' x ' });
      A.eq(bad.status, 400, 'a goal of a word or less is refused');
    } finally { await f.dispose(); }
  }
  // 4. HAND TO AN AGENT (quest plan Phase 4): the Commander hands an open outcome quest to the agent. The run carries the
  //    quest id, the sidecar binds the quest to that run, and the finished run's report becomes a PROPOSED completion the
  //    Commander confirms — the agent never closes an outcome quest alone.
  {
    const f = await stationOnClaude();
    try {
      await firstOutcome(f);
      const listed = await (await f.request('/api/quests')).json();
      const q = ((listed && listed.quests) || []).find(x => x.title === 'Publish episode 3' && x.status === 'open');
      A.ok(q && q.id, 'fixture: the boot look minted an open outcome quest to hand over');
      const run = await f.json('POST', '/api/run', { provider: 'claude-cli', model: 'haiku', agentId: 'agent', isTask: true, placed: [], system: 'you are NOVA.',
        messages: [{ role: 'user', content: 'Help me with this quest: Publish episode 3' }], questId: q.id });
      A.eq(run.status, 200, 'the hand-off run is admitted');
      const end = String(run.text || '').trim().split('\n').map(l => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean).findLast(e => e.name === 'agent.run.end');
      A.eq(end && end.payload && end.payload.reason, 'done', 'the hand-off run finished');
      let after = null;
      for (const until = Date.now() + 8000; Date.now() < until;) {
        after = ((await (await f.request('/api/quests')).json()).quests || []).find(x => x.id === q.id);
        if (after && after.attest && !after.runId) break;
        await sleep(150);
      }
      A.eq(after && after.status, 'open', 'the outcome quest is not closed by the agent');
      A.eq(after && after.runId, null, 'the finished run released its binding — the card never says "working" after the run');
      A.ok(after && after.attest && after.attest.confirmed === null && /^Your agent reports: /.test(after.attest.evidence) && end && after.attest.runId === end.payload.runId,
        'the run\'s report waits for the Commander as a proposed completion: ' + JSON.stringify(after && after.attest));
      const bad = await f.json('POST', '/api/run', { provider: 'claude-cli', model: 'haiku', agentId: 'agent', isTask: true, placed: [], system: 'you are NOVA.',
        messages: [{ role: 'user', content: 'Just say hi.' }], questId: '../../etc' });
      A.eq(bad.status, 200, 'a malformed quest id is ignored, never a failed run');
    } finally { await f.dispose(); }
  }
  // 5. WHY THE COMMANDER SAID NO (quest plan Phase 5): a dismissal carries its reason, the quest keeps it, and the next
  //    refresh is told what was turned down and why.
  {
    const f = await stationOnClaude();
    try {
      await firstOutcome(f);
      const q = (((await (await f.request('/api/quests')).json()).quests) || []).find(x => x.title === 'Publish episode 3' && x.status === 'open');
      A.ok(q && q.id, 'fixture: an open quest to turn down');
      const d = await f.json('POST', '/api/quests/dismiss', { id: q.id, reason: 'wrong_direction' });
      A.eq([d.status, d.body && d.body.ok], [200, true], 'the dismissal with a reason is accepted');
      const after = (((await (await f.request('/api/quests')).json()).quests) || []).find(x => x.id === q.id);
      A.eq(after && [after.status, after.dismissReason], ['dismissed', 'wrong_direction'], 'the quest keeps WHY it was dismissed');
      fs.writeFileSync(logFile, '');
      const run = await f.json('POST', '/api/quests/refresh/run', {});
      A.eq(run.body && run.body.started, true, 'a refresh starts');
      for (const until = Date.now() + 20000; Date.now() < until && !calls().some(c => c.quest);) await sleep(200);
      const planned = calls().filter(c => c.quest);
      A.ok(planned.length === 1 && planned[0].turnedDown === true, 'the next refresh is told what was turned down and why: ' + JSON.stringify(planned));
    } finally { await f.dispose(); }
  }
  // 6. A HAND-OFF THAT NEVER STARTS LEAVES NO QUEST "WORKING" (integration audit 11-24). The quest was bound to its run
  //    before the run was admitted, and released only by the run's own teardown: a run refused on the way in (a sign-in
  //    that expired, no credit left, a model that cannot run an agent) kept the binding for good, so the card said the
  //    agent was working on it and HAND TO stayed disabled. Here the agent's model is an image model: refused inside the
  //    run, before any provider request.
  {
    const f = await stationOnClaude();
    try {
      await firstOutcome(f);
      const q = (((await (await f.request('/api/quests')).json()).quests) || []).find(x => x.title === 'Publish episode 3' && x.status === 'open');
      A.ok(q && q.id, 'fixture: an open outcome quest to hand over');
      const run = await f.json('POST', '/api/run', { provider: 'openai', model: 'gpt-image-1', key: 'sk-not-a-real-key-0000000000000000', agentId: 'agent', isTask: true, placed: [], system: 'you are NOVA.',
        messages: [{ role: 'user', content: 'Help me with this quest: Publish episode 3' }], questId: q.id });
      const events = String(run.text || '').trim().split('\n').map(l => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean);
      const end = events.findLast(e => e.name === 'agent.run.end');
      A.ok(end && end.payload && end.payload.reason !== 'done' && events.some(e => e.name === 'agent.run.error' && e.payload && e.payload.failureCode === 'model_unsuitable'),
        'fixture: the hand-off run is refused inside the run, before any provider request: ' + String(run.text || '').slice(0, 300));
      let after = null;
      for (const until = Date.now() + 6000; Date.now() < until;) {
        after = ((await (await f.request('/api/quests')).json()).quests || []).find(x => x.id === q.id);
        if (after && !after.runId && after.stalledReason) break;
        await sleep(150);
      }
      A.eq(after && after.runId, null, 'a refused hand-off releases its binding: the card never says "working" for a run that did not start');
      A.ok(after && after.status === 'open' && after.stalledAt != null && !!after.stalledReason, 'the quest says the hand-off stopped, so HAND TO is offered again: ' + JSON.stringify(after && [after.status, after.stalledReason]));
      A.eq(after && after.attest, null, 'a run that never ran files no report');
    } finally { await f.dispose(); }
  }
  // 7. A STATION KILLED UNDER A HAND-OFF RUN DOES NOT COME BACK WITH THE QUEST STILL "WORKING" (integration audit 11-24).
  //    The recovered run has a new run id and no quest id, so nothing ever matched the old binding again.
  {
    const f = await stationOnClaude();
    try {
      await firstOutcome(f);
      const q = (((await (await f.request('/api/quests')).json()).quests) || []).find(x => x.title === 'Publish episode 3' && x.status === 'open');
      A.ok(q && q.id, 'fixture: an open outcome quest to hand over');
      const held = f.json('POST', '/api/run', { provider: 'claude-cli', model: 'haiku', agentId: 'agent', isTask: true, placed: [], system: 'you are NOVA.',
        messages: [{ role: 'user', content: 'HOLD THIS RUN OPEN. Help me with this quest: Publish episode 3' }], questId: q.id }).catch(() => null);
      let bound = null;
      for (const until = Date.now() + 15000; Date.now() < until;) {
        bound = ((await (await f.request('/api/quests')).json()).quests || []).find(x => x.id === q.id);
        if (bound && bound.runId) break;
        await sleep(150);
      }
      A.ok(bound && bound.runId, 'fixture: the hand-off run is out and the quest is bound to it');
      await sleep(1500);   // the run is inside its model call when the station dies
      await f.crash();
      await held;
      await f.start();
      let after = null;
      for (const until = Date.now() + 15000; Date.now() < until;) {
        after = ((await (await f.request('/api/quests')).json()).quests || []).find(x => x.id === q.id);
        if (after && !after.runId) break;
        await sleep(200);
      }
      A.eq(after && after.runId, null, 'after a crash the quest is no longer bound to the dead run');
      A.eq(after && [after.status, after.stalledReason], ['open', 'interrupted'], 'and it says the hand-off was interrupted, so it can be handed over again');
    } finally { await f.dispose(); }
  }
  fs.rmSync(fakeRoot, { recursive: true, force: true });
  A.report();
})().catch(e => { console.error(e); process.exit(1); });
