'use strict';
/* ONE ANSWER PER CLAUDE CODE SIGN-IN (release audit 11-28, P1: "Claude Code can charge a metered fallback after the daily limit").

   Claude Code can hold several sign-ins: the CLI's own default one and extra accounts a run rotates to when one hits its usage
   limit. cli-payer.js kept ONE answer to "is the CLI on a subscription right now?", the default sign-in's, and the governor read
   it for whichever account made the call. So:
     - a subscription default at its provider limit handed the run to a KEYED second account, whose call rode the default's
       answer past the $25 daily limit (the audit: $0.02 booked on a station with $31.10 booked and two unsettled receipts);
     - a signed-out default held a second account that IS on a subscription (the same station stopped before any call).
   Every answer now belongs to one account. This test drives the real modules over the audit's station:
     1. the rule (cli-payer.js): an answer is asked of, kept for and dropped for one account; A's is never read for B, a billed
        call on B leaves A's alone, and a list of accounts is a subscription only when every one of them is;
     2. the governor (billing-class.js makeGovernor + budget.js) with index.js's own account rule (cliCallAccounts, lifted):
        the audit case refuses the keyed account and admits the plan one, both ways round, and an admission that names no
        account is answered for every live sign-in;
     3. the probe index.js gives it (cliPayerProbe, lifted): an account is asked through its own config folder, and an
        account that is gone gets no answer, never the default sign-in's;
     4. the run's own check (runBudget and its hold, lifted from runOnceCore): an account the run moves to is asked before
        its first admission (the check holds until the CLI has answered), once per account;
     5. the wiring.
   test/cli-payer-accounts.e2e.test.js boots the real sidecar on the same cases. */
const A = require('./_assert.js');
const BillingClass = require('../sidecar/billing-class.js');
const { makeBudget } = require('../sidecar/budget.js');
const { makeCliPayer } = require('../sidecar/cli-payer.js');
const { readSidecarIndex, sidecarFunctionSource } = require('./helpers/source.js');

const PLAN = { installed: true, loggedIn: true, authMethod: 'claude.ai', subscription: 'max', apiProvider: 'firstParty' };
const KEYED = { installed: true, loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty' };
const OUT = { installed: true, loggedIn: false, authMethod: '' };
const CLI = { id: 'claude-cli', adapter: 'claude-cli', authType: 'none' };
const OPENROUTER = { id: 'openrouter', adapter: 'openai-compatible', authType: 'key' };
const profileOf = id => (id === 'claude-cli' ? CLI : id === 'openrouter' ? OPENROUTER : null);
const SECOND = 'aaaaaaaaaaaa';   // an extra account's id (provider-accounts.js); '' is the CLI's default sign-in

// a payer over a table of who each account is; `asked` lists every account the CLI was asked about, in order. A probe that is
// told no account answers for the default sign-in (what index.js's probe did before every answer had an account).
function payerOver(table, clock) {
  const asked = [];
  const payer = makeCliPayer({ probe: async account => { asked.push(account == null ? 'no account named' : account); return table[account == null ? '' : account]; }, now: () => clock.t, ttlMs: 1000 });
  return { payer, asked, known: account => (typeof payer.known === 'function' ? payer.known(account) : 'cli-payer.js has no known()') };
}

// the audit's station: $31.10 recorded in the last 24h, two crashed runs unsettled, the shipped soft $25 rail
const now = Date.UTC(2026, 10, 28, 12, 0);
const items = [1, 2].map(i => ({ runId: 'crash-' + i, ts: now - 3600e3 * i, countAs: { usd: 2.59, source: 'assumed' } }));
const ledger = { health: () => ({ complete: false, durable: true, readError: 'UNSETTLED_SPEND', unsettledRuns: 2, damagedLines: 0 }),
  unknownItems: () => items, usdForDay: () => 31.10, totalUsd: () => 61.48, beginRun: () => true };
const budget = makeBudget({ caps: { day: 25 }, ledger, clock: { now: () => now }, strictScope: () => false });
const billing = BillingClass.makeBilling({ profileOf, creditsConfigured: () => false });
const index = readSidecarIndex();

(async () => {
  // ---- 1. the rule: one answer per account ----
  {
    const clock = { t: 0 };
    const table = { '': PLAN, [SECOND]: KEYED };
    const { payer, asked, known } = payerOver(table, clock);
    A.eq(payer.classFor('metered', CLI, SECOND), 'metered', 'before the CLI has answered for an account, unknown is never a sign-in');
    A.eq(await payer.refresh(''), true, 'the default sign-in is on a plan');
    A.eq(asked, [''], 'only the default sign-in was asked');
    A.eq(payer.classFor('metered', CLI, ''), 'subscription', 'the default sign-in is a subscription');
    A.eq(payer.classFor('metered', CLI), 'subscription', 'no account named reads the default sign-in, as before');
    A.eq(payer.classFor('metered', CLI, SECOND), 'metered', 'THE AUDIT CASE: the default sign-in\'s answer is never read for the second account');
    A.eq(payer.subscriptionNow(SECOND), false, 'the second account has no subscription answer of its own');
    A.eq([known(''), known(SECOND)], [true, false], 'known() says which account has a fresh answer of its own');
    A.eq(await payer.refresh(SECOND), false, 'asked itself, the second account bills a key');
    A.eq(asked, ['', SECOND], 'each account was asked for itself, once');
    A.eq(known(SECOND), true, 'an answer that is not a subscription is still an answer');
    A.eq([payer.classFor('metered', CLI, ''), payer.classFor('metered', CLI, SECOND)], ['subscription', 'metered'], 'each account keeps its own class');
    A.eq(payer.classFor('metered', CLI, ['', SECOND]), 'metered', 'a call either account could make is metered: one of them bills per call');
    A.eq(payer.classFor('metered', CLI, [SECOND, '']), 'metered', '...in either order');
    A.eq(payer.classFor('metered', CLI, []), 'metered', 'no account that could make the call: metered');
    A.eq(payer.classFor('metered', OPENROUTER, ''), 'metered', 'only a per-call route can be a sign-in');
    A.eq(payer.classFor('managed', CLI, ''), 'managed', 'a managed route keeps its class');

    // THE REVERSE: a signed-out default never holds a second account that is on a plan
    const rev = payerOver({ '': OUT, [SECOND]: PLAN }, clock);
    await rev.payer.refresh(''); await rev.payer.refresh(SECOND);
    A.eq([rev.payer.classFor('metered', CLI, ''), rev.payer.classFor('metered', CLI, SECOND)], ['metered', 'subscription'],
      'THE REVERSE CASE: the second account is a subscription whatever the default sign-in is');

    // two plans: a list is a subscription only when EVERY account in it is one, each on its own fresh answer
    const both = payerOver({ '': PLAN, [SECOND]: PLAN }, clock);
    await both.payer.refresh('');
    A.eq(both.payer.classFor('metered', CLI, ['', SECOND]), 'metered', 'two plans, one not asked yet: not a subscription for a call either could make');
    await both.payer.refresh(SECOND);
    A.eq(both.payer.classFor('metered', CLI, ['', SECOND]), 'subscription', 'two plans, both answered: a subscription');

    // FRESHNESS: a billed call on one account drops only its own answer; a plan call renews only its own
    both.payer.noteCall(false, SECOND);
    A.eq([both.payer.classFor('metered', CLI, SECOND), both.payer.classFor('metered', CLI, '')], ['metered', 'subscription'],
      'a call the second account billed per call drops ITS answer at once and leaves the default sign-in\'s subscription answer alone');
    A.eq(both.payer.classFor('metered', CLI, ['', SECOND]), 'metered', '...and a call either could make is metered again');
    both.payer.noteCall(true, SECOND);
    A.eq(both.payer.classFor('metered', CLI, SECOND), 'metered', 'a later plan report never brings a dropped answer back: only the CLI\'s own answer does');
    clock.t = 900; both.payer.noteCall(true, '');   // the default sign-in's plan call ends inside its answer's age
    clock.t = 1700;
    A.eq(both.payer.classFor('metered', CLI, ''), 'subscription', 'a plan call on the default sign-in renewed the default sign-in\'s answer');
    const idle = payerOver({ '': PLAN, [SECOND]: PLAN }, clock);
    await idle.payer.refresh(''); await idle.payer.refresh(SECOND);
    clock.t = 2500; idle.payer.noteCall(true, '');
    clock.t = 3200;
    A.eq([idle.payer.classFor('metered', CLI, ''), idle.payer.classFor('metered', CLI, SECOND), idle.known(SECOND)], ['subscription', 'metered', false],
      'a plan call on one account never renews another account\'s answer: the idle one ages out and reads as unknown');
    A.eq(await idle.payer.refresh(SECOND), true, 'until the CLI is asked about it again');
    A.eq(idle.asked, ['', SECOND, SECOND], 'which costs one sign-in check, for that account');

    // two callers asking about the same account share one check; different accounts never share
    const shared = payerOver({ '': PLAN, [SECOND]: KEYED }, { t: 0 });
    const [a, b, c] = await Promise.all([shared.payer.refresh(SECOND), shared.payer.refresh(SECOND), shared.payer.refresh('')]);
    A.eq([a, b, c, shared.asked.slice().sort()], [false, false, true, ['', SECOND]], 'one check per account, however many callers wait on it');
  }

  // ---- 2. the governor over the audit's station, with index.js's own account rule ----
  const callAccountsSrc = sidecarFunctionSource('cliCallAccounts');
  A.ok(/^function cliCallAccounts\(id, o\)/.test(callAccountsSrc) && callAccountsSrc.length < 600, 'index.js names which sign-in makes a call (cliCallAccounts)');
  if (callAccountsSrc) {
    const live = { list: [] };   // the extra accounts on the station, and which sign-ins are live (accountChain's answer)
    const stubs = { chainCalls: 0 };
    const providerAccounts = { list: id => (id === 'claude-cli' ? live.list.slice() : []) };
    const accountChain = id => { stubs.chainCalls++; return live.chain.map(a => ({ id: a })); };
    const cliCallAccounts = new Function('BillingClass', 'getProviderProfile', 'providerAccounts', 'accountChain', callAccountsSrc + '\nreturn cliCallAccounts;')(
      BillingClass, profileOf, providerAccounts, accountChain);
    const governorOver = payer => BillingClass.makeGovernor({ budget, classOfProvider: (id, o) => payer.classFor(billing.classOf(id), profileOf(id), cliCallAccounts(id, o)) });
    const admit = (g, kind, extra) => g.admit(kind, Object.assign({ providerId: 'claude-cli', agentId: 'a', runId: 'r', spentUsd: 0, attended: true, now }, extra || {}));
    // a refusal by the PER DAY limit (an attended call names the cap it reached; an unattended one is paused on the same limit)
    const gateOf = v => (v ? [v.gate, v.scope] : null);
    const DAY = ['dollars', 'day'];

    A.eq(cliCallAccounts('openrouter', { account: '' }), [], 'a route with one payer asks about no sign-in');
    A.eq(cliCallAccounts('claude-cli', { account: SECOND }), [SECOND], 'a named account is the only one asked about');
    A.eq(cliCallAccounts('claude-cli', { account: '' }), [''], 'the default sign-in can be named');
    live.list = []; live.chain = [''];
    A.eq([cliCallAccounts('claude-cli', {}), stubs.chainCalls], [[''], 0], 'a station with one sign-in reads only that one (no account lookup)');
    live.list = [{ id: SECOND }]; live.chain = ['', SECOND];
    A.eq(cliCallAccounts('claude-cli', {}), ['', SECOND], 'no account named: every live sign-in a run could be on');
    live.chain = [SECOND];
    A.eq(cliCallAccounts('claude-cli', undefined), [SECOND], 'a signed-out default is not in the rotation, so it is not asked about');

    // THE AUDIT CASE: subscription default (at its provider limit), keyed second account
    {
      const { payer } = payerOver({ '': PLAN, [SECOND]: KEYED }, { t: 0 });
      const g = governorOver(payer);
      live.list = [{ id: SECOND }]; live.chain = ['', SECOND];
      await payer.refresh('');
      A.eq(gateOf(admit(g, 'run', { account: '' })), null, 'audit case: the default sign-in\'s plan call is not held by the dollar limits');
      A.eq(gateOf(admit(g, 'run', { account: SECOND })), DAY, 'audit case: the keyed second account\'s call is refused by the PER DAY limit before it is made, even before the CLI answered for it');
      await payer.refresh(SECOND);
      const stop = admit(g, 'run', { account: SECOND });
      A.eq([gateOf(stop), stop && stop.cap, stop && stop.cls], [DAY, 25, 'metered'], 'audit case: ...and once the CLI has answered for it: the stop names the $25 PER DAY limit');
      A.eq(gateOf(admit(g, 'aux', { account: SECOND })), DAY, 'audit case: the run-end passes on that account are held too');
      A.eq(gateOf(admit(g, 'aux', { account: '' })), null, 'audit case: the run-end passes of a run that stayed on the plan are not');
      A.eq(gateOf(admit(g, 'skill-review', { trigger: 'commander' })), DAY, 'audit case: a pass that names no account is held: one live sign-in bills per call');
      A.eq(gateOf(admit(g, 'nightshift', {})), DAY, 'audit case: so is the night shift\'s look');
      A.eq(gateOf(admit(g, 'quest-refresh', { trigger: 'commander', account: '' })), null, 'audit case: the quest refresh runs on the default sign-in, a plan');
      A.eq(gateOf(admit(g, 'run', { providerId: 'openrouter', account: '' })), DAY, 'a keyed route is held whatever account is named');
    }
    // THE REVERSE: default signed out, second account on a subscription
    {
      const { payer } = payerOver({ '': OUT, [SECOND]: PLAN }, { t: 0 });
      const g = governorOver(payer);
      live.list = [{ id: SECOND }]; live.chain = [SECOND];
      await payer.refresh(''); await payer.refresh(SECOND);
      A.eq(gateOf(admit(g, 'run', { account: SECOND })), null, 'reverse case: the second account\'s plan call is not held by the dollar limits');
      A.eq(gateOf(admit(g, 'aux', { account: SECOND })), null, 'reverse case: nor are its run-end passes');
      A.eq(gateOf(admit(g, 'skill-review', { trigger: 'commander' })), null, 'reverse case: nor a pass that names no account (the only live sign-in is a plan)');
      A.eq(gateOf(admit(g, 'quest-refresh', { trigger: 'commander', account: '' })), DAY, 'reverse case: a call built on the signed-out default sign-in is not a subscription');
    }
    // two plans: an unnamed admission needs every live account's own answer
    {
      const { payer } = payerOver({ '': PLAN, [SECOND]: PLAN }, { t: 0 });
      const g = governorOver(payer);
      live.list = [{ id: SECOND }]; live.chain = ['', SECOND];
      await payer.refresh('');
      A.eq(gateOf(admit(g, 'run', { account: '' })), null, 'two plans: a run on the default sign-in is not held');
      A.eq(gateOf(admit(g, 'nightshift', {})), DAY, 'two plans: a look that names no account is held while one live sign-in has not answered');
      await payer.refresh(SECOND);
      A.eq([gateOf(admit(g, 'nightshift', {})), gateOf(admit(g, 'run', { account: SECOND }))], [null, null], 'two plans, both answered: neither is held');
    }
    // a lookup that throws refuses (the governor's own rule), never "not blocked"
    {
      const { payer } = payerOver({ '': PLAN }, { t: 0 });
      await payer.refresh('');
      const g = BillingClass.makeGovernor({ budget, classOfProvider: (id, o) => payer.classFor(billing.classOf(id), profileOf(id), (() => { throw new Error('accounts unreadable'); })()) });
      A.eq((admit(g, 'run', {}) || {}).gate, 'check', 'an account lookup that throws refuses the call with its exit named');
    }
  }

  // ---- 3. the probe index.js hands the payer: each account through its own config folder ----
  const probeSrc = sidecarFunctionSource('cliPayerProbe');
  A.ok(/^function cliPayerProbe\(account\)/.test(probeSrc) && probeSrc.length < 600, 'index.js asks the CLI per account (cliPayerProbe)');
  if (probeSrc) {
    const hosts = [];
    const fakeRequire = id => {
      if (id !== './providers/claude-cli.js') throw new Error('unexpected require ' + id);
      return { makeCliHost: opts => { hosts.push(opts); return { authStatus: async () => (opts.configDir ? KEYED : PLAN) }; } };
    };
    const providerAccounts = { list: id => (id === 'claude-cli' ? [{ id: SECOND, dir: '/accounts/claude-cli/' + SECOND }] : []) };
    const probe = new Function('providerAccounts', 'require', probeSrc + '\nreturn cliPayerProbe;')(providerAccounts, fakeRequire);
    A.eq([await probe(''), hosts], [PLAN, [{}]], 'the default sign-in is asked with no config folder');
    hosts.length = 0;
    A.eq([await probe(SECOND), hosts], [KEYED, [{ configDir: '/accounts/claude-cli/' + SECOND }]], 'an extra account is asked through its own config folder');
    hosts.length = 0;
    A.eq([await probe('bbbbbbbbbbbb'), hosts], [null, []], 'an account that is gone gets no answer, and the default sign-in is never asked in its place');
    A.ok(/makeCliPayer\(\{ probe: cliPayerProbe, now: \(\) => Date\.now\(\) \}\)/.test(index), 'the payer is built on it');
  }

  // ---- 4. the run's own check: an account the run moves to is asked before its first admission ----
  {
    const from = index.indexOf("  const runBudget = { check: (spentThisRun, nextCallUsd) => governor.admit('run',");
    const tail = '      return admitRun(spentThisRun, nextCallUsd);\n    };\n  }\n';
    const to = index.indexOf(tail, from);
    A.ok(from > 0 && to > from && to - from < 2600, 'runOnceCore: the run\'s check and its hold are sliced');
    if (from > 0 && to > from) {
      const build = new Function('governor', 'cliPayer', 'BillingClass', 'getProviderProfile', 'activeProviderId', 'agentId', 'runId', 'emit', 'runReceiptMeta', 'spendPool', 'spendAttended',
        "let cliAccount = '';\n" + index.slice(from, to + tail.length) + '\nreturn { runBudget, moveTo: account => { cliAccount = account; } };');
      const rig = (table, payerOpts) => {
        const clock = { t: 0 }, asked = [];
        const payer = makeCliPayer(Object.assign({ probe: async account => { asked.push(account); return table[account]; }, now: () => clock.t, ttlMs: 1000 }, payerOpts || {}));
        let checks = 0;
        const counted = { check: (...args) => { checks++; return budget.check(...args); } };
        const governor = BillingClass.makeGovernor({ budget: counted, classOfProvider: (id, o) => payer.classFor(billing.classOf(id), profileOf(id), [o.account]) });
        const run = build(governor, payer, BillingClass, profileOf, 'claude-cli', 'a', 'r', null, () => ({}), { admit: () => null, withdraw() {} }, () => true);
        return { payer, asked, run, clock, checks: () => checks };
      };
      const gateOf = v => (v ? (v.hold ? 'hold' : [v.gate, v.scope, v.cap]) : null);

      // the audit case, at the run's check: plan default, keyed second account
      let r = rig({ '': PLAN, [SECOND]: KEYED });
      await r.payer.refresh('');   // the run asks the account it starts on before the loop
      A.eq([gateOf(r.run.runBudget.check(0, 0)), r.checks()], [null, 0], 'the plan account the run starts on is admitted, and no dollar check runs for it');
      r.run.moveTo(SECOND);        // the plan hit its provider limit: the run rotates to the keyed account
      const held = r.run.runBudget.check(0, 0);
      A.eq([gateOf(held), r.checks()], ['hold', 0], 'the first check on the account the run moved to holds: the CLI has not answered for it');
      await held.hold;
      A.eq(r.asked, ['', SECOND], 'the hold asked the CLI about THAT account');
      A.eq(gateOf(r.run.runBudget.check(0, 0)), ['dollars', 'day', 25], 'audit case: its call is refused by the PER DAY limit before it is made');
      A.eq(gateOf(r.run.runBudget.check(0, 0)), ['dollars', 'day', 25], '...and stays refused');

      // two plans: the rotated call is not held by the dollar limits
      r = rig({ '': PLAN, [SECOND]: PLAN });
      await r.payer.refresh('');
      A.eq(gateOf(r.run.runBudget.check(0, 0)), null, 'two plans: the first is admitted');
      r.run.moveTo(SECOND);
      const wait = r.run.runBudget.check(0, 0);
      A.eq(gateOf(wait), 'hold', 'two plans: the second is asked first');
      await wait.hold;
      A.eq([gateOf(r.run.runBudget.check(0, 0)), r.checks()], [null, 0], 'two plans: the rotated call is not held by the dollar limits');
      r.run.moveTo('');            // back on the adapter it started on (another model): already asked in this run
      A.eq(gateOf(r.run.runBudget.check(0, 0)), null, 'an account this run already asked about is not asked again');
      A.eq(r.asked, ['', SECOND], 'one sign-in check per account for the whole run');

      // an account whose answer is still fresh needs no hold
      r = rig({ '': PLAN, [SECOND]: PLAN });
      await r.payer.refresh(''); await r.payer.refresh(SECOND);
      r.run.moveTo(SECOND);
      A.eq(gateOf(r.run.runBudget.check(0, 0)), null, 'a fresh answer for the account moved to: no wait');

      // a CLI that never gives a usable answer cannot hold a run: one hold, then the strictest class
      r = rig({ '': PLAN }, { now: undefined });   // no clock: nothing is ever fresh
      const once = r.run.runBudget.check(0, 0);
      A.eq(gateOf(once), 'hold', 'no answer yet: the first check holds');
      await once.hold;
      A.eq(gateOf(r.run.runBudget.check(0, 0)), ['dollars', 'day', 25], 'no usable answer after the wait: the call is metered, never held open and never waved through');

      // a route with one payer never waits on the CLI
      const other = build(BillingClass.makeGovernor({ budget, classOfProvider: id => billing.classOf(id) }), { known: () => { throw new Error('asked'); }, refresh: () => { throw new Error('asked'); } },
        BillingClass, profileOf, 'openrouter', 'a', 'r', null, () => ({}), { admit: () => null, withdraw() {} }, () => true);
      A.eq(gateOf(other.runBudget.check(0, 0)), ['dollars', 'day', 25], 'a keyed route goes straight to the governor');
    }
  }

  // ---- 5. the wiring ----
  A.ok(/const c = classOfProvider\(o\.providerId, o\);/.test(require('fs').readFileSync(require('path').join(__dirname, '..', 'sidecar', 'billing-class.js'), 'utf8')),
    'the governor hands the admission to the payer lookup, so it can name an account');
  A.ok(/governor\.admit\('run', \{ providerId: activeProviderId, account: cliAccount, /.test(index), 'a run names the account its next call is on');
  A.ok(/governor\.admit\('aux', \{ providerId: activeProviderId, agentId, account: cliAccount \}\)/.test(index), 'so do its run-end passes (they ride the run\'s adapter)');
  A.ok(/credKey: k, account: a\.label, cliAccount: a\.id \}/.test(index), 'a rotation entry names the account it moves the run to');
  A.ok(/cliAccount = cliAccountAtStart = first\.id;\n    if \(BillingClass\.perCallRoute\(primaryProfile\)\) await cliPayer\.refresh\(cliAccount\);/.test(index), 'the run asks about the account it starts on');
  const moveAt = index.indexOf("cliAccount = typeof next.cliAccount === 'string' ? next.cliAccount : typeof next.billingClassOf === 'function' ? '' : cliAccountAtStart;");
  const fbAt = index.indexOf('onFallback: ({ reason, rotate, credKey'), penalizeAt = index.indexOf('credPool.penalize(credKey, ttlMs);', fbAt);
  A.ok(fbAt > 0 && moveAt > fbAt && moveAt < penalizeAt, 'onFallback moves the account with the adapter: a rotation names its own, a provider fallback is the default sign-in, anything else the one the run started on');
  A.ok(!/cliPayer\.(refresh|noteCall|known|subscriptionNow)\(\s*(true|false)?\s*\)/.test(index.replace('cliPayer.refresh() : Promise.resolve(false)', '')),
    'inside a run no payer call is left that names no account (the quest refresh asks the default sign-in on purpose)');
  for (const [what, needle] of [
    ['the quest refresh', "'commander' : 'background', account: '' });"],
    ['the quest refresh\'s automatic look', "governor.admit('quest-refresh', { providerId: refreshProvider, agentId: 'station', account: '' });"]]) {
    A.ok(index.indexOf(needle) > 0, what + ' names the default sign-in its adapter is built on');
  }
  A.eq((index.match(/configDir: a\.dir/g) || []).length, 1, 'only a run builds an adapter on an extra account (so the quest refresh is on the default sign-in)');
  // every other paid call path names no account, so the governor answers it for every live sign-in (the strictest answer)
  const named = (index.match(/governor\.admit\('[^']+', \{[^}]*\baccount: [^,}\s]+/g) || []).map(s => /^governor\.admit\('([^']+)'/.exec(s)[1] + ' ' + s.replace(/^[\s\S]*\baccount: /, ''));
  A.eq(named.sort(), ['aux cliAccount', "quest-refresh ''", "quest-refresh ''", 'run cliAccount'], 'only a run, its run-end passes and the quest refresh name an account: ' + JSON.stringify(named));

  A.report('cli-payer-accounts');
})().catch(e => { console.error(e); process.exitCode = 1; });
