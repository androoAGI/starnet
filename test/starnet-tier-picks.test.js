'use strict';
/* node test/starnet-tier-picks.test.js — STARNET CREDIT'S RECOMMENDED MODELS FOLLOW THE CLOUD'S TIER LIST (2026-11-30).

   Commanders on StarNet credits reported the app "recommending really old models". On the setup screen it did: the
   STARNET row of frontend/app/app.js MODEL_PICKS was a list written into the build (GPT-5.5, Sonnet 4.6, Opus 4.8,
   Gemini 2.5 Pro). It aged with every model release, and its first entry, the model a new Commander's empty field is
   filled with, was one the cloud's own tier list ranks C ("Expensive for what it delivers").

   The cloud already publishes that list (GET /api/model-tiers, the linked cloud's /v1/tierlist), and its ids are the
   managed catalog's ids. The row is now read from it.

   A. THE RULE (app.js tierPicksFrom / modelPicksFor, compiled out of the page source): the S tier of the "agent" board in
      the cloud's order (at most two), then the first S-tier "cheap" pick; a pick is offered only when the LIVE catalog
      lists that exact id, and is named as that catalog names it; no tier list, no live catalog, or no S-tier agent pick
      listed -> the row written into the build; no other provider's row reads the tier list.
   B. THE ROW WRITTEN INTO THE BUILD is the current generation, and none of the four it used to be.
   C. THE PAGE (the real loadModels / buildModelPicks / syncModelPicks on a fake document): a linked station's empty
      field is filled with the tier list's first listed pick and the chip row is drawn from the same picks, each chip
      saying where the cloud placed it; the cloud moves its list and the page follows with no new build; an unreachable
      cloud draws the built-in row; a Commander who clicks the STARNET card BEFORE linking gets the built-in default,
      and the link then replaces it with the tier list's pick while nobody has touched it; a model a Commander picked,
      typed or saved is never replaced; no other provider asks for the tier list.
   D. the source: who clears the field's own-default mark, the route the page asks, the website mirror.
   RED on the base (v0.15.5, a41235372): there is no tierPicksFrom, and a linked station's empty field is filled with
   openai/gpt-5.5 whatever the cloud's list says. */
const fs = require('node:fs');
const path = require('node:path');
const A = require('./_assert.js');
const { decomment } = require('./helpers/decomment.js');
const { functionSourceIn, readSidecarSource } = require('./helpers/source.js');
const registry = require('../frontend/app/provider-registry.js');

const ROOT = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(ROOT, 'frontend/app/app.js'), 'utf8');
const block = (re, what) => { const m = app.match(re); A.ok(!!m, 'app.js declares ' + what); return m ? m[0] : ''; };
const picksSrc = block(/const MODEL_PICKS = Object\.freeze\(\{[\s\S]*?\n  \}\);/, 'MODEL_PICKS');
const fallbackSrc = block(/const FALLBACK_MODELS = Object\.freeze\(\{[\s\S]*?\n  \}\);/, 'FALLBACK_MODELS');
const wasSrc = (app.match(/const OPENROUTER_DEEPEST_WAS = [^;\n]*;/) || [''])[0];
const nowSrc = (app.match(/const OPENROUTER_DEEPEST_NOW = Object\.freeze\(\{[^}\n]*\}\);/) || [''])[0];
const maxSrc = (app.match(/const TIER_PICKS_AGENT_MAX = [^;\n]*;/) || [''])[0];
const tierSrc = functionSourceIn(app, 'tierPicksFrom'), loaderSrc = functionSourceIn(app, 'loadGenesisTiers'), ruleSrc = functionSourceIn(app, 'modelPicksFor');
A.ok(!!maxSrc && tierSrc.length > 200 && loaderSrc.length > 100 && ruleSrc.length > 100, 'app.js declares tierPicksFrom, loadGenesisTiers and the rule that reads them');

const SONNET = 'anthropic/claude-sonnet-5.5', OPUS = 'anthropic/claude-opus-5.5', FABLE = 'anthropic/claude-fable-5.1', FLASH = 'deepseek/deepseek-v4.1-flash';
const RETIRED = ['openai/gpt-5.5', 'anthropic/claude-sonnet-4.6', 'anthropic/claude-opus-4.8', 'google/gemini-2.5-pro'];
const row = (id, name, extra) => Object.assign({ id, name: name == null ? id : name }, extra || {});
/* The cloud's list in the shape the sidecar hands the page (sidecar/tierlist.js view): its 2026-09-29 placements, cut
   to what the rule reads plus the rows it must ignore. moonshotai/kimi-k5 is a real entry the catalog does not list. */
const TIERS = { ok: true, source: 'https://cloud.test/v1/tierlist', fetchedAt: 1, stale: false, updated: '2026-09-29', boards: [
  { key: 'agent', title: 'Agent work', tiers: [
    { tier: 'S', models: [{ id: SONNET, note: 'The default desk model.' }, { id: OPUS, note: '' }, { id: FABLE, note: 'Anthropic\'s top model.' }] },
    { tier: 'A', models: [{ id: 'moonshotai/kimi-k3', note: '' }] },
    { tier: 'C', models: [{ id: 'openai/gpt-5.5', note: 'Expensive for what it delivers.' }] }] },
  { key: 'cheap', title: 'Cheap & fast', tiers: [
    { tier: 'S', models: [{ id: 'moonshotai/kimi-k5', note: 'The best cheap model for agent work.' }, { id: FLASH, note: 'The cheap model to start with.' }] },
    { tier: 'A', models: [{ id: 'z-ai/glm-5.3-flash', note: '' }] }] },
  { key: 'images', title: 'Images', tiers: [{ tier: 'S', models: [{ id: 'google/gemini-3-pro-image', note: '' }] }] }] };
const CATALOG = [row(SONNET, 'Anthropic: Claude Sonnet 5.5'), row(OPUS, 'Anthropic: Claude Opus 5.5'), row(FABLE, 'Anthropic: Claude Fable 5.1'),
  row(FLASH, 'DeepSeek: DeepSeek V4.1 Flash'), row('moonshotai/kimi-k3', 'MoonshotAI: Kimi K3'), row('openai/gpt-5.5', 'OpenAI: GPT-5.5'),
  row('z-ai/glm-5.3-flash', 'Z.ai: GLM 5.3 Flash'), row('google/gemini-3-pro-image', 'Google: Nano Banana Pro')];
const WANT = [
  { label: 'Claude Sonnet 5.5', id: SONNET, tag: '', note: 'S-tier agent: The default desk model.' },
  { label: 'Claude Opus 5.5', id: OPUS, tag: '', note: 'S-tier agent' },
  { label: 'DeepSeek V4.1 Flash', id: FLASH, tag: 'cheap', note: 'S-tier cheap: The cheap model to start with.' }];
const BUILT_IN = [SONNET, OPUS, FLASH];
const tiersWith = (agentS, cheapS) => ({ ok: true, updated: 'later', boards: [
  { key: 'agent', title: 'Agent work', tiers: [{ tier: 'S', models: agentS.map(id => ({ id, note: '' })) }] },
  { key: 'cheap', title: 'Cheap & fast', tiers: [{ tier: 'S', models: (cheapS || []).map(id => ({ id, note: '' })) }] }] });

/* The page's own code, on a fake document. catalogs: provider -> the list Harness.listModels answers ([] = offline), read
   at call time so a test can link the station between two loads. tiers: what GET /api/model-tiers answers (a function
   may throw or return a Response-like). */
function page(catalogs, o) {
  o = o || {};
  const els = {
    'in-model': { value: o.field || '', placeholder: 'loading models…' },
    'model-count': { textContent: '' }, 'model-hint': { textContent: '' },
    'model-picks': { children: [], set innerHTML(_) { this.children = []; }, appendChild(c) { this.children.push(c); } }
  };
  const node = () => ({ dataset: {}, children: [], _cls: new Set(), type: '', className: '', title: '', textContent: '',
    appendChild(c) { this.children.push(c); }, classList: null });
  const asked = [];
  const env = {
    el: id => els[id] || null,
    Harness: {
      listModels: async p => (catalogs[p] || []).slice(),
      // Harness.api.get's contract: the parsed body of a 2xx JSON answer, else it throws
      api: { get: async url => {
        asked.push(url);
        const t = typeof env.tiers === 'function' ? env.tiers() : env.tiers;
        if (t && typeof t.json === 'function') { if (!t.ok) throw new Error('http ' + t.status); return t.json(); }
        return t;
      } }
    },
    normalizeProviderId: p => registry.normalizeProviderId(p || 'openrouter', ''),
    isOAuthProviderId: p => { const prof = registry.getProviderProfile(p); return !!(prof && prof.authType === 'oauth_device_code'); },
    refusedPageLine: () => '', renderModelPop: () => {}, SFX: { click() {} }, window: {},
    document: {
      createElement: () => { const n = node(); n.classList = { toggle: (c, on) => { if (on) n._cls.add(c); else n._cls.delete(c); }, contains: c => n._cls.has(c) }; return n; },
      createTextNode: t => ({ text: String(t) })
    },
    tiers: o.tiers === undefined ? TIERS : o.tiers,
    picked: o.provider || 'starnet'
  };
  const src = [
    'const { el, Harness, normalizeProviderId, isOAuthProviderId, refusedPageLine, renderModelPop, SFX, window, document } = env;',
    'let pickedProvider = env.picked; let genesisModels = []; let genesisOffline = false; let genesisAutoFill = "";',
    'const updateHint = () => syncModelPicks();',   // the page's updateHint ends by syncing the chip highlight
    fallbackSrc, picksSrc, wasSrc, nowSrc, maxSrc, tierSrc, loaderSrc, ruleSrc,
    functionSourceIn(app, 'defaultModelFor'), functionSourceIn(app, 'loadModels'), functionSourceIn(app, 'buildModelPicks'), functionSourceIn(app, 'syncModelPicks'),
    'return { loadModels, buildModelPicks, state: () => ({ genesisModels, genesisOffline, genesisAutoFill }), mark(v) { genesisAutoFill = v; },'
      + ' MODEL_PICKS, FALLBACK_MODELS, rule: modelPicksFor, tierPicks: tierPicksFrom };'
  ].join('\n');
  const api = new Function('env', src)(env);   // eslint-disable-line no-new-func
  const chips = () => els['model-picks'].children.map(b => ({
    id: b.dataset.id, label: b.children.map(c => c.text != null ? c.text : c.textContent).join(''), sel: b._cls.has('sel'), title: b.title }));
  return { api, els, chips, asked, env, click: i => els['model-picks'].children[i].onclick() };
}

let base = null;
try { base = page({}); } catch (e) { A.ok(false, 'the page code compiles on the fake document: ' + e.message); }
const rule = base && base.api.rule, tierPicks = base && base.api.tierPicks;
const PICKS = base ? base.api.MODEL_PICKS : {}, F = base ? base.api.FALLBACK_MODELS : {};

/* ---- A. THE RULE -------------------------------------------------------------------------------------------------------- */
if (rule && tierPicks) {
  A.eq(rule('starnet', CATALOG, TIERS), WANT, 'A: StarNet credit + the tier list + a live catalog: the first two S-tier agent picks in the cloud\'s order, then the first S-tier cheap pick the catalog lists');
  A.eq(rule('starnet', CATALOG.filter(m => m.id !== OPUS), TIERS).map(m => m.id), [SONNET, FABLE, FLASH], 'A: the third S-tier agent pick takes the place of one the catalog does not list');
  A.ok(rule('starnet', CATALOG, TIERS).every(m => m.id !== 'moonshotai/kimi-k5'), 'A: a pick the catalog does not list is never offered (the cloud places a model before it launches)');
  A.ok(rule('starnet', CATALOG, TIERS).every(m => m.id !== 'google/gemini-3-pro-image' && m.id !== 'openai/gpt-5.5' && m.id !== 'moonshotai/kimi-k3'),
    'A: only the S tier of the agent and cheap boards is read: never an image model, a lower tier, or the C-tier GPT-5.5 the row used to open with');
  for (const [what, tiers, catalog] of [
    ['no tier list', undefined, CATALOG], ['null', null, CATALOG], ['a tier list the cloud could not give (ok:false)', Object.assign({}, TIERS, { ok: false }), CATALOG],
    ['a tier list with no boards', { ok: true, boards: [] }, CATALOG], ['a junk answer', { ok: true, boards: 'x' }, CATALOG], ['a string', 'tiers', CATALOG],
    ['boards with no S tier', { ok: true, boards: [{ key: 'agent', tiers: [{ tier: 'A', models: [{ id: SONNET }] }] }] }, CATALOG],
    ['an S tier whose picks the catalog does not list', tiersWith(['vendor/not-out-yet'], [FLASH]), CATALOG],
    ['only a cheap board', { ok: true, boards: [TIERS.boards[1]] }, CATALOG],
    ['no catalog', TIERS, undefined], ['an empty catalog (a station not linked yet)', TIERS, []], ['not a list', TIERS, { id: SONNET }],
    ['the offline seed (fallback rows)', TIERS, CATALOG.map(m => Object.assign({}, m, { fallback: true }))],
    ['only longer ids (a batch or dated variant)', TIERS, [row(SONNET + ':batch'), row(SONNET + '-20260928'), row('x/' + SONNET)]],
    ['rows with no id', TIERS, [{ name: SONNET }, null, undefined]]]) {
    A.ok(rule('starnet', catalog, tiers) === PICKS.starnet, 'A: StarNet credit + ' + what + ': the row written into the build itself');
  }
  // the cloud's order and the caps
  const many = tiersWith(['v/a', 'v/b', 'v/c', 'v/d', 'v/e'], ['v/b', 'v/x', 'v/y']);
  const manyCat = ['v/e', 'v/d', 'v/c', 'v/b', 'v/a', 'v/x', 'v/y'].map(id => row(id));
  A.eq(rule('starnet', manyCat, many).map(m => [m.id, m.tag]), [['v/a', ''], ['v/b', ''], ['v/x', 'cheap']],
    'A: at most two agent picks, in the cloud\'s order (never the catalog\'s); one cheap pick, and never one already in the row');
  A.eq(rule('starnet', manyCat.filter(m => m.id !== 'v/a' && m.id !== 'v/x'), many).map(m => m.id), ['v/b', 'v/c', 'v/y'], 'A: a pick the catalog drops gives its place to the next one');
  A.ok(rule('starnet', manyCat, many).length <= 3, 'A: never more than three chips (four of the catalog\'s names wrap the row onto a second line)');
  A.eq(rule('starnet', manyCat, tiersWith(['v/a'], [])).map(m => m.id), ['v/a'], 'A: no cheap pick listed: the agent picks alone');
  A.eq(rule('starnet', manyCat, { ok: true, boards: [{ key: 'agent', tiers: [{ tier: 's', models: [{ id: 'v/a' }] }] }] }).map(m => m.id), ['v/a'], 'A: the tier letter is read in either case');
  // names: the catalog's, without its vendor prefix; never invented
  const named = (name) => rule('starnet', [row('v/some-model-9', name)], tiersWith(['v/some-model-9']))[0].label;
  A.eq([named('Vendor: Some Model 9'), named('Some Model 9'), named('v/some-model-9'), named(''), named(undefined)],
    ['Some Model 9', 'Some Model 9', 'some-model-9', 'some-model-9', 'some-model-9'], 'A: a pick is named as the catalog names it (vendor prefix dropped); a row with no name of its own is its id\'s tail');
  A.eq(rule('starnet', [row('v/a', 'Vendor: A')], tiersWith(['v/a']))[0].note, 'S-tier agent', 'A: a pick with no note from the cloud says only where the cloud placed it');
  // nobody else reads the tier list
  for (const p of Object.keys(PICKS).filter(k => k !== 'starnet')) {
    A.eq(rule(p, CATALOG, TIERS), rule(p, CATALOG), 'A: ' + p + ': the tier list changes nothing');
  }
  A.eq([rule('custom', CATALOG, TIERS), rule('ollama', CATALOG, TIERS), rule('claude-cli', CATALOG, TIERS), rule('codex', CATALOG, TIERS)], [[], [], [], []],
    'A: a provider with no curated picks still has none');
  A.ok(!/roster|agent\.model|Harness\.setModel|localStorage|fetch\(/.test(tierSrc + ruleSrc), 'A: the rule reads no saved model, asks for nothing and writes nothing');
}

/* ---- B. THE ROW WRITTEN INTO THE BUILD ------------------------------------------------------------------------------- */
{
  const ids = (PICKS.starnet || []).map(m => m.id);
  A.eq(ids, BUILT_IN, 'B: the built-in STARNET row is Sonnet 5.5, Opus 5.5 and DeepSeek V4.1 Flash');
  A.eq(F.starnet, BUILT_IN, 'B: ...and the offline seed list is the same three');
  A.eq((PICKS.starnet || []).map(m => [m.label, m.tag]), [['Claude Sonnet 5.5', ''], ['Claude Opus 5.5', ''], ['DeepSeek V4.1 Flash', 'cheap']],
    'B: named and tagged the way the tier list would draw them, so the row does not relabel when the list arrives');
  A.ok(ids.concat(F.starnet || []).every(id => /^[a-z0-9-]+\/[^/]+$/.test(id)), 'B: every id is a managed vendor/model id');
  A.ok(ids.concat(F.starnet || []).every(id => RETIRED.indexOf(id) < 0), 'B: none of GPT-5.5, Sonnet 4.6, Opus 4.8 or Gemini 2.5 Pro');
  A.eq(WANT.map(w => [w.label, w.id, w.tag]), (PICKS.starnet || []).map(m => [m.label, m.id, m.tag]), 'B: it is the very row the 2026-09-29 tier list draws, so nothing moves when that list arrives');
}

/* ---- C. THE PAGE -------------------------------------------------------------------------------------------------------- */
(async () => {
  const load = async (catalogs, o) => { const pg = page(catalogs, o); pg.api.buildModelPicks(); await pg.api.loadModels((o && o.provider) || 'starnet'); return pg; };
  {
    const pg = await load({ starnet: CATALOG });
    A.eq(pg.els['in-model'].value, SONNET, 'C: a linked station: the empty field is filled with the tier list\'s first pick');
    A.eq(pg.els['in-model'].placeholder, 'search models — e.g. ' + SONNET, 'C: ...and the placeholder names it');
    A.eq(pg.chips().map(c => [c.id, c.label]), [[SONNET, 'Claude Sonnet 5.5'], [OPUS, 'Claude Opus 5.5'], [FLASH, 'DeepSeek V4.1 Flash · cheap']],
      'C: ...the chip row is drawn from the same picks');
    A.eq(pg.chips().map(c => c.sel), [true, false, false], 'C: ...the first chip is the model that was filled in, and the only selected one');
    A.eq(pg.chips().map(c => c.title), [SONNET + ' · S-tier agent: The default desk model.', OPUS + ' · S-tier agent', FLASH + ' · S-tier cheap: The cheap model to start with.'],
      'C: ...each chip says where the cloud placed it, in the cloud\'s words');
    A.eq(pg.asked, ['/api/model-tiers'], 'C: ...from one request for the tier list');
    A.eq(pg.api.state().genesisOffline, false, 'C: ...a live catalog');
  }
  {
    // the cloud edits its list; the build is the same
    const next = 'anthropic/claude-sonnet-6';
    const pg = await load({ starnet: CATALOG.concat([row(next, 'Anthropic: Claude Sonnet 6')]) }, { tiers: tiersWith([next, SONNET], [FLASH]) });
    A.eq([pg.els['in-model'].value, pg.chips().map(c => c.id)], [next, [next, SONNET, FLASH]], 'C: the cloud moves its list: the field and the row follow, with no new build');
    const early = await load({ starnet: CATALOG }, { tiers: tiersWith([next, SONNET], [FLASH]) });
    A.eq([early.els['in-model'].value, early.chips().map(c => c.id)], [SONNET, [SONNET, FLASH]], 'C: ...and a model the cloud placed before the catalog lists it is skipped until it does');
  }
  for (const [what, tiers] of [['answers ok:false', { ok: false, boards: [], reason: 'tier list unavailable: cloud did not answer within 4s' }],
    ['answers no boards', { ok: true, boards: [] }], ['answers junk', 'nope'], ['answers null', null],
    ['answers HTTP 500', () => ({ ok: false, status: 500, json: async () => TIERS })], ['is unreachable (the request throws)', () => { throw new Error('offline'); }],
    ['answers a body that is not JSON', () => ({ ok: true, status: 200, json: async () => { throw new Error('bad json'); } })]]) {
    const pg = await load({ starnet: CATALOG }, { tiers });
    A.eq([pg.els['in-model'].value, pg.chips().map(c => c.id)], [SONNET, BUILT_IN], 'C: the tier list ' + what + ': the built-in row, and its first pick in the field');
    A.eq(pg.chips().map(c => c.title), BUILT_IN, 'C: ...whose chips claim no placement');
  }
  {
    // THE LINK FLOW: the STARNET card is clicked before the station is linked, so the first load has no catalog
    const next = 'anthropic/claude-sonnet-6';
    const catalogs = { starnet: [] };
    const pg = page(catalogs, { tiers: tiersWith([next, SONNET], [FLASH]) });
    pg.api.buildModelPicks();
    A.eq(pg.chips().map(c => c.id), BUILT_IN, 'C: before anything loads the row is the built-in one');
    await pg.api.loadModels('starnet');
    A.eq([pg.els['in-model'].value, pg.api.state().genesisOffline, pg.chips().map(c => c.id)], [SONNET, true, BUILT_IN], 'C: not linked yet: the built-in default in the field, the built-in row, the catalog marked offline');
    A.ok(pg.api.state().genesisModels.every(m => m.fallback === true) && pg.api.state().genesisModels.map(m => m.id).join() === BUILT_IN.join(), 'C: ...and the offline seed is the same three');
    catalogs.starnet = CATALOG.concat([row(next, 'Anthropic: Claude Sonnet 6')]);   // the link completes: app.js reloads the catalog
    await pg.api.loadModels('starnet');
    A.eq([pg.els['in-model'].value, pg.api.state().genesisOffline], [next, false], 'C: the link completes: the default nobody touched becomes the tier list\'s first pick');
    A.eq(pg.chips().filter(c => c.sel).map(c => c.id), [next], 'C: ...and its chip is the selected one');
    await pg.api.loadModels('starnet');
    A.eq(pg.els['in-model'].value, next, 'C: ...and a further load leaves it');
  }
  {
    // never a model the Commander picked, typed or saved
    const next = 'anthropic/claude-sonnet-6';
    const live = CATALOG.concat([row(next, 'Anthropic: Claude Sonnet 6')]), moved = tiersWith([next, SONNET], [FLASH]);
    const saved = await load({ starnet: live }, { tiers: moved, field: 'openai/gpt-5.5' });
    A.eq(saved.els['in-model'].value, 'openai/gpt-5.5', 'C: a model already in the field (a Commander who runs GPT-5.5 today) is never replaced');
    A.ok(saved.chips().every(c => !c.sel), 'C: ...and no chip claims to be it');
    for (const [what, act] of [
      ['clicked a chip for another model', pg => pg.click(1)],
      ['clicked the chip of the very model that was filled in', pg => pg.click(0)],
      ['typed another model', pg => { pg.els['in-model'].value = 'vendor/their-own'; }],
      ['cleared the mark (typed, picked from the list, or resumed a saved agent)', pg => pg.api.mark('')]]) {
      const catalogs = { starnet: [] };
      const pg = page(catalogs, { tiers: moved });
      await pg.api.loadModels('starnet');
      act(pg);
      const chosen = pg.els['in-model'].value;
      catalogs.starnet = live;
      await pg.api.loadModels('starnet');
      A.eq(pg.els['in-model'].value, chosen, 'C: a Commander who ' + what + ' before the link keeps ' + chosen);
    }
    const typed = page({ starnet: [] }, { tiers: moved });
    await typed.api.loadModels('starnet');
    typed.els['in-model'].value = '';   // the Commander cleared the field: empty is fillable again
    typed.env.tiers = moved; typed.api.mark('');
    await typed.api.loadModels('starnet');
    A.eq(typed.els['in-model'].value, SONNET, 'C: a field the Commander emptied is filled again (offline: the built-in default)');
  }
  for (const p of ['openrouter', 'openai', 'anthropic', 'gemini', 'xai', 'ollama', 'custom']) {
    const catalogs = {}; catalogs[p] = CATALOG;
    const pg = await load(catalogs, { provider: p });
    A.eq(pg.asked, [], 'C: ' + p + ' never asks for the tier list');
    A.ok(pg.chips().every(c => c.title === c.id), 'C: ' + p + ': no chip claims a placement');
  }
  {
    // the tier list is asked for BESIDE the catalog, and a provider switch mid-load draws nothing for the old one
    const order = [];
    const pg = page({ starnet: CATALOG });
    pg.env.Harness.listModels = async () => { order.push('catalog'); return CATALOG.slice(); };
    const inner = pg.env.Harness.api.get;
    pg.env.Harness.api.get = async url => { order.push('tiers'); return inner(url); };
    await pg.api.loadModels('starnet');
    A.eq(order, ['tiers', 'catalog'], 'C: the tier list is requested before the catalog is awaited (both in flight at once)');
  }

  /* ---- D. THE SOURCE ---------------------------------------------------------------------------------------------------- */
  const code = decomment(app);
  const loadSrc = functionSourceIn(app, 'loadModels');
  A.ok(/const tiersAsked = p === 'starnet' \? loadGenesisTiers\(\) : null;\s*\n(?:\s*const typedKey = [^\n]*\n)?\s*const list = await Harness\.listModels\(p(?:, typedKey \? \{ key: typedKey \} : undefined)?\);\s*\n\s*const tiers = tiersAsked \? await tiersAsked : null;/.test(decomment(loadSrc)),
    'D: loadModels asks for the tier list only for StarNet credit, before it awaits the catalog');
  A.eq((code.match(/loadGenesisTiers\(/g) || []).length, 2, 'D: the tier list is asked for in one place');
  A.eq((code.match(/tierPicksFrom\(/g) || []).length, 2, 'D: ...and read in one place, the rule');
  A.eq((code.match(/genesisAutoFill = ''/g) || []).length, 6, 'D: the field\'s own-default mark is declared once and cleared by five writers');
  for (const [fn, what] of [['buildModelPicks', 'a chip click'], ['pickModelFromPop', 'a pick from the list'], ['wireModelField', 'typing']]) {
    A.ok(/genesisAutoFill = ''/.test(functionSourceIn(app, fn)), 'D: ' + what + ' clears the mark');
  }
  A.ok(/genesisAutoFill = '';[^\n]*\n\s*el\('in-model'\)\.value = recovery \?/.test(app), 'D: a resumed agent\'s saved model clears the mark');
  A.ok(/\{ genesisAutoFill = ''; el\('in-model'\)\.value = str\(d\.model, 200\);/.test(app), 'D: a restored draft\'s model clears the mark');
  A.ok(/Harness\.api\.get\('\/api\/model-tiers'/.test(loaderSrc) && !/apiFetch|\bfetch\(/.test(decomment(loaderSrc))
    && /qsplit: '\/api\/model-tiers', h: handleModelTiers/.test(readSidecarSource()),
    'D: the page asks the route the sidecar serves, through the station\'s JSON client (no raw fetch)');
  const a = fs.readFileSync(path.join(ROOT, 'frontend/app/app.js'));
  const b = (() => { try { return fs.readFileSync(path.join(ROOT, 'website/app/app/app.js')); } catch (_) { return null; } })();
  A.ok(!!b && a.equals(b), 'D: website/app/app/app.js is byte-identical to frontend/app/app.js');
  A.report('starnet-tier-picks.test');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
