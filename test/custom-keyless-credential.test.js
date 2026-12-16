/* test/custom-keyless-credential.test.js — a non-loopback CUSTOM endpoint with no key is not a credential. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');
const { sidecarFunctionSource, sidecarTopLevelFunction } = require('./helpers/source');
const Reg = require('../sidecar/providers/registry.js');
const { sandboxStore } = require('./helpers/credential-store-sandbox.js');
const { customEndpointIsLoopback } = require('../frontend/app/provider-readiness.js');
const stationui = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'app', 'stationui.js'), 'utf8');

const names = ['providerHasCredential', 'accountLive', 'oauthPrimaryStatus', 'anyExtraAccountLive',
  'providerSignInExpired', 'providerHasStoredCredential', 'expiredSignInNote', 'providerCredentialError'];
const src = names.map(n => sidecarFunctionSource(n)).join('\n');

function build(o) {
  o = o || {};
  const providerVerification = require('../sidecar/provider-readiness.js').makeProviderReadiness({ now: () => 1000,
    digest: s => require('crypto').createHash('sha256').update(s).digest('hex') });
  const credStore = sandboxStore({ providerVerification, runtimeKeys: o.keys || {}, runtimeBaseUrls: o.baseUrls || {},
    engineKeys: { get: () => null } });
  const deps = {
    providerVerification, credStore,
    providerRuntimeBaseUrl: (id, explicit) => credStore.baseUrl(id, '', explicit || ''),
    getProviderProfile: Reg.getProviderProfile,
    normalizeProvider: p => Reg.normalizeProviderId(p, 'openrouter'),
    registryProviderUsesCodex: Reg.providerUsesCodex,
    registryProviderUsesDeviceOAuth: Reg.providerUsesDeviceOAuth,
    providerRequiresBaseUrl: Reg.providerRequiresBaseUrl,
    providerRequiresKey: Reg.providerRequiresKey,
    providerReadiness: () => ({ reason: 'local sign-in unavailable' }),
    engineKeyPresence: id => credStore.presence(id),
    engineCredential: require('../sidecar/engine-credential.js'),
    OAUTH_PROVIDER_IDS: ['grok', 'kimi'],
    providerAccounts: { list: () => [] }, oauthAccountEntry: () => null, accountAuthSeen: new Map()
  };
  const keys = Object.keys(deps).concat(['codexTokens', 'codexAuthDead', 'codexPersistError', 'oauthProviders']);
  const vals = Object.values(deps).concat([null, null, '', {}]);
  return new Function(...keys, src + '\nreturn { providerHasCredential, providerCredentialError };')(...vals);
}

(async () => {
  const publicUrl = 'https://api.example.test/v1';
  // Non-loopback and keyless: no credential.
  A.eq(build().providerHasCredential('custom', '', publicUrl), false, 'public CUSTOM endpoint with no key is not credentialed');
  A.eq(build().providerHasCredential('custom', '', 'not a url'), false, 'invalid CUSTOM endpoint with no key is not credentialed');

  // Loopback and keyless: still allowed.
  for (const url of ['http://localhost:1234/v1', 'http://127.0.0.1:1234/v1', 'http://[::1]:1234/v1']) {
    A.eq(build().providerHasCredential('custom', '', url), true, 'loopback CUSTOM endpoint with no key still works: ' + url);
  }

  // A key, or another keyless provider, is unchanged.
  A.eq(build().providerHasCredential('custom', 'sk-test', publicUrl), true, 'public CUSTOM endpoint with a key is credentialed');
  A.eq(build().providerHasCredential('ollama', '', 'http://192.168.1.20:11434'), true, 'the guard applies only to CUSTOM');

  // The missing-credential message asks for the key, not the already-set base URL.
  A.eq(build({ baseUrls: { custom: publicUrl } }).providerCredentialError('custom'), 'connect a CUSTOM API key',
    'a keyless public CUSTOM endpoint asks for an API key');

  // runOnceCore carries the same guard before it builds an adapter.
  A.ok(/if \(credStore\.customNeedsKey\(providerId, runKey, baseUrl\)\)/.test(sidecarTopLevelFunction('runOnceCore')),
    'runOnceCore refuses keyless public CUSTOM before a run');

  // The Settings CUSTOM card: only a loopback endpoint is shown as a keyless local endpoint.
  A.eq(customEndpointIsLoopback(publicUrl), false, 'the card helper treats a public endpoint as needing a key');
  for (const url of ['http://localhost:1234/v1', 'http://127.0.0.1:1234/v1', 'http://[::1]:1234/v1']) {
    A.eq(customEndpointIsLoopback(url), true, 'the card helper keeps loopback keyless: ' + url);
  }
  A.ok(/p\.id === 'custom' && endpointConfigured && !credentialSaved && SK\.providerReadiness\.customEndpointIsLoopback\(h && h\.getBaseUrl && h\.getBaseUrl\(p\.id\)\)/.test(stationui),
    'the CUSTOM card is keyless only on a loopback endpoint');
  A.ok(/p\.id === 'custom' \? \(endpointConfigured \? '○ KEY REQUIRED' : '○ NO ENDPOINT'\)/.test(stationui),
    'the CUSTOM card shows KEY REQUIRED for a configured keyless endpoint');

  A.report('custom-keyless-credential');
})().catch(e => { console.error(e); process.exitCode = 1; });
