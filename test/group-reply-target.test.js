/* node test/group-reply-target.test.js: words written to one agent of a group are still for that agent after a look at another chat (12-23).
   The words stayed in the box and "to FINN" was gone, so the same line then went to everyone.
   The real COMMS page (test/helpers/chat-rig.js): what is checked is who the station is told to give the message to. */
'use strict';
const A = require('./_assert.js');
const vm = require('node:vm');
const { open } = require('./helpers/chat-rig.js');

(async () => {
  let p = await open(); const mira = p.chat('Trip', 'mira'), notes = p.chat('Notes', 'agent');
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
  // closed and opened again (second review 12-23): the words came back without FINN and went to the lead
  await p.go(p.Workstreams.get(notes.id)); p.station.groups.get(group).messages.push({ id: 'f9', author: 'finn', content: 'Anything for me?', at: Date.now() }); await p.go(p.Workstreams.get(group));
  aim(); p.type('just for you'); await p.settle();
  p = await p.reopen(); await p.go(p.Workstreams.get(group)); await p.settle();
  A.eq([p.box(), to()], ['just for you', 'toFINN✕'], 'after a restart the words are still for FINN');
  await p.send(null); A.eq([sent().text, sent().recipients, !!sent().replyTo], ['just for you', ['finn'], true], 'and go to FINN alone, as the answer they were');
  p = await p.reopen(); await p.go(p.Workstreams.get(group)); await p.settle();
  A.eq([p.box(), to()], ['', ''], 'once gone, neither is there after the next restart');
  // taken back with ✕ after it was saved: a restart does not bring FINN back
  aim(); p.type('for all of you'); await p.settle(); p.document.getElementById('gc-recipients').querySelector('button').click(); await p.settle();
  p = await p.reopen(); await p.go(p.Workstreams.get(group)); await p.settle();
  A.eq([p.box(), to()], ['for all of you', ''], 'words let go of FINN stay for everyone');
  // it went, and StarNet died before the save after it: the chat shows it as said, so neither the words nor FINN come back
  p.type(''); aim(); p.type('on my way'); await p.settle(); const saved = new Map(p.disk);
  await p.send(null); p = await open({ disk: saved, station: p.station }); await p.go(p.Workstreams.get(group)); await p.settle();
  A.eq([p.box(), to()], ['', ''], 'a message that went leaves nobody picked');
  // the group's look at the station repaints the line under the box: that is not typing, and must not put off the save of what was typed
  vm.runInContext('var saves = 0, touched = Composer.touched; Composer.touched = now => { saves++; return touched(now); };', p.ctx);
  const touches = () => vm.runInContext('saves', p.ctx), shown = () => /More 1/.test(p.document.getElementById('gc-log').textContent);
  aim(); const picked = touches(); for (let i = 0; i < 2; i++) { p.station.groups.get(group).messages.push({ id: 'n' + i, author: 'finn', content: 'More ' + i, at: Date.now() }); await p.sleep(1100); await p.settle(); }
  A.eq([picked > 0, shown(), touches() - picked], [true, true, 0], 'picking FINN is saved, a repaint is not');
  // An autocomplete choice must keep its ID, even when the visible name acquires a namesake.
  p.document.getElementById('gc-recipients').querySelector('button').click(); await p.settle();
  p.input.selectionStart = p.input.selectionEnd = 4;
  p.type('@fin');
  const row = p.document.querySelectorAll('.gc-mention').find(r => /FINN/i.test(r.textContent));
  A.ok(!!row, 'FINN is available in the mention menu');
  row.click(); await p.settle();
  const words = p.box() + '2 more ideas';
  p.type(words); await p.settle();
  p = await p.reopen(); await p.go(p.Workstreams.get(group)); await p.settle();
  A.eq(p.box(), words, 'the picked draft returns intact');
  await p.send();
  A.eq(sent().picked?.map(pick => pick.agentId), ['finn'], 'the original member ID survives reopening');
  A.report('group-reply-target');
})();
