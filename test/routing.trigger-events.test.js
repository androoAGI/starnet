'use strict';
// node test/routing.trigger-events.test.js
const A = require('./_assert.js');
const T = require('../sidecar/routing/triggers.js');
const E = require('../sidecar/routing/trigger-events.js');
const Sources = require('../sidecar/routing/trigger-sources.js');
const { makeTriggerRunner } = require('../sidecar/routing/trigger-runner.js');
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
  A.report('routing.trigger-events.test');
})().catch(e => { console.error(e); process.exitCode = 1; });
