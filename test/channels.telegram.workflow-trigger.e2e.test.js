'use strict';
// Adapted from channels.telegram.botchain.e2e.test.js. Real bot pairing, long polling,
// routing, trigger admission and both line stages. Telegram and the model are loopback fixtures.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const { createMockServer } = require('./helpers/mock-http.js');
const { seedActiveStation } = require('./helpers/station.js');
const { lineStation, publishFloor } = require('./helpers/saved-floor.js');
const { userWords } = require('./helpers/host-notes.js');

async function until(label, read) {
  const deadline = Date.now() + 20000;
  do {
    const result = await read();
    if (result) return result;
    await sleep(30);
  } while (Date.now() < deadline);
  throw new Error('Timed out waiting for ' + label);
}

test('an admitted Telegram order starts exactly one two-stage job, an unrelated message starts none', async () => {
  const updates = [], replies = [], calls = [];
  const models = ['test/model', 'writer/distinct-model'];
  let offset = 0, next = 1000;
  const server = await createMockServer(async (_req, _res, { pathname, body }) => {
    if (pathname === '/api/v1/models') return { data: models.map(id => ({
      id, context_length: 8000, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools']
    })) };
    if (pathname === '/api/v1/chat/completions') {
      const words = (body.messages || []).filter(m => m.role === 'user').map(userWords).join('\n');
      calls.push({ model: body.model, words });
      const content = words.includes('PIPELINE HANDOFF') ? 'Final order report' : 'Order summary';
      return { sse: [
        { data: { choices: [{ delta: { content } }] } },
        { data: { choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 } } },
        '[DONE]'
      ] };
    }
    if (!pathname.startsWith('/botTESTTOKEN/')) return { status: 404 };
    const method = pathname.split('/').pop();
    if (method === 'getMe') return { ok: true, result: { id: 333, is_bot: true, first_name: 'Order', username: 'OrderBot' } };
    if (method === 'getUpdates') {
      if (body.offset === -1) return { ok: true, result: [] };
      offset = Number(body.offset) || 0;
      if (!updates.length) await sleep(40);
      return { ok: true, result: updates.splice(0, 1) };
    }
    if (method === 'sendMessage') {
      replies.push(body);
      return { ok: true, result: { message_id: 5000 + replies.length } };
    }
    return { ok: true, result: true };
  });
  const env = {};
  for (const key of Object.keys(process.env)) if (/^(STARNET|SKYNET)_/.test(key)) env[key] = '';
  for (const prefix of ['STARNET_', 'SKYNET_']) {
    env[prefix + 'TELEGRAM_API_BASE'] = server.url;
    env[prefix + 'OPENROUTER_BASE'] = server.url + '/api/v1';
    env[prefix + 'OPENROUTER_KEY'] = 'sk-or-v1-workflow-fake';
    env[prefix + 'DEFAULT_MODEL'] = models[0];
    env[prefix + 'QUEST_REFRESH'] = '0';
    env[prefix + 'EDGE_TTS_PROBE'] = '0';
  }
  const fixture = SidecarFixture.create({ prefix: 'tg-workflow-', env });
  const get = async route => {
    const result = await fixture.json('GET', route);
    assert.equal(result.status, 200, route);
    return result.body;
  };
  const push = (text, messageId) => {
    const id = ++next;
    updates.push({ update_id: id, message: { message_id: messageId, date: Math.floor(Date.now() / 1000),
      chat: { id: 900, type: 'private' }, from: { id: 77, username: 'commander' }, text } });
    return id;
  };
  // Wait for the bot to acknowledge the update and for the hub to settle its durable receipt.
  // A timer alone can pass on a missing poller, or put the two messages in one Telegram text batch.
  const send = async (text, messageId) => {
    const id = push(text, messageId);
    await until('Telegram offset after ' + messageId, () => offset > id);
    await until('settled receipt ' + messageId, () => {
      const file = path.join(fixture.workspace, 'channels', 'delivery.json');
      if (!fs.existsSync(file)) return false;
      const ledger = JSON.parse(fs.readFileSync(file, 'utf8'));
      return !ledger.receipts.some(row => row.id === 'telegram:333|900|' + messageId);
    });
  };
  try {
    seedActiveStation(fixture.workspace);
    await fixture.start({ USERPROFILE: fixture.profile, HOME: fixture.profile, HERMES_HOME: path.join(fixture.profile, 'hermes') });
    const agents = ['research-agent', 'writer-agent'];
    const roster = await fixture.json('POST', '/api/roster', { agents: agents.map((agentId, i) => ({
      agentId, name: i ? 'WRITER' : 'RESEARCH', provider: 'openrouter', model: models[i]
    })), updatedAt: Date.now() });
    assert.equal(roster.status, 200);
    const bot = await fixture.deskJson('POST', '/api/channels/telegram/bots/connect', { token: 'TESTTOKEN', agentId: agents[0] });
    assert.equal(bot.status, 200, bot.body.error);
    assert.ok(bot.body.pairingCode);
    push('/pair ' + bot.body.pairingCode, 10);
    await until('owner pairing', () => replies.some(r => /owner paired/i.test(r.text)));
    const { plan } = await publishFloor(fixture, lineStation({ agents }));
    const lineId = plan.lines[0].lineId;
    const route = '/api/routing/triggers';
    const rule = await fixture.json('POST', route, { kind: 'channel', lineId, name: 'Orders', config: {
      task: 'Prepare an order brief.', channel: 'telegram', match: 'all', conditions: [
        { field: 'senderId', op: 'equals', value: '77' }, { field: 'text', op: 'startsWith', value: 'new order' }
      ]
    } });
    assert.equal(rule.status, 200, rule.body.error);
    const trigger = async () => (await get(route)).triggers.find(t => t.id === rule.body.trigger.id);
    const jobs = async () => (await get('/api/line-jobs?line=' + encodeURIComponent(lineId))).jobs;
    // Ignore the setup provider probe and pairing receipt. Only work from admitted messages counts.
    calls.length = 0;
    replies.length = 0;
    await send('Order status 15', 11);
    assert.equal((await trigger()).fires, 0);
    assert.deepEqual(await jobs(), []);
    assert.deepEqual(calls, [], 'the miss reached no model');
    assert.deepEqual(replies, [], 'a miss is silent');

    await send('New order 42', 12);
    const outcome = await until('order workflow completion', async () => (await trigger()).lastOutcome);
    assert.equal(outcome.ok, true, JSON.stringify(outcome));
    assert.equal(outcome.runs, 2);
    assert.equal((await trigger()).fires, 1);
    assert.deepEqual((await jobs()).map(j => [j.id, j.entry, j.steps]), [[outcome.jobId, 'trigger', 2]]);
    const runs = (await get('/api/runs?agent=*&limit=50')).runs.filter(row => row.streamId === outcome.streamId);
    assert.deepEqual(runs.map(r => r.agentId).sort(), agents);
    assert.deepEqual(calls.map(r => r.model), models, 'one provider call per stage, no parallel chat turn');
    assert.match(calls[0].words, /Prepare an order brief\./);
    assert.match(calls[0].words, /New order 42/);
    assert.doesNotMatch(calls[0].words, /Order status 15/);
    assert.match(calls[1].words, /Order summary/);
    await until('order acknowledgement', () => replies.length);
    assert.deepEqual(replies.map(r => String(r.chat_id)), ['900']);
    assert.match(replies[0].text, /Job received/i);

    // the list of runs is lost (both copies damaged, 12-24): the same message, delivered again after a crash, is still known by what its run wrote
    await fixture.crash();
    for (const name of ['line-jobs.json', 'line-jobs.json.bak']) fs.writeFileSync(path.join(fixture.workspace, name), '');
    const had = calls.length;
    await fixture.start({ USERPROFILE: fixture.profile, HOME: fixture.profile, HERMES_HOME: path.join(fixture.profile, 'hermes') });
    await publishFloor(fixture, lineStation({ agents }));
    assert.deepEqual(await jobs(), [], 'the list starts empty');
    await send('New order 42', 12);
    await send('New order 43', 13);
    await until('the next order', async () => (await jobs()).some(j => j.status === 'delivered'));
    assert.deepEqual([(await jobs()).length, calls.slice(had).filter(c => /New order 42/.test(c.words)).length, calls.length - had], [1, 0, 2], 'the same order is not worked on twice, a new one is');
  } finally {
    await fixture.dispose();
    await server.close();
  }
});
