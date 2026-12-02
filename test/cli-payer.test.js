'use strict';
/* CLAUDE CODE ON A PLAN IS NOT HELD BY DOLLARS (support 11-21, "station useless, the app keeps trying to charge me").
   A crash left unsettled receipts, the day's recorded spend passed the shipped $25 rail, and every request on a Claude
   subscription was refused: before any call Claude Code classes as metered (one route, two payers). cli-payer.js answers
   who the CLI bills from its own free sign-in check. This test drives the REAL governor and budget over that station's
   state: a subscription sign-in is admitted, an API key / an unknown answer / a stale answer / a key the CLI used is still
   held, and the same state without the payer check refuses (the bug). Then the authStatus fields the rule reads, and the
   wiring in index.js. */
const A = require('./_assert.js');
const { EventEmitter } = require('events');
const { PassThrough } = require('stream');
const BillingClass = require('../sidecar/billing-class.js');
const { makeBudget } = require('../sidecar/budget.js');
const { makeCliPayer, verdictOf } = require('../sidecar/cli-payer.js');
const { makeCliHost } = require('../sidecar/providers/claude-cli.js');
const { readSidecarIndex } = require('./helpers/source.js');

const PLAN = { installed: true, loggedIn: true, authMethod: 'claude.ai', subscription: 'max', apiProvider: 'firstParty' };
const CLI = { id: 'claude-cli', adapter: 'claude-cli', authType: 'none' };
const KEYED_ROUTE = { id: 'anthropic', adapter: 'anthropic', authType: 'key' };

// 1. the rule
A.ok(verdictOf(PLAN), 'a claude.ai sign-in with a plan and no key is a subscription');
A.ok(verdictOf(Object.assign({}, PLAN, { apiProvider: undefined })), 'an older CLI that names no API provider still reads as one');
A.ok(!verdictOf(Object.assign({}, PLAN, { keyed: true })), 'a key the CLI sees is what it bills: not a subscription');
A.ok(!verdictOf(Object.assign({}, PLAN, { authMethod: 'api_key' })), 'an API-key sign-in is not');
A.ok(!verdictOf(Object.assign({}, PLAN, { authMethod: 'console' })), 'a console sign-in is not');
A.ok(!verdictOf(Object.assign({}, PLAN, { subscription: '' })), 'a sign-in that names no plan is not');
A.ok(!verdictOf(Object.assign({}, PLAN, { apiProvider: 'bedrock' })), 'Bedrock / Vertex bill elsewhere: not');
A.ok(!verdictOf(Object.assign({}, PLAN, { loggedIn: false })), 'signed out is not');
A.ok(!verdictOf(null), 'no answer is not');

// the station of the report: $31.10 recorded in the last 24h, three crashed runs unsettled, the shipped soft $25 rail
const now = Date.UTC(2026, 10, 21, 5, 9);
const items = [1, 2, 3].map(i => ({ runId: 'crash-' + i, ts: now - 3600e3 * i, countAs: { usd: 2.59, source: 'assumed' } }));
const ledger = { health: () => ({ complete: false, durable: true, readError: 'UNSETTLED_SPEND', unsettledRuns: 3, damagedLines: 0 }),
  unknownItems: () => items, usdForDay: () => 31.10, totalUsd: () => 61.48, beginRun: () => true };
const budget = makeBudget({ caps: { day: 25 }, ledger, clock: { now: () => now }, strictScope: () => false });
const billing = BillingClass.makeBilling({ profileOf: id => (id === 'claude-cli' ? CLI : id === 'anthropic' ? KEYED_ROUTE : null), creditsConfigured: () => false });
const profileOf = id => (id === 'claude-cli' ? CLI : id === 'anthropic' ? KEYED_ROUTE : null);
function governorWith(payer) {
  return BillingClass.makeGovernor({ budget, classOfProvider: payer ? id => payer.classFor(billing.classOf(id), profileOf(id)) : id => billing.classOf(id) });
}
const admitRun = (g, providerId) => g.admit('run', { providerId, agentId: 'a', runId: 'r', spentUsd: 0, attended: true, now });

(async () => {
  // 2. the bug: without the payer check the plan run is refused by the dollar rail
  const before = admitRun(governorWith(null), 'claude-cli');
  A.ok(before && before.gate === 'dollars', 'without the check a Claude Code run on a plan is refused by the dollar rail (the report)');

  // 3. a fresh subscription answer admits it; the dollar rail still holds a metered route
  let t = 0;
  let answer = PLAN, asked = 0;
  const payer = makeCliPayer({ probe: async () => { asked++; return answer; }, now: () => t, ttlMs: 1000 });
  A.eq(admitRun(governorWith(payer), 'claude-cli') && admitRun(governorWith(payer), 'claude-cli').gate, 'dollars', 'before the CLI has answered, unknown is never a sign-in');
  A.eq(await payer.refresh(), true, 'the answer is a subscription');
  A.eq(admitRun(governorWith(payer), 'claude-cli'), null, 'a Claude Code run on a plan is admitted');
  A.ok(admitRun(governorWith(payer), 'anthropic') && admitRun(governorWith(payer), 'anthropic').gate === 'dollars', 'a keyed route is still held by the dollar rail');
  A.eq(payer.classFor('managed', CLI), 'managed', 'a managed route keeps its class');
  A.eq(payer.classFor('metered', KEYED_ROUTE), 'metered', 'only a per-call route can be a sign-in');
  await payer.refresh();
  A.eq(asked, 1, 'a fresh answer is reused, not asked again');

  // 4. a stale answer falls back to metered until it is asked again
  t = 1500;
  A.eq(payer.classFor('metered', CLI), 'metered', 'a stale answer holds like an unknown one');
  answer = Object.assign({}, PLAN, { authMethod: 'api_key' });
  A.eq(await payer.refresh(), false, 'the CLI now bills a key');
  A.ok(admitRun(governorWith(payer), 'claude-cli').gate === 'dollars', 'so the dollar rail holds it again');

  // 5. a key the CLI used drops the subscription answer at once
  t = 3000; answer = PLAN;
  await payer.refresh();
  A.eq(payer.classFor('metered', CLI), 'subscription', 'a plan again');
  payer.noteCall(false);
  A.eq(payer.classFor('metered', CLI), 'metered', 'a call billed per call makes the next admission metered without waiting');

  // 5b. A RUN LONGER THAN THE ANSWER (integration audit 11-24). The run asks once, at its start; the governor is asked before
  //     every call. Past the answer's age the same plan run was held by the dollar limits. A call that billed nothing per
  //     call keeps a subscription answer fresh; it never turns an unknown, stale-and-replaced or keyed answer into one.
  {
    let now2 = 0, asked2 = 0;
    const long = makeCliPayer({ probe: async () => { asked2++; return PLAN; }, now: () => now2, ttlMs: 1000 });
    long.noteCall(true);
    A.eq(long.classFor('metered', CLI), 'metered', 'a call report alone, before the CLI was ever asked, is not a sign-in');
    await long.refresh();
    now2 = 900; long.noteCall(true);   // the run's first call ends inside the answer's age
    now2 = 1700;
    A.eq(long.classFor('metered', CLI), 'subscription', 'a plan call renewed the answer: the next call of the same run is still not held by dollars');
    A.eq(admitRun(governorWith(long), 'claude-cli'), null, 'the governor admits it');
    now2 = 9000;   // one call that itself outlasted the answer
    A.eq(long.classFor('metered', CLI), 'metered', 'with no call report an old answer still reads as unknown');
    long.noteCall(true);
    A.eq(long.classFor('metered', CLI), 'subscription', 'the call that just ended on the plan renews it, however long it took');
    A.eq(asked2, 1, 'renewing costs no extra sign-in check');
    long.noteCall(false);
    long.noteCall(true);
    A.eq(long.classFor('metered', CLI), 'metered', 'after a call billed per call, a later plan report does not bring the exemption back; only the CLI\'s own answer does');
    const keyed = makeCliPayer({ probe: async () => Object.assign({}, PLAN, { keyed: true }), now: () => now2, ttlMs: 1000 });
    await keyed.refresh(); keyed.noteCall(true);
    A.eq(keyed.classFor('metered', CLI), 'metered', 'an answer that was not a subscription is never upgraded by a call report');
  }

  // 6. a probe that throws is an unknown answer
  const broken = makeCliPayer({ probe: async () => { throw new Error('no cli'); }, now: () => 0 });
  A.eq(await broken.refresh(), false, 'a failed check resolves, never throws');
  A.eq(broken.classFor('metered', CLI), 'metered', 'and holds like an unknown one');
  const clockless = makeCliPayer({ probe: async () => PLAN });
  A.eq(await clockless.refresh(), false, 'without an injected clock the answer is never fresh');
  A.eq(clockless.classFor('metered', CLI), 'metered', 'so the route stays metered');

  // 7. the CLI's own status names a key it will bill and the API provider (fake child, real host parser)
  function host(json, env) {
    const spawn = () => {
      const child = new EventEmitter();
      child.stdout = new PassThrough(); child.stderr = new PassThrough();
      child.kill = () => true;
      setImmediate(() => { child.stdout.end(JSON.stringify(json)); child.stderr.end(); setImmediate(() => child.emit('close', 0)); });
      return child;
    };
    return makeCliHost({ spawn, bin: 'claude-fake', env: Object.assign({ PATH: '' }, env || {}), platform: process.platform });
  }
  const raw = { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max', email: 'x@y.z' };
  const plain = await host(raw).authStatus();
  A.ok(verdictOf(plain) && plain.apiProvider === 'firstParty' && !plain.keyed, 'a plan sign-in reads as a subscription from the real status parser');
  const keyed = await host(raw, { ANTHROPIC_API_KEY: 'placeholder-not-a-key' }).authStatus();
  A.ok(keyed.keyed === true && !verdictOf(keyed), 'an ANTHROPIC_API_KEY the CLI will see makes it metered');

  // 8. the wiring
  const index = readSidecarIndex();
  // (release audit 11-28: every answer is one sign-in's own; test/cli-payer-accounts.test.js holds the per-account rule)
  A.ok(/classOfProvider: \(id, o\) => cliPayer\.classFor\(billing\.classOf\(id\), getProviderProfile\(id\), cliCallAccounts\(id, o\)\)/.test(index), 'the one governor asks the payer check');
  const refreshAt = index.indexOf('await cliPayer.refresh(cliAccount)'), budgetAt = index.indexOf('const runBudget = ');
  A.ok(refreshAt > 0 && budgetAt > refreshAt, 'a run asks who the CLI bills before its first admission');
  A.ok(/cliPayer\.noteCall\(false, cliAccount\)/.test(index), 'a run that billed per call drops the answer');
  A.ok(/if \(usage && cls === 'subscription'\) cliPayer\.noteCall\(true, cliAccount\)/.test(index), 'each plan call of a run keeps the answer fresh for the next one');
  const questAdmit = index.indexOf("governor.admit('quest-refresh', { providerId, agentId: 'station', trigger:"), questAsk = index.lastIndexOf('await payerKnown(providerId);', questAdmit);
  A.ok(questAdmit > 0 && questAsk > 0 && questAdmit - questAsk < 400, 'the quest refresh asks who the CLI bills right before its own admission');

  A.report('cli-payer');
})().catch(e => { console.error(e); process.exitCode = 1; });
