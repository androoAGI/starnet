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
    ask('resolver out', new Promise((ok, no) => new dns.Resolver().resolve4('station.example', (e, a) => e ? no(e) : ok(a)))), ask('resolver out, promise', new dns.promises.Resolver().resolveMx('station.example')), ask('name of an address out', dns.promises.reverse('192.0.2.6')),
    ask('joined datagram out', new Promise((ok, no) => { const s = dgram.createSocket('udp4'); s.on('error', no); s.connect(9, '192.0.2.7', e => { s.close(); e ? no(e) : ok('joined'); }); })),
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
  for (const k of ['own lookup, out', 'own lookup, one of two out', 'fetch out', 'https out', 'address out', 'options out', 'v6 out', 'allowed name', 'datagram out', 'joined datagram out']) A.eq(got[k], 'ENETUNREACH', k + ' fails as with no network');
  for (const k of ['lookup out', 'lookup out, promise', 'resolve out', 'resolver out', 'resolver out, promise', 'name of an address out']) A.eq(got[k], 'ENOTFOUND', k + ': the name is not even asked for');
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

  /* ---------- everything a guarded run STARTS stays under it (second review 12-23) ---------- */
  const home = require('../scripts/lib/home-network.cjs'), root = path.join(__dirname, '..'), node = (args, extra) => require('node:child_process').spawnSync(process.execPath, args, { env: Object.assign({}, env, extra), encoding: 'utf8', windowsHide: true });
  A.eq(home.carry({ NODE_OPTIONS: '--no-warnings', A: '1' }), { NODE_OPTIONS: home.GUARD + ' --no-warnings', A: '1' }, 'a station with NODE_OPTIONS of its own keeps them, behind the guard');
  A.eq([home.carry(home.carry({})), home.carried({}), home.carried(home.carry({}))], [{ NODE_OPTIONS: home.GUARD }, false, true], 'and never carries it twice');
  // what each program can reach is read off the program itself: is the plain connect still there?
  const SEE = "const g=/outside\\(/.test(require('node:net').Socket.prototype.connect.toString());";
  const grown = path.join(dir, 'grown.cjs');
  fs.writeFileSync(grown, SEE + "if(process.argv[2]){console.log(g)}else{console.log(g);process.stdout.write(require('node:child_process').spawnSync(process.execPath,[__filename,'child'],{encoding:'utf8'}).stdout)}");
  A.eq(node([grown], home.carry({})).stdout.trim().split(/\s+/), ['true', 'true'], 'a station and the node program it starts are both guarded');
  // a seeded station: a stand-in for sidecar/index.js writes down what it was given
  const fake = path.join(dir, 'code'), seen = path.join(dir, 'seen.json'), ws = path.join(dir, 'ws');
  fs.mkdirSync(path.join(fake, 'sidecar'), { recursive: true }); fs.mkdirSync(ws);
  fs.writeFileSync(path.join(fake, 'sidecar', 'index.js'), SEE + "const kid=require('node:child_process').spawnSync(process.execPath,['-e',process.env.SEE+'console.log(g)'],{encoding:'utf8'}).stdout.trim();require('node:fs').writeFileSync(process.env.SEEN,JSON.stringify({g,kid,env:process.env}))");
  const boot = extra => {
    const r = node(['--input-type=module', '-e', "import {bootSeededSidecar} from " + JSON.stringify(require('node:url').pathToFileURL(path.join(root, 'scripts', 'lib', 'seed.mjs')).href) + ";const p=bootSeededSidecar(Object.assign({port:1,scratchDir:" + JSON.stringify(ws) + ",env:{SEE:" + JSON.stringify(SEE) + ",SEEN:" + JSON.stringify(seen) + ",OPENAI_API_KEY:'given'}}," + JSON.stringify(extra) + "));p.on('exit',c=>process.exit(c))"],
      { STARNET_QA_CODE_DIR: fake, ANTHROPIC_API_KEY: 'theirs', CLAUDE_CONFIG_DIR: 'theirs', APPDATA: 'theirs', LOCALAPPDATA: 'theirs', GH_TOKEN: 'theirs' });
    if (r.status !== 0) throw new Error('the stand-in station did not run: ' + r.stderr);
    return JSON.parse(fs.readFileSync(seen, 'utf8'));
  };
  const practice = boot({}), open = boot({ net: true });
  A.eq([practice.g, practice.kid], [true, 'true'], 'a seeded station and what it starts reach this computer only');
  A.eq(Object.entries(practice.env).filter(([, v]) => v === 'theirs').map(([k]) => k), [], 'it gets no key, token or app-data folder of the person at this computer');
  A.ok(practice.env.OPENAI_API_KEY === 'given' && !fs.existsSync(practice.env.STARNET_CLAUDE_BIN) && !fs.existsSync(practice.env.STARNET_AGY_BIN) && practice.env.APPDATA.startsWith(ws), 'only what its caller handed over, and no signed-in program of theirs');
  A.eq([open.g, open.kid, open.env.ANTHROPIC_API_KEY], [false, 'false', 'theirs'], 'a tool that says net: true is left as it is');
  // … and nobody goes around it. A test that gives a station NODE_OPTIONS starts it through the fixture (which carries the guard) or carries it itself; a browser it starts knows this computer only
  const around = [], browsers = [];
  for (const name of fs.readdirSync(__dirname).filter(n => /\.(js|mjs)$/.test(n) && n !== 'proc-footprint.test.js')) {   // (that one hands it to the list that must drop it)
    const text = fs.readFileSync(path.join(__dirname, name), 'utf8');
    if (/NODE_OPTIONS\s*[:=]\s*(?!'')/.test(text) && /sidecar[\\/'", ]+index\.js/.test(text) && !/sidecar-fixture|process\.env\.NODE_OPTIONS|home-network\.cjs|buildStepEnv/.test(text)) around.push(name);
    if (/spawn\([^;]{0,60}\[\s*'--headless/.test(text) && !/'--headless=new', \.\.\.HOME_ONLY/.test(text)) browsers.push(name);
  }
  A.eq(around, [], 'no test takes the guard off a station by handing it NODE_OPTIONS');
  A.eq(browsers, [], 'every browser a test starts gets HOME_ONLY');
  A.ok(/\.\.\.HOME_ONLY, \.\.\.args/.test(fs.readFileSync(path.join(root, 'scripts', 'lib', 'cdp.mjs'), 'utf8')) && /^--host-resolver-rules=MAP \* ~NOTFOUND , EXCLUDE localhost /.test(home.CHROME_ARGS[0]), 'and so does every browser of launchChrome');
  fs.rmSync(dir, { recursive: true, force: true });
  A.report('loopback-only.test');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
