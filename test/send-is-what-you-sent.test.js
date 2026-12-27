/* node test/send-is-what-you-sent.test.js — WHAT GOES OUT IS WHAT STOOD IN THE BOX WHEN YOU PRESSED SEND (0.17.0 review F1, F9, 2026-12-24).

   THE BUG. A message whose file was still uploading, and one whose group was still being made, stayed in the box while the page
   waited, and was put together only then: a file added after Send went along, and it went to whoever had been picked by then.
   A message whose file could not be uploaded went without it.

   The real COMMS page runs here (test/helpers/chat-rig.js), driven through the box itself. What is checked is what the station
   was asked for: the words, the agents, the reply, the mode and the files of every message. */
'use strict';
const A = require('./_assert.js');
const { open, settle } = require('./helpers/chat-rig.js');

(async () => {
  // what the station's groups were sent: the group, the words, whom they are for, what they answer, how many reply, and the files by name
  const sent = p => p.station.asked.filter(a => a.route === '/api/groups' && a.body && a.body.op === 'send').map(a => a.body).map(b => ({ group: b.id, text: b.text, to: b.recipients, reply: b.replyTo || null,
    ...(b.all ? { all: true } : {}), ...(b.independent ? { independent: true } : {}), files: b.artifactIds.map(id => p.station.groups.get(b.id).artifacts.find(a => a.id === id).name) }));
  const runs = p => p.station.runs.map(r => [r.agent, r.said, r.files.map(f => f.replace(/^uploads\/\d+-/, ''))]);
  const el = (p, id) => p.document.getElementById(id);
  const to = p => el(p, 'gc-recipients').textContent.replace('✕', '').replace(/^to/, '');
  const name = async (p, who) => { [...p.document.querySelectorAll('#gc-log .gc-who')].find(b => b.textContent === who).click(); await settle(); };
  const notice = p => el(p, 'gc-notice').textContent;
  // a group in which every agent has said something, on screen
  const crewChat = async () => {
    const p = await open(), chat = p.chat('Launch', 'agent'), other = p.chat('Trip', 'mira');
    await p.GroupChat.addAgents(chat, ['finn', 'mira']); await settle();
    const g = p.station.groups.get(chat.id);
    g.messages.push({ id: 'by-finn', author: 'finn', content: 'the numbers are in', at: 1002 }, { id: 'by-mira', author: 'mira', content: 'the trip is booked', at: 1003 }); g.revision++;
    await p.go(other); await p.go(chat);
    return { p, chat, other, g };
  };

  { // F1: a group, and the upload is slow
    const { p, chat } = await crewChat();
    await name(p, 'FINN'); A.eq(to(p), 'FINN', 'the message is for FINN');
    const ready = p.station.hold('/api/attachments');
    p.paste('first.txt'); await settle();
    await p.send('for FINN only');
    A.eq([p.box(), p.files(), to(p), p.pills().length], ['', [], '', 1], 'Send takes the words, the file and the name out of the box; the message waits above it');
    A.ok(/for FINN only/.test(p.pills()[0]) && /uploading 1 file/.test(p.pills()[0]), 'and says what it waits for: ' + p.pills()[0]);
    A.ok(el(p, 'chat-queued').style.display !== 'none', 'on screen in a group too');
    // a new draft, with everything about it different
    el(p, 'gc-mode-independent').click(); await name(p, 'MIRA'); p.paste('second.txt'); p.type('a draft for MIRA'); await settle();
    A.eq(sent(p), [], 'nothing goes before its file is there');
    await ready();
    A.eq(sent(p), [{ group: chat.id, text: 'for FINN only', to: ['finn'], reply: 'by-finn', files: ['first.txt'] }], 'it goes to FINN with its own file, and nothing picked or added later is in it');
    A.eq([p.box(), p.files(), to(p), p.pills()], ['a draft for MIRA', ['second.txt'], 'MIRA', []], 'the new draft kept its words, its file and MIRA');
    await p.send();
    A.eq(sent(p)[1], { group: chat.id, text: 'a draft for MIRA', to: ['mira'], reply: 'by-mira', files: ['second.txt'] }, 'and goes as it stands');
  }

  for (const [how, back] of [['another chat is open when the file is there', false], ['you left and came back', true]]) {
    const { p, chat, other } = await crewChat();
    await name(p, 'FINN');
    const ready = p.station.hold('/api/attachments');
    p.paste('first.txt'); await settle(); await p.send('for FINN only');
    await p.go(other); p.type('about the trip'); await settle(); if (back) await p.go(chat);
    await ready();
    A.eq(sent(p), [{ group: chat.id, text: 'for FINN only', to: ['finn'], reply: 'by-finn', files: ['first.txt'] }], how + ': it goes to the group it was written in');
    A.eq([runs(p), p.box()], [[], back ? '' : 'about the trip'], how + ': and the chat on screen has nothing of it');
    await p.go(chat); A.eq([p.box(), p.files(), p.pills()], ['', [], []], how + ': it is not waiting in the group as well');
  }

  { // two messages keep their order, and each its own
    const { p, chat } = await crewChat();
    const ready = p.station.hold('/api/attachments');
    p.paste('first.txt'); await settle(); await p.send('read this');
    await name(p, 'MIRA'); await p.send('and book the hotel');
    A.eq([sent(p), p.pills().length, p.box(), to(p)], [[], 2, '', ''], 'a message typed after it stands behind it');
    await ready();
    A.eq(sent(p), [{ group: chat.id, text: 'read this', to: [], reply: null, files: ['first.txt'] }, { group: chat.id, text: 'and book the hotel', to: ['mira'], reply: 'by-mira', files: [] }], 'they go in the order they were sent, each to its own agent');
    A.eq(p.pills(), [], 'and leave the line');
  }

  { // taken back, STOP, and a refusal: the words, the file and the agent are in the box again
    const { p, chat } = await crewChat();
    const waiting = async () => { await name(p, 'FINN'); const ready = p.station.hold('/api/attachments'); p.paste('first.txt'); await settle(); await p.send('for FINN only'); return ready; };
    let ready = await waiting();
    p.document.querySelector('#chat-queued .queued-x').click(); await settle();
    A.eq([p.box(), p.files(), to(p), p.pills()], ['for FINN only', ['first.txt (uploading)'], 'FINN', []], '✕ takes the message back whole');
    await ready(); A.eq([sent(p), p.files()], [[], ['first.txt']], 'and it is not sent');
    await p.unattach('first.txt'); p.type('');
    ready = await waiting(); p.Chat.stopActive(); await settle();
    A.eq([p.box(), p.files(), to(p), p.pills()], ['for FINN only', ['first.txt (uploading)'], 'FINN', []], 'STOP gives it back as well');
    await ready(); A.eq(sent(p), [], 'and nothing is sent behind it');
    await p.unattach('first.txt'); p.type('');
    ready = await waiting();
    p.station.refuse.set('/api/groups send', { status: 409, body: { ok: false, error: 'Try again in a moment.' } });
    await ready();
    A.eq([p.box(), p.files(), to(p), p.pills(), notice(p)], ['for FINN only', ['first.txt'], 'FINN', [], 'Try again in a moment.'], 'refused: it is back in the box, and the reason is on screen');
    p.station.refuse.clear(); await p.send();
    A.eq(sent(p).at(-1), { group: chat.id, text: 'for FINN only', to: ['finn'], reply: 'by-finn', files: ['first.txt'] }, 'Send again sends it as it was');
  }

  { // the answer to it is lost: one more press is the same message, not a second one
    const { p } = await crewChat();
    await name(p, 'FINN'); const ready = p.station.hold('/api/attachments'); p.paste('first.txt'); await settle(); await p.send('for FINN only');
    p.station.refuse.set('/api/groups send', 'dead'); await ready();
    A.eq([p.box(), p.files(), to(p)], ['for FINN only', ['first.txt'], 'FINN'], 'it is back in the box');
    p.station.refuse.clear(); await p.send();
    const keys = p.station.asked.filter(a => a.body && a.body.op === 'send').map(a => a.body.key);
    A.eq([keys.length > 1, new Set(keys).size], [true, 1], 'the station can tell that both are one message');
  }

  { // StarNet closes while it waits: message, file and agent are back
    const { p, chat } = await crewChat();
    await name(p, 'FINN'); await p.attach('here.txt'); p.station.hold('/api/attachments'); p.paste('slow.txt'); await settle(); await p.send('for FINN only');
    const again = await p.reopen(); await again.go(chat.id);
    A.eq([again.box(), again.files(), to(again)], ['for FINN only', ['here.txt', 'Attach again: slow.txt (failed)'], 'FINN'], 'after a restart it is in the box, for FINN');
    A.eq(sent(again), [], 'and was not sent'); again.close();
  }

  // F9: "@finn …" from a one-on-one chat. The group is still being made while you go on
  for (const general of [false, true]) {
    const where = general ? 'General' : 'a chat with one agent';
    const p = await open(), chat = general ? p.now() : p.chat('Numbers', 'agent');
    await p.go(chat); await p.attach('report.txt');
    const made = p.station.hold('/api/groups create');
    await p.send('@finn check this');
    A.eq([p.box(), p.files(), p.pills().length], ['', [], 1], where + ': the message has left the box and waits above it');
    await p.attach('later.txt'); p.type('only for NOVA');
    await made();
    const group = [...p.station.groups.values()][0];
    A.eq(sent(p), [{ group: group.id, text: '@finn check this', to: [], reply: null, files: ['report.txt'] }], where + ': the group gets what was sent, without the file added after it');
    A.eq(group.artifacts.map(a => a.name), ['report.txt'], where + ': no agent of the group can open the later file');
    A.eq([p.now().id, p.box(), p.files(), p.pills()], [chat.id, 'only for NOVA', ['later.txt'], []], where + ': the new draft is where you typed it, not sent');
    if (general) {
      A.eq(p.toasts.filter(t => t.go && t.go.ws === group.id).length, 1, 'General stays on screen while you type there: a notice opens the group');
      await p.send(); A.eq(runs(p), [['agent', 'only for NOVA', ['later.txt']]], 'and the draft goes to NOVA alone');
      await p.go(group); A.eq([p.box(), p.files()], ['', []], 'nothing of it is in the group');
    }
  }

  { // …the group is there, and the upload is not
    const p = await open(), chat = p.chat('Numbers', 'agent'); await p.go(chat);
    const ready = p.station.hold('/api/attachments'); p.paste('report.txt'); await settle();
    await p.send('@finn check this'); A.eq([p.now().conversationMode, sent(p), p.pills().length], ['group', [], 1], 'the group opens, its first message waits for the file');
    p.paste('later.txt'); await settle(); await name(p, 'NOVA'); p.type('next'); await ready();
    A.eq(sent(p), [{ group: chat.id, text: '@finn check this', to: [], reply: null, files: ['report.txt'] }], 'and goes with that file, to the agent it names');
    A.eq([p.box(), p.files(), to(p)], ['next', ['later.txt'], 'NOVA'], 'the next draft is untouched');
  }

  { // …another chat is opened, and the group cannot be made
    const p = await open(), general = p.now(), mira = p.chat('Trip', 'mira');
    await p.attach('brief.txt'); let made = p.station.hold('/api/groups create');
    await p.send('@finn read the brief'); await p.go(mira); p.type('about the trip'); await made();
    const group = [...p.station.groups.values()][0];
    A.eq(sent(p), [{ group: group.id, text: '@finn read the brief', to: [], reply: null, files: ['brief.txt'] }], 'you moved on: it still goes to the group it asked for');
    A.eq([p.now().id, p.box(), p.files()], [mira.id, 'about the trip', []], 'and you stay where you are');
    await p.go(general); p.station.refuse.set('/api/groups create', { status: 409, body: { ok: false, error: 'No room for another group.' } });
    await p.attach('brief.txt'); made = p.station.hold('/api/groups create'); await p.send('@finn read the brief'); p.type('and then'); await made();
    A.eq([p.now().id, p.box(), p.files(), p.pills()], [general.id, '@finn read the brief\nand then', ['brief.txt'], []], 'no group: the message is back in the box, ahead of what was typed since');
    A.ok(p.toasts.some(t => /No room for another group/.test(t.text)), 'and the reason is said');
  }

  { // a quick group message: what is typed while the station answers is the next one
    const { p, chat } = await crewChat();
    const answered = p.station.hold('/api/groups send');
    await p.send('first'); p.press('Enter'); p.add(' and more'); await answered();
    A.eq([sent(p).map(m => m.text), p.box()], [['first'], 'and more'], 'the sent words leave the box, those typed after them stay');
    await p.send(); A.eq(sent(p)[1], { group: chat.id, text: 'and more', to: [], reply: null, files: [] }, 'and go on their own');
  }

  // A FILE THAT COULD NOT BE UPLOADED: its message waits in the box and says so
  const NOT_SENT = /^Your message was not sent: “big\.zip” could not be attached\. Attach it again or take it out, then send\.$/;
  for (const kind of ['one agent', 'a group']) {
    const start = async () => { if (kind === 'a group') return crewChat(); const p = await open(), chat = p.chat('Numbers', 'agent'), other = p.chat('Trip', 'mira'); await p.go(chat); return { p, chat, other }; };
    const said = p => kind === 'a group' ? [notice(p)] : p.lines();
    const out = p => kind === 'a group' ? sent(p).map(m => [m.text, m.files]) : runs(p).map(r => r.slice(1));
    const NO = { status: 500, body: { ok: false, error: 'disk full' } };
    { // it fails after Send
      const { p, chat } = await start(); await p.attach('good.txt'); p.station.refuse.set('/api/attachments', NO); const ready = p.station.hold('/api/attachments');
      p.paste('big.zip'); await settle(); await p.send('compare these two'); await ready();
      A.eq([out(p), p.box(), p.files(), p.pills()], [[], 'compare these two', ['good.txt', 'big.zip (failed)'], []], kind + ': the message is back in the box with its files');
      A.ok(said(p).some(t => NOT_SENT.test(t.replace(/^SYSTEM\s*/i, ''))), kind + ': and says why: ' + JSON.stringify(said(p).slice(-2)));
      await p.send(); A.eq([out(p), p.box()], [[], 'compare these two'], kind + ': Send does not send it without the file either');
      p.station.refuse.clear(); await p.attach('big.zip'); A.eq(p.files(), ['good.txt', 'big.zip'], kind + ': attached again it takes the place of the failed one');
      await p.send(); A.eq([out(p), p.box(), p.files()], [[['compare these two', ['good.txt', 'big.zip']]], '', []], kind + ': and the message goes whole'); void chat;
    }
    { // it had failed before Send, and is taken out
      const { p } = await start(); p.station.refuse.set('/api/attachments', NO); await p.attach('big.zip');
      await p.send('compare these two'); A.eq([out(p), p.box(), p.files()], [[], 'compare these two', ['big.zip (failed)']], kind + ': a file that had failed already keeps the message too');
      await p.unattach('big.zip'); await p.send(); A.eq(out(p), [['compare these two', []]], kind + ': taken out, the words go alone');
    }
    { // you are elsewhere when it fails
      const { p, chat, other } = await start(); p.station.refuse.set('/api/attachments', NO); const ready = p.station.hold('/api/attachments');
      p.paste('big.zip'); await settle(); await p.send('compare these two'); await p.go(other); p.type('about the trip'); await ready();
      A.eq([out(p), p.box(), p.files()], [[], 'about the trip', []], kind + ': nothing is sent, and the chat on screen has nothing of it');
      A.ok(p.toasts.some(t => /not sent/.test(t.text) && t.go && t.go.ws === chat.id), kind + ': a notice says so and opens its chat');
      await p.go(chat); A.eq([p.box(), p.files()], ['compare these two', ['big.zip (failed)']], kind + ': there it waits');
    }
  }
  { // …with a message waiting behind it
    const p = await open(), chat = p.chat('Numbers', 'agent'); await p.go(chat);
    p.station.refuse.set('/api/attachments', { status: 500, body: { ok: false } }); const ready = p.station.hold('/api/attachments');
    p.paste('big.zip'); await settle(); await p.send('read this'); await p.send('hello again'); await ready();
    A.eq([runs(p), p.box(), p.files(), p.pills()], [[['agent', 'hello again', []]], 'read this', ['big.zip (failed)'], []], 'the message behind it goes, the one without its file waits in the box');
  }
  // F6: the group has the message, and only the answer to it was lost
  for (const [what, words, files] of [['files alone', '', ['a.txt', 'b.txt']], ['a file with words', 'read this', ['a.txt']]]) {
    const { p, chat, g } = await crewChat(), real = p.station.group;
    await p.attach(...files);
    p.station.group = (id, body) => { const r = real(id, body); if (body && body.op === 'send') throw new TypeError('Failed to fetch'); return r; };
    await p.send(words); p.station.group = real;
    A.eq([g.messages.at(-1).artifactIds.length, p.box(), p.files()], [files.length, words, files], what + ': the station has it, the page cannot know yet');
    const again = await p.reopen(); await again.go(chat.id);
    A.eq([again.box(), again.files(), again.pills()], ['', [], []], what + ': after a restart the chat shows it as sent, so it is not in the box as well');
    A.ok(!/not sent/i.test(notice(again) + again.toasts.map(t => t.text)), what + ': and nothing says it was not sent'); again.close();
  }
  { // …a file that was not sent stays, whatever else the group was sent since
    const { p, chat, g } = await crewChat(); await p.attach('mine.txt');
    const again = await p.reopen(); g.messages.push({ id: 'phone', author: 'user', content: 'Please review the attached files.', at: Date.now() + 5, artifactIds: ['x'] }); g.artifacts.push({ id: 'x', agentId: 'user', attachmentKey: 'from-the-phone', name: 'other.txt' }); g.revision++;
    await again.go(chat.id); A.eq(again.files(), ['mine.txt'], 'another message with other files does not take it out'); again.close();
  }

  { // the chat became a group while words for its one agent waited: they come back, they never go to whom the group is asked next
    const p = await open(), chat = p.chat('Numbers', 'agent'); await p.go(chat);
    const ready = p.station.hold('/api/attachments'); p.paste('a.txt'); await settle(); await p.send('for NOVA'); await p.send('and this'); A.eq(p.pills().length, 2, 'two messages wait');
    await p.GroupChat.addAgents(chat, ['finn']); await settle(); await ready();
    A.eq([sent(p), runs(p), p.box(), p.files(), p.pills()], [[], [], 'for NOVA\nand this', ['a.txt'], []], 'both are back in the box, in order');
    A.ok(/not sent/.test(notice(p)), 'and the group says so: ' + notice(p));
  }

  { // …in a message that makes a group
    const p = await open(), chat = p.chat('Numbers', 'agent'); await p.go(chat);
    p.station.refuse.set('/api/attachments', { status: 500, body: { ok: false } }); const ready = p.station.hold('/api/attachments');
    p.paste('big.zip'); await settle(); await p.send('@finn read this'); await ready();
    A.eq([sent(p), p.box(), p.files()], [[], '@finn read this', ['big.zip (failed)']], 'the group is there, and its first message waits in the box');
    A.ok(NOT_SENT.test(notice(p)), 'and says why: ' + notice(p));
  }

  A.report('send-is-what-you-sent');
})().catch(e => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
