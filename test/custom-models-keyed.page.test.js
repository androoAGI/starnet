/* node test/custom-models-keyed.page.test.js — GH #208, the page half: the setup screen lists a CUSTOM endpoint with the key typed
   beside its URL, before WAKE saves it (the station half: test/custom-models-keyed.e2e.test.js).

   Locks, on the real functions lifted from frontend/app/harness.js and on app.js's setup screen:
     1. Harness.listModels('custom', { key }) POSTs { baseUrl, key } to /api/models/custom: the key in the body, never the URL.
     2. Without a key, and for any provider other than custom (even when a key is passed), it GETs as before.
     3. A key that is only whitespace or zero-width characters is no key (GET).
     4. The setup screen passes the typed key for CUSTOM only, re-lists CUSTOM when the key box changes after its URL, and
        defaults the model field to a model the live CUSTOM catalog lists (as Ollama), never a generic fallback id. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const { readFrontendFile } = require('./helpers/frontend-source.js');
const harness = fs.readFileSync(path.join(__dirname, '../frontend/app/harness.js'), 'utf8');
const app = readFrontendFile('frontend/app/app.js');
function region(source, marker, closing) {
  const start = source.indexOf(marker), end = source.indexOf(closing, start);
  if (start < 0 || end < start) throw Error('Production function not found: ' + marker);
  return source.slice(start, end + closing.length);
}

module.exports = (async () => {
  const calls = [];
  const sandbox = {
    AbortController, setTimeout, clearTimeout, console,
    fetch: async (url, init) => { calls.push({ url, method: (init && init.method) || 'GET', body: init && init.body, headers: init && init.headers }); return { ok: true, json: async () => ({ models: [{ id: 'hermes-agent' }] }) }; },
    normalizeProviderId: p => String(p || 'openrouter'),
    getProv: () => 'custom',
    getBaseUrl: p => (p === 'custom' ? 'http://127.0.0.1:8642/v1' : ''),
    modelsByProv: {},
    OR: 'https://openrouter.ai/api/v1'
  };
  const src = region(harness, '  const cleanKey = k =>', ';\n')
    + region(harness, '  function normalizeModel(m)', '\n  }\n')
    + 'const MODEL_CATALOG_TIMEOUT_MS=6000;\n'
    + region(harness, '  async function fetchModelCatalog(', '\n  }\n')
    + region(harness, '  async function listModels(provider, opts)', '\n  }\n')
    + '\n({ listModels })';
  const h = vm.runInNewContext(src, sandbox);

  // 1. the typed key rides a POST body
  const KEY = 'hermes-api-server-key-0123456789abcdef';
  let list = await h.listModels('custom', { key: '  ' + KEY + '\n' });
  A.eq(list.map(m => m.id), ['hermes-agent'], 'row 1: the keyed list reads the station answer');
  A.eq(calls.map(c => c.method + ' ' + c.url), ['POST /api/models/custom'], 'row 1: POST to /api/models/custom');
  A.eq(JSON.parse(calls[0].body), { baseUrl: 'http://127.0.0.1:8642/v1', key: KEY }, 'row 1: { baseUrl, key } in the body, the key trimmed');
  A.ok(calls[0].url.indexOf(KEY) < 0 && calls[0].url.indexOf('key') < 0, 'row 1: the key never rides the URL');
  A.eq(calls[0].headers && calls[0].headers['Content-Type'], 'application/json', 'row 1: a JSON body');

  // 2. no key / another provider: GET as before
  calls.length = 0;
  await h.listModels('custom');
  await h.listModels('openrouter', { key: 'sk-or-v1-not-used-0123456789' });
  A.eq(calls.map(c => c.method + ' ' + c.url), ['GET /api/models/custom?baseUrl=' + encodeURIComponent('http://127.0.0.1:8642/v1'), 'GET /api/models/openrouter'],
    'row 2: no key lists through GET; another provider never sends a key');

  // 3. an empty key is no key
  calls.length = 0;
  await h.listModels('custom', { key: ' ​\n' });
  A.eq(calls.map(c => c.method), ['GET'], 'row 3: a whitespace-only key lists through GET');

  // 4. the setup screen
  const load = region(app, '  async function loadModels(provider) {', '\n  }\n');
  A.ok(/const typedKey = providerUsesKeyBox\(p\) && el\('in-key'\) \? el\('in-key'\)\.value\.trim\(\) : '';/.test(load), 'row 4: loadModels reads the typed key of a provider that has a key box');
  A.ok(/Harness\.listModels\(p, typedKey \? \{ key: typedKey \} : undefined\)/.test(load), 'row 4: and lists with it');
  A.ok(/if \(p === 'custom' && list\.length\) \{/.test(load)
    && /const served = list\.find\(m => m && m\.fallback !== true && m\.supportsTools !== false\) \|\| list\.find\(m => m && m\.fallback !== true\);/.test(load),
    'row 4: a live CUSTOM catalog defaults to a model it serves (never a fallback seed)');
  const pick = region(app, '  function selectProviderUI(p) {', '\n  }\n');
  A.ok(/keyInput\.onchange = \(\) => \{ if \(pickedProvider !== 'openrouter' && \(pickedProvider !== 'custom' \|\| \(Harness\.getBaseUrl && Harness\.getBaseUrl\('custom'\)\)\)\) loadPickedModels\(\); \};/.test(pick),
    'row 4: a CUSTOM key typed after its URL re-lists the endpoint (and any other provider\'s key re-lists that provider)');
  A.report('custom-models-keyed page (GH #208)');
})();
