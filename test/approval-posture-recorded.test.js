/* node test/approval-posture-recorded.test.js — an agent's approval posture on screen is the one the station RECORDED.

   Found live by sweep/safecell (2026-10-20): with the sidecar's roster write failing (EPERM on agent.roster.json —
   the disk-full / locked-file class; the same result as a station that is unreachable for the click), taking Full
   Power BACK in SETTINGS › PERMISSIONS repainted the row "CHECK WITH ME — Before it writes a file, runs a command, or
   reaches outside, it stops and waits for your yes" while agent.roster.json still said approvalMode:"full" and the very
   next watched fs.write and an /api/autonomy/write both ran with no prompt. setAgentApproval fired pushRoster() and
   returned true without ever looking at the push's answer.

   app.js is a browser-flow IIFE (not node-loadable), so — like agent-config-target.test.js — the function is extracted
   from the source and EXECUTED against a stub station. Locked: a refused push reverts the posture to what the station
   still holds, repaints, and says so; an accepted push keeps it; a newer choice is never clobbered by an older push's
   failure; a posture the station already recorded itself (the permission card's FULL ACCESS) is never reverted. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const { readFrontendFile } = require('./helpers/frontend-source.js');

const appjs = readFrontendFile('frontend/app/app.js');
const m = appjs.match(/function setAgentApproval\([^)]*\) \{[\s\S]*?\n  \}/);
A.ok(m, 'setAgentApproval found in app.js');
if (!m) { A.report('approval-posture-recorded.test'); process.exit(); }

function station(pushOk) {
  const a = { id: 'agent', name: 'NOVA', approvalMode: 'full' };
  const spies = { persist: 0, setRoster: 0, notes: [] };
  let resolvePush;
  const pushed = new Promise(r => { resolvePush = r; });
  const env = {
    agents: new Map([['agent', a]]), agent: a,
    pushRoster: () => pushed, persist: () => { spies.persist++; }, liveAgents: () => [a],
    StationUI: { setRoster: () => { spies.setRoster++; }, notify: (t, k) => { spies.notes.push([t, k]); } },
    // save-latch-kill: the notice says what the station said when it refused (app.js rosterRefusalWords; roster-push-base.test.js)
    rosterRefusalWords: () => 'Try again once the station is reachable.'
  };
  // eslint-disable-next-line no-new-func
  const fn = new Function('agents', 'agent', 'pushRoster', 'persist', 'liveAgents', 'StationUI', 'rosterRefusalWords', m[0] + '\nreturn setAgentApproval;')(
    env.agents, env.agent, env.pushRoster, env.persist, env.liveAgents, env.StationUI, env.rosterRefusalWords);
  return { fn, a, spies, settle: async () => { resolvePush(pushOk); for (let i = 0; i < 5; i++) await Promise.resolve(); } };
}

(async () => {
  {
    const s = station(false);
    A.ok(s.fn('agent', 'ask'), 'the change is attempted (sync contract: truthy for a known agent)');
    A.eq(s.a.approvalMode, 'ask', 'optimistic while the push is in flight');
    await s.settle();
    A.eq(s.a.approvalMode, 'full', 'a REFUSED push puts back the posture the station still enforces');
    A.ok(s.spies.setRoster >= 1, 'and repaints every roster readout (dossier, PERMISSIONS crew rows)');
    A.ok(s.spies.notes.some(([t, k]) => k === 'bad' && /did not record/i.test(t) && /NOVA still has FULL ACCESS/.test(t)), 'and says so: ' + JSON.stringify(s.spies.notes));
  }
  {
    const s = station(true);
    s.fn('agent', 'ask');
    await s.settle();
    A.eq(s.a.approvalMode, 'ask', 'an accepted push keeps the new posture');
    A.eq(s.spies.notes.length, 0, 'and raises no alarm');
  }
  {
    const s = station(false);
    s.fn('agent', 'ask');
    s.a.approvalMode = 'full';   // a newer choice landed before the old push answered
    s.fn('agent', 'ask');
    s.a.approvalMode = 'ask';
    await s.settle();
    A.eq(s.a.approvalMode, 'full', 'both refused pushes leave the recorded posture');
  }
  {
    const s = station(false);
    s.a.approvalMode = 'ask';
    s.fn('agent', 'full', { recorded: true });   // the permission card's FULL ACCESS: the station persisted it first
    await s.settle();
    A.eq(s.a.approvalMode, 'full', 'a posture the station already recorded is never reverted by a failed mirror push');
    A.eq(s.spies.notes.length, 0, 'and no false alarm is raised for it');
  }
  {
    const s = station(true);
    A.eq(s.fn('nobody', 'ask'), false, 'an unknown agent is refused');
  }
  /* /yolo SAYS WHAT THE STATION RECORDED (0.17 sweep F6). It printed "The agent will NOT pause" the moment the change was asked
     for, while the desk was still asking the Commander to confirm it. The real command over the real setter: */
  const chatSrc = readFrontendFile('frontend/app/chat.js');
  const yolo = (s, open) => {
    const lines = [], ws = { id: 'w1' }, App = { setApproval: s.fn, applyConfig: patch => { s.a.approvalMode = patch.approvalMode; }, currentAgent: () => s.a };
    const run = new Function('activeAgent', 'App', 'localLine', 'applyAgentPatch', 'where', A.fnBody(chatSrc, 'function yoloCommand(').replace(/\bactiveWs\b/g, 'where.ws') + '\nreturn yoloCommand;')(
      () => s.a, App, t => { lines.push(t); }, patch => { App.applyConfig(patch); return true; }, open || (open = { ws }));
    return { lines, run };
  };
  {
    const s = station(true); s.a.approvalMode = 'ask'; s.a.executionProfile = 'trusted-project';
    const y = yolo(s); y.run('');
    A.eq(y.lines, [], 'nothing is claimed while the desk still asks');
    await s.settle();
    A.ok(y.lines.length === 1 && /ask first → run without prompts/.test(y.lines[0]) && /THIS COMPUTER/.test(y.lines[0]), 'confirmed: the change, and the reach that moved with it — ' + y.lines);
  }
  {
    const s = station(false); s.a.approvalMode = 'ask';
    const y = yolo(s); y.run('on'); await s.settle();
    A.ok(y.lines.length === 1 && /^Approval mode unchanged: ask first\./.test(y.lines[0]) && /Try again once the station is reachable/.test(y.lines[0]), '"on" that was refused says it still asks first, and why — ' + y.lines);
    A.eq(s.a.approvalMode, 'ask', 'and it does');
  }
  {
    const s = station(false);
    const y = yolo(s); y.run('off'); await s.settle();
    A.ok(y.lines.length === 1 && /^Approval mode unchanged: run without prompts\./.test(y.lines[0]), '"off" the station did not take says the agent still runs without prompts — ' + y.lines);
  }
  {
    // the station accepted the push and kept this agent ask-first (body.clamped: settleRefusedRaise put the row back)
    const s = station(true); s.a.approvalMode = 'ask';
    const y = yolo(s); y.run('on'); s.a.approvalMode = 'ask'; await s.settle();
    A.ok(y.lines.length === 1 && /^Approval mode unchanged: ask first\./.test(y.lines[0]), 'a raise the station kept back is not called done — ' + y.lines);
  }
  {
    const s = station(true), y = yolo(s); y.run('on');
    A.eq(y.lines, ['Approval mode unchanged: run without prompts.'], 'already so: said at once, nothing is sent');
  }
  {
    const s = station(true), open = { ws: { id: 'w1' } }; s.a.approvalMode = 'ask';
    const y = yolo(s, open); y.run('on'); open.ws = { id: 'w2' }; await s.settle();
    A.eq(y.lines, [], 'the answer is not printed into another chat you opened meanwhile');
  }
  // the permission card passes { recorded: true } (the sidecar persisted Full Access before answering)
  const chat = readFrontendFile('frontend/app/chat.js');
  A.ok(/App\.setApproval\([^\n]+, 'full', \{ recorded: true \}\)/.test(chat), 'the permission card marks its FULL ACCESS as already recorded');
  A.report('approval-posture-recorded.test');
})();
