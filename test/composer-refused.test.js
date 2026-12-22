/* node test/composer-refused.test.js — WHAT DID NOT GO COMES BACK TO THE CHAT IT WAS WRITTEN IN (0.17 review B7, 2026-12-21).

   THE BUG. A message leaves the box when you press Enter, and the station's no can come a moment later. By then another
   agent's chat may be open: a refused message or answer was then lost, and a slash command (/queue call the bank) or a steering
   note was carried out in the chat on screen, so its words went to another agent.

   The real COMMS page runs here (test/helpers/chat-rig.js) over the station's own slash registry; every answer is held back
   while the chat changes. What is checked is which agent the station was asked to run, and where the words are after. */
'use strict';
const A = require('./_assert.js');
const { open, makeStation } = require('./helpers/chat-rig.js');

(async () => {
  const runs = p => p.station.runs.map(r => [r.agent, r.said]);
  const pair = async opts => { const p = await open(opts); return { p, nova: p.chat('Numbers', 'agent'), mira: p.chat('Trip', 'mira') }; };
  const BACK = 'Your message was not sent — it is back in the message box of “Numbers”.';
  // a question NOVA is waiting on, live
  const asked = async p => { await p.send('plan the launch'); await p.station.runs[0].line('permission.prompt', { promptId: 'p1', tool: 'brief.ask', argsSummary: JSON.stringify({ question: 'Which colour?', mode: 'conversation' }) }); };

  { // an answer the station does not take, after you opened another chat
    const { p, nova, mira } = await pair();
    await p.go(nova); await asked(p);
    p.station.refuse.set('/api/consent/answer', { status: 409, body: { ok: false } });
    const answer = p.station.hold('/api/consent/answer');
    await p.send('the blue one'); await p.go(mira); p.type('for mira'); await answer();
    A.eq(p.box(), 'for mira', 'the other chat\'s box is not touched');
    A.eq(p.toasts.map(t => [t.text, t.go]).pop(), [BACK, { ws: nova.id }], 'a notice says where the answer is, and opens that chat');
    await p.go(nova); A.eq(p.box(), 'the blue one', 'the answer is back in its own chat');
    A.eq(runs(p), [['agent', 'plan the launch']], 'and was not sent to anyone as a message');
  }

  { // the same, and you went on typing in that chat
    const { p, nova } = await pair();
    await p.go(nova); await asked(p);
    p.station.refuse.set('/api/consent/answer', { status: 409, body: { ok: false } });
    const answer = p.station.hold('/api/consent/answer'), before = p.toasts.length;
    await p.send('the blue one'); p.type('and a logo'); await answer();
    A.eq(p.box(), 'the blue one\nand a logo', 'the answer comes back ahead of what you typed since');
    A.eq(p.toasts.length, before, 'in plain sight: no notice');
  }

  { // a station that takes no second task for that agent (an older one): the words and the file come back
    const { p, nova, mira } = await pair();
    await p.go(nova); await p.attach('salary.csv'); await p.send('add these up');
    await p.go(mira); p.type('for mira');
    await p.station.runs[0].line('agent.run.error', { message: 'That agent is already running a task — one run at a time per agent.' });
    await p.station.runs[0].end('', 'error');
    A.eq([p.box(), p.files()], ['for mira', []], 'the other chat\'s box is not touched');
    await p.go(nova); A.eq([p.box(), p.files()], ['add these up', ['salary.csv']], 'both are back in their own chat');
  }

  { // a slash command still on its way when the chat changes
    const { p, nova, mira } = await pair();
    await p.go(nova);
    const answer = p.station.hold('/api/slash/dispatch');
    await p.send('/queue call the bank'); await p.go(mira); p.type('for mira'); await answer();
    A.eq(runs(p), [], 'it is not carried out in the chat you opened: no other agent is given its words');
    A.eq(p.box(), 'for mira', 'whose box is not touched');
    A.eq(p.toasts.map(t => t.text).pop(), BACK, 'a notice says where it is');
    await p.go(nova); A.eq(p.box(), '/queue call the bank', 'back in its own chat');
    await p.send(); A.eq(runs(p), [['agent', 'call the bank']], 'and it runs from there');
  }

  { // a skill's draft that arrives after the chat changed, and a skill the station no longer has
    const station = makeStation(); station.skills.push({ slug: 'weekly-report', name: 'Weekly report', description: 'd', body: 'Write it.', available: true, enabled: true });
    const { p, nova, mira } = await pair({ station });
    await p.go(nova);
    const first = p.station.hold('/api/slash/dispatch');
    await p.send('/weekly-report sales'); await p.go(mira); p.type('for mira'); await first();
    A.eq(p.box(), 'for mira', 'the draft does not land in the chat on screen');
    await p.go(nova); A.ok(/Weekly report[\s\S]*Task: sales$/.test(p.box()), 'it is in its own chat: ' + p.box().slice(-40));
    p.type(''); p.station.skills.length = 0;
    const second = p.station.hold('/api/slash/dispatch');
    await p.send('/weekly-report sales'); await p.go(mira); await second();
    A.eq(p.box(), 'for mira', 'a refused command is not put into the chat on screen');
    await p.go(nova); A.eq(p.box(), '/weekly-report sales', 'it is back in its own chat');
  }

  { // a command the station does not know
    const { p, nova } = await pair();
    await p.go(nova); await p.send('/wekly-report sales for the third quarter');
    A.eq(p.box(), '/wekly-report sales for the third quarter', 'a mistyped command keeps its words in the box');
  }

  { // a steering note the run no longer takes
    const { p, nova, mira } = await pair();
    await p.go(nova); await p.send('plan the launch');
    p.station.refuse.set('/api/run/steer', { status: 404, body: { ok: false } });
    const steer = p.station.hold('/api/run/steer');
    await p.send('/steer keep the budget secret'); await p.go(mira); await steer();
    A.eq(p.pills(), [], 'it does not wait in the chat on screen');
    await p.station.runs[0].end('done');
    A.eq(runs(p).filter(r => r[0] === 'mira'), [], 'and never reaches its agent');
    await p.go(nova);
    A.eq(runs(p).pop(), ['agent', 'Steering note for the current task: keep the budget secret'], 'it goes in its own chat when you are back');
  }

  A.report('composer-refused');
})();
