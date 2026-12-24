/* node test/composer-drafts.test.js — WHAT YOU HAVE NOT SENT IS STILL THERE AFTER A RESTART (0.17 review B11, 2026-12-21).

   THE BUG. A chat's unsent words, its files and the messages waiting their turn lived in the page only, so closing StarNet
   lost them, though the release notes promise "return to a conversation to finish a saved draft". Now they are on the chat's
   own record (`draft`), written whenever the station is saved and a moment after you stop typing. A message that went is never
   a draft again, even when StarNet dies between the two.

   The real COMMS page runs here (test/helpers/chat-rig.js) with app.js's own save. reopen() closes the window the way a person
   does; open({ disk, station }) again without it is a crash. */
'use strict';
const vm = require('node:vm');
const A = require('./_assert.js');
const { open } = require('./helpers/chat-rig.js');
const { readFrontendFile } = require('./helpers/frontend-source.js');
const { merge } = require('../sidecar/save-merge.js');
const { mergeDelta } = require('../frontend/app/cloudsavecore.js');
const { encode } = require('../frontend/app/steering-message.js');

const PAUSED = 2400;   // longer than the pause in typing after which the station is saved

(async () => {
  const at = p => [p.now().agentId, p.box(), p.files()];
  const crash = (p, disk) => open({ disk: disk || new Map(p.disk), station: p.station });
  const said = p => p.station.runs.filter(r => r.chat).map(r => [r.agent, r.said]);
  const saved = p => JSON.parse(p.disk.get('starnet.save'));
  const count = (p, text) => p.log().split(text).length - 1;

  { // type, close, reopen
    let p = await open();
    const nova = p.chat('Budget', 'agent'), mira = p.chat('Trip', 'mira'), other = p.chat('Notes', 'agent');
    await p.go(nova); p.type('the salary list\nis wrong');
    await p.go(mira); p.type('book the train');
    p = await p.reopen();
    A.eq([p.now().id, at(p)], [mira.id, ['mira', 'book the train', []]], 'the chat you had open still has its words');
    await p.go(nova.id); A.eq(at(p), ['agent', 'the salary list\nis wrong', []], 'and so has the one you had left');
    await p.go(other.id); A.eq(at(p), ['agent', '', []], 'a chat you typed nothing in is empty');
    A.eq([said(p), count(p, 'not sent')], [[], 0], 'nothing was sent, and there is nothing to explain');
    p = await p.reopen(); await p.go(nova.id);
    A.eq(p.box(), 'the salary list\nis wrong', 'they are there after the next restart too');
    await p.send(); A.eq(said(p), [['agent', 'the salary list\nis wrong']], 'and go to the agent they were typed for');
    p = await p.reopen(); await p.go(nova.id);
    A.eq([p.box(), count(p, 'is wrong')], ['', 1], 'once sent they are in the chat, not in the box');
  }

  { // StarNet dies: no close, no last save
    let p = await open(); await p.go(p.chat('Budget', 'agent'));
    const saves = p.saves; for (const letter of 'half a sentence') p.add(letter);
    A.eq(p.saves, saves, 'typing does not save at every letter'); await p.sleep(PAUSED);
    A.eq(p.saves, saves + 1, 'the words are saved once you stop for a moment'); await p.sleep(PAUSED); A.eq(p.saves, saves + 1, 'and not again while nothing changes');
    const typed = new Map(p.disk);
    p = await crash(p); A.eq(p.box(), 'half a sentence', 'they are there though StarNet died');

    await p.send();   // the run is still going
    let q = await crash(p); A.eq([q.box(), count(q, 'half a sentence')], ['', 1], 'a message that just went is no draft');
    q = await crash(p, typed); A.eq([q.box(), count(q, 'half a sentence')], ['', 1], 'nor is it when the last save never reached the disk: the chat shows it went');
    A.eq(saved(q).workstreams.some(w => w.draft), false, 'and the station forgets the draft');
    q.type('half a sentence'); q = await q.reopen(); A.eq(q.box(), 'half a sentence', 'the same words typed again are a new draft');
  }

  { // the same for a message that joined a running task
    let p = await open(); const nova = p.chat('Budget', 'agent'); await p.go(nova);
    await p.send('sum the list'); p.type('and the\ntotals'); await p.sleep(PAUSED);
    let typed = new Map(p.disk); await p.send();
    A.eq(p.box(), '', 'the note went to the running task');
    const note = p.station.asked.filter(a => a.route === '/api/run/steer' && a.body).pop().body.message;   // the row the station writes when the task reads it
    p.station.write(nova.id, 'user', note.text, { kind: 'steer', noteId: note.id, steeringWire: encode(note), sourceRunId: 'run-1' });
    A.eq((await crash(p, typed)).box(), '', 'a note the task has read is no draft');
  }

  { // a group chat keeps its draft by the same rules
    let p = await open(); const mira = p.chat('Trip', 'mira'); await p.go(mira); await p.send('@finn join us');
    const group = p.now().id; A.eq(p.now().conversationMode, 'group', 'a group');
    p.type('pack the bags'); await p.attach('list.txt');
    p = await p.reopen(); A.eq([p.now().id, p.box(), p.files()], [group, 'pack the bags', ['list.txt']], 'the group you had open still has its words and its file');
    await p.go(p.chat('Notes', 'agent')); p.type('for nova only');
    p = await p.reopen(); A.eq(at(p), ['agent', 'for nova only', []], 'left for another chat, that one has its own');
    await p.sleep(PAUSED); const typed = new Map(p.disk);
    await p.go(group); A.eq([p.box(), p.files()], ['pack the bags', ['list.txt']], 'and the group has the group\'s');
    await p.send(); A.eq([p.box(), p.files()], ['', []], 'it goes to the group');
    A.eq(p.station.groups.get(group).messages.filter(m => m.content === 'pack the bags').length, 1, 'once');
    p = await crash(p, typed); await p.go(group); A.eq([p.box(), p.files()], ['', []], 'and is no draft, though StarNet died before it was saved');
    p = await p.reopen(); await p.go(group); A.eq([p.box(), p.files()], ['', []], 'nor after the next restart');
  }

  { // words you took out are not brought back
    let p = await open(); await p.go(p.chat('Budget', 'agent'));
    p.type('never mind'); await p.sleep(PAUSED); p.type(''); await p.settle();
    p = await crash(p); A.eq(p.box(), '', 'an emptied box is empty after a restart');
  }

  { // files: the station has one, the other never got there
    let p = await open(); const nova = p.chat('Budget', 'agent'); await p.go(nova);
    p.type('read these'); await p.attach('plan.txt');
    const stored = p.station.hold('/api/attachments'); p.paste('big.csv'); await p.settle();
    p = await p.reopen(); await stored();
    A.eq(at(p), ['agent', 'read these', ['plan.txt', 'Attach again: big.csv (failed)']], 'the stored file is still attached, and the other one says it has to be attached again');
    p = await p.reopen();
    A.eq(p.files(), ['plan.txt', 'Attach again: big.csv (failed)'], 'it still says so after another restart');
    await p.attach('big.csv'); A.eq(p.files(), ['plan.txt', 'big.csv'], 'attaching it again takes the note away');
    const uploads = p.station.uploads.length; await p.send();
    A.eq(p.station.runs[0].files.map(f => [f.replace(/^uploads\/\d+-/, ''), p.station.fileFor(f)]), [['plan.txt', 'agent'], ['big.csv', 'agent']], 'both go with the message, to the agent they are stored for');
    A.eq([p.station.uploads.length, p.station.removed], [uploads, []], 'nothing was uploaded twice or removed');
    p = await p.reopen(); A.eq(at(p), ['agent', '', []], 'and nothing of it is left in the box');
  }

  { // messages waiting their turn, one of them for its file
    let p = await open(); const nova = p.chat('Budget', 'agent'), mira = p.chat('Trip', 'mira'); await p.go(nova);
    await p.send('sum the list'); p.type('/queue call the bank'); p.press('Escape'); await p.send();
    p.station.hold('/api/attachments'); p.paste('plan.txt'); p.type('then read this'); p.press('Enter'); await p.settle();
    p.type('and'); A.eq(p.pills().length, 2, 'two messages wait for the running task');
    await p.go(mira); p.station.write(nova.id, 'assistant', 'done');
    p = await p.reopen(); A.eq(at(p), ['mira', '', []], 'the chat on screen has nothing of them');
    await p.go(nova.id);
    A.eq(at(p), ['agent', 'call the bank\nthen read this\nand', ['Attach again: plan.txt (failed)']], 'they are back in their own chat\'s box, in order');
    A.eq([count(p, 'Your 2 messages were not sent — they are back in the message box.'), said(p)], [1, [['agent', 'sum the list']]], 'it says so, and sends nothing');
    p = await p.reopen();
    A.eq([p.box(), count(p, 'not sent')], ['call the bank\nthen read this\nand', 0], 'after that they are one draft like any other');
  }

  { // a queued message that went before StarNet died, and one that did not
    let p = await open(); const nova = p.chat('Budget', 'agent'); await p.go(nova); await p.send('sum the list');
    for (const line of ['/queue call the bank', '/queue book the train']) { p.type(line); p.press('Escape'); await p.send(); }
    await p.sleep(PAUSED); const waiting = new Map(p.disk);
    await p.station.runs[0].end('done'); A.eq(said(p)[1], ['agent', 'call the bank'], 'the first one goes when the task is done');
    p = await crash(p, waiting);
    A.eq([p.box(), count(p, 'Your message was not sent — it is back in the message box.')], ['book the train', 1], 'only the one that never went is back');
  }

  { // the same when you do not open that chat until the restart after, and when the station cannot read it at first
    let p = await open(); const nova = p.chat('Budget', 'agent'), mira = p.chat('Trip', 'mira'); await p.go(nova); await p.send('sum the list');
    for (const line of ['/queue call the bank', '/queue book the train']) { p.type(line); p.press('Escape'); await p.send(); }
    await p.go(mira); await p.sleep(PAUSED); const waiting = new Map(p.disk);
    await p.go(nova); await p.station.runs[0].end('done'); A.eq(said(p)[1], ['agent', 'call the bank'], 'the first one goes');
    p = await crash(p, waiting); p.type('for mira'); p = await p.reopen();
    p.station.refuse.set('/api/transcript', { status: 500, body: { error: 'busy' } }); await p.go(nova.id);
    A.eq([p.box(), count(p, 'not sent')], ['call the bank\nbook the train', 0], 'while the chat cannot be read nothing is said of them');
    p.station.refuse.clear(); await p.go(mira.id); await p.go(nova.id);
    A.eq([p.box(), count(p, 'Your message was not sent — it is back in the message box.')], ['book the train', 1], 'once it can, only the one that never went is back');
    await p.go(mira.id); await p.go(nova.id); A.eq([p.box(), count(p, 'not sent')], ['book the train', 0], 'and that was said once');
  }

  { // a command the station was still answering (one it carries out itself): it may have been carried out, so nobody says it was not
    let p = await open(); await p.go(p.chat('Budget', 'agent'));
    p.station.hold('/api/slash/dispatch'); p.type('/routine call the bank'); p.press('Escape'); p.press('Enter'); await p.settle();
    A.eq(p.box(), '', 'the command left the box'); p = await p.reopen();
    A.eq([p.box(), count(p, 'not sent'), count(p, 'StarNet closed before your command was answered — it is back in the message box.')], ['/routine call the bank', 0, 1], 'it is back after a restart, and that is what the chat says');
  }

  { // COMMS starts over on the same page (a reconnect)
    const p = await open(), nova = p.chat('Budget', 'agent'); await p.go(nova); await p.send('sum the list');
    p.type('/queue call the bank'); p.press('Escape'); await p.send();
    const stored = p.station.hold('/api/attachments'); p.paste('plan.txt'); p.type('read this'); p.press('Enter'); p.type('and'); await p.settle();
    p.Chat.abort(); p.App.persist(); p.Chat.init({ system: 'S', name: 'NOVA', ws: p.Workstreams.active() }); await p.settle();
    A.eq([at(p), p.pills()], [['agent', 'call the bank\nread this\nand', ['plan.txt (uploading)']], []], 'what waited is back in the box, and its file is still uploading');
    await stored(); A.eq(p.files(), ['plan.txt'], 'it finishes there');
    A.eq([count(p, 'Your 2 messages were not sent'), said(p).length], [1, 1], 'said once, and not sent');

    // it comes back with what another window of the station wrote meanwhile
    const q = await open(), mine = q.chat('Budget', 'agent'), theirs = q.chat('Trip', 'mira'); await q.go(theirs); await q.go(mine); q.type('typed here'); q.App.persist();
    const merged = saved(q); merged.workstreams.find(w => w.id === theirs.id).draft = { at: Date.now(), parts: [{ text: 'typed there', files: [], again: [] }] };
    q.Workstreams.init(merged); q.Chat.init({ system: 'S', name: 'NOVA', ws: q.Workstreams.active() }); await q.settle();
    A.eq(q.box(), 'typed here', 'your words stay'); await q.go(theirs.id); A.eq(q.box(), 'typed there', 'and theirs are taken over');
  }

  { // a chat with a draft is not a blank one after a restart either
    let p = await open(); await p.go(p.chat('Old', 'finn')); p.App.filterRail('agent'); p.App.newWorkstream(); await p.settle();
    const first = p.now().id; p.type('the salary list is'); p = await p.reopen();
    await p.go(p.Workstreams.list().find(w => w.title === 'Old')); p.App.filterRail('mira'); p.App.newWorkstream(); await p.settle();
    A.eq([p.now().id !== first, at(p)], [true, ['mira', '', []]], '+ New chat for MIRA opens an empty chat');
    await p.go(first); A.eq(at(p), ['agent', 'the salary list is', []], 'the draft stays with NOVA');
  }

  { // a deleted chat takes its draft along; words you were still saying are kept as you saw them
    let p = await open(); const nova = p.chat('Budget', 'agent'), mira = p.chat('Trip', 'mira');
    await p.go(nova); p.type('the secret plan'); await p.sleep(PAUSED);
    A.ok([...p.disk.values()].some(v => v.includes('the secret plan')), 'the draft is saved');
    p.App.deleteWorkstream(nova.id); await p.settle();
    A.ok(![...p.disk.values()].some(v => v.includes('the secret plan')), 'and gone with its chat');
    await p.go(mira); const mic = p.document.getElementById('chat-mic'); mic.click(); mic.click(); p.mic().hear('we lost');
    A.eq(p.box(), 'we lost', 'the box shows the words while you talk');
    p = await p.reopen(); A.eq(at(p), ['mira', 'we lost', []], 'and has them after a restart');
  }

  { // a routine that had nothing to report takes its chat away again, but not with your words in it
    const auto = p => { vm.runInContext(readFrontendFile('frontend/app/autosessions.js'), p.ctx, { filename: 'autosessions.js' }); return p.get('AutoSessions')._internals; };
    const ran = async (p, id, words) => {
      const w = p.Workstreams.adopt({ id, title: 'Hourly check', agentId: 'mira', automation: { kind: 'routine', id: 'j1', name: 'Hourly check' }, lane: 'active', history: [{ role: 'user', content: 'check it', ts: 1 }] });
      await p.go(w); w.history.push({ role: 'system', sys: true, content: '— routine ran, nothing to report —' }); w.lastRunOk = true; w.runIds = [id.slice(5)]; p.type(words);
    };
    const there = p => ['cron-r1', 'cron-r2'].map(id => !!p.Workstreams.get(id));
    let p = await open(); const home = p.chat('Home', 'agent');
    await ran(p, 'cron-r1', 'compare it with last week'); await ran(p, 'cron-r2', ''); await p.go(home);
    A.eq([auto(p).pruneQuiet(), there(p)], [1, [true, false]], 'only the empty one goes');
    p = await p.reopen(); const routines = auto(p); await routines.backfill(); A.eq(there(p), [true, false], 'also when StarNet starts');
    await p.go('cron-r1'); A.eq(p.box(), 'compare it with last week', 'with your words in it');
    p.type(''); await p.go(home.id); A.eq([routines.pruneQuiet(), there(p)], [1, [false, false]], 'once they are gone it goes too');
  }

  { // a key you pasted and did not send is never written down: only the key is cut out of the save, and the draft says so
    const key = 'sk-proj-' + 'aB3dE5fG7hJ9kL2mN4pQ6rS8tU0vW1xY3zA', gone = '[key not saved, paste it again]', words = k => 'use this one: ' + k + ' and publish the site';
    let p = await open(); const nova = p.chat('Budget', 'agent'), mira = p.chat('Trip', 'mira'), written = text => [...p.disk.values()].some(v => v.includes(text));
    await p.go(nova); await p.attach('site.zip'); p.type(words(key)); p.App.persist(); await p.go(mira); p.App.persist(); await p.go(nova);
    A.eq([written(key), written(words(gone)), p.box(), p.files()], [false, true, words(key), ['site.zip']], 'the key is in no save, the rest is, and in the box nothing changed');
    p = await p.reopen(); await p.go(nova.id);
    A.eq([p.box(), p.files()], [words(gone), ['site.zip']], 'after a restart the words and the file are there, with a note where the key was');

    // entered and waiting: it is back like any message that did not go
    p.type(''); await p.unattach('site.zip'); p.station.hold('/api/attachments'); p.paste('big.zip'); await p.settle(); await p.send(words(key)); p.type('and call Sam');
    A.eq(p.pills().length, 1, 'it waits for its file'); p = await p.reopen(); await p.go(nova.id);
    A.eq([p.box(), written(key)], [words(gone) + '\nand call Sam', false], 'both are back');
    A.ok(p.lines().some(t => t.includes('Your message was not sent — it is back in the message box.')), 'and a line says so');

    // a commit id, an md5, words with dashes: a draft like any other
    const plain = 'look at ' + '9f8e7d6c5b'.repeat(4) + ', md5 ' + 'd41d8cd98f00b204'.repeat(2) + ' and docs/sk-learn-how-to-use-it.md';
    p.type(plain); p = await p.reopen(); await p.go(nova.id); A.eq(p.box(), plain, 'all of that is there after a restart');
  }
  { // …and one that was sent is not offered again when StarNet dies before the draft is taken out of the save
    const key = 'sk-proj-' + 'aB3dE5fG7hJ9kL2mN4pQ6rS8tU0vW1xY3zA', words = k => 'use this one: ' + k + ' and publish the site';
    for (const by of ['the station', 'the page']) {   // the station's copy of what you said has its own mark where the key was, the page's has the key
      let p = await open(); const nova = p.chat('Budget', 'agent'); await p.go(nova); p.type(words(key)); p.App.persist(); const before = new Map(p.disk), doc = saved(p);
      if (by === 'the station') { await p.send(); await p.station.runs.filter(r => r.chat)[0].end('done'); }
      else { doc.workstreams.find(w => w.id === nova.id).history.push({ role: 'user', content: words(key), ts: Date.now() + 1 }); before.set('starnet.save', JSON.stringify(doc)); }
      p = await crash(p, before); await p.go(nova.id);
      A.eq([p.box(), p.log().includes('and publish the site')], ['', true], 'said, as ' + by + ' kept it: the box is empty');
    }
  }

  { // a draft is saved whole, however long the queue made it
    let p = await open(); await p.go(p.chat('Budget', 'agent')); const long = 'x'.repeat(99999) + '.';
    await p.send('sum the list'); p.type('/queue ' + long); p.press('Escape'); await p.send(); p.type(long);
    p = await p.reopen(); A.eq([p.box().length, p.box() === long + '\n' + long], [200001, true], 'not one character is cut');
  }

  { // two windows of one station: what one of them sends is not brought back by the other's save, and its draft lands
    let p = await open(); const nova = p.chat('Budget', 'agent'), mira = p.chat('Trip', 'mira');
    await p.go(nova); p.type('for nova'); await p.go(mira); p.App.persist(); const base = saved(p);
    await p.go(nova); await p.send(); p.App.persist(); const sent = saved(p);
    p = await crash(p, new Map([['starnet.save', JSON.stringify(base)], ['starnet.model', 'm']])); await p.go(mira.id); p.type('for mira'); p.App.persist();
    const drafts = doc => doc.workstreams.filter(w => w.draft).map(w => w.title);
    A.eq(drafts(merge(sent, saved(p), mergeDelta(base, saved(p))).doc), ['Trip'], 'the draft typed here is added, and the message sent there is no draft');
    A.eq(drafts(merge(saved(p), sent, mergeDelta(base, sent)).doc), ['Trip'], 'whichever window saves last');
  }

  A.report('composer-drafts.test');
})().catch(e => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
