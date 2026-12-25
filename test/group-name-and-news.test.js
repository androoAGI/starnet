/* node test/group-name-and-news.test.js — A GROUP'S NAME AND ITS UNREAD MARK (0.17.0 review chats-04 and the reviewer's name check, 2026-12-24).

   THE BUGS. Every change of a group moves its updatedAt, and the crew list took that for a message: a group you had read was marked
   unread because you renamed it. A group nobody named was "ATLAS, RHEA +1" over the chat and "Group chat" in the crew list. The real page
   (test/helpers/chat-rig.js) and the station's real group store (sidecar/group-sessions.js) run here. */
'use strict';
const A = require('./_assert.js');
const { open, settle } = require('./helpers/chat-rig.js');

(async () => {
  const p = await open({ crew: [{ id: 'agent', name: 'NOVA' }, { id: 'mira', name: 'MIRA' }, { id: 'finn', name: 'FINN' }] });
  const chat = p.chat('Launch', 'agent'), other = p.chat('Other', 'mira');
  await p.GroupChat.addAgents(chat, ['finn', 'mira']); await p.go(chat.id);
  const g = [...p.station.groups.values()][0], ws = p.Workstreams.get(chat.id), unread = () => p.Workstreams.unread(ws);
  const now = () => { p.pass(1000); g.revision++; return Date.now() + p.station.late; };   // a second later the group changed
  // the crew list's own look at the groups (group-chat.js watch), which comes round every 4 s
  const look = async () => { g.newsAt = Math.max(0, ...g.messages.map(m => m.at || 0), ...g.turns.map(t => t.endedAt || 0)); await p.ring(4000); };
  await p.go(other); await look();
  A.eq(unread(), false, 'a group you have read');
  g.title = 'Second name'; g.updatedAt = now(); await look();
  A.eq([unread(), ws.title], [false, 'Second name'], 'renamed: no message came, so it is not unread');
  g.members = ['agent', 'finn']; g.updatedAt = now(); await look();
  A.eq(unread(), false, 'an agent left: not unread');
  g.messages.push({ id: 'n', author: 'finn', content: 'done', at: now() }); g.updatedAt = now(); await look();
  A.eq(unread(), true, 'a reply came: unread');
  await p.go(chat.id); await p.go(other); await look(); A.eq(unread(), false, 'read');
  g.turns.push({ id: 't', agentId: 'finn', state: 'failed', endedAt: now() }); g.updatedAt = now(); await look();
  A.eq(unread(), true, 'a turn failed without a word: that is news too');

  g.title = 'Group chat'; g.members = ['agent', 'finn', 'mira']; await look();
  A.eq([p.Workstreams.titleOf(ws), p.Workstreams.titleOf(chat.id)], ['NOVA, FINN +1', 'NOVA, FINN +1'], 'a group nobody named goes by its members, lead first');
  await p.go(chat.id); A.ok(p.document.getElementById('comms-title').textContent.includes('NOVA, FINN +1'), 'and over the chat: ' + p.document.getElementById('comms-title').textContent);
  g.title = 'Launch plan'; g.revision++; await p.go(other); await look(); A.eq(p.Workstreams.titleOf(ws), 'Launch plan', 'a name somebody gave stays');
  A.eq([p.Workstreams.titleOf({ id: 'x', title: '', conversationMode: 'group' }), p.Workstreams.titleOf({ id: 'y', title: 'Group chat' })], ['Group chat', 'Group chat'], 'members not known yet, or one agent\'s chat of that name: as it is');
  p.close(); await settle();

  { // the station says when there was last something to read
    const src = require('fs').readFileSync(require('path').join(__dirname, '../sidecar/group-sessions.js'), 'utf8');
    const row = /const row = g => \((\{[\s\S]*?\})\);/.exec(src)[1], of = g => new Function('g', 'ACTIVE', 'return (' + row + ');')(g, new Set());
    const base = { id: 'g', title: 'x', members: ['agent'], leadId: 'agent', updatedAt: 99, messages: [], turns: [], questions: [] };
    A.eq([of(base).newsAt, of({ ...base, messages: [{ at: 5 }, { at: 7 }] }).newsAt, of({ ...base, messages: [{ at: 5 }], turns: [{ endedAt: 9 }, {}] }).newsAt], [0, 7, 9], 'the group list carries the last message or ended turn, never a change');
  }
  A.report('group-name-and-news');
})().catch(e => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
