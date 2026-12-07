'use strict';
/* node test/cli-usage-routes.e2e.test.js — GET /api/usage/providers on a REAL sidecar (hermetic SidecarFixture: temp
   workspace + profile, no provider call leaves the machine). Locks:
     1. a station no call has run on says nothing: no subscription windows, no rate buckets (the terminal says unknown)
     2. what a provider last said survives a restart: the windows written to WORKSPACES/.usage/subscriptions.json by one
        station are what the next one serves
     3. the route is behind the station's token like every /api read
   Part of test:http. */
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const ENV = { STARNET_REMOTE_RELAY: 'off', SKYNET_REMOTE_RELAY: 'off' };

(async () => {
  const fixture = SidecarFixture.create({ prefix: 'sk-cli-usage-', env: ENV });
  try {
    await fixture.start();
    /* 1 */
    let r = await fixture.json('GET', '/api/usage/providers');
    A.ok(r.status === 200 && r.body && typeof r.body.subscriptions === 'object' && Array.isArray(r.body.rate), 'the route answers its shape: ' + JSON.stringify(r.body));
    A.eq([Object.keys(r.body.subscriptions).length, r.body.rate.length], [0, 0], 'no call yet: nothing said, nothing made up');

    /* 4: the usage calendar (SETTINGS > USAGE) on a station that has run nothing */
    let d = await fixture.json('GET', '/api/usage/days?days=14');
    A.ok(d.status === 200 && d.body.known === true && Array.isArray(d.body.days) && d.body.days.length === 0 && d.body.span === 14 && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(d.body.today), 'usage days: a fresh station answers a known, empty calendar: ' + JSON.stringify(d.body));

    /* 3 */
    const bare = await new Promise(res => {
      const q = http.request({ host: '127.0.0.1', port: fixture.port, path: '/api/usage/providers', method: 'GET', headers: { Origin: 'http://evil.example' } }, rs => { rs.resume(); res(rs.statusCode); });
      q.on('error', () => res(0)); q.end();
    });
    A.ok(bare >= 400, 'without the station\'s token (a foreign page) it is refused: ' + bare);

    /* 2 */
    await fixture.stop();
    const file = path.join(fixture.workspace, '.usage', 'subscriptions.json');
    const said = { 'claude-cli': { primary: { windows: [{ id: 'five_hour', label: '5-hour', usedPct: 12, resetsAt: 1793082000000, status: 'allowed' }], seenAt: 1793081000000 } } };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ v: 1, providers: said }));
    // one booked run in the spend ledger, dated now: the calendar must read the SAME row LIFETIME reads
    fs.appendFileSync(path.join(fixture.workspace, 'ledger.jsonl'), JSON.stringify({ runId: 'run-usage-days', agentId: 'agent', turns: 1, usd: 0.5, tokens: 1200, model: 'test/model', unmetered: false, ts: Date.now() }) + '\n');
    await fixture.start();
    d = await fixture.json('GET', '/api/usage/days');
    const status = await fixture.json('GET', '/api/budget/status');
    A.ok(d.body.known === true && d.body.days.length === 1 && d.body.days[0].day === d.body.today && d.body.days[0].runs === 1 && d.body.days[0].usd === 0.5 && d.body.days[0].tokens === 1200, 'usage days: the booked run is on today: ' + JSON.stringify(d.body.days));
    A.eq([status.body.lifetime, status.body.runs], [0.5, 1], 'usage days and LIFETIME read the same ledger rows');
    r = await fixture.json('GET', '/api/usage/providers');
    A.eq(r.body.subscriptions, said, 'after a restart the station still says what the provider last said');
  } finally {
    await fixture.dispose();
  }
  A.report('cli-usage-routes.e2e.test');
})().catch(e => { console.error(e); process.exit(1); });
