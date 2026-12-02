/* node test/start-feed.test.js — gh#203: the desktop window takes a terminal /connect key before the station view opens.

   Commands reach the page on the station view's feed, which opens only inside World.init. A desktop window on its boot
   screen, or on RESUME asking "Enter your key to continue", heard no /connect, and the terminal was told "open StarNet"
   while StarNet was open. frontend/app/stationcommands.js now holds a START feed while the station view's feed is not
   meant to be live (World.linkState: not bridged, or paused back to a start screen):
     1. the desktop window opens it at once, signed in like every page (a fresh single-use ApiTicket) with ?stage=start
     2. it takes provider.key and nothing else; the key is saved through the app's own path and the RESUME banner re-asked
     3. a command heard on both feeds (the hand-over) runs once
     4. it closes once the station view's feed is meant to be live, and opens again when the station goes back to a start
        screen; a feed that errors signs in again with a fresh ticket (a spent ticket cannot reconnect)
     5. a browser page never opens one (with no station view, the terminal saves a browser station's key itself)
   Runs the real module in a vm with a fake EventSource, timers and loop. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'stationcommands.js'), 'utf8');

function page(o) {
  o = o || {};
  const log = { fetches: [], acks: [], saved: [], reasks: 0 };
  const sources = [], loops = [], timers = [], bus = {};
  let tickets = 0;
  const link = { bridged: false, paused: false, down: true };
  class FakeES {
    constructor(url) { this.url = url; this.closed = false; sources.push(this); }
    close() { this.closed = true; }
    emit(name, payload) { if (this.onmessage) this.onmessage({ data: JSON.stringify({ name, payload }) }); }
  }
  const ctx = {
    console, Promise, JSON, Object, Array, String, Error, Number, Boolean, Date, Math, RegExp, Map, Set,
    setTimeout: (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length; },
    clearTimeout: id => { if (timers[id - 1]) timers[id - 1].live = false; },
    setInterval: () => { throw new Error('the start feed polls through PollGate'); },
    document: { addEventListener() {} },
    EventSource: FakeES,
    ApiTicket: { sseUrl: q => '/api/channels/events?' + q + '&ticket=t' + (++tickets) },
    PollGate: { every: (fn, opts) => { loops.push({ fn, opts }); return { stop() {} }; } },
    World: { linkState: () => Object.assign({}, link) },
    U: { bus: { on: (name, fn) => { bus[name] = fn; } } },
    App: { resumeReask: () => { log.reasks++; } },
    Harness: {
      isDesktop: () => o.desktop !== false,
      setBaseUrl: () => Promise.resolve({}),
      validateAndSetKey: async (k, p) => { log.saved.push([k, p]); return { credentialVerified: true, stored: true }; }
    },
    fetch: async (u, init) => {
      const b = JSON.parse(init.body);
      log.fetches.push(u);
      if (u === '/api/station/ack') { log.acks.push(b); return { ok: true, json: async () => ({}) }; }
      if (u === '/api/providers/connect/take') return o.take !== null ? { ok: true, json: async () => ({ provider: 'anthropic', key: 'sk-ant-1', baseUrl: '' }) } : { ok: false, status: 404, json: async () => ({}) };
      return { ok: false, status: 404 };
    }
  };
  vm.createContext(ctx);
  vm.runInContext(SRC + '\n;this.StationCommands = StationCommands;', ctx);
  const SC = ctx.StationCommands;
  return {
    SC, log, sources, loops, timers, bus, link,
    live: () => sources.filter(s => !s.closed),
    tick: () => loops.forEach(l => l.fn()),
    fireRetry: () => { const t = timers.filter(x => x.live).pop(); A.ok(!!t, 'a retry is armed'); if (t) { t.live = false; t.fn(); } }
  };
}
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(r => setImmediate(r)); };
const KEY_CMD = { id: 'c1', verb: 'provider.key', args: { provider: 'anthropic', slot: 's1', desktop: true } };

(async () => {
  /* 1 */
  let p = page();
  p.SC.init();
  A.eq(p.live().length, 1, 'the desktop window opens a start feed at once, before any station view');
  A.ok(/^\/api\/channels\/events\?stage=start&ticket=t1$/.test(p.live()[0].url), 'signed in with ?stage=start and a single-use ticket: ' + (p.live()[0] || {}).url);
  A.eq(p.SC.startFeedOpen(), true, 'StationCommands says it is open');
  A.eq([p.loops.length, p.loops[0] && p.loops[0].opts.ms], [1, 2000], 'and it re-checks through PollGate (2 s, a 30 s floor while away)');

  /* 2 */
  p.live()[0].emit('station.command', KEY_CMD);
  await settle();
  A.eq(p.log.saved, [['sk-ant-1', 'anthropic']], 'a /connect key on the start feed is saved through the app\'s own path');
  A.eq(p.log.acks, [{ id: 'c1', ok: true, result: { provider: 'anthropic', store: 'keychain', verified: true, endpointOnly: false } }], '...and answered: saved to the keychain');
  A.eq(p.log.reasks, 1, '...and the RESUME banner is re-asked, so it says what the station now answers');
  p.live()[0].emit('station.command', { id: 'c2', verb: 'station.control', args: { action: 'agent.model' } });
  p.live()[0].emit('station.command', { id: 'c3', verb: 'session.open', args: {} });
  p.live()[0].emit('channel.message', { text: 'x' });
  await settle();
  A.eq(p.log.fetches.filter(u => u === '/api/station/ack').length, 1, 'every other verb is left to the station view (the station never sends them to a start screen)');

  /* 3 */
  p.bus['station.command'](KEY_CMD);
  await settle();
  A.eq(p.log.saved.length, 1, 'the same command heard again on the station view\'s feed runs once');
  p.bus['station.command']({ id: 'c4', verb: 'provider.key', args: { provider: 'anthropic', slot: 's4', desktop: true } });
  await settle();
  A.eq(p.log.saved.length, 2, 'a new command on the station view\'s feed still runs');

  /* 4 */
  p.link.bridged = true; p.link.paused = false;
  p.tick();
  A.eq([p.live().length, p.SC.startFeedOpen()], [0, false], 'it closes once the station view\'s feed is meant to be live: never two feeds (six connections a host)');
  p.tick();
  A.eq(p.sources.length, 1, 'and stays closed while the station view is up');
  p.link.paused = true;
  p.tick();
  A.eq(p.live().length, 1, 'DISCONNECT back to a start screen opens it again');
  A.ok(/ticket=t2$/.test(p.live()[0].url), '...with a fresh ticket');
  const before = p.live()[0];
  before.onerror();
  A.eq([before.closed, p.live().length], [true, 0], 'a feed that errors is closed (its spent ticket cannot sign the browser\'s own reconnect)');
  p.tick();
  A.eq(p.live().length, 0, 'no second feed beside a pending retry');
  p.fireRetry();
  A.eq(p.live().length, 1, 'the retry signs in again');
  A.ok(/ticket=t3$/.test(p.live()[0].url), '...with a fresh ticket');

  /* 5 */
  p = page({ desktop: false });
  p.SC.init();
  p.tick();
  A.eq(p.sources.length, 0, 'a browser page never opens a start feed');

  A.report('start-feed.test');
})().catch(e => { console.error(e); process.exit(1); });
