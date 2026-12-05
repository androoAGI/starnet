/* node test/custom-models-keyed.e2e.test.js — GH #208: a CUSTOM endpoint that requires its key for /models (Hermes Agent's API
   server) lists its models on the setup screen before WAKE.

   THE BUG (reproduced live on the lane's own station, 12-02). The setup screen lists a CUSTOM endpoint's catalog the moment its
   URL is typed, through GET /api/models/custom?baseUrl=U. The key typed beside it is not saved until WAKE, so the station asked
   U's /models with no key. Hermes answered 401 and logged "invalid API key" for GET /v1/models with user agent node, the picker
   read "catalog offline" with generic fallback ids, and hermes-agent could not be picked. The same request at the public
   v0.15.5 code: identical.

   THE FIX. POST /api/models/<id> { baseUrl, key }: the same list, asked with the key the page holds, which rides the body (never
   a URL) and is never stored. A real station and a recording upstream that refuses any request without its key. Rows:
     1. GET with no saved key reaches U with no key (unchanged: a keyless local server still lists this way) and lists nothing.
     2. POST with the key reaches U with Bearer K and lists hermes-agent; the answer never carries K.
     3. Nothing was stored: the next GET is keyless again, and the station's CUSTOM readiness has no credential.
     4. Refusals that never reach U: a key for a sign-in provider (400), a key with a character no header can carry (named,
        bad_character), a body that is not JSON (400).
     5. A wrong key is sent as given and lists nothing (the endpoint's own refusal), with the key kept out of the answer.

   RED at the public v0.15.5 code (a41235372, this file copied beside it): 10 problems, 11 ok. POST /api/models/custom is not a
   route there (404), so no request reaches U with the key and no refusal is named. */
'use strict';
const A = require('./_assert.js');
const http = require('http');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');

const KEY = 'hermes-api-server-key-0123456789abcdef';

module.exports = (async () => {
  const seen = [];
  const up = http.createServer((req, res) => {
    const auth = String(req.headers.authorization || '');
    let body = ''; req.on('data', c => { body += c; }); req.on('end', () => {
      seen.push({ method: req.method, url: req.url, auth });
      if (auth !== 'Bearer ' + KEY) { res.writeHead(401, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ error: { message: 'Invalid API key', code: 'invalid_api_key' } })); }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data: [{ id: 'hermes-agent', object: 'model', owned_by: 'hermes' }] }));
    });
  });
  await new Promise(r => up.listen(0, '127.0.0.1', r));
  const U = 'http://127.0.0.1:' + up.address().port + '/v1';
  const fx = SidecarFixture.create({ prefix: 'custom-models-keyed-', env: { SKYNET_SKILL_REVIEW: '0', SKYNET_SKILL_CURATOR: '0', SKYNET_THREAD_MINE: '0', SKYNET_AUX_BUDGET: '0' } });
  const ids = r => ((r && r.body && r.body.models) || []).map(m => m && m.id);
  const since = n => seen.slice(n);
  try {
    await fx.start();

    // 1. the old path: the URL alone, no saved key
    let n = seen.length;
    const plain = await fx.json('GET', '/api/models/custom?baseUrl=' + encodeURIComponent(U));
    A.eq(plain.status, 200, 'row 1: GET answers 200');
    A.eq(since(n).map(s => s.url + ' ' + (s.auth ? 'keyed' : 'keyless')), ['/v1/models keyless'], 'row 1: GET with no saved key asks U keyless');
    A.eq(ids(plain), [], 'row 1: the keyless list is empty at an endpoint that requires its key');

    // 2. the key the page holds rides the body
    n = seen.length;
    const keyed = await fx.json('POST', '/api/models/custom', { baseUrl: U, key: KEY });
    A.eq(keyed.status, 200, 'row 2: POST answers 200');
    A.eq(since(n).map(s => s.method + ' ' + s.url + ' ' + s.auth), ['GET /v1/models Bearer ' + KEY], 'row 2: U gets /models with Bearer K');
    A.eq(ids(keyed), ['hermes-agent'], 'row 2: the endpoint\'s own model lists');
    A.ok(JSON.stringify(keyed.body).indexOf(KEY) < 0, 'row 2: the answer never carries the key');
    const spaced = await fx.json('POST', '/api/models/custom', { base_url: U, key: '  ' + KEY + '\n' });
    A.eq(ids(spaced), ['hermes-agent'], 'row 2: a pasted key with surrounding whitespace and base_url spelling lists too');

    // 3. nothing stored
    n = seen.length;
    const after = await fx.json('GET', '/api/models/custom?baseUrl=' + encodeURIComponent(U));
    A.eq(since(n).map(s => s.auth ? 'keyed' : 'keyless'), ['keyless'], 'row 3: the next GET is keyless again (the POST stored nothing)');
    A.eq(ids(after), [], 'row 3: and lists nothing');
    const providers = await fx.json('GET', '/api/providers');
    const custom = ((providers.body && providers.body.providers) || []).find(p => p && p.id === 'custom') || {};
    A.eq(custom.id, 'custom', 'row 3: the station lists CUSTOM');
    A.eq([custom.configured, !!(custom.credential && custom.credential.present)], [false, false], 'row 3: the station holds no CUSTOM credential and is not configured');

    // 4. refusals that never reach U
    n = seen.length;
    const oauth = await fx.json('POST', '/api/models/codex', { key: KEY });
    A.eq(oauth.status, 400, 'row 4: a key for a sign-in provider is refused');
    A.ok(/does not accept an API key/.test(String(oauth.body && oauth.body.error)), 'row 4: and says why');
    const curly = await fx.json('POST', '/api/models/custom', { baseUrl: U, key: 'hermes’key-0123456789' });
    A.eq([curly.status, curly.body && curly.body.code], [200, 'bad_character'], 'row 4: a key no header can carry is named');
    A.ok(/U\+2019/.test(String(curly.body && curly.body.error)), 'row 4: with the character');
    const junk = await fx.request('/api/models/custom', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{not json' });
    A.eq(junk.status, 400, 'row 4: a body that is not JSON is refused');
    A.eq(since(n).length, 0, 'row 4: none of them reached U');

    // 5. a wrong key: sent as given, the endpoint's own refusal, never echoed
    n = seen.length;
    const WRONG = 'not-the-hermes-key-0123456789abcdef';
    const wrong = await fx.json('POST', '/api/models/custom', { baseUrl: U, key: WRONG });
    A.eq(since(n).map(s => s.auth), ['Bearer ' + WRONG], 'row 5: the wrong key is sent as given');
    A.eq(ids(wrong), [], 'row 5: and lists nothing');
    A.ok(JSON.stringify(wrong.body).indexOf(WRONG) < 0, 'row 5: the answer never carries the key');
  } finally {
    await fx.dispose();
    await new Promise(r => up.close(r));
  }
  A.report('custom-models-keyed (GH #208)');
})();
