/* node test/http-router.test.js — Wave 0B contract tests for sidecar/http/router.js. */
'use strict';
const A = require('./_assert.js');
const { createRouter } = require('../sidecar/http/router.js');

function fakeRes() {
  return {
    headersSent: false, status: 0, headers: null, body: null,
    writeHead(status, headers) { this.status = status; this.headers = headers || {}; this.headersSent = true; return this; },
    end(body) { this.body = body === undefined ? '' : String(body); }
  };
}

// 1. Legacy + declarative routes dispatch cleanly and share exact precedence
{
  const router = createRouter({
    ctx: { tag: 'ctx-ok' },
    fallback: () => 'fallback',
    routes: [
      { m: 'GET', exact: '/api/ping', h: () => 'ping' },
      { method: 'GET', match: { qsplit: '/api/items' }, auth: 'api', handler: (req, res, gm, ctx) => 'items:' + ctx.tag },
      { method: ['GET', 'POST'], exact: '/api/dual', handler: req => 'dual:' + req.method }
    ]
  });
  A.eq(router.dispatch({ method: 'GET', url: '/api/ping' }, fakeRes()), 'ping', 'legacy exact route dispatches');
  A.eq(router.dispatch({ method: 'GET', url: '/api/items?page=2' }, fakeRes()), 'items:ctx-ok', 'declarative qsplit route receives ctx');
  A.eq(router.dispatch({ method: 'POST', url: '/api/dual' }, fakeRes()), 'dual:POST', 'multi-method declarative route dispatches');
  A.eq(router.dispatch({ method: 'GET', url: '/nope' }, fakeRes()), 'fallback', 'unmatched route invokes fallback');
}

// 2. Wildcard precedence preserved WITHOUT breaking O(1) exact/qsplit dispatch after wildcards
{
  let wildCalls = 0;
  const router = createRouter({
    routes: [
      { m: 'GET', exact: '/api/save/conflicts', h: () => 'conflicts' },
      { m: 'GET', qprefix: '/api/save', h: () => { wildCalls++; return 'save-prefix'; } },
      { m: 'GET', exact: '/api/save/shadowed', h: () => 'never-reached' },
      { m: 'GET', exact: '/api/later-exact', h: () => 'later-exact' },
      { m: 'GET', rx: /^\/api\/rx\/([a-z]+)$/, h: (req, res, gm) => 'rx:' + gm[1] }
    ]
  });
  A.eq(router.dispatch({ method: 'GET', url: '/api/save/conflicts' }, fakeRes()), 'conflicts', 'exact before prefix wins');
  A.eq(router.dispatch({ method: 'GET', url: '/api/save/shadowed' }, fakeRes()), 'save-prefix', 'earlier prefix still beats later exact under it');
  A.eq(router.dispatch({ method: 'GET', url: '/api/later-exact' }, fakeRes()), 'later-exact', 'exact after prefix matches cleanly');
  A.eq(router.dispatch({ method: 'GET', url: '/api/rx/hello' }, fakeRes()), 'rx:hello', 'regex route passes match groups');
  A.eq(wildCalls, 1, 'earlier wildcard ran only for the shadowed URL');
}

// 3. Declarative auth: 'ipc' and auth: 'desk' guards enforce before handler execution
{
  let ran = 0;
  const router = createRouter({
    ipcTokenOk: req => req.headers && req.headers['x-ipc'] === 'ok',
    deskGate: (req, res, action) => {
      if (req.headers && req.headers['x-desk'] === 'ok') return true;
      res.writeHead(403, { 'X-StarNet-Code': 'desk_confirm_required' });
      res.end(JSON.stringify({ ok: false, action }));
      return false;
    },
    routes: [
      { method: 'POST', exact: '/api/internal', auth: 'ipc', handler: () => { ran++; return 'ipc-ok'; } },
      { method: 'POST', exact: '/api/raise', auth: 'desk', desk: { action: 'raise-test', scope: 'all' }, handler: () => { ran++; return 'desk-ok'; } }
    ]
  });

  const r1 = fakeRes();
  router.dispatch({ method: 'POST', url: '/api/internal', headers: {} }, r1);
  A.eq([r1.status, r1.headers['X-StarNet-Code'], ran], [403, 'forbidden', 0], 'ipc auth blocks missing IPC token before handler');

  const r2 = fakeRes();
  A.eq(router.dispatch({ method: 'POST', url: '/api/internal', headers: { 'x-ipc': 'ok' } }, r2), 'ipc-ok', 'ipc auth allows valid IPC token');

  const r3 = fakeRes();
  router.dispatch({ method: 'POST', url: '/api/raise', headers: {} }, r3);
  A.eq([r3.status, ran], [403, 1], 'desk auth blocks when deskGate refuses');

  const r4 = fakeRes();
  A.eq(router.dispatch({ method: 'POST', url: '/api/raise', headers: { 'x-desk': 'ok' } }, r4), 'desk-ok', 'desk auth allows when deskGate approves');
}

// 4. Runtime descriptor introspection
{
  function handleAlpha() {}
  const router = createRouter({
    routes: [
      { method: 'POST', exact: '/api/alpha', auth: 'desk', bodyLimit: 4096, handler: handleAlpha }
    ]
  });
  A.eq(router.descriptors(), [{
    index: 0, methods: ['POST'], kind: 'exact', pattern: '/api/alpha',
    auth: 'desk', bodyLimit: 4096, name: 'handleAlpha'
  }], 'descriptors() exposes normalized route metadata for runtime introspection');
}

A.report('http-router');
