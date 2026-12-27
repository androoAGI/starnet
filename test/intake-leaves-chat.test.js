'use strict';
/* test/intake-leaves-chat.test.js — the profile interview belongs to the chat it was started in (12-24, Codex OV17).
   While it asks, the message box feeds the profile. Another agent picked in that moment took the question off the screen and
   left the box as it was: "summarize the timeline", meant for MIRA, was written into the profile as something the person had
   said about themselves, and no agent ever got it. The real COMMS page (test/helpers/chat-rig.js) with the real intake.js,
   interview.js and typewriter, only typing faster. */
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const A = require('./_assert.js');
const rig = require('./helpers/chat-rig.js');
const read = f => fs.readFileSync(path.join(__dirname, '../frontend/app', f), 'utf8');

async function start() {
  const station = rig.makeStation(), p = await rig.open({ station });
  for (const f of ['interview.js', 'intake.js']) vm.runInContext(read(f), p.ctx, { filename: f });
  const Intake = p.get('Intake'), first = p.get('Interview').plan({ skip: [] })[0], real = p.Chat.typeLine, seen = { said: [], left: 0 };
  p.Chat.typeLine = (segs, done) => real(segs.map(s => ({ text: s.text, cps: 1e6, holdAfter: 0 })), done);
  const log = () => p.log(), until = async (ok, what) => { for (let i = 0; i < 400 && !ok(); i++) await p.sleep(10); A.ok(ok(), what); };
  const own = p.input.placeholder;
  return Object.assign(p, { Intake, first, seen, own, until, station,
    begin: () => Intake.start({ onCommit: b => seen.said.push(b.text), onLeave: () => { seen.left++; } }),
    asked: () => log().includes(first.ask) && /leave interview/.test(log()),
    greeted: () => /one second, Commander/.test(log()),
    runs: () => station.runs.map(r => [r.agent, r.said]) });
}
const TASK = 'summarize the timeline for tomorrow';

(async () => {
  { // the question stands and another agent is picked
    const p = await start(), a = p.chat('First', 'agent'), b = p.chat('Second', 'mira'); await p.go(a);
    A.ok(p.begin(), 'the interview starts'); await p.until(p.asked, 'its first question and the choices are on the screen');
    A.eq(p.input.placeholder, 'answer here, or “skip”', 'the box says it takes the answer');
    p.App.selectAgent('mira'); await p.settle();
    A.eq([p.now().id, p.Intake.isRunning(), p.seen.left, p.input.placeholder], [b.id, false, 1, p.own], 'MIRA is on the screen: the interview has ended, once, and the box has its own words again');
    await p.send(TASK);
    A.eq([p.runs(), p.seen.said, p.box()], [[['mira', TASK]], [], ''], 'what is typed next goes to MIRA and not into the profile');
    await p.station.runs[0].end('done'); await p.sleep(800); await p.settle();
    A.ok(!/one second, Commander|leave interview|no problem/.test(p.log()) && !p.log().includes(p.first.ask), 'nothing of the interview is written in her chat, no goodbye either');
    await p.go(a); await p.send('and you?');
    A.eq([p.runs().filter(r => r[0] === 'agent'), p.seen.said], [[['agent', 'and you?']], []], 'back in the first chat: an ordinary message');
  }
  { // it is left while the opening line is still being typed, or before the first question
    const p = await start(), a = p.chat('First', 'agent'), b = p.chat('Second', 'mira'); await p.go(a);
    p.begin(); await p.until(p.greeted, 'the opening line is written');
    p.App.openWorkstream(b.id); await p.settle(); await p.send(TASK);
    A.eq([p.Intake.isRunning(), p.runs(), p.box()], [false, [['mira', TASK]], ''], 'the task is sent, it does not come back into the box');
    await p.sleep(1200); await p.settle();
    A.ok(!p.log().includes(p.first.ask) && !/leave interview/.test(p.log()), 'and the question that was about to come does not appear in her chat');
  }
  { // an empty chat that is given to another agent keeps its place: it is still another agent's
    const p = await start(), id = p.Workstreams.create('', { agentId: 'agent', activate: false }).id; await p.go(id);
    p.begin(); await p.until(p.asked, 'asked in a new chat');
    p.App.selectAgent('mira'); await p.settle();
    A.eq([p.now().id, p.now().agentId, p.Intake.isRunning()], [id, 'mira', false], 'the same chat with MIRA in it: ended');
    await p.send(TASK); A.eq([p.runs(), p.seen.said], [[['mira', TASK]], []], 'and she gets the task');
  }
  { // the same chat read again is not leaving it, and answers are kept as before
    const p = await start(), a = p.chat('First', 'agent'); await p.go(a);
    p.begin(); await p.until(p.asked, 'asked');
    p.Chat.load(p.now()); await p.settle(); A.eq([p.Intake.isRunning(), p.seen.left], [true, 0], 'the chat is drawn again: it goes on');
    await p.send('I build test rigs'); A.eq([p.seen.said, p.runs()], [['I build test rigs'], []], 'the answer is kept once and starts no run');
    // Escape says goodbye here, and one begun right after it asks its question once
    p.document.dispatchEvent({ type: 'keydown', key: 'Escape', preventDefault() {}, stopPropagation() {} }); await p.settle();
    A.eq([p.Intake.isRunning(), p.seen.left], [false, 1], 'Escape ends it');
    const asks = () => p.log().split(p.first.ask).length - 1, before = asks();
    p.begin(); await p.until(() => asks() > before, 'a second interview asks'); await p.sleep(700); await p.settle();
    A.eq(asks(), before + 1, 'and a step still waiting from the first one asks nothing');
    A.ok(/no problem/.test(p.log()), 'the goodbye stands in the chat it belongs to');
  }
  { // from a group it is asked in the lead's own chat: going there is part of starting
    const p = await start(); await p.go(p.chat('Team', 'agent')); await p.GroupChat.startWith(['mira', 'finn']); await p.settle();
    A.eq(p.now().conversationMode, 'group', 'a group is open');
    p.begin(); await p.until(p.asked, 'asked in the chat of the lead');
    A.eq([p.Intake.isRunning(), p.now().agentId || 'agent', p.seen.left], [true, 'agent', 0], 'and it runs there');
  }
  A.report('intake-leaves-chat.test');
  process.exit(0);
})().catch(e => { console.error('FAIL: ' + (e && e.stack || e)); process.exit(1); });
