/* node test/browser-signedout-fallback.run.e2e.test.js — two SCHEDULED runs at once, while a third holds the signed-in
   browser, on a seeded real sidecar + mock provider + real headless Chromium (Andrew's ruling 2026-11-30).

   Routine ONE takes the station's signed-in browser profile (no station window is open, so the profile lease goes to its
   own run browser), signs in to a local shop and holds it. Routines TWO and THREE are started at the same time while ONE
   holds it. Before this fix each waited ~8 s, then its browser tool was REFUSED ("in use by another agent run"). Now:
     · each completes: its first browser result says it ran in a fresh signed-out browser;
     · the shop sees it signed out (no cookie crossed), on a temporary profile of its own, removed when the run ends;
     · ONE's browser stays on the durable profile and still signed in.
   What the shop saw comes back through real browser_get_text tool results. */
'use strict';
const A = require('./_assert.js'), fs = require('node:fs'), http = require('node:http'), path = require('node:path');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { userWords } = require('./helpers/host-notes.js');
const { seedActiveStation } = require('./helpers/station.js');
const { _internals: T } = require('../sidecar/tools/builtin/browser.js');
const Orphans = require('../sidecar/tools/builtin/browser-orphans.js');
const MODEL = 'test/browser-signedout';
const SIGNED_IN = 'lasting=1; session=1';
const NOTE = /Signed out: the station's signed-in browser was busy with another run, so this ran in a fresh signed-out browser \(no cookies, no saved sign-ins\)\./;

function reply(res, call) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  const delta = call ? { tool_calls: [{ index: 0, id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } }] } : { content: 'Finished.' };
  res.write('data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n');
  res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: call ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12 } }) + '\n\n');
  res.end('data: [DONE]\n\n');
}

(async () => {
  if (!T.findChrome()) { console.log('browser-signedout-fallback.run.e2e: SKIPPED — no Chromium installed'); return; }
  const faults = [], saw = {}, first = {}, dirs = {};
  let oneHolds; const oneHolding = new Promise(r => { oneHolds = r; });
  let othersDone = 0, releaseOne; const othersFinished = new Promise(r => { releaseOne = r; });
  let fixtureRef = null;
  const provider = http.createServer((req, res) => {
    let raw = '';
    req.on('data', d => { raw += d; });
    req.on('end', async () => {
      if (!req.url.includes('/chat/completions')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ data: [{ id: MODEL, context_length: 100000, supported_parameters: ['tools'], pricing: { prompt: '0', completion: '0' } }] }));
      }
      let who = '';
      try {
        const body = JSON.parse(raw);
        const tagged = /ROUTINE-(ONE|TWO|THREE)/.exec((body.messages || []).filter(m => m.role === 'user').map(m => userWords(m)).join('\n'));
        if (!tagged) return reply(res, null);   // the station's own background model calls are no part of this
        who = tagged[1];
        const offered = new Set((body.tools || []).map(t => t && t.function && t.function.name));
        if (!offered.size) return reply(res, null);   // a toolless pass over the run (no turn of the script)
        const messages = (body.messages || []).filter(m => m.role === 'tool');
        const result = id => messages.find(m => m.tool_call_id === id);
        const call = (id, name, args) => {
          if (!offered.has(name)) throw new Error(who + ': the run was not offered ' + name + ' (offered: ' + Array.from(offered).join(', ').slice(0, 3000) + ')');
          return reply(res, { id, name, args });
        };
        if (offered.has('brief_proceed') && !result('brief')) return call('brief', 'brief_proceed', { objective: 'open the local shop', deliverable: 'what the shop saw', assumptions: ['local fixture'], successCriteria: ['the shop answers'] });
        if (who !== 'ONE') {
          await oneHolding;
          // the FIRST browser call, while ONE holds the signed-in profile: before the fix this one was refused after ~8 s
          if (!result('first')) return call('first', 'browser_get_text', {});
          first[who] = result('first').content;
        }
        if (!result('start')) return call('start', 'shell_exec', { cmd: 'node shop.cjs', background: true });
        const started = /Started background process (\S+)/.exec(result('start').content);
        if (!started) throw new Error('background start failed: ' + result('start').content);
        // the local test browser is deferred behind tool_search: reveal it once
        if (!offered.has('browser_test_navigate') && !result('reveal')) return call('reveal', 'tool_search', { query: 'browser test_navigate local dev server page' });
        const id = started[1], statuses = messages.filter(m => /^status/.test(m.tool_call_id));
        const address = statuses.length && /http:\/\/127\.0\.0\.1:\d+/.exec(statuses.at(-1).content);
        if (!address) {
          if (statuses.length > 20) throw new Error('the shop did not report its address');
          await new Promise(resolve => setTimeout(resolve, 150));
          return call('status' + statuses.length, 'shell_bg_status', { id });
        }
        if (who === 'ONE') {
          if (!result('login')) return call('login', 'browser_test_navigate', { url: address[0] + '/login', serverId: id });
          if (!result('hold')) return call('hold', 'browser_test_navigate', { url: address[0] + '/me', serverId: id });
          if (!result('read')) return call('read', 'browser_get_text', {});
          saw.ONE = result('read').content;
          if (!result('again')) { oneHolds(); await othersFinished; return call('again', 'browser_test_navigate', { url: address[0] + '/me', serverId: id }); }
          if (!result('reread')) return call('reread', 'browser_get_text', {});
          saw.ONE_AFTER = result('reread').content;
        } else {
          if (!result('navigate')) return call('navigate', 'browser_test_navigate', { url: address[0] + '/me', serverId: id });
          if (!result('read')) return call('read', 'browser_get_text', {});
          if (!saw[who]) {
            saw[who] = result('read').content;
            // which browser is it? the profile folder of each Chrome on this machine for this sidecar's runs
            const rows = await Orphans.makeProcessLister({})();
            dirs[who] = rows.filter(r => !/--type=/.test(String(r.cmd))).map(r => (/--user-data-dir=("([^"]+)"|(\S+))/.exec(String(r.cmd)) || [])).map(m => m[2] || m[3]).filter(Boolean)
              .filter(d => /starnet-browser-\d+-/.test(d));
            dirs.durable = Orphans.profileProcesses(rows, path.join(fixtureRef.workspace, '.browser-profile')).filter(p => p.browser).length;
          }
        }
        if (!result('stop')) return call('stop', 'shell_bg_kill', { id });
        if (who !== 'ONE' && ++othersDone === 2) releaseOne();
        return reply(res, null);
      } catch (e) { faults.push(e.message); oneHolds(); if (who && who !== 'ONE' && ++othersDone === 2) releaseOne(); return reply(res, null); }
    });
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + provider.address().port + '/api/v1';
  const fixture = SidecarFixture.create({ prefix: 'starnet-signedout-run-', timeoutMs: 30000, env: {
    SKYNET_OPENROUTER_BASE: base, STARNET_OPENROUTER_BASE: base,
    SKYNET_OPENROUTER_KEY: 'sk-or-v1-signedout-fixture', STARNET_OPENROUTER_KEY: 'sk-or-v1-signedout-fixture',
    SKYNET_DEFAULT_MODEL: MODEL, STARNET_DEFAULT_MODEL: MODEL, SKYNET_DEV: '1',
    SKYNET_FULL_ACCESS: '', STARNET_FULL_ACCESS: '', STARNET_BROWSER_HEADLESS: '1'
  } });
  fixtureRef = fixture;
  const ids = { ONE: 'agent-one', TWO: 'agent-two', THREE: 'agent-three' };
  try {
    seedActiveStation(fixture.workspace);   // a founded station: a routine is routed only on a readable floor
    for (const id of Object.values(ids)) {
      const project = path.join(fixture.workspace, id);
      fs.mkdirSync(project, { recursive: true });
      fs.writeFileSync(path.join(project, 'shop.cjs'), 'const http=require("node:http");const s=http.createServer((q,r)=>{if(q.url==="/login")r.setHeader("Set-Cookie",["session=1; Path=/; HttpOnly","lasting=1; Path=/; Max-Age=31536000; HttpOnly"]);r.setHeader("Content-Type","text/html");r.end("<p>shop saw "+String(q.headers.cookie||"nothing").split("; ").sort().join("; ")+"</p>")});s.listen(0,"127.0.0.1",()=>console.log("http://127.0.0.1:"+s.address().port));');
    }
    await fixture.start();
    const agent = id => ({ agentId: id, name: id, system: 'Use the requested native tools and report only their receipts.', provider: 'openrouter', model: MODEL, approvalMode: 'full', executionProfile: 'trusted-project' });
    const saved = await fixture.deskJson('POST', '/api/roster', { updatedAt: Date.now(), raise: Object.values(ids), raiseProfile: Object.values(ids), agents: Object.values(ids).map(agent) });
    A.eq(saved.status, 200, 'the sidecar accepts the fixture agents');
    A.ok(!(saved.body && (saved.body.clamped || saved.body.profileClamped)), 'the desk confirmed their Full Access (nothing clamped): ' + JSON.stringify(saved.body));
    const jobs = {};
    for (const tag of Object.keys(ids)) {
      const made = await fixture.deskJson('POST', '/api/cron', { name: 'Shop ' + tag, prompt: 'ROUTINE-' + tag + ': open the local shop and read what it saw.', schedule: 'every 1h', agentId: ids[tag], model: MODEL, provider: 'openrouter', unattendedGrants: ['workbench'] });   // the terminal + local test browser, to run the shop
      A.eq(made.status, 200, tag + ': routine created (' + made.text.slice(0, 200) + ')');
      jobs[tag] = made.body && made.body.job;
    }
    const runNow = async tag => {
      const response = await fixture.request('/api/cron/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(180000), body: JSON.stringify({ id: jobs[tag].id }) });
      A.eq(response.status, 200, tag + ': Run Now streams' + (response.status === 200 ? '' : ' (' + (await response.clone().text()).slice(0, 300) + ')'));
      const events = (await response.text()).split('\n').map(line => { try { return JSON.parse(line); } catch (_) { return null; } }).filter(Boolean);
      const end = events.find(e => e.name === 'agent.run.end');
      A.ok(end && end.payload && end.payload.reason === 'done', tag + ': the scheduled run ends done (' + JSON.stringify(end && end.payload && { reason: end.payload.reason, error: end.payload.error }) + ')');
    };
    const one = runNow('ONE');
    await Promise.race([oneHolding, new Promise(r => setTimeout(r, 90000))]);
    await Promise.all([runNow('TWO'), runNow('THREE')]);
    await one;
    A.eq(faults, [], 'the mock provider completed the intended tool sequence');
    A.ok((saw.ONE || '').includes('shop saw ' + SIGNED_IN), 'routine ONE is signed in on the station profile: ' + saw.ONE);
    for (const tag of ['TWO', 'THREE']) {
      A.ok(NOTE.test(first[tag] || ''), tag + ': its first browser result says it ran signed out: ' + String(first[tag]).slice(-240));
      A.ok((saw[tag] || '').includes('shop saw nothing'), tag + ': the shop saw it signed out, no cookie crossed: ' + saw[tag]);
    }
    A.eq(dirs.durable, 1, 'one Chrome (ONE\'s) was on the durable profile while TWO and THREE browsed');
    const temp = Array.from(new Set([].concat(dirs.TWO || [], dirs.THREE || [])));
    A.ok(temp.length >= 2, 'TWO and THREE each had a Chrome on a temporary profile of its own: ' + JSON.stringify(temp));
    await new Promise(r => setTimeout(r, 1500));
    A.eq(temp.filter(d => fs.existsSync(d)), [], 'every temporary profile is gone once the runs ended');
    A.ok((saw.ONE_AFTER || '').includes('shop saw ' + SIGNED_IN), 'routine ONE is still signed in, on the same browser, after both: ' + saw.ONE_AFTER);
  } finally {
    await fixture.dispose().catch(() => {});
    // a shop's output file can still be closing when the fixture removes the folder (Windows): try again for a moment
    try { fs.rmSync(fixture.workspace, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (_) {}
    provider.closeAllConnections(); provider.close();
  }
  A.report('browser-signedout-fallback.run.e2e');
  process.exit(process.exitCode || 0);
})().catch(e => { console.log('FAIL: browser-signedout-fallback.run.e2e threw - ' + (e && e.stack || e)); process.exit(1); });
