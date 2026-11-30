/* test/helpers/fake-auth-fetch.js — a --require preload for a TEST sidecar child: every fetch to the device sign-in
   hosts (auth.openai.com for ChatGPT/Codex, auth.x.ai for Grok) is answered by the local fake auth server named in
   STARNET_TEST_FAKE_AUTH_URL instead. Nothing else is touched. It is loaded only through the NODE_OPTIONS a test hands
   its own sidecar fixture, so the product never carries a test hook and no real provider is ever reached. */
'use strict';
const target = String(process.env.STARNET_TEST_FAKE_AUTH_URL || '').replace(/\/+$/, '');
const HOSTS = { 'auth.openai.com': '/openai', 'auth.x.ai': '/xai' };
if (target && typeof globalThis.fetch === 'function') {
  const realFetch = globalThis.fetch;
  globalThis.fetch = function fakeAuthFetch(input, init) {
    let url = null;
    try { url = new URL(typeof input === 'string' ? input : (input && input.url) || String(input)); } catch (_) { url = null; }
    if (url && Object.prototype.hasOwnProperty.call(HOSTS, url.hostname)) {
      return realFetch(target + HOSTS[url.hostname] + url.pathname + url.search, init);
    }
    return realFetch(input, init);
  };
}
