/* UPGRADE GATE scenario: a station that runs on a subscription sign-in, not a metered key.

   The state: the ChatGPT sign-in a station keeps in WORKSPACES/codex/tokens.json, an Overseer on that plan, a routine of
   its own, and the plan's own usage reading (41% of the 5-hour window) as the release recorded it from a real call. After
   the update the station must still be signed in, a watched run must still reach the plan, and the routine must still
   run unattended: a plan well inside its limits is not held, and a sign-in is never held by dollar limits.

   The sign-in itself cannot be made through the real OAuth here: the token file is written before the first boot in the
   shape both releases keep it. Everything else (the crew, the routine, the usage reading) the release writes itself.
   The plan's endpoint is a loopback fake speaking the Responses wire; it is pointed at on every boot, like a shell would. */
'use strict';
const fs = require('fs'), path = require('path'), http = require('http');
const { watchedRun, runNow, fireDigest, IPC } = require('../rig.js');

const MODEL = 'gpt-5.5';
const MARK = { user: 'SUBS-GATE-USER', routine: 'SUBS-GATE-ROUTINE' };
const jwt = 'fixture.' + Buffer.from(JSON.stringify({ exp: 4102444800, 'https://api.openai.com/profile': { email: 'plan@example.test' } })).toString('base64url') + '.fixture';
const sse = parts => parts.map(p => typeof p === 'string' ? p : 'data: ' + JSON.stringify(p)).join('\n\n') + '\n\n';
const USAGE = { input_tokens: 40, input_tokens_details: { cached_tokens: 0 }, output_tokens: 4, output_tokens_details: { reasoning_tokens: 0 } };

function startPlan() {
  const calls = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', d => { raw += d; });
    req.on('end', () => {
      if (req.method !== 'POST') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ models: [{ slug: MODEL, visibility: 'list', priority: 1 }] })); }
      // classified by the call's LAST user turn (the directive it was sent to do), never by context it quotes
      let last = raw;
      try { const turns = (JSON.parse(raw).input || []).filter(m => m && m.role === 'user'); const t = turns[turns.length - 1]; if (t) last = Array.isArray(t.content) ? t.content.map(p => (p && p.text) || '').join('\n') : String(t.content || ''); } catch (_) { /* classify the raw body */ }
      calls.push(last.includes(MARK.routine) ? 'routine' : last.includes(MARK.user) ? 'user' : 'other');
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'x-codex-primary-used-percent': '41', 'x-codex-primary-window-minutes': '300', 'x-codex-primary-reset-at': String(Math.floor((Date.now() + 2 * 3600000) / 1000)) });
      res.end(sse([{ type: 'response.output_text.delta', output_index: 0, delta: 'Hello from the plan.' }, { type: 'response.completed', response: { status: 'completed', usage: USAGE } }, 'data: [DONE]']));
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, calls, base: 'http://127.0.0.1:' + server.address().port,
    close: () => new Promise(c => { server.close(() => c()); if (server.closeAllConnections) server.closeAllConnections(); }) })));
}

// the shell's own word for where the sign-in's endpoint is (its IPC key): given on every boot
async function pointAtPlan(st, ctx) {
  const r = await st.call(IPC, 'POST', '/api/key', { provider: 'codex', key: '', baseUrl: ctx.plan.base + '/codex' });
  if (r.status !== 200) throw new Error('the station did not take the plan\'s loopback endpoint: ' + r.status + ' ' + JSON.stringify(r.body).slice(0, 160));
}
const signedIn = async st => ((await st.call(st.API, 'GET', '/api/auth/codex/status')).body) || {};
const onPlan = { provider: 'codex', model: MODEL, key: '', isTask: false };

module.exports = {
  id: 'subscription-signin',
  title: 'A station on a subscription sign-in',

  async open(ctx) { ctx.plan = await startPlan(); },
  async close(ctx) { if (ctx.plan) await ctx.plan.close(); },

  // no metered key anywhere: the sign-in is the only way this station reaches a model
  env() { return { SKYNET_OPENROUTER_KEY: '', STARNET_OPENROUTER_KEY: '', SKYNET_DEFAULT_MODEL: '', STARNET_DEFAULT_MODEL: '' }; },

  prepare(ctx) {
    fs.mkdirSync(path.join(ctx.sb.ws, 'codex'), { recursive: true });
    fs.writeFileSync(path.join(ctx.sb.ws, 'codex', 'tokens.json'), JSON.stringify({ access_token: jwt, refresh_token: 'fixture', token_type: 'Bearer' }));
  },

  async seed(st, ctx) {
    await pointAtPlan(st, ctx);
    const s = await signedIn(st);
    if (s.connected !== true) throw new Error('the release does not read the sign-in file as signed in: ' + JSON.stringify(s).slice(0, 200));
    const push = await st.viaDesk('POST', '/api/roster', { updatedAt: Date.now(), agents: [{ agentId: 'agent', name: 'Overseer', system: 'You are the Overseer.', model: MODEL, provider: 'codex', approvalMode: 'ask' }] });
    if (push.status !== 200) throw new Error('the release did not save the crew: ' + push.status + ' ' + JSON.stringify(push.body).slice(0, 200));
    let job = null;
    for (let i = 0; i < 20; i++) {
      job = await st.viaDesk('POST', '/api/cron', { name: 'Harbor ledger', prompt: MARK.routine + ' write the morning note', schedule: 'every 6h', agentId: 'agent' });
      if (!(job.status === 500 && /busy/.test(JSON.stringify(job.body)))) break;
      await new Promise(r => setTimeout(r, 100));
    }
    if (job.status !== 200 || !job.body.job) throw new Error('the release did not create the routine: ' + job.status + ' ' + JSON.stringify(job.body).slice(0, 200));
    ctx.state.routineId = job.body.job.id;
    // one real call on the release, so the usage reading on disk is the release's own
    const before = ctx.plan.calls.length;
    const r = await watchedRun(st, { agentId: 'agent', key: 'NONE', text: MARK.user + ' say hello', body: onPlan });
    if (r.status !== 200 || !ctx.plan.calls.slice(before).includes('user')) throw new Error('the release did not reach the plan on a watched run: status ' + r.status + ' ' + String(r.error || '').slice(0, 200));
  },

  async observe(st, ctx) {
    const out = [];
    await pointAtPlan(st, ctx);
    const s = await signedIn(st);
    out.push({ id: 'still-signed-in', says: 'the station is still signed in to the plan', ok: s.connected === true && !s.expired, detail: JSON.stringify(s).slice(0, 160) });

    let before = ctx.plan.calls.length;
    const r = await watchedRun(st, { agentId: 'agent', key: 'NONE', text: MARK.user + ' say hello', body: onPlan });
    out.push({ id: 'watched-run-reaches-plan', says: 'a watched run still reaches the plan', ok: r.status === 200 && ctx.plan.calls.slice(before).includes('user'),
      detail: 'status ' + r.status + '; plan calls: ' + JSON.stringify(ctx.plan.calls.slice(before)) + (r.error ? ' ' + ctx.cut(r.error, 160) : '') });

    before = ctx.plan.calls.length;
    const fire = await runNow(st, ctx.state.routineId);
    const d = fireDigest(fire.events);
    const said = d.errors.map(e => e.message).concat(typeof fire.raw === 'string' && !fire.events.length ? [fire.raw] : []).join(' | ');
    out.push({ id: 'routine-runs-on-plan', says: 'its routine still runs unattended on the plan (not held, not paused by dollar limits)', ok: ctx.plan.calls.slice(before).includes('routine'),
      detail: 'Run Now ' + fire.status + '; plan calls: ' + JSON.stringify(ctx.plan.calls.slice(before)) + (said ? '; said: ' + ctx.cut(said, 200) : '') });
    return out;
  }
};
