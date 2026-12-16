/* test/custom-key-check-route.test.js — CUSTOM key check through the real providerCheckRoute handler.

   Locks:
     1. An unlisted model in the request is not probed; the route checks the listed model and verifies the key.
     2. A model-caused 401 from the probe returns unavailable, not rejected. */
'use strict';
const { readSidecarSource, functionSourceIn } = require('./helpers/source');
const A = require('./_assert.js');
const registry = require('../sidecar/providers/registry.js');
const factory = require('../sidecar/providers/factory.js');

const BASE = 'https://hive.test/v3';
const KEY = 'test-only-placeholder-key';

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const sseOk = () => new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n',
  { status: 200, headers: { 'Content-Type': 'text/event-stream' } });

// The REAL sidecar route, with the real registry/factory and a fake endpoint.
function sidecarValidate(endpointFetch) {
  const sidecar = readSidecarSource();
  const deps = {
    engineCredential: require('../sidecar/engine-credential.js'), readBody: async req => req.body, normalizeProviderIdFromRegistry: registry.normalizeProviderId,
    getProviderProfile: registry.getProviderProfile, registryProviderUsesCodex: registry.providerUsesCodex,
    registryProviderUsesDeviceOAuth: registry.providerUsesDeviceOAuth, providerUsesCodex: registry.providerUsesCodex,
    providerUsesDeviceOAuth: registry.providerUsesDeviceOAuth, providerRequiresKey: registry.providerRequiresKey,
    providerRequiresBaseUrl: registry.providerRequiresBaseUrl, providerRuntimeBaseUrl: (id, explicit) => String(explicit || ''),
    providerRuntimeKey: () => '', selectProvider: opts => factory.selectProvider({ ...opts, fetch: endpointFetch }),
    noteKeyCheckFailure() {}, redact: s => s, providerLabelOf: id => id, accountLabelOf: () => 'account 1',
    credStore: require('./helpers/credential-store-sandbox.js').sandboxStore({}),
    providerReadiness: () => ({ configured: false, unattendedReady: false }),
    providerVerification: require('../sidecar/provider-readiness.js').makeProviderReadiness({ now: () => 1000,
      digest: s => require('crypto').createHash('sha256').update(s).digest('hex') })
  };
  const functions = ['cleanProviderKey', 'checkedWhere', 'verifyProviderPair', 'providerCheckRoute', 'handleProviderValidate']
    .map(n => functionSourceIn(sidecar, n)).join('\n');
  const handle = new Function(...Object.keys(deps), functions + '\nreturn handleProviderValidate;')(...Object.values(deps));
  return async body => {
    let out = null;
    await handle({ body: JSON.stringify(body) }, { writeHead() {}, end(s) { out = JSON.parse(s); } });
    return out;
  };
}

(async () => {
  // 1. Unlisted model: the route probes only the listed model.
  {
    const chats = [];
    const validate = sidecarValidate(async (url, init) => {
      if (String(url).endsWith('/models')) return json(200, { data: [{ id: 'listed-model' }] });
      const body = JSON.parse((init && init.body) || '{}');
      chats.push(body.model);
      if (body.model !== 'listed-model') return json(401, { error: { message: 'The model `' + body.model + '` does not exist', code: 'model_not_found' } });
      return sseOk();
    });
    const r = await validate({ provider: 'custom', key: KEY, baseUrl: BASE, model: 'stale-unlisted-model' });
    A.eq(chats, ['listed-model'], 'the route probes the listed model, not the unlisted pick');
    A.eq(r.ok, true, 'the route verifies the key');
    A.eq(r.credentialVerified, true, 'the route marks the key verified');
    A.eq(r.verificationStatus, 'verified', 'the route reports verified');
  }

  // 2. Model-caused 401: the route reports unavailable, not a rejected key.
  {
    const validate = sidecarValidate(async url => {
      if (String(url).endsWith('/models')) return json(200, { data: [{ id: 'listed-model' }] });
      return json(401, { error: { message: 'The model `listed-model` does not exist', type: 'invalid_request_error', code: 'model_not_found' } });
    });
    const r = await validate({ provider: 'custom', key: KEY, baseUrl: BASE, model: 'listed-model' });
    A.eq(r.ok, false, 'the route does not verify the key');
    A.eq(r.credentialVerified, false, 'the route does not mark the key verified');
    A.eq(r.verificationStatus, 'unavailable', 'the route reports unavailable');
    A.ok(!/rejected this key/i.test(String(r.error || '')), 'the route does not report a rejected key: ' + r.error);
    A.ok(/model_not_found|does not exist/i.test(String(r.error || '')), 'the route keeps the endpoint error: ' + r.error);
  }

  A.report('custom-key-check-route');
})().catch(e => { console.error(e); process.exitCode = 1; });
