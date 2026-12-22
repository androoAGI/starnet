/* node test/access-instructions.page.test.js — AN AGENT IS TOLD THE ACCESS IT HAS.

   Every agent's instructions carry one line about its access (app.js approvalClause): ask first, Full Power, Full Power
   inside the project folders, or Full Power on a remote machine. That line is part of a stored text, and changing the
   access in Permissions, in the dossier or in another window left the old one there until StarNet restarted: an agent
   taken off Full Access was still told never to ask, and one given it was still told to wait for approval (0.17 review C7).

   What this runs: the shipped window code over a stub station (test/helpers/access-page.js). Every check reads the
   text the next COMMS message carries, and the text the station holds for delegated and scheduled work. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const path = require('node:path');
const { accessPage } = require('./helpers/access-page.js');

const CREW = () => [
  { id: 'agent', name: 'NOVA', approvalMode: 'ask', executionProfile: 'trusted-project' },
  { id: 'b', name: 'BOB', approvalMode: 'ask', executionProfile: 'trusted-project' },
  { id: 'g', name: 'GEAR', approvalMode: 'ask', executionProfile: 'station-gear' },
  { id: 'r', name: 'REMY', approvalMode: 'ask', executionProfile: 'remote-ssh' }];
// what the instructions say, read back from their own access line
const says = text => {
  const found = String(text || '').match(/\n\n(?:AUTHORITY|APPROVAL) — [^:\n]*(?=:)/g) || [];
  return found.length === 1 ? found[0].trim().replace(/^.* — /, '') : JSON.stringify(found);
};
const FULL = 'FULL POWER', ASK = 'ASK FIRST', FENCED = 'FULL POWER INSIDE YOUR PROJECT FOLDERS', REMOTE = 'FULL POWER ON YOUR REMOTE MACHINE';
const open = { id: 'open' }, careful = { id: 'careful' }, balanced = { id: 'balanced' };

(async () => {
  // ---- 1. one agent, from Permissions or its dossier, both ways ----
  {
    const w = accessPage({ crew: CREW() });
    A.eq(await w.boot(), true, 'setup: the window pushes its crew');
    w.focus('b');
    A.eq([says(w.nextSystem()), says(w.held('b').system)], [ASK, ASK], 'setup: BOB asks first, and is told so');
    A.eq(await w.config.setCrewAccess([w.agent('b')], open, true), '', 'BOB is given Full Access');
    A.eq(says(w.nextSystem()), FULL, 'the next message to BOB says Full Power');
    await w.settle();
    A.eq(says(w.held('b').system), FULL, 'and so does the text the station holds for his delegated and scheduled work');
    A.eq(w.dialogs.length, 1, 'the desk was asked once, for the change itself');
    A.eq([says(w.agent('agent').systemPrompt), says(w.held('agent').system)], [ASK, ASK], 'NOVA was not touched');
    A.eq(await w.config.setCrewAccess([w.agent('b')], careful, true), '', 'BOB is taken off Full Access');
    A.eq(says(w.nextSystem()), ASK, 'the next message to BOB says to ask first');
    await w.settle();
    A.eq([w.held('b').approvalMode, says(w.held('b').system)], ['ask', ASK], 'and the station holds the same');
    A.eq(w.dialogs.length, 1, 'taking access away asks nothing at the desk');
  }

  // ---- 2. the whole crew, both ways, each agent by its own reach ----
  {
    const w = accessPage({ crew: CREW() });
    await w.boot();
    A.eq(await w.config.setCrewAccess([...w.live.values()], open), '', 'the whole crew is given Full Access');
    await w.settle();
    A.eq([...w.live.keys()].map(id => says(w.held(id).system)), [FULL, FULL, FULL, REMOTE], 'every agent is told Full Power, and REMY that it is on the remote machine only');
    A.eq(says(w.nextSystem()), FULL, 'NOVA, the one on screen, is told in the next message');
    A.eq(await w.config.setCrewAccess([...w.live.values()], balanced), '', 'and taken off it again');
    await w.settle();
    A.eq([...w.live.keys()].map(id => says(w.held(id).system)), [ASK, ASK, ASK, ASK], 'every agent asks first again');
    A.eq(says(w.nextSystem()), ASK, 'and so does the next message');
  }

  // ---- 3. a refused change leaves the instructions as they were ----
  {
    const w = accessPage({ crew: CREW() });
    await w.boot();
    w.desk = 'no';
    A.ok(await w.config.setCrewAccess([w.agent('agent')], open, true), 'setup: the change is not confirmed');
    await w.settle();
    A.eq([says(w.nextSystem()), says(w.held('agent').system)], [ASK, ASK], 'NOVA is still told to ask first');
  }

  // ---- 4. the exact reach under Full Access: the fence and the way back ----
  {
    const w = accessPage({ crew: CREW() });
    await w.boot();
    await w.config.setCrewAccess([w.agent('agent')], open, true);
    await w.settle();
    A.eq(await w.app.setAgentExecutionProfile('agent', 'trusted-project'), true, 'setup: NOVA is kept to her project folders');
    A.eq([says(w.nextSystem()), says(w.held('agent').system)], [FENCED, FENCED], 'she is told her Full Power stops at the project folders');
    A.eq(await w.app.setAgentExecutionProfile('agent', 'this-computer'), true, 'setup: and given the whole computer again');
    A.eq([says(w.nextSystem()), says(w.held('agent').system)], [FULL, FULL], 'and told so');
    w.desk = 'no';
    A.eq(await w.app.setAgentExecutionProfile('agent', 'trusted-project'), false, 'setup: a reach the desk refuses is not taken');
    await w.settle();
    A.eq([w.agent('agent').executionProfile, says(w.nextSystem())], ['this-computer', FULL], 'and her instructions stay as they were');
  }

  // ---- 5. FULL ACCESS from an approval card, and /yolo's pick refused at the desk ----
  {
    const w = accessPage({ crew: CREW() });
    await w.boot();
    Object.assign(w.held('agent'), { approvalMode: 'full', executionProfile: 'this-computer' });   // the station recorded the card itself
    w.app.setAgentApproval('agent', 'full', { recorded: true });
    A.eq(says(w.nextSystem()), FULL, 'a card\'s FULL ACCESS: the next message says Full Power');
    await w.settle();
    A.eq(says(w.held('agent').system), FULL, 'and the station holds the same');
    w.desk = 'no';
    w.app.setAgentApproval('b', 'full');
    await w.settle();
    A.eq([w.agent('b').approvalMode, w.agent('b').executionProfile, says(w.agent('b').systemPrompt)], ['ask', 'trusted-project', ASK], 'a pick the desk refuses leaves BOB asking first, and told so');
    w.app.persist(); await w.settle();
    A.eq(says(w.held('b').system), ASK, 'on the station too');
  }

  // ---- 6. a window whose own copy says more than the station gave: the station keeps its own, and so do the instructions ----
  {
    const crew = CREW();
    Object.assign(crew[0], { approvalMode: 'full', executionProfile: 'remote-ssh' });
    crew[1].approvalMode = 'full';
    const w = accessPage({ crew });
    w.held('agent').executionProfile = 'station-gear';   // the station: NOVA on Station Gear, BOB asks first
    w.held('b').approvalMode = 'ask';
    await w.boot(); await w.settle();
    A.eq([w.agent('agent').executionProfile, w.agent('b').approvalMode], ['station-gear', 'ask'], 'setup: the window took what the station kept');
    A.eq([says(w.nextSystem()), says(w.held('agent').system)], [FULL, FULL], 'NOVA is told the reach she has, not the remote machine she was never given');
    A.eq([says(w.agent('b').systemPrompt), says(w.held('b').system)], [ASK, ASK], 'and BOB is told to ask first');
    const pushes = w.posts.length;
    await w.settle();
    A.ok(pushes <= 3 && w.posts.length === pushes, 'put right in one more push, and then it stops (' + pushes + ')');
  }

  // ---- 7. changed in another window: this one follows, and posts nothing over it ----
  {
    const w = accessPage({ crew: CREW() });
    await w.boot();
    Object.assign(w.held('agent'), { approvalMode: 'full', executionProfile: 'this-computer' });
    const posts = w.posts.length;
    A.ok(await w.config.readCrewAccess([...w.live.values()], () => true), 'setup: Permissions reads the new access');
    A.eq([w.agent('agent').approvalMode, says(w.nextSystem())], ['full', FULL], 'the next message says what the other window set');
    await w.settle();
    A.eq(w.posts.slice(posts).map(p => p.method), ['GET'], 'and this window sent nothing over the newer crew list');
  }

  // ---- 8. a run in progress is left alone: only the text a later message will carry is replaced ----
  {
    const chat = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'chat.js'), 'utf8');
    A.ok(/\n {2}function setSystem\(s\) \{ system = s; \}\n/.test(chat), 'COMMS only stores the new instructions: it sends, stops and steers nothing');
    const w = accessPage({ crew: CREW() });
    await w.boot();
    w.focus('b');
    const running = w.nextSystem();   // what a run in progress was sent with
    await w.config.setCrewAccess([w.agent('b')], open, true);
    A.ok(says(running) === ASK && says(w.nextSystem()) === FULL, 'the run keeps the text it started with, the next one gets the new text');
    await w.settle();
    A.eq(w.posts.filter(p => p.path !== '/api/roster' && p.path !== '/api/execution-profiles'), [], 'nothing but the crew list was sent to the station');
  }
  A.report('access-instructions.page.test');
})().catch(e => { console.error(e); process.exitCode = 1; });
