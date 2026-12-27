'use strict';
/* The setup screen's own model code (frontend/app/app.js), compiled out of the page source and run on a fake document, for
   the tests of what setup suggests: onboarding-openrouter-pick (every provider) and starnet-tier-picks (StarNet credit). */
const fs = require('node:fs');
const path = require('node:path');
const { functionSourceIn } = require('./source.js');
const registry = require('../../frontend/app/provider-registry.js');
const ModelPicks = require('../../frontend/app/model-picks.js');

const app = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend/app/app.js'), 'utf8');
const FUNCTIONS = ['askList', 'providerNeedsKey', 'providerUsesKeyBox', 'defaultModelFor', 'modelsReadable', 'loadPickedModels', 'showNoModels', 'loadModels',
  'tierPicksFrom', 'loadGenesisTiers', 'modelPicksFor', 'buildModelPicks', 'syncModelPicks', 'loadCodexModels', 'fillFromAccount', 'loadOAuthModels', 'modelForWake', 'codexLogout', 'oauthGenesisLogout'];
const LINES = [/const noModelsLine = [^;]*;/, /const TIER_PICKS_AGENT_MAX = [^;\n]*;/, /const onChatGPT = [^\n]*;/, /const genesisRoute = [^\n]*;/];

/* catalogs: provider -> the list Harness.listModels answers ([] = the catalog could not be read), read at call time.
   o: provider, field, key (typed), base (a custom endpoint's address), stored (providers with a saved key), linked (StarNet), signedIn ({codex,grok,kimi}),
      accounts ({codex,grok,kimi} -> the body of GET /api/auth/<pid>/models, or a function), tiers (GET /api/model-tiers) */
function setupPage(catalogs, o) {
  o = o || {};
  const els = {
    'in-model': { value: o.field || '', placeholder: 'loading models…' }, 'in-key': { value: o.key || '' },
    'in-base-url': { value: o.base || '' },
    'model-count': { textContent: '' }, 'model-hint': { textContent: '' },
    'model-picks': { children: [], set innerHTML(_) { this.children = []; }, appendChild(c) { this.children.push(c); } }
  };
  const node = () => ({ dataset: {}, children: [], _cls: new Set(), type: '', className: '', title: '', textContent: '', appendChild(c) { this.children.push(c); }, classList: null });
  els['codex-code'] = { classList: { add() {}, remove() {} } }; els['btn-codex-open'] = els['codex-code'];
  const asked = [], listed = [];
  const env = {
    el: id => els[id] || null, ModelPicks,
    Harness: {
      listModels: async (p, opts) => { listed.push([p, (opts && opts.key) || '']); const c = catalogs[p]; return ((typeof c === 'function' ? await c(opts) : c) || []).slice(); },
      hasStoredCredential: p => (o.stored || []).includes(p),
      // the station's own word on a provider: what it answers when asked again (o.station: what it knows and the page does not yet)
      refreshProviderReadiness: async () => {}, readiness: p => ({ unattendedReady: !!env.signedIn[p] || (o.station || []).includes(p) }),
      // Harness.api.get's contract: the parsed body of a 2xx JSON answer, else it throws
      api: { get: async url => {
        asked.push(url);
        const t = typeof env.tiers === 'function' ? env.tiers() : env.tiers;
        if (t && typeof t.json === 'function') { if (!t.ok) throw new Error('http ' + t.status); return t.json(); }
        return t;
      } }
    },
    fetch: async url => { const a = (o.accounts || {})[url.split('/')[3]]; const body = typeof a === 'function' ? await a() : a; if (!body) throw new Error('offline'); return { ok: true, json: async () => body }; },
    normalizeProviderId: p => registry.normalizeProviderId(p || 'openrouter', ''),
    isOAuthProviderId: p => { const prof = registry.getProviderProfile(p); return !!(prof && prof.authType === 'oauth_device_code'); },
    OAUTH_GENESIS: { grok: { name: 'Grok', sub: 'SuperGrok subscription' }, kimi: { name: 'Kimi', sub: 'Kimi subscription' }, codex: { name: 'ChatGPT', sub: 'ChatGPT subscription' } },
    CodexSignIn: { logout: async () => { env.signedIn.codex = !!o.logoutFails; } }, OAuthSignIn: { for: p => ({ logout: async () => { env.signedIn[p] = false; } }) },
    refusedPageLine: () => o.refused || '', renderModelPop: () => {}, SFX: { click() {} }, window: {},
    document: {
      createElement: () => { const n = node(); n.classList = { toggle: (c, on) => { if (on) n._cls.add(c); else n._cls.delete(c); }, contains: c => n._cls.has(c) }; return n; },
      createTextNode: t => ({ text: String(t) })
    },
    tiers: o.tiers, picked: o.provider || 'openrouter',
    signedIn: Object.assign({ codex: false, grok: false, kimi: false }, o.signedIn), linked: o.linked !== false
  };
  const src = [
    'const { el, ModelPicks, Harness, fetch, normalizeProviderId, isOAuthProviderId, OAUTH_GENESIS, refusedPageLine, renderModelPop, SFX, window, document, CodexSignIn, OAuthSignIn } = env;',
    'let pickedProvider = env.picked, genesisModels = [], genesisOffline = false, genesisAutoFill = "", genesisLoad = 0, genesisFrom = "", agyCatalog = 0;',
    'let codexConnected = env.signedIn.codex, starnetLinked = env.linked; const oauthConnected = env.signedIn;',
    'const refreshCodexStatus = async () => { codexConnected = env.signedIn.codex; }, refreshOAuthGenesisStatus = async () => {};',
    'const updateHint = () => syncModelPicks();',   // the page's updateHint ends by syncing the chip highlight
    ...LINES.map(re => (app.match(re) || [''])[0]), ...FUNCTIONS.map(f => functionSourceIn(app, f)),
    'return { loadModels, loadCodexModels, loadOAuthModels, loadPickedModels, buildModelPicks, modelForWake, signOut: oauthGenesisLogout, empty: noModelsLine, rule: modelPicksFor, tierPicks: tierPicksFrom, defaultModelFor,',
    '  mark(v) { genesisAutoFill = v; }, pick(p) { pickedProvider = p; }, signIn(p) { oauthConnected[p] = true; if (p === "codex") codexConnected = true; }, link() { starnetLinked = true; },',
    '  state: () => ({ genesisModels, genesisOffline, genesisAutoFill }) };'
  ].join('\n');
  const api = new Function('env', src)(env);   // eslint-disable-line no-new-func
  const chips = () => els['model-picks'].children.map(b => ({
    id: b.dataset.id, label: b.children.map(c => c.text != null ? c.text : c.textContent).join(''), sel: b._cls.has('sel'), title: b.title }));
  return { api, els, chips, asked, listed, env, field: () => els['in-model'].value, click: i => els['model-picks'].children[i].onclick() };
}
module.exports = { app, setupPage, ModelPicks };
