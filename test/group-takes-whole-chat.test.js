/* node test/group-takes-whole-chat.test.js — A CHAT THAT BECOMES A GROUP TAKES ALL OF ITS MESSAGES ALONG (0.17.0 review F10, 2026-12-24).

   THE BUG. The page keeps the newest 120 messages of a long chat; the station has every one. The group was made of the page's 120, in the
   place of the chat, and nothing said that the ones before them were missing: not the group, not its export. Searching the list for a word
   that was said early found nothing, without a word either.

   The real COMMS page runs here (test/helpers/chat-rig.js) against the real transcript store. */
'use strict';
const A = require('./_assert.js');
const { open, settle } = require('./helpers/chat-rig.js');

(async () => {
  // a chat of n messages, all of them on the station; the page reads it the way it does after a restart
  const long = async (n, text = i => 'message ' + i, extra = () => ({})) => {
    let p = await open(); const chat = p.chat('Launch', 'agent');
    for (let i = 3; i <= n; i++) p.station.write(chat.id, i % 2 ? 'user' : 'assistant', text(i), Object.assign({ ts: 1000 + i * 1000 }, extra(i)));
    p.App.persist(); p = await p.reopen(); await p.go(chat.id);
    return { p, chat: p.now() };
  };
  const group = p => [...p.station.groups.values()][0];
  const line = p => [...p.document.querySelectorAll('#gc-log .gc-masthead')].map(n => n.textContent).join('|');
  const expected = (n, text = i => 'message ' + i) => ['hello', 'hi'].concat(Array.from({ length: n - 2 }, (_, i) => text(i + 3)));
  const creates = p => p.station.asked.filter(a => a.body && a.body.op === 'create').map(a => a.body);

  for (const n of [40, 119, 121, 160, 1130]) {
    const { p, chat } = await long(n);
    const onPage = chat.history.filter(m => !m.truncated && !m.sys).length;
    A.eq(onPage, Math.min(n, 120), n + ' messages: the page holds the newest 120');
    await p.GroupChat.addAgents(chat, ['finn']); await settle();
    A.eq(group(p).messages.map(m => m.content), expected(n), n + ' messages: the group has every one, once, in order');
    A.eq(group(p).messages.map(m => m.author === 'user'), expected(n).map((_, i) => i % 2 === 0), n + ' messages: each by who said it');
    A.eq([group(p).id, line(p), p.toasts.filter(t => /not in this group/.test(t.text)).length], [chat.id, '', 0], n + ' messages: it is the same chat, and nothing is missing to speak of');
    const file = await p.GroupChat.exportBundle(chat.id, 'markdown');
    A.ok(/## Commander\n\nhello\n/.test(file.text) && !/not in this group|could not be read/.test(file.text), n + ' messages: its export begins with the first one');
  }

  { // what the chat never shows as somebody's words stays out: a tool's answer, a reply without words, a screen capture the station sent
    for (const n of [4, 160]) {
      const { p, chat } = await long(n);
      const hidden = [{ role: 'assistant', content: '', ts: 5e8 }, { role: 'tool', content: '{"ok":true}', ts: 5e8 }, { role: 'user', content: '[BEGIN EXTERNAL SCREEN CAPTURE — the actual pixel output of the tool call above.]', ts: 5e8 }];
      chat.history.push(...hidden, { role: 'assistant', content: 'the last word', ts: 5e8 + 1 });
      await p.GroupChat.addAgents(chat, ['finn']); await settle();
      A.eq(group(p).messages.map(m => m.content), expected(n).concat('the last word'), n + ' messages: only what somebody said is in the group');
    }
  }
  { // what the page has and the station does not show yet is not lost, and what both have is there once; files come along
    const { p, chat } = await long(150, undefined, i => i === 5 ? { attachments: [{ id: 'old', name: 'plan.txt', path: '.attachments/0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f.txt', kind: 'file' }] } : {});
    await p.send('one more'); await p.station.runs[0].end('done');
    await p.GroupChat.addAgents(chat, ['finn']); await settle();
    A.eq(group(p).messages.map(m => m.content), expected(150).concat('one more', 'done'), 'the newest exchange follows the rest');
    A.eq(creates(p)[0].history.filter(m => (m.attachments || []).length).map(m => [m.content, m.attachments[0].path]), [['message 5', '.attachments/0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f.txt']], 'a file of an early message is named to the group');
  }
  { // …and by a message in the box that names an agent
    const { p, chat } = await long(150);
    await p.send('@finn have a look');
    A.eq([group(p).id, group(p).messages.map(m => m.content)], [chat.id, expected(150).concat('@finn have a look')], '@finn from a long chat: all of it, then the message');
  }

  const UNREAD = 'The earlier messages of this chat could not be read, so no group was made. Try again in a moment.';
  for (const [how, no] of [['it does not answer', 'dead'], ['it cannot vouch for them', { status: 503, body: { error: 'x', code: 'TRANSCRIPT_UNVOUCHED' } }]]) {
    const { p, chat } = await long(150);
    p.station.refuse.set('/api/transcript', no);
    await p.send('@finn have a look');
    A.eq([p.station.groups.size, chat.conversationMode, p.box()], [0, 'direct', '@finn have a look'], 'the early messages cannot be read, ' + how + ': no group is made, the message is back in the box');
    A.ok(p.toasts.some(t => t.text === UNREAD), how + ': and it says so: ' + JSON.stringify(p.toasts.map(t => t.text)));
    p.station.refuse.clear(); await p.send();
    A.eq(group(p).messages.length, 151, how + ': the next try has them all');
  }
  { // reading them stops half way
    const { p, chat } = await long(1130), real = p.station.store.pageAfter;
    p.station.store.pageAfter = (id, after, limit) => { if (after > 0) throw new Error('disk'); return real(id, after, limit); };
    const no = await p.GroupChat.addAgents(chat, ['finn']).then(() => '', e => e.message); await settle();
    A.eq([p.station.groups.size, no], [0, UNREAD], 'half of them read is not all of them');
  }

  { // longer than one group can be made of: the chat stays, whole, and the group beside it says what it lacks
    const big = i => 'message ' + i + ' ' + 'ü'.repeat(4000), { p, chat } = await long(400, big);
    p.type('still writing'); await p.GroupChat.addAgents(chat, ['finn']); await settle();
    const g = group(p), kept = g.messages.length, gone = 400 - kept;
    A.ok(kept > 200 && gone > 0, 'as many as fit: ' + kept);
    A.eq(g.messages.map(m => m.content), expected(400, big).slice(gone), 'the newest ones, without a gap');
    A.ok(g.id !== chat.id, 'it is a chat of its own');
    A.eq([p.Workstreams.get(chat.id).conversationMode, p.Workstreams.get(chat.id).title, p.now().id, p.now().title], ['direct', 'Launch', g.id, 'Launch (group)'], 'the long chat is still there, and the group is on screen');
    const says = gone + ' earlier messages are not in this group. They are in “Launch”, the chat it was made from.';
    A.eq([line(p), p.document.getElementById('gc-notice').textContent], [says, says], 'it says so where the missing ones would stand, and as it opens');
    A.eq(p.box(), 'still writing', 'what was in the box came along, as it does from General');
    const file = await p.GroupChat.exportBundle(g.id, 'markdown'), json = await p.GroupChat.exportBundle(g.id, 'json');
    A.ok(file.text.includes('_' + says + '_') && json.doc.complete === false, 'its export says so too');
    const read = await p.Workstreams.readForExport(p.Workstreams.get(chat.id), url => p.Harness.api.get(url));
    A.eq([read.partial, read.rows.length], [false, 400], 'the export of the long chat still has every message');
    const other = p.chat('Trip', 'mira'); await p.go(other); await p.App.deleteWorkstream(chat.id, true); await settle(); p.Workstreams.get(chat.id) && p.Workstreams.del && p.Workstreams.del(chat.id);
    await p.go(g.id);
    A.eq(line(p), gone + ' earlier messages are not in this group. The chat it was made from is no longer in your list.', 'and never names a chat that is gone');
  }
  { // one enormous paste is cut by the station, it does not push the others out
    const { p, chat } = await long(130, i => i === 6 ? 'x'.repeat(3 << 20) : 'message ' + i);
    await p.GroupChat.addAgents(chat, ['finn']); await settle();
    A.eq([group(p).id, group(p).messages.length], [chat.id, 130], 'a message longer than a group keeps leaves the others where they are');
  }

  { // what is saved of a long group stays small: the station has it
    const { p, chat } = await long(400, i => 'message ' + i + ' ' + 'y'.repeat(1500));
    await p.GroupChat.addAgents(chat, ['finn']); await settle(); p.App.persist();
    const saved = JSON.parse([...p.disk.values()].find(v => /"workstreams"/.test(v))).workstreams.find(w => w.id === chat.id);
    A.ok(JSON.stringify(saved.history).length < 300000 && saved.history[0].truncated && saved.history.at(-1).content.startsWith('message 400 '), 'the browser keeps the newest of it: ' + JSON.stringify(saved.history).length);
    A.eq(p.Workstreams.get(chat.id).history.length, 400, 'and the page has all of them');
    const again = await p.reopen(); await again.go(chat.id);
    A.eq(again.Workstreams.get(chat.id).history.length, 400, 'also after a restart, once it is open'); again.close();
  }

  { // the search of the list: a long chat is searched as far as the page has it, and that is said
    const { p, chat } = await long(150, i => i === 4 ? 'the pelican budget' : 'message ' + i);
    A.eq([p.Workstreams.search('pelican').length, p.Workstreams.searchIncomplete(() => true), p.Workstreams.searchCut(() => true)], [0, false, true], 'a word said before its first message here is not found: the list can tell');
    A.eq(p.Workstreams.searchCut(w => w.id !== chat.id), false, 'only of the chats that are asked about');
    await p.GroupChat.addAgents(chat, ['finn']); await settle();
    A.eq([p.Workstreams.search('pelican').map(h => h.id), p.Workstreams.searchCut(() => true)], [[chat.id], false], 'the group has all of it: the word is found');
  }

  A.report('group-takes-whole-chat');
})().catch(e => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
