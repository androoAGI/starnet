'use strict';
/* E-STOP REACHES THE CHAT MESSAGES THAT WAIT (0.17.0 release hold 26b; 2026-12-23).
   While an update or a backup waits for the agents, a chat app's message is kept and told "will be handled when that is done". With no run in
   that chat an emergency stop found nothing to stop there, and the message ran after the update. Now it is taken back: it never runs, also not
   after a restart, and its chat is told which message and how to send it.

   The real hub and the real store over one disk (as test/channels.outside-next-turn.test.js); E-STOP is what POST /api/halt does with them:
   killAll over the hubs' runs, then the store's haltKept. The route itself is held at the end, from its source. */
const A = require('./_assert.js');
const pathMod = require('path');
const { makeChannelStore } = require('../sidecar/channels/store.js');
const { makeChannelHub } = require('../sidecar/channels/hub.js');
const { killAll } = require('../sidecar/halt.js');
const { sidecarFunctionSource } = require('./helpers/source.js');

function memFs() {
  const files = new Map();
  return { files,
    readFileSync(p) { if (!files.has(p)) throw Object.assign(new Error('ENOENT: ' + p), { code: 'ENOENT' }); return files.get(p); },
    writeFileSync(p, data) { if (this.full) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); files.set(p, String(data)); },
    renameSync(a, b) { files.set(b, files.get(a)); files.delete(a); }, mkdirSync() {} };
}
let clk = 1000, boots = 0, ids = 0;
const tick = () => new Promise(r => setTimeout(r, 0));
async function waitFor(pred, what) { for (let i = 0; i < 400; i++) { if (pred()) return; await tick(); } A.ok(false, 'waited for: ' + what); }
async function quiet() { for (let i = 0; i < 12; i++) await tick(); }
const KEPT = '⏳ StarNet is busy with an update or a backup. Your message is kept and will be handled when that is done.';
const GONE = (...texts) => '⏹ E-STOP was pressed in the station, so what was waiting here will not run: ' + texts.map(t => '"' + t + '"').join('; ') + '. Send ' + (texts.length > 1 ? 'them' : 'it') + ' again if you still want ' + (texts.length > 1 ? 'them' : 'it') + '.';

function boot(disk, wait, channel) {
  const tag = 'p' + (++boots), sends = [], runs = [], name = channel || 'telegram';
  const store = makeChannelStore({ fs: disk, pathMod, root: '/ws/channels', clock: { now: () => clk++ }, updating: () => wait.on });
  const hub = makeChannelHub({ channel: name, store, secrets: () => ({ provider: 'openrouter', model: 'm', configured: true, key: 'k', agentId: 'nova' }), emit: () => {}, sleep: () => Promise.resolve(), outboxRetryMs: 5, recoverMs: 1e9,
    newId: (() => { let n = 0; return () => tag + '-run-' + (++n); })(), isOwner: () => true, ownerTrusted: m => m.chatType === 'dm', steerRun: async () => ({ ok: false, status: 409 }),
    send: async (chatId, text, o) => { sends.push([chatId, String(text), (o || {}).threadId]); return { ok: true, messageId: tag + '-m' + sends.length }; },
    runOnce: o => new Promise(resolve => {
      const run = { asked: o.messages[o.messages.length - 1].content, over: false };
      const finish = reason => { if (run.over) return; run.over = true; o.emit('agent.run.end', { agentId: o.agentId, runId: o.runId, reason }); resolve({}); };
      run.end = text => { o.emit('agent.token', { runId: o.runId, delta: text }); finish('done'); };
      runs.push(run); o.emit('agent.run.start', { agentId: o.agentId, runId: o.runId }); o.signal.addEventListener('abort', () => finish('cancelled'), { once: true });
    }) });
  const estop = () => { killAll(null, hub._internals.inflight); return store.ledger.haltKept(); };
  return { hub, store, sends, runs, estop, said: chat => sends.filter(s => s[0] === (chat || '42')).map(s => s[1]), pending: () => store.ledger.pending().map(r => r.message.text), asked: () => runs.map(r => r.asked) };
}
const dm = (text, over) => Object.assign({ chatId: '42', chatType: 'dm', userId: 'owner', text, messageId: String(++ids), ts: 1 }, over || {});

(async () => {
  // nothing runs in the chat: the case that got away
  {
    const disk = memFs(), wait = { on: true }, p = boot(disk, wait);
    p.hub.onInbound(dm('send the newsletter')); p.hub.onInbound(dm('and post it')); p.hub.onInbound(dm('call the bank', { chatId: '7', threadId: '99' }));
    await waitFor(() => p.sends.length === 2, 'both chats are told theirs is kept');
    A.eq([p.said(), p.said('7'), p.pending().length], [[KEPT], [KEPT], 3], 'fixture: three messages wait for the update, in two chats');
    A.eq(p.estop(), { kept: 3, durable: true }, 'E-STOP takes back all three');
    await waitFor(() => p.sends.length === 4, 'both chats are told'); await quiet();
    A.eq([p.said()[1], p.said('7')[1]], [GONE('send the newsletter', 'and post it'), GONE('call the bank')], 'each chat is told what will not run and how to send it');
    A.eq(p.sends[3][2] || p.sends[2][2], '99', 'in the topic it was asked in');
    p.hub.onInbound(dm('a new wish')); await waitFor(() => p.said().length === 3, 'the next message');
    A.eq(p.said()[2], KEPT, 'a message sent after the stop, still during the update, is said to be kept again');
    wait.on = false; const done = p.hub._internals.recoverInbox(); await waitFor(() => p.runs.length === 1, 'the later one'); await quiet();
    A.eq(p.asked(), ['a new wish'], 'when the update is over only what was sent after the stop runs');
    p.runs[0].end('ok'); await done; p.hub.close();
  }
  // the update installs: the next process finds nothing of it
  {
    const disk = memFs(), wait = { on: true }, p = boot(disk, wait);
    p.hub.onInbound(dm('delete the folder')); await waitFor(() => p.sends.length === 1, 'kept');
    p.estop(); p.hub.close(); wait.on = false;
    const q = boot(disk, wait); q.hub._internals.recoverInbox(); q.hub._internals.drain(); await waitFor(() => p.sends.length + q.sends.length >= 2, 'the notice'); await quiet();
    A.eq([q.asked(), q.pending()], [[], []], 'after the restart the stopped message does not run');
    A.eq(p.said().concat(q.said()).filter(t => t === GONE('delete the folder')).length, 1, 'and its chat is told, once'); q.hub.close();
  }
  // a run works in the chat and another message waits behind the update: both end, each said once
  {
    const disk = memFs(), wait = { on: false }, p = boot(disk, wait);
    p.hub.onInbound(dm('build the page')); await waitFor(() => p.runs.length === 1, 'the job');
    wait.on = true; p.hub.onInbound(dm('then publish it')); await waitFor(() => p.sends.length === 1, 'kept');
    p.estop(); await waitFor(() => p.sends.length === 3, 'both notices'); await quiet();
    A.eq(p.said().slice(1).sort(), [GONE('then publish it'), '⏹ Stopped — E-STOP was pressed in the station. This message got no reply and nothing further will run for it.'].sort(), 'the run and the kept message are each named once');
    wait.on = false; p.hub._internals.recoverInbox(); await quiet();
    A.eq([p.asked(), p.pending()], [['build the page'], []], 'nothing of it runs later'); p.hub.close();
  }
  // a channel that is offline has no hub right now; its kept message is stopped all the same and said when it is back
  {
    const disk = memFs(), wait = { on: true }, p = boot(disk, wait, 'discord');
    p.hub.onInbound(dm('buy the domain')); await waitFor(() => p.sends.length === 1, 'kept'); p.hub.close();
    A.eq(p.store.ledger.haltKept().kept, 1, 'an offline channel\'s message is taken back too'); wait.on = false;
    const q = boot(disk, wait, 'discord'); q.hub.onStatus({ state: 'up' }); await waitFor(() => q.sends.length === 1, 'the notice'); await quiet();
    A.eq([q.asked(), q.said()], [[], [GONE('buy the domain')]], 'when it is back the chat is told and nothing runs'); q.hub.close();
  }
  // one that a crash left before it began, and a command, which starts no run
  {
    const disk = memFs(), wait = { on: false }, p = boot(disk, wait), l = p.store.ledger;
    for (const text of ['write the report', '/status']) { const m = dm(text); l.receive({ id: 'telegram|42|' + m.messageId, channel: 'telegram', chatId: '42', message: m }); }
    A.eq(p.estop().kept, 1, 'what a crash left before it began is stopped; a command starts no run'); await waitFor(() => p.sends.length === 1, 'the notice');
    A.eq([p.said(), p.pending()], [[GONE('write the report')], ['/status']], 'and only that one is named'); p.hub.close();
  }
  // the same, pressed before the channel is up (or while it is switched off): nobody is there to ask what would run, so all but what starts no
  // run anywhere is taken back, and the chat is told once, when the channel connects
  for (const busy of [false, true]) {
    const disk = memFs(), wait = { on: false }, p = boot(disk, wait); p.hub.close();
    const left = (text, over) => { const m = dm(text, over); p.store.ledger.receive({ id: 'telegram|' + m.chatId + '|' + m.messageId, channel: 'telegram', chatId: m.chatId, message: m }); return 'telegram|' + m.chatId + '|' + m.messageId; };
    left('send the newsletter'); left('/status'); left('/queue and post it'); left('/status of the shop', { forwarded: true }); left('overheard', { observeOnly: true }); left('admit me', { admissionOnly: true });
    left('Paint it blue', { messageId: '', tap: { callbackId: 'cb9', messageId: '55' } });
    p.store.ledger.markAttempt([left('half done', { chatId: '7' })], { runId: 'r-old', tools: 2 });
    const read = disk.readFileSync; if (busy) disk.readFileSync = () => { throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); };
    const store = makeChannelStore({ fs: disk, pathMod, root: '/ws/channels', clock: { now: () => clk++ }, updating: () => false });
    A.eq(store.ledger.haltKept(), busy ? { kept: 0, durable: false } : { kept: 4, durable: true }, 'no hub yet' + (busy ? ', and the file cannot be read' : '') + ': E-STOP takes back what would run'); disk.readFileSync = read;
    A.eq([store.ledger.pending().map(r => r.message.text), store.ledger.haltKept().kept, store.ledger.haltSaved()], [['/status', 'overheard', 'admit me', 'half done'], 0, true], 'a command and an overheard line stay, work that began is its own notice\'s, and a second press finds nothing');
    const q = boot(disk, wait); q.hub.onStatus({ state: 'up' }); await waitFor(() => q.said('7').length && q.said().length > 1, 'the channel is up'); await quiet();
    A.eq([q.asked(), q.said().filter(t => /E-STOP/.test(t)), q.said('7').length], [[], [GONE('send the newsletter', '/queue and post it', '/status of the shop', 'Paint it blue')], 1], 'when it connects nothing runs and the chat is told, once'); q.hub.close();
    const again = boot(disk, wait); again.hub.onStatus({ state: 'up' }); await quiet(); await quiet(); A.eq([again.asked(), again.sends], [[], []], 'and never again'); again.hub.close();
  }
  // a bare "stop" that waits would start a run on that word later: it goes too, but there is nothing to say about it. An edit of an older message starts nothing
  for (const up of [true, false]) {
    const disk = memFs(), wait = { on: false }, p = boot(disk, wait), l = p.store.ledger, how = up ? 'left by a crash: ' : 'left by a crash, no hub yet: '; if (!up) p.hub.close();
    const left = (text, over) => { const m = dm(text, over); l.receive({ id: 'telegram|' + m.chatId + '|' + m.messageId, channel: 'telegram', chatId: m.chatId, message: m }); };
    left('stop'); left('old words, corrected', { edited: true });
    A.eq([l.haltKept(), l.pending().map(r => r.message.text), l.haltSaved()], [{ kept: 0, durable: true }, ['old words, corrected'], true], how + '"stop" is taken back and not counted, an edit of an older message is no waiting work');
    left('Never mind.'); left('stop', { forwarded: true }); left('do it'); A.eq(l.haltKept().kept, 2, how + 'beside a task only the task counts, and a "stop" somebody else wrote'); p.hub.close();
    const q = boot(disk, wait); q.hub.onStatus({ state: 'up' }); await waitFor(() => p.sends.concat(q.sends).length > 0, 'the notice'); await quiet();
    A.eq([q.asked(), p.said().concat(q.said()), q.pending()], [[], [GONE('stop', 'do it')], []], how + 'nothing of it runs after a restart, and the chat hears only about those'); q.hub.close();
  }
  // kept for an update, the same; an edit that would run (it corrects what still waits) is taken back and named with its new words
  {
    const disk = memFs(), wait = { on: true }, p = boot(disk, wait);
    p.hub.onInbound(dm('stop', { chatId: '9' })); const m = dm('paint it bleu'); p.hub.onInbound(m); await waitFor(() => p.sends.length === 2, 'kept');
    p.hub.onInbound(Object.assign({}, m, { text: 'paint it blue', edited: true, editDate: '5' })); await quiet();
    A.eq(p.estop(), { kept: 1, durable: true }, 'kept for an update: the task counts, the "stop" does not'); await waitFor(() => p.sends.length >= 3, 'the notice'); await quiet();
    wait.on = false; p.hub._internals.recoverInbox(); await quiet();
    A.eq([p.asked(), p.said().filter(t => /E-STOP/.test(t)), p.said('9').filter(t => /E-STOP/.test(t)), p.pending()], [[], [GONE('paint it blue')], [], []], 'and neither runs when the update is over'); p.hub.close();
  }
  // nothing waits: nothing is written and nobody is told
  { const disk = memFs(), p = boot(disk, { on: false }), before = JSON.stringify([...disk.files]); A.eq(p.estop(), { kept: 0, durable: true }, 'nothing waits'); await quiet(); A.eq([p.sends, JSON.stringify([...disk.files])], [[], before], 'then E-STOP says and writes nothing'); p.hub.close(); }
  // a disk that takes no write: it is stopped now, and the answer says it is not kept yet
  { const disk = memFs(), wait = { on: true }, p = boot(disk, wait); p.hub.onInbound(dm('one')); await waitFor(() => p.sends.length === 1, 'kept'); disk.full = true;
    A.eq(p.estop(), { kept: 1, durable: false }, 'a full disk'); A.eq(p.pending(), [], 'does not keep it from being stopped'); A.eq(p.store.ledger.haltSaved(), false, 'GET /api/halt can say so for as long as it is true');
    disk.full = false; p.store.ledger.flush({ probe: true }); A.eq(p.store.ledger.haltSaved(), true, 'and stops saying it once it is on the disk'); p.hub.close(); }
  // the file cannot be read when the stop comes: what it holds is stopped as soon as it can be, before anything replays
  { const disk = memFs(), wait = { on: true }, p = boot(disk, wait); p.hub.onInbound(dm('sell the car')); await waitFor(() => p.sends.length === 1, 'kept'); p.hub.close();
    const read = disk.readFileSync; disk.readFileSync = () => { throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); }; wait.on = false;
    const q = boot(disk, wait); A.eq([q.estop(), q.store.ledger.haltSaved()], [{ kept: 0, durable: false }, false], 'a file that cannot be read'); disk.readFileSync = read;
    await q.hub._internals.recoverInbox(); await waitFor(() => q.sends.length === 1, 'the notice'); await quiet();
    A.eq([q.asked(), q.said(), q.store.ledger.haltSaved()], [[], [GONE('sell the car')], true], 'its message does not run once the file is back, and its chat is told'); q.hub.close(); }

  const halt = sidecarFunctionSource('handleHalt');
  A.ok(/channelStore\.ledger\.haltKept\(\)/.test(halt), 'POST /api/halt takes back what the chats wait for');
  A.ok(/keptStopPersisted: channelStore\.ledger\.haltSaved\(\)/.test(sidecarFunctionSource('haltStatus')), 'GET /api/halt says when that is not saved');
  A.ok(halt.indexOf('killAll(') < halt.indexOf('haltKept('), 'after the live runs are marked: what waited behind an outside agent\'s job is named with it, once');
  A.report('channels.estop-kept');
  process.exit(process.exitCode || 0);
})().catch(e => { console.error(e); process.exit(1); });
