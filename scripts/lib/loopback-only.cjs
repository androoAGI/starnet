/* scripts/lib/loopback-only.cjs — a TEST station reaches this computer only (release review 2026-12-23, "test isolation": a practice
   station once asked the public account service for a pairing code).

   Preloaded with `node --require`: every connection and every name lookup that leaves this computer fails as if there were no
   network, and is written down. seed.mjs loads it into every seeded station unless the caller says net. An
   exception is named, never silent: STARNET_TEST_NET_ALLOW="host,host", or allow('host') in the one test that needs it. STARNET_TEST_NET=log refuses nothing and only writes down,
   to find out what a run asks for. STARNET_TEST_NET_LOG=<file> takes the lines (stderr without it).
   Limit: Node only. A program the station starts (git, curl, a browser) is not covered; the test browsers get
   --host-resolver-rules from cdp.mjs' callers. */
'use strict';
const net = require('node:net'), dns = require('node:dns'), dgram = require('node:dgram'), fs = require('node:fs');

const allowed = new Set(String(process.env.STARNET_TEST_NET_ALLOW || '').toLowerCase().split(',').map(h => h.trim()).filter(Boolean));
const onlyLog = process.env.STARNET_TEST_NET === 'log', file = process.env.STARNET_TEST_NET_LOG || '';
const bare = host => String(host == null ? '' : host).toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
const local = host => { const h = bare(host); return !h || h === 'localhost' || h.endsWith('.localhost') || /^(::ffff:)?127\.\d+\.\d+\.\d+$/.test(h) || h === '::1' || h === '::' || h === '0.0.0.0'; };
const seen = new Set();
// true = refuse it. address: where the connection really goes, when somebody's own lookup named it (the name alone otherwise)
function outside(how, host, address = host) {
  if (local(address)) return false;
  const h = bare(host), to = bare(address), ok = onlyLog || allowed.has(h) || allowed.has(to), line = '[loopback-only] ' + (ok ? 'let through ' : 'refused ') + how + ' ' + h + (to === h ? '' : ' at ' + to);
  if (!seen.has(line)) {
    seen.add(line);
    // the script's own name says which test asked, never its arguments
    const out = line + ' (' + String(process.argv[1] || 'node').split(/[\\/]/).slice(-2).join('/') + ')\n';
    try { if (file) fs.appendFileSync(file, out); else process.stderr.write(out); } catch (_) { /* a closed log must not end the station */ }
  }
  return !ok;
}
const refusal = (code, host) => Object.assign(new Error('loopback-only: ' + bare(host) + ' is not on this computer'), { code, syscall: code === 'ENOTFOUND' ? 'getaddrinfo' : 'connect', hostname: bare(host) });

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  let o = Array.isArray(args[0]) ? args[0][0] : args[0];   // net.connect hands over its normalized [options, cb]
  if (o == null || typeof o !== 'object') o = typeof o === 'string' && !/^\d+$/.test(o) ? { path: o } : { port: o, host: typeof args[1] === 'string' ? args[1] : '' };
  // a caller that brings its own lookup decides itself where a name leads: judge the address it gives (a test may point a public name at this computer)
  const own = !o.path && typeof o.lookup === 'function' && o.lookup !== dns.lookup && !local(o.host) && !net.isIP(bare(o.host));
  if (own) (Array.isArray(args[0]) ? args[0] : args)[0] = Object.assign({}, o, { lookup: (host, options, cb) => o.lookup(host, options, (err, address, family) => {
    const far = !err && [].concat(address).map(a => a && a.address || a).find(a => outside('connection to', host, a));
    return far ? cb(refusal('ENETUNREACH', host)) : cb(err, address, family);
  }) });
  if (!o.path && !own && outside('connection to', o.host)) { this.connecting = true; process.nextTick(() => this.destroy(refusal('ENETUNREACH', o.host))); return this; }
  return connect.apply(this, args);
};

for (const name of ['lookup', 'resolve', 'resolve4', 'resolve6', 'resolveAny', 'resolveCname', 'resolveMx', 'resolveNs', 'resolveSrv', 'resolveTxt']) {
  const plain = dns[name], promised = dns.promises[name];
  dns[name] = function (host, ...rest) {
    const cb = rest[rest.length - 1];
    if (typeof cb === 'function' && !net.isIP(bare(host)) && outside('lookup of', host)) return void process.nextTick(cb, refusal('ENOTFOUND', host));
    return plain.call(this, host, ...rest);
  };
  dns.promises[name] = function (host, ...rest) {
    if (!net.isIP(bare(host)) && outside('lookup of', host)) return Promise.reject(refusal('ENOTFOUND', host));
    return promised.call(this, host, ...rest);
  };
}

const send = dgram.Socket.prototype.send;
dgram.Socket.prototype.send = function (...args) {
  const host = args.slice(1).find(a => typeof a === 'string');
  if (host && outside('datagram to', host)) { const cb = args[args.length - 1]; if (typeof cb === 'function') process.nextTick(cb, refusal('ENETUNREACH', host)); return; }
  return send.apply(this, args);
};

// one test's own exception, for that process only: written down like the others when it is used
const allow = host => { allowed.add(bare(host)); };

module.exports = { local, outside, allow };
