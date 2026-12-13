/* node test/sse-stream.test.js — Wave 2I contract tests for sidecar/http/sse-stream.js. */
'use strict';
const { Readable, PassThrough } = require('stream');
const A = require('./_assert.js');
const {
  createSseParser,
  createNdjsonParser,
  readSseStream,
  parseSseDataJson
} = require('../sidecar/http/sse-stream.js');
const { makeAnthropicProvider } = require('../sidecar/providers/anthropic.js');

(async () => {
  // 1. UTF-8 multi-byte split-chunk safety: 2-byte ('·'), 3-byte (CJK), 4-byte (emoji)
  //    split 1 byte at a time AND split mid-codepoint across a 64 KiB boundary — zero U+FFFD.
  {
    const sample = 'middle-dot · CJK 星網中 emoji 🚀🛰️ end';
    const raw = Buffer.from('data: ' + JSON.stringify({ text: sample }) + '\n\n', 'utf8');
    const events = [];
    const p = createSseParser({ onEvent: ev => events.push(ev) });
    for (let i = 0; i < raw.length; i++) {
      // Non-zero byteOffset Uint8Array slice of 1 byte
      p.push(new Uint8Array(raw.buffer, raw.byteOffset + i, 1));
    }
    p.flush();
    A.eq(events.length, 1, '1-byte-at-a-time SSE emits one event');
    A.eq(events[0].data.indexOf('\uFFFD'), -1, 'zero U+FFFD replacement chars on 1-byte SSE splits');
    A.eq(JSON.parse(events[0].data).text, sample, 'every 2/3/4-byte UTF-8 character survives 1-byte splits');

    // 64 KiB chunk boundary cutting right through '·' (0xC2 | 0xB7) and '🚀' (0xF0 0x9F | 0x9A 0x80)
    const pad = 'a'.repeat(65536 - 'data: '.length - 1);
    const big = Buffer.from('data: ' + pad + '·🚀\n\n', 'utf8');
    const dotSplit = 65536; // lands between 0xC2 and 0xB7
    const bigEvents = [];
    const p2 = createSseParser({ onEvent: ev => bigEvents.push(ev) });
    p2.push(big.subarray(0, dotSplit));
    p2.push(big.subarray(dotSplit, dotSplit + 3)); // lands mid-emoji
    p2.push(big.subarray(dotSplit + 3));
    p2.flush();
    A.eq(bigEvents.length, 1, '64 KiB boundary split emits one event');
    A.eq(bigEvents[0].data.indexOf('\uFFFD'), -1, 'zero U+FFFD at 64 KiB boundary');
    A.ok(bigEvents[0].data.endsWith('·🚀'), 'mid-codepoint 64 KiB split preserves · and 🚀');
  }

  // 2. CRLF vs LF, including \r and \n split across chunk boundaries
  {
    const events = [];
    const p = createSseParser({ onEvent: ev => events.push(ev) });
    p.push('data: alpha\r');
    p.push('\n\r');
    p.push('\ndata: beta\n\n');
    p.push('data: gamma\r\n\r\n');
    p.flush();
    A.eq(events.map(e => e.data), ['alpha', 'beta', 'gamma'], 'handles LF, CRLF, and split \\r|\\n boundaries');
  }

  // 3. Multi-line data: assembly, single leading space stripping, event:, id:, retry:, comments, BOM
  {
    const events = [];
    const comments = [];
    const datas = [];
    const p = createSseParser({
      onEvent: ev => events.push(ev),
      onData: (d, ev) => datas.push([d, ev.event]),
      onComment: c => comments.push(c)
    });
    p.push('\uFEFF: keepalive ping\n');
    p.push('event: custom_delta\n');
    p.push('id: evt-42\n');
    p.push('retry: 2500\n');
    p.push('data: line one\n');
    p.push('data:  indented line two\n');
    p.push('data:line three\n');
    p.push('\n');
    // Second event inherits sticky lastEventId, resets eventName to 'message' and retry to null; ignores invalid retry & NUL id
    p.push('id: bad\u0000id\n');
    p.push('retry: nope\n');
    p.push('data: second\n\n');
    p.flush();

    A.eq(comments, [' keepalive ping'], 'comment lines ignored as events and forwarded to onComment');
    A.eq(events.length, 2, 'two SSE events dispatched');
    A.eq(events[0], {
      event: 'custom_delta',
      data: 'line one\n indented line two\nline three',
      id: 'evt-42',
      retry: 2500,
      done: false
    }, 'multi-line data joined with \\n, leading single space stripped, event/id/retry parsed');
    A.eq(events[1], {
      event: 'message',
      data: 'second',
      id: 'evt-42',
      retry: null,
      done: false
    }, 'event resets to message, retry resets to null, invalid id with NUL & non-numeric retry ignored');
    A.eq(datas, [
      ['line one\n indented line two\nline three', 'custom_delta'],
      ['second', 'message']
    ], 'onData receives (data, ev)');
  }

  // 4. [DONE] sentinel detection + trailing data without final newline on flush() + reset()
  {
    const events = [];
    const p = createSseParser({ onEvent: ev => events.push(ev) });
    p.push('data: {"ok":1}\n\ndata: [DONE]\n\ndata: trailing-no-nl');
    A.eq(events.length, 2, 'two blank-line-terminated events dispatched before flush');
    A.eq(events[0].done, false, 'normal event has done=false');
    A.eq(events[1].done, true, '[DONE] sentinel sets done=true');
    p.flush();
    A.eq(events.length, 3, 'flush() emits trailing unterminated data line');
    A.eq(events[2].data, 'trailing-no-nl', 'trailing data preserved cleanly on flush');

    p.reset();
    p.push('data: after-reset\n\n');
    A.eq(events.length, 4, 'reset() cleanly prepares parser for reuse');
    A.eq(events[3].data, 'after-reset', 'post-reset event parsed cleanly');
  }

  // 5. Line-oriented SSE mode (perLine / mode: 'line') for single-line JSON fixtures without blank lines
  {
    const events = [];
    const p = createSseParser({ mode: 'line', onEvent: ev => events.push(ev) });
    p.push('event: delta\ndata: {"a":1}\ndata: {"a":2}\ndata: [DONE]\n');
    p.flush();
    A.eq(events.length, 3, 'mode:line dispatches each data: line even without blank-line separators');
    A.eq(events[0].event, 'delta', 'mode:line preserves preceding event: header');
    A.eq(events[1].event, 'message', 'mode:line resets event name after dispatch');
    A.eq(events[2].done, true, 'mode:line detects [DONE]');
  }

  // 6. parseSseDataJson helper
  {
    const ok = parseSseDataJson(' {"a":1,"s":"·🚀"} ');
    A.eq(ok, { ok: true, value: { a: 1, s: '·🚀' }, done: false, error: null }, 'parseSseDataJson parses valid JSON');

    const done = parseSseDataJson(' [DONE] ');
    A.eq(done, { ok: true, value: null, done: true, error: null }, 'parseSseDataJson detects [DONE]');

    const empty = parseSseDataJson('   ');
    A.eq(empty.ok, false, 'parseSseDataJson rejects empty string');
    A.eq(empty.done, false, 'empty is not done');
    A.ok(empty.error instanceof SyntaxError, 'empty returns SyntaxError');

    const bad = parseSseDataJson('{not valid json');
    A.eq(bad.ok, false, 'parseSseDataJson catches malformed JSON');
    A.eq(bad.value, null, 'malformed JSON value is null');
    A.eq(bad.done, false, 'malformed JSON is not done');
    A.ok(bad.error instanceof SyntaxError, 'malformed JSON returns SyntaxError');
  }

  // 7. maxLineBytes guard in SSE parser (drops oversized line, reports error, resumes cleanly)
  {
    const events = [];
    const errors = [];
    const p = createSseParser({
      maxLineBytes: 20,
      onEvent: ev => events.push(ev),
      onError: err => errors.push(err)
    });
    p.push('data: ' + 'x'.repeat(30));
    p.push('more-overflow\n\ndata: ok\n\n');
    p.flush();
    A.eq(errors.length, 1, 'maxLineBytes triggers onError once for a multi-chunk oversized line');
    A.eq(errors[0].code, 'SSE_LINE_TOO_LONG', 'error carries SSE_LINE_TOO_LONG code');
    A.eq(events.map(e => e.data), ['ok'], 'subsequent valid events parse cleanly after overflow');

    const strict = createSseParser({ maxLineBytes: 10 });
    A.throws(() => strict.push('data: 123456789012345\n'), /maxLineBytes/, 'throws when onError omitted');
  }

  // 8. createNdjsonParser: UTF-8 split chunks, CRLF/LF, blank lines, trailing flush, malformed JSON onError, maxLineBytes
  {
    const records = [];
    const errs = [];
    const p = createNdjsonParser({
      onRecord: (rec, raw) => records.push({ rec, raw }),
      onError: (err, raw) => errs.push({ err, raw }),
      maxLineBytes: 128
    });
    const payload = Buffer.from(
      '{"id":1,"txt":"·中🚀"}\r\n' +
      '   \n' +
      '{bad-json\n' +
      '{"id":2,"tail":true}', // no trailing newline
      'utf8'
    );
    for (let i = 0; i < payload.length; i += 2) {
      p.push(payload.subarray(i, i + 2));
    }
    A.eq(records.length, 1, 'first record parsed before flush');
    p.flush();
    A.eq(records.length, 2, 'trailing NDJSON record without newline emitted on flush');
    A.eq(records[0].rec, { id: 1, txt: '·中🚀' }, 'NDJSON preserves split multi-byte UTF-8');
    A.eq(records[1].rec, { id: 2, tail: true }, 'trailing NDJSON record parsed cleanly');
    A.eq(errs.length, 1, 'malformed NDJSON line invokes onError');
    A.eq(errs[0].raw, '{bad-json', 'onError receives raw malformed line');
    A.ok(errs[0].err instanceof SyntaxError, 'malformed NDJSON yields SyntaxError');

    // maxLineBytes in NDJSON
    p.push('{"x":"' + 'z'.repeat(200) + '"}\n{"id":3}\n');
    A.eq(errs.length, 2, 'NDJSON maxLineBytes triggers onError');
    A.eq(errs[1].err.code, 'NDJSON_LINE_TOO_LONG', 'NDJSON overflow error code');
    A.eq(records[2].rec, { id: 3 }, 'NDJSON resumes cleanly after oversized line');

    // reset + throw when onError omitted
    p.reset();
    p.push('{"after":true}\n');
    A.eq(records[3].rec, { after: true }, 'NDJSON reset works');
    const throwing = createNdjsonParser({ onRecord: () => {} });
    A.throws(() => throwing.push('not-json\n'), SyntaxError, 'NDJSON throws on malformed JSON without onError');
  }

  // 9. readSseStream with Web ReadableStream + split UTF-8 + [DONE]
  {
    const chunks = [
      Buffer.from('event: chunk\ndata: {"s":"a·', 'utf8').subarray(0, 25), // cuts inside '·'
      Buffer.from('event: chunk\ndata: {"s":"a·', 'utf8').subarray(25),
      Buffer.from('🚀"}\n\ndata: [DONE]\n\ndata: ignored-after-done\n\n', 'utf8')
    ];
    let idx = 0;
    const webStream = new ReadableStream({
      pull(controller) {
        if (idx < chunks.length) controller.enqueue(new Uint8Array(chunks[idx++]));
        else controller.close();
      }
    });
    const got = [];
    const res = await readSseStream(webStream, { onEvent: ev => got.push(ev) });
    A.eq(res, { events: 2, done: true }, 'readSseStream returns event count and done=true on Web ReadableStream');
    A.eq(JSON.parse(got[0].data).s, 'a·🚀', 'readSseStream preserves split UTF-8 across Web ReadableStream chunks');
    A.eq(got[1].done, true, 'readSseStream stops at [DONE]');
  }

  // 10. readSseStream with Node Readable + trailing EOF flush
  {
    const pt = new PassThrough();
    const got = [];
    const reading = readSseStream(pt, { onEvent: ev => got.push(ev) });
    const buf = Buffer.from('data: node-·-中-🚀\n\ndata: eof-tail', 'utf8');
    pt.write(buf.subarray(0, 12)); // mid-'·'
    pt.write(buf.subarray(12, 16)); // mid-'中'
    pt.end(buf.subarray(16));
    const res = await reading;
    A.eq(res, { events: 2, done: false }, 'readSseStream reads Node Readable and flushes EOF');
    A.eq(got.map(e => e.data), ['node-·-中-🚀', 'eof-tail'], 'Node Readable split UTF-8 and EOF flush intact');
  }

  // 11. readSseStream with AbortSignal (pre-aborted, Web ReadableStream mid-stream, Node Readable mid-stream)
  {
    // Pre-aborted
    const pre = new AbortController();
    pre.abort();
    let preErr = null;
    try { await readSseStream(Readable.from([]), { signal: pre.signal }); } catch (e) { preErr = e; }
    A.ok(preErr && preErr.name === 'AbortError', 'pre-aborted AbortSignal rejects immediately with AbortError');

    // Web ReadableStream hanging on second pull -> aborted mid-stream
    const acWeb = new AbortController();
    let webCancelled = false;
    let firstSent = false;
    const slowWeb = new ReadableStream({
      pull(controller) {
        if (!firstSent) {
          firstSent = true;
          controller.enqueue(new TextEncoder().encode('data: first\n\n'));
          return;
        }
        return new Promise(() => {}); // hangs until cancelled
      },
      cancel() { webCancelled = true; }
    });
    const webGot = [];
    let webErr = null;
    try {
      await readSseStream(slowWeb, {
        signal: acWeb.signal,
        onEvent(ev) {
          webGot.push(ev.data);
          acWeb.abort();
        }
      });
    } catch (e) { webErr = e; }
    A.eq(webGot, ['first'], 'Web ReadableStream delivered event before abort');
    A.ok(webErr && webErr.name === 'AbortError', 'Web ReadableStream mid-stream abort rejects with AbortError');
    A.eq(webCancelled, true, 'Web ReadableStream reader cancelled on abort');

    // Node Readable hanging after first chunk -> aborted mid-stream
    const acNode = new AbortController();
    const slowNode = new PassThrough();
    const nodeGot = [];
    const nodePromise = readSseStream(slowNode, {
      signal: acNode.signal,
      onEvent(ev) {
        nodeGot.push(ev.data);
        acNode.abort();
      }
    });
    slowNode.write('data: node-first\n\n');
    let nodeErr = null;
    try { await nodePromise; } catch (e) { nodeErr = e; }
    A.eq(nodeGot, ['node-first'], 'Node Readable delivered event before abort');
    A.ok(nodeErr && nodeErr.name === 'AbortError', 'Node Readable mid-stream abort rejects with AbortError');
    A.eq(slowNode.destroyed, true, 'Node Readable destroyed on abort');
  }

  // 12. readSseStream with generic AsyncIterable
  {
    async function* gen() {
      yield Buffer.from('data: iter-1\n\n', 'utf8');
      yield Buffer.from('data: iter-2\n\n', 'utf8');
    }
    const got = [];
    const res = await readSseStream(gen(), { onEvent: ev => got.push(ev.data) });
    A.eq(res, { events: 2, done: false }, 'readSseStream supports AsyncIterable');
    A.eq(got, ['iter-1', 'iter-2'], 'AsyncIterable events delivered in order');
  }

  // 13. Deduplicated consumer proof: Anthropic provider handles split multi-byte UTF-8 SSE chunks cleanly
  {
    const frame1 = Buffer.from('data: ' + JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Star·Net 🚀' } }) + '\n', 'utf8');
    const frame2 = Buffer.from('data: ' + JSON.stringify({ type: 'message_stop' }) + '\n', 'utf8');
    const all = Buffer.concat([frame1, frame2]);
    const p = makeAnthropicProvider({
      key: 'k',
      fetch: async (url) => {
        if (/\/models$/.test(String(url))) return new Response('{"data":[]}', { status: 200 });
        let pos = 0;
        const body = new ReadableStream({
          pull(controller) {
            if (pos >= all.length) { controller.close(); return; }
            // 3-byte chunks guarantee mid-codepoint splits across 2-byte '·' and 4-byte '🚀'
            const end = Math.min(pos + 3, all.length);
            controller.enqueue(new Uint8Array(all.subarray(pos, end)));
            pos = end;
          }
        });
        return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      }
    });
    const evs = [];
    for await (const e of p.stream({ model: 'claude-test', messages: [{ role: 'user', content: 'hi' }] })) {
      evs.push(e);
    }
    A.eq(evs.filter(e => e.type === 'text').map(e => e.delta).join(''), 'Star·Net 🚀', 'Anthropic provider decodes split UTF-8 via sse-stream with zero corruption');
    A.eq(evs.find(e => e.type === 'done').finishReason, 'stop', 'Anthropic provider emits clean stop');
  }

  A.report('sse-stream.test');
})().catch(e => {
  console.error('FAIL: sse-stream.test threw -- ' + ((e && e.stack) || e));
  process.exit(1);
});
