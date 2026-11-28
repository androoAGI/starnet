/* node test/anthropic-root-base-url.test.js — an Anthropic base URL that is a BARE HOST with the API at its ROOT keeps working.

   v0.15.4 asked <base>/messages and <base>/models, so a bare host worked in exactly one form: a gateway that serves the
   API at its root. #190 (test/anthropic-sdk-base-url.test.js) made a bare host ask the SDK form first (<base>/v1/...) and
   fall back to the root only on a 404. A gateway that answers the unknown /v1 path with 401, 403, 405, a 5xx or a 200
   page was then never asked at its root: every run and the key check failed, and a 401/403 was recorded as a rejected
   key. The same guess read a gateway with no model list that refuses unknown paths as a rejected key.
   Locks:
     1. bare host, API at the root, whatever the gateway answers for /v1: the key verifies and a run answers, and the root
        is kept (one request per call afterwards);
     2. a run before any key check finds the root the same way;
     3. when neither form answers as the API, the FIRST answer stands and nothing is kept: a refused key on the SDK form
        still reads rejected, a transient failure is retried on both forms until one answers;
     4. a refusal from the form that was only tried is never the verdict (a path gateway with no model list);
     5. a form that has answered is never second-guessed, and a versioned base is never asked twice. */
'use strict';
const A = require('./_assert.js');
const anthropic = require('../sidecar/providers/anthropic.js');

const LIST = { data: [{ id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet 5.5', type: 'model' }] };
const json = (obj, status) => new Response(JSON.stringify(obj), { status: status || 200, headers: { 'Content-Type': 'application/json' } });
const refusal = status => json({ type: 'error', error: { type: status === 404 ? 'not_found_error' : status === 401 ? 'authentication_error' : 'permission_error', message: 'gateway says ' + status } }, status);
const page = () => new Response('<html>hello</html>', { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
const SSE = ['event: message_start', 'data: {"type":"message_start","message":{"id":"m1","model":"claude-sonnet-5-5","usage":{"input_tokens":3,"output_tokens":0}}}', '',
  'event: content_block_start', 'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}', '',
  'event: content_block_delta', 'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"OK"}}', '',
  'event: content_block_stop', 'data: {"type":"content_block_stop","index":0}', '',
  'event: message_delta', 'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}', '',
  'event: message_stop', 'data: {"type":"message_stop"}', '', ''].join('\n');
const stream = () => new Response(SSE, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
// a gateway: the API lives under `root` (<root>/models lists unless noList, <root>/messages streams); any other path gets elsewhere()
function gateway(root, elsewhere, calls, opts) {
  return async url => {
    const u = String(url);
    calls.push(u);
    if (u === root + '/models' && !(opts && opts.noList)) return json(LIST);
    if (u === root + '/models') return refusal(404);
    if (u === root + '/messages') return stream();
    return elsewhere();
  };
}
const runs = calls => calls.filter(u => u.endsWith('/messages'));
const make = (baseUrl, fetch) => anthropic.makeAnthropicProvider({ key: 'sk-ant-fixture', baseUrl, fetch });
async function say(p) {
  let text = '';
  for await (const ev of p.stream({ model: 'claude-sonnet-5-5', messages: [{ role: 'user', content: 'hi' }], retries: 0, preStreamRetries: 0 })) if (ev.type === 'text') text += ev.text || ev.delta || '';
  return text;
}
async function sayOrStatus(p) { try { return await say(p); } catch (e) { return 'HTTP ' + (e && e.status); } }

(async () => {
  const found = anthropic._internals.rootFound;
  // every case has its own host: a catalog warm still in flight from one case can never settle the root of another
  let hosts = 0;
  const newHost = () => 'https://gateway-' + (++hosts) + '.test';
  const ELSEWHERE = [['401', () => refusal(401)], ['403', () => refusal(403)], ['405', () => refusal(405)], ['500', () => refusal(500)], ['502', () => refusal(502)], ['a 200 page', page]];

  // ---- 1. bare host, API at the root: the key check finds it whatever /v1 answers ----
  for (const [name, elsewhere] of ELSEWHERE) {
    for (const slash of ['', '/']) {
      const HOST = newHost(), base = HOST + slash;
      const calls = [];
      const fetch = gateway(HOST, elsewhere, calls);
      const p = make(base, fetch);
      const r = await p.verifyCredential({});
      A.eq([r.ok, r.status], [true, 'verified'], base + ', /v1 answers ' + name + ': the key verifies at the root (got ' + JSON.stringify([r.status, r.httpStatus, r.error]) + ')');
      A.eq(calls, [HOST + '/v1/models', HOST + '/models'], base + ', /v1 answers ' + name + ': the SDK form first, then the root, once each');
      A.eq(r.asked, [HOST + '/v1/models', HOST + '/models'], base + ', /v1 answers ' + name + ': the check reports both URLs it asked');
      A.eq(found.get(HOST), HOST, '/v1 answers ' + name + ': the root that answered is kept');
      calls.length = 0;
      A.eq(await sayOrStatus(p), 'OK', base + ', /v1 answers ' + name + ': a run answers');
      A.eq(runs(calls), [HOST + '/messages'], '/v1 answers ' + name + ': the run goes to the root, once');
      A.ok(!calls.some(u => u.includes('/v1/')), '/v1 answers ' + name + ': the form that did not answer is not asked again: ' + calls.join(' '));
      calls.length = 0;
      A.eq(await sayOrStatus(make(base, fetch)), 'OK', '/v1 answers ' + name + ': a later adapter on the same base answers');
      A.ok(!calls.some(u => u.includes('/v1/')), '/v1 answers ' + name + ': and goes straight to the root');
    }
  }

  // ---- 2. a run before any key check finds the root the same way ----
  for (const [name, elsewhere] of ELSEWHERE) {
    const HOST = newHost();
    const calls = [];
    const p = make(HOST, gateway(HOST, elsewhere, calls));
    A.eq(await sayOrStatus(p), 'OK', 'a first run, /v1 answers ' + name + ': it answers');
    A.eq(runs(calls), [HOST + '/v1/messages', HOST + '/messages'], 'a first run, /v1 answers ' + name + ': the SDK form, then the root, once each (no retry ladder on the wrong path)');
    calls.length = 0;
    A.eq(await sayOrStatus(p), 'OK', 'the second run answers');
    A.eq(runs(calls), [HOST + '/messages'], 'a second run, /v1 answers ' + name + ': the root only');
  }

  // ---- 3. neither form answers as the API: the first answer stands, nothing is kept ----
  {
    // the SDK form is the API and refuses the key; the root is not there
    const HOST = newHost();
    const calls = [];
    const p = make(HOST, async url => { calls.push(String(url)); return String(url).startsWith(HOST + '/v1/') ? refusal(401) : refusal(404); });
    const r = await p.verifyCredential({});
    A.eq([r.status, r.httpStatus], ['rejected', 401], 'a key the SDK form refuses still reads rejected: the root\'s 404 does not hide it');
    A.eq(r.asked, [HOST + '/v1/models', HOST + '/models'], 'and the check names both URLs it asked');
    A.eq(found.has(HOST), false, 'a refusal settles nothing');
  }
  {
    // the SDK form is the API and refuses the key; the root serves a page for anything: a page is never the API
    const HOST = newHost();
    const calls = [];
    const p = make(HOST, async url => { calls.push(String(url)); return String(url).startsWith(HOST + '/v1/') ? refusal(403) : page(); });
    const r = await p.verifyCredential({});
    A.eq([r.status, r.httpStatus], ['rejected', 403], 'a page at the root is not an answer: the SDK form\'s refusal stands');
    A.eq(found.has(HOST), false, 'and a page is never kept as the root');
    A.eq(await sayOrStatus(p), 'HTTP 403', 'a run reports the SDK form\'s refusal too');
  }
  {
    // the SDK form is the API and is failing (a 500 before anything has answered); the root is not there
    const HOST = newHost();
    const calls = [];
    let healthy = false;
    const api = gateway(HOST + '/v1', () => refusal(404), calls);
    const p = make(HOST, async url => { if (!healthy && String(url).startsWith(HOST + '/v1/')) { calls.push(String(url)); return refusal(500); } return api(url); });
    const r = await p.verifyCredential({});
    A.eq([r.ok, r.status, r.httpStatus], [false, 'unavailable', 500], 'both forms failed: the first form\'s answer is the one reported');
    A.eq(found.has(HOST), false, 'nothing is kept while nothing has answered');
    healthy = true; calls.length = 0;
    A.eq(await sayOrStatus(p), 'OK', 'once the API answers, the run answers');
    A.eq(runs(calls), [HOST + '/v1/messages'], 'on the SDK form, asked once');
    A.eq(found.get(HOST), HOST + '/v1', 'and the form that answered is kept');
  }
  {
    // both forms serve a page: the first one is kept, exactly as before (asked once more, then never again)
    const HOST = newHost();
    const calls = [];
    const p = make(HOST, async url => { calls.push(String(url)); return page(); });
    const r = await p.verifyCredential({});
    A.eq(r.ok, false, 'a page verifies nothing');
    A.eq(calls, [HOST + '/v1/models', HOST + '/models'], 'both forms were asked');
    calls.length = 0;
    await p.verifyCredential({});
    A.eq(calls, [HOST + '/v1/models'], 'a 2xx first form is kept as it always was: no second request after that');
  }

  // ---- 4. a refusal from the form that was only tried is never the verdict ----
  for (const status of [401, 403]) {
    // a path gateway in this adapter's own form: /messages only, no model list (404), every unknown path refused
    const calls = [];
    const BASE = newHost() + '/anthropic';
    const p = make(BASE, gateway(BASE, () => refusal(status), calls, { noList: true }));
    const r = await p.verifyCredential({});
    A.eq([r.status, r.httpStatus], ['unavailable', 404], 'no model list, unknown paths answer ' + status + ': the check reads the missing list (as v0.15.4 did), never a rejected key');
    A.eq(r.asked, [BASE + '/models', BASE + '/v1/models'], 'and names both URLs it asked');
    A.eq(found.has(BASE), false, 'nothing is kept');
    calls.length = 0;
    A.eq(await sayOrStatus(p), 'OK', 'a run on that gateway answers');
    A.eq(runs(calls), [BASE + '/messages'], 'as written, once');
    A.eq(found.get(BASE), BASE, 'and the form that answered is kept');
  }

  // ---- 5. what has answered, or is written with its version, is never second-guessed ----
  for (const status of [401, 403, 500]) {
    const HOST = newHost();
    const calls = [];
    let refuse = false;
    const api = gateway(HOST + '/v1', () => refusal(404), calls);
    const p = make(HOST, async url => { if (refuse) { calls.push(String(url)); return refusal(status); } return api(url); });
    A.eq((await p.verifyCredential({})).ok, true, 'the SDK form answers');
    A.eq(calls, [HOST + '/v1/models'], 'asked once: a healthy endpoint pays nothing');
    refuse = true; calls.length = 0;
    const r = await p.verifyCredential({});
    A.eq(r.httpStatus, status, 'a later ' + status + ' from the form that answered is the answer');
    A.eq(calls, [HOST + '/v1/models'], 'a later ' + status + ': the settled form is asked once, the other never');
    calls.length = 0;
    A.eq(await sayOrStatus(p), 'HTTP ' + status, 'a run reports it');
    A.eq(runs(calls), [HOST + '/v1/messages'], 'a later ' + status + ' on a run: one request');
  }
  for (const [name, answer] of [['401', () => refusal(401)], ['500', () => refusal(500)], ['a 200 page', page]]) {
    for (const base of [newHost() + '/custom/v1', '']) {   // '' = the default endpoint
      const calls = [];
      const p = make(base, async url => { calls.push(String(url)); return answer(); });
      await p.verifyCredential({});
      A.eq(calls, [(base || 'https://api.anthropic.com/v1') + '/models'], JSON.stringify(base) + ' answers ' + name + ': a base that ends in a version is asked once, as written');
      calls.length = 0;
      await sayOrStatus(p);
      A.eq(runs(calls), [(base || 'https://api.anthropic.com/v1') + '/messages'], JSON.stringify(base) + ' answers ' + name + ': a run asks it once too');
    }
  }

  found.clear();
  A.report('anthropic-root-base-url.test');
})().catch(e => { console.error(e); process.exitCode = 1; });
