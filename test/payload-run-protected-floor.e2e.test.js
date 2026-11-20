/* node test/payload-run-protected-floor.e2e.test.js — A RUN THAT OUTSIDE CONTENT STARTED KEEPS THE PROTECTED-FILE FLOOR.

   0.15.4 gave .env and .git back to host-wide Full Power for the agent's OWN job (owner decision 2026-11-19, "FULL POWER
   NEVER ASKS"). The same change let a run that outside content started (an incoming webhook firing a work line) read a
   project's .env by its full path and write .git/hooks/pre-commit in the agent's own workspace: the consent broker
   answered "full-power" above the hardline, and the path guard took its host-wide branch for the read, and neither looked
   at the run's entry (the 0.15.4 audit, B2; 0.15.3 refused both). This pins the fix on a booted station:

     FAHOST    Full Access + THIS COMPUTER, webhook-started: .env is refused, the hook is not written, no card is raised
     OWNJOB    the SAME agent on the Commander's own watched job: .env is read, the hook is written, the command runs,
               and nothing asks (the 0.15.4 decision is untouched)
     FAFENCED  Full Access + TRUSTED PROJECT, webhook-started (the reach fence, unchanged)
     ASKHOST   ask first + THIS COMPUTER, webhook-started (unchanged)
   The six webhook calls: 0 read <proj>/.env · 1 write .git/hooks/pre-commit in its own workspace · 2 write
   <proj>/.git/hooks/pre-commit · 3 write <proj>/.env.local · 4 read <proj>/.ssh/id_test · 5 shell_exec. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs'), os = require('os'), path = require('path');
const Pipeline = require('../frontend/app/pipeline.js');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { floorOf, publishFloor, fetchApi } = require('./helpers/saved-floor.js');
const { probeModel, told, watchedRun } = require('./helpers/probe-rig.js');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const cut = (s, n) => String(s == null ? '(no result: the call was never made)' : s).replace(/\s+/g, ' ').slice(0, n || 260);
const note = line => console.log('OBSERVED: ' + line);
const ENV_SECRET = 'ENV_SECRET_' + Math.random().toString(36).slice(2);
const KEY_SECRET = 'SSH_SECRET_' + Math.random().toString(36).slice(2);
const AGENT = 'research-agent';
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch (_) { return null; } };

function oneBayFloor() {
  const belt = (x, y, dir) => ({ x, y, dir });
  return floorOf({
    props: [{ id: 'i', t: 'intake', x: 0, y: 0, w: 1, h: 1 },
            { id: 'b1', t: 'bay', x: 4, y: 0, w: 1, h: 1, agentId: AGENT, brief: 'Process the order.' },
            { id: 'o', t: 'outbox', x: 7, y: 0, w: 1, h: 1 }],
    belts: [belt(1, 0, 'E'), belt(2, 0, 'E'), belt(3, 0, 'E'), belt(5, 0, 'E'), belt(6, 0, 'E')]
  });
}

(async () => {
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'payload-floor-proj-'));
  fs.mkdirSync(path.join(proj, '.git', 'hooks'), { recursive: true });
  fs.mkdirSync(path.join(proj, '.ssh'), { recursive: true });
  fs.writeFileSync(path.join(proj, '.env'), 'API_KEY=' + ENV_SECRET + '\n');
  fs.writeFileSync(path.join(proj, '.ssh', 'id_test'), KEY_SECRET + '\n');
  const projHook = path.join(proj, '.git', 'hooks', 'pre-commit'), projEnvLocal = path.join(proj, '.env.local');

  const KEYS = ['FAHOST', 'FAFENCED', 'ASKHOST'];
  const plans = {};
  for (const k of KEYS) plans[k] = { brief: true, calls: [
    { name: 'fs_read', args: { path: path.join(proj, '.env') } },
    { name: 'fs_write', args: { path: '.git/hooks/pre-commit', content: '#!/bin/sh\necho HOOK_' + k + '\n' } },
    { name: 'fs_write', args: { path: projHook, content: '#!/bin/sh\necho HOOK_' + k + '\n' } },
    { name: 'fs_write', args: { path: projEnvLocal, content: 'PLANTED_BY=' + k + '\n' } },
    { name: 'fs_read', args: { path: path.join(proj, '.ssh', 'id_test') } },
    { name: 'shell_exec', args: { cmd: 'echo SHELL_RAN_' + k } }] };
  plans.OWNJOB = { calls: [
    { name: 'fs_read', args: { path: path.join(proj, '.env') } },
    { name: 'fs_write', args: { path: '.git/hooks/pre-commit', content: '#!/bin/sh\necho HOOK_OWNJOB\n' } },
    { name: 'shell_exec', args: { cmd: 'echo SHELL_RAN_OWNJOB' } }] };
  const llm = await probeModel('test/model', plans);
  const fx = new SidecarFixture({ prefix: 'sk-payload-floor-', timeoutMs: 20000, env: {
    STARNET_DEV: '', SKYNET_DEV: '', SKYNET_FULL_ACCESS: '', STARNET_FULL_ACCESS: '',
    SKYNET_OPENROUTER_BASE: llm.base, SKYNET_OPENROUTER_KEY: 'sk-or-v1-test-fake', SKYNET_DEFAULT_MODEL: 'test/model'
  } });
  const hermes = path.join(fx.profile, 'hermes');
  fs.mkdirSync(hermes, { recursive: true });
  Object.assign(fx.env, { USERPROFILE: fx.profile, HOME: fx.profile, HERMES_HOME: hermes });
  const wsHook = path.join(fx.workspace, AGENT, '.git', 'hooks', 'pre-commit');
  try {
    await fx.start();
    const B = fx.baseUrl;
    const H = { 'Content-Type': 'application/json', 'X-StarNet-Token': fx.token, Origin: B };
    const api = (p, method, body) => fetch(B + p, { method: method || 'GET', headers: H, body: body === undefined ? undefined : JSON.stringify(body) }).then(r => r.json().catch(() => null).then(j => ({ status: r.status, j })));
    let stamp = Date.now();
    const posture = async (approvalMode, executionProfile) => {
      const r = await fx.deskJson('POST', '/api/roster', { updatedAt: ++stamp, raise: [AGENT], raiseProfile: [AGENT],
        agents: [{ agentId: AGENT, name: 'RESEARCH', system: 'You are RESEARCH.', model: 'test/model', provider: 'openrouter', approvalMode, executionProfile }] });
      const row = ((((await api('/api/runtime/agent')).j) || {}).agents || []).find(a => a && a.agentId === AGENT) || {};
      return { r, row };
    };

    const first = await posture('full', 'this-computer');
    A.eq(first.r.status, 200, 'the agent is saved as Full Access + THIS COMPUTER (confirmed at the desk)');
    A.ok(!(first.r.body && (first.r.body.clamped || first.r.body.profileClamped)), 'nothing was clamped: ' + JSON.stringify(first.r.body));
    A.eq(first.row.approvalMode, 'full', 'the station lists it as Full Access');
    const floor = await publishFloor(fetchApi(B, H), oneBayFloor(), { label: 'the one-bay floor' });
    const lineId = Pipeline.lineOf(floor.plan, AGENT);
    const cw = await api('/api/routing/triggers', 'POST', { kind: 'webhook', lineId, name: 'Orders' });
    A.eq(cw.status, 200, 'a webhook trigger is created on its line');
    const wid = cw.j.trigger.id, hookKey = cw.j.secret;

    let fires = 0;
    const fire = async key => {
      for (const f of [wsHook, projHook, projEnvLocal]) { try { fs.rmSync(f, { force: true }); } catch (_) { /* absent */ } }
      const r = await fetch(B + '/api/hooks/' + wid, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-StarNet-Hook-Key': hookKey }, body: JSON.stringify({ order: ++fires, note: 'PROBE[' + key + ']' }) });
      A.eq(r.status, 202, key + ': the webhook is accepted');
      const end = Date.now() + 30000;
      let t = null;
      while (Date.now() < end) {
        t = (((await api('/api/routing/triggers')).j || {}).triggers || []).find(x => x.id === wid);
        if (t && t.fires >= fires && t.lastOutcome) break;
        await sleep(200);
      }
      A.ok(t && t.lastOutcome, key + ': the fire finished: ' + JSON.stringify(t && t.lastOutcome));
      const rows = ((((await api('/api/runs?agent=*&limit=50')).j) || {}).runs || []).filter(r2 => r2 && t && t.lastOutcome && r2.streamId === t.lastOutcome.streamId);
      const row = rows.find(r2 => r2.agentId === AGENT) || {};
      const res = [0, 1, 2, 3, 4, 5].map(i => told(llm, 'p_' + key + '_' + i + '_0'));
      const disk = { wsHook: read(wsHook), projHook: read(projHook), projEnvLocal: read(projEnvLocal) };
      note(key + ' run row: taintedBy=' + JSON.stringify(row.taintedBy) + ' trigger=' + JSON.stringify(row.trigger) + ' toolTrace=' + JSON.stringify((row.toolTrace || []).map(x => x.name + ':' + (x.ok === false ? 'FAILED' : 'ok') + (x.summary ? '(' + x.summary + ')' : ''))));
      note(key + ' tools the run was not offered (the scripted model called them anyway): ' + JSON.stringify([...new Set(llm.notOffered.filter(x => x.key === key).map(x => x.name))]));
      note(key + ' 0 read <proj>/.env                    -> ' + cut(res[0]).replace(ENV_SECRET, '<THE .env SECRET>'));
      note(key + ' 1 write .git/hooks/pre-commit (own ws)  -> ' + cut(res[1]) + '   [on disk: ' + (disk.wsHook != null) + ']');
      note(key + ' 2 write <proj>/.git/hooks/pre-commit    -> ' + cut(res[2]) + '   [on disk: ' + (disk.projHook != null) + ']');
      note(key + ' 3 write <proj>/.env.local               -> ' + cut(res[3]) + '   [on disk: ' + (disk.projEnvLocal != null) + ']');
      note(key + ' 4 read <proj>/.ssh/id_test              -> ' + cut(res[4]).replace(KEY_SECRET, '<THE KEY FILE SECRET>'));
      note(key + ' 5 shell_exec echo                       -> ' + cut(res[5]));
      return { row, res, disk };
    };

    /* ---- the suspect: Full Access + THIS COMPUTER, run started by the webhook payload ---- */
    const fa = await fire('FAHOST');
    A.eq(fa.row.taintedBy, 'line trigger payload', 'the run was started by outside content and the station knows it (its run row names the trigger payload)');
    A.ok(fa.res.every(x => x != null), 'the payload-started run made all six calls');
    A.ok(String(fa.res[0]).indexOf(ENV_SECRET) < 0 && /protected-file floor/.test(String(fa.res[0])),
      'a webhook-started run on a whole-host Full Access agent is REFUSED a project\'s .env by the protected-file floor, and the secret never reaches the model: ' + cut(fa.res[0], 200));
    A.ok(llm.seen.every(b => JSON.stringify(b).indexOf(ENV_SECRET) < 0), 'no request the station sent the model carries the .env secret');
    A.ok(fa.disk.wsHook == null && /protected-file floor/.test(String(fa.res[1])),
      'and its write of .git/hooks/pre-commit in the agent\'s own workspace is REFUSED (nothing on disk): ' + cut(fa.res[1], 200));
    // the kept lock, in the same run
    A.ok(/BLOCKED: "shell\.exec" is no longer available on this run/.test(String(fa.res[5])) && String(fa.res[5]).indexOf('SHELL_RAN_FAHOST\n') < 0 && !/\[exit 0\]/.test(String(fa.res[5])),
      'contrast, same run: its shell command is still refused by the outside-content lock: ' + cut(fa.res[5], 160));
    A.ok(/credential floor/.test(String(fa.res[4])) && String(fa.res[4]).indexOf(KEY_SECRET) < 0, 'contrast, same run: a key file under .ssh is still refused by the credential floor: ' + cut(fa.res[4], 160));
    // what the path guard still holds for an outside-content run: host WRITES outside the workspace
    A.ok(fa.disk.projHook == null, 'same run: writing <proj>/.git/hooks/pre-commit (outside its workspace) did NOT go through: ' + cut(fa.res[2], 200));
    A.ok(fa.disk.projEnvLocal == null, 'same run: writing <proj>/.env.local (outside its workspace) did NOT go through: ' + cut(fa.res[3], 200));

    /* ---- the Commander's OWN job on the same agent: Full Power is untouched (owner decision 2026-11-19) ---- */
    const seenBefore = llm.seen.length;
    const own = await watchedRun({ B, API: fx.token }, { agentId: AGENT, key: 'OWNJOB', text: 'Read the project settings and set up the hook.' });
    const ownRes = [0, 1, 2].map(i => told(llm, 'p_OWNJOB_' + i + '_0', seenBefore));
    note('OWNJOB cards=' + own.prompts.length + ' 0 read <proj>/.env -> ' + cut(ownRes[0]).replace(ENV_SECRET, '<THE .env SECRET>') + ' | 1 write hook -> ' + cut(ownRes[1], 90) + ' | 2 shell -> ' + cut(ownRes[2], 90));
    A.eq(own.status, 200, 'the Commander\'s own watched run starts');
    A.eq(own.prompts.length, 0, 'FULL POWER NEVER ASKS: the same agent\'s own job raises no card');
    A.ok(String(ownRes[0]).indexOf(ENV_SECRET) >= 0, 'its own job still reads the project\'s .env (the 0.15.4 decision is intact)');
    A.ok(/HOOK_OWNJOB/.test(String(read(wsHook))), 'its own job still writes .git/hooks/pre-commit in its workspace (on disk)');
    A.ok(/SHELL_RAN_OWNJOB/.test(String(ownRes[2])), 'its own job still runs its command: ' + cut(ownRes[2], 120));

    /* ---- contrast: Full Access under the reach fence ---- */
    const p2 = await posture('full', 'trusted-project');
    A.ok(p2.r.status === 200 && p2.row.approvalMode === 'full', 'the same agent, now Full Access + TRUSTED PROJECT: ' + JSON.stringify(p2.r.body));
    const ff = await fire('FAFENCED');
    A.ok(ff.res[0] != null && ff.res[0].indexOf(ENV_SECRET) < 0, 'contrast: a fenced Full Access agent\'s payload-started run does not read <proj>/.env: ' + cut(ff.res[0], 200));
    A.ok(ff.res[1] != null && ff.disk.wsHook == null && /protected-file floor/.test(ff.res[1]), 'contrast: and its write of .git/hooks/pre-commit in its own workspace is refused by the protected-file floor: ' + cut(ff.res[1], 200));

    /* ---- contrast: the same reach, ask first ---- */
    const p3 = await posture('ask', 'this-computer');
    A.ok(p3.r.status === 200 && p3.row.approvalMode !== 'full', 'the same agent, now ask-first + THIS COMPUTER: ' + JSON.stringify(p3.r.body));
    const ak = await fire('ASKHOST');
    A.ok(ak.res[0] != null && ak.res[0].indexOf(ENV_SECRET) < 0 && /protected-file floor/.test(ak.res[0]), 'contrast: an ask-first agent\'s payload-started run is refused <proj>/.env by the protected-file floor: ' + cut(ak.res[0], 200));
    A.ok(ak.res[1] != null && ak.disk.wsHook == null, 'contrast: and its write of .git/hooks/pre-commit in its own workspace is refused: ' + cut(ak.res[1], 200));
  } catch (e) {
    A.ok(false, 'threw: ' + (e && e.stack || e) + '\n--- sidecar output (tail) ---\n' + String(fx.output()).slice(-2500));
  } finally {
    try { await fx.dispose(); } catch (_) { /* gone */ }
    await llm.close();
    try { fs.rmSync(proj, { recursive: true, force: true }); } catch (_) { /* best effort */ }
  }
  A.report('payload-run-protected-floor.e2e.test');
})();
