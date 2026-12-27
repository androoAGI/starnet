/* node test/stop-from-outside.test.js: a stop that did not come from this chat (E-STOP, the phone, another window) is not followed by
   a run nobody asked for (12-23). The words waiting behind the stopped run went out as the next message the moment it ended. They go
   back to the person now, as they do after the chat's own STOP. A run that ends by itself still sends them.
   The real COMMS page (test/helpers/chat-rig.js): what is checked is what reaches the station and what is in the message box. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { open } = require('./helpers/chat-rig.js');

(async () => {
  const runs = p => p.station.runs.filter(r => r.chat), said = p => runs(p).map(r => r.said);
  const end = async (p, run, text, reason) => { await run.end(text, reason); await p.settle(); await p.sleep(10); await p.settle(); };
  const back = p => p.lines().filter(l => /back in the message box/.test(l)).map(l => l.replace(/^SYSTEM/, '').replace(/⧉$/, ''));
  const fresh = async () => { const p = await open(), chat = p.chat('Budget', 'agent'); await p.go(chat); await p.send('count the invoices'); return { p, chat }; };

  { // the words, the file and a /queue entry come back in the order they were written, and nothing runs
    const { p, chat } = await fresh();
    await p.send('then the letters'); await p.attach('a.txt'); await p.send('and this file'); await p.send('/queue last the stamps');
    await end(p, runs(p)[0], 'Counting', 'cancelled');
    A.eq(said(p), ['count the invoices'], 'E-STOP: no waiting message runs');
    A.eq([p.box(), p.files(), p.pills()], ['then the letters\nand this file\nlast the stamps', ['a.txt'], []], 'they are in the message box, the file with them');
    A.eq(back(p), ['Your 3 queued messages were not sent — they are back in the message box.'], 'and the chat says so once');
    A.ok(!/they go as your next|it goes as your next/.test(p.log()), 'it never says they are going');
    await p.go(p.chat('Other', 'mira')); await p.go(chat);
    A.eq([said(p).length, p.box()], [1, 'then the letters\nand this file\nlast the stamps'], 'coming back to the chat does not send them either');
    await p.send(); A.eq([said(p).length, runs(p)[1].files.length], [2, 1], 'the person sends them: one message, with its file');
    await end(p, runs(p)[1], 'Done.');
  }
  { // a normal end sends the queue, one after the other
    const { p } = await fresh(); await p.send('/queue then the letters');
    await end(p, runs(p)[0], 'There are 4.');
    A.eq([said(p), p.box()], [['count the invoices', 'then the letters'], ''], 'a run that ended by itself is followed by the waiting message');
    await end(p, runs(p)[1], 'There are 12.');
  }
  { // the chat's own STOP: at once, before the station answers
    const { p } = await fresh(); await p.send('/queue then the letters');
    p.Chat.stop ? p.Chat.stop() : p.document.getElementById('chat-stop').click(); await p.settle(); await p.sleep(10); await p.settle();
    A.eq([said(p).length, p.box()], [1, 'then the letters'], 'STOP gives them back too');
  }
  { // the stopped run was in a chat that is not on screen
    const { p, chat } = await fresh(); await p.send('/queue then the letters');
    const other = p.chat('Other', 'mira'); await p.go(other); p.type('for Mira');
    await end(p, runs(p)[0], 'Counting', 'cancelled');
    A.eq([said(p).length, p.box()], [1, 'for Mira'], 'nothing runs, and the words stay out of the chat on screen');
    await p.go(chat);
    A.eq([said(p).length, p.box(), p.pills()], [1, 'then the letters', []], 'they wait in the message box of their own chat');
    const later = await p.reopen(); await later.go(chat.id);
    A.eq([said(later).length, later.box()], [1, 'then the letters'], 'also after StarNet was closed');
  }
  { // closed before you came back to that chat: its words are in the save, and nothing sends them
    const { p, chat } = await fresh(); await p.send('/queue then the letters'); await p.go(p.chat('Other', 'mira'));
    await end(p, runs(p)[0], 'Counting', 'cancelled');
    const later = await p.reopen(); await later.go(chat.id);
    A.eq([said(later).length, later.box()], [1, 'then the letters'], 'closed first: the words are still there, unsent');
  }
  { // a second window on the same station and the same browser
    const { p, chat } = await fresh(); await p.send('then the letters'); await p.send('/queue last the stamps');
    const two = await open({ disk: p.disk, station: p.station }); await two.go(chat.id);
    await end(p, runs(p)[0], 'Counting', 'cancelled'); await two.go(two.chat('Other', 'mira')); await two.go(chat.id); await two.sleep(10); await two.settle();
    A.eq([said(p).length, p.box()], [1, 'then the letters\nlast the stamps'], 'the window they were typed in has them; neither window sends them');
  }
  // a standing goal and a /loop start runs by themselves
  const paused = (p, on) => p.station.refuse.set('/api/halt', { status: 200, body: { automationHalt: on ? 'full' : 'none' } });
  const goal = (p, chat) => { p.ctx.CloudSave = { push() {}, confirmGoalStep: async () => true }; chat.goalLoop = p.get('GoalLoop').create('empty the inbox', { now: Date.now() }); return chat; };
  {
    const { p, chat } = await fresh(); await p.send('/loop 1m check the mail'); goal(p, chat);
    await end(p, runs(p)[0], 'Counting', 'cancelled'); await p.ring(60000);
    A.eq(said(p), ['count the invoices'], 'neither a step of the goal nor a tick of the loop runs afterwards');
    A.ok(/Loop stopped — the work in this chat was stopped from elsewhere/.test(p.log()) && /session goal paused: stopped from outside this chat/.test(p.log()), 'and the chat says both ended: ' + p.lines().slice(-4).join(' | '));
  }
  { // control: after a run that ended by itself the goal goes on
    const { p, chat } = await fresh(); goal(p, chat); await end(p, runs(p)[0], 'There are 4.');
    A.eq(runs(p).length, 2, 'a goal goes on after a normal end');
  }
  { // the loop was only waiting for its next tick when automation was paused: it has no run the stop could end
    const { p } = await fresh(); paused(p, false); await end(p, runs(p)[0], 'There are 4.');
    await p.send('/loop 1m check the mail'); await p.ring(60000); A.eq(said(p).slice(1), ['check the mail'], 'a tick runs');
    await end(p, runs(p)[1], 'No mail.'); paused(p, true); await p.ring(60000); await p.ring(60000);
    A.eq(said(p).length, 2, 'paused: the next tick does not run');
    A.ok(/Loop stopped — automation was paused \(ran 1 time\)/.test(p.log()), 'and says so');
    await p.send('/loop 1m check the mail'); await p.ring(60000);
    A.eq(said(p).length, 3, 'a loop the person starts while it is paused is theirs: it runs');
    await end(p, runs(p)[2], 'No mail.');
  }
  { // the reply was about to bring another agent in: the new group would have started with a run of its own
    const { p, chat } = await fresh(); chat.pendingJoin = { ids: ['mira'], runId: runs(p)[0].id };
    await end(p, runs(p)[0], 'Counting', 'cancelled');
    A.eq([p.station.groups.size, chat.conversationMode === 'group'], [0, false], 'nobody joins after the stop');
    A.ok(/MIRA was not added to this chat: the reply was stopped before it finished/.test(p.log()), 'and the chat says so');
  }
  /* The chat was busy with a run this page did not start. The real modules that end those runs are asked: a phone task (remotesessions.js),
     a schedule's own chat (autosessions.js), work the lead handed out (stationcommands.js). */
  const real = (p, file, name) => { if (!p.get(name)) new vm.Script(fs.readFileSync(path.join(__dirname, '../frontend/app', file), 'utf8'), { filename: file }).runInContext(p.ctx); return p.get(name); };
  const steered = (p, notes) => p.station.refuse.set('/api/run/steer', { status: 200, body: notes });
  for (const [how, over] of [
    ['a phone task', async (p, chat, fine) => {
      const R = real(p, 'remotesessions.js', 'RemoteSessions')._internals, run = { runId: 'phone-1', streamId: chat.id, agentId: 'agent', startedAt: Date.now() };
      R.applyRun(Object.assign({ live: true }, run)); await p.send('then the letters');
      R.applyRun(Object.assign({ live: false, ok: fine, endedAt: Date.now() }, run));
    }],
    ['a schedule', async (p, chat, fine) => {
      const R = real(p, 'autosessions.js', 'AutoSessions')._internals, ws = R.beginSession('fire-1', { id: 'job', name: 'Daily count', agentId: 'agent', prompt: 'count' });
      await p.go(ws); await p.send('/queue then the letters'); await R.completeSession('fire-1', fine ? 'ok' : 'stopped', fine ? 'done' : 'cancelled');
    }],
    ['work the lead handed out', async (p, chat, fine) => {
      const R = real(p, 'stationcommands.js', 'StationCommands'), at = { streamId: chat.id, runId: 'work-1', agentId: 'agent' };
      await R.run('c1', 'station.dispatch_start', at); await p.send('/queue then the letters');
      if (fine) await R.run('c2', 'station.deliver', Object.assign({ text: 'There are 4.', reason: 'done' }, at));
      await R.run('c3', 'station.dispatch_end', at);
    }]
  ]) for (const fine of [true, false]) {
    const p = await open(), chat = p.chat('Budget', 'agent'); await p.go(chat); await over(p, chat, fine); await p.settle(); await p.sleep(10); await p.settle();
    A.eq([said(p), p.box(), p.pills()], fine ? [['then the letters'], '', []] : [[], 'then the letters', []], how + (fine ? ' ends by itself: the waiting message goes' : ' was stopped: it comes back'));
  }
  // words handed to such a run: the station says whether it read them, and until then nothing is claimed
  for (const [read, box] of [['applied', ''], ['unapplied', 'then the letters']]) {
    const p = await open(), chat = p.chat('Budget', 'agent'); await p.go(chat);
    p.Channels.begin(chat.id, Date.now()); p.Channels.setRunId(chat.id, 'work-1', Date.now()); await p.send('then the letters');
    A.ok(/read at its next step/.test(p.pills().join()), 'the running task has the words');
    const note = p.station.asked.filter(a => a.route === '/api/run/steer' && a.body).pop().body.noteId;
    steered(p, { live: false, ended: true, source: 'memory', notes: { [note]: read } });
    p.Channels.end(chat.id); p.Chat.runOver(chat.id, true); await p.settle(); await p.sleep(10); await p.settle();
    A.eq([said(p).length, p.box(), p.pills()], [0, box, []], read === 'applied' ? 'read: the label leaves with the run' : 'not read: the words are back in the message box');
  }
  /* Nothing runs in the chat, so the stop ends no run there; its message only waits for its file (12-24). The station tells every window
     of the stop ('station.halted'); what waits goes back to the person, in every chat, and the upload that ends later sends nothing. */
  const stop = async (...pages) => { for (const p of pages) p.get('U').bus.emit('station.halted', { ts: 1 }); await pages[0].settle(); };
  const sends = p => p.station.asked.filter(a => a.route === '/api/groups' && a.body && a.body.op === 'send').map(a => [a.body.text, !!a.body.resume]);
  const waiting = async (p, chat, words) => { await p.go(chat); const arrive = p.station.hold('/api/attachments'); p.paste('plan.txt'); await p.send(words); return async () => { await arrive(); await p.sleep(10); await p.settle(); }; };
  const crowd = (p, id, paused) => { p.station.groups.set(id, { id, title: 'Crew', members: ['agent', 'mira', 'finn'], leadId: 'mira', revision: 1, paused, updatedAt: 1, turns: [], artifacts: [], questions: [], messages: [] });
    return Object.assign(p.chat('Crew', 'mira'), { id, conversationMode: 'group', participantIds: ['agent', 'mira', 'finn'] }); };
  for (const away of [false, true]) {   // the chat on screen, and one you left meanwhile
    const p = await open(), chat = p.chat('Budget', 'agent'), arrive = await waiting(p, chat, 'read this');
    if (away) await p.go(p.chat('Other', 'finn'));
    await stop(p); await arrive(); if (away) await p.go(chat);
    A.eq([said(p), p.box(), p.files(), p.pills()], [[], 'read this', ['plan.txt'], []], 'one agent, ' + (away ? 'chat not on screen' : 'on screen') + ': the message and its file are back in the box, nothing ran');
    await p.send(); A.eq([said(p), runs(p)[0].files.length], [['read this'], 1], 'and sent by the person it goes');
  }
  for (const paused of [true, false]) for (const away of [false, true]) {
    const p = await open(), chat = crowd(p, 'g1', paused), arrive = await waiting(p, chat, '@FINN read this');
    A.eq(p.pills().length, 1, 'group: the message waits');
    if (away) await p.go(p.chat('Other', 'finn'));
    await stop(p); await arrive(); if (away) await p.go(chat);
    A.eq([sends(p), p.box(), p.files(), p.pills()], [[], '@FINN read this', ['plan.txt'], []], 'group, ' + (paused ? 'paused before' : 'working') + ', ' + (away ? 'not on screen' : 'on screen') + ': nothing is sent and nobody is resumed');
    await p.send(); A.eq(sends(p), [['@FINN read this', paused]], 'sent by the person afterwards it goes as any message');
  }
  { // its file is there and the words are on their way when the stop comes: they arrive, but they lift no pause
    const p = await open(), chat = crowd(p, 'g1', true), arrive = await waiting(p, chat, 'read this'), slow = p.station.hold('/api/groups attach');
    await arrive(); await stop(p); await slow(); await p.sleep(10); await p.settle();
    A.eq(sends(p), [['read this', false]], 'already on its way: it does not start the paused group again');
  }
  { // the run ended by itself in a chat you had left: what waited there was only waiting for you to come back
    const { p, chat } = await fresh(); await p.send('/queue then the letters'); await p.go(p.chat('Other', 'finn')); await end(p, runs(p)[0], 'There are 4.');
    await stop(p); await p.go(chat); await p.sleep(10); await p.settle();
    A.eq([said(p).length, p.box()], [1, 'then the letters'], 'opening the chat after the stop starts nothing');
  }
  { // a second window: the one that waits is not the one the stop was pressed in
    const p = await open(), chat = p.chat('Budget', 'agent'), arrive = await waiting(p, chat, 'read this'), two = await open({ disk: p.disk, station: p.station, beside: true });
    await stop(two, p); await arrive();
    A.eq([said(p), p.box()], [[], 'read this'], 'a second window: held as well');
  }
  { // with a run in the chat too the words come back once, in their order
    const { p } = await fresh(); await p.send('/queue then the letters'); await p.send('/queue last the stamps'); await stop(p); await end(p, runs(p)[0], 'Counting', 'cancelled');
    A.eq([said(p).length, p.box(), back(p).length], [1, 'then the letters\nlast the stamps', 1], 'the stop is told and the run ends: said once');
  }
  A.report('stop-from-outside');
})();
