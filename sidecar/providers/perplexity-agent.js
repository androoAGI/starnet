'use strict';
const UserText = require('../../frontend/app/usertext.js');

// https://docs.perplexity.ai/docs/agent-api/migrate-from-sonar/how-to
// Opt-in only. Preserve station model IDs, never replay a refused chat request on a paid search route.
const EFFORT = new Map([['sonar', 'fast'], ['sonar-pro', 'fast'], ['sonar-reasoning-pro', 'low'], ['sonar-deep-research', 'high']]);

function request(body, probe) {
  const effort = EFFORT.get(body.model);
  if (!effort) throw new Error('Perplexity Agent API requires a supported Sonar selection.');
  const input = body.messages.map(m => {
    if (!['system', 'user', 'assistant'].includes(m.role) || typeof m.content !== 'string') {
      throw new Error('Perplexity Agent API currently accepts text conversations only in StarNet.');
    }
    return { role: m.role, content: m.content };
  });
  const route = probe ? { model: 'perplexity/sonar' } : { effort };
  return { ...route, input, stream: true, ...(body.max_tokens ? { max_output_tokens: body.max_tokens } : {}) };
}

// Feed the shared SSE reader. An EOF or transport sentinel alone never proves Agent completion.
function makeReader() {
  let answered = false;
  return function read(event) {
    if (!event) return null;
    const r = event.response || {};
    if (event.type === 'response.failed' || event.type === 'error' || event.error || r.error) {
      return { json: { error: r.error || event.error || { message: event.message || 'Perplexity Agent API request failed' } } };
    }
    if (event.type === 'response.output_text.delta' && typeof event.delta === 'string' && event.delta) {
      answered = true;
      return { json: { choices: [{ delta: { content: event.delta } }] } };
    }
    if (event.type !== 'response.completed' && event.type !== 'response.incomplete') return null;
    const complete = event.type === 'response.completed' && (!r.status || r.status === 'completed');
    const limited = r.incomplete_details?.reason === 'max_output_tokens';
    if (!complete && !limited) return { json: { error: { message: 'Perplexity Agent API response incomplete' } } };
    const parts = (Array.isArray(r.output) ? r.output : [])
      .filter(item => item && item.type === 'message' && item.role === 'assistant')
      .flatMap(item => Array.isArray(item.content) ? item.content : [])
      .filter(part => part && part.type === 'output_text');
    const text = answered ? '' : UserText.flatten(parts, UserText.DIRECTIVE);
    if (!answered && !text && complete) return { json: { error: { message: 'Perplexity returned no answer text' } } };
    const u = r.usage;
    const usage = u && { prompt_tokens: u.input_tokens, completion_tokens: u.output_tokens, total_tokens: u.total_tokens };
    if (u?.cost?.currency === 'USD' && Number.isFinite(u.cost.total_cost)) usage.cost = u.cost.total_cost;
    return { last: true, json: { id: r.id, usage, choices: [{ delta: { content: text }, finish_reason: complete ? 'stop' : 'length' }] } };
  };
}

module.exports = { request, makeReader };
