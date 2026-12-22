/* node test/composer-dictation.test.js — WHAT YOU SAY GOES TO THE CHAT THE MIC WAS STARTED IN (0.17 review B10, 2026-12-21).

   THE BUG. Dictated words are worked out for a second or two after you stop talking, and were then sent to whichever agent
   was on screen. If that agent was busy they were dropped without a word.

   The real COMMS page and voice.js run here (test/helpers/chat-rig.js); the test speaks through the browser's recognizer and
   decides when its words arrive. What is checked is which agent the station was asked to run, and where the words are after. */
'use strict';
const A = require('./_assert.js');
const { open } = require('./helpers/chat-rig.js');

(async () => {
  const runs = p => p.station.runs.map(r => [r.agent, r.said]);
  const pair = async () => { const p = await open(); return { p, nova: p.chat('Numbers', 'agent'), mira: p.chat('Trip', 'mira'), mic: p.document.getElementById('chat-mic') }; };

  { // you open another agent's chat while the words are being worked out
    const { p, nova, mira, mic } = await pair();
    await p.go(nova); p.type('about the budget:');
    mic.click(); mic.click();   // started, then finished talking
    await p.go(mira); p.type('for mira');
    await p.mic().finish('we lost forty thousand');
    A.eq(runs(p), [], 'the agent on screen is not given the words');
    A.eq(p.box(), 'for mira', 'and they are not put into its box');
    A.eq(p.toasts.map(t => [t.text, t.go]).pop(), ['What you said is in the message box of “Numbers”, not sent yet.', { ws: nova.id }], 'a notice says where they are, and opens that chat');
    await p.go(nova); A.eq(p.box(), 'about the budget:\nwe lost forty thousand', 'they are in the chat the mic was started in, after what was typed there');
    await p.send(); A.eq(runs(p), [['agent', 'about the budget:\nwe lost forty thousand']], 'and go to its agent');
  }

  { // you change chats while still talking: the words you see belong to the first chat too
    const { p, nova, mira, mic } = await pair();
    await p.go(nova); mic.click(); p.mic().hear('we lost');
    A.eq(p.box(), 'we lost', 'the words show while you talk');
    await p.go(mira); p.mic().hear('we lost forty');
    A.eq(p.box(), '', 'they do not show in another agent\'s chat');
    await p.go(nova); A.eq(p.box(), 'we lost', 'back in the first one you see what you had seen');
    p.mic().hear('we lost forty thousand'); A.eq(p.box(), 'we lost forty thousand', 'and the words go on from there');
    mic.click(); await p.mic().finish('we lost forty thousand');
    A.eq([runs(p), p.box()], [[['agent', 'we lost forty thousand']], ''], 'and are sent there, once');
  }

  { // …and they are finished while you are away: the whole of it takes the place of what you had seen
    const { p, nova, mira, mic } = await pair();
    await p.go(nova); mic.click(); p.mic().hear('we lost'); await p.go(mira); mic.click(); await p.mic().finish('we lost forty thousand');
    A.eq([p.box(), runs(p)], ['', []], 'nothing in the other chat'); await p.go(nova);
    A.eq(p.box(), 'we lost forty thousand', 'once, not beside the half of it');
  }

  { // they cannot be worked out: what you saw is yours, a draft like any other
    const { p, nova, mira, mic } = await pair();
    await p.go(nova); mic.click(); p.mic().hear('we lost forty thousand');
    p.mic().onerror({ error: 'network' }); await p.settle();   // the request failed: no words, no end (the desktop recorder)
    A.eq(p.box(), 'we lost forty thousand', 'the words stay in the box');
    await p.go(mira); A.eq(p.box(), '', 'and in their chat'); await p.go(nova); A.eq(p.box(), 'we lost forty thousand', 'where they are when you come back');
    const q = await p.reopen(); await q.go(nova.id); A.eq(q.box(), 'we lost forty thousand', 'also after a restart');
    q.document.getElementById('chat-mic').click(); q.mic().hear('fifty'); A.eq(q.box(), 'we lost forty thousand', 'a new take does not write over them');
    await q.go(mira.id); q.document.getElementById('chat-mic').click(); await q.mic().finish('fifty more'); await q.go(nova.id);
    A.eq(q.box(), 'we lost forty thousand\nfifty more', 'and what it brings follows them');
  }

  { // the agent is busy when the words arrive
    const { p, nova, mic } = await pair();
    await p.go(nova); mic.click(); await p.send('read the report');
    mic.click(); await p.mic().finish('and check the totals');
    A.eq(p.station.asked.filter(a => a.route === '/api/run/steer' && a.body).map(a => a.body.message.text), ['and check the totals'], 'they join the task it is working on');
    A.ok(p.pills().some(t => /and check the totals/.test(t)), 'and are shown as delivered to it: ' + p.pills());
    A.eq(runs(p).length, 1, 'no second task is started');
  }

  { // it asked you something meanwhile: what you say is the answer
    const { p, nova, mic } = await pair();
    await p.go(nova); mic.click(); await p.send('plan the launch');
    await p.station.runs[0].line('permission.prompt', { promptId: 'p1', tool: 'brief.ask', argsSummary: JSON.stringify({ question: 'Which colour?', mode: 'conversation' }) });
    mic.click(); await p.mic().finish('the blue one');
    A.eq(p.station.asked.filter(a => a.route === '/api/consent/answer').map(a => a.body.answer), ['the blue one'], 'it answers the question that is waiting');
  }

  { // Enter on words that are still being heard: the whole of it goes, once
    const { p, nova, mic } = await pair();
    await p.go(nova); mic.click(); p.mic().hear('we lost');
    await p.send(); A.eq(runs(p), [], 'half a sentence is not sent');
    await p.mic().finish('we lost forty thousand');
    A.eq([runs(p), p.box()], [[['agent', 'we lost forty thousand']], ''], 'the finished one is');
  }

  { // a group that does not take it
    const { p, nova, mic } = await pair();
    await p.go(nova); await p.GroupChat.addAgents(nova, ['mira']); await p.go(nova);
    p.station.refuse.set('/api/groups send', { status: 409, body: { ok: false, error: 'busy' } });
    mic.click(); mic.click(); await p.mic().finish('who has the numbers');
    A.eq(p.box(), 'who has the numbers', 'the words are in the group\'s box, not gone');
  }

  { // the chat was deleted while the words were being worked out
    const { p, nova, mira, mic } = await pair();
    await p.go(nova); mic.click(); mic.click();
    await p.App.deleteWorkstream(nova.id); await p.go(mira);
    await p.mic().finish('we lost forty thousand');
    A.eq([runs(p), p.box()], [[], ''], 'they go nowhere else');
    A.eq(p.toasts.map(t => t.text).pop(), 'What you said was not sent: its chat was deleted.', 'and a notice says so');
  }

  A.report('composer-dictation');
})();
