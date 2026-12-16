/* test/provider-verify-403-truth.test.js — generic 403s must not read as a rejected key or sign-in. */
'use strict';
const A = require('./_assert.js');
const { verifyResponse } = require('../sidecar/providers/provider.js');
const { classifyApiError } = require('../sidecar/providers/errorClass.js');
const { makeAnthropicProvider } = require('../sidecar/providers/anthropic.js');
const { makeGeminiProvider } = require('../sidecar/providers/gemini.js');
const { makeOpenRouterProvider } = require('../sidecar/providers/openrouter.js');
const { makeCodexProvider } = require('../sidecar/providers/codex.js');

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const verify = body => verifyResponse(async () => json(403, body), 'https://example.test/models', {}, () => [], true, classifyApiError);

(async () => {
  // Shared helper rules.
  {
    const generic = await verify({ error: { type: 'permission_error', message: 'Request not allowed' } });
    A.eq(generic.status, 'unavailable', 'generic 403 stays unavailable');
    A.ok(!/rejected/i.test(generic.error), 'generic 403 does not say rejected: ' + generic.error);
    const invalid = await verify({ error: { type: 'permission_error', code: 'API_KEY_INVALID', message: 'API key not valid' } });
    A.eq(invalid.status, 'rejected', 'explicit invalid-key 403 is still rejected');
    const revoked = await verify({ error: { message: 'API key has been revoked' } });
    A.eq(revoked.status, 'rejected', 'a revoked-key 403 is rejected');
    const scope = await verify({ error: { type: 'permission_error', message: 'This API key does not have permission for this endpoint' } });
    A.eq(scope.status, 'unavailable', 'a key permission error stays unavailable');
    const limited = await verify({ error: { type: 'permission_error', message: 'This API key is not valid for this endpoint' } });
    A.eq(limited.status, 'unavailable', 'a key not valid for this endpoint stays unavailable');
    const upstream = await verify({ error: { provider: 'upstream-x', message: 'Provider returned error: invalid api key' } });
    A.eq(upstream.status, 'unavailable', 'an upstream 403 naming an invalid key does not reject our key');
  }

  // Anthropic permission 403.
  {
    const p = makeAnthropicProvider({ key: 'fixture', baseUrl: 'https://api.anthropic.test/v1', fetch: async () => json(403, { type: 'error', error: { type: 'permission_error', message: 'Your organization has been disabled.' } }) });
    const r = await p.verifyCredential({});
    A.eq(r.status, 'unavailable', 'Anthropic permission/account 403 stays unavailable');
  }

  // Gemini permission 403 (API not enabled).
  {
    const p = makeGeminiProvider({ key: 'fixture', baseUrl: 'https://gemini.test/v1beta', fetch: async () => json(403, { error: { status: 'PERMISSION_DENIED', message: 'Generative Language API has not been used in project or it is disabled.' } }) });
    const r = await p.verifyCredential({});
    A.eq(r.status, 'unavailable', 'Gemini permission 403 stays unavailable');
  }

  // OpenRouter generic 403.
  {
    const p = makeOpenRouterProvider({ key: 'fixture', baseUrl: 'https://openrouter.test/v1', fetch: async () => json(403, { error: { message: 'Forbidden' } }) });
    const r = await p.verifyCredential({});
    A.eq(r.status, 'unavailable', 'OpenRouter generic 403 stays unavailable');
  }

  // Codex account 403 and sign-in wording on a rejected token.
  {
    const p = makeCodexProvider({ token: 'fixture', baseUrl: 'https://codex.test', fetch: async () => json(403, { detail: 'Your account has been deactivated' }) });
    const r = await p.verifyCredential({});
    A.eq(r.status, 'unavailable', 'Codex account 403 stays unavailable');
    const p401 = makeCodexProvider({ token: 'fixture', baseUrl: 'https://codex.test', fetch: async () => json(401, { error: { message: 'Your authentication token has been invalidated. Please try signing in again.' } }) });
    const r401 = await p401.verifyCredential({});
    A.eq(r401.status, 'rejected', 'Codex 401 is still rejected');
    A.ok(/sign-in/.test(r401.error) && !/\bkey\b/.test(r401.error), 'Codex rejection uses sign-in wording: ' + r401.error);
    const pEmpty = makeCodexProvider({ token: 'fixture', baseUrl: 'https://codex.test', fetch: async () => json(200, { models: [] }) });
    const rEmpty = await pEmpty.verifyCredential({});
    A.eq(rEmpty.error, 'provider returned no usable models for this sign-in', 'Codex empty-model wording uses sign-in');
  }

  A.report('provider-verify-403-truth');
})().catch(e => { console.error(e); process.exitCode = 1; });
