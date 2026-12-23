'use strict';
// Loaded only by skill-exchange.http.test.js through NODE_OPTIONS. It makes one reserved hostname
// deterministic while preserving the real fetch implementation for the rest of the booted sidecar.
const fs = require('node:fs');
const originalFetch = globalThis.fetch;
globalThis.fetch = async function skillExchangeFixtureFetch(input, init) {
  const u = new URL(String(input));
  if (u.hostname === 'example.com' && u.pathname === '/registry.json') return new Response(JSON.stringify({
    format: 'starnet-skill-registry/v1', name: 'HTTP tap', skills: [
      { name: 'HTTP Review', description: 'Installed through the real sidecar routes', sourceUrl: 'https://example.com/SKILL.md', version: '1.0.0' }
    ]
  }), { status: 200, headers: { 'content-type': 'application/json' } });
  if (u.hostname !== 'example.com' || u.pathname !== '/SKILL.md') return originalFetch(input, init);
  const file = process.env.STARNET_TEST_SKILL_FIXTURE;
  const body = fs.readFileSync(file, 'utf8');
  return new Response(body, { status: 200, headers: { 'content-type': 'text/markdown', 'content-length': String(Buffer.byteLength(body)) } });
};
// The address check looks the name up before it reads: answered here too, so this test never asks a real name server
// (it did until 2026-12-23, and failed on a computer without internet).
const dns = require('node:dns'), ADDRESS = '93.184.215.14';
const lookup = dns.lookup, promised = dns.promises.lookup;
dns.lookup = function (host, options, done) {
  const cb = typeof options === 'function' ? options : done, all = !!(options && options.all);
  if (host !== 'example.com') return lookup.apply(this, arguments);
  process.nextTick(() => all ? cb(null, [{ address: ADDRESS, family: 4 }]) : cb(null, ADDRESS, 4));
};
dns.promises.lookup = async function (host, options) {
  if (host !== 'example.com') return promised.apply(this, arguments);
  return options && options.all ? [{ address: ADDRESS, family: 4 }] : { address: ADDRESS, family: 4 };
};
