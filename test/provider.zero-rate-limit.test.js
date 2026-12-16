/* node test/provider.zero-rate-limit.test.js — 2026-12-10 user report: Grok OAuth on grok-4.20-0309-non-reasoning
   answered HTTP 429 with `Requests per Minute (actual/limit): 0/0. Your rate limit tier…`. Because a 0 ceiling
   never clears by waiting, it must fail fast (zero retries, fallback eligible), surface honest copy naming the
   model and routing to the model dock instead of "wait a few seconds", and keep the full tier sentence in
   diagnostics (unwrapping xAI's flat { code, error } envelope). Zero network: injected fetch. */
'use strict';
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const A = require('./_assert.js');
const { makeOpenAICompatibleProvider } = require('../sidecar/providers/openai-compatible.js');
const { classifyApiError } = require('../sidecar/providers/errorClass.js');
const { friendlyError, actionButton } = require('../frontend/app/friendlyerror.js');
const { makeDiagnostics } = require('../sidecar/diagnostics.js');
const { redact } = require('../sidecar/context.js');
const Failreview = require('../sidecar/failreview.js');
const { makeCostEngine } = require('../sidecar/cost.js');
const { runAgentLoop } = require('../sidecar/loop.js');

// Real browser path: load friendlyerror.js without CommonJS `require` so classifyApiError is null (kindFromRaw ladder).
const browserCtx = { globalThis: null, window: {}, setTimeout };
browserCtx.globalThis = browserCtx;
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'friendlyerror.js'), 'utf8'), browserCtx);
const browserFriendly = browserCtx.Friendly.friendlyError;

const XAI_BODY = {
  code: 'resource-exhausted',
  error: "Too many requests for team b72f029b-0842-413a-bfd8-51ae62dcab7c and model grok-4.20-0309-non-reasoning. Your team's rate limit is — Requests per Minute (actual/limit): 0/0. Your rate limit tier does not allow this model."
};

function jsonFetch(status, body, calls, headers) {
  return async (url) => {
    calls.push(String(url));
    return new Response(JSON.stringify(body), {
      status,
      headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {})
    });
  };
}

async function thrown(provider, model) {
  try {
    for await (const _ of provider.stream({ model: model || 'grok-4.20-0309-non-reasoning', messages: [{ role: 'user', content: 'hi' }] })) { /* drain */ }
  } catch (e) { return e; }
  return null;
}

(async () => {
  // 1. Adapter + classifier + diagnostics + failreview on Jacob's exact xAI 429 0/0 refusal
  {
    const calls = [];
    const p = makeOpenAICompatibleProvider({
      label: 'Grok (xAI)',
      key: 'tok',
      baseUrl: 'https://api.x.ai/v1',
      fetch: jsonFetch(429, XAI_BODY, calls, { 'x-request-id': '23648898-2784-9cb1-ab52-868b9ddd2b29' })
    });
    const err = await thrown(p);
    A.ok(err instanceof Error, 'adapter threw on 429 0/0');
    A.eq(calls.filter(u => /\/chat\/completions/.test(u)).length, 1, 'adapter fails fast on attempt 1 with ZERO pre-stream retries (calls=' + JSON.stringify(calls) + ')');
    A.eq(err.transient, false, '0/0 rate limit is not transient');
    A.eq(err.providerCode, 'resource-exhausted', 'top-level xAI code is extracted from flat { code, error } envelope');
    A.ok(!/\{"code":/.test(err.message), 'flat xAI JSON is unwrapped instead of wasting diagnostics budget on JSON syntax: ' + err.message);
    A.ok(/\[request 23648898-2784-9cb1-ab52-868b9ddd2b29; code resource-exhausted\]/.test(err.message), 'request id and code stay in the fact header: ' + err.message);

    const cls = classifyApiError(err, { model: 'grok-4.20-0309-non-reasoning' });
    A.eq([cls.reason, cls.retryable, cls.shouldFallback], ['model_not_found', false, true], 'classifier: terminal model_not_found, fallback eligible');
    A.ok(Failreview.providerRefused({ failureStage: 'provider_stream', failureCode: cls.reason, unsupportedPart: false }),
      'failreview skips same-model post-mortem on 0/0 refusal');

    const diag = makeDiagnostics({ redact }).assemble({ errors: [{ ts: 1700000000000, runId: 'r-zero', message: err.message }] });
    A.ok(diag.text.includes('Your rate limit tier does not allow this model.'),
      'diagnostics preserves the full rate-limit tier sentence past request/team ids: ' + diag.text);

    // All three frontend ladders agree: node, browser uncoded, and legacy coded rate_limit
    for (const [label, v] of [
      ['node', friendlyError(err, 429)],
      ['browser', browserFriendly(String(err.message))],
      ['legacy coded rate_limit', browserFriendly(String(err.message), 429, { code: 'rate_limit' })]
    ]) {
      A.eq([v.kind, v.retryable, v.action], ['model_not_found', false, 'settings'], label + ': terminal model_not_found with settings/dock door');
      A.eq(v.provider, 'grok', label + ': preserves provider identity');
      A.ok(/Grok/.test(v.userMessage) && /grok-4\.20-0309-non-reasoning/.test(v.userMessage), label + ': names provider and model: ' + v.userMessage);
      A.ok(/rate limit of 0/.test(v.userMessage) && /waiting won't clear it/.test(v.userMessage), label + ': states 0 limit honestly: ' + v.userMessage);
      A.ok(!/wait a few seconds/.test(v.userMessage), label + ': never tells user to wait a few seconds');
      const door = actionButton(v);
      A.ok(door && /MODEL/i.test(door.label), label + ': action door opens the model dock (' + (door && door.label) + ')');
    }
  }

  // 2. Real runAgentLoop: zero retries without fallback; immediate failover with fallback
  {
    const calls = [];
    const primary = makeOpenAICompatibleProvider({
      label: 'Grok (xAI)',
      key: 'tok',
      baseUrl: 'https://api.x.ai/v1',
      fetch: jsonFetch(429, XAI_BODY, calls)
    });
    const events = [];
    const res = await runAgentLoop({
      provider: primary,
      cost: makeCostEngine({ priceOf: () => null }),
      model: 'grok-4.20-0309-non-reasoning',
      agentId: 'a',
      runId: 'r-zero-1',
      messages: [{ role: 'user', content: 'hello' }],
      tools: [],
      emit: (name, payload) => events.push({ name, payload }),
      sleep: async () => { throw new Error('must not sleep/retry on 0/0 rate limit'); }
    });
    A.eq(res.reason, 'error', 'loop without fallback ends error');
    A.eq(calls.filter(u => /\/chat\/completions/.test(u)).length, 1, 'loop makes exactly 1 chat call (zero retries; calls=' + JSON.stringify(calls) + ')');
    A.eq(events.filter(e => e.name === 'provider.retry').length, 0, 'loop emits zero provider.retry events');
    const errEv = events.filter(e => e.name === 'agent.run.error').pop();
    A.eq(errEv && errEv.payload.transient, false, 'agent.run.error marks transient:false');
    const endEv = events.filter(e => e.name === 'agent.run.end').pop();
    A.eq(endEv && endEv.payload.failureCode, 'model_not_found', 'agent.run.end carries failureCode model_not_found');

    // With fallback configured: fails over on attempt 1 and succeeds
    const calls2 = [];
    const primary2 = makeOpenAICompatibleProvider({
      label: 'Grok (xAI)',
      key: 'tok',
      baseUrl: 'https://api.x.ai/v1',
      fetch: jsonFetch(429, XAI_BODY, calls2)
    });
    let fbCalls = 0;
    const fallbackProvider = {
      id: 'openrouter',
      priceOf: () => null,
      contextLimit: () => 0,
      async *stream() {
        fbCalls++;
        yield { type: 'text', delta: 'answered by fallback' };
        yield { type: 'done', finishReason: 'stop', usage: { prompt_tokens: 4, completion_tokens: 3 } };
      }
    };
    const fbRes = await runAgentLoop({
      provider: primary2,
      cost: makeCostEngine({ priceOf: () => null }),
      model: 'grok-4.20-0309-non-reasoning',
      agentId: 'a',
      runId: 'r-zero-2',
      messages: [{ role: 'user', content: 'hello' }],
      tools: [],
      fallbacks: [{ provider: fallbackProvider, providerId: 'openrouter', model: 'fallback-model' }],
      emit: () => {},
      sleep: async () => { throw new Error('must not sleep before falling back on 0/0'); }
    });
    A.eq(fbRes.reason, 'done', 'loop with fallback completes on fallback');
    A.eq(calls2.filter(u => /\/chat\/completions/.test(u)).length, 1, 'primary called exactly once before fallback (calls=' + JSON.stringify(calls2) + ')');
    A.eq(fbCalls, 1, 'fallback called immediately');
    A.ok(/answered by fallback/.test(fbRes.text || ''), 'fallback reply returned');
  }

  // 3. Other zero-limit shapes + negative controls (ordinary 429s MUST stay retryable rate_limit)
  {
    const positives = [
      'Grok (xAI) http 429 - Tokens per Minute (actual/limit): 0/0',
      'Grok (xAI) http 429 - Requests per Minute (actual/limit): 1/0',
      'gemini http 429 - Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0, model: gemini-2.5-pro',
      'openai-compatible http 429 - Your rate limit is 0 for this model'
    ];
    for (const msg of positives) {
      const cls = classifyApiError(Object.assign(new Error(msg), { status: 429 }), {});
      A.eq([cls.reason, cls.retryable], ['model_not_found', false], 'sidecar positive: ' + msg);
      const bv = browserFriendly(msg);
      A.eq([bv.kind, bv.retryable], ['model_not_found', false], 'browser positive: ' + msg);
    }
    const gemV = browserFriendly('gemini http 429 - Quota exceeded for metric: free_tier_requests, limit: 0, model: gemini-2.5-pro');
    A.ok(/Gemini/.test(gemV.userMessage) && /gemini-2\.5-pro/.test(gemV.userMessage), 'Gemini zero-limit names Gemini + model: ' + gemV.userMessage);

    // Mid-stream / status-less flat xAI body (code: 'resource-exhausted')
    const mid = classifyApiError({ body: XAI_BODY, message: 'resource-exhausted' }, {});
    A.eq([mid.reason, mid.retryable], ['model_not_found', false], 'status-less flat xAI resource-exhausted 0/0 is model_not_found');

    // Stopword safety: never extract "is" as a model name
    const stopword = browserFriendly('Grok (xAI) http 429 - Your model is rate limited (actual/limit): 0/0');
    A.ok(/for this model/.test(stopword.userMessage) && !/for is\b/.test(stopword.userMessage), 'stopword guard keeps "this model": ' + stopword.userMessage);

    // A zero spending or input limit cannot prove that a model is unavailable.
    const billing = 'Insufficient quota. Spending limit: 0';
    const typed = { status: 429, body: { error: { code: 'insufficient_quota', message: 'Your rate limit is 0 for this model' } } };
    for (const err of [{ status: 429, message: billing }, typed]) {
      const cls = classifyApiError(err, {});
      A.eq([cls.reason, cls.retryable, cls.shouldFallback], ['billing', false, false], 'confirmed billing stays terminal and cannot unlock paid fallback');
    }
    A.eq(browserFriendly(billing, 429).kind, 'billing', 'browser names the account issue');
    A.eq(browserFriendly('Your rate limit is 0 for this model', 429, { code: 'billing' }).kind, 'billing', 'the coded wallet refusal wins');
    const billed = 'Demo http 429 - [code insufficient_quota] Your rate limit is 0 for this model';
    A.eq(classifyApiError(new Error(billed), {}).reason, 'billing', 'text-only billing fact survives in the adapter sentence');
    A.eq(browserFriendly(billed).kind, 'billing', 'flat typed billing survives in the adapter sentence');
    A.eq(browserFriendly(billed, 429, { code: 'rate_limit' }).kind, 'billing', 'legacy coding cannot override explicit billing');
    const quota = classifyApiError({ status: 429, code: 'usage_limit_reached', message: 'Rate limit: 0' }, {});
    A.eq(quota.reason, 'quota_exhausted', 'an explicit plan refusal keeps its own recovery');
    for (const msg of ['Input length limit: 0', 'Demo limit: 0', 'Spending limit: 0', 'Daily limit: 0', 'Rate limit exceeded. Remaining limit: 0']) {
      A.ok(classifyApiError(new Error(msg), {}).reason !== 'model_not_found', 'no unsupported model inference from ' + msg);
      A.ok(browserFriendly(msg).kind !== 'model_not_found', 'no model picker for ' + msg);
      A.ok(browserFriendly(msg, 429, { code: 'rate_limit' }).kind !== 'model_not_found', 'no legacy model picker for ' + msg);
    }

    // Negative controls: real transient 429s MUST stay retryable rate_limit
    const negatives = [
      'Grok (xAI) http 429 - Requests per Minute (actual/limit): 60/60',
      'Grok (xAI) http 429 - Requests per Minute (actual/limit): 0/60',
      'Grok (xAI) http 429 - Requests per Minute (actual/limit): 0/0.5',
      'openai http 429 - Rate limit exceeded: remaining: 0, limit: 60',
      'openai http 429 - Rate limit exceeded, retry in 0s',
      'gemini http 429 - Quota exceeded for quota metric: generate_requests per minute',
      'Grok (xAI) http 429 - slow down'
    ];
    for (const msg of negatives) {
      const cls = classifyApiError(Object.assign(new Error(msg), { status: 429 }), {});
      A.eq([cls.reason, cls.retryable], ['rate_limit', true], 'sidecar negative control stays rate_limit: ' + msg);
      const bv = browserFriendly(msg);
      A.eq([bv.kind, bv.retryable], ['rate_limit', true], 'browser negative control stays rate_limit: ' + msg);
    }
  }

  A.report('provider.zero-rate-limit.test');
})().catch(e => { console.log('FAIL: provider.zero-rate-limit.test threw -- ' + (e && e.stack || e)); process.exit(1); });
