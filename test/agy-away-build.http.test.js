'use strict';
/* node test/agy-away-build.http.test.js — an away build on an Antigravity agent, cut off by a dying station (0.17 review), through one
   REAL sidecar and test/fixtures/fake-agy.js, which logs every command it runs. Zero network, zero real model calls.

   The boot sweep freed the build uncounted and the next shift handed Antigravity the same build from the start, so it did its work
   again. Now it is parked with what had already been done, no shift takes it, and the person's own retry is what builds it. */
const A = require('./_assert.js');
const fs = require('node:fs'), path = require('node:path');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const Reg = require('../frontend/app/provider-registry.js');

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const TITLE = 'push the site and send the newsletter';

(async () => {
  const env = {};
  for (const profile of Reg.listProviderProfiles({ public: false })) for (const name of [...(profile.keyEnv || []), ...(profile.baseUrlEnv || [])]) for (const pre of ['', 'STARNET_', 'SKYNET_']) env[pre + name] = '';
  for (const off of ['CRON_ENABLED', 'AUX_BUDGET', 'SKILL_REVIEW', 'SKILL_CURATOR', 'QUEST_REFRESH', 'REFLECT', 'EDGE_TTS']) for (const pre of ['STARNET_', 'SKYNET_']) env[pre + off] = '0';
  const fx = SidecarFixture.create({ prefix: 'agy-away-build-', env });
  const didLog = path.join(fx.workspace, 'agy-did.log');
  Object.assign(fx.env, { STARNET_AGY_BIN: path.join(__dirname, 'fixtures', 'fake-agy.js'), FAKE_AGY_DID_LOG: didLog });
  const ran = () => (fs.existsSync(didLog) ? fs.readFileSync(didLog, 'utf8') : '').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(x => x.ran).length;
  const until = async (test, what) => { for (const end = Date.now() + 20000; Date.now() < end; await delay(50)) { const v = await test(); if (v) return v; } throw new Error('timed out waiting for ' + what); };
  const shift = () => fx.request('/api/workshop/shift', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agentId: 'nova' }) }).then(r => r.text()).catch(() => '');
  const list = async () => (await fx.json('GET', '/api/workshop/backlog?agent=nova')).body.items.map(i => ({ id: i.id, state: i.state, note: i.note || '' }));
  // the page sends its crew at every start
  const crew = () => fx.json('POST', '/api/roster', { agents: [{ agentId: 'agent', name: 'Lead', provider: 'antigravity', model: 'gemini-4-neon-high' }, { agentId: 'nova', name: 'Nova', provider: 'antigravity', model: 'gemini-4-neon-high' }], updatedAt: Date.now() });
  try {
    await fx.start();
    await crew();
    A.eq((await fx.deskJson('POST', '/api/workshop/grant', { agentId: 'nova', on: true })).status, 200, 'fixture: away builds are allowed');
    await fx.json('POST', '/api/workshop/queue', { agentId: 'nova', id: 'b1', title: TITLE });
    const first = shift();
    await until(() => ran() === 2, 'the build to be at work');
    await delay(400);   // the last command's own result is on its way to the journal
    await fx.crash();
    await first;

    await fx.start();
    await crew();
    const [cut] = await until(async () => { const l = await list(); return l[0] && l[0].state !== 'building' ? l : null; }, 'the boot sweep');
    A.eq([cut.state, cut.note], ['parked', 'Interrupted: StarNet stopped while Antigravity was working on this. It was not started again. Antigravity had already done: git push origin main; node send-newsletter.js. Trying again may repeat that.'], 'the cut-off build is parked, with what it had already done');
    const next = await Promise.race([shift(), delay(12000).then(() => 'it is being built again')]);   // a second go would hang like the first
    A.ok(/"reason":"empty-backlog"/.test(next), 'the next shift has nothing to build: ' + next.slice(-300));
    A.eq(ran(), 2, 'and no command ran a second time');
    await fx.restart();
    await crew();
    await delay(1500);
    A.eq((await list())[0], cut, 'another restart changes nothing');

    // the person's own word: retry on the away card (the same id again)
    await fx.json('POST', '/api/workshop/queue', { agentId: 'nova', id: 'b1', title: TITLE });
    A.eq((await list())[0], { id: 'b1', state: 'queued', note: '' }, 'retry puts it back in the list');
    const before = ran(), again = shift();
    await until(() => ran() === before + 2, 'the build the person asked for');
    await fx.crash();
    await again;
  } catch (e) { e.message += '\n' + fx.output().slice(-3000); throw e; }
  finally { await fx.dispose(); }
  A.report('agy-away-build.http');
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
