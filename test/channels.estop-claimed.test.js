'use strict';
/* E-STOP REACHES A CHAT MESSAGE THAT WAS TAKEN IN AND WHOSE RUN HAS NOT BEGUN (0.17.0 release hold 26b, second round; 2026-12-23).
   Between a message's receipt and its run lie waits: quick messages are joined (350 ms on every Telegram text), an album's parts are
   collected (800 ms), a follow-up is offered to the working run, a tapped button is answered, "your message is kept" is on its way.
   There was no run to stop there and the receipt was in use, so the stop passed it by and the run began after it, with nothing said.

   The real hub and the real store over one disk (as test/channels.estop-kept.test.js). The waits are held open by hand. */
const A = require('./_assert.js');
const pathMod = require('path');
const { makeChannelStore } = require('../sidecar/channels/store.js');
const { makeChannelHub } = require('../sidecar/channels/hub.js');
const { makePromptRegistry } = require('../sidecar/channels/prompts.js');
const { killAll, markFaulted } = require('../sidecar/halt.js');

function memFs() {
  const files = new Map();
  return { files,
    readFileSync(p) { if (!files.has(p)) throw Object.assign(new Error('ENOENT: ' + p), { code: 'ENOENT' }); return files.get(p); },
    writeFileSync(p, data) { files.set(p, String(data)); }, renameSync(a, b) { files.set(b, files.get(a)); files.delete(a); }, mkdirSync() {} };
}
let clk = 1000, boots = 0, ids = 0;
const tick = () => new Promise(r => setTimeout(r, 0));
async function waitFor(pred, what) { for (let i = 0; i < 400; i++) { if (pred()) return true; await tick(); } A.ok(false, 'waited for: ' + what); return false; }
async function quiet() { for (let i = 0; i < 20; i++) await tick(); }
const TEXT_WAIT = 350, ALBUM_WAIT = 800;
const KEPT = '⏳ StarNet is busy with an update or a backup. Your message is kept and will be handled when that is done.';
const STOPPED = '⏹ Stopped — E-STOP was pressed in the station. This message got no reply and nothing further will run for it.';
const GONE = (...texts) => '⏹ E-STOP was pressed in the station, so what was waiting here will not run: ' + texts.join('; ') + '. Send ' + (texts.length > 1 ? 'them' : 'it') + ' again if you still want ' + (texts.length > 1 ? 'them' : 'it') + '.';

function boot(disk, wait, over) {
  const tag = 'p' + (++boots), sends = [], runs = [], sleepers = [], acks = [], held = { send: null, ack: null }, prompts = makePromptRegistry({ newId: (() => { let n = 0; return () => tag + 'tok' + (++n); })() });
  const store = (over && over.store) || makeChannelStore({ fs: disk, pathMod, root: '/ws/channels', clock: { now: () => clk++ }, updating: () => wait.on });
  const hub = makeChannelHub(Object.assign({ channel: 'telegram', store, secrets: () => ({ provider: 'openrouter', model: 'm', configured: true, key: 'k', agentId: 'nova' }), emit: () => {},
    textBatchWaitMs: TEXT_WAIT, albumWaitMs: ALBUM_WAIT, outboxRetryMs: 5, recoverMs: 1e9, sleep: ms => (ms === TEXT_WAIT || ms === ALBUM_WAIT ? new Promise(r => sleepers.push(r)) : Promise.resolve()),
    newId: (() => { let n = 0; return () => tag + '-run-' + (++n); })(), isOwner: () => true, ownerTrusted: m => m.chatType === 'dm', steerRun: async () => ({ ok: false, status: 409 }),
    send: async (chatId, text, o) => { if (held.send) await held.send; sends.push([chatId, String(text), (o || {}).threadId]); return { ok: true, messageId: tag + '-m' + sends.length }; },
    editMessage: async () => ({ ok: true }), prompts,
    answerCallback: async (id, text) => { if (held.ack) await held.ack; acks.push(text); },
    runOnce: o => new Promise((resolve, reject) => {
      const run = { asked: o.messages[o.messages.length - 1].content, over: false, runId: o.runId };
      const finish = reason => { if (run.over) return; run.over = true; o.emit('agent.run.end', { agentId: o.agentId, runId: o.runId, reason }); resolve({}); };
      run.end = text => { o.emit('agent.token', { runId: o.runId, delta: text }); finish('done'); };
      runs.push(run);
      if (wait.refuse) { run.over = true; wait.on = true; reject(Object.assign(new Error('an update is waiting'), { code: 'UPDATE_WAITING' })); return; }
      o.emit('agent.run.start', { agentId: o.agentId, runId: o.runId }); if (!wait.stubborn) o.signal.addEventListener('abort', () => finish('cancelled'), { once: true });
    }) }, over && over.hub));
  return { hub, store, sends, runs, sleepers, acks, held, prompts,
    estop: () => Object.assign({ killed: killAll(null, hub._internals.inflight) }, store.ledger.haltKept()),
    fault: () => { markFaulted(hub._internals.inflight); return killAll(null, hub._internals.inflight); },
    wake: () => { for (const go of sleepers.splice(0)) go(); },
    said: chat => sends.filter(s => s[0] === (chat || '42')).map(s => s[1]), pending: () => store.ledger.pending().map(r => r.message.text), asked: () => runs.map(r => r.asked) };
}
function hold(p, key) { let go; p.held[key] = new Promise(r => { go = () => { p.held[key] = null; r(); }; }); return go; }
const dm = (text, over) => Object.assign({ chatId: '42', chatType: 'dm', userId: 'owner', text, messageId: String(++ids), ts: 1 }, over || {});
const one = kept => ({ killed: 0, kept, durable: true });

(async () => {
  // 1. quick messages being joined
  {
    const disk = memFs(), wait = { on: false }, p = boot(disk, wait);
    const all = [p.hub.onInbound(dm('delete the old site')), p.hub.onInbound(dm('and its backups'))];
    p.hub.onInbound(dm('post the news', { chatId: '7', threadId: '99' }));
    await waitFor(() => p.sleepers.length === 3, 'three messages wait to be joined');
    A.eq(p.estop(), one(3), 'TEXT JOIN: the stop finds all three messages');
    A.eq(p.pending(), [], 'their receipts leave with it');
    await waitFor(() => p.sends.length === 2, 'both chats are told'); await quiet();
    A.eq([p.said(), p.said('7'), p.sends.find(s => s[0] === '7')], [[GONE('"delete the old site"', '"and its backups"')], [GONE('"post the news"')], ['7', GONE('"post the news"'), '99']], 'each chat is told once, by name, in its own topic');
    // what is sent right after the stop is a message of its own: it never carries the stopped words along
    p.hub.onInbound(dm('hello')); await waitFor(() => p.sleepers.length === 4, 'the next message'); p.wake();
    await waitFor(() => p.runs.length === 1, 'its run'); await quiet();
    A.eq(p.asked(), ['hello'], 'only what was sent after the stop runs');
    let over = false; Promise.all(all).then(() => { over = true; }); await quiet(); A.ok(over, 'the stopped messages are let go, none hangs');
    p.runs[0].end('hi'); await waitFor(() => p.said().length === 2, 'its answer'); await quiet();
    A.eq([p.said()[1], p.pending()], ['hi', []], 'and is answered'); p.hub.close();
    const q = boot(disk, wait); q.hub._internals.recoverInbox(); await quiet(); q.wake(); await quiet();
    A.eq(q.asked(), [], 'nothing of it comes back after a restart'); q.hub.close();
  }
  // 2. an album whose parts are still coming in
  {
    const p = boot(memFs(), { on: false }), part = text => dm(text, { mediaGroupId: 'g1', media: [{ kind: 'image', fileId: 'f' + ids }] });
    p.hub.onInbound(part('post these')); p.hub.onInbound(part('')); await waitFor(() => p.sleepers.length === 2, 'two parts wait');
    A.eq(p.estop(), one(2), 'ALBUM: the stop finds both parts'); p.wake(); await waitFor(() => p.sends.length === 1, 'the notice'); await quiet();
    A.eq([p.asked(), p.said(), p.pending()], [[], [GONE('"post these"', 'a file with no words')], []], 'nothing runs and the chat is told'); p.hub.close();
  }
  // 3. a joined message goes back to waiting for an update, and "your message is kept" is still on its way
  {
    const wait = { on: false }, p = boot(memFs(), wait);
    p.hub.onInbound(dm('buy the domain')); await waitFor(() => p.sleepers.length === 1, 'the join'); wait.on = true;
    const go = hold(p, 'send'); p.wake(); await waitFor(() => p.store.ledger.pending()[0].deferred, 'it is put back'); await quiet();
    A.eq(p.estop(), one(1), 'KEPT LINE ON ITS WAY: the stop finds the message'); go();
    await waitFor(() => p.sends.length === 2, 'both lines'); wait.on = false; p.hub._internals.recoverInbox(); await quiet(); p.wake(); await quiet();
    A.eq([p.asked(), p.said()], [[], [KEPT, GONE('"buy the domain"')]], 'after the update it does not run, and the chat is told the promise is off'); p.hub.close();
  }
  // 4. the update refused the run itself, and "your message is kept" is still on its way
  for (const how of ['estop', 'fault']) {
    const disk = memFs(), wait = { on: false, refuse: true }, p = boot(disk, wait);
    p.hub.onInbound(dm('wire it')); await waitFor(() => p.sleepers.length === 1, 'the join');
    const go = hold(p, 'send'); p.wake(); await waitFor(() => p.runs.length === 1, 'the refused run'); await quiet();
    A.eq(p[how](), how === 'estop' ? one(1) : 0, how === 'estop' ? 'REFUSED BY THE UPDATE: the stop finds the message, as one that waits' : 'the station\'s own fault stops nothing here'); go(); await quiet();
    A.eq([p.said(), p.pending()], how === 'estop' ? [[KEPT, GONE('"wire it"')], []] : [[KEPT], ['wire it']], how === 'estop' ? 'its chat is told the promise is off' : 'and what it kept is still kept');
    p.hub.close(); wait.on = wait.refuse = false; const q = boot(disk, wait); q.hub._internals.recoverInbox(); await quiet(); q.wake(); await quiet();
    A.eq(q.asked(), how === 'estop' ? [] : ['wire it'], how === 'estop' ? 'and it does not run later' : 'and runs after the restart'); q.hub.close();
  }
  // 5. a follow-up that is being offered to the working run
  for (const answer of [{ ok: true }, { ok: false, status: 409 }]) {
    let give; const p = boot(memFs(), { on: false }, { hub: { steerRun: () => new Promise(r => { give = r; }) } });
    p.hub.onInbound(dm('build the page')); await waitFor(() => p.sleepers.length === 1, 'the join'); p.wake(); await waitFor(() => p.runs.length === 1, 'the job'); await quiet();
    p.hub.onInbound(dm('and publish it')); await waitFor(() => p.sleepers.length === 1, 'the follow-up'); p.wake(); await waitFor(() => give, 'it is offered to the run');
    A.eq(p.estop(), { killed: 1, kept: 1, durable: true }, 'FOLLOW-UP ON OFFER: the run and the follow-up are both stopped, each counted once'); await quiet(); give(answer); await quiet();
    A.eq([p.said().sort(), p.asked(), p.pending()], [[GONE('"and publish it"'), STOPPED].sort(), ['build the page'], []], 'each is told once, and nothing says the stopped task took it (' + JSON.stringify(answer) + ')'); p.hub.close();
  }
  // 6. a tapped button that is being answered
  {
    const p = boot(memFs(), { on: false }), ask = p.prompts.create({ kind: 'choice', chatId: '42', chatType: 'dm', options: [{ label: 'Blue', value: 'Paint it blue' }], meta: { text: 'Which colour?' } });
    const go = hold(p, 'ack'), tap = p.hub.onCallback({ chatId: '42', userId: 'owner', data: p.prompts.data(ask.token, 0), callbackId: 'cb1', messageId: '55' });
    A.eq(p.pending(), ['Paint it blue'], 'fixture: the choice is taken in'); A.eq(p.estop(), one(1), 'A TAPPED CHOICE: the stop finds it'); go(); await tap; await quiet();
    A.eq([p.asked(), p.said(), p.pending()], [[], [GONE('"Paint it blue"')], []], 'it does not run and the chat is told'); p.hub.close();
  }
  // 7. a reconnect put a new hub in its place while the message was being joined: the old one's wait ends without a run too
  {
    const p = boot(memFs(), { on: false }); p.hub.onInbound(dm('mail the list')); await waitFor(() => p.sleepers.length === 1, 'the join'); p.hub.close();
    const q = boot(null, { on: false }, { store: p.store }); A.eq(q.estop(), one(1), 'A RECONNECT MEANWHILE: the stop finds it'); p.wake(); await quiet(); q.wake(); await quiet();
    A.eq([p.asked(), q.asked(), q.said()], [[], [], [GONE('"mail the list"')]], 'neither runs it, and the chat is told'); q.hub.close();
  }
  // 8. the other side: work that began is its run's to end. A run a newer message replaced and that is still winding down is not named again
  {
    const wait = { on: false, stubborn: true }, p = boot(memFs(), wait, { hub: { steerRun: async () => ({ ok: false, status: 404 }) } });
    p.hub.onInbound(dm('first idea')); await waitFor(() => p.sleepers.length === 1, 'the join'); p.wake(); await waitFor(() => p.runs.length === 1, 'the first'); await quiet();
    p.hub.onInbound(dm('second idea')); await waitFor(() => p.sleepers.length === 1, 'the join'); p.wake(); await waitFor(() => p.runs.length === 2, 'the second'); await quiet();
    A.eq(p.estop(), { killed: 1, kept: 0, durable: true }, 'WORK THAT BEGAN: only the live run is counted'); await quiet();
    A.ok(!p.said().some(t => /what was waiting here/.test(t)), 'and nothing is named as waiting'); p.hub.close();
  }
  // 9. a command and a stop word start no run: they are never named
  {
    const p = boot(memFs(), { on: false }); p.hub.onInbound(dm('/whoami')); await quiet(); const before = p.said().length;
    A.eq([p.estop(), before > 0], [one(0), true], 'a command is answered as always'); p.hub.close();
  }
  A.report('channels.estop-claimed');
  process.exit(process.exitCode || 0);
})().catch(e => { console.error(e); process.exit(1); });
