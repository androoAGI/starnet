/* test/custom-key-check-probe.test.js — a CUSTOM key check must not blame the key for a model problem.

   Locks:
     1. A model pick that is not in /models is not sent to /chat/completions; the check probes the first listed model.
     2. A 401 from the inference probe caused by the model (for example model_not_found) stays unavailable, not rejected.
     3. A real bad-key 401 is still rejected, even when its message names a model.
     4. A static roster still probes its first declared model when /models answers 404. */
'use strict';
const A = require('./_assert.js');
const { makeOpenAICompatibleProvider } = require('../sidecar/providers/openai-compatible.js');

const BASE = 'https://custom.example.test/v1';
const KEY = 'fixture-only-key';

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function sseOk() {
  return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n',
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

function makeCustom(fetch) {
  return makeOpenAICompatibleProvider({ fetch, key: KEY, baseUrl: BASE, modelsRequireAuth: false });
}

(async () => {
  // 1. An unlisted stored pick is not probed. The listed model answers.
  {
    const chats = [];
    const p = makeCustom(async (url, init) => {
      if (String(url).endsWith('/models')) return json(200, { data: [{ id: 'listed-model' }] });
      const body = JSON.parse(init.body || '{}');
      chats.push(body.model);
      if (body.model !== 'listed-model') return json(401, { error: { message: 'The model `' + body.model + '` does not exist', code: 'model_not_found' } });
      return sseOk();
    });
    const r = await p.verifyCredential({ model: 'stale-unlisted-model' });
    A.eq(chats, ['listed-model'], 'an unlisted model is not probed');
    A.eq(r.status, 'verified', 'the listed model verifies the key');
    A.eq(r.credentialVerified, true, 'the verified result marks the credential verified');
  }

  // 2. A 401 from the probe whose error names a model problem is not a rejected key.
  {
    const p = makeCustom(async url => {
      if (String(url).endsWith('/models')) return json(200, { data: [{ id: 'listed-model' }] });
      return json(401, { error: { message: 'The model `listed-model` does not exist', type: 'invalid_request_error', code: 'model_not_found' } });
    });
    const r = await p.verifyCredential({ model: 'listed-model' });
    A.eq(r.status, 'unavailable', 'a model-caused 401 stays unavailable');
    A.eq(r.credentialVerified, false, 'a model-caused 401 does not verify the key');
    A.ok(!/rejected this key/i.test(String(r.error || '')), 'a model-caused 401 is not reported as a rejected key: ' + r.error);
    A.ok(/model_not_found|does not exist/i.test(String(r.error || '')), 'the error keeps the endpoint detail: ' + r.error);
  }

  // 3. A bad-key 401 from the probe is still rejected, even when it mentions a model.
  {
    const p = makeCustom(async url => {
      if (String(url).endsWith('/models')) return json(200, { data: [{ id: 'listed-model' }] });
      return json(401, { error: { message: 'Incorrect API key provided for model listed-model', code: 'invalid_api_key' } });
    });
    const r = await p.verifyCredential({ model: 'listed-model' });
    A.eq(r.status, 'rejected', 'a bad-key 401 is still rejected');
    A.eq(r.error, 'provider rejected this key (HTTP 401)', 'a bad-key 401 keeps the rejected-key message');
  }

  // 4. A static roster probes its first declared model when /models is missing.
  {
    const chats = [];
    const p = makeOpenAICompatibleProvider({ fetch: async (url, init) => {
      if (String(url).endsWith('/models')) return json(404, {});
      const body = JSON.parse(init.body || '{}');
      chats.push(body.model);
      return body.model === 'static-model' ? sseOk() : json(401, { error: { message: 'model not found', code: 'model_not_found' } });
    }, key: KEY, baseUrl: BASE, modelsRequireAuth: false, staticModels: [{ id: 'static-model' }] });
    const r = await p.verifyCredential({ model: 'stale-unlisted-model' });
    A.eq(chats, ['static-model'], 'the static roster probes its declared model');
    A.eq(r.status, 'verified', 'the static roster still verifies the key');
  }

  A.report('custom-key-check-probe');
})().catch(e => { console.error(e); process.exitCode = 1; });
