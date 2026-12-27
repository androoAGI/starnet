'use strict';
// The real hub and delivery ledger. Only the model, platform and trigger dispatch are recorded.
const A = require('./_assert.js');
const { makeChannelHub } = require('../sidecar/channels/hub.js');
const Factory = require('../sidecar/channels/factory.js');
const Ledger = require('../sidecar/channels/delivery-ledger.js');

function fixture(extra) {
  const calls = [], runs = [], sends = [], observed = [], chats = new Map(), io = Ledger.memoryIo();
  const ledger = Ledger.makeDeliveryLedger({ io, clock: { now: () => 100 }, bootId: 'test' });
  const store = { ledger, getChatRecord: id => chats.get(id),
    saveChatRecord: (id, patch) => chats.set(id, { ...chats.get(id), ...patch }),
    loadHistory: () => [], appendTurn() {} };
  const hub = makeChannelHub({
    channel: 'telegram:mybot', store, now: () => 100, secrets: () => ({ key: 'fake', model: 'local', agentId: 'writer' }),
    isOwner: msg => msg.userId === 'owner',
    roster: () => [{ agentId: 'writer', name: 'Writer' }, { agentId: 'editor', name: 'Editor' }],
    resolveAgent: () => ({ agentId: 'writer', dockId: 'desk2' }),
    lineOriginFor: (agentId, dockId) => agentId === 'writer' && dockId === 'desk2' ? 'orders' : null,
    channelTrigger(evt) {
      calls.push(evt);
      if (evt.text === 'normal') return null;
      if (evt.text === 'error') throw new Error('private host error');
      return evt.text === 'miss' ? { handled: true } : { handled: true, reply: 'Queued' };
    },
    onResolved: info => observed.push(info),
    runOnce: async o => {
      runs.push(o.agentId);
      o.emit('agent.run.start', { agentId: o.agentId, runId: o.runId });
      o.emit('agent.token', { delta: 'normal reply' });
      o.emit('agent.run.end', { reason: 'done' });
      return { reason: 'done', outcome: 'succeeded', text: 'normal reply' };
    },
    send: async (id, text, opts) => {
      sends.push({ id, text, opts, pending: io.read().receipts.length });
      return { ok: true, messageId: 'ack' };
    },
    ...extra
  });
  let seq = 0;
  const send = (text, fields) => hub.onInbound({ channel: 'telegram', chatId: '42', userId: 'owner', chatType: 'dm',
    messageId: String(++seq), ts: 1, text, ...fields });
  return { hub, send, sends, calls, runs, observed, ledger, io, close() { hub.close(); ledger.close(); } };
}

(async () => {
  A.eq(Factory.KINDS.filter(kind => Factory.manifest(kind).channelTrigger?.mode === 'wired'),
    ['telegram', 'telegram-bot', 'discord', 'slack', 'matrix', 'signal'], 'only real messaging transports consult channel rules');
  const f = fixture();
  try {
    await f.send('miss');
    A.eq([f.calls.length, f.runs.length, f.observed.length, f.sends.length, f.io.read().receipts.length],
      [1, 0, 0, 0, 0], 'a miss settles silently, without a job, crate or model call');
    const group = { chatType: 'group', threadId: 21, userId: 'member', lineId: 'spoof', senderId: 'spoof' };
    await Promise.all([f.send('match', group), f.send('match', { ...group, messageId: '2' })]);
    const event = f.calls[1] || {};
    A.eq([event.channel, event.lineId, event.agentId, event.dockId, event.chatId, event.senderId, event.chatType, event.messageId,
      String(event.threadId), event.receiptIds], ['telegram:mybot', 'orders', 'writer', 'desk2', '42', 'member', 'group', '2', '21',
      ['telegram:mybot|42|2']], 'the resolved line, hub identity, sender and receipt are host-owned');
    A.eq([f.calls.length, f.observed.length, f.runs.length, f.sends.length], [2, 0, 0, 1], 'a duplicate in flight invokes the trigger only once');
    const ack = f.sends[0] || {};
    A.eq([ack.text, ack.id, ack.opts?.threadId, ack.pending], ['Queued', '42', '21', 0], 'receipt settles before the ack in its topic');
    await f.hub._internals.recoverInbox();
    A.eq(f.calls.length, 2, 'recovery cannot dispatch a handled receipt again');
    await f.send('error');
    A.ok(f.runs.length === 0 && f.sends.length === 2 && !f.sends[1].text.includes('private host error'), 'a broken rule cannot fall through to ordinary work or leak its exception');
    await f.send('normal');
    A.eq([f.runs, f.observed.length, f.sends.at(-1).text], [['writer'], 1, 'normal reply'], 'a line with no rule keeps its regular channel turn');
    await f.send('/talk editor');
    await f.send('match');
    A.eq([f.runs.at(-1), f.calls.length], ['editor', 4], 'an explicit off-line addressee never falls into the workflow');
  } finally { f.close(); }

  const steers = [];
  const g = fixture({ steerRun: (id, note) => { steers.push([id, note]); return { ok: true }; } });
  try {
    await g.send('/help');
    await g.send('match', { observeOnly: true });
    const msg = { chatId: '42', userId: 'owner', chatType: 'dm', messageId: 'held', text: 'match' };
    const id = g.hub._internals.inboxId(msg);
    g.ledger.receive({ id, channel: 'telegram:mybot', chatId: '42', message: msg });
    g.ledger.markAttempt([id], { runId: 'earlier', tools: 1 });
    await g.hub.onInbound(msg);
    A.ok(g.sends.at(-1).text.includes('NOT run again'), 'interrupted work retains the ledger recovery decision');
    const live = { agentId: 'writer', runId: 'running', abort: new AbortController() };
    g.hub._internals.inflight.set('42', live);
    await g.send('match');
    A.eq(steers, [['running', 'match']], 'a follow-up joins its existing live turn');
    A.eq([g.calls.length, g.runs.length, g.ledger.pending().length], [0, 0, 0], 'commands, observation, prior actions and accepted steering stay outside trigger dispatch');
  } finally { g.close(); }
  A.report('channels.workflow-trigger.test');
})().catch(error => { console.error(error); process.exitCode = 1; });
