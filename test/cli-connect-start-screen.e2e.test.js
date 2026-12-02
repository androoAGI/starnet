'use strict';
/* node test/cli-connect-start-screen.e2e.test.js — gh#203: the terminal's /connect reaches a StarNet desktop window that is
   still on a start screen (boot, RESUME "Enter your key to continue"), on a REAL desktop-mode sidecar (hermetic
   SidecarFixture: temp workspace + profile, STARNET_DESKTOP_SHELL with its IPC token; the test plays the window).
   Before: only the station view's feed counted as a page, so a window on RESUME — the moment a key is wanted — had the
   terminal told "its window is not loaded — open StarNet" while StarNet was open. A window on a start screen now holds a
   START feed (/api/channels/events?stage=start, frontend/app/stationcommands.js):
     1. no window: the desktop station still refuses (only its window can write the keychain): 409 open-app
     2. a window on a start screen: /connect goes to it (a one-time slot, desktop:true), it collects the key once and
        answers; the route says it was saved to the keychain by the page
     3. the start feed counts for /connect ONLY: /yolo (and /model, /personality, a phone's desk) still take their
        no-page path, since a start screen has no crew to apply them to
     4. a terminal listening on the bus with ?stage=start is not a window (it holds the station's key, not a ticket)
     5. the window gone: 409 open-app again
   Part of test:http. */
const A = require('./_assert.js');
const http = require('http');
const apitickets = require('../sidecar/apitickets.js');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const IPC = 'cli-connect-start-screen-ipc-token-0123456789';
const WINDOW_KEY = 'cli-connect-start-screen-window-key-0123456789abcdef';   // API_TOKEN: the window's key (main.rs init script)
const ENV = {
  STARNET_DESKTOP_SHELL: '1', SKYNET_DESKTOP_SHELL: '1', STARNET_IPC_TOKEN: IPC, SKYNET_IPC_TOKEN: IPC,
  STARNET_API_TOKEN: WINDOW_KEY, SKYNET_API_TOKEN: WINDOW_KEY,
  STARNET_REMOTE_RELAY: 'off', SKYNET_REMOTE_RELAY: 'off'
};
const KEY = 'gsk_start-screen-e2e-SECRET-0123456789';

// a listener on the station's bus. A WINDOW signs in with a single-use ticket minted from its key (frontend/app/apiticket.js);
// `headers` instead plays a terminal holding the station's key. onCommand sees each station.command.
function listen(fixture, query, onCommand, headers) {
  const qs = headers ? query : query + (query ? '&' : '') + 'ticket=' + encodeURIComponent(apitickets.mint(WINDOW_KEY, 'sse', apitickets.SCOPE_SSE, { now: Date.now() }));
  let raw = '';
  const req = http.request({ host: '127.0.0.1', port: fixture.port, path: '/api/channels/events' + (qs ? '?' + qs : ''), method: 'GET',
    headers: Object.assign({ Accept: 'text/event-stream', Origin: fixture.baseUrl }, headers || {}) }, res => {
    res.setEncoding('utf8'); let buf = '';
    res.on('data', d => {
      raw += d; buf += d; let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const b = buf.slice(0, i); buf = buf.slice(i + 2);
        const data = b.split('\n').filter(l => l.indexOf('data: ') === 0).map(l => l.slice(6)).join('\n');
        if (!data) continue;
        try { const j = JSON.parse(data); if (j && j.name === 'station.command') onCommand(j.payload || {}); } catch (_) {}
      }
    });
  });
  req.on('error', () => {}); req.end();
  return { raw: () => raw, close: () => { try { req.destroy(); } catch (_) {} } };
}

(async () => {
  const fixture = SidecarFixture.create({ prefix: 'sk-cli-connect-start-', env: ENV });
  try {
    await fixture.start();
    const asWindow = { headers: { 'X-StarNet-Token': WINDOW_KEY } };
    // the terminal holds what GET / serves under the shell (the client key), exactly as `starnet` reads it
    const connect = body => fixture.json('POST', '/api/providers/connect', body);
    A.eq((await fixture.json('POST', '/api/roster', { agents: [{ agentId: 'agent', name: 'Ultron', system: 'Answer briefly.', provider: 'groq', model: 'llama-3.3-70b-versatile' }], updatedAt: Date.now() }, asWindow)).status, 200, 'an agent on the roster');

    /* 1 */
    let r = await connect({ provider: 'groq', key: KEY });
    A.eq([r.status, r.body.code], [409, 'open-app'], 'no window: the desktop station refuses (only its window writes the keychain): ' + JSON.stringify(r.body));

    /* 4 */
    const terminal = listen(fixture, 'stage=start', () => {}, { 'X-StarNet-Token': fixture.token });
    await sleep(400);
    r = await connect({ provider: 'groq', key: KEY });
    A.eq([r.status, r.body.code], [409, 'open-app'], 'a terminal listening with ?stage=start is not a window');
    terminal.close();

    /* 2 */
    const seen = [];
    let take = null;
    const start = listen(fixture, 'stage=start', async cmd => {
      seen.push(cmd);
      if (cmd.verb !== 'provider.key') return;
      take = await fixture.json('POST', '/api/providers/connect/take', { slot: cmd.args.slot }, asWindow);
      take.again = (await fixture.json('POST', '/api/providers/connect/take', { slot: cmd.args.slot }, asWindow)).status;
      await fixture.json('POST', '/api/station/ack', { id: cmd.id, ok: true, result: { provider: 'groq', store: 'keychain', verified: true, endpointOnly: false } }, asWindow);
    });
    await sleep(400);
    r = await connect({ provider: 'groq', key: KEY });
    A.eq([r.status, r.body.ok, r.body.via, r.body.store], [200, true, 'page', 'keychain'], 'a window on a start screen takes /connect and saves it to the keychain: ' + JSON.stringify(r.body));
    const cmd = seen.find(c => c.verb === 'provider.key');
    A.ok(!!cmd && cmd.args.provider === 'groq' && /^[0-9a-f-]{36}$/.test(cmd.args.slot) && cmd.args.desktop === true, 'the command names the provider, a one-time slot and the desktop store');
    A.eq([take && take.status, take && take.body, take && take.again], [200, { provider: 'groq', key: KEY, baseUrl: '' }, 404], 'the window collects the key once');
    A.ok(!start.raw().includes(KEY) && !start.raw().includes('SECRET'), 'the key never rides the bus');

    /* 3 */
    const a = await fixture.json('POST', '/api/agent/approval', { agentId: 'agent', mode: 'ask' });
    A.eq([a.status, a.body.via], [200, 'roster'], 'with only a start screen up, /yolo takes its no-page path (no crew on a start screen): ' + JSON.stringify(a.body));
    A.eq(seen.filter(c => c.verb !== 'provider.key').length, 0, 'and nothing else was sent to the start screen');

    /* 5 */
    start.close();
    await sleep(300);
    r = await connect({ provider: 'groq', key: KEY });
    A.eq([r.status, r.body.code], [409, 'open-app'], 'the window gone: refused again');
    A.eq(JSON.stringify(r.body).indexOf(KEY), -1, 'no answer echoes the key');
  } catch (e) {
    A.ok(false, 'threw: ' + ((e && e.stack) || e));
  } finally {
    await fixture.stop().catch(() => {});
  }
  A.report('cli-connect-start-screen.e2e.test');
  process.exit(process.exitCode || 0);
})();
