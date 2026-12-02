/* node test/provider.codex-reasoning-replay.test.js — KEEP THE MODEL'S REASONING BETWEEN TOOL STEPS (STARNET_CODEX_REASONING_REPLAY,
   model-quality audit 2026-11-30). With store:false the ChatGPT backend keeps nothing, so a finished reasoning item has to come back
   in the next request's input (the Codex CLI does this). Locks: (1) switch OFF = nothing captured, the next body byte-identical to
   a transcript with no reasoning; (2) switch ON = the reasoning item is parked as an opaque codex_reasoning block and replayed
   right before that turn's calls as {type, summary, encrypted_content} with NO id; (3) a block from another model is never
   replayed; (4) effort none replays nothing; (5) the env switch is read once per adapter. Zero network. */
'use strict';
const A = require('./_assert.js');
const { makeCodexProvider } = require('../sidecar/providers/codex.js');

const ev = obj => 'data: ' + JSON.stringify(obj);
const SSE = [
  ev({ type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning', id: 'rs_1' } }),
  ev({ type: 'response.output_item.done', output_index: 0, item: { type: 'reasoning', id: 'rs_1', summary: [{ type: 'summary_text', text: 'plan' }], encrypted_content: 'ENC-ONE' } }),
  ev({ type: 'response.output_item.added', output_index: 1, item: { type: 'function_call', call_id: 'call_1', name: 'fs_read' } }),
  ev({ type: 'response.function_call_arguments.delta', output_index: 1, delta: '{"path":"a.txt"}' }),
  ev({ type: 'response.output_item.done', output_index: 1, item: { type: 'function_call', call_id: 'call_1' } }),
  ev({ type: 'response.completed', response: { status: 'completed', usage: { input_tokens: 5, output_tokens: 9 } } }),
  'data: [DONE]', ''
].join('\n');
function recorder() {
  const bodies = [];
  const fetch = async (url, init) => { bodies.push(JSON.parse(init.body)); return new Response(SSE, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }); };
  return { bodies, fetch };
}
async function collect(p, req) { const out = []; for await (const e of p.stream(req)) out.push(e); return out; }
const turn1 = [{ role: 'system', content: 'sys' }, { role: 'user', content: 'read a.txt' }];
const tools = [{ type: 'function', function: { name: 'fs_read', parameters: { type: 'object', properties: { path: { type: 'string' } } } } }];
const followUp = (reasoning) => turn1.concat([
  Object.assign({ role: 'assistant', content: '', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'fs_read', arguments: '{"path":"a.txt"}' } }] }, reasoning ? { reasoning } : {}),
  { role: 'tool', tool_call_id: 'call_1', content: 'hello' }
]);

(async () => {
  // 1. OFF (the default): no reasoning event, and the follow-up body equals one built from a transcript with no reasoning at all
  {
    const r = recorder();
    const p = makeCodexProvider({ fetch: r.fetch, token: 'acc', reasoningReplay: false, reasoningEffort: 'medium' });
    const evs = await collect(p, { model: 'gpt-6-luna', messages: turn1, tools });
    A.eq(evs.filter(e => e.type === 'reasoning' && e.block).length, 0, 'off: no reasoning block is parked');
    const block = { type: 'codex_reasoning', model: 'gpt-6-luna', summary: [], encrypted_content: 'ENC-ONE' };
    await collect(p, { model: 'gpt-6-luna', messages: followUp([block]), tools });
    await collect(p, { model: 'gpt-6-luna', messages: followUp(null), tools });
    A.eq(JSON.stringify(r.bodies[1]), JSON.stringify(r.bodies[2]), 'off: a parked block changes nothing on the wire');
    A.eq(r.bodies[1].input.filter(i => i.type === 'reasoning').length, 0, 'off: no reasoning item is sent');
  }
  // 1b. the env switch, read once at build: unset = off
  {
    const before = process.env.STARNET_CODEX_REASONING_REPLAY;
    delete process.env.STARNET_CODEX_REASONING_REPLAY;
    const r = recorder();
    const p = makeCodexProvider({ fetch: r.fetch, token: 'acc', reasoningEffort: 'medium' });
    const evs = await collect(p, { model: 'gpt-6-luna', messages: turn1, tools });
    A.eq(evs.filter(e => e.type === 'reasoning' && e.block).length, 0, 'unset env: off');
    process.env.STARNET_CODEX_REASONING_REPLAY = '1';
    const r2 = recorder();
    const p2 = makeCodexProvider({ fetch: r2.fetch, token: 'acc', reasoningEffort: 'medium' });
    const evs2 = await collect(p2, { model: 'gpt-6-luna', messages: turn1, tools });
    A.eq(evs2.filter(e => e.type === 'reasoning' && e.block).length, 1, 'env 1: on');
    if (before == null) delete process.env.STARNET_CODEX_REASONING_REPLAY; else process.env.STARNET_CODEX_REASONING_REPLAY = before;
  }
  // 2. ON: parked, then replayed before the turn's call, with summary + encrypted_content and no id
  {
    const r = recorder();
    const p = makeCodexProvider({ fetch: r.fetch, token: 'acc', reasoningReplay: true, reasoningEffort: 'medium' });
    const evs = await collect(p, { model: 'gpt-6-luna', messages: turn1, tools });
    const parked = evs.filter(e => e.type === 'reasoning' && e.block).map(e => e.block);
    A.eq(parked.length, 1, 'on: one block parked');
    A.eq(parked[0].type, 'codex_reasoning', 'on: block type');
    A.eq(parked[0].model, 'gpt-6-luna', 'on: block names the model it came from');
    A.eq(parked[0].encrypted_content, 'ENC-ONE', 'on: encrypted content kept verbatim');
    A.ok(evs.find(e => e.type === 'tool_start' && e.name === 'fs_read'), 'on: the call still streams');
    A.eq(evs.find(e => e.type === 'done').finishReason, 'tool_calls', 'on: finish reason unchanged');
    await collect(p, { model: 'gpt-6-luna', messages: followUp(parked), tools });
    const input = r.bodies[1].input;
    const ri = input.findIndex(i => i.type === 'reasoning'), fi = input.findIndex(i => i.type === 'function_call');
    A.ok(ri >= 0, 'on: the reasoning item is replayed');
    A.ok(ri < fi, 'on: before the turn\'s function_call');
    A.eq(JSON.stringify(input[ri]), JSON.stringify({ type: 'reasoning', summary: [{ type: 'summary_text', text: 'plan' }], encrypted_content: 'ENC-ONE' }), 'on: exact replay shape, no id');
    A.eq(input.filter(i => i.type === 'function_call_output').length, 1, 'on: the result stays paired');
  }
  // 3. a block from another model is never replayed
  {
    const r = recorder();
    const p = makeCodexProvider({ fetch: r.fetch, token: 'acc', reasoningReplay: true, reasoningEffort: 'medium' });
    await collect(p, { model: 'gpt-6-sol', messages: followUp([{ type: 'codex_reasoning', model: 'gpt-6-luna', summary: [], encrypted_content: 'X' }]), tools });
    A.eq(r.bodies[0].input.filter(i => i.type === 'reasoning').length, 0, 'another model\'s reasoning is dropped');
  }
  // 4. effort none: nothing replayed (and no include asked)
  {
    const r = recorder();
    const p = makeCodexProvider({ fetch: r.fetch, token: 'acc', reasoningReplay: true });
    await collect(p, { model: 'gpt-6-luna', reasoningEffort: 'none', messages: followUp([{ type: 'codex_reasoning', model: 'gpt-6-luna', summary: [], encrypted_content: 'X' }]), tools });
    A.eq(r.bodies[0].input.filter(i => i.type === 'reasoning').length, 0, 'effort none: nothing replayed');
  }
  // 5. foreign blocks (Anthropic thinking parked on a turn) are never sent on this wire
  {
    const r = recorder();
    const p = makeCodexProvider({ fetch: r.fetch, token: 'acc', reasoningReplay: true, reasoningEffort: 'medium' });
    await collect(p, { model: 'gpt-6-luna', messages: followUp([{ type: 'thinking', thinking: 't', signature: 's' }]), tools });
    A.eq(r.bodies[0].input.filter(i => i.type === 'reasoning').length, 0, 'a thinking block is not a codex reasoning item');
  }
  A.report('provider.codex-reasoning-replay');
})().catch(e => { console.error(e); process.exit(1); });
