/* node test/composer-files.test.js — A FILE STAYS WITH THE CHAT IT WAS PUT IN (0.17 review B7, 2026-12-21).

   THE BUG. The message box had one list of attached files for every chat. A file attached in one agent's chat was still in
   the box after opening another agent's chat, and went with the next message there; an upload that was still running was
   stored for whichever agent was on screen when it got that far.

   The real COMMS page runs here (test/helpers/chat-rig.js), driven through the box itself. What is checked is what reached
   the station: which agent a file was stored for, and which files each run was given. */
'use strict';
const A = require('./_assert.js');
const { open, settle } = require('./helpers/chat-rig.js');

(async () => {
  // what each run was given: its agent, the words, and whose file every attached one is
  const runs = p => p.station.runs.map(r => [r.agent, r.said, r.files.map(f => p.station.fileFor(f) + ':' + f.replace(/^uploads\/\d+-/, ''))]);
  const pair = async () => { const p = await open(); return { p, nova: p.chat('Numbers', 'agent'), mira: p.chat('Trip', 'mira') }; };

  { // attached, then another agent's chat
    const { p, nova, mira } = await pair();
    await p.go(nova); await p.attach('salary.csv');
    p.type('what do these add up to');
    await p.go(mira);
    A.eq([p.files(), p.box()], [[], ''], 'another agent\'s chat opens with an empty box: no file, no words');
    await p.send('hello');
    A.eq(runs(p), [['mira', 'hello', []]], 'and a message sent there carries nothing from the first chat');
    await p.station.runs[0].end('hi');
    await p.go(nova);
    A.eq([p.files(), p.box()], [['salary.csv'], 'what do these add up to'], 'the first chat still holds its file and its words');
    await p.send();
    A.eq(runs(p)[1], ['agent', 'what do these add up to', ['agent:salary.csv']], 'and sends them to its own agent');
    A.eq([p.files(), p.box()], [[], ''], 'once: the box is empty after');
    await p.go(mira); await p.go(nova);
    A.eq([p.files(), p.box()], [[], ''], 'and stays empty');
  }

  { // the upload is still running when the chat changes
    const { p, nova, mira } = await pair();
    await p.go(nova);
    const ready = p.station.hold('/api/attachments');
    await p.attach('plan.txt');
    A.eq(p.files(), ['plan.txt (uploading)'], 'the chip shows at once');
    await p.go(mira);
    A.eq(p.files(), [], 'the chat it was not put in never shows it');
    await ready();
    A.eq([p.files(), p.station.uploads.map(u => u.agent)], [[], ['agent']], 'it is stored for the agent it was given to, and still not shown here');
    await p.go(nova);
    A.eq(p.files(), ['plan.txt'], 'its own chat has it, ready');
  }

  { // so fast that the file has not even been read yet
    const { p, nova, mira } = await pair();
    await p.go(nova);
    p.paste('notes.txt'); p.App.openWorkstream(mira.id); await settle();
    A.eq(p.station.uploads.map(u => [u.agent, u.name]), [['agent', 'notes.txt']], 'the agent is fixed the moment the file is added, not when its upload starts');
    A.eq(p.files(), [], 'and the other chat never shows it');
  }

  { // Enter while it uploads, then another chat: the message and its file wait in their own chat
    const { p, nova, mira } = await pair();
    await p.go(nova);
    const ready = p.station.hold('/api/attachments');
    await p.attach('plan.txt'); await p.send('read this');
    await p.go(mira); await p.send('hello');
    await ready();
    A.eq(runs(p), [['mira', 'hello', []]], 'nothing of it goes to the other agent');
    await p.go(nova);
    A.eq(runs(p)[1], ['agent', 'read this', ['agent:plan.txt']], 'it goes to its own agent, with its file, when that chat is open again');
  }

  { // taken out again
    const { p, nova, mira } = await pair();
    await p.go(nova); await p.attach('old.txt');
    await p.go(mira); await p.go(nova); await p.unattach('old.txt');
    A.eq([p.files(), p.station.removed], [[], [{ agent: 'agent', path: 'uploads/1-old.txt' }]], 'removing a file deletes it from the agent it was stored for');
    const ready = p.station.hold('/api/attachments');
    await p.attach('secret.txt'); await p.unattach('secret.txt');
    A.eq(p.files(), [], 'a file can be removed while it uploads');
    await ready();
    A.eq(p.station.removed.map(r => r.path), ['uploads/1-old.txt', 'uploads/2-secret.txt'], 'and does not stay in the agent\'s folder when that upload ends');
  }

  { // the file picker is open while the chat changes (an agent may open another conversation)
    const { p, nova, mira } = await pair();
    await p.go(nova);
    const picker = p.document.getElementById('chat-attach-input');
    p.document.getElementById('chat-attach').click();
    p.App.openWorkstream(mira.id); await settle();
    picker.files = [new File(['inside'], 'picked.txt', { type: 'text/plain' })]; picker.onchange(); await settle();
    A.eq([p.files(), p.station.uploads.map(u => u.agent)], [[], ['agent']], 'a picked file goes to the chat the picker was opened in');
    await p.go(nova);
    A.eq(p.files(), ['picked.txt'], 'and waits there');
  }

  { // a deleted chat takes its files with it
    const { p, nova, mira } = await pair();
    await p.go(mira); await p.go(nova); await p.attach('gone.txt');
    const ready = p.station.hold('/api/attachments');
    p.paste('late.txt'); await settle(); p.type('never sent');
    p.App.deleteWorkstream(nova.id); await settle();
    A.ok(p.now().id !== nova.id, 'another chat is open');
    A.eq([p.files(), p.box()], [[], ''], 'the chat that opens next does not inherit its files or words');
    await ready();
    A.eq(p.station.removed.map(r => [r.agent, r.path]).sort(), [['agent', 'uploads/1-gone.txt'], ['agent', 'uploads/2-late.txt']], 'both are deleted from its agent, the one still uploading too');
    A.eq(p.files(), [], 'and neither shows up later');
  }

  { // COMMS starts again on the same station (a reconnect): nothing moves to another chat and nothing is lost
    const { p, nova, mira } = await pair();
    await p.go(mira); p.type('for mira');
    await p.go(nova); await p.attach('plan.txt'); p.type('for nova');
    p.Chat.init({ system: 'S', name: 'NOVA', ws: p.Workstreams.get(mira.id) }); await settle();
    p.Workstreams.switch(mira.id);
    A.eq([p.files(), p.box()], [[], 'for mira'], 'the chat it opens on has its own words');
    await p.go(nova);
    A.eq([p.files(), p.box()], [['plan.txt'], 'for nova'], 'and the other one its words and file');
  }

  { // a group: its file goes to the group, and only from the group
    const { p, nova, mira } = await pair();
    await p.go(mira); await p.attach('route.txt');
    await p.send('@finn check this route');
    A.eq(p.now().conversationMode, 'group', 'naming a second agent makes the chat a group');
    const said = id => p.station.groups.get(id).messages.filter(m => m.content !== 'hello' && m.content !== 'hi').map(m => [m.content, (m.artifactIds || []).map(a => p.station.groups.get(id).artifacts.find(x => x.id === a).name)]);
    A.eq(said(mira.id), [['@finn check this route', ['route.txt']]], 'the message reaches it with the file');
    A.eq([p.files(), p.box()], [[], ''], 'and leaves the box');
    await p.attach('map.txt'); p.type('for the group');
    await p.go(nova);
    A.eq([p.files(), p.box()], [[], ''], 'a one-on-one chat opened from the group has an empty box');
    await p.attach('mine.txt');
    await p.go(mira);
    A.eq([p.files(), p.box()], [['map.txt'], 'for the group'], 'the group kept its own');
    // the message is on its way when the chat changes
    const sent = p.station.hold('/api/groups send');
    p.press('Enter'); await settle(); await p.go(nova);
    A.eq(p.files(), ['mine.txt'], 'the other chat has its own file while the group\'s message is on its way');
    await sent();
    A.eq(said(mira.id)[1], ['for the group', ['map.txt']], 'the group got it');
    A.eq(p.files(), ['mine.txt'], 'and only the group\'s file was taken out');
    await p.go(mira);
    A.eq([p.files(), p.box()], [[], ''], 'a sent message is not waiting in the group\'s box');
  }

  { // General never becomes a group: a new one opens beside it, and what was in the box goes along
    const p = await open(), general = p.now(), mira = p.chat('Trip', 'mira');
    await p.attach('brief.txt');
    p.station.refuse.set('/api/groups send', { status: 409, body: { ok: false, error: 'Try again in a moment.' } });
    await p.send('@finn read the brief');
    const group = p.now();
    A.ok(group.id !== general.id && group.conversationMode === 'group', 'a group opened beside General');
    A.eq([p.files(), p.box()], [['brief.txt'], '@finn read the brief'], 'a message the group refused is in the group\'s box, file and all');
    await p.go(mira); A.eq([p.files(), p.box()], [[], ''], 'no other chat has any of it');
    await p.go(general); A.eq([p.files(), p.box()], [[], ''], 'General\'s box is empty: it moved');
    p.station.refuse.clear();
    await p.go(group); await p.send();
    A.eq(p.station.groups.get(group.id).artifacts.map(a => [a.name, a.text]), [['brief.txt', 'inside brief.txt']], 'and it can be sent from there');
  }

  { // the same message, and you open another chat while the group is being made
    const p = await open(), general = p.now(), mira = p.chat('Trip', 'mira');
    await p.attach('brief.txt');
    const made = p.station.hold('/api/groups create');
    await p.send('@finn read the brief'); await p.go(mira); await made();
    A.eq([p.now().id, p.files(), p.box()], [mira.id, [], ''], 'the chat you went to has nothing of it');
    const group = [...p.station.groups.values()][0], said = group.messages.filter(m => m.author === 'user').map(m => [m.content, m.artifactIds.map(id => group.artifacts.find(a => a.id === id).name)]);
    A.eq(said, [['@finn read the brief', ['brief.txt']]], 'you pressed Send: it goes to the group it asked for, file and all (0.17.0 review, F9: it used to wait there unsent, without a word)');
    await p.go(group.id); A.eq([p.files(), p.box()], [[], ''], 'and is not waiting in the group\'s box as well');
    await p.go(general); A.eq([p.files(), p.box()], [[], ''], 'and is not in General as well');
  }

  { // an agent opens that group while you are in another chat: what you had not sent stays in General, where only NOVA reads
    const p = await open(), general = p.now(), mira = p.chat('Trip', 'mira');
    await p.attach('pay.txt'); p.type('between us');
    await p.go(mira);
    const { group } = await p.GroupChat.addAgents(general, ['finn']); await settle();
    A.eq(p.now().id, mira.id, 'you stay where you were');
    await p.go(group); A.eq([p.files(), p.box()], [[], ''], 'the new group has nothing of it');
    await p.go(general); A.eq([p.files(), p.box()], [['pay.txt'], 'between us'], 'General still has it');
  }

  A.report('composer-files');
})().catch(e => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
