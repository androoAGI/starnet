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
      return { priceOf: () => env.price || null, async *stream(req) {
        requests.push({ req, provider: cfg.provider });
        yield { type: 'text', delta: 'answer' };
        if (!env.missing) yield { type: 'usage', usage: { cost: 0.03, prompt_tokens: 7, completion_tokens: 2 } };
        if (env.failure) throw new Error('private provider payload');
        if (env.cancel) for (const c of controllers) c.abort();
        if (env.tool) yield { type: 'tool_start', name: 'unexpected' };
        yield { type: 'done', finishReason: env.cut ? 'length' : 'stop' };
      } };
    }
  };
  const route = vm.runInNewContext(['stationOneShot', 'handleRoutingImprove'].map(sidecarTopLevelFunction).join('\n') + '\nhandleRoutingImprove', env);
  return { requests, rows, checks, settlements, holds, controllers, env, roster, input, run, open: () => route({}, new EventEmitter()) };
}
const ask = (d, check=()=>true) => d.call({ agentId: 'writer', system: 'Rules', user: 'secret', tools: [{}], model: 'ignored', provider: 'ignored' }, check);

(async () => {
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
  for (const flag of ['cancel', 'cut', 'tool', 'failure']) {
    const g = fixture(); g.env[flag] = true; g.env.managed = true; g.env.balance = 1.5;
    const result = await ask(await g.open());
    assert.equal(result.ok, false, flag); assert.doesNotMatch(result.error, /private provider payload/);
    assert.equal(g.requests.length, 1); assert.equal(g.rows.length, 1); assert.equal(g.controllers.size, 0);
    assert.deepEqual(g.holds.map(h => h.capUsd), [1.5]); assert.deepEqual(g.settlements.map(s => s.usd), [0.03]);
  }
  const g = fixture(); g.env.missing = true; g.roster.get('writer').model = '';
  assert.equal((await ask(await g.open())).usd, null);
  assert.equal(g.rows[0].usageMissing, true); assert.equal(g.requests[0].req.model, 'default');
  console.log('improve-call: PASS');
})().catch(e => { console.error(e); process.exitCode = 1; });
