'use strict';
/* test/helpers/mock-http.js — zero-dependency loopback (127.0.0.1:0) mock HTTP/JSON/SSE server kit.

   Exports:
     - createMockServer(routesOrHandler, opts) -> Promise<{
         url, port, host, server, requests, clearRequests, setHandler, close, sendSse
       }>
     - sendSse(res, events, opts) -> writes formatted text/event-stream events and ends res (unless keepOpen)
     - sendJson(res, status, data, headers) -> writes a JSON response */

const http = require('node:http');

const DEFAULT_HOST = '127.0.0.1';
const DESCRIPTOR_KEYS = new Set(['status', 'headers', 'body', 'json', 'text', 'sse', 'sseOptions']);

function parseQuery(searchParams) {
  const out = {};
  for (const [k, v] of searchParams.entries()) {
    if (Object.prototype.hasOwnProperty.call(out, k)) {
      if (Array.isArray(out[k])) out[k].push(v);
      else out[k] = [out[k], v];
    } else {
      out[k] = v;
    }
  }
  return out;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function tryParseJson(rawBody, contentType) {
  const trimmed = rawBody.trim();
  if (!trimmed) return { parsed: false, value: undefined, error: null };
  const isJsonCt = /application\/(?:[\w.+-]+\+)?json\b|text\/json\b/i.test(String(contentType || ''));
  const looksStructured = trimmed[0] === '{' || trimmed[0] === '[';
  if (!isJsonCt && !looksStructured) return { parsed: false, value: undefined, error: null };
  try {
    return { parsed: true, value: JSON.parse(trimmed), error: null };
  } catch (err) {
    return { parsed: false, value: undefined, error: isJsonCt ? err : null };
  }
}

function sendJson(res, status, data, headers) {
  const payload = JSON.stringify(data === undefined ? null : data);
  const outHeaders = Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload)
  }, headers || null);
  res.writeHead(status || 200, outHeaders);
  res.end(payload);
}

function formatSseEvent(ev) {
  if (typeof ev === 'string') {
    return ev.split(/\r?\n/).map(line => 'data: ' + line).join('\n') + '\n\n';
  }
  if (ev && typeof ev === 'object' && !Array.isArray(ev)) {
    let chunk = '';
    if (ev.comment !== undefined) {
      for (const line of String(ev.comment).split(/\r?\n/)) chunk += ': ' + line + '\n';
    }
    if (ev.id !== undefined) chunk += 'id: ' + String(ev.id) + '\n';
    if (ev.event !== undefined) chunk += 'event: ' + String(ev.event) + '\n';
    if (ev.retry !== undefined) chunk += 'retry: ' + String(ev.retry) + '\n';
    if (ev.data !== undefined) {
      const text = typeof ev.data === 'string' ? ev.data : JSON.stringify(ev.data);
      for (const line of text.split(/\r?\n/)) chunk += 'data: ' + line + '\n';
    }
    return chunk + '\n';
  }
  return 'data: ' + JSON.stringify(ev) + '\n\n';
}

function sendSse(res, events, opts) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const list = Array.isArray(events) ? events : (events === undefined || events === null ? [] : [events]);
  if (!res.headersSent) {
    const outHeaders = Object.assign({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive'
    }, options.headers || null);
    res.writeHead(options.status || 200, outHeaders);
    if (typeof res.flushHeaders === 'function') res.flushHeaders();
  }

  const defaultDelay = Math.max(0, Number(options.delayMs) || 0);
  const hasDelay = defaultDelay > 0 || list.some(ev => ev && typeof ev === 'object' && Number(ev.delayMs) > 0);

  if (!hasDelay) {
    for (const ev of list) {
      if (res.writableEnded || res.destroyed) break;
      res.write(formatSseEvent(ev));
    }
    if (!options.keepOpen && !res.writableEnded && !res.destroyed) res.end();
    return;
  }

  return (async () => {
    for (const ev of list) {
      if (res.writableEnded || res.destroyed) break;
      const wait = ev && typeof ev === 'object' && ev.delayMs !== undefined ? Math.max(0, Number(ev.delayMs) || 0) : defaultDelay;
      if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
      if (res.writableEnded || res.destroyed) break;
      res.write(formatSseEvent(ev));
    }
    if (!options.keepOpen && !res.writableEnded && !res.destroyed) res.end();
  })();
}

function isResponseDescriptor(val) {
  if (!val || typeof val !== 'object' || Array.isArray(val) || Buffer.isBuffer(val)) return false;
  if (typeof val.status === 'number') return true;
  if (Object.prototype.hasOwnProperty.call(val, 'sse')) return true;
  const keys = Object.keys(val);
  if (!keys.length) return false;
  const allDescriptorKeys = keys.every(k => DESCRIPTOR_KEYS.has(k));
  return allDescriptorKeys && (
    Object.prototype.hasOwnProperty.call(val, 'body') ||
    Object.prototype.hasOwnProperty.call(val, 'json') ||
    Object.prototype.hasOwnProperty.call(val, 'text') ||
    Object.prototype.hasOwnProperty.call(val, 'headers')
  );
}

async function sendResult(res, value) {
  if (res.writableEnded || res.destroyed) return;
  if (value === undefined) return;
  if (typeof value === 'string') {
    res.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Length': Buffer.byteLength(value)
    });
    res.end(value);
    return;
  }
  if (Buffer.isBuffer(value)) {
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': value.length
    });
    res.end(value);
    return;
  }
  if (isResponseDescriptor(value)) {
    if (Object.prototype.hasOwnProperty.call(value, 'sse')) {
      const sseOpts = Object.assign({ status: value.status, headers: value.headers }, value.sseOptions || null);
      await sendSse(res, value.sse, sseOpts);
      return;
    }
    const status = typeof value.status === 'number' ? value.status : 200;
    const headers = Object.assign({}, value.headers || null);
    if (Object.prototype.hasOwnProperty.call(value, 'json')) {
      sendJson(res, status, value.json, headers);
      return;
    }
    if (Object.prototype.hasOwnProperty.call(value, 'text')) {
      const str = String(value.text);
      if (!Object.keys(headers).some(k => k.toLowerCase() === 'content-type')) {
        headers['Content-Type'] = 'text/plain; charset=utf-8';
      }
      headers['Content-Length'] = Buffer.byteLength(str);
      res.writeHead(status, headers);
      res.end(str);
      return;
    }
    if (Object.prototype.hasOwnProperty.call(value, 'body')) {
      const b = value.body;
      if (b === null || b === undefined) {
        res.writeHead(status, headers);
        res.end();
        return;
      }
      if (Buffer.isBuffer(b)) {
        if (!Object.keys(headers).some(k => k.toLowerCase() === 'content-type')) {
          headers['Content-Type'] = 'application/octet-stream';
        }
        headers['Content-Length'] = b.length;
        res.writeHead(status, headers);
        res.end(b);
        return;
      }
      if (typeof b === 'string') {
        if (!Object.keys(headers).some(k => k.toLowerCase() === 'content-type')) {
          headers['Content-Type'] = 'text/plain; charset=utf-8';
        }
        headers['Content-Length'] = Buffer.byteLength(b);
        res.writeHead(status, headers);
        res.end(b);
        return;
      }
      sendJson(res, status, b, headers);
      return;
    }
    res.writeHead(status, headers);
    res.end();
    return;
  }
  sendJson(res, 200, value);
}

function lookupRoute(routes, record) {
  const method = String(record.method || 'GET').toUpperCase();
  if (Array.isArray(routes)) {
    for (const entry of routes) {
      if (!entry) continue;
      if (entry.method && String(entry.method).toUpperCase() !== method) continue;
      if (entry.path instanceof RegExp && !entry.path.test(record.pathname)) continue;
      if (typeof entry.path === 'string' && entry.path !== record.pathname) continue;
      if (typeof entry.match === 'function' && !entry.match(record)) continue;
      return { found: true, target: 'handler' in entry ? entry.handler : entry.response };
    }
    return { found: false, target: undefined };
  }
  const candidates = [
    method + ' ' + record.pathname,
    method + ' ' + record.url,
    record.pathname,
    '*'
  ];
  for (const key of candidates) {
    if (Object.prototype.hasOwnProperty.call(routes, key)) {
      return { found: true, target: routes[key] };
    }
  }
  return { found: false, target: undefined };
}

function createMockServer(routesOrHandler, opts) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const host = options.host || DEFAULT_HOST;
  const requests = [];
  const sockets = new Set();
  let active = routesOrHandler;
  let port = 0;
  let closed = false;
  let closePromise = null;

  const server = http.createServer(async (req, res) => {
    try {
      const bodyBuffer = await readBody(req);
      const rawBody = bodyBuffer.toString('utf8');
      const parsedUrl = new URL(req.url || '/', 'http://' + host + ':' + (port || 80));
      const parsedJson = tryParseJson(rawBody, req.headers['content-type']);
      const record = {
        method: req.method,
        url: req.url || '/',
        pathname: parsedUrl.pathname,
        search: parsedUrl.search,
        query: parseQuery(parsedUrl.searchParams),
        headers: Object.assign({}, req.headers),
        rawBody,
        json: parsedJson.parsed ? parsedJson.value : undefined,
        jsonError: parsedJson.error,
        body: parsedJson.parsed ? parsedJson.value : rawBody
      };
      requests.push(record);

      if (active === undefined || active === null) {
        sendJson(res, 200, { ok: true });
        return;
      }

      if (typeof active === 'function') {
        const out = await active(req, res, record);
        if (!res.writableEnded && !res.headersSent) {
          if (out !== undefined) await sendResult(res, out);
          else res.end();
        }
        return;
      }

      if (typeof active === 'object') {
        const hit = lookupRoute(active, record);
        if (!hit.found) {
          sendJson(res, 404, { error: 'Not Found', method: record.method, pathname: record.pathname });
          return;
        }
        const target = hit.target;
        if (typeof target === 'function') {
          const out = await target(req, res, record);
          if (!res.writableEnded && !res.headersSent) {
            if (out !== undefined) await sendResult(res, out);
            else res.end();
          }
          return;
        }
        await sendResult(res, target);
        return;
      }

      await sendResult(res, active);
    } catch (err) {
      if (!res.headersSent && !res.destroyed) {
        sendJson(res, 500, { error: (err && err.message) || String(err) });
      } else if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
    }
  });

  server.on('connection', socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  function clearRequests() {
    requests.length = 0;
  }

  function setHandler(nextRoutesOrHandler) {
    active = nextRoutesOrHandler;
  }

  function close() {
    if (closePromise) return closePromise;
    closed = true;
    closePromise = new Promise(resolve => {
      if (typeof server.closeIdleConnections === 'function') {
        try { server.closeIdleConnections(); } catch (_) { /* best effort on closing server */ }
      }
      for (const sock of sockets) {
        try { sock.destroy(); } catch (_) { /* best effort on closing socket */ }
      }
      sockets.clear();
      if (typeof server.closeAllConnections === 'function') {
        try { server.closeAllConnections(); } catch (_) { /* best effort on closing server */ }
      }
      if (!server.listening) {
        resolve();
        return;
      }
      server.close(() => resolve());
    });
    return closePromise;
  }

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, () => {
      server.removeListener('error', reject);
      const addr = server.address();
      port = addr && typeof addr === 'object' ? addr.port : 0;
      const url = 'http://' + host + ':' + port;
      resolve({
        url,
        port,
        host,
        server,
        requests,
        clearRequests,
        setHandler,
        close,
        sendSse,
        isClosed: () => closed
      });
    });
  });
}

module.exports = {
  createMockServer,
  sendSse,
  sendJson
};
