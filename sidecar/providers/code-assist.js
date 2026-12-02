/* sidecar/providers/code-assist.js — Google's Code Assist backend (cloudcode-pa.googleapis.com), the service behind
   Gemini CLI's "Login with Google". The control plane a Google sign-in needs before its first request, plus the
   constants the Gemini adapter's codeAssist mode speaks (gemini.js):

     setupUser({ fetch, token, projectId?, delay?, signal? }) -> { projectId, tierId, tierName }
       loadCodeAssist -> (no current tier) onboardUser on the account's default tier -> poll the long-running
       operation -> the Google-managed project every request must name. Mirrors Gemini CLI's setup.ts _doSetupUser:
       the FREE tier never sends a project (Google answers "Precondition Failed" when it does); any other tier needs
       one, from GOOGLE_CLOUD_PROJECT (the host passes it) or the account. `signal` (a key check's deadline) rides
       every request and ends the wait between polls: a stopped setup throws, it never names a project late.

   Google's own refusals are surfaced VERBATIM, never guessed at (truthful telemetry): an account the backend will not
   serve answers with `ineligibleTiers[].reasonMessage` (since 2026-06-18 that includes free and Google AI Pro/Ultra
   personal accounts), and an account that must confirm itself first answers VALIDATION_REQUIRED with a link — both
   become an error carrying Google's sentence and code 'code_assist_ineligible' / 'code_assist_validation_required'.

   The request shapes are Google's internal v1internal API, documented nowhere public; they are copied from Gemini CLI
   (packages/core/src/code_assist/{server,setup,converter}.ts) and Hermes Agent's agent/google_code_assist.py. */
'use strict';

const ENDPOINT = 'https://cloudcode-pa.googleapis.com';
const API_VERSION = 'v1internal';
// Hermes's fingerprint (google_code_assist.py): Google may reject unrecognized User-Agents on these internal endpoints.
const USER_AGENT = 'google-api-nodejs-client/9.15.1 (gzip)';
const X_GOOG_API_CLIENT = 'gl-node/24.0.0';
const CLIENT_METADATA = Object.freeze({ ideType: 'IDE_UNSPECIFIED', platform: 'PLATFORM_UNSPECIFIED', pluginType: 'GEMINI' });
const FREE_TIER = 'free-tier';
const LEGACY_TIER = 'legacy-tier';
const ONBOARD_POLL_MS = 5000;
const ONBOARD_POLL_ATTEMPTS = 24;   // two minutes, then give up honestly rather than hang a sign-in
const CONTEXT = 1048576;

/* What Gemini CLI itself runs on this backend (packages/core/src/config/models.ts VALID_GEMINI_MODELS, 2026-11). The
   backend publishes no model list, so this is the roster the picker offers; a model the account cannot use answers
   with Google's own 404/403 at run time. 'gemini-3-flash' is the Code Assist name for Gemini 3.5 Flash (Gemini CLI's
   getBackendModelMappings maps 'gemini-3.5-flash' onto it for this backend). */
const MODELS = Object.freeze([
  { id: 'gemini-3.1-pro-preview', name: 'Gemini 3.1 Pro (preview)' },
  { id: 'gemini-3-pro-preview', name: 'Gemini 3 Pro (preview)' },
  { id: 'gemini-3-flash', name: 'Gemini 3.5 Flash' },
  { id: 'gemini-3-flash-preview', name: 'Gemini 3 Flash (preview)' },
  { id: 'gemini-3.1-flash-lite', name: 'Gemini 3.1 Flash Lite' },
  { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' }
].map(m => Object.freeze(Object.assign({ context_length: CONTEXT }, m))));

function headers(token, model) {
  return {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    'Authorization': 'Bearer ' + token,
    'User-Agent': USER_AGENT + (model ? ' model/' + model : ''),
    'X-Goog-Api-Client': X_GOOG_API_CLIENT
  };
}
function methodUrl(method) { return ENDPOINT + '/' + API_VERSION + ':' + method; }

function caError(message, code, extra) {
  const e = new Error(message);
  e.provider = 'gemini-oauth';
  e.code = code;
  if (extra) Object.assign(e, extra);
  return e;
}

// the caller's Stop: no answer from Google, so the same code as a request that never arrived
function stopped(method) { return caError('Could not reach Google Code Assist (' + method + '): the check was stopped', 'code_assist_network_error'); }

async function call(doFetch, token, method, body, opts) {
  const url = opts && opts.url ? opts.url : methodUrl(method);
  const signal = (opts && opts.signal) || null;
  let res;
  try {
    res = await doFetch(url, Object.assign({ method: (opts && opts.method) || 'POST', headers: headers(token), body: (opts && opts.method === 'GET') ? undefined : JSON.stringify(body || {}) }, signal ? { signal } : {}));
  } catch (e) {
    throw caError('Could not reach Google Code Assist (' + method + '): ' + ((e && e.message) || e), 'code_assist_network_error');
  }
  let j = null; try { j = await res.json(); } catch (_) { j = null; }
  if (signal && signal.aborted) throw stopped(method);   // a body cut by the Stop is not an empty answer
  if (!res.ok) {
    const err = (j && j.error) || {};
    const msg = String(err.message || res.statusText || ('HTTP ' + res.status));
    // 401 = the token itself is dead; anything else is Google refusing THIS call, not the sign-in.
    throw caError('Google Code Assist refused ' + method + ' (HTTP ' + res.status + '): ' + msg, 'code_assist_http_' + res.status,
      { status: res.status, body: j, reloginRequired: res.status === 401 });
  }
  return j || {};
}

// VALIDATION_REQUIRED / ineligible tiers -> Google's own words, with the link when it gives one.
function refusalFrom(load) {
  const inel = Array.isArray(load && load.ineligibleTiers) ? load.ineligibleTiers : [];
  const validation = inel.find(t => t && /VALIDATION_REQUIRED/i.test(String(t.reasonCode || '')));
  if (validation) {
    const link = String(validation.validationUrl || validation.validationLink || '');
    return caError('Google needs you to verify this account before Gemini can run on it' + (validation.reasonMessage ? ': ' + validation.reasonMessage : '.') + (link ? ' Verify at ' + link : ''),
      'code_assist_validation_required', { validationUrl: link });
  }
  if (inel.length) {
    const reasons = inel.map(t => String((t && (t.reasonMessage || t.reasonCode)) || '')).filter(Boolean);
    return caError('Google will not serve Gemini to this account through Code Assist: ' + (reasons.join('; ') || 'no eligible tier') + '.',
      'code_assist_ineligible', { reasons });
  }
  return caError('This Google account needs a Google Cloud project for Gemini Code Assist. Set GOOGLE_CLOUD_PROJECT to your project id and sign in again.',
    'code_assist_project_required');
}

async function setupUser(opts) {
  opts = opts || {};
  const doFetch = opts.fetch;
  const token = String(opts.token || '');
  const projectId = String(opts.projectId || '').trim();
  const delay = typeof opts.delay === 'function' ? opts.delay : (ms) => new Promise(r => setTimeout(r, ms));
  const signal = opts.signal || null;
  // the wait between two polls ends with the Stop, not five seconds after it
  const pause = (ms) => (!signal ? delay(ms) : new Promise((resolve, reject) => {
    const stop = () => reject(stopped('getOperation'));
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    Promise.resolve(delay(ms)).then(() => { signal.removeEventListener('abort', stop); resolve(); }, reject);
  }));
  if (!doFetch) throw new Error('setupUser requires fetch');
  if (!token) throw caError('Not signed in to Google.', 'gemini-oauth_not_connected', { reloginRequired: true });
  if (/^\d+$/.test(projectId)) throw caError('GOOGLE_CLOUD_PROJECT must be the project ID (letters and dashes), not the project number.', 'code_assist_numeric_project');

  const meta = Object.assign({}, CLIENT_METADATA, projectId ? { duetProject: projectId } : {});
  const load = await call(doFetch, token, 'loadCodeAssist', Object.assign({ metadata: meta }, projectId ? { cloudaicompanionProject: projectId } : {}), { signal });

  if (load.currentTier) {
    const tierId = String((load.paidTier && load.paidTier.id) || load.currentTier.id || 'standard-tier');
    const tierName = String((load.paidTier && load.paidTier.name) || load.currentTier.name || '');
    const managed = typeof load.cloudaicompanionProject === 'string' ? load.cloudaicompanionProject : (load.cloudaicompanionProject && load.cloudaicompanionProject.id) || '';
    if (managed) return { projectId: managed, tierId, tierName };
    if (projectId) return { projectId, tierId, tierName };
    throw refusalFrom(load);
  }

  /* Not onboarded yet. Google's refusal comes FIRST (Gemini CLI validateLoadCodeAssistResponse): an account that must
     verify itself, or one with no tier it may take but ineligible ones, hears Google's own sentence (and link), never
     an onboarding attempt on a tier Google did not offer. Otherwise the account's default tier (getOnboardTier),
     legacy when Google lists tiers but marks none default, or lists none and refuses none. */
  const tiers = Array.isArray(load.allowedTiers) ? load.allowedTiers.filter(t => t && t.id) : [];
  const inel = Array.isArray(load.ineligibleTiers) ? load.ineligibleTiers.filter(Boolean) : [];
  const offered = tiers.find(t => t.isDefault);
  if (inel.some(t => /VALIDATION_REQUIRED/i.test(String(t.reasonCode || '')))) throw refusalFrom(load);
  if (!offered && inel.length) throw refusalFrom(load);
  const tier = offered || { id: LEGACY_TIER, name: '' };
  const free = tier.id === FREE_TIER;
  const onboardBody = free
    ? { tierId: tier.id, metadata: Object.assign({}, CLIENT_METADATA) }   // FREE: never a project (Precondition Failed)
    : Object.assign({ tierId: tier.id, metadata: meta }, projectId ? { cloudaicompanionProject: projectId } : {});
  let op = await call(doFetch, token, 'onboardUser', onboardBody, { signal });
  for (let i = 0; !op.done && op.name && i < ONBOARD_POLL_ATTEMPTS; i++) {
    await pause(ONBOARD_POLL_MS);
    op = await call(doFetch, token, 'getOperation', null, { method: 'GET', url: ENDPOINT + '/' + API_VERSION + '/' + op.name, signal });
  }
  if (!op.done && op.name) throw caError('Google is still setting up Gemini for this account. Try signing in again in a minute.', 'code_assist_onboarding_timeout');
  const resp = op.response || {};
  const managed = resp.cloudaicompanionProject && (resp.cloudaicompanionProject.id || resp.cloudaicompanionProject);
  if (typeof managed === 'string' && managed) return { projectId: managed, tierId: String(tier.id || ''), tierName: String(tier.name || '') };
  if (projectId) return { projectId, tierId: String(tier.id || ''), tierName: String(tier.name || '') };
  throw refusalFrom(load);
}

// The {model, project, user_prompt_id, request} envelope every generate call wraps its GenerateContent body in.
function wrapRequest(model, projectId, request, promptId) {
  const out = { model: String(model || ''), project: projectId || undefined, user_prompt_id: String(promptId || ''), request };
  if (!out.project) delete out.project;
  return out;
}
// A response frame is { response: {candidates, usageMetadata, …}, traceId } — the inner object is a plain
// GenerateContent frame. An error frame stays as-is so the adapter's error path reads it.
function unwrapResponse(j) {
  if (j && typeof j === 'object' && j.response && typeof j.response === 'object' && !j.error) return j.response;
  return j;
}

module.exports = { ENDPOINT, API_VERSION, USER_AGENT, CLIENT_METADATA, MODELS, headers, methodUrl, setupUser, wrapRequest, unwrapResponse };
