/* UPGRADE GATE scenario: a station whose crew runs on Claude Code (the user's own `claude` CLI and its sign-in).

   The state: an Overseer and a specialist on the claude-cli provider, each with its own Claude model (the specialist with
   an effort the Commander picked), a routine of the Overseer's, and the sign-in the CLI itself reports. After the update
   the CLI must still read as signed in, each agent must keep its provider, model and picked effort (the update's new
   setup picks change DEFAULT models, never a model a station already chose), a watched run must still start the CLI on
   the agent's own model, and the routine must still run unattended through it.

   The CLI is a fake `claude` (a .cmd shim with cli.js beside it, the layout claude-cli.js runs as `node <cli.js>`): it
   answers `auth status` as signed in to a Max plan and logs every turn it is started for. No network, no model spend. */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { watchedRun, runNow, fireDigest } = require('../rig.js');

const MARK = { user: 'CC-GATE-USER', routine: 'CC-GATE-ROUTINE' };
const LEAD = { agentId: 'agent', name: 'Overseer', system: 'You are the Overseer.', provider: 'claude-cli', model: 'claude-opus-4-6', approvalMode: 'ask' };
const SPEC = { agentId: 'scribe-1', name: 'SCRIBE', system: 'You write things down.', provider: 'claude-cli', model: 'claude-sonnet-4-6', role: 'specialist',
  reasoningEffort: 'high', effortPicked: true, approvalMode: 'ask' };

const FAKE_CLI = `'use strict';
const fs = require('fs');
const args = process.argv.slice(2);
const out = o => process.stdout.write(JSON.stringify(o) + '\\n');
const log = o => { try { fs.appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify(o) + '\\n'); } catch (_) {} };
if (args[0] === 'auth') { out({ loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max' }); process.exit(0); }
const val = f => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };
let stdin = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => { stdin += d; });
process.stdin.on('end', () => {
  const mark = stdin.includes(${JSON.stringify(MARK.routine)}) ? 'routine' : stdin.includes(${JSON.stringify(MARK.user)}) ? 'user' : 'other';
  log({ ev: 'turn', mark, model: val('--model'), effort: val('--effort') });
  const text = 'Hello from Claude Code.';
  out({ type: 'system', subtype: 'init', apiKeySource: 'none', tools: [] });
  out({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } });
  out({ type: 'result', subtype: 'success', is_error: false, result: text, stop_reason: 'end_turn', total_cost_usd: 0,
    usage: { input_tokens: 40, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 4 } });
});
`;

const turns = ctx => fs.readFileSync(ctx.cli.log, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch (_) { return {}; } }).filter(t => t.ev === 'turn');
const storedRoster = ws => (JSON.parse(fs.readFileSync(path.join(ws, 'agent.roster.json'), 'utf8')).agents || []);
const onCli = { provider: 'claude-cli', model: LEAD.model, key: '', isTask: false };

module.exports = {
  id: 'claude-code-station',
  title: 'A station whose crew runs on Claude Code',

  open(ctx) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-upgrade-claude-cli-'));
    const pkg = path.join(root, 'node_modules', '@anthropic-ai', 'claude-code');
    fs.mkdirSync(pkg, { recursive: true });
    fs.writeFileSync(path.join(pkg, 'cli.js'), FAKE_CLI);
    const shim = path.join(root, 'claude.cmd');
    fs.writeFileSync(shim, '@echo off\r\n');   // never executed: claude-cli.js runs the cli.js beside a .cmd shim
    const log = path.join(root, 'turns.log');
    fs.writeFileSync(log, '');
    ctx.cli = { root, shim, log };
  },
  close(ctx) { if (ctx.cli) try { fs.rmSync(ctx.cli.root, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }); } catch (_) { /* scratch */ } },

  // the CLI's sign-in is the only way this station reaches a model; one child per turn so every turn is logged
  env(ctx) {
    return { STARNET_CLAUDE_BIN: ctx.cli.shim, FAKE_CLAUDE_LOG: ctx.cli.log, STARNET_CLAUDE_CLI_PERSIST: '0',
      SKYNET_OPENROUTER_KEY: '', STARNET_OPENROUTER_KEY: '', SKYNET_DEFAULT_MODEL: '', STARNET_DEFAULT_MODEL: '' };
  },

  async seed(st, ctx) {
    const s = ((await st.call(st.API, 'GET', '/api/auth/claude-cli/status')).body) || {};
    if (s.loggedIn !== true) throw new Error('the release does not read the fake CLI as signed in: ' + JSON.stringify(s).slice(0, 200));
    const push = await st.viaDesk('POST', '/api/roster', { updatedAt: Date.now(), agents: [LEAD, SPEC] });
    if (push.status !== 200) throw new Error('the release did not save the crew: ' + push.status + ' ' + JSON.stringify(push.body).slice(0, 200));
    let job = null;
    for (let i = 0; i < 20; i++) {
      job = await st.viaDesk('POST', '/api/cron', { name: 'Morning digest', prompt: MARK.routine + ' write the morning note', schedule: 'every 6h', agentId: 'agent' });
      if (!(job.status === 500 && /busy/.test(JSON.stringify(job.body)))) break;
      await new Promise(r => setTimeout(r, 100));
    }
    if (job.status !== 200 || !job.body.job) throw new Error('the release did not create the routine: ' + job.status + ' ' + JSON.stringify(job.body).slice(0, 200));
    ctx.state.routineId = job.body.job.id;
    const before = turns(ctx).length;
    const r = await watchedRun(st, { agentId: 'agent', key: 'NONE', text: MARK.user + ' say hello', body: onCli });
    if (r.status !== 200 || !turns(ctx).slice(before).some(t => t.mark === 'user')) throw new Error('the release did not start the CLI on a watched run: status ' + r.status + ' ' + String(r.error || '').slice(0, 200));
  },

  async observe(st, ctx) {
    const out = [];
    const s = ((await st.call(st.API, 'GET', '/api/auth/claude-cli/status')).body) || {};
    out.push({ id: 'still-signed-in', says: 'Claude Code still reads as signed in', ok: s.loggedIn === true && s.installed === true, detail: JSON.stringify(s).slice(0, 160) });

    const stored = storedRoster(ctx.sb.ws);
    const changed = [];
    for (const w of [LEAD, SPEC]) {
      const row = stored.find(a => a && a.agentId === w.agentId) || {};
      for (const k of ['provider', 'model', 'reasoningEffort', 'effortPicked']) if (k in w && JSON.stringify(row[k]) !== JSON.stringify(w[k])) changed.push(w.agentId + '.' + k + '=' + JSON.stringify(row[k]));
    }
    out.push({ id: 'crew-keeps-claude-code', says: 'each agent keeps Claude Code, its own model and its picked effort', ok: changed.length === 0, detail: changed.length ? 'changed: ' + changed.join(', ') : 'unchanged' });

    let before = turns(ctx).length;
    const r = await watchedRun(st, { agentId: 'agent', key: 'NONE', text: MARK.user + ' say hello', body: onCli });
    const mine = turns(ctx).slice(before).filter(t => t.mark === 'user');
    out.push({ id: 'watched-run-starts-cli', says: 'a watched run still starts Claude Code on the agent\'s own model', ok: r.status === 200 && mine.length > 0 && mine.every(t => t.model === LEAD.model),
      detail: 'status ' + r.status + '; CLI turns: ' + JSON.stringify(turns(ctx).slice(before)).slice(0, 200) + (r.error ? ' ' + ctx.cut(r.error, 160) : '') });

    before = turns(ctx).length;
    const fire = await runNow(st, ctx.state.routineId);
    const d = fireDigest(fire.events);
    const said = d.errors.map(e => e.message).concat(typeof fire.raw === 'string' && !fire.events.length ? [fire.raw] : []).join(' | ');
    out.push({ id: 'routine-runs-on-cli', says: 'its routine still runs unattended through Claude Code', ok: turns(ctx).slice(before).some(t => t.mark === 'routine'),
      detail: 'Run Now ' + fire.status + '; CLI turns: ' + JSON.stringify(turns(ctx).slice(before)).slice(0, 200) + (said ? '; said: ' + ctx.cut(said, 200) : '') });
    return out;
  }
};
