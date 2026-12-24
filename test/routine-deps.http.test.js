/* node test/routine-deps.http.test.js — A DELETED UPSTREAM ROUTINE CAN BE LET GO OF (routine-deps, 2026-11-30, a customer email).
   A routine B reading A's results (contextFrom) kept A's id after A was deleted, and every fire of B then failed ("upstream
   routine A does not exist"). Clearing it was impossible: the panel's EDIT could not reach contextFrom, POST /api/cron/update
   re-checked EVERY ref it was sent (so a list still holding the stale one was a 400), and a delete marked A's name declined,
   so making a replacement under the same name from the panel was refused too. Boots a real sidecar on an isolated workspace
   (no key, no model call) and drives it over real sockets:
     - deleting A answers with the routines that still read from it, by name (nothing is changed on them)
     - B {contextFrom:[C]} while B holds [A, C]: 200, and B keeps its unattended grant with no desk question (removing an
       upstream only takes input away); the edit survives a restart with its grant (the authority seal holds)
     - naming a routine that does not exist is still refused; ADDING a real upstream still drops the grant (unless the desk
       keeps it), as every other change to what a granted routine runs does
     - the Commander's own create (POST /api/cron) of A's deleted name makes it; the agent's routine.create keeps the refusal
   Run via `npm run test:http`. */
'use strict';
const A = require('./_assert.js');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { bootToken } = require('./_httpToken.js');
const { allocatePort, BIND_REFUSED } = require('./helpers/ports.js');
const { seedActiveStation } = require('./helpers/station.js');
const { readSidecarSource } = require('./helpers/source.js');
const desk = require('./helpers/desk-code.js').makeDeskCodeReader();

const HOST = '127.0.0.1';
const INDEX = path.resolve(__dirname, '..', 'sidecar', 'index.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));

function boot(port, ws, attemptsLeft) {
  return new Promise((resolve, reject) => {
    // the OS data roots point into the scratch dir: a booted test station must never find the real one
    const os_ = path.join(ws, '_os');
    const env = Object.assign({}, process.env, {
      SKYNET_PORT: String(port), SKYNET_WORKSPACES: ws, SKYNET_DEV: '1',
      HOME: path.join(os_, 'Home'), USERPROFILE: path.join(os_, 'Home'), LOCALAPPDATA: path.join(os_, 'Local'),
      APPDATA: path.join(os_, 'Roaming'), XDG_DATA_HOME: path.join(os_, 'Xdg')
    });
    delete env.ANTHROPIC_BASE_URL;
    for (const k of ['HOME', 'LOCALAPPDATA', 'APPDATA', 'XDG_DATA_HOME']) fs.mkdirSync(env[k], { recursive: true });
    const child = spawn(process.execPath, [INDEX], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', settled = false;
    const onData = d => {
      out += d.toString();
      if (!settled && out.indexOf('http://' + HOST + ':' + port) >= 0) { settled = true; resolve({ child, port }); }
      if (!settled && BIND_REFUSED.test(out)) {
        settled = true; try { child.kill(); } catch (_) {}
        if (attemptsLeft > 0) resolve(allocatePort().then(next => boot(next, ws, attemptsLeft - 1)));
        else reject(new Error('no free port'));
      }
    };
    child.stdout.on('data', onData); child.stderr.on('data', onData);
    child.stderr.on('data', d => desk.feed(d));
    child.on('error', e => { if (!settled) { settled = true; reject(e); } });
    child.on('close', code => { if (!settled) { settled = true; reject(new Error('sidecar exited before it was up (' + code + '):\n' + out)); } });
    setTimeout(() => { if (!settled) { settled = true; try { child.kill(); } catch (_) {} reject(new Error('boot timeout; output:\n' + out)); } }, 30000).unref();
  });
}

(async () => {
  // the agent path is not reachable without a model: its gate is read where it lives (createRoutine, routine.create's host dep)
  {
    const IDX = readSidecarSource();
    const at = IDX.indexOf('    createRoutine: async (spec) => {');
    const body = at > 0 ? IDX.slice(at, IDX.indexOf('\n    },', at)) : '';
    A.ok(/const gate = mintGate\(spec\.agentId, spec\.name, \{ schedule, prompt: spec\.prompt, origin: spec\.origin \}\);/.test(body) && /if \(gate\.reason === 'declined'\) return \{ _declined: true, name: spec\.name \};/.test(body),
      'the agent\'s routine.create still refuses a name the Commander deleted');
    A.ok(!/commander/.test(body), 'and nothing on the agent path can claim to be the Commander');
    const spec = A.fnBody(IDX, 'async function createCronJobFromSpec(');
    A.ok(/if \(gate\.reason === 'declined' && !\(opts && opts\.commander === true\)\)/.test(spec), 'a shared create refuses a deleted name unless the Commander\'s own route asked');
    const route = A.fnBody(IDX, 'function handleCronCreate(');
    A.ok(/createCronJobFromSpec\(body, \{ grantsConfirmed: grants\.length > 0, scriptDigest, grantDrive, commander: true \}\)/.test(route), 'POST /api/cron is the Commander\'s create');
    A.eq((IDX.match(/commander: true \}/g) || []).length, 1, 'and it is the only caller that says so');
  }

  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'sk-routine-deps-'));
  seedActiveStation(ws);
  let booted = await boot(await allocatePort(), ws, 20);
  let child = booted.child, port = booted.port;
  const B = () => 'http://' + HOST + ':' + port;
  let apiToken = await bootToken(B(), B());
  // extra (even {}) = answer as the station answered, never auto-confirm at the desk
  const j = async (m, p, body, extra) => {
    const headers = Object.assign({ 'Content-Type': 'application/json', 'X-StarNet-Token': apiToken }, extra || {});
    const r = await fetch(B() + p, { method: m, headers, body: body ? JSON.stringify(body) : undefined });
    const t = await r.text(); let v; try { v = JSON.parse(t); } catch (_) { v = t; }
    const res = { status: r.status, body: v };
    return extra ? res : desk.confirm(res, h => j(m, p, body, h));
  };
  const jobOf = async id => ((await j('GET', '/api/cron', null, {})).body.jobs || []).find(x => x.id === id);

  try {
    const mk = async (name, extra) => {
      const r = await j('POST', '/api/cron', Object.assign({ name, prompt: 'summarize ' + name, schedule: 'every 1h', agentId: 'cron_brief' }, extra || {}));
      A.eq(r.status, 200, 'made ' + name + ': ' + JSON.stringify(r.body).slice(0, 200));
      return r.body.job;
    };
    const upA = await mk('Feed reader');
    const upC = await mk('Market notes');
    const upD = await mk('Weather check');
    const down = await mk('Morning digest', { contextFrom: [upA.id, upC.id], unattendedGrants: ['workbench'], model: 'test/model', provider: 'openrouter' });   // extra access needs a model to be given for (0.17 hold)
    A.eq(down.contextFrom, [upA.id, upC.id], 'the digest reads from both upstreams');
    A.eq(down.unattendedGrants, ['workbench'], 'and holds its desk-confirmed grant');

    // ---- (4) the delete says who still reads from it, and changes nothing on them ----
    const rm = await j('POST', '/api/cron/remove', { id: upA.id }, {});
    A.eq(rm.status, 200, 'deleting the upstream -> 200');
    A.eq(rm.body.dependents, [{ id: down.id, name: 'Morning digest' }], 'the reply names the routine that still reads from it');
    A.eq((await jobOf(down.id)).contextFrom, [upA.id, upC.id], 'and does not scrub it on its own');
    const rmC = await j('POST', '/api/cron/remove', { id: upD.id }, {});
    A.eq(rmC.body.dependents, [], 'a routine nothing reads from answers with an empty list');

    // ---- (2) a list that still carries the stale upstream is no longer refused for it: only a NEW name is checked ----
    const kept = await j('POST', '/api/cron/update', { id: down.id, patch: { contextFrom: [upC.id, upA.id] } }, {});
    A.eq(kept.status, 200, 'B {contextFrom:[C, A]} (nothing new) while A is deleted -> 200: ' + JSON.stringify(kept.body).slice(0, 200));
    A.eq(kept.body.job && kept.body.job.unattendedGrants, ['workbench'], 'and adds nothing, so it keeps its grant');
    // ---- (2)+(5) letting go of the stale upstream always succeeds, and keeps the grant ----
    const stale = await j('POST', '/api/cron/update', { id: down.id, patch: { contextFrom: [upC.id] } }, {});
    A.eq(stale.status, 200, 'B {contextFrom:[C]} while B holds [A, C] -> 200: ' + JSON.stringify(stale.body).slice(0, 200));
    A.eq(stale.body.job && stale.body.job.contextFrom, [upC.id], 'the stale upstream is gone');
    A.eq(stale.body.job && stale.body.job.unattendedGrants, ['workbench'], 'the routine keeps its grant');
    A.ok(!stale.body.grantsDropped, 'and says nothing was dropped');
    const stillRefused = await j('POST', '/api/cron/update', { id: down.id, patch: { contextFrom: [upC.id, upA.id] } }, {});
    A.eq(stillRefused.status, 400, 'naming the deleted routine again is still refused');
    A.ok(/unknown upstream schedule/.test(String(stillRefused.body && stillRefused.body.error)), 'with the reason: ' + JSON.stringify(stillRefused.body));
    const self = await j('POST', '/api/cron/update', { id: down.id, patch: { contextFrom: [upC.id, down.id] } }, {});
    A.eq(self.status, 400, 'a routine still cannot read from itself');

    // the edit survives a restart with its grant: the station sealed it as its own write
    try { child.kill(); } catch (_) {} await sleep(300);
    booted = await boot(await allocatePort(), ws, 20); child = booted.child; port = booted.port;
    apiToken = await bootToken(B(), B());
    const after = await jobOf(down.id);
    A.eq(after && after.contextFrom, [upC.id], 'after a restart the digest reads only from the live upstream');
    A.eq(after && after.unattendedGrants, ['workbench'], 'and still holds its grant');

    // ---- ADDING an upstream changes what the granted routine reads: it drops the grant unless the desk keeps it ----
    const upE = await mk('Inbox sweep');
    const added = await j('POST', '/api/cron/update', { id: down.id, patch: { contextFrom: [upC.id, upE.id] } }, {});
    A.eq(added.status, 200, 'adding a real upstream saves');
    A.eq(added.body.grantsDropped, ['workbench'], 'and drops the grant, as any change to what it runs does');
    A.eq(added.body.job.unattendedGrants, [], 'durably on the record');

    // ---- (3) the Commander's own create of a deleted name makes it ----
    const again = await j('POST', '/api/cron', { name: 'Feed reader', prompt: 'summarize the feeds', schedule: 'every 1h', agentId: 'cron_brief' }, {});
    A.eq(again.status, 200, 'POST /api/cron with the deleted name -> 200');
    A.ok(again.body.ok === true && !again.body.declined && again.body.job && again.body.job.id && again.body.job.id !== upA.id, 'a NEW routine is made under that name: ' + JSON.stringify(again.body).slice(0, 200));
    const dup = await j('POST', '/api/cron', { name: 'Feed reader', prompt: 'summarize the feeds', schedule: 'every 1h', agentId: 'cron_brief' }, {});
    A.ok(dup.body.duplicate === true && dup.body.job && dup.body.job.id === again.body.job.id, 'and the duplicate guard still holds while it lives');
  } finally {
    try { child.kill(); } catch (_) {}
    await sleep(200);
    try { fs.rmSync(ws, { recursive: true, force: true }); } catch (_) {}
  }
  A.report('routine-deps.http.test');
})().catch(e => { console.log('FAIL: routine-deps.http.test threw — ' + (e && e.stack || e)); process.exit(1); });
