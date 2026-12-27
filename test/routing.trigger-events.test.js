'use strict';
// node test/routing.trigger-events.test.js
const A = require('./_assert.js');
const T = require('../sidecar/routing/triggers.js');
const E = require('../sidecar/routing/trigger-events.js');
const Sources = require('../sidecar/routing/trigger-sources.js');
const { makeTriggerRunner } = require('../sidecar/routing/trigger-runner.js');
const { makeLineRunner } = require('../sidecar/routing/line-runner.js');
const { makeGoogleRelayGuard } = require('../sidecar/mcp/google-relay-guard.js');
const rule = (field, op, value) => ({ field, op, value });
const matches = (c, event) => E.matches({ conditions: [c] }, event);
const a = rule('from', 'endsWith', '@example.com'), b = rule('subject', 'contains', 'new order');
const mail = { from: 'Seller@example.com', subject: 'NEW ORDER #1234', body: 'Received', id: '99123' };
const email = { kind: 'email', lineId: 'one', config: { accountId: 'gmail_' + 'a'.repeat(32), conditions: [a,b], match: 'all' } };
const checked = T.validateInput(email);
A.ok(checked.ok && E.matches(checked.fields.config, mail), 'sender and subject match together');
A.ok(!E.matches(email.config, { ...mail, from: 'Seller@example.com.invalid' }), 'a suffix on the domain does not match');
A.ok(E.matches({ ...email.config, match: 'any' }, { subject: 'new order' }), 'any one matching field is sufficient');
A.ok(!matches(rule('body', 'notContains', 'spam'), { body: 'hello', truncated: true }), 'no negative inference from truncated mail');
A.ok(matches(rule('text', 'startsWith', 'ORDER:'), { text: 'order: 12' }), 'channel prefixes are literal and case insensitive');
A.ok(!matches(rule('text', 'contains', '.*'), { text: 'anything' }), 'no executable patterns');
A.ok(matches(rule('json.ref.ids.0', 'equals', '7'), { body: '{"ref":{"ids":[7]}}' }), 'nested JSON and arrays');
for (const body of ['{}', 'no JSON', '{"bad":null}', '{"bad":[]}', '{"bad":{}}'])
  A.ok(!matches(rule('json.bad', 'notContains', 'draft'), { body }), 'absent, null or compound values never match a negative rule');
for (const conditions of [[rule('json.__proto__.x', 'equals', 'v')], [rule('json.x', 'regex', 'v')], [a], [{}], [null], 'bad',
  [rule('body', 'contains', '')], [rule('body', 'equals', 'x'.repeat(257))], Array(9).fill(rule('body', 'contains', 'x'))]) {
  const raw = { kind: 'webhook', lineId: 'one', config: { conditions } };
  A.ok(!T.validateInput(raw).ok && !T.normalizeTrigger({ id: 'trg_abcdefgh', ...raw }), 'invalid rules cannot become catch-alls');
}
A.ok(!Sources.validate(email, null, { available: () => false }).ok, 'a stale mailbox id is refused');
A.ok(Sources.validate({ enabled: false }, email, { available: () => false }).ok, 'a disconnected watcher can still be paused');
A.ok(!Sources.validate({ lineId: 'two' }, email, {}).ok, 'a queued job cannot be transferred to another workflow');
const plan = { lines: [{ lineId: 'one', agents: ['alice', 'bob'] }], reach: { alice: true }, lineOfAgent: { alice: 'one' } };
A.eq(E.mailBlocked(plan, 'one', id => id === 'alice' ? 'openrouter' : 'starnet'), E.MAIL_HELD, 'a managed downstream step blocks mail');
A.eq(E.mailBlocked(plan, 'one', () => 'openrouter'), null, 'own-provider workflow may read mail');
let scoped = false, calls = 0;
const managed = makeGoogleRelayGuard({ googleClient: {}, tools: {}, configs: () => [], mcpToolName: () => '', mailRun: () => scoped })
  .guardProvider({ stream: () => { calls++; } });
const attempt = text => { try { managed.stream({ messages: [{ role: 'user', content: text }] }); } catch (e) { return e.message; } return null; };
A.eq(attempt(E.eventItem({ ...email, id: 'trg_abcdefgh' }, mail).text), E.MAIL_HELD, 'mail payload kept off managed replay');
scoped = true;
A.eq(attempt('fallback'), E.MAIL_HELD, 'live managed fallback is withheld');
scoped = false;
A.eq(attempt('ordinary task'), null, 'ordinary managed requests pass');
A.eq(calls, 1, 'only the ordinary task reached the provider');

// GOING BACK TO 0.16.0: that version reads this file without the conditions, so one that has them must look switched off to it,
// while this version still reads the person's own setting.
{
  const hook = (id, enabled, conditions) => ({ id: 'trg_' + id, lineId: 'one', kind: 'webhook', enabled, config: { task: 't', conditions } });
  const paid = [rule('json.status', 'equals', 'paid')];
  const saved = T.normalizeAll([hook('condition1', true, paid), hook('condition2', false, paid), hook('without01', true, []), hook('without02', false, [])]);
  const disk = JSON.parse(JSON.stringify(Sources.records.encode(saved)));
  const flags = list => list.map(x => x.enabled);
  A.eq(flags(disk.triggers), [false, false, true, false], 'a trigger with conditions is off for a version that cannot read them');
  A.eq(T.normalizeAll(Sources.records.decode(disk)), saved, 'and reads back exactly as it was set');
  const old = disk.triggers.map(({ on, config, ...row }) => ({ ...row, config: { task: config.task } }));   // what 0.16.0 writes back
  A.eq(flags(T.normalizeAll(Sources.records.decode({ triggers: old })).triggers), [false, false, true, false], 'after 0.16.0 rewrote the file it stays off');
  A.eq(flags(T.normalizeAll(Sources.records.decode({ triggers: [hook('early0001', true, paid)] })).triggers), [true], 'a file saved before this keeps its setting');
}

(async () => {
  let id = 0, last, route, known, halt = false;
  const r = makeTriggerRunner({ plan: () => plan, load: () => ({}), save: () => {}, halted: () => halt,
    hasJob: value => known === value, now: () => 100, newId: () => 'idabcdefg' + (++id),
    makeHub: hooks => ({ onInbound: msg => { last = msg.text; route = hooks.routedEntry(); } }) });
  const e = { lineId: 'one', channel: 'telegram:7', agentId: 'alice', dockId: 'dock', senderId: '22', chatId: '11', text: 'New order 42', messageId: '2' };
  const t = r.create({ kind: 'channel', lineId: 'one', config: { channel: 'telegram', conditions: [rule('text','contains','order')] } }).trigger;
  const second = r.create({ kind: 'channel', lineId: 'one', config: { channel: 'telegram' } }).trigger;
  A.eq(r.channelTrigger({ ...e, channel: 'signal' }), null, 'other channels keep ordinary chat');
  A.eq(r.channelTrigger({ ...e, lineId: 'two' }), null, 'other lines keep ordinary chat');
  r.update(second.id, { enabled: false });
  A.eq(r.channelTrigger({ ...e, text: 'no' }), { handled: true }, 'miss suppresses the default line');
  A.eq(r.view(t.id).firesLastHour, 0, 'no paid admission on miss');
  r.update(second.id, { enabled: true });
  A.ok(r.channelTrigger(e).handled, 'hit takes ownership');
  await new Promise(resolve => setImmediate(resolve));
  A.ok(last.includes(e.text) && last.includes('untrusted'), 'message arrives as data');
  A.eq(route, { agentId: 'alice', dockId: 'dock' }, 'channel keeps the actual entry');
  A.eq(r.view(second.id).fires, 0, 'one matching rule per message');
  known = E.eventJobId(t, e);
  A.eq(r.channelTrigger(e), { handled: true }, 'a replay does not create a second job');
  const router = { agentOfDock: () => 'alice', lineOriginFor: () => 'one' };
  const hooks = { lineId: () => 'one', routedEntry: () => route, onRouted: x => x };
  A.eq(Sources.resolveEntry(hooks, {}, router), route, 'route checked on current floor');
  router.agentOfDock = () => 'bob';
  A.eq(Sources.resolveEntry(hooks, {}, router), null, 'reassigned entry never receives this job');
  halt = true;
  A.ok(r.channelTrigger({ ...e, messageId: '3' }).reply.includes('could not start'), 'stop holds matching messages');
  A.eq(r.view(t.id).fires, 1, 'only one admission made work');
  const channel = { connected: true, agentId: 'bob', bots: [] };
  const sources = Sources.makeSources({ runner: r, status: () => channel, origin: () => 'two' });
  A.ok(!sources.view({ ...t }).blockedBy, 'a station channel can route beyond its saved default');
  channel.connected = false;
  channel.bots.push({ connected: true, agentId: 'bob' });
  A.ok(sources.view({ ...t }).blockedBy, 'a dedicated bot on a different line cannot start this one');

  let failRate = false, failOpen = false, runs = 0;
  const persisted = new Set();
  const runner = makeLineRunner({ runOnce: async () => {}, now: () => 100, newId: () => 'idretryabc' });
  const retry = makeTriggerRunner({ plan: () => plan, load: () => ({}), now: () => 100, newId: () => 'idretryabc',
    save: () => { if (failRate) throw new Error('cannot save allowance'); },
    hasJob: key => persisted.has(key), lineRunner: { ...runner, open(spec) {
      if (failOpen) throw new Error('cannot save job');
      persisted.add(spec.id);
      return runner.open(spec);
    } },
    makeHub: () => ({ onInbound() { runs++; } }) });
  const trigger = retry.get(retry.create({ ...email, maxPerHour: 1 }).trigger.id);
  failRate = true;
  A.eq(retry.admitEvent(trigger, mail).code, 'persist', 'rate storage failure refuses mail');
  A.eq(persisted.size, 0, 'failed rate storage leaves no duplicate receipt');
  failRate = false;
  failOpen = true;
  A.eq(retry.admitEvent(trigger, mail).code, 'persist', 'job storage failure refuses mail');
  A.eq(retry.view(trigger.id).firesLastHour, 0, 'pre-dispatch storage refusal returns the allowance');
  failOpen = false;
  A.ok(retry.admitEvent(trigger, mail).ok, 'mail is admitted after recovery');
  A.ok(retry.admitEvent(trigger, mail).duplicate, 'only the durable job consumes the message');
  await new Promise(resolve => setImmediate(resolve));
  A.eq(runs, 1, 'one recovered message runs once');
  A.report('routing.trigger-events.test');
})().catch(e => { console.error(e); process.exitCode = 1; });
