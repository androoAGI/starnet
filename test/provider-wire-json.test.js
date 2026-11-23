/* node test/provider-wire-json.test.js — a model request never carries half an emoji (support report 2026-11-22).

   Text cut by UTF-16 length can end on a lone surrogate; JSON.stringify keeps it as "\ud83d" and the provider refuses the
   whole request (Anthropic: HTTP 400 "no low surrogate in string"), every turn after, because the bad half is saved with
   the history. A. the serializer itself. B. every adapter that POSTs JSON, driven through its real stream() with a
   fetch that only records the bytes: no lone half reaches the wire, and a whole emoji arrives untouched. C. census: no
   adapter builds a request body with a bare JSON.stringify again. */
'use strict';
const fs = require('fs');
const path = require('path');
const A = require('./_assert.js');
const { wireJson, wireRepairs } = require('../sidecar/providers/wire-json.js');

const HIGH = '\ud83d', LOW = '\ude00', SMILE = '😀';
const LONE = /(?<!\\)(?:\\\\)*\\u[dD][89a-fA-F][0-9a-fA-F]{2}/;

(async () => {
  // A. the serializer
  {
    A.eq(wireJson({ a: 'plain' }), JSON.stringify({ a: 'plain' }), 'nothing to repair: byte-identical to JSON.stringify');
    A.eq(wireJson({ a: 'ok ' + SMILE }), JSON.stringify({ a: 'ok ' + SMILE }), 'a whole emoji is untouched');
    A.eq(JSON.parse(wireJson({ a: 'cut ' + HIGH })).a, 'cut �', 'a trailing high half becomes U+FFFD');
    A.eq(JSON.parse(wireJson({ a: LOW + ' start' })).a, '� start', 'a leading low half becomes U+FFFD');
    A.eq(JSON.parse(wireJson({ a: HIGH + HIGH + HIGH })).a, '���', 'back-to-back halves are all repaired in one pass');
    A.eq(wireRepairs({ a: HIGH + HIGH + HIGH }), 3, 'and counted');
    A.eq(JSON.parse(wireJson({ a: 'x' + HIGH + SMILE + LOW })).a, 'x�' + SMILE + '�', 'halves around a whole pair: only the halves change');
    const typed = 'the escape \\ud83d typed as text';
    A.eq(JSON.parse(wireJson({ a: typed })).a, typed, 'a literal backslash-u sequence a person typed is kept as text');
    A.eq(JSON.parse(wireJson({ a: '\\' + HIGH })).a, '\\�', 'a real backslash followed by a lone half: backslash kept, half repaired');
    A.eq(JSON.parse(wireJson({ a: '\\\\' + HIGH })).a, '\\\\�', 'an even run of backslashes before a lone half');
    A.eq(wireRepairs({ a: typed }), 0, 'typed text is not counted as a repair');
    A.ok(!LONE.test(wireJson({ deep: [{ k: [HIGH, { v: LOW }] }] })), 'nested values are covered');
  }

  // B. every adapter that POSTs a JSON body, through its real stream()
  {
    const { makeAnthropicProvider } = require('../sidecar/providers/anthropic.js');
    const { makeOpenRouterProvider } = require('../sidecar/providers/openrouter.js');
    const { makeOpenAICompatibleProvider } = require('../sidecar/providers/openai-compatible.js');
    const { makeGeminiProvider } = require('../sidecar/providers/gemini.js');
    const { makeCodexProvider } = require('../sidecar/providers/codex.js');
    const adapters = {
      anthropic: f => makeAnthropicProvider({ fetch: f, key: 'k' }),
      openrouter: f => makeOpenRouterProvider({ fetch: f, key: 'k' }),
      'openai-compatible': f => makeOpenAICompatibleProvider({ fetch: f, key: 'k', baseUrl: 'http://127.0.0.1:1234/v1' }),
      gemini: f => makeGeminiProvider({ fetch: f, key: 'k' }),
      codex: f => makeCodexProvider({ fetch: f, token: 'acc', reasoningEffort: 'low' })
    };
    // a tool result clipped mid-emoji, the shape the reported 400s came from, plus a whole emoji that must survive
    const messages = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'look ' + SMILE },
      { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read', arguments: '{"p":"a"}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: 'file text clipped here ' + HIGH },
      { role: 'user', content: LOW + 'next' }
    ];
    for (const [name, make] of Object.entries(adapters)) {
      const bodies = [];
      const fetchImpl = async (url, init) => {
        if (init && typeof init.body === 'string' && init.body.indexOf('clipped here') >= 0) bodies.push(init.body);
        return new Response('', { status: 400, headers: { 'Content-Type': 'application/json' } });
      };
      try { for await (const _ of make(fetchImpl).stream({ model: name === 'gemini' ? 'gemini-2.5-flash' : 'claude-test', messages, tools: [{ type: 'function', function: { name: 'read', parameters: { type: 'object', properties: {} } } }] })) { /* drain */ } }
      catch (_) { /* the 400 we answered with is fine: only the request bytes matter */ }
      A.ok(bodies.length >= 1, name + ': the request carrying the clipped text was sent');
      for (const b of bodies) {
        A.ok(!LONE.test(b), name + ': no lone surrogate escape on the wire');
        A.ok(b.indexOf('�') >= 0 || b.indexOf('\\ufffd') >= 0, name + ': the half became the replacement character');
        A.ok(b.indexOf(SMILE) >= 0, name + ': the whole emoji arrived untouched');
        JSON.parse(b);
      }
    }
  }

  // C. census: every adapter builds its request body through wireJson
  {
    const dir = path.join(__dirname, '..', 'sidecar', 'providers');
    for (const name of ['anthropic', 'openrouter', 'openai-compatible', 'gemini', 'codex']) {
      const src = fs.readFileSync(path.join(dir, name + '.js'), 'utf8');
      A.ok(/body: wireJson\(/.test(src), name + '.js sends its body through wireJson');
    }
    for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.js'))) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      A.ok(!/body: JSON\.stringify\((body|payload)\)/.test(src), f + ' has no bare JSON.stringify request body');
    }
  }

  A.report('provider-wire-json.test');
})().catch(e => { console.error(e); process.exit(1); });
