'use strict';
/* publicNames('example.com', …): those names look up as a public address, answered here. A test of the browser or the outbound boundary needs a
   name that passes the public-address check, and no test may ask a real name server (scripts/lib/loopback-only.cjs refuses it, and before
   2026-12-23 such a test failed on a computer without internet). Every other name goes where it went. Nothing is ever dialled for them here. */
const dns = require('node:dns');
const ADDRESS = '93.184.215.14';
module.exports = function publicNames(...names) {
  const known = new Set(names), lookup = dns.lookup, promised = dns.promises.lookup;
  dns.lookup = function (host, options, done) {
    if (!known.has(host)) return lookup.apply(this, arguments);
    const cb = typeof options === 'function' ? options : done, all = !!(options && options.all);
    process.nextTick(() => all ? cb(null, [{ address: ADDRESS, family: 4 }]) : cb(null, ADDRESS, 4));
  };
  dns.promises.lookup = async function (host, options) {
    if (!known.has(host)) return promised.apply(this, arguments);
    return options && options.all ? [{ address: ADDRESS, family: 4 }] : { address: ADDRESS, family: 4 };
  };
};
