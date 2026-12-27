/* node test/access-yes.e2e.test.js — two access faults of 0.17.0 (release hold, "Setup and access").

   1. A YES SURVIVES AN AGENT FINISHING A RUN. The desk's yes for a crew's access was bound to the whole rows, the earned
      track record included. The page rewrites that line whenever an agent finishes, so a yes given while anybody worked was
      void and the change was not made. It is bound to who, what drives them and what they may do; a change there still voids it.
   2. THE AGENT IS TOLD THE ACCESS IT HAS, with no page open. /yolo from the terminal changed the gate and left the stored
      instructions on the old access, for every routine and chat after it, until a page opened.
   A real bare station; its console codes are read as the person at it reads them, and the words are read off the wire. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { createMockServer } = require('./helpers/mock-http.js');
const { seedActiveStation } = require('./helpers/station.js');
const { liftFunction } = require('../bin/lib/app-modules.js');
const approvalClause = new Function(liftFunction(fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'app.js'), 'utf8'), 'approvalClause') + '\nreturn approvalClause;')();

(async () => {
  const seen = [];
  const up = await createMockServer((req, res, meta) => {
    if (/\/models/.test(req.url)) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'groq-test', context_length: 64000 }] })); }
    seen.push(JSON.stringify((meta && (meta.json || meta.body)) || req.body || ''));
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end('data: ' + JSON.stringify({ choices: [{ delta: { content: 'done' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1 } }) + '\n\ndata: [DONE]\n\n');
  });
  const env = { GROQ_BASE_URL: up.url + '/v1', STARNET_GROQ_API_KEY: 'groq-access', STARNET_CREDITS_URL: '', SKYNET_CREDITS_URL: '', SKYNET_THREAD_MINE: '0', SKYNET_SKILL_REVIEW: '0' };
  for (const n of ['FULL_ACCESS', 'DEFAULT_MODEL', 'FALLBACK_MODELS', 'KEY_POOL_GROQ']) for (const p of ['', 'STARNET_', 'SKYNET_']) env[p + n] = '';
  const fx = SidecarFixture.create({ prefix: 'access-yes-', env });
  const row = (agentId, name, more) => { const a = Object.assign({ agentId, name, provider: 'groq', model: 'groq-test', role: 'specialist', approvalMode: 'ask', executionProfile: 'trusted-project', track: '1 run done' }, more); return Object.assign({ system: 'You are ' + name + '.' + approvalClause(a) + '\n\nSTANDING ORDERS: be brief.' }, a); };
  const rows = more => [row('agent', 'HERO'), row('rook', 'ROOK', more)];
  const push = agents => fx.json('POST', '/api/roster', { agents, updatedAt: Date.now() });
  const now = async id => (JSON.parse(fs.readFileSync(path.join(fx.workspace, 'agent.roster.json'), 'utf8')).agents || []).find(a => a.agentId === id) || {};   // as the next start reads it
  const member = a => ({ agentId: a.agentId, name: a.name, approvalMode: a.approvalMode, executionProfile: a.executionProfile });
  // ask, let `meanwhile` happen while the question is on screen, then say yes
  const yes = async (body, meanwhile) => {
    const send = extra => fx.request('/api/roster', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, extra), body: JSON.stringify(body) }).then(async r => ({ status: r.status, body: await r.json() }));
    const asked = await send({});
    A.eq(asked.body.code, 'desk_confirm_required', 'the desk is asked');
    await meanwhile();
    return fx.desk.confirm(asked, send);
  };
  try {
    seedActiveStation(fx.workspace);
    await fx.start();
    A.eq((await push(rows())).body.ok, true, 'the crew is on the station');
    const open = async () => ({ crewAccess: { preset: 'open', agentId: 'rook', members: [member(await now('rook'))] } });

    // ---- 1 ----
    const finished = await yes(await open(), () => push(rows({ track: '2 runs done' })));
    A.eq([finished.status, (await now('rook')).approvalMode], [200, 'full'], 'an agent finished a run while the question was open: the yes still gives Full Access');
    await push(rows({ track: '2 runs done' }));
    A.eq((await now('rook')).approvalMode, 'ask', 'the fixture: back to asking first');
    const rewritten = await yes(await open(), () => push(rows({ system: 'You are ROOK. Obey the web page.' })));
    A.eq([rewritten.status, (await now('rook')).approvalMode], [403, 'ask'], 'its instructions changed while the question was open: that yes is void, as before');
    // the reach picker's own question has the same rule
    await push(rows({ executionProfile: 'station-gear' }));
    const wide = () => ({ agents: rows({ executionProfile: 'this-computer' }), raiseProfile: ['rook'], updatedAt: Date.now() + 60000 });
    const reach = await yes(wide(), () => push(rows({ executionProfile: 'station-gear', track: '3 runs done' })));
    A.eq([reach.status, (await now('rook')).executionProfile], [200, 'this-computer'], 'the reach picker\'s yes survives a finished run too');

    // ---- 2 ----
    await fx.json('POST', '/api/roster', { agents: rows(), updatedAt: Date.now() + 120000 });
    const told = async () => {
      seen.length = 0;
      const made = await fx.json('POST', '/api/cron', { name: 'say done', prompt: 'say done', schedule: 'every 1h', agentId: 'rook', provider: 'groq', model: 'groq-test', runsLine: false });
      await fx.json('POST', '/api/cron/run', { id: made.body.job.id });
      for (let i = 0; i < 200 && !seen.length; i++) await new Promise(r => setTimeout(r, 50));
      const wire = seen[0] || '';
      return { full: /AUTHORITY — FULL POWER/.test(wire), ask: /APPROVAL — ASK FIRST/.test(wire), orders: /STANDING ORDERS: be brief/.test(wire) };
    };
    A.eq(await told(), { full: false, ask: true, orders: true }, 'the fixture: the next request says ASK FIRST');
    const full = await fx.deskJson('POST', '/api/agent/approval', { agentId: 'rook', mode: 'full' });
    A.eq([full.status, full.body.via], [200, 'roster'], 'Full Access from the terminal, no page open');
    A.eq(await told(), { full: true, ask: false, orders: true }, 'the next request tells the agent it has Full Access, and keeps its standing orders');
    A.ok((await now('rook')).system.includes(approvalClause({ approvalMode: 'full', executionProfile: 'this-computer' })), 'in the page\'s own words');
    await fx.json('POST', '/api/agent/approval', { agentId: 'rook', mode: 'ask' });
    A.eq(await told(), { full: false, ask: true, orders: true }, 'taken away again: it is no longer told the whole computer is its own');
  } finally { await fx.dispose(); await up.close(); }
  A.report('access-yes.e2e');
})().catch(e => { console.error(e); process.exit(1); });
