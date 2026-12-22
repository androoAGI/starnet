'use strict';
// Execute the host handler and stationOneShot against a fake transport. No station boot.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { sidecarTopLevelFunction } = require('./helpers/source.js');
const RefineCall = require('../sidecar/routing/refine-call.js');
const { makeAuxMeter } = require('../sidecar/ledger.js');
const { makeCostEngine } = require('../sidecar/cost.js');
const { makeGenerationReceipt } = require('../sidecar/providers/provider.js');

function fixture() {
  const requests = [], rows = [], checks = [], settlements = [], holds = [], controllers = new Set();
  const roster = new Map([['agent', { name: 'Lead', provider: 'hub', model: 'default' }],
    ['writer', { name: 'Lia', role: 'Writing', provider: 'route', model: 'chosen', system: 'Private orders' }]]);
  const run = { runId: 'r', streamId: 's', agentId: 'writer', lineId: 'l', dockId: 'd' };
  const input = { streamId: 's', sourceRunId: 'r', agentId: 'writer', role: 'user', content: 'Original' };
  const env = { agentRoster: roster, makeCostEngine, makeGenerationReceipt, RefineCall,
    readBody: null, respondJson: null, TurnKinds: require('../frontend/app/turnkinds.js'), _shuttingDown: false, processFaultQuiesced: false,
    LineImprove: { handleImprove: (req, res, d) => d },
    runStore: { latest: () => run }, runView: (name, r) => name === 'improve' && !env.forgotten ? r : null,
    transcriptStore: { view(name, stream, opts) {
      assert.equal(name, 'model-replay'); assert.equal(opts.shape, 'prose');
      assert.deepEqual([stream, opts.run, opts.forAgent, opts.line], ['s', 'r', 'writer', 'l@d']);
      return [input, { ...input, sourceRunId: 'another' }, { ...input, agentId: 'agent' }, { ...input, role: 'tool' }];
    } },
    sampleRunConfigFor(id) {
      const member = roster.get(id);
      const source = member.model ? member : roster.get('agent');
      return { ...source, wireSource: env.fallback ? 'env' : (member.model ? 'agent' : 'station'), ok: !env.disconnected, configured: !env.disconnected, key: 'fake', reasoningEffort: 'medium' };
    },
    getProviderProfile: id => id === 'unknown' ? null : { externalHarness: id === 'external' },
    haltStatus: () => ({ automationHalt: env.stop ? 'full' : 'none' }),
    governor: { admit(kind, o) { checks.push([kind, o.providerId, o.agentId, o.attended]); return env.block ? { gate: 'dollars' } : null; } },
    PromptScrub: { scrubStored: t => String(t || '').replaceAll('secret', '[redacted]') },
    AbortController, setTimeout, clearTimeout, stationOneShots: controllers, crypto: { randomUUID: () => 'id' },
    normalizeProvider: id => id, resolveReasoningEffort: (id, effort) => effort,
    billing: { policyOf: () => ({ managedAdmission: !!env.managed, dollarCaps: true }) },
    MANAGED_PER_RUN_DEFAULT: 2, effectiveCaps: { perRun: 0 },
    credits: { refresh: async () => {}, pendingRefresh: () => null, snapshot: () => ({ balanceUsd: env.balance }),
      beginRun: o => { holds.push(o); return { ok: true, managed: true }; },
      finishRun: o => { settlements.push(o); return { ok: true }; } },
    auxSpend: (kind, provider) => makeAuxMeter({ kind, provider, ledger: { record(row) { rows.push(row); return row; } } }),
    providerForRunConfig: async cfg => {
      if (env.changed) roster.get('writer').model = 'changed';
      return { priceOf: () => env.price || null, outputLimit: () => env.longest || 0, contextLimit: () => env.window || 0, async *stream(req) {
        requests.push({ req, provider: cfg.provider });
        // One piece is one token here, and a limit the request names cuts the reply as a provider would.
        const words = env.words || ['answer'], held = req.max_tokens < words.length;
        for (const delta of held ? words.slice(0, req.max_tokens) : words) yield { type: 'text', delta };
        if (!env.missing) yield { type: 'usage', usage: { cost: 0.03, prompt_tokens: 7, completion_tokens: 2 } };
        if (env.failure) throw new Error('private provider payload');
        if (env.endless) await new Promise((_, no) => req.signal.addEventListener('abort', () => no(req.signal.reason), { once: true }));
        if (env.vanishes) return;
        if (env.cancel) for (const c of controllers) c.abort();
        if (env.tool) yield { type: 'tool_start', name: 'unexpected' };
        yield { type: 'done', finishReason: held ? 'length' : env.finish || 'stop', ...(env.truncated ? { truncated: true } : {}) };
      } };
    }
  };
  const route = vm.runInNewContext(['stationOneShot', 'handleRoutingImprove'].map(sidecarTopLevelFunction).join('\n') + '\nhandleRoutingImprove', env);
  return { requests, rows, checks, settlements, holds, controllers, env, roster, input, run, open: res => route({}, res || new EventEmitter()) };
}
const ask = (d, check=()=>true) => d.call({ agentId: 'writer', system: 'Rules', user: 'secret', tools: [{}], model: 'ignored', provider: 'ignored' }, check);

(async () => {
  process.exitCode = 1;   // until the last line: a reply that never ends would let node exit quietly
  const f = fixture(), d = await f.open();
  assert.equal(d.readRun('r', 'agent'), null);
  assert.equal(d.readRun('other', 'writer'), null);
  assert.equal(d.readRun('r', 'writer'), f.run);
  assert.deepEqual(d.readTurns('s', 'r', 'writer'), [f.input]);
  assert.deepEqual(d.readTurns('another', 'r', 'writer'), []);
  f.env.forgotten = true; assert.deepEqual(d.readTurns('s', 'r', 'writer'), []);
  f.env.forgotten = false; f.run.identityFallback = true; assert.equal(d.readRun('r', 'writer'), null);
  f.run.identityFallback = false;
  assert.deepEqual(d.agentOf('writer'), { id: 'writer', name: 'Lia', role: 'Writing' });
  const { makeTranscriptStore } = require('../sidecar/transcriptstore.js');
  let rowId = 0;
  const store = makeTranscriptStore({ io: { readAll: () => [], append: row => ({ ...row, rowId: ++rowId }) }, clock: { now: () => 1 } });
  f.env.transcriptStore = store;
  for (const line of ['l@d', 'l@different']) {
    store.append({ ...f.input, kind: 'hop', line, content: line + ' input' });
    store.append({ ...f.input, kind: 'hop', line, role: 'assistant', content: line + ' reply' });
  }
  assert.deepEqual(d.readTurns('s', 'r', 'writer').map(r => r.content), ['l@d input', 'l@d reply']);
  const [ok, repeat] = await Promise.all([ask(d), ask(d)]);
  assert.deepEqual(ok, { ok: true, out: 'answer', usd: 0.03, model: 'chosen' });
  assert.equal(repeat.ok, false); assert.equal(f.requests.length, 1);
  assert.ok(f.checks.length && f.checks.every(c => c.join('/') === 'oneshot/route/writer/true'));
  const { req, provider } = f.requests[0];
  assert.equal(provider, 'route'); assert.equal(req.model, 'chosen');
  assert.deepEqual(req.messages, [{ role: 'system', content: 'Rules' }, { role: 'user', content: '[redacted]' }]);
  assert.equal(req.tools, undefined); assert.equal(req.neverReread, true); assert.equal(req.preStreamRetries, 0);
  assert.deepEqual(f.rows.map(r => [r.aux, r.agentId, r.tokens, r.usd]), [['oneshot-improve', 'writer', 9, 0.03]]);
  assert.equal(f.controllers.size, 0);

  for (const flag of ['block', 'stop', 'changed', 'disconnected', 'fallback', 'managed', 'deleted', 'unknown', 'external']) {
    const g = fixture(); g.env[flag] = true;
    if (flag === 'deleted') g.roster.delete('writer');
    if (flag === 'external' || flag === 'unknown') g.roster.get('writer').provider = flag;
    assert.equal((await ask(await g.open())).ok, false, flag);
    assert.equal(g.requests.length, 0, flag); assert.equal(g.controllers.size, 0);
  }
  for (const throws of [false,true]) {
    const deleted = fixture(), host = await deleted.open();
    deleted.env.managed = true; deleted.env.balance = 1.5;
    deleted.env.credits.refresh = async () => { deleted.env.forgotten = true; };
    const check = () => {
      const run = host.readRun('r', 'writer');
      if (!run && throws) throw Error('source forgotten');
      return !!run;
    };
    assert.ok(check());
    const blocked = await ask(host,check);
    assert.equal(blocked.ok,false);assert.match(blocked.error,/removed/);
    assert.equal(deleted.requests.length,0);assert.equal(deleted.holds.length,0);
  }
  const capped = fixture(); capped.env.effectiveCaps.perRun = 0.01; capped.env.price = { in: 10, out: 100 };
  assert.equal((await ask(await capped.open())).ok, false); assert.equal(capped.requests.length, 0);
  // Every reply that was sent for is paid once and settled once, whether it is shown or not.
  const paidOnce = (g, what) => {
    assert.equal(g.requests.length, 1, what); assert.equal(g.rows.length, 1, what); assert.equal(g.controllers.size, 0, what);
    assert.deepEqual(g.holds.map(h => h.capUsd), [1.5], what); assert.deepEqual(g.settlements.map(s => s.usd), [0.03], what);
  };
  const managed = env => { const g = fixture(); Object.assign(g.env, { managed: true, balance: 1.5 }, env); return g; };
  for (const flag of ['cancel', 'tool']) {
    const g = managed({ [flag]: true });
    const result = await ask(await g.open());
    assert.equal(result.ok, false, flag); assert.equal(result.out, undefined, flag);
    paidOnce(g, flag);
  }

  /* HOW LONG A REPLY MAY BE (0.17 review D2). Tests and coaching asked for 2,048 tokens at most, so a longer answer was paid for
     and thrown away with "Try again", which met the same limit. */
  {
    const long = Array.from({ length: 4000 }, (_, i) => 'word' + i + ' ');
    const g = managed({ words: long, longest: 64000, price: { in: 3, out: 15 } });
    const result = await ask(await g.open());
    assert.deepEqual(result, { ok: true, out: long.join(''), usd: 0.03, model: 'chosen' }, 'an answer of 4,000 tokens comes back whole, with nothing said about it');
    assert.equal('max_tokens' in g.requests[0].req, false, 'the model’s own length limit applies, as in a run');
    paidOnce(g, 'long'); assert.deepEqual(g.settlements.map(s => s.reason), ['done']);
  }
  // Under a spending limit the reply may be as long as the money pays for, and never longer.
  const lengthOf = async env => { const g = fixture(); g.env.effectiveCaps.perRun = 0.25; Object.assign(g.env, env); const r = await ask(await g.open()); return [r.ok, g.requests[0]?.req.max_tokens]; };
  const paid = (await lengthOf({ price: { in: 0, out: 100 }, longest: 64000 }))[1];
  assert.equal(paid, 2500, 'a quarter at 100 dollars a million pays for 2,500 tokens');
  assert.deepEqual(await lengthOf({ price: { in: 0, out: 100 }, longest: 2400 }), [true, undefined], 'a model that stops before the money does needs no limit');
  assert.deepEqual(await lengthOf({ price: { in: 0, out: 1 }, window: 200000 }), [true, undefined], 'nor does one whose whole window is paid for');
  assert.deepEqual(await lengthOf({ price: { in: 0, out: 1 } }), [true, undefined], 'nor does one that lists nothing, when the money pays for more than any model writes');
  assert.deepEqual(await lengthOf({ price: { in: 0, out: 10 }, window: 200000 }), [true, 4096], 'a model with no listed limit is asked for a length every model takes');
  assert.deepEqual(await lengthOf({ price: { in: 0, out: 100 } }), [true, 2500], 'and never for more than the money pays for');
  assert.deepEqual(await lengthOf({}), [true, undefined], 'no price: nothing to hold the reply to');
  assert.deepEqual(await lengthOf({ price: { in: 0, out: 200 }, longest: 64000 }), [false, undefined], 'a limit that cannot pay for a short answer sends nothing');

  // A reply that ended early is shown with the reason. It was paid for, and it is settled as it was.
  const early = 'This reply was cut short: ';
  for (const [name, env, words] of [
    ['length', { finish: 'length' }, /it reached its length limit\. Ask for a shorter answer\.$/],
    ['length, marked', { finish: 'length', truncated: true }, /it reached its length limit\. Ask for a shorter answer\.$/],
    ['filter', { finish: 'content_filter' }, /content filter stopped it\.$/],
    ['odd', { finish: 'error' }, /the model stopped before the end\. Try again/],
    ['broken', { truncated: true }, /the model stopped before the end\. Try again/],
    ['vanished', { vanishes: true }, /the model stopped before the end\. Try again/],
    ['failure', { failure: true }, /the model stopped before the end\. Try again/],
    ['spend', { finish: 'length', effectiveCaps: { perRun: 0.3 }, price: { in: 0, out: 100 }, longest: 64000 }, /what your spending limit allows\..*Settings\.$/],
    ['unlisted', { finish: 'length', effectiveCaps: { perRun: 0.3 }, price: { in: 0, out: 10 }, window: 200000 }, /it reached its length limit\./]
  ]) {
    const g = managed(env); if (env.effectiveCaps) g.env.balance = 0.3;
    const result = await ask(await g.open());
    assert.deepEqual([result.ok, result.out, result.usd], [true, 'answer', 0.03], name + ': what came is shown, at its price');
    assert.ok(result.cut.startsWith(early), name + ': ' + result.cut); assert.match(result.cut, words, name);
    assert.doesNotMatch(result.cut, /private provider payload/, name);
    if (env.effectiveCaps) { assert.equal(g.rows.length, 1); assert.equal(g.settlements.length, 1); } else paidOnce(g, name);
    assert.deepEqual(g.settlements.map(s => s.reason), ['error'], name);
  }
  // Nothing was written: it says why, or what it always said.
  for (const [env, words] of [
    [{ finish: 'length' }, /reached its length limit before the answer began\. Ask for a shorter answer, or choose another model for this agent\.$/],
    [{ finish: 'content_filter' }, /content filter stopped the reply before the answer began\.$/],
    [{}, /did not return a complete suggestion\. Try again\.$/], [{ failure: true }, null]
  ]) {
    const g = managed({ words: [' '], ...env }), result = await ask(await g.open());
    assert.equal(result.ok, false); assert.equal(result.out, undefined); if (words) assert.match(result.error, words);
    assert.doesNotMatch(result.error, /private provider payload/); paidOnce(g, 'empty');
  }
  // A reply that never ends is stopped, and shown as far as it came. The page closing or E-STOP still shows nothing.
  {
    const g = managed({ endless: true });
    g.env.RefineCall = { ...RefineCall, complete: (prompt, d) => RefineCall.complete(prompt, { ...d, longestMs: 25 }) };
    const result = await ask(await g.open());
    assert.deepEqual([result.ok, result.out], [true, 'answer']); assert.match(result.cut, /it took longer than 10 minutes\. Ask for a shorter answer\.$/);
    paidOnce(g, 'endless');
    const h = managed({ endless: true }), res = new EventEmitter(); res.destroyed = false;
    const reply = ask(await h.open(res));
    while (!h.requests.length) await new Promise(r => setTimeout(r, 5));
    res.destroyed = true; res.emit('close');
    assert.equal((await reply).ok, false, 'a closed page is told nothing'); paidOnce(h, 'closed');
  }
  const g = fixture(); g.env.missing = true; g.roster.get('writer').model = '';
  assert.equal((await ask(await g.open())).usd, null);
  assert.equal(g.rows[0].usageMissing, true); assert.equal(g.requests[0].req.model, 'default');
  console.log('improve-call: PASS'); process.exitCode = 0;
})().catch(e => { console.error(e); process.exitCode = 1; });
