'use strict';
const A = require('./_assert.js');
const { selectProvider } = require('../sidecar/providers/factory.js');
const Reg = require('../sidecar/providers/registry.js');
const { makeReplayProvider } = require('../sidecar/providers/replay.js');
if (process.env.PROVIDER_VERIFY_CONTROL) require('../sidecar/providers/provider.js').verifyResponse = new Function('return (' + require('fs').readFileSync(process.env.PROVIDER_VERIFY_CONTROL, 'utf8') + ');')();
const response = (body, status = 200) => new Response(JSON.stringify(body), { status });
async function main() {
  for (const p of Reg.listProviderProfiles({ public: false })) {
    const adapter = selectProvider({ provider: p.id, key: 'fixture-key', token: 'fixture-token', baseUrl: 'http://fixture.invalid/v1', fetch: async () => response({}, 401) });
    A.eq(typeof adapter.verifyCredential, 'function', p.id + ' implements the required verification seam');
  }
  A.eq((await makeReplayProvider().verifyCredential()).credentialVerified, false, 'replay can never verify a remote account');
  for (const id of ['openai', 'anthropic', 'gemini', 'openrouter', 'codex', 'grok', 'kimi', 'perplexity']) {
    let status = 200, calls = 0, last;
    const fetch = async (url, init) => {
      calls++; last = { url, init };
      const body = id === 'openrouter' && url.endsWith('/auth/key') ? { data: { label: 'fixture' } } :
        id === 'codex' ? { models: [{ slug: 'fixture' }] } : id === 'gemini' ? { models: [{ name: 'models/fixture', supportedGenerationMethods: ['generateContent'] }] } : { data: [{ id: 'fixture' }] };
      return response(body, status);
    };
    const adapter = selectProvider({ provider: id, key: 'fixture-key', token: 'fixture-token', baseUrl: 'http://fixture.invalid/v1', fetch });
    const good = await adapter.verifyCredential({ signal: new AbortController().signal });
    A.eq(good.credentialVerified, true, id + ' fresh native authenticated fixture proves the supplied credential');
    A.ok(last.init.signal && last.init.redirect === 'error', id + ' deadline and no redirect on credential check');
    const before = calls;
    status = 401;
    const rejected = await adapter.verifyCredential({});
    A.ok(calls > before && !rejected.credentialVerified && rejected.status === 'rejected' && rejected.httpStatus === 401,
      id + ' later401 cannot use previous verified/catalog state');
    status = 403;
    A.eq((await adapter.verifyCredential({})).status, 'rejected', id + '403 retained');
    status = 529;
    A.eq((await adapter.verifyCredential({})).status, 'unavailable', id + 'server failure is not a credential rejection');
  }
  const fallback = selectProvider({ provider: 'perplexity', key: 'bad', fetch: async () => response({}, 401) });
  const models = await fallback.listModels();
  A.ok(models.length && models.every(m => m.fallback), 'static compatible roster declares fallback on every row');
  A.eq((await fallback.verifyCredential()).credentialVerified, false, 'static roster cannot approve garbage key');
  const staticRequests = [];
  const staticOnly = selectProvider({ provider: 'perplexity', key: 'fixture-key', fetch: async (url, init) => {
    if (url.endsWith('/models')) return response({}, 404);
    const body = JSON.parse(init.body); staticRequests.push(body);
    return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n', { status: 200 });
  } });
  A.eq((await staticOnly.verifyCredential({ model: 'sonar-deep-research' })).credentialVerified, true, 'a profile without model-list route proves auth on the inference wire');
  A.ok(staticRequests.length === 1 && staticRequests[0].model === 'sonar' && staticRequests[0].max_tokens === 8, 'static profile verification uses its smallest declared model and tiny output cap');
  const oldAgent = process.env.STARNET_PERPLEXITY_AGENT;
  try {
    process.env.STARNET_PERPLEXITY_AGENT = '1';
    const sent = [];
    let events = [{ type: 'response.output_text.delta', delta: 'OK' }, { type: 'response.completed',
      response: { status: 'completed', usage: { input_tokens: 12, output_tokens: 1, cost: { currency: 'USD', total_cost: 0.007 } } } }];
    const agent = selectProvider({ provider: 'perplexity', key: 'fixture-key', fetch: async (url, init) => {
      if (url.endsWith('/models')) return response({}, 404);
      sent.push({ url, body: JSON.parse(init.body) });
      return new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join('') + 'data: [DONE]\n\n');
    } });
    A.eq((await agent.verifyCredential()).credentialVerified, true, 'Responses verifies via the native answer');
    A.eq(sent[0].url, 'https://api.perplexity.ai/v1/responses', 'Agent endpoint');
    A.ok(sent[0].body.max_output_tokens === 8 && !sent[0].body.tools && sent[0].body.model === 'perplexity/sonar',
      'tiny credential check does not request search');
    async function turn(model) {
      const out = [];
      for await (const ev of agent.stream({ model, messages: [{ role: 'user', content: 'hello' }] })) out.push(ev);
      return out;
    }
    for (const [model, effort] of [['sonar', 'fast'], ['sonar-pro', 'fast'], ['sonar-reasoning-pro', 'low'], ['sonar-deep-research', 'high']]) {
      const out = await turn(model);
      const req = sent.at(-1).body;
      A.ok(req.effort === effort && req.stream && req.input.at(-1).content === 'hello' && !req.model && !req.messages && !req.reasoning_effort,
        'mapped Agent request for ' + model);
      A.eq(out.filter(e => e.type === 'text').map(e => e.delta).join(''), 'OK', 'one answer');
      A.eq(out.find(e => e.type === 'usage')?.usage.cost, 0.007, 'provider total cost retained');
      A.eq(out.at(-1).finishReason, 'stop', 'completed response finishes once');
    }
    events = [events[0]];
    A.eq((await turn('sonar')).at(-1).truncated, true, 'sentinel without response.completed is incomplete');
    A.eq((await agent.verifyCredential()).credentialVerified, false, 'partial text cannot verify an Agent connection');
    events = [{ type: 'response.completed', response: { status: 'completed', output: [{ type: 'message', role: 'assistant',
      content: [{ type: 'output_text', text: 'final answer' }] }] } }];
    A.eq((await turn('sonar')).find(e => e.type === 'text')?.delta, 'final answer', 'terminal-only answer is preserved');
    events = [{ type: 'response.incomplete', response: { incomplete_details: { reason: 'max_output_tokens' } } }];
    A.eq((await turn('sonar')).at(-1).finishReason, 'length', 'a budget stop never reads as a complete answer');
    events = [{ type: 'response.failed', response: { error: { message: 'fixture failed' } } }];
    A.eq((await agent.verifyCredential()).credentialVerified, false, 'failed stream cannot prove a credential');
  } finally {
    if (oldAgent === undefined) delete process.env.STARNET_PERPLEXITY_AGENT;
    else process.env.STARNET_PERPLEXITY_AGENT = oldAgent;
  }
  for (const status of [401, 403]) {
    const retired = selectProvider({ provider: 'perplexity', key: 'fixture-only', fetch: async url => url.endsWith('/models')
      ? response({}, 404) : response({ error: { code: 'chat_completions_not_available' } }, status) });
    const proof = await retired.verifyCredential();
    A.eq(proof.status, status === 401 ? 'rejected' : 'unavailable', 'only an explicit 403 migration is a route refusal');
    A.eq(proof.httpStatus, status, 'original HTTP status retained');
    A.eq(proof.credentialVerified, false, 'a refused call never verifies');
  }
  const empty = selectProvider({ provider: 'openai', key: 'k', fetch: async () => response({ data: [] }) });
  A.eq((await empty.verifyCredential()).credentialVerified, false, 'empty200 is not proof');
  const offline = selectProvider({ provider: 'gemini', key: 'k', fetch: async () => { throw new Error('fixture offline'); } });
  A.eq((await offline.verifyCredential()).status, 'unreachable', 'network failure remains separate');
  for (const message of ['Key limit exceeded (total limit). Manage it using the key settings', 'Country, region, or territory not supported']) {
    const limited = selectProvider({ provider: 'openrouter', key: 'valid-fixture-key', fetch: async () => response({ error: { message } }, 403) });
    A.eq((await limited.verifyCredential()).status, 'unavailable', '403 billing/region refusal never poisons a valid credential: ' + message);
  }
  let inferred = 0;
  const custom = selectProvider({ provider: 'custom', key: 'bad', baseUrl: 'http://fixture.invalid/v1', fetch: async url => {
    if (url.endsWith('/models')) return response({ data: [{ id: 'fixture' }] });
    inferred++; return response({ error: { message: 'bad key' } }, 401);
  } });
  const check = await custom.verifyCredential({ signal: new AbortController().signal });
  A.ok(inferred === 1 && check.status === 'rejected', 'public custom catalog must prove its keyed inference wire');
  /* A MODEL THAT THINKS FIRST (0.17.0 review, D9). The check allowed 8 tokens, a thinking model spent them before its first
     word, and a working connection could not be saved. The first of its thinking proves the connection as well as a word does. */
  {
    const chunk = (delta, fin) => 'data: ' + JSON.stringify({ choices: [{ index: 0, delta, ...(fin ? { finish_reason: fin } : {}) }] }) + '\n\n';
    const END = 'data: [DONE]\n\n';
    // answer(cap) -> the stream's pieces; a trailing null keeps the stream open for good, as a model still thinking does
    const checkOn = async answer => {
      const seen = { cap: 0, asked: 0, closed: false }, enc = new TextEncoder();
      const p = selectProvider({ provider: 'custom', key: 'fixture-key', baseUrl: 'http://fixture.invalid/v1', fetch: async (url, init) => {
        if (url.endsWith('/models')) return response({ data: [{ id: 'some-thinking-model' }] });
        const body = JSON.parse(init.body); seen.asked++; seen.cap = body.max_tokens || body.max_completion_tokens || Infinity;
        const parts = answer(seen.cap).slice();
        return new Response(new ReadableStream({
          pull(c) { if (!parts.length) return c.close(); const next = parts.shift(); if (next == null) return new Promise(() => {}); c.enqueue(enc.encode(next)); },
          cancel() { seen.closed = true; }
        }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      } });
      const deadline = new AbortController(), timer = setTimeout(() => deadline.abort(), 4000);
      const r = await p.verifyCredential({ signal: deadline.signal });
      clearTimeout(timer);
      return Object.assign(seen, { verified: r.credentialVerified, ok: r.ok, status: r.status, late: deadline.signal.aborted, error: r.error });
    };
    for (const [field, delta] of [['reasoning_content', { reasoning_content: 'The user wants' }], ['reasoning', { reasoning: 'The user wants' }],
      ['reasoning_details', { reasoning_details: [{ type: 'reasoning.text', text: 'The user wants' }] }]]) {
      const r = await checkOn(() => [chunk({ role: 'assistant', ...delta }), null]);
      A.eq([r.ok, r.verified, r.status], [true, true, 'verified'], 'a model still thinking (' + field + ') proves the connection: ' + (r.error || 'ok'));
      A.ok(!r.late && r.closed && r.asked === 1, 'on its first thought (' + field + '): the check stops there and closes the request');
    }
    // the way the review saw it fail: the thinking runs out of the allowance and the reply ends with no word in it
    let r = await checkOn(() => [chunk({ role: 'assistant', reasoning_content: 'The user wants me' }), chunk({}, 'length'), END]);
    A.eq(r.verified, true, 'thinking that ran out of the allowance still proves it');
    // a model that thinks without showing it: its answer comes after some thinking nobody sees
    const hidden = need => cap => cap >= need ? [chunk({ role: 'assistant', content: 'OK' }), chunk({}, 'stop'), END] : [chunk({ role: 'assistant' }), chunk({}, 'length'), END];
    r = await checkOn(hidden(200));
    A.eq(r.verified, true, 'a model that thinks unseen has room to reach its answer (it was allowed ' + r.cap + ')');
    A.ok(r.cap >= 200 && r.cap <= 1024, 'and the check stays small: ' + r.cap + ' tokens at most');
    r = await checkOn(hidden(1e6));
    A.eq(r.verified, true, 'and one that never gets there proves the connection by running out');
    r = await checkOn(() => [chunk({ role: 'assistant', content: 'OK' }) + 'data: ' + JSON.stringify({ error: { message: 'late trouble' } }) + '\n\n', END]);
    A.eq(r.verified, true, 'trouble right after the first word does not undo the proof');
    // what proves nothing still proves nothing
    for (const [what, parts] of [['a reply that says nothing at all', [END]], ['a stream cut before any word', [chunk({ role: 'assistant' })]],
      ['a filtered reply', [chunk({ role: 'assistant' }), chunk({}, 'content_filter'), END]], ['a reply that ends in an error', [chunk({ role: 'assistant' }), chunk({}, 'error'), END]]]) {
      r = await checkOn(() => parts);
      A.eq([r.ok, r.verified], [false, false], what + ' does not verify a connection');
    }
  }
  const local = selectProvider({ provider: 'custom', baseUrl: 'http://fixture.invalid/v1', fetch: async () => response({ data: [{ id: 'fixture' }] }) });
  const health = await local.verifyCredential();
  A.ok(health.ok && health.reachable && !health.credentialVerified, 'keyless endpoint health does not invent a credential');
  let activated = 0;
  const lazy = selectProvider({ provider: 'codex', tokenProvider: async () => { activated++; return 'fixture-token'; }, fetch: async () => response({ models: [{ slug: 'fixture' }] }) });
  A.eq((await lazy.verifyCredential()).credentialVerified, true, 'lazy OAuth verifier uses the activated token adapter');
  A.eq(activated, 1, 'verification activates token once');
  A.report('provider verification: local fixtures only, no real account claim');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
