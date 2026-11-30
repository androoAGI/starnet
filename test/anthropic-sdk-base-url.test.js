/* node test/anthropic-sdk-base-url.test.js — GitHub #190: ANTHROPIC_BASE_URL set the SDK way (no /v1) answered HTTP 404 at
   first run, and the refusal named neither the address asked nor where it came from.

   Reproduced on the v0.15.4 tag: base https://api.anthropic.com -> the adapter dialled https://api.anthropic.com/models ->
   404 -> "the provider's model list answered HTTP 404 — nothing was saved". The env URL outranks the profile's
   https://api.anthropic.com/v1 (credential-store.js endpoint()), and the Claude desktop app sets that variable for every
   process it starts. Locks:
     1. a bare host asks <base>/v1/... (models AND messages), the default endpoint unchanged;
     2. a base that ends in a version is used as written and never second-guessed, even on a 404;
     3. a gateway path written the SDK way finds /v1 after one 404 and keeps it; the same path saved in this adapter's own
        form (it serves <base>/messages) is never asked twice;
     4. neither form there: the first answer stands, nothing is kept;
     5. the key check (the real route, the real store) names the URL it asked and the environment variable it came from,
        with a credential in that URL masked. */
'use strict';
const { readSidecarSource, functionSourceIn } = require('./helpers/source');
const A = require('./_assert.js');
const anthropic = require('../sidecar/providers/anthropic.js');
const factory = require('../sidecar/providers/factory.js');
const registry = require('../sidecar/providers/registry.js');
const sidecar = readSidecarSource();

const LIST = { data: [{ id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet 5.5', type: 'model' }] };
const json = (obj, status) => new Response(JSON.stringify(obj), { status: status || 200, headers: { 'Content-Type': 'application/json' } });
const notFound = () => json({ type: 'error', error: { type: 'not_found_error', message: 'Not Found' } }, 404);
const SSE = ['event: message_start', 'data: {"type":"message_start","message":{"id":"m1","model":"claude-sonnet-5-5","usage":{"input_tokens":3,"output_tokens":0}}}', '',
  'event: content_block_start', 'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}', '',
  'event: content_block_delta', 'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"OK"}}', '',
  'event: content_block_stop', 'data: {"type":"content_block_stop","index":0}', '',
  'event: message_delta', 'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}', '',
  'event: message_stop', 'data: {"type":"message_stop"}', '', ''].join('\n');
// an API that lives under `root`: <root>/models lists, <root>/messages streams, anything else is a 404
function api(root, calls) {
  return async (url, init) => {
    calls.push(String(url));
    if (String(url) === root + '/models') return json(LIST);
    if (String(url) === root + '/messages') return new Response(SSE, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    return notFound();
  };
}
// a run also warms the catalog (<root>/models): the run's own request is the /messages one
const runs = calls => calls.filter(u => u.endsWith('/messages'));
const make = (baseUrl, fetch) => anthropic.makeAnthropicProvider({ key: 'sk-ant-fixture', baseUrl, fetch });
async function say(p) {
  let text = '';
  for await (const ev of p.stream({ model: 'claude-sonnet-5-5', messages: [{ role: 'user', content: 'hi' }] })) if (ev.type === 'text') text += ev.text || ev.delta || '';
  return text;
}

(async () => {
  const found = anthropic._internals.rootFound;

  // ---- 1. a bare host is the SDK's root ----
  for (const base of ['https://api.anthropic.com', 'https://api.anthropic.com/', '']) {
    found.clear();
    const calls = [];
    const p = make(base, api('https://api.anthropic.com/v1', calls));
    const r = await p.verifyCredential({});
    A.eq(calls, ['https://api.anthropic.com/v1/models'], JSON.stringify(base) + ': the key check asks /v1/models, once');
    A.eq([r.ok, r.status, r.asked], [true, 'verified', ['https://api.anthropic.com/v1/models']], JSON.stringify(base) + ': the key verifies and the check reports what it asked');
    calls.length = 0;
    A.eq(await say(p), 'OK', JSON.stringify(base) + ': a run answers');
    A.eq(runs(calls), ['https://api.anthropic.com/v1/messages'], JSON.stringify(base) + ': the run goes to /v1/messages, once');
    A.ok(calls.every(u => u.startsWith('https://api.anthropic.com/v1/')), JSON.stringify(base) + ': nothing is asked outside /v1: ' + calls.join(' '));
    calls.length = 0;
    A.eq((await p.listModels()).map(m => m.id), ['claude-sonnet-5-5'], JSON.stringify(base) + ': the catalog loads');
  }

  // ---- 2. a versioned base is used as written, a 404 included ----
  {
    found.clear();
    const calls = [];
    const p = make('https://gateway.test/custom/v1', async url => { calls.push(String(url)); return notFound(); });
    const r = await p.verifyCredential({});
    A.eq(calls, ['https://gateway.test/custom/v1/models'], 'a base ending in /v1 is asked once, as written');
    A.eq([r.ok, r.httpStatus, r.asked], [false, 404, ['https://gateway.test/custom/v1/models']], 'its 404 stands and names the one URL asked');
    A.eq(anthropic._internals.rootCandidates('https://gateway.test/custom/v1'), ['https://gateway.test/custom/v1'], 'one candidate for a versioned base');
    A.eq(anthropic._internals.rootCandidates('https://gateway.test/x?key=abc'), ['https://gateway.test/x?key=abc'], 'a base with a query is never rewritten');
  }

  // ---- 3a. a gateway path written the SDK way: /v1 found after one 404, then kept ----
  {
    found.clear();
    const calls = [];
    const fetch = api('https://gateway.test/anthropic/v1', calls);
    const p = make('https://gateway.test/anthropic', fetch);
    const r = await p.verifyCredential({});
    A.eq(calls, ['https://gateway.test/anthropic/models', 'https://gateway.test/anthropic/v1/models'], 'as written first, then the SDK form');
    A.eq([r.ok, r.status], [true, 'verified'], 'the key verifies on the form that answered');
    calls.length = 0;
    A.eq(await say(make('https://gateway.test/anthropic', fetch)), 'OK', 'a later adapter on the same base answers');
    A.eq(runs(calls), ['https://gateway.test/anthropic/v1/messages'], 'and goes straight to the form that answered');
    A.ok(calls.every(u => u.startsWith('https://gateway.test/anthropic/v1/')), 'the form that 404ed is not asked again: ' + calls.join(' '));
  }
  // ---- 3b. the same path saved in this adapter's own form keeps working, and is asked once ----
  {
    found.clear();
    const calls = [];
    const p = make('https://gateway.test/direct', api('https://gateway.test/direct', calls));
    A.eq(await say(p), 'OK', 'a gateway that serves <base>/messages still answers');
    A.eq(runs(calls), ['https://gateway.test/direct/messages'], 'as written, once');
    A.ok(!calls.some(u => u.includes('/v1/')), 'a gateway that answers as written is never asked in the SDK form: ' + calls.join(' '));
    calls.length = 0;
    // an unknown model there is a 404 from the right path: after one healthy answer it is never sent to the other form
    const q = make('https://gateway.test/direct', async url => { calls.push(String(url)); return notFound(); });
    let threw = null; try { await say(q); } catch (e) { threw = e; }
    A.ok(threw && threw.status === 404, 'a 404 from the settled form is the answer');
    A.eq(runs(calls), ['https://gateway.test/direct/messages'], 'the settled form is asked once');
    A.ok(!calls.some(u => u.includes('/v1/')), 'and is not second-guessed: ' + calls.join(' '));
  }

  // ---- 4. neither form there: the first answer stands, nothing is kept ----
  {
    found.clear();
    const calls = [];
    const p = make('https://gateway.test/nowhere', async url => { calls.push(String(url)); return notFound(); });
    const r = await p.verifyCredential({});
    A.eq(calls, ['https://gateway.test/nowhere/models', 'https://gateway.test/nowhere/v1/models'], 'both forms are asked');
    A.eq([r.ok, r.httpStatus], [false, 404], 'the 404 is reported');
    A.eq(r.asked, ['https://gateway.test/nowhere/models', 'https://gateway.test/nowhere/v1/models'], 'and the check names both URLs it asked');
    A.eq(found.size, 0, 'nothing is kept for a base that never answered');
    // a refused key on the SDK form is the answer (the path is there): it is not hidden behind the first 404
    calls.length = 0;
    const refused = make('https://gateway.test/sdk', async url => { calls.push(String(url)); return /\/v1\/models$/.test(String(url)) ? json({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 401) : notFound(); });
    const rr = await refused.verifyCredential({});
    A.eq([rr.status, rr.httpStatus], ['rejected', 401], 'a 401 from the form that exists is what the check reports');
    A.eq(rr.asked, ['https://gateway.test/sdk/models', 'https://gateway.test/sdk/v1/models'], 'and it names both URLs it asked');
    A.eq(found.size, 0, 'a refusal settles nothing');
  }

  // ---- 5. the real key-check route names what it asked and where the base URL came from ----
  {
    const station = (env, endpointFetch) => {
      const lines = [];
      const scope = {
        envFirst: names => { for (const n of names || []) if (env[n]) return String(env[n]).trim(); return ''; },
        envFirstName: names => { for (const n of names || []) if (env[n]) return n; return ''; }
      };
      const deps = {
        engineCredential: require('../sidecar/engine-credential.js'), readBody: async req => req.body, normalizeProviderIdFromRegistry: registry.normalizeProviderId,
        getProviderProfile: registry.getProviderProfile, registryProviderUsesCodex: registry.providerUsesCodex,
        registryProviderUsesDeviceOAuth: registry.providerUsesDeviceOAuth, providerUsesCodex: registry.providerUsesCodex,
        providerUsesDeviceOAuth: registry.providerUsesDeviceOAuth, providerRequiresKey: registry.providerRequiresKey,
        providerRequiresBaseUrl: registry.providerRequiresBaseUrl,
        credStore: require('./helpers/credential-store-sandbox.js').sandboxStore(scope),
        providerRuntimeKey: (id, offered) => offered || '',
        selectProvider: opts => factory.selectProvider({ ...opts, fetch: endpointFetch }),
        providerLabelOf: id => (registry.getProviderProfile(id) || {}).label || id, accountLabelOf: () => 'account 1',
        redact: s => s, keyCheckNoted: new Map(), recordDiagError() {}, console: { warn: l => lines.push(l) }, failNote: (tag, e) => { throw e; },
        providerReadiness: () => ({ configured: false, unattendedReady: false }),
        providerVerification: require('../sidecar/provider-readiness.js').makeProviderReadiness({ now: () => 1000,
          digest: s => require('crypto').createHash('sha256').update(s).digest('hex') })
      };
      deps.providerRuntimeBaseUrl = (...a) => deps.credStore.baseUrl(...a);
      const functions = ['cleanProviderKey', 'noteKeyCheckFailure', 'checkedWhere', 'verifyProviderPair', 'providerCheckRoute', 'handleProviderValidate'].map(n => functionSourceIn(sidecar, n)).join('\n');
      const handle = new Function(...Object.keys(deps), functions + '\nreturn handleProviderValidate;')(...Object.values(deps));
      return { lines, async validate(body) {
        let out = null;
        await handle({ body: JSON.stringify(body) }, { writeHead() {}, end(s) { out = JSON.parse(s); } });
        return out;
      } };
    };

    // the report itself: the SDK-form variable now verifies
    found.clear();
    let calls = [];
    let s = station({ ANTHROPIC_BASE_URL: 'https://api.anthropic.com' }, api('https://api.anthropic.com/v1', calls));
    let r = await s.validate({ provider: 'anthropic', key: 'sk-ant-fixture', model: 'claude-sonnet-5-5' });
    A.eq([r.ok, r.credentialVerified], [true, true], '#190: a key verifies with ANTHROPIC_BASE_URL=https://api.anthropic.com (got ' + JSON.stringify(r.error) + ')');
    A.eq(calls, ['https://api.anthropic.com/v1/models'], '#190: the check reached /v1/models');
    A.ok(!r.error, 'a verified key carries no error');

    // 0.15.5 audit: a gateway that serves the API at its root and answers /v1/models with a 2xx health object of its
    // own (it verified on v0.15.4). The route verifies the key with the root's models, never "no usable models".
    found.clear();
    calls = [];
    const atRoot = api('https://gateway.test', calls);
    s = station({ ANTHROPIC_BASE_URL: 'https://gateway.test' }, async (url, init) => String(url) === 'https://gateway.test/v1/models'
      ? (calls.push(String(url)), json({ status: 'ok' })) : atRoot(url, init));
    r = await s.validate({ provider: 'anthropic', key: 'sk-ant-fixture' });
    A.eq([r.ok, r.credentialVerified, r.catalogAvailable, r.modelCount], [true, true, true, 1], 'a health object at /v1/models: the key-check route verifies with the root\'s model list (got ' + JSON.stringify(r.error) + ')');
    A.eq(calls, ['https://gateway.test/v1/models', 'https://gateway.test/models'], 'the route asked the SDK form, then the root');
    A.eq(found.get('https://gateway.test'), 'https://gateway.test', 'and the root that returned the list is kept');

    // a gateway that is not there: the refusal names both URLs and the variable, and masks the credential in the URL
    found.clear();
    calls = [];
    s = station({ ANTHROPIC_BASE_URL: 'https://fixture-user:fixture-password@gateway.test/anthropic' }, async url => { calls.push(String(url)); return notFound(); });
    r = await s.validate({ provider: 'anthropic', key: 'sk-ant-fixture' });
    A.eq(r.credentialVerified, false, 'a gateway that answers 404 verifies nothing');
    A.ok(/model list answered HTTP 404/.test(r.error), 'the refusal keeps its words: ' + r.error);
    A.ok(r.error.includes('asked https://gateway.test/anthropic/models, then https://gateway.test/anthropic/v1/models'), 'it names the URLs it asked: ' + r.error);
    A.ok(r.error.includes('(base URL from the ANTHROPIC_BASE_URL environment variable)'), 'and where the base URL came from: ' + r.error);
    A.ok(!/fixture-password|fixture-user|sk-ant-fixture/.test(JSON.stringify([r, s.lines])), 'no credential part of the URL, and no key, reaches the answer or the log');
    A.ok(s.lines.length === 1 && /^\[providers\] validate anthropic: /.test(s.lines[0]) && s.lines[0].includes('gateway.test/anthropic/models'), 'the log line names the URL too: ' + s.lines[0]);

    // no variable: the default is named as the default
    found.clear();
    s = station({}, async () => json({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 401));
    r = await s.validate({ provider: 'anthropic', key: 'sk-ant-fixture' });
    A.ok(/provider rejected this key \(HTTP 401\)/.test(r.error) && r.error.includes('asked https://api.anthropic.com/v1/models (base URL StarNet\'s default for ANTHROPIC)'), 'a rejected key on the default endpoint says so: ' + r.error);

    // another API-key provider, whose adapter reports no URL of its own: the base URL and its layer are named
    s = station({ OPENROUTER_BASE: 'https://or-proxy.test/api/v1' }, async () => json({ error: { message: 'nope' } }, 500));
    r = await s.validate({ provider: 'openrouter', key: 'sk-or-fixture' });
    A.ok(r.credentialVerified === false && /asked https:\/\/or-proxy\.test\/api\/v1 \(base URL from the OPENROUTER_BASE environment variable\)/.test(r.error || ''), 'every key check names its base URL and layer: ' + r.error);
  }

  found.clear();
  A.report('anthropic-sdk-base-url.test');
})().catch(e => { console.error(e); process.exitCode = 1; });
