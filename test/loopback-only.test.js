/* node test/loopback-only.test.js — a test station can reach this computer and nothing else (scripts/lib/loopback-only.cjs), and says what
   it was refused. No packet of this test leaves the computer either: the addresses are reserved ones (RFC 2606, RFC 5737). */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), http = require('node:http');
const { spawn } = require('node:child_process');
const PRELOAD = path.join(__dirname, '..', 'scripts', 'lib', 'loopback-only.cjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-loopback-'));

const PROBE = `
const http = require('node:http'), https = require('node:https'), net = require('node:net'), dns = require('node:dns'), dgram = require('node:dgram');
const port = +process.argv[2], out = {}, code = e => (e && ((e.cause && e.cause.code) || e.code)) || String(e);
const ask = (k, p) => p.then(v => { out[k] = v; }, e => { out[k] = code(e); });
const get = (lib, url) => new Promise((ok, no) => lib.get(url, r => { r.resume(); ok(r.statusCode); }).on('error', no));
const lead = (...to) => (h, o, cb) => o && o.all ? cb(null, to.map(address => ({ address, family: 4 }))) : cb(null, to[0], 4);
const raw = (...a) => new Promise((ok, no) => { const s = net.connect(...a); s.on('connect', () => { s.destroy(); ok('open'); }); s.on('error', no); });
(async () => {
  await Promise.all([
    ask('fetch here', fetch('http://127.0.0.1:' + port + '/').then(r => r.status)), ask('http localhost', get(http, 'http://localhost:' + port + '/')), ask('socket here', raw(port, '127.0.0.1')), ask('socket, port only', raw({ port, host: '127.0.0.1' })),
    ask('fetch out', fetch('https://station.example/pair').then(r => r.status)), ask('https out', get(https, 'https://station.example/')), ask('address out', raw(443, '192.0.2.1')), ask('options out', raw({ host: '192.0.2.2', port: 80 })),
    ask('v6 out', raw({ host: '2001:db8::1', port: 80 })), ask('allowed name', fetch('http://allowed.localhost.example:8099/').then(r => r.status)),
    ask('lookup out', new Promise((ok, no) => dns.lookup('station.example', (e, a) => e ? no(e) : ok(a)))), ask('lookup out, promise', dns.promises.lookup('station.example')), ask('resolve out', dns.promises.resolve4('station.example')),
    // a caller with its own lookup: judged by where that leads, for one address and for a list
    ask('own lookup, here', raw({ host: 'pinned.example', port, lookup: lead('127.0.0.1') })), ask('own lookup, out', raw({ host: 'pinned.example', port: 80, lookup: lead('192.0.2.4') })),
    ask('own lookup, one of two out', raw({ host: 'pinned.example', port: 80, autoSelectFamily: true, lookup: lead('127.0.0.1', '192.0.2.5') })),
    ask('lookup of an address', dns.promises.lookup('192.0.2.1').then(r => r.address)),
    ask('datagram out', new Promise((ok, no) => { const s = dgram.createSocket('udp4'); s.send(Buffer.from('x'), 9, '192.0.2.3', e => { s.close(); e ? no(e) : ok('sent'); }); }))
  ]);
  console.log(JSON.stringify(out));
})();`;

(async () => {
  const probe = path.join(dir, 'probe.cjs'), log = path.join(dir, 'net.log'); fs.writeFileSync(probe, PROBE);
  const server = http.createServer((q, r) => r.end('ok')); await new Promise(r => server.listen(0, r));
  const env = Object.assign({}, process.env, { STARNET_TEST_NET_LOG: log, STARNET_TEST_NET: '', STARNET_TEST_NET_ALLOW: '' }); delete env.NODE_OPTIONS;
  const at = Date.now(), r = await new Promise(done => { let o = '', e = ''; const p = spawn(process.execPath, ['--require', PRELOAD, probe, String(server.address().port)], { env, windowsHide: true }); p.stdout.on('data', d => { o += d; }); p.stderr.on('data', d => { e += d; }); p.on('close', c => done({ c, o, e })); });
  server.close(); server.closeAllConnections();
  A.eq(r.c, 0, 'the probe ran (' + r.e.slice(0, 300) + ')');
  const got = JSON.parse(r.o || '{}');
  A.eq([got['fetch here'], got['http localhost'], got['socket here'], got['socket, port only'], got['lookup of an address']], [200, 200, 'open', 'open', '192.0.2.1'], 'this computer is reached as always');
  A.eq(got['own lookup, here'], 'open', 'a public name that a test points at this computer is reached');
  for (const k of ['own lookup, out', 'own lookup, one of two out', 'fetch out', 'https out', 'address out', 'options out', 'v6 out', 'allowed name', 'datagram out']) A.eq(got[k], 'ENETUNREACH', k + ' fails as with no network');
  for (const k of ['lookup out', 'lookup out, promise', 'resolve out']) A.eq(got[k], 'ENOTFOUND', k + ': the name is not even asked for');
  const lines = fs.readFileSync(log, 'utf8').trim().split('\n');
  A.ok(lines.includes('[loopback-only] refused connection to station.example (' + path.basename(dir) + '/probe.cjs)') && lines.some(l => /refused lookup of station\.example/.test(l)) && lines.length === new Set(lines).size, 'every host is written down once (' + lines[0] + ')');
  A.ok(Date.now() - at < 20000, 'and nothing waits for a timeout');

  // named exceptions, and the mode that only writes down: judged on the module itself, so nothing is sent
  const judge = extra => { const p = require('node:child_process').spawnSync(process.execPath, ['-e', 'const m=require(' + JSON.stringify(PRELOAD) + ');console.log(JSON.stringify([m.outside("x","a.example"),m.outside("x","b.example"),m.outside("x","127.0.0.1"),m.outside("x","LOCALHOST."),m.outside("x","127.0.0.1.example")]))'], { env: Object.assign({}, env, extra), encoding: 'utf8', windowsHide: true }); return JSON.parse(p.stdout); };
  A.eq(judge({}), [true, true, false, false, true], 'a name that only starts like this computer is outside');
  A.eq(judge({ STARNET_TEST_NET_ALLOW: 'A.example' }), [false, true, false, false, true], 'an exception opens that host alone');
  const own = JSON.parse(require('node:child_process').spawnSync(process.execPath, ['-e', 'const m=require(' + JSON.stringify(PRELOAD) + ');m.allow("192.0.2.1");console.log(JSON.stringify([m.outside("x","a.example","192.0.2.1"),m.outside("x","192.0.2.1"),m.outside("x","a.example","192.0.2.2"),m.outside("x","a.example")]))'], { env, encoding: 'utf8', windowsHide: true }).stdout);
  A.eq(own, [false, false, true, true], 'a test can name one address for itself, and nothing else opens');
  A.eq(judge({ STARNET_TEST_NET: 'log' }), [false, false, false, false, false], 'log mode refuses nothing');
  A.ok(/let through x a\.example/.test(fs.readFileSync(log, 'utf8')), 'and an exception that was used is written down');

  const seed = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'lib', 'seed.mjs'), 'utf8');
  A.ok(/logFile = '', net = false \}\)/.test(seed) && /net === true \? \[SIDECAR\] : \['--require', join\(HERE, 'scripts', 'lib', 'loopback-only\.cjs'\), SIDECAR\]/.test(seed), 'every seeded station is started with it unless the caller opens the net by name');
  fs.rmSync(dir, { recursive: true, force: true });
  A.report('loopback-only.test');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
