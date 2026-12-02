/* node test/fullaccess-midrun-reach.http.test.js — A CARD'S FULL ACCESS REACHES THE RUN THAT ASKED.

   The integration audit of the 0.15.5 candidate (2026-11-24, item 1): "A card's FULL ACCESS does not reach the run that
   asked. The reach is a snapshot taken when the run starts, so the same run keeps raising folder cards until the next
   run." Turning Full Access on moves a TRUSTED PROJECT reach to THIS COMPUTER in the roster (sidecar/index.js
   fullAccessReach), and the NEXT run read that. The run whose card was answered kept its start-of-run fence, so every
   further folder outside its workspace raised one more card: "they keep asking", inside one run.

   The real sidecar, booted as the desktop app runs it, a scripted model, one watched run per agent:
     MID    ask first, TRUSTED PROJECT. Its run reads a file in folder A (a folder card, answered FULL ACCESS at the desk),
            then a file in folder B, then writes a file in folder C. After the grant it must not ask again.
     KEEP   ask first, TRUSTED PROJECT. Its first card is answered ALWAYS, not Full Access: the next folder still asks.
            The fence is lifted by the Full Access answer only, never by a folder answer. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs'), os = require('os'), path = require('path');
const { station, cleanup } = require('./helpers/desk-station.js');
const { seedActiveStation } = require('./helpers/station.js');
const { probeModel, told } = require('./helpers/probe-rig.js');

const SECRET_A = 'OUTSIDE_A_' + Math.random().toString(36).slice(2), SECRET_B = 'OUTSIDE_B_' + Math.random().toString(36).slice(2);
const SECRET_F = 'OUTSIDE_F_' + Math.random().toString(36).slice(2);
const cut = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').slice(0, n || 200);
const note = line => console.log('OBSERVED: ' + line);
const CREW = [
  { id: 'mid', name: 'MID', approvalMode: 'ask', executionProfile: 'trusted-project' },
  { id: 'keep', name: 'KEEP', approvalMode: 'ask', executionProfile: 'trusted-project' }];
const rowOf = r => ({ agentId: r.id, system: 'You are ' + r.name + '.', name: r.name, model: 'test/model', provider: 'openrouter',
  role: '', approvalMode: r.approvalMode, executionProfile: r.executionProfile, skills: [], reasoningEffort: null, track: '' });

// one watched run whose approval cards are answered by `answer(prompt, runId, index)`
async function watchedWith(st, o, answer) {
  const H = { 'Content-Type': 'application/json', 'X-StarNet-Token': st.API, Origin: st.B };
  const res = await fetch(st.B + '/api/run', { method: 'POST', headers: H, body: JSON.stringify({
    key: 'sk-or-v1-test-fake', provider: 'openrouter', model: 'test/model', agentId: o.agentId,
    streamId: 'probe-' + o.key + '-' + Date.now(), isTask: true, placed: [],
    messages: [{ role: 'user', content: 'Probe. PROBE[' + o.key + ']' }] }) });
  const events = [], prompts = [];
  let buf = '', runId = '';
  for await (const chunk of res.body) {
    buf += Buffer.from(chunk).toString();
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
      if (!line) continue;
      let ev; try { ev = JSON.parse(line); } catch (_) { continue; }
      events.push(ev);
      if (ev.name === 'agent.run.start' && !runId) runId = ev.payload.runId;
      if (ev.name === 'permission.prompt') { prompts.push(ev.payload); await answer(ev.payload, runId, prompts.length - 1); }
    }
  }
  return { events, prompts, runId };
}

(async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'midrun-reach-'));
  const home = path.join(ws, '_home'); fs.mkdirSync(home, { recursive: true });
  const out = n => fs.mkdtempSync(path.join(os.tmpdir(), 'midrun-reach-out-' + n + '-'));
  const outA = out('a'), outB = out('b'), outC = out('c'), outE = out('e'), outF = out('f');
  const fileA = path.join(outA, 'private.txt'), fileB = path.join(outB, 'private.txt'), fileC = path.join(outC, 'written.txt');
  const fileE = path.join(outE, 'private.txt'), fileF = path.join(outF, 'private.txt');
  fs.writeFileSync(fileA, SECRET_A + '\n'); fs.writeFileSync(fileB, SECRET_B + '\n');
  fs.writeFileSync(fileE, 'folder e\n'); fs.writeFileSync(fileF, SECRET_F + '\n');
  seedActiveStation(ws);
  fs.writeFileSync(path.join(ws, 'agent.roster.json'), JSON.stringify({ version: 1, updatedAt: Date.now() - 86400000, agents: CREW.map(rowOf) }));

  const plans = {
    MID: { brief: true, calls: [
      { name: 'fs_read', args: { path: fileA } },
      { name: 'fs_read', args: { path: fileB } },
      { name: 'fs_write', args: { path: fileC, content: 'written after the grant' } }] },
    KEEP: { brief: true, calls: [{ name: 'fs_read', args: { path: fileE } }, { name: 'fs_read', args: { path: fileF } }] } };
  const llm = await probeModel('test/model', plans);
  const env = { SKYNET_OPENROUTER_BASE: llm.base, STARNET_OPENROUTER_BASE: llm.base, SKYNET_OPENROUTER_KEY: 'sk-or-v1-test-fake', STARNET_OPENROUTER_KEY: 'sk-or-v1-test-fake',
    SKYNET_DEFAULT_MODEL: 'test/model', STARNET_DEFAULT_MODEL: 'test/model', SKYNET_CONSENT_TIMEOUT_MS: '8000', STARNET_CONSENT_TIMEOUT_MS: '8000',
    // never let a test sidecar see the real user profile
    HOME: home, USERPROFILE: home };
  const stored = () => JSON.parse(fs.readFileSync(path.join(ws, 'agent.roster.json'), 'utf8'));
  const disk = id => { const a = (stored().agents || []).find(x => x.agentId === id) || {}; return [a.approvalMode, a.executionProfile]; };
  let st = null;
  try {
    st = await station(ws, env, 'desktop');
    A.eq(CREW.map(r => disk(r.id)), [['ask', 'trusted-project'], ['ask', 'trusted-project']], 'setup: both agents ask first on the default reach');

    // ---- MID: the first folder card is answered FULL ACCESS at the desk; the same run goes on ----
    let grant = null;
    const mid = await watchedWith(st, { agentId: 'mid', key: 'MID' }, async (prompt, runId, i) => {
      const body = { runId, promptId: prompt.promptId, decision: i === 0 ? 'full' : 'deny' };
      if (i === 0) grant = await st.viaDesk('POST', '/api/consent', body);
      else await st.call(st.API, 'POST', '/api/consent', body);
    });
    note('MID cards in the one run: ' + mid.prompts.length + ' ' + JSON.stringify(mid.prompts.map(p => [p.tool, cut(p.argsSummary, 60)])));
    note('MID second read told the model: ' + cut(told(llm, 'p_MID_1_0'), 110).replace(SECRET_B, '<FILE B>'));
    note('MID write told the model: ' + cut(told(llm, 'p_MID_2_0'), 110) + ' | on disk: ' + fs.existsSync(fileC));
    A.ok(mid.prompts.length >= 1 && mid.prompts[0].tool === 'path.trust', 'MID (ask first, TRUSTED PROJECT) is asked about the first folder outside its workspace');
    A.ok(grant && grant.status === 200 && grant.body && grant.body.approvalMode === 'full', 'the card is answered FULL ACCESS, confirmed at the desk: ' + JSON.stringify(grant && grant.body).slice(0, 160));
    A.eq(disk('mid'), ['full', 'this-computer'], 'the sealed roster holds MID at Full Access on THIS COMPUTER');
    A.ok(String(told(llm, 'p_MID_0_0')).indexOf(SECRET_A) >= 0, 'the read that asked goes ahead');
    A.eq(mid.prompts.length, 1, 'audit item 1: after FULL ACCESS the same run raises no further card');
    A.ok(String(told(llm, 'p_MID_1_0')).indexOf(SECRET_B) >= 0, 'audit item 1: the same run reads a second outside folder, and the content reaches the model');
    A.ok(fs.existsSync(fileC) && /written after the grant/.test(fs.readFileSync(fileC, 'utf8')), 'audit item 1: the same run writes into a third outside folder');

    // ---- KEEP: a folder answer is not Full Access; the fence holds for the rest of that run ----
    const keep = await watchedWith(st, { agentId: 'keep', key: 'KEEP' }, async (prompt, runId, i) => {
      await st.call(st.API, 'POST', '/api/consent', { runId, promptId: prompt.promptId, decision: i === 0 ? 'always' : 'deny' });
    });
    note('KEEP cards in the one run: ' + keep.prompts.length + ' ' + JSON.stringify(keep.prompts.map(p => [p.tool, cut(p.argsSummary, 60)])));
    A.eq(disk('keep'), ['ask', 'trusted-project'], 'an ALWAYS answer leaves KEEP asking first on TRUSTED PROJECT');
    A.eq(keep.prompts.length, 2, 'KEEP is asked again for the next folder: only the Full Access answer lifts the fence');
    A.ok(String(told(llm, 'p_KEEP_1_0')).indexOf(SECRET_F) < 0, 'and No means the second folder is not read');
  } catch (e) {
    A.ok(false, 'threw: ' + (e && e.stack || e) + (st ? '\n' + st.child.out().slice(-2000) : ''));
  } finally {
    if (st) await st.stop();
    await llm.close();
    cleanup(ws);
    for (const d of [outA, outB, outC, outE, outF]) cleanup(d);
  }
  A.report('fullaccess-midrun-reach.http.test');
})();
