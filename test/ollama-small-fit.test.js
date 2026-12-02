/* node test/ollama-small-fit.test.js — the facts and the window behind the small-model fit (0.15.5 fix plan 2.9), without a
   sidecar: what /api/show states (weights, a Modelfile num_ctx), which model gets the lean request, the user's own window as a
   ceiling the adapter never asks past, the pre-dispatch fit check and its words. The request a sidecar actually sends is
   test/ollama-small-fit.e2e.test.js. */
'use strict';
const A = require('./_assert.js');
const N = require('../sidecar/providers/ollama-native.js');
const { makeOpenAICompatibleProvider } = require('../sidecar/providers/openai-compatible.js');

async function collect(provider, req) { const out = []; for await (const e of provider.stream(req)) out.push(e); return out; }
const ndjson = rows => new Response(rows.map(r => JSON.stringify(r)).join('\n') + '\n', { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } });
const TOOLS = [{ type: 'function', function: { name: 'fs_write', description: 'write', parameters: { type: 'object', properties: { path: { type: 'string' } } } } }];
const SMALL = { details: { parameter_size: '4.0B' }, model_info: { 'general.parameter_count': 4022468096, 'qwen3.context_length': 262144 }, capabilities: ['completion', 'tools'] };
const BIG = { details: { parameter_size: '70.6B' }, model_info: { 'general.parameter_count': 70553706496, 'llama.context_length': 131072 }, capabilities: ['completion', 'tools'] };
const UNSTATED = { model_info: { 'qwen3.context_length': 131072 }, capabilities: ['completion', 'tools'] };
const withCtx = (show, n) => Object.assign({}, show, { parameters: 'num_ctx                        ' + n + '\nstop                           "<|im_end|>"' });

// a fake Ollama: /api/show per model, /api/ps as given, /api/chat recorded
function fakeOllama(shows, ps) {
  const chats = [], shown = [];
  const fetch = async (url, init) => {
    const u = String(url);
    if (u.endsWith('/api/show')) { const id = JSON.parse(init.body).model; shown.push(id); return shows[id] ? new Response(JSON.stringify(shows[id]), { status: 200 }) : new Response('{"error":"not found"}', { status: 404 }); }
    if (u.endsWith('/api/ps')) return new Response(JSON.stringify(ps ? ps() : { models: [] }), { status: 200 });
    if (u.endsWith('/api/chat')) { chats.push(JSON.parse(init.body)); return ndjson([{ message: { role: 'assistant', content: 'ok' }, done: true, done_reason: 'stop', prompt_eval_count: 5, eval_count: 1 }]); }
    return new Response('{"data":[]}', { status: 200 });
  };
  return { fetch, chats, shown };
}

module.exports = (async () => {
  // ---- what /api/show states ----
  {
    const f = N.showFacts(withCtx(SMALL, 8192));
    A.eq(f.parameterCount, 4022468096, 'the exact weight count is read from general.parameter_count');
    A.eq(f.configuredCtx, 8192, 'a Modelfile num_ctx is read from `parameters`');
    A.eq(N.showFacts({ details: { parameter_size: '8.2B' } }).parameterCount, 8.2e9, 'else details.parameter_size ("8.2B")');
    A.eq(N.showFacts({ details: { parameter_size: '270M' } }).parameterCount, 2.7e8, '("270M")');
    A.eq(N.showFacts({ model_info: { 'llama.context_length': 131072 }, capabilities: ['completion', 'tools'] }),
      { contextLength: 131072, supportsTools: true, supportsReasoning: null }, 'a server that states neither gives exactly the facts it gave before');
    A.eq(N.showFacts({ parameters: 'stop "<|im_end|>"\ntemperature 0.7' }).configuredCtx, undefined, 'no num_ctx line = no user window');
  }
  // ---- who gets the lean request: a fact, never a name ----
  {
    const small = N.fitOf(N.showFacts(SMALL), {});
    A.eq([small.lean, small.why], [true, 'small'], 'a model Ollama says has 4B weights is lean');
    A.eq(N.fitOf(N.showFacts({ details: { parameter_size: '8.2B' } }), {}).lean, true, 'qwen3:8b (8.2B) is lean');
    A.eq(N.fitOf(N.showFacts({ details: { parameter_size: '9.2B' } }), {}).lean, false, 'gemma2:9b (9.2B) is not');
    A.eq(N.fitOf(N.showFacts(BIG), {}).lean, false, 'a 70B is not lean');
    A.eq(N.fitOf(N.showFacts(UNSTATED), {}).lean, false, 'an unstated size is not lean');
    A.eq(N.fitOf(null, {}).lean, false, 'no facts at all is not lean');
    const spilled = N.fitOf(N.showFacts(UNSTATED), { spilled: true });
    A.eq([spilled.lean, spilled.why], [true, 'spill'], 'an unstated-size model this process saw spilling to the CPU is lean');
    A.eq(N.fitOf(N.showFacts(BIG), { spilled: true }).why, 'spill', '...and so is a big one that spilled');
    A.eq(N.fitOf(N.showFacts('qwen3:4b'), {}).lean, false, 'a model NAME is never read (a string is no facts)');
  }
  // ---- the window: the user's own is a ceiling, a pin wins ----
  {
    A.eq(N.fitOf(N.showFacts(withCtx(BIG, 8192)), {}).window, 8192, 'a Modelfile num_ctx 8192 is the window');
    A.eq(N.fitOf(N.showFacts(withCtx(BIG, 8192)), {}).userSource, 'modelfile', '...and says where it came from');
    A.eq(N.fitOf(N.showFacts(BIG), { hostCtx: 16384 }).window, 16384, 'OLLAMA_CONTEXT_LENGTH is the window when the model sets none');
    A.eq(N.fitOf(N.showFacts(withCtx(BIG, 8192)), { hostCtx: 16384 }).window, 8192, 'the model\'s own num_ctx outranks the server default');
    A.eq(N.fitOf(N.showFacts(withCtx(BIG, 131072)), {}).window, N.DEFAULT_MAX_CTX, 'a larger user window never raises StarNet\'s ceiling');
    A.eq(N.fitOf(N.showFacts(withCtx(BIG, 8192)), { pinned: 65536 }).window, 65536, 'an intentional pin (SKYNET_OLLAMA_NUM_CTX) still wins outright');
    A.eq(N.fitOf(N.showFacts(BIG), {}).window, N.DEFAULT_MAX_CTX, 'no user window: the ceiling as it was');
    A.eq(N.effectiveCeiling(65536, 0), 65536, 'effectiveCeiling with no user window is the ceiling');
    A.eq(N.effectiveCeiling(65536, 12000), 12000, '...and under one, that window');
  }
  // ---- the pre-dispatch fit check ----
  {
    const body = { messages: [{ role: 'system', content: 'x'.repeat(47000) }, { role: 'user', content: 'Hi' }], tools: TOOLS };
    const v = N.fitVerdict(body, 8192);
    A.ok(v && v.window === 8192 && v.promptTokens > 9000, 'a ~10K-token prompt (counted at 4.7 chars) does not fit 8K: ' + JSON.stringify(v));
    A.eq(N.fitVerdict(body, 16384), null, 'it fits 16K');
    A.eq(N.fitVerdict({ messages: [{ role: 'user', content: 'x'.repeat(4.7 * 7000) }] }, 8192), null, 'a prompt that leaves 1K for the reply is sent');
    A.ok(N.fitVerdict({ messages: [{ role: 'user', content: 'x'.repeat(4.7 * 7300) }] }, 8192), '...one that leaves less is not');
    const words = N.fitRefusal('qwen3.5:4b', v, N.fitOf(N.showFacts(withCtx(SMALL, 8192)), {}));
    for (const w of ['qwen3.5:4b', '8192 tokens', 'num_ctx set on the model itself', 'about ~10K tokens', 'lean request', 'was not sent',
      'raise the model\'s context', 'OLLAMA_CONTEXT_LENGTH', 'bigger GPU']) A.ok(words.indexOf(w) >= 0, 'the refusal says "' + w + '": ' + words);
    A.ok(N.fitRefusal('m', v, N.fitOf(N.showFacts(BIG), { hostCtx: 8192 })).indexOf('OLLAMA_CONTEXT_LENGTH set for Ollama on this computer') >= 0, 'a host window is named as such');
    A.eq(N.estimateTokens(body), Math.ceil((JSON.stringify(N.toNativeMessages(body.messages)).length + JSON.stringify(TOOLS).length) / 4), 'sizing still counts at chars/4 (unchanged)');
  }

  // ---- the adapter: localFit, the ceiling on the wire, spills remembered ----
  {
    const o = fakeOllama({ 'small:4b': SMALL, 'big:70b': BIG, 'mystery': UNSTATED, 'tight:70b': withCtx(BIG, 8192) });
    const p = makeOpenAICompatibleProvider({ fetch: o.fetch, baseUrl: 'http://127.0.0.1:11434/v1', nativeOllama: true, maxTokens: 4096 });
    const small = await p.localFit('small:4b');
    A.eq([small.lean, small.why, small.known, small.pinned], [true, 'small', true, 0], 'localFit reads the facts: a 4B model is lean');
    A.eq((await p.localFit('big:70b')).lean, false, 'a 70B is not');
    A.eq((await p.localFit('mystery')).lean, false, 'an unstated size is not');
    const before = o.shown.length;
    await collect(p, { model: 'small:4b', messages: [{ role: 'user', content: 'hello' }] });
    A.eq(o.shown.length, before, 'the request reuses the /api/show localFit read (no extra request)');
    // a big task under a Modelfile 8K window: the wire never asks past it
    await collect(p, { model: 'tight:70b', messages: [{ role: 'user', content: 'x'.repeat(100000) }], tools: TOOLS });
    A.eq(o.chats.at(-1).options.num_ctx, 8192, 'a request that would take 32K asks the user\'s 8K instead');
    A.eq(p.contextLimit('tight:70b'), 8192, 'and the run is sized (compaction, output budgets) by that window');
    await collect(p, { model: 'big:70b', messages: [{ role: 'user', content: 'x'.repeat(100000) }], tools: TOOLS });
    A.eq(o.chats.at(-1).options.num_ctx, 32768, 'a 70B with no window of its own is sized exactly as before');
    A.eq(p.contextLimit('big:70b'), N.DEFAULT_MAX_CTX, '...and its window is the ceiling as before');
    // a hosted /v1 route is never asked
    const hosted = makeOpenAICompatibleProvider({ fetch: async () => { throw new Error('no request expected'); }, baseUrl: 'https://api.example.test/v1' });
    A.eq(await hosted.localFit('gpt-x'), null, 'a hosted route has no local fit (and makes no request)');
  }
  {
    // a pin still wins over the user's window
    const o = fakeOllama({ 'tight:70b': withCtx(BIG, 8192) });
    const p = makeOpenAICompatibleProvider({ fetch: o.fetch, baseUrl: 'http://127.0.0.1:11434/v1', nativeOllama: true, maxTokens: 4096, numCtx: 65536 });
    await collect(p, { model: 'tight:70b', messages: [{ role: 'user', content: 'x'.repeat(100000) }], tools: TOOLS });
    A.eq(o.chats.at(-1).options.num_ctx, 65536, 'SKYNET_OLLAMA_NUM_CTX=65536 is still sent as asked');
    A.eq((await p.localFit('tight:70b')).pinned, 65536, 'and localFit says the window is pinned (no pre-dispatch refusal)');
  }
  {
    // OLLAMA_CONTEXT_LENGTH (opts.hostCtx): a ceiling for a server on this computer only
    const local = fakeOllama({ 'big:70b': BIG });
    await collect(makeOpenAICompatibleProvider({ fetch: local.fetch, baseUrl: 'http://127.0.0.1:11434/v1', nativeOllama: true, maxTokens: 4096, hostCtx: 16384 }),
      { model: 'big:70b', messages: [{ role: 'user', content: 'x'.repeat(100000) }], tools: TOOLS });
    A.eq(local.chats.at(-1).options.num_ctx, 16384, 'OLLAMA_CONTEXT_LENGTH=16384 caps a local server\'s window');
    const lan = fakeOllama({ 'big:70b': BIG });
    await collect(makeOpenAICompatibleProvider({ fetch: lan.fetch, baseUrl: 'http://gpu-box.lan:11434/v1', nativeOllama: true, maxTokens: 4096, hostCtx: 16384 }),
      { model: 'big:70b', messages: [{ role: 'user', content: 'x'.repeat(100000) }], tools: TOOLS });
    A.eq(lan.chats.at(-1).options.num_ctx, 32768, 'a remote server\'s environment is not ours to read: no cap there');
  }
  {
    // a spill /api/ps shows is remembered for this process: the model's next run is lean
    const M = 'spiller:latest';
    const o = fakeOllama({ [M]: UNSTATED }, () => ({ models: [{ name: M, model: M, size: 9e9, size_vram: 4e9, context_length: 65536 }] }));
    const p = makeOpenAICompatibleProvider({ fetch: o.fetch, baseUrl: 'http://spill.test:11434/v1', nativeOllama: true, maxTokens: 4096 });
    A.eq((await p.localFit(M)).lean, false, 'not lean before any spill was seen');
    await collect(p, { model: M, messages: [{ role: 'user', content: 'x'.repeat(40000) }], tools: TOOLS });
    const after = await makeOpenAICompatibleProvider({ fetch: o.fetch, baseUrl: 'http://spill.test:11434/v1', nativeOllama: true }).localFit(M);
    A.eq([after.lean, after.why], [true, 'spill'], 'after /api/ps listed it half on the CPU, its next run (a fresh adapter) is lean');
  }
  A.report('ollama small fit');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
