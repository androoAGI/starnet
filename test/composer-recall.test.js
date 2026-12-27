/* node test/composer-recall.test.js — ↑ BRINGS BACK WHAT YOU SENT IN THIS CHAT, AND NEVER REPLACES A DRAFT (0.17 review B9, 2026-12-21).

   THE BUG. ↑ and ↓ walked one list for every chat, and the place in it survived a chat change: a line brought back in one
   chat, then ↑ or ↓ in another, wrote the first chat's words over the draft waiting there.

   The real COMMS page runs here (test/helpers/chat-rig.js); the keys are pressed in the message box. */
'use strict';
const A = require('./_assert.js');
const { open, makeStation } = require('./helpers/chat-rig.js');

(async () => {
  const say = async (p, ...lines) => { for (const text of lines) { await p.send(text); await p.station.runs[p.station.runs.length - 1].end('ok'); } };
  const press = (p, ...keys) => keys.map(k => { p.press('Arrow' + k); return p.box(); });
  const two = async () => { const p = await open(); return { p, nova: p.chat('Numbers', 'agent'), mira: p.chat('Trip', 'mira') }; };

  { // brought back in one chat, then the same keys in a chat with a draft
    const { p, nova, mira } = await two();
    await p.go(mira); p.type('for mira');
    await p.go(nova); await say(p, 'the salary list', 'and the totals');
    A.eq(press(p, 'Up'), ['and the totals'], '↑ brings back the last message of this chat');
    await p.go(mira); A.eq(press(p, 'Up', 'Down', 'Down', 'Up'), ['for mira', 'for mira', 'for mira', 'for mira'], 'in another chat ↑ and ↓ leave the draft alone');
    await p.go(nova); A.eq(press(p, 'Up', 'Down', 'Down'), ['the salary list', 'and the totals', ''], 'back in the first one they go on where they were');
  }

  { // an empty box in another chat
    const { p, nova, mira } = await two();
    await p.go(nova); await say(p, 'the salary list');
    await p.go(mira); A.eq(press(p, 'Up'), [''], 'what you sent to NOVA is not offered in MIRA\'s chat');
    await say(p, 'book a table'); A.eq(press(p, 'Up', 'Up'), ['book a table', 'book a table'], 'only what you sent there is');
  }

  { // what you type is never walked over
    const { p, nova } = await two();
    await p.go(nova); await say(p, 'one', 'two', 'two');
    p.type('/nosuch thing'); p.press('Escape'); p.press('Enter'); p.type('');
    A.eq(press(p, 'Down'), [''], '↓ does nothing in an empty box');
    A.eq(press(p, 'Up', 'Up', 'Up', 'Up'), ['/nosuch thing', 'two', 'one', 'one'], 'commands count, a message sent twice is there once, and the first one is the end');
    p.type('one more'); A.eq(press(p, 'Up', 'Down'), ['one more', 'one more'], 'a line you changed is a draft');
    p.type(''); A.eq(press(p, 'Up'), ['/nosuch thing'], 'from an empty box it starts at the last one again');
  }

  { // "@finn …" opens a group with him: the message was sent there
    const { p, nova } = await two();
    await p.go(nova); await p.send('@finn take a look');
    A.eq(p.now().conversationMode, 'group', 'the group is open');
    A.eq(press(p, 'Up'), ['@finn take a look'], 'and ↑ brings the message back in it');
  }

  { // a skill writes a draft for you: what you typed while it was fetched stays
    const station = makeStation(); station.skills.push({ slug: 'weekly-report', name: 'Weekly report', description: 'd', body: 'Write it.', available: true, enabled: true });
    const p = await open({ station }), ready = p.station.hold('/api/slash/dispatch');
    await p.send('/weekly-report sales'); p.type('and the third quarter'); await ready();
    A.ok(/Task: sales\nand the third quarter$/.test(p.box()), 'the words are after the skill\'s draft: ' + JSON.stringify(p.box().slice(-60)));
  }

  A.report('composer-recall');
})();
