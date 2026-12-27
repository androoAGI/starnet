/* sidecar/http/sse-stream.js — UTF-8 split-chunk-safe SSE & NDJSON stream parser.

   Zero-dependency Node built-in (`string_decoder`) implementation designed to replace
   duplicated ad-hoc `buf += chunk; buf.indexOf('\n')` loops across providers and bridges:
     - Uses `StringDecoder('utf8')` so multi-byte UTF-8 code points (2/3/4-byte chars such
       as '·', CJK, emoji) split across arbitrary chunk boundaries never corrupt into U+FFFD.
     - Handles both CRLF (`\r\n`, including `\r` and `\n` split across chunks) and LF (`\n`).
     - Supports full WHATWG SSE framing (multi-line `data:` joined with `\n`, `event:`, `id:`,
       `retry:`, comment lines `:...`, `[DONE]` sentinel detection, clean EOF `flush()`),
       plus `mode: 'line'` (`perLine: true`) for single-line JSON SSE feeds that omit blank
       lines between frames.
     - Provides `createNdjsonParser`, `readSseStream` (Node Readable + Web ReadableStream +
       `AbortSignal`), and `parseSseDataJson`. */
'use strict';

const { StringDecoder } = require('string_decoder');

function toBuffer(chunk) {
  if (Buffer.isBuffer(chunk)) return chunk;
  if (ArrayBuffer.isView(chunk)) {
    return Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  }
  if (chunk instanceof ArrayBuffer) {
    return Buffer.from(chunk);
  }
  return null;
}

function normalizeLimit(maxLineBytes) {
  const n = Number(maxLineBytes);
  return (Number.isFinite(n) && n > 0) ? Math.floor(n) : 0;
}

function makeAbortError(signal) {
  if (signal && signal.reason instanceof Error) {
    const r = signal.reason;
    if (!r.name) r.name = 'AbortError';
    return r;
  }
  const err = new Error('The operation was aborted');
  err.name = 'AbortError';
  err.code = 'ABORT_ERR';
  return err;
}

function makeLineLimitError(kind, limit) {
  const err = new Error(kind + ' line exceeded maxLineBytes (' + limit + ')');
  err.code = kind === 'NDJSON' ? 'NDJSON_LINE_TOO_LONG' : 'SSE_LINE_TOO_LONG';
  return err;
}

function swallowPromise(p, onError) {
  if (p && typeof p.then === 'function') {
    p.then(undefined, (err) => {
      if (typeof onError === 'function') onError(err);
    });
  }
}

/**
 * Create a UTF-8 split-chunk-safe line splitter shared by SSE and NDJSON parsers.
 * Emits lines without trailing `\r` or `\n`, strips an optional leading UTF-8 BOM,
 * and enforces an optional `maxLineBytes` ceiling before a newline even arrives.
 */
function createLineSplitter({ kind, maxLineBytes, onLine, onError }) {
  const limit = normalizeLimit(maxLineBytes);
  let decoder = new StringDecoder('utf8');
  let buf = '';
  let dropping = false;
  let firstChunk = true;

  function reportOverflow() {
    const err = makeLineLimitError(kind, limit);
    if (typeof onError === 'function') {
      onError(err);
      return;
    }
    throw err;
  }

  function decodeChunk(chunk) {
    if (chunk == null) return '';
    if (typeof chunk === 'string') return chunk;
    const b = toBuffer(chunk);
    if (b) return b.length ? decoder.write(b) : '';
    return String(chunk);
  }

  function consumeText(text) {
    if (!text) return;
    let s = text;
    if (firstChunk) {
      firstChunk = false;
      if (s.charCodeAt(0) === 0xFEFF) s = s.slice(1);
    }
    if (!s) return;

    let pos = 0;
    while (pos < s.length) {
      const nl = s.indexOf('\n', pos);
      if (nl === -1) {
        if (!dropping) {
          buf += pos === 0 ? s : s.slice(pos);
          if (limit > 0 && Buffer.byteLength(buf, 'utf8') > limit) {
            buf = '';
            dropping = true;
            reportOverflow();
          }
        }
        return;
      }

      const segment = s.slice(pos, nl);
      pos = nl + 1;

      if (dropping) {
        dropping = false;
        buf = '';
        continue;
      }

      let line = buf ? (buf + segment) : segment;
      buf = '';
      if (line.length > 0 && line.charCodeAt(line.length - 1) === 13) {
        line = line.slice(0, -1);
      }
      if (limit > 0 && Buffer.byteLength(line, 'utf8') > limit) {
        reportOverflow();
        continue;
      }
      onLine(line);
    }
  }

  function push(chunk) {
    const text = decodeChunk(chunk);
    if (text) consumeText(text);
  }

  function flush() {
    const tail = decoder.end();
    if (tail) consumeText(tail);
    if (dropping) {
      dropping = false;
      buf = '';
      return;
    }
    if (buf.length > 0) {
      let line = buf;
      buf = '';
      if (line.charCodeAt(line.length - 1) === 13) {
        line = line.slice(0, -1);
      }
      if (limit > 0 && Buffer.byteLength(line, 'utf8') > limit) {
        reportOverflow();
        return;
      }
      onLine(line);
    }
  }

  function reset() {
    decoder = new StringDecoder('utf8');
    buf = '';
    dropping = false;
    firstChunk = true;
  }

  return { push, flush, reset };
}

/**
 * Safe JSON helper for SSE `data:` payloads.
 * Returns `{ ok, value, done, error }`.
 */
function parseSseDataJson(data) {
  const raw = typeof data === 'string' ? data.trim() : '';
  if (raw === '[DONE]') {
    return { ok: true, value: null, done: true, error: null };
  }
  if (!raw) {
    return { ok: false, value: null, done: false, error: new SyntaxError('Empty SSE data payload') };
  }
  try {
    return { ok: true, value: JSON.parse(raw), done: false, error: null };
  } catch (error) {
    return { ok: false, value: null, done: false, error };
  }
}

/**
 * Create a streaming Server-Sent Events (SSE) parser.
 *
 * Options:
 *   - onEvent(ev): called with `{ event, data, id, retry, done }`
 *   - onData(data, ev): called with the event's `data` string and full event object
 *   - onComment(comment): optional callback for `:comment` lines
 *   - onError(err): called on framing/size errors (throws if omitted)
 *   - maxLineBytes: optional max UTF-8 byte length for any single line
 *   - mode: 'event' (default, WHATWG blank-line framing joining multi-line `data:` with `\n`)
 *           or 'line' (dispatch each `data:` line immediately, for line-delimited JSON SSE)
 *   - perLine: boolean alias for `mode: 'line'`
 */
function createSseParser(opts) {
  const o = opts || {};
  const onEvent = typeof o.onEvent === 'function' ? o.onEvent : null;
  const onData = typeof o.onData === 'function' ? o.onData : null;
  const onComment = typeof o.onComment === 'function' ? o.onComment : null;
  const onError = typeof o.onError === 'function' ? o.onError : null;
  const perLine = o.perLine === true || o.mode === 'line';
  const stopOnDone = o.stopOnDone === true;

  let eventName = '';
  let dataLines = [];
  let hasData = false;
  let lastEventId = null;
  let retry = null;
  let stopped = false;

  function emitPayload(data) {
    if (stopped) return;
    const isDone = data.trim() === '[DONE]';
    const ev = {
      event: eventName || 'message',
      data,
      id: lastEventId,
      retry,
      done: isDone
    };
    eventName = '';
    retry = null;
    if (isDone && stopOnDone) stopped = true;
    if (onEvent) onEvent(ev);
    if (onData) onData(data, ev);
  }

  function dispatch() {
    if (stopped) {
      dataLines = [];
      hasData = false;
      eventName = '';
      retry = null;
      return;
    }
    if (!hasData) {
      eventName = '';
      retry = null;
      return;
    }
    const data = dataLines.join('\n');
    dataLines = [];
    hasData = false;
    emitPayload(data);
  }

  function handleLine(line) {
    if (stopped) return;
    if (line === '') {
      dispatch();
      return;
    }
    if (line.charCodeAt(0) === 58) { // ':'
      if (onComment) onComment(line.slice(1));
      return;
    }
    const colon = line.indexOf(':');
    let field;
    let value;
    if (colon === -1) {
      field = line;
      value = '';
    } else {
      field = line.slice(0, colon);
      value = line.slice(colon + 1);
      if (value.length > 0 && value.charCodeAt(0) === 32) { // single leading space per WHATWG SSE spec
        value = value.slice(1);
      }
    }

    if (field === 'data') {
      if (perLine) {
        emitPayload(value);
      } else {
        dataLines.push(value);
        hasData = true;
      }
    } else if (field === 'event') {
      eventName = value;
    } else if (field === 'id') {
      if (value.indexOf('\u0000') === -1) lastEventId = value;
    } else if (field === 'retry') {
      if (/^\d+$/.test(value)) retry = parseInt(value, 10);
    }
  }

  const splitter = createLineSplitter({
    kind: 'SSE',
    maxLineBytes: o.maxLineBytes,
    onLine: handleLine,
    onError
  });

  return {
    push(chunk) {
      if (!stopped) splitter.push(chunk);
    },
    flush() {
      if (!stopped) {
        splitter.flush();
        dispatch();
      }
    },
    reset() {
      splitter.reset();
      eventName = '';
      dataLines = [];
      hasData = false;
      lastEventId = null;
      retry = null;
      stopped = false;
    }
  };
}

/**
 * Create a streaming NDJSON (newline-delimited JSON) parser.
 *
 * Options:
 *   - onRecord(record, rawLine): called for each parsed JSON line
 *   - onError(err, rawLine): called on JSON parse failure or line-length overflow (throws if omitted)
 *   - maxLineBytes: optional max UTF-8 byte length for any single line
 */
function createNdjsonParser(opts) {
  const o = opts || {};
  const onRecord = typeof o.onRecord === 'function' ? o.onRecord : null;
  const onError = typeof o.onError === 'function' ? o.onError : null;

  function handleLine(line) {
    const trimmed = line.trim();
    if (!trimmed) return;
    let record;
    try {
      record = JSON.parse(trimmed);
    } catch (err) {
      if (onError) {
        onError(err, trimmed);
        return;
      }
      throw err;
    }
    if (onRecord) onRecord(record, trimmed);
  }

  const splitter = createLineSplitter({
    kind: 'NDJSON',
    maxLineBytes: o.maxLineBytes,
    onLine: handleLine,
    onError: onError ? (err) => onError(err, '') : null
  });

  return {
    push(chunk) {
      splitter.push(chunk);
    },
    flush() {
      splitter.flush();
    },
    reset() {
      splitter.reset();
    }
  };
}

/**
 * Consume an SSE stream (Web ReadableStream, Web Reader, Node Readable, AsyncIterable, or
 * EventEmitter data/end stream) with optional `AbortSignal`.
 *
 * Resolves to `{ events, done }` or rejects with `AbortError` when `signal` aborts.
 */
async function readSseStream(stream, opts) {
  const o = opts || {};
  const signal = o.signal || null;
  const stopOnDone = o.stopOnDone !== false;
  const onCancelError = typeof o.onCancelError === 'function' ? o.onCancelError : null;

  if (signal && signal.aborted) {
    throw makeAbortError(signal);
  }
  if (!stream) {
    return { events: 0, done: false };
  }

  let events = 0;
  let sawDone = false;

  const parser = createSseParser({
    mode: o.mode,
    perLine: o.perLine,
    stopOnDone,
    maxLineBytes: o.maxLineBytes,
    onComment: o.onComment,
    onError: o.onError,
    onEvent(ev) {
      events++;
      if (ev.done) sawDone = true;
      if (typeof o.onEvent === 'function') o.onEvent(ev);
    },
    onData: o.onData
  });

  const isWebStream = typeof stream.getReader === 'function';
  const isWebReader = !isWebStream && typeof stream.read === 'function' && typeof stream.on !== 'function';

  if (isWebStream || isWebReader) {
    const reader = isWebStream ? stream.getReader() : stream;
    let abortErr = null;
    let abortReject = null;
    const abortPromise = signal ? new Promise((_, reject) => { abortReject = reject; }) : null;
    const onAbort = () => {
      abortErr = makeAbortError(signal);
      swallowPromise(reader.cancel(abortErr), onCancelError);
      if (abortReject) abortReject(abortErr);
    };
    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      for (;;) {
        if (signal && signal.aborted) throw abortErr || makeAbortError(signal);
        const step = abortPromise
          ? await Promise.race([reader.read(), abortPromise])
          : await reader.read();
        if (signal && signal.aborted) throw abortErr || makeAbortError(signal);
        if (!step || step.done) break;
        if (step.value != null) parser.push(step.value);
        if (stopOnDone && sawDone) {
          swallowPromise(reader.cancel(), onCancelError);
          break;
        }
      }
      if (!sawDone) parser.flush();
      return { events, done: sawDone };
    } finally {
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
      if (isWebStream && typeof reader.releaseLock === 'function') {
        try { reader.releaseLock(); } catch (err) { if (onCancelError) onCancelError(err); }
      }
    }
  }

  // Node Readable or EventEmitter stream (`on('data')` / `on('end')`)
  if (typeof stream.on === 'function') {
    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        if (typeof stream.removeListener === 'function') {
          stream.removeListener('data', onChunk);
          stream.removeListener('end', onEnd);
          stream.removeListener('close', onClose);
          stream.removeListener('error', onStreamError);
        }
        if (signal && typeof signal.removeEventListener === 'function') {
          signal.removeEventListener('abort', onAbort);
        }
      };
      const finishOk = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({ events, done: sawDone });
      };
      const finishErr = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };
      const onAbort = () => {
        const err = makeAbortError(signal);
        if (typeof stream.destroy === 'function') {
          try { stream.destroy(); } catch (destroyErr) { if (onCancelError) onCancelError(destroyErr); }
        }
        finishErr(err);
      };
      const onChunk = (chunk) => {
        if (settled) return;
        try {
          parser.push(chunk);
        } catch (err) {
          if (typeof stream.destroy === 'function') {
            try { stream.destroy(); } catch (destroyErr) { if (onCancelError) onCancelError(destroyErr); }
          }
          finishErr(err);
          return;
        }
        if (stopOnDone && sawDone) {
          if (typeof stream.destroy === 'function') {
            try { stream.destroy(); } catch (destroyErr) { if (onCancelError) onCancelError(destroyErr); }
          }
          finishOk();
        }
      };
      const onEnd = () => {
        if (settled) return;
        try {
          if (!sawDone) parser.flush();
        } catch (err) {
          finishErr(err);
          return;
        }
        finishOk();
      };
      const onClose = () => {
        if (settled) return;
        if (signal && signal.aborted) {
          finishErr(makeAbortError(signal));
          return;
        }
        onEnd();
      };
      const onStreamError = (err) => {
        if (signal && signal.aborted) {
          finishErr(makeAbortError(signal));
          return;
        }
        finishErr(err);
      };

      if (signal && typeof signal.addEventListener === 'function') {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      stream.on('data', onChunk);
      stream.on('end', onEnd);
      stream.on('close', onClose);
      stream.on('error', onStreamError);
    });
  }

  // Generic AsyncIterable fallback
  if (typeof stream[Symbol.asyncIterator] === 'function') {
    const iter = stream[Symbol.asyncIterator]();
    let abortErr = null;
    let abortReject = null;
    const abortPromise = signal ? new Promise((_, reject) => { abortReject = reject; }) : null;
    const onAbort = () => {
      abortErr = makeAbortError(signal);
      if (typeof iter.return === 'function') swallowPromise(iter.return(), onCancelError);
      if (abortReject) abortReject(abortErr);
    };
    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      for (;;) {
        if (signal && signal.aborted) throw abortErr || makeAbortError(signal);
        const step = abortPromise
          ? await Promise.race([iter.next(), abortPromise])
          : await iter.next();
        if (signal && signal.aborted) throw abortErr || makeAbortError(signal);
        if (!step || step.done) break;
        if (step.value != null) parser.push(step.value);
        if (stopOnDone && sawDone) {
          if (typeof iter.return === 'function') swallowPromise(iter.return(), onCancelError);
          break;
        }
      }
      if (!sawDone) parser.flush();
      return { events, done: sawDone };
    } finally {
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
    }
  }

  throw new TypeError('readSseStream expected a ReadableStream, Node Readable, or AsyncIterable');
}

module.exports = {
  createSseParser,
  createNdjsonParser,
  readSseStream,
  parseSseDataJson
};
