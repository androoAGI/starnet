/* node test/composer-new-chat.test.js — A CHAT THAT HOLDS SOMETHING OF YOURS IS NOT A BLANK ONE (0.17 review B8, 2026-12-21).

   THE BUG. + New chat reuses an untouched chat instead of adding a second empty row, and "untouched" only looked at what had
   been sent. A chat with words typed in it for one agent was handed to another, words and all; picking another agent in COMMS
   did the same. Now a chat keeps its agent while anything of yours waits in it.

   The real COMMS page runs here (test/helpers/chat-rig.js) with app.js's own + New chat and agent pick. */
'use strict';
const A = require('./_assert.js');
const { open } = require('./helpers/chat-rig.js');

(async () => {
  const at = p => [p.now().agentId, p.box(), p.files()];
  const start = async () => { const p = await open(); await p.go(p.chat('Old', 'finn')); return p; };   // you come from a chat with a past
  const plus = async (p, agent) => { p.App.filterRail(agent || null); p.App.newWorkstream(); await p.settle(); return p.now(); };

  { // typed for one agent, then + New chat for another
    const p = await start(), first = await plus(p, 'agent');
    p.type('the salary list is');
    const second = await plus(p, 'mira');
    A.eq(at(p), ['mira', '', []], '+ New chat for MIRA opens an empty chat with MIRA');
    A.ok(second !== first && first.agentId === 'agent', 'the chat with words in it stays NOVA\'s');
    await p.go(first); A.eq(at(p), ['agent', 'the salary list is', []], 'and the words are still in it');
    await p.send(); A.eq(p.station.runs.map(r => [r.agent, r.said]), [['agent', 'the salary list is']], 'for NOVA only');
  }

  { // the same from somewhere else: the chat with the words is not the one on screen
    const p = await start(), old = p.now(), first = await plus(p, 'agent');
    p.type('for nova'); await p.go(old);
    const second = await plus(p, 'mira');
    A.eq([second !== first, at(p), first.agentId], [true, ['mira', '', []], 'agent'], 'a chat with words in it is not reused from another chat either');
    await p.go(first); A.eq(p.box(), 'for nova', 'the words are still in it');
  }

  { // another chat with the same agent
    const p = await start(), first = await plus(p, 'agent');
    p.type('first idea'); const second = await plus(p, 'agent');
    A.eq([second !== first, at(p)], [true, ['agent', '', []]], '+ New chat with the same agent opens an empty one too');
    await p.go(first); A.eq(p.box(), 'first idea', 'the first words wait in their own chat');
  }

  { // picking an agent in COMMS
    const p = await start(), trip = p.chat('Trip', 'mira'), first = await plus(p, 'agent');
    p.type('the salary list is'); await p.attach('salary.csv');
    p.App.selectAgent('mira'); await p.settle();
    A.eq([p.now().id, at(p)], [trip.id, ['mira', '', []]], 'picking MIRA opens MIRA\'s chat, without the words or the file');
    p.App.selectAgent('agent'); await p.settle();
    A.eq([p.now() === first, at(p)], [true, ['agent', 'the salary list is', ['salary.csv']]], 'picking NOVA again is back at both');
  }

  // everything else that waits in an empty chat keeps it too
  const waits = {
    'a file': async p => { await p.attach('salary.csv'); },
    'a file still uploading': async p => { p.station.hold('/api/attachments'); p.paste('salary.csv'); },
    'a message waiting for its file': async p => { p.station.hold('/api/attachments'); p.paste('salary.csv'); p.type('read this'); p.press('Enter'); },
    'a command the station is still answering': async p => { p.station.hold('/api/slash/dispatch'); p.type('/queue call the bank'); p.press('Enter'); },
    'words still being heard': async p => { const mic = p.document.getElementById('chat-mic'); mic.click(); mic.click(); },
    'a live call': async p => { const id = p.now().id; p.ctx.VoiceLive = { isActive: () => true, boundSessionId: () => id }; }
  };
  for (const [what, put] of Object.entries(waits)) {
    for (const [way, leave] of [['+ New chat', p => plus(p, 'mira')], ['an agent pick', async p => { p.App.selectAgent('mira'); await p.settle(); }]]) {
      const p = await start(), first = await plus(p, 'agent');
      await put(p); await p.settle(2); await leave(p);
      A.eq([p.now() !== first, first.agentId, at(p)], [true, 'agent', ['mira', '', []]], what + ': ' + way + ' leaves it with NOVA');
    }
  }

  { // …and once it is gone, or was never there, a blank chat is still one row
    const p = await start(), first = await plus(p, 'agent');
    p.type('never mind'); p.type('');
    A.eq(await plus(p, 'mira') === first, true, 'an empty chat is reused');
    A.eq([first.agentId, p.Workstreams.list().filter(w => !w.title && w.id !== p.Workstreams.generalId()).length], ['mira', 1], 'for the agent you asked for, with no second empty row');
    p.App.selectAgent('finn'); await p.settle(); A.eq([p.now() === first, first.agentId], [true, 'finn'], 'and an agent pick still changes who it is with');
    const mic = p.document.getElementById('chat-mic'); mic.click(); mic.click(); await p.mic().finish('');
    A.eq(await plus(p, 'mira') === first, true, 'a microphone that heard nothing leaves it empty');
  }

  { // General is home: words typed there stay there
    const p = await open(), general = p.now();
    p.type('for nova'); await plus(p);
    A.eq([p.now() !== general, p.box()], [true, ''], '+ New chat leaves General and its words alone');
    await p.go(general); A.eq(p.box(), 'for nova', 'they are still in General');
  }

  { // a finished automation's chat is cleared away after a while, but not with your words in it
    const p = await open(), W = p.Workstreams;
    const fire = n => { const w = W.adopt({ id: 'cron-run' + n, title: 'Daily brief', agentId: 'agent', automation: { kind: 'routine', id: 'r1', name: 'Daily brief' }, t: n }); w.lastActiveAt = n; w.lastRunOk = true; return w; };
    const made = []; for (let n = 1; n <= 40; n++) made.push(fire(n));
    await p.go(made[0]); p.type('about this one'); await p.go(W.generalId());
    W.pruneRoutineSessions({ perRoutine: 5 });
    A.eq([!!W.get('cron-run1'), !!W.get('cron-run2')], [true, false], 'the one with your words stays, the others go as before');
  }

  A.report('composer-new-chat');
})();
