/* node test/message-never-left.test.js — A MESSAGE YOU ENTERED IS NEVER JUST GONE (0.17.0 review chats-03, first-4 and /steer, 2026-12-24).

   THE BUGS. A chat shows a message as you press Enter; the station is asked for the run a moment later. StarNet closed in that moment kept
   the message in the chat like any other, while the station never got it: no answer, no word, an empty box. A chat whose history the station
   was too busy to give within 8 seconds stood there without it until something was sent. "/steer words" with nothing running threw the
   words away. The real COMMS page runs here (test/helpers/chat-rig.js). */
'use strict';
const A = require('./_assert.js');
const { open, settle } = require('./helpers/chat-rig.js');
const SAID = 'Your message was not sent — it is back in the message box.';

(async () => {
  const runs = p => p.station.asked.filter(a => a.route === '/api/run').length;
  const told = p => p.lines().filter(l => l.includes('not sent')).length;
  // a message is entered and StarNet is closed before the station took it; `away` ms later it is opened again
  const lost = async (away, prepare) => {
    let p = await open(); const chat = p.chat('Launch', 'agent'); await p.go(chat);
    if (prepare) await prepare(p);
    p.station.hold('/api/run'); await p.send('write the plan');
    A.eq([p.station.runs.length, p.box(), chat.history.at(-1).content], [0, '', 'write the plan'], 'entered: it is in the chat, and the station has no run of it');
    const before = runs(p); p.pass(away);
    p = await p.reopen(); await settle();
    return { p, chat: p.Workstreams.get(chat.id), before };
  };

  {
    const { p, chat, before } = await lost(30000); if (p.now().id !== chat.id) await p.go(chat.id);
    A.eq([p.box(), chat.history.map(m => m.content), told(p)], ['write the plan', ['hello', 'hi'], 1], 'opened again: the message is back in the box, no longer in the chat, and one line says so');
    A.ok(p.lines().some(l => l.includes(SAID)), 'in the words of every message that was not sent: ' + JSON.stringify(p.lines()));
    A.eq(runs(p), before, 'nothing is sent by itself');
    await p.go(p.chat('Other', 'mira')); await p.go(chat.id);
    A.eq([p.box(), told(p)], ['write the plan', 0], 'it is said once, and the words wait there');
    p.station.asked.length = 0; const go = p.send(); await go; A.eq(p.box(), '', 'sent again, it goes');
  }
  { // the window did not close, it was killed: nothing could be saved any more
    let p = await open(); const chat = p.chat('Launch', 'agent'); await p.go(chat);
    p.station.hold('/api/run'); await p.send('write the plan'); await p.sleep(20); p.gone = true; p.pass(30000);
    p = await open({ disk: p.disk, station: p.station }); await p.go(chat.id);
    A.eq([p.box(), told(p)], ['write the plan', 1], 'killed right after Enter: the message is not lost either');
  }
  { // its files too, and what was typed there since comes after it
    const { p, chat } = await lost(30000, async p => { await p.attach('plan.txt'); });
    if (p.now().id !== chat.id) await p.go(chat.id);
    A.eq([p.box(), p.files()], ['write the plan', ['plan.txt']], 'its file is back with it');
  }
  { // StarNet was only away for a moment: the message may still be on its way
    const { p, chat } = await lost(1000); if (p.now().id !== chat.id) await p.go(chat.id);
    A.eq([p.box(), told(p), chat.history.at(-1).content], ['', 0, 'write the plan'], 'a second after it was entered nothing is claimed');
    p.pass(20000); await p.ring(ms => ms > 15000 && ms < 20001);
    A.eq([p.box(), told(p)], ['write the plan', 1], 'twenty seconds after it was entered the station is asked, and it is told');
  }
  { // the same, and you opened another chat meanwhile
    const { p, chat } = await lost(1000); if (p.now().id !== chat.id) await p.go(chat.id);
    await p.go(p.chat('Other', 'mira')); p.pass(20000); await p.ring(ms => ms > 15000 && ms < 20001);
    A.eq([p.box(), p.toasts.filter(t => /Your message was not sent — it is back in the message box of “Launch”/.test(t.text)).length], ['', 1], 'another chat is open: a notice names the chat');
    await p.go(chat.id); A.eq(p.box(), 'write the plan', 'where it waits');
  }

  { // the station did get it: a run it wrote the words of
    let p = await open(); const chat = p.chat('Launch', 'agent'); await p.go(chat); await p.send('write the plan');
    A.eq(p.station.runs.length, 1, 'the station took this one'); p.pass(30000);
    p = await p.reopen(); await p.go(chat.id); await p.ring(ms => ms > 1000);
    A.eq([p.box(), told(p), p.now().history.filter(m => m.content === 'write the plan').length], ['', 0, 1], 'a message the station has is never offered again');
  }
  for (const [how, set] of [
    ['a run in this chat is going', (p, chat) => { p.station.runs.push({ id: 'late', agent: 'agent', chat: chat.id }); p.station.live.add('late'); }],
    ['a run of it was cut off', (p, chat) => p.station.refuse.set('/api/run-recoveries', { status: 200, body: { recoveries: [{ runId: 'r', streamId: chat.id, agentId: 'agent', startedAt: Date.now() + 1e6 }] } })],
    ['there is a record of a run', (p, chat) => p.station.refuse.set('/api/runs', { status: 200, body: { runs: [{ runId: 'r', streamId: chat.id }] } })],
    ['something was written since', (p, chat) => p.station.write(chat.id, 'assistant', 'done', { ts: Date.now() + 1e6 })]
  ]) {
    let p = await open(); const other = p.chat('Other', 'mira'), chat = p.chat('Launch', 'agent'); await p.go(chat);
    p.station.hold('/api/run'); await p.send('write the plan'); await p.go(other); p.pass(30000);
    p = await p.reopen(); set(p, chat); await p.go(chat.id);
    A.eq([p.box(), told(p), p.now().history.some(m => m.content === 'write the plan')], ['', 0, true], how + ': nothing is claimed');
  }
  for (const route of ['/api/state/snapshot', '/api/run-recoveries', '/api/runs']) { // no answer is not a no
    let p = await open(); const other = p.chat('Other', 'mira'), chat = p.chat('Launch', 'agent'); await p.go(chat);
    p.station.hold('/api/run'); await p.send('write the plan'); await p.go(other); p.pass(30000);
    p = await p.reopen(); p.station.refuse.set(route, 'dead'); await p.go(chat.id);
    A.eq([p.box(), told(p)], ['', 0], route + ' does not answer: nothing is claimed');
    p.station.refuse.clear(); await p.ring(2000);
    A.eq([p.box(), told(p)], ['write the plan', 1], route + ': asked again, and told once it answered');
  }

  { // the history of a chat on screen is asked for again by itself
    let p = await open(); const chat = p.chat('Launch', 'agent'), other = p.chat('Other', 'mira'); await p.go(chat);
    p.station.write(chat.id, 'user', 'step one', { ts: Date.now() }); p.station.write(chat.id, 'assistant', 'step one is done', { ts: Date.now() + 1 });
    await p.go(other); p = await p.reopen(); await p.go(other.id);
    p.station.refuse.set('/api/transcript', 'dead'); await p.go(chat.id); await p.sleep(80);   // (the open's own scroll to the end is over)
    A.ok(!p.log().includes('step one is done'), 'the station does not answer: the chat shows what the page had');
    const reads = () => p.station.asked.filter(a => a.route === '/api/transcript').length;
    let n = reads(); await p.ring(1000); A.eq(reads() - n, 1, 'asked again a second later'); n = reads(); await p.ring(1000); A.eq(reads() - n, 0, 'not every second');
    p.station.refuse.clear(); await p.ring(3000);
    A.ok(p.log().includes('step one is done'), 'and it is there once the station answers, without a word from you');
    n = reads(); await p.ring(ms => [1000, 3000, 8000, 20000, 45000].includes(ms)); A.eq(reads() - n, 0, 'then nothing more is asked');
    p.station.refuse.set('/api/transcript', 'dead'); await p.go(other.id); await p.go(chat.id); await p.go(other.id); p.station.refuse.clear(); n = reads(); await p.ring(1000);
    A.ok(reads() - n <= 1, 'only for the chat on screen');
  }

  { // /steer
    const p = await open(), chat = p.chat('Launch', 'agent'); await p.go(chat);
    await p.send('/steer keep it short');
    A.eq([p.box(), p.station.runs.length], ['keep it short', 0], 'nothing is running to steer: the words stay in the box');
    A.ok(p.lines().some(l => /Nothing is running to steer, so this was not sent\. Your words are back in the message box/.test(l)), 'and it says so: ' + JSON.stringify(p.lines()));
    await p.send(); A.eq(p.station.runs.map(r => r.said), ['keep it short'], 'Enter sends them as a message');
    const long = '/steer ' + 'x'.repeat(2001); await p.send(long); A.eq(p.box(), long, 'too long a direction stays in the box too');
  }
  { // the agent is deleted while a message to it waits for its file: it goes with its chat, as with a deleted chat (it stood over another agent's chat, whose box took the words)
    const p = await open(), chat = p.chat('Launch', 'mira'), other = p.chat('Other', 'agent'); p.App.persist(); await p.go(chat);
    const release = p.station.hold('/api/attachments'); p.paste('plan.txt'); await p.settle(); await p.send('for mira'); A.eq(p.pills().length, 1, 'it waits for its file');
    await p.App.deleteAgent('mira'); await p.settle();
    A.ok(p.now().id !== chat.id && !p.log().includes('for mira'), 'the chat that is left is drawn');
    A.eq([p.pills(), p.box(), p.files()], [[], '', []], 'nothing of it stands over that chat');
    await release(); await p.sleep(60); A.eq([p.station.runs.length, p.box(), p.pills()], [0, '', []], 'and nothing is sent or put back anywhere');
    await p.go(other); p.type('mine'); const q = p.chat('Third', 'finn'); p.App.persist(); await p.App.deleteAgent('finn'); await p.settle();
    A.eq([p.now().id, p.box(), !!p.Workstreams.get(q.id)], [other.id, 'mine', false], 'an agent whose chat is not on screen: the open chat and its words stay');
  }
  A.report('message-never-left');
})().catch(e => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
