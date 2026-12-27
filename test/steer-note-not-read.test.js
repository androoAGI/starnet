/* node test/steer-note-not-read.test.js: a /steer note the agent never read is not lost (12-23).
   The chat said the run would take the note at its next step. When the run ended first (a stop, a failure, its last step) the words were
   gone. They have an id with the station now, as every message handed to a run has: read, sent next, or back in the message box.
   The real COMMS page (test/helpers/chat-rig.js): what is checked is what reaches the station and what is on screen. */
'use strict';
const A = require('./_assert.js');
const { open } = require('./helpers/chat-rig.js');
const SteeringMessage = require('../frontend/app/steering-message.js'), TurnKinds = require('../frontend/app/turnkinds.js');
const NOTE = 'use the blue folder';

(async () => {
  const runs = p => p.station.runs.filter(r => r.chat), said = p => runs(p).map(r => r.said);
  const rest = async p => { await p.settle(); await p.sleep(10); await p.settle(); };
  const answer = (p, body, status) => p.station.refuse.set('/api/run/steer', { status: status || 200, body });
  const steered = async before => {
    const p = await open(), chat = p.chat('Budget', 'agent'); await p.go(chat); await p.send('count the invoices');
    if (before) before(p); await p.send('/steer ' + NOTE);
    return { p, chat, run: runs(p)[0], posted: p.station.asked.filter(a => a.route === '/api/run/steer' && a.body).map(a => a.body) };
  };

  { // the run has it: the strip says received, and once it is read the chat shows it as the person's own words
    const { p, run, posted } = await steered();
    A.eq([posted.length, posted[0].text, typeof posted[0].noteId], [1, NOTE, 'string'], 'the note goes to the run once, under an id');
    A.ok(/^received/.test(p.pills().join()) && !/will fold your note/.test(p.log()), 'received is all that is said');
    await run.line('agent.token', { delta: '\n[steering] ' + NOTE + '\n' }); A.eq(p.pills(), [], 'read: its label goes');
    await run.end('Done.', 'done'); await rest(p);
    A.eq([said(p).length, p.box()], [1, ''], 'and it is not sent again');
    A.eq(p.lines().filter(l => l.includes(NOTE)).length, 1, 'the chat shows it once');
  }
  for (const [how, reason] of [['its last step', 'done'], ['the step limit', 'max_iters'], ['a failure', 'error']]) {
    const { p, run } = await steered(), notice = '1 steering note arrived as this run was ending and was NOT applied — send it as a new message.';
    if (reason === 'error') await run.line('agent.run.error', { message: 'HTTP 503 upstream unavailable' }); else await run.line('agent.token', { delta: '\n\n(' + notice + ')\n', notice });
    await run.end('Counting', reason); await rest(p);
    A.eq([said(p), p.pills()], [['count the invoices', NOTE], []], how + ': the unread note goes as the next message');
    A.ok(!/NOT applied/.test(p.log()), how + ': and the chat does not ask you to send it yourself');
  }
  { // E-STOP, or a stop on the phone
    const { p, run } = await steered(); await run.end('Counting', 'cancelled'); await rest(p);
    A.eq([said(p).length, p.box(), p.pills()], [1, '/steer ' + NOTE, []], 'stopped from outside: it is back in the message box, as it was typed');
  }
  { // the chat's own STOP
    const { p } = await steered(); await p.send('/stop'); await rest(p);
    A.eq([said(p).length, p.box(), p.pills()], [1, '/steer ' + NOTE, []], 'STOP: back in the message box');
  }
  // the station's answer to the note never came: it is asked what the run read, and the note is never sent twice
  for (const [state, box] of [['applied', ''], ['unapplied', '/steer ' + NOTE]]) {
    const { p, run, posted } = await steered(q => q.station.refuse.set('/api/run/steer', 'dead'));
    A.ok(/^unconfirmed/.test(p.pills().join()), 'no answer: the strip says so');
    answer(p, { live: false, ended: true, source: 'memory', notes: { [posted[0].noteId]: state } });
    await run.end('Counting', 'done'); await rest(p);
    A.eq([said(p).length, p.box(), p.pills()], [1, box, []], 'no answer, then ' + state + (box ? ': it is back in the box' : ': nothing more to do'));
  }
  { // StarNet closed before the run read it
    const { p, chat, posted } = await steered();
    answer(p, { live: false, ended: true, source: 'record', notes: { [posted[0].noteId]: 'unapplied' } });
    const later = await p.reopen(); await later.go(chat.id); await rest(later);
    A.eq([said(later).length, later.box()], [1, '/steer ' + NOTE], 'after a restart it is in the message box');
  }
  { // an agent that reads nothing while it works
    const { p, run } = await steered(q => answer(q, { ok: true, next: true }));
    A.ok(/^next/.test(p.pills().join()), 'the strip says it goes next'); await run.end('Done.', 'done'); await rest(p);
    A.eq(said(p), ['count the invoices', NOTE], 'and it does');
  }
  { // a message with a file, handed to the run while it works: after another chat it still reads as it was typed (12-24)
    const p = await open(), chat = p.chat('Budget', 'agent'); await p.go(chat); await p.send('count the invoices'); await p.attach('notes1.txt'); await p.send('second with file');
    const posted = p.station.asked.filter(a => a.route === '/api/run/steer' && a.body).pop().body, wire = SteeringMessage.encode({ id: posted.noteId, text: posted.message.text, attachments: posted.message.attachments }), run = runs(p)[0];
    await run.line('agent.token', { delta: '\n[steering] ' + wire + '\n' });
    // what the loop puts before the model, and so what the station files: the file's text folded in (sidecar/loop.js)
    run.messages.push(TurnKinds.tag({ role: 'user', content: 'second with file\n\n[Attached file: notes1.txt]\ninside notes1.txt\n[saved in your workspace at uploads/1-notes1.txt]', steeringWire: wire }, 'steer', { noteId: posted.noteId }));
    await run.end('Done.', 'done'); await rest(p);
    const mine = q => [...q.document.querySelectorAll('#chat-log .steer-echo')].map(r => [r.querySelector('.body').textContent, r.querySelectorAll('.chat-attach-view > *').length]);
    A.eq(mine(p), [['second with file', 1]], 'as it was typed, its file with it');
    await p.go(p.chat('Other', 'mira')); await p.go(chat); await rest(p); A.eq(mine(p), [['second with file', 1]], 'another chat and back: the same');
    const later = await p.reopen(); await later.go(chat.id); await rest(later); A.eq(mine(later), [['second with file', 1]], 'closed and opened: the same');
  }
  A.report('steer-note-not-read');
})();
