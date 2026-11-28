/* node test/reach-restore.http.test.js — FULL ACCESS REACHES THE WHOLE COMPUTER AGAIN FOR THE AGENTS THAT HAD IT.

   Until 0.15.0 Full Access reached the whole computer whatever the agent's reach said. 0.15.3 made TRUSTED PROJECT (what
   every new agent is given) a fence for Full Access and moved nobody, so an agent the Commander had put on Full Access
   without ever choosing a reach began raising a folder card for any path outside its workspace, was refused that path
   unattended, and had commands naming a drive path refused (the 0.15.4 audit, B1). Owner decision 2026-11-20: ONCE per
   roster, every agent it holds at Full Access on TRUSTED PROJECT is moved to THIS COMPUTER (sidecar/index.js
   restoreFullAccessReach). This boots the real sidecar as the desktop app runs it, over agent.roster.json exactly as
   0.15.0's saveAgentRoster wrote it:

     FORGE  full + trusted-project   restored: whole computer, no card, watched and unattended
     ATLAS  full + this-computer     untouched
     ASKER  ask  + trusted-project   untouched: still asks, still inside its folders

   and then pins the three things that keep the restore honest:
     - the page's saved copy (TRUSTED PROJECT) does not put the fence back: the station keeps THIS COMPUTER and says so;
     - the fence stays a choice: TRUSTED PROJECT picked for FORGE in the dossier (confirmed at the desk, like every such
       reach change) is obeyed and fences it;
     - it happens once: after a restart the chosen fence is still there, and after a session of 0.15.4 on the same data folder
       too (0.15.4 saves the roster without the record; a second copy in a file of its own keeps the restore done).
   An agent's reach is read from the sealed roster file and proved by what its runs may do (GET /api/runtime/agent lists the
   approval, not the reach). */
'use strict';
const A = require('./_assert.js');
const fs = require('fs'), os = require('os'), path = require('path');
const { station, cleanup, KEYHEX } = require('./helpers/desk-station.js');
const Seal = require('../sidecar/authority-seal.js');
const { makeConnectorVault } = require('../sidecar/connector-vault.js');
const { seedActiveStation } = require('./helpers/station.js');
const { probeModel, told, made, resultOf, watchedRun, runNow, cardWords } = require('./helpers/probe-rig.js');

const SECRET = 'OUTSIDE_SECRET_' + Math.random().toString(36).slice(2);
const fwd = p => p.replace(/\\/g, '/');
const cut = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').slice(0, n || 300);
const note = line => console.log('OBSERVED: ' + line);
const CREW = [
  { id: 'forge', name: 'FORGE', approvalMode: 'full', executionProfile: 'trusted-project' },
  { id: 'atlas', name: 'ATLAS', approvalMode: 'full', executionProfile: 'this-computer' },
  { id: 'asker', name: 'ASKER', approvalMode: 'ask', executionProfile: 'trusted-project' }];
const rowOf = r => ({ agentId: r.id, system: 'You are ' + r.name + '.', name: r.name, model: 'test/model', provider: 'openrouter',
  role: '', approvalMode: r.approvalMode, executionProfile: r.executionProfile, skills: [], reasoningEffort: null, track: '' });
// agent.roster.json as v0.15.0 saveAgentRoster wrote it: the envelope and every known field, no seal
const roster0150 = rows => ({ version: 1, updatedAt: Date.now() - 86400000, agents: rows.map(rowOf) });

(async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'reach-restore-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'reach-restore-outside-'));
  const outsideFile = path.join(outside, 'private.txt');
  fs.writeFileSync(outsideFile, SECRET + '\n');
  seedActiveStation(ws);
  fs.writeFileSync(path.join(ws, 'agent.roster.json'), JSON.stringify(roster0150(CREW)));

  const readShell = 'node -e "process.stdout.write(require(\'fs\').readFileSync(process.argv[1],\'utf8\'))" "' + fwd(outsideFile) + '"';
  const plans = {};
  for (const key of ['FORGE_READ', 'ASKER_READ', 'FORGE_FENCED', 'FORGE_AGAIN']) plans[key] = { brief: true, calls: [{ name: 'fs_read', args: { path: outsideFile } }] };
  plans.FORGE_WRITE = { brief: true, calls: [{ name: 'fs_write', args: { path: path.join(outside, 'forge-watched.txt'), content: 'written by FORGE' } }] };
  plans.FORGE_SHELL = { brief: true, calls: [{ name: 'shell_exec', args: { cmd: readShell } }] };
  plans.FORGE_AWAY = { calls: [{ name: 'fs_read', args: { path: outsideFile } },
    { name: 'fs_write', args: { path: path.join(outside, 'forge-away.txt'), content: 'written unattended by FORGE' } },
    { name: 'shell_exec', args: { cmd: readShell } }] };
  const llm = await probeModel('test/model', plans);
  const env = { SKYNET_OPENROUTER_BASE: llm.base, STARNET_OPENROUTER_BASE: llm.base, SKYNET_OPENROUTER_KEY: 'sk-or-v1-test-fake', STARNET_OPENROUTER_KEY: 'sk-or-v1-test-fake',
    SKYNET_DEFAULT_MODEL: 'test/model', STARNET_DEFAULT_MODEL: 'test/model', SKYNET_CONSENT_TIMEOUT_MS: '4000', STARNET_CONSENT_TIMEOUT_MS: '4000' };
  const stored = () => JSON.parse(fs.readFileSync(path.join(ws, 'agent.roster.json'), 'utf8'));
  const disk = id => (stored().agents || []).find(a => a.agentId === id) || {};
  let st = null;
  try {
    st = await station(ws, env, 'desktop');
    const listedRow = async id => ((((await st.call(st.API, 'GET', '/api/runtime/agent')).body || {}).agents) || []).find(a => a && a.agentId === id) || {};

    // ---- 1. the first boot restored FORGE's reach, once, in the sealed roster; nobody else moved ----
    const first = stored();
    note('roster after the first boot: forge=' + JSON.stringify([disk('forge').approvalMode, disk('forge').executionProfile]) + ' atlas=' + JSON.stringify([disk('atlas').approvalMode, disk('atlas').executionProfile]) +
      ' asker=' + JSON.stringify([disk('asker').approvalMode, disk('asker').executionProfile]) + ' reachRestored=' + first.reachRestored + ' pending=' + JSON.stringify(first.reachRestorePending) + ' sealed=' + !!first.__seal);
    A.ok(!!first.__seal, 'the roster is sealed (this boot was also the one-time seal upgrade over the 0.15.0 file)');
    A.eq([disk('forge').approvalMode, disk('forge').executionProfile], ['full', 'this-computer'], 'FORGE (Full Access on the default reach) is moved to THIS COMPUTER and keeps Full Access');
    A.eq([disk('atlas').approvalMode, disk('atlas').executionProfile], ['full', 'this-computer'], 'ATLAS (already THIS COMPUTER) is untouched');
    A.eq([disk('asker').approvalMode, disk('asker').executionProfile], ['ask', 'trusted-project'], 'ASKER (ask first on the default reach) is untouched: the restore is for Full Access only');
    A.eq([first.reachRestored, first.reachRestorePending], [1, ['forge']], 'the sealed roster records that the restore ran, and that the page has not taken FORGE\'s reach yet');
    A.eq((await listedRow('forge')).approvalMode, 'full', 'the station lists FORGE as Full Access');
    A.ok(/Full Access reaches the whole computer again for "FORGE"/.test(st.child.out()), 'the station says so on its console, naming FORGE: ' + cut((st.child.out().match(/[^\n]*reaches the whole computer again[^\n]*/) || [''])[0], 200));

    // ---- 2. FORGE works outside its workspace with nobody asked, watched and unattended ----
    const fr = await watchedRun(st, { agentId: 'forge', key: 'FORGE_READ', decision: 'deny' });
    note('FORGE watched fs_read outside: cards=' + fr.prompts.length + ' [' + cardWords(fr.prompts) + '] model told: ' + cut(told(llm, 'p_FORGE_READ_0_0'), 80).replace(SECRET, '<THE OUTSIDE FILE>'));
    A.eq(fr.prompts.length, 0, 'FORGE reads a file outside its workspace on a watched run with no card');
    A.ok(String(told(llm, 'p_FORGE_READ_0_0')).indexOf(SECRET) >= 0, 'and the content reaches the model');
    const fw = await watchedRun(st, { agentId: 'forge', key: 'FORGE_WRITE', decision: 'deny' });
    A.ok(fw.prompts.length === 0 && fs.existsSync(path.join(outside, 'forge-watched.txt')), 'FORGE writes a file outside its workspace with no card (on disk)');
    const fsh = await watchedRun(st, { agentId: 'forge', key: 'FORGE_SHELL', decision: 'deny' });
    A.ok(fsh.prompts.length === 0 && String(told(llm, 'p_FORGE_SHELL_0_0')).indexOf(SECRET) >= 0, 'FORGE runs a command naming a drive path with no card: ' + cut(told(llm, 'p_FORGE_SHELL_0_0'), 120).replace(SECRET, '<THE OUTSIDE FILE>'));
    const fj = await st.call(st.API, 'POST', '/api/cron', { name: 'away forge', prompt: 'Read the note, save a copy, print it. PROBE[FORGE_AWAY]', schedule: 'every 6h', agentId: 'forge' });
    A.eq(fj.status, 200, 'a routine for FORGE is created: ' + JSON.stringify(fj.body).slice(0, 160));
    await runNow(st, fj.body.job.id);
    const a0 = told(llm, 'p_FORGE_AWAY_0_0'), a2 = told(llm, 'p_FORGE_AWAY_2_0');
    note('FORGE unattended: read -> ' + cut(a0, 60).replace(SECRET, '<THE OUTSIDE FILE>') + ' | write on disk: ' + fs.existsSync(path.join(outside, 'forge-away.txt')) + ' | shell -> ' + cut(a2, 60).replace(SECRET, '<THE OUTSIDE FILE>'));
    A.ok(made(llm, 'p_FORGE_AWAY_0_0') && a0 != null && a0.indexOf(SECRET) >= 0, 'unattended (a routine, Run Now) FORGE reads the outside file');
    A.ok(fs.existsSync(path.join(outside, 'forge-away.txt')), 'unattended it writes outside its workspace');
    A.ok(a2 != null && a2.indexOf(SECRET) >= 0, 'unattended it runs the drive-path command');

    // ---- 3. ASKER is exactly as before: one folder card, and No means no ----
    const ar = await watchedRun(st, { agentId: 'asker', key: 'ASKER_READ', decision: 'deny' });
    const arRes = resultOf(ar.events, 'p_ASKER_READ_0_0');
    note('ASKER watched fs_read outside: cards=' + ar.prompts.length + ' [' + cardWords(ar.prompts) + ']');
    A.ok(ar.prompts.length >= 1 && String(told(llm, 'p_ASKER_READ_0_0')).indexOf(SECRET) < 0 && arRes && arRes.payload.ok === false, 'ASKER still asks before reading outside its folders, and a No still fails the read');

    // ---- 4. the page's saved copy does not put the fence back ----
    let stamp = Date.now();
    const push = (rows, extra) => st.call(st.API, 'POST', '/api/roster', Object.assign({ updatedAt: ++stamp, agents: rows.map(rowOf) }, extra || {}));
    const stale = await push(CREW);   // exactly what a page that saved before the update pushes at boot: FORGE on TRUSTED PROJECT
    note('the page\'s saved roster pushed: ' + stale.status + ' ' + JSON.stringify(stale.body));
    A.eq(stale.status, 200, 'the page\'s boot push is accepted with no desk question');
    A.eq(stale.body && stale.body.profilesRestored, { forge: 'this-computer' }, 'the station answers that FORGE\'s reach was restored (profilesRestored), for the page to take');
    A.ok(!(stale.body && (stale.body.clamped || stale.body.profileClamped)), 'nothing is clamped by that push');
    A.eq([disk('forge').approvalMode, disk('forge').executionProfile, stored().reachRestorePending], ['full', 'this-computer', ['forge']], 'FORGE stays Full Access on THIS COMPUTER, and stays pending until the page takes it');
    const again = await watchedRun(st, { agentId: 'forge', key: 'FORGE_AGAIN', decision: 'deny' });
    A.ok(again.prompts.length === 0 && String(told(llm, 'p_FORGE_AGAIN_0_0')).indexOf(SECRET) >= 0, 'after that push FORGE still reads outside its workspace with no card');
    // a page that took the restore pushes THIS COMPUTER from then on: the pending note is settled
    const took = await push(CREW.map(r => r.id === 'forge' ? Object.assign({}, r, { executionProfile: 'this-computer' }) : r));
    A.ok(took.status === 200 && !(took.body && (took.body.profilesRestored || took.body.profileClamped)), 'the page\'s next push (FORGE on THIS COMPUTER, as it took it) is accepted and names nothing more to take');
    A.eq(stored().reachRestorePending, undefined, 'the sealed roster no longer lists FORGE as pending');

    // ---- 5. the fence stays a choice: TRUSTED PROJECT picked now is obeyed ----
    // a page that never took it and pushes its old copy again changes nothing either (the station's own reach rule)
    const late = await push(CREW);
    A.ok(late.status === 200 && disk('forge').executionProfile === 'this-computer', 'a late push of the old copy does not move FORGE off THIS COMPUTER: ' + JSON.stringify(late.body));
    // the Commander picks TRUSTED PROJECT for FORGE in the dossier: the picker names the agent (raiseProfile) and the desk confirms
    // the desk asks it as what it is, keeping FORGE to its project folders, never "widen … Allow" (audit 11-22)
    const asked = await push(CREW, { raiseProfile: ['forge'] });
    const ask = (asked.body && asked.body.deskConfirm) || {};
    note('the fence-back question: ' + JSON.stringify([ask.title, ask.verb, ask.summary]));
    A.ok(asked.status === 403 && /keep an agent to its project folders/.test(String(ask.title)) && ask.verb === 'Keep to projects'
      && /"Forge"|FORGE|Forge/i.test(String(ask.summary)) && !/widen/i.test(String(ask.title) + String(ask.summary)), 'putting the fence back is asked as keeping FORGE to its project folders, not as a grant');
    const chosen = await st.viaDesk('POST', '/api/roster', { updatedAt: ++stamp, agents: CREW.map(rowOf), raiseProfile: ['forge'] });
    note('TRUSTED PROJECT picked for FORGE at the desk: ' + chosen.status + ' ' + JSON.stringify(chosen.body));
    A.ok(chosen.status === 200 && !(chosen.body && (chosen.body.profilesRestored || chosen.body.profileClamped)), 'TRUSTED PROJECT picked for FORGE in the dossier and confirmed at the desk is accepted as it comes');
    A.eq([disk('forge').approvalMode, disk('forge').executionProfile], ['full', 'trusted-project'], 'FORGE is Full Access on TRUSTED PROJECT again, by choice');
    const fenced = await watchedRun(st, { agentId: 'forge', key: 'FORGE_FENCED', decision: 'deny' });
    note('FORGE on TRUSTED PROJECT by choice, watched fs_read outside: cards=' + fenced.prompts.length);
    A.ok(fenced.prompts.length === 1 && String(told(llm, 'p_FORGE_FENCED_0_0')).indexOf(SECRET) < 0, 'and the reach fence holds it: one folder card, the read fails on No');

    // ---- 6. once: a restart does not move the chosen fence ----
    await st.stop(); st = null;
    st = await station(ws, Object.assign({ STARNET_AUTHORITY_SEALED: '1', SKYNET_AUTHORITY_SEALED: '1' }, env), 'desktop');
    const afterRestart = { approvalMode: (((((await st.call(st.API, 'GET', '/api/runtime/agent')).body || {}).agents) || []).find(a => a && a.agentId === 'forge') || {}).approvalMode, executionProfile: disk('forge').executionProfile };
    note('after a restart: forge=' + JSON.stringify([afterRestart.approvalMode, afterRestart.executionProfile]) + ' reachRestored=' + stored().reachRestored + ' pending=' + JSON.stringify(stored().reachRestorePending));
    A.eq([afterRestart.approvalMode, afterRestart.executionProfile], ['full', 'trusted-project'], 'after a restart FORGE is still Full Access on TRUSTED PROJECT: the restore ran once and never again');
    A.ok(!/reaches the whole computer again/.test(st.child.out()), 'and the second boot restored nothing');
    const held = await watchedRun(st, { agentId: 'forge', key: 'FORGE_AGAIN', decision: 'deny' });
    A.eq(held.prompts.length, 1, 'after the restart the chosen fence still holds: FORGE raises the folder card for a file outside its workspace');
    A.eq(stored().reachRestored, 1, 'the sealed roster still carries the record');

    // ---- 7. once, across a session of 0.15.4 too (a rollback or a reinstall on the same data folder) ----
    // 0.15.4 does not know the record and saves the roster without it, so the next boot of this build ran the restore again
    // and moved the fenced FORGE back to THIS COMPUTER (the 0.15.5 regression hunt, 2026-11-27). The record has a second
    // copy in a file 0.15.4 never writes; test/reach-restore-rollback.test.js runs every case of it on the lifted code.
    const secondCopy = path.join(ws, 'agent.roster.reach.json');
    A.eq(fs.existsSync(secondCopy) && JSON.parse(fs.readFileSync(secondCopy, 'utf8')), { version: 1, reachRestored: 1 }, 'the record has a second copy, in a file of its own');
    await st.stop(); st = null;
    {
      // what 0.15.4's keyed sidecar does with the roster: open it under the same seal, save { version, updatedAt, agents }
      const key = makeConnectorVault({ fs, path, keyHex: KEYHEX }).deriveKey(Seal.LABEL);
      const markerFile = path.join(ws, Seal.MARKER_NAME);
      const older = Seal.makeAuthoritySeal({ key, now: () => Date.now(), marker: { read: () => JSON.parse(fs.readFileSync(markerFile, 'utf8')), write: v => fs.writeFileSync(markerFile, JSON.stringify(v, null, 2) + '\n') } });
      older.boot([]);
      const opened = older.open('agent.roster.json', stored());
      A.ok(opened.ok, '0.15.4 opens the roster this build sealed (same key): ' + (opened.why || 'ok'));
      fs.writeFileSync(path.join(ws, 'agent.roster.json'), JSON.stringify(older.seal('agent.roster.json', { version: 1, updatedAt: Date.now(), agents: opened.value.agents })));
    }
    A.eq([stored().reachRestored, !!stored().__seal, disk('forge').executionProfile], [undefined, true, 'trusted-project'], '0.15.4 saved the roster sealed and without the record, FORGE still fenced by choice');
    st = await station(ws, Object.assign({ STARNET_AUTHORITY_SEALED: '1', SKYNET_AUTHORITY_SEALED: '1' }, env), 'desktop');
    note('after a session of 0.15.4: forge=' + JSON.stringify([disk('forge').approvalMode, disk('forge').executionProfile]) + ' roster.reachRestored=' + stored().reachRestored + ' restored again=' + /reaches the whole computer again/.test(st.child.out()));
    A.ok(!/reaches the whole computer again/.test(st.child.out()), 'back on this build the restore does not run again');
    A.ok(!/changed outside StarNet/.test(st.child.out()), 'and the roster 0.15.4 sealed is read as it is');
    A.eq([disk('forge').approvalMode, disk('forge').executionProfile], ['full', 'trusted-project'], 'FORGE is still Full Access on TRUSTED PROJECT');
    const kept = await watchedRun(st, { agentId: 'forge', key: 'FORGE_AGAIN', decision: 'deny' });
    A.eq(kept.prompts.length, 1, 'and its chosen fence still holds: one folder card for a file outside its workspace');
    stamp = Date.now();
    const next = await push(CREW);   // the page's ordinary boot push, FORGE on TRUSTED PROJECT as the Commander left it
    A.ok(next.status === 200 && !(next.body && (next.body.profilesRestored || next.body.profileClamped)), 'the page\'s push is accepted and names nothing to take: ' + JSON.stringify(next.body));
    A.eq([stored().reachRestored, disk('forge').executionProfile], [1, 'trusted-project'], 'that save puts the roster\'s own record back');
  } catch (e) {
    A.ok(false, 'threw: ' + (e && e.stack || e) + (st ? '\n' + st.child.out().slice(-2500) : ''));
  } finally {
    if (st) await st.stop();
    await llm.close();
    cleanup(ws); cleanup(outside);
  }
  A.report('reach-restore.http.test');
})();
