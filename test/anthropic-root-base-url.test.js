/* node test/anthropic-root-base-url.test.js — an Anthropic base URL that is a BARE HOST with the API at its ROOT keeps working.

   v0.15.4 asked <base>/messages and <base>/models, so a bare host worked in exactly one form: a gateway that serves the
   API at its root. #190 (test/anthropic-sdk-base-url.test.js) made a bare host ask the SDK form first (<base>/v1/...) and
   fall back to the root only on a 404. A gateway that answers the unknown /v1 path with 401, 403, 405, a 5xx or a 200
   page was then never asked at its root: every run and the key check failed, and a 401/403 was recorded as a rejected
   key.
   The rule: the adapter tells THE API ITSELF ANSWERED from SOMETHING IN FRONT OF IT ANSWERED. The API answered when the
   response is a 2xx carrying JSON or an event stream, or a refusal in Anthropic's own error envelope
   ({ type: 'error', error: { type: authentication_error | permission_error | rate_limit_error | ... } }) that is not a
   404 (the API answers a wrong path AND an unknown model with a 404, so a 404 never says which form is there).
   Locks:
     1. bare host, API at the root, whatever the gateway answers for /v1 (never Anthropic's envelope): the key verifies
        and a run answers, and the root is kept (one request per call afterwards);
     2. a run before any key check finds the root the same way;
     3. the API's own refusal is the verdict, at once: a refused key or a rate limit on the SDK form is ONE request, the
        other form is never asked, and the answer the caller reads is whole (the envelope is read from a copy);
     4. when neither form answers as the API, the first answer stands and nothing is kept: a gateway's refusal on the
        form that was only tried is never the verdict; the API's own refusal there is;
     5. a form that has answered is never second-guessed, and a versioned base is never asked twice;
     6. for the model list, a 2xx is the API's only when it carries a model list ({ data: [...] }): a health object a
        gateway serves at /v1/models asks the root, and the form that returned a real list is the one kept (0.15.5 audit). */
'use strict';
const A = require('./_assert.js');
const anthropic = require('../sidecar/providers/anthropic.js');

const LIST = { data: [{ id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet 5.5', type: 'model' }] };
const json = (obj, status) => new Response(JSON.stringify(obj), { status: status || 200, headers: { 'Content-Type': 'application/json' } });
// what THE API answers when it refuses: Anthropic's own error envelope
const apiError = (status, type, message) => json({ type: 'error', error: { type, message: message || type } }, status);
const notFound = () => apiError(404, 'not_found_error', 'Not Found');
// what SOMETHING IN FRONT OF THE API answers for a path it does not serve: never that envelope
const gatewayJson = status => json({ error: 'gateway says ' + status }, status);                                         // JSON of another shape
const gatewayTyped = status => json({ type: 'error', error: { type: 'x', message: 'gateway says ' + status } }, status); // an envelope, but no type of Anthropic's
const gatewayHtml = status => new Response('<html>gateway says ' + status + '</html>', { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
const page = () => gatewayHtml(200);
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
    if (u === root + '/models') return notFound();
    if (u === root + '/messages') return stream();
    return elsewhere();
  };
}
const runs = calls => calls.filter(u => u.endsWith('/messages'));
const make = (baseUrl, fetch) => anthropic.makeAnthropicProvider({ key: 'sk-ant-fixture', baseUrl, fetch });
async function say(p, retries) {
  let text = '';
  for await (const ev of p.stream({ model: 'claude-sonnet-5-5', messages: [{ role: 'user', content: 'hi' }], retries: retries || 0, preStreamRetries: retries || 0 })) if (ev.type === 'text') text += ev.text || ev.delta || '';
  return text;
}
// 'OK', or what the run threw: its status, and its message when asked for
async function sayOrStatus(p, retries) { try { return await say(p, retries); } catch (e) { return 'HTTP ' + (e && e.status); } }
async function sayError(p) { try { await say(p); return null; } catch (e) { return e; } }

(async () => {
  const found = anthropic._internals.rootFound;
  // every case has its own host: a catalog warm still in flight from one case can never settle the root of another
  let hosts = 0;
  const newHost = () => 'https://gateway-' + (++hosts) + '.test';
  const ELSEWHERE = [
    ['401 (JSON of another shape)', () => gatewayJson(401)], ['401 (an HTML page)', () => gatewayHtml(401)],
    ['401 (an envelope whose type is not one of Anthropic\'s)', () => gatewayTyped(401)],
    ['401 (no body)', () => new Response(null, { status: 401 })],
    ['401 (a body longer than the adapter reads)', () => new Response('x'.repeat(200000), { status: 401, headers: { 'Content-Type': 'text/plain' } })],
    ['403', () => gatewayJson(403)], ['405', () => gatewayTyped(405)], ['500', () => gatewayHtml(500)], ['502', () => gatewayHtml(502)], ['a 200 page', page]
  ];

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

  // ---- 3. the API's own refusal is the verdict, at once: the other form is never asked ----
  {
    // (a) bare host, the API under /v1, a refused key
    const HOST = newHost();
    const calls = [];
    const p = make(HOST, async url => { calls.push(String(url)); return String(url).startsWith(HOST + '/v1/') ? apiError(401, 'authentication_error', 'invalid x-api-key') : notFound(); });
    const r = await p.verifyCredential({});
    A.eq([r.status, r.httpStatus, r.error], ['rejected', 401, 'provider rejected this key (HTTP 401)'], 'a key the API refuses on the SDK form reads rejected');
    A.eq(calls, [HOST + '/v1/models'], 'the key check is ONE request: the root is never asked once the API itself has answered');
    A.eq(r.asked, [HOST + '/v1/models'], 'and the check names the one URL it asked');
    A.eq(found.has(HOST), false, 'a refusal settles nothing');
    calls.length = 0;
    const e = await sayError(p);
    A.eq([e && e.status, runs(calls)], [401, [HOST + '/v1/messages']], 'a run with that key is ONE request, and reports the 401');
    A.ok(e && /invalid x-api-key/.test(String(e.message)), 'the caller still reads the whole refusal (the envelope was read from a copy): ' + (e && e.message));
    A.ok(!calls.some(u => !u.startsWith(HOST + '/v1/')), 'nothing was sent to the root form: ' + calls.join(' '));
    calls.length = 0;
    await sayError(p);
    A.eq(runs(calls), [HOST + '/v1/messages'], 'and so is every later run, while nothing has answered');
  }
  {
    // (b) the same host, rate limited: one request per attempt of the adapter's own ladder, never the root form
    const HOST = newHost();
    const calls = [];
    const p = make(HOST, async url => { calls.push(String(url)); return String(url).startsWith(HOST + '/v1/') ? apiError(429, 'rate_limit_error', 'slow down') : notFound(); });
    const r = await p.verifyCredential({});
    A.eq([r.ok, r.httpStatus], [false, 429], 'a rate-limited key check reports the 429');
    A.eq(calls, [HOST + '/v1/models'], 'in ONE request');
    calls.length = 0;
    A.eq(await sayOrStatus(p), 'HTTP 429', 'a run with no retry left reports the 429');
    A.eq(runs(calls), [HOST + '/v1/messages'], 'in ONE request');
    calls.length = 0;
    A.eq(await sayOrStatus(p, 1), 'HTTP 429', 'a run with one retry reports the 429');
    A.eq(runs(calls), [HOST + '/v1/messages', HOST + '/v1/messages'], 'in one request per attempt');
    A.ok(!calls.some(u => !u.startsWith(HOST + '/v1/')), 'the root form is never asked: ' + calls.join(' '));
    A.eq(found.has(HOST), false, 'a rate limit settles nothing');
  }
  for (const [status, type] of [[400, 'invalid_request_error'], [401, 'authentication_error'], [402, 'billing_error'], [403, 'permission_error'], [413, 'request_too_large'],
    [429, 'rate_limit_error'], [500, 'api_error'], [504, 'timeout_error'], [529, 'overloaded_error']]) {
    // every refusal the API makes in its own name, and a page at the root that would answer anything
    const HOST = newHost();
    const calls = [];
    let healthy = false;
    const api = gateway(HOST + '/v1', page, calls);
    const p = make(HOST, async url => { if (!healthy && String(url).startsWith(HOST + '/v1/')) { calls.push(String(url)); return apiError(status, type); } return api(url); });
    const r = await p.verifyCredential({});
    A.eq([r.ok, r.httpStatus], [false, status], type + ' (' + status + '): the API\'s own answer is the one reported');
    A.eq(calls, [HOST + '/v1/models'], type + ': ONE request, the root is not asked');
    A.eq(found.has(HOST), false, type + ': nothing is kept while nothing has answered OK');
    healthy = true; calls.length = 0;
    A.eq(await sayOrStatus(p), 'OK', type + ': once the API answers, the run answers');
    A.eq(runs(calls), [HOST + '/v1/messages'], type + ': on the SDK form, asked once');
    A.eq(found.get(HOST), HOST + '/v1', type + ': and the form that answered is kept');
  }

  {
    // a Stop while the refusal's body is still arriving ends the run as a Stop: it is never read as an answer, and
    // the other form is not asked after it
    const HOST = newHost();
    const calls = [];
    const stop = new AbortController();
    const p = make(HOST, async (url, init) => {
      calls.push(String(url));
      if (!String(url).endsWith('/messages')) return notFound();
      // a 401 whose body never ends, on a connection that dies with the request's signal (as fetch's does)
      const body = new ReadableStream({ start(c) {
        c.enqueue(new TextEncoder().encode('{"type":"error",'));
        init.signal.addEventListener('abort', () => c.error(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })), { once: true });
        setTimeout(() => stop.abort(), 30);
      } });
      return new Response(body, { status: 401, headers: { 'Content-Type': 'application/json' } });
    });
    let threw = null;
    const events = [], began = Date.now();
    try { for await (const ev of p.stream({ model: 'claude-sonnet-5-5', messages: [{ role: 'user', content: 'hi' }], signal: stop.signal, retries: 0, preStreamRetries: 0 })) events.push(ev.type); } catch (e) { threw = e; }
    A.eq([threw, events], [null, []], 'a Stop during the refusal ends the stream as every Stop does: no error, no event (got ' + (threw && (threw.name + ': ' + threw.message)) + ')');
    A.ok(Date.now() - began < 3000, 'at once, not when the read of the refusal gives up');
    A.eq(runs(calls), [HOST + '/v1/messages'], 'and nothing more is sent after it');
  }

  // ---- 4. neither form answers as the API: the first answer stands, nothing is kept ----
  {
    // something in front of the SDK form refuses (not the API's envelope), and the root is not there
    const HOST = newHost();
    const calls = [];
    const p = make(HOST, async url => { calls.push(String(url)); return String(url).startsWith(HOST + '/v1/') ? gatewayJson(500) : notFound(); });
    const r = await p.verifyCredential({});
    A.eq([r.ok, r.status, r.httpStatus], [false, 'unavailable', 500], 'both forms failed: the first form\'s answer is the one reported');
    A.eq(calls, [HOST + '/v1/models', HOST + '/models'], 'both forms were asked, once each');
    A.eq(r.asked, [HOST + '/v1/models', HOST + '/models'], 'and the check names both URLs');
    A.eq(found.has(HOST), false, 'nothing is kept');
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
  for (const [name, elsewhere] of [['401 (JSON of another shape)', () => gatewayJson(401)], ['403 (JSON of another shape)', () => gatewayJson(403)],
    ['403 (an HTML page)', () => gatewayHtml(403)], ['401 (an envelope whose type is not one of Anthropic\'s)', () => gatewayTyped(401)]]) {
    // a path gateway in this adapter's own form: /messages only, no model list (404), every unknown path refused by the gateway
    const calls = [];
    const BASE = newHost() + '/anthropic';
    const p = make(BASE, gateway(BASE, elsewhere, calls, { noList: true }));
    const r = await p.verifyCredential({});
    A.eq([r.status, r.httpStatus], ['unavailable', 404], 'no model list, unknown paths answer ' + name + ': the check reads the missing list (as v0.15.4 did), never a rejected key');
    A.eq(r.asked, [BASE + '/models', BASE + '/v1/models'], 'and names both URLs it asked');
    A.eq(found.has(BASE), false, 'nothing is kept');
    calls.length = 0;
    A.eq(await sayOrStatus(p), 'OK', 'a run on that gateway answers');
    A.eq(runs(calls), [BASE + '/messages'], 'as written, once');
    A.eq(found.get(BASE), BASE, 'and the form that answered is kept');
  }
  {
    // (d) a path base written the SDK way, the API under <path>/v1, a refused key: the 404 as written asks /v1, and the
    // API's own refusal THERE is the verdict (#190: it is not hidden behind the first 404)
    const calls = [];
    const BASE = newHost() + '/sdk';
    const p = make(BASE, async url => { calls.push(String(url)); return String(url).startsWith(BASE + '/v1/') ? apiError(401, 'authentication_error', 'invalid x-api-key') : notFound(); });
    const r = await p.verifyCredential({});
    A.eq([r.status, r.httpStatus], ['rejected', 401], 'a path base, the API under /v1, a refused key: the check reads rejected');
    A.eq(calls, [BASE + '/models', BASE + '/v1/models'], 'as written first (404), then the SDK form');
    A.eq(r.asked, [BASE + '/models', BASE + '/v1/models'], 'and both URLs are named');
    A.eq(found.has(BASE), false, 'a refusal settles nothing');
    calls.length = 0;
    const e = await sayError(p);
    A.eq(e && e.status, 401, 'a run with that key reports the 401, not the 404 of the path that is not there');
    A.eq(runs(calls), [BASE + '/messages', BASE + '/v1/messages'], 'asked as written, then on the SDK form');
    A.ok(e && /invalid x-api-key/.test(String(e.message)), 'and carries the API\'s own words: ' + (e && e.message));
  }

  // ---- 5. what has answered, or is written with its version, is never second-guessed ----
  for (const [status, answer] of [[401, () => gatewayJson(401)], [403, () => gatewayHtml(403)], [500, () => gatewayJson(500)], [529, () => apiError(529, 'overloaded_error')]]) {
    const HOST = newHost();
    const calls = [];
    let refuse = false;
    const api = gateway(HOST + '/v1', notFound, calls);
    const p = make(HOST, async url => { if (refuse) { calls.push(String(url)); return answer(); } return api(url); });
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
  for (const [name, answer] of [['401', () => gatewayJson(401)], ['500', () => gatewayHtml(500)], ['a 200 page', page]]) {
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

  // ---- 6. for the model list, a 2xx is the API's only when it carries a model list (0.15.5 audit) ----
  // A gateway that serves the API at its root (the bare-host form v0.15.4 worked with) answers /v1/models with a 2xx
  // JSON of its own. Taken as the API, that kept /v1 as the root: no models, a failed key check, and every run sent to
  // /v1/messages, which is not there.
  const NOT_A_LIST = [
    ['a health object', () => json({ status: 'ok' })],
    ['a JSON array', () => json([])],
    ['an object whose data is not an array', () => json({ data: 'up' })],
    ['a health object that names no content type', () => new Response('{"status":"ok"}', { status: 200 })],
    ['a JSON type on a body that is not JSON', () => new Response('ok', { status: 200, headers: { 'Content-Type': 'application/json' } })],
    ['an empty JSON body', () => new Response('', { status: 200, headers: { 'Content-Type': 'application/json' } })]
  ];
  for (const [name, v1Models] of NOT_A_LIST) {
    const HOST = newHost();
    const calls = [];
    const api = gateway(HOST, notFound, calls);
    const fetch = async url => { if (String(url) === HOST + '/v1/models') { calls.push(String(url)); return v1Models(); } return api(url); };
    const p = make(HOST, fetch);
    const r = await p.verifyCredential({});
    A.eq([r.ok, r.status, (r.models || []).map(m => m.id)], [true, 'verified', ['claude-sonnet-5-5']], '/v1/models answers ' + name + ': the key verifies with the root\'s models (got ' + JSON.stringify([r.status, r.error]) + ')');
    A.eq(calls, [HOST + '/v1/models', HOST + '/models'], '/v1/models answers ' + name + ': the SDK form first, then the root, once each');
    A.eq(r.asked, [HOST + '/v1/models', HOST + '/models'], '/v1/models answers ' + name + ': the check reports both URLs it asked');
    A.eq(found.get(HOST), HOST, '/v1/models answers ' + name + ': the form that returned a real list is the one kept');
    calls.length = 0;
    A.eq(await sayOrStatus(p), 'OK', '/v1/models answers ' + name + ': a run answers');
    A.eq(runs(calls), [HOST + '/messages'], '/v1/models answers ' + name + ': the run goes to the root, once');
    calls.length = 0;
    A.eq((await make(HOST, fetch).listModels()).map(m => m.id), ['claude-sonnet-5-5'], '/v1/models answers ' + name + ': a later adapter lists the root\'s models');
    A.eq(calls, [HOST + '/models'], '/v1/models answers ' + name + ': from the kept root, in one request');
  }
  {
    // the model list read first (the picker, a run's catalog warm) finds the root the same way
    const HOST = newHost();
    const calls = [];
    const api = gateway(HOST, notFound, calls);
    const p = make(HOST, async url => { if (String(url) === HOST + '/v1/models') { calls.push(String(url)); return json({ status: 'ok' }); } return api(url); });
    A.eq((await p.listModels()).map(m => m.id), ['claude-sonnet-5-5'], 'a model list read before any key check: the root\'s models');
    A.eq(calls, [HOST + '/v1/models', HOST + '/models'], 'the SDK form, then the root');
    A.eq(found.get(HOST), HOST, 'and the root is kept');
  }
  {
    // a path gateway in this adapter's own form: /messages only, and a 2xx JSON of its own for every other path. The
    // SDK form's 2xx is not a model list, so it never becomes the root: runs keep going where they are served.
    const calls = [];
    const BASE = newHost() + '/anthropic';
    const p = make(BASE, gateway(BASE, () => json({ status: 'ok' }), calls, { noList: true }));
    const r = await p.verifyCredential({});
    A.eq([r.status, r.httpStatus], ['unavailable', 404], 'no model list, unknown paths answer a 2xx health object: the check reads the missing list (as v0.15.4 did)');
    A.eq(r.asked, [BASE + '/models', BASE + '/v1/models'], 'and names both URLs it asked');
    A.eq(found.has(BASE), false, 'a 2xx that is not a model list settles nothing on the form that was only tried');
    calls.length = 0;
    A.eq(await sayOrStatus(p), 'OK', 'a run on that gateway answers');
    A.eq(runs(calls), [BASE + '/messages'], 'as written, once');
  }
  {
    // neither form has a model list: the first answer stands and is kept, exactly as two pages are (section 4)
    const HOST = newHost();
    const calls = [];
    const p = make(HOST, async url => { calls.push(String(url)); return json({ status: 'ok' }); });
    const r = await p.verifyCredential({});
    A.eq([r.ok, r.status, r.httpStatus, r.error], [false, 'unverified', 200, 'provider returned no usable models for this key'], 'a health object on both forms verifies nothing, and the first answer is still read whole');
    A.eq(calls, [HOST + '/v1/models', HOST + '/models'], 'both forms were asked');
    calls.length = 0;
    await p.verifyCredential({});
    A.eq(calls, [HOST + '/v1/models'], 'a 2xx first form is kept as it always was: no second request after that');
  }
  {
    // a real list on the first form is ONE request, and the caller still reads all of it (the shape is read from a copy)
    const HOST = newHost();
    const calls = [];
    const p = make(HOST, gateway(HOST + '/v1', () => json({ status: 'ok' }), calls));
    const r = await p.verifyCredential({});
    A.eq([r.ok, (r.models || []).map(m => m.id)], [true, ['claude-sonnet-5-5']], 'a model list on the SDK form verifies with its models');
    A.eq(calls, [HOST + '/v1/models'], 'in ONE request: the root, which would answer a 2xx to anything, is never asked');
    A.eq(found.get(HOST), HOST + '/v1', 'and the SDK form is kept');
  }
  {
    // a Stop (the key check's deadline) while the list is still arriving is not an answer: the other form is not asked
    const HOST = newHost();
    const calls = [];
    const stop = new AbortController();
    const p = make(HOST, async (url, init) => {
      calls.push(String(url));
      const body = new ReadableStream({ start(c) {
        c.enqueue(new TextEncoder().encode('{"data":['));
        init.signal.addEventListener('abort', () => c.error(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })), { once: true });
        setTimeout(() => stop.abort(), 30);
      } });
      return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    const r = await p.verifyCredential({ signal: stop.signal });
    A.eq([r.ok, r.status], [false, 'unreachable'], 'a key check stopped while the list arrives reads unreachable, as it did (got ' + JSON.stringify([r.status, r.error]) + ')');
    A.eq(calls, [HOST + '/v1/models'], 'and nothing more is sent after the Stop');
    A.eq(found.has(HOST), false, 'nothing is kept');
  }

  found.clear();
  A.report('anthropic-root-base-url.test');
})().catch(e => { console.error(e); process.exitCode = 1; });
