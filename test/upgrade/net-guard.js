/* test/upgrade/net-guard.js — preloaded (node --require) into every station the upgrade gate boots, release or candidate.
   A gate run talks to nothing but this machine: every fetch to a host that is not loopback is refused, so no boot-time
   probe of a real provider carries a fixture credential out, no run spends, and a run reads the same offline as online.
   The station still runs sidecar/index.js as its main module, exactly as the app starts it. */
'use strict';
const real = globalThis.fetch;
if (typeof real === 'function') {
  globalThis.fetch = function (url) {
    const u = String((url && url.url) || url);
    return /^https?:[/][/](127[.]0[.]0[.]1|localhost|\[::1\])[:/]/i.test(u) ? real.apply(this, arguments) : Promise.reject(new Error('upgrade gate: no network in this run (' + u.slice(0, 60) + ')'));
  };
}
