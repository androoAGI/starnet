/* node test/group-reply-target.test.js: words written to one agent of a group are still for that agent after a look at another chat (12-23).
   The words stayed in the box and "to FINN" was gone, so the same line then went to everyone.
   The real COMMS page (test/helpers/chat-rig.js): what is checked is who the station is told to give the message to. */
'use strict';
const A = require('./_assert.js');
const { open } = require('./helpers/chat-rig.js');

(async () => {
  const p = await open(), mira = p.chat('Trip', 'mira'), notes = p.chat('Notes', 'agent');
  await p.go(mira); await p.send('@finn join us');
  const group = p.now().id, sent = () => p.station.asked.filter(a => a.route === '/api/groups' && a.body && a.body.op === 'send').at(-1).body;
  const to = () => p.document.getElementById('gc-recipients').textContent;
  const aim = () => p.document.querySelectorAll('.gc-who').find(b => /FINN/.test(b.textContent)).click();
  const said = async () => { await p.go(notes); p.station.groups.get(group).messages.push({ id: 'f' + Math.random(), author: 'finn', content: 'I can come.', at: Date.now() }); await p.go(group); };

  await said(); aim(); p.type('bring the map');
  A.eq(to(), 'toFINN✕', 'the message is for FINN');
  await p.go(notes); A.eq([p.box(), to()], ['', ''], 'another chat has neither the words nor FINN');
  await p.go(group); A.eq([p.box(), to()], ['bring the map', 'toFINN✕'], 'back in the group both are there');
  await p.send(); A.eq([sent().text, sent().recipients, !!sent().all], ['bring the map', ['finn'], false], 'and it goes to FINN alone');

  await p.go(notes); await p.go(group);
  A.eq(to(), '', 'once it went, nobody is picked');
  await p.send('who is in'); A.eq([sent().recipients, sent().replyTo], [[], null], 'the next one is for the group');

  // taken back with ✕, it stays taken back
  aim(); p.document.getElementById('gc-recipients').querySelector('button').click(); await p.settle();
  await p.go(notes); await p.go(group); A.eq(to(), '', 'let go is let go');

  // sent, and the chat left before the station answers: it went, so nobody is picked on the way back
  aim(); p.type('see you there'); p.press('Enter'); await p.go(notes); await p.go(group);
  A.eq([sent().text, sent().recipients, to()], ['see you there', ['finn'], ''], 'a message on its way is not aimed again');
  A.report('group-reply-target');
})();
