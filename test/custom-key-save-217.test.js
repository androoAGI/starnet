/* node test/custom-key-save-217.test.js — GitHub #217:
   CUSTOM OpenAI-compatible endpoint key validation, atomic save, and honest model/keyless display.

   Repro on v0.16.0:
     1. Selecting CUSTOM while another provider's model (e.g. gpt-6.2-sol) is active sent that foreign model
        into verifyCredential() -> POST /v1/chat/completions, rejecting a valid key with HTTP 401 even though
        /v1/models listed the endpoint's real chat models.
     2. saveCustomEndpoint() persisted setBaseUrl() BEFORE calling validateAndSetKey(), so a 401 rejection
        claimed "nothing was saved" while leaving a keyless endpoint saved — which showed green
        "LOCAL ENDPOINT CONFIGURED · REACHABLE" even for a remote https:// URL and sent crew runs keyless (402).
     3. connectedKeys() stamped the active provider's model onto every inactive provider row. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const A = require('./_assert.js');
const factory = require('../sidecar/providers/factory.js');
const registry = require('../sidecar/providers/registry.js');

const ROOT = path.join(__dirname, '..');
const harnessSrc = fs.readFileSync(path.join(ROOT, 'frontend', 'app', 'harness.js'), 'utf8');
const stationSrc = fs.readFileSync(path.join(ROOT, 'frontend', 'app', 'stationui.js'), 'utf8');

async function main() {
  // ---- 1. verifyCredential ignores foreign active model and non-chat models; honors listed model ----
  {
    const probedModels = [];
    const authHeaders = [];
    const custom = factory.selectProvider({
      provider: 'custom',
      key: 'sk-surplus-valid',
      baseUrl: 'https://api.surplusintelligence.ai/v1',
      fetch: async (url, init) => {
        authHeaders.push((init && init.headers && init.headers.Authorization) || '');
        if (String(url).endsWith('/models')) {
          return new Response(JSON.stringify({
            data: [
              { id: 'text-embedding-3-small' },
              { id: 'glm-5.3-flash' },
              { id: 'openai-gpt-oss-120b' }
            ]
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        const body = JSON.parse((init && init.body) || '{}');
        probedModels.push(body.model);
        if (body.model === 'gpt-6.2-sol') {
          return new Response(JSON.stringify({ error: { message: 'unauthorized model' } }), { status: 401 });
        }
        if ((init && init.headers && init.headers.Authorization) !== 'Bearer sk-surplus-valid') {
          return new Response(JSON.stringify({ error: { message: 'x402_payment_required' } }), { status: 402 });
        }
        return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n', { status: 200 });
      }
    });

    const foreign = await custom.verifyCredential({ model: 'gpt-6.2-sol' });
    A.eq(foreign.credentialVerified, true, 'valid key verifies even when caller passes foreign model gpt-6.2-sol');
    A.eq(probedModels, ['glm-5.3-flash'], 'probed endpoint-listed chat model (skipped foreign model and embedding model)');
    A.ok(authHeaders.every(h => h === 'Bearer sk-surplus-valid'), 'Bearer key sent on both /models and /chat/completions');

    probedModels.length = 0;
    const listed = await custom.verifyCredential({ model: 'openai-gpt-oss-120b' });
    A.eq(listed.credentialVerified, true, 'explicitly requested model that IS in /models is used');
    A.eq(probedModels, ['openai-gpt-oss-120b'], 'listed model pick preserved (#126)');
  }

  // ---- 2. saveCustomEndpoint + validateAndSetKey: atomic save (rejected key saves NO baseUrl and NO key) ----
  {
    const kcSrc = /function keyCheckFailure\(status, j, text, code\) \{[\s\S]*?\n  \}/.exec(harnessSrc)[0];
    const normSrc = A.fnBody(stationSrc, 'function normEndpoint(');
    const saveSrc = A.fnBody(stationSrc, 'function saveCustomEndpoint(');
    A.ok(!!normSrc && !!saveSrc, 'lifted normEndpoint and saveCustomEndpoint from stationui.js');

    function runHarness(validateAnswer) {
      const store = { prov: 'codex', model: 'gpt-6.2-sol', baseUrl: {}, keys: {} };
      const calls = [];
      const setBaseUrl = async (u, p) => { calls.push(['setBaseUrl', p, u]); store.baseUrl[p] = u; return { engine: { ok: true } }; };
      const setKey = async (k, p) => { calls.push(['setKey', p, k]); store.keys[p] = k; return { engine: { ok: true } }; };
      const H = new Function('normalizeProviderId', 'getProv', 'getModel', 'getBaseUrl', 'setBaseUrl', 'setKey', 'fetch', 'hasStoredCredential', 'writeScoped',
        "let selectionRevision = 0; const LS = { baseUrl: 'baseUrl' }, readinessCache = { invalidate() {} };\n"
        + "const cleanKey = k => String(k == null ? '' : k).replace(/[\\s\\u200b-\\u200d\\u2060\\ufeff]+/g, '');\n"
        + kcSrc + '\n' + A.fnBody(harnessSrc, 'function keyCharProblem(') + '\n' + A.fnBody(harnessSrc, 'function keyCheckLine(')
        + '\n' + A.fnBody(harnessSrc, 'async function postKeyCheck(') + '\n' + A.fnBody(harnessSrc, 'async function validateAndSetKey(')
        + '\nreturn { validateAndSetKey };')(
        p => registry.normalizeProviderId(p, 'openrouter'), () => store.prov, () => store.model, p => store.baseUrl[p] || '',
        setBaseUrl, setKey,
        async (route, init) => {
          const body = JSON.parse(init.body);
          calls.push(['validate', body.provider, body.baseUrl, body.key]);
          const out = validateAnswer(body);
          return { ok: true, status: 200, text: async () => JSON.stringify(out) };
        },
        p => !!store.keys[p],
        (slot, p, u) => { calls.push(['address', p, u]); store[slot][p] = u; }
      );
      const harnessApi = {
        setBaseUrl, setKey, validateAndSetKey: H.validateAndSetKey,
        probeProvider: async () => ({ reachable: true, credentialVerified: !!store.keys.custom })
      };
      const notes = [], redraws = [];
      const saveCustom = new Function('H', 'sfx', 'notify', 'warnIfStationLacksKey', 'invalidateProviderHealth', 'rerender', 'providerHealth',
        normSrc + '\n' + saveSrc + '\nreturn saveCustomEndpoint;')(
        () => harnessApi, () => {}, (msg, kind) => notes.push({ msg, kind }), () => {}, () => {}, w => redraws.push(w), {}
      );
      return { store, calls, notes, redraws, saveCustom };
    }

    // Rejected key -> nothing saved (neither baseUrl nor key)
    const rej = runHarness(() => ({ ok: false, credentialVerified: false, status: 401, error: 'provider rejected this key (HTTP 401)' }));
    let back = 0;
    rej.saveCustom({ value: 'https://api.surplusintelligence.ai/v1', focus() {} }, { value: 'bad-key', focus() { back++; } });
    await new Promise(r => setTimeout(r, 20));
    A.eq(rej.store.baseUrl.custom, undefined, 'rejected key does NOT persist baseUrl');
    A.eq(rej.store.keys.custom, undefined, 'rejected key does NOT persist key');
    A.eq(rej.calls.map(c => c[0]), ['validate'], 'only validate ran on rejection');
    A.ok(rej.notes.some(n => n.kind === 'bad' && /nothing was saved/.test(n.msg)), 'user sees truthful nothing-was-saved error');

    A.eq([rej.redraws, back], [[], 1], 'the form stays open on the key, so the address is not typed again');

    // Accepted key -> validates first with candidate baseUrl, then keeps address and key in one step
    const okRun = runHarness(() => ({ ok: true, credentialVerified: true, reachable: true }));
    okRun.saveCustom({ value: 'https://api.surplusintelligence.ai/v1', focus() {} }, { value: 'sk-valid-123' });
    await new Promise(r => setTimeout(r, 20));
    A.eq(okRun.store.baseUrl.custom, 'https://api.surplusintelligence.ai/v1', 'accepted key commits baseUrl');
    A.eq(okRun.store.keys.custom, 'sk-valid-123', 'accepted key commits key');
    A.eq(okRun.calls.map(c => c[0]), ['validate', 'address', 'setKey'], 'order is validate -> address -> setKey, with no hand-over of the address alone between them');
    A.eq(okRun.calls[0][2], 'https://api.surplusintelligence.ai/v1', 'validate received candidate baseUrl before persistence');

    // Keyless local endpoint -> saves baseUrl directly without validate
    const keyless = runHarness(() => { throw new Error('validate must not run for empty key'); });
    keyless.saveCustom({ value: 'localhost:1234/v1', focus() {} }, { value: '' });
    await new Promise(r => setTimeout(r, 20));
    A.eq(keyless.store.baseUrl.custom, 'http://localhost:1234/v1', 'keyless local endpoint still saves normalized baseUrl');
    A.eq(keyless.calls.map(c => c[0]), ['setBaseUrl'], 'keyless save skips validate');
  }

  // ---- 3. Inactive provider rows do not borrow the active provider's model; remote keyless says NO KEY ----
  {
    A.ok(/const modelOf = id => id === active \? stationBrain\(\)\.model : '';/.test(stationSrc) && (stationSrc.match(/model: modelOf\(/g) || []).length === 4
      && !/key: '', model: \(h\.getModel/.test(stationSrc),
      'connectedKeys() only displays the active model on the active provider row');
    A.ok(/ENDPOINT REACHABLE · NO KEY/.test(stationSrc) && /ENDPOINT CONFIGURED · NO KEY/.test(stationSrc),
      'remote keyless custom endpoints say NO KEY instead of LOCAL ENDPOINT CONFIGURED · REACHABLE');
  }

  A.report('custom-key-save-217');
}

main().catch(e => { console.error(e); process.exitCode = 1; });
