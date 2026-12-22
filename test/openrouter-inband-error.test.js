/* node test/openrouter-inband-error.test.js — an OpenRouter error keeps WHO answered and WHY (sweep/providers 2026-10-20).

   OpenRouter opens its stream with HTTP 200 (": OPENROUTER PROCESSING" keep-alives) before the upstream answers, so
   an upstream failure after that arrives IN-BAND: `data: {"error":{"code":429,"message":"Provider returned error",
   "metadata":{"raw":"…"}}}`. The adapter threw `new Error(error.message)` marked ownMessage — so the numeric code was
   never read as a status and metadata.raw (the upstream's actual words) was dropped. Live on the sweep rig: an in-band
   401 "User not found." classified `unknown`, was retried 7 times over ~106 s, and the Commander read "Something went
   wrong on that turn — try again." The pre-stream path dropped metadata.raw the same way ("openrouter http 403 —
   Provider returned error"), hiding e.g. an upstream region refusal.

   Pinned: an in-band numeric code becomes the error's status and the adapter's own "openrouter http <code>" sentence
   (what classifyApiError and the browser's friendlyerror both route on); metadata.raw rides in the message on both
   paths, bounded; a string code ("server_error") keeps today's behaviour. Injected fetch only — no network. */
'use strict';
const A = require('./_assert.js');
const { classifyApiError } = require('../sidecar/providers/errorClass.js');
const { makeOpenRouterProvider } = require('../sidecar/providers/openrouter.js');

const sseFetch = (chunks, calls) => async (url, init) => {
  if (!init || !init.body) return new Response('{"data":[]}', { status: 200 });
  calls.push('sse');
  return new Response(chunks.map(c => 'data: ' + JSON.stringify(c)).join('\n\n') + '\n\n', { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
};
const jsonFetch = (status, body, calls) => async (url, init) => {
  if (!init || !init.body) return new Response('{"data":[]}', { status: 200 });
  calls.push(status);
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
};
async function thrown(p, req) {
  try { for await (const _ of p.stream(req)) { /* drain */ } } catch (e) { return e; }
  return null;
}
const REQ = { model: 'vendor/model', messages: [{ role: 'user', content: 'hi' }], preStreamRetries: 0 };
const mk = fetch => makeOpenRouterProvider({ key: 'sk-or-v1-x', baseUrl: 'https://or.test/api/v1', fetch });

(async () => {
  // ---- in-band numeric 401: auth, not an unknown blip retried for ~100 s ----
  {
    const err = await thrown(mk(sseFetch([{ id: 'g', error: { code: 401, message: 'User not found.' }, choices: [{ index: 0, delta: { content: '' }, finish_reason: 'error' }] }], [])), REQ);
    A.ok(err, 'in-band 401 throws');
    A.eq(err && err.status, 401, 'in-band 401: the numeric code is the error status');
    const cls = classifyApiError(err, { model: REQ.model });
    A.eq(cls.reason, 'auth', 'in-band 401 classifies as auth (got ' + cls.reason + ')');
    A.eq(cls.retryable, false, 'in-band 401 is not retried');
    A.ok(/^openrouter http 401\b/.test(cls.message) && /User not found\./.test(cls.message), 'in-band 401 message carries the adapter label + the provider words (' + cls.message + ')');
  }
  // ---- in-band 429 wrapper: rate_limit, and the upstream's own words survive ----
  {
    const err = await thrown(mk(sseFetch([{ id: 'g', error: { code: 429, message: 'Provider returned error', metadata: { raw: 'Rate limit reached for requests', provider_name: 'Together' } } }], [])), REQ);
    const cls = classifyApiError(err, { model: REQ.model });
    A.eq(cls.reason, 'rate_limit', 'in-band 429 classifies as rate_limit (got ' + cls.reason + ')');
    A.ok(/Rate limit reached for requests/.test(cls.message), 'in-band 429: metadata.raw is kept in the message (' + cls.message + ')');
  }
  // ---- in-band string code: unchanged shape (no invented status), raw appended when present ----
  {
    const err = await thrown(mk(sseFetch([{ id: 'g', error: { code: 'server_error', message: 'Provider disconnected unexpectedly' } }], [])), REQ);
    A.ok(err && !err.status, 'in-band string code invents no HTTP status');
    A.ok(/Provider disconnected unexpectedly/.test(String(err && err.message)), 'in-band string code keeps its message');
  }
  // ---- pre-stream: metadata.raw rides in the message, bounded ----
  {
    const calls = [];
    const raw = '{"error":{"code":"unsupported_country_region_territory","message":"Country, region, or territory not supported"}}';
    const err = await thrown(mk(jsonFetch(403, { error: { message: 'Provider returned error', code: 403, metadata: { raw, provider_name: 'OpenAI' } } }, calls)), REQ);
    A.ok(/^openrouter http 403 — Provider returned error/.test(String(err && err.message)), 'pre-stream: the adapter sentence is unchanged at its head');
    A.ok(/unsupported_country_region_territory/.test(String(err && err.message)), 'pre-stream: metadata.raw reaches the message (' + (err && err.message) + ')');
    const big = await thrown(mk(jsonFetch(502, { error: { message: 'Provider returned error', code: 502, metadata: { raw: 'x'.repeat(5000) } } }, [])), REQ);
    A.ok(String(big && big.message).length < 700, 'pre-stream: a huge metadata.raw is bounded (' + String(big && big.message).length + ' chars)');
    // a plain pre-stream 401 keeps its exact sentence
    const plain = await thrown(mk(jsonFetch(401, { error: { message: 'User not found.', code: 401 } }, [])), REQ);
    A.eq(String(plain && plain.message), 'openrouter http 401 — User not found.', 'pre-stream 401 sentence unchanged');
  }
  // 64dbe836: HTTP 200 with no error envelope. The explicit finish is enough, even after partial output.
  // A reply that comes back malformed is asked for ONCE more, then a fallback model has its turn, then the run stops with
  // the provider's reason (0.17 review D7: the first one ended the job, and a fallback was never tried). Nothing in it runs.
  const { runAgentLoop } = require('../sidecar/loop.js');
  const { makeCostEngine } = require('../sidecar/cost.js');
  const { makeOpenAICompatibleProvider } = require('../sidecar/providers/openai-compatible.js');
  const { friendlyError } = require('../frontend/app/friendlyerror.js');
  const call = id => [{ index: 0, id, type: 'function', function: { name: 'note', arguments: '{}' } }];
  const spent = (i, o) => ({ choices: [], usage: { prompt_tokens: i, completion_tokens: o } });
  const BAD = [{ choices: [{ delta: { content: '' }, finish_reason: 'error', native_finish_reason: 'MALFORMED_FUNCTION_CALL' }] }, spent(9, 2)];
  const BAD_PARTIAL = [{ choices: [{ delta: { content: 'Started', tool_calls: call('bad') }, finish_reason: 'error', native_finish_reason: 'MALFORMED_FUNCTION_CALL' }] }, spent(9, 2)];
  const CALLS = [{ choices: [{ delta: { tool_calls: call('good') }, finish_reason: 'tool_calls' }] }, spent(5, 1)];
  const GOOD = [{ choices: [{ delta: { content: 'Report finished.' }, finish_reason: 'stop' }] }, spent(7, 3)];
  const tools = [{ type: 'function', function: { name: 'note', description: 'n', parameters: { type: 'object', properties: {} } } }];
  // replies: what the model sends, one per call (the last repeats). backup: what a second model sends, when one is set.
  const job = async (adapter, replies, backup, more) => {
    const asked = [], events = [], ran = [];
    const provider = adapter({ key: 'test', baseUrl: 'https://or.test/v1', fetch: async (url, init) => {
      if (!init || !init.body) return new Response('{"data":[]}', { status: 200 });
      const model = JSON.parse(init.body).model;
      asked.push(model);
      return sseFetch(model === 'backup/model' ? backup : replies[Math.min(asked.length, replies.length) - 1], [])(url, init);
    } });
    const result = await runAgentLoop(Object.assign({ provider, model: REQ.model, messages: REQ.messages.slice(), agentId: 'a', runId: 'r', tools,
      cost: makeCostEngine({ priceOf: () => ({ in: 1, out: 2 }) }), signal: new AbortController().signal, fallbacks: backup ? [{ provider, model: 'backup/model' }] : [],
      emit: (name, payload) => events.push({ name, payload }), dispatch: async c => { ran.push(c.id); return { content: 'ok', isError: false }; }, sleep: async () => {} }, more));
    const of = name => events.filter(e => e.name === name).map(e => e.payload);
    return { result, asked, ran, of, errors: of('agent.run.error'), booked: of('agent.cost').map(c => [c.model, c.tokensIn, c.tokensOut]), last: String(result.messages[result.messages.length - 1].content) };
  };
  const M = REQ.model;
  for (const adapter of [makeOpenRouterProvider, makeOpenAICompatibleProvider]) {
    for (const bad of [BAD, BAD_PARTIAL]) {
      const w = bad === BAD ? 'malformed, empty: ' : 'malformed, half said: ';
      const once = await job(adapter, [CALLS, bad, GOOD]);
      A.eq([once.result.reason, once.asked.length, once.last, once.errors.length], ['done', 3, 'Report finished.', 0], w + 'asked for again, and the job finishes');
      A.eq(once.ran, ['good'], w + 'no call in it runs, and the step before it does not run again');
      A.eq(once.booked, [[M, 5, 1], [M, 9, 2], [M, 7, 3]], w + 'both tries are booked');
      A.eq(once.of('provider.retry').map(r => [r.reason, r.attempt, r.maxAttempts]), [['malformed_reply', 1, 1]], w + 'the wait line says why');
      A.ok(!once.of('iteration.refunded').length, w + 'no empty refund');

      const twice = await job(adapter, [bad]);
      A.eq([twice.result.reason, twice.asked.length, twice.ran.length, twice.errors.length], ['error', 2, 0, 1], w + 'twice in a row stops the run, and nothing ran');
      A.ok(!twice.errors[0].transient && /^The provider stopped this reply with an error \(MALFORMED_FUNCTION_CALL\)\. Try/.test(friendlyError(twice.errors[0]).userMessage), w + 'the user sees the provider reason');
      A.eq(twice.booked, [[M, 9, 2], [M, 9, 2]], w + 'both tries are booked then too');
      if (bad === BAD_PARTIAL) A.ok(/Started/.test(twice.last) && /interrupted/.test(twice.last), 'a partial reply is marked interrupted');

      const saved = await job(adapter, [bad], GOOD);
      A.eq([saved.result.reason, saved.asked, saved.last, saved.errors.length], ['done', [M, M, 'backup/model'], 'Report finished.', 0], w + 'twice in a row, then the fallback model answers');
      A.eq(saved.booked, [[M, 9, 2], [M, 9, 2], ['backup/model', 7, 3]], w + 'all three are booked, each on its own model');
      A.eq(saved.of('provider.fallback').map(f => [f.fromModel, f.toModel, f.rotate]), [[M, 'backup/model', false]], w + 'and the switch is said, with no key blamed');
      const all = await job(adapter, [bad], bad);
      A.eq([all.result.reason, all.asked, all.errors.length], ['error', [M, M, 'backup/model'], 1], w + 'a fallback that is malformed too ends it');
    }
    const ac = new AbortController();
    const stopped = await job(adapter, [BAD], null, { signal: ac.signal, sleep: async () => { ac.abort(); } });
    A.eq([stopped.result.reason, stopped.asked.length, stopped.errors.length], ['cancelled', 1, 0], 'stopped before the second try: cancelled, not an error');
  }
  const { chatFinishEvent } = require('../sidecar/providers/provider.js');
  A.ok(!chatFinishEvent({ finish_reason: 'vendor_stop' }).finishError, 'unknown stops are not explicit errors');
  A.ok(!chatFinishEvent({ finish_reason: 'error', native_finish_reason: 'untrusted free text' }).finishError.includes('untrusted'), 'no untrusted prose');
  A.report('openrouter-inband-error.test');
})().catch(e => { console.log('FAIL: openrouter-inband-error.test threw -- ' + (e && e.stack || e)); process.exit(1); });
