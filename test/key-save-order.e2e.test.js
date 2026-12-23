/* node test/key-save-order.e2e.test.js — the station's own copy of a key follows the newest change (0.17.0 release hold, item 6).

   The desktop shell pushes a saved key to the running station and gives up after 5 seconds. A station too busy to answer still
   READS that push later: after the shell rolled it back, and after the key saved next. The replaced key was then the one every
   request used until the next restart, while the keychain and the window both had the newer one. The shell numbers its pushes
   now, and the station lets a lower number change nothing a higher one set.

   A real sidecar and a recording provider on this machine: asserts the key the NEXT REQUEST carries, never a return value.
   Then the terminal's /connect: a page that took the key and has not answered yet is never reported as "nothing was saved". */
'use strict';
const A = require('./_assert.js');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { createMockServer } = require('./helpers/mock-http.js');
const { sidecarFunctionSource } = require('./helpers/source.js');

const IPC = 'key-save-order-ipc-token-0123456789abcdef';

(async () => {
  const seen = [];
  const up = await createMockServer((req, res) => {
    if (/\/models/.test(req.url)) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ data: [{ id: 'groq-test', context_length: 8000 }] })); }
    seen.push(String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end('data: ' + JSON.stringify({ choices: [{ delta: { content: 'done' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1 } }) + '\n\ndata: [DONE]\n\n');
  });
  const env = { STARNET_IPC_TOKEN: IPC, STARNET_DESKTOP_SHELL: '1', STARNET_FULL_ACCESS: '1', GROQ_BASE_URL: up.url + '/v1', STARNET_CREDITS_URL: '', SKYNET_CREDITS_URL: '' };
  for (const n of ['GROQ_API_KEY', 'KEY_POOL_GROQ', 'DEFAULT_MODEL', 'FALLBACK_MODELS']) for (const p of ['', 'STARNET_', 'SKYNET_']) env[p + n] = '';
  const fx = SidecarFixture.create({ prefix: 'key-save-order-', env });
  const push = body => fx.request('/api/key', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-StarNet-Token': IPC }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, body: await r.json() }));
  const token = body => fx.request('/api/channels/token', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-StarNet-Token': IPC }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, body: await r.json() }));
  const nextRequest = async () => {
    seen.length = 0;
    const r = await fx.request('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agentId: 'agent', provider: 'groq', model: 'groq-test', messages: [{ role: 'user', content: 'say done' }] }) });
    await r.text();
    return seen[0] || '(no request)';
  };
  try {
    await fx.start();
    A.eq((await push({ seq: 1, provider: 'groq', key: 'groq-old' })).status, 200, 'the station takes a numbered push');
    // the shell: push 2 (the slip) times out, is rolled back by push 3, then the correction goes out as push 4; push 2 is READ last
    await push({ seq: 3, provider: 'groq', key: 'groq-old' });
    await push({ seq: 4, provider: 'groq', key: 'groq-right' });
    A.eq(await nextRequest(), 'groq-right', 'the correction is what the next request uses');
    await push({ seq: 2, provider: 'groq', key: 'groq-slip', baseUrl: '' });
    A.eq(await nextRequest(), 'groq-right', 'a given-up push that arrives late never becomes the key the next request uses');
    // the same for a removal: a late older key does not come back, and a late older removal takes nothing away
    await push({ seq: 6, provider: 'groq', key: '' });
    await push({ seq: 5, provider: 'groq', key: 'groq-removed' });
    A.eq((await push({ seq: 7, provider: 'groq', baseUrl: '' })).body.configured, false, 'a key removed stays removed');
    await push({ seq: 9, provider: 'groq', key: 'groq-again' });
    await push({ seq: 8, provider: 'groq', key: '' });
    A.eq(await nextRequest(), 'groq-again', 'a late removal takes nothing away');
    // each part has its own order: a pool pushed before the key, read after it, is not a contradiction
    A.eq((await push({ seq: 8, provider: 'groq', keyPool: ['groq-spare'] })).body.alternateCount, 1, 'spare keys pushed earlier and read later still arrive');
    // two providers never order each other, and a push without a number (an older shell) works as before
    await push({ seq: 1, provider: 'mistral', key: 'mistral-one' });
    await push({ provider: 'groq', key: 'groq-plain' });
    A.eq(await nextRequest(), 'groq-plain', 'a push without a number is taken as it always was');
    // a bot token the same way: the late older removal leaves the newer token in place
    await token({ seq: 21, channel: 'discord', token: 'bot-new' });
    A.eq((await token({ seq: 20, channel: 'discord', token: '' })).body.configured, true, 'a late older bot-token push changes nothing');
    A.eq((await token({ seq: 22, channel: 'discord', token: '' })).body.configured, false, 'and a newer one does');
  } finally { await fx.dispose(); await up.close(); }

  // /connect: the terminal's answer when the page went quiet, before and after it took the key
  const ask = async taken => {
    const slots = new Map(); let out = null;
    const make = new Function('readBody', 'normalizeProviderIdFromRegistry', 'getProviderProfile', 'providerUsesCodex', 'providerUsesDeviceOAuth', 'providerLabelOf', 'cleanProviderKey',
      'providerRequiresBaseUrl', 'providerRequiresKey', 'keyPageListening', 'DESKTOP_SHELL', 'connectSlots', 'CONNECT_SLOT_MS', 'crypto', 'stationBridge', 'providerHasCredential', 'providerRuntimeKey', 'providerRuntimeBaseUrl',
      sidecarFunctionSource('handleProviderConnect') + '\nreturn handleProviderConnect;');
    const handler = make(async () => JSON.stringify({ provider: 'groq', key: 'groq-typed' }), id => id, () => ({}), () => false, () => false, id => id, k => k,
      () => false, () => true, () => true, true, slots, 60000, require('crypto'),
      { request: async (_verb, args) => { if (taken) slots.delete(args.slot); return { ok: false, unattended: true }; } }, () => false, () => '', () => '');
    await handler({}, { writeHead: status => { out = { status }; }, end: raw => { out.body = JSON.parse(raw); } });
    return { out, left: slots.size };
  };
  const never = await ask(false), had = await ask(true);
  A.ok(/nothing was saved/.test(never.out.body.error) && never.out.status === 409, 'a window that never took the key: nothing was saved, and it says so');
  A.ok(!/nothing was saved/.test(had.out.body.error) && /look under SETTINGS/.test(had.out.body.error), 'a window that HAS the key is never reported as "nothing was saved": ' + had.out.body.error);
  A.eq([had.out.body.ok, had.out.body.code, had.left, never.left], [false, 'unconfirmed', 0, 0], 'it is no success either, and no key waits on');
  A.report('key-save-order.e2e');
})().catch(e => { console.error(e); process.exit(1); });
