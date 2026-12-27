'use strict';
/* node test/onboarding-openrouter-pick.test.js — WHAT SETUP SUGGESTS (Andrew, 2026-12-23: "make sure it stops recommending old
   models in general"). Until then each provider's suggested models were a list written into the build, and it aged: on
   2026-12-23 the OPENAI card still filled in GPT-5.5 and offered GPT-5.5 and GPT-5.4 beside a ChatGPT account whose own list
   held neither (OpenAI retired GPT-5.5 for ChatGPT sign-ins on 2026-10-14), Gemini opened with 2.5 Pro, DeepSeek with
   deepseek-chat. A user asked whether StarNet only runs GPT-5.5.

   A. THE RULE (frontend/app/model-picks.js): the newest model of each line on the provider's OWN live list; a new version is
      picked up with no new build; a list this build wrote (rows marked fallback) suggests nothing.
   B. BEFORE A PROVIDER IS CONNECTED setup names no model: an empty field, no chips, and words that say why.
   C. THE OPENAI CARD: a ChatGPT sign-in is read from that account's list, a typed key from the API's; the chips are redrawn
      from it; an unreadable list is called offline and suggests nothing; a slow answer never paints over a newer one.
   D. EVERY OTHER PROVIDER is filled from its own list; a model the Commander typed, picked or saved is never replaced.
   E. WAKE with an empty field reads the list, and names a current model only when that list cannot be read.
   F. ONE hand-written list is left (the offline names), in one file, and none of the retired names is anywhere in it.
   RED on 452fc2d4d: there is no model-picks.js; the OPENAI card fills GPT-5.5 before anything is connected. */
const fs = require('node:fs');
const path = require('node:path');
const A = require('./_assert.js');
const { decomment } = require('./helpers/decomment.js');
const { functionSourceIn } = require('./helpers/source.js');
const { app, setupPage, ModelPicks } = require('./helpers/setup-page.js');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const row = (id, extra) => Object.assign({ id, name: id }, extra || {});
const rows = ids => ids.map(id => row(id));
// the OpenAI API's rows as the station hands them to the page: its list says nothing about tools, the profile's own rows do
const openaiRules = require('../sidecar/providers/registry.js').getProviderProfile('openai').reasoningModels;
const openaiRows = ids => ids.map(id => row(id, { supportsTools: (openaiRules.find(r => new RegExp(r.match, 'i').test(id)) || {}).supportsTools !== false }));
const listOf = (p, ids) => (p === 'openai' ? openaiRows : rows)(ids);
const RETIRED = /^(openai\/)?gpt-(5|4)|claude-(opus|sonnet)-4|claude-3|gemini-(1|2)|grok-(3|4-fast|4$)|llama-?3|llama-4|deepseek-(chat|reasoner|v3)|kimi-k2/i;

// what each provider's own list held on 2026-12-23 (cut to the ids that could be mistaken for one another)
const LIVE = {
  openai: ['gpt-4.1', 'gpt-4o', 'gpt-5', 'gpt-5.4', 'gpt-5.5', 'gpt-6-astra', 'gpt-6-luna', 'gpt-6-sol', 'gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.2-sol-pro', 'gpt-6.3-astra', 'gpt-6.3-astra-cyber'],
  anthropic: ['claude-haiku-5-5', 'claude-opus-4-8', 'claude-opus-5-5', 'claude-opus-5-6', 'claude-sonnet-4-6', 'claude-sonnet-5', 'claude-sonnet-5-5', 'claude-sonnet-5-6'],
  gemini: ['gemini-2.5-pro', 'gemini-3.8-flash', 'gemini-4-argon', 'gemini-4-carbon', 'gemini-4-hydrogen', 'gemini-4-neon', 'gemini-flash-latest', 'gemini-helium'],
  xai: ['grok-4.20-0309-reasoning', 'grok-4.3', 'grok-4.6', 'grok-4.7'],
  groq: ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'],
  mistral: ['mistral-large-4', 'mistral-large-latest', 'mistral-medium-latest', 'mistral-small-2603', 'mistral-small-latest'],
  deepseek: ['deepseek-flash', 'deepseek-v4-flash', 'deepseek-v4-pro'],
  together: ['deepseek-ai/DeepSeek-V3', 'deepseek-ai/DeepSeek-V4.1-Flash', 'deepseek-ai/DeepSeek-V4.1-Flash-1214', 'meta-llama/Llama-3.3-70B-Instruct-Turbo', 'moonshotai/Kimi-K3.1-Pro'],
  fireworks: ['accounts/fireworks/models/deepseek-v3p1', 'accounts/fireworks/models/deepseek-v4p1-flash', 'accounts/fireworks/models/kimi-k2p5', 'accounts/fireworks/models/kimi-k3p1-pro'],
  cerebras: ['gpt-oss-120b', 'inkling-2-small', 'qwen-3.8-27b'],
  openrouter: ['anthropic/claude-opus-4.8', 'anthropic/claude-opus-5.5', 'anthropic/claude-opus-5.6', 'anthropic/claude-sonnet-4.6', 'anthropic/claude-sonnet-5.6', 'anthropic/claude-sonnet-5.6:free',
    'google/gemini-4-neon', 'openai/gpt-5', 'openai/gpt-5.5', 'openai/gpt-6.2-sol', 'x-ai/grok-4.7']
};
const WANT = {
  openai: ['gpt-6-sol', 'gpt-6-luna'], anthropic: ['claude-sonnet-5-6', 'claude-opus-5-6'], gemini: ['gemini-4-neon', 'gemini-4-carbon', 'gemini-helium'],
  xai: ['grok-4.7'], groq: ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b'], mistral: ['mistral-large-latest', 'mistral-medium-latest', 'mistral-small-latest'],
  deepseek: ['deepseek-flash', 'deepseek-v4-pro'], together: ['moonshotai/Kimi-K3.1-Pro', 'deepseek-ai/DeepSeek-V4.1-Flash'],
  fireworks: ['accounts/fireworks/models/kimi-k3p1-pro', 'accounts/fireworks/models/deepseek-v4p1-flash'], cerebras: ['gpt-oss-120b', 'qwen-3.8-27b'],
  openrouter: ['anthropic/claude-opus-5.6', 'anthropic/claude-sonnet-5.6', 'openai/gpt-6.2-sol', 'google/gemini-4-neon']
};
// a ChatGPT account's own list (GET /api/auth/codex/models), in the backend's order
const CHATGPT = { default: 'gpt-6.3-astra', models: [['gpt-6.3-astra', 'GPT-6.3-Astra'], ['gpt-6.2-astra', 'GPT-6.2-Astra'], ['gpt-6.2-sol', 'GPT-6.2-Sol'], ['gpt-6.1-terra', 'GPT-6.1 Terra'],
  ['gpt-6.1-sol', 'GPT-6.1-Sol'], ['gpt-6-luna', 'GPT-6-Luna'], ['gpt-5.6-luna', 'GPT-5.6-Luna']].map(([id, displayName]) => ({ id, displayName, fallback: false })) };
const CHATGPT_UNREAD = { default: 'gpt-5.5', models: ['gpt-5.5', 'gpt-5.4'].map(id => ({ id, displayName: id, fallback: true })) };
const ids = list => list.map(m => m.id);

/* ---- A. THE RULE -------------------------------------------------------------------------------------------------------- */
for (const p of Object.keys(LIVE)) {
  A.eq(ids(ModelPicks.newest(p, listOf(p, LIVE[p]))), WANT[p], 'A: ' + p + ': the newest of each line on its own list');
  A.eq(ids(ModelPicks.newest(p, listOf(p, LIVE[p].slice().reverse()))), WANT[p], 'A: ' + p + ': whatever order the list comes in');
  A.eq(ModelPicks.first(p, listOf(p, LIVE[p])), WANT[p][0], 'A: ' + p + ': the first of them fills the field');
  A.eq([ModelPicks.newest(p, rows(LIVE[p]).map(m => Object.assign(m, { fallback: true }))), ModelPicks.first(p, rows(LIVE[p]).map(m => Object.assign(m, { fallback: true })))], [[], ''],
    'A: ' + p + ': the same names from a list this build wrote suggest nothing');
}
A.eq(ids(ModelPicks.newest('openai', openaiRows(LIVE.openai.concat(['gpt-7-sol', 'gpt-6.4-astra'])))), ['gpt-7-sol', 'gpt-6.4-astra', 'gpt-6-luna'], 'A: a model OpenAI lists tomorrow is suggested tomorrow, with no new build');
A.eq(ids(ModelPicks.newest('codex', rows(ids(rows(LIVE.openai))))), ['gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-6-luna'], 'A: the ChatGPT sign-in runs tools on all of them: its newest are suggested');
A.eq(ids(ModelPicks.newest('perplexity', [row('sonar', { supportsTools: false, fallback: true }), row('sonar-pro', { supportsTools: false, fallback: true })])), ['sonar-pro', 'sonar'], 'A: Perplexity has no model with tools and keeps its two names');
A.eq(ids(ModelPicks.newest('anthropic', rows(['claude-sonnet-5-6-20261221', 'claude-sonnet-5-5']))), ['claude-sonnet-5-6-20261221'], 'A: a dated id still counts as its line');
A.eq(ids(ModelPicks.newest('anthropic', rows(['claude-sonnet-5-6-20261221', 'claude-sonnet-5-6']))), ['claude-sonnet-5-6'], 'A: ...and gives way to the plain id of the same version');
A.eq(ids(ModelPicks.newest('xai', rows(['grok-4.20', 'grok-4.3']))), ['grok-4.3'], 'A: xAI counts in decimals: Grok 4.20 came before 4.3');
for (const [p, older, newer] of [['openai', 'gpt-6.2-sol', 'gpt-6.10-sol'], ['anthropic', 'claude-sonnet-5-6', 'claude-sonnet-5-10'], ['fireworks', 'accounts/fireworks/models/kimi-k3p9-pro', 'accounts/fireworks/models/kimi-k3p10-pro'], ['openai', 'gpt-6.10-sol', 'gpt-7-sol']]) {
  A.eq([ids(ModelPicks.newest(p, rows([older, newer]))), ids(ModelPicks.newest(p, rows([newer, older])))], [[newer], [newer]], 'A: ' + newer + ' is newer than ' + older);
}
A.eq([ModelPicks.newest('openai', undefined), ModelPicks.newest('openai', null), ModelPicks.newest('openai', { id: 'gpt-6.2-sol' }), ModelPicks.newest('openai', [null, { name: 'x' }]), ModelPicks.newest('nobody', rows(LIVE.openai))],
  [[], [], [], [], []], 'A: no list, a junk list or an unknown provider: nothing');
A.eq(ModelPicks.newest('openai', rows(['gpt-5.5', 'gpt-5.4', 'gpt-4.1'])), [], 'A: a list without a line we know suggests nothing (the Commander picks from it)');
A.eq(ModelPicks.newest('openrouter', [row('anthropic/claude-opus-5.6', { name: 'Anthropic: Claude Opus 5.6' })])[0], { id: 'anthropic/claude-opus-5.6', label: 'Claude Opus 5.6', tag: 'deepest' }, 'A: named as the list names it, vendor prefix dropped');
A.eq(ids(ModelPicks.newest('perplexity', rows(['sonar', 'sonar-pro']).map(m => Object.assign(m, { fallback: true })))), ['sonar-pro', 'sonar'], 'A: Perplexity publishes no list: the names it keeps on its newest models stand');
A.eq([ModelPicks.newest('claude-cli', rows(['claude-opus-5-5', 'sonnet'])), ModelPicks.first('claude-cli', [row('claude-opus-5-5', { fallback: true }), row('sonnet', { fallback: true })]), ModelPicks.first('claude-cli', rows(['claude-opus-5-5']))],
  [[], 'sonnet', ''], 'A: Claude Code: its own "sonnet", which always runs the newest Sonnet, when it lists it');

(async () => {
  /* ---- B. NOT CONNECTED YET --------------------------------------------------------------------------------------------- */
  for (const p of ['openai', 'anthropic', 'gemini', 'xai', 'groq', 'mistral', 'deepseek', 'together', 'fireworks', 'cerebras', 'starnet', 'grok', 'kimi']) {
    const pg = setupPage({}, { provider: p, linked: false });
    pg.api.buildModelPicks(); await pg.api.loadPickedModels();
    A.eq([pg.field(), pg.chips(), pg.api.state().genesisModels, pg.els['model-count'].textContent], ['', [], [], '(connect first to see your models)'], 'B: ' + p + ', not connected: no name in the field, no chip, no list');
    A.eq(pg.els['in-model'].placeholder, 'connect first, then choose a model', 'B: ' + p + ': the field says what to do, and names no model');
  }
  {
    const pg = setupPage({}, { provider: 'openai', refused: 'the station restarted; reload this page' });
    await pg.api.loadPickedModels();
    A.eq(pg.els['model-count'].textContent, '(the station restarted; reload this page)', 'B: a refused page says that instead (#39)');
  }

  // what the empty dialog and the line under the field say: loading, not connected, and connected but unread are three things
  for (const [what, o, want] of [['no address yet', { provider: 'custom' }, 'your models are listed once you connect'], ['an address that lists nothing', { provider: 'custom', base: 'http://127.0.0.1:8642/v1' }, 'type a model name'],
    ['no key', { provider: 'openai' }, 'your models are listed once you connect'], ['nothing installed', { provider: 'ollama' }, 'no models found in Ollama']]) {
    const pg = setupPage({}, o);
    A.eq(pg.api.empty(), 'loading your models…', 'B: ' + o.provider + ', ' + what + ': before the answer it says it is loading');
    await pg.api.loadPickedModels();
    A.eq(pg.api.empty(), want, 'B: ' + o.provider + ', ' + what + ': then what is missing');
  }
  A.ok(/if \(pickedProvider === 'codex'\) pickedProvider = 'openai';\s*genesisModels = \[\]; genesisOffline = false; el\('model-count'\)\.textContent = '';/.test(functionSourceIn(app, 'selectProviderUI')),
    'B: a card just picked never shows the list of the card before it while its own loads');

  /* ---- C. THE OPENAI CARD ------------------------------------------------------------------------------------------------ */
  {
    const pg = setupPage({ openai: o => (o && o.key ? openaiRows(LIVE.openai) : []) }, { provider: 'openai', accounts: { codex: CHATGPT } });
    await pg.api.loadPickedModels();
    A.eq([pg.field(), pg.chips()], ['', []], 'C: nothing connected: nothing suggested (it was GPT-5.5)');
    pg.api.signIn('codex'); await pg.api.loadCodexModels();
    A.eq(pg.field(), 'gpt-6.2-sol', 'C: signed in with ChatGPT: the account\'s newest everyday model');
    A.eq(pg.chips().map(c => [c.id, c.label, c.sel]), [['gpt-6.2-sol', 'GPT-6.2-Sol · balanced', true], ['gpt-6.3-astra', 'GPT-6.3-Astra · deepest', false], ['gpt-6-luna', 'GPT-6-Luna · cheap', false]],
      'C: ...and the chips are redrawn from that account\'s list (they stayed GPT-5.5 and GPT-5.4)');
    A.eq([pg.els['model-count'].textContent, pg.api.state().genesisOffline, ids(pg.api.state().genesisModels)], ['(ChatGPT subscription)', false, ids(CHATGPT.models)], 'C: ...the list below them is the account\'s, in its order');
    pg.els['in-key'].value = 'sk-typed'; await pg.api.loadPickedModels();
    A.eq([pg.listed[pg.listed.length - 1], pg.field(), pg.chips().map(c => c.label)], [['openai', 'sk-typed'], 'gpt-6-sol', ['gpt-6-sol · balanced', 'gpt-6-luna · cheap']],
      'C: a typed key reads the API\'s own list with that key, the route WAKE will take, and names the newest that can use tools there');
    // the other order: the key is there first and the ChatGPT sign-in finishes after it. WAKE still takes the key's route
    await pg.api.loadCodexModels();
    A.eq([pg.field(), pg.chips().map(c => c.id), pg.els['model-count'].textContent], ['gpt-6-sol', ['gpt-6-sol', 'gpt-6-luna'], '(10 in catalog)'.replace('10', String(LIVE.openai.length))], 'C: ...a sign-in that finishes while a key is typed leaves the key\'s list and model alone');
    pg.els['in-key'].value = ''; await pg.api.loadPickedModels();
    A.eq(pg.field(), 'gpt-6.2-sol', 'C: ...the key cleared: the ChatGPT account\'s again');
    await pg.api.signOut('codex'); await new Promise(r => setImmediate(r));
    A.eq([pg.field(), pg.chips(), pg.els['model-count'].textContent, pg.api.state().genesisModels], ['', [], '(connect first to see your models)', []], 'C: signed out: the account\'s list and its suggestion are gone');
    const kept = setupPage({}, { provider: 'openai', signedIn: { codex: true }, accounts: { codex: CHATGPT }, logoutFails: true });
    await kept.api.loadPickedModels(); await kept.api.signOut('codex'); await new Promise(r => setImmediate(r));
    A.eq(kept.field(), 'gpt-6.2-sol', 'C: a sign-out the station could not do changes nothing');
    const grok = setupPage({}, { provider: 'grok', signedIn: { grok: true }, accounts: { grok: { default: 'grok-4.3', models: rows(LIVE.xai) } } });
    await grok.api.loadPickedModels(); const had = grok.field(); grok.env.fetch = null; await grok.api.signOut('grok'); await new Promise(r => setImmediate(r));
    A.eq([had, grok.env.signedIn.grok], ['grok-4.7', false], 'C: the same for Grok and Kimi');
  }
  for (const [what, codex] of [['the station answered with its own offline names', CHATGPT_UNREAD], ['an error', { models: [], default: null, error: 'not connected' }], ['nothing at all', null]]) {
    const pg = setupPage({}, { provider: 'openai', signedIn: { codex: true }, accounts: { codex } });
    await pg.api.loadPickedModels();
    A.eq([pg.field(), pg.chips(), pg.api.state().genesisOffline, pg.els['model-count'].textContent], ['', [], true, '(your models could not be read — type or pick one)'], 'C: signed in, the account\'s list unread (' + what + '): called offline, nothing suggested');
    A.ok(pg.api.state().genesisModels.length > 0 && pg.api.state().genesisModels.every(m => m.fallback === true && !RETIRED.test(m.id)), 'C: ...the names left to browse are marked offline, and none is a retired one');
  }
  {
    const old = setupPage({}, { provider: 'openai', field: 'gpt-5.5', signedIn: { codex: true }, accounts: { codex: CHATGPT } });
    await old.api.loadPickedModels();
    A.eq(old.field(), 'gpt-6.2-sol', 'C: a saved model the ChatGPT account no longer offers is replaced by one it does');
    const kept = setupPage({}, { provider: 'openai', field: 'gpt-6.1-terra', signedIn: { codex: true }, accounts: { codex: CHATGPT } });
    await kept.api.loadPickedModels();
    A.eq(kept.field(), 'gpt-6.1-terra', 'C: ...one it does offer is kept');
  }
  {
    // the API's list was asked for first and answers last: it must not paint over the account's
    let release; const slow = new Promise(r => { release = r; });
    const pg = setupPage({ openai: async () => { await slow; return []; } }, { provider: 'openai', accounts: { codex: CHATGPT } });
    const first = pg.api.loadPickedModels();
    pg.api.signIn('codex'); await pg.api.loadCodexModels();
    release(); await first;
    A.eq([pg.field(), pg.api.state().genesisOffline, pg.chips().length], ['gpt-6.2-sol', false, 3], 'C: a slower, older answer never paints over the newer list');
    {
      // the account's list is asked for, the Commander clicks Antigravity (which asks for nothing itself), then the answer lands
      let land; const wait = new Promise(r => { land = r; });
      const moved = setupPage({}, { provider: 'openai', signedIn: { codex: true }, accounts: { codex: async () => { await wait; return CHATGPT; } } });
      const load = moved.api.loadPickedModels(); moved.api.pick('antigravity'); land(); await load;
      A.eq([moved.field(), moved.api.state().genesisModels, moved.els['model-count'].textContent], ['', [], ''], 'C: a ChatGPT list that answers on another card is not painted there');
    }
    pg.api.pick('anthropic'); const before = pg.field(); await pg.api.loadCodexModels();
    A.eq([pg.field(), pg.listed.length], [before, 1], 'C: a sign-in that finishes after the Commander moved to another card changes nothing there');
  }

  /* ---- D. EVERY PROVIDER, FROM ITS OWN LIST ------------------------------------------------------------------------------ */
  for (const p of Object.keys(LIVE)) {
    const catalogs = {}; catalogs[p] = listOf(p, LIVE[p]);
    const pg = setupPage(catalogs, { provider: p, key: p === 'openrouter' ? '' : 'typed-key' });
    pg.api.buildModelPicks(); await pg.api.loadPickedModels();
    A.eq([pg.field(), pg.chips().map(c => c.id), pg.chips().filter(c => c.sel).map(c => c.id)], [WANT[p][0], WANT[p], [WANT[p][0]]], 'D: ' + p + ': the field and the chips come from its own list, and the first chip is the model filled in');
    A.eq(pg.els['in-model'].placeholder, 'search models — e.g. ' + WANT[p][0], 'D: ' + p + ': ...and so does the example');
    A.ok(![pg.field()].concat(pg.chips().map(c => c.id)).some(id => RETIRED.test(id)), 'D: ' + p + ': no retired model is suggested');
    const own = setupPage(catalogs, { provider: p, key: 'typed-key', field: 'their/own-model' });
    await own.api.loadPickedModels();
    A.eq([own.field(), own.chips().filter(c => c.sel)], ['their/own-model', []], 'D: ' + p + ': a model already in the field is never replaced');
  }
  {
    const pg = setupPage({ anthropic: [] }, { provider: 'anthropic', stored: ['anthropic'] });
    await pg.api.loadPickedModels();
    A.eq([pg.field(), pg.chips(), pg.els['model-count'].textContent, pg.api.state().genesisModels.every(m => m.fallback)], ['', [], '(your models could not be read — check the key)', true], 'D: a saved key whose list cannot be read: offline, nothing suggested, and the key named as the thing to check');
    const none = setupPage({ ollama: [] }, { provider: 'ollama' });
    await none.api.loadPickedModels();
    A.eq([none.field(), none.els['model-count'].textContent], ['', '(no models found in Ollama)'], 'D: Ollama with nothing installed is not a list that "could not be read"');
  }
  {
    // the list comes and goes: what setup filled in itself follows it, both ways
    const catalogs = { anthropic: rows(LIVE.anthropic) };
    const pg = setupPage(catalogs, { provider: 'anthropic', key: 'k' });
    await pg.api.loadPickedModels(); catalogs.anthropic = []; await pg.api.loadPickedModels();
    A.eq([pg.field(), pg.chips()], ['', []], 'D: a key that stops listing (cleared or wrong) takes setup\'s own suggestion with it');
  }
  for (const [p, body, want] of [['grok', { default: 'grok-4.3', models: rows(LIVE.xai) }, 'grok-4.7'], ['kimi', { default: 'k3.2-flash', models: rows(['k3.2-flash', 'kimi-for-coding']) }, 'k3.2-flash'],
    ['grok', { default: 'grok-3', models: rows(['grok-3']).map(m => Object.assign(m, { fallback: true })) }, '']]) {
    const accounts = {}; accounts[p] = body; const signedIn = {}; signedIn[p] = true;
    const pg = setupPage({}, { provider: p, signedIn, accounts });
    await pg.api.loadPickedModels();
    A.eq(pg.field(), want, 'D: ' + p + ' sign-in: ' + (want ? 'the account\'s own newest model' : 'the station\'s offline names suggest nothing'));
  }
  {
    const cli = setupPage({ 'claude-cli': ['claude-opus-5-5', 'claude-sonnet-5-5', 'opus', 'sonnet'].map(id => row(id, { fallback: true })) }, { provider: 'claude-cli' });
    await cli.api.loadPickedModels();
    A.eq([cli.field(), cli.chips()], ['sonnet', []], 'D: Claude Code: "sonnet", which follows new releases');
    const local = setupPage({ ollama: [row('gemma-vision', { supportsTools: false }), row('qwen4:9b', { supportsTools: true })] }, { provider: 'ollama' });
    await local.api.loadPickedModels();
    A.eq(local.field(), 'qwen4:9b', 'D: Ollama: an installed model that can use tools');
    const custom = setupPage({ custom: [row('hermes-agent')] }, { provider: 'custom', base: 'http://127.0.0.1:8642/v1' });
    await custom.api.loadPickedModels();
    A.eq(custom.field(), 'hermes-agent', 'D: a custom endpoint: a model it serves');
  }

  /* ---- E. WAKE WITH AN EMPTY FIELD ---------------------------------------------------------------------------------------- */
  const wake = async (catalogs, o) => { const msg = {}; const pg = setupPage(catalogs, o); const model = await pg.api.modelForWake(msg); return [model, pg.field(), msg.textContent]; };
  A.eq(await wake({ openai: openaiRows(LIVE.openai) }, { provider: 'openai', key: 'k' }), ['gpt-6-sol', 'gpt-6-sol', ''], 'E: the list is read at WAKE and its newest model used');
  A.eq((await wake({}, { provider: 'openai', key: 'k' }))[0], 'gpt-6-sol', 'E: an unreadable list: a current name, for the key check and the wire test to prove or refuse');
  A.eq((await wake({}, { provider: 'openai', signedIn: { codex: true }, accounts: { codex: null } }))[0], 'gpt-6.2-sol', 'E: ...the ChatGPT sign-in its own');
  {
    // the ChatGPT status answers while WAKE is reading the API's list: the newer load owns the field, and WAKE waits for it
    const msg = {}, pg = setupPage({ openai: async () => { pg.api.signIn('codex'); pg.api.loadCodexModels(); return []; } }, { provider: 'openai', stored: ['openai'], accounts: { codex: CHATGPT } });
    A.eq([await pg.api.modelForWake(msg), msg.textContent], ['gpt-6.2-sol', ''], 'E: a sign-in that answers while WAKE reads the list is waited for');
  }
  {
    // signed in with ChatGPT, then a key pasted and WAKE pressed at once: the field still holds the account's model
    const pg = setupPage({ openai: openaiRows(LIVE.openai) }, { provider: 'openai', signedIn: { codex: true }, accounts: { codex: CHATGPT } });
    await pg.api.loadPickedModels();
    pg.els['in-key'].value = 'sk-pasted'; const asked = pg.api.loadPickedModels();   // what leaving the key box does
    A.eq([pg.field(), await pg.api.modelForWake({})], ['', 'gpt-6-sol'], 'E: the ChatGPT name goes as the key\'s list is asked for, and a WAKE pressed at once waits for that list');
    await asked; const again = pg.api.loadPickedModels();
    A.eq(pg.field(), 'gpt-6-sol', 'E: ...the same list asked for again leaves its own suggestion standing');
    await again; pg.els['in-model'].value = 'their-own'; pg.els['in-key'].value = 'sk-other'; const other = pg.api.loadPickedModels();
    A.eq(pg.field(), 'their-own', 'E: ...a model the Commander chose or typed is never dropped');
    await other;
    const own = setupPage({ custom: [row('hermes-agent')] }, { provider: 'custom', base: 'http://127.0.0.1:1/v1' });
    await own.api.loadPickedModels(); own.els['in-base-url'].value = 'http://127.0.0.1:2/v1'; const moved = own.api.loadPickedModels();
    A.eq(own.field(), '', 'E: ...the same for a custom address changed since'); await moved;
    A.ok(/el\('in-key'\)\.onkeydown = e => \{ if \(e\.key === 'Enter' && !e\.isComposing && !e\.repeat && genesisFrom !== genesisRoute\(\) && el\('in-key'\)\.onchange\) el\('in-key'\)\.onchange\(\); enterWakes\(e\); \};/.test(app), 'E: Enter in the key box asks for that key\'s list before it wakes');
    A.ok(/const enterWakes = e => \{ if \(e\.key === .Enter. && !e\.isComposing\) \{ e\.preventDefault\(\); if \(!e\.repeat\) onWake\(\); \} \};/.test(app), "E: a held Enter never answers the question WAKE asked (replace the stored key)");
  }
  {
    // another card clicked while WAKE reads: that WAKE was not for it
    const msg = {}, pg = setupPage({ anthropic: async () => { pg.api.pick('custom'); return rows(LIVE.anthropic); } }, { provider: 'anthropic', key: 'k' });
    A.eq([await pg.api.modelForWake(msg, { open: () => true }), msg.textContent, pg.field(), pg.listed.length], ['', '', '', 1], 'E: a card picked while WAKE reads the list: it stands down, says nothing and starts nothing');
  }
  for (const [fn, again] of [['refreshCodexStatus', /retryLater\('genesis:codex', \(\) => refreshCodexStatus\(\)\.then\(\(\) => \{ if \(onChatGPT\(\) && genesisOffline\) loadCodexModels\(\); \}\)\)/], ['refreshOAuthGenesisStatus', /retryLater\('genesis:' \+ pid, \(\) => refreshOAuthGenesisStatus\(pid\)\.then\(\(\) => \{ if \(oauthConnected\[pid\] && pickedProvider === pid && genesisOffline\) loadOAuthModels\(pid\); \}\)\)/]])
    A.ok(again.test(functionSourceIn(app, fn)), 'E: ' + fn + ': a status read that failed first and then says signed in reads the list too');
  {
    // an attempt overtaken while its list is read: whatever the newer attempt put on the screen stays, and no further load starts
    for (const listed of [[], openaiRows(LIVE.openai)]) {
      let open = true;
      const msg = {}, pg = setupPage({ openai: async () => { open = false; msg.className = 'msg bad'; msg.textContent = 'the newer attempt'; pg.els['in-model'].value = 'typed-since'; return listed; } }, { provider: 'openai', key: 'k' });
      A.eq([await pg.api.modelForWake(msg, { open: () => open }), msg.className, msg.textContent, pg.field(), pg.listed.length], ['', 'msg bad', 'the newer attempt', 'typed-since', 1], 'E: an overtaken WAKE writes nothing (' + listed.length + ' listed)');
      const again = {}; const same = setupPage({ openai: listed }, { provider: 'openai', key: 'k' });
      A.eq([await same.api.modelForWake(again, { open: () => true }), again.textContent], ['gpt-6-sol', ''], 'E: ...one still in front fills the field as before (' + listed.length + ' listed)');
    }
  }
  // WAKE before the sign-in is approved (12-24): it filled in a name from the list this build carries, for an account it had not seen
  for (const [p, name] of [['grok', 'Grok'], ['kimi', 'Kimi']]) {
    A.eq(await wake({}, { provider: p }), ['', '', 'sign in with ' + name + ' first, then WAKE.'], 'E: ' + p + ', not signed in: no name in the field, and the one thing to do');
    A.ok((await wake({}, { provider: p, station: [p] }))[0], 'E: ' + p + ': signed in on the station, the page has not read it yet: WAKE goes on');
    A.ok((await wake({}, { provider: p, signedIn: { [p]: true } }))[0], 'E: ' + p + ', signed in, its list unreadable: a current name, as before');
  }
  A.eq(await wake({}, { provider: 'custom' }), ['', '', 'type the model name your endpoint serves above, then WAKE.'], 'E: a custom endpoint that lists nothing: no name of ours is right');
  A.eq(await wake({}, { provider: 'ollama' }), ['', '', 'no models found in Ollama. start Ollama or pull a model, then WAKE.'], 'E: Ollama with nothing installed says so');
  A.eq(await wake({ openai: rows(['gpt-5.5']) }, { provider: 'openai', key: 'k' }), ['', '', 'choose a model above, then WAKE.'], 'E: a live list with no line we know: the Commander chooses');
  const wakeSrc = functionSourceIn(app, 'onWakeAttempt');
  A.ok(/if \(!model && \(isOAuthProviderId\(pickedProvider\) \|\| onChatGPT\(\) \|\| modelsReadable\(pickedProvider, typedKey\)\)\) \{\s*\n\s*model = await modelForWake\(msg, door\);\s*\n\s*if \(door && !door\.open\(\)\) return true;\s*\n\s*if \(!model\) return false;/.test(wakeSrc),
    'E: WAKE asks for it only when the field is empty and the provider can be read, and honours its one door after the wait');
  A.ok((wakeSrc.match(/modelForWake\(msg, door\)/g) || []).length === 2 && wakeSrc.lastIndexOf('modelForWake(msg, door)') < wakeSrc.indexOf("Harness.setProv('starnet')"), 'E: ...and once more for a StarNet account linked since the screen last looked');

  // a press on another provider: the field AND the model button are empty before its list is asked for (12-23: with a slow list the
  // Ollama card kept saying gpt-6-sol, the model of the OpenAI card just left)
  {
    const press = (app.match(/querySelectorAll\('\.provider-row \.prov'\)\.forEach\(b => \{ b\.onclick = \(\) => (\{[\s\S]*?\n    \}); \}\);/) || [])[1] || '';
    const run = (from, to) => {
      const field = { value: 'gpt-6-sol' }, said = { button: 'gpt-6-sol' }, seen = [];
      new Function('b', 'el', 'pickedProvider', 'window', 'selectProviderUI', 'SFX', '_starnetLinkStarting', 'starnetLinked', 'startStarnetLink', 'let userPickedProvider;' + press)(   // eslint-disable-line no-new-func
        { dataset: { prov: to } }, () => field, from, { OverseerSetup: { reflectModel: m => { said.button = m.id; }, beginConnection() {} } },
        () => seen.push(field.value, said.button), { click() {} }, false, true, () => {});
      return seen;
    };
    // Enter in the custom address box: the address is kept first, then its list is asked for (it was asked at the address before it)
    const enter = (app.match(/baseInput\.onkeydown = (e => \{.*?onWake\(\); \} \});/) || [])[1] || '';
    const typed = was => {
      const did = [];
      const key = new Function('baseInput', 'genesisFrom', 'genesisRoute', 'loadModels', 'onWake', 'pickedProvider', 'return ' + enter)(   // eslint-disable-line no-new-func
        { onchange: () => did.push('address kept, list asked') }, was, () => 'custom  http://127.0.0.1:2/v1', () => did.push('list asked'), () => did.push('wake'), 'custom');
      key({ key: 'Enter', preventDefault() {} }); return did;
    };
    A.eq(typed('custom  http://127.0.0.1:1/v1'), ['address kept, list asked', 'wake'], 'E: a new custom address and Enter: kept, its list asked for, then WAKE');
    A.eq(typed('custom  http://127.0.0.1:2/v1'), ['wake'], 'E: ...an address already read is not read again');
    A.ok(press.length > 100, 'E: the press on a provider card is found in the page');
    A.eq(run('openai', 'ollama'), ['', ''], 'E: another provider: neither the field nor the model button keeps the last card\'s model while its list loads');
    A.eq(run('openai', 'openai'), ['gpt-6-sol', 'gpt-6-sol'], 'E: the same provider again: the chosen model stays');
  }

  /* ---- F. ONE HAND-WRITTEN LIST ------------------------------------------------------------------------------------------- */
  const OFF = ModelPicks.OFFLINE;
  for (const p of Object.keys(OFF)) A.ok(OFF[p].length > 0 && OFF[p].every(id => !RETIRED.test(id)), 'F: ' + p + ': the offline names hold no retired model: ' + OFF[p].join(', '));
  A.ok(OFF.openrouter.concat(OFF.starnet).every(id => /^[a-z0-9-]+\/[a-z0-9.-]+$/.test(id)), 'F: OpenRouter and StarNet credit name vendor/model ids, never a bare one (#93)');
  A.eq([OFF.ollama, OFF.custom], [undefined, undefined], 'F: none for Ollama or a custom endpoint: only what is installed there is right');
  const codex = require('../sidecar/providers/codex.js');
  const { getProviderProfile } = require('../sidecar/providers/registry.js');
  A.eq(codex.DEFAULT_MODEL, OFF.codex[0], 'F: the station\'s own ChatGPT default is the same model');
  A.ok(OFF.codex.every(id => new RegExp("id: '" + id.replace(/\./g, '\\.') + "'").test(read('sidecar/providers/codex.js'))), 'F: ...and its offline list the same models');
  for (const p of ['grok', 'kimi']) A.ok(getProviderProfile(p).staticModels[0].id === OFF[p][0] && OFF[p].every(id => getProviderProfile(p).staticModels.some(m => m.id === id)), 'F: ' + p + ': the station\'s offline roster opens with the same model');
  const dock = decomment(read('frontend/app/modeldock.js')), page = decomment(app);
  for (const [name, src] of [['app.js', page], ['modeldock.js', dock], ['overseer-setup.js', decomment(read('frontend/app/overseer-setup.js'))], ['stationui.js', decomment(read('frontend/app/stationui.js'))]]) {
    A.eq(src.match(/['"`](?:[a-z-]+\/)?(?:gpt-\d[\w.-]*|claude-(?:opus|sonnet|haiku)-\d[\w.-]*|gemini-\d[\w.-]*|grok-\d[\w.-]*|deepseek-(?:chat|reasoner|v\d)[\w.-]*)['"`]/gi) || [], [], 'F: ' + name + ' writes no model name of its own');
  }
  A.ok(/ModelPicks\.OFFLINE\[p\]/.test(dock) && !/FALLBACK/.test(dock), 'F: the chat\'s model picker reads the same offline list');
  const html = read('frontend/index.html');
  const at = f => html.indexOf('<script src="app/' + f + '"></script>');
  A.ok(at('model-picks.js') > 0 && at('model-picks.js') < at('modeldock.js') && at('model-picks.js') < at('app.js'), 'F: the page loads the rule before the two that read it');
  A.eq((page.match(/ModelPicks\.newest\(/g) || []).length, 1, 'F: the chips and the field read one rule');
  A.ok(/else \{?[\s\S]*Pick a model that can use tools on the connect screen\./.test(require('./helpers/source.js').readSidecarSource()), 'F: the "cannot use tools" refusal names no model');
  A.report('onboarding-openrouter-pick.test');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
