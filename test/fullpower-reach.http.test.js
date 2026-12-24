/* node test/fullpower-reach.http.test.js — TURNING FULL ACCESS ON TAKES THE WHOLE COMPUTER WITH IT.

   A user, 2026-11-23: "this update has been a nightmare resetting all the permissions then setting them all back to full
   access just hasn't worked and they keep asking for permission for like everything completely ruining my already
   automated workflows". The reach fence (0.15.2) keeps a Full Access agent on TRUSTED PROJECT inside its project folders,
   TRUSTED PROJECT is every new agent's reach, and three of the ways to turn Full Access on set the asking only: a card's
   FULL ACCESS, the terminal's /yolo, and the dossier's approval pick. An agent turned on that way went on asking for every
   path outside its workspace, and was refused them in a routine. The one-time restore (test/reach-restore.http.test.js)
   repaired the agents an update had fenced; this is the rule for every agent turned on after it (sidecar/index.js
   fullAccessReach, frontend/app/app.js setAgentApproval).

   The real sidecar, booted as the desktop app runs it, over a crew that all ask first:
     CARD   trusted-project   given Full Access from an approval card (POST /api/consent, decision full)
     YOLO   trusted-project   given Full Access by the terminal's /yolo (POST /api/agent/approval, no page open)
     PAGE   trusted-project   given Full Access by the StarNet window (the roster push app.js now sends)
     GEAR   station-gear      given Full Access by /yolo: a reach the Commander chose is never moved
   Each is proved by what its runs may then do, watched and unattended, and by the words the desk was asked to confirm.
   Then the fence is shown to be a choice still: TRUSTED PROJECT picked for CARD afterwards fences it again. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs'), os = require('os'), path = require('path');
const { station, cleanup } = require('./helpers/desk-station.js');
const { seedActiveStation } = require('./helpers/station.js');
const { probeModel, told, resultOf, watchedRun, runNow, cardWords } = require('./helpers/probe-rig.js');

const SECRET = 'OUTSIDE_SECRET_' + Math.random().toString(36).slice(2);
const cut = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').slice(0, n || 300);
const note = line => console.log('OBSERVED: ' + line.replace(SECRET, '<THE OUTSIDE FILE>'));
const CREW = [
  { id: 'card', name: 'CARD', approvalMode: 'ask', executionProfile: 'trusted-project' },
  { id: 'yolo', name: 'YOLO', approvalMode: 'ask', executionProfile: 'trusted-project' },
  { id: 'page', name: 'PAGE', approvalMode: 'ask', executionProfile: 'trusted-project' },
  { id: 'gear', name: 'GEAR', approvalMode: 'ask', executionProfile: 'station-gear' }];
const rowOf = r => ({ agentId: r.id, system: 'You are ' + r.name + '.', name: r.name, model: 'test/model', provider: 'openrouter',
  role: '', approvalMode: r.approvalMode, executionProfile: r.executionProfile, skills: [], reasoningEffort: null, track: '' });

// one watched run whose approval cards are answered by `answer(prompt, runId)` (the rig's own watchedRun answers one word)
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
      if (ev.name === 'permission.prompt') { prompts.push(ev.payload); await answer(ev.payload, runId); }
    }
  }
  return { events, prompts, runId };
}

(async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'fullpower-reach-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'fullpower-reach-outside-'));
  const outsideFile = path.join(outside, 'private.txt');
  fs.writeFileSync(outsideFile, SECRET + '\n');
  seedActiveStation(ws);
  fs.writeFileSync(path.join(ws, 'agent.roster.json'), JSON.stringify({ version: 1, updatedAt: Date.now() - 86400000, agents: CREW.map(rowOf) }));

  const read = { brief: true, calls: [{ name: 'fs_read', args: { path: outsideFile } }] };
  const plans = { CARD_BEFORE: read, CARD_AFTER: read, YOLO_AFTER: read, PAGE_AFTER: read, CARD_FENCED: read,
    CARD_ASK: { brief: true, calls: [{ name: 'fs_write', args: { path: 'notes/hello.txt', content: 'hello' } }] },
    CARD_AWAY: { calls: [{ name: 'fs_read', args: { path: outsideFile } }, { name: 'fs_write', args: { path: path.join(outside, 'card-away.txt'), content: 'written unattended by CARD' } }] } };
  const llm = await probeModel('test/model', plans);
  const env = { SKYNET_OPENROUTER_BASE: llm.base, STARNET_OPENROUTER_BASE: llm.base, SKYNET_OPENROUTER_KEY: 'sk-or-v1-test-fake', STARNET_OPENROUTER_KEY: 'sk-or-v1-test-fake',
    SKYNET_DEFAULT_MODEL: 'test/model', STARNET_DEFAULT_MODEL: 'test/model', SKYNET_CONSENT_TIMEOUT_MS: '8000', STARNET_CONSENT_TIMEOUT_MS: '8000' };
  const stored = () => JSON.parse(fs.readFileSync(path.join(ws, 'agent.roster.json'), 'utf8'));
  const disk = id => { const a = (stored().agents || []).find(x => x.agentId === id) || {}; return [a.approvalMode, a.executionProfile]; };
  const sawSecret = id => String(told(llm, id)).indexOf(SECRET) >= 0;
  let st = null;
  try {
    st = await station(ws, env, 'desktop');
    A.eq(CREW.map(r => disk(r.id)), [['ask', 'trusted-project'], ['ask', 'trusted-project'], ['ask', 'trusted-project'], ['ask', 'station-gear']], 'setup: the whole crew asks first, three on the default reach');

    // ---- 0. before: CARD asks about a file outside its folders ----
    const before = await watchedRun(st, { agentId: 'card', key: 'CARD_BEFORE', decision: 'deny' });
    note('CARD before, watched fs_read outside: cards=' + before.prompts.length + ' [' + cardWords(before.prompts) + ']');
    A.ok(before.prompts.length >= 1 && !sawSecret('p_CARD_BEFORE_0_0'), 'before: CARD asks before reading a file outside its folders, and No means no');

    // ---- 1. a card's FULL ACCESS: the desk is told the reach moves, and it does ----
    let asked = null, answered = null;
    const granted = await watchedWith(st, { agentId: 'card', key: 'CARD_ASK' }, async (prompt, runId) => {
      const body = { runId, promptId: prompt.promptId, decision: 'full' };
      const first = await st.call(st.API, 'POST', '/api/consent', body);
      asked = (first.body && first.body.deskConfirm) || { status: first.status };
      answered = await st.viaDesk('POST', '/api/consent', body);
    });
    note('the card\'s FULL ACCESS asks the desk: ' + JSON.stringify([asked && asked.title, asked && asked.verb, cut(asked && asked.summary, 420)]));
    A.eq(granted.prompts.length, 1, 'CARD (ask first) raised one approval card for its write');
    A.ok(asked && /give Full Access/.test(String(asked.title)) && /Its reach becomes THIS COMPUTER/.test(String(asked.summary)) && /no longer only its project folders/.test(String(asked.summary)),
      'the desk confirmation for FULL ACCESS says the reach becomes THIS COMPUTER');
    A.ok(answered && answered.status === 200 && answered.body && answered.body.approvalMode === 'full', 'confirmed at the desk, the answer is FULL ACCESS: ' + JSON.stringify(answered && answered.body).slice(0, 200));
    A.eq(disk('card'), ['full', 'this-computer'], 'the sealed roster holds CARD at Full Access on THIS COMPUTER');
    const after = await watchedRun(st, { agentId: 'card', key: 'CARD_AFTER', decision: 'deny' });
    note('CARD after the card\'s FULL ACCESS, watched fs_read outside: cards=' + after.prompts.length + ' model told: ' + cut(told(llm, 'p_CARD_AFTER_0_0'), 60));
    A.eq(after.prompts.length, 0, 'CARD now reads a file outside its workspace with no card');
    A.ok(sawSecret('p_CARD_AFTER_0_0'), 'and the content reaches the model');
    const job = await st.call(st.API, 'POST', '/api/cron', { name: 'away card', prompt: 'Read the note and save a copy. PROBE[CARD_AWAY]', schedule: 'every 6h', agentId: 'card' });
    A.eq(job.status, 200, 'a routine for CARD is created: ' + JSON.stringify(job.body).slice(0, 160));
    await runNow(st, job.body.job.id);
    note('CARD unattended: read -> ' + cut(told(llm, 'p_CARD_AWAY_0_0'), 60) + ' | write on disk: ' + fs.existsSync(path.join(outside, 'card-away.txt')));
    A.ok(sawSecret('p_CARD_AWAY_0_0') && fs.existsSync(path.join(outside, 'card-away.txt')), 'unattended (a routine, Run Now) CARD reads and writes outside its workspace: the automated work runs');

    // ---- 2. the terminal's /yolo with no page open ----
    const yoloAsk = await st.call(st.API, 'POST', '/api/agent/approval', { agentId: 'yolo', mode: 'full' });
    const yq = (yoloAsk.body && yoloAsk.body.deskConfirm) || {};
    note('/yolo asks the desk: ' + JSON.stringify([yq.title, cut(yq.summary, 320)]));
    A.ok(yoloAsk.status === 403 && /Its reach becomes THIS COMPUTER/.test(String(yq.summary)), '/yolo for an agent on TRUSTED PROJECT says at the desk that the reach becomes THIS COMPUTER');
    const yolo = await st.viaDesk('POST', '/api/agent/approval', { agentId: 'yolo', mode: 'full' });
    A.ok(yolo.status === 200 && yolo.body && yolo.body.ok === true && yolo.body.executionProfile === 'this-computer', 'confirmed, the route answers with the reach it set: ' + JSON.stringify(yolo.body));
    A.eq(disk('yolo'), ['full', 'this-computer'], 'the sealed roster holds YOLO at Full Access on THIS COMPUTER');
    const ya = await watchedRun(st, { agentId: 'yolo', key: 'YOLO_AFTER', decision: 'deny' });
    A.ok(ya.prompts.length === 0 && sawSecret('p_YOLO_AFTER_0_0'), 'YOLO reads outside its workspace with no card (cards: ' + ya.prompts.length + ')');

    // ---- 3. a reach the Commander chose is never moved ----
    const gearAsk = await st.call(st.API, 'POST', '/api/agent/approval', { agentId: 'gear', mode: 'full' });
    const gq = (gearAsk.body && gearAsk.body.deskConfirm) || {};
    A.ok(gearAsk.status === 403 && !/THIS COMPUTER/.test(String(gq.summary)), 'Full Access for an agent on STATION GEAR is asked as before, with no word of a reach change');
    const gear = await st.viaDesk('POST', '/api/agent/approval', { agentId: 'gear', mode: 'full' });
    A.ok(gear.status === 200 && gear.body && gear.body.executionProfile === undefined, 'and the answer names no reach: ' + JSON.stringify(gear.body));
    A.eq(disk('gear'), ['full', 'station-gear'], 'GEAR is Full Access and still on STATION GEAR');

    // ---- 4. the StarNet window: one roster push, one question, both named ----
    let stamp = Date.now();
    const now = () => CREW.map(r => { const d = disk(r.id); return Object.assign({}, r, { approvalMode: d[0], executionProfile: d[1] }); });
    const raised = now().map(r => r.id === 'page' ? Object.assign({}, r, { approvalMode: 'full', executionProfile: 'this-computer' }) : r);
    const pageAsk = await st.call(st.API, 'POST', '/api/roster', { updatedAt: ++stamp, agents: raised.map(rowOf), raise: ['page'] });
    const pq = (pageAsk.body && pageAsk.body.deskConfirm) || {};
    note('the window\'s FULL POWER pick asks the desk: ' + JSON.stringify([pq.title, cut(pq.summary, 200)]));
    A.ok(pageAsk.status === 403 && /FULL ACCESS and the .*THIS COMPUTER.* profile\?/i.test(String(pq.summary)), 'the page\'s push (Full Access and THIS COMPUTER, naming the raise) is asked as ONE question naming both');
    const pagePush = await st.viaDesk('POST', '/api/roster', { updatedAt: ++stamp, agents: raised.map(rowOf), raise: ['page'] });
    A.ok(pagePush.status === 200 && !(pagePush.body && (pagePush.body.clamped || pagePush.body.profileClamped)), 'confirmed once, the push is accepted with nothing clamped: ' + JSON.stringify(pagePush.body));
    A.eq(disk('page'), ['full', 'this-computer'], 'the sealed roster holds PAGE at Full Access on THIS COMPUTER');
    const pa = await watchedRun(st, { agentId: 'page', key: 'PAGE_AFTER', decision: 'deny' });
    A.ok(pa.prompts.length === 0 && sawSecret('p_PAGE_AFTER_0_0'), 'PAGE reads outside its workspace with no card (cards: ' + pa.prompts.length + ')');
    // the page's push after a card's FULL ACCESS (the station already holds it): accepted with no question at all
    const echo = await st.call(st.API, 'POST', '/api/roster', { updatedAt: ++stamp, agents: now().map(rowOf), raise: ['card'] });
    A.ok(echo.status === 200 && !(echo.body && (echo.body.clamped || echo.body.profileClamped)), 'the page\'s own push of what a card already gave (CARD, Full Access, THIS COMPUTER) asks nothing: ' + JSON.stringify(echo.body));

    // ---- 5. the fence is a choice still: TRUSTED PROJECT picked for CARD afterwards is obeyed ----
    const fencedRows = now().map(r => r.id === 'card' ? Object.assign({}, r, { executionProfile: 'trusted-project' }) : r);
    const fence = await st.viaDesk('POST', '/api/roster', { updatedAt: ++stamp, agents: fencedRows.map(rowOf), raiseProfile: ['card'] });
    A.ok(fence.status === 200, 'TRUSTED PROJECT picked for CARD in its dossier and confirmed at the desk is accepted: ' + JSON.stringify(fence.body));
    A.eq(disk('card'), ['full', 'trusted-project'], 'CARD is Full Access on TRUSTED PROJECT, by choice');
    // The old fallback treated these two profiles as narrow under every posture.
    // Neither a stale save nor a mismatched confirmation may unlock local access.
    const tryProfile = (target, explicit = true) => ({
      updatedAt: ++stamp, agents: now().map(r => rowOf(r.id === 'card' ? { ...r, executionProfile: target } : r)),
      ...(explicit ? {raiseProfile:['card']} : {})
    });
    const background = await st.call(st.API, 'POST', '/api/roster', tryProfile('station-gear', false));
    A.ok(background.status === 200 && background.body.profileClamped?.includes('card'), 'a silent fallback is clamped');
    A.eq(disk('card'), ['full','trusted-project'], 'a stale copy cannot grant local authority');
    for (const next of ['station-gear','safe-cell']) {
      const raised = await st.call(st.API, 'POST', '/api/roster', tryProfile(next));
      const text = raised.body?.deskConfirm?.summary || '';
      A.ok(raised.status === 403 && text.includes('CARD') && text.includes('local files') &&
        text.includes(next === 'safe-cell' ? 'commands blocked' : 'screen control and commands'), 'the desk sees the actual '+next+' change');
      A.eq(disk('card'), ['full','trusted-project'], 'no local authority without approval');
    }
    const moved = await st.viaDesk('POST','/api/roster',tryProfile('safe-cell'));
    A.eq([moved.status,disk('card')], [200,['full','safe-cell']], 'one reviewed move to Safe Cell');
    const unblock = await st.call(st.API,'POST','/api/roster',tryProfile('station-gear'));
    A.ok(unblock.status === 403 && /run local commands/.test(unblock.body.deskConfirm?.summary), 'leaving Safe Cell asks to lift the command block');
    const back = await st.viaDesk('POST','/api/roster',tryProfile('trusted-project'));
    A.eq([back.status,disk('card')], [200,['full','trusted-project']], 'one reviewed return to the original fence');
    const kept = await watchedRun(st, { agentId: 'card', key: 'CARD_FENCED', decision: 'deny' });
    note('CARD on TRUSTED PROJECT by choice, watched fs_read outside: cards=' + kept.prompts.length);
    A.ok(kept.prompts.length === 1 && !sawSecret('p_CARD_FENCED_0_0'), 'and the fence holds it: one folder card, the read fails on No');

    // ---- 6. it lasts: a restart keeps every reach as it was left ----
    await st.stop(); st = null;
    st = await station(ws, Object.assign({ STARNET_AUTHORITY_SEALED: '1', SKYNET_AUTHORITY_SEALED: '1' }, env), 'desktop');
    A.eq([disk('card'), disk('yolo'), disk('page'), disk('gear')], [['full', 'trusted-project'], ['full', 'this-computer'], ['full', 'this-computer'], ['full', 'station-gear']],
      'after a restart: CARD keeps the fence it was given back, YOLO and PAGE keep the whole computer, GEAR keeps STATION GEAR');
    const again = await watchedRun(st, { agentId: 'yolo', key: 'YOLO_AFTER', decision: 'deny' });
    A.eq(again.prompts.length, 0, 'after the restart YOLO still reads outside its workspace with no card');
    // Crew Access is a single sealed roster write. The server asks for both
    // axes together and binds the proof to the current agents and the preset.
    const crewBody = preset => ({ crewAccess: { preset, members: now().map(r =>
      ({ agentId: r.id, name: r.name, approvalMode: r.approvalMode, executionProfile: r.executionProfile })) } });
    const previous = stored();
    const crewPost = (body, extra) => st.call(st.API, 'POST', '/api/roster', body, extra);
    const careful = await crewPost(crewBody('careful'));
    A.ok(careful.status === 200 && careful.body.crewAccess.length === CREW.length &&
      now().every(r => r.approvalMode === 'ask') &&
      now().map(r=>r.executionProfile).join() === 'trusted-project,this-computer,this-computer,station-gear', 'turning off Full Access moves no reach');
    const saved = stored(), open = crewBody('open');
    const outsider = await st.call(st.CLIENT, 'POST', '/api/roster', open);
    A.ok(outsider.status === 403 && !outsider.body.deskConfirm, 'client tokens cannot request the crew-wide raise');
    const missing = crewBody('open'); missing.crewAccess.members.pop();
    const duplicate = crewBody('open'); duplicate.crewAccess.members[0] = duplicate.crewAccess.members[1];
    for (const bad of [missing, duplicate]) A.ok((await crewPost(bad)).status === 409, 'a stale or repeated crew member stops the request');
    const challenge = await crewPost(open), ch = challenge.body.deskConfirm || {};
    A.ok(challenge.status === 403 && ch.action === 'crew-access' && /Trusted Project → THIS COMPUTER/.test(ch.summary) &&
      /Station Gear kept/.test(ch.summary) &&
      CREW.every(a => ch.summary.includes(a.name)), 'one confirmation names the crew and both permissions');
    A.eq(stored(), saved, 'no member changes before the native confirmation');
    const yes = await st.call(st.IPC, 'POST', '/api/desk/approve', {id: ch.id, title: ch.title, summary: ch.summary, verb: ch.verb});
    A.ok(yes.status === 200, 'the exact native desk confirmation succeeds');
    const proof = { 'X-StarNet-Desk-Proof': ch.id };
    A.ok((await crewPost(crewBody('balanced'), proof)).status === 403, 'a confirmed crew preset cannot authorize another preset');
    A.ok((await crewPost(open, proof)).status === 403, 'a spent proof cannot be replayed');
    A.eq(stored(), saved, 'refusals never grant partial authority');
    const exact = await st.viaDesk('POST', '/api/roster', open);
    A.ok(exact.status === 200 && exact.body.crewAccess.length === CREW.length &&
      now().every(r => r.approvalMode === 'full' && r.executionProfile === (r.id==='gear'?'station-gear':'this-computer')), 'one desk proof saves every row and keeps Station Gear');
    const accepted = stored();
    A.eq(accepted.agents.map(a => a.system), previous.agents.map(a => a.system), 'crew access leaves instructions untouched');
    A.ok((await crewPost(crewBody('open'))).status === 200, 'reselecting the current level needs no proof');
    A.eq(stored(), accepted, 'no duplicate write on reselect');
    // the window then sends each agent's instructions rewritten for its new access (app.js restateAccess): no second question
    const newText = now().map(r => Object.assign(rowOf(r), { system: 'You are ' + r.name + '.\n\nAUTHORITY — FULL POWER: work without asking.' }));
    const rewritten = await st.call(st.API, 'POST', '/api/roster', { updatedAt: Date.now() + 60000, agents: newText, keepFull: CREW.map(r => r.id) });
    A.ok(rewritten.status === 200 && !rewritten.body.clamped && !rewritten.body.profileClamped, 'the rewritten instructions are taken with no question at the desk: ' + JSON.stringify(rewritten.body));
    A.ok(stored().agents.every(a => a.approvalMode === 'full' && /AUTHORITY — FULL POWER/.test(a.system)), 'and every agent keeps Full Access with them');
    await st.stop(); st = null;
    st = await station(ws, Object.assign({ STARNET_AUTHORITY_SEALED: '1', SKYNET_AUTHORITY_SEALED: '1' }, env), 'desktop');
    A.ok(now().every(r => r.approvalMode === 'full' && r.executionProfile === (r.id==='gear'?'station-gear':'this-computer')), 'the sealed mixed crew change survived a restart');
    const recovered = await watchedRun(st, { agentId: 'card', key: 'CARD_FENCED', decision: 'deny' });
    A.eq(recovered.prompts.length, 0, 'a previously fenced crew member reads the same outside file without a prompt after restart');
    // CHECK WITH ME takes the crew all the way back, as in 0.16.0: Full Access goes off first, then the reach. Less needs no question.
    A.ok((await crewPost(crewBody('careful'))).status === 200 && now().every(r => r.approvalMode === 'ask' && r.executionProfile === (r.id==='gear'?'station-gear':'this-computer')), 'first press: everybody asks, nothing else moves');
    A.ok((await crewPost(crewBody('careful'))).status === 200 && now().every(r => r.approvalMode === 'ask' && r.executionProfile === 'station-gear'), 'then: only what is placed on the station');
    const folders = await crewPost(crewBody('balanced'));
    A.ok(folders.status === 403 && /Station Gear → TRUSTED PROJECT/.test(folders.body.deskConfirm.summary) && now().every(r => r.executionProfile === 'station-gear'), 'LET IT WORK asks before it opens the project folders');
    A.ok((await st.viaDesk('POST', '/api/roster', crewBody('balanced'))).status === 200 && now().every(r => r.executionProfile === 'trusted-project'), 'a yes opens them');
    A.ok((await crewPost(crewBody('careful'))).status === 200 && now().every(r => r.approvalMode === 'ask' && r.executionProfile === 'station-gear'), 'and CHECK WITH ME takes them away again without a question');
    void resultOf;
  } catch (e) {
    A.ok(false, 'threw: ' + (e && e.stack || e) + (st ? '\n' + st.child.out().slice(-2500) : ''));
  } finally {
    if (st) await st.stop();
    await llm.close();
    cleanup(ws); cleanup(outside);
  }
  A.report('fullpower-reach.http.test');
})();
