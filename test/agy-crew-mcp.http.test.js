'use strict';
/* node test/agy-crew-mcp.http.test.js — the CREW LINK an Antigravity crew member gets (docs/plans/AGY_CREW.md phase 3),
   through a REAL sidecar: test/fixtures/fake-agy.js starts the stdio MCP server its session/new named (as agy does), and
   that real crew-mcp.js child calls back into the real /agy-crew door. Zero network, zero model calls.

   Proves: agy is handed exactly one StarNet MCP server, carrying no station secret; it offers four tools and never a
   permission answer; each call runs as a StarNet tool of THAT run (a result comes back into agy's reply); the token
   works only while that run is live; the door refuses a page, a GET, a missing or a wrong token. */
const A = require('./_assert.js');
const fs = require('node:fs'), path = require('node:path');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const Reg = require('../frontend/app/provider-registry.js');

const FAKE = path.join(__dirname, 'fixtures', 'fake-agy.js');

async function readStream(res) {
  const text = await res.text();
  return text.split('\n').filter(l => l.trim()).map(l => JSON.parse(l));
}

(async () => {
  const env = { STARNET_DEFAULT_MODEL: '', SKYNET_DEFAULT_MODEL: '', STARNET_CRON_ENABLED: '0', SKYNET_CRON_ENABLED: '0',
    STARNET_CONSENT_TIMEOUT_MS: '1500', SKYNET_CONSENT_TIMEOUT_MS: '1500',
    SKYNET_AUX_BUDGET: '0', SKYNET_SKILL_REVIEW: '0', SKYNET_SKILL_CURATOR: '0', SKYNET_QUEST_REFRESH: '0' };
  for (const profile of Reg.listProviderProfiles({ public: false })) for (const name of [...(profile.keyEnv || []), ...(profile.baseUrlEnv || [])]) {
    env[name] = ''; env['STARNET_' + name] = ''; env['SKYNET_' + name] = '';
  }
  const fx = SidecarFixture.create({ prefix: 'agy-crew-mcp-http-', env });
  const log = path.join(fx.workspace, 'agy-argv.log');
  fx.env.STARNET_AGY_BIN = FAKE;
  fx.env.FAKE_AGY_ARGV_LOG = log;
  const preload = path.join(fx.workspace, 'no-network.cjs');
  fs.writeFileSync(preload, "global.fetch = async () => { throw new Error('fixture forbids network: agy runs locally'); };\n");
  fx.env.NODE_OPTIONS = '--require ' + JSON.stringify(preload);
  const rows = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '').split('\n').filter(Boolean).map(l => JSON.parse(l));
  const run = text => fx.request('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
    provider: 'antigravity', model: 'gemini-4-neon-high', agentId: 'agent', isTask: true, reflect: false, streamId: 's-crew-1', taskKey: 's-crew-1',
    messages: [{ role: 'user', content: text }] }) });
  const replyOf = events => events.filter(e => e.name === 'agent.token').map(e => e.payload.delta).join('');
  const door = (token, opts) => fetch(fx.baseUrl + '/agy-crew', Object.assign({ method: 'POST',
    headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { 'X-StarNet-Crew-Token': token } : {}),
    body: JSON.stringify({ name: 'crew_list', args: {} }) }, opts || {}));
  try {
    await fx.start();
    A.eq((await fx.json('POST', '/api/roster', { agents: [
      { agentId: 'agent', name: 'Sol', role: 'Review my notes', system: 'PRIVATE_DOSSIER', model: 'gemini-4-neon-high', provider: 'antigravity' },
      { agentId: 'worker-local', name: 'River', model: 'model/private-worker', provider: 'openrouter', system: 'PRIVATE_DOSSIER' }
    ] })).status, 200, 'station knows the local crew without a connected page');

    // ---- a crew call inside a live run ----
    const ev1 = await readStream(await run('please call crew_list {"agentId":"worker-local"}'));
    const reply1 = replyOf(ev1);
    A.ok(/crew tools: crew_list,crew_dispatch,crew_message,memory_search /.test(reply1), 'agy sees exactly the four crew tools: ' + reply1);
    A.ok(/crew_list: /.test(reply1) && !/\[error\]/.test(reply1), 'a crew call runs as the station tool (team.config) and its answer reaches agy: ' + reply1);
    A.ok(/worker-local/.test(reply1) && /River/.test(reply1) && !/REFUSED|PRIVATE_DOSSIER|private-worker/.test(reply1),
      'the answer actually names the worker, without its documents or provider configuration: ' + reply1);
    A.ok(!/permissions_respond/.test(reply1), 'never a permission answer');
    const servers = rows().filter(r => r.mcpServers).pop();
    A.eq(servers && servers.mcpServers.map(s => s.name), ['starnet-crew'], 'one StarNet MCP server, the crew link');
    A.eq(servers && servers.mcpServers[0].env, ['STARNET_CREW_URL', 'STARNET_CREW_TOKEN', 'STARNET_CREW_PROFILE'], 'the owner lead gets a bounded station profile');
    const values = servers.mcpServers[0].values;
    A.eq(JSON.parse(values.STARNET_CREW_PROFILE), { name: 'Sol', purpose: 'Review my notes' }, 'only the lead name and purpose enter the crew server');
    A.ok(/^http:\/\/127\.0\.0\.1:\d+\/agy-crew$/.test(values.STARNET_CREW_URL), 'the door is loopback: ' + values.STARNET_CREW_URL);
    A.ok(/^[0-9a-f]{64}$/.test(values.STARNET_CREW_TOKEN) && values.STARNET_CREW_TOKEN !== fx.token, 'its token is its own, never the station key');
    A.ok(ev1.some(e => e.name === 'agent.tool_call' && e.payload.name === 'agy_execute'), 'the crew call shows on the station as agy\'s tool');
    A.ok(!ev1.some(e => e.name === 'permission.prompt'), 'agy\'s own ask for a crew tool is no second card: the StarNet tool\'s own gate decides');
    A.ok(rows().some(r => r.mcpPermission === 'crew_list' && r.chosen === 'allow-once'), 'that ask reached agy as allow-once');

    // a tool outside the four: agy's ask for it is never passed through (and crew-mcp.js would refuse it anyway, agy-p3.test)
    const ev2 = await readStream(await run('please call permissions_respond {"id":"x","decision":"allow"}'));
    A.ok(/permissions_respond: not allowed/.test(replyOf(ev2)), 'agy\'s ask for a tool the link does not offer is never passed through: ' + replyOf(ev2));
    A.ok(!rows().some(r => r.mcpPermission === 'permissions_respond' && r.chosen === 'allow-once'), 'it never reached agy as an allow');

    // ---- the door between runs ----
    const after = await door(values.STARNET_CREW_TOKEN);
    A.eq(after.status, 403, 'the token is dead once the run ended');
    A.ok(/no StarNet run is live/.test((await after.json()).text), 'and says why');
    A.eq((await door('')).status, 403, 'no token: refused');
    A.eq((await door('f'.repeat(64))).status, 403, 'a wrong token: refused');
    A.eq((await door(values.STARNET_CREW_TOKEN, { headers: { 'Content-Type': 'application/json', 'X-StarNet-Crew-Token': values.STARNET_CREW_TOKEN, Origin: fx.baseUrl } })).status, 403, 'a page (Origin) is never let in');
    A.eq((await fetch(fx.baseUrl + '/agy-crew')).status, 405, 'GET is not a crew call');
    A.eq((await door(values.STARNET_CREW_TOKEN, { headers: { 'Content-Type': 'application/json', 'X-StarNet-Crew-Token': values.STARNET_CREW_TOKEN, Host: 'evil.example:80' } })).status, 403, 'a foreign Host never reaches the door');

    // ---- the next run re-arms the same conversation's link, and each call meets THAT run's grants ----
    const ev3 = await readStream(await run('now call memory_search {"query":"deploy"}'));
    const reply3 = replyOf(ev3);
    A.ok(/memory_search: /.test(reply3) && !/no StarNet run is live/.test(reply3), 'the next run of the conversation reaches the station again: ' + reply3);
    A.ok(/notebook\.read/.test(reply3), 'memory_search is the station\'s notebook.read, answered by this run\'s own gate (WITHHELD on a bare station with no memory grant): ' + reply3);
    // a COMMS run (task key) carries no Task Brief: only StarNet's own loop can settle one, so it held agy's dispatch (live 12-15)
    const ev4 = await readStream(await run('then call crew_dispatch {"agentId":"agent","task":"reply PONG"}'));
    const reply4 = replyOf(ev4);
    A.ok(/crew_dispatch: /.test(reply4) && !/Task Brief|brief_proceed/.test(reply4), 'crew_dispatch reaches team.dispatch, never the brief gate: ' + reply4.slice(0, 300));
    A.eq(rows().filter(r => r.argv && r.argv[0] === 'acp').length, 1, 'still one agy for the conversation');
  } catch (e) {
    A.ok(false, 'threw: ' + (e && e.stack || e) + '\n' + fx.output().slice(-3000));
  } finally {
    await fx.dispose();
  }
  A.report('agy-crew-mcp.http');
})();
