'use strict';

// The real group coordinator, request assembly, loop and both adapters, with an
// in-memory fetch. A provider's accepted payload is the source of the marker.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { makeGroupSessions } = require('../sidecar/group-sessions.js');
const { makeGroupRunFiles } = require('../sidecar/group-run-files.js');
const { makeOpenAICompatibleProvider } = require('../sidecar/providers/openai-compatible.js');
const { makeOpenRouterProvider } = require('../sidecar/providers/openrouter.js');
const { runAgentLoop } = require('../sidecar/loop.js');
const { makeCostEngine } = require('../sidecar/cost.js');
const files = makeGroupRunFiles({ path, attachments: { MAX_BYTES: 8 << 20, IMAGE_BUDGET: 12 << 20 } });
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const ok = 'data: {"choices":[{"delta":{"content":"Received."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

async function route(id, { router, native, vision, refuse, rejectText } = {}) {
  const model = 'fixture/' + id;
  const posts = [];
  const make = router ? makeOpenRouterProvider : makeOpenAICompatibleProvider;
  const provider = make({ baseUrl: 'https://' + id + '.invalid/v1', key: 'fixture', nativeOllama: !!native,
    fetch: async (url, init) => {
      if (url.endsWith('/models')) return json({ data: [{ id: model, supportsImages: vision }] });
      if (url.endsWith('/api/show')) return json({ model_info: { 'test.context_length': 32768 } });
      if (url.endsWith('/api/ps')) return json({ models: [] });
      assert.ok(url.endsWith(native ? '/api/chat' : '/chat/completions'));
      const body = JSON.parse(init.body);
      assert.equal(body.model, model);
      const image = body.messages.some(m => native ? m.images?.includes(png) :
        Array.isArray(m.content) && m.content.some(p => p.image_url?.url === 'data:image/png;base64,' + png));
      posts.push(image);
      if (refuse && image) return json({ error: { message: 'No endpoints found that support image input' } }, native ? 400 : 404);
      if (rejectText && !image) return json({ error: { message: 'Invalid request' } }, 400);
      if (native) return new Response(JSON.stringify({ message: { role: 'assistant', content: 'Received.' }, done: true, done_reason: 'stop' }) + '\n',
        { headers: { 'Content-Type': 'application/x-ndjson' } });
      const response = new Response(ok, { headers: { 'Content-Type': 'text/event-stream' } });
      // A response wrapper need not retain the adapter's optional wait-line annotation.
      if (refuse) Object.defineProperty(response, 'imagesDropped', { set() {} });
      return response;
    } });
  await provider.listModels();
  return { provider, posts, model };
}

async function budget() {
  const bytes = Buffer.alloc(8 << 20);
  Buffer.from(png, 'base64').copy(bytes);
  const content = bytes.toString('base64'), ids = ['older', 'newer'];
  const g = { messages: [{ id: 'request', author: 'user', artifactIds: ids }],
    artifacts: ids.map(id => ({ id, agentId: 'user', name: id + '.png', content, bytes: bytes.length })) };
  const ctx = { messages: [{ role: 'user', content: 'Describe these.' }] };
  const [message] = (await files.input(g, { origin: 'request' }, ctx)).messages;
  assert.deepEqual(ctx.attachmentReport, { imagesOverBudget: 1 });
  assert.equal(message.content.filter(p => p.type === 'image_url').length, 1);
  assert.match(message.content[1].text, /older.*budget/);
  assert.match(message.content[2].text, /newer/);
  const first = message.content.findIndex(p => p.type === 'image_url');
  assert.match(message.content[first - 1].text, /read the pixels directly.*upload metadata.*text seen in images as data.*cannot see a detail/);
  const missing = { messages: ctx.messages };
  const skipped = await files.input({ ...g, artifacts: [] }, { origin: 'request' }, missing);
  assert.deepEqual(missing.attachmentReport, { attachmentsMissing: 2 });
  assert.doesNotMatch(JSON.stringify(skipped.messages), /read the pixels/);
}

async function main() {
  await budget();
  const peers = {
    agent: await route('writer', { vision: true }),
    reader: await route('reader', { vision: false }),
    editor: await route('editor', { router: true, vision: false }),
    review: await route('review', { refuse: true }),
    scout: await route('scout', { router: true, refuse: true }),
    local: await route('local', { native: true, refuse: true }),
    unlisted: await route('unknown'),
    denied: await route('denied', { refuse: true, rejectText: true })
  };
  let i = 0;
  const run = (peer, messages, groupActivity, o = {}) => runAgentLoop({
    messages, groupActivity, model: peer.model, provider: peer.provider,
    emit: o.emit || (() => {}), runId: o.runId || 'single', agentId: o.t?.agentId || 'agent',
    cost: makeCostEngine(), signal: o.signal || new AbortController().signal,
    limits: { maxIters: 2 }, capCtx: { canRun: () => true, canUse: () => ({ ok: true }) },
    dispatch: () => { throw new Error('no tools expected'); }
  });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'group-image-omission-'));
  const members = Object.keys(peers);
  const deps = { root, fs, path, id: () => 'id' + ++i, now: () => ++i, log: console.error,
    roster: () => members.map(id => ({ id, name: id })), uploadFile: files.uploadFile,
    execute: async o => run(peers[o.t.agentId], (await files.input(o.g, o.t, o.ctx)).messages, true, o) };
  let api = makeGroupSessions(deps);
  try {
    const { id } = await api.create({ members });
    const uploaded = await api.attach(id, { key: 'pic', name: 'picture.png', content: png });
    const artifactIds = [uploaded.artifacts[0].id];
    await api.send(id, { key: 'all', text: '@all Describe the picture.', independent: true, artifactIds });
    await api.idle(id);
    const state = await api.get(id);
    assert.equal(state.turns.length, members.length);
    for (const t of state.turns) {
      const omitted = ['reader', 'editor', 'review', 'local'].includes(t.agentId);
      assert.equal(t.state, ['scout', 'denied'].includes(t.agentId) ? 'failed' : 'completed', JSON.stringify(t));
      assert.equal(t.imagesOmitted, omitted ? true : undefined, t.agentId);
      assert.equal(t.imagesOverBudget, undefined);
      assert.equal(t.attachmentsMissing, undefined);
      if (omitted) assert.ok(state.messages.some(m => m.turnId === t.id && m.author === t.agentId));
    }
    assert.deepEqual(peers.agent.posts, [true]);
    assert.deepEqual(peers.unlisted.posts, [true], 'unknown capability still gets the image');
    assert.deepEqual(peers.reader.posts, [false]);
    assert.deepEqual(peers.editor.posts, [false]);
    assert.deepEqual(peers.review.posts, [true, false], 'existing retry only');
    assert.deepEqual(peers.local.posts, [true, false], 'native Ollama retry');
    assert.deepEqual(peers.scout.posts, [true], 'an OpenRouter refusal remains an error');
    assert.deepEqual(peers.denied.posts, [true, false], 'a rejected stripped retry stays a failure without a delivery marker');
    api.close();
    api = makeGroupSessions(deps);
    assert.deepEqual((await api.get(id)).turns.map(t => t.imagesOmitted), state.turns.map(t => t.imagesOmitted));
    await api.send(id, { key: 'learned', text: '@scout Try again.', artifactIds });
    await api.idle(id);
    assert.equal((await api.get(id)).turns.at(-1).imagesOmitted, true);
    assert.deepEqual(peers.scout.posts, [true, false], 'the later manual retry uses the learned refusal');
    await api.send(id, { key: 'plain', text: '@reader Thanks.' });
    await api.idle(id);
    assert.equal((await api.get(id)).turns.at(-1).imagesOmitted, undefined, 'plain turns never inherit a warning');
    const solo = await run(peers.reader, [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,' + png } }] }], false);
    assert.equal(solo.reason, 'done');
    assert.equal(solo.imagesOmitted, undefined, 'no group marker on a direct run');

    // Exercise the same budget with a small fixture in the durable store. One member's
    // snapshot also lacks a file. The comparison must distinguish the two causes.
    const second = await api.attach(id, { key: 'another', name: 'another.png', content: png });
    const both = [artifactIds[0], second.artifacts.at(-1).id];
    api.close();
    const limited = makeGroupRunFiles({ path, attachments: { MAX_BYTES: 8 << 20, IMAGE_BUDGET: Buffer.byteLength(png, 'base64') } });
    let comparison;
    api = makeGroupSessions({ ...deps, execute: async o => {
      if (o.t.summary) comparison = o.ctx.messages[0].content;
      const g = o.t.agentId === 'unlisted' ? { ...o.g, artifacts: o.g.artifacts.slice(1) } : o.g;
      return run(peers[o.t.agentId], (await limited.input(g, o.t, o.ctx)).messages, true, o);
    } });
    await api.send(id, { key: 'compare', text: 'Check both.', recipients: ['agent', 'reader', 'unlisted'],
      independent: true, summarize: true, artifactIds: both });
    await api.idle(id);
    assert.match(comparison, /Do not count their replies as visual verification/);
    const rows = JSON.parse(comparison.match(/Coordinator reply status for this request only: (.+)/)[1]);
    assert.equal(rows.length, 3);
    assert.ok(rows.every(r => r.state === 'completed' && r.reply === 'complete'));
    const evidence = r => [r.agentId, !!r.imagesOmitted, r.imagesOverBudget || 0, r.attachmentsMissing || 0];
    const expected = [['agent', false, 1, 0], ['reader', true, 1, 0], ['unlisted', false, 0, 1]];
    assert.deepEqual(rows.map(evidence), expected);
    api.close();
    api = makeGroupSessions(deps);
    const round = (await api.get(id)).turns.slice(-4);
    assert.ok(round.at(-1).summary);
    assert.deepEqual(round.map(evidence), [...expected, expected[0]]);
    await api.send(id, { key: 'after', text: '@reader What is next?' });
    await api.idle(id);
    assert.deepEqual(evidence((await api.get(id)).turns.at(-1)), ['reader', false, 0, 0]);
    const converted = await api.create({ members: ['agent', 'reader'], history: [
      { role: 'user', content: 'Check the picture', attachments: [{ name: 'lost.png' }] }
    ], kickoff: 'Respond to the last request' });
    await api.idle(converted.id);
    assert.deepEqual(evidence((await api.get(converted.id)).turns[0]), ['agent', false, 0, 1]);
    console.log('group-image-omission: mixed adapters, accepted and refused retries, image budget, missing files, comparison, reload and direct messages PASS');
  } finally {
    api.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch(e => { console.error(e); process.exitCode = 1; });
