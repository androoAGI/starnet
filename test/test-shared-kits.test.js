'use strict';
/* node test/test-shared-kits.test.js — unit tests for test/helpers/temp-dir.js
   and test/helpers/mock-http.js (Wave 6C-part2). */

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const A = require('./_assert.js');

const tempDir = require('./helpers/temp-dir.js');
const mockHttp = require('./helpers/mock-http.js');

async function testTempDirKit() {
  // 1. makeTempDir + removeTempDir
  const dir = tempDir.makeTempDir('kit-basic');
  A.ok(fs.existsSync(dir) && fs.statSync(dir).isDirectory(), 'makeTempDir creates an existing directory');
  A.ok(path.dirname(dir) === os.tmpdir(), 'makeTempDir places directory under os.tmpdir()');
  A.ok(path.basename(dir).startsWith('kit-basic-'), 'makeTempDir honors prefix (' + path.basename(dir) + ')');
  fs.mkdirSync(path.join(dir, 'nested', 'deep'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'nested', 'deep', 'file.txt'), 'hello', 'utf8');
  A.eq(tempDir.removeTempDir(dir), true, 'removeTempDir returns true on successful delete');
  A.ok(!fs.existsSync(dir), 'removeTempDir deletes nested directory tree');
  A.eq(tempDir.removeTempDir(dir), true, 'removeTempDir is idempotent on already-deleted path');

  // 2. Bounded Windows EBUSY/EPERM retry behavior
  {
    let calls = 0;
    const sleeps = [];
    const ok = tempDir.removeTempDir('fake-busy-dir', {
      maxAttempts: 5,
      delayMs: 10,
      _sleep: ms => sleeps.push(ms),
      _rmSync: () => {
        calls++;
        if (calls < 3) {
          const e = new Error('resource busy');
          e.code = calls === 1 ? 'EBUSY' : 'EPERM';
          throw e;
        }
      }
    });
    A.eq(ok, true, 'removeTempDir succeeds once transient EBUSY/EPERM clears');
    A.eq(calls, 3, 'removeTempDir retried exactly until success');
    A.eq(sleeps, [10, 20], 'removeTempDir backs off boundedly between retries');
  }

  {
    let calls = 0;
    let threw = null;
    try {
      tempDir.removeTempDir('fake-stuck-dir', {
        maxAttempts: 3,
        delayMs: 5,
        _sleep: () => {},
        _rmSync: () => {
          calls++;
          const e = new Error('still locked');
          e.code = 'EBUSY';
          throw e;
        }
      });
    } catch (err) {
      threw = err;
    }
    A.eq(calls, 3, 'removeTempDir stops after bounded maxAttempts');
    A.ok(threw && threw.code === 'EBUSY', 'removeTempDir rethrows last transient error when retries exhaust');
  }

  {
    let calls = 0;
    const res = tempDir.removeTempDir('fake-ignore-dir', {
      maxAttempts: 2,
      delayMs: 1,
      ignoreErrors: true,
      _sleep: () => {},
      _rmSync: () => {
        calls++;
        const e = new Error('locked');
        e.code = 'EPERM';
        throw e;
      }
    });
    A.eq(calls, 2, 'removeTempDir with ignoreErrors still honors maxAttempts');
    A.eq(res, false, 'removeTempDir with ignoreErrors returns false on exhausted failure');
  }

  {
    let calls = 0;
    let threw = null;
    try {
      tempDir.removeTempDir('fake-einval-dir', {
        maxAttempts: 5,
        delayMs: 1,
        _sleep: () => {},
        _rmSync: () => {
          calls++;
          const e = new Error('invalid arg');
          e.code = 'EINVAL';
          throw e;
        }
      });
    } catch (err) {
      threw = err;
    }
    A.eq(calls, 1, 'removeTempDir does not retry non-transient error codes');
    A.ok(threw && threw.code === 'EINVAL', 'removeTempDir surfaces non-transient error immediately');
  }

  // 3. withTempDir — sync success + sync throw
  let seenSyncDir = '';
  const syncVal = tempDir.withTempDir('kit-sync', d => {
    seenSyncDir = d;
    fs.writeFileSync(path.join(d, 'probe.txt'), 'ok', 'utf8');
    A.ok(fs.existsSync(d), 'withTempDir directory exists during sync callback');
    return 'sync-result';
  });
  A.eq(syncVal, 'sync-result', 'withTempDir returns synchronous callback value');
  A.ok(!fs.existsSync(seenSyncDir), 'withTempDir cleans up after sync success');

  let seenSyncErrDir = '';
  let syncCaught = null;
  try {
    tempDir.withTempDir('kit-sync-err', d => {
      seenSyncErrDir = d;
      fs.writeFileSync(path.join(d, 'probe.txt'), 'boom', 'utf8');
      throw new Error('sync-boom');
    });
  } catch (err) {
    syncCaught = err;
  }
  A.ok(syncCaught && syncCaught.message === 'sync-boom', 'withTempDir rethrows synchronous error');
  A.ok(!fs.existsSync(seenSyncErrDir), 'withTempDir cleans up after synchronous throw');

  // 4. withTempDir — async resolve + async reject
  let seenAsyncDir = '';
  const asyncVal = await tempDir.withTempDir('kit-async', async d => {
    seenAsyncDir = d;
    await new Promise(resolve => setTimeout(resolve, 5));
    fs.writeFileSync(path.join(d, 'async.txt'), 'ok', 'utf8');
    A.ok(fs.existsSync(d), 'withTempDir directory exists during async callback');
    return 42;
  });
  A.eq(asyncVal, 42, 'withTempDir resolves async callback value');
  A.ok(!fs.existsSync(seenAsyncDir), 'withTempDir cleans up after async resolution');

  let seenAsyncErrDir = '';
  let asyncCaught = null;
  try {
    await tempDir.withTempDir('kit-async-err', async d => {
      seenAsyncErrDir = d;
      await new Promise(resolve => setTimeout(resolve, 5));
      throw new Error('async-boom');
    });
  } catch (err) {
    asyncCaught = err;
  }
  A.ok(asyncCaught && asyncCaught.message === 'async-boom', 'withTempDir rethrows async rejection');
  A.ok(!fs.existsSync(seenAsyncErrDir), 'withTempDir cleans up after async rejection');

  // 5. makeIsolatedHome
  const origHome = process.env.HOME;
  const origAppData = process.env.APPDATA;
  const iso = tempDir.makeIsolatedHome('kit-home', { CUSTOM_KIT_VAR: 'isolated-1' });
  try {
    A.ok(fs.existsSync(iso.dir), 'makeIsolatedHome creates root dir');
    A.eq(iso.env.HOME, iso.dir, 'makeIsolatedHome sets HOME to isolated dir');
    A.eq(iso.env.USERPROFILE, iso.dir, 'makeIsolatedHome sets USERPROFILE to isolated dir');
    for (const key of ['APPDATA', 'LOCALAPPDATA', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME']) {
      A.ok(typeof iso.env[key] === 'string' && iso.env[key].startsWith(iso.dir),
        'makeIsolatedHome isolates ' + key + ' inside dir');
      A.ok(fs.existsSync(iso.env[key]) && fs.statSync(iso.env[key]).isDirectory(),
        'makeIsolatedHome creates ' + key + ' directory on disk');
    }
    A.eq(iso.env.CUSTOM_KIT_VAR, 'isolated-1', 'makeIsolatedHome merges extraEnv overrides');
    A.eq(process.env.HOME, origHome, 'makeIsolatedHome does not mutate process.env.HOME');
    A.eq(process.env.APPDATA, origAppData, 'makeIsolatedHome does not mutate process.env.APPDATA');
  } finally {
    iso.cleanup();
  }
  A.ok(!fs.existsSync(iso.dir), 'makeIsolatedHome cleanup removes the entire home tree');
  A.eq(iso.cleanup(), true, 'makeIsolatedHome cleanup is idempotent');
}

async function testMockHttpKit() {
  // 1. Route table: GET JSON (including { status: 'ok' } payload), query parsing, POST JSON, descriptors, 404
  const srv = await mockHttp.createMockServer({
    'GET /api/ping': { status: 'ok', version: 2 },
    'POST /api/items': (req, res, ctx) => ({
      status: 201,
      headers: { 'X-Echo': 'yes' },
      body: { received: ctx.json, tag: ctx.query.tag }
    }),
    'GET /api/events': {
      sse: [
        'plain-line',
        { id: '1', event: 'delta', data: { text: 'hello' } },
        { event: 'done', data: 'line1\nline2' }
      ]
    }
  });

  try {
    A.eq(srv.host, '127.0.0.1', 'createMockServer binds loopback 127.0.0.1');
    A.ok(Number.isInteger(srv.port) && srv.port > 0, 'createMockServer allocates an OS ephemeral port');
    A.eq(srv.url, 'http://127.0.0.1:' + srv.port, 'createMockServer exposes matching url');

    // GET + multi-value query parsing
    const r1 = await fetch(srv.url + '/api/ping?a=1&rep=x&rep=y');
    A.eq(r1.status, 200, 'GET /api/ping returns 200');
    A.eq(await r1.json(), { status: 'ok', version: 2 }, 'plain object with string status serializes as JSON');

    // POST + automatic JSON body parsing
    const r2 = await fetch(srv.url + '/api/items?tag=alpha', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'widget', count: 3 })
    });
    A.eq(r2.status, 201, 'POST /api/items returns descriptor status 201');
    A.eq(r2.headers.get('x-echo'), 'yes', 'POST /api/items preserves custom response headers');
    A.eq(await r2.json(), { received: { name: 'widget', count: 3 }, tag: 'alpha' }, 'POST /api/items receives parsed json and query');

    // Unmatched route -> 404
    const r404 = await fetch(srv.url + '/api/nope');
    A.eq(r404.status, 404, 'unmatched route returns 404');
    const j404 = await r404.json();
    A.eq(j404.pathname, '/api/nope', '404 body identifies unmatched pathname');

    // Request recording assertions
    A.eq(srv.requests.length, 3, 'server records every request');
    A.eq(srv.requests[0].method, 'GET', 'recorded GET method');
    A.eq(srv.requests[0].pathname, '/api/ping', 'recorded pathname');
    A.eq(srv.requests[0].query, { a: '1', rep: ['x', 'y'] }, 'recorded single and repeated query parameters');
    A.eq(srv.requests[1].method, 'POST', 'recorded POST method');
    A.eq(srv.requests[1].json, { name: 'widget', count: 3 }, 'recorded auto-parsed JSON body');
    A.eq(srv.requests[1].rawBody, JSON.stringify({ name: 'widget', count: 3 }), 'recorded rawBody');

    srv.clearRequests();
    A.eq(srv.requests.length, 0, 'clearRequests empties recorded requests');

    // SSE via route descriptor
    const rSse = await fetch(srv.url + '/api/events');
    A.eq(rSse.status, 200, 'SSE route returns 200');
    A.ok((rSse.headers.get('content-type') || '').includes('text/event-stream'), 'SSE route sets text/event-stream content-type');
    const sseText = await rSse.text();
    A.ok(sseText.includes('data: plain-line\n\n'), 'SSE formats string event');
    A.ok(sseText.includes('id: 1\nevent: delta\ndata: {"text":"hello"}\n\n'), 'SSE formats structured JSON event');
    A.ok(sseText.includes('event: done\ndata: line1\ndata: line2\n\n'), 'SSE formats multi-line string data');

    // setHandler -> custom function handler + direct sendSse with delay
    srv.setHandler(async (req, res, ctx) => {
      if (ctx.pathname === '/stream') {
        await mockHttp.sendSse(res, [
          { event: 'tick', data: { n: 1 }, delayMs: 5 },
          { event: 'tick', data: { n: 2 }, delayMs: 5 }
        ]);
        return;
      }
      return { custom: true, path: ctx.pathname };
    });

    const rCustom = await fetch(srv.url + '/anything');
    A.eq(await rCustom.json(), { custom: true, path: '/anything' }, 'setHandler swaps to custom function handler');

    const rStream = await fetch(srv.url + '/stream');
    const streamText = await rStream.text();
    A.ok(streamText.includes('event: tick\ndata: {"n":1}\n\n') && streamText.includes('event: tick\ndata: {"n":2}\n\n'),
      'direct sendSse streams delayed events cleanly');
  } finally {
    await srv.close();
  }

  // 2. Clean socket teardown on close() with open keep-alive & hanging SSE sockets
  const hangSrv = await mockHttp.createMockServer((req, res, ctx) => {
    if (ctx.pathname === '/hold-sse') {
      mockHttp.sendSse(res, [{ event: 'open', data: 'staying-open' }], { keepOpen: true });
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/plain', 'Connection': 'keep-alive' });
    res.end('ok');
  });

  const keepAliveAgent = new http.Agent({ keepAlive: true });
  await new Promise((resolve, reject) => {
    const req = http.get({ host: hangSrv.host, port: hangSrv.port, path: '/ka', agent: keepAliveAgent }, res => {
      res.resume();
      res.on('end', resolve);
    });
    req.on('error', reject);
  });

  // Also open a keepOpen SSE stream that never ends on its own
  const sseAbort = await new Promise((resolve, reject) => {
    const req = http.get({ host: hangSrv.host, port: hangSrv.port, path: '/hold-sse' }, res => {
      res.once('data', chunk => {
        resolve({ req, res, firstChunk: chunk.toString('utf8') });
      });
    });
    req.on('error', err => {
      // socket reset after server close is expected once we close
      if (!hangSrv.isClosed()) reject(err);
    });
  });
  A.ok(sseAbort.firstChunk.includes('event: open'), 'keepOpen SSE stream delivered initial frame before close');

  const t0 = Date.now();
  await hangSrv.close();
  const closeMs = Date.now() - t0;
  keepAliveAgent.destroy();
  sseAbort.req.destroy();
  A.ok(closeMs < 2000, 'close() tears down open keep-alive and SSE sockets promptly (' + closeMs + ' ms)');
  await hangSrv.close();
  A.eq(hangSrv.isClosed(), true, 'close() is idempotent');
}

(async () => {
  await testTempDirKit();
  await testMockHttpKit();
  A.report('test-shared-kits.test');
})().catch(err => {
  console.error(err && err.stack || err);
  process.exit(1);
});
